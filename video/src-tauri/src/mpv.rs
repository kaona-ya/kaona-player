//! Native libmpv controller for Kaona Video Player (Dolby Vision & HDR10).
//! Dynamically loads `libmpv-2.dll` (Windows) or `libmpv.2.dylib` (macOS) via `libloading`
//! and configures `vo=gpu-next` (`libplacebo` + `libdovi`) for Dolby Vision Profiles 5, 7 and 8.

use libloading::{Library, Symbol};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};
use serde::{Deserialize, Serialize};
use std::ffi::{c_char, c_int, c_ulong, c_void, CStr, CString};
use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

type FnClientApiVersion = unsafe extern "C" fn() -> c_ulong;
type FnCreate = unsafe extern "C" fn() -> *mut c_void;
type FnInitialize = unsafe extern "C" fn(*mut c_void) -> c_int;
type FnTerminateDestroy = unsafe extern "C" fn(*mut c_void);
type FnCommand = unsafe extern "C" fn(*mut c_void, *const *const c_char) -> c_int;
type FnSetOptionString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type FnSetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type FnGetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_char;
type FnFree = unsafe extern "C" fn(*mut c_void);
type FnErrorString = unsafe extern "C" fn(c_int) -> *const c_char;

struct MpvApi {
    _lib: Library,
    lib_path: String,
    client_api_version: FnClientApiVersion,
    create: FnCreate,
    initialize: FnInitialize,
    terminate_destroy: FnTerminateDestroy,
    command: FnCommand,
    set_option_string: FnSetOptionString,
    set_property_string: FnSetPropertyString,
    get_property_string: FnGetPropertyString,
    free: FnFree,
    error_string: FnErrorString,
}

unsafe impl Send for MpvApi {}
unsafe impl Sync for MpvApi {}

impl MpvApi {
    fn load() -> Result<Self, String> {
        let candidates = candidate_paths();
        let mut last_err = String::new();

        for candidate in candidates {
            unsafe {
                match Library::new(&candidate) {
                    Ok(lib) => {
                        let client_api_version: Symbol<FnClientApiVersion> =
                            lib.get(b"mpv_client_api_version\0").map_err(|e| e.to_string())?;
                        let create: Symbol<FnCreate> =
                            lib.get(b"mpv_create\0").map_err(|e| e.to_string())?;
                        let initialize: Symbol<FnInitialize> =
                            lib.get(b"mpv_initialize\0").map_err(|e| e.to_string())?;
                        let terminate_destroy: Symbol<FnTerminateDestroy> =
                            lib.get(b"mpv_terminate_destroy\0").map_err(|e| e.to_string())?;
                        let command: Symbol<FnCommand> =
                            lib.get(b"mpv_command\0").map_err(|e| e.to_string())?;
                        let set_option_string: Symbol<FnSetOptionString> =
                            lib.get(b"mpv_set_option_string\0").map_err(|e| e.to_string())?;
                        let set_property_string: Symbol<FnSetPropertyString> =
                            lib.get(b"mpv_set_property_string\0").map_err(|e| e.to_string())?;
                        let get_property_string: Symbol<FnGetPropertyString> =
                            lib.get(b"mpv_get_property_string\0").map_err(|e| e.to_string())?;
                        let free: Symbol<FnFree> =
                            lib.get(b"mpv_free\0").map_err(|e| e.to_string())?;
                        let error_string: Symbol<FnErrorString> =
                            lib.get(b"mpv_error_string\0").map_err(|e| e.to_string())?;

                        let f_ver = *client_api_version;
                        let f_create = *create;
                        let f_init = *initialize;
                        let f_term = *terminate_destroy;
                        let f_cmd = *command;
                        let f_setopt = *set_option_string;
                        let f_setprop = *set_property_string;
                        let f_getprop = *get_property_string;
                        let f_free = *free;
                        let f_err = *error_string;

                        return Ok(Self {
                            _lib: lib,
                            lib_path: candidate,
                            client_api_version: f_ver,
                            create: f_create,
                            initialize: f_init,
                            terminate_destroy: f_term,
                            command: f_cmd,
                            set_option_string: f_setopt,
                            set_property_string: f_setprop,
                            get_property_string: f_getprop,
                            free: f_free,
                            error_string: f_err,
                        });
                    }
                    Err(e) => {
                        last_err = format!("{}: {}", candidate, e);
                    }
                }
            }
        }

        Err(format!(
            "Impossible de charger libmpv ({}). Lancez `npm run setup:mpv` pour installer libmpv-2.dll.",
            last_err
        ))
    }

    fn err_msg(&self, code: c_int) -> String {
        unsafe {
            let ptr = (self.error_string)(code);
            if ptr.is_null() {
                format!("mpv error {}", code)
            } else {
                CStr::from_ptr(ptr).to_string_lossy().into_owned()
            }
        }
    }

    fn set_option(&self, ctx: *mut c_void, name: &str, value: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let c_val = CString::new(value).map_err(|e| e.to_string())?;
        let rc = unsafe { (self.set_option_string)(ctx, c_name.as_ptr(), c_val.as_ptr()) };
        if rc < 0 {
            Err(format!("mpv_set_option_string({}={}): {}", name, value, self.err_msg(rc)))
        } else {
            Ok(())
        }
    }

    fn set_property(&self, ctx: *mut c_void, name: &str, value: &str) -> Result<(), String> {
        let c_name = CString::new(name).map_err(|e| e.to_string())?;
        let c_val = CString::new(value).map_err(|e| e.to_string())?;
        let rc = unsafe { (self.set_property_string)(ctx, c_name.as_ptr(), c_val.as_ptr()) };
        if rc < 0 {
            Err(format!("mpv_set_property_string({}={}): {}", name, value, self.err_msg(rc)))
        } else {
            Ok(())
        }
    }

    fn get_property(&self, ctx: *mut c_void, name: &str) -> Option<String> {
        let c_name = CString::new(name).ok()?;
        unsafe {
            let ptr = (self.get_property_string)(ctx, c_name.as_ptr());
            if ptr.is_null() {
                None
            } else {
                let s = CStr::from_ptr(ptr).to_string_lossy().into_owned();
                (self.free)(ptr as *mut c_void);
                Some(s)
            }
        }
    }

    fn command(&self, ctx: *mut c_void, args: &[&str]) -> Result<(), String> {
        let c_strings: Vec<CString> = args
            .iter()
            .map(|s| CString::new(*s).map_err(|e| e.to_string()))
            .collect::<Result<Vec<_>, _>>()?;
        let mut ptrs: Vec<*const c_char> = c_strings.iter().map(|s| s.as_ptr()).collect();
        ptrs.push(std::ptr::null());
        let rc = unsafe { (self.command)(ctx, ptrs.as_ptr()) };
        if rc < 0 {
            // Le nom seul : la suite peut être une adresse avec le jeton du serveur.
            Err(format!("mpv_command({}): {}", args.first().unwrap_or(&""), self.err_msg(rc)))
        } else {
            Ok(())
        }
    }
}

fn candidate_paths() -> Vec<String> {
    let mut paths: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    let names = ["libmpv-2.dll", "mpv-2.dll", "libmpv.dll"];
    #[cfg(target_os = "macos")]
    let names = ["libmpv.2.dylib", "libmpv.dylib"];
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let names = ["libmpv.so.2", "libmpv.so"];

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for n in names {
                paths.push(dir.join("lib").join(n));
                paths.push(dir.join(n));
            }
            // In `tauri dev`, current_exe is in target/debug/: two folders up, debug builds only.
            if cfg!(debug_assertions) {
                if let Some(parent) = dir.parent().and_then(|p| p.parent()) {
                    for n in names {
                        paths.push(parent.join("lib").join(n));
                    }
                }
            }
        }
    }

    // The folder of the build: a release takes the libmpv it carries.
    if cfg!(debug_assertions) {
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        for n in names {
            paths.push(manifest_dir.join("lib").join(n));
        }
    }

    #[cfg(target_os = "windows")]
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        for app_dir in ["Kaona Video", "Kaona Video Player"] {
            let installed_lib = PathBuf::from(&local_app_data).join(app_dir).join("lib");
            for n in names {
                paths.push(installed_lib.join(n));
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        // Bundled app: tauri copies `lib/*` (bundle.resources) into Contents/Resources/lib.
        if let Some(contents) = std::env::current_exe().ok().and_then(|e| e.parent().and_then(|d| d.parent()).map(|d| d.to_path_buf())) {
            for n in names {
                paths.push(contents.join("Resources").join("lib").join(n));
            }
        }
        paths.push(PathBuf::from("/opt/homebrew/lib/libmpv.2.dylib"));
        paths.push(PathBuf::from("/usr/local/lib/libmpv.2.dylib"));
    }

    let mut out: Vec<String> = paths
        .into_iter()
        .filter(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned())
        .collect();

    for n in names {
        out.push(n.to_string());
    }
    out
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct DisplayHdrInfo {
    pub supported: bool,
    pub enabled: bool,
    pub bits_per_channel: u32,
    pub refresh_hz: f64,
}

#[cfg(target_os = "windows")]
mod win_hdr {
    use super::DisplayHdrInfo;

    const QDC_ONLY_ACTIVE_PATHS: u32 = 0x0000_0002;
    const DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO: i32 = 9;
    const DISPLAYCONFIG_DEVICE_INFO_SET_ADVANCED_COLOR_STATE: i32 = 10;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Luid {
        low_part: u32,
        high_part: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct DisplayConfigPathSourceInfo {
        adapter_id: Luid,
        id: u32,
        mode_info_idx: u32,
        status_flags: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct DisplayConfigPathTargetInfo {
        adapter_id: Luid,
        id: u32,
        mode_info_idx: u32,
        output_technology: i32,
        rotation: i32,
        scaling: i32,
        refresh_rate_num: u32,
        refresh_rate_den: u32,
        scan_line_ordering: i32,
        target_available: i32,
        status_flags: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct DisplayConfigPathInfo {
        source_info: DisplayConfigPathSourceInfo,
        target_info: DisplayConfigPathTargetInfo,
        flags: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct DisplayConfigModeInfo {
        info_type: i32,
        id: u32,
        adapter_id: Luid,
        data: [u8; 48],
    }

    impl Default for DisplayConfigModeInfo {
        fn default() -> Self {
            Self {
                info_type: 0,
                id: 0,
                adapter_id: Luid::default(),
                data: [0u8; 48],
            }
        }
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct DisplayConfigDeviceInfoHeader {
        r#type: i32,
        size: u32,
        adapter_id: Luid,
        id: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct DisplayConfigGetAdvancedColorInfo {
        header: DisplayConfigDeviceInfoHeader,
        value: u32,
        color_encoding: i32,
        bits_per_color_channel: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct DisplayConfigSetAdvancedColorState {
        header: DisplayConfigDeviceInfoHeader,
        enable_advanced_color: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetDisplayConfigBufferSizes(
            flags: u32,
            num_path_array_elements: *mut u32,
            num_mode_info_array_elements: *mut u32,
        ) -> i32;
        fn QueryDisplayConfig(
            flags: u32,
            num_path_array_elements: *mut u32,
            path_array: *mut DisplayConfigPathInfo,
            num_mode_info_array_elements: *mut u32,
            mode_info_array: *mut DisplayConfigModeInfo,
            current_topology_id: *mut i32,
        ) -> i32;
        fn DisplayConfigGetDeviceInfo(request_packet: *mut DisplayConfigDeviceInfoHeader) -> i32;
        fn DisplayConfigSetDeviceInfo(set_packet: *const DisplayConfigDeviceInfoHeader) -> i32;
    }

    pub fn query_or_set_hdr(set_enable: Option<bool>) -> DisplayHdrInfo {
        unsafe {
            let mut num_paths: u32 = 0;
            let mut num_modes: u32 = 0;
            if GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut num_paths, &mut num_modes) != 0
                || num_paths == 0
            {
                return DisplayHdrInfo::default();
            }

            let mut paths = vec![DisplayConfigPathInfo::default(); num_paths as usize];
            let mut modes = vec![DisplayConfigModeInfo::default(); num_modes as usize];
            if QueryDisplayConfig(
                QDC_ONLY_ACTIVE_PATHS,
                &mut num_paths,
                paths.as_mut_ptr(),
                &mut num_modes,
                modes.as_mut_ptr(),
                core::ptr::null_mut(),
            ) != 0
            {
                return DisplayHdrInfo::default();
            }

            let mut best = DisplayHdrInfo::default();
            for path in paths.iter().take(num_paths as usize) {
                let target = path.target_info;
                let refresh_hz = if target.refresh_rate_den > 0 {
                    (target.refresh_rate_num as f64) / (target.refresh_rate_den as f64)
                } else {
                    60.0
                };

                let mut get_pkt = DisplayConfigGetAdvancedColorInfo {
                    header: DisplayConfigDeviceInfoHeader {
                        r#type: DISPLAYCONFIG_DEVICE_INFO_GET_ADVANCED_COLOR_INFO,
                        size: core::mem::size_of::<DisplayConfigGetAdvancedColorInfo>() as u32,
                        adapter_id: target.adapter_id,
                        id: target.id,
                    },
                    value: 0,
                    color_encoding: 0,
                    bits_per_color_channel: 8,
                };

                if DisplayConfigGetDeviceInfo(&mut get_pkt.header) == 0 {
                    let supported = (get_pkt.value & 0x1) != 0;
                    // Bit 1 (0x2) = advancedColorEnabled; Bit 2 (0x4) = wideColorEnforced (SDR WCG, not HDR)
                    let mut enabled = (get_pkt.value & 0x2) != 0 && (get_pkt.value & 0x4) == 0;

                    if supported {
                        if let Some(want_on) = set_enable {
                            if enabled != want_on {
                                let set_pkt = DisplayConfigSetAdvancedColorState {
                                    header: DisplayConfigDeviceInfoHeader {
                                        r#type: DISPLAYCONFIG_DEVICE_INFO_SET_ADVANCED_COLOR_STATE,
                                        size: core::mem::size_of::<DisplayConfigSetAdvancedColorState>()
                                            as u32,
                                        adapter_id: target.adapter_id,
                                        id: target.id,
                                    },
                                    enable_advanced_color: if want_on { 1 } else { 0 },
                                };
                                if DisplayConfigSetDeviceInfo(&set_pkt.header) == 0 {
                                    enabled = want_on;
                                }
                            }
                        }
                        let real_bpc = if enabled {
                            get_pkt.bits_per_color_channel.max(10)
                        } else {
                            get_pkt.bits_per_color_channel.max(8)
                        };
                        return DisplayHdrInfo {
                            supported,
                            enabled,
                            bits_per_channel: real_bpc,
                            refresh_hz: (refresh_hz * 100.0).round() / 100.0,
                        };
                    } else if best.refresh_hz == 0.0 {
                        best = DisplayHdrInfo {
                            supported: false,
                            enabled: false,
                            bits_per_channel: get_pkt.bits_per_color_channel.max(8),
                            refresh_hz: (refresh_hz * 100.0).round() / 100.0,
                        };
                    }
                }
            }
            best
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod win_hdr {
    use super::DisplayHdrInfo;
    /// Hors Windows, ni le HDR de l'écran, ni sa profondeur, ni sa fréquence ne se lisent d'ici : rien n'est
    /// annoncé (0 : inconnu), et l'interface ne propose pas de les changer.
    pub fn query_or_set_hdr(_set_enable: Option<bool>) -> DisplayHdrInfo {
        DisplayHdrInfo {
            supported: false,
            enabled: false,
            bits_per_channel: 0,
            refresh_hz: 0.0,
        }
    }
}

/// `target-colorspace-hint` : l'écran est en HDR (Windows) ; sur Mac, toujours demandé, l'état de l'écran n'y
/// étant pas connu.
fn colorspace_hint(display: &DisplayHdrInfo) -> bool {
    display.enabled || cfg!(target_os = "macos")
}

struct MpvContext {
    api: MpvApi,
    ctx: *mut c_void,
    active: AtomicBool,
    auto_enabled_os_hdr: AtomicBool,
    last_os_hdr: AtomicBool,
}

unsafe impl Send for MpvContext {}
unsafe impl Sync for MpvContext {}

impl Drop for MpvContext {
    fn drop(&mut self) {
        if self.auto_enabled_os_hdr.swap(false, Ordering::SeqCst) {
            let _ = win_hdr::query_or_set_hdr(Some(false));
        }
        if !self.ctx.is_null() {
            unsafe {
                (self.api.terminate_destroy)(self.ctx);
            }
            self.ctx = std::ptr::null_mut();
        }
    }
}

#[derive(Default)]
pub struct MpvState {
    inner: Arc<Mutex<Option<MpvContext>>>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MpvTrack {
    pub id: i64,
    pub track_type: String,
    pub title: String,
    pub lang: String,
    pub codec: String,
    pub channels: i64,
    pub selected: bool,
    pub external: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MpvTelemetry {
    pub available: bool,
    pub active: bool,
    pub paused: bool,
    pub time_pos: f64,
    pub duration: f64,
    pub volume: f64,
    pub muted: bool,
    pub speed: f64,
    pub eof: bool,
    /// Au repos, sans fichier : après un fichier qui ne s'est pas ouvert (open-failure.js).
    pub idle: bool,
    pub video_codec: String,
    pub video_format: String,
    pub width: i64,
    pub height: i64,
    pub fps: f64,
    pub rendered_fps: f64,
    pub colormatrix: String,
    pub primaries: String,
    pub gamma: String,
    pub sig_peak: f64,
    pub hwdec: String,
    pub vo: String,
    pub dolby_vision: bool,
    pub hdr_type: String,
    pub aid: String,
    pub sid: String,
    pub sub_delay: f64,
    pub audio_delay: f64,
    pub dropped_frames: i64,
    pub video_bitrate: i64,
    pub tone_mapping: String,
    /// The video filter mpv applies (the HDR metadata a profile leaves out), for the I key.
    pub video_filter: String,
    pub display_hdr: DisplayHdrInfo,
    /// La fréquence posée sur l'écran principal pour cette lecture (Auto-Hz du PC), 0 sinon.
    pub aligned_hz: u32,
    /// The local Smooth filter's own counts while it is on the film (None: not on).
    pub smooth: Option<SmoothLead>,
    pub tracks: Vec<MpvTrack>,
}

#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PlayOptions {
    pub start_sec: Option<f64>,
    pub headers: Option<Vec<String>>,
    pub aid: Option<String>,
    pub sid: Option<String>,
    pub external_subs: Option<Vec<String>>,
    pub tone_mapping: Option<String>,
    pub target_peak: Option<String>,
    pub hdr_passthrough: Option<bool>,
    pub auto_os_hdr: Option<bool>,
    pub hdr_dim_subtitles: Option<bool>,
    pub cinema_cadence: Option<bool>,
    /// Auto-Hz du PC : l'écran principal prend la fréquence de l'écran du film (screen_sync.rs).
    pub match_frame_rate: Option<bool>,
    pub audio_exclusive: Option<bool>,
    pub audio_spdif: Option<String>,
    pub dolby_vision: Option<bool>,
    pub hdr10_plus: Option<bool>,
    /// Mode Smooth local (smooth_local_set): true keeps its filter for this load (the same film reloaded,
    /// another quality); anything else takes it off with `hr-seek=no`.
    pub smooth_local: Option<bool>,
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
fn extract_wid(app: &AppHandle) -> Result<i64, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Fenêtre principale introuvable".to_string())?;
    let handle = window.window_handle().map_err(|e| e.to_string())?;
    match handle.as_raw() {
        RawWindowHandle::Win32(h) => {
            let wid = h.hwnd.get() as i64;
            // Remove WS_CLIPCHILDREN on the parent window so libmpv's swapchain
            // renders smoothly underneath the transparent WebView2 child surface.
            #[cfg(windows)]
            unsafe {
                use windows::Win32::Foundation::HWND;
                use windows::Win32::UI::WindowsAndMessaging::{
                    GetWindowLongPtrW, SetWindowLongPtrW, GWL_STYLE, WS_CLIPCHILDREN,
                };
                let hwnd = HWND(wid as *mut core::ffi::c_void);
                let style = GetWindowLongPtrW(hwnd, GWL_STYLE);
                if (style & (WS_CLIPCHILDREN.0 as isize)) != 0 {
                    SetWindowLongPtrW(hwnd, GWL_STYLE, style & !(WS_CLIPCHILDREN.0 as isize));
                }
            }
            Ok(wid)
        }
        RawWindowHandle::AppKit(h) => Ok(h.ns_view.as_ptr() as i64),
        RawWindowHandle::Xlib(h) => Ok(h.window as i64),
        RawWindowHandle::Xcb(h) => Ok(h.window.get() as i64),
        _ => Err("Plateforme de fenêtre non supportée pour --wid".into()),
    }
}

/// Set at the creation of the player: it opens the films it is given, with no helper and no script of the computer.
/// A libmpv built without scripts does not know them.
fn close_options(api: &MpvApi, ctx: *mut c_void) {
    for name in ["ytdl", "load-scripts"] {
        let _ = api.set_option(ctx, name, "no");
    }
}

fn ensure_context<'a>(
    guard: &'a mut Option<MpvContext>,
    app: &AppHandle,
) -> Result<&'a mut MpvContext, String> {
    if guard.is_none() {
        // Mode Smooth local: VapourSynth found by VSSCRIPT_PATH, which mpv reads from a copy of the
        // environment taken at its first use: set before mpv_create, or never seen (smooth_prime_env).
        smooth_prime_env(app);
        let api = MpvApi::load()?;
        let ctx = unsafe { (api.create)() };
        if ctx.is_null() {
            return Err("mpv_create a retourné null".into());
        }

        // Bind to Tauri window handle; on macOS mpv renders through its render API
        // into a view under the webview instead (mac_render.rs).
        #[cfg(not(target_os = "macos"))]
        {
            let wid = extract_wid(app)?;
            api.set_option(ctx, "wid", &wid.to_string())?;
            // Dolby Vision & HDR10 rendering pipeline (libplacebo gpu-next)
            api.set_option(ctx, "vo", "gpu-next")?;
        }
        #[cfg(target_os = "macos")]
        api.set_option(ctx, "vo", "libmpv")?;
        #[cfg(target_os = "windows")]
        api.set_option(ctx, "gpu-api", "d3d11")?;
        api.set_option(ctx, "hwdec", "auto-safe")?;

        // In windowed SDR mode, keep target-colorspace-hint=no so libplacebo + libdovi
        // reshapes & tone-maps Dolby Vision strictly inside the Kaona Video window
        // without forcing Windows DWM / desktop icons into global HDR mode.
        let initial_hdr = win_hdr::query_or_set_hdr(None);
        api.set_option(
            ctx,
            "target-colorspace-hint",
            if colorspace_hint(&initial_hdr) { "yes" } else { "no" },
        )?;
        api.set_option(ctx, "hdr-compute-peak", "yes")?;
        let _ = api.set_option(ctx, "hdr-peak-percentile", "99.995");
        let _ = api.set_option(ctx, "hdr-contrast-recovery", "0.30");
        api.set_option(ctx, "tone-mapping", "bt.2446a")?;
        api.set_option(ctx, "gamut-mapping-mode", "perceptual")?;
        api.set_option(ctx, "dither-depth", "10")?;

        // No audio-spdif here: the sound is decoded unless the device sends some formats as they
        // are to an amplifier, set at each playback (mpv_play, audio_spdif).

        close_options(&api, ctx);
        // Player behavior inside embedded window
        api.set_option(ctx, "keep-open", "yes")?;
        api.set_option(ctx, "force-window", "yes")?;
        api.set_option(ctx, "idle", "yes")?;
        api.set_option(ctx, "osc", "no")?;
        api.set_option(ctx, "osd-level", "0")?;
        api.set_option(ctx, "input-default-bindings", "no")?;
        api.set_option(ctx, "input-vo-keyboard", "no")?;
        api.set_option(ctx, "input-cursor", "no")?;
        api.set_option(ctx, "cursor-autohide", "no")?;

        // OLED Anti-Glare HDR Subtitles (blended into video space + soft ~180-nit cinema white)
        let _ = api.set_option(ctx, "blend-subtitles", "video");
        api.set_option(ctx, "sub-auto", "fuzzy")?;
        api.set_option(ctx, "sub-font-size", "42")?;
        api.set_option(ctx, "sub-color", "#FFD8DCE6")?;
        api.set_option(ctx, "sub-border-color", "#D908090C")?;
        api.set_option(ctx, "sub-border-size", "2.2")?;
        api.set_option(ctx, "sub-shadow-offset", "1.2")?;

        let rc = unsafe { (api.initialize)(ctx) };
        if rc < 0 {
            let msg = api.err_msg(rc);
            unsafe { (api.terminate_destroy)(ctx) };
            return Err(format!("Échec de mpv_initialize : {}", msg));
        }

        #[cfg(target_os = "macos")]
        if let Err(e) = crate::mac_render::attach(app, &api.lib_path, ctx) {
            unsafe { (api.terminate_destroy)(ctx) };
            return Err(format!("Sortie vidéo macOS : {e}"));
        }

        *guard = Some(MpvContext {
            api,
            ctx,
            active: AtomicBool::new(false),
            auto_enabled_os_hdr: AtomicBool::new(false),
            last_os_hdr: AtomicBool::new(colorspace_hint(&initial_hdr)),
        });
    }

    Ok(guard.as_mut().unwrap())
}

#[tauri::command]
pub fn mpv_display_hdr(
    state: tauri::State<'_, MpvState>,
    enable: Option<bool>,
) -> DisplayHdrInfo {
    let info = win_hdr::query_or_set_hdr(enable);
    if let Ok(mut guard) = state.inner.lock() {
        if let Some(m) = guard.as_mut() {
            m.last_os_hdr.store(info.enabled, Ordering::SeqCst);
            let _ = m.api.set_property(
                m.ctx,
                "target-colorspace-hint",
                if info.enabled { "yes" } else { "no" },
            );
        }
    }
    info
}

#[tauri::command]
pub fn mpv_status() -> serde_json::Value {
    let hdr_info = win_hdr::query_or_set_hdr(None);
    match MpvApi::load() {
        Ok(api) => {
            let ver = unsafe { (api.client_api_version)() };
            let major = ver >> 16;
            let minor = ver & 0xFFFF;
            serde_json::json!({
                "available": true,
                "version": format!("{}.{}", major, minor),
                "path": api.lib_path,
                "renderer": "gpu-next (libplacebo · Dolby Vision P5/P7/P8 + HDR10)",
                "displayHdr": hdr_info,
            })
        }
        Err(err) => serde_json::json!({
            "available": false,
            "error": err,
            "displayHdr": hdr_info,
        }),
    }
}

/// The formats mpv may send as they are to an amplifier (audio-spdif), from the app's list:
/// any other name is left out.
fn spdif_codecs(list: &str) -> String {
    const KNOWN: [&str; 5] = ["ac3", "eac3", "dts", "dts-hd", "truehd"];
    list.split(',')
        .map(str::trim)
        .filter(|c| KNOWN.contains(c))
        .collect::<Vec<_>>()
        .join(",")
}

/// mpv's video filter stripping the HDR metadata a profile leaves out; empty when it keeps all.
fn hdr_metadata_filter(dolby_vision: bool, hdr10_plus: bool) -> String {
    let strip: Vec<&str> = [(dolby_vision, "dolbyvision=no"), (hdr10_plus, "hdr10plus=no")]
        .iter()
        .filter(|(keep, _)| !keep)
        .map(|(_, opt)| *opt)
        .collect();
    if strip.is_empty() {
        String::new()
    } else {
        format!("format={}", strip.join(":"))
    }
}

#[tauri::command]
pub fn mpv_play(
    app: AppHandle,
    state: tauri::State<'_, MpvState>,
    url: String,
    options: Option<PlayOptions>,
) -> Result<(), String> {
    let scope = app.asset_protocol_scope();
    let opens = |file: &str| page_may_open(file, &|path| proposed(&scope, path));
    if !opens(&url) {
        return Err("fichier refusé : il n’est ni dans les dossiers de l’appli ni choisi ici".into());
    }
    let mut guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    let m = ensure_context(&mut guard, &app)?;
    let opts = options.unwrap_or_default();

    // Auto-Hz du PC, avant de charger le film : mpv lit alors la bonne fréquence dès la première image.
    if opts.match_frame_rate.unwrap_or(false) {
        if let Ok(wid) = extract_wid(&app) {
            crate::screen_sync::align(wid as isize);
        }
    }

    // 1. Windows HDR toggle — only switch global Windows 11 HDR if explicitly requested (`auto_os_hdr: true`)
    let mut cur_hdr = win_hdr::query_or_set_hdr(None);
    if opts.auto_os_hdr.unwrap_or(false) && opts.hdr_passthrough.unwrap_or(true) {
        if cur_hdr.supported && !cur_hdr.enabled {
            let updated = win_hdr::query_or_set_hdr(Some(true));
            if updated.enabled {
                m.auto_enabled_os_hdr.store(true, Ordering::SeqCst);
                cur_hdr = updated;
            }
        }
    }

    // Optional HTTP headers for Jellyfin Direct Stream
    if let Some(headers) = &opts.headers {
        if !headers.is_empty() {
            let joined = headers.join(",");
            let _ = m.api.set_property(m.ctx, "http-header-fields", &joined);
        }
    }

    // Tone mapping & LG C3 HDR configuration
    if let Some(tm) = &opts.tone_mapping {
        let _ = m.api.set_property(m.ctx, "tone-mapping", tm);
    }
    if let Some(peak) = &opts.target_peak {
        let _ = m.api.set_property(m.ctx, "target-peak", peak);
    }
    // Only send raw PQ HDR swapchain hint when the physical screen is in HDR mode;
    // when the screen is in SDR, libplacebo tone-maps Dolby Vision RPU exclusively inside the window.
    let use_hdr_swapchain = opts.hdr_passthrough.unwrap_or(true) && colorspace_hint(&cur_hdr);
    m.last_os_hdr.store(colorspace_hint(&cur_hdr), Ordering::SeqCst);
    let _ = m.api.set_property(
        m.ctx,
        "target-colorspace-hint",
        if use_hdr_swapchain { "yes" } else { "no" },
    );

    // 2. OLED Anti-Glare HDR Subtitles (~180 nits soft cinema white vs 800-nit peak white)
    if let Some(dim_subs) = opts.hdr_dim_subtitles {
        let _ = m.api.set_property(
            m.ctx,
            "sub-color",
            if dim_subs { "#FFD8DCE6" } else { "#FFFFFFFF" },
        );
    }

    // 3. Cinema 23.976fps Cadence Matching (display-resample + oversample temporal sync)
    if let Some(cadence) = opts.cinema_cadence {
        if cadence {
            let _ = m.api.set_property(m.ctx, "video-sync", "display-resample");
            let _ = m.api.set_property(m.ctx, "interpolation", "yes");
            let _ = m.api.set_property(m.ctx, "tscale", "oversample");
        } else {
            let _ = m.api.set_property(m.ctx, "video-sync", "audio");
            let _ = m.api.set_property(m.ctx, "interpolation", "no");
        }
    }

    // 4. WASAPI Exclusive HDMI Bitstream Passthrough (TrueHD Atmos / DTS-HD MA)
    if let Some(exclusive) = opts.audio_exclusive {
        let _ = m.api.set_property(
            m.ctx,
            "audio-exclusive",
            if exclusive { "yes" } else { "no" },
        );
    }

    // 5. The formats sent as they are to an amplifier (audio-spdif): none unless the device has
    // one (Réglages > Sortie audio, src/app/audio-output.js); the rest is decoded here.
    if let Some(spdif) = &opts.audio_spdif {
        let _ = m.api.set_property(m.ctx, "audio-spdif", &spdif_codecs(spdif));
    }

    // 6. The HDR metadata the profile leaves out of this file (Mon profil, hdrMetadataToKeep in
    // src/app/profile.js), stripped from the frames by mpv's format filter.
    if opts.dolby_vision.is_some() || opts.hdr10_plus.is_some() {
        let vf = hdr_metadata_filter(opts.dolby_vision.unwrap_or(true), opts.hdr10_plus.unwrap_or(true));
        let _ = m.api.set_property(m.ctx, "vf", &vf);
    }
    // 7. Mode Smooth local: kept (after the filter above, which replaced the whole chain) or taken off.
    if opts.smooth_local.unwrap_or(false) {
        smooth_reapply(m, &url);
    } else {
        smooth_reset(m);
    }

    // Start position
    if let Some(sec) = opts.start_sec {
        if sec > 1.0 {
            let _ = m.api.set_property(m.ctx, "start", &format!("{:.1}", sec));
        } else {
            let _ = m.api.set_property(m.ctx, "start", "none");
        }
    } else {
        let _ = m.api.set_property(m.ctx, "start", "none");
    }

    // Ensure video output is enabled
    let _ = m.api.set_property(m.ctx, "vid", "auto");
    m.api.command(m.ctx, &["loadfile", &url, "replace"])?;
    let _ = m.api.set_property(m.ctx, "pause", "no");

    if let Some(aid) = &opts.aid {
        if !aid.is_empty() {
            let _ = m.api.set_property(m.ctx, "aid", aid);
        }
    }
    if let Some(sid) = &opts.sid {
        if !sid.is_empty() {
            let _ = m.api.set_property(m.ctx, "sid", sid);
        }
    }
    if let Some(subs) = &opts.external_subs {
        for sub_url in subs.iter().filter(|sub| opens(sub)) {
            let _ = m.api.command(m.ctx, &["sub-add", sub_url, "cached"]);
        }
    }

    m.active.store(true, Ordering::SeqCst);
    Ok(())
}

// Ce que la page peut demander à mpv : ce dont l'interface se sert, rien d'autre. mpv sait aussi lancer un
// programme, charger un script ou écrire un fichier ; aucune de ces demandes ne vient de la page.
// video/scripts/check-mpv-names.mjs compare ces listes au code de l'interface.
const PAGE_PROPERTIES: &[&str] = &[
    "af", "aid", "audio-delay", "audio-device", "audio-exclusive", "audio-spdif", "brightness", "cache",
    "demuxer-lavf-o", "interpolation", "mute", "panscan", "pause", "sid", "speed", "start",
    "sub-back-color", "sub-bold", "sub-border-size", "sub-border-style", "sub-color", "sub-delay",
    "sub-font", "sub-font-size", "sub-margin-y", "sub-shadow-offset", "time-pos", "tone-mapping",
    "video-crop", "video-sync", "volume",
];
const PAGE_READS: &[&str] = &["audio-device", "audio-device-list", "eof-reached", "time-pos"];
const PAGE_CYCLES: &[&str] = &["audio", "mute", "pause", "sub"];
/// Les options d'un fichier chargé par la page (audio-follow.js).
const PAGE_LOAD_OPTIONS: &[&str] = &["aid", "alang", "audio-pitch-correction", "sid", "start", "vid"];

/// Les films que l'appli connaît hors des dossiers ouverts à la page : déjà lus (l'historique, donné au démarrage),
/// ou écrits par elle (« Préparer en 60 i/s », « Assembler un film »).
static PROPOSED: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

pub fn propose(files: impl IntoIterator<Item = PathBuf>) {
    if let Ok(mut known) = PROPOSED.lock() {
        known.extend(files.into_iter().map(|f| f.components().collect::<PathBuf>()));
    }
}

/// Un fichier que l'appli a proposé : dans un dossier de la bibliothèque, choisi dans une fenêtre du système, déposé
/// sur l'appli (Tauri les note dans la portée « asset »), ou donné par `propose`. Un lien rangé dans un dossier de la
/// bibliothèque compte comme ce dossier.
fn proposed(scope: &tauri::scope::fs::Scope, path: &Path) -> bool {
    proposed_by_name(path, scope.allowed_patterns().iter()) || scope.is_allowed(path)
}

/// Le nom seul, sans rien demander au disque : `is_allowed` suit les liens, ce qui peut prendre quelques secondes sur
/// un disque réseau endormi, et « Lire » répond sur le fil de la fenêtre. Il ne sert donc qu'aux noms inconnus.
fn proposed_by_name<'a>(path: &Path, mut patterns: impl Iterator<Item = &'a tauri::scope::fs::Pattern>) -> bool {
    PROPOSED.lock().is_ok_and(|known| known.contains(path)) || patterns.any(|p| p.matches_path(path))
}

/// Ce que la page fait ouvrir à mpv : une adresse http(s), ou un fichier que l'appli a proposé. mpv connaît bien
/// d'autres sortes d'adresses, dont l'interface ne se sert pas.
fn page_may_open(file: &str, proposed: &dyn Fn(&Path) -> bool) -> bool {
    let starts = |with: &str| file.get(..with.len()).is_some_and(|start| start.eq_ignore_ascii_case(with));
    if starts("http://") || starts("https://") {
        return true;
    }
    // « appending:// » : un film préparé en 60 i/s, lu pendant qu'il s'écrit.
    let path = Path::new(file.strip_prefix("appending://").unwrap_or(file));
    path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir)) && proposed(&path.components().collect::<PathBuf>())
}

/// Les filtres du son que l'interface compose (mode nuit, NIGHT_AF de app.js), avec des nombres seulement.
const PAGE_AUDIO_FILTERS: &[&str] = &["acompressor", "alimiter"];

fn page_may_set(name: &str, value: &str) -> bool {
    let settings = |s: &str| {
        s.split(':').all(|o| {
            o.split_once('=').is_some_and(|(k, v)| {
                !k.is_empty() && k.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') && v.bytes().all(|b| b.is_ascii_digit() || b == b'.') && v.parse::<f64>().is_ok()
            })
        })
    };
    let filter = |s: &str| s.split_once('=').is_some_and(|(n, with)| PAGE_AUDIO_FILTERS.contains(&n) && settings(with));
    match name {
        "af" => value.is_empty() || value.strip_prefix("lavfi=[").and_then(|v| v.strip_suffix(']')).is_some_and(|chain| chain.split(',').all(filter)),
        // Une sortie que l'interface propose (loadAudioOutputs de app.js).
        "audio-device" => value == "auto" || value.strip_prefix("wasapi/").is_some_and(|n| (1..=200).contains(&n.chars().count())),
        "demuxer-lavf-o" => value.is_empty() || value.strip_prefix("live_start_index=").is_some_and(|n| n.parse::<i32>().is_ok()),
        _ => PAGE_PROPERTIES.contains(&name),
    }
}

fn page_may_ask(args: &[&str], opens: &dyn Fn(&str) -> bool) -> bool {
    let number = |s: &str| s.parse::<f64>().is_ok_and(f64::is_finite);
    let options = |s: &str| s.split(',').all(|o| o.split_once('=').is_some_and(|(k, _)| PAGE_LOAD_OPTIONS.contains(&k)));
    match args {
        ["stop"] => true,
        ["seek", at] => number(at),
        ["seek", at, how] => number(at) && matches!(*how, "absolute" | "absolute+exact" | "relative" | "relative+exact"),
        ["cycle", what] => PAGE_CYCLES.contains(what),
        ["sub-add", file, "select"] => opens(file),
        ["loadfile", file, "replace"] => opens(file),
        // Avec sa place dans la file (mpv 0.38 et après), ou sans.
        ["loadfile", file, "replace", "-1", with] | ["loadfile", file, "replace", with] => opens(file) && options(with),
        _ => false,
    }
}

#[tauri::command]
pub fn mpv_command(
    app: AppHandle,
    state: tauri::State<'_, MpvState>,
    args: Vec<String>,
) -> Result<(), String> {
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let scope = app.asset_protocol_scope();
    if !page_may_ask(&refs, &|file| page_may_open(file, &|path| proposed(&scope, path))) {
        return Err(format!("commande refusée : {}", refs.first().unwrap_or(&"")));
    }
    let mut guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    let m = ensure_context(&mut guard, &app)?;
    m.api.command(m.ctx, &refs)
}

#[tauri::command]
pub fn mpv_set_property(
    app: AppHandle,
    state: tauri::State<'_, MpvState>,
    name: String,
    value: String,
) -> Result<(), String> {
    if !page_may_set(&name, &value) {
        return Err(format!("réglage refusé : {name}"));
    }
    let mut guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    let m = ensure_context(&mut guard, &app)?;
    m.api.set_property(m.ctx, &name, &value)
}

/// Reads one mpv property as text (`audio-device-list`, `audio-device`…); `None` when mpv has no value.
#[tauri::command]
pub fn mpv_get_property(
    app: AppHandle,
    state: tauri::State<'_, MpvState>,
    name: String,
) -> Result<Option<String>, String> {
    if !PAGE_READS.contains(&name.as_str()) {
        return Err(format!("lecture refusée : {name}"));
    }
    let mut guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    let m = ensure_context(&mut guard, &app)?;
    Ok(m.api.get_property(m.ctx, &name))
}

#[tauri::command]
pub fn mpv_stop(state: tauri::State<'_, MpvState>) -> Result<(), String> {
    let mut guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    if let Some(m) = guard.as_mut() {
        m.active.store(false, Ordering::SeqCst);
        let _ = m.api.command(m.ctx, &["stop"]);
        smooth_reset(m);
        // L'écran principal retrouve sa fréquence, quatre secondes plus tard si rien ne s'enchaîne.
        crate::screen_sync::restore_later();
        // Restore Windows 11 SDR if we auto-switched to HDR on play start
        if m.auto_enabled_os_hdr.swap(false, Ordering::SeqCst) {
            let _ = win_hdr::query_or_set_hdr(Some(false));
        }
    }
    Ok(())
}

/// Cleanly stops and destroys the native `libmpv` context before the parent window is destroyed,
/// preventing D3D11 swapchain / child-window deadlocks that could leave a headless zombie process.
pub fn shutdown_for_exit(app: &AppHandle) {
    crate::screen_sync::restore_now();
    smooth_prepare_kill();
    if let Some(state) = app.try_state::<MpvState>() {
        if let Ok(mut guard) = state.inner.lock() {
            if let Some(mut m) = guard.take() {
                m.active.store(false, Ordering::SeqCst);
                let _ = m.api.command(m.ctx, &["stop"]);
                if m.auto_enabled_os_hdr.swap(false, Ordering::SeqCst) {
                    let _ = win_hdr::query_or_set_hdr(Some(false));
                }
                if !m.ctx.is_null() {
                    // The render context must go before the mpv handle.
                    #[cfg(target_os = "macos")]
                    crate::mac_render::detach();
                    unsafe {
                        (m.api.terminate_destroy)(m.ctx);
                    }
                    m.ctx = std::ptr::null_mut();
                }
            }
        }
    }
}

/// Le journal de fluidité du PC (le pendant de KaonaPerf sur la box) : toutes les 10 s pendant une lecture,
/// une ligne dans `<données de l'appli>/fluidite.log`. De quoi juger une saccade après coup : la fréquence de
/// l'écran vue par mpv, les images perdues, en retard ou mal calées. Jamais l'adresse du fichier, qui porte un
/// jeton pour un film de Jellyfin.
static PERF_LAST: Mutex<Option<std::time::Instant>> = Mutex::new(None);

fn perf_log(m: &MpvContext, active: bool, paused: bool, time_pos: f64, width: i64, height: i64) {
    if !active || paused || width == 0 {
        return;
    }
    let now = std::time::Instant::now();
    {
        let Ok(mut last) = PERF_LAST.lock() else {
            return;
        };
        if let Some(t) = *last {
            if now.duration_since(t).as_secs() < 10 {
                return;
            }
        }
        *last = Some(now);
    }
    let p = |name: &str| m.api.get_property(m.ctx, name).unwrap_or_else(|| "?".into());
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let line = format!(
        "{:02}:{:02}:{:02}Z pos={:.0}s image={}x{} fichier={} rendu={} ecran={} ecran_mesure={} perdues_decodeur={} perdues_affichage={} en_retard={} mal_calees={} synchro={} interpolation={} gigue={} ecrans={} hwdec={} principal_aligne={}\n",
        (secs / 3600) % 24,
        (secs / 60) % 60,
        secs % 60,
        time_pos,
        width,
        height,
        p("container-fps"),
        p("estimated-vf-fps"),
        p("display-fps"),
        p("estimated-display-fps"),
        p("decoder-frame-drop-count"),
        p("frame-drop-count"),
        p("vo-delayed-frame-count"),
        p("mistimed-frame-count"),
        p("video-sync"),
        p("interpolation"),
        p("vsync-jitter"),
        p("display-names"),
        p("hwdec-current"),
        crate::screen_sync::aligned_hz(),
    );
    let dir = std::env::var_os("APPDATA")
        .map(|d| PathBuf::from(d).join("fr.lucasmoreau.kaona.video"))
        .unwrap_or_else(std::env::temp_dir);
    let path = dir.join("fluidite.log");
    // Un journal qui ne grossit pas sans fin : au-delà de 2 Mo, on repart de zéro.
    if std::fs::metadata(&path).map(|md| md.len() > 2_000_000).unwrap_or(false) {
        let _ = std::fs::remove_file(&path);
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = f.write_all(line.as_bytes());
    }
}

#[tauri::command]
pub fn mpv_get_state(state: tauri::State<'_, MpvState>) -> Result<MpvTelemetry, String> {
    let display_hdr = win_hdr::query_or_set_hdr(None);
    let guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    let Some(m) = guard.as_ref() else {
        return Ok(MpvTelemetry {
            available: MpvApi::load().is_ok(),
            active: false,
            paused: true,
            time_pos: 0.0,
            duration: 0.0,
            volume: 100.0,
            muted: false,
            speed: 1.0,
            eof: false,
            idle: false,
            video_codec: String::new(),
            video_format: String::new(),
            width: 0,
            height: 0,
            fps: 0.0,
            rendered_fps: 0.0,
            colormatrix: String::new(),
            primaries: String::new(),
            gamma: String::new(),
            sig_peak: 0.0,
            hwdec: String::new(),
            vo: "gpu-next".into(),
            dolby_vision: false,
            hdr_type: String::new(),
            aid: String::new(),
            sid: String::new(),
            sub_delay: 0.0,
            audio_delay: 0.0,
            dropped_frames: 0,
            video_bitrate: 0,
            tone_mapping: "bt.2446a".into(),
            video_filter: String::new(),
            display_hdr,
            aligned_hz: crate::screen_sync::aligned_hz(),
            smooth: None,
            tracks: Vec::new(),
        });
    };

    // If the user manually toggled HDR in Windows Settings (or via Win+Alt+B) while playing,
    // immediately sync `target-colorspace-hint` on the D3D11 swapchain so windowed SDR / full-screen HDR stays in sync!
    let hint = colorspace_hint(&display_hdr);
    let prev_hdr = m.last_os_hdr.swap(hint, Ordering::SeqCst);
    if prev_hdr != hint {
        let _ = m.api.set_property(
            m.ctx,
            "target-colorspace-hint",
            if hint { "yes" } else { "no" },
        );
    }

    let active = m.active.load(Ordering::SeqCst);
    let paused = m.api.get_property(m.ctx, "pause").as_deref() == Some("yes");
    let time_pos = m
        .api
        .get_property(m.ctx, "time-pos")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let duration = m
        .api
        .get_property(m.ctx, "duration")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let volume = m
        .api
        .get_property(m.ctx, "volume")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(100.0);
    let muted = m.api.get_property(m.ctx, "mute").as_deref() == Some("yes");
    let speed = m
        .api
        .get_property(m.ctx, "speed")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(1.0);
    let eof = m.api.get_property(m.ctx, "eof-reached").as_deref() == Some("yes");
    let idle = m.api.get_property(m.ctx, "idle-active").as_deref() == Some("yes");

    let video_codec = m.api.get_property(m.ctx, "video-codec").unwrap_or_default();
    let video_format = m
        .api
        .get_property(m.ctx, "video-params/pixelformat")
        .unwrap_or_default();
    let width = m
        .api
        .get_property(m.ctx, "video-params/w")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let height = m
        .api
        .get_property(m.ctx, "video-params/h")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let fps = m
        .api
        .get_property(m.ctx, "container-fps")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let rendered_fps = m
        .api
        .get_property(m.ctx, "estimated-vf-fps")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(fps);
    let colormatrix = m
        .api
        .get_property(m.ctx, "video-params/colormatrix")
        .unwrap_or_default();
    let primaries = m
        .api
        .get_property(m.ctx, "video-params/primaries")
        .unwrap_or_default();
    let gamma = m
        .api
        .get_property(m.ctx, "video-params/gamma")
        .unwrap_or_default();
    let sig_peak = m
        .api
        .get_property(m.ctx, "video-params/sig-peak")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let hwdec = m
        .api
        .get_property(m.ctx, "hwdec-current")
        .unwrap_or_default();
    let vo = m
        .api
        .get_property(m.ctx, "current-vo")
        .unwrap_or_else(|| "gpu-next".into());
    let aid = m.api.get_property(m.ctx, "aid").unwrap_or_default();
    let sid = m.api.get_property(m.ctx, "sid").unwrap_or_default();
    let sub_delay = m
        .api
        .get_property(m.ctx, "sub-delay")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let audio_delay = m
        .api
        .get_property(m.ctx, "audio-delay")
        .and_then(|v| v.parse::<f64>().ok())
        .unwrap_or(0.0);
    let dropped_frames = m
        .api
        .get_property(m.ctx, "frame-drop-count")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(0);
    let video_bitrate = m
        .api
        .get_property(m.ctx, "video-bitrate")
        .and_then(|v| v.parse::<f64>().ok())
        .map(|b| b as i64)
        .unwrap_or(0);
    let tone_mapping = m
        .api
        .get_property(m.ctx, "tone-mapping")
        .unwrap_or_else(|| "bt.2446a".into());
    let video_filter = m.api.get_property(m.ctx, "vf").unwrap_or_default();

    let dolby_vision = colormatrix.eq_ignore_ascii_case("dolbyvision")
        || video_codec.to_lowercase().contains("dovi")
        || video_codec.to_lowercase().contains("dvhe")
        || video_codec.to_lowercase().contains("dvh1");

    let hdr_type = if dolby_vision {
        "Dolby Vision".to_string()
    } else if gamma.eq_ignore_ascii_case("pq") {
        "HDR10".to_string()
    } else if gamma.eq_ignore_ascii_case("hlg") {
        "HLG".to_string()
    } else if !gamma.is_empty() {
        "SDR".to_string()
    } else {
        String::new()
    };

    let track_count = m
        .api
        .get_property(m.ctx, "track-list/count")
        .and_then(|v| v.parse::< usize >().ok())
        .unwrap_or(0);

    let mut tracks = Vec::with_capacity(track_count);
    for i in 0..track_count {
        let id = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/id", i))
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0);
        let track_type = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/type", i))
            .unwrap_or_default();
        let title = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/title", i))
            .unwrap_or_default();
        let lang = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/lang", i))
            .unwrap_or_default();
        let codec = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/codec", i))
            .unwrap_or_default();
        let channels = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/demux-channel-count", i))
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(0);
        let selected = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/selected", i))
            .as_deref()
            == Some("yes");
        let external = m
            .api
            .get_property(m.ctx, &format!("track-list/{}/external", i))
            .as_deref()
            == Some("yes");

        tracks.push(MpvTrack {
            id,
            track_type,
            title,
            lang,
            codec,
            channels,
            selected,
            external,
        });
    }

    perf_log(m, active, paused, time_pos, width, height);
    smooth_tend(m, paused);

    Ok(MpvTelemetry {
        available: true,
        active,
        paused,
        time_pos,
        duration,
        volume,
        muted,
        speed,
        eof,
        idle,
        video_codec,
        video_format,
        width,
        height,
        fps,
        rendered_fps,
        colormatrix,
        primaries,
        gamma,
        sig_peak,
        hwdec,
        vo,
        dolby_vision,
        hdr_type,
        aid,
        sid,
        sub_delay,
        audio_delay,
        dropped_frames,
        video_bitrate,
        tone_mapping,
        video_filter,
        display_hdr,
        aligned_hz: crate::screen_sync::aligned_hz(),
        smooth: smooth_lead(),
        tracks,
    })
}

// ─── Mode Smooth 60 i/s en local (src/app/smooth.js) ─────────────────────────────────────────────────────────
//
// mpv's `vf=vapoursynth` runs the app's own script (smooth_local.vpy, written out beside its settings) between
// the decoder and gpu-next: RIFE v4.6 on an Nvidia card (vs-mlrt, TensorRT), MVTools on the processor
// otherwise. Subtitles are drawn by mpv after the filter, as always. Nothing of it is in the app: the « pack »
// (VapourSynth R79 + embedded Python, vs-mlrt with TensorRT, the RIFE model) is a folder of its own:
//   KAONA_SMOOTH_PACK, else `pack` in <données>/smooth/settings.json, else %LOCALAPPDATA%\Kaolu Player\smooth-pack
//   <pack>\runtime-r79 (or runtime)\python.exe, Lib\site-packages\vapoursynth\vsscript.dll (R79: vs-mlrt's
//   vstrt.dll uses VapourSynth's API 3, which R80 dropped)
//   <pack>\vsmlrt\vstrt.dll, vsmlrt.py, models\rife\rife_v4.6.onnx, vsmlrt-cuda\trtexec.exe
// The app's own files (script, settings, TensorRT engines, logs) are in <données>/smooth: KAONA_SMOOTH_DATA,
// else the app's local data folder.
//
// - VSSCRIPT_PATH is set in this process only, before the first mpv_create (smooth_prime_env): mpv reads a
//   copy of the environment taken at its first use, a later change is never seen (tried on 24 Nov.).
// - `hr-seek=no` while the filter is on: an exact seek passes every picture from the key frame through RIFE
//   (5 s) and shows a picture ahead of the clock (1.4 to 2.7 s); to the key frame: 0.7 s and on time.
// - `hr-seek-framedrop=no` with it, for the one exact seek made here, in a pause (smooth_tend): the filter counts the
//   pictures it is given, so all of them must reach it for the right one to be shown.
// - The engine is built beforehand, never during a film (60 to 220 s): smooth_local_prepare starts the pack's
//   python.exe on the same script (`--prepare`) in a process of its own, with its progress (an estimate:
//   trtexec says nothing on the way) in smooth_local_status and the event `smooth-local:progress`.
// - One engine for every film: the picture is brought within 1920x1088 (4K downscaled to 1920 wide), then
//   padded to exactly 1920x1088 (the script).

const SMOOTH_SCRIPT: &str = include_str!("smooth_local.vpy");
const SMOOTH_LABEL: &str = "@kaona-smooth";
const SMOOTH_MANIFEST: &str = "kaona-rife.json";
/// The engine's key, as smooth_local.vpy's engine_key() writes it in the manifest.
const SMOOTH_ENGINE_KEY: &str = "v4_6_1920x1088_fp16_scale1";
/// A first build's length at 1080p on an RTX 4070 Super (trials of 24 Nov.: 66 to 89 s); then the last one.
const SMOOTH_EXPECTED_BUILD_SEC: f64 = 90.0;

struct SmoothRuntime {
    /// The vsscript.dll given to mpv before its creation, if any (None: the filter cannot load in this process).
    primed: Option<PathBuf>,
    active: bool,
    engine: String,
    /// `hr-seek` as it was before the filter, put back after.
    saved_hr_seek: Option<String>,
    vf: String,
    /// The film under the filter, as mpv was asked to open it.
    film: String,
    /// Its pictures carry data of their own (smooth_may_keep): no lead. Seen once, true until another film.
    own_data: bool,
    /// The lead was given back during a pause: none until the film plays again.
    resting: bool,
    paused_since: Option<std::time::Instant>,
}

static SMOOTH: Mutex<SmoothRuntime> = Mutex::new(SmoothRuntime {
    primed: None,
    active: false,
    engine: String::new(),
    saved_hr_seek: None,
    vf: String::new(),
    film: String::new(),
    own_data: false,
    resting: false,
    paused_since: None,
});

/// The state block shared with the script while it runs (smooth_local.vpy, STATE): 64-bit integers, in this order. The
/// script writes them all, but for `allowed` (1: frames may be kept ahead), which it only reads.
const SMOOTH_STATE_FIELDS: [&str; 11] = ["generation", "engine", "fps_num", "fps_den", "asked", "lead", "limit", "frame_bytes", "made", "held", "allowed"];
const SMOOTH_LEAD_SLOT: usize = 5;
const SMOOTH_ALLOWED_SLOT: usize = 10;
static SMOOTH_STATE: [AtomicI64; SMOOTH_STATE_FIELDS.len()] = [const { AtomicI64::new(0) }; SMOOTH_STATE_FIELDS.len()];

/// What the filter counts, never an estimate: the engine that really runs, the frames mpv asked for, those kept
/// ready ahead of it.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SmoothLead {
    /// When these counts were read (ms, any origin): a rate is measured between two of them.
    pub read_ms: i64,
    /// One more each time mpv evaluates the script again (a seek, another film): the lead is empty again.
    pub generation: i64,
    /// "rife", "mv", or "" when the script lets the picture through as it is.
    pub engine: String,
    /// The rate of what the filter gives.
    pub fps: f64,
    pub asked: i64,
    pub lead: i64,
    /// The most frames the lead may keep, from the memory that was free.
    pub limit: i64,
    pub frame_bytes: i64,
    /// Frames computed ahead since the last seek.
    pub made: i64,
    /// Why no new frame is computed ahead: 1, the memory is nearly full; 2, the battery is low; 4, this film has no lead
    /// (its pictures carry data of their own, or are not known yet); 8, the lead was given back during the pause.
    pub held: i64,
}
const SMOOTH_HELD_FILM: i64 = 4;
const SMOOTH_HELD_REST: i64 = 8;

fn smooth_lead_of(v: &[i64; SMOOTH_STATE_FIELDS.len()]) -> SmoothLead {
    SmoothLead {
        read_ms: 0,
        generation: v[0],
        engine: match v[1] {
            1 => "mv",
            2 => "rife",
            _ => "",
        }
        .into(),
        fps: if v[3] > 0 { v[2] as f64 / v[3] as f64 } else { 0.0 },
        asked: v[4],
        lead: v[5],
        limit: v[6],
        frame_bytes: v[7],
        made: v[8],
        held: v[9],
    }
}

/// None while the filter is off, and until its script has run once.
fn smooth_lead() -> Option<SmoothLead> {
    let resting = SMOOTH.lock().ok().filter(|rt| rt.active)?.resting;
    static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();
    let mut lead = smooth_lead_of(&std::array::from_fn(|i| SMOOTH_STATE[i].load(Ordering::Relaxed)));
    lead.read_ms = START.get_or_init(std::time::Instant::now).elapsed().as_millis() as i64 + 1;
    if resting {
        lead.held |= SMOOTH_HELD_REST;
    } else if SMOOTH_STATE[SMOOTH_ALLOWED_SLOT].load(Ordering::Relaxed) != 1 {
        lead.held |= SMOOTH_HELD_FILM;
    }
    (lead.generation > 0).then_some(lead)
}

/// The codecs mpv says enough of. Not AV1 nor VVC: their film grain is drawn at display, from data that goes with each
/// picture, and no mpv property tells whether a film has any.
const SMOOTH_PLAIN_CODECS: &[&str] = &["h264", "hevc", "mpeg1video", "mpeg2video", "mpeg4", "msmpeg4v3", "vc1", "vp8", "vp9", "wmv3"];

/// May frames of the film be kept ahead of the playback? A frame kept loses what its picture carries of its own
/// (smooth_local.vpy, safe_record): not with Dolby Vision, HDR10+ or film grain, nor when mpv cannot tell. `None` until
/// a picture is decoded.
fn smooth_may_keep(prop: &dyn Fn(&str) -> Option<String>) -> Option<bool> {
    let matrix = prop("video-params/colormatrix").filter(|v| !v.is_empty())?;
    let codec = prop("current-tracks/video/codec").unwrap_or_default();
    let own = ["current-tracks/video/dolby-vision-profile", "video-params/scene-max-r", "video-params/max-pq-y"];
    Some(!matrix.eq_ignore_ascii_case("dolbyvision") && SMOOTH_PLAIN_CODECS.contains(&codec.as_str()) && !own.iter().any(|name| prop(name).is_some()))
}

/// The lead takes up to 4 GB: it is given back after this long in pause, or as soon as this little memory is left.
const SMOOTH_REST_AFTER: std::time::Duration = std::time::Duration::from_secs(5 * 60);
const SMOOTH_FREE_FLOOR: u64 = 2 << 30;

fn smooth_gives_back(paused_for: Option<std::time::Duration>, lead: i64, free: Option<u64>) -> bool {
    paused_for.is_some_and(|t| lead > 0 && (t >= SMOOTH_REST_AFTER || free.is_some_and(|b| b < SMOOTH_FREE_FLOOR)))
}

/// The physical memory left, in bytes.
fn free_memory() -> Option<u64> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
        let mut m = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        if unsafe { GlobalMemoryStatusEx(&mut m) }.is_ok() {
            return Some(m.ullAvailPhys);
        }
    }
    None
}

/// The lead's keeper, at each reading of the player's state: allowed or not for the film being played, and given back
/// during a long pause. mpv has let go of the pictures the frames kept came from, so they cannot be dropped and computed
/// again later: an exact seek to where the film already is empties the filter and shows the same picture.
fn smooth_tend(m: &MpvContext, paused: bool) {
    let Ok(mut rt) = SMOOTH.lock() else { return };
    if !rt.active {
        return;
    }
    let prop = |name: &str| m.api.get_property(m.ctx, name);
    // Another version of the film is still opening: mpv speaks of the one before.
    let keep = if prop("path").as_deref() == Some(rt.film.as_str()) { smooth_may_keep(&prop) } else { None };
    rt.own_data |= keep == Some(false);
    rt.resting &= paused;
    rt.paused_since = if paused { rt.paused_since.or_else(|| Some(std::time::Instant::now())) } else { None };
    let lead = SMOOTH_STATE[SMOOTH_LEAD_SLOT].load(Ordering::Relaxed);
    let at = prop("time-pos").filter(|_| !rt.resting && smooth_gives_back(rt.paused_since.map(|t| t.elapsed()), lead, free_memory()));
    rt.resting |= at.is_some();
    SMOOTH_STATE[SMOOTH_ALLOWED_SLOT].store((keep.is_some() && !rt.own_data && !rt.resting) as i64, Ordering::Relaxed);
    if let Some(at) = at {
        let _ = m.api.command(m.ctx, &["seek", &at, "absolute+exact"]);
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SmoothPrepare {
    pub running: bool,
    pub done: bool,
    pub cancelled: bool,
    pub error: String,
    pub percent: f64,
    pub elapsed_sec: f64,
    pub expected_sec: f64,
}

struct SmoothPrepJob {
    info: SmoothPrepare,
    pid: Option<u32>,
    cancel: bool,
}

static SMOOTH_PREP: Mutex<SmoothPrepJob> = Mutex::new(SmoothPrepJob {
    info: SmoothPrepare {
        running: false,
        done: false,
        cancelled: false,
        error: String::new(),
        percent: 0.0,
        elapsed_sec: 0.0,
        expected_sec: 0.0,
    },
    pid: None,
    cancel: false,
});

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SmoothLocalStatus {
    /// Windows only for now (the Mac's libmpv is IINA's, not tried).
    pub supported: bool,
    pub pack_dir: String,
    pub data_dir: String,
    pub pack_present: bool,
    /// What the pack lacks, in words, for the menu.
    pub missing: Vec<String>,
    /// VapourSynth's release in the pack (79), 0 when unknown.
    pub vapoursynth: u32,
    pub nvidia: bool,
    pub gpu_name: String,
    pub gpu_memory_mb: u64,
    /// RIFE possible here: an Nvidia card, VapourSynth R79, vs-mlrt with TensorRT and the model.
    pub trt_ready: bool,
    pub engine_ready: bool,
    pub engine_file: String,
    pub engine_seconds: f64,
    /// What « Local » would run now: "rife", "mv" (MVTools), or "" (nothing).
    pub available: String,
    /// The pack came after mpv was created in this process: restart the app to use it.
    pub needs_restart: bool,
    pub active: bool,
    pub active_engine: String,
    pub prepare: SmoothPrepare,
}

struct SmoothPack {
    root: PathBuf,
    runtime: Option<PathBuf>,
    vapoursynth: u32,
}

impl SmoothPack {
    fn python(&self) -> Option<PathBuf> {
        self.runtime.as_ref().map(|r| r.join("python.exe")).filter(|p| p.exists())
    }
    fn site(&self) -> Option<PathBuf> {
        self.runtime.as_ref().map(|r| r.join("Lib").join("site-packages"))
    }
    fn vsscript(&self) -> Option<PathBuf> {
        self.site().map(|s| s.join("vapoursynth").join("vsscript.dll")).filter(|p| p.exists())
    }
    fn plugin(&self, name: &str) -> bool {
        self.site().map(|s| s.join("vapoursynth").join("plugins").join(name).exists()).unwrap_or(false)
    }
    fn vsmlrt(&self) -> PathBuf {
        self.root.join("vsmlrt")
    }
    fn trt_files(&self) -> Vec<(&'static str, PathBuf)> {
        let v = self.vsmlrt();
        vec![
            ("vs-mlrt (vstrt.dll)", v.join("vstrt.dll")),
            ("vs-mlrt (vsmlrt.py)", v.join("vsmlrt.py")),
            ("TensorRT (trtexec.exe)", v.join("vsmlrt-cuda").join("trtexec.exe")),
            ("le modèle RIFE v4.6", v.join("models").join("rife").join("rife_v4.6.onnx")),
        ]
    }
    fn light_ready(&self) -> bool {
        self.python().is_some() && self.vsscript().is_some() && self.plugin("mvtools.dll")
    }
}

/// VapourSynth's release in a site-packages folder, from its `vapoursynth-<N>.dist-info`.
fn smooth_vs_release(site: &std::path::Path) -> u32 {
    std::fs::read_dir(site)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.strip_prefix("vapoursynth-")?.strip_suffix(".dist-info")?.parse::<u32>().ok()
        })
        .max()
        .unwrap_or(0)
}

fn smooth_pack_at(root: PathBuf) -> SmoothPack {
    // runtime-r79 first: a pack may keep a newer VapourSynth beside it, which vstrt.dll does not load.
    let mut best: Option<(PathBuf, u32)> = None;
    for name in ["runtime-r79", "runtime"] {
        let dir = root.join(name);
        let site = dir.join("Lib").join("site-packages");
        if !site.join("vapoursynth").join("vsscript.dll").exists() {
            continue;
        }
        let rel = smooth_vs_release(&site);
        let better = match &best {
            None => true,
            Some((_, b)) => (rel != 0 && rel <= 79) && !(*b != 0 && *b <= 79),
        };
        if better {
            best = Some((dir, rel));
        }
    }
    SmoothPack { root, vapoursynth: best.as_ref().map(|b| b.1).unwrap_or(0), runtime: best.map(|b| b.0) }
}

fn smooth_data_dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = std::env::var_os("KAONA_SMOOTH_DATA").filter(|d| !d.is_empty()) {
        return PathBuf::from(d);
    }
    app.path()
        .app_local_data_dir()
        .map(|d| d.join("smooth"))
        .unwrap_or_else(|_| std::env::temp_dir().join("kaona-smooth"))
}

fn smooth_pack_dir(app: &AppHandle) -> PathBuf {
    if let Some(d) = std::env::var_os("KAONA_SMOOTH_PACK").filter(|d| !d.is_empty()) {
        return PathBuf::from(d);
    }
    let settings = smooth_data_dir(app).join("settings.json");
    if let Some(p) = std::fs::read_to_string(settings)
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.get("pack").and_then(|p| p.as_str()).map(str::to_string))
        .filter(|p| !p.is_empty())
    {
        return PathBuf::from(p);
    }
    std::env::var_os("LOCALAPPDATA")
        .map(|d| {
            // The pack stays where it was installed: under a former name of the app too, the latest first.
            let at = |name: &str| PathBuf::from(&d).join(name).join("smooth-pack");
            ["Kaolu Player", "Kao Player", "Kaona Player"].into_iter().map(at).find(|p| p.is_dir()).unwrap_or_else(|| at("Kaolu Player"))
        })
        .unwrap_or_else(|| PathBuf::from("smooth-pack"))
}

/// Before the first mpv_create of the process: VSSCRIPT_PATH for this process only (never the system's).
fn smooth_prime_env(app: &AppHandle) {
    if !cfg!(target_os = "windows") {
        return;
    }
    let Ok(mut rt) = SMOOTH.lock() else { return };
    if rt.primed.is_some() {
        return;
    }
    if let Some(vss) = smooth_pack_at(smooth_pack_dir(app)).vsscript() {
        std::env::set_var("VSSCRIPT_PATH", &vss);
        rt.primed = Some(vss);
    }
}

#[derive(Default, Clone)]
struct SmoothGpu {
    nvidia: bool,
    name: String,
    memory_mb: u64,
}

/// The Nvidia card, by nvidia-smi (the driver's, in System32), asked once.
fn smooth_gpu() -> SmoothGpu {
    static GPU: std::sync::OnceLock<SmoothGpu> = std::sync::OnceLock::new();
    GPU.get_or_init(|| {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let out = std::process::Command::new("nvidia-smi")
                .args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
                .creation_flags(CREATE_NO_WINDOW)
                .output();
            if let Ok(o) = out {
                if o.status.success() {
                    let text = String::from_utf8_lossy(&o.stdout);
                    if let Some(line) = text.lines().map(str::trim).find(|l| !l.is_empty()) {
                        let mut parts = line.rsplitn(2, ',');
                        let mem = parts.next().and_then(|m| m.trim().parse::<u64>().ok()).unwrap_or(0);
                        let name = parts.next().unwrap_or(line).trim().to_string();
                        return SmoothGpu { nvidia: true, name, memory_mb: mem };
                    }
                }
            }
            let sys = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
            if sys.join("System32").join("nvcuda.dll").exists() {
                return SmoothGpu { nvidia: true, name: "Nvidia".into(), memory_mb: 0 };
            }
        }
        SmoothGpu::default()
    })
    .clone()
}

/// The engine named by the manifest, if it is the one this app builds and is still there: (file, seconds).
fn smooth_engine(engines: &std::path::Path) -> Option<(String, f64)> {
    let text = std::fs::read_to_string(engines.join(SMOOTH_MANIFEST)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    if v.get("key").and_then(|k| k.as_str()) != Some(SMOOTH_ENGINE_KEY) {
        return None;
    }
    let file = v.get("engine").and_then(|e| e.as_str())?.to_string();
    let size = std::fs::metadata(engines.join(&file)).map(|m| m.len()).unwrap_or(0);
    if size < 1024 {
        return None;
    }
    Some((file, v.get("seconds").and_then(|s| s.as_f64()).unwrap_or(0.0)))
}

fn smooth_status_of(app: &AppHandle, mpv_created: bool) -> SmoothLocalStatus {
    let supported = cfg!(target_os = "windows");
    let pack_dir = smooth_pack_dir(app);
    let data = smooth_data_dir(app);
    let pack = smooth_pack_at(pack_dir.clone());
    let gpu = if supported { smooth_gpu() } else { SmoothGpu::default() };
    let mut missing = Vec::new();
    if pack.python().is_none() || pack.vsscript().is_none() {
        missing.push("VapourSynth et Python (runtime)".to_string());
    } else if !pack.plugin("mvtools.dll") {
        missing.push("MVTools".to_string());
    }
    let trt_missing: Vec<String> = pack.trt_files().into_iter().filter(|(_, p)| !p.exists()).map(|(w, _)| w.to_string()).collect();
    let r79 = pack.vapoursynth != 0 && pack.vapoursynth <= 79;
    if gpu.nvidia {
        missing.extend(trt_missing.iter().cloned());
        if pack.runtime.is_some() && !smooth_has_akarin(&pack) {
            missing.push("akarin (changements de plan)".to_string());
        }
        if pack.runtime.is_some() && !r79 {
            missing.push(format!("VapourSynth R79 (le pack a R{})", pack.vapoursynth));
        }
    }
    let trt_ready = supported && gpu.nvidia && trt_missing.is_empty() && r79 && pack.python().is_some() && pack.vsscript().is_some() && smooth_has_akarin(&pack);
    let engine = smooth_engine(&data.join("engines"));
    let engine_ready = trt_ready && engine.is_some();
    let available = if !supported || pack.runtime.is_none() {
        ""
    } else if engine_ready {
        "rife"
    } else if pack.light_ready() {
        "mv"
    } else {
        ""
    };
    let (primed, active, active_engine) = SMOOTH
        .lock()
        .map(|r| (r.primed.is_some(), r.active, if r.active { r.engine.clone() } else { String::new() }))
        .unwrap_or((false, false, String::new()));
    let prepare = SMOOTH_PREP.lock().map(|j| j.info.clone()).unwrap_or_default();
    SmoothLocalStatus {
        supported,
        pack_dir: pack_dir.to_string_lossy().into_owned(),
        data_dir: data.to_string_lossy().into_owned(),
        pack_present: pack.runtime.is_some(),
        missing,
        vapoursynth: pack.vapoursynth,
        nvidia: gpu.nvidia,
        gpu_name: gpu.name,
        gpu_memory_mb: gpu.memory_mb,
        trt_ready,
        engine_ready,
        engine_file: engine.as_ref().map(|e| e.0.clone()).unwrap_or_default(),
        engine_seconds: engine.map(|e| e.1).unwrap_or(0.0),
        available: available.into(),
        needs_restart: supported && pack.vsscript().is_some() && mpv_created && !primed,
        active,
        active_engine,
        prepare,
    }
}

/// akarin (the scene-change flags) is a plugin folder of its own in the pack's wheels.
fn smooth_has_akarin(pack: &SmoothPack) -> bool {
    pack.site()
        .map(|s| {
            let p = s.join("vapoursynth").join("plugins");
            p.join("akarin.dll").exists() || p.join("akarin").exists()
        })
        .unwrap_or(false)
}

/// mpv's colour matrix of the film, as the script's resize names it.
fn smooth_matrix(colormatrix: &str) -> &'static str {
    match colormatrix.to_ascii_lowercase().as_str() {
        // Dolby Vision 8.1: its base layer is HDR10 (BT.2020 non-constant).
        "bt.2020-ncl" | "bt.2020-cl" | "dolbyvision" => "2020ncl",
        "bt.601" => "170m",
        _ => "709",
    }
}

/// The filter, labelled so that it can be taken off alone; the path in brackets (the « : » of « E: »).
fn smooth_vf_arg(script: &std::path::Path) -> String {
    let path = script.to_string_lossy().replace('\\', "/");
    format!("{SMOOTH_LABEL}:vapoursynth=file=[{path}]:buffered-frames=8:concurrent-frames=8")
}

/// The script (with its settings' path) and the settings, written in <données>/smooth.
fn smooth_write_files(data: &std::path::Path, settings_name: &str, settings: &serde_json::Value) -> Result<PathBuf, String> {
    std::fs::create_dir_all(data.join("engines")).map_err(|e| format!("dossier du mode Smooth : {e}"))?;
    let settings_path = data.join(settings_name);
    let script_path = data.join(format!("{}.vpy", settings_name.trim_end_matches(".json")));
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    std::fs::write(&settings_path, text).map_err(|e| format!("réglages du mode Smooth : {e}"))?;
    let script = SMOOTH_SCRIPT.replace("@KAONA_SMOOTH_SETTINGS@", &settings_path.to_string_lossy());
    if std::fs::read_to_string(&script_path).ok().as_deref() != Some(script.as_str()) {
        std::fs::write(&script_path, script).map_err(|e| format!("script du mode Smooth : {e}"))?;
    }
    Ok(script_path)
}

fn smooth_settings(pack: &SmoothPack, data: &std::path::Path, engine: &str, matrix: &str) -> serde_json::Value {
    serde_json::json!({
        "engine": engine,
        "matrix": matrix,
        "model": "v4_6",
        "streams": 2,
        "sceneChange": true,
        "sceneThreshold": 0.12,
        "vsmlrt": pack.vsmlrt().to_string_lossy(),
        "engines": data.join("engines").to_string_lossy(),
        // mpv runs the script in this process: it writes its counts straight there (state_block checks the pid).
        "pid": std::process::id(),
        "state": SMOOTH_STATE.as_ptr() as usize,
    })
}

/// The filter off and `hr-seek` back as it was (mpv_play for another film, mpv_stop, the switch off).
fn smooth_reset(m: &MpvContext) {
    let Ok(mut rt) = SMOOTH.lock() else { return };
    if !rt.active {
        return;
    }
    let _ = m.api.command(m.ctx, &["vf", "remove", SMOOTH_LABEL]);
    let hr = rt.saved_hr_seek.take().unwrap_or_else(|| "default".into());
    let _ = m.api.set_property(m.ctx, "hr-seek", &hr);
    let _ = m.api.set_property(m.ctx, "hr-seek-framedrop", "yes");
    rt.active = false;
}

/// The same film loaded again (another quality): the filter back after mpv_play's own `vf`. No lead until smooth_tend has
/// seen the pictures of `url`.
fn smooth_reapply(m: &MpvContext, url: &str) {
    let Ok(mut rt) = SMOOTH.lock() else { return };
    if !rt.active || rt.vf.is_empty() {
        return;
    }
    SMOOTH_STATE[SMOOTH_ALLOWED_SLOT].store(0, Ordering::Relaxed);
    rt.film = url.to_string();
    (rt.own_data, rt.resting, rt.paused_since) = (false, false, None);
    let _ = m.api.command(m.ctx, &["vf", "remove", SMOOTH_LABEL]);
    let _ = m.api.command(m.ctx, &["vf", "add", &rt.vf]);
    let _ = m.api.set_property(m.ctx, "hr-seek", "no");
}

#[tauri::command]
pub fn smooth_local_status(app: AppHandle, state: tauri::State<'_, MpvState>) -> SmoothLocalStatus {
    let created = state.inner.lock().map(|g| g.is_some()).unwrap_or(false);
    smooth_status_of(&app, created)
}

/// The switch: `on` puts the filter on the film playing ("rife" when its engine is built, else "mv"), off
/// takes it away. Answers what runs: { engine, matrix }.
#[tauri::command]
pub fn smooth_local_set(
    app: AppHandle,
    state: tauri::State<'_, MpvState>,
    on: bool,
    engine: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut guard = state.inner.lock().map_err(|_| "Mutex mpv empoisonné")?;
    if !on {
        if let Some(m) = guard.as_ref() {
            smooth_reset(m);
        }
        return Ok(serde_json::json!({ "engine": "" }));
    }
    if !cfg!(target_os = "windows") {
        return Err("Mode Smooth local : seulement sur Windows pour l’instant".into());
    }
    let m = ensure_context(&mut guard, &app)?;
    let status = smooth_status_of(&app, true);
    if status.needs_restart {
        return Err("Le pack Smooth est arrivé après le lecteur : relancer Kaolu Player pour l’utiliser".into());
    }
    if status.available.is_empty() {
        return Err(if status.pack_present { "Pack Smooth incomplet".into() } else { "Pack Smooth absent".into() });
    }
    let wanted = engine.unwrap_or_else(|| "auto".into());
    // video-params/w: the decoder's width, before any filter (a 4K film reads 3840 even with the filter on).
    let width = m.api.get_property(m.ctx, "video-params/w").and_then(|w| w.trim().parse::<i64>().ok()).unwrap_or(0);
    let chosen = smooth_choose_engine(&wanted, &status.available, width, status.prepare.running)?;
    if chosen == "mv" && !smooth_pack_at(PathBuf::from(&status.pack_dir)).light_ready() {
        return Err("MVTools manque dans le pack Smooth".into());
    }
    let colormatrix = m.api.get_property(m.ctx, "video-params/colormatrix").unwrap_or_default();
    let matrix = smooth_matrix(&colormatrix);
    let data = smooth_data_dir(&app);
    let pack = smooth_pack_at(PathBuf::from(&status.pack_dir));
    let script = smooth_write_files(&data, "kaona_smooth.json", &smooth_settings(&pack, &data, chosen, matrix))?;
    let vf = smooth_vf_arg(&script);
    for slot in &SMOOTH_STATE {
        slot.store(0, Ordering::Relaxed);
    }
    let mut rt = SMOOTH.lock().map_err(|_| "Mutex smooth empoisonné")?;
    if !rt.active {
        rt.saved_hr_seek = m.api.get_property(m.ctx, "hr-seek");
    }
    let _ = m.api.command(m.ctx, &["vf", "remove", SMOOTH_LABEL]);
    let film = m.api.get_property(m.ctx, "path").unwrap_or_default();
    let keep = smooth_may_keep(&|name| m.api.get_property(m.ctx, name));
    rt.own_data = keep == Some(false) || (rt.own_data && rt.film == film);
    (rt.film, rt.resting, rt.paused_since) = (film, false, None);
    SMOOTH_STATE[SMOOTH_ALLOWED_SLOT].store((keep.is_some() && !rt.own_data) as i64, Ordering::Relaxed);
    m.api.set_property(m.ctx, "hr-seek", "no")?;
    let _ = m.api.set_property(m.ctx, "hr-seek-framedrop", "no");
    if let Err(e) = m.api.command(m.ctx, &["vf", "add", &vf]) {
        let hr = rt.saved_hr_seek.take().unwrap_or_else(|| "default".into());
        let _ = m.api.set_property(m.ctx, "hr-seek", &hr);
        let _ = m.api.set_property(m.ctx, "hr-seek-framedrop", "yes");
        rt.active = false;
        return Err(e);
    }
    rt.active = true;
    rt.engine = chosen.to_string();
    rt.vf = vf;
    Ok(serde_json::json!({ "engine": chosen, "matrix": matrix }))
}

/// MVTools runs on the processor: never on a source wider than 1920 (a 4K HDR film stuttered, 24 Nov.).
const SMOOTH_MV_MAX_WIDTH: i64 = 1920;

/// The engine for the switch: RIFE when its engine is built; never anything while the engine is being built
/// (the card is busy, playback stays plain), never MVTools on a 4K source.
fn smooth_choose_engine(wanted: &str, available: &str, width: i64, preparing: bool) -> Result<&'static str, String> {
    if (wanted == "auto" || wanted == "rife") && available == "rife" {
        return Ok("rife");
    }
    if preparing {
        return Err("Le moteur RIFE se prépare : lecture normale en attendant".into());
    }
    if width > SMOOTH_MV_MAX_WIDTH {
        return Err("RIFE est nécessaire pour la 4K : appuie sur Préparer".into());
    }
    Ok("mv")
}

fn smooth_prep_update(app: &AppHandle, f: impl FnOnce(&mut SmoothPrepJob)) {
    let info = {
        let Ok(mut job) = SMOOTH_PREP.lock() else { return };
        f(&mut job);
        job.info.clone()
    };
    use tauri::Emitter;
    let _ = app.emit("smooth-local:progress", info);
}

fn smooth_kill_tree(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        // trtexec is the child of the pack's python.exe: the whole tree, by this PID only.
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    #[cfg(not(target_os = "windows"))]
    let _ = pid;
}

/// The app quits: an engine being built stops with it.
fn smooth_prepare_kill() {
    let pid = SMOOTH_PREP.lock().ok().and_then(|mut j| {
        j.cancel = true;
        j.pid.take()
    });
    if let Some(pid) = pid {
        smooth_kill_tree(pid);
    }
}

/// Builds the TensorRT engine in a process of its own (the pack's python.exe on the app's script), never
/// inline: started here, followed by smooth_local_status (`prepare`) and `smooth-local:progress`.
#[tauri::command]
pub fn smooth_local_prepare(app: AppHandle) -> Result<SmoothPrepare, String> {
    if !cfg!(target_os = "windows") {
        return Err("Mode Smooth local : seulement sur Windows pour l’instant".into());
    }
    {
        let job = SMOOTH_PREP.lock().map_err(|_| "Mutex smooth empoisonné")?;
        if job.info.running {
            return Ok(job.info.clone());
        }
    }
    let status = smooth_status_of(&app, false);
    if !status.trt_ready {
        return Err(if !status.nvidia {
            "Pas de carte Nvidia : le mode local reste en MVTools (processeur)".into()
        } else {
            format!("Pack Smooth incomplet : {}", status.missing.join(", "))
        });
    }
    let pack = smooth_pack_at(PathBuf::from(&status.pack_dir));
    let python = pack.python().ok_or("python.exe absent du pack")?;
    let data = smooth_data_dir(&app);
    let engines = data.join("engines");
    let script = smooth_write_files(&data, "kaona_prepare.json", &smooth_settings(&pack, &data, "rife", "709"))?;
    let tmp = data.join("tmp");
    let logs = data.join("logs");
    let _ = std::fs::create_dir_all(&tmp);
    let _ = std::fs::create_dir_all(&logs);
    let log = std::fs::File::create(logs.join("prepare.log")).map_err(|e| format!("journal : {e}"))?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = std::process::Command::new(&python);
    cmd.arg("-B")
        .arg(&script)
        .arg("--prepare")
        .arg(data.join("kaona_prepare.json"))
        .current_dir(&data)
        // trtexec's logs and temporary files in the app's folder, for this process only.
        .env("TEMP", &tmp)
        .env("TMP", &tmp)
        .env("TRTEXEC_LOG_FILE", logs.join("trtexec.log"))
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(std::process::Stdio::null())
        .stdout(log)
        .stderr(log_err);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let started_wall = std::time::SystemTime::now();
    let mut child = cmd.spawn().map_err(|e| format!("python.exe du pack : {e}"))?;
    let expected = if status.engine_seconds > 0.0 { status.engine_seconds.max(30.0) } else { SMOOTH_EXPECTED_BUILD_SEC };
    let pid = child.id();
    smooth_prep_update(&app, |j| {
        j.pid = Some(pid);
        j.cancel = false;
        j.info = SmoothPrepare { running: true, expected_sec: expected, ..Default::default() };
    });
    let first = SMOOTH_PREP.lock().map(|j| j.info.clone()).unwrap_or_default();
    std::thread::spawn(move || {
        let t0 = std::time::Instant::now();
        let code = loop {
            match child.try_wait() {
                Ok(Some(st)) => break st.code(),
                Ok(None) => {}
                Err(_) => break None,
            }
            let el = t0.elapsed().as_secs_f64();
            smooth_prep_update(&app, |j| {
                j.info.elapsed_sec = (el * 10.0).round() / 10.0;
                // An estimate: trtexec says nothing on the way. Never 100 % before the end.
                j.info.percent = ((el / expected) * 100.0).min(95.0).round();
            });
            std::thread::sleep(std::time::Duration::from_millis(500));
        };
        let el = t0.elapsed().as_secs_f64();
        let cancelled = SMOOTH_PREP.lock().map(|j| j.cancel).unwrap_or(false);
        let ready = smooth_engine(&engines).is_some();
        if cancelled {
            // What the build left behind (a half-written engine, its timing cache) goes.
            for e in std::fs::read_dir(&engines).into_iter().flatten().flatten() {
                let newer = e.metadata().and_then(|m| m.modified()).map(|t| t >= started_wall).unwrap_or(false);
                let name = e.file_name().to_string_lossy().into_owned();
                if newer && name.contains(".engine") {
                    let _ = std::fs::remove_file(e.path());
                }
            }
        }
        let error = if cancelled || (code == Some(0) && ready) {
            String::new()
        } else {
            let text = std::fs::read_to_string(logs.join("prepare.log")).unwrap_or_default();
            text.lines()
                .rev()
                .find(|l| l.contains("kaona-prepare: error") || l.contains("Error") || l.contains("error"))
                .map(|l| l.trim().chars().take(240).collect::<String>())
                .unwrap_or_else(|| format!("la préparation s’est arrêtée (code {:?})", code))
        };
        smooth_prep_update(&app, |j| {
            j.pid = None;
            j.info.running = false;
            j.info.cancelled = cancelled;
            j.info.done = !cancelled && code == Some(0) && ready;
            j.info.elapsed_sec = (el * 10.0).round() / 10.0;
            j.info.percent = if j.info.done { 100.0 } else { j.info.percent };
            j.info.error = error;
        });
    });
    Ok(first)
}

/// For prepare60.rs (« Préparer en 60 i/s »): where the pack and the engine are, and whether RIFE can run.
pub(crate) struct SmoothPaths {
    pub pack: PathBuf,
    pub runtime: Option<PathBuf>,
    pub engines: PathBuf,
    pub nvidia: bool,
    pub engine_ready: bool,
}

pub(crate) fn smooth_paths(app: &AppHandle) -> SmoothPaths {
    let status = smooth_status_of(app, false);
    let pack = smooth_pack_at(smooth_pack_dir(app));
    SmoothPaths {
        runtime: pack.runtime.clone(),
        pack: pack.root,
        engines: smooth_data_dir(app).join("engines"),
        nvidia: status.nvidia,
        engine_ready: status.engine_ready,
    }
}

#[tauri::command]
pub fn smooth_local_cancel() -> SmoothPrepare {
    smooth_prepare_kill();
    SMOOTH_PREP.lock().map(|j| j.info.clone()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_asks_what_the_interface_uses_and_nothing_else() {
        for ok in [
            &["stop"][..],
            &["seek", "12.5", "absolute"],
            &["seek", "-10", "relative"],
            &["seek", "754.32", "absolute+exact"],
            &["cycle", "pause"],
            &["sub-add", "https://films.example/sub.srt?ApiKey=x", "select"],
            &["loadfile", "D:\\Films\\a, b.mkv", "replace"],
            &["loadfile", "https://films.example/a.mkv", "replace", "-1", "start=12.00,vid=no,sid=no,alang=fr,audio-pitch-correction=no"],
            &["loadfile", "https://films.example/a.mkv", "replace", "start=0.00,vid=no,sid=no,aid=auto,audio-pitch-correction=no"],
        ] {
            assert!(page_may_ask(ok, &|_| true), "{ok:?}");
        }
        for no in [
            &[][..],
            &["run", "calc.exe"],
            &["subprocess"],
            &["load-script", "x.lua"],
            &["screenshot-to-file", "x.png"],
            &["set", "log-file", "x"],
            &["quit"],
            &["seek", "nan"],
            &["seek", "10", "keyframes"],
            &["cycle", "fullscreen"],
            &["cycle-values", "log-file", "a"],
            &["sub-add", "x.srt", "select", "titre", "fr"],
            &["loadfile", "a.mkv", "append"],
            &["loadfile", "a.mkv", "replace", "-1", "start=1,log-file=x"],
            &["loadfile", "a.mkv", "replace", "-1", "start=\"1,script=x.lua\""],
            &["loadfile", "a.mkv", "replace", "script=x.lua"],
        ] {
            assert!(!page_may_ask(no, &|_| true), "{no:?}");
        }
        for name in ["log-file", "input-ipc-server", "scripts", "script-opts", "stream-record", "screenshot-directory", "vf", "options/log-file"] {
            assert!(!PAGE_PROPERTIES.contains(&name), "{name}");
        }
    }

    #[test]
    fn a_film_or_a_subtitle_is_one_the_app_has_proposed() {
        let folder = if cfg!(windows) { "C:\\Films" } else { "/films" };
        let in_folder = |path: &Path| path.starts_with(folder);
        let film = |name: &str| format!("{folder}{}{name}", std::path::MAIN_SEPARATOR);
        for ok in [film("a, b [2026].mkv"), film("a.srt"), format!("appending://{}", film("a.mkv").replace('\\', "/")), "https://films.example/a.mkv?ApiKey=x".into(), "HTTP://192.0.2.4:8096/a".into()] {
            assert!(page_may_open(&ok, &in_folder), "{ok}");
            assert!(page_may_ask(&["loadfile", &ok, "replace"], &|f| page_may_open(f, &in_folder)), "{ok}");
            assert!(page_may_ask(&["sub-add", &ok, "select"], &|f| page_may_open(f, &in_folder)), "{ok}");
        }
        let elsewhere = if cfg!(windows) { "D:\\a.mkv" } else { "/ailleurs/a.mkv" };
        for no in ["", "a.mkv", "edl://a.mkv", "lavf://file:a", "memory://x", "file:///films/a.mkv", "appending://a.mkv", "httpx://a", elsewhere] {
            assert!(!page_may_open(no, &in_folder), "{no}");
            for command in [&["loadfile", no, "replace"][..], &["loadfile", no, "replace", "-1", "start=1"], &["loadfile", no, "replace", "start=1"], &["sub-add", no, "select"]] {
                assert!(!page_may_ask(command, &|f| page_may_open(f, &in_folder)), "{command:?}");
            }
        }
        for no in [film("../a.mkv"), format!("appending://{}", film("../a.mkv"))] {
            assert!(!page_may_open(&no, &|_| true), "{no}");
        }
        // Ce que l'appli a écrit ou déjà lu, quelle que soit l'écriture du chemin.
        propose([PathBuf::from(elsewhere.replace('\\', "/"))]);
        assert!(proposed_by_name(Path::new(elsewhere), [].iter()));
    }

    #[test]
    fn a_film_of_the_library_is_known_by_its_name_alone() {
        // Aucun de ces fichiers n'existe, et le nom suffit : le disque n'est pas interrogé.
        let pattern = |p: &str| tauri::scope::fs::Pattern::new(p).unwrap();
        let (folders, inside, outside) = if cfg!(windows) {
            (
                [pattern("Z:\\Vidéos\\**"), pattern("\\\\serveur.example\\partage\\**")],
                ["Z:\\Vidéos\\a, b [2026].mkv", "Z:\\Vidéos\\Série\\Saison 1\\é.mkv", "\\\\serveur.example\\partage\\a.mkv"],
                ["D:\\Vidéos\\a.mkv", "Z:\\a.mkv", "\\\\serveur.example\\autre\\a.mkv"],
            )
        } else {
            (
                [pattern("/absent/films/**"), pattern("/absent/partage/**")],
                ["/absent/films/a, b [2026].mkv", "/absent/films/Série/Saison 1/é.mkv", "/absent/partage/a.mkv"],
                ["/absent/autres/a.mkv", "/a.mkv", "/absent/partage2/a.mkv"],
            )
        };
        for path in inside {
            assert!(proposed_by_name(Path::new(path), folders.iter()), "{path}");
        }
        for path in outside {
            assert!(!proposed_by_name(Path::new(path), folders.iter()), "{path}");
        }
    }

    #[test]
    fn the_sound_filters_have_the_shape_of_the_interfaces() {
        let night = "lavfi=[acompressor=threshold=0.05:ratio=6:attack=10:release=250:makeup=3,alimiter=limit=0.9]";
        for (name, value) in [("af", ""), ("af", night), ("demuxer-lavf-o", "live_start_index=0"), ("demuxer-lavf-o", ""), ("volume", "80"), ("audio-device", "auto"), ("audio-device", "wasapi/{0.0.0.00000000}.{a}")] {
            assert!(page_may_set(name, value), "{name}={value}");
        }
        for (name, value) in [
            ("af", "acompressor"),
            ("af", "lavfi=[anull]"),
            ("af", "lavfi=[alimiter=limit=0.9,ametadata=print:file=x]"),
            ("af", "lavfi=[alimiter=limit=x]"),
            ("af", "lavfi=[alimiter=limit=0.9:file=x]"),
            ("af", "lavfi=[alimiter=limit=0.9;anull]"),
            ("af", "lavfi=[alimiter=limit=0.9],lavfi=[anull]"),
            ("demuxer-lavf-o", "live_start_index=0,protocol_whitelist=file"),
            ("log-file", "x"),
            ("audio-device", ""),
            ("audio-device", "wasapi/"),
            ("audio-device", "pcm/x"),
        ] {
            assert!(!page_may_set(name, value), "{name}={value}");
        }
        // Le libmpv livré prend celui de l'interface, et les options de la création.
        let api = MpvApi::load().expect("libmpv-2.dll should load");
        let ctx = unsafe { (api.create)() };
        api.set_option(ctx, "vo", "null").unwrap();
        api.set_option(ctx, "ao", "null").unwrap();
        close_options(&api, ctx);
        assert!(unsafe { (api.initialize)(ctx) } >= 0);
        api.set_property(ctx, "af", night).expect("mode nuit");
        for name in ["ytdl", "load-scripts"] {
            assert_eq!(api.get_property(ctx, name).as_deref(), Some("no"), "{name}");
        }
        unsafe { (api.terminate_destroy)(ctx) };
    }

    /// Chaque réglage permis existe dans le libmpv livré : un nom mal écrit ne changerait rien, sans le dire.
    #[test]
    fn every_permitted_property_is_mpvs() {
        let api = MpvApi::load().expect("libmpv-2.dll should load");
        let ctx = unsafe { (api.create)() };
        api.set_option(ctx, "vo", "null").unwrap();
        api.set_option(ctx, "ao", "null").unwrap();
        assert!(unsafe { (api.initialize)(ctx) } >= 0);
        let known = api.get_property(ctx, "property-list").unwrap_or_default();
        let known: Vec<&str> = known.split(',').collect();
        for name in PAGE_PROPERTIES.iter().chain(PAGE_READS) {
            assert!(known.contains(name), "{name}");
        }
        unsafe { (api.terminate_destroy)(ctx) };
    }

    #[test]
    fn test_libmpv_loads_and_creates_context() {
        let status = mpv_status();
        println!("mpv_status = {}", status);
        assert_eq!(status["available"], serde_json::json!(true));

        let api = MpvApi::load().expect("libmpv-2.dll should load");
        let ctx = unsafe { (api.create)() };
        assert!(!ctx.is_null(), "mpv_create should return a valid context");
        api.set_option(ctx, "vo", "gpu-next").expect("vo=gpu-next option should be accepted");
        unsafe { (api.terminate_destroy)(ctx) };
    }

    #[test]
    fn test_audio_spdif_and_hdr_filter_are_accepted_by_libmpv() {
        assert_eq!(spdif_codecs("ac3, eac3,mp3,dts-hd"), "ac3,eac3,dts-hd");
        assert_eq!(spdif_codecs(""), "");
        assert_eq!(hdr_metadata_filter(true, true), "");
        assert_eq!(hdr_metadata_filter(false, true), "format=dolbyvision=no");
        assert_eq!(hdr_metadata_filter(true, false), "format=hdr10plus=no");

        // The bundled libmpv knows the format filter's metadata options, and refuses a typo.
        let api = MpvApi::load().expect("libmpv-2.dll should load");
        let ctx = unsafe { (api.create)() };
        assert!(!ctx.is_null(), "mpv_create should return a valid context");
        api.set_option(ctx, "vf", &hdr_metadata_filter(false, false)).expect("vf=format=dolbyvision=no:hdr10plus=no");
        assert!(api.set_option(ctx, "vf", "format=dolbyvizion=no").is_err(), "an unknown filter option is refused");
        api.set_option(ctx, "vf", "").expect("an empty vf clears it");
        api.set_option(ctx, "audio-spdif", "ac3,eac3,dts,dts-hd,truehd").expect("audio-spdif with every format");
        api.set_option(ctx, "audio-spdif", "").expect("audio-spdif empty: all decoded");
        unsafe { (api.terminate_destroy)(ctx) };
    }

    /// The films whose frames may be kept ahead: those whose pictures carry nothing of their own, and that mpv tells.
    #[test]
    fn test_smooth_lead_by_film() {
        let film = |codec: &str, matrix: &str, more: &[(&str, &str)]| {
            let mut known: Vec<(String, String)> = more.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            for (k, v) in [("current-tracks/video/codec", codec), ("video-params/colormatrix", matrix)] {
                if !v.is_empty() {
                    known.push((k.into(), v.into()));
                }
            }
            smooth_may_keep(&|name| known.iter().find(|(k, _)| k == name).map(|(_, v)| v.clone()))
        };
        assert_eq!(film("h264", "bt.709", &[]), Some(true));
        assert_eq!(film("hevc", "bt.2020-ncl", &[("video-params/max-luma", "1000")]), Some(true), "HDR10: the same data for the whole film");
        assert_eq!(film("hevc", "dolbyvision", &[]), Some(false));
        assert_eq!(film("hevc", "bt.2020-ncl", &[("current-tracks/video/dolby-vision-profile", "8")]), Some(false), "Dolby Vision said by the file alone");
        assert_eq!(film("hevc", "bt.2020-ncl", &[("video-params/max-pq-y", "0.7")]), Some(false));
        assert_eq!(film("hevc", "bt.2020-ncl", &[("video-params/scene-max-r", "242.4")]), Some(false), "HDR10+");
        assert_eq!(film("av1", "bt.709", &[]), Some(false), "film grain, never told by mpv");
        assert_eq!(film("", "bt.709", &[]), Some(false), "a codec not known");
        assert_eq!(film("hevc", "", &[("video-params/w", "3840")]), None, "no picture decoded yet");

        let min = |n: u64| Some(std::time::Duration::from_secs(n * 60));
        assert!(!smooth_gives_back(None, 600, Some(1 << 30)), "playing: the frames kept go one by one");
        assert!(!smooth_gives_back(min(1), 600, Some(8 << 30)));
        assert!(smooth_gives_back(min(5), 600, Some(8 << 30)), "a long pause");
        assert!(smooth_gives_back(min(0), 600, Some(1 << 30)), "the memory runs out");
        assert!(!smooth_gives_back(min(9), 0, Some(1 << 30)), "nothing to give back");
        assert!(!smooth_gives_back(min(1), 600, None), "memory not known");
        #[cfg(target_os = "windows")]
        assert!(free_memory().is_some_and(|b| b > 0));
    }

    #[test]
    fn test_smooth_local_filter_and_pack() {
        assert_eq!(smooth_matrix("bt.2020-ncl"), "2020ncl");
        assert_eq!(smooth_matrix("dolbyvision"), "2020ncl", "Dolby Vision 8.1: its HDR10 base layer");
        assert_eq!(smooth_matrix("bt.709"), "709");
        assert_eq!(smooth_matrix("bt.601"), "170m");
        assert_eq!(smooth_matrix(""), "709");
        let vf = smooth_vf_arg(std::path::Path::new(r"E:\data\smooth\kaona_smooth.vpy"));
        assert_eq!(vf, "@kaona-smooth:vapoursynth=file=[E:/data/smooth/kaona_smooth.vpy]:buffered-frames=8:concurrent-frames=8");
        assert!(SMOOTH_SCRIPT.contains("@KAONA_SMOOTH_SETTINGS@"), "the script's settings path is written by mpv.rs");
        assert!(SMOOTH_SCRIPT.contains(&format!("'{}'", SMOOTH_MANIFEST)), "the same manifest's name");
        assert!(!SMOOTH_SCRIPT.contains("eval_marks"), "no timing marker of the trials");
        assert!(SMOOTH_SCRIPT.contains(&format!("MV_MAX_W = {SMOOTH_MV_MAX_WIDTH}")), "the same 4K limit in the script");
        let fields = SMOOTH_STATE_FIELDS.map(|f| format!("'{f}'")).join(", ");
        assert!(SMOOTH_SCRIPT.contains(&format!("STATE = ({fields})")), "the same state block in the script");
        assert!(SMOOTH_SCRIPT.contains("ENGINES = {'': 0, 'mv': 1, 'rife': 2}"), "the same engine numbers");
        assert_eq!((SMOOTH_STATE_FIELDS[SMOOTH_LEAD_SLOT], SMOOTH_STATE_FIELDS[SMOOTH_ALLOWED_SLOT]), ("lead", "allowed"));
        let lead = smooth_lead_of(&[3, 2, 60000, 1001, 308, 690, 690, 6_220_800, 976, 0, 1]);
        assert_eq!((lead.engine.as_str(), lead.generation, lead.lead, lead.limit), ("rife", 3, 690, 690));
        assert!((lead.fps - 59.94006).abs() < 1e-4);
        assert_eq!(smooth_lead_of(&[1, 0, 24, 1, 9, 0, 0, 0, 0, 0, 0]).engine, "", "the picture as it is");
        assert_eq!(smooth_lead_of(&[0; 11]).fps, 0.0);
        assert_eq!(smooth_lead(), None, "the filter is off");
        assert!(SMOOTH_SCRIPT.contains("LEAD_FREE_FLOOR = 2 << 30") && SMOOTH_FREE_FLOOR == 2 << 30, "the same floor in the script");

        // The engine: RIFE when built; nothing while it is being built; never MVTools on a 4K source.
        assert_eq!(smooth_choose_engine("auto", "rife", 3840, false), Ok("rife"));
        assert_eq!(smooth_choose_engine("auto", "rife", 3840, true), Ok("rife"), "an engine already there keeps working");
        assert_eq!(smooth_choose_engine("auto", "mv", 1920, false), Ok("mv"));
        assert_eq!(smooth_choose_engine("mv", "rife", 1920, false), Ok("mv"));
        assert!(smooth_choose_engine("auto", "mv", 1920, true).unwrap_err().contains("se prépare"));
        assert!(smooth_choose_engine("auto", "mv", 3840, false).unwrap_err().contains("4K"));
        assert!(smooth_choose_engine("mv", "rife", 3840, false).is_err(), "MVTools asked for on 4K: refused");
        assert_eq!(smooth_choose_engine("auto", "mv", 0, false), Ok("mv"), "width unknown: as before");

        // A pack folder: runtime-r79 is taken before a newer runtime (vs-mlrt needs VapourSynth's API 3).
        let root = std::env::temp_dir().join(format!("kaona-smooth-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for (dir, rel) in [("runtime", 82), ("runtime-r79", 79)] {
            let site = root.join(dir).join("Lib").join("site-packages");
            std::fs::create_dir_all(site.join("vapoursynth").join("plugins")).unwrap();
            std::fs::create_dir_all(site.join(format!("vapoursynth-{rel}.dist-info"))).unwrap();
            std::fs::write(site.join("vapoursynth").join("vsscript.dll"), b"x").unwrap();
            std::fs::write(root.join(dir).join("python.exe"), b"x").unwrap();
        }
        let pack = smooth_pack_at(root.clone());
        assert_eq!(pack.vapoursynth, 79);
        assert!(pack.runtime.as_ref().unwrap().ends_with("runtime-r79"));
        assert!(!pack.light_ready(), "no MVTools yet");
        std::fs::write(root.join("runtime-r79/Lib/site-packages/vapoursynth/plugins/mvtools.dll"), b"x").unwrap();
        assert!(pack.light_ready());
        assert!(smooth_engine(&root.join("engines")).is_none(), "no manifest: no engine");
        std::fs::create_dir_all(root.join("engines")).unwrap();
        std::fs::write(root.join("engines").join("abc.engine"), vec![0u8; 2048]).unwrap();
        std::fs::write(root.join("engines").join(SMOOTH_MANIFEST), format!(r#"{{"key":"{SMOOTH_ENGINE_KEY}","engine":"abc.engine","seconds":88.5}}"#)).unwrap();
        assert_eq!(smooth_engine(&root.join("engines")), Some(("abc.engine".to_string(), 88.5)));
        std::fs::write(root.join("engines").join(SMOOTH_MANIFEST), r#"{"key":"v4_26_other","engine":"abc.engine"}"#).unwrap();
        assert!(smooth_engine(&root.join("engines")).is_none(), "another model's engine is not ours");
        let _ = std::fs::remove_dir_all(&root);

        // The bundled libmpv parses the labelled vapoursynth filter (it loads only when a film plays).
        let api = MpvApi::load().expect("libmpv-2.dll should load");
        let ctx = unsafe { (api.create)() };
        api.set_option(ctx, "vf", &vf).expect("vf=@kaona-smooth:vapoursynth=…");
        api.set_option(ctx, "hr-seek", "no").expect("hr-seek=no");
        unsafe { (api.terminate_destroy)(ctx) };
    }
}

