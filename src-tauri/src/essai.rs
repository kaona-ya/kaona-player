//! Kaona Player on the Mac, in a test build only: what a session over SSH
//! cannot see for itself (docs/KAONA-PLAYER-MAC.md, « Essais sur le Mac »).
//! The Mac shows no screen to SSH and its webview has no remote inspector to
//! reach from there, so the test build watches a folder of its own,
//! `<app data>/essai/`:
//!
//! - `cmd.js`: run in the main webview (the shell's page), as the body of an
//!   async function; what it returns, or the error, is written to
//!   `reply.csv` (JSON: the page writes it through the plugin `video`'s
//!   `save_text_file`, which takes a `.csv` only);
//! - `shot`: a picture of the page, frames included (WKWebView's own
//!   snapshot, no permission needed), into `shot.png`; mpv's view under the
//!   page is not in it (mpv's own `screenshot-to-file` is, by cmd.js). The
//!   file may name another window (`mini`): its picture then;
//! - `window`: the window's state into `window.json` (size, place, opaque or
//!   not, the views under the page);
//! - `mic`: what uses the microphone now and whether it is a call
//!   (call_watch.rs), into `mic.json`;
//! - `film`: what the film's display link did since the last read
//!   (mac_film.rs: refreshes, swaps, their gaps), into `film.json`;
//! - `swap`: the film context's swap interval to try (`0` or `1`);
//! - `quit`: the app quits as by its menu (mpv and the film's view go
//!   first, video.rs), which a signal from SSH would skip.
//!
//! Each request file is taken away once read. Compiled in debug builds only,
//! and started by a build whose identifier ends with `.essai` only: never in
//! the installed Kaona Player, never in Kaona Music.

use std::ffi::CStr;
use std::os::raw::c_char;
use std::path::{Path, PathBuf};
use std::time::Duration;

use objc2::runtime::{AnyObject, Bool};
use objc2::{class, msg_send};
use tauri::{AppHandle, Manager};

pub fn start(app: &AppHandle) {
    if !app.config().identifier.ends_with(".essai") {
        return;
    }
    let Ok(dir) = app.path().app_data_dir().map(|d| d.join("essai")) else { return };
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    eprintln!("[essai] dossier {}", dir.display());
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(250));
        let cmd = dir.join("cmd.js");
        if let Ok(code) = std::fs::read_to_string(&cmd) {
            let _ = std::fs::remove_file(&cmd);
            run_js(&app, &dir, &code);
        }
        let shot = dir.join("shot");
        if shot.exists() {
            let label = std::fs::read_to_string(&shot).unwrap_or_default().trim().to_string();
            let _ = std::fs::remove_file(&shot);
            snapshot(&app, if label.is_empty() { "main" } else { &label }, dir.join("shot.png"));
        }
        let win = dir.join("window");
        if win.exists() {
            let _ = std::fs::remove_file(&win);
            window_state(&app, dir.join("window.json"));
        }
        // What uses the microphone now, and whether it is a call (call_watch.rs).
        let mic = dir.join("mic");
        if mic.exists() {
            let _ = std::fs::remove_file(&mic);
            let users: Vec<serde_json::Value> = crate::call_watch::users_now()
                .into_iter()
                .map(|u| serde_json::json!({ "app": u, "call": crate::call_watch::is_call(&u), "name": crate::call_watch::short_name(&u) }))
                .collect();
            let _ = std::fs::write(dir.join("mic.json"), serde_json::to_string_pretty(&users).unwrap_or_default());
        }
        // The film's display link (mac_film.rs).
        let film = dir.join("film");
        if film.exists() {
            let _ = std::fs::remove_file(&film);
            let _ = std::fs::write(dir.join("film.json"), crate::video::film_stats());
        }
        if dir.join("quit").exists() {
            let _ = std::fs::remove_file(dir.join("quit"));
            app.exit(0);
        }
        let swap = dir.join("swap");
        if let Ok(value) = std::fs::read_to_string(&swap) {
            let _ = std::fs::remove_file(&swap);
            if let Ok(v) = value.trim().parse::<i32>() {
                crate::video::film_swap_interval(v);
            }
        }
    });
}

fn run_js(app: &AppHandle, dir: &Path, code: &str) {
    let reply = dir.join("reply.csv");
    let _ = std::fs::remove_file(&reply);
    let path = serde_json::to_string(&reply.to_string_lossy()).unwrap_or_else(|_| "\"\"".into());
    let js = format!(
        "(async () => {{\n\
         let out;\n\
         try {{ const value = await (async () => {{\n{code}\n}})(); out = {{ ok: true, value }}; }}\n\
         catch (e) {{ out = {{ ok: false, error: String((e && e.stack) || e) }}; }}\n\
         let text;\n\
         try {{ text = JSON.stringify(out, null, 1); }} catch (e) {{ text = JSON.stringify({{ ok: false, error: 'pas en JSON : ' + e }}); }}\n\
         window.__TAURI_INTERNALS__.invoke('plugin:video|save_text_file', {{ path: {path}, contents: String(text) }});\n\
         }})();"
    );
    if let Some(w) = app.get_webview_window("main") {
        if let Err(e) = w.eval(&js) {
            let _ = std::fs::write(&reply, format!("{{\"ok\":false,\"error\":{}}}", serde_json::to_string(&e.to_string()).unwrap_or_default()));
        }
    }
}

/// WKWebView's picture of what it shows, as a PNG. Main thread (with_webview).
fn snapshot(app: &AppHandle, label: &str, to: PathBuf) {
    let Some(w) = app.get_webview_window(label) else { return };
    let _ = std::fs::remove_file(&to);
    let _ = w.with_webview(move |wv| {
        let view = wv.inner() as *mut AnyObject;
        if view.is_null() {
            return;
        }
        let to = to.clone();
        let done = block2::RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
            if image.is_null() {
                return;
            }
            // SAFETY: AppKit objects handed by WebKit on the main thread; every step is checked.
            unsafe {
                let tiff: *mut AnyObject = msg_send![image, TIFFRepresentation];
                if tiff.is_null() {
                    return;
                }
                let rep: *mut AnyObject = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
                if rep.is_null() {
                    return;
                }
                let props: *mut AnyObject = msg_send![class!(NSDictionary), dictionary];
                // NSBitmapImageFileTypePNG
                let png: *mut AnyObject = msg_send![rep, representationUsingType: 4usize, properties: props];
                if png.is_null() {
                    return;
                }
                let path = objc2_foundation::NSString::from_str(&to.to_string_lossy());
                let _: Bool = msg_send![png, writeToFile: &*path, atomically: Bool::YES];
            }
        });
        // SAFETY: the webview is WKWebView on the Mac; a nil configuration is the whole view.
        unsafe {
            let _: () = msg_send![view, takeSnapshotWithConfiguration: std::ptr::null_mut::<AnyObject>(), completionHandler: &*done];
        }
    });
}

/// The window as Tauri and AppKit see it.
fn window_state(app: &AppHandle, to: PathBuf) {
    let Some(w) = app.get_webview_window("main") else { return };
    let tauri_side = serde_json::json!({
        "visible": w.is_visible().ok(),
        "focused": w.is_focused().ok(),
        "minimized": w.is_minimized().ok(),
        "maximized": w.is_maximized().ok(),
        "fullscreen": w.is_fullscreen().ok(),
        "outerSize": w.outer_size().ok().map(|s| [s.width, s.height]),
        "innerSize": w.inner_size().ok().map(|s| [s.width, s.height]),
        "position": w.outer_position().ok().map(|p| [p.x, p.y]),
        "scale": w.scale_factor().ok(),
        "title": w.title().ok(),
    });
    let win = w.clone();
    let _ = w.run_on_main_thread(move || {
        let mut out = serde_json::json!({ "tauri": tauri_side });
        if let Ok(ptr) = win.ns_window() {
            let ns = ptr as *mut AnyObject;
            // SAFETY: the live NSWindow, on the main thread.
            unsafe {
                let opaque: Bool = msg_send![ns, isOpaque];
                let shadow: Bool = msg_send![ns, hasShadow];
                let mask: usize = msg_send![ns, styleMask];
                let content: *mut AnyObject = msg_send![ns, contentView];
                let mut views = Vec::new();
                if !content.is_null() {
                    let subs: *mut AnyObject = msg_send![content, subviews];
                    let n: usize = msg_send![subs, count];
                    for i in 0..n {
                        let v: *mut AnyObject = msg_send![subs, objectAtIndex: i];
                        let hidden: Bool = msg_send![v, isHidden];
                        views.push(serde_json::json!({ "class": class_name(v), "hidden": hidden.as_bool() }));
                    }
                }
                out["appkit"] = serde_json::json!({
                    "opaque": opaque.as_bool(),
                    "shadow": shadow.as_bool(),
                    "styleMask": mask,
                    "contentView": class_name(content),
                    "subviews": views,
                });
            }
        }
        let _ = std::fs::write(&to, serde_json::to_string_pretty(&out).unwrap_or_default());
    });
}

/// An object's class name (NSObject's className), or "".
unsafe fn class_name(obj: *mut AnyObject) -> String {
    if obj.is_null() {
        return String::new();
    }
    let name: *mut AnyObject = msg_send![obj, className];
    if name.is_null() {
        return String::new();
    }
    let utf8: *const c_char = msg_send![name, UTF8String];
    if utf8.is_null() {
        return String::new();
    }
    CStr::from_ptr(utf8).to_string_lossy().into_owned()
}
