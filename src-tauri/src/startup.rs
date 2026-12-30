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
        KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SAM_FLAGS, REG_SZ, REG_VALUE_TYPE,
    };

    const RUN: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Run");
    // Its own entry for each app: « Kaona » for Kaona Music (as always), « Kaolu Player » for Kaolu Player
    // (13 Nov.: both wrote « Kaona », each could take the other's place).
    fn name() -> Vec<u16> {
        let player = std::env::current_exe().ok()
            .and_then(|p| p.file_stem().map(|s| s.to_string_lossy().to_ascii_lowercase()))
            .is_some_and(|s| s == crate::brand::PROGRAM);
        (if player { crate::brand::PLAYER } else { "Kaona" }).encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn command_line() -> Result<String, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        Ok(format!("\"{}\" --autostart", exe.display()))
    }

    fn open(access: REG_SAM_FLAGS) -> Result<HKEY, String> {
        open_at(RUN, access)
    }

    fn open_at(path: PCWSTR, access: REG_SAM_FLAGS) -> Result<HKEY, String> {
        let mut key = HKEY::default();
        let r = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, path, None, access, &mut key) };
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

    // ----- The entries written under the app's former names

    /// What Task Manager's « Démarrage » tab keeps for each entry: on, or turned off by the user.
    const APPROVED: PCWSTR = w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run");
    /// The app's own entry and its television watcher's (veille.rs): what follows the app's name in each.
    const ENTRIES: [&str; 2] = ["", " (veille de la TV)"];

    /// Each entry to take over: a former name's, today's. The latest former name first.
    pub(super) fn renamed() -> Vec<(String, String)> {
        crate::brand::FORMER
            .iter()
            .flat_map(|(former, _)| ENTRIES.iter().map(move |e| (format!("{former}{e}"), format!("{}{e}", crate::brand::PLAYER))))
            .collect()
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn read(path: PCWSTR, name: &str) -> Option<(REG_VALUE_TYPE, Vec<u8>)> {
        let key = open_at(path, KEY_QUERY_VALUE).ok()?;
        let n = wide(name);
        let (mut kind, mut size) = (REG_VALUE_TYPE::default(), 0u32);
        let mut data = Vec::new();
        let mut r = unsafe { RegQueryValueExW(key, PCWSTR(n.as_ptr()), None, Some(&mut kind), None, Some(&mut size)) };
        if r == ERROR_SUCCESS {
            data = vec![0u8; size as usize];
            r = unsafe { RegQueryValueExW(key, PCWSTR(n.as_ptr()), None, Some(&mut kind), Some(data.as_mut_ptr()), Some(&mut size)) };
            data.truncate(size as usize);
        }
        unsafe {
            let _ = RegCloseKey(key);
        }
        (r == ERROR_SUCCESS).then_some((kind, data))
    }

    fn write(path: PCWSTR, name: &str, kind: REG_VALUE_TYPE, data: &[u8]) -> bool {
        let Ok(key) = open_at(path, KEY_SET_VALUE) else { return false };
        let n = wide(name);
        let r = unsafe { RegSetValueExW(key, PCWSTR(n.as_ptr()), None, kind, Some(data)) };
        unsafe {
            let _ = RegCloseKey(key);
        }
        r == ERROR_SUCCESS
    }

    fn remove(path: PCWSTR, name: &str) {
        let Ok(key) = open_at(path, KEY_SET_VALUE) else { return };
        let n = wide(name);
        unsafe {
            let _ = RegDeleteValueW(key, PCWSTR(n.as_ptr()));
            let _ = RegCloseKey(key);
        }
    }

    /// The line of an entry with today's program in place of a former one, its arguments kept. None while
    /// the former program is still there (that copy keeps its entry), or for a line that is not the app's.
    pub(super) fn renamed_line(line: &str, exe: &str, exists: impl Fn(&str) -> bool) -> Option<String> {
        let (old, args) = line.trim().strip_prefix('"')?.split_once('"')?;
        let program = std::path::Path::new(old).file_name()?.to_str()?.to_ascii_lowercase();
        let ours = crate::brand::FORMER.iter().any(|(_, former)| program.strip_suffix(".exe") == Some(*former));
        (ours && !exists(old)).then(|| format!("\"{exe}\"{args}"))
    }

    /// Only the copy its installer put in place: a build started from its folder changes nothing.
    pub fn take_new_name() {
        let Ok(exe) = std::env::current_exe() else { return };
        if !exe.with_file_name("uninstall.exe").is_file() {
            return;
        }
        for (former, name) in renamed() {
            let (former, name) = (former.as_str(), name.as_str());
            let Some((kind, data)) = read(RUN, former) else { continue };
            let units: Vec<u16> = data.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|c| *c != 0).collect();
            let old = String::from_utf16_lossy(&units);
            let Some(line) = renamed_line(&old, &exe.to_string_lossy(), |p| std::path::Path::new(p).exists()) else { continue };
            if read(RUN, name).is_none() {
                // Turned off in Task Manager: it stays off, said before the entry itself is there.
                if let Some((k, state)) = read(APPROVED, former) {
                    write(APPROVED, name, k, &state);
                }
                let bytes: Vec<u8> = wide(&line).iter().flat_map(|c| c.to_le_bytes()).collect();
                if !write(RUN, name, kind, &bytes) {
                    continue;
                }
            }
            remove(RUN, former);
            remove(APPROVED, former);
        }
    }
}

// « Ouvrir à la connexion » on a Mac: the app's own login item (macos.rs).
#[cfg(target_os = "macos")]
mod imp {
    pub use crate::macos::{login_item_enabled as enabled, set_login_item as set};
    // The bundle's name and its login item: macos.rs, take_new_name.
    pub fn take_new_name() {}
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

/// Linux: the user's configuration folder (~/.config, or XDG_CONFIG_HOME).
#[cfg(target_os = "linux")]
pub(crate) fn user_config_dir() -> Option<std::path::PathBuf> {
    use std::path::PathBuf;
    std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
}

// Linux: the user's own autostart entry (XDG Autostart, the list GNOME's
// « Applications au démarrage » shows), never the system's.
#[cfg(target_os = "linux")]
mod imp {
    use std::path::PathBuf;

    fn entry() -> Result<PathBuf, String> {
        let config = super::user_config_dir().ok_or("dossier de configuration introuvable")?;
        // Kaolu Player's own entry beside Kaona Music's (linux.rs, is_player).
        let program = if crate::linux::is_player() { crate::brand::PROGRAM } else { "kaona-app" };
        Ok(config.join("autostart").join(format!("{program}.desktop")))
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
        Ok(is_on(&text))
    }

    /// Turned off from the desktop's own list: the file stays, marked.
    pub(super) fn is_on(text: &str) -> bool {
        !text.lines().any(|l| matches!(l.trim(), "Hidden=true" | "X-GNOME-Autostart-enabled=false"))
    }

    /// The entry written under a former name of the app, written again under today's; off, it stays off.
    pub fn take_new_name() {
        if cfg!(debug_assertions) || !crate::linux::is_player() {
            return;
        }
        let Ok(path) = entry() else { return };
        for (_, program) in crate::brand::FORMER {
            take_former(&path, &path.with_file_name(format!("{program}.desktop")));
        }
    }

    fn take_former(path: &std::path::Path, former: &std::path::Path) {
        let Ok(text) = std::fs::read_to_string(former) else { return };
        if !path.exists() {
            if set(true).is_err() {
                return;
            }
            if !is_on(&text) {
                let off = std::fs::read_to_string(path).map(|t| t.replace("X-GNOME-Autostart-enabled=true", "X-GNOME-Autostart-enabled=false"));
                if off.and_then(|t| std::fs::write(path, t)).is_err() {
                    // Never turned on by the change of name.
                    let _ = std::fs::remove_file(path);
                    return;
                }
            }
        }
        let _ = std::fs::remove_file(former);
    }

    pub fn set(on: bool) -> Result<(), String> {
        let path = entry()?;
        if !on {
            return match std::fs::remove_file(&path) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
                _ => Ok(()),
            };
        }
        let icon = if crate::linux::is_player() { crate::brand::PROGRAM } else { "kaona-app" };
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
    pub fn take_new_name() {}
}

/// At each start of the installed Kaolu Player: what the session starts under a former name of the app is
/// taken to today's. Nothing for another identifier (Kaona Music, a test build) nor in the Microsoft
/// Store package, which has no entry of its own.
pub fn take_new_name(app: &tauri::AppHandle) {
    if app.config().identifier != "fr.lucasmoreau.kaonaplayer" || crate::packaging::is_msix_packaged() {
        return;
    }
    imp::take_new_name();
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

#[cfg(all(test, windows))]
mod windows_tests {
    use super::imp::{renamed, renamed_line};

    #[test]
    fn startup_entries_follow_the_new_name() {
        let new = r"C:\Users\x\AppData\Local\Kaolu Player\kaolu-player.exe";
        for old in [
            r#""C:\Users\x\AppData\Local\Kaona Player\kaona-player.exe" --veille-lg"#,
            r#""C:\Users\x\AppData\Local\Kao Player\kao-player.exe" --veille-lg"#,
        ] {
            assert_eq!(renamed_line(old, new, |_| false), Some(format!("\"{new}\" --veille-lg")));
            assert_eq!(renamed_line(old, new, |_| true), None, "the former copy is still installed");
        }
        assert_eq!(renamed_line(&format!("\"{new}\" --autostart"), new, |_| false), None, "today's already");
        assert_eq!(renamed_line(r#""C:\Users\x\autre\lecteur.exe" --autostart"#, new, |_| false), None, "not the app's");
        assert_eq!(renamed_line("", new, |_| false), None);
    }

    #[test]
    fn both_entries_of_each_former_name() {
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(
            renamed(),
            vec![
                pair("Kao Player", "Kaolu Player"),
                pair("Kao Player (veille de la TV)", "Kaolu Player (veille de la TV)"),
                pair("Kaona Player", "Kaolu Player"),
                pair("Kaona Player (veille de la TV)", "Kaolu Player (veille de la TV)"),
            ]
        );
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    #[test]
    fn an_entry_turned_off() {
        assert!(super::imp::is_on("[Desktop Entry]\nX-GNOME-Autostart-enabled=true\n"));
        assert!(!super::imp::is_on("[Desktop Entry]\nX-GNOME-Autostart-enabled=false\n"));
        assert!(!super::imp::is_on("[Desktop Entry]\nHidden=true\n"));
    }

    #[test]
    fn exec_quoting() {
        assert_eq!(super::imp::quoted("/usr/bin/kaona-app"), r#""/usr/bin/kaona-app""#);
        assert_eq!(super::imp::quoted(r"/home/a b/K$1\x.AppImage"), r#""/home/a b/K\\$1\\\\x.AppImage""#);
    }
}
