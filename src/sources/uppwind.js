// The Uppwind catalogue as a source. The label's site serves its hosted
// releases at /api/tracks (albums, each with its tracks and an audio path under
// /audio-lib) and the files themselves, so Kaona streams from there and hosts
// nothing twice. This client speaks the same small interface as the Subsonic
// client (allAlbums, album, song, search, streamUrl, coverUrl, star, scrobble),
// which lets the library treat the catalogue as a read-only server: stars and
// scrobbles never leave the app.

import { t } from '../app/i18n.js';

export const UPPWIND_DEFAULT_URL = 'https://beta.uppwind.com';
// (13 Nov 2026) The label's site left uppwind.lucasmoreau.fr for beta.uppwind.com, and the old name is being
// closed. A source saved with the old name keeps it in storage: it is read through normalizeUppwindUrl, which
// moves it to the new one, so nothing has to be re-entered.
const UPPWIND_OLD_HOSTS = new Set(['uppwind.lucasmoreau.fr', 'uppwind-v.lucasmoreau.fr']);
export const UPPWIND_DEFAULT_ARTISTS = ['Uppermost', 'Avvem'];

/// "Uppermost, Avvem" → ['Uppermost', 'Avvem']; an array passes through.
export function parseArtists(text) {
    if (Array.isArray(text)) return text.map((s) => String(s).trim()).filter(Boolean);
    return String(text || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
}

export function normalizeUppwindUrl(url) {
    const u = String(url || '').trim() || UPPWIND_DEFAULT_URL;
    const clean = (/^https?:\/\//i.test(u) ? u : 'https://' + u).replace(/\/+$/, '');
    try {
        const parsed = new URL(clean);
        if (UPPWIND_OLD_HOSTS.has(parsed.hostname.toLowerCase())) return UPPWIND_DEFAULT_URL + parsed.pathname.replace(/\/+$/, '');
    } catch { /* not a URL: kept as typed, the fetch will say so */ }
    return clean;
}

// Cloudflare caches the covers with the CORS header of the first origin that
// asked (it ignores Vary: Origin), so a page reading their pixels (accent
// colour, the "now playing" background) from another origin is refused. A
// query parameter of our own gives each origin its own cache entry.
const ORIGIN_KEY = (() => {
    if (typeof location === 'undefined' || !location.origin) return '';
    let h = 0;
    for (const c of location.origin) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return '?k=' + h.toString(36);
})();

export function createUppwindCatalog({ url, artists = UPPWIND_DEFAULT_ARTISTS, fetchImpl } = {}) {
    const base = normalizeUppwindUrl(url);
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const wanted = parseArtists(artists).map((a) => a.toLowerCase());
    // An empty list keeps the whole catalogue; otherwise an album stays when
    // its artist contains one of the names, so collaborations stay too.
    const keep = (artist) => !wanted.length || wanted.some((w) => String(artist || '').toLowerCase().includes(w));

    let albums = null; // [{ slug, title, artist, year, cover, tracks }]
    let byAlbum = new Map(); // slug → album
    let byTrack = new Map(); // track id → { album, track, index }
    let loading = null;

    function load(force = false) {
        if (albums && !force) return Promise.resolve(albums);
        if (!loading) {
            loading = (async () => {
                const res = await doFetch(`${base}/api/tracks`, { headers: { Accept: 'application/json' } });
                if (!res.ok) throw new Error(t('uppwind.catalog.http', { status: res.status }));
                const data = await res.json();
                if (!data || !Array.isArray(data.albums)) throw new Error(t('uppwind.catalog.unexpected'));
                const list = [];
                const ba = new Map();
                const bt = new Map();
                for (const a of data.albums) {
                    if (!a || !a.slug || !keep(a.artist)) continue;
                    const tracks = (a.tracks || []).filter((t) => t && t.id && t.audio);
                    if (!tracks.length) continue;
                    const album = { slug: a.slug, title: a.title || a.slug, artist: a.artist || 'Uppwind', year: Number(a.year) || null, cover: a.cover || '', tracks };
                    list.push(album);
                    ba.set(album.slug, album);
                    tracks.forEach((t, index) => bt.set(t.id, { album, track: t, index }));
                }
                albums = list;
                byAlbum = ba;
                byTrack = bt;
                return albums;
            })().finally(() => { loading = null; });
        }
        return loading;
    }

    const albumJson = (a) => ({
        id: a.slug, name: a.title, artist: a.artist, year: a.year, coverArt: a.cover ? a.slug : undefined,
        songCount: a.tracks.length, duration: 0,
    });
    const songJson = (a, t, index) => ({
        id: t.id, title: t.title || t.id, artist: t.artist || a.artist, albumArtist: a.artist, album: a.title, albumId: a.slug,
        track: index + 1, year: a.year, coverArt: a.cover ? a.slug : undefined, duration: 0, suffix: 'mp3', contentType: 'audio/mpeg', codec: 'MP3', lossless: false,
    });

    return {
        kind: 'uppwind',
        base,
        artists: parseArtists(artists),
        async ping() { await load(true); return { status: 'ok' }; },
        async allAlbums() { return (await load()).map(albumJson); },
        async albums(type, size = 500, offset = 0) { return (await load()).slice(offset, offset + size).map(albumJson); },
        async album(id) {
            await load();
            const a = byAlbum.get(id);
            if (!a) throw new Error(t('uppwind.albumNotFound', { id }));
            return { ...albumJson(a), song: a.tracks.map((t, i) => songJson(a, t, i)) };
        },
        async song(id) {
            await load();
            const e = byTrack.get(id);
            if (!e) throw new Error(t('uppwind.trackNotFound', { id }));
            return songJson(e.album, e.track, e.index);
        },
        async search(queryText, { albumCount = 20, songCount = 50 } = {}) {
            const list = await load();
            const needle = String(queryText || '').trim().toLowerCase();
            if (!needle) return { artists: [], albums: [], songs: [] };
            const hit = (s) => String(s || '').toLowerCase().includes(needle);
            return {
                artists: [],
                albums: list.filter((a) => hit(a.title) || hit(a.artist)).slice(0, albumCount).map(albumJson),
                songs: list.flatMap((a) => a.tracks.map((t, i) => (hit(t.title) || hit(a.title) || hit(a.artist) ? songJson(a, t, i) : null)).filter(Boolean)).slice(0, songCount),
            };
        },
        async starred() { return { song: [], album: [], artist: [] }; },
        async star() { return { status: 'ok' }; },
        async unstar() { return { status: 'ok' }; },
        async scrobble() { return { status: 'ok' }; },
        streamUrl(id) { const e = byTrack.get(id); return e ? base + e.track.audio : ''; },
        coverUrl(id) { const a = byAlbum.get(id); return a && a.cover ? base + a.cover + ORIGIN_KEY : ''; },
    };
}
