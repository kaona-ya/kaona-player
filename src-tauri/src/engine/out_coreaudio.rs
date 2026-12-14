//! The engine's sound output on a Mac: CoreAudio's HAL, the device taken for
//! Kaona alone (hog mode), its nominal rate set to the file's and its stream's
//! physical format to an integer one as deep as the file (bit-perfect: no
//! mixer, no resampling, no volume). The device reads 32-bit floats from the
//! IO proc and turns them into that integer format; a float holds 24 bits
//! exactly, so up to 24-bit files reach the device as they are.
//!
//! A device held by another program, or that refuses the format, still plays
//! at the file's rate, mixed with the others (`exclusive: false`). A device
//! without the file's rate (Bluetooth headphones) is left at its own and given
//! back to the others, the song resampled to it here: the HAL does not
//! resample for an IO proc. What the device was set to before is put back
//! when the output goes, and written down meanwhile: after a crash, the next
//! launch puts it back (`heal`).
//!
//! The same interface as out_wasapi.rs: the engine's thread writes into a ring
//! the IO proc empties (`available`, `write`, `wait`).

use std::collections::VecDeque;
use std::ffi::c_void;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use objc2::rc::Retained;
use objc2_foundation::NSString;
use rubato::{Resampler as _, SincFixedIn, SincInterpolationParameters, SincInterpolationType, WindowFunction};
use serde::Serialize;

/// What the device is fed, per sample: the IO proc's floats.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Container {
    #[allow(dead_code)]
    I16,
    F32,
}

/// The output the badge shows (`quality.out`).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutInfo {
    pub sample_rate: u32,
    pub bit_depth: u32,
    pub exclusive: bool,
    pub device: String,
}

/// The source format an output was opened for: another one reopens it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Key {
    pub rate: u32,
    pub channels: u16,
    /// The file's valid bits, 0 for a lossy or float codec.
    pub bit_depth: u32,
}

#[derive(Clone, Serialize)]
pub struct DeviceEntry {
    pub id: String,
    pub name: String,
    pub default: bool,
}

/// Appends left-justified i32 samples to `out` in the device's container.
pub fn convert(c: Container, src: &[i32], out: &mut Vec<u8>) {
    match c {
        Container::I16 => src.iter().for_each(|s| out.extend_from_slice(&((s >> 16) as i16).to_le_bytes())),
        Container::F32 => src.iter().for_each(|s| out.extend_from_slice(&(*s as f32 / 2_147_483_648.0).to_le_bytes())),
    }
}

// ----- CoreAudio's HAL, the few calls used ------------------------------------

type ObjectId = u32;

#[repr(C)]
struct Address {
    selector: u32,
    scope: u32,
    element: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Asbd {
    sample_rate: f64,
    format_id: u32,
    format_flags: u32,
    bytes_per_packet: u32,
    frames_per_packet: u32,
    bytes_per_frame: u32,
    channels_per_frame: u32,
    bits_per_channel: u32,
    reserved: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct ValueRange {
    min: f64,
    max: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct RangedAsbd {
    format: Asbd,
    range: ValueRange,
}

#[repr(C)]
struct Buffer {
    channels: u32,
    size: u32,
    data: *mut c_void,
}

#[repr(C)]
struct BufferList {
    count: u32,
    buffers: [Buffer; 1],
}

type IoProc = unsafe extern "C" fn(
    device: ObjectId,
    now: *const c_void,
    input: *const BufferList,
    input_time: *const c_void,
    output: *mut BufferList,
    output_time: *const c_void,
    client: *mut c_void,
) -> i32;
type IoProcId = Option<IoProc>;

// "C-unwind", as mac_output.rs declares the same functions.
#[link(name = "CoreAudio", kind = "framework")]
extern "C-unwind" {
    fn AudioObjectGetPropertyDataSize(obj: ObjectId, addr: *const Address, qsize: u32, q: *const c_void, size: *mut u32) -> i32;
    fn AudioObjectGetPropertyData(obj: ObjectId, addr: *const Address, qsize: u32, q: *const c_void, size: *mut u32, data: *mut c_void) -> i32;
    fn AudioObjectSetPropertyData(obj: ObjectId, addr: *const Address, qsize: u32, q: *const c_void, size: u32, data: *const c_void) -> i32;
    fn AudioDeviceCreateIOProcID(dev: ObjectId, proc_: IoProc, client: *mut c_void, id: *mut IoProcId) -> i32;
    fn AudioDeviceDestroyIOProcID(dev: ObjectId, id: IoProcId) -> i32;
    fn AudioDeviceStart(dev: ObjectId, id: IoProcId) -> i32;
    fn AudioDeviceStop(dev: ObjectId, id: IoProcId) -> i32;
}

const fn fourcc(s: &[u8; 4]) -> u32 {
    u32::from_be_bytes(*s)
}

const SYSTEM: ObjectId = 1;
const GLOBAL: u32 = fourcc(b"glob");
const OUTPUT: u32 = fourcc(b"outp");
const DEVICES: u32 = fourcc(b"dev#");
const DEFAULT_OUTPUT: u32 = fourcc(b"dOut");
const UID: u32 = fourcc(b"uid ");
const NAME: u32 = fourcc(b"lnam");
const STREAMS: u32 = fourcc(b"stm#");
const NOMINAL_RATE: u32 = fourcc(b"nsrt");
const RATES: u32 = fourcc(b"nsr#");
const HOG: u32 = fourcc(b"oink");
const PHYSICAL_FORMATS: u32 = fourcc(b"pft#");
const PHYSICAL_FORMAT: u32 = fourcc(b"pft ");
const LPCM: u32 = fourcc(b"lpcm");
const FLAG_FLOAT: u32 = 1;
const FLAG_NON_INTERLEAVED: u32 = 32;

fn addr(selector: u32, scope: u32) -> Address {
    Address { selector, scope, element: 0 }
}

/// A property read as a list of `T`.
fn get_list<T: Default + Clone>(obj: ObjectId, selector: u32, scope: u32) -> Result<Vec<T>, i32> {
    let a = addr(selector, scope);
    let mut size = 0u32;
    // SAFETY: plain C calls on a live address and buffers of the size asked for.
    let r = unsafe { AudioObjectGetPropertyDataSize(obj, &a, 0, std::ptr::null(), &mut size) };
    if r != 0 {
        return Err(r);
    }
    let mut v = vec![T::default(); size as usize / std::mem::size_of::<T>()];
    let r = unsafe { AudioObjectGetPropertyData(obj, &a, 0, std::ptr::null(), &mut size, v.as_mut_ptr().cast()) };
    if r != 0 {
        return Err(r);
    }
    v.truncate(size as usize / std::mem::size_of::<T>());
    Ok(v)
}

fn get<T: Default>(obj: ObjectId, selector: u32, scope: u32) -> Result<T, i32> {
    let a = addr(selector, scope);
    let mut v = T::default();
    let mut size = std::mem::size_of::<T>() as u32;
    // SAFETY: a live address and a value of the property's size.
    let r = unsafe { AudioObjectGetPropertyData(obj, &a, 0, std::ptr::null(), &mut size, (&mut v as *mut T).cast()) };
    if r != 0 { Err(r) } else { Ok(v) }
}

fn set<T>(obj: ObjectId, selector: u32, scope: u32, v: &T) -> Result<(), i32> {
    let a = addr(selector, scope);
    // SAFETY: a live address and a value of the property's size.
    let r = unsafe { AudioObjectSetPropertyData(obj, &a, 0, std::ptr::null(), std::mem::size_of::<T>() as u32, (v as *const T).cast()) };
    if r != 0 { Err(r) } else { Ok(()) }
}

/// A CFString property (the HAL hands over a +1 reference).
fn get_string(obj: ObjectId, selector: u32) -> String {
    let p: usize = match get(obj, selector, GLOBAL) {
        Ok(p) => p,
        Err(_) => return String::new(),
    };
    if p == 0 {
        return String::new();
    }
    // SAFETY: CFStringRef is toll-free bridged with NSString; the reference is ours to release.
    match unsafe { Retained::from_raw(p as *mut NSString) } {
        Some(s) => s.to_string(),
        None => String::new(),
    }
}

fn output_streams(dev: ObjectId) -> Vec<ObjectId> {
    get_list::<ObjectId>(dev, STREAMS, OUTPUT).unwrap_or_default()
}

/// Polls a property until it reads back as wanted: the HAL changes a rate or
/// a format in its own time.
fn settle(mut ok: impl FnMut() -> bool) -> bool {
    let until = Instant::now() + Duration::from_millis(1500);
    while Instant::now() < until {
        if ok() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    ok()
}

/// The output devices, the Mac's default one marked.
pub fn devices() -> Result<Vec<DeviceEntry>, String> {
    let default: ObjectId = get(SYSTEM, DEFAULT_OUTPUT, GLOBAL).unwrap_or(0);
    let list = get_list::<ObjectId>(SYSTEM, DEVICES, GLOBAL).map_err(|e| format!("liste des sorties : {e}"))?;
    Ok(list
        .into_iter()
        .filter(|d| !output_streams(*d).is_empty())
        .map(|d| DeviceEntry { id: get_string(d, UID), name: get_string(d, NAME), default: d == default })
        .collect())
}

/// A device by its UID, `''` (or gone) for the Mac's default output.
fn device_of(id: &str, log: &mut dyn FnMut(String)) -> Result<ObjectId, String> {
    if !id.is_empty() {
        let found = get_list::<ObjectId>(SYSTEM, DEVICES, GLOBAL)
            .unwrap_or_default()
            .into_iter()
            .find(|d| get_string(*d, UID) == id);
        match found {
            Some(d) => return Ok(d),
            None => log(format!("sortie {id} introuvable → sortie par défaut")),
        }
    }
    match get::<ObjectId>(SYSTEM, DEFAULT_OUTPUT, GLOBAL) {
        Ok(d) if d != 0 => Ok(d),
        _ => Err("aucune sortie".into()),
    }
}

/// The integer physical format to ask for: the file's rate, at least its
/// channels, and the depth that carries its bits (24 for a lossy file, as on
/// Windows), the shallowest that does first.
fn pick_format(formats: &[RangedAsbd], key: Key) -> Option<Asbd> {
    let want = match key.bit_depth {
        0 => 24,
        b => b.min(24),
    };
    let rate = key.rate as f64;
    formats
        .iter()
        .filter(|f| {
            let a = &f.format;
            a.format_id == LPCM
                && a.format_flags & FLAG_FLOAT == 0
                && a.channels_per_frame >= key.channels as u32
                && a.bits_per_channel >= want
                && (a.sample_rate == rate || (a.sample_rate == 0.0 && f.range.min <= rate && rate <= f.range.max))
        })
        .min_by_key(|f| (f.format.bits_per_channel, f.format.channels_per_frame))
        .map(|f| Asbd { sample_rate: rate, ..f.format })
}

// ----- The ring the IO proc empties -------------------------------------------

struct Shared {
    ring: Mutex<VecDeque<f32>>,
    tick: Condvar,
    /// The source's channels, interleaved in the ring.
    channels: usize,
}

unsafe extern "C" fn io_proc(
    _device: ObjectId,
    _now: *const c_void,
    _input: *const BufferList,
    _input_time: *const c_void,
    output: *mut BufferList,
    _output_time: *const c_void,
    client: *mut c_void,
) -> i32 {
    // SAFETY: `client` is the Arc's pointer, alive until the proc is destroyed;
    // `output` is the HAL's buffer list for this cycle.
    let shared = unsafe { &*(client as *const Shared) };
    let list = unsafe { &mut *output };
    let buffers = unsafe { std::slice::from_raw_parts_mut(list.buffers.as_mut_ptr(), list.count as usize) };
    let mut ring = shared.ring.lock().unwrap_or_else(|e| e.into_inner());
    for (i, b) in buffers.iter_mut().enumerate() {
        if b.data.is_null() {
            continue;
        }
        let n = b.size as usize / 4;
        let out = unsafe { std::slice::from_raw_parts_mut(b.data as *mut f32, n) };
        out.fill(0.0);
        // The first stream gets the song, in its first channels; others stay silent.
        if i != 0 || b.channels == 0 {
            continue;
        }
        let dev_ch = b.channels as usize;
        let ch = shared.channels.min(dev_ch);
        for frame in out.chunks_mut(dev_ch) {
            if ring.len() < shared.channels {
                break;
            }
            for (c, s) in ring.drain(..shared.channels).enumerate() {
                if c < ch {
                    frame[c] = s;
                }
            }
        }
    }
    drop(ring);
    shared.tick.notify_all();
    0
}

/// The ring's room: half a second, the engine tops it up as it empties.
const RING_SECONDS: f64 = 0.5;

// ----- The resampler, for a device without the file's rate --------------------

/// The song at the device's rate: the source in chunks, the device's frames out.
struct Resample {
    sinc: SincFixedIn<f32>,
    /// Source frames waiting for a whole chunk, one list per channel.
    pending: Vec<Vec<f32>>,
    /// Device frames per source frame.
    ratio: f64,
}

impl Resample {
    fn new(from: u32, to: u32, channels: usize) -> Result<Resample, String> {
        let params = SincInterpolationParameters {
            sinc_len: 128,
            f_cutoff: 0.95,
            oversampling_factor: 128,
            interpolation: SincInterpolationType::Cubic,
            window: WindowFunction::BlackmanHarris2,
        };
        let ratio = to as f64 / from as f64;
        let sinc = SincFixedIn::new(ratio, 1.0, params, 1024, channels).map_err(|e| format!("rééchantillonnage impossible ({e})"))?;
        Ok(Resample { sinc, pending: vec![Vec::new(); channels], ratio })
    }

    /// Interleaved source samples in, interleaved device samples appended to `out`.
    fn push(&mut self, src: &[f32], out: &mut Vec<f32>) {
        let ch = self.pending.len();
        for frame in src.chunks_exact(ch) {
            for (c, s) in frame.iter().enumerate() {
                self.pending[c].push(*s);
            }
        }
        loop {
            let need = self.sinc.input_frames_next();
            if self.pending[0].len() < need {
                break;
            }
            let chunk: Vec<&[f32]> = self.pending.iter().map(|p| &p[..need]).collect();
            let done = self.sinc.process(&chunk, None);
            for p in self.pending.iter_mut() {
                p.drain(..need);
            }
            let Ok(done) = done else { continue };
            for i in 0..done.first().map_or(0, Vec::len) {
                out.extend(done.iter().map(|c| c[i]));
            }
        }
    }

    /// Source frames not resampled yet.
    fn waiting(&self) -> usize {
        self.pending.first().map_or(0, Vec::len)
    }

    fn clear(&mut self) {
        self.pending.iter_mut().for_each(Vec::clear);
        self.sinc.reset();
    }
}

pub struct Output {
    device: ObjectId,
    proc_id: IoProcId,
    shared: Arc<Shared>,
    /// The ring's room, in device frames.
    capacity: usize,
    /// The song resampled to the device's rate, when it does not have the file's.
    resample: Option<Mutex<Resample>>,
    pub container: Container,
    /// Bytes per frame written.
    pub block_align: usize,
    pub info: OutInfo,
    pub key: Key,
    /// The device asked for ('' = default).
    pub device_id: String,
    running: bool,
    hogged: bool,
    /// The device's UID, the name of its note (`Left`).
    uid: String,
    /// What the device was set to before, put back when the output goes.
    old_rate: Option<f64>,
    old_format: Option<(ObjectId, Asbd)>,
}

// SAFETY: the HAL's ids and the proc id are plain values usable from any thread.
unsafe impl Send for Output {}

impl Output {
    /// Opens `device_id` for a source of format `key`: Kaona's alone at the
    /// file's rate and depth when it can, else mixed at the file's rate.
    pub fn open(device_id: &str, key: Key, log: &mut dyn FnMut(String)) -> Result<Output, String> {
        let device = device_of(device_id, log)?;
        let name = get_string(device, NAME);
        // A device a crash left at another song's rate: as it was first, or
        // that rate would be taken for the device's own.
        heal(log);
        let pid = std::process::id() as i32;

        // Kaona alone on the device (no mixer): -1 is free, else the holder's pid.
        let mut hogged = false;
        match get::<i32>(device, HOG, GLOBAL) {
            Ok(-1) => {
                if set(device, HOG, GLOBAL, &pid).is_ok() && get::<i32>(device, HOG, GLOBAL) == Ok(pid) {
                    hogged = true;
                } else {
                    log(format!("{name} : accès exclusif refusé"));
                }
            }
            Ok(p) if p == pid => hogged = true,
            Ok(p) => log(format!("{name} : déjà réservée par le processus {p}, lecture mêlée aux autres")),
            Err(e) => log(format!("{name} : accès exclusif illisible ({e})")),
        }

        let mut out = Output {
            device,
            proc_id: None,
            shared: Arc::new(Shared { ring: Mutex::new(VecDeque::new()), tick: Condvar::new(), channels: key.channels as usize }),
            capacity: (key.rate as f64 * RING_SECONDS) as usize,
            resample: None,
            container: Container::F32,
            block_align: 4 * key.channels as usize,
            info: OutInfo { sample_rate: key.rate, bit_depth: 0, exclusive: false, device: name.clone() },
            key,
            device_id: device_id.to_string(),
            running: false,
            hogged,
            uid: get_string(device, UID),
            old_rate: None,
            old_format: None,
        };

        // The file's rate on the device: the HAL does not resample for us, so a
        // device without it keeps its own and the song is resampled here (`why`).
        let rate = key.rate as f64;
        let now: f64 = get(device, NOMINAL_RATE, GLOBAL).unwrap_or(0.0);
        let mut why = None;
        if now != rate {
            let has = get_list::<ValueRange>(device, RATES, GLOBAL)
                .unwrap_or_default()
                .iter()
                .any(|r| r.min <= rate && rate <= r.max);
            if !has {
                why = Some(format!("ne joue pas à {} Hz", key.rate));
            } else if let Err(e) = set(device, NOMINAL_RATE, GLOBAL, &rate) {
                why = Some(format!("refuse {} Hz ({e})", key.rate));
            } else {
                out.old_rate = Some(now);
                out.write_left();
                if !settle(|| get::<f64>(device, NOMINAL_RATE, GLOBAL) == Ok(rate)) {
                    why = Some(format!("reste à {} Hz", get::<f64>(device, NOMINAL_RATE, GLOBAL).unwrap_or(0.0)));
                }
            }
        }
        if why.is_some() {
            // Converted anyway: the device as it was, and the others' again.
            if let Some(old) = out.old_rate.take() {
                let _ = set(device, NOMINAL_RATE, GLOBAL, &old);
                settle(|| get::<f64>(device, NOMINAL_RATE, GLOBAL) == Ok(old));
            }
            if out.hogged {
                let _ = set(device, HOG, GLOBAL, &-1i32);
                out.hogged = false;
            }
            out.write_left();
        }

        // An integer physical format as deep as the file, on the first output stream.
        let mut bits = 0;
        // The physical format carries the file's samples unchanged.
        let mut integer = false;
        if let Some(why) = &why {
            let dev_rate = get::<f64>(device, NOMINAL_RATE, GLOBAL).unwrap_or(0.0) as u32;
            if dev_rate == 0 {
                return Err(format!("{name} {why}"));
            }
            let resample = Resample::new(key.rate, dev_rate, key.channels as usize).map_err(|e| format!("{name} : {e}"))?;
            out.resample = Some(Mutex::new(resample));
            out.capacity = (dev_rate as f64 * RING_SECONDS) as usize;
            out.info.sample_rate = dev_rate;
            bits = 32;
        } else if let Some(&stream) = output_streams(device).first() {
            let formats = get_list::<RangedAsbd>(stream, PHYSICAL_FORMATS, GLOBAL).unwrap_or_default();
            let before: Option<Asbd> = get(stream, PHYSICAL_FORMAT, GLOBAL).ok();
            match pick_format(&formats, key) {
                Some(f) => {
                    let same = before.is_some_and(|b| b.bits_per_channel == f.bits_per_channel && b.channels_per_frame == f.channels_per_frame && b.format_flags == f.format_flags && b.sample_rate == f.sample_rate);
                    if same || set(stream, PHYSICAL_FORMAT, GLOBAL, &f).is_ok() {
                        if !same {
                            out.old_format = before.map(|b| (stream, b));
                            out.write_left();
                        }
                        if settle(|| get::<Asbd>(stream, PHYSICAL_FORMAT, GLOBAL).is_ok_and(|a| a.bits_per_channel == f.bits_per_channel)) {
                            bits = f.bits_per_channel;
                            integer = true;
                        }
                    } else {
                        log(format!("{name} : format {} bits refusé", f.bits_per_channel));
                    }
                }
                None => log(format!("{name} : pas de format entier à {} Hz pour {} bits", key.rate, key.bit_depth)),
            }
            if bits == 0 {
                // No integer format (a Mac's own speakers): a 32-bit float one
                // carries up to 24 bits exactly, so the file still arrives as is.
                if let Ok(a) = get::<Asbd>(stream, PHYSICAL_FORMAT, GLOBAL) {
                    bits = a.bits_per_channel;
                    integer = a.format_flags & FLAG_FLOAT != 0 && a.bits_per_channel == 32 && key.bit_depth <= 24;
                }
            }
            if formats.iter().any(|f| f.format.format_flags & FLAG_NON_INTERLEAVED != 0) {
                log(format!("{name} : flux non entrelacé"));
            }
        }
        out.info.bit_depth = bits;
        // Bit-perfect: Kaona alone, at the file's rate, in an integer format that carries its bits.
        out.info.exclusive = out.hogged && integer && bits >= key.bit_depth.min(24);

        let mut id: IoProcId = None;
        // SAFETY: the proc reads `shared` until it is destroyed in Drop, before the Arc goes.
        let r = unsafe { AudioDeviceCreateIOProcID(device, io_proc, Arc::as_ptr(&out.shared) as *mut c_void, &mut id) };
        if r != 0 || id.is_none() {
            return Err(format!("{name} : sortie impossible ({r})"));
        }
        out.proc_id = id;
        let how = match &why {
            Some(why) => format!("{why} → partagé, rééchantillonné"),
            None if out.info.exclusive => "exclusif (bit-perfect)".into(),
            None if out.hogged => "exclusif, format converti".into(),
            None => "partagé".into(),
        };
        log(format!("{name} : {} Hz, {} bits, {how}", out.info.sample_rate, bits));
        Ok(out)
    }

    /// Device frames in the ring.
    fn queued(&self) -> usize {
        self.shared.ring.lock().unwrap_or_else(|e| e.into_inner()).len() / self.shared.channels.max(1)
    }

    /// Source frames the output takes now.
    pub fn available(&self) -> Result<u32, String> {
        let room = self.capacity.saturating_sub(self.queued());
        Ok(match &self.resample {
            Some(r) => {
                let r = r.lock().unwrap_or_else(|e| e.into_inner());
                ((room as f64 / r.ratio) as usize).saturating_sub(r.waiting())
            }
            None => room,
        } as u32)
    }

    /// Source frames written and not yet played.
    pub fn padding(&self) -> u32 {
        let queued = self.queued();
        (match &self.resample {
            Some(r) => {
                let r = r.lock().unwrap_or_else(|e| e.into_inner());
                (queued as f64 / r.ratio) as usize + r.waiting()
            }
            None => queued,
        }) as u32
    }

    /// `data`: `frames` frames of little-endian f32 (`Container::F32`).
    pub fn write(&self, frames: usize, data: &[u8]) -> Result<(), String> {
        let n = (frames * self.shared.channels).min(data.len() / 4);
        let samples = data[..n * 4].chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]));
        match &self.resample {
            Some(r) => {
                let src: Vec<f32> = samples.collect();
                let mut done = Vec::new();
                r.lock().unwrap_or_else(|e| e.into_inner()).push(&src, &mut done);
                self.shared.ring.lock().unwrap_or_else(|e| e.into_inner()).extend(done);
            }
            None => self.shared.ring.lock().unwrap_or_else(|e| e.into_inner()).extend(samples),
        }
        Ok(())
    }

    /// Waits for the device to take some (true), or a second (false: lost).
    pub fn wait(&self) -> bool {
        let ring = self.shared.ring.lock().unwrap_or_else(|e| e.into_inner());
        let (_ring, timeout) = self.shared.tick.wait_timeout(ring, Duration::from_secs(1)).unwrap_or_else(|e| e.into_inner());
        !timeout.timed_out()
    }

    pub fn start(&mut self) -> Result<(), String> {
        if !self.running {
            // SAFETY: the proc id made in `open` for this device.
            let r = unsafe { AudioDeviceStart(self.device, self.proc_id) };
            if r != 0 {
                return Err(format!("démarrage impossible ({r})"));
            }
            self.running = true;
        }
        Ok(())
    }

    /// Stops playing; what is in the ring stays, for a resume.
    pub fn stop(&mut self) {
        if self.running {
            // SAFETY: as in `start`.
            unsafe { AudioDeviceStop(self.device, self.proc_id) };
            self.running = false;
        }
    }

    /// Stops and empties the ring (a seek, another song).
    pub fn flush(&mut self) {
        self.stop();
        self.shared.ring.lock().unwrap_or_else(|e| e.into_inner()).clear();
        if let Some(r) = &self.resample {
            r.lock().unwrap_or_else(|e| e.into_inner()).clear();
        }
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        self.stop();
        if self.proc_id.is_some() {
            // SAFETY: the proc made in `open`; after this the HAL no longer reads `shared`.
            unsafe { AudioDeviceDestroyIOProcID(self.device, self.proc_id) };
            self.proc_id = None;
        }
        // The device as it was: format, rate, then free for the others.
        if let Some((stream, f)) = self.old_format.take() {
            let _ = set(stream, PHYSICAL_FORMAT, GLOBAL, &f);
        }
        if let Some(rate) = self.old_rate.take() {
            let _ = set(self.device, NOMINAL_RATE, GLOBAL, &rate);
        }
        if self.hogged {
            let _ = set(self.device, HOG, GLOBAL, &-1i32);
        }
        self.write_left();
    }
}

impl Output {
    /// Writes down what is to be put back on the device, or forgets it once
    /// nothing is.
    fn write_left(&self) {
        let Some(path) = left_file(&self.uid) else { return };
        let left = Left { uid: self.uid.clone(), rate: self.old_rate, format: self.old_format.map(|(_, f)| f) };
        if left.rate.is_none() && left.format.is_none() {
            let _ = std::fs::remove_file(path);
        } else if let Some(dir) = path.parent() {
            let _ = std::fs::create_dir_all(dir);
            let _ = std::fs::write(path, left.text());
        }
    }
}

// ----- Put back after a crash ------------------------------------------------

/// What Kaona changed on a device, written down while it holds it: a crash
/// skips Drop, and the device would keep the song's rate for every program.
#[derive(Debug, PartialEq)]
struct Left {
    uid: String,
    rate: Option<f64>,
    /// The first output stream's physical format.
    format: Option<Asbd>,
}

impl Left {
    fn text(&self) -> String {
        let mut t = format!("uid={}\n", self.uid);
        if let Some(r) = self.rate {
            t += &format!("rate={r}\n");
        }
        if let Some(f) = self.format {
            t += &format!(
                "format={},{},{},{},{},{},{},{}\n",
                f.sample_rate, f.format_id, f.format_flags, f.bytes_per_packet, f.frames_per_packet, f.bytes_per_frame, f.channels_per_frame, f.bits_per_channel
            );
        }
        t
    }

    fn parse(text: &str) -> Option<Left> {
        let mut left = Left { uid: String::new(), rate: None, format: None };
        for line in text.lines() {
            let Some((k, v)) = line.split_once('=') else { continue };
            match k {
                "uid" => left.uid = v.to_string(),
                "rate" => left.rate = v.parse().ok(),
                "format" => {
                    let n: Vec<&str> = v.split(',').collect();
                    if n.len() != 8 {
                        continue;
                    }
                    let u = |i: usize| n[i].parse::<u32>().ok();
                    left.format = Some(Asbd {
                        sample_rate: n[0].parse().ok()?,
                        format_id: u(1)?,
                        format_flags: u(2)?,
                        bytes_per_packet: u(3)?,
                        frames_per_packet: u(4)?,
                        bytes_per_frame: u(5)?,
                        channels_per_frame: u(6)?,
                        bits_per_channel: u(7)?,
                        reserved: 0,
                    });
                }
                _ => {}
            }
        }
        (!left.uid.is_empty()).then_some(left)
    }
}

/// Shared by the app and Kaona dev: either puts back what the other left.
fn left_dir() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(PathBuf::from(home).join("Library/Application Support/fr.lucasmoreau.kaona.player/coreaudio"))
}

fn left_file(uid: &str) -> Option<PathBuf> {
    if uid.is_empty() {
        return None;
    }
    let name: String = uid.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).collect();
    Some(left_dir()?.join(name))
}

/// One at a time: the launch's and an output's.
static HEALING: Mutex<()> = Mutex::new(());

/// Puts back what a crashed Kaona left on its devices: physical format, then
/// rate. A device held by another program (a second Kaona playing) or
/// unplugged keeps its note for later.
pub fn heal(log: &mut dyn FnMut(String)) {
    let _one = HEALING.lock().unwrap_or_else(|e| e.into_inner());
    let Some(dir) = left_dir() else { return };
    let Ok(entries) = std::fs::read_dir(&dir) else { return };
    let pid = std::process::id() as i32;
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(left) = std::fs::read_to_string(&path).ok().and_then(|t| Left::parse(&t)) else {
            let _ = std::fs::remove_file(&path);
            continue;
        };
        let device = get_list::<ObjectId>(SYSTEM, DEVICES, GLOBAL)
            .unwrap_or_default()
            .into_iter()
            .find(|d| get_string(*d, UID) == left.uid);
        let Some(device) = device else { continue };
        match get::<i32>(device, HOG, GLOBAL) {
            Ok(-1) => {}
            Ok(p) if p == pid => {}
            _ => continue,
        }
        if let (Some(f), Some(&stream)) = (left.format, output_streams(device).first()) {
            let _ = set(stream, PHYSICAL_FORMAT, GLOBAL, &f);
        }
        if let Some(rate) = left.rate {
            if set(device, NOMINAL_RATE, GLOBAL, &rate).is_ok() {
                settle(|| get::<f64>(device, NOMINAL_RATE, GLOBAL) == Ok(rate));
            }
        }
        log(format!("{} : remise comme avant un arrêt brutal ({} Hz)", get_string(device, NAME), left.rate.unwrap_or(0.0)));
        let _ = std::fs::remove_file(&path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ranged(rate: f64, bits: u32, ch: u32, float: bool) -> RangedAsbd {
        RangedAsbd {
            format: Asbd { sample_rate: rate, format_id: LPCM, format_flags: if float { FLAG_FLOAT } else { 4 | 8 }, bits_per_channel: bits, channels_per_frame: ch, ..Default::default() },
            range: ValueRange { min: rate, max: rate },
        }
    }

    #[test]
    fn picks_the_shallowest_integer_format_that_carries_the_file() {
        let formats = [ranged(44100.0, 32, 2, true), ranged(44100.0, 16, 2, false), ranged(44100.0, 24, 2, false), ranged(96000.0, 24, 2, false)];
        let k = |rate, bit_depth| Key { rate, channels: 2, bit_depth };
        assert_eq!(pick_format(&formats, k(44100, 16)).map(|f| f.bits_per_channel), Some(16));
        assert_eq!(pick_format(&formats, k(44100, 24)).map(|f| f.bits_per_channel), Some(24));
        // A lossy file: 24 bits, as on Windows.
        assert_eq!(pick_format(&formats, k(44100, 0)).map(|f| f.bits_per_channel), Some(24));
        assert_eq!(pick_format(&formats, k(96000, 16)).map(|f| f.bits_per_channel), Some(24));
        assert!(pick_format(&formats, k(48000, 16)).is_none());
    }

    /// On the Mac's own output, by hand (`cargo test --lib -- --ignored hears`):
    /// a quiet second at 96 kHz, then the device as it was.
    /// Run from a copy signed with an identifier (`codesign -s - -i …`): the
    /// linker's bare signature makes CoreAudio's analytics crash in
    /// AudioDeviceStart (SecCodeCopySigningInformation), most runs.
    #[test]
    #[ignore]
    fn hears_a_tone_and_gives_the_device_back() {
        let dev = device_of("", &mut |_| {}).unwrap();
        let rate_before: f64 = get(dev, NOMINAL_RATE, GLOBAL).unwrap();
        let key = Key { rate: 96000, channels: 2, bit_depth: 24 };
        let mut log = |l: String| eprintln!("{l}");
        let mut out = Output::open("", key, &mut log).unwrap();
        eprintln!("{:?}", out.info);
        assert_eq!(get::<f64>(dev, NOMINAL_RATE, GLOBAL).unwrap(), 96000.0);
        let mut bytes = Vec::new();
        let samples: Vec<i32> = (0..96000)
            .flat_map(|i| {
                let v = ((i as f64 * 440.0 * std::f64::consts::TAU / 96000.0).sin() * 0.03 * i32::MAX as f64) as i32 & !0xff;
                [v, v]
            })
            .collect();
        convert(out.container, &samples, &mut bytes);
        let mut done = 0;
        out.start().unwrap();
        while done < 96000 {
            assert!(out.wait(), "the device stopped asking");
            let n = (out.available().unwrap() as usize).min(96000 - done);
            out.write(n, &bytes[done * out.block_align..(done + n) * out.block_align]).unwrap();
            done += n;
        }
        while out.padding() > 0 {
            out.wait();
        }
        drop(out);
        assert_eq!(get::<f64>(dev, NOMINAL_RATE, GLOBAL).unwrap(), rate_before);
        assert_eq!(get::<i32>(dev, HOG, GLOBAL).unwrap(), -1);
    }

    #[test]
    fn resamples_to_the_device_rate() {
        // A second of 96 kHz stereo, written in uneven pieces, to 48 kHz.
        let mut r = Resample::new(96_000, 48_000, 2).expect("resampler");
        let src: Vec<f32> = (0..96_000).flat_map(|i| {
            let s = (i as f32 * 440.0 * std::f32::consts::TAU / 96_000.0).sin() * 0.5;
            [s, -s]
        }).collect();
        let mut out = Vec::new();
        for piece in src.chunks(2 * 1000) {
            r.push(piece, &mut out);
        }
        let frames = out.len() / 2 + (r.waiting() as f64 * r.ratio) as usize;
        assert!((47_000..=48_000).contains(&frames), "{frames} frames");
        // The channels stay apart and the level stays.
        let peak = out.chunks(2).skip(1000).map(|f| f[0]).fold(0f32, f32::max);
        assert!((0.45..0.55).contains(&peak), "peak {peak}");
        assert!(out.chunks(2).skip(1000).all(|f| (f[0] + f[1]).abs() < 1e-3));
        r.clear();
        assert_eq!(r.waiting(), 0);
    }

    #[test]
    fn notes_what_to_put_back() {
        let f = ranged(96000.0, 24, 2, false).format;
        let left = Left { uid: "AppleUSBAudioEngine:M-Audio:1".into(), rate: Some(48000.0), format: Some(f) };
        assert_eq!(Left::parse(&left.text()), Some(left));
        let rate_only = Left { uid: "BuiltInSpeakerDevice".into(), rate: Some(44100.0), format: None };
        assert_eq!(Left::parse(&rate_only.text()), Some(rate_only));
        assert_eq!(Left::parse("rate=48000\n"), None);
        assert!(left_file("a:b/c").unwrap().ends_with("a_b_c"));
    }

    #[test]
    fn floats_carry_24_bits_exactly() {
        let s: i32 = 0x7f_ff_ff_00u32 as i32;
        let mut b = Vec::new();
        convert(Container::F32, &[s], &mut b);
        let f = f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        assert_eq!((f as f64 * 2_147_483_648.0) as i64, s as i64);
    }
}
