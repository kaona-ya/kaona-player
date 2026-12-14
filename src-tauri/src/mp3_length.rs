//! The length of an MP3 without a VBR header (Xing, Info, VBRI). lofty then
//! estimates it from the first frame's bitrate, which a variable bitrate file
//! starting on silence (32 kb/s) turns into a sixth of the real length (7.5 s
//! for 45 s). Here the frames are counted, once, only for
//! such a file: one that has a VBR header keeps lofty's length.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

const MAX_BYTES: u64 = 256 * 1024 * 1024; // a longer file is left to lofty's estimate
const MIN_FRAMES: u64 = 8;

/// The length in milliseconds counted frame by frame, or None: not an MP3
/// stream, or one with a VBR header (its length is already right).
pub fn counted_ms(path: &Path) -> Option<u64> {
    let meta = std::fs::metadata(path).ok()?;
    if meta.len() > MAX_BYTES {
        return None;
    }
    let mut file = std::fs::File::open(path).ok()?;
    // Its start first (the ID3v2 tag, then the first frame): a VBR header
    // there, and the rest of the file is never read.
    let mut id3 = [0u8; 10];
    file.read_exact(&mut id3).ok()?;
    let start = after_id3v2(&id3) as u64;
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut head = vec![0u8; 4096];
    let n = file.read(&mut head).ok()?;
    if has_vbr_header(&head[..n]) {
        return None;
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.seek(SeekFrom::Start(0)).ok()?;
    file.read_to_end(&mut bytes).ok()?;
    length_of(&bytes)
}

fn has_vbr_header(head: &[u8]) -> bool {
    [b"Xing", b"Info", b"VBRI"].iter().any(|tag| head.windows(4).any(|w| w == *tag))
}

/// The same from the file's bytes.
pub fn length_of(bytes: &[u8]) -> Option<u64> {
    let start = after_id3v2(bytes).min(bytes.len());
    // A VBR header sits in the first frame: lofty reads it, nothing to do.
    if has_vbr_header(&bytes[start..bytes.len().min(start + 4096)]) {
        return None;
    }
    let mut pos = start;
    let mut frames = 0u64;
    let mut samples = 0u64;
    let mut rate = 0u32;
    let mut skipped = 0usize;
    while pos + 4 <= bytes.len() {
        if &bytes[pos..pos + 3] == b"TAG" {
            break; // ID3v1 at the end
        }
        match frame(&bytes[pos..pos + 4]) {
            Some((len, n, sr)) if pos + len <= bytes.len() || frames > 0 => {
                if rate == 0 {
                    rate = sr;
                }
                if sr == rate {
                    frames += 1;
                    samples += n as u64;
                }
                pos += len;
                skipped = 0;
            }
            _ => {
                // Garbage between frames: looked through a little, then given up.
                pos += 1;
                skipped += 1;
                if skipped > 64 * 1024 {
                    break;
                }
            }
        }
    }
    if frames < MIN_FRAMES || rate == 0 {
        return None;
    }
    Some(samples * 1000 / rate as u64)
}

/// Where the audio starts: after the ID3v2 tag, if there is one (`b`: at
/// least its 10 bytes of header; the result may lie past them).
fn after_id3v2(b: &[u8]) -> usize {
    if b.len() >= 10 && &b[0..3] == b"ID3" {
        let size = ((b[6] as usize & 0x7f) << 21) | ((b[7] as usize & 0x7f) << 14) | ((b[8] as usize & 0x7f) << 7) | (b[9] as usize & 0x7f);
        let footer = if b[5] & 0x10 != 0 { 10 } else { 0 };
        10 + size + footer
    } else {
        0
    }
}

/// A frame header: (its length in bytes, its samples, its sample rate).
fn frame(h: &[u8]) -> Option<(usize, u32, u32)> {
    if h[0] != 0xFF || h[1] & 0xE0 != 0xE0 {
        return None;
    }
    let version = (h[1] >> 3) & 3; // 0: 2.5, 2: 2, 3: 1
    let layer = (h[1] >> 1) & 3; // 1: III, 2: II, 3: I
    let bi = (h[2] >> 4) as usize;
    let si = ((h[2] >> 2) & 3) as usize;
    let pad = ((h[2] >> 1) & 1) as usize;
    if version == 1 || layer == 0 || bi == 0 || bi == 15 || si == 3 {
        return None;
    }
    const V1: [[u32; 15]; 3] = [
        [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], // I
        [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],    // II
        [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],     // III
    ];
    const V2: [[u32; 15]; 2] = [
        [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256], // I
        [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],      // II, III
    ];
    const RATES: [[u32; 3]; 3] = [[11025, 12000, 8000], [22050, 24000, 16000], [44100, 48000, 32000]];
    let v1 = version == 3;
    let li = (3 - layer) as usize; // 0: I, 1: II, 2: III
    let kbps = if v1 { V1[li][bi] } else { V2[if li == 0 { 0 } else { 1 }][bi] };
    let sr = RATES[match version { 0 => 0, 2 => 1, _ => 2 }][si];
    let br = kbps as usize * 1000;
    let (len, n) = match li {
        0 => ((12 * br / sr as usize + pad) * 4, 384),
        1 => (144 * br / sr as usize + pad, 1152),
        _ if v1 => (144 * br / sr as usize + pad, 1152),
        _ => (72 * br / sr as usize + pad, 576),
    };
    if len < 4 {
        return None;
    }
    Some((len, n, sr))
}

#[cfg(test)]
mod tests {
    use super::*;

    // An MPEG-1 Layer III frame at `kbps`, 44.1 kHz, no padding, zeros inside.
    fn frame_at(kbps: u32) -> Vec<u8> {
        let idx = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320].iter().position(|&k| k == kbps).unwrap() as u8;
        let len = 144 * kbps as usize * 1000 / 44100;
        let mut f = vec![0u8; len];
        f[0] = 0xFF;
        f[1] = 0xFB;
        f[2] = idx << 4;
        f
    }

    #[test]
    fn variable_bitrate_without_header_is_counted() {
        // 10 quiet frames at 32 kb/s then 1700 at 320: about 45 s.
        let mut b = b"ID3\x03\x00\x00\x00\x00\x00\x0a".to_vec();
        b.extend(vec![0u8; 10]);
        for _ in 0..10 { b.extend(frame_at(32)); }
        for _ in 0..1700 { b.extend(frame_at(320)); }
        b.extend(b"TAG");
        b.extend(vec![0u8; 125]);
        let ms = length_of(&b).unwrap();
        assert_eq!(ms, 1710 * 1152 * 1000 / 44100);
    }

    #[test]
    fn a_vbr_header_is_left_to_lofty() {
        let mut f = frame_at(128);
        f[36..40].copy_from_slice(b"Xing");
        let mut b = f;
        for _ in 0..20 { b.extend(frame_at(128)); }
        assert_eq!(length_of(&b), None);
    }

    #[test]
    fn not_mpeg() {
        assert_eq!(length_of(b"fLaC and nothing more of a stream"), None);
    }
}
