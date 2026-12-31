//! What plays, for the phone's system. The frontend hands over JSON messages
//! (src/app/ios-bridge.js): { type: "now", title, artist, cover, playing },
//! "recent" and "pinned" (the Récents and Épinglées widgets), on iOS also
//! "catalog" (Siri), on Android "auto" (the lists of Android Auto) and "log".
//!
//! - iOS: the widget (src-tauri/gen/apple/KaonaWidget); the JSON goes to a
//!   Swift function of the app target (Sources/kaona-app/WidgetBridge.swift),
//!   which writes it into the App Group and reloads the widget.
//! - Android: the media session and the playback notification, through the
//!   app's own Kotlin plugin (android.rs, gen/android/.../KaonaPlugin.kt,
//!   KaonaMedia.kt).
//!
//! Elsewhere the command does nothing.

#[cfg(target_os = "ios")]
extern "C" {
    fn kaona_widget_update(json: *const std::os::raw::c_char);
}

#[tauri::command]
pub fn widget_update(app: tauri::AppHandle, json: String) {
    #[cfg(target_os = "ios")]
    if let Ok(c) = std::ffi::CString::new(json.clone()) {
        // The Swift side copies the string before returning.
        unsafe { kaona_widget_update(c.as_ptr()) }
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        if let Ok(np) = serde_json::from_str::<serde_json::Value>(&json) {
            // The iPhone's other messages (catalog, Spotify) are not for it.
            if np.get("type").and_then(|t| t.as_str()).map_or(false, |t| t != "now" && t != "auto" && t != "log" && t != "recent" && t != "pinned") {
                return;
            }
            let app = app.clone();
            // The Kotlin side answers on its own thread: never wait for it here.
            tauri::async_runtime::spawn_blocking(move || {
                if let Some(media) = app.try_state::<crate::android::KaonaAndroid>() {
                    let _ = media.0.run_mobile_plugin::<serde_json::Value>("update", np);
                }
            });
        }
    }
    #[cfg(target_os = "linux")]
    if let Ok(msg) = serde_json::from_str::<serde_json::Value>(&json) {
        if msg.get("type").and_then(|t| t.as_str()) == Some("log") {
            if let Some(text) = msg.get("text").and_then(|t| t.as_str()) {
                eprintln!("[kaona] {}", crate::log_text::short(text));
            }
        }
    }
    let _ = (&app, &json);
}
