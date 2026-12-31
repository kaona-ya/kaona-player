// The library tab's playlists, on screen: platform marks, the long press,
// a playlist's menu (pin, custom order), « Trier par » (library-playlists.js).

import { lovedArt, LOVED_ID } from './loved-art.js';
import { askConfirm } from './dialog.js';
import { h, art, hash } from './dom.js';
import { openActionSheet, haptic } from './mobile.js';
import { playlistArt, pickPlaylistArt, setPlaylistArt, hasChosenArt, playlistDescription, setPlaylistDescription, DESC_MAX } from './playlist-art.js';
import { createRadio, radioMaker } from './radio.js';
import { spotifyMark, soundcloudMark, jellyfinMark } from './attribution.js';
import { SORTS, MAX_PINS, sortEntries, lastPlayed, playlistEntries } from './library-playlists.js';
import { t } from './i18n.js';
import { icon, iconHtml } from './icons.js';
import { livingRadios } from './living-radio.js';
import { radioShelf } from './radio-shelf.js';
import { sideFolders } from './side-folders.js';
import { sourcePrep } from './source-prep.js';
import { queueGesture, deletePlaylistGesture } from './kit-gestures.js';
import { BRAND } from '../config/brand.js';

/// The icon of a platform folder (or of a playlist without a cover).
export function sourceIcon(kind) {
    if (kind === 'spotify') return spotifyMark('sp-mark lib-mark');
    if (kind === 'soundcloud') return soundcloudMark('sc-mark lib-mark');
    if (kind === 'jellyfin') return jellyfinMark('jf-mark lib-mark');
    // Text marks in a span: a flex item of their own, beside a name.
    // Drawn, not a glyph (a ☁ or a ♫ sat low beside the names): a server's cloud, Kaona's playlist.
    return icon(kind === 'kaona' ? 'playlist' : 'cloud', { size: 20, cls: 'lib-mark' });
}

// A long press (touch) or a right click (mouse) opens `fn`; the click that
// ends a long press does not open the playlist.
export function onLongPress(el, fn) {
    let timer = 0;
    let start = null;
    let openedAt = 0;     // when this press's timer opened `fn`
    let swallowUntil = 0; // the click that ends it comes at once; a later one is the user's
    const cancel = () => { clearTimeout(timer); timer = 0; };
    el.dataset.hold = '1'; // a press of its own: the page's leaves it alone (home-hide.js)
    el.addEventListener('pointerdown', (e) => {
        cancel();
        openedAt = 0;
        // Other buttons: only the right one opens it, through contextmenu (a touch or a pen is button 0).
        if (e.button !== undefined && e.button !== 0) return;
        start = { x: e.clientX, y: e.clientY };
        timer = setTimeout(() => { timer = 0; openedAt = Date.now(); haptic(); fn(); }, 480);
    });
    el.addEventListener('pointermove', (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel(); });
    el.addEventListener('pointerup', () => { cancel(); if (openedAt) swallowUntil = Date.now() + 400; });
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const pressing = timer !== 0;
        cancel();
        swallowUntil = Date.now() + 400;
        // Once per press: Android may send it after the timer opened it already.
        if (openedAt && Date.now() - openedAt < 2000) return;
        // During a press (Android before the timer, Ctrl+click on a Mac), the
        // click that ends it is swallowed too.
        if (pressing) openedAt = Date.now();
        fn();
    });
    el.addEventListener('click', (e) => { if (Date.now() < swallowUntil) { e.preventDefault(); e.stopImmediatePropagation(); swallowUntil = 0; } }, true);
    return el;
}

/// What the library tab needs: the settings, the entries, and the actions.
export async function loadPlaylistState({ library, db, me }) {
    const [pinned, sort, order, played] = await Promise.all([
        db.settings.get('library:pinned', []),
        db.settings.get('library:sort', 'recent'),
        db.settings.get('library:order', []),
        lastPlayed(library),
    ]);
    const entries = playlistEntries(library, me);
    return {
        entries,
        pinned: Array.isArray(pinned) ? pinned : [],
        sort: SORTS().some((s) => s.key === sort) ? sort : 'recent',
        order: Array.isArray(order) ? order : [],
        played,
    };
}

/// The menu of one playlist: pin or unpin it, and, in the custom order, move it.
export async function playlistMenu(entry, state, { db, toast, rerender, library = null, prompt = null, hide = null, more = [] }) {
    // « Préparer les sources » (source-prep.js): a Kaona playlist with songs still without a source of his.
    const prep = entry.source.kind === 'kaona' && !entry.liked ? await prepItem(entry.id) : null;
    const pinned = state.pinned.includes(entry.id);
    const setPins = async (list) => { await db.settings.set('library:pinned', list.slice(0, MAX_PINS)); rerender(); };
    const sorted = () => sortEntries(state.entries, 'custom', state);
    const move = async (delta) => {
        // The order starts from what is shown when there is none yet.
        const ids = (state.sort === 'custom' ? sorted() : sortEntries(state.entries, state.sort, state)).map((e) => e.id);
        const i = ids.indexOf(entry.id);
        if (i < 0) return;
        ids.splice(i, 1);
        const j = delta === -Infinity ? 0 : Math.max(0, Math.min(ids.length, i + delta));
        ids.splice(j, 0, entry.id);
        await db.settings.set('library:order', ids);
        if (state.sort !== 'custom') await db.settings.set('library:sort', 'custom');
        rerender();
    };
    openActionSheet({
        cover: entry.cover || '', title: entry.title, sub: [entry.source.name, entry.owner].filter(Boolean).join(' · '),
        items: [
            { icon: pinned ? '✕' : '📌', label: pinned ? t('libraryPlaylistsUi.menu.unpin') : t('libraryPlaylistsUi.menu.pin'), onclick: () => {
                if (!pinned && state.pinned.length >= MAX_PINS) { toast(t('libraryPlaylistsUi.menu.maxPins', { n: MAX_PINS })); return; }
                setPins(pinned ? state.pinned.filter((x) => x !== entry.id) : [entry.id, ...state.pinned]);
            } },
            ...editItems(entry, { library, prompt, toast, rerender }),
            prep,
            { icon: '⤒', label: t('libraryPlaylistsUi.menu.top'), sub: t('libraryPlaylists.sort.custom'), onclick: () => move(-Infinity) },
            { icon: '↑', label: t('libraryPlaylistsUi.menu.up'), sub: t('libraryPlaylists.sort.custom'), onclick: () => move(-1) },
            { icon: '↓', label: t('libraryPlaylistsUi.menu.down'), sub: t('libraryPlaylists.sort.custom'), onclick: () => move(1) },
            ...more,
            hide && { icon: '⊘', label: t('libraryPlaylistsUi.menu.hide'), sub: t('libraryPlaylistsUi.menu.hideSub'), onclick: hide },
        ].filter(Boolean),
    });
}

/// « Préparer les sources » (or « Arrêter… » while it runs) for a Kaona playlist, or null when every song of it has
/// a source of his already (source-prep.js offer): the same entry in every playlist menu.
export async function prepItem(id) {
    const prep = sourcePrep();
    if (!prep) return null;
    const o = await prep.offer(id).catch(() => null);
    if (!o) return null;
    return o.kind === 'stop'
        ? { iconHtml: lineSvg('stop'), label: t('srcprep.stopMenu'), onclick: () => prep.stop(id) }
        : { iconHtml: lineSvg('sources'), label: t('srcprep.menu'), sub: t('srcprep.menuSub', { n: o.n }), onclick: () => prep.start(id) };
}

// Rename and delete: a Kaona playlist here, a Jellyfin one on the server too.
function editItems(entry, { library, prompt, toast, rerender }) {
    if (!library || entry.liked) return [];
    const kaona = entry.source.kind === 'kaona';
    const server = entry.source.kind === 'jellyfin';
    if (!kaona && !server) return [];
    // On a server, the messages say it changed there too.
    const on = server ? { name: entry.source.name } : null;
    return [
        prompt && { icon: '✎', label: t('libraryPlaylistsUi.edit.rename'), sub: server ? t('libraryPlaylistsUi.edit.serverSub') : null, onclick: async () => {
            const name = await prompt(t('libraryPlaylistsUi.edit.renameTitle'), entry.title, { ok: t('libraryPlaylistsUi.edit.rename') });
            if (!name || name === entry.title) return;
            try {
                if (kaona) await library.renamePlaylist(entry.id, name);
                else await library.renameServerPlaylist(entry.id, name);
                toast(on ? t('libraryPlaylistsUi.edit.renamedOn', on) : t('libraryPlaylistsUi.edit.renamed'));
                rerender();
            } catch (e) { toast(e.message || String(e), 5000); }
        } },
        { icon: '🗑', label: t('common.delete'), sub: server ? t('libraryPlaylistsUi.edit.serverSub') : null, danger: true, onclick: async () => {
            if (!await askConfirm(on ? t('libraryPlaylistsUi.edit.confirmOn', { title: entry.title, ...on }) : t('libraryPlaylistsUi.edit.confirm', { title: entry.title }))) return;
            try {
                if (kaona) await library.removePlaylist(entry.id);
                else await library.removeServerPlaylist(entry.id);
                toast(on ? t('libraryPlaylistsUi.edit.deletedOn', on) : t('libraryPlaylistsUi.edit.deleted'));
                rerender();
            } catch (e) { toast(e.message || String(e), 5000); }
        } },
    ].filter(Boolean);
}

/// « Trier par »: the orders, the current one ticked.
export function sortMenu(state, { db, rerender }) {
    openActionSheet({
        cover: null, title: t('libraryPlaylistsUi.sort.title'),
        items: SORTS().map((s) => ({
            icon: '', iconHtml: s.key === state.sort ? iconHtml('check') : '', label: s.label, sub: s.sub, active: s.key === state.sort,
            onclick: async () => { await db.settings.set('library:sort', s.key); rerender(); },
        })),
    });
}

export const sortLabel = (key) => { const sorts = SORTS(); return (sorts.find((s) => s.key === key) || sorts[0]).label; };

/// The sort button of the toolbar.
export function sortButton(state, opts) {
    return h('button', { type: 'button', class: 'lib-sort', onclick: () => sortMenu(state, opts) },
        h('span', { 'aria-hidden': 'true' }, '⇅ '), sortLabel(state.sort));
}

/// « Épingler » on a playlist's page: pinned, it stays on top of the library.
export async function pinButton({ db, id, toast, rerender }) {
    const pins = await db.settings.get('library:pinned', []);
    const list = Array.isArray(pins) ? pins : [];
    const on = list.includes(id);
    const btn = h('button', {
        type: 'button', class: 'hero__icon hero__pin' + (on ? ' is-on' : ''),
        'aria-pressed': String(on), 'aria-label': on ? t('libraryPlaylistsUi.menu.unpin') : t('libraryPlaylistsUi.pin.label'),
        title: on ? t('libraryPlaylistsUi.pin.pinned') : t('libraryPlaylistsUi.pin.label'),
        onclick: async () => {
            haptic();
            if (!on && list.length >= MAX_PINS) { toast(t('libraryPlaylistsUi.menu.maxPins', { n: MAX_PINS })); return; }
            await db.settings.set('library:pinned', on ? list.filter((x) => x !== id) : [id, ...list].slice(0, MAX_PINS));
            toast(on ? t('libraryPlaylistsUi.pin.unpinned') : t('libraryPlaylistsUi.pin.pinned'));
            if (rerender) rerender();
        },
    });
    // A thin line pin (Lucas, 20 Nov.: « plus minimalistes »), filled in the accent when pinned (playlist-glass.css).
    btn.innerHTML = lineSvg('pin', 21);
    return btn;
}

// A row of the library swiped far to the left: « Masquer » shows under it,
// and past half its width it goes (`onHide`). A short swipe springs back.
export function swipeToHide(el, onHide) {
    let x0 = 0, y0 = 0, dx = 0, on = false, locked = false;
    el.classList.add('k-swipe');
    el.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        x0 = t.clientX; y0 = t.clientY; dx = 0; on = true; locked = false;
        el.style.transition = 'none';
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
        if (!on) return;
        const t = e.touches[0];
        const mx = t.clientX - x0, my = t.clientY - y0;
        if (!locked) {
            if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { on = false; return; } // scrolling
            if (Math.abs(mx) < 10) return;
            locked = true;
        }
        dx = Math.min(0, mx);
        el.style.transform = `translateX(${dx}px)`;
        el.classList.toggle('is-armed', dx < -el.offsetWidth * 0.5);
    }, { passive: true });
    const resetStyle = () => {
        el.style.transition = 'transform .22s ease, opacity .22s ease';
        el.style.transform = '';
        el.classList.remove('is-armed');
    };
    const end = () => {
        if (!on) return;
        const wasLocked = locked;
        const lastDx = dx;
        on = false;
        dx = 0;
        locked = false;
        el.style.transition = 'transform .22s ease, opacity .22s ease';
        if (wasLocked && lastDx < -el.offsetWidth * 0.5) {
            haptic();
            el.style.transform = 'translateX(-110%)';
            el.style.opacity = '0';
            setTimeout(onHide, 200);
        } else {
            resetStyle();
        }
        // The click that ends a swipe does not open the row.
        if (wasLocked) {
            const swallow = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
            el.addEventListener('click', swallow, { capture: true, once: true });
            // A touch click comes in a later task than touchend: not the next tick.
            setTimeout(() => el.removeEventListener('click', swallow, true), 400);
        }
    };
    const cancel = () => {
        if (!on) return;
        on = false;
        dx = 0;
        locked = false;
        resetStyle();
    };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', cancel);
    return el;
}

// ----- A playlist's actions shared by its page and the side bar's menu (Lucas, 20 Nov.) -----------------------
// « Modifier » (title, description, picture in one light glass card), « Radio » made into a Kaona playlist, and
// the right click on a playlist of the side bar (playlists-sidebar.js). The side bar is set up with nothing in
// hand: the screens' context (app.js ctx) is kept here when a screen is drawn (views.js) or given by app.js.

let shell = null;
/** The screens' context (library, player, db, toast, go…): kept for the side bar's menu. */
export function setPlaylistShell(ctx) { if (ctx && ctx.library) shell = ctx; }
export const playlistShell = () => shell;

const isKaona = (library, id) => !!(library && typeof library.playlistById === 'function' && library.playlistById(id));

/// The edit card: its picture (choose one, or back to the automatic one), its title, its description.
/// `autoCover`: the picture it has when he chose none (its first album's).
/// Deletes a Kaona playlist once he said yes; its page, if shown, gives way to the library's playlists.
/// Resolves with whether it was deleted.
export async function deletePlaylist({ id, library, toast = () => {}, go = null }) {
    const p = library && library.playlistById(id);
    if (!p) return false;
    if (!await askConfirm(t('views.playlist.deleteConfirm', { title: p.title }), { ok: t('common.delete'), danger: true, light: true })) return false;
    // Kaona Kit 1.2.0 (kit-gestures.js deletePlaylistGesture): its sidebar line comes apart, then the deletion runs
    // as before (the confirmation stays); « Annuler » makes it again from its title and songs, kept here first.
    let songs = [];
    try { songs = (await library.playlistTracks(id)).map((x) => x && x.id).filter(Boolean); } catch { /* none to restore */ }
    const title = p.title;
    return deletePlaylistGesture({
        id,
        title,
        remove: async () => {
            try {
                await library.removePlaylist(id);
                setPlaylistDescription(id, '').catch(() => {});
                const to = go || (shell && shell.go);
                if (to && location.hash.replace(/^#/, '') === '/playlist/' + encodeURIComponent(id)) to('/library?f=playlists');
                return true;
            } catch (e) { toast(e.message || String(e)); return false; }
        },
        // Without the kit's bar, the toast of before says it.
        restore: async () => {
            try {
                const made = await library.createPlaylist(title);
                if (made && songs.length) await library.addToPlaylist(made.id, songs, { quiet: false });
            } catch (e) { toast(e.message || String(e)); }
        },
        fallbackToast: () => toast(t('views.playlist.deleted')),
    });
}

/** Several of his playlists deleted at once: asked once, then a message to bring them all back. */
export async function deletePlaylists({ ids, library, toast = () => {} }) {
    const list = ids.map((id) => library.playlistById(id)).filter(Boolean);
    if (!list.length) return false;
    if (list.length === 1) return deletePlaylist({ id: list[0].id, library, toast });
    const n = list.length;
    const names = list.slice(0, 6).map((p) => p.title).join(', ') + (n > 6 ? '…' : '');
    if (!await askConfirm(t('multi.deleteConfirm', { n }), { ok: t('common.delete'), danger: true, light: true, body: h('p', { class: 'muted', dir: 'auto' }, names) })) return false;
    const gone = [];
    for (const p of list) {
        try {
            const songs = (await library.playlistTracks(p.id)).map((x) => x && x.id).filter(Boolean);
            const was = { title: p.title, songs, art: hasChosenArt(p.id) ? playlistArt(library, p.id) : '', desc: playlistDescription(p.id) };
            await library.removePlaylist(p.id);
            gone.push(was);
            await setPlaylistDescription(p.id, '').catch(() => {});
        } catch (e) { toast(e.message || String(e)); }
    }
    if (gone.length) toast(t('multi.playlistsDeleted', { n: gone.length }), 8000, { label: t('albumMenu.undo'), onclick: async () => {
        for (const was of gone.reverse()) {
            try {
                const made = await library.createPlaylist(was.title);
                if (!made) continue;
                if (was.songs.length) await library.addToPlaylist(made.id, was.songs, { quiet: false });
                if (was.art) await setPlaylistArt(made.id, was.art);
                if (was.desc) await setPlaylistDescription(made.id, was.desc);
            } catch (e) { toast(e.message || String(e)); }
        }
    } });
    return true;
}

/** The menu of several playlists picked together (playlists-page.js). */
export function openPlaylistsMenu(ids, at, ctx = shell) {
    const { library, player = null, toast = () => {} } = ctx || {};
    if (!library) return;
    const mine = ids.filter((id) => id !== LOVED_ID && isKaona(library, id));
    const songs = (fn) => async () => {
        const out = [];
        for (const id of ids) out.push(...playableIds(await tracksOf(library, id)));
        const list = [...new Set(out)];
        if (list.length) fn(list); else toast(t('views.plMenu.empty'));
    };
    const title = t('multi.playlists', { n: ids.length });
    openActionSheet({
        cover: null, title, className: 'asheet--plmenu', at,
        items: [
            player && { iconHtml: lineSvg('play'), label: t('views.plMenu.play'), onclick: songs((l) => player.playTracks(l, 0, 'selection', title)) },
            player && { iconHtml: lineSvg('shuffle'), label: t('views.plMenu.shuffle'), onclick: songs((l) => player.playTracks(l, 0, 'selection', title, { shuffle: true, random: true })) },
            player && { iconHtml: lineSvg('queue'), label: t('views.addToQueue'), onclick: songs((l) => { player.addToQueue(l); queueGesture(); toast(t('views.addedToQueue')); }) },
            mine.length > 0 && { iconHtml: lineSvg('trash'), label: t('multi.deletePlaylists', { n: mine.length }), danger: true, onclick: () => deletePlaylists({ ids: mine, library, toast }) },
        ].filter(Boolean),
    });
}

export function openPlaylistEditor({ id, library, toast = () => {}, autoCover = '' }) {
    // « Loved » keeps its name and is never deleted: its picture and its description only.
    const loved = id === LOVED_ID;
    const p = loved ? { id, title: t('common.liked') } : library && library.playlistById(id);
    if (!p) return;
    document.querySelectorAll('.pl-edit-wrap').forEach((el) => el._close && el._close());
    const prev = document.activeElement;
    let pending; // undefined: unchanged; '': back to the automatic one; a data: address: the one chosen
    const current = () => (pending === undefined ? playlistArt(library, id) || autoCover : pending || autoCover);
    const chosenNow = () => (pending === undefined ? hasChosenArt(id) : !!pending);
    const pic = h('span', { class: 'pl-edit__art' });
    const autoBtn = h('button', { type: 'button', class: 'pl-edit__link', onclick: () => { pending = ''; paintArt(); } }, t('views.plEdit.autoArt'));
    const paintArt = () => {
        const src = current();
        pic.replaceChildren(!src && loved ? lovedArt({ cls: 'pl-edit__img', size: 64, own: '' }) : src ? art(src, { cls: 'pl-edit__img', alt: '' }) : h('span', { class: 'pl-edit__img art--empty', 'aria-hidden': 'true' }, '♪'));
        autoBtn.hidden = !chosenNow();
    };
    const choose = async () => { const src = await pickPlaylistArt(); if (src) { pending = src; paintArt(); } };
    const nameIn = h('input', { type: 'text', class: 'pl-edit__input', value: p.title, maxlength: '120', 'aria-label': t('views.plEdit.name') });
    const descIn = h('textarea', { class: 'pl-edit__input pl-edit__area', rows: '3', maxlength: String(DESC_MAX), placeholder: t('views.plEdit.descPlaceholder'), 'aria-label': t('views.plEdit.desc') });
    descIn.value = playlistDescription(id);
    let busy = false;
    const save = async () => {
        if (busy) return;
        const name = nameIn.value.trim();
        if (!name) { nameIn.focus(); return; }
        busy = true;
        try {
            if (!loved && name !== p.title) await library.renamePlaylist(id, name);
            await setPlaylistDescription(id, descIn.value);
            if (pending !== undefined) await setPlaylistArt(id, pending);
            toast(t('views.plEdit.saved'));
            close();
        } catch (e) { busy = false; toast(e.message || String(e), 5000); }
    };
    const card = h('form', { class: 'pl-edit', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('views.plEdit.title'), onsubmit: (e) => { e.preventDefault(); save(); } },
        h('div', { class: 'pl-edit__head' }, t('views.plEdit.title')),
        h('div', { class: 'pl-edit__body' },
            h('div', { class: 'pl-edit__side' },
                h('button', { type: 'button', class: 'pl-edit__pick', title: t('views.plEdit.chooseArt'), 'aria-label': t('views.plEdit.chooseArt'), onclick: choose }, pic,
                    h('span', { class: 'pl-edit__pickhint', 'aria-hidden': 'true' }, t('views.plEdit.chooseArt'))),
                autoBtn),
            h('div', { class: 'pl-edit__fields' },
                loved ? null : h('label', { class: 'pl-edit__field' }, h('span', { class: 'pl-edit__label' }, t('views.plEdit.name')), nameIn),
                h('label', { class: 'pl-edit__field' }, h('span', { class: 'pl-edit__label' }, t('views.plEdit.desc')), descIn))),
        h('div', { class: 'pl-edit__acts' },
            // « Supprimer » here, discreet (Lucas, 20 Nov.: off the playlist's page), asked first.
            loved ? null : h('button', { type: 'button', class: 'pl-edit__delete', onclick: async () => { if (busy) return; if (await deletePlaylist({ id, library, toast })) close(); } }, t('views.playlist.delete')),
            h('button', { type: 'button', class: 'btn pl-edit__btn', onclick: () => close() }, t('common.cancel')),
            h('button', { type: 'submit', class: 'btn pl-edit__btn pl-edit__btn--ok' }, t('views.plEdit.save'))));
    // Nothing dimmed behind: the wrap only catches a click beside the card.
    const wrap = h('div', { class: 'pl-edit-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
    // (Not while its « Supprimer ? » is asked: Échap is that question's.)
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.ask-veil')) { e.preventDefault(); e.stopPropagation(); close(); } };
    function close() {
        document.removeEventListener('keydown', onKey, true);
        if (!wrap.isConnected) return;
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 180);
        if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
    }
    wrap._close = close;
    paintArt();
    document.addEventListener('keydown', onKey, true);
    document.body.append(wrap);
    requestAnimationFrame(() => wrap.classList.add('is-on'));
    if (loved) { descIn.focus(); return; }
    nameIn.focus();
    nameIn.select();
}

// ----- « Radio » on a playlist: a Kaona playlist of songs like its own (Lucas, 20 Nov.) -------------------------
// « Radio · {title} », first of his Kaona playlists, opened at once and filled when made (radio.js
// makePlaylistRadio, none of the playlist's songs). One per playlist: its id comes from the playlist's, so asking
// again makes the same one anew (another draw), on every device.
const making = new Set();
/** The id of a playlist's radio playlist. */
export const radioPlaylistId = (sourceId) => 'rd_' + hash('radio|' + String(sourceId));
/** Whether this playlist is a radio being made (its page says so instead of « Playlist vide »). */
export const radioBeingMade = (id) => making.has(id);
let fallbackMaker = null;

export async function radioPlaylist(sourceId, ctx = shell) {
    const { library, db = null, toast = () => {}, go = null, kaona = null } = ctx || {};
    if (!library) return;
    if (library.offlineNow) { toast(t('views.plRadio.offline')); return; }
    const rid = radioPlaylistId(sourceId);
    if (making.has(rid)) { toast(t('views.plRadio.busy')); if (go) go('/playlist/' + encodeURIComponent(rid)); return; }
    const src = (isKaona(library, sourceId) ? library.playlistById(sourceId) : library.serverPlaylistById && library.serverPlaylistById(sourceId)) || null;
    const srcTitle = sourceId === 'liked' ? t('common.liked') : (src && src.title) || 'Playlist';
    // A radio made living keeps its name « Radio fraîche · … » (living-radio.js).
    const title = (livingRadios() && livingRadios().titleOf(rid)) || t('radio.title', { title: srcTitle });
    const existed = !!library.playlistById(rid);
    making.add(rid);
    let filled = false;
    try {
        // Shown at once: the playlist first in Kaona's folder, its page saying it is being made.
        if (!existed) await library.createPlaylistWithId(rid, title);
        else if (library.playlistById(rid).title !== title) await library.renamePlaylist(rid, title).catch(() => {});
        if (db && typeof library.setKaonaPlaylistOrder === 'function') {
            // Only the order he dragged, with it first: the others keep their own (Spotify's for its copies).
            const kept = await db.settings.get('library:playlistOrder', []).catch(() => []);
            const order = Array.isArray(kept) ? kept.filter((x) => x !== rid) : [];
            await library.setKaonaPlaylistOrder([rid, ...order]).catch(() => {});
        }
        if (!playlistDescription(rid)) setPlaylistDescription(rid, t('views.plRadio.desc', { title: srcTitle })).catch(() => {});
        toast(t(existed ? 'views.plRadio.refreshing' : 'views.plRadio.making'), 4000);
        if (go) go('/playlist/' + encodeURIComponent(rid));
        let maker = radioMaker();
        if (!maker) maker = fallbackMaker || (fallbackMaker = createRadio({ library, kaona, db }));
        const r = await maker.playlistRadio(sourceId, { fresh: existed });
        const ids = ((r && r.ids) || []).slice(0, 50);
        if (!ids.length) { toast(t('views.plRadio.none'), 5000); return; }
        await library.setPlaylistTracks(rid, ids);
        filled = true;
        toast(t('views.plRadio.ready', { title, n: ids.length }), 4000);
    } catch (e) {
        toast(e.message || String(e), 5000);
    } finally {
        making.delete(rid);
        // A first radio that found nothing (an empty playlist, no network): no empty « Radio · … » left behind.
        if (!filled && !existed && library.playlistById(rid)) {
            try {
                await library.removePlaylist(rid);
                setPlaylistDescription(rid, '').catch(() => {});
                if (db && typeof library.setKaonaPlaylistOrder === 'function') {
                    const kept = await db.settings.get('library:playlistOrder', []).catch(() => []);
                    if (Array.isArray(kept) && kept.includes(rid)) await library.setKaonaPlaylistOrder(kept.filter((x) => x !== rid)).catch(() => {});
                }
            } catch { /* left as it is */ }
            if (go && location.hash.replace(/^#/, '') === '/playlist/' + encodeURIComponent(rid)) go(sourceId === 'liked' ? '/liked' : (isKaona(library, sourceId) ? '/playlist/' : '/server-playlist/') + encodeURIComponent(sourceId));
        }
        // Its page drawn again without « being made » (no change of songs when none was found).
        if (ctx && typeof ctx.rerender === 'function') ctx.rerender();
    }
}

// ----- The right click on a playlist of the side bar ----------------------------------------------------------
async function tracksOf(library, id) {
    if (id === 'liked') return typeof library.likedEverywhere === 'function' ? library.likedEverywhere().catch(() => library.likedTracks()) : library.likedTracks();
    try { return isKaona(library, id) ? await library.playlistTracks(id) : await library.serverPlaylistTracks(id); } catch { return []; }
}
const playableIds = (tracks) => tracks.filter((x) => x && !x.unavailable && x.access !== 'blocked').map((x) => x.id);

/// Its menu at the pointer (`at`: { x, y }): play, shuffle, queue, edit, pin, radio, delete.
export async function openPlaylistMenu(id, at, ctx = shell, { moves = null, shelf = false, more = [] } = {}) {
    const { library, db = null, toast = () => {}, go = null, rerender = null } = ctx || {};
    if (!library) return;
    const player = ctx.player || null;
    const kaona = isKaona(library, id);
    // « Loved » is the likes, not a playlist: played, pinned, moved, its picture changed, but never renamed nor deleted.
    const loved = id === 'liked';
    const p = loved ? { id, title: t('common.liked') } : kaona ? library.playlistById(id) : library.serverPlaylistById && library.serverPlaylistById(id);
    if (!p || p.folder) return;
    const pins = db ? await db.settings.get('library:pinned', []).catch(() => []) : [];
    const pinList = Array.isArray(pins) ? pins : [];
    const pinned = pinList.includes(id);
    const covers = kaona && typeof library.playlistCovers === 'function' ? library.playlistCovers(id) : null;
    const cover = (kaona || loved ? playlistArt(library, id) : p.cover) || (covers && covers[0]) || '';
    const withIds = (fn) => async () => {
        const ids = playableIds(await tracksOf(library, id));
        if (!ids.length) { toast(t('views.plMenu.empty')); return; }
        fn(ids);
    };
    const ctxKey = loved ? 'liked' : 'playlist:' + id;
    const prep = kaona ? await prepItem(id) : null;
    openActionSheet({
        cover, title: p.title, sub: kaona || loved ? BRAND : (p.serverName || ''), className: 'asheet--plmenu', at,
        items: [
            player && { iconHtml: lineSvg('play'), label: t('views.plMenu.play'), onclick: withIds((ids) => player.playTracks(ids, 0, ctxKey, p.title)) },
            player && { iconHtml: lineSvg('shuffle'), label: t('views.plMenu.shuffle'), onclick: withIds((ids) => player.playTracks(ids, 0, ctxKey, p.title, { shuffle: true, random: true })) },
            player && { iconHtml: lineSvg('queue'), label: t('views.addToQueue'), onclick: withIds((ids) => { player.addToQueue(ids); queueGesture(); toast(t('views.addedToQueue')); }) },
            (kaona || loved) && { iconHtml: lineSvg('edit'), label: t('views.plEdit.button'), onclick: () => openPlaylistEditor({ id, library, toast, autoCover: (covers && covers[0]) || '' }) },
            prep,
            db && { iconHtml: lineSvg('pin'), label: pinned ? t('views.plMenu.unpin') : t('views.plMenu.pin'), onclick: async () => {
                if (!pinned && pinList.length >= MAX_PINS) { toast(t('libraryPlaylistsUi.menu.maxPins', { n: MAX_PINS })); return; }
                await db.settings.set('library:pinned', pinned ? pinList.filter((x) => x !== id) : [id, ...pinList].slice(0, MAX_PINS));
                toast(pinned ? t('libraryPlaylistsUi.pin.unpinned') : t('libraryPlaylistsUi.pin.pinned'));
                if (rerender) rerender();
            } },
            // « Monter » and « Descendre » (the side bar, playlists-sidebar.js movesOf): their three places each in a
            // second menu, there.
            ...[['up', 'plMove.up', [['above', 'up', 'plMove.above'], ['folderTop', 'toTop', 'plMove.folderTop'], ['barTop', 'toTop', 'plMove.barTop']]],
                ['down', 'plMove.down', [['below', 'down', 'plMove.below'], ['folderBottom', 'toBottom', 'plMove.folderBottom'], ['barBottom', 'toBottom', 'plMove.barBottom']]]]
                .map(([ico, word, ways]) => moves && ways.some(([k]) => moves[k]) && { iconHtml: lineSvg(ico), label: t(word), trailing: '›', onclick: () => setTimeout(() => openActionSheet({
                    cover, title: p.title, sub: t(word), className: 'asheet--plmenu', at,
                    items: ways.filter(([k]) => moves[k]).map(([k, i, w]) => ({ iconHtml: lineSvg(i), label: t(w), onclick: () => Promise.resolve(moves[k]()).catch((e) => toast(e.message || String(e))) })),
                }), 0) }),
            // « Radios » (the side bar): placed there, or back in its own folder (radio-shelf.js).
            !loved && shelf && radioShelf() && radioShelf().menuItem(p),
            // Into one of the folders he made there (side-folders.js).
            shelf && sideFolders() && sideFolders().menuItem(p, at),
            // Strict Spotify: its playlist is no radio's seed.
            !(p.service === 'spotify' && library.spotifyStrictOn && library.spotifyStrictOn()) && { iconHtml: lineSvg('radio'), label: t('views.playlist.radioBtn'), sub: t('views.plRadio.sub'), onclick: () => radioPlaylist(id, ctx) },
            // A radio playlist: made living, or fixed again (living-radio.js).
            !loved && livingRadios() && livingRadios().menuItem(id),
            ...more,
            kaona && { iconHtml: lineSvg('trash'), label: t('common.delete'), danger: true, onclick: () => deletePlaylist({ id, library, toast, go }) },
        ].filter(Boolean),
    });
}

// Thin line icons (one stroke of 1.5, lighter than icons.js's 1.7): the menu above, and the playlist page's
// shuffle and pin (Lucas, 20 Nov.: « plus minimalistes »).
const LINE = {
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    shuffle: '<path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h2a4 4 0 0 0 3.3-1.7l5.4-7.6A4 4 0 0 1 16 7h6"/><path d="M2 6h2a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6a4 4 0 0 1-3.3-1.8l-.4-.5"/>',
    queue: '<path d="M4 6h12"/><path d="M4 11h12"/><path d="M4 16h7"/><path d="M18 13.5v7"/><path d="M14.5 17h7"/>',
    edit: '<path d="M4.5 19.5l.9-3.6L15.8 5.5a1.9 1.9 0 0 1 2.7 2.7L8.1 18.6z"/><path d="M14 7.3l2.7 2.7"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2v.8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    radio: '<circle cx="12" cy="12" r="1.6"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
    up: '<path d="M12 19V5"/><path d="m6 11 6-6 6 6"/>',
    toTop: '<path d="M5 4.5h14"/><path d="M12 20V9"/><path d="m7 14 5-5 5 5"/>',
    down: '<path d="M12 5v14"/><path d="m6 13 6 6 6-6"/>',
    toBottom: '<path d="M5 19.5h14"/><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/>',
    // « Préparer les sources »: a list whose lines get their tick; « Arrêter »: a square.
    sources: '<path d="M4 6.5h9"/><path d="M4 11.5h9"/><path d="M4 16.5h6"/><path d="m14.5 16 2.2 2.2 4.3-4.7"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2"/>',
    trash: '<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4.5h5v2"/><path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/>',
};
const lineSvg = (name, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${LINE[name] || ''}</svg>`;
/// One of those drawings as an element (the playlist page's hero).
export function lineIcon(name, size = 20) {
    const span = document.createElement('span');
    span.className = 'hero__ico pl-line';
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = lineSvg(name, size);
    return span;
}
