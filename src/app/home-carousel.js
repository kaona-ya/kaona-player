// « Pour toi » on a phone, at the top of Home (Lucas, 8 Nov., as Kaona Video's
// on the iPhone): Mix du jour, Découvertes du jour, the mix
// of this time of day, Nouveautés, the forgotten classics. Since 12 Nov. each
// one takes the whole width, from the top of the screen (no bar above it, no
// gap beside it): the cover of one of its songs, whole, fading into the page,
// the current one turning through a few of them. The covers slide slower than
// the card and the title faster, floating in front (depth); the Play pill
// takes the cover's colour.

import { h, thumb } from './dom.js';
import { t } from './i18n.js';
import { applyTint } from './tint.js';
import { icon } from './icons.js';

/** Four covers at most, each once, of the songs `ids` (library.getTrackSync). */
export function coversOf(library, tracksOrIds, max = 4) {
    const out = [];
    for (const x of tracksOrIds || []) {
        const tr = typeof x === 'string' ? (library.getTrackSync(x) || (library.playerTrackSync && library.playerTrackSync(x))) : x;
        const c = tr && tr.cover;
        if (c && !out.includes(c)) out.push(c);
        if (out.length >= max) break;
    }
    return out;
}

/**
 * The songs of a card in the order of the day: the same list starts at another
 * song each day, so the card's picture changes even when the list does not
 * (Lucas, 12 Nov.: the same picture for days).
 */
export function dayOrder(list, day = Math.floor(Date.now() / 86400000)) {
    const l = Array.isArray(list) ? list : [];
    if (l.length < 2) return l.slice();
    const start = ((Math.floor(day) % l.length) + l.length) % l.length;
    return [...l.slice(start), ...l.slice(0, start)];
}

// The covers of a card, one layer each; the first one shown. Others were
// there (the mix of the day made since): they fade into the new ones.
function fillBg(bg, covers) {
    const old = [...bg.children];
    const layers = covers.map((u) => h('i', { class: 'hero-card__cover', style: { backgroundImage: `url("${u}")` } }));
    bg.classList.toggle('has-covers', covers.length > 0);
    if (!old.length || typeof requestAnimationFrame !== 'function') {
        bg.replaceChildren(...layers);
        if (layers[0]) layers[0].classList.add('is-on');
        return;
    }
    for (const o of old) o.classList.add('is-old');
    bg.append(...layers);
    requestAnimationFrame(() => {
        for (const o of old) o.classList.remove('is-on');
        if (layers[0]) layers[0].classList.add('is-on');
        setTimeout(() => { for (const o of old) o.remove(); }, 1400);
    });
}

// The carousel built last: Home's, even while another screen shows. Its cards
// load their covers again when the mixes of the day are made (app.js
// warmMixes, « Autre mix »): left on Home for days, the app kept the pictures
// of the day it was drawn (Lucas, 12 Nov.).
let reloadLive = null;
export function refreshHomeCarousel() {
    if (reloadLive) reloadLive();
}

// A card is as wide as the screen (about 400 px): a picture much smaller than
// this looks blurred there (Lucas, 9 Nov.). Loaded first (then in the cache
// for the card); the sharp ones kept (SoundCloud's 500 px, Spotify's 640 and
// above), else the largest of them.
export const SHARP_PX = 480;
// What a card asks of thumb(): the screen's width at two pixels a point at
// least, where the source has it (Jellyfin, Deezer; Spotify stops at 640).
export const HERO_PX = 1200;
export function keepSharp(sized) {
    const ok = sized.filter((s) => s.w >= SHARP_PX).map((s) => s.url);
    if (ok.length) return ok;
    const best = sized.filter((s) => s.w > 0).sort((a, b) => b.w - a.w)[0];
    return best ? [best.url] : [];
}
function sharpCovers(urls) {
    if (typeof Image === 'undefined') return Promise.resolve(urls);
    return Promise.all(urls.map((url) => new Promise((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve({ url, w: Math.min(img.naturalWidth, img.naturalHeight) });
        img.onerror = () => resolve({ url, w: 0 });
        img.src = url;
    }))).then(keepSharp);
}

/**
 * The carousel. Each item: { kind, route, title, meta, covers? or loadCovers()
 * (a promise of cover addresses), playable }. `go(route)` opens a card;
 * `play(item)` starts it without opening it (the pill); `haptic()` ticks
 * (mobile.js). Null with no item.
 */
export function homeCarousel(items, { go, play, haptic = () => {} }) {
    if (!items || !items.length) return null;
    const dots = h('div', { class: 'hero-cards__dots', 'aria-hidden': 'true' }, items.map(() => h('span')));
    const bgs = [];
    const reloads = [];
    const cards = items.map((it) => {
        // Until its covers come: the mix's own colours (mobile.css .mix-art).
        const bg = h('div', { class: 'hero-card__bg' + (it.kind ? ` hero-card__bg--${it.kind}` : ''), 'aria-hidden': 'true' });
        bgs.push(bg);
        const card = h('article', {
            class: 'hero-card', role: 'button', tabindex: '0', 'aria-label': it.title,
            onclick: () => go(it.route),
            onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(it.route); } },
        },
        bg,
        h('div', { class: 'hero-card__scrim', 'aria-hidden': 'true' }),
        h('div', { class: 'hero-card__body' },
            h('h2', { class: 'hero-card__title' }, it.title),
            it.meta ? h('div', { class: 'hero-card__meta' }, it.meta) : null,
            it.playable === false ? null : h('button', { type: 'button', class: 'hero-card__play', onclick: (e) => { e.stopPropagation(); haptic(); play(it); } },
                icon('play', { size: 15 }), h('span', null, t('common.play')))));
        // The card is as wide as the screen: the largest picture each source gives.
        let shownKey = '';
        const show = async (covers) => {
            if (!covers || !covers.length) return;
            // Four at most are shown: no more are loaded (they are large, and
            // there are five cards: mobile data).
            const four = covers.slice(0, 4);
            const key = four.join(' ');
            if (key === shownKey) return;
            const sharp = await sharpCovers(four.map((u) => thumb(u, HERO_PX)));
            if (!sharp.length) return;
            shownKey = key;
            fillBg(bg, sharp);
            applyTint(card, sharp[0]);
        };
        const load = () => {
            if (it.covers && it.covers.length) show(it.covers);
            else if (typeof it.loadCovers === 'function') Promise.resolve().then(it.loadCovers).then(show).catch(() => {});
        };
        reloads.push(load);
        load();
        return card;
    });
    reloadLive = () => { for (const load of reloads) load(); };
    const track = h('div', { class: 'hero-cards__track' }, cards);
    const root = h('section', { class: 'hero-cards is-hero', 'aria-label': t('views.home.forYou') }, track, items.length > 1 ? dots : null);

    // The current card turns through its covers, one every few seconds.
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    let turn = null;
    const turnCovers = (i) => {
        clearInterval(turn);
        turn = null;
        if (still) return;
        turn = setInterval(() => {
            if (!root.isConnected) { clearInterval(turn); return; }
            const layers = [...bgs[i].children].filter((l) => !l.classList.contains('is-old'));
            if (layers.length < 2) return;
            const at = layers.findIndex((l) => l.classList.contains('is-on'));
            if (at >= 0) layers[at].classList.remove('is-on');
            layers[(at + 1) % layers.length].classList.add('is-on');
        }, 4500);
    };

    // The middle card forward, the page dots, the depth: worked out once a
    // frame while it scrolls (a handful of cards).
    let frame = 0;
    let current = -1;
    const update = () => {
        frame = 0;
        // Not laid out yet (the page is built before it is shown, or its frame is hidden): no
        // width to measure, and a card measured at 0 came out half a card to the right until
        // the first scroll (Lucas, 13 nov.). The cards keep their place; measured when sized.
        if (!track.clientWidth) return;
        const mid = track.scrollLeft + track.clientWidth / 2;
        let best = 0;
        let bestDist = Infinity;
        cards.forEach((card, i) => {
            const w = card.offsetWidth || 1;
            const offset = Math.max(-1, Math.min(1, (card.offsetLeft + w / 2 - mid) / w));
            if (Math.abs(offset) < bestDist) { bestDist = Math.abs(offset); best = i; }
            card.style.setProperty('--offset', offset.toFixed(3));
            card.style.setProperty('--dist', Math.abs(offset).toFixed(3));
        });
        if (best === current) return;
        // A tick when the card changes under the finger, not at the first drawing.
        if (current >= 0) haptic();
        current = best;
        cards.forEach((card, i) => card.classList.toggle('is-current', i === best));
        [...dots.children].forEach((d, i) => d.classList.toggle('is-on', i === best));
        turnCovers(best);
    };
    track.addEventListener('scroll', () => { if (!frame) frame = requestAnimationFrame(update); }, { passive: true });
    requestAnimationFrame(update);
    // And whenever the carousel gets its size or changes it (first layout, rotation).
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (!frame) frame = requestAnimationFrame(update); }).observe(track);
    return root;
}
