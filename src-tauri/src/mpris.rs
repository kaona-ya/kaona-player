//! Linux: Kaona's own entry in the desktop's media controls (MPRIS).
//!
//! WebKitGTK publishes one for any page that plays, but with an empty
//! `DesktopEntry` and `CanRaise` false, written in its code: GNOME then shows
//! a generic icon and a click on it does nothing. So the main window's web
//! process starts without the session bus (`build_main_window`: WebKit finds
//! no bus and publishes nothing, the sound plays as before), and Kaona
//! publishes this one: its icon (`Kaona.desktop`), the window brought back by
//! a click, and the same buttons. The frontend sends what plays
//! (`mpris_update`); the buttons come back as `media:action`, like the
//! tray's and the media keys' (shortcuts.rs).

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use gtk::gio;
use gtk::glib::{self, variant::ObjectPath, ToVariant, Variant};
use serde::Deserialize;
use tauri::{AppHandle, Emitter};

const NAME: &str = "org.mpris.MediaPlayer2.kaona";
/// Kaolu Player's own (linux.rs, is_player): with Kaona Music open beside it, each has its entry.
const PLAYER_NAME: &str = "org.mpris.MediaPlayer2.kaonaplayer";
const PATH: &str = "/org/mpris/MediaPlayer2";
const ROOT: &str = "org.mpris.MediaPlayer2";
const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
/// The .deb's desktop file (src-tauri/linux/kaona.desktop, installed as Kaona.desktop).
const DESKTOP_ENTRY: &str = "Kaona";
/// Kaolu Player's (src-tauri/linux/kaolu-player.desktop, installed as « Kaolu Player.desktop »).
const PLAYER_DESKTOP_ENTRY: &str = crate::brand::PLAYER;

fn bus_name() -> &'static str {
    if crate::linux::is_player() { PLAYER_NAME } else { NAME }
}

pub(crate) fn desktop_entry() -> &'static str {
    if crate::linux::is_player() { PLAYER_DESKTOP_ENTRY } else { DESKTOP_ENTRY }
}
const BUS_VAR: &str = "DBUS_SESSION_BUS_ADDRESS";
/// No bus there: WebKit's web process cannot publish its own entry.
const NO_BUS: &str = "unix:path=/nonexistent/kaona-without-webkit-mpris";

const XML: &str = r#"<node>
<interface name="org.mpris.MediaPlayer2">
  <method name="Raise"/><method name="Quit"/>
  <property name="CanQuit" type="b" access="read"/>
  <property name="CanRaise" type="b" access="read"/>
  <property name="HasTrackList" type="b" access="read"/>
  <property name="Identity" type="s" access="read"/>
  <property name="DesktopEntry" type="s" access="read"/>
  <property name="SupportedUriSchemes" type="as" access="read"/>
  <property name="SupportedMimeTypes" type="as" access="read"/>
</interface>
<interface name="org.mpris.MediaPlayer2.Player">
  <method name="Next"/><method name="Previous"/><method name="Pause"/>
  <method name="PlayPause"/><method name="Stop"/><method name="Play"/>
  <method name="Seek"><arg direction="in" type="x" name="Offset"/></method>
  <method name="SetPosition"><arg direction="in" type="o" name="TrackId"/><arg direction="in" type="x" name="Position"/></method>
  <method name="OpenUri"><arg direction="in" type="s" name="Uri"/></method>
  <signal name="Seeked"><arg name="Position" type="x"/></signal>
  <property name="PlaybackStatus" type="s" access="read"/>
  <property name="Rate" type="d" access="readwrite"/>
  <property name="Metadata" type="a{sv}" access="read"/>
  <property name="Volume" type="d" access="readwrite"/>
  <property name="Position" type="x" access="read"/>
  <property name="MinimumRate" type="d" access="read"/>
  <property name="MaximumRate" type="d" access="read"/>
  <property name="CanGoNext" type="b" access="read"/>
  <property name="CanGoPrevious" type="b" access="read"/>
  <property name="CanPlay" type="b" access="read"/>
  <property name="CanPause" type="b" access="read"/>
  <property name="CanSeek" type="b" access="read"/>
  <property name="CanControl" type="b" access="read"/>
</interface>
</node>"#;

/// What plays, as the frontend sends it (host-tauri.js, `setNowPlaying`).
#[derive(Deserialize, Clone, Default, PartialEq)]
#[serde(default)]
pub struct Now {
    id: String,
    title: String,
    artist: String,
    album: String,
    cover: String,
    playing: bool,
    /// Seconds.
    position: f64,
    duration: f64,
    /// The position jumped (a seek): the desktop is told.
    seeked: bool,
}

struct State {
    now: Now,
    at: Instant,
    /// Changes with the song: MPRIS's track id.
    track: u64,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
static BUS: OnceLock<gio::DBusConnection> = OnceLock::new();
static APP: OnceLock<AppHandle> = OnceLock::new();

fn bus() -> Option<&'static gio::DBusConnection> {
    if BUS.get().is_none() {
        match gio::bus_get_sync(gio::BusType::Session, None::<&gio::Cancellable>) {
            Ok(c) => {
                let _ = BUS.set(c);
            }
            Err(e) => eprintln!("[mpris] pas de bus de session : {e}"),
        }
    }
    BUS.get()
}

/// The main window, created here rather than by Tauri (its config has
/// `create: false` on Linux, `take_main_window`) so that its web process is
/// started without the session bus. Tauri's own D-Bus users are connected
/// already (the single-instance plugin, at its init) and GLib's shared
/// connection is opened first; the variable is put back right after, with
/// nothing else in between (other threads run already: keep it that short).
/// Until then, `show_main` and the others find no "main" window and do
/// nothing; window_places places it when it appears (`on_window_ready`).
/// Windows made later (the mini-player, Digging) start their web process
/// with the real bus: if one of them ever plays sound, WebKit publishes its
/// own entry beside this one, and it needs the same treatment.
pub fn build_main_window(app: &AppHandle, config: &tauri::utils::config::WindowConfig) -> tauri::Result<()> {
    let _ = APP.set(app.clone());
    let _ = bus();
    let before = std::env::var_os(BUS_VAR);
    std::env::set_var(BUS_VAR, NO_BUS);
    let built = tauri::WebviewWindowBuilder::from_config(app, config).and_then(|b| b.build());
    match before {
        Some(v) => std::env::set_var(BUS_VAR, v),
        None => std::env::remove_var(BUS_VAR),
    }
    built.map(|_| ())
}

/// The main window's config, left for `build_main_window`.
pub fn take_main_window(context: &mut tauri::Context) -> Option<tauri::utils::config::WindowConfig> {
    let w = context.config_mut().app.windows.iter_mut().find(|w| w.label == "main" && w.create)?;
    w.create = false;
    Some(w.clone())
}

fn position_us(s: &State) -> i64 {
    let mut p = s.now.position;
    if s.now.playing {
        p += s.at.elapsed().as_secs_f64();
    }
    if s.now.duration > 0.0 {
        p = p.min(s.now.duration);
    }
    (p.max(0.0) * 1e6) as i64
}

fn track_path(s: &State) -> ObjectPath {
    ObjectPath::try_from(format!("/fr/lucasmoreau/kaona/track/{}", s.track)).expect("valid path")
}

fn metadata(s: Option<&State>) -> Variant {
    let mut m: HashMap<&str, Variant> = HashMap::new();
    let Some(s) = s else {
        m.insert("mpris:trackid", ObjectPath::try_from("/org/mpris/MediaPlayer2/TrackList/NoTrack").expect("valid path").to_variant());
        return m.to_variant();
    };
    m.insert("mpris:trackid", track_path(s).to_variant());
    m.insert("xesam:title", s.now.title.to_variant());
    if !s.now.artist.is_empty() {
        m.insert("xesam:artist", vec![s.now.artist.clone()].to_variant());
    }
    if !s.now.album.is_empty() {
        m.insert("xesam:album", s.now.album.to_variant());
    }
    if s.now.duration > 0.0 {
        m.insert("mpris:length", ((s.now.duration * 1e6) as i64).to_variant());
    }
    // GNOME reads http(s) and file covers. Any client of the session bus reads this one: a local cover is given
    // as its file, never the local server's address and token; a cover with a server's keys (Subsonic's u, t, s)
    // is left out (local_http.rs).
    if let Some(art) = crate::local_http::art_url(&s.now.cover, crate::local_media::base().as_deref()) {
        m.insert("mpris:artUrl", art.to_variant());
    }
    m.to_variant()
}

fn status(s: Option<&State>) -> &'static str {
    match s {
        Some(s) if s.now.playing => "Playing",
        Some(_) => "Paused",
        None => "Stopped",
    }
}

fn property(interface: &str, name: &str) -> Variant {
    let state = STATE.lock().unwrap_or_else(|e| e.into_inner());
    let s = state.as_ref();
    match (interface, name) {
        (ROOT, "CanQuit") | (ROOT, "HasTrackList") => false.to_variant(),
        (ROOT, "CanRaise") => true.to_variant(),
        (ROOT, "Identity") => crate::linux::app_name().to_variant(),
        (ROOT, "DesktopEntry") => desktop_entry().to_variant(),
        (ROOT, _) => Vec::<String>::new().to_variant(),
        (_, "PlaybackStatus") => status(s).to_variant(),
        (_, "Metadata") => metadata(s),
        (_, "Position") => s.map_or(0, position_us).to_variant(),
        (_, "Rate") | (_, "Volume") | (_, "MinimumRate") | (_, "MaximumRate") => 1.0f64.to_variant(),
        (_, "CanSeek") => s.map_or(false, |s| s.now.duration > 0.0).to_variant(),
        (_, "CanGoNext") | (_, "CanGoPrevious") | (_, "CanPlay") | (_, "CanPause") => s.is_some().to_variant(),
        _ => true.to_variant(), // CanControl
    }
}

fn act(action: String) {
    if let Some(app) = APP.get() {
        let _ = app.emit("media:action", action);
    }
}

fn method(name: &str, params: &Variant) {
    match name {
        "Raise" => {
            if let Some(app) = APP.get() {
                crate::tray::show_main(app);
            }
        }
        "PlayPause" => act("toggle".into()),
        "Play" => act("play".into()),
        "Pause" => act("pause".into()),
        "Stop" => act("stop".into()),
        "Next" => act("next".into()),
        "Previous" => act("prev".into()),
        "Seek" => {
            let offset = params.child_value(0).get::<i64>().unwrap_or(0);
            let at = {
                let state = STATE.lock().unwrap_or_else(|e| e.into_inner());
                state.as_ref().map_or(0, position_us)
            };
            act(format!("seek:{}", (at + offset).max(0) as f64 / 1e6));
        }
        "SetPosition" => {
            let track = params.child_value(0).get::<ObjectPath>();
            let to = params.child_value(1).get::<i64>().unwrap_or(-1);
            let current = STATE.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(track_path);
            // A position for another song than the one playing is ignored, as MPRIS asks.
            if to >= 0 && track.is_some() && track.as_ref().map(|t| t.as_str()) == current.as_ref().map(|t| t.as_str()) {
                act(format!("seek:{}", to as f64 / 1e6));
            }
        }
        _ => {} // Quit, OpenUri
    }
}

/// On GTK's main thread: the objects and the name, once (the first song).
fn publish() {
    let Some(conn) = bus() else { return };
    let node = match gio::DBusNodeInfo::for_xml(XML) {
        Ok(n) => n,
        Err(e) => return eprintln!("[mpris] {e}"),
    };
    for iface in [ROOT, PLAYER] {
        let Some(info) = node.lookup_interface(iface) else { continue };
        let r = conn.register_object(
            PATH,
            &info,
            |_, _, _, _, name, params, invocation| {
                method(name, &params);
                invocation.return_value(None);
            },
            |_, _, _, interface, name| property(interface, name),
            |_, _, _, _, _, _| true, // Rate, Volume: Kaona's own
        );
        if let Err(e) = r {
            eprintln!("[mpris] {iface} : {e}");
        }
    }
    let id = gio::bus_own_name_on_connection(conn, bus_name(), gio::BusNameOwnerFlags::NONE, |_, _| {}, |_, _| {});
    std::mem::forget(id); // owned while Kaona runs
}

fn changed(props: Vec<(&str, Variant)>) {
    let Some(conn) = BUS.get() else { return };
    let dict: HashMap<&str, Variant> = props.into_iter().collect();
    let body = (PLAYER, dict, Vec::<String>::new()).to_variant();
    let _ = conn.emit_signal(None, PATH, "org.freedesktop.DBus.Properties", "PropertiesChanged", Some(&body));
}

#[tauri::command]
pub fn mpris_update(app: AppHandle, json: String) {
    let _ = APP.set(app);
    let Ok(now) = serde_json::from_str::<Now>(&json) else { return };
    if now.title.is_empty() {
        return;
    }
    let (first, props, seeked) = {
        let mut state = STATE.lock().unwrap_or_else(|e| e.into_inner());
        let first = state.is_none();
        let old = state.take();
        let same_song = old.as_ref().map_or(false, |o| o.now.id == now.id);
        let track = match &old {
            Some(o) if same_song => o.track,
            Some(o) => o.track + 1,
            None => 1,
        };
        let meta_changed = old.as_ref().map_or(true, |o| {
            !same_song || o.now.title != now.title || o.now.artist != now.artist || o.now.album != now.album || o.now.cover != now.cover || o.now.duration != now.duration
        });
        let status_changed = old.as_ref().map_or(true, |o| o.now.playing != now.playing);
        let seeked = now.seeked && same_song;
        *state = Some(State { now, at: Instant::now(), track });
        let s = state.as_ref();
        let mut props = Vec::new();
        if meta_changed {
            props.push(("Metadata", metadata(s)));
            props.push(("CanSeek", s.map_or(false, |s| s.now.duration > 0.0).to_variant()));
        }
        if status_changed {
            props.push(("PlaybackStatus", status(s).to_variant()));
        }
        (first, props, seeked.then(|| s.map_or(0, position_us)))
    };
    if first {
        glib::MainContext::default().invoke(publish);
        return;
    }
    if !props.is_empty() {
        changed(props);
    }
    if let (Some(at), Some(conn)) = (seeked, BUS.get()) {
        let _ = conn.emit_signal(None, PATH, PLAYER, "Seeked", Some(&(at,).to_variant()));
    }
}
