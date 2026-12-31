// ─── « Préparer en 60 i/s » : a film rendered ahead of time at 1080p 59.94 (Windows, Nvidia) ────────────────────
//
// The live Mode Smooth (mpv.rs, smooth_local_*) interpolates while the film plays: fluid as long as the card is
// free. A prepared copy plays anywhere without a filter. One job = one film, cut into chunks of ~5 minutes:
//
//   ffmpeg   (decode on the card (NVDEC) from the chunk's first source frame, -frames:v count+1, scale_cuda to fit
//             1920x1080, 10 bits for a 10-bit source)
//     │ y4m
//   vspipe prepare60.vpy  (RIFE v4.6, the live mode's TensorRT engine; scene cuts repeat the source picture)
//     │ y4m 59.94
//   ffmpeg   (hevc_nvenc main10, no B-frames, raw Annex-B: c00000.hevc …)
//
// then the assembly: the chunks, end to end, through the HDR10 SEI writer (below) into one ffmpeg that copies
// every audio and subtitle track, the chapters, the attachments (ASS fonts) and the tags from the original, into
// a Matroska file. Why so:
// - Chunks: a pause, a quit or a reboot loses at most the chunk being made (resumed from the next one). Chunk
//   lengths are multiples of the rate ratio's denominator (24000/1001 → 60000/1001 = 5/2: even counts), so that
//   each chunk has an exact number of output frames and the chunks put end to end are one even 59.94 stream.
//   Each chunk reads one source frame more than it owns (the next one's first), so that its last interval is
//   interpolated too.
// - The y4m pipe carries no HDR side data: MaxCLL/MaxFALL and the mastering display are read from the original by
//   ffprobe and written back as prefix SEI before every IRAP picture (the same messages x265 writes). Dolby Vision
//   8.1: its HDR10 base layer is interpolated, the copy has no RPU and no DV record (NVENC writes plain HEVC).
//   Profile 5 has no HDR10 base: refused, as in the live mode.
// - No B-frames: raw Annex-B has no timestamps, ffmpeg can only number the frames in decode order. Without
//   reordering, decode order is display order (tried on 24 Nov.: NVENC p6 at 12 Mbit/s is plenty for 1080p60).
// - The video's start relative to the file (some films start their picture a few ms after the sound) is put back
//   with -itsoffset: the copied tracks keep their own timestamps.
//
// Nothing here needs Tauri: probe → plan → run, used by the app's queue (the commands at the bottom) and by
// examples/prepare60.rs (trials on a real film).

use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const SCRIPT: &str = include_str!("prepare60.vpy");
pub const CHUNK_SECONDS: f64 = 300.0;
/// « Regarder en 60 i/s » : shorter chunks, so that the first minute is ready soon and the file grows minute
/// by minute behind the player.
pub const LIVE_CHUNK_SECONDS: f64 = 60.0;
/// The box the picture is brought within (the engine is 1920x1088, the script pads).
pub const MAX_W: u32 = 1920;
pub const MAX_H: u32 = 1080;

// ── Small things ───────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rat {
    pub num: u64,
    pub den: u64,
}

fn gcd(a: u64, b: u64) -> u64 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

impl Rat {
    pub fn new(num: u64, den: u64) -> Rat {
        let g = gcd(num, den).max(1);
        Rat { num: num / g, den: den / g }
    }
    pub fn parse(s: &str) -> Option<Rat> {
        let (a, b) = s.trim().split_once('/')?;
        let (n, d) = (a.trim().parse::<u64>().ok()?, b.trim().parse::<u64>().ok()?);
        if n == 0 || d == 0 {
            return None;
        }
        Some(Rat::new(n, d))
    }
    pub fn f(&self) -> f64 {
        self.num as f64 / self.den as f64
    }
    pub fn text(&self) -> String {
        format!("{}/{}", self.num, self.den)
    }
    /// self / other, reduced.
    pub fn div(&self, o: &Rat) -> Rat {
        Rat::new(self.num * o.den, self.den * o.num)
    }
}

fn short_addresses(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find("://") {
        let (before, from) = rest.split_at(at + 3);
        out.push_str(before);
        let end = from.find(|c: char| c.is_whitespace() || matches!(c, '"' | '<' | '>')).unwrap_or(from.len());
        let (address, after) = from.split_at(end);
        let shown = address.split(['?', '#']).next().unwrap_or("");
        let host_end = shown.find(['/', '\\']).unwrap_or(shown.len());
        out.push_str(shown[..host_end].rsplit('@').next().unwrap_or(""));
        out.push_str(&shown[host_end..]);
        rest = after;
    }
    out.push_str(rest);
    out
}

/// The logs the tools (ffmpeg, vspipe, the encoder) leave in a work folder that stays: their addresses cut too.
fn shorten_logs(work: &Path) {
    for name in ["mux.log", "wrap.log", "decode.log", "vspipe.log", "encode.log"] {
        let path = work.join(name);
        let Ok(bytes) = std::fs::read(&path) else { continue };
        let text = String::from_utf8_lossy(&bytes);
        let short = redact(&text);
        if short != text {
            let _ = std::fs::write(&path, short);
        }
    }
}

/// What the app shows, logs or keeps of a text: each address cut to its scheme, host and path (no query, no
/// `user:password@`; it ends at a blank, a double quote or an angle bracket), and no key given outside an address.
pub fn redact(s: &str) -> String {
    let s = &short_addresses(s);
    let mut out = String::with_capacity(s.len());
    let lower = s.to_ascii_lowercase();
    let mut i = 0;
    let keys = ["api_key=", "apikey=", "x-emby-token=", "token="];
    while i < s.len() {
        if let Some(k) = keys.iter().find(|k| lower[i..].starts_with(*k)) {
            out.push_str(&s[i..i + k.len()]);
            out.push('…');
            i += k.len();
            while i < s.len() && !matches!(s.as_bytes()[i], b'&' | b' ' | b'"' | b'\'' | b'\n') {
                i += 1;
            }
            continue;
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn no_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

// ── Tools ──────────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Tools {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
    pub vspipe: PathBuf,
    /// vs-mlrt's folder (vstrt.dll, vsmlrt.py) and the engines' (the live mode's, built beforehand).
    pub vsmlrt: PathBuf,
    pub engines: PathBuf,
    /// "rife" (the engine is ready) or "mv" (MVTools, for trials).
    pub engine: String,
}

/// ffmpeg and ffprobe: KAONA_FFMPEG (the folder or ffmpeg.exe), else <pack>\ffmpeg\, else the PATH.
pub fn find_ffmpeg(pack: Option<&Path>) -> Option<(PathBuf, PathBuf)> {
    let exe = |n: &str| if cfg!(windows) { format!("{n}.exe") } else { n.to_string() };
    let pair = |dir: &Path| {
        let (f, p) = (dir.join(exe("ffmpeg")), dir.join(exe("ffprobe")));
        (f.exists() && p.exists()).then_some((f, p))
    };
    if let Some(v) = std::env::var_os("KAONA_FFMPEG").filter(|v| !v.is_empty()) {
        let p = PathBuf::from(v);
        let dir = if p.is_dir() { p } else { p.parent().map(Path::to_path_buf).unwrap_or_default() };
        if let Some(t) = pair(&dir) {
            return Some(t);
        }
    }
    if let Some(t) = pack.and_then(|p| pair(&p.join("ffmpeg")).or_else(|| pair(&p.join("ffmpeg").join("bin")))) {
        return Some(t);
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).find_map(|d| pair(&d))
}

// ── Probe ──────────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Mastering {
    /// Chromaticities in units of 0.00002 (ST 2086), as ffprobe gives them over 50000: [x, y].
    pub red: [u32; 2],
    pub green: [u32; 2],
    pub blue: [u32; 2],
    pub white: [u32; 2],
    /// Luminances in units of 0.0001 cd/m².
    pub max_lum: u32,
    pub min_lum: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct LightLevel {
    pub max_cll: u32,
    pub max_fall: u32,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Track {
    pub index: u32,
    pub kind: String,
    pub codec: String,
    pub language: String,
    pub title: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub container: String,
    pub video_index: u32,
    pub codec: String,
    pub pix_fmt: String,
    pub width: u32,
    pub height: u32,
    pub fps: Rat,
    pub ten_bit: bool,
    /// "sdr", "hdr10" (PQ) or "hlg".
    pub hdr: String,
    pub primaries: String,
    pub transfer: String,
    pub space: String,
    pub dolby_vision: Option<u32>,
    pub duration: f64,
    /// The picture's start, in seconds after the file's start.
    pub video_offset: f64,
    pub frames: u64,
    pub mastering: Option<Mastering>,
    pub light: Option<LightLevel>,
    pub tracks: Vec<Track>,
    pub size: u64,
    /// Bytes of everything but the picture (copied as is), when the file says so (Matroska's NUMBER_OF_BYTES
    /// or BPS tags), else 0.
    pub other_bytes: u64,
}

fn ffprobe_json(tools: &Tools, args: &[&str], input: &str) -> Result<serde_json::Value, String> {
    let mut cmd = Command::new(&tools.ffprobe);
    cmd.args(["-v", "error", "-print_format", "json"]).args(args).arg(input).stdin(Stdio::null());
    no_window(&mut cmd);
    let out = cmd.output().map_err(|e| format!("ffprobe : {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(format!("ffprobe : {}", redact(err.lines().last().unwrap_or("échec"))));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("ffprobe : {e}"))
}

/// "34000/50000" → 34000 in units of 1/scale.
fn side_rat(v: Option<&serde_json::Value>, scale: u64) -> Option<u32> {
    let v = v?;
    let s = v.as_str().map(str::to_string).unwrap_or_else(|| v.to_string());
    if let Some((a, b)) = s.split_once('/') {
        let (n, d) = (a.trim().parse::<f64>().ok()?, b.trim().parse::<f64>().ok()?);
        if d == 0.0 {
            return None;
        }
        return Some((n * scale as f64 / d).round().clamp(0.0, u32::MAX as f64) as u32);
    }
    s.trim().parse::<f64>().ok().map(|x| x.round().clamp(0.0, u32::MAX as f64) as u32)
}

fn hdr_side(list: Option<&serde_json::Value>, m: &mut Option<Mastering>, l: &mut Option<LightLevel>) {
    for sd in list.and_then(|x| x.as_array()).into_iter().flatten() {
        let ty = sd.get("side_data_type").and_then(|t| t.as_str()).unwrap_or("").to_ascii_lowercase();
        if ty.contains("mastering display") && m.is_none() {
            let c = |k: &str| side_rat(sd.get(k), 50000);
            if let (Some(rx), Some(ry), Some(gx), Some(gy), Some(bx), Some(by), Some(wx), Some(wy)) =
                (c("red_x"), c("red_y"), c("green_x"), c("green_y"), c("blue_x"), c("blue_y"), c("white_point_x"), c("white_point_y"))
            {
                *m = Some(Mastering {
                    red: [rx, ry],
                    green: [gx, gy],
                    blue: [bx, by],
                    white: [wx, wy],
                    max_lum: side_rat(sd.get("max_luminance"), 10000).unwrap_or(0),
                    min_lum: side_rat(sd.get("min_luminance"), 10000).unwrap_or(0),
                });
            }
        } else if ty.contains("content light level") && l.is_none() {
            let a = side_rat(sd.get("max_content"), 1).unwrap_or(0);
            let b = side_rat(sd.get("max_average"), 1).unwrap_or(0);
            if a > 0 || b > 0 {
                *l = Some(LightLevel { max_cll: a, max_fall: b });
            }
        }
    }
}

fn tag<'a>(s: &'a serde_json::Value, key: &str) -> Option<&'a str> {
    let tags = s.get("tags")?.as_object()?;
    tags.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).and_then(|(_, v)| v.as_str())
}

/// "00:01:00.526000000" → seconds.
fn hms(s: &str) -> Option<f64> {
    let mut t = 0.0;
    for part in s.trim().split(':') {
        t = t * 60.0 + part.parse::<f64>().ok()?;
    }
    Some(t)
}

pub fn probe(tools: &Tools, input: &str) -> Result<Source, String> {
    let j = ffprobe_json(tools, &["-show_format", "-show_streams"], input)?;
    let streams = j.get("streams").and_then(|s| s.as_array()).cloned().unwrap_or_default();
    let fmt = j.get("format").cloned().unwrap_or_default();
    let v = streams
        .iter()
        .find(|s| {
            s.get("codec_type").and_then(|t| t.as_str()) == Some("video")
                && s.pointer("/disposition/attached_pic").and_then(|a| a.as_i64()).unwrap_or(0) == 0
        })
        .ok_or("ce fichier n’a pas de piste vidéo")?;
    let num = |x: Option<&serde_json::Value>| x.and_then(|v| v.as_str().map(str::to_string).or_else(|| Some(v.to_string()))).and_then(|s| s.parse::<f64>().ok());
    let str_of = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or("").to_string();
    let fps = Rat::parse(&str_of("r_frame_rate"))
        .filter(|r| r.f() > 1.0 && r.f() < 300.0)
        .or_else(|| Rat::parse(&str_of("avg_frame_rate")))
        .ok_or("cadence de la vidéo illisible")?;
    let pix = str_of("pix_fmt");
    let bits = num(v.get("bits_per_raw_sample")).unwrap_or(0.0) as u32;
    let ten_bit = bits > 8 || pix.contains("p10") || pix.contains("p12");
    let transfer = str_of("color_transfer");
    let hdr = match transfer.as_str() {
        "smpte2084" => "hdr10",
        "arib-std-b67" => "hlg",
        _ => "sdr",
    };
    let mut dv = None;
    let (mut mastering, mut light) = (None, None);
    for sd in v.get("side_data_list").and_then(|x| x.as_array()).into_iter().flatten() {
        let ty = sd.get("side_data_type").and_then(|t| t.as_str()).unwrap_or("").to_ascii_lowercase();
        if ty.contains("dovi") || ty.contains("dolby vision") {
            dv = Some(num(sd.get("dv_profile")).unwrap_or(0.0) as u32);
        }
    }
    hdr_side(v.get("side_data_list"), &mut mastering, &mut light);
    if hdr != "sdr" && (mastering.is_none() || light.is_none()) {
        // The first picture's own side data (SEI in the HEVC stream).
        if let Ok(f) = ffprobe_json(tools, &["-select_streams", "v:0", "-read_intervals", "%+#1", "-show_frames", "-show_entries", "frame=side_data_list"], input) {
            for fr in f.get("frames").and_then(|x| x.as_array()).into_iter().flatten() {
                hdr_side(fr.get("side_data_list"), &mut mastering, &mut light);
            }
        }
    }
    let fmt_start = num(fmt.get("start_time")).unwrap_or(0.0);
    let v_start = num(v.get("start_time")).unwrap_or(fmt_start);
    let duration = num(v.get("duration"))
        .or_else(|| tag(v, "DURATION").and_then(hms))
        .or_else(|| num(fmt.get("duration")))
        .unwrap_or(0.0);
    // The frame count written in the file, unless it disagrees with the duration: ffmpeg cutting a Matroska file
    // rewrites its DURATION tag but keeps the old NUMBER_OF_FRAMES (a 4-minute cut still said 185 195 frames).
    let by_duration = (duration * fps.f()).round() as u64;
    let frames = num(v.get("nb_frames"))
        .map(|n| n as u64)
        .or_else(|| tag(v, "NUMBER_OF_FRAMES").and_then(|s| s.parse::<u64>().ok()))
        .filter(|n| *n > 0)
        .filter(|n| by_duration == 0 || (*n as f64 - by_duration as f64).abs() <= by_duration as f64 * 0.01 + 2.0)
        .unwrap_or(by_duration);
    let video_index = v.get("index").and_then(|i| i.as_u64()).unwrap_or(0) as u32;
    let mut tracks = Vec::new();
    let mut other_bytes = 0u64;
    for s in &streams {
        let idx = s.get("index").and_then(|i| i.as_u64()).unwrap_or(0) as u32;
        let kind = s.get("codec_type").and_then(|t| t.as_str()).unwrap_or("").to_string();
        if idx != video_index {
            let bytes = tag(s, "NUMBER_OF_BYTES").and_then(|b| b.parse::<u64>().ok()).or_else(|| {
                let bps = tag(s, "BPS").and_then(|b| b.parse::<f64>().ok()).or_else(|| num(s.get("bit_rate")))?;
                Some((bps / 8.0 * duration) as u64)
            });
            other_bytes += bytes.unwrap_or(0);
        }
        tracks.push(Track {
            index: idx,
            kind,
            codec: s.get("codec_name").and_then(|c| c.as_str()).unwrap_or("").to_string(),
            language: tag(s, "language").unwrap_or("").to_string(),
            title: tag(s, "title").unwrap_or("").to_string(),
        });
    }
    Ok(Source {
        container: fmt.get("format_name").and_then(|f| f.as_str()).unwrap_or("").to_string(),
        video_index,
        codec: str_of("codec_name"),
        pix_fmt: pix,
        width: v.get("width").and_then(|w| w.as_u64()).unwrap_or(0) as u32,
        height: v.get("height").and_then(|w| w.as_u64()).unwrap_or(0) as u32,
        fps,
        ten_bit,
        hdr: hdr.into(),
        primaries: str_of("color_primaries"),
        transfer,
        space: str_of("color_space"),
        dolby_vision: dv,
        duration,
        video_offset: (v_start - fmt_start).max(0.0),
        frames,
        mastering,
        light,
        tracks,
        size: num(fmt.get("size")).unwrap_or(0.0) as u64,
        other_bytes,
    })
}

// ── Plan ───────────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    pub index: usize,
    /// Source frames [first, first + count), plus one look-ahead frame when it is not the last chunk.
    pub first: u64,
    pub count: u64,
    pub look_ahead: bool,
    pub out_count: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub src_fps: Rat,
    pub dst_fps: Rat,
    /// dst / src, reduced: chunk lengths are multiples of its denominator.
    pub ratio: Rat,
    pub width: u32,
    pub height: u32,
    pub scaled: bool,
    pub hw_decode: bool,
    pub ten_bit: bool,
    /// The matrix RIFE converts with ("709", "2020ncl", "170m").
    pub matrix: String,
    pub chunks: Vec<Chunk>,
    pub total_out: u64,
}

fn even(x: f64) -> u32 {
    ((x / 2.0).round() as u32 * 2).max(2)
}

/// NVDEC decodes these (4:2:0); the rest is decoded on the processor.
fn nvdec_ok(src: &Source) -> bool {
    let p = src.pix_fmt.as_str();
    let yuv420 = matches!(p, "yuv420p" | "yuvj420p" | "yuv420p10le" | "nv12" | "p010le");
    yuv420
        && match src.codec.as_str() {
            "hevc" | "av1" | "vp9" => true,
            "h264" | "mpeg2video" | "vc1" | "mpeg4" => !src.ten_bit,
            _ => false,
        }
}

pub fn plan(src: &Source, chunk_seconds: f64) -> Result<Plan, String> {
    if src.dolby_vision == Some(5) {
        return Err("Dolby Vision profil 5 : pas encore pris en charge (pas de couche HDR10 à interpoler)".into());
    }
    if src.width == 0 || src.height == 0 || src.frames == 0 {
        return Err("taille ou longueur de la vidéo illisible".into());
    }
    let rate = src.fps.f();
    if rate > 47.0 {
        return Err("cette vidéo est déjà fluide (plus de 47 i/s)".into());
    }
    if rate < 10.0 {
        return Err("cadence de la vidéo trop basse".into());
    }
    let dst = if src.fps.den == 1001 { Rat::new(60000, 1001) } else { Rat::new(60, 1) };
    let ratio = dst.div(&src.fps);
    let q = ratio.den.max(1);
    let len = (((chunk_seconds * rate).round() as u64) / q * q).max(q);
    let mut chunks = Vec::new();
    let mut first = 0u64;
    while first < src.frames {
        let count = len.min(src.frames - first);
        let last = first + count >= src.frames;
        // Exact for a full chunk (a multiple of q); the film's last one rounds up (the script holds its last picture).
        let out_count = (count * ratio.num + ratio.den - 1) / ratio.den;
        chunks.push(Chunk { index: chunks.len(), first, count, look_ahead: !last, out_count });
        first += count;
    }
    let total_out = chunks.iter().map(|c| c.out_count).sum();
    let k = (MAX_W as f64 / src.width as f64).min(MAX_H as f64 / src.height as f64).min(1.0);
    let (width, height) = if k < 1.0 { (even(src.width as f64 * k).min(MAX_W), even(src.height as f64 * k).min(1088)) } else { (src.width, src.height) };
    // An odd size (rare): brought to even, the pipe's 4:2:0 needs it.
    let (width, height) = (width / 2 * 2, height / 2 * 2);
    let matrix = match src.space.as_str() {
        "bt2020nc" | "bt2020c" => "2020ncl",
        "smpte170m" | "bt470bg" => "170m",
        _ if src.hdr != "sdr" => "2020ncl",
        _ if src.width <= 1024 && src.height <= 576 => "170m",
        _ => "709",
    };
    Ok(Plan {
        src_fps: src.fps,
        dst_fps: dst,
        ratio,
        width,
        height,
        scaled: width != src.width || height != src.height,
        hw_decode: nvdec_ok(src),
        ten_bit: src.ten_bit,
        matrix: matrix.into(),
        chunks,
        total_out,
    })
}

// ── Commands ───────────────────────────────────────────────────────────────────────────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Encode {
    /// NVENC's constant quality (lower is better), within the bitrate bounds below (kbit/s); 0: none, the average
    /// bitrate is the target (a 2 h film then weighs about what it should, whatever its grain).
    pub cq: u32,
    pub bitrate_k: u32,
    pub maxrate_k: u32,
    pub preset: String,
}

impl Default for Encode {
    fn default() -> Self {
        Encode { cq: 0, bitrate_k: 12_000, maxrate_k: 24_000, preset: "p6".into() }
    }
}

/// The colour tags the encoder writes (y4m carries none): the source's when they are sound.
fn color_tags(src: &Source) -> (String, String, String) {
    let ok = |v: &str| !v.is_empty() && v != "unknown" && v != "reserved" && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let (dp, dt, ds) = match src.hdr.as_str() {
        "hdr10" => ("bt2020", "smpte2084", "bt2020nc"),
        "hlg" => ("bt2020", "arib-std-b67", "bt2020nc"),
        _ => ("bt709", "bt709", "bt709"),
    };
    let pick = |v: &str, d: &str| if ok(v) { v.to_string() } else { d.to_string() };
    (pick(&src.primaries, dp), pick(&src.transfer, dt), pick(&src.space, ds))
}

pub struct ChunkCommands {
    pub decode: Vec<String>,
    pub vspipe: Vec<String>,
    pub encode: Vec<String>,
}

pub fn chunk_commands(src: &Source, p: &Plan, c: &Chunk, input: &str, settings: &Path, script: &Path, out: &Path, enc: &Encode) -> ChunkCommands {
    let s = |x: &str| x.to_string();
    let infr = c.count + if c.look_ahead { 1 } else { 0 };
    let fmt = if p.ten_bit { "p010le" } else { "nv12" };
    let pix = if p.ten_bit { "yuv420p10le" } else { "yuv420p" };
    let mut decode = vec![s("-hide_banner"), s("-loglevel"), s("error"), s("-nostdin")];
    let vf = if p.hw_decode {
        decode.extend([s("-hwaccel"), s("cuda"), s("-hwaccel_output_format"), s("cuda")]);
        format!("scale_cuda=w={}:h={}:interp_algo=lanczos:format={fmt},hwdownload,format={fmt}", p.width, p.height)
    } else if p.scaled {
        format!("scale={}:{}:flags=spline", p.width, p.height)
    } else {
        s("null")
    };
    if c.first > 0 {
        // Half a frame before the chunk's first frame: ffmpeg's exact seek keeps the frames from there on.
        let t = src.video_offset + (c.first as f64 - 0.5) / src.fps.f();
        decode.extend([s("-ss"), format!("{t:.6}")]);
    }
    decode.extend([
        s("-i"),
        s(input),
        s("-map"),
        format!("0:{}", src.video_index),
        s("-an"),
        s("-sn"),
        s("-dn"),
        s("-frames:v"),
        infr.to_string(),
        s("-vf"),
        vf,
        s("-pix_fmt"),
        s(pix),
        s("-strict"),
        s("-1"),
        s("-f"),
        s("yuv4mpegpipe"),
        s("-"),
    ]);
    let vspipe = vec![
        s("-c"),
        s("y4m"),
        s("-a"),
        format!("infr={infr}"),
        s("-a"),
        format!("outfr={}", c.out_count),
        s("-a"),
        format!("dst={}", p.dst_fps.text()),
        s("-a"),
        format!("settings={}", settings.to_string_lossy()),
        script.to_string_lossy().into_owned(),
        s("-"),
    ];
    let (prim, trc, space) = color_tags(src);
    let encode = vec![
        s("-hide_banner"),
        s("-loglevel"),
        s("error"),
        s("-nostdin"),
        s("-nostats"),
        s("-progress"),
        s("pipe:1"),
        s("-y"),
        s("-f"),
        s("yuv4mpegpipe"),
        s("-i"),
        s("-"),
        s("-frames:v"),
        c.out_count.to_string(),
        s("-vf"),
        format!("setparams=color_primaries={prim}:color_trc={trc}:colorspace={space}:range=tv"),
        s("-c:v"),
        s("hevc_nvenc"),
        s("-preset"),
        enc.preset.clone(),
        s("-tune"),
        s("hq"),
        s("-profile:v"),
        s("main10"),
        s("-pix_fmt"),
        s("p010le"),
        s("-rc"),
        s("vbr"),
        s("-cq"),
        enc.cq.to_string(),
        s("-multipass"),
        s("qres"),
        s("-b:v"),
        format!("{}k", enc.bitrate_k),
        s("-maxrate"),
        format!("{}k", enc.maxrate_k),
        s("-bufsize"),
        format!("{}k", enc.maxrate_k * 2),
        s("-bf"),
        s("0"),
        s("-g"),
        s("240"),
        s("-rc-lookahead"),
        s("32"),
        s("-spatial-aq"),
        s("1"),
        s("-temporal-aq"),
        s("1"),
        s("-f"),
        s("hevc"),
        out.to_string_lossy().into_owned(),
    ];
    ChunkCommands { decode, vspipe, encode }
}

/// The assembly: the chunks on stdin (raw HEVC, through the SEI writer), every other track from the original.
pub fn mux_command(src: &Source, p: &Plan, input: &str, out: &Path, limit_seconds: Option<f64>, live: bool) -> Vec<String> {
    let s = |x: &str| x.to_string();
    let mut a = vec![s("-hide_banner"), s("-loglevel"), s("error"), s("-nostats"), s("-y")];
    if !live {
        a.extend([s("-fflags"), s("+genpts"), s("-framerate"), p.dst_fps.text()]);
    }
    if src.video_offset > 0.0005 {
        a.extend([s("-itsoffset"), format!("{:.6}", src.video_offset)]);
    }
    // Live (« Regarder ») : the picture comes already timestamped (NUT, from start_mux's wrapper), so that ffmpeg
    // reads the source no faster than the picture arrives; the subtitles (sparse) from a second reading of the
    // source, else they let it race ahead (the whole film's sound written in the first minute, 25 Nov.).
    if live {
        a.extend([s("-f"), s("nut"), s("-i"), s("-"), s("-i"), s(input), s("-i"), s(input), s("-map"), s("0:v:0")]);
    } else {
        a.extend([s("-f"), s("hevc"), s("-i"), s("-"), s("-i"), s(input), s("-map"), s("0:v:0")]);
    }
    let side = if live { 2 } else { 1 };
    let mkv_in = src.container.contains("matroska") || src.container.contains("webm");
    let mut subs = Vec::new();
    for t in &src.tracks {
        match t.kind.as_str() {
            "audio" => a.extend([s("-map"), format!("1:{}", t.index)]),
            "subtitle" => {
                a.extend([s("-map"), format!("{side}:{}", t.index)]);
                subs.push(t.codec.clone());
            }
            "attachment" if mkv_in => a.extend([s("-map"), format!("{side}:{}", t.index)]),
            _ => {}
        }
    }
    a.extend([s("-map_metadata"), s("1"), s("-map_chapters"), s("1"), s("-c"), s("copy")]);
    for (k, codec) in subs.iter().enumerate() {
        // MP4's text subtitles have no place in Matroska: SRT, the same text.
        if codec == "mov_text" {
            a.extend([format!("-c:s:{k}"), s("srt")]);
        }
    }
    a.extend([
        s("-metadata:s:v:0"),
        s("title=1080p 59,94 i/s (Kaolu)"),
        s("-metadata:s:v:0"),
        s("BPS="),
        s("-metadata:s:v:0"),
        s("NUMBER_OF_BYTES="),
        s("-metadata:s:v:0"),
        s("NUMBER_OF_FRAMES="),
        s("-metadata:s:v:0"),
        s("DURATION="),
        s("-metadata"),
        s("KAONA_PREPARED=60"),
    ]);
    if let Some(t) = limit_seconds {
        a.extend([s("-t"), format!("{t:.3}")]);
    }
    // Live: the picture comes a minute at a time; waiting for every track (0) would hold the whole file back until
    // the end (the subtitles are sparse). One second, and each cluster written out at once.
    let delta = if live { "1000000" } else { "0" };
    a.extend([s("-max_interleave_delta"), s(delta), s("-max_muxing_queue_size"), s("8192")]);
    if live {
        a.extend([s("-flush_packets"), s("1")]);
    }
    a.extend([s("-f"), s("matroska"), out.to_string_lossy().into_owned()]);
    a
}

// ── HDR10 SEI ──────────────────────────────────────────────────────────────────────────────────────────────────

/// The prefix SEI NAL (with its start code) carrying the mastering display (137) and the content light level
/// (144), empty when the source has neither.
pub fn hdr_sei(m: Option<&Mastering>, l: Option<&LightLevel>) -> Vec<u8> {
    let mut rbsp = Vec::new();
    let u16be = |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&(x.min(0xffff) as u16).to_be_bytes());
    if let Some(m) = m {
        rbsp.extend([137u8, 24]);
        // ST 2086 order in HEVC: green, blue, red, then the white point.
        for c in [m.green, m.blue, m.red, m.white] {
            u16be(&mut rbsp, c[0]);
            u16be(&mut rbsp, c[1]);
        }
        rbsp.extend_from_slice(&m.max_lum.to_be_bytes());
        rbsp.extend_from_slice(&m.min_lum.to_be_bytes());
    }
    if let Some(l) = l {
        rbsp.extend([144u8, 4]);
        u16be(&mut rbsp, l.max_cll);
        u16be(&mut rbsp, l.max_fall);
    }
    if rbsp.is_empty() {
        return Vec::new();
    }
    rbsp.push(0x80); // rbsp_trailing_bits
    // Prefix SEI (type 39), layer 0, temporal id 0; emulation prevention on the payload.
    let mut nal = vec![0, 0, 0, 1, 0x4E, 0x01];
    let mut zeros = 0;
    for b in rbsp {
        if zeros >= 2 && b <= 3 {
            nal.push(3);
            zeros = 0;
        }
        nal.push(b);
        zeros = if b == 0 { zeros + 1 } else { 0 };
    }
    nal
}

/// Copies an Annex-B HEVC stream, `sei` written before the first slice of every IRAP picture (types 16 to 21,
/// first_slice_segment_in_pic_flag set), i.e. after its parameter sets. Answers the pictures marked.
pub fn inject_sei(mut r: impl Read, w: &mut impl Write, sei: &[u8]) -> std::io::Result<u64> {
    if sei.is_empty() {
        std::io::copy(&mut r, w)?;
        return Ok(0);
    }
    const KEEP: usize = 6;
    let mut data: Vec<u8> = Vec::with_capacity(1 << 22);
    let mut block = vec![0u8; 1 << 22];
    let mut marked = 0;
    loop {
        let n = r.read(&mut block)?;
        if n == 0 {
            w.write_all(&data)?;
            return Ok(marked);
        }
        data.extend_from_slice(&block[..n]);
        if data.len() <= KEEP {
            continue;
        }
        let end = data.len() - KEEP;
        let mut last = 0;
        let mut i = 0;
        while i < end {
            if data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1 {
                let ty = (data[i + 3] >> 1) & 0x3f;
                if (16..=21).contains(&ty) && data[i + 5] & 0x80 != 0 {
                    w.write_all(&data[last..i])?;
                    w.write_all(sei)?;
                    last = i;
                    marked += 1;
                }
                i += 3;
                continue;
            }
            i += 1;
        }
        w.write_all(&data[last..end])?;
        data.drain(..end);
    }
}

// ── Running a job ──────────────────────────────────────────────────────────────────────────────────────────────

/// Pause, resume and cancel, from another thread.
#[derive(Default)]
pub struct Control {
    cancel: AtomicBool,
    paused: AtomicBool,
    /// Stopped to let a « Regarder » job through: back in the queue, its chunks kept.
    yielded: AtomicBool,
    pids: Mutex<Vec<u32>>,
}

#[cfg(target_os = "windows")]
mod suspend {
    use std::ffi::c_void;
    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> *mut c_void;
        fn CloseHandle(h: *mut c_void) -> i32;
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn NtSuspendProcess(h: *mut c_void) -> i32;
        fn NtResumeProcess(h: *mut c_void) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn TerminateProcess(h: *mut c_void, code: u32) -> i32;
    }
    pub fn kill(pid: u32) {
        unsafe {
            let h = OpenProcess(0x0001, 0, pid); // PROCESS_TERMINATE
            if !h.is_null() {
                TerminateProcess(h, 1);
                CloseHandle(h);
            }
        }
    }
    const PROCESS_SUSPEND_RESUME: u32 = 0x0800;
    pub fn set(pid: u32, pause: bool) {
        unsafe {
            let h = OpenProcess(PROCESS_SUSPEND_RESUME, 0, pid);
            if h.is_null() {
                return;
            }
            if pause {
                NtSuspendProcess(h);
            } else {
                NtResumeProcess(h);
            }
            CloseHandle(h);
        }
    }
}

impl Control {
    pub fn new() -> Arc<Control> {
        Arc::new(Control::default())
    }
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::SeqCst)
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst) || self.yielded.load(Ordering::SeqCst)
    }
    pub fn is_yielded(&self) -> bool {
        self.yielded.load(Ordering::SeqCst)
    }
    /// Stops the job as a cancel would, but it goes back to the queue with its chunks.
    pub fn yield_now(&self) {
        self.yielded.store(true, Ordering::SeqCst);
        self.resume();
    }
    /// The processes of the chunk being made are frozen where they are (the card's memory stays taken).
    pub fn pause(&self) {
        self.paused.store(true, Ordering::SeqCst);
        #[cfg(target_os = "windows")]
        for pid in self.pids.lock().map(|p| p.clone()).unwrap_or_default() {
            suspend::set(pid, true);
        }
    }
    pub fn resume(&self) {
        self.paused.store(false, Ordering::SeqCst);
        #[cfg(target_os = "windows")]
        for pid in self.pids.lock().map(|p| p.clone()).unwrap_or_default() {
            suspend::set(pid, false);
        }
    }
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.resume();
    }
    /// Kaona quits: the processes go now (the waiting loop may not get another turn).
    pub fn kill_now(&self) {
        self.cancel();
        #[cfg(target_os = "windows")]
        for pid in self.pids.lock().map(|p| p.clone()).unwrap_or_default() {
            suspend::kill(pid);
        }
    }
    fn set_pids(&self, pids: Vec<u32>) {
        if let Ok(mut p) = self.pids.lock() {
            *p = pids;
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// "calcul", "assemblage", "fini".
    pub phase: String,
    pub chunk: usize,
    pub chunks: usize,
    pub frames_done: u64,
    pub frames_total: u64,
    pub percent: f64,
    /// Output frames per second over this run (pauses left out).
    pub fps: f64,
    pub eta_sec: f64,
    pub elapsed_sec: f64,
    /// « Regarder » : how far the growing file can be played (seconds of the film, from its start).
    #[serde(default)]
    pub ready_sec: f64,
}

pub struct RunOptions {
    pub encode: Encode,
    /// Trials: only the first chunks, the assembly cut to their length.
    pub max_chunks: Option<usize>,
    /// Keep the chunks after the assembly (trials).
    pub keep_work: bool,
    /// « Regarder en 60 i/s » : the assembly runs from the start and writes `output` itself, chunk after chunk,
    /// so that the player reads it while it grows.
    pub live: bool,
}

impl Default for RunOptions {
    fn default() -> Self {
        RunOptions { encode: Encode::default(), max_chunks: None, keep_work: false, live: false }
    }
}

fn chunk_file(work: &Path, i: usize) -> PathBuf {
    work.join(format!("c{i:05}.hevc"))
}

fn tail(path: &Path) -> String {
    let text = std::fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.contains("API3 which is deprecated")).collect();
    redact(&lines[lines.len().saturating_sub(2)..].join(" · ")).chars().take(300).collect()
}

/// Waits for the children; cancel kills them. Ok(codes) when they all ended by themselves.
fn wait_all(children: &mut [Child], control: &Control, mut tick: impl FnMut()) -> Result<Vec<Option<i32>>, String> {
    let mut codes: Vec<Option<Option<i32>>> = vec![None; children.len()];
    loop {
        if control.is_cancelled() {
            for c in children.iter_mut() {
                let _ = c.kill();
                let _ = c.wait();
            }
            return Err("annulé".into());
        }
        for (i, c) in children.iter_mut().enumerate() {
            if codes[i].is_none() {
                if let Ok(Some(st)) = c.try_wait() {
                    codes[i] = Some(st.code());
                }
            }
        }
        // One of them failed: the others would wait on a broken pipe forever.
        if codes.iter().any(|c| matches!(c, Some(Some(x)) if *x != 0)) {
            for (i, c) in children.iter_mut().enumerate() {
                if codes[i].is_none() {
                    let _ = c.kill();
                    codes[i] = Some(c.wait().ok().and_then(|s| s.code()));
                }
            }
        }
        if codes.iter().all(Option::is_some) {
            return Ok(codes.into_iter().map(|c| c.flatten()).collect());
        }
        tick();
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Free bytes on the disk that holds `dir` (0 when unknown).
pub fn free_bytes(dir: &Path) -> u64 {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        extern "system" {
            fn GetDiskFreeSpaceExW(dir: *const u16, avail: *mut u64, total: *mut u64, free: *mut u64) -> i32;
        }
        let mut d = dir.to_path_buf();
        while !d.exists() {
            match d.parent() {
                Some(p) => d = p.to_path_buf(),
                None => return 0,
            }
        }
        let wide: Vec<u16> = d.as_os_str().encode_wide().chain(Some(0)).collect();
        let (mut a, mut t, mut f) = (0u64, 0u64, 0u64);
        if unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut a, &mut t, &mut f) } != 0 {
            return a;
        }
        0
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = dir;
        0
    }
}

/// What the copy will weigh: the picture at its mean bitrate, plus every other track as it is.
pub fn estimate_bytes(src: &Source, p: &Plan, enc: &Encode) -> (u64, u64) {
    let seconds = p.total_out as f64 / p.dst_fps.f();
    let video = (seconds * enc.bitrate_k as f64 * 1000.0 / 8.0) as u64;
    let other = if src.other_bytes > 0 { src.other_bytes } else { (src.size / 5).max(1_500_000_000) };
    (video, other)
}

/// The assembly: ffmpeg reading the chunks (HDR10 SEI put back) from a channel, in order, with the source's
/// tracks. Dropping `tx` ends it.
struct Mux {
    child: Child,
    /// Live: the ffmpeg that timestamps the picture (raw HEVC → NUT) in front of the mux.
    wrap: Option<Child>,
    tx: Option<std::sync::mpsc::Sender<PathBuf>>,
    writer: std::thread::JoinHandle<std::io::Result<u64>>,
}

fn start_mux(tools: &Tools, src: &Source, p: &Plan, input: &str, work: &Path, out: &Path, limit: Option<f64>, live: bool) -> Result<Mux, String> {
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("dossier de sortie : {e}"))?;
    }
    let args = mux_command(src, p, input, out, limit, live);
    let mut wrap = None;
    let mut mux = Command::new(&tools.ffmpeg);
    mux.args(&args).stdout(Stdio::null()).stderr(std::fs::File::create(work.join("mux.log")).map_err(|e| e.to_string())?);
    if live {
        let mut w = Command::new(&tools.ffmpeg);
        w.args(["-hide_banner", "-loglevel", "error", "-nostats", "-fflags", "+genpts", "-framerate", &p.dst_fps.text(), "-f", "hevc", "-i", "-", "-map", "0:v:0", "-c", "copy", "-f", "nut", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(std::fs::File::create(work.join("wrap.log")).map_err(|e| e.to_string())?);
        no_window(&mut w);
        let mut wc = w.spawn().map_err(|e| format!("ffmpeg (horodatage) : {e}"))?;
        mux.stdin(Stdio::from(wc.stdout.take().ok_or("tube de l’horodatage")?));
        wrap = Some(wc);
    } else {
        mux.stdin(Stdio::piped());
    }
    no_window(&mut mux);
    let mut child = match mux.spawn() {
        Ok(c) => c,
        Err(e) => {
            if let Some(mut w) = wrap {
                let _ = w.kill();
            }
            return Err(format!("ffmpeg (assemblage) : {e}"));
        }
    };
    let mut stdin = match wrap.as_mut() {
        Some(w) => w.stdin.take().ok_or("tube de l’horodatage")?,
        None => child.stdin.take().ok_or("tube de l’assemblage")?,
    };
    let sei = hdr_sei(src.mastering.as_ref(), src.light.as_ref());
    let (tx, rx) = std::sync::mpsc::channel::<PathBuf>();
    let writer = std::thread::spawn(move || -> std::io::Result<u64> {
        let mut w = std::io::BufWriter::with_capacity(1 << 20, &mut stdin);
        let mut marked = 0;
        for f in rx {
            marked += inject_sei(std::fs::File::open(f)?, &mut w, &sei)?;
            // Live: the chunk reaches the file now, not when the buffer fills.
            w.flush()?;
        }
        w.flush()?;
        drop(w);
        drop(stdin);
        Ok(marked)
    });
    Ok(Mux { child, wrap, tx: Some(tx), writer })
}

/// One film, from its chunks already made (if any) to the finished copy at `output`. `work` holds the chunks,
/// the script and the logs, on the same disk as `output` (the assembly reads the chunks while it writes).
pub fn run(
    tools: &Tools,
    src: &Source,
    p: &Plan,
    input: &str,
    work: &Path,
    output: &Path,
    control: &Control,
    opts: &RunOptions,
    progress: &mut dyn FnMut(&Progress),
) -> Result<(), String> {
    std::fs::create_dir_all(work.join("tmp")).map_err(|e| format!("dossier de travail : {e}"))?;
    let chunks: Vec<&Chunk> = p.chunks.iter().take(opts.max_chunks.unwrap_or(usize::MAX)).collect();
    let total: u64 = chunks.iter().map(|c| c.out_count).sum();
    let done_bytes: u64 = chunks.iter().filter_map(|c| std::fs::metadata(chunk_file(work, c.index)).ok()).map(|m| m.len()).sum();
    let (video, other) = estimate_bytes(src, p, &opts.encode);
    let need = (video * 2).saturating_sub(done_bytes) + other + 1_000_000_000;
    let free = free_bytes(work);
    if free > 0 && free < need {
        return Err(format!(
            "pas assez de place : il faut environ {:.0} Go sur ce disque, {:.0} Go libres",
            need as f64 / 1e9,
            free as f64 / 1e9
        ));
    }
    let settings = work.join("prepare60.json");
    let script = work.join("prepare60.vpy");
    let cfg = serde_json::json!({
        "engine": tools.engine,
        "matrix": p.matrix,
        "model": "v4_6",
        "streams": 2,
        "sceneChange": true,
        "sceneThreshold": 0.12,
        "vsmlrt": tools.vsmlrt.to_string_lossy(),
        "engines": tools.engines.to_string_lossy(),
    });
    std::fs::write(&settings, serde_json::to_string_pretty(&cfg).unwrap_or_default()).map_err(|e| format!("réglages : {e}"))?;
    std::fs::write(&script, SCRIPT).map_err(|e| format!("script : {e}"))?;

    let t0 = Instant::now();
    let mut paused_for = Duration::ZERO;
    let mut made_this_run = 0u64; // output frames encoded since this run started (the speed)
    let ready_cell = std::cell::Cell::new(0u64);
    let dst_fps = p.dst_fps.f();
    let mut report = |phase: &str, chunk: usize, done: u64, made: u64, paused_for: Duration| {
        let el = t0.elapsed().saturating_sub(paused_for).as_secs_f64();
        let fps = if el > 1.0 { made as f64 / el } else { 0.0 };
        let left = total.saturating_sub(done);
        let pr = Progress {
            phase: phase.into(),
            chunk,
            chunks: chunks.len(),
            frames_done: done,
            frames_total: total,
            percent: if total > 0 { (done as f64 * 1000.0 / total as f64).round() / 10.0 } else { 0.0 },
            fps: (fps * 10.0).round() / 10.0,
            // The assembly (copying the tracks) adds roughly a minute or two.
            eta_sec: if fps > 0.5 { (left as f64 / fps).round() + 60.0 } else { 0.0 },
            elapsed_sec: el.round(),
            ready_sec: ready_cell.get() as f64 / dst_fps,
        };
        progress(&pr);
    };

    // Live: always the picture's length, which also writes the film's duration at the head of the growing file
    // (without it the player would see a film as long as what is ready so far).
    let limit = if opts.live { Some(total as f64 / p.dst_fps.f()) } else { opts.max_chunks.filter(|m| *m < p.chunks.len()).map(|_| total as f64 / p.dst_fps.f()) };
    // « Regarder » : the assembly from the start, straight into `output` (the player opens it while it grows).
    let mut live_mux = if opts.live { Some(start_mux(tools, src, p, input, work, output, limit, true)?) } else { None };
    let fail_live = |m: &mut Option<Mux>| {
        if let Some(mut m) = m.take() {
            drop(m.tx.take());
            if let Some(w) = m.wrap.as_mut() {
                let _ = w.kill();
                let _ = w.wait();
            }
            let _ = m.child.kill();
            let _ = m.child.wait();
            let _ = m.writer.join();
        }
    };
    let mut done: u64 = 0;
    for c in &chunks {
        let file = chunk_file(work, c.index);
        if file.exists() {
            done += c.out_count;
            // The chunks are made in order: those already there are the film's start, given to the live assembly.
            if let Some(m) = &live_mux {
                let _ = m.tx.as_ref().map(|t| t.send(file.clone()));
                ready_cell.set(ready_cell.get() + c.out_count);
            }
            continue;
        }
        while control.is_paused() && !control.is_cancelled() {
            let w = Instant::now();
            std::thread::sleep(Duration::from_millis(300));
            paused_for += w.elapsed();
        }
        if control.is_cancelled() {
            fail_live(&mut live_mux);
            return Err("annulé".into());
        }
        // The live assembly ended early (its log says why): no use computing on.
        if let Some(m) = live_mux.as_mut() {
            if let Ok(Some(st)) = m.child.try_wait() {
                let why = format!("assemblage (code {:?}) : {}", st.code(), tail(&work.join("mux.log")));
                fail_live(&mut live_mux);
                return Err(why);
            }
        }
        let part = work.join(format!("c{:05}.hevc.part", c.index));
        let cmds = chunk_commands(src, p, c, input, &settings, &script, &part, &opts.encode);
        let log = |n: &str| std::fs::File::create(work.join(format!("{n}.log"))).map_err(|e| format!("journal : {e}"));
        let mut dec = Command::new(&tools.ffmpeg);
        dec.args(&cmds.decode).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(log("decode")?);
        no_window(&mut dec);
        let mut dec = dec.spawn().map_err(|e| format!("ffmpeg : {e}"))?;
        let mut vsp = Command::new(&tools.vspipe);
        vsp.args(&cmds.vspipe)
            .current_dir(work)
            .env("TEMP", work.join("tmp"))
            .env("TMP", work.join("tmp"))
            .env("PYTHONIOENCODING", "utf-8")
            .stdin(Stdio::from(dec.stdout.take().ok_or("tube du décodeur")?))
            .stdout(Stdio::piped())
            .stderr(log("vspipe")?);
        no_window(&mut vsp);
        let mut vsp = match vsp.spawn() {
            Ok(v) => v,
            Err(e) => {
                let _ = dec.kill();
                return Err(format!("vspipe : {e}"));
            }
        };
        let mut encp = Command::new(&tools.ffmpeg);
        encp.args(&cmds.encode)
            .stdin(Stdio::from(vsp.stdout.take().ok_or("tube de vspipe")?))
            .stdout(Stdio::piped())
            .stderr(log("encode")?);
        no_window(&mut encp);
        let mut encp = match encp.spawn() {
            Ok(e) => e,
            Err(e) => {
                let _ = dec.kill();
                let _ = vsp.kill();
                return Err(format!("ffmpeg (encodage) : {e}"));
            }
        };
        let frames = Arc::new(AtomicU64::new(0));
        let reader = encp.stdout.take().map(|out| {
            let frames = frames.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    if let Some(v) = line.trim().strip_prefix("frame=") {
                        if let Ok(n) = v.trim().parse::<u64>() {
                            frames.store(n, Ordering::SeqCst);
                        }
                    }
                }
            })
        });
        control.set_pids(vec![dec.id(), vsp.id(), encp.id()]);
        if control.is_paused() {
            control.pause();
        }
        let mut children = [dec, vsp, encp];
        let mut last_pause_check = Instant::now();
        let result = wait_all(&mut children, control, || {
            let now = Instant::now();
            if control.is_paused() {
                paused_for += now - last_pause_check;
            }
            last_pause_check = now;
            let n = frames.load(Ordering::SeqCst);
            report("calcul", c.index, done + n, made_this_run + n, paused_for);
        });
        control.set_pids(Vec::new());
        if let Some(r) = reader {
            let _ = r.join();
        }
        let codes = match result {
            Ok(codes) => codes,
            Err(e) => {
                let _ = std::fs::remove_file(&part);
                fail_live(&mut live_mux);
                return Err(e);
            }
        };
        let got = frames.load(Ordering::SeqCst);
        if codes.iter().any(|c| *c != Some(0)) || got + 2 < c.out_count {
            let _ = std::fs::remove_file(&part);
            let why = [("decode", "décodage"), ("vspipe", "calcul"), ("encode", "encodage")]
                .iter()
                .zip(&codes)
                .filter(|(_, code)| **code != Some(0))
                .map(|((n, w), code)| format!("{w} (code {code:?}) : {}", tail(&work.join(format!("{n}.log")))))
                .collect::<Vec<_>>()
                .join(" ; ");
            fail_live(&mut live_mux);
            return Err(if why.is_empty() { format!("morceau {} incomplet : {got} images sur {}", c.index + 1, c.out_count) } else { why });
        }
        std::fs::rename(&part, &file).map_err(|e| format!("morceau {} : {e}", c.index + 1))?;
        done += c.out_count;
        made_this_run += c.out_count;
        if let Some(m) = &live_mux {
            let _ = m.tx.as_ref().map(|t| t.send(file.clone()));
            ready_cell.set(ready_cell.get() + c.out_count);
        }
        report("calcul", c.index, done, made_this_run, paused_for);
    }

    // The assembly: the live one only has to finish (every chunk given); otherwise it runs now, into a .part.
    report("assemblage", chunks.len().saturating_sub(1), done, made_this_run, paused_for);
    let out_part = output.with_extension("mkv.part");
    let live = live_mux.is_some();
    let mut mux = match live_mux.take() {
        Some(m) => m,
        None => {
            let m = start_mux(tools, src, p, input, work, &out_part, limit, false)?;
            for c in &chunks {
                let _ = m.tx.as_ref().map(|t| t.send(chunk_file(work, c.index)));
            }
            m
        }
    };
    drop(mux.tx.take());
    let written_to = if live { output.to_path_buf() } else { out_part.clone() };
    let mut children: Vec<Child> = Vec::new();
    children.push(mux.child);
    if let Some(w) = mux.wrap.take() {
        children.push(w);
    }
    control.set_pids(children.iter().map(|c| c.id()).collect());
    let codes = wait_all(&mut children, control, || {});
    control.set_pids(Vec::new());
    let written = mux.writer.join().map_err(|_| "assemblage : fil d’écriture".to_string())?;
    match codes {
        Err(e) => {
            let _ = std::fs::remove_file(&written_to);
            return Err(e);
        }
        Ok(c) if c.iter().any(|x| *x != Some(0)) => {
            let _ = std::fs::remove_file(&written_to);
            return Err(format!("assemblage (code {:?}) : {} {}", c, tail(&work.join("mux.log")), tail(&work.join("wrap.log"))));
        }
        _ => {}
    }
    if let Err(e) = written {
        let _ = std::fs::remove_file(&written_to);
        return Err(format!("assemblage : {e}"));
    }
    if !live {
        let _ = std::fs::remove_file(output);
        std::fs::rename(&out_part, output).map_err(|e| format!("fichier final : {e}"))?;
    }
    if !opts.keep_work {
        let _ = std::fs::remove_dir_all(work);
    }
    report("fini", chunks.len().saturating_sub(1), total, made_this_run, paused_for);
    Ok(())
}

// ─── The app's queue (lot 2 draws it; lot 1: the commands) ────────────────────────────────────────────────────────

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    /// What the app passed to find the film again (Jellyfin item, file): kept as given, read by the app.
    pub item: serde_json::Value,
    pub title: String,
    /// "attente", "calcul", "pause", "assemblage", "fini", "erreur", "annule".
    pub status: String,
    pub output: String,
    pub error: String,
    pub progress: Progress,
    pub created_at: u64,
    pub finished_at: u64,
    pub out_bytes: u64,
    pub estimate_bytes: u64,
    #[serde(default)]
    input: String,
    #[serde(default)]
    work: String,
    /// « Regarder en 60 i/s » : the file grows while it is watched; it goes before the others.
    #[serde(default)]
    pub live: bool,
    /// The chunks' length this job was cut with (0: the default), kept so that a resumed job finds its chunks.
    #[serde(default)]
    pub chunk_seconds: f64,
}

#[derive(Default)]
struct Queue {
    jobs: Vec<Job>,
    running: Option<(String, Arc<Control>)>,
    worker: bool,
    loaded: bool,
}

static QUEUE: Mutex<Queue> = Mutex::new(Queue { jobs: Vec::new(), running: None, worker: false, loaded: false });

/// A job's work folder gone, and `.kaona-60` with it when it is left empty.
fn remove_work(work: &str) {
    let w = Path::new(work);
    let _ = std::fs::remove_dir_all(w);
    if let Some(parent) = w.parent().filter(|p| p.file_name().is_some_and(|n| n == ".kaona-60")) {
        let _ = std::fs::remove_dir(parent); // only when empty
    }
}

fn now_s() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn queue_file(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("prepare60").join("jobs.json")
}

/// What the page sees: never the source address (it may carry a token) nor the work folder.
fn public(j: &Job) -> Job {
    Job { input: String::new(), work: String::new(), ..j.clone() }
}

fn is_url(s: &str) -> bool {
    let l = s.trim_start().to_ascii_lowercase();
    l.starts_with("http://") || l.starts_with("https://")
}

fn save(app: &tauri::AppHandle, q: &Queue) {
    let f = queue_file(app);
    if let Some(d) = f.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    // A network address (Jellyfin: it carries the token) is never written: the app gives it again to resume.
    let jobs: Vec<Job> = q.jobs.iter().map(|j| Job { input: if is_url(&j.input) { String::new() } else { j.input.clone() }, ..j.clone() }).collect();
    if let Ok(t) = serde_json::to_string_pretty(&jobs) {
        let tmp = f.with_extension("json.tmp");
        if std::fs::write(&tmp, t).is_ok() {
            let _ = std::fs::rename(&tmp, &f);
        }
    }
}

fn load(app: &tauri::AppHandle, q: &mut Queue) {
    if q.loaded {
        return;
    }
    q.loaded = true;
    if let Ok(t) = std::fs::read_to_string(queue_file(app)) {
        if let Ok(mut jobs) = serde_json::from_str::<Vec<Job>>(&t) {
            // Kaona closed during a job: it waits for a « reprendre » (never restarts on its own at launch).
            for j in jobs.iter_mut().filter(|j| matches!(j.status.as_str(), "calcul" | "assemblage" | "attente")) {
                j.status = "pause".into();
            }
            for j in jobs.iter().filter(|j| !j.work.is_empty()) {
                shorten_logs(Path::new(&j.work));
            }
            q.jobs = jobs;
        }
    }
}

fn emit(app: &tauri::AppHandle, job: &Job) {
    use tauri::Emitter;
    let _ = app.emit("prepare60:progress", public(job));
}

/// The tools of this PC, or why it cannot pre-render.
fn app_tools(app: &tauri::AppHandle) -> Result<Tools, String> {
    if !cfg!(target_os = "windows") {
        return Err("Préparer en 60 i/s : seulement sur Windows pour l’instant".into());
    }
    let s = crate::mpv::smooth_paths(app);
    let runtime = s.runtime.ok_or("Pack Smooth absent")?;
    let vspipe = runtime.join("Lib").join("site-packages").join("vapoursynth").join("vspipe.exe");
    if !vspipe.exists() {
        return Err("vspipe absent du pack Smooth".into());
    }
    if !s.nvidia {
        return Err("Préparer en 60 i/s demande une carte Nvidia (RIFE et l’encodeur NVENC)".into());
    }
    if !s.engine_ready {
        return Err("Le moteur RIFE n’est pas prêt : prépare-le d’abord (menu Vidéo, Mode fluide)".into());
    }
    let (ffmpeg, ffprobe) = find_ffmpeg(Some(&s.pack)).ok_or("ffmpeg absent du pack Smooth")?;
    Ok(Tools { ffmpeg, ffprobe, vspipe, vsmlrt: s.pack.join("vsmlrt"), engines: s.engines, engine: "rife".into() })
}

fn safe_name(s: &str) -> String {
    let t: String = s.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { ' ' } else { c }).collect();
    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = t.trim_end_matches(['.', ' ']).to_string();
    if t.is_empty() {
        "Film".into()
    } else {
        t.chars().take(150).collect()
    }
}

fn default_dir() -> PathBuf {
    std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Videos").join("Kaona 60 i-s")
}

fn start_worker(app: tauri::AppHandle) {
    {
        let Ok(mut q) = QUEUE.lock() else { return };
        if q.worker {
            return;
        }
        q.worker = true;
    }
    std::thread::spawn(move || loop {
        let next = {
            let Ok(mut q) = QUEUE.lock() else { return };
            // A « Regarder » job first: someone is waiting in front of the screen.
            match q.jobs.iter().position(|j| j.status == "attente" && j.live).or_else(|| q.jobs.iter().position(|j| j.status == "attente")) {
                Some(i) => {
                    let control = Control::new();
                    q.jobs[i].status = "calcul".into();
                    q.jobs[i].error.clear();
                    q.running = Some((q.jobs[i].id.clone(), control.clone()));
                    save(&app, &q);
                    Some((q.jobs[i].clone(), control))
                }
                None => {
                    q.worker = false;
                    None
                }
            }
        };
        let Some((job, control)) = next else { return };
        let result = (|| -> Result<u64, String> {
            let tools = app_tools(&app)?;
            let src = probe(&tools, &job.input)?;
            let p = plan(&src, if job.chunk_seconds > 0.0 { job.chunk_seconds } else { CHUNK_SECONDS })?;
            let out = PathBuf::from(&job.output);
            let id = job.id.clone();
            let app2 = app.clone();
            let mut last_emit = Instant::now() - Duration::from_secs(5);
            let opts = RunOptions { live: job.live, ..RunOptions::default() };
            run(&tools, &src, &p, &job.input, Path::new(&job.work), &out, &control, &opts, &mut |pr| {
                if last_emit.elapsed() < Duration::from_millis(900) && pr.phase == "calcul" {
                    return;
                }
                last_emit = Instant::now();
                if let Ok(mut q) = QUEUE.lock() {
                    if let Some(j) = q.jobs.iter_mut().find(|j| j.id == id) {
                        j.progress = pr.clone();
                        if j.status != "pause" {
                            j.status = if pr.phase == "assemblage" { "assemblage".into() } else { "calcul".into() };
                        }
                        let snapshot = j.clone();
                        if pr.phase != "calcul" {
                            save(&app2, &q);
                        }
                        emit(&app2, &snapshot);
                    }
                }
            })?;
            Ok(std::fs::metadata(&out).map(|m| m.len()).unwrap_or(0))
        })();
        shorten_logs(Path::new(&job.work));
        if let Ok(mut q) = QUEUE.lock() {
            q.running = None;
            if let Some(j) = q.jobs.iter_mut().find(|j| j.id == job.id) {
                match result {
                    Ok(bytes) => {
                        j.status = "fini".into();
                        j.out_bytes = bytes;
                        j.finished_at = now_s();
                        j.progress.phase = "fini".into();
                        j.progress.percent = 100.0;
                        j.progress.eta_sec = 0.0;
                    }
                    // Stopped for a « Regarder » job: back in the queue, its chunks kept.
                    Err(e) if e == "annulé" && control.is_yielded() => {
                        j.status = "attente".into();
                    }
                    Err(e) if e == "annulé" => {
                        if j.status != "pause" {
                            j.status = "annule".into();
                            remove_work(&j.work);
                            if j.live {
                                let _ = std::fs::remove_file(&j.output);
                            }
                        }
                    }
                    Err(e) => {
                        j.status = "erreur".into();
                        j.error = redact(&e);
                    }
                }
                let snapshot = j.clone();
                save(&app, &q);
                emit(&app, &snapshot);
            }
        }
    });
}

/// What a film would give, before adding it: the plan, the size, the time it would take.
#[tauri::command]
pub fn prepare60_probe(app: tauri::AppHandle, input: String) -> Result<serde_json::Value, String> {
    let tools = app_tools(&app)?;
    let src = probe(&tools, &input)?;
    let p = plan(&src, CHUNK_SECONDS)?;
    let (video, other) = estimate_bytes(&src, &p, &Encode::default());
    Ok(serde_json::json!({
        "width": p.width, "height": p.height, "srcFps": p.src_fps.text(), "dstFps": p.dst_fps.text(),
        "hdr": src.hdr, "dolbyVision": src.dolby_vision, "hdr10Metadata": src.mastering.is_some() || src.light.is_some(),
        "duration": src.duration, "chunks": p.chunks.len(), "estimateBytes": video + other,
        // Measured on 24 Nov. (RTX 4070 Super): ~1.06× real time from a 4K film, more from 1080p.
        "estimateSeconds": (src.duration / if src.width > 1920 { 1.0 } else { 1.4 }).round(),
        "liveChunkSeconds": LIVE_CHUNK_SECONDS,
        "audio": src.tracks.iter().filter(|t| t.kind == "audio").count(),
        "subtitles": src.tracks.iter().filter(|t| t.kind == "subtitle").count(),
    }))
}

/// Adds a film to the queue. `input`: a file or a Jellyfin direct-stream address (never shown back);
/// `dir`: the folder chosen in the settings (default: Vidéos\Kaona 60 i-s).
#[tauri::command]
pub fn prepare60_add(app: tauri::AppHandle, input: String, title: String, item: Option<serde_json::Value>, dir: Option<String>, live: Option<bool>) -> Result<Job, String> {
    let live = live.unwrap_or(false);
    let chunk_seconds = if live { LIVE_CHUNK_SECONDS } else { CHUNK_SECONDS };
    let tools = app_tools(&app)?;
    let src = probe(&tools, &input)?;
    let p = plan(&src, chunk_seconds)?;
    let (video, other) = estimate_bytes(&src, &p, &Encode::default());
    let dir = dir.filter(|d| !d.trim().is_empty()).map(PathBuf::from).unwrap_or_else(default_dir);
    let name = safe_name(&title);
    let output = dir.join(format!("{name} - 60fps.mkv"));
    let id = format!("{:x}{:04x}", now_s(), std::process::id() as u16 ^ (output.to_string_lossy().len() as u16));
    let job = Job {
        id: id.clone(),
        item: item.unwrap_or(serde_json::Value::Null),
        title,
        status: "attente".into(),
        output: output.to_string_lossy().into_owned(),
        error: String::new(),
        progress: Progress { phase: "attente".into(), chunks: p.chunks.len(), frames_total: p.total_out, ..Default::default() },
        created_at: now_s(),
        finished_at: 0,
        out_bytes: 0,
        estimate_bytes: video + other,
        input,
        work: dir.join(".kaona-60").join(&id).to_string_lossy().into_owned(),
        live,
        chunk_seconds,
    };
    {
        let mut q = QUEUE.lock().map_err(|_| "file empoisonnée")?;
        load(&app, &mut q);
        if q.jobs.iter().any(|j| j.output == job.output && !matches!(j.status.as_str(), "fini" | "erreur" | "annule")) {
            return Err("ce film est déjà dans la file".into());
        }
        q.jobs.push(job.clone());
        // « Regarder » : the job being computed (not a live one) gives way; it resumes afterwards from its chunks.
        if live {
            if let Some((rid, c)) = q.running.clone() {
                if q.jobs.iter().any(|j| j.id == rid && !j.live) {
                    c.yield_now();
                }
            }
        }
        save(&app, &q);
    }
    crate::mpv::propose([output]);
    start_worker(app);
    Ok(public(&job))
}

#[tauri::command]
pub fn prepare60_list(app: tauri::AppHandle) -> Vec<Job> {
    let Ok(mut q) = QUEUE.lock() else { return Vec::new() };
    load(&app, &mut q);
    crate::mpv::propose(q.jobs.iter().map(|j| PathBuf::from(&j.output)));
    q.jobs.iter().map(public).collect()
}

/// `action`: "pause", "resume", "cancel", "remove", "delete" (the prepared file with it) (a finished, failed or cancelled job leaves the list; the
/// prepared file stays). `input`: with « resume », the film's address again (a Jellyfin one is not kept on disk).
#[tauri::command]
pub fn prepare60_control(app: tauri::AppHandle, id: String, action: String, input: Option<String>) -> Result<Vec<Job>, String> {
    let restart = {
        let mut q = QUEUE.lock().map_err(|_| "file empoisonnée")?;
        load(&app, &mut q);
        let running = q.running.as_ref().filter(|(rid, _)| *rid == id).map(|(_, c)| c.clone());
        let Some(i) = q.jobs.iter().position(|j| j.id == id) else { return Err("travail inconnu".into()) };
        let mut restart = false;
        match action.as_str() {
            "pause" => {
                if let Some(c) = &running {
                    c.pause();
                }
                if matches!(q.jobs[i].status.as_str(), "calcul" | "assemblage" | "attente") {
                    q.jobs[i].status = "pause".into();
                }
            }
            "resume" => {
                if let Some(c) = &running {
                    c.resume();
                    q.jobs[i].status = if q.jobs[i].progress.phase == "assemblage" { "assemblage".into() } else { "calcul".into() };
                } else if matches!(q.jobs[i].status.as_str(), "pause" | "erreur") {
                    if let Some(inp) = input.filter(|x| !x.trim().is_empty()) {
                        q.jobs[i].input = inp;
                    }
                    if q.jobs[i].input.is_empty() {
                        return Err("la source du film est à redonner (adresse Jellyfin)".into());
                    }
                    q.jobs[i].status = "attente".into();
                    q.jobs[i].error.clear();
                    restart = true;
                }
            }
            "cancel" => {
                if let Some(c) = &running {
                    q.jobs[i].status = "annule".into();
                    c.cancel();
                } else if q.jobs[i].status != "fini" {
                    q.jobs[i].status = "annule".into();
                    remove_work(&q.jobs[i].work);
                }
            }
            "remove" | "delete" => {
                if running.is_some() || !matches!(q.jobs[i].status.as_str(), "fini" | "erreur" | "annule") {
                    return Err("arrête d’abord ce travail".into());
                }
                remove_work(&q.jobs[i].work);
                if action == "delete" {
                    // The prepared file too (« Supprimer la version 60 i/s »).
                    let _ = std::fs::remove_file(&q.jobs[i].output);
                }
                q.jobs.remove(i);
            }
            _ => return Err("action inconnue".into()),
        }
        save(&app, &q);
        restart
    };
    if restart {
        start_worker(app.clone());
    }
    Ok(prepare60_list(app))
}

/// A Kaona quitting stops the job where it is (the chunks made stay; « reprendre » goes on from the next one).
pub fn shutdown(app: &tauri::AppHandle) {
    if let Ok(mut q) = QUEUE.lock() {
        let Some((id, c)) = q.running.clone() else { return };
        if let Some(j) = q.jobs.iter_mut().find(|j| j.id == id) {
            j.status = "pause".into();
        }
        save(app, &q);
        c.kill_now();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn src_1080() -> Source {
        Source {
            container: "matroska,webm".into(),
            video_index: 0,
            codec: "hevc".into(),
            pix_fmt: "yuv420p10le".into(),
            width: 3840,
            height: 1600,
            fps: Rat::new(24000, 1001),
            ten_bit: true,
            hdr: "hdr10".into(),
            primaries: "bt2020".into(),
            transfer: "smpte2084".into(),
            space: "bt2020nc".into(),
            dolby_vision: None,
            duration: 7200.0,
            video_offset: 0.0,
            frames: 172_628,
            mastering: None,
            light: None,
            tracks: vec![
                Track { index: 1, kind: "audio".into(), codec: "truehd".into(), ..Default::default() },
                Track { index: 2, kind: "subtitle".into(), codec: "hdmv_pgs_subtitle".into(), ..Default::default() },
                Track { index: 3, kind: "subtitle".into(), codec: "mov_text".into(), ..Default::default() },
                Track { index: 4, kind: "attachment".into(), codec: "ttf".into(), ..Default::default() },
            ],
            size: 0,
            other_bytes: 0,
        }
    }

    #[test]
    fn plan_cuts_exact_chunks() {
        let s = src_1080();
        let p = plan(&s, 300.0).unwrap();
        assert_eq!(p.ratio, Rat::new(5, 2));
        assert_eq!(p.dst_fps, Rat::new(60000, 1001));
        assert_eq!((p.width, p.height), (1920, 800));
        assert!(p.scaled && p.hw_decode);
        assert_eq!(p.matrix, "2020ncl");
        assert_eq!(p.chunks.iter().map(|c| c.count).sum::<u64>(), s.frames);
        for c in &p.chunks[..p.chunks.len() - 1] {
            assert_eq!(c.count % 2, 0);
            assert_eq!(c.out_count * 2, c.count * 5);
            assert!(c.look_ahead);
        }
        let last = p.chunks.last().unwrap();
        assert!(!last.look_ahead);
        assert_eq!(p.total_out, p.chunks.iter().map(|c| c.out_count).sum::<u64>());
        // 25 i/s → 60: 12/5, chunks of a multiple of 5.
        let mut pal = s.clone();
        pal.fps = Rat::new(25, 1);
        let p = plan(&pal, 300.0).unwrap();
        assert_eq!(p.ratio, Rat::new(12, 5));
        assert!(p.chunks[..p.chunks.len() - 1].iter().all(|c| c.count % 5 == 0 && c.out_count * 5 == c.count * 12));
        let mut dv5 = s.clone();
        dv5.dolby_vision = Some(5);
        assert!(plan(&dv5, 300.0).is_err());
        let mut fast = s.clone();
        fast.fps = Rat::new(60000, 1001);
        assert!(plan(&fast, 300.0).is_err());
    }

    #[test]
    fn commands_seek_and_map() {
        let mut s = src_1080();
        s.video_offset = 0.042;
        let p = plan(&s, 300.0).unwrap();
        let c = &p.chunks[1];
        let cmd = chunk_commands(&s, &p, c, "in.mkv", Path::new("s.json"), Path::new("p.vpy"), Path::new("c.hevc"), &Encode::default());
        let ss = cmd.decode.iter().position(|a| a == "-ss").unwrap();
        let t: f64 = cmd.decode[ss + 1].parse().unwrap();
        assert!((t - (0.042 + (c.first as f64 - 0.5) * 1001.0 / 24000.0)).abs() < 1e-5);
        assert!(cmd.decode.contains(&(c.count + 1).to_string()));
        assert!(cmd.encode.contains(&c.out_count.to_string()));
        assert!(cmd.encode.windows(2).any(|w| w[0] == "-bf" && w[1] == "0"));
        let first = chunk_commands(&s, &p, &p.chunks[0], "in.mkv", Path::new("s"), Path::new("p"), Path::new("c"), &Encode::default());
        assert!(!first.decode.contains(&"-ss".to_string()));
        let m = mux_command(&s, &p, "in.mkv", Path::new("o.mkv.part"), None, false);
        let live = mux_command(&s, &p, "in.mkv", Path::new("o.mkv"), None, true);
        assert!(live.windows(2).any(|w| w[0] == "-max_interleave_delta" && w[1] == "1000000"), "live : une seconde, pas d'attente des sous-titres");
        assert!(live.iter().any(|a| a == "-flush_packets"));
        assert!(live.windows(4).any(|w| w[0] == "-f" && w[1] == "nut" && w[2] == "-i" && w[3] == "-"), "live : l'image horodatée (NUT)");
        assert_eq!(live.iter().filter(|a| *a == "in.mkv").count(), 2, "live : la source lue deux fois (son, sous-titres)");
        assert!(m.windows(2).any(|w| w[0] == "-max_interleave_delta" && w[1] == "0"));
        let j = m.join(" ");
        assert!(j.contains("-itsoffset 0.042000 -f hevc -i -"));
        assert!(j.contains("-map 1:1 -map 1:2 -map 1:3 -map 1:4"));
        assert!(j.contains("-c:s:1 srt") && !j.contains("-c:s:0"));
        assert!(j.contains("-map_chapters 1"));
    }

    #[test]
    fn sei_bytes_and_injection() {
        let m = Mastering { red: [34000, 16000], green: [13250, 34500], blue: [7500, 3000], white: [15635, 16450], max_lum: 10_000_000, min_lum: 50 };
        let l = LightLevel { max_cll: 186, max_fall: 147 };
        let sei = hdr_sei(Some(&m), Some(&l));
        assert_eq!(&sei[..6], &[0, 0, 0, 1, 0x4E, 0x01]);
        assert_eq!(sei[6], 137);
        assert_eq!(sei[7], 24);
        // green first: 13250 = 0x33C2
        assert_eq!(&sei[8..10], &[0x33, 0xC2]);
        assert_eq!(*sei.last().unwrap(), 0x80);
        assert!(!sei[4..].windows(3).any(|w| w == [0, 0, 1] || w == [0, 0, 0]));
        assert!(hdr_sei(None, None).is_empty());
        // A stream: VPS, SPS, PPS, IDR slice (first), IDR slice (not first), TRAIL slice, then CRA.
        let mut s = Vec::new();
        for nal in [[0x40u8, 1, 0x0c], [0x42, 1, 0x01], [0x44, 1, 0xc1], [0x26, 1, 0xaf], [0x26, 1, 0x2f], [0x02, 1, 0xd0], [0x2A, 1, 0x80]] {
            s.extend([0, 0, 0, 1]);
            s.extend(nal);
            s.extend([0x11, 0x22, 0x33]);
        }
        let mut out = Vec::new();
        let marked = inject_sei(&s[..], &mut out, &sei).unwrap();
        assert_eq!(marked, 2, "the IDR's first slice and the CRA");
        assert_eq!(out.len(), s.len() + 2 * sei.len());
        // Byte by byte reading (block boundaries everywhere) gives the same.
        struct OneByOne<'a>(&'a [u8]);
        impl Read for OneByOne<'_> {
            fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
                if self.0.is_empty() || b.is_empty() {
                    return Ok(0);
                }
                b[0] = self.0[0];
                self.0 = &self.0[1..];
                Ok(1)
            }
        }
        let mut out2 = Vec::new();
        assert_eq!(inject_sei(OneByOne(&s), &mut out2, &sei).unwrap(), 2);
        assert_eq!(out, out2);
    }

    #[test]
    fn the_logs_left_in_a_work_folder_are_cut() {
        let dir = std::env::temp_dir().join(format!("kaona-p60-logs-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("decode.log"), "http://h.example.com/Videos/1/stream?api_key=invented : Input/output error\n").unwrap();
        std::fs::write(dir.join("vspipe.log"), "Output 24 frames\n").unwrap();
        shorten_logs(&dir);
        assert_eq!(std::fs::read_to_string(dir.join("decode.log")).unwrap(), "http://h.example.com/Videos/1/stream : Input/output error\n");
        assert_eq!(std::fs::read_to_string(dir.join("vspipe.log")).unwrap(), "Output 24 frames\n");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn redacts_tokens() {
        assert_eq!(redact("http://h/Videos/1/stream?static=true&api_key=abc123&x=1"), "http://h/Videos/1/stream");
        assert_eq!(redact("http://alice:invented@h:8096/a.mkv?token=invented: refused"), "http://h:8096/a.mkv refused");
        assert_eq!(redact("X-Emby-Token=invented api_key=invented&x=1"), "X-Emby-Token=… api_key=…&x=1");
        assert_eq!(redact("rien"), "rien");
        assert_eq!(safe_name("Film: le retour?"), "Film le retour");
    }
}
