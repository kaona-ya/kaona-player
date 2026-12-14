// The app's lists (<select>: language, theme, quality, layout, filters…) dressed as Kaona Kit 1.1.0's
// glass menu (KaonaMotion.select.enhance; HANDOFFS/24 §2.4, 27 Nov.). The native <select> stays in the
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
    dressed.add(el);
    return inst;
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
        try { el._kselect && el._kselect.destroy(); } catch { /* already gone */ }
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
