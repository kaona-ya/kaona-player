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
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, Runtime, Window, WindowEvent};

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

/// How long a window stays still before its place is read (maximizing moves it before it says it is maximized).
const QUIET: Duration = Duration::from_secs(1);

struct Places {
    map: Mutex<HashMap<String, Place>>,
    /// To the one thread that saves (`saver`).
    moved: Mutex<Sender<String>>,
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

/// A move or a resize: told to the saving thread, which reads the window once it has settled.
fn remember<R: Runtime>(w: &Window<R>) {
    let _ = w.state::<Places>().moved.lock().unwrap().send(w.label().to_string());
}

/// One thread for every move and resize: dozens come each second while a window is dragged. It waits until
/// none has come for `quiet`, then hands over the windows that moved, each once; it ends with the app.
fn saver<T: PartialEq>(moves: Receiver<T>, quiet: Duration, mut settled: impl FnMut(Vec<T>)) {
    while let Ok(first) = moves.recv() {
        let mut moved = vec![first];
        let last = loop {
            match moves.recv_timeout(quiet) {
                Ok(m) => {
                    if !moved.contains(&m) {
                        moved.push(m);
                    }
                }
                Err(RecvTimeoutError::Timeout) => break false,
                Err(RecvTimeoutError::Disconnected) => break true,
            }
        };
        settled(moved);
        if last {
            return;
        }
    }
}

/// The window's place now, if it is one: fullscreen, minimized (Windows parks
/// it far away) or hidden is not. Maximized keeps the place it goes back to.
fn settle<R: Runtime>(w: &Window<R>) -> bool {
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
            let (moved, moves) = mpsc::channel::<String>();
            let handle = app.clone();
            let _ = std::thread::Builder::new().name("window-places".into()).spawn(move || {
                saver(moves, QUIET, |labels| {
                    let mut changed = false;
                    for label in labels {
                        if let Some(w) = handle.get_window(&label) {
                            changed |= settle(&w);
                        }
                    }
                    if changed {
                        save(&handle);
                    }
                })
            });
            app.manage(Places { map: Mutex::new(load(app)), moved: Mutex::new(moved) });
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
                    if let Some(w) = app.get_window(label) {
                        remember(&w);
                    }
                }
            }
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A drag of 500 moves over two windows: one save for both, by the one thread, then the next move apart.
    #[test]
    fn a_drag_is_saved_once_by_one_thread() {
        let (moved, moves) = mpsc::channel();
        let (out, saved) = mpsc::channel();
        let worker = std::thread::spawn(move || saver(moves, Duration::from_millis(200), |m: Vec<&str>| out.send(m).unwrap()));
        for i in 0..500 {
            moved.send(if i % 50 == 49 { "b" } else { "a" }).unwrap();
            if i % 25 == 0 {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        assert_eq!(saved.recv_timeout(Duration::from_secs(5)).unwrap(), vec!["a", "b"]);
        assert!(saved.recv_timeout(Duration::from_millis(400)).is_err(), "one save for the whole drag");
        moved.send("a").unwrap();
        assert_eq!(saved.recv_timeout(Duration::from_secs(5)).unwrap(), vec!["a"]);
        // The app gone: the thread ends, the last moves saved first.
        moved.send("b").unwrap();
        drop(moved);
        worker.join().unwrap();
        assert_eq!(saved.recv().unwrap(), vec!["b"]);
    }
}
