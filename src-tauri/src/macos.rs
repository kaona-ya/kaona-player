//! What makes Kaona a Mac app (macOS only): the menu bar's menus (Kaona,
//! Édition, Lecture, Fenêtre), the Dock icon's menu (play/pause, next,
//! previous, the song's radio, like, the mini-player, pinned playlists, recent plays), « Ouvrir à la connexion » (SMAppService, the list of System
//! Settings › Général › Ouverture) and whether this launch came from it.
//! Kaona's language in System Settings › Langue et région › Applications
//! (mac-locale.js keeps it in step with Réglages › Langue).
//! The main window's traffic lights are hidden: its buttons are the page's,
//! top right, as on Windows (window-controls.js).
//!
//! The menus' words come from the frontend in Kaona's language (tray.rs's
//! tray_set_labels hands them over, `set_labels`), French until then.
//!
//! Menu items share the tray's ids ("toggle", "next", "prev", "mini", "show",
//! "settings"): tray.rs's handler hears every menu event of the app and
//! sends them to the frontend as `tray:action`.

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};
use std::sync::Mutex;

use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2_foundation::{ns_string, NSArray, NSBundle, NSProcessInfo, NSString, NSUserDefaults};
use objc2::{sel, MainThreadMarker};
use objc2_app_kit::{NSApplication, NSWindow, NSWindowButton, NSWindowCollectionBehavior};
use objc2_foundation::NSAppleEventManager;
use objc2_service_management::{SMAppService, SMAppServiceStatus};
use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, Runtime};

/// Set once at launch: macOS opened Kaona at sign-in.
static AT_LOGIN: AtomicBool = AtomicBool::new(false);

/// The menus' words in Kaona's language (None: French).
static LABELS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
/// Whether music plays, for the Dock menu's first item.
static PLAYING: AtomicBool = AtomicBool::new(false);

fn label(id: &str, fallback: &str) -> String {
    LABELS
        .lock()
        .ok()
        .and_then(|l| l.as_ref().and_then(|l| l.get(id).cloned()))
        .unwrap_or_else(|| fallback.to_string())
}

/// The menu bar and the Dock menu in Kaona's language (Réglages › Langue).
pub fn set_labels<R: Runtime>(app: &AppHandle<R>, labels: &HashMap<String, String>) {
    if let Ok(mut l) = LABELS.lock() {
        *l = Some(labels.clone());
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(menu) = app_menu(&handle) {
            let _ = handle.set_menu(menu);
        }
        dock_rebuild();
    });
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    AT_LOGIN.store(opened_as_login_item(), Ordering::Relaxed);
    relogin_after_rename();
    app.set_menu(app_menu(app)?)?;
    dock_menu();
    if let Some(w) = app.get_window("main") {
        hide_buttons(w.ns_window());
    }
    Ok(())
}

/// Kaona's language as System Settings › Langue et région › Applications
/// sets it: the first of AppleLanguages in Kaona's own defaults, not the Mac's.
#[tauri::command]
pub fn mac_app_language() -> Option<String> {
    // The bundle's id; `tauri dev`'s bare binary goes by its process name.
    let id = NSBundle::mainBundle().bundleIdentifier().unwrap_or_else(|| NSProcessInfo::processInfo().processName());
    let domain = NSUserDefaults::standardUserDefaults().persistentDomainForName(&id)?;
    let list = domain.objectForKey(ns_string!("AppleLanguages"))?.downcast::<NSArray>().ok()?;
    let first = list.firstObject()?.downcast::<NSString>().ok()?;
    Some(first.to_string())
}

/// Writes it there (None: the Mac's own language); macOS reads it at launch.
#[tauri::command]
pub fn mac_set_app_language(lang: Option<String>) {
    let defaults = NSUserDefaults::standardUserDefaults();
    let key = ns_string!("AppleLanguages");
    match lang {
        Some(l) => {
            let list = NSArray::from_retained_slice(&[NSString::from_str(&l)]);
            let value: &AnyObject = &list;
            // SAFETY: an array of strings, a property list value.
            unsafe { defaults.setObject_forKey(Some(value), key) };
        }
        None => defaults.removeObjectForKey(key),
    }
}

/// Hides the main window's close, minimize and zoom buttons. Called again
/// when it is resized: leaving full screen lays the title bar out anew.
pub fn hide_traffic_lights<R: Runtime>(window: &tauri::Window<R>) {
    if window.label() == "main" {
        hide_buttons(window.ns_window());
    }
}

fn hide_buttons(ptr: tauri::Result<*mut c_void>) {
    let Ok(ptr) = ptr else { return };
    // SAFETY: tauri hands the window's live NSWindow; window events and
    // setup run on the main thread, as AppKit wants.
    let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
    for kind in [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton] {
        if let Some(b) = ns.standardWindowButton(kind) {
            b.setHidden(true);
        }
    }
}

fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let name = app.package_info().name.clone();
    let about = AboutMetadata {
        name: Some(name.clone()),
        version: Some(app.package_info().version.to_string()),
        copyright: Some("© Lucas Moreau (Kaonaya)".into()),
        ..Default::default()
    };
    let sep = || PredefinedMenuItem::separator(app);
    let kaona = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, Some(&label("about", &format!("À propos de {name}"))), Some(about))?,
            &sep()?,
            &MenuItem::with_id(app, "settings", label("settings", "Réglages…"), true, Some("Cmd+,"))?,
            &sep()?,
            &PredefinedMenuItem::services(app, Some(&label("services", "Services")))?,
            &sep()?,
            &PredefinedMenuItem::hide(app, Some(&label("hide", &format!("Masquer {name}"))))?,
            &PredefinedMenuItem::hide_others(app, Some(&label("hideOthers", "Masquer les autres")))?,
            &PredefinedMenuItem::show_all(app, Some(&label("showAll", "Tout afficher")))?,
            &sep()?,
            &PredefinedMenuItem::quit(app, Some(&label("quit", &format!("Quitter {name}"))))?,
        ],
    )?;
    // The page's text fields need these for ⌘C, ⌘V, ⌘A… to reach them.
    let edit = Submenu::with_items(
        app,
        label("edit", "Édition"),
        true,
        &[
            &PredefinedMenuItem::undo(app, Some(&label("undo", "Annuler")))?,
            &PredefinedMenuItem::redo(app, Some(&label("redo", "Rétablir")))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, Some(&label("cut", "Couper")))?,
            &PredefinedMenuItem::copy(app, Some(&label("copy", "Copier")))?,
            &PredefinedMenuItem::paste(app, Some(&label("paste", "Coller")))?,
            &PredefinedMenuItem::select_all(app, Some(&label("selectAll", "Tout sélectionner")))?,
        ],
    )?;
    // No shortcuts here: a menu's key would be taken from the page's text
    // fields (Space, ⌘←). The page handles them (shortcuts-help.js).
    let playback = Submenu::with_items(
        app,
        label("playback", "Lecture"),
        true,
        &[
            &MenuItem::with_id(app, "toggle", label("toggle", "Lecture / Pause"), true, None::<&str>)?,
            &MenuItem::with_id(app, "next", label("next", "Titre suivant"), true, None::<&str>)?,
            &MenuItem::with_id(app, "prev", label("prev", "Titre précédent"), true, None::<&str>)?,
            &sep()?,
            &MenuItem::with_id(app, "radio", label("radio", "Radio de ce titre"), true, None::<&str>)?,
            &MenuItem::with_id(app, "like", label("like", "J'aime ce titre"), true, None::<&str>)?,
            &sep()?,
            &MenuItem::with_id(app, "mini", label("mini", "Mini-lecteur"), true, None::<&str>)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        label("window", "Fenêtre"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(&label("minimize", "Placer dans le Dock")))?,
            &PredefinedMenuItem::maximize(app, Some(&label("zoom", "Réduire/agrandir")))?,
            &PredefinedMenuItem::fullscreen(app, Some(&label("fullscreen", "Plein écran")))?,
            &sep()?,
            &MenuItem::with_id(app, "show", &name, true, Some("Cmd+0"))?,
            &PredefinedMenuItem::close_window(app, Some(&label("closeWindow", "Fermer la fenêtre")))?,
            &sep()?,
            &PredefinedMenuItem::bring_all_to_front(app, Some(&label("front", "Tout ramener au premier plan")))?,
        ],
    )?;
    Menu::with_items(app, &[&kaona, &edit, &playback, &window])
}

// ----- The Dock icon's menu --------------------------------------------------
//
// Tauri has no Dock menu: the app delegate (tao's) is taught
// applicationDockMenu: at launch, and answers with a muda menu, whose clicks
// reach the app's menu handlers like any other item. As the Windows jump list
// (jumplist.rs): play/pause, next, previous, the song's radio, like, the
// mini-player, then the playlists pinned in the library and what was played
// lately (`play:kind|id`, as the jump list's entries).

static DOCK_MENU: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());

/// A place of the Dock menu: its action (`play:kind|id`) and its title.
#[derive(PartialEq)]
pub struct DockPlace {
    pub action: String,
    pub title: String,
}

/// The pinned playlists, the recent plays and their headings, from the frontend.
static DOCK_PLACES: Mutex<Option<(Vec<DockPlace>, Vec<DockPlace>, String, String)>> = Mutex::new(None);

thread_local! {
    /// The menu the Dock shows now and its « Lecture / Pause » item (main
    /// thread). A menu replaced is never freed: AppKit still reaches it
    /// after applicationDockMenu: (freeing it corrupted the heap, a crash
    /// while playing, 4 nov.), so play and pause only retitle the item and
    /// the menu is rebuilt only when its words or places change.
    static DOCK: std::cell::RefCell<Option<(muda::Menu, muda::MenuItem)>> = const { std::cell::RefCell::new(None) };
}

fn toggle_label() -> String {
    if PLAYING.load(Ordering::Relaxed) { label("dockPause", "Pause") } else { label("dockPlay", "Lecture") }
}

/// A title short enough for the Dock's menu.
fn short(title: &str) -> String {
    let t: String = title.chars().take(60).collect();
    if t.chars().count() < title.chars().count() { format!("{t}…") } else { t }
}

/// The Dock menu again, from the words, the music and the places of now (main thread).
fn dock_rebuild() {
    use muda::ContextMenu;
    let menu = muda::Menu::new();
    let item = |id: &str, text: String| muda::MenuItem::with_id(id, text, true, None);
    let toggle = item("toggle", toggle_label());
    let sep = muda::PredefinedMenuItem::separator;
    let mut ok = menu
        .append_items(&[
            &toggle,
            &item("next", label("next", "Titre suivant")),
            &item("prev", label("prev", "Titre précédent")),
            &sep(),
            &item("radio", label("radio", "Radio de ce titre")),
            &item("like", label("like", "J'aime ce titre")),
            &item("mini", label("mini", "Mini-lecteur")),
        ])
        .is_ok();
    if let Ok(places) = DOCK_PLACES.lock() {
        if let Some((pins, recent, pinned, lately)) = places.as_ref() {
            // Pinned first, then the room left for what was played lately, as on Windows.
            for (list, heading, n) in [(pins, pinned, 10usize), (recent, lately, 5)] {
                if list.is_empty() {
                    continue;
                }
                ok &= menu.append(&sep()).is_ok();
                ok &= menu.append(&muda::MenuItem::new(heading, false, None)).is_ok();
                for p in list.iter().take(n) {
                    ok &= menu.append(&item(&p.action, short(&p.title))).is_ok();
                }
            }
        }
    }
    if !ok {
        return;
    }
    DOCK_MENU.store(menu.ns_menu(), Ordering::Relaxed);
    DOCK.with(|d| {
        if let Some(old) = d.borrow_mut().replace((menu, toggle)) {
            std::mem::forget(old);
        }
    });
}

/// « Lecture » or « Pause » on the Dock menu's first item (main thread).
fn dock_retitle() {
    let done = DOCK.with(|d| d.borrow().as_ref().map(|(_, toggle)| toggle.set_text(toggle_label())).is_some());
    if !done {
        dock_rebuild();
    }
}

unsafe extern "C-unwind" fn application_dock_menu(_this: *mut AnyObject, _sel: Sel, _app: *mut AnyObject) -> *mut AnyObject {
    DOCK_MENU.load(Ordering::Relaxed) as *mut AnyObject
}

fn dock_menu() {
    let Some(mtm) = MainThreadMarker::new() else { return };
    dock_rebuild();

    let app = NSApplication::sharedApplication(mtm);
    let Some(delegate) = app.delegate() else { return };
    let object: &AnyObject = delegate.as_ref();
    let class: *const AnyClass = object.class();
    // SAFETY: a method the class does not have yet, with the signature
    // AppKit calls it with: (NSApplication *) -> NSMenu *.
    unsafe {
        let imp: Imp = std::mem::transmute(
            application_dock_menu as unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> *mut AnyObject,
        );
        objc2::ffi::class_addMethod(class as *mut AnyClass, sel!(applicationDockMenu:), imp, c"@@:@".as_ptr());
    }
}

/// The pinned playlists and the recent plays in the Dock menu (jumplist_set).
pub fn set_dock_places<R: Runtime>(app: &AppHandle<R>, pins: Vec<DockPlace>, recent: Vec<DockPlace>, pinned: String, lately: String) {
    let places = Some((pins, recent, pinned, lately));
    match DOCK_PLACES.lock() {
        Ok(p) if *p == places => return,
        Ok(mut p) => *p = places,
        Err(_) => {}
    }
    let _ = app.run_on_main_thread(dock_rebuild);
}

/// « Lecture » or « Pause » in the Dock menu, as the music goes.
#[tauri::command]
pub fn taskbar_set_playing<R: Runtime>(app: AppHandle<R>, playing: bool) {
    PLAYING.store(playing, Ordering::Relaxed);
    let _ = app.run_on_main_thread(dock_retitle);
}

/// The mini-player on every Space, full-screen apps' too: always on top
/// alone keeps it out of them. Asked by the page once the window is there.
#[tauri::command]
pub fn mac_mini_everywhere<R: Runtime>(app: AppHandle<R>) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(w) = handle.get_webview_window("mini") else { return };
        let Ok(ptr) = w.ns_window() else { return };
        // SAFETY: the window is alive (held by `w`) and this is the main thread.
        let ns: &NSWindow = unsafe { &*(ptr as *const NSWindow) };
        ns.setCollectionBehavior(ns.collectionBehavior() | NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary);
    });
}

/// Windows shows the song's progress under its taskbar button (taskbar.rs);
/// the Dock has nothing like it.
#[tauri::command]
pub fn taskbar_set_progress(_done: f64, _playing: bool) {}

// ----- The bundle's name -------------------------------------------------------

/// The app's file name, by its identifier. The updater swaps the contents of
/// the bundle in place, so a copy installed under a former name keeps it in
/// Finder, Spotlight and Launchpad.
fn bundle_name(id: &str) -> Option<&'static str> {
    match id {
        "fr.lucasmoreau.kaona.player" => Some("Kaona Music.app"),
        "fr.lucasmoreau.kaonaplayer" => Some("Kaolu Player.app"), // brand::PLAYER
        _ => None,
    }
}
/// Asks the copy started after a rename to sign up again for « Ouvrir à la
/// connexion », from its new place.
const RELOGIN_ARG: &str = "--kaona-relogin";

/// Run first thing, before Tauri: an installed copy under an older name is
/// renamed (bundle_name) and started again from there; true when this
/// process should then quit at once. Only a bundle with one of these ids, in an
/// Applications folder, when nothing already has the new name; any failure
/// leaves everything as it was.
pub fn take_new_name() -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    // …/Name.app/Contents/MacOS/<program>
    let Some(bundle) = exe.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) else { return false };
    let Some(dir) = bundle.parent() else { return false };
    let name = bundle.file_name().and_then(|n| n.to_str()).unwrap_or("");
    let Some(wanted) = NSBundle::mainBundle().bundleIdentifier().and_then(|id| bundle_name(&id.to_string())) else { return false };
    if !name.ends_with(".app") || name == wanted {
        return false;
    }
    if dir.file_name().and_then(|n| n.to_str()) != Some("Applications") {
        return false;
    }
    let target = dir.join(wanted);
    if target.exists() {
        return false;
    }
    let relogin = login_item_enabled().unwrap_or(false);
    if std::fs::rename(bundle, &target).is_err() {
        return false;
    }
    let mut open = std::process::Command::new("/usr/bin/open");
    open.arg("-n").arg(&target);
    if relogin {
        open.args(["--args", RELOGIN_ARG]);
    }
    if open.spawn().is_ok() {
        return true;
    }
    // Could not start the renamed copy: put the name back, carry on.
    let _ = std::fs::rename(&target, bundle);
    false
}

/// After the rename: « Ouvrir à la connexion » points at the new place.
fn relogin_after_rename() {
    if std::env::args().any(|a| a == RELOGIN_ARG) {
        let _ = set_login_item(false);
        let _ = set_login_item(true);
    }
}

// ----- « Ouvrir à la connexion » -----------------------------------------------

pub fn login_item_enabled() -> Result<bool, String> {
    let status = unsafe { SMAppService::mainAppService().status() };
    Ok(status == SMAppServiceStatus::Enabled)
}

pub fn set_login_item(on: bool) -> Result<(), String> {
    let service = unsafe { SMAppService::mainAppService() };
    let r = if on {
        unsafe { service.registerAndReturnError() }
    } else if unsafe { service.status() } == SMAppServiceStatus::NotRegistered {
        // Already gone: that is what was asked.
        Ok(())
    } else {
        unsafe { service.unregisterAndReturnError() }
    };
    r.map_err(|e| e.localizedDescription().to_string())
}

/// Whether macOS opened Kaona as a login item (the « open application »
/// Apple event says so; read while the launch is being handled).
fn opened_as_login_item() -> bool {
    const OPEN_APPLICATION: u32 = u32::from_be_bytes(*b"oapp");
    const PROP_DATA: u32 = u32::from_be_bytes(*b"prdt");
    const LAUNCHED_AS_LOGIN_ITEM: u32 = u32::from_be_bytes(*b"lgit");
    let Some(event) = NSAppleEventManager::sharedAppleEventManager().currentAppleEvent() else {
        return false;
    };
    if event.eventID() != OPEN_APPLICATION {
        return false;
    }
    event
        .paramDescriptorForKeyword(PROP_DATA)
        .is_some_and(|d| d.enumCodeValue() == LAUNCHED_AS_LOGIN_ITEM)
}

pub fn launched_at_login() -> bool {
    AT_LOGIN.load(Ordering::Relaxed)
}

// ----- The menu bar icon --------------------------------------------------------

/// Window hidden in the menu bar: no Dock icon, no ⌘Tab entry, like the
/// Windows notification area; shown again, a normal app.
pub fn set_in_dock<R: Runtime>(app: &AppHandle<R>, visible: bool) {
    let policy = if visible {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    };
    let _ = app.set_activation_policy(policy);
}
