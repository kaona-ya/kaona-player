// SoundCloud as a source: the liked tracks and the playlists of the account
// linked to the Kaolu Account. kaona-api holds the OAuth link (client secret and
// refresh token never reach a device) and hands out a fresh access token;
// this client calls api.soundcloud.com with it, `Authorization: OAuth <token>`.
//
// It speaks the interface of the other sources (ping, allAlbums, album, song,
// search, starred, star, unstar, scrobble, streamUrl, coverUrl) and, like a
// Jellyfin or Subsonic server, playlists() and playlist(id): SoundCloud has no
// albums, so its likes ("Likes SoundCloud", first) and its playlists are the
// source's playlists, listed in the sidebar, not among the albums. Streams are
// never listed ahead: SoundCloud counts every request to /streams (1 500 a
// day per app) and its URLs expire, so `resolveStream` asks for one when a
// track starts. A track's `access` says whether it plays in full (playable),
// as a 30 s preview (preview) or not at all (blocked).
//
// Terms of use: a player of our own must credit the uploader, show the
// SoundCloud logo and link to the track's page; the app does it with
// `permalinkUrl`, `uploader` and `uploaderUrl` (src/app/attribution.js).

import { t, dateLocale } from '../app/i18n.js';
import { createPace } from './soundcloud-pace.js';
import { fold } from '../app/match.js';

export const SOUNDCLOUD_API_URL = 'https://api.soundcloud.com';
export const LIKES_ALBUM_ID = 'likes';
export const LIKES_ALBUM_TITLE = 'Likes SoundCloud';

const PAGE = 200;     // the API's maximum

// SoundCloud's limits are the app's (its client id), for every device of every
// user together and whatever else uses the same id: about 100 requests a
// minute, 1 500 streams a day, 500 reads of likes a day. Each device keeps a
// budget of its own under them and a pace (soundcloud-pace.js). A 429 pauses
// what was refused: the likes, the streams, or everything, for as long as
// SoundCloud says, else a minute, longer each time it refuses again.
const USAGE_KEY = 'kaona:soundcloud-usage';
export const SOUNDCLOUD_BUDGET = { streams: 300, search: 600, likes: 100 };
const PAUSE_MS = 60 * 1000;
const PAUSE_MAX_MS = 30 * 60 * 1000;
const LONGEST_MS = 25 * 3600 * 1000; // a reset time further than that is not believed
const FEW_LEFT = 10;                 // requests SoundCloud says are left, under which the lists wait
// All the likes are read again once a day at most; in between, the first pages up to the ones known.
const LIKES_WHOLE_MS = 24 * 3600 * 1000;
const pace = createPace();
const today = () => new Date().toISOString().slice(0, 10);
let memUsage = null; // where localStorage is missing (tests)
function readUsage() {
    let u = memUsage;
    try { if (typeof localStorage !== 'undefined') u = JSON.parse(localStorage.getItem(USAGE_KEY) || 'null'); } catch { /* private mode */ }
    if (!u || u.day !== today()) {
        const { blockedUntil = 0, likesUntil = 0, streamsUntil = 0, refused = {} } = u || {};
        u = { day: today(), streams: 0, search: 0, likes: 0, blockedUntil, likesUntil, streamsUntil, refused };
    }
    return u;
}
function writeUsage(u) {
    memUsage = u;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(USAGE_KEY, JSON.stringify(u)); } catch { /* private mode */ }
}
const quotaError = (msg) => Object.assign(new Error(msg), { quota: true });
const until = (u, what) => Number(u[what]) || 0;
// Songs do not play from SoundCloud while everything, or the streams, are paused.
const playsAgainAt = (u) => Math.max(until(u, 'blockedUntil'), until(u, 'streamsUntil'));
/// This device's SoundCloud use today, and whether it holds back.
export function soundcloudUsage() {
    const u = readUsage();
    return { ...u, blockedUntil: playsAgainAt(u), budget: SOUNDCLOUD_BUDGET, blocked: playsAgainAt(u) > Date.now() };
}
export const soundcloudBlocked = () => playsAgainAt(readUsage()) > Date.now();
const clock = (ms) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
/// What a request counts in: 'streams', 'likes' (reading them, a heart given or taken), or 'all'.
const familyOf = (pathname, kind) => (kind === 'streams' ? 'streams' : /^\/(me\/)?likes\//.test(pathname) ? 'likes' : 'all');
const PAUSED = { streams: 'streamsUntil', likes: 'likesUntil', all: 'blockedUntil' };
/// An error saying why no request of `family` may go now. A heart (`write`) waits only when SoundCloud refused,
/// not when the last reads of the likes are spared.
function checkPause(family, write = false) {
    const u = readUsage();
    const spared = write && !(u.refused && u.refused[family]);
    const at = Math.max(until(u, 'blockedUntil'), spared ? 0 : until(u, PAUSED[family]));
    if (at > Date.now()) throw quotaError(t('soundcloud.quota.blocked', { time: clock(at) }));
}
/// One request of `kind` ('streams' | 'search') or of `family` 'likes' counted, or an error saying why not.
function spend(kind, family, write = false) {
    checkPause(family, write);
    const u = readUsage();
    if (kind && u[kind] >= SOUNDCLOUD_BUDGET[kind]) throw quotaError(t('soundcloud.quota.device', { n: SOUNDCLOUD_BUDGET[kind], streams: kind === 'streams' }));
    if (family === 'likes' && !write && (u.likes || 0) >= SOUNDCLOUD_BUDGET.likes) throw quotaError(t('soundcloud.quota.blocked', { time: clock(Date.parse(today() + 'T00:00:00Z') + 24 * 3600 * 1000) }));
    const what = family === 'likes' ? 'likes' : kind;
    if (what) { u[what] = (u[what] || 0) + 1; writeUsage(u); }
}
function pauseAfter429(family, given) {
    const u = readUsage();
    const now = Date.now();
    const told = given > now && given < now + LONGEST_MS ? given : 0;
    const times = (u.refused && u.refused[family]) || 0;
    const at = told || now + Math.min(PAUSE_MS * 2 ** times, PAUSE_MAX_MS);
    u.refused = { ...u.refused, [family]: times + 1 };
    u[PAUSED[family]] = Math.max(until(u, PAUSED[family]), at);
    // Which limit was reached is not said: everything waits a moment too.
    u.blockedUntil = Math.max(until(u, 'blockedUntil'), Math.min(at, now + PAUSE_MS));
    writeUsage(u);
}
function answered(family) {
    const u = readUsage();
    if (u.refused && u.refused[family]) { u.refused = { ...u.refused, [family]: 0 }; writeUsage(u); }
}
const headerOf = (res, name) => { try { return (res.headers && typeof res.headers.get === 'function' && res.headers.get(name)) || ''; } catch { return ''; } };
/// When SoundCloud takes requests again, by its answer's headers (Retry-After, X-Ratelimit-Reset in Unix seconds), in ms, or 0.
export function resetOfHeaders(res, now = Date.now()) {
    const after = headerOf(res, 'Retry-After');
    if (after) {
        const at = /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
        if (at > now) return at;
    }
    const at = Number(headerOf(res, 'X-Ratelimit-Reset')) * 1000;
    return at > now ? at : 0;
}
/// Few requests left, by an answer's headers: the lists wait for the minute's end, the likes for theirs.
function heedRemaining(res, family) {
    const left = headerOf(res, 'X-Ratelimit-Remaining');
    if (family === 'streams' || left === '' || !(Number(left) <= FEW_LEFT)) return;
    const now = Date.now();
    const at = resetOfHeaders(res, now);
    if (!at) return;
    if (at <= now + PAUSE_MS) { pace.hold(at); return; }
    if (family !== 'likes' || at > now + LONGEST_MS) return;
    const u = readUsage();
    u.likesUntil = Math.max(until(u, 'likesUntil'), at);
    writeUsage(u);
}
const journal = (msg) => { try { if (typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log(msg); } catch { /* no journal */ } };
/// The reset time in a 429's body (« "reset_time": "2026/11/18 14:18:00 +0000" »), in ms, or 0.
export function resetTimeOf(body) {
    const m = /"reset_time"\s*:\s*"(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*(?:([+-])(\d{2}):?(\d{2})|Z)?"/.exec(String(body || ''));
    if (!m) return 0;
    const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    const off = m[7] ? (m[7] === '-' ? -1 : 1) * ((+m[8]) * 60 + (+m[9])) * 60000 : 0;
    return utc - off;
}
/// Lucas, 18 Nov. (the quota reached, and nothing said what spent it): this device's use, in the journal.
export function logSoundcloudUsage(why = 'démarrage') {
    const u = readUsage();
    journal(`soundcloud (${why}) : ${u.streams} lecture(s) et ${u.search} recherche(s) aujourd'hui sur cet appareil, ${u.likes || 0} page(s) de likes, ${pace.lastMinute()} requête(s) dans la dernière minute${['blockedUntil', 'streamsUntil', 'likesUntil'].filter((k) => until(u, k) > Date.now()).map((k) => `, ${{ blockedUntil: 'tout', streamsUntil: 'lectures', likesUntil: 'likes' }[k]} en pause jusqu'à ${new Date(u[k]).toISOString()}`).join('')}`);
}
/// For the tests: a fresh day.
export function resetSoundcloudUsage() { memUsage = null; pace.reset(); try { if (typeof localStorage !== 'undefined') localStorage.removeItem(USAGE_KEY); } catch { /* private mode */ } }
const MAX_ITEMS = 5000;

/// SoundCloud artwork in its large size: "-large.jpg" (100 px) → "-t500x500.jpg".
export function largeArtwork(url) {
    if (!url) return '';
    return String(url).replace(/-(large|t\d+x\d+|crop|small|tiny|mini|badge|original)(\.\w+)(\?.*)?$/i, '-t500x500$2$3');
}

const yearOf = (t) => Number(t.release_year) || (Number(String(t.created_at || '').slice(0, 4)) || null);
const urnOf = (kind, x) => (x && x.urn) || (x && x.id != null ? `soundcloud:${kind}:${x.id}` : '');

/// The stream to play among what /tracks/{urn}/streams offers: HLS MP3 first,
/// then HLS AAC, then progressive MP3, the preview last. `progressive`: the
/// MP3 file first when there is one (the iPhone's effects want a file, not
/// HLS: native-fx.js).
export function pickStream(streams, { progressive = false } = {}) {
    const s = streams || {};
    if (progressive && s.http_mp3_128_url) return { url: s.http_mp3_128_url, hls: false, preview: false, format: 'http_mp3_128', codec: 'MP3', bitRate: 128 };
    if (s.hls_mp3_128_url) return { url: s.hls_mp3_128_url, hls: true, preview: false, format: 'hls_mp3_128', codec: 'MP3', bitRate: 128 };
    if (s.hls_aac_160_url) return { url: s.hls_aac_160_url, hls: true, preview: false, format: 'hls_aac_160', codec: 'AAC', bitRate: 160 };
    if (s.http_mp3_128_url) return { url: s.http_mp3_128_url, hls: false, preview: false, format: 'http_mp3_128', codec: 'MP3', bitRate: 128 };
    if (s.preview_mp3_128_url) return { url: s.preview_mp3_128_url, hls: false, preview: true, format: 'preview_mp3_128', codec: 'MP3', bitRate: 128 };
    return null;
}

// A request SoundCloud leaves without an answer is given up after this long: it would keep its place in the pace, and
// the searches after it would wait for nothing.
export const SILENT_MS = 15000;
async function within(ms, ask) {
    const stop = typeof AbortController === 'function' ? new AbortController() : null;
    let timer = null;
    const late = new Promise((_, no) => { timer = setTimeout(() => { no(new Error(t('library.serverSilent'))); if (stop) stop.abort(); }, ms); });
    try {
        const asked = Promise.resolve(ask(stop ? stop.signal : undefined));
        asked.catch(() => {}); // given up: its failure is nobody's any more
        return await Promise.race([asked, late]);
    } finally { clearTimeout(timer); }
}

export function createSoundCloud({ getToken, apiBase = '', fetchImpl, pageSize = PAGE, progressive = () => false, silentMs = SILENT_MS } = {}) {
    if (typeof getToken !== 'function') throw new Error('SoundCloud : getToken manque');
    const fetchNow = fetchImpl || ((...a) => fetch(...a));
    const doFetch = (url, init) => within(silentMs, (signal) => fetchNow(url, signal ? { ...init, signal } : init));
    let base = String(apiBase || '').replace(/\/+$/, '');

    let me = null;
    const playlists = new Map();   // urn -> playlist json (liked or own)
    let playlistsLoading = null;
    let listedAt = 0;              // when the check of the account (allAlbums) read the playlists, not given yet
    let likedMissing = false;      // the playlists he likes could not be read the last time
    let likes = null;              // [song], newest first
    let likesWholeAt = 0;          // when they were all read
    let likesLoading = null;
    const tracks = new Map();      // urn -> song

    async function authHeader(force = false) {
        const tok = await within(silentMs, () => getToken({ force }));
        if (!tok || !tok.accessToken) throw new Error(t('soundcloud.noToken'));
        if (tok.apiBase) base = String(tok.apiBase).replace(/\/+$/, '');
        if (!base) base = SOUNDCLOUD_API_URL;
        return `OAuth ${tok.accessToken}`;
    }

    async function call(pathOrUrl, { query, method = 'GET', kind = null, body = null } = {}) {
        const build = () => {
            const u = new URL(/^https?:/i.test(pathOrUrl) ? pathOrUrl : base + pathOrUrl);
            for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
            return u.href;
        };
        const send = () => doFetch(build(), { method, headers: { Accept: 'application/json; charset=utf-8', Authorization: auth, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        const family = familyOf(/^https?:/i.test(pathOrUrl) ? new URL(pathOrUrl).pathname : pathOrUrl, kind);
        const write = method !== 'GET';
        spend(kind, family, write);
        const over = await pace.take(kind === 'streams' ? 'stream' : kind || write ? 'ask' : 'list');
        let res;
        let auth = '';
        try {
            checkPause(family, write); // paused while it waited its turn
            auth = await authHeader();
            try { res = await send(); } catch (e) { throw new Error(t('soundcloud.unreachable', { msg: e.message || e })); }
            if (res.status === 401) {
                // The token died early (revoked, clock): one fresh one, one retry.
                auth = await authHeader(true);
                pace.note();
                res = await send();
            }
        } finally { over(); }
        if (res.status === 401) throw new Error(t('soundcloud.tokenRefused'));
        if (res.status === 429) {
            let body = '';
            try { body = await res.text(); } catch { /* no body */ }
            pauseAfter429(family, resetOfHeaders(res) || resetTimeOf(body));
            const said = ['X-Ratelimit-Limit', 'X-Ratelimit-Remaining', 'X-Ratelimit-Reset', 'Retry-After'].map((n) => [n, headerOf(res, n)]).filter(([, v]) => v).map(([n, v]) => `${n} ${v}`).join(', ');
            journal(`soundcloud : 429 sur ${new URL(build()).pathname} (${kind || family}) : ${body.replace(/\s+/g, ' ').slice(0, 300)}${said ? ` [${said}]` : ''}`);
            logSoundcloudUsage('quota');
            throw quotaError(t('soundcloud.quota.app'));
        }
        heedRemaining(res, family);
        if (res.ok) answered(family);
        if (res.status === 404) throw Object.assign(new Error(t('soundcloud.notFound')), { status: 404 });
        if (!res.ok) throw new Error(t('soundcloud.http', { path: new URL(build()).pathname, status: res.status }));
        if (res.status === 204) return null;
        const text = await res.text();
        return text ? JSON.parse(text) : null;
    }

    // Every page of a list, through linked_partitioning and next_href; `enough(items)` stops before the end.
    async function all(path, query = {}, enough = null) {
        const out = [];
        let next = null;
        let page = await call(path, { query: { linked_partitioning: 'true', limit: pageSize, ...query } });
        for (;;) {
            if (Array.isArray(page)) { out.push(...page); break; }
            out.push(...((page && page.collection) || []));
            next = page && page.next_href;
            if (!next || out.length >= MAX_ITEMS || (enough && enough(out))) break;
            page = await call(next);
        }
        return out;
    }

    const userName = (u) => (u && (u.username || u.permalink)) || 'SoundCloud';

    function remember(t, albumId, albumName, index) {
        const song = songJson(t, albumId, albumName, index);
        tracks.set(song.id, song);
        return song;
    }

    const songJson = (t, albumId, albumName, index) => ({
        id: urnOf('tracks', t),
        title: t.title || 'Sans titre',
        artist: (t.publisher_metadata && t.publisher_metadata.artist) || userName(t.user),
        // Its album only when the track says one: a playlist is not an album.
        album: (t.publisher_metadata && t.publisher_metadata.album_title) || null,
        albumId: null, // a playlist, not an album: no album page to go to
        track: index != null ? index + 1 : null,
        year: yearOf(t),
        genre: t.genre || null,
        // The real length, even for a 30 s preview (full_duration when the API gives it).
        duration: Math.round((Number(t.full_duration) || Number(t.duration) || 0) / 1000),
        coverArt: t.artwork_url || (t.user && t.user.avatar_url) || undefined,
        suffix: 'hls',
        // What SoundCloud streams: MP3 128 (HLS) in most cases, AAC 160 for some;
        // the stream chosen when the track starts says for sure (resolveStream).
        codec: 'MP3', bitRate: 128, lossless: false,
        // SoundCloud's own fields, for the attribution and the badges.
        service: 'soundcloud',
        access: t.access || (t.streamable === false ? 'blocked' : 'playable'),
        permalinkUrl: t.permalink_url || '',
        createdAt: t.created_at ? Date.parse(String(t.created_at).replace(/\//g, '-').replace(' +0000', 'Z').replace(' ', 'T')) || null : null,
        uploader: userName(t.user),
        uploaderUrl: (t.user && t.user.permalink_url) || '',
    });

    const likesAlbum = () => ({
        id: LIKES_ALBUM_ID,
        name: LIKES_ALBUM_TITLE,
        artist: me ? userName(me) : 'SoundCloud',
        coverArt: (likes && likes.find((x) => x.coverArt) || {}).coverArt || (me && me.avatar_url) || undefined,
        songCount: likes ? likes.length : Number(me && (me.likes_count ?? me.public_favorites_count)) || 0,
        duration: likes ? likes.reduce((s, x) => s + (Number(x.duration) || 0), 0) : 0,
        service: 'soundcloud',
        permalinkUrl: me && me.permalink_url ? me.permalink_url + '/likes' : '',
    });
    const playlistJson = (p) => ({
        id: urnOf('playlists', p),
        name: p.title || 'Playlist',
        artist: userName(p.user),
        year: yearOf(p),
        coverArt: p.artwork_url || (Array.isArray(p.tracks) && (p.tracks.find((t) => t && t.artwork_url) || {}).artwork_url) || (p.user && p.user.avatar_url) || undefined,
        songCount: Number(p.track_count) || (Array.isArray(p.tracks) ? p.tracks.length : 0),
        duration: Math.round((Number(p.duration) || 0) / 1000),
        service: 'soundcloud',
        permalinkUrl: p.permalink_url || '',
        liked: !!p.liked,
    });

    async function loadMe() { me = await call('/me'); return me; }

    function loadPlaylists() {
        if (!playlistsLoading) playlistsLoading = readPlaylists().finally(() => { playlistsLoading = null; });
        return playlistsLoading;
    }
    async function readPlaylists() {
        likedMissing = false;
        const [, own, liked] = await Promise.all([
            loadMe(),
            all('/me/playlists', { show_tracks: 'false' }),
            all('/me/likes/playlists').catch((e) => {
                likedMissing = true;
                journal(`soundcloud : playlists aimées pas lues : ${(e && e.message) || e}`);
                return [];
            }),
        ]);
        if (!likedMissing) journal(`soundcloud : ${own.length} playlist(s) du compte, ${liked.length} aimée(s)`);
        playlists.clear();
        for (const p of own) playlists.set(urnOf('playlists', p), p);
        for (const p of liked) { const urn = urnOf('playlists', p); if (!playlists.has(urn)) playlists.set(urn, { ...p, liked: true }); }
    }

    // The likes, one read at a time. Known already (read before, or kept on the device: adoptLikes), only the
    // pages up to the first ones known are asked: a liked song comes first, and thousands of likes make some
    // twenty pages. What was unliked elsewhere further down goes with the next whole read.
    function loadLikes() {
        if (!likesLoading) likesLoading = readLikes().finally(() => { likesLoading = null; });
        return likesLoading;
    }
    async function readLikes() {
        const before = likes;
        const whole = !before || !before.length || !(Date.now() - likesWholeAt < LIKES_WHOLE_MS);
        const at = new Map(whole ? [] : before.map((x, i) => [x.id, i]));
        let from = -1; // the place, among the ones known, of the last song read
        const read = (await all('/me/likes/tracks', { access: 'playable,preview,blocked' }, whole ? null : (list) => {
            const last = list[list.length - 1];
            from = last && at.has(urnOf('tracks', last)) ? at.get(urnOf('tracks', last)) : -1;
            return from >= 0;
        })).filter(Boolean).map((x) => remember(x, LIKES_ALBUM_ID, LIKES_ALBUM_TITLE, null));
        if (from < 0) { likes = read; likesWholeAt = Date.now(); return likes; } // read to the end
        const had = new Set(read.map((x) => x.id));
        likes = [...read, ...before.slice(from + 1).filter((x) => !had.has(x.id))];
        return likes;
    }
    const likedSongs = () => likes.map((x, i) => ({ ...x, track: i + 1 }));

    return {
        kind: 'soundcloud',
        get base() { return base || SOUNDCLOUD_API_URL; },
        get me() { return me; },

        async ping() { await loadMe(); return { status: 'ok' }; },

        // No albums on SoundCloud; listing them still checks the account.
        async allAlbums() { await loadPlaylists(); listedAt = Date.now(); return []; },
        async albums() { return []; },

        // The likes first, then the account's playlists and the ones it liked.
        async playlists() {
            // Read a moment ago by the check of the account: not asked twice at each start,
            // but for the ones he likes when they could not be (a second try).
            const justRead = !likedMissing && Date.now() - listedAt < 60000;
            listedAt = 0;
            if (!justRead) await loadPlaylists();
            return [{ ...likesAlbum(), pinned: true }, ...[...playlists.values()].map(playlistJson)];
        },
        /// The playlists he likes could not be read (refused, the network): missing from playlists(), the caller has the last ones.
        get likedMissing() { return likedMissing; },
        // A playlist with its songs, in order (`entry`, as Subsonic and Jellyfin give it).
        async playlist(id) {
            const full = await this.album(id);
            return { ...full, entry: full.song };
        },

        /// A playlist (or an album) by its SoundCloud page, a pasted link: its
        /// songs in order, as playlist(id) gives them. Not added to the
        /// account's playlists. Two requests, counted as searches.
        async playlistByUrl(url) {
            const p = await call('/resolve', { kind: 'search', query: { url: String(url || '').replace(/\/\/m\.soundcloud\.com/i, '//soundcloud.com') } });
            if (!p || p.kind !== 'playlist') throw Object.assign(new Error(t('soundcloud.notFound')), { status: 404 });
            const list = await all(`/playlists/${encodeURIComponent(urnOf('playlists', p))}/tracks`, { access: 'playable,preview,blocked' });
            return { title: p.title || '', entry: list.filter(Boolean).map((x) => remember(x, null, null, null)) };
        },

        async album(id) {
            if (id === LIKES_ALBUM_ID) {
                if (!me) await loadMe();
                await loadLikes();
                return { ...likesAlbum(), song: likedSongs(), wholeAt: likesWholeAt };
            }
            let p = playlists.get(id);
            if (!p) { p = await call(`/playlists/${encodeURIComponent(id)}`, { query: { show_tracks: 'false' } }); playlists.set(id, p); }
            const list = await all(`/playlists/${encodeURIComponent(id)}/tracks`, { access: 'playable,preview,blocked' });
            return { ...playlistJson(p), song: list.filter(Boolean).map((t, i) => remember(t, id, p.title, i)) };
        },

        async song(id) {
            const known = tracks.get(id);
            if (known) return known;
            const t = await call(`/tracks/${encodeURIComponent(id)}`);
            return remember(t, null, null, null);
        },

        /// The likes kept on the device (their songs as album() gave them, and when they were all read): known
        /// here without a request.
        adoptLikes(songs, wholeAt = 0) {
            if (likes || !Array.isArray(songs) || !songs.length) return;
            likes = songs.filter((x) => x && x.id);
            likesWholeAt = Number(wholeAt) || 0;
            for (const x of likes) if (!tracks.has(x.id)) tracks.set(x.id, x);
        },
        get likesKnown() { return !!likes; },

        // Within what this device holds: the likes and the playlists already read, never a request (a song looked
        // for in every source comes by, several at once).
        async search(queryText, { albumCount = 20, songCount = 50 } = {}) {
            // Without accents nor punctuation either: « Takin' » and « Takin » are one word (match.js).
            const needle = fold(queryText);
            const raw = String(queryText || '').trim().toLowerCase();
            if (!raw) return { artists: [], albums: [], songs: [] };
            const hit = (s) => String(s || '').toLowerCase().includes(raw) || (!!needle && fold(s).includes(needle));
            const songs = [];
            for (const s of tracks.values()) {
                if (hit(s.title) || hit(s.artist) || hit(s.uploader)) songs.push(s);
                if (songs.length >= songCount) break;
            }
            const albums = [...playlists.values()].map(playlistJson).filter((a) => hit(a.name) || hit(a.artist)).slice(0, albumCount);
            return { artists: [], albums, songs };
        },

        /// The whole SoundCloud catalogue (GET /tracks?q=), not only the likes.
        /// The songs SoundCloud relates to a song (/tracks/{urn}/related): the
        /// underground neighbours Last.fm does not know. Full songs only.
        async related(id, { limit = 30 } = {}) {
            const r = await call(`/tracks/${encodeURIComponent(id)}/related`, { kind: 'search', query: { limit, access: 'playable', linked_partitioning: 'true' } });
            const list = Array.isArray(r) ? r : ((r && r.collection) || []);
            return list.filter(Boolean).map((t) => remember(t, null, null, null));
        },
        /// The songs of the accounts he follows and what they repost, latest
        /// first (/me/feed/tracks): one request, counted as a search.
        async feedTracks({ limit = 100 } = {}) {
            const r = await call('/me/feed/tracks', { kind: 'search', query: { access: 'playable', limit, linked_partitioning: 'true' } });
            const list = Array.isArray(r) ? r : ((r && r.collection) || []);
            return list.map((x) => (x && x.origin ? x.origin : x)).filter((x) => x && x.kind !== 'playlist' && x.title).map((x) => remember(x, null, null, null));
        },
        /// A SoundCloud account as an artist's page (#/sc-artist): who it is,
        /// its most played uploads and its latest. Two requests (/resolve of
        /// its page, then its uploads), counted as searches.
        async artistPage(profileUrl) {
            const u = await call('/resolve', { kind: 'search', query: { url: profileUrl } });
            if (!u || u.kind !== 'user') throw Object.assign(new Error(t('soundcloud.notFound')), { status: 404 });
            const urn = u.urn || `soundcloud:users:${u.id}`;
            const r = await call(`/users/${encodeURIComponent(urn)}/tracks`, { kind: 'search', query: { limit: 50, access: 'playable,preview', linked_partitioning: 'true' } });
            const list = (Array.isArray(r) ? r : ((r && r.collection) || [])).filter((x) => x && x.title);
            const songs = list.map((x) => ({ song: remember(x, null, null, null), plays: Number(x.playback_count) || 0 }));
            return {
                name: userName(u),
                avatar: largeArtwork(u.avatar_url),
                followers: Number(u.followers_count) || 0,
                trackCount: Number(u.track_count) || list.length,
                city: u.city || '',
                description: u.description || '',
                permalinkUrl: u.permalink_url || profileUrl,
                top: [...songs].sort((a, b) => b.plays - a.plays).slice(0, 10).map((x) => x.song),
                recent: [...songs].sort((a, b) => (b.song.createdAt || 0) - (a.song.createdAt || 0)).slice(0, 20).map((x) => x.song),
            };
        },
        /// SoundCloud's own answers received elsewhere (the mixes kaona-api made
        /// at night, as him): known to this client, as the player's songs. No request.
        songsFrom(list) {
            return (Array.isArray(list) ? list : []).filter((t) => t && (t.urn || t.id != null) && t.title).map((t) => remember(t, null, null, null));
        },
        /// The accounts the user follows, artists only (they have songs):
        /// « Prochainement » looks for their announced releases on MusicBrainz
        /// (upcoming.js). One request, counted as a search, once a day.
        async followings({ limit = 200 } = {}) {
            const r = await call('/me/followings', { kind: 'search', query: { limit, linked_partitioning: 'true' } });
            const list = Array.isArray(r) ? r : ((r && r.collection) || []);
            return list
                .filter((u) => u && (u.track_count == null || u.track_count > 0))
                .map((u) => ({ name: userName(u), url: u.permalink_url || '', followers: u.followers_count || 0 }))
                .filter((u) => u.name && u.name !== 'SoundCloud');
        },

        async catalogSearch(queryText, { limit = 20 } = {}) {
            const q = String(queryText || '').trim();
            if (!q) return [];
            const r = await call('/tracks', { kind: 'search', query: { q, limit, linked_partitioning: 'true', access: 'playable,preview,blocked' } });
            const list = Array.isArray(r) ? r : ((r && r.collection) || []);
            return list.filter(Boolean).map((t) => remember(t, null, null, null));
        },

        async starred() {
            if (!likes) await loadLikes();
            return { song: likedSongs(), album: [], artist: [] };
        },
        /// A new playlist of his on SoundCloud (Lucas, 22 Nov.: « créer des playlists Soundcloud […] directement
        /// depuis Kaolu Player »), private, empty. -> its urn.
        async createPlaylist(name) {
            const p = await call('/playlists', { method: 'POST', body: { playlist: { title: String(name), sharing: 'private' } } });
            if (!p) throw new Error(t('soundcloud.notFound'));
            const urn = urnOf('playlists', p);
            playlists.set(urn, p);
            return urn;
        },
        // A heart in Kaona is a like on SoundCloud.
        async star(id) {
            await call(`/likes/tracks/${encodeURIComponent(id)}`, { method: 'POST' });
            const song = tracks.get(id);
            if (likes && song) likes = [song, ...likes.filter((x) => x.id !== id)];
            return { status: 'ok' };
        },
        async unstar(id) {
            await call(`/likes/tracks/${encodeURIComponent(id)}`, { method: 'DELETE' });
            if (likes) likes = likes.filter((x) => x.id !== id);
            return { status: 'ok' };
        },
        // SoundCloud counts plays itself, from the stream requests.
        async scrobble() { return { status: 'ok' }; },

        /// The ids of the liked tracks, once loaded (the library shows them as hearts).
        likedIds() { return likes ? likes.map((x) => x.id) : []; },

        // The player gets a placeholder (see library.streamFor); the real,
        // short-lived URL is asked for when the track starts.
        streamUrl() { return ''; },
        async resolveStream(id) {
            let streams;
            try {
                streams = await call(`/tracks/${encodeURIComponent(id)}/streams`, { kind: 'streams' });
            } catch (e) {
                if (e.status === 404) throw new Error(t('soundcloud.blocked'));
                throw e;
            }
            const picked = pickStream(streams, { progressive: !!progressive() });
            if (!picked) throw new Error(t('soundcloud.noStream'));
            // A stream served by the API itself wants the token; the CDN's are signed.
            let headers = null;
            try { if (new URL(picked.url).origin === new URL(this.base).origin) headers = { Authorization: await authHeader() }; } catch { /* relative or odd URL */ }
            return { ...picked, headers };
        },
        coverUrl(v) { return /^https?:/i.test(String(v || '')) ? largeArtwork(v) : ''; },
    };
}
