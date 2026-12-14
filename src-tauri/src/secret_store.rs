//! The Kaona ID token in the system's keychain: the Credential Manager on
//! Windows, the Keychain on the Mac and the iPhone. Until 26 Nov. 2026 it was
//! kept in clear in the `settings` table of kaona.db (`kaona:session`). The
//! page keeps the rest of the session there (who, until when) and the token
//! here (player/shell-lib.js secureSessionStore: the migration and the
//! fallback when the keychain refuses).
//!
//! One entry per app identifier (Kaona Player, Kaona Music, a test build with
//! an identifier of its own), as for its data folder: a build under test with
//! its own identifier never reads nor writes the token of the installed app.
//! Only the names of ALLOWED can be reached from the page.
//!
//! Android and Linux: no keychain here (Android's Keystore would need Kotlin,
//! Linux's Secret Service a D-Bus at build time): `secret_available`
//! says false and the page keeps the token as before.

#[cfg(any(windows, target_os = "macos", target_os = "ios"))]
mod imp {
    use keyring::Entry;
    use tauri::{AppHandle, Runtime};

    /// The only entries the page may ask for.
    const ALLOWED: &[&str] = &["kaona-session-token", super::VIDEO_SESSION];
    /// Windows' Credential Manager refuses more (2 560 bytes in UTF-16).
    const MAX_CHARS: usize = 1200;

    /// The app's identifier: the same one that names its data folder, so that the keychain's entry and
    /// the database's row always belong to the same profile (a build under test with an identifier of its
    /// own has both of its own; a debug build on the real profile shares both with the installed app).
    pub fn service<R: Runtime>(app: &AppHandle<R>) -> String {
        app.config().identifier.clone()
    }

    fn entry<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<Entry, String> {
        if !ALLOWED.contains(&name) {
            return Err(format!("secret inconnu : {name}"));
        }
        Entry::new(&service(app), name).map_err(|e| format!("trousseau indisponible : {e}"))
    }

    pub fn get<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<Option<String>, String> {
        match entry(app, name)?.get_password() {
            Ok(v) if v.is_empty() => Ok(None),
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("lecture du trousseau impossible : {e}")),
        }
    }

    pub fn set<R: Runtime>(app: &AppHandle<R>, name: &str, value: &str) -> Result<(), String> {
        if value.is_empty() {
            return delete(app, name);
        }
        if value.chars().count() > MAX_CHARS {
            return Err("secret trop long pour le trousseau".into());
        }
        entry(app, name)?.set_password(value).map_err(|e| format!("écriture dans le trousseau impossible : {e}"))
    }

    pub fn delete<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<(), String> {
        match entry(app, name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("effacement dans le trousseau impossible : {e}")),
        }
    }

    pub const AVAILABLE: bool = true;
}

#[cfg(not(any(windows, target_os = "macos", target_os = "ios")))]
mod imp {
    use tauri::{AppHandle, Runtime};
    const NONE: &str = "pas de trousseau sur cette plateforme";
    pub fn get<R: Runtime>(_: &AppHandle<R>, _: &str) -> Result<Option<String>, String> {
        Err(NONE.into())
    }
    pub fn set<R: Runtime>(_: &AppHandle<R>, _: &str, _: &str) -> Result<(), String> {
        Err(NONE.into())
    }
    pub fn delete<R: Runtime>(_: &AppHandle<R>, _: &str) -> Result<(), String> {
        Err(NONE.into())
    }
    pub const AVAILABLE: bool = false;
}

/// Kaona Video's Kaona ID token inside Kaona Player: an entry of its own, next to
/// Music's. Video's frame reaches it through the plugin `video` (its commands say « plugin:video|… », frame-boot.js)
/// with the session_secret_* commands below, which take no name: they can reach this entry only. Until 8 Dec.
/// 2026 Video's `kaona:session` stayed in clear in kaona-video.db (and the shell copied Music's there).
pub const VIDEO_SESSION: &str = "kaona-video-session-token";

#[tauri::command]
pub fn session_secret_available() -> bool {
    imp::AVAILABLE
}

#[tauri::command]
pub fn session_secret_get(app: tauri::AppHandle) -> Result<Option<String>, String> {
    imp::get(&app, VIDEO_SESSION)
}

#[tauri::command]
pub fn session_secret_set(app: tauri::AppHandle, value: String) -> Result<(), String> {
    imp::set(&app, VIDEO_SESSION, &value)
}

#[tauri::command]
pub fn session_secret_delete(app: tauri::AppHandle) -> Result<(), String> {
    imp::delete(&app, VIDEO_SESSION)
}

/// Whether this build keeps secrets in the system's keychain.
#[tauri::command]
pub fn secret_available() -> bool {
    imp::AVAILABLE
}

/// The secret, or null when there is none. An error when the keychain could not be read: the page then
/// keeps what it has and signs nobody out.
#[tauri::command]
pub fn secret_get(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
    imp::get(&app, &name)
}

#[tauri::command]
pub fn secret_set(app: tauri::AppHandle, name: String, value: String) -> Result<(), String> {
    imp::set(&app, &name, &value)
}

#[tauri::command]
pub fn secret_delete(app: tauri::AppHandle, name: String) -> Result<(), String> {
    imp::delete(&app, &name)
}
