//! The song's decoder (symphonia): probes the container, takes its first
//! audio track and hands out interleaved samples, left-justified in i32
//! (a 16-bit sample is s << 16, a 24-bit one s << 8), so the output can copy
//! a lossless file's exact bits into its container. It also says what the
//! file is (`Quality`, the badge's codec / rate / depth / bitrate).

use serde::Serialize;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{Decoder, DecoderOptions, CodecType, CODEC_TYPE_AAC, CODEC_TYPE_ALAC, CODEC_TYPE_FLAC, CODEC_TYPE_MP3, CODEC_TYPE_NULL, CODEC_TYPE_OPUS, CODEC_TYPE_VORBIS};
use symphonia::core::errors::Error;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::sample::SampleFormat;
use symphonia::core::units::{Time, TimeBase};

use super::out::OutInfo;

/// What the badge shows of the file, and of the output once it is open.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Quality {
    pub codec: String,
    pub sample_rate: u32,
    /// The file's valid bits (16/24/32); 0 for a lossy or float codec.
    pub bit_depth: u32,
    pub channels: u16,
    pub kbps: Option<u32>,
    pub lossless: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub out: Option<OutInfo>,
}

#[derive(Debug)]
pub enum DecodeError {
    /// Not a format or codec the engine reads (MEDIA_ERR_SRC_NOT_SUPPORTED).
    Unsupported(String),
    /// A broken file (MEDIA_ERR_DECODE).
    Decode(String),
    /// The source failed under the decoder (MEDIA_ERR_NETWORK).
    Io(String),
}

impl std::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DecodeError::Unsupported(m) | DecodeError::Decode(m) | DecodeError::Io(m) => f.write_str(m),
        }
    }
}

fn is_pcm(codec: CodecType) -> bool {
    use symphonia::core::codecs::*;
    [
        CODEC_TYPE_PCM_S32LE, CODEC_TYPE_PCM_S32LE_PLANAR, CODEC_TYPE_PCM_S32BE, CODEC_TYPE_PCM_S32BE_PLANAR,
        CODEC_TYPE_PCM_S24LE, CODEC_TYPE_PCM_S24LE_PLANAR, CODEC_TYPE_PCM_S24BE, CODEC_TYPE_PCM_S24BE_PLANAR,
        CODEC_TYPE_PCM_S16LE, CODEC_TYPE_PCM_S16LE_PLANAR, CODEC_TYPE_PCM_S16BE, CODEC_TYPE_PCM_S16BE_PLANAR,
        CODEC_TYPE_PCM_S8, CODEC_TYPE_PCM_S8_PLANAR, CODEC_TYPE_PCM_U32LE, CODEC_TYPE_PCM_U32LE_PLANAR,
        CODEC_TYPE_PCM_U32BE, CODEC_TYPE_PCM_U32BE_PLANAR, CODEC_TYPE_PCM_U24LE, CODEC_TYPE_PCM_U24LE_PLANAR,
        CODEC_TYPE_PCM_U24BE, CODEC_TYPE_PCM_U24BE_PLANAR, CODEC_TYPE_PCM_U16LE, CODEC_TYPE_PCM_U16LE_PLANAR,
        CODEC_TYPE_PCM_U16BE, CODEC_TYPE_PCM_U16BE_PLANAR, CODEC_TYPE_PCM_U8, CODEC_TYPE_PCM_U8_PLANAR,
        CODEC_TYPE_PCM_F32LE, CODEC_TYPE_PCM_F32LE_PLANAR, CODEC_TYPE_PCM_F32BE, CODEC_TYPE_PCM_F32BE_PLANAR,
        CODEC_TYPE_PCM_F64LE, CODEC_TYPE_PCM_F64LE_PLANAR, CODEC_TYPE_PCM_F64BE, CODEC_TYPE_PCM_F64BE_PLANAR,
    ]
    .contains(&codec)
}

fn codec_name(codec: CodecType) -> String {
    match codec {
        CODEC_TYPE_FLAC => "FLAC".into(),
        CODEC_TYPE_ALAC => "ALAC".into(),
        CODEC_TYPE_MP3 => "MP3".into(),
        CODEC_TYPE_AAC => "AAC".into(),
        CODEC_TYPE_VORBIS => "VORBIS".into(),
        CODEC_TYPE_OPUS => "OPUS".into(),
        c if is_pcm(c) => "WAV".into(),
        c => symphonia::default::get_codecs()
            .get_codec(c)
            .map(|d| d.short_name.to_ascii_uppercase())
            .unwrap_or_else(|| "?".into()),
    }
}

fn seconds(t: Time) -> f64 {
    t.seconds as f64 + t.frac
}

/// The track's length in seconds, when the container says.
fn duration_of(params: &symphonia::core::codecs::CodecParameters) -> Option<f64> {
    let frames = params.n_frames?;
    match (params.time_base, params.sample_rate) {
        (Some(tb), _) => Some(seconds(tb.calc_time(frames))),
        (None, Some(rate)) if rate > 0 => Some(frames as f64 / rate as f64),
        _ => None,
    }
}

/// The ALAC magic cookie (the `alac` atom, 24 bytes: frame length, version,
/// bit depth, pb, mb, kb, channels, max run, max frame bytes, average
/// bitrate, sample rate), which isomp4 keeps whole in `extra_data`:
/// (bit depth, channels, sample rate).
fn alac_cookie(extra: &[u8]) -> Option<(u32, u16, u32)> {
    if extra.len() < 24 || extra[4] != 0 {
        return None;
    }
    let rate = u32::from_be_bytes([extra[20], extra[21], extra[22], extra[23]]);
    let (bits, channels) = (extra[5] as u32, extra[9] as u16);
    if bits == 0 || channels == 0 || rate == 0 {
        return None;
    }
    Some((bits, channels, rate))
}

/// The AAC AudioSpecificConfig (the `esds` atom, kept in `extra_data`):
/// object type, sampling frequency, channel configuration → (sample rate,
/// channels). A channel configuration of 0 (a PCE) is not a count.
fn aac_config(extra: &[u8]) -> Option<(u32, u16)> {
    const RATES: [u32; 13] = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    let mut pos = 0usize;
    let mut bits = |n: usize| -> Option<u32> {
        let mut v = 0u32;
        for _ in 0..n {
            let byte = *extra.get(pos / 8)?;
            v = (v << 1) | ((byte >> (7 - pos % 8)) & 1) as u32;
            pos += 1;
        }
        Some(v)
    };
    let mut object = bits(5)?;
    if object == 31 {
        object = 32 + bits(6)?;
    }
    if object == 0 {
        return None;
    }
    let index = bits(4)? as usize;
    let rate = if index == 15 { bits(24)? } else { *RATES.get(index)? };
    let channels = match bits(4)? {
        n @ 1..=6 => n as u16,
        7 => 8,
        _ => return None,
    };
    Some((rate, channels))
}

/// The badge's description of a track; `byte_len` gives the average bitrate.
/// An M4A's AAC or ALAC track says its channels (and the ALAC its bit depth)
/// in its own words only, which isomp4 leaves in `extra_data`: read here.
pub fn quality_of(params: &symphonia::core::codecs::CodecParameters, byte_len: Option<u64>) -> Quality {
    let codec = params.codec;
    let lossless = codec == CODEC_TYPE_FLAC || codec == CODEC_TYPE_ALAC || is_pcm(codec);
    let float = matches!(params.sample_format, Some(SampleFormat::F32 | SampleFormat::F64));
    let extra = params.extra_data.as_deref().unwrap_or(&[]);
    let alac = if codec == CODEC_TYPE_ALAC { alac_cookie(extra) } else { None };
    let aac = if codec == CODEC_TYPE_AAC { aac_config(extra) } else { None };
    let bit_depth = if lossless && !float {
        params.bits_per_sample.or(params.bits_per_coded_sample).or(alac.map(|a| a.0)).unwrap_or(16)
    } else if lossless {
        32
    } else {
        0
    };
    let sample_rate = params.sample_rate.or(alac.map(|a| a.2)).or(aac.map(|a| a.0)).unwrap_or(0);
    let channels = params.channels.map(|c| c.count() as u16).or(alac.map(|a| a.1)).or(aac.map(|a| a.1)).unwrap_or(0);
    let kbps = match (byte_len, duration_of(params)) {
        (Some(b), Some(d)) if d > 0.0 => Some((b as f64 * 8.0 / d / 1000.0).round() as u32),
        _ => None,
    };
    Quality {
        codec: codec_name(codec),
        sample_rate,
        bit_depth,
        channels,
        kbps,
        lossless,
        out: None,
    }
}

pub struct Decoded {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    time_base: Option<TimeBase>,
    pub quality: Quality,
    pub duration: Option<f64>,
    pub rate: u32,
    pub channels: usize,
    buf: Option<SampleBuffer<i32>>,
    /// `buf` holds samples not handed out yet (decoded at open to learn the format).
    pending: bool,
    /// After a seek: the frames before this one are decoded and dropped.
    skip_to: u64,
    bad_packets: u32,
}

impl Decoded {
    /// Probes `media`; `ext` and `mime` help the probe guess.
    pub fn open(media: Box<dyn MediaSource>, ext: Option<&str>, mime: Option<&str>) -> Result<Decoded, DecodeError> {
        let byte_len = media.byte_len();
        let mss = MediaSourceStream::new(media, Default::default());
        let mut hint = Hint::new();
        if let Some(e) = ext {
            hint.with_extension(e);
        }
        if let Some(m) = mime {
            hint.mime_type(m.split(';').next().unwrap_or(m).trim());
        }
        // Gapless: the encoder's delay and padding of MP3/AAC are cut.
        let opts = FormatOptions { enable_gapless: true, ..Default::default() };
        let probed = symphonia::default::get_probe()
            .format(&hint, mss, &opts, &MetadataOptions::default())
            .map_err(|e| match e {
                Error::IoError(io) if io.kind() != std::io::ErrorKind::UnexpectedEof => DecodeError::Io(io.to_string()),
                e => DecodeError::Unsupported(format!("format non reconnu : {e}")),
            })?;
        let format = probed.format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .ok_or_else(|| DecodeError::Unsupported("aucune piste audio".into()))?;
        let params = track.codec_params.clone();
        let track_id = track.id;
        let decoder = symphonia::default::get_codecs()
            .make(&params, &DecoderOptions::default())
            .map_err(|e| DecodeError::Unsupported(format!("codec non géré : {e}")))?;
        let quality = quality_of(&params, byte_len);
        let mut d = Decoded {
            format,
            decoder,
            track_id,
            time_base: params.time_base,
            duration: duration_of(&params),
            rate: quality.sample_rate,
            channels: quality.channels as usize,
            quality,
            buf: None,
            pending: false,
            skip_to: 0,
            bad_packets: 0,
        };
        // A container that says neither rate nor channels: the first decoded
        // packet says them, and is handed out first.
        if d.rate == 0 || d.channels == 0 {
            match d.decode_one()? {
                Some((_, _, spec)) => {
                    d.rate = spec.rate;
                    d.channels = spec.channels.count();
                    d.quality.sample_rate = spec.rate;
                    d.quality.channels = d.channels as u16;
                    d.pending = true;
                }
                None => return Err(DecodeError::Unsupported("aucun son dans la piste".into())),
            }
        }
        Ok(d)
    }

    /// A timestamp of the track, in frames.
    fn frames_of(&self, ts: u64) -> u64 {
        match self.time_base {
            Some(tb) if tb.denom > 0 => (ts as u128 * tb.numer as u128 * self.rate as u128 / tb.denom as u128) as u64,
            _ => ts,
        }
    }

    /// The next decoded samples, interleaved; None at the end of the track.
    pub fn next(&mut self) -> Result<Option<&[i32]>, DecodeError> {
        if self.pending {
            self.pending = false;
            return Ok(self.buf.as_ref().map(|b| b.samples()));
        }
        let skip = loop {
            let (first, frames, _) = match self.decode_one()? {
                Some(x) => x,
                None => return Ok(None),
            };
            let skip = self.skip_to.saturating_sub(first).min(frames as u64) as usize;
            if skip < frames {
                break skip;
            }
        };
        self.skip_to = 0;
        Ok(self.buf.as_ref().map(|b| &b.samples()[skip * self.channels..]))
    }

    /// Decodes the next packet of the track into `buf`: (its first frame, its
    /// frames, its format); None at the end of the track.
    fn decode_one(&mut self) -> Result<Option<(u64, usize, symphonia::core::audio::SignalSpec)>, DecodeError> {
        loop {
            let packet = match self.format.next_packet() {
                Ok(p) => p,
                Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
                Err(Error::IoError(e)) => return Err(DecodeError::Io(e.to_string())),
                Err(Error::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(e) => return Err(DecodeError::Decode(e.to_string())),
            };
            if packet.track_id() != self.track_id {
                continue;
            }
            let first = self.frames_of(packet.ts());
            let decoded = match self.decoder.decode(&packet) {
                Ok(d) => d,
                // A damaged packet: skipped, as a player does, unless it goes on.
                Err(Error::DecodeError(m)) => {
                    self.bad_packets += 1;
                    if self.bad_packets > 100 {
                        return Err(DecodeError::Decode(m.into()));
                    }
                    continue;
                }
                Err(Error::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(None),
                Err(e) => return Err(DecodeError::Decode(e.to_string())),
            };
            let frames = decoded.frames();
            if frames == 0 {
                continue;
            }
            let spec = *decoded.spec();
            // The channels are learnt from the first packet when the container kept quiet.
            if self.channels != 0 && spec.channels.count() != self.channels {
                return Err(DecodeError::Decode("le nombre de canaux change en cours de piste".into()));
            }
            let channels = spec.channels.count();
            let need = decoded.capacity() * channels;
            if self.buf.as_ref().map_or(true, |b| b.capacity() < need) {
                self.buf = Some(SampleBuffer::new(decoded.capacity() as u64, spec));
            }
            if let Some(buf) = self.buf.as_mut() {
                buf.copy_interleaved_ref(decoded);
            }
            return Ok(Some((first, frames, spec)));
        }
    }

    /// Goes to `secs`; returns the frame the next samples start at.
    pub fn seek(&mut self, secs: f64) -> Result<u64, DecodeError> {
        let to = self
            .format
            .seek(SeekMode::Accurate, SeekTo::Time { time: Time::from(secs.max(0.0)), track_id: Some(self.track_id) })
            .map_err(|e| DecodeError::Decode(format!("déplacement impossible : {e}")))?;
        self.decoder.reset();
        self.pending = false;
        let frame = self.frames_of(to.required_ts);
        self.skip_to = frame;
        Ok(frame)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    /// A 16-bit PCM WAV, the header written by hand: frame i, channel c holds
    /// (i * 7 + c * 1000) as i16.
    pub(crate) fn wav16(rate: u32, channels: u16, frames: u32) -> Vec<u8> {
        let data_len = frames * channels as u32 * 2;
        let mut v = Vec::with_capacity(44 + data_len as usize);
        v.extend_from_slice(b"RIFF");
        v.extend_from_slice(&(36 + data_len).to_le_bytes());
        v.extend_from_slice(b"WAVEfmt ");
        v.extend_from_slice(&16u32.to_le_bytes());
        v.extend_from_slice(&1u16.to_le_bytes()); // PCM
        v.extend_from_slice(&channels.to_le_bytes());
        v.extend_from_slice(&rate.to_le_bytes());
        v.extend_from_slice(&(rate * channels as u32 * 2).to_le_bytes());
        v.extend_from_slice(&(channels * 2).to_le_bytes());
        v.extend_from_slice(&16u16.to_le_bytes());
        v.extend_from_slice(b"data");
        v.extend_from_slice(&data_len.to_le_bytes());
        for i in 0..frames {
            for c in 0..channels as u32 {
                v.extend_from_slice(&(sample(i, c) as i16).to_le_bytes());
            }
        }
        v
    }

    pub(crate) fn sample(i: u32, c: u32) -> i16 {
        ((i * 7 + c * 1000) % 30000) as i16
    }

    #[test]
    fn wav_quality_and_frames() {
        let wav = wav16(44100, 2, 44100);
        let len = wav.len() as u64;
        let mut d = Decoded::open(Box::new(std::io::Cursor::new(wav)), Some("wav"), None).unwrap();
        let q = d.quality.clone();
        assert_eq!(q.codec, "WAV");
        assert_eq!(q.sample_rate, 44100);
        assert_eq!(q.bit_depth, 16);
        assert_eq!(q.channels, 2);
        assert!(q.lossless);
        assert_eq!(q.kbps, Some((len as f64 * 8.0 / 1000.0).round() as u32));
        assert_eq!(d.duration, Some(1.0));
        let mut frames = 0u32;
        while let Some(s) = d.next().unwrap() {
            for (k, pair) in s.chunks_exact(2).enumerate() {
                let i = frames + k as u32;
                // Left-justified: the file's 16 bits, exactly, on top.
                assert_eq!(pair[0], (sample(i, 0) as i32) << 16);
                assert_eq!(pair[1], (sample(i, 1) as i32) << 16);
            }
            frames += (s.len() / 2) as u32;
        }
        assert_eq!(frames, 44100);
    }

    /// An M4A's AAC and ALAC tracks: isomp4 gives no channels (nor the ALAC's
    /// bit depth), their own words do.
    #[test]
    fn m4a_words_fill_quality() {
        use symphonia::core::codecs::CodecParameters;
        // ALAC cookie: 4096 frames, version 0, 24 bits, pb 40, mb 10, kb 14, 2 channels, run 255, 0, 0, 48000 Hz.
        let cookie: Vec<u8> = [&[0, 0, 0x10, 0, 0, 24, 40, 10, 14, 2, 0, 255][..], &0u32.to_be_bytes(), &0u32.to_be_bytes(), &48000u32.to_be_bytes()].concat();
        assert_eq!(alac_cookie(&cookie), Some((24, 2, 48000)));
        assert_eq!(alac_cookie(&cookie[..20]), None, "a cookie too short");
        let mut p = CodecParameters::new();
        p.for_codec(CODEC_TYPE_ALAC).with_sample_rate(48000).with_extra_data(cookie.into_boxed_slice());
        let q = quality_of(&p, None);
        assert_eq!((q.codec.as_str(), q.sample_rate, q.bit_depth, q.channels, q.lossless), ("ALAC", 48000, 24, 2, true));
        // AAC-LC 44.1 kHz stereo: 00010 0100 0010 → 0x12 0x10; 48 kHz mono: 00010 0011 0001 → 0x11 0x88.
        assert_eq!(aac_config(&[0x12, 0x10]), Some((44100, 2)));
        assert_eq!(aac_config(&[0x11, 0x88]), Some((48000, 1)));
        // An explicit frequency (index 15, 24 bits): 00010 1111 <96000 on 24 bits> 0010.
        let mut bits = String::from("00010") + "1111" + &format!("{:024b}", 96000) + "0010";
        while bits.len() % 8 != 0 { bits.push('0'); }
        let asc: Vec<u8> = (0..bits.len() / 8).map(|i| u8::from_str_radix(&bits[i * 8..i * 8 + 8], 2).unwrap()).collect();
        assert_eq!(aac_config(&asc), Some((96000, 2)));
        assert_eq!(aac_config(&[0x12, 0x00]), None, "a PCE (channel configuration 0) is not a count");
        assert_eq!(aac_config(&[0x12]), None, "too short");
        let mut p = CodecParameters::new();
        p.for_codec(CODEC_TYPE_AAC).with_sample_rate(44100).with_extra_data(Box::new([0x12, 0x10]));
        let q = quality_of(&p, None);
        assert_eq!((q.codec.as_str(), q.sample_rate, q.bit_depth, q.channels, q.lossless), ("AAC", 44100, 0, 2, false));
        // Without the words: nothing made up (open() then reads the first packet).
        let mut p = CodecParameters::new();
        p.for_codec(CODEC_TYPE_AAC).with_sample_rate(44100);
        assert_eq!(quality_of(&p, None).channels, 0);
    }

    /// The M4A files of a folder (`KAONA_TEST_M4A`): opened, their format
    /// known, their first second decoded. By hand: files from ffmpeg
    /// (`-c:a alac`, `-c:a aac`) in a folder of one's own.
    #[test]
    #[ignore]
    fn m4a_files_decode() {
        let dir = std::env::var("KAONA_TEST_M4A").expect("KAONA_TEST_M4A: a folder of .m4a files");
        let mut seen = 0;
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().and_then(|e| e.to_str()).map_or(true, |e| !e.eq_ignore_ascii_case("m4a")) {
                continue;
            }
            let file = std::fs::File::open(&path).unwrap();
            let mut d = Decoded::open(Box::new(file), Some("m4a"), None).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
            let q = d.quality.clone();
            assert!(q.sample_rate > 0 && q.channels > 0, "{}: {q:?}", path.display());
            if q.codec == "ALAC" {
                assert_eq!(q.bit_depth, 24, "{}: {q:?}", path.display());
            }
            let mut frames = 0usize;
            while frames < q.sample_rate as usize {
                match d.next().unwrap() {
                    Some(s) => frames += s.len() / q.channels as usize,
                    None => break,
                }
            }
            assert!(frames > 0, "{}: no sound", path.display());
            seen += 1;
        }
        assert!(seen > 0, "no .m4a in {dir}");
    }

    #[test]
    fn wav_seek() {
        let wav = wav16(48000, 2, 48000);
        let mut d = Decoded::open(Box::new(std::io::Cursor::new(wav)), Some("wav"), None).unwrap();
        let at = d.seek(0.5).unwrap();
        assert_eq!(at, 24000);
        let s = d.next().unwrap().unwrap();
        assert_eq!(s[0], (sample(24000, 0) as i32) << 16);
    }
}
