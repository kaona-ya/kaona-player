//! « Musique | Vidéo » (Lucas, 12 nov., an essay on Windows): Kaona Music and
//! Kaona Video stay two apps and behave as the two modes of one. The contract
//! both follow is docs/PONT-MUSIQUE-VIDEO.md.
//!
//! - Going to Kaona Video: its link is opened with this window's place
//!   (`kaona-video://bascule?x=…&y=…&w=…&h=…&max=0|1`). Kaona Video shows
//!   itself there and says so; only then this window goes to the tray, the
//!   music going on, so the desktop never shows between the two.
//! - Coming back: `kaona://bascule?…`, the same asked of Kaona Music
//!   (open_url.rs hands it over here, the page never sees it).
//! - One sound at a time: whoever starts playing says so, the other pauses.
//!
//! The two apps talk by a registered window message, broadcast: nothing to
//! find, nothing started by it (a link would open a closed app). A dev build
//! has its own message, so an essay never pauses the installed apps.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, Url, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::Registry::{RegCloseKey, RegOpenKeyExW, HKEY, HKEY_CLASSES_ROOT, KEY_READ};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, RegisterWindowMessageW, HWND_BROADCAST};

/// Kaona Video's link, and where Windows keeps who answers it.
const OTHER_SCHEME: &str = "kaona-video";
const OTHER_COMMAND: PCWSTR = w!("kaona-video\\shell\\open\\command");

#[cfg(not(debug_assertions))]
const MESSAGE: PCWSTR = w!("Kaona.Pont");
#[cfg(debug_assertions)]
const MESSAGE: PCWSTR = w!("Kaona.Pont.dev");

/// Who speaks (the message's wParam): 1 Kaona Music, 2 Kaona Video.
const ME: usize = 1;
/// What is said (its lParam).
const PLAYING: isize = 1;
const SHOWN: isize = 2;

const SUBCLASS_ID: usize = 0x4B50;
/// Kaona Video closed takes a few seconds to open; past this, it did not.
const PATIENCE: Duration = Duration::from_secs(12);
/// Kaona Video has said it is shown: the time for it to paint.
const HAND_OVER: Duration = Duration::from_millis(150);

static APP: OnceLock<AppHandle> = OnceLock::new();
/// The switch still waiting for Kaona Video's answer: its number, 0 for none.
static WAITING: AtomicU64 = AtomicU64::new(0);
static NEXT: AtomicU64 = AtomicU64::new(1);

/// A dev build's essay without Kaona Video (KAONA_PONT_ESSAI set): the button
/// shows and waits for the answer all the same, but no link is opened. A
/// script stands for Kaona Video and speaks the dev message.
#[cfg(debug_assertions)]
fn essay() -> bool {
    std::env::var_os("KAONA_PONT_ESSAI").is_some()
}
#[cfg(not(debug_assertions))]
fn essay() -> bool {
    false
}

fn message() -> u32 {
    static ID: OnceLock<u32> = OnceLock::new();
    *ID.get_or_init(|| unsafe { RegisterWindowMessageW(MESSAGE) })
}

fn say(what: isize) {
    unsafe {
        let _ = PostMessageW(Some(HWND_BROADCAST), message(), WPARAM(ME), LPARAM(what));
    }
}

/// A window's place on the desktop, as the link carries it: what is seen of
/// it, in physical pixels. Ours has no border to see, but Windows keeps a few
/// invisible pixels around it, where it is resized (none at the top): what is
/// seen is its inside, not its outside.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    max: bool,
}

impl Place {
    fn of<R: Runtime>(w: &WebviewWindow<R>) -> Option<Place> {
        let (at, size) = (w.inner_position().ok()?, w.inner_size().ok()?);
        Some(Place { x: at.x, y: at.y, w: size.width, h: size.height, max: w.is_maximized().unwrap_or(false) })
    }

    fn query(&self) -> String {
        format!("x={}&y={}&w={}&h={}&max={}", self.x, self.y, self.w, self.h, u8::from(self.max))
    }

    /// None for a link without a whole, sensible place: the window then shows where it was.
    fn parse(link: &str) -> Option<Place> {
        let url = Url::parse(link).ok()?;
        let (mut x, mut y, mut w, mut h, mut max) = (None, None, None, None, false);
        for (key, value) in url.query_pairs() {
            match key.as_ref() {
                "x" => x = value.parse::<i32>().ok(),
                "y" => y = value.parse::<i32>().ok(),
                "w" => w = value.parse::<u32>().ok(),
                "h" => h = value.parse::<u32>().ok(),
                "max" => max = value == "1",
                _ => {}
            }
        }
        let place = Place { x: x?, y: y?, w: w?, h: h?, max };
        let sane = |n: u32| (200..=20_000).contains(&n);
        (sane(place.w) && sane(place.h) && place.x.abs() < 100_000 && place.y.abs() < 100_000).then_some(place)
    }

    /// Where the window is grabbed: the middle of its top.
    fn grip(&self) -> (i32, i32) {
        (self.x + self.w as i32 / 2, self.y + 16)
    }
}

fn holds(m: &Monitor, (x, y): (i32, i32)) -> bool {
    let (at, size) = (m.position(), m.size());
    x >= at.x && x < at.x + size.width as i32 && y >= at.y && y < at.y + size.height as i32
}

/// The invisible frame at the window's left and top: how far its inside
/// starts from its outside (the outside is what set_position moves).
fn frame<R: Runtime>(w: &WebviewWindow<R>) -> (i32, i32) {
    match (w.inner_position(), w.outer_position()) {
        (Ok(inside), Ok(outside)) => (inside.x - outside.x, inside.y - outside.y),
        _ => (0, 0),
    }
}

/// The window where Kaona Video was. A place off every screen (one unplugged
/// since) or a window in full screen: left as it is.
fn put<R: Runtime>(w: &WebviewWindow<R>, p: Place) {
    if w.is_fullscreen().unwrap_or(false) {
        return;
    }
    // Minimized, Windows parks it far away: its frame cannot be read there.
    if w.is_minimized().unwrap_or(false) {
        let _ = w.unminimize();
    }
    let grip = p.grip();
    let Some(screen) = w.available_monitors().unwrap_or_default().into_iter().find(|m| holds(m, grip)) else { return };
    let maximized = w.is_maximized().unwrap_or(false);
    if p.max {
        // Already maximized on that screen: nothing to move.
        let there = maximized && w.current_monitor().ok().flatten().is_some_and(|m| holds(&m, grip));
        if !there {
            let _ = w.unmaximize();
            let _ = w.set_position(PhysicalPosition::new(screen.position().x + 60, screen.position().y + 60));
            let _ = w.maximize();
        }
        return;
    }
    if maximized {
        let _ = w.unmaximize();
    }
    // Placed, sized, placed again: a window moved to a screen of another
    // scale is resized by Windows on its way (as window_places.rs), and its
    // frame changes with the scale.
    let place = |w: &WebviewWindow<R>| {
        let (left, top) = frame(w);
        let _ = w.set_position(PhysicalPosition::new(p.x - left, p.y - top));
    };
    place(w);
    let _ = w.set_size(PhysicalSize::new(p.w, p.h));
    place(w);
}

/// `kaona://bascule?…` among the links that opened Kaona or reached it: the
/// window comes where Kaona Video was, in front, and says so. True if there
/// was one.
pub fn incoming<R: Runtime>(app: &AppHandle<R>, links: &[String]) -> bool {
    let Some(link) = links.iter().find(|l| crate::open_url::is_switch(l)) else { return false };
    if let (Some(w), Some(place)) = (app.get_webview_window("main"), Place::parse(link)) {
        put(&w, place);
    }
    crate::tray::show_main(app);
    say(SHOWN);
    true
}

/// Kaona Video has shown itself where this window is: out of the way, into
/// the tray, as the close button does.
fn hand_over(app: &AppHandle) {
    if WAITING.swap(0, Ordering::SeqCst) == 0 {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(HAND_OVER);
        crate::tray::hide_main(&app);
        let _ = app.emit("app-switch", "done");
    });
}

unsafe extern "system" fn subclass(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
    if msg == message() && msg != 0 {
        // Its own words come back with the broadcast: not for itself.
        if wp.0 != ME {
            if let Some(app) = APP.get() {
                match lp.0 {
                    // Kaona Video plays a film: the music pauses (app.js, as the tray's actions).
                    PLAYING => {
                        let _ = app.emit("tray:action", "pause");
                    }
                    SHOWN => hand_over(app),
                    _ => {}
                }
            }
        }
        return LRESULT(0);
    }
    unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
}

/// On the main thread, at start (lib.rs setup), before the links are read.
pub fn setup(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let Some(window) = app.get_webview_window("main") else { return };
    let Ok(hwnd) = window.hwnd() else { return };
    message();
    unsafe {
        let _ = SetWindowSubclass(HWND(hwnd.0), Some(subclass), SUBCLASS_ID, 0);
    }
}

/// Whether Kaona Video answers its link on this computer (its installer
/// declares it): without it the button is not shown.
#[tauri::command]
pub fn app_switch_available() -> bool {
    if essay() {
        return true;
    }
    let mut key = HKEY::default();
    let found = unsafe { RegOpenKeyExW(HKEY_CLASSES_ROOT, OTHER_COMMAND, None, KEY_READ, &mut key) }.is_ok();
    if found {
        unsafe {
            let _ = RegCloseKey(key);
        }
    }
    found
}

/// To Kaona Video, where this window is. The page hears "done" once this
/// window has given way, "failed" if Kaona Video never showed (`app-switch`).
#[tauri::command]
pub fn app_switch_go(app: AppHandle) -> Result<(), String> {
    // Uninstalled since the button was drawn: Windows would ask which app opens the link.
    if !app_switch_available() {
        return Err("Kaona Video n'est pas installé".into());
    }
    let window = app.get_webview_window("main").ok_or("pas de fenêtre")?;
    let place = Place::of(&window).ok_or("place de la fenêtre illisible")?;
    let n = NEXT.fetch_add(1, Ordering::SeqCst);
    WAITING.store(n, Ordering::SeqCst);
    let link = format!("{OTHER_SCHEME}://bascule?{}", place.query());
    if essay() {
        eprintln!("[kaona] essai du pont : {link}");
    } else if let Err(e) = app.opener().open_url(link, None::<&str>) {
        WAITING.store(0, Ordering::SeqCst);
        return Err(e.to_string());
    }
    std::thread::spawn(move || {
        std::thread::sleep(PATIENCE);
        if WAITING.compare_exchange(n, 0, Ordering::SeqCst, Ordering::SeqCst).is_ok() {
            let _ = app.emit("app-switch", "failed");
        }
    });
    Ok(())
}

/// The music starts or resumes on this computer: Kaona Video pauses its film.
#[tauri::command]
pub fn app_switch_playing() {
    say(PLAYING);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_goes_through_its_link() {
        let place = Place { x: -1912, y: 40, w: 1280, h: 820, max: false };
        let link = format!("kaona://bascule?{}", place.query());
        assert_eq!(link, "kaona://bascule?x=-1912&y=40&w=1280&h=820&max=0");
        assert_eq!(Place::parse(&link), Some(place));
        let max = Place { max: true, ..place };
        assert_eq!(Place::parse(&format!("kaona-video://bascule?{}", max.query())), Some(max));
        // A browser's way of writing it, the parameters in another order, one more.
        assert_eq!(Place::parse("kaona://bascule/?h=820&w=1280&y=40&x=-1912&de=video"), Some(place));
        assert_eq!(place.grip(), (-1272, 56));
    }

    #[test]
    fn a_link_without_a_sensible_place_gives_none() {
        for link in [
            "kaona://bascule",
            "kaona://bascule?x=10&y=10&w=1280",
            "kaona://bascule?x=10&y=10&w=12&h=820",
            "kaona://bascule?x=10&y=10&w=1280&h=99999",
            "kaona://bascule?x=abc&y=10&w=1280&h=820",
            "kaona://bascule?x=10&y=900000&w=1280&h=820",
            "pas un lien",
        ] {
            assert_eq!(Place::parse(link), None, "{link}");
        }
    }
}
