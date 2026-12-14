//! macOS video output. libmpv has no window embedding (`--wid`) on macOS unless it is
//! built with Vulkan/MoltenVK, so here mpv draws through its render API (`vo=libmpv`)
//! into an OpenGL view placed under the transparent webview.
//!
//! Everything touching AppKit or the GL context runs on the main thread; mpv's update
//! callback (any thread) only schedules a redraw there.

use std::ffi::{c_char, c_int, c_void, CStr};
use std::sync::atomic::{AtomicBool, AtomicPtr, Ordering};
use std::sync::OnceLock;

use libloading::Library;
use objc2::runtime::{AnyObject, Bool};
use objc2::{class, msg_send, MainThreadMarker};
use objc2_foundation::NSRect;
use tauri::{AppHandle, Manager};

const PARAM_INVALID: c_int = 0;
const PARAM_API_TYPE: c_int = 1;
const PARAM_OPENGL_INIT_PARAMS: c_int = 2;
const PARAM_OPENGL_FBO: c_int = 3;
const PARAM_FLIP_Y: c_int = 4;
const UPDATE_FRAME: u64 = 1;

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
type FnSetUpdateCallback =
    unsafe extern "C" fn(*mut c_void, Option<unsafe extern "C" fn(*mut c_void)>, *mut c_void);
type FnUpdate = unsafe extern "C" fn(*mut c_void) -> u64;
type FnRender = unsafe extern "C" fn(*mut c_void, *mut RenderParam) -> c_int;
type FnReportSwap = unsafe extern "C" fn(*mut c_void);
type FnFree = unsafe extern "C" fn(*mut c_void);

struct Renderer {
    _lib: Library,
    update: FnUpdate,
    render: FnRender,
    report_swap: FnReportSwap,
    free: FnFree,
    set_update_callback: FnSetUpdateCallback,
    render_ctx: *mut c_void,
    view: *mut AnyObject,
    gl: *mut AnyObject,
    size: (c_int, c_int),
}

static RENDERER: AtomicPtr<Renderer> = AtomicPtr::new(std::ptr::null_mut());
static APP: OnceLock<AppHandle> = OnceLock::new();
static PENDING: AtomicBool = AtomicBool::new(false);
static OPENGL: OnceLock<Option<Library>> = OnceLock::new();

unsafe extern "C" fn get_proc_address(_ctx: *mut c_void, name: *const c_char) -> *mut c_void {
    let Some(Some(gl)) = OPENGL.get() else { return std::ptr::null_mut() };
    let name = CStr::from_ptr(name).to_bytes_with_nul();
    match gl.get::<*mut c_void>(name) {
        Ok(sym) => *sym,
        Err(_) => std::ptr::null_mut(),
    }
}

unsafe extern "C" fn on_update(_ctx: *mut c_void) {
    // Coalesce: one pending redraw at a time on the main thread.
    if PENDING.swap(true, Ordering::AcqRel) {
        return;
    }
    if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(|| {
            PENDING.store(false, Ordering::Release);
            // SAFETY: main thread; the renderer is only freed on the main thread.
            unsafe {
                if let Some(r) = RENDERER.load(Ordering::Acquire).as_mut() {
                    if (r.update)(r.render_ctx) & UPDATE_FRAME != 0 {
                        draw(r);
                    }
                }
            }
        });
    }
}

/// Renders the current mpv frame into the view. Main thread only.
unsafe fn draw(r: &mut Renderer) {
    let _: () = msg_send![r.gl, makeCurrentContext];
    let bounds: NSRect = msg_send![r.view, bounds];
    let px: NSRect = msg_send![r.view, convertRectToBacking: bounds];
    let size = (px.size.width as c_int, px.size.height as c_int);
    if size.0 <= 0 || size.1 <= 0 {
        return;
    }
    if size != r.size {
        let _: () = msg_send![r.gl, update];
        r.size = size;
    }
    let mut fbo = GlFbo { fbo: 0, w: size.0, h: size.1, internal_format: 0 };
    let mut flip: c_int = 1;
    let mut params = [
        RenderParam { kind: PARAM_OPENGL_FBO, data: &mut fbo as *mut GlFbo as *mut c_void },
        RenderParam { kind: PARAM_FLIP_Y, data: &mut flip as *mut c_int as *mut c_void },
        RenderParam { kind: PARAM_INVALID, data: std::ptr::null_mut() },
    ];
    (r.render)(r.render_ctx, params.as_mut_ptr());
    let _: () = msg_send![r.gl, flushBuffer];
    (r.report_swap)(r.render_ctx);
}

/// Redraws after a window resize (mpv does not ask for a frame when paused). Main thread.
pub fn redraw() {
    if MainThreadMarker::new().is_none() {
        return;
    }
    // SAFETY: main thread.
    unsafe {
        if let Some(r) = RENDERER.load(Ordering::Acquire).as_mut() {
            draw(r);
        }
    }
}

/// Creates the GL view under the webview and the mpv render context on `mpv`
/// (already initialized with `vo=libmpv`).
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

fn attach_main(app: &AppHandle, lib_path: &str, mpv: *mut c_void) -> Result<(), String> {
    if !RENDERER.load(Ordering::Acquire).is_null() {
        return Ok(());
    }
    OPENGL.get_or_init(|| unsafe {
        Library::new("/System/Library/Frameworks/OpenGL.framework/OpenGL").ok()
    });

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "Fenêtre principale introuvable".to_string())?;
    let ns_window = window.ns_window().map_err(|e| e.to_string())? as *mut AnyObject;

    unsafe {
        let lib = Library::new(lib_path).map_err(|e| e.to_string())?;
        let create: FnCreate = *lib.get(b"mpv_render_context_create\0").map_err(|e| e.to_string())?;
        let set_update_callback: FnSetUpdateCallback =
            *lib.get(b"mpv_render_context_set_update_callback\0").map_err(|e| e.to_string())?;
        let update: FnUpdate = *lib.get(b"mpv_render_context_update\0").map_err(|e| e.to_string())?;
        let render: FnRender = *lib.get(b"mpv_render_context_render\0").map_err(|e| e.to_string())?;
        let report_swap: FnReportSwap =
            *lib.get(b"mpv_render_context_report_swap\0").map_err(|e| e.to_string())?;
        let free: FnFree = *lib.get(b"mpv_render_context_free\0").map_err(|e| e.to_string())?;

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
            return Err("Vue OpenGL refusée".into());
        }
        let _: () = msg_send![view, setWantsBestResolutionOpenGLSurface: Bool::YES];
        // NSViewWidthSizable | NSViewHeightSizable
        let _: () = msg_send![view, setAutoresizingMask: 18usize];
        // NSWindowBelow, under every other subview (the webview).
        let _: () = msg_send![content, addSubview: view, positioned: -1isize, relativeTo: std::ptr::null_mut::<AnyObject>()];

        let gl: *mut AnyObject = msg_send![view, openGLContext];
        let _: () = msg_send![gl, makeCurrentContext];
        let one: i32 = 1;
        // NSOpenGLContextParameterSwapInterval: follow the display refresh.
        let _: () = msg_send![gl, setValues: &one as *const i32, forParameter: 222isize];

        let mut init = GlInitParams { get_proc_address, get_proc_address_ctx: std::ptr::null_mut() };
        let mut params = [
            RenderParam { kind: PARAM_API_TYPE, data: b"opengl\0".as_ptr() as *mut c_void },
            RenderParam { kind: PARAM_OPENGL_INIT_PARAMS, data: &mut init as *mut GlInitParams as *mut c_void },
            RenderParam { kind: PARAM_INVALID, data: std::ptr::null_mut() },
        ];
        let mut render_ctx: *mut c_void = std::ptr::null_mut();
        let rc = create(&mut render_ctx, mpv, params.as_mut_ptr());
        if rc < 0 || render_ctx.is_null() {
            let _: () = msg_send![view, removeFromSuperview];
            return Err(format!("mpv_render_context_create : erreur {rc}"));
        }

        let r = Box::new(Renderer {
            _lib: lib,
            update,
            render,
            report_swap,
            free,
            set_update_callback,
            render_ctx,
            view,
            gl,
            size: (0, 0),
        });
        RENDERER.store(Box::into_raw(r), Ordering::Release);
        set_update_callback(render_ctx, Some(on_update), std::ptr::null_mut());
    }
    Ok(())
}

/// Frees the render context; must run before `mpv_terminate_destroy`. Main thread.
pub fn detach() {
    if MainThreadMarker::new().is_none() {
        return;
    }
    let ptr = RENDERER.swap(std::ptr::null_mut(), Ordering::AcqRel);
    if ptr.is_null() {
        return;
    }
    // SAFETY: main thread; the pointer came from Box::into_raw and is no longer shared.
    unsafe {
        let r = Box::from_raw(ptr);
        (r.set_update_callback)(r.render_ctx, None, std::ptr::null_mut());
        let _: () = msg_send![r.gl, makeCurrentContext];
        (r.free)(r.render_ctx);
        let _: () = msg_send![r.view, removeFromSuperview];
    }
}
