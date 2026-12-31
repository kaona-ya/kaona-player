// What a phone gets on top of the shared screens: the action sheet of a track,
// a light haptic tick, and the gestures of a streaming app (swipe a row, swipe
// the mini-player, pull the "now playing" screen down, swipe back from the left
// edge, pull to refresh, drag the queue by its grip). Nothing here is native:
// the same code runs in a phone browser and in the iOS app.

import { closeSetSheet } from '../../player/phone-set.js';
import { downloadSaid } from './sheet-words.js';
import { h, art, thumb, cssUrl } from './dom.js';
import { queueModel, queueSig, canDragClose } from './queue-rows.js';
import { artistRoute } from './sc-artist-view.js';
import { coverColor } from './accent.js';
import { sleepOptions, sleepLabel } from './sleep-timer.js';
import { strideLive } from './stride-view.js';
import { formatBytes } from './data-usage.js';
import { describeTrackInfo, formatTrackInfoText, qualityBadge, qualityRows, qualityTitle, playingOut } from './track-info.js';
import { paintPill } from './quality-badge.js';
import { attachBackdrop } from './np-backdrop.js';
import { readBackdrop, NPBG_EVENT } from './np-backdrop-settings.js';
import { backdropPanel } from './np-backdrop-panel.js';
import { t as tr, onLangChange } from './i18n.js';
import { spotifyMark, spotifyName, soundcloudMark, jellyfinMark } from './attribution.js';
import { explainLines, whySheetItems } from './reco-why.js';
import { attachTilt } from './cover-tilt.js';
import { HYSTERESIS, FLICK, rubberBand, project, sample, velocityOf, motion, animateTo, isAnimating, translate } from './gesture.js';
import { icon, iconPath, iconHtml } from './icons.js';
import { groupItems, isGrouped } from './sheet-groups.js';
import { canShare, openShare } from './share-hook.js';
import { trackCard } from './share-card.js';
import { GLYPH_ICONS } from './sheet-glyphs.js';
import { playingFromRoute } from './np-route.js';
import { queueGesture } from './kit-gestures.js';
import { strictTrack } from './spotify-strict.js';
import { pickingIn, picking, stopPicking } from './row-picking.js';
import { soundPanels, soundTitle } from './sound-popover.js';
import { BRAND, LINK_SCHEMES, withoutBrand } from '../config/brand.js';

export const phone = window.matchMedia('(max-width: 860px)');
const coarse = window.matchMedia('(pointer: coarse)');

let ctx = null; // { library, player(), go, toast, back, refresh }

// A page tinted by its cover (the album page's gradient on a phone).
export function tintFromCover(el, url) {
    coverColor(url).then((rgb) => { if (rgb) el.style.setProperty('--page-tint', rgb.join(', ')); }).catch(() => {});
}

// ----- Haptics ---------------------------------------------------------------

// Android: the system's own tick (View.performHapticFeedback, KaonaAudio.kt
// "haptic"), crisp like the iPhone's and silent when the phone's touch
// feedback is off; navigator.vibrate, a buzz of the motor, only without it.
// iOS 18 WebKit has neither, but toggling a `switch` checkbox through its
// label plays the system's selection tick.
let nativeTick = null;
export function setNativeHaptic(fn) { nativeTick = fn; }
// kind: 'selection' (a choice, a tab: the default), 'light' (a gesture that
// crossed its threshold or was let go: swipe, back, skip), 'medium' (a row
// lifted to be moved), 'success' (done). The iPhone plays each with the
// system's own generator (KaonaAudio.swift KaonaHaptics); elsewhere one tick.
export function haptic(kind = 'selection') {
    if (!coarse.matches) return;
    try {
        if (nativeTick) { nativeTick(kind); return; }
        if (typeof navigator.vibrate === 'function') { navigator.vibrate(8); return; }
        const label = document.createElement('label');
        label.ariaHidden = 'true';
        label.style.display = 'none';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.setAttribute('switch', '');
        label.append(input);
        document.head.append(label);
        label.click();
        label.remove();
    } catch { /* no haptics here */ }
}

// ----- Action sheet ----------------------------------------------------------

let openSheetEl = null;

// A sheet that slides up from the bottom: a header (cover, title, subtitle)
// and a list of actions. A tap outside, a swipe down or an action closes it.
// An item `readonly` is a line to read (« Pourquoi ce titre ? »): no button,
// its `trailing` read out with it.
// Items that carry a `group` (a song's sheet on a phone, Lucas, 13 nov.) are
// drawn in rounded blocks, in sheet-groups.js' order; the other sheets (a
// playlist's menu, a sort, the devices) keep their one list.
export function openActionSheet({ cover = '', title = '', sub = '', items = [], footer = null, className = '', extra = null, at = null }) {
    const prevFocus = document.activeElement;
    closeActionSheet({ restoreFocus: false });
    const scrim = h('div', { class: 'asheet-scrim' });
    // A sign given as a character (« ↳ », « ≡ », « ⧉ »…) is drawn as the line icon of icons.js that says the same
    // (Lucas, 21 nov.: « on dirait des caractères spéciaux un peu quelconques »); an unknown one stays as it is,
    // and so do the lines only to read (« Pourquoi ce titre ? »: a source's mark).
    const icon = (it) => {
        const drawn = it.iconHtml || ((!at || document.documentElement.classList.contains('k-sheet')) && !it.readonly && it.icon && GLYPH_ICONS[it.icon] && iconPath(GLYPH_ICONS[it.icon]) ? sheetIcon(GLYPH_ICONS[it.icon]) : '');
        const el = h('span', { class: 'asheet__icon', 'aria-hidden': 'true' }, drawn ? null : it.icon || '');
        if (drawn) el.innerHTML = drawn;
        return el;
    };
    const label = (it) => (it.sub ? h('span', { class: 'asheet__label' }, h('span', null, it.label), h('small', null, it.sub)) : it.label);
    const line = (it) => (it.readonly
        ? h('div', { class: 'asheet__item is-readonly' }, icon(it), label(it), it.trailing ? h('span', { class: 'asheet__trailing' }, it.trailing) : null)
        : h('button', {
            class: 'asheet__item' + (it.danger ? ' is-danger' : '') + (it.active ? ' is-active' : ''),
            onclick: () => { close(); haptic(); it.onclick(); },
        }, icon(it), label(it), it.trailing ? h('span', { class: 'asheet__trailing', 'aria-hidden': 'true' }, it.trailing) : null));
    // A menu at the pointer (a mouse) is never in blocks.
    const grouped = !at && isGrouped(items);
    const list = h('div', { class: 'asheet__items' },
        grouped
            ? groupItems(items).map((b) => h('div', { class: 'asheet__block', dataset: { group: b.group } }, b.items.map(line)))
            : items.filter(Boolean).map(line));
    const foot = footer ? h('div', { class: 'asheet__foot' }, h('button', { class: 'asheet__footbtn', onclick: () => { close(); footer.onclick(); } }, footer.label)) : null;
    const sheet = h('div', { class: 'asheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' },
        h('div', { class: 'asheet__grip', 'aria-hidden': 'true' }),
        title ? h('div', { class: 'asheet__head' },
            cover !== null ? art(thumb(cover, 168), { cls: 'asheet__art', alt: '' }) : null,
            h('div', { class: 'asheet__txt' }, h('div', { class: 'asheet__title' }, title), sub ? h('div', { class: 'asheet__sub' }, sub) : null)) : null,
        list, extra, foot);
    if (className) sheet.classList.add(className);
    if (grouped) sheet.classList.add('asheet--grouped');
    // A right click with a mouse (`at`, the pointer): a menu where the click was,
    // not a sheet from the bottom (Lucas, 6 nov.: « au lieu de m'ouvrir une tirette »).
    if (at) sheet.classList.add('asheet--menu');
    const wrap = h('div', { class: 'asheet-wrap' + (at ? ' asheet-wrap--menu' : '') }, scrim, sheet);
    const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    function close({ restoreFocus = true } = {}) {
        document.removeEventListener('keydown', onKey, true);
        if (!wrap.isConnected) return;
        wrap.classList.remove('is-on');
        setTimeout(() => wrap.remove(), 220);
        if (openSheetEl === wrap) openSheetEl = null;
        if (restoreFocus && prevFocus && typeof prevFocus.focus === 'function') {
            try { prevFocus.focus(); } catch { /* gone */ }
        }
    }
    wrap._close = close;
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('click', () => close());
    // A finger on a slider or the equalizer's curve moves that, not the sheet.
    dragToDismiss(sheet, () => close(), (s) => sheet.scrollTop <= 0 && !(s.target.closest && s.target.closest('input[type="range"], canvas')));
    sheetUnderFinger = fingerDown;
    document.body.append(wrap);
    if (at) placeMenu(sheet, at);
    openSheetEl = wrap;
    // Another page (a tab, the back arrow, a link): the sheet of the page
    // left goes with it. One opened right after a go() is the new page's.
    wrap.dataset.page = location.hash;
    if (!watchingPages) {
        watchingPages = true;
        window.addEventListener('hashchange', () => { if (openSheetEl && openSheetEl.dataset.page !== location.hash) closeActionSheet({ restoreFocus: false }); });
    }
    requestAnimationFrame(() => {
        wrap.classList.add('is-on');
        // Lines to read first: the sheet itself (its name, then them), not its foot.
        const first = sheet.querySelector('button.asheet__item') || (list.querySelector('.is-readonly') ? sheet : sheet.querySelector('.asheet__footbtn')) || sheet;
        // The sheet is still sliding up: focusing must not scroll the page.
        if (first && typeof first.focus === 'function') { try { first.focus({ preventScroll: true }); } catch { /* ignore */ } }
    });
    haptic();
    return close;
}

// The menu at the pointer, kept inside the window (it opens up or left near an edge).
function placeMenu(el, { x = 0, y = 0 } = {}) {
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const r = el.getBoundingClientRect();
    const w = r.width || 280;
    const hgt = Math.min(r.height || 400, vh - 16);
    const left = x + w + 8 > vw ? Math.max(8, x - w) : x;
    const top = y + hgt + 8 > vh ? Math.max(8, vh - hgt - 8) : y;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
}

let watchingPages = false;
export function closeActionSheet(opts) {
    if (openSheetEl) {
        if (typeof openSheetEl._close === 'function') { openSheetEl._close(opts); return; }
        const el = openSheetEl; openSheetEl = null; el.classList.remove('is-on'); setTimeout(() => el.remove(), 220);
    }
}

// The actions of one track. `addToPlaylist` comes from the views (the
// playlist chooser lives there).
export function trackSheet(t, { addToPlaylist = null, removeFromQueue = null, removeFromPlaylist = null, saveQueue = null, select = null, at = null } = {}) {
    if (!ctx || !t) return;
    const { library, go, toast } = ctx;
    const player = ctx.player();
    const liked = library.isLiked(t.id);
    // Strict Spotify: its song is no seed for a radio nor Discover, and nothing stands for it.
    const strict = strictTrack(t);
    const a = sheetAction(!at);
    openActionSheet({
        cover: t.cover || '',
        title: t.title,
        sub: [t.artist, t.album].filter(Boolean).join(' · '),
        at,
        // The order written here is the menu's (a mouse); on a phone each
        // one goes to its block (sheet-groups.js), in this order inside it.
        items: [
            player && a('play', 'playNext', '↳', { label: tr('mobile.sheet.playNext'), onclick: () => { player.playNext([t.id]); toast(tr('mobile.sheet.playNextToast', { title: t.title })); } }),
            player && a('play', 'queueAdd', '≡', { label: tr('mobile.sheet.addToQueue'), onclick: () => { player.addToQueue([t.id]); queueGesture(); toast(tr('mobile.sheet.addedToQueue')); } }),
            !strict && ctx.radio && player && a('play', 'radio', '📻', { label: tr('mobile.sheet.radio'), onclick: () => (ctx.radio.open ? ctx.radio.open(t) : ctx.radio.track(t)) }),
            !strict && a('play', 'sparkle', '✨', { label: tr('mobile.sheet.similar'), onclick: () => go('/similar/' + encodeURIComponent(t.id)) }),
            ...voteItems(t, a),
            removeFromQueue && a('more', 'minus', '−', { label: tr('mobile.sheet.removeFromQueue'), onclick: removeFromQueue }, { danger: true }),
            addToPlaylist && !strictTrack(t) && a('library', 'playlistAdd', '♫', { label: tr('mobile.sheet.addToPlaylist'), onclick: () => addToPlaylist([t.id]) }),
            saveQueue && a('library', 'playlistAdd', '♫', { label: tr('views.queue.saveTitle'), onclick: saveQueue }),
            removeFromPlaylist && a('more', 'trash', '−', { label: tr('mobile.sheet.removeFromPlaylist'), danger: true, onclick: removeFromPlaylist }),
            likeItem(a, liked, () => toggleLike(t.id)),
            !strict && ctx.replace && !t.unavailable && a('more', 'replace', '⇄', { label: tr('mobile.sheet.replace'), onclick: () => ctx.replace(t.id) }),
            whyItem(t, a),
            ...offlineItems(t, a),
            library.canOpenAlbum && library.canOpenAlbum(t) && a('go', 'albums', '◼', { label: tr('mobile.sheet.goToAlbum'), onclick: () => go('/album/' + encodeURIComponent(t.albumKey)) }),
            artistRoute(t, library) && a('go', 'artists', '◉', { label: tr('mobile.sheet.goToArtist'), onclick: () => go(artistRoute(t, library)) }, { lead: true }),
            shareItem(t, a),
            // Several songs of its list picked with the finger (row-picking.js).
            select && a('more', 'select', '', { iconHtml: sheetIcon('select'), label: tr('rowPick.select'), onclick: select }),
            a('more', 'info', 'ℹ', { label: tr('mobile.info.title'), onclick: () => setTimeout(() => openTrackInfoSheet(t), 0) }),
        ],
    });
}

// The menu of several songs selected (Lucas, 30 Nov.: a right click on rows picked with Ctrl or Shift spoke only of the
// one under the pointer): what makes sense for all of them at once. `removeFromPlaylist()` takes them all out; `after()`:
// once one of its lines was chosen.
export function tracksSheet(list, { addToPlaylist = null, removeFromPlaylist = null, after = null, at = null } = {}) {
    const tracks = (list || []).filter((x) => x && x.id);
    if (!ctx || !tracks.length) return;
    if (tracks.length === 1) { trackSheet(tracks[0], { addToPlaylist, removeFromPlaylist, at }); return; }
    const { library, toast } = ctx;
    const player = ctx.player();
    const playable = tracks.filter((x) => !x.unavailable);
    const ids = playable.map((x) => x.id);
    const n = tracks.length;
    const allLiked = playable.length > 0 && playable.every((x) => library.isLiked(x.id));
    const artists = [...new Set(tracks.map((x) => x.artist).filter(Boolean))];
    const downloadable = library.canDownload ? playable.filter((x) => x.source === 'sub' && !x.service && !library.isOffline(x.id) && library.mayDownload(x.id)) : [];
    const setLikes = (want) => {
        for (const x of playable) {
            if (library.isLiked(x.id) === want) continue;
            const liked = library.toggleLike(x.id);
            document.querySelectorAll(`.row[data-track-id="${CSS.escape(x.id)}"] .row__like`).forEach((b) => b.classList.toggle('is-on', liked));
        }
        if (player && typeof player.paintBar === 'function') player.paintBar();
        toast(want ? tr('mobile.like.added') : tr('mobile.like.removed'));
    };
    const a = sheetAction(!at);
    const title = tr('mobile.multi.title', { n });
    openActionSheet({
        cover: (tracks.find((x) => x.cover) || {}).cover || '',
        title,
        sub: artists.slice(0, 3).join(', ') + (artists.length > 3 ? '…' : ''),
        at,
        items: [
            player && ids.length && a('play', 'play', '▶', { label: tr('mobile.multi.play'), onclick: () => player.playTracks(ids, 0, 'selection', title) }),
            player && ids.length && a('play', 'playNext', '↳', { label: tr('mobile.sheet.playNext'), onclick: () => { player.playNext(ids); toast(tr('mobile.multi.playNextToast', { n: ids.length })); } }),
            player && ids.length && a('play', 'queueAdd', '≡', { label: tr('mobile.sheet.addToQueue'), onclick: () => { player.addToQueue(ids); queueGesture(); toast(tr('mobile.sheet.addedToQueue')); } }),
            addToPlaylist && playable.some((x) => !strictTrack(x)) && a('library', 'playlistAdd', '♫', { label: tr('mobile.sheet.addToPlaylist'), onclick: () => addToPlaylist(ids) }),
            removeFromPlaylist && a('more', 'trash', '−', { label: tr('mobile.sheet.removeFromPlaylist'), danger: true, onclick: removeFromPlaylist }),
            playable.length && (allLiked
                ? a('library', 'liked', '♥', { label: tr('mobile.multi.unlikeAll'), onclick: () => setLikes(false) })
                : a('library', 'liked', '♥', { label: tr('mobile.multi.likeAll'), onclick: () => setLikes(true) })),
            downloadable.length && a('library', 'offline', '⤓', {
                label: tr('mobile.offline.download'), onclick: async () => {
                    toast(tr('mobile.offline.downloading'));
                    try { const r = await library.downloadTracks(downloadable.map((x) => x.id)); toast(downloadSaid(r, { ready: tr('mobile.offline.ready'), failed: tr('mobile.offline.failed') })); } catch (e) { toast(tr('mobile.offline.error', { msg: e.message || e })); }
                },
            }),
        ].filter(Boolean).map((it) => (after ? { ...it, onclick: () => { it.onclick(); after(); } } : it)),
    });
}

// « Plus » and « moins de titres comme ça »: the bar's and the full screen's thumbs (feedback.js), one state for all.
// The same choice again takes it back. A thumb down also takes the song out of the mix playing, for 90 days (known.js).
async function voteOn(t, value) {
    const now = await ctx.feedback.set(t.id, value, t);
    if (np) syncNowPlaying();
    ctx.toast(now === 'up' ? tr('mobile.np.moreLikeToast') : now === 'down' ? tr('mobile.np.lessLikeToast') : tr('mobile.np.feedbackCleared'), 2200);
    if (now === 'down' && ctx.radio && ctx.radio.nope) await ctx.radio.nope(t, 'song', { quiet: true });
}
function voteItems(t, a) {
    if (!ctx.feedback || strictTrack(t) || !ctx.feedback.can(t.id)) return [];
    const fb = ctx.feedback.of(t.id);
    const thumbIcon = (name) => iconHtml(name);
    return [
        a('more', 'more', '', { iconHtml: thumbIcon('more'), label: tr('mobile.sheet.moreLike'), active: fb === 'up', onclick: () => voteOn(t, 'up') }),
        a('more', 'less', '', { iconHtml: thumbIcon('less'), label: tr('mobile.sheet.lessLike'), active: fb === 'down', onclick: () => voteOn(t, 'down') }),
    ];
}

// One action of a song's sheet. On a phone (Lucas, 13 nov.): its block
// (sheet-groups.js) and a line icon of icons.js, plus what only the blocks
// show (`phoneOnly`: the red of a row that takes something away, what leads
// its block). A wide
// screen and the menu at the pointer keep the glyph and the one list.
const sheetIcon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${iconPath(name)}</svg>`;
const sheetAction = (sheet = true) => {
    const blocks = sheet && phone.matches;
    return (group, name, glyph, item, phoneOnly = null) => (blocks ? { group, iconHtml: sheetIcon(name), ...item, ...phoneOnly } : { icon: glyph, ...item });
};

// The heart, first of the library's block: lit when the song is a favourite.
const likeItem = (a, liked, onclick) => a('library', 'liked', liked ? '♡' : '♥\uFE0E', { label: liked ? tr('mobile.sheet.unlike') : tr('mobile.sheet.like'), onclick }, { active: liked, lead: true });

// « Pourquoi ce titre ? » (reco-why.js): for a song the « Suite automatique » suggested.
function whyItem(t, a = sheetAction(false)) {
    if (!ctx || !t || !ctx.book || !ctx.book.by(t.id)) return null;
    return a('more', 'sparkle', '✦', { label: tr('reco.why.title'), onclick: () => setTimeout(() => openWhySheet(t), 0) });
}

// « Partager » (share-menu.js, Lucas 21 nov.): its menu as a sheet, once this one has gone down.
function shareItem(t, a = sheetAction(false)) {
    // A phone's sheets only: a computer's menu at the pointer has the pages' « Partager » button instead.
    if (!t || t.unavailable || !canShare() || !phone.matches) return null;
    return a('more', 'share', '⇪', { label: tr('kshare.button'), onclick: () => setTimeout(() => openShare(() => trackCard(t)), 260) });
}

/// How a suggested song came, as a sheet: the seed, each source (its link,
/// rank, points, weight), the 👍 / 👎, the score, his copy or a discovery;
/// « Voir les scores des sources » at its foot (Statistiques).
export function openWhySheet(t) {
    if (!ctx || !t) return;
    const lines = explainLines(ctx.why ? ctx.why(t.id) : null, ctx.book ? ctx.book.by(t.id) : null, t);
    if (!lines.length) return;
    openActionSheet({
        cover: t.cover || '', title: tr('reco.why.title'), sub: [t.title, t.artist].filter(Boolean).join(' · '),
        className: 'asheet--why',
        items: whySheetItems(lines),
        footer: ctx.recoScores ? { label: tr('reco.why.stats'), onclick: () => ctx.recoScores() } : null,
    });
}

// What app.js adds at the foot of the sheet: the song's credits (credits-view.js, Lucas, 13 Nov.).
let infoExtra = null;
export function setTrackInfoExtra(fn) { infoExtra = typeof fn === 'function' ? fn : null; }

export function openTrackInfoSheet(t) {
    if (!ctx || !t) return;
    const { library, toast } = ctx;
    // The engine's word on the song playing now: the iPhone's (KaonaAudio.swift),
    // the computer's (Windows' engine, else the Web Audio graph): « Sortie ».
    const p = ctx.player();
    const st = p ? p.state() : null;
    const playing = !!st && (st.track === t.id || !!(st.trackData && st.trackData.via && st.trackData.via.id === t.id));
    const info = describeTrackInfo(t, library, playing ? playingOut(p, ctx.audioOut ? ctx.audioOut() : null, t.id) : null);
    if (!info) return;
    const copyText = async (val, msg = tr('mobile.info.copied')) => {
        try { await navigator.clipboard.writeText(val); toast(msg); }
        catch { toast(tr('lyricsPanel.copyFailed')); }
    };
    openActionSheet({
        cover: t.cover || '',
        title: info.title,
        sub: tr('mobile.info.title') + ' · ' + info.sourceLabel,
        className: 'asheet--info',
        extra: infoExtra ? infoExtra(t) : null,
        items: [
            { icon: '⧉', label: tr('mobile.info.copyAll'), onclick: () => copyText(formatTrackInfoText(info), tr('mobile.info.allCopied')) },
            ...info.rows.filter((r) => !INFO_HIDDEN.has(r.key)).map((r) => ({
                icon: '·',
                label: r.label,
                sub: r.value,
                onclick: () => copyText(r.value, tr('mobile.info.rowCopied', { label: r.label })),
            })),
        ],
    });
}

// The full sheet shows what is worth reading (Lucas, 3 Nov.): the title and
// the artist are in its head, the ids and the path are for « Copier toute la fiche ».
const INFO_HIDDEN = new Set(['title', 'artist', 'id', 'ref', 'path']);

// Download a track of a server for offline listening, or take it off the
// device (the app only, never the browser).
function offlineItems(t, a = sheetAction(false)) {
    const { library, toast } = ctx;
    if (!library.canDownload) return [];
    if (library.isOffline(t.id)) {
        const remove = a('library', 'trash', '⊘', { label: tr('mobile.offline.remove'), onclick: async () => { await library.removeOffline([t.id]); toast(tr('mobile.offline.removed')); } }, { danger: true });
        // In the blocks its state is a line of its own (« Téléchargé »), then
        // what takes it off the device, in red at the block's end.
        return remove.group ? [{ group: 'library', iconHtml: sheetIcon('downloaded'), label: tr('common.downloaded'), readonly: true }, remove] : [remove];
    }
    // Streaming services (SoundCloud, Spotify) are never copied.
    if (t.source !== 'sub' || t.service || t.unavailable || !library.mayDownload(t.id)) return [];
    return [a('library', 'offline', '⤓', {
        label: tr('mobile.offline.download'), onclick: async () => {
            toast(tr('mobile.offline.downloading'));
            try { const r = await library.downloadTracks([t.id]); toast(downloadSaid(r, { ready: tr('mobile.offline.ready'), failed: tr('mobile.offline.failed') })); } catch (e) { toast(tr('mobile.offline.error', { msg: e.message || e })); }
        },
    })];
}

function toggleLike(id) {
    const liked = ctx.library.toggleLike(id);
    document.querySelectorAll(`.row[data-track-id="${CSS.escape(id)}"] .row__like`).forEach((b) => b.classList.toggle('is-on', liked));
    const player = ctx.player();
    if (player && typeof player.paintBar === 'function') player.paintBar();
    ctx.toast(liked ? tr('mobile.like.added') : tr('mobile.like.removed'));
    return liked;
}

// The queue's own remove button on a row (views.js), found by its data
// attribute: its title follows the language.
const queueRemoveButton = (row) => row.querySelector('[data-unqueue]');

const trackOf = (id) => (ctx && (ctx.library.getTrackSync(id) || (ctx.player() && ctx.player().getTrack(id)))) || null;

// ----- Gesture helpers ---------------------------------------------------------

// Follows one finger on `el`: start(e) may refuse the gesture, move gets the
// offsets, end gets them too. Only single-finger touches count.
function track(el, { start, move, end, passive = true }) {
    let s = null;
    el.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) { s = null; return; }
        const p = e.touches[0];
        s = { x: p.clientX, y: p.clientY, t: Date.now(), target: e.target, dx: 0, dy: 0, data: null };
        if (start && start(s, e) === false) s = null;
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
        if (!s) return;
        const p = e.touches[0];
        s.dx = p.clientX - s.x;
        s.dy = p.clientY - s.y;
        if (move && move(s, e) === false) s = null;
    }, { passive });
    const finish = (cancelled) => {
        if (!s) return;
        const g = s;
        s = null;
        if (end) end(g, cancelled);
    };
    el.addEventListener('touchend', () => finish(false), { passive: true });
    el.addEventListener('touchcancel', () => finish(true), { passive: true });
}

// A panel that follows the finger downwards and closes past a threshold
// (gesture.js, Lucas, 8 nov.: « premium »): pulled up past its place it
// resists (rubber band); let go, it closes when the release projected 0.2 s
// ahead passes 110 px or on a flick, going on down at the finger's speed,
// else it comes back the same way. Its CSS transition (sheets, the phone's
// « en cours », mobile.css) stays off while the engine moves it, and comes
// back once close() has put the panel where the CSS has it: no jump.
const PULL_UP = 40;
function dragToDismiss(el, close, canStart = () => true) {
    const handBack = () => {
        el.style.transform = '';
        requestAnimationFrame(() => { el.style.transition = ''; });
    };
    track(el, {
        passive: false,
        // Still on its way (closing, or coming back): that one ends first.
        start: (s) => (isAnimating(el) ? false : canStart(s)),
        move: (s, e) => {
            if (!s.data) {
                if (Math.abs(s.dx) > Math.abs(s.dy) || s.dy < HYSTERESIS) return s.dy < -HYSTERESIS ? false : undefined;
                s.data = { pts: [], d: 0 };
                el.style.transition = 'none';
            }
            e.preventDefault();
            const d = s.dy - HYSTERESIS;
            s.data.d = d < 0 ? rubberBand(d, PULL_UP) : d;
            sample(s.data.pts, s.dy, performance.now());
            el.style.transform = translate('y', s.data.d);
        },
        end: (s, cancelled) => {
            const g = s.data;
            if (!g) return;
            const v = velocityOf(g.pts, performance.now());
            const shut = !cancelled && v > -0.2 && (project(g.d, v) > 110 || (v > FLICK && g.d > 24));
            if (!shut) { animateTo(el, { from: g.d, to: 0, velocity: v, onDone: handBack }); return; }
            // Off the screen: its own height (translateY(100%) in the CSS).
            const h = Math.max(el.offsetHeight || window.innerHeight, g.d);
            animateTo(el, { from: g.d, to: h, velocity: v, onDone: () => { close(); handBack(); } });
        },
    });
}

// Taps that follow a gesture are swallowed once (iOS sometimes still sends
// the click after a short swipe or a long press).
let swallowUntil = 0;
document.addEventListener('click', (e) => {
    // The haptic tick is a click on a label in <head>: never swallow it.
    if (e.target && e.target.closest && e.target.closest('head')) return;
    if (Date.now() < swallowUntil) { e.stopPropagation(); e.preventDefault(); swallowUntil = 0; }
}, true);
const swallowNextClick = () => { swallowUntil = Date.now() + 450; };
// A sheet opened by a finger still held (any long press): lifting it must not tap the sheet, nor what is around it and
// closes it. A finger laid again is the user's.
let fingerDown = false;
let sheetUnderFinger = false;
document.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { fingerDown = true; sheetUnderFinger = false; swallowUntil = 0; } }, true);
for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { if (fingerDown && sheetUnderFinger) swallowNextClick(); fingerDown = false; sheetUnderFinger = false; }, true);

// ----- Track rows: swipe and long press ----------------------------------------

// Right: add to the queue. Left: like, or remove from the queue for a row of
// the queue's own list. A long press opens the action sheet.
function setupRows(main) {
    let pressTimer = 0;
    track(main, {
        start: (s) => {
            if (!phone.matches) return false;
            const row = s.target.closest && s.target.closest('.row[data-track-id]');
            if (pickingIn(row)) return false; // a tap ticks it, nothing else
            // The row's own buttons and the queue's grip keep their touches.
            if (!row || row.classList.contains('row--off') || s.target.closest('.row__grip, .row[draggable="true"] .row__n, button, input, a')) return false;
            s.data = { row, mode: null };
            clearTimeout(pressTimer);
            pressTimer = setTimeout(() => {
                if (!s.data || s.data.mode) return;
                s.data.mode = 'press';
                swallowNextClick();
                const t = trackOf(row.dataset.trackId);
                const removeBtn = queueRemoveButton(row);
                const list = row.parentElement;
                trackSheet(t, { addToPlaylist: ctx.addToPlaylist, removeFromQueue: removeBtn ? () => removeBtn.click() : null, select: list && list.kaonaSelect && row.dataset.index ? () => list.kaonaSelect(row) : null });
            }, 480);
        },
        move: (s) => {
            const d = s.data;
            if (!d) return;
            if (!d.mode) {
                if (Math.abs(s.dx) < 10 && Math.abs(s.dy) < 10) return;
                clearTimeout(pressTimer);
                if (Math.abs(s.dx) <= Math.abs(s.dy) * 1.2) { d.mode = 'scroll'; return; }
                d.mode = 'swipe';
                d.row.classList.add('is-swiping');
            }
            if (d.mode !== 'swipe') return;
            const x = Math.sign(s.dx) * Math.min(140, Math.abs(s.dx) * 0.85);
            d.row.style.transform = `translateX(${x}px)`;
            const armed = Math.abs(x) > 72;
            d.row.classList.toggle('is-swipe-right', s.dx > 0);
            d.row.classList.toggle('is-swipe-left', s.dx < 0);
            if (armed !== !!d.armed) { d.armed = armed; d.row.classList.toggle('is-armed', armed); if (armed) haptic('light'); }
        },
        end: (s) => {
            clearTimeout(pressTimer);
            const d = s.data;
            // Lifting the finger after a long press must not tap the sheet.
            if (d && d.mode === 'press') { swallowNextClick(); return; }
            if (!d || d.mode !== 'swipe') return;
            swallowNextClick();
            const row = d.row;
            row.style.transform = '';
            row.classList.remove('is-swiping', 'is-swipe-right', 'is-swipe-left', 'is-armed');
            if (!d.armed) return;
            const id = row.dataset.trackId;
            const t = trackOf(id);
            const player = ctx.player();
            if (s.dx > 0) {
                if (player) { player.addToQueue([id]); queueGesture(); ctx.toast(t ? tr('mobile.rows.addedToQueue', { title: t.title }) : tr('mobile.sheet.addedToQueue')); }
            } else {
                const removeBtn = queueRemoveButton(row);
                if (removeBtn) { removeBtn.click(); ctx.toast(tr('mobile.rows.removedFromQueue', { title: t ? t.title : '' })); } else toggleLike(id);
            }
        },
    });
}

// ----- Queue: drag by the grip ---------------------------------------------------

// Lists made sortable by the views carry their reorder callback; on a phone
// the grip is held and dragged instead of the desktop's drag and drop.
function setupTouchSort(main) {
    track(main, {
        passive: false,
        start: (s) => {
            // The grip, or on a phone the row's number (the grip is hidden there for room).
            const grip = s.target.closest && s.target.closest('.row__grip, .row[draggable="true"] .row__n');
            const list = grip && grip.closest('.list');
            if (!grip || !list || typeof list.kaonaReorder !== 'function' || pickingIn(list)) return false;
            const row = grip.closest('.row');
            const rows = [...list.querySelectorAll('.row[data-index]')];
            s.data = { list, row, rows, from: rows.indexOf(row), to: rows.indexOf(row), h: row.getBoundingClientRect().height };
            row.classList.add('is-dragging');
            haptic('medium');
        },
        move: (s, e) => {
            const d = s.data;
            e.preventDefault();
            d.row.style.transform = `translateY(${s.dy}px)`;
            const to = Math.max(0, Math.min(d.rows.length - 1, d.from + Math.round(s.dy / d.h)));
            if (to !== d.to) {
                d.to = to;
                haptic();
                d.rows.forEach((r, i) => {
                    if (r === d.row) return;
                    const shift = d.from < to ? (i > d.from && i <= to ? -d.h : 0) : (i < d.from && i >= to ? d.h : 0);
                    r.style.transform = shift ? `translateY(${shift}px)` : '';
                });
            }
        },
        end: (s) => {
            const d = s.data;
            d.rows.forEach((r) => { r.style.transform = ''; });
            d.row.classList.remove('is-dragging');
            swallowNextClick();
            if (d.to !== d.from) d.list.kaonaReorder(d.from, d.to);
        },
    });
}

// ----- Mini-player: swipe to skip, up to open ------------------------------------

function setupBar(bar) {
    track(bar, {
        start: (s) => {
            if (!window.matchMedia('(max-width: 1000px)').matches) return false;
            if (s.target.closest('.mu-play, .mu-np__like, input')) return false;
            s.data = { np: bar.querySelector('.mu-np'), mode: null };
        },
        move: (s) => {
            const d = s.data;
            if (!d.mode) {
                if (Math.abs(s.dx) < 10 && Math.abs(s.dy) < 10) return;
                d.mode = Math.abs(s.dx) > Math.abs(s.dy) ? 'x' : 'y';
            }
            if (d.mode === 'x' && d.np) { d.np.style.transition = 'none'; d.np.style.transform = `translateX(${s.dx * 0.6}px)`; d.np.style.opacity = String(Math.max(0.3, 1 - Math.abs(s.dx) / 260)); }
        },
        end: (s) => {
            const d = s.data;
            if (d.np) { d.np.style.transition = ''; d.np.style.transform = ''; d.np.style.opacity = ''; }
            const player = ctx && ctx.player();
            if (!player || !d.mode) return;
            swallowNextClick();
            if (d.mode === 'x' && Math.abs(s.dx) > 60) { haptic('light'); if (s.dx < 0) player.next(); else player.prev(); } else if (d.mode === 'y' && s.dy < -36 && player.currentInfo().id) { haptic(); player.openFullscreen(); }
        },
    });
}

// ----- "Now playing": pull down to close, AirPlay ---------------------------------

function setupFullscreen() {
    const hook = (root) => {
        if (root.dataset.kaonaMobile) return;
        root.dataset.kaonaMobile = '1';
        dragToDismiss(root, () => { const p = ctx && ctx.player(); if (p) p.closeFullscreen(); },
            // Only from the top of the screen (it scrolls down to the lyrics);
            // open lyrics (lyrics-panel.js) take the vertical swipes for themselves.
            // On the queue's tab: from the header, or the list at its top (queue-rows.js).
            (s) => {
                if (!phone.matches) return false;
                const on = (sel) => !!s.target.closest(sel);
                const queue = root.classList.contains('is-queue');
                const panel = root.querySelector('.np-qpanel');
                return canDragClose({
                    tab: queue ? 'queue' : 'now', pageTop: root.scrollTop <= 0, listTop: !panel || panel.scrollTop <= 0,
                    lyrics: root.classList.contains('has-lyrics'), onTabs: on('.np-tabs'), onHeader: on('.npfs__top'),
                    onControl: on('input, button, .npfs__set, .lyr, .np-upnext, .row__grip, .qtools, [data-scroll]'),
                });
            });
        addAirPlay(root);
        backdrop(root);
        if (phone.matches) { phoneNowPlaying(root); coverFlight(root); pausedCover(root); }
        // A computer only: a phone on its side (wider than `phone`) keeps the player's own screen.
        else if (!window.matchMedia('(pointer: coarse)').matches) deskNowPlaying(root);
    };
    const found = document.querySelector('.mp-npfs:not(.k-npfs-remote)');
    if (found) hook(found);
    new MutationObserver(() => { const el = document.querySelector('.mp-npfs:not(.k-npfs-remote)'); if (el) hook(el); })
        .observe(document.body, { childList: true });
}

// The cover flies from the mini-player to its place as the screen rises (Lucas, 17 nov.). Measured as the screen starts rising: the cover moves with it, so it is given, in the
// screen, the offset that puts it on the mini-player's cover, and goes back to none with the screen's
// own curve and time (mobile.css .mp-npfs.np-phone): on the glass, a straight line from one to the other.
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
function coverFlight(root) {
    let was = root.classList.contains('is-on');
    new MutationObserver(() => {
        const on = root.classList.contains('is-on');
        if (on === was) return;
        was = on;
        if (!on || !phone.matches || reducedMotion()) return;
        const art = root.querySelector('.npfs__art');
        const mini = document.querySelector('#player-bar .mu-np__art');
        if (!art || !mini || typeof art.animate !== 'function') return;
        const a = art.getBoundingClientRect();
        const m = mini.getBoundingClientRect();
        if (!(a.width > 0) || !(m.width > 0)) return;
        const k = m.width / a.width;
        art.animate([
            { transformOrigin: '0 0', transform: `translate(${m.left - a.left}px, ${m.top - a.top}px) scale(${k})`, borderRadius: `${Math.round(6 / k)}px` },
            { transformOrigin: '0 0', transform: 'none' },
        ], { duration: 440, easing: 'cubic-bezier(.32, .72, 0, 1)' });
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
}

// Paused, the cover steps back a little; playing again, it comes forward with a small spring (mobile.css
// .np-paused).
function pausedCover(root) {
    const p = ctx && ctx.player();
    if (!p || typeof p.on !== 'function' || typeof p.state !== 'function') return;
    const paint = () => {
        const st = p.state();
        root.classList.toggle('np-paused', !!(st && st.track && !st.playing));
    };
    p.on(paint);
    paint();
}

// ----- "Now playing" on a phone ------------------------------------------------

// The player's screen, laid out like a streaming app's: a header with a down
// chevron, where the music plays from and "…"; the cover; title and artist
// beside a heart; the progress; five controls evenly spaced; AirPlay and the
// queue under them. Scrolling down shows the lyrics card (lyrics-panel.js),
// then what plays next. The player's own elements are moved, never rebuilt,
// so it keeps updating them.
// Two tabs on the chevron's line (Lucas, 13 nov., as his reference): « Lecture
// en cours » is this player, « File d'attente (N) » the queue in the same
// sheet (the /queue page's own rows and tools, views.js viewQueue embedded).
const ICON = {
    chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8.2 3.4 4.8 6.9 4.8c2.1 0 3.6 1.2 5.1 3 1.5-1.8 3-3 5.1-3 3.5 0 5.4 3.4 4.2 6.5-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>',
    queue: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h12M4 12h12M4 18h8M18 15v6M15 18h6"/></svg>',
    // A screen and a speaker: where the sound comes out (Kaona Connect).
    devices: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4.5" width="12.5" height="9.5" rx="1.5"/><path d="M6 18.5h5.5M8.75 14v4.5"/><rect x="17" y="6.5" width="5" height="13" rx="1.3"/><circle cx="19.5" cy="15.6" r="1.4"/><circle cx="19.5" cy="9.6" r="0.5"/></svg>',
    // « More like this », « less like this » (feedback.js) and the sleep timer.
    up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11v9H4v-9h3zM7 11l4-7c1.4 0 2.3 1 2 2.4L12.4 10H19c1.2 0 2 1.1 1.7 2.2l-1.8 6.3c-.2.9-1 1.5-1.9 1.5H7"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 13V4h3v9h-3zM17 13l-4 7c-1.4 0-2.3-1-2-2.4l.6-3.6H5c-1.2 0-2-1.1-1.7-2.2l1.8-6.3C5.3 4.6 6.1 4 7 4h10"/></svg>',
    moon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
    // Data (Lucas, 4 Nov.): four rising bars and the flow's two arrows.
    data: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="none"><rect x="2.5" y="15" width="3" height="5.5" rx="1"/><rect x="7.3" y="11.5" width="3" height="9" rx="1"/><rect x="12.1" y="8" width="3" height="12.5" rx="1"/><path d="M18.4 3.5v8.2M16.3 5.6l2.1-2.1 2.1 2.1M21.6 20.5v-8.2M19.5 18.4l2.1 2.1 2.1-2.1" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" transform="translate(-1.2 0)"/></svg>',
};
let np = null; // { root, ctxK, ctxT, like, upnext }

// « More like this » or « less like this » for the song on screen (feedback.js).
function feedbackButton(value, cls) {
    const label = value === 'up' ? tr('mobile.np.moreLike') : tr('mobile.np.lessLike');
    const b = h('button', { type: 'button', class: `${cls} ${cls}--${value}`, 'aria-label': label, title: label, onclick: async (e) => {
        e.stopPropagation();
        const t = currentTrack();
        if (!t || !ctx.feedback) return;
        haptic();
        const now = await ctx.feedback.set(t.id, value);
        ctx.toast(now === 'up' ? tr('mobile.np.moreLikeToast') : now === 'down' ? tr('mobile.np.lessLikeToast') : tr('mobile.np.feedbackCleared'), 2200);
        syncNowPlaying();
    } });
    b.innerHTML = ICON[value];
    return b;
}

// ----- "Now playing" on a computer ---------------------------------------------

// The player's own screen keeps its layout; the phone's extras join it: where
// the music plays from (a suggested song says why), title and artist that
// lead to their pages, the source it is read from, and a row under the
// controls: heart, more or less like this, the sleep timer, the queue, « … ».
function deskNowPlaying(root) {
    const meta = root.querySelector('.npfs__meta');
    const ctl = meta && meta.querySelector('.npfs__ctl');
    if (!ctl) return;
    root.classList.add('np-desk');
    const ctxK = h('span', { class: 'npd-ctx__k' });
    const ctxT = h('span', { class: 'npd-ctx__t' });
    const ctxBox = h('div', {
        class: 'npd-ctx',
        onclick: (e) => { if (!ctxBox.classList.contains('is-why')) return; e.stopPropagation(); const t = currentTrack(); if (t) openWhySheet(t); },
        onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && ctxBox.classList.contains('is-why')) { e.preventDefault(); ctxBox.click(); } },
    }, ctxK, ctxT);
    const kicker = meta.querySelector('.npfs__kicker');
    if (kicker) { kicker.hidden = true; kicker.after(ctxBox); } else meta.prepend(ctxBox);
    const title = meta.querySelector('.npfs__title');
    const artist = meta.querySelector('.npfs__artist');
    if (title) { title.classList.add('npd-link'); title.addEventListener('click', () => { const t = currentTrack(); if (t && t.albumKey && ctx.library.albumById(t.albumKey)) leaveTo('/album/' + encodeURIComponent(t.albumKey)); }); }
    if (artist) { artist.classList.add('npd-link'); artist.addEventListener('click', () => { const r = artistRoute(currentTrack(), ctx.library); if (r) leaveTo(r); }); }
    const via = h('button', { type: 'button', class: 'npd-via', hidden: true, onclick: (e) => { e.stopPropagation(); const t = currentTrack(); if (t && ctx.replace) { leaveTo(null); ctx.replace(t.id); } } });
    if (artist) artist.after(via);
    const fmt = fmtBadge();
    via.after(fmt);
    // The quality's pill on the album's line, at its right, small (Lucas, 17 Nov.: on the TV, then on Windows too).
    const rel = meta.querySelector('.npfs__rel');
    if (rel) {
        const pills = h('div', { class: 'npfs__pills' });
        rel.before(pills);
        pills.append(rel, fmt);
    }
    const btn = (cls, label, svg, onclick) => { const b = h('button', { type: 'button', class: 'npd-btn ' + cls, 'aria-label': label, title: label, onclick: (e) => { e.stopPropagation(); onclick(); } }); b.innerHTML = svg; return b; };
    const like = btn('npd-like', tr('mobile.sheet.like'), ICON.heart, () => { const t = currentTrack(); if (t) { toggleLike(t.id); syncNowPlaying(); } });
    const up = ctx.feedback ? feedbackButton('up', 'npd-btn npd-thumb') : null;
    const down = ctx.feedback ? feedbackButton('down', 'npd-btn npd-thumb') : null;
    const moon = ctx.sleep ? btn('npd-sleep', tr('mobile.npSheet.sleep'), ICON.moon, () => sleepSheet()) : null;
    const queue = btn('npd-queue', tr('common.queue'), ICON.queue, () => leaveTo('/queue'));
    const more = h('button', { type: 'button', class: 'npd-btn npd-more', 'aria-label': tr('mobile.np.more'), title: tr('mobile.np.more'), onclick: (e) => { e.stopPropagation(); nowPlayingSheet(root); } }, icon('dots', { size: 20 }));
    ctl.after(h('div', { class: 'npd-row' }, ...[like, up, down, moon, queue, more].filter(Boolean)));
    np = { root, ctxBox, ctxK, ctxT, like, via, fmt, up, down, moon, desk: true };
    // The cover leans toward the pointer (cover-tilt.js), as the playlist's opened one, and flies on by itself
    // when the mouse rests (float).
    attachTilt(root.querySelector('.npfs__art'), root, { float: true });
    syncNowPlaying();
}

function phoneNowPlaying(root) {
    root.classList.add('np-phone');
    const top = root.querySelector('.npfs__top');
    const close = root.querySelector('.npfs__close');
    if (close) close.innerHTML = ICON.chevron;
    const ctxK = h('span', { class: 'np-ctx__k' });
    const ctxT = h('span', { class: 'np-ctx__t' });
    const more = h('button', { type: 'button', class: 'np-more', 'aria-label': tr('mobile.np.more'), onclick: (e) => { e.stopPropagation(); nowPlayingSheet(root); } }, icon('dots', { size: 20 }));
    // « Suggéré par … »: a tap says why (the computer's card, as a sheet). « Lecture depuis la playlist X »: a tap
    // goes to that playlist (or album, mix, Titres likés; Lucas, 21 nov.).
    const ctxBox = h('div', {
        class: 'np-ctx',
        onclick: (e) => {
            if (ctxBox.classList.contains('is-why')) { e.stopPropagation(); const t = currentTrack(); if (t) { haptic(); openWhySheet(t); } return; }
            const to = ctxBox.dataset.go;
            if (to) { e.stopPropagation(); haptic(); leaveTo(to); }
        },
        onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && (ctxBox.classList.contains('is-why') || ctxBox.dataset.go)) { e.preventDefault(); ctxBox.click(); } },
    }, ctxK, ctxT);
    const tab = (label, to, on) => h('button', { type: 'button', class: 'qtabs__tab' + (on ? ' is-active' : ''), role: 'tab', 'aria-selected': String(on), onclick: (e) => { e.stopPropagation(); if (!e.currentTarget.classList.contains('is-active')) haptic(); setNpTab(to); } }, label);
    const tabNow = tab(tr('mobile.queue.tabNow'), 'now', true);
    const tabQ = tab(tr('common.queue'), 'queue', false);
    top.append(h('div', { class: 'qtabs np-tabs', role: 'tablist' }, tabNow, tabQ), more);
    // Where the music plays from: over the cover now, the tabs have its line.
    const artBox = root.querySelector('.npfs__art');
    if (artBox) artBox.before(ctxBox); else top.after(ctxBox);
    // The queue's tab: its own scroll, under the header; rows swiped, pressed
    // and dragged by their grip as the page's.
    const qpanel = h('div', { class: 'np-qpanel', role: 'tabpanel', 'aria-hidden': 'true' });
    const qscrim = h('div', { class: 'np-qscrim', 'aria-hidden': 'true' });
    top.before(qscrim);
    setupRows(qpanel);
    setupTouchSort(qpanel);

    // Title and artist beside the heart; a tap on them goes to their page.
    const meta = root.querySelector('.npfs__meta');
    const title = meta.querySelector('.npfs__title');
    const artist = meta.querySelector('.npfs__artist');
    const like = h('button', { type: 'button', class: 'np-like', 'aria-label': tr('mobile.sheet.like'), onclick: (e) => { e.stopPropagation(); const t = currentTrack(); if (t) { toggleLike(t.id); haptic(); syncNowPlaying(); } } });
    like.innerHTML = ICON.heart;
    const txt = h('div', { class: 'np-head__txt' });
    title.before(h('div', { class: 'np-head' }, txt, like));
    // Where the track is read from, when it is not its own source (the
    // fallback: « lu depuis my-nas »); the mini-player has no room for it.
    const via = h('button', { type: 'button', class: 'np-via', hidden: true, onclick: (e) => { e.stopPropagation(); const t = currentTrack(); if (t && ctx.replace) { leaveTo(null); ctx.replace(t.id); } } });
    const fmt = fmtBadge();
    txt.append(title, artist, via, fmt);
    title.addEventListener('click', () => { const t = currentTrack(); if (t && t.albumKey && ctx.library.albumById(t.albumKey)) leaveTo('/album/' + encodeURIComponent(t.albumKey)); });
    artist.addEventListener('click', () => { const r = artistRoute(currentTrack(), ctx.library); if (r) leaveTo(r); });

    // The devices, AirPlay (in the volume pill) and the queue under the controls.
    const ctl = meta.querySelector('.npfs__ctl');
    const queue = h('button', { type: 'button', class: 'np-queue', 'aria-label': tr('common.queue'), onclick: (e) => { e.stopPropagation(); haptic(); setNpTab('queue'); } });
    queue.innerHTML = ICON.queue;
    const bottom = h('div', { class: 'np-bottom' });
    ctl.after(bottom);
    const volw = ctl.querySelector('.npfs__volw');
    // The flow (Lucas, 1 Nov.): the rate on the wire, the day's and the month's
    // mobile data, beside the devices button; a tap opens the track's sheet.
    const net = h('button', { type: 'button', class: 'np-net', hidden: true, onclick: (e) => { e.stopPropagation(); const t = currentTrack(); if (t) qualitySheet(t); } });
    const left = h('div', { class: 'np-bottom__left' }, devicesButton(), net);
    if (volw) left.append(volw);
    // 👍 / 👎: more or less like this in the mixes and radios; the timer.
    const up = ctx.feedback ? feedbackButton('up', 'np-thumb') : null;
    const down = ctx.feedback ? feedbackButton('down', 'np-thumb') : null;
    const moon = ctx.sleep ? h('button', { type: 'button', class: 'np-sleep', 'aria-label': tr('mobile.npSheet.sleep'), title: tr('mobile.npSheet.sleep'), onclick: (e) => { e.stopPropagation(); sleepSheet(); } }) : null;
    if (moon) moon.innerHTML = ICON.moon;
    bottom.append(left, h('div', { class: 'np-bottom__right' }, ...[up, down, moon, queue].filter(Boolean)));

    // A swipe on the cover changes the track.
    const art = root.querySelector('.npfs__art');
    if (art) {
        track(art, {
            start: (s) => { s.data = { mode: null }; },
            move: (s) => {
                if (!s.data.mode && (Math.abs(s.dx) > 12 || Math.abs(s.dy) > 12)) s.data.mode = Math.abs(s.dx) > Math.abs(s.dy) ? 'x' : 'y';
                if (s.data.mode === 'x') { art.style.transition = 'none'; art.style.transform = `translateX(${s.dx * 0.5}px)`; }
            },
            end: (s) => {
                const p = ctx && ctx.player();
                const swiped = p && s.data.mode === 'x' && Math.abs(s.dx) >= 70;
                if (!swiped) { art.style.transition = ''; art.style.transform = ''; }
                if (!s.data.mode) { onArtTap(art); return; }
                if (!swiped) return;
                swallowNextClick();
                haptic('light');
                swipeTrack(art, txt, s.dx < 0 ? 1 : -1, s.dx * 0.5, () => (s.dx < 0 ? p.next() : p.prev()));
            },
        });
    }

    // What plays next, under the lyrics.
    const upnext = h('section', { class: 'np-upnext' });
    // Songs like this one, under what plays next: asked once the screen is
    // scrolled down to them (the sources are not asked for every song played).
    const similar = h('section', { class: 'np-upnext np-similar' });
    root.append(upnext, similar, qpanel);
    np = { root, ctxBox, ctxK, ctxT, like, upnext, similar, via, fmt, net, more, queue, up, down, moon, tabNow, tabQ, qpanel };
    root.addEventListener('scroll', () => { if (root.scrollTop > 80) loadSimilar(); }, { passive: true });
    // Closed: the next opening shows the player again (once it has slid away).
    let tabReset = 0;
    new MutationObserver(() => {
        clearTimeout(tabReset);
        if (!root.classList.contains('is-on') && root.classList.contains('is-queue')) tabReset = setTimeout(() => { if (!root.classList.contains('is-on')) setNpTab('now', { instant: true }); }, 520);
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
    syncNowPlaying();
    if (pendingTab) { setNpTab(pendingTab, { instant: true }); pendingTab = null; }
}

// ----- The sheet's two tabs ------------------------------------------------------

// The player or the queue in the sheet's body; the other one fades away
// (mobile.css .is-queue). `instant`: no fade (the sheet is not on screen yet).
let pendingTab = null;
function setNpTab(tab, { instant = false } = {}) {
    if (!np || np.desk || !np.qpanel) return;
    const root = np.root;
    const on = tab === 'queue' && !!ctx.queueBody;
    if (on !== root.classList.contains('is-queue')) {
        if (instant) root.classList.add('np-notrans');
        // The queue has its own scroll: the screen itself stays at its top.
        root.scrollTop = 0;
        if (on) np.qpanel.scrollTop = 0;
        root.classList.toggle('is-queue', on);
        if (instant) { void root.offsetWidth; root.classList.remove('np-notrans'); }
    }
    for (const [b, sel] of [[np.tabNow, !on], [np.tabQ, on]]) { b.classList.toggle('is-active', sel); b.setAttribute('aria-selected', String(sel)); }
    np.qpanel.setAttribute('aria-hidden', String(!on));
    clearTimeout(np.qempty);
    if (on) paintQueueTab(true);
    // Left: its rows go once it has faded (nothing to keep up to date behind the player).
    else np.qempty = setTimeout(() => { if (np && !np.root.classList.contains('is-queue')) { np.qpanel.replaceChildren(); np.qsig = ''; } }, instant ? 0 : 320);
}

// The tab's count, and the queue itself while its tab is shown: drawn again
// when the player's queue changes (queueSig), where it was scrolled to.
function paintQueueTab(force = false) {
    if (!np || !np.qpanel || !ctx) return;
    const p = ctx.player();
    if (!p) return;
    const st = p.state();
    const q = p.queue();
    const sig = queueSig(q, st);
    if (sig !== np.csig) {
        np.csig = sig;
        const label = `${tr('common.queue')} (${queueModel(q, st, trackOf).count})`;
        if (np.tabQ.textContent !== label) np.tabQ.textContent = label;
    }
    if (!ctx.queueBody || !np.root.classList.contains('is-queue') || (!force && sig === np.qsig)) return;
    // A row under the finger (dragged, swiped): once it is let go.
    clearTimeout(np.qwait);
    if (np.qpanel.querySelector('.is-dragging, .is-swiping')) { np.qwait = setTimeout(() => paintQueueTab(force), 250); return; }
    np.qsig = sig;
    const at = np.qpanel.scrollTop;
    const shown = np.qpanel.querySelectorAll('.row--q').length;
    np.qpanel.replaceChildren(ctx.queueBody({ go: leaveTo, onNow: () => setNpTab('now'), firstRows: shown }));
    np.qpanel.scrollTop = at;
}

/// The queue's tools changed something the player does not say (the timer,
/// the suite's lanes): the tab is drawn again if it is shown (app.js).
export function refreshQueueTab() {
    if (np && np.qpanel && np.root.classList.contains('is-queue')) paintQueueTab(true);
}

/// The queue, on a phone: the « now playing » sheet on its queue tab. false
/// when there is no sheet to open (nothing loaded, a wide screen): the caller
/// goes to the /queue page.
export function openQueueTab() {
    const p = ctx && ctx.player();
    if (!p || !ctx.queueBody || !phone.matches || (np && (np.desk || !np.qpanel))) return false;
    if (!p.currentInfo().id || typeof p.openFullscreen !== 'function') return false;
    if (np) setNpTab('queue', { instant: !np.root.classList.contains('is-on') });
    else pendingTab = 'queue';
    p.openFullscreen();
    return true;
}

// A swipe let go: the cover goes on its way and fades with the title, the
// track changes, the new one comes in from the other side (dir 1: next).
function swipeTrack(art, txt, dir, from, change) {
    const out = 'transform .16s ease-in, opacity .16s ease-in';
    art.style.transition = 'none';
    art.style.transform = `translateX(${from}px)`;
    void art.offsetWidth;
    art.style.transition = out;
    art.style.transform = `translateX(${-dir * 45}%)`;
    art.style.opacity = '0';
    txt.style.transition = 'opacity .16s ease-in';
    txt.style.opacity = '0';
    setTimeout(() => {
        change();
        // Lucas, 4 Nov.: the cover that came in was sometimes the last
        // song's; it waits (at most 450 ms) for the new one.
        whenCover(art, () => slideIn(art, txt, dir));
    }, 160);
}

function whenCover(art, done) {
    const img = art.querySelector('img');
    const p = ctx && ctx.player();
    const st = p ? p.state() : null;
    const want = st && st.trackData && st.trackData.cover ? String(st.trackData.cover) : '';
    if (!img || !want || img.getAttribute('src') === want || typeof MutationObserver !== 'function') { done(); return; }
    let over = false;
    const finish = () => { if (over) return; over = true; mo.disconnect(); clearTimeout(tm); done(); };
    const mo = new MutationObserver(() => finish());
    mo.observe(img, { attributes: true, attributeFilter: ['src'] });
    const tm = setTimeout(finish, 450);
}

function slideIn(art, txt, dir) {
    {
        art.style.transition = 'none';
        art.style.transform = `translateX(${dir * 22}%)`;
        void art.offsetWidth;
        art.style.transition = 'transform .3s cubic-bezier(.2, .8, .2, 1), opacity .3s ease-out';
        art.style.transform = '';
        art.style.opacity = '';
        txt.style.transition = 'opacity .3s ease-out';
        txt.style.opacity = '';
        setTimeout(() => { art.style.transition = ''; txt.style.transition = ''; }, 320);
    }
}

// Two taps on the cover within a third of a second like the track (never
// unlike it); a heart pops over the cover.
let lastArtTap = 0;
function onArtTap(art) {
    const now = Date.now();
    if (now - lastArtTap > 320) { lastArtTap = now; return; }
    lastArtTap = 0;
    const t = currentTrack();
    if (!t) return;
    if (!ctx.library.isLiked(t.id)) toggleLike(t.id);
    haptic();
    syncNowPlaying();
    const burst = h('span', { class: 'np-burst', 'aria-hidden': 'true' });
    burst.innerHTML = ICON.heart;
    art.append(burst);
    setTimeout(() => burst.remove(), 800);
}

function currentTrack() {
    const p = ctx && ctx.player();
    if (!p) return null;
    const st = p.state();
    return st.track ? (ctx.library.getTrackSync(st.track) || p.getTrack(st.track) || st.trackData || null) : null;
}

// Leave the screen for a page of the app.
function leaveTo(path) {
    const p = ctx && ctx.player();
    if (p) p.closeFullscreen();
    if (path) ctx.go(path);
}

// Where the music plays from in the header (a third
// item true: a suggested song, the header then says why).
function playingFrom(st, q) {
    // A song of the « Suite automatique »: who suggested it.
    const by = ctx && ctx.book && st.from !== 'queue' ? ctx.book.label(st.track) : '';
    if (by) return [tr('reco.suggested'), by, true];
    const key = (q.ctx && q.ctx.key) || '';
    const title = (q.ctx && q.ctx.title) || '';
    const from = tr('mobile.from.label');
    if (st.from === 'queue') return [from, tr('mobile.from.queue')];
    if (key.startsWith('album:')) return [tr('mobile.from.album'), title];
    if (key.startsWith('playlist:') || key.startsWith('sc-playlist') || key.startsWith('subpl:')) return [tr('mobile.from.playlist'), title];
    if (key.startsWith('mix:')) return [tr('mobile.from.mix'), title];
    if (key.startsWith('artist')) return [tr('mobile.from.artist'), title];
    if (key === 'liked') return [from, tr('mobile.from.liked')];
    if (key === 'recent') return [from, tr('mobile.from.recent')];
    if (key === 'discover') return [from, tr('common.discover')];
    if (key === 'library') return [from, tr('mobile.from.library')];
    if (key === 'offline') return [from, tr('mobile.from.offline')];
    if (key.startsWith('search:')) return [from, tr('mobile.from.search')];
    // A radio: « En direct · FIP », a link to the Radio page (np-route.js).
    if (key.startsWith('live:')) return [tr('live.live'), title || tr('live.title')];
    return [tr('mobile.from.nowPlaying'), title || BRAND];
}

// « FLAC 24/96 », « MP3 320 »: what plays, on the now playing screen and in
// the mini-player (Lucas, 1 Nov.). A tap opens the track's info sheet. The
// iPhone's engine says what it really reads (window.__kaonaOutputInfo) and
// calls __kaonaOutputChanged once it knows; the computer's (Windows, in
// bit-perfect) says it with `quality` on its audio element (track-info.js
// playingOut), and the pill turns green when the card gets the file as it is.
function fmtBadge() {
    return h('button', { type: 'button', class: 'np-fmt', hidden: true, onclick: (e) => { e.stopPropagation(); const t = currentTrack(); if (t) qualitySheet(t); } });
}

// A tap on the pill: the quality sheet (Lucas, 1 Nov.): the pill's word as a
// title, then codec, resolution, channels, rate, size and where the sound
// goes (a row copies its value); the FLAC twin of the song when a server has
// one (« Écouter en FLAC »); the foot opens the full technical sheet. The
// computer's bar (app.js) opens it too.
export function openQualitySheet(t) {
    if (!ctx || !t) return;
    const lib = ctx.library;
    const { toast } = ctx;
    const twin = typeof lib.losslessTwin === 'function' ? lib.losslessTwin(t) : null;
    // What really plays may be another copy (the FLAC twin, a fallback): its format.
    const alt = typeof lib.activeAlternative === 'function' ? lib.activeAlternative(t) : null;
    const shown = alt ? { ...alt, id: t.id } : t;
    const out = playingOut(ctx.player(), ctx.audioOut ? ctx.audioOut() : null, t.id);
    const q = lib.quality;
    const b = qualityBadge(shown, { out, capKbps: q && q.metered ? q.stream() : 0 });
    const rows = qualityRows(shown, out);
    if (!b || !rows) { if (twin) losslessTwinSheet(t, twin); else openTrackInfoSheet(t); return; }
    const pst = ctx.player() ? ctx.player().state() : null;
    const via = pst && pst.track === t.id && pst.trackData ? pst.trackData.via : null;
    const source = twin ? lib.sourceLabel(twin) : '';
    const copyText = async (val, msg) => {
        try { await navigator.clipboard.writeText(val); toast(msg); }
        catch { toast(tr('lyricsPanel.copyFailed')); }
    };
    openActionSheet({
        cover: t.cover || '',
        title: b.text,
        sub: [t.title, t.artist].filter(Boolean).join(' · '),
        className: 'asheet--quality',
        items: [
            ...rows.map((r) => ({
                icon: r.key === 'output' ? (b.bitPerfect ? '' : '→') : '·', iconHtml: r.key === 'output' && b.bitPerfect ? iconHtml('check') : '',
                label: r.label,
                // What the pill's numbers mean (Lucas, 4 Nov.: « à quoi correspondent 16/44.1 ? »).
                sub: r.key === 'resolution' ? `${r.value} · ${tr('quality.resolutionHint')}` : r.key === 'bitrate' ? `${r.value} · ${tr('quality.bitrateHint')}` : r.value,
                onclick: () => copyText(r.value, tr('mobile.info.rowCopied', { label: r.label })),
            })),
            twin && { icon: '♪', label: tr('mobile.fmt.playLossless'), sub: [String(twin.suffix || '').toUpperCase(), source].filter(Boolean).join(' · '), onclick: () => { haptic(); lib.chooseAlternative(t.id, twin.id); if (ctx.restart) ctx.restart(t.id); toast(tr('mobile.fmt.switched', { source })); } },
            via && ctx.replace && { icon: '⇄', label: tr('mobile.np.via', { name: via.label }), sub: tr('mobile.sheet.replace'), onclick: () => ctx.replace(t.id) },
        ],
        extra: netBlock(t),
        footer: { label: tr('quality.fullSheet'), onclick: () => setTimeout(() => openTrackInfoSheet(t), 0) },
    });
    // The title in the pill's colour (lossless, bit-perfect).
    // The sheet just opened (the one before it lingers 220 ms while it closes).
    const sheet = openSheetEl ? openSheetEl.querySelector('.asheet--quality') : null;
    if (sheet) sheet.classList.add(b.bitPerfect ? 'is-bitperfect' : b.lossless ? 'is-lossless' : 'is-lossy');
}
const qualitySheet = openQualitySheet;

// No word on the quality but a FLAC twin: the twin alone.
function losslessTwinSheet(t, twin) {
    const lib = ctx.library;
    const source = lib.sourceLabel(twin);
    openActionSheet({
        cover: t.cover || '', title: t.title, sub: tr('mobile.fmt.available', { source }),
        items: [
            { icon: '♪', label: tr('mobile.fmt.playLossless'), sub: [String(twin.suffix || '').toUpperCase(), source].filter(Boolean).join(' · '), onclick: () => { haptic(); lib.chooseAlternative(t.id, twin.id); if (ctx.restart) ctx.restart(t.id); ctx.toast(tr('mobile.fmt.switched', { source })); } },
            { icon: 'ℹ', label: tr('mobile.info.title'), onclick: () => setTimeout(() => openTrackInfoSheet(t), 0) },
        ],
    });
}

// The mark of the source a song is read from (a fallback: « lu depuis
// my-nas »), at the right inside the quality pill.
// Every source, not only a fallback (Lucas, 4 Nov.: « il n'y a que l'icône
// de Jellyfin »): the song's own when nothing stands for it.
function sourceKind(x) {
    if (!x) return '';
    if (x.source === 'local') return 'local';
    if (x.source === 'youtube') return 'youtube';
    const lib = ctx.library;
    const server = x.serverId && typeof lib.serverById === 'function' ? lib.serverById(x.serverId) : null;
    return x.service || (server && server.kind) || (/^sc:/.test(String(x.id || '')) ? 'soundcloud' : /^sp:/.test(String(x.id || '')) ? 'spotify' : '');
}
const FOLDER_MARK = '<svg class="np-fmt__mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>';
function paintVia(el, v, cur = null) {
    if (!el) return;
    let mark = el.querySelector('.np-fmt__src');
    const lib = ctx.library;
    const alt = v ? lib.getTrackSync(v.id) : null;
    const kind = v ? (v.kind === 'youtube' ? 'youtube' : sourceKind(alt) || 'source') : sourceKind(cur);
    if (!kind || el.hidden) { if (mark) mark.remove(); return; }
    if (mark && mark.dataset.kind === kind) return;
    if (mark) mark.remove();
    const name = v ? tr('mobile.np.via', { name: v.label }) : (typeof lib.sourceLabel === 'function' ? lib.sourceLabel(cur) : '') || kind;
    mark = h('span', { class: 'np-fmt__src', 'data-kind': kind, title: name },
        kind === 'jellyfin' ? jellyfinMark('np-fmt__mark') : kind === 'soundcloud' ? soundcloudMark('np-fmt__mark') : kind === 'spotify' ? spotifyName('np-fmt__mark') : kind === 'youtube' ? '▶' : kind === 'local' ? null : '☁');
    if (kind === 'local') mark.innerHTML = FOLDER_MARK;
    el.append(mark);
}

function paintQuality(cur, el) {
    if (!el) return;
    const out = cur ? playingOut(ctx.player(), ctx.audioOut ? ctx.audioOut() : null, cur.id) : null;
    const q = ctx.library.quality;
    // What really plays may be another copy (the FLAC twin): its format, the player's id.
    const alt = cur && typeof ctx.library.activeAlternative === 'function' ? ctx.library.activeAlternative(cur) : null;
    const shown = alt ? { ...alt, id: cur.id } : cur;
    const b = shown ? qualityBadge(shown, { out, capKbps: q && q.metered ? q.stream() : 0 }) : null;
    paintPill(el, b, b ? qualityTitle(shown, out) : '');
    if (!b) return;
    // The iPhone on a wire or a USB DAC: green (is-bitperfect, the shared
    // helper) when the output runs at the file's rate, orange when iOS
    // resamples it. Speaker and Bluetooth say nothing.
    const direct = out && out.fileRate > 0 && out.outRate > 0 && (out.route === 'usb' || out.route === 'wired') ? out : null;
    el.classList.toggle('is-resampled', !!direct && Math.abs(direct.fileRate - direct.outRate) >= 1);
    // A lossless song turned into mp3 by the server (mobile data): said once per session.
    if (b.converted && !convertedSaid) { convertedSaid = true; ctx.toast(tr('mobile.fmt.convertedWord', { text: b.text.split(' · ')[0] }), 6000); }
}
let convertedSaid = false;

// What the iPhone's engine measures (KaonaNet.stats): kbit/s seen, the day's
// mobile data, metered or not. Android and the page player: the file's rate.
let netStats = null;

// The flow under the quality rows (Lucas, 3 Nov.): the rate on the wire and
// how much of the song is loaded, then the music's data this last hour and
// these 24 hours, Wi-Fi apart from mobile data, as hourly bars with a legend.
// Only where the engine measures it (the iPhone: KaonaNet.stats `recent`).
function netBlock(cur) {
    if (!cur) return null;
    const s = netStats || {};
    const du = ctx.dataUsage;
    const month = du && du.supported && du.bytes > 0 ? tr('mobile.net.month', { n: formatBytes(du.bytes) }) : '';
    const out = typeof window !== 'undefined' ? window.__kaonaOutputInfo : null;
    const live = out && out.trackId === cur.id ? out : null;
    const kbps = s.kbps > 0 ? s.kbps : (live && live.kbps > 0 ? live.kbps : 0);
    const loaded = s.duration > 0 ? Math.min(100, Math.round(((s.position || 0) + (s.buffered || 0)) / s.duration * 100)) : -1;
    const liveText = [kbps > 0 ? tr('mobile.net.rate', { n: kbps.toLocaleString() }) : null, loaded >= 0 ? tr('mobile.net.loaded', { p: loaded }) : null].filter(Boolean).join(' · ');
    const recent = Array.isArray(s.recent) ? s.recent : [];
    const now = Date.now() / 1000;
    const sum = (from, to = Infinity) => { let w = 0, c = 0; for (const [at, wi, ce] of recent) if (at + 600 > from && at < to) { w += wi || 0; c += ce || 0; } return { w, c }; };
    const split = (x) => tr('mobile.net.split', { total: formatBytes(x.w + x.c), wifi: formatBytes(x.w), mobile: formatBytes(x.c) });
    const hours = Array.from({ length: 24 }, (_, i) => sum(now - (24 - i) * 3600, now - (23 - i) * 3600));
    const top = Math.max(1, ...hours.map((x) => x.w + x.c));
    const pct = (v) => `${Math.round(v / top * 100)}%`;
    const line = (k, v) => h('div', { class: 'np-flow__line' }, h('span', null, k), h('span', null, v));
    if (!liveText && !recent.length && !month) return null;
    return h('div', { class: 'np-flow' },
        liveText ? line(tr('mobile.net.live'), liveText) : null,
        month ? line(tr('mobile.net.mobile'), month) : null,
        recent.length ? line(tr('mobile.net.hour'), split(sum(now - 3600))) : null,
        recent.length ? line(tr('mobile.net.day'), split(sum(now - 86400))) : null,
        recent.length ? h('div', { class: 'np-flow__chart', 'aria-hidden': 'true' }, ...hours.map((x) => h('i', { class: 'np-flow__bar' }, h('b', { style: { height: pct(x.w) } }), h('b', { class: 'is-mobile', style: { height: pct(x.c) } })))) : null,
        recent.length ? h('div', { class: 'np-flow__legend' }, h('span', { class: 'np-flow__key' }, h('i'), tr('mobile.net.wifi')), h('span', { class: 'np-flow__key is-mobile' }, h('i'), tr('mobile.net.mobile'))) : null);
}
function paintNet() {
    if (!np || !np.net || !ctx) return;
    const cur = currentTrack();
    const el = np.net;
    if (!cur) { el.hidden = true; return; }
    const out = typeof window !== 'undefined' ? window.__kaonaOutputInfo : null;
    const live = out && out.trackId === cur.id ? out : null;
    const kbps = netStats && netStats.kbps > 0 ? netStats.kbps : (live && live.kbps > 0 ? live.kbps : (cur.bitRate > 0 ? Math.round(cur.bitRate) : 0));
    const rate = kbps > 0 ? tr('mobile.net.rate', { n: kbps.toLocaleString() }) : '';
    const du = ctx.dataUsage;
    const metered = netStats ? !!netStats.metered : !!(ctx.library.quality && ctx.library.quality.metered);
    const parts = [];
    if (netStats && netStats.today > 0) parts.push(tr('mobile.net.today', { n: formatBytes(netStats.today) }));
    if (du && du.supported && du.bytes > 0) parts.push(tr('mobile.net.month', { n: formatBytes(du.bytes) }));
    const data = parts.length ? parts.join(' · ') : (metered ? tr('mobile.net.mobile') : tr('mobile.net.wifi'));
    el.hidden = !rate && !parts.length;
    if (el.hidden) return;
    // An icon (Lucas, 4 Nov.: the text took the width and pushed the rest
    // aside); the numbers are in the sheet it opens. Amber on mobile data.
    if (!el.firstElementChild) el.innerHTML = ICON.data;
    const label = [tr('mobile.net.button'), rate, data].filter(Boolean).join(' · ');
    if (el.getAttribute('aria-label') !== label) { el.setAttribute('aria-label', label); el.title = label; }
    el.classList.toggle('is-mobile', metered);
}

function paintMiniQuality() {
    // The computer's bar has its own (quality-badge.js, app.js).
    if (!ctx || !ctx.barQuality) return;
    const txt = document.querySelector('#player-bar .mu-np__txt');
    if (!txt) return;
    let el = txt.querySelector('.np-fmt');
    if (!el) { el = fmtBadge(); el.classList.add('np-fmt--mini'); txt.append(el); }
    const cur = currentTrack();
    paintQuality(cur, el);
    const p = ctx.player();
    const st = p ? p.state() : null;
    paintVia(el, st && st.trackData && st.trackData.via, cur);
}

// The shuffle that turns itself off and on (Lucas, 4 Nov.): each change said
// in the journal with the song and the list, to find who turns it.
let lastShuffle = null;
function traceShuffle(st) {
    if (!st || typeof st.shuffle !== 'boolean') return;
    if (lastShuffle !== null && st.shuffle !== lastShuffle && typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') {
        window.kaona.log(`aléatoire ${st.shuffle ? 'activé' : 'coupé'} (titre ${st.track || '?'}, liste ${(st.ctx && st.ctx.key) || '?'}, ${shuffleCause || 'cause inconnue'})`);
    }
    shuffleCause = '';
    lastShuffle = st.shuffle;
}
let shuffleCause = '';
/// Who asked (connect.js: another device), for the journal's line.
export function shuffleAskedBy(who) { shuffleCause = who; }
globalThis.__kaonaShuffleBy = shuffleAskedBy;

// The covers of the next songs, loaded before a swipe asks for them.
const coverCache = new Set();
function prefetchCovers(ids) {
    for (const id of ids) {
        const t = ctx.library.getTrackSync(id) || (ctx.player() && typeof ctx.player().getTrack === 'function' ? ctx.player().getTrack(id) : null);
        const u = t && t.cover;
        if (!u || coverCache.has(u)) continue;
        coverCache.add(u);
        if (coverCache.size > 60) coverCache.delete(coverCache.values().next().value);
        const im = new Image();
        im.decoding = 'async';
        im.src = u;
    }
}

// Called on every player change (app.js).
export function syncNowPlaying() {
    paintMiniQuality();
    paintNet();
    if (!np || !ctx) return;
    const p = ctx.player();
    if (!p) return;
    const st = p.state();
    const q = p.queue();
    traceShuffle(st);
    prefetchCovers([...q.queue, ...q.next].slice(0, 2).map((x) => (x && typeof x === 'object' ? x.id : x)).filter(Boolean));
    const [k, t, why] = playingFrom(st, q);
    // Another song: its similar ones again (now if the screen is scrolled down to them).
    if (np.similar && np.similar.dataset.for && np.similar.dataset.for !== st.track) { np.similar.dataset.for = ''; np.similar.replaceChildren(); if (np.root.scrollTop > 80) setTimeout(loadSimilar, 0); }
    if (np.ctxK.textContent !== k) np.ctxK.textContent = k;
    if (np.ctxT.textContent !== t) np.ctxT.textContent = t;
    // A suggested song: the header is a button (« Pourquoi ce titre ? »).
    const whyLabel = why ? `${k} ${t} · ${tr('reco.why.title')}` : null;
    if (np.ctxBox.getAttribute('aria-label') !== whyLabel) {
        np.ctxBox.classList.toggle('is-why', !!why);
        for (const [a, v] of [['role', 'button'], ['tabindex', '0'], ['aria-label', whyLabel]]) { if (why) np.ctxBox.setAttribute(a, v); else np.ctxBox.removeAttribute(a); }
    }
    // Where it plays from, as a link to its page (playingFromRoute).
    const go = why || np.desk ? '' : playingFromRoute(q, ctx.library) || '';
    if ((np.ctxBox.dataset.go || '') !== go) {
        if (go) { np.ctxBox.dataset.go = go; np.ctxBox.setAttribute('role', 'link'); np.ctxBox.setAttribute('tabindex', '0'); }
        else { delete np.ctxBox.dataset.go; if (!why) { np.ctxBox.removeAttribute('role'); np.ctxBox.removeAttribute('tabindex'); } }
        np.ctxBox.classList.toggle('is-link', !!go);
    }
    const cur = currentTrack();
    paintQuality(cur, np.fmt);
    const v = st.trackData && st.trackData.via;
    // The phone: the source's mark inside the quality pill (Lucas, 3 Nov.),
    // the « lu depuis » pill only when there is no quality pill to carry it.
    if (!np.desk) paintVia(np.fmt, v, cur);
    np.via.hidden = !v || (!np.desk && !np.fmt.hidden);
    if (v) {
        const text = tr('mobile.np.via', { name: v.label });
        if (np.via.textContent !== text) np.via.textContent = text;
        np.via.classList.toggle('is-yt', v.kind === 'youtube');
    }
    // The computer's screen with nothing playing: no row of actions, no « en cours ».
    if (np.desk) np.root.classList.toggle('npd-idle', !cur);
    const liked = !!(cur && ctx.library.isLiked(cur.id));
    np.like.classList.toggle('is-on', liked);
    np.like.setAttribute('aria-label', liked ? tr('mobile.sheet.unlike') : tr('mobile.sheet.like'));
    const fb = cur && ctx.feedback ? ctx.feedback.of(cur.id) : null;
    if (np.up) np.up.classList.toggle('is-on', fb === 'up');
    if (np.down) np.down.classList.toggle('is-on', fb === 'down');
    // Strict Spotify: nothing about its songs feeds the mixes, so nothing to press.
    const noVote = !!(cur && ctx.feedback && !ctx.feedback.can(cur.id));
    for (const b of [np.up, np.down]) if (b) b.hidden = noVote;
    if (np.moon && ctx.sleep) np.moon.classList.toggle('is-on', ctx.sleep.status().active);
    if (!np.upnext) return;
    paintQueueTab();
    // Up next, under the lyrics: the next song on one line (what was queued by
    // hand first, then the context); a tap shows the queue's tab, where the
    // whole list is (it was five rows here before the tabs).
    const it = [...q.queue, ...q.next].map(trackOf).find(Boolean) || null;
    const sig = it ? it.id : '';
    if (np.upnext.dataset.sig === sig) return;
    np.upnext.dataset.sig = sig;
    np.upnext.replaceChildren();
    if (!it) return;
    np.upnext.append(h('button', { type: 'button', class: 'np-upnext__item np-upnext__teaser', onclick: (e) => { e.stopPropagation(); haptic(); setNpTab('queue'); } },
        art(thumb(it.cover || '', 120), { cls: 'np-upnext__art', alt: '' }),
        h('span', { class: 'np-upnext__txt' }, h('span', { class: 'np-upnext__k' }, tr('mobile.upnext.title')), h('span', { class: 'np-upnext__t' }, [it.title, it.artist].filter(Boolean).join(' · '))),
        h('span', { class: 'np-upnext__go', 'aria-hidden': 'true' }, '›')));
}

// « Titres similaires » for the song on screen, once per song.
function loadSimilar() {
    const cur = currentTrack();
    if (!np || !cur || !ctx.similar || np.similar.dataset.for === cur.id) return;
    np.similar.dataset.for = cur.id;
    const head = h('div', { class: 'np-upnext__head' }, h('span', null, tr('mobile.similar.title')));
    np.similar.replaceChildren(head, h('p', { class: 'np-similar__wait' }, tr('mobile.similar.wait')));
    ctx.similar(cur).then((ids) => {
        if (np.similar.dataset.for !== cur.id) return;
        const p = ctx.player();
        const items = ids.map((id) => ctx.library.getTrackSync(id) || (p && p.getTrack(id))).filter((x) => x && x.id !== cur.id).slice(0, 8);
        if (!items.length) { np.similar.replaceChildren(head, h('p', { class: 'np-similar__wait' }, tr('mobile.similar.none'))); return; }
        np.similar.replaceChildren(head, ...items.map((it) => h('button', {
            type: 'button', class: 'np-upnext__item',
            onclick: () => { if (!p) return; haptic(); p.playNext([it.id]); p.next(); },
            oncontextmenu: (e) => { e.preventDefault(); trackSheet(it, window.matchMedia('(hover: hover)').matches ? { at: { x: e.clientX, y: e.clientY } } : {}); },
        },
            art(thumb(it.cover || '', 120), { cls: 'np-upnext__art', alt: '' }),
            h('span', { class: 'np-upnext__txt' }, h('span', { class: 'np-upnext__t' }, it.title), h('span', { class: 'np-upnext__a' }, it.artist || '')))));
    }).catch(() => { if (np.similar.dataset.for === cur.id) np.similar.replaceChildren(); });
}

// "…" of the screen: lyrics, favourite, playlist, album, artist, queue, the
// animated background.
function nowPlayingSheet(root) {
    const t = currentTrack();
    if (!t) return;
    const liked = ctx.library.isLiked(t.id);
    // The player's own gear: the lyrics' and the radio's logo buttons wear its class too, the radio's first (hidden).
    const gear = root.querySelector('.npfs__gear[data-np="gear"]');
    const lyrics = root.querySelector('.lyr__expand');
    // The same blocks as a song's sheet on a phone (Lucas, 13 nov.).
    const a = sheetAction();
    openActionSheet({
        cover: t.cover || '', title: t.title, sub: [t.artist, t.album].filter(Boolean).join(' · '),
        items: [
            lyrics && a('play', 'lyrics', '♪', { label: tr('mobile.npSheet.lyrics'), onclick: () => lyrics.click() }),
            !strictTrack(t) && ctx.radio && a('play', 'radio', '📻', { label: tr('mobile.sheet.radio'), onclick: () => (ctx.radio.open ? ctx.radio.open(t, { navigate: leaveTo }) : ctx.radio.track(t)) }),
            !strictTrack(t) && a('play', 'sparkle', '✨', { label: tr('mobile.sheet.similar'), onclick: () => leaveTo('/similar/' + encodeURIComponent(t.id)) }),
            ...voteItems(t, a),
            whyItem(t, a),
            ...togetherItems(a),
            shareItem(t, a),
            ...offlineItems(t, a),
            likeItem(a, liked, () => { toggleLike(t.id); syncNowPlaying(); }),
            ctx.addToPlaylist && !strictTrack(t) && a('library', 'playlistAdd', '♫', { label: tr('mobile.sheet.addToPlaylist'), onclick: () => ctx.addToPlaylist([t.id]) }),
            // As a song's sheet (trackSheet): a Spotify or SoundCloud song's album and artist too, not only the library's.
            (ctx.library.canOpenAlbum ? ctx.library.canOpenAlbum(t) : (t.albumKey && ctx.library.albumById(t.albumKey))) && a('go', 'albums', '◼', { label: tr('mobile.sheet.goToAlbum'), onclick: () => leaveTo('/album/' + encodeURIComponent(t.albumKey)) }),
            artistRoute(t, ctx.library) && a('go', 'artists', '◉', { label: tr('mobile.sheet.goToArtist'), onclick: () => leaveTo(artistRoute(t, ctx.library)) }, { lead: true }),
            a('go', 'queue', '≡', { label: tr('common.queue'), onclick: () => { if (np && np.qpanel && phone.matches && ctx.queueBody) setNpTab('queue'); else leaveTo('/queue'); } }),
            soundItem(a),
            ctx.sleep && a('more', 'moon', '☾', { label: ctx.sleep.status().active ? tr('mobile.npSheet.sleepOn', { left: sleepLabel(ctx.sleep.status()) }) : tr('mobile.npSheet.sleep'), onclick: () => setTimeout(sleepSheet, 260) }),
            gear && a('more', 'backdrop', '◐', { label: tr('mobile.npSheet.backdrop'), onclick: () => gear.click() }),
            strideItem(a),
        ],
    });
}

// « Son »: the equalizer, the speed and its effects over the player, as the computer's bar has them (sound-popover.js).
function soundItem(a = sheetAction(false)) {
    const sub = soundTitle(ctx.audioOut && ctx.audioOut(), ctx.fx && ctx.fx());
    return sub ? a('more', 'sliders', '', { iconHtml: sheetIcon('sliders'), label: tr('setSheet.sound'), sub, onclick: () => setTimeout(soundSheet, 260) }) : null;
}
export function soundSheet() {
    const panels = soundPanels({ audioOut: ctx.audioOut && ctx.audioOut(), fx: ctx.fx && ctx.fx(), toast: ctx.toast, ask: ctx.ask, isPlaying: () => { const p = ctx.player(); return !!(p && p.state().playing); } });
    if (!panels.length) return;
    openActionSheet({ cover: null, title: tr('setSheet.sound'), className: 'asheet--sound', extra: h('div', { class: 'k-soundsheet' }, ...panels) });
}

// « Suivre ma foulée » (stride.js), on and off from here: the music's speed
// follows the runner's cadence. Only where the phone has a pedometer.
function strideItem(a = sheetAction(false)) {
    const s = ctx.stride && ctx.stride();
    if (!s || !s.available) return null;
    const st = s.state();
    return a('more', 'stride', '»', {
        label: st.on ? tr('stride.sheetStop') : tr('stride.title'),
        sub: st.on ? strideLive(st) : tr('stride.sheetSub'),
        onclick: () => { ctx.toast(tr(s.toggle() ? 'stride.on' : 'stride.off'), 3000); },
    }, { active: st.on });
}

// « Écouter ensemble » (SharePlay on the iPhone, a link on Android): started
// from what plays, stopped the same way.
function togetherItems(a = sheetAction(false)) {
    const tg = ctx.together;
    if (!tg) return [];
    if (tg.status && tg.status.role === 'guest') return [a('more', 'together', '⇆', { label: tr('mobile.together.leave'), onclick: () => tg.leave() })];
    if (!tg.available) return [];
    if (tg.hosting) {
        return [
            a('more', 'together', '⇆', { label: tr('mobile.together.stop'), sub: tg.status && tg.status.count ? tr('mobile.together.withYou', { n: tg.status.count }) : tr('mobile.together.noOneYet'), onclick: () => tg.stop().catch(() => {}) }),
            tg.byLink && a('more', 'share', '↗', { label: tr('mobile.together.shareAgain'), onclick: () => tg.shareLink() }),
        ];
    }
    const link = tg.mode === 'link';
    return [a('more', 'together', '⇆', {
        label: tr(link ? 'mobile.together.startLink' : 'mobile.together.start'), sub: tr(link ? 'mobile.together.startLinkSub' : 'mobile.together.startSub'),
        onclick: async () => { try { await tg.start(); } catch (e) { ctx.toast(e.message || String(e), 5000); } },
    })];
}

// A guest of a SharePlay session: what the friend plays, above the bar, and a way out.
function setupTogetherBanner(tg) {
    let el = null;
    let lastSt = null;
    const draw = (st) => {
        lastSt = st;
        const guest = st && st.role === 'guest';
        // The notices keep over the band (mobile.css, --k-together-room).
        const room = (px) => document.documentElement.style.setProperty('--k-together-room', px + 'px');
        if (!guest) { if (el) { el.remove(); el = null; room(0); } return; }
        if (!el) {
            el = h('div', { class: 'k-together', role: 'status' });
            document.body.append(el);
        }
        el.replaceChildren(
            st.cover ? h('img', { class: 'k-together__art', src: st.cover, alt: '' }) : h('span', { class: 'k-together__art is-empty' }, '⇆'),
            h('div', { class: 'k-together__txt' },
                h('div', { class: 'k-together__kind' }, st.shareable ? (st.playing ? tr('mobile.together.active') : tr('mobile.together.paused')) : tr('mobile.together.unshared')),
                h('div', { class: 'k-together__title' }, st.title ? `${st.title}${st.artist ? ' · ' + st.artist : ''}` : tr('mobile.together.waiting'))),
            h('button', { class: 'btn btn--mini', onclick: () => tg.leave() }, tr('mobile.together.leaveBtn')));
        room(Math.ceil(el.getBoundingClientRect().height));
    };
    tg.onChange(draw);
    onLangChange(() => { if (lastSt) draw(lastSt); });
}

// The sleep timer's choices, as a sheet of their own.
function sleepSheet() {
    const st = ctx.sleep.status();
    const current = !st.active ? 'off' : (st.value || (st.mode === 'track' ? 'track' : ''));
    openActionSheet({
        cover: null, title: tr('mobile.npSheet.sleep'), sub: st.active ? sleepLabel(st) : tr('mobile.sleep.sub'),
        items: [
            ...sleepOptions().map(([v, label]) => ({
                icon: '', iconHtml: v === current ? iconHtml('check') : '',
                label: v === 'off' ? (st.active ? tr('mobile.sleep.stop') : tr('mobile.sleep.none')) : label,
                onclick: () => { ctx.sleep.apply(v); syncNowPlaying(); },
            })),
            { icon: '⏱', label: tr('mobile.sleep.custom'), onclick: () => setTimeout(customSleepSheet, 260) },
        ],
    });
}

// A duration of one's own: a slider from 5 minutes to 4 hours.
function customSleepSheet() {
    let minutes = 40;
    const label = h('div', { class: 'sleep-custom__value' });
    const show = () => { label.textContent = minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60}` : ''}` : `${minutes} min`; };
    const range = h('input', { type: 'range', class: 'sleep-custom__range', min: '5', max: '240', step: '5', value: String(minutes), 'aria-label': tr('mobile.sleep.durationAria'), oninput: (e) => { minutes = Number(e.target.value) || 40; show(); } });
    show();
    openActionSheet({
        cover: null, title: tr('mobile.sleep.customTitle'), sub: tr('mobile.sleep.customSub'), items: [],
        footer: { label: tr('mobile.sleep.customStart'), onclick: () => { ctx.sleep.setMinutes(minutes); syncNowPlaying(); } },
    });
    const items = document.querySelector('.asheet-wrap:last-of-type .asheet__items');
    if (items) items.append(h('div', { class: 'sleep-custom' }, label, range));
}

// ----- Devices (Kaona Connect) -----------------------------------------------------
// A screen and a speaker, grey; violet while another device of
// the account plays. A tap opens « Écouter sur » (devicesSheet). While another
// device plays and this one does not, the mini-player shows that device's
// track, its progress and its pause button, and a tap on it opens a « now
// playing » of that device (remoteScreen): the remote control mode.
const DEVICE_ICONS = {
    // Jam Kaona: a QR code's three corners and a few squares (icons.js jam).
    jam: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="6" height="6" rx="1.2"/><rect x="14.5" y="3.5" width="6" height="6" rx="1.2"/><rect x="3.5" y="14.5" width="6" height="6" rx="1.2"/><path d="M14.5 14.5h2.4v2.4h-2.4zM18.1 18.1h2.4v2.4h-2.4zM14.5 20.5h1.2M20.5 14.5v1.2"/></svg>',
    mobile: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/></svg>',
    desktop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="4" width="19" height="12.5" rx="1.8"/><path d="M8.5 20.5h7M12 16.5v4"/></svg>',
    web: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.7 2.6 15.3 0 18M12 3c-2.6 2.7-2.6 15.3 0 18"/></svg>',
    // The Spotify app of this phone (spotify-app.js).
    spotify: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M7 9.3c3.4-1 7.2-.7 10.2 1M7.6 12.5c2.8-.8 5.9-.5 8.4.9M8.3 15.5c2.2-.6 4.5-.4 6.4.7"/></svg>',
    // A Spotify Connect speaker (or any device that is neither a computer nor a phone).
    speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="2.5" width="13" height="19" rx="2.5"/><circle cx="12" cy="14.5" r="3.5"/><circle cx="12" cy="7" r="1.2"/></svg>',
};
// A Spotify Connect device's type (Web API) as one of the icons above.
const spotifyDeviceIcon = (type) => (type === 'Computer' ? DEVICE_ICONS.desktop : type === 'Smartphone' || type === 'Tablet' ? DEVICE_ICONS.mobile : DEVICE_ICONS.speaker);
const EQ = '<span class="k-eq" aria-hidden="true"><i></i><i></i><i></i></span>';
const shortName = (name) => withoutBrand(name);
const devices = { connect: null, remote: null, at: 0, buttons: new Set(), mini: null, screen: null, timer: null, kind: 'mobile', settling: null, connectRemote: null, spotify: null, sp: null };

// The device shown: one that plays, Spotify first (this phone's app); else
// the one that was playing.
// Spotify plays a song Kaona knows: the player's own screens show it (spotify-app.js transport()), not
// the remote control's.
const spotifyFollowed = () => !!(devices.spotify && devices.spotify.following);
function pickRemote() {
    const playing = (d) => !!(d && d.state && d.state.playing && d.state.track);
    const s = devices.sp && devices.sp.state && devices.sp.state.track && !spotifyFollowed() ? devices.sp : null;
    const c = devices.connectRemote;
    devices.remote = playing(s) ? s : playing(c) ? c : (s || c || null);
}

// A line in the iPhone's shared log (ios-bridge.js), to see a takeover from the Mac.
const clog = (text) => { try { if (window.kaona && typeof window.kaona.log === 'function') window.kaona.log('connect: ' + text); } catch { /* no log */ } };
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// « Cet appareil »: the other device's queue plays here, where it was, and it
// pauses there. Checked: this device must be playing a moment later, and the
// other one must say it paused (the pause is sent again, twice at most); in
// the meantime the mini-player shows this device, not the other one.
async function takeOverHere(d) {
    if (d.kind === 'spotify') { closeRemoteScreen(); await devices.spotify.takeHere().catch((e) => ctx.toast(tr('mobile.devices.spotifyError', { msg: e.message || e }), 4000)); return; }
    const p = ctx.player();
    const t = (d.state && d.state.track) || {};
    clog(`reprise de « ${t.title || '?'} » depuis ${d.name} (${Math.round((d.state && d.state.positionMs || 0) / 1000)} s)`);
    devices.settling = { id: d.id, until: Date.now() + 10000 };
    devices.remote = null;
    paintDevices();
    closeRemoteScreen();
    try {
        await devices.connect.takeOver(d);
    } catch (e) {
        devices.settling = null;
        clog('reprise refusée : ' + (e.message || e));
        ctx.toast(e.message || String(e), 4000);
        return;
    }
    await sleepMs(1500);
    const st = p && p.state();
    clog(`ici : ${st && st.track ? (st.playing ? 'lecture' : 'en pause') : 'rien'} « ${st && st.trackData ? st.trackData.title : ''} »`);
    if (st && st.track && !st.playing) { try { await p.play(); clog('lecture relancée ici'); } catch (e) { clog('lecture refusée ici : ' + (e.message || e)); } }
    ctx.toast(tr('mobile.devices.resumedHere'));
    for (let i = 0; i < 3; i++) {
        await sleepMs(1800);
        const now = (devices.connect.others || []).find((x) => x.id === d.id);
        if (!now || !now.state || !now.state.playing) { clog(`${d.name} en pause`); break; }
        clog(`${d.name} joue encore : pause renvoyée (${i + 1})`);
        try { await devices.connect.send(d.id, 'pause'); } catch (e) { clog('pause refusée : ' + (e.message || e)); }
    }
    devices.settling = null;
}

// The other way: this device's queue goes there, from here; it pauses here.
async function handOverTo(d) {
    clog(`envoi de la lecture vers ${d.name}`);
    try {
        await devices.connect.handOver(d);
        ctx.toast(tr('mobile.devices.sentTo', { name: shortName(d.name) }));
    } catch (e) {
        clog('envoi refusé : ' + (e.message || e));
        ctx.toast(e.message || String(e), 4000);
    }
}

function devicesButton() {
    const btn = h('button', { type: 'button', class: 'k-devices', 'aria-label': tr('common.devices'), title: tr('mobile.devices.listenOn') });
    btn.innerHTML = ICON.devices;
    btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        haptic();
        devicesSheet();
    });
    devices.buttons.add(btn);
    styleDevicesButton(btn);
    return btn;
}

function styleDevicesButton(b) {
    const playing = devices.remote && devices.remote.state && devices.remote.state.playing;
    b.classList.toggle('is-remote', !!playing);
    b.title = playing ? tr('mobile.devices.playingOn', { name: devices.remote.name }) : tr('mobile.devices.listenOn');
    b.setAttribute('aria-label', playing ? tr('mobile.devices.playingOnPick', { name: devices.remote.name }) : tr('common.devices'));
}

const localPlaying = () => { const p = ctx && ctx.player(); return !!(p && p.state().playing); };
// The other device in the mini-player: the one playing (or, paused there, the
// one that was), while this one plays nothing.
const remoteShown = () => (devices.remote && !localPlaying() ? devices.remote : null);

function remotePosition(d) {
    const s = d.state || {};
    const extra = s.playing ? (d.ageMs || 0) + (Date.now() - (d.at || devices.at)) : 0;
    return Math.min(s.durationMs || Infinity, (s.positionMs || 0) + extra);
}
const clock = (ms) => { const t = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

async function command(d, cmd, args, done) {
    if (d.kind === 'spotify') {
        haptic();
        try { await devices.spotify.command(cmd, args); } catch (e) { ctx.toast(tr('mobile.devices.spotifyError', { msg: e.message || e }), 4000); }
        return;
    }
    try { await devices.connect.send(d.id, cmd, args); haptic(); if (done) ctx.toast(done); } catch (e) { ctx.toast(tr('mobile.devices.connectError', { msg: e.message || e }), 4000); }
}

function paintDevices() {
    for (const b of [...devices.buttons]) {
        if (!b.isConnected) { devices.buttons.delete(b); continue; }
        styleDevicesButton(b);
    }
    paintRemoteMini();
    paintRemoteScreen();
    paintRemoteFull();
}

// « Écouter sur »: this device first, then the others; what each one plays.
function devicesSheet() {
    if (!devices.connect) { if (ctx) ctx.go('/devices'); return; }
    const others = devices.connect.others || [];
    const p = ctx.player();
    // Kaona's player on Spotify's song (its clock is Spotify's): the sound is Spotify's, not this device's.
    const followed = spotifyFollowed() && devices.sp && devices.sp.state && devices.sp.state.track ? devices.sp : null;
    const st = p && p.state();
    const here = st && followed ? { ...st, playing: false } : st;
    const remote = followed || devices.remote;
    const items = [{
        iconHtml: DEVICE_ICONS[devices.kind] || DEVICE_ICONS.mobile,
        label: tr('mobile.devices.thisDevice'),
        sub: here && here.playing ? tr('mobile.devices.playingHere') : remote && remote.state && remote.state.track ? tr('mobile.devices.resumeHere', { title: remote.state.track.title }) : tr('mobile.devices.soundHere'),
        active: !!(here && here.playing),
        trailing: here && here.playing ? h('span', { class: 'k-eq-wrap' }) : null,
        onclick: async () => {
            if (remote && remote.state && remote.state.track && !(here && here.playing)) {
                await takeOverHere(remote);
            }
        },
    }, ...(devices.sp && devices.sp.state.track ? [(() => {
        const sp = devices.sp;
        const s = sp.state;
        return {
            iconHtml: DEVICE_ICONS.spotify,
            label: 'Spotify',
            sub: `${s.playing ? tr('mobile.devices.playing') : tr('mobile.devices.paused')} · ${s.track.title}${sp.device ? ' · ' + sp.device : ''}`,
            active: !!s.playing,
            trailing: s.playing ? h('span', { class: 'k-eq-wrap' }) : null,
            onclick: () => {
                // A song Kaona knows: its own « en cours », as any other song's.
                if (followed) { const pl = ctx.player(); if (pl && typeof pl.openFullscreen === 'function') pl.openFullscreen(); return; }
                devices.remote = sp; paintDevices(); openRemoteScreen();
            },
        };
    })()] : []), ...others.map((d) => {
        const s = d.state || {};
        const track = s.track;
        return {
            iconHtml: DEVICE_ICONS[d.kind] || DEVICE_ICONS.web,
            label: shortName(d.name),
            sub: track ? `${s.playing ? tr('mobile.devices.playing') : tr('mobile.devices.paused')} · ${track.title}${track.artist ? ' · ' + track.artist : ''}` : tr('mobile.devices.available'),
            active: !!s.playing,
            trailing: s.playing ? h('span', { class: 'k-eq-wrap' }) : null,
            onclick: async () => {
                // Playing here: the sound goes there. Already playing there: its controls.
                if (here && here.playing) {
                    await handOverTo(d);
                } else if (track) {
                    devices.remote = d;
                    devices.at = Date.now();
                    paintDevices();
                    openRemoteScreen();
                }
            },
        };
    })];
    // Remote control mode (spotify-app.js useDevice): where Spotify's songs play. Only when Spotify plays for
    // this account (the administrator account: spotify-admin.js); the list is asked for once the row is touched.
    const sa = devices.spotify;
    if (sa && sa.ready && typeof sa.devices === 'function') {
        const chosen = sa.target;
        items.push({
            iconHtml: chosen ? spotifyDeviceIcon(chosen.type) : DEVICE_ICONS.spotify,
            label: tr('mobile.devices.spotifyConnect'),
            sub: chosen ? tr('mobile.devices.spotifyOn', { name: chosen.name }) : tr('mobile.devices.spotifyPick'),
            active: !!chosen,
            onclick: () => setTimeout(spotifyConnectSheet, 260),
        });
    }
    // A friend's listening link (together.js join): pasted here.
    const tg = ctx.together;
    if (tg && typeof tg.join === 'function' && !(tg.status && tg.status.role === 'guest')) items.push({ icon: '⇆', label: tr('mobile.together.join'), sub: tr('mobile.together.joinSub'), onclick: () => setTimeout(joinLinkSheet, 260) });
    // Jam Kaona (jam-view.js), on a computer: its screen, the QR code to scan and the queue the friends fill.
    if (typeof ctx.openJam === 'function') items.push({ iconHtml: DEVICE_ICONS.jam, label: tr('jam.title'), sub: tr('jam.menuSub'), onclick: () => setTimeout(ctx.openJam, 260) });
    openActionSheet({
        cover: null, title: tr('mobile.devices.sheetTitle'), className: 'asheet--devices',
        items,
        footer: { label: tr('mobile.devices.all'), onclick: () => ctx.go('/devices') },
    });
    // The bars of a device that plays.
    document.querySelectorAll('.asheet--devices .k-eq-wrap').forEach((el) => { el.innerHTML = EQ; });
}

// « Spotify Connect »: this phone's Spotify app, or a Connect device awake now (a computer, a speaker). The one
// touched plays Spotify's songs from then on, driven from here by Spotify's Web API: the Spotify app is never
// brought forward (spotify-app.js useDevice).
async function spotifyConnectSheet() {
    const sa = devices.spotify;
    if (!sa) return;
    let list;
    try { list = await sa.devices(); } catch (e) { ctx.toast(tr('mobile.devices.spotifyError', { msg: e.message || e }), 4000); return; }
    const chosen = sa.target;
    const pick = async (id, name) => {
        try {
            await sa.useDevice(id);
            haptic();
            ctx.toast(tr('mobile.devices.spotifyOn', { name }));
        } catch (e) {
            ctx.toast(tr('mobile.devices.spotifyError', { msg: e.message || e }), 4000);
        }
        paintDevices();
    };
    const phoneName = tr('mobile.devices.spotifyPhone');
    const others = list.filter((d) => !d.phone && d.type !== 'Smartphone');
    const items = [{
        iconHtml: DEVICE_ICONS.mobile,
        label: phoneName,
        active: !chosen,
        onclick: () => { if (chosen) pick(null, phoneName); },
    }, ...others.map((d) => ({
        iconHtml: spotifyDeviceIcon(d.type),
        label: d.name,
        sub: d.restricted ? tr('mobile.devices.spotifyRestricted') : d.active ? tr('mobile.devices.playing') : tr('mobile.devices.available'),
        active: !!d.chosen,
        onclick: () => { if (!d.restricted && !d.chosen) pick(d.id, d.name); },
    }))];
    openActionSheet({
        cover: null, title: tr('mobile.devices.spotifyConnect'),
        sub: others.length ? '' : tr('mobile.devices.spotifyNone'),
        className: 'asheet--devices',
        items,
    });
}

// The link a friend sent, pasted: the guest's side starts (together.js join).
function joinLinkSheet() {
    const field = h('input', { type: 'url', class: 'join-link__field', placeholder: `${LINK_SCHEMES[0]}://ensemble/…`, autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', 'aria-label': tr('mobile.together.join') });
    const go = () => {
        const ok = ctx.together && ctx.together.join(field.value, { asked: true }); // pasted by the user: his own answer
        if (!ok) ctx.toast(tr('mobile.together.badLink'), 4000);
    };
    openActionSheet({
        cover: null, title: tr('mobile.together.join'), sub: tr('mobile.together.joinSub'), items: [],
        footer: { label: tr('mobile.together.joinBtn'), onclick: go },
    });
    const items = document.querySelector('.asheet-wrap:last-of-type .asheet__items');
    if (items) items.append(h('div', { class: 'join-link' }, field));
    setTimeout(() => { try { field.focus(); } catch { /* no focus */ } }, 300);
}

// ----- Remote control: the mini-player ---------------------------------------------
function paintRemoteMini() {
    const bar = document.getElementById('player-bar');
    if (!bar) return;
    const d = remoteShown();
    if (!devices.mini) {
        const m = h('div', { class: 'k-remote', hidden: true, role: 'button', tabindex: '0', 'aria-label': tr('mobile.remote.label') });
        m.addEventListener('click', (e) => { if (!e.target.closest('button')) { haptic(); openRemoteScreen(); } });
        bar.append(m);
        devices.mini = m;
    }
    const m = devices.mini;
    // The player draws its bar again (a new bar on Android): the panel goes back in it.
    if (m.parentNode !== bar) { bar.append(m); m.dataset.sig = ''; }
    bar.classList.toggle('has-remote', !!d);
    m.hidden = !d;
    if (!d) return;
    const s = d.state || {};
    const t = s.track || {};
    const sig = [d.id, t.ref, t.title, s.playing].join('|');
    if (m.dataset.sig !== sig) {
        m.dataset.sig = sig;
        const play = h('button', { type: 'button', class: 'k-remote__play', 'aria-label': s.playing ? tr('common.pause') : tr('common.play'), onclick: (e) => { e.stopPropagation(); command(d, s.playing ? 'pause' : 'play'); } });
        play.innerHTML = s.playing ? '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5.14v13.72a1 1 0 0 0 1.55.83l10.5-6.86a1 1 0 0 0 0-1.66L9.55 4.31A1 1 0 0 0 8 5.14z"/></svg>';
        const dev = h('span', { class: 'k-remote__dev' });
        dev.innerHTML = ICON.devices;
        dev.append(shortName(d.name));
        m.replaceChildren(
            art(thumb(t.cover || '', 120), { cls: 'k-remote__art', alt: '' }),
            h('span', { class: 'k-remote__txt' }, h('span', { class: 'k-remote__title' }, t.title || ''), dev),
            devicesButton(),
            play,
            h('span', { class: 'k-remote__prog' }, h('i')));
    }
    tickRemote();
}

// The progress moves between the device's reports (every 15 s, and at each change).
function tickRemote() {
    const d = remoteShown();
    const live = d && d.state && d.state.playing;
    if (d) {
        const s = d.state || {};
        const pct = s.durationMs ? Math.min(100, (remotePosition(d) / s.durationMs) * 100) : 0;
        const bar = devices.mini && devices.mini.querySelector('.k-remote__prog i');
        if (bar) bar.style.width = pct + '%';
        paintRemoteTime();
    }
    if (live && !devices.timer) devices.timer = setInterval(tickRemote, 500);
    if (!live && devices.timer) { clearInterval(devices.timer); devices.timer = null; }
}

// ----- Remote control: the « now playing » of the other device ------------------------
function openRemoteScreen() {
    const d = devices.remote;
    if (!d) return;
    if (!devices.screen) {
        const el = h('div', { class: 'k-rnp', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('mobile.remote.label') },
            h('img', { class: 'npfs__img k-rnp__src', alt: '', hidden: true }),
            h('div', { class: 'k-rnp__body' }));
        document.body.append(el);
        remoteBackdrop(el);
        // Pulled down to close, but not from the bar (a finger sliding on it, a little downwards).
        dragToDismiss(el, closeRemoteScreen, (s) => !(s.target && s.target.closest && s.target.closest('.k-rnp__seek')));
        devices.screen = el;
    }
    devices.screen.dataset.sig = '';
    paintRemoteScreen();
    requestAnimationFrame(() => devices.screen.classList.add('is-on'));
    document.addEventListener('keydown', onRemoteKey, true);
    if (!rnpFrame) rnpFrame = requestAnimationFrame(rnpLoop);
}
// The bar moves at every frame while the screen is open (Lucas, 22 Nov., Spotify on the iPhone: « pas fluide »;
// it stepped by whole seconds twice a second).
let rnpFrame = 0;
function rnpLoop() {
    rnpFrame = 0;
    const el = devices.screen;
    if (!el || !el.classList.contains('is-on') || !el.isConnected) return;
    if (!document.hidden) paintRemoteTime();
    rnpFrame = requestAnimationFrame(rnpLoop);
}
// A finger on a remote screen's bar (Lucas, 22 Nov.: « mon clic maintenu avec mon doigt n'est pas vraiment
// respecté et ça re-switch sur le passage de la lecture actuelle »): a touch does not focus a range on iOS, so
// the timer put the thumb back under the finger. Held from the touch to a second after it lets go (the place
// asked for is then the device's), the bar and the time follow the finger only.
function holdSeek(seek, onMove, onDone) {
    let after = 0;
    const hold = () => { clearTimeout(after); seek.dataset.held = '1'; };
    const letGo = () => {
        if (!seek.dataset.held) return;
        clearTimeout(after);
        after = setTimeout(() => { delete seek.dataset.held; }, 1200);
    };
    seek.addEventListener('pointerdown', hold);
    seek.addEventListener('touchstart', hold, { passive: true });
    seek.addEventListener('input', () => { hold(); onMove(Number(seek.value) || 0); });
    seek.addEventListener('change', () => { onDone(Number(seek.value) || 0); letGo(); });
    for (const ev of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) seek.addEventListener(ev, letGo, { passive: true });
}
const seekHeld = (seek) => !!(seek && seek.dataset.held);
function closeRemoteScreen() {
    document.removeEventListener('keydown', onRemoteKey, true);
    if (devices.screen) devices.screen.classList.remove('is-on');
}
// Échap closes it, as the player's own « en cours » (a sheet over it closes first).
function onRemoteKey(e) {
    if (e.key !== 'Escape' || openSheetEl) return;
    e.preventDefault();
    e.stopPropagation();
    closeRemoteScreen();
}
// The computer's full-screen button while its bar shows another device
// (remote-bar.js, host.openFullscreen): that device's « en cours », not
// the song this one played last.
export function openRemoteNowPlaying() {
    if (!devices.remote || !devices.remote.state || !devices.remote.state.track) return false;
    // A computer: the full-screen « now playing » itself, the other device's song in it
    // (Lucas, 6 nov.: the Mac opened the phone's remote screen instead).
    if (!phone.matches && !window.matchMedia('(pointer: coarse)').matches) openRemoteFull();
    else openRemoteScreen();
    return true;
}

// ----- The computer's full-screen « now playing », for another device ----------------
// The player's own screen (uppwind-music-player's .mp-npfs) shows this device's
// song; this one is built the same way (same markup, so the same look, the
// animated background, the cover leaning toward the pointer, the double
// clicks of app.js), and shows the device that plays: its song, its position,
// its buttons drive it (Kaona Connect). `k-npfs-remote` keeps the screen's
// add-ons (lyrics, similar songs) on the player's own.
const RF_ICON = {
    close: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>',
    shuffle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>',
    prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
    play: '<svg class="npfs__ic-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.14v13.72a1 1 0 0 0 1.55.83l10.5-6.86a1 1 0 0 0 0-1.66L9.55 4.31A1 1 0 0 0 8 5.14z"/></svg><svg class="npfs__ic-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
    next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
    repeat: '<svg class="npfs__ic-rp" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 23-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg><svg class="npfs__ic-rp1" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m17 1 4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="m7 23-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/></svg>',
};
const rf = { el: null, timer: null, seeking: false, untilt: null };

function buildRemoteFull() {
    const el = h('aside', { class: 'npfs mp-npfs np-transport np-desk k-npfs-remote', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('mobile.remote.label'), 'aria-hidden': 'true' });
    const btn = (cls, np, label, svg) => { const b = h('button', { type: 'button', class: cls, 'data-np': np, 'aria-label': label, title: label }); b.innerHTML = svg; return b; };
    const close = btn('npfs__close', 'close', tr('common.close'), RF_ICON.close);
    const img = h('img', { class: 'npfs__img', alt: '', draggable: 'false' });
    const seek = h('input', { type: 'range', class: 'npfs__seek', min: '0', max: '100', step: '0.1', value: '0', 'aria-label': 'Position' });
    el.append(
        h('div', { class: 'npfs__shade', 'aria-hidden': 'true' }),
        h('header', { class: 'npfs__top' }, h('span', { class: 'npfs__pill' }), h('div', { class: 'npfs__top-r' }, close)),
        h('div', { class: 'npfs__stage' },
            h('div', { class: 'npfs__art', 'data-empty': '1' }, img, h('div', { class: 'npfs__vinyl', 'aria-hidden': 'true' }, h('span'))),
            h('div', { class: 'npfs__meta' },
                h('div', { class: 'npd-ctx' }, h('span', { class: 'npd-ctx__k' }, tr('mobile.remote.playingOn')), h('span', { class: 'npd-ctx__t k-rf-where' })),
                h('h1', { class: 'npfs__title' }, '—'),
                h('div', { class: 'npfs__artist' }),
                h('span', { class: 'np-fmt', hidden: true }),
                h('div', { class: 'npfs__rel', hidden: true }),
                h('div', { class: 'npfs__prog' },
                    h('div', { class: 'npfs__bar' }, h('div', { class: 'npfs__fill' })),
                    seek,
                    h('div', { class: 'npfs__times' }, h('span', { class: 'npfs__t0' }, '0:00'), h('span', { class: 'npfs__t1' }, '0:00'))),
                h('div', { class: 'npfs__ctl' },
                    btn('npfs__step npfs__modebtn', 'shuffle', tr('common.shuffle'), RF_ICON.shuffle),
                    btn('npfs__step', 'prev', tr('common.previous'), RF_ICON.prev),
                    btn('npfs__play', 'play', tr('common.play'), RF_ICON.play),
                    btn('npfs__step', 'next', tr('common.next'), RF_ICON.next),
                    btn('npfs__step npfs__modebtn', 'repeat', tr('mobile.remote.repeat'), RF_ICON.repeat)))));
    document.body.append(el);
    const d = () => devices.remote;
    close.addEventListener('click', closeRemoteFull);
    el.querySelector('[data-np="play"]').addEventListener('click', () => { const r = d(); if (r) command(r, r.state && r.state.playing ? 'pause' : 'play'); });
    el.querySelector('[data-np="prev"]').addEventListener('click', () => { const r = d(); if (r) command(r, 'prev'); });
    el.querySelector('[data-np="next"]').addEventListener('click', () => { const r = d(); if (r) command(r, 'next'); });
    el.querySelector('[data-np="shuffle"]').addEventListener('click', () => { const r = d(); if (r && r.state) command(r, 'shuffle', { value: !r.state.shuffle }); });
    el.querySelector('[data-np="repeat"]').addEventListener('click', () => {
        const r = d();
        if (!r || !r.state) return;
        const order = ['off', 'all', 'one'];
        command(r, 'repeat', { mode: order[(order.indexOf(r.state.repeat || 'off') + 1) % 3] });
    });
    seek.addEventListener('input', () => { rf.seeking = true; paintRemoteFullTime(Number(seek.value) * 1000); });
    seek.addEventListener('change', () => {
        rf.seeking = false;
        const r = d();
        if (r) command(r, 'seek', { seconds: Number(seek.value) || 0 });
    });
    // The animated background, as on the player's screen (it reads the cover and is-on from here).
    const handle = attachBackdrop(el);
    applyBackdrop(el, handle);
    window.addEventListener(NPBG_EVENT, () => applyBackdrop(el, handle));
    rf.untilt = attachTilt(el.querySelector('.npfs__art'), el);
    return el;
}

function openRemoteFull() {
    if (!rf.el) rf.el = buildRemoteFull();
    rf.el.dataset.sig = '';
    paintRemoteFull();
    rf.el.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => rf.el.classList.add('is-on'));
    window.addEventListener('keydown', onRemoteFullKey, true);
    clearInterval(rf.timer);
    rf.timer = setInterval(() => paintRemoteFullTime(), 500);
}

function closeRemoteFull() {
    if (!rf.el) return;
    window.removeEventListener('keydown', onRemoteFullKey, true);
    clearInterval(rf.timer);
    rf.timer = null;
    rf.el.classList.remove('is-on');
    rf.el.setAttribute('aria-hidden', 'true');
}

// Échap closes it, as the player's own (a sheet over it closes first).
function onRemoteFullKey(e) {
    if (e.key !== 'Escape' || openSheetEl || !rf.el || !rf.el.classList.contains('is-on')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeRemoteFull();
}

function paintRemoteFull() {
    const el = rf.el;
    if (!el || (!el.classList.contains('is-on') && el.dataset.sig)) return;
    const d = devices.remote;
    if (!d || !d.state || !d.state.track) { closeRemoteFull(); return; }
    const s = d.state;
    const t = s.track;
    // The same song here (the same server): its own cover, album and quality.
    const lib = ctx && ctx.library;
    const localId = t.ref && lib && typeof lib.idFromRef === 'function' ? lib.idFromRef(t.ref) : null;
    const local = localId && typeof lib.getTrackSync === 'function' ? lib.getTrackSync(localId) : null;
    el.classList.toggle('is-playing', !!s.playing);
    const sh = el.querySelector('[data-np="shuffle"]');
    sh.classList.toggle('is-on', !!s.shuffle);
    sh.setAttribute('aria-pressed', s.shuffle ? 'true' : 'false');
    const rp = el.querySelector('[data-np="repeat"]');
    rp.classList.toggle('is-on', !!s.repeat && s.repeat !== 'off');
    rp.classList.toggle('is-one', s.repeat === 'one');
    rp.setAttribute('aria-pressed', s.repeat && s.repeat !== 'off' ? 'true' : 'false');
    const play = el.querySelector('[data-np="play"]');
    play.setAttribute('aria-label', s.playing ? tr('common.pause') : tr('common.play'));
    const sig = [d.id, t.ref, t.title, t.cover].join('|');
    if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.querySelector('.k-rf-where').textContent = shortName(d.name);
        el.querySelector('.npfs__title').textContent = t.title || '—';
        el.querySelector('.npfs__artist').textContent = t.artist || '';
        const album = t.album || (local && local.album) || '';
        const rel = el.querySelector('.npfs__rel');
        rel.textContent = album;
        rel.hidden = !album;
        const cover = (local && local.cover) || t.cover || '';
        const img = el.querySelector('.npfs__img');
        const box = el.querySelector('.npfs__art');
        if (cover) {
            img.onload = () => { box.dataset.empty = '0'; };
            img.onerror = () => { box.dataset.empty = '1'; };
            if (img.getAttribute('src') !== cover) img.src = cover;
        } else { img.removeAttribute('src'); box.dataset.empty = '1'; }
        // The quality of the same file here, when this device knows it (the engine there does not say).
        const pill = el.querySelector('.np-fmt');
        paintPill(pill, local ? qualityBadge(local, {}) : null, local ? qualityTitle(local) : '');
    }
    paintRemoteFullTime();
}

function paintRemoteFullTime(atMs = null) {
    const el = rf.el;
    const d = devices.remote;
    if (!el || !d || !d.state || !el.classList.contains('is-on') && atMs == null) return;
    const dur = d.state.durationMs || 0;
    const pos = atMs != null ? atMs : remotePosition(d);
    el.querySelector('.npfs__prog').hidden = !(dur > 0);
    if (!(dur > 0)) return;
    el.querySelector('.npfs__fill').style.transform = `scaleX(${Math.max(0, Math.min(1, pos / dur)).toFixed(4)})`;
    el.querySelector('.npfs__t0').textContent = clock(pos);
    el.querySelector('.npfs__t1').textContent = clock(dur);
    const seek = el.querySelector('.npfs__seek');
    seek.max = String(Math.round(dur / 1000));
    if (!rf.seeking) seek.value = String(Math.round(pos / 1000));
}

function paintRemoteScreen() {
    const el = devices.screen;
    if (!el || !el.classList.contains('is-on') && el.dataset.sig) return;
    const d = devices.remote;
    if (!d || !d.state || !d.state.track) { closeRemoteScreen(); return; }
    const s = d.state;
    const t = s.track;
    // Spotify too (Lucas, 18 Nov.: « les contrôles du Kaolu Player »): shuffle, repeat, the heart, « À suivre ».
    const full = true;
    const ups = Array.isArray(s.upNext) ? s.upNext : [];
    const sig = [d.id, t.ref, t.title, s.playing, s.shuffle, s.repeat, s.liked, ups.map((u) => u.ref).join(',')].join('|');
    // Not built again under a finger on the bar: it would take the bar from under it.
    if (el.dataset.sig === sig || seekHeld(el.querySelector('.k-rnp__seek'))) { paintRemoteTime(); return; }
    el.dataset.sig = sig;
    const close = h('button', { type: 'button', class: 'k-rnp__close', 'aria-label': tr('common.close'), onclick: closeRemoteScreen });
    close.innerHTML = ICON.chevron;
    const btn = (label, svg, onclick, cls = '') => {
        const b = h('button', { type: 'button', class: 'k-rnp__btn ' + cls, 'aria-label': label, onclick });
        b.innerHTML = svg;
        return b;
    };
    const seek = h('input', { type: 'range', class: 'k-rnp__seek', min: '0', max: String(Math.max(1, Math.round((s.durationMs || 0) / 1000))), step: '1', 'aria-label': 'Position' });
    holdSeek(seek, (sec) => paintRemoteTime(sec * 1000), (sec) => command(d, 'seek', { seconds: sec }));
    const dev = devicesButton();
    dev.classList.add('k-rnp__devices');
    // The Living Cover reads this cover and is-playing (np-backdrop.js), as on this device's own screen.
    const src = el.querySelector('.k-rnp__src');
    const cover = t.cover ? thumb(t.cover, 600) : '';
    if (src && src.getAttribute('src') !== cover) { if (cover) src.setAttribute('src', cover); else src.removeAttribute('src'); }
    el.classList.toggle('is-playing', !!s.playing);
    el.querySelector('.k-rnp__body').replaceChildren(
        h('div', { class: 'k-rnp__bg', style: { backgroundImage: cssUrl(t.cover) } }),
        h('div', { class: 'k-rnp__top' }, close,
            h('div', { class: 'k-rnp__ctx' }, h('span', null, tr('mobile.remote.playingOn')), h('strong', null, shortName(d.name))),
            h('span')),
        h('div', { class: 'k-rnp__stage' },
            art(thumb(t.cover || '', 600), { cls: 'k-rnp__art', alt: '' }),
            h('div', { class: 'k-rnp__title' }, t.title || ''),
            h('div', { class: 'k-rnp__artist' }, t.artist || ''),
            h('div', { class: 'k-rnp__prog' }, seek, h('div', { class: 'k-rnp__times' }, h('span', { class: 'k-rnp__t0' }, '0:00'), h('span', null, clock(s.durationMs || 0)))),
            h('div', { class: 'k-rnp__ctl' + (full ? ' k-rnp__ctl--full' : '') },
                full ? btn(tr('mobile.remote.shuffle'), RNP_SVG.shuffle, () => command(d, 'shuffle', { value: !s.shuffle }), 'is-side' + (s.shuffle ? ' is-on' : '')) : null,
                btn(tr('common.previous'), '<svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>', () => command(d, 'prev')),
                btn(s.playing ? tr('common.pause') : tr('common.play'), s.playing
                    ? '<svg viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>'
                    : '<svg viewBox="0 0 24 24"><path d="M8 5.14v13.72a1 1 0 0 0 1.55.83l10.5-6.86a1 1 0 0 0 0-1.66L9.55 4.31A1 1 0 0 0 8 5.14z"/></svg>',
                () => command(d, s.playing ? 'pause' : 'play'), 'is-play'),
                btn(tr('common.next'), '<svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>', () => command(d, 'next')),
                full ? btn(tr('mobile.remote.repeat'), s.repeat === 'one' ? RNP_SVG.repeatOne : RNP_SVG.repeat, () => command(d, 'repeat', { mode: s.repeat === 'all' ? 'one' : s.repeat === 'one' ? 'off' : 'all' }), 'is-side' + (s.repeat === 'all' || s.repeat === 'one' ? ' is-on' : '')) : null),
            h('div', { class: 'k-rnp__bottom' },
                h('button', { type: 'button', class: 'k-rnp__where', onclick: (e) => { e.stopPropagation(); haptic(); devicesSheet(); } }, dev, shortName(d.name)),
                h('span', { class: 'k-rnp__acts' },
                    full && typeof s.liked === 'boolean' ? btn(tr('mobile.remote.like'), ICON.heart, () => command(d, 'like', { value: !s.liked }), 'is-small k-rnp__like' + (s.liked ? ' is-on' : '')) : null,
                    full ? btn(tr('mobile.upnext.title'), ICON.queue, () => remoteQueueSheet(d), 'is-small k-rnp__queue') : null))));
    paintRemoteTime();
}

// Shuffle and repeat of the other device (Lucas, 5 nov.: the queue's tools
// were missing when the iPhone drives the computer).
const RNP_SVG = {
    shuffle: '<svg viewBox="0 0 24 24" class="is-line"><path d="M3 7h3.5c2 0 3.2 1 4.3 2.6l2.4 3.8c1.1 1.6 2.3 2.6 4.3 2.6H21M3 17h3.5c1.4 0 2.4-.5 3.2-1.3M14.3 8.3c.8-.8 1.8-1.3 3.2-1.3H21M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/></svg>',
    repeat: '<svg viewBox="0 0 24 24" class="is-line"><path d="M4 11V9.5A2.5 2.5 0 0 1 6.5 7H20M17 4l3 3-3 3M20 13v1.5a2.5 2.5 0 0 1-2.5 2.5H4M7 20l-3-3 3-3"/></svg>',
    repeatOne: '<svg viewBox="0 0 24 24" class="is-line"><path d="M4 11V9.5A2.5 2.5 0 0 1 6.5 7H20M17 4l3 3-3 3M20 13v1.5a2.5 2.5 0 0 1-2.5 2.5H4M7 20l-3-3 3-3"/><path d="M11.2 10.6 12.6 9.8v5" stroke-width="1.8"/></svg>',
};

// « À suivre » of the other device: its next songs (connect.js upNext); a tap
// goes there by as many « suivant » as needed, the queue stays as it is.
let skipping = false;
function remoteQueueSheet(d) {
    const s = d.state || {};
    const ups = Array.isArray(s.upNext) ? s.upNext : [];
    const esc = (u) => String(u).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    const items = ups.map((u, i) => ({
        iconHtml: u.cover ? `<img src="${esc(thumb(u.cover, 80))}" alt="" loading="lazy" decoding="async">` : ICON.queue,
        label: u.title || '?', sub: u.artist || '',
        onclick: () => skipTo(d, i, u),
    }));
    if (!items.length) items.push({ icon: '·', label: tr('mobile.remote.queueEmpty'), readonly: true });
    openActionSheet({ cover: null, title: tr('mobile.upnext.title'), className: 'asheet--rqueue', items });
}
async function skipTo(d, i, u) {
    if (skipping) return;
    skipping = true;
    ctx.toast(tr('mobile.remote.skipping', { title: u.title || '?' }));
    // Spotify: straight there, the rest of the list after it.
    if (d.kind === 'spotify') {
        try { await devices.spotify.command('jump', { ref: u.ref }); haptic(); } catch (e) { ctx.toast(tr('mobile.devices.spotifyError', { msg: e.message || e }), 4000); } finally { skipping = false; }
        return;
    }
    try {
        for (let k = 0; k <= i; k++) {
            await devices.connect.send(d.id, 'next');
            if (k < i) await sleepMs(350);
        }
        haptic();
    } catch (e) {
        ctx.toast(tr('mobile.devices.connectError', { msg: e.message || e }), 4000);
    } finally { skipping = false; }
}

// The animated background of the remote screen (Lucas, 5 nov.: the Living
// Cover did not follow when another device played): the same setting as
// this device's « en cours », without the music's levels (nothing plays here).
function remoteBackdrop(el) {
    try {
        const handle = attachBackdrop(el);
        const apply = () => { const s = readBackdrop(); el.style.setProperty('--npbg-opacity', String(s.opacity)); handle.configure(s); };
        apply();
        window.addEventListener(NPBG_EVENT, apply);
    } catch { /* the blurred cover stays */ }
}

function paintRemoteTime(atMs = null) {
    const el = devices.screen;
    const d = devices.remote;
    if (!el || !d || !d.state) return;
    const seek = el.querySelector('.k-rnp__seek');
    const held = seekHeld(seek);
    // Under the finger: where it is (atMs, or the bar's value), never the device's report.
    const pos = atMs != null ? atMs : held ? (Number(seek.value) || 0) * 1000 : remotePosition(d);
    const t0 = el.querySelector('.k-rnp__t0');
    const txt = clock(pos);
    if (t0 && t0.textContent !== txt) t0.textContent = txt;
    if (!seek) return;
    if (!held) seek.value = String(Math.round(pos / 1000));
    const max = Number(seek.max) || 1;
    seek.style.setProperty('--p', `${Math.min(100, (pos / 1000 / max) * 100).toFixed(2)}%`);
}

export function setupDevices({ connect, kind = 'mobile' }) {
    devices.connect = connect;
    devices.kind = kind;
    // In the mini-player, just left of the heart.
    const acts = document.querySelector('#player-bar .mu-np__acts');
    if (acts && !acts.querySelector('.k-devices')) acts.prepend(devicesButton());
    connect.watch((others, at) => {
        devices.at = at || Date.now();
        const settling = devices.settling && devices.settling.until > Date.now() ? devices.settling.id : null;
        const playing = others.filter((x) => x.id !== settling && x.state && x.state.playing && x.state.track).sort((a, b) => (a.ageMs || 0) - (b.ageMs || 0))[0];
        // A device paused there stays the one shown until another plays.
        const prev = devices.connectRemote;
        const same = prev && prev.id !== settling && others.find((x) => x.id === prev.id && x.state && x.state.track);
        devices.connectRemote = playing || same || null;
        pickRemote();
        // What the others report, in the log, at each change only.
        const sig = others.map((x) => `${x.name}:${x.state && x.state.playing ? 'lecture' : 'pause'}:${(x.state && x.state.track && x.state.track.title) || '-'}`).join(' ; ');
        if (sig !== devices.lastSig) { devices.lastSig = sig; clog('appareils : ' + (sig || 'aucun autre')); }
        paintDevices();
    });
    // This device starts or stops: the mini-player shows it again, or the other one.
    const p = ctx && ctx.player();
    if (p && typeof p.on === 'function') p.on(() => paintRemoteMini());
}

// Spotify (spotify-app.js): this phone's Spotify app plays, Kaona drives it. A song Kaona knows shows in
// the player's own mini-player and « en cours »; a playlist Kaona does not have, like another device: the
// mini-player and « en cours » of remote control.
export function setupSpotifyRemote(sp) {
    devices.spotify = sp;
    sp.watch((d) => {
        const was = devices.sp;
        devices.sp = d;
        pickRemote();
        paintDevices();
        // A song Kaona knows: the player's own screens follow Spotify's state (its clock, spotify-app.js
        // transport()). The player hears nothing of Spotify's reports: its bar and « en cours » are painted again.
        if (spotifyFollowed()) {
            if (devices.screen && devices.screen.classList.contains('is-on')) closeRemoteScreen();
            const p = ctx && ctx.player();
            // Not forced: painted anew, the cover would slide in at each report of the same song.
            if (p && typeof p.paintBar === 'function') p.paintBar();
            syncNowPlaying();
            return;
        }
        // Spotify takes over while Kaona's own screen is open and the song is not Kaona's (a playlist that
        // is not the user's): Spotify's remote screen instead of Kaona's last song, paused.
        if (d && !was && document.querySelector('.mp-npfs.is-on')) {
            const p = ctx && ctx.player();
            if (p && typeof p.closeFullscreen === 'function') p.closeFullscreen();
            openRemoteScreen();
        }
    });
}

// The animated background (np-backdrop.js, the site's): the setting chosen in
// its picker (np-backdrop-panel.js, np-backdrop-settings.js), drawn under the
// screen. The picker takes the place of the player's own
// panel (the gear, or ⋯ › « Fond animé » on the phone).
function applyBackdrop(root, handle) {
    const s = readBackdrop();
    root.style.setProperty('--npbg-opacity', String(s.opacity));
    // The phone's look (mobile.css, a phone's layout only): .np-full, the cover edge to edge at the top melting
    // into the background; .np-glow, the card lighting the screen; .np-clear, the texts on glass.
    root.classList.toggle('np-full', s.look === 'melt');
    root.classList.toggle('np-glow', s.look === 'glow');
    root.classList.toggle('np-clear', s.look === 'clear');
    handle.configure(s);
    meterFor(root);
}
// The engine measures the music (KaonaMeter) only while the screen is open
// and the background follows it: no work for nothing the rest of the time.
let meterOn = false;
const stillQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
function meterFor(root) {
    if (!ctx || typeof ctx.meter !== 'function') return;
    const s = readBackdrop();
    const moved = s.pulse || s.light || s.warp;
    const still = !!(stillQuery && stillQuery.matches); // one still frame: nothing follows the music
    const want = root.classList.contains('is-on') && s.react && moved && !still && !document.hidden;
    if (want === meterOn) return;
    meterOn = want;
    ctx.meter(want);
}
function backdrop(root) {
    const handle = attachBackdrop(root);
    window.__kaonaLevel = (bass, level) => handle.setLevel(bass, level);
    applyBackdrop(root, handle);
    window.addEventListener(NPBG_EVENT, () => applyBackdrop(root, handle));
    new MutationObserver(() => meterFor(root)).observe(root, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', () => meterFor(root));
    stillQuery?.addEventListener?.('change', () => meterFor(root));
    const set = root.querySelector('.npfs__set');
    if (!set) return;
    // Built again in a new language, as the rest of the screen is relabelled.
    const levels = !!(ctx && typeof ctx.meter === 'function');
    let panel = backdropPanel({ levels });
    set.append(panel);
    onLangChange(() => {
        const next = backdropPanel({ levels });
        panel.replaceWith(next);
        panel = next;
    });
}
export const backdropLevels = () => !!(ctx && typeof ctx.meter === 'function');

// iOS can send the audio to an AirPlay speaker from the page itself: WebKit's
// picker opens on the playing <audio>. The button sits where the volume slider
// was (iOS ignores a page's volume). Android has the system's output picker
// instead (Bluetooth, speakers, the car), opened by the host (ctx.outputs).
// The Cast device Kaona plays on (Android), told by the phone: window.__kaonaCast.
let castName = null;
const castButtons = new Set();
if (typeof window !== 'undefined') {
    window.__kaonaCast = (name) => {
        castName = name || null;
        for (const paint of castButtons) paint();
        if (ctx && ctx.toast) ctx.toast(castName ? tr('mobile.cast.on', { name: castName }) : tr('mobile.cast.phone'));
    };
}

function addAirPlay(root) {
    const slot = root.querySelector('.npfs__volw') || root.querySelector('.npfs__top-r');
    if (!slot) return;
    if (!('WebKitPlaybackTargetAvailabilityEvent' in window)) {
        if (!ctx || typeof ctx.outputs !== 'function' || slot.querySelector('.npfs__airplay')) return;
        const out = h('button', { type: 'button', class: 'npfs__airplay', 'aria-label': tr('mobile.output.label'), title: tr('mobile.output.label') });
        out.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2.5" width="12" height="19" rx="2.5"/><circle cx="12" cy="14.5" r="3"/><circle cx="12" cy="7" r="1"/></svg>';
        out.addEventListener('click', (e) => { e.stopPropagation(); haptic(); ctx.outputs(); });
        // Android: violet while Kaona plays on a Cast device (KaonaCast.kt).
        const paint = () => {
            if (castButtons.has(paint) && !out.isConnected && out.dataset.shown) { castButtons.delete(paint); return; }
            out.dataset.shown = '1';
            out.classList.toggle('is-casting', !!castName);
            out.title = castName ? tr('mobile.output.on', { name: castName }) : tr('mobile.output.label');
            out.setAttribute('aria-label', out.title);
        };
        castButtons.add(paint);
        paint();
        slot.append(out);
        return;
    }
    const btn = h('button', { type: 'button', class: 'npfs__airplay', 'aria-label': 'AirPlay', title: 'AirPlay' });
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1"/><path d="m12 15 5 6H7z"/></svg>';
    btn.addEventListener('click', (e) => {
        e.stopPropagation();
        // The iPhone's own engine plays (KaonaAudio.swift): the system's picker, by it.
        if (ctx && typeof ctx.routePicker === 'function') { haptic(); ctx.routePicker(); return; }
        const p = ctx && ctx.player();
        const audio = (p && p._audio) || [...document.querySelectorAll('audio')].find((a) => !a.paused) || document.querySelector('audio');
        if (audio && typeof audio.webkitShowPlaybackTargetPicker === 'function') audio.webkitShowPlaybackTargetPicker();
        else if (ctx) ctx.toast(tr('mobile.airplay.unavailable'));
    });
    slot.append(btn);
}

// ----- Back from the left edge, pull to refresh -----------------------------------

// The screen follows the finger and the one under it (kept by app.js,
// peekBack) comes in from a third of the way, darkened, as in an iOS app
// (Lucas, 7 nov.: « premium »). Let go past a third of the width, or with a
// flick, it goes back; otherwise both return. The drag starts after 10 px
// (Apple's hysteresis), the end follows the finger's speed, no bounce
// (gesture.js, 8 nov.).
let edge = null;
function setupEdgeBack() {
    const main = document.querySelector('.kaona__main');
    if (!main) return;
    function begin() {
        const r = main.getBoundingClientRect();
        const peek = ctx.peekBack ? ctx.peekBack() : null;
        const page = h('div', { class: 'edge-under__page' });
        page.style.padding = getComputedStyle(main).padding;
        if (peek && peek.el) { page.append(peek.el); page.style.transform = `translateY(${-peek.scroll}px)`; }
        const shade = h('div', { class: 'edge-under__shade' });
        const layer = h('div', { class: 'edge-under', 'aria-hidden': 'true' }, page, shade);
        layer.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
        main.parentNode.insertBefore(layer, main);
        main.classList.add('is-edge-drag');
        return { w: r.width || window.innerWidth, layer, shade, title: document.querySelector('.kaona__top .top-title'), pts: [] };
    }
    // What each part shows at `x`: all linear in x, so one curve moves them.
    function frame(g, x) {
        const p = Math.max(0, Math.min(1, x / g.w));
        // The screen under shows only in the strip the moving one uncovers
        // (both are see-through now, over the app's gradient and living
        // cover): its own x runs from -shift, so it is cut `w - x - shift`
        // from its right edge.
        const shift = (1 - p) * g.w * 0.3;
        const clip = `inset(0px ${Math.max(0, g.w - p * g.w - shift).toFixed(1)}px 0px 0px)`;
        return { layer: translate('x', -shift), clip, shade: String(0.16 * (1 - p)), title: String(1 - p) };
    }
    function paint(g, x) {
        const f = frame(g, x);
        main.style.transform = translate('x', x);
        g.layer.style.transform = f.layer;
        g.layer.style.clipPath = f.clip;
        g.layer.style.webkitClipPath = f.clip;
        g.shade.style.opacity = f.shade;
        if (g.title) g.title.style.opacity = f.title;
    }
    function cleanup(g) {
        main.style.transition = 'none';
        main.style.transform = '';
        main.classList.remove('is-edge-drag');
        if (g.title) { g.title.style.transition = ''; g.title.style.opacity = ''; }
        g.layer.remove(); // a kept screen still in it goes back to app.js's keeping
        requestAnimationFrame(() => { main.style.transition = ''; });
        if (edge === g) edge = null;
    }
    // The end, at the finger's speed (gesture.js): the screen leads, the one
    // under, its shade and the title follow on the same curve and timing.
    function settle(g, back, x, v) {
        const to = back ? g.w : 0;
        const done = () => {
            if (!back) { cleanup(g); return; }
            // app.js shows the screen under (the same element, now in main) and
            // says so: everything is put back in that same frame, no flash.
            let over = false;
            const finish = () => { if (over) return; over = true; window.removeEventListener('kaona:page', finish); cleanup(g); };
            window.addEventListener('kaona:page', finish);
            setTimeout(finish, 1600);
            ctx.back({ gesture: true });
        };
        for (const el of [main, g.layer, g.shade, g.title]) if (el) el.style.transition = 'none';
        const a = frame(g, x);
        const b = frame(g, to);
        paint(g, to);
        const m = motion(x, to, v, { overshoot: false });
        if (m.duration && typeof g.layer.animate === 'function') {
            g.layer.animate([{ transform: a.layer, clipPath: a.clip }, { transform: b.layer, clipPath: b.clip }], m);
            g.shade.animate([{ opacity: a.shade }, { opacity: b.shade }], m);
            if (g.title) g.title.animate([{ opacity: a.title }, { opacity: b.title }], m);
        }
        animateTo(main, { from: x, to, velocity: v, axis: 'x', overshoot: false, onDone: done });
    }
    track(document, {
        start: (s) => {
            if (edge || !phone.matches || s.x > 22 || openSheetEl || document.querySelector('.mp-npfs.is-on, .k-rnp.is-on')) return false;
            // « Swipes du jour »: its card keeps its sideways drags (swipe-view.js).
            if (s.target && s.target.closest && s.target.closest('.sw-card')) return false;
            if (document.getElementById('kaona').classList.contains('is-menu-open')) return false;
            if (ctx.canBack && !ctx.canBack()) return false;
        },
        move: (s) => {
            if (!s.data) {
                if (s.dx < 10 || Math.abs(s.dx) < Math.abs(s.dy) * 1.3) return Math.abs(s.dy) > 14 ? false : undefined;
                s.data = edge = begin();
            }
            const g = s.data;
            sample(g.pts, s.dx, performance.now());
            paint(g, Math.max(0, s.dx - HYSTERESIS));
        },
        end: (s, cancelled) => {
            const g = s.data;
            if (!g) return;
            const v = velocityOf(g.pts, performance.now()); // px per ms, the last 80 ms
            const x = Math.max(0, s.dx - HYSTERESIS);
            const back = !cancelled && v > -0.2 && (x > g.w * 0.33 || (v > FLICK && x > 24));
            if (back) { haptic('light'); swallowNextClick(); }
            settle(g, back, x, v);
        },
    });
}

// ----- Press feedback -----------------------------------------------------------------
// What a finger presses answers, as in a native app (Lucas, 7 nov.: « premium »):
// after 60 ms without moving (a scroll that starts is not a press) a card
// shrinks a little, a row lights up; let go, it comes back. A quick tap still
// flashes it. (:active alone lit every row a scroll started on.)
const PRESSABLE = '.row:not(.row--head), .card, .shelf, .tile, .genre, .d2-card, .chip, .btn, .tab, .asheet__item, .account__item, .np-upnext__item, .k-rnp__btn, .back-btn, .orb-btn, .k-devices, .row__more, .row__like';
function setupPress() {
    if (!coarse.matches) return;
    let el = null;
    let timer = 0;
    let lit = false;
    let x0 = 0;
    let y0 = 0;
    const release = (tap) => {
        clearTimeout(timer);
        const was = el;
        el = null;
        if (!was) return;
        if (tap && !lit) { was.classList.add('is-pressed'); setTimeout(() => was.classList.remove('is-pressed'), 110); }
        else was.classList.remove('is-pressed');
        lit = false;
    };
    const opts = { passive: true, capture: true };
    document.addEventListener('touchstart', (e) => {
        release(false);
        if (e.touches.length !== 1 || !e.target.closest) return;
        const t = e.target.closest(PRESSABLE);
        if (!t || t.disabled || t.classList.contains('row--off') || t.getAttribute('aria-disabled') === 'true') return;
        el = t;
        x0 = e.touches[0].clientX;
        y0 = e.touches[0].clientY;
        timer = setTimeout(() => { if (el) { el.classList.add('is-pressed'); lit = true; } }, 60);
    }, opts);
    document.addEventListener('touchmove', (e) => {
        if (!el) return;
        const p = e.touches[0];
        if (Math.abs(p.clientX - x0) > 8 || Math.abs(p.clientY - y0) > 8) release(false);
    }, opts);
    document.addEventListener('touchend', () => release(true), opts);
    document.addEventListener('touchcancel', () => release(false), opts);
    document.addEventListener('scroll', () => release(false), opts);
}

function setupPullToRefresh(main) {
    const ind = h('div', { class: 'ptr', 'aria-hidden': 'true' }, h('span', { class: 'ptr__spin' }));
    main.prepend(ind);
    let busy = false;
    track(main, {
        start: (s) => {
            if (!phone.matches || busy || main.scrollTop > 0 || !ctx.refresh) return false;
            if (s.target.closest('.row__grip, input, .grid--carousel, .chips, .neighbours, .sw-card')) return false;
        },
        move: (s) => {
            if (s.dy <= 0 || main.scrollTop > 0) { ind.style.height = '0px'; return; }
            const pull = Math.min(90, s.dy * 0.5);
            ind.style.transition = 'none';
            ind.style.height = pull + 'px';
            ind.classList.toggle('is-armed', pull > 60);
        },
        end: async (s) => {
            ind.style.transition = '';
            if (s.dy * 0.5 > 60 && main.scrollTop <= 0) {
                busy = true;
                haptic();
                ind.classList.add('is-busy');
                ind.style.height = '48px';
                try { await ctx.refresh(); } catch (e) { ctx.toast(tr('mobile.refresh.error', { msg: e.message || e })); }
                busy = false;
                ind.classList.remove('is-busy', 'is-armed');
            }
            ind.style.height = '0px';
        },
    });
    // The views replace main's children; the indicator stays the first one.
    new MutationObserver(() => { if (main.firstChild !== ind) main.prepend(ind); }).observe(main, { childList: true });
}

// ----- Android's back button ------------------------------------------------------

// MainActivity.kt calls window.kaonaBack(): close what is open on top (a sheet,
// a dialog, the drawer, the lyrics, the "now playing" screen), else go back a
// screen. false when nothing is left: the app goes behind, the music plays on.
function systemBack() {
    if (openSheetEl) { closeActionSheet(); return true; }
    if (closeSetSheet()) return true;
    if (picking() && !document.querySelector('dialog.sheet, .mp-npfs.is-on')) return stopPicking();
    const dlg = document.querySelector('dialog.sheet');
    if (dlg) { try { dlg.close(); } catch { /* closed */ } dlg.remove(); return true; }
    const root = document.getElementById('kaona');
    if (root && root.classList.contains('is-menu-open')) { root.classList.remove('is-menu-open'); return true; }
    const screen = document.querySelector('.mp-npfs.is-on');
    if (screen) {
        // The lyrics panel closes on Escape (lyrics-panel.js).
        if (screen.classList.contains('has-lyrics')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        else { const p = ctx.player(); if (p) p.closeFullscreen(); }
        return true;
    }
    return ctx.systemBack ? !!ctx.systemBack() : false;
}

// ----- Setup --------------------------------------------------------------------

function noZoom() {
    for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}

// The mini-player's height for what floats above it (mobile.css --k-mini-h): it grows with a Spotify song's logo.
function measureMini(bar) {
    if (!bar || typeof ResizeObserver !== 'function') return;
    let last = 0;
    new ResizeObserver(() => {
        const height = Math.ceil(bar.getBoundingClientRect().height);
        if (!height || height === last) return; // 0: hidden, nothing is loaded
        last = height;
        document.documentElement.style.setProperty('--k-mini-h', height + 'px');
    }).observe(bar);
}

// What the right panel ends above on a phone (profile.css --k-foot-h): the player bar, the tabs under it, or the tabs
// alone while nothing is loaded. Taken from their own places, whatever the browser's address bar hides.
function measureFoot(bar) {
    const tabs = document.getElementById('tabbar');
    if (!bar || !tabs || typeof ResizeObserver !== 'function') return;
    const seen = new ResizeObserver(() => {
        const on = [bar, tabs].map((el) => el.getBoundingClientRect()).filter((r) => r.height);
        if (on.length) document.documentElement.style.setProperty('--k-foot-h', Math.ceil(on[on.length - 1].bottom - on[0].top) + 'px');
    });
    for (const el of [bar, tabs]) seen.observe(el);
}

export function setupMobile({ main, bar, library, getPlayer, go, toast, back, peekBack = null, canBack = null, systemBack: screenBack = null, refresh, addToPlaylist, queueBody = null, replace = null, sleep = null, outputs = null, routePicker = null, radio = null, together = null, feedback = null, meter = null, book = null, why = null, recoScores = null, similar = null, restart = null, dataUsage = null, audioOut = null, barQuality = true, stride = null, openJam = null, fx = null, ask = null }) {
    ctx = { openJam, stride, fx, ask, library, player: getPlayer, go, toast, back, peekBack, canBack, systemBack: screenBack, refresh, addToPlaylist, queueBody, replace, restart, sleep, outputs, routePicker, radio, together, feedback, meter, book, why, recoScores, similar, dataUsage, audioOut, barQuality };
    if (typeof window !== 'undefined') {
        window.__kaonaOutputChanged = () => { try { syncNowPlaying(); } catch { /* not open */ } };
        window.__kaonaNetStats = (s) => { netStats = s && typeof s === 'object' ? s : null; try { paintNet(); } catch { /* not open */ } };
    }
    if (together) setupTogetherBanner(together);
    measureMini(bar);
    measureFoot(bar);
    // A picture that cannot load (offline, a server away): its place stays,
    // empty, rather than the broken-image sign.
    // The first ones go to the phone's journal, without their query (a key).
    let brokenLogged = 0;
    document.addEventListener('error', (e) => {
        const t = e.target;
        if (!t || t.tagName !== 'IMG') return;
        t.classList.add('is-broken');
        const src = t.currentSrc || t.getAttribute('src') || '';
        if (brokenLogged < 15 && src && window.kaona && typeof window.kaona.log === 'function') {
            brokenLogged += 1;
            window.kaona.log(`image cassée : ${src.split('?')[0].slice(0, 160)}${t.alt ? ` (${t.alt.slice(0, 60)})` : ''}`);
        }
    }, true);
    window.kaonaBack = systemBack;
    setupRows(main);
    setupTouchSort(main);
    if (bar) setupBar(bar);
    setupFullscreen();
    setupEdgeBack();
    setupPress();
    setupPullToRefresh(main);
    setupFastScroll(main);
    noZoom();
    onLangChange(relabel);
}

// The language changed: what stays on screen is labelled again; an open
// action sheet just closes.
function relabel() {
    closeActionSheet();
    if (np) {
        np.more.setAttribute('aria-label', tr('mobile.np.more'));
        np.queue.setAttribute('aria-label', tr('common.queue'));
        if (np.up) { np.up.setAttribute('aria-label', tr('mobile.np.moreLike')); np.up.title = tr('mobile.np.moreLike'); }
        if (np.down) { np.down.setAttribute('aria-label', tr('mobile.np.lessLike')); np.down.title = tr('mobile.np.lessLike'); }
        if (np.moon) { np.moon.setAttribute('aria-label', tr('mobile.npSheet.sleep')); np.moon.title = tr('mobile.npSheet.sleep'); }
        np.upnext.dataset.sig = '';
        if (np.tabNow) { np.tabNow.textContent = tr('mobile.queue.tabNow'); np.csig = ''; np.qsig = ''; }
        syncNowPlaying();
    }
    if (devices.mini) { devices.mini.setAttribute('aria-label', tr('mobile.remote.label')); devices.mini.dataset.sig = ''; }
    if (devices.screen) {
        devices.screen.setAttribute('aria-label', tr('mobile.remote.label'));
        if (devices.screen.classList.contains('is-on')) devices.screen.dataset.sig = '';
    }
    paintDevices();
    for (const paint of castButtons) paint();
}

// ----- Fast scroll -------------------------------------------------------------------
// On a long page, a round handle with two arrows at
// the right edge; dragged, it moves the whole page, with a tick under the
// finger at the press and at each new letter (shown in a bubble).
function setupFastScroll(main) {
    if (!main) return;
    const thumb = h('div', { class: 'k-fast', 'aria-hidden': 'true' });
    thumb.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 10l4-4 4 4M8 14l4 4 4-4"/></svg>';
    const bubble = h('div', { class: 'k-fast__bubble', 'aria-hidden': 'true' });
    document.body.append(thumb, bubble);
    let hideTimer = 0;
    let dragging = false;
    let letter = '';
    const small = window.matchMedia('(max-width: 860px)');
    // Not over the switches of a phone's Réglages.
    const long = () => main.scrollHeight > main.clientHeight * 3 && !document.documentElement.dataset.kpSet;
    const box = () => main.getBoundingClientRect();
    const SIZE = 44;
    const MARGIN = 10;
    function place() {
        const r = box();
        const track = r.height - SIZE - MARGIN * 2;
        const max = main.scrollHeight - main.clientHeight;
        const y = r.top + MARGIN + (max > 0 ? (main.scrollTop / max) * track : 0);
        thumb.style.transform = `translateY(${Math.round(y)}px)`;
        return y;
    }
    let grabTimer = 0;
    function show() {
        if (!small.matches || !long()) { thumb.classList.remove('is-on', 'is-grab'); return; }
        place();
        thumb.classList.add('is-on');
        clearTimeout(hideTimer);
        // Grabbable only once the page is still (280 ms without scrolling):
        // a flick that lands on it goes on scrolling the page.
        clearTimeout(grabTimer);
        if (!dragging) {
            thumb.classList.remove('is-grab');
            grabTimer = setTimeout(() => thumb.classList.add('is-grab'), 280);
            hideTimer = setTimeout(() => thumb.classList.remove('is-on', 'is-grab'), 1800);
        }
    }
    // The first letter of what is at the top of the page now.
    function topLetter() {
        const r = box();
        const el = document.elementFromPoint(r.left + 60, r.top + 90);
        const item = el && el.closest('.shelf, .card, .row');
        const title = item && item.querySelector('.shelf__title, .card__title, .row__tt, .row__title');
        const t = title ? title.textContent.trim().normalize('NFKD').replace(/[̀-ͯ]/g, '') : '';
        const c = t.charAt(0).toUpperCase();
        return /[A-Z]/.test(c) ? c : c ? '#' : '';
    }
    main.addEventListener('scroll', () => { if (!dragging) show(); }, { passive: true });
    thumb.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        // A swipe's momentum would go on and win over the handle: stopped,
        // and the page held still while the handle moves it.
        main.style.overflowY = 'hidden';
        main.scrollTop = main.scrollTop;
        dragging = true;
        letter = '';
        thumb.setPointerCapture(e.pointerId);
        thumb.classList.add('is-on', 'is-drag');
        clearTimeout(hideTimer);
        haptic();
    });
    thumb.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const r = box();
        const track = r.height - SIZE - MARGIN * 2;
        const ratio = Math.min(1, Math.max(0, (e.clientY - r.top - MARGIN - SIZE / 2) / track));
        main.scrollTop = ratio * (main.scrollHeight - main.clientHeight);
        const y = place();
        const l = topLetter();
        bubble.textContent = l;
        bubble.style.transform = `translateY(${Math.round(y)}px)`;
        bubble.classList.toggle('is-on', !!l);
        if (l && l !== letter) { letter = l; haptic(); }
    });
    const stop = () => {
        if (!dragging) return;
        dragging = false;
        main.style.overflowY = '';
        thumb.classList.remove('is-drag');
        bubble.classList.remove('is-on');
        show();
    };
    thumb.addEventListener('pointerup', stop);
    thumb.addEventListener('pointercancel', stop);
    // A new page: hidden until it is scrolled.
    window.addEventListener('hashchange', () => { thumb.classList.remove('is-on'); });
}
