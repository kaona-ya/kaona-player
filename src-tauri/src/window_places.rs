//! The main window and the mini-player open where they were left: size,
//! place (so the screen), maximized (desktop only).
//!
//! Saved a second after each move or resize, not only on quit: Kaona lives in
//! the tray or the Mac's menu bar and usually ends with the computer. A window
//! fullscreen, minimized or hidden changes nothing: its normal place is kept
//! (maximized is remembered, with the place it goes back to). Never its
//! visibility: started with the session, the window stays in the tray.
//! A screen unplugged since: the window stays where the system puts it.
//!
//! Opened for the first time, the main window takes its size from the screen (`first_size`).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, RunEvent, Runtime, Window, WindowEvent};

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

/// Width over height of the window opened for the first time.
const RATIO: f64 = 1.633;
const BAR_WIDTH: f64 = 1040.0;

/// The size of the main window the first time it opens, from the height of the screen and its `free` part (logical
/// pixels): 61 % of the height, so a large screen keeps room around it; 800 px at least when the free part has them,
/// since a smaller window would not show a page whole; the same proportions, a little wider on a small screen, where the
/// player's bar needs `BAR_WIDTH` for all its buttons; never against the edges.
fn first_size(height: f64, free: (f64, f64)) -> (f64, f64) {
    let tall = (height * 0.614).max(800.0).min(free.1 * 0.84);
    let wide = (tall * RATIO).max(BAR_WIDTH).min(free.0 * 0.92);
    (wide.round(), tall.min(wide / RATIO).max(tall.min(600.0)).round())
}

fn open_first<R: Runtime>(w: &Window<R>) {
    let screen = w.current_monitor().ok().flatten().or_else(|| w.primary_monitor().ok().flatten());
    let Some(m) = screen else { return };
    let free = m.work_area().size.to_logical::<f64>(m.scale_factor());
    let tall = m.size().to_logical::<f64>(m.scale_factor()).height;
    let (width, height) = first_size(tall, (free.width, free.height));
    let _ = w.set_size(LogicalSize::new(width, height));
    // On Linux the window has no size yet here: center() would put its corner in the middle of the screen.
    if cfg!(target_os = "linux") {
        let area = m.work_area();
        let size = LogicalSize::new(width, height).to_physical::<u32>(m.scale_factor());
        let _ = w.set_position(middle((area.position.x, area.position.y), (area.size.width, area.size.height), (size.width, size.height)));
    } else {
        let _ = w.center();
    }
}

/// The top-left corner of a window of this `size` in the middle of the free part of the screen (physical pixels).
fn middle(at: (i32, i32), free: (u32, u32), size: (u32, u32)) -> PhysicalPosition<i32> {
    PhysicalPosition::new(at.0 + free.0.saturating_sub(size.0) as i32 / 2, at.1 + free.1.saturating_sub(size.1) as i32 / 2)
}

/// As the window is made, before its page: a Window, not yet a WebviewWindow.
fn restore<R: Runtime>(w: &Window<R>) {
    let kept = w.state::<Places>().map.lock().unwrap().get(w.label()).copied();
    let Some(p) = kept else {
        if w.label() == "main" {
            open_first(w);
        }
        return;
    };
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

    #[test]
    fn the_first_window_opens_in_the_middle() {
        assert_eq!(middle((0, 0), (1920, 1040), (1306, 800)), PhysicalPosition::new(307, 120));
        assert_eq!(middle((1920, 32), (1920, 1048), (1306, 800)), PhysicalPosition::new(2227, 156));
        assert_eq!(middle((0, 0), (1000, 500), (1040, 612)), PhysicalPosition::new(0, 0));
    }

    /// The same proportions on every screen, the window always inside it.
    #[test]
    fn the_first_window_follows_the_screen() {
        assert_eq!(first_size(2160.0, (3840.0, 2160.0)), (2166.0, 1326.0));
        assert_eq!(first_size(2160.0, (3840.0, 2112.0)), (2166.0, 1326.0));
        assert_eq!(first_size(1440.0, (2560.0, 1400.0)), (1444.0, 884.0));
        assert_eq!(first_size(1080.0, (1920.0, 1040.0)), (1306.0, 800.0));
        assert_eq!(first_size(768.0, (1366.0, 728.0)), (1040.0, 612.0));
        for (w, h) in [(5120.0, 1400.0), (1440.0, 860.0), (1080.0, 1880.0), (1280.0, 680.0)] {
            let (a, b) = first_size(h + 40.0, (w, h));
            assert!(a <= w && b <= h && b >= 571.0 && (1.6..1.83).contains(&(a / b)), "{w}x{h}: {a}x{b}");
        }
    }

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
