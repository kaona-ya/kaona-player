//! Watches the music folders and tells the webview which of them changed, as
//! `folders:changed` events, so the library can rescan them. Events are
//! debounced here (two seconds) and once more in the frontend.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, Debouncer};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

/// The current watcher, replaced whole on every `watch_folders` call.
#[derive(Default)]
pub struct WatchState(Mutex<Option<Debouncer<RecommendedWatcher>>>);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FoldersChanged {
    folders: Vec<String>,
}

/// Watches exactly these folders from now on (an empty list stops watching).
/// Returns the folders that could not be watched, with the reason, so one
/// missing drive does not block the others.
#[tauri::command]
pub fn watch_folders(
    app: AppHandle,
    state: State<'_, WatchState>,
    folders: Vec<String>,
) -> Result<Vec<String>, String> {
    let mut slot = state.0.lock().map_err(|e| e.to_string())?;
    // Dropping the previous debouncer stops its watcher and its thread.
    *slot = None;
    if folders.is_empty() {
        return Ok(Vec::new());
    }
    // A network folder absent at start is readable once it is watched (media_scope.rs).
    crate::media_scope::allow_dirs(&app, &folders);
    let roots: Vec<PathBuf> = folders.iter().map(PathBuf::from).collect();
    let handle = app.clone();
    let event_roots = roots.clone();
    let mut debouncer = new_debouncer(Duration::from_secs(2), move |res: DebounceEventResult| {
        let events = match res {
            Ok(events) => events,
            Err(e) => {
                eprintln!("[watch] {e}");
                return;
            }
        };
        let mut changed: Vec<String> = Vec::new();
        for event in events {
            if !is_relevant(&event.path) {
                continue;
            }
            if let Some(root) = root_of(&event_roots, &event.path) {
                let root = root.to_string_lossy().into_owned();
                if !changed.contains(&root) {
                    changed.push(root);
                }
            }
        }
        if !changed.is_empty() {
            let _ = handle.emit("folders:changed", FoldersChanged { folders: changed });
        }
    })
    .map_err(|e| e.to_string())?;

    let mut errors = Vec::new();
    for root in &roots {
        if let Err(e) = debouncer.watcher().watch(root, RecursiveMode::Recursive) {
            errors.push(format!("{}: {}", root.display(), e));
        }
    }
    *slot = Some(debouncer);
    Ok(errors)
}

/// The watched folder a path belongs to; the deepest one when they nest.
fn root_of<'a>(roots: &'a [PathBuf], path: &Path) -> Option<&'a PathBuf> {
    roots
        .iter()
        .filter(|r| path.starts_with(r))
        .max_by_key(|r| r.as_os_str().len())
}

/// Audio files count. A path without an extension counts only once it is
/// gone: a folder removed or renamed takes its tracks with it, while a folder
/// that still exists was merely touched (Windows reports the parent of every
/// change) and the files inside report themselves. Covers, sidecar files and
/// temporary downloads are ignored.
fn is_relevant(path: &Path) -> bool {
    match path.extension() {
        Some(_) => crate::scan::is_audio(path),
        None => !path.exists(),
    }
}
