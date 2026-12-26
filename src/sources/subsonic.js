// A client for the Subsonic / OpenSubsonic API (Navidrome, Gonic, Airsonic,
// Funkwhale, Jellyfin's plugin …). Authentication is the salted token the
// protocol defines: the app keeps token + salt and never the password.

import { md5 } from './md5.js';
import { answering, ANSWER_MS, presence } from './answering.js';

export const SUBSONIC_API_VERSION = '1.16.1';
export const CLIENT_NAME = 'kaona';

export function randomSalt(length = 12) {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = '';
    const buf = new Uint8Array(length);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
    else for (let i = 0; i < length; i++) buf[i] = Math.floor(Math.random() * 256);
    for (let i = 0; i < length; i++) out += alphabet[buf[i] % alphabet.length];
    return out;
}

export function credentialsFor(password, salt = randomSalt()) {
    return { salt, token: md5(password + salt) };
}

export function normalizeUrl(url) {
    let u = String(url || '').trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u.replace(/\/+$/, '').replace(/\/rest$/, '');
}

export function createSubsonic({ url, username, token, salt, fetchImpl }) {
    const base = normalizeUrl(url);

    function query(extra = {}) {
        const p = new URLSearchParams({ u: username, t: token, s: salt, v: SUBSONIC_API_VERSION, c: CLIENT_NAME, f: 'json' });
        for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
        return p.toString();
    }
    const urlFor = (method, params) => `${base}/rest/${method}?${query(params)}`;
    const present = presence(fetchImpl, () => [urlFor('ping')], { headers: { Accept: 'application/json' } });
    const doFetch = answering(fetchImpl, ANSWER_MS, { present });

    async function call(method, params) {
        const res = await doFetch(urlFor(method, params), { headers: { Accept: 'application/json' } });
        if (!res.ok) throw Object.assign(new Error(`${method}: HTTP ${res.status}`), { status: res.status });
        const body = await res.json();
        const r = body['subsonic-response'];
        if (!r) throw new Error(`${method}: not a Subsonic server`);
        if (r.status !== 'ok') {
            const e = new Error(r.error ? `${r.error.message} (${r.error.code})` : `${method}: ${r.status}`);
            // The protocol answers 200 and says it inside: 40 to 44, the account is not accepted; 50, not allowed.
            const code = Number(r.error && r.error.code);
            throw code >= 40 && code <= 44 ? Object.assign(e, { status: 401 }) : code === 50 ? Object.assign(e, { status: 403 }) : e;
        }
        return r;
    }

    return {
        base,
        urlFor,
        ping: () => call('ping'),
        present,
        async artists() {
            const r = await call('getArtists');
            return (r.artists && r.artists.index ? r.artists.index : []).flatMap((i) => i.artist || []);
        },
        async artist(id) { return (await call('getArtist', { id })).artist; },
        async album(id) { return (await call('getAlbum', { id })).album; },
        async albums(type = 'alphabeticalByName', size = 500, offset = 0) {
            const r = await call('getAlbumList2', { type, size, offset });
            return (r.albumList2 && r.albumList2.album) || [];
        },
        async allAlbums(pageSize = 500) {
            const all = [];
            for (let offset = 0; ; offset += pageSize) {
                const page = await this.albums('alphabeticalByName', pageSize, offset);
                all.push(...page);
                if (page.length < pageSize) break;
                if (all.length > 50000) break; // safety
            }
            return all;
        },
        async song(id) { return (await call('getSong', { id })).song; },
        async search(queryText, { artistCount = 20, albumCount = 20, songCount = 50 } = {}) {
            const r = await call('search3', { query: queryText, artistCount, albumCount, songCount });
            const s = r.searchResult3 || {};
            return { artists: s.artist || [], albums: s.album || [], songs: s.song || [] };
        },
        async playlists() { return ((await call('getPlaylists')).playlists || {}).playlist || []; },
        async playlist(id) { return (await call('getPlaylist', { id })).playlist; },
        async starred() { return (await call('getStarred2')).starred2 || {}; },
        star: (id) => call('star', { id }),
        unstar: (id) => call('unstar', { id }),
        // submission=true is the scrobble itself; false is "now playing".
        scrobble: (id, timeMs, submission = true) => call('scrobble', { id, time: timeMs, submission: submission ? 'true' : 'false' }),
        streamUrl(id, { maxBitRate, format } = {}) { return urlFor('stream', { id, maxBitRate: maxBitRate || undefined, format }); },
        // Bit-perfect (Windows' engine): the file as stored, never transcoded.
        rawUrl(id) { return urlFor('stream', { id, format: 'raw' }); },
        // A title to keep on the device: the file itself, or an mp3 at the cap
        // (kbit/s, stream-quality.js).
        downloadUrl(id, { maxBitRate = 0, suffix = 'mp3' } = {}) {
            return maxBitRate > 0
                ? { url: urlFor('stream', { id, maxBitRate, format: 'mp3' }), ext: 'mp3' }
                : { url: urlFor('download', { id }), ext: suffix };
        },
        coverUrl(id, size = 600) { return id ? urlFor('getCoverArt', { id, size }) : ''; },
    };
}
