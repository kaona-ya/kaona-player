// Several things picked at once with the mouse: held a moment then dragged over its neighbours, or Ctrl (⌘) and Shift
// clicks. A drag started at once keeps what it did before (a song moved, or dropped on a playlist). Songs' rows take
// `holdToSelect` alone (views.js trackRows has the rest); albums and playlists take all of `multiSelect`: a right click
// on one of those picked speaks for all of them, Delete takes them away, Escape lets them go.

import './multi-select.css';

/** The tick on a picked card, drawn. */
function mark(el, on) {
    const was = el.querySelector(':scope > .pick-mark');
    if (!on) { if (was) was.remove(); return; }
    if (was) return;
    const m = document.createElement('span');
    m.className = 'pick-mark';
    m.setAttribute('aria-hidden', 'true');
    m.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m7.7 12.4 2.9 2.9 5.7-6.2"/></svg>';
    el.append(m);
}

export const HOLD_MS = 280;
const STILL_PX = 5;
const EDGE = 60;
const mouse = (e) => e.pointerType === 'mouse' && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;

const scrollerOf = (el) => {
    for (let n = el; n && n !== document.body; n = n.parentElement) {
        if (/(auto|scroll)/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 4) return n;
    }
    return document.scrollingElement || document.documentElement;
};

/** The items from `a` to `b`, both in, whatever their order. */
export function rangeOf(items, a, b) {
    const [i, j] = [items.indexOf(a), items.indexOf(b)].sort((x, y) => x - y);
    return i < 0 ? [] : items.slice(i, j + 1);
}

/** Held on an item of `box` (`item`: its selector), then dragged: `pick(items, first)` with those between the two. */
export function holdToSelect(box, { item, pick, skip = 'button.btn, .row__like, .row__more, a, input, select, .row__grip' }) {
    box.addEventListener('pointerdown', (e) => {
        if (!mouse(e)) return;
        const first = e.target.closest && e.target.closest(item);
        if (!first || !box.contains(first)) return;
        const inner = e.target.closest(skip);
        if (inner && first.contains(inner) && inner !== first) return;
        let held = false;
        let at = { x: e.clientX, y: e.clientY };
        let raf = 0;
        const choose = () => {
            const under = document.elementFromPoint(at.x, at.y);
            const last = under && under.closest && under.closest(item);
            const items = [...box.querySelectorAll(item)];
            if (last && box.contains(last)) pick(rangeOf(items, first, last), first);
        };
        const roll = () => {
            const s = scrollerOf(box);
            const page = s === document.scrollingElement || s === document.documentElement;
            const r = page ? { top: 0, bottom: window.innerHeight } : s.getBoundingClientRect();
            const v = at.y < r.top + EDGE ? -(r.top + EDGE - at.y) / 5 : at.y > r.bottom - EDGE ? (at.y - r.bottom + EDGE) / 5 : 0;
            if (v) { s.scrollTop += Math.max(-16, Math.min(16, v)); choose(); }
            raf = requestAnimationFrame(roll);
        };
        const timer = setTimeout(() => {
            held = true;
            document.documentElement.classList.add('is-picking');
            pick([first], first);
            raf = requestAnimationFrame(roll);
        }, HOLD_MS);
        const stop = (ev) => { ev.preventDefault(); ev.stopImmediatePropagation(); };
        const move = (ev) => {
            if (!held) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > STILL_PX) end(); return; }
            at = { x: ev.clientX, y: ev.clientY };
            stop(ev); // the row's own drag does not start
            choose();
        };
        const noDrag = (ev) => { if (held) stop(ev); };
        const up = () => {
            if (held) {
                // The click that ends it opens nothing.
                window.addEventListener('click', stop, { capture: true, once: true });
                setTimeout(() => window.removeEventListener('click', stop, true), 0);
            }
            end();
        };
        function end() {
            clearTimeout(timer);
            cancelAnimationFrame(raf);
            document.documentElement.classList.remove('is-picking');
            window.removeEventListener('pointermove', move, true);
            window.removeEventListener('pointerup', up, true);
            window.removeEventListener('pointercancel', end, true);
            window.removeEventListener('dragstart', noDrag, true);
            window.removeEventListener('blur', end);
        }
        window.addEventListener('pointermove', move, true);
        window.addEventListener('pointerup', up, true);
        window.addEventListener('pointercancel', end, true);
        window.addEventListener('dragstart', noDrag, true);
        window.addEventListener('blur', end);
    });
}

// What is picked, kept while the page stays the same: a page drawn again by itself (a server that answers late) loses nothing.
let kept = null;

/**
 * The cards of `box` picked together, on the page `name`. `keyOf(el)`: what a card stands for ('' : never picked). `menu(keys, at)`: the
 * menu of several; `remove(keys)`: Delete.
 */
export function multiSelect(box, { name, item, keyOf, menu, remove = null }) {
    const at = location.hash;
    if (!kept) window.addEventListener('hashchange', () => { kept = null; }, { once: true });
    const s = kept && kept.name === name && kept.at === at ? kept : (kept = { name, at, picked: new Set(), anchor: '', paint: null });
    const items = () => [...box.querySelectorAll(item)].filter((el) => keyOf(el));
    const paint = () => { for (const el of box.querySelectorAll(item)) { const on = s.picked.has(keyOf(el)); el.classList.toggle('is-picked', on); mark(el, on); if (on) el.setAttribute('aria-selected', 'true'); else el.removeAttribute('aria-selected'); } };
    s.paint = paint;
    const set = (keys) => { s.picked = new Set(keys.filter(Boolean)); s.paint(); };
    const clear = () => { if (s.picked.size) set([]); };
    const cardOf = (e) => { const el = e.target.closest && e.target.closest(item); return el && box.contains(el) && keyOf(el) ? el : null; };

    holdToSelect(box, { item, skip: 'a, input, select', pick: (els, first) => { s.anchor = keyOf(first); set(els.map(keyOf)); } });
    box.addEventListener('click', (e) => {
        const el = cardOf(e);
        if (!el || !(e.ctrlKey || e.metaKey || e.shiftKey || s.picked.size)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const from = e.shiftKey ? items().find((x) => keyOf(x) === s.anchor) : null;
        if (from) { set(rangeOf(items(), from, el).map(keyOf)); return; }
        const k = keyOf(el);
        if (s.picked.has(k)) s.picked.delete(k); else s.picked.add(k);
        s.anchor = k;
        s.paint();
    }, true);
    box.addEventListener('contextmenu', (e) => {
        const el = cardOf(e);
        if (!el || !s.picked.has(keyOf(el)) || s.picked.size < 2) { clear(); return; }
        e.preventDefault();
        e.stopImmediatePropagation();
        menu([...s.picked], { x: e.clientX, y: e.clientY });
    }, true);
    const gone = () => { if (box.isConnected || !box.dataset.shown) return false; document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onOut, true); return true; };
    const busy = () => !!document.querySelector('.asheet-wrap, .ask-veil, dialog[open], .pl-edit-wrap');
    function onKey(e) {
        if (gone() || !s.picked.size || !box.isConnected || busy()) return;
        if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); clear(); return; }
        if ((e.key === 'Delete' || e.key === 'Backspace') && remove) { e.preventDefault(); e.stopPropagation(); remove([...s.picked]); return; }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); set(items().map(keyOf)); }
    }
    // A press elsewhere than on a card (or the menu of those picked) lets them go.
    function onOut(e) { if (!gone() && s.picked.size && e.button === 0 && !cardOf(e) && !busy()) clear(); }
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onOut, true);
    setTimeout(() => { box.dataset.shown = '1'; }, 1000);
    if (s.picked.size) paint();
    return { clear };
}
