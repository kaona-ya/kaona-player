// Kaona Player, cross recommendations (cross.js), the parts with no page nor
// library under them: which artists count as « listened to a lot », and which
// album is a film's soundtrack. scripts/check-cross.mjs tries them.
//
// What can be known here, and what cannot: an album is a film's soundtrack when
// its TITLE says so (« Drive (Original Motion Picture Soundtrack) », « Amélie :
// bande originale du film ») or when it carries the film's title and is by the
// film's composer. A song merely heard in a film, on an album that is not its
// soundtrack, is not knowable from the library: that asks an outside database.

// Letters and digits of any script, lower case, accents off, the rest as spaces.
export function foldText(s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const LEADING_ARTICLE = /^(the|les|le|la|l|los|las|el|un|une|a|an) /;
// A title as two libraries may write it: « The Social Network » and « Social Network ».
export function titleKey(s) {
    return foldText(s).replace(LEADING_ARTICLE, '');
}

// ----- the artists listened to most ----------------------------------------

const NOT_AN_ARTIST = new Set([
    'various artists', 'various', 'va', 'artistes divers', 'divers', 'multi interpretes', 'compilation',
    'unknown', 'unknown artist', 'inconnu', 'artiste inconnu', 'soundtrack', 'original soundtrack', 'ost', 'bande originale', 'cast',
]);

/// A name worth looking for elsewhere: not « Various Artists », not one letter.
export function isArtistName(name) {
    const f = foldText(name);
    return f.length >= 2 && !NOT_AN_ARTIST.has(f);
}

/// The artists played most over the last `days`, a liked song counting double.
/// `plays`: [{ at, artist }]; `liked`: [{ artist }]. → [{ name, score }], best first.
export function tasteArtists({ plays = [], liked = [], now = Date.now(), days = 180, max = 12, minScore = 2 } = {}) {
    const since = now - days * 86400000;
    const byKey = new Map();
    const add = (name, n) => {
        if (!isArtistName(name)) return;
        const k = foldText(name);
        const e = byKey.get(k) || { name: String(name).trim(), score: 0 };
        e.score += n;
        byKey.set(k, e);
    };
    for (const p of plays) if (p && (Number(p.at) || 0) >= since) add(p.artist, 1);
    for (const t of liked) if (t) add(t.artist, 2);
    return [...byKey.values()].filter((e) => e.score >= minScore).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, max);
}

// ----- an album that is a film's soundtrack ---------------------------------

// What says « soundtrack » in an album's title. « OST », « BOF » and « B.O. » only written so
// (upper case, or with their dots): « bo » and « ost » are also words and names.
const MARK = /\b(original\s+(motion\s+picture|movie|film|television|tv|series|game|cast)?\s*(soundtrack|sound\s+track|score)|motion\s+picture\s+(soundtrack|score)|(music|songs|soundtrack|score)\s+(from|inspired\s+by|of|to)\s+(and\s+inspired\s+by\s+)?(the\s+)?((original|netflix|hbo|amazon|apple\s+tv\+?|disney\+?)\s+)*(motion\s+picture|film|movie|series|tv\s+series|television\s+series|mini\s*series|documentary)|soundtrack|sound\s+track|bande[\s-]+originale|musiques?\s+(originales?\s+)?(du|de|des)\s+(la\s+)?(films?|s[ée]ries?)|musique\s+de\s+film)\b/i;
const MARK_WRITTEN = /(^|[\s([\-–—:])(O\.S\.T\.?|OST|B\.O\.F\.?|BOF|B\.O\.)(?=$|[\s)\]\-–—:,])/;
// What is left around the film's name once the mark is out.
const EDGES = /^[\s\-–—:|,./«»"“”'’]+|[\s\-–—:|,./«»"“”'’]+$/g;
const AFTER = /^(du\s+film|de\s+la\s+s[ée]rie|du\s+documentaire|de\s+|du\s+|from\s+|to\s+|of\s+|for\s+)?(the\s+(motion\s+picture|film|movie|series)\s+)?/i;
const BEFORE = /((the\s+)?(original|official|complete)\s*|music\s+from\s*)$/i;
const VOLUME = /[\s,:\-–—]+(vol(ume)?\.?|season|saison|pt\.?|disc|cd)\s*\d+\s*$/i;
const BRACKETS = /\s*[([][^)\]]*[)\]]/g;

const tidy = (s) => String(s || '').replace(BRACKETS, ' ').replace(EDGES, '').replace(/\s+/g, ' ').trim();

/// The film an album's title names, when the title says it is a soundtrack:
/// { film, alt } (`alt`: the name before « : » or « - », for « Guardians of
/// the Galaxy: Awesome Mix Vol. 1 »), or null.
export function soundtrackOf(albumTitle) {
    const title = String(albumTitle || '').trim();
    if (!title) return null;
    let film = '';
    // In brackets: « Drive (Original Motion Picture Soundtrack) [Deluxe] ».
    const groups = [...title.matchAll(/[([]([^)\]]*)[)\]]/g)];
    const marked = groups.find((g) => MARK.test(g[1]) || MARK_WRITTEN.test(' ' + g[1] + ' '));
    if (marked) {
        film = tidy(title.slice(0, marked.index) + ' ' + title.slice(marked.index + marked[0].length));
        // « (Music from the Motion Picture) » after nothing: the name is elsewhere, or nowhere.
        if (!film) film = tidy(marked[1].replace(MARK, ' ').replace(MARK_WRITTEN, ' ').replace(AFTER, ''));
    } else {
        const bare = title.replace(BRACKETS, ' ');
        const m = MARK.exec(bare) || MARK_WRITTEN.exec(bare);
        if (!m) return null;
        const before = tidy(bare.slice(0, m.index).replace(BEFORE, ''));
        const after = tidy(bare.slice(m.index + m[0].length).replace(EDGES, '').replace(AFTER, ''));
        film = before || after;
    }
    film = film.replace(VOLUME, '').replace(EDGES, '').trim();
    if (foldText(film).length < 2) return null;
    const cut = /^(.{2,}?)\s*(?::|\s[-–—]\s)\s*.+$/.exec(film);
    const alt = cut && foldText(cut[1]).length >= 2 ? [cut[1].trim()] : [];
    return { film, alt };
}

const near = (a, b, by = 1) => !(a > 0) || !(b > 0) || Math.abs(a - b) <= by;
const bothKnown = (a, b) => a > 0 && b > 0;

/// How surely `album` is `film`'s soundtrack, 0 (no) to 100.
/// film: { title, originalTitle, year, composers }; album: { title, artist, year }.
export function soundtrackScore(film, album) {
    if (!film || !album) return 0;
    const names = [film.title, film.originalTitle].map(titleKey).filter((k) => k.length >= 2);
    if (!names.length) return 0;
    const fy = Number(film.year) || 0;
    const ay = Number(album.year) || 0;
    const st = soundtrackOf(album.title);
    if (st) {
        // The whole name: surely it. Years apart (a reissue, or the remake's film): less so.
        if (names.includes(titleKey(st.film))) return near(fy, ay) ? 100 : 70;
        // The name before « : »: only with the film's year (« Dune: Part Two » is not « Dune »).
        if (st.alt.some((a) => names.includes(titleKey(a))) && bothKnown(fy, ay) && near(fy, ay)) return 85;
        return 0;
    }
    // No such word in the title: the film's own title, by the film's composer.
    const composers = (film.composers || []).map(foldText).filter(Boolean);
    const artist = ' ' + foldText(album.artist) + ' ';
    if (!composers.some((c) => artist.includes(' ' + c + ' '))) return 0;
    if (!names.includes(titleKey(tidy(album.title)))) return 0;
    return near(fy, ay) ? 80 : 60;
}

/// The album of `albums` that is `film`'s soundtrack, or null.
export function bestSoundtrack(film, albums = []) {
    let best = null;
    let top = 0;
    for (const a of albums) {
        const s = soundtrackScore(film, a);
        if (s > top || (s === top && s > 0 && best && (a.trackCount || 0) > (best.trackCount || 0))) { best = a; top = s; }
    }
    return top >= 60 ? best : null;
}

/// The liked songs that are on a soundtrack album, by album: what to ask the
/// video library for. `liked`: tracks ({ title, albumKey }); `albumOf(id)`:
/// the album ({ id, title, year }). → [{ film, alt, year, albumId, album, songs }].
export function likedSoundtracks(liked = [], albumOf = () => null, { max = 12, songs = 4 } = {}) {
    const byAlbum = new Map();
    for (const t of liked) {
        if (!t || !t.albumKey) continue;
        let e = byAlbum.get(t.albumKey);
        if (e === undefined) {
            const album = albumOf(t.albumKey);
            const st = album ? soundtrackOf(album.title) : null;
            e = st ? { film: st.film, alt: st.alt, year: Number(album.year) || 0, albumId: album.id, album: album.title, songs: [] } : null;
            byAlbum.set(t.albumKey, e);
        }
        if (e && t.title && !e.songs.includes(t.title)) e.songs.push(t.title);
    }
    return [...byAlbum.values()].filter(Boolean)
        .sort((a, b) => b.songs.length - a.songs.length || a.film.localeCompare(b.film))
        .slice(0, max)
        .map((e) => ({ ...e, songs: e.songs.slice(0, songs) }));
}
