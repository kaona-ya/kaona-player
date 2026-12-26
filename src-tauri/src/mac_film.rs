//! Kaona Player on the Mac: mpv's picture under the page, timed on the screen's refreshes.
//!
//! Kaona Video's mac_render.rs (vendored until 15 Nov.) draws each frame on the main thread, when mpv
//! asks for it, through `run_on_main_thread`, and the swap it then reports is all mpv knows of the
//! screen: the swaps leave at uneven moments, the main thread being the page's and AppKit's too. On a
//! 24 fps film on Lucas's MacBook Pro (120 Hz), mpv dropped one frame every two seconds; told the
//! screen's rate, it took those uneven swaps for a 114 Hz screen and played the film 5 % too slowly
//! (measured on 15 Nov., docs/KAONA-PLAYER-MAC.md). Drawing at each refresh from the display link did
//! not do: a draw and its swap take up to 8 ms, and the refreshes they overran were lost to mpv.
//!
//! So the two are apart:
//! - a display link (CVDisplayLink, a thread of CoreVideo's woken at each refresh of the screen) only
//!   tells mpv that the screen refreshed (`mpv_render_context_report_swap`), and mpv is told the
//!   screen's refresh rate: in display-sync mode (`video-sync=display-resample`, as Kaona Video asks)
//!   mpv times the film on those refreshes, regular whatever the drawing costs;
//! - a thread of ours (`kaona-film`) draws each frame as soon as mpv has it, in the OpenGL view under
//!   the page (an NSOpenGLView, as before, drawn from another thread under CGL's lock as in Apple's
//!   GLEssentials sample), with a swap that does not wait for the screen (Core Animation shows the
//!   surface at its next refresh). A frame mpv only repeats for the next refresh is drawn (mpv waits
//!   for that) but not swapped again: four swaps in five fewer on a 24 fps film at 120 Hz. Not with
//!   mpv's interpolation (Kaona Video's « cadence cinéma »: `interpolation=yes`, `tscale=oversample`),
//!   where a repeat may blend two frames (a 25 fps film at 120 Hz): a client handle of ours follows
//!   that property, read without waiting at each draw.
//!
//! The main thread builds all this, follows the window (size, screen) and draws once after a resize,
//! since mpv asks for nothing while a film is paused. Locks: the context is only used under `FILM`'s
//! lock (and CGL's, against AppKit); the display link is started and stopped on the main thread under
//! `LINK`'s, never while `FILM` or `SWAP` is held (stopping waits for a refresh in progress); its own
//! thread only takes `SWAP`, for the instant of the report. With nothing from mpv for `IDLE_TICKS`
//! refreshes (a paused film, no film: mpv lives until the app quits) the display link stops; mpv's
//! next frame starts it again.
//!
//! Same entry points as Kaona Video's file (mpv.rs calls them as `crate::video::mac_render`): `attach`
//! once mpv is initialized with `vo=libmpv`, `detach` before `mpv_terminate_destroy`; and, from the
//! window's events (lib.rs through video.rs), `redraw` after a resize, `moved` when it may have changed
//! screen.

use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::thread::JoinHandle;

use libloading::Library;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2::{class, msg_send, MainThreadMarker};
use objc2_foundation::NSRect;
use tauri::{AppHandle, Manager};

// ---------------------------------------------------------------- mpv's render API (render.h, render_gl.h)

const PARAM_INVALID: c_int = 0;
const PARAM_API_TYPE: c_int = 1;
const PARAM_OPENGL_INIT_PARAMS: c_int = 2;
const PARAM_OPENGL_FBO: c_int = 3;
const PARAM_FLIP_Y: c_int = 4;
const PARAM_NEXT_FRAME_INFO: c_int = 11;
const UPDATE_FRAME: u64 = 1;
const FRAME_INFO_REDRAW: u64 = 2;
const FRAME_INFO_REPEAT: u64 = 4;
const EVENT_NONE: c_int = 0;
const EVENT_PROPERTY_CHANGE: c_int = 22;
const FORMAT_FLAG: c_int = 3;

#[repr(C)]
#[derive(Clone, Copy)]
struct RenderParam {
    kind: c_int,
    data: *mut c_void,
}

#[repr(C)]
struct GlInitParams {
    get_proc_address: unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void,
    get_proc_address_ctx: *mut c_void,
}

#[repr(C)]
struct GlFbo {
    fbo: c_int,
    w: c_int,
    h: c_int,
    internal_format: c_int,
}

/// mpv_render_frame_info
#[repr(C)]
struct FrameInfo {
    flags: u64,
    target_time: i64,
}

/// mpv_event, mpv_event_property (client.h)
#[repr(C)]
struct Event {
    event_id: c_int,
    error: c_int,
    reply_userdata: u64,
    data: *mut c_void,
}

#[repr(C)]
struct EventProperty {
    name: *const c_char,
    format: c_int,
    data: *mut c_void,
}

type FnCreate = unsafe extern "C" fn(*mut *mut c_void, *mut c_void, *mut RenderParam) -> c_int;
type FnSetUpdateCallback = unsafe extern "C" fn(*mut c_void, Option<unsafe extern "C" fn(*mut c_void)>, *mut c_void);
type FnUpdate = unsafe extern "C" fn(*mut c_void) -> u64;
type FnRender = unsafe extern "C" fn(*mut c_void, *mut RenderParam) -> c_int;
type FnGetInfo = unsafe extern "C" fn(*mut c_void, RenderParam) -> c_int;
type FnReportSwap = unsafe extern "C" fn(*mut c_void);
type FnFree = unsafe extern "C" fn(*mut c_void);
type FnSetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type FnCreateClient = unsafe extern "C" fn(*mut c_void, *const c_char) -> *mut c_void;
type FnRequestEvent = unsafe extern "C" fn(*mut c_void, c_int, c_int) -> c_int;
type FnObserve = unsafe extern "C" fn(*mut c_void, u64, *const c_char, c_int) -> c_int;
type FnWaitEvent = unsafe extern "C" fn(*mut c_void, f64) -> *mut Event;
type FnDestroy = unsafe extern "C" fn(*mut c_void);

// ---------------------------------------------------------------- CoreVideo's display link, CGL, QoS

type DisplayLink = *mut c_void;
type CvReturn = i32;
type OutputCallback = unsafe extern "C" fn(DisplayLink, *const c_void, *const c_void, u64, *mut u64, *mut c_void) -> CvReturn;

#[repr(C)]
#[derive(Clone, Copy)]
struct CvTime {
    time_value: i64,
    time_scale: i32,
    flags: i32,
}
const CV_TIME_IS_INDEFINITE: i32 = 1;

#[link(name = "CoreVideo", kind = "framework")]
extern "C" {
    fn CVDisplayLinkCreateWithActiveCGDisplays(out: *mut DisplayLink) -> CvReturn;
    fn CVDisplayLinkSetOutputCallback(link: DisplayLink, callback: OutputCallback, context: *mut c_void) -> CvReturn;
    fn CVDisplayLinkSetCurrentCGDisplayFromOpenGLContext(link: DisplayLink, cgl_context: *mut c_void, cgl_pixel_format: *mut c_void) -> CvReturn;
    fn CVDisplayLinkGetNominalOutputVideoRefreshPeriod(link: DisplayLink) -> CvTime;
    fn CVDisplayLinkStart(link: DisplayLink) -> CvReturn;
    fn CVDisplayLinkStop(link: DisplayLink) -> CvReturn;
    fn CVDisplayLinkRelease(link: DisplayLink);
}

#[link(name = "OpenGL", kind = "framework")]
extern "C" {
    fn CGLGetCurrentContext() -> *mut c_void;
    fn CGLGetPixelFormat(context: *mut c_void) -> *mut c_void;
    fn CGLLockContext(context: *mut c_void) -> i32;
    fn CGLUnlockContext(context: *mut c_void) -> i32;
}

extern "C" {
    fn pthread_set_qos_class_self_np(qos_class: u32, relative_priority: c_int) -> c_int;
}
const QOS_CLASS_USER_INTERACTIVE: u32 = 0x21;

// ---------------------------------------------------------------- state

/// What a draw uses. Only under FILM's lock.
struct Film {
    _lib: Library,
    update: FnUpdate,
    render: FnRender,
    get_info: Option<FnGetInfo>,
    free: FnFree,
    set_update_callback: FnSetUpdateCallback,
    render_ctx: *mut c_void,
    /// The NSOpenGLView under the page (+1 ours, +1 its superview's).
    view: *mut AnyObject,
    /// Its NSOpenGLContext (the view's).
    gl: *mut AnyObject,
    /// Its CGLContextObj, for CGL's lock.
    cgl: *mut c_void,
    /// The view's size in pixels, read on the main thread (attach, redraw).
    size: (c_int, c_int),
    /// Our client handle on mpv, which follows `interpolation`.
    observer: Option<Observer>,
}

/// A client handle of ours on the same mpv: its events are only `interpolation`'s changes, read
/// without waiting (mpv_wait_event, timeout 0) by whoever draws, under FILM's lock.
struct Observer {
    client: *mut c_void,
    wait_event: FnWaitEvent,
    destroy: FnDestroy,
}

/// The display link and what follows the window's screen. Main thread, under LINK's lock.
struct Link {
    link: DisplayLink,
    cgl: *mut c_void,
    cgl_pf: *mut c_void,
    running: bool,
    mpv: *mut c_void,
    set_property: Option<FnSetPropertyString>,
    /// The refresh rate mpv was told.
    fps: f64,
}

/// What a refresh tells mpv with: emptied before the render context is freed.
struct Swap {
    ctx: *mut c_void,
    report: Option<FnReportSwap>,
}

// SAFETY: the pointers are only used under their mutex (and CGL's lock), AppKit's on the main thread.
unsafe impl Send for Film {}
unsafe impl Send for Link {}
unsafe impl Send for Swap {}

static FILM: Mutex<Option<Film>> = Mutex::new(None);
static LINK: Mutex<Option<Link>> = Mutex::new(None);
static SWAP: Mutex<Swap> = Mutex::new(Swap { ctx: std::ptr::null_mut(), report: None });
static APP: OnceLock<AppHandle> = OnceLock::new();
static OPENGL: OnceLock<Option<Library>> = OnceLock::new();
/// The drawing thread, woken by mpv's update callback (WOKEN), ended by QUIT (detach).
static RENDERER: Mutex<Option<JoinHandle<()>>> = Mutex::new(None);
static WOKEN: Mutex<bool> = Mutex::new(false);
static WAKE: Condvar = Condvar::new();
static QUIT: AtomicBool = AtomicBool::new(false);
/// mpv's update callbacks, counted; the count the display link saw last.
static UPDATES: AtomicU64 = AtomicU64::new(0);
static SEEN: AtomicU64 = AtomicU64::new(0);
/// The display link runs, or has been asked to start: mpv's callback asks only when it does not.
static RUNNING: AtomicBool = AtomicBool::new(false);
static START_ASKED: AtomicBool = AtomicBool::new(false);
/// Refreshes in a row with nothing from mpv.
static IDLE: AtomicU32 = AtomicU32::new(0);
/// 1.5 s at 120 Hz, 3 s at 60 Hz.
const IDLE_TICKS: u32 = 180;
/// The swap interval of the film's context (NSOpenGLContextParameterSwapInterval): 0, a swap does not
/// wait for the screen (measured on 15 Nov.: at 1 it blocked up to 20 ms).
static SWAP_INTERVAL: AtomicI32 = AtomicI32::new(0);
/// The screen's refresh rate in mHz, as mpv was told; 0 until a film has been shown (refresh_hz).
static SCREEN_MHZ: AtomicU32 = AtomicU32::new(0);
/// mpv interpolates (or may: until it says, every draw is swapped).
static INTERPOLATION: AtomicBool = AtomicBool::new(true);

/// What the test build reads (essai.rs, `film`): refreshes, draws and swaps since the last read.
#[cfg(debug_assertions)]
mod stats {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::OnceLock;
    use std::time::Instant;

    const ZERO: AtomicU64 = AtomicU64::new(0);
    static BASE: OnceLock<Instant> = OnceLock::new();
    static TICKS: AtomicU64 = AtomicU64::new(0);
    static DRAWS: AtomicU64 = AtomicU64::new(0);
    static REPEATS: AtomicU64 = AtomicU64::new(0);
    static LAST_TICK: AtomicU64 = AtomicU64::new(0);
    static LAST_DRAW: AtomicU64 = AtomicU64::new(0);
    /// Between refreshes, then between draws: under 7 ms, 10, 15, 20, more.
    static TICK_GAPS: [AtomicU64; 5] = [ZERO; 5];
    static DRAW_GAPS: [AtomicU64; 5] = [ZERO; 5];
    /// mpv's render, then flushBuffer: under 1 ms, 4, 8, more.
    static RENDER: [AtomicU64; 4] = [ZERO; 4];
    static FLUSH: [AtomicU64; 4] = [ZERO; 4];
    static RENDER_MAX: AtomicU64 = AtomicU64::new(0);
    static FLUSH_MAX: AtomicU64 = AtomicU64::new(0);

    pub fn now() -> u64 {
        BASE.get_or_init(Instant::now).elapsed().as_micros() as u64
    }

    fn gap(us: u64) -> usize {
        match us {
            0..=6_999 => 0,
            7_000..=9_999 => 1,
            10_000..=14_999 => 2,
            15_000..=19_999 => 3,
            _ => 4,
        }
    }

    fn time(us: u64) -> usize {
        match us {
            0..=999 => 0,
            1_000..=3_999 => 1,
            4_000..=7_999 => 2,
            _ => 3,
        }
    }

    pub fn tick() {
        let t = now();
        TICKS.fetch_add(1, Ordering::Relaxed);
        let last = LAST_TICK.swap(t, Ordering::Relaxed);
        if last != 0 {
            TICK_GAPS[gap(t.saturating_sub(last))].fetch_add(1, Ordering::Relaxed);
        }
    }

    /// A draw: mpv's render time, and the swap's (None: a repeat, not swapped).
    pub fn drawn(render_us: u64, flush_us: Option<u64>) {
        let t = now();
        DRAWS.fetch_add(1, Ordering::Relaxed);
        let last = LAST_DRAW.swap(t, Ordering::Relaxed);
        if last != 0 {
            DRAW_GAPS[gap(t.saturating_sub(last))].fetch_add(1, Ordering::Relaxed);
        }
        RENDER[time(render_us)].fetch_add(1, Ordering::Relaxed);
        RENDER_MAX.fetch_max(render_us, Ordering::Relaxed);
        match flush_us {
            Some(us) => {
                FLUSH[time(us)].fetch_add(1, Ordering::Relaxed);
                FLUSH_MAX.fetch_max(us, Ordering::Relaxed);
            }
            None => {
                REPEATS.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    fn take(a: &[AtomicU64]) -> Vec<u64> {
        a.iter().map(|x| x.swap(0, Ordering::Relaxed)).collect()
    }

    pub fn read() -> String {
        format!(
            "{{\"ticks\":{},\"tickGaps\":{:?},\"draws\":{},\"drawGaps\":{:?},\"repeats\":{},\"render\":{:?},\"renderMaxUs\":{},\"flush\":{:?},\"flushMaxUs\":{}}}",
            TICKS.swap(0, Ordering::Relaxed),
            take(&TICK_GAPS),
            DRAWS.swap(0, Ordering::Relaxed),
            take(&DRAW_GAPS),
            REPEATS.swap(0, Ordering::Relaxed),
            take(&RENDER),
            RENDER_MAX.swap(0, Ordering::Relaxed),
            take(&FLUSH),
            FLUSH_MAX.swap(0, Ordering::Relaxed)
        )
    }
}

/// The test build (essai.rs): what the display link and the drawing did since the last read, as JSON.
#[cfg(debug_assertions)]
pub fn stats() -> String {
    let link = LINK.lock().ok().and_then(|g| g.as_ref().map(|l| (l.running, l.fps)));
    let (running, fps) = link.unwrap_or((false, 0.0));
    format!(
        "{{\"attached\":{},\"running\":{running},\"fps\":{fps},\"swapInterval\":{},\"interpolation\":{},\"counts\":{}}}",
        link.is_some(),
        SWAP_INTERVAL.load(Ordering::SeqCst),
        INTERPOLATION.load(Ordering::SeqCst),
        stats::read()
    )
}

/// The test build: another swap interval (1: a swap waits for the refresh; 0: it does not).
#[cfg(debug_assertions)]
pub fn set_swap_interval(value: i32) {
    SWAP_INTERVAL.store(value, Ordering::SeqCst);
    let Ok(guard) = FILM.lock() else { return };
    let Some(f) = guard.as_ref() else { return };
    // SAFETY: the context under FILM's lock and CGL's.
    unsafe {
        CGLLockContext(f.cgl);
        let _: () = msg_send![f.gl, setValues: &value as *const i32, forParameter: 222isize];
        CGLUnlockContext(f.cgl);
    }
}

unsafe extern "C" fn get_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    let Some(Some(gl)) = OPENGL.get() else { return std::ptr::null_mut() };
    let name = CStr::from_ptr(name).to_bytes_with_nul();
    match gl.get::<*mut c_void>(name) {
        Ok(sym) => *sym,
        Err(_) => std::ptr::null_mut(),
    }
}

fn on_main(f: fn()) {
    if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(f);
    }
}

/// mpv's update callback, on one of its threads: no mpv call here, nothing that waits for long.
unsafe extern "C" fn on_update(_ctx: *mut c_void) {
    UPDATES.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut woken) = WOKEN.lock() {
        *woken = true;
    }
    WAKE.notify_one();
    if !RUNNING.load(Ordering::SeqCst) && !START_ASKED.swap(true, Ordering::SeqCst) {
        on_main(start_link);
    }
}

/// At each refresh of the screen, on the display link's thread: mpv is told, nothing else.
unsafe extern "C" fn on_refresh(_link: DisplayLink, _now: *const c_void, _out: *const c_void, _flags_in: u64, _flags_out: *mut u64, _ctx: *mut c_void) -> CvReturn {
    #[cfg(debug_assertions)]
    stats::tick();
    if let Ok(swap) = SWAP.lock() {
        if let (Some(report), false) = (swap.report, swap.ctx.is_null()) {
            report(swap.ctx);
        }
    }
    let updates = UPDATES.load(Ordering::SeqCst);
    if SEEN.swap(updates, Ordering::SeqCst) != updates {
        IDLE.store(0, Ordering::SeqCst);
    } else if IDLE.fetch_add(1, Ordering::SeqCst) + 1 == IDLE_TICKS {
        on_main(stop_if_idle);
    }
    0
}

/// The drawing thread: each time mpv has something, it is drawn.
fn render_loop() {
    // SAFETY: a plain call on this thread.
    unsafe { pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0) };
    loop {
        {
            let Ok(mut woken) = WOKEN.lock() else { return };
            while !*woken && !QUIT.load(Ordering::SeqCst) {
                woken = match WAKE.wait(woken) {
                    Ok(guard) => guard,
                    Err(_) => return,
                };
            }
            if QUIT.load(Ordering::SeqCst) {
                return;
            }
            *woken = false;
        }
        objc2::rc::autoreleasepool(|_| {
            if let Ok(mut guard) = FILM.lock() {
                if let Some(film) = guard.as_mut() {
                    // SAFETY: the context under FILM's lock (and CGL's, in draw).
                    unsafe { draw(film, false) };
                }
            }
        });
    }
}

/// `interpolation`'s changes since the last draw (mpv sends its value when the property is observed).
unsafe fn follow_interpolation(o: &Observer) {
    for _ in 0..64 {
        let event = (o.wait_event)(o.client, 0.0);
        if event.is_null() || (*event).event_id == EVENT_NONE {
            return;
        }
        if (*event).event_id == EVENT_PROPERTY_CHANGE && !(*event).data.is_null() {
            let property = (*event).data as *const EventProperty;
            if (*property).format == FORMAT_FLAG && !(*property).data.is_null() {
                INTERPOLATION.store(*((*property).data as *const c_int) != 0, Ordering::SeqCst);
            }
        }
    }
}

/// Draws what mpv has, or (`again`) the current frame once more. Under FILM's lock; CGL's here.
unsafe fn draw(f: &mut Film, again: bool) {
    if let Some(observer) = &f.observer {
        follow_interpolation(observer);
    }
    if f.size.0 <= 0 || f.size.1 <= 0 {
        return;
    }
    CGLLockContext(f.cgl);
    let _: () = msg_send![f.gl, makeCurrentContext];
    if (f.update)(f.render_ctx) & UPDATE_FRAME != 0 || again {
        // The frame mpv repeats for the next refresh (display sync) is the one on screen already,
        // unless mpv interpolates.
        let repeat = !again
            && !INTERPOLATION.load(Ordering::SeqCst)
            && f.get_info.is_some_and(|get| {
                let mut info = FrameInfo { flags: 0, target_time: 0 };
                let param = RenderParam { kind: PARAM_NEXT_FRAME_INFO, data: &mut info as *mut FrameInfo as *mut c_void };
                get(f.render_ctx, param) >= 0 && info.flags & FRAME_INFO_REPEAT != 0 && info.flags & FRAME_INFO_REDRAW == 0
            });
        let mut fbo = GlFbo { fbo: 0, w: f.size.0, h: f.size.1, internal_format: 0 };
        let mut flip: c_int = 1;
        // mpv's default for the rest: in display-sync mode the frame is drawn at once; otherwise the
        // call waits for the frame's time.
        let mut params = [
            RenderParam { kind: PARAM_OPENGL_FBO, data: &mut fbo as *mut GlFbo as *mut c_void },
            RenderParam { kind: PARAM_FLIP_Y, data: &mut flip as *mut c_int as *mut c_void },
            RenderParam { kind: PARAM_INVALID, data: std::ptr::null_mut() },
        ];
        #[cfg(debug_assertions)]
        let started = stats::now();
        (f.render)(f.render_ctx, params.as_mut_ptr());
        #[cfg(debug_assertions)]
        let rendered = stats::now();
        if !repeat {
            let _: () = msg_send![f.gl, flushBuffer];
        }
        #[cfg(debug_assertions)]
        stats::drawn(rendered.saturating_sub(started), (!repeat).then(|| stats::now().saturating_sub(rendered)));
    }
    let _: () = msg_send![class!(NSOpenGLContext), clearCurrentContext];
    CGLUnlockContext(f.cgl);
}

/// Main thread: the display link starts (mpv has a frame).
fn start_link() {
    START_ASKED.store(false, Ordering::SeqCst);
    let Ok(mut guard) = LINK.lock() else { return };
    let Some(l) = guard.as_mut() else { return };
    if !l.running {
        IDLE.store(0, Ordering::SeqCst);
        l.running = true;
        RUNNING.store(true, Ordering::SeqCst);
        // SAFETY: the link lives until detach takes it, under this lock.
        unsafe { CVDisplayLinkStart(l.link) };
    }
}

/// Main thread: the display link stops, unless mpv sent something meanwhile.
fn stop_if_idle() {
    let Ok(mut guard) = LINK.lock() else { return };
    let Some(l) = guard.as_mut() else { return };
    if !l.running || IDLE.load(Ordering::SeqCst) < IDLE_TICKS {
        return;
    }
    RUNNING.store(false, Ordering::SeqCst);
    // SAFETY: as in start_link; neither FILM nor SWAP is held here, so a refresh in progress can end.
    unsafe { CVDisplayLinkStop(l.link) };
    l.running = false;
    // Something that came while stopping (mpv's callback saw the link running and asked nothing).
    if UPDATES.load(Ordering::SeqCst) != SEEN.load(Ordering::SeqCst) {
        IDLE.store(0, Ordering::SeqCst);
        l.running = true;
        RUNNING.store(true, Ordering::SeqCst);
        unsafe { CVDisplayLinkStart(l.link) };
    }
}

/// The view's size in pixels. Main thread.
unsafe fn pixel_size(view: *mut AnyObject) -> (c_int, c_int) {
    let bounds: NSRect = msg_send![view, bounds];
    let px: NSRect = msg_send![view, convertRectToBacking: bounds];
    (px.size.width as c_int, px.size.height as c_int)
}

/// The refresh rate of the screen showing the film (mpv.rs's display info on the Mac), as mpv was
/// told; 0 until a film has been shown.
pub fn refresh_hz() -> f64 {
    (SCREEN_MHZ.load(Ordering::Relaxed) as f64 / 10.0).round() / 100.0
}

/// The refresh rate of the screen the display link follows, 0 if unknown.
unsafe fn refresh_rate(link: DisplayLink) -> f64 {
    let t = CVDisplayLinkGetNominalOutputVideoRefreshPeriod(link);
    if t.flags & CV_TIME_IS_INDEFINITE != 0 || t.time_value <= 0 || t.time_scale <= 0 {
        return 0.0;
    }
    t.time_scale as f64 / t.time_value as f64
}

/// The window's screen's highest refresh rate, as AppKit gives it (when CoreVideo gives none).
unsafe fn screen_rate(view: *mut AnyObject) -> f64 {
    let window: *mut AnyObject = msg_send![view, window];
    if window.is_null() {
        return 0.0;
    }
    let screen: *mut AnyObject = msg_send![window, screen];
    if screen.is_null() {
        return 0.0;
    }
    let fps: isize = msg_send![screen, maximumFramesPerSecond];
    fps.max(0) as f64
}

/// mpv is told the screen's refresh rate (it cannot read it through the render API). Not under a lock:
/// the call waits for mpv's core.
fn tell_mpv(mpv: *mut c_void, set: Option<FnSetPropertyString>, fps: f64) {
    let (Some(set), true) = (set, fps > 1.0) else { return };
    let Ok(value) = CString::new(format!("{fps:.3}")) else { return };
    // `display-fps-override` since mpv 0.36, `override-display-fps` before.
    for name in [&b"display-fps-override\0"[..], &b"override-display-fps\0"[..]] {
        // SAFETY: mpv's handle lives until mpv_terminate_destroy, after detach.
        if unsafe { set(mpv, name.as_ptr() as *const c_char, value.as_ptr()) } >= 0 {
            break;
        }
    }
}

/// The display link follows the screen the window is on, and mpv its refresh rate. Main thread.
fn follow_screen(view_rate: f64) {
    let told = {
        let Ok(mut guard) = LINK.lock() else { return };
        let Some(l) = guard.as_mut() else { return };
        // SAFETY: main thread; the link and the CGL objects live until detach, under this lock.
        let fps = unsafe {
            CVDisplayLinkSetCurrentCGDisplayFromOpenGLContext(l.link, l.cgl, l.cgl_pf);
            refresh_rate(l.link)
        };
        let fps = if fps > 1.0 { fps } else { view_rate };
        if fps <= 1.0 || (fps - l.fps).abs() < 0.01 {
            return;
        }
        l.fps = fps;
        SCREEN_MHZ.store((fps * 1000.0).round() as u32, Ordering::Relaxed);
        (l.mpv, l.set_property, fps)
    };
    tell_mpv(told.0, told.1, told.2);
}

/// After a resize (the window's `Resized`, lib.rs): the context follows the view and the current
/// frame is drawn again at once (mpv asks for nothing while paused). Main thread.
pub fn redraw() {
    if MainThreadMarker::new().is_none() {
        return;
    }
    let rate = {
        let Ok(mut guard) = FILM.lock() else { return };
        let Some(f) = guard.as_mut() else { return };
        // SAFETY: main thread; the context under FILM's lock and CGL's.
        unsafe {
            objc2::rc::autoreleasepool(|_| {
                CGLLockContext(f.cgl);
                let _: () = msg_send![f.gl, update];
                f.size = pixel_size(f.view);
                CGLUnlockContext(f.cgl);
                draw(f, true);
            });
            screen_rate(f.view)
        }
    };
    follow_screen(rate);
}

/// The window moved, maybe to another screen. Main thread.
pub fn moved() {
    if MainThreadMarker::new().is_none() {
        return;
    }
    let rate = {
        let Ok(guard) = FILM.lock() else { return };
        let Some(f) = guard.as_ref() else { return };
        // SAFETY: main thread; the view lives until detach.
        unsafe { screen_rate(f.view) }
    };
    follow_screen(rate);
}

/// Creates the view under the page, its OpenGL context, mpv's render context on `mpv` (already
/// initialized with `vo=libmpv`), the drawing thread and the display link.
pub fn attach(app: &AppHandle, lib_path: &str, mpv: *mut c_void) -> Result<(), String> {
    let _ = APP.set(app.clone());
    if MainThreadMarker::new().is_some() {
        return attach_main(app, lib_path, mpv);
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let handle = app.clone();
    let path = lib_path.to_string();
    let mpv_addr = mpv as usize;
    app.run_on_main_thread(move || {
        let _ = tx.send(attach_main(&handle, &path, mpv_addr as *mut c_void));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())?
}

/// Takes away what attach_main had built when a later step fails, or at detach. Main thread.
unsafe fn undo(view: *mut AnyObject, pf: *mut AnyObject) {
    if !view.is_null() {
        // The view's context goes with it.
        let _: () = msg_send![view, clearGLContext];
        let _: () = msg_send![view, removeFromSuperview];
        drop(Retained::from_raw(view));
    }
    if !pf.is_null() {
        drop(Retained::from_raw(pf));
    }
}

/// mpv's render context freed, under CGL's lock (its GL objects go with it).
unsafe fn free_render(gl: *mut AnyObject, cgl: *mut c_void, ctx: *mut c_void, set_update_callback: FnSetUpdateCallback, free: FnFree) {
    CGLLockContext(cgl);
    let _: () = msg_send![gl, makeCurrentContext];
    set_update_callback(ctx, None, std::ptr::null_mut());
    free(ctx);
    let _: () = msg_send![class!(NSOpenGLContext), clearCurrentContext];
    CGLUnlockContext(cgl);
}

fn attach_main(app: &AppHandle, lib_path: &str, mpv: *mut c_void) -> Result<(), String> {
    if FILM.lock().map(|g| g.is_some()).unwrap_or(false) {
        return Ok(());
    }
    OPENGL.get_or_init(|| unsafe { Library::new("/System/Library/Frameworks/OpenGL.framework/OpenGL").ok() });

    let window = app.get_window("main").ok_or_else(|| "Fenêtre principale introuvable".to_string())?;
    let ns_window = window.ns_window().map_err(|e| e.to_string())? as *mut AnyObject;

    // SAFETY: main thread; every AppKit object is checked; mpv's functions come from its library.
    unsafe {
        let lib = Library::new(lib_path).map_err(|e| e.to_string())?;
        let create: FnCreate = *lib.get(b"mpv_render_context_create\0").map_err(|e| e.to_string())?;
        let set_update_callback: FnSetUpdateCallback = *lib.get(b"mpv_render_context_set_update_callback\0").map_err(|e| e.to_string())?;
        let update: FnUpdate = *lib.get(b"mpv_render_context_update\0").map_err(|e| e.to_string())?;
        let render: FnRender = *lib.get(b"mpv_render_context_render\0").map_err(|e| e.to_string())?;
        let report_swap: FnReportSwap = *lib.get(b"mpv_render_context_report_swap\0").map_err(|e| e.to_string())?;
        let free: FnFree = *lib.get(b"mpv_render_context_free\0").map_err(|e| e.to_string())?;
        let get_info: Option<FnGetInfo> = lib.get(b"mpv_render_context_get_info\0").ok().map(|s| *s);
        let set_property: Option<FnSetPropertyString> = lib.get(b"mpv_set_property_string\0").ok().map(|s| *s);

        let content: *mut AnyObject = msg_send![ns_window, contentView];
        if content.is_null() {
            return Err("Vue de la fenêtre introuvable".into());
        }
        let bounds: NSRect = msg_send![content, bounds];

        // NSOpenGLPFA: OpenGLProfile 3.2 core, DoubleBuffer, Accelerated, ColorSize 24, AlphaSize 8.
        let attrs: [u32; 10] = [99, 0x3200, 5, 73, 8, 24, 11, 8, 0, 0];
        let pf: *mut AnyObject = msg_send![class!(NSOpenGLPixelFormat), alloc];
        let pf: *mut AnyObject = msg_send![pf, initWithAttributes: attrs.as_ptr()];
        if pf.is_null() {
            return Err("Format OpenGL refusé".into());
        }
        let view: *mut AnyObject = msg_send![class!(NSOpenGLView), alloc];
        let view: *mut AnyObject = msg_send![view, initWithFrame: bounds, pixelFormat: pf];
        if view.is_null() {
            undo(std::ptr::null_mut(), pf);
            return Err("Vue OpenGL refusée".into());
        }
        // The view keeps its pixel format.
        drop(Retained::from_raw(pf));
        let pf: *mut AnyObject = std::ptr::null_mut();
        let _: () = msg_send![view, setWantsBestResolutionOpenGLSurface: Bool::YES];
        // NSViewWidthSizable | NSViewHeightSizable
        let _: () = msg_send![view, setAutoresizingMask: 18usize];
        // NSWindowBelow, under every other subview (the webview).
        let _: () = msg_send![content, addSubview: view, positioned: -1isize, relativeTo: std::ptr::null_mut::<AnyObject>()];
        let gl: *mut AnyObject = msg_send![view, openGLContext];
        if gl.is_null() {
            undo(view, pf);
            return Err("Contexte OpenGL refusé".into());
        }

        let interval = SWAP_INTERVAL.load(Ordering::SeqCst);
        // NSOpenGLContextParameterSwapInterval.
        let _: () = msg_send![gl, setValues: &interval as *const i32, forParameter: 222isize];
        let _: () = msg_send![gl, makeCurrentContext];
        let cgl = CGLGetCurrentContext();
        let cgl_pf = if cgl.is_null() { std::ptr::null_mut() } else { CGLGetPixelFormat(cgl) };

        let mut init = GlInitParams { get_proc_address, get_proc_address_ctx: std::ptr::null_mut() };
        let mut params = [
            RenderParam { kind: PARAM_API_TYPE, data: b"opengl\0".as_ptr() as *mut c_void },
            RenderParam { kind: PARAM_OPENGL_INIT_PARAMS, data: &mut init as *mut GlInitParams as *mut c_void },
            RenderParam { kind: PARAM_INVALID, data: std::ptr::null_mut() },
        ];
        let mut render_ctx: *mut c_void = std::ptr::null_mut();
        let rc = if cgl.is_null() { -1 } else { create(&mut render_ctx, mpv, params.as_mut_ptr()) };
        let _: () = msg_send![class!(NSOpenGLContext), clearCurrentContext];
        if rc < 0 || render_ctx.is_null() {
            undo(view, pf);
            return Err(format!("mpv_render_context_create : erreur {rc}"));
        }

        // Our own client on mpv, for `interpolation` (none: every draw is swapped).
        let observer = (|| {
            let create_client: FnCreateClient = *lib.get(b"mpv_create_client\0").ok()?;
            let observe: FnObserve = *lib.get(b"mpv_observe_property\0").ok()?;
            let wait_event: FnWaitEvent = *lib.get(b"mpv_wait_event\0").ok()?;
            let destroy: FnDestroy = *lib.get(b"mpv_destroy\0").ok()?;
            let request: Option<FnRequestEvent> = lib.get(b"mpv_request_event\0").ok().map(|s| *s);
            let client = create_client(mpv, b"kaona-film\0".as_ptr() as *const c_char);
            if client.is_null() {
                return None;
            }
            // No other event for it (files, seeks…): nothing piles up while a film is paused.
            if let Some(request) = request {
                for id in 2..=25 {
                    if id != EVENT_PROPERTY_CHANGE {
                        request(client, id, 0);
                    }
                }
            }
            if observe(client, 0, b"interpolation\0".as_ptr() as *const c_char, FORMAT_FLAG) < 0 {
                destroy(client);
                return None;
            }
            Some(Observer { client, wait_event, destroy })
        })();
        INTERPOLATION.store(true, Ordering::SeqCst);

        let mut link: DisplayLink = std::ptr::null_mut();
        if CVDisplayLinkCreateWithActiveCGDisplays(&mut link) != 0 || link.is_null() {
            if let Some(o) = &observer {
                (o.destroy)(o.client);
            }
            free_render(gl, cgl, render_ctx, set_update_callback, free);
            undo(view, pf);
            return Err("CVDisplayLink indisponible".into());
        }
        CVDisplayLinkSetOutputCallback(link, on_refresh, std::ptr::null_mut());
        CVDisplayLinkSetCurrentCGDisplayFromOpenGLContext(link, cgl, cgl_pf);
        let fps = match refresh_rate(link) {
            r if r > 1.0 => r,
            _ => screen_rate(view),
        };
        SCREEN_MHZ.store((fps.max(0.0) * 1000.0).round() as u32, Ordering::Relaxed);

        RUNNING.store(false, Ordering::SeqCst);
        START_ASKED.store(false, Ordering::SeqCst);
        IDLE.store(0, Ordering::SeqCst);
        QUIT.store(false, Ordering::SeqCst);
        if let Ok(mut woken) = WOKEN.lock() {
            *woken = false;
        }
        let size = pixel_size(view);
        *FILM.lock().map_err(|_| "verrou du film empoisonné".to_string())? = Some(Film {
            _lib: lib,
            update,
            render,
            get_info,
            free,
            set_update_callback,
            render_ctx,
            view,
            gl,
            cgl,
            size,
            observer,
        });
        *SWAP.lock().map_err(|_| "verrou du film empoisonné".to_string())? = Swap { ctx: render_ctx, report: Some(report_swap) };
        *LINK.lock().map_err(|_| "verrou du film empoisonné".to_string())? = Some(Link {
            link,
            cgl,
            cgl_pf,
            running: false,
            mpv,
            set_property,
            fps,
        });
        match std::thread::Builder::new().name("kaona-film".into()).spawn(render_loop) {
            Ok(handle) => {
                if let Ok(mut r) = RENDERER.lock() {
                    *r = Some(handle);
                }
            }
            Err(e) => {
                detach();
                return Err(format!("fil du film : {e}"));
            }
        }
        // From now on, mpv's frames wake the drawing thread and start the display link (on_update).
        set_update_callback(render_ctx, Some(on_update), std::ptr::null_mut());
        tell_mpv(mpv, set_property, fps);
    }
    Ok(())
}

/// Frees the render context; must run before `mpv_terminate_destroy`. mpv hears of no more refresh,
/// the display link stops (FILM and SWAP not held), the drawing thread ends, the context is freed
/// under its lock, and the view leaves on the main thread.
pub fn detach() {
    if let Ok(mut swap) = SWAP.lock() {
        *swap = Swap { ctx: std::ptr::null_mut(), report: None };
    }
    let link = LINK.lock().ok().and_then(|mut g| g.take());
    if let Some(l) = link {
        RUNNING.store(false, Ordering::SeqCst);
        // SAFETY: taken out of LINK, so no one else starts or stops it now.
        unsafe {
            CVDisplayLinkStop(l.link);
            CVDisplayLinkRelease(l.link);
        }
    }
    QUIT.store(true, Ordering::SeqCst);
    if let Ok(mut woken) = WOKEN.lock() {
        *woken = true;
    }
    WAKE.notify_all();
    if let Some(handle) = RENDERER.lock().ok().and_then(|mut g| g.take()) {
        let _ = handle.join();
    }
    let film = FILM.lock().ok().and_then(|mut g| g.take());
    let Some(f) = film else { return };
    // SAFETY: no thread draws any more; the context is made current under CGL's lock. Our client on
    // mpv goes first: mpv_terminate_destroy waits for every client.
    unsafe {
        if let Some(o) = &f.observer {
            (o.destroy)(o.client);
        }
        free_render(f.gl, f.cgl, f.render_ctx, f.set_update_callback, f.free);
    }
    let view = f.view as usize;
    let leave = move || {
        // SAFETY: main thread; the view is ours (+1) and its context used by no one any more.
        unsafe { undo(view as *mut AnyObject, std::ptr::null_mut()) }
    };
    if MainThreadMarker::new().is_some() {
        leave();
    } else if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(leave);
    }
}
