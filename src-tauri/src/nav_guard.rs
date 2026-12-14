//! Windows: the app's page never leaves the app.
//!
//! A piece of HTML from a server that slipped into the page (a `<meta
//! http-equiv=refresh>`, a link) could take the main window to a distant page,
//! which would then have the app's window and its look. Every navigation of a
//! top-level page of the app is checked here: the app's own addresses stay,
//! an http(s) address opens in the system's browser instead (like
//! `platform.openExternal`), anything else is refused.
//!
//! Windows only: WebView2 reports top-level navigations alone, so the frames
//! (the YouTube fallback, Digging, Spotify) are not affected. WebKit (macOS,
//! Linux, iOS) and Android hand the frames' navigations to the same handler,
//! without saying which frame: a guard there would break those frames.
//! MyDiscover's own webview (embed.rs) keeps its own guard.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

/// Whether this address belongs to the app (its pages, its schemes), or to
/// the dev server in a debug build.
pub fn stays_in_app(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "asset" | "ipc" | "kaonaproxy" | "kaonafilm" | "about" | "blob" | "data" => true,
        "http" | "https" => {
            let host = url.host_str().unwrap_or("");
            let app_host = host == "tauri.localhost" || host.ends_with(".localhost");
            let dev = cfg!(debug_assertions) && matches!(host, "localhost" | "127.0.0.1");
            (app_host && url.port().is_none()) || dev
        }
        _ => false,
    }
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("kaona-nav-guard")
        .on_navigation(|webview, url| {
            if webview.label() == "embed" || stays_in_app(url) {
                return true;
            }
            if matches!(url.scheme(), "http" | "https") {
                use tauri_plugin_opener::OpenerExt;
                let _ = webview.app_handle().opener().open_url(url.as_str(), None::<&str>);
            }
            eprintln!("[kaona] navigation refusée hors de l'appli : {}://{}", url.scheme(), url.host_str().unwrap_or(""));
            false
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::stays_in_app;
    use tauri::Url;

    fn ok(s: &str) -> bool {
        stays_in_app(&Url::parse(s).unwrap())
    }

    #[test]
    fn the_apps_own_pages() {
        assert!(ok("http://tauri.localhost/index.html#/home"));
        assert!(ok("https://tauri.localhost/mini.html"));
        assert!(ok("tauri://localhost/"));
        assert!(ok("http://asset.localhost/C%3A%2Fx.flac"));
        assert!(ok("about:blank"));
        assert!(ok("blob:http://tauri.localhost/1234"));
    }

    #[test]
    fn nothing_else() {
        assert!(!ok("https://phish.example/login"));
        assert!(!ok("https://tauri.localhost.evil.example/"));
        assert!(!ok("http://tauri.localhost:8080/"), "another port");
        assert!(!ok("https://www.youtube-nocookie.com/embed/x"), "a frame's page, never the window's");
        assert!(!ok("javascript:alert(1)"));
        assert!(!ok("file:///C:/Windows/win.ini"));
    }

    #[test]
    fn dev_server_in_debug_only() {
        assert_eq!(ok("http://localhost:1420/"), cfg!(debug_assertions));
    }
}
