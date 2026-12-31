// The artist of one of Home's artist mixes, chosen (a right click on its card, « Changer l'artiste »): the ones heard
// lately, then his artists, with a field to find another. A card he chose keeps its artist; the others turn each day
// (more-mixes.js artistSlots).

import { h, art, thumb } from './dom.js';
import { t } from './i18n.js';
import { fold } from './match.js';
import { artistPhoto } from './artist-photos.js';
import './playlist-glass.css';
import './mix-artist-picker.css';

export const MIX_PINS = 'home:artistMixes';

/** { slot: artist }: the cards whose artist he chose. */
export async function mixPins(db) {
    const v = db ? await db.settings.get(MIX_PINS, null).catch(() => null) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
/** Keeps the artist of a card, or (no name) lets it turn again. An artist has one card only. */
export async function pinMix(db, slot, name = '') {
    const pins = Object.fromEntries(Object.entries(await mixPins(db)).filter(([k, v]) => k !== String(slot) && fold(v) !== fold(name)));
    if (name) pins[slot] = name;
    await db.settings.set(MIX_PINS, pins);
}

/** `recent`, `all`: artists' names, or { name, cover }. */
export function openMixArtistPicker({ current = '', recent = [], all = [], pick }) {
    document.querySelectorAll('.pl-edit-wrap').forEach((el) => el._close && el._close());
    const prev = document.activeElement;
    const one = (x) => (typeof x === 'string' ? { name: x, cover: '' } : x);
    const row = (a) => {
        const pic = art(thumb(a.cover || '', 96), { cls: 'mixpick__pic', alt: '' });
        return h('button', { type: 'button', class: 'mixpick__row' + (fold(a.name) === fold(current) ? ' is-on' : ''), 'aria-pressed': String(fold(a.name) === fold(current)), onclick: () => { close(); pick(a.name); } },
            artistPhoto(pic, a.name, a.cover || '') || pic, h('span', { dir: 'auto' }, a.name));
    };
    const list = h('div', { class: 'mixpick__list' });
    const input = h('input', { type: 'search', class: 'pl-edit__input', placeholder: t('mixArtist.search'), 'aria-label': t('mixArtist.search'), oninput: () => paint() });
    const block = (title, names) => (names.length ? [h('div', { class: 'mixpick__k' }, title), h('div', { class: 'mixpick__grid' }, names.map(row))] : []);
    function paint() {
        const q = fold(input.value);
        const lately = recent.map(one);
        const seen = new Set(lately.map((a) => fold(a.name)));
        const rest = all.map(one).filter((a) => !seen.has(fold(a.name)));
        const found = q ? [...lately, ...rest].filter((a) => fold(a.name).includes(q)).slice(0, 40) : null;
        list.replaceChildren(...(found ? (found.length ? [h('div', { class: 'mixpick__grid' }, found.map(row))] : [h('p', { class: 'mixpick__none' }, t('mixArtist.none'))])
            : [...block(t('mixArtist.recent'), lately.slice(0, 12)), ...block(t('mixArtist.yours'), rest.slice(0, 60))]));
        list.scrollTop = 0;
    }
    const card = h('div', { class: 'pl-edit mixpick', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('mixArtist.title') },
        h('div', { class: 'pl-edit__head' }, t('mixArtist.title')), input, list,
        h('div', { class: 'pl-edit__acts' }, h('button', { type: 'button', class: 'btn pl-edit__btn', onclick: () => close() }, t('common.cancel'))));
    const wrap = h('div', { class: 'pl-edit-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    function close() {
        document.removeEventListener('keydown', onKey, true);
        if (!wrap.isConnected) return;
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 180);
        if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
    }
    wrap._close = close;
    paint();
    document.addEventListener('keydown', onKey, true);
    document.body.append(wrap);
    requestAnimationFrame(() => wrap.classList.add('is-on'));
    // A finger opened it: the keyboard waits for a tap on the field, it would cover the artists.
    if (!window.matchMedia('(pointer: coarse)').matches) input.focus();
}
