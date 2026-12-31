//! Where the engine reads a song's bytes from: a local file, or an HTTP(S)
//! stream (Jellyfin, Subsonic). The page hands over the address it would give
//! an <audio> element; local files arrive as convertFileSrc's
//! `http://asset.localhost/<percent-encoded path>` or as `file:///…`.
//!
//! The HTTP source asks for 1 MiB ranges through the app's reqwest client
//! (proxy.rs) on a thread of its own, up to 8 MiB ahead of the decoder, so the
//! audio thread never waits on the network while the device needs samples
//! (an exclusive WASAPI buffer is a few milliseconds long). A seek outside
//! what is held starts a new range. A server that ignores ranges gives the
//! whole file in one answer: read as it comes, not seekable.

use std::io::{self, Read, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;

use symphonia::core::io::MediaSource;
use tauri_plugin_http::reqwest;

/// One range request.
const CHUNK: u64 = 1 << 20;
/// How far the network thread reads ahead of the decoder.
const AHEAD: u64 = 8 << 20;
/// What stays behind the decoder, for the small seeks back a reader makes.
const BEHIND: u64 = 1 << 20;
/// A read with nothing coming for that long fails.
const STALL: Duration = Duration::from_secs(30);

#[derive(Debug)]
pub enum SourceError {
    /// The server could not be reached, or the stream broke (MEDIA_ERR_NETWORK).
    Network(String),
    /// No such file, a refused address, a server's error (MEDIA_ERR_SRC_NOT_SUPPORTED).
    Unsupported(String),
}

impl std::fmt::Display for SourceError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SourceError::Network(m) | SourceError::Unsupported(m) => f.write_str(m),
        }
    }
}

/// An opened source, with what it says of its format.
pub struct Opened {
    pub media: Box<dyn MediaSource>,
    /// The address's file extension, lower case (a hint for the probe).
    pub ext: Option<String>,
    /// The server's Content-Type.
    pub mime: Option<String>,
    /// The HTTP source's buffer, to ask whether reading would wait.
    pub buffer: Option<HttpBuffer>,
}

/// The local path of a page address: `http://asset.localhost/<encoded>`
/// (Windows' convertFileSrc), `asset://localhost/<encoded>`, `file:///…`.
/// None for anything else.
pub fn path_of(src: &str) -> Option<PathBuf> {
    let lower = src.to_ascii_lowercase();
    if lower.starts_with("file:") {
        return tauri::Url::parse(src).ok()?.to_file_path().ok();
    }
    let rest = ["http://asset.localhost/", "https://asset.localhost/", "asset://localhost/"]
        .iter()
        .find(|p| lower.starts_with(*p))
        .map(|p| &src[p.len()..])?;
    // A literal ? or # is the address's own: the path's are encoded.
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    if rest.is_empty() {
        return None;
    }
    Some(PathBuf::from(percent_decode(rest)))
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok());
            if let Some(v) = hex {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// The extension of an address's last path segment ("flac", "m4a"…).
fn ext_of(path: &str) -> Option<String> {
    let path = path.split(['?', '#']).next().unwrap_or("");
    let last = path.rsplit(['/', '\\']).next()?;
    let (_, ext) = last.rsplit_once('.')?;
    (!ext.is_empty() && ext.len() <= 5 && ext.chars().all(|c| c.is_ascii_alphanumeric())).then(|| ext.to_ascii_lowercase())
}

/// Opens `src`: a local file or an http(s) stream, with the page's extra
/// headers for the latter.
pub fn open(src: &str, headers: &[(String, String)]) -> Result<Opened, SourceError> {
    if let Some(path) = path_of(src) {
        let file = std::fs::File::open(&path).map_err(|e| SourceError::Unsupported(format!("{} : {e}", path.display())))?;
        return Ok(Opened {
            media: Box::new(file),
            ext: ext_of(&path.to_string_lossy()),
            mime: None,
            buffer: None,
        });
    }
    let url = tauri::Url::parse(src).map_err(|_| SourceError::Unsupported("adresse illisible".into()))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err(SourceError::Unsupported(format!("adresse non gérée : {}", url.scheme())));
    }
    let ext = ext_of(url.path());
    let (source, mime) = HttpSource::open(url, headers.to_vec())?;
    let buffer = Some(HttpBuffer(source.shared.clone()));
    Ok(Opened { media: Box::new(source), ext, mime, buffer })
}

// ----- HTTP ---------------------------------------------------------------------

struct State {
    /// The stream offset of buf[0].
    start: u64,
    buf: Vec<u8>,
    /// Where the decoder reads.
    read_pos: u64,
    eof: bool,
    error: Option<String>,
    /// Bumped by each restart: an answer for an older one is dropped.
    generation: u64,
    closed: bool,
}

impl State {
    fn end(&self) -> u64 {
        self.start + self.buf.len() as u64
    }

    fn restart(&mut self, at: u64, len: Option<u64>) {
        self.start = at;
        self.buf.clear();
        self.read_pos = at;
        self.eof = len.is_some_and(|l| at >= l);
        self.error = None;
        self.generation += 1;
    }
}

struct Shared {
    state: Mutex<State>,
    cond: Condvar,
    seekable: bool,
    len: Option<u64>,
}

impl Shared {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The HTTP source's buffer, seen from the engine.
#[derive(Clone)]
pub struct HttpBuffer(Arc<Shared>);

impl HttpBuffer {
    /// True when `min` bytes wait ahead of the decoder (or the stream's end,
    /// or its error, which a read then reports): decoding will not wait.
    pub fn ready(&self, min: u64) -> bool {
        let g = self.0.lock();
        g.eof || g.error.is_some() || (g.read_pos >= g.start && g.end().saturating_sub(g.read_pos) >= min)
    }
}

pub struct HttpSource {
    shared: Arc<Shared>,
    pos: u64,
}

/// What the network thread reads from.
enum Feed {
    Ranges { url: tauri::Url, headers: Vec<(String, String)> },
    /// A server without ranges: the one answer's body, as it comes.
    Whole(reqwest::Response),
}

fn request(url: &tauri::Url, headers: &[(String, String)], from: u64, to: u64) -> reqwest::RequestBuilder {
    let mut r = crate::proxy::client()
        .get(url.clone())
        .header(reqwest::header::RANGE, format!("bytes={from}-{to}"));
    for (k, v) in headers {
        r = r.header(k.as_str(), v.as_str());
    }
    r
}

fn header_of(resp: &reqwest::Response, name: reqwest::header::HeaderName) -> Option<String> {
    resp.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string)
}

impl HttpSource {
    fn open(url: tauri::Url, headers: Vec<(String, String)>) -> Result<(HttpSource, Option<String>), SourceError> {
        use tauri::async_runtime::block_on;
        // The request is made inside the runtime: its timeouts (net_guard.rs) need its timer.
        let resp = block_on(async { request(&url, &headers, 0, CHUNK - 1).send().await })
            .map_err(|e| SourceError::Network(format!("serveur injoignable : {}", e.without_url())))?;
        let status = resp.status();
        let mime = header_of(&resp, reqwest::header::CONTENT_TYPE);
        let (seekable, len, buf, feed) = if status == reqwest::StatusCode::PARTIAL_CONTENT {
            let len = header_of(&resp, reqwest::header::CONTENT_RANGE).as_deref().and_then(crate::proxy::total_of);
            let body = block_on(resp.bytes()).map_err(|e| SourceError::Network(format!("flux interrompu : {}", e.without_url())))?;
            (true, len, body.to_vec(), Feed::Ranges { url, headers })
        } else if status.is_success() {
            (false, resp.content_length(), Vec::new(), Feed::Whole(resp))
        } else {
            return Err(SourceError::Unsupported(format!("le serveur répond {status}")));
        };
        let eof = match (&feed, len) {
            (Feed::Ranges { .. }, Some(l)) => buf.len() as u64 >= l,
            (Feed::Ranges { .. }, None) => (buf.len() as u64) < CHUNK,
            (Feed::Whole(_), _) => false,
        };
        let shared = Arc::new(Shared {
            state: Mutex::new(State { start: 0, buf, read_pos: 0, eof, error: None, generation: 0, closed: false }),
            cond: Condvar::new(),
            seekable,
            len,
        });
        let net = shared.clone();
        std::thread::Builder::new()
            .name("kaona-audio-net".into())
            .spawn(move || fetch(net, feed))
            .map_err(|e| SourceError::Network(e.to_string()))?;
        Ok((HttpSource { shared, pos: 0 }, mime))
    }
}

/// One range, tried again twice if the connection drops, unless the source is gone. Ok(None): the end.
fn fetch_range(url: &tauri::Url, headers: &[(String, String)], from: u64, to: u64, gone: &dyn Fn() -> bool) -> Result<Option<Vec<u8>>, String> {
    let mut last = String::new();
    for attempt in 0..3 {
        if attempt > 0 {
            if gone() {
                return Err(last);
            }
            std::thread::sleep(Duration::from_millis(500));
        }
        let res = tauri::async_runtime::block_on(async {
            let r = request(url, headers, from, to).send().await?;
            let status = r.status();
            let body = r.bytes().await?;
            Ok::<_, reqwest::Error>((status, body))
        });
        match res {
            Ok((s, b)) if s == reqwest::StatusCode::PARTIAL_CONTENT => {
                return Ok(if b.is_empty() { None } else { Some(b.to_vec()) });
            }
            Ok((s, _)) if s == reqwest::StatusCode::RANGE_NOT_SATISFIABLE => return Ok(None),
            Ok((s, _)) => return Err(format!("le serveur répond {s} à une plage")),
            Err(e) => last = format!("flux interrompu : {}", e.without_url()),
        }
    }
    Err(last)
}

/// The network thread: keeps AHEAD bytes ready past the decoder.
fn fetch(shared: Arc<Shared>, mut feed: Feed) {
    loop {
        let (generation, from) = {
            let mut g = shared.lock();
            loop {
                if g.closed {
                    return;
                }
                let full = g.end().saturating_sub(g.read_pos.max(g.start)) >= AHEAD;
                if !(g.eof || g.error.is_some() || full) {
                    break;
                }
                g = shared.cond.wait(g).unwrap_or_else(|e| e.into_inner());
            }
            (g.generation, g.end())
        };
        let got = match &mut feed {
            Feed::Whole(resp) => match tauri::async_runtime::block_on(resp.chunk()) {
                Ok(b) => Ok(b.map(|b| b.to_vec())),
                Err(e) => Err(format!("flux interrompu : {}", e.without_url())),
            },
            Feed::Ranges { url, headers } => {
                let to = match shared.len {
                    Some(l) => (from + CHUNK).min(l).saturating_sub(1),
                    None => from + CHUNK - 1,
                };
                fetch_range(url, headers, from, to, &|| shared.lock().closed)
            }
        };
        let mut g = shared.lock();
        if g.generation != generation || g.closed {
            continue;
        }
        match got {
            Ok(Some(b)) => {
                let short = (b.len() as u64) < CHUNK;
                g.buf.extend_from_slice(&b);
                g.eof = match (shared.len, &feed) {
                    (Some(l), _) => g.end() >= l,
                    (None, Feed::Ranges { .. }) => short,
                    (None, Feed::Whole(_)) => false,
                };
            }
            Ok(None) => g.eof = true,
            Err(e) => g.error = Some(e),
        }
        shared.cond.notify_all();
    }
}

impl Read for HttpSource {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if out.is_empty() {
            return Ok(0);
        }
        let sh = &*self.shared;
        let mut g = sh.lock();
        loop {
            if self.pos >= g.start && self.pos < g.end() {
                let off = (self.pos - g.start) as usize;
                let n = out.len().min(g.buf.len() - off);
                out[..n].copy_from_slice(&g.buf[off..off + n]);
                self.pos += n as u64;
                g.read_pos = self.pos;
                let behind = self.pos - g.start;
                if behind > BEHIND + CHUNK {
                    let cut = behind - BEHIND;
                    g.buf.drain(..cut as usize);
                    g.start += cut;
                }
                sh.cond.notify_all();
                return Ok(n);
            }
            if g.eof && self.pos >= g.end() {
                return Ok(0);
            }
            if self.pos < g.start || self.pos > g.end() + CHUNK {
                if !sh.seekable {
                    return Err(io::Error::new(io::ErrorKind::Unsupported, "flux sans plages"));
                }
                g.restart(self.pos, sh.len);
                sh.cond.notify_all();
                continue;
            }
            if let Some(e) = &g.error {
                return Err(io::Error::other(e.clone()));
            }
            let (next, wait) = sh.cond.wait_timeout(g, STALL).unwrap_or_else(|e| e.into_inner());
            g = next;
            if wait.timed_out() && self.pos >= g.end() && !g.eof {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "le serveur ne répond plus"));
            }
        }
    }
}

impl Seek for HttpSource {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let sh = &*self.shared;
        let new = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::Current(d) => self.pos.checked_add_signed(d),
            SeekFrom::End(d) => match sh.len {
                Some(l) => l.checked_add_signed(d),
                None => return Err(io::Error::new(io::ErrorKind::Unsupported, "longueur inconnue")),
            },
        }
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "position négative"))?;
        let mut g = sh.lock();
        let inside = new >= g.start && new <= g.end() + CHUNK;
        if !inside {
            if !sh.seekable {
                return Err(io::Error::new(io::ErrorKind::Unsupported, "flux sans plages"));
            }
            g.restart(new, sh.len);
        }
        self.pos = new;
        g.read_pos = new;
        sh.cond.notify_all();
        Ok(new)
    }
}

impl MediaSource for HttpSource {
    fn is_seekable(&self) -> bool {
        self.shared.seekable
    }

    fn byte_len(&self) -> Option<u64> {
        self.shared.len
    }
}

impl Drop for HttpSource {
    fn drop(&mut self) {
        self.shared.lock().closed = true;
        self.shared.cond.notify_all();
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    #[cfg(windows)]
    #[test]
    fn local_paths() {
        assert_eq!(path_of("http://asset.localhost/E%3A%5CMusique%5Ca.flac"), Some(PathBuf::from(r"E:\Musique\a.flac")));
        assert_eq!(
            path_of("http://asset.localhost/E%3A%5CMusique%5CB%C3%A9b%C3%A9%20(1).flac"),
            Some(PathBuf::from(r"E:\Musique\Bébé (1).flac"))
        );
        assert_eq!(path_of("file:///E:/a.flac"), Some(PathBuf::from(r"E:\a.flac")));
        assert_eq!(path_of("file:///E:/Mes%20titres/a.flac"), Some(PathBuf::from(r"E:\Mes titres\a.flac")));
        assert_eq!(path_of("https://nas/Audio/1/stream?static=true"), None);
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(ext_of("/Audio/x/stream.flac?static=true"), Some("flac".into()));
        assert_eq!(ext_of(r"E:\Musique\a.FLAC"), Some("flac".into()));
        assert_eq!(ext_of("/rest/stream"), None);
    }

    // A Mac: convertFileSrc's asset://localhost/<encoded path>, file:// paths.
    #[cfg(target_os = "macos")]
    #[test]
    fn local_paths() {
        assert_eq!(
            path_of("asset://localhost/%2FUsers%2Fme%2FMusic%2FB%C3%A9b%C3%A9%20(1).flac"),
            Some(PathBuf::from("/Users/me/Music/Bébé (1).flac"))
        );
        assert_eq!(path_of("file:///Users/me/Mes%20titres/a.flac"), Some(PathBuf::from("/Users/me/Mes titres/a.flac")));
        assert_eq!(path_of("https://nas/Audio/1/stream?static=true"), None);
        assert_eq!(ext_of("/Users/me/a.FLAC"), Some("flac".into()));
    }

    /// A tiny HTTP server for `body`, with ranges when `ranges`, else the
    /// whole file each time. Returns a stream address on it.
    pub(crate) fn serve(body: Vec<u8>, ranges: bool) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let body = Arc::new(body);
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                let Ok(mut conn) = conn else { continue };
                let body = body.clone();
                std::thread::spawn(move || {
                    let mut req = Vec::new();
                    let mut byte = [0u8; 1];
                    while !req.ends_with(b"\r\n\r\n") {
                        match conn.read(&mut byte) {
                            Ok(1) => req.push(byte[0]),
                            _ => return,
                        }
                    }
                    let req = String::from_utf8_lossy(&req).to_string();
                    let range = req
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("range:").map(|v| v.trim().to_string()))
                        .and_then(|v| crate::proxy::parse_range(&v));
                    let len = body.len() as u64;
                    let (head, part) = match (ranges, range) {
                        (true, Some((a, _))) if a >= len => {
                            let _ = write!(conn, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                            return;
                        }
                        (true, Some((a, b))) => {
                            let b = b.unwrap_or(len - 1).min(len - 1);
                            (
                                format!("HTTP/1.1 206 Partial Content\r\nContent-Type: audio/wav\r\nContent-Range: bytes {a}-{b}/{len}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", b - a + 1),
                                a as usize..b as usize + 1,
                            )
                        }
                        _ => (
                            format!("HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n"),
                            0..len as usize,
                        ),
                    };
                    let _ = conn.write_all(head.as_bytes());
                    let _ = conn.write_all(&body[part]);
                });
            }
        });
        format!("http://{addr}/stream?static=true")
    }

    #[test]
    fn http_ranges_seek() {
        // 3.5 MiB of a known pattern: several ranges.
        let body: Vec<u8> = (0..(7u32 << 19)).map(|i| (i % 251) as u8).collect();
        let url = serve(body.clone(), true);
        let mut opened = open(&url, &[]).unwrap();
        assert_eq!(opened.mime.as_deref(), Some("audio/wav"));
        assert!(opened.media.is_seekable());
        assert_eq!(opened.media.byte_len(), Some(body.len() as u64));
        let mut head = [0u8; 16];
        opened.media.read_exact(&mut head).unwrap();
        assert_eq!(&head[..], &body[..16]);
        // Far ahead (a new range), to the end, then back near the start.
        let at = 3 * (1 << 20) + 12345;
        opened.media.seek(SeekFrom::Start(at)).unwrap();
        let mut mid = [0u8; 4096];
        opened.media.read_exact(&mut mid).unwrap();
        assert_eq!(&mid[..], &body[at as usize..at as usize + 4096]);
        opened.media.seek(SeekFrom::End(-10)).unwrap();
        let mut tail = Vec::new();
        opened.media.read_to_end(&mut tail).unwrap();
        assert_eq!(&tail[..], &body[body.len() - 10..]);
        opened.media.seek(SeekFrom::Start(5)).unwrap();
        let mut all = Vec::new();
        opened.media.read_to_end(&mut all).unwrap();
        assert_eq!(&all[..], &body[5..]);
        assert!(opened.buffer.unwrap().ready(1 << 20));
    }

    /// A server that gives the first range of a long file, then never answers: the source dropped, its network
    /// thread lets the connection go after the read timeout (net_guard.rs) and asks nothing more.
    #[test]
    fn a_stalled_server_does_not_hold_the_network_thread() {
        use std::io::Read;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::mpsc;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let stalled = Arc::new(AtomicUsize::new(0));
        let (let_go, released) = mpsc::channel::<()>();
        let (waiting, asked) = mpsc::channel::<()>();
        let count = stalled.clone();
        std::thread::spawn(move || {
            for conn in listener.incoming() {
                let Ok(mut conn) = conn else { continue };
                let (count, let_go, waiting) = (count.clone(), let_go.clone(), waiting.clone());
                std::thread::spawn(move || loop {
                    let mut req = Vec::new();
                    let mut byte = [0u8; 1];
                    while !req.ends_with(b"\r\n\r\n") {
                        match conn.read(&mut byte) {
                            Ok(1) => req.push(byte[0]),
                            _ => return,
                        }
                    }
                    let first = String::from_utf8_lossy(&req).to_ascii_lowercase().contains("range: bytes=0-");
                    if first {
                        let _ = write!(conn, "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-{}/{}\r\nContent-Length: {CHUNK}\r\n\r\n", CHUNK - 1, 16 * CHUNK);
                        let _ = conn.write_all(&vec![7u8; CHUNK as usize]);
                        continue;
                    }
                    // Silent: waits for the client to give up.
                    count.fetch_add(1, Ordering::SeqCst);
                    let _ = waiting.send(());
                    let mut rest = [0u8; 64];
                    while matches!(conn.read(&mut rest), Ok(n) if n > 0) {}
                    let _ = let_go.send(());
                    return;
                });
            }
        });
        let opened = open(&format!("http://{addr}/film"), &[]).unwrap();
        // The second range asked, and left unanswered: then the song is let go.
        asked.recv_timeout(Duration::from_secs(5)).expect("the second range is asked");
        drop(opened);
        assert!(
            released.recv_timeout(crate::net_guard::READ_TIMEOUT + Duration::from_secs(8)).is_ok(),
            "the network thread still holds a stalled connection"
        );
        // No new attempt once the source is gone.
        std::thread::sleep(Duration::from_secs(2));
        assert_eq!(stalled.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn http_without_ranges() {
        let body: Vec<u8> = (0..300_000u32).map(|i| (i % 253) as u8).collect();
        let url = serve(body.clone(), false);
        let mut opened = open(&url, &[]).unwrap();
        assert!(!opened.media.is_seekable());
        assert_eq!(opened.media.byte_len(), Some(body.len() as u64));
        let mut all = Vec::new();
        opened.media.read_to_end(&mut all).unwrap();
        assert_eq!(all, body);
        // Back within what is held still works; nothing is fetched again.
        opened.media.seek(SeekFrom::Start(100)).unwrap();
        let mut again = [0u8; 8];
        opened.media.read_exact(&mut again).unwrap();
        assert_eq!(&again[..], &body[100..108]);
    }
}
