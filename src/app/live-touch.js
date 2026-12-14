// A radio's tile on a touch screen (Lucas, 21 Nov., iPhone: « gérer ces radios en faisant un clic long ou un swipe
// pour choisir de la retirer ou de l'éditer »): held, its menu (live-view.js openRadioMenu, as a sheet); slid to
// the left, its two buttons behind it (Modifier, Masquer or Supprimer). A mouse keeps its right click.

import { h } from './dom.js';
import { haptic } from './mobile.js';

const HOLD_MS = 480;
const MOVE = 9; // px before a touch is a slide or a scroll, not a hold
const OPEN = 136; // px the tile slides to show its buttons
let opened = null; // the tile slid open (one at a time)

/** `wrap` holds `tile`; `actions`: [{ label, iconHtml, danger, onclick }] behind it; `onHold()`: the menu. */
export function attachRadioTouch(wrap, tile, { actions = [], onHold = null } = {}) {
    if (!wrap || !tile) return;
    // A mouse and a trackpad keep the right click (live-view.js).
    if (typeof matchMedia !== 'function' || !matchMedia('(pointer: coarse)').matches) return;
    const back = h('div', { class: 'live__acts', 'aria-hidden': 'true' },
        ...actions.map((a) => {
            const b = h('button', { type: 'button', class: 'live__act' + (a.danger ? ' is-danger' : ''), tabindex: '-1', 'aria-label': a.label,
                onclick: (e) => { e.stopPropagation(); close(); haptic(); a.onclick(); } });
            b.innerHTML = a.iconHtml || '';
            b.append(h('span', null, a.label));
            return b;
        }));
    wrap.prepend(back);
    wrap.classList.add('has-acts');

    let x0 = 0, y0 = 0, dx = 0, mode = '', holdTimer = 0, base = 0, pid = null, swallow = false;
    const set = (px, anim) => {
        tile.style.transition = anim ? 'transform .22s cubic-bezier(.32,.72,0,1)' : 'none';
        tile.style.transform = px ? `translateX(${px}px)` : '';
        back.classList.toggle('is-shown', px < -4);
    };
    function close() { if (opened === close) opened = null; set(0, true); wrap.classList.remove('is-open'); }
    function open() { if (opened && opened !== close) opened(); opened = close; set(-OPEN, true); wrap.classList.add('is-open'); }
    const clearHold = () => { if (holdTimer) { clearTimeout(holdTimer); holdTimer = 0; } };

    tile.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch' || !e.isPrimary) return;
        x0 = e.clientX; y0 = e.clientY; dx = 0; mode = ''; pid = e.pointerId;
        base = wrap.classList.contains('is-open') ? -OPEN : 0;
        clearHold();
        if (onHold) holdTimer = setTimeout(() => { holdTimer = 0; if (mode) return; mode = 'hold'; swallow = true; haptic('medium'); if (base) close(); onHold(); }, HOLD_MS);
    });
    tile.addEventListener('pointermove', (e) => {
        if (e.pointerId !== pid || mode === 'hold' || mode === 'scroll') return;
        const mx = e.clientX - x0;
        const my = e.clientY - y0;
        if (!mode) {
            if (Math.abs(mx) < MOVE && Math.abs(my) < MOVE) return;
            clearHold();
            mode = Math.abs(mx) > Math.abs(my) ? 'slide' : 'scroll';
            if (mode === 'scroll') return;
            try { tile.setPointerCapture(e.pointerId); } catch { /* gone */ }
        }
        dx = mx;
        const px = Math.max(-OPEN - 24, Math.min(0, base + dx));
        set(px, false);
    });
    const end = (e) => {
        if (e.pointerId !== pid) return;
        clearHold();
        pid = null;
        if (mode === 'slide') {
            swallow = true;
            const px = base + dx;
            if (px < -OPEN / 2) { if (!base) haptic('light'); open(); } else close();
        }
        mode = '';
    };
    tile.addEventListener('pointerup', end);
    tile.addEventListener('pointercancel', (e) => { if (e.pointerId !== pid) return; clearHold(); pid = null; if (mode === 'slide') close(); mode = ''; });
    // The click a hold or a slide ends with does not play the radio; a tap on a tile slid open closes it.
    tile.addEventListener('click', (e) => {
        if (swallow || wrap.classList.contains('is-open')) { e.preventDefault(); e.stopImmediatePropagation(); swallow = false; close(); }
    }, true);
    // iOS's own menu on a long press (copy, look up) does not come over the sheet.
    tile.addEventListener('contextmenu', (e) => { if (holdTimer || mode === 'hold') e.preventDefault(); });
}
