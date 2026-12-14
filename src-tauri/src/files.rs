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
            .set_file_name(&suggested_name)
            .add_filter("JSON", &["json"]);
        if let Some(window) = app.get_webview_window("main") {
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
