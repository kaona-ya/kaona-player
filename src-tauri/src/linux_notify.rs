//! Linux: the system's notification (a Quick Connect request, a followed
//! artist's release), sent by notify-rust itself rather than through
//! tauri-plugin-notification, which on Linux (essai « notif », 18 Nov.):
//! - answered as if shown when nothing showed it (it sends on a background
//!   task and drops the error), so the app never fell back to its own toast;
//! - sent no hint: no `desktop-entry` (GNOME names the source after the
//!   binary, « kaona-player »), no `suppress-sound` (`silent` was lost).
//!
//! The thread that sent it keeps its D-Bus connection until the notification
//! closes: GNOME closes a notification once the connection that sent it goes
//! away (the plugin keeps its own open for the same reason).

use std::sync::mpsc;

use notify_rust::{Hint, Notification};

/// Shows the notification; an error when no notification server took it.
#[tauri::command]
pub async fn linux_notify(title: String, body: String) -> Result<(), String> {
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    std::thread::Builder::new()
        .name("notification".into())
        .spawn(move || {
            let mut n = Notification::new();
            n.appname(crate::mpris::desktop_entry())
                .summary(&title)
                .body(&body)
                .auto_icon()
                .hint(Hint::DesktopEntry(crate::mpris::desktop_entry().into()))
                .hint(Hint::SuppressSound(true));
            match n.show() {
                Ok(handle) => {
                    let _ = tx.send(Ok(()));
                    // Held until the notification closes (see above).
                    handle.wait_for_action(|_| {});
                }
                Err(e) => {
                    let _ = tx.send(Err(e.to_string()));
                }
            }
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or_else(|_| Err("notification thread gone".into())))
        .await
        .map_err(|e| e.to_string())?
}
