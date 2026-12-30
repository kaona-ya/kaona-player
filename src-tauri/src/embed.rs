// A web page shown in the main window's content area, in a webview of its
// own: the MyDiscover page of the configured site (KAONA_EMBED_HOSTS), as it is on the site.
// It is a top-level page there, so its Spotify sign-in (accounts.spotify.com,
// then the site's own cookies) works and is remembered in Kaona's profile:
// signed in once, signed in at every start. A remote page has no access to
// Kaona (no IPC). The page asks for its place (embed_show / embed_bounds) and
// hides it when another screen shows (embed_hide). Desktop only.
//
// Kaona's one way into the page is its #fragment (embed_select, Digging in
// the side bar): an album, a playlist, the liked songs, the page's root or a
// Kaona playlist's list, and Kaona's playlists as tiles (`lists=`), built
// here from checked parts. The only other script run there is SOFT_SCROLL, a
// constant with nothing from Kaona in it: the page's scroll bar shows while it
// scrolls and hides after, as everywhere else in the app.
//
// The page's one way back: a click on a Kaona tile navigates to
// /mydiscover/kaona-open/liked or /mydiscover/kaona-open/p/<id>; that
// navigation is cancelled here and only the checked id goes to Kaona's own
// page (event `digging:open`), which opens it as a pick of Digging.

#[cfg(desktop)]
use tauri::{LogicalPosition, LogicalSize, Manager, Url, WebviewBuilder, WebviewUrl};

#[cfg(desktop)]
const LABEL: &str = "embed";
// Where it may go inside Kaona: the site, and Spotify's sign-in. Anything
// else (a link to open.spotify.com, an artist page) opens in the browser.
#[cfg(desktop)]
const THIRD_HOSTS: &[&str] = &["accounts.spotify.com", "challenge.spotify.com"];
// The site's own hosts, from the build's configuration: KAONA_EMBED_HOSTS, comma separated, the first one being the
// page's host. Left empty, no address is accepted: the page cannot be shown.
#[cfg(desktop)]
const SITE_HOSTS_RAW: Option<&str> = option_env!("KAONA_EMBED_HOSTS");

/// The page's scroll bar: see-through at rest, shown while something scrolls; no room kept for
/// it on a page that fits. Fixed text: no value of Kaona's, nothing
/// read from the page, nothing sent back.
#[cfg(desktop)]
const SOFT_SCROLL: &str = r#"(() => {
  const root = document.documentElement;
  if (!root || root.dataset.softScroll) return;
  root.dataset.softScroll = 'off';
  const css = document.createElement('style');
  css.textContent = `
    html[data-soft-scroll] { overflow-y: auto !important; }
    html[data-soft-scroll]::-webkit-scrollbar, html[data-soft-scroll] *::-webkit-scrollbar { width: 8px !important; height: 8px !important; }
    html[data-soft-scroll]::-webkit-scrollbar-track, html[data-soft-scroll] *::-webkit-scrollbar-track { background: transparent !important; }
    html[data-soft-scroll]::-webkit-scrollbar-thumb, html[data-soft-scroll] *::-webkit-scrollbar-thumb { background: transparent !important; border-radius: 8px !important; }
    html[data-soft-scroll='on']::-webkit-scrollbar-thumb, html[data-soft-scroll='on'] *::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, .28) !important; }
    html[data-soft-scroll]::-webkit-scrollbar-thumb:hover, html[data-soft-scroll] *::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, .42) !important; }`;
  document.head.append(css);
  let timer = 0;
  addEventListener('scroll', () => {
    root.dataset.softScroll = 'on';
    clearTimeout(timer);
    timer = setTimeout(() => { root.dataset.softScroll = 'off'; }, 900);
  }, { capture: true, passive: true });
})()"#;

#[cfg(desktop)]
fn site_hosts() -> Vec<&'static str> {
    hosts_of(SITE_HOSTS_RAW.unwrap_or(""))
}

#[cfg(desktop)]
fn hosts_of(raw: &'static str) -> Vec<&'static str> {
    raw.split(',').map(str::trim).filter(|h| !h.is_empty()).collect()
}
// Frames those pages load. On macOS a frame's address goes through the same
// check as the page's (Windows asks for the page only): refused, the sign-in's
// reCAPTCHA never answered (« captcha » error) and opened in the browser. Host
// and the start of the path: Google's reCAPTCHA, Spotify's player (Web
// Playback SDK) in MyDiscover.
#[cfg(desktop)]
const FRAMES: &[(&str, &str)] = &[("www.google.com", "/recaptcha/"), ("www.recaptcha.net", "/recaptcha/"), ("sdk.scdn.co", "/")];

/// Where the page may go, or what it may load in a frame, inside Kaona.
#[cfg(desktop)]
fn inside(u: &Url) -> bool {
    inside_with(u, &site_hosts())
}

#[cfg(desktop)]
fn inside_with(u: &Url, site: &[&str]) -> bool {
    if u.scheme() == "about" {
        return true;
    }
    let Some(host) = u.host_str() else { return false };
    u.scheme() == "https" && (site.contains(&host) || THIRD_HOSTS.contains(&host) || FRAMES.iter().any(|(h, path)| *h == host && u.path().starts_with(path)))
}

#[cfg(desktop)]
fn place(x: f64, y: f64, width: f64, height: f64) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    (LogicalPosition::new(x.max(0.0), y.max(0.0)), LogicalSize::new(width.max(1.0), height.max(1.0)))
}

/// Moves the page to its place.
#[cfg(desktop)]
fn lay(app: &tauri::AppHandle, view: &tauri::Webview, pos: LogicalPosition<f64>, size: LogicalSize<f64>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let _ = view;
        let window = app.get_window("main").ok_or("pas de fenêtre principale")?;
        overlay::lay(&window, pos, size)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        view.set_position(pos).map_err(|e| e.to_string())?;
        view.set_size(size).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        round_corners(view, size);
        Ok(())
    }
}

/// The page's corners, in CSS pixels: those of the sheet it is laid on (20), less the 6 px it is laid in.
#[cfg(windows)]
const CORNER: f64 = 14.0;

/// Windows: the page's own window cut to round corners, whatever the page paints. A page that cannot be cut stays
/// square: nothing to report.
#[cfg(windows)]
fn round_corners(view: &tauri::Webview, size: LogicalSize<f64>) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, DeleteObject, SetWindowRgn};
    let scale = view.window().scale_factor().unwrap_or(1.0);
    let (w, h, d) = corner_box(size.width, size.height, scale);
    let _ = view.with_webview(move |page| unsafe {
        let mut host = Default::default();
        if page.controller().ParentWindow(&mut host).is_err() || host.0.is_null() {
            return;
        }
        let region = CreateRoundRectRgn(0, 0, w + 1, h + 1, d, d);
        // The window owns the region once it is set.
        if !region.is_invalid() && SetWindowRgn(HWND(host.0), Some(region), true) == 0 {
            let _ = DeleteObject(region.into());
        }
    });
}

/// The width, the height and the corners' diameter in the screen's pixels.
#[cfg(windows)]
fn corner_box(width: f64, height: f64, scale: f64) -> (i32, i32, i32) {
    let px = |v: f64| (v * scale).round().max(0.0) as i32;
    (px(width), px(height), px(CORNER * 2.0))
}

/// Linux: Tauri packs a second webview in the window's vertical box, under
/// Kaona's page, and ignores its position. The window's layers (gtk_layers.rs:
/// a gtk::Overlay in the box's place, made once) hold Kaona's page and, over it,
/// the page of Digging, exactly at the place asked (place_embeds). In Kaona
/// Player, a film is drawn under both (video/linux_render.rs).
#[cfg(target_os = "linux")]
mod overlay {
    use tauri::{LogicalPosition, LogicalSize};

    pub fn lay(window: &tauri::Window, pos: LogicalPosition<f64>, size: LogicalSize<f64>) -> Result<(), String> {
        let win = window.clone();
        window
            .run_on_main_thread(move || {
                let Some(layers) = crate::gtk_layers::layers(&win) else { return };
                crate::gtk_layers::place_embeds(&layers, pos.x.round() as i32, pos.y.round() as i32, size.width.round() as i32, size.height.round() as i32);
            })
            .map_err(|e| e.to_string())
    }
}

/// Shows the page at that place (CSS pixels of the main window), made the
/// first time. Async: add_child waits for the main thread (a sync command
/// runs there, and would wait for itself). True when it was made by this
/// call: the page then took the address given, its #fragment included.
#[tauri::command]
pub async fn embed_show(app: tauri::AppHandle, url: String, x: f64, y: f64, width: f64, height: f64) -> Result<bool, String> {
    #[cfg(desktop)]
    {
        let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
        if !is_page_address(&parsed, &site_hosts()) {
            return Err("adresse refusée".into());
        }
        let (pos, size) = place(x, y, width, height);
        if let Some(view) = app.get_webview(LABEL) {
            lay(&app, &view, pos, size)?;
            view.show().map_err(|e| e.to_string())?;
            return Ok(false);
        }
        let window = app.get_window("main").ok_or("pas de fenêtre principale")?;
        let handle = app.clone();
        // See-through (Windows): the page paints its own background, or none
        // with the Pochette vivante (?living=1), which then shows behind it.
        let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(parsed)).background_color(tauri::webview::Color(0, 0, 0, 0)).on_navigation(move |u| {
            // A Kaona tile clicked: not a page to go to, the playlist to open in Kaona.
            if let Some(open) = kaona_open(u) {
                use tauri::Emitter;
                let (kind, id) = match &open {
                    KaonaOpen::Liked => ("kaona-liked", String::new()),
                    KaonaOpen::Playlist(id) => ("kaona", id.clone()),
                };
                let _ = handle.emit_to("main", "digging:open", serde_json::json!({ "kind": kind, "id": id }));
                return false;
            }
            let inside = inside(u);
            if !inside {
                use tauri_plugin_opener::OpenerExt;
                let _ = handle.opener().open_url(u.as_str(), None::<&str>);
            }
            inside
        }).on_page_load(|view, load| {
            if load.event() == tauri::webview::PageLoadEvent::Finished && on_mydiscover(load.url()) {
                let _ = view.eval(SOFT_SCROLL);
            }
        });
        let _view = window.add_child(builder, pos, size).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        round_corners(&_view, size);
        #[cfg(target_os = "linux")]
        overlay::lay(&window, pos, size)?;
        Ok(true)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, url, x, y, width, height);
        Ok(false)
    }
}

// A Kaona playlist's list (digging-kaona.js): base64url of its JSON, 1 000
// songs at most (~200 kB); more is refused.
const KAONA_MAX: usize = 512 * 1024;

/// base64url: letters, digits, `-` and `_`, 512 KiB at most.
fn data_ok(s: &str) -> bool {
    (1..=KAONA_MAX).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// The page's #fragment for a pick, from checked parts only (letters,
/// digits, `-`, `_`, `=` and `&`): `album=ID&n=N`, `playlist=ID&n=N`,
/// `liked&n=N`, `home&n=N`, `kaona=DATA&n=N`, and Kaona's playlists alone,
/// `lists=DATA&n=N`, or riding with a pick, `PICK&lists=DATA&n=N`. A
/// Spotify id is letters and digits (22 of them); Kaona's data is base64url
/// (letters, digits, `-`, `_`), so none of it can close the script's quote.
/// `n` changes at every send, so the same pick sent again still moves the page.
fn fragment(kind: &str, id: &str, lists: &str, n: u32) -> Result<String, String> {
    let id_ok = (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric());
    if !lists.is_empty() && !data_ok(lists) {
        return Err("sélection refusée".into());
    }
    let with = if lists.is_empty() { String::new() } else { format!("&lists={lists}") };
    match kind {
        "album" | "playlist" if id_ok => Ok(format!("{kind}={id}{with}&n={n}")),
        "kaona" if data_ok(id) => Ok(format!("kaona={id}{with}&n={n}")),
        "liked" | "home" if id.is_empty() => Ok(format!("{kind}{with}&n={n}")),
        "lists" if data_ok(id) && lists.is_empty() => Ok(format!("lists={id}&n={n}")),
        _ => Err("sélection refusée".into()),
    }
}

/// A Kaona tile clicked in the page (its navigation, cancelled).
#[cfg(desktop)]
#[derive(Debug, PartialEq)]
enum KaonaOpen {
    Liked,
    Playlist(String),
}

/// /mydiscover/kaona-open/liked, /mydiscover/kaona-open/p/<id> on the site
/// (a Kaona playlist's id: letters, digits, `_ . : -`, 128 at most).
#[cfg(desktop)]
fn kaona_open(u: &Url) -> Option<KaonaOpen> {
    kaona_open_with(u, &site_hosts())
}

#[cfg(desktop)]
fn kaona_open_with(u: &Url, site: &[&str]) -> Option<KaonaOpen> {
    if !on_site(u, site) {
        return None;
    }
    let rest = u.path().strip_prefix("/mydiscover/kaona-open/")?;
    if rest == "liked" {
        return Some(KaonaOpen::Liked);
    }
    let id = rest.strip_prefix("p/")?;
    let ok = (1..=128).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'));
    ok.then(|| KaonaOpen::Playlist(id.to_string()))
}

/// The site's MyDiscover itself (not its Spotify sign-in, nor another page).
#[cfg(desktop)]
fn on_mydiscover(u: &Url) -> bool {
    on_mydiscover_with(u, &site_hosts())
}

/// Over https, on one of the site's hosts: nothing when none is configured.
#[cfg(desktop)]
fn on_site(u: &Url, site: &[&str]) -> bool {
    u.scheme() == "https" && u.host_str().is_some_and(|h| site.contains(&h))
}

/// The address the page may be opened at: the site's first host, over https.
#[cfg(desktop)]
fn is_page_address(u: &Url, site: &[&str]) -> bool {
    u.scheme() == "https" && site.first().is_some_and(|first| u.host_str() == Some(*first))
}

#[cfg(desktop)]
fn on_mydiscover_with(u: &Url, site: &[&str]) -> bool {
    on_site(u, site)
        && (u.path() == "/mydiscover" || u.path().starts_with("/mydiscover/"))
}

/// A pick of Digging (Kaona's side bar) opened in the page: its #fragment
/// replaced (location.replace: no reload, no history entry, so the page's
/// Back cannot replay old picks). False when there is no page yet or it is
/// elsewhere (Spotify's sign-in): Kaona sends it again at its next render.
/// Sync: eval only hands the script to the webview, it does not wait.
#[tauri::command]
pub fn embed_select(app: tauri::AppHandle, kind: String, id: String, lists: Option<String>, n: u32) -> Result<bool, String> {
    let frag = fragment(&kind, &id, lists.as_deref().unwrap_or(""), n)?;
    #[cfg(desktop)]
    {
        let Some(view) = app.get_webview(LABEL) else { return Ok(false) };
        if !on_mydiscover(&view.url().map_err(|e| e.to_string())?) {
            return Ok(false);
        }
        view.eval(format!("location.replace('#{frag}')")).map_err(|e| e.to_string())?;
        Ok(true)
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, frag);
        Ok(false)
    }
}

/// Its new place (the window or the side bar resized).
#[tauri::command]
pub fn embed_bounds(app: tauri::AppHandle, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    #[cfg(desktop)]
    if let Some(view) = app.get_webview(LABEL) {
        let (pos, size) = place(x, y, width, height);
        lay(&app, &view, pos, size)?;
    }
    #[cfg(not(desktop))]
    let _ = (app, x, y, width, height);
    Ok(())
}

/// Hidden (another screen), kept: shown again at once, still signed in.
#[tauri::command]
pub fn embed_hide(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(desktop)]
    if let Some(view) = app.get_webview(LABEL) {
        view.hide().map_err(|e| e.to_string())?;
    }
    #[cfg(not(desktop))]
    let _ = app;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn the_corners_follow_the_screen_scale() {
        assert_eq!(corner_box(1000.0, 600.0, 1.0), (1000, 600, 28));
        assert_eq!(corner_box(1000.4, 600.0, 1.5), (1501, 900, 42));
    }

    // Test hosts: the real ones come from the build's KAONA_EMBED_HOSTS.
    #[cfg(desktop)]
    const SITE: &[&str] = &["example.com", "www.example.com"];

    #[cfg(desktop)]
    #[test]
    fn nothing_without_configuration() {
        let none: &[&str] = &[];
        let u = |s: &str| Url::parse(s).unwrap();
        assert!(!is_page_address(&u("https://example.com/mydiscover"), none));
        assert!(!on_mydiscover_with(&u("https://example.com/mydiscover"), none));
        assert_eq!(kaona_open_with(&u("https://example.com/mydiscover/kaona-open/liked"), none), None);
        assert!(!inside_with(&u("https://example.com/"), none));
        assert!(inside_with(&u("https://accounts.spotify.com/x"), none));
        assert!(is_page_address(&u("https://example.com/mydiscover"), SITE));
        assert!(!is_page_address(&u("https://www.example.com/mydiscover"), SITE));
        assert_eq!(hosts_of(" example.com, ,www.example.com "), SITE);
        assert!(hosts_of("").is_empty());
    }

    #[test]
    fn fragments() {
        let f = |kind: &str, id: &str, n: u32| fragment(kind, id, "", n);
        assert_eq!(f("album", "4aawyAB9vmqN3uQ7FjRGTy", 3).as_deref(), Ok("album=4aawyAB9vmqN3uQ7FjRGTy&n=3"));
        assert_eq!(f("playlist", "37i9dQZF1DXcBWIGoYBM5M", 0).as_deref(), Ok("playlist=37i9dQZF1DXcBWIGoYBM5M&n=0"));
        assert_eq!(f("liked", "", 7).as_deref(), Ok("liked&n=7"));
        assert_eq!(f("home", "", 1).as_deref(), Ok("home&n=1"));
        assert!(f("album", "", 1).is_err());
        assert!(f("album", "abc'); alert(1); ('", 1).is_err());
        assert!(f("album", &"a".repeat(65), 1).is_err());
        assert!(f("liked", "x", 1).is_err());
        assert!(f("artist", "abc", 1).is_err());
        assert_eq!(f("kaona", "eyJ2IjoxfQ-_x", 2).as_deref(), Ok("kaona=eyJ2IjoxfQ-_x&n=2"));
        assert!(f("kaona", "", 1).is_err());
        assert!(f("kaona", "abc'); alert(1); ('", 1).is_err());
        assert!(f("kaona", "ab=c", 1).is_err());
        assert!(f("kaona", "ab+/c", 1).is_err());
        assert!(f("kaona", &"a".repeat(KAONA_MAX), 1).is_ok());
        assert!(f("kaona", &"a".repeat(KAONA_MAX + 1), 1).is_err());
        // Kaona's playlists, alone or with a pick.
        assert_eq!(f("lists", "eyJ2IjoxfQ", 4).as_deref(), Ok("lists=eyJ2IjoxfQ&n=4"));
        assert_eq!(fragment("home", "", "eyJ2", 5).as_deref(), Ok("home&lists=eyJ2&n=5"));
        assert_eq!(fragment("kaona", "abc", "eyJ2", 6).as_deref(), Ok("kaona=abc&lists=eyJ2&n=6"));
        assert_eq!(fragment("album", "4aawyAB9vmqN3uQ7FjRGTy", "x_y-z", 1).as_deref(), Ok("album=4aawyAB9vmqN3uQ7FjRGTy&lists=x_y-z&n=1"));
        assert!(fragment("home", "", "a'); alert(1)", 1).is_err());
        assert!(fragment("lists", "abc", "def", 1).is_err());
        assert!(f("lists", "", 1).is_err());
        assert!(f("lists", "a&b", 1).is_err());
    }

    #[cfg(desktop)]
    #[test]
    fn tiles() {
        let open = |s: &str| kaona_open_with(&Url::parse(s).unwrap(), SITE);
        assert_eq!(open("https://example.com/mydiscover/kaona-open/liked"), Some(KaonaOpen::Liked));
        assert_eq!(open("https://example.com/mydiscover/kaona-open/p/sp_0vvXsWCC9xrXsKd4FyS8kM"), Some(KaonaOpen::Playlist("sp_0vvXsWCC9xrXsKd4FyS8kM".into())));
        assert_eq!(open("https://www.example.com/mydiscover/kaona-open/p/ytc_UC.x:y-z"), Some(KaonaOpen::Playlist("ytc_UC.x:y-z".into())));
        assert_eq!(open("https://example.com/mydiscover/kaona-open/p/a%27b"), None);
        assert_eq!(open("https://example.com/mydiscover/kaona-open/p/a/b"), None);
        assert_eq!(open("https://example.com/mydiscover/kaona-open/p/"), None);
        assert_eq!(open(&format!("https://example.com/mydiscover/kaona-open/p/{}", "a".repeat(129))), None);
        assert_eq!(open("https://example.com/mydiscover/kaona-open/likedX"), None);
        assert_eq!(open("https://example.com/mydiscover"), None);
        assert_eq!(open("http://example.com/mydiscover/kaona-open/liked"), None);
        assert_eq!(open("https://evil.example/mydiscover/kaona-open/liked"), None);
    }

    #[cfg(desktop)]
    #[test]
    fn page() {
        let ok = |s: &str| on_mydiscover_with(&Url::parse(s).unwrap(), SITE);
        assert!(ok("https://example.com/mydiscover?embed=kaona#album=x&n=1"));
        assert!(ok("https://www.example.com/mydiscover"));
        assert!(!ok("https://accounts.spotify.com/authorize"));
        assert!(!ok("http://example.com/mydiscover"));
        assert!(!ok("https://example.com/discover"));
        assert!(!ok("https://example.com/mydiscoverX"));
    }

    #[cfg(desktop)]
    #[test]
    fn allowed() {
        let ok = |s: &str| inside_with(&Url::parse(s).unwrap(), SITE);
        assert!(ok("https://accounts.spotify.com/en/login?continue=x"));
        assert!(ok("https://www.google.com/recaptcha/enterprise/anchor?ar=1&k=x"));
        assert!(ok("https://www.recaptcha.net/recaptcha/api2/bframe?k=x"));
        assert!(ok("https://sdk.scdn.co/embedded/index.html"));
        assert!(ok("about:blank"));
        assert!(!ok("https://www.google.com/search?q=x"));
        assert!(!ok("https://open.spotify.com/artist/x"));
        assert!(!ok("http://www.google.com/recaptcha/api2/anchor"));
    }
}
