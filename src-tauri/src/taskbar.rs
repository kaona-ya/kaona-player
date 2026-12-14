//! The window's buttons in the taskbar preview (Windows): previous, play or
//! pause, next, like a media player's. A click goes to the frontend as a tray
//! action ("prev", "toggle", "next"), which drives the player; the frontend
//! says when the player plays or pauses (`taskbar_set_playing`) so the middle
//! button shows the right symbol.
//!
//! Explorer makes the window's taskbar button after the window; it says so
//! with the "TaskbarButtonCreated" message (again after an Explorer restart),
//! and the buttons are added then. The icons are drawn here: white shapes,
//! at the size Windows wants for small icons.

use std::cell::RefCell;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::OnceLock;

use tauri::{AppHandle, Emitter, Manager};
use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Shell::{
    DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, TBPF_NOPROGRESS, TBPF_NORMAL, TBPF_PAUSED,
    THBF_ENABLED, THBN_CLICKED, THB_FLAGS, THB_ICON, THB_TOOLTIP, THUMBBUTTON,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateIconIndirect, GetSystemMetrics, RegisterWindowMessageW, HICON, ICONINFO, SM_CXSMICON, WM_COMMAND,
};

const PREV: u32 = 1;
const TOGGLE: u32 = 2;
const NEXT: u32 = 3;
const SUBCLASS_ID: usize = 0x4b41_4f4e; // "KAON"

static APP: OnceLock<AppHandle> = OnceLock::new();
static BUTTON_CREATED: AtomicU32 = AtomicU32::new(0);

struct Icons {
    prev: HICON,
    play: HICON,
    pause: HICON,
    next: HICON,
}

struct Bar {
    hwnd: HWND,
    list: Option<ITaskbarList3>,
    icons: Icons,
    playing: bool,
}

thread_local! {
    // The main thread's: COM objects and the window live there.
    static BAR: RefCell<Option<Bar>> = const { RefCell::new(None) };
}

type Shape = fn(f32, f32) -> bool;

/// Whether (x, y) lies in the triangle a b c.
fn in_triangle(x: f32, y: f32, a: (f32, f32), b: (f32, f32), c: (f32, f32)) -> bool {
    let s = |p: (f32, f32), q: (f32, f32)| (x - q.0) * (p.1 - q.1) - (p.0 - q.0) * (y - q.1);
    let (d1, d2, d3) = (s(a, b), s(b, c), s(c, a));
    let neg = d1 < 0.0 || d2 < 0.0 || d3 < 0.0;
    let pos = d1 > 0.0 || d2 > 0.0 || d3 > 0.0;
    !(neg && pos)
}
fn in_rect(x: f32, y: f32, x0: f32, x1: f32, y0: f32, y1: f32) -> bool {
    x >= x0 && x <= x1 && y >= y0 && y <= y1
}
fn play_shape(x: f32, y: f32) -> bool {
    in_triangle(x, y, (0.27, 0.16), (0.27, 0.84), (0.85, 0.5))
}
fn pause_shape(x: f32, y: f32) -> bool {
    in_rect(x, y, 0.22, 0.41, 0.18, 0.82) || in_rect(x, y, 0.59, 0.78, 0.18, 0.82)
}
fn next_shape(x: f32, y: f32) -> bool {
    in_triangle(x, y, (0.16, 0.18), (0.16, 0.82), (0.64, 0.5)) || in_rect(x, y, 0.68, 0.82, 0.18, 0.82)
}
fn prev_shape(x: f32, y: f32) -> bool {
    next_shape(1.0 - x, y)
}

/// A white icon of `shape`, smoothed by supersampling.
unsafe fn make_icon(size: i32, shape: Shape) -> HICON {
    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    bmi.bmiHeader.biWidth = size;
    bmi.bmiHeader.biHeight = -size; // top-down
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB.0;
    let mut bits = std::ptr::null_mut();
    let Ok(color) = (unsafe { CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) }) else {
        return HICON::default();
    };
    if bits.is_null() {
        return HICON::default();
    }
    let px = unsafe { std::slice::from_raw_parts_mut(bits as *mut u32, (size * size) as usize) };
    const S: i32 = 4;
    for y in 0..size {
        for x in 0..size {
            let mut n = 0;
            for sy in 0..S {
                for sx in 0..S {
                    let fx = (x as f32 + (sx as f32 + 0.5) / S as f32) / size as f32;
                    let fy = (y as f32 + (sy as f32 + 0.5) / S as f32) / size as f32;
                    if shape(fx, fy) {
                        n += 1;
                    }
                }
            }
            let a = (n * 255 / (S * S)) as u32; // premultiplied white
            px[(y * size + x) as usize] = (a << 24) | (a << 16) | (a << 8) | a;
        }
    }
    let mask_bits = vec![0u8; (((size + 15) / 16) * 2 * size) as usize];
    let mask = unsafe { CreateBitmap(size, size, 1, 1, Some(mask_bits.as_ptr() as *const _)) };
    let info = ICONINFO { fIcon: true.into(), xHotspot: 0, yHotspot: 0, hbmMask: mask, hbmColor: color };
    let icon = unsafe { CreateIconIndirect(&info) }.unwrap_or_default();
    unsafe {
        let _ = DeleteObject(HGDIOBJ(color.0));
        let _ = DeleteObject(HGDIOBJ(mask.0));
    }
    icon
}

fn button(id: u32, icon: HICON, tip: &str) -> THUMBBUTTON {
    let mut b = THUMBBUTTON {
        dwMask: THB_ICON | THB_TOOLTIP | THB_FLAGS,
        iId: id,
        iBitmap: 0,
        hIcon: icon,
        szTip: [0; 260],
        dwFlags: THBF_ENABLED,
    };
    for (i, c) in tip.encode_utf16().take(259).enumerate() {
        b.szTip[i] = c;
    }
    b
}

fn buttons(bar: &Bar) -> [THUMBBUTTON; 3] {
    let (icon, tip) = if bar.playing { (bar.icons.pause, "Pause") } else { (bar.icons.play, "Lecture") };
    [button(PREV, bar.icons.prev, "Titre précédent"), button(TOGGLE, icon, tip), button(NEXT, bar.icons.next, "Titre suivant")]
}

/// The buttons, once Explorer has the window's taskbar button.
fn add_buttons() {
    BAR.with(|cell| {
        let mut slot = cell.borrow_mut();
        let Some(bar) = slot.as_mut() else { return };
        let list: ITaskbarList3 = match unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER) } {
            Ok(l) => l,
            Err(_) => return,
        };
        if unsafe { list.HrInit() }.is_err() {
            return;
        }
        if unsafe { list.ThumbBarAddButtons(bar.hwnd, &buttons(bar)) }.is_ok() {
            bar.list = Some(list);
        }
    });
}

fn update_buttons(playing: bool) {
    BAR.with(|cell| {
        let mut slot = cell.borrow_mut();
        let Some(bar) = slot.as_mut() else { return };
        if bar.playing == playing {
            return;
        }
        bar.playing = playing;
        if let Some(list) = &bar.list {
            let _ = unsafe { list.ThumbBarUpdateButtons(bar.hwnd, &buttons(bar)) };
        }
    });
}

unsafe extern "system" fn subclass(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM, _id: usize, _data: usize) -> LRESULT {
    let created = BUTTON_CREATED.load(Ordering::Relaxed);
    if created != 0 && msg == created {
        add_buttons();
    } else if msg == WM_COMMAND && ((wp.0 >> 16) & 0xffff) as u32 == THBN_CLICKED {
        let action = match (wp.0 & 0xffff) as u32 {
            PREV => "prev",
            TOGGLE => "toggle",
            NEXT => "next",
            _ => "",
        };
        if !action.is_empty() {
            if let Some(app) = APP.get() {
                let _ = app.emit("tray:action", action);
            }
            return LRESULT(0);
        }
    }
    unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
}

/// On the main thread, at start (lib.rs setup).
pub fn setup(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let Some(window) = app.get_webview_window("main") else { return };
    let Ok(hwnd) = window.hwnd() else { return };
    let hwnd = HWND(hwnd.0);
    unsafe {
        BUTTON_CREATED.store(RegisterWindowMessageW(w!("TaskbarButtonCreated")), Ordering::Relaxed);
        let size = GetSystemMetrics(SM_CXSMICON).max(16);
        let icons = Icons {
            prev: make_icon(size, prev_shape),
            play: make_icon(size, play_shape),
            pause: make_icon(size, pause_shape),
            next: make_icon(size, next_shape),
        };
        BAR.with(|cell| *cell.borrow_mut() = Some(Bar { hwnd, list: None, icons, playing: false }));
        let _ = SetWindowSubclass(hwnd, Some(subclass), SUBCLASS_ID, 0);
    }
    // The taskbar button may already be there: try now too.
    add_buttons();
}

/// The song's progress under the taskbar button: green while it plays,
/// yellow paused; `done` below 0 (nothing playing) takes it away.
fn update_progress(done: f64, playing: bool) {
    BAR.with(|cell| {
        let slot = cell.borrow();
        let Some(bar) = slot.as_ref() else { return };
        let Some(list) = &bar.list else { return };
        unsafe {
            if done < 0.0 || !done.is_finite() {
                let _ = list.SetProgressState(bar.hwnd, TBPF_NOPROGRESS);
                return;
            }
            let _ = list.SetProgressState(bar.hwnd, if playing { TBPF_NORMAL } else { TBPF_PAUSED });
            let _ = list.SetProgressValue(bar.hwnd, (done.min(1.0) * 1000.0) as u64, 1000);
        }
    });
}

#[tauri::command]
pub fn taskbar_set_progress(app: AppHandle, done: f64, playing: bool) {
    let _ = app.run_on_main_thread(move || update_progress(done, playing));
}

/// The player plays or pauses: the middle button follows.
#[tauri::command]
pub fn taskbar_set_playing(app: AppHandle, playing: bool) {
    let _ = app.run_on_main_thread(move || update_buttons(playing));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes() {
        assert!(play_shape(0.5, 0.5));
        assert!(!play_shape(0.1, 0.5));
        assert!(pause_shape(0.3, 0.5) && pause_shape(0.7, 0.5) && !pause_shape(0.5, 0.5));
        assert!(next_shape(0.75, 0.5) && prev_shape(0.25, 0.5));
    }
}
