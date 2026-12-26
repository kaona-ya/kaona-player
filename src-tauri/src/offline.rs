//! Offline listening: files of a music server copied into the app's data
//! folder (`offline/`), played from there through the asset protocol when the
//! network is gone. The download runs here, in Rust: no CORS, and the file is
//! written as it arrives instead of held in memory.
//!
//! The frontend names the file (a hash of the track id) and keeps the index
//! in its database; this side only writes, measures and deletes files, and
//! never outside `offline/`.

use serde::Serialize;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_http::reqwest;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineFile {
    pub path: String,
    pub size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OfflineUsage {
    pub files: u64,
    pub bytes: u64,
}

pub(crate) fn offline_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("offline");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Letters, digits, dash and underscore only: a name, never a path.
fn safe_name(s: &str, max: usize) -> Option<String> {
    let clean: String = s
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(max)
        .collect();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

/// The tries of one download: a cut one goes on from where it stopped.
const TRIES: u32 = 4;
/// Before another try: this long, then twice, three times as long.
const RETRY: Duration = if cfg!(test) { Duration::from_millis(20) } else { Duration::from_secs(2) };
/// A half file nobody has written to for that long is nobody's any more.
const PART_KEPT: Duration = Duration::from_secs(24 * 3600);

/// Why a try failed: `Cut`, another one may do; `No`, it would not.
enum Fail {
    Cut(String),
    No(String),
}

/// A request's error without its address: it carries the account's token.
fn net_error(e: reqwest::Error) -> String {
    e.without_url().to_string()
}

/// A music server answers an error with a text (JSON, XML, a page) and « 200 »: not a song.
fn is_text(content_type: &str) -> bool {
    let kind = content_type.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    kind.starts_with("text/") || kind.ends_with("json") || kind.ends_with("xml")
}

/// « bytes 100-199/200 »: where the piece starts, and the size of the whole when it is said.
fn piece_of(content_range: &str) -> Option<(u64, Option<u64>)> {
    let (range, whole) = content_range.trim().strip_prefix("bytes ")?.split_once('/')?;
    Some((range.split('-').next()?.trim().parse().ok()?, whole.trim().parse().ok()))
}

/// What the server says this version of the file is: its ETag, else its date. A weak ETag cannot vouch for bytes.
fn version_mark(etag: &str, modified: &str) -> Option<String> {
    let etag = etag.trim();
    if etag.starts_with('"') {
        return Some(etag.to_string());
    }
    Some(modified.trim().to_string()).filter(|m| !m.is_empty())
}

/// What is written so far, of which version of the file, and its whole size when it is known.
#[derive(Default)]
struct Got {
    have: u64,
    total: Option<u64>,
    mark: Option<String>,
}

impl Got {
    /// The file from its start again.
    fn restart(&mut self, file: &mut std::fs::File) -> Result<(), Fail> {
        use std::io::{Seek, SeekFrom};
        *self = Got::default();
        file.set_len(0).and_then(|_| file.seek(SeekFrom::Start(0))).map(|_| ()).map_err(|e| Fail::No(e.to_string()))
    }
}

/// One try: what `file` lacks. The rest is asked for only of the same version of the file; a server that names no
/// version gives it whole again.
async fn fetch_rest(client: &reqwest::Client, url: &str, file: &mut std::fs::File, got: &mut Got) -> Result<(), Fail> {
    if got.have > 0 && got.mark.is_none() {
        got.restart(file)?;
    }
    let mut request = client.get(url);
    if let (true, Some(mark)) = (got.have > 0, &got.mark) {
        request = request.header("Range", format!("bytes={}-", got.have)).header("If-Range", mark);
    }
    let mut resp = request.send().await.map_err(|e| Fail::Cut(net_error(e)))?;
    let status = resp.status();
    if !status.is_success() {
        let said = format!("le serveur répond {}", status.as_u16());
        if status.as_u16() == 416 && got.have > 0 {
            got.restart(file)?;
            return Err(Fail::Cut(said));
        }
        return Err(if status.is_server_error() || status.as_u16() == 429 { Fail::Cut(said) } else { Fail::No(said) });
    }
    let header = |name: &str| resp.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    if is_text(&header("content-type")) {
        return Err(Fail::No("le serveur n’a pas donné ce titre".into()));
    }
    let mark = version_mark(&header("etag"), &header("last-modified"));
    if status.as_u16() == 206 {
        let unexpected = || "réponse inattendue du serveur".to_string();
        let Some((start, total)) = piece_of(&header("content-range")).filter(|(start, _)| *start == got.have) else {
            return Err(Fail::No(unexpected()));
        };
        // Another version, or another size: what is written is not its beginning.
        let other = (mark.is_some() && got.mark.is_some() && mark != got.mark) || (total.is_some() && got.total.is_some() && total != got.total);
        if start > 0 && other {
            got.restart(file)?;
            return Err(Fail::Cut(unexpected()));
        }
        got.total = got.total.or(total);
    } else {
        got.restart(file)?;
        got.total = resp.content_length();
        got.mark = mark;
    }
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                file.write_all(&chunk).map_err(|e| Fail::No(e.to_string()))?;
                got.have += chunk.len() as u64;
            }
            Ok(None) if got.total.is_some_and(|total| got.have < total) => return Err(Fail::Cut("fichier incomplet".into())),
            Ok(None) if got.total.is_some_and(|total| got.have > total) => return Err(Fail::No("taille inattendue".into())),
            Ok(None) => return Ok(()),
            Err(e) => return Err(Fail::Cut(net_error(e))),
        }
    }
}

/// The whole of `url` into `part`, in several tries if the network cuts; nothing is left of a failure.
async fn fetch_whole(client: &reqwest::Client, url: &str, part: &Path) -> Result<u64, String> {
    let mut file = std::fs::File::create(part).map_err(|e| e.to_string())?;
    let mut got = Got::default();
    let mut tried = 0;
    let done = loop {
        tried += 1;
        match fetch_rest(client, url, &mut file, &mut got).await {
            Ok(()) if got.have == 0 => break Err("fichier vide".to_string()),
            Ok(()) => break file.sync_all().map(|_| got.have).map_err(|e| e.to_string()),
            Err(Fail::Cut(_)) if tried < TRIES => tokio::time::sleep(RETRY * tried).await,
            Err(Fail::Cut(e)) | Err(Fail::No(e)) => break Err(e),
        }
    };
    drop(file);
    if done.is_err() {
        let _ = std::fs::remove_file(part);
    }
    done
}

/// The half files of an app closed during a download.
fn sweep_parts(dir: &Path, kept: Duration) {
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if !entry.file_name().to_string_lossy().ends_with(".part") {
            continue;
        }
        let old = entry.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age >= kept);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Downloads `url` to `offline/<name>.<ext>` and returns where and how big.
/// Written to a `.part` file first, renamed once complete, so a cut download
/// never leaves a half file that looks finished.
#[tauri::command]
pub async fn offline_download(
    app: AppHandle,
    url: String,
    name: String,
    ext: String,
) -> Result<OfflineFile, String> {
    let address = tauri::Url::parse(&url).map_err(|_| "adresse invalide")?;
    if !crate::net_guard::may_fetch(&address) {
        return Err("adresse invalide".into());
    }
    let name = safe_name(&name, 64).ok_or("nom invalide")?;
    let ext = safe_name(&ext, 5).unwrap_or_else(|| "bin".into());
    let dir = offline_dir(&app)?;
    let target = dir.join(format!("{name}.{ext}"));
    let part = dir.join(format!("{name}.{ext}.part"));
    // A server that converts the song first makes the start wait.
    let client = crate::net_guard::builder()
        .read_timeout(Duration::from_secs(90))
        .build()
        .map_err(net_error)?;
    let size = fetch_whole(&client, address.as_str(), &part).await?;
    std::fs::rename(&part, &target).map_err(|e| e.to_string())?;
    Ok(OfflineFile {
        path: target.to_string_lossy().into_owned(),
        size,
    })
}

fn inside(dir: &Path, path: &Path) -> bool {
    match (dir.canonicalize(), path.canonicalize()) {
        (Ok(d), Ok(p)) => p.starts_with(d),
        _ => false,
    }
}

/// Deletes downloaded files; a path outside `offline/` is refused.
#[tauri::command]
pub fn offline_remove(app: AppHandle, paths: Vec<String>) -> Result<u64, String> {
    let dir = offline_dir(&app)?;
    let mut removed = 0;
    for p in paths {
        let path = PathBuf::from(&p);
        if !inside(&dir, &path) {
            continue;
        }
        if std::fs::remove_file(&path).is_ok() {
            removed += 1;
        }
    }
    Ok(removed)
}

/// How many files and bytes the offline folder holds.
#[tauri::command]
pub fn offline_usage(app: AppHandle) -> Result<OfflineUsage, String> {
    let dir = offline_dir(&app)?;
    sweep_parts(&dir, PART_KEPT);
    let mut usage = OfflineUsage { files: 0, bytes: 0 };
    for entry in std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() && !entry.file_name().to_string_lossy().ends_with(".part") {
                usage.files += 1;
                usage.bytes += meta.len();
            }
        }
    }
    Ok(usage)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;

    /// A server that gives `answers` in turn, one per connection, and what each request asked.
    fn server(answers: Vec<Vec<u8>>) -> (String, std::sync::mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = format!("http://{}/song?jeton=secret", listener.local_addr().unwrap());
        let (tell, heard) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            for answer in answers {
                let Ok((mut stream, _)) = listener.accept() else { return };
                let mut asked = Vec::new();
                let mut buf = [0u8; 1024];
                while !asked.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(n) if n > 0 => asked.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
                let _ = tell.send(String::from_utf8_lossy(&asked).to_ascii_lowercase());
                let _ = stream.write_all(&answer);
            }
        });
        (address, heard)
    }

    fn download(name: &str, answers: Vec<Vec<u8>>) -> (Result<u64, String>, PathBuf, Vec<String>) {
        let dir = std::env::temp_dir().join(format!("kaona-offline-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let part = dir.join("a.flac.part");
        let (address, heard) = server(answers);
        let client = crate::net_guard::builder().build().unwrap();
        let got = tauri::async_runtime::block_on(fetch_whole(&client, &address, &part));
        (got, part, heard.try_iter().collect())
    }

    #[test]
    fn a_cut_download_goes_on_from_where_it_stopped() {
        let (got, part, asked) = download("cut", vec![
            b"HTTP/1.1 200 OK\r\nContent-Type: audio/flac\r\nETag: \"v1\"\r\nContent-Length: 10\r\n\r\nabcd".to_vec(),
            b"HTTP/1.1 503 Busy\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
            b"HTTP/1.1 206 Partial Content\r\nContent-Type: audio/flac\r\nContent-Range: bytes 4-9/10\r\nContent-Length: 6\r\n\r\nefghij".to_vec(),
        ]);
        assert_eq!(got.unwrap(), 10);
        assert_eq!(std::fs::read(&part).unwrap(), b"abcdefghij");
        assert!(!asked[0].contains("range:"));
        assert!(asked[1].contains("range: bytes=4-") && asked[2].contains("range: bytes=4-"));
        assert!(asked[2].contains("if-range: \"v1\""));
        let _ = std::fs::remove_dir_all(part.parent().unwrap());
    }

    #[test]
    fn a_file_changed_meanwhile_is_never_mixed() {
        let first = |mark: &str| format!("HTTP/1.1 200 OK\r\nContent-Type: audio/flac\r\n{mark}Content-Length: 10\r\n\r\nabcd").into_bytes();
        let piece = |mark: &str, whole: u32| format!("HTTP/1.1 206 Partial Content\r\nContent-Type: audio/flac\r\n{mark}Content-Range: bytes 4-9/{whole}\r\nContent-Length: 6\r\n\r\nWXYZ..").into_bytes();
        let whole = || b"HTTP/1.1 200 OK\r\nContent-Type: audio/flac\r\nETag: \"v2\"\r\nContent-Length: 8\r\n\r\nSTUVWXYZ".to_vec();
        let v1 = "ETag: \"v1\"\r\n";
        for (name, answers, requests) in [
            ("honest", vec![first(v1), whole()], 2),
            ("other-version", vec![first(v1), piece("ETag: \"v2\"\r\n", 10), whole()], 3),
            ("other-size", vec![first(v1), piece("", 14), whole()], 3),
            ("gone-smaller", vec![first(v1), b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\n\r\n".to_vec(), whole()], 3),
        ] {
            let (got, part, asked) = download(name, answers);
            assert_eq!(got.unwrap(), 8, "{name}");
            assert_eq!(std::fs::read(&part).unwrap(), b"STUVWXYZ", "{name}");
            assert_eq!(asked.len(), requests, "{name}");
            if requests == 3 {
                assert!(!asked[2].contains("range:"), "{name}: from the start");
            }
            let _ = std::fs::remove_dir_all(part.parent().unwrap());
        }
        // No version named, or one that does not vouch for the bytes: the file is asked for whole.
        for (name, mark) in [("no-mark", ""), ("weak-mark", "ETag: W/\"v1\"\r\n")] {
            let (got, part, asked) = download(name, vec![first(mark), whole()]);
            assert_eq!(got.unwrap(), 8, "{name}");
            assert!(!asked[1].contains("range:"), "{name}");
            let _ = std::fs::remove_dir_all(part.parent().unwrap());
        }
    }

    #[test]
    fn a_piece_too_short_is_not_the_end() {
        let dated = "Last-Modified: Tue, 01 Dec 2026 10:00:00 GMT\r\n";
        let piece = |from: u32, to: u32, bytes: &str| format!("HTTP/1.1 206 Partial Content\r\nContent-Type: audio/flac\r\n{dated}Content-Range: bytes {from}-{to}/10\r\nContent-Length: {}\r\n\r\n{bytes}", bytes.len()).into_bytes();
        let first = || format!("HTTP/1.1 200 OK\r\nContent-Type: audio/flac\r\n{dated}Content-Length: 10\r\n\r\nabcd").into_bytes();
        let (got, part, asked) = download("short", vec![first(), piece(4, 6, "efg"), piece(7, 9, "hij")]);
        assert_eq!(got.unwrap(), 10);
        assert_eq!(std::fs::read(&part).unwrap(), b"abcdefghij");
        assert!(asked[1].contains("if-range: tue, 01 dec 2026 10:00:00 gmt") && asked[2].contains("range: bytes=7-"));
        let (got, part, _) = download("always-short", vec![first(), piece(4, 6, "efg"), piece(7, 7, "h"), piece(8, 8, "i")]);
        assert!(got.is_err());
        assert!(!part.exists());
        let _ = std::fs::remove_dir_all(part.parent().unwrap());
    }

    #[test]
    fn a_server_without_ranges_starts_again() {
        let (got, part, _) = download("whole", vec![
            b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: 10\r\n\r\nabcdefg".to_vec(),
            b"HTTP/1.1 200 OK\r\nContent-Type: audio/mpeg\r\nContent-Length: 3\r\n\r\nxyz".to_vec(),
        ]);
        assert_eq!(got.unwrap(), 3);
        assert_eq!(std::fs::read(&part).unwrap(), b"xyz");
        let _ = std::fs::remove_dir_all(part.parent().unwrap());
    }

    #[test]
    fn what_is_not_a_song_is_refused_and_leaves_nothing() {
        let (got, part, asked) = download("text", vec![b"HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: 2\r\n\r\n{}".to_vec()]);
        assert!(got.is_err());
        assert_eq!(asked.len(), 1, "a refusal is not asked again");
        assert!(!part.exists());
        // Never the address, which carries the token.
        let (got, part, _) = download("gone", vec![]);
        let said = got.unwrap_err();
        assert!(!said.contains("secret") && !said.contains("127.0.0.1"), "{said}");
        assert!(!part.exists());
        let _ = std::fs::remove_dir_all(part.parent().unwrap());
    }

    #[test]
    fn old_half_files_are_swept_the_others_stay() {
        let dir = std::env::temp_dir().join(format!("kaona-offline-parts-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["a.flac", "b.flac.part"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        sweep_parts(&dir, Duration::from_secs(3600));
        assert!(dir.join("b.flac.part").exists(), "one being written");
        sweep_parts(&dir, Duration::ZERO);
        assert!(!dir.join("b.flac.part").exists() && dir.join("a.flac").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn pieces_and_texts() {
        assert_eq!(piece_of("bytes 100-199/200"), Some((100, Some(200))));
        assert_eq!(piece_of("bytes 100-199/*"), Some((100, None)));
        assert_eq!(piece_of("bytes */200"), None);
        assert_eq!(version_mark("\"a\"", "Tue"), Some("\"a\"".into()));
        assert_eq!(version_mark("W/\"a\"", "Tue"), Some("Tue".into()));
        assert_eq!(version_mark("", ""), None);
        assert!(is_text("application/json") && is_text("text/xml; charset=UTF-8") && is_text("application/xml"));
        assert!(!is_text("audio/flac") && !is_text("application/octet-stream") && !is_text(""));
    }

    #[test]
    fn names_never_become_paths() {
        assert_eq!(
            safe_name("../../etc/passwd", 64).as_deref(),
            Some("etcpasswd")
        );
        assert_eq!(safe_name("a1b2_c-3", 64).as_deref(), Some("a1b2_c-3"));
        assert_eq!(safe_name("....", 64), None);
        assert_eq!(safe_name("flac", 5).as_deref(), Some("flac"));
        assert_eq!(safe_name("m4a?x=1", 5).as_deref(), Some("m4ax1"));
    }
}
