// The album journal's screens (album-journal.js keeps it): the stars, the
// sheet that rates an album (½ to 5 ★, two lines, the day of its first
// listen), the strip under an album's title, the « Journal » page (#/journal)
// and the discreet card at the end of an album heard whole, which a setting
// turns off (Réglages › Lecture, `journal:prompt`).

import { h, art, thumb } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { askConfirm } from './dialog.js';
import { albumKey, isJournalAlbum, createAlbumJournal, createAlbumWatcher, dayOf, NOTE_MAX, PROMPT_KEY } from './album-journal.js';
import './album-journal.css';
import { icon } from './icons.js';

const STAR = 'M12 2.6l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z';
const STARS_SVG = `<svg viewBox="0 0 120 24" width="100%" height="100%" aria-hidden="true" focusable="false">${[0, 1, 2, 3, 4].map((i) => `<path transform="translate(${i * 24} 0)" d="${STAR}"/>`).join('')}</svg>`;
const DISMISS_KEY = 'journal:dismissed';
const DISMISS_MS = 30 * 24 * 3600 * 1000;

const ratingText = (r) => t('journal.stars', { n: Number(r).toLocaleString(dateLocale()) });

function layer(cls) {
    const el = document.createElement('span');
    el.className = cls;
    el.innerHTML = STARS_SVG;
    return el;
}

/// A rating shown: five stars, filled to it (halves too).
export function starsView(rating, { cls = '' } = {}) {
    const fill = layer('stars__fill');
    fill.style.width = `${(Math.max(0, Math.min(5, Number(rating) || 0)) / 5) * 100}%`;
    return h('span', { class: 'stars' + (cls ? ' ' + cls : ''), role: 'img', 'aria-label': rating ? ratingText(rating) : t('journal.noRating') }, layer('stars__base'), fill);
}

/// Five stars to pick from, by halves: a click (its left half: the half
/// star), the arrows of the keyboard. The same value again takes it back.
export function starsInput(value, onChange) {
    let v = Number(value) || 0;
    const fill = layer('stars__fill');
    const el = h('span', { class: 'stars stars--input', role: 'slider', tabindex: '0', 'aria-valuemin': '0', 'aria-valuemax': '5', 'aria-label': t('journal.rateLabel') }, layer('stars__base'), fill);
    const show = (x) => { fill.style.width = `${(x / 5) * 100}%`; };
    const set = (x) => {
        v = Math.max(0, Math.min(5, Math.round(x * 2) / 2));
        show(v);
        el.setAttribute('aria-valuenow', String(v));
        el.setAttribute('aria-valuetext', v ? ratingText(v) : t('journal.noRating'));
        onChange(v || null);
    };
    const at = (e) => {
        const r = el.getBoundingClientRect();
        return Math.max(0.5, Math.min(5, Math.ceil(((e.clientX - r.left) / Math.max(1, r.width)) * 10) / 2));
    };
    el.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') show(at(e)); });
    el.addEventListener('pointerleave', () => show(v));
    el.addEventListener('click', (e) => { const x = at(e); set(x === v ? 0 : x); });
    el.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[e.key];
        if (step) { e.preventDefault(); set(v + step); } else if (e.key === 'Home') { e.preventDefault(); set(0); } else if (e.key === 'End') { e.preventDefault(); set(5); } else if (/^[0-5]$/.test(e.key)) { e.preventDefault(); set(Number(e.key)); }
    });
    show(v);
    el.setAttribute('aria-valuenow', String(v));
    return el;
}

const longDay = (day) => {
    const [y, m, d] = String(day || '').split('-').map(Number);
    return y ? new Date(y, m - 1, d).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '';
};

/// The sheet that rates an album. `album`: { id, title, artist, year, cover };
/// `rating`: one picked already (the end-of-album card). Resolves to the entry, or null.
export async function openJournalEditor({ journal, album, tracks = null, rating = null, toast = null }) {
    await journal.ready;
    const prev = journal.forAlbum(album);
    const ids = (tracks || []).map((x) => x.id);
    const first = (prev && prev.firstListen) || (album.id ? await journal.firstListenOf(album.id, ids) : '') || dayOf(Date.now());
    return new Promise((resolve) => {
        const before = document.activeElement;
        document.querySelectorAll('dialog.sheet').forEach((d) => d.remove());
        let value = rating != null ? rating : (prev ? prev.rating : null);
        const note = h('textarea', { class: 'ajournal__note', rows: '3', maxlength: String(NOTE_MAX), placeholder: t('journal.notePlaceholder'), 'aria-label': t('journal.notePlaceholder') });
        note.value = (prev && prev.note) || '';
        const count = h('small', { class: 'ajournal__count' });
        const recount = () => { count.textContent = `${Array.from(note.value).length}/${NOTE_MAX}`; };
        note.addEventListener('input', recount);
        recount();
        const date = h('input', { type: 'date', class: 'ajournal__date', value: first, max: dayOf(Date.now() + 86400000), 'aria-label': t('journal.firstListen') });
        const dlg = h('dialog', { class: 'sheet sheet--wide ajournal-sheet' });
        let done = false;
        const finish = (v) => {
            if (done) return;
            done = true;
            try { dlg.close(); } catch { /* closed */ }
            dlg.remove();
            if (before && typeof before.focus === 'function') { try { before.focus(); } catch { /* gone */ } }
            resolve(v);
        };
        const save = async () => {
            if (!value && !note.value.trim()) { finish(null); return; }
            try {
                const e = await journal.save(album, { rating: value, note: note.value, firstListen: date.value });
                if (toast) toast(t('journal.saved'));
                finish(e);
            } catch (err) { if (toast) toast(err.message || String(err)); }
        };
        const remove = prev ? h('button', {
            type: 'button', class: 'btn ajournal__remove',
            onclick: async () => {
                if (!(await askConfirm(t('journal.removeAsk', { album: album.title || prev.album }), { ok: t('common.remove'), danger: true }))) return;
                await journal.remove(prev.key);
                if (toast) toast(t('journal.removed'));
                finish(null);
            },
        }, t('journal.remove')) : null;
        dlg.append(
            h('div', { class: 'ajournal-sheet__head' },
                art(thumb(album.cover || (prev && prev.cover) || '', 120), { cls: 'ajournal-sheet__art', alt: '' }),
                h('div', { class: 'ajournal-sheet__who' },
                    h('strong', null, album.title || (prev && prev.album) || ''),
                    h('small', null, [album.artist || (prev && prev.artist), album.year].filter(Boolean).join(' · ')))),
            h('form', { class: 'ajournal-sheet__form', onsubmit: (e) => { e.preventDefault(); save(); } },
                h('div', { class: 'ajournal-sheet__stars' }, starsInput(value, (v) => { value = v; })),
                note, count,
                h('label', { class: 'ajournal-sheet__day' }, h('span', null, t('journal.firstListen')), date),
                h('div', { class: 'ajournal-sheet__btns' },
                    remove,
                    h('button', { type: 'button', class: 'btn', onclick: () => finish(null) }, t('common.cancel')),
                    h('button', { type: 'submit', class: 'btn btn--primary' }, t('journal.save')))));
        dlg.addEventListener('click', (e) => { if (e.target === dlg) finish(null); });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
        document.body.append(dlg);
        dlg.showModal();
        const stars = dlg.querySelector('.stars--input');
        if (stars) stars.focus();
    });
}

// Painted again at each change of the journal, while `box` is on the page (and until it is, once).
function onJournal(journal, box, paint) {
    journal.ready.then(paint);
    paint();
    let seen = false;
    const off = journal.onChange(() => {
        if (box.isConnected) seen = true;
        else if (seen) { off(); return; }
        paint();
    });
}

/// « Noter cet album » among the hero's buttons, after « + Playlist » (views.js viewAlbum, Lucas, 21 Nov.);
/// hidden once the album is rated (the strip under the title shows the rating then).
export function albumJournalRateButton({ album, tracks, journal, toast = null, cls = 'btn hero__wide' }) {
    if (!journal || !isJournalAlbum(album)) return null;
    const btn = h('button', { type: 'button', class: cls + ' ajournal-rate', onclick: () => openJournalEditor({ journal, album, tracks, toast }) }, icon('star', { size: 15 }), t('journal.rate'));
    onJournal(journal, btn, () => { btn.hidden = !!journal.forAlbum(album); });
    return btn;
}

/// Under an album's title (views.js viewAlbum): its rating, two lines and
/// first listen, or a discreet « Noter cet album » (`rate: false`: nothing; on a
/// computer the album page shows albumJournalRateButton instead, album-journal.css).
export function albumJournalStrip({ album, tracks, journal, toast = null, rate = true }) {
    if (!journal || !isJournalAlbum(album)) return null;
    const box = h('div', { class: 'ajournal-strip' });
    const edit = () => openJournalEditor({ journal, album, tracks, toast });
    const paint = () => {
        const e = journal.forAlbum(album);
        if (!e) {
            box.classList.toggle('ajournal-strip--rate', !!rate);
            box.replaceChildren(...(rate ? [h('button', { type: 'button', class: 'btn btn--mini ajournal-strip__rate', onclick: edit }, icon('star', { size: 15 }), t('journal.rate'))] : []));
            return;
        }
        box.classList.remove('ajournal-strip--rate');
        box.replaceChildren(
            h('button', { type: 'button', class: 'ajournal-strip__entry', title: t('journal.edit'), onclick: edit },
                e.rating ? starsView(e.rating) : null,
                e.firstListen ? h('span', { class: 'ajournal-strip__day' }, t('journal.firstOn', { date: longDay(e.firstListen) })) : null,
                e.note ? h('q', { class: 'ajournal-strip__note' }, e.note) : null,
                h('span', { class: 'ajournal-strip__edit' }, t('journal.edit'))));
    };
    onJournal(journal, box, paint);
    return box;
}

/// The library's album for an entry, by its key (null when this device lacks it).
function albumOf(library, entry) {
    for (const a of library.albums()) if (albumKey(a) === entry.key) return a;
    return null;
}

const SORT_KEY = 'kaona:journal-sort';

/// « Journal » (#/journal): the albums rated, by month of their first listen.
export async function viewAlbumJournal({ albumJournal: journal, library, go, toast }) {
    if (!journal) return h('div', { class: 'page' });
    await journal.ready;
    let sort = 'date';
    try { sort = localStorage.getItem(SORT_KEY) === 'rating' ? 'rating' : 'date'; } catch { /* private mode */ }
    const count = h('span', { class: 'page__count' });
    const status = h('p', { class: 'muted ajournal-status' });
    const body = h('div', { class: 'ajournal-list' });
    const chips = h('div', { class: 'chips' }, [['date', t('journal.sortDate')], ['rating', t('journal.sortRating')]].map(([k, label]) => h('button', {
        type: 'button', class: 'chip' + (k === sort ? ' is-on' : ''),
        onclick: (e) => {
            sort = k;
            try { localStorage.setItem(SORT_KEY, k); } catch { /* private mode */ }
            for (const b of e.currentTarget.parentNode.children) b.classList.toggle('is-on', b === e.currentTarget);
            paint();
        },
    }, label)));
    const pageEl = h('div', { class: 'page page--journal' },
        h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, t('journal.title')), count),
        chips, status, body);

    const covers = new Map(library.albums().filter((a) => a.cover).map((a) => [albumKey(a), a.cover]));
    function card(e) {
        const al = albumOf(library, e);
        const open = () => (al ? go('/album/' + encodeURIComponent(al.id)) : go('/search?q=' + encodeURIComponent(`${e.artist} ${e.album}`)));
        const day = e.firstListen ? longDay(e.firstListen) : '';
        return h('div', { class: 'ajournal-card' },
            h('button', { type: 'button', class: 'ajournal-card__open', onclick: open, title: al ? null : t('journal.notHere') },
                art(thumb(covers.get(e.key) || e.cover || '', 160), { cls: 'ajournal-card__art', alt: '', ahead: false }),
                h('span', { class: 'ajournal-card__txt' },
                    h('strong', null, e.album),
                    h('small', null, [e.artist, e.year].filter(Boolean).join(' · ')),
                    e.rating ? starsView(e.rating) : h('small', { class: 'ajournal-card__none' }, t('journal.noRating')),
                    e.note ? h('span', { class: 'ajournal-card__note' }, e.note) : null)),
            h('div', { class: 'ajournal-card__side' },
                day ? h('small', null, day) : null,
                h('button', { type: 'button', class: 'btn btn--mini', onclick: () => openJournalEditor({ journal, album: al || { title: e.album, artist: e.artist, year: e.year, cover: e.cover }, toast }) }, t('journal.edit'))));
    }
    function paint() {
        const list = journal.list(sort);
        count.textContent = list.length ? t('journal.count', { n: list.length }) : '';
        const st = journal.status;
        status.textContent = !st.signedIn ? (list.length ? t('journal.local') : '') : st.routeMissing ? t('journal.waiting') : '';
        if (!list.length) {
            body.replaceChildren(h('div', { class: 'empty' }, h('strong', null, t('journal.empty')), t('journal.emptySub')));
            return;
        }
        if (sort === 'rating') { body.replaceChildren(...list.map(card)); return; }
        // By month of the first listen: « Novembre 2026 ».
        const out = [];
        let month = '';
        for (const e of list) {
            const m = (e.firstListen || dayOf(e.createdAt)).slice(0, 7);
            if (m !== month) {
                month = m;
                const [y, mo] = m.split('-').map(Number);
                const label = new Date(y, mo - 1, 1).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric' });
                out.push(h('h2', { class: 'section__title ajournal-month' }, label.charAt(0).toUpperCase() + label.slice(1)));
            }
            out.push(card(e));
        }
        body.replaceChildren(...out);
    }
    paint();
    let seen = false;
    const off = journal.onChange(() => {
        if (pageEl.isConnected) seen = true;
        else if (seen) { off(); return; }
        paint();
    });
    journal.sync().catch(() => {});
    return pageEl;
}

/// Réglages › Lecture: the card at the end of an album heard whole, on or off.
export async function journalPromptSetting({ db, toast }) {
    return h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: (await db.settings.get(PROMPT_KEY, true)) !== false, onchange: async (e) => { await db.settings.set(PROMPT_KEY, !!e.target.checked); toast(t('common.saved')); } }),
        t('journal.setting'));
}

// The card: discreet, in a corner above the player, gone by itself after a minute.
let promptEl = null;
function closePrompt() { if (promptEl) { promptEl.remove(); promptEl = null; } }

function showPrompt({ album, tracks, journal, db, toast }) {
    closePrompt();
    let timer = 0;
    const later = async () => {
        clearTimeout(timer);
        closePrompt();
        const v = (await db.settings.get(DISMISS_KEY, {}).catch(() => ({}))) || {};
        const cut = Date.now() - DISMISS_MS;
        for (const [k, at] of Object.entries(v)) if (!(at > cut)) delete v[k];
        v[albumKey(album)] = Date.now();
        await db.settings.set(DISMISS_KEY, v).catch(() => {});
    };
    const el = h('div', { class: 'ajournal-prompt', role: 'dialog', 'aria-label': t('journal.prompt.title', { album: album.title }) },
        art(thumb(album.cover || '', 120), { cls: 'ajournal-prompt__art', alt: '' }),
        h('div', { class: 'ajournal-prompt__txt' },
            h('strong', null, t('journal.prompt.title', { album: album.title })),
            h('small', null, t('journal.prompt.ask')),
            starsInput(null, (v) => {
                if (!v) return;
                clearTimeout(timer);
                closePrompt();
                openJournalEditor({ journal, album, tracks, rating: v, toast });
            }),
            h('div', { class: 'ajournal-prompt__btns' },
                h('button', { type: 'button', class: 'btn btn--mini', onclick: later }, t('journal.prompt.later')),
                h('button', {
                    type: 'button', class: 'ajournal-prompt__never',
                    onclick: async () => { clearTimeout(timer); closePrompt(); await db.settings.set(PROMPT_KEY, false); if (toast) toast(t('journal.prompt.off')); },
                }, t('journal.prompt.never')))),
        h('button', { type: 'button', class: 'ajournal-prompt__x', 'aria-label': t('common.close'), title: t('common.close'), onclick: later }, '×'));
    promptEl = el;
    document.body.append(el);
    timer = setTimeout(closePrompt, 60000);
}

/// app.js: the journal, its sync with the Kaolu Account and the end-of-album card.
export function setupAlbumJournal({ library, db, kaona, toast }) {
    const journal = createAlbumJournal({ db, kaona });
    const watcher = createAlbumWatcher({
        albumTracks: (id) => library.albumTracks(id),
        onComplete: async (albumId) => {
            try {
                const album = library.albumById(albumId);
                if (!album || !isJournalAlbum(album)) return;
                if ((await db.settings.get(PROMPT_KEY, true)) === false) return;
                await journal.ready;
                if (journal.forAlbum(album)) return;
                const dismissed = (await db.settings.get(DISMISS_KEY, {}).catch(() => ({}))) || {};
                if (dismissed[albumKey(album)] > Date.now() - DISMISS_MS) return;
                if (document.querySelector('dialog.sheet[open]')) return;
                const tracks = await library.albumTracks(albumId).catch(() => []);
                showPrompt({ album, tracks, journal, db, toast });
            } catch (e) { console.warn('[journal]', e); }
        },
    });
    library.onChange((what, data) => { if (what === 'listen' && data) watcher.onListen(data).catch(() => {}); });
    const first = setTimeout(() => journal.sync().catch(() => {}), 4000);
    if (first && typeof first.unref === 'function') first.unref();
    return {
        journal,
        attach(p) { if (p && typeof p.on === 'function') p.on(() => watcher.onState(p.state())); },
    };
}
