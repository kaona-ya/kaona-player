// An album's menu at the pointer (a right click on its cover, page Albums) and the window that corrects its tags
// (Lucas, 21 Nov.: « faire un clic droit pour avoir des options à propos de cet album », « un clic droit modifier
// pour corriger ces méta tags »). The correction stays in Kaona (album-edits.js, library.editAlbum).

import { h } from './dom.js';
import { t } from './i18n.js';
import { openActionSheet } from './mobile.js';
import { pickPlaylistArt } from './playlist-art.js';
import { isAlbumLiked, toggleAlbumLike } from './album-likes.js';
import { UNKNOWN_ARTIST } from './album-edits.js';
import './playlist-glass.css';
import { queueGesture } from './kit-gestures.js';

const LINE = {
    play: '<path d="M8 5.5v13l10.5-6.5z"/>',
    next: '<path d="M4 7h11M4 12h11M4 17h7"/><path d="M17 14l3 3-3 3"/>',
    queue: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z"/>',
    artist: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 19.5a7 7 0 0 1 14 0"/>',
    edit: '<path d="M4.5 19.5l.9-3.6L15.8 5.5a1.9 1.9 0 0 1 2.7 2.7L8.1 18.6z"/><path d="M14 7.3l2.7 2.7"/>',
    hide: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.6 3.2M6.6 7.6A16.6 16.6 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.6 9.6 0 0 0 4.1-.9"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/>',
};
const line = (name) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${LINE[name] || ''}</svg>`;

/**
 * The menu of an album. `at`: { x, y } of the right click. `hide()`: takes it off the page Albums (the caller
 * keeps the list of what is hidden); `onEdited()`: the page drawn again after a correction.
 */
export function openAlbumMenu({ album, at = null, library, player, toast = () => {}, go, choosePlaylist = null, hide = null, onEdited = null }) {
    if (!album) return;
    const ids = async () => (await library.albumTracks(album.id).catch(() => [])).filter((x) => x.access !== 'blocked').map((x) => x.id);
    const withIds = (fn) => async () => { const list = await ids(); if (!list.length) { toast(t('albumMenu.empty')); return; } fn(list); };
    const liked = isAlbumLiked(album);
    openActionSheet({
        cover: album.cover, title: album.title, sub: album.artist, at,
        items: [
            player && { iconHtml: line('play'), label: t('views.play'), onclick: withIds((list) => player.playTracks(list, 0, 'album:' + album.id, album.title)) },
            player && { iconHtml: line('next'), label: t('views.playNext'), onclick: withIds((list) => { player.playNext(list); toast(t('views.album.playsNext')); }) },
            player && { iconHtml: line('queue'), label: t('views.addToQueue'), onclick: withIds((list) => { player.addToQueue(list); queueGesture(); toast(t('views.addedToQueue')); }) },
            choosePlaylist && { iconHtml: line('plus'), label: t('views.addToPlaylist'), onclick: withIds((list) => choosePlaylist(list)) },
            { iconHtml: line('heart'), label: liked ? t('views.album.unlike') : t('views.album.like'), onclick: async () => { await toggleAlbumLike(album); if (onEdited) onEdited(); } },
            go && library.artistById && library.artistById(album.artistKey) && { iconHtml: line('artist'), label: t('views.album.goToArtist'), onclick: () => go('/artist/' + encodeURIComponent(album.artistKey)) },
            { iconHtml: line('edit'), label: t('albumMenu.edit'), sub: t('albumMenu.editSub'), onclick: () => openAlbumEditor({ album, library, toast, onSaved: onEdited }) },
            hide && { iconHtml: line('hide'), label: t('albumMenu.hide'), sub: t('albumMenu.hideSub'), onclick: hide },
        ].filter(Boolean),
    });
}

// A favourite album is known by its artist and title (album-likes.js): renamed, its heart goes with it.
async function keepLike(before, after, wasLiked) {
    if (!wasLiked || !after || isAlbumLiked(after)) return;
    try { await toggleAlbumLike(after, true); await toggleAlbumLike(before, false); } catch { /* kept as it was */ }
}

/** The glass window that corrects an album: its cover, its title, its artist; « Remettre d'origine » when changed. */
export function openAlbumEditor({ album, library, toast = () => {}, onSaved = null }) {
    document.querySelectorAll('.pl-edit-wrap').forEach((el) => el._close && el._close());
    const prev = document.activeElement;
    const orig = album.orig || { title: album.title, artist: album.artist, cover: album.cover };
    const kept = (library.albumEdit && library.albumEdit(album.id)) || null;
    let cover; // undefined: unchanged; '': none of his own; a data: address: the one chosen
    const pic = h('span', { class: 'pl-edit__art' });
    const ownBtn = h('button', { type: 'button', class: 'pl-edit__link', onclick: () => { cover = ''; paint(); } }, t('albumMenu.coverOwn'));
    const paint = () => {
        const src = cover === undefined ? album.cover : cover || orig.cover;
        const img = h('img', { class: 'pl-edit__img', alt: '' });
        // The source's cover may not load (that is often why he picks one): the ♪ then.
        img.addEventListener('error', () => img.replaceWith(h('span', { class: 'pl-edit__img pl-edit__img--empty', 'aria-hidden': 'true' }, '♪')), { once: true });
        if (src) img.src = src; else queueMicrotask(() => img.dispatchEvent(new Event('error')));
        pic.replaceChildren(img);
        ownBtn.hidden = !(cover ? true : cover === undefined && kept && kept.cover);
    };
    const choose = async () => { const src = await pickPlaylistArt(); if (src) { cover = src; paint(); } };
    const field = (label, input) => h('label', { class: 'pl-edit__field' }, h('span', { class: 'pl-edit__label' }, label), input);
    const titleIn = h('input', { type: 'text', class: 'pl-edit__input', maxlength: '200', value: album.title || '', 'aria-label': t('albumMenu.title') });
    const artistIn = h('input', { type: 'text', class: 'pl-edit__input', maxlength: '200', value: album.artist === UNKNOWN_ARTIST ? '' : album.artist || '', placeholder: UNKNOWN_ARTIST, 'aria-label': t('albumMenu.artist') });
    let busy = false;
    const done = (a, word) => { toast(t(word, { title: (a && a.title) || titleIn.value })); close(); if (onSaved) onSaved(a); };
    const save = async (e) => {
        if (e) e.preventDefault();
        if (busy) return;
        busy = true;
        try {
            const wasLiked = isAlbumLiked(album);
            const a = await library.editAlbum(album.id, { title: titleIn.value || orig.title, artist: artistIn.value || orig.artist, cover: cover === undefined ? undefined : cover });
            await keepLike(album, a, wasLiked);
            done(a, 'albumMenu.saved');
        } catch (err) { toast(err.message || String(err)); } finally { busy = false; }
    };
    const reset = kept ? h('button', { type: 'button', class: 'pl-edit__delete', onclick: async () => { try { const wasLiked = isAlbumLiked(album); const a = await library.editAlbum(album.id, null); await keepLike(album, a, wasLiked); done(a, 'albumMenu.resetDone'); } catch (err) { toast(err.message || String(err)); } } }, t('albumMenu.reset')) : null;
    const card = h('form', { class: 'pl-edit album-edit', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('albumMenu.edit'), onsubmit: save },
        h('div', { class: 'pl-edit__head' }, t('albumMenu.edit')),
        h('div', { class: 'pl-edit__body' },
            h('div', { class: 'pl-edit__side' },
                h('button', { type: 'button', class: 'pl-edit__pick', title: t('albumMenu.coverPick'), onclick: choose }, pic, h('span', { class: 'pl-edit__pickhint' }, t('albumMenu.coverPick'))),
                ownBtn),
            h('div', { class: 'pl-edit__fields' },
                field(t('albumMenu.title'), titleIn),
                field(t('albumMenu.artist'), artistIn),
                h('p', { class: 'album-edit__note' }, t('albumMenu.note')))),
        h('div', { class: 'pl-edit__acts' },
            reset,
            h('button', { type: 'button', class: 'btn pl-edit__btn', onclick: () => close() }, t('common.cancel')),
            h('button', { type: 'submit', class: 'btn pl-edit__btn pl-edit__btn--ok' }, t('albumMenu.save'))));
    const wrap = h('div', { class: 'pl-edit-wrap', onmousedown: (e) => { if (e.target === wrap) close(); } }, card);
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
    function close() {
        document.removeEventListener('keydown', onKey, true);
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 180);
        if (prev && prev.focus) { try { prev.focus(); } catch { /* gone */ } }
    }
    wrap._close = close;
    paint();
    document.body.append(wrap);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => { wrap.classList.add('is-on'); (artistIn.value ? titleIn : artistIn).focus(); });
    return close;
}
