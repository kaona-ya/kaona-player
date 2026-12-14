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
use tauri::{AppHandle, Manager};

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
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("adresse invalide".into());
    }
    let name = safe_name(&name, 64).ok_or("nom invalide")?;
    let ext = safe_name(&ext, 5).unwrap_or_else(|| "bin".into());
    let dir = offline_dir(&app)?;
    let target = dir.join(format!("{name}.{ext}"));
    let part = dir.join(format!("{name}.{ext}.part"));

    let mut resp = tauri_plugin_http::reqwest::get(&url)
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("le serveur répond {}", resp.status().as_u16()));
    }
    let mut file = std::fs::File::create(&part).map_err(|e| e.to_string())?;
    let mut size: u64 = 0;
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                if let Err(e) = file.write_all(&chunk) {
                    let _ = std::fs::remove_file(&part);
                    return Err(e.to_string());
                }
                size += chunk.len() as u64;
            }
            Ok(None) => break,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&part);
                return Err(e.to_string());
            }
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);
    if size == 0 {
        let _ = std::fs::remove_file(&part);
        return Err("fichier vide".into());
    }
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
    use super::safe_name;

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
