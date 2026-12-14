// SoundCloud as a source: the liked tracks and the playlists of the account
// linked to the Kaona ID. kaona-api holds the OAuth link (client secret and
// refresh token never reach a device) and hands out a fresh access token;
// this client calls api.soundcloud.com with it, `Authorization: OAuth <token>`.
//
// It speaks the interface of the other sources (ping, allAlbums, album, song,
// search, starred, star, unstar, scrobble, streamUrl, coverUrl) and, like a
// Jellyfin or Subsonic server, playlists() and playlist(id): SoundCloud has no
// albums, so its likes ("Likes SoundCloud", first) and its playlists are the
// source's playlists, listed in the sidebar, not among the albums. Streams are
// never listed ahead: SoundCloud counts every request to /streams (15 000 a
// day per app) and its URLs expire, so `resolveStream` asks for one when a
// track starts. A track's `access` says whether it plays in full (playable),
// as a 30 s preview (preview) or not at all (blocked).
//
// Terms of use: a player of our own must credit the uploader, show the
// SoundCloud logo and link to the track's page; the app does it with
// `permalinkUrl`, `uploader` and `uploaderUrl` (src/app/attribution.js).

import { t, dateLocale } from '../app/i18n.js';

export const SOUNDCLOUD_API_URL = 'https://api.soundcloud.com';
export const LIKES_ALBUM_ID = 'likes';
export const LIKES_ALBUM_TITLE = 'Likes SoundCloud';

const PAGE = 200;     // the API's maximum

// The app's SoundCloud quota (15 000 stream requests a day, for every device
// of every user together) is looked after on each device: a budget of its
// own, well under it, and, once SoundCloud says the quota is reached (429),
// no request at all for some hours, rather than asking again and again.
const USAGE_KEY = 'kaona:soundcloud-usage';
export const SOUNDCLOUD_BUDGET = { streams: 1500, search: 600 };
const RATE_BLOCK_MS = 30 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);
let memUsage = null; // where localStorage is missing (tests)
function readUsage() {
    let u = memUsage;
    try { if (typeof localStorage !== 'undefined') u = JSON.parse(localStorage.getItem(USAGE_KEY) || 'null'); } catch { /* private mode */ }
    if (!u || u.day !== today()) u = { day: today(), streams: 0, search: 0, blockedUntil: (u && u.blockedUntil) || 0 };
    return u;
}
function writeUsage(u) {
    memUsage = u;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(USAGE_KEY, JSON.stringify(u)); } catch { /* private mode */ }
}
const quotaError = (msg) => Object.assign(new Error(msg), { quota: true });
/// This device's SoundCloud use today, and whether it holds back.
export function soundcloudUsage() {
    const u = readUsage();
    return { ...u, budget: SOUNDCLOUD_BUDGET, blocked: u.blockedUntil > Date.now() };
}
export const soundcloudBlocked = () => readUsage().blockedUntil > Date.now();
/// One request of `kind` ('streams' | 'search'), or an error saying why not.
function spend(kind) {
    const u = readUsage();
    if (u.blockedUntil > Date.now()) throw quotaError(t('soundcloud.quota.blocked', { time: new Date(u.blockedUntil).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) }));
    if (kind && u[kind] >= SOUNDCLOUD_BUDGET[kind]) throw quotaError(t('soundcloud.quota.device', { n: SOUNDCLOUD_BUDGET[kind], streams: kind === 'streams' }));
    if (kind) { u[kind] += 1; writeUsage(u); }
}
function blockNow(until = 0) {
    const u = readUsage();
    // SoundCloud's own reset time when it gave one (within a day: the daily quota), else a short pause: a 429
    // without it is « Rate Limit Exceeded », too many requests in a short while (Lucas, 24 Nov.: six hours
    // without SoundCloud for a burst of reads of his likes).
    u.blockedUntil = until > Date.now() && until < Date.now() + 25 * 3600 * 1000 ? until : Date.now() + RATE_BLOCK_MS;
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
    journal(`soundcloud (${why}) : ${u.streams} lecture(s) et ${u.search} recherche(s) aujourd'hui sur cet appareil${u.blockedUntil > Date.now() ? `, en pause jusqu'à ${new Date(u.blockedUntil).toISOString()}` : ''}`);
}
/// For the tests: a fresh day.
export function resetSoundcloudUsage() { memUsage = null; try { if (typeof localStorage !== 'undefined') localStorage.removeItem(USAGE_KEY); } catch { /* private mode */ } }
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

export function createSoundCloud({ getToken, apiBase = '', fetchImpl, pageSize = PAGE, progressive = () => false } = {}) {
    if (typeof getToken !== 'function') throw new Error('SoundCloud : getToken manque');
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let base = String(apiBase || '').replace(/\/+$/, '');

    let me = null;
    const playlists = new Map();   // urn -> playlist json (liked or own)
    let likes = null;              // [track json], newest first
    let likesLoading = null;
    const tracks = new Map();      // urn -> { t, albumId, albumName, index }

    async function authHeader(force = false) {
        const tok = await getToken({ force });
        if (!tok || !tok.accessToken) throw new Error(t('soundcloud.noToken'));
        if (tok.apiBase) base = String(tok.apiBase).replace(/\/+$/, '');
        if (!base) base = SOUNDCLOUD_API_URL;
        return `OAuth ${tok.accessToken}`;
    }

    async function call(pathOrUrl, { query, method = 'GET', kind = null, body = null } = {}) {
        spend(kind);
        let auth = await authHeader();
        const build = () => {
            const u = new URL(/^https?:/i.test(pathOrUrl) ? pathOrUrl : base + pathOrUrl);
            for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
            return u.href;
        };
        const send = () => doFetch(build(), { method, headers: { Accept: 'application/json; charset=utf-8', Authorization: auth, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        let res;
        try { res = await send(); } catch (e) { throw new Error(t('soundcloud.unreachable', { msg: e.message || e })); }
        if (res.status === 401) {
            // The token died early (revoked, clock): one fresh one, one retry.
            auth = await authHeader(true);
            res = await send();
        }
        if (res.status === 401) throw new Error(t('soundcloud.tokenRefused'));
        if (res.status === 429) {
            let body = '';
            try { body = await res.text(); } catch { /* no body */ }
            blockNow(resetTimeOf(body));
            journal(`soundcloud : 429 sur ${new URL(build()).pathname} (${kind || 'autre'}) : ${body.replace(/\s+/g, ' ').slice(0, 300)}`);
            logSoundcloudUsage('quota');
            throw quotaError(t('soundcloud.quota.app'));
        }
        if (res.status === 404) throw Object.assign(new Error(t('soundcloud.notFound')), { status: 404 });
        if (!res.ok) throw new Error(t('soundcloud.http', { path: new URL(build()).pathname, status: res.status }));
        if (res.status === 204) return null;
        const text = await res.text();
        return text ? JSON.parse(text) : null;
    }

    // Every page of a list, through linked_partitioning and next_href.
    async function all(path, query = {}) {
        const out = [];
        let next = null;
        let page = await call(path, { query: { linked_partitioning: 'true', limit: pageSize, ...query } });
        for (;;) {
            if (Array.isArray(page)) { out.push(...page); break; }
            out.push(...((page && page.collection) || []));
            next = page && page.next_href;
            if (!next || out.length >= MAX_ITEMS) break;
            page = await call(next);
        }
        return out;
    }

    const userName = (u) => (u && (u.username || u.permalink)) || 'SoundCloud';

    function remember(t, albumId, albumName, index) {
        const urn = urnOf('tracks', t);
        tracks.set(urn, { t, albumId, albumName, index });
        return songJson(t, albumId, albumName, index);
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
        coverArt: (likes && likes.find((t) => t.artwork_url) || {}).artwork_url || (me && me.avatar_url) || undefined,
        songCount: likes ? likes.length : Number(me && (me.likes_count ?? me.public_favorites_count)) || 0,
        duration: likes ? Math.round(likes.reduce((s, t) => s + (Number(t.duration) || 0), 0) / 1000) : 0,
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

    async function loadPlaylists() {
        const [, own, liked] = await Promise.all([
            loadMe(),
            all('/me/playlists', { show_tracks: 'false' }),
            all('/me/likes/playlists').catch(() => []),
        ]);
        playlists.clear();
        for (const p of own) playlists.set(urnOf('playlists', p), p);
        for (const p of liked) { const urn = urnOf('playlists', p); if (!playlists.has(urn)) playlists.set(urn, { ...p, liked: true }); }
    }

    function loadLikes(force = false) {
        if (likes && !force) return Promise.resolve(likes);
        if (!likesLoading) {
            likesLoading = all('/me/likes/tracks', { access: 'playable,preview,blocked' })
                .then((list) => { likes = list.filter(Boolean); return likes; })
                .finally(() => { likesLoading = null; });
        }
        return likesLoading;
    }

    return {
        kind: 'soundcloud',
        get base() { return base || SOUNDCLOUD_API_URL; },
        get me() { return me; },

        async ping() { await loadMe(); return { status: 'ok' }; },

        // No albums on SoundCloud; listing them still checks the account.
        async allAlbums() { await loadPlaylists(); return []; },
        async albums() { return []; },

        // The likes first, then the account's playlists and the ones it liked.
        async playlists() {
            await loadPlaylists();
            return [{ ...likesAlbum(), pinned: true }, ...[...playlists.values()].map(playlistJson)];
        },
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
                const list = await loadLikes(true);
                return { ...likesAlbum(), song: list.map((t, i) => remember(t, LIKES_ALBUM_ID, LIKES_ALBUM_TITLE, i)) };
            }
            let p = playlists.get(id);
            if (!p) { p = await call(`/playlists/${encodeURIComponent(id)}`, { query: { show_tracks: 'false' } }); playlists.set(id, p); }
            const list = await all(`/playlists/${encodeURIComponent(id)}/tracks`, { access: 'playable,preview,blocked' });
            return { ...playlistJson(p), song: list.filter(Boolean).map((t, i) => remember(t, id, p.title, i)) };
        },

        async song(id) {
            const known = tracks.get(id);
            if (known) return songJson(known.t, known.albumId, known.albumName, known.index);
            const t = await call(`/tracks/${encodeURIComponent(id)}`);
            return remember(t, null, null, null);
        },

        // Within what the account holds: its likes and the playlists already opened.
        async search(queryText, { albumCount = 20, songCount = 50 } = {}) {
            const needle = String(queryText || '').trim().toLowerCase();
            if (!needle) return { artists: [], albums: [], songs: [] };
            await loadLikes().catch(() => []);
            for (const [i, t] of (likes || []).entries()) if (!tracks.has(urnOf('tracks', t))) remember(t, LIKES_ALBUM_ID, LIKES_ALBUM_TITLE, i);
            const hit = (s) => String(s || '').toLowerCase().includes(needle);
            const songs = [];
            for (const { t, albumId, albumName, index } of tracks.values()) {
                const s = songJson(t, albumId, albumName, index);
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
            const list = await loadLikes();
            return { song: list.map((t, i) => remember(t, LIKES_ALBUM_ID, LIKES_ALBUM_TITLE, i)), album: [], artist: [] };
        },
        /// A new playlist of his on SoundCloud (Lucas, 22 Nov.: « créer des playlists Soundcloud […] directement
        /// depuis Kaona Player »), private, empty. -> its urn.
        async createPlaylist(name) {
            const p = await call('/playlists', { method: 'POST', body: { playlist: { title: String(name), sharing: 'private' } } });
            if (!p) throw new Error(t('soundcloud.notFound'));
            const urn = urnOf('playlists', p);
            playlists.set(urn, p);
            return urn;
        },
        // A heart in Kaona is a like on SoundCloud.
        async star(id) { await call(`/likes/tracks/${encodeURIComponent(id)}`, { method: 'POST' }); likes = null; return { status: 'ok' }; },
        async unstar(id) { await call(`/likes/tracks/${encodeURIComponent(id)}`, { method: 'DELETE' }); likes = null; return { status: 'ok' }; },
        // SoundCloud counts plays itself, from the stream requests.
        async scrobble() { return { status: 'ok' }; },

        /// The ids of the liked tracks, once loaded (the library shows them as hearts).
        likedIds() { return likes ? likes.map((t) => urnOf('tracks', t)) : []; },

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
