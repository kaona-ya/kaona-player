// Inside Kaolu Player: say to the shell when something covers this page, so
// that its « Musique | Vidéo » pill (drawn above this frame, player/shell.js)
// goes away under it. Lucas, 13 nov.: « juste par dessus file on voit la
// pilule musique et vidéo. Je pense que c'est peut-être pas pertinent
// d'afficher cette pilule par-dessus. »
//
// Nothing is counted (no « opened » and « closed » to keep in step): the
// answer is read from the page each time its classes or its layers change, so
// a screen closed by a drag, by Escape, by a route or by a tab cannot leave
// the pill hidden.

// The « now playing » screen (this device's, another device's), a sheet of
// actions (mobile.js openActionSheet), a dialog (dialog.sheet, shown with
// showModal), a question (dialog.js), the drawer (app.js setMenu). And what takes the whole window behind a veil
// (Lucas, 21 Nov.: « la pilule Musique | Vidéo reste visible par-dessus » a cover opened large): the cover in the
// middle of the window (cover-zoom.js), the keyboard shortcuts and the command palette (.keys-veil). Each is in
// the page only while it shows.
export const COVER_SELECTOR = [
    '.mp-npfs.is-on',
    '.k-rnp.is-on',
    '.asheet-wrap.is-on',
    '.pset-sheet-wrap.is-on',
    'dialog[open]',
    '.ask-veil',
    '#kaona.is-menu-open',
    // The messages on a phone (inbox.js): full screen.
    '.kinbox.is-open.is-full',
    '.k-czoom',
    '.keys-veil',
].join(', ');

export function isCovered(doc) {
    try { return !!doc.querySelector(COVER_SELECTOR); } catch { return false; }
}

// `shell()` gives window.parent.kaonaPlayer or null, asked each time: this
// frame can start before the shell's module has run (frame-boot.js).
export function watchCover({ doc = document, win = window, shell } = {}) {
    if (typeof win.MutationObserver !== 'function' || !doc.body) return () => {};
    let said = null;
    let queued = false;
    const tell = () => {
        queued = false;
        const on = isCovered(doc);
        // The shell reads this when it wires the frame (after our first word, or before it).
        win.__kaonaCovered = on;
        if (on === said) return;
        try {
            const s = shell();
            if (s && typeof s.setCovered === 'function') { s.setCovered('music', on); said = on; }
        } catch { /* no shell above: Kaona Music alone */ }
    };
    // One look per burst of changes (a list that fills changes hundreds of nodes).
    const later = () => { if (!queued) { queued = true; Promise.resolve().then(tell); } };
    const watch = new win.MutationObserver(later);
    watch.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open'] });
    tell();
    return () => watch.disconnect();
}

// ----- A system webview laid on this page (mydiscover-view.js) -----
// It is above every layer of the page: a menu, a dialog or a panel opened over its place would show behind it.

const MARGIN = 8; // a shadow or a border over the edge does not count

/** Does a layer of the page (a child of <body>, the app itself aside) lie over `rect` { x, y, width, height }? */
export function layerOver(doc, rect, style = (el) => getComputedStyle(el)) {
    if (!rect || !doc || !doc.body) return false;
    const over = (el) => {
        const r = el.getBoundingClientRect();
        return Math.min(r.right, rect.x + rect.width) - Math.max(r.left, rect.x) > MARGIN
            && Math.min(r.bottom, rect.y + rect.height) - Math.max(r.top, rect.y) > MARGIN;
    };
    for (const el of doc.body.children) {
        if (el.id === 'kaona' || /^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName)) continue;
        // A message, a pill or a badge that stays in a corner (a listening session), the narrow rail: the page stays.
        if (el.classList.contains('toast') || /^(status|navigation)$/.test(el.getAttribute('role') || '') || el.getAttribute('aria-hidden') === 'true' || el.tagName === 'NAV') continue;
        const c = style(el);
        if (c.display === 'none' || c.visibility === 'hidden' || c.pointerEvents === 'none') continue;
        // A holder with no size of its own: what it holds.
        const box = el.getBoundingClientRect();
        if (box.width && box.height ? over(el) : [...el.children].some(over)) return true;
    }
    return false;
}

const SETTLE_MS = 400; // a panel that slides in, the page that makes room for it

/** `said(true | false)` each time a layer comes over the place or leaves it. Returns { look, end }. */
export function watchLayers({ doc = document, win = window, place, said }) {
    if (typeof win.MutationObserver !== 'function' || !doc.body) return { look() {}, end() {} };
    let on = false;
    let settle = 0;
    let queued = false;
    let ended = false;
    const look = () => {
        queued = false;
        if (ended) return;
        const now = layerOver(doc, place());
        if (now !== on) { on = now; said(on); }
    };
    // On the next frame, once a burst of changes is laid out, then once its transitions are over.
    const later = () => {
        if (!queued) { queued = true; win.requestAnimationFrame(look); }
        clearTimeout(settle);
        settle = setTimeout(look, SETTLE_MS);
    };
    const layers = new win.MutationObserver(later);
    // The layers only (body's children, shown or hidden by a class), never the app's own tree.
    layers.observe(doc.body, { childList: true });
    const each = new win.MutationObserver(later);
    const follow = () => {
        each.disconnect();
        for (const el of doc.body.children) if (el.id !== 'kaona') each.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'open', 'hidden'] });
    };
    const list = new win.MutationObserver(follow);
    list.observe(doc.body, { childList: true });
    follow();
    later();
    return { look: later, end() { ended = true; clearTimeout(settle); layers.disconnect(); each.disconnect(); list.disconnect(); } };
}
