// The covers a mix wears (mix-art.js), in the order of its songs: the first song's in front. A song that came without
// its cover is looked up by its name (artist-photos.js keeps the answers), a few at most.

import { coversOf } from './home-carousel.js';
import { namedCover } from './artist-photos.js';

/**
 * Three covers at most, each once, of the first songs of `list` (ids, tracks, or { name, artist, snapshot }).
 * `find`: how a cover is looked up by name (tests).
 */
export async function firstCovers(library, list, { max = 3, tries = 6, find = namedCover } = {}) {
    const songs = (list || []).map((x) => (typeof x === 'string' ? library.getTrackSync(x) : x)).filter(Boolean);
    const head = songs.slice(0, tries);
    const known = (x) => coversOf(library, [x], 1)[0] || (x.snapshot && x.snapshot.cover) || '';
    const got = await Promise.all(head.map((x, i) => known(x) || (i < max ? Promise.resolve(find({ title: x.title || x.name || '', artist: x.artist || '' })).catch(() => '') : '')));
    const out = [...new Set(got.filter(Boolean))];
    for (const x of songs.slice(tries)) {
        if (out.length >= max) break;
        const c = known(x);
        if (c && !out.includes(c)) out.push(c);
    }
    return out.slice(0, max);
}
