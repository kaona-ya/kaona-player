//! The Mac's « À l'écoute » (Control Center, the lock screen) and media keys
//! while the bit-perfect engine plays. WebKit publishes the page's Media
//! Session only for an <audio> that plays, and the engine plays outside the
//! page: without this, F8 and Control Center would not know Kaona.
//!
//! The page sends the song (`now_playing_update`, the same words as
//! mpris_update) only while the engine plays it, and an empty title when it
//! stops doing so: the commands are then let go, and WebKit has the job
//! again (never both at once). The keys and Control Center's buttons come
//! back as `media:action`, as Linux's MPRIS ones.
//!
//! The cover (http(s), file: or the asset: of a local folder) is fetched
//! once per song off the main thread, then put in when it comes.

use std::cell::RefCell;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::AllocAnyThread;
use objc2::runtime::AnyObject;
use objc2_app_kit::NSImage;
use objc2_core_foundation::CGSize;
use objc2_foundation::{NSData, NSDictionary, NSNumber, NSString};
use objc2_media_player::{
    MPChangePlaybackPositionCommandEvent, MPMediaItemArtwork, MPMediaItemPropertyAlbumTitle, MPMediaItemPropertyArtist, MPMediaItemPropertyArtwork,
    MPMediaItemPropertyPlaybackDuration,
    MPMediaItemPropertyTitle, MPNowPlayingInfoCenter, MPNowPlayingInfoPropertyElapsedPlaybackTime, MPNowPlayingInfoPropertyPlaybackRate,
    MPNowPlayingPlaybackState, MPRemoteCommand, MPRemoteCommandCenter, MPRemoteCommandEvent, MPRemoteCommandHandlerStatus,
};
use serde::Deserialize;
use tauri::{AppHandle, Emitter};

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct NowPlaying {
    title: String,
    artist: String,
    album: String,
    cover: String,
    playing: bool,
    position: f64,
    duration: f64,
}

thread_local! {
    /// The commands answered, with their targets (main thread only).
    static TARGETS: RefCell<Vec<(Retained<MPRemoteCommand>, Retained<AnyObject>)>> = const { RefCell::new(Vec::new()) };
    /// The last song shown, put again once its cover comes.
    static NOW: RefCell<Option<NowPlaying>> = const { RefCell::new(None) };
    /// The cover's address and its artwork, or None while it is fetched.
    static ART: RefCell<Option<(String, Option<Retained<MPMediaItemArtwork>>)>> = const { RefCell::new(None) };
}

/// Bigger than any cover; a page, not a picture, past it.
const MAX_COVER: usize = 16 << 20;

/// `{ title, artist, album, playing, position, duration }`; an empty title
/// lets « À l'écoute » go.
#[tauri::command]
pub fn now_playing_update(app: AppHandle, json: String) {
    let np: NowPlaying = serde_json::from_str(&json).unwrap_or_default();
    let handle = app.clone();
    // MediaPlayer wants the main thread.
    let _ = app.run_on_main_thread(move || unsafe { apply(&handle, &np) });
}

unsafe fn apply(app: &AppHandle, np: &NowPlaying) {
    let center = MPNowPlayingInfoCenter::defaultCenter();
    if np.title.is_empty() {
        center.setNowPlayingInfo(None);
        center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
        let_go();
        NOW.with(|n| *n.borrow_mut() = None);
        return;
    }
    answer(app);
    NOW.with(|n| *n.borrow_mut() = Some(np.clone()));
    let artwork = artwork_for(app, &np.cover);
    let text = |s: &str| -> Retained<AnyObject> { Retained::cast_unchecked(NSString::from_str(s)) };
    let number = |n: f64| -> Retained<AnyObject> { Retained::cast_unchecked(NSNumber::numberWithDouble(n)) };
    let mut keys: Vec<&NSString> = vec![MPMediaItemPropertyTitle, MPNowPlayingInfoPropertyElapsedPlaybackTime, MPNowPlayingInfoPropertyPlaybackRate];
    let mut values = vec![text(&np.title), number(np.position.max(0.0)), number(if np.playing { 1.0 } else { 0.0 })];
    if !np.artist.is_empty() {
        keys.push(MPMediaItemPropertyArtist);
        values.push(text(&np.artist));
    }
    if !np.album.is_empty() {
        keys.push(MPMediaItemPropertyAlbumTitle);
        values.push(text(&np.album));
    }
    if np.duration > 0.0 {
        keys.push(MPMediaItemPropertyPlaybackDuration);
        values.push(number(np.duration));
    }
    if let Some(art) = artwork {
        keys.push(MPMediaItemPropertyArtwork);
        values.push(Retained::cast_unchecked(art));
    }
    let info = NSDictionary::from_retained_objects(&keys, &values);
    center.setNowPlayingInfo(Some(&info));
    center.setPlaybackState(if np.playing { MPNowPlayingPlaybackState::Playing } else { MPNowPlayingPlaybackState::Paused });
}

/// The cover's artwork if it is here; else fetched, and the song put again
/// when it comes (still the same song).
unsafe fn artwork_for(app: &AppHandle, cover: &str) -> Option<Retained<MPMediaItemArtwork>> {
    if cover.is_empty() {
        return None;
    }
    let known = ART.with(|a| a.borrow().as_ref().filter(|(url, _)| url == cover).map(|(_, art)| art.clone()));
    if let Some(art) = known {
        return art;
    }
    ART.with(|a| *a.borrow_mut() = Some((cover.to_string(), None)));
    let (app, url) = (app.clone(), cover.to_string());
    tauri::async_runtime::spawn(async move {
        let Some(bytes) = fetch(&url).await else { return };
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || unsafe { arrived(&handle, &url, &bytes) });
    });
    None
}

unsafe fn arrived(app: &AppHandle, url: &str, bytes: &[u8]) {
    let still = ART.with(|a| a.borrow().as_ref().is_some_and(|(u, _)| u == url));
    if !still {
        return;
    }
    let Some(image) = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(bytes)) else { return };
    // The handler hands the same picture at any size: macOS scales it.
    let held = image.clone();
    let block = RcBlock::new(move |_: CGSize| NonNull::from(&*held));
    let art = MPMediaItemArtwork::initWithBoundsSize_requestHandler(MPMediaItemArtwork::alloc(), CGSize::new(600.0, 600.0), &block);
    ART.with(|a| *a.borrow_mut() = Some((url.to_string(), Some(art))));
    let now = NOW.with(|n| n.borrow().clone());
    if let Some(np) = now.filter(|np| np.cover == url) {
        apply(app, &np);
    }
}

/// The cover's bytes: on the network, or a local file (file:, or the asset:
/// a local folder's cover is shown with).
async fn fetch(url: &str) -> Option<Vec<u8>> {
    if url.starts_with("http://") || url.starts_with("https://") {
        let resp = crate::proxy::client().get(url).send().await.ok()?.error_for_status().ok()?;
        let bytes = resp.bytes().await.ok()?;
        return (bytes.len() <= MAX_COVER).then(|| bytes.to_vec());
    }
    let path = local_path(url)?;
    let meta = std::fs::metadata(&path).ok()?;
    if meta.len() as usize > MAX_COVER {
        return None;
    }
    std::fs::read(path).ok()
}

fn local_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://").or_else(|| url.strip_prefix("asset://localhost/"))?;
    let path = unescape(rest)?;
    path.starts_with('/').then_some(path)
}

/// %XX back to bytes, as an URL's path carries them.
fn unescape(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Kaona answers the media keys and Control Center's buttons.
unsafe fn answer(app: &AppHandle) {
    TARGETS.with(|targets| {
        let mut targets = targets.borrow_mut();
        if !targets.is_empty() {
            return;
        }
        let cc = MPRemoteCommandCenter::sharedCommandCenter();
        let simple = [
            (cc.playCommand(), "play"),
            (cc.pauseCommand(), "pause"),
            (cc.togglePlayPauseCommand(), "toggle"),
            (cc.nextTrackCommand(), "next"),
            (cc.previousTrackCommand(), "prev"),
        ];
        for (command, action) in simple {
            let app = app.clone();
            let block = RcBlock::new(move |_: NonNull<MPRemoteCommandEvent>| {
                let _ = app.emit("media:action", action);
                MPRemoteCommandHandlerStatus::Success
            });
            command.setEnabled(true);
            let target = command.addTargetWithHandler(&block);
            targets.push((command, target));
        }
        // Control Center's progress bar, dragged.
        let app = app.clone();
        let block = RcBlock::new(move |event: NonNull<MPRemoteCommandEvent>| {
            let event = event.cast::<MPChangePlaybackPositionCommandEvent>();
            let _ = app.emit("media:action", format!("seek:{}", event.as_ref().positionTime()));
            MPRemoteCommandHandlerStatus::Success
        });
        let command: Retained<MPRemoteCommand> = Retained::into_super(cc.changePlaybackPositionCommand());
        command.setEnabled(true);
        let target = command.addTargetWithHandler(&block);
        targets.push((command, target));
    });
}

/// The commands back to WebKit's Media Session.
unsafe fn let_go() {
    TARGETS.with(|targets| {
        for (command, target) in targets.borrow_mut().drain(..) {
            command.removeTarget(Some(&target));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn covers_on_disk() {
        assert_eq!(local_path("asset://localhost/%2FUsers%2Fme%2FMusic%2FAlbum%20%C3%A9%2Fcover.jpg").as_deref(), Some("/Users/me/Music/Album é/cover.jpg"));
        assert_eq!(local_path("file:///Users/me/cover.png").as_deref(), Some("/Users/me/cover.png"));
        assert_eq!(local_path("asset://localhost/relative.jpg"), None);
        assert_eq!(local_path("blob:abc"), None);
        assert_eq!(unescape("%zz"), None);
    }
}
