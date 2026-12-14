// The phone's search results in ONE list (Lucas, 8 nov.: artists, albums and
// songs were in separate blocks, the one he wanted often far down): every
// local result scored against what was typed, best first. Pure: views.js
// draws the rows.

// Lower case, no accents, single spaces: « Beyoncé » is found by « beyonce ».
export function normSearch(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// How well `name` answers `q` (both normSearch'ed): the whole name, its
// start, a word's start, anywhere in it, or not at all.
export function matchScore(name, q) {
    if (!q || !name) return 0;
    if (name === q) return 100;
    if (name.startsWith(q)) return 80;
    if ((' ' + name).includes(' ' + q)) return 60;
    if (name.includes(q)) return 40;
    return 0;
}

// Same score: an artist before an album, an album before a song.
const KIND_BONUS = { artist: 6, album: 3, track: 0 };

// → [{ kind: 'artist' | 'album' | 'track', item, score }], best first, the
// library's own order between equals. A few artists and albums at most (the
// best ones), every song. A result matched by another field (a song by its
// artist, a search filter) still shows, under the direct matches; a song of
// an artist typed in full comes right under that artist.
export function rankSearch(query, { artists = [], albums = [], tracks = [] } = {}, { maxArtists = 3, maxAlbums = 4 } = {}) {
    const q = normSearch(query);
    const side = (name) => matchScore(normSearch(name), q) * 0.5;
    const scored = (kind, list, main, other) => list.map((item, i) => {
        const direct = matchScore(normSearch(main(item)), q);
        const by = other ? Math.max(0, ...other(item).map(side)) : 0;
        return { kind, item, i, score: Math.max(direct, by, 1) + KIND_BONUS[kind] };
    });
    const best = (list, n) => list.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, n);
    const out = [
        ...best(scored('artist', artists, (a) => a.name), maxArtists),
        ...best(scored('album', albums, (a) => a.title, (a) => [a.artist]), maxAlbums),
        ...scored('track', tracks, (x) => x.title, (x) => [x.artist, x.album]),
    ];
    const order = { artist: 0, album: 1, track: 2 };
    out.sort((a, b) => b.score - a.score || order[a.kind] - order[b.kind] || a.i - b.i);
    return out.map(({ kind, item, score }) => ({ kind, item, score }));
}
