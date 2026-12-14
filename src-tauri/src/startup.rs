//! « Démarrer avec Windows »: Kaona in the user's own startup list
//! (HKEY_CURRENT_USER\…\Run, the one Task Manager's « Démarrage » tab shows),
//! never the machine's. Started that way (`--autostart`), the window stays
//! hidden in the notification area until it is asked for. On a Mac,
//! « Ouvrir à la connexion » (macos.rs), hidden in the menu bar the same way.
//! On Linux, the same again: an entry in the user's ~/.config/autostart.

#[cfg(windows)]
mod imp {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
        KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
    };

    const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    // Its own entry for each app: « Kaona » for Kaona Music (as always), « Kaona Player » for Kaona Player
    // (13 Nov.: both wrote « Kaona », each could take the other's place).
    fn name() -> Vec<u16> {
        let player = std::env::current_exe().ok()
            .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()))
            .is_some_and(|s| s == "kaona-player");
        (if player { "Kaona Player" } else { "Kaona" }).encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn command_line() -> Result<String, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        Ok(format!("\"{}\" --autostart", exe.display()))
    }

    fn open(access: windows::Win32::System::Registry::REG_SAM_FLAGS) -> Result<HKEY, String> {
        let mut key = HKEY::default();
        let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, RUN, None, access, &mut key) };
        if r != ERROR_SUCCESS {
            return Err(format!("registre inaccessible ({})", r.0));
        }
        Ok(key)
    }

    pub fn enabled() -> Result<bool, String> {
        let key = open(KEY_QUERY_VALUE)?;
        let mut size = 0u32;
        let n = name();
        let r = unsafe { RegQueryValueExW(key, PCWSTR(n.as_ptr()), None, None, None, Some(&mut size)) };
        unsafe {
            let _ = RegCloseKey(key);
        }
        Ok(r == ERROR_SUCCESS && size > 0)
    }

    pub fn set(on: bool) -> Result<(), String> {
        let key = open(KEY_SET_VALUE)?;
        let r = if on {
            let line = command_line()?;
            let wide: Vec<u16> = line.encode_utf16().chain(std::iter::once(0)).collect();
            let bytes = unsafe { std::slice::from_raw_parts(wide.as_ptr() as *const u8, wide.len() * 2) };
            let n = name();
            unsafe { RegSetValueExW(key, PCWSTR(n.as_ptr()), None, REG_SZ, Some(bytes)) }
        } else {
            let n = name();
            let r = unsafe { RegDeleteValueW(key, PCWSTR(n.as_ptr())) };
            // Already gone: that is what was asked.
            if r.0 == 2 { ERROR_SUCCESS } else { r }
        };
        unsafe {
            let _ = RegCloseKey(key);
        }
        if r != ERROR_SUCCESS {
            return Err(format!("registre : erreur {}", r.0));
        }
        Ok(())
    }
}

// « Ouvrir à la connexion » on a Mac: the app's own login item (macos.rs).
#[cfg(target_os = "macos")]
mod imp {
    pub use crate::macos::{login_item_enabled as enabled, set_login_item as set};
}

/// Linux: the program that starts Kaona again (autostart, GNOME's
/// shortcuts in shortcuts.rs). An AppImage is mounted somewhere new each
/// time: its own file (APPIMAGE), else this executable.
#[cfg(target_os = "linux")]
pub(crate) fn program() -> Result<String, String> {
    if let Some(a) = std::env::var_os("APPIMAGE").filter(|a| !a.is_empty()) {
        return Ok(a.to_string_lossy().into_owned());
    }
    Ok(std::env::current_exe().map_err(|e| e.to_string())?.to_string_lossy().into_owned())
}

// Linux: the user's own autostart entry (XDG Autostart, the list GNOME's
// « Applications au démarrage » shows), never the system's.
#[cfg(target_os = "linux")]
mod imp {
    use std::path::PathBuf;

    fn entry() -> Result<PathBuf, String> {
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
            .ok_or("dossier de configuration introuvable")?;
        // Kaona Player's own entry beside Kaona Music's (linux.rs, is_player).
        let file = if crate::linux::is_player() { "kaona-player.desktop" } else { "kaona-app.desktop" };
        Ok(config.join("autostart").join(file))
    }

    use super::program;

    /// One argument of `Exec=`, quoted as the Desktop Entry spec asks: a
    /// backslash before `"`, `` ` ``, `$` and `\`, itself doubled because
    /// the file's string escapes are read first.
    pub(super) fn quoted(arg: &str) -> String {
        let mut out = String::from("\"");
        for c in arg.chars() {
            match c {
                '"' | '`' | '$' => out.push_str(r"\\"),
                '\\' => out.push_str(r"\\\"),
                _ => {}
            }
            out.push(c);
        }
        out.push('"');
        out
    }

    pub fn enabled() -> Result<bool, String> {
        let Ok(text) = std::fs::read_to_string(entry()?) else {
            return Ok(false);
        };
        // Turned off from the desktop's own list: the file stays, marked.
        Ok(!text.lines().any(|l| matches!(l.trim(), "Hidden=true" | "X-GNOME-Autostart-enabled=false")))
    }

    pub fn set(on: bool) -> Result<(), String> {
        let path = entry()?;
        if !on {
            return match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            };
        }
        let icon = if crate::linux::is_player() { "kaona-player" } else { "kaona-app" };
        let text = format!(
            "[Desktop Entry]\nType=Application\nName={}\nExec={} --autostart\nIcon={icon}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
            crate::linux::app_name(),
            quoted(&program()?)
        );
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, text).map_err(|e| e.to_string())
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
mod imp {
    pub fn enabled() -> Result<bool, String> {
        Ok(false)
    }
    pub fn set(_on: bool) -> Result<(), String> {
        Err("pas sur cet appareil".into())
    }
}

/// Whether Kaona starts with the session (null where it cannot).
#[tauri::command]
pub fn autostart_get() -> Result<Option<bool>, String> {
    // The Microsoft Store package: no Run key (its path under WindowsApps changes with each version).
    if crate::packaging::is_msix_packaged() {
        return Ok(None);
    }
    if cfg!(any(windows, target_os = "macos", target_os = "linux")) {
        imp::enabled().map(Some)
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn autostart_set(enabled: bool) -> Result<(), String> {
    if crate::packaging::is_msix_packaged() {
        return Err(crate::packaging::MSIX_STARTUP_REFUSED.into());
    }
    imp::set(enabled)
}

/// Started by Windows or the Linux session, or opened by macOS, at sign-in.
pub fn launched_at_startup() -> bool {
    #[cfg(target_os = "macos")]
    if crate::macos::launched_at_login() {
        return true;
    }
    std::env::args().any(|a| a == "--autostart")
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    #[test]
    fn exec_quoting() {
        assert_eq!(super::imp::quoted("/usr/bin/kaona-app"), r#""/usr/bin/kaona-app""#);
        assert_eq!(super::imp::quoted(r"/home/a b/K$1\x.AppImage"), r#""/home/a b/K\\$1\\\\x.AppImage""#);
    }
}
