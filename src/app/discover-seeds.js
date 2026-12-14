// Découvrir's seeds: each day, 3 songs Lucas likes that the page discovers
// from, one from each reserve (no search anywhere: what the device knows,
// Last.fm's tops kept six hours by kaona-api, one playlist read):
//
//   recent     what he played these 7 days (the play log, songs this session knows)
//   liked      his likes, his 👍, his SoundCloud likes (only as this session holds them)
//   a turning one, another each day: Last.fm's top of the month, his forgotten
//              classics, a song of one of his playlists, Last.fm's last 7 days
//              (an empty one gives way to the next)
//
// The draw is the same all day (seeded with the day), and moves on:
//   - 3 different artists a day;
//   - no seed, nor seed artist, of these 14 days again ('discover:seeds',
//     60 seeds kept), as long as the reserves have others;
//   - an empty reserve gives way to the next one.
// « ↻ autre graine » draws the next one in the same reserve; « + choisir »
// takes the song he picks. Each seed built counts for the day: the first 7
// may search SoundCloud ('ask'), the next ones only use what is known
// ('kept'), and 12 is the most of a day. A seed built again (its entry gone,
// a partial build) is 'kept', once, and counts too.
//
// Kept on this device only (never in SHARED_SETTINGS, settings-sync.js).

import { fold, isUnknownArtist } from './match.js';
import { nameKey } from './discover-shown.js';
import { DAY_MS, dayOf, seeded } from './discover-sample.js';

export const SEEDS_KEY = 'discover:seeds';
export const SEEDS = { perDay: 3, repeatDays: 14, history: 60, ask: 7, max: 12, recentDays: 7 };
// The turning reserve, in its order: day % 4 picks the one of the day.
export const ROTATION = ['lastfmMonth', 'forgotten', 'playlist', 'lastfmWeek'];
const SOURCE_TIMEOUT_MS = 8000;
// Past this many SoundCloud searches today (600 a day; a 429 blocks it 6 h),
// or SoundCloud blocked, a build searches nothing more ('kept'): the rest is
// for the search page and the queue's suggestions.
export const SC_GUARD = 450;

// recommend.js's firstArtist (« Jamie xx featuring Romy » is Jamie xx).
const firstArtist = (t) => String((t && t.artist) || '').split(/,|&| feat\.? | ft\.? | featuring | x /i)[0].trim();
export const seedArtistKey = (t) => fold(firstArtist(t));
export const seedKeyOf = (t) => nameKey(t && t.artist, t && t.title);

// No mixtape nor DJ set as a seed: ten minutes at most (unknown: kept).
const short = (t) => { const sec = Number(t.duration) || (Number(t.durationMs) || 0) / 1000; return !sec || sec <= 600; };
// A take that is not the song: a whole word (not « Demons », « Alive »), in a
// title's brackets or after its dash (not « Live Forever »), anywhere in an album.
const TAKE = '(?<![\\p{L}\\p{N}])(?:live|d[ée]mos?|rehearsals?|sessions?|bootlegs?|karaok[ée]|instrumental)(?![\\p{L}\\p{N}])';
const TAKE_TITLE = new RegExp(`(?:[([][^)\\]]*|\\s[-–—]\\s.*)${TAKE}`, 'iu');
const TAKE_ALBUM = new RegExp(TAKE, 'iu');
export const notASeed = (t) => !!t && (TAKE_TITLE.test(String(t.title || '')) || TAKE_ALBUM.test(String(t.album || '')));

/// A song (a track of the library, or a name from Last.fm) as a seed:
/// { key, artistKey, id, title, artist, cover, durationMs, pool }, or null.
export function seedItem(t, pool, extra = null) {
    if (!t) return null;
    const title = String(t.title || t.name || '').trim();
    const artist = String(t.artist || '').trim();
    if (!title || !artist || isUnknownArtist(artist)) return null;
    const durationMs = Number(t.durationMs) || (Number(t.duration) || 0) * 1000 || 0;
    return {
        key: nameKey(artist, title), artistKey: fold(firstArtist({ artist })),
        id: String(t.id || ''), title, artist, cover: t.cover || '',
        ...(durationMs ? { durationMs } : {}),
        pool, ...(extra || {}),
    };
}

/// Can be a seed: a name, not left out (👎, an artist below zero, « Pas pour
/// moi »), not a mixtape, not a song he cannot play.
export function seedUsable(t, { feedback = null, known = null } = {}) {
    if (!t || t.unavailable || t.access === 'blocked' || !short(t)) return false;
    const artist = String(t.artist || '');
    const title = String(t.title || t.name || '');
    if (!title || isUnknownArtist(artist)) return false;
    if (feedback && t.id && typeof feedback.disliked === 'function' && feedback.disliked(t.id)) return false;
    if (feedback && typeof feedback.artistScore === 'function' && feedback.artistScore(firstArtist({ artist })) < 0) return false;
    if (known && typeof known.isNope === 'function' && known.isNope(artist, title)) return false;
    return true;
}

// The reserve's songs, one per name, the usable ones only.
function reserveOf(pool, list, opts, extra = null) {
    const out = [];
    const seen = new Set();
    for (const t of list || []) {
        if (!seedUsable(t, opts)) continue;
        const s = seedItem(t, pool, extra);
        if (!s || seen.has(s.key)) continue;
        seen.add(s.key);
        out.push(s);
    }
    return out;
}

// ----- The draw (pure) --------------------------------------------------------

const orderOf = (r, day) => seeded(r.items || [], `discover:${day}:${r.pool}`);
// The seeds of these 14 days, today's ones too or not.
const recentOf = (history, day, withToday) => (history || []).filter((e) => e && day - e.d < SEEDS.repeatDays && (withToday ? e.d <= day : e.d < day));

// One seed, from the reserves `start` on, each in its order of the day: the
// strictest rule first (no seed nor seed artist of these 14 days, an artist
// not taken today), eased only when no reserve has one left.
function pickOne(reserves, start, { day, hist, taken, avoid }) {
    if (!reserves.length) return null;
    const keys = new Set(hist.map((e) => e.k));
    const artists = new Set(hist.map((e) => e.a));
    const takenKeys = new Set([...taken.map((s) => s.key), ...avoid]);
    const takenArtists = new Set(taken.map((s) => s.artistKey));
    const rules = [
        (c) => !keys.has(c.key) && !artists.has(c.artistKey) && !takenArtists.has(c.artistKey),
        (c) => !keys.has(c.key) && !takenArtists.has(c.artistKey),
        (c) => !takenArtists.has(c.artistKey),
        () => true,
    ];
    const orders = new Map();
    for (const ok of rules) {
        for (let i = 0; i < reserves.length; i++) {
            const r = reserves[(start + i) % reserves.length];
            if (!orders.has(r)) orders.set(r, orderOf(r, day));
            const hit = orders.get(r).find((c) => !takenKeys.has(c.key) && ok(c));
            if (hit) return { ...hit, pool: hit.pool || r.pool };
        }
    }
    return null;
}

/// The day's seeds: `n` (3), the k-th from the k-th reserve (an empty or
/// spent one gives way to the next), the same for the same day and history.
/// `taken`: the day's seeds already there (their artists are not taken
/// again); `avoid`: nameKeys never to take (today's seeds put aside).
/// `history`'s entries of `day` itself are not read: the draw of a day
/// does not change once recorded.
export function pickSeeds({ reserves = [], history = [], day, n = SEEDS.perDay, taken = [], avoid = [], slot = taken.length }) {
    const hist = recentOf(history, day, false);
    const out = [];
    for (let k = 0; out.length < n; k++) {
        const c = pickOne(reserves, (slot + k) % Math.max(1, reserves.length), { day, hist, taken: [...taken, ...out], avoid });
        if (!c) break;
        out.push(c);
    }
    return out;
}

/// « ↻ autre graine »: the next seed of the reserve `pool` (then of the next
/// ones), none of today's (`taken`) nor of these 14 days while there are others.
export function nextSeed({ reserves = [], history = [], day, pool = '', taken = [], avoid = [] }) {
    const at = reserves.findIndex((r) => r.pool === pool);
    return pickOne(reserves, Math.max(0, at), { day, hist: recentOf(history, day, true), taken, avoid });
}

/// The history with `seeds` taken on `day`, newest first, 60 at most.
export function recordSeeds(history, seeds, day) {
    const fresh = seeds.map((s) => ({ k: s.key, a: s.artistKey, d: day, r: s.pool }));
    const keys = new Set(fresh.map((e) => e.k));
    return [...fresh, ...(history || []).filter((e) => e && !(e.d === day && keys.has(e.k)))].slice(0, SEEDS.history);
}

/// The day's builds (`built`: the seed keys built today, in order; `again`:
/// the ones built a second time): the mode of `key`'s, and the lists with it.
/// The first 7 'ask' (SoundCloud may be searched), the next ones 'kept', none
/// past 12 in all, rebuilds counted (mode null). A seed built again (its
/// entry gone, the one rebuild of a partial build) never searches: 'kept',
/// once; a third build is null.
export function buildMode(built, key, { again = [], ask = SEEDS.ask, max = SEEDS.max } = {}) {
    const list = Array.isArray(built) ? built.slice() : [];
    const twice = Array.isArray(again) ? again.slice() : [];
    const full = list.length + twice.length >= max;
    if (list.includes(key)) {
        if (twice.includes(key) || full) return { mode: null, built: list, again: twice };
        twice.push(key);
        return { mode: 'kept', built: list, again: twice };
    }
    if (full) return { mode: null, built: list, again: twice };
    list.push(key);
    return { mode: list.length <= ask ? 'ask' : 'kept', built: list, again: twice };
}

// ----- The reserves -------------------------------------------------------------

function within(promise, ms) {
    let timer;
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, no) => { timer = setTimeout(() => no(new Error('timeout')), ms); }),
    ]).finally(() => clearTimeout(timer));
}
const signedIn = (kaona) => !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
const offlineOf = (library) => !!(library && library.offlineNow);

/// A: what he played these 7 days, the songs this session knows.
export async function recentReserve({ library, feedback = null, known = null, now = Date.now(), days = SEEDS.recentDays }) {
    let log = [];
    try { log = await library.recentPlays(800); } catch { return []; }
    const since = now - days * DAY_MS;
    return reserveOf('recent', (log || []).filter((p) => p && p.track && (Number(p.startedAt) || 0) >= since).map((p) => p.track), { feedback, known });
}

const isScLikes = (p) => p && p.service === 'soundcloud' && (p.subId === 'likes' || /likes/i.test(String(p.id)));

/// B: his likes, his 👍 (the songs this session knows), his SoundCloud likes
/// as this session already holds them (library.cachedPlaylistTracks, or
/// offline the list on the device): never a request. Reloading them is
/// SoundCloud paging /me/likes up to 25 times, and a 429 blocks it 6 h.
export async function likedReserve({ library, feedback = null, known = null }) {
    const list = [];
    try { list.push(...(library.likedTracks() || [])); } catch { /* none */ }
    if (feedback && feedback.state && Array.isArray(feedback.state.up)) {
        for (const x of feedback.state.up) { const t = x && library.getTrackSync(x.id); if (t) list.push(t); }
    }
    if (typeof library.cachedPlaylistTracks === 'function' && typeof library.serverPlaylists === 'function') {
        for (const p of (library.serverPlaylists() || []).filter(isScLikes)) {
            try { list.push(...(library.cachedPlaylistTracks(p.id) || [])); } catch { /* none held */ }
        }
    }
    return reserveOf('liked', list, { feedback, known });
}

// The songs of one of his playlists (his Kaona playlists, his servers' own:
// not a service's), another each day; a playlist with none to take gives
// way to the next (three at most: one request each).
async function playlistSeeds({ library, day, feedback, known, timeoutMs }) {
    const lists = [
        ...(library.playlists || []).map((p) => ({ id: p.id, title: p.title || '', count: p.count, kaona: true })),
        ...(typeof library.serverPlaylists === 'function' ? library.serverPlaylists() || [] : []).filter((p) => p && !p.service).map((p) => ({ id: p.id, title: p.title || '', count: p.count })),
    ].filter((p) => p.id && p.count !== 0);
    for (const p of seeded(lists, `discover:${day}:lists`).slice(0, 3)) {
        let tracks = [];
        try { tracks = p.kaona ? await library.playlistTracks(p.id) : await within(library.serverPlaylistTracks(p.id), timeoutMs); } catch { continue; }
        const fit = (tracks || []).filter((t) => t && !notASeed(t));
        const items = reserveOf('playlist', fit, { feedback, known }, { list: { id: p.id, title: p.title } });
        if (items.length) return items;
    }
    return [];
}

/// C: the turning reserve of `day` (Last.fm's month, the forgotten classics,
/// a playlist, Last.fm's week, from day % 4 on): the first with songs.
/// Without the account, Last.fm or the network, only the playlists.
export async function rotatingReserve({ library, kaona = null, feedback = null, known = null, day, timeoutMs = SOURCE_TIMEOUT_MS }) {
    const start = ((day % ROTATION.length) + ROTATION.length) % ROTATION.length;
    let lastfmDown = offlineOf(library) || !signedIn(kaona);
    const names = async (call) => {
        if (lastfmDown) return [];
        try { return (((await within(call(), timeoutMs)) || {}).tracks || []).map((x) => ({ id: '', title: x.name, artist: x.artist })); } catch { lastfmDown = true; return []; }
    };
    const opts = { feedback, known };
    const has = (fn) => !!kaona && typeof kaona[fn] === 'function';
    const get = {
        lastfmMonth: async () => reserveOf('lastfmMonth', has('lastfmStats') ? await names(() => kaona.lastfmStats({ period: '1month' })) : [], opts),
        lastfmWeek: async () => reserveOf('lastfmWeek', has('lastfmStats') ? await names(() => kaona.lastfmStats({ period: '7day' })) : [], opts),
        forgotten: async () => reserveOf('forgotten', has('lastfmForgotten') ? await names(() => kaona.lastfmForgotten()) : [], opts),
        playlist: () => playlistSeeds({ library, day, feedback, known, timeoutMs }),
    };
    for (let i = 0; i < ROTATION.length; i++) {
        const pool = ROTATION[(start + i) % ROTATION.length];
        const items = await get[pool]().catch(() => []);
        if (items.length) return { pool, items };
    }
    return { pool: ROTATION[start], items: [] };
}

/// The three reserves of `day`, in the seeds' order.
export async function collectReserves({ library, kaona = null, feedback = null, known = null, day, now = Date.now(), timeoutMs = SOURCE_TIMEOUT_MS }) {
    const [recent, liked, turning] = await Promise.all([
        recentReserve({ library, feedback, known, now }).catch(() => []),
        likedReserve({ library, feedback, known }).catch(() => []),
        rotatingReserve({ library, kaona, feedback, known, day, timeoutMs }).catch(() => ({ pool: ROTATION[0], items: [] })),
    ]);
    return [{ pool: 'recent', items: recent }, { pool: 'liked', items: liked }, turning];
}

// His own copy of a name (a Last.fm seed): the Jellyfin index, his files,
// what this session knows (no request).
const ownCopy = (library) => (c) => {
    if (!library || typeof library.findAlternativesSync !== 'function') return null;
    try {
        const hit = (library.findAlternativesSync({ id: 'seed:' + c.key, title: c.title, artist: c.artist, durationMs: 0 }) || []).find((r) => r && r.track && r.track.source !== 'youtube');
        return hit ? hit.track : null;
    } catch { return null; }
};

// SoundCloud has room for a build's searches (soundcloudUsage).
const soundcloudRoom = (library) => () => {
    if (!library || typeof library.soundcloudUsage !== 'function') return true;
    try { const u = library.soundcloudUsage(); return !(u && (u.blocked || (Number(u.search) || 0) >= SC_GUARD)); } catch { return true; }
};

// ----- The seeds of the device ---------------------------------------------------

// Reserves that all came back empty (offline, the account away) are read
// once more in the day, this long after.
export const RESERVES_RETRY_MS = 15 * 60 * 1000;

/// 'discover:seeds': { v: 1, day, today: [seed], built: [key], again: [key], list: [{ k, a, d, r }] }
export function createDiscoverSeeds({ db, library, kaona = null, feedback = null, known = null, now = () => Date.now(), soundcloudOk = null, own = null, timeoutMs = SOURCE_TIMEOUT_MS }) {
    const today = () => dayOf(now());
    const ownOf = own || ownCopy(library);
    const scOk = soundcloudOk || soundcloudRoom(library);
    let state = null;
    // One change after the other (two views asking at once draw once).
    let queue = Promise.resolve();
    const serial = (fn) => (...args) => { const p = queue.then(() => fn(...args)); queue = p.catch(() => {}); return p; };

    async function read() {
        if (state) return state;
        const v = await db.settings.get(SEEDS_KEY, null).catch(() => null);
        const ok = v && typeof v === 'object';
        state = {
            v: 1, day: ok ? Number(v.day) || 0 : 0,
            today: ok && Array.isArray(v.today) ? v.today.filter((s) => s && s.key) : [],
            built: ok && Array.isArray(v.built) ? v.built.filter(Boolean) : [],
            again: ok && Array.isArray(v.again) ? v.again.filter(Boolean) : [],
            list: ok && Array.isArray(v.list) ? v.list.filter((e) => e && e.k) : [],
        };
        return state;
    }
    // A new day: no seed, nothing built yet.
    function freshDay(day) {
        if (state.day === day) return;
        state.day = day;
        state.today = [];
        state.built = [];
        state.again = [];
    }
    let writing = Promise.resolve();
    const save = () => {
        writing = writing.then(() => db.settings.set(SEEDS_KEY, state).catch((e) => console.warn('[découvrir]', e.message || e)));
        return writing;
    };

    // The reserves, read once a day; all empty (or failed), read once more
    // 15 min later, then left so for the day.
    let memo = null;
    function reserves() {
        const day = today();
        const retry = !!memo && memo.day === day && memo.empty && memo.tries < 2 && now() - memo.at >= RESERVES_RETRY_MS;
        if (!memo || memo.day !== day || retry) {
            const m = { day, at: now(), tries: retry ? memo.tries + 1 : 1, empty: false, p: null };
            m.p = collectReserves({ library, kaona, feedback, known, day, now: m.at, timeoutMs })
                .then((r) => { m.empty = !r.some((x) => x.items.length); return r; }, () => { m.empty = true; return []; });
            memo = m;
        }
        return memo.p;
    }
    // A name of Last.fm: his own copy when he has one (its id and cover).
    const finish = (c) => {
        if (!c || c.id) return c;
        const t = ownOf(c);
        return t ? { ...c, id: t.id, cover: c.cover || t.cover || '', ...(!c.durationMs && t.durationMs ? { durationMs: t.durationMs } : {}) } : c;
    };
    const daily = () => state.today.filter((s) => s.pool !== 'chosen');
    const todayKeys = (day) => state.list.filter((e) => e.d === day).map((e) => e.k);

    /// The day's seeds (3, then the ones he chose or drew again), the same all day.
    async function seedsOfDay() {
        const day = today();
        await read();
        freshDay(day);
        const have = daily().length;
        if (have >= SEEDS.perDay) return state.today.slice();
        const picked = pickSeeds({ reserves: await reserves(), history: state.list, day, n: SEEDS.perDay - have, taken: state.today, avoid: todayKeys(day), slot: have }).map(finish);
        if (picked.length) {
            state.today = [...state.today, ...picked];
            state.list = recordSeeds(state.list, picked, day);
            await save();
        }
        return state.today.slice();
    }

    /// « ↻ autre graine »: the next of the same reserve, in place of `key`
    /// among the day's seeds (null: none left, or the day's 12 spent).
    async function another(key) {
        const day = today();
        await read();
        freshDay(day);
        if (state.built.length + state.again.length >= SEEDS.max) return null;
        const at = state.today.findIndex((s) => s.key === key);
        const was = at >= 0 ? state.today[at] : null;
        const res = await reserves();
        const c = finish(nextSeed({ reserves: res, history: state.list, day, pool: was ? was.pool : '', taken: state.today, avoid: todayKeys(day) }));
        if (!c) return null;
        if (at >= 0) state.today[at] = c; else state.today.push(c);
        state.list = recordSeeds(state.list, [c], day);
        await save();
        return c;
    }

    /// « + choisir », « Découvrir à partir de ce titre »: his pick joins the day's seeds.
    async function choose(track) {
        const s = seedItem(track, 'chosen');
        if (!s) return null;
        const day = today();
        await read();
        freshDay(day);
        const at = state.today.findIndex((x) => x.key === s.key);
        if (at >= 0) return state.today[at];
        state.today.push(s);
        state.list = recordSeeds(state.list, [s], day);
        await save();
        return s;
    }

    /// The mode of a seed's build ('ask' | 'kept'), counted for the day: its
    /// second build 'kept', a third null, null past the day's 12.
    /// SoundCloud blocked or near its quota: 'kept'.
    async function useSeed(key) {
        const day = today();
        await read();
        freshDay(day);
        const r = buildMode(state.built, key, { again: state.again });
        if (r.built.length !== state.built.length || r.again.length !== state.again.length) {
            state.built = r.built;
            state.again = r.again;
            await save();
        }
        if (!r.mode) return null;
        let ok = true;
        try { ok = scOk() !== false; } catch { ok = false; }
        return ok ? r.mode : 'kept';
    }

    return {
        today: serial(seedsOfDay), another: serial(another), choose: serial(choose), useSeed: serial(useSeed), reserves,
        /// Seeds still to build today (12 a day).
        left: async () => { await read(); freshDay(today()); return Math.max(0, SEEDS.max - state.built.length - state.again.length); },
        history: async () => { await read(); return state.list.slice(); },
    };
}
