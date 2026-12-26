//! A local relay for live radios (Windows and the iPhone).
//!
//! Web Audio hears only what answers with CORS, so with the equalizer on a
//! stream goes through the relay (proxy.rs). But a custom scheme's answer is
//! held whole before it is handed over, and a radio never ends: the relay
//! waited for an end that never came and nothing played. A live stream is
//! relayed here instead, as it comes: a server on 127.0.0.1 only, a port picked
//! by the system, a random token in the path, the app's own pages as origins.
//! Linux has the same for files and songs (local_media.rs).
//!
//! `a?u=…`: the same stream, asked with its titles (`Icy-MetaData: 1`). The
//! titles are filtered out (an <audio> element cannot read them), and the
//! sound under a title that marks an inserted segment is not handed over
//! (AdStrip), for at most AD_MOST_SECS a connection. The radio's own programme
//! is untouched.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use crate::proxy;

/// A request's line and headers together, at most.
const MAX_HEAD: u64 = 8 * 1024;
/// Connections served at once, at most; the next ones are closed. A radio holds one.
const MAX_CONNS: usize = 32;
/// The sound between two titles (`icy-metaint`), at most: it is held whole before the first title.
/// Servers send 8 000 to 16 000; radio_icy.rs reads no more than this for a title either.
const MAX_METAINT: usize = 256 * 1024;
static CONNS: AtomicUsize = AtomicUsize::new(0);

/// "http://127.0.0.1:<port>/<token>", or None when the server could not start
/// (a radio then plays without the equalizer's relay, as before).
pub fn base() -> Option<String> {
    static BASE: OnceLock<Option<String>> = OnceLock::new();
    BASE.get_or_init(|| match start() {
        Ok(b) => Some(b),
        Err(e) => {
            eprintln!("[live-relay] pas de relais local : {e}");
            None
        }
    })
    .clone()
}

/// 128 bits from the system's randomness (BCryptGenRandom, SecRandomCopyBytes, getrandom), as local_media.rs
/// reads /dev/urandom.
fn token() -> std::io::Result<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| std::io::Error::other(e.to_string()))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// The connection's `Host` is this server's own (127.0.0.1 or localhost, its port): a page whose name was made
/// to point at 127.0.0.1 (DNS rebinding) names its own host and is refused.
fn host_ok(host: Option<&str>, port: u16) -> bool {
    let Some(h) = host else { return false };
    let h = h.trim();
    h.eq_ignore_ascii_case(&format!("127.0.0.1:{port}")) || h.eq_ignore_ascii_case(&format!("localhost:{port}"))
}

/// One connection counted while it is served (MAX_CONNS), in the server's count (CONNS).
struct Counted(&'static AtomicUsize);
impl Counted {
    fn take(conns: &'static AtomicUsize) -> Option<Counted> {
        let mut n = conns.load(Ordering::Relaxed);
        loop {
            if n >= MAX_CONNS {
                return None;
            }
            match conns.compare_exchange_weak(n, n + 1, Ordering::AcqRel, Ordering::Relaxed) {
                Ok(_) => return Some(Counted(conns)),
                Err(now) => n = now,
            }
        }
    }
}
impl Drop for Counted {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

fn start() -> std::io::Result<String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    let prefix = format!("/{}/", token()?);
    let base = format!("http://127.0.0.1:{port}{}", prefix.trim_end_matches('/'));
    std::thread::Builder::new().name("kaona-live".into()).spawn(move || {
        let mut listener = listener;
        loop {
            match listener.accept() {
                Ok((conn, _)) => {
                    // Too many at once: this one is closed, the others go on.
                    let Some(counted) = Counted::take(&CONNS) else {
                        drop(conn);
                        continue;
                    };
                    let prefix = prefix.clone();
                    let _ = std::thread::Builder::new().name("kaona-live-conn".into()).spawn(move || {
                        let _counted = counted;
                        let _ = serve(conn, &prefix, port);
                    });
                }
                // iOS may take back the socket of an app left suspended (22 Nov.: the iPhone uses the relay
                // too): listen again on the same port, so the address the page holds still answers. Never a
                // loop spinning on the same error.
                Err(_) => {
                    std::thread::sleep(Duration::from_millis(500));
                    if let Ok(again) = TcpListener::bind(("127.0.0.1", port)) {
                        listener = again;
                    }
                }
            }
        }
    })?;
    Ok(base)
}

struct Head {
    method: String,
    target: String,
    headers: Vec<(String, String)>,
}

impl Head {
    fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

fn read_head(r: &mut impl BufRead) -> std::io::Result<Option<Head>> {
    // No more than MAX_HEAD read, line and headers together: a request longer than that is not served.
    let mut r = Read::take(&mut *r, MAX_HEAD);
    let mut line = String::new();
    if r.read_line(&mut line)? == 0 || !line.ends_with('\n') {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let (Some(method), Some(target)) = (parts.next(), parts.next()) else {
        return Ok(None);
    };
    let (method, target) = (method.to_string(), target.to_string());
    let mut headers = Vec::new();
    loop {
        line.clear();
        if r.read_line(&mut line)? == 0 {
            // The end of the connection or of MAX_HEAD before the blank line: not a whole request.
            return Ok(None);
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        if headers.len() > 100 {
            return Ok(None);
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_string(), v.trim().to_string()));
        }
    }
    Ok(Some(Head { method, target, headers }))
}

fn reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        421 => "Misdirected Request",
        502 => "Bad Gateway",
        _ => "",
    }
}

fn write_head(w: &mut impl Write, code: u16, headers: &[(String, String)]) -> std::io::Result<()> {
    let mut out = format!("HTTP/1.1 {code} {}\r\n", reason(code));
    for (k, v) in headers {
        out.push_str(&format!("{k}: {v}\r\n"));
    }
    out.push_str("Connection: close\r\n\r\n");
    w.write_all(out.as_bytes())
}

fn plain(w: &mut impl Write, code: u16, cors: &[(String, String)], msg: &str) -> std::io::Result<()> {
    let mut h = cors.to_vec();
    h.push(("Content-Type".into(), "text/plain; charset=utf-8".into()));
    h.push(("Content-Length".into(), msg.len().to_string()));
    write_head(w, code, &h)?;
    w.write_all(msg.as_bytes())
}

fn serve(conn: TcpStream, prefix: &str, port: u16) -> std::io::Result<()> {
    conn.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut reader = BufReader::new(conn.try_clone()?);
    let mut w = conn;
    let Some(head) = read_head(&mut reader)? else {
        return Ok(());
    };
    // Without the token, nothing is there.
    let Some(rest) = head.target.strip_prefix(prefix) else {
        return plain(&mut w, 404, &[], "");
    };
    if !host_ok(head.get("Host"), port) {
        return plain(&mut w, 421, &[], "hôte refusé");
    }
    // The page reading the answer (Web Audio) names its origin: only the app's are let through.
    let origin = head.get("Origin");
    if origin.is_some_and(|o| !proxy::ORIGINS.contains(&o)) {
        return plain(&mut w, 403, &[], "origine refusée");
    }
    let cors: Vec<(String, String)> = origin
        .map(|o| vec![("Access-Control-Allow-Origin".into(), o.to_string()), ("Vary".into(), "Origin".into())])
        .unwrap_or_default();
    match head.method.as_str() {
        "OPTIONS" => {
            let mut h = cors.clone();
            h.push(("Access-Control-Allow-Methods".into(), "GET, HEAD".into()));
            h.push(("Content-Length".into(), "0".into()));
            write_head(&mut w, 204, &h)
        }
        "GET" | "HEAD" if rest.starts_with("r?") => relay(&mut w, &head, &cors, rest, false),
        "GET" | "HEAD" if rest.starts_with("a?") => relay(&mut w, &head, &cors, &format!("r?{}", &rest[2..]), true),
        "GET" | "HEAD" => plain(&mut w, 404, &cors, ""),
        _ => plain(&mut w, 405, &cors, ""),
    }
}

/// The stream as it comes, with its type and no length: the element plays it as it plays the radio itself.
/// No range is passed on (a live stream has none). It ends when the element closes the connection (another
/// song, the app closed) or when the radio does.
fn relay(w: &mut TcpStream, head: &Head, cors: &[(String, String)], rest: &str, no_ads: bool) -> std::io::Result<()> {
    let (upstream, extra) = match proxy::target_of(&format!("http://127.0.0.1/{rest}")) {
        Ok(t) => t,
        Err(msg) => return plain(w, 400, cors, msg),
    };
    let fetch_name = if no_ads { fetch_name(upstream.host_str().unwrap_or("")) } else { None };
    tauri::async_runtime::block_on(async {
        use tauri::http::header;
        let mut call = proxy::client().get(upstream).header(header::ACCEPT_ENCODING, "identity");
        for (k, v) in &extra {
            call = call.header(k.as_str(), v.as_str());
        }
        if no_ads {
            call = call.header("Icy-MetaData", "1");
            if let Some(name) = fetch_name {
                call = call.header(header::USER_AGENT, name);
            }
        }
        let mut resp = match call.send().await {
            Ok(r) => r,
            Err(e) => return plain(w, 502, cors, &format!("radio injoignable : {e}")),
        };
        if !resp.status().is_success() {
            return plain(w, 502, cors, "la radio refuse ce flux");
        }
        let mut h = cors.to_vec();
        if let Some(v) = resp.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()) {
            h.push(("Content-Type".into(), v.to_string()));
        }
        h.push(("Accept-Ranges".into(), "none".into()));
        h.push(("Cache-Control".into(), "no-store".into()));
        // A server that sends no titles (no icy-metaint): its stream as it comes.
        let metaint = resp.headers().get("icy-metaint").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
        // The sound before the first title is held whole (AdStrip): never a server's word for how much.
        if no_ads && metaint > MAX_METAINT {
            return plain(w, 502, cors, "titres du flux trop espacés");
        }
        let kbps = resp.headers().get("icy-br").and_then(|v| v.to_str().ok()).and_then(|v| v.split(',').next()?.trim().parse::<u32>().ok()).unwrap_or(128);
        let mut strip = if no_ads && metaint > 0 { Some(AdStrip::new(metaint, kbps)) } else { None };
        write_head(w, 200, &h)?;
        if head.method == "HEAD" {
            return Ok(());
        }
        let mut out = Vec::with_capacity(64 * 1024);
        while let Some(chunk) = resp.chunk().await.map_err(std::io::Error::other)? {
            match strip.as_mut() {
                Some(st) => {
                    out.clear();
                    st.feed(&chunk, &mut out);
                    if !out.is_empty() {
                        w.write_all(&out)?;
                    }
                }
                None => w.write_all(&chunk)?,
            }
        }
        Ok(())
    })
}

/// The client name the relay gives itself to some stations' servers (`User-Agent`), instead of none. A station
/// that does not answer as expected still goes through AdStrip.
fn fetch_name(host: &str) -> Option<&'static str> {
    let host = host.to_ascii_lowercase();
    let nova = host.ends_with(".nova-infra.fr") || host.ends_with(".ice.infomaniak.ch");
    let kexp = host.starts_with("kexp") && host.ends_with(".streamguys1.com");
    (nova || kexp).then_some(concat!("Kaona-fetch/", env!("CARGO_PKG_VERSION")))
}

/// The longest inserted segment left out, in seconds of sound: past it, everything is handed over (a server that
/// would mark its whole programme so is still heard).
const AD_MOST_SECS: u64 = 60;

/// A stream with its titles in (`icy-metaint` bytes of sound, one byte L, L × 16 bytes of titles, again):
/// the sound without the titles, and without the sound under a title that marks an inserted segment. The segment
/// ends with a title that does not mark one, or when the length it announced (`durationMilliseconds`) has gone by
/// in bytes of sound at the stream's rate, at most AD_MOST_SECS.
pub(crate) struct AdStrip {
    metaint: usize,
    bytes_per_sec: u64,
    /// Sound left before the next title block.
    sound_left: usize,
    /// The title block being read: its length when known, and what came of it.
    meta_len: Option<usize>,
    meta: Vec<u8>,
    /// Sound still to drop under the marked segment on air (0: none).
    ad_left: u64,
    /// The sound before the first title, held until that title says whether it is marked (a marked segment may
    /// begin with the stream). None once it is said.
    held: Option<Vec<u8>>,
    /// All the sound dropped on this connection: never more than AD_MOST_SECS of it (a title that marks a
    /// segment again and again does not start the count again).
    dropped: u64,
}

impl AdStrip {
    pub(crate) fn new(metaint: usize, kbps: u32) -> Self {
        AdStrip { metaint, bytes_per_sec: (kbps.clamp(8, 1024) as u64) * 1000 / 8, sound_left: metaint, meta_len: None, meta: Vec::new(), ad_left: 0, held: Some(Vec::new()), dropped: 0 }
    }

    /// What a title block says: Some(bytes of sound to drop) for a marked segment, Some(0) for something else
    /// (its end), None for nothing new (an empty block).
    fn verdict(&self, block: &[u8]) -> Option<u64> {
        let s = String::from_utf8_lossy(block);
        let s = s.trim_end_matches('\0').trim();
        if s.is_empty() {
            return None;
        }
        if !s.contains("adw_ad='true'") {
            return Some(0);
        }
        let ms: u64 = s
            .split("durationMilliseconds='")
            .nth(1)
            .and_then(|r| r.split('\'').next())
            .and_then(|v| v.trim().parse().ok())
            .unwrap_or(AD_MOST_SECS * 1000);
        let ms = ms.min(AD_MOST_SECS * 1000);
        Some((ms * self.bytes_per_sec / 1000).max(1))
    }

    fn cap_left(&self) -> u64 {
        (AD_MOST_SECS * self.bytes_per_sec).saturating_sub(self.dropped)
    }

    /// The first title read (or the first block without one): the sound held is the marked segment's, counted in
    /// what is dropped, or the programme's, handed over.
    fn settle(&mut self, said: Option<u64>, out: &mut Vec<u8>) {
        let Some(h) = self.held.take() else { return };
        if matches!(said, Some(d) if d > 0) {
            let n = (h.len() as u64).min(self.cap_left());
            self.dropped += n;
            self.ad_left = self.ad_left.saturating_sub(n);
            out.extend_from_slice(&h[n as usize..]);
        } else {
            out.extend_from_slice(&h);
        }
    }

    pub(crate) fn feed(&mut self, mut input: &[u8], out: &mut Vec<u8>) {
        while !input.is_empty() {
            if let Some(len) = self.meta_len {
                let n = (len - self.meta.len()).min(input.len());
                self.meta.extend_from_slice(&input[..n]);
                input = &input[n..];
                if self.meta.len() == len {
                    let said = self.verdict(&self.meta);
                    if let Some(drop) = said {
                        self.ad_left = drop;
                    }
                    self.settle(said, out);
                    self.meta.clear();
                    self.meta_len = None;
                    self.sound_left = self.metaint;
                }
            } else if self.sound_left == 0 {
                let len = input[0] as usize * 16;
                input = &input[1..];
                if len == 0 {
                    self.settle(None, out);
                    self.sound_left = self.metaint;
                } else {
                    self.meta_len = Some(len);
                }
            } else {
                let n = self.sound_left.min(input.len());
                let sound = &input[..n];
                if let Some(h) = self.held.as_mut() {
                    h.extend_from_slice(sound);
                } else {
                    let skip = self.ad_left.min(n as u64).min(self.cap_left()) as usize;
                    self.ad_left -= skip as u64;
                    self.dropped += skip as u64;
                    out.extend_from_slice(&sound[skip..]);
                }
                self.sound_left -= n;
                input = &input[n..];
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn token_host_and_head_bounds() {
        // Host: this server's own only.
        assert!(host_ok(Some("127.0.0.1:5123"), 5123));
        assert!(host_ok(Some("localhost:5123"), 5123));
        assert!(host_ok(Some("LOCALHOST:5123 "), 5123));
        for bad in [None, Some(""), Some("evil.example"), Some("evil.example:5123"), Some("127.0.0.1:80"), Some("127.0.0.1"), Some("[::1]:5123")] {
            assert!(!host_ok(bad, 5123), "{bad:?}");
        }
        // A whole request is read; one longer than MAX_HEAD, or cut before its blank line, is not.
        let ok = "GET /t/r?u=x HTTP/1.1\r\nHost: 127.0.0.1:1\r\nOrigin: tauri://localhost\r\n\r\n";
        let head = read_head(&mut std::io::Cursor::new(ok.as_bytes())).unwrap().unwrap();
        assert_eq!(head.target, "/t/r?u=x");
        assert_eq!(head.get("host"), Some("127.0.0.1:1"));
        let long = format!("GET /t HTTP/1.1\r\nX-Big: {}\r\n\r\n", "a".repeat(MAX_HEAD as usize));
        assert!(read_head(&mut std::io::Cursor::new(long.as_bytes())).unwrap().is_none());
        let long_line = format!("GET /{} HTTP/1.1\r\n\r\n", "a".repeat(MAX_HEAD as usize));
        assert!(read_head(&mut std::io::Cursor::new(long_line.as_bytes())).unwrap().is_none());
        assert!(read_head(&mut std::io::Cursor::new(&b"GET /t HTTP/1.1\r\nHost: x\r\n"[..])).unwrap().is_none(), "cut before the blank line");
        // Connections counted, the 33rd refused, a place freed when one ends. On a count of its own: the tests
        // beside this one have a server running, whose connections are in CONNS.
        static HERE: AtomicUsize = AtomicUsize::new(0);
        let mut held: Vec<Counted> = std::iter::from_fn(|| Counted::take(&HERE)).take(MAX_CONNS + 5).collect();
        assert_eq!(held.len(), MAX_CONNS);
        assert!(Counted::take(&HERE).is_none());
        held.pop();
        let again = Counted::take(&HERE);
        assert!(again.is_some() && Counted::take(&HERE).is_none(), "one place freed, one taken");
        drop((held, again));
        assert_eq!(HERE.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn fetch_name_only_for_nova() {
        assert!(fetch_name("novazz.ice.infomaniak.ch").unwrap().starts_with("Kaona-fetch/"));
        assert!(fetch_name("nova-soul.ice.infomaniak.ch").is_some());
        assert!(fetch_name("nova-plage.nova-infra.fr").is_some());
        assert!(fetch_name("radiomeuh.ice.infomaniak.ch").is_some());
        assert!(fetch_name("stream-relay-geo.ntslive.net").is_none());
        assert!(fetch_name("kexp-mp3-128.streamguys1.com").is_some());
        assert!(fetch_name("other-radio.streamguys1.com").is_none());
        assert!(fetch_name("nova.example.com").is_none());
    }

    /// A stream as a server with titles sends it: blocks of `metaint` bytes of sound, each followed by its title.
    fn icy(metaint: usize, parts: &[(u8, &str)]) -> Vec<u8> {
        let mut v = Vec::new();
        for (sound, title) in parts {
            v.extend(std::iter::repeat(*sound).take(metaint));
            let mut t = title.as_bytes().to_vec();
            while t.len() % 16 != 0 {
                t.push(0);
            }
            v.push((t.len() / 16) as u8);
            v.extend_from_slice(&t);
        }
        v
    }

    /// Fed in pieces of every size: the same sound out.
    fn through(strip: &mut AdStrip, data: &[u8], piece: usize) -> Vec<u8> {
        let mut out = Vec::new();
        for c in data.chunks(piece) {
            strip.feed(c, &mut out);
        }
        out
    }

    #[test]
    fn the_titles_are_taken_out_of_the_sound() {
        let data = icy(100, &[(1, "StreamTitle='A - B';"), (2, ""), (3, "StreamTitle='C - D';")]);
        for piece in [1, 7, 100, 4096] {
            let out = through(&mut AdStrip::new(100, 128), &data, piece);
            let mut want = vec![1u8; 100];
            want.extend(vec![2u8; 100]);
            want.extend(vec![3u8; 100]);
            assert_eq!(out, want, "pieces of {piece}");
        }
    }

    #[test]
    fn the_sound_under_an_advert_is_dropped_until_the_programme() {
        // A segment marked at the first title, then the song's title.
        let ad = "StreamTitle='';adw_ad='true';durationMilliseconds='3790';adId='260425';insertionType='preroll';";
        let data = icy(100, &[(1, ad), (9, ""), (9, ""), (5, "StreamTitle='Jack Ruby - Nubia';"), (6, "")]);
        for piece in [3, 100, 4096] {
            let out = through(&mut AdStrip::new(100, 128), &data, piece);
            // A title comes after its block of sound: the marked segment is all before the song's title (1, 9, 9, 5),
            // the song after it (6).
            let want = vec![6u8; 100];
            assert_eq!(out, want, "pieces of {piece}");
        }
    }

    #[test]
    fn an_advert_without_a_title_after_it_ends_at_its_length() {
        // No title after the marked segment: it ends at its length; 1 s at 8 kbps is 1000 bytes.
        let ad = "StreamTitle='';adw_ad='true';durationMilliseconds='1000';adId='0';insertionType='preroll';";
        let mut parts = vec![(0u8, ad)];
        for _ in 0..30 {
            parts.push((4u8, ""));
        }
        let data = icy(100, &parts);
        let out = through(&mut AdStrip::new(100, 8), &data, 64);
        // 1000 bytes dropped from the first one (the 100 before the marked title among them), 2100 of 4 kept.
        assert_eq!(out.len(), 100 + 3000 - 1000);
        assert!(out.iter().all(|b| *b == 4));
    }

    #[test]
    fn an_endless_advert_stops_being_dropped() {
        let ad = "StreamTitle='';adw_ad='true';";
        let data = icy(1000, &vec![(4u8, ad); 200]);
        // 60 s at 16 kbps: 120 000 bytes dropped at most, of 200 000.
        let out = through(&mut AdStrip::new(1000, 16), &data, 4096);
        assert_eq!(out.len(), 200_000 - 120_000);
    }

    #[test]
    fn a_stream_without_adverts_loses_only_its_titles() {
        // Titles, none marked: the sound before the first title is the programme's.
        let data = icy(50, &[(7, ""), (8, "StreamTitle='X - Y';")]);
        let out = through(&mut AdStrip::new(50, 128), &data, 9);
        let mut want = vec![7u8; 50];
        want.extend(vec![8u8; 50]);
        assert_eq!(out, want);
    }

    #[test]
    fn tokens_differ_and_are_128_bits() {
        let (a, b) = (token().unwrap(), token().unwrap());
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }

    /// A radio: headers without a length, then a body that never ends.
    fn endless_radio() -> u16 {
        let up = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = up.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut c in up.incoming().flatten() {
                std::thread::spawn(move || {
                    let mut r = BufReader::new(c.try_clone().unwrap());
                    let _ = read_head(&mut r);
                    let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Type: audio/aac\r\nicy-name: essai\r\n\r\n");
                    loop {
                        if c.write_all(&[7u8; 4096]).is_err() {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(20));
                    }
                });
            }
        });
        port
    }

    #[test]
    fn a_stream_that_never_ends_is_handed_over_as_it_comes() {
        let up = endless_radio();
        let base = base().expect("server");
        let rest = base.strip_prefix("http://").unwrap();
        let (host, tok) = rest.split_once('/').unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
        write!(s, "GET /{tok}/r?u=http%3A%2F%2F127.0.0.1%3A{up}%2Flive.aac HTTP/1.1\r\nHost: {host}\r\nOrigin: http://tauri.localhost\r\n\r\n").unwrap();
        // The headers and 20 000 bytes arrive although the radio goes on.
        let mut got = Vec::new();
        let mut buf = [0u8; 4096];
        while got.len() < 20_000 {
            let n = s.read(&mut buf).expect("the stream comes as it is sent");
            assert!(n > 0, "closed too early");
            got.extend_from_slice(&buf[..n]);
        }
        let split = got.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let headers = String::from_utf8_lossy(&got[..split]).to_string();
        assert!(headers.starts_with("HTTP/1.1 200"), "{headers}");
        assert!(headers.contains("Content-Type: audio/aac"), "{headers}");
        assert!(headers.contains("Access-Control-Allow-Origin: http://tauri.localhost"), "{headers}");
        assert!(!headers.to_ascii_lowercase().contains("content-length"), "{headers}");
        assert!(got[split + 4..].iter().all(|b| *b == 7));
    }

    /// A radio with titles, when it is asked for them: a marked segment, a song, a last title.
    fn radio_with_titles() -> u16 {
        let up = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = up.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut c in up.incoming().flatten() {
                let mut r = BufReader::new(c.try_clone().unwrap());
                let mut asked = false;
                let mut line = String::new();
                while r.read_line(&mut line).unwrap_or(0) > 2 {
                    asked |= line.trim().eq_ignore_ascii_case("icy-metadata: 1");
                    line.clear();
                }
                let head = "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nConnection: close\r\n";
                if asked {
                    let ad = "StreamTitle='';adw_ad='true';durationMilliseconds='3790';";
                    let _ = write!(c, "{head}icy-metaint: 100\r\nicy-br: 128\r\n\r\n");
                    let _ = c.write_all(&icy(100, &[(1, ad), (9, ""), (5, "StreamTitle='A - B';"), (6, ""), (6, "StreamTitle='C - D';")]));
                } else {
                    let _ = write!(c, "{head}\r\n");
                    let _ = c.write_all(&[3u8; 300]);
                }
            }
        });
        port
    }

    #[test]
    fn the_two_ways_through_the_relay() {
        let up = radio_with_titles();
        let base = base().expect("server");
        let (host, tok) = base.strip_prefix("http://").unwrap().split_once('/').unwrap();
        let sound = |way: &str| -> Vec<u8> {
            let mut s = TcpStream::connect(host).unwrap();
            s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            write!(s, "GET /{tok}/{way}?u=http%3A%2F%2F127.0.0.1%3A{up}%2Flive.mp3 HTTP/1.1\r\nHost: {host}\r\nOrigin: http://tauri.localhost\r\n\r\n").unwrap();
            let mut got = Vec::new();
            let _ = s.read_to_end(&mut got);
            let split = got.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
            let headers = String::from_utf8_lossy(&got[..split]).to_string();
            assert!(headers.starts_with("HTTP/1.1 200"), "{headers}");
            // Heard by the equalizer both ways.
            assert!(headers.contains("Access-Control-Allow-Origin: http://tauri.localhost"), "{headers}");
            got[split + 4..].to_vec()
        };
        assert_eq!(sound("a"), vec![6u8; 200], "neither the titles nor the marked segment");
        assert_eq!(sound("r"), vec![3u8; 300], "as it comes");
    }

    #[test]
    fn nothing_without_the_token_or_from_another_page() {
        let up = endless_radio();
        let base = base().expect("server");
        let rest = base.strip_prefix("http://").unwrap();
        let (host, tok) = rest.split_once('/').unwrap();
        let get = |path: &str, extra: &str| -> String {
            let mut s = TcpStream::connect(host).unwrap();
            s.set_read_timeout(Some(Duration::from_secs(10))).unwrap();
            write!(s, "GET {path} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n").unwrap();
            let mut out = String::new();
            let _ = s.read_to_string(&mut out);
            out
        };
        let target = format!("r?u=http%3A%2F%2F127.0.0.1%3A{up}%2Flive.aac");
        assert!(get(&format!("/00000000000000000000000000000000/{target}"), "").starts_with("HTTP/1.1 404"));
        assert!(get(&format!("/{tok}/{target}"), "Origin: https://www.youtube-nocookie.com\r\n").starts_with("HTTP/1.1 403"));
        assert!(get(&format!("/{tok}/r?u=file%3A%2F%2F%2Fc%3A%2Fsecret.txt"), "").starts_with("HTTP/1.1 400"));
        assert!(get(&format!("/{tok}/f/c%3A%2Fsecret.txt"), "").starts_with("HTTP/1.1 404"));
    }
}
