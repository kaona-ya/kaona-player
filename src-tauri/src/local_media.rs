//! Linux only: the files and the relay served over http://127.0.0.1.
//!
//! WebKitGTK's `<audio>` goes through GStreamer, which cannot read the app's
//! own schemes: a song from a folder (`asset://`) or relayed (`kaonaproxy://`)
//! failed at once with « FormatError », while a `fetch` of the same address
//! worked. So on Linux a small HTTP server listens on 127.0.0.1, on a port the
//! system picks, behind a random token in the path, and `platform.fileUrl` and
//! the relay give its addresses instead (`platform_info().media_base`).
//! Nothing is kept and nothing listens beyond this computer: a file is read a
//! range at a time (songs and pictures only), a relayed stream passes through
//! as it comes.

use std::ffi::OsString;
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::ffi::OsStringExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicUsize;
use std::sync::OnceLock;
use std::time::Duration;

use crate::local_http::{host_ok, read_head, Head, Slot, MAX_CONNS};
use crate::proxy;

/// Connections being served (local_http.rs, MAX_CONNS).
static CONNS: AtomicUsize = AtomicUsize::new(0);

/// An answer nobody has read for that long is given up, and its place freed. Long, as a paused song
/// stops reading too.
const WRITE_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// "http://127.0.0.1:<port>/<token>", or None when the server could not start
/// (the app then keeps the asset: addresses).
pub fn base() -> Option<String> {
    static BASE: OnceLock<Option<String>> = OnceLock::new();
    BASE.get_or_init(|| match start() {
        Ok(b) => Some(b),
        Err(e) => {
            eprintln!("[local-media] pas de serveur local : {e}");
            None
        }
    })
    .clone()
}

fn token() -> std::io::Result<String> {
    let mut b = [0u8; 16];
    File::open("/dev/urandom")?.read_exact(&mut b)?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

fn start() -> std::io::Result<String> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let port = listener.local_addr()?.port();
    let prefix = format!("/{}/", token()?);
    let base = format!("http://127.0.0.1:{port}{}", prefix.trim_end_matches('/'));
    std::thread::Builder::new().name("kaona-media".into()).spawn(move || {
        for conn in listener.incoming().flatten() {
            // Too many at once: this one is closed, the others go on.
            let Some(slot) = Slot::take(&CONNS, MAX_CONNS) else {
                drop(conn);
                continue;
            };
            let prefix = prefix.clone();
            let _ = std::thread::Builder::new()
                .name("kaona-media-conn".into())
                .spawn(move || {
                    let _slot = slot;
                    let _ = serve(conn, &prefix, port);
                });
        }
    })?;
    Ok(base)
}

fn reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        204 => "No Content",
        206 => "Partial Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        416 => "Range Not Satisfiable",
        421 => "Misdirected Request",
        502 => "Bad Gateway",
        _ => "",
    }
}

/// The status line and headers; Content-Length is the caller's.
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
    conn.set_write_timeout(Some(WRITE_TIMEOUT))?;
    let mut reader = BufReader::new(conn.try_clone()?);
    let mut w = conn;
    // No more than 8 KiB of line and headers.
    let Some(head) = read_head(&mut reader)? else {
        return Ok(());
    };
    // Without the token, nothing is there.
    let Some(rest) = head.target.strip_prefix(prefix) else {
        return plain(&mut w, 404, &[], "");
    };
    // This server's own Host only: a page rebinding its name to 127.0.0.1 is refused.
    if !host_ok(head.get("Host"), port) {
        return plain(&mut w, 421, &[], "hôte refusé");
    }
    // The media element asks without Origin; a page reading the answer
    // (Web Audio, fetch) names its own, and only the app's are let through.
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
            h.push(("Access-Control-Allow-Headers".into(), "range".into()));
            h.push(("Access-Control-Allow-Methods".into(), "GET, HEAD".into()));
            h.push(("Content-Length".into(), "0".into()));
            write_head(&mut w, 204, &h)
        }
        "GET" | "HEAD" => {
            if let Some(path) = rest.strip_prefix("f/") {
                serve_file(&mut w, &head, &cors, path)
            } else if rest.starts_with("r?") || rest == "r" {
                serve_relay(&mut w, &head, &cors, rest)
            } else {
                plain(&mut w, 404, &cors, "")
            }
        }
        _ => plain(&mut w, 405, &cors, ""),
    }
}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// "%2Fhome%2Fx.flac" → the path's bytes, as encodeURIComponent wrote them.
fn decode_path(s: &str) -> Option<PathBuf> {
    let s = s.split(['?', '#']).next().unwrap_or("");
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            out.push(hex(*b.get(i + 1)?)? << 4 | hex(*b.get(i + 2)?)?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    let p = PathBuf::from(OsString::from_vec(out));
    p.is_absolute().then_some(p)
}

fn mime_of(path: &std::path::Path) -> &'static str {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "m4a" | "m4b" | "mp4" | "alac" => "audio/mp4",
        "aac" => "audio/aac",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "aif" | "aiff" => "audio/aiff",
        "webm" => "audio/webm",
        "mka" => "audio/x-matroska",
        "wma" => "audio/x-ms-wma",
        "ape" => "audio/x-ape",
        "wv" => "audio/x-wavpack",
        "mpc" => "audio/x-musepack",
        "dsf" | "dff" => "audio/x-dsf",
        "caf" => "audio/x-caf",
        "weba" => "audio/webm",
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        _ => OTHER,
    }
}

const OTHER: &str = "application/octet-stream";

/// Kaona's own offline folder (offline.rs): a song saved there is served
/// whatever its extension (a server's suffix mime_of does not know, `.bin`).
static OFFLINE: OnceLock<PathBuf> = OnceLock::new();

pub fn allow_offline(dir: PathBuf) {
    let _ = OFFLINE.set(dir.canonicalize().unwrap_or(dir));
}

/// What the page may read (media_scope.rs): `/f/` serves nothing else
/// (media_rule.rs). Without it, no file is served.
type Allows = Box<dyn Fn(&Path) -> bool + Send + Sync>;
static SCOPE: OnceLock<Allows> = OnceLock::new();

pub fn use_scope(scope: tauri::scope::fs::Scope) {
    let _ = SCOPE.set(Box::new(move |p| scope.is_allowed(p)));
}

fn in_offline(path: &Path) -> bool {
    let Some(dir) = OFFLINE.get() else { return false };
    if path.extension().is_some_and(|e| e == "part") {
        return false; // still downloading
    }
    path.canonicalize().ok().is_some_and(|p| p.parent() == Some(dir.as_path()))
}

fn serve_file(w: &mut TcpStream, head: &Head, cors: &[(String, String)], encoded: &str) -> std::io::Result<()> {
    let Some(path) = decode_path(encoded) else {
        return plain(w, 400, cors, "chemin illisible");
    };
    // Songs and pictures the page may read (the asset scope), and Kaona's
    // offline files: a token that leaked opens nothing else (media_rule.rs).
    let allowed = crate::media_rule::may_serve(&path, mime_of(&path) != OTHER, in_offline(&path), |p| {
        SCOPE.get().is_some_and(|allows| allows(p))
    });
    if !allowed {
        return plain(w, 404, cors, "");
    }
    let mut file = match File::open(&path) {
        Ok(f) if f.metadata().map(|m| m.is_file()).unwrap_or(false) => f,
        _ => return plain(w, 404, cors, ""),
    };
    let len = file.metadata()?.len();
    let mut h = cors.to_vec();
    h.push(("Accept-Ranges".into(), "bytes".into()));
    h.push(("Content-Type".into(), mime_of(&path).into()));
    h.push(("Cache-Control".into(), "no-store".into()));
    let range = head.get("Range").and_then(proxy::parse_range);
    let (code, start, end) = match range {
        Some((a, b)) if a >= len || b.is_some_and(|b| b < a) => {
            h.push(("Content-Range".into(), format!("bytes */{len}")));
            h.push(("Content-Length".into(), "0".into()));
            return write_head(w, 416, &h);
        }
        Some((a, b)) => (206, a, b.unwrap_or(len - 1).min(len - 1)),
        None => (200, 0, len.saturating_sub(1)),
    };
    let count = if len == 0 { 0 } else { end - start + 1 };
    if code == 206 {
        h.push(("Content-Range".into(), format!("bytes {start}-{end}/{len}")));
    }
    h.push(("Content-Length".into(), count.to_string()));
    write_head(w, code, &h)?;
    if head.method == "HEAD" || count == 0 {
        return Ok(());
    }
    file.seek(SeekFrom::Start(start))?;
    std::io::copy(&mut file.take(count), w)?;
    Ok(())
}

/// The relay: the range asked for, streamed from the server as it comes,
/// with its own length and range. proxy.rs answers in 2 MB slices (a custom
/// scheme's answer is held whole), which GStreamer took for the whole file:
/// a song stopped after some forty seconds.
fn serve_relay(w: &mut TcpStream, head: &Head, cors: &[(String, String)], rest: &str) -> std::io::Result<()> {
    let (upstream, extra) = match proxy::target_of(&format!("http://127.0.0.1/{rest}")) {
        Ok(t) => t,
        Err(msg) => return plain(w, 400, cors, msg),
    };
    tauri::async_runtime::block_on(async {
        use tauri::http::header;
        // As is: a decompressed body would no longer match its length.
        let mut call = proxy::client().get(upstream).header(header::ACCEPT_ENCODING, "identity");
        if let Some(r) = head.get("Range") {
            call = call.header(header::RANGE, r);
        }
        for (k, v) in &extra {
            call = call.header(k.as_str(), v.as_str());
        }
        let mut resp = match call.send().await {
            Ok(r) => r,
            Err(e) => return plain(w, 502, cors, &format!("serveur injoignable : {e}")),
        };
        let mut h = cors.to_vec();
        for name in [header::CONTENT_TYPE, header::CONTENT_LENGTH, header::CONTENT_RANGE, header::ACCEPT_RANGES] {
            if let Some(v) = resp.headers().get(&name).and_then(|v| v.to_str().ok()) {
                h.push((name.as_str().to_string(), v.to_string()));
            }
        }
        h.push(("Cache-Control".into(), "no-store".into()));
        write_head(w, resp.status().as_u16(), &h)?;
        if head.method == "HEAD" {
            return Ok(());
        }
        // The element closing the connection (a seek) ends it here.
        while let Some(chunk) = resp.chunk().await.map_err(std::io::Error::other)? {
            w.write_all(&chunk)?;
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths() {
        assert_eq!(decode_path("%2Fhome%2Fuser%2F%C3%A9t%C3%A9%2F01%20A.flac"), Some(PathBuf::from("/home/user/été/01 A.flac")));
        assert_eq!(decode_path("relatif.mp3"), None);
        assert_eq!(decode_path("%2Fx%2"), None);
        assert_eq!(mime_of(std::path::Path::new("/a/B.FLAC")), "audio/flac");
    }

    #[test]
    fn serves_ranges_with_the_token_only() {
        let dir = std::env::temp_dir().join(format!("kaona-media-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("essai son.mp3");
        std::fs::write(&f, b"0123456789").unwrap();
        // The folder is one the page was given (the asset scope, in the app).
        let opened = dir.clone();
        let _ = SCOPE.set(Box::new(move |p| p.starts_with(&opened)));
        let base = base().expect("server");
        let url = |p: &str| format!("{base}/f/{}", p.replace('/', "%2F").replace(' ', "%20"));
        let get = |u: &str, extra: &str| -> String {
            let rest = u.strip_prefix("http://").unwrap();
            let (host, path) = rest.split_once('/').unwrap();
            let mut s = TcpStream::connect(host).unwrap();
            write!(s, "GET /{path} HTTP/1.1\r\nHost: {host}\r\n{extra}\r\n").unwrap();
            let mut out = String::new();
            s.read_to_string(&mut out).unwrap();
            out
        };
        let whole = get(&url(f.to_str().unwrap()), "");
        assert!(whole.starts_with("HTTP/1.1 200"), "{whole}");
        assert!(whole.ends_with("0123456789"));
        let part = get(&url(f.to_str().unwrap()), "Range: bytes=2-4\r\n");
        assert!(part.starts_with("HTTP/1.1 206") && part.contains("Content-Range: bytes 2-4/10") && part.ends_with("234"), "{part}");
        let open = get(&url(f.to_str().unwrap()), "Range: bytes=8-\r\n");
        assert!(open.ends_with("89"), "{open}");
        let cors = get(&url(f.to_str().unwrap()), "Origin: tauri://localhost\r\n");
        assert!(cors.contains("Access-Control-Allow-Origin: tauri://localhost"), "{cors}");
        let foreign = get(&url(f.to_str().unwrap()), "Origin: https://www.youtube-nocookie.com\r\n");
        assert!(foreign.starts_with("HTTP/1.1 403"), "{foreign}");
        let port = base.split(':').nth(2).unwrap().split('/').next().unwrap();
        let other = dir.join("notes.txt");
        std::fs::write(&other, b"secret").unwrap();
        let refused = get(&url(other.to_str().unwrap()), "");
        assert!(refused.starts_with("HTTP/1.1 404") && !refused.contains("secret"), "{refused}");
        let guess = get(&format!("http://127.0.0.1:{port}/0000/f/{}", f.to_str().unwrap().replace('/', "%2F")), "");
        assert!(guess.starts_with("HTTP/1.1 404"), "{guess}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn relays_the_whole_stream() {
        // A server without CORS, 3 MB: more than one of proxy.rs's slices.
        let up = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let up_port = up.local_addr().unwrap().port();
        let body: Vec<u8> = (0..3 * 1024 * 1024).map(|i| (i % 251) as u8).collect();
        let sent = body.clone();
        std::thread::spawn(move || {
            for mut c in up.incoming().flatten() {
                let mut r = BufReader::new(c.try_clone().unwrap());
                let _ = read_head(&mut r);
                let _ = write!(c, "HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", sent.len());
                let _ = c.write_all(&sent);
            }
        });
        let base = base().expect("server");
        let rest = base.strip_prefix("http://").unwrap();
        let (host, tok) = rest.split_once('/').unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        write!(s, "GET /{tok}/r?u=http%3A%2F%2F127.0.0.1%3A{up_port}%2Fsong.mp3 HTTP/1.1\r\nHost: {host}\r\n\r\n").unwrap();
        let mut out = Vec::new();
        s.read_to_end(&mut out).unwrap();
        let split = out.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let headers = String::from_utf8_lossy(&out[..split]).to_string();
        assert!(headers.starts_with("HTTP/1.1 200") && headers.contains(&format!("content-length: {}", body.len())), "{headers}");
        assert_eq!(&out[split + 4..], &body[..]);
    }

    #[test]
    fn offline_files_whatever_their_extension() {
        let dir = std::env::temp_dir().join(format!("kaona-offline-{}", std::process::id()));
        let other = dir.join("ailleurs");
        std::fs::create_dir_all(&other).unwrap();
        for f in [dir.join("t1.bin"), dir.join("t2.mpeg.part"), other.join("t3.bin")] {
            std::fs::write(f, b"x").unwrap();
        }
        allow_offline(dir.clone());
        assert!(in_offline(&dir.join("t1.bin")));
        assert!(!in_offline(&dir.join("t2.mpeg.part")));
        assert!(!in_offline(&other.join("t3.bin")));
        assert!(!in_offline(&dir.join("ailleurs/../ailleurs/t3.bin")));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
