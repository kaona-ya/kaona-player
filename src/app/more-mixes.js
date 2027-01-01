// What fills « Pour toi » on a wide window, past the mixes of the day and of his genres: the songs he plays again and
// again, and a mix of each artist he listens to. Pure (tested): radio.js makes the mixes, views.js shows the cards.

export const SHOWN_MIN = 16; // cards wanted in all: a full row of a wide window
const DAY = 86400000;
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const NOBODY = /^(various( artists)?|artistes? divers|unknown( artist)?|artiste inconnu|va)$/;

/** « A feat. B », « A, B » → A. */
export const firstArtist = (name) => String(name || '').split(/,|&| feat\.? | ft\.? | x /i)[0].trim();

/** The songs played at least twice these last `days`, the most played first: their ids. */
export function repeatIds(plays, { now = Date.now(), days = 30, max = 40, ok = () => true } = {}) {
    const n = new Map();
    for (const p of plays || []) {
        const id = p && p.track && p.track.id;
        if (id && (Number(p.startedAt) || 0) >= now - days * DAY) n.set(id, (n.get(id) || 0) + 1);
    }
    return [...n].filter(([id, c]) => c > 1 && ok(id)).sort((a, b) => b[1] - a[1]).slice(0, max).map(([id]) => id);
}

/**
 * The artists to make a mix of: those of the songs played and liked (a like counts for two), then the library's own
 * `artists` [{ name, trackCount }]. Three songs at least, or there is no mix to make. `hidden`: folded names left out.
 */
export function mixArtists({ plays = [], liked = [], artists = [], hidden = null, max = 10 }) {
    const by = new Map();
    const add = (track, weight) => {
        const name = track && firstArtist(track.artist);
        const k = fold(name);
        if (!k || NOBODY.test(k)) return;
        const e = by.get(k) || { name, score: 0, songs: new Set() };
        e.score += weight;
        e.songs.add(track.id);
        by.set(k, e);
    };
    for (const p of plays) add(p && p.track, 1);
    for (const x of liked) add(x, 2);
    const own = new Map(artists.map((a) => [fold(a.name), a]));
    const songs = (k, e) => Math.max(e ? e.songs.size : 0, (own.get(k) || {}).trackCount || 0);
    const heard = [...by].filter(([k, e]) => songs(k, e) >= 3).sort((a, b) => b[1].score - a[1].score).map(([k, e]) => [k, (own.get(k) || e).name]);
    const rest = [...own].filter(([k]) => k && !by.has(k) && !NOBODY.test(k) && songs(k) >= 3).map(([k, a]) => [k, a.name]);
    return [...heard, ...rest].filter(([k]) => !(hidden && hidden.has(k))).slice(0, max).map(([, name]) => name);
}

/** The artists of `plays` (the newest first), each once, the last heard first; `among`: only those of that list. */
export function recentArtists(plays, { among = null, max = 12 } = {}) {
    const may = among && new Map(among.map((n) => [fold(n), n]));
    const out = new Map();
    for (const p of plays || []) {
        const name = p && p.track ? firstArtist(p.track.artist) : '';
        const k = fold(name);
        if (!k || NOBODY.test(k) || out.has(k) || (may && !may.has(k))) continue;
        out.set(k, may ? may.get(k) : name);
        if (out.size >= max) break;
    }
    return [...out.values()];
}

/**
 * The artist of each of Home's `n` artist mixes. `pins` ({ slot: name }): those he chose, which stay. The others turn
 * each `day`: one of his most played (`ranked`), then one heard lately (`recent`), and so on, each artist once.
 */
export function artistSlots({ ranked = [], recent = [], pins = {}, n = 4, day = 0 }) {
    const taken = new Set(Object.values(pins).map(fold));
    // The whole lists turn, the ones he chose with them: choosing one leaves the other cards as they are.
    const turn = (l) => { const at = l.length ? day % l.length : 0; return [...l.slice(at), ...l.slice(0, at)]; };
    const best = turn(ranked.slice(0, n * 3));
    const lately = turn(recent);
    const rest = ranked.slice(n * 3);
    const take = (...lists) => {
        for (const l of lists) while (l.length) { const x = l.shift(); if (!taken.has(fold(x))) { taken.add(fold(x)); return x; } }
        return '';
    };
    const out = [];
    const spare = [];
    for (let i = 0; i < n; i++) {
        const own = i % 2 ? take(lately, best, rest) : take(best, lately, rest);
        if (pins[i] && own) spare.push(own); // what the card would show, kept for when no other is left
        const name = pins[i] || own || spare.shift() || '';
        if (name) out.push({ slot: i, name, pinned: !!pins[i] });
    }
    return out;
}

/** The library's `artists`, their songs counted without the albums that `apart` leaves out. */
export function withoutAlbums(artists, albums, apart) {
    const out = new Map();
    for (const al of albums) if (apart(al)) out.set(al.artistKey, (out.get(al.artistKey) || 0) + (al.trackCount || 0));
    return artists.map((a) => (out.has(a.id) ? { ...a, trackCount: a.trackCount - out.get(a.id) } : a));
}

/** The songs of `name` among `tracks`, each once. */
export const songsBy = (name, tracks) => { const k = fold(name); return [...new Map(tracks.filter((x) => x && fold(firstArtist(x.artist)) === k).map((x) => [x.id, x])).values()]; };

/** `list` as « Plus » and « moins de titres comme ça » leave it (feedback.js, known.js): a song set aside goes, as does an
 *  artist turned down twice more than up; with `order`, the artists turned up come first, those turned down last. */
export function byVotes(list, { feedback = null, known = null, order = false } = {}) {
    const score = (x) => (feedback ? feedback.artistScore(firstArtist(x.artist)) : 0);
    const kept = list.filter((x) => !(feedback && feedback.disliked(x.id)) && !(known && known.isNope(x.artist, x.title)) && score(x) > -2);
    return order ? kept.map((x, i) => ({ x, i, s: Math.sign(score(x)) })).sort((a, b) => b.s - a.s || a.i - b.i).map((r) => r.x) : kept;
}

/** Lists of songs like `seed`, each song once in all and never the seed itself, two of an artist at most in each. */
export function onceEach(lists, seed) {
    const who = (x) => fold(firstArtist(x.artist));
    const keyOf = (x) => who(x) + '|' + fold(x.title);
    const seen = new Set([keyOf(seed)]);
    return lists.map((list) => {
        const by = new Map();
        return list.filter((x) => {
            const k = keyOf(x);
            const a = who(x);
            if (!x.title || seen.has(k) || (by.get(a) || 0) >= 2) return false;
            seen.add(k);
            by.set(a, (by.get(a) || 0) + 1);
            return true;
        });
    });
}
