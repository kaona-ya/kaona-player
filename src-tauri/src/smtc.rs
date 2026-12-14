//! Windows' media controls (the volume flyout, the lock screen, a headset's
//! buttons) while the native engine plays (engine/, bit-perfect). The page
//! then plays nothing itself, so WebView2's own Media Session never shows
//! Kaona: the window gets its SystemMediaTransportControls here instead, fed
//! the same way as Linux's MPRIS (`mpris_update`, host-tauri.js
//! `setNowPlaying`). The buttons come back as `media:action`, like the tray's.
//! A song without a title (the page out of bit-perfect) hides the controls.

use std::cell::RefCell;
use std::sync::OnceLock;

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager};
use windows::core::{factory, HSTRING};
use windows::Foundation::{TimeSpan, TypedEventHandler, Uri};
use windows::Media::{
    MediaPlaybackStatus, MediaPlaybackType, SystemMediaTransportControls, SystemMediaTransportControlsButton,
    SystemMediaTransportControlsButtonPressedEventArgs, SystemMediaTransportControlsTimelineProperties,
};
use windows::Storage::Streams::RandomAccessStreamReference;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::WinRT::ISystemMediaTransportControlsInterop;

/// What plays, as the frontend sends it (the same fields as mpris.rs).
#[derive(Deserialize, Clone, Default, PartialEq)]
#[serde(default)]
struct Now {
    id: String,
    title: String,
    artist: String,
    album: String,
    cover: String,
    playing: bool,
    /// Seconds.
    position: f64,
    duration: f64,
    seeked: bool,
}

struct Controls {
    smtc: SystemMediaTransportControls,
    /// The song shown: its text and picture are set again only when it changes.
    shown: String,
}

static APP: OnceLock<AppHandle> = OnceLock::new();

thread_local! {
    // The main thread's, where the window lives.
    static CONTROLS: RefCell<Option<Controls>> = const { RefCell::new(None) };
}

/// The button's action, as the tray and the taskbar send them.
fn action(button: SystemMediaTransportControlsButton) -> Option<&'static str> {
    match button {
        SystemMediaTransportControlsButton::Play => Some("play"),
        SystemMediaTransportControlsButton::Pause => Some("pause"),
        SystemMediaTransportControlsButton::Next => Some("next"),
        SystemMediaTransportControlsButton::Previous => Some("prev"),
        SystemMediaTransportControlsButton::Stop => Some("stop"),
        _ => None,
    }
}

/// 100-nanosecond units.
fn span(seconds: f64) -> TimeSpan {
    TimeSpan { Duration: (seconds.max(0.0) * 10_000_000.0) as i64 }
}

fn open(app: &AppHandle) -> windows::core::Result<SystemMediaTransportControls> {
    let window = app.get_webview_window("main").ok_or_else(windows::core::Error::empty)?;
    let hwnd = window.hwnd().map_err(|_| windows::core::Error::empty())?;
    let interop = factory::<SystemMediaTransportControls, ISystemMediaTransportControlsInterop>()?;
    let smtc: SystemMediaTransportControls = unsafe { interop.GetForWindow(HWND(hwnd.0)) }?;
    smtc.SetIsPlayEnabled(true)?;
    smtc.SetIsPauseEnabled(true)?;
    smtc.SetIsNextEnabled(true)?;
    smtc.SetIsPreviousEnabled(true)?;
    smtc.SetIsStopEnabled(true)?;
    smtc.ButtonPressed(&TypedEventHandler::<SystemMediaTransportControls, SystemMediaTransportControlsButtonPressedEventArgs>::new(
        |_, args| {
            if let (Some(args), Some(app)) = (args.as_ref(), APP.get()) {
                if let Some(a) = action(args.Button()?) {
                    let _ = app.emit("media:action", a);
                }
            }
            Ok(())
        },
    ))?;
    Ok(smtc)
}

fn show(c: &mut Controls, now: &Now) -> windows::core::Result<()> {
    let smtc = &c.smtc;
    if now.title.is_empty() {
        smtc.SetIsEnabled(false)?;
        c.shown.clear();
        return Ok(());
    }
    smtc.SetIsEnabled(true)?;
    let key = format!("{}\u{1}{}\u{1}{}\u{1}{}\u{1}{}", now.id, now.title, now.artist, now.album, now.cover);
    if key != c.shown {
        let up = smtc.DisplayUpdater()?;
        up.ClearAll()?;
        up.SetType(MediaPlaybackType::Music)?;
        let music = up.MusicProperties()?;
        music.SetTitle(&HSTRING::from(now.title.as_str()))?;
        music.SetArtist(&HSTRING::from(now.artist.as_str()))?;
        music.SetAlbumTitle(&HSTRING::from(now.album.as_str()))?;
        // Windows fetches the picture itself: only an address it can reach.
        if now.cover.starts_with("http://") || now.cover.starts_with("https://") {
            if let Ok(uri) = Uri::CreateUri(&HSTRING::from(now.cover.as_str())) {
                if let Ok(pic) = RandomAccessStreamReference::CreateFromUri(&uri) {
                    let _ = up.SetThumbnail(&pic);
                }
            }
        }
        up.Update()?;
        c.shown = key;
    }
    smtc.SetPlaybackStatus(if now.playing { MediaPlaybackStatus::Playing } else { MediaPlaybackStatus::Paused })?;
    if now.duration > 0.0 {
        let tl = SystemMediaTransportControlsTimelineProperties::new()?;
        tl.SetStartTime(span(0.0))?;
        tl.SetMinSeekTime(span(0.0))?;
        tl.SetEndTime(span(now.duration))?;
        tl.SetMaxSeekTime(span(now.duration))?;
        tl.SetPosition(span(now.position.min(now.duration)))?;
        smtc.UpdateTimelineProperties(&tl)?;
    }
    Ok(())
}

/// The song, its state and position (host-tauri.js `setNowPlaying`); the
/// name is MPRIS's so that one command serves both systems.
#[tauri::command]
pub fn mpris_update(app: AppHandle, json: String) {
    let Ok(now) = serde_json::from_str::<Now>(&json) else { return };
    let _ = APP.set(app.clone());
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        CONTROLS.with(|cell| {
            let mut slot = cell.borrow_mut();
            if slot.is_none() {
                if now.title.is_empty() {
                    return;
                }
                match open(&handle) {
                    Ok(smtc) => *slot = Some(Controls { smtc, shown: String::new() }),
                    Err(e) => {
                        eprintln!("[smtc] {e}");
                        return;
                    }
                }
            }
            if let Some(c) = slot.as_mut() {
                if let Err(e) = show(c, &now) {
                    eprintln!("[smtc] {e}");
                }
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buttons_and_time() {
        assert_eq!(action(SystemMediaTransportControlsButton::Next), Some("next"));
        assert_eq!(action(SystemMediaTransportControlsButton::Previous), Some("prev"));
        assert_eq!(action(SystemMediaTransportControlsButton::Record), None);
        assert_eq!(span(1.5).Duration, 15_000_000);
        assert_eq!(span(-3.0).Duration, 0);
    }
}
