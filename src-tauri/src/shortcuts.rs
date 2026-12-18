//! Global shortcuts (desktop only): the keyboard's media keys, and the
//! shortcuts the user chose to make global (Réglages › Raccourcis). Nothing
//! else is registered by default. A media key emits `media:action` with
//! "toggle", "prev", "next" or "stop" to the main window; a chosen shortcut
//! emits `shortcut:fire` with its id.

use std::str::FromStr;
use std::sync::Mutex;
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn media_keys() -> [(Shortcut, &'static str); 4] {
    [
        (Shortcut::new(None, Code::MediaPlayPause), "toggle"),
        (Shortcut::new(None, Code::MediaTrackPrevious), "prev"),
        (Shortcut::new(None, Code::MediaTrackNext), "next"),
        (Shortcut::new(None, Code::MediaStop), "stop"),
    ]
}

/// The shortcuts the user made global: the shortcut and the id the frontend gave it.
static USER: Mutex<Vec<(Shortcut, String)>> = Mutex::new(Vec::new());

fn action_of(shortcut: &Shortcut) -> Option<&'static str> {
    media_keys().iter().find(|(s, _)| s == shortcut).map(|(_, a)| *a)
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if let Some(action) = action_of(shortcut) {
                let _ = app.emit("media:action", action);
                return;
            }
            let id = USER
                .lock()
                .ok()
                .and_then(|u| u.iter().find(|(s, _)| s == shortcut).map(|(_, id)| id.clone()));
            if let Some(id) = id {
                let _ = app.emit("shortcut:fire", id);
            }
        })
        .build()
}

/// Registers or releases a set; returns the shortcuts another application
/// already holds, so the settings can say which ones do not work.
fn apply<R: Runtime>(
    app: &AppHandle<R>,
    set: &[(Shortcut, &'static str)],
    enabled: bool,
) -> Result<Vec<String>, String> {
    let gs = app.global_shortcut();
    let mut taken = Vec::new();
    for (s, _) in set {
        if enabled {
            if !gs.is_registered(*s) && gs.register(*s).is_err() {
                taken.push(s.to_string());
            }
        } else if gs.is_registered(*s) {
            gs.unregister(*s).map_err(|e| e.to_string())?;
        }
    }
    Ok(taken)
}

/// The keyboard's media keys (play/pause, previous, next, stop). A Mac sends
/// them to the app playing, through Now Playing: nothing to register there.
#[tauri::command]
pub fn set_media_keys<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<Vec<String>, String> {
    if cfg!(target_os = "macos") {
        return Ok(Vec::new());
    }
    let taken = apply(&app, &media_keys(), enabled)?;
    // Linux: a media key the desktop holds (GNOME's media keys, KDE's) is
    // sent by it to the player through MPRIS, which Kaona publishes itself
    // (mpris.rs): it works, so it is not « taken » (a global shortcut of the user can be).
    if cfg!(target_os = "linux") {
        return Ok(Vec::new());
    }
    Ok(taken)
}

#[derive(serde::Deserialize)]
pub struct Binding {
    id: String,
    accel: String,
}

#[derive(serde::Serialize)]
pub struct Failure {
    id: String,
    reason: &'static str,
}

/// A letter or a digit with Ctrl+Alt is AltGr on many layouts (it types @, # or €); with Option alone on a
/// Mac it types a character: neither can be a shortcut.
fn typing_chord(s: &Shortcut) -> bool {
    let key = format!("{:?}", s.key);
    let text = key.starts_with("Key") || key.starts_with("Digit");
    text && ((s.mods.contains(Modifiers::CONTROL) && s.mods.contains(Modifiers::ALT))
        || (cfg!(target_os = "macos") && s.mods.contains(Modifiers::ALT)))
}

/// The shortcuts the user made global, from anywhere. Replaces the previous set; returns the ones that could
/// not be registered ("invalid", "forbidden", "taken" by another application), so the settings can say so.
#[tauri::command]
pub fn set_global_shortcuts<R: Runtime>(
    app: AppHandle<R>,
    bindings: Vec<Binding>,
) -> Result<Vec<Failure>, String> {
    let gs = app.global_shortcut();
    let mut user = USER.lock().map_err(|e| e.to_string())?;
    for (s, _) in user.iter() {
        if gs.is_registered(*s) {
            let _ = gs.unregister(*s);
        }
    }
    user.clear();
    let mut failed = Vec::new();
    for b in bindings {
        let Ok(s) = Shortcut::from_str(&b.accel) else {
            failed.push(Failure { id: b.id, reason: "invalid" });
            continue;
        };
        if typing_chord(&s) || media_keys().iter().any(|(m, _)| *m == s) {
            failed.push(Failure { id: b.id, reason: "forbidden" });
            continue;
        }
        if gs.register(s).is_err() {
            failed.push(Failure { id: b.id, reason: "taken" });
            continue;
        }
        user.push((s, b.id));
    }
    Ok(failed)
}
