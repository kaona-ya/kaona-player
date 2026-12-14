// The sidebar's width, dragged by its right edge (desktop and wide windows);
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
    const label = () => {
        handle.setAttribute('aria-label', t('sideResize.label'));
        handle.title = t('sideResize.title');
    };
    label();
    onLangChange(label);
    root.append(handle);

    const save = (w) => { try { localStorage.setItem(KEY, String(clamp(w))); } catch { /* private mode */ } };
    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        const left = root.getBoundingClientRect().left;
        root.classList.add('is-resizing');
        let w = saved;
        const move = (ev) => { w = clamp(ev.clientX - left); set(w); };
        const up = () => {
            handle.removeEventListener('pointermove', move);
            handle.removeEventListener('pointerup', up);
            handle.removeEventListener('pointercancel', up);
            root.classList.remove('is-resizing');
            saved = w;
            save(w);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
    });
    handle.addEventListener('dblclick', () => { saved = DEFAULT; set(DEFAULT); save(DEFAULT); });
}
