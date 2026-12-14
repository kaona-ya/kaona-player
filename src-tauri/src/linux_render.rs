//! Kaona Player on Linux: Kaona Video's films drawn by mpv under the page.
//!
//! libmpv cannot put its own window under WebKitGTK's page: GTK 3 draws the
//! page in the toplevel window itself, so an X11 child window of mpv's
//! (`--wid`, what Kaona Video does on Windows) would cover it, and Wayland has
//! no `--wid` at all. As on the Mac (Kaona Video's mac_render.rs), mpv draws
//! through its render API (`vo=libmpv`, video-src/mpv.rs as vendored for
//! Linux) into an OpenGL surface, here a gtk::GLArea in the base of the
//! window's layers (gtk_layers.rs), under Kaona's page, whose background is
//! made transparent. All of it stays in GTK: X11 and Wayland alike. The page
//! paints nothing over a film (the shell's data-native-film, Kaona Video's
//! is-playing-native).
//!
//! GTK runs on the main thread: everything touching the GL area or its
//! context runs there; mpv's update callback (any thread) only asks for a frame.
//!
//! Timing (measured on an Intel card). mpv is told the
//! screen's rate (`display-fps-override`: with vo=libmpv it has no other way to know
//! it, and without it Kaona Video's « cadence cinéma », video-sync=display-resample
//! with interpolation, never starts) and, after each paint that showed a film frame
//! (the window's frame clock, « after-paint »), that the frame was swapped
//! (`mpv_render_context_report_swap`): mpv times the film on the window's paints,
//! one a refresh. The render never waits on the main thread
//! (`MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME` 0, `video-timing-offset` 0): mpv's
//! default made it wait there for each frame's time, 39 ms of every 42 on a 24 i/s
//! film. And nothing on the main thread may ask mpv what only its video output
//! answers while a film plays (`display-names`: vendor-video.mjs keeps it out of
//! mpv.rs's film log on Linux): that output is waiting for this thread's next
//! render, and both stood still until mpv's 200 ms timeout, frames lost.

use std::cell::{Cell, RefCell};
use std::ffi::{c_char, c_int, c_void, CStr, CString};
use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::sync::OnceLock;

use gtk::prelude::*;
use libloading::Library;
use tauri::{AppHandle, Manager};
use webkit2gtk::WebViewExt;

// mpv/render.h, render_gl.h
const PARAM_INVALID: c_int = 0;
const PARAM_API_TYPE: c_int = 1;
const PARAM_OPENGL_INIT_PARAMS: c_int = 2;
const PARAM_OPENGL_FBO: c_int = 3;
const PARAM_FLIP_Y: c_int = 4;
const PARAM_BLOCK_FOR_TARGET_TIME: c_int = 12;
const UPDATE_FRAME: u64 = 1;
const GL_FRAMEBUFFER_BINDING: u32 = 0x8CA6;

#[repr(C)]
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

type FnCreate = unsafe extern "C" fn(*mut *mut c_void, *mut c_void, *mut RenderParam) -> c_int;
type FnSetUpdateCallback = unsafe extern "C" fn(*mut c_void, Option<unsafe extern "C" fn(*mut c_void)>, *mut c_void);
type FnUpdate = unsafe extern "C" fn(*mut c_void) -> u64;
type FnRender = unsafe extern "C" fn(*mut c_void, *mut RenderParam) -> c_int;
type FnFree = unsafe extern "C" fn(*mut c_void);
type FnReportSwap = unsafe extern "C" fn(*mut c_void);
type FnSetPropertyString = unsafe extern "C" fn(*mut c_void, *const c_char, *const c_char) -> c_int;
type FnGetIntegerv = unsafe extern "C" fn(u32, *mut c_int);
type FnFinish = unsafe extern "C" fn();
#[cfg(feature = "kaona-test")]
type FnReadPixels = unsafe extern "C" fn(c_int, c_int, c_int, c_int, u32, u32, *mut c_void);
type FnProcAddress = unsafe extern "C" fn(*const c_char) -> *mut c_void;

struct Renderer {
    _lib: Library,
    update: FnUpdate,
    render: FnRender,
    free: FnFree,
    set_update_callback: FnSetUpdateCallback,
    report_swap: FnReportSwap,
    get_integerv: FnGetIntegerv,
    finish: FnFinish,
    #[cfg(feature = "kaona-test")]
    read_pixels: Option<FnReadPixels>,
    ctx: *mut c_void,
    area: gtk::GLArea,
    /// mpv's handle and its mpv_set_property_string: the screen's rate told to mpv (tell_rate).
    mpv: *mut c_void,
    set_property: FnSetPropertyString,
    /// The rate mpv was last told, in mHz (0: none yet).
    told_mhz: Cell<i32>,
}

thread_local! {
    // The main thread's: the GL area and the render context live and die there.
    static RENDERER: RefCell<Option<Renderer>> = const { RefCell::new(None) };
    // What attach_main connected to (the frame clock, the window, the screen), let go by detach.
    static HANDLERS: RefCell<Vec<(gtk::glib::Object, gtk::glib::SignalHandlerId)>> = const { RefCell::new(Vec::new()) };
}
static APP: OnceLock<AppHandle> = OnceLock::new();
static PENDING: AtomicBool = AtomicBool::new(false);
/// A film frame was rendered in the window's paint under way: once that paint is
/// over (swapped), mpv hears of it (after_paint, report_swap).
static DRAWN: AtomicBool = AtomicBool::new(false);
/// The screen's frequency in mHz, as GDK last said it on the main thread (refresh_hz).
static REFRESH_MHZ: AtomicI32 = AtomicI32::new(0);

/// Where mpv finds OpenGL's functions: GLX under X11, EGL under Wayland (GTK 3's own choice).
struct GlFunctions {
    lib: Library,
    proc_address: Option<FnProcAddress>,
}
unsafe impl Send for GlFunctions {}
unsafe impl Sync for GlFunctions {}
static GL: OnceLock<Option<GlFunctions>> = OnceLock::new();

fn gl_functions(wayland: bool) -> Option<GlFunctions> {
    let (names, symbol): (&[&str], &[u8]) = if wayland {
        (&["libEGL.so.1", "libEGL.so"], b"eglGetProcAddress\0")
    } else {
        (&["libGL.so.1", "libGL.so"], b"glXGetProcAddressARB\0")
    };
    for name in names {
        // SAFETY: loading the system's GL library, already loaded by GTK.
        if let Ok(lib) = unsafe { Library::new(name) } {
            let proc_address = unsafe { lib.get::<FnProcAddress>(symbol).ok().map(|s| *s) };
            return Some(GlFunctions { lib, proc_address });
        }
    }
    None
}

unsafe extern "C" fn get_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    let Some(Some(gl)) = GL.get() else { return std::ptr::null_mut() };
    if let Some(lookup) = gl.proc_address {
        let found = lookup(name);
        if !found.is_null() {
            return found;
        }
    }
    // A core function the lookup does not give: the library's own symbol.
    match gl.lib.get::<*mut c_void>(CStr::from_ptr(name).to_bytes_with_nul()) {
        Ok(sym) => *sym,
        Err(_) => std::ptr::null_mut(),
    }
}

unsafe extern "C" fn on_update(_ctx: *mut c_void) {
    // One pending frame at a time on the main thread.
    if PENDING.swap(true, Ordering::AcqRel) {
        return;
    }
    let Some(app) = APP.get() else {
        PENDING.store(false, Ordering::Release);
        return;
    };
    let _ = app.run_on_main_thread(|| {
        PENDING.store(false, Ordering::Release);
        RENDERER.with(|cell| {
            if let Some(r) = cell.borrow().as_ref() {
                // SAFETY: main thread, the render context is alive while it is in RENDERER.
                if unsafe { (r.update)(r.ctx) } & UPDATE_FRAME != 0 {
                    r.area.queue_render();
                }
            }
        });
    });
}

/// The GL area's « render »: GTK has made its context current and bound its
/// framebuffer; mpv draws the current frame there. Main thread.
fn draw(area: &gtk::GLArea) {
    RENDERER.with(|cell| {
        let r = cell.borrow();
        let Some(r) = r.as_ref() else { return };
        let scale = area.scale_factor().max(1);
        let (w, h) = (area.allocated_width() * scale, area.allocated_height() * scale);
        if w <= 0 || h <= 0 {
            return;
        }
        let mut bound: c_int = 0;
        // SAFETY: GTK's context is current here.
        unsafe { (r.get_integerv)(GL_FRAMEBUFFER_BINDING, &mut bound) };
        let mut fbo = GlFbo { fbo: bound, w, h, internal_format: 0 };
        // GTK reads the area as OpenGL leaves it, bottom row first.
        let mut flip: c_int = 1;
        // Never wait here for the frame's time: this is the page's thread too (module's notes).
        let mut block: c_int = 0;
        let mut params = [
            RenderParam { kind: PARAM_OPENGL_FBO, data: &mut fbo as *mut GlFbo as *mut c_void },
            RenderParam { kind: PARAM_FLIP_Y, data: &mut flip as *mut c_int as *mut c_void },
            RenderParam { kind: PARAM_BLOCK_FOR_TARGET_TIME, data: &mut block as *mut c_int as *mut c_void },
            RenderParam { kind: PARAM_INVALID, data: std::ptr::null_mut() },
        ];
        #[cfg(feature = "kaona-test")]
        let started = std::time::Instant::now();
        // SAFETY: a live render context, its parameters on this stack.
        let rc = unsafe { (r.render)(r.ctx, params.as_mut_ptr()) };
        #[cfg(feature = "kaona-test")]
        let rendered = std::time::Instant::now();
        // The frame finished before GTK draws it into the window from its own GL context (shared
        // with this one, but with no order between them on the GPU): never a frame half drawn.
        // SAFETY: GTK's context is current here.
        unsafe { (r.finish)() };
        DRAWN.store(true, Ordering::Release);
        #[cfg(feature = "kaona-test")]
        stats::drawn(rendered.duration_since(started), rendered.elapsed());
        #[cfg(feature = "kaona-test")]
        {
            static DRAWN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let n = DRAWN.fetch_add(1, Ordering::Relaxed);
            if n < 3 || n % 120 == 0 {
                let mut px = [0u8; 4];
                if let Some(read) = r.read_pixels {
                    // SAFETY: one pixel of the bound framebuffer, into this array.
                    unsafe { read(w / 2, h / 2, 1, 1, 0x1908, 0x1401, px.as_mut_ptr() as *mut c_void) };
                }
                eprintln!("[kaona-test] film : image {n}, {w}×{h}, fbo {bound}, rendu {rc}, pixel du milieu {px:?}");
            }
        }
        let _ = rc;
    });
}

/// The window's frame clock has painted (« after-paint »: the paint is swapped). If it
/// showed a film frame, mpv hears of it: it times the film on these swaps. Main thread.
fn after_paint() {
    if !DRAWN.swap(false, Ordering::AcqRel) {
        return;
    }
    RENDERER.with(|cell| {
        if let Ok(r) = cell.try_borrow() {
            if let Some(r) = r.as_ref() {
                // SAFETY: main thread, the render context is alive while it is in RENDERER.
                unsafe { (r.report_swap)(r.ctx) };
                #[cfg(feature = "kaona-test")]
                stats::reported();
            }
        }
    });
}

/// The rate in mHz of the screen showing `widget` (else GDK's primary, else first
/// screen), remembered for the other threads (refresh_hz); 0 if GDK does not know.
fn monitor_mhz(widget: Option<&gtk::Widget>) -> i32 {
    let Some(display) = gtk::gdk::Display::default() else { return 0 };
    let monitor = widget
        .and_then(|w| w.window())
        .and_then(|w| display.monitor_at_window(&w))
        .or_else(|| display.primary_monitor())
        .or_else(|| display.monitor(0));
    let mhz = monitor.map(|m| m.refresh_rate()).unwrap_or(0);
    if mhz > 0 {
        REFRESH_MHZ.store(mhz, Ordering::Relaxed);
    }
    mhz
}

/// mpv told the screen's rate, when it changed (the window moved to another screen,
/// a new mode). Setting it never waits for mpv's video output (an option of its own,
/// read by its thread). Main thread.
fn tell_rate(r: &Renderer) {
    let mhz = monitor_mhz(Some(r.area.upcast_ref()));
    if mhz <= 0 || mhz == r.told_mhz.get() {
        return;
    }
    let Ok(fps) = CString::new(format!("{:.3}", mhz as f64 / 1000.0)) else { return };
    // `display-fps-override` since mpv 0.36, `override-display-fps` before.
    for name in [&b"display-fps-override\0"[..], &b"override-display-fps\0"[..]] {
        // SAFETY: mpv's live handle (detach runs before mpv_terminate_destroy), NUL-ended strings.
        if unsafe { (r.set_property)(r.mpv, name.as_ptr() as *const c_char, fps.as_ptr()) } >= 0 {
            r.told_mhz.set(mhz);
            #[cfg(feature = "kaona-test")]
            eprintln!("[kaona-test] film : mpv sait l'écran à {} Hz", fps.to_string_lossy());
            return;
        }
    }
}

fn follow_rate() {
    RENDERER.with(|cell| {
        if let Ok(r) = cell.try_borrow() {
            if let Some(r) = r.as_ref() {
                tell_rate(r);
            }
        }
    });
}

/// Test builds only: how the film is drawn, on stderr after each 10 s of drawing
/// (« [kaona-test] film-stats {…} », read by the trial « fluidite »): the draws and
/// the gaps between them, the time spent in mpv's render (where it may wait for the
/// frame's time) and in glFinish, and the window's frame clock (its paints).
#[cfg(feature = "kaona-test")]
mod stats {
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    struct Stats {
        since: Instant,
        last_draw: Option<Instant>,
        last_paint: Option<Instant>,
        draw_gaps: Vec<u32>,
        paint_gaps: Vec<u32>,
        render: Vec<u32>,
        finish_max: u32,
        reports: u32,
    }

    static S: Mutex<Option<Stats>> = Mutex::new(None);

    fn with(f: impl FnOnce(&mut Stats)) {
        let Ok(mut guard) = S.lock() else { return };
        let s = guard.get_or_insert_with(|| Stats {
            since: Instant::now(),
            last_draw: None,
            last_paint: None,
            draw_gaps: Vec::new(),
            paint_gaps: Vec::new(),
            render: Vec::new(),
            finish_max: 0,
            reports: 0,
        });
        f(s);
    }

    /// mpv heard of a swap (after_paint).
    pub fn reported() {
        with(|s| s.reports += 1);
    }

    fn us(d: Duration) -> u32 {
        d.as_micros().min(u32::MAX as u128) as u32
    }

    /// The window's frame clock painted (its « after-paint »).
    pub fn paint() {
        let now = Instant::now();
        with(|s| {
            if let Some(t) = s.last_paint.replace(now) {
                s.paint_gaps.push(us(now.duration_since(t)));
            }
        });
    }

    /// A frame drawn: the time in mpv's render, then in glFinish.
    pub fn drawn(render: Duration, finish: Duration) {
        let now = Instant::now();
        with(|s| {
            if let Some(t) = s.last_draw.replace(now) {
                s.draw_gaps.push(us(now.duration_since(t)));
            }
            s.render.push(us(render));
            s.finish_max = s.finish_max.max(us(finish));
            if now.duration_since(s.since) >= Duration::from_secs(10) {
                let total: u64 = s.render.iter().map(|&x| x as u64).sum();
                eprintln!(
                    "[kaona-test] film-stats {{\"secondes\":{:.1},\"dessins\":{},\"ecarts_dessins_ms\":{},\"rendu_ms\":{},\"rendu_total_ms\":{:.0},\"finish_max_ms\":{:.1},\"peintures\":{},\"ecarts_peintures_ms\":{},\"echanges_dits\":{}}}",
                    now.duration_since(s.since).as_secs_f64(),
                    s.render.len(),
                    spread(&mut s.draw_gaps),
                    spread(&mut s.render),
                    total as f64 / 1000.0,
                    s.finish_max as f64 / 1000.0,
                    s.paint_gaps.len(),
                    spread(&mut s.paint_gaps),
                    s.reports,
                );
                s.since = now;
                s.draw_gaps.clear();
                s.paint_gaps.clear();
                s.render.clear();
                s.finish_max = 0;
                s.reports = 0;
            }
        });
    }

    /// Microseconds, as milliseconds: how many, the least, the median, 90 % and 99 % of them, the most.
    fn spread(v: &mut [u32]) -> String {
        if v.is_empty() {
            return "null".into();
        }
        v.sort_unstable();
        let at = |p: f64| v[((v.len() - 1) as f64 * p).round() as usize] as f64 / 1000.0;
        format!(
            "{{\"n\":{},\"min\":{:.1},\"p50\":{:.1},\"p90\":{:.1},\"p99\":{:.1},\"max\":{:.1}}}",
            v.len(),
            at(0.0),
            at(0.5),
            at(0.9),
            at(0.99),
            at(1.0)
        )
    }
}

/// Test builds only (KAONA_FILM_DEBUG): what is over the film, to find what
/// hides it. « page-hidden »: the page taken away; « page-half »: half seen.
#[cfg(feature = "kaona-test")]
fn debug_layers(page: &gtk::Widget) {
    match std::env::var("KAONA_FILM_DEBUG").as_deref() {
        Ok("page-hidden") => page.hide(),
        Ok("page-half") => page.set_opacity(0.5),
        _ => {}
    }
    eprintln!("[kaona-test] film : page {} (opacité {})", if page.is_visible() { "visible" } else { "cachée" }, page.opacity());
}

/// Kaona Player at its start (lib.rs): the window's layers made now, before
/// the page asks anything, so a film's first play only adds its area under it.
pub fn prepare(app: &AppHandle) {
    let Some(window) = app.get_window("main") else { return };
    let Some(layers) = crate::gtk_layers::layers(&window) else {
        eprintln!("[kaona] films : pas de calques dans la fenêtre principale");
        return;
    };
    // The page transparent from the start: WebKit makes its accelerated surfaces opaque or not
    // when it creates them, and one made before a film's first play stayed opaque (a black film,
    // one trial in two under Xvfb, 14 Nov.). The shell paints its own background (shell.css),
    // and nothing where a film plays (data-native-film).
    transparent_page(&layers);
}

fn transparent_page(layers: &crate::gtk_layers::Layers) {
    match layers.page.clone().downcast::<webkit2gtk::WebView>() {
        Ok(view) => view.set_background_color(&gtk::gdk::RGBA::new(0.0, 0.0, 0.0, 0.0)),
        Err(_) => eprintln!("[kaona] films : la page n'est pas une WebKitWebView"),
    }
}

/// Creates the GL area under the page and mpv's render context on `mpv`
/// (initialized with `vo=libmpv`). From mpv.rs's ensure_context.
pub fn attach(app: &AppHandle, lib_path: &str, mpv: *mut c_void) -> Result<(), String> {
    let _ = APP.set(app.clone());
    if gtk::is_initialized_main_thread() {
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

fn attach_main(app: &AppHandle, lib_path: &str, mpv: *mut c_void) -> Result<(), String> {
    if RENDERER.with(|cell| cell.borrow().is_some()) {
        return Ok(());
    }
    let window = app.get_window("main").ok_or("Fenêtre principale introuvable")?;
    let layers = crate::gtk_layers::layers(&window).ok_or("Calques de la fenêtre introuvables")?;
    let display = gtk::gdk::Display::default().ok_or("Pas d'écran GDK")?;
    let wayland = display.type_().name() == "GdkWaylandDisplay";
    if GL.get_or_init(|| gl_functions(wayland)).is_none() {
        return Err(format!("OpenGL introuvable ({})", if wayland { "libEGL" } else { "libGL" }));
    }
    let _ = refresh_hz();

    let area = gtk::GLArea::new();
    area.set_widget_name("kaona-film");
    // The film is opaque; mpv paints black around it and when nothing plays.
    area.set_has_alpha(false);
    // Test builds: an area with alpha (KAONA_FILM_DEBUG=alpha), to see how GTK blends what is drawn over it.
    #[cfg(feature = "kaona-test")]
    if std::env::var("KAONA_FILM_DEBUG").as_deref() == Ok("alpha") {
        area.set_has_alpha(true);
    }
    area.set_auto_render(false);
    area.set_hexpand(true);
    area.set_vexpand(true);
    layers.base.pack_start(&area, true, true, 0);
    area.show();
    area.realize();
    area.make_current();
    if let Some(e) = area.error() {
        layers.base.remove(&area);
        return Err(format!("OpenGL : {e}"));
    }

    // SAFETY: libmpv's own functions, the area's context current for the render context's creation.
    let renderer = unsafe {
        let lib = Library::new(lib_path).map_err(|e| e.to_string())?;
        let create: FnCreate = *lib.get(b"mpv_render_context_create\0").map_err(|e| e.to_string())?;
        let set_update_callback: FnSetUpdateCallback = *lib.get(b"mpv_render_context_set_update_callback\0").map_err(|e| e.to_string())?;
        let update: FnUpdate = *lib.get(b"mpv_render_context_update\0").map_err(|e| e.to_string())?;
        let render: FnRender = *lib.get(b"mpv_render_context_render\0").map_err(|e| e.to_string())?;
        let free: FnFree = *lib.get(b"mpv_render_context_free\0").map_err(|e| e.to_string())?;
        let report_swap: FnReportSwap = *lib.get(b"mpv_render_context_report_swap\0").map_err(|e| e.to_string())?;
        let set_property: FnSetPropertyString = *lib.get(b"mpv_set_property_string\0").map_err(|e| e.to_string())?;
        let get_integerv = get_proc_address(std::ptr::null_mut(), b"glGetIntegerv\0".as_ptr() as *const c_char);
        if get_integerv.is_null() {
            layers.base.remove(&area);
            return Err("OpenGL : glGetIntegerv introuvable".into());
        }
        let get_integerv: FnGetIntegerv = std::mem::transmute(get_integerv);
        let finish = get_proc_address(std::ptr::null_mut(), b"glFinish\0".as_ptr() as *const c_char);
        if finish.is_null() {
            layers.base.remove(&area);
            return Err("OpenGL : glFinish introuvable".into());
        }
        let finish: FnFinish = std::mem::transmute(finish);
        #[cfg(feature = "kaona-test")]
        let read_pixels = {
            let f = get_proc_address(std::ptr::null_mut(), b"glReadPixels\0".as_ptr() as *const c_char);
            (!f.is_null()).then(|| std::mem::transmute::<*mut c_void, FnReadPixels>(f))
        };

        let mut init = GlInitParams { get_proc_address, get_proc_address_ctx: std::ptr::null_mut() };
        let mut params = [
            RenderParam { kind: PARAM_API_TYPE, data: b"opengl\0".as_ptr() as *mut c_void },
            RenderParam { kind: PARAM_OPENGL_INIT_PARAMS, data: &mut init as *mut GlInitParams as *mut c_void },
            RenderParam { kind: PARAM_INVALID, data: std::ptr::null_mut() },
        ];
        let mut ctx: *mut c_void = std::ptr::null_mut();
        let rc = create(&mut ctx, mpv, params.as_mut_ptr());
        if rc < 0 || ctx.is_null() {
            layers.base.remove(&area);
            return Err(format!("mpv_render_context_create : erreur {rc}"));
        }
        Renderer {
            _lib: lib,
            update,
            render,
            free,
            set_update_callback,
            report_swap,
            get_integerv,
            finish,
            #[cfg(feature = "kaona-test")]
            read_pixels,
            ctx,
            area: area.clone(),
            mpv,
            set_property,
            told_mhz: Cell::new(0),
        }
    };
    // mpv just initialized (mpv.rs), no film yet: these return at once. A frame is
    // asked for at its time (no headroom: the render would wait for it), and mpv
    // knows the screen's rate.
    // SAFETY: mpv's live handle, NUL-ended strings.
    unsafe { (renderer.set_property)(mpv, b"video-timing-offset\0".as_ptr() as *const c_char, b"0\0".as_ptr() as *const c_char) };
    tell_rate(&renderer);
    let (ctx, set_update_callback) = (renderer.ctx, renderer.set_update_callback);
    RENDERER.with(|cell| *cell.borrow_mut() = Some(renderer));
    area.connect_render(|area, _context| {
        draw(area);
        gtk::glib::Propagation::Stop
    });
    // A new size (the window maximized, full screen) gives the area new buffers, which only a
    // render fills: asked here, since mpv asks for none while a film is paused (as mac_render's redraw).
    area.connect_size_allocate(|area, _allocation| area.queue_render());
    // SAFETY: the context just made; its frames are asked for on the main thread (on_update).
    unsafe { set_update_callback(ctx, Some(on_update), std::ptr::null_mut()) };

    // Each paint of the window, swapped: mpv hears of the film frames it showed (after_paint).
    // The window's screen followed: moved to another one, a new mode (tell_rate).
    let mut handlers: Vec<(gtk::glib::Object, gtk::glib::SignalHandlerId)> = Vec::new();
    match area.frame_clock() {
        Some(clock) => {
            let id = clock.connect_after_paint(|_| {
                after_paint();
                #[cfg(feature = "kaona-test")]
                stats::paint();
            });
            handlers.push((clock.upcast(), id));
        }
        None => eprintln!("[kaona] film : pas d'horloge de la fenêtre, mpv ne saura pas quand l'image change"),
    }
    if let Some(top) = area.toplevel() {
        let id = top.connect_configure_event(|_, _| {
            follow_rate();
            false // the window's other handlers see it too
        });
        handlers.push((top.upcast(), id));
    }
    if let Some(screen) = area.screen() {
        let id = screen.connect_monitors_changed(|_| follow_rate());
        handlers.push((screen.upcast(), id));
    }
    HANDLERS.with(|cell| *cell.borrow_mut() = handlers);

    // The page lets the film through where it paints nothing (already so since the start: prepare).
    transparent_page(&layers);
    #[cfg(feature = "kaona-test")]
    {
        let windowed = |w: &gtk::Widget| if w.has_window() { "sa propre GdkWindow" } else { "sans GdkWindow" };
        eprintln!("[kaona-test] film : zone GL {} ; page {} ; affichage {} ; écran à {} Hz selon GDK", windowed(area.upcast_ref()), windowed(&layers.page), if wayland { "Wayland" } else { "X11" }, refresh_hz());
        debug_layers(&layers.page);
    }
    Ok(())
}

/// Frees the render context and takes the area away; before
/// `mpv_terminate_destroy` (mpv.rs, shutdown_for_exit). Main thread.
pub fn detach() {
    if !gtk::is_initialized_main_thread() {
        return;
    }
    for (object, id) in HANDLERS.with(|cell| std::mem::take(&mut *cell.borrow_mut())) {
        object.disconnect(id);
    }
    DRAWN.store(false, Ordering::Release);
    let Some(r) = RENDERER.with(|cell| cell.borrow_mut().take()) else { return };
    // SAFETY: main thread; the context is no longer shared (taken out of RENDERER).
    unsafe {
        (r.set_update_callback)(r.ctx, None, std::ptr::null_mut());
        r.area.make_current();
        (r.free)(r.ctx);
    }
    if let Some(parent) = r.area.parent().and_then(|p| p.downcast::<gtk::Container>().ok()) {
        parent.remove(&r.area);
    }
}

/// The screen's frequency (mpv.rs's display info on Linux): GDK's, of the screen
/// showing the film once there is one, read on the main thread, remembered for the
/// other threads; 60 Hz until known.
pub fn refresh_hz() -> f64 {
    if gtk::is_initialized_main_thread() {
        let area = RENDERER.with(|cell| cell.try_borrow().ok().and_then(|r| r.as_ref().map(|r| r.area.clone())));
        monitor_mhz(area.as_ref().map(|a| a.upcast_ref()));
    }
    match REFRESH_MHZ.load(Ordering::Relaxed) {
        mhz if mhz > 0 => (mhz as f64 / 10.0).round() / 100.0,
        _ => 60.0,
    }
}
