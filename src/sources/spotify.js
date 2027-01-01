// Spotify as a source of playlists, not of sound: the liked songs and the
// playlists of the account linked to the Kaolu Account. kaona-api holds the OAuth
// link (client secret and refresh token never reach a device) and hands out a
// fresh access token; this client calls api.spotify.com with it, read only.
//
// Spotify's audio does not play in Kaona (its SDK needs DRM a Tauri webview
// does not have, and Premium), so every song comes with access 'elsewhere':
// the library's fallback finds the same song in the user's other sources
// (local files, Jellyfin, Subsonic, SoundCloud) and then YouTube, the way it
// replaces a blocked SoundCloud track.
//
// It speaks the interface of the other sources (ping, allAlbums, album, song,
// search, starred, star, unstar, scrobble, streamUrl, coverUrl) and, like
// SoundCloud, playlists() and playlist(id): the liked songs ("Titres likés",
// first) and the playlists, listed in the sidebar's Spotify folder. Its saved
// albums (savedAlbums) are for Digging only, not for the library.
//
// Web API rules since February 2026: a playlist's songs are under /items
// (item, not track) and only for playlists the account owns or collaborates
// on; the others come with their name and cover only (`locked`).

import { t, dateLocale } from '../app/i18n.js';

export const SPOTIFY_API_URL = 'https://api.spotify.com/v1';
export const LIKED_ID = 'liked';
// A song's own album, as Kaona's album id (`album:sub:<server>:al.<Spotify id>`).
export const ALBUM_PREFIX = 'al.';
export const LIKED_TITLE = 'Titres likés';

const PAGE = 50;       // the API's maximum for these lists
const MAX_ITEMS = 12000; // an "archive" playlist runs past 6 000 songs

const bestImage = (images) => (Array.isArray(images) && images.length ? images[0].url : '') || '';
const yearOf = (album) => Number(String((album && album.release_date) || '').slice(0, 4)) || null;
// An album dated after today, for « Prochainement » (upcoming.js reads it from releases:spotify).
const upcomingJson = (al) => ({
    id: al.id,
    title: al.name || '',
    artist: (Array.isArray(al.artists) ? al.artists.map((a) => a && a.name).filter(Boolean) : []).join(', '),
    date: String(al.release_date || ''),
    precision: al.release_date_precision || 'day',
    type: al.album_type || 'album',
    cover: bestImage(al.images),
    url: (al.external_urls && al.external_urls.spotify) || (al.id ? `https://open.spotify.com/album/${al.id}` : ''),
});

// Spotify answers 429 in two cases, with how long to wait (up to hours):
//   - too many requests at once (no `reason`): everything waits;
//   - a quota used up (`reason` QUOTA_EXCEEDED): Spotify counts its endpoints in separate buckets and only
//     that one is closed. Its buckets are not published: GROUPS below is Kaona's own cut, by what the
//     requests are for. A song still plays while the playlists' quota is used up.
// The device asks nothing of what is closed until then (kept in localStorage, so every screen and a restart
// know it), instead of asking again and pushing the wait further.
const PAUSE_KEY = 'kaona:spotify-pause'; // { group: until }, `all` for everything (a bare number: an older version's, everything)
const ALL = 'all';
const GROUPS = [
    ['player', /^\/me\/player(?:\/|$)/],
    ['playlists', /^\/(?:me\/playlists|playlists)(?:\/|$)/],
    ['library', /^\/me\/(?:tracks|library|albums|following)(?:\/|$)/],
    ['search', /^\/search$/],
    ['catalog', /^\/(?:albums|artists|tracks)(?:\/|$)/],
];
const pathOf = (pathOrUrl) => String(pathOrUrl || '').replace(/^https?:\/\/[^/]+(?:\/v1)?/i, '').replace(/[?#].*$/, '');
/// The group of requests a path (or a whole address) belongs to.
export const spotifyGroupOf = (pathOrUrl) => { const p = pathOf(pathOrUrl); const g = GROUPS.find(([, re]) => re.test(p)); return g ? g[0] : 'account'; };

let memPauses = {}; // where localStorage is missing (tests)
function pauses() {
    let raw = null;
    try { if (typeof localStorage === 'undefined') return memPauses; raw = localStorage.getItem(PAUSE_KEY); } catch { return memPauses; }
    if (!raw) return {};
    try {
        const v = JSON.parse(raw);
        return typeof v === 'number' ? { [ALL]: v } : (v && typeof v === 'object' ? v : {});
    } catch { return {}; }
}
/// Records Spotify's pause (`ms` from now, 30 s to 24 h) of one group of requests, or of everything.
export function pauseSpotify(ms, group = ALL) {
    const now = Date.now();
    const next = Object.fromEntries(Object.entries(pauses()).filter(([, until]) => Number(until) > now));
    next[group] = now + Math.max(30000, Math.min(ms, 24 * 3600 * 1000));
    memPauses = next;
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(PAUSE_KEY, JSON.stringify(next)); } catch { /* private mode */ }
}
/// When these groups can all be asked again (0 when they can now). None named: the pause of everything only.
export function spotifyPausedUntil(...groups) {
    const p = pauses();
    const until = Math.max(...[ALL, ...groups].map((g) => Number(p[g]) || 0));
    return until > Date.now() ? until : 0;
}
export const spotifyBlocked = (...groups) => spotifyPausedUntil(...groups) > 0;

const journal = (msg) => { try { if (typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log(msg); } catch { /* no journal */ } };
/// A 429 answered to `pathOrUrl`: its pause recorded, and what was refused written down (no id, no query).
/// Shared with the iPhone's Spotify app (spotify-app.js). → the group closed.
export async function spotifyRefused(res, pathOrUrl) {
    let reason = '';
    try { const b = JSON.parse(await res.text()); reason = String((b && b.error && b.error.reason) || (b && b.reason) || ''); } catch { /* no body */ }
    const group = reason === 'QUOTA_EXCEEDED' ? spotifyGroupOf(pathOrUrl) : ALL;
    pauseSpotify(retryAfterMs(res.headers), group);
    const path = pathOf(pathOrUrl).replace(/\/[A-Za-z0-9]{22}(?=\/|$)/g, '/{id}');
    journal(`spotify : 429 sur ${path} (${reason.replace(/[^A-Z_]/gi, '').slice(0, 40) || 'sans raison'}), en pause : ${group === ALL ? 'tout' : group}, jusqu'à ${new Date(spotifyPausedUntil(group)).toISOString()}`);
    return group;
}
/// How long a 429 asks to wait: Retry-After in seconds or as an HTTP date; half an hour when it is missing
/// or unreadable (CORS hides it at times).
export function retryAfterMs(headers, fallback = 30 * 60000) {
    let v = null;
    try { v = headers && typeof headers.get === 'function' ? headers.get('Retry-After') : null; } catch { v = null; }
    const s = v === null || v === undefined ? '' : String(v).trim();
    if (!s) return fallback;
    if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s) * 1000;
    const at = Date.parse(s);
    return Number.isFinite(at) ? Math.max(0, at - Date.now()) : fallback;
}
/// For the tests: no pause.
export function resetSpotifyPause() { memPauses = {}; try { if (typeof localStorage !== 'undefined') localStorage.removeItem(PAUSE_KEY); } catch { /* private mode */ } }
const pausedError = (group) => Object.assign(new Error(t('spotify.paused', { time: new Date(spotifyPausedUntil(group) || Date.now()).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })), { quota: true, status: 429 });

/**
 * What the first page of « Titres likés » (newest first) tells of what changed since the list was read
 * (Lucas, 20 Nov.: a song liked on Spotify did not come into Kaona). `known`: the Spotify ids as last read,
 * newest first; `knownTotal`: Spotify's count then; `head`: the page's ids; `total`: Spotify's count now;
 * `complete`: the page holds every row. A song new on the page was liked; a known song the page skips, within the part
 * of the list it covers, was unliked; a known song on the page past that part was liked again (to the top).
 * When the counts do not add up, something changed further down: `deep`, the whole list is read again.
 */
export function planLikedHead({ known, knownTotal, head, total, complete = false }) {
    const pos = new Map((known || []).map((id, i) => [id, i]));
    const page = (head || []).filter(Boolean);
    const added = page.filter((id) => !pos.has(id));
    // The part of the known list the page covers: up to its last known song, at its known place (a song
    // liked again comes first on the page, from far down: it does not stretch the part).
    let end = -1;
    if (complete) end = (known || []).length - 1;
    else for (let i = page.length - 1; i >= 0; i--) if (pos.has(page[i])) { end = pos.get(page[i]); break; }
    const onPage = new Set(page);
    const removed = (known || []).slice(0, end + 1).filter((id) => !onPage.has(id));
    const moved = page.filter((id) => pos.has(id) && pos.get(id) > end);
    const before = Number.isFinite(knownTotal) ? knownTotal : (known || []).length;
    // The count says none left: songs liked at the same second come in another order at the page's edge,
    // not gone.
    if (removed.length && Number.isFinite(total) && total === before + added.length) return { added, removed: [], moved, deep: false };
    // Many gone at once from the top: read it all rather than trust the page (and the counts) alone.
    const deep = (Number.isFinite(total) && total !== before + added.length - removed.length) || removed.length > 20;
    return { added, removed, moved, deep };
}

/**
 * Whether his playlists changed at Spotify (Lucas, 20 Nov.: one made on Spotify did not show in Kaona):
 * `known`, the playlists as last read (Spotify's json, in its order); `page`, the first page read now;
 * `total`, Spotify's count now; `knownTotal`, its count then. A playlist new, renamed, changed (its
 * snapshot), with another count, or gone (the count, or the whole list on one page) says yes.
 */
export function playlistsDiffer({ known, knownTotal, page, total }) {
    // Not its picture: a mosaic's address may change from one read to the next (the snapshot tells a change).
    const sig = (p) => [p.name || '', p.snapshot_id || '', (p.items && p.items.total) ?? (p.tracks && p.tracks.total) ?? '', p.collaborative ? 1 : 0].join('|');
    const was = new Map((known || []).filter((p) => p && p.id).map((p) => [p.id, sig(p)]));
    const now = (page || []).filter((p) => p && p.id);
    if (Number(total) !== Number(knownTotal)) return true;
    for (const p of now) if (was.get(p.id) !== sig(p)) return true;
    // The whole list on the page: its order too (Spotify's, as in its app), and none gone.
    if (now.length >= Number(total)) {
        const order = [...was.keys()];
        if (order.length !== now.length || now.some((p, i) => order[i] !== p.id)) return true;
    }
    return false;
}

export function createSpotify({ getToken, apiBase = '', fetchImpl, pageSize = PAGE } = {}) {
    if (typeof getToken !== 'function') throw new Error('Spotify : getToken manque');
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    let base = String(apiBase || '').replace(/\/+$/, '');

    let me = null;
    const playlists = new Map(); // id -> playlist json
    let liked = null;            // [track json], newest first
    let likedLoading = null;
    let likedTotal = null;       // Spotify's count of the likes at the last read (its rows, songs or not)
    let playlistsTotal = null;   // Spotify's count of his playlists at the last read of the whole list
    const starredAt = new Map(); // Spotify id -> when Kaona liked it here (Spotify can be slow to list it)
    let lastDeepLiked = 0;       // when the whole of « Titres likés » was read last (checkLiked: not more than every 5 min)
    const likedAt = new Map();   // track id -> when it was liked (ms)
    const tracks = new Map();    // id -> { t, albumId, albumName, index }

    async function authHeader(force = false) {
        const tok = await getToken({ force });
        if (!tok || !tok.accessToken) throw new Error(t('spotify.noToken'));
        if (tok.apiBase) base = String(tok.apiBase).replace(/\/+$/, '');
        if (!base) base = SPOTIFY_API_URL;
        return `Bearer ${tok.accessToken}`;
    }

    async function call(pathOrUrl, { query, method = 'GET', body } = {}) {
        const group = spotifyGroupOf(pathOrUrl);
        if (spotifyBlocked(group)) throw pausedError(group);
        let auth = await authHeader();
        const build = () => {
            const u = new URL(/^https?:/i.test(pathOrUrl) ? pathOrUrl : base + pathOrUrl);
            for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
            return u.href;
        };
        const send = () => doFetch(build(), { method, headers: { Accept: 'application/json', Authorization: auth, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
        let res;
        try { res = await send(); } catch (e) { throw new Error(t('spotify.unreachable', { msg: e.message || e })); }
        if (res.status === 401) {
            auth = await authHeader(true);
            res = await send();
        }
        if (res.status === 401) throw new Error(t('spotify.tokenRefused'));
        if (res.status === 403) {
            // Spotify's own word for it (PREMIUM_REQUIRED: the account cannot play here).
            let why = null;
            let raw = '';
            try { raw = await res.text(); why = raw ? JSON.parse(raw) : await res.json(); } catch { /* no body, or a sentence of its own */ }
            const word = why && why.error && (why.error.message || why.error);
            const said = String((typeof word === 'string' && word) || (why ? '' : raw) || '').slice(0, 200);
            const starting = /\/me\/player\/play$/.test(String(pathOrUrl));
            // `whole`: the sentence names Spotify itself, no « Spotify: » before it.
            throw Object.assign(new Error(t(starting ? 'spotify.playRefused' : 'spotify.forbidden')), { status: 403, whole: starting, reason: (why && why.error && why.error.reason) || '', said });
        }
        if (res.status === 429) {
            // Spotify says how long to wait (Retry-After): nothing of that group is asked until then.
            await spotifyRefused(res, pathOrUrl);
            throw pausedError(group);
        }
        if (res.status === 404) {
            // On /me/player: no Spotify app awake to play on.
            const msg = /\/me\/player/.test(String(pathOrUrl)) ? t('spotify.noDevice') : t('spotify.notFound');
            throw Object.assign(new Error(msg), { status: 404 });
        }
        if (!res.ok) {
            // Spotify's own words (`said`) go with the error, for the journal: the number alone does not say what it refused.
            let said = '';
            try { const b = JSON.parse(await res.text()); said = String((b && b.error && (b.error.message || b.error)) || '').slice(0, 200); } catch { /* no body */ }
            throw Object.assign(new Error(t('spotify.http', { path: new URL(build()).pathname, status: res.status })), { status: res.status, said });
        }
        if (res.status === 204 || res.status === 202) return null;
        const text = await res.text();
        if (!text) return null;
        // /me/player/seek, /play… answer 200 with a body that is no JSON at times (18 Nov.: « Unexpected token
        // 'i', is not valid JSON » on a seek that worked): nothing to read, not an error.
        try { return JSON.parse(text); } catch { return null; }
    }

    // Every page of a list (`items` and `next`).
    async function all(path, query = {}) {
        const out = [];
        let page = await call(path, { query: { limit: pageSize, ...query } });
        const first = page;
        for (;;) {
            out.push(...((page && page.items) || []));
            let next = page && page.next;
            // A page that says there is more (`total`) but gives no `next`: the following offset, asked as such
            // (a playlist cut short there would lose its last songs in its Kaona copy).
            const total = Number(page && page.total) || 0;
            const got = ((page && page.items) || []).length;
            if (!next && got && total > out.length) next = { offset: out.length };
            if (!next || out.length >= MAX_ITEMS) break;
            page = typeof next === 'string' ? await call(next) : await call(path, { query: { limit: pageSize, ...query, offset: next.offset } });
        }
        // Spotify's own count, not the rows read (they can differ): what the next look compares with.
        out.total = Number.isFinite(Number(first && first.total)) ? Number(first.total) : out.length;
        return out;
    }

    const artistsOf = (t) => (Array.isArray(t.artists) ? t.artists.map((a) => a && a.name).filter(Boolean) : []);

    function remember(t, albumId, albumName, index) {
        tracks.set(t.id, { t, albumId, albumName, index });
        return songJson(t, albumId, albumName, index);
    }

    const songJson = (t, albumId, albumName, index) => {
        const names = artistsOf(t);
        return {
            id: t.id,
            title: t.name || 'Sans titre',
            // "A, B": the fallback's matching splits it back into names.
            artist: names.join(', ') || 'Artiste inconnu',
            albumArtist: t.album && Array.isArray(t.album.artists) && t.album.artists[0] ? t.album.artists[0].name : null,
            // The song's own album, for the matching and the rows.
            album: (t.album && t.album.name) || albumName || null,
            // The song's own album: its page is read from Spotify when opened (album() « al. »).
            albumId: t.album && t.album.id ? ALBUM_PREFIX + t.album.id : null,
            track: index != null ? index + 1 : null,
            year: yearOf(t.album),
            duration: Math.round((Number(t.duration_ms) || 0) / 1000),
            coverArt: bestImage(t.album && t.album.images) || undefined,
            isrc: (t.external_ids && t.external_ids.isrc) || null,
            service: 'spotify',
            // Never played from Spotify: the fallback finds it elsewhere.
            access: 'elsewhere',
            permalinkUrl: (t.external_urls && t.external_urls.spotify) || '',
            playlistName: albumName || null,
            ...(likedAt.has(t.id) ? { likedAt: likedAt.get(t.id) } : {}),
        };
    };

    // A row of /items: the song under `item` (or `track`, the older name);
    // podcasts, local Spotify files and removed songs are left out.
    const songOf = (row) => {
        const t = row && (row.item || row.track);
        return t && t.id && (!t.type || t.type === 'track') && !t.is_local ? t : null;
    };

    // A row Kaona has no Spotify song for (a local Spotify file, a podcast's episode, a song Spotify took off
    // its catalogue, an empty row): what it is and the name it shows at Spotify, so its Kaona copy keeps it
    // by name (spotify-mirror.js) and its count matches Spotify's.
    const extraOf = (row) => {
        const t = row && (row.item || row.track);
        if (!t) return { why: 'missing', title: '', artist: '' };
        const why = t.is_local ? 'local' : t.type === 'episode' ? 'episode' : 'unavailable';
        const artist = why === 'episode' ? ((t.show && (t.show.name || t.show.publisher)) || '') : artistsOf(t).join(', ');
        return {
            why, title: String(t.name || '').trim(), artist,
            album: (t.album && t.album.name) || null,
            // Its picture when Spotify has one (an episode's, a song taken off the catalogue's album): the
            // copy's page lists the missing ones with it.
            ...((bestImage(t.album && t.album.images) || bestImage(t.images)) ? { cover: bestImage(t.album && t.album.images) || bestImage(t.images) } : {}),
            duration: Math.round((Number(t.duration_ms) || 0) / 1000),
            ...(t.uri ? { uri: t.uri } : {}),
        };
    };
    // Per playlist, its rows as last read, in Spotify's order: the Spotify id of each, null where there is
    // no song (Spotify's positions count those rows too: an add or a move at a position, spotify-mirror.js).
    const lastRows = new Map(); // playlist id -> { rows: [id|null], extras: [...], total, at }

    const ownerName = (p) => (p.owner && (p.owner.display_name || p.owner.id)) || 'Spotify';
    // Songs only for what the account owns or collaborates on (since 2026).
    const readable = (p) => !!(p.collaborative || (me && p.owner && p.owner.id === me.id));
    const countOf = (p) => Number((p.items && p.items.total) ?? (p.tracks && p.tracks.total)) || 0;

    const likedAlbum = () => ({
        id: LIKED_ID,
        name: LIKED_TITLE,
        artist: me ? (me.display_name || me.id) : 'Spotify',
        coverArt: (liked && liked.length && bestImage(liked[0].album && liked[0].album.images)) || undefined,
        songCount: liked ? liked.length : 0,
        duration: liked ? Math.round(liked.reduce((s, t) => s + (Number(t.duration_ms) || 0), 0) / 1000) : 0,
        service: 'spotify',
        permalinkUrl: 'https://open.spotify.com/collection/tracks',
    });
    const playlistJson = (p) => ({
        id: p.id,
        name: p.name || 'Playlist',
        artist: ownerName(p),
        coverArt: bestImage(p.images) || undefined,
        songCount: countOf(p),
        duration: 0,
        service: 'spotify',
        permalinkUrl: (p.external_urls && p.external_urls.spotify) || '',
        ...(readable(p) ? {} : { locked: true }),
        // Changed at each change of the playlist: its Kaona copy reads it again only then (spotify-mirror.js).
        ...(p.snapshot_id ? { snapshot: p.snapshot_id } : {}),
    });

    async function loadMe() { me = await call('/me'); return me; }

    async function loadPlaylists() {
        if (!me) await loadMe();
        const list = await all('/me/playlists');
        setPlaylists(list);
    }
    function setPlaylists(list, total = list.total) {
        playlists.clear();
        for (const p of list) if (p && p.id) playlists.set(p.id, p);
        playlistsTotal = Number.isFinite(total) ? total : list.length;
    }

    function loadLiked(force = false) {
        if (liked && !force) return Promise.resolve(liked);
        if (!likedLoading) {
            likedLoading = all('/me/tracks')
                // When each was liked (added_at), for Kaona Playlist's order (library.likedEverywhere).
                .then((rows) => { likedTotal = rows.total; lastDeepLiked = Date.now(); liked = rows.map((r) => { const t = songOf(r); if (t && r.added_at) likedAt.set(t.id, Date.parse(r.added_at) || null); return t; }).filter(Boolean); return liked; })
                .finally(() => { likedLoading = null; });
        }
        return likedLoading;
    }

    return {
        kind: 'spotify',
        get base() { return base || SPOTIFY_API_URL; },
        get me() { return me; },

        async ping() { await loadMe(); return { status: 'ok' }; },

        // No albums from Spotify in the library: its playlists only.
        async allAlbums() { await loadPlaylists(); return []; },
        async albums() { return []; },

        /// `reuse`: the list checkPlaylists read just now, not asked again.
        async playlists({ reuse = false } = {}) {
            if (!reuse || playlistsTotal === null) await loadPlaylists();
            await loadLiked().catch(() => null);
            // Lucas (4 nov.): « Titres likés » first, then his own playlists in
            // Spotify's order; the others' are left out (Spotify never gives their songs).
            const mine = [...playlists.values()].filter((p) => p.collaborative || !me || !p.owner || p.owner.id === me.id);
            return [{ ...likedAlbum(), pinned: true }, ...mine.map((p, i) => ({ ...playlistJson(p), order: i }))];
        },
        /// The albums the account saved, newest first: ONE request (the first
        /// `limit`, as MyDiscover's own side bar), for Digging (digging.js).
        /// The smallest cover, for a row of the side bar.
        async savedAlbums({ limit = PAGE } = {}) {
            const r = await call('/me/albums', { query: { limit } });
            return ((r && r.items) || []).map((x) => x && x.album).filter((a) => a && a.id).map((a) => ({
                id: a.id,
                name: a.name || '',
                artist: (Array.isArray(a.artists) && a.artists[0] && a.artists[0].name) || '',
                cover: ((Array.isArray(a.images) && a.images[a.images.length - 1]) || {}).url || '',
            }));
        },
        async playlist(id) {
            const full = await this.album(id);
            return { ...full, entry: full.song };
        },

        async album(id) {
            // A real album (a song's, from its row or the bar): its page in Kaona.
            if (String(id).startsWith(ALBUM_PREFIX)) {
                const albumId = String(id).slice(ALBUM_PREFIX.length);
                const al = await call(`/albums/${encodeURIComponent(albumId)}`);
                const rows = al && al.tracks && Array.isArray(al.tracks.items) ? al.tracks.items.slice() : [];
                let next = al && al.tracks && al.tracks.next;
                while (next && rows.length < 500) { const page = await call(next); rows.push(...((page && page.items) || [])); next = page && page.next; }
                const songs = rows.filter((x) => x && x.id && !x.is_local).map((x) => songJson({ ...x, album: al }, id, al.name, x.track_number ? x.track_number - 1 : null));
                for (const [i, x] of rows.entries()) if (x && x.id && !tracks.has(x.id)) tracks.set(x.id, { t: { ...x, album: al }, albumId: id, albumName: al.name, index: i });
                return {
                    id, name: al.name || 'Album', title: al.name || 'Album',
                    artist: artistsOf(al).join(', ') || null,
                    year: yearOf(al), coverArt: bestImage(al.images) || undefined,
                    songCount: songs.length, song: songs, isAlbum: true,
                };
            }
            if (id === LIKED_ID) {
                if (!me) await loadMe();
                const list = await loadLiked(true);
                return { ...likedAlbum(), song: list.map((t, i) => remember(t, LIKED_ID, LIKED_TITLE, i)) };
            }
            if (!me) await loadMe();
            let p = playlists.get(id);
            if (!p) { p = await call(`/playlists/${encodeURIComponent(id)}`, { query: { fields: 'id,name,images,owner,collaborative,external_urls,items(total),tracks(total)' } }); playlists.set(id, p); }
            if (!readable(p)) return { ...playlistJson(p), song: [] };
            const rows = await all(`/playlists/${encodeURIComponent(id)}/items`);
            // When each song came in (added_at): its Kaona copy takes the new ones (spotify-mirror.js).
            const songs = [];
            // The rows with no song of Spotify's (left out of `song`, whose ids are Spotify's): `index`, their
            // place among all the rows; `after`, how many songs come before them.
            const extras = [];
            const ids = [];
            for (const [index, r] of rows.entries()) {
                const t = songOf(r);
                const at = r && r.added_at ? Date.parse(r.added_at) || 0 : 0;
                if (!t) { ids.push(null); extras.push({ ...extraOf(r), index, after: songs.length, ...(at ? { addedAt: at } : {}) }); continue; }
                ids.push(t.id);
                songs.push({ ...remember(t, id, p.name, songs.length), ...(at ? { addedAt: at } : {}) });
            }
            lastRows.set(id, { rows: ids, extras, total: countOf(p) || rows.length, at: Date.now() });
            return { ...playlistJson(p), song: songs, extras };
        },

        async song(id) {
            const known = tracks.get(id);
            if (known) return songJson(known.t, known.albumId, known.albumName, known.index);
            const t = await call(`/tracks/${encodeURIComponent(id)}`);
            return remember(t, null, null, null);
        },

        // Within what the account holds: its liked songs and the playlists opened.
        // Its songs never stand in for another one (access 'elsewhere').
        async search(queryText, { albumCount = 20, songCount = 50 } = {}) {
            const needle = String(queryText || '').trim().toLowerCase();
            if (!needle) return { artists: [], albums: [], songs: [] };
            await loadLiked().catch(() => []);
            for (const [i, t] of (liked || []).entries()) if (!tracks.has(t.id)) remember(t, LIKED_ID, LIKED_TITLE, i);
            const hit = (s) => String(s || '').toLowerCase().includes(needle);
            const songs = [];
            for (const { t, albumId, albumName, index } of tracks.values()) {
                const s = songJson(t, albumId, albumName, index);
                if (hit(s.title) || hit(s.artist)) songs.push(s);
                if (songs.length >= songCount) break;
            }
            const albums = [...playlists.values()].map(playlistJson).filter((a) => hit(a.name) || hit(a.artist)).slice(0, albumCount);
            return { artists: [], albums, songs };
        },

        /// The whole Spotify catalogue (Search for Item): 10 songs at most
        /// since February 2026. Like every Spotify song, they play from the
        /// user's other sources.
        /// An artist's most popular songs on Spotify (the artist's page, « Populaires » · Spotify): his id by a
        /// search of his name, then /top-tracks. Spotify gives an order and a popularity (0 to 100), no counts.
        async artistTop(name) {
            const n = String(name || '').trim();
            if (!n) return [];
            const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
            const r = await call('/search', { query: { q: n, type: 'artist', limit: 5 } });
            const items = (r && r.artists && r.artists.items) || [];
            const a = items.find((x) => x && fold(x.name) === fold(n));
            if (!a || !a.id) return [];
            const top = await call(`/artists/${encodeURIComponent(a.id)}/top-tracks`, { query: { market: 'from_token' } });
            return ((top && top.tracks) || []).filter((t) => t && t.id).map((t) => ({ ...remember(t, null, null, null), popularity: Number(t.popularity) || 0 }));
        },

        /// An artist's photo on Spotify (the profile's bubbles, artist-photos.js): his biggest image, or ''.
        async artistImage(name) {
            const n = String(name || '').trim();
            if (!n) return '';
            const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
            const r = await call('/search', { query: { q: n, type: 'artist', limit: 5 } });
            const a = ((r && r.artists && r.artists.items) || []).find((x) => x && fold(x.name) === fold(n) && Array.isArray(x.images) && x.images.length);
            return a ? a.images[0].url || '' : '';
        },

        async catalogSearch(queryText, { limit = 10 } = {}) {
            const q = String(queryText || '').trim();
            if (!q) return [];
            const r = await call('/search', { query: { q, type: 'track', limit: Math.min(10, limit) } });
            return ((r && r.tracks && r.tracks.items) || []).filter((t) => t && t.id).map((t) => remember(t, null, null, null));
        },

        /// « Nouveautés »: the albums and singles out these `days` days of his
        /// artists (`names`, most listened first: Last.fm, then his liked
        /// songs here). An artist's Spotify id is searched once and kept by the
        /// caller (`ids`, name → id or null), `maxNew` new ones a run; then one
        /// request per artist and one per release, spaced. A quota pause stops
        /// the run with what was found. → { songs, ids, upcoming }
        /// `upcoming`: what the same lists date after today (« Prochainement »,
        /// upcoming.js), no request more and no song asked: Spotify has no
        /// endpoint for its pre-releases (the countdown pages) and seldom
        /// lists them there, so it is a bonus beside MusicBrainz.
        async releases({ names = [], ids = {}, days = 30, artists = 40, maxNew = 15, max = 20 } = {}) {
            const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
            const known = { ...ids };
            const wanted = [];
            const liked = await loadLiked().catch(() => []);
            for (const s of liked.slice(0, 200)) { const x = s.artists && s.artists[0]; if (x && x.id && x.name && !(fold(x.name) in known)) known[fold(x.name)] = x.id; }
            for (const n of [...names, ...liked.map((s) => s.artists && s.artists[0] && s.artists[0].name)]) { const k = fold(n); if (k && !wanted.some((w) => w.k === k)) wanted.push({ k, n }); }
            const gap = () => new Promise((r) => setTimeout(r, 250));
            const list = [];
            const soon = new Map(); // album id -> upcomingJson
            let searched = 0;
            try {
                for (const w of wanted) {
                    if (list.length >= artists) break;
                    if (!(w.k in known)) {
                        if (searched >= maxNew) continue;
                        searched++;
                        const r = await call('/search', { query: { q: w.n, type: 'artist', limit: 5 } });
                        const hit = ((r && r.artists && r.artists.items) || []).find((x) => x && fold(x.name) === w.k);
                        known[w.k] = hit ? hit.id : null;
                        await gap();
                    }
                    if (known[w.k]) list.push(known[w.k]);
                }
                const since = Date.now() - days * 86400000;
                const found = new Map();
                // Today on this device, at the date's own precision ('2026-11-14', '2026-11', '2026').
                const d = new Date();
                const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                for (const id of list) {
                    const r = await call(`/artists/${encodeURIComponent(id)}/albums`, { query: { include_groups: 'album,single', limit: 10 } });
                    for (const al of (r && r.items) || []) {
                        const date = String(al.release_date || '');
                        if (date && date > today.slice(0, date.length)) { if (!soon.has(al.id)) soon.set(al.id, upcomingJson(al)); continue; }
                        const at = al.release_date_precision === 'day' ? Date.parse(al.release_date) : NaN;
                        if (at >= since && !found.has(al.id)) found.set(al.id, { ...al, at });
                    }
                    await gap();
                }
                var releases = [...found.values()].sort((x, y) => y.at - x.at).slice(0, max);
            } catch (e) { if (!(e && e.quota)) throw e; return { songs: [], ids: known, paused: true, upcoming: [...soon.values()] }; }
            const songs = [];
            for (const al of releases) {
                // An album gives its first three songs: the page stays a list of releases.
                const r = await call(`/albums/${encodeURIComponent(al.id)}/tracks`, { query: { limit: al.album_type === 'album' ? 3 : 6 } }).catch(() => null);
                for (const s of (r && r.items) || []) if (s && s.id && !s.is_local) songs.push({ ...remember({ ...s, album: al }, null, al.name, null), createdAt: al.at });
                await gap();
            }
            return { songs, ids: known, upcoming: [...soon.values()] };
        },

        /// The artists the account follows (« Prochainement »): GET /me/following,
        /// which needs the scope user-follow-read. A link made without it is
        /// refused (403, `status` on the error): the caller remembers it and
        /// asks again days later, not at every run.
        async followedArtists({ max = 200 } = {}) {
            const out = [];
            let page = await call('/me/following', { query: { type: 'artist', limit: 50 } });
            for (;;) {
                const box = page && page.artists;
                for (const a of (box && box.items) || []) if (a && a.name) out.push({ name: a.name, id: a.id || null });
                const next = box && box.next;
                if (!next || out.length >= max) break;
                page = await call(next);
            }
            return out.slice(0, max);
        },

        async starred() {
            const list = await loadLiked();
            return { song: list.map((t, i) => remember(t, LIKED_ID, LIKED_TITLE, i)), album: [], artist: [] };
        },
        // A heart in Kaona goes to Spotify's « Titres likés » too, and comes off it
        // (Lucas, 6 nov.: « retirer le like sur la plateforme »). Spotify replaced
        // /me/tracks by /me/library in Feb. 2026 (uris, user-library-modify); a
        // token without that scope is refused (403): the caller says so.
        async star(id) {
            await call('/me/library', { method: 'PUT', query: { uris: 'spotify:track:' + id } });
            const t = tracks.get(id);
            // Spotify's count follows the list kept here (checkLiked compares them).
            if (liked && t && !liked.some((x) => x.id === id)) { liked.unshift(t.t); if (likedTotal !== null) likedTotal++; }
            likedAt.set(id, Date.now());
            starredAt.set(id, Date.now());
            return { status: 'ok' };
        },
        async unstar(id) {
            await call('/me/library', { method: 'DELETE', query: { uris: 'spotify:track:' + id } });
            if (liked) { const n = liked.length; liked = liked.filter((x) => x.id !== id); if (likedTotal !== null) likedTotal -= n - liked.length; }
            likedAt.delete(id);
            starredAt.delete(id);
            return { status: 'ok' };
        },
        // A song taken out of his playlist at Spotify (Lucas, 18 Nov.: « le morceau est toujours dans la playlist
        // Spotify »): its Kaona copy (spotify-mirror.js) and Spotify agree. Needs playlist-modify (kaona-api
        // spotify.js scopes): a link made before says 403, and the app asks him to link Spotify again.
        async removeFromPlaylist(playlistId, songIds) {
            const uris = songIds.map((id) => ({ uri: 'spotify:track:' + id }));
            const path = `/playlists/${encodeURIComponent(playlistId)}`;
            try { await call(path + '/items', { method: 'DELETE', body: { items: uris } }); }
            catch (e) {
                if (e && e.status === 404) await call(path + '/tracks', { method: 'DELETE', body: { tracks: uris } });
                else throw e;
            }
            // Spotify takes out every row of these songs.
            const kept = lastRows.get(playlistId);
            if (kept) { const gone = new Set(songIds); kept.rows = kept.rows.filter((x) => !gone.has(x)); }
            playlists.delete(playlistId);
            return { status: 'ok' };
        },
        /// A new playlist of his at Spotify (Lucas, 22 Nov.: « créer des playlists Spotify […] directement depuis
        /// Kaolu Player »), private. -> its Spotify id. Needs playlist-modify, as the other writes.
        async createPlaylist(name) {
            const r = await call('/me/playlists', { method: 'POST', body: { name: String(name), public: false } });
            if (!r || !r.id) throw new Error(t('spotify.notFound'));
            playlistsTotal = null;
            return r.id;
        },
        /// Songs added to his playlist at Spotify (Lucas, 18 Nov.: « une chanson que j'ajoute à ma playlist
        /// Kaolu Player doit aussi être ajoutée à ma playlist Spotify »), at `position` among its rows (none: at
        /// its end). The 2026 path (/items), the older one (/tracks) where Spotify does not know it yet.
        async addToPlaylist(playlistId, songIds, { position } = {}) {
            const uris = songIds.map((id) => 'spotify:track:' + id);
            const body = { uris, ...(Number.isInteger(position) && position >= 0 ? { position } : {}) };
            const path = `/playlists/${encodeURIComponent(playlistId)}`;
            let r;
            try { r = await call(path + '/items', { method: 'POST', body }); }
            catch (e) {
                if (e && e.status === 404) r = await call(path + '/tracks', { method: 'POST', body });
                else throw e;
            }
            const kept = lastRows.get(playlistId);
            if (kept) {
                const at = body.position !== undefined ? Math.min(body.position, kept.rows.length) : kept.rows.length;
                kept.rows.splice(at, 0, ...songIds);
            }
            playlists.delete(playlistId);
            return { status: 'ok', snapshot: (r && r.snapshot_id) || null };
        },
        /// Rows of his playlist moved at Spotify: `length` rows from `from` to before the row now at `before`
        /// (Spotify's « range_start », « insert_before »).
        async reorderPlaylist(playlistId, { from, before, length = 1 }) {
            const body = { range_start: from, insert_before: before, range_length: length };
            const path = `/playlists/${encodeURIComponent(playlistId)}`;
            let r;
            try { r = await call(path + '/items', { method: 'PUT', body }); }
            catch (e) {
                if (e && e.status === 404) r = await call(path + '/tracks', { method: 'PUT', body });
                else throw e;
            }
            const kept = lastRows.get(playlistId);
            if (kept) {
                const moved = kept.rows.splice(from, length);
                kept.rows.splice(before > from ? before - length : before, 0, ...moved);
            }
            playlists.delete(playlistId);
            return { status: 'ok', snapshot: (r && r.snapshot_id) || null };
        },
        /// A playlist's rows as last read (`rows`: the Spotify id of each, null where no song), the rows Kaona
        /// has no song for (`extras`) and Spotify's count (`total`); null when not read in this session.
        playlistRows(playlistId) {
            const kept = lastRows.get(playlistId);
            return kept ? { rows: kept.rows.slice(), extras: kept.extras.slice(), total: kept.total, at: kept.at } : null;
        },
        async scrobble() { return { status: 'ok' }; },

        likedIds() { return liked ? liked.map((t) => t.id) : []; },

        /// « Titres likés » as last read, as songs (no request); null before the first read.
        likedSongs() { return liked ? liked.map((t, i) => remember(t, LIKED_ID, LIKED_TITLE, i)) : null; },

        /// What changed in « Titres likés » at Spotify since it was read, for ONE request (its first page,
        /// newest first: planLikedHead); the whole list again only when the counts do not add up. The list
        /// kept here follows. -> { added: [song], removed: [Spotify id], deep } or null (nothing read yet, a
        /// read under way). A song Kaona liked minutes ago that Spotify does not list yet is not « removed ».
        async checkLiked({ limit = PAGE, deepEvery = 5 * 60000 } = {}) {
            if (!liked || likedLoading) return null;
            const page = await call('/me/tracks', { query: { limit } });
            if (!liked || likedLoading) return null;
            const head = [];
            const byId = new Map();
            const rows = (page && page.items) || [];
            for (const r of rows) {
                const t = songOf(r);
                if (!t || byId.has(t.id)) continue;
                head.push(t.id);
                byId.set(t.id, { t, at: r.added_at ? Date.parse(r.added_at) || 0 : 0 });
            }
            const total = Number.isFinite(Number(page && page.total)) ? Number(page.total) : null;
            const complete = rows.length < limit || (total !== null && rows.length >= total);
            const plan = planLikedHead({ known: liked.map((t) => t.id), knownTotal: likedTotal, head, total, complete });
            const recent = (id) => Date.now() - (starredAt.get(id) || 0) < 3 * 60000;
            // The whole list (60 requests for his 3 000 likes) not more than every five minutes: meanwhile
            // the page's new songs only, nothing taken out, the count left to ask again.
            if (plan.deep && Date.now() - lastDeepLiked < deepEvery) {
                if (!plan.added.length) return { added: [], removed: [], deep: false };
                for (const id of plan.added) { const x = byId.get(id); if (x.at) likedAt.set(id, x.at); }
                liked = [...plan.added.map((id) => byId.get(id).t), ...liked];
                likedTotal += plan.added.length;
                return { added: plan.added.map((id) => remember(byId.get(id).t, LIKED_ID, LIKED_TITLE, null)), removed: [], deep: false };
            }
            if (plan.deep) {
                const before = new Map(liked.map((t) => [t.id, t]));
                await loadLiked(true);
                const now = new Set(liked.map((t) => t.id));
                for (const [id, t] of before) if (!now.has(id) && recent(id)) { liked.unshift(t); likedTotal++; }
                const added = liked.filter((t) => !before.has(t.id)).map((t) => remember(t, LIKED_ID, LIKED_TITLE, null));
                const removed = [...before.keys()].filter((id) => !now.has(id) && !recent(id));
                return { added, removed, deep: true };
            }
            const removed = plan.removed.filter((id) => !recent(id));
            // The ones kept (liked here, not listed by Spotify yet) count as Spotify will count them.
            if (total !== null) likedTotal = total + plan.removed.length - removed.length;
            if (!plan.added.length && !removed.length && !plan.moved.length) return { added: [], removed: [], deep: false };
            for (const id of [...plan.added, ...plan.moved]) { const x = byId.get(id); if (x.at) likedAt.set(id, x.at); }
            const gone = new Set(removed);
            const onPage = new Set(head);
            // Liked in Kaona just now, not listed by Spotify yet: kept on top. Then the page in its order,
            // then the rest as it was (but for the ones gone).
            const waiting = liked.filter((t) => plan.removed.includes(t.id) && !gone.has(t.id));
            const rest = liked.filter((t) => !onPage.has(t.id) && !gone.has(t.id) && !waiting.includes(t));
            liked = [...waiting, ...head.map((id) => byId.get(id).t), ...rest];
            const added = [...plan.added, ...plan.moved].map((id) => remember(byId.get(id).t, LIKED_ID, LIKED_TITLE, null));
            return { added, removed, deep: false };
        },

        /// Whether his playlists changed at Spotify, for ONE request (the first page of /me/playlists:
        /// playlistsDiffer); `deep`, the whole list (every few minutes: a playlist renamed far down). When
        /// they did, the list kept here is the new one (playlists({ reuse: true }) gives it). -> boolean.
        async checkPlaylists({ deep = false, limit = PAGE } = {}) {
            if (playlistsTotal === null) return false;
            if (!me) await loadMe();
            const known = [...playlists.values()];
            const knownTotal = playlistsTotal;
            if (deep) {
                const list = await all('/me/playlists');
                const changed = playlistsDiffer({ known, knownTotal, page: list, total: list.total });
                if (changed) setPlaylists(list);
                return changed;
            }
            const page = await call('/me/playlists', { query: { limit } });
            const items = (page && page.items) || [];
            const total = Number.isFinite(Number(page && page.total)) ? Number(page.total) : items.length;
            if (!playlistsDiffer({ known, knownTotal, page: items, total })) return false;
            // The whole list was on the page: it is the list; else the rest is read.
            if (items.length >= total) setPlaylists(items, total); else await loadPlaylists();
            return true;
        },

        // ----- Playback (Premium; the Web Playback SDK or the Spotify app) -----
        // Kaona plays nothing itself: it starts and follows Spotify's own player.
        async devices() { const r = await call('/me/player/devices'); return (r && r.devices) || []; },
        async playback() { return call('/me/player', { query: { additional_types: 'track' } }); },
        async play({ deviceId, uris, contextUri, offset, positionMs } = {}) {
            const body = {};
            if (uris) body.uris = uris;
            if (contextUri) body.context_uri = contextUri;
            if (offset !== undefined) body.offset = typeof offset === 'number' ? { position: offset } : { uri: offset };
            if (positionMs) body.position_ms = Math.max(0, Math.round(positionMs));
            await call('/me/player/play', { method: 'PUT', query: { device_id: deviceId }, body });
        },
        /// Spotify's own shuffle, on or off, on a device.
        async shuffle(deviceId, on) { await call('/me/player/shuffle', { method: 'PUT', query: { state: String(!!on), device_id: deviceId } }); },
        /// On to the next song of what was last given to play().
        async next(deviceId) { await call('/me/player/next', { method: 'POST', query: { device_id: deviceId } }); },
        async pause(deviceId) { await call('/me/player/pause', { method: 'PUT', query: { device_id: deviceId } }); },
        async resume(deviceId) { await call('/me/player/play', { method: 'PUT', query: { device_id: deviceId } }); },
        async seek(positionMs, deviceId) { await call('/me/player/seek', { method: 'PUT', query: { position_ms: Math.max(0, Math.round(positionMs)), device_id: deviceId } }); },
        async volume(percent, deviceId) { await call('/me/player/volume', { method: 'PUT', query: { volume_percent: Math.max(0, Math.min(100, Math.round(percent))), device_id: deviceId } }); },
        async transfer(deviceId, play = false) { await call('/me/player', { method: 'PUT', body: { device_ids: [deviceId], play } }); },
        /// Whether Spotify still plays this song for the account (a song taken off its catalogue stays among the
        /// likes): true, false, or null when Spotify does not say.
        async playableNow(id) {
            const now = await call(`/tracks/${encodeURIComponent(id)}`, { query: { market: 'from_token' } });
            return now && typeof now.is_playable === 'boolean' ? now.is_playable : null;
        },
        /// The album a song belongs to, as a context to start it from ('' when Spotify names none).
        async albumUriOf(id) {
            const known = tracks.get(id);
            const album = (known && known.t && known.t.album) || ((await call(`/tracks/${encodeURIComponent(id)}`)) || {}).album;
            return album && album.id ? 'spotify:album:' + album.id : '';
        },
        /// The access token, for the Web Playback SDK.
        async token() { const tok = await getToken({}); return tok && tok.accessToken; },
        uriOf: (id) => 'spotify:track:' + id,

        streamUrl() { return ''; },
        // The library refuses these before (access 'elsewhere'); kept for clarity.
        async resolveStream() { throw Object.assign(new Error(t('spotify.unplayable')), { code: 'unplayable' }); },
        coverUrl(v) { return /^https?:/i.test(String(v || '')) ? String(v) : ''; },
    };
}
