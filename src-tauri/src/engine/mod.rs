//! Kaona's native audio engine on Windows and macOS, for bit-perfect playback: the
//! page's player element hands its sources over (`native_audio`, the same
//! commands as the phones' engines, src/hosts/native-audio.js) and the engine
//! decodes them (decode.rs, symphonia) and plays them through WASAPI in
//! exclusive mode at the file's own format (out_wasapi.rs), or on a Mac
//! through CoreAudio's HAL in hog mode (out_coreaudio.rs, the same interface),
//! with no mixer, resampling or volume between the file and the device.
//!
//! One thread, "kaona-audio", owns the decoder and the WASAPI client (COM
//! objects stay on the thread that made them). While playing it waits on the
//! device's event and decodes what the device asks for; paused or idle, it
//! sleeps on the command channel. It answers with `native-audio` events
//! (the element's events and state) and `native-audio-devices` (the outputs).
//! What it does goes in audio.log (the app's log folder, last 200 lines).
//!
//! Paused (or at the end) for three seconds, it lets the card go: an exclusive
//! stream silences every other program. The decoder and the place stay; `play`
//! opens the card again in the same format.
//!
//! Gapless: `preload` prepares the next song in a helper thread (source,
//! probe, decoder). At the end of the current one, a song of the same format
//! goes on in the same stream, with no gap; another format reopens the card
//! (a short gap). The page hears `ended`, then loads that song itself: that
//! load is « adopted » (the engine plays it already, see `load_action`).

mod decode;
#[cfg(target_os = "macos")]
mod out_coreaudio;
#[cfg(windows)]
mod out_wasapi;
mod source;

// The device's side: WASAPI on Windows, CoreAudio on a Mac.
#[cfg(target_os = "macos")]
use out_coreaudio as out;
#[cfg(windows)]
use out_wasapi as out;

use std::collections::VecDeque;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use decode::{DecodeError, Decoded, Quality};
use out::{Container, Key, OutInfo, Output};
use source::{HttpBuffer, SourceError};

/// What the page sees, every 250 ms while playing.
const TICK: Duration = Duration::from_millis(250);
/// Bytes a stream must hold ahead of the decoder before a packet is decoded:
/// less, and the device gets silence (`waiting`) rather than a stall.
const READY_BYTES: u64 = 256 * 1024;
/// Paused this long, the card is let go for the other programs.
const RELEASE_AFTER: Duration = Duration::from_secs(3);

// The element's error codes (MediaError).
const MEDIA_ERR_NETWORK: u8 = 2;
const MEDIA_ERR_DECODE: u8 = 3;
const MEDIA_ERR_SRC_NOT_SUPPORTED: u8 = 4;

enum Cmd {
    Load { src: String, headers: Vec<(String, String)> },
    Preload { src: String, headers: Vec<(String, String)> },
    Play,
    Pause,
    Seek(f64),
    Stop,
    Devices,
    SetDevice(String),
}

/// The engine's handle, in Tauri's state: the channel to the audio thread,
/// started on the first command.
#[derive(Default)]
pub struct Engine {
    tx: Mutex<Option<Sender<Cmd>>>,
    volume_noted: AtomicBool,
}

impl Engine {
    pub fn new() -> Self {
        Self::default()
    }

    fn send(&self, app: &AppHandle, cmd: Cmd) {
        let mut tx = self.tx.lock().unwrap_or_else(|e| e.into_inner());
        let cmd = match tx.as_ref() {
            Some(t) => match t.send(cmd) {
                Ok(()) => return,
                Err(mpsc::SendError(cmd)) => {
                    note(app, "le fil audio s'est arrêté, relancé");
                    cmd
                }
            },
            None => cmd,
        };
        let (t, rx) = mpsc::channel();
        let thread_app = app.clone();
        match std::thread::Builder::new().name("kaona-audio".into()).spawn(move || run(thread_app, rx)) {
            Ok(_) => {
                let _ = t.send(cmd);
                *tx = Some(t);
            }
            Err(e) => note(app, &format!("fil audio impossible : {e}")),
        }
    }
}

/// `native_audio` on Windows: the page's command, to the audio thread.
pub fn command(app: &AppHandle, cmd: String, args: Option<Value>) {
    let args = args.unwrap_or(Value::Null);
    let engine = app.state::<Engine>();
    let headers = || {
        args.get("headers")
            .and_then(Value::as_object)
            .map(|m| m.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect())
            .unwrap_or_default()
    };
    let cmd = match cmd.as_str() {
        "load" => {
            let Some(src) = args.get("src").and_then(Value::as_str) else { return };
            Cmd::Load { src: src.to_string(), headers: headers() }
        }
        "preload" => {
            let Some(src) = args.get("src").and_then(Value::as_str).filter(|s| !s.is_empty()) else { return };
            Cmd::Preload { src: src.to_string(), headers: headers() }
        }
        "play" => Cmd::Play,
        "pause" => Cmd::Pause,
        "seek" => Cmd::Seek(args.get("t").and_then(Value::as_f64).unwrap_or(0.0)),
        "stop" => Cmd::Stop,
        "devices" => Cmd::Devices,
        "setDevice" => Cmd::SetDevice(args.get("id").and_then(Value::as_str).unwrap_or("").to_string()),
        // Bit-perfect: the samples go out at 100 %.
        "volume" => {
            if !engine.volume_noted.swap(true, Ordering::Relaxed) {
                note(app, "volume ignoré (bit-perfect, 100 %)");
            }
            return;
        }
        // Crossfades come later: accepted, nothing done.
        "crossfade" => return,
        _ => return,
    };
    engine.send(app, cmd);
}

/// Puts back, at launch, a device a crashed Kaona left at a song's rate.
#[cfg(target_os = "macos")]
pub fn heal(app: AppHandle) {
    std::thread::spawn(move || out::heal(&mut |line| note(&app, &line)));
}

/// One line in audio.log, with the time, its addresses cut to host and path
/// (log_text.rs); the file keeps its last 200 lines.
pub(crate) fn note(app: &AppHandle, what: &str) {
    let Ok(dir) = app.path().app_log_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("audio.log");
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut lines: Vec<String> = std::fs::read_to_string(&path)
        .unwrap_or_default()
        .lines()
        .map(str::to_owned)
        .collect();
    lines.push(format!("{secs} {}", crate::log_text::short(what)));
    let keep = lines.len().saturating_sub(200);
    if let Ok(mut f) = std::fs::File::create(&path) {
        let _ = f.write_all((lines[keep..].join("\n") + "\n").as_bytes());
    }
}

/// A source as the log shows it: the path, or the address without its query.
fn shown(src: &str) -> String {
    if let Some(p) = source::path_of(src) {
        return p.display().to_string();
    }
    match tauri::Url::parse(src) {
        Ok(u) => format!("{}://{}{}", u.scheme(), u.host_str().unwrap_or(""), u.path()),
        Err(_) => "?".into(),
    }
}

// The thread's scheduling class for audio (MMCSS): an exclusive buffer is a
// few milliseconds, the thread must wake on time. (A Mac's IO proc runs on
// CoreAudio's own real-time thread, behind a half-second ring.)
#[cfg(windows)]
#[link(name = "avrt")]
extern "system" {
    fn AvSetMmThreadCharacteristicsW(task: *const u16, index: *mut u32) -> *mut std::ffi::c_void;
}

#[cfg(windows)]
fn pro_audio() {
    let task: Vec<u16> = "Pro Audio\0".encode_utf16().collect();
    let mut index = 0u32;
    // SAFETY: a NUL-terminated name and a live u32; the handle is left to the thread's end.
    unsafe { AvSetMmThreadCharacteristicsW(task.as_ptr(), &mut index) };
}

struct Track {
    src: String,
    dec: Decoded,
    buffer: Option<HttpBuffer>,
    quality: Quality,
    /// The file frame of the next frame written to the device.
    next_frame: u64,
    /// Decoded samples not yet written, from `fifo_off`.
    fifo: Vec<i32>,
    fifo_off: usize,
    eof: bool,
    /// Silence written after the end: once the buffer holds only that, the song is over.
    silence: u64,
    /// The stream ran dry: silence instead (`waiting`).
    stalled: bool,
    ended: bool,
    ready: u8,
}

impl Track {
    fn key(&self) -> Key {
        Key { rate: self.dec.rate, channels: self.dec.channels as u16, bit_depth: self.quality.bit_depth }
    }

    /// Every decoded sample written: what follows is silence.
    fn drained(&self) -> bool {
        self.eof && self.fifo_off >= self.fifo.len()
    }
}

/// `src` opened and probed, at its first frame: what `load` and the preload
/// thread make. Else the element's error code and the log's line.
fn open_track(src: &str, headers: &[(String, String)]) -> Result<Track, (u8, String)> {
    let opened = source::open(src, headers).map_err(|e| {
        let code = match e {
            SourceError::Network(_) => MEDIA_ERR_NETWORK,
            SourceError::Unsupported(_) => MEDIA_ERR_SRC_NOT_SUPPORTED,
        };
        (code, format!("source illisible {} : {e}", shown(src)))
    })?;
    let dec = match Decoded::open(opened.media, opened.ext.as_deref(), opened.mime.as_deref()) {
        Ok(d) if d.rate > 0 && d.channels > 0 => d,
        Ok(_) => return Err((MEDIA_ERR_SRC_NOT_SUPPORTED, format!("format sans fréquence ni canaux : {}", shown(src)))),
        Err(e) => {
            let code = match e {
                DecodeError::Unsupported(_) => MEDIA_ERR_SRC_NOT_SUPPORTED,
                DecodeError::Decode(_) => MEDIA_ERR_DECODE,
                DecodeError::Io(_) => MEDIA_ERR_NETWORK,
            };
            return Err((code, format!("décodage impossible {} : {e}", shown(src))));
        }
    };
    let quality = dec.quality.clone();
    Ok(Track {
        src: src.to_string(),
        dec,
        buffer: opened.buffer,
        quality,
        next_frame: 0,
        fifo: Vec::new(),
        fifo_off: 0,
        eof: false,
        silence: 0,
        stalled: false,
        ended: false,
        ready: 1,
    })
}

/// A track as the log shows it: its source and format.
fn described(tr: &Track) -> String {
    let q = &tr.quality;
    format!(
        "{} : {} {}/{} {} canaux{}",
        shown(&tr.src),
        q.codec,
        q.bit_depth,
        q.sample_rate,
        q.channels,
        q.kbps.map(|k| format!(" {k} kb/s")).unwrap_or_default()
    )
}

/// Appends up to `frames` frames of the song to `bytes`, in the device's
/// container: the frames taken (fewer at its end or its stream not ready),
/// and the decoder's error if it failed.
fn take(track: &mut Track, container: Container, frames: usize, bytes: &mut Vec<u8>) -> (usize, Option<DecodeError>) {
    let ch = track.dec.channels.max(1);
    let mut done = 0;
    track.stalled = false;
    while done < frames {
        let have = (track.fifo.len() - track.fifo_off) / ch;
        if have > 0 {
            let n = have.min(frames - done);
            out::convert(container, &track.fifo[track.fifo_off..track.fifo_off + n * ch], bytes);
            track.fifo_off += n * ch;
            track.next_frame += n as u64;
            done += n;
            continue;
        }
        if track.eof {
            break;
        }
        if track.buffer.as_ref().is_some_and(|b| !b.ready(READY_BYTES)) {
            track.stalled = true;
            break;
        }
        match track.dec.next() {
            Ok(Some(s)) => {
                track.fifo.clear();
                track.fifo.extend_from_slice(s);
                track.fifo_off = 0;
            }
            Ok(None) => track.eof = true,
            Err(e) => {
                track.eof = true;
                return (done, Some(e));
            }
        }
    }
    (done, None)
}

/// Silence for the frames not taken, then the period to the device.
fn finish(track: &mut Track, out: &Output, frames: usize, done: usize, bytes: &mut Vec<u8>) -> Result<(), String> {
    let rest = frames - done;
    if rest > 0 {
        bytes.resize(bytes.len() + rest * out.block_align, 0);
        if track.eof {
            track.silence += rest as u64;
        }
    }
    out.write(frames, bytes)
}

/// Writes `frames` frames to the device: the song's samples, then silence if
/// the song is over or its stream not ready.
fn fill(track: &mut Track, out: &Output, frames: usize, bytes: &mut Vec<u8>) -> Result<(), DecodeError> {
    bytes.clear();
    let (done, failed) = take(track, out.container, frames, bytes);
    finish(track, out, frames, done, bytes).map_err(|e| DecodeError::Io(format!("sortie : {e}")))?;
    failed.map_or(Ok(()), Err)
}

/// What a `load` does.
#[derive(Debug, PartialEq, Eq)]
enum LoadAction {
    /// The song the engine went on to by itself (gapless), the page catching
    /// up: it plays on where it is, the page gets the usual answer.
    Adopt,
    /// The song prepared for later: its decoder, ready, is used.
    Prepared,
    /// Opened from its start.
    Open,
}

fn load_action(src: &str, current: Option<&str>, adopted: Option<&str>, prepared: Option<&str>) -> LoadAction {
    if src.is_empty() {
        LoadAction::Open
    } else if adopted == Some(src) && current == Some(src) {
        LoadAction::Adopt
    } else if prepared == Some(src) {
        LoadAction::Prepared
    } else {
        LoadAction::Open
    }
}

/// Whether a `preload` prepares `src`: the page sends the same one again
/// and again, it is prepared once.
fn preload_wanted(src: &str, preparing: Option<&str>, prepared: Option<&str>) -> bool {
    preparing != Some(src) && prepared != Some(src)
}

/// What the end of a song does, by the format of the output it plays in and
/// of the song prepared next, if any.
#[derive(Debug, PartialEq, Eq)]
enum EndAction {
    /// Same format: the next song's frames follow in the same stream, no gap.
    Join,
    /// Another format: the output is reopened for it (a short gap).
    Reopen,
    /// Nothing waits: `ended`.
    End,
}

fn end_action(current: Key, next: Option<Key>) -> EndAction {
    match next {
        None => EndAction::End,
        Some(k) if k == current => EndAction::Join,
        Some(_) => EndAction::Reopen,
    }
}

/// When the output is let go: `RELEASE_AFTER` after the engine stopped
/// playing with it open (paused, or at the end). None while playing, or
/// with no output.
fn release_at(playing: bool, out_open: bool, idle_since: &mut Option<Instant>, now: Instant) -> Option<Instant> {
    if playing || !out_open {
        *idle_since = None;
        return None;
    }
    Some(*idle_since.get_or_insert(now) + RELEASE_AFTER)
}

/// The preload thread's answer, for the preload `gen`.
struct Prepared {
    gen: u64,
    track: Result<Track, (u8, String)>,
}

struct Player {
    app: AppHandle,
    track: Option<Track>,
    out: Option<Output>,
    /// The output last opened: what the badge keeps showing once it is let go.
    last_out: Option<OutInfo>,
    /// Let go after a pause (the log says when it opens again).
    released: bool,
    /// Since when the engine is not playing with the output open.
    idle_since: Option<Instant>,
    playing: bool,
    /// The output asked for ('' = Windows' default).
    device: String,
    last_tick: Instant,
    last_reopen: Option<Instant>,
    bytes: Vec<u8>,
    /// The next song, ready (gapless).
    next: Option<Track>,
    /// The preload under way: its number and source.
    preparing: Option<(u64, String)>,
    gen: u64,
    ready_tx: Sender<Prepared>,
    /// The song the engine went on to by itself, until the page loads it.
    adopted: Option<String>,
}

fn run(app: AppHandle, rx: Receiver<Cmd>) {
    #[cfg(windows)]
    {
        let _ = wasapi::initialize_mta();
        pro_audio();
    }
    let (ready_tx, ready_rx) = mpsc::channel();
    let mut p = Player {
        app,
        track: None,
        out: None,
        last_out: None,
        released: false,
        idle_since: None,
        playing: false,
        device: String::new(),
        last_tick: Instant::now(),
        last_reopen: None,
        bytes: Vec::new(),
        next: None,
        preparing: None,
        gen: 0,
        ready_tx,
        adopted: None,
    };
    let mut queue: VecDeque<Cmd> = VecDeque::new();
    loop {
        if !p.playing && queue.is_empty() {
            // Paused with the card held: it is let go after a while.
            match release_at(p.playing, p.out.is_some(), &mut p.idle_since, Instant::now()) {
                Some(at) => match rx.recv_timeout(at.saturating_duration_since(Instant::now())) {
                    Ok(c) => queue.push_back(c),
                    Err(RecvTimeoutError::Timeout) => p.release(),
                    Err(RecvTimeoutError::Disconnected) => return,
                },
                None => match rx.recv() {
                    Ok(c) => queue.push_back(c),
                    Err(_) => return,
                },
            }
        }
        loop {
            match rx.try_recv() {
                Ok(c) => queue.push_back(c),
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) if p.playing || !queue.is_empty() => break,
                Err(TryRecvError::Disconnected) => return,
            }
        }
        while let Ok(r) = ready_rx.try_recv() {
            p.prepared(r);
        }
        while let Some(c) = queue.pop_front() {
            // Skipping through songs: a load another load (or a stop) follows is not opened.
            if matches!(c, Cmd::Load { .. }) && queue.iter().any(|n| matches!(n, Cmd::Load { .. } | Cmd::Stop)) {
                continue;
            }
            p.handle(c);
        }
        if p.playing {
            p.idle_since = None;
            p.render();
        }
    }
}

impl Player {
    fn note(&self, what: &str) {
        note(&self.app, what);
    }

    /// The position heard now in `tr`: what was written, less what waits in the device.
    fn position_of(&self, tr: &Track) -> f64 {
        let rate = tr.dec.rate.max(1) as f64;
        if tr.ended {
            return tr.dec.duration.unwrap_or(tr.next_frame as f64 / rate);
        }
        let queued = self.out.as_ref().map_or(0, |o| (o.padding() as u64).saturating_sub(tr.silence));
        tr.next_frame.saturating_sub(queued) as f64 / rate
    }

    fn position(&self) -> f64 {
        self.track.as_ref().map_or(0.0, |tr| self.position_of(tr))
    }

    /// A message about `tr`.
    fn emit_track(&self, tr: &Track, types: &[&str]) {
        let mut quality = tr.quality.clone();
        // Let go after a pause: the output it will open again.
        quality.out = self.out.as_ref().map(|o| o.info.clone()).or_else(|| self.last_out.clone());
        let payload = json!({
            "src": tr.src,
            "t": self.position_of(tr),
            "d": tr.dec.duration,
            "ready": tr.ready,
            "types": types,
            "ended": tr.ended,
            "quality": quality,
        });
        let _ = self.app.emit("native-audio", payload);
    }

    /// A message about the current track.
    fn emit(&self, types: &[&str]) {
        if let Some(tr) = &self.track {
            self.emit_track(tr, types);
        }
    }

    /// The element's answer to a load, for a track that plays already.
    fn announce(&self) {
        self.emit(&["loadstart"]);
        self.emit(&["loadedmetadata", "durationchange"]);
        self.emit(&["canplay"]);
        if self.playing {
            self.emit(&["play", "playing"]);
        }
    }

    /// A message about a source that has no track (yet): loading, or failed.
    fn emit_bare(&self, src: &str, types: &[&str], error: Option<u8>) {
        let mut payload = json!({ "src": src, "t": 0.0, "d": null, "ready": 0, "types": types, "ended": false });
        if let Some(code) = error {
            payload["error"] = json!(code);
        }
        let _ = self.app.emit("native-audio", payload);
    }

    fn handle(&mut self, cmd: Cmd) {
        match cmd {
            Cmd::Load { src, headers } => self.load(src, &headers),
            Cmd::Preload { src, headers } => self.preload(src, headers),
            Cmd::Play => self.play(),
            Cmd::Pause => {
                if let Some(o) = self.out.as_mut() {
                    o.stop();
                }
                self.playing = false;
                self.emit(&["pause"]);
            }
            Cmd::Seek(t) => {
                if self.track.is_some() {
                    let playing = self.playing;
                    self.restart_at(t, playing);
                    self.emit(&["timeupdate", "seeked"]);
                }
            }
            Cmd::Stop => {
                self.playing = false;
                self.track = None;
                self.adopted = None;
                self.drop_next();
                // The device is free again for other programs.
                self.out = None;
            }
            Cmd::Devices => {
                let list = out::devices().unwrap_or_else(|e| {
                    self.note(&format!("liste des sorties impossible : {e}"));
                    Vec::new()
                });
                let _ = self.app.emit("native-audio-devices", list);
            }
            Cmd::SetDevice(id) => {
                if id == self.device {
                    return;
                }
                self.note(&format!("sortie choisie : {}", if id.is_empty() { "par défaut" } else { &id }));
                self.device = id;
                if self.out.is_none() {
                    return;
                }
                let t = self.position();
                let playing = self.playing;
                self.out = None;
                if self.track.is_some() {
                    self.restart_at(t, playing);
                    self.emit(&["timeupdate"]);
                }
            }
        }
    }

    fn fail(&mut self, code: u8) {
        if let Some(o) = self.out.as_mut() {
            o.flush();
        }
        self.playing = false;
        self.adopted = None;
        if let Some(tr) = &self.track {
            let src = tr.src.clone();
            self.track = None;
            self.emit_bare(&src, &["error"], Some(code));
        }
    }

    /// The output for `key` on the chosen device, reopened if the format or
    /// the device changed (a short silence between songs of other formats).
    fn ensure_output(&mut self, key: Key) -> Result<(), String> {
        if self.out.as_ref().is_some_and(|o| o.key == key && o.device_id == self.device) {
            return Ok(());
        }
        // Released first: an exclusive client holds the device.
        self.out = None;
        let app = self.app.clone();
        let out = Output::open(&self.device, key, &mut |line| note(&app, &line))?;
        self.last_out = Some(out.info.clone());
        self.out = Some(out);
        if std::mem::take(&mut self.released) {
            self.note("sortie rouverte");
        }
        Ok(())
    }

    /// Paused a while: the card goes back to the other programs. The decoder
    /// stays, at the place heard (what the device still held is decoded again).
    fn release(&mut self) {
        if self.playing || self.out.is_none() {
            return;
        }
        let t = self.position();
        self.out = None;
        self.idle_since = None;
        self.released = true;
        if self.track.as_ref().is_some_and(|tr| !tr.ended) {
            self.restart_at(t, false);
        }
        self.note("sortie libérée après pause");
    }

    /// The next song, prepared in a thread of its own while this one plays.
    fn preload(&mut self, src: String, headers: Vec<(String, String)>) {
        if !preload_wanted(&src, self.preparing.as_ref().map(|(_, s)| s.as_str()), self.next.as_ref().map(|t| t.src.as_str())) {
            return;
        }
        self.next = None;
        self.gen += 1;
        let gen = self.gen;
        self.preparing = Some((gen, src.clone()));
        let tx = self.ready_tx.clone();
        let spawned = std::thread::Builder::new().name("kaona-preload".into()).spawn(move || {
            let track = open_track(&src, &headers);
            let _ = tx.send(Prepared { gen, track });
        });
        if let Err(e) = spawned {
            self.preparing = None;
            self.note(&format!("préparation impossible : {e}"));
        }
    }

    /// The preload thread's answer: kept if still wanted.
    fn prepared(&mut self, r: Prepared) {
        if self.preparing.as_ref().map(|(g, _)| *g) != Some(r.gen) {
            return;
        }
        self.preparing = None;
        match r.track {
            Ok(mut tr) => {
                tr.ready = 4;
                self.note(&format!("préparé {}", described(&tr)));
                self.next = Some(tr);
            }
            Err((_, line)) => self.note(&format!("préparation : {line}")),
        }
    }

    fn drop_next(&mut self) {
        self.next = None;
        self.preparing = None;
    }

    fn load(&mut self, src: String, headers: &[(String, String)]) {
        let action = load_action(
            &src,
            self.track.as_ref().map(|t| t.src.as_str()),
            self.adopted.as_deref(),
            self.next.as_ref().map(|t| t.src.as_str()),
        );
        if action == LoadAction::Adopt {
            // The page catching up with the song the engine went on to: it
            // plays on (the `play` that follows changes nothing).
            self.adopted = None;
            self.announce();
            return;
        }
        if let Some(o) = self.out.as_mut() {
            o.flush();
        }
        self.playing = false;
        self.track = None;
        self.adopted = None;
        self.emit_bare(&src, &["loadstart"], None);
        let track = match self.next.take() {
            Some(t) if action == LoadAction::Prepared => {
                self.preparing = None;
                t
            }
            _ => {
                self.drop_next();
                match open_track(&src, headers) {
                    Ok(t) => t,
                    Err((code, line)) => {
                        self.note(&line);
                        self.emit_bare(&src, &["error"], Some(code));
                        return;
                    }
                }
            }
        };
        self.note(&format!("lecture {}", described(&track)));
        let key = track.key();
        self.track = Some(track);
        if let Err(e) = self.ensure_output(key) {
            self.note(&format!("sortie impossible : {e}"));
            self.fail(MEDIA_ERR_SRC_NOT_SUPPORTED);
            return;
        }
        self.emit(&["loadedmetadata", "durationchange"]);
        if let Some(tr) = self.track.as_mut() {
            tr.ready = 4;
        }
        self.emit(&["canplay"]);
    }

    /// Fills the device's buffer and starts it.
    fn start(&mut self) -> Result<(), String> {
        let (Some(tr), Some(out)) = (self.track.as_mut(), self.out.as_mut()) else { return Err("rien à jouer".into()) };
        // A buffer kept through a pause plays on; an empty one is filled first.
        if out.padding() == 0 {
            let frames = out.available()? as usize;
            fill(tr, out, frames, &mut self.bytes).map_err(|e| e.to_string())?;
        }
        out.start()?;
        self.last_tick = Instant::now();
        Ok(())
    }

    fn play(&mut self) {
        let Some(tr) = &self.track else { return };
        if self.playing {
            return;
        }
        if tr.ended {
            self.restart_at(0.0, false);
        }
        let key = self.track.as_ref().map(Track::key).expect("track");
        if let Err(e) = self.ensure_output(key) {
            self.note(&format!("sortie impossible : {e}"));
            self.fail(MEDIA_ERR_SRC_NOT_SUPPORTED);
            return;
        }
        if let Err(e) = self.start() {
            self.note(&format!("démarrage impossible : {e}"));
            self.fail(MEDIA_ERR_DECODE);
            return;
        }
        self.playing = true;
        self.emit(&["play", "playing"]);
    }

    /// The song prepared next starts once the one before has ended: in the
    /// same output if it has its format, else in one reopened for it.
    fn begin(&mut self, next: Track) {
        let key = next.key();
        let reopen = self.out.as_ref().map_or(EndAction::Reopen, |o| end_action(o.key, Some(key))) == EndAction::Reopen;
        self.note(&format!(
            "{} {}",
            if reopen { "enchaîné, autre format (sortie rouverte, court blanc) :" } else { "enchaîné après un blanc :" },
            described(&next)
        ));
        if let Some(o) = self.out.as_mut() {
            o.flush();
        }
        self.track = Some(next);
        self.adopted = self.track.as_ref().map(|t| t.src.clone());
        if let Err(e) = self.ensure_output(key) {
            self.note(&format!("sortie impossible : {e}"));
            self.fail(MEDIA_ERR_SRC_NOT_SUPPORTED);
            return;
        }
        if let Err(e) = self.start() {
            self.note(&format!("démarrage impossible : {e}"));
            self.fail(MEDIA_ERR_DECODE);
            return;
        }
        self.playing = true;
        self.announce();
    }

    /// Goes to `t` (a seek, another device, the device lost): the buffer
    /// emptied, the decoder moved, playing again if `play`.
    fn restart_at(&mut self, t: f64, play: bool) {
        if let Some(o) = self.out.as_mut() {
            o.flush();
        }
        self.playing = false;
        let Some(tr) = self.track.as_mut() else { return };
        let t = match tr.dec.duration {
            Some(d) => t.clamp(0.0, d),
            None => t.max(0.0),
        };
        match tr.dec.seek(t) {
            Ok(frame) => tr.next_frame = frame,
            Err(e) => {
                let line = format!("déplacement à {t:.1} s impossible : {e}");
                self.note(&line);
            }
        }
        let Some(tr) = self.track.as_mut() else { return };
        tr.fifo.clear();
        tr.fifo_off = 0;
        tr.eof = false;
        tr.silence = 0;
        tr.stalled = false;
        tr.ended = false;
        if !play {
            return;
        }
        let key = tr.key();
        let started = self.ensure_output(key).and_then(|()| self.start());
        match started {
            Ok(()) => self.playing = true,
            Err(e) => {
                self.note(&format!("reprise impossible : {e}"));
                self.emit(&["pause"]);
            }
        }
    }

    /// The output stopped answering (unplugged, taken): reopened once in a
    /// while at the same place, else paused.
    fn lost(&mut self, why: &str) {
        self.note(&format!("sortie perdue ({why})"));
        let t = self.position();
        self.out = None;
        self.playing = false;
        let retry = self.last_reopen.map_or(true, |at| at.elapsed() > Duration::from_secs(2));
        if retry && self.track.is_some() {
            self.last_reopen = Some(Instant::now());
            self.restart_at(t, true);
            // Not reopened: restart_at said `pause`.
            if self.playing {
                self.emit(&["timeupdate"]);
            }
            return;
        }
        self.emit(&["pause"]);
    }

    /// One device period: wait for its event, write what it asks. At the
    /// song's last frame, the next one prepared in the same format follows
    /// in the same period.
    fn render(&mut self) {
        let Some(out) = self.out.as_ref() else {
            self.playing = false;
            return;
        };
        if !out.wait() {
            self.lost("plus d'appel du périphérique");
            return;
        }
        let frames = match out.available() {
            Ok(n) => n as usize,
            Err(e) => {
                self.lost(&e);
                return;
            }
        };
        let (container, out_key) = (out.container, out.key);
        let Some(tr) = self.track.as_mut() else {
            self.playing = false;
            return;
        };
        let was_stalled = tr.stalled;
        self.bytes.clear();
        let (mut done, mut failed) = take(tr, container, frames, &mut self.bytes);
        // Gapless: the next song's first frames right after this one's last.
        let mut joined = None;
        if done < frames && failed.is_none() && tr.eof && !tr.stalled && end_action(out_key, self.next.as_ref().map(Track::key)) == EndAction::Join {
            if let Some(next) = self.next.take() {
                let mut old = std::mem::replace(tr, next);
                old.ended = true;
                joined = Some(old);
                let (more, f) = take(tr, container, frames - done, &mut self.bytes);
                done += more;
                failed = f;
            }
        }
        let Some(out) = self.out.as_ref() else { return };
        let written = finish(tr, out, frames, done, &mut self.bytes);
        let (stalled, over) = (tr.stalled, tr.drained() && tr.silence > 0 && tr.silence >= out.padding() as u64);
        // Told once the period is written: the device does not wait for the page.
        if let Some(old) = joined {
            self.adopted = self.track.as_ref().map(|t| t.src.clone());
            self.emit_track(&old, &["timeupdate", "pause", "ended"]);
            if let Some(tr) = &self.track {
                self.note(&format!("enchaîné sans blanc : {}", described(tr)));
            }
            self.announce();
        }
        if let Err(e) = written {
            self.lost(&format!("sortie : {e}"));
            return;
        }
        if let Some(e) = failed {
            let src = self.track.as_ref().map(|t| shown(&t.src)).unwrap_or_default();
            self.note(&format!("lecture interrompue {src} : {e}"));
            let code = if matches!(e, DecodeError::Io(_)) { MEDIA_ERR_NETWORK } else { MEDIA_ERR_DECODE };
            self.fail(code);
            return;
        }
        if over {
            if let Some(o) = self.out.as_mut() {
                o.stop();
            }
            self.playing = false;
            if let Some(tr) = self.track.as_mut() {
                tr.ended = true;
            }
            self.emit(&["timeupdate", "pause", "ended"]);
            // Prepared too late to join, or in another format.
            if let Some(next) = self.next.take() {
                self.begin(next);
            }
            return;
        }
        if stalled && !was_stalled {
            self.emit(&["waiting"]);
        } else if was_stalled && !stalled {
            self.emit(&["playing"]);
        }
        if self.last_tick.elapsed() >= TICK {
            self.last_tick = Instant::now();
            self.emit(&["timeupdate"]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn http_wav_decodes_and_seeks() {
        // 2 s of 16-bit stereo at 48 kHz, over HTTP with ranges (~375 kB).
        let wav = decode::tests::wav16(48000, 2, 96000);
        let len = wav.len() as u64;
        let url = source::tests::serve(wav, true);
        let opened = source::open(&url, &[]).unwrap();
        let mut d = Decoded::open(opened.media, opened.ext.as_deref(), opened.mime.as_deref()).unwrap();
        assert_eq!(d.quality.codec, "WAV");
        assert_eq!(d.quality.sample_rate, 48000);
        assert_eq!(d.quality.bit_depth, 16);
        assert_eq!(d.quality.kbps, Some((len as f64 * 8.0 / 2.0 / 1000.0).round() as u32));
        assert_eq!(d.duration, Some(2.0));
        assert_eq!(d.seek(1.5).unwrap(), 72000);
        let mut frames = 0u32;
        let mut first = true;
        while let Some(s) = d.next().unwrap() {
            if first {
                assert_eq!(s[0], (decode::tests::sample(72000, 0) as i32) << 16);
                first = false;
            }
            frames += (s.len() / 2) as u32;
        }
        assert_eq!(frames, 24000);
    }

    #[test]
    fn logged_sources_hide_tokens() {
        assert_eq!(shown("https://nas.example/Audio/1/stream?static=true&api_key=secret"), "https://nas.example/Audio/1/stream");
        assert_eq!(shown("http://asset.localhost/E%3A%5Ca.flac"), r"E:\a.flac");
    }

    #[test]
    fn a_server_that_does_not_answer_is_logged_by_its_host_and_path() {
        // A port nobody listens on any more.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let src = format!("http://alice:invented@127.0.0.1:{port}/Audio/12/stream?static=true&api_key=invented#k=invented");
        let Err((code, line)) = open_track(&src, &[]) else { panic!("nobody answers") };
        assert_eq!(code, MEDIA_ERR_NETWORK);
        // Before the log's own cut (log_text.rs) already.
        assert!(line.starts_with("source illisible http://127.0.0.1/Audio/12/stream : serveur injoignable"), "{line}");
        for part in ["?", "@", "#", "alice", "api_key", "invented"] {
            assert!(!line.contains(part), "{part}: {line}");
        }
    }

    #[test]
    fn loads_adopt_only_the_song_gone_on_to() {
        let (a, b) = ("http://nas/a", "http://nas/b");
        // The engine went on to b by itself: the page's load of b is adopted.
        assert_eq!(load_action(b, Some(b), Some(b), None), LoadAction::Adopt);
        // Another song: opened, b stops.
        assert_eq!(load_action(a, Some(b), Some(b), None), LoadAction::Open);
        // b loaded again once adopted (the page's own reload): from its start.
        assert_eq!(load_action(b, Some(b), None, None), LoadAction::Open);
        // The prepared song chosen before the end: its decoder is used.
        assert_eq!(load_action(b, Some(a), None, Some(b)), LoadAction::Prepared);
        assert_eq!(load_action(a, Some(a), None, Some(b)), LoadAction::Open);
        assert_eq!(load_action("", Some(b), Some(b), Some(b)), LoadAction::Open);
    }

    #[test]
    fn a_preload_sent_again_is_prepared_once() {
        let (b, c) = ("http://nas/b", "http://nas/c");
        assert!(preload_wanted(b, None, None));
        assert!(!preload_wanted(b, Some(b), None), "under way");
        assert!(!preload_wanted(b, None, Some(b)), "ready");
        // The queue's next changed: the new one is prepared.
        assert!(preload_wanted(c, Some(b), None));
        assert!(preload_wanted(c, None, Some(b)));
    }

    #[test]
    fn the_end_joins_only_the_same_format() {
        let k = |rate, channels, bit_depth| Key { rate, channels, bit_depth };
        let cur = k(96000, 2, 24);
        assert_eq!(end_action(cur, None), EndAction::End);
        assert_eq!(end_action(cur, Some(k(96000, 2, 24))), EndAction::Join);
        assert_eq!(end_action(cur, Some(k(44100, 2, 24))), EndAction::Reopen, "another rate");
        assert_eq!(end_action(cur, Some(k(96000, 2, 16))), EndAction::Reopen, "another depth");
        assert_eq!(end_action(cur, Some(k(96000, 1, 24))), EndAction::Reopen, "another layout");
        // Two MP3s (no depth, decoded to full scale) at the same rate join.
        assert_eq!(end_action(k(44100, 2, 0), Some(k(44100, 2, 0))), EndAction::Join);
    }

    #[test]
    fn the_output_goes_three_seconds_after_the_pause() {
        let t0 = Instant::now();
        let mut since = None;
        // Playing, or no output: nothing to let go.
        assert_eq!(release_at(true, true, &mut since, t0), None);
        assert_eq!(release_at(false, false, &mut since, t0), None);
        // Paused with the output open: three seconds from the first wait.
        assert_eq!(release_at(false, true, &mut since, t0), Some(t0 + RELEASE_AFTER));
        // Commands in between do not push it back.
        assert_eq!(release_at(false, true, &mut since, t0 + Duration::from_secs(2)), Some(t0 + RELEASE_AFTER));
        // Played again: a later pause counts from its own start.
        assert_eq!(release_at(true, true, &mut since, t0 + Duration::from_secs(4)), None);
        let t5 = t0 + Duration::from_secs(5);
        assert_eq!(release_at(false, true, &mut since, t5), Some(t5 + RELEASE_AFTER));
    }

    #[test]
    fn a_song_ends_on_its_last_frame_and_the_next_goes_on_from_its_first() {
        // Two songs of 1000 and 3000 frames, 16-bit stereo at 48 kHz.
        // Files (an HTTP stream this short could still be filling: `waiting`).
        let file = |name: &str, frames| {
            let path = std::env::temp_dir().join(format!("kaona-gapless-{}-{name}.wav", std::process::id()));
            std::fs::write(&path, decode::tests::wav16(48000, 2, frames)).unwrap();
            let src = tauri::Url::from_file_path(&path).unwrap().to_string();
            (open_track(&src, &[]).unwrap(), path)
        };
        let ((mut a, pa), (mut b, pb)) = (file("a", 1000), file("b", 3000));
        assert_eq!(end_action(a.key(), Some(b.key())), EndAction::Join);
        let mut bytes = Vec::new();
        let (done, failed) = take(&mut a, Container::I16, 1500, &mut bytes);
        assert!(failed.is_none());
        assert_eq!(done, 1000, "a gives all its frames, no more");
        assert!(a.drained() && !a.stalled);
        let (more, _) = take(&mut b, Container::I16, 500, &mut bytes);
        assert_eq!(more, 500);
        assert_eq!(bytes.len(), 1500 * 4, "one period, no silence between");
        // b's first sample right after a's last.
        assert_eq!(i16::from_le_bytes([bytes[4000], bytes[4001]]), decode::tests::sample(0, 0));
        assert_eq!(b.next_frame, 500);
        drop((a, b));
        let _ = (std::fs::remove_file(pa), std::fs::remove_file(pb));
    }
}
