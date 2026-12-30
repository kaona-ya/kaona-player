// The soundtrack of a film (Lucas's brainstorms, 13–14 Nov.: both had it; « au générique de fin, Écouter la
// bande originale »). Kaolu Player's Video mode names a film (its title, its year: frame-boot.js puts the
// button on the film's page), its Music mode looks for the album: in the library first, then in the
// catalogues (Spotify, SoundCloud). Pure: what to ask, and which album is that film's soundtrack.

const fold = (s) => String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// What an album's name or genre says when it is a film's music.
const MARKS = ['soundtrack', 'ost', 'bande originale', 'original score', 'motion picture', 'music from', 'musique du film', 'original music', 'score', 'bof', 'original series', 'original game'];

const hasMark = (text) => { const f = ' ' + fold(text) + ' '; return MARKS.some((m) => f.includes(' ' + m + ' ')); };

/** The searches to make, the most telling first. */
export function soundtrackQueries(title) {
    const t = String(title || '').trim();
    if (!t) return [];
    return [`${t} soundtrack`, `${t} bande originale`, t];
}

/**
 * How much an album looks like the film's soundtrack (0: not it).
 * The film's title must be in the album's; then its words (« Soundtrack », « Original Score »…) or its
 * genre say it is film music, and a year close to the film's helps.
 */
export function soundtrackScore(album, film) {
    const title = fold(film && film.title);
    const name = fold(album && (album.title || album.name || album.album));
    if (!title || !name) return 0;
    const inName = (' ' + name + ' ').includes(' ' + title + ' ');
    if (!inName) return 0;
    const genres = Array.isArray(album.genres) ? album.genres : (album.genre ? [album.genre] : []);
    const marked = hasMark(album.title || album.name || album.album) || genres.some((g) => hasMark(g) || fold(g) === 'stage screen');
    const exact = name === title;
    // The title alone is an album of that name (« Drive » by The Cars): only a marked one, or the exact
    // title with the film's year, is taken for its music.
    const filmYear = Number(film && film.year) || 0;
    const year = Number(album.year) || 0;
    const near = filmYear && year ? Math.abs(year - filmYear) <= 1 : false;
    if (!marked && !(exact && near)) return 0;
    let score = marked ? 60 : 30;
    if (exact || name.startsWith(title + ' ')) score += 20;
    if (near) score += 15;
    else if (filmYear && year && Math.abs(year - filmYear) > 3) score -= 20;
    return Math.max(1, score);
}

/** The albums that are the film's soundtrack, the likeliest first, none twice. */
export function pickSoundtracks(albums, film) {
    const seen = new Set();
    const out = [];
    for (const a of albums || []) {
        if (!a || seen.has(a.id)) continue;
        const score = soundtrackScore(a, film);
        if (score > 0) { seen.add(a.id); out.push({ album: a, score }); }
    }
    return out.sort((x, y) => y.score - x.score).map((x) => x.album);
}

/** Catalogue songs (Spotify, SoundCloud) kept when their album is the film's soundtrack, in the album's order. */
export function soundtrackTracks(tracks, film) {
    return (tracks || []).filter((t) => t && soundtrackScore({ title: t.album, year: t.year, genre: t.genre }, film) > 0);
}
