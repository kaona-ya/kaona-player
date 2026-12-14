//! Test builds only: the cargo feature `kaona-test` (scripts/linux-player.mjs
//! builds with it for the Xvfb runs), never in a build given to anyone. A
//! script dropped in the folder named by KAONA_TEST_JS_DIR runs once in the
//! main window's page (the shell), in name order, then is deleted: what it
//! finds it says with console.log, which a test build writes to the program's
//! output (linux.rs, console_to_stdout). No sound is ever started from here.

use std::path::PathBuf;
use std::time::Duration;

use tauri::Manager;

pub fn start(app: &tauri::AppHandle) {
    let Some(dir) = std::env::var_os("KAONA_TEST_JS_DIR").map(PathBuf::from) else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(300));
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut scripts: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|x| x == "js"))
            .collect();
        scripts.sort();
        for path in scripts {
            let Ok(js) = std::fs::read_to_string(&path) else { continue };
            let _ = std::fs::remove_file(&path);
            // The page by its webview: once Digging's webview is added to the window, Tauri no
            // longer sees « main » as a webview window (get_webview_window gives nothing).
            match app.get_webview("main") {
                Some(window) => {
                    if let Err(e) = window.eval(&js) {
                        eprintln!("[kaona-test] {}: {e}", path.display());
                    }
                }
                None => eprintln!("[kaona-test] {}: no main window", path.display()),
            }
        }
    });
}
