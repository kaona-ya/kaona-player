// A shared playlist born from a conversation (Lucas, 22 Nov., lot 5): a real playlist kept by kaona-api
// (shared-playlists.js), both people dropping songs into it. Each song is kept by its name (title, artist, album, a
// public cover, its length, who added it) and plays here on his own sources (library.namedTrack).
//   - #/shared/<id>: like a playlist's page (its title renamed, « Avec Bruno », rows marked « par Bruno » /
//     « par toi », play all or a row, remove, drag to reorder, « Supprimer » for its creator, « Quitter » for the
//     other one), read again when opened and every 30 s while open;
//   - the Kaona folder of the playlists bar lists them (two people), a song dragged onto one goes in
//     (drag-to-playlist.js addSongDropTarget), « + Playlist » (app.js choosePlaylist) offers them too;
//   - a conversation's « Playlist commune » opens the pair's (made the first time), its invitation shows its title.
// The pure part (views checked, snapshots, a move read from a drag): duo-core.js.

import { h } from './dom.js';
import { t } from './i18n.js';
import { askConfirm } from './dialog.js';
import { addSongDropTarget } from './drag-to-playlist.js';
import { withoutStrict } from './spotify-strict.js';
import { makeNavSortable } from './nav-sort.js';
import { lineSvg, personPicture } from './social-a-ui.js';
import { sharedView, sharedList, madeByMe, addedBy, itemsToAdd, moveOf, moved } from './duo-core.js';
import { rowCover } from './sidebar-style.js';
import './social-b.css';

const REFRESH_MS = 30 * 1000;
const LIST_MS = 5 * 60 * 1000;
const TWO = '<circle cx="8.5" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M2.5 19c.9-3 3.1-4.5 6-4.5s5.1 1.5 6 4.5"/><path d="M16.5 15c2.3 0 4 1.2 5 3.5"/>';
const X = '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>';

let ctx = null; // { kaona, library, toast, go, getPlayer }
let list = [];
let listSig = '';
const listeners = new Set();
const say = (msg) => { try { if (ctx && ctx.toast) ctx.toast(msg); } catch { /* none */ } };
const errMsg = (e) => (e && e.message) || String(e);
const real = () => !!(ctx && ctx.kaona && typeof ctx.kaona.isSignedIn === 'function' && ctx.kaona.isSignedIn() && ctx.kaona.kind !== 'mock' && typeof ctx.kaona.sharedPlaylists === 'function');
const myHandle = () => { try { return (ctx.kaona.me() || {}).handle || ''; } catch { return ''; } };
const nameOf = (p) => (p && (p.name || (p.handle ? '@' + p.handle : ''))) || '';

function setList(next) {
    list = next;
    const sig = list.map((p) => p.id + ':' + p.title + ':' + p.items.length).join('|');
    if (sig === listSig) return;
    listSig = sig;
    for (const cb of [...listeners]) { try { cb(list); } catch { /* its own */ } }
}
/** One playlist's new view put in the list (its place: newest change first). */
function keep(v) {
    if (!v) return;
    setList([v, ...list.filter((p) => p.id !== v.id)].sort((a, b) => b.updatedAt - a.updatedAt));
}

export async function refreshShared() {
    if (!real()) { setList([]); return list; }
    try { setList(sharedList(await ctx.kaona.sharedPlaylists())); } catch (e) { if (e && e.status === 404) setList([]); }
    return list;
}
export const myShared = () => list;
export function onSharedChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }

/** The screens' part (a computer: app.js). `onChange`: the playlists bar drawn again. */
export function setupShared({ kaona, library, toast = () => {}, go = () => {}, getPlayer = () => null, onChange = null }) {
    ctx = { kaona, library, toast, go, getPlayer };
    if (typeof onChange === 'function') onSharedChange(onChange);
    refreshShared();
    setInterval(() => { if (!document.hidden) refreshShared(); }, LIST_MS);
    if (typeof kaona.onChange === 'function') { try { kaona.onChange(() => refreshShared()); } catch { /* none */ } }
    // A song let go on a shared playlist of the bar, or on its page's head.
    addSongDropTarget('[data-drop-shared]', (el, trackId) => addTracks(el.dataset.dropShared, [trackId]));
}

/** Songs of his (their ids) added by name; the ones already there are not sent again. */
export async function addTracks(id, trackIds, { at = null } = {}) {
    if (!real() || !id) return null;
    const lib = ctx.library;
    const known = (trackIds || []).map((x) => (lib && typeof lib.getTrackSync === 'function' ? lib.getTrackSync(x) : null)).filter(Boolean);
    const tracks = withoutStrict(known); // strict Spotify: its songs stay at Spotify
    if (known.length && !tracks.length) { say(t('library.playlist.spotifyOnly')); return list.find((p) => p.id === id) || null; }
    let view = list.find((p) => p.id === id) || null;
    const title = (view && view.title) || t('sharedPl.kicker');
    const items = itemsToAdd(tracks, view ? view.items : []);
    if (!items.length) { say(tracks.length ? t('sharedPl.already', { title }) : t('sharedPl.nothing')); return view; }
    try {
        const r = await ctx.kaona.sharedAdd(id, items, at);
        view = sharedView(r) || view;
        keep(view);
        const n = r && Number.isFinite(Number(r.added)) ? Number(r.added) : items.length;
        say(n ? t('sharedPl.added', { title: (view && view.title) || title, n }) : t('sharedPl.already', { title }));
        for (const cb of pageRefreshers) cb(view);
    } catch (e) { say(e && e.status === 404 ? t('sharedPl.gone') : t('sharedPl.failed', { msg: errMsg(e) })); }
    return view;
}
const pageRefreshers = new Set();

/** A conversation's « Playlist commune »: the pair's (made the first time), opened. True when it opened. */
export async function openSharedWith(person) {
    if (!real() || !person || !person.handle) return false;
    const had = list.find((p) => p.with && p.with.handle === person.handle);
    let id = had ? had.id : '';
    if (!id) {
        try {
            const v = sharedView(await ctx.kaona.sharedCreate(person.handle));
            if (!v) throw new Error('?');
            keep(v);
            id = v.id;
        } catch (e) { say(e && e.status === 403 ? t('duo.cannot', { name: nameOf(person) }) : t('sharedPl.failed', { msg: errMsg(e) })); return false; }
    }
    ctx.go('/shared/' + encodeURIComponent(id));
    return true;
}

// ----- the playlists bar, « + Playlist », a conversation's song ---------------------------------------------------

const twoMark = () => h('span', { class: 'nav__mark sb-navmark', 'aria-hidden': 'true' }, lineSvg(TWO, 15));

/** The Kaona folder's rows (app.js playlistFolders): one per shared playlist, a song let go on it goes in. */
export function sharedNavItems(navItem) {
    if (!real() || typeof navItem !== 'function') return [];
    return list.map((p) => {
        const el = navItem(p.title, '/shared/' + encodeURIComponent(p.id), null, { mark: twoMark, sub: true, cover: rowCover(p.cover, 'together'), title: p.with ? t('sharedPl.with', { name: nameOf(p.with) }) : t('sharedPl.kicker') });
        el.dataset.dropShared = p.id;
        return el;
    });
}

/** « + Playlist »'s chooser (app.js): the shared playlists after his own, each a click away. Hidden when none. */
export function sharedChooserRows(trackIds, { close = () => {} } = {}) {
    const box = h('div', { class: 'sb-chooser', hidden: true });
    if (!real() || !list.length) return box;
    box.append(h('p', { class: 'sb-chooser__t' }, t('sharedPl.folder')),
        ...list.map((p) => h('button', { type: 'button', class: 'sheet__item', onclick: async () => { close(); await addTracks(p.id, trackIds); } },
            h('span', { class: 'sheet__name' }, p.title), h('small', null, String(p.items.length)))));
    box.hidden = false;
    return box;
}

/** A song's card in a conversation: « + Playlist commune » when the pair has one. [] otherwise. */
export function sharedCardButtons(card, handle) {
    if (!real() || !card || card.kind !== 'track' || !handle) return [];
    const p = list.find((x) => x.with && x.with.handle === handle);
    if (!p) return [];
    return [h('button', { type: 'button', class: 'kcard__mini', onclick: async () => {
        const items = itemsToAdd([card], p.items);
        if (!items.length) { say(t('sharedPl.already', { title: p.title })); return; }
        const v = await ctx.kaona.sharedAdd(p.id, items).then(sharedView).catch((e) => { say(t('sharedPl.failed', { msg: errMsg(e) })); return null; });
        if (v) { keep(v); say(t('sharedPl.added', { title: v.title, n: 1 })); }
    } }, t('sharedPl.addHere'))];
}

/** A shared playlist's invitation in a conversation: its title, its songs' count, « Ouvrir ». */
export function sharedInviteBody(inv, { close = () => {} } = {}) {
    const p = list.find((x) => x.id === inv.playlist);
    const title = (p && p.title) || inv.title || t('sharedPl.kicker');
    const open = h('button', { type: 'button', class: 'sb-btn', onclick: () => { close(); if (ctx) ctx.go('/shared/' + encodeURIComponent(inv.playlist)); } }, t('sharedPl.open'));
    return h('div', { class: 'sb-invite' },
        h('span', { class: 'sb-invite__ico' }, lineSvg(TWO, 20)),
        h('span', { class: 'sb-invite__txt' },
            h('small', null, t('sharedPl.kicker')),
            h('b', null, title),
            h('span', { class: 'sb-invite__note', hidden: !p }, p ? t('common.trackCount', { n: p.items.length }) : '')),
        h('span', { class: 'sb-invite__btns' }, open));
}

// ----- #/shared/<id> -----------------------------------------------------------------------------------------------

const fmt = (msv) => { const s = Math.round((msv || 0) / 1000); return s ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : ''; };

/** The songs played by their names, from `start` (an index of the view's items). */
function playFrom(view, start = 0) {
    const lib = ctx && ctx.library;
    const player = ctx && ctx.getPlayer ? ctx.getPlayer() : null;
    if (!player || !lib || typeof lib.namedTrack !== 'function') { say(t('sharedPl.nothing')); return; }
    const ids = [];
    let at = 0;
    view.items.forEach((it, i) => {
        const g = lib.namedTrack({ title: it.title, artist: it.artist, album: it.album, cover: it.cover, durationMs: it.durationMs });
        if (!g) return;
        if (typeof lib.armNamed === 'function') lib.armNamed(g.id);
        if (i === start) at = ids.length;
        ids.push(g.id);
    });
    if (!ids.length) { say(t('sharedPl.nothing')); return; }
    player.playTracks(ids, at, 'sharedpl:' + view.id, view.title);
}

export async function viewShared(id, screens = {}) {
    if (!ctx) ctx = { kaona: screens.kaona, library: screens.library, toast: screens.toast, go: screens.go, getPlayer: () => screens.player };
    const page = h('div', { class: 'page sb-shared' }, h('p', { class: 'muted' }, t('kshare.loading')));
    let view = null;
    let busy = false;

    const gone = () => page.replaceChildren(h('p', { class: 'sb-shared__none' }, t('sharedPl.gone')));
    async function load({ quiet = false } = {}) {
        if (!real()) { gone(); return; }
        try {
            const v = sharedView(await ctx.kaona.sharedPlaylist(id));
            if (!v) { gone(); return; }
            if (quiet && view && v.version === view.version) return;
            view = v;
            keep(v);
            paint();
        } catch (e) {
            if (e && e.status === 404) { setList(list.filter((p) => p.id !== id)); gone(); return; }
            if (!quiet) page.replaceChildren(h('p', { class: 'sb-shared__none' }, t('sharedPl.failed', { msg: errMsg(e) })));
        }
    }
    const stale = async (e) => {
        if (e && e.status === 409) { say(t('sharedPl.stale')); await load(); return; }
        say(e && e.status === 404 ? t('sharedPl.gone') : t('sharedPl.failed', { msg: errMsg(e) }));
    };

    async function rename() {
        const { promptSheet } = await import('./views.js');
        const name = await promptSheet(t('sharedPl.renameTitle'), view.title, { ok: t('sharedPl.save') });
        if (!name || name === view.title) return;
        try { view = sharedView(await ctx.kaona.sharedRename(id, name)) || view; keep(view); paint(); } catch (e) { stale(e); }
    }
    async function drop() {
        const mine = madeByMe(view, myHandle());
        const text = mine === true ? t('sharedPl.deleteAsk', { title: view.title })
            : mine === false ? t('sharedPl.leaveAsk', { title: view.title, name: nameOf(view.with) })
                : t('sharedPl.dropAsk', { title: view.title });
        const label = mine === true ? t('sharedPl.delete') : mine === false ? t('sharedPl.leave') : t('sharedPl.drop');
        if (!(await askConfirm(text, { ok: label, danger: true, light: true }))) return;
        try {
            const r = await ctx.kaona.sharedDelete(id);
            say(r && r.left ? t('sharedPl.left') : t('sharedPl.deleted'));
            setList(list.filter((p) => p.id !== id));
            ctx.go('/library?f=playlists');
        } catch (e) { stale(e); }
    }
    async function removeAt(i) {
        if (busy) return;
        busy = true;
        try { view = sharedView(await ctx.kaona.sharedRemove(id, i, view.version)) || view; keep(view); paint(); } catch (e) { await stale(e); }
        busy = false;
    }
    async function move(from, to) {
        if (busy) return;
        busy = true;
        const before = view;
        view = { ...view, items: moved(view.items, from, to) };
        paint();
        try { view = sharedView(await ctx.kaona.sharedMove(id, from, to, before.version)) || view; keep(view); paint(); } catch (e) { view = before; await stale(e); }
        busy = false;
    }

    function paint() {
        const me = myHandle();
        const covers = view.items.map((it) => it.cover).filter(Boolean).slice(0, 4);
        const art = h('div', { class: 'sb-shared__art' + (covers.length >= 4 ? ' is-grid' : '') },
            ...(covers.length ? (covers.length >= 4 ? covers : covers.slice(0, 1)).map((c) => h('img', { src: c, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })) : [lineSvg(TWO, 54)]));
        const who = view.with
            ? h('a', { class: 'sb-shared__with', href: '#/u/' + encodeURIComponent(view.with.handle) }, personPicture(view.with.avatar, nameOf(view.with), { cls: 'sa-av sb-shared__av', size: 48 }), h('span', null, t('sharedPl.with', { name: nameOf(view.with) })))
            : h('span', { class: 'sb-shared__with' }, t('sharedPl.alone'));
        const mine = madeByMe(view, me);
        const dropLabel = mine === true ? t('sharedPl.delete') : mine === false ? t('sharedPl.leave') : t('sharedPl.drop');
        const head = h('header', { class: 'sb-shared__head', dataset: { dropShared: id } },
            art,
            h('div', { class: 'sb-shared__txt' },
                h('small', { class: 'sb-shared__kicker' }, t('sharedPl.kicker')),
                h('h1', { class: 'sb-shared__title' }, view.title),
                h('div', { class: 'sb-shared__meta' }, who, h('span', { class: 'sb-shared__count' }, t('common.trackCount', { n: view.items.length }))),
                h('div', { class: 'sb-shared__acts' },
                    h('button', { type: 'button', class: 'sb-btn', disabled: !view.items.length, onclick: () => playFrom(view, 0) }, t('sharedPl.playAll')),
                    h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: rename }, t('sharedPl.rename')),
                    h('button', { type: 'button', class: 'sb-btn sb-btn--ghost sb-btn--danger', onclick: drop }, dropLabel))));
        const rows = view.items.map((it, i) => {
            const by = addedBy(it, me) === 'me' ? t('sharedPl.byMe') : t('sharedPl.byThem', { name: view.with && view.with.handle === it.by ? nameOf(view.with) : '@' + (it.by || '?') });
            const pic = it.cover ? h('img', { class: 'sb-row__pic', src: it.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { class: 'sb-row__pic sb-row__pic--none', 'aria-hidden': 'true' }, '♪');
            const rm = h('button', { type: 'button', class: 'sb-row__rm', 'aria-label': t('sharedPl.removeSong'), title: t('sharedPl.removeSong'), onclick: (e) => { e.stopPropagation(); removeAt(i); } }, lineSvg(X, 15));
            return h('div', { class: 'sb-row', role: 'button', tabindex: '0', dataset: { sortId: String(i) }, onclick: () => playFrom(view, i), onkeydown: (e) => { if (e.key === 'Enter') playFrom(view, i); } },
                h('span', { class: 'sb-row__n' }, String(i + 1)),
                pic,
                h('span', { class: 'sb-row__txt' }, h('b', null, it.title), h('span', null, [it.artist, it.album].filter(Boolean).join(' · '))),
                h('span', { class: 'sb-row__by' + (addedBy(it, me) === 'me' ? ' is-me' : '') }, by),
                h('span', { class: 'sb-row__d' }, fmt(it.durationMs)),
                rm);
        });
        const body = view.items.length
            ? makeNavSortable(h('div', { class: 'sb-list' }, ...rows), (order) => { const mv = moveOf(order); if (mv) move(mv.from, mv.to); })
            : h('p', { class: 'sb-shared__none' }, t('sharedPl.empty'));
        page.replaceChildren(head, body);
    }

    // Read again every 30 s while on screen; a song added from elsewhere here: drawn at once.
    const onAdded = (v) => { if (v && v.id === id && page.isConnected) { view = v; paint(); } };
    pageRefreshers.add(onAdded);
    const timer = setInterval(() => {
        if (!page.isConnected) { clearInterval(timer); pageRefreshers.delete(onAdded); return; }
        if (document.hidden || busy || page.querySelector('.is-sorting')) return;
        load({ quiet: true });
    }, REFRESH_MS);
    await load();
    return page;
}
