//! What the frontend asks about the build it runs in.

use serde::Serialize;

#[derive(Serialize)]
pub struct PlatformInfo {
    /// The iOS/Android build: no folder dialog, no watcher, no save dialog.
    pub mobile: bool,
    pub os: &'static str,
    /// On a Mac, « MacBook » (it has a battery) or « Mac »: what the app
    /// calls this device (« ce MacBook »). None elsewhere.
    pub device: Option<&'static str>,
    /// The iPhone simulator of a Mac: not a device of Lucas's own.
    pub simulator: bool,
    /// Linux: the local server's address for files and the relay
    /// (local_media.rs), since GStreamer cannot read asset:. None elsewhere.
    pub media_base: Option<String>,
    /// Windows: the local relay of a live radio heard by the equalizer
    /// (live_relay.rs): the custom scheme's relay holds an answer whole, and
    /// a radio never ends. None elsewhere (Linux's media_base relays as it comes).
    pub live_base: Option<String>,
    /// Linux: PipeWire can send Kaona's sound to an output of its choice
    /// (linux_output.rs). False elsewhere.
    pub linux_outputs: bool,
    /// Windows and macOS: Kaona's own audio engine (engine/), bit-perfect
    /// through WASAPI or CoreAudio, can play the player's sources. False elsewhere.
    pub native_engine: bool,
    /// « msix » in the Microsoft Store package, « direct » elsewhere (packaging.rs): the Store
    /// installs the updates there.
    pub distribution: &'static str,
}

#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    PlatformInfo {
        mobile: cfg!(mobile),
        os: std::env::consts::OS,
        device: mac_kind(),
        simulator: cfg!(any(target_abi = "sim", all(target_os = "ios", target_arch = "x86_64"))),
        media_base: media_base(),
        live_base: live_base(),
        linux_outputs: linux_outputs(),
        native_engine: cfg!(any(windows, target_os = "macos")),
        distribution: crate::packaging::distribution_channel(),
    }
}

#[cfg(target_os = "linux")]
fn media_base() -> Option<String> {
    crate::local_media::base()
}

#[cfg(not(target_os = "linux"))]
fn media_base() -> Option<String> {
    None
}

// The iPhone too: its native
// engine reads the relay's stream as any radio's (no Origin, so no CORS check).
#[cfg(any(windows, target_os = "ios"))]
fn live_base() -> Option<String> {
    crate::live_relay::base()
}

#[cfg(not(any(windows, target_os = "ios")))]
fn live_base() -> Option<String> {
    None
}

#[cfg(target_os = "linux")]
fn linux_outputs() -> bool {
    crate::linux_output::available()
}

#[cfg(not(target_os = "linux"))]
fn linux_outputs() -> bool {
    false
}

#[cfg(target_os = "macos")]
fn mac_kind() -> Option<&'static str> {
    use std::sync::OnceLock;
    static KIND: OnceLock<&'static str> = OnceLock::new();
    Some(KIND.get_or_init(|| {
        // Apple Silicon model ids (« Mac15,7 ») no longer say « MacBook »:
        // a laptop is the Mac with a battery.
        let battery = std::process::Command::new("/usr/sbin/ioreg")
            .args(["-rc", "AppleSmartBattery"])
            .output()
            .map(|o| !o.stdout.is_empty())
            .unwrap_or(false);
        if battery {
            "MacBook"
        } else {
            "Mac"
        }
    }))
}

#[cfg(not(target_os = "macos"))]
fn mac_kind() -> Option<&'static str> {
    None
}
