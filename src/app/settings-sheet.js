// Réglages on Kaolu Player's sheet (html.k-sheet, desk-layout.js): « Général » in the order startup, account, sources, look,
// computer, updates, « Signaler un bug » last; « Musique » and « Vidéo » each on its own page, behind its tab. It draws nothing new: it takes the
// sections views.js makes, with their own listeners, and lays their rows in cards: the name on the left, what it does
// under it, the control on the right. A long section is folded under its name.

import { h } from './dom.js';

const PATHS = {
    power: '<path d="M12 3.5v8M7 6.6a7.5 7.5 0 1 0 10 0"/>',
    palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 1.9-1 1.5-2-.6-1.5.2-2.7 1.8-2.7h2.2a3 3 0 0 0 3-3C20.5 7.4 16.7 3.5 12 3.5z"/><path d="M8 11.5h.01M10.5 7.8h.01M15 8.2h.01"/>',
    play: '<path d="M8 5.5v13l10-6.5z"/>',
    computer: '<path d="M4.5 14v-1.5a7.5 7.5 0 0 1 15 0V14"/><rect x="3.5" y="13.5" width="4" height="6" rx="1.7"/><rect x="16.5" y="13.5" width="4" height="6" rx="1.7"/>',
    library: '<path d="M5 4.5v15M9.5 4.5v15M14 5.2l4.6 14"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.5-3.5L3.5 10M3.5 5v5h5M4 13a8 8 0 0 0 14.5 3.5l2-2.5M20.5 19v-5h-5"/>',
    cloud: '<path d="M7.5 18.5h9.8a3.7 3.7 0 0 0 .6-7.35A5.6 5.6 0 0 0 7.1 9.9a4.3 4.3 0 0 0 .4 8.6z"/>',
    chevron: '<path d="M14.5 5.5 8 12l6.5 6.5"/>',
    bug: '<path d="M8 9V7a4 4 0 0 1 8 0v2"/><rect x="6" y="9" width="12" height="11" rx="6"/><path d="M12 9v11M3 13h3M18 13h3M4.5 8.5l2 1.5M19.5 8.5l-2 1.5M4.5 18.5l2-1.5M19.5 18.5l-2-1.5"/>',
};
export function sheetIcon(name, size = 16) {
    const el = h('span', { class: 'kset__ico', 'aria-hidden': 'true' });
    el.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${PATHS[name] || ''}</svg>`;
    return el;
}

/**
 * A setting's words as a name and what it does: « Normaliser le volume (même niveau…) » and « Automix : pas de fondu… »
 * hold both. The name alone otherwise.
 */
export function nameAndNote(text) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    const inBrackets = /^(.{3,60}?)\s*[(（](.+)[)）]\.?$/.exec(s);
    const afterColon = inBrackets ? null : /^(.{3,48}?)\s*[:：]\s+(.{8,})$/.exec(s);
    const m = inBrackets || afterColon;
    if (!m) return [s, ''];
    const note = m[2].trim();
    return [m[1].trim(), note.charAt(0).toUpperCase() + note.slice(1)];
}

/** One line: its name, its note, its controls. */
export function setRow(name, note, ...controls) {
    const live = controls.flat().filter(Boolean);
    return h('div', { class: 'kset__row' }, h('div', { class: 'kset__txt' }, h('b', null, name), note ? h('small', null, note) : null), live.length ? h('div', { class: 'kset__ctl' }, live) : null);
}

const isNote = (el) => el.tagName === 'P' || (el.tagName === 'SMALL' && el.classList.contains('muted'));
const onlyWords = (el) => !el.querySelector('input, select, button, a');

// A box to tick: the whole line stays its label.
function checkRow(label) {
    const input = label.querySelector(':scope > input[type="checkbox"]');
    if (!input) return null;
    const small = label.querySelector('small');
    const note = small ? small.textContent : '';
    if (small) small.remove();
    const nameEl = label.querySelector('.look-parts__name');
    const [name, more] = nameAndNote(nameEl ? nameEl.textContent : label.textContent);
    label.className = 'kset__row kset__row--check';
    label.removeAttribute('style');
    // A switch the kit has drawn around its box goes with it.
    label.replaceChildren(h('div', { class: 'kset__txt' }, h('b', null, name), note || more ? h('small', null, note || more) : null), h('div', { class: 'kset__ctl' }, input));
    return label;
}

// « Name, a select, a note »: the shape of most lines.
function formRow(el) {
    const [first, ...rest] = [...el.children];
    if (!first || first.tagName !== 'SPAN' || !onlyWords(first) || first.classList.contains('muted') || !rest.length) return null;
    const notes = rest.filter((x) => x.classList.contains('muted') && onlyWords(x));
    const controls = rest.filter((x) => !notes.includes(x));
    if (!controls.length) return null;
    const [name, more] = nameAndNote(first.textContent);
    const row = setRow(name, more, ...controls);
    // The note itself, not its words: it may change (« Fin dans 12 min »).
    if (notes.length) row.firstElementChild.append(...notes.map((x) => { x.removeAttribute('style'); x.className = 'kset__note'; return x; }));
    if (el.classList.contains('is-disabled')) row.classList.add('is-disabled');
    return row;
}

/** What a section holds, as lines; a part of another shape is kept as it is. */
export function rowsOf(nodes) {
    const out = [];
    for (const el of nodes.filter(Boolean)) {
        const row = el.matches('label.check') ? checkRow(el) : el.matches('.form__row') ? formRow(el) : null;
        if (row) { out.push(row); continue; }
        const before = out[out.length - 1];
        if (isNote(el) && onlyWords(el) && before && before.classList.contains('kset__row') && !before.querySelector('small, .kset__note')) {
            before.firstElementChild.append(h('small', null, el.textContent));
            continue;
        }
        el.classList.add('kset__raw');
        out.push(el);
    }
    return out;
}

/** A section of views.js: its title, its first words, its lines. */
export function partsOf(section) {
    if (!section) return null;
    const title = section.querySelector('.section__title');
    const head = title ? (title.closest('.lf-head') || title) : null;
    const kids = [...section.children].filter((el) => el !== head);
    let note = '';
    if (kids[0] && kids[0].tagName === 'P' && onlyWords(kids[0])) note = kids.shift().textContent;
    return { title: title ? title.firstChild.textContent : '', note, head, rows: () => rowsOf(kids), kids };
}

// The folds left open: a page drawn again (a setting changed) keeps them so.
const opened = new Set();
/** Lines under one name, shut until asked. */
export function setFold(key, name, note, rows, { live = null, open = false } = {}) {
    if (!rows || !rows.length) return null;
    if (open) opened.add(key);
    const box = h('details', { class: 'kset__fold', open: opened.has(key) ? true : null },
        h('summary', null, setRow(name, note)),
        h('div', { class: 'kset__in' }, live ? [live, ...rows] : rows));
    box.addEventListener('toggle', () => { if (box.open) opened.add(key); else opened.delete(key); });
    return box;
}
/** A whole section, folded: it keeps its own element, which may draw itself again later. */
export function foldSection(key, section, opts = {}) {
    if (!section) return null;
    const p = partsOf(section);
    if (p.head) p.head.remove();
    if (p.note) { const first = section.querySelector(':scope > p'); if (first) first.remove(); }
    const rows = rowsOf([...section.children]);
    section.replaceChildren(...rows);
    section.classList.remove('section');
    section.classList.add('kset__sec');
    return setFold(key, p.title, p.note, [section], opts);
}

/**
 * The account signed in, in three cards: who he is and what he does with it; his devices; the people he blocked and the
 * rest. The elements are views.js', with their listeners. Null when nobody is signed in.
 */
export function accountCards(form) {
    const kids = form ? [...form.children] : [];
    const one = (sel) => { const i = kids.findIndex((el) => el.matches(sel)); return i < 0 ? null : kids.splice(i, 1)[0]; };
    const who = one('.set-acct');
    if (!who) return null;
    const [note, counts, acts, devices, blocked] = ['.kaccess-note', '.kv', '.form__row', '.ksessions', '.kinbox-blocked'].map(one);
    if (acts) acts.className = 'kset__acts';
    return [
        setCard([who, counts && counts.childElementCount ? counts : null, note, acts, ...rowsOf(kids.filter((el) => el.matches('.form')))], 'kset__card--me'),
        devices ? setCard([devices], 'kset__card--devices') : null,
        setCard([blocked, ...rowsOf(kids.filter((el) => !el.matches('.form')))], 'kset__card--people'),
    ];
}

export const setCard = (rows, cls = '') => { const live = (rows || []).flat().filter(Boolean); return live.length ? h('section', { class: 'kset__card' + (cls ? ' ' + cls : '') }, live) : null; };
/** Two columns from 760 px up: the short lines side by side, the others across. */
export const twoCols = (rows) => { const live = (rows || []).flat().filter(Boolean); return live.length ? h('div', { class: 'kset__two' }, live) : null; };
export function setGroup(name, ico, ...cards) {
    const live = cards.flat().filter(Boolean);
    return live.length ? [h('h2', { class: 'kset__h' }, sheetIcon(ico), name), ...live] : [];
}
