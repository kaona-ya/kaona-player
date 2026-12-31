// The screens. Each view returns a DOM element (or a promise of one) built
// from the library; app.js mounts it and re-renders when the library changes.

import { offlineIds } from './offline-ids.js';
export { offlineIds };
import { compareVersions, shortNotes, UP_TO_DATE_FOR_MS } from './updates.js';
import { genreChoices, genreArt, albumInFamily } from './genre-mixes.js';
import { lovedArt, LOVED_ID } from './loved-art.js';
import { multiSelect, holdToSelect } from './multi-select.js';
import { mixPins, pinMix, openMixArtistPicker } from './mix-artist-picker.js';
import { mixArt, coverUrls, onMixesMade, mixesMade } from './mix-art.js';
import { firstCovers } from './mix-covers.js';
import { SHOWN_MIN, repeatIds, mixArtists, artistSlots, recentArtists, songsBy, withoutAlbums } from './more-mixes.js';
import { askConfirm } from './dialog.js';
import { accountLeaving } from './account-switch.js';
import { deleteAccountFlow } from './session-access.js';
import { emailSignIn } from './email-sign-in.js';
import { scrollParent, edgeScroller } from './edge-scroll.js';
import { getLang, t, t as tx, accountName, getLangSetting, setLangSetting, dateLocale, LANGS, LANG_LABELS, compactCount } from './i18n.js';
import { pairCodeNotice, ageMinutes } from './pair-warning.js';
import { formatPairCode, bindPairCodeInput } from './pair-code-input.js';
import { bugButton } from './bug-report.js';
import { h, fmtTime, fmtDuration, art, thumb, mosaic, lastSegment, hash, loadAhead } from './dom.js';

import { jumpTo } from './queue-jump.js';
import { queueModel, goneCount, movedIds, queueRows, planMove, runMove, takeOut } from './queue-rows.js';
import { openAlbumMenu, openAlbumEditor } from './album-menu.js';
import { HIDDEN_KEY as ALBUMS_HIDDEN_KEY } from './album-edits.js';
import { trackSheet, tracksSheet, openActionSheet, openTrackInfoSheet, tintFromCover, backdropLevels, haptic, phone, soundSheet } from './mobile.js';
import { soundTitle } from './sound-popover.js';
import { phoneGeneral, phoneMusic } from './phone-settings.js';
import { onPhoneSettings } from '../../player/phone-set.js';
import { artistRoute, artistNameRoute, firstArtist } from './sc-artist-view.js';
// « Partager » (share-menu.js sets the menu; no menu set, no button).
import { shareButton, blockedPeopleSection, canShare, openShare } from './share-hook.js';
import { connectedDevicesSection } from './sessions-view.js';
import './settings-polish.css';
import { attachPastille } from './row-playlists.js';
import { trackCard as shareTrack, albumCard as shareAlbum, artistCard as shareArtist, playlistCard as sharePlaylist } from './share-card.js';
import { parseShared, describeShared } from './share.js';
import { backdropPanel } from './np-backdrop-panel.js';
import { sleepOptions, sleepLabel } from './sleep-timer.js';
import { playUiSound } from './kaona-kit.js';
import { probeSpotifySdk, sdkProbeAllowed } from './spotify-sdk-probe.js';
import { soundsSettings } from './sounds-settings.js';
import { queueGesture, likeGesture, searchGesture, unqueueGesture } from './kit-gestures.js';
import { fmtHours, statsPeriods, weekdayLabels } from './stats.js';
import { searchFilterChips, searchSyntaxHint, parseSearchQuery, hasQueryToken, toggleQueryToken } from './search-filters.js';
import { auditLibraryHealth, listTag } from './track-info.js';
import { appearanceSection } from './themes.js';
import { nameAndNote, partsOf, rowsOf, accountCards, setCard, setFold, setGroup, setRow, sheetIcon, foldSection, twoCols } from './settings-sheet.js';
import { wheel } from './wheel.js';
import { sideStyleRows } from './sidebar-style.js';
import { LANG_FLAGS } from './lang-flags.js';
import { hiddenMenus, setHiddenMenus } from '../../player/sheet-bar.js';
// « Chaînes YouTube » (yt-channels.js): a playlist per channel he ticks, in Réglages › Musique.
import { ytChannelsSection, openYtChannels } from './yt-channels-view.js';
import { UPPWIND_DEFAULT_URL, UPPWIND_DEFAULT_ARTISTS } from '../sources/uppwind.js';
import { spotifyUrl, capSpotifyRow } from './spotify-brand.js';
import { soundcloudCredit, openExternal, spotifyMark, spotifyName, spotifyButton, spotifyFullLogo, soundcloudMark, jellyfinMark } from './attribution.js';
import { legalUrls } from './strings/moderation.js';
import { SOURCE_URL, noticesUrl } from './source-code.js';
import { icon, hasIcon, iconPath, iconHtml } from './icons.js';
import { playlistArt, playlistDescription, setPlaylistDescription } from './playlist-art.js';
import { readGaps, gapsNow, restoreMissing } from './spotify-mirror.js';
import { isAlbumLiked, toggleAlbumLike, albumLikeRank, albumLikeKey } from './album-likes.js';
import { isFollowed, bellOn, toggleFollow, toggleBell, askNotifications } from './artist-follow.js';
import { artistStats } from './artist-stats.js';
// Lot 4: « Tes amis écoutent aussi » in the artist page's right column.
import { artistFriendsBlock } from './artist-friends.js';
const svgOf = (name) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${iconPath(name)}</svg>`;
// A page's « … » (Lucas, 21 nov.): three drawn dots, the same size and colour as its other buttons, not the « ⋯ » character.
const dotsIcon = () => { const el = h('span', { class: 'icon hero__dots', 'aria-hidden': 'true' }); el.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="5.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="18.5" cy="12" r="1.6"/></svg>'; return el; };
import { rankSearch, normSearch } from './search-rank.js';
import { mergeVersions, workKey, isSpotifyResult } from './search-merge.js';
import { soundcloudSection, spotifySection } from './service-view.js';
import { strictTrack, strictOn, withoutStrict } from './spotify-strict.js';
import { scrobbleSettings } from './scrobble-view.js';
import { historySettings } from './history-import-view.js';
import { sortEntries, folders } from './library-playlists.js';
import { FOLDER_NAMES_KEY, namesOf, folderNameOf } from './folder-names.js';
import { radioShelf } from './radio-shelf.js';
import { startPicking, pickingDrawn, pickingRow } from './row-picking.js';
import { playlistsPage } from './playlists-page.js';
import { livingRadios } from './living-radio.js';
import { createGapFill } from './gap-fill.js';
import './gap-fill.css';
import { loadPlaylistState, sourceIcon, onLongPress, playlistMenu, sortButton, swipeToHide, setPlaylistShell, playlistShell, openPlaylistMenu, openPlaylistEditor, radioPlaylist, radioBeingMade, lineIcon, prepItem } from './library-playlists-ui.js';
import { sourcePrep } from './source-prep.js';
import { spanOfDay, spanLabel } from './forgotten-spans.js';
import { audioOutputSection } from './audio-output-view.js';
import { bitPerfectSection } from './bit-perfect-view.js';
import { approveJellyfinMode } from './connect.js';
import { fxSection } from './fx-view.js';
import { strideSection } from './stride-view.js';
import { lastfmStats } from './stats-lastfm.js';
import { hasAccountStats } from './listen-source.js';
import { deezerTurn, artistPhoto, artistPhotoChoices, chooseArtistPhoto, hasChosenArtistPhoto, forgetArtistPhoto, hideArtistPhoto, resetArtistPhoto, isArtistPhotoHidden, knownCover, fillCover } from './artist-photos.js';
import { fold, cleanTitle } from './match.js';
import { loadHomeHidden, hideOnHome, showOnHome, showAllOnHome, hiddenHomeList, markSection, markItem, applyHomeHidden, homeHideMenu } from './home-hide.js';
import { recoSourceLabel } from './recommend.js';
import { laneChips } from './reco-why.js';
import { qualityOptions } from './stream-quality.js';
import { OFFLINE_PLAYLISTS, OFFLINE_LIKED, OFFLINE_TOP, OFFLINE_MIX } from './offline-keep.js';
import { homeCarousel, coversOf, dayOrder, refreshHomeCarousel } from './home-carousel.js';
import { journalText } from './journal.js';
import { exportPlaylist, openImportSheet, canShareFile } from './playlist-io.js';
import { exportMyData } from './data-export.js';
import { appIconSettings } from './app-icon.js';
import { homeShortcutItem } from './home-shortcut.js';
import { shortcutsSettings } from './shortcuts-settings.js';
import { formatBytes } from './data-usage.js';
import { findDuplicates } from './duplicates.js';
import { dedupePill, openDedupe, cleanAllPlaylists, spotifyExtra } from './dedupe-view.js';
import { collectQueueIds, shuffleUserQueue, dedupeUserQueue, saveQueueAsPlaylist } from './queue-tools.js';
import { fetchArtistCatalog, renderArtistCatalogSection, knownTracksOf, recentCovers } from './artist-catalog.js';
import { askOnce, askedBy } from './ask-once.js';
import { skeletonRows } from './skeleton.js';
import { getCollabPlaylistMeta, openCollabPlaylistModal, viewBlend as socialViewBlend } from './social.js';
import { deskTopBar } from './desk-layout.js';
import { albumJournalStrip, albumJournalRateButton, journalPromptSetting } from './album-journal-view.js';
import './playlist-glass.css';
import { swipeSection } from './swipe-view.js';
import { nextSort, applyCols, colHandle } from './row-cols.js';
import { sheetAnswer, downloadSaid } from './sheet-words.js';
import { STATIONS, retiredStation } from './live-radios.js';
import { BRAND, PLAYER_NAME } from '../config/brand.js';

export function viewBlend(ctx) {
    return socialViewBlend({ ...ctx, trackRows });
}

function page(title, count, ...body) {
    return pageWith(title, count, null, ...body);
}

// The same page, with controls at the right of the header.
function pageWith(title, count, actions, ...body) {
    return h('div', { class: 'page' },
        h('div', { class: 'page__head' },
            h('h1', { class: 'page__title' }, title),
            count != null ? h('span', { class: 'page__count' }, count) : null,
            actions ? h('div', { class: 'page__actions' }, actions) : null),
        ...body);
}

// Réglages, whichever part is shown: one column in the middle of the window (settings-polish.css).
function settingsPage(actions, ...body) {
    const el = pageWith(t('common.settings'), null, actions, ...body);
    el.classList.add('page--settings');
    return el;
}
/** A rubric of the sheet's Réglages. */
function rubricPage(rubric, body, go = null) {
    // Its sources, at the top of every rubric: no need to look for them down the page.
    const el = settingsPage(go ? h('button', { type: 'button', class: 'btn kset__sources', onclick: () => go('/sources') }, sheetIcon('cloud'), h('span', null, t('kp.sources.title'))) : null, body);
    el.classList.add('page--sheet');
    el.dataset.rubric = rubric;
    return el;
}
/** Another rubric, or the same one drawn again, on the page already shown: its title and its tabs stay. */
export function swapRubric(shown, next) {
    const [old, body] = [shown.querySelector(':scope > .kset'), next.querySelector(':scope > .kset')];
    if (!old || !body) return false;
    // « Vidéo »: what was there stays till Kaona Video's cards are laid over it (player/shell.js, html.kp-over).
    if (next.dataset.rubric !== 'video') old.replaceWith(body);
    shown.dataset.rubric = next.dataset.rubric;
    return true;
}

// "Aléatoire": a mix of the albums `albums()` returns, played as one context.
function mixButton({ library, player, toast, albums, ctxKey, title, label = null }) {
    return h('button', {
        class: 'btn btn--ico', disabled: !player, title: t('views.mix.title'),
        onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
                const ids = await library.mixTrackIds(albums());
                if (!ids.length) { toast(t('views.mix.nothing')); return; }
                player.playTracks(ids, 0, ctxKey, title);
                toast(t('app.radio.playing', { title: 'Mix', n: ids.length }));
            } catch (err) { toast(t('views.mix.failed', { msg: err.message || err })); } finally { btn.disabled = false; }
        },
    // In a header (.hero__mix) only its icon shows, the words in its title (they were drawn at font-size 0:
    // nothing to see on an artist's page, Lucas, 17 Nov.).
    }, icon('shuffle', { size: 22, cls: 'icon hero__ico' }), h('span', { class: 'hero__label' }, label || t('common.shuffle')));
}

// The sleep timer select, shared by the queue page and the settings.
function sleepSelect(sleep) {
    if (!sleep) return null;
    const st = sleep.status();
    const value = !st.active ? 'off' : (st.value || (st.mode === 'track' ? 'track' : String(Math.round((st.endAt - Date.now()) / 60000) || 1)));
    const all = sleepOptions();
    const options = all.some(([k]) => k === value) ? all : [...all, [value, sleepLabel(st)]];
    return headSelect(value, options, tx('views.sleep.label'), (v) => sleep.apply(v));
}

function empty(strong, text) {
    return h('div', { class: 'empty' }, h('strong', null, strong), text || null);
}

function emptyLibrary(go, platform, library = null) {
    // A server is still answering, at start, with nothing kept from last time.
    if (library && library.loadingServers) {
        return h('div', { class: 'empty' }, h('strong', null, t('views.emptyLibrary.loading')), h('p', { class: 'muted', style: { margin: 0 } }, t('views.emptyLibrary.loadingSub')));
    }
    const hint = platform && platform.canScanFolders
        ? t('views.emptyLibrary.hintFolders')
        : t('views.emptyLibrary.hint');
    return h('div', { class: 'empty' },
        h('strong', null, t('views.emptyLibrary.title')),
        h('p', { style: { margin: '0 0 14px' } }, hint),
        h('button', { class: 'btn btn--primary', onclick: () => go('/sources') }, t('views.emptyLibrary.addSource')));
}

// Albums from a server carry its name, so the same album from two sources
// stays tellable apart.
// The source is named on the card only when the library mixes several;
// with one, it is just noise under every album.
export function albumCard(a, go, library) {
    const several = library ? library.servers.length + library.folders.length > 1 : false;
    const source = several && a.serverId ? library.serverById(a.serverId) : null;
    const sub = [a.artist, a.year].filter(Boolean).join(' · ');
    const card = h('button', { class: 'card card--album', title: source ? `${a.title} · ${source.name}` : a.title, onclick: () => go('/album/' + encodeURIComponent(a.id)) },
        art(thumb(a.cover, 400), { alt: a.title }),
        h('div', { class: 'card__title', dir: 'auto' }, a.title),
        // The source in its title only, not under it (Lucas, 21 Nov.: « pas obligé d'afficher le texte Jellyfin »).
        h('div', { class: 'card__sub', dir: 'auto' }, sub));
    // A heart on its cover (Lucas, 17 Nov.): liked or not in one click, without opening it.
    const artEl = card.querySelector('.card__art');
    if (artEl) {
        const wrap = h('span', { class: 'card__artwrap' });
        artEl.replaceWith(wrap);
        wrap.append(artEl, albumHeart(a, 'card__heart'));
    }
    return card;
}

/** The heart of an album (album-likes.js): a span (it sits inside a card's button), a click toggles it. */
function albumHeart(a, cls) {
    const el = h('span', { class: cls + ' album-heart', role: 'button', tabindex: '0' });
    const paint = () => {
        const on = isAlbumLiked(a);
        el.classList.toggle('is-on', on);
        el.setAttribute('aria-pressed', on ? 'true' : 'false');
        el.title = on ? t('views.album.unlike') : t('views.album.like');
        el.setAttribute('aria-label', el.title);
        el.replaceChildren(icon(on ? 'likedOn' : 'liked', { size: cls === 'card__heart' ? 18 : 22 }));
    };
    const flip = async (e) => { e.preventDefault(); e.stopPropagation(); await toggleAlbumLike(a); paint(); };
    el.addEventListener('click', flip);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') flip(e); });
    paint();
    return el;
}

// An artist the services know (a Spotify song's), not the library: his page by name.
// `hint`: a song of his the results show ({ title, album }), which confirms his photo (artist-photos.js).
function onlineArtistCard(name, { go, library, hint = null }) {
    const img = h('img', { class: 'card__art', alt: name, decoding: 'async' });
    const card = h('button', { class: 'card card--artist', onclick: () => go(artistNameRoute(name, library)) },
        img,
        h('div', { class: 'card__title', dir: 'auto' }, name),
        h('div', { class: 'card__sub', dir: 'auto' }, t('views.rows.artist')));
    artistPhoto(img, name, '', hint);
    return card;
}

function artistCard(a, go) {
    const card = h('button', { class: 'card card--artist', onclick: () => go('/artist/' + encodeURIComponent(a.id)) },
        art(thumb(a.cover, 400), { alt: a.name }),
        h('div', { class: 'card__title', dir: 'auto' }, a.name),
        h('div', { class: 'card__sub', dir: 'auto' }, t('views.artist.sub', { albums: a.albumCount, n: a.trackCount })));
    // The artist's own photo (artist-photos.js), not one of the album covers.
    artistPhoto(card.querySelector('.card__art'), a.name, thumb(a.cover, 400));
    return card;
}

// The shell hands the playlist chooser over (app.js); lists call it with ids.
let choosePlaylistFn = null;
export function setPlaylistChooser(fn) { choosePlaylistFn = fn; }
/**
 * « Ajouter à une playlist » from outside the views (the profile's journal…): the shell's chooser, a tick
 * where the song already is when it is one. `trackIds`: an id or a list of ids. False when no chooser is set.
 */
export function openPlaylistPicker(trackIds) {
    const ids = (Array.isArray(trackIds) ? trackIds : [trackIds]).filter(Boolean).map(String);
    if (!choosePlaylistFn || !ids.length) return false;
    choosePlaylistFn(ids);
    return true;
}
// « Remplacer par… » (replace-sheet.js), set by app.js.
let replaceFn = null;
export function setReplacer(fn) { replaceFn = fn; }

// A small modal question with one text field; resolves to the text or null (`empty`: '' when nothing is typed,
// null only when it is closed).
export function promptSheet(title, value = '', { placeholder = '', ok = 'OK', type = 'text', empty = false } = {}) {
    return new Promise((resolve) => {
        const prev = document.activeElement;
        document.querySelectorAll('dialog.sheet').forEach((d) => d.remove());
        const input = h('input', { type, value, placeholder, 'aria-label': title });
        const dlg = h('dialog', { class: 'sheet sheet--ask' });
        let done = false;
        const finish = (v) => {
            if (done) return;
            done = true;
            try { dlg.close(); } catch { /* already closed */ }
            dlg.remove();
            if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
            resolve(v);
        };
        dlg.append(
            h('div', { class: 'sheet__head' }, title),
            h('form', { class: 'sheet__new', onsubmit: (e) => { e.preventDefault(); finish(sheetAnswer(input.value, { type, empty })); } },
                input,
                h('button', { class: 'btn btn--primary', type: 'submit' }, ok),
                h('button', { class: 'btn', type: 'button', onclick: () => finish(null) }, t('common.cancel'))));
        dlg.addEventListener('click', (e) => { if (e.target === dlg) finish(null); });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
        document.body.append(dlg);
        dlg.showModal();
        input.focus();
        input.select();
    });
}

// Rows that can be dragged to a new position (desktop); `onReorder(from, to)`.
function makeSortable(list, onReorder) {
    list.kaonaReorder = onReorder; // the phone drags by the grip (mobile.js)
    list.classList.add('list--sortable');
    // With the mouse (desktop, web): a row follows the pointer and the others
    // make room. Not the page's own drag and drop: the desktop app's drop of
    // files (Tauri's, on Windows) keeps it from ever starting.
    list.addEventListener('dragstart', (e) => e.preventDefault());
    let drag = null;
    const rowsOf = () => [...list.querySelectorAll('.row[data-index]')];
    // The page carried along near its top and bottom while a row is held, the wheel's scrolling counted
    // (edge-scroll.js; Lucas, 22 Nov.: « le placer plus haut dans une playlist sans scroller avec ma scroll wheel »).
    const stopEdge = (d) => { if (d && d.edge) { d.edge.stop(); d.box.removeEventListener('scroll', d.onScroll); } };
    function move(e) {
        if (!drag || e.pointerId !== drag.id) return;
        drag.y = e.clientY;
        if (!drag.moved) {
            if (Math.abs(e.clientY - drag.y0) < 5) return;
            drag.moved = true;
            drag.rows = rowsOf();
            drag.h = drag.row.getBoundingClientRect().height || 52;
            drag.row.classList.add('is-dragging');
            list.classList.add('is-sorting');
            if (e.pointerType === 'mouse') {
                drag.box = scrollParent(list);
                drag.st0 = drag.box.scrollTop;
                drag.onScroll = () => paintDrag();
                drag.edge = edgeScroller(drag.box, drag.onScroll);
                drag.box.addEventListener('scroll', drag.onScroll, { passive: true });
            }
        }
        e.preventDefault();
        if (drag.edge) drag.edge.at(e.clientY);
        // Out of the list sideways, or over a playlist of the side bar: the song goes to another playlist
        // (drag-to-playlist.js), the list's own order is left as it was.
        const lr = list.getBoundingClientRect();
        const hook = typeof window !== 'undefined' && window.__kaonaSongDrag;
        if (hook && (e.clientX < lr.left - 24 || e.clientX > lr.right + 24 || hook.isTarget(e.clientX, e.clientY))) {
            const d = drag;
            drag = null;
            stopEdge(d);
            document.removeEventListener('pointermove', move);
            document.removeEventListener('pointerup', up);
            document.removeEventListener('pointercancel', up);
            for (const r of d.rows) r.style.transform = '';
            d.row.classList.remove('is-dragging');
            list.classList.remove('is-sorting');
            hook.start(d.row, e);
            return;
        }
        paintDrag();
    }
    function paintDrag() {
        if (!drag || !drag.moved) return;
        const dy = drag.y - drag.y0 + (drag.box ? drag.box.scrollTop - drag.st0 : 0);
        drag.row.style.transform = `translateY(${dy}px)`;
        const from = drag.rows.indexOf(drag.row);
        const to = Math.max(0, Math.min(drag.rows.length - 1, from + Math.round(dy / drag.h)));
        drag.to = to;
        drag.rows.forEach((r, i) => {
            if (r === drag.row) return;
            const shift = from < to ? (i > from && i <= to ? -drag.h : 0) : (i < from && i >= to ? drag.h : 0);
            r.style.transform = shift ? `translateY(${shift}px)` : '';
        });
    }
    function up(e) {
        if (!drag || e.pointerId !== drag.id) return;
        const d = drag;
        drag = null;
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        document.removeEventListener('pointercancel', up);
        if (!d.moved) return;
        stopEdge(d);
        for (const r of d.rows) r.style.transform = '';
        d.row.classList.remove('is-dragging');
        list.classList.remove('is-sorting');
        // The click that ends a drag does not play the row.
        const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
        list.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => list.removeEventListener('click', swallow, true), 0);
        const from = Number(d.row.dataset.index);
        const to = Number(d.rows[d.to] ? d.rows[d.to].dataset.index : from);
        if (Number.isFinite(to) && to !== from) onReorder(from, to);
    }
    list.addEventListener('pointerdown', (e) => {
        const grip = e.target.closest && e.target.closest('.row__grip');
        if (e.pointerType === 'mouse' ? e.button !== 0 : !grip) return;
        const row = e.target.closest && e.target.closest('.row[draggable="true"]');
        if (!row) return;
        // A button of the row (♥, « Ensuite »…) keeps its own click.
        if (e.target.closest('button, a, input') && !grip) return;
        if (grip) e.preventDefault();
        drag = { row, id: e.pointerId, y0: e.clientY, y: e.clientY, moved: false, to: -1 };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
        document.addEventListener('pointercancel', up);
    });
    list.addEventListener('keydown', (e) => {
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        const row = e.target.closest && e.target.closest('.row[draggable="true"]');
        if (!row) return;
        const rows = rowsOf();
        const pos = rows.indexOf(row);
        const nextPos = pos + (e.key === 'ArrowUp' ? -1 : 1);
        if (pos < 0 || nextPos < 0 || nextPos >= rows.length) return;
        e.preventDefault();
        const from = Number(row.dataset.index);
        const to = Number(rows[nextPos].dataset.index);
        if (Number.isFinite(from) && Number.isFinite(to) && from !== to) onReorder(from, to);
    });
}

// "…" on a phone: the action sheet of the track (mobile.js). A row of the
// queue's own list also offers to leave the queue.
function moreBtn(track, removeFromPlaylist = null) {
    return h('button', {
        class: 'row__more', 'aria-label': t('views.moreActions'), title: t('views.moreActions'),
        onclick: (e) => {
            e.stopPropagation();
            const row = e.currentTarget.closest('.row');
            const remove = row.querySelector('[data-unqueue]');
            const list = row.parentElement;
            // A mouse: the menu opens under the « ⋯ » (a touch: the sheet from the bottom).
            const r = pointerFine() && e.currentTarget.getBoundingClientRect ? e.currentTarget.getBoundingClientRect() : null;
            trackSheet(track, { addToPlaylist: choosePlaylistFn, removeFromQueue: remove ? () => remove.click() : null, removeFromPlaylist, select: !r && list && list.kaonaSelect ? () => list.kaonaSelect(row) : null, at: r ? { x: r.right - 260, y: r.bottom + 4 } : null });
        },
    }, icon('dots', { size: 20 }));
}

function miniBtn(label, title, onclick, attrs = null) {
    return h('button', { class: 'btn btn--mini', title, ...attrs, onclick: (e) => { e.stopPropagation(); onclick(e); } }, label);
}

// The two queue actions of a row: play right after the current track, or
// append to the queue. Neither touches the current context.
function queueActions(track, player, toast, extra = null, library = null) {
    if (!player) return h('span');
    const arm = () => { if (library && typeof library.armNamed === 'function' && String(track.id || '').startsWith('named:')) library.armNamed(track.id); };
    return h('span', { class: 'row__acts' },
        // One « + Queue » (Lucas, 18 Nov.: « Ensuite » and « File d'attente » merged, « Remplacer » too wide: it
        // stays in the row's menu, mobile.js trackSheet).
        miniBtn(t('views.row.queue'), t('views.row.queueTitle'), () => { arm(); player.addToQueue([track.id]); queueGesture(); if (toast) toast(t('views.addedToQueue')); }),
        choosePlaylistFn && !strictTrack(track) ? miniBtn('+ Playlist', t('views.row.playlistTitle'), () => choosePlaylistFn([track.id])) : null,
        extra);
}

// Under the artist, one line: where the song plays from, its mark and its
// name (« Jellyfin », « SoundCloud ↗ » with its link, as SoundCloud asks),
// or what stands for it (a copy on the server), or why it waits.
const SOURCE_KINDS = { jellyfin: 'Jellyfin', emby: 'Emby', plex: 'Plex', subsonic: 'Subsonic', uppwind: 'Uppwind', soundcloud: 'SoundCloud', spotify: 'Spotify' };
function sourceMark(kind) {
    if (kind === 'jellyfin') return jellyfinMark('row__src-mark');
    if (kind === 'soundcloud') return soundcloudMark('row__src-mark');
    if (kind === 'spotify') return spotifyName('row__src-mark');
    if (kind === 'local') return icon('folder', { size: 13, cls: 'row__src-mark' });
    return icon('globe', { size: 13, cls: 'row__src-mark' });
}
// The source's kind of a song: 'local', 'youtube', a service, or its server's kind.
// Strict Spotify (spotify-admin.js): its songs are shown apart and never merged with another source's.
const strictSearchOf = (library) => !!(library && library.spotifyStrictOn && library.spotifyStrictOn());
const sourceKind = (x, library) => (x.source === 'local' ? 'local' : x.source === 'youtube' ? 'youtube' : x.service || ((library.serverById && x.serverId && library.serverById(x.serverId)) || {}).kind || 'server');

// A song a search found on several sources (search-merge.js): its own line, then a mark for each other
// source it is on.
function sourceLine(track, library) {
    const own = sourceLine0(track, library);
    if (!Array.isArray(track.alsoOn) || !track.alsoOn.length) return own;
    return h('span', { class: 'row__srcs' }, own, alsoMarks(track.alsoOn));
}
function alsoMarks(kinds) {
    return h('span', { class: 'row__also', title: t('views.search.alsoOn', { list: kinds.map((k) => SOURCE_KINDS[k] || k).join(', ') }) },
        ...kinds.map((k) => h('span', { class: 'row__also-mark', 'data-kind': k }, k === 'youtube' ? '▶' : k === 'local' ? '♪' : sourceMark(k))));
}

function sourceLine0(track, library) {
    const kindOf = (x) => (x.source === 'local' ? 'local' : x.source === 'youtube' ? 'youtube' : x.service || ((library.serverById && x.serverId && library.serverById(x.serverId)) || {}).kind || 'server');
    const line = (kind, label, extraCls = '', title = null) => h('span', { class: 'row__src' + (extraCls ? ' ' + extraCls : ''), title }, kind === 'youtube' ? null : sourceMark(kind), label);
    const alt = !track.unavailable && typeof library.activeAlternative === 'function' ? library.activeAlternative(track) : null;
    if (alt) return line(kindOf(alt), alt.source === 'youtube' ? 'YouTube' : library.sourceLabel(alt), alt.source === 'youtube' ? 'row__src--yt' : '', t('views.src.playedFrom', { source: library.sourceLabel(alt), title: alt.title }));
    if (track.access === 'preview') return line('soundcloud', t('views.src.preview'), 'row__src--off');
    if (track.access === 'blocked') return line(kindOf(track), t('views.src.unavailable'), 'row__src--off');
    if (track.access === 'elsewhere') {
        if (track.service === 'spotify') return line('spotify', t('views.src.spotifyElsewhere'), 'row__src--off');
        // A song of a source of the account (a Jellyfin) not connected on
        // this device: its name, and where to connect it.
        const src = (library.accountSources || []).find((s) => String(track.id).startsWith(s.id + ':'));
        if (src) return line(src.kind || 'server', t('views.src.unconnected', { name: SOURCE_KINDS[src.kind] || src.name || t('views.src.server') }), 'row__src--off', t('views.src.unconnectedTitle'));
        return line(kindOf(track), t('views.src.notHere'), 'row__src--off');
    }
    if (track.service === 'soundcloud') return soundcloudCredit(track, null, { compact: true });
    const kind = kindOf(track);
    if (kind === 'local') return line('local', t('views.src.file'));
    return line(kind, (library.sourceLabel && library.sourceLabel(track)) || SOURCE_KINDS[kind] || t('views.src.server'));
}

// After a song's title, one small pill (Lucas, 18 Nov.: « au lieu d'afficher le nom de la plateforme […] dans la
// même pilule que FLAC ou MP3 »): the mark of where it plays from, then « Hi-Res » / « FLAC » when the file says
// so; its name for the pointer. Nothing for a song that waits elsewhere (« Pas sur cet appareil » is gone).
function sourcePill(track, library) {
    if (track.unavailable || track.access === 'blocked' || track.access === 'elsewhere') return null;
    const alt = typeof library.activeAlternative === 'function' ? library.activeAlternative(track) : null;
    const from = alt || track;
    const kind = sourceKind(from, library);
    const name = from.source === 'youtube' ? 'YouTube' : kind === 'local' ? t('views.src.file') : (library.sourceLabel && library.sourceLabel(from)) || SOURCE_KINDS[kind] || t('views.src.server');
    const tag = alt ? null : listTag(track);
    // The source's logo alone (Lucas, 20 Nov.: « Jellyfin FLAC » → the Jellyfin logo): the quality stays in the
    // pointer's text and in the playing bar; a SoundCloud preview still says so.
    const text = track.access === 'preview' ? t('views.src.preview') : '';
    const mark = kind === 'youtube' ? h('span', { class: 'row__pill-yt', 'aria-hidden': 'true' }, '▶') : sourceMark(kind);
    const title = [name, tag && tag.title, alt ? t('views.src.playedFrom', { source: name, title: alt.title }) : null].filter(Boolean).join(' · ');
    const cls = 'row__pill' + (text ? '' : ' row__pill--mark row__pill--logo');
    const also = Array.isArray(track.alsoOn) && track.alsoOn.length ? alsoMarks(track.alsoOn) : null;
    // SoundCloud asks for a link to the song on SoundCloud: the pill is that link.
    if (kind === 'soundcloud' && track.permalinkUrl) {
        return h('span', { class: 'row__pills' }, h('a', { class: cls, href: track.permalinkUrl, title: title + ' ↗', target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.preventDefault(); e.stopPropagation(); openExternal(null, track.permalinkUrl); }, ondblclick: (e) => e.stopPropagation() }, mark, text ? h('span', null, text) : null), also);
    }
    return h('span', { class: 'row__pills' }, h('span', { class: cls, title }, mark, text ? h('span', null, text) : null), also);
}

// When a song came into a list (Spotify's « Date d'ajout »): « il y a 3 jours », then the date.
// (Lucas, 20 Nov.: « à l'instant », « il y a 5 min », « il y a 3 h », « il y a 2 j », then the date.)
export function addedLabel(ms, now = Date.now()) {
    if (!ms) return '—';
    const mins = Math.floor((now - ms) / 60000);
    if (mins < 1) return t('views.rows.addedNow');
    if (mins < 60) return t('views.rows.addedMin', { n: mins });
    if (mins < 1440) return t('views.rows.addedHours', { n: Math.floor(mins / 60) });
    const days = Math.floor(mins / 1440);
    if (days < 30) return t('views.rows.addedDays', { n: days });
    return new Date(ms).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
}

// « Hi-Res » or « FLAC » after a song's title: what the catalog says of the
// file (Jellyfin, Subsonic, the scanner), before it plays.
function qualityTag(track) {
    const tag = listTag(track);
    return tag ? h('span', { class: 'row__hr' + (tag.hires ? ' row__hr--hi' : ''), title: tag.title || null }, tag.text) : null;
}

// A phone (Lucas, 7 nov.: a playlist was slow to open): 40 rows at once (a
// few screens), then 60 at a time; Safari has no requestIdleCallback, a
// batch of 250 was a long task right under the finger.
const TOUCH_LIST = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const FIRST_ROWS = TOUCH_LIST ? 40 : 120;
// The covers of the first screen are asked with the page, whatever else it has to do.
const COVERS_AT_ONCE = 24;
const ROWS_STEP = TOUCH_LIST ? 60 : 250;
// A phone, past this many rows: the next ones only as the list's end comes near (a long « Titres likés » drawn
// whole is tens of thousands of elements and thousands of pictures, and iOS stops the app). Never more on the page
// than he scrolled to.
const PHONE_ROWS_AHEAD = 400;
const NEAR_PX = 2500;

// Appends rows `from`…`total` to `list` in batches, while the list is on the
// page; a list left (another page, a fresh render) stops being filled.
function fillLater(list, total, from, make, alive = () => true) {
    let n = from;
    let seen = false;
    const nearEnd = () => { const r = list.getBoundingClientRect(); return r.height > 0 && r.bottom - (window.innerHeight || 800) < NEAR_PX; };
    // Not whole yet: app.js does not keep this screen for a back (keepShown).
    if (n < total) list.dataset.partial = '1';
    const idle = typeof requestIdleCallback === 'function' ? (f) => requestIdleCallback(f, { timeout: 120 }) : (f) => setTimeout(f, 16);
    const step = () => {
        if (!alive()) return;
        if (list.isConnected) seen = true;
        else if (seen) return;
        else { idle(step); return; }
        // Never more than a few milliseconds at a time: a scroll stays smooth while it fills.
        // A phone, far enough: wait until he scrolls near the list's end (any scroll of the page, captured).
        if (TOUCH_LIST && n >= PHONE_ROWS_AHEAD && !nearEnd()) {
            const go = () => { if (!alive() || !list.isConnected || nearEnd()) { document.removeEventListener('scroll', go, true); if (alive()) idle(step); } };
            document.addEventListener('scroll', go, { capture: true, passive: true });
            return;
        }
        const end = Math.min(total, n + ROWS_STEP);
        const t0 = performance.now();
        const start = n;
        const frag = document.createDocumentFragment();
        for (; n < end && (n === start || performance.now() - t0 < 8); n++) frag.append(make(n));
        list.append(frag);
        if (n < total) idle(step); else delete list.dataset.partial;
    };
    idle(step);
}

// A mouse (not a touch screen): rows select on a click and play on a double click.
const pointerFine = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;

// An album known by its name only (a search's web album, a row's album not in the library): its page in the
// library when it is there, else Deezer's release (#/release/dz:…), else its artist's page.
async function openAlbumByName(a, library, { go = null, platform = null } = {}) {
    const shell = playlistShell() || {};
    const goTo = go || shell.go || ((r) => { location.hash = '#' + r; });
    const plat = platform || shell.platform || null;
    if (a.id) { goTo('/album/' + encodeURIComponent(a.id)); return; }
    const mine = a.artist && library && typeof library.albums === 'function' ? library.albums().find((x) => normSearch(x.title) === normSearch(a.title) && normSearch(firstArtist(x.artist || '')) === normSearch(firstArtist(a.artist))) : null;
    if (mine) { goTo('/album/' + encodeURIComponent(mine.id)); return; }
    try {
        const doFetch = (plat && plat.fetchImpl) || ((...x) => fetch(...x));
        const res = await doFetch('https://api.deezer.com/search/album?limit=5&q=' + encodeURIComponent(`artist:"${firstArtist(a.artist || '')}" album:"${a.title}"`), { headers: { Accept: 'application/json' } });
        const body = res.ok ? await res.json() : null;
        const hit = ((body && body.data) || []).find((x) => normSearch(x.title) === normSearch(a.title)) || ((body && body.data) || [])[0];
        if (hit && hit.id) { goTo('/release/' + encodeURIComponent('dz:' + hit.id)); return; }
    } catch { /* its artist's page */ }
    if (a.artist) goTo(artistNameRoute(a.artist, library));
}

// The songs selected in a list ({ key, rows }), until the page changes.
let rowsKept = null;

// `timeOf(t, i)`: another text in the time column (Historique: when it was played); `head`: the columns' titles.
export function trackRows({ tracks, ctx, library, player, toast, showAlbum = true, numbered = false, extra = null, onReorder = null, covers = false, onPlay = null, removeAt = null, timeOf = null, noteOf = null, head = true, onDelete = null, addedOf = null, subHead = '' }) {
    const off = (t) => t.unavailable || t.access === 'blocked';
    // The playlists that hold each song, a round pastille at the album column's right end (row-playlists.js, 29 Nov. evening,
    // Lucas), except the playlist being looked at (every row would show it).
    const hereId = ctx && typeof ctx.key === 'string' && ctx.key.startsWith('playlist:') ? ctx.key.slice('playlist:'.length) : '';
    // Sorted by a click on a column's title: up, down, then back to the
    // list's own order (and its playing order follows what is shown).
    let view = tracks;
    let sortBy = { key: '', dir: 0 };
    let job = 0;
    const play = (i) => {
        const t = view[i];
        if (!player || !t || off(t)) return;
        const playable = view.filter((x) => !off(x));
        if (library && typeof library.armNamed === 'function') {
            for (const x of playable) if (String(x.id || '').startsWith('named:')) library.armNamed(x.id);
        }
        if (typeof onPlay === 'function') { onPlay(t, i, view); return; }
        const ids = playable.map((x) => x.id);
        player.playTracks(ids, ids.indexOf(t.id), ctx.key, ctx.title);
    };
    const SORT_KEYS = {
        title: (t) => t.title || '',
        sub: (t) => (showAlbum ? t.album : t.artist) || '',
        time: (t) => t.durationMs || 0,
        // Undated songs (added before the date was kept) after the dated ones, whatever the direction.
        added: (t) => (addedOf ? addedOf(t) || 0 : 0),
    };
    function sortClick(key) {
        // « Date d'ajout »: the newest first, then the oldest, then the list's own order (row-cols.js, Lucas, 21 Nov.).
        sortBy = nextSort(sortBy, key);
        const get = SORT_KEYS[sortBy.key];
        view = get ? [...tracks].sort((a, b) => {
            const x = get(a); const y = get(b);
            if (sortBy.key === 'added' && (!x || !y)) return (x ? 0 : 1) - (y ? 0 : 1);
            return sortBy.dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'fr', { sensitivity: 'base', numeric: true }));
        }) : tracks;
        build();
    }
    const headCell = (key, label, cls = null) => h('button', {
        type: 'button', class: 'row__sort' + (cls ? ' ' + cls : '') + (sortBy.key === key ? ' is-on' : ''),
        title: sortBy.key === key ? (sortBy.dir === 1 ? t('views.rows.sortedAsc') : t('views.rows.sortedDesc')) : t('views.rows.sortBy', { label: label.toLowerCase() }),
        onclick: (e) => { e.stopPropagation(); sortClick(key); },
    }, label, sortBy.key === key ? h('span', { class: 'row__sort-dir', 'aria-hidden': 'true' }, sortBy.dir === 1 ? ' ▲' : ' ▼') : null);
    // A column's edge is dragged to change its width (row-cols.js; a computer only: the handles are hidden on a
    // phone, whose rows have other columns): between the title and the album, and before the date.
    const makeHead = () => {
        const title = headCell('title', t('views.rows.title'));
        const sub = headCell('sub', subHead || (showAlbum ? 'Album' : t('views.rows.artist')));
        const added = addedOf ? headCell('added', t('views.rows.added'), 'row__added') : null;
        const cells = () => ({ title, sub, added });
        title.append(colHandle({ list, edge: 'title', cells, label: t('views.rows.resize') }));
        if (added) added.append(colHandle({ list, edge: 'added', cells, label: t('views.rows.resize') }));
        return h('div', { class: 'row row--head' }, h('span', null, '#'), title, sub, h('span'), added, headCell('time', t('views.rows.time'), 'row__time'), h('span'));
    };
    const playingId = player && player.state ? player.state().track : '';
    // `t` is the track inside a row: its labels are read here.
    const label = { like: t('views.rows.like'), gone: t('views.rows.gone'), here: t('views.rows.onDevice') };
    // A song known by name with no cover (Last.fm's popular songs, a ghost): its album's cover
    // looked up by name when the row comes near (artist-photos.js, Deezer then iTunes; Lucas, 20 Nov.: OutKast's
    // popular songs had none). Found once, it is kept: the row drawn again (a sort) and the bar show it.
    const rowArt = (t) => {
        const want = !t.cover && t.title && t.artist && (String(t.id || '').startsWith('named:') || t.source === 'ghost');
        if (!want) return art(thumb(t.cover || '', 96), { cls: 'row__art', alt: '', ahead: true });
        const q = { artist: t.artist, title: t.title, album: !subHead && t.album ? t.album : '' };
        const known = knownCover(q);
        if (known) {
            t.cover = known;
            if (String(t.id || '').startsWith('named:') && typeof library.namedTrack === 'function') library.namedTrack({ title: t.title, artist: t.artist, cover: known });
            return art(thumb(known, 96), { cls: 'row__art', alt: '', ahead: true });
        }
        return fillCover(art('', { cls: 'row__art', alt: '' }), q);
    };
    const makeRow0 = (t, i) => {
        const isLiked = library.isLiked(t.id);
        const likeBtn = h('button', {
            class: 'row__like' + (isLiked ? ' is-on' : ''),
            'aria-label': tx('views.rows.like'),
            'aria-pressed': String(isLiked),
            title: tx('views.rows.like'),
            onclick: (e) => {
                e.stopPropagation();
                const liked = library.toggleLike(t.id);
                likeBtn.classList.toggle('is-on', liked);
                likeBtn.setAttribute('aria-pressed', String(liked));
                likeGesture(likeBtn, liked);
                if (player && typeof player.paintBar === 'function') player.paintBar();
            },
        // A drawn heart, round and light (Lucas, 21 nov.: the « ♥ » character was « un peu sharp »): outlined,
        // filled in the accent when liked (theme.css .row__like).
        }, icon('liked', { size: 18 }));
        return h('div', {
            class: 'row' + (off(t) ? ' row--off' : '') + (playingId && t.id === playingId ? ' is-playing' : ''), dataset: { trackId: t.id, index: String(i) }, role: 'button', tabindex: '0',
            draggable: onReorder && !sortBy.key ? 'true' : null,
            title: t.unavailable ? label.gone : null,
            // Lucas (4 nov.): with a mouse, a click selects the row and
            // a double click plays it; a tap still plays on a touch screen.
            // Ctrl (⌘) adds a row to the ones selected, Shift takes the rows between (18 Nov.: then Suppr).
            onclick: (e) => {
                if (!pointerFine()) { play(i); return; }
                const row = e.currentTarget;
                const list = row.parentElement;
                const rows = list ? [...list.querySelectorAll('.row[data-index]')] : [row];
                if (e.shiftKey && anchor && anchor.isConnected && list && list.contains(anchor)) {
                    const [a, b] = [rows.indexOf(anchor), rows.indexOf(row)].sort((x, y) => x - y);
                    rows.forEach((r, k) => r.classList.toggle('is-selected', k >= a && k <= b));
                    return;
                }
                if (e.ctrlKey || e.metaKey) { row.classList.toggle('is-selected'); anchor = row; return; }
                for (const r of rows) if (r !== row) r.classList.remove('is-selected');
                row.classList.add('is-selected');
                anchor = row;
            },
            ondblclick: (e) => {
                if (!pointerFine() || (e.target.closest && e.target.closest('button, a, input, select'))) return;
                play(i);
            },
            // A right click (mouse): the track's menu, the phone's « … » (radio, playlist, album, artist…).
            // In a playlist of his, « Retirer de cette playlist » too (Lucas, 6 nov.).
            oncontextmenu: (e) => {
                if (!window.matchMedia('(hover: hover)').matches) return;
                // Several rows selected and this one among them (Lucas, 30 Nov.): the menu of all of them. A right
                // click elsewhere selects only its row.
                const row = e.currentTarget;
                const rowList = row.parentElement;
                const picked = rowList && row.classList.contains('is-selected')
                    ? [...rowList.querySelectorAll('.row.is-selected[data-index]')].map((r) => view[Number(r.dataset.index)]).filter(Boolean) : [];
                if (picked.length > 1) {
                    e.preventDefault();
                    const at = picked.map((x) => tracks.indexOf(x)).filter((k) => k >= 0).sort((x, y) => y - x);
                    tracksSheet(picked, {
                        addToPlaylist: choosePlaylistFn,
                        removeFromPlaylist: removeAt ? () => { (async () => { for (const k of at) await removeAt(tracks[k], k); })().catch(() => {}); } : null,
                        at: { x: e.clientX, y: e.clientY },
                    });
                    return;
                }
                if (rowList && pointerFine()) {
                    for (const r of rowList.querySelectorAll('.row.is-selected')) if (r !== row) r.classList.remove('is-selected');
                    row.classList.add('is-selected');
                    anchor = row;
                }
                if (t.unavailable && !removeAt) return;
                e.preventDefault();
                const remove = e.currentTarget.querySelector('[data-unqueue]');
                trackSheet(t, { addToPlaylist: t.unavailable ? null : choosePlaylistFn, removeFromQueue: remove ? () => remove.click() : null, removeFromPlaylist: removeAt ? () => removeAt(t, tracks.indexOf(t)) : null, at: { x: e.clientX, y: e.clientY } });
            },
            // Buttons inside the row handle their own keys.
            onkeydown: (e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(i); } },
        },
            h('span', { class: 'row__n' }, onReorder && !sortBy.key ? h('span', { class: 'row__grip', 'aria-hidden': 'true' }, '⋮⋮') : null, numbered && !sortBy.key ? (t.trackNo || i + 1) : i + 1),
            (() => {
                // The artist's name opens its page (Lucas, 6 nov.), as the bar's does.
                const aRoute = t.artist ? artistRoute(t, library) : null;
                const artistEl = aRoute ? h('a', { class: 'row__link', href: '#' + aRoute, onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() }, t.artist) : t.artist;
                const txt = [h('span', { class: 'row__name' }, h('span', { class: 'row__name-t', dir: 'auto' }, t.title), sourcePill(t, library)), h('small', null, library.isOffline && library.isOffline(t.id) ? h('span', { class: 'row__off', title: label.here }, '⤓ ') : null, artistEl)];
                // A playlist mixes albums: each song shows its cover.
                return covers
                    ? h('span', { class: 'row__title row__title--art' }, rowArt(t), h('span', { class: 'row__tt' }, ...txt))
                    : h('span', { class: 'row__title' }, ...txt);
            })(),
            attachPastille((() => {
                const name = (showAlbum ? t.album : t.artist) || '';
                // The album's name opens its page (a single, an EP…).
                const route = !name ? '' : showAlbum
                    ? (library.canOpenAlbum ? (library.canOpenAlbum(t) ? '/album/' + encodeURIComponent(t.albumKey) : '') : (t.albumKey && library.albumById && library.albumById(t.albumKey) ? '/album/' + encodeURIComponent(t.albumKey) : ''))
                    : (artistRoute(t, library) || '');
                // An album not in the library (a Spotify song, a ghost, Lucas, 20 Nov.): its page on the web
                // (Deezer's release, looked up on the click), else its artist's. Not when the column says
                // something else (`subHead`: the artist's page puts the streams there).
                if (!route && name && showAlbum && !subHead) {
                    return h('span', { class: 'row__sub' }, h('a', {
                        class: 'row__link', href: '#',
                        onclick: (e) => { e.preventDefault(); e.stopPropagation(); openAlbumByName({ title: name, artist: t.albumArtist || t.artist || '' }, library); },
                        ondblclick: (e) => e.stopPropagation(),
                    }, name));
                }
                if (!route) return h('span', { class: 'row__sub' + (name ? '' : ' is-none') }, name || '—');
                // The hash router (app.js go) follows the link itself.
                return h('span', { class: 'row__sub' }, h('a', {
                    class: 'row__link', href: '#' + route,
                    onclick: (e) => e.stopPropagation(),
                    ondblclick: (e) => e.stopPropagation(),
                }, name));
            })(), library, t.id, hereId),
            off(t) ? h('span', { class: 'row__acts row__acts--show' }, extra ? extra(t, i) : null) : queueActions(t, player, toast, extra ? extra(t, i) : null, library),
            addedOf ? h('span', { class: 'row__added' }, addedLabel(addedOf(t))) : null,
            noteOf ? h('span', { class: 'row__note' }, noteOf(t)) : null,
            h('span', { class: 'row__time' }, timeOf ? timeOf(t, i) : t.durationMs ? fmtTime(t.durationMs / 1000) : ''),
            likeBtn,
            moreBtn(t, removeAt ? () => removeAt(t, tracks.indexOf(t)) : null));
    };
    // Its cover asked two screens ahead (dom.js loadAhead).
    // Several songs selected stay so when the page is drawn again by itself (rowsKept).
    const makeRow = (t, i) => {
        const row = covers ? loadAhead(makeRow0(t, i), { now: i < COVERS_AT_ONCE }) : makeRow0(t, i);
        if (rowsKept && rowsKept.key === (ctx && ctx.key) && rowsKept.rows.has(i + ':' + t.id)) row.classList.add('is-selected');
        pickingRow(list, row);
        return row;
    };
    let anchor = null;
    // A long list (a playlist of thousands): the first rows at once, the rest
    // a batch at a time between frames, so the page shows and scrolls at once.
    const eager = onReorder || tracks.length <= FIRST_ROWS + ROWS_STEP;
    const list = h('div', { class: 'list' + (addedOf ? ' list--added' : '') });
    // The widths he gave the columns, kept on this device: only where the titles show, with their handles to
    // change them back (theme.css sets the default again where a page hides the titles).
    if (head) applyCols(list);
    function build() {
        const mine = ++job;
        list.replaceChildren(...(head ? [makeHead()] : []), ...view.slice(0, eager ? view.length : FIRST_ROWS).map(makeRow));
        if (!eager) fillLater(list, view.length, FIRST_ROWS, (i) => makeRow(view[i], i), () => mine === job);
        // One width for the buttons' column, the header's included (theme.css, --acts-w).
        // (Measured once the list is on the page: a timer, a hidden window has no frames.)
        const measure = (tries) => {
            const w = Math.max(0, ...[...list.querySelectorAll('.row[data-index] > .row__acts')].slice(0, 30).map((a) => a.scrollWidth));
            if (w) list.style.setProperty('--acts-w', w + 'px');
            else if (tries > 0 && mine === job) setTimeout(() => measure(tries - 1), 50);
        };
        setTimeout(() => measure(20), 0);
    }
    build();
    const keepRows = () => setTimeout(() => {
        const on = [...list.querySelectorAll('.row.is-selected[data-index]')].map((r) => r.dataset.index).filter((i) => view[Number(i)]);
        if (!rowsKept) window.addEventListener('hashchange', () => { rowsKept = null; }, { once: true });
        rowsKept = list.isConnected && on.length > 1 ? { key: ctx && ctx.key, rows: new Set(on.map((i) => i + ':' + view[Number(i)].id)) } : null;
    }, 0);
    list.addEventListener('click', keepRows);
    list.addEventListener('keyup', keepRows);
    // The songs at these places of the list taken out, from the last (the positions stay right).
    const removeRows = (rows) => {
        const at = rows.map((i) => (view === tracks ? i : tracks.indexOf(view[i]))).filter((k) => k >= 0).sort((a, b) => b - a);
        (async () => { for (const k of at) await removeAt(tracks[k], k); })().catch(() => {});
    };
    // A phone: « Sélectionner » in a song's « … » (row-picking.js).
    const picks = {
        key: (ctx && ctx.key) || '', tracks: () => view,
        menu: (rows, done) => tracksSheet(rows.map((i) => view[i]), { after: done, addToPlaylist: choosePlaylistFn, removeFromPlaylist: removeAt ? () => removeRows(rows) : null }),
        add: (rows, done) => { const ids = rows.map((i) => view[i]).filter((x) => !x.unavailable).map((x) => x.id); if (ids.length && choosePlaylistFn) choosePlaylistFn(ids, { onAdded: done }); },
        remove: removeAt ? removeRows : null,
    };
    list.kaonaSelect = (row) => startPicking(list, picks, Number(row.dataset.index));
    pickingDrawn(list, picks);
    // Suppr (or ⌫) takes the rows selected out (Lucas, 18 Nov.: in Historique and in a playlist): `onDelete`
    // given the tracks, else `removeAt` one by one from the last (the positions stay right).
    if (onDelete || removeAt) {
        list.addEventListener('keydown', (e) => {
            if (e.key !== 'Delete' && e.key !== 'Backspace') return;
            if (e.target.closest && e.target.closest('input, textarea, [contenteditable="true"]')) return;
            const picked = [...list.querySelectorAll('.row.is-selected[data-index]')].map((r) => view[Number(r.dataset.index)]).filter(Boolean);
            if (!picked.length) return;
            e.preventDefault();
            rowsKept = null;
            if (onDelete) { onDelete(picked); return; }
            const at = picked.map((x) => tracks.indexOf(x)).filter((k) => k >= 0).sort((a, b) => b - a);
            (async () => { for (const k of at) await removeAt(tracks[k], k); })().catch(() => {});
        });
    }
    // Held a moment, then dragged: the songs passed over are selected (multi-select.js).
    holdToSelect(list, { item: '.row[data-index]', pick: (rows, first) => {
        for (const r of list.querySelectorAll('.row.is-selected')) if (!rows.includes(r)) r.classList.remove('is-selected');
        for (const r of rows) r.classList.add('is-selected');
        anchor = first;
        first.focus({ preventScroll: true });
        keepRows();
    } });
    // Sorted by a column, the list is not moved by hand (its order is the column's).
    if (onReorder) makeSortable(list, (from, to) => { if (!sortBy.key) onReorder(from, to); });
    return list;
}

// A playlist of a source (Jellyfin, Subsonic, SoundCloud, Spotify): read and
// played here, edited in the source's own app. A Spotify one plays song by
// song from the user's other sources; « Trouver où écouter » looks for all
// of them at once and says what was found where.
const SERVICE_NAMES = { soundcloud: 'SoundCloud', spotify: 'Spotify' };

// When a song came into the library, for « Date d'ajout » when nothing better is known: its own date (Jellyfin's
// DateCreated), else its album's.
function addedInLibrary(library, x) {
    const own = library && typeof library.getTrackSync === 'function' && x && x.id ? library.getTrackSync(x.id) : null;
    if (own && own.addedAt && !own.service) return own.addedAt;
    const a = x && x.albumKey && library && typeof library.albumById === 'function' ? library.albumById(x.albumKey) : null;
    return (a && a.addedAt) || 0;
}

// The Kaona copy of a Spotify playlist (`sp_<id>`): when each song came into the Spotify one (its added_at, as
// the list was read last, kept on the device: no Spotify call), by song, else by title and artist.
async function spotifyAddedOf(library, id) {
    const sp = library.spotifyServer;
    if (!sp || typeof library.serverPlaylistsOf !== 'function' || typeof library.keptPlaylistTracks !== 'function') return null;
    const src = library.serverPlaylistsOf(sp.id).find((p) => p && p.subId === String(id).slice(3));
    if (!src) return null;
    const kept = await library.keptPlaylistTracks(src.id).catch(() => null);
    const list = (kept && kept.list) || [];
    const key = (x) => fold(cleanTitle(x.title || '')) + '|' + fold(firstArtist(x.artist || ''));
    const byId = new Map();
    const byName = new Map();
    for (const x of list) {
        if (!x || !x.addedAt) continue;
        byId.set(x.id, x.addedAt);
        if (!byName.has(key(x))) byName.set(key(x), x.addedAt);
    }
    if (!byId.size) return null;
    return (x) => byId.get(x.id) || byName.get(key(x)) || 0;
}

export async function viewServerPlaylist(id, { library, player, toast, platform, go, rerender, db, radio = null, spotify: spEngine = null }) {
    // The screens' context: the side bar's menu, and « Radio » made into a Kaona playlist (library-playlists-ui.js).
    const shellCtx = arguments[1];
    setPlaylistShell(shellCtx);
    const p = library.serverPlaylistById(id);
    if (!p) return page('Playlist', null, empty(t('views.playlist.notFound'), t('views.serverPlaylist.notFoundSub')));
    let tracks = [];
    // What was read last, at once (Lucas, 3 Nov.: seconds to open a playlist);
    // the server is read behind and the page drawn again when the list changed.
    let stale = false;
    const kept = typeof library.keptPlaylistTracks === 'function' ? await library.keptPlaylistTracks(id).catch(() => null) : null;
    if (kept && kept.list.length) { tracks = kept.list; stale = !kept.fresh; }
    else try { tracks = await library.serverPlaylistTracks(id); } catch (e) {
        // In the phone's journal: which server, at which address, and why.
        const sv = library.serverById(p.serverId);
        if (window.kaona && typeof window.kaona.log === 'function') window.kaona.log(`playlist : échec de « ${p.title} » (${(sv && sv.kind) || '?'} ${library.serverBase(p.serverId) || (sv && sv.url) || ''}) : ${e.message || e}`);
        return page(p.title, null, empty(t('views.serverPlaylist.loadFailed'), String(e.message || e)));
    }
    const ids = tracks.filter((t) => t.access !== 'blocked').map((t) => t.id);
    const ctx = { key: 'playlist:' + id, title: p.title };
    const total = tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
    const cover = p.cover || (tracks.find((t) => t.cover) || {}).cover || '';
    const svc = SERVICE_NAMES[p.service] || '';
    const spotify = p.service === 'spotify';
    // Strict Spotify: its playlist is neither looked for elsewhere, nor a radio's seed, nor copied into Kaona.
    const strict = spotify && !!library.spotifyStrictOn && library.spotifyStrictOn();
    const kind = svc ? (p.pinned ? `${p.title} · ${svc}` : `Playlist · ${svc}${p.owner ? ' · ' + p.owner : ''}`) : `Playlist · ${p.serverName || t('views.serverPlaylist.server')}`;
    const report = h('div', { class: 'homes' });
    // « Date d'ajout » whenever a song's is known (Lucas, 20 Nov.): Spotify's added_at, else when the song came
    // into the library (Jellyfin's DateCreated, the album's); no column when none is.
    const dated = (x) => x.addedAt || addedInLibrary(library, x);
    const addedOf = tracks.some(dated) ? dated : null;
    let list = tracks.length ? trackRows({ tracks, ctx, library, player, toast, covers: true, addedOf }) : null;
    // Songs of a Jellyfin folder: their own covers, looked for in the background.
    if (library.requestSongCovers) library.requestSongCovers(tracks.slice(0, 120));
    // Songs Lucas has in Jellyfin (a Spotify song, a SoundCloud preview…)
    // play from there: looked for ahead, the rows then say « → my-nas ».
    if (list && library.prefetchLocalCopies) {
        library.prefetchLocalCopies(ids).then((r) => {
            if (!r.found || !list || !list.isConnected) return;
            // Already scrolled down: not redrawn under the finger (the next visit shows them).
            const scroller = list.closest('.kaona__main');
            if (scroller && scroller.scrollTop > 200) return;
            const fresh = trackRows({ tracks, ctx, library, player, toast, covers: true, addedOf });
            list.replaceWith(fresh);
            list = fresh;
        }).catch(() => {});
    }

    // A second click stops it (a playlist of thousands takes a while).
    let searching = null;
    async function findHomes(btn) {
        if (searching) { searching.abort(); return; }
        searching = new AbortController();
        const label = btn.textContent;
        btn.title = t('views.findHomes.clickToStop');
        const yt = library.youtubeOn;
        try {
            const r = await library.findHomes(ids, { signal: searching.signal, onProgress: (n, of) => { btn.textContent = t('views.findHomes.progress', { n, of }); } });
            const parts = Object.entries(r.bySource).sort((x, y) => y[1] - x[1]).map(([src, n]) => t('views.findHomes.onSource', { n, source: src }));
            const seen = r.found.length + r.missing.length;
            report.replaceChildren(...[
                r.stopped ? h('span', { class: 'muted' }, t('views.findHomes.stopped', { n: seen })) : null,
                h('strong', null, t('views.findHomes.found', { n: r.found.length, of: seen })),
                parts.length ? h('span', null, t('views.findHomes.parts', { list: parts.join(', ') })) : null,
                r.missing.length ? h('span', { class: 'muted' }, yt
                    ? t('views.findHomes.missingYt', { n: r.missing.length })
                    : t('views.findHomes.missing', { n: r.missing.length })) : null,
            ].filter(Boolean));
            // The rows now show « → Jellyfin » and the like.
            if (list) { const fresh = trackRows({ tracks, ctx, library, player, toast, covers: true, addedOf }); list.replaceWith(fresh); list = fresh; }
        } catch (e) { toast(t('views.findHomes.failed', { msg: e.message || e })); }
        searching = null;
        btn.textContent = label;
        btn.title = '';
    }

    async function copy(btn) {
        btn.disabled = true;
        try {
            const r = await library.copyServerPlaylist(id);
            toast(t('views.serverPlaylist.copied', { title: r.playlist.title, n: r.added }));
            if (go) go('/playlist/' + encodeURIComponent(r.playlist.id));
        } catch (e) { btn.disabled = false; toast(e.message || String(e)); }
    }

    // Played by Spotify itself (spotify-engine.js): no need to look elsewhere first.
    const spotifyPlays = !!(spotify && spEngine && spEngine.ready);
    const findBtn = spotify && !strict && ids.length && !spotifyPlays ? h('button', { class: 'btn', title: t('views.findHomes.title'), onclick: () => findHomes(findBtn) }, '⌕ ' + t('views.findHomes.label')) : null;
    // On a phone, like an album: pin, download and « … » at the left, shuffle
    // and the round play button at the right; the rest goes into « … ».
    const more = () => openActionSheet({
        cover, title: p.title, sub: kind,
        items: [
            player && ids.length && { icon: '↳', label: t('views.playNext'), onclick: () => { player.playNext(ids); toast(t('views.playlist.playsNext')); } },
            player && ids.length && { icon: '≡', label: t('views.addToQueue'), onclick: () => { player.addToQueue(ids); queueGesture(); toast(t('views.addedToQueue')); } },
            !strict && ids.length && { iconHtml: svgOf('radio'), label: t('views.playlist.radio'), sub: t('views.playlist.radioSub'), onclick: () => radioPlaylist(id, shellCtx) },
            choosePlaylistFn && !strict && ids.length && { icon: '♫', label: t('views.addToPlaylist'), onclick: () => choosePlaylistFn(ids) },
            !strict && ids.length && { icon: '⧉', label: t('views.serverPlaylist.copy'), sub: t('views.serverPlaylist.copySub'), onclick: () => copy(h('button')) },
            findBtn && { icon: '⌕', label: t('views.findHomes.label'), sub: t('views.findHomes.sub'), onclick: () => findHomes(findBtn) },
            svc && p.permalinkUrl && { icon: '↗', label: t('views.serverPlaylist.openIn', { service: svc }), onclick: () => openExternal(platform, p.permalinkUrl) },
            // « Partager » (share-menu.js): to a friend or its link (Lucas, 21 nov.).
            canShare() && tracks.length && { iconHtml: svgOf('share'), label: t('kshare.button'), onclick: () => setTimeout(() => openShare(() => sharePlaylist(p.title, tracks, { cover })), 260) },
            spotify && !strict && go && { icon: '⊘', label: t('views.serverPlaylist.missing'), sub: t('views.serverPlaylist.missingSub'), onclick: () => go('/missing') },
            homeShortcutItem(platform, { kind: 'server-playlist', id, title: p.title, sub: 'Playlist', cover }),
        ],
    });
    if (findBtn) findBtn.classList.add('hero__wide');
    const pageEl = h('div', { class: 'page page--album page--playlist' },
        h('div', { class: 'hero' },
            art(cover, { cls: 'hero__art', alt: p.title }),
            h('div', null,
                h('div', { class: 'hero__kind' }, spotify ? spotifyFullLogo('sp-logo hero__splogo') : null, kind),
                h('h1', { class: 'hero__title' }, p.title),
                h('div', { class: 'hero__sub' }, t('common.trackCount', { n: tracks.length }) + (total ? ' · ' + fmtDuration(total) : '')),
                h('div', { class: 'hero__actions' },
                    h('button', { class: 'btn btn--primary hero__play', 'aria-label': t('views.play'), title: t('views.play'), disabled: !player || !ids.length, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title) }, icon('play', { size: 15 }), t('views.play')),
                    h('button', { class: 'btn hero__mix', 'aria-label': t('views.shufflePlay'), title: t('views.shufflePlay'), disabled: !player || !ids.length, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title, { shuffle: true, random: true }) }, lineIcon('shuffle', 21), h('span', { class: 'hero__label' }, t('common.shuffle'))),
                    offlineButton({ library, toast, rerender, ids: offlineIds(library, ids), label: p.title, keep: id, db }),
                    findBtn,
                    spotify && !ids.length && spotifyPlays && p.locked ? h('button', { class: 'btn btn--spotify', title: t('views.serverPlaylist.spotifyPlaysTitle'), onclick: async (e) => {
                        const b = e.currentTarget; b.disabled = true;
                        try { const d = await spEngine.playContext('spotify:playlist:' + p.subId); toast(t('views.serverPlaylist.spotifyPlaying', { title: p.title, device: d.name })); } catch (err) { toast(t('views.spotifyError', { msg: err.message || err }), 5000); }
                        b.disabled = false;
                    } }, spotifyMark(), t('views.serverPlaylist.playOnSpotify')) : null,
                    !strict && ids.length ? h('button', { class: 'btn hero__wide', title: t('views.plRadio.title'), onclick: () => radioPlaylist(id, shellCtx) }, t('views.playlist.radioBtn')) : null,
                    strict ? null : h('button', { class: 'btn hero__wide', disabled: !ids.length || !choosePlaylistFn, title: t('views.serverPlaylist.addTitle'), onclick: () => choosePlaylistFn(ids) }, '+ Playlist'),
                    !strict && ids.length ? h('button', { class: 'btn hero__wide', title: t('views.serverPlaylist.copyTitle'), onclick: (e) => copy(e.currentTarget) }, '⧉ ' + t('views.serverPlaylist.copy')) : null,
                    svc && !spotify && p.permalinkUrl ? h('button', { class: 'btn hero__wide', onclick: () => openExternal(platform, p.permalinkUrl) }, t('views.serverPlaylist.openIn', { service: svc }) + ' ↗') : null,
                    spotify ? spotifyButton(spotifyUrl('playlist', p.subId), platform, { how: 'listen', cls: 'btn hero__wide sp-credit__go' }) : null,
                    shareButton(() => sharePlaylist(p.title, tracks, { cover })),
                    h('button', { class: 'hero__icon hero__more', 'aria-label': t('views.moreActions'), title: t('views.moreActions'), onclick: more }, dotsIcon())),
                offlineNote(library, ids),
                report)),
        list || empty(p.locked ? t('views.serverPlaylist.locked') : t('views.playlist.empty'),
            p.locked ? (spotifyPlays ? t('views.serverPlaylist.lockedPlays') : t('views.serverPlaylist.lockedSub'))
                : svc ? t('views.serverPlaylist.fillsOn', { service: svc }) : t('views.serverPlaylist.fillsInApp')));
    tintFromCover(pageEl, cover);
    if (stale && rerender) {
        const sig = tracks.map((x) => x.id).join();
        library.serverPlaylistTracks(id).then((fresh) => { if (pageEl.isConnected && fresh.map((x) => x.id).join() !== sig) rerender(); }).catch(() => {});
    }
    return pageEl;
}

// A local playlist: its tracks, in order, playable, reorderable, editable.
export async function viewPlaylist(id, { library, player, go, toast, rerender, db, kaona = null, radio = null, platform = null }) {
    const shellCtx = arguments[1];
    setPlaylistShell(shellCtx);
    const collabMeta = db ? await getCollabPlaylistMeta(db, id) : null;
    const openLocalCollab = () => openCollabPlaylistModal({ playlistId: id, playlistTitle: p.title, tracks, db, library, kaona, toast, rerender });
    const p = library.playlistById(id);
    if (!p) return page('Playlist', null, empty(t('views.playlist.notFound'), t('views.playlist.notFoundSub')));
    const off = !!library.offlineNow;
    const tracks = (await library.playlistTracks(id)).filter((t) => !off || library.isPlayable(t));
    const playable = tracks.filter((t) => !t.unavailable && t.access !== 'blocked');
    const ids = playable.map((t) => t.id);
    const ctx = { key: 'playlist:' + id, title: p.title };
    // Its songs known by name (a channel's uploads, yt-channels.js) may look for where they play, as a row's click lets them.
    const armAll = () => { if (typeof library.armNamed === 'function') for (const x of ids) if (String(x).startsWith('named:')) library.armNamed(x); };
    const total = tracks.reduce((s, t) => s + (t.durationMs || 0), 0);
    const first = playable.find((t) => t.albumKey && library.albumById(t.albumKey));
    const cover = playlistArt(library, id) || (first ? library.albumById(first.albumKey).cover : (playable.find((t) => t.cover) || {}).cover || '');
    // Its picture (Lucas, 17 Nov.: one he chooses, a square kept on this device), title and description: « Modifier »
    // (Lucas, 20 Nov.), one light glass card (library-playlists-ui.js openPlaylistEditor).
    const autoCover = first ? library.albumById(first.albumKey).cover : (playable.find((t) => t.cover) || {}).cover || '';
    const edit = () => openPlaylistEditor({ id, library, toast, autoCover });
    const description = playlistDescription(id);
    const making = radioBeingMade(id);
    const remove = async () => { if (await askConfirm(tx('views.playlist.deleteConfirm', { title: p.title }), { ok: tx('common.delete'), danger: true, light: true })) { try { await library.removePlaylist(id); setPlaylistDescription(id, '').catch(() => {}); toast(tx('views.playlist.deleted')); go('/library?f=playlists'); } catch (e) { toast(e.message || String(e)); } } };
    // A file to keep or give: through the platform's save dialog, or the phone's share sheet.
    const shareExport = canShareFile(platform);
    const canExport = shareExport || (!!platform && typeof platform.saveTextFile === 'function' && !platform.mobile);
    const exportM3u = () => exportPlaylist({ title: p.title, tracks, library, platform, format: 'm3u8', toast });
    // Its duplicates (Lucas, 4 Dec.), in Kaona and, for a Spotify copy, at Spotify:
    // listed and taken out once he confirms (dedupe-view.js).
    const gapsRaw = !off && db && String(id).startsWith('sp_') ? await readGaps(db, id).catch(() => null) : null;
    const dupReport = off ? { duplicates: [], removeIndices: [], totalCount: 0 } : findDuplicates(tracks, { strict: true });
    const dupExtra = spotifyExtra(gapsRaw);
    const cleanDuplicates = () => openDedupe({ id, title: p.title, report: dupReport, extra: dupExtra, library, db, toast, rerender });
    // On a phone, like an album (see viewServerPlaylist).
    const more = async () => openActionSheet({
        cover, title: p.title, sub: 'Playlist',
        items: [
            player && ids.length && { icon: '↳', label: tx('views.playNext'), onclick: () => { player.playNext(ids); toast(tx('views.playlist.playsNext')); } },
            // « Préparer les sources » (source-prep.js): its songs without a source of his looked for in the background.
            off ? null : await prepItem(id),
            player && ids.length && { icon: '≡', label: tx('views.addToQueue'), onclick: () => { player.addToQueue(ids); queueGesture(); toast(tx('views.addedToQueue')); } },
            ids.length && { iconHtml: svgOf('radio'), label: tx('views.playlist.radio'), sub: tx('views.playlist.radioSub'), onclick: () => radioPlaylist(id, shellCtx) },
            // « Partager » to a friend or its link (share-menu.js) rather than the .m3u8 file on a phone (Lucas, 21 nov.);
            // a computer still exports the file.
            livingRadios() && livingRadios().menuItem(id),
            canShare() && tracks.length && { iconHtml: svgOf('share'), label: tx('kshare.button'), onclick: () => setTimeout(() => openShare(() => sharePlaylist(p.title, tracks, { cover })), 260) },
            canExport && tracks.length && !(shareExport && canShare()) && { icon: shareExport ? '⤴' : '⤓', label: tx(shareExport ? 'views.playlist.shareM3u' : 'views.playlist.exportM3u'), onclick: exportM3u },
            homeShortcutItem(platform, { kind: 'playlist', id, title: p.title, sub: 'Playlist', cover }),
            dupReport.totalCount + dupExtra > 0 && { iconHtml: svgOf('sparkle'), label: tx('views.playlist.cleanDuplicates', { n: dupReport.totalCount + dupExtra }), onclick: cleanDuplicates },
            { iconHtml: svgOf('together'), label: tx('views.social.collabBtn'), onclick: openLocalCollab },
            { iconHtml: svgOf('pencil'), label: tx('views.plEdit.button'), sub: tx('views.plEdit.sub'), onclick: edit },
            { icon: '✕', label: tx('views.playlist.delete'), danger: true, onclick: remove },
        ],
    });
    // « Date d'ajout » (Lucas, 20 Nov.: often « — »): for the copy of a Spotify playlist, when it came in at
    // Spotify; else when it came into this list (kept since 18 Nov.); else when it came into the library.
    const spAdded = String(id).startsWith('sp_') ? await spotifyAddedOf(library, id) : null;
    // (A Spotify song's own addedAt is its Spotify playlist's, not this list's.)
    const addedOf = (x) => (spAdded && spAdded(x)) || x.listAddedAt || (!x.service && x.addedAt) || addedInLibrary(library, x) || 0;
    // The Kaona copy of a Spotify playlist: the songs it misses, as the last pass of the mirror left them.
    const gaps = gapsRaw ? gapsNow(gapsRaw, await library.playlistItemIds(id).catch(() => [])) : null;
    const pageEl = h('div', { class: 'page page--album page--playlist' },
        h('div', { class: 'hero' },
            art(cover, { cls: 'hero__art', alt: p.title }),
            h('div', null,
                h('div', { class: 'hero__kind' }, 'Playlist', collabMeta && collabMeta.enabled ? h('span', { class: 'collab-badge' }, icon('together', { size: 14 }), ' ' + t('views.social.collabActive')) : null),
                h('h1', { class: 'hero__title' }, p.title),
                description ? h('p', { class: 'hero__desc pl-desc' }, description) : null,
                h('div', { class: 'hero__sub' }, t('common.trackCount', { n: tracks.length }) + (total ? ' · ' + fmtDuration(total) : '')),
                gaps ? h('button', { class: 'pl-gaps', type: 'button', 'aria-haspopup': 'dialog', onclick: (e) => openGaps(e, { gaps, playlistId: id, library, db, toast, rerender, fetchImpl: platform && platform.fetchImpl }) },
                    gaps.n === 1 ? t('views.mirror.missingOne') : t('views.mirror.missingMany', { n: gaps.n })) : null,
                off ? null : dedupePill({ id, title: p.title, tracks, gaps: gapsRaw, library, db, toast, rerender }),
                off ? null : prepPill(id),
                h('div', { class: 'hero__actions' },
                    h('button', { class: 'btn btn--primary hero__play', 'aria-label': t('views.play'), title: t('views.play'), disabled: !player || !ids.length, onclick: () => { armAll(); player.playTracks(ids, 0, ctx.key, ctx.title); } }, icon('play', { size: 15 }), t('views.play')),
                    h('button', { class: 'btn hero__mix', 'aria-label': t('views.shufflePlay'), title: t('views.shufflePlay'), disabled: !player || !ids.length, onclick: () => { armAll(); player.playTracks(ids, 0, ctx.key, ctx.title, { shuffle: true, random: true }); } }, lineIcon('shuffle', 21), h('span', { class: 'hero__label' }, t('common.shuffle'))),
                    offlineButton({ library, toast, rerender, ids: offlineIds(library, ids), label: p.title, keep: id, db }),
                    ids.length ? h('button', { class: 'btn hero__wide', title: t('views.plRadio.title'), onclick: () => radioPlaylist(id, shellCtx) }, t('views.playlist.radioBtn')) : null,
                    typeof openLocalCollab === 'function' ? h('button', { class: 'btn btn--ico hero__wide', onclick: openLocalCollab, title: t('views.social.collabBtn') }, icon('together', { size: 18 }), h('span', null, t('views.social.collabBtn'))) : null,
                    h('button', { class: 'btn btn--ico hero__wide', onclick: edit, title: tx('views.plEdit.sub') }, lineIcon('edit', 16), h('span', null, tx('views.plEdit.button'))),
                    shareButton(() => sharePlaylist(p.title, tracks, { cover })),
                    h('button', { class: 'hero__icon hero__more', 'aria-label': t('views.moreActions'), title: t('views.moreActions'), onclick: more }, dotsIcon())),
                offlineNote(library, ids))),
        tracks.length
            ? trackRows({
                tracks, ctx, library, player, toast, covers: true, addedOf,
                extra: off ? null : (track, i) => h('span', { class: 'row__collab-wrap' },
                    collabMeta && collabMeta.enabled ? h('span', { class: 'collab-badge' }, '@' + String((collabMeta.addedBy && collabMeta.addedBy[track.id]) || collabMeta.owner || 'moi').replace(/^@/, '')) : null,
                    miniBtn(t('common.remove'), t('views.playlist.removeTitle'), () => library.removeFromPlaylist(id, tracks.indexOf(track)))),
                removeAt: off ? null : (track, i) => library.removeFromPlaylist(id, i).then(() => toast(t('views.playlist.removed', { title: track.title }))).catch((e) => toast(e.message || String(e))),
                onReorder: off ? null : (from, to) => library.movePlaylistItem(id, from, to),
            })
            : off ? empty(t('views.playlist.nothingHere'), t('views.playlist.nothingHereSub'))
            : making ? empty(t('views.plRadio.placeholder'), t('views.plRadio.placeholderSub'))
            : empty(t('views.playlist.empty'), t('views.playlist.emptySub')));
    tintFromCover(pageEl, cover);
    return pageEl;
}

// « Sources : 142 / 297 · 38 remplacés » with « Arrêter » (source-prep.js, Lucas, 26 Nov.): a light glass pill under
// the title while its songs are looked for, its line kept up to date in place (no page drawn again), gone once done.
function prepPill(id) {
    const prep = sourcePrep();
    if (!prep) return null;
    const txt = h('span', { class: 'pl-prep__txt' });
    const stop = h('button', { type: 'button', class: 'pl-prep__stop', onclick: () => prep.stop(id).catch(() => {}) }, t('srcprep.stop'));
    const el = h('div', { class: 'pl-prep', role: 'status', 'aria-label': t('srcprep.label'), hidden: true }, txt, stop);
    const clock = (ms) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
    const paint = () => {
        const s = prep.statusOf(id);
        el.hidden = !s;
        if (!s) return;
        const parts = [t('srcprep.progress', { done: s.done, total: s.total }), t('srcprep.replaced', { n: s.replaced })];
        if (s.later) parts.push(t('srcprep.later', { n: s.later }));
        if (s.paused) parts.push(t('srcprep.paused', { why: t('srcprep.why.' + (s.why || 'error')), time: clock(s.paused) }));
        txt.textContent = parts.join(' · ');
        el.classList.toggle('is-paused', !!s.paused);
    };
    let off = null;
    off = prep.onChange((pid) => {
        if (!el.isConnected && el.dataset.shown) { off(); return; }
        if (!pid || pid === id) paint();
    });
    paint();
    requestAnimationFrame(() => { el.dataset.shown = '1'; });
    return el;
}

// The songs a Kaona copy of a Spotify playlist misses (Lucas, 20 Nov.: « 201 sur Spotify, 189 dans Kaona »):
// a light glass list under « X titres manquants », each with why, put back (« Réessayer ») or opened at Spotify.
// All from what the mirror's last pass kept on the device: no Spotify call to open it.
const GAP_WHY = ['removed', 'notAdded', 'local', 'episode', 'unavailable', 'missing'];
function openGaps(e, { gaps, playlistId, library, db, toast, rerender, fetchImpl = null }) {
    const r = pointerFine() && e && e.currentTarget && e.currentTarget.getBoundingClientRect ? e.currentTarget.getBoundingClientRect() : null;
    let left = gaps.items.slice();
    const rows = h('div', { class: 'pl-gaps__list' });
    const notes = h('div', { class: 'pl-gaps__notes' });
    // Their equivalents found elsewhere, kept one by one or all at once (gap-fill.js).
    const fill = createGapFill({ library, db, playlistId, fetchImpl, toast, onKept: (it) => { left = left.filter((x) => x !== it); paint(); if (rerender) rerender(); } });
    const retry = async (it, btn) => {
        btn.disabled = true;
        try {
            const ok = await restoreMissing({ library, db, playlistId, item: it });
            if (!ok) { toast(t('views.mirror.retryFailed', { title: it.title || t('views.mirror.untitled') })); btn.disabled = false; return; }
            toast(t('views.mirror.retried', { title: it.title }));
            left = left.filter((x) => x !== it);
            paint();
            if (rerender) rerender();
        } catch (err) { toast(err.message || String(err)); btn.disabled = false; }
    };
    const row = (it) => {
        const why = GAP_WHY.includes(it.why) ? it.why : 'notAdded';
        // A song of Spotify goes back by its id; a row known by name (a local file, an episode…) as its named song.
        const canRetry = why === 'removed' || why === 'notAdded' ? !!(it.id || it.title) : why !== 'missing' && !!it.title;
        const again = canRetry ? h('button', { class: 'pl-gaps__btn', type: 'button' }, t('views.mirror.retry')) : null;
        if (again) again.onclick = () => retry(it, again);
        return h('div', { class: 'pl-gaps__row' },
            art(it.cover ? thumb(it.cover, 96) : '', { cls: 'pl-gaps__art' }),
            h('div', { class: 'pl-gaps__txt' },
                h('div', { class: 'pl-gaps__title' }, (it.title || t('views.mirror.untitled')) + (it.artist ? ' - ' + it.artist : '')),
                h('div', { class: 'pl-gaps__why' }, t('views.mirror.why.' + why)),
                fill.slot(it)),
            h('div', { class: 'pl-gaps__acts' },
                again,
                it.url ? h('button', { class: 'pl-gaps__btn pl-gaps__btn--ico', type: 'button', title: t('views.mirror.open'), 'aria-label': t('views.mirror.open'), onclick: () => openExternal(null, it.url) }, '↗') : null));
    };
    function paint() {
        rows.replaceChildren(...left.map(row));
        notes.replaceChildren(...[
            gaps.duplicates ? h('div', null, t('views.mirror.duplicates', { n: gaps.duplicates })) : null,
            gaps.notRead ? h('div', null, t('views.mirror.notRead', { n: gaps.notRead })) : null,
        ].filter(Boolean));
        if (!left.length && !gaps.notRead) rows.append(h('p', { class: 'muted pl-gaps__none' }, t('views.mirror.none')));
    }
    paint();
    openActionSheet({
        cover: null, title: t('views.mirror.missingTitle'), sub: t('views.mirror.missingSub', { total: gaps.total, copy: gaps.copy }),
        items: [], className: 'asheet--gaps', extra: h('div', { class: 'pl-gaps__body' }, fill.bar(left), rows, notes),
        at: r ? { x: Math.max(8, r.left), y: r.bottom + 6 } : null,
    });
}

// The sorts of the Albums page; the choice is kept in the settings.
const ALBUM_SORTS = () => [
    ['played', t('views.albums.sortPlayed')],
    ['title', t('views.rows.title')],
    ['artist', t('views.rows.artist')],
    ['year-desc', t('views.albums.sortYearDesc')],
    ['year-asc', t('views.albums.sortYearAsc')],
    ['tracks', t('views.sort.trackCount')],
    ['added', t('views.sort.added')],
];
const byText = (a, b) => String(a || '').localeCompare(String(b || ''), 'fr', { sensitivity: 'base' });
function sortAlbums(list, sort, plays = null) {
    const copy = [...list];
    const title = (a, b) => byText(a.title, b.title);
    switch (sort) {
        // The ones he plays most (his listens), then the others by title (Lucas, 17 Nov.).
        case 'played': return copy.sort((a, b) => ((plays && plays.get(albumLikeKey(b))) || 0) - ((plays && plays.get(albumLikeKey(a))) || 0) || title(a, b));
        case 'artist': return copy.sort((a, b) => byText(a.artist, b.artist) || (a.year || 0) - (b.year || 0) || title(a, b));
        case 'year-desc': return copy.sort((a, b) => (b.year || 0) - (a.year || 0) || title(a, b));
        case 'year-asc': return copy.sort((a, b) => (a.year || 9999) - (b.year || 9999) || title(a, b));
        case 'tracks': return copy.sort((a, b) => (b.trackCount || 0) - (a.trackCount || 0) || title(a, b));
        // Albums with no known date (a source that does not say) go last.
        case 'added': return copy.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0) || title(a, b));
        default: return copy.sort(title);
    }
}

// A <select> of the page header; a change is saved then the page re-renders.
function headSelect(value, options, label, onChange) {
    return h('select', { class: 'select', 'aria-label': label, title: label, onchange: (e) => onChange(e.target.value) },
        options.map(([k, text]) => h('option', { value: k, selected: k === value ? true : null }, text)));
}

export async function viewAlbums({ library, player, toast, go, platform, db, rerender }) {
    const all = library.albums();
    const sort = await db.settings.get('albums:sort', 'title');
    const sourceKey = await db.settings.get('albums:source', 'all');
    // One entry per source: the local folders together, then each server.
    const sources = [
        ...(library.folders.length ? [['local', t('views.albums.localFolders')]] : []),
        ...library.servers.map((s) => [s.id, s.name]),
    ];
    const known = sources.some(([k]) => k === sourceKey);
    const keep = sourceKey === 'all' || !known ? () => true
        : sourceKey === 'local' ? (a) => a.source === 'local'
            : (a) => a.serverId === sourceKey;
    // Genres: those the albums carry (tags, Jellyfin, Subsonic), most used first.
    const genreKey = await db.settings.get('albums:genre', 'all');
    const genreList = library.genres();
    const genreKnown = genreList.some((g) => g.name === genreKey);
    const keepGenre = genreKey === 'all' || !genreKnown ? () => true : (a) => (a.genres || []).includes(genreKey);
    // How often each album was played (his listens), for « Les plus écoutés ».
    const plays = new Map();
    if (sort === 'played') {
        // By artist and title (albumLikeKey): a song of a playlist carries the playlist's albumKey.
        for (const p of await library.recentPlays(5000).catch(() => [])) {
            const tr = p.track;
            if (!tr || !tr.album) continue;
            const k = albumLikeKey({ artist: tr.artist, title: tr.album });
            plays.set(k, (plays.get(k) || 0) + 1);
        }
    }
    // What he took off this page (a middle click, or « Masquer » of its menu; Bibliothèque › Masqués gives it back).
    // (`albums:hidden`, apart from the playlists' `library:hidden`: a long list of albums would make that synced
    // value too heavy for the account, and the playlists' with it.)
    const hidden = new Set([...((await db.settings.get('library:hidden', [])) || []), ...((await db.settings.get(ALBUMS_HIDDEN_KEY, [])) || [])]);
    const shown = (a) => !hidden.has('album:' + a.id);
    let list = sortAlbums(all.filter((a) => keep(a) && keepGenre(a) && shown(a)), sort, plays);
    // His favourite albums first (album-likes.js), unless he turned it off.
    const favFirst = (await db.settings.get('albums:favFirst', true)) !== false;
    if (favFirst) {
        const liked = list.filter((a) => albumLikeRank(a) >= 0);
        if (liked.length) list = [...liked, ...list.filter((a) => albumLikeRank(a) < 0)];
    }
    library.requestCovers(list).catch(() => {});
    const save = (key) => async (v) => { await db.settings.set(key, v); rerender(); };
    const controls = all.length
        ? h('div', { class: 'page__actions' },
            sources.length > 1 ? headSelect(known ? sourceKey : 'all', [['all', t('views.albums.allSources')], ...sources], tx('views.albums.source'), save('albums:source')) : null,
            genreList.length ? headSelect(genreKnown ? genreKey : 'all', [['all', t('views.albums.allGenres')], ...genreList.map((g) => [g.name, `${g.name} (${g.albumCount})`])], tx('views.albums.genre'), save('albums:genre')) : null,
            headSelect(sort, ALBUM_SORTS(), t('views.sort.label'), save('albums:sort')),
            h('button', { class: 'btn btn--ico albums__fav' + (favFirst ? ' is-on' : ''), 'aria-pressed': favFirst ? 'true' : 'false', title: t('views.albums.favFirstTitle'), onclick: async () => { await db.settings.set('albums:favFirst', !favFirst); rerender(); } }, icon(favFirst ? 'likedOn' : 'liked', { size: 16 }), h('span', null, t('views.albums.favFirst'))),
            mixButton({ library, player, toast, albums: () => list, ctxKey: 'mix:albums', title: sourceKey !== 'all' && known ? 'Mix · ' + (sources.find(([k]) => k === sourceKey) || [])[1] : t('views.albums.libraryMix') }))
        : null;
    const count = !all.length ? null : list.length === all.length ? `${all.length}` : t('views.albums.countOf', { n: list.length, of: all.length });
    // A right click on an album: its menu; a middle click: off this page at once, with « Annuler » (Lucas,
    // 21 Nov.: « un clic du milieu […] masquer l'album de la page album »).
    const byId = new Map(list.map((a) => [a.id, a]));
    const albumAt = (e) => {
        const card = e.target.closest && e.target.closest('.card--album[data-album-id]');
        return card ? { card, album: byId.get(card.dataset.albumId) } : null;
    };
    const hideAlbum = async (album, card) => {
        const key = 'album:' + album.id;
        const keep = [...new Set([...((await db.settings.get(ALBUMS_HIDDEN_KEY, [])) || []), key])].slice(-5000);
        await db.settings.set(ALBUMS_HIDDEN_KEY, keep);
        if (card) card.remove();
        toast(t('albumMenu.hidden', { title: album.title }), 5000, { label: t('albumMenu.undo'), onclick: async () => {
            for (const k of [ALBUMS_HIDDEN_KEY, 'library:hidden']) {
                const was = (await db.settings.get(k, [])) || [];
                if (was.includes(key)) await db.settings.set(k, was.filter((x) => x !== key));
            }
            rerender();
        } });
    };
    const grid = list.length ? h('div', { class: 'grid' }, list.map((a) => { const c = albumCard(a, go, library); c.dataset.albumId = a.id; return c; })) : null;
    if (grid) {
        grid.addEventListener('contextmenu', (e) => {
            const hit = albumAt(e);
            if (!hit || !hit.album) return;
            e.preventDefault();
            openAlbumMenu({ album: hit.album, at: { x: e.clientX, y: e.clientY }, library, player, toast, go, choosePlaylist: choosePlaylistFn, hide: () => hideAlbum(hit.album, hit.card), onEdited: () => rerender() });
        });
        // Several albums picked (multi-select.js): taken off this page together, or played, queued, put in a playlist.
        if (pointerFine()) {
            const songsOf = (fn) => async (keys) => {
                const ids = [];
                for (const k of keys) ids.push(...(await library.albumTracks(k).catch(() => [])).filter((x) => x.access !== 'blocked' && !x.unavailable).map((x) => x.id));
                if (ids.length) fn(ids); else toast(t('albumMenu.empty'));
            };
            const hideAlbums = async (keys) => {
                const add = keys.map((k) => 'album:' + k);
                await db.settings.set(ALBUMS_HIDDEN_KEY, [...new Set([...((await db.settings.get(ALBUMS_HIDDEN_KEY, [])) || []), ...add])].slice(-5000));
                sel.clear();
                // The page may have been drawn again since: the cards on screen now.
                for (const c of document.querySelectorAll('.card--album[data-album-id]')) if (keys.includes(c.dataset.albumId)) c.remove();
                toast(t('multi.albumsHidden', { n: keys.length }), 8000, { label: t('albumMenu.undo'), onclick: async () => {
                    await db.settings.set(ALBUMS_HIDDEN_KEY, ((await db.settings.get(ALBUMS_HIDDEN_KEY, [])) || []).filter((x) => !add.includes(x)));
                    rerender();
                } });
            };
            const sel = multiSelect(grid, {
                name: 'albums', item: '.card--album[data-album-id]', keyOf: (el) => el.dataset.albumId || '', remove: hideAlbums,
                menu: (keys, at) => {
                    const title = t('multi.albums', { n: keys.length });
                    openActionSheet({ cover: null, title, className: 'asheet--plmenu', at, items: [
                        player && { iconHtml: svgOf('play'), label: t('views.play'), onclick: () => songsOf((ids) => player.playTracks(ids, 0, 'selection', title))(keys) },
                        player && { iconHtml: svgOf('playNext'), label: t('views.playNext'), onclick: () => songsOf((ids) => { player.playNext(ids); toast(t('views.album.playsNext')); })(keys) },
                        player && { iconHtml: svgOf('queueAdd'), label: t('views.addToQueue'), onclick: () => songsOf((ids) => { player.addToQueue(ids); queueGesture(); toast(t('views.addedToQueue')); })(keys) },
                        choosePlaylistFn && { iconHtml: svgOf('playlistAdd'), label: t('views.addToPlaylist'), onclick: () => songsOf((ids) => choosePlaylistFn(ids))(keys) },
                        { iconHtml: svgOf('hidden'), label: t('multi.hideAlbums', { n: keys.length }), onclick: () => hideAlbums(keys) },
                    ].filter(Boolean) });
                },
            });
        }
        // The middle button's own scroll mode stays off over an album.
        grid.addEventListener('mousedown', (e) => { if (e.button === 1 && albumAt(e)) e.preventDefault(); });
        grid.addEventListener('auxclick', (e) => {
            if (e.button !== 1) return;
            const hit = albumAt(e);
            if (!hit || !hit.album) return;
            e.preventDefault();
            hideAlbum(hit.album, hit.card);
        });
    }
    return h('div', { class: 'page' },
        h('div', { class: 'page__head' },
            h('h1', { class: 'page__title' }, tx('common.albums')),
            count != null ? h('span', { class: 'page__count' }, count) : null,
            controls),
        !all.length
            ? emptyLibrary(go, platform, library)
            : grid
                || empty(t('views.albums.noneFiltered'), t('views.albums.noneFilteredSub')));
}

const ARTIST_SORTS = () => [['name', t('views.artists.sortName')], ['albums', t('views.artists.sortAlbums')], ['tracks', t('views.sort.trackCount')]];
export async function viewArtists({ library, go, platform, db, rerender }) {
    const sort = await db.settings.get('artists:sort', 'name');
    const list = [...library.artists()].sort((a, b) =>
        sort === 'albums' ? (b.albumCount - a.albumCount || byText(a.name, b.name))
            : sort === 'tracks' ? (b.trackCount - a.trackCount || byText(a.name, b.name))
                : byText(a.name, b.name));
    return pageWith(t('common.artists'), list.length ? `${list.length}` : null,
        list.length ? headSelect(sort, ARTIST_SORTS(), t('views.sort.label'), async (v) => { await db.settings.set('artists:sort', v); rerender(); }) : null,
        list.length ? h('div', { class: 'grid' }, list.map((a) => artistCard(a, go))) : emptyLibrary(go, platform, library));
}

export async function viewArtist(id, { library, go, player, toast, kaona, rerender, platform = null, cross = null }) {
    // #/artist/name:<name> (sc-artist-view.js artistNameRoute): an artist known by name only (a Spotify song,
    // a friend's, a search), his page all the same: Last.fm's songs (played wherever they are), the catalogues.
    const byName = String(id || '').startsWith('name:') ? String(id).slice(5) : '';
    const known = byName && typeof library.artistNamed === 'function' ? library.artistNamed(byName) : null;
    if (known && known.id) id = known.id;
    const artist = byName && !known ? { id, name: byName, cover: '', trackCount: 0, byName: true } : library.artistById(id);
    if (!artist) return page(t('views.rows.artist'), null, empty(t('views.artist.notFound')));
    // The whole discography, the newest first.
    const albums = artist.byName ? [] : [...library.albumsOfArtist(id)].sort((a, b) => (b.year || 0) - (a.year || 0) || byText(a.title, b.title));
    const playAll = async () => {
        const ids = [];
        for (const a of albums) { try { ids.push(...(await library.albumTracks(a.id)).map((t) => t.id)); } catch { /* skipped */ } }
        // No album here: his popular songs (Last.fm's, found wherever they play).
        if (!ids.length) for (const r of popular.querySelectorAll('.row[data-track-id]')) ids.push(r.dataset.trackId);
        if (ids.length && library.armNamed) ids.forEach((x) => library.armNamed(x));
        if (ids.length) player.playTracks(ids, 0, 'artist:' + id, artist.name); else toast(t('views.artist.nothingToPlay'));
    };
    const mix = mixButton({ library, player, toast, albums: () => albums, ctxKey: 'mix:artist:' + id, title: 'Mix · ' + artist.name });
    mix.classList.add('hero__mix');
    const heroArt = art(artist.cover, { cls: 'hero__art', alt: artist.name });
    // The popular songs (Last.fm, all listeners) come after: the page shows at once.
    const popular = h('div', { class: 'section artist-top' });
    const catalogSlot = h('div', { class: 'artist-catalog-slot' });
    // Kaolu Player: « En vidéo », what Kaona Video has about this artist (cross.js); empty elsewhere.
    const videosSlot = h('div', { class: 'artist-videos-slot' });
    const similar = h('div', { class: 'section' });
    // « En chiffres » (artist-stats.js), once Last.fm answered (fillArtistPage).
    const statsSlot = h('div', { class: 'artist-stats-slot' });
    // Follow and its bell (artist-follow.js, Lucas, 17 Nov.): his releases told when the bell is on.
    const followBtn = h('button', { class: 'btn btn--ico artist-follow' });
    const bellBtn = h('button', { class: 'hero__icon artist-bell' });
    const paintFollow = () => {
        const on = isFollowed(artist.name);
        followBtn.classList.toggle('is-on', on);
        followBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
        followBtn.replaceChildren(icon(on ? 'following' : 'follow', { size: 18 }), h('span', null, on ? t('artist.follow.following') : t('artist.follow.follow')));
        bellBtn.hidden = !on;
        const ring = bellOn(artist.name);
        bellBtn.classList.toggle('is-on', ring);
        bellBtn.title = ring ? t('artist.follow.bellOn') : t('artist.follow.bellOff');
        bellBtn.setAttribute('aria-label', bellBtn.title);
        bellBtn.setAttribute('aria-pressed', ring ? 'true' : 'false');
        bellBtn.replaceChildren(icon(ring ? 'bellOn' : 'bell', { size: 20 }));
    };
    followBtn.addEventListener('click', async () => {
        const on = await toggleFollow(artist.name);
        if (on) askNotifications();
        toast(on ? t('artist.follow.followedToast', { name: artist.name }) : t('artist.follow.unfollowedToast', { name: artist.name }));
        paintFollow();
    });
    bellBtn.addEventListener('click', async () => {
        const on = await toggleBell(artist.name);
        if (on) askNotifications();
        toast(on ? t('artist.follow.bellOnToast') : t('artist.follow.bellOffToast'));
        paintFollow();
    });
    paintFollow();
    // Maquette A (Lucas, 18 Nov.): on a wide screen the photo is a banner with the name over it, the buttons
    // under it, then two columns: the songs and the albums, and on the right « Choix de l'artiste » (his latest
    // release) and « En chiffres ». On a phone the same pieces stack as before (mobile.css).
    const sub = h('div', { class: 'hero__sub' }, artist.byName ? '' : t('views.artist.sub', { albums: albums.length, n: artist.trackCount }));
    const latest = albums.find((a) => a.year) || albums[0] || null;
    const pick = latest ? h('div', { class: 'section artist-pick' },
        h('h2', { class: 'section__title' }, t('views.artist.pick')),
        h('button', { class: 'artist-pick__card', onclick: () => go('album/' + encodeURIComponent(latest.id)) },
            art(latest.cover, { cls: 'artist-pick__art', alt: '' }),
            h('span', { class: 'artist-pick__txt' },
                h('b', null, latest.title),
                h('small', null, latest.year ? t('views.artist.pickSub', { year: latest.year }) : t('views.artist.pickSubNoYear'))))) : null;
    // The photo is a press portrait, square more often than not: no banner cut from it (Lucas, 18 Nov.: « ces
    // photos ne conviennent pas pour une bannière »), a round portrait over a soft glow of the same photo.
    const glow = h('img', { class: 'artist-banner__glow', alt: '', 'aria-hidden': 'true', decoding: 'async' });
    // « Tout lire », « Aléatoire » and « Suivre » right under his name (Lucas, 20 Nov.); « Changer la photo » is
    // the photo's own menu now (a right click, a long press).
    const pageEl = h('div', { class: 'page page--artist artist-a' },
        h('div', { class: 'hero artist-banner' },
            glow,
            heroArt,
            h('div', { class: 'artist-banner__txt' },
                h('div', { class: 'hero__kind' }, t('views.rows.artist')),
                h('h1', { class: 'hero__title' }, artist.name),
                sub,
                h('div', { class: 'hero__actions artist-acts artist-acts--under' },
                    h('button', { type: 'button', class: 'hero__play artist-acts__play', 'aria-label': t('views.playAll'), title: t('views.playAll'), disabled: !player, onclick: playAll }, lineIcon('play', 18)),
                    mix,
                    shareButton(() => shareArtist(artist.name, { cover: (pageEl.querySelector('.artist-banner img.hero__art') || {}).src || '' })),
                    followBtn,
                    bellBtn))),
        h('div', { class: 'artist-cols' },
            h('div', { class: 'artist-cols__main' },
                popular,
                catalogSlot,
                videosSlot,
                similar),
            h('aside', { class: 'artist-cols__side' }, pick, artistFriendsBlock({ artist, kaona, library, player, go }), statsSlot)));
    artistPhoto(heroArt, artist.name, artist.cover);
    // The glow follows the portrait (the one he chose, Jellyfin's, TheAudioDB's…).
    // The portrait may be put in place of an empty placeholder (artist-photos.js show): the banner is watched,
    // not the first element.
    const banner = pageEl.querySelector('.artist-banner');
    const syncGlow = () => { const img = banner && banner.querySelector('img.hero__art'); const src = img ? (img.currentSrc || img.getAttribute('src') || '') : ''; if (src && glow.getAttribute('src') !== src) glow.src = src; };
    syncGlow();
    if (banner) {
        banner.addEventListener('load', syncGlow, true);
        new MutationObserver(syncGlow).observe(banner, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    }
    // A right click (or a long press) on the photo: a small menu, « Changer la photo » (Jellyfin, TheAudioDB,
    // Deezer) and, one chosen, « Photo d'origine ». Listened to on the banner: the photo may be put in place of
    // its placeholder (artist-photos.js show), which would lose its own listeners.
    heroArt.title = t('views.artist.photoRightClick');
    if (banner) artistPhotoMenu(banner, artist.name, { toast, rerender });
    fillArtistPage({ artist, id, albums, library, player, toast, go, kaona, popular, similar, catalogSlot, platform, statsSlot, sub });
    if (cross) cross.fillArtistVideos(videosSlot, artist.name);
    tintFromCover(pageEl, artist.cover);
    return pageEl;
}

// The photo's menu on the artist's page: at the pointer (a right click), or from the bottom (a long press).
function artistPhotoMenu(banner, name, { toast, rerender }) {
    const onPhoto = (e) => !!(e.target && e.target.closest && e.target.closest('.hero__art'));
    const open = (at) => openActionSheet({
        cover: null, title: at ? '' : name, at,
        className: 'asheet--plmenu',
        items: [
            { iconHtml: svgOf('pencil'), label: t('views.artist.changePhoto'), onclick: () => pickArtistPhoto(name, { toast, rerender }) },
            hasChosenArtistPhoto(name) && { icon: '↺', label: t('views.artist.photoOriginal'), onclick: () => { forgetArtistPhoto(name); toast(t('views.artist.photoOriginalDone')); if (rerender) rerender(); } },
            // A face that is not his (8 Dec., « raphaël »): his cover or the silhouette instead, or looked for again.
            !isArtistPhotoHidden(name) && { iconHtml: svgOf('hidden'), label: t('views.artist.photoHide'), onclick: () => { hideArtistPhoto(name); toast(t('views.artist.photoHideDone')); if (rerender) rerender(); } },
            { iconHtml: svgOf('refresh'), label: t('views.artist.photoReset'), onclick: () => { resetArtistPhoto(name); toast(t('views.artist.photoResetDone')); if (rerender) rerender(); } },
        ].filter(Boolean),
    });
    let openedAt = 0; // Android sends a contextmenu after the long press opened it already
    banner.addEventListener('contextmenu', (e) => {
        if (!onPhoto(e)) return;
        e.preventDefault();
        if (Date.now() - openedAt < 2000) return;
        open(pointerFine() ? { x: e.clientX, y: e.clientY } : null);
    });
    // A long press with a finger (a mouse has its right click).
    let timer = 0;
    let start = null;
    const cancel = () => { clearTimeout(timer); timer = 0; start = null; };
    banner.addEventListener('pointerdown', (e) => {
        cancel();
        if (e.pointerType === 'mouse' || !onPhoto(e)) return;
        start = { x: e.clientX, y: e.clientY };
        timer = setTimeout(() => { timer = 0; openedAt = Date.now(); haptic(); open(null); }, 480);
    });
    banner.addEventListener('pointermove', (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) cancel(); });
    banner.addEventListener('pointerup', cancel);
    banner.addEventListener('pointercancel', cancel);
}

// The photos of an artist to choose from, in a sheet: a tap keeps one.
async function pickArtistPhoto(name, { toast, rerender }) {
    const grid = h('div', { class: 'photo-pick__grid' }, h('p', { class: 'muted photo-pick__none' }, t('views.photo.searching')));
    const close = openActionSheet({ cover: null, title: t('views.photo.title', { name }), sub: t('views.photo.sub'), items: [], className: 'asheet--photos' });
    document.querySelector('.asheet--photos .asheet__items')?.replaceWith(grid);
    const list = await artistPhotoChoices(name);
    if (!grid.isConnected) return;
    if (!list.length) { grid.replaceChildren(h('p', { class: 'muted photo-pick__none' }, t('views.photo.none'))); return; }
    grid.replaceChildren(...list.map((c) => h('button', { type: 'button', class: 'photo-pick__item', onclick: () => {
        chooseArtistPhoto(name, c.url);
        close();
        toast(t('views.photo.changed'));
        if (rerender) rerender();
    } }, h('img', { src: c.url, alt: '', loading: 'lazy' }), h('span', null, c.from))));
}

// The artist whose « Tout voir » is open: his page drawn again by the library keeps it open.
let artistTopOpen = '';

// The page's parts, each as soon as it is known: « Discographie » at once with what the library and this device
// have, filled in as the services answer (artist-catalog.js); « En chiffres »; and with Last.fm's answer « Populaires »
// (the artist's most played songs, all listeners: the ones in the library playable, the others named; without Last.fm,
// the user's own most played) and « Artistes similaires » (those in the library). What was asked for this artist a
// moment ago is not asked again (ask-once.js): the page drawn again by the library shows the same, at once.
function fillArtistPage({ artist, id, albums, library, player, toast, go, kaona, popular, similar, catalogSlot = null, platform = null, statsSlot = null, sub = null }) {
    const fetchImpl = platform && platform.fetchImpl;
    const mayAsk = kaona && typeof kaona.lastfmArtist === 'function' && (typeof kaona.isSignedIn !== 'function' || kaona.isSignedIn());
    const asked = mayAsk ? askOnce(`lastfm:${askedBy(kaona)}:${artist.name}`, () => kaona.lastfmArtist(artist.name)) : { done: true, value: null };
    const lastfm = asked.done ? asked.value : asked.promise;
    const songsOf = (lf) => (lf && Array.isArray(lf.tracks) ? lf.tracks : []);
    if (statsSlot) statsSlot.replaceChildren(artistStats({ artist: { ...artist, id }, albums, library, lf: lastfm, fetchImpl }));
    let albumsRead;
    const reading = new Promise((r) => { albumsRead = r; });
    let catalog = null;
    if (catalogSlot) {
        // « Discographie »: the albums and EPs, the singles, the remixes and sets, from every platform, in one section.
        const state = { withPopular: asked.done && !songsOf(asked.value).length, loading: true };
        let sec = null;
        const paint = (known) => {
            if (sec) { sec.update(known, state); return; }
            sec = known ? renderArtistCatalogSection({ catalog: known, library, player, toast, go, trackRows, art, ...state }) : null;
            if (sec) catalogSlot.replaceChildren(sec);
            else if (!state.loading) catalogSlot.replaceChildren();
        };
        catalogSlot.replaceChildren(h('div', { class: 'section artist-cat artist-cat--loading' }, h('h2', { class: 'section__title' }, t('views.artistCatalog.title')), h('p', { class: 'muted' }, t('views.artistCatalog.loading'))));
        fetchArtistCatalog({ artistName: artist.name, artistId: id, library, kaona, lastfmData: lastfm, fetchImpl, reading, onUpdate: paint })
            .catch(() => null)
            .then((all) => { state.loading = false; paint(all); });
        catalog = { popularTab: (on) => { state.withPopular = on; if (sec) sec.update(null, state); } };
    }
    const withLastfm = (lf) => {
        // The banner says how many listen to him (Last.fm).
        const listeners = lf && lf.info && Number(lf.info.listeners);
        if (sub && listeners) sub.append(' · ' + t('views.artist.listeners', { n: compactCount(listeners) }));
        if (catalog) catalog.popularTab(!songsOf(lf).length);
        popular.replaceChildren();
        popular.removeAttribute('aria-busy');
        const top = songsOf(lf).length ? fillArtistTop({ songs: songsOf(lf).slice(0, 10), artist, id, library, player, toast, popular }) : null;
        if (!top) fillArtistOwnTop({ artist, id, library, player, toast, popular }).catch(() => {});
        readArtistAlbums({ albums, library, top }).then(albumsRead, albumsRead);
        const like = ((lf && lf.similar) || []).map((s) => library.artists().find((a) => fold(a.name) === fold(s.name))).filter(Boolean).slice(0, 12);
        if (like.length) similar.append(h('h2', { class: 'section__title' }, t('views.artist.similar')), h('div', { class: 'grid grid--carousel grid--artists' }, like.map((a) => artistCard(a, go))));
    };
    if (asked.done) { withLastfm(asked.value); return; }
    // Its place kept meanwhile: the discography under it does not jump when the songs come.
    popular.setAttribute('aria-busy', 'true');
    popular.append(h('h2', { class: 'section__title' }, t('views.artist.popular')), ...skeletonRows(6));
    asked.promise.then(withLastfm).catch(console.error);
}

// No Last.fm: the user's own most played songs of this artist.
async function fillArtistOwnTop({ artist, id, library, player, toast, popular }) {
    const counts = new Map();
    for (const p of await library.recentPlays(2000)) {
        if (p.track.artistKey !== id) continue;
        const c = counts.get(p.track.id);
        counts.set(p.track.id, { t: p.track, n: (c ? c.n : 0) + 1 });
    }
    const mine = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 10).map((x) => x.t);
    if (mine.length) popular.append(h('h2', { class: 'section__title' }, t('views.artist.yourTop')), h('div', { class: 'artist-top__list artist-top__list--own' }, trackRows({ tracks: mine, ctx: { key: 'artist-top:' + id, title: artist.name }, library, player, toast, covers: true })));
}

// « Populaires » from Last.fm's songs: shown at once, each one the library's when it is known already, else its ghost
// (library.namedTrack), played from wherever it is found. Its answer follows the library's albums as they are read
// (readArtistAlbums), and puts the library's songs in place of the ghosts.
function fillArtistTop({ songs, artist, id, library, player, toast, popular }) {
    const key = (t) => fold(cleanTitle(t));
    const byName = new Map();
    const learn = (list) => { for (const t of list) if (!byName.has(key(t.title))) byName.set(key(t.title), t); };
    learn(knownTracksOf(library, artist.name));
    // Last.fm counts every play (« Streams »), shown in the album's column, titled so: no « auditeurs » repeated on
    // each row.
    const missing = [];
    const rowsNow = () => {
        missing.length = 0;
        return songs.map((x) => {
            const n = compactCount(Number(x.playcount) || Number(x.listeners) || 0);
            const it = byName.get(key(x.name)) || (typeof library.namedTrack === 'function' ? library.namedTrack({ title: x.name, artist: artist.name }) : null);
            if (!it) { missing.push(x); return null; }
            return { ...it, album: n, albumKey: null };
        }).filter(Boolean);
    };
    let have = rowsNow();
    // « Populaires » with Last.fm's mark and Spotify's beside it: a click shows that one's top songs. Spotify gives an order, no counts: its rows show their album.
    const listBox = h('div', { class: 'artist-top__list' });
    const setOpen = (open) => { popular.classList.toggle('is-open', open); moreBtn.textContent = open ? t('views.artist.showLess') : t('discover2.seeAll'); };
    const moreBtn = h('button', { type: 'button', class: 'artist-top__more', onclick: () => { const open = !popular.classList.contains('is-open'); artistTopOpen = open ? id : ''; setOpen(open); } });
    const show = (rows, opts) => {
        setOpen(artistTopOpen === id && rows.length > 6);
        moreBtn.hidden = rows.length <= 6;
        listBox.replaceChildren(rows.length ? trackRows({ tracks: rows, library, player, toast, covers: true, ...opts }) : h('p', { class: 'muted' }, t('views.artistCatalog.emptySection')));
    };
    const srcBtns = [];
    const srcBtn = (key, label, title, onPick) => {
        const b = h('button', { type: 'button', class: 'artist-top__src artist-top__src--' + key, title, 'aria-label': title, 'aria-pressed': 'false', onclick: () => { for (const x of srcBtns) { x.classList.toggle('is-on', x === b); x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); } onPick(); } }, ...label);
        srcBtns.push(b);
        return b;
    };
    const showLastfm = () => show(have, { ctx: { key: 'artist-top:' + id, title: artist.name }, subHead: t('views.artist.streams') });
    const lfBtn = srcBtn('lastfm', [h('span', { class: 'artist-top__lfmark', 'aria-hidden': 'true' }, 'last.fm')], t('views.artist.popularLastfm'), showLastfm);
    let spList = null;
    const spBtn = typeof library.spotifyArtistTop === 'function' ? srcBtn('spotify', [spotifyMark('artist-top__spmark')], t('views.artist.popularSpotify'), async () => {
        if (!spList) {
            listBox.replaceChildren(h('p', { class: 'muted' }, t('views.artistCatalog.loading')));
            try { spList = capSpotifyRow(await library.spotifyArtistTop(artist.name)); } catch { spList = []; }
        }
        if (spBtn.classList.contains('is-on')) show(spList, { ctx: { key: 'artist-top-sp:' + id, title: artist.name } });
    }) : null;
    // Spotify's mark only when it has his top songs (18 Nov.: an empty list was a disappointment; Spotify
    // no longer gives an app an artist's top songs in every case).
    if (spBtn) {
        spBtn.hidden = true;
        library.spotifyArtistTop(artist.name).then((l) => { spList = capSpotifyRow(l || []); spBtn.hidden = !spList.length; lfBtn.hidden = !spList.length; }).catch(() => { spList = []; });
    }
    // Last.fm's mark only beside Spotify's, to switch (19 Nov.: alone, it said what is known already).
    lfBtn.hidden = true;
    lfBtn.classList.add('is-on');
    lfBtn.setAttribute('aria-pressed', 'true');
    popular.append(h('div', { class: 'section__head artist-top__head' }, h('h2', { class: 'section__title' }, t('views.artist.popular')), h('span', { class: 'artist-top__srcs' }, lfBtn, spBtn)),
        listBox, moreBtn,
        ...(missing.length ? [h('div', { class: 'artist-missing' },
            h('div', { class: 'artist-missing__head' }, t('views.artist.missing', { n: missing.length })),
            h('ol', null, missing.map((x) => h('li', null, h('span', null, x.name), h('small', null, compactCount(Number(x.playcount) || Number(x.listeners) || 0))))))] : []));
    showLastfm();
    // The songs not known yet, looked for in the albums as they are read: the rows change once, when all of them are
    // found or every album is read; not under a song of the list that plays.
    const lacking = new Set(songs.map((x) => key(x.name)).filter((k) => !byName.has(k)));
    let found = 0;
    const swap = () => {
        if (!found || listBox.querySelector('.row.is-playing')) return;
        found = 0;
        have = rowsNow();
        if (lfBtn.classList.contains('is-on')) showLastfm();
    };
    return {
        first: (title) => lacking.has(key(title)),
        read: (tracks) => { learn(tracks); for (const k of [...lacking]) if (byName.has(k)) { lacking.delete(k); found += 1; } if (!lacking.size) swap(); },
        end: swap,
    };
}

// The library's albums of the artist (sixty at most), four at a time: their songs are what « Populaires » and the
// discography's singles and remixes are made of. The albums that carry a missing song's name first: a single is an
// album named as its song.
async function readArtistAlbums({ albums, library, top = null }) {
    const list = (top ? [...albums].sort((a, b) => top.first(b.title) - top.first(a.title)) : albums).slice(0, 60);
    for (let i = 0; i < list.length; i += 4) {
        for (const got of await Promise.all(list.slice(i, i + 4).map((a) => library.albumTracks(a.id).catch(() => [])))) if (top) top.read(got);
    }
    if (top) top.end();
}

/// « 22 déc. 2026, 02:15 »: a date and its time, without the seconds.
const dayAndTime = (ms) => new Date(ms).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });

// The album's download button: ⤓ to copy it to the device, a drawn tick once it is
// there (a click then offers to remove it), n/m while it downloads.
// What of a list can be kept on this device: the songs of the user's
// servers, and for a song of a streaming service (Spotify, SoundCloud) the
// copy found on a server (the fallback's), which plays in its place.
// « ⤓ 42 titres sur cet appareil » under a playlist's title: they play from
// the phone first, network or not.
function offlineNote(library, ids) {
    if (!library.canDownload || !ids.length) return null;
    const n = ids.filter((id) => library.isOffline(id) || (() => { const t = library.getTrackSync(id); const a = t && library.activeAlternative ? library.activeAlternative(t) : null; return !!(a && library.isOffline(a.id)); })()).length;
    if (!n) return null;
    return h('div', { class: 'hero__offline' }, h('span', { 'aria-hidden': 'true' }, '⤓ '), n === ids.length ? t('views.offlineNote.all') : t('views.offlineNote.some', { n, of: ids.length }));
}

// `keep` (a playlist's id, with `db`): downloaded, the playlist stays so,
// its new songs downloaded by themselves (app.js, keepOffline); removed, no more.
export { OFFLINE_PLAYLISTS };
async function setKept(db, id, on) {
    if (!db || !id) return;
    const list = (await db.settings.get(OFFLINE_PLAYLISTS, [])) || [];
    const next = on ? [...new Set([...list, id])] : list.filter((x) => x !== id);
    await db.settings.set(OFFLINE_PLAYLISTS, next);
}

function offlineButton({ library, toast, rerender, ids, label, keep = null, db = null }) {
    if (!library.canDownload || !ids.length) return null;
    const have = ids.filter((i) => library.isOffline(i)).length;
    const all = have === ids.length;
    const btn = h('button', {
        class: 'hero__icon hero__dl' + (all ? ' is-on' : ''),
        'aria-label': all ? t('views.offline.remove') : t('views.offline.download'),
        title: all ? t('views.offline.isHere', { label }) : (have ? t('views.offline.partly', { n: have, of: ids.length }) : t('views.offline.download')),
        onclick: async () => {
            if (all) {
                if (!await askConfirm(t('views.offline.removeConfirm', { label }))) return;
                await library.removeOffline(ids);
                await setKept(db, keep, false);
                toast(t('views.offline.removed'));
                return;
            }
            btn.disabled = true;
            await setKept(db, keep, true);
            try {
                const r = await library.downloadTracks(ids, { onProgress: (n, total) => { btn.textContent = `${n}/${total}`; } });
                toast(downloadSaid(r, { ready: t('views.offline.available'), failed: t('views.offline.doneFailed', { n: r.done, failed: r.failed }) }));
            } catch (e) { toast(t('views.offline.failed', { msg: e.message || e })); }
            if (rerender) rerender();
        },
    }, icon(all ? 'downloaded' : 'download', { size: 24, cls: 'hero__ico' }));
    return btn;
}

export async function viewAlbum(id, { library, player, go, toast, rerender, platform, albumJournal = null, albumCredits = null }) {
    // A song's album read from its platform (a Spotify song of a playlist).
    let album = library.albumById(id);
    if (!album && typeof library.openAlbum === 'function') album = await library.openAlbum(id).catch(() => null);
    if (!album) return page('Album', null, empty(t('views.album.notFound'), t('views.album.notFoundSub')));
    let tracks = [];
    try {
        tracks = await library.albumTracks(id);
    } catch (e) {
        return page(album.title, null, empty(t('views.album.loadFailed'), String(e.message || e)));
    }
    const ids = tracks.filter((t) => t.access !== 'blocked').map((t) => t.id);
    const ctx = { key: 'album:' + id, title: album.title };
    const server = album.serverId ? library.serverById(album.serverId) : null;
    const soundcloud = album.service === 'soundcloud';
    if (!album.cover) library.requestCovers([album]).catch(() => {});
    // On a phone the secondary buttons go into "…" (mobile.css hides them).
    const more = () => openActionSheet({
        cover: album.cover, title: album.title, sub: album.artist,
        items: [
            player && { icon: '↳', label: t('views.playNext'), onclick: () => { player.playNext(ids); toast(t('views.album.playsNext')); } },
            player && { icon: '≡', label: t('views.addToQueue'), onclick: () => { player.addToQueue(ids); queueGesture(); toast(t('views.addedToQueue')); } },
            choosePlaylistFn && { icon: '♫', label: t('views.addToPlaylist'), onclick: () => choosePlaylistFn(ids) },
            library.artistById(album.artistKey) && { icon: '◉', label: t('views.album.goToArtist'), onclick: () => go('/artist/' + encodeURIComponent(album.artistKey)) },
            library.canDownload && album.source === 'sub' && !soundcloud && ids.some((i) => library.isOffline(i) || library.mayDownload(i)) && (ids.every((i) => library.isOffline(i))
                ? { icon: '', iconHtml: iconHtml('downloaded'), label: t('views.offline.remove'), onclick: async () => { await library.removeOffline(ids); toast(t('views.offline.removed')); } }
                : { icon: '⤓', label: t('views.album.download'), onclick: async () => { toast(t('views.album.downloading')); try { const r = await library.downloadTracks(ids); toast(downloadSaid(r, { ready: t('views.offline.available'), failed: t('views.album.doneFailed', { n: r.done, failed: r.failed }) })); } catch (e) { toast(t('views.offline.failed', { msg: e.message || e })); } } }),
            soundcloud && album.permalinkUrl && { icon: '↗', label: t('views.album.openSoundcloud'), onclick: () => openExternal(platform, album.permalinkUrl) },
            homeShortcutItem(platform, { kind: 'album', id, title: album.title, sub: album.artist || '', cover: album.cover || '' }),
            !soundcloud && !(library.strictSpotifyAlbum && library.strictSpotifyAlbum(album)) && library.editAlbum && { iconHtml: svgOf('pencil'), label: t('albumMenu.edit'), sub: t('albumMenu.editSub'), onclick: () => openAlbumEditor({ album, library, toast, onSaved: () => rerender() }) },
        ],
    });
    // No « Lire un mélange aléatoire » on an album (Lucas, 21 Nov.); « Noter cet album » after « + Playlist ».
    const pageEl = h('div', { class: 'page page--album' },
        h('div', { class: 'hero' },
            art(album.cover, { cls: 'hero__art', alt: album.title }),
            h('div', null,
                h('div', { class: 'hero__kind' }, server && server.kind === 'spotify' ? spotifyFullLogo('sp-logo hero__splogo') : null, soundcloud ? (album.subId === 'likes' ? 'Likes · SoundCloud' : 'Playlist · SoundCloud') : server ? `Album · ${server.name}` : t('views.album.local')),
                h('h1', { class: 'hero__title' }, album.title),
                h('div', { class: 'hero__sub' },
                    h('a', { href: '#/artist/' + encodeURIComponent(album.artistKey) }, album.artist),
                    [album.year, t('views.album.trackCount', { n: tracks.length }), (() => { const total = tracks.reduce((s, t) => s + (t.durationMs || 0), 0); return total ? fmtDuration(total) : null; })()].filter(Boolean).map((x) => ' · ' + x).join('')),
                h('div', { class: 'hero__actions' },
                    h('button', { class: 'btn btn--primary hero__play', 'aria-label': t('views.play'), title: t('views.play'), disabled: !tracks.length, onclick: () => player && player.playTracks(ids, 0, ctx.key, ctx.title) }, icon('play', { size: 15 }), t('views.play')),
                    albumHeart(album, 'hero__icon hero__heart'),
                    h('button', { class: 'btn hero__wide', disabled: !tracks.length, onclick: () => { if (player) { player.playNext(ids); toast(t('views.album.playsNext')); } } }, t('views.playNext')),
                    h('button', { class: 'btn hero__wide', disabled: !tracks.length, onclick: () => { if (player) { player.addToQueue(ids); queueGesture(); toast(t('views.addedToQueue')); } } }, t('views.addToQueue')),
                    tracks.length && !withoutStrict(tracks).length ? null : h('button', { class: 'btn hero__wide', disabled: !tracks.length || !choosePlaylistFn, onclick: () => choosePlaylistFn(ids) }, '+ Playlist'),
                    albumJournalRateButton({ album, tracks, journal: albumJournal, toast }),
                    album.source === 'sub' && !soundcloud ? offlineButton({ library, toast, rerender, ids: ids.filter((i) => library.isOffline(i) || library.mayDownload(i)), label: album.title }) : null,
                    soundcloud && album.permalinkUrl ? h('button', { class: 'btn hero__wide', onclick: () => openExternal(platform, album.permalinkUrl) }, t('views.album.openSoundcloud') + ' ↗') : null,
                    server && server.kind === 'spotify' ? spotifyButton(spotifyUrl('album', album.subId), platform, { how: 'listen', cls: 'btn hero__wide sp-credit__go' }) : null,
                    shareButton(() => shareAlbum(album)),
                    h('button', { class: 'hero__icon', 'aria-label': t('views.moreActions'), disabled: !tracks.length, onclick: more }, icon('dots', { size: 20 }))))),
        // Its rating in the album journal (album-journal-view.js); « Noter cet album » is in the hero on a computer,
        // here on a phone (the hero's wide buttons are in « ⋯ » there; album-journal.css).
        albumJournalStrip({ album, tracks, journal: albumJournal, toast }),
        trackRows({ tracks, ctx, library, player, toast, showAlbum: false, numbered: true }),
        // Who made it (credits-view.js, given by app.js): MusicBrainz and the servers' own tags.
        albumCredits ? albumCredits(album, tracks) : null);
    tintFromCover(pageEl, album.cover);
    return pageEl;
}

const TRACK_SORTS = () => [['title', t('views.rows.title')], ['artist', t('views.rows.artist')], ['album', 'Album'], ['recent', t('views.sort.added')], ['duration', t('views.rows.time')]];
function sortTracks(list, sort) {
    const copy = [...list];
    const title = (a, b) => byText(a.title, b.title);
    switch (sort) {
        case 'artist': return copy.sort((a, b) => byText(a.artist, b.artist) || byText(a.album, b.album) || (a.trackNo || 0) - (b.trackNo || 0) || title(a, b));
        case 'album': return copy.sort((a, b) => byText(a.album, b.album) || (a.discNo || 0) - (b.discNo || 0) || (a.trackNo || 0) - (b.trackNo || 0) || title(a, b));
        case 'recent': return copy.sort((a, b) => (b.modifiedMs || 0) - (a.modifiedMs || 0) || title(a, b));
        case 'duration': return copy.sort((a, b) => (b.durationMs || 0) - (a.durationMs || 0) || title(a, b));
        default: return copy.sort(title);
    }
}
// « Titres » and « Téléchargés » are one page (Lucas, 19 Nov.: both are the songs kept on this computer): two
// tabs under its title.
// « Fichiers locaux » (1er déc., Lucas : Titres, « Ouvrir un fichier » et un atelier en une seule page) : sur la barre
// du haut de Kaolu Player, la page Titres prend ce nom et ses onglets disent « Sur l'ordinateur », « Téléchargés »
// (quand l'appareil télécharge) et « Doublons ». Ailleurs (téléphone, barre latérale), Titres comme avant.
const localFilesPage = () => deskTopBar();
function withTracksTabs(el, which, { go, library }) {
    if (!el) return el;
    const dupes = localFilesPage();
    if (!dupes && !(library && library.canDownload)) return el;
    const tab = (key, label, route) => h('button', { type: 'button', role: 'tab', class: 'btn' + (which === key ? ' btn--accent is-on' : ''), 'aria-selected': which === key ? 'true' : 'false', onclick: () => { if (which !== key) go(route); } }, label);
    const bar = h('div', { class: 'chips tracks-tabs', role: 'tablist' },
        tab('files', t('views.tracks.tabFiles'), '/tracks'),
        library && library.canDownload ? tab('offline', t('common.downloaded'), '/offline') : null,
        dupes ? tab('dupes', t('views.tracks.tabDupes'), '/tracks/duplicates') : null);
    if (dupes && onSheet()) {
        el.classList.add('page--local');
        // The order of the list, at the end of the tabs' line.
        const order = el.querySelector(':scope > .local-sort');
        if (order) { order.hidden = false; bar.append(order); }
    }
    const head = el.querySelector(':scope > .page__head');
    if (head) head.after(bar); else el.prepend(bar);
    return el;
}

export async function viewTracks(args) {
    return withTracksTabs(await viewTracks0(args), 'files', args);
}

/** The local files' duplicates (1er déc.) : les mêmes titres en plusieurs fichiers, côte à côte (duplicates.js). */
export async function viewLocalDuplicates(args) {
    const { library, player, toast } = args;
    const tracks = library.allLocalTracks();
    const found = findDuplicates(tracks, { includeNear: true });
    // Chaque groupe : le premier fichier, puis ses doubles.
    const groups = new Map();
    for (const d of found.duplicates) {
        const k = d.firstTrack.id;
        if (!groups.has(k)) groups.set(k, [d.firstTrack]);
        if (!groups.get(k).some((x) => x.id === d.track.id)) groups.get(k).push(d.track);
    }
    const rows = [...groups.values()].flat();
    const el = pageWith(t('desk.localFiles'), groups.size ? t('views.tracks.dupesCount', { n: groups.size }) : null, localFilesActions(args),
        rows.length
            ? trackRows({ tracks: rows, ctx: { key: 'library', title: t('common.library') }, library, player, toast })
            : h('div', { class: 'empty' }, h('strong', null, t('views.tracks.dupesNone'))));
    return withTracksTabs(el, 'dupes', args);
}

/** « Ouvrir un fichier… » et « Ajouter un dossier » en tête de la page Fichiers locaux (barre du haut seulement). */
function localFilesActions({ library, platform, toast, rerender, openFile = null }) {
    if (!localFilesPage()) return null;
    const out = [];
    if (typeof openFile === 'function') {
        out.push(h('button', { type: 'button', class: 'btn btn--ico', title: `${t('app.sidebar.openFileTitle')} (${platform && platform.os === 'macos' ? '⌘O' : 'Ctrl+O'})`, onclick: () => openFile() },
            icon('openFile', { size: 17 }), h('span', null, onSheet() ? t('setSheet.openFile') : t('app.sidebar.openFile'))));
    }
    if (platform && platform.canScanFolders && !platform.mobile && typeof library.addFolders === 'function') {
        // The sheet: the folder first, with its picture.
        out[onSheet() ? 'unshift' : 'push'](h('button', {
            type: 'button', class: 'btn' + (onSheet() ? ' btn--ico' : ''),
            onclick: async (e) => {
                const b = e.currentTarget;
                b.disabled = true;
                try {
                    const r = await library.addFolders();
                    if (r.picked.length) { toast(t('views.sources.indexed', { n: r.count }) + (r.errors.length ? t('views.sources.skipped', { n: r.errors.length }) : '')); rerender(); }
                } catch (err) { toast(t('common.error', { msg: err.message || err }), 6000); }
                finally { b.disabled = false; }
            },
        }, onSheet() ? [icon('folderAdd', { size: 17 }), h('span', null, t('setSheet.addFolder'))] : t('views.sources.addFolders')));
    }
    return out.length ? out : null;
}

/** A song file's format, as its line says it: « FLAC », « MP3 320 ». */
export function fileFormat(track) {
    const ext = /\.([a-z0-9]{2,5})$/i.exec(String((track && track.path) || ''));
    const name = String((track && (track.codec || track.suffix)) || (ext ? ext[1] : '')).toUpperCase();
    const rate = Math.round(Number(track && track.bitRate) || 0);
    return name && rate && !track.lossless ? `${name} ${rate}` : name;
}

// « Fichiers locaux » on the sheet, the same plan as Video's: the files in a card, then what can be done with them; no
// file yet: one place to drop them.
function localSheet(args, tracks, sort) {
    const { library, player, go, toast, db, rerender } = args;
    const actions = localFilesActions(args);
    if (!tracks.length) {
        return pageWith(t('desk.localFiles'), null, null, h('div', { class: 'local-drop' },
            icon('folderAdd', { size: 24 }), h('b', null, t('setSheet.dropTitle')), h('p', null, t('setSheet.dropSub')),
            actions ? h('div', { class: 'local-drop__acts' }, actions) : null));
    }
    const list = trackRows({ tracks, ctx: { key: 'library', title: t('common.library') }, library, player, toast, covers: true, showAlbum: false, head: false, noteOf: fileFormat });
    const picked = () => {
        const row = list.querySelector('.row.is-selected[data-track-id]');
        return (row && tracks.find((x) => x.id === row.dataset.trackId)) || null;
    };
    const tool = (name, title, sub, onclick) => h('button', { type: 'button', class: 'local-tool', onclick }, icon(name, { size: 18 }), h('span', null, h('b', null, title), h('small', null, sub)));
    const mix = () => { player.playTracks(tracks.map((x) => x.id), 0, 'mix:local', t('views.tracks.mixTitle'), { shuffle: true, random: true }); toast(t('app.radio.playing', { title: t('views.tracks.mixTitle') })); };
    return pageWith(t('desk.localFiles'), null, actions,
        h('div', { class: 'local-list' }, list),
        h('h2', { class: 'section__title local-tools__h' }, t('setSheet.tools')),
        h('div', { class: 'local-tools' },
            tool('info', t('setSheet.toolInfo'), t('setSheet.toolInfoSub'), () => { const x = picked(); if (x) openTrackInfoSheet(x); else toast(t('setSheet.toolPick')); }),
            tool('dedupe', t('setSheet.toolDupes'), t('setSheet.toolDupesSub'), () => go('/tracks/duplicates')),
            player ? tool('shuffle', t('setSheet.toolMix'), t('setSheet.toolMixSub'), mix) : null),
        h('div', { class: 'local-sort', hidden: true }, headSelect(sort, TRACK_SORTS(), t('views.sort.label'), async (v) => { await db.settings.set('tracks:sort', v); rerender(); })));
}

async function viewTracks0({ library, player, go, toast, platform, db, rerender }) {
    const sort = await db.settings.get('tracks:sort', 'title');
    const tracks = sortTracks(library.allLocalTracks(), sort);
    if (onSheet() && localFilesPage()) return localSheet(arguments[0], tracks, sort);
    const serversOnly = !tracks.length && library.servers.length > 0;
    const actions = tracks.length ? [
        ...(localFilesActions(arguments[0]) || []),
        headSelect(sort, TRACK_SORTS(), t('views.sort.label'), async (v) => { await db.settings.set('tracks:sort', v); rerender(); }),
        h('button', { class: 'btn btn--ico', disabled: !player, onclick: () => { const ids = tracks.map((x) => x.id); player.playTracks(ids, 0, 'mix:local', t('views.tracks.mixTitle'), { shuffle: true, random: true }); toast(t('app.radio.playing', { title: 'Mix', n: ids.length })); } }, icon('shuffle', { size: 17 }), h('span', null, t('common.shuffle'))),
    ] : localFilesActions(arguments[0]);
    return pageWith(localFilesPage() ? t('desk.localFiles') : t('common.tracks'), tracks.length ? t('views.tracks.countLocal', { n: tracks.length }) : null, actions,
        tracks.length
            ? trackRows({ tracks, ctx: { key: 'library', title: t('common.library') }, library, player, toast })
            : serversOnly
                ? h('div', { class: 'empty' },
                    h('strong', null, t('views.tracks.noLocal')),
                    h('p', { style: { margin: '0 0 14px' } }, t('views.tracks.noLocalSub', { n: library.albums().length })),
                    h('div', { class: 'form__row', style: { justifyContent: 'center' } },
                        // A folder of the computer, from here (Lucas, 13 Nov.: « je devrais pouvoir ajouter
                        // un dossier dans la page titre »): its songs show here and go into the playlists.
                        platform && platform.canScanFolders && !platform.mobile ? h('button', {
                            class: 'btn btn--primary',
                            onclick: async (e) => {
                                const b = e.currentTarget;
                                b.disabled = true;
                                try {
                                    const r = await library.addFolders();
                                    if (r.picked.length) { toast(t('views.sources.indexed', { n: r.count }) + (r.errors.length ? t('views.sources.skipped', { n: r.errors.length }) : '')); rerender(); }
                                } catch (err) { toast(t('common.error', { msg: err.message || err }), 6000); }
                                finally { b.disabled = false; }
                            },
                        }, t('views.sources.addFolders')) : null,
                        h('button', { class: 'btn' + (platform && platform.canScanFolders && !platform.mobile ? '' : ' btn--primary'), onclick: () => go('/albums') }, t('views.seeAlbums')),
                        h('button', { class: 'btn', onclick: () => go('/search') }, t('views.tracks.search'))))
                : emptyLibrary(go, platform, library));
}

// Listening statistics from the play log: totals, weeks, hours, tops.
// Statistiques: Last.fm's whole history (stats-lastfm.js) when the account
// has it, and what Kaona counted itself on its own tab.
const STATS_TAB_KEY = 'kaona:stats-tab';
// « Suite automatique »: which source suggests best (recommend.js, its book):
// songs played, kept (heard), skipped early, 👍 / 👎, and the weight it now has.
function recoScores(book) {
    if (!book) return null;
    const rows = Object.entries(book.stats).filter(([, c]) => c.played || c.up || c.down);
    const pct = (c) => (c.kept + c.skipped ? Math.round((100 * c.kept) / (c.kept + c.skipped)) + ' %' : '—');
    return h('div', { class: 'section reco-scores' },
        h('h2', { class: 'section__title' }, t('reco.statsTitle')),
        h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t('reco.statsNote')),
        rows.length ? h('div', { class: 'reco-scores__table' },
            h('div', { class: 'reco-scores__row reco-scores__row--head' }, h('span', null, t('reco.colSource')), h('span', null, t('reco.colPlayed')), h('span', null, t('reco.colKept')), h('span', null, t('reco.colSkipped')), h('span', { title: t('reco.rate.up') }, icon('more', { size: 14 })), h('span', { title: t('reco.rate.down') }, icon('less', { size: 14 })), h('span', null, t('reco.colWeight'))),
            ...rows.sort((x, y) => y[1].factor - x[1].factor).map(([src, c]) => h('div', { class: 'reco-scores__row' },
                h('span', null, recoSourceLabel(src)), h('span', null, String(c.played)), h('span', null, pct(c)), h('span', null, String(c.skipped)),
                h('span', null, String(c.up)), h('span', null, String(c.down)), h('span', null, '×' + c.factor.toFixed(2))))) : h('p', { class: 'muted' }, t('reco.statsEmpty')));
}

export async function viewStats({ library, go, kaona, book = null }) {
    // The account's tab: the Historique Kaona, Last.fm as a fallback (stats-lastfm.js, listen-source.js).
    const withLastfm = !!(kaona && kaona.isSignedIn() && kaona.kind !== 'mock' && hasAccountStats(kaona));
    let tab = 'lastfm';
    try { tab = localStorage.getItem(STATS_TAB_KEY) || 'lastfm'; } catch { /* private mode */ }
    if (!withLastfm) tab = 'kaona';
    const body = h('div');
    const tabs = withLastfm ? h('div', { class: 'lf-tabs', role: 'tablist' },
        [['lastfm', t('views.stats.tabHistory')], ['kaona', t('views.stats.tabKaona')]].map(([k, label]) => h('button', {
            class: 'lf-tab' + (k === tab ? ' is-on' : ''), role: 'tab', 'aria-selected': k === tab ? 'true' : 'false',
            onclick: async (e) => {
                tab = k;
                try { localStorage.setItem(STATS_TAB_KEY, k); } catch { /* private mode */ }
                for (const b of e.currentTarget.parentNode.children) { b.classList.toggle('is-on', b === e.currentTarget); b.setAttribute('aria-selected', b === e.currentTarget ? 'true' : 'false'); }
                await show();
            },
        }, label))) : null;
    async function show() {
        body.replaceChildren(tab === 'lastfm' ? lastfmStats({ kaona, library, go, fallback: () => kaonaStats({ library }) }) : await kaonaStats({ library }));
    }
    await show();
    return page(t('common.stats'), null, await reportSection({ library }), tabs, body, recoScores(book));
}

const STATS_PERIOD_KEY = 'kaona:stats-period';
async function kaonaStats({ library }) {
    let period = 'all';
    try { period = localStorage.getItem(STATS_PERIOD_KEY) || 'all'; } catch { /* private mode */ }
    const wrap = h('div');
    async function render() {
        const s = await library.stats({ period });
        const periodBar = h('div', { class: 'lf-chips', role: 'tablist', 'aria-label': tx('topView.period') },
            statsPeriods().map(([k, label]) => h('button', {
                class: 'lf-chip' + (k === period ? ' is-on' : ''), role: 'tab', 'aria-selected': k === period ? 'true' : 'false',
                onclick: () => { period = k; try { localStorage.setItem(STATS_PERIOD_KEY, k); } catch { /* private mode */ } render(); },
            }, label)));
        if (!s.plays) {
            wrap.replaceChildren(periodBar, empty(tx('views.stats.emptyPeriod'), tx('views.stats.emptySub')));
            return;
        }
        const maxWeek = Math.max(1, ...s.weekly.map((w) => w.ms));
        const maxHour = Math.max(1, ...s.hours);
        const maxWeekday = Math.max(1, ...(s.weekdays || [1]));
        const weekLabel = (ts) => new Date(ts).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
        const days = weekdayLabels();
        const bars = (items, max, label, title) => h('div', { class: 'bars', role: 'img', 'aria-label': title },
            items.map((it) => h('div', { class: 'bar', title: it.title },
                h('div', { class: 'bar__fill', style: { height: `${Math.max(2, Math.round((it.v / max) * 100))}%` } }),
                h('span', { class: 'bar__label' }, label(it)))));
        const trackRow = (t, i) => h('div', { class: 'stat-row' },
            h('span', { class: 'stat-row__n' }, String(i + 1)),
            h('span', { class: 'stat-row__main' }, t.albumKey && library.albumById(t.albumKey) ? h('a', { href: '#/album/' + encodeURIComponent(t.albumKey) }, t.title) : t.title, h('small', null, t.artist || '')),
            h('span', { class: 'stat-row__v' }, `${t.plays} × · ${fmtHours(t.ms)}`));
        wrap.replaceChildren(...[
            periodBar,
            h('div', { class: 'stat-grid' },
                h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, String(s.plays)), h('div', { class: 'stat__k' }, tx('views.stats.plays', { n: s.plays }))),
                h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, fmtHours(s.totalMs)), h('div', { class: 'stat__k' }, tx('views.stats.ofMusic'))),
                h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, String(s.streak)), h('div', { class: 'stat__k' }, tx('views.stats.streak', { n: s.streak }) + (s.bestStreak > s.streak ? ' ' + tx('views.stats.record', { n: s.bestStreak }) : ''))),
                h('div', { class: 'stat' }, h('div', { class: 'stat__v' }, s.since ? new Date(s.since).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric' }) : '—'), h('div', { class: 'stat__k' }, tx('views.stats.since')))),
            h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, tx('views.stats.weeks')),
                bars(s.weekly.map((w) => ({ v: w.ms, title: tx('views.stats.weekOf', { date: weekLabel(w.start), time: fmtHours(w.ms) }), start: w.start })), maxWeek, (it) => (it.start === s.weekly[s.weekly.length - 1].start ? tx('views.stats.thisWeek') : weekLabel(it.start)), tx('views.stats.hoursPerWeek'))),
            h('div', { class: 'stat-cols' },
                h('div', { class: 'section' },
                    h('h2', { class: 'section__title' }, tx('views.stats.hoursOfDay')),
                    bars(s.hours.map((ms, hr) => ({ v: ms, title: tx('views.stats.hourTitle', { h: hr, time: fmtHours(ms) }), hr })), maxHour, (it) => (it.hr % 6 === 0 ? tx('views.stats.hour', { h: it.hr }) : ''), tx('views.stats.perHour'))),
                s.weekdays ? h('div', { class: 'section' },
                    h('h2', { class: 'section__title' }, tx('views.stats.weekdays')),
                    bars(s.weekdays.map((ms, d) => ({ v: ms, title: tx('views.stats.weekdayTitle', { day: days[d], time: fmtHours(ms) }), day: days[d] })), maxWeekday, (it) => it.day, tx('views.stats.perWeekday'))) : null),
            h('div', { class: 'stat-cols' },
                h('div', { class: 'section' },
                    h('h2', { class: 'section__title' }, tx('views.stats.topTracks')),
                    ...s.topTracks.map(trackRow)),
                h('div', { class: 'section' },
                    h('h2', { class: 'section__title' }, tx('common.artists')),
                    ...s.topArtists.map((a, i) => h('div', { class: 'stat-row' }, h('span', { class: 'stat-row__n' }, String(i + 1)), h('span', { class: 'stat-row__main' }, a.name), h('span', { class: 'stat-row__v' }, fmtHours(a.ms)))),
                    s.topAlbums.length ? h('h2', { class: 'section__title', style: { marginTop: '18px' } }, tx('common.albums')) : null,
                    ...s.topAlbums.map((a, i) => h('div', { class: 'stat-row' }, h('span', { class: 'stat-row__n' }, String(i + 1)), h('span', { class: 'stat-row__main' }, library.albumById(a.key) ? h('a', { href: '#/album/' + encodeURIComponent(a.key) }, a.title) : a.title, h('small', null, a.artist)), h('span', { class: 'stat-row__v' }, fmtHours(a.ms)))),
                    s.sources && s.sources.length ? h('h2', { class: 'section__title', style: { marginTop: '18px' } }, tx('views.stats.sources')) : null,
                    ...(s.sources || []).map((src, i) => h('div', { class: 'stat-row' }, h('span', { class: 'stat-row__n' }, String(i + 1)), h('span', { class: 'stat-row__main' }, src.label || src.key), h('span', { class: 'stat-row__v' }, `${src.plays} × · ${fmtHours(src.ms)}`))))),
            s.lastYear.length ? h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, tx('views.stats.lastYear')),
                ...s.lastYear.map(trackRow)) : null].filter(Boolean));
    }
    await render();
    return wrap;
}

// Smart downloads (offline-keep.js): the most played titles and today's mix,
// kept on the device by themselves, within the room given to them.
async function smartBox({ offlineKeeper, allKept, toast, rerender }) {
    if (!offlineKeeper || typeof offlineKeeper.capGb !== 'function') return null;
    const cap = await offlineKeeper.capGb();
    const box = (id, label, sub) => h('label', { class: 'check offline-smart__row' },
        h('input', { type: 'checkbox', checked: allKept.includes(id), onchange: async (e) => {
            await offlineKeeper.setKept(id, !!e.target.checked);
            toast(e.target.checked ? t('views.smart.onToast') : t('views.smart.offToast'));
            offlineKeeper.sync().catch(() => {});
            rerender();
        } }),
        h('span', null, label, h('small', null, sub)));
    return h('section', { class: 'offline-kept offline-smart' },
        h('div', { class: 'offline-kept__title' }, t('views.smart.title')),
        box(OFFLINE_TOP, t('views.smart.top'), t('views.smart.topSub')),
        box(OFFLINE_MIX, t('views.smart.mix'), t('views.smart.mixSub')),
        h('div', { class: 'offline-kept__row' },
            h('span', null, t('views.smart.cap')),
            headSelect(String(cap), [1, 2, 5, 10, 20, 50].map((n) => [String(n), t('views.offlinePage.gb', { n })]), t('views.smart.capAria'), async (v) => {
                await offlineKeeper.setCapGb(Number(v));
                toast(t('common.saved'));
                offlineKeeper.sync().catch(() => {});
            })));
}

// What is on the device: playable with no network. By album (A to Z, or the
// heaviest first, to make room), or every title by date; a search among
// them; what is kept up to date by itself (offline-keep.js); a way to take
// a title, an album or everything off the device (the server keeps them).
// The search and the order stay when the page repaints (a title removed).
const offlineView = { text: '', sort: 'album' };
const offlineSize = (b) => (b >= 1e9 ? t('views.offlinePage.gb', { n: (b / 1e9).toLocaleString(dateLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }) : t('views.offlinePage.mb', { n: Math.max(1, Math.round(b / 1e6)) }));
export async function viewOffline(args) {
    return withTracksTabs(await viewOffline0(args), 'offline', args);
}
async function viewOffline0({ library, player, toast, go, offlineKeeper = null, rerender = () => {} }) {
    if (!library.canDownload) return page(t('common.downloaded'), null, empty(t('views.offlinePage.noBrowser'), t('views.offlinePage.noBrowserSub')));
    const all = library.offlineTracks().sort((a, b) => byText(a.artist, b.artist) || byText(a.album, b.album) || (a.discNo || 1) - (b.discNo || 1) || (a.trackNo || 0) - (b.trackNo || 0));
    const usage = await library.offlineUsage();
    const info = (tr) => library.offlineInfo(tr.id) || {};
    const ids = all.map((tr) => tr.id);
    const ctx = { key: 'offline', title: t('common.downloaded') };
    const gone = (n) => toast(t('views.offlinePage.removedFromDevice', { n }));
    // « Tout lire » alone at the top (Lucas, 21 Nov.: no « Aléatoire » here); « Tout retirer » is a quiet word at the
    // right end of the list's tools, over the rows' own « Retirer ».
    const actions = all.length ? [
        h('button', { class: 'btn btn--primary', disabled: !player, onclick: () => player.playTracks(ids, 0, ctx.key, ctx.title) }, icon('play', { size: 15 }), t('views.playAll')),
    ] : null;
    const removeAll = h('button', { type: 'button', class: 'offline-removeall', onclick: async () => { if (!await askConfirm(t('views.offlineSet.removeAllConfirm', { n: all.length }), { ok: t('common.remove'), danger: true, light: true })) return; gone(await library.removeOffline(ids)); } }, t('views.offlinePage.removeAll'));
    if (!all.length) {
        const allKept0 = offlineKeeper ? await offlineKeeper.kept() : [];
        return pageWith(t('common.downloaded'), null, null, await smartBox({ offlineKeeper, allKept: allKept0, toast, rerender }), h('div', { class: 'empty' },
            h('strong', null, t('views.playlist.nothingHere')),
            h('p', { style: { margin: '0 0 14px' } }, t('views.offlinePage.emptySub')),
            h('button', { class: 'btn btn--primary', onclick: () => go('/library?f=playlists') }, t('views.offlinePage.seePlaylists'))));
    }

    // The playlists kept up to date by themselves.
    const allKept = offlineKeeper ? await offlineKeeper.kept() : [];
    const kept = allKept.filter((id) => id !== OFFLINE_TOP && id !== OFFLINE_MIX);
    const keptName = (id) => {
        if (id === OFFLINE_LIKED) return t('common.liked');
        const p = id.startsWith('splaylist:') ? library.serverPlaylistById(id) : library.playlistById(id);
        return p ? p.title || p.name || 'Playlist' : 'Playlist';
    };
    const keptBox = kept.length ? h('section', { class: 'offline-kept' },
        h('div', { class: 'offline-kept__title' }, t('views.offlinePage.keptTitle')),
        ...kept.map((id) => h('div', { class: 'offline-kept__row' },
            h('span', null, '⤓ ' + keptName(id)),
            h('button', { class: 'btn btn--mini', onclick: async () => { await offlineKeeper.setKept(id, false); toast(t('views.offlinePage.unfollowedToast')); rerender(); } }, t('views.offlineSet.unfollow'))))) : null;

    let { sort, text } = offlineView;
    const listEl = h('div', { class: 'offline-groups' });
    const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const removeBtn = (tr) => miniBtn(t('common.remove'), t('views.offlinePage.removeTitle'), async () => gone(await library.removeOffline([tr.id])));

    // One section per album: its cover, its titles and what they weigh, and a
    // way to take the whole album off the device.
    function section(list) {
        const first = list[0];
        const gids = list.map((tr) => tr.id);
        const bytes = list.reduce((s, tr) => s + (info(tr).size || 0), 0);
        return h('section', { class: 'offline-group' },
            h('div', { class: 'offline-group__head' },
                art(thumb(first.cover || '', 168), { cls: 'offline-group__art', alt: '' }),
                h('div', { class: 'offline-group__txt' },
                    h('div', { class: 'offline-group__title' }, first.album || t('views.offlinePage.singles')),
                    h('div', { class: 'offline-group__sub' }, [first.albumArtist || first.artist || '', t('common.trackCount', { n: list.length }), bytes ? offlineSize(bytes) : ''].filter(Boolean).join(' · '))),
                h('button', { class: 'btn btn--mini', 'aria-label': t('views.play'), disabled: !player, onclick: () => player.playTracks(gids, 0, ctx.key, first.album || ctx.title) }, icon('play', { size: 14 })),
                h('button', { class: 'btn btn--mini btn--danger', onclick: async () => { if (await askConfirm(t('views.offlinePage.removeGroupConfirm', { title: first.album || t('views.offlinePage.theseSongs') }))) gone(await library.removeOffline(gids)); } }, t('common.remove'))),
            trackRows({ tracks: list, ctx: { key: ctx.key, title: first.album || ctx.title }, library, player, toast, showAlbum: false, extra: removeBtn }));
    }
    function draw() {
        const needle = fold(text.trim());
        const shown = needle ? all.filter((tr) => fold(`${tr.title} ${tr.artist} ${tr.album}`).includes(needle)) : all;
        if (!shown.length) { listEl.replaceChildren(empty(t('views.offlinePage.noMatch'), t('views.offlinePage.noMatchSub'))); return; }
        if (sort === 'recent') {
            const list = [...shown].sort((a, b) => (info(b).addedAt || 0) - (info(a).addedAt || 0));
            listEl.replaceChildren(trackRows({ tracks: list, ctx, library, player, toast, covers: true, extra: removeBtn }));
            return;
        }
        const groups = new Map();
        for (const tr of shown) {
            const key = tr.albumKey || 'single:' + (tr.artist || '');
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(tr);
        }
        let lists = [...groups.values()];
        if (sort === 'size') {
            const weight = (l) => l.reduce((s, tr) => s + (info(tr).size || 0), 0);
            lists = lists.sort((a, b) => weight(b) - weight(a));
        }
        listEl.replaceChildren(...lists.map(section));
    }
    const chips = h('div', { class: 'chips offline-sorts' }, [['album', t('common.albums')], ['size', t('views.offlinePage.sortSize')], ['recent', t('views.sort.added')]].map(([k, label]) => h('button', {
        class: 'chip' + (sort === k ? ' is-on' : ''),
        onclick: (e) => { sort = offlineView.sort = k; for (const c of chips.children) c.classList.toggle('is-on', c === e.currentTarget); draw(); },
    }, label)));
    const search = h('input', { type: 'search', class: 'offline-search', placeholder: t('views.offlinePage.searchPlaceholder'), 'aria-label': t('views.offlinePage.searchPlaceholder'), value: text, oninput: (e) => { text = offlineView.text = e.target.value; draw(); } });
    draw();
    // The mode itself, here too: only these titles everywhere in Kaona.
    const mode = h('label', { class: 'check offline-mode' },
        h('input', { type: 'checkbox', checked: library.offlineMode === 'on', onchange: async (e) => {
            await library.setOfflineMode(e.target.checked ? 'on' : 'auto');
            toast(e.target.checked ? t('views.offlineSet.modeOn') : (library.offlineNow ? t('app.offline.stillOffline') : t('views.offlineSet.backOnline')));
        } }),
        t('views.offlinePage.modeLabel'));
    return pageWith(t('common.downloaded'), `${t('common.trackCount', { n: all.length })} · ${offlineSize(usage.bytes)}`, actions,
        mode, await smartBox({ offlineKeeper, allKept, toast, rerender }), keptBox, h('div', { class: 'offline-tools' }, search, h('div', { class: 'offline-tools__row' }, chips, removeAll)), listEl);
}

// « Titres likés »: no « Aléatoire » nor « Télécharger » at the top (Lucas, 20 Nov.: too many songs; shuffle is in the
// bar), the heart of each row beside its duration (playlist-glass.css, .list--liked).
function likedRows(args) {
    const list = trackRows(args);
    list.classList.add('list--liked');
    return list;
}

export function viewLiked({ library, player, toast }) {
    const tracks = library.likedTracks();
    return pageWith(t('common.liked'), tracks.length ? `${tracks.length}` : null, null,
        tracks.length ? likedRows({ tracks, ctx: { key: 'liked', title: t('common.liked') }, library, player, toast, covers: true })
            : empty(t('views.liked.empty'), t('views.liked.emptySub')));
}

/// « Loved »: the songs liked on every platform (library.likedEverywhere), the newest first, on a page laid out as any
/// playlist's (viewPlaylist): its picture, how many songs and how long, played, shuffled, a radio of it, « Modifier ».
export async function viewKaonaPlaylist({ library, player, go, toast, rerender, db = null }) {
    const shellCtx = arguments[0];
    setPlaylistShell(shellCtx);
    const title = t('common.liked');
    // The list kept in memory at once (library.js likedEverywhere); the page is drawn again when the
    // one made behind differs.
    const kept = typeof library.likedEverywhereKept === 'function' ? library.likedEverywhereKept() : null;
    const tracks = typeof library.likedEverywhere === 'function' ? await library.likedEverywhere().catch(() => library.likedTracks()) : library.likedTracks();
    if (kept && rerender && typeof library.onChange === 'function') {
        const off = library.onChange((what) => { if (what !== 'liked-everywhere') return; off(); if (/^#\/liked/.test(location.hash)) rerender(); });
        setTimeout(off, 120000);
    }
    // A strict account's Spotify likes stay in the Spotify section: the page says so.
    const apart = typeof library.spotifyStrictNow === 'function' && library.spotifyStrictNow();
    const ids = tracks.filter((x) => !x.unavailable && x.access !== 'blocked').map((x) => x.id);
    const armAll = () => { if (typeof library.armNamed === 'function') for (const x of ids) if (String(x).startsWith('named:')) library.armNamed(x); };
    const total = tracks.reduce((s, x) => s + (x.durationMs || 0), 0);
    const own = playlistArt(library, LOVED_ID);
    const description = playlistDescription(LOVED_ID);
    const playAll = (o) => { armAll(); player.playTracks(ids, 0, 'liked', title, o); };
    const edit = () => openPlaylistEditor({ id: LOVED_ID, library, toast });
    const radioOf = () => radioPlaylist(LOVED_ID, shellCtx);
    const more = () => openActionSheet({
        cover: own || null, title, sub: 'Playlist',
        items: [
            player && ids.length && { icon: '↳', label: tx('views.playNext'), onclick: () => { player.playNext(ids); toast(tx('views.playlist.playsNext')); } },
            player && ids.length && { icon: '≡', label: tx('views.addToQueue'), onclick: () => { player.addToQueue(ids); queueGesture(); toast(tx('views.addedToQueue')); } },
            ids.length && { iconHtml: svgOf('radio'), label: tx('views.playlist.radio'), sub: tx('views.playlist.radioSub'), onclick: radioOf },
            { iconHtml: svgOf('pencil'), label: tx('views.plEdit.button'), onclick: edit },
        ].filter(Boolean),
    });
    const can = !!player && ids.length > 0;
    const pageEl = h('div', { class: 'page page--album page--playlist page--loved' },
        h('div', { class: 'hero' },
            lovedArt({ cls: 'hero__art', size: 72, px: 600, own }),
            h('div', null,
                h('div', { class: 'hero__kind' }, 'Playlist'),
                h('h1', { class: 'hero__title' }, title),
                description ? h('p', { class: 'hero__desc pl-desc' }, description) : null,
                h('div', { class: 'hero__sub' }, t('common.trackCount', { n: tracks.length }) + (total ? ' · ' + fmtDuration(total) : ''), apart ? h('small', { class: 'hero__apart' }, t('views.kaonaPlaylist.emptySubApart')) : null),
                h('div', { class: 'hero__actions' },
                    h('button', { class: 'btn btn--primary hero__play', 'aria-label': t('views.play'), title: t('views.play'), disabled: !can, onclick: () => playAll() }, icon('play', { size: 15 }), t('views.play')),
                    h('button', { class: 'btn hero__mix', 'aria-label': t('views.shufflePlay'), title: t('views.shufflePlay'), disabled: !can, onclick: () => playAll({ shuffle: true, random: true }) }, lineIcon('shuffle', 21), h('span', { class: 'hero__label' }, t('common.shuffle'))),
                    ids.length ? h('button', { class: 'btn hero__wide', title: t('views.plRadio.title'), onclick: radioOf }, t('views.playlist.radioBtn')) : null,
                    h('button', { class: 'btn btn--ico hero__wide', onclick: edit }, lineIcon('edit', 16), h('span', null, t('views.plEdit.button'))),
                    h('button', { class: 'hero__icon hero__more', 'aria-label': t('views.moreActions'), title: t('views.moreActions'), onclick: more }, dotsIcon())))),
        tracks.length ? likedRows({
            tracks, ctx: { key: 'liked', title }, library, player, toast, covers: true,
            // More than the queue and the playlists on a song: its radio, and the songs like it.
            // Suppr on the songs selected: out of « Loved », with a way back.
            onDelete: (list) => {
                const gone = list.filter((x) => library.isLiked(x.id));
                if (!gone.length) return;
                for (const x of gone) library.toggleLike(x.id);
                rerender();
                toast(t('multi.unloved', { n: gone.length, name: t('common.liked') }), 8000, { label: t('albumMenu.undo'), onclick: () => { for (const x of gone.reverse()) if (!library.isLiked(x.id)) library.toggleLike(x.id); rerender(); } });
            },
            extra: (track) => (strictTrack(track) ? null : [
                miniBtn(t('views.playlist.radioBtn'), t('mobile.sheet.radio'), () => { const r = shellCtx.radio; if (r) { if (r.open) r.open(track); else r.track(track); } }),
                miniBtn(t('row.similar'), t('mobile.sheet.similar'), () => go('/similar/' + encodeURIComponent(track.id))),
            ]),
        }) : empty(t('views.kaonaPlaylist.empty'), t(apart ? 'views.kaonaPlaylist.emptySubApart' : 'views.kaonaPlaylist.emptySub')));
    if (own) tintFromCover(pageEl, own);
    return pageEl;
}

// Récents (#/recent) is now Historique, by day: history-view.js.

// A horizontal shortcut of the home grid: cover on the left, title beside it.
// A song of Home's grid, tapped (Lucas, 8 nov.: « ça se lance avec un
// délai »). What was slow: the tile said nothing until the player answered,
// a song known by its name only (named:, another device's listen) was not
// armed as a row's is (trackRows), so its search stopped before the steps
// that find it and the player waited for its error to search again, and a
// song this session had not loaded yet made playTracks refuse it, silently.
// Now: the tile lights up and the phone ticks at once, the song is armed and
// asked for straight away; only one not loaded waits for the library.
function playTile(e, id, { library, player }) {
    if (!player || !id) return;
    haptic();
    const el = e && e.currentTarget;
    if (el && el.classList) {
        el.dataset.trackId = id; // app.js markPlaying keeps it lit while it plays
        for (const x of document.querySelectorAll('.tile.is-playing')) x.classList.remove('is-playing');
        el.classList.add('is-playing');
    }
    if (library && typeof library.armNamed === 'function') library.armNamed(id);
    const go = () => player.playTracks([id], 0, 'recent', tx('common.recent'));
    if (go() === false && library && typeof library.playerTrack === 'function') library.playerTrack(id).then((t) => { if (t) go(); }).catch(() => {});
}

function tile({ cover, covers = null, title, sub, onclick, icon, lookup = null, key = '' }) {
    const size = onSheet() ? 400 : 168;
    const pic = icon ? h('span', { class: 'tile__art tile__art--icon', 'aria-hidden': 'true' }, icon) : covers ? mosaic(covers, { cls: 'tile__art', size }) : art(thumb(cover, size), { cls: 'tile__art', alt: '' });
    // No cover known: one looked for (a public catalogue), shown once found.
    if (!icon && !cover && !covers && lookup) lookup().then((url) => { if (url && pic.parentNode) pic.replaceWith(art(url, { cls: 'tile__art', alt: '' })); }).catch(() => {});
    return h('button', { class: 'tile', title, onclick, ...(key ? { 'data-home-item': key, 'data-home-label': title } : {}) },
        pic,
        h('span', { class: 'tile__txt' },
            h('span', { class: 'tile__title', dir: 'auto' }, title),
            sub ? h('span', { class: 'tile__sub', dir: 'auto' }, sub) : null));
}

// What Home shows: everything, or one kind. On a phone: chips under the
// carousel (homeKindChips), or in the top bar where there is none (app.js).
export const homeKinds = () => [['', t('common.all')], ['playlists', t('common.playlists')], ['albums', t('common.albums')], ['artists', t('common.artists')]];
function homeKindChips(kind, go) {
    return h('div', { class: 'home-kinds', role: 'tablist' }, homeKinds().map(([k, label]) => h('button', {
        type: 'button', class: 'chip' + (kind === k ? ' is-on' : ''), role: 'tab', 'aria-selected': String(kind === k),
        onclick: () => { haptic(); go(k ? '/home?k=' + k : '/home'); },
    }, label)));
}
// A phone's Home opens on the carousel, as wide as the screen and from its
// very top (Lucas, 12 Nov., as Kaona Video's): no top bar there, app.js draws
// none (and the outline of the page waits in that shape). Not offline (the
// mixes need the network), not on one kind, not on an empty library.
// Home on a phone with nothing in the library yet (no album, no local song, no playlist, no server still
// answering): no carousel and nothing for the chips to filter. Its top bar is then the carousel's bare one,
// « Musique | Vidéo » and the profile round (app.js), not chips under the pill (Lucas, 24 Nov.).
export function homeIsEmpty({ platform, library }, kind = '') {
    if (kind || !platform || !platform.mobile || !library || library.offlineNow || library.loadingServers) return false;
    return !(library.albums().length || library.localCount() || library.playlistGroups().length);
}

export function homeHasHero({ platform, library }, kind = '') {
    // The carousel hidden (« Masquer de l'accueil », 8 Dec.): the bar keeps its chips from the first frame.
    if (typeof window !== 'undefined' && window.__kaonaHeroHidden) return false;
    if (kind || !platform || !platform.mobile || !library || library.offlineNow) return false;
    if (typeof matchMedia !== 'function' || !matchMedia('(max-width: 860px)').matches) return false;
    return !!(library.albums().length || library.localCount() || library.playlistGroups().length);
}

// Home: what was played lately, as a two-column grid of shortcuts (albums
// and tracks, latest first, each once), the favorites first. More sections
// will come below it as Kaona grows (rooms, streaming services, stats).
export async function viewHome({ library, player, go, platform, kaona, db, rerender, radio = null, recent = null, toast = null, prepared = null }, only = '') {
    setPlaylistShell(arguments[0]);
    // The chips of the phone's top bar: everything, or one kind (the
    // library's Artistes chip shows the same grid: `only`).
    const kind = only || new URLSearchParams(location.hash.split('?')[1] || '').get('k') || '';
    const off = !!library.offlineNow;
    const homeHidden = await loadHomeHidden(db);
    const artistPins = await mixPins(db);
    // The right click on Home, and on all of « Pour toi ».
    const withHideMenu = (page) => homeHideMenu(page, {
        db, rerender,
        // A playlist: the same menu as in the side bar, its steps up and down included when its row is there.
        playlistMenu: async (id, at, items) => {
            const moves = onSheet() ? await import('./playlists-sidebar.js').then((m) => m.movesFor(id)).catch(() => null) : null;
            openPlaylistMenu(id, pointerFine() ? at : null, undefined, { moves, shelf: true, more: items.map((x) => ({ iconHtml: svgOf('hidden'), ...x })) }).catch(() => {});
        },
        cardItems: (card) => mixCardItems(card, { library, db, rerender }),
        labels: { hideItem: (name) => t('views.home.hideItem', { name }), hideSection: (name) => t('views.home.hideSection', { name }) },
        openMenu: (at, items) => openActionSheet({ cover: null, title: '', at: pointerFine() ? at : null, className: 'asheet--plmenu', items: items.map((x) => ({ iconHtml: svgOf('hidden'), ...x })) }),
    });
    // Read by homeHasHero (the phone's bar) and desk-layout.js (the computer's carousel), before either decides.
    if (typeof window !== 'undefined') window.__kaonaHeroHidden = homeHidden.sections.has('hero');
    if (!library.albums().length && !library.localCount() && !library.playlistGroups().length) {
        return h('div', { class: 'page' }, off
            ? empty(t('common.offline'), t('views.home.offlineEmpty'))
            : emptyLibrary(go, platform, library));
    }
    // Offline: only what plays from the device.
    const plays = (await library.recentPlays(120)).filter((p) => !off || library.isPlayable(p.track));
    // Every playlist (Kaona, servers, Spotify, SoundCloud), pinned first, then
    // the ones played lately (library-playlists.js).
    const pls = await loadPlaylistState({ library, db, me: (kaona && kaona.me && kaona.me() || {}).handle });
    // « Titres likés » stays first, the pinned ones right after it (Lucas, 22 Nov.: « ça devrait se passer juste
    // après »).
    const pinnedFirst = (list) => {
        const liked = list.filter((e) => e.liked && !e.after && !pls.pinned.includes(e.id));
        const pins = pls.pinned.map((id) => list.find((e) => e.id === id)).filter(Boolean);
        return [...liked, ...pins, ...list.filter((e) => !pls.pinned.includes(e.id) && !liked.includes(e))];
    };
    const folderName = new Map(namedFolders(pls.entries, platform && platform.mobile ? await folderNamesOf(db) : {}, library).map((f) => [f.key, f.name]));
    const entryCard = (e) => h('button', { class: 'card', onclick: () => go(e.route), 'data-home-item': e.route, 'data-home-label': e.title },
        e.liked ? lovedArt({ cls: 'card__art', size: 40, own: e.cover || '' }) : e.cover ? art(thumb(e.cover, 400), { alt: e.title }) : e.covers ? mosaic(e.covers, { size: 400 }) : h('div', { class: 'card__art art--empty card__art--playlist', 'aria-hidden': 'true' }, e.icon || sourceIcon(e.source.kind)),
        h('div', { class: 'card__title', dir: 'auto' }, e.title),
        h('div', { class: 'card__sub' }, [e.source.kind === 'kaona' ? 'Playlist' : folderName.get(e.source.key) || e.source.name, t('common.trackCount', { n: e.count })].join(' · ')));
    const hiddenKeys = new Set((await db.settings.get('library:hidden', [])) || []);
    // The sixteen cards the shelf shows, not one per playlist (ninety, each with its four covers).
    // Two full rows on a computer, whatever its width (homeShelf, rows): up to 40 kept for it.
    // In his own order (Lucas, 17 Nov.): the menu's, Spotify's until he drags them (library.js inKaonaOrder).
    const playlistCards = pinnedFirst(pls.entries.slice()).filter((e) => !hiddenKeys.has('pl:' + e.id) && !hiddenKeys.has('folder:' + e.source.key)).slice(0, 40).map(entryCard);
    // Albums: the ones played lately first.
    const albumsByPlay = () => {
        const order = [];
        for (const p of plays) if (p.track.albumKey && !order.includes(p.track.albumKey)) order.push(p.track.albumKey);
        const played = order.map((k) => library.albumById(k)).filter(Boolean);
        return [...played, ...library.albums().filter((a) => !order.includes(a.id))];
    };
    // « Pour toi », all of it (its « Tout voir », Lucas, 17 Nov.).
    if (kind === 'foryou') {
        const cards = radio && !off ? forYouCards({ library, radio, kaona, go, db, prepared, plays, hidden: homeHidden.artists, pins: artistPins, platform }) : [];
        return withHideMenu(h('div', { class: 'page page--home' },
            h('h2', { class: 'section__title' }, t('views.home.forYou')),
            cards.length ? h('div', { class: 'grid grid--cols ' + (phone.matches ? 'grid--cols-2' : 'grid--cols-4') }, cards) : empty(t('views.nothingYet'), '')));
    }
    if (kind) {
        // One kind: its order and how many columns (kept per kind).
        const SORTS_OF = {
            playlists: [['recent', t('common.recent')], ['added', t('views.home.sortAddedF')], ['alpha', t('views.home.sortAlpha')], ['creator', t('views.home.sortCreator')], ['custom', t('views.home.sortCustom')]],
            albums: [['recent', t('views.home.recentlyPlayed')], ['added', t('views.sort.added')], ['alpha', t('views.home.sortAlpha')], ['artist', t('views.rows.artist')], ['year', t('views.albums.sortYearDesc')]],
            artists: [['played', t('views.home.sortMostPlayed')], ['recent', t('views.home.recentlyPlayed')], ['alpha', t('views.home.sortAlpha')], ['size', t('views.sort.trackCount')]],
        };
        const sorts = SORTS_OF[kind] || [];
        // Playlists: his own order unless he chose another (Lucas, 17 Nov.).
        const sort = (await db.settings.get('home:sort:' + kind, kind === 'playlists' ? 'custom' : sorts[0] && sorts[0][0])) || 'recent';
        const cols = Number(await db.settings.get('home:cols:' + kind, kind === 'artists' ? 3 : 2)) || 2;
        const fold = (x) => String(x || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const az = (a, b) => fold(a).localeCompare(fold(b), 'fr');
        let cards = [];
        if (kind === 'playlists') {
            cards = (sort === 'recent' ? pinnedFirst(sortEntries(pls.entries, 'recent', pls)) : sort === 'custom' ? pinnedFirst(pls.entries.slice()) : sortEntries(pls.entries, sort, pls)).map(entryCard);
        } else if (kind === 'albums') {
            let list = albumsByPlay();
            if (sort === 'added') list = [...library.albums()].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
            else if (sort === 'alpha') list = [...library.albums()].sort((a, b) => az(a.title, b.title));
            else if (sort === 'artist') list = [...library.albums()].sort((a, b) => az(a.artist, b.artist) || (a.year || 0) - (b.year || 0));
            else if (sort === 'year') list = [...library.albums()].sort((a, b) => (b.year || 0) - (a.year || 0) || az(a.title, b.title));
            cards = list.slice(0, 600).map((a) => albumCard(a, go, library));
        } else if (kind === 'artists') {
            let list = topArtists(library, plays, 1000);
            if (sort === 'played') {
                // Listens of all time: Last.fm's (his whole history), then Kaona's log.
                const count = new Map();
                try { for (const a of ((await kaona.lastfmStats({ period: 'overall' })) || {}).artists || []) count.set(fold(a.name), (a.playcount || 0) * 1000); } catch { /* no Last.fm */ }
                try { for (const p of await library.recentPlays(2000)) { const k = fold(p.track.artist); count.set(k, (count.get(k) || 0) + 1); } } catch { /* no log */ }
                list = [...list].sort((a, b) => (count.get(fold(b.name)) || 0) - (count.get(fold(a.name)) || 0) || az(a.name, b.name));
            } else if (sort === 'alpha') list = [...list].sort((a, b) => az(a.name, b.name));
            else if (sort === 'size') list = [...list].sort((a, b) => b.trackCount - a.trackCount);
            cards = list.map((a) => artistCard(a, go));
        }
        const label = (sorts.find(([k]) => k === sort) || sorts[0] || ['', ''])[1];
        const bar = h('div', { class: 'home-bar' },
            h('button', { type: 'button', class: 'lib-sort', onclick: () => openActionSheet({
                cover: null, title: t('views.home.sortTitle'),
                items: sorts.map(([k, l]) => ({ icon: '', iconHtml: k === sort ? iconHtml('check') : '', label: l, active: k === sort, onclick: async () => { await db.settings.set('home:sort:' + kind, k); rerender(); } })),
            }) }, h('span', { 'aria-hidden': 'true' }, '⇅ '), label),
            h('button', { type: 'button', class: 'home-cols', 'aria-label': t('views.home.cols', { n: cols }), onclick: async () => { await db.settings.set('home:cols:' + kind, cols >= 4 ? 2 : cols + 1); rerender(); } },
                h('span', { class: 'home-cols__ico', 'aria-hidden': 'true' }, ...Array.from({ length: cols }, () => h('i'))), `${cols}`));
        return h('div', { class: 'page page--home' }, bar,
            cards.length ? h('div', { class: `grid grid--cols grid--cols-${cols}` + (kind === 'artists' ? ' grid--artists' : '') }, cards)
                : empty(kind === 'playlists' ? t('views.home.noPlaylists') : t('views.nothingYet'), kind === 'playlists' ? t('views.home.noPlaylistsSub') : ''));
    }
    const tiles = [];
    // Ten on a phone (two columns), eight on a wide screen (Lucas, 6 Nov.: more of the playlists played).
    const GRID_SHOWN = typeof matchMedia === 'function' && matchMedia('(max-width: 860px)').matches ? 10 : deskTop() ? 24 : 8;
    // Enough read for the tiles hidden on the home page (« Masquer de l'accueil », 8 Dec.) to be taken out after.
    const GRID = GRID_SHOWN + Math.min(homeHidden.items.size, 24);
    // The likes, always first (Lucas, 3 Nov.), as a playlist.
    const liked = library.likedTracks().length;
    tiles.push(tile({ icon: '♥\uFE0E', title: t('common.liked'), sub: liked ? t('common.trackCount', { n: liked }) : 'Playlist', onclick: () => go('/liked'), key: '/liked' }));
    const seen = new Set(['/liked']);
    // Kaolu Player's poster is « Mix du jour » already (desk-layout.js): not again beside it (Lucas, 16 Nov.).
    if (deskTop()) seen.add('/mix/daily');
    // A cover the library does not have: Deezer's (library.findPublicCover, cached).
    const publicCover = (t) => (library.findPublicCover && t && t.title ? () => library.findPublicCover(t) : null);
    // A playlist without a picture of its own: on a phone the covers of its songs, as in « Tes playlists » below.
    const songCovers = (e) => (platform && platform.mobile && e && !e.cover && e.covers && e.covers.length ? e.covers : null);
    const listArt = (e) => { const covers = songCovers(e); return { cover: e.cover, covers, icon: e.cover || covers ? null : '♫' }; };
    // What was played lately on any device (recent-contexts.js): albums,
    // playlists, mixes and songs, as they were started, latest first.
    if (recent) {
        // Playlists, albums and mixes only here (Lucas, 18 Nov.: « des playlists que j'ai récemment écoutées,
        // plutôt que des titres seuls »): a song started on its own only fills what is left, at the end.
        const rl = await recent.list();
        for (const e of rl.filter((x) => x.kind !== 'track')) {
            if (tiles.length >= GRID) break;
            const r = recent.resolve(e);
            if (!r) continue;
            const key = r.route || r.trackId;
            if (seen.has(key)) continue;
            seen.add(key);
            if (r.trackId) seen.add(r.trackId);
            const albumId = r.route && r.route.startsWith('/album/') ? decodeURIComponent(r.route.slice(7)) : null;
            if (albumId) seen.add(albumId);
            const plId = r.route && r.route.startsWith('/server-playlist/') ? decodeURIComponent(r.route.slice(17)) : null;
            const known = e.cover || (albumId && (library.albumById(albumId) || {}).cover) || (plId && library.serverPlaylistById && (library.serverPlaylistById(plId) || {}).cover) || (r.trackId && (library.getTrackSync(r.trackId) || {}).cover) || '';
            const findable = e.kind === 'track' || e.kind === 'album';
            const covers = known ? null : songCovers((pls.entries || []).find((x) => x.route === r.route));
            tiles.push(tile({ key, cover: known, covers, title: e.title, sub: e.sub, lookup: findable ? publicCover({ title: e.title, artist: e.sub, album: e.kind === 'album' ? e.title : '' }) : null, onclick: (ev) => (r.route ? go(r.route) : playTile(ev, r.trackId, { library, player })) }));
        }
    }
    // Then this device's own listens: the playlists and albums they were played from (their context), then
    // the albums of the songs; the songs alone come last of all (below).
    const mine = [];
    const songs = [];
    for (const p of plays) {
        if (mine.length >= 12) break;
        const tr = p.track;
        const ctxKey = String(p.ctxKey || '');
        const plId = ctxKey.startsWith('playlist:') ? ctxKey.slice(9) : null;
        const pl = plId ? (pls.entries || []).find((x) => x.id === plId) : null;
        if (pl && !seen.has(pl.route) && !hiddenKeys.has('pl:' + pl.id)) {
            seen.add(pl.route);
            mine.push(tile({ key: pl.route, ...listArt(pl), title: pl.title, sub: 'Playlist', onclick: () => go(pl.route) }));
            continue;
        }
        const album = tr.albumKey ? library.albumById(tr.albumKey) : null;
        if (album && !seen.has(album.id) && !String(tr.albumKey).includes(':playlist')) {
            seen.add(album.id);
            mine.push(tile({ key: '/album/' + encodeURIComponent(album.id), cover: album.cover, title: album.title, sub: album.artist, lookup: publicCover({ title: album.title, artist: album.artist, album: album.title }), onclick: () => go('/album/' + encodeURIComponent(album.id)) }));
        } else if (!seen.has(tr.id) && songs.length < 8) {
            seen.add(tr.id);
            const tc = tr.cover || (library.getTrackSync(tr.id) || {}).cover || (album && album.cover) || '';
            songs.push(tile({ key: tr.id, cover: tc, title: tr.title, sub: tr.artist, lookup: publicCover(tr), onclick: (ev) => playTile(ev, tr.id, { library, player }) }));
        }
    }
    const lists = pinnedFirst(sortEntries(pls.entries, 'recent', pls))
        .filter((e) => !hiddenKeys.has('pl:' + e.id) && !hiddenKeys.has('folder:' + e.source.key) && !seen.has(e.route))
        .slice(0, 4)
        .map((e) => tile({ key: e.route, ...listArt(e), title: e.title, sub: 'Playlist', onclick: () => go(e.route) }));
    while (tiles.length < GRID && (mine.length || lists.length)) {
        if (mine.length && tiles.length < GRID) tiles.push(mine.shift());
        if (lists.length && tiles.length < GRID) tiles.push(lists.shift());
    }
    // The songs started on their own (any device's, then this one's), only now.
    if (recent) {
        for (const e of (await recent.list()).filter((x) => x.kind === 'track')) {
            if (tiles.length >= GRID) break;
            const r = recent.resolve(e);
            if (!r || !r.trackId || seen.has(r.trackId)) continue;
            seen.add(r.trackId);
            tiles.push(tile({ key: r.trackId, cover: e.cover || (library.getTrackSync(r.trackId) || {}).cover || '', title: e.title, sub: e.sub, lookup: publicCover({ title: e.title, artist: e.sub }), onclick: (ev) => playTile(ev, r.trackId, { library, player }) }));
        }
    }
    while (tiles.length < GRID && songs.length) tiles.push(songs.shift());
    // Few listens yet: albums of the library fill the grid up to eight.
    for (const a of library.albums()) {
        if (tiles.length >= GRID) break;
        if (seen.has(a.id)) continue;
        seen.add(a.id);
        tiles.push(tile({ key: '/album/' + encodeURIComponent(a.id), cover: a.cover, title: a.title, sub: a.artist, onclick: () => go('/album/' + encodeURIComponent(a.id)) }));
    }
    // On a phone, « Pour toi » as cards at the top (home-carousel.js, Lucas,
    // 8 Nov.), wearing the covers of their songs; the shelf below on a computer.
    const phoneHome = homeHasHero({ platform, library });
    const forYou = radio && !off ? forYouItems({ library, radio, kaona, db, prepared, go }) : [];
    // Kaolu Player on a computer (desk-layout.js): « Écouter » on Home's poster plays the first mix at once.
    if (typeof window !== 'undefined') {
        // Its picture: four covers of the mix (Lucas, 16 Nov.).
        window.__kaonaHeroCovers = forYou.length && typeof forYou[0].loadCovers === 'function' ? () => forYou[0].loadCovers() : null;
        // Layout A's poster is a carousel of all of « Pour toi » (Lucas, 17 Nov., mockup A): its items, and
        // the way to play one.
        window.__kaonaHeroItems = forYou.length ? forYou : null;
        window.__kaonaHeroPlayItem = player ? async (it) => {
            if (!it || typeof it.play !== 'function') return;
            try {
                const r = await it.play();
                if (r && r.ids && r.ids.length) player.playTracks(r.ids, 0, r.key, r.title);
            } catch (e) {
                if (toast) toast(String((e && e.message) || e));
            }
        } : null;
        window.__kaonaHeroPlay = forYou.length && player ? async () => {
            try {
                const r = await forYou[0].play();
                if (r && r.ids && r.ids.length) player.playTracks(r.ids, 0, r.key, r.title);
            } catch (e) {
                if (toast) toast(String((e && e.message) || e));
            }
        } : null;
    }
    const carousel = phoneHome && !homeHidden.sections.has('hero') ? homeCarousel(forYou, {
        go, haptic,
        // The pill plays at once, the page stays where it is.
        play: async (it) => {
            if (!player || typeof it.play !== 'function') return;
            try {
                const r = await it.play();
                if (r && r.ids && r.ids.length) player.playTracks(r.ids, 0, r.key, r.title);
            } catch (e) {
                if (toast) toast(String((e && e.message) || e));
            }
        },
    }) : null;
    // « Masquer de l'accueil » (home-hide.js, 8 Dec.): each section and card says what it is, the hidden ones
    // are taken out, the tiles keep GRID_SHOWN of the others.
    const shownTiles = tiles.filter((el) => !homeHidden.items.has(el.dataset && el.dataset.homeItem)).slice(0, GRID_SHOWN);
    const swipe = !off ? swipeSection({ kaona, library, player, go, toast: toast || (() => {}), platform, addToPlaylist: openPlaylistPicker }) : null;
    // The section of « Tes artistes »: its cards have their own menu (hide the artist); the section too in it.
    const artistsLabel = t('views.home.yourArtists');
    const hideArtistsSection = () => hideOnHome(db, 'sections', 'artists', artistsLabel).then(() => rerender && rerender());
    // No greeting on a wide screen: the grid has the room (the phone has it in its top bar).
    // Under the carousel, what the top bar's chips were (no bar above it).
    const page = h('div', { class: 'page page--home' + (carousel ? ' has-hero' : '') },
        markSection(carousel, 'hero', t('views.home.heroLabel')),
        carousel ? homeKindChips('', go) : null,
        markSection(onSheet() ? recentShelf(shownTiles) : h('div', { class: 'tiles' }, shownTiles), 'tiles', t('views.home.tilesLabel')),
        // « Swipe du jour » (swipe-view.js, Lucas, 24 Nov.): under the recently played, above « Pour toi »; hidden
        // until its deck comes, and for good without a Kaolu Account or a kaona-api that has the route.
        markSection(swipe, 'swipe', t('views.home.swipeLabel')),
        // One row and « Tout voir » at its right, as the shelves below (Lucas, 17 Nov.: no scroll bar).
        // The phone too, under its grid, though the carousel has them above (Lucas, 17 nov.: « une rubrique Pour toi comme sur Kaolu Player Windows »).
        markSection(radio && !off ? homeShelf(t('views.home.forYou'), forYouCards({ library, radio, kaona, go, db, prepared, plays, hidden: homeHidden.artists, pins: artistPins, platform }), null, { rows: 1, all: go ? () => go('/home?k=foryou') : null }) : null, 'foryou', t('views.home.forYou')),
        // Two full rows and « Tout voir » (Lucas, 16 Nov.: 16 and 12 left holes and hid the rest).
        markSection(homeShelf(t('views.home.yourPlaylists'), playlistCards.filter((el) => !homeHidden.items.has(el.dataset.homeItem)), null, { rows: 2, all: go ? () => go('/home?k=playlists') : null }), 'playlists', t('views.home.yourPlaylists')),
        markSection(homeShelf(artistsLabel, topArtists(library, plays, 40, homeHidden.artists).map((a) => hideOnPress(artistCard(a, go), a.name, [
            { label: t('views.home.hideArtist'), onclick: () => hideOnHome(db, 'artists', fold(a.name), a.name).then(() => rerender && rerender()) },
            { label: t('views.home.hideSection', { name: artistsLabel }), onclick: hideArtistsSection },
        ])),
            // What was taken off Home comes back from Réglages (hiddenOnHomeRow), not
            // from a line here (Lucas, 9 Nov.).
            null, { rows: 2, all: go ? () => go('/home?k=artists') : null }), 'artists', artistsLabel),
        ...await homeMoreShelves({ library, go, pls, entryCard, recent }));
    applyHomeHidden(page, homeHidden);
    if (onSheet()) placeRecent(page);
    // Kaolu Player's poster (desk-layout.js) is drawn after the page: it reads this to stay away.
    return withHideMenu(page);
}

// « Pour toi »'s cards on a computer: the mixes of the day, the hour, new releases, the forgotten, his genres.
// Each wears the covers of its songs (Lucas, 17 Nov.: « plus joli et plus pertinent » than colours),
// from the same loaders as the phone's carousel; its colours until they come.
function forYouCards({ library, radio, kaona, go, db = null, prepared = null, plays = [], hidden = null, pins = {}, platform = null }) {
    const items = forYouItems({ library, radio, kaona, db, prepared, go });
    const cards = items.map((it) => markItem(mixCard(it.title, it.meta, it.kind, () => go(it.route), it.loadCovers), it.route, it.title));
    // His genres (Lucas, 13 Nov.: « Shoegaze mix, Alternative mix… je te laisse être créatif »):
    // a mix of each family his library has, his own first (genre-mixes.js); the covers of its albums.
    if (go) {
        const albums = library.albums();
        for (const g of genreChoices(albums)) {
            const covers = () => coversOf(library, dayOrder(albums.filter((a) => albumInFamily(a, g.slug)).map((a) => ({ cover: a.cover }))), 4);
            cards.push(markItem(mixCard(t('genre.mix', { genre: g.label }), t('genre.sub', { genre: g.label }), genreArt(g.slug), () => go('/mix/genre/' + g.slug), covers), '/mix/genre/' + g.slug, t('genre.mix', { genre: g.label })));
        }
        // What he plays on repeat, then his artists, enough of them for a whole row of a wide window (more-mixes.js).
        const add = (route, title, sub, art, list) => cards.push(markItem(mixCard(title, sub, art, () => go(route), () => coversOf(library, dayOrder(list()), 4)), route, title));
        const again = repeatIds(plays, { ok: (id) => { const x = library.getTrackSync(id); return !!x && !strictTrack(x); } });
        if (again.length >= 8) add('/mix/repeat', t('mixMore.repeat'), t('mixMore.repeatSub'), 'genre-3', () => again.map((id) => library.getTrackSync(id)));
        const liked = library.likedTracks().filter((x) => !strictTrack(x));
        const heard = plays.map((p) => p.track && library.getTrackSync(p.track.id)).filter((x) => x && !strictTrack(x));
        // An account whose Spotify songs only play at Spotify: none of its Spotify albums makes a mix.
        const apart = (al) => typeof library.strictSpotifyAlbum === 'function' && library.strictSpotifyAlbum(al);
        const n = Math.max(4, SHOWN_MIN - cards.length);
        const ranked = mixArtists({ plays: heard.map((track) => ({ track })), liked, artists: strictOn() ? withoutAlbums(library.artists(), library.albums(), apart) : library.artists(), hidden, max: 400 });
        const recent = recentArtists(heard.map((track) => ({ track })), { among: ranked });
        // On the sheet and on a phone, he chooses a card's artist (its right click, a long press), the others turn each
        // day; elsewhere, his first ones.
        const chosen = onSheet() || !!(platform && platform.mobile);
        const slots = chosen ? artistSlots({ ranked, recent, pins, n, day: Math.floor(Date.now() / 86400000) }) : ranked.slice(0, n).map((name, slot) => ({ slot, name }));
        for (const { slot, name, pinned } of slots) {
            const own = typeof library.artistNamed === 'function' ? library.artistNamed(name) : null;
            const theirs = () => [...(own ? library.albumsOfArtist(own.id).filter((al) => !apart(al)) : []), ...songsBy(name, [...liked, ...heard])];
            const route = '/mix/artist/' + encodeURIComponent(name);
            const card = markItem(mixCard(t('genre.mix', { genre: name }), t('mixMore.artistSub', { artist: name }), genreArt(name), () => go(route), async () => {
                if (!onSheet()) return coversOf(library, dayOrder(theirs()), 4);
                // The covers of their three latest releases; those he has when they are not found.
                const last = await artistCovers(name, library, platform).catch(() => []);
                return [...new Set([...last, ...coversOf(library, theirs(), 3)])].slice(0, 3);
            }), route, t('genre.mix', { genre: name }));
            if (chosen) card.kaoluMix = { slot, name, pinned: !!pinned, ranked, recent };
            cards.push(card);
        }
    }
    return cards.filter(Boolean);
}

/** The covers of an artist's three latest releases, asked one at a time under the pictures' quota. */
export function artistCovers(name, library, platform) {
    if (library.offlineNow) return Promise.resolve([]);
    return recentCovers(name, (platform && platform.fetchImpl) || ((...a) => fetch(...a)), { turn: deezerTurn });
}

/** An artist mix's own lines in its card's menu: another artist, or let it turn again (mix-artist-picker.js). */
function mixCardItems(card, { library, db, rerender }) {
    const m = card.kaoluMix;
    if (!m || !db) return [];
    const keep = (name) => pinMix(db, m.slot, name).then(rerender);
    const shown = (name) => { const a = library.artistNamed ? library.artistNamed(name) : null; return { name, cover: (a && a.cover) || '' }; };
    return [
        { iconHtml: svgOf('artists'), label: t('mixArtist.change'), onclick: () => setTimeout(() => openMixArtistPicker({ current: m.name, recent: m.recent.map(shown), all: m.ranked.map(shown), pick: keep }), 0) },
        m.pinned && { iconHtml: svgOf('refresh'), label: t('mixArtist.auto'), onclick: () => keep('') },
    ].filter(Boolean);
}

// What a long press (or a right click) took off Home: home-hide.js (artists of « Tes artistes » by name, sections
// and cards since 8 Dec.), the same on all his devices (settings-sync.js).
// A card with a menu of its own (« Tes artistes »): its items, at the pointer or from the bottom.
function hideOnPress(card, title, items) {
    let at = null;
    card.addEventListener('contextmenu', (e) => { at = pointerFine() ? { x: e.clientX, y: e.clientY } : null; }, { capture: true });
    return onLongPress(card, () => { const where = at; at = null; openActionSheet({ cover: null, title: where ? '' : title, at: where, className: where ? 'asheet--plmenu' : '', items: items.map((x) => ({ iconHtml: svgOf('hidden'), ...x })) }); });
}
// Réglages › Données › « Éléments masqués de l'accueil » (8 Dec.): each one shown again in one click, or all.
async function hiddenOnHomeRow(db, rerender) {
    if (!db) return null;
    const list = await hiddenHomeList(db);
    if (!list.length) return null;
    const kindLabel = { sections: t('views.home.hiddenKindSection'), items: t('views.home.hiddenKindItem'), artists: t('views.rows.artist'), albums: t('views.home.hiddenKindAlbum') };
    return h('div', { class: 'home-hidden' },
        h('div', { class: 'form__row' },
            h('span', null, t('views.home.hiddenTitle')),
            h('button', { class: 'btn', onclick: async () => { await showAllOnHome(db); if (rerender) rerender(); } }, t('views.home.hiddenCount', { n: list.length }))),
        h('ul', { class: 'home-hidden__list' }, list.map((x) => h('li', { class: 'home-hidden__item' },
            h('span', { class: 'home-hidden__name' }, x.label),
            h('span', { class: 'muted home-hidden__kind' }, kindLabel[x.kind] || ''),
            h('button', { type: 'button', class: 'btn btn--small', onclick: async () => { await showOnHome(db, x.kind, x.key); if (rerender) rerender(); } }, t('views.home.showAgain'))))));
}

// Below « Tes artistes »: what was played lately (albums and playlists) and
// the albums not played for a month. No « Jamais écoutés » (Lucas, 9 Nov.:
// not worth Home's room).
async function homeMoreShelves({ library, go, pls, entryCard, recent = null }) {
    let log = [];
    try { log = await library.recentPlays(2000); } catch { /* no log */ }
    // Every listen, its song known here or not: its context (ctxKey) is enough (18 Nov.: only « Titres likés »
    // showed, the songs of a server not opened in this session were left out).
    let listens = log;
    try { if (typeof library.recentListens === 'function') listens = await library.recentListens(2000); } catch { /* the log */ }
    const now = Date.now();
    const lastByAlbum = new Map();
    for (const p of log) {
        const t = p.track;
        const at = Number(p.startedAt) || 0;
        if (t.albumKey && !lastByAlbum.has(t.albumKey)) lastByAlbum.set(t.albumKey, at);
    }
    // What was played from, latest first: the contexts any device noted (recent-contexts.js), then this
    // device's listens' contexts.
    const routes = [];
    const cards = [];
    const push = (route, card) => { if (route && card && !routes.includes(route) && cards.length < 12) { routes.push(route); cards.push(markItem(card, route, (card.querySelector('.card__title') || {}).textContent || route)); } };
    const entryOf = (route) => (pls.entries || []).find((x) => x.route === route);
    if (recent) {
        for (const e of (await recent.list().catch(() => [])).filter((x) => x.kind !== 'track')) {
            const r = recent.resolve(e);
            if (!r || !r.route) continue;
            if (r.route.startsWith('/album/')) { const a = library.albumById(decodeURIComponent(r.route.slice(7))); if (a) push(r.route, albumCard(a, go, library)); continue; }
            const pe = entryOf(r.route);
            if (pe) { push(r.route, entryCard(pe)); continue; }
            push(r.route, h('button', { class: 'card', onclick: () => go(r.route) },
                e.cover ? art(thumb(e.cover, 300), { cls: 'card__art', alt: '' }) : h('div', { class: 'card__art art--empty', 'aria-hidden': 'true' }, '♫'),
                h('div', { class: 'card__title', dir: 'auto' }, e.title || ''), h('div', { class: 'card__sub', dir: 'auto' }, e.sub || '')));
        }
    }
    for (const p of listens) {
        const key = String(p.ctxKey || '');
        if (key.startsWith('album:')) { const a = library.albumById(key.slice(6)); if (a) push('/album/' + encodeURIComponent(a.id), albumCard(a, go, library)); }
        else if (key.startsWith('playlist:')) { const pe = (pls.entries || []).find((x) => x.id === key.slice(9)); if (pe) push(pe.route, entryCard(pe)); }
        if (cards.length >= 12) break;
    }
    const recentCards = cards;
    const albums = library.albums();
    const again = albums.filter((a) => lastByAlbum.has(a.id) && now - lastByAlbum.get(a.id) > 30 * 86400000)
        .sort((a, b) => lastByAlbum.get(a.id) - lastByAlbum.get(b.id)).slice(0, 12);
    return [
        markSection(homeShelf(t('views.home.recentlyPlayed'), recentCards, null, { rows: 1, all: go ? () => go('/recent') : null }), 'recent', t('views.home.recentlyPlayed')),
        markSection(homeShelf(t('views.home.rediscover'), again.map((a) => markItem(albumCard(a, go, library), '/album/' + encodeURIComponent(a.id), a.title)), null, { rows: 1 }), 'rediscover', t('views.home.rediscover')),
    ];
}

// A horizontal row of cards under a title; nothing when there is nothing.
// A mix of the day (radio.js): a card with its sleeves (mix-art.js), built and played on a tap.
function mixCard(title, sub, kind, onclick, loadCovers = null) {
    let box = mixArt(kind);
    // The covers of its songs once known; plain sleeves of its colour meanwhile.
    if (typeof loadCovers === 'function') {
        let worn = '';
        const load = () => Promise.resolve().then(loadCovers).then((list) => {
            const urls = coverUrls(list);
            if (!urls.length || urls.join() === worn) return;
            worn = urls.join();
            const next = mixArt(kind, urls);
            box.replaceWith(next);
            box = next;
        }).catch(() => { /* its colours stay */ });
        load();
        onMixesMade(box, load);
    }
    return h('button', { class: 'card card--mix', onclick },
        box,
        h('div', { class: 'card__title', dir: 'auto' }, title),
        h('div', { class: 'card__sub', dir: 'auto' }, sub));
}

/// Home's mix cards get their covers in place once the mixes are made (app.js).
export function refreshMixCovers() {
    // The computer's cards and posters, and the phone's carousel, load their covers again: today's mix in place of
    // the kept one, or of the plain sleeves shown while it was being made.
    mixesMade();
    refreshHomeCarousel();
}

// « Pour toi » as Home's cards on a phone (home-carousel.js): the same mixes
// as the shelf, each with the covers of its songs, from what the device or the
// night (prepared-mixes.js) already has: nothing is made for a cover, but the
// mix of this time of day, made here at once. play() gives { ids, key, title }
// to play, or null when it played itself (radio.daily: its waiting message).
// The forgotten classics of a span, asked once a day.
const forgottenKept = new Map();
function forgottenOf(kaona, span, prepared) {
    const key = span + ':' + Math.floor(Date.now() / 86400000);
    if (!forgottenKept.has(key)) {
        forgottenKept.set(key, import('./top-view.js').then((m) => m.forgottenClassics(kaona, span, prepared)).catch(() => { forgottenKept.delete(key); return []; }));
    }
    return forgottenKept.get(key);
}

function forYouItems({ library, radio, kaona, db, prepared, go }) {
    const ids = (r) => (r && Array.isArray(r.ids) ? r.ids : []);
    // The mix kept from an earlier day shows at once; today's takes its place on
    // the card when it is made (refreshMixCovers, home-carousel.js).
    const made = async (kind) => ids(radio.peek(kind)).length ? radio.peek(kind) : (typeof radio.quick === 'function' ? await radio.quick(kind).catch(() => null) : null);
    // Six covers from where the day starts in the list (dayOrder): another picture each day.
    // On the sheet (mix-art.js), the first songs' instead, the first one in front.
    const covers = (list) => (onSheet() ? firstCovers(library, list) : coversOf(library, dayOrder(list), 6));
    const items = [
        { kind: 'mix', route: '/mix/daily', title: t('views.home.dailyMix'), meta: t('views.home.dailyMixSub'),
            loadCovers: async () => covers(ids(await made('mix'))), play: () => (typeof radio.daily === 'function' ? radio.daily().then(() => null) : radio.make('mix')) },
        { kind: 'discover', route: '/mix/discover', title: t('views.home.discover'), meta: t('views.home.discoverSub'),
            loadCovers: async () => covers(ids(await made('discover'))), play: () => (typeof radio.discover === 'function' ? radio.discover().then(() => null) : radio.make('discover')) },
    ];
    if (typeof radio.hourSlot === 'function') {
        items.push({ kind: 'hour', route: '/mix/hour', title: t('radio.hour.' + radio.hourSlot()), meta: t('views.home.hourSub'),
            loadCovers: async () => {
                const list = ids(radio.peek('hour')).length ? ids(radio.peek('hour')) : ids(await radio.make('hour'));
                const got = await covers(list);
                if (got.length >= (onSheet() ? 3 : 4)) return got;
                // Songs played here but not in the library (Spotify, YouTube): their covers from the log
                // (Lucas, 17 Nov.: « Tes soirées » had no picture).
                const plays = await library.recentPlays(2500).catch(() => []);
                const byId = new Map(plays.map((p) => [p.track && p.track.id, p.track]));
                return covers(list.map((id) => library.getTrackSync(id) || byId.get(id)).filter(Boolean));
            }, play: () => radio.make('hour') });
    }
    // Nouveautés: what was found last (kept on the device), or the night's.
    const kept = async () => {
        const k = await import('./releases-view.js').then((m) => m.keptReleases(library, db)).catch(() => null);
        const list = k ? [...k.soundcloud, ...k.spotify] : [];
        if (list.length) return list;
        return prepared ? ((await prepared.releases().catch(() => null)) || []) : [];
    };
    items.push({ kind: 'new', route: '/new', title: t('views.home.newReleases'), meta: t('views.home.newReleasesSub'),
        loadCovers: async () => covers(await kept()),
        play: async () => ({ ids: (await kept()).filter((x) => !x.access || x.access === 'playable').map((x) => x.id), key: 'new', title: t('views.home.newReleases') }) });
    // The forgotten classics: their covers from the night's list (its snapshots,
    // or the songs found by their reference); the page plays them.
    if (kaona && kaona.isSignedIn()) {
        items.push({ kind: 'top', route: '/top?mode=forgotten&span=' + spanOfDay(), title: t('views.home.forgotten'),
            meta: t('views.home.forgottenSpan', { when: spanLabel(spanOfDay()).replace(/^./, (c) => c.toLowerCase()) }), playable: false,
            loadCovers: async () => {
                // The sheet's poster opens on the span of the day: that list's first songs.
                const list = onSheet() ? await forgottenOf(kaona, spanOfDay(), prepared) : prepared ? ((await prepared.forgotten().catch(() => null)) || []) : [];
                return covers(list.map((x) => {
                    const id = x.ref && typeof library.idFromRef === 'function' ? library.idFromRef(x.ref) : null;
                    return (id && library.getTrackSync(id)) || x.snapshot || (onSheet() ? x : null);
                }).filter(Boolean));
            } });
    }
    return items;
}

// rows: on a computer, only as many cards as fill that many rows of the grid (fitRows); all: « Tout voir ».
// row: one row that scrolls sideways (the phone's carousels are that already).
function homeShelf(title, cards, foot = null, { rows = 0, all = null, row = false } = {}) {
    if (!cards.length) return null;
    const grid = h('div', { class: 'grid grid--carousel' + (row ? ' grid--row' : '') }, cards);
    if (rows) fitRows(grid, rows);
    return h('section', { class: 'section home__shelf' + (row ? ' home__shelf--row' : '') },
        all ? h('div', { class: 'home__shelf-head' }, h('h2', { class: 'section__title' }, title), h('button', { type: 'button', class: 'home__shelf-all', onclick: all }, t('discover2.seeAll')))
            : h('h2', { class: 'section__title' }, title),
        grid, foot);
}

// A grid of the computer (auto-fill columns): the cards past `rows` full rows hidden, again at each resize.
// The phone's carousels are a flex row (no columns): nothing hidden there.
function fitRows(grid, rows) {
    if (typeof ResizeObserver !== 'function' || typeof getComputedStyle !== 'function') return;
    const fit = () => {
        const cs = getComputedStyle(grid);
        const cols = cs.display === 'grid' ? String(cs.gridTemplateColumns || '').split(' ').filter((x) => x && x !== 'none').length : 0;
        [...grid.children].forEach((c, i) => { c.hidden = cols > 0 && i >= cols * rows; });
    };
    new ResizeObserver(fit).observe(grid);
}

// A grid that shows at least `min` cards in whole rows only: as many columns as fit, the rows needed for `min`,
// each one full (the cards past them hidden), again at each resize.
// `maxRows`: as many rows as the window's height takes, `min` items at least (Lucas, 18 Nov.: « afficher 4 ou
// 5 rangées suivant la hauteur de la fenêtre, là juste deux, ça fait un peu vide »).
function fitWholeRows(grid, min, { maxRows = 0 } = {}) {
    const fit = () => {
        const cs = typeof getComputedStyle === 'function' ? getComputedStyle(grid) : null;
        const cols = cs && cs.display === 'grid' ? String(cs.gridTemplateColumns || '').split(' ').filter((x) => x && x !== 'none').length : 0;
        const n = grid.children.length;
        let want = min;
        if (maxRows && cols > 0 && grid.isConnected && typeof window !== 'undefined') {
            const first = grid.firstElementChild;
            const rowH = first ? first.getBoundingClientRect().height + (parseFloat(cs.rowGap) || 0) : 0;
            const room = (window.innerHeight || 800) - grid.getBoundingClientRect().top - 110;
            if (rowH > 20) want = Math.max(min, Math.min(maxRows, Math.max(2, Math.floor(room / rowH))) * cols);
        }
        const keep = cols > 0 ? Math.min(Math.floor(n / cols) * cols || n, Math.ceil(want / cols) * cols) : want;
        [...grid.children].forEach((c, i) => { c.hidden = i >= keep; });
    };
    fit();
    // Once on the page (its place known), then at each change of size.
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(fit, 0));
    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(grid);
    if (maxRows && typeof window !== 'undefined') {
        const onResize = () => { if (!grid.isConnected) { window.removeEventListener('resize', onResize); return; } fit(); };
        window.addEventListener('resize', onResize);
    }
}

/** A language's flag, a globe for the system's. */
function langArt(code) {
    const el = h('span', { class: 'kwh__art', 'aria-hidden': 'true' });
    if (LANG_FLAGS[code]) el.innerHTML = LANG_FLAGS[code]; else el.append(icon('globe', { size: 18 }));
    return el;
}
// A theme, drawn small as a flag: its ground, lit from a corner by its accent.
const THEME_ART = {
    dark: ['#121317'], light: ['#eceef5', '#7a5fc0'], oled: ['#000'], warm: ['#19140f', '#f5b971'], violet: ['#1a112e'],
    glass: ['#232a3a', '#a8c4ff'], dynamic: ['#3a1d3a', '#e08fce'], uppwind: ['#100e1c'],
};
const themeArt = (id, bg) => {
    const [ground, accent] = THEME_ART[id] || [bg];
    return h('span', { class: 'kwh__art kwh__art--theme', 'aria-hidden': 'true', style: { '--kwh-bg': ground, '--kwh-acc': accent || '#c4a8ff' } });
};

// What was played lately (sheet.css): a small grid beside the poster and the day's card, two columns of four; on a
// page too narrow for three blocks, covers in one row under them. The ones past it are left out.
const BESIDE_MIN = 1040;
const BESIDE_SHOWN = 8;
// How the last Home shown had it: the next one starts so, without a first picture of the other kind.
let wasBeside = true;
function recentShelf(tiles) {
    return h('section', { class: 'home__recent' }, h('h2', { class: 'section__title' }, t('views.home.recentlyPlayed')), h('div', { class: 'tiles' }, tiles));
}
/** Once the page around it is made (viewHome waits on the listens between the two). */
function placeRecent(page) {
    const row = page.querySelector(':scope > .home__recent > .tiles');
    if (!row) return;
    const show = (beside) => {
        wasBeside = beside;
        page.classList.toggle('is-beside', beside);
        row.classList.toggle('tiles--covers', !beside);
        const cols = beside || !page.isConnected ? 0 : getComputedStyle(row).gridTemplateColumns.split(' ').filter((x) => x && x !== 'none').length;
        [...row.children].forEach((c, i) => { c.hidden = i >= (beside ? BESIDE_SHOWN : cols || BESIDE_SHOWN); });
    };
    show(wasBeside);
    let soon = 0;
    // The page's width and its poster (desk-layout.js puts it in once the page is shown) decide: measured on the next
    // frame, never inside the observer's own round.
    const fit = () => {
        if (soon) return;
        soon = requestAnimationFrame(() => {
            soon = 0;
            if (page.isConnected && page.clientWidth) show(page.clientWidth >= BESIDE_MIN && !!page.querySelector(':scope > .desk-hero'));
        });
    };
    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(page);
    if (typeof MutationObserver === 'function') new MutationObserver(fit).observe(page, { childList: true });
}
/** Kaolu Player's sheet on a computer (desk-layout.js, html.k-sheet). */
const onSheet = () => typeof document !== 'undefined' && !!document.documentElement && !!document.documentElement.classList && document.documentElement.classList.contains('k-sheet');

// Kaolu Player's bar at the top on a computer (desk-layout.js, layouts a and b).
function deskTop() {
    return typeof document !== 'undefined' && !!document.documentElement && ['a', 'b'].includes(document.documentElement.dataset.deskLayout || '');
}

const VARIOUS_RE = /^(various( artists?| artistas?)?|varios artistas|vari artisti|verschiedene interpreten|artistes? divers|divers|va|v\.a\.|unknown artist|artiste inconnu|compilation)$/i;
function isVariousArtists(name) { return VARIOUS_RE.test(String(name || '').trim()); }

function playlistCard(p, go) {
    return h('button', { class: 'card', onclick: () => go('/playlist/' + encodeURIComponent(p.id)) },
        h('div', { class: 'card__art art--empty card__art--playlist', 'aria-hidden': 'true' }, '♫'),
        h('div', { class: 'card__title', dir: 'auto' }, p.title),
        h('div', { class: 'card__sub' }, 'Playlist · ' + t('common.trackCount', { n: p.count || 0 })));
}

// The artists played most lately; the biggest of the library when nothing
// was played yet.
function topArtists(library, plays, max = 12, hidden = null) {
    const n = new Map();
    for (const p of plays) n.set(p.track.artistKey, (n.get(p.track.artistKey) || 0) + 1);
    const played = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => library.artistById(k)).filter(Boolean);
    const rest = [...library.artists()].sort((a, b) => b.trackCount - a.trackCount);
    // Each artist once: the library makes new objects at each call (so by
    // id), and two sources may each have one of the same name (so by name).
    const seen = new Set();
    const out = [];
    for (const a of [...played, ...rest]) {
        const k = fold(a.name);
        if (seen.has(a.id) || seen.has('n:' + k) || isVariousArtists(a.name) || (hidden && hidden.has(k))) continue;
        seen.add(a.id);
        seen.add('n:' + k);
        out.push(a);
        if (out.length >= max) break;
    }
    return out;
}

/** The folders of `entries`, with the names he gave them on any device (folder-names.js): [{ key, kind, name, count }]. */
const namedFolders = (entries, names, library) => folders(entries).map((f) => ({ ...f, name: folderNameOf(names, library, f.key) || f.name }));
const folderNamesOf = async (db) => namesOf(await db.settings.get(FOLDER_NAMES_KEY, {}).catch(() => null));

/** A phone's Radios page: the playlists placed there (radio-shelf.js), above the stations; null when there are none. */
export async function radioShelfSection({ library, go, toast, db, rerender, kaona }) {
    const shelf = radioShelf();
    const placed = shelf ? shelf.placed() : [];
    if (!placed.length) return null;
    const me = kaona && kaona.me && kaona.me();
    const pls = await loadPlaylistState({ library, db, me: me && me.handle });
    const names = await folderNamesOf(db);
    const from = new Map(namedFolders(pls.entries, names, library).map((f) => [f.key, f.name]));
    const rows = placed.map((p) => {
        const e = pls.entries.find((x) => x.id === p.id);
        if (!e) return null;
        const pic = e.cover ? art(thumb(e.cover, 168), { cls: 'shelf__art', alt: '' }) : e.covers ? mosaic(e.covers, { cls: 'shelf__art', size: 168 })
            : h('span', { class: 'shelf__icon', 'aria-hidden': 'true' }, sourceIcon(e.source.kind));
        const own = e.source.kind === 'kaona' ? folderNameOf(names, library, 'kaona') || BRAND : from.get(e.source.key) || e.source.name;
        const el = h('button', { class: 'shelf', onclick: () => go(e.route) }, pic,
            h('span', { class: 'shelf__txt' }, h('span', { class: 'shelf__title', dir: 'auto' }, e.title), h('span', { class: 'shelf__sub' }, [own, t('common.trackCount', { n: e.count })].join(' · '))));
        return onLongPress(el, () => playlistMenu(e, pls, { db, toast, rerender, library, prompt: promptSheet, more: [shelf.menuItem(p)] }));
    }).filter(Boolean);
    return rows.length ? h('section', { class: 'live__group live__group--lists' },
        h('h2', { class: 'live__gtitle' }, t('common.playlists'), h('small', null, String(rows.length))), h('div', { class: 'shelves' }, rows)) : null;
}

// The library tab: filters (playlists, albums, artists) over everything the
// user owns, in a list or a grid; without a filter, one row per kind.
export async function viewLibrary({ library, player, go, toast, db, rerender, kaona, platform, radio = null }) {
    setPlaylistShell(arguments[0]);
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const filter = params.get('f') || '';
    // Artistes: their photos in a grid, ordered, as on Home (viewHome).
    if (filter === 'artists') return viewHome({ library, player, go, platform, kaona, db, rerender }, 'artists');
    // A platform's folder (library-playlists.js): its playlists only.
    const src = filter === 'playlists' ? params.get('src') || '' : '';
    const me = kaona && kaona.me && kaona.me();
    const pls = await loadPlaylistState({ library, db, me: me && me.handle });
    const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 860px)').matches;
    const phoneApp = !!(platform && platform.mobile);
    const mode = phone ? 'list' : await db.settings.get('library:view', 'list');
    const liked = library.likedTracks().length;
    const queued = player ? player.queue().queue.length : 0;
    const sources = library.servers.length + library.folders.length;
    const chip = (key, label) => h('button', { class: 'chip' + (filter === key ? ' is-on' : ''), onclick: () => go(filter === key ? '/library' : '/library?f=' + key) }, label);
    const toggle = h('button', { class: 'view-toggle', 'aria-label': mode === 'grid' ? t('views.library.asList') : t('views.library.asGrid'), onclick: async () => { await db.settings.set('library:view', mode === 'grid' ? 'list' : 'grid'); rerender(); } }, mode === 'grid' ? '☰' : '▦');
    const pinMark = (pin) => (pin ? h('span', { class: 'lib-pin', 'aria-label': t('views.library.pinned') }, '📌') : null);
    // Hidden by a swipe far to the left (synced): out of the lists, kept in
    // « Masqués » with a way back. Keys: pl:<id>, folder:<key>, album:<id>.
    const hidden = new Set((await db.settings.get('library:hidden', [])) || []);
    // The albums taken off the page Albums (viewAlbums: their own list).
    const hiddenAlbums = new Set((await db.settings.get(ALBUMS_HIDDEN_KEY, [])) || []);
    const hideKey = async (key, title) => {
        const list = [...hidden, key].slice(-500);
        await db.settings.set('library:hidden', list);
        toast(t('views.library.hiddenToast', { title }), 3500);
        rerender();
    };
    const item = ({ cover, covers, icon: ic, round, title, sub, onclick, pin, menu, hide }) => {
        // Line icons rather than emoji or symbols (Lucas, 7 nov.): a name from icons.js.
        const iconOf = (size) => (typeof ic === 'string' && hasIcon(ic) ? icon(ic, { size }) : ic === '♥\uFE0E' ? icon('liked', { size }) : ic);
        const glyph = ic ? iconOf(mode === 'grid' ? 40 : 24) : null;
        const el = mode === 'grid'
            ? h('button', { class: 'card' + (round ? ' card--round' : ''), onclick },
                ic ? h('div', { class: 'card__art art--empty card__art--playlist', 'aria-hidden': 'true' }, glyph) : covers ? mosaic(covers, { size: 400 }) : art(thumb(cover, 400), { alt: '' }),
                h('div', { class: 'card__title', dir: 'auto' }, pinMark(pin), title), sub ? h('div', { class: 'card__sub', dir: 'auto' }, sub) : null)
            : h('button', { class: 'shelf', onclick },
                ic ? h('span', { class: 'shelf__icon', 'aria-hidden': 'true' }, glyph) : covers ? mosaic(covers, { cls: 'shelf__art', size: 168 }) : art(thumb(cover, 168), { cls: 'shelf__art' + (round ? ' shelf__art--round' : ''), alt: '' }),
                h('span', { class: 'shelf__txt' }, h('span', { class: 'shelf__title' }, title), sub ? h('span', { class: 'shelf__sub' }, pinMark(pin), sub) : null));
        if (hide && mode !== 'grid') swipeToHide(el, () => hideKey(hide, title));
        return menu ? onLongPress(el, menu) : el;
    };
    // Playlists: pinned on top, a folder per platform, then Kaona's own; in a
    // folder, that platform's playlists. All in the chosen order.
    const menuOpts = { db, toast, rerender, library, prompt: promptSheet };
    // A phone follows what he set in the side bar of a computer: the folders' names, and the playlists placed in
    // « Radios », out of their own folder and its count (radioShelfSection shows them).
    const names = phoneApp ? await folderNamesOf(db) : {};
    const shelf = phoneApp ? radioShelf() : null;
    const placed = new Map((shelf ? shelf.placed(hidden) : []).map((p) => [p.id, p]));
    const homes = placed.size ? pls.entries.filter((e) => !placed.has(e.id)) : pls.entries;
    const allFolders = () => namedFolders(pls.entries, names, library);
    const dirs = () => namedFolders(homes, names, library);
    const brandName = folderNameOf(names, library, 'kaona') || BRAND;
    const radiosName = folderNameOf(names, library, 'radios');
    const folderName = new Map(allFolders().map((f) => [f.key, f.name]));
    const entryItem = (e) => { const el = item({
        cover: e.cover || undefined, covers: e.cover ? null : e.covers, icon: e.cover || e.covers ? null : (e.icon || sourceIcon(e.source.kind)), title: e.title,
        sub: ['Playlist', e.source.kind === 'kaona' ? null : folderName.get(e.source.key) || e.source.name, e.owner && e.owner !== e.source.name ? e.owner : null, t('common.trackCount', { n: e.count })].filter(Boolean).join(' · '),
        pin: pls.pinned.includes(e.id),
        onclick: () => go(e.route),
        menu: () => {
            const p = shelf && !e.liked ? library.playlistById(e.id) || (library.serverPlaylistById && library.serverPlaylistById(e.id)) : null;
            return playlistMenu(e, pls, { ...menuOpts, more: [p && shelf.menuItem(p)], hide: () => hideKey('pl:' + e.id, e.title) });
        },
        hide: 'pl:' + e.id,
    });
        if (e.liked && el.dataset) el.dataset.liked = '1';
        return el;
    };
    const shown = (e) => !hidden.has('pl:' + e.id);
    // Kaona's own playlists in a folder of their own, before the platforms' (Lucas, 21 Nov., iPhone: « mettre les
    // playlists Kaona dans un dossier Kaona au-dessus du dossier Spotify, SoundCloud », less to scroll to reach
    // Radios). « Titres likés » stays out of it, first. Never hidden here: his own playlists would be out of reach.
    const kaonaMark = () => h('span', { class: 'lib-mark lib-mark--orb', 'aria-hidden': 'true' });
    const kaonaCount = homes.filter((e) => e.source.kind === 'kaona' && !e.liked && shown(e)).length;
    const playlists = () => {
        const sorted = sortEntries(pls.entries, pls.sort, pls).filter(shown);
        if (src) return sorted.filter((e) => e.source.key === src && !placed.has(e.id)).sort((a, b) => (b.liked ? 1 : 0) - (a.liked ? 1 : 0)).map(entryItem);
        const pinned = pls.pinned.map((id) => pls.entries.find((e) => e.id === id)).filter((e) => e && shown(e));
        return [
            ...pinned.map(entryItem),
            ...sorted.filter((e) => e.source.kind === 'kaona' && e.liked && !pls.pinned.includes(e.id)).map(entryItem),
            kaonaCount ? item({ icon: kaonaMark(), title: brandName, sub: t('views.library.folderSub', { n: kaonaCount }), onclick: () => go('/library?f=playlists&src=kaona') }) : null,
            ...dirs().filter((f) => !hidden.has('folder:' + f.key)).map((f) => item({ icon: sourceIcon(f.kind), title: f.name, sub: t('views.library.folderSub', { n: f.count }), onclick: () => go('/library?f=playlists&src=' + encodeURIComponent(f.key)), hide: 'folder:' + f.key })),
            // Under « Playlists »; the Library itself has the Radios page's line.
            filter === 'playlists' && placed.size ? item({ icon: 'radio', title: radiosName || t('folder.radios'), sub: t('views.library.folderSub', { n: placed.size }), onclick: () => go('/live') }) : null,
        ].filter(Boolean);
    };
    const albums = () => library.albums().filter((a) => !hidden.has('album:' + a.id) && !hiddenAlbums.has('album:' + a.id)).map((a) => item({ cover: a.cover, title: a.title, sub: 'Album · ' + a.artist, onclick: () => go('/album/' + encodeURIComponent(a.id)), hide: 'album:' + a.id }));
    // « Masqués »: what was hidden, each with « Rétablir ».
    const hiddenRows = () => [...hidden, ...[...hiddenAlbums].filter((k) => !hidden.has(k))].map((key) => {
        const [kind, ...rest] = key.split(':');
        const id = rest.join(':');
        const e = kind === 'pl' ? pls.entries.find((x) => x.id === id) : null;
        const f = kind === 'folder' ? allFolders().find((x) => x.key === id) : null;
        const a = kind === 'album' ? library.albumById(id) : null;
        // The radios' folder, Kaona's own, a radio (app.js, live-view.js; 21 Nov.): their names.
        const other = kind === 'folder' && id === 'radios' ? radiosName || t('folder.radios') : kind === 'folder' && id === 'kaona' ? brandName
            : kind === 'radio' ? ((STATIONS.find((s) => s.id === id) || retiredStation(id) || {}).name || null) : null;
        const title = e ? e.title : f ? f.name : a ? a.title : other;
        if (!title) return null;
        const row = item({ cover: (e && e.cover) || (a && a.cover) || undefined, icon: f ? sourceIcon(f.kind) : (e && !e.cover ? sourceIcon(e.source.kind) : null), title, sub: e ? 'Playlist' : (f || kind === 'folder') ? tx('views.library.folder') : kind === 'radio' ? t(retiredStation(id) ? 'live.gone' : 'live.title') : 'Album', onclick: () => {} });
        const restore = async (ev) => {
            ev.stopPropagation();
            if (hidden.delete(key)) await db.settings.set('library:hidden', [...hidden]);
            if (hiddenAlbums.delete(key)) await db.settings.set(ALBUMS_HIDDEN_KEY, [...hiddenAlbums]);
            toast(t('views.library.restored', { title }));
            rerender();
        };
        row.append(h('span', {
            class: 'lib-restore', role: 'button', tabindex: '0',
            onclick: restore,
            onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); restore(ev); } },
        }, tx('views.library.restore')));
        return row;
    }).filter(Boolean);
    const artists = () => library.artists().map((a) => {
        const el = item({ cover: a.cover, round: true, title: a.name, sub: t('views.rows.artist'), onclick: () => go('/artist/' + encodeURIComponent(a.id)) });
        artistPhoto(el.querySelector('.shelf__art, .card__art'), a.name, thumb(a.cover, 168));
        return el;
    });
    const newPlaylist = async () => {
        const name = await promptSheet(t('common.newPlaylist'), '', { placeholder: t('views.library.playlistName'), ok: t('views.library.create') });
        if (!name) return;
        try { const p = await library.createPlaylist(name); go('/playlist/' + encodeURIComponent(p.id)); } catch (e) { toast(t('views.library.createFailed', { msg: e.message || e })); }
    };
    let body;
    // What is on this device, with its weight: right after the favourites.
    const offlineCount = library.canDownload ? library.offlineTracks().length : 0;
    const offlineBytes = offlineCount ? ((await library.offlineUsage().catch(() => null)) || {}).bytes || 0 : 0;
    const offlineItem = library.canDownload ? [item({ icon: 'offline', title: t('common.downloaded'), sub: offlineCount ? `${t('views.library.onDevice', { n: offlineCount })}${offlineBytes ? ' · ' + offlineSize(offlineBytes) : ''}` : t('views.library.nothingOnDevice'), onclick: () => go('/offline') })] : [];
    // A song's radios kept (radio-view.js): one shelf, after the favourites.
    const radios = radio && typeof radio.saved === 'function' ? await radio.saved().catch(() => []) : [];
    const radiosItem = radios.length ? [item({ icon: 'radio', title: tx('radioView.listSongs'), sub: tx('radioView.count', { n: radios.length }), onclick: () => go('/radios') })] : [];
    // « Retirer les doublons de toutes les playlists » (dedupe-view.js, Lucas, 4 Dec.): counted on the click, not here.
    const cleanAll = () => cleanAllPlaylists({ library, db, toast, rerender });
    // A phone has it in the list's « … » (below), a computer as a row.
    const dedupeAll = phoneApp ? null : item({ icon: 'sparkle', title: tx('views.dedupe.all'), onclick: cleanAll });
    if (filter === 'playlists' && onSheet()) {
        const line = (name, label, onclick) => ({ icon: '', iconHtml: iconHtml(name), label, onclick });
        return playlistsPage({
            pls, db, go, rerender, src, hidden, create: newPlaylist,
            menu: (e) => playlistMenu(e, pls, { ...menuOpts, hide: () => hideKey('pl:' + e.id, e.title) }),
            extras: [
                radios.length ? { ic: 'radio', title: tx('radioView.listSongs'), sub: tx('radioView.count', { n: radios.length }), onclick: () => go('/radios') } : null,
                offlineCount ? { ic: 'offline', title: t('common.downloaded'), sub: t('views.library.onDevice', { n: offlineCount }), onclick: () => go('/offline') } : null,
            ],
            more: [
                line('dedupe', tx('views.dedupe.all'), cleanAll),
                hidden.size ? line('hidden', `${t('views.library.hidden')} (${hidden.size})`, () => go('/library?f=hidden')) : null,
            ],
        });
    }
    if (filter === 'hidden') body = hiddenRows();
    else if (filter === 'playlists' && src) body = src === 'kaona' ? [item({ icon: '+', title: tx('common.newPlaylist'), onclick: newPlaylist }), dedupeAll, ...playlists()].filter(Boolean) : playlists();
    else if (filter === 'playlists') body = [item({ icon: '+', title: tx('common.newPlaylist'), onclick: newPlaylist }), dedupeAll, ...radiosItem, ...offlineItem, ...playlists()].filter(Boolean);
    else if (filter === 'albums') body = albums();
    else if (filter === 'artists') body = artists();
    else {
        // « Titres likés » first of all (Lucas, 7 nov.), then the radios and downloads.
        const pl = playlists();
        const likedFirst = pl.filter((el) => el.dataset && el.dataset.liked === '1');
        body = [
            ...likedFirst,
            ...radiosItem,
            ...offlineItem,
            ...pl.filter((el) => !likedFirst.includes(el)),
            // A phone (Lucas, 21 nov.): the live radios, which a computer has in « Plus ». Right after the playlists'
            // folders (Lucas, 22 nov.: « entre Jellyfin et Historique »).
            platform && platform.mobile ? item({ icon: 'radio', title: radiosName || t('live.title'), sub: t('live.librarySub'), onclick: () => go('/live') }) : null,
            library.localCount() ? item({ icon: 'tracks', title: t('views.library.localTracks'), sub: t('common.trackCount', { n: library.localCount() }), onclick: () => go('/tracks') }) : null,
            item({ icon: 'recent', title: t('history.title'), onclick: () => go('/recent') }),
            // A phone signed in: the profile's Journal, the one of the computer (Lucas, 21 nov.: « il ne ressemble pas du tout à mon journal »).
            item({ icon: 'journal', title: t('journal.title'), onclick: () => go(platform && platform.mobile && kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn() ? '/profile?tab=diary' : '/journal') }),
            item({ icon: 'stats', title: t('common.stats'), sub: t('views.library.statsSub'), onclick: () => go('/stats') }),
            // A phone: his friends and the members to follow (the profile's tab).
            platform && platform.mobile ? item({ icon: 'together', title: t('profile.tab.friends'), sub: t('hub.librarySub'), onclick: () => go('/profile?tab=friends') }) : null,
            // A phone reaches the releases here (releases-view.js; « Prochainement » is its second tab).
            platform && platform.mobile ? item({ icon: 'calendar', title: t('releasesView.title'), sub: t('views.library.releasesSub'), onclick: () => go('/new') }) : null,
            item({ icon: 'cloud', title: t('kp.sources.title'), sub: sources ? t('views.library.sourceCount', { n: sources }) : t('views.library.addServer'), onclick: () => go('/sources') }),
            hidden.size ? item({ icon: 'hidden', title: t('views.library.hidden'), sub: t('views.library.hiddenSub', { n: hidden.size }), onclick: () => go('/library?f=hidden') }) : null,
        ].filter(Boolean);
    }
    // Under « Playlists »: a chip per platform (its folder), and the order.
    const srcChip = (f) => h('button', { class: 'chip chip--src' + (src === f.key ? ' is-on' : ''), onclick: () => go(src === f.key ? '/library?f=playlists' : '/library?f=playlists&src=' + encodeURIComponent(f.key)) }, f.kind === 'kaona' ? kaonaMark() : sourceIcon(f.kind), f.name);
    const showsPlaylists = !filter || filter === 'playlists';
    const moreBtn = phoneApp && filter === 'playlists' && (!src || src === 'kaona') ? h('button', {
        type: 'button', class: 'lib-more', 'aria-label': t('views.moreActions'), 'aria-haspopup': 'menu',
        onclick: () => openActionSheet({ cover: null, title: t('common.playlists'), items: [
            { icon: '', iconHtml: iconHtml('youtube'), label: t('ytch.one'), onclick: () => setTimeout(() => openYtChannels({ toast, go }), 0) },
            { icon: '', iconHtml: iconHtml('dedupe'), label: tx('views.dedupe.all'), onclick: cleanAll },
        ] }),
    }, icon('dots', { size: 20 })) : null;
    return pageWith(t('common.library'), null, toggle,
        h('div', { class: platform && platform.mobile ? 'chips' : 'chips lf-chips' }, chip('playlists', t('common.playlists')), chip('albums', t('common.albums')), chip('artists', t('common.artists')),
            // A phone: Radio and his friends, as on the top bar (app.js libraryPlaces).
            ...(platform && platform.mobile ? [['/live', t('live.title')], ['/profile?tab=friends', t('profile.tab.friends')]].map(([to, label]) => h('button', { class: 'chip chip--go', onclick: () => go(to) }, label)) : [])),
        filter === 'playlists' ? h('div', { class: 'chips chips--src' }, kaonaCount ? srcChip({ key: 'kaona', kind: 'kaona', name: brandName }) : null, dirs().map(srcChip)) : null,
        showsPlaylists && (pls.entries.length || moreBtn) ? h('div', { class: 'lib-bar' }, pls.entries.length ? sortButton(pls, menuOpts) : null, moreBtn) : null,
        body.length ? h('div', { class: mode === 'grid' ? 'grid' : 'shelves' }, body) : empty(t('views.nothingYet')));
}

export async function viewSearch(q, { library, player, go, toast, db, platform = null }) {
    // A phone keyboard: "Rechercher" key, no capital, no correction.
    const input = h('input', { class: 'search', type: 'search', placeholder: tx('views.search.placeholder'), title: searchSyntaxHint(), value: q || '', autofocus: true, enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false' });
    const filterBar = h('div', { class: 'chips search-filters', role: 'group', 'aria-label': tx('views.search.filters') });
    // Source chips only for the sources the user has (local: titles on the device).
    const chipSources = { kinds: (library.servers || []).map((x) => x.kind), hasLocal: library.allLocalTracks().length > 0 };
    const syncFilterChips = () => {
        const cur = input.value;
        filterBar.replaceChildren(...searchFilterChips(chipSources).map(([token, label, ico]) => {
            const active = hasQueryToken(cur, token);
            return h('button', {
                type: 'button',
                class: 'chip' + (active ? ' is-on' : ''),
                'aria-pressed': active ? 'true' : 'false',
                title: tx('views.search.filterWith', { token }),
                onclick: () => {
                    input.value = toggleQueryToken(input.value, token);
                    syncFilterChips();
                    input.dispatchEvent(new Event('input'));
                },
            }, ico ? icon(ico, { size: 14 }) : null, label);
        }));
    };
    syncFilterChips();
    const results = h('div', { class: 'section' });
    // Empty field: the last searches, then artists to browse. Lucas did not
    // want the smart playlists here (29 oct.): the search filters stay.
    let recent = (await db.settings.get('search:recent', [])) || [];
    // Artists hidden from « Parcourir » by a long press (synced).
    let hiddenArtists = (await db.settings.get('search:hiddenArtists', [])) || [];
    const remember = async (text) => {
        const clean = String(text || '').trim();
        if (!clean) return;
        recent = [clean, ...recent.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 10);
        await db.settings.set('search:recent', recent);
    };
    const browse = h('div', { class: 'browse' });
    function renderBrowse() {
        browse.replaceChildren();
        if (recent.length) {
            browse.append(
                h('div', { class: 'browse__head' }, h('h2', { class: 'section__title' }, t('views.search.recent')),
                    h('button', { class: 'browse__clear', onclick: async () => { recent = []; await db.settings.set('search:recent', []); renderBrowse(); } }, t('views.search.clear'))),
                // Glass pills on one line that scrolls (Lucas, 22 Nov.: « pas hyper fan des recherches récentes
                // affichées, ça fait un peu bizarre »; a list of bare words before).
                h('div', { class: 'browse__recent' }, recent.map((text) => h('span', { class: 'recent-q' },
                    h('button', { class: 'recent-q__text', title: text, onclick: () => { input.value = text; input.dispatchEvent(new Event('input')); } }, icon('recent', { size: 14 }), h('span', null, text)),
                    h('button', { class: 'recent-q__x', 'aria-label': t('common.remove'), title: t('common.remove'), onclick: async () => { recent = recent.filter((x) => x !== text); await db.settings.set('search:recent', recent); renderBrowse(); } }, icon('close', { size: 12 }) || '×')))));
        }
        const hiddenSet = new Set(hiddenArtists);
        // More than shown: the grid keeps whole rows (fitWholeRows), hidden artists replaced by the next ones
        // (Lucas, 17 Nov.: three hidden left a hole in the rectangle).
        const artists = [...library.artists()].filter((a) => !isVariousArtists(a.name) && !hiddenSet.has(a.name)).sort((a, b) => b.trackCount - a.trackCount).slice(0, 72);
        const hide = (name) => openActionSheet({
            cover: null, title: name,
            items: [{ icon: '⦸', label: t('views.search.hideArtist'), onclick: async () => { hiddenArtists = [...hiddenArtists, name].slice(-200); await db.settings.set('search:hiddenArtists', hiddenArtists); renderBrowse(); } }],
        });
        if (artists.length) {
            browse.append(h('h2', { class: 'section__title', style: { marginTop: recent.length ? '22px' : '0' } }, t('views.search.browse')),
                h('div', { class: 'browse__grid' }, artists.map((a) => h('button', {
                    class: 'genre', style: '--genre-h: ' + hashHue(a.name), onclick: () => go('/artist/' + encodeURIComponent(a.id)),
                }, h('span', { class: 'genre__name' }, a.name), h('img', { class: 'genre__art', src: a.cover ? thumb(a.cover, 168) : '', alt: '', loading: 'lazy' }))).map((b) => { const name = b.querySelector('.genre__name').textContent; const img = b.querySelector('.genre__art'); artistPhoto(img, name, img.getAttribute('src') || ''); return onLongPress(b, () => hide(name)); })));
            fitWholeRows(browse.lastElementChild, 12, { maxRows: 5 });
        }
        if (hiddenArtists.length) {
            browse.append(h('button', { class: 'browse__unhide', onclick: async () => { hiddenArtists = []; await db.settings.set('search:hiddenArtists', []); renderBrowse(); } },
                t('views.search.hiddenArtists', { n: hiddenArtists.length })));
        }
    }
    renderBrowse();
    // A search counts once something in its results is opened or played,
    // or the keyboard's search key is pressed.
    results.addEventListener('click', () => remember(input.value), true);
    input.addEventListener('change', () => remember(input.value));
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    let seq = 0;
    const searchRow = ({ cover, round = false, title, sub, onclick }) => h('button', { class: 'shelf', onclick },
        art(thumb(cover, 120), { cls: 'shelf__art' + (round ? ' shelf__art--round' : ''), alt: '' }),
        h('span', { class: 'shelf__txt' }, h('span', { class: 'shelf__title' }, title), sub ? h('span', { class: 'shelf__sub' }, sub) : null));
    let lastRun = null;
    const strictSearch = () => strictSearchOf(library);
    async function run(text) {
        // The same search (a space, a letter typed then erased): nothing to redo.
        const key = normSearch(text) + '|' + (library.offlineNow ? 1 : 0);
        if (key === lastRun && results.childElementCount) return;
        lastRun = key;
        const mine = ++seq;
        const r = await library.search(text);
        if (mine !== seq) return;
        results.replaceChildren();
        browse.hidden = !!text.trim();
        if (!text.trim()) { renderBrowse(); return; }
        // A pasted link (Spotify, YouTube, SoundCloud, Deezer, Apple Music): the song it names, to play here,
        // found wherever it plays (share.js describeShared, library.namedTrack).
        const shared = /^https?:\/\/\S+$/.test(text.trim()) ? parseShared({ url: text.trim() }) : null;
        if (shared && !['text', 'unknown'].includes(shared.kind)) {
            const box = h('div', { class: 'search-link' }, h('p', { class: 'muted' }, tx('views.search.linkReading')));
            results.append(box);
            describeShared(shared, { library, fetchImpl: (platform && platform.fetchImpl) || ((...a) => fetch(...a)) }).then((song) => {
                if (mine !== seq) return;
                if (!song || !song.title) { box.replaceChildren(h('p', { class: 'muted' }, tx('views.search.linkUnknown'))); return; }
                const g = library.namedTrack ? library.namedTrack({ title: song.title, artist: song.artist || '' }) : null;
                const play = () => { if (!player || !g) return; if (library.armNamed) library.armNamed(g.id); player.playTracks([g.id], 0, 'link:' + g.id, t('common.search')); };
                box.replaceChildren(h('h2', { class: 'section__title' }, tx('views.search.link')),
                    h('button', { type: 'button', class: 'search-best__card search-link__card', onclick: play },
                        art(thumb(song.cover || '', 300), { cls: 'search-best__art', alt: '' }),
                        h('b', { class: 'search-best__t' }, song.title), h('span', { class: 'search-best__k' }, [song.artist, shared.kind.replace(/^./, (c) => c.toUpperCase())].filter(Boolean).join(' · ')),
                        h('span', { class: 'search-best__play', 'aria-hidden': 'true' }, icon('play', { size: 22 }))));
            }).catch(() => box.replaceChildren(h('p', { class: 'muted' }, tx('views.search.linkUnknown'))));
            return;
        }
        const parsed = parseSearchQuery(text);
        if (!r.tracks.length && !r.albums.length && !r.artists.length) results.append(h('p', { class: 'muted search-none' }, tx('views.search.nothing')));
        const sources = parsed.filters.sources || [];
        // A phone had its own page (8 nov.: ONE list mixed by search-rank.js, the services' songs after):
        // since 19 Nov. it has the computer's (Lucas: « la recherche de l'ordinateur […] ça peut
        // être mis en place sur le Kaolu Player iOS »), its best result as a compact card (mobile.css).
        // A computer (Lucas, 18 Nov.: « titre, artiste et album, tout mélangé […] tous les résultats, pas juste
        // un ou deux », « des filtres pour affiner »): chips Tout · Titres · Artistes · Albums. « Tout »: the best
        // result and the best songs at the top, then ONE list of everything, his and the web's (Spotify,
        // SoundCloud, YouTube…), artists, albums and songs mixed by how well they answer (search-rank.js).
        const q = parsed.text || text;
        const want = normSearch(q);
        const onlineArtists = [];
        const webAlbums = [];
        let webTracks = [];
        let filter = 'all';
        const filterBar = h('div', { class: 'chips search-filter', role: 'tablist' });
        const allBox = h('div', { class: 'search-all' });
        const artistsGrid = h('div', { class: 'grid' });
        const artistsSec = h('div', { class: 'search-artists' }, artistsGrid);
        const albumsGrid = h('div', { class: 'grid' });
        const albumsSec = h('div', { class: 'search-albums' }, albumsGrid);
        const bestEl = h('div', { class: 'search-best' });
        const topList = h('div', { class: 'search-top__songs' });
        const topBox = h('div', { class: 'search-top' },
            h('div', { class: 'search-top__best' }, h('h2', { class: 'section__title' }, tx('views.search.best')), bestEl),
            h('div', { class: 'search-top__list' }, h('h2', { class: 'section__title' }, h('button', { type: 'button', class: 'search-sec-link', onclick: () => { filter = 'tracks'; show(); } }, t('common.tracks'))), topList));
        const mixedBox = h('div', { class: 'search-mixed-all' });
        allBox.append(topBox, mixedBox);
        const artistRouteOf = (a) => (a.id ? '/artist/' + encodeURIComponent(a.id) : artistNameRoute(a.name, library));
        const bestCard = (e) => {
            if (e.kind === 'artist') {
                const img = h('img', { class: 'search-best__art search-best__art--round', alt: '', decoding: 'async' });
                artistPhoto(img, e.item.name, e.item.cover ? thumb(e.item.cover, 300) : '');
                return h('button', { type: 'button', class: 'search-best__card', onclick: () => go(artistRouteOf(e.item)) }, img,
                    h('b', { class: 'search-best__t' }, e.item.name), h('span', { class: 'search-best__k' }, t('views.rows.artist')));
            }
            if (e.kind === 'album') {
                return h('button', { type: 'button', class: 'search-best__card', onclick: () => openAlbumItem(e.item) },
                    art(thumb(e.item.cover, 300), { cls: 'search-best__art', alt: '' }),
                    h('b', { class: 'search-best__t' }, e.item.title), h('span', { class: 'search-best__k' }, ['Album', e.item.artist].filter(Boolean).join(' · ')));
            }
            const tr = e.item;
            // A song: its page (18 Nov.: « je devrais atterrir sur la page du morceau »); the round button plays it.
            return h('div', { class: 'search-best__card', role: 'link', tabindex: '0', onclick: () => go(trackRoute(tr)), onkeydown: (ev) => { if (ev.key === 'Enter') go(trackRoute(tr)); } },
                art(thumb(tr.cover || '', 300), { cls: 'search-best__art', alt: '' }),
                h('b', { class: 'search-best__t' }, tr.title), h('span', { class: 'search-best__k' }, [t('views.search.song'), tr.artist].filter(Boolean).join(' · ')),
                h('button', { type: 'button', class: 'search-best__play', title: t('views.play'), 'aria-label': t('views.play'), onclick: (ev) => { ev.stopPropagation(); playOne(tr); } }, icon('play', { size: 22 })));
        };
        const playOne = (tr) => {
            if (!player) return;
            if (library.armNamed) library.armNamed(tr.id);
            if (player.playTracks([tr.id], 0, `search:best:${q}`, t('common.search')) === false && library.playerTrack) library.playerTrack(tr.id).then((x) => { if (x) player.playTracks([tr.id], 0, `search:best:${q}`, t('common.search')); }).catch(() => {});
        };
        // A web album (a service's song names it): its artist's page, where its discography is.
        // An album of the web (Deezer's, Spotify's): its release page (openAlbumByName).
        const openAlbumItem = (a) => openAlbumByName(a, library, { go, platform });
        const rowOf = (e) => {
            if (e.kind === 'artist') {
                const el = searchRow({ cover: e.item.cover, round: true, title: e.item.name, sub: e.item.id ? t('views.artist.sub', { albums: e.item.albumCount, n: e.item.trackCount }) : t('views.rows.artist'), onclick: () => go(artistRouteOf(e.item)) });
                artistPhoto(el.querySelector('.shelf__art'), e.item.name, e.item.cover ? thumb(e.item.cover, 120) : '');
                return el;
            }
            return searchRow({ cover: e.item.cover, title: e.item.title, sub: ['Album', e.item.artist, e.item.year].filter(Boolean).join(' · '), onclick: () => openAlbumItem(e.item) });
        };
        const poolOf = () => mergeVersions([...r.tracks, ...webTracks], (x) => sourceKind(x, library), { strict: strictSearch() });
        // Strict Spotify: its songs do not stand in the best results; they have a row of their own below.
        const ranking = (pool = poolOf()) => rankSearch(q, { artists: [...r.artists, ...onlineArtists], albums: [...r.albums, ...webAlbums], tracks: strictSearch() ? pool.filter((x) => !isSpotifyResult(x)) : pool }, { maxArtists: 12, maxAlbums: 12 });
        const paintAll = () => {
            const pool = poolOf();
            const ranked = ranking(pool);
            const spotifyTop = strictSearch() ? pool.filter(isSpotifyResult).slice(0, 5) : [];
            const top = ranked.filter((e) => e.kind === 'track').slice(0, 5).map((e) => e.item);
            const best = ranked[0] || null;
            topBox.hidden = !best && !top.length && !spotifyTop.length;
            topList.replaceChildren(top.length ? trackRows({ tracks: top, ctx: { key: `search:top:${q}`, title: t('common.search') }, library, player, toast, covers: true }) : (spotifyTop.length ? '' : h('p', { class: 'muted' }, tx('views.search.nothing'))));
            bestEl.replaceChildren(best ? bestCard(best) : '');
            // Then a row of artists and a row of albums (Lucas, 18 Nov.: no mixed list).
            const rowArtists = ranked.filter((e) => e.kind === 'artist').map((e) => e.item);
            const rowAlbums = ranked.filter((e) => e.kind === 'album').map((e) => e.item);
            const secTitle = (label, k) => h('h2', { class: 'section__title' }, h('button', { type: 'button', class: 'search-sec-link', onclick: () => { filter = k; show(); } }, label));
            // An artist of the web: one of his songs in the results confirms his photo (8 Dec.: no namesake's face).
            const songOf = (name) => { const e = ranked.find((x) => x.kind === 'track' && x.item && fold(x.item.artist) === fold(name)); return e ? { title: e.item.title, album: e.item.album } : null; };
            const webArtist = (a) => onlineArtistCard(a.name, { go, library, hint: songOf(a.name) });
            mixedBox.replaceChildren(
                ...(rowArtists.length ? [h('section', { class: 'section search-row' }, secTitle(tx('common.artists'), 'artists'),
                    h('div', { class: 'grid grid--carousel grid--artists' }, rowArtists.map((a) => (a.id ? artistCard(a, go) : webArtist(a)))))] : []),
                ...(rowAlbums.length ? [h('section', { class: 'section search-row' }, secTitle(tx('common.albums'), 'albums'),
                    h('div', { class: 'grid grid--carousel' }, rowAlbums.map((a) => (a.id ? albumCard(a, go, library) : h('button', { class: 'card', onclick: () => openAlbumItem(a) },
                        art(thumb(a.cover || '', 300), { cls: 'card__art', alt: '' }), h('div', { class: 'card__title', dir: 'auto' }, a.title), h('div', { class: 'card__sub', dir: 'auto' }, a.artist || ''))))))] : []),
                ...(spotifyTop.length ? [h('section', { class: 'section search-row search-row--spotify' }, h('h2', { class: 'section__title' }, 'Spotify'),
                    h('p', { class: 'muted catalog__note' }, tx('views.search.spotifyStrictNote')),
                    trackRows({ tracks: spotifyTop, ctx: { key: `search:spotify-top:${q}`, title: t('views.search.ctx', { name: 'Spotify' }) }, library, player, toast, covers: true }))] : []));
            // The filters' own pages.
            const artists = ranked.filter((e) => e.kind === 'artist').map((e) => e.item);
            artistsGrid.replaceChildren(...artists.map((a) => (a.id ? artistCard(a, go) : webArtist(a))));
            const albums = ranked.filter((e) => e.kind === 'album').map((e) => e.item);
            albumsGrid.replaceChildren(...albums.map((a) => (a.id ? albumCard(a, go, library) : h('button', { class: 'card', onclick: () => openAlbumItem(a) },
                art(thumb(a.cover || '', 300), { cls: 'card__art', alt: '' }), h('div', { class: 'card__title', dir: 'auto' }, a.title), h('div', { class: 'card__sub', dir: 'auto' }, a.artist || '')))));
            paintFilters(artists.length, albums.length);
        };
        const songs = songResults(text, mine, sources);
        const views = { all: allBox, tracks: songs.el, artists: artistsSec, albums: albumsSec };
        const paintFilters = (nArtists = 0, nAlbums = 0) => {
            filterBar.replaceChildren(...[['all', tx('views.search.f.all')], ['tracks', t('common.tracks')], ['artists', tx('common.artists'), nArtists], ['albums', tx('common.albums'), nAlbums]].map(([k, label, n]) =>
                h('button', { type: 'button', role: 'tab', class: 'chip' + (k === filter ? ' is-on' : ''), 'aria-selected': k === filter ? 'true' : 'false', onclick: () => { filter = k; show(); } }, label)));
        };
        const show = () => {
            for (const [k, el] of Object.entries(views)) el.hidden = k !== filter;
            paintFilters();
        };
        paintAll();
        show();
        results.append(filterBar, allBox, songs.el, artistsSec, albumsSec);
        // Kaona Kit 1.2.0: the results one after the other, the words found highlighted (kit-gestures.js).
        searchGesture(results, text);
        const addOnline = (groups) => {
            webTracks = groups.flatMap((g) => g.tracks || []);
            if (webTracks.length) { const none = results.querySelector('.search-none'); if (none) none.remove(); }
            const haveA = new Set([...r.artists, ...onlineArtists].map((a) => normSearch(a.name)));
            const haveB = new Set([...r.albums, ...webAlbums].map((a) => normSearch(a.artist + '|' + a.title)));
            for (const s2 of webTracks) {
                const name = firstArtist(s2.artist);
                const k = normSearch(name);
                if (want.length >= 2 && k && !haveA.has(k) && (k.includes(want) || want.includes(k))) { haveA.add(k); onlineArtists.push({ name, cover: '', online: true }); }
                const al = String(s2.album || '').trim();
                const kb = normSearch(name + '|' + al);
                if (al && want.length >= 2 && !haveB.has(kb) && normSearch(al).includes(want)) { haveB.add(kb); webAlbums.push({ title: al, artist: name, cover: s2.cover || '', online: true }); }
            }
            paintAll();
            show();
        };
        songs.set('mine', { kind: 'mine', name: tx('views.search.mine'), tracks: mergeVersions(r.tracks, (x) => sourceKind(x, library), { strict: strictSearch() }) });
        if (parsed.text) catalogs(parsed.text, songs, mine, sources, addOnline); else songs.done();
    }
    // The services' catalogues, a moment after typing stops (their APIs count
    // calls); YouTube only on a click (101 units of quota a search). A
    // « source: » rule asks only the services it names.
    let catTimer = null;
    function catalogs(text, songs, mine, sources, onGroups = null) {
        clearTimeout(catTimer);
        if (text.trim().length < 2 || library.offlineNow) { songs.done(); return; }
        catTimer = setTimeout(async () => {
            const groups = await library.searchCatalogs(text, { kinds: sources.length ? sources : null }).catch(() => []);
            if (mine !== seq) return;
            for (const g of groups) songs.set(g.serverId, g);
            if (onGroups) { try { onGroups(groups); } catch { /* the songs still show */ } }
            songs.done();
        }, 450);
    }
    // After « Tout »: his songs (Jellyfin and the others), SoundCloud,
    // Spotify, the other catalogues, YouTube.
    const RANK = { mine: 0, soundcloud: 1, spotify: 2, youtube: 9 };
    const rankOf = (g) => (g.kind in RANK ? RANK[g.kind] : 5);
    // `remoteOnly` (the phone): the services' songs alone, his are in the one
    // list above; the block shows once one of them has something to say.
    function songResults(text, mine, sources, { remoteOnly = false, mineList = null } = {}) {
        const groups = new Map(); // key -> { kind, name, tracks, error, quota, serverId }
        let filter = 'all';
        let finished = false;
        let ytAsking = false;
        const chips = h('div', { class: 'chips song-filters', role: 'group', 'aria-label': tx('views.search.songFilters') });
        const notes = h('div', { class: 'song-notes' });
        const list = h('div');
        const el = h('div', { class: 'search-songs' }, h('h2', { class: 'section__title', style: { marginTop: '22px' } }, t('common.tracks')), chips, notes, list);
        const sorted = () => [...groups.entries()].sort((a, b) => rankOf(a[1]) - rankOf(b[1]));
        const keyOf = (s) => (String(s.artist || '').split(/,|&| feat\.? | ft\.? /i)[0] + '|' + String(s.title || '')).toLowerCase().replace(/\s+/g, ' ').trim();
        // « Tout »: one of each source in turn, his copy first; a song found twice once.
        // The same song found by two sources: one row, the first source's (his copy first), the
        // other's mark beside it (search-merge.js, Lucas, 17 nov.).
        function mixed() {
            const lists = sorted().map(([, g]) => g.tracks || []);
            const out = [];
            const seen = new Map(); // key -> index in out
            const k2 = (s) => workKey(s) || keyOf(s);
            for (let i = 0; lists.some((l) => i < l.length); i++) {
                for (const l of lists) {
                    const s = l[i];
                    if (!s) continue;
                    // Strict Spotify: its songs are in their own section, never one row with another source's.
                    if (strictSearch() && isSpotifyResult(s)) continue;
                    const key = k2(s);
                    if (seen.has(key)) {
                        const at = seen.get(key);
                        const kept = out[at];
                        const kind = sourceKind(s, library);
                        if (kind && kind !== sourceKind(kept, library) && !(kept.alsoOn || []).includes(kind)) out[at] = { ...kept, alsoOn: [...(kept.alsoOn || []), kind] };
                        continue;
                    }
                    seen.set(key, out.length);
                    out.push(s);
                }
            }
            return out;
        }
        // The phone: a service's song he has already is not shown again under his; his row gets the
        // service's mark instead.
        // Strict Spotify: the songs found on Spotify (his saved ones and the catalogue's), each once, apart.
        function spotifyRows() {
            if (!strictSearch()) return [];
            const seenIds = new Set();
            const out = [];
            for (const [, g] of sorted()) for (const s of g.tracks || []) if (isSpotifyResult(s) && !seenIds.has(s.id)) { seenIds.add(s.id); out.push(s); }
            return out;
        }
        function withoutMine(list) {
            if (!mineList) return list;
            const rows = new Map();
            for (const row of mineList.querySelectorAll('.row[data-track-id]')) {
                const tr = library.getTrackSync ? library.getTrackSync(row.dataset.trackId) : null;
                if (tr && !(strictSearch() && isSpotifyResult(tr))) rows.set(workKey(tr), row);
            }
            return list.filter((s) => {
                if (strictSearch() && isSpotifyResult(s)) return true;
                const row = rows.get(workKey(s));
                if (!row) return true;
                const kind = sourceKind(s, library);
                const box = row.querySelector('.row__also') || (() => { const b = alsoMarks([]); const src = row.querySelector('.row__src, .sc-credit'); if (src && src.parentNode) src.after(b); else return null; return b; })();
                if (box && !box.querySelector(`[data-kind="${kind}"]`)) box.append(...alsoMarks([kind]).childNodes);
                return false;
            });
        }
        const markOf = (g) => (g.kind === 'mine'
            ? ((library.servers || []).some((s) => s.kind === 'jellyfin') ? jellyfinMark('chip__mark') : null)
            : g.kind === 'spotify' ? spotifyMark('chip__mark') : g.kind === 'soundcloud' ? soundcloudMark('chip__mark') : null);
        const youtubeOk = () => library.youtubeOn && (!sources.length || sources.includes('youtube'));
        async function askYoutube() {
            ytAsking = true;
            paint();
            try {
                groups.set('youtube', { kind: 'youtube', name: 'YouTube', tracks: await library.searchYouTube(text) });
                filter = 'youtube';
            } catch (e) { toast(t('views.search.ytError', { msg: e.message || e }), 5000); }
            ytAsking = false;
            if (mine === seq) paint();
        }
        // A service that failed says why (SoundCloud paused by its quota, a
        // connection to renew) instead of leaving without a word, and can be
        // asked again alone (not when paused by its quota: it would only say
        // the same until then).
        function failed(key, g) {
            const msg = String(g.error);
            const named = msg.toLowerCase().includes(String(g.name).toLowerCase());
            const line = h('p', { class: 'muted catalog__note' }, named ? null : h('strong', null, g.name + ' : '), msg.charAt(0).toLocaleUpperCase() + msg.slice(1), ' ');
            if (!g.quota) {
                const retry = h('button', { class: 'btn', onclick: async () => {
                    retry.disabled = true;
                    const again = await library.searchCatalogs(text, { kinds: [g.kind] }).catch(() => []);
                    if (mine !== seq) return;
                    const fresh = again.find((x) => x.serverId === g.serverId);
                    if (fresh) groups.set(key, fresh);
                    paint();
                } }, t('views.search.catalogRetry'));
                line.append(retry);
            }
            return line;
        }
        function paint() {
            const has = (key) => !!(groups.get(key) && groups.get(key).tracks && groups.get(key).tracks.length);
            if (filter !== 'all' && !has(filter)) filter = 'all';
            const chip = (key, label, n, mark = null) => h('button', {
                type: 'button', class: 'chip' + (filter === key ? ' is-on' : ''), 'aria-pressed': filter === key ? 'true' : 'false',
                onclick: () => { filter = key; paint(); },
            }, mark, label, n == null ? null : h('span', { class: 'chip__n' }, String(n)));
            chips.replaceChildren(...[
                chip('all', tx('views.search.all'), mixed().length),
                ...sorted().filter(([key]) => has(key)).map(([key, g]) => chip(key, g.name, g.tracks.length, markOf(g))),
                youtubeOk() && !groups.has('youtube') && finished
                    ? h('button', { type: 'button', class: 'chip chip--ask', disabled: ytAsking, title: t('views.search.ytSearch') + ' —' + t('views.search.ytNote'), onclick: askYoutube }, icon('play', { size: 13 }), ytAsking ? t('views.search.ytSearching') : 'YouTube')
                    : null,
            ].filter(Boolean));
            const g = filter === 'all' ? null : groups.get(filter);
            notes.replaceChildren(...[
                ...sorted().filter(([, x]) => x.error).map(([key, x]) => failed(key, x)),
                g && g.kind === 'spotify' ? h('p', { class: 'muted catalog__note' }, t(strictSearch() ? 'views.search.spotifyStrictNote' : 'views.search.spotifyNote')) : null,
            ].filter(Boolean));
            const tracks = withoutMine(g ? g.tracks : mixed());
            if (remoteOnly) {
                // Only songs he has already: nothing to add under his.
                const any = tracks.length > 0 || [...groups.values()].some((x) => x.error) || (youtubeOk() && finished);
                el.hidden = !any;
                if (!any) { list.replaceChildren(); return; }
            }
            // Strict Spotify, « Tout »: its songs in a section of their own under the others.
            const apart = !g ? spotifyRows() : [];
            const spotifySection = apart.length ? [
                h('h3', { class: 'section__title search-spotify__title' }, 'Spotify'),
                h('p', { class: 'muted catalog__note' }, t('views.search.spotifyStrictNote')),
                trackRows({ tracks: apart, ctx: { key: `search:spotify:${text}`, title: t('views.search.ctx', { name: 'Spotify' }) }, library, player, toast, covers: true }),
            ] : [];
            list.replaceChildren(...(tracks.length
                ? [trackRows({ tracks, ctx: { key: `search:${filter}:${text}`, title: g ? t('views.search.ctx', { name: g.name }) : t('common.search') }, library, player, toast, covers: true }), ...spotifySection]
                : (spotifySection.length ? spotifySection : [h('p', { class: 'muted' }, finished ? t('views.search.noSongs') : t('views.search.searching'))])));
        }
        return {
            el,
            set(key, g) { groups.set(key, g); paint(); },
            done() { finished = true; paint(); },
        };
    }
    let timer = null;
    input.addEventListener('input', () => {
        syncFilterChips();
        clearTimeout(timer);
        timer = setTimeout(() => {
            // Typed (or said) just before leaving: the next screen keeps its address.
            if (!input.isConnected || !/^#\/search(\?|$)/.test(location.hash)) return;
            const text = input.value;
            history.replaceState(null, '', '#/search?q=' + encodeURIComponent(text));
            run(text).catch(console.error);
        }, 45);
    });
    if (q) run(q).catch(console.error);
    setTimeout(() => input.focus(), 0);
    // A phone (Lucas, 13 nov.: « la barre de recherche pourrait être à droite du mot
    // recherche. Ça serait plus clean. »): app.js seats the field in the top bar, on the
    // tab's own line (seatTopField); `home` is where it lives on a computer, and where it
    // comes back when the window gets wide again.
    const wrap = h('div', { class: 'search-wrap' }, input, voiceButton(input, toast));
    const home = h('div', { class: 'search-home' }, wrap);
    // On a computer the field sits on the title's line (Lucas, 17 Nov.: room saved in height).
    const view = page(tx('common.search'), null, filterBar, browse, results);
    view.classList.add('page--search');
    view.querySelector('.page__head').append(home);
    view.kaonaTopField = { el: wrap, home, input };
    return view;
}

// Voice search, where the system offers speech recognition (Chrome, Safari;
// nothing is shown elsewhere). French, words shown as they are heard.
export function voiceButton(input, toast) {
    const Rec = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!Rec) return null;
    let rec = null;
    const btn = h('button', { type: 'button', class: 'search-voice', 'aria-label': t('views.voice.label'), title: t('views.voice.label') });
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
    const stop = () => { if (rec) { try { rec.stop(); } catch { /* already stopped */ } } };
    // Another screen: what is still being said goes nowhere (stop() could
    // still deliver a final result, abort() does not).
    const abort = () => { if (rec) { try { rec.abort(); } catch { /* already stopped */ } } };
    btn.addEventListener('click', () => {
        if (rec) { stop(); return; }
        try { rec = new Rec(); } catch (e) { toast(t('views.voice.unavailable')); return; }
        rec.lang = dateLocale();
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.onresult = (e) => {
            // The field left the page (another screen, or the search drawn
            // again): no search for a screen nobody sees, no address replaced.
            if (!input.isConnected) { abort(); return; }
            const text = [...e.results].map((r) => r[0].transcript).join(' ').trim();
            input.value = text;
            input.dispatchEvent(new Event('input'));
            if (e.results[e.results.length - 1].isFinal) input.dispatchEvent(new Event('change'));
        };
        rec.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast(tx('views.voice.denied')); else if (e.error !== 'aborted' && e.error !== 'no-speech') toast(tx('views.voice.error', { msg: e.error })); };
        rec.onend = () => { rec = null; btn.classList.remove('is-on'); window.removeEventListener('hashchange', abort); };
        btn.classList.add('is-on');
        window.addEventListener('hashchange', abort);
        try { rec.start(); } catch { rec = null; btn.classList.remove('is-on'); window.removeEventListener('hashchange', abort); }
    });
    return btn;
}

// A stable hue per name, for the browse cards.
function hashHue(name) {
    let x = 0;
    for (const ch of String(name)) x = (x * 31 + ch.codePointAt(0)) % 360;
    return x;
}

// The queue: what plays now, what was queued by hand (played first), then what
// follows in the current context. Everything comes from player.queue(); the
// view only displays it and calls the player back.
// `embedded` (a phone): the same rows, tools and labels without the page's
// two tabs, for the queue's tab of the « now playing » sheet (mobile.js), which
// has them in its header; `onNow` is its way back to the player's tab, and
// `firstRows` how many rows it already showed (drawn again at once, so its
// scroll stays where it was).
export function viewQueue({ library, player, go, toast, sleep, platform = null, book = null, autoplay = null, feedback = null, queueFill = null }, { embedded = false, onNow = null, firstRows = 0 } = {}) {
    const title = tx('common.queue');
    if (!player) return embedded ? empty(tx('views.queue.noPlayer')) : page(title, null, empty(tx('views.queue.noPlayer')));
    const q = player.queue();
    const st = player.state();
    const resolve = (id) => library.getTrackSync(id) || player.getTrack(id) || null;
    const user = q.queue.map((id, index) => ({ index, t: resolve(id) })).filter((x) => x.t);
    const known = q.next.map((id) => resolve(id));
    // Each one with its place in the context's order (jumpTo, removeFromNext).
    const upNext = known.map((t, off) => (t ? { ...t, __off: off } : null)).filter(Boolean);
    const pending = (id) => !!(queueFill && queueFill.pending(id));
    const gone = goneCount(q, resolve, pending);
    const now = st.track ? (resolve(st.track) || (st.trackData ? { ...st.trackData, albumKey: null } : null)) : null;
    const nowCover = st.trackData ? st.trackData.cover : '';

    // "Play now" keeps the context: the track goes first in the queue and the
    // player moves on to it. With nothing loaded, the player loads it paused.
    const playNow = (id) => {
        player.playNext([id]);
        const current = player.state().track;
        if (current && current !== id) player.next(); else player.play();
    };
    // « ✦ Last.fm + SoundCloud »: who suggested it; hovered or focused, the
    // card « Pourquoi ce titre ? » (reco-why.js, set up by app.js). A button
    // (as the bar's pill): Enter or Space opens the sheet, never the play / pause shortcut.
    const recoTag = (t) => {
        const label = book ? book.label(t.id) : '';
        if (!label) return null;
        // A button with a mouse only (a click opens the sheet, reco-why.js): on a
        // touch screen a click on the row plays it (VoiceOver, TalkBack too), and
        // « Pourquoi ce titre ? » is in the « … » menu: the badge is its text only.
        const mouse = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;
        return h('span', { class: 'reco-tag', dataset: { whyId: t.id }, ...(mouse ? { tabindex: '0', role: 'button', 'aria-label': tx('reco.why.title') + ' · ' + tx('reco.suggestedBy', { sources: label }) } : {}) }, ' · ✦ ' + label);
    };
    // 👍 / 👎 on a song the suite or a song's radio put in (feedback.js, and
    // the book weighs its sources): 👎 takes it out, the lane's next one in
    // its place (autoplay.dismiss). Always shown: rating is the point here.
    const rate = (t) => {
        if (!feedback || !autoplay || typeof autoplay.suggested !== 'function' || !autoplay.suggested(t.id)) return null;
        const btn = (value, label, glyph) => h('button', {
            type: 'button', class: 'reco-rate__btn' + (feedback.of(t.id) === value ? ' is-on' : ''), title: label, 'aria-label': label,
            'aria-pressed': feedback.of(t.id) === value ? 'true' : 'false',
            onclick: async (e) => {
                e.stopPropagation();
                const box = e.currentTarget.parentNode;
                const now = await feedback.set(t.id, value, t);
                for (const b of box.children) { const on = b.dataset.value === now; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
                if (now === 'up') toast(tx('reco.rate.upToast'));
                if (now === 'down') toast(autoplay.dismiss(t.id) ? tx('reco.rate.downSwapped') : tx('reco.rate.downToast'));
            },
            dataset: { value },
        }, glyph);
        return h('span', { class: 'reco-rate' }, btn('up', tx('reco.rate.up'), icon('more', { size: 15 })), btn('down', tx('reco.rate.down'), icon('less', { size: 15 })));
    };
    // A right click (mouse): the track's menu, as in the other lists (« Pourquoi ce titre ? » there too).
    const rowMenu = (t) => (e) => {
        if (!window.matchMedia('(hover: hover)').matches) return;
        e.preventDefault();
        const remove = e.currentTarget.querySelector('[data-unqueue]');
        trackSheet(t, { addToPlaylist: choosePlaylistFn, removeFromQueue: remove ? () => remove.click() : null, saveQueue: onSheet() && savableIds.length ? onSaveQueue : null, at: { x: e.clientX, y: e.clientY } });
    };
    // With a mouse, a click selects a song and a double click plays it (Lucas, 17 Nov.: « cliquer une fois pour
    // sélectionner… cliquer deux fois pour jouer »); Ctrl/Shift add to the selection; Suppr removes the ones
    // selected (their [data-unqueue]). A touch screen keeps its one tap to play.
    const mouse = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(hover: hover)').matches;
    const pick = (onPlay) => ({
        onclick: (e) => {
            if (!mouse()) { onPlay(); return; }
            if (e.target.closest('button, a, input, .row__grip')) return;
            const el = e.currentTarget;
            const page = el.closest('.page--queue, .qpanel, .list') || el.parentElement;
            if (!(e.ctrlKey || e.metaKey || e.shiftKey)) for (const x of (page.closest('.page--queue') || page).querySelectorAll('.row.is-selected')) if (x !== el) x.classList.remove('is-selected');
            el.classList.toggle('is-selected', (e.ctrlKey || e.metaKey || e.shiftKey) ? !el.classList.contains('is-selected') : true);
            el.focus({ preventScroll: true });
        },
        ondblclick: (e) => { if (!mouse() || e.target.closest('button, a, input')) return; e.currentTarget.classList.remove('is-selected'); onPlay(); },
    });
    const removeSelected = (e) => {
        if (e.key !== 'Delete' && e.key !== 'Backspace') return;
        const root = e.currentTarget;
        const sel = [...root.querySelectorAll('.row.is-selected')];
        if (!sel.length) return;
        e.preventDefault();
        // From the last one up: the indexes of the ones above stay right.
        for (const el of sel.reverse()) { const b = el.querySelector('[data-unqueue]'); if (b) b.click(); }
    };
    const row = (n, t, acts, onPlay, dragIndex = null) => h('div', {
        class: 'row', dataset: { trackId: t.id, index: dragIndex == null ? null : String(dragIndex) }, role: 'button', tabindex: '0',
        draggable: dragIndex == null ? null : 'true',
        ...pick(onPlay),
        oncontextmenu: rowMenu(t),
        onkeydown: (e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPlay(); } },
    },
        h('span', { class: 'row__n' }, dragIndex == null ? null : h('span', { class: 'row__grip', 'aria-hidden': 'true' }, '⋮⋮'), n),
        h('span', { class: 'row__title row__title--art' }, art(thumb(t.cover || '', 96), { cls: 'row__art', alt: '' }), h('span', { class: 'row__tt' }, t.title, h('small', null, t.artist && artistRoute(t, library) ? h('a', { class: 'row__link', href: '#' + artistRoute(t, library), onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation() }, t.artist) : t.artist, recoTag(t)))),
        // The 👍 / 👎 in the album's column (often empty for a suggestion): the title keeps its room.
        (() => { const r = rate(t); return r ? h('span', { class: 'row__sub row__sub--rate' }, h('span', { class: 'row__album' }, t.album || ''), r) : h('span', { class: 'row__sub' }, t.album || ''); })(),
        acts,
        h('span', { class: 'row__time' }, t.durationMs ? fmtTime(t.durationMs / 1000) : (t.duration ? fmtTime(t.duration) : '')),
        h('span'),
        moreBtn(t));
    const listHead = () => h('div', { class: 'row row--head' },
        h('span', null, '#'), h('span', null, t('views.rows.title')), h('span', null, 'Album'), h('span'), h('span', { class: 'row__time' }, t('views.rows.time')), h('span'));

    const savableIds = collectQueueIds(player);
    const onSaveQueue = async () => {
        if (!savableIds.length) return;
        const defName = q.ctx && q.ctx.title ? tx('views.queue.saveDefault', { title: q.ctx.title }) : tx('common.queue');
        const name = await promptSheet(tx('views.queue.saveTitle'), defName, { ok: tx('views.library.create') });
        if (!name) return;
        try {
            const res = await saveQueueAsPlaylist(library, player, name);
            if (res) {
                toast(tx('views.queue.saved', { name: name.trim(), n: res.count }));
                if (res.playlist && res.playlist.id) go('/playlist/' + encodeURIComponent(res.playlist.id));
            }
        } catch (e) {
            toast(e.message || String(e));
        }
    };
    // The queue's tools sit with « Voir l'album » in the « En cours » card;
    // with nothing playing, in the page's head. On the desktop the timer is
    // the bar's moon (bar-sleep.js): its select stays here on a phone only.
    // Their icons are for the narrow panel on the right (suite-look.css), where the words would take three lines.
    // The sheet's panel has no row of tools: « Vider » by the list's name, the others in the panel's right click.
    const queueMenu = (e) => {
        if (e.target.closest('.row, button, a, input') || !mouse()) return;
        e.preventDefault();
        openActionSheet({
            title, at: { x: e.clientX, y: e.clientY },
            items: queueTools().filter((b) => !b.disabled).map((b) => ({ iconHtml: b.querySelector('.qtool__icon').innerHTML || b.querySelector('.qtool__icon').outerHTML, label: b.title, onclick: () => b.click() })),
        });
    };
    const queueTool = (name, text, title, disabled, onclick) => h('button', { type: 'button', class: 'btn', disabled, title, onclick }, icon(name, { size: 18, cls: 'qtool__icon' }), h('span', { class: 'qtool__label' }, text));
    const queueTools = () => [
        queueTool('playlistAdd', tx('views.queue.save'), tx('views.queue.saveTitle'), !savableIds.length, onSaveQueue),
        queueTool('shuffle', tx('views.queue.shuffle'), tx('views.queue.shuffleTitle'), user.length < 2, () => { shuffleUserQueue(player); toast(tx('views.queue.shuffled')); }),
        queueTool('dedupe', tx('views.queue.dedupe'), tx('views.queue.dedupeTitle'), user.length < 1, () => { const r = dedupeUserQueue(player, library); const n = typeof r === 'number' ? r : (r && r.removed) || 0; toast(n > 0 ? tx('views.duplicatesRemoved', { n }) : tx('views.queue.noDuplicates')); }),
        queueTool('trash', tx('views.queue.clear'), tx('views.queue.clear'), !user.length, () => { player.clearQueue(); toast(tx('views.queue.cleared')); }),
    ];
    // Dropping a row elsewhere rewrites the user's queue in the new order.
    const reorderUser = (from, to) => {
        const order = movedIds(user.map((x) => x.t.id), from, to);
        player.clearQueue();
        player.addToQueue(order);
    };
    // In the context: the songs up to the one moved are queued by hand, in the new order.
    const reorderCtx = (from, to) => {
        const end = Math.max(from, to);
        const ids = upNext.slice(0, end + 1).map((x) => x.id);
        const [moved] = ids.splice(from, 1);
        ids.splice(to, 0, moved);
        const queued = new Set(q.queue);
        const fresh = ids.filter((id) => !queued.has(id));
        if (fresh.length) player.addToQueue(fresh);
    };
    // « Choisir la suite » (recommend.js, autoplay.choices()): the lanes the
    // suite or a song's radio offers for this context, one chip each.
    const lanes = autoplay && typeof autoplay.choices === 'function'
        ? laneChips(autoplay.choices(), { choose: (key) => autoplay.choose(key), resolve, toast })
        : null;

    // A phone (Lucas, 13 nov.: « les blocs sont simples d'utilisation et
    // faciles à swiper […] on peut swiper de gauche à droite et aussi
    // réordonner »): two tabs on the back arrow's line (« Lecture en cours »
    // opens the player's screen, this one says how many songs wait), then
    // plain rows: a grip to hold and drag, the cover, title and artist, a ×.
    // The song playing is tinted and wears a mark instead of the ×. A tap, a
    // swipe, a long press and the grip are mobile.js' (setupRows,
    // setupTouchSort), found by the same hooks as before: .row[data-track-id],
    // [data-unqueue], .row__grip, list.kaonaReorder. The player keeps no
    // history (queue-rows.js): nothing is shown above the song playing.
    const phoneQueue = () => {
        const m = queueModel(q, st, resolve, pending);
        const rows = queueRows(m);
        const openNow = () => { if (onNow) { haptic(); onNow(); } else if (now && typeof player.openFullscreen === 'function') { haptic(); player.openFullscreen(); } };
        const tabs = embedded ? null : h('div', { class: 'qtabs', role: 'tablist' },
            h('button', { type: 'button', class: 'qtabs__tab', role: 'tab', 'aria-selected': 'false', disabled: !now, onclick: openNow }, tx('mobile.queue.tabNow')),
            h('button', { type: 'button', class: 'qtabs__tab is-active', role: 'tab', 'aria-selected': 'true' }, `${title} (${m.count})`));
        const label = (text) => h('h2', { class: 'qlabel' }, text);
        const qrow = (t, { onPlay, remove = null, index = null, playing = false }) => h('div', {
            class: 'row row--q' + (playing ? ' is-now' : ''), dataset: index == null ? { trackId: t.id } : { trackId: t.id, index: String(index) }, role: 'button', tabindex: '0',
            ...pick(onPlay),
            oncontextmenu: rowMenu(t),
            onkeydown: (e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPlay(); } },
        },
            // The song playing has no place to be moved to: a gap, so the covers line up.
            index == null ? h('span', { class: 'row__gap', 'aria-hidden': 'true' }) : h('span', { class: 'row__grip', 'aria-hidden': 'true' }, icon('grip', { size: 20 })),
            h('span', { class: 'row__title row__title--art' }, art(thumb(t.cover || '', 96), { cls: 'row__art', alt: '' }), h('span', { class: 'row__tt' }, h('span', { class: 'row__t', dir: 'auto' }, t.title), h('small', null, t.artist, recoTag(t)))),
            rate(t),
            playing
                ? h('span', { class: 'row__playing', role: 'img', 'aria-label': tx('mobile.from.nowPlaying') }, icon('playing', { size: 20 }))
                : h('button', { type: 'button', class: 'row__x', title: tx('views.queue.removeTitle'), 'aria-label': tx('common.remove'), dataset: { unqueue: '1' }, onclick: (e) => { e.stopPropagation(); remove(); } }, icon('close', { size: 18 })));
        // A long queue (500 songs by hand): the first screens now, the rest in batches.
        const first = Math.max(FIRST_ROWS, firstRows || 0);
        const fill = (rows, make, onReorder) => {
            const list = h('div', { class: 'list list--q' }, ...rows.slice(0, first).map(make));
            if (rows.length > first) fillLater(list, rows.length, first, (i) => make(rows[i], i));
            list.kaonaReorder = onReorder; // held by its grip (mobile.js setupTouchSort)
            return list;
        };
        return h('div', { class: embedded ? 'np-q page--queue page--qphone' : 'page page--queue page--qphone', onkeydown: removeSelected, oncontextmenu: embedded && onSheet() ? queueMenu : null },
            tabs,
            embedded && onSheet() ? null : h('div', { class: 'page__actions qtools' }, ...queueTools(), sleep && sleep.status().active ? h('span', { class: 'page__count' }, sleepLabel(sleep.status())) : null),
            now
                ? [label(st.from === 'queue' ? t('views.queue.nowFromQueue') : t('views.queue.nowFrom', { ctx: q.ctx.title || t('views.queue.playback') })),
                    h('div', { class: 'list list--q' }, qrow({ ...now, cover: nowCover || now.cover }, { playing: true, onPlay: openNow })),
                    soundcloudCredit(now)]
                : empty(tx('views.queue.nothing'), tx('views.queue.nothingSub')),
            // One list, in play order (Lucas, 13 nov.: « deux rubriques […] c'est un peu
            // confus, on ne peut pas réorganiser la file d'attente parmi ces deux
            // rubriques »): what was queued by hand then what follows from the context,
            // without a break; a row dropped anywhere plays at that place (queue-rows.js
            // planMove). Where the context's songs come from stays said, small, by the label.
            h('h2', { class: 'qlabel qlabel--src' }, t('views.queue.upNext'), m.next.length > 0 && q.ctx.title ? h('small', { class: 'qlabel__src', dir: 'auto' }, q.ctx.title) : null,
                embedded && onSheet() && user.length ? h('button', { type: 'button', class: 'qlabel__clear', onclick: () => { player.clearQueue(); toast(tx('views.queue.cleared')); } }, tx('setSheet.clear')) : null),
            m.gone ? h('p', { class: 'muted qnote' }, t('views.queue.gone', { n: m.gone })) : null,
            lanes,
            rows.length
                ? fill(rows, ({ lane, at, t: track }, i) => qrow(track, {
                    index: i,
                    remove: () => takeOut(player, { lane, at, id: ((lane === 'user' ? q.queue : q.next) || [])[at] }),
                    onPlay: () => { if (!jumpTo(player, lane === 'user' ? { user: at } : { next: at })) playNow(track.id); },
                }), (from, to) => {
                    const listEl = typeof document !== 'undefined' ? document.querySelector('.page--queue .list--q') : null;
                    const km = typeof globalThis !== 'undefined' ? globalThis.KaonaMotion : null;
                    if (listEl && km && typeof km.flip === 'function') {
                        km.flip(listEl, () => { runMove(player, planMove(rows, from, to)); });
                    } else {
                        runMove(player, planMove(rows, from, to));
                    }
                })
                : h('p', { class: 'muted qnote' }, now ? t('views.queue.lastOfCtx') : t('views.queue.nothingNext')));
    };
    if (embedded || phone.matches) return phoneQueue();

    // On a phone the timer is set from the player (« … » › Minuteur): no select here.
    const head = h('div', { class: 'page__head' },
        h('h1', { class: 'page__title' }, title),
        user.length ? h('span', { class: 'page__count' }, t('views.queue.count', { n: user.length })) : null,
        sleep && sleep.status().active ? h('span', { class: 'page__count' }, sleepLabel(sleep.status())) : null,
        h('div', { class: 'page__actions' }, ...(now ? [] : queueTools())));

    const nowBlock = now
        ? h('div', { class: 'hero hero--now' },
            art(nowCover, { cls: 'hero__art hero__art--sm', alt: now.title }),
            h('div', null,
                h('div', { class: 'hero__kind' }, st.from === 'queue' ? t('views.queue.nowFromQueue') : t('views.queue.nowFrom', { ctx: q.ctx.title || t('views.queue.playback') })),
                h('h2', { class: 'hero__title hero__title--sm' }, now.title),
                // The album's name opens it (« Voir l'album »).
                h('div', { class: 'hero__sub' }, now.artist || '', now.artist && now.album ? ' · ' : '',
                    now.album && now.albumKey
                        ? h('button', { type: 'button', class: 'hero__album', title: tx('views.queue.seeAlbum'), onclick: () => go('/album/' + encodeURIComponent(now.albumKey)) }, now.album)
                        : (now.album || '')),
                soundcloudCredit(now),
                h('div', { class: 'hero__actions' }, ...queueTools())))
        : empty(tx('views.queue.nothing'), tx('views.queue.nothingSub'));

    const userSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.queue.upNext')),
        gone ? h('p', { class: 'muted', style: { fontSize: '12px' } }, t('views.queue.gone', { n: gone })) : null,
        user.length
            ? (() => {
                const list = h('div', { class: 'list' }, listHead(), ...user.map(({ index, t: track }, i) => row(i + 1, track,
                    h('span', { class: 'row__acts row__acts--show' }, miniBtn(t('common.remove'), t('views.queue.removeTitle'), (e) => unqueueGesture(e && e.currentTarget && e.currentTarget.closest('.row'), () => takeOut(player, { lane: 'user', at: index, id: q.queue[index] })), { dataset: { unqueue: '1' } })),
                    () => { if (!jumpTo(player, { user: index })) playNow(track.id); }, i)));
                makeSortable(list, reorderUser);
                return list;
            })()
            : h('p', { class: 'muted' }, t('views.queue.userEmpty')));

    const ctxSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, q.ctx.title ? t('views.queue.nextIn', { title: q.ctx.title }) : t('views.row.next')),
        lanes,
        upNext.length
            ? (() => {
                // A tap: it plays and the songs before it leave (jumpTo). « Retirer »
                // (data-unqueue): the « ⋯ » menu, a long press and a swipe left find it.
                const list = h('div', { class: 'list' }, listHead(), ...upNext.map((t, i) => row(i + 1, t,
                    queueActions(t, player, toast, miniBtn(tx('common.remove'), tx('views.queue.removeTitle'), (e) => unqueueGesture(e && e.currentTarget && e.currentTarget.closest('.row'), () => takeOut(player, { lane: 'next', at: t.__off, id: q.next[t.__off] })), { dataset: { unqueue: '1' } })),
                    () => { if (!jumpTo(player, { next: t.__off })) playNow(t.id); }, i)));
                makeSortable(list, reorderCtx);
                return list;
            })()
            : h('p', { class: 'muted' }, now ? t('views.queue.lastOfCtx') : t('views.queue.nothingNext')));

    return h('div', { class: 'page page--queue', onkeydown: removeSelected }, head, nowBlock, userSection, ctxSection);
}

/** Sources: on the sheet, in Réglages' own column and cards, with the way back to it. */
function sourcesPage(go, ...parts) {
    const el = page(...parts);
    if (!onSheet()) return el;
    el.classList.add('page--sources');
    const back = h('button', { type: 'button', class: 'page__crumb', onclick: () => go('/settings?tab=general') }, sheetIcon('chevron'), h('span', null, t('common.settings')));
    el.prepend(back);
    for (const sec of el.querySelectorAll(':scope > .section')) {
        const title = sec.querySelector('.section__title');
        const kids = [...sec.children].filter((x) => x !== title && !x.contains(title));
        if (title) title.className = 'kset__h';
        sec.classList.add('kset');
        const card = h('div', { class: 'kset__card' });
        sec.append(card);
        card.append(...kids);
    }
    return el;
}

// A folder's name: « Musique du téléphone » for an Android phone's storage.
const folderLabel = (p) => (/^\/storage\/emulated\/\d+\/?$/.test(String(p)) ? t('views.sources.phoneMusic') : lastSegment(p));

export function viewSources({ library, platform, kaona, toast, rerender, go, openPassingFile = null }) {
    const scanning = library.scanning;
    const phone = !!platform.mobile;
    const iphone = platform.os === 'ios';
    const pct = scanning && scanning.total ? Math.round((scanning.scanned / scanning.total) * 100) : 0;
    // The iPhone (library.js localFolders): a folder is named as Files names it, its path means
    // nothing to read; one iOS no longer gives is said so, with « Choisir à nouveau ».
    const folderName = (f) => (f.key === 'docs' ? t('localMusic.docs') : f.name || folderLabel(f.path));
    const folderPlace = (f) => (!f.key ? f.path : f.key === 'docs' ? t('localMusic.docsPlace') : f.cloud ? 'iCloud Drive' : '');

    const folderRows = library.folders.map((f) => h('div', { class: 'source' },
        h('div', { class: 'source__main' },
            h('div', { class: 'source__name' }, folderName(f)),
            folderPlace(f) ? h('div', { class: 'source__meta' }, folderPlace(f)) : null,
            h('div', { class: 'muted', style: { fontSize: '12px' } },
                scanning && scanning.folder === f.path
                    ? t('views.sources.scanning', { n: scanning.scanned, of: scanning.total || '?' })
                    : t('views.album.trackCount', { n: f.trackCount }) + (f.lastScanAt ? t('views.sources.scannedOn', { date: dayAndTime(f.lastScanAt) }) : t('views.sources.neverScanned'))),
            f.missing ? h('div', { class: 'muted', style: { fontSize: '12px' } }, t('localMusic.missing')) : null,
            f.notDownloaded ? h('div', { class: 'muted', style: { fontSize: '12px' } }, t('localMusic.notDownloaded', { n: f.notDownloaded })) : null,
            f.unread ? h('div', { class: 'muted', style: { fontSize: '12px' } }, t('localMusic.unread', { n: f.unread, formats: (f.unreadFormats || []).join(', ') })) : null,
            scanning && scanning.folder === f.path ? h('div', { class: 'progress' }, h('div', { class: 'progress__bar', style: { width: pct + '%' } })) : null),
        f.missing && f.key && f.key !== 'docs' ? h('button', {
            class: 'btn', disabled: !!scanning,
            onclick: async () => {
                try {
                    const r = await library.relinkFolder(f.path);
                    if (r) toast(t('views.sources.indexed', { n: r.count }));
                } catch (e) { toast(e.message || String(e), 6000); }
            },
        }, t('localMusic.relink')) : null,
        h('button', {
            class: 'btn btn--danger', disabled: !!scanning,
            onclick: async () => {
                if (!await askConfirm(t('views.sources.removeFolderConfirm', { name: folderName(f) }))) return;
                await library.removeFolder(f.path);
                toast(t('views.sources.folderRemoved'));
            },
        }, t('common.remove'))));

    const folders = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.albums.localFolders')),
        // The iPhone's local music: the app's own folder in the Files app.
        iphone ? h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t('localMusic.note')) : null,
        platform.canScanFolders
            ? h('div', { class: 'form__row', style: { marginBottom: '12px' } },
                h('button', {
                    // On an Android phone, its storage once: then « Tout rescanner ». The iPhone adds folders of Files.
                    class: 'btn btn--primary', disabled: !!scanning || (phone && !iphone && library.folders.length > 0),
                    onclick: async () => {
                        try {
                            const r = await library.addFolders();
                            if (r.picked.length) toast(t('views.sources.indexed', { n: r.count }) + (r.errors.length ? t('views.sources.skipped', { n: r.errors.length }) : ''));
                        } catch (e) { toast(phone ? (e.message || String(e)) : t('common.error', { msg: e.message || e }), 6000); }
                    },
                }, iphone ? t('localMusic.addFolder') : phone ? t('views.sources.addPhoneMusic') : t('views.sources.addFolders')),
                h('button', {
                    class: 'btn', disabled: !!scanning || !library.folders.length,
                    onclick: async () => {
                        try {
                            const r = await library.rescan();
                            const shut = r.unreadable || [];
                            if (shut.length) toast(t('views.sources.unreadable', { names: shut.map((p) => p.split(/[\\/]/).filter(Boolean).pop() || p).join(', ') }), 8000);
                            else toast(t('views.sources.indexed', { n: r.count }));
                        }
                        catch (e) { toast(t('common.error', { msg: e.message || e })); }
                    },
                }, t('views.sources.rescan')),
                // The iPhone: one file of the Files app, played without joining the library.
                openPassingFile ? h('button', { class: 'btn', onclick: () => openPassingFile() }, t('localMusic.openFile')) : null)
            : h('p', { class: 'muted' }, platform.mobile && platform.kind === 'tauri'
                ? t('views.sources.foldersMobile')
                : t('views.sources.foldersDesktopOnly')),
        platform.canScanFolders && !platform.mobile ? h('p', { class: 'muted source__nas' }, t('views.sources.foldersNas')) : null,
        ...folderRows,
        !library.folders.length && platform.canScanFolders
            ? h('div', { class: 'empty' }, h('strong', null, t('views.sources.noFolder')), iphone ? t('localMusic.note') : phone
                ? t('views.sources.phoneMusicSub')
                : t('views.sources.noFolderSub'))
            : null);

    const isDemo = (s) => !!library.demoSourceId && s.id === library.demoSourceId();
    // Every row, a server whose music is off too (« Musique de ce serveur »).
    const serverRows = (library.allServers || library.servers).map((s) => h('div', { class: 'source' },
        h('div', { class: 'source__main' },
            h('div', { class: 'source__name' }, s.name),
            h('div', { class: 'source__meta' }, s.kind === 'uppwind' ? `${s.url} · ${s.username || t('views.sources.allArtists')}` : s.kind === 'soundcloud' ? t('views.sources.scMeta', { user: s.username }) : s.kind === 'spotify' ? t('views.sources.spotifyMeta') : `${s.url} · ${s.username}${s.kind === 'jellyfin' ? ' · Jellyfin' : s.kind === 'emby' ? ' · Emby' : s.kind === 'plex' ? ' · Plex' : ''}`),
            h('div', { class: 'muted', style: { fontSize: '12px' } }, s.lastOkAt ? t('views.sources.reachedOn', { date: dayAndTime(s.lastOkAt) }) : t('views.sources.neverReached')),
            library.movedNote && library.movedNote(s.id) ? h('div', { class: 'form__error' }, library.movedNote(s.id))
                : library.isAccessExpired && library.isAccessExpired(s.id) ? h('div', { class: 'form__error' }, t('sources.expiredToast', { name: s.name }))
                : library.isAccessDenied && library.isAccessDenied(s.id) ? h('div', { class: 'form__error' }, t('sources.deniedToast', { name: s.name })) : null,
            askedNote({ library, toast, server: s, rerender }),
            // Its spare address, and which one answers now.
            s.kind === 'jellyfin' && library.spareUrl(s.id) ? h('div', { class: 'muted', style: { fontSize: '12px' } },
                t('views.sources.spareSet', { url: library.spareUrl(s.id) }), ' · ', t('views.sources.spareInUse', { url: library.serverBase(s.id) || s.url })) : null,
            // A Jellyfin shared with Kaona Video: its music in Music, or not (off for one given by Video).
            // The demonstration catalogue (the label's, added on a first installation): shown, or hidden in one click.
            (s.kind === 'jellyfin' || isDemo(s)) && library.setServerMusic ? h('label', { class: 'check', style: { marginTop: '6px' } },
                h('input', { type: 'checkbox', checked: library.musicOn(s.id), onchange: async (e) => {
                    const on = !!e.target.checked;
                    try {
                        await library.setServerMusic(s.id, on);
                        toast(isDemo(s) ? t(on ? 'views.demo.shownToast' : 'views.demo.hiddenToast') : t(on ? 'views.sources.musicOnToast' : 'views.sources.musicOffToast', { name: s.name }));
                    } catch (ex) { toast(t('views.failed', { msg: ex.message || ex }), 5000); }
                    rerender();
                } }),
                h('span', null, isDemo(s) ? t('views.demo.show') : t('views.sources.music'),
                    isDemo(s) ? h('small', { class: 'muted', style: { display: 'block' } }, t('views.demo.sub'))
                        : library.musicOn(s.id) ? null : h('small', { class: 'muted', style: { display: 'block' } }, t('views.sources.musicOffSub')))) : null),
        h('button', {
            class: 'btn btn--danger',
            onclick: async () => {
                // SoundCloud and Spotify: off this device only (their link stays,
                // « Déconnecter » ends it). The others: off every device of the account.
                const service = s.kind === 'soundcloud' || s.kind === 'spotify';
                const everywhere = kaona.isSignedIn() && !service;
                if (!await askConfirm(everywhere
                    ? t('views.sources.removeEverywhereConfirm', { name: s.name })
                    : kaona.isSignedIn() ? t('views.sources.removeAccountConfirm', { name: s.name }) : t('views.sources.removeServerConfirm', { name: s.name }))) return;
                await library.removeEverywhere(s.id);
                toast(everywhere ? t('views.sources.removedEverywhere', { name: s.name }) : kaona.isSignedIn() ? t('views.sources.removedHere', { name: s.name }) : t('views.sources.serverRemoved'));
            },
        }, t('common.remove')),
        reconnectButton({ library, toast, server: s, rerender }),
        // A new address for the same server: its songs, playlists and downloads stay. An Emby is on this device only.
        ['jellyfin', 'emby', 'subsonic'].includes(s.kind) ? h('button', {
            class: 'btn', title: t(s.kind === 'emby' ? 'views.sources.changeAddressHere' : 'views.sources.changeAddressTitle'),
            onclick: async () => {
                const url = await promptSheet(t(s.kind === 'emby' ? 'views.sources.changeAddressHere' : 'views.sources.changeAddressTitle'), s.url, { placeholder: 'https://' });
                if (!url || url.trim() === s.url) return;
                try {
                    await library.changeServerAddress(s.id, url);
                    toast(t(s.kind === 'emby' ? 'views.sources.addressChangedHere' : 'views.sources.addressChanged', { name: s.name }));
                    rerender();
                } catch (e) { toast(t('views.failed', { msg: e.message || e }), 5000); }
            },
        }, t('views.sources.changeAddress')) : null,
        s.kind === 'jellyfin' ? h('button', {
            class: 'btn', title: t('views.sources.authorizeTitle'),
            onclick: async () => {
                const code = await promptSheet(t('views.sources.authorize'), '', { placeholder: t('views.sources.codePlaceholder'), ok: t('views.sources.authorizeOk') });
                if (!code) return;
                try { await library.authorizeQuickConnect(s.id, code); toast(t('views.sources.authorized', { name: s.name })); } catch (e) { toast(t('views.failed', { msg: e.message || e }), 5000); }
            },
        }, t('views.sources.authorize')) : null,
        s.kind === 'jellyfin' ? h('button', {
            class: 'btn', title: t('views.sources.spareTitle'),
            onclick: async () => {
                const url = await promptSheet(t('views.sources.spareTitle'), library.spareUrl(s.id), { placeholder: t('views.sources.sparePlaceholder') });
                if (!url) return;
                try {
                    const clean = await library.setSpareUrl(s.id, url);
                    toast(t('views.sources.spareSet', { url: clean }));
                    rerender();
                } catch (e) { toast(t('views.failed', { msg: e.message || e }), 5000); }
            },
        }, t('views.sources.spare')) : null,
        s.kind === 'jellyfin' && library.spareUrl(s.id) ? h('button', {
            class: 'btn',
            onclick: async () => {
                await library.setSpareUrl(s.id, '');
                toast(t('views.sources.spareRemoved'));
                rerender();
            },
        }, t('views.sources.spareRemove')) : null));

    const err = h('div', { class: 'form__error' });
    const name = h('input', { type: 'text', placeholder: t('views.sources.namePlaceholder'), autocomplete: 'off' });
    const url = h('input', { type: 'url', placeholder: t('views.sources.urlPlaceholder'), required: true, autocomplete: 'off' });
    const user = h('input', { type: 'text', placeholder: t('views.sources.userPlaceholder'), required: true, autocomplete: 'username' });
    const pass = h('input', { type: 'password', placeholder: t('views.sources.passPlaceholder'), required: true, autocomplete: 'current-password' });
    const submit = h('button', { class: 'btn btn--primary', type: 'submit' }, t('views.sources.testAdd'));
    // The server's type: found by itself (Jellyfin, then Subsonic: Navidrome, Ampache…), Emby, or Plex.
    const typeSel = h('select', { class: 'select', 'aria-label': t('views.sources.type'),
        onchange: () => showType() },
        h('option', { value: 'auto' }, t('views.sources.typeAuto')),
        h('option', { value: 'emby' }, 'Emby'),
        h('option', { value: 'plex' }, 'Plex'));
    const plexList = h('div', { class: 'plex-pick' });
    let plexRun = null;
    const plexBtn = h('button', {
        class: 'btn btn--primary', type: 'button',
        onclick: async () => {
            err.textContent = '';
            plexBtn.disabled = true;
            try {
                if (plexRun) plexRun.cancel();
                const run = plexRun = await library.plexSignIn();
                openExternal(platform, run.authUrl);
                plexList.replaceChildren(
                    h('p', { class: 'muted' }, t('views.sources.plexWaiting')),
                    h('button', { class: 'btn', type: 'button', onclick: () => openExternal(platform, run.authUrl) }, t('views.sources.plexOpen')));
                const r = await run.done;
                if (!r || plexRun !== run) return;
                plexRun = null;
                if (!r.servers.length) throw new Error(t('plex.noMusic'));
                plexList.replaceChildren(
                    h('p', null, t('views.sources.plexPick')),
                    ...r.servers.map((sv) => h('button', {
                        class: 'btn', type: 'button',
                        onclick: async (e) => {
                            err.textContent = '';
                            e.currentTarget.disabled = true;
                            let last = null;
                            // Its connections, the best first: the first that answers is kept.
                            for (const c of sv.connections) {
                                try {
                                    const added = await library.addPlexServer({ name: sv.name, url: c.url, token: sv.token, user: r.user, machineId: sv.machineId });
                                    toast(t('views.sources.serverAdded', { name: added.name }));
                                    plexList.replaceChildren();
                                    return;
                                } catch (ex) { last = ex; }
                            }
                            e.currentTarget.disabled = false;
                            err.textContent = t('views.sources.connectFailed', { msg: (last && last.message) || last || '' });
                        },
                    }, sv.name)));
            } catch (ex) {
                plexList.replaceChildren();
                err.textContent = t('views.sources.connectFailed', { msg: ex.message || ex });
            } finally { plexBtn.disabled = false; }
        },
    }, t('views.sources.plexSignIn'));
    const plexBox = h('div', { class: 'plex-box', hidden: true },
        h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.sources.plexHelp')),
        h('div', { class: 'form__row' }, plexBtn),
        plexList);
    const passNoteEl = h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.sources.passNote'));
    const fields = [];
    function showType() {
        const type = typeSel.value;
        for (const el of fields) el.hidden = type === 'plex';
        plexBox.hidden = type !== 'plex';
        passNoteEl.textContent = type === 'emby' ? t('views.sources.embyNote') : t('views.sources.passNote');
        if (type !== 'plex' && plexRun) { plexRun.cancel(); plexRun = null; plexList.replaceChildren(); }
    }
    const form = h('form', {
        class: 'form',
        onsubmit: async (e) => {
            e.preventDefault();
            err.textContent = '';
            submit.disabled = true;
            submit.textContent = t('views.sources.connecting');
            try {
                const args = { name: name.value, url: url.value, username: user.value, password: pass.value };
                const s = typeSel.value === 'emby' ? await library.addEmby(args) : await library.addServer(args);
                toast(t('views.sources.serverAdded', { name: s.name }));
                form.reset();
            } catch (ex) {
                err.textContent = t('views.sources.connectFailed', { msg: ex.message || ex });
            } finally {
                submit.disabled = false;
                submit.textContent = t('views.sources.testAdd');
            }
        },
    },
        h('label', null, t('views.sources.type'), typeSel),
        plexBox,
        ...(() => {
            const els = [
                h('label', null, t('views.sources.name'), name),
                h('label', null, t('views.sources.url'), url),
                h('label', null, t('views.sources.user'), user),
                h('label', null, t('views.sources.pass'), pass),
                passNoteEl,
            ];
            fields.push(...els);
            return els;
        })(),
        err,
        h('div', { class: 'form__row' }, (fields.push(submit), submit)));

    const servers = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.sources.servers')),
        h('p', { class: 'muted' }, t('views.sources.serversSub')),
        ...serverRows,
        library.servers.some((s) => s.kind === 'jellyfin' || s.kind === 'emby' || s.kind === 'plex' || (s.kind || 'subsonic') === 'subsonic')
            ? h('div', { class: 'form__row', style: { margin: '4px 0 16px' } },
                h('button', {
                    class: 'btn',
                    onclick: async (e) => {
                        const b = e.currentTarget;
                        b.disabled = true;
                        b.textContent = t('views.sources.refreshingMeta');
                        try {
                            const r = await library.refreshMetadata();
                            toast(t('views.sources.refreshMetaDone', { n: r.songs, covers: r.covers }), 4000);
                        } catch (ex) { toast(t('common.error', { msg: ex.message || ex }), 5000); }
                        finally { b.disabled = false; b.textContent = t('views.sources.refreshMeta'); }
                    },
                }, t('views.sources.refreshMeta')),
                h('small', { class: 'muted form__note' }, t('views.sources.refreshMetaHint')))
            : null,
        form);

    // The Uppwind catalogue: one switch, no account. Once active it is listed
    // with the servers above and « Retirer » turns it off.
    const uppwind = library.servers.find((s) => s.kind === 'uppwind');
    const upwErr = h('div', { class: 'form__error' });
    const upwUrl = h('input', { type: 'url', value: UPPWIND_DEFAULT_URL, required: true, autocomplete: 'off' });
    const upwArtists = h('input', { type: 'text', value: UPPWIND_DEFAULT_ARTISTS.join(', '), autocomplete: 'off' });
    const upwSubmit = h('button', { class: 'btn btn--primary', type: 'submit' }, t('views.uppwind.enable'));
    const uppwindSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.uppwind.title')),
        uppwind
            ? h('p', { class: 'muted' }, t('views.uppwind.active', { who: uppwind.username || t('views.sources.allArtists'), url: uppwind.url }))
            : h('form', {
                class: 'form',
                onsubmit: async (e) => {
                    e.preventDefault();
                    upwErr.textContent = '';
                    upwSubmit.disabled = true;
                    upwSubmit.textContent = t('common.loading');
                    try {
                        await library.addUppwind({ url: upwUrl.value, artists: upwArtists.value });
                        toast(t('views.uppwind.enabled'));
                    } catch (ex) {
                        upwErr.textContent = t('views.uppwind.unreachable', { msg: ex.message || ex });
                    } finally {
                        upwSubmit.disabled = false;
                        upwSubmit.textContent = t('views.uppwind.enable');
                    }
                },
            },
                h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.uppwind.sub')),
                h('label', null, t('views.uppwind.url'), upwUrl),
                h('label', null, t('views.uppwind.artists'), upwArtists),
                upwErr,
                h('div', { class: 'form__row' }, upwSubmit)));

    // Sources kept on the account (Kaolu Account): the ones this device lacks can
    // be added here. A Subsonic server asks for its password again: the
    // account only knows its address, its name and its user.
    const me = kaona.me();
    const missing = library.accountSources.filter((s) => !s.local);
    const accountRows = missing.map((s) => {
        const pass = s.kind === 'uppwind' || s.kind === 'soundcloud' || s.kind === 'spotify' ? null : h('input', { class: 'source__pass', type: 'password', placeholder: t('views.sources.passPlaceholder'), required: true, autocomplete: 'current-password' });
        const err = h('div', { class: 'form__error' });
        const add = h('button', { class: 'btn btn--primary', type: 'submit' }, t('views.account.addHere'));
        // Jellyfin: a code to approve from a device already signed in, instead of the password.
        const qcBox = h('div', { class: 'qc' });
        let qcRun = null;
        const qc = s.kind === 'jellyfin' ? h('button', {
            class: 'btn', type: 'button', title: t('views.account.qcTitle'),
            onclick: async () => {
                if (qcRun) { qcRun.cancel(); qcRun = null; qcBox.replaceChildren(); qc.textContent = t('views.account.noPassword'); return; }
                err.textContent = '';
                qc.disabled = true;
                try {
                    qcRun = await library.quickConnectFromAccount(s);
                } catch (ex) { err.textContent = ex.message || String(ex); qc.disabled = false; return; }
                qc.disabled = false;
                qc.textContent = t('common.cancel');
                qcBox.replaceChildren(
                    h('div', { class: 'qc__code', 'aria-label': t('views.account.qcCode') }, qcRun.code),
                    h('p', { class: 'muted' }, t('views.account.qcHelp')));
                const run = qcRun;
                run.done.then((server) => {
                    // A row of that server and user here already took the session: nothing added.
                    if (server) toast(t(run.reused ? 'views.account.reconnectedNoPassword' : 'views.account.addedNoPassword', { name: s.name }));
                }).catch((ex) => { err.textContent = ex.message || String(ex); qcBox.replaceChildren(); qc.textContent = t('views.account.noPassword'); }).finally(() => { qcRun = null; });
            },
        }, t('views.account.noPassword')) : null;
        // The account's Jellyfin comes here by itself (library.js
        // autoConnectAccountJellyfin): « Ne pas ajouter sur cet appareil »
        // stops that; adding it by hand later clears it.
        const notHere = s.kind === 'jellyfin' ? h('button', {
            class: 'btn source__decline', type: 'button', hidden: true,
            onclick: async () => {
                await library.setDeclined(s.id, true);
                toast(t('views.account.notHereDone', { name: s.name }), 4000);
                rerender();
            },
        }, t('views.account.notHere')) : null;
        if (notHere) library.isDeclined(s.id).then((d) => { notHere.hidden = d; }).catch(() => {});
        return h('form', {
            class: 'source',
            onsubmit: async (e) => {
                e.preventDefault();
                err.textContent = '';
                add.disabled = true;
                try {
                    await library.addFromAccount(s, { password: pass ? pass.value : '' });
                    toast(t('views.account.added', { name: s.name }));
                } catch (ex) {
                    err.textContent = t('views.sources.connectFailed', { msg: ex.message || ex });
                    add.disabled = false;
                }
            },
        },
            h('div', { class: 'source__main' },
                h('div', { class: 'source__name' }, s.name),
                h('div', { class: 'source__meta' }, s.kind === 'uppwind' ? `${s.url} · ${s.username || t('views.sources.allArtists')}` : s.kind === 'soundcloud' ? t('views.account.scMeta', { user: s.username }) : s.kind === 'spotify' ? t('views.account.spotifyMeta') : `${s.url} · ${s.username}`),
                err),
            pass,
            add,
            qc,
            notHere,
            h('button', {
                class: 'btn btn--danger', type: 'button',
                onclick: async () => {
                    if (!await askConfirm(t('views.account.forgetConfirm', { name: s.name }))) return;
                    await library.forgetAccountSource(s.id);
                    toast(t('views.account.forgotten'));
                },
            }, t('views.account.forget')),
            qcBox);
    });
    const account = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.account.title')),
        !me
            ? h('p', { class: 'muted' }, t('views.account.signedOut'))
            : missing.length
                ? h('div', null, ...accountRows)
                : h('p', { class: 'muted' }, library.accountSources.length
                    ? t('views.account.allHere')
                    : t('views.account.none')));

    const healthBox = h('div', { class: 'muted', style: { fontSize: '13px', marginTop: '8px' } });
    const runHealthAudit = () => {
        const rep = auditLibraryHealth(library);
        const lines = [
            tx('views.health.summary', { albums: rep.albumCount, n: rep.trackCount }),
            tx('views.health.missingCovers', { n: rep.missingCoverAlbums.length }),
            tx('views.health.missingYears', { n: rep.missingYearAlbums.length }),
            tx('views.health.missingDurations', { n: rep.missingDurationTracks.length }),
            tx('views.health.missingGain', { n: rep.missingGainTracks.length }),
            rep.unavailableTracks.length ? tx('views.health.unavailable', { n: rep.unavailableTracks.length }) : null,
        ].filter(Boolean);
        healthBox.replaceChildren(
            ...lines.map((l) => h('div', null, '· ' + l)),
            rep.missingCoverAlbums.length && typeof library.requestCovers === 'function'
                ? h('button', {
                    class: 'btn', style: { marginTop: '8px' },
                    onclick: () => {
                        // requestCovers takes albums (local ones, online covers allowed), not keys.
                        library.requestCovers(rep.missingCoverAlbums.map((a) => library.albumById(a.key)).filter(Boolean)).catch(() => {});
                        toast(tx('views.health.coversSearching'));
                    },
                }, tx('views.health.findCovers'))
                : '',
        );
    };
    const healthSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, tx('views.health.title')),
        h('p', { class: 'muted' }, tx('views.health.intro')),
        h('div', { class: 'form__row' },
            h('button', { class: 'btn', type: 'button', onclick: runHealthAudit }, tx('views.health.analyze'))),
        healthBox);

    return sourcesPage(go, t('kp.sources.title'), null, h('p', { class: 'muted section__sub' }, t('kp.sources.sub')), folders, servers, soundcloudSection({ library, platform, kaona, toast, rerender, go }), spotifySection({ library, platform, kaona, toast, rerender, go }), account, uppwindSection, healthSection);
}

// What the account lists for this session: "Kaona bureau · Windows".
// Text to the clipboard: the browser's way, else the old one (a web view
// that refuses the first).
async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* next */ }
    try {
        const area = h('textarea', { style: { position: 'fixed', opacity: '0', top: '0' } });
        area.value = text;
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        return ok;
    } catch { return false; }
}

export function deviceName(platform) {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
    const app = platform && platform.kind === 'tauri' ? (platform.mobile ? 'Kaona mobile' : 'Kaona bureau') : 'Kaona web';
    // The Mac app says which Mac: « Kaona bureau · MacBook ».
    if (platform && platform.kind === 'tauri' && platform.deviceKind) return `${app} · ${platform.deviceKind}`;
    return app + (os ? ' · ' + os : '');
}

// The fallback's settings: other sources, then YouTube's official player.
// Signed in, the search goes through the Kaolu Account (the server's key); the
// user's own Data API key (kept on this device only) is the way out.
async function fallbackSettings({ library, db, toast, rerender, kaona }) {
    const key = await db.settings.get('youtube:key', '');
    const ytMode = await library.youtube.mode().catch(() => 'none');
    const ytStatus = ytMode === 'account' && kaona ? await kaona.youtubeStatus().catch(() => null) : null;
    const cacheSize = await library.youtube.cacheSize().catch(() => 0);
    const keyInput = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: t('views.yt.keyPlaceholder'), value: key || '', 'aria-label': t('views.yt.keyAria') });
    const keyMsg = h('div', { class: 'muted', style: { fontSize: '12px' } });
    const saveKey = async () => {
        await library.setYoutube({ key: keyInput.value });
        keyMsg.textContent = keyInput.value.trim() ? t('views.yt.keySaved') : t('views.yt.keyCleared');
    };
    const testKey = async () => {
        keyMsg.textContent = t('views.yt.checking');
        try {
            await library.setYoutube({ key: keyInput.value });
            await library.youtube.testKey();
            keyMsg.textContent = t('views.yt.keyWorks');
        } catch (e) { keyMsg.textContent = e.message || String(e); }
    };
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.fallback.title')),
        h('p', { class: 'muted' }, t('views.fallback.sub')),
        h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: library.fallbackOn, onchange: async (e) => { await library.setFallbackSources(!!e.target.checked); toast(t('common.saved')); } }),
            t('views.fallback.sources')),
        // Lucas (1 Nov.): the FLAC twin of a song when a server has one.
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', margin: '6px 0' } },
            h('span', null, t('views.fallback.format')),
            headSelect(library.preferFormat || 'auto', [['auto', t('views.fallback.formatAuto')], ['lossless', t('views.fallback.formatLossless')], ['lossy', t('views.fallback.formatLossy')]], t('views.fallback.format'), async (v) => { await library.setPreferFormat(v); toast(t('views.settings.savedNextSong')); })),
        h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t('views.fallback.formatNote')),
        // The phone apps have no YouTube at all: it would stop with the screen locked.
        library.youtubeAllowed === false
            ? h('p', { class: 'muted', dataset: { part: 'no-video' }, style: { fontSize: '12px' } }, t('views.fallback.noYtPhone'))
            : h('label', { class: 'check' },
                h('input', { type: 'checkbox', checked: library.youtubeOn, onchange: async (e) => { await library.setYoutube({ enabled: !!e.target.checked }); toast(t('common.saved')); rerender(); } }),
                t('views.fallback.youtube')),
        library.youtubeOn ? h('div', { class: 'form', style: { marginTop: '8px' } },
            h('p', { class: 'muted', style: { fontSize: '12px', margin: 0 } },
                t('views.fallback.ytNote')),
            ytMode === 'account'
                ? h('p', { class: 'ytmode ytmode--ok' }, t('views.yt.byAccount'), ytStatus ? h('small', null, t('views.yt.remaining', { n: ytStatus.remaining })) : null)
                : h('p', { class: 'ytmode' }, ytMode === 'key' ? t('views.yt.byKey') : t('views.yt.signInOrKey')),
            h('label', null, ytMode === 'account' ? t('views.yt.ownKey') : t('views.yt.key'), keyInput),
            keyMsg,
            h('div', { class: 'form__row' },
                h('button', { class: 'btn btn--primary', type: 'button', onclick: saveKey }, t('views.yt.saveKey')),
                h('button', { class: 'btn', type: 'button', onclick: testKey }, t('views.yt.testKey')),
                h('button', { class: 'btn', type: 'button', onclick: async () => { await library.youtube.clearCache(); toast(t('views.yt.cacheCleared')); rerender(); } }, t('views.yt.clearCache', { n: cacheSize })))) : null,
        h('div', { class: 'form__row', style: { marginTop: '8px', alignItems: 'center', gap: '12px' } },
            h('span', { class: 'muted' }, t('views.fallback.choices', { n: library.choiceCount })),
            library.choiceCount ? h('button', { class: 'btn btn--mini', type: 'button', onclick: async () => { await library.forgetChoices(); toast(t('views.fallback.choicesForgotten')); rerender(); } }, t('views.fallback.forgetAll')) : null));
}

// The sign-in in progress (e-mail typed, code awaited), kept across re-renders.
let pendingSignIn = null;

// Signing in from a device already signed in (kaona-api /v1/auth/device-code).
// This device shows a code and waits for the other one to approve it; a
// signed-in device types the code, checks the name and approves.
// A pairing code as typed: src/app/pair-code-input.js (the same file in Kaona Video).
export { formatPairCode };

let pairing = null; // { code, expiresAt, error }
let pairingRun = 0;
let approving = null; // null, { step: 'code' } or { step: 'confirm', code, device }
export const stopPairing = () => { pairingRun++; pairing = null; };

export async function startPairing({ kaona, platform, rerender, onSignedIn, isActive = null }) {
    const run = ++pairingRun;
    pairing = { code: '', expiresAt: 0, error: '' };
    rerender();
    let r;
    try {
        r = await kaona.startDeviceSignIn({ device: deviceName(platform) });
    } catch (e) {
        if (run === pairingRun) { pairing = { code: '', expiresAt: 0, error: e.message || String(e) }; rerender(); }
        return;
    }
    if (run !== pairingRun) return;
    pairing = { code: r.code, expiresAt: r.expiresAt, error: '' };
    rerender();
    const stillOnSettings = () => {
        if (typeof isActive === 'function') return isActive();
        if (typeof location !== 'undefined' && location.hash && !location.hash.startsWith('#/settings')) return false;
        return true;
    };
    while (run === pairingRun && Date.now() < r.expiresAt) {
        await new Promise((res) => setTimeout(res, (r.interval || 2) * 1000));
        if (run !== pairingRun) return;
        if (!stillOnSettings() || (kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn())) {
            stopPairing();
            return;
        }
        try {
            if (await kaona.pollDeviceSignIn(r.pollToken)) { pairing = null; onSignedIn(); return; }
        } catch (e) {
            if (e.status === 410) break;
            // Another account's device, kept as it is (account-switch.js): the code is used.
            if (e.code === 'account_kept') { if (run === pairingRun) { pairing = { code: '', expiresAt: 0, error: e.message }; rerender(); } return; }
            // Anything else (the network): ask again at the next turn.
        }
    }
    if (run === pairingRun) { pairing = { code: '', expiresAt: 0, error: t('views.pair.expired') }; rerender(); }
}

// The approving side, under a signed-in account.
function approveDeviceBlock({ kaona, toast, rerender }) {
    if (!approving) {
        return h('button', { class: 'btn', type: 'button', dataset: { act: 'link' }, onclick: () => { approving = { step: 'code' }; rerender(); } }, t('views.pair.connectDevice'));
    }
    const cancel = h('button', { class: 'btn', type: 'button', onclick: () => { approving = null; rerender(); } }, t('common.cancel'));
    const err = h('div', { class: 'form__error' });
    if (approving.step === 'confirm') {
        const { code, device, lookup } = approving;
        // kaona-api says where and when the code was requested (pair-warning.js): an older one says nothing.
        // Read at each render, so the age stays true after a failed approve redraws the screen.
        const notice = pairCodeNotice(lookup);
        const age = notice && notice.ageMs != null
            ? h('div', { class: 'muted', style: { fontSize: '12px' } }, ageMinutes(notice.ageMs) < 1 ? t('views.pair.ageNow') : t('views.pair.age', { n: ageMinutes(notice.ageMs) }))
            : null;
        const warn = notice && notice.otherNetwork
            ? h('div', { role: 'alert', 'data-pair-warning': '', style: { margin: '10px 0', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(255, 122, 122, 0.55)', background: 'rgba(255, 122, 122, 0.12)', color: '#ffb3b3', fontSize: '13px', lineHeight: '1.4' } },
                h('strong', null, t('views.pair.otherNetworkTitle')), ' ', t('views.pair.otherNetwork'))
            : null;
        return h('div', { class: 'form', style: { marginTop: '10px' } },
            h('p', null, t('views.pair.confirm', { device, email: kaona.me().email })),
            h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.pair.confirmSub')),
            age,
            warn,
            err,
            h('div', { class: 'form__row' },
                h('button', { class: 'btn btn--primary', type: 'button', onclick: async () => {
                    try {
                        await kaona.approveDeviceCode(code);
                        approving = null;
                        toast(t('views.pair.connected', { device }));
                        rerender();
                    } catch (ex) { err.textContent = ex.message || String(ex); }
                } }, t('views.pair.connect')),
                cancel));
    }
    // The dash put by itself: only the letters and digits are typed (Lucas, 17 and 30 Nov.).
    const input = bindPairCodeInput(h('input', { required: true, style: { textTransform: 'uppercase', letterSpacing: '0.1em', maxWidth: '200px' } }));
    return h('form', {
        class: 'form',
        style: { marginTop: '10px' },
        onsubmit: async (e) => {
            e.preventDefault();
            err.textContent = '';
            try {
                const r = await kaona.lookupDeviceCode(input.value);
                approving = { step: 'confirm', code: input.value, device: r.device || t('views.pair.newDevice'), lookup: { sameNetwork: r.sameNetwork, requestedAt: r.requestedAt } };
                rerender();
            } catch (ex) { err.textContent = ex.message || String(ex); }
        },
    },
        h('label', null, t('views.pair.codeLabel'), input),
        h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.pair.codeHelp')),
        err,
        h('div', { class: 'form__row' }, h('button', { class: 'btn btn--primary', type: 'submit' }, t('views.pair.continue')), cancel));
}

// The waiting side: the code, big, until it is approved or expires.
function pairingBlock() {
    const until = pairing.expiresAt ? new Date(pairing.expiresAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) : '';
    return h('div', { class: 'form' },
        pairing.code
            ? [
                h('div', { class: 'muted', style: { fontSize: '13px' } }, t('views.pair.waitHelp')),
                h('div', { 'aria-live': 'polite', style: { font: '600 34px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', letterSpacing: '0.12em', margin: '14px 0 6px', userSelect: 'all', WebkitUserSelect: 'all' } }, pairing.code),
                h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.pair.validUntil', { time: until })),
            ]
            : pairing.error ? null : h('div', { class: 'muted' }, t('views.pair.requesting')),
        pairing.error ? h('div', { class: 'form__error' }, pairing.error) : null,
        h('div', { class: 'form__row' },
            pairing.error ? h('button', { class: 'btn btn--primary', type: 'button', 'data-pair-retry': '' }, t('views.pair.retry')) : null,
            h('button', { class: 'btn', type: 'button', 'data-pair-cancel': '' }, t('common.cancel'))));
}

// Réglages › Bureau › Discord: on/off and the Discord application's id.
async function discordSection({ db, toast, discord, player }) {
    if (!discord) return null;
    const on = await db.settings.get('discord:on', false);
    const id = await db.settings.get('discord:clientId', '');
    const relay = (await db.settings.get('discord:relay', true)) !== false;
    const spotifyToo = !!(await db.settings.get('discord:spotify', false));
    const save = async (key, value) => { await db.settings.set(key, value); await discord.load(); if (player) discord.update(player.state()); toast(t('common.saved')); };
    const input = h('input', { type: 'text', inputmode: 'numeric', placeholder: t('views.discord.idPlaceholder'), value: id, style: { maxWidth: '280px' },
        onchange: (e) => save('discord:clientId', e.target.value.replace(/\D/g, '')) });
    return h('div', { class: 'discord', style: { margin: '10px 0' } },
        h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: !!on, onchange: (e) => save('discord:on', !!e.target.checked) }),
            h('span', null, t('views.discord.show'),
                h('small', { class: 'muted', style: { display: 'block' } }, t('views.discord.showSub')))),
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '10px', margin: '4px 0 0 26px' } },
            input,
            h('span', { class: 'muted', style: { fontSize: '12px' } }, t('views.discord.setup'))),
        h('label', { class: 'check', style: { margin: '8px 0 0 26px' } },
            h('input', { type: 'checkbox', checked: relay, onchange: (e) => save('discord:relay', !!e.target.checked) }),
            h('span', null, t('views.discord.relay'),
                h('small', { class: 'muted', style: { display: 'block' } }, t('views.discord.relaySub')))),
        // Off: Discord's own Spotify link already shows the song Spotify plays (discord.js, spotifyShownBySpotify).
        h('label', { class: 'check', style: { margin: '8px 0 0 26px' } },
            h('input', { type: 'checkbox', checked: spotifyToo, onchange: (e) => save('discord:spotify', !!e.target.checked) }),
            h('span', null, t('views.discord.spotify'),
                h('small', { class: 'muted', style: { display: 'block' } }, t('views.discord.spotifySub')))),
        h('small', { class: 'muted', style: { display: 'block', margin: '6px 0 0 26px' } }, t('views.discord.nothing')));
}

// Mises à jour (in Réglages › Bureau, or its own section on Android): the
// version, a manual check, the daily one.
// The kit's drawn tick (never the U+2713 character), without its stroke animation on a page drawn anew.
function KaonaCheck() {
    const km = typeof globalThis !== 'undefined' ? globalThis.KaonaMotion : null;
    return km && typeof km.check === 'function' ? km.check({ draw: false }) : null;
}

async function updatesSection({ platform, db, toast, updates, rerender }) {
    if (!updates) return null;
    const box = h('div');
    await drawUpdates(box, { platform, db, toast, updates, rerender });
    // The page does not wait for the server: what a new check says is drawn in place.
    updates.refresh().then((answered) => (answered ? drawUpdates(box, { platform, db, toast, updates, rerender }) : null)).catch(() => {});
    return box;
}

async function drawUpdates(box, { platform, db, toast, updates, rerender }) {
    const version = await platform.appVersion().catch(() => '');
    const auto = await db.settings.get('updates:auto', true);
    const last = await db.settings.get('updates:lastCheck', 0);
    const waiting = updates.available;
    // fiche de passation 24 §2.3 (27 Nov.): up to date, a clear « À jour · vX.Y.Z » and nothing that looks like an update
    // (only a quiet « Vérifier à nouveau »); one waiting, its button and 3 or 4 short bullets of its notes.
    // « À jour » only after a check that answered with nothing newer, and only for a while (UP_TO_DATE_FOR_MS): a version
    // may have come out since. Older, it is the version, the button to check and the date of the last check.
    const fresh = updates.upToDate;
    const current = (fresh && fresh.version) || version;
    const lastFound = await db.settings.get('updates:lastFound', null);
    const upToDate = !waiting && Date.now() - last < UP_TO_DATE_FOR_MS && (!!fresh || (!!last && lastFound === '') || (!!last && !!lastFound && !!version && compareVersions(lastFound, version) <= 0));
    const notes = waiting ? shortNotes(waiting.notes) : [];
    const checkBtn = (cls, label) => h('button', { class: cls, onclick: async (e) => { e.currentTarget.disabled = true; await updates.check(); rerender(); } }, label);
    box.className = 'updates' + (upToDate ? ' is-uptodate' : '') + (waiting ? ' is-waiting' : '');
    box.replaceChildren(...[
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', margin: '10px 0 6px', flexWrap: 'wrap' } },
            upToDate
                ? h('span', { class: 'updates__state' }, KaonaCheck(), h('span', null, t('kp.updates.upToDate', { v: current || '?' })))
                : h('span', null, t('views.updates.version', { v: version || '?' })),
            waiting
                ? h('button', { class: 'btn btn--primary', onclick: () => updates.install() }, platform.desktop ? t('views.updates.installRestart', { v: waiting.version }) : t('views.updates.install', { v: waiting.version }))
                : upToDate ? checkBtn('btn btn--mini updates__again', t('kp.updates.checkAgain')) : checkBtn('btn', t('views.updates.check')),
            last ? h('span', { class: 'muted', style: { fontSize: '12px' } }, t('views.updates.lastCheck', { date: new Date(last).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' }) })) : null),
        notes.length ? h('div', { class: 'updates__notes' },
            h('div', { class: 'updates__notes-title' }, t('kp.updates.whatsNew', { v: waiting.version })),
            h('ul', null, notes.map((n) => h('li', null, n)))) : null,
        h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: !!auto, onchange: async (e) => { await db.settings.set('updates:auto', !!e.target.checked); toast(t('common.saved')); } }),
            h('span', null, t('views.updates.auto')))].filter(Boolean));
}

// The Microsoft Store package (packaging.rs): its version, and who updates it, without the updater.
async function storeUpdatesSection({ platform }) {
    const version = await platform.appVersion().catch(() => '');
    return h('div', { class: 'updates' },
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', margin: '10px 0 6px' } },
            h('span', null, t('views.updates.version', { v: version || '?' })),
            h('span', { class: 'muted' }, t('store.updates'))));
}

const FADE_OPTIONS = () => [['0', t('views.settings.crossfadeOff')], ...[2, 4, 6, 8].map((n) => [String(n), t('views.fade.seconds', { n })])];
// Réglages › Sources: where the music comes from, one line each (its mark,
// its name, what it is, whether it answers); « Gérer » opens Sources.
const KIND_LABELS = () => ({ jellyfin: t('views.kind.jellyfin'), emby: t('views.kind.emby'), plex: t('views.kind.plex'), subsonic: t('views.kind.subsonic'), uppwind: t('views.uppwind.title'), soundcloud: 'SoundCloud', spotify: 'Spotify' });
// « Masquer » / « Afficher » for the demonstration catalogue's row; the row's state follows.
function demoToggle(library, id, toast) {
    const btn = h('button', { class: 'btn btn--mini', type: 'button' });
    const paint = () => {
        const on = library.musicOn(id);
        btn.textContent = on ? t('views.demo.hide') : t('views.demo.showShort');
        btn.setAttribute('aria-pressed', String(!on));
        const state = btn.parentNode && btn.parentNode.querySelector && btn.parentNode.querySelector('.src-row__state');
        if (state) state.textContent = on ? '' : t('views.summary.musicOff');
    };
    btn.addEventListener('click', async () => {
        const on = !library.musicOn(id);
        try {
            await library.setServerMusic(id, on);
            if (toast) toast(t(on ? 'views.demo.shownToast' : 'views.demo.hiddenToast'));
        } catch (ex) { if (toast) toast(t('views.failed', { msg: ex.message || ex }), 5000); }
        paint();
    });
    paint();
    return btn;
}
// An address of the account waiting for a yes (library.js askAddress): the whole address, never cut, and the two answers.
function askedNote({ library, toast, server: s, rerender }) {
    const asked = library.askedAddress && library.askedAddress(s.id);
    if (!asked) return null;
    const answer = (label, primary, run) => h('button', {
        class: 'btn btn--mini' + (primary ? ' btn--primary' : ''), type: 'button',
        onclick: async (e) => {
            const both = [...e.currentTarget.parentElement.children];
            for (const b of both) b.disabled = true;
            try { await run(); } catch (ex) { toast(t('views.failed', { msg: ex.message || ex }), 6000); }
            for (const b of both) b.disabled = false;
            rerender();
        },
    }, label);
    return h('div', { role: 'group', style: { marginTop: '8px', overflowWrap: 'anywhere' } },
        asked.url ? h('div', null, t('sources.asked', { name: s.name, to: asked.url })) : null,
        asked.spare ? h('div', null, t('sources.askedSpare', { name: s.name, to: asked.spare })) : null,
        h('div', { class: 'muted', style: { fontSize: '12px', margin: '4px 0 8px' } }, t('sources.askedSub')),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
            answer(t('sources.keep'), false, () => library.keepAddress(s.id)),
            answer(t('sources.follow'), true, async () => { await library.acceptAddress(s.id, asked); toast(t('sources.followed', { name: s.name })); })));
}
// A session the server no longer accepts: sign in again, on the same row.
function reconnectButton({ library, toast, server: s, rerender = null }) {
    if (!library.isAccessExpired || !library.isAccessExpired(s.id)) return null;
    return h('button', {
        class: 'btn btn--primary btn--mini', type: 'button',
        onclick: async () => {
            const password = await promptSheet(t('sources.passwordFor', { user: s.username, name: s.name }), '', { type: 'password', ok: t('sources.reconnect'), empty: true });
            if (password === null) return;
            try {
                await library.reconnectServer(s.id, password);
                if (toast) toast(t('sources.reconnected', { name: s.name }));
                if (rerender) rerender();
            } catch (e) { if (toast) toast(t('views.failed', { msg: e.message || e }), 5000); }
        },
    }, t('sources.reconnect'));
}

function sourcesSummary({ library, platform, go, toast = null }) {
    const mark = (kind) => (kind === 'jellyfin' ? jellyfinMark('src-row__mark') : kind === 'soundcloud' ? soundcloudMark('src-row__mark') : kind === 'spotify' ? spotifyMark('src-row__mark') : icon('globe', { size: 18, cls: 'src-row__mark' }));
    const rows = [
        ...library.folders.map((f) => h('div', { class: 'src-row', title: f.path },
            icon('folder', { size: 18, cls: 'src-row__mark' }),
            h('span', { class: 'src-row__name' }, f.key === 'docs' ? t('localMusic.docs') : f.name || lastSegment(f.path)),
            h('span', { class: 'src-row__kind' }, t('views.summary.folder')))),
        ...(library.allServers || library.servers).map((s) => {
            const off = !!library.musicOn && !library.musicOn(s.id);
            const down = !off && library.isServerDown && library.isServerDown(s.id);
            const demo = !!library.demoSourceId && s.id === library.demoSourceId();
            const lost = !!library.isAccessExpired && library.isAccessExpired(s.id);
            const denied = !!library.isAccessDenied && library.isAccessDenied(s.id);
            const away = library.movedNote ? library.movedNote(s.id) : '';
            return h('div', { class: 'src-row' + (demo ? ' src-row--demo' : ''), title: s.url || '' },
                mark(s.kind),
                h('span', { class: 'src-row__name' }, s.name),
                h('span', { class: 'src-row__kind' }, KIND_LABELS()[s.kind] || t('views.src.server')),
                h('span', { class: 'src-row__state' + (down || lost || denied || away ? ' is-down' : ''), title: away || null }, away ? t('sources.moved') : lost ? t('sources.expired') : denied ? t('sources.denied') : down ? t('views.summary.down') : off ? t('views.summary.musicOff') : ''),
                reconnectButton({ library, toast, server: s }),
                // The demonstration catalogue: hidden or shown again right here, without opening Sources.
                demo && library.setServerMusic ? demoToggle(library, s.id, toast) : null);
        }),
    ];
    return h('div', { class: 'section' },
        // « Sources & comptes », never mixed up with the Profil (Kaolu Account) above it (Lucas, 27 Nov.).
        h('div', { class: 'lf-head' }, h('h2', { class: 'section__title' }, t('kp.sources.title')), go ? h('button', { class: 'btn btn--mini', onclick: () => go('/sources') }, t('views.summary.manage')) : null),
        h('p', { class: 'muted section__sub' }, t('kp.sources.sub')),
        rows.length ? h('div', { class: 'src-rows' }, rows) : h('p', { class: 'muted' }, t('views.summary.none')),
        !rows.length && go ? h('button', { class: 'btn btn--primary', onclick: () => go('/sources') }, t('views.emptyLibrary.addSource')) : null);
}

const CROSSFADE_OPTIONS = () => [['0', t('views.settings.crossfadeOff')], ...[4, 6, 8, 12].map((n) => [String(n), t('views.crossfade.seconds', { n })])];

// The iPhone's sound: the native engine (KaonaAudio.swift, the default) or
// the page's own player, as before; read at start (host-tauri.js).
// Réglages › Écran de lecture (phone): its animated background, with the same
// picker as the screen's own panel (np-backdrop-panel.js).
function npScreenSettings({ platform }) {
    if (!platform.mobile) return null;
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.npBg.title')),
        backdropPanel({ levels: backdropLevels() }));
}

// « Données mobiles » (Android, data-usage.js): this month's figure, the cap
// and the day the month starts, all three this phone's.
const DATA_CAPS = [0, 500, 1000, 2000, 5000, 10000, 20000];
// « Bilan d'écoute » (Lucas, 3 Nov.): today and the month at a glance, the
// share of lossless and of Hi-Res in the listening, the sources: the top of
// the statistics page.
async function reportSection({ library }) {
    if (!library || typeof library.report !== 'function') return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    let d, m;
    try { [d, m] = await Promise.all([library.report({ since: today }), library.report({ since: month })]); } catch { return null; }
    const line = (r) => (r.plays ? t('report.line', { time: fmtHours(r.ms), n: r.plays }) : t('report.nothing'));
    // The figures just after their label (Lucas, 4 Nov.: not at the far right of the page).
    const row = (label, r) => h('div', { class: 'form__row', style: { justifyContent: 'flex-start', alignItems: 'baseline', gap: '12px', marginBottom: '6px' } }, h('span', { style: { minWidth: '110px' } }, label), h('strong', null, line(r)));
    const srcs = m.sources.slice(0, 3).map((s) => `${s.label} ${s.share} %`).join(' · ');
    return h('div', { class: 'section', style: { marginBottom: '28px' } },
        h('h2', { class: 'section__title' }, t('report.title')),
        row(t('report.today'), d),
        row(t('report.month'), m),
        m.known ? h('p', { class: 'muted', style: { fontSize: '12px', margin: '4px 0' } }, t('report.quality', { p: m.lossless, q: m.hires })) : null,
        srcs ? h('p', { class: 'muted', style: { fontSize: '12px', margin: '4px 0' } }, t('report.sources', { list: srcs })) : null);
}

function dataUsageSettings(dataUsage, toast) {
    if (!dataUsage || !dataUsage.supported) return null;
    const used = h('span', { class: 'muted' }, '…');
    const show = () => {
        const b = dataUsage.bytes;
        const since = dataUsage.since.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long' });
        used.textContent = b == null ? '…' : t('dataUsage.used', { used: formatBytes(b), since });
        const cap = dataUsage.capMb * 1e6;
        used.classList.toggle('is-warn', !!cap && b != null && b >= cap * 0.9);
    };
    dataUsage.refresh().then(show);
    const caps = DATA_CAPS.map((mb) => [String(mb), mb ? formatBytes(mb * 1e6) : t('dataUsage.noCap')]);
    if (!DATA_CAPS.includes(dataUsage.capMb)) caps.push([String(dataUsage.capMb), formatBytes(dataUsage.capMb * 1e6)]);
    const days = Array.from({ length: 28 }, (_, i) => [String(i + 1), String(i + 1)]);
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('dataUsage.title')),
        h('p', { style: { marginTop: 0 } }, used),
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('dataUsage.cap')),
            headSelect(String(dataUsage.capMb), caps, t('dataUsage.cap'), async (v) => { await dataUsage.setCapMb(Number(v)); show(); toast(t('common.saved')); })),
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('dataUsage.resetDay')),
            headSelect(String(dataUsage.resetDay), days, t('dataUsage.resetDay'), async (v) => { await dataUsage.setResetDay(Number(v)); show(); toast(t('common.saved')); })),
        h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t(dataUsage.kind === 'ios' ? 'dataUsage.noteIos' : 'dataUsage.note')),
        // What an hour costs (Lucas, 1 Nov.: is the original quality expensive?).
        h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t('dataUsage.perHour')),
        h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t('dataUsage.pinchNote')));
}

// iPhone, administrator account only (kaona-api's isAdmin === true): one try of Spotify's Web Playback SDK in
// this web view, which says `ready` or the SDK's error (spotify-sdk-probe.js).
function spotifySdkProbeSection({ platform, kaona }) {
    if (!(platform.mobile && platform.os === 'ios') || !sdkProbeAllowed(kaona)) return null;
    const out = h('p', { class: 'muted', style: { fontSize: '12px' } }, '');
    const btn = h('button', { class: 'btn', onclick: async () => {
        btn.disabled = true;
        out.textContent = t('views.spSdk.running');
        const r = await probeSpotifySdk({ kaona });
        out.textContent = r.ok ? 'ready' : `${r.state}${r.message ? ': ' + r.message : ''}`; // the SDK's own words, not translated
        btn.disabled = false;
    } }, t('views.spSdk.button'));
    return h('div', { class: 'section' }, h('h2', { class: 'section__title' }, t('views.spSdk.title')), btn, out);
}

function nativeAudioSettings({ platform, toast }) {
    if (!(platform.mobile && platform.os === 'ios')) return null;
    let on = true;
    try { on = localStorage.getItem('kaona:native-audio') !== 'off'; } catch { /* default */ }
    const box = h('input', { type: 'checkbox', checked: on, onchange: (e) => {
        try { localStorage.setItem('kaona:native-audio', e.target.checked ? 'on' : 'off'); } catch { /* private */ }
        toast(t('views.native.restart'), 4000);
    } });
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.native.title')),
        h('label', { class: 'form__row' }, box, t('views.native.label')));
}

// « Hors ligne »: what is on this device, how much it weighs, and where to
// take titles off it (they stream from the server again).
async function offlineSettings({ library, toast, offlineKeeper = null, rerender = () => {} }) {
    if (!library.canDownload) return null;
    const keeper = offlineKeeper;
    const keptIds = keeper ? await keeper.kept() : [];
    const wifiOnly = keeper ? await keeper.wifiOnly() : true;
    const playlistName = (id) => {
        if (id === OFFLINE_LIKED) return t('common.liked');
        const p = id.startsWith('splaylist:') ? library.serverPlaylistById(id) : library.playlistById(id);
        return p ? p.title || p.name || 'Playlist' : 'Playlist';
    };
    const n = library.offlineTracks().length;
    let bytes = 0;
    try { bytes = (await library.offlineUsage()).bytes || 0; } catch { /* unknown */ }
    const size = bytes >= 1e9 ? t('views.offlinePage.gb', { n: (bytes / 1e9).toLocaleString(dateLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }) : t('views.offlinePage.mb', { n: Math.max(n ? 1 : 0, Math.round(bytes / 1e6)) });
    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('common.offline')),
        h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: library.offlineMode === 'on', onchange: async (e) => {
                await library.setOfflineMode(e.target.checked ? 'on' : 'auto');
                toast(e.target.checked ? t('views.offlineSet.modeOn') : t('views.offlineSet.backOnline'));
                rerender();
            } }),
            t('views.offlineSet.mode')),
        h('p', { class: 'muted', style: { fontSize: '12px', margin: '2px 0 12px' } }, library.networkDown
            ? t('views.offlineSet.noNetwork')
            : t('views.offlineSet.auto')),
        h('p', { class: 'muted', dataset: { part: 'count' } }, n
            ? t('views.offlineSet.count', { n, size })
            : t('views.offlineSet.none')),
        library.quality ? h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('views.offlineSet.quality')),
            headSelect(library.quality.get('quality:offline'), qualityOptions(), t('views.offlineSet.quality'), async (v) => { await library.quality.set('quality:offline', v); toast(t('views.offlineSet.qualitySaved')); })) : null,
        // Kept up to date by themselves (offline-keep.js).
        keeper ? h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: keptIds.includes(OFFLINE_LIKED), onchange: async (e) => {
                await keeper.setKept(OFFLINE_LIKED, !!e.target.checked);
                toast(e.target.checked ? t('views.offlineSet.likedKept') : t('views.offlineSet.likedNotKept'));
                if (e.target.checked) keeper.sync().catch(() => {});
                rerender();
            } }),
            t('views.offlineSet.keepLiked')) : null,
        keeper ? h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: wifiOnly, onchange: async (e) => { await keeper.setWifiOnly(!!e.target.checked); toast(t('common.saved')); } }),
            t('views.offlineSet.wifiOnly')) : null,
        keeper && keptIds.length ? h('div', { class: 'kept-list' },
            h('p', { class: 'muted', style: { fontSize: '12px', margin: '8px 0 4px' } }, t('views.offlineSet.keptList')),
            ...keptIds.map((id) => h('div', { class: 'form__row', style: { alignItems: 'center', gap: '10px', marginBottom: '4px' } },
                h('span', null, '⤓ ' + playlistName(id)),
                h('button', { class: 'btn btn--small', onclick: async () => { await keeper.setKept(id, false); toast(t('views.offlineSet.unfollowed')); rerender(); } }, t('views.offlineSet.unfollow')))),
            h('button', { class: 'btn', style: { marginTop: '6px' }, onclick: async (e) => {
                const b = e.currentTarget; b.disabled = true; b.textContent = t('views.album.downloading');
                const r = await keeper.sync({ force: true }).catch(() => ({ done: 0 }));
                if (!r.done) toast(t('views.offlineSet.upToDate'));
                b.disabled = false; b.textContent = t('views.offlineSet.updateNow');
            } }, t('views.offlineSet.updateNow'))) : null,
        h('div', { class: 'form__row' },
            h('a', { class: 'btn', href: '#/offline' }, t('views.offlineSet.manage')),
            n ? h('button', { class: 'btn btn--danger', onclick: async () => {
                if (!await askConfirm(t('views.offlineSet.removeAllConfirm', { n }))) return;
                const gone = await library.removeOffline(library.offlineTracks().map((x) => x.id));
                toast(t('views.offlinePage.removedCount', { n: gone }));
            } }, t('views.offlinePage.removeAll')) : null));
}

// Réglages › Kaolu Account as an account card (Lucas, 18 Nov.: « plus personnel »): his Kaona avatar (the one
// settings-sync.js keeps, as profile-view.js and desk-layout.js show it), his name and @handle, and
// « Modifier le profil » to his profile. The name and a newer avatar come from the server's profile
// (profiles.js) when it answers; the card shows at once with what this device has.
function settingsAccountCard({ kaona, me, go }) {
    const handle = String(me.handle || '');
    const storedAvatar = (() => { try { return localStorage.getItem('kaona:profileAvatar') || ''; } catch { return ''; } })();
    const av = h('span', { class: 'set-acct__av', 'aria-hidden': 'true' });
    const paintAvatar = (url, name) => {
        av.replaceChildren();
        if (url) {
            const img = h('img', { src: url, alt: '', referrerpolicy: 'no-referrer', decoding: 'async' });
            img.onerror = () => { av.replaceChildren(h('span', null, (name || handle || '?').charAt(0).toUpperCase())); };
            av.append(img);
        } else av.append(h('span', null, (name || handle || '?').charAt(0).toUpperCase()));
    };
    paintAvatar(storedAvatar, handle);
    const nameEl = h('strong', { class: 'set-acct__name' }, handle || me.email || accountName());
    const card = h('div', { class: 'set-acct' },
        av,
        h('div', { class: 'set-acct__txt' },
            nameEl,
            h('span', { class: 'set-acct__handle', dir: 'auto' }, handle ? '@' + handle : ''),
            me.email ? h('span', { class: 'set-acct__mail' }, me.email) : null),
        go ? h('button', { type: 'button', class: 'btn set-acct__edit', onclick: () => go('/profile') }, icon('pencil', { size: 14 }), h('span', null, t('profile.edit'))) : null);
    if (handle && kaona && typeof kaona.profile === 'function') {
        Promise.resolve().then(() => kaona.profile(handle)).then((p) => {
            if (!p) return;
            if (p.name) nameEl.textContent = p.name;
            if (p.avatar && p.avatar !== storedAvatar) paintAvatar(p.avatar, p.name);
            else if (!storedAvatar) paintAvatar('', p.name);
        }).catch(() => {});
    }
    return card;
}

/** An administrator whose session does not open the administration: why, and the way in. Nothing for anyone else. */
function adminAccessNote({ kaona, platform, toast, rerender }) {
    if (typeof kaona.adminAccess !== 'function' || kaona.isAdmin() !== true || kaona.adminAccess() !== false) return null;
    const text = t('access.admin');
    return h('div', { class: 'kaccess-note' },
        h('p', null, text),
        kaona.me().email ? h('button', { type: 'button', class: 'btn', onclick: async () => {
            const r = await emailSignIn({ kaona, device: deviceName(platform), text });
            if (r === 'other') toast(t('access.other'), 5000);
            if (r === 'same') { toast(t('views.settings.signedIn')); rerender(); }
        } }, t('access.signIn')) : null);
}

/** What an account that leaves takes off this device (account-switch.js); Kaona Video's part inside Kaolu Player only. */
export function clearedNote() {
    const inPlayer = document.documentElement.dataset.inPlayer === '1';
    return h('div', { class: 'ask__body muted' }, h('p', null, t('accountSwitch.cleared')), inPlayer ? h('p', null, t('accountSwitch.clearedVideo')) : null);
}

/** « Signaler un bug », the last line of « Général » (the shell's own window). */
const bugLine = (shell, ps) => (shell && typeof shell.openBugModal === 'function' ? h('button', { type: 'button', class: 'btn kset__bug', onclick: () => shell.openBugModal() }, sheetIcon('bug'), h('span', null, (ps && ps.reportBug) || 'Report a Bug')) : null);
const legalLinksOf = (section) => (section ? [...section.querySelectorAll('.klegal > a')].map((a) => { a.className = ''; return a; }) : []);

export async function viewSettings({ kaona, platform, library, db, toast, rerender, sleep, setAccentFromCover, applyDesktopSettings, openMini: openMiniFn, shortcutsTaken = [], bus, announcer = null, audioOut = null, crossfade = null, go = null, themes = null, fx = null, autoplay = null, dataUsage = null }, query = null) {
    const playerShell = (() => {
        try { return window.parent !== window && window.parent.kaonaPlayer ? window.parent.kaonaPlayer : null; } catch { return null; }
    })();
    const tab = query && typeof query.get === 'function' ? query.get('tab') : '';
    // « Vidéo » on the sheet: the page, its title and its tabs are here, Kaona Video draws its cards over it (shell.js).
    if (playerShell && tab === 'video' && onSheet()) return rubricPage('video', h('div', { class: 'kset kset--video' }), arguments[0].go);
    const playerRubric = playerShell ? (tab === 'general' ? 'general' : 'music') : null;
    const ps = playerShell && typeof playerShell.strings === 'function' ? playerShell.strings() : null;
    const notifyShell = () => {
        try { if (playerShell && typeof playerShell.notifySync === 'function') playerShell.notifySync('music'); } catch { /* ignore */ }
    };
    // A phone inside Kaolu Player: its own cards (phone-settings.js).
    const onPhone = !!playerShell && onPhoneSettings();
    const asPart = (name, el) => { if (el) el.dataset.part = name; return el; };
    const accentOn = await db.settings.get('accent:cover', true);
    const desktopOn = platform.desktop
        ? Object.fromEntries(await Promise.all([['desktop:mediaKeys', true], ['desktop:closeToTray', true], ['desktop:startHidden', false], ['desktop:hideDock', true], ['call:pause', true]].map(async ([k, d]) => [k, await db.settings.get(k, d)])))
        : null;
    const updatesBlock = platform.canUpdate ? await updatesSection(arguments[0]) : platform.distribution === 'msix' ? await storeUpdatesSection(arguments[0]) : null;
    // The version, everywhere (the iPhone has no update button: a new build comes from the Mac).
    const appVersion = typeof platform.appVersion === 'function' ? await platform.appVersion().catch(() => '') : '';
    const discordBlock = platform.desktop ? await discordSection(arguments[0]) : null;
    const desktopCheck = (key, label, hint) => h('label', { class: 'check', dataset: { key } },
        h('input', { type: 'checkbox', checked: !!desktopOn[key], onchange: async (e) => { await db.settings.set(key, !!e.target.checked); if (applyDesktopSettings) await applyDesktopSettings(); toast(t('common.saved')); } }),
        h('span', null, label, hint ? h('small', { class: 'muted', style: { display: 'block' } }, hint) : null));
    const autostartOn = desktopOn && platform.autostart ? await platform.autostart().catch(() => null) : null;
    const mac = platform.os === 'macos';
    const linux = platform.os === 'linux';
    const me = kaona.me();
    const counters = me ? await kaona.counters().catch(() => null) : null;
    const scrobble = await db.settings.get('scrobbleToServer', true);
    // Kaona Connect: this device approves the Quick Connect code of another
    // device of the account asking for one of its Jellyfin servers
    // (connect.js): after asking (the default), without asking (never for a
    // Jellyfin administrator), or never. This device's choice only (not in
    // settings-sync.js).
    const approveJf = approveJellyfinMode(await db.settings.get('connect:approveJellyfin', 'ask'));
    const hasJellyfin = library.servers.some((s) => s.kind === 'jellyfin');
    const fmt = (n) => (n === null || n === undefined ? '—' : String(n));
    const afterSignIn = (word) => {
        toast(word);
        library.syncPending().catch(() => {});
        library.syncSources({ push: true }).then(() => notifyShell()).catch(() => notifyShell());
        notifyShell();
        rerender();
    };

    const account = me
        ? h('div', { class: 'form' },
            settingsAccountCard({ kaona, me, go }),
            adminAccessNote({ kaona, platform, toast, rerender }),
            // « Messages » is in his profile now (Lucas, 22 nov.: a button at its top right, inbox.js entryButton).
            h('dl', { class: 'kv' },
                kaona.kind === 'mock' ? [h('dt', null, t('views.settings.mode')), h('dd', null, t('views.settings.demo'))] : null,
                counters ? [h('dt', null, t('views.settings.listensSent')), h('dd', null, fmt(counters.listens)), h('dt', null, t('views.settings.likesOnAccount')), h('dd', null, fmt(counters.likes)), h('dt', null, t('views.settings.sourcesOnAccount')), h('dd', null, fmt(counters.sources || 0))] : null),
            h('div', { class: 'form__row' },
                approving ? null : approveDeviceBlock({ kaona, toast, rerender }),
                // What was this account's leaves the device (account-switch.js); its folders stay.
                h('button', { class: 'btn', dataset: { act: 'out' }, onclick: async () => {
                    const signOut = { ok: t('views.settings.signOut') };
                    if (!await askConfirm(t('accountSwitch.leave'), { ...signOut, body: clearedNote() })) return;
                    approving = null;
                    toast(t('accountSwitch.sending'), 15000);
                    if (!await accountLeaving().flush() && !await askConfirm(t('accountSwitch.unsent'), { ...signOut, danger: true, careful: true })) return;
                    await accountLeaving().leave();
                } }, t('views.settings.signOut')),
                // The account and all it holds erased on kaona-api (App Store rule 5.1.1(v)), and off this device.
                typeof kaona.deleteAccount === 'function' ? h('button', { class: 'btn btn--danger', dataset: { act: 'delete' }, onclick: async () => {
                    try {
                        // Refused for the kind of session: signed in by e-mail, then asked again (session-access.js).
                        const done = await deleteAccountFlow({
                            kaona,
                            confirm: (who) => askConfirm(t('views.settings.deleteAccountConfirm', { email: who.email }), { danger: true, careful: true, ok: t('views.settings.deleteAccount'), body: clearedNote() }),
                            signIn: async () => {
                                const r = await emailSignIn({ kaona, device: deviceName(platform), text: t('access.delete') });
                                if (r === 'same') rerender();
                                return r;
                            },
                        });
                        if (done === 'other') toast(t('access.deleteOther'), 6000);
                        if (done !== 'deleted') return;
                        approving = null;
                        toast(t('views.settings.accountDeleted'), 4000);
                        await accountLeaving().leave({ forget: true });
                    } catch (e) { toast(t('views.settings.deleteAccountFailed', { msg: e.message || e }), 5000); }
                } }, t('views.settings.deleteAccount')) : null),
            approving ? approveDeviceBlock({ kaona, toast, rerender }) : null,
            // The people he blocked (inbox.js through share-hook.js), each with « Débloquer ».
            blockedPeopleSection(),
            // His signed-in devices, one or all the others signed out (sessions-view.js, kaona-api /v1/me/sessions).
            connectedDevicesSection({ kaona, toast }),
            hasJellyfin ? h('div', { style: { marginTop: '10px' } },
                h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '4px' } },
                    h('span', null, t('views.settings.approveJellyfin')),
                    headSelect(approveJf, [['ask', t('views.settings.approveJellyfinAsk')], ['auto', t('views.settings.approveJellyfinAuto')], ['off', t('views.settings.approveJellyfinOff')]], t('views.settings.approveJellyfin'), async (v) => { await db.settings.set('connect:approveJellyfin', approveJellyfinMode(v)); toast(t('common.saved')); })),
                h('small', { class: 'muted', style: { display: 'block' } }, t('views.settings.approveJellyfinSub')),
                h('small', { class: 'muted', style: { display: 'block', marginTop: '4px' } }, t('views.settings.approveJellyfinWarn'))) : null)
        : pairing
            ? (() => { // signing in from another device: the code, waiting
                const block = pairingBlock();
                const retry = block.querySelector('[data-pair-retry]');
                if (retry) retry.onclick = () => startPairing({ kaona, platform, rerender, onSignedIn: () => afterSignIn(t('views.settings.signedIn')) });
                block.querySelector('[data-pair-cancel]').onclick = () => { stopPairing(); rerender(); };
                return block;
            })()
        : pendingSignIn && kaona.kind !== 'mock'
            ? (() => { // step two: the code that reached the mailbox
                const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '123 456', required: true, value: pendingSignIn.devCode || '' });
                const err = h('div', { class: 'form__error' });
                return h('form', {
                    class: 'form',
                    onsubmit: async (e) => {
                        e.preventDefault();
                        err.textContent = '';
                        try {
                            await kaona.verify({ email: pendingSignIn.email, code: code.value, device: deviceName(platform) });
                            pendingSignIn = null;
                            afterSignIn(t('views.settings.signedIn'));
                        } catch (ex) { err.textContent = ex.message || String(ex); }
                    },
                },
                    h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.settings.codeSent', { email: pendingSignIn.email, minutes: pendingSignIn.minutes })),
                    pendingSignIn.devCode ? h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.settings.devCode')) : null,
                    h('label', null, t('views.settings.codeLabel'), code),
                    err,
                    h('div', { class: 'form__row' },
                        h('button', { class: 'btn btn--primary', type: 'submit' }, t('views.settings.signIn')),
                        h('button', { class: 'btn', type: 'button', onclick: () => { pendingSignIn = null; rerender(); } }, t('views.settings.otherEmail'))));
            })()
            : (() => { // step one: the e-mail
                const email = h('input', { type: 'email', placeholder: t('views.settings.emailPlaceholder'), required: true, autocomplete: 'email', value: (pendingSignIn && pendingSignIn.email) || '' });
                const err = h('div', { class: 'form__error' });
                return h('form', {
                    class: 'form',
                    onsubmit: async (e) => {
                        e.preventDefault();
                        err.textContent = '';
                        try {
                            const r = await kaona.requestMagicLink(email.value);
                            if (kaona.kind === 'mock') { afterSignIn(t('views.settings.signedInDemo')); return; }
                            pendingSignIn = { email: r.email, devCode: r.devCode, minutes: r.expiresInMinutes || 15 };
                            toast(t('views.settings.codeSentToast'));
                            rerender();
                        } catch (ex) { err.textContent = ex.message || String(ex); }
                    },
                },
                    h('label', null, t('views.settings.email'), email),
                    h('div', { class: 'muted', style: { fontSize: '12px' } }, t('views.settings.kaonaIdNote')),
                    err,
                    h('div', { class: 'form__row' },
                        h('button', { class: 'btn btn--primary', type: 'submit' }, kaona.kind === 'mock' ? t('views.settings.signInDemo') : t('views.settings.getCode')),
                        // No e-mail: a device already signed in approves this one.
                        kaona.kind === 'mock' ? null : h('button', { class: 'btn', type: 'button', onclick: () => startPairing({ kaona, platform, rerender, onSignedIn: () => afterSignIn(t('views.settings.signedIn')) }) }, t('views.settings.signInOtherDevice'))));
            })();

    const scrobbleBox = h('input', { type: 'checkbox', checked: !!scrobble, onchange: async (e) => { await db.settings.set('scrobbleToServer', !!e.target.checked); toast(t('common.saved')); } });

    // Informations légales (App Store, Lucas, 30 Nov.): the terms of use, the privacy policy, the support page.
    const legalLink = (key, url) => h('a', { class: 'btn', href: url, onclick: (e) => { e.preventDefault(); openExternal(platform, url); } }, t(key));
    const legal = legalUrls();
    // Without a legal site in the build there is nothing to link: the section is left out.
    const legalSection = !legal.terms && !legal.privacy && !legal.support ? null : h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('legal.title')),
        h('p', { class: 'muted section__sub' }, t('legal.note')),
        h('div', { class: 'klegal' }, legal.terms ? legalLink('legal.terms', legal.terms) : null, legal.privacy ? legalLink('legal.privacy', legal.privacy) : null, legal.support ? legalLink('legal.support', legal.support) : null));

    const aboutLink = (key, url) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.preventDefault(); openExternal(platform, url); } }, t(key));
    const aboutSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.settings.about')),
        // What happened on this device, as text to paste when asking for help (journal.js).
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px', flexWrap: 'wrap' } },
            h('button', { class: 'btn', onclick: async () => {
                const version = typeof platform.appVersion === 'function' ? await platform.appVersion().catch(() => '') : '';
                const text = journalText({ version, plateforme: platform.kind + (platform.mobile ? ' · mobile' : '') + (platform.os ? ' · ' + platform.os : ''), appareil: deviceName(platform) });
                toast(await copyText(text) ? t('views.settings.journalCopied') : t('views.settings.copyFailed'));
            } }, t('views.settings.copyJournal')),
            playerShell && typeof playerShell.openBugModal === 'function'
                ? h('button', { class: 'btn', type: 'button', onclick: () => playerShell.openBugModal() }, (ps && ps.reportBug) || 'Report a Bug')
                : null,
            h('span', { class: 'muted', style: { fontSize: '12px' } }, t('views.settings.journalHint'))),
        h('dl', { class: 'kv' },
            h('dt', null, t('views.settings.versionLabel')), h('dd', null, (appVersion || '?') + (platform.os === 'ios' ? t('views.settings.iosVersionSub') : '')),
            // A phone keeps the version and the licence.
            ...(platform.mobile ? [] : [h('dt', null, t('views.settings.platform')), h('dd', null, platform.kind + (platform.mobile ? ' · mobile' : '') + (platform.os ? ' · ' + platform.os : '')),
            h('dt', null, t('views.settings.database')), h('dd', null, playerShell ? 'sqlite (kaona.db · kaona-video.db)' : db.kind),
            h('dt', null, t('views.settings.player')), h('dd', null, playerShell ? `${PLAYER_NAME} (Music + Video)` : 'uppwind-music-player (packages/music-player)'),
            h('dt', null, t('views.settings.listenRule')), h('dd', null, t('views.settings.listenRuleValue'))]),
            h('dt', null, t('views.settings.licence')), h('dd', null, 'GNU GPL 3', ' · ', aboutLink('views.settings.sourceCode', SOURCE_URL), ' · ', aboutLink('views.settings.libraries', noticesUrl(platform))),
            // Kaolu Player on a computer: the Atelier's MediaInfo, shipped in lib/ with its licence (Kaona Video's setup-tools.mjs).
            playerShell && !platform.mobile ? [h('dt', null, t('views.settings.bundledTools')), h('dd', null, t('views.settings.bundledToolsValue'), ' · ', h('a', { href: 'https://mediaarea.net/fr/MediaInfo', target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.preventDefault(); openExternal(null, 'https://mediaarea.net/fr/MediaInfo'); } }, 'mediaarea.net'),
                // GPL-2: where the source of the very version shipped is (scripts/setup-tools.mjs of Kaona Video).
                ' · ', h('a', { href: 'https://mkvtoolnix.download/sources/mkvtoolnix-99.0.tar.xz', target: '_blank', rel: 'noopener noreferrer', onclick: (e) => { e.preventDefault(); openExternal(null, 'https://mkvtoolnix.download/sources/mkvtoolnix-99.0.tar.xz'); } }, t('views.settings.bundledToolsSources')))] : null));

    // The interface's language (i18n.js), the player's included; the label stays in both languages
    // so either reader finds it. One row for Kaona Music alone (under Lecture) and for Kaolu Player's
    // « Général »: the same languages (Kaona Music's own), the same setting (`ui:lang`). The player's
    // shell has no language of its own, it shows this one (app.js tells it).
    const langRow = () => h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
        h('span', null, 'Langue / Language'),
        headSelect(getLangSetting(), [['auto', t('settings.lang.auto')], ...LANGS.map((c) => [c, LANG_LABELS[c]])], 'Langue / Language', async (v) => { await db.settings.set('ui:lang', v); setLangSetting(v); }));

    // Kaona Kit 1.3.0: « Interface sounds » and one switch per sound type (sounds-settings.js, hand-over note 35).
    const soundsRow = () => soundsSettings({ platform });

    // Kaona Kit 1.0.0: interactive sleep ring (s1·b5) when KaonaMotion.ring is available.
    const sleepRingEl = () => {
        const km = typeof globalThis !== 'undefined' ? globalThis.KaonaMotion : null;
        if (!sleep || !km || !km.ring || typeof km.ring.create !== 'function') return null;
        const st = sleep.status();
        const curMins = st.active && st.mode === 'minutes' ? Math.min(60, Math.max(0, Math.round((st.remainingMs || 0) / 60000))) : 0;
        const r = km.ring.create({
            max: 60,
            value: curMins,
            label: t('kit.sleepRingLabel'),
            valueText: (v) => (v ? `${v} ${t('kit.sleepRingUnit')}` : t('sleepTimer.off')),
            onInput: (v) => { r.center(v ? String(v) : '0', t('kit.sleepRingUnit')); },
            onChange: (v) => {
                if (v <= 0) sleep.cancel();
                else sleep.setMinutes(v);
                r.center(v ? String(v) : '0', t('kit.sleepRingUnit'));
            },
        });
        r.el.style.setProperty('--kring-size', '96px');
        r.center(curMins ? String(curMins) : '0', t('kit.sleepRingUnit'));
        return r.el;
    };

    const sheet = !!playerShell && onSheet();
    if (playerRubric === 'general' && !sheet && !onPhone) {
        const srcBlock = sourcesSummary({ library, platform, go, toast });
        if (srcBlock && ps && ps.sharedSourcesNote) {
            srcBlock.append(h('p', { class: 'muted', style: { fontSize: '12px', marginTop: '8px', marginBottom: 0 } }, ps.sharedSourcesNote, ps.jellyfinMusicNote ? ' ' + ps.jellyfinMusicNote : ''));
        }
        return settingsPage(null,
            h('div', { class: 'section section--profile' }, h('h2', { class: 'section__title' }, t('kp.profile.title')), h('p', { class: 'muted section__sub' }, t('kp.profile.sub')), account),
            srcBlock,
            h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, 'Langue / Language'),
                langRow()),
            appearanceSection({ themes, toast, phone: !!platform.mobile }),
            h('div', { class: 'section' },
                h('label', { class: 'check' },
                    h('input', { type: 'checkbox', checked: !!accentOn, onchange: async (e) => { await db.settings.set('accent:cover', !!e.target.checked); if (setAccentFromCover) setAccentFromCover(!!e.target.checked); notifyShell(); toast(t('common.saved')); } }),
                    t('views.settings.accent')),
                soundsRow()),
            appIconSettings(platform),
            // The updates of the whole app, beside its version (Lucas, 13 Nov.: « comment je peux m'en assurer ? »).
            updatesBlock ? h('div', { class: 'section' },
                h('h2', { class: 'section__title' }, t('views.settings.updates')),
                updatesBlock) : null,
            legalSection,
            aboutSection);
    }

    const noBusLevel = !!platform.bitPerfect || (!!platform.mobile && platform.kind === 'tauri' && !platform.nativeAudio);
    const playbackSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.settings.playback')),
        // These two act wherever Kaona's bus sets the level: desktop, web, and
        // the phones' native engines (Android's takes the page's volume; the
        // iPhone's too, and fades a song's start and end itself, screen locked:
        // KaonaAudio.swift `fade`). Not in a phone's web view without the
        // engine (iOS ignores a page's volume), nor in bit-perfect: the level
        // stays at 100 % (audio-bus.js fixedVolume).
        noBusLevel ? null : h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: !!(await db.settings.get('audio:normalize', true)), onchange: async (e) => { await db.settings.set('audio:normalize', !!e.target.checked); if (bus) bus.configure({ normalize: !!e.target.checked }); toast(t('common.saved')); } }),
            t('views.settings.normalize')),
        // Mode Album (17 nov.): an album played whole keeps its own differences (main.js songGain).
        noBusLevel ? null : h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: (await db.settings.get('audio:album-gain', true)) !== false, onchange: async (e) => { await db.settings.set('audio:album-gain', !!e.target.checked); if (bus) bus.configure({ albumMode: !!e.target.checked }); toast(t('common.saved')); } }),
            h('span', { class: 'check__text' }, t('views.settings.albumGain'), h('small', { class: 'muted', style: { display: 'block', fontSize: '12px' } }, t('views.settings.albumGainSub')))),
        noBusLevel ? null : h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('views.settings.fadeLabel')),
            headSelect(String(await db.settings.get('audio:fade', 0)), FADE_OPTIONS(), t('views.settings.fade'), async (v) => { await db.settings.set('audio:fade', Number(v)); if (bus) bus.configure({ fade: Number(v) }); toast(t('common.saved')); })),
        // Bit-perfect: no crossfade (Windows' engine plays one song as it is).
        crossfade && crossfade.supported && !platform.bitPerfect ? h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('views.settings.crossfade')),
            headSelect(String(await db.settings.get('audio:crossfade', 0)), CROSSFADE_OPTIONS(), t('views.settings.crossfade'), async (v) => { await db.settings.set('audio:crossfade', Number(v)); crossfade.configure(Number(v)); toast(t('common.saved')); }),
            h('span', { class: 'muted form__note' }, t('views.settings.crossfadeNote'))) : null,
        crossfade && crossfade.supported && !platform.bitPerfect ? h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: (await db.settings.get('audio:crossfade-smart', true)) !== false, onchange: async (e) => { await db.settings.set('audio:crossfade-smart', !!e.target.checked); if (crossfade.setSmart) crossfade.setSmart(!!e.target.checked); toast(t('common.saved')); } }),
            t('views.settings.crossfadeSmart')) : null,
        // Bit-perfect on (or the element can't mix two songs): the row stays, greyed, with why (Lucas, 18 Nov.:
        // « je ne vois pas le réglage de crossfade »).
        crossfade && (!crossfade.supported || platform.bitPerfect) ? h('div', { class: 'form__row is-disabled', style: { alignItems: 'center', gap: '12px', marginBottom: '10px', opacity: '.6' } },
            h('span', null, t('views.settings.crossfade')),
            h('select', { class: 'select', disabled: true }, h('option', null, t('views.settings.crossfadeOff'))),
            h('span', { class: 'muted form__note' }, platform.bitPerfect ? t('views.settings.crossfadeBitPerfect') : t('views.settings.crossfadeNative'))) : null,
        h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: (await db.settings.get('autoplay:on', true)) !== false, onchange: async (e) => { await db.settings.set('autoplay:on', !!e.target.checked); if (autoplay) autoplay.refresh(); toast(t('common.saved')); } }),
            t('views.settings.autoplay')),
        h('p', { class: 'muted', style: { fontSize: '12px', marginTop: 0 } }, t('views.settings.autoplayNote')),
        // A server's quality on this device, not synced (stream-quality.js).
        library.quality ? h('div', { class: 'form__row', dataset: { part: 'quality' }, style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, platform.mobile ? t('views.settings.qualityWifi') : t('views.settings.qualityServers')),
            headSelect(library.quality.get('quality:wifi'), qualityOptions(), t('views.settings.qualityWifi'), async (v) => { await library.quality.set('quality:wifi', v); toast(t('views.settings.savedNextSong')); })) : null,
        library.quality && platform.mobile ? h('div', { class: 'form__row', dataset: { part: 'quality' }, style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('views.settings.qualityMobile')),
            headSelect(library.quality.get('quality:mobile'), qualityOptions(), t('views.settings.qualityMobile'), async (v) => { await library.quality.set('quality:mobile', v); toast(t('views.settings.savedNextSong')); })) : null,
        library.quality ? h('p', { class: 'muted', dataset: { part: 'quality' }, style: { fontSize: '12px', marginTop: 0 } }, t('views.settings.qualityNote')) : null,
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginBottom: '10px' } },
            h('span', null, t('views.sleep.label')), sleepSelect(sleep),
            sleep && sleep.status().active ? h('span', { class: 'muted', dataset: { live: '' } }, sleepLabel(sleep.status())) : null,
            onPhone ? null : sleepRingEl()),
        // Inside Kaolu Player, language & cover accent live in Général so they never appear twice.
        // (Standalone: the rows are here.)
        playerShell ? null : langRow(),
        playerShell ? null : soundsRow(),
        playerShell ? null : h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: !!accentOn, onchange: async (e) => { await db.settings.set('accent:cover', !!e.target.checked); if (setAccentFromCover) setAccentFromCover(!!e.target.checked); toast(t('common.saved')); } }),
            t('views.settings.accent')),
        h('label', { class: 'check', dataset: { fold: 'online' } },
            h('input', { type: 'checkbox', checked: !!(await db.settings.get('covers:online', true)), onchange: async (e) => { await db.settings.set('covers:online', !!e.target.checked); toast(t('common.saved')); } }),
            t('views.settings.covers')),
        h('label', { class: 'check', dataset: { fold: 'online' } },
            h('input', { type: 'checkbox', checked: !!(await db.settings.get('lyrics:online', true)), onchange: async (e) => { await db.settings.set('lyrics:online', !!e.target.checked); toast(tx('common.saved')); } }),
            tx('views.settings.lyrics')),
        // The card at the end of an album heard whole (album-journal-view.js).
        asPart('journal', await journalPromptSetting({ db, toast })),
        // Credits and « Prochainement » ask MusicBrainz (credits.js, upcoming.js).
        h('label', { class: 'check', dataset: { fold: 'online' } },
            h('input', { type: 'checkbox', checked: !!(await db.settings.get('credits:online', true)), onchange: async (e) => { await db.settings.set('credits:online', !!e.target.checked); toast(t('common.saved')); } }),
            t('credits.setting')),
        h('label', { class: 'check', dataset: { part: 'scrobble' } }, scrobbleBox, tx('views.settings.scrobble').trim()));

    const dataSection = h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.settings.data')),
        h('p', { class: 'muted' }, t('views.settings.dataSub')),
        h('div', { class: 'form__row' },
            h('button', {
                class: 'btn',
                onclick: async () => {
                    try {
                        // A phone: the system's share sheet takes the file and says the rest (data-export.js).
                        const r = await exportMyData({ library, platform });
                        if (r.shared) return;
                        if (r.where) playUiSound('done');
                        toast(r.where ? t('views.settings.exported', { name: lastSegment(r.where) }) : t('views.settings.exportCancelled'));
                    } catch (e) { toast(t('views.settings.exportFailed', { msg: e.message || e })); }
                },
            }, t('views.settings.export')),
            // « Importer une playlist » (playlist-io.js): here, not in the library's list.
            go ? h('button', { class: 'btn', title: tx('playlistIo.formats'), onclick: () => openImportSheet({ library, go, toast, platform }) }, tx('playlistIo.title')) : null),
        await hiddenOnHomeRow(db, rerender));

    // One group for how the app starts and what closing it does.
    const startupSection = desktopOn ? h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('startup.title')),
        // « Démarrer réduit » (8 Dec.): every start, not only the session's; « Masquer du Dock quand réduit »: the Mac.
        desktopCheck('desktop:startHidden', t('views.settings.startHidden'), t(mac ? 'views.settings.startHiddenSubMac' : 'views.settings.startHiddenSub')),
        mac ? desktopCheck('desktop:hideDock', t('views.settings.hideDock'), t('views.settings.hideDockSub')) : null,
        // Not a synced setting: the startup list is this computer's.
        autostartOn === null ? null : h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: !!autostartOn, onchange: async (e) => { try { await platform.setAutostart(!!e.target.checked); toast(mac || linux ? (e.target.checked ? t('views.settings.loginOn') : t('views.settings.loginOff')) : (e.target.checked ? t('views.settings.windowsOn') : t('views.settings.windowsOff'))); } catch (ex) { e.target.checked = !e.target.checked; toast(t('views.failed', { msg: ex.message || ex })); } } }),
            mac
                ? h('span', null, t('views.settings.openAtLogin'), h('small', { class: 'muted', style: { display: 'block' } }, t('views.settings.openAtLoginSub')))
                // Linux: « Ouvrir à la connexion », waiting in the tray as on Windows.
                : h('span', null, t(linux ? 'views.settings.openAtLogin' : 'views.settings.startWithWindows'), h('small', { class: 'muted', style: { display: 'block' } }, t('views.settings.startWithWindowsSub')))),
        mac
            ? desktopCheck('desktop:closeToTray', t('views.settings.trayMac'), t('views.settings.trayMacSub'))
            // Linux (AppIndicator): a click on the icon opens its menu, never the window.
            : desktopCheck('desktop:closeToTray', t('views.settings.trayWin'), platform.os === 'linux'
                ? t('views.settings.trayLinuxSub', { show: t('desktop.tray.show'), quit: t('desktop.tray.quit') })
                : t('views.settings.trayWinSub')),
        ) : null;

    const desktopSection = desktopOn ? h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('views.settings.desktop')),
        shortcutsTaken.length ? h('p', { class: 'muted', style: { fontSize: '12px', color: '#ffb38a' } }, t('views.settings.shortcutsTaken', { list: shortcutsTaken.join(', ') })) : null,
        // A Mac's media keys and Control Center always reach the app playing (Now Playing).
        mac ? null : desktopCheck('desktop:mediaKeys', t('views.settings.mediaKeys'), t('views.settings.mediaKeysSub')),
        // A call on the PC pauses what plays (call-pause.js, call_watch.rs: Windows, the Mac, Linux).
        platform.os === 'windows' || platform.os === 'macos' || linux ? desktopCheck('call:pause', t('views.settings.callPause'), t(platform.os === 'macos' ? 'views.settings.callPauseSubMac' : linux ? 'views.settings.callPauseSubLinux' : 'views.settings.callPauseSub')) : null,
        h('div', { class: 'form__row', dataset: { part: 'mini' }, style: { margin: '6px 0 10px' } },
            h('button', { class: 'btn', onclick: () => openMiniFn && openMiniFn() }, t('views.settings.openMini')),
            h('span', { class: 'muted', style: { fontSize: '12px', alignSelf: 'center' } }, mac ? t('views.settings.miniMac') : t('views.settings.miniWin'))),
        discordBlock,
        // In Kaolu Player they are in Général, beside the version.
        playerRubric ? null : updatesBlock) : null;

    if (onPhone && playerRubric === 'music') {
        return rubricPage('music', h('div', { class: 'kset pset' }, ...phoneMusic({
            playback: playbackSection,
            fallback: await fallbackSettings({ library, db, toast, rerender, kaona }),
            soundSheet: soundTitle(audioOut, fx) ? soundSheet : null,
            soundNote: soundTitle(audioOut, fx),
            native: nativeAudioSettings({ platform, toast }),
            stride: strideSection({ stride: arguments[0].stride, toast }),
            probe: spotifySdkProbeSection({ platform, kaona }),
            dataUsage: dataUsageSettings(dataUsage, toast),
            offline: await offlineSettings(arguments[0]),
            scrobble: await scrobbleSettings({ kaona, platform, toast, rerender, announcer }),
            history: await historySettings({ kaona, platform, toast }),
            screen: npScreenSettings({ platform }),
        })), go);
    }

    if (sheet || onPhone) {
        const look = appearanceSection({ themes, toast, parts: true, phone: onPhone });
        const accentRow = h('label', { class: 'check' },
            h('input', { type: 'checkbox', checked: !!accentOn, onchange: async (e) => { await db.settings.set('accent:cover', !!e.target.checked); if (setAccentFromCover) setAccentFromCover(!!e.target.checked); toast(t('common.saved')); } }),
            h('span', null, t('views.settings.accent'), h('small', null, t('themes.coverNote'))));
        const langs = [['auto', t('setSheet.langAuto')], ...LANGS.map((c) => [c, LANG_LABELS[c]])];
        const langNow = getLangSetting();
        const langWheel = wheel({
            label: t('setSheet.lang'),
            touch: onPhone,
            items: langs.map(([c, name]) => ({ art: langArt(c), name, note: c === 'auto' ? LANG_LABELS[getLang()] : '', alt: c })),
            index: Math.max(0, langs.findIndex(([c]) => c === langNow)),
            onDone: async (n, before) => { if (n === before) return; const v = langs[n][0]; await db.settings.set('ui:lang', v); setLangSetting(v); },
        });
        const lookCard = look && look.look.length ? setCard([h('p', { class: 'kset__cap' }, t('look.parts')), twoCols(rowsOf(look.look))]) : null;
        if (lookCard) lookCard.hidden = look.mode !== 'uppwind';
        let themeSoon = 0;
        const setTheme = (n) => { clearTimeout(themeSoon); const x = look.themes[n]; if (lookCard) lookCard.hidden = x.id !== 'uppwind'; return themes.setMode(x.id); };
        const themeWheel = look ? wheel({
            label: t('themes.theme'),
            touch: onPhone,
            items: look.themes.map((x) => ({ art: themeArt(x.id, x.bg), name: x.name })),
            index: Math.max(0, look.themes.findIndex((x) => x.id === look.mode)),
            // The window takes each one as the wheel passes.
            onTick: (n) => { clearTimeout(themeSoon); themeSoon = setTimeout(() => setTheme(n), 90); },
            onDone: (n) => setTheme(n),
        }) : null;
        const menusRow = h('div', { class: 'kset__menus' });
        const drawMenus = () => {
            const off = hiddenMenus('music');
            menusRow.replaceChildren(...(off.length ? [setRow(t('setSheet.menus'), String(off.length), h('button', { type: 'button', class: 'btn', onclick: () => { setHiddenMenus('music', []); drawMenus(); } }, t('setSheet.menusShow')))] : []));
        };
        drawMenus();
        const about = [...aboutSection.querySelectorAll('.kv > dd')];
        const playRows = [...playbackSection.children].filter((el) => !el.matches('.section__title'));
        const online = rowsOf(playRows.filter((el) => el.dataset.fold === 'online'));
        const discordRows = discordBlock ? rowsOf([...discordBlock.children]) : [];
        const callPause = desktopSection ? desktopSection.querySelector('[data-key="call:pause"]') : null;
        const miniRow = desktopSection ? desktopSection.querySelector('[data-part="mini"]') : null;
        const desk = desktopSection ? rowsOf([...desktopSection.children].filter((el) => !el.matches('.section__title') && ![callPause, miniRow, discordBlock].includes(el))) : [];
        if (miniRow) {
            const btn = miniRow.querySelector('button');
            const name = btn.textContent;
            btn.textContent = t('setSheet.open');
            btn.setAttribute('aria-label', name);
            desk.push(setRow(name, miniRow.querySelector('.muted').textContent, btn));
        }
        // One page per rubric (the row of tabs is frame-boot.js's): what is only Music's is under « Musique ».
        const music = async () => [
            setGroup(t('setSheet.playback'), 'play', setCard([twoCols(rowsOf(playRows.filter((el) => el.dataset.fold !== 'online'))),
                foldSection('fallback', await fallbackSettings({ library, db, toast, rerender, kaona })),
                setFold('online', t('setSheet.online'), '', online)])),
            setGroup(t('setSheet.sound'), 'computer', setCard([
                foldSection('output', audioOutputSection({ audioOut, toast, phone: false, here: platform.thisDevice, bitPerfect: !!platform.bitPerfect, ask: null })),
                foldSection('bitperfect', bitPerfectSection({ platform, toast })),
                foldSection('fx', fxSection({ fx })),
                foldSection('stride', strideSection({ stride: arguments[0].stride, toast }))])),
            setGroup(t('common.library'), 'library', setCard([
                foldSection('offline', await offlineSettings(arguments[0])),
                foldSection('scrobble', await scrobbleSettings({ kaona, platform, toast, rerender, announcer })),
                foldSection('history', await historySettings({ kaona, platform, toast }))])),
            // Nothing hidden: no title over an empty card.
            hiddenMenus('music').length ? setGroup(t('setSheet.look'), 'palette', setCard([menusRow])) : []];
        const general = () => {
            const acct = accountCards(account) || [setCard([h('div', { class: 'section--profile' }, account)])];
            const src = partsOf(sourcesSummary({ library, platform, go, toast }));
            const sounds = soundsRow();
            const bug = bugLine(playerShell, ps);
            const legalLinks = legalLinksOf(legalSection);
            return [
                setGroup(t('startup.title'), 'power', startupSection ? setCard([twoCols(rowsOf([...partsOf(startupSection).kids, callPause]))]) : null),
                setGroup(t('setSheet.account'), 'person', ...acct, setCard([foldSection('data', dataSection)])),
                // Where the music comes from: in sight, and its page one click away.
                setGroup(src.title, 'cloud', setCard([
                    setRow(src.note, [ps && ps.sharedSourcesNote, ps && ps.jellyfinMusicNote].filter(Boolean).join(' '), go ? h('button', { type: 'button', class: 'btn', onclick: () => go('/sources') }, t('views.summary.manage')) : null),
                    ...src.kids.filter((el) => el.matches('.src-rows')).map((el) => { el.classList.add('kset__raw'); return el; })])),
                setGroup(t('setSheet.look'), 'palette',
                    setCard([setRow(t('setSheet.lang'), '', langWheel), themeWheel ? setRow(t('themes.theme'), '', themeWheel) : null, look ? setRow(t('themes.accent'), '', look.swatches) : null, ...rowsOf([accentRow])]),
                    lookCard,
                    // Kaolu Player's bar of playlists, above the buttons' look.
                    setCard(sideStyleRows(setRow)),
                    look ? setCard([look.buttons ? setRow(t('themes.buttons'), '', look.buttons) : null, ...rowsOf([look.living, look.glow, look.tint])]) : null),
                setGroup(t('setSheet.computer'), 'computer', setCard([
                    foldSection('shortcuts', shortcutsSettings({ platform, userShortcuts: arguments[0].userShortcuts })),
                    sounds ? setFold('sounds', t('settings.sounds.title'), t('settings.sounds.sub'), [sounds]) : null,
                    ...desk,
                    discordRows.length ? setFold('discord', 'Discord', t('views.discord.show'), discordRows) : null])),
                setGroup(t('views.settings.updates'), 'refresh', setCard([
                    ...(updatesBlock ? [updatesBlock] : [setRow(PLAYER_NAME + (appVersion ? ' ' + appVersion : ''), '')]),
                    setRow(...nameAndNote(t('views.settings.copyJournal')).slice(0, 1), t('views.settings.journalHint'), aboutSection.querySelector('.form__row > .btn'))])),
                h('div', { class: 'kset__legal' }, h('span', null, t('views.settings.licence'), ' '), ...about.filter((dd) => dd.querySelector('a')).flatMap((dd) => [...dd.childNodes].filter((x) => x.nodeType === 1 || x.textContent.trim() !== '·').map((x) => h('span', null, x))), ...legalLinks),
                bug];
        };
        if (onPhone) {
            const sounds = soundsRow();
            const licence = about.filter((dd) => dd.querySelector('a')).flatMap((dd) => [...dd.childNodes].filter((x) => x.nodeType === 1 || x.textContent.trim() !== '·').map((x) => h('span', null, x)));
            return rubricPage('general', h('div', { class: 'kset pset' }, ...phoneGeneral({
                account, dataSection, go, langWheel, themeWheel, look, lookCard, accentRow, sounds, licence,
                sources: sourcesSummary({ library, platform, go, toast }),
                sourcesNote: [ps && ps.sharedSourcesNote, ps && ps.jellyfinMusicNote].filter(Boolean).join(' '),
                appIcon: appIconSettings(platform),
                soundTitle: t('settings.sounds.title'), soundNote: t('settings.sounds.sub'),
                updates: updatesBlock,
                version: PLAYER_NAME + (appVersion ? ' ' + appVersion : ''),
                copyJournal: aboutSection.querySelector('.form__row > .btn'),
                legal: legalLinksOf(legalSection), bug: bugLine(playerShell, ps),
            })), go);
        }
        return rubricPage(playerRubric, h('div', { class: 'kset' }, ...(playerRubric === 'music' ? await music() : general()).flat()), go);
    }

    if (playerRubric === 'music') {
        return settingsPage(null,
            playbackSection,
            await fallbackSettings({ library, db, toast, rerender, kaona }),
            // On a phone it is in the playlists' « … », as on a computer (viewLibrary).
            platform.mobile ? null : ytChannelsSection({ toast, go }),
            audioOutputSection({ audioOut, toast, phone: !!platform.mobile, here: platform.thisDevice, bitPerfect: !!platform.bitPerfect, ask: platform.mobile ? promptSheet : null }),
            bitPerfectSection({ platform, toast }),
            fxSection({ fx }),
            strideSection({ stride: arguments[0].stride, toast }),
            await scrobbleSettings({ kaona, platform, toast, rerender, announcer }),
            await historySettings({ kaona, platform, toast }),
            await offlineSettings(arguments[0]),
            dataUsageSettings(dataUsage, toast),
            nativeAudioSettings({ platform, toast }),
            spotifySdkProbeSection({ platform, kaona }),
            npScreenSettings({ platform, toast }),
            dataSection,
            shortcutsSettings({ platform, userShortcuts: arguments[0].userShortcuts }),
            startupSection,
            desktopSection);
    }

    // « Signaler un bug » beside the title (bug-report.js); under Kaolu Player the shell shows its own.
    return settingsPage(bugButton({ playerShell, platform }),
        h('div', { class: 'section section--profile' }, h('h2', { class: 'section__title' }, t('kp.profile.title')), h('p', { class: 'muted section__sub' }, t('kp.profile.sub')), account),
        sourcesSummary({ library, platform, go, toast }),
        playbackSection,
        appearanceSection({ themes, toast, phone: !!platform.mobile }),
        await fallbackSettings({ library, db, toast, rerender, kaona }),
        platform.mobile ? null : ytChannelsSection({ toast, go }),
        audioOutputSection({ audioOut, toast, phone: !!platform.mobile, here: platform.thisDevice, bitPerfect: !!platform.bitPerfect, ask: platform.mobile ? promptSheet : null }),
        bitPerfectSection({ platform, toast }),
        fxSection({ fx }),
        strideSection({ stride: arguments[0].stride, toast }),
        await scrobbleSettings({ kaona, platform, toast, rerender, announcer }),
        await historySettings({ kaona, platform, toast }),
        await offlineSettings(arguments[0]),
        dataUsageSettings(dataUsage, toast),
        nativeAudioSettings({ platform, toast }),
        spotifySdkProbeSection({ platform, kaona }),
        npScreenSettings({ platform, toast }),
        // The iPhone's icon: an orb, or the cover's colour (app-icon.js).
        appIconSettings(platform),
        dataSection,
        shortcutsSettings({ platform, userShortcuts: arguments[0].userShortcuts }),
        startupSection,
        desktopSection,
        !desktopOn && updatesBlock ? h('div', { class: 'section' },
            h('h2', { class: 'section__title' }, t('views.settings.updates')),
            updatesBlock) : null,
        legalSection,
        aboutSection);
}

// ----- A song's page and a release's page (Lucas, 18 Nov.) ---------------------------------------------------
// The songs a page was opened from (a search's best result, a web song): the page finds them again by id.
const SEEN_TRACKS = new Map();
export function rememberTrack(track) { if (track && track.id) SEEN_TRACKS.set(String(track.id), track); return track; }
export const trackRoute = (track) => '/track/' + encodeURIComponent(rememberTrack(track).id);

/// #/track/<id>: one song, its cover, where it comes from, and what to do with it (« Lecture » first).
export async function viewTrack(id, { library, player, toast, go }) {
    const track = SEEN_TRACKS.get(String(id)) || (typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null);
    if (!track) return page(t('views.search.song'), null, empty(t('views.track.notFound')));
    const play = () => {
        if (!player) return;
        if (library.armNamed && String(track.id).startsWith('named:')) library.armNamed(track.id);
        player.playTracks([track.id], 0, 'track:' + track.id, track.title);
    };
    const aRoute = track.artist ? artistRoute(track, library) : '';
    const albRoute = track.album && library.canOpenAlbum && library.canOpenAlbum(track) ? '/album/' + encodeURIComponent(track.albumKey) : '';
    const liked = () => !!(library.isLiked && library.isLiked(track.id));
    const likeBtn = h('button', { class: 'hero__icon track-like' + (liked() ? ' is-on' : ''), title: t('views.rows.like'), 'aria-label': t('views.rows.like'), onclick: () => { const on = library.toggleLike(track.id); likeBtn.classList.toggle('is-on', on); likeGesture(likeBtn, on); } }, icon('liked', { size: 18 }));
    const pageEl = h('div', { class: 'page page--album page--track' },
        h('div', { class: 'hero' },
            art(thumb(track.cover || '', 600), { cls: 'hero__art', alt: track.title }),
            h('div', null,
                h('div', { class: 'hero__kind' }, t('views.search.song'), sourcePill(track, library)),
                h('h1', { class: 'hero__title' }, track.title),
                h('div', { class: 'hero__sub' },
                    aRoute ? h('a', { class: 'row__link', href: '#' + aRoute }, track.artist) : track.artist || '',
                    track.album ? ' · ' : '', albRoute ? h('a', { class: 'row__link', href: '#' + albRoute }, track.album) : track.album || '',
                    track.year ? ' · ' + track.year : '', track.durationMs ? ' · ' + fmtTime(track.durationMs / 1000) : ''),
                h('div', { class: 'hero__actions' },
                    h('button', { class: 'btn btn--primary hero__play', disabled: !player || track.unavailable, onclick: play }, icon('play', { size: 15 }), t('views.play')),
                    likeBtn,
                    player ? h('button', { class: 'btn hero__wide', onclick: () => { if (library.armNamed && String(track.id).startsWith('named:')) library.armNamed(track.id); player.addToQueue([track.id]); queueGesture(); toast(t('views.addedToQueue')); } }, t('views.row.queue')) : null,
                    choosePlaylistFn && !strictTrack(track) ? h('button', { class: 'btn hero__wide', onclick: () => choosePlaylistFn([track.id]) }, '+ Playlist') : null,
                    strictTrack(track) ? null : h('button', { class: 'btn hero__wide', onclick: () => go('/similar/' + encodeURIComponent(track.id)) }, t('mobile.sheet.similar')),
                    shareButton(() => shareTrack(track)),
                    h('button', { class: 'hero__icon hero__more', 'aria-label': t('views.moreActions'), title: t('views.moreActions'), onclick: (e) => { const r = e.currentTarget.getBoundingClientRect(); trackSheet(track, { addToPlaylist: choosePlaylistFn, at: pointerFine() ? { x: r.right - 260, y: r.bottom + 4 } : null }); } }, dotsIcon())))));
    tintFromCover(pageEl, track.cover || '');
    return pageEl;
}

// A release of the discography that is not in the library (Deezer's, Apple Music's): its songs read there.
async function releaseOf(ref, fetchImpl) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const [kind, rid] = [ref.slice(0, 2), ref.slice(3)];
    if (kind === 'dz') {
        const r = await doFetch('https://api.deezer.com/album/' + encodeURIComponent(rid), { headers: { Accept: 'application/json' } });
        const a = r.ok ? await r.json() : null;
        if (!a || a.error) return null;
        return {
            title: a.title || '', artist: (a.artist && a.artist.name) || '', cover: a.cover_xl || a.cover_big || a.cover_medium || '',
            year: a.release_date ? Number(String(a.release_date).slice(0, 4)) || 0 : 0, kind: a.record_type || 'album', url: a.link || '',
            tracks: ((a.tracks && a.tracks.data) || []).map((x, i) => ({ title: x.title || x.title_short, artist: (x.artist && x.artist.name) || '', durationMs: (Number(x.duration) || 0) * 1000, trackNo: i + 1 })),
        };
    }
    if (kind === 'ap') {
        const r = await doFetch('https://itunes.apple.com/lookup?entity=song&id=' + encodeURIComponent(rid), { headers: { Accept: 'application/json' } });
        const b = r.ok ? await r.json() : null;
        const rows = (b && b.results) || [];
        const c = rows.find((x) => x.wrapperType === 'collection');
        if (!c) return null;
        return {
            title: String(c.collectionName || '').replace(/\s*-\s*(Single|EP)$/i, ''), artist: c.artistName || '', cover: String(c.artworkUrl100 || '').replace(/\/100x100bb\./, '/600x600bb.'),
            year: c.releaseDate ? Number(String(c.releaseDate).slice(0, 4)) || 0 : 0, kind: /\s-\s*Single$/i.test(c.collectionName || '') ? 'single' : /\s-\s*EP$/i.test(c.collectionName || '') ? 'ep' : 'album', url: c.collectionViewUrl || '',
            tracks: rows.filter((x) => x.wrapperType === 'track').sort((x, y) => (x.discNumber || 1) - (y.discNumber || 1) || (x.trackNumber || 0) - (y.trackNumber || 0)).map((x) => ({ title: x.trackName, artist: x.artistName || '', durationMs: Number(x.trackTimeMillis) || 0, trackNo: x.trackNumber || 0 })),
        };
    }
    return null;
}

/// #/release/dz:<id> or ap:<id>: a release of an artist's discography, as an album's page (Lucas, 18 Nov.: « je
/// devrais atterrir sur la page de la release »), its songs played from wherever they are found.
export async function viewRelease(ref, { library, player, toast, go, platform = null }) {
    let rel = null;
    try { rel = await releaseOf(String(ref || ''), platform && platform.fetchImpl); } catch { rel = null; }
    if (!rel) return page('Album', null, empty(t('views.release.notFound')));
    const tracks = rel.tracks.map((x) => {
        const g = typeof library.namedTrack === 'function' ? library.namedTrack({ title: x.title, artist: x.artist || rel.artist, album: rel.title, cover: rel.cover, durationMs: x.durationMs }) : null;
        return g ? { ...g, album: rel.title, cover: g.cover || rel.cover, durationMs: g.durationMs || x.durationMs, trackNo: x.trackNo } : null;
    }).filter(Boolean);
    const ids = tracks.map((x) => x.id);
    const ctx = { key: 'release:' + ref, title: rel.title };
    const playAll = (opts) => { if (!player || !ids.length) return; ids.forEach((x) => library.armNamed && library.armNamed(x)); player.playTracks(ids, 0, ctx.key, ctx.title, opts); };
    const total = tracks.reduce((s, x) => s + (x.durationMs || 0), 0);
    const kindLabel = rel.kind === 'single' ? 'Single' : rel.kind === 'ep' ? 'EP' : 'Album';
    const aRoute = rel.artist ? artistNameRoute(rel.artist, library) : '';
    const pageEl = h('div', { class: 'page page--album page--release' },
        h('div', { class: 'hero' },
            art(rel.cover, { cls: 'hero__art', alt: rel.title }),
            h('div', null,
                h('div', { class: 'hero__kind' }, kindLabel),
                h('h1', { class: 'hero__title' }, rel.title),
                h('div', { class: 'hero__sub' }, aRoute ? h('a', { class: 'row__link', href: '#' + aRoute }, rel.artist) : rel.artist,
                    rel.year ? ' · ' + rel.year : '', ' · ' + t('common.trackCount', { n: tracks.length }), total ? ' · ' + fmtDuration(total) : ''),
                h('div', { class: 'hero__actions' },
                    h('button', { class: 'btn btn--primary hero__play', disabled: !player || !ids.length, onclick: () => playAll() }, icon('play', { size: 15 }), t('views.play')),
                    h('button', { class: 'btn hero__mix', disabled: !player || !ids.length, onclick: () => playAll({ shuffle: true, random: true }) }, icon('shuffle', { size: 22, cls: 'hero__ico' }), h('span', { class: 'hero__label' }, t('common.shuffle'))),
                    player && ids.length ? h('button', { class: 'btn hero__wide', onclick: () => { ids.forEach((x) => library.armNamed && library.armNamed(x)); player.addToQueue(ids); queueGesture(); toast(t('views.addedToQueue')); } }, t('views.row.queue')) : null,
                    rel.url ? h('button', { class: 'btn hero__wide', onclick: () => openExternal(platform, rel.url) }, t('views.release.openThere', { name: ref.startsWith('dz') ? 'Deezer' : 'Apple Music' })) : null,
                    shareButton(() => shareAlbum(rel, { ref: String(ref || '') }))))),
        tracks.length ? trackRows({ tracks, ctx, library, player, toast, showAlbum: false, numbered: true, onPlay: (x, i, view) => { const vids = view.map((y) => y.id); vids.forEach((y) => library.armNamed && library.armNamed(y)); player.playTracks(vids, vids.indexOf(x.id), ctx.key, ctx.title); } }) : empty(t('views.release.noTracks')));
    tintFromCover(pageEl, rel.cover);
    return pageEl;
}
