// The bar at the top of Kaolu Player on a computer, the parts Music and Video share (one drawing, sheet-bar.css):
//   sheetBrand      the app's icon and name; its small chevron opens « Musique | Vidéo »
//   sheetUnderline  the line under the page shown, which slides from one tab to the next
//   sheetSearch     a round button that widens to the left into a field
//   sheetReserve    the room the window's own buttons take at the end of the bar
// Each frame draws its bar in its own page, so the menu opens in the page the button is in: nothing here reaches the
// other frame, only the shell (window.parent.kaonaPlayer) to change mode.

const CHEVRON = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const line = (paths, size = 14) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const MODE_ICONS = {
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    video: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9.5h18M8 5l-1.8 4.5M13 5l-1.8 4.5M18 5l-1.8 4.5"/>',
};
const SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.9-3.9"/>';
const CLOSE = '<path d="M18 6 6 18M6 6l12 12"/>';

const make = (tag, cls, attrs = {}) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
    return el;
};

/** The shell around this frame, or null (the page opened alone). */
export function playerShell(win = typeof window !== 'undefined' ? window : null) {
    try { return win && win.parent !== win && win.parent.kaonaPlayer ? win.parent.kaonaPlayer : null; } catch { return null; }
}

/** The words of the menu, in the shell's language. */
export function modeWords(shell) {
    let s = {};
    try { s = (shell && typeof shell.strings === 'function' && shell.strings()) || {}; } catch { s = {}; }
    return { music: s.music || 'Music', video: s.video || 'Video', group: s.modeGroup || 'Kaolu Player' };
}

// ----- The name and its menu -----
let menu = null; // { el, btn }: the one open
export function closeModeMenu({ focus = false } = {}) {
    if (!menu) return;
    const { el, btn } = menu;
    menu = null;
    el.classList.remove('is-open');
    btn.setAttribute('aria-expanded', 'false');
    setTimeout(() => el.remove(), 240);
    if (focus) btn.focus();
}

function openModeMenu(btn, mode) {
    const shell = playerShell();
    const words = modeWords(shell);
    const el = make('div', 'ks-modes', { role: 'menu', 'aria-label': words.group });
    for (const m of ['music', 'video']) {
        const b = make('button', 'ks-modes__b' + (m === mode ? ' is-on' : ''), { type: 'button', role: 'menuitemradio', 'aria-checked': String(m === mode) });
        b.innerHTML = line(MODE_ICONS[m]);
        const s = make('span');
        s.textContent = words[m];
        b.append(s);
        b.addEventListener('click', () => { closeModeMenu(); if (shell && m !== mode) shell.setMode(m); });
        el.append(b);
    }
    el.addEventListener('keydown', (e) => {
        const all = [...el.children];
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(all.indexOf(document.activeElement) + 1) % all.length].focus(); }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeModeMenu({ focus: true }); }
        if (e.key === 'Tab') closeModeMenu();
    });
    document.body.append(el);
    // Under the name (its first letter on the menu's own words), or under the icon when the name has gone.
    const name = btn.querySelector('.ks-brand__name');
    const at = (name && name.offsetWidth ? name : btn).getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    const shift = name && name.offsetWidth ? 14 : 0;
    const x = rtl ? at.right + shift - el.offsetWidth : at.left - shift;
    el.style.left = Math.round(Math.max(8, Math.min(x, window.innerWidth - el.offsetWidth - 8))) + 'px';
    el.style.top = Math.round(btn.getBoundingClientRect().bottom + 3) + 'px';
    el.getBoundingClientRect();
    el.classList.add('is-open');
    btn.setAttribute('aria-expanded', 'true');
    menu = { el, btn };
}

let listening = false;
function listenOnce() {
    if (listening) return;
    listening = true;
    document.addEventListener('pointerdown', (e) => { if (menu && !menu.el.contains(e.target) && !menu.btn.contains(e.target)) closeModeMenu(); }, true);
    document.addEventListener('keydown', (e) => { if (menu && e.key === 'Escape') closeModeMenu({ focus: true }); });
    window.addEventListener('blur', () => closeModeMenu());
    window.addEventListener('resize', () => closeModeMenu());
    window.addEventListener('hashchange', () => closeModeMenu());
}

/** « Kaolu Player » as a button. `mode`: the frame's own. */
export function sheetBrand({ name, mode }) {
    listenOnce();
    const shell = playerShell();
    const words = modeWords(shell);
    const [first, ...rest] = String(name).split(' ');
    const btn = make('button', 'ks-brand', { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': `${name}, ${words[mode]}` });
    const label = make('span', 'ks-brand__name');
    const b = make('b');
    b.textContent = first;
    const light = make('span');
    light.textContent = rest.length ? ' ' + rest.join(' ') : '';
    label.append(b, light);
    const chevron = make('span', 'ks-brand__chev');
    chevron.innerHTML = CHEVRON;
    btn.append(make('span', 'brand__dot ks-brand__dot', { 'aria-hidden': 'true' }), label, chevron);
    btn.addEventListener('click', (e) => {
        if (menu) { closeModeMenu(); return; }
        openModeMenu(btn, mode);
        // Opened from the keyboard: the mode on screen is under the arrows at once.
        if (!e.detail && menu) menu.el.querySelector('.is-on').focus();
    });
    return btn;
}

// ----- The line under the page shown -----
/**
 * The line's place and the way it goes: 'none' for a first drawing, 'end' towards the end (its end leaves first, its
 * start catches up), 'start' the other way. `from`: its last place. Pure.
 */
export function underlineMove(from, to) {
    if (!from || !to) return 'none';
    if (Math.abs(from.left - to.left) < 1 && Math.abs(from.width - to.width) < 1) return 'none';
    return to.left > from.left ? 'end' : 'start';
}

/**
 * The line of one bar. `active()`: the tab of the page shown (or null). The bar may be drawn from scratch at each
 * change: the line is given back to the new one and slides from where it was.
 */
export function sheetUnderline() {
    const el = make('i', 'ks-ul is-still', { 'aria-hidden': 'true' });
    let last = null;
    return {
        el,
        place(nav, active) {
            if (!nav) return;
            if (el.parentNode !== nav) nav.append(el);
            const r = active && active.offsetParent ? active.getBoundingClientRect() : null;
            if (!r || !r.width) { el.classList.add('is-off'); last = null; return; }
            const n = nav.getBoundingClientRect();
            const pad = parseFloat(getComputedStyle(active).paddingLeft) || 0;
            const to = { left: r.left - n.left + pad, width: r.width - 2 * pad, end: n.right - r.right + pad };
            const move = underlineMove(last, to);
            const write = (p) => { el.style.left = p.left + 'px'; el.style.right = p.end + 'px'; };
            el.classList.remove('is-off');
            if (move === 'none') {
                // Placed again on its way (the bar is measured twice): it goes on, and is not put at the end at once.
                if (!last || el.classList.contains('is-still') || Math.abs(last.end - to.end) >= 1) { el.classList.add('is-still'); write(to); }
                last = to;
                return;
            }
            // From its last place in the new bar, then on its way.
            el.classList.add('is-still');
            write({ left: last.left, end: n.width - last.left - last.width });
            el.getBoundingClientRect();
            el.classList.remove('is-still');
            el.classList.toggle('is-back', move === 'start');
            write(to);
            last = to;
        },
    };
}

// ----- The search -----
/** How wide the field is, open: narrower with the bar. */
export const searchWidth = (view) => (view > 1330 ? 260 : 200);

/**
 * The search of one bar, kept from one drawing to the next (the words typed, the focus). `onOpen` shows the search
 * page, `onType` gives the words, `onClose` leaves; `onResize` lets the tabs fold for the room it takes.
 */
export function sheetSearch({ label, closeLabel, placeholder, onOpen, onType, onClose, onResize }) {
    const el = make('div', 'ks-search', { role: 'search' });
    const open = make('button', 'ks-search__go', { type: 'button' });
    open.innerHTML = line(SEARCH, 15);
    const input = make('input', 'ks-search__in', { type: 'text', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'search' });
    const shut = make('button', 'ks-search__x', { type: 'button' });
    shut.innerHTML = line(CLOSE, 14);
    el.append(open, input, shut);
    let on = false;
    const paint = () => {
        el.classList.toggle('is-open', on);
        for (const x of [input, shut]) x.tabIndex = on ? 0 : -1;
        input.placeholder = placeholder();
        input.setAttribute('aria-label', label());
        open.setAttribute('aria-label', label());
        if (on) open.removeAttribute('title'); else open.title = label();
        shut.setAttribute('aria-label', closeLabel());
        open.setAttribute('aria-expanded', String(on));
    };
    const set = (v, { focus = true } = {}) => {
        if (v !== on) {
            on = v;
            if (!on) { input.value = ''; input.blur(); }
            paint();
            if (onResize) onResize();
        }
        if (on && focus) { input.focus(); held = true; }
    };
    open.addEventListener('click', () => { if (on) { input.focus(); return; } set(true); if (onOpen) onOpen(); });
    shut.addEventListener('click', () => { set(false); if (onClose) onClose(); });
    input.addEventListener('input', () => { if (onType) onType(input.value, false); });
    input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); set(false); open.focus(); if (onClose) onClose(); }
        if (e.key === 'Enter') { e.preventDefault(); if (onType) onType(input.value, true); }
    });
    // The bar is drawn again under the field at each change of page: taken off the page, the field loses the focus
    // without having been left. `held`: it had it a moment ago.
    let held = false;
    input.addEventListener('focus', () => { held = true; });
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) held = false; }, 0));
    // Left empty for a click elsewhere: a round button again (kept open while its page is the one shown).
    let stays = false;
    document.addEventListener('pointerdown', (e) => { if (on && !stays && !input.value && !el.contains(e.target)) set(false, { focus: false }); });
    paint();
    return {
        el,
        isOpen: () => on,
        /** The words, unless they are being typed here. */
        sync(value) { if (document.activeElement !== input && input.value !== value) input.value = value; },
        value: () => input.value,
        input,
        /** Its page shown or left. */
        page(shown, { focus = false } = {}) { stays = shown; if (shown) set(true, { focus }); else set(false, { focus: false }); },
        relabel: paint,
        /** Put on a bar just drawn, the caret where it was. */
        mount(parent, before = null) {
            const caret = held && on ? [input.selectionStart, input.selectionEnd] : null;
            parent.insertBefore(el, before);
            if (caret) { input.focus({ preventScroll: true }); input.setSelectionRange(...caret); }
        },
        /** What the field still has to grow (or to give back) to reach its width. */
        growth() { return (on ? searchWidth(window.innerWidth) : 34) - el.getBoundingClientRect().width; },
    };
}

// ----- Menus taken off the bar (a right click, « Masquer »), kept on this device -----
const HIDDEN = 'kaona:barHidden:';
export const BAR_MENUS_EVENT = 'kaona:barMenus';
export function hiddenMenus(mode, store = typeof localStorage !== 'undefined' ? localStorage : null) {
    try { const v = JSON.parse((store && store.getItem(HIDDEN + mode)) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
export function setHiddenMenus(mode, list, store = typeof localStorage !== 'undefined' ? localStorage : null) {
    try { if (list.length) store.setItem(HIDDEN + mode, JSON.stringify([...new Set(list)])); else store.removeItem(HIDDEN + mode); } catch { /* private mode */ }
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(BAR_MENUS_EVENT));
}
/** Calls `run` when the list changes, here or in the other mode's page. */
export function onHiddenMenus(run) {
    window.addEventListener(BAR_MENUS_EVENT, run);
    window.addEventListener('storage', (e) => { if (!e.key || e.key.startsWith(HIDDEN)) run(); });
}

// ----- The window's buttons -----
/** Keeps `--ks-win` (the width of the window's own buttons) on <html>: the bar ends before them. */
export function sheetReserve(buttons) {
    const html = document.documentElement;
    const set = () => html.style.setProperty('--ks-win', Math.ceil(buttons.getBoundingClientRect().width) + 'px');
    set();
    if (typeof ResizeObserver === 'function') new ResizeObserver(set).observe(buttons);
}
