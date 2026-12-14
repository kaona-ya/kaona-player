//! The icon in the notification area (desktop only): a menu to play, pause,
//! skip, show the window or quit, a tooltip that names what plays, and the
//! window hiding there instead of closing when the setting says so.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const TRAY_ID: &str = "kaona";

/// Whether closing the main window hides it in the tray (the frontend sets
/// it from the user's setting; off until then so a broken start can still quit).
#[derive(Default)]
pub struct CloseToTray(pub AtomicBool);

/// The menu's entries; the labels come from the frontend in the interface's
/// language (tray_set_labels), French until then.
fn build_menu<R: Runtime>(
    app: &AppHandle<R>,
    labels: &HashMap<String, String>,
) -> tauri::Result<Menu<R>> {
    let label = |id: &str, fallback: &str| {
        labels
            .get(id)
            .cloned()
            .unwrap_or_else(|| fallback.to_string())
    };
    let item = |id: &str, fallback: &str| {
        MenuItem::with_id(app, id, label(id, fallback), true, None::<&str>)
    };
    let name = app.package_info().name.clone();
    let show = item("show", &format!("Afficher {name}"))?;
    let toggle = item("toggle", "Lecture / Pause")?;
    let prev = item("prev", "Titre précédent")?;
    let next = item("next", "Titre suivant")?;
    let radio = item("radio", "Radio de ce titre")?;
    let like = item("like", "J'aime ce titre")?;
    let mini = item("mini", "Mini-lecteur")?;
    let quit = item("quit", &format!("Quitter {name}"))?;
    Menu::with_items(
        app,
        &[
            &show,
            &PredefinedMenuItem::separator(app)?,
            &toggle,
            &prev,
            &next,
            &PredefinedMenuItem::separator(app)?,
            &radio,
            &like,
            &PredefinedMenuItem::separator(app)?,
            &mini,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let menu = build_menu(app, &HashMap::new())?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip(app.package_info().name.clone());
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    // The Mac's menu bar: a monochrome icon that follows the bar's colour,
    // and the menu on a click, like every icon there.
    #[cfg(target_os = "macos")]
    {
        if let Ok(icon) = tauri::image::Image::from_bytes(include_bytes!("../icons/menubar-template.png")) {
            builder = builder.icon(icon).icon_as_template(true);
        }
        builder = builder.show_menu_on_left_click(true);
    }
    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "quit" => app.exit(0),
            "show" => show_main(app),
            id => {
                // "toggle", "prev", "next", "radio", "like", "mini": the frontend drives the player.
                let _ = app.emit("tray:action", id.to_string());
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "macos")]
    crate::macos::set_in_dock(app, true);
    // The window, not the « webview window »: once Digging's webview is added to it (embed.rs),
    // Tauri no longer sees « main » as a webview window and get_webview_window gives nothing.
    if let Some(w) = app.get_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// The tooltip of the icon: "Kaona · Titre — Artiste" while something plays.
#[tauri::command]
pub fn tray_set_tooltip<R: Runtime>(app: AppHandle<R>, text: String) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let text = if text.trim().is_empty() {
            app.package_info().name.clone()
        } else {
            text
        };
        let _ = tray.set_tooltip(Some(text));
    }
}

/// The menu again, in the interface's language (Réglages › Langue).
#[tauri::command]
pub fn tray_set_labels<R: Runtime>(app: AppHandle<R>, labels: HashMap<String, String>) {
    // The Mac's menu bar and Dock menu too (their words come with the tray's).
    #[cfg(target_os = "macos")]
    crate::macos::set_labels(&app, &labels);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_menu(&app, &labels) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

#[tauri::command]
pub fn set_close_to_tray<R: Runtime>(app: AppHandle<R>, enabled: bool) {
    app.state::<CloseToTray>()
        .0
        .store(enabled, Ordering::Relaxed);
}

pub fn close_to_tray<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<CloseToTray>().0.load(Ordering::Relaxed)
}

// « Démarrer réduit » (Réglages › Bureau, 8 Dec.): the window waits in the tray at every start, not only at the
// session's. Read in setup, before the page has said anything: a marker file in the app's config folder, written by
// the page when the setting changes (and at each start, from the setting).
const START_HIDDEN_FILE: &str = "start-hidden";
// « Masquer du Dock quand réduit » (the Mac, 8 Dec.): hidden in the menu bar, Kaona leaves the Dock and ⌘Tab (as
// before, the default); unticked, its Dock icon stays. A marker too, so that a hidden start (setup, before the page)
// already knows it. Nothing to do elsewhere (no Dock).
const KEEP_DOCK_FILE: &str = "keep-dock";

fn marker_path<R: Runtime>(app: &AppHandle<R>, name: &str) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(name))
}

fn marker_is<R: Runtime>(app: &AppHandle<R>, name: &str) -> bool {
    marker_path(app, name).is_some_and(|p| p.is_file())
}

fn set_marker<R: Runtime>(app: &AppHandle<R>, name: &str, on: bool) -> Result<(), String> {
    let Some(path) = marker_path(app, name) else {
        return Err("no config folder".into());
    };
    if on {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, b"1").map_err(|e| e.to_string())
    } else {
        match std::fs::remove_file(&path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }
}

pub fn start_hidden<R: Runtime>(app: &AppHandle<R>) -> bool {
    marker_is(app, START_HIDDEN_FILE)
}

#[tauri::command]
pub fn set_start_hidden<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<(), String> {
    set_marker(&app, START_HIDDEN_FILE, enabled)
}

#[tauri::command]
pub fn set_hide_dock<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<(), String> {
    set_marker(&app, KEEP_DOCK_FILE, !enabled)
}

/// The main window out of sight, the music going on: only the tray icon
/// (on a Mac, the menu bar's) brings it back.
pub fn hide_main<R: Runtime>(app: &AppHandle<R>) {
    // The window, Digging's webview added or not (show_main).
    if let Some(w) = app.get_window("main") {
        let _ = w.hide();
    }
    #[cfg(target_os = "macos")]
    if !marker_is(app, KEEP_DOCK_FILE) {
        crate::macos::set_in_dock(app, false);
    }
}
