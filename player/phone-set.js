// Réglages on a phone, the same lines in Kaona Music and in Kaona Video: a list becomes a line that says its value
// under its name and opens a sheet from the bottom, a long part is shut under its name with its state in sight. Each app
// gives its own controls, with their listeners: nothing here reads nor writes a setting. Style: phone-set.css.

const ICONS = {
    pick: '<path d="m8 9.5 4-4 4 4M8 14.5l4 4 4-4"/>',
    fold: '<path d="m5.5 9.5 6.5 6.5 6.5-6.5"/>',
    go: '<path d="m9.5 5.5 6.5 6.5-6.5 6.5"/>',
    tick: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    cloud: '<path d="M7.5 18.5h9.8a3.7 3.7 0 0 0 .6-7.35A5.6 5.6 0 0 0 7.1 9.9a4.3 4.3 0 0 0 .4 8.6z"/>',
    subs: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.6"/><path d="M7 14.5h5M14.5 14.5H17M7 11h2.5"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.6"/><path d="m4 16 4.5-4.5 4 4 2.5-2.5 5 4.5M15.5 9.2h.01"/>',
    film: '<rect x="4" y="4.5" width="16" height="15" rx="2.4"/><path d="M8 4.5v15M16 4.5v15M4 9.5h4M4 14.5h4M16 9.5h4M16 14.5h4"/>',
    phone: '<rect x="7" y="3" width="10" height="18" rx="2.6"/><path d="M11 18h2"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    down: '<path d="M12 4v11M7.5 11 12 15.5 16.5 11M5 19.5h14"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.6"/><path d="M15.5 5.6A2 2 0 0 0 13.6 4.5H6.5a2 2 0 0 0-2 2v7.1a2 2 0 0 0 1.1 1.9"/>',
    server: '<rect x="4" y="4.5" width="16" height="6.5" rx="2"/><rect x="4" y="13" width="16" height="6.5" rx="2"/><path d="M7.5 7.8h.01M7.5 16.2h.01"/>',
};

/** A phone or a tablet inside Kaolu Player, as frame-boot.js said it before the app started. */
export function onPhoneSettings(doc = typeof document === 'undefined' ? null : document) {
    return !!(doc && doc.documentElement && doc.documentElement.dataset && doc.documentElement.dataset.kpPhone === '1');
}

const flat = (list) => list.flat(9).filter((x) => x !== null && x !== undefined && x !== false && x !== '');
export function el(tag, cls, ...kids) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    node.append(...flat(kids));
    return node;
}
export function setIcon(name, size = 17, width = 1.8, cls = '') {
    const box = el('span', 'pset__ico' + (cls ? ' ' + cls : ''));
    box.setAttribute('aria-hidden', 'true');
    box.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ''}</svg>`;
    return box;
}
const words = (node) => String((node && node.textContent) || '').replace(/\s+/g, ' ').trim();
const small = (note) => (typeof note === 'string' ? (note ? el('small', '', note) : null) : note || null);
const texts = (name, ...under) => el('span', 'kset__txt', el('b', '', name), ...under);
const button = (cls, run, ...kids) => {
    const b = el('button', cls, ...kids);
    b.type = 'button';
    if (run) b.addEventListener('click', run);
    return b;
};

// ----- Cards, lines -----------------------------------------------------------------------------------------

export const card = (...rows) => { const live = flat(rows); return live.length ? el('section', 'kset__card', ...live) : null; };
export function group(icon, name, ...cards) {
    const live = flat(cards);
    return live.length ? [el('h2', 'kset__h', setIcon(icon, 16, 1.7), el('span', '', name)), ...live] : [];
}
/** A line to read: its name, its note, what is at its end. */
export function info(name, note, ...end) {
    const live = flat(end);
    return el('div', 'kset__row', texts(name, small(note)), live.length ? el('span', 'kset__ctl', ...live) : null);
}
/** A line that leads elsewhere. */
export const goRow = (name, note, run, icon = '') => button('kset__row pset__go', run, icon ? setIcon(icon, 20, 1.7, 'pset__lead-ico') : null, texts(name, small(note)), setIcon('go', 17, 1.8, 'pset__chev'));
/** A button of the app as a line of its own: its words, its note, a drawing at its end. */
export function lineOf(btn, note, icon = '', cls = '') {
    const name = words(btn);
    btn.removeAttribute('style');
    btn.className = 'kset__row' + (cls ? ' ' + cls : '');
    btn.replaceChildren(texts(name, small(note)), ...(icon ? [setIcon(icon, 17, 1.8, 'pset__chev')] : []));
    return btn;
}
export const acts = (...buttons) => { const live = flat(buttons); return live.length ? el('div', 'kset__acts', ...live) : null; };
export const lead = (text) => (text ? el('p', 'pset__lead', text) : null);

/** A box to tick as a line, the switch at its end. */
export function toggle(name, note, input) {
    input.classList.add('pset__switch');
    input.dataset.native = '';
    input.setAttribute('role', 'switch');
    return el('label', 'kset__row kset__row--check', texts(name, small(note)), el('span', 'kset__ctl', input));
}
/** A list of two answers, « on » being one of them, as a switch. */
export function toggleOf(name, note, select, on) {
    const other = [...select.options].map((o) => o.value).find((v) => v !== on);
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = select.value === on;
    input.addEventListener('change', () => choose(select, input.checked ? on : other));
    const row = toggle(name, note, input);
    row.append(hide(select));
    return row;
}

// ----- A list of choices --------------------------------------------------------------------------------------

function hide(select) {
    select.dataset.native = '';
    select.hidden = true;
    select.tabIndex = -1;
    select.setAttribute('aria-hidden', 'true');
    return select;
}
const choose = (select, value) => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
};
const chosen = (select) => words(select.options[select.selectedIndex]);

// A value the app writes itself (`select.value = …`) says so to the line.
function onValue(select, tell) {
    const own = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (own && own.set) Object.defineProperty(select, 'value', { configurable: true, get() { return own.get.call(this); }, set(v) { own.set.call(this, v); tell(); } });
    select.addEventListener('change', tell);
    if (typeof MutationObserver === 'function') new MutationObserver(tell).observe(select, { childList: true, subtree: true, characterData: true });
}

/** A native list as a line: the value under the name, never cut; a tap opens its choices, its note over them. */
export function choice(name, note, select, { live = null } = {}) {
    const val = el('small', 'pset__val');
    const row = button('kset__row pset__choice', () => openChoices({ title: name, note: typeof note === 'string' ? note : words(note), select }),
        texts(name, val, live), setIcon('pick', 17, 1.8, 'pset__chev'));
    row.setAttribute('aria-haspopup', 'dialog');
    const tell = () => { val.textContent = chosen(select); val.hidden = !val.textContent; row.disabled = select.disabled; };
    tell();
    onValue(select, tell);
    return el('div', 'pset__line' + (select.disabled ? ' is-disabled' : ''), row, hide(select));
}

/** The lines of settings-sheet.js: each one whose only control is a list becomes a choice, in place. */
export function listsAsChoices(root) {
    for (const row of root.querySelectorAll('.kset__row:not(.kset__row--check)')) {
        const ctl = row.querySelector(':scope > .kset__ctl');
        const select = ctl && ctl.children.length === 1 && ctl.firstElementChild.tagName === 'SELECT' ? ctl.firstElementChild : null;
        if (!select) continue;
        const name = row.querySelector('.kset__txt > b');
        const said = [...row.querySelectorAll('.kset__txt > :is(small, .kset__note)')];
        // A list that cannot be used says why on the page; the others say what they do over their choices.
        const why = select.disabled ? said : said.filter((x) => x.dataset.live !== undefined);
        row.replaceWith(choice(words(name), said.filter((x) => !why.includes(x)).map(words).join(' '), select, { live: why }));
    }
    return root;
}

// ----- The sheet ------------------------------------------------------------------------------------------------

let open = null;
/** Closes the sheet; false when none is open. */
export function closeSetSheet() {
    if (!open) return false;
    open();
    return true;
}

function openChoices({ title, note, select }) {
    closeSetSheet();
    const back = document.activeElement;
    let close = null;
    const options = [...select.options].filter((o) => !o.hidden).map((o) => {
        const b = button('pset-sheet__opt' + (o.selected ? ' is-on' : ''), () => {
            for (const x of options) x.classList.toggle('is-on', x === b);
            // The tick is seen on its new line before the sheet leaves.
            setTimeout(() => { close(); if (o.value !== select.value) choose(select, o.value); }, 150);
        }, el('span', '', words(o)), setIcon('tick', 19, 2, 'pset-sheet__tick'));
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(o.selected));
        b.disabled = o.disabled;
        return b;
    });
    const list = el('div', 'pset-sheet__list', ...options);
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', title);
    const sheet = el('div', 'pset-sheet', el('span', 'pset-sheet__grab'), el('h2', 'pset-sheet__title', title), lead(note), list);
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', title);
    sheet.tabIndex = -1;
    const veil = el('div', 'pset-veil');
    const wrap = el('div', 'pset-sheet-wrap', veil, sheet);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    close = () => {
        if (open !== close) return;
        open = null;
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('hashchange', close);
        sheet.style.transform = '';
        sheet.style.transition = '';
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 420);
        try { if (back && back.isConnected) back.focus({ preventScroll: true }); } catch { /* gone */ }
    };
    open = close;
    veil.addEventListener('click', close);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('hashchange', close);
    pullDown(sheet, close);
    document.body.append(wrap);
    sheet.getBoundingClientRect(); // its place below the screen, then up
    wrap.classList.add('is-on');
    const now = options.find((x) => x.classList.contains('is-on'));
    if (now) list.parentNode.scrollTop = Math.max(0, now.offsetTop - sheet.clientHeight / 2);
    try { (now || sheet).focus({ preventScroll: true }); } catch { /* ignore */ }
}

// The sheet follows the finger down, and leaves past 90 px or on a quick pull.
function pullDown(sheet, close) {
    let from = null;
    sheet.addEventListener('touchstart', (e) => { from = e.touches.length === 1 && sheet.scrollTop <= 0 ? { y: e.touches[0].clientY, at: e.timeStamp, d: 0 } : null; }, { passive: true });
    sheet.addEventListener('touchmove', (e) => {
        if (!from) return;
        from.d = e.touches[0].clientY - from.y;
        if (from.d <= 0) { if (sheet.style.transform) sheet.style.transform = 'translateY(0)'; return; }
        if (e.cancelable) e.preventDefault();
        sheet.style.transition = 'none';
        sheet.style.transform = `translateY(${from.d}px)`;
    }, { passive: false });
    const end = (e) => {
        if (!from) return;
        const { d, at } = from;
        from = null;
        if (!sheet.style.transform) return;
        const leaves = e.type === 'touchend' && (d > 90 || (d > 24 && d / Math.max(1, e.timeStamp - at) > 0.6));
        sheet.style.transition = '';
        if (leaves) close(); else sheet.style.transform = '';
    };
    sheet.addEventListener('touchend', end, { passive: true });
    sheet.addEventListener('touchcancel', end, { passive: true });
}

// ----- A part shut under its name ---------------------------------------------------------------------------------

// The parts left open: a page drawn again keeps them so.
const unfolded = new Set();
/** What a shut part says: its lists' values, or the names of what is switched on. */
export function stateOf(inside, n = 2) {
    const said = [...inside.querySelectorAll('.pset__val, .is-on > .choice__title, .choice__tile.is-on .choice__title')].map(words).filter(Boolean);
    return said.slice(0, n).join(', ');
}
/**
 * @param {string} key what remembers it open
 * @param {string} name
 * @param {string | Node | ((inside: HTMLElement) => string)} state the line under its name; a function is read again when its lines change
 * @param {string} about what it is for, first thing inside
 */
export function fold(key, name, state, about, ...rows) {
    const live = flat(rows);
    if (!live.length) return null;
    const inside = el('div', 'pset__in', ...live);
    const said = el('small', '');
    const head = button('kset__row pset__head', null, texts(name, said), setIcon('fold', 17, 1.8, 'pset__chev'));
    const box = el('div', 'pset__fold', head, el('div', 'pset__wrap', el('div', 'pset__clip', lead(about), inside)));
    box.dataset.key = key;
    const show = (on) => {
        box.classList.toggle('is-open', on);
        head.setAttribute('aria-expanded', String(on));
    };
    show(unfolded.has(key));
    head.addEventListener('click', () => {
        const on = !box.classList.contains('is-open');
        if (on) unfolded.add(key); else unfolded.delete(key);
        show(on);
    });
    if (typeof state === 'function') {
        let soon = false;
        const read = () => { soon = false; const text = state(inside) || ''; if (said.textContent !== text) said.textContent = text; said.hidden = !text; };
        const again = () => { if (!soon) { soon = true; Promise.resolve().then(read); } };
        read();
        box.addEventListener('change', again);
        if (typeof MutationObserver === 'function') new MutationObserver(again).observe(inside, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'aria-checked'] });
    } else if (state && state.nodeType) {
        said.append(state);
    } else { said.textContent = state || ''; said.hidden = !state; }
    return box;
}

/** A caption over what follows it in the same card (tiles, a slider). */
export const captioned = (name, ...kids) => { const live = flat(kids); return live.length ? el('div', 'pset__block', name ? el('p', 'pset__cap', name) : null, ...live) : null; };
