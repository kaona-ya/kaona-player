// Digging's « Kaona » section (Lucas, 26 Nov.: « dans l'onglet Digging, je n'ai pas accès à mes playlists
// Kaona »): a Kaona playlist, or Kaona's « Titres likés », opened in MyDiscover (mydiscover-view.js).
//
// MyDiscover knows Spotify songs only. Kaona hands it the list itself, each song as its Spotify id, title,
// artists, cover and album, in the page's #fragment (`kaona=<base64url of JSON>`, embed.rs): the page shows
// it as one of its playlists and asks Spotify for nothing to draw it. Its Spotify version, for a song of
// another source (YouTube, Jellyfin, SoundCloud, a file): what Kaona knows already (the song itself, its
// liked copy at Spotify, the twin of a Spotify copy `sp_…`, a song found before), else searched in
// Spotify's catalogue while the playlist is open: one request at a time, spaced, a few per opening, none
// during the quota pause (spotify.js); the answers, found or not, kept on the device.

import { spotifyBlocked } from '../sources/spotify.js';
import { twinQueries, pickTwin } from './spotify-mirror.js';
import { cleanTitle, artistNames } from './match.js';
import { foldText } from './cross-match.js';

// A Kaona playlist's id (`p<hash>`, `sp_<Spotify id>`, a channel's…), as a route carries it.
export const KAONA_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const SID = /^[A-Za-z0-9]{22}$/;
// Spotify's covers: only their hash goes (the page builds the address back, and takes no other host).
const COVER = /^https:\/\/i\.scdn\.co\/image\/([0-9a-f]{16,64})$/i;
// What the page is handed at most: the first 1 000 songs (« Titres likés » runs past 3 000), ~150 kB.
export const MAX_SONGS = 1000;
// The data's length at most, under embed.rs's (512 KiB) and the page's.
export const MAX_DATA = 500000;
const MAX_TEXT = 200;
// Catalogue searches per opening of a playlist, one every GAP_MS: the rest at the next opening.
export const MAX_LOOKUPS = 30;
export const GAP_MS = 1500;
const CACHE_KEY = 'kaona:digging:twins';
const MAX_CACHE = 4000;
const MISS_TTL_MS = 14 * 24 * 3600 * 1000;

export const coverHash = (url) => { const m = COVER.exec(String(url || '')); return m ? m[1].toLowerCase() : ''; };
const text = (s) => String(s || '').slice(0, MAX_TEXT);

/** A song as the page takes it: [Spotify id, title, artists, cover hash, album]. */
export function songRow(sid, t) {
    return [String(sid), text(t && t.title), text(t && t.artist), coverHash(t && (t.cover || t.coverArt)), text(t && t.album)];
}

/** What a song is known by in the cache: its ISRC, else its first artist and clean title. */
export function twinKey(t) {
    if (!t) return '';
    if (t.isrc) return 'isrc:' + String(t.isrc).trim().toUpperCase();
    const title = foldText(cleanTitle(t.title));
    return title ? 'n:' + foldText(artistNames(t.artist)[0] || '') + '|' + title : '';
}

/** The songs found (rows) and not found (misses, with when) in Spotify's catalogue, kept on the device. */
export function createTwinCache(storage = (typeof localStorage !== 'undefined' ? localStorage : null), now = () => Date.now()) {
    let map = null;
    const load = () => {
        if (map) return map;
        map = new Map();
        try {
            const v = storage ? JSON.parse(storage.getItem(CACHE_KEY) || 'null') : null;
            if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) map.set(k, x);
        } catch { /* private mode, or not JSON */ }
        return map;
    };
    const save = () => {
        const m = load();
        while (m.size > MAX_CACHE) m.delete(m.keys().next().value);
        try { if (storage) storage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(m))); } catch { /* full, private mode */ }
    };
    return {
        /// A row found before, or null.
        row(key) { const x = key && load().get(key); return Array.isArray(x) && SID.test(x[0] || '') ? x : null; },
        /// Asked already: found, or not found these two weeks.
        known(key) { const x = key && load().get(key); return Array.isArray(x) || (!!x && now() - (Number(x.no) || 0) < MISS_TTL_MS); },
        put(key, row) { if (!key) return; const m = load(); m.delete(key); m.set(key, row || { no: now() }); save(); },
    };
}

/**
 * Its Spotify version, if Kaona knows it: the song itself (a Spotify song), its liked copy at Spotify
 * (library.spotifyTwin), the twin of a Spotify copy (`sp_…`, spotify-mirror.js), a song found before.
 * → a row (songRow), or null.
 */
export function knownRow({ library, track, playlistId = null, cache = null }) {
    if (!track || track.unavailable || !track.id) return null;
    const sidOf = (id) => { const s = typeof library.spotifySongId === 'function' ? library.spotifySongId(id) : null; return s && SID.test(s) ? s : null; };
    const own = sidOf(track.id);
    if (own) return songRow(own, track);
    const twin = typeof library.spotifyTwin === 'function' ? library.spotifyTwin(track.id) : null;
    if (twin && sidOf(twin)) return songRow(sidOf(twin), (typeof library.getTrackSync === 'function' && library.getTrackSync(twin)) || track);
    const mirrored = playlistId && typeof library.mirrorSpotifyIdOf === 'function' ? library.mirrorSpotifyIdOf(playlistId, track.id) : null;
    if (mirrored && SID.test(mirrored)) return songRow(mirrored, { ...track, cover: coverHash(track.cover) ? track.cover : '' });
    return cache ? cache.row(twinKey(track)) : null;
}

/** The page's list: the rows of the songs known (each Spotify song once), the songs still to search. */
export function buildRows({ library, tracks, playlistId = null, cache = null, max = MAX_SONGS }) {
    const rows = [];
    const seen = new Set();
    const missing = [];
    for (const t of (tracks || []).slice(0, max)) {
        const r = knownRow({ library, track: t, playlistId, cache });
        if (r) { if (!seen.has(r[0])) { seen.add(r[0]); rows.push(r); } continue; }
        // A song known by name (a channel's upload, `named:…`) included: its title and artist are clean.
        if (t && !t.unavailable && t.title) missing.push(t);
    }
    return { rows, missing };
}

// base64url of the UTF-8 text: letters, digits, `-` and `_` only (embed.rs lets those through).
export function toBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromBase64Url(s) {
    const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// ----- Kaona's playlists as tiles of MyDiscover's grid (27 Nov.) -----
// Lucas: « Digging », for him, is MyDiscover's grid, the liked songs' heart then his Spotify playlists as tiles:
// his Kaona playlists come first there. Their list goes with every pick (`…&lists=<data>`) and alone when it
// changes (`lists=<data>`): [kind, id, title, covers]. A click on a tile comes back as `digging:open` (embed.rs).

// A cover as a token the page turns back into an address on a public host it knows; any other picture (a
// Jellyfin server's, with its key; a file of this device; a picture he chose, kept here as data) stays here.
const COVER_TOKENS = [
    [/^https:\/\/i\.scdn\.co\/image\/([0-9a-f]{16,64})$/i, 's'],
    [/^https:\/\/image-cdn-(?:ak|fa)\.spotifycdn\.com\/image\/([0-9a-f]{16,64})$/i, 'c'],
    [/^https:\/\/mosaic\.scdn\.co\/\d{2,4}\/([0-9a-f]{40,400})$/i, 'm'],
    [/^https:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,20})\/[A-Za-z0-9_.-]+$/, 'y'],
];
export function coverToken(url) {
    const u = String(url || '');
    for (const [re, k] of COVER_TOKENS) { const m = re.exec(u); if (m) return k + (k === 'y' ? m[1] : m[1].toLowerCase()); }
    return '';
}
const MAX_TILES = 500;

/**
 * The tiles' data: « Titres likés » then the playlists (`lists`, digging.js diggingKaonaPlaylists), each with
 * up to 4 covers: its own picture when it is a public one (`artOf(id)`), else its songs' (`coversOf(id)`,
 * library.playlistCovers), for the liked songs the first ones (`likedCovers()`). → { data, sig }, or null
 * when there is nothing to show.
 */
export function tilesData(lists, { artOf = () => '', coversOf = () => null, likedCovers = () => [] } = {}) {
    const rows = [];
    for (const p of (lists || []).slice(0, MAX_TILES)) {
        const own = p.kind === 'kaona' ? coverToken(artOf(p.id)) : '';
        const pics = own ? [own] : ((p.kind === 'kaona-liked' ? likedCovers() : coversOf(p.id)) || []).map(coverToken).filter(Boolean);
        rows.push([p.kind === 'kaona-liked' ? 'liked' : 'kaona', p.kind === 'kaona-liked' ? '' : p.id, text(p.title), [...new Set(pics)].slice(0, 4)]);
    }
    if (!rows.length) return null;
    const data = toBase64Url(JSON.stringify({ v: 1, x: rows }));
    return { data, sig: sigOf(data) };
}

/** The pick's data: { v: 1, t: title, x: rows }, as base64url. */
export const encodePick = (title, rows) => toBase64Url(JSON.stringify({ v: 1, t: text(title), x: rows }));

// A short signature of the data: a changed list is sent again, the same one never.
function sigOf(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36) + '.' + s.length.toString(36);
}

/**
 * The Kaona picks of Digging, one at a time. `open(ref)` ({ kind: 'kaona', id } or { kind: 'kaona-liked' })
 * gives what the page is asked for now: { kind: 'kaona', id: data, sig, total, found }, or { kind:
 * 'kaona', pending: true } while the list is read; `onPick(pick)` when it is ready, or changed (the playlist
 * edited, `changed`; more songs found). `close()` when Digging goes or opens something else: the searches
 * stop. `likedTitle()`: the side bar's name of « Titres likés ».
 */
export function createDiggingKaona({ library, onPick = () => {}, cache = createTwinCache(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), clock = () => Date.now(), gapMs = GAP_MS, maxLookups = MAX_LOOKUPS, likedTitle = () => 'Titres likés', debounceMs = 600 } = {}) {
    let current = null; // the ref open
    let pick = null;    // its last pick
    let gen = 0;        // a new ref (or close): what was under way for the old one stops
    let searching = null;
    let timer = 0;
    let budget = 0;     // the searches left for the list open (MAX_LOOKUPS an opening)
    let lastAsk = -Infinity; // the last search, whatever the list: playlists clicked one after the other stay spaced

    const sameRef = (a, b) => !!a && !!b && a.kind === b.kind && (a.id || '') === (b.id || '');
    const titleOf = (ref) => (ref.kind === 'kaona-liked' ? likedTitle() : ((library.playlists || []).find((p) => p && p.id === ref.id) || {}).title || '');
    async function tracksOf(ref) {
        if (ref.kind === 'kaona-liked') return (typeof library.likedEverywhereKept === 'function' && library.likedEverywhereKept()) || (typeof library.likedEverywhere === 'function' ? await library.likedEverywhere() : []);
        return typeof library.playlistTracks === 'function' ? library.playlistTracks(ref.id) : [];
    }
    async function build(g) {
        const ref = current;
        if (!ref) return null;
        const tracks = (await tracksOf(ref)) || [];
        if (g !== gen) return null;
        const { rows, missing } = buildRows({ library, tracks, playlistId: ref.kind === 'kaona' ? ref.id : null, cache });
        // Long names (Japanese, three bytes a letter): the last songs left out until it fits.
        let shown = rows;
        let data = encodePick(titleOf(ref), shown);
        while (data.length > MAX_DATA && shown.length) { shown = shown.slice(0, Math.floor(shown.length * 0.8)); data = encodePick(titleOf(ref), shown); }
        // Out of the count: the songs no source has any more (nothing to find).
        return { pick: { kind: 'kaona', id: data, sig: sigOf(data), total: rows.length + missing.length, found: shown.length }, missing };
    }
    // A new list for the page: told when it differs from the last.
    function take(g, r) {
        if (!r || g !== gen) return false;
        const was = pick;
        pick = r.pick;
        if (!was || was.sig !== pick.sig) onPick(pick);
        return true;
    }

    const spotify = () => {
        const sp = library.spotifyServer;
        const c = sp && typeof library.clientOf === 'function' ? library.clientOf(sp.id) : null;
        return c && typeof c.catalogSearch === 'function' ? c : null;
    };
    // The songs still to find, searched one request at a time while this list is open.
    async function search(g, missing) {
        let asked = 0;
        let found = 0;
        const stop = () => g !== gen || budget <= 0 || spotifyBlocked('search') || library.offlineNow;
        outer: for (const t of missing) {
            const key = twinKey(t);
            if (!key || cache.known(key)) continue;
            const qs = twinQueries(t);
            let hit = null;
            let done = true;
            for (const [i, q] of qs.entries()) {
                const c = spotify();
                if (!c || stop()) { done = false; break outer; }
                const since = clock() - lastAsk;
                if (since < gapMs) await wait(gapMs - since);
                if (stop()) { done = false; break outer; }
                asked += 1;
                budget -= 1;
                lastAsk = clock();
                let songs = [];
                try { songs = await c.catalogSearch(q, { limit: 10 }); } catch (e) {
                    // The quota pause, Spotify unreachable: no answer kept, asked again another time.
                    console.warn('[digging]', e && e.message ? e.message : e);
                    done = false;
                    break outer;
                }
                hit = pickTwin(t, songs, { byIsrc: i === 0 && !!t.isrc });
                if (hit && SID.test(String(hit.id || ''))) break;
                hit = null;
            }
            if (hit) { cache.put(key, songRow(hit.id, { title: hit.title, artist: hit.artist, cover: hit.coverArt, album: hit.album })); found += 1; }
            else if (done) cache.put(key, null);
        }
        // Sent once, at the end: each list sent draws the page's grid again.
        if (found && g === gen) take(g, await build(g));
        return { asked, found };
    }
    function startSearch(g, missing) {
        if (!missing.length || g !== gen) return;
        // One search at a time: the one of an older list stops at its next step (gen), this one follows it.
        const before = searching || Promise.resolve();
        const run = before.then(() => (g === gen ? search(g, missing) : null)).catch((e) => console.warn('[digging]', e));
        searching = run.finally(() => { if (searching === run) searching = null; });
    }

    return {
        /// What the page is asked for, now: the list made for `ref`, or pending while it is made.
        open(ref) {
            if (sameRef(ref, current)) return pick || { kind: 'kaona', pending: true };
            current = { kind: ref.kind, id: ref.id || '' };
            pick = null;
            budget = maxLookups;
            const g = ++gen;
            build(g).then((r) => { if (take(g, r)) startSearch(g, r.missing); }).catch((e) => console.warn('[digging]', e));
            return { kind: 'kaona', pending: true };
        },
        /// A library change: the list open made again (once for a burst), sent when it differs.
        changed(what, data) {
            if (!current) return;
            const mine = current.kind === 'kaona-liked'
                ? ['likes', 'liked-everywhere', 'playlists'].includes(what)
                : what === 'playlists' && (!data || !data.id || data.id === current.id);
            if (!mine) return;
            clearTimeout(timer);
            const g = gen;
            // A song added: searched too, within what is left of this opening's searches.
            timer = setTimeout(() => { build(g).then((r) => { if (take(g, r)) startSearch(g, r.missing); }).catch(() => {}); }, debounceMs);
        },
        /// Digging gone, or one of its other picks: nothing more for the list that was open.
        close() { if (!current) return; current = null; pick = null; gen += 1; clearTimeout(timer); },
        /// The list open, and its last pick (the side bar's count).
        get current() { return current; },
        get pick() { return pick; },
        /// For the tests: the search under way.
        idle() { return searching || Promise.resolve(); },
    };
}
