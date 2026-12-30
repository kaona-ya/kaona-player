// A Plex Media Server as a music source, through the server's own HTTP API:
// the user's own server, like a Jellyfin. The client speaks the same small
// interface as the Subsonic and Jellyfin clients (ping, allAlbums, album, song,
// songs, search, playlists, playlist, starred, star, unstar, scrobble,
// streamUrl, rawUrl, downloadUrl, coverUrl), so the library treats it like any
// server.
//
// Signing in never takes the Plex password: plex.tv gives a PIN, the user
// approves it on plex.tv (app.plex.tv/auth), and Kaona keeps the access token
// that comes back, on this device only (never sent to kaona-api). Only music
// libraries are read; no audio is ever taken from anywhere but the user's own
// server, at the user's own token.

import { t } from '../app/i18n.js';
import { answeredBy } from '../../player/own-host.js';
import { answering, ANSWER_MS, movedError, pageFetch, presence } from './answering.js';
import { PLAYER_NAME } from '../config/brand.js';

export const PLEX_PRODUCT = PLAYER_NAME;
export const PLEX_VERSION = '1.0';
const PLEX_TV = 'https://plex.tv';
const ID = 'com.plexapp.plugins.library';

export function normalizePlexUrl(url) {
    let u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    return u.replace(/\/+$/, '').replace(/\/web\/?(index\.html)?(#.*)?$/i, '');
}

const plexHeaders = (clientId, token = '') => ({
    Accept: 'application/json',
    'X-Plex-Client-Identifier': clientId,
    'X-Plex-Product': PLEX_PRODUCT,
    'X-Plex-Version': PLEX_VERSION,
    'X-Plex-Platform': 'Web',
    'X-Plex-Device-Name': PLEX_PRODUCT,
    ...(token ? { 'X-Plex-Token': token } : {}),
});

// ----- Sign in with plex.tv (PIN) -------------------------------------------

/// Asks plex.tv for a PIN: { id, code, authUrl }. The user opens `authUrl`
/// (a page of plex.tv), signs in there and allows Kaona; nothing is typed here.
export async function startPlexSignIn({ clientId, fetchImpl }) {
    const doFetch = fetchImpl || pageFetch;
    const res = await doFetch(`${PLEX_TV}/api/v2/pins?strong=true`, { method: 'POST', headers: plexHeaders(clientId) });
    if (!res.ok) throw new Error(t('plex.tvHttp', { status: res.status }));
    const r = await res.json();
    if (!r || !r.id || !r.code) throw new Error(t('plex.unexpectedReply'));
    const q = `clientID=${encodeURIComponent(clientId)}&code=${encodeURIComponent(r.code)}&context%5Bdevice%5D%5Bproduct%5D=${encodeURIComponent(PLEX_PRODUCT)}`;
    return { id: r.id, code: String(r.code), authUrl: `https://app.plex.tv/auth#?${q}` };
}

/// The access token once the PIN is approved, else ''. Expired: throws.
export async function pollPlexSignIn({ id, code, clientId, fetchImpl }) {
    const doFetch = fetchImpl || pageFetch;
    const res = await doFetch(`${PLEX_TV}/api/v2/pins/${encodeURIComponent(id)}?code=${encodeURIComponent(code)}`, { headers: plexHeaders(clientId) });
    if (res.status === 404) throw new Error(t('plex.pinExpired'));
    if (!res.ok) throw new Error(t('plex.tvHttp', { status: res.status }));
    const r = await res.json();
    return r && r.authToken ? String(r.authToken) : '';
}

/// The Plex account behind a token: its name, for the row.
export async function plexAccountName({ token, clientId, fetchImpl }) {
    const doFetch = fetchImpl || pageFetch;
    try {
        const res = await doFetch(`${PLEX_TV}/api/v2/user`, { headers: plexHeaders(clientId, token) });
        if (!res.ok) return '';
        const r = await res.json();
        return String((r && (r.username || r.title || r.email)) || '');
    } catch { return ''; }
}

/// The servers of the account (its own and the ones shared with it):
/// [{ name, machineId, token, owned, connections: [{ url, local, relay }] }],
/// the best connection first (https, direct, then local, relay last).
export async function plexServers({ token, clientId, fetchImpl }) {
    const doFetch = fetchImpl || pageFetch;
    const res = await doFetch(`${PLEX_TV}/api/v2/resources?includeHttps=1&includeRelay=1`, { headers: plexHeaders(clientId, token) });
    if (res.status === 401) throw new Error(t('plex.refused'));
    if (!res.ok) throw new Error(t('plex.tvHttp', { status: res.status }));
    const list = await res.json();
    return (Array.isArray(list) ? list : [])
        .filter((d) => d && /server/.test(String(d.provides || '')) && Array.isArray(d.connections) && d.connections.length)
        .map((d) => ({
            name: String(d.name || 'Plex'),
            machineId: String(d.clientIdentifier || ''),
            // A shared server has its own token for the account; an owned one takes the account's.
            token: String(d.accessToken || (d.owned ? token : '')),
            owned: !!d.owned,
            connections: d.connections
                .filter((c) => c && c.uri)
                .map((c) => ({ url: String(c.uri).replace(/\/+$/, ''), local: !!c.local, relay: !!c.relay }))
                .sort((a, b) => (Number(a.relay) - Number(b.relay)) || (Number(/^https:/.test(b.url)) - Number(/^https:/.test(a.url))) || (Number(a.local) - Number(b.local))),
        }));
}

const toIso = (s) => (Number.isFinite(Number(s)) && Number(s) > 0 ? new Date(Number(s) * 1000).toISOString() : null);

/// Plex gives its servers' addresses itself: there is nowhere to type another one.
const addressGiven = (to) => t('plex.addressMoved', { to });

export function createPlex({ url, token = '', clientId = 'kaona', fetchImpl }) {
    const base = normalizePlexUrl(url);
    const present = presence(fetchImpl, () => [`${base}/identity`], { headers: plexHeaders(clientId, token) });
    const doFetch = answering(fetchImpl, ANSWER_MS, { present });
    const parts = new Map(); // song id -> the file's own path, learnt from the lists
    let sectionsCache = null;

    async function call(method, path, query = {}) {
        const p = new URLSearchParams();
        for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
        const qs = p.toString();
        const res = await doFetch(`${base}${path}${qs ? (path.includes('?') ? '&' : '?') + qs : ''}`, { method, headers: plexHeaders(clientId, token) })
            .catch((e) => { throw e && e.movedTo ? movedError(e.movedTo, addressGiven) : e; });
        // Another host answered in its place (a redirection): its refusal, its page say nothing of this server.
        const other = answeredBy(base, res.url);
        if (other && !res.ok) throw movedError(other, addressGiven);
        if (res.status === 401) throw Object.assign(new Error(t('plex.refused')), { status: 401 });
        if (!res.ok) throw Object.assign(new Error(`Plex ${path}: HTTP ${res.status}`), { status: res.status });
        if (res.status === 204) return null;
        const text = await res.text();
        try { return text ? JSON.parse(text) : null; } catch (e) { throw other ? movedError(other, addressGiven) : e; }
    }
    const container = (r) => (r && r.MediaContainer) || {};

    async function sections() {
        if (!sectionsCache) sectionsCache = (container(await call('GET', '/library/sections')).Directory || []).filter((d) => d.type === 'artist');
        return sectionsCache;
    }

    const albumJson = (a) => {
        const genres = Array.isArray(a.Genre) ? a.Genre.map((g) => g && g.tag).filter(Boolean) : [];
        return {
            id: String(a.ratingKey),
            name: a.title,
            artist: a.parentTitle || 'Artiste inconnu',
            year: a.year || null,
            genre: genres[0] || null,
            genres,
            coverArt: a.thumb ? String(a.ratingKey) : undefined,
            coverTag: a.thumb ? String(a.updatedAt || '') || undefined : undefined,
            songCount: a.leafCount || 0,
            duration: Math.round((Number(a.duration) || 0) / 1000),
            created: toIso(a.addedAt),
        };
    };
    const songJson = (s) => {
        const media = (Array.isArray(s.Media) && s.Media[0]) || null;
        const part = media && Array.isArray(media.Part) ? media.Part[0] : null;
        if (part && part.key) parts.set(String(s.ratingKey), String(part.key));
        const stars = Number(s.userRating) || 0;
        return {
            id: String(s.ratingKey),
            title: s.title,
            artist: s.originalTitle || s.grandparentTitle || 'Artiste inconnu',
            albumArtist: s.grandparentTitle || null,
            album: s.parentTitle || null,
            albumId: s.parentRatingKey ? String(s.parentRatingKey) : null,
            track: s.index || null,
            discNumber: s.parentIndex || null,
            year: s.parentYear || s.year || null,
            genre: null,
            duration: Math.round((Number(s.duration) || (media && media.duration) || 0) / 1000),
            coverArt: s.parentRatingKey ? String(s.parentRatingKey) : undefined,
            coverTag: s.parentThumb ? String(s.updatedAt || '') || undefined : undefined,
            suffix: (media && media.container) || (part && part.container) || null,
            bitRate: media && Number.isFinite(media.bitrate) && media.bitrate > 0 ? Math.round(media.bitrate) : null,
            ...(media && media.audioCodec ? { codec: String(media.audioCodec).toUpperCase() } : {}),
            ...(media && Number.isFinite(media.audioChannels) && media.audioChannels > 0 ? { channels: media.audioChannels } : {}),
            starred: stars >= 10 ? true : undefined,
            playCount: s.viewCount || undefined,
            created: toIso(s.addedAt) || undefined,
        };
    };
    const tracksOf = (r) => (container(r).Metadata || []).filter((m) => !m.type || m.type === 'track').map(songJson);

    const authQuery = () => ({ 'X-Plex-Token': token, 'X-Plex-Client-Identifier': clientId, 'X-Plex-Product': PLEX_PRODUCT, 'X-Plex-Platform': 'Web' });
    const withToken = (path, extra = {}) => `${base}${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ ...extra, ...authQuery() }).toString()}`;
    // A song to hear by the server's transcoder (a cap in kbit/s, or a file path not learnt yet).
    const transcodeUrl = (id, kbps) => withToken('/music/:/transcode/universal/start.mp3', {
        path: `/library/metadata/${id}`, mediaIndex: '0', partIndex: '0', protocol: 'http',
        directPlay: '0', directStream: '0', musicBitrate: String(kbps > 0 ? kbps : 320),
    });
    const rate = (id, rating) => call('PUT', '/:/rate', { key: id, identifier: ID, rating });

    return {
        kind: 'plex',
        get base() { return base; },
        get token() { return token; },
        // The server's own id (machineIdentifier).
        async serverId() { return String(container(await call('GET', '/')).machineIdentifier || ''); },
        present,
        async ping() {
            if (!token) throw new Error(t('plex.refused'));
            await call('GET', '/identity');
            if (!(await sections()).length) throw new Error(t('plex.noMusic'));
            return { status: 'ok' };
        },
        async allAlbums(pageSize = 500) {
            const all = [];
            for (const sec of await sections()) {
                for (let start = 0; ; start += pageSize) {
                    const r = container(await call('GET', `/library/sections/${sec.key}/albums`, { 'X-Plex-Container-Start': start, 'X-Plex-Container-Size': pageSize }));
                    const page = r.Metadata || [];
                    all.push(...page.map(albumJson));
                    if (page.length < pageSize || all.length > 50000) break;
                }
            }
            return all;
        },
        async album(id) {
            const [meta, kids] = await Promise.all([
                call('GET', `/library/metadata/${id}`),
                call('GET', `/library/metadata/${id}/children`),
            ]);
            const a = (container(meta).Metadata || [])[0];
            if (!a) throw new Error(`Plex /library/metadata/${id}: HTTP 404`);
            return { ...albumJson(a), song: tracksOf(kids) };
        },
        async song(id) {
            const s = tracksOf(await call('GET', `/library/metadata/${id}`))[0];
            if (!s) throw new Error(`Plex /library/metadata/${id}: HTTP 404`);
            return s;
        },
        async songs(ids) {
            if (!ids.length) return [];
            return tracksOf(await call('GET', `/library/metadata/${ids.join(',')}`));
        },
        async search(queryText, { albumCount = 20, songCount = 50 } = {}) {
            const term = String(queryText || '').trim();
            if (!term) return { artists: [], albums: [], songs: [] };
            const r = container(await call('GET', '/hubs/search', { query: term, limit: Math.max(albumCount, songCount) }));
            const hub = (type) => ((r.Hub || []).find((h) => h.type === type) || {}).Metadata || [];
            return { artists: [], albums: hub('album').slice(0, albumCount).map(albumJson), songs: hub('track').slice(0, songCount).map(songJson) };
        },
        async playlists() {
            const r = container(await call('GET', '/playlists', { playlistType: 'audio' }));
            return (r.Metadata || []).map((p) => ({
                id: String(p.ratingKey),
                name: p.title,
                songCount: p.leafCount || 0,
                duration: Math.round((Number(p.duration) || 0) / 1000),
                coverArt: p.composite ? `pl:${p.ratingKey}` : undefined,
                coverTag: p.composite ? String(p.updatedAt || '') || undefined : undefined,
                created: toIso(p.addedAt),
            }));
        },
        async playlist(id) {
            const [p, items] = await Promise.all([
                call('GET', `/playlists/${id}`).catch(() => null),
                call('GET', `/playlists/${id}/items`),
            ]);
            const meta = (container(p).Metadata || [])[0];
            const entry = tracksOf(items);
            return { id: String(id), name: (meta && meta.title) || 'Playlist', songCount: entry.length, coverArt: meta && meta.composite ? `pl:${id}` : undefined, entry };
        },
        // The songs he rated five stars (Plex's own « loved »), as favourites.
        async starred() {
            const song = [];
            for (const sec of await sections()) {
                song.push(...tracksOf(await call('GET', `/library/sections/${sec.key}/all`, { type: 10, 'userRating>>': 10, 'X-Plex-Container-Start': 0, 'X-Plex-Container-Size': 500 })));
            }
            return { song, album: [], artist: [] };
        },
        star: (id) => rate(id, 10),
        unstar: (id) => rate(id, 0),
        // A listen marks the track played; Plex counts it.
        scrobble: (id) => call('GET', '/:/scrobble', { key: id, identifier: ID }),
        // The audio element cannot send headers: the token travels in the query.
        // Under a cap, or for a song whose file is not known yet (a queue
        // restored at start), the server's own transcoder serves an mp3.
        streamUrl(id, { maxBitRate = 0 } = {}) {
            const key = parts.get(String(id));
            if (key && !(maxBitRate > 0)) return withToken(key);
            return transcodeUrl(id, maxBitRate);
        },
        // Bit-perfect: the file as stored, never transcoded (when its path is known).
        rawUrl(id) {
            const key = parts.get(String(id));
            return key ? withToken(key) : transcodeUrl(id, 0);
        },
        downloadUrl(id, { maxBitRate = 0, suffix = 'mp3' } = {}) {
            const key = parts.get(String(id));
            if (key && !(maxBitRate > 0)) return { url: withToken(key, { download: '1' }), ext: suffix };
            return { url: transcodeUrl(id, maxBitRate), ext: 'mp3' };
        },
        coverUrl(id, size = 600, tag = '') {
            if (!id) return '';
            const art = String(id).startsWith('pl:') ? `/playlists/${String(id).slice(3)}/composite` : `/library/metadata/${id}/thumb`;
            return withToken('/photo/:/transcode', { width: size, height: size, minSize: 1, url: art + (tag ? `?${new URLSearchParams({ t: tag })}` : '') });
        },
    };
}
