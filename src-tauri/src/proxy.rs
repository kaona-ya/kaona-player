//! A relay for the audio element, desktop only. Through the equalizer (Web
//! Audio), a stream from a server that sends no CORS header plays silent
//! (SoundCloud's, some Subsonic servers'). The app then gives the element
//! `kaonaproxy://localhost/?u=<url>[&h=<headers JSON>]` (on Windows
//! `http://kaonaproxy.localhost/…`; on Linux the local server's `/r?…`,
//! local_media.rs, which streams instead): Rust fetches the stream, a slice at a
//! time as the element asks for ranges, and answers with the CORS header for
//! Kaona's own pages only. Nothing is kept: each range is fetched, handed over
//! and dropped.

use std::sync::OnceLock;

use tauri::http::{header, Request, Response, StatusCode};
use tauri_plugin_http::reqwest;

pub const SCHEME: &str = "kaonaproxy";

/// What one answer carries at most: the element asks for the next range.
const CHUNK: u64 = 2 * 1024 * 1024;
/// A server that ignores ranges gives the whole file: no more than that.
const MAX_WHOLE: usize = 300 * 1024 * 1024;

/// The pages allowed to read the relay's answers (never the YouTube frame).
/// The app's own pages. The dev servers (Vite on 1420, 1430 on the Mac) only in a debug build: in a release,
/// another program serving a page on those ports, the usual ones of Vite and Tauri projects, gets nothing.
#[cfg(debug_assertions)]
pub(crate) const ORIGINS: &[&str] = &["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost", "http://localhost:1420", "http://localhost:1430"];
#[cfg(not(debug_assertions))]
pub(crate) const ORIGINS: &[&str] = &["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost"];

pub(crate) fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    // Link-local refused, by number, by name and at each redirection; this computer and the LAN kept
    // (net_guard.rs).
    C.get_or_init(|| crate::net_guard::builder().user_agent("Kaona").build().expect("http client"))
}

/// "bytes=a-b" or "bytes=a-" → (a, Some(b) | None).
pub(crate) fn parse_range(v: &str) -> Option<(u64, Option<u64>)> {
    let r = v.trim().strip_prefix("bytes=")?;
    let (a, b) = r.split_once('-')?;
    let a: u64 = a.trim().parse().ok()?;
    let b = b.trim();
    let b = if b.is_empty() { None } else { Some(b.parse().ok()?) };
    Some((a, b))
}

/// "bytes a-b/total" → total (None for "*").
/// A stream that never ends: no length, and the headers of a radio server (icy-name, icy-br…).
pub(crate) fn is_endless<'a>(length: Option<u64>, mut header_names: impl Iterator<Item = &'a str>) -> bool {
    length.is_none() && header_names.any(|k| k.to_ascii_lowercase().starts_with("icy-"))
}

pub(crate) fn total_of(content_range: &str) -> Option<u64> {
    content_range.rsplit_once('/').and_then(|(_, t)| t.trim().parse().ok())
}

fn answer(status: StatusCode, origin: Option<&str>) -> tauri::http::response::Builder {
    let mut b = Response::builder()
        .status(status)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store");
    if let Some(o) = origin {
        b = b.header(header::ACCESS_CONTROL_ALLOW_ORIGIN, o).header(header::VARY, "Origin");
    }
    b
}

fn fail(status: StatusCode, origin: Option<&str>, msg: &str) -> Response<Vec<u8>> {
    answer(status, origin)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_default()
}

/// The headers a relay address may carry to the server (`h=`): what the page
/// sends for a stream (SoundCloud's `Authorization`, soundcloud.js streamUrl)
/// and nothing else. A name outside this list is dropped, never relayed: the
/// relay cannot be made to send cookies, a forged Host or a proxy's headers.
/// reqwest itself takes `Authorization` out when a server redirects to another
/// host (SoundCloud's stream goes to its CDN), so the token stays with its server.
pub(crate) const RELAYED_HEADERS: &[&str] = &["authorization", "accept"];

pub(crate) fn relayed_header(name: &str) -> bool {
    RELAYED_HEADERS.iter().any(|h| h.eq_ignore_ascii_case(name.trim()))
}

/// The upstream address and headers of a relay address (`?u=…&h=…`).
pub(crate) fn target_of(uri: &str) -> Result<(tauri::Url, Vec<(String, String)>), &'static str> {
    let parsed = tauri::Url::parse(uri).map_err(|_| "adresse illisible")?;
    let mut upstream = None;
    let mut extra: Vec<(String, String)> = Vec::new();
    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "u" => upstream = Some(v.into_owned()),
            "h" => {
                if let Ok(serde_json::Value::Object(m)) = serde_json::from_str::<serde_json::Value>(&v) {
                    for (hk, hv) in m {
                        if !relayed_header(&hk) {
                            continue;
                        }
                        if let Some(s) = hv.as_str() {
                            extra.push((hk, s.to_string()));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    match upstream.and_then(|u| tauri::Url::parse(&u).ok()) {
        Some(u) if crate::net_guard::may_fetch(&u) => Ok((u, extra)),
        Some(u) if u.scheme() == "https" || u.scheme() == "http" => Err("adresse refusée par Kaolu Player (lien local)"),
        _ => Err("seules les adresses http(s) passent"),
    }
}

pub async fn handle(req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let origin = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .filter(|o| ORIGINS.contains(o))
        .map(str::to_string);
    let origin = origin.as_deref();
    // Only the app's own pages (ORIGINS): a page framed in the webview could
    // otherwise make this computer fetch any address, blind.
    if origin.is_none() {
        return fail(StatusCode::FORBIDDEN, None, "origine refusée");
    }
    if req.method() == tauri::http::Method::OPTIONS {
        return answer(StatusCode::NO_CONTENT, origin)
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "range")
            .body(Vec::new())
            .unwrap_or_default();
    }

    let (upstream, extra) = match target_of(&req.uri().to_string()) {
        Ok(t) => t,
        Err(msg) => return fail(StatusCode::BAD_REQUEST, origin, msg),
    };

    let (start, want_end) = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_range)
        .unwrap_or((0, None));
    let end = want_end.unwrap_or(start + CHUNK - 1).min(start + CHUNK - 1);

    let mut call = client().get(upstream).header(header::RANGE, format!("bytes={start}-{end}"));
    for (k, v) in &extra {
        call = call.header(k.as_str(), v.as_str());
    }
    let resp = match call.send().await {
        Ok(r) => r,
        Err(e) => return fail(StatusCode::BAD_GATEWAY, origin, &format!("serveur injoignable : {e}")),
    };
    let status = resp.status();
    let ctype = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let crange = resp
        .headers()
        .get(header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    if status == reqwest::StatusCode::PARTIAL_CONTENT {
        // No more than the slice asked for (CHUNK at most), whatever the server sends:
        // the answer says which bytes it holds.
        let want = (end - start + 1) as usize;
        let mut resp = resp;
        let mut body: Vec<u8> = Vec::with_capacity(want.min(CHUNK as usize));
        loop {
            match resp.chunk().await {
                Ok(Some(c)) => {
                    let room = want - body.len();
                    body.extend_from_slice(&c[..c.len().min(room)]);
                    if body.len() >= want {
                        break;
                    }
                }
                Ok(None) => break,
                Err(e) => return fail(StatusCode::BAD_GATEWAY, origin, &format!("flux interrompu : {e}")),
            }
        }
        let last = start + body.len().max(1) as u64 - 1;
        let total = crange.as_deref().and_then(total_of).map(|t| t.to_string()).unwrap_or_else(|| "*".into());
        return answer(StatusCode::PARTIAL_CONTENT, origin)
            .header(header::CONTENT_TYPE, ctype)
            .header(header::CONTENT_RANGE, format!("bytes {start}-{last}/{total}"))
            .header(header::CONTENT_LENGTH, body.len())
            .body(body)
            .unwrap_or_default();
    }
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
        return answer(StatusCode::RANGE_NOT_SATISFIABLE, origin)
            .header(header::CONTENT_RANGE, crange.unwrap_or_else(|| "bytes */0".into()))
            .body(Vec::new())
            .unwrap_or_default();
    }
    if !status.is_success() {
        return fail(StatusCode::from_u16(status.as_u16()).unwrap_or(StatusCode::BAD_GATEWAY), origin, "le serveur refuse ce flux");
    }

    // The server ignores ranges. A radio (no length, Icecast's or Shoutcast's icy- headers) never ends, and an
    // answer is held whole here: it is refused at once (Windows relays it as it comes, live_relay.rs) rather
    // than waited for, growing in memory (Lucas, 21 Nov.: a radio never started with the equalizer on).
    if is_endless(resp.content_length(), resp.headers().keys().map(|k| k.as_str())) {
        return fail(StatusCode::BAD_GATEWAY, origin, "flux en direct : pas par ce relais");
    }
    // Anything else: the whole file, never more than MAX_WHOLE whatever its length says, then the slice asked for.
    let mut resp = resp;
    let mut body: Vec<u8> = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(c)) if body.len() + c.len() <= MAX_WHOLE => body.extend_from_slice(&c),
            Ok(Some(_)) => return fail(StatusCode::INSUFFICIENT_STORAGE, origin, "flux trop long"),
            Ok(None) => break,
            Err(e) => return fail(StatusCode::BAD_GATEWAY, origin, &format!("flux interrompu : {e}")),
        }
    }
    let len = body.len() as u64;
    if start == 0 && want_end.is_none() {
        return answer(StatusCode::OK, origin)
            .header(header::CONTENT_TYPE, ctype)
            .header(header::CONTENT_LENGTH, body.len())
            .body(body.to_vec())
            .unwrap_or_default();
    }
    if start >= len {
        return answer(StatusCode::RANGE_NOT_SATISFIABLE, origin)
            .header(header::CONTENT_RANGE, format!("bytes */{len}"))
            .body(Vec::new())
            .unwrap_or_default();
    }
    let last = end.min(len - 1);
    let slice = body[start as usize..=last as usize].to_vec();
    answer(StatusCode::PARTIAL_CONTENT, origin)
        .header(header::CONTENT_TYPE, ctype)
        .header(header::CONTENT_RANGE, format!("bytes {start}-{last}/{len}"))
        .header(header::CONTENT_LENGTH, slice.len())
        .body(slice)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range("bytes=0-"), Some((0, None)));
        assert_eq!(parse_range("bytes=100-199"), Some((100, Some(199))));
        assert_eq!(parse_range("items=1-2"), None);
        // A radio: no length and icy- headers. A transcoded song without a length is not one.
        assert!(is_endless(None, ["content-type", "icy-name"].into_iter()));
        assert!(is_endless(None, ["Icy-Br"].into_iter()));
        assert!(!is_endless(None, ["content-type", "transfer-encoding"].into_iter()));
        assert!(!is_endless(Some(4_000_000), ["icy-name"].into_iter()));
        assert_eq!(total_of("bytes 0-99/5000"), Some(5000));
        assert_eq!(total_of("bytes 0-99/*"), None);
        let (u, h) = target_of("kaonaproxy://localhost/?u=http%3A%2F%2Fnas%3A4533%2Fs%3Fid%3D1&h=%7B%22Authorization%22%3A%22OAuth%20x%22%7D").unwrap();
        assert_eq!(u.as_str(), "http://nas:4533/s?id=1");
        assert_eq!(h, vec![("Authorization".to_string(), "OAuth x".to_string())]);
        assert!(target_of("kaonaproxy://localhost/?u=file%3A%2F%2F%2Fetc%2Fpasswd").is_err());
        // The cloud's metadata service, never; a server on this computer or the LAN, as before (net_guard.rs).
        assert!(target_of("kaonaproxy://localhost/?u=http%3A%2F%2F169.254.169.254%2Flatest%2Fmeta-data%2F").is_err());
        assert!(target_of("kaonaproxy://localhost/?u=http%3A%2F%2F127.0.0.1%3A4533%2Frest%2Fstream").is_ok());
        assert!(target_of("kaonaproxy://localhost/?u=http%3A%2F%2F%5B%3A%3A1%5D%3A4533%2Frest%2Fstream").is_ok());
        assert!(target_of("kaonaproxy://localhost/?u=http%3A%2F%2F10.0.0.5%3A4533%2Frest%2Fstream").is_ok());
    }

    #[test]
    fn only_listed_headers_are_relayed() {
        // Authorization (SoundCloud) and Accept pass, whatever their case; Cookie, Host, X-Forwarded-For and a
        // proxy's header never reach the server.
        let h = r#"{"authorization":"OAuth x","Accept":"audio/*","Cookie":"s=1","Host":"evil","X-Forwarded-For":"1.2.3.4","Proxy-Authorization":"Basic y"}"#;
        let uri = format!("kaonaproxy://localhost/?u={}&h={}", "https%3A%2F%2Fapi.soundcloud.com%2Fs", url_encode(h));
        let (_, mut got) = target_of(&uri).unwrap();
        got.sort();
        assert_eq!(got, vec![("Accept".to_string(), "audio/*".to_string()), ("authorization".to_string(), "OAuth x".to_string())]);
        // Other schemes than http(s) stay refused: ftp, data, a local file.
        for u in ["ftp%3A%2F%2Fnas%2Fa.mp3", "data%3Atext%2Fplain%2Cx", "file%3A%2F%2F%2FC%3A%2FWindows%2Fwin.ini"] {
            assert!(target_of(&format!("kaonaproxy://localhost/?u={u}")).is_err(), "{u}");
        }
        // The app's own pages only.
        assert!(ORIGINS.iter().all(|o| o.contains("localhost")));
        // The dev servers only in a debug build.
        assert_eq!(ORIGINS.contains(&"http://localhost:1420"), cfg!(debug_assertions));
        assert_eq!(ORIGINS.contains(&"http://localhost:1430"), cfg!(debug_assertions));
        assert!(ORIGINS.contains(&"tauri://localhost") && ORIGINS.contains(&"http://tauri.localhost"));
        assert!(!ORIGINS.iter().any(|o| o.contains("youtube") || o.contains("lucasmoreau")));
    }

    fn url_encode(s: &str) -> String {
        s.bytes()
            .map(|b| if b.is_ascii_alphanumeric() { (b as char).to_string() } else { format!("%{b:02X}") })
            .collect()
    }
}
