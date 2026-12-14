//! Global shortcuts (desktop only): the keyboard's media keys, and
//! Ctrl+Alt+P / Left / Right from any application. Each set is registered
//! or released from the frontend's settings; a press emits `media:action`
//! with "toggle", "prev", "next" or "stop" to the main window.

use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Emitter, Runtime};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

fn media_keys() -> [(Shortcut, &'static str); 4] {
    [
        (Shortcut::new(None, Code::MediaPlayPause), "toggle"),
        (Shortcut::new(None, Code::MediaTrackPrevious), "prev"),
        (Shortcut::new(None, Code::MediaTrackNext), "next"),
        (Shortcut::new(None, Code::MediaStop), "stop"),
    ]
}

fn chords() -> [(Shortcut, &'static str); 3] {
    let m = Some(Modifiers::CONTROL | Modifiers::ALT);
    [
        (Shortcut::new(m, Code::KeyP), "toggle"),
        (Shortcut::new(m, Code::ArrowLeft), "prev"),
        (Shortcut::new(m, Code::ArrowRight), "next"),
    ]
}

fn action_of(shortcut: &Shortcut) -> Option<&'static str> {
    media_keys()
        .iter()
        .chain(chords().iter())
        .find(|(s, _)| s == shortcut)
        .map(|(_, a)| *a)
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            if let Some(action) = action_of(shortcut) {
                let _ = app.emit("media:action", action);
            }
        })
        .build()
}

/// Registers or releases a set; returns the shortcuts another application
/// already holds, so the settings can say which ones do not work.
fn apply<R: Runtime>(
    app: &AppHandle<R>,
    set: &[(Shortcut, &'static str)],
    enabled: bool,
) -> Result<Vec<String>, String> {
    let gs = app.global_shortcut();
    let mut taken = Vec::new();
    for (s, _) in set {
        if enabled {
            if !gs.is_registered(*s) && gs.register(*s).is_err() {
                taken.push(s.to_string());
            }
        } else if gs.is_registered(*s) {
            gs.unregister(*s).map_err(|e| e.to_string())?;
        }
    }
    Ok(taken)
}

/// The keyboard's media keys (play/pause, previous, next, stop). A Mac sends
/// them to the app playing, through Now Playing: nothing to register there.
#[tauri::command]
pub fn set_media_keys<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<Vec<String>, String> {
    if cfg!(target_os = "macos") {
        return Ok(Vec::new());
    }
    let taken = apply(&app, &media_keys(), enabled)?;
    // Linux: a media key the desktop holds (GNOME's media keys, KDE's) is
    // sent by it to the player through MPRIS, which Kaona publishes itself
    // (mpris.rs): it works, so it is not « taken » (only Ctrl+Alt ones can be).
    if cfg!(target_os = "linux") {
        return Ok(Vec::new());
    }
    Ok(taken)
}

/// Ctrl+Alt+P, Ctrl+Alt+Left, Ctrl+Alt+Right, from anywhere.
#[tauri::command]
pub fn set_global_shortcuts<R: Runtime>(
    app: AppHandle<R>,
    enabled: bool,
) -> Result<Vec<String>, String> {
    #[cfg(target_os = "linux")]
    if gnome::wayland() {
        return gnome::apply(enabled);
    }
    apply(&app, &chords(), enabled)
}

/// GNOME under Wayland: no application hears the keys pressed in another
/// (the plugin's X11 grab only works while an X11 window has the focus),
/// and GNOME 46 has no portal for global shortcuts yet. GNOME's own custom
/// shortcuts (Paramètres › Clavier › Raccourcis personnalisés) run a
/// command: `kaona-app --kaona=toggle`, which the Kaona already open gets
/// through the single-instance plugin (lib.rs), as the dock's menu does.
/// Kaona writes its three there at each start (app.js applies the desktop
/// settings then), so a moved AppImage is followed, and takes them out when
/// turned off; the user's own shortcuts in that list are left as they are.
#[cfg(target_os = "linux")]
mod gnome {
    use std::process::Command;

    const LIST: &str = "org.gnome.settings-daemon.plugins.media-keys";
    const ONE: &str = "org.gnome.settings-daemon.plugins.media-keys.custom-keybinding";
    const DIR: &str = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/";
    /// Folder, accelerator, action, name in GNOME's list; in chords()' order.
    const MUSIC_KEYS: [(&str, &str, &str, &str); 3] = [
        ("kaona-toggle", "<Control><Alt>p", "toggle", "Kaona Music : lecture / pause"),
        ("kaona-prev", "<Control><Alt>Left", "prev", "Kaona Music : titre précédent"),
        ("kaona-next", "<Control><Alt>Right", "next", "Kaona Music : titre suivant"),
    ];
    /// Kaona Player's, in folders of its own: Kaona Music's are never taken over (linux.rs, is_player).
    const PLAYER_KEYS: [(&str, &str, &str, &str); 3] = [
        ("kaonaplayer-toggle", "<Control><Alt>p", "toggle", "Kaona Player : lecture / pause"),
        ("kaonaplayer-prev", "<Control><Alt>Left", "prev", "Kaona Player : titre précédent"),
        ("kaonaplayer-next", "<Control><Alt>Right", "next", "Kaona Player : titre suivant"),
    ];
    fn keys() -> [(&'static str, &'static str, &'static str, &'static str); 3] {
        if crate::linux::is_player() { PLAYER_KEYS } else { MUSIC_KEYS }
    }
    /// Where GNOME keeps its own shortcuts: one of them on the same keys wins.
    const SYSTEM: [&str; 5] = [
        "org.gnome.desktop.wm.keybindings",
        "org.gnome.shell.keybindings",
        "org.gnome.mutter.keybindings",
        "org.gnome.mutter.wayland.keybindings",
        "org.gnome.settings-daemon.plugins.media-keys",
    ];

    fn gsettings(args: &[&str]) -> Result<String, String> {
        let out = Command::new("gsettings").args(args).output().map_err(|e| format!("gsettings : {e}"))?;
        if !out.status.success() {
            return Err(format!("gsettings : {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    }

    pub fn wayland() -> bool {
        std::env::var("XDG_SESSION_TYPE").is_ok_and(|t| t == "wayland")
            && std::env::var("XDG_CURRENT_DESKTOP").is_ok_and(|d| d.split(':').any(|x| x.eq_ignore_ascii_case("gnome")))
            && gsettings(&["writable", LIST, "custom-keybindings"]).is_ok_and(|w| w == "true")
    }

    /// `['/a/', '/b/']` or `@as []`: the paths, in order.
    pub(super) fn paths(list: &str) -> Vec<String> {
        list.split('\'').skip(1).step_by(2).map(str::to_string).collect()
    }

    /// A GVariant string, as gsettings reads values.
    pub(super) fn text(s: &str) -> String {
        format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
    }

    /// One word for the shell GNOME runs the command with.
    pub(super) fn shell(s: &str) -> String {
        format!("'{}'", s.replace('\'', r"'\''"))
    }

    /// `<Primary><Alt>Left` and `<Control><Alt>left` are the same keys.
    pub(super) fn norm(accel: &str) -> String {
        accel.to_lowercase().replace("<primary>", "<control>").replace("<ctrl>", "<control>")
    }

    fn mine(folder: &str) -> String {
        format!("{DIR}{folder}/")
    }

    pub fn apply(enabled: bool) -> Result<Vec<String>, String> {
        let before = paths(&gsettings(&["get", LIST, "custom-keybindings"])?);
        let ours: Vec<String> = keys().iter().map(|(f, ..)| mine(f)).collect();
        let mut after: Vec<String> = before.iter().filter(|p| !ours.contains(p)).cloned().collect();
        if enabled {
            let program = shell(&crate::startup::program()?);
            for (folder, accel, action, name) in keys() {
                let schema = format!("{ONE}:{}", mine(folder));
                gsettings(&["set", &schema, "name", &text(name)])?;
                gsettings(&["set", &schema, "command", &text(&format!("{program} --kaona={action}"))])?;
                gsettings(&["set", &schema, "binding", &text(accel)])?;
            }
            after.extend(ours);
        } else {
            for (folder, ..) in keys() {
                let _ = gsettings(&["reset-recursively", &format!("{ONE}:{}", mine(folder))]);
            }
        }
        if after != before {
            let list = format!("[{}]", after.iter().map(|p| format!("'{p}'")).collect::<Vec<_>>().join(", "));
            gsettings(&["set", LIST, "custom-keybindings", &list])?;
        }
        Ok(if enabled { taken() } else { Vec::new() })
    }

    /// The chords one of GNOME's own shortcuts already holds (Ctrl+Alt+←
    /// and → change workspace by default), named as the plugin names them.
    fn taken() -> Vec<String> {
        let system = norm(&SYSTEM.iter().filter_map(|s| gsettings(&["list-recursively", s]).ok()).collect::<Vec<_>>().join("\n"));
        keys().iter()
            .zip(super::chords())
            .filter(|((_, accel, ..), _)| system.contains(&format!("'{}'", norm(accel))))
            .map(|(_, (shortcut, _))| shortcut.to_string())
            .collect()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn gsettings_values() {
            assert_eq!(paths("['/a/b/', '/c/']"), vec!["/a/b/", "/c/"]);
            assert!(paths("@as []").is_empty());
            assert_eq!(text(r#"'/x' --kaona="t""#), r#""'/x' --kaona=\"t\"""#);
            assert_eq!(shell("/home/l'a/Kaona.AppImage"), r"'/home/l'\''a/Kaona.AppImage'");
            assert_eq!(norm("<Primary><Alt>Left"), norm("<Control><Alt>left"));
        }
    }
}
