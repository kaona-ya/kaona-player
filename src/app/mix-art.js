// The picture of a mix, drawn by us: three sleeves in a fan, the first in front, one behind at each side. They are the
// covers of the mix's own songs (an artist's mix: of their latest releases); until these come, plain sleeves of the
// mix's colour (mobile.css .mix-art). No words on it: the card, the page and the poster say its name beside.

import { h, art, thumb } from './dom.js';
import { strictCover } from './spotify-brand.js';

/** The addresses in a list of covers, whatever they come as. */
export const coverUrls = (list) => (Array.isArray(list) ? list : []).map((c) => (typeof c === 'string' ? c : c && (c.src || c.url || c.cover))).filter(Boolean);

/**
 * The fan of a mix. `kind`: its colour (.mix-art--…). `bare`: without its tile, for a poster that has a colour.
 * A strict account's Spotify covers are neither covered nor cut: the first one, whole.
 */
export function mixArt(kind, covers = [], { cls = 'card__art', size = 400, bare = false } = {}) {
    const urls = coverUrls(covers).slice(0, 3);
    if (urls.some(strictCover)) return art(thumb(urls[0], size), { cls });
    const sleeve = (i, side) => {
        const el = h('div', { class: 'mix-art__s mix-art__s--' + side });
        if (urls[i]) el.append(art(thumb(urls[i], i ? Math.round(size / 2) : size), { cls: 'mix-art__img' }));
        return el;
    };
    return h('div', { class: `${cls} mix-art mix-art--${kind}${bare ? ' mix-art--bare' : ''}`, 'aria-hidden': 'true' },
        h('div', { class: 'mix-art__in' }, sleeve(2, 'right'), sleeve(1, 'left'), sleeve(0, 'front')));
}

// The pictures on screen whose mix was still being made: asked again once it is (views.js refreshMixCovers).
const waiting = new Set();
export function onMixesMade(el, load) {
    if (waiting.size > 80) for (const w of [...waiting]) if (!w.el.isConnected) waiting.delete(w);
    waiting.add({ el, load });
}
export function mixesMade() { for (const w of waiting) w.load(); }
