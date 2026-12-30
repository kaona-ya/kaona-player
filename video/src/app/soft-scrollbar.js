// La barre de défilement de la page sur la feuille de Kaolu Player : posée par-dessus, elle ne prend pas de place (une
// image va jusqu'au bord et suit le coin arrondi). Elle se montre pendant qu'on défile ou quand la souris vient au bord,
// puis s'efface. La molette, le clavier et le doigt défilent comme avant : elle ne fait que suivre, ou se tire.

import { h } from './dom.js';

const SHOWN_MS = 900;
const EDGE = 16; // px depuis le bord où la souris la montre
const MIN = 36;

/** La place du curseur : { size, at } dans un couloir de `lane` px. Pur (testé par scripts/check-soft-scrollbar.mjs). */
export function thumbOf({ lane, view, full, top }) {
    if (!(full > view + 1) || !(lane > 0)) return null;
    const size = Math.max(Math.min(MIN, lane), Math.round((lane * view) / full));
    const at = Math.round((lane - size) * Math.max(0, Math.min(1, top / (full - view))));
    return { size, at };
}

export function setupSoftScrollbar(box, { on = () => true } = {}) {
    const bar = h('div', { class: 'ks-soft', 'aria-hidden': 'true' }, h('i'));
    const thumb = bar.firstChild;
    document.body.append(bar);
    let timer = 0;
    let frame = 0;
    let drag = null;
    let t = null;
    const lay = () => {
        frame = 0;
        const r = box.getBoundingClientRect();
        const lane = r.height - 32;
        t = on() ? thumbOf({ lane, view: box.clientHeight, full: box.scrollHeight, top: box.scrollTop }) : null;
        bar.hidden = !t;
        if (!t) return;
        bar.style.top = `${Math.round(r.top + 16)}px`;
        bar.style.height = `${Math.round(lane)}px`;
        bar.style.left = `${Math.round(r.right - 14)}px`;
        thumb.style.height = `${t.size}px`;
        thumb.style.transform = `translateY(${t.at}px)`;
    };
    const soon = () => { if (!frame) frame = requestAnimationFrame(lay); };
    const show = () => {
        soon();
        bar.classList.add('is-on');
        clearTimeout(timer);
        timer = setTimeout(() => { if (!drag && !bar.matches(':hover')) bar.classList.remove('is-on'); else show(); }, SHOWN_MS);
    };
    box.addEventListener('scroll', show, { passive: true });
    box.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'touch' && box.getBoundingClientRect().right - e.clientX < EDGE) show();
    }, { passive: true });
    thumb.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        lay();
        drag = { y: e.clientY, top: box.scrollTop };
        try { thumb.setPointerCapture(e.pointerId); } catch { /* le pointeur est parti */ }
        bar.classList.add('is-held');
    });
    thumb.addEventListener('pointermove', (e) => {
        if (!drag || !t) return;
        const lane = bar.clientHeight - t.size;
        if (lane > 0) box.scrollTo({ top: drag.top + ((e.clientY - drag.y) / lane) * (box.scrollHeight - box.clientHeight), behavior: 'instant' });
    });
    const drop = () => { drag = null; bar.classList.remove('is-held'); show(); };
    thumb.addEventListener('pointerup', drop);
    thumb.addEventListener('pointercancel', drop);
    // Sur le couloir, la molette défile la page qui est dessous.
    bar.addEventListener('wheel', (e) => { box.scrollTop += e.deltaY; }, { passive: true });
    if (typeof ResizeObserver === 'function') new ResizeObserver(soon).observe(box);
    return { lay: soon };
}
