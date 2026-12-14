//! The Mac's sound outputs (macOS only): the WebKit view Kaona plays in has
//! no `navigator.mediaDevices`, so it can neither list the outputs nor pick
//! one. Rust asks CoreAudio instead: the output devices (speakers, headphones,
//! AirPods, a USB DAC, AirPlay once connected) and the system's default output,
//! which is where WebKit's sound goes. Choosing one in Kaona changes the Mac's
//! output, as the Sound menu of the menu bar does.
//!
//! Devices are known by their UID, stable across restarts and replugs; the
//! frontend hears `audio-outputs:changed` when a device comes or goes or the
//! default output changes (audio-output.js).

use std::ffi::c_void;
use std::sync::OnceLock;

use objc2::rc::Retained;
use objc2_foundation::NSString;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};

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

const SYSTEM_OBJECT: ObjectId = 1;
const DEVICES: u32 = code(b"dev#");
const DEFAULT_OUTPUT: u32 = code(b"dOut");
const STREAMS: u32 = code(b"stm#");
const NAME: u32 = code(b"lnam");
const UID: u32 = code(b"uid ");
const TRANSPORT: u32 = code(b"tran");
const CAN_BE_DEFAULT: u32 = code(b"dflt");
const HIDDEN: u32 = code(b"hidn");
const SCOPE_GLOBAL: u32 = code(b"glob");
const SCOPE_OUTPUT: u32 = code(b"outp");
const ELEMENT_MAIN: u32 = 0;
const TRANSPORT_AIRPLAY: u32 = code(b"airp");

type Listener = unsafe extern "C-unwind" fn(ObjectId, u32, *const Address, *mut c_void) -> OsStatus;

#[link(name = "CoreAudio", kind = "framework")]
extern "C-unwind" {
    fn AudioObjectGetPropertyDataSize(id: ObjectId, a: *const Address, qs: u32, q: *const c_void, size: *mut u32) -> OsStatus;
    fn AudioObjectGetPropertyData(id: ObjectId, a: *const Address, qs: u32, q: *const c_void, size: *mut u32, data: *mut c_void) -> OsStatus;
    fn AudioObjectSetPropertyData(id: ObjectId, a: *const Address, qs: u32, q: *const c_void, size: u32, data: *const c_void) -> OsStatus;
    fn AudioObjectAddPropertyListener(id: ObjectId, a: *const Address, f: Listener, data: *mut c_void) -> OsStatus;
}

const fn addr(selector: u32, scope: u32) -> Address {
    Address { selector, scope, element: ELEMENT_MAIN }
}

fn size_of(id: ObjectId, a: &Address) -> Option<u32> {
    let mut size = 0u32;
    let st = unsafe { AudioObjectGetPropertyDataSize(id, a, 0, std::ptr::null(), &mut size) };
    (st == 0).then_some(size)
}

fn get_u32(id: ObjectId, a: &Address) -> Option<u32> {
    let mut v = 0u32;
    let mut size = std::mem::size_of::<u32>() as u32;
    let st = unsafe { AudioObjectGetPropertyData(id, a, 0, std::ptr::null(), &mut size, (&mut v as *mut u32).cast()) };
    (st == 0).then_some(v)
}

/// A CFString property (name, UID): CoreAudio hands over a retained string.
fn get_string(id: ObjectId, a: &Address) -> Option<String> {
    let mut s: *mut NSString = std::ptr::null_mut();
    let mut size = std::mem::size_of::<*mut NSString>() as u32;
    let st = unsafe { AudioObjectGetPropertyData(id, a, 0, std::ptr::null(), &mut size, (&mut s as *mut *mut NSString).cast()) };
    if st != 0 || s.is_null() {
        return None;
    }
    // SAFETY: a CFStringRef we own, toll-free bridged with NSString.
    let s = unsafe { Retained::from_raw(s) }?;
    Some(s.to_string())
}

fn devices() -> Vec<ObjectId> {
    let a = addr(DEVICES, SCOPE_GLOBAL);
    let Some(size) = size_of(SYSTEM_OBJECT, &a) else { return vec![] };
    let mut ids = vec![0 as ObjectId; size as usize / std::mem::size_of::<ObjectId>()];
    let mut size = size;
    let st = unsafe { AudioObjectGetPropertyData(SYSTEM_OBJECT, &a, 0, std::ptr::null(), &mut size, ids.as_mut_ptr().cast()) };
    if st != 0 {
        return vec![];
    }
    ids.truncate(size as usize / std::mem::size_of::<ObjectId>());
    ids
}

/// An output the Sound settings would offer: sound streams out, not hidden,
/// allowed as the default output (loopback and capture drivers say no).
fn has_output(id: ObjectId) -> bool {
    size_of(id, &addr(STREAMS, SCOPE_OUTPUT)).is_some_and(|s| s > 0)
        && get_u32(id, &addr(HIDDEN, SCOPE_GLOBAL)) != Some(1)
        && get_u32(id, &addr(CAN_BE_DEFAULT, SCOPE_OUTPUT)) != Some(0)
}

fn default_output() -> Option<ObjectId> {
    get_u32(SYSTEM_OBJECT, &addr(DEFAULT_OUTPUT, SCOPE_GLOBAL)).filter(|&id| id != 0)
}

#[derive(Serialize)]
pub struct Output {
    id: String,
    label: String,
    current: bool,
    airplay: bool,
}

/// The Mac's outputs, the current one marked.
#[tauri::command]
pub fn mac_audio_outputs() -> Vec<Output> {
    let current = default_output();
    devices()
        .into_iter()
        .filter(|&d| has_output(d))
        .filter_map(|d| {
            let id = get_string(d, &addr(UID, SCOPE_GLOBAL))?;
            let label = get_string(d, &addr(NAME, SCOPE_GLOBAL)).unwrap_or_else(|| id.clone());
            let airplay = get_u32(d, &addr(TRANSPORT, SCOPE_GLOBAL)) == Some(TRANSPORT_AIRPLAY);
            Some(Output { id, label, current: Some(d) == current, airplay })
        })
        .collect()
}

/// The Mac's sound to the output whose UID is `id`.
#[tauri::command]
pub fn mac_set_audio_output(id: String) -> Result<(), String> {
    let device = devices()
        .into_iter()
        .filter(|&d| has_output(d))
        .find(|&d| get_string(d, &addr(UID, SCOPE_GLOBAL)).as_deref() == Some(id.as_str()))
        .ok_or_else(|| "sortie introuvable".to_string())?;
    let st = unsafe {
        AudioObjectSetPropertyData(
            SYSTEM_OBJECT,
            &addr(DEFAULT_OUTPUT, SCOPE_GLOBAL),
            0,
            std::ptr::null(),
            std::mem::size_of::<ObjectId>() as u32,
            (&device as *const ObjectId).cast(),
        )
    };
    if st == 0 {
        Ok(())
    } else {
        Err(format!("CoreAudio {st}"))
    }
}

// ----- Changes ---------------------------------------------------------------

static NOTIFY: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

unsafe extern "C-unwind" fn changed(_id: ObjectId, _n: u32, _a: *const Address, _data: *mut c_void) -> OsStatus {
    if let Some(f) = NOTIFY.get() {
        f();
    }
    0
}

/// `audio-outputs:changed` to the frontend when a device comes or goes or the
/// default output changes (CoreAudio's own thread calls back).
pub fn watch<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    if NOTIFY.set(Box::new(move || { let _ = app.emit("audio-outputs:changed", ()); })).is_err() {
        return;
    }
    for sel in [DEVICES, DEFAULT_OUTPUT] {
        unsafe { AudioObjectAddPropertyListener(SYSTEM_OBJECT, &addr(sel, SCOPE_GLOBAL), changed, std::ptr::null_mut()) };
    }
}
