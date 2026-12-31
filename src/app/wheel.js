// A wheel of choices (Réglages: the language, the theme): closed, a button that names the choice; open, its neighbours
// turn on a dial, by the wheel, a drag, the arrows or the first letters. A click outside keeps what it shows, Escape
// takes it back. `touch`: a phone's, small beside its name, the row's whole width once open.

import { h } from './dom.js';

const ROW = 48; // px between two choices
const R = 170; // the dial's radius
const RT = 196; // its marks
const STEP = ROW / R * 180 / Math.PI; // degrees between two choices
const PER = 4; // marks per choice
const OPEN_H = 264;

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
/** The words typed against the names: no accent, no case. */
export const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** The choice that answers the letters typed: by its name, then by its other name; -1 when none does. */
export function typedChoice(items, typed) {
    const w = plain(typed);
    if (!w) return -1;
    const by = (key) => items.findIndex((o) => plain(o[key]).startsWith(w));
    const n = by('name');
    return n >= 0 ? n : by('alt');
}
/** Where the open wheel's top goes, from its button's: centred on it, inside the page. */
export function openTop({ top, height }, { top: pageTop, bottom: pageBottom }) {
    return clamp(top + height / 2 - OPEN_H / 2, pageTop + 10, Math.max(pageTop + 10, pageBottom - OPEN_H - 10)) - top;
}

const SVG = 'http://www.w3.org/2000/svg';
function dialMarks() {
    const svg = document.createElementNS(SVG, 'svg');
    for (const [k, v] of [['class', 'kwh__dial'], ['width', '1'], ['height', '1'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
    const g = document.createElementNS(SVG, 'g');
    const count = Math.round(360 / (STEP / PER));
    for (let k = 0; k < count; k += 1) {
        const a = k * STEP / PER * Math.PI / 180;
        const at = (r) => `${(-Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
        const p = document.createElementNS(SVG, 'path');
        p.setAttribute('d', `M${at(RT - (k % PER ? 5 : 9))}L${at(RT)}`);
        if (!(k % PER)) p.setAttribute('class', 'is-main');
        g.append(p);
    }
    svg.append(g);
    return [svg, g];
}

let ids = 0;
/**
 * @param {{ label: string, items: Array<{ art: Node, name: string, note?: string, alt?: string }>, index: number,
 *           touch?: boolean, onTick?: (n: number) => void, onDone: (n: number, before: number) => void }} o
 */
export function wheel({ label, items, index = 0, touch = false, onTick = null, onDone }) {
    const id = 'kwh' + (ids += 1) + '-';
    const last = items.length - 1;
    const rows = items.map((o, n) => h('div', { class: 'kwh__it', role: 'option', id: id + n }, o.art, h('span', null, o.name), o.note ? h('em', null, o.note) : null));
    const [dial, marks] = dialMarks();
    const box = h('div', { class: 'kwh', tabindex: '0', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label },
        h('div', { class: 'kwh__fade' }, h('div', { class: 'kwh__mid' }, h('div', { class: 'kwh__hl' }), dial, h('div', { role: 'listbox', 'aria-label': label }, ...rows))),
        h('div', { class: 'kwh__mid' }, h('div', { class: 'kwh__arrow' })));
    const slot = h('div', { class: 'kwh-slot' + (touch ? ' kwh-slot--touch' : '') }, box);
    const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

    let cur = clamp(index, 0, last);
    let pos = cur; let target = cur; let speed = 0; let open = false; let drag = null; let frame = 0; let lastT = 0; let closing = false; let shown = cur;
    let typed = ''; let typedAt = 0; let fresh = false; let pushed = 0; let pushedAt = 0;

    function draw() {
        const n = clamp(Math.round(pos), 0, last);
        rows.forEach((el, k) => {
            const y = (k - pos) * ROW;
            const far = Math.abs(y);
            el.style.visibility = far < R ? 'visible' : 'hidden';
            if (far < R) el.style.transform = `translate(${(R - Math.sqrt(R * R - y * y)).toFixed(2)}px, ${y.toFixed(2)}px)`;
            el.style.opacity = clamp(1 - far / ROW * 0.36, 0.06, 1).toFixed(3);
            el.classList.toggle('is-cur', k === n);
            el.setAttribute('aria-selected', String(k === n));
        });
        marks.setAttribute('transform', `translate(${54 + R} 0) rotate(${(pos * STEP).toFixed(3)})`);
        box.setAttribute('aria-activedescendant', id + n);
        if (n !== shown) { shown = n; if (open && onTick) onTick(n); }
    }
    function loop(now) {
        const dt = Math.min(0.032, (now - lastT) / 1000 || 0.016);
        lastT = now;
        if (!drag) {
            speed += (-190 * (pos - target) - 25 * speed) * dt;
            pos += speed * dt;
            if (still() || (Math.abs(pos - target) < 0.002 && Math.abs(speed) < 0.02)) { pos = target; speed = 0; }
        }
        draw();
        if (box.isConnected && (drag || pos !== target)) frame = requestAnimationFrame(loop);
        else { frame = 0; if (closing) shut(true); }
    }
    const run = () => { if (!frame) { lastT = performance.now(); frame = requestAnimationFrame(loop); } };
    const to = (n) => { target = clamp(n, 0, last); run(); };
    const outside = (e) => { if (!box.contains(e.target)) shut(true); };
    function show() {
        open = true; closing = false;
        pos = target = shown = cur;
        const page = slot.closest('.kaona__main');
        const at = page ? page.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
        if (touch) {
            // Between the tabs held at the top and the bars at the bottom, which the page's own padding clears.
            const tabs = document.querySelector('.kp-set-head');
            box.style.setProperty('--rw', slot.closest('.kset__row').getBoundingClientRect().width + 'px');
            box.style.setProperty('--top', openTop(slot.getBoundingClientRect(), {
                top: Math.max(at.top, tabs ? tabs.getBoundingClientRect().bottom : 0),
                bottom: at.bottom - (page ? parseFloat(getComputedStyle(page).paddingBottom) || 0 : 0),
            }) + 'px');
        } else box.style.setProperty('--top', openTop(slot.getBoundingClientRect(), at) + 'px');
        box.classList.add('is-open', 'is-over');
        box.setAttribute('aria-expanded', 'true');
        document.addEventListener('pointerdown', outside);
        draw();
    }
    function shut(keep) {
        if (!open) return;
        const before = cur;
        closing = false; open = false;
        if (keep) cur = clamp(Math.round(target), 0, last);
        pos = target = cur; speed = 0;
        draw();
        box.classList.remove('is-open');
        box.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside);
        setTimeout(() => { if (!open) box.classList.remove('is-over'); }, 430);
        onDone(cur, before);
    }

    box.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        if (!open) { fresh = true; return; }
        fresh = false;
        box.setPointerCapture(e.pointerId);
        closing = false;
        drag = { y: e.clientY, from: pos, moved: false, ly: e.clientY, lt: e.timeStamp, v: 0 };
        box.classList.add('is-drag');
        run();
    });
    box.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const d = e.clientY - drag.y;
        if (Math.abs(d) > 4) drag.moved = true;
        if (!drag.moved) return;
        let p = drag.from - d / ROW;
        if (p < 0) p *= 0.35;
        if (p > last) p = last + (p - last) * 0.35;
        pos = p;
        const dt = e.timeStamp - drag.lt;
        if (dt > 0) { drag.v = 0.6 * drag.v + 0.4 * (-(e.clientY - drag.ly) / ROW / dt * 1000); drag.ly = e.clientY; drag.lt = e.timeStamp; }
    });
    const up = (e) => {
        if (!drag) return;
        const d = drag;
        drag = null;
        box.classList.remove('is-drag');
        if (d.moved) { speed = e.timeStamp - d.lt > 80 ? 0 : clamp(d.v, -22, 22); to(Math.round(pos + speed * 0.16)); return; }
        const r = box.getBoundingClientRect();
        const n = Math.round(pos) + Math.round((e.clientY - r.top - r.height / 2) / ROW);
        if (n >= 0 && n <= last) { closing = true; to(n); } else to(Math.round(pos));
    };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    box.addEventListener('click', () => { if (fresh && !open) show(); fresh = false; });
    box.addEventListener('wheel', (e) => {
        if (!open) return;
        e.preventDefault();
        closing = false;
        const d = e.deltaMode ? e.deltaY * 33 : e.deltaY;
        if (Math.abs(d) >= 60) { to(Math.round(target) + Math.sign(d)); return; }
        pushed += d;
        if (Math.abs(pushed) > 28) { to(Math.round(target) + Math.sign(pushed)); pushed = 0; }
        clearTimeout(pushedAt);
        pushedAt = setTimeout(() => { pushed = 0; }, 160);
    }, { passive: false });
    box.addEventListener('keydown', (e) => {
        const k = e.key;
        if (!open) {
            if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(k)) { e.preventDefault(); e.stopPropagation(); show(); }
            return;
        }
        const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 4, PageUp: -4 }[k];
        if (by) to(Math.round(target) + by);
        else if (k === 'Home') to(0);
        else if (k === 'End') to(last);
        else if (k === 'Enter' || k === ' ') shut(true);
        else if (k === 'Escape') shut(false);
        else if (k === 'Tab') { shut(true); return; }
        else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
            typed += k;
            clearTimeout(typedAt);
            typedAt = setTimeout(() => { typed = ''; }, 800);
            const n = typedChoice(items, typed);
            if (n >= 0) to(n);
        } else return;
        e.preventDefault();
        e.stopPropagation();
    });
    draw();
    return slot;
}
