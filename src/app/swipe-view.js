// « Swipes du jour » on the music home (Lucas, 24 Nov.; one card since 26 Nov.), under « Écoutés récemment », above
// « Pour toi », on the computer and the phone (viewHome).
// One card (Lucas, 26 Nov.: « je veux une seule artwork » que l'on swipe « gauche, droite ou vers le haut »): the
// cover of the song on top of the deck, big and sharp, the next ones just showing behind it; its title, its artist,
// « Proche de … » on one line. It is swiped right there on Home, with the mouse or a finger:
//   left  skip: it won't come back for months (kaona-api);
//   right keep: the song is liked (« Titres likés », by the ♥'s own path: songId, his copy when his sources have it,
//         else the song by its name; library.toggleLike sends it to its platform and to his Kaolu Account);
//   up    see: the song's release page in Kaolu Player (#/release/dz:<album>, Deezer's album of the song); the card
//         stays on top (29 Nov., Lucas: up no longer queues), kaona-api is told a « peek »;
//   + (button) the song to one of his playlists: the shell’s chooser, handed over by views.js, the card stays.
// The card follows the pointer, turns a little and says where it goes (Passer, Garder, Release); let go past its
// threshold it flies out (or, up, springs back and opens the release), else it springs back. ✕ ↗ + ♥ do the same
// without a gesture. On the cover a small glass ▶/❚❚ plays its 30 s preview from the start (a thin ring while it
// plays), a tap on the cover plays or pauses; while it plays, a thin bar under the cover moves in it (never a swipe).
// The pointer resting on the card (a mouse, 29 Nov.) plays the preview without a click, goes on from card to card as
// he swipes, and stops when it leaves (unless ▶ was pressed); never over his own music. Keys, the card focused or
// the pointer over the section: ← skip, → keep, ↑ see the release, Space plays or pauses, Backspace takes back.
// « Annuler » (by the title) takes back the last one (here and on the server; a keep's like only if it gave it).
// The iPhone (WebKit): the home scrolls vertically, so the card has touch-action: pan-y; a sideways move is taken
// only once clear (|dx| > 10, wider than tall); up only when it starts on the card and is clearly up (its touchmove,
// passive: false, prevents the page's scroll only once locked), and only past 90 px (or a quick flick): else the
// card springs back. Down is the page's. A cancelled pointer (the browser took the scroll) springs back.
// One preview (listening(): createListening of swipe-core.js), kept across Home's rerenders; silence when the page
// changes, the Music frame is hidden, the main player plays. Never a silent failure: an address past its time is
// read again from Deezer, a card without a preview says so.
// The deck comes from kaona-api (GET /v1/swipe/paquet, swipeDeck): without the route (404, the demo) or without a
// Kaolu Account the section stays hidden, quietly. Almost endless (26 Nov.): a few cards left, the next batch is asked
// (more=1) and added; « Tu as tout vu » only once a batch brought nothing. What he has already (liked, in his
// library) is left out (hasAlready). The pure part (deck, thresholds, preview, listening) is swipe-core.js.

import { h, clear } from './dom.js';
import { t } from './i18n.js';
import { haptic } from './mobile.js';
import { radioKeep } from './radio-keep.js';
import {
    cleanDeck, createDeckCache, createSerial, createPreview, decide, isTap, faceOf, dragTransform, throwTransform,
    lockOf, keyAction, serverAction, bigCover, throwSpeed, releaseRoute, previewFresh,
    songOfCard, metaOf, isMissingRoute, createListening, likeKept, unlikeKept,
    createRefill, deckPhase, unseenCards, MAX_REFILL_CARDS, sideMode, barOf, seekWhenReady, songLength, clockOf,
} from './swipe-core.js';
import { strictCover } from './spotify-brand.js';
import './swipe.css';

const MODE = 'music';
const cache = createDeckCache();
const serial = createSerial();
let loading = null; // the deck being asked, once at a time
let quietUntil = 0; // an empty deck or a failure: not asked again for a few minutes (Home rerenders often)
const QUIET_MS = 5 * 60000;
const REFILL_AT_HOME = 8; // the next batch asked early, so the next card is always there
const BEHIND = 2; // the cards showing behind the one on top (the pile)

const SVG_NS = 'http://www.w3.org/2000/svg';
function lineIcon(paths, cls = 'sw-ico') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', cls);
    for (const d of paths) {
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', d);
        svg.append(p);
    }
    return svg;
}
const ICONS = {
    skip: ['M7 7l10 10', 'M17 7L7 17'],
    play: ['M8.5 5.8v12.4l10-6.2z'],
    pause: ['M9 6v12', 'M15 6v12'],
    heart: ['M12 19.5s-7-4.3-7-9.7a4 4 0 0 1 7-2.6 4 4 0 0 1 7 2.6c0 5.4-7 9.7-7 9.7z'],
    see: ['M8 16L16 8', 'M9 8h7v7'],
    plus: ['M12 5.5v13', 'M5.5 12h13'],
    undo: ['M9 7L5 11l4 4', 'M5 11h9a5 5 0 0 1 0 10h-2'],
};

/** A round progress ring (pathLength 100): the arc drawn by --p (0 to 1) in swipe.css. */
function ringSvg() {
    const ring = document.createElementNS(SVG_NS, 'svg');
    ring.setAttribute('viewBox', '0 0 64 64');
    ring.setAttribute('class', 'sw-ring');
    ring.setAttribute('aria-hidden', 'true');
    for (const cls of ['sw-ring__track', 'sw-ring__arc']) {
        const c = document.createElementNS(SVG_NS, 'circle');
        c.setAttribute('cx', '32'); c.setAttribute('cy', '32'); c.setAttribute('r', '30'); c.setAttribute('fill', 'none');
        c.setAttribute('class', cls);
        if (cls === 'sw-ring__arc') c.setAttribute('pathLength', '100');
        ring.append(c);
    }
    return ring;
}
/** The small play/pause button with its ring, on the cover. */
function playButton(cls) {
    return h('button', { type: 'button', class: 'sw-play ' + cls, 'aria-label': t('swipe.play') },
        ringSvg(), lineIcon(ICONS.play, 'sw-ico sw-ico--play'), lineIcon(ICONS.pause, 'sw-ico sw-ico--pause'));
}
/** A card's cover: the big one (bigCover), its own address if that fails, a soft square if neither comes. */
function coverImg(card, cls) {
    if (!card || !card.cover) return h('div', { class: cls + ' sw-art--empty', 'aria-hidden': 'true' });
    const big = bigCover(card.cover);
    return h('img', {
        class: cls, src: big, alt: '', decoding: 'async', draggable: 'false',
        onerror: (e) => {
            const img = e.target;
            if (big !== card.cover && img.getAttribute('src') === big) { img.setAttribute('src', card.cover); return; }
            img.removeAttribute('src');
            img.classList.add('sw-art--empty');
        },
    });
}

const onSheet = () => document.documentElement.classList.contains('k-sheet');

/**
 * The buttons laid on the cover, frosted by it (sheet.css .sw-frost): the cover drawn 18 px wide, then stretched to its
 * own place under each button, with no filter to run while the card moves. A strict account's Spotify cover is shown as
 * it is given: plain dark glass there.
 */
const FROST = 18;
function frost(img, url) {
    const draw = () => {
        const card = img.closest('.sw-card');
        if (!card) return;
        const box = card.getBoundingClientRect();
        const undo = card.closest('.sw--side')?.querySelector('.sw-undo:not([hidden])');
        for (const b of [...card.querySelectorAll('.sw-mini, .sw-play'), ...(undo ? [undo] : [])]) {
            b.querySelector('.sw-frost')?.remove();
            if (strictCover(url) || !img.naturalWidth || !box.width) continue;
            const c = h('canvas', { class: 'sw-frost', width: FROST, height: FROST, 'aria-hidden': 'true' });
            c.getContext('2d').drawImage(img, 0, 0, FROST, FROST);
            const r = b.getBoundingClientRect();
            Object.assign(c.style, { width: box.width + 'px', height: box.height + 'px', left: box.left - r.left + 'px', top: box.top - r.top + 'px' });
            b.prepend(c);
        }
    };
    if (img.complete && img.naturalWidth) requestAnimationFrame(draw); else img.addEventListener('load', draw, { once: true });
}

/**
 * A card's preview address read again from Deezer (/track/<id>, through the app's fetch): Deezer signs them for
 * ~15 min, the deck is kept all day. '' when it cannot be.
 */
async function refreshPreview(card, platform) {
    if (!card || !card.deezerId) return '';
    try {
        const doFetch = (platform && platform.fetchImpl) || ((...a) => fetch(...a));
        const r = await doFetch('https://api.deezer.com/track/' + encodeURIComponent(card.deezerId), { headers: { Accept: 'application/json' } });
        const j = r && r.ok ? await r.json() : null;
        if (j && j.album && j.album.id && !card.albumId) card.albumId = String(j.album.id).replace(/[^0-9]/g, '');
        // The whole song's length (the card's bar, 30 Nov.), for a deck made before kaona-api gave it.
        if (j && !card.duration) card.duration = songLength(j.duration);
        return j && /^https:\/\//i.test(String(j.preview || '')) ? String(j.preview) : '';
    } catch { return ''; }
}

/** Deezer's album of the song (its track's page names it), kept on the card; '' when it cannot be known. */
async function albumIdOf(card, platform) {
    if (!card) return '';
    if (card.albumId) return card.albumId;
    if (!card.deezerId) return '';
    await refreshPreview(card, platform); // the same request, which now keeps the album
    return card.albumId || '';
}

/**
 * What he has already (26 Nov.: « aucune répétition »): a song liked, or in his library (his own copy on one of his
 * sources). The server leaves out what his account knows; this is what this device knows since.
 */
function hasAlready(library, card) {
    if (!library || !card) return false;
    try {
        const liked = (id) => !!id && typeof library.isLiked === 'function' && library.isLiked(id);
        if (liked(knownId(card))) return true;
        if (typeof library.findAlternativesSync !== 'function') return false;
        // The song by its title and artist (match.js wants both), without a name made for it in the library.
        const song = { id: '', title: card.title, artist: card.artist || '', album: card.album || '' };
        return library.findAlternativesSync(song).some((x) => x && x.track && x.track.access !== 'elsewhere' && x.track.source !== 'youtube');
    } catch { return false; }
}

async function loadDeck(kaona, library) {
    const held = cache.get(MODE);
    if (held) return held;
    if (cache.missing || !kaona || typeof kaona.swipeDeck !== 'function' || !(kaona.me && kaona.me())) return null;
    if (Date.now() < quietUntil) return null;
    if (!loading) {
        loading = (async () => {
            try {
                const deck = cleanDeck(await kaona.swipeDeck(MODE));
                const had = deck.cards.length;
                deck.cards = unseenCards(deck.cards, (c) => hasAlready(library, c));
                deck.remaining = deck.cards.length;
                // All the day's cards seen or his already: kept all the same, the next batch is asked at once (mount).
                if (deck.cards.length || deck.total || had) return cache.put(MODE, deck);
                quietUntil = Date.now() + QUIET_MS;
                return null;
            } catch (e) {
                if (isMissingRoute(e)) cache.markMissing();
                else quietUntil = Date.now() + QUIET_MS;
                return null;
            } finally { loading = null; }
        })();
    }
    return loading;
}

/** The card's song, as one of his: his own copy when his sources have it (radio-keep.js), else the song by name. */
async function songId(library, card) {
    // (Also the whole song from the card's bar, 30 Nov.: his copy, else by name, played by the main player.)
    const song = songOfCard(card);
    const rk = radioKeep();
    if (rk && typeof rk.resolve === 'function') {
        try { const id = await rk.resolve(song); if (id) return id; } catch { /* by name below */ }
    }
    if (!library || typeof library.namedTrack !== 'function') return '';
    const g = library.namedTrack(song);
    if (!g) return '';
    return typeof library.armNamed === 'function' ? library.armNamed(g.id) : g.id;
}

const knownId = (card) => { const rk = radioKeep(); try { return rk && typeof rk.syncId === 'function' ? rk.syncId(songOfCard(card)) : ''; } catch { return ''; } };

/**
 * The section for viewHome: returned at once (hidden), filled when the deck comes. `null` when it cannot be.
 */
export function swipeSection({ kaona, library, player = null, go = null, toast = () => {}, platform = null, addToPlaylist = null } = {}) {
    if (typeof document === 'undefined' || cache.missing || !kaona || typeof kaona.swipeDeck !== 'function') return null;
    if (!(kaona.me && kaona.me())) return null;
    const sec = h('section', { class: 'section sw', hidden: true, 'aria-labelledby': 'sw-title' });
    loadDeck(kaona, library).then((held) => {
        if (!held) { sec.remove(); return; }
        mount(sec, held, { kaona, library, player, go, toast, platform, addToPlaylist });
        sec.hidden = false;
    }).catch(() => sec.remove());
    return sec;
}

// ----- One preview, kept across Home's rerenders (a new section each time) ------------------------------------------

let listen = null;
const painters = new Set();
function repaint() { for (const f of [...painters]) { try { f(); } catch { /* gone */ } } }

function listening(player, platform) {
    if (player) swipePlayer = player;
    if (listen) return listen;
    const preview = createPreview({ Audio: typeof Audio === 'function' ? Audio : null, onTick: () => repaint() });
    const main = player && typeof player.state === 'function' && typeof player.pause === 'function'
        ? { playing: () => !!player.state().playing, pause: () => player.pause(), play: () => player.play() }
        : null;
    const ctl = createListening({ preview, main, refresh: (card) => refreshPreview(card, platform) });
    if (player && typeof player.on === 'function') {
        try { player.on((st) => { ctl.mainState(!!(st && st.playing)); repaint(); }); } catch { /* no events */ }
    }
    const quiet = () => { if (ctl.cardId) { ctl.off(); repaint(); } };
    window.addEventListener('hashchange', quiet);
    document.addEventListener('visibilitychange', () => { if (document.hidden) quiet(); });
    // Kaolu Player hides the Music frame without a visibilitychange (frame-boot.js: data-frame-hidden).
    try {
        const html = document.documentElement;
        new MutationObserver(() => { if (html.dataset.frameHidden === '1') quiet(); }).observe(html, { attributes: true, attributeFilter: ['data-frame-hidden'] });
    } catch { /* no observer */ }
    listen = ctl;
    return ctl;
}
/** What a start says once settled (the address read again, the browser's answer): painted at once and then. */
const heard = (p) => { repaint(); Promise.resolve(p).then(repaint, repaint); };

// The main player's whole song started from a card (playWhole: its context `swipe:<card id>`): where it is.
let swipePlayer = null;
let handing = 0; // each start or move of the whole song: an older start (its seekWhenReady) gives way
function wholeOf(card) {
    if (!card || !swipePlayer || typeof swipePlayer.state !== 'function') return null;
    let st = null;
    try { st = swipePlayer.state(); } catch { return null; }
    if (!st || !st.ctx || st.ctx.key !== ('swipe:' + card.id).slice(0, 200) || !st.track) return null;
    return { id: st.track, playing: !!st.playing, t: Number(st.time) || 0, d: Number(st.duration) || 0 };
}
let ticking = 0;
function tickLater() { if (!ticking) ticking = setTimeout(() => { ticking = 0; repaint(); }, 500); }

const reducedMotion = () => { try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

/**
 * The deck « almost endless » (Lucas, 26 Nov.): the next batch asked when a few cards are left (kaona-api's paquet
 * with more=1), added to the day's deck, kept in the day's cache with it (Home rerenders often).
 */
function refillOf(held, kaona, library) {
    if (!held.refill) {
        held.refill = createRefill({
            // `have`: the cards it still holds (those he has already are left out here, still to come on the server).
            fetchMore: async (state) => {
                const j = await kaona.swipeDeck(MODE, { more: true, have: state.remaining });
                return { cards: cleanDeck(j, { max: MAX_REFILL_CARDS }).cards, retry: !!(j && j.retry) };
            },
            isOut: (c) => hasAlready(library, c),
            at: REFILL_AT_HOME,
        });
    }
    return held.refill;
}

// ----- The day's deck, shared by Home's successive sections -------------------------------------------------------

// The previews of the top two cards fetched ahead, in elements of their own that never play (29 Nov. evening): the
// browser's cache then serves the real element's request, and the sound starts with the pointer. Only where there is a
// mouse to hover with, and an address still good (previewFresh).
const warmed = new Map(); // card id -> Audio
function warmPreviews(cards) {
    let hoverable = false;
    try { hoverable = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches; } catch { /* none */ }
    const want = new Map();
    if (hoverable && typeof Audio === 'function') {
        for (const c of cards) if (c && c.previewUrl && /^https:\/\//i.test(c.previewUrl) && previewFresh(c.previewUrl, Date.now(), 120000)) want.set(c.id, c.previewUrl);
    }
    for (const [id, a] of warmed) {
        if (want.has(id)) continue;
        warmed.delete(id);
        try { a.removeAttribute('src'); a.load(); } catch { /* gone */ }
    }
    for (const [id, url] of want) {
        if (warmed.has(id)) continue;
        try { const a = new Audio(); a.preload = 'auto'; a.muted = true; a.src = url; warmed.set(id, a); } catch { /* no audio */ }
    }
}

/**
 * One per day's deck (held): act on the card on top, undo, the next batch; `watch(fn)` is told each change (the
 * section draws the next card).
 */
function deckOf(held, deps) {
    if (held.ctl) { held.ctl.deps = deps; return held.ctl; }
    const state = held.state;
    const watchers = new Set();
    let retryTimer = 0;
    const c = {
        deps, state,
        get refill() { return refillOf(held, c.deps.kaona, c.deps.library); },
        watch(fn) { watchers.add(fn); return () => watchers.delete(fn); },
        changed() { for (const f of [...watchers]) { try { f(); } catch { /* gone */ } } },
        send(action, card) {
            if (!card) return;
            const { kaona, toast } = c.deps;
            serial.run(async () => {
                try { await kaona.swipeGesture({ mode: MODE, id: card.id, action: serverAction(action) }); } catch (e) {
                    if (isMissingRoute(e)) return;
                    if (serverAction(action) !== 'peek') toast(t('swipe.failed', { msg: (e && e.message) || String(e) }));
                }
            });
        },
        /** keep or skip the card on top (`card`: only if it is still the one on top). The step, or null. */
        act(action, card = null) {
            if (action !== 'keep' && action !== 'skip') return null;
            const cur = state.current();
            if (!cur || (card && cur.id !== card.id)) return null;
            const step = state.apply(action);
            if (!step) return null;
            haptic('light');
            c.send(action, cur);
            const { library, toast } = c.deps;
            if (action === 'keep') {
                serial.run(async () => {
                    // Liked as every ♥ (« Titres likés », synced like any heart); one liked already stays so.
                    const id = await songId(library, cur);
                    if (!id) { toast(t('radioKeep.notFound')); return; }
                    step.likedId = likeKept(library, id);
                    toast(t('radioKeep.liked', { title: cur.title }));
                }).catch((e) => toast((e && e.message) || String(e)));
            }
            c.changed();
            c.topUp();
            return step;
        },
        /**
         * A swipe up or the ↗ (29 Nov.): the song's release page in Kaolu Player. The card stays on top; kaona-api is told
         * a peek. True when the page was opened.
         */
        async see(card = null) {
            const cur = card || state.current();
            if (!cur) return false;
            haptic('light');
            c.send('see', cur);
            const { go, toast, platform } = c.deps;
            if (typeof go !== 'function') return false;
            const route = releaseRoute(cur, await albumIdOf(cur, platform));
            if (!route) { toast(t('swipe.noRelease')); return false; }
            go(route);
            return true;
        },
        /** The + (29 Nov.): the song offered to his playlists (the shell's chooser), found in his sources or by its name. */
        async addToPlaylist(card = null) {
            const cur = card || state.current();
            const { library, toast, addToPlaylist } = c.deps;
            if (!cur || typeof addToPlaylist !== 'function') return false;
            haptic('light');
            const id = await songId(library, cur);
            if (!id) { toast(t('radioKeep.notFound')); return false; }
            return addToPlaylist([id]);
        },
        undo() {
            const step = state.undo();
            if (!step) return null;
            haptic('light');
            const { library, toast } = c.deps;
            // After the keep it takes back (the serial): only the like that gesture gave is taken back.
            serial.run(async () => {
                try { unlikeKept(library, step.likedId); } catch { /* left liked */ }
            });
            c.send('undo', step.card);
            toast(t('swipe.undone'));
            c.changed();
            return step;
        },
        /** The next batch when few cards are left; asked again in a while after a failure. */
        topUp() {
            const refill = c.refill;
            if (refill.retrying && !refill.loading && !refill.due(state)) { retryLater(); return; }
            if (!refill.due(state) && !refill.loading) return;
            refill.run(state).then(() => { if (refill.retrying) retryLater(); c.changed(); });
            c.changed(); // « D'autres titres arrivent… » meanwhile
        },
    };
    function retryLater() {
        if (retryTimer) return;
        retryTimer = setTimeout(() => { retryTimer = 0; c.topUp(); c.changed(); }, c.refill.retryIn() + 50);
    }
    held.ctl = c;
    return c;
}

/** What the card says on its cover instead of a silent failure (« Clique pour écouter », « Pas d'extrait »). */
function sayOf(ctl, card) {
    if (!card || ctl.cardId !== card.id) return '';
    return ctl.status === 'blocked' ? t('swipe.clickToListen') : ctl.status === 'none' ? t('swipe.noPreview') : '';
}

// ----- The keys: one listener for every section Home draws ---------------------------------------------------------
// Before the app's shortcuts (Space would play the player), only for the section focused or under the pointer.

const keyed = new Set(); // { sec, onKey }
let keysOn = false;
function hovered(el) { try { return el.matches(':hover'); } catch { return false; } }
function listenKeys() {
    if (keysOn || typeof window === 'undefined') return;
    keysOn = true;
    window.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !keyAction(e.key)) return;
        // A key held down acts once (→ held would like one song after another).
        if (e.repeat) {
            for (const k of keyed) if (k.sec.isConnected && (k.sec.contains(document.activeElement) || hovered(k.sec))) { e.preventDefault(); e.stopPropagation(); }
            return;
        }
        if (document.querySelector('dialog[open], .sheet.is-open')) return;
        const tgt = e.target;
        const tag = (tgt && tgt.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (tgt && tgt.isContentEditable)) return;
        for (const k of [...keyed]) {
            if (!k.sec.isConnected) continue;
            const inside = k.sec.contains(document.activeElement);
            if (!inside && !hovered(k.sec)) continue;
            // A focused button elsewhere keeps its own Space (its click); one of the section's does its own click too.
            if (e.key === ' ' && tag === 'BUTTON') return;
            if (k.onKey(e)) { e.preventDefault(); e.stopPropagation(); }
            return;
        }
    }, true);
}

// ----- Home: the one card ----------------------------------------------------------------------------------------

function mount(sec, held, deps) {
    const { player, platform } = deps;
    const deck = deckOf(held, deps);
    const state = held.state;
    const ctl = listening(player, platform);

    const undoB = h('button', { type: 'button', class: 'sw-undo', 'aria-label': t('swipe.undo'), hidden: true, onclick: () => { deck.undo(); } },
        lineIcon(ICONS.undo), h('span', null, t('swipe.undo')));

    // The pile: the cards behind (their covers only), the one on top (dragged) with its words and its ▶.
    const backs = Array.from({ length: BEHIND }, (_, i) => h('div', { class: `sw-back sw-back--${i + 1}`, 'aria-hidden': 'true' }));
    const art = h('div', { class: 'sw-card__art' });
    const tagSkip = h('div', { class: 'sw-tag sw-tag--skip', 'aria-hidden': 'true' }, lineIcon(ICONS.skip), t('swipe.skip'));
    const tagKeep = h('div', { class: 'sw-tag sw-tag--keep', 'aria-hidden': 'true' }, lineIcon(ICONS.heart), t('swipe.keep'));
    const tagSee = h('div', { class: 'sw-tag sw-tag--see', 'aria-hidden': 'true' }, lineIcon(ICONS.see), t('swipe.tagSee'));
    const say = h('span', { class: 'sw-say', role: 'status', 'aria-live': 'polite' });
    const play = playButton('sw-card__play');
    const card = h('div', { class: 'sw-card', tabindex: '0', role: 'group' }, art, tagSkip, tagKeep, tagSee, say, play);
    const pile = h('div', { class: 'sw-pile' }, ...backs.slice().reverse(), card);

    // The preview's thin bar, under the cover (outside what is dragged): shown while its card plays or is paused.
    const fill = h('div', { class: 'sw-seek__fill' });
    const knob = h('div', { class: 'sw-seek__knob' });
    const seekBar = h('div', { class: 'sw-seek__bar', role: 'slider', tabindex: '-1', 'aria-label': t('swipe.seek'), 'aria-valuemin': '0', 'aria-valuemax': '30', 'aria-valuenow': '0' },
        h('div', { class: 'sw-seek__track' }, fill), knob);
    // The bar alone: its times are said to a screen reader (aria-valuetext), never written on the cover.
    const seek = h('div', { class: 'sw-seek' }, seekBar);

    const title = h('div', { class: 'sw-card__title', id: 'sw-card-title' });
    const artist = h('div', { class: 'sw-card__artist' });
    const why = h('div', { class: 'sw-card__why' });

    const skipB = h('button', { type: 'button', class: 'sw-mini sw-mini--skip', 'aria-label': t('swipe.skip'), title: t('swipe.skip') }, lineIcon(ICONS.skip));
    const seeB = h('button', { type: 'button', class: 'sw-mini sw-mini--see', 'aria-label': t('swipe.see'), title: t('swipe.see') }, lineIcon(ICONS.see));
    // The + only where the shell has its playlist chooser (Home in the app).
    const addB = typeof deps.addToPlaylist === 'function'
        ? h('button', { type: 'button', class: 'sw-mini sw-mini--add', 'aria-label': t('views.addToPlaylist'), title: t('views.addToPlaylist') }, lineIcon(ICONS.plus))
        : null;
    const keepB = h('button', { type: 'button', class: 'sw-mini sw-mini--keep', 'aria-label': t('swipe.keep'), title: t('swipe.keep') }, lineIcon(ICONS.heart));
    const acts = h('div', { class: 'sw-acts' }, skipB, seeB, addB, keepB);

    const words = h('div', { class: 'sw-card__words' }, title, artist, why);
    const one = h('div', { class: 'sw-one' }, pile, seek, words, acts);
    const done = h('div', { class: 'sw-done', role: 'status', 'aria-live': 'polite', hidden: true });
    clear(sec);
    sec.append(h('div', { class: 'sw-head' }, h('h2', { class: 'section__title', id: 'sw-title' }, t('swipe.title')), undoB), one, done);

    let seen = false; // the section has been on the page
    let shown = null; // the card on top, drawn
    const backIds = backs.map(() => '');

    /** The card on top now, drawn (or the end of the deck). `enter`: how it comes in ('' at once). */
    function render(enter = '') {
        // A section Home has dropped (it was on the page, it is no longer) stops; one not yet put on the page (Home
        // builds it before inserting it) is drawn all the same.
        if (sec.isConnected) seen = true;
        else if (seen) { stop(); return; }
        undoB.hidden = !state.canUndo;
        one.classList.toggle('has-undo', !undoB.hidden);
        const cur = state.current();
        one.hidden = !cur;
        done.hidden = !!cur;
        if (!cur) {
            if (ctl.cardId) ctl.off();
            shown = null;
            const phase = deckPhase(state, deck.refill);
            done.classList.toggle('sw-more', phase === 'loading');
            done.replaceChildren(...(phase === 'loading'
                ? [h('span', null, t('swipe.loadingMore'))]
                : [h('strong', null, t('swipe.allSeen')), h('span', null, state.kept ? t('swipe.allSeenSub', { n: state.kept }) : t('swipe.comeBack'))]));
            return;
        }
        const behind = state.stack(BEHIND + 1).slice(1);
        backs.forEach((el, i) => {
            const c = behind[i] || null;
            const id = c ? c.id : '';
            el.hidden = !c;
            if (id !== backIds[i]) { backIds[i] = id; el.replaceChildren(...(c ? [coverImg(c, 'sw-back__art')] : [])); }
        });
        if (!shown || shown.id !== cur.id) {
            shown = cur;
            const cover = coverImg(cur, 'sw-card__img');
            art.replaceChildren(cover);
            if (onSheet()) frost(cover, cur.cover);
            title.textContent = cur.title;
            title.title = cur.title;
            const meta = cur.artist || metaOf(cur);
            artist.textContent = meta;
            artist.title = metaOf(cur);
            const w = cur.why && cur.why.text ? cur.why.text : '';
            why.textContent = w;
            why.title = w;
            why.hidden = !w;
            card.setAttribute('aria-label', t('swipe.cardLabel', { title: [cur.title, cur.artist].filter(Boolean).join(' · ') }));
            place(0, 0, false);
            if (enter && !reducedMotion() && typeof card.animate === 'function') {
                const from = enter === 'undo'
                    ? { opacity: 0, transform: 'scale(.96)' }
                    : { opacity: 0.6, transform: 'translate3d(0, 12px, 0) scale(.94)' };
                card.animate([from, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2, .9, .25, 1)' });
            }
        }
        paint();
        // A deck made before kaona-api gave the song's length: read from Deezer once (with a fresh preview address).
        if (!cur.duration && cur.deezerId && !cur._lengthAsked) {
            cur._lengthAsked = true;
            refreshPreview(cur, platform).then((u) => { if (u) cur.previewUrl = u; if (shown === cur) paint(); }, () => {});
        }
        // Its address read again ahead when past its time, so a click plays at once.
        ctl.freshen(cur);
        warmPreviews(state.stack(2));
    }

    function paint() {
        if (!sec.isConnected || !shown) return;
        const mine = ctl.cardId === shown.id;
        const pr = mine ? ctl.progress() : { playing: false, t: 0, d: 30, p: 0 };
        const on = mine && ctl.playing();
        card.classList.toggle('is-current', mine);
        card.classList.toggle('is-playing', on);
        // The whole song handed to the main player from this card (4 Dec., Lucas: the knob went back to the start, and
        // ▶ could not stop it): the bar shows where the main player is, and ▶ pauses it.
        const whole = songLength(shown.duration) ? wholeOf(shown) : null;
        // A point asked for and not reached yet (the song is looked for, or loading): the bar stays there.
        const going = pending && pending.card === shown.id ? pending : null;
        if ((whole && whole.playing) || going) tickLater();
        const sounding = on || !!(whole && whole.playing);
        play.classList.toggle('is-playing', sounding);
        play.classList.toggle('is-loading', (mine && ctl.status === 'loading') || !!going);
        play.setAttribute('aria-label', sounding ? t('swipe.pause') : t('swipe.play'));
        const b = barOf({ duration: shown._noWhole ? 0 : shown.duration, mine, t: pr.t, d: pr.d, seekP: seeking ? seekP : null });
        full = b.full;
        // The ▶'s ring is the preview's progress; the bar is the preview's own (length unknown) or the whole song's.
        play.style.setProperty('--p', mine ? String(Math.round(pr.p * 1000) / 1000) : '0');
        const p = seeking ? seekP : going && full ? going.p : full ? (whole && whole.d > 0 ? Math.min(1, whole.t / whole.d) : 0) : pr.p;
        const pStr = String(Math.round(p * 1000) / 1000);
        // The preview's bar while it plays (and paused in its middle): never a bar for a card not heard. The whole
        // song's: also as soon as the pointer is on the card (« quand on hover un artwork »).
        const bar = full
            ? (mine && ctl.status !== 'none') || pointerIn || seeking || (mine && pr.t > 0) || !!whole || !!going
            : mine && (on || seeking || (pr.t > 0 && ctl.status !== 'none'));
        seek.classList.toggle('is-on', !!bar);
        seek.classList.toggle('is-full', full);
        seekBar.tabIndex = bar ? 0 : -1;
        seek.style.setProperty('--p', pStr);
        const times = full ? [going && !seeking ? clockOf(going.p * b.length) : whole && !seeking ? clockOf(whole.t) : b.left, whole && whole.d > 0 ? clockOf(whole.d) : b.right].filter(Boolean).join(' · ') : '';
        if (times) seekBar.setAttribute('aria-valuetext', times); else seekBar.removeAttribute('aria-valuetext');
        seekBar.setAttribute('aria-label', full ? t('swipe.full') : t('swipe.seek'));
        seekBar.title = full ? t('swipe.full') : '';
        seekBar.setAttribute('aria-valuemax', String(Math.round(full ? b.length : pr.d)));
        seekBar.setAttribute('aria-valuenow', String(Math.round(full ? (seeking ? seekP * b.length : whole ? whole.t : 0) : (seeking ? seekP * pr.d : pr.t))));
        const word = sayOf(ctl, shown);
        if (say.textContent !== word) say.textContent = word;
        card.classList.toggle('is-saying', !!word);
    }

    /** Where the card is drawn under the pointer (dx, dy), its words and the card behind following. */
    function place(dx, dy, dragging) {
        card.classList.toggle('is-dragging', !!dragging);
        card.style.transform = dx || dy ? dragTransform(dx, dy, width()) : '';
        const f = faceOf(dx, dy, width());
        tagKeep.style.opacity = String(f.keep);
        tagSkip.style.opacity = String(f.skip);
        tagSee.style.opacity = String(f.see);
        pile.style.setProperty('--lift', String(f.p));
        pile.classList.toggle('is-dragging', !!dragging);
        return f;
    }
    const width = () => card.clientWidth || 300;

    /**
     * Keep or skip the card on top: it flies out (a copy of it, so the next card is drawn under it at once),
     * the next comes from behind. A preview heard goes on with the next card (still within his gesture: iOS).
     */
    function act(action, from = null) {
        const cur = shown;
        if (!cur || state.current() !== cur) return;
        // Up (or the ↗): the release's page; the card springs back and stays on top.
        if (action === 'see') { place(0, 0, false); deck.see(cur).catch(() => {}); return; }
        const wasOn = ctl.cardId === cur.id && ctl.playing();
        const heardIt = ctl.cardId === cur.id;
        if (!reducedMotion()) {
            const ghost = card.cloneNode(true);
            ghost.classList.add('sw-ghost');
            ghost.classList.remove('is-dragging');
            ghost.removeAttribute('tabindex');
            ghost.removeAttribute('id');
            ghost.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
            ghost.setAttribute('aria-hidden', 'true');
            ghost.inert = true;
            ghost.style.transform = from || card.style.transform || '';
            pile.append(ghost);
            void ghost.offsetWidth;
            ghost.style.transform = throwTransform(action);
            ghost.style.opacity = '0';
            setTimeout(() => ghost.remove(), 320);
        }
        // Back in place at once (no spring under the copy that flies): the next card comes in from behind.
        place(0, 0, true);
        const ok = deck.act(action, cur);
        requestAnimationFrame(() => { card.classList.remove('is-dragging'); pile.classList.remove('is-dragging'); });
        if (!ok) return;
        const next = state.current();
        if (wasOn && next) heard(ctl.play(next));
        else if (heardIt) { ctl.off(); byHover = false; repaint(); }
        // The pointer still on the card: the next one plays when it has rested there (below).
        if (next && !wasOn && pointerIn) startHover();
    }

    // ----- The card dragged (mouse, finger): left skips, right keeps, up opens the release; a tap on the cover plays. -----
    let drag = null; // { id, x0, y0, dx, dy, lock, pts: [[t, x, y]] }
    const fromControl = (e) => !!(e.target && e.target.closest && e.target.closest('button, a, .sw-seek'));
    card.addEventListener('pointerdown', (e) => {
        if (!shown || (e.pointerType === 'mouse' && e.button !== 0) || fromControl(e)) return;
        drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, lock: '', pts: [[performance.now(), e.clientX, e.clientY]] };
        if (e.pointerType === 'mouse') e.preventDefault(); // no text selection, no image drag (its keys: the pointer is over it)
    });
    card.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        // The button let go outside the card before it was captured: the drag is over.
        if (e.pointerType === 'mouse' && e.buttons === 0) { drag = null; place(0, 0, false); return; }
        drag.dx = e.clientX - drag.x0;
        drag.dy = e.clientY - drag.y0;
        drag.pts.push([performance.now(), e.clientX, e.clientY]);
        if (drag.pts.length > 6) drag.pts.shift();
        if (!drag.lock) {
            drag.lock = lockOf(drag);
            if (!drag.lock) return;
            // Down (or along the page): the page's scroll; the card stays.
            if (drag.lock === 'scroll') { drag = null; place(0, 0, false); return; }
            try { card.setPointerCapture(e.pointerId); } catch { /* fine */ }
        }
        const f = drag.lock === 'x' ? place(drag.dx, drag.dy * 0.15, true) : place(drag.dx * 0.2, Math.min(0, drag.dy), true);
        if (f.armed !== drag.armed) { if (f.armed) haptic('light'); drag.armed = f.armed; }
    });
    const release = (e, cancel) => {
        if (!drag || (e && e.pointerId !== drag.id)) return;
        const g = drag;
        drag = null;
        if (cancel) { place(0, 0, false); return; }
        if (!g.lock && isTap(g.dx, g.dy)) { place(0, 0, false); if (shown) heard(ctl.flip(shown)); return; }
        // The speed of its last moves (px per ms), none if it was held still before being let go.
        const v = throwSpeed(g.pts, performance.now());
        const along = g.lock === 'x' ? { dx: g.dx, dy: 0, vx: v.vx } : { dx: 0, dy: Math.min(0, g.dy), vy: v.vy };
        const a = decide({ ...along, width: width() });
        if (a) { act(a, card.style.transform); return; }
        place(0, 0, false); // springs back (its CSS transition)
    };
    card.addEventListener('pointerup', (e) => release(e, false));
    card.addEventListener('pointercancel', (e) => release(e, true));
    // The capture lost by the card itself (not its cover's implicit one, handed to the card when locked).
    card.addEventListener('lostpointercapture', (e) => { if (e.target === card && drag && e.pointerId === drag.id && drag.lock) release(e, false); });
    // WebKit: the finger's move taken from the page only once locked (sideways or up), never before.
    let touch0 = null;
    card.addEventListener('touchstart', (e) => {
        touch0 = e.touches.length === 1 && !fromControl(e) ? { x: e.touches[0].clientX, y: e.touches[0].clientY, lock: '' } : null;
    }, { passive: true });
    card.addEventListener('touchmove', (e) => {
        if (!touch0 || e.touches.length !== 1) return;
        if (!touch0.lock) touch0.lock = lockOf({ dx: e.touches[0].clientX - touch0.x, dy: e.touches[0].clientY - touch0.y });
        if ((touch0.lock === 'up' || touch0.lock === 'x') && e.cancelable) e.preventDefault();
    }, { passive: false });
    card.addEventListener('touchend', () => { touch0 = null; }, { passive: true });
    card.addEventListener('touchcancel', () => { touch0 = null; }, { passive: true });
    card.addEventListener('dragstart', (e) => e.preventDefault());

    // ----- The bar (click or drag anywhere on it): never the card's swipe -----
    let seeking = false;
    let seekP = 0;
    let full = false; // the bar is the whole song (its length known)
    const pAt = (e) => { const r = seekBar.getBoundingClientRect(); return r.width > 0 ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) : 0; };
    seekBar.addEventListener('pointerdown', (e) => {
        if (!shown || !seek.classList.contains('is-on') || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        e.stopPropagation();
        seeking = true;
        seekP = pAt(e);
        seek.classList.add('is-seeking');
        try { seekBar.setPointerCapture(e.pointerId); } catch { /* fine */ }
        paint();
    });
    seekBar.addEventListener('pointermove', (e) => { if (seeking) { seekP = pAt(e); paint(); } });
    const seekEnd = (cancel) => {
        if (!seeking) return;
        seeking = false;
        seek.classList.remove('is-seeking');
        if (!cancel && shown && full) wholeAt(shown, seekP);
        else if (!cancel && shown && ctl.cardId === shown.id) ctl.seek(seekP);
        paint();
    };
    /**
     * A point of the whole song's bar (30 Nov.): the song found on his sources (songId: his copy, else by name, as
     * « Écouter avec »), played by the main player from there; the preview stops. Never Deezer's audio past its 30 s.
     */
    /** A point of the whole song's bar: moved there when the main player plays it already, else started from there. */
    function wholeAt(c, p) {
        const w = wholeOf(c);
        // In the main player, loaded or not yet: moved, never started again (a second click while it loaded sent it back
        // to its start).
        if (w) {
            const mine = ++handing; // a start still waiting gives way
            if (w.d > 0) { try { player.seek(Math.max(0, Math.min(0.995, p)) * w.d); } catch { /* gone */ } }
            if (!w.playing) { try { player.play(); } catch { /* gone */ } }
            settle(c, w.id, p, mine);
            return;
        }
        // Still looked for (the click before): the same search, the new point.
        if (pending && pending.card === c.id && pending.looking) { pending.p = p; repaint(); return; }
        playWhole(c, p);
    }
    let pending = null; // { card, p, looking }: the point asked for, until the song is there
    /** The bar kept at the point asked for until the player plays from there. */
    function settle(c, id, p, mine) {
        pending = { card: c.id, p, looking: false };
        repaint();
        const key = ('swipe:' + c.id).slice(0, 200);
        seekWhenReady({ player, id, p, alive: () => mine === handing, same: (st) => !!st.ctx && st.ctx.key === key })
            .then(() => { if (mine === handing) { pending = null; repaint(); } });
    }
    async function playWhole(c, p) {
        const mine = ++handing;
        let id = '';
        const want = pending = { card: c.id, p, looking: true };
        repaint();
        try { id = await songId(deps.library, c); } catch { id = ''; }
        if (mine !== handing) return;
        p = want.p;
        const ok = !!(id && player && typeof player.playTracks === 'function') && (() => {
            ctl.handOver();
            try { return player.playTracks([id], 0, ('swipe:' + c.id).slice(0, 200), t('swipe.title')) !== false; } catch { return false; }
        })();
        if (!ok) {
            // Not on any of his sources: the bar becomes the preview's own, played from the point asked for.
            pending = null;
            c._noWhole = true;
            deps.toast(t('swipe.fullNone'));
            if (shown === c) heard(Promise.resolve(ctl.play(c)).then((r) => { if (p > 0.005) ctl.seek(p); return r; }));
            repaint();
            return;
        }
        byHover = false;
        settle(c, id, p, mine);
    }
    seekBar.addEventListener('pointerup', () => seekEnd(false));
    seekBar.addEventListener('pointercancel', () => seekEnd(true));
    for (const ev of ['touchstart', 'touchmove']) seekBar.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    // The bar by the keyboard: 5 s with Page Up / Page Down, Home and End (the arrows swipe).
    seekBar.addEventListener('keydown', (e) => {
        // The whole song's bar: Enter plays it from the start.
        if (full) { if (shown && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); wholeAt(shown, 0); } return; }
        const pr = ctl.progress();
        if (!shown || ctl.cardId !== shown.id) return;
        const step = 5 / Math.max(1, pr.d);
        const to = e.key === 'PageUp' ? pr.p + step : e.key === 'PageDown' ? pr.p - step : e.key === 'Home' ? 0 : e.key === 'End' ? 0.98 : null;
        if (to == null) return;
        e.preventDefault();
        e.stopPropagation();
        ctl.seek(to);
    });

    // ▶ (29 Nov., Lucas): from the start. Heard because the pointer rests on the card, or paused: again from 0; started
    // by a click and playing: paused.
    play.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!shown) return;
        // The whole song of this card in the main player: ▶ pauses it, or goes on with it.
        const whole = wholeOf(shown);
        if (whole) { try { if (whole.playing) player.pause(); else player.play(); } catch { /* gone */ } repaint(); return; }
        const mine = ctl.cardId === shown.id;
        if (mine && ctl.playing() && !byHover) { heard(ctl.flip(shown)); return; }
        byHover = false;
        if (mine) ctl.seek(0);
        heard(ctl.play(shown));
    });
    skipB.addEventListener('click', () => act('skip'));
    seeB.addEventListener('click', () => act('see'));
    if (addB) addB.addEventListener('click', () => { deck.addToPlaylist(shown).catch(() => {}); });
    keepB.addEventListener('click', () => act('keep'));

    // The pointer on the card plays its preview, no click (29 Nov., Lucas: « je peux swiper et entendre le son »), at
    // once on entering and silent at once on leaving (no delay, 29 Nov. evening: « zéro latence »): only with a mouse,
    // never over his own music (createListening.hover), and it stops when the pointer leaves, unless ▶ was pressed.
    // The top card's preview is warmed beforehand (warmPreviews) so the sound starts with the pointer.
    let pointerIn = false;
    let byHover = false;
    function startHover() {
        if (!pointerIn || !shown || drag) return;
        paint(); // the whole song's bar shows with the pointer
        if (ctl.cardId === shown.id && ctl.playing()) return;
        heard(ctl.hover(shown));
        byHover = ctl.cardId === shown.id;
    }
    one.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { pointerIn = true; startHover(); } });
    one.addEventListener('pointerleave', (e) => {
        if (e.pointerType !== 'mouse') return;
        pointerIn = false;
        if (byHover) { byHover = false; ctl.unhover(); }
        repaint();
    });

    const keys = {
        sec,
        onKey(e) {
            const a = keyAction(e.key);
            if (a === 'undo') { if (!state.canUndo) return false; deck.undo(); return true; }
            if (!shown) return false;
            if (a === 'play') { heard(ctl.flip(shown)); return true; }
            if (a === 'keep' || a === 'skip' || a === 'see') { act(a); return true; }
            return false;
        },
    };
    keyed.add(keys);
    listenKeys();

    // The deck changed (a gesture, the next batch, an undo): the card on top drawn, coming in from behind.
    let lastIndex = state.index;
    const unwatch = deck.watch(() => {
        const back = state.index < lastIndex;
        lastIndex = state.index;
        render(back ? 'undo' : 'next');
    });
    painters.add(paint);
    // Also when the section is put on the page (Home builds it before inserting it): its state painted then.
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { syncSide(); paint(); }).observe(one);

    // Beside the carousel (swipe-core.js sideMode; swipe.css .sw--side): its words and its three buttons go onto the
    // cover, the same elements (no copy), and back under it anywhere else. Looked at when the section is laid out, when
    // the page changes width (the window, the playlists' bar or the friends' panel; 3 Dec.), and when the page gets
    // its carousel (desk-layout.js adds it after the section). The page's width does not depend on the card's place:
    // no back and forth.
    let sideWatch = null;
    let pageWatch = null;
    let stopped = false;
    function syncSide() {
        if (stopped) return; // a frame queued by pageWatch after stop()
        const page = sec.parentElement;
        const on = sideMode({
            deskLayout: document.documentElement.dataset.deskLayout,
            pageWidth: page && page.isConnected ? page.getBoundingClientRect().width : 0,
            hasHero: !!(page && page.querySelector(':scope > .desk-hero')),
            hasTiles: !!(page && page.querySelector(':scope > .tiles')),
            sheet: onSheet(),
        });
        if (page && !sideWatch && typeof MutationObserver === 'function') {
            sideWatch = new MutationObserver(() => syncSide());
            sideWatch.observe(page, { childList: true });
        }
        if (page && !pageWatch && typeof ResizeObserver === 'function') {
            pageWatch = new ResizeObserver(() => requestAnimationFrame(syncSide));
            pageWatch.observe(page);
        }
        if (on === sec.classList.contains('sw--side')) return;
        sec.classList.toggle('sw--side', on);
        if (on) card.append(words, acts);
        else one.append(words, acts);
        const cover = on && onSheet() && shown && art.querySelector('.sw-card__img');
        if (cover) requestAnimationFrame(() => frost(cover, shown.cover));
    }
    window.addEventListener('resize', syncSide);
    function stop() {
        stopped = true;
        unwatch(); painters.delete(paint); keyed.delete(keys);
        warmPreviews([]);
        window.removeEventListener('resize', syncSide);
        if (sideWatch) { sideWatch.disconnect(); sideWatch = null; }
        if (pageWatch) { pageWatch.disconnect(); pageWatch = null; }
    }
    render();
    deck.topUp();
}
