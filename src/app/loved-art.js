// The picture of « Loved »: the one he chose (playlist-art.js, « Modifier » on its page), else a white heart on its
// blue tile, the same wherever the list shows: Home, the side bar, the library, its page.

import { h, art, thumb } from './dom.js';
import { icon } from './icons.js';
import { playlistArt } from './playlist-art.js';
import './loved-art.css';

export const LOVED_ID = 'liked';

/** `cls`: the place's own class; `size`: the heart's, in px; `px`: how large a chosen picture is asked. */
export function lovedArt({ cls = '', size = 34, px = 400, own = undefined } = {}) {
    const src = own === undefined ? playlistArt(null, LOVED_ID) : own;
    if (src) return art(thumb(src, px), { cls, alt: '' });
    return h('span', { class: `${cls} loved-art`, 'aria-hidden': 'true' }, icon('likedOn', { size }));
}
