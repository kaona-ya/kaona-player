//! Linux: the main window's content as layers in one gtk::Overlay, in the
//! place of Tauri's webviews in the window's vertical box. From the bottom:
//! a base (Kaolu Player's films, drawn by mpv: video/linux_render.rs), Kaona's
//! page over the whole window, then Digging's page (embed.rs) where it is
//! asked. Tauri packs a second webview in the box under the first and ignores
//! its position, and GTK 3 cannot put anything under a widget that is the
//! box's child: the overlay does both.
//!
//! Made once, on the main thread: by Kaolu Player at its start (lib.rs, before
//! the page has asked anything), or by embed.rs the first time Digging is laid.
//! Until then the window is as Tauri made it.

use std::cell::Cell;

use gtk::prelude::*;

/// The overlay's and the base's names, to find them again.
const LAYERS: &str = "kaona-layers";
const BASE: &str = "kaona-base";

thread_local! {
    // Where Digging's page goes (CSS pixels of the window), as embed.rs last asked; main thread.
    static EMBED_AT: Cell<Option<(i32, i32, i32, i32)>> = const { Cell::new(None) };
}

pub struct Layers {
    pub overlay: gtk::Overlay,
    /// Under the page: a film's GL area goes there (video/linux_render.rs).
    pub base: gtk::Box,
    /// Kaona's page (Kaolu Player's shell), over the whole window.
    pub page: gtk::Widget,
}

fn is_webview(w: &gtk::Widget) -> bool {
    w.type_().name() == "WebKitWebView"
}

/// The layers, made the first time. Main thread only; None when the window
/// has no webview yet.
pub fn layers(window: &tauri::Window) -> Option<Layers> {
    let vbox = window.default_vbox().ok()?;
    let kids = vbox.children();
    let overlay = match kids.iter().find(|k| k.widget_name() == LAYERS).and_then(|k| k.clone().downcast::<gtk::Overlay>().ok()) {
        Some(overlay) => overlay,
        None => {
            // Kaona's page: the box's first webview (a menu bar, were there one, stays where it is).
            let page = kids.iter().find(|k| is_webview(k))?.clone();
            let at = kids.iter().position(|k| *k == page)?;
            let overlay = gtk::Overlay::new();
            overlay.set_widget_name(LAYERS);
            // The window resized without the page asking again: Digging's margins follow (place_embeds).
            overlay.connect_size_allocate(|overlay, allocation| {
                if let Some(at) = EMBED_AT.with(Cell::get) {
                    set_margins(overlay, allocation.width(), allocation.height(), at);
                }
            });
            let base = gtk::Box::new(gtk::Orientation::Vertical, 0);
            base.set_widget_name(BASE);
            base.set_hexpand(true);
            base.set_vexpand(true);
            // `page` holds a reference: removed from the box, it is not destroyed.
            vbox.remove(&page);
            overlay.add(&base);
            overlay.add_overlay(&page);
            page.set_halign(gtk::Align::Fill);
            page.set_valign(gtk::Align::Fill);
            vbox.pack_start(&overlay, true, true, 0);
            vbox.reorder_child(&overlay, at as i32);
            overlay.show_all();
            overlay
        }
    };
    // Another webview Tauri packed in the box since (Digging's): over the page, where place_embeds says (embed.rs).
    for k in vbox.children() {
        if is_webview(&k) {
            vbox.remove(&k);
            overlay.add_overlay(&k);
            // It fills the overlay but for its margins (place_embeds): its size is exactly the one asked.
            k.set_halign(gtk::Align::Fill);
            k.set_valign(gtk::Align::Fill);
            k.show();
        }
    }
    let base = overlay.child()?.downcast::<gtk::Box>().ok()?;
    // The overlay's children: its base, then the overlays in their order; the page is the first webview.
    let page = overlay.children().into_iter().find(is_webview)?;
    Some(Layers { overlay, base, page })
}

/// The webviews over Kaona's page (Digging's).
pub fn embeds(layers: &Layers) -> Vec<gtk::Widget> {
    layers.overlay.children().into_iter().filter(|k| is_webview(k) && *k != layers.page).collect()
}

/// Digging's page at that place (CSS pixels of the window), over Kaona's page:
/// it fills the overlay but for a margin on each side, so its size is the one
/// asked, smaller as well as bigger (a size asked of a widget is only its least,
/// and with margins on two sides it never shrank). Kept, for the overlay's next
/// sizes. Main thread.
pub fn place_embeds(layers: &Layers, x: i32, y: i32, width: i32, height: i32) {
    let at = (x.max(0), y.max(0), width.max(1), height.max(1));
    EMBED_AT.with(|cell| cell.set(Some(at)));
    set_margins(&layers.overlay, layers.overlay.allocated_width(), layers.overlay.allocated_height(), at);
}

fn set_margins(overlay: &gtk::Overlay, full_w: i32, full_h: i32, (x, y, width, height): (i32, i32, i32, i32)) {
    let kids = overlay.children();
    let page = kids.iter().find(|k| is_webview(k)).cloned();
    for embed in kids.into_iter().filter(|k| is_webview(k) && Some(k) != page.as_ref()) {
        let margins = (x, y, (full_w - x - width).max(0), (full_h - y - height).max(0));
        if (embed.margin_start(), embed.margin_top(), embed.margin_end(), embed.margin_bottom()) == margins {
            continue;
        }
        embed.set_margin_start(margins.0);
        embed.set_margin_top(margins.1);
        embed.set_margin_end(margins.2);
        embed.set_margin_bottom(margins.3);
    }
}
