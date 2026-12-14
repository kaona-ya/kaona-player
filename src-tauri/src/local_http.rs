//! Linux: the rules of the local media server (local_media.rs) and of what MPRIS publishes (mpris.rs).
//! Pure, so that they are tested on any desktop (`cargo test`), as
//! media_rule.rs: local_media.rs and mpris.rs only call them (they build on Linux only).
//!
//! The Windows radios' relay (live_relay.rs) has had the same bounds since 6 Dec.; it keeps its own copy, built
//! for the iPhone too.

use std::io::{BufRead, Read};
use std::net::IpAddr;
use std::sync::atomic::{AtomicUsize, Ordering};

/// A request's line and headers together, at most: read before the token is checked.
pub(crate) const MAX_HEAD: u64 = 8 * 1024;

pub(crate) struct Head {
    pub method: String,
    pub target: String,
    pub headers: Vec<(String, String)>,
}

impl Head {
    pub fn get(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

/// The request's line and headers, no more than MAX_HEAD bytes and 100 headers; None for anything else (the end
/// of the connection or of MAX_HEAD before the blank line, a line without a target).
pub(crate) fn read_head(r: &mut impl BufRead) -> std::io::Result<Option<Head>> {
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

/// The connection's `Host` is this server's own (127.0.0.1 or localhost, its port): a page whose name was made to
/// point at 127.0.0.1 (DNS rebinding) names its own host and is refused. GStreamer and WebKit always send it.
pub(crate) fn host_ok(host: Option<&str>, port: u16) -> bool {
    let Some(h) = host else { return false };
    let h = h.trim();
    h.eq_ignore_ascii_case(&format!("127.0.0.1:{port}")) || h.eq_ignore_ascii_case(&format!("localhost:{port}"))
}

/// Connections served at once, at most: the next ones are closed. A song holds one or two, a page of
/// covers (also `/f/`) a few more at a time, hence more than the radios' relay (32).
pub(crate) const MAX_CONNS: usize = 64;

/// One connection counted while it is served.
pub(crate) struct Slot(&'static AtomicUsize);

impl Slot {
    pub fn take(count: &'static AtomicUsize, max: usize) -> Option<Slot> {
        let mut n = count.load(Ordering::Relaxed);
        loop {
            if n >= max {
                return None;
            }
            match count.compare_exchange_weak(n, n + 1, Ordering::AcqRel, Ordering::Relaxed) {
                Ok(_) => return Some(Slot(count)),
                Err(now) => n = now,
            }
        }
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

/// Query parameters that carry a secret (as SECRET_PARAMS in src/app/share-card.js): Subsonic's `u`, `t`, `s`,
/// `p`, Jellyfin's and Plex's keys, a bearer token.
const SECRET_PARAMS: &[&str] = &["u", "t", "s", "p", "token", "api_key", "apikey", "x-emby-token", "x-mediabrowser-token", "x-plex-token", "access_token"];

/// The cover MPRIS may publish (`mpris:artUrl`), or None. Any client of the session bus reads it (a Flatpak, KDE
/// Connect and GSConnect, which send it to the phone), so:
/// - a picture served by the local server (`<media_base>/f/<path>`) is given as its file (`file:///…`): never the
///   server's address and token;
/// - nothing else of the local server, nor of any loopback address (another token in its path);
/// - an http(s) picture with credentials (`user:pass@`) or a secret parameter (a Subsonic cover's `u`, `t`, `s`)
///   is left out: GNOME shows no cover for it rather than the account's keys;
/// - `file://` as given; anything else (data:, blob:, asset:) left out, as before.
pub(crate) fn art_url(cover: &str, media_base: Option<&str>) -> Option<String> {
    let cover = cover.trim();
    if let Some(base) = media_base.filter(|b| !b.is_empty()) {
        if let Some(rest) = cover.strip_prefix(base) {
            let encoded = rest.strip_prefix("/f/")?.split(['?', '#']).next().unwrap_or("");
            // encodeURIComponent of an absolute path: its slashes back, the rest stays escaped (a valid file URL).
            let path = encoded.replace("%2F", "/").replace("%2f", "/");
            return path.starts_with('/').then(|| format!("file://{path}"));
        }
    }
    if cover.starts_with("file:///") {
        return Some(cover.to_string());
    }
    let u = tauri::Url::parse(cover).ok()?;
    if !matches!(u.scheme(), "http" | "https") || !u.username().is_empty() || u.password().is_some() {
        return None;
    }
    let host = u.host_str()?.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    // The app's own schemes (kaonaproxy.localhost, asset.localhost), and any loopback address shaped like one of
    // Kaona's token servers (`/<32 hex>/…`). A music server on this computer (a Jellyfin on localhost:8096, whose
    // covers carry no key) keeps its cover.
    let loopback = host == "localhost" || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback() || ip.is_unspecified());
    let token_path = u.path_segments().and_then(|mut s| s.next()).is_some_and(|t| t.len() == 32 && t.bytes().all(|b| b.is_ascii_hexdigit()));
    if host.ends_with(".localhost") || (loopback && token_path) {
        return None;
    }
    if u.query_pairs().any(|(k, _)| SECRET_PARAMS.iter().any(|s| s.eq_ignore_ascii_case(&k))) {
        return None;
    }
    Some(u.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_must_be_the_servers_own() {
        assert!(host_ok(Some("127.0.0.1:41234"), 41234));
        assert!(host_ok(Some("localhost:41234"), 41234));
        assert!(host_ok(Some(" LOCALHOST:41234 "), 41234));
        for bad in [None, Some(""), Some("evil.example"), Some("evil.example:41234"), Some("127.0.0.1:80"), Some("127.0.0.1"), Some("[::1]:41234")] {
            assert!(!host_ok(bad, 41234), "{bad:?}");
        }
    }

    #[test]
    fn heads_are_bounded() {
        let ok = "GET /t/f/%2Fhome%2Fa.flac HTTP/1.1\r\nHost: 127.0.0.1:1\r\nRange: bytes=0-\r\n\r\n";
        let head = read_head(&mut std::io::Cursor::new(ok.as_bytes())).unwrap().unwrap();
        assert_eq!((head.method.as_str(), head.target.as_str()), ("GET", "/t/f/%2Fhome%2Fa.flac"));
        assert_eq!(head.get("range"), Some("bytes=0-"));
        let long = format!("GET /t HTTP/1.1\r\nX-Big: {}\r\n\r\n", "a".repeat(MAX_HEAD as usize));
        assert!(read_head(&mut std::io::Cursor::new(long.as_bytes())).unwrap().is_none());
        let long_line = format!("GET /{} HTTP/1.1\r\n\r\n", "a".repeat(MAX_HEAD as usize));
        assert!(read_head(&mut std::io::Cursor::new(long_line.as_bytes())).unwrap().is_none());
        assert!(read_head(&mut std::io::Cursor::new(&b"GET /t HTTP/1.1\r\nHost: x\r\n"[..])).unwrap().is_none(), "cut before the blank line");
        let many: String = (0..150).map(|i| format!("X-{i}: y\r\n")).collect();
        assert!(read_head(&mut std::io::Cursor::new(format!("GET /t HTTP/1.1\r\n{many}\r\n").as_bytes())).unwrap().is_none());
        assert!(read_head(&mut std::io::Cursor::new(&b"\r\n"[..])).unwrap().is_none());
    }

    #[test]
    fn connections_are_counted() {
        static N: AtomicUsize = AtomicUsize::new(0);
        let held: Vec<Slot> = std::iter::from_fn(|| Slot::take(&N, 3)).take(10).collect();
        assert_eq!(held.len(), 3);
        assert!(Slot::take(&N, 3).is_none());
        drop(held);
        assert_eq!(N.load(Ordering::Relaxed), 0);
        assert!(Slot::take(&N, 3).is_some());
        // More than the radios' relay: a page of covers opens several at once.
        assert!(MAX_CONNS > 32);
    }

    #[test]
    fn mpris_never_gets_the_token_or_a_servers_keys() {
        let base = "http://127.0.0.1:41234/0123456789abcdef0123456789abcdef";
        let b = Some(base);
        // A local cover: its file.
        assert_eq!(art_url(&format!("{base}/f/%2Fhome%2Fl%C3%A9a%2FMusique%2Fcover%20A.jpg"), b).as_deref(), Some("file:///home/l%C3%A9a/Musique/cover%20A.jpg"));
        // The rest of the local server (the relay, its address alone, a relative path), and other loopback servers.
        for bad in [format!("{base}/r?u=https%3A%2F%2Fx%2Fa.jpg"), base.to_string(), format!("{base}/f/relatif.jpg"), "http://127.0.0.1:9999/fedcba9876543210fedcba9876543210/f/%2Fa.jpg".into(), "http://localhost:5000/0123456789ABCDEF0123456789abcdef/r?u=x".into(), "http://kaonaproxy.localhost/?u=x".into(), "http://asset.localhost/%2Fa.jpg".into()] {
            assert_eq!(art_url(&bad, b), None, "{bad}");
        }
        // A Jellyfin or Navidrome on this computer: its covers carry no key, they stay.
        for ok in ["http://localhost:8096/Items/1/Images/Primary?maxWidth=600&quality=90", "http://127.0.0.1:8096/Items/1/Images/Primary", "http://[::1]:8096/Items/1/Images/Primary"] {
            assert_eq!(art_url(ok, b).as_deref(), Some(ok), "{ok}");
        }
        // The same server's Subsonic cover still carries the account's keys: left out.
        assert_eq!(art_url("http://localhost:4533/rest/getCoverArt?id=1&u=l&t=x&s=y", b), None);
        // A Subsonic cover (getCoverArt?u=&t=&s=), Jellyfin's or Plex's key, credentials in the address: left out.
        for bad in ["https://music.example/rest/getCoverArt?id=al-1&u=lucas&t=abc&s=salt&v=1.16.1&c=Kaona", "https://jf.example/Items/1/Images/Primary?api_key=k", "https://plex.example/photo?X-Plex-Token=k", "https://user:pw@music.example/a.jpg"] {
            assert_eq!(art_url(bad, b), None, "{bad}");
        }
        // A public picture, a LAN server's without a key, a file: as given. Other schemes: never.
        assert_eq!(art_url("https://coverartarchive.org/release/x/front-500", b).as_deref(), Some("https://coverartarchive.org/release/x/front-500"));
        assert_eq!(art_url("http://192.168.5.10:8096/Items/1/Images/Primary?fillHeight=300", b).as_deref(), Some("http://192.168.5.10:8096/Items/1/Images/Primary?fillHeight=300"));
        assert_eq!(art_url("file:///home/l/a.jpg", b).as_deref(), Some("file:///home/l/a.jpg"));
        for bad in ["data:image/png;base64,AAAA", "blob:tauri://localhost/1", "asset://localhost/%2Fa.jpg", ""] {
            assert_eq!(art_url(bad, b), None, "{bad}");
        }
        // Without the local server (it could not start): the same rules.
        assert_eq!(art_url(&format!("{base}/f/%2Fa.jpg"), None), None);
    }
}
