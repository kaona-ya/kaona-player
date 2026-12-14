//! The taskbar button's right-click menu (Windows jump list), as the Mac's
//! Dock menu: « Lecture / pause », « Suivant », « Précédent », « Mini-lecteur »,
//! the playlists pinned in the library and what was played lately (as
//! Android's « Récents » widget), in the interface's language. Each entry starts Kaona again
//! with `--kaona=<action>`; the copy already open gets it through the
//! single-instance plugin (lib.rs, `action_of`) and hands it to the frontend
//! as a tray action, so nothing new opens.

use serde::Deserialize;

#[derive(Deserialize)]
pub struct Pin {
    /// What the frontend plays (ios-bridge.js playItem): "playlist", "server-playlist",
    /// "album", "track".
    kind: String,
    id: String,
    title: String,
}

/// The menu's words, from the frontend (French until it sends them). The
/// Mac's Dock menu takes only the headings (its tasks have the menu bar's words).
#[derive(Deserialize, Default)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Labels {
    pinned: Option<String>,
    recent: Option<String>,
    toggle: Option<String>,
    next: Option<String>,
    prev: Option<String>,
    mini: Option<String>,
}

#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
fn word(v: &Option<String>, fallback: &str) -> String {
    v.as_deref().filter(|s| !s.is_empty()).unwrap_or(fallback).to_string()
}

/// The action an argument line carries (`--kaona=toggle`, `--kaona=play:playlist|p123`).
/// Used by the single-instance plugin, which only release builds have.
#[cfg_attr(debug_assertions, allow(dead_code))]
pub fn action_of(argv: &[String]) -> Option<String> {
    argv.iter()
        .find_map(|a| a.strip_prefix("--kaona="))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[cfg(windows)]
mod imp {
    use super::{word, Labels, Pin};
    use windows::core::{Interface, HSTRING};
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink,
    };

    fn link(exe: &HSTRING, action: &str, title: &str) -> windows::core::Result<IShellLinkW> {
        unsafe {
            let l: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            l.SetPath(exe)?;
            l.SetArguments(&HSTRING::from(format!("--kaona={action}")))?;
            l.SetIconLocation(exe, 0)?;
            // A jump list entry shows its title property, not a description.
            let store: IPropertyStore = l.cast()?;
            store.SetValue(&PKEY_Title, &PROPVARIANT::from(title))?;
            store.Commit()?;
            Ok(l)
        }
    }

    fn collection(items: Vec<IShellLinkW>) -> windows::core::Result<IObjectArray> {
        unsafe {
            let c: IObjectCollection = CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
            for it in items {
                c.AddObject(&it)?;
            }
            c.cast()
        }
    }

    pub fn build(pins: &[Pin], recent: &[Pin], labels: &Labels) -> windows::core::Result<()> {
        let exe = HSTRING::from(std::env::current_exe().map_err(|_| windows::core::Error::empty())?.as_os_str());
        unsafe {
            let list: ICustomDestinationList = CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
            let mut slots = 0u32;
            let _removed: IObjectArray = list.BeginList(&mut slots)?;
            let mut room = (slots as usize).saturating_sub(4).max(1);
            let links = |list: &[Pin], n: usize| {
                list.iter()
                    .take(n)
                    .map(|p| link(&exe, &format!("play:{}|{}", p.kind, p.id), &p.title))
                    .collect::<windows::core::Result<Vec<_>>>()
            };
            if !pins.is_empty() {
                let items = links(pins, room)?;
                room -= items.len();
                list.AppendCategory(&HSTRING::from(word(&labels.pinned, "Épinglées")), &collection(items)?)?;
            }
            // What was played lately: the room left, five at most.
            if !recent.is_empty() && room > 0 {
                let items = links(recent, room.min(5))?;
                list.AppendCategory(&HSTRING::from(word(&labels.recent, "Récents")), &collection(items)?)?;
            }
            let tasks = vec![
                link(&exe, "toggle", &word(&labels.toggle, "Lecture / pause"))?,
                link(&exe, "next", &word(&labels.next, "Suivant"))?,
                link(&exe, "prev", &word(&labels.prev, "Précédent"))?,
                link(&exe, "mini", &word(&labels.mini, "Mini-lecteur"))?,
            ];
            list.AddUserTasks(&collection(tasks)?)?;
            list.CommitList()
        }
    }

    /// COM on a thread of its own: the command's thread may not have it.
    pub fn set(pins: Vec<Pin>, recent: Vec<Pin>, labels: Labels) -> Result<(), String> {
        std::thread::spawn(move || unsafe {
            let inited = CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_ok();
            let r = build(&pins, &recent, &labels).map_err(|e| e.message());
            if inited {
                CoUninitialize();
            }
            r
        })
        .join()
        .map_err(|_| "jump list".to_string())?
    }
}

/// The menu again, with the pinned playlists and the recent plays of now
/// (the frontend calls it at start and when they change). Elsewhere than
/// Windows: nothing.
#[tauri::command]
pub fn jumplist_set<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    pins: Vec<Pin>,
    recent: Option<Vec<Pin>>,
    labels: Option<Labels>,
) -> Result<(), String> {
    let _ = &app;
    #[cfg(windows)]
    return imp::set(pins, recent.unwrap_or_default(), labels.unwrap_or_default());
    // The Mac: the same places in the Dock icon's menu (macos.rs).
    #[cfg(target_os = "macos")]
    {
        let labels = labels.unwrap_or_default();
        let places = |list: Vec<Pin>| {
            list.into_iter()
                .map(|p| crate::macos::DockPlace { action: format!("play:{}|{}", p.kind, p.id), title: p.title })
                .collect()
        };
        crate::macos::set_dock_places(
            &app,
            places(pins),
            places(recent.unwrap_or_default()),
            word(&labels.pinned, "Épinglées"),
            word(&labels.recent, "Récents"),
        );
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (pins, recent, labels);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::action_of;

    #[test]
    fn reads_the_action() {
        let argv = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(action_of(&argv(&["kaona-app.exe", "--kaona=next"])), Some("next".into()));
        assert_eq!(action_of(&argv(&["kaona-app.exe", "--kaona=play:server-playlist|sub:x:y"])), Some("play:server-playlist|sub:x:y".into()));
        assert_eq!(action_of(&argv(&["kaona-app.exe"])), None);
        assert_eq!(action_of(&argv(&["kaona-app.exe", "--kaona="])), None);
    }
}
