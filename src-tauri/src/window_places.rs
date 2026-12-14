//! The main window and the mini-player open where they were left: size,
//! place (so the screen), maximized (desktop only).
//!
//! Saved a second after each move or resize, not only on quit: Kaona lives in
//! the tray or the Mac's menu bar and usually ends with the computer. A window
//! fullscreen, minimized or hidden changes nothing: its normal place is kept
//! (maximized is remembered, with the place it goes back to). Never its
//! visibility: started with the session, the window stays in the tray.
//! A screen unplugged since: the window stays where the system puts it.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, Runtime, WebviewWindow, Window, WindowEvent};

const WINDOWS: [&str; 2] = ["main", "mini"];
const FILE: &str = "window-places.json";

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
struct Place {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    maximized: bool,
}

#[derive(Default)]
struct Places {
    map: Mutex<HashMap<String, Place>>,
    /// Bumped by each change: a save waits a second and gives way to a newer one.
    generation: AtomicU64,
}

fn path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join(FILE))
}

fn load<R: Runtime>(app: &AppHandle<R>) -> HashMap<String, Place> {
    path(app)
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn save<R: Runtime>(app: &AppHandle<R>) {
    let Some(p) = path(app) else { return };
    let json = {
        let places = app.state::<Places>();
        let map = places.map.lock().unwrap();
        serde_json::to_vec_pretty(&*map)
    };
    if let (Ok(json), Some(dir)) = (json, p.parent()) {
        let _ = std::fs::create_dir_all(dir);
        let _ = std::fs::write(p, json);
    }
}

/// Whether the top of the window (where it is grabbed) is on a screen now.
fn on_a_screen<R: Runtime>(w: &Window<R>, p: &Place) -> bool {
    let (cx, cy) = (p.x + p.width as i32 / 2, p.y + 16);
    w.available_monitors().unwrap_or_default().iter().any(|m| {
        let (pos, size) = (m.position(), m.size());
        cx >= pos.x && cx < pos.x + size.width as i32 && cy >= pos.y && cy < pos.y + size.height as i32
    })
}

/// As the window is made, before its page: a Window, not yet a WebviewWindow.
fn restore<R: Runtime>(w: &Window<R>) {
    let Some(p) = w.state::<Places>().map.lock().unwrap().get(w.label()).copied() else { return };
    let place = on_a_screen(w, &p).then(|| PhysicalPosition::new(p.x, p.y));
    // Placed first, then sized, then placed again: on Windows, a window made on
    // a screen of another scale is resized and moved by the system on its way.
    if let Some(at) = place {
        let _ = w.set_position(at);
    }
    if p.width > 0 && p.height > 0 {
        let _ = w.set_size(PhysicalSize::new(p.width, p.height));
    }
    if let Some(at) = place {
        let _ = w.set_position(at);
    }
    if p.maximized {
        let _ = w.maximize();
    }
}

/// A move or a resize: the window is read once it has settled, a second
/// after the last one (maximizing moves it before it says it is maximized).
fn remember<R: Runtime>(w: &WebviewWindow<R>) {
    let n = w.state::<Places>().generation.fetch_add(1, Ordering::SeqCst) + 1;
    let w = w.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(1));
        if w.state::<Places>().generation.load(Ordering::SeqCst) == n && settle(&w) {
            save(w.app_handle());
        }
    });
}

/// The window's place now, if it is one: fullscreen, minimized (Windows parks
/// it far away) or hidden is not. Maximized keeps the place it goes back to.
fn settle<R: Runtime>(w: &WebviewWindow<R>) -> bool {
    if w.is_fullscreen().unwrap_or(true) || w.is_minimized().unwrap_or(true) || !w.is_visible().unwrap_or(false) {
        return false;
    }
    let maximized = w.is_maximized().unwrap_or(false);
    let places = w.state::<Places>();
    let mut map = places.map.lock().unwrap();
    let p = map.entry(w.label().to_string()).or_default();
    if maximized {
        p.maximized = true;
        return true;
    }
    let (Ok(pos), Ok(size)) = (w.outer_position(), w.inner_size()) else { return false };
    *p = Place { x: pos.x, y: pos.y, width: size.width, height: size.height, maximized: false };
    true
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("window-places")
        .setup(|app, _api| {
            app.manage(Places { map: Mutex::new(load(app)), ..Default::default() });
            Ok(())
        })
        .on_window_ready(|window| {
            if WINDOWS.contains(&window.label()) {
                restore(&window);
            }
        })
        .on_event(|app, event| {
            if let RunEvent::WindowEvent { label, event: WindowEvent::Moved(_) | WindowEvent::Resized(_), .. } = event {
                if WINDOWS.contains(&label.as_str()) {
                    if let Some(w) = app.get_webview_window(label) {
                        remember(&w);
                    }
                }
            }
        })
        .build()
}
