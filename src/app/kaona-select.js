// The app's lists (<select>: language, theme, quality, layout, filters…) dressed as Kaona Kit 1.1.0's
// glass menu (KaonaMotion.select.enhance; hand-over note 24 §2.4, 27 Nov.). The native <select> stays in the
// page, hidden: its value, its `change` listeners and the code that reads it do not change.
//
// - One pass at start, then a MutationObserver: pages, sheets and dialogs are drawn anew all the time,
//   so a list is dressed once it is in the page (enhance needs its parent), and the kit's menu is
//   destroyed when its list leaves the page (each one listens on the document).
// - Options added or removed, `disabled` changed: the menu follows. A value set by code (no `change`
//   event) is read again when the menu opens, and syncSelect(el) redraws it at once.
// - Not on Google TV (isAndroidTv(), never platform.mobile): tv.js opens its own list for a <select>.
// - Not the invisible lists laid over a button (.k-sleepbtn__select), nor a list marked data-native.
// - The kit's hover/click sounds go through playUiSound (kaona-kit.js guardKitSounds).
// - No rAF, no timer at rest: the observer only wakes up when the page changes.
// - While open, the menu is moved into a layer at the root of the page (`portal`), over the place it
//   had: an ancestor with a backdrop-filter or an overflow would otherwise keep its blur from seeing
//   the page behind, or cut it (suite-look.css). Closed, it goes back into its list.

import { isAndroidTv } from './tv.js';

const SKIP = '.k-sleepbtn__select, [data-native], [multiple], [size]:not([size="0"]):not([size="1"])';
const dressed = new Set();
let observer = null;

function kit() {
    const m = typeof globalThis !== 'undefined' ? globalThis.KaonaMotion : null;
    return m && m.select && typeof m.select.enhance === 'function' ? m.select : null;
}

/** True when this <select> should keep its native look. */
export function keepsNative(el) {
    if (!el || el.nodeName !== 'SELECT') return true;
    if (!el.parentNode || !el.isConnected) return true;
    try { if (el.matches(SKIP)) return true; } catch { return true; }
    return false;
}

/** The label the menu's button reads out: the list's own, else the text of its <label>. */
function labelOf(el) {
    const own = el.getAttribute('aria-label') || el.getAttribute('title');
    if (own) return own;
    const lab = el.closest('label');
    if (lab) {
        const span = lab.querySelector(':scope > span');
        const text = (span || lab).textContent || '';
        return text.trim().slice(0, 80);
    }
    return '';
}

function dress(el) {
    const api = kit();
    if (!api || el._kselect || keepsNative(el)) return el._kselect || null;
    const inst = api.enhance(el, {
        label: labelOf(el),
        // The native list's classes go on the menu's root (the page's layout rules keep their hold).
        className: 'k-sel' + (el.className ? ' ' + String(el.className).split(/\s+/).filter(Boolean).map((c) => 'k-sel--' + c).join(' ') : ''),
        align: getComputedStyle(el).direction === 'rtl' ? 'right' : undefined,
    });
    if (!inst) return null;
    // A width given to the list itself (style="max-width: 340px") stays the menu's.
    if (el.style && el.style.maxWidth) inst.el.style.maxWidth = el.style.maxWidth;
    const btn = inst.el.querySelector('.kselect__btn');
    if (btn) {
        if (el.title) btn.title = el.title;
        // A value set by code since (no `change`): read again just before the menu opens.
        const fresh = () => { if (inst.getValue() !== el.value || inst.el.querySelectorAll('.kselect__opt').length !== el.options.length) inst.refresh(); };
        btn.addEventListener('pointerdown', fresh, true);
        btn.addEventListener('keydown', fresh, true);
    }
    portal(inst.el);
    dressed.add(el);
    return inst;
}

/** The layer at the root that holds the open menus: the page's own, or an open dialog's (its top layer
 *  is above the page). */
function layerFor(root) {
    const dialog = root.closest('dialog[open]');
    const host = dialog || document.body;
    let layer = host.querySelector(':scope > .k-layer');
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'k-layer';
        host.append(layer);
    }
    return layer;
}

/** Follows the kit's menu (`.kselect.is-open`, `[hidden]`): open, it moves into the root layer, in a
 *  box that keeps the list's classes (the kit's rules still place and draw it) and its place on screen;
 *  hidden again, it goes back. */
function portal(root) {
    const menu = root.querySelector('.kselect__menu');
    if (!menu || typeof MutationObserver !== 'function') return;
    let box = null;
    const place = () => {
        if (!box) return;
        const r = root.getBoundingClientRect();
        box.style.left = r.left + 'px';
        box.style.top = r.top + 'px';
        box.style.width = r.width + 'px';
        box.style.height = r.height + 'px';
        // Inside a dialog drawn with a transform, `fixed` counts from the dialog: correct by the gap.
        const b = box.getBoundingClientRect();
        if (Math.abs(b.left - r.left) > 0.5 || Math.abs(b.top - r.top) > 0.5) {
            box.style.left = (2 * r.left - b.left) + 'px';
            box.style.top = (2 * r.top - b.top) + 'px';
        }
    };
    const mirror = () => { if (box) box.className = root.className + ' k-layer__sel'; };
    const mount = () => {
        if (!box) {
            box = document.createElement('div');
            // A press inside the menu is not a press outside the list (the kit closes it on those).
            box.addEventListener('pointerdown', (e) => e.stopPropagation());
        }
        const focused = menu.contains(document.activeElement) ? document.activeElement : null;
        mirror();
        layerFor(root).append(box);
        box.append(menu);
        place();
        if (focused) focused.focus({ preventScroll: true });
        window.addEventListener('scroll', place, true);
        window.addEventListener('resize', place);
    };
    const unmount = () => {
        window.removeEventListener('scroll', place, true);
        window.removeEventListener('resize', place);
        if (root.isConnected) root.append(menu); else menu.remove();
        if (box) box.remove();
    };
    new MutationObserver(() => {
        if (root.classList.contains('is-open') && menu.parentNode !== box) mount();
        else mirror();
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
    new MutationObserver(() => {
        if (menu.hidden && box && menu.parentNode === box) unmount();
    }).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
}

/** Redraws the glass menu of a list whose value or options code changed without a `change` event. */
export function syncSelect(el) {
    if (!el || !el._kselect) return;
    el._kselect.refresh();
    const btn = el._kselect.el.querySelector('.kselect__btn');
    if (btn) btn.disabled = !!el.disabled;
}

/** Dresses every list under `root` (the whole page by default). */
export function enhanceSelects(root = typeof document !== 'undefined' ? document : null) {
    if (!root || !kit() || isAndroidTv()) return 0;
    let n = 0;
    for (const el of root.querySelectorAll('select')) if (!el._kselect && dress(el)) n++;
    return n;
}

function sweep() {
    for (const el of [...dressed]) {
        if (el.isConnected) continue;
        dressed.delete(el);
        try {
            const menuEl = el._kselect && document.getElementById(el._kselect.el.querySelector('.kselect__btn')?.getAttribute('aria-controls') || '');
            if (menuEl && menuEl.parentNode && menuEl.parentNode.classList.contains('k-layer__sel')) menuEl.parentNode.remove();
            el._kselect && el._kselect.destroy();
        } catch { /* already gone */ }
    }
}

let pending = false;
function schedule() {
    if (pending) return;
    pending = true;
    // One pass for a burst of changes (a page drawn is hundreds of insertions), after them.
    queueMicrotask(() => {
        pending = false;
        sweep();
        enhanceSelects(document);
    });
}

/** At start (main.js), once the kit is loaded. Returns a function that stops it. */
export function installSelects() {
    if (observer || typeof document === 'undefined' || typeof MutationObserver !== 'function') return () => {};
    if (!kit() || isAndroidTv()) return () => {};
    enhanceSelects(document);
    observer = new MutationObserver((records) => {
        let structural = false;
        for (const r of records) {
            if (r.type === 'attributes') {
                if (r.target.nodeName === 'SELECT' && r.target._kselect) syncSelect(r.target);
                continue;
            }
            const t = r.target;
            // Options of a dressed list changed.
            const sel = t.nodeName === 'SELECT' ? t : t.nodeName === 'OPTGROUP' ? t.parentNode : null;
            if (sel && sel._kselect) { sel._kselect.refresh(); continue; }
            if (structural) continue;
            for (const n of r.addedNodes) if (n.nodeType === 1) { structural = true; break; }
            if (!structural && dressed.size) for (const n of r.removedNodes) if (n.nodeType === 1) { structural = true; break; }
        }
        if (structural) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    return () => { if (observer) observer.disconnect(); observer = null; };
}
