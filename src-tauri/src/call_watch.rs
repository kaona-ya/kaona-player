//! « Pause pendant un appel » (Lucas, 13 Nov.: « si je reçois un appel, ça doit se mettre en pause, et la
//! lecture reprend après l'appel »). On Windows a call is a calling app holding the microphone: Windows
//! records each app that uses it under HKCU\…\CapabilityAccessManager\ConsentStore\microphone (packaged
//! apps) and its NonPackaged key (the others), with LastUsedTimeStart and LastUsedTimeStop, a stop of 0
//! after a start meaning « now » — the list the taskbar's microphone icon reads. Only the apps that call
//! count (CALLERS: Discord, Teams, Zoom, WhatsApp, Phone Link for the phone's own calls, a browser for
//! Meet…), never Kaona's own apps (Kaolu Voice dictating) nor a music program opening its input (FL
//! Studio). Read every 2 s; a change emits `call:state` ({ active, app }) to the page (call-pause.js),
//! which pauses and resumes. Nothing is written.
//!
//! On the Mac (Kaolu Player Mac, 14 Nov.) the same, by CoreAudio's process objects (macOS 14.2+): each
//! process that has the microphone running (kAudioProcessPropertyIsRunningInput) and its bundle id. The
//! iPhone's calls answered on the Mac and FaceTime's go through avconferenced, the others through their
//! app (Zoom, Teams, Discord, WhatsApp…).
//!
//! On Linux, PipeWire lists the streams that capture sound (`pw-dump`, run as linux_output.rs runs it):
//! one running is an app using the microphone now (pw_users), counted with LINUX_CALLERS too (the
//! browsers as PipeWire names them, Discord's other clients), never a recorder (Audacity, OBS).

// The phones watch nothing: the shared parts stay unused there.
#![cfg_attr(not(any(windows, target_os = "macos", target_os = "linux")), allow(dead_code))]

use serde_json::Value;

#[cfg(windows)]
mod imp {
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{RegCloseKey, RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ};

    const MIC: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";

    fn open(parent: HKEY, sub: &str) -> Option<HKEY> {
        let wide: Vec<u16> = sub.encode_utf16().chain(std::iter::once(0)).collect();
        let mut key = HKEY::default();
        let r = unsafe { RegOpenKeyExW(parent, PCWSTR(wide.as_ptr()), None, KEY_READ, &mut key) };
        (r == ERROR_SUCCESS).then_some(key)
    }

    fn close(key: HKEY) {
        unsafe {
            let _ = RegCloseKey(key);
        }
    }

    fn subkeys(key: HKEY) -> Vec<String> {
        let mut out = Vec::new();
        let mut i = 0u32;
        loop {
            let mut buf = [0u16; 512];
            let mut len = buf.len() as u32;
            let r = unsafe { RegEnumKeyExW(key, i, Some(windows::core::PWSTR(buf.as_mut_ptr())), &mut len, None, None, None, None) };
            if r != ERROR_SUCCESS {
                break;
            }
            out.push(String::from_utf16_lossy(&buf[..len as usize]));
            i += 1;
        }
        out
    }

    fn qword(key: HKEY, name: PCWSTR) -> u64 {
        let mut v = 0u64;
        let mut size = std::mem::size_of::<u64>() as u32;
        let r = unsafe { RegQueryValueExW(key, name, None, None, Some(&mut v as *mut u64 as *mut u8), Some(&mut size)) };
        if r == ERROR_SUCCESS { v } else { 0 }
    }

    fn in_use(parent: HKEY, name: &str) -> bool {
        let Some(key) = open(parent, name) else { return false };
        let start = qword(key, w!("LastUsedTimeStart"));
        let stop = qword(key, w!("LastUsedTimeStop"));
        close(key);
        start > 0 && stop == 0
    }

    /// The apps using the microphone now: their key names (a path with « # » for « \ », or a package).
    pub fn users() -> Vec<String> {
        let mut out = Vec::new();
        let Some(root) = open(HKEY_CURRENT_USER, MIC) else { return out };
        for name in subkeys(root) {
            if name.eq_ignore_ascii_case("NonPackaged") {
                if let Some(np) = open(root, &name) {
                    for app in subkeys(np) {
                        if in_use(np, &app) {
                            out.push(app);
                        }
                    }
                    close(np);
                }
            } else if in_use(root, &name) {
                out.push(name);
            }
        }
        close(root);
        out
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::ffi::c_void;

    type ObjectId = u32;
    type OsStatus = i32;

    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }

    const fn code(c: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*c)
    }
    const SYSTEM: ObjectId = 1; // kAudioObjectSystemObject
    const PROCESS_LIST: u32 = code(b"prs#"); // kAudioHardwarePropertyProcessObjectList
    const BUNDLE_ID: u32 = code(b"pbid"); // kAudioProcessPropertyBundleID
    const RUNNING_INPUT: u32 = code(b"piri"); // kAudioProcessPropertyIsRunningInput
    const SCOPE_GLOBAL: u32 = code(b"glob");

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C-unwind" {
        fn AudioObjectGetPropertyDataSize(id: ObjectId, a: *const Address, qs: u32, q: *const c_void, size: *mut u32) -> OsStatus;
        fn AudioObjectGetPropertyData(id: ObjectId, a: *const Address, qs: u32, q: *const c_void, size: *mut u32, data: *mut c_void) -> OsStatus;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringGetCString(s: *const c_void, buf: *mut u8, size: isize, encoding: u32) -> u8;
        fn CFRelease(cf: *const c_void);
    }
    const UTF8: u32 = 0x0800_0100; // kCFStringEncodingUTF8

    fn address(selector: u32) -> Address {
        Address { selector, scope: SCOPE_GLOBAL, element: 0 }
    }

    fn processes() -> Vec<ObjectId> {
        let a = address(PROCESS_LIST);
        let mut size = 0u32;
        // SAFETY: CoreAudio fills at most `size` bytes of a buffer of that size.
        unsafe {
            if AudioObjectGetPropertyDataSize(SYSTEM, &a, 0, std::ptr::null(), &mut size) != 0 || size == 0 {
                return Vec::new();
            }
            let mut ids = vec![0 as ObjectId; size as usize / std::mem::size_of::<ObjectId>()];
            if AudioObjectGetPropertyData(SYSTEM, &a, 0, std::ptr::null(), &mut size, ids.as_mut_ptr().cast()) != 0 {
                return Vec::new();
            }
            ids.truncate(size as usize / std::mem::size_of::<ObjectId>());
            ids
        }
    }

    fn running_input(id: ObjectId) -> bool {
        let a = address(RUNNING_INPUT);
        let mut on = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: a UInt32 property into a UInt32.
        let r = unsafe { AudioObjectGetPropertyData(id, &a, 0, std::ptr::null(), &mut size, (&mut on as *mut u32).cast()) };
        r == 0 && on != 0
    }

    fn bundle_id(id: ObjectId) -> String {
        let a = address(BUNDLE_ID);
        let mut s: *const c_void = std::ptr::null();
        let mut size = std::mem::size_of::<*const c_void>() as u32;
        // SAFETY: a CFStringRef handed to us (released below), read into a fixed buffer.
        unsafe {
            if AudioObjectGetPropertyData(id, &a, 0, std::ptr::null(), &mut size, (&mut s as *mut *const c_void).cast()) != 0 || s.is_null() {
                return String::new();
            }
            let mut buf = [0u8; 512];
            let ok = CFStringGetCString(s, buf.as_mut_ptr(), buf.len() as isize, UTF8) != 0;
            CFRelease(s);
            if !ok {
                return String::new();
            }
            let end = buf.iter().position(|b| *b == 0).unwrap_or(buf.len());
            String::from_utf8_lossy(&buf[..end]).into_owned()
        }
    }

    /// The processes using the microphone now: their bundle ids (« us.zoom.xos »), or « pid » when none.
    pub fn users() -> Vec<String> {
        processes()
            .into_iter()
            .filter(|id| running_input(*id))
            .map(bundle_id)
            .filter(|b| !b.is_empty())
            .collect()
    }
}

#[cfg(target_os = "linux")]
mod imp {
    use std::process::{Command, Stdio};
    use std::sync::Mutex;

    /// What `pw-dump` said last: one that fails changes nothing (a call does not end with it).
    static LAST: Mutex<Vec<String>> = Mutex::new(Vec::new());

    /// The apps capturing sound now, made like the registry's keys (super::pw_users). Without
    /// PipeWire's tools (PulseAudio alone), nothing; and nothing said when `pw-dump` fails: it is
    /// asked every 2 s.
    pub fn users() -> Vec<String> {
        if !crate::linux_output::available() {
            return Vec::new();
        }
        let mut last = LAST.lock().unwrap();
        if let Some(users) = dump() {
            *last = users;
        }
        last.clone()
    }

    fn dump() -> Option<Vec<String>> {
        let out = Command::new("pw-dump").arg("-N").stderr(Stdio::null()).output().ok()?;
        if !out.status.success() {
            return None;
        }
        let objects: Vec<serde_json::Value> = serde_json::from_slice(&out.stdout).ok()?;
        Some(super::pw_users(&objects))
    }
}

/// The apps that call, as they show in the microphone's list (lower case, a part of the name).
const CALLERS: &[&str] = &[
    "discord", "teams", "zoom", "skype", "slack", "whatsapp", "signal", "telegram", "webex", "messenger",
    // Phone Link (« Lien avec Windows »): the phone's own calls, answered on the PC.
    "yourphone", "phoneexperiencehost", "phonelink",
    // A call in a browser (Google Meet, Discord on the web…).
    "chrome.exe", "msedge.exe", "firefox.exe", "brave.exe", "opera", "vivaldi",
    // The Mac (bundle ids): FaceTime and the iPhone's calls (avconferenced, callservicesd), browsers.
    "facetime", "avconference", "callservices", "com.google.chrome", "com.microsoft.edgemac", "org.mozilla.firefox", "com.brave.browser",
];

/// Linux adds the browsers as PipeWire names them, without Windows' « .exe » (the binaries firefox,
/// chrome, chromium, brave, msedge, Edge's id microsoft-edge; opera and vivaldi-bin match above), and
/// Discord's other clients there (Vesktop, WebCord).
/// The other apps' Linux names hold a word above already: teams-for-linux, skypeforlinux,
/// signal-desktop, telegram-desktop, whatsapp-for-linux, zoom, Discord.
const LINUX_CALLERS: &[&str] = &["firefox", "chrome", "chromium", "brave", "msedge", "microsoft-edge", "vesktop", "webcord"];

/// Whether a microphone user is a call (never one of Kaona's own apps).
pub fn is_call(entry: &str) -> bool {
    is_call_on(entry, cfg!(target_os = "linux"))
}

/// An app of the suite, by its entry in lower case: its program (« kaolu-voice.exe »), its folder or its
/// app name (« Kaolu Voice »), its bundle id (« …kaonaspeech… »); a former name's too.
fn is_ours(entry: &str) -> bool {
    entry.contains("kaona")
        || entry.split(['#', '\\', '/', '.']).any(|part| ["kaolu-", "kaolu ", "kao-", "kao "].iter().any(|ours| part.starts_with(ours)))
}

/// The same, LINUX_CALLERS counted or not (apart, so that both are tested anywhere).
fn is_call_on(entry: &str, linux: bool) -> bool {
    let e = entry.to_ascii_lowercase();
    let more: &[&str] = if linux { LINUX_CALLERS } else { &[] };
    !is_ours(&e) && CALLERS.iter().chain(more).any(|c| e.contains(c))
}


/// « C:#…#Discord#app-1.0.9#Discord.exe » → « Discord »; « Microsoft.Teams_8wekyb3d8bbwe » → « Teams ».
/// A Mac's bundle id: its app's usual name (« us.zoom.xos » → « Zoom »).
pub fn short_name(entry: &str) -> String {
    let e = entry.to_ascii_lowercase();
    if !entry.contains('#') && !entry.contains('_') {
        const MAC: &[(&str, &str)] = &[
            ("facetime", "FaceTime"), ("avconference", "FaceTime"), ("callservices", "FaceTime"), ("zoom", "Zoom"),
            ("teams", "Teams"), ("discord", "Discord"), ("whatsapp", "WhatsApp"), ("skype", "Skype"), ("slack", "Slack"),
            ("signal", "Signal"), ("telegram", "Telegram"), ("webex", "Webex"), ("chrome", "Chrome"), ("edgemac", "Edge"),
            ("firefox", "Firefox"), ("brave", "Brave"), ("opera", "Opera"), ("vivaldi", "Vivaldi"),
        ];
        if let Some((_, name)) = MAC.iter().find(|(k, _)| e.contains(k)) {
            return (*name).to_string();
        }
    }
    let last = entry.rsplit('#').next().unwrap_or(entry);
    let base = last.split('_').next().unwrap_or(last);
    let base = base.strip_suffix(".exe").or_else(|| base.strip_suffix(".EXE")).unwrap_or(base);
    base.rsplit('.').next().unwrap_or(base).to_string()
}

/// Linux: the apps capturing sound now, in what `pw-dump` printed (its array of objects). Each capture
/// stream running (media.class « Stream/Input/Audio »: neither the microphone itself nor what plays; a
/// stream « idle » or « suspended » is open but takes nothing) is one entry made like a Windows key,
/// for is_call and short_name: its names (node.name, application.id, a Flatpak's id, the binary,
/// application.name) joined by « # », the one to show last.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn pw_users(objects: &[Value]) -> Vec<String> {
    let mut out = Vec::new();
    for o in objects {
        if !o.get("type").and_then(Value::as_str).is_some_and(|t| t.ends_with(":Node")) {
            continue;
        }
        let Some(info) = o.get("info") else { continue };
        let Some(props) = info.get("props") else { continue };
        let s = |k: &str| props.get(k).and_then(Value::as_str).unwrap_or_default();
        // pw-dump gives the state; without it, the stream counts.
        let running = info.get("state").and_then(Value::as_str).map_or(true, |st| st == "running");
        if s("media.class") != "Stream/Input/Audio" || !running {
            continue;
        }
        let names: Vec<&str> = ["node.name", "application.id", "pipewire.access.portal.app_id", "application.process.binary", "application.name"]
            .into_iter()
            .map(|k| s(k))
            .filter(|n| !n.is_empty())
            .collect();
        if !names.is_empty() {
            out.push(format!("{}#{}", names.join("#"), shown(s("application.name"), s("application.process.binary"))));
        }
    }
    out
}

/// The name a call shows: application.name, unless it names WebRTC's engine rather than the app
/// (« WEBRTC VoiceEngine » for Discord's voice, « ZOOM VoiceEngine »): the binary then, « zoom » as « Zoom ».
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn shown(app: &str, binary: &str) -> String {
    let engine = app.is_empty() || app.to_ascii_lowercase().contains("voiceengine");
    if !engine || binary.is_empty() {
        return app.to_string();
    }
    let mut c = binary.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

/// What uses the microphone now, as read every 2 s (the Mac's test build shows it: essai.rs).
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
#[allow(dead_code)]
pub fn users_now() -> Vec<String> {
    imp::users()
}

/// Watched from setup on Windows, the Mac and Linux; elsewhere nothing (a phone pauses for a call by itself).
#[cfg(any(windows, target_os = "macos", target_os = "linux"))]
pub fn setup(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let app = app.clone();
    std::thread::spawn(move || {
        let mut was = false;
        loop {
            let calls: Vec<String> = imp::users().into_iter().filter(|u| is_call(u)).collect();
            let active = !calls.is_empty();
            if active != was {
                was = active;
                let name = calls.first().map(|n| short_name(n)).unwrap_or_default();
                let _ = app.emit("call:state", serde_json::json!({ "active": active, "app": name }));
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    });
}
#[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
pub fn setup(_app: &tauri::AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calls_and_names() {
        assert!(is_call("C:#Users#me#AppData#Local#Discord#app-1.0.9174#Discord.exe"));
        assert!(is_call("MicrosoftTeams_8wekyb3d8bbwe"));
        assert!(is_call("Microsoft.YourPhone_8wekyb3d8bbwe"));
        assert!(!is_call("C:#Program Files#Image-Line#FL Studio 2025#FL64.exe"), "a music program opening its input");
        assert!(!is_call("C:#Users#me#AppData#Local#Kaona Speech#kaona-speech.exe"), "Kaona's own dictation");
        assert!(!is_call("C:#Users#me#AppData#Local#Kao Speak#kao-speak.exe"), "the same under a former name");
        assert!(!is_call("C:#Users#me#AppData#Local#Kaolu Voice#kaolu-voice.exe"), "the same under its new name");
        assert!(!is_ours("c:#apps#kaoss#zoom.exe"), "a name that only starts alike");
        assert_eq!(short_name("C:#Users#me#AppData#Local#Discord#app-1.0.9174#Discord.exe"), "Discord");
        assert_eq!(short_name("Microsoft.Teams_8wekyb3d8bbwe"), "Teams");
        assert_eq!(short_name("MicrosoftTeams_8wekyb3d8bbwe"), "MicrosoftTeams");
    }

    #[test]
    fn calls_on_the_mac() {
        for b in ["com.apple.FaceTime", "com.apple.avconferenced", "us.zoom.xos", "com.microsoft.teams2", "com.hnc.Discord", "net.whatsapp.WhatsApp", "com.google.Chrome"] {
            assert!(is_call(b), "{b}");
        }
        assert!(!is_call("fr.lucasmoreau.kaonaspeech.mac"), "Kaona's own dictation");
        assert!(!is_call("com.image-line.flstudio"), "a music program");
        assert!(!is_call("com.apple.VoiceMemos"));
        assert_eq!(short_name("us.zoom.xos"), "Zoom");
        assert_eq!(short_name("com.apple.avconferenced"), "FaceTime");
        assert_eq!(short_name("com.microsoft.teams2"), "Teams");
    }

    /// What `pw-dump -N` prints, cut down: PipeWire itself, the microphone, Discord's client and its
    /// voice engine recording (a call), Firefox playing, Audacity recording, Kaolu Player, and Zoom's
    /// stream left idle.
    const DUMP: &str = r#"[
  { "id": 0, "type": "PipeWire:Interface:Core", "version": 4, "permissions": [ "r", "w", "x", "m" ],
    "info": { "cookie": 1883455127, "user-name": "lucas", "host-name": "my-nas", "version": "1.0.5", "name": "pipewire-0",
      "change-mask": [ "props" ], "props": { "config.name": "pipewire.conf", "core.name": "pipewire-0", "object.serial": 0 } } },
  { "id": 52, "type": "PipeWire:Interface:Node", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "max-input-ports": 0, "max-output-ports": 65, "change-mask": [ "input-ports", "output-ports", "state", "props", "params" ],
      "n-input-ports": 0, "n-output-ports": 1, "state": "running", "error": null,
      "props": { "alsa.card": 2, "device.api": "alsa", "media.class": "Audio/Source", "node.description": "USB PnP Audio Device Mono",
        "node.name": "alsa_input.usb-0c76_USB_PnP_Audio_Device-00.mono-fallback", "object.serial": 53, "priority.session": 2009 },
      "params": { } } },
  { "id": 86, "type": "PipeWire:Interface:Client", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "change-mask": [ "props" ],
      "props": { "application.name": "WEBRTC VoiceEngine", "application.process.binary": "Discord", "application.process.id": 4182,
        "client.api": "pipewire-pulse", "object.serial": 912 } } },
  { "id": 91, "type": "PipeWire:Interface:Node", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "max-input-ports": 64, "max-output-ports": 0, "change-mask": [ "input-ports", "output-ports", "state", "props", "params" ],
      "n-input-ports": 1, "n-output-ports": 0, "state": "running", "error": null,
      "props": { "application.name": "WEBRTC VoiceEngine", "application.process.binary": "Discord", "application.process.id": 4182,
        "client.api": "pipewire-pulse", "client.id": 86, "media.class": "Stream/Input/Audio", "media.name": "recStream",
        "node.name": "WEBRTC VoiceEngine", "node.rate": "1/48000", "object.serial": 915, "stream.is-live": true },
      "params": { } } },
  { "id": 104, "type": "PipeWire:Interface:Node", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "max-input-ports": 0, "max-output-ports": 64, "change-mask": [ "input-ports", "output-ports", "state", "props", "params" ],
      "n-input-ports": 0, "n-output-ports": 2, "state": "running", "error": null,
      "props": { "application.icon_name": "firefox", "application.name": "Firefox", "application.process.binary": "firefox",
        "application.process.id": 3146, "client.api": "pipewire-pulse", "media.class": "Stream/Output/Audio",
        "media.name": "AudioCallbackDriver", "node.name": "Firefox", "object.serial": 1191 },
      "params": { } } },
  { "id": 117, "type": "PipeWire:Interface:Node", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "max-input-ports": 64, "max-output-ports": 0, "change-mask": [ "input-ports", "output-ports", "state", "props", "params" ],
      "n-input-ports": 2, "n-output-ports": 0, "state": "running", "error": null,
      "props": { "application.name": "ALSA plug-in [audacity]", "application.process.binary": "audacity", "application.process.id": 5520,
        "client.api": "alsa", "media.class": "Stream/Input/Audio", "media.name": "ALSA Capture", "node.name": "alsa_capture.audacity",
        "object.serial": 1240 },
      "params": { } } },
  { "id": 123, "type": "PipeWire:Interface:Node", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "max-input-ports": 64, "max-output-ports": 0, "change-mask": [ "input-ports", "output-ports", "state", "props", "params" ],
      "n-input-ports": 1, "n-output-ports": 0, "state": "running", "error": null,
      "props": { "application.name": "kaolu-player", "application.process.binary": "WebKitWebProcess", "application.process.id": 6013,
        "client.api": "pipewire-pulse", "media.class": "Stream/Input/Audio", "media.name": "Record Stream", "node.name": "kaolu-player",
        "object.serial": 1302 },
      "params": { } } },
  { "id": 130, "type": "PipeWire:Interface:Node", "version": 3, "permissions": [ "r", "w", "x", "m" ],
    "info": { "max-input-ports": 64, "max-output-ports": 0, "change-mask": [ "input-ports", "output-ports", "state", "props", "params" ],
      "n-input-ports": 1, "n-output-ports": 0, "state": "idle", "error": null,
      "props": { "application.name": "ZOOM VoiceEngine", "application.process.binary": "zoom", "application.process.id": 7044,
        "client.api": "pipewire-pulse", "media.class": "Stream/Input/Audio", "media.name": "recStream", "node.name": "ZOOM VoiceEngine",
        "object.serial": 1377 },
      "params": { } } }
]"#;

    /// What Linux makes of one `pw-dump`: its calls, by the name shown.
    fn linux_calls(objects: &[Value]) -> Vec<String> {
        pw_users(objects).into_iter().filter(|u| is_call_on(u, true)).map(|u| short_name(&u)).collect()
    }

    #[test]
    fn linux_calls_from_pipewire() {
        let mut objects: Vec<Value> = serde_json::from_str(DUMP).unwrap();
        // Three streams record (Discord, Audacity, Kaolu Player): Discord's alone is a call.
        assert_eq!(pw_users(&objects).len(), 3);
        assert_eq!(linux_calls(&objects), vec!["Discord"]);
        // Without it: Firefox playing, Audacity recording, Kaolu Player and Zoom idle are no call.
        let without: Vec<Value> = objects.iter().filter(|o| o["id"] != 91).cloned().collect();
        assert!(linux_calls(&without).is_empty());
        // Zoom's stream running: a call too, named by its binary.
        let zoom = objects.iter_mut().find(|o| o["id"] == 130).unwrap();
        zoom["info"]["state"] = "running".into();
        assert_eq!(linux_calls(&objects), vec!["Discord", "Zoom"]);
        assert!(pw_users(&[]).is_empty());
    }

    #[test]
    fn linux_names() {
        // Google Meet in Chrome; a state not given counts as running.
        let meet = serde_json::json!({ "id": 140, "type": "PipeWire:Interface:Node", "info": { "props": {
            "media.class": "Stream/Input/Audio", "media.name": "RecordStream", "node.name": "Google Chrome",
            "application.name": "Google Chrome", "application.process.binary": "chrome" } } });
        assert_eq!(linux_calls(&[meet.clone()]), vec!["Google Chrome"]);
        // Windows' list is as it was: a browser is « chrome.exe » there.
        assert!(pw_users(&[meet]).iter().all(|u| !is_call_on(u, false)));
        for name in [
            "Discord", "teams-for-linux", "zoom", "skypeforlinux", "signal-desktop", "telegram-desktop", "slack", "whatsapp-for-linux",
            "firefox", "chrome", "chromium", "google-chrome", "brave", "vivaldi-bin", "opera", "msedge", "vesktop",
        ] {
            assert!(is_call_on(name, true), "{name}");
        }
        for name in ["kaolu-player", "kao-player", "kaona-player", "kaona-app", "WebKitWebProcess", "audacity", "obs", "pavucontrol"] {
            assert!(!is_call_on(name, true), "{name}");
        }
        assert_eq!(shown("WEBRTC VoiceEngine", "Discord"), "Discord");
        assert_eq!(shown("", "zoom"), "Zoom");
        assert_eq!(shown("Firefox", "firefox"), "Firefox");
        assert_eq!(shown("", ""), "");
    }
}
