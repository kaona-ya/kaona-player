// The sidebar's width, set by its right edge (desktop and wide windows): dragged, or moved with the arrows;
// a double click puts it back. Kept on this device only.

import { t, onLangChange } from './i18n.js';

const KEY = 'kaona:side-width';
const MIN = 180;
const MAX = 440;
// 256 since 8 Dec. (was 236): playlist and radio names fit without being cut (suite standard).
const DEFAULT = 256;

const clamp = (w) => Math.max(MIN, Math.min(MAX, Math.round(w)));

export function setupSideResize(root) {
    if (!root) return;
    const set = (w) => root.style.setProperty('--side-w', clamp(w) + 'px');
    let saved = DEFAULT;
    try { saved = Number(localStorage.getItem(KEY)) || DEFAULT; } catch { /* private mode */ }
    set(saved);

    const handle = document.createElement('div');
    handle.className = 'side-resize';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    const label = () => handle.setAttribute('aria-label', t('sideResize.label'));
    label();
    onLangChange(label);
    root.append(handle);

    const save = (w) => { try { localStorage.setItem(KEY, String(clamp(w))); } catch { /* private mode */ } };
    bindEdgeResize(handle, {
        host: root,
        limits: () => ({ min: MIN, max: MAX }),
        grows: () => (mirrored() ? -1 : 1),
        apply: set,
        keep: save,
        reset: () => { saved = DEFAULT; set(DEFAULT); save(DEFAULT); },
        current: () => saved,
        remember: (w) => { saved = w; },
    });
}

/** The page mirrored (Arabic): a panel's edge is on its other side. */
export const mirrored = () => document.documentElement.dir === 'rtl';

/** The width a key asks for, or null: the arrows move the edge (`grows`: 1 when it widens to the right, -1 to the
    left), Home and End go to the narrowest and the widest. */
export function widthForKey(key, { width, min, max, grows = 1, far = false }) {
    if (key === 'Home') return min;
    if (key === 'End') return max;
    const way = { ArrowRight: 1, ArrowLeft: -1 }[key];
    return way ? Math.max(min, Math.min(max, width + way * grows * (far ? 48 : 16))) : null;
}

// The edge of a side panel (the sidebar's, the right panel's): dragged with a mouse or moved with the arrows, its
// width is set as it moves and kept on release; a double click puts the default back. `limits()`: { min, max },
// which may follow the window; `grows()`: 1 when the panel widens to the right, -1 to the left. The edge itself draws
// nothing: the cursor says it.
export function bindEdgeResize(handle, { limits, grows, apply, keep, reset, current, remember, activeClass = 'is-resizing', host }) {
    const fit = (w) => { const { min, max } = limits(); return Math.max(min, Math.min(max, Math.round(w))); };
    const tell = () => {
        const { min, max } = limits();
        for (const [k, v] of [['min', min], ['max', max], ['now', fit(current())]]) handle.setAttribute('aria-value' + k, String(v));
    };
    const set = (w) => { apply(w); remember(w); keep(w); tell(); };
    handle.tabIndex = 0;
    handle.addEventListener('focus', tell);
    handle.addEventListener('keydown', (e) => {
        const w = widthForKey(e.key, { ...limits(), width: fit(current()), grows: grows(), far: e.shiftKey });
        if (w === null) return;
        e.preventDefault();
        e.stopPropagation();
        set(w);
    });
    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        // From where the edge was held: a press alone moves nothing.
        const from = e.clientX, width = fit(current()), way = grows();
        let w = null;
        host.classList.add(activeClass);
        const move = (ev) => {
            if (!(ev.buttons & 1)) { end(); return; } // released out of the window
            if (w === null && ev.clientX === from) return;
            w = fit(width + (ev.clientX - from) * way);
            apply(w);
        };
        const end = () => {
            for (const [type, fn] of on) handle.removeEventListener(type, fn);
            host.classList.remove(activeClass);
            if (w !== null) set(w);
        };
        const on = [['pointermove', move], ['pointerup', end], ['pointercancel', end], ['lostpointercapture', end]];
        for (const [type, fn] of on) handle.addEventListener(type, fn);
    });
    handle.addEventListener('dblclick', () => { reset(); tell(); });
    tell();
}
