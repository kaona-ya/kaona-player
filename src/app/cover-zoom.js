// A click on a playlist's cover, at the top of its page, opens it big in the
// middle of the window, leaning toward the pointer (cover-tilt.js), as the
// full-screen « now playing » cover does (Lucas, 6 nov.). A click anywhere
// or Échap closes it. One listener for every page (views.js draws them
// again at each visit). Every page's hero since 21 Nov. (Lucas): an album, a
// playlist, a mix, a release, a song, and the artist's round photo (kept round).

import { h, thumb } from './dom.js';
import { attachTilt } from './cover-tilt.js';
import { t as tr } from './i18n.js';
import { strictNow } from './spotify-brand.js';
import './playlist-glass.css';

// Not the queue's « now playing » (its own small hero).
const SELECTOR = '.page .hero:not(.hero--now) > .hero__art:not(.art--empty)';

// A server's small picture asked bigger (Subsonic `size`, Jellyfin `maxWidth`), and a public one at its large
// size (Deezer 1000, Spotify 640, Last.fm 770, iTunes 1000: dom.js thumb). Lucas, 20 Nov.: the page's 200 px
// covers, shown big, were blurry.
export function bigger(url) {
    const u = String(url || '');
    if (!u || u.startsWith('data:') || u.startsWith('blob:')) return u;
    return String(thumb(u, 1000) || u).replace(/([?&](?:size|maxWidth|maxHeight|fillWidth|fillHeight)=)\d+/g, '$11200');
}

// A picture of the page, big: its large address, the page's own if that one fails.
function bigImg(img, cls) {
    const small = img.currentSrc || img.getAttribute('src') || img.getAttribute('data-src') || '';
    const pic = h('img', { class: cls, src: bigger(small), alt: img.alt || '', draggable: 'false', decoding: 'async' });
    pic.addEventListener('error', () => { if (small && pic.getAttribute('src') !== small) pic.src = small; }, { once: true });
    return pic;
}

let openEl = null;

function close() {
    const el = openEl;
    if (!el) return;
    openEl = null;
    document.removeEventListener('keydown', onKey, true);
    el.classList.remove('is-on');
    if (el._untilt) el._untilt();
    setTimeout(() => el.remove(), 220);
}

function onKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
}

export function openCoverZoom(source) {
    close();
    let pic;
    if (source.tagName === 'IMG') pic = bigImg(source, 'k-czoom__img');
    else if (source.classList.contains('art-mosaic')) {
        // A mix's four covers (mix-view.js, Lucas, 20 Nov.: « une seule petite pochette, floue »): the same four, big.
        pic = h('div', { class: 'k-czoom__img k-czoom__mosaic art-mosaic', 'aria-hidden': 'true' },
            ...[...source.children].map((c) => (c.tagName === 'IMG' ? bigImg(c, 'art-mosaic__cell') : c.cloneNode(true))));
    } else {
        // A drawn cover (a mix's colours and its name): the same, with its own classes.
        pic = source.cloneNode(true);
        pic.classList.remove('hero__art', 'hero__art--mix', 'hero__art--sm');
        pic.classList.add('k-czoom__img', 'k-czoom__drawn');
    }
    // The artist's photo stays a round portrait (views.js viewArtist, sc-artist-view.js).
    const round = !!(source.closest && source.closest('.page--artist')) || source.classList.contains('hero__art--round');
    const card = h('div', { class: 'k-czoom__card' + (round ? ' k-czoom__card--round' : '') }, pic, h('span', { class: 'k-czoom__sheen', 'aria-hidden': 'true' }));
    // A tap closes it; a finger dragged on it leans the cover instead (attachTilt `touch`).
    const el = h('div', { class: 'k-czoom', role: 'dialog', 'aria-modal': 'true', 'aria-label': source.alt || tr('common.close'), onclick: () => { if (card.kaonaDragged) { card.kaonaDragged = false; return; } close(); } }, card);
    document.body.append(el);
    el._untilt = attachTilt(card, el, { touch: true });
    openEl = el;
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-on')));
}

export function setupCoverZoom() {
    if (typeof document === 'undefined') return;
    document.addEventListener('click', (e) => {
        const art = e.target.closest && e.target.closest(SELECTOR);
        if (!art || e.button !== 0) return;
        // A strict account's Spotify cover stays as Spotify gives it: no zoom, no lean.
        if (art.getAttribute('data-svc') === 'spotify' && strictNow()) return;
        // A long press on the artist's photo opened its menu (views.js artistPhotoMenu): not the zoom as well.
        if (document.querySelector('.asheet-wrap')) return;
        e.preventDefault();
        openCoverZoom(art);
    });
}
