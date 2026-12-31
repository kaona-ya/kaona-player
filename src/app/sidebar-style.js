// How the playlists are listed in the bar on the left of Kaolu Player's sheet (Réglages › Apparence › Barre latérale):
// a small cover before each name (the size is the user's), the name alone, or a mark of the user's choice (a bullet,
// a dash, the number in the folder, or a character typed). Kept on this device; the page's root carries the choice
// (data-side-list, data-side-mark, --side-art, --side-char) and sidebar-style.css draws it.

import { h, art, thumb } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';
import { lovedArt } from './loved-art.js';
import './sidebar-style.css';

export const SIDE_LISTS = ['cover', 'title', 'mark'];
export const SIDE_MARKS = ['bullet', 'dash', 'number', 'custom'];
export const SIDE_ART = { min: 16, max: 48, def: 28 };
const KEY = 'kaona:sideList';

/** What was kept, made whole and within its bounds. Pure (tested). */
export function sideStyleOf(v) {
    const o = v && typeof v === 'object' ? v : {};
    const size = Math.round(Number(o.size));
    // One sign, two at most: an emoji may be several code points, the browser's own cut says where it ends.
    const char = String(typeof o.char === 'string' ? o.char : '').trim();
    const signs = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter().segment(char)].map((s) => s.segment) : [...char];
    return {
        list: SIDE_LISTS.includes(o.list) ? o.list : 'cover',
        mark: SIDE_MARKS.includes(o.mark) ? o.mark : 'bullet',
        size: Number.isFinite(size) && size > 0 ? Math.max(SIDE_ART.min, Math.min(SIDE_ART.max, size)) : SIDE_ART.def,
        char: signs.slice(0, 2).join('') || '›',
    };
}

let now = sideStyleOf(null);
export const sideStyle = () => ({ ...now });

function show() {
    const html = document.documentElement;
    html.dataset.sideList = now.list;
    html.dataset.sideMark = now.mark;
    html.style.setProperty('--side-art', now.size + 'px');
    html.style.setProperty('--side-char', JSON.stringify(now.char));
}

/** At the start: what this device kept. */
export function loadSideStyle() {
    try { now = sideStyleOf(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { now = sideStyleOf(null); }
    show();
}

export function setSideStyle(part) {
    now = sideStyleOf({ ...now, ...part });
    show();
    try { localStorage.setItem(KEY, JSON.stringify(now)); } catch { /* no storage */ }
}

/** A row's small square: its cover over a plain tile, which stays when there is none or when it does not load. */
export function rowCover(url, sign = 'playlist') {
    // « Loved » has its own tile (loved-art.js), the same as on Home.
    if (sign === 'loved' && !url) return lovedArt({ cls: 'nav__cover', size: 24, own: '' });
    return h('span', { class: 'nav__cover', 'aria-hidden': 'true' }, icon(sign, { size: 24, cls: 'nav__coversign' }), url ? art(thumb(url, 96), { cls: 'nav__coverimg' }) : null);
}

/** A cover that fails in a copied row (the copy has no listener of its own): the tile shows. */
export function watchCovers(box) {
    box.addEventListener('error', (e) => { if (e.target && e.target.classList && e.target.classList.contains('nav__coverimg')) e.target.remove(); }, true);
}

/** Réglages › Apparence: the three looks, then what the chosen one lets him set. */
export function sideStyleRows(setRow) {
    const lines = (kind) => h('span', { class: 'side-tile__demo side-tile__demo--' + kind, 'aria-hidden': 'true' }, [1, 2, 3].map((n) => h('span', null, h('i', null, kind === 'mark' ? String(n) : ''), h('b'))));
    const group = (cls, items, current, pick) => {
        const box = h('div', { class: cls, role: 'group' });
        box.append(...items.map(([id, label, demo]) => h('button', {
            type: 'button', class: 'side-pick' + (id === current ? ' is-on' : ''), 'aria-pressed': String(id === current), title: demo ? null : label, 'aria-label': label,
            onclick: (e) => {
                for (const b of box.children) { const on = b === e.currentTarget; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
                pick(id);
            },
        }, demo || null, demo ? h('span', null, label) : null)));
        return box;
    };
    const st = sideStyle();
    const px = h('output', { class: 'side-size__n' }, st.size + ' px');
    const range = h('input', {
        type: 'range', min: String(SIDE_ART.min), max: String(SIDE_ART.max), step: '2', value: String(st.size), 'aria-label': t('sideStyle.size'),
        oninput: (e) => { setSideStyle({ size: Number(e.target.value) }); px.textContent = sideStyle().size + ' px'; },
    });
    const sizeRow = setRow(t('sideStyle.size'), '', h('div', { class: 'side-size' }, range, px));

    const typed = h('input', {
        type: 'text', class: 'side-char', value: st.char, maxlength: '16', spellcheck: 'false', autocomplete: 'off', 'aria-label': t('sideStyle.char'),
        oninput: (e) => { if (e.target.value.trim() && !e.isComposing) setSideStyle({ char: e.target.value }); },
        onchange: (e) => { if (e.target.value.trim()) setSideStyle({ char: e.target.value }); e.target.value = sideStyle().char; },
    });
    const sign = (id) => h('span', { class: 'side-sign side-sign--' + id, 'aria-hidden': 'true' }, id === 'number' ? '1' : id === 'custom' ? 'Aa' : '');
    const markBox = group('side-marks', [['bullet', t('sideStyle.bullet')], ['dash', t('sideStyle.dash')], ['number', t('sideStyle.number')], ['custom', t('sideStyle.char')]], st.mark, (mark) => {
        setSideStyle({ mark });
        typed.hidden = mark !== 'custom';
        if (mark === 'custom') { typed.focus(); typed.select(); }
    });
    [...markBox.children].forEach((b, i) => b.append(sign(SIDE_MARKS[i])));
    typed.hidden = st.mark !== 'custom';
    const markRow = setRow(t('sideStyle.mark'), '', typed, markBox);

    const fit = (list) => { sizeRow.hidden = list !== 'cover'; markRow.hidden = list !== 'mark'; };
    const listRow = setRow(t('sideStyle.list'), '', group('side-tiles', [['cover', t('sideStyle.cover'), lines('cover')], ['title', t('sideStyle.title'), lines('title')], ['mark', t('sideStyle.marked'), lines('mark')]], st.list, (list) => { setSideStyle({ list }); fit(list); }));
    fit(st.list);
    return [h('p', { class: 'kset__cap' }, t('sideStyle.head')), listRow, sizeRow, markRow];
}
