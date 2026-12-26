// The outline of a screen still on its way (Lucas, 7 nov.: « premium »).
// app.js render() shows it when a screen takes more than 140 ms to build (a
// SoundCloud artist, a Spotify playlist, a slow server): the tap answers at
// once, the screen slides in, its content fades in over it when it comes.
// Its shape follows the screen: a cover and rows for an album, a playlist or
// an artist, a title and cards elsewhere.

import { h } from './dom.js';

const WITH_ROWS = new Set(['album', 'artist', 'playlist', 'kaona-playlist', 'server-playlist', 'sc-artist', 'mix', 'radio', 'liked', 'recent', 'tracks', 'top', 'blend']);

const bar = (cls, style = '') => h('span', { class: 'skel ' + cls, style });

/** `n` rows of songs still on their way. */
export const skeletonRows = (n) => Array.from({ length: n }, (_, i) => h('div', { class: 'skel-row', 'aria-hidden': 'true' }, bar('skel-row__art'),
    h('div', { class: 'skel-row__txt' }, bar('skel-line', `width: ${48 + ((i * 37) % 40)}%`), bar('skel-line skel-line--sub', `width: ${28 + ((i * 23) % 30)}%`))));

export function skeletonPage(head, { hero = false } = {}) {
    const page = h('div', { class: 'page page--skel' + (hero ? ' page--home has-hero' : ''), 'aria-busy': 'true' });
    // A phone's Home: its carousel from the top of the screen, the chips, the tiles.
    if (hero) {
        page.append(bar('skel-hero-top'), h('div', { class: 'home-kinds' }, bar('skel-chip'), bar('skel-chip'), bar('skel-chip')));
        const tiles = h('div', { class: 'tiles' });
        for (let i = 0; i < 6; i++) tiles.append(bar('skel-tile'));
        page.append(tiles);
        return page;
    }
    if (WITH_ROWS.has(head)) {
        page.append(h('div', { class: 'skel-hero' },
            bar('skel-hero__art'),
            h('div', { class: 'skel-hero__txt' }, bar('skel-line', 'width: 34%'), bar('skel-line skel-line--title', 'width: 72%'), bar('skel-line', 'width: 52%'))));
        page.append(...skeletonRows(9));
    } else {
        page.append(bar('skel-line skel-line--title', 'width: 46%; margin: 6px 0 18px'));
        const grid = h('div', { class: 'skel-grid' });
        for (let i = 0; i < 6; i++) grid.append(h('div', { class: 'skel-card' }, bar('skel-card__art'), bar('skel-line', 'width: 80%'), bar('skel-line skel-line--sub', 'width: 55%')));
        page.append(grid);
    }
    return page;
}
