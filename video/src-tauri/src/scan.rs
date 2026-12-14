//! Local video folder scanner & filename metadata extractor (Dolby Vision, HDR10, 4K, Atmos).

use serde::Serialize;
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

const VIDEO_EXTS: &[&str] = &[
    "mkv", "mp4", "m4v", "mov", "avi", "webm", "ts", "m2ts", "wmv",
];

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScannedVideo {
    pub id: String,
    pub path: String,
    pub folder: String,
    pub title: String,
    pub year: Option<u32>,
    pub container: String,
    pub size: u64,
    pub mtime: u64,
    pub dv_profile: String,
    pub hdr_type: String,
    pub resolution: String,
    pub audio_tag: String,
}

fn cyrb53(s: &str) -> String {
    let mut h1: u32 = 0xdeadbeef;
    let mut h2: u32 = 0x41c6ce57;
    for ch in s.encode_utf16() {
        h1 = (h1 ^ (ch as u32)).wrapping_mul(2654435761);
        h2 = (h2 ^ (ch as u32)).wrapping_mul(1597334677);
    }
    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2246822507);
    h1 ^= (h2 ^ (h2 >> 13)).wrapping_mul(3266489909);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2246822507);
    h2 ^= (h1 ^ (h1 >> 13)).wrapping_mul(3266489909);
    let combined = ((h2 & 0x1f_ffff) as u64) * 4294967296 + (h1 as u64);
    format!("local:{:x}", combined)
}

pub fn parse_video_filename(stem: &str) -> (String, Option<u32>, String, String, String, String) {
    let upper = stem.to_uppercase();

    // Detect Dolby Vision & profile
    let has_dv = upper.contains("DOVI")
        || upper.contains("DOLBY.VISION")
        || upper.contains("DOLBY VISION")
        || upper.contains("DOLBYVISION")
        || upper.contains(".DV.")
        || upper.contains(" DV ")
        || upper.contains("-DV-");

    let dv_profile = if has_dv {
        if upper.contains("P7") || upper.contains("PROFILE.7") || upper.contains("PROFILE 7") || upper.contains("FEL") || upper.contains("MEL") {
            "P7".to_string()
        } else if upper.contains("P8") || upper.contains("PROFILE.8") || upper.contains("PROFILE 8") {
            "P8".to_string()
        } else if upper.contains("P5") || upper.contains("PROFILE.5") || upper.contains("PROFILE 5") {
            "P5".to_string()
        } else {
            "DV".to_string()
        }
    } else {
        String::new()
    };

    let hdr_type = if has_dv && (upper.contains("HDR10+") || upper.contains("HDR10") || upper.contains("HDR")) {
        "Dolby Vision · HDR10".to_string()
    } else if has_dv {
        "Dolby Vision".to_string()
    } else if upper.contains("HDR10+") {
        "HDR10+".to_string()
    } else if upper.contains("HDR10") || upper.contains(".HDR.") || upper.contains(" HDR ") {
        "HDR10".to_string()
    } else if upper.contains("HLG") {
        "HLG".to_string()
    } else {
        String::new()
    };

    let resolution = if upper.contains("2160P") || upper.contains("4K") || upper.contains("UHD") {
        "4K UHD".to_string()
    } else if upper.contains("1080P") {
        "1080p".to_string()
    } else if upper.contains("720P") {
        "720p".to_string()
    } else {
        String::new()
    };

    let audio_tag = if upper.contains("ATMOS") && upper.contains("TRUEHD") {
        "TrueHD Atmos".to_string()
    } else if upper.contains("ATMOS") {
        "Dolby Atmos".to_string()
    } else if upper.contains("TRUEHD") {
        "TrueHD".to_string()
    } else if upper.contains("DTS-HD") || upper.contains("DTS.HD") || upper.contains("DTS-X") {
        "DTS-HD".to_string()
    } else if upper.contains("EAC3") || upper.contains("DDP") || upper.contains("DD+") {
        "Dolby Digital+".to_string()
    } else {
        String::new()
    };

    // Clean title & year
    let tokens: Vec<&str> = stem
        .split(|c: char| c == '.' || c == '_' || c == '(' || c == ')' || c == '[' || c == ']')
        .map(|t| t.trim())
        .filter(|t| !t.is_empty())
        .collect();

    let stop_words = [
        "2160P", "1080P", "720P", "4K", "UHD", "BLURAY", "BLU-RAY", "REMUX", "WEB-DL", "WEBDL",
        "WEBRIP", "HDR", "HDR10", "HDR10+", "DOVI", "DV", "HEVC", "X265", "H265", "X264", "H264",
        "AV1", "MULTI", "TRUEHD", "ATMOS", "DTS", "PROPER", "REPACK",
    ];

    let mut title_parts: Vec<&str> = Vec::new();
    let mut year: Option<u32> = None;

    for (idx, tok) in tokens.iter().enumerate() {
        let up = tok.to_uppercase();
        if idx > 0 {
            if let Ok(y) = tok.parse::<u32>() {
                if (1920..=2035).contains(&y) {
                    year = Some(y);
                    break;
                }
            }
            if stop_words.contains(&up.as_str()) {
                break;
            }
        }
        title_parts.push(tok);
    }

    let clean_title = if title_parts.is_empty() {
        stem.replace('.', " ").replace('_', " ")
    } else {
        title_parts.join(" ")
    };

    (clean_title.trim().to_string(), year, dv_profile, hdr_type, resolution, audio_tag)
}

/// Inspects the binary header (first 256 KB) of a Matroska (.mkv) or MP4/MOV (.mp4, .m4v, .mov)
/// file to detect Dolby Vision `dvcC` / `dvvC` (`DOVIDecoderConfigurationRecord`) profiles (P5, P7, P8)
/// and TrueHD / E-AC3 Atmos tracks even when the filename contains no tags.
pub fn parse_dovi_header_bytes(buf: &[u8]) -> (Option<String>, Option<String>, Option<String>) {
    let mut dv_profile: Option<String> = None;
    let mut hdr_type: Option<String> = None;
    let mut audio_tag: Option<String> = None;

    // 1. Search for ISO-BMFF `dvcC` / `dvvC` box or Matroska BlockAdditionMapping `dvcC`/`dvvC`
    for i in 0..buf.len().saturating_sub(12) {
        let tag = &buf[i..i + 4];
        if tag == b"dvcC" || tag == b"dvvC" {
            // In MP4 boxes: [b"dvcC", ver_major(1), ver_minor(0), b2, b3, b4]
            // In Matroska EBML BlockAddIDExtraData (`0x41 0xEE` + vint length): may have 2-4 bytes between tag and record
            for offset in [4usize, 6, 7, 8] {
                if i + offset + 5 <= buf.len() {
                    let major = buf[i + offset];
                    let minor = buf[i + offset + 1];
                    let b2 = buf[i + offset + 2];
                    let b3 = buf[i + offset + 3];
                    let b4 = buf[i + offset + 4];
                    let prof = (b2 >> 1) & 0x7F;
                    let rpu_present = (b3 >> 2) & 0x01;
                    let el_present = (b3 >> 1) & 0x01;
                    let bl_compat = (b4 >> 4) & 0x0F;

                    if major == 1 && minor == 0 && rpu_present == 1 && matches!(prof, 4 | 5 | 7 | 8 | 9 | 10) {
                        let p_str = match prof {
                            5 => "P5".to_string(),
                            7 => {
                                if el_present == 1 {
                                    "P7".to_string()
                                } else {
                                    "P7".to_string()
                                }
                            }
                            8 => "P8".to_string(),
                            p => format!("P{}", p),
                        };
                        let h_str = if prof == 7 || (prof == 8 && (bl_compat == 1 || bl_compat == 6)) {
                            "Dolby Vision · HDR10".to_string()
                        } else if prof == 8 && bl_compat == 4 {
                            "Dolby Vision · HLG".to_string()
                        } else {
                            "Dolby Vision".to_string()
                        };
                        dv_profile = Some(p_str);
                        hdr_type = Some(h_str);
                        break;
                    }
                }
            }
            if dv_profile.is_some() {
                break;
            }
        } else if (tag == b"dvhe" || tag == b"dvh1" || tag == b"dav1") && dv_profile.is_none() {
            dv_profile = Some("DV".to_string());
            hdr_type = Some("Dolby Vision".to_string());
        }
    }

    // 2. Detect Matroska / MP4 audio codec signatures in header
    if twoway_contains(buf, b"A_TRUEHD") || twoway_contains(buf, b"mlpa") {
        audio_tag = Some("TrueHD Atmos".to_string());
    } else if twoway_contains(buf, b"A_EAC3") || twoway_contains(buf, b"ec-3") {
        audio_tag = Some("Dolby Digital+".to_string());
    } else if twoway_contains(buf, b"A_DTS") || twoway_contains(buf, b"dtsh") {
        audio_tag = Some("DTS-HD".to_string());
    }

    (dv_profile, hdr_type, audio_tag)
}

fn twoway_contains(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || haystack.len() < needle.len() {
        return false;
    }
    haystack.windows(needle.len()).any(|w| w == needle)
}

fn probe_file_header(path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(mut f) = File::open(path) else {
        return (None, None, None);
    };
    let mut buf = vec![0u8; 256 * 1024];
    let Ok(n) = f.read(&mut buf) else {
        return (None, None, None);
    };
    buf.truncate(n);
    parse_dovi_header_bytes(&buf)
}

pub fn inspect_path(path: &Path, folder: &str) -> Option<ScannedVideo> {
    let ext = path.extension()?.to_str()?.to_lowercase();
    if !VIDEO_EXTS.contains(&ext.as_str()) {
        return None;
    }
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() {
        return None;
    }
    let size = meta.len();
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let stem = path.file_stem()?.to_string_lossy();
    let (title, year, mut dv_profile, mut hdr_type, resolution, mut audio_tag) =
        parse_video_filename(&stem);

    // If the filename didn't explicitly specify Dolby Vision or audio tags, inspect the binary header!
    if dv_profile.is_empty() || audio_tag.is_empty() {
        let (bin_dv, bin_hdr, bin_audio) = probe_file_header(path);
        if dv_profile.is_empty() {
            if let Some(dv) = bin_dv {
                dv_profile = dv;
            }
        }
        if hdr_type.is_empty() {
            if let Some(hdr) = bin_hdr {
                hdr_type = hdr;
            }
        }
        if audio_tag.is_empty() {
            if let Some(aud) = bin_audio {
                audio_tag = aud;
            }
        }
    }

    let full_path = path.to_string_lossy().into_owned();

    Some(ScannedVideo {
        id: cyrb53(&full_path),
        path: full_path,
        folder: folder.to_string(),
        title,
        year,
        container: ext.to_uppercase(),
        size,
        mtime,
        dv_profile,
        hdr_type,
        resolution,
        audio_tag,
    })
}

#[tauri::command]
pub async fn scan_video_folders(folders: Vec<String>) -> Result<Vec<ScannedVideo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut results = Vec::new();
        for folder in folders {
            let root = Path::new(&folder);
            if !root.exists() {
                continue;
            }
            for entry in WalkDir::new(root)
                .follow_links(true)
                .max_depth(6)
                .into_iter()
                .filter_map(|e| e.ok())
            {
                if let Some(video) = inspect_path(entry.path(), &folder) {
                    results.push(video);
                }
            }
        }
        results.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn inspect_local_video(path: String) -> Result<ScannedVideo, String> {
    let p = Path::new(&path);
    let folder = p
        .parent()
        .map(|d| d.to_string_lossy().into_owned())
        .unwrap_or_default();
    inspect_path(p, &folder).ok_or_else(|| "Fichier vidéo non reconnu ou introuvable".into())
}

/// A tool shipped with the app in `lib/` (scripts/setup-tools.mjs, the Atelier): beside the exe in a
/// release (Windows: `lib\` next to it, the Mac: Contents/Resources/lib), and `src-tauri/lib/` while
/// building (`target/debug/` is two folders below). The first that exists, or nothing.
pub fn bundled_tool(file: &str) -> Option<String> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let mut paths = vec![dir.join("lib").join(file), dir.join(file)];
    if let Some(res) = dir.parent() {
        paths.push(res.join("Resources").join("lib").join(file));
    }
    if cfg!(debug_assertions) {
        if let Some(up) = dir.parent().and_then(|p| p.parent()) {
            paths.push(up.join("lib").join(file));
        }
        // A debug build whose target folder is elsewhere (CARGO_TARGET_DIR): the crate's own lib/.
        paths.push(std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("lib").join(file));
    }
    paths
        .into_iter()
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

fn mediainfo_candidates() -> Vec<String> {
    #[allow(unused_mut)]
    let mut out = Vec::new();
    // The Atelier's own MediaInfo first (official CLI, a version known), then one installed.
    #[cfg(target_os = "windows")]
    if let Some(p) = bundled_tool("mediainfo.exe") {
        out.push(p);
    }
    #[cfg(not(target_os = "windows"))]
    if let Some(p) = bundled_tool("mediainfo") {
        out.push(p);
    }
    out.push("mediainfo".to_string());
    #[cfg(target_os = "windows")]
    {
        out.push(r"C:\Program Files\MediaInfo\MediaInfo.exe".to_string());
        out.push(r"C:\Program Files (x86)\MediaInfo\MediaInfo.exe".to_string());
        out.push(r"C:\Program Files\MediaInfo CLI\mediainfo.exe".to_string());
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(format!(r"{}\Programs\MediaInfo\MediaInfo.exe", local));
            out.push(format!(r"{}\Microsoft\WinGet\Links\mediainfo.exe", local));
        }
    }
    #[cfg(target_os = "macos")]
    {
        out.push("/opt/homebrew/bin/mediainfo".to_string());
        out.push("/usr/local/bin/mediainfo".to_string());
    }
    #[cfg(target_os = "linux")]
    {
        out.push("/usr/bin/mediainfo".to_string());
        out.push("/usr/local/bin/mediainfo".to_string());
    }
    out
}

fn ffprobe_candidates() -> Vec<String> {
    #[allow(unused_mut)]
    let mut out = vec!["ffprobe".to_string()];
    #[cfg(target_os = "windows")]
    {
        out.push(r"C:\Program Files\ffmpeg\bin\ffprobe.exe".to_string());
        out.push(r"C:\ffmpeg\bin\ffprobe.exe".to_string());
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            out.push(format!(r"{}\Microsoft\WinGet\Links\ffprobe.exe", local));
        }
    }
    #[cfg(target_os = "macos")]
    {
        out.push("/opt/homebrew/bin/ffprobe".to_string());
        out.push("/usr/local/bin/ffprobe".to_string());
    }
    out
}

fn run_hidden_cmd(bin: &str, args: &[&str]) -> Option<String> {
    let mut cmd = std::process::Command::new(bin);
    cmd.args(args);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().ok()?;
    if !output.status.success() || output.stdout.is_empty() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn run_mediainfo_cli(path: &str, json: bool) -> Option<String> {
    for bin in mediainfo_candidates() {
        let res = if json {
            run_hidden_cmd(&bin, &["--Output=JSON", path])
        } else {
            run_hidden_cmd(&bin, &[path])
        };
        if let Some(txt) = res {
            if !txt.trim().is_empty() {
                return Some(txt);
            }
        }
    }
    None
}

fn run_ffprobe_tracks(path: &str, size: u64) -> Option<Vec<serde_json::Value>> {
    for bin in ffprobe_candidates() {
        let Some(raw) = run_hidden_cmd(
            &bin,
            &[
                "-v",
                "quiet",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                "-show_chapters",
                path,
            ],
        ) else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let mut tracks = Vec::new();
        let fmt = &parsed["format"];
        let fmt_name = fmt["format_long_name"]
            .as_str()
            .or_else(|| fmt["format_name"].as_str())
            .unwrap_or("Matroska");
        let container = if fmt_name.to_lowercase().contains("matroska") {
            "Matroska"
        } else if fmt_name.to_lowercase().contains("mp4") || fmt_name.to_lowercase().contains("mov") {
            "MPEG-4"
        } else {
            fmt_name
        };
        let mut general = serde_json::json!({
            "@type": "General",
            "CompleteName": path,
            "Format": container,
            "FileSize": size.to_string(),
        });
        if let Some(dur) = fmt["duration"].as_str() {
            general["Duration"] = serde_json::Value::String(dur.to_string());
        }
        if let Some(br) = fmt["bit_rate"].as_str() {
            general["OverallBitRate"] = serde_json::Value::String(br.to_string());
        }
        if let Some(tags) = fmt["tags"].as_object() {
            if let Some(t) = tags.get("title").or_else(|| tags.get("TITLE")).and_then(|v| v.as_str()) {
                general["Title"] = serde_json::Value::String(t.to_string());
            }
            if let Some(enc) = tags.get("encoder").or_else(|| tags.get("WRITING_APP")).and_then(|v| v.as_str()) {
                general["Encoded_Application"] = serde_json::Value::String(enc.to_string());
            }
            if let Some(dt) = tags.get("creation_time").and_then(|v| v.as_str()) {
                general["Encoded_Date"] = serde_json::Value::String(dt.to_string());
            }
        }
        tracks.push(general);

        let mut audio_idx = 0usize;
        let mut text_idx = 0usize;
        if let Some(streams) = parsed["streams"].as_array() {
            for s in streams {
                let codec_type = s["codec_type"].as_str().unwrap_or("");
                let codec_name = s["codec_name"].as_str().unwrap_or("");
                let codec_lower = codec_name.to_lowercase();
                let profile = s["profile"].as_str().unwrap_or("");
                let tags = s["tags"].as_object();
                let disp = s["disposition"].as_object();
                let is_default = disp.and_then(|d| d.get("default")).and_then(|v| v.as_i64()) == Some(1);
                let is_forced = disp.and_then(|d| d.get("forced")).and_then(|v| v.as_i64()) == Some(1);
                let lang = tags
                    .and_then(|t| t.get("language").or_else(|| t.get("LANGUAGE")))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let title = tags
                    .and_then(|t| t.get("title").or_else(|| t.get("TITLE")))
                    .and_then(|v| v.as_str())
                    .unwrap_or("");

                if codec_type == "video" {
                    let format_label = match codec_lower.as_str() {
                        "hevc" | "h265" => "HEVC",
                        "h264" | "avc" => "AVC",
                        "av1" => "AV1",
                        "vp9" => "VP9",
                        other => other,
                    };
                    let mut v = serde_json::json!({
                        "@type": "Video",
                        "Format": format_label,
                        "Format_Profile": profile,
                    });
                    if let Some(w) = s["width"].as_i64() {
                        v["Width"] = serde_json::Value::String(w.to_string());
                    }
                    if let Some(h) = s["height"].as_i64() {
                        v["Height"] = serde_json::Value::String(h.to_string());
                    }
                    if let Some(r_fps) = s["avg_frame_rate"].as_str().or_else(|| s["r_frame_rate"].as_str()) {
                        if let Some((num, den)) = r_fps.split_once('/') {
                            if let (Ok(n), Ok(d)) = (num.parse::<f64>(), den.parse::<f64>()) {
                                if d > 0.0 {
                                    v["FrameRate"] = serde_json::Value::String(format!("{:.3}", n / d));
                                }
                            }
                        }
                    }
                    if let Some(bits) = s["bits_per_raw_sample"].as_str() {
                        v["BitDepth"] = serde_json::Value::String(bits.to_string());
                    } else if s["pix_fmt"].as_str().unwrap_or("").contains("10") {
                        v["BitDepth"] = serde_json::Value::String("10".to_string());
                    }
                    if let Some(br) = s["bit_rate"].as_str() {
                        v["BitRate"] = serde_json::Value::String(br.to_string());
                    }
                    if let Some(cp) = s["color_primaries"].as_str() {
                        v["colour_primaries"] = serde_json::Value::String(cp.to_uppercase().replace("BT", "BT."));
                    }
                    if let Some(ct) = s["color_transfer"].as_str() {
                        let tr = match ct {
                            "smpte2084" => "PQ",
                            "arib-std-b67" => "HLG",
                            other => other,
                        };
                        v["transfer_characteristics"] = serde_json::Value::String(tr.to_string());
                    }
                    if let Some(side_list) = s["side_data_list"].as_array() {
                        for sd in side_list {
                            let sd_type = sd["side_data_type"].as_str().unwrap_or("");
                            if sd_type.contains("DOVI") {
                                let dv_prof = sd["dv_profile"].as_i64().unwrap_or(8);
                                let compat = sd["dv_bl_signal_compatibility_id"].as_i64().unwrap_or(1);
                                v["HDR_Format"] = serde_json::Value::String("Dolby Vision / SMPTE ST 2086".into());
                                v["HDR_Format_Profile"] = serde_json::Value::String(format!("dvhe.0{} / ", dv_prof));
                                v["HDR_Format_Settings"] = serde_json::Value::String("BL+RPU / ".into());
                                v["HDR_Format_Compatibility"] = serde_json::Value::String(if compat == 1 { "HDR10 / ".into() } else { " / ".into() });
                            } else if sd_type.contains("Content light level") {
                                if let Some(mcll) = sd["max_content"].as_i64() {
                                    v["MaxCLL"] = serde_json::Value::String(format!("{} cd/m2", mcll));
                                }
                                if let Some(mfall) = sd["max_average"].as_i64() {
                                    v["MaxFALL"] = serde_json::Value::String(format!("{} cd/m2", mfall));
                                }
                            }
                        }
                    }
                    tracks.push(v);
                } else if codec_type == "audio" {
                    audio_idx += 1;
                    let fmt_audio = match codec_lower.as_str() {
                        "truehd" => "MLP FBA",
                        "eac3" => "E-AC-3",
                        "ac3" => "AC-3",
                        "dts" | "dca" => "DTS",
                        "aac" => "AAC",
                        "flac" => "FLAC",
                        "opus" => "Opus",
                        other => other,
                    };
                    let mut a = serde_json::json!({
                        "@type": "Audio",
                        "@typeorder": audio_idx.to_string(),
                        "Format": fmt_audio,
                        "Format_Commercial_IfAny": if profile.contains("Atmos") { format!("{} Atmos", fmt_audio) } else { profile.to_string() },
                        "Channels": s["channels"].as_i64().unwrap_or(2).to_string(),
                        "ChannelLayout": s["channel_layout"].as_str().unwrap_or(""),
                        "Language": lang,
                        "Title": title,
                        "Default": if is_default { "Yes" } else { "No" },
                        "Forced": if is_forced { "Yes" } else { "No" },
                    });
                    if let Some(br) = s["bit_rate"].as_str() {
                        a["BitRate"] = serde_json::Value::String(br.to_string());
                    }
                    tracks.push(a);
                } else if codec_type == "subtitle" {
                    text_idx += 1;
                    let fmt_sub = match codec_lower.as_str() {
                        "subrip" | "srt" => "UTF-8",
                        "ass" | "ssa" => "ASS",
                        "hdmv_pgs_subtitle" | "pgssub" => "PGS",
                        "dvd_subtitle" | "dvdsub" => "VobSub",
                        "webvtt" => "WebVTT",
                        other => other,
                    };
                    tracks.push(serde_json::json!({
                        "@type": "Text",
                        "@typeorder": text_idx.to_string(),
                        "Format": fmt_sub,
                        "Language": lang,
                        "Title": title,
                        "Default": if is_default { "Yes" } else { "No" },
                        "Forced": if is_forced { "Yes" } else { "No" },
                    }));
                }
            }
        }

        if let Some(chapters) = parsed["chapters"].as_array() {
            if !chapters.is_empty() {
                let mut extra = serde_json::Map::new();
                for (idx, ch) in chapters.iter().enumerate() {
                    let start = ch["start_time"]
                        .as_str()
                        .and_then(|v| v.parse::<f64>().ok())
                        .unwrap_or(0.0);
                    let secs = start as u64;
                    let hh = secs / 3600;
                    let mm = (secs % 3600) / 60;
                    let ss = secs % 60;
                    let ms = ((start.fract()) * 1000.0).round() as u64;
                    let key = format!("_{:02}_{:02}_{:02}_{:03}", hh, mm, ss, ms);
                    let ch_title = ch["tags"]["title"]
                        .as_str()
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| format!("Chapitre {}", idx + 1));
                    extra.insert(key, serde_json::Value::String(ch_title));
                }
                tracks.push(serde_json::json!({
                    "@type": "Menu",
                    "extra": extra,
                }));
            }
        }

        return Some(tracks);
    }
    None
}

fn build_builtin_mediainfo_tracks(path: &Path, size: u64, mtime: u64) -> Vec<serde_json::Value> {
    let full_path = path.to_string_lossy().into_owned();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mkv")
        .to_lowercase();
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let (clean_title, _year, mut dv_profile, mut hdr_type, resolution, mut audio_tag) =
        parse_video_filename(&stem);

    let (bin_dv, bin_hdr, bin_audio) = probe_file_header(path);
    if dv_profile.is_empty() {
        if let Some(dv) = bin_dv {
            dv_profile = dv;
        }
    }
    if hdr_type.is_empty() {
        if let Some(hdr) = bin_hdr {
            hdr_type = hdr;
        }
    }
    if audio_tag.is_empty() {
        if let Some(aud) = bin_audio {
            audio_tag = aud;
        }
    }

    let container = match ext.as_str() {
        "mkv" => "Matroska",
        "mp4" | "m4v" => "MPEG-4",
        "mov" => "QuickTime",
        "ts" | "m2ts" => "MPEG-TS",
        "webm" => "WebM",
        "avi" => "AVI",
        _ => "Matroska",
    };

    let (width, height) = match resolution.as_str() {
        "4K UHD" => ("3840", "2160"),
        "1080p" => ("1920", "1080"),
        "720p" => ("1280", "720"),
        _ => ("", ""),
    };

    let upper = stem.to_uppercase();
    let v_format = if upper.contains("AV1") {
        "AV1"
    } else if upper.contains("X264") || upper.contains("H264") || upper.contains("AVC") {
        "AVC"
    } else {
        "HEVC"
    };

    let is_hdr_or_dv = !dv_profile.is_empty() || !hdr_type.is_empty();
    let hdr_format = if !dv_profile.is_empty() {
        if hdr_type.contains("HDR10") {
            "Dolby Vision / SMPTE ST 2086"
        } else {
            "Dolby Vision"
        }
    } else if hdr_type == "HDR10+" {
        "SMPTE ST 2094 App 4"
    } else if hdr_type == "HDR10" {
        "SMPTE ST 2086"
    } else {
        ""
    };

    let hdr_prof = match dv_profile.as_str() {
        "P7" => "dvhe.07 / ",
        "P8" => "dvhe.08 / ",
        "P5" => "dvhe.05",
        "DV" => "dvhe.08 / ",
        _ => "",
    };

    let mut tracks = Vec::new();
    let general = serde_json::json!({
        "@type": "General",
        "CompleteName": full_path,
        "Format": container,
        "FileSize": size.to_string(),
        "Title": clean_title,
        "File_Modified_Date_Local": mtime.to_string(),
    });
    tracks.push(general);

    let mut video = serde_json::json!({
        "@type": "Video",
        "Format": v_format,
        "Format_Profile": if is_hdr_or_dv { "Main 10@L5.1@High" } else { "Main@L4" },
        "BitDepth": if is_hdr_or_dv { "10" } else { "8" },
        "FrameRate": "23.976",
        "colour_primaries": if is_hdr_or_dv { "BT.2020" } else { "BT.709" },
        "transfer_characteristics": if hdr_type == "HLG" { "HLG" } else if is_hdr_or_dv { "PQ" } else { "BT.709" },
    });
    if !width.is_empty() {
        video["Width"] = serde_json::Value::String(width.into());
        video["Height"] = serde_json::Value::String(height.into());
    }
    if !hdr_format.is_empty() {
        video["HDR_Format"] = serde_json::Value::String(hdr_format.into());
        video["HDR_Format_Profile"] = serde_json::Value::String(hdr_prof.into());
        video["HDR_Format_Settings"] = serde_json::Value::String(if dv_profile == "P7" { "BL+EL+RPU / ".into() } else if !dv_profile.is_empty() { "BL+RPU / ".into() } else { "".into() });
        video["HDR_Format_Compatibility"] = serde_json::Value::String(if hdr_type.contains("HDR10") { "HDR10 / ".into() } else { "".into() });
    }
    tracks.push(video);

    if !audio_tag.is_empty() {
        let (fmt, comm, ch) = match audio_tag.as_str() {
            "TrueHD Atmos" => ("MLP FBA 16-ch", "Dolby TrueHD with Dolby Atmos", "8"),
            "Dolby Atmos" => ("E-AC-3 JOC", "Dolby Digital Plus with Dolby Atmos", "6"),
            "TrueHD" => ("MLP FBA", "Dolby TrueHD", "8"),
            "DTS-HD" => ("DTS XLL", "DTS-HD Master Audio", "6"),
            "Dolby Digital+" => ("E-AC-3", "Dolby Digital Plus", "6"),
            other => (other, other, "6"),
        };
        tracks.push(serde_json::json!({
            "@type": "Audio",
            "@typeorder": "1",
            "Format": fmt,
            "Format_Commercial_IfAny": comm,
            "Channels": ch,
            "Default": "Yes",
            "Forced": "No",
        }));
    }

    tracks
}

fn format_tracks_as_mediainfo_text(tracks: &[serde_json::Value]) -> String {
    let mut out = String::new();
    for (idx, t) in tracks.iter().enumerate() {
        if idx > 0 {
            out.push_str("\n\n");
        }
        let section = t["@type"].as_str().unwrap_or("Track");
        let order = t["@typeorder"].as_str().unwrap_or("");
        if order.is_empty() {
            out.push_str(section);
        } else {
            out.push_str(&format!("{} #{}", section, order));
        }
        out.push('\n');
        if let Some(obj) = t.as_object() {
            for (k, v) in obj {
                if k == "@type" || k == "@typeorder" || k == "extra" {
                    continue;
                }
                let val_str = match v {
                    serde_json::Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                if !val_str.is_empty() {
                    let label = k.replace('_', " ");
                    out.push_str(&format!("{:<36} : {}\n", label, val_str));
                }
            }
            if let Some(extra) = obj.get("extra").and_then(|e| e.as_object()) {
                for (k, v) in extra {
                    let val_str = v.as_str().unwrap_or("");
                    out.push_str(&format!("{:<36} : {}\n", k, val_str));
                }
            }
        }
    }
    out.trim_end().to_string()
}

#[tauri::command]
pub async fn local_media_info(
    path: String,
    as_text: Option<bool>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = Path::new(&path);
        let meta = std::fs::metadata(p).map_err(|_| "Fichier introuvable sur le disque".to_string())?;
        if !meta.is_file() {
            return Err("Ce chemin ne désigne pas un fichier".into());
        }
        let size = meta.len();
        let mtime = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| (d.as_secs() * 1000) as u64)
            .unwrap_or(0);

        if as_text == Some(true) {
            if let Some(txt) = run_mediainfo_cli(&path, false) {
                return Ok(serde_json::json!({
                    "path": path,
                    "text": txt.trim_end(),
                }));
            }
        }

        let mut tracks: Option<Vec<serde_json::Value>> = None;
        // Who read the file (the Atelier says it): MediaInfo, else ffprobe, else Kaona's own reader.
        let mut reader = "mediainfo";
        if let Some(json_str) = run_mediainfo_cli(&path, true) {
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&json_str) {
                if let Some(arr) = parsed["media"]["track"].as_array() {
                    tracks = Some(arr.clone());
                }
            }
        }

        if tracks.is_none() {
            reader = "ffprobe";
            tracks = run_ffprobe_tracks(&path, size);
        }
        if tracks.is_none() {
            reader = "kaona";
        }

        let final_tracks = tracks.unwrap_or_else(|| build_builtin_mediainfo_tracks(p, size, mtime));
        if as_text == Some(true) {
            let txt = format_tracks_as_mediainfo_text(&final_tracks);
            return Ok(serde_json::json!({
                "path": path,
                "text": txt,
            }));
        }

        Ok(serde_json::json!({
            "path": path,
            "size": size,
            "mtime": mtime,
            "readAt": std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| (d.as_secs() * 1000) as u64)
                .unwrap_or(mtime),
            "tracks": final_tracks,
            "reader": reader,
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The Atelier (atelier.js): which MediaInfo this device reads its files with, and its version.
/// `bundled`: the one shipped with the app (lib/), else one installed, else none (ffprobe or
/// Kaona's own reader take over, saying less).
#[tauri::command]
pub async fn local_tools_status() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        let own = bundled_tool("mediainfo.exe");
        #[cfg(not(target_os = "windows"))]
        let own = bundled_tool("mediainfo");
        let mut found = serde_json::Value::Null;
        for bin in mediainfo_candidates() {
            if let Some(out) = run_hidden_cmd(&bin, &["--Version"]) {
                let version = out
                    .lines()
                    .find_map(|l| l.split(" - v").nth(1))
                    .map(|v| v.trim().to_string())
                    .unwrap_or_default();
                found = serde_json::json!({
                    "path": bin,
                    "version": version,
                    "bundled": own.as_deref() == Some(bin.as_str()),
                });
                break;
            }
        }
        Ok(serde_json::json!({ "mediainfo": found }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_dovi_binary_header_parser() {
        // Construct a synthetic MP4/MKV header containing a `dvvC` box for Dolby Vision Profile 8.1 + TrueHD
        // b2 = (8 << 1) = 0x10; b3 = (6 << 3) | (1 << 2) | (0 << 1) | 1 = 0x35; b4 = (1 << 4) = 0x10
        let mut fake_header = vec![0u8; 64];
        fake_header[8..12].copy_from_slice(b"dvvC");
        fake_header[12] = 1; // major = 1
        fake_header[13] = 0; // minor = 0
        fake_header[14] = 8 << 1; // profile = 8
        fake_header[15] = 0b0011_0101; // rpu_present = 1, el_present = 0, bl_present = 1
        fake_header[16] = 1 << 4; // bl_compat = 1 (HDR10)
        fake_header[32..40].copy_from_slice(b"A_TRUEHD");

        let (dv, hdr, aud) = parse_dovi_header_bytes(&fake_header);
        assert_eq!(dv.as_deref(), Some("P8"));
        assert_eq!(hdr.as_deref(), Some("Dolby Vision · HDR10"));
        assert_eq!(aud.as_deref(), Some("TrueHD Atmos"));
    }
}
