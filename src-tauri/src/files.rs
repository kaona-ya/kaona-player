//! Saves a text file where the user chooses. The save dialog runs here, on the
//! Rust side, so the webview never names a path on disk.

#[cfg(desktop)]
use tauri::{AppHandle, Manager};
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;

/// The phone has no save dialog: its files go through the system's share
/// sheet (src/app/data-export.js, the native engine's `share-file`), and this
/// command is not called there.
#[cfg(mobile)]
#[tauri::command]
pub async fn save_text_file(
    _suggested_name: String,
    _contents: String,
) -> Result<Option<String>, String> {
    Err("sur téléphone, l'export passe par la feuille de partage".into())
}

/// « m3u8 » of « Ma liste.m3u8 », when it reads as an ending.
#[cfg(desktop)]
pub(crate) fn extension_of(name: &str) -> Option<&str> {
    let (stem, ext) = name.rsplit_once('.')?;
    (!stem.is_empty() && (1..=5).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric())).then_some(ext)
}

/// Opens the save dialog with `suggested_name`, writes `contents` there and
/// returns the path, or `None` when the user cancels.
#[cfg(desktop)]
#[tauri::command]
pub async fn save_text_file(
    app: AppHandle,
    suggested_name: String,
    contents: String,
) -> Result<Option<String>, String> {
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_title("Enregistrer")
            .set_file_name(&suggested_name);
        // The file's own kind (a list in .m3u8, an export in .json): the dialog adds no other ending.
        if let Some(ext) = extension_of(&suggested_name) {
            dialog = dialog.add_filter(ext.to_uppercase(), &[ext]);
        }
        if let Some(window) = app.get_window("main") {
            dialog = dialog.set_parent(&window);
        }
        dialog.blocking_save_file().map(|p| p.into_path())
    })
    .await
    .map_err(|e| e.to_string())?;
    match picked {
        None => Ok(None),
        Some(Err(e)) => Err(e.to_string()),
        Some(Ok(path)) => {
            std::fs::write(&path, contents).map_err(|e| e.to_string())?;
            Ok(Some(path.to_string_lossy().into_owned()))
        }
    }
}

#[cfg(all(test, desktop))]
mod tests {
    use super::extension_of;

    #[test]
    fn a_file_keeps_its_own_ending() {
        assert_eq!(extension_of("Ma liste.m3u8"), Some("m3u8"));
        assert_eq!(extension_of("kaona-2026.12.json"), Some("json"));
        assert_eq!(extension_of("sans fin"), None);
        assert_eq!(extension_of(".json"), None);
        assert_eq!(extension_of("a.b/c"), None);
    }
}
