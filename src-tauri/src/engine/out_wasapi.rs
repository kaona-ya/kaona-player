//! The engine's sound output: WASAPI, in exclusive mode at the file's own
//! rate and depth (bit-perfect: no mixer, no resampling, no volume), event
//! driven. The formats tried follow the file's depth (`candidates`); a device
//! that refuses them all, or is held by another program, plays in shared mode
//! instead (32-bit float at the file's rate, Windows' mixer converting), and
//! the badge says so (`exclusive: false`).
//!
//! Everything here runs on the engine's audio thread, the one that called
//! `initialize_mta()`: WASAPI's objects stay on it.

use serde::Serialize;
use wasapi::{calculate_period_100ns, AudioClient, AudioRenderClient, Device, DeviceEnumerator, Direction, Handle, SampleType, StreamMode, WasapiError, WaveFormat};

// The HRESULTs Initialize answers (audioclient.h).
const AUDCLNT_E_UNSUPPORTED_FORMAT: i32 = 0x8889_0008_u32 as i32;
const AUDCLNT_E_DEVICE_IN_USE: i32 = 0x8889_000A_u32 as i32;
const AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED: i32 = 0x8889_000E_u32 as i32;
const AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED: i32 = 0x8889_0019_u32 as i32;

/// Shared mode's buffer, 100 ms (in 100 ns units): Windows' mixer asks often.
const SHARED_BUFFER_HNS: i64 = 1_000_000;

/// What the device is fed, per sample.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Container {
    /// 32 bits (24 or 32 valid): the left-justified sample as is.
    I32,
    /// 24 bits packed: the sample's three upper bytes.
    I24,
    I16,
    /// Shared mode.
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

/// The exclusive formats to try, in order, as (container bits, valid bits),
/// by the file's depth (0: a lossy or float codec, decoded to full scale).
pub fn candidates(bit_depth: u32) -> &'static [(u16, u16)] {
    match bit_depth {
        0 => &[(32, 24), (16, 16)],
        1..=16 => &[(16, 16)],
        17..=24 => &[(32, 24), (24, 24), (32, 32)],
        _ => &[(32, 32)],
    }
}

fn container_of(bits: u16) -> Container {
    match bits {
        16 => Container::I16,
        24 => Container::I24,
        _ => Container::I32,
    }
}

/// Appends left-justified i32 samples to `out` in the device's container.
pub fn convert(c: Container, src: &[i32], out: &mut Vec<u8>) {
    match c {
        Container::I32 => src.iter().for_each(|s| out.extend_from_slice(&s.to_le_bytes())),
        Container::I24 => src.iter().for_each(|s| out.extend_from_slice(&s.to_le_bytes()[1..4])),
        Container::I16 => src.iter().for_each(|s| out.extend_from_slice(&((s >> 16) as i16).to_le_bytes())),
        Container::F32 => src.iter().for_each(|s| out.extend_from_slice(&(*s as f32 / 2_147_483_648.0).to_le_bytes())),
    }
}

fn hresult(e: &WasapiError) -> Option<i32> {
    match e {
        WasapiError::Windows(w) => Some(w.code().0),
        _ => None,
    }
}

fn describe(e: &WasapiError) -> String {
    match hresult(e) {
        Some(code) => format!("{:#010x}", code as u32),
        None => e.to_string(),
    }
}

/// A render device: `id` empty (or gone) means Windows' default one.
fn device_of(enumerator: &DeviceEnumerator, id: &str, log: &mut dyn FnMut(String)) -> Result<Device, String> {
    if !id.is_empty() {
        match enumerator.get_device(id) {
            Ok(d) => return Ok(d),
            Err(e) => log(format!("sortie {id} introuvable ({e}) → sortie par défaut")),
        }
    }
    enumerator.get_default_device(&Direction::Render).map_err(|e| format!("aucune sortie : {e}"))
}

#[derive(Clone, Serialize)]
pub struct DeviceEntry {
    pub id: String,
    pub name: String,
    pub default: bool,
}

/// The active render devices, Windows' default one marked.
pub fn devices() -> Result<Vec<DeviceEntry>, String> {
    let enumerator = DeviceEnumerator::new().map_err(|e| e.to_string())?;
    let default_id = enumerator.get_default_device(&Direction::Render).and_then(|d| d.get_id()).ok();
    let collection = enumerator.get_device_collection(&Direction::Render).map_err(|e| e.to_string())?;
    let mut list = Vec::new();
    for device in &collection {
        let Ok(device) = device else { continue };
        let Ok(id) = device.get_id() else { continue };
        let name = device.get_friendlyname().unwrap_or_else(|_| id.clone());
        list.push(DeviceEntry { default: default_id.as_deref() == Some(id.as_str()), id, name });
    }
    Ok(list)
}

pub struct Output {
    client: AudioClient,
    render: AudioRenderClient,
    event: Handle,
    pub container: Container,
    /// Bytes per frame on the device.
    pub block_align: usize,
    pub info: OutInfo,
    pub key: Key,
    /// The device asked for ('' = default).
    pub device_id: String,
    running: bool,
}

/// Initialize in exclusive, event-driven mode; an unaligned buffer is
/// realigned as Microsoft's example does (a new client at the aligned period).
fn init_exclusive(device: &Device, fmt: &WaveFormat) -> Result<AudioClient, WasapiError> {
    let mut client = device.get_iaudioclient()?;
    let (_, min_period) = client.get_device_period()?;
    // At least 10 ms: a period near the minimum (4 ms on a USB card) skips
    // under load; bit-perfect needs no low latency.
    let period = client.calculate_aligned_period_near((3 * min_period / 2).max(100_000), Some(128), fmt)?;
    match client.initialize_client(fmt, &Direction::Render, &StreamMode::EventsExclusive { period_hns: period }) {
        Ok(()) => Ok(client),
        Err(e) if hresult(&e) == Some(AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED) => {
            let frames = client.get_buffer_size()?;
            let aligned = calculate_period_100ns(frames as i64, fmt.get_samplespersec() as i64);
            let mut client = device.get_iaudioclient()?;
            client.initialize_client(fmt, &Direction::Render, &StreamMode::EventsExclusive { period_hns: aligned })?;
            Ok(client)
        }
        Err(e) => Err(e),
    }
}

impl Output {
    /// Opens `device_id` for a source of format `key`: exclusive in the first
    /// format the device takes, else shared. Each step goes to `log`.
    pub fn open(device_id: &str, key: Key, log: &mut dyn FnMut(String)) -> Result<Output, String> {
        let enumerator = DeviceEnumerator::new().map_err(|e| e.to_string())?;
        let device = device_of(&enumerator, device_id, log)?;
        let name = device.get_friendlyname().unwrap_or_default();
        let channels = key.channels.max(1) as usize;
        let rate = key.rate as usize;

        let mut refused = String::from("aucun format");
        let mut chosen = None;
        for &(store, valid) in candidates(key.bit_depth) {
            let want = WaveFormat::new(store as usize, valid as usize, &SampleType::Int, rate, channels, None);
            let probe = match device.get_iaudioclient() {
                Ok(c) => c,
                Err(e) => return Err(format!("{name} : {e}")),
            };
            let fmt = match probe.is_supported_exclusive_with_quirks(&want) {
                Ok(f) => f,
                Err(_) => {
                    log(format!("{name} : exclusif {valid}/{store} @ {rate} non pris"));
                    refused = format!("{:#010x}", AUDCLNT_E_UNSUPPORTED_FORMAT as u32);
                    continue;
                }
            };
            drop(probe);
            match init_exclusive(&device, &fmt) {
                Ok(client) => {
                    log(format!("{name} : exclusif {valid}/{store} @ {rate} ok"));
                    chosen = Some((client, container_of(store), store as usize / 8 * channels, valid as u32));
                    break;
                }
                Err(e) => {
                    refused = describe(&e);
                    log(format!("{name} : exclusif {valid}/{store} @ {rate} refusé ({refused})"));
                    // Held by another program, or exclusive mode forbidden:
                    // no other format will do better.
                    if matches!(hresult(&e), Some(AUDCLNT_E_DEVICE_IN_USE | AUDCLNT_E_EXCLUSIVE_MODE_NOT_ALLOWED)) {
                        break;
                    }
                }
            }
        }

        let (client, container, block_align, info) = match chosen {
            Some((client, container, block_align, valid)) => {
                let info = OutInfo { sample_rate: key.rate, bit_depth: valid, exclusive: true, device: name.clone() };
                (client, container, block_align, info)
            }
            None => {
                let mut client = device.get_iaudioclient().map_err(|e| format!("{name} : {e}"))?;
                let mix_rate = client.get_mixformat().map(|m| m.get_samplespersec()).unwrap_or(key.rate);
                let fmt = WaveFormat::new(32, 32, &SampleType::Float, rate, channels, None);
                client
                    .initialize_client(&fmt, &Direction::Render, &StreamMode::EventsShared { autoconvert: true, buffer_duration_hns: SHARED_BUFFER_HNS })
                    .map_err(|e| format!("{name} : partagé refusé ({})", describe(&e)))?;
                log(format!("{name} : exclusif refusé ({refused}) → partagé f32 @ {mix_rate}"));
                let info = OutInfo { sample_rate: mix_rate, bit_depth: 32, exclusive: false, device: name.clone() };
                (client, Container::F32, 4 * channels, info)
            }
        };
        let event = client.set_get_eventhandle().map_err(|e| e.to_string())?;
        let render = client.get_audiorenderclient().map_err(|e| e.to_string())?;
        if let Ok(frames) = client.get_buffer_size() {
            log(format!("{name} : tampon de {frames} trames"));
        }
        Ok(Output {
            client,
            render,
            event,
            container,
            block_align,
            info,
            key,
            device_id: device_id.to_string(),
            running: false,
        })
    }

    /// Frames the device takes now (the whole buffer each event in exclusive mode).
    pub fn available(&self) -> Result<u32, String> {
        self.client.get_available_space_in_frames().map_err(|e| describe(&e))
    }

    /// Frames written and not yet played.
    pub fn padding(&self) -> u32 {
        self.client.get_current_padding().unwrap_or(0)
    }

    pub fn write(&self, frames: usize, data: &[u8]) -> Result<(), String> {
        self.render.write_to_device(frames, data, None).map_err(|e| describe(&e))
    }

    /// Waits for the device to ask for more (true), or a second (false: lost).
    pub fn wait(&self) -> bool {
        self.event.wait_for_event(1000).is_ok()
    }

    pub fn start(&mut self) -> Result<(), String> {
        if !self.running {
            self.client.start_stream().map_err(|e| describe(&e))?;
            self.running = true;
        }
        Ok(())
    }

    /// Stops playing; what is in the buffer stays, for a resume.
    pub fn stop(&mut self) {
        if self.running {
            let _ = self.client.stop_stream();
            self.running = false;
        }
    }

    /// Stops and empties the buffer (a seek, another song).
    pub fn flush(&mut self) {
        self.stop();
        let _ = self.client.reset_stream();
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_order() {
        assert_eq!(candidates(24), &[(32, 24), (24, 24), (32, 32)]);
        assert_eq!(candidates(16), &[(16, 16)]);
        assert_eq!(candidates(32), &[(32, 32)]);
        assert_eq!(candidates(0), &[(32, 24), (16, 16)]);
        assert_eq!(candidates(20), candidates(24));
        assert_eq!(candidates(8), candidates(16));
    }

    #[test]
    fn containers_keep_the_bits() {
        // A 24-bit sample, left-justified as symphonia gives it.
        let s = 0x12_3456_i32 << 8;
        let mut out = Vec::new();
        convert(Container::I32, &[s], &mut out);
        assert_eq!(out, [0x00, 0x56, 0x34, 0x12]);
        out.clear();
        convert(Container::I24, &[s], &mut out);
        assert_eq!(out, [0x56, 0x34, 0x12]);
        out.clear();
        let s16 = (-1234_i32) << 16;
        convert(Container::I16, &[s16], &mut out);
        assert_eq!(out, (-1234_i16).to_le_bytes());
        out.clear();
        convert(Container::F32, &[i32::MIN], &mut out);
        assert_eq!(out, (-1.0_f32).to_le_bytes());
    }
}
