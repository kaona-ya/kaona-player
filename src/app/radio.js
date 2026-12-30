// A song's radio and the mixes of the day, to discover music Lucas may like.
// The artists like the one(s) he listens to come from Last.fm (kaona-api's
// /v1/lastfm/artist: similar artists); their songs are played from his own
// servers first (Jellyfin) and, for the artists he does not have, from
// SoundCloud's catalogue: full songs only (no 30 s preview, nothing blocked),
// of exactly that artist. Never YouTube.
//
//   radio(track)      a song's radio: its artist, then the like ones
//   dailyMix()        the artists he plays most these days (his server, else
//                     SoundCloud), and the like ones he has
//                     (« these days » is his Last.fm history when it is linked:
//                     Kaona's own log knows a few dozen listens, Last.fm years)
//   discoveries()     like ones he has not, from SoundCloud
//   playlistRadio(id) songs in the spirit of a whole playlist, none of its own:
//                     the artists Last.fm finds alike (his servers, else
//                     SoundCloud), the songs Last.fm finds alike and
//                     ListenBrainz's radio of its artists, through kaona-api
//                     (found on his servers)
// Each gives { ids, title, key } for player.playTracks; the mixes are kept
// for the day (the same mix all day, a new one tomorrow), on the device too
// (`mixes:day`, with their tracks' snapshots): reopened, Kaona shows the
// day's mix at once, without its searches (Last.fm, the servers, SoundCloud
// and its quota) all over again. Better still, the mixes made at night by
// kaona-api (prepared-mixes.js), when the account has them for the day: no
// search at all; the device's own way stays for the rest.

import { fold, cleanTitle } from './match.js';
import { breathe, pacer } from './breathe.js';
import { t as tr } from './i18n.js';
import { albumInFamily, familyOf } from './genre-mixes.js';
import { localChanged } from './prefs-bus.js';
import { strictTrack } from './spotify-strict.js';
import { repeatIds, songsBy } from './more-mixes.js';

const day = () => Math.floor(Date.now() / 86400000);

/// A mix of the day made varied (Lucas, 17 Nov.: « plusieurs morceaux du même artiste, du même
/// album derrière »): one song of an album, two of an artist at most, never the same artist twice
/// in a row, `max` songs. `trackOf(id)` gives { artist, album, albumKey }; an unknown song is kept.
export function daySpread(ids, trackOf, { max = 50, perArtist = 2, byAlbum = true } = {}) {
    const albums = new Set();
    const count = new Map();
    const kept = [];
    const artistOf = new Map();
    for (const id of [...new Set(ids)]) {
        const t = trackOf(id);
        const a = t ? fold(String(t.artist || '').split(/,|&| feat\.? | ft\.? /i)[0]) : '';
        // By its name: the album key of a playlist's song may be the playlist's (17 Nov.: 3 952 songs, 5 « albums »).
        // `byAlbum` off (the discoveries: SoundCloud songs have no album, one key per uploader): artists only.
        const al = !byAlbum ? '' : t ? (t.album ? a + '|' + fold(t.album) : String(t.albumKey || '')) : '';
        if (al && albums.has(al)) continue;
        if (a && (count.get(a) || 0) >= perArtist) continue;
        if (al) albums.add(al);
        if (a) count.set(a, (count.get(a) || 0) + 1);
        artistOf.set(id, a);
        kept.push(id);
        if (kept.length >= max) break;
    }
    const out = [];
    const left = kept.slice();
    while (left.length) {
        const last = out.length ? artistOf.get(out[out.length - 1]) : null;
        const i = left.findIndex((id) => !last || artistOf.get(id) !== last);
        out.push(left.splice(i < 0 ? 0 : i, 1)[0]);
    }
    return out;
}

/// A mix's songs, fresh first: the ones not in the last days' mixes, then
/// those that were; the disliked ones out, unless fewer than `min` would stay.
export function freshOrder(ids, { shown = new Set(), disliked = () => false, min = 15 } = {}) {
    const liked = ids.filter((id) => !disliked(id));
    const pool = liked.length >= min ? liked : ids;
    return [...pool.filter((id) => !shown.has(id)), ...pool.filter((id) => shown.has(id))];
}

// The same shuffle for one seed (a day, a song): the mix stays put.
function seeded(list, seed) {
    let h = 2166136261 ^ String(seed).split('').reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619), 0);
    const rnd = () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

// « Pas pour moi » (known.js) on a list of songs: what he set aside (the
// song, its artist) leaves; a song the library no longer knows stays (it is
// not shown anyway).
export function siftIds(ids, trackOf, isNope) {
    return ids.filter((id) => { const t = trackOf(id); return !t || !isNope(t.artist, t.title); });
}

// A mix of the day as the context playing (Mix du jour, Découvertes du jour,
// the mix of this time of day: their `key` below).
export const isDayMix = (key) => /^mix:/.test(String(key || ''));

// « Pas pour moi » on a song of a mix of the day (Lucas, 13 nov.: « ça devrait
// faire en sorte que le morceau soit retiré du mix du jour directement. Ça
// agirait comme un bouton "supprimer du mix" »): what the player must do when
// that mix is what plays. `out(id)`: the song is set aside now (itself or its
// artist, as the mix's page sifts it).
//   → { dropNext: ids out of the context's songs to come (player.dropUpcoming),
//       dropQueue: places in what was queued by hand, last first (removeFromQueue),
//       skip: the song playing is the one set aside (player.next) }
// Another context (an album, a playlist: he chose those songs): nothing.
export function planNope(q, st, track, out) {
    const none = { dropNext: [], dropQueue: [], skip: false };
    if (!q || !track || !isDayMix(q.ctx && q.ctx.key)) return none;
    const id = String(track.id || '');
    const dropNext = [...new Set((q.next || []).filter((x) => out(x)))];
    const dropQueue = (q.queue || []).map((x, i) => (x === id && out(x) ? i : -1)).filter((i) => i >= 0).reverse();
    return { dropNext, dropQueue, skip: !!(st && st.track && st.track === id && out(id)) };
}

const MIX_TITLES = { 'mix:daily': 'radio.dailyMix', 'mix:discover': 'radio.dailyDiscoveries' };

// LB Radio through kaona-api waits at most this long (as recommend.js's
// sources): cold, kaona-api may look the artist up on MusicBrainz first, one
// call a second; it keeps the answer anyway, the next radio has it.
const LB_RADIO_TIMEOUT_MS = 8000;

// The app's radio maker (app.js makes one): a playlist's radio made into a Kaona playlist without playing it
// (library-playlists-ui.js radioPlaylist), while app.js's own `radio` only plays it.
let lastMade = null;
export const radioMaker = () => lastMade;

export function createRadio({ library, kaona, db = null, known = null, feedback = null, prepared = null, fetchImpl = (typeof fetch === 'function' ? fetch : null), lbRadioTimeoutMs = LB_RADIO_TIMEOUT_MS }) {
    // The account's index of what he knows (known.js), when there is one.
    const knownArtist = (name) => !!(known && known.artist(name));
    const knownSong = (artist, title) => !!(known && known.song(artist, title));
    const cache = new Map(); // `${kind}:${day}` -> result
    const SAVED = 'mixes:day';

    // The day's mix saved on the device, its tracks found again from their snapshots.
    async function saved(key) {
        if (!db) return null;
        let all = null;
        try { all = await db.settings.get(SAVED, null); } catch { return null; }
        const m = all && all[key];
        if (!m || !Array.isArray(m.ids)) return null;
        const ids = m.ids.filter((id) => library.getTrackSync(id) || (m.snaps && m.snaps[id] && typeof library.adoptSnapshot === 'function' && library.adoptSnapshot(id, m.snaps[id])));
        // Its title in the language shown now, not the one it was saved in.
        const title = MIX_TITLES[m.key] ? tr(MIX_TITLES[m.key]) : m.title;
        return ids.length ? { ids, key: m.key, title } : null;
    }
    // The newest mix of a kind kept on the device, whatever its day.
    async function savedLatest(kind) {
        if (!db) return null;
        let all = null;
        try { all = await db.settings.get(SAVED, null); } catch { return null; }
        const keys = Object.keys(all || {}).filter((k) => k.startsWith(kind + ':')).sort((a, b) => Number(b.split(':')[1]) - Number(a.split(':')[1]));
        for (const k of keys) { const r = await saved(k); if (r) return { ...r, day: Number(k.split(':')[1]) || 0 }; }
        return null;
    }
    // One write after the other: the two mixes end close together, and each
    // write rereads what the other kept.
    let writing = Promise.resolve();
    const save = (key, r) => { writing = writing.then(() => write(key, r)); return writing; };
    async function write(key, r) {
        if (!db || typeof library.trackSnapshot !== 'function') return;
        const snaps = {};
        for (const id of r.ids) { const s = library.trackSnapshot(id); if (s) snaps[id] = s; }
        try {
            const all = (await db.settings.get(SAVED, null)) || {};
            // The newest of each kind: this one replaces the older of its kind, the
            // other kind's stays (shown at once tomorrow, while the new one is made).
            const kind = key.split(':')[0];
            const keep = Object.fromEntries(Object.entries(all).filter(([k]) => !k.startsWith(kind + ':')));
            await db.settings.set(SAVED, { ...keep, [key]: { ...r, snaps } });
        } catch (e) { console.warn('[mix]', e.message || e); }
    }
    // Made once a day: from memory, else from the device, else made and kept.
    async function daily(key, make) {
        if (cache.has(key)) return cache.get(key);
        const kept = await saved(key);
        if (kept) { cache.set(key, kept); return kept; }
        const r = await make();
        if (r.ids.length) { cache.set(key, r); save(key, r); }
        return r;
    }
    // The mix as it stands, at once (mix-view.js, Lucas, 3 Nov.: thirty seconds
    // on « Mix du jour » was too long): today's when it is made, else the last
    // one kept on the device (`stale`), shown while today's is made.
    async function quick(kind) {
        const key = `${kind}:${day()}`;
        if (cache.has(key)) return cache.get(key);
        const kept = await saved(key);
        if (kept) { cache.set(key, kept); return kept; }
        const old = await savedLatest(kind);
        return old ? { ...old, stale: true } : null;
    }

    const similarOf = async (name) => {
        if (!kaona || typeof kaona.lastfmArtist !== 'function') return [];
        try { return ((await kaona.lastfmArtist(name)) || {}).similar || []; } catch { return []; }
    };
    // Through the library's index of folded names when it has one (library.js artistNamed): a pass over
    // thousands of artists for each of dozens of names held a start's thread (15 Nov.).
    const ownArtist = (name) => (typeof library.artistNamed === 'function' ? library.artistNamed(name) : library.artists().find((a) => fold(a.name) === fold(name)) || null);
    // No mixtape nor DJ set in a mix: ten minutes at most (unknown: kept).
    const short = (t) => { const sec = Number(t.duration) || (Number(t.durationMs) || 0) / 1000; return !sec || sec <= 600; };
    // `jobs` run four at a time (the searches: not all at once, not one by one).
    async function pool(jobs, size = 4) {
        const out = new Array(jobs.length);
        let i = 0;
        await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, async () => { while (i < jobs.length) { const k = i++; out[k] = await jobs[k]().catch(() => []); } }));
        return out;
    }

    // `n` songs of an artist of the library, picked with `seed`.
    async function songsOf(artist, n, seed, except = null) {
        // One song of each album first (Lucas, 17 Nov.: four of one album followed each other), a second of each
        // only when he has fewer albums than songs asked; never `except` (the song the radio starts from).
        const albums = seeded(library.albumsOfArtist(artist.id), seed).slice(0, Math.max(3, n + 1));
        const lists = [];
        let count = 0;
        for (const al of albums) {
            let tracks = [];
            try { tracks = await library.albumTracks(al.id); } catch { continue; }
            const ok = seeded(tracks.filter((t) => t.id !== except && !t.unavailable && t.access !== 'blocked' && short(t)), seed + al.id);
            if (ok.length) { lists.push(ok); count++; }
            if (count >= n) break;
        }
        const out = [];
        for (let round = 0; out.length < n && lists.some((l) => l.length > round); round++) {
            for (const l of lists) if (l[round] && out.length < n) out.push(l[round]);
        }
        return out.map((t) => t.id);
    }

    // Full songs of an artist on SoundCloud (the catalogue search).
    async function soundcloudOf(name, n) {
        let groups = [];
        try { groups = await library.searchCatalogs(name, { kinds: ['soundcloud'] }); } catch { return []; }
        const sc = groups.find((g) => g.kind === 'soundcloud');
        if (!sc) return [];
        return sc.tracks
            .filter((t) => (!t.access || t.access === 'playable') && short(t) && fold(name) && fold(t.artist).includes(fold(name)))
            .slice(0, n).map((t) => t.id);
    }

    // Owned songs and discoveries, two for one, no song twice.
    function weave(owned, found) {
        const out = [];
        let i = 0, j = 0;
        while (i < owned.length || j < found.length) {
            if (i < owned.length) out.push(owned[i++]);
            if (i < owned.length) out.push(owned[i++]);
            if (j < found.length) out.push(found[j++]);
        }
        return [...new Set(out)];
    }

    async function radio(track) {
        // Strict Spotify: a Spotify song has no radio (nothing about it is asked of any service).
        if (strictTrack(track)) return { ids: [], key: 'radio:' + (track && track.id), title: '' };
        const name = String(track.artist || '').split(/,|&| feat\.? | ft\.? /i)[0].trim();
        const similar = (await similarOf(name)).slice(0, 16);
        const seed = `${track.id}:${day()}`;
        const owned = [];
        const self = ownArtist(name);
        if (self) owned.push(...await songsOf(self, 4, seed, track.id));
        const found = [];
        for (const s of similar) {
            const a = ownArtist(s.name);
            if (a) owned.push(...await songsOf(a, 2, seed + s.name));
            else if (found.length < 12) found.push(...await soundcloudOf(s.name, 1));
        }
        const ids = [track.id, ...weave(seeded(owned, seed), found)].slice(0, 50);
        return { ids, key: 'radio:' + track.id, title: tr('radio.title', { title: track.title }) };
    }

    // The artists he plays most, by name: Last.fm's last month, then its last
    // three months and all time (kaona-api, kept six hours), then Kaona's
    // own log. `known` is every artist he listens to (not a discovery).
    async function lastfmTop() {
        if (!kaona || typeof kaona.lastfmStats !== 'function' || !kaona.isSignedIn || !kaona.isSignedIn()) return { top: [], known: new Set() };
        const get = (period) => kaona.lastfmStats({ period }).then((r) => (r && r.artists) || []).catch(() => []);
        const [month, quarter, ever] = await Promise.all([get('1month'), get('3month'), get('overall')]);
        const top = [];
        for (const a of [...month.slice(0, 12), ...quarter.slice(0, 12), ...ever.slice(0, 12)]) if (!top.some((t) => fold(t) === fold(a.name))) top.push(a.name);
        return { top, known: new Set([...month, ...quarter, ...ever].map((a) => fold(a.name))) };
    }
    let lastfmCache = null;
    const lastfm = () => {
        if (!lastfmCache || Date.now() - lastfmCache.at > 3600 * 1000) lastfmCache = { at: Date.now(), p: lastfmTop() };
        return lastfmCache.p;
    };

    // Seed artists by name (Last.fm first, then the play log), each with the
    // library's artist when he has it.
    async function seedArtists(n) {
        const { top } = await lastfm();
        const names = [...top, ...(await topArtists(n)).map((a) => a.name)];
        const out = [];
        for (const name of names) {
            if (out.some((x) => fold(x.name) === fold(name))) continue;
            out.push({ name, own: ownArtist(name) });
            if (out.length >= n) break;
        }
        return out;
    }

    // The artists played most these last weeks (the play log).
    async function topArtists(n) {
        let log = [];
        try { log = await library.recentPlays(800); } catch { /* none */ }
        const since = Date.now() - 30 * 86400000;
        const count = new Map();
        for (const p of log) {
            if ((Number(p.startedAt) || 0) < since) continue;
            const a = p.track.artistKey && library.artistById(p.track.artistKey);
            if (a) count.set(a, (count.get(a) || 0) + 1);
        }
        return [...count.entries()].sort((x, y) => y[1] - x[1]).slice(0, n).map(([a]) => a);
    }

    const dailyMix = () => daily(`mix:${day()}`, () => makeDailyMix().then(freshen));
    // The day's mix, fresh (Lucas, 9 Nov.: often the same songs, some he does
    // not like): the songs of the last days' mixes go after the new ones, the
    // artists he marked « moins comme ça » out (when enough songs are left).
    // The night's mix (kaona-api) knows neither: it is done here, for all.
    const SHOWN = 'mix:dailyShown';
    // 17 Nov. (Lucas: « ça réutilise souvent les mêmes morceaux … il faut qu'il y ait des nouveautés »):
    // the songs of the last seven days' mixes leave today's (not only go after), by song (artist and
    // title: the same song from another source counts), as long as thirty are left; then one song of
    // an album, two of an artist, never the same artist twice in a row (daySpread).
    const songKeyOf = (t) => (t ? fold(String(t.artist || '').split(/,|&| feat\.? | ft\.? /i)[0]) + '|' + fold(cleanTitle(t.title || '')) : '');
    // `shownKey`: the songs of the last two weeks (Lucas, 17 Nov.: « très souvent les mêmes morceaux »), the
    // day's mix and the day's discoveries each their own; `min`: fewer new ones than that, the old ones come back.
    async function freshen(r, shownKey = SHOWN, min = 30, days = 14, spread = {}) {
        if (!r || !Array.isArray(r.ids) || !r.ids.length) return r;
        const today = day();
        const trackOf = (id) => (typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null);
        const all = (db ? await Promise.resolve(db.settings.get(shownKey, null)).catch(() => null) : null) || {};
        const before = new Set();
        for (const [d, ids] of Object.entries(all)) if (Number(d) !== today && Number(d) >= today - days) for (const id of ids || []) before.add(id);
        const seen = (id) => before.has(id) || before.has(songKeyOf(trackOf(id)));
        const ordered = freshOrder(r.ids, {
            shown: new Set(r.ids.filter(seen)),
            disliked: (id) => {
                const t = trackOf(id);
                return !!(t && feedback && typeof feedback.artistScore === 'function' && feedback.artistScore(t.artist) < 0);
            },
        });
        const fresh = ordered.filter((id) => !seen(id));
        const ids = daySpread(fresh.length >= min ? fresh : ordered, trackOf, spread);
        if (db) {
            const keep = Object.fromEntries(Object.entries(all).filter(([d]) => Number(d) >= today - days && Number(d) !== today));
            await Promise.resolve(db.settings.set(shownKey, { ...keep, [today]: ids.map((id) => songKeyOf(trackOf(id)) || id) })).catch(() => {});
        }
        return { ...r, ids };
    }
    // « Autre mix »: the day's mix made again from another handful of his
    // artists, without the songs it had. It replaces the day's one.
    let spins = 0;
    async function rerollDaily() {
        const key = `mix:${day()}`;
        const before = cache.get(key) || (await saved(key));
        const made = await makeDailyMix(++spins, new Set(before ? before.ids : []));
        const r = { ...made, ids: daySpread(made.ids, (id) => (typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null)) };
        if (r.ids.length) { cache.set(key, r); save(key, r); }
        return r;
    }
    // ----- The day's mix from his playlists ------------------------------------
    // What he chose to keep in playlists (the servers' own and the playlist
    // folders), not the whole library: no forgotten album, no live take nor
    // demo. Read once a day, four playlists at a time.
    const NOT_FOR_MIX = /(live|demo|d[ée]mo|rehearsal|session|bootleg|karaok[ée]|instrumental)/i;
    // The pool is kept on the device (`mix:pool`, with the songs' snapshots):
    // reading two hundred playlists off a server over mobile data takes
    // many seconds. The next day, the kept pool makes the mix at
    // once and the servers are read again behind, for the day after.
    const POOL = 'mix:pool';
    const POOL_MAX = 4000;
    // Kept in parts: the list (`mix:pool`: its day, its songs, how many parts) and the songs' snapshots
    // by five hundred (`mix:pool:<k>`). One value of four thousand songs and their snapshots was
    // written in one piece, on the first start of each day: a held thread (15 Nov.).
    const POOL_PART = 500;
    let poolMemo = null; // { day, items, snaps }
    let poolReading = null;
    async function savePool(memo) {
        const ids = Object.keys(memo.snaps || {});
        const parts = Math.ceil(ids.length / POOL_PART);
        const before = await db.settings.get(POOL, null).catch(() => null);
        for (let k = 0; k < parts; k++) {
            const part = {};
            for (const id of ids.slice(k * POOL_PART, (k + 1) * POOL_PART)) part[id] = memo.snaps[id];
            await db.settings.set(POOL + ':' + k, part);
        }
        await db.settings.set(POOL, { day: memo.day, items: memo.items, parts });
        const had = before && Number.isInteger(before.parts) ? before.parts : 0;
        for (let k = parts; k < had; k++) await db.settings.set(POOL + ':' + k, null);
    }
    // The pool kept, as written now or in one piece by an older version (its snapshots inside).
    async function keptPool() {
        const k = await db.settings.get(POOL, null);
        if (!k || !Array.isArray(k.items) || !k.items.length) return null;
        let snaps = k.snaps || {};
        if (!k.snaps && Number.isInteger(k.parts)) {
            snaps = {};
            for (let i = 0; i < k.parts; i++) {
                const part = await db.settings.get(POOL + ':' + i, null).catch(() => null);
                if (part && typeof part === 'object') Object.assign(snaps, part);
                await breathe();
            }
        }
        // A pool kept before 17 Nov.: its albums by their names, from the snapshots (see readPool).
        const items = k.items.map((x) => (snaps[x.id] && snaps[x.id].album ? { ...x, album: x.artist + '|' + fold(snaps[x.id].album) } : x));
        return { day: Number(k.day) || 0, items, snaps };
    }
    async function readPool() {
        const lists = (typeof library.serverPlaylists === 'function' ? library.serverPlaylists() : []).filter((p) => !p.service).slice(0, 200);
        const seen = new Set();
        const items = [];
        const snaps = {};
        const got = await pool(lists.map((p) => () => library.serverPlaylistTracks(p.id)), 4);
        const pace = pacer();
        for (const tracks of got) {
            for (const t of tracks || []) {
                if (items.length >= POOL_MAX) break;
                if (!t || seen.has(t.id) || t.unavailable || t.service || !short(t)) continue;
                if (NOT_FOR_MIX.test(t.title || '') || NOT_FOR_MIX.test(t.album || '')) continue;
                seen.add(t.id);
                // The album by its name: a playlist's songs may all carry the playlist's album key (17 Nov.).
                items.push({ id: t.id, artist: fold(firstArtist(t)), album: t.album ? fold(firstArtist(t)) + '|' + fold(t.album) : t.albumKey || t.id });
                const s = typeof library.trackSnapshot === 'function' ? library.trackSnapshot(t.id) : null;
                if (s) snaps[t.id] = s;
                await pace();
            }
        }
        poolMemo = { day: day(), items, snaps };
        if (db && items.length) savePool(poolMemo).catch(() => {});
        // To the account too: the night makes the next Mix du jour from it (prepared-mixes.js).
        if (prepared) prepared.sendPool(items.map((x) => x.id)).catch((e) => console.warn('[mix] pool', e.message || e));
        return poolMemo;
    }
    async function playlistPool() {
        if (poolMemo && poolMemo.day === day()) return poolMemo;
        if (!poolMemo && db) {
            try {
                const k = await keptPool();
                if (k) poolMemo = k;
            } catch { /* none kept */ }
        }
        if (!poolReading) poolReading = readPool().finally(() => { poolReading = null; });
        // An older pool: the mix now, the fresh pool for the next one.
        if (poolMemo && poolMemo.items.length) { poolReading.catch(() => {}); return poolMemo; }
        return poolReading;
    }

    // His artists of the moment and their like ones, in his playlists: two
    // songs at most of one artist, one of an album, nothing disliked (👎),
    // then the rest of his playlists, the liked artists (👍) first.
    async function mixFromPlaylists(seed, avoid) {
        const { items: whole, snaps } = await playlistPool();
        const items = whole.filter((x) => !(avoid && avoid.has(x.id)) && !(feedback && feedback.disliked(x.id)));
        if (items.length < 30) return null;
        const seeds = seeded(await seedArtists(30), seed).slice(0, 10);
        const near = new Set();
        for (const list of await Promise.all(seeds.slice(0, 5).map((a) => similarOf(a.own ? a.own.name : a.name)))) for (const s of list.slice(0, 12)) near.add(fold(s.name));
        const mine = new Set(seeds.map((a) => fold(a.name)));
        const byArtist = new Map();
        for (const x of seeded(items, seed)) {
            if (!byArtist.has(x.artist)) byArtist.set(x.artist, []);
            byArtist.get(x.artist).push(x);
        }
        const out = [];
        const albums = new Set();
        const perArtist = new Map();
        const take = (x, max) => {
            if (out.length >= 60 || albums.has(x.album) || (perArtist.get(x.artist) || 0) >= max) return false;
            if (feedback && feedback.artistScore(x.artist) < 0) return false;
            albums.add(x.album);
            perArtist.set(x.artist, (perArtist.get(x.artist) || 0) + 1);
            out.push(x.id);
            return true;
        };
        for (const a of mine) for (const x of byArtist.get(a) || []) if (!take(x, 2)) continue;
        for (const a of near) for (const x of (byArtist.get(a) || []).slice(0, 3)) take(x, 1);
        // Then his playlists at large, liked artists first, one each.
        const rest = seeded(items, seed + ':rest').sort((x, y) => (feedback ? feedback.artistScore(y.artist) - feedback.artistScore(x.artist) : 0));
        for (const x of rest) { if (out.length >= 60) break; take(x, 1); }
        // Spread: never the same artist twice in a row.
        const artistOf = new Map(items.map((x) => [x.id, x.artist]));
        const spread = [];
        const left = seeded(out, seed + ':order');
        while (left.length) {
            const last = spread.length ? artistOf.get(spread[spread.length - 1]) : null;
            const i = left.findIndex((id) => artistOf.get(id) !== last);
            spread.push(left.splice(i < 0 ? 0 : i, 1)[0]);
        }
        // From a kept pool, songs the library has not met yet: their snapshots.
        if (typeof library.adoptSnapshot === 'function') for (const id of spread) if (!library.getTrackSync(id) && snaps && snaps[id]) library.adoptSnapshot(id, snaps[id]);
        return spread;
    }

    async function makeDailyMix(spin = 0, avoid = null) {
        // Made at night by kaona-api (its mixes.js): at once. « Autre mix » is made here.
        if (!spin && prepared) {
            const ids = ((await prepared.daily().catch(() => null)) || []).filter((id) => !(avoid && avoid.has(id)));
            if (ids.length >= 30) {
                // The account's pool getting old: this device's playlists read behind, for the next night.
                prepared.poolStale().then((stale) => { if (stale && !poolReading) playlistPool().catch(() => {}); }).catch(() => {});
                return { ids, key: 'mix:daily', title: tr('radio.dailyMix') };
            }
        }
        const fromLists = await mixFromPlaylists(spin ? `${day()}:${spin}` : String(day()), avoid).catch(() => null);
        if (fromLists && fromLists.length >= 30) return { ids: fromLists, key: 'mix:daily', title: tr('radio.dailyMix') };
        return makeDailyMixFromLibrary(spin, avoid);
    }
    async function makeDailyMixFromLibrary(spin = 0, avoid = null) {
        // A different handful of his artists each day, among his top ones:
        // from his server, or from SoundCloud for those he only has on Last.fm.
        const seed = spin ? `${day()}:${spin}` : String(day());
        // Ten of thirty artists a day (sixteen before): fewer of the same ones day after day (17 Nov.).
        const seeds = seeded(await seedArtists(30), spin ? seed : day()).slice(0, 10);
        const owned = [];
        const theirs = [];
        // All at once, four at a time: his artists, then the like ones he has.
        const mine = await pool(seeds.map((a) => () => (a.own ? songsOf(a.own, 4, seed + a.own.id).then((ids) => ({ owned: ids })) : soundcloudOf(a.name, 3).then((ids) => ({ theirs: ids })))));
        for (const r of mine) { owned.push(...(r.owned || [])); theirs.push(...(r.theirs || [])); }
        const likes = await Promise.all(seeds.slice(0, 4).map((a) => similarOf(a.own ? a.own.name : a.name)));
        const extra = [];
        for (const list of likes) for (const s of list.slice(0, 10)) {
            const own = ownArtist(s.name);
            if (own && !seeds.some((x) => x.own === own) && !extra.includes(own)) extra.push(own);
        }
        for (const ids of await pool(extra.map((own) => () => songsOf(own, 2, seed + own.name)))) owned.push(...ids);
        const ids = weave(seeded(owned, seed), seeded(theirs, seed)).filter((id) => !avoid || !avoid.has(id));
        return { ids: ids.slice(0, 50), key: 'mix:daily', title: tr('radio.dailyMix') };
    }

    // ----- This time of day (Lucas's night, 4 Nov.) ----------------------------
    // What he plays at this hour, from the play log of these 90 days (± 2 h),
    // most played first, two songs of one artist at most, nothing disliked, in
    // an order that holds for the slot of the day. Nothing asked of anyone:
    // made at once. Four slots: morning (5–12), afternoon (12–18), evening
    // (18–22), night.
    const hourSlot = (h = new Date().getHours()) => (h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'afternoon' : h >= 18 && h < 22 ? 'evening' : 'night');
    async function makeHourMix() {
        const slot = hourSlot();
        const key = `hour:${day()}`;
        const kept = cache.get(key);
        if (kept && kept.slot === slot) return kept;
        let log = [];
        try { log = await library.recentPlays(2500); } catch { /* no log */ }
        const h = new Date().getHours();
        // Only songs the mix's page can show (in the library): one played from elsewhere alone left « Tes
        // nuits » empty (Lucas, 17 Nov.). Few listens at this hour: the window grows (2 h, 3 h, 5 h around
        // it, then any hour), then his liked songs fill it.
        const pickAround = (span, days) => {
            const since = Date.now() - days * 86400000;
            const near = (hh) => span >= 12 || Math.min(Math.abs(hh - h), 24 - Math.abs(hh - h)) <= span;
            const count = new Map();
            for (const p of log) {
                const at = Number(p.startedAt) || 0;
                if (at < since || !near(new Date(at).getHours())) continue;
                const t = p.track && p.track.id ? library.getTrackSync(p.track.id) : null;
                if (!t || t.unavailable || t.access === 'blocked' || !short(t)) continue;
                if (feedback && feedback.disliked(t.id)) continue;
                count.set(t.id, (count.get(t.id) || 0) + 1);
            }
            return count;
        };
        const perArtist = new Map();
        const picked = [];
        const take = (id) => {
            const t = library.getTrackSync(id);
            const a = t ? fold(firstArtist(t)) : '';
            if (picked.includes(id) || (perArtist.get(a) || 0) >= 2) return;
            perArtist.set(a, (perArtist.get(a) || 0) + 1);
            picked.push(id);
        };
        // The songs nearest this hour first (the most played), then the wider windows' ones.
        for (const [span, days] of [[2, 90], [3, 120], [5, 180], [12, 365]]) {
            for (const [id] of [...pickAround(span, days).entries()].sort((a, b) => b[1] - a[1])) { take(id); if (picked.length >= 40) break; }
            if (picked.length >= 30) break;
        }
        if (picked.length < 25 && typeof library.likedTracks === 'function') {
            for (const t of seeded(library.likedTracks().filter((x) => x && !x.unavailable && short(x)), `${day()}:${slot}:liked`)) { take(t.id); if (picked.length >= 40) break; }
        }
        const r = { ids: seeded(picked, `${day()}:${slot}`), key: 'mix:hour', title: tr('radio.hour.' + slot), slot };
        if (r.ids.length) cache.set(key, r);
        return r;
    }
    const discoveries = () => daily(`discover:${day()}`, () => makeDiscoveries().then((r) => freshen(r, 'mix:discoverShown', 15, 14, { byAlbum: false })));
    async function makeDiscoveries() {
        if (prepared) {
            const ids = ((await prepared.discover().catch(() => null)) || []).filter((id) => { const t = library.getTrackSync(id); return !t || !knownSong(t.artist, t.title); });
            if (ids.length >= 8) return { ids, key: 'mix:discover', title: tr('radio.dailyDiscoveries') };
        }
        // Like his artists, but neither in his library nor in his Last.fm history.
        const { known } = await lastfm();
        // At most 24 SoundCloud searches: each one counts in its quota.
        const seeds = seeded(await seedArtists(16), day() + 1).slice(0, 8);
        // The like artists of all the seeds at once, then their SoundCloud
        // songs four searches at a time.
        const seen = new Set();
        const names = [];
        for (const list of await Promise.all(seeds.map((a) => similarOf(a.own ? a.own.name : a.name)))) {
            for (const s of list.slice(0, 6)) {
                if (seen.has(fold(s.name)) || ownArtist(s.name) || known.has(fold(s.name)) || knownArtist(s.name)) continue;
                seen.add(fold(s.name));
                names.push(s.name);
            }
        }
        const found = (await pool(names.slice(0, 24).map((name) => () => soundcloudOf(name, 2)))).flat()
            .filter((id) => { const t = typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null; return !t || !knownSong(t.artist, t.title); }).slice(0, 40);
        return { ids: seeded(found, day()), key: 'mix:discover', title: tr('radio.dailyDiscoveries') };
    }

    // ----- A playlist's radio ------------------------------------------------
    const firstArtist = (t) => String(t.artist || '').split(/,|&| feat\.? | ft\.? | x /i)[0].trim();
    const nameKey = (artist, title) => fold(artist) + '|' + fold(cleanTitle(title));

    // Last.fm's songs alike one song, as { title, artist } items.
    async function similarSongs(t) {
        if (!kaona || typeof kaona.lastfmTrackSimilar !== 'function') return [];
        try { return (((await kaona.lastfmTrackSimilar({ artist: firstArtist(t), title: cleanTitle(t.title) })) || {}).similar || []).map((s) => ({ title: s.name, artist: s.artist })); } catch { return []; }
    }

    // ListenBrainz's radio of the playlist's first three artists, as items,
    // one of each in turn. Through kaona-api (/v1/listenbrainz/radio): LB
    // Radio answers 401 without a token since December 2025, and kaona-api
    // holds one. Signed out, an artist it cannot serve, or a kaona-api from
    // before (404): nothing, the rest of the radio as it is; slower than
    // 8 s: nothing this time. (`fetchImpl` stays in the signature, unused.)
    function within(promise) {
        let timer = null;
        const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), lbRadioTimeoutMs); });
        return Promise.race([Promise.resolve(promise).catch(() => null), late]).finally(() => clearTimeout(timer));
    }
    async function lbRadio(artists) {
        if (!kaona || typeof kaona.listenbrainzRadio !== 'function' || !artists.length) return [];
        if (typeof kaona.isSignedIn === 'function' && !kaona.isSignedIn()) return [];
        const lists = await pool(artists.slice(0, 3).map((artist) => async () => {
            const r = await within(kaona.listenbrainzRadio({ artist, mode: 'medium' }));
            return ((r && r.tracks) || []).map((x) => ({ title: (x && x.title) || '', artist: (x && x.artist) || '' })).filter((x) => x.title && x.artist);
        }), 3);
        const out = [];
        for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) out.push(l[i]);
        return out;
    }

    // Its stages run side by side (Lucas, 20 Nov.: « ça a mis très longtemps »): Last.fm's and LB Radio's named songs
    // from the start, the like artists' songs (their albums read six at a time, not one after the other) once
    // Last.fm named them; the results put together in a fixed order, so the same seed gives the same radio.
    // `seedKey`: another draw (« Radio » asked again on the same playlist: library-playlists-ui.js radioPlaylist).
    async function makePlaylistRadio(id, { seedKey = '' } = {}) {
        // « Loved » is the likes, not a playlist.
        const loved = id === 'liked';
        const own = library.playlistById(id);
        const sp = !own && library.serverPlaylistById ? library.serverPlaylistById(id) : null;
        const title = loved ? tr('common.liked') : (own || sp || {}).title || 'Playlist';
        const key = 'radio:pl:' + id;
        let songs = [];
        try { songs = (loved ? await (library.likedEverywhere ? library.likedEverywhere() : library.likedTracks()) : own ? await library.playlistTracks(id) : await library.serverPlaylistTracks(id)).filter((t) => t && !t.unavailable); } catch { songs = []; }
        if (!songs.length) return { ids: [], key, title: tr('radio.title', { title }) };
        // Strict Spotify: its songs name no artist, genre nor seed of the radio (they only count among what is known).
        const seedSongs = songs.filter((t) => !strictTrack(t));
        const seed = id + ':' + (seedKey || day());
        // The profile: the artists by their songs, the genres, the songs to start from.
        const byArtist = new Map();
        const byGenre = new Map();
        for (const t of seedSongs) {
            const a = firstArtist(t);
            if (a) { const e = byArtist.get(fold(a)) || { name: a, n: 0 }; e.n++; byArtist.set(fold(a), e); }
            const g = String(t.genre || '').trim().toLowerCase();
            if (g) byGenre.set(g, (byGenre.get(g) || 0) + 1);
        }
        const top = [...byArtist.values()].sort((x, y) => y.n - x.n).slice(0, 8);
        const genres = [...byGenre.entries()].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([g]) => g);
        const seeds = seeded(seedSongs.filter((t) => top.some((a) => fold(a.name) === fold(firstArtist(t)))), seed).slice(0, 10);
        // Nothing the playlist has, nor his likes: by id, and by name (the same song from another source).
        const out = new Set([...songs.map((t) => t.id), ...library.likedTracks().map((t) => t.id)]);
        const known = new Set(songs.map((t) => nameKey(t.artist, t.title)));
        // 2. The songs Last.fm finds alike, 3. LB Radio: named songs, found on his servers. Started at once.
        const namedJob = (async () => {
            const [similar, lb] = await Promise.all([pool(seeds.map((t) => () => similarSongs(t)), 6), lbRadio(top.map((a) => a.name))]);
            const named = [];
            const add = (items) => { for (const it of items) { const k = nameKey(it.artist, it.title); if (known.has(k) || knownSong(it.artist, it.title)) continue; known.add(k); named.push(it); } };
            for (const list of similar) add(list.slice(0, 10));
            add(lb);
            const ids = [];
            if (named.length && typeof library.matchNamed === 'function') {
                try { for (const m of await library.matchNamed(named.slice(0, 80))) if (m && m.track) ids.push(m.track.id); } catch { /* none found */ }
            }
            return ids;
        })().catch(() => []);
        // 5. SoundCloud's related songs of its SoundCloud songs (five requests at most): the underground neighbours.
        const scJob = (async () => {
            if (typeof library.relatedTracks !== 'function') return [];
            const scSeeds = seeded(songs.filter((t) => t.service === 'soundcloud'), seed).slice(0, 5);
            const sc = [];
            for (const list of await pool(scSeeds.map((t) => () => library.relatedTracks(t.id, { limit: 20 })))) sc.push(...(list || []).filter((t) => (!t.access || t.access === 'playable') && short(t)).slice(0, 6).map((t) => t.id));
            return sc;
        })().catch(() => []);
        // Its own artists: one more song each, from his servers.
        const ownJob = pool(top.map((a) => async () => { const o = ownArtist(a.name); return o ? songsOf(o, 1, seed + a.name) : []; }), 6);
        // 1. The like artists of its artists: his servers, else SoundCloud (ten searches at most).
        const likes = await pool(top.map((a) => () => similarOf(a.name)), 8);
        const near = [];
        for (const [i, list] of likes.entries()) for (const s of (list || []).slice(0, 8)) {
            if (byArtist.has(fold(s.name)) || near.some((x) => fold(x.name) === fold(s.name))) continue;
            near.push({ name: s.name, w: top[i].n * (s.match || 0.5) });
        }
        near.sort((x, y) => y.w - x.w);
        const nearOwned = [];
        const toSearch = [];
        for (const s of near.slice(0, 40)) { const a = ownArtist(s.name); if (a) { if (nearOwned.length < 24) nearOwned.push([a, s.name]); } else if (toSearch.length < 10) toSearch.push(s.name); }
        const nearJob = pool(nearOwned.map(([a, name]) => () => songsOf(a, 3, seed + name)), 6);
        const searchJob = pool(toSearch.map((n) => () => soundcloudOf(n, 2)));
        // 4. Jellyfin's own mix of the playlist (or of its first songs): what he has that goes with it, no quota.
        const mixJob = (async () => {
            if (typeof library.instantMix !== 'function') return [];
            const fromList = sp ? await library.instantMix(id) : [];
            const mixes = fromList.length ? [fromList] : await pool(seeds.filter((t) => !t.service).slice(0, 3).map((t) => () => library.instantMix(t.id, { limit: 20 })));
            // Jellyfin mixes by loose genre: only what fits, its artists or the like ones, or its genres.
            const fits = (t) => { const ar = fold(firstArtist(t)); if (!ar || ar === 'artiste inconnu' || ar === 'unknown artist') return false; const g = String(t.genre || '').trim().toLowerCase(); return byArtist.has(ar) || near.some((x) => fold(x.name) === ar) || (g && genres.includes(g)); };
            const ids = [];
            for (const list of mixes) ids.push(...seeded((list || []).filter((t) => !t.unavailable && short(t) && fits(t)), seed).slice(0, 15).map((t) => t.id));
            return ids;
        })().catch(() => []);
        const [nearIds, searched, ownIds, mixIds, scIds, namedIds] = await Promise.all([nearJob, searchJob, ownJob, mixJob, scJob, namedJob]);
        // Put together in the order the radio was made before: the like artists, its own artists, Jellyfin's mix
        // and the named songs he has; the like artists' SoundCloud songs, then SoundCloud's related ones.
        const owned = [...nearIds.flat(), ...ownIds.flat(), ...mixIds, ...namedIds];
        const found = [...searched.flat(), ...scIds];
        // Two songs per artist at most, none of the playlist's, each song once (by name too).
        const perArtist = new Map();
        const picked = new Set();
        const keep = (id) => {
            if (out.has(id)) return false;
            const t = library.getTrackSync(id);
            if (!t) return false;
            const nk = nameKey(t.artist, t.title);
            if (picked.has(nk) || knownSong(t.artist, t.title)) return false;
            picked.add(nk);
            const a = fold(firstArtist(t));
            const n = perArtist.get(a) || 0;
            if (n >= 2) return false;
            perArtist.set(a, n + 1);
            out.add(id);
            return true;
        };
        const ids = weave(seeded([...new Set(owned)], seed), seeded([...new Set(found)], seed)).filter(keep).slice(0, 50);
        return { ids, key, title: tr('radio.title', { title }) };
    }
    // The same radio all day for a playlist (in memory: it is asked for by a tap); `fresh`: another draw, kept
    // in its place (« Radio » asked again on a playlist: its radio playlist made anew).
    const playlistRadio = (id, { fresh = false } = {}) => {
        const key = 'plradio:' + id + ':' + day();
        if (!fresh && cache.has(key)) return Promise.resolve(cache.get(key));
        return makePlaylistRadio(id, fresh ? { seedKey: String(Date.now()) } : {}).then((r) => { if (r.ids.length) cache.set(key, r); return r; });
    };

    // ----- A genre's mix (« Pour toi », Lucas, 13 Nov.: « Shoegaze mix, Breakcore mix… ») -----------
    // His albums of that family (genre-mixes.js), a different handful each day, three songs of each;
    // then the songs he has of the like artists of the first ones (Last.fm). Made when asked, kept for
    // the day in memory.
    async function makeGenreMix(slug) {
        const fam = familyOf(slug);
        const key = `genre:${slug}`;
        if (!fam) return { ids: [], key, title: String(slug || '') };
        const title = tr('genre.mix', { genre: fam.label });
        const seed = `${day()}:${slug}`;
        const albums = seeded(library.albums().filter((a) => albumInFamily(a, slug)), seed).slice(0, 16);
        const lists = await pool(albums.map((al) => async () => {
            const tracks = await library.albumTracks(al.id);
            return seeded(tracks.filter((t) => !t.unavailable && t.access !== 'blocked' && short(t)), seed + al.id).slice(0, 3).map((t) => t.id);
        }));
        const owned = lists.flat();
        const firsts = [...new Set(albums.slice(0, 3).map((a) => a.artist).filter(Boolean))];
        const likes = await Promise.all(firsts.map((name) => similarOf(name)));
        const extra = [];
        for (const list of likes) for (const s of list.slice(0, 8)) {
            const own = ownArtist(s.name);
            if (own && !extra.includes(own) && !firsts.some((n) => fold(n) === fold(own.name))) extra.push(own);
        }
        for (const ids of await pool(extra.slice(0, 8).map((own) => () => songsOf(own, 2, seed + own.name)))) owned.push(...ids);
        return { ids: [...new Set(seeded(owned, seed))].slice(0, 50), key, title };
    }
    function genreMix(slug) {
        const key = `genre-${slug}:${day()}`;
        if (cache.has(key)) return Promise.resolve(cache.get(key));
        return once(key, () => makeGenreMix(slug).then((r) => { if (r.ids.length) cache.set(key, r); return r; }))();
    }

    // ----- A mix of one of his artists, and what he plays on repeat (more-mixes.js) ------------------
    async function makeArtistMix(name) {
        const title = tr('genre.mix', { genre: name });
        const seed = `${day()}:${fold(name)}`;
        const own = ownArtist(name);
        const heard = [...(typeof library.likedTracks === 'function' ? library.likedTracks() : []), ...(await library.recentPlays(2500).catch(() => [])).map((p) => p.track && library.getTrackSync(p.track.id))];
        const his = songsBy(name, heard).filter((t) => !t.unavailable && t.access !== 'blocked' && short(t) && !strictTrack(t) && !(feedback && feedback.disliked(t.id)));
        const mayPlay = (ids) => ids.filter((id) => !strictTrack(library.getTrackSync(id)));
        const theirs = [...new Set([...(own ? mayPlay(await songsOf(own, 14, seed)) : []), ...seeded(his, seed).slice(0, 14).map((t) => t.id)])].slice(0, 22);
        const near = (await similarOf(name)).map((s) => ownArtist(s.name)).filter((a) => a && a !== own);
        const like = (await pool([...new Set(near)].slice(0, 10).map((a) => () => songsOf(a, 2, seed + a.name)))).flat();
        // Few songs of his own: more of the artist from SoundCloud, as the day's mix does.
        if (theirs.length + like.length < 25) theirs.push(...await soundcloudOf(name, 12));
        return { ids: [...new Set(seeded([...theirs, ...mayPlay(like)], seed))].slice(0, 50), key: 'artistmix:' + fold(name), title };
    }
    function artistMix(name) {
        const key = `artist-${fold(name)}:${day()}`;
        if (cache.has(key)) return Promise.resolve(cache.get(key));
        return once(key, () => makeArtistMix(name).then((r) => { if (r.ids.length) cache.set(key, r); return r; }))();
    }
    async function repeatMix() {
        const ok = (id) => { const t = library.getTrackSync(id); return !!t && !t.unavailable && t.access !== 'blocked' && !strictTrack(t) && !(feedback && feedback.disliked(id)); };
        return { ids: repeatIds(await library.recentPlays(2500).catch(() => []), { ok }), key: 'repeatmix', title: tr('mixMore.repeat') };
    }

    // Asked twice at once (made in the background, then a tap): one making.
    const inflight = new Map();
    const once = (key, fn) => () => {
        if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
        return inflight.get(key);
    };
    // A mix of the day already made (Home's card shows its covers), or null.
    // Without what he set aside since (« Pas pour moi »): Home's covers follow at once.
    const peek = (kind) => { const r = cache.get(`${kind}:${day()}`) || null; return r ? { ...r, ids: keeps(r.ids) } : null; };
    // « Pas pour moi » (known.js): what he set aside leaves every radio and mix,
    // even one made earlier today.
    const sift = (make) => async (...args) => {
        const r = await make(...args);
        if (!known || typeof known.isNope !== 'function') return r;
        if (typeof known.refreshNopes === 'function') await known.refreshNopes().catch(() => {});
        // A song's radio keeps its seed, whatever was said of it.
        const seed = r.key && r.key.startsWith('radio:') && !r.key.startsWith('radio:pl:') ? r.ids.slice(0, 1) : [];
        return { ...r, ids: [...seed, ...keeps(r.ids.slice(seed.length))] };
    };
    // The same sifting on a list in hand, with what is known now (no reading):
    // the mix's page being shown, Home's covers, the player (app.js radio.nope).
    const trackOf = (id) => (typeof library.getTrackSync === 'function' ? library.getTrackSync(id) : null);
    const keeps = (ids) => (known && typeof known.isNope === 'function' ? siftIds(ids, trackOf, known.isNope) : ids.slice());
    // A song's radio kept in the library (« Radios »): its seed, its songs and
    // their snapshots, on the device (`radios:saved`, newest first). Opened
    // again, the same songs; « Renouveler » makes it anew. Which radios are
    // kept follows the Kaolu Account (account-prefs.js, by seed song): one that
    // comes from another device has no songs yet and is drawn when opened.
    const RADIOS = 'radios:saved';
    const MAX_RADIOS = 40;
    const readRadios = async () => {
        if (!db) return [];
        try { const all = await db.settings.get(RADIOS, []); return Array.isArray(all) ? all : []; } catch { return []; }
    };
    let radiosWriting = Promise.resolve();
    const writeRadios = (edit) => {
        radiosWriting = radiosWriting.then(async () => { if (db) { await db.settings.set(RADIOS, edit(await readRadios())).catch(() => {}); localChanged(RADIOS); } });
        return radiosWriting;
    };
    const snapOf = (id) => (typeof library.trackSnapshot === 'function' ? library.trackSnapshot(id) : null);
    const findBack = (id, snaps) => library.getTrackSync(id) || (snaps && snaps[id] && typeof library.adoptSnapshot === 'function' ? library.adoptSnapshot(id, snaps[id]) : null);
    async function savedRadios() {
        return (await readRadios()).map((e) => ({ id: e.id, title: e.title, seed: e.seed, at: e.at, count: (e.ids || []).length }));
    }
    async function trackRadio(track, { fresh = false } = {}) {
        const id = String(track.id || '');
        const kept = (await readRadios()).find((e) => e.id === id);
        if (kept && !fresh) {
            const ids = (kept.ids || []).filter((x) => findBack(x, kept.snaps));
            if (ids.length) return { ids, key: 'radio:' + id, title: kept.title, seed: kept.seed };
        }
        const r = await sift(radio)(track);
        if (!r.ids.length) return r;
        const snaps = {};
        for (const x of r.ids) { const sn = snapOf(x); if (sn) snaps[x] = sn; }
        const seed = { id, title: track.title || '', artist: track.artist || '', cover: track.cover || '' };
        await writeRadios((all) => [{ id, title: r.title, seed, at: Date.now(), ids: r.ids, snaps }, ...all.filter((e) => e.id !== id)].slice(0, MAX_RADIOS));
        return { ...r, seed };
    }
    // Its seed song, found again (the radio's page, from the library).
    async function radioSeed(id) {
        const e = (await readRadios()).find((x) => x.id === id);
        if (!e) return library.getTrackSync(id) || null;
        return findBack(id, e.snaps) || { ...e.seed };
    }
    const forgetRadio = (id) => writeRadios((all) => all.filter((e) => e.id !== id));

    const api = { trackRadio, savedRadios, radioSeed, forgetRadio, radio: sift(radio), playlistRadio: sift(playlistRadio), genreMix: sift((slug) => genreMix(slug)), artistMix: sift((name) => artistMix(name)), repeatMix: sift(repeatMix), dailyMix: sift(once('mix', dailyMix)), rerollDaily: sift(rerollDaily), discoveries: sift(once('discover', discoveries)), hourMix: sift(once('hour', makeHourMix)), hourSlot, seedArtists, peek, keeps, quick: (kind) => quick(kind).then((r) => (r ? sift(async () => r)().then((s) => ({ ...r, ids: s.ids })) : null)) };
    lastMade = api;
    return api;
}
