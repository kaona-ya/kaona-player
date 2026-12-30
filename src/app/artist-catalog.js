// Multi-platform artist catalog aggregator (Chantier C11).
// Collects, deduplicates and categorizes an artist's works across:
//   - Local / Jellyfin / Subsonic / Uppwind library ('library')
//   - SoundCloud ('soundcloud')
//   - Spotify ('spotify')
//   - Deezer ('deezer')
//   - Apple Music / iTunes ('apple')
//   - Last.fm ('lastfm')
//   - Discogs ('discogs')
// Splits items into 4 sections:
//   1. popular  (Populaires)
//   2. albums   (Albums & EP)
//   3. singles  (Singles & Récents)
//   4. remixes  (Remixes & Sets)
// Protects SoundCloud, Spotify and YouTube quotas (no unasked paid search,
// 7-day device cache for public catalog lookups).

import { h } from './dom.js';
import { t as tr, dateLocale } from './i18n.js';
import { askOnce, askedBy } from './ask-once.js';

const CACHE_KEY = 'kaona:artist-catalog-v2';
const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const MAX_CACHED_ARTISTS = 60;

export const CATALOG_PLATFORMS = [
    'library',
    'soundcloud',
    'spotify',
    'deezer',
    'apple',
    'lastfm',
    'discogs',
];

const fold = (s) => String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// A title made of signs only (« ÷ ») has no letter to compare: it is compared as it is written.
const normTitle = (s) => fold(String(s || '')
    .replace(/\s*[\[(][^\]\)]*(remaster|explicit|official|audio|video|lyrics|hd|hq)[^\]\)]*[\])]/gi, '')) || String(s || '').trim();

const REMIX_RE = /\b(remix(es)?|rework(s)?|bootleg(s)?|edit(s)?|vip|dub|flip|mashup|dj\s*set|live\s*set|mix|podcast|b2b|boiler\s*room|essential\s*mix)\b/i;

/// Classifies a track into 'remix', 'single', or 'track'.
/// Tracks > 10 minutes or with remix/edit/set/mix keywords go to 'remix'.
export function classifyTrackKind(track = {}) {
    const title = String(track.title || '');
    const album = String(track.album || '');
    const dur = Number(track.durationMs) || 0;
    if (dur >= 10 * 60 * 1000 || REMIX_RE.test(title) || /\b(remix(es)?|dj\s*set)\b/i.test(album)) {
        return 'remix';
    }
    if (track.isSingle || /\b(single)\b/i.test(album)) {
        return 'single';
    }
    return 'track';
}

/// Classifies a release (album/EP/single/set) into 'album', 'ep', 'single', or 'remix'.
export function classifyReleaseKind(rel = {}) {
    const title = String(rel.title || '');
    const kind = String(rel.recordType || rel.kind || '').toLowerCase();
    const count = Number(rel.trackCount) || 0;
    if (REMIX_RE.test(title) || kind === 'remix' || kind === 'set') return 'remix';
    if (kind === 'single' || (count > 0 && count <= 3 && kind !== 'album' && kind !== 'ep') || /\s-\s*single$/i.test(title)) {
        return 'single';
    }
    if (kind === 'ep' || /\s-\s*ep$/i.test(title) || (count >= 4 && count <= 6 && kind !== 'album')) {
        return 'ep';
    }
    return 'album';
}

/// Deduplicates and merges raw platform items into the 4 structured buckets,
/// preserving the list of platforms where each item is available.
export function mergeArtistCatalog(artistName, sources = {}) {
    const targetFold = fold(artistName);
    const trackMap = new Map();   // normKey -> merged track entry
    const releaseMap = new Map(); // normKey -> merged release entry
    const activePlatforms = new Set();

    function addTrack(raw, platform) {
        if (!raw || !raw.title) return;
        const key = normTitle(raw.title);
        if (!key) return;
        activePlatforms.add(platform);
        const kind = classifyTrackKind(raw);
        const existing = trackMap.get(key);
        if (existing) {
            if (!existing.platforms.includes(platform)) existing.platforms.push(platform);
            if (!existing.id && raw.id) existing.id = raw.id;
            if (!existing.cover && raw.cover) existing.cover = raw.cover;
            if (!existing.durationMs && raw.durationMs) existing.durationMs = raw.durationMs;
            if (!existing.album && raw.album) existing.album = raw.album;
            if (!existing.year && raw.year) existing.year = raw.year;
            if ((raw.popularity || 0) > (existing.popularity || 0)) existing.popularity = raw.popularity;
            if ((raw.createdAt || 0) > (existing.createdAt || 0)) existing.createdAt = raw.createdAt;
            if (kind === 'remix') existing.kind = 'remix';
            if (raw.trackObj && !existing.trackObj) existing.trackObj = raw.trackObj;
            return;
        }
        trackMap.set(key, {
            key,
            id: raw.id || '',
            title: String(raw.title).trim(),
            artist: String(raw.artist || artistName).trim(),
            album: String(raw.album || '').trim(),
            cover: raw.cover || '',
            durationMs: Number(raw.durationMs) || 0,
            year: Number(raw.year) || 0,
            createdAt: Number(raw.createdAt) || (raw.year ? Date.UTC(raw.year, 0, 1) : 0),
            popularity: Number(raw.popularity) || 0,
            kind,
            platforms: [platform],
            trackObj: raw.trackObj || null,
            externalUrl: raw.externalUrl || '',
        });
    }

    function addRelease(raw, platform) {
        if (!raw || !raw.title) return;
        const cleanTitle = String(raw.title).replace(/\s*-\s*(Single|EP)$/i, '').trim();
        const key = normTitle(cleanTitle);
        if (!key) return;
        activePlatforms.add(platform);
        const kind = classifyReleaseKind(raw);
        const existing = releaseMap.get(key);
        if (existing) {
            if (!existing.platforms.includes(platform)) existing.platforms.push(platform);
            if (!existing.albumId && raw.albumId) existing.albumId = raw.albumId;
            if (!existing.cover && raw.cover) existing.cover = raw.cover;
            if (!existing.year && raw.year) existing.year = raw.year;
            if (!existing.trackCount && raw.trackCount) existing.trackCount = raw.trackCount;
            if (raw.externalUrl && !existing.externalUrl) existing.externalUrl = raw.externalUrl;
            if (!existing.ref && raw.ref) existing.ref = raw.ref;
            return;
        }
        releaseMap.set(key, {
            key,
            albumId: raw.albumId || '',
            title: cleanTitle || raw.title,
            artist: String(raw.artist || artistName).trim(),
            cover: raw.cover || '',
            year: Number(raw.year) || 0,
            createdAt: Number(raw.createdAt) || (raw.year ? Date.UTC(raw.year, 0, 1) : 0),
            trackCount: Number(raw.trackCount) || 0,
            kind,
            platforms: [platform],
            externalUrl: raw.externalUrl || '',
            ref: raw.ref || '',
        });
    }

    for (const p of CATALOG_PLATFORMS) {
        const src = sources[p];
        if (!src) continue;
        for (const t of src.tracks || []) addTrack(t, p);
        for (const r of src.releases || []) addRelease(r, p);
    }

    const allTracks = [...trackMap.values()];
    const allReleases = [...releaseMap.values()];

    // 1. Popular: highest popularity or library presence, non-remix preferred first
    const popular = [...allTracks]
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0) || (a.platforms.includes('library') ? -1 : 1))
        .slice(0, 15);

    // 2. Albums & EP
    const albums = allReleases
        .filter((r) => r.kind === 'album' || r.kind === 'ep')
        .sort((a, b) => (b.year || 0) - (a.year || 0) || (b.createdAt || 0) - (a.createdAt || 0));

    // 3. Singles & Récents (single releases + recent standalone/single tracks)
    const singleReleases = allReleases.filter((r) => r.kind === 'single');
    const singleTracks = allTracks
        .filter((t) => t.kind === 'single' || (t.createdAt > 0 && t.kind !== 'remix'))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0) || (b.year || 0) - (a.year || 0))
        .slice(0, 20);

    // 4. Remixes & Sets
    const remixes = allTracks
        .filter((t) => t.kind === 'remix')
        .sort((a, b) => (b.popularity || 0) - (a.popularity || 0) || (b.createdAt || 0) - (a.createdAt || 0));

    const remixReleases = allReleases
        .filter((r) => r.kind === 'remix')
        .sort((a, b) => (b.year || 0) - (a.year || 0) || (b.createdAt || 0) - (a.createdAt || 0));

    return {
        artist: artistName,
        artistFold: targetFold,
        platforms: CATALOG_PLATFORMS.filter((p) => activePlatforms.has(p)),
        popular,
        albums,
        singles: { releases: singleReleases, tracks: singleTracks },
        remixes,
        remixReleases,
        allTracks,
        allReleases,
    };
}

// ----- Device cache for public catalog APIs (Deezer, iTunes) ----------------

let memCache = null;
function readCache() {
    if (memCache) return memCache;
    try {
        memCache = JSON.parse(typeof localStorage !== 'undefined' ? localStorage.getItem(CACHE_KEY) || '{}' : '{}') || {};
    } catch {
        memCache = {};
    }
    return memCache;
}
let saveTimer = 0;
/// One service's answer for an artist, beside the other's: a service that failed is not written, and asked again.
function writeCache(key, which, data) {
    const c = readCache();
    const was = c[key] && Date.now() - c[key].at < CACHE_TTL_MS ? c[key] : { at: Date.now(), data: {} };
    c[key] = { at: was.at, data: { ...was.data, [which]: data } };
    const keys = Object.keys(c);
    if (keys.length > MAX_CACHED_ARTISTS) {
        keys.sort((a, b) => (c[a].at || 0) - (c[b].at || 0));
        for (const k of keys.slice(0, keys.length - MAX_CACHED_ARTISTS)) delete c[k];
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        try {
            if (typeof localStorage !== 'undefined') localStorage.setItem(CACHE_KEY, JSON.stringify(c));
        } catch { /* private mode or quota */ }
    }, 300);
}
/// What this device knows of an artist: { deezer?, apple? }, a service not asked yet being absent.
function cachedPublic(key) {
    const c = readCache()[key];
    return c && c.data && Date.now() - c.at < CACHE_TTL_MS ? c.data : {};
}
const jsonOf = async (res) => {
    if (!res || !res.ok) throw new Error('no answer');
    const body = await res.json();
    if (body && body.error) throw new Error(String(body.error.message || 'refused')); // Deezer's quota answers 200
    return body || {};
};
/// Two answers that make one: both failed, it is a failure; one failed, what the other gives, marked so.
async function both(a, b) {
    const [x, y] = await Promise.all([a, b].map((p) => p.then(jsonOf).catch(() => null)));
    if (!x && !y) throw new Error('no answer');
    return { first: x || {}, second: y || {}, partial: !x || !y };
}
/// Deezer's or Apple Music's catalogue of an artist: this device's, else asked once however many parts of the page
/// want it (the discography, « En chiffres »).
function publicCatalog(which, artistName, doFetch) {
    const key = fold(artistName);
    const known = cachedPublic(key)[which];
    // A copy made before the number of fans was kept is asked again for « En chiffres ».
    if (known !== undefined && !(which === 'deezer' && known && known.fans === undefined)) return Promise.resolve(known);
    return askOnce(`${which}:${key}`, async () => {
        const got = await (which === 'deezer' ? fetchDeezerArtistCatalog : fetchAppleArtistCatalog)(artistName, doFetch);
        if (!got || !got.partial) writeCache(key, which, got);
        return got;
    }).promise;
}
/// { fans, albums } on Deezer, or null: the discography's own answer, no request of its own.
export async function deezerNumbers(artistName, doFetch) {
    if (!doFetch || !fold(artistName)) return null;
    const got = await publicCatalog('deezer', artistName, doFetch);
    return got && got.fans ? { fans: got.fans, albums: got.albumCount || 0 } : null;
}

/// The covers of an artist's latest releases, the newest first, each release and each picture once: what an artist's
/// mix wears. From the catalogue kept 7 days on this device, else asked, one request at a time (`turn`).
export async function recentCovers(artistName, doFetch, { max = 3, turn = null, now = Date.now() } = {}) {
    if (!doFetch || !fold(artistName)) return [];
    const paced = turn ? async (...a) => { await turn(); return doFetch(...a); } : doFetch;
    const got = await publicCatalog('deezer', artistName, paced);
    const picture = (u) => (/\/images\/cover\/([0-9a-f]{16,})\//.exec(u) || [])[1] || u;
    const titles = new Set();
    const pictures = new Set();
    const out = [];
    const list = ((got && got.releases) || []).filter((r) => r.cover && !/\/images\/cover\/\//.test(r.cover) && r.recordType !== 'compile' && (r.createdAt || 0) <= now);
    for (const r of list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))) {
        const name = normTitle(String(r.title || '').replace(/\s*[([].*$/, '')) || normTitle(r.title);
        if (titles.has(name) || pictures.has(picture(r.cover))) continue;
        titles.add(name);
        pictures.add(picture(r.cover));
        out.push(r.cover);
        if (out.length >= max) break;
    }
    return out;
}

async function fetchDeezerArtistCatalog(artistName, doFetch) {
    const q = encodeURIComponent(artistName);
    const searchRes = await doFetch(`https://api.deezer.com/search/artist?limit=8&q=${q}`, { headers: { Accept: 'application/json' } });
    const searchBody = await jsonOf(searchRes);
    const match = (searchBody.data || [])
        .filter((a) => fold(a.name) === fold(artistName))
        .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0];
    if (!match || !match.id) return null;

    const { first: topBody, second: albBody, partial } = await both(
        doFetch(`https://api.deezer.com/artist/${match.id}/top?limit=15`, { headers: { Accept: 'application/json' } }),
        doFetch(`https://api.deezer.com/artist/${match.id}/albums?limit=30`, { headers: { Accept: 'application/json' } }));

    const tracks = (topBody.data || []).map((t, idx) => ({
        title: t.title || t.title_short,
        artist: (t.artist && t.artist.name) || artistName,
        album: (t.album && t.album.title) || '',
        cover: (t.album && (t.album.cover_medium || t.album.cover)) || '',
        durationMs: (Number(t.duration) || 0) * 1000,
        popularity: Number(t.rank) || (1000 - idx * 30),
        externalUrl: t.link || '',
    }));

    const releases = (albBody.data || []).map((a) => {
        const year = a.release_date ? Number(String(a.release_date).slice(0, 4)) || 0 : 0;
        const createdAt = a.release_date ? Date.parse(a.release_date) || 0 : 0;
        return {
            title: a.title,
            artist: artistName,
            cover: a.cover_medium || a.cover || '',
            year,
            createdAt,
            recordType: a.record_type || 'album',
            trackCount: Number(a.nb_tracks) || 0,
            ref: a.id ? 'dz:' + a.id : '',
            externalUrl: a.link || '',
        };
    });

    return { tracks, releases, fans: Number(match.nb_fan) || 0, albumCount: Number(match.nb_album) || 0, ...(partial ? { partial } : {}) };
}

async function fetchAppleArtistCatalog(artistName, doFetch) {
    const q = encodeURIComponent(artistName);
    const searchRes = await doFetch(`https://itunes.apple.com/search?term=${q}&entity=musicArtist&limit=5`, { headers: { Accept: 'application/json' } });
    const searchBody = await jsonOf(searchRes);
    const match = (searchBody.results || []).find((a) => fold(a.artistName) === fold(artistName)) || (searchBody.results || [])[0];
    if (!match || !match.artistId) return null;

    const { first: albBody, second: songBody, partial } = await both(
        doFetch(`https://itunes.apple.com/lookup?id=${match.artistId}&entity=album&limit=30`, { headers: { Accept: 'application/json' } }),
        doFetch(`https://itunes.apple.com/lookup?id=${match.artistId}&entity=song&limit=25`, { headers: { Accept: 'application/json' } }));

    const hiRes = (u) => String(u || '').replace(/\/100x100bb\./, '/300x300bb.');
    const releases = (albBody.results || [])
        .filter((r) => r.wrapperType === 'collection' && fold(r.artistName) === fold(artistName))
        .map((c) => {
            const year = c.releaseDate ? Number(String(c.releaseDate).slice(0, 4)) || 0 : 0;
            const createdAt = c.releaseDate ? Date.parse(c.releaseDate) || 0 : 0;
            const title = String(c.collectionName || '');
            const isSingle = /\s-\s*Single$/i.test(title) || (c.trackCount && c.trackCount <= 3);
            const isEp = /\s-\s*EP$/i.test(title);
            return {
                title,
                artist: c.artistName || artistName,
                cover: hiRes(c.artworkUrl100),
                year,
                createdAt,
                trackCount: Number(c.trackCount) || 0,
                recordType: isSingle ? 'single' : isEp ? 'ep' : 'album',
                externalUrl: c.collectionViewUrl || '',
                ref: c.collectionId ? 'ap:' + c.collectionId : '',
            };
        });

    const tracks = (songBody.results || [])
        .filter((r) => r.wrapperType === 'track' && fold(r.artistName) === fold(artistName))
        .map((t, idx) => {
            const year = t.releaseDate ? Number(String(t.releaseDate).slice(0, 4)) || 0 : 0;
            const createdAt = t.releaseDate ? Date.parse(t.releaseDate) || 0 : 0;
            return {
                title: t.trackName,
                artist: t.artistName || artistName,
                album: t.collectionName || '',
                cover: hiRes(t.artworkUrl100),
                durationMs: Number(t.trackTimeMillis) || 0,
                year,
                createdAt,
                isSingle: /\s-\s*Single$/i.test(String(t.collectionName || '')),
                popularity: 800 - idx * 20,
                externalUrl: t.trackViewUrl || '',
            };
        });

    return { tracks, releases, ...(partial ? { partial } : {}) };
}

/// The library's songs of an artist that are known without asking anything: the device's and the servers' read so far.
/// A library holds thousands of songs and few artists: each name is folded once.
const foldedNames = new Map();
function foldOnce(name) {
    let f = foldedNames.get(name);
    if (f === undefined) {
        if (foldedNames.size > 20000) foldedNames.clear();
        f = fold(name);
        foldedNames.set(name, f);
    }
    return f;
}
export function knownTracksOf(library, artistName) {
    const target = fold(artistName);
    if (!library || !target) return [];
    const all = [
        ...(typeof library.allLocalTracks === 'function' ? library.allLocalTracks() : []),
        ...(typeof library.knownServerTracks === 'function' ? library.knownServerTracks() : []),
    ];
    return all.filter((t) => foldOnce(t.artist) === target || foldOnce(t.albumArtist) === target);
}

const UPDATE_MS = 120; // the answers of a moment make one update

/// Gathers tracks & albums from local library, connected servers (Jellyfin, Subsonic, Uppwind),
/// and already-known Spotify / SoundCloud items in the library, plus public & account catalogs.
/// `onUpdate(catalog)`: what is known so far, at once with the library's albums and this device's copies of the public
/// catalogues, then as each service answers; the promise gives the whole. `lastfmData`: kaona.lastfmArtist's answer, or
/// a promise of it. `reading`: a promise kept once the library's albums of the artist are read: their songs join then
/// (one more `onUpdate`; the answer does not wait for them).
export async function fetchArtistCatalog({
    artistName,
    artistId = '',
    scUserId = '',
    library = null,
    kaona = null,
    lastfmData = null,
    fetchImpl = null,
    reading = null,
    onUpdate = null,
} = {}) {
    const doFetch = fetchImpl || (typeof fetch === 'function' ? (...a) => fetch(...a) : null);
    const targetFold = fold(artistName);
    const sources = {
        library: { tracks: [], releases: [] },
        soundcloud: { tracks: [], releases: [] },
        spotify: { tracks: [], releases: [] },
        deezer: { tracks: [], releases: [] },
        apple: { tracks: [], releases: [] },
        lastfm: { tracks: [], releases: [] },
        discogs: { tracks: [], releases: [] },
    };
    const offline = !!(library && library.offlineNow);
    const signedIn = !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
    let ended = false;
    let timer = 0;
    const tell = () => {
        if (!onUpdate || timer || ended) return;
        timer = setTimeout(() => { timer = 0; if (!ended) onUpdate(mergeArtistCatalog(artistName, sources)); }, UPDATE_MS);
    };

    // 1. Library (local + Jellyfin + Subsonic + Uppwind) + known SoundCloud / Spotify items
    let detectedScUserId = scUserId;
    if (library) {
        const libAlbums = (typeof library.albumsOfArtist === 'function' && artistId)
            ? library.albumsOfArtist(artistId)
            : (typeof library.albums === 'function' ? library.albums().filter((a) => fold(a.artist) === targetFold) : []);

        for (const a of libAlbums) {
            const plat = a.service === 'spotify' ? 'spotify' : a.service === 'soundcloud' ? 'soundcloud' : 'library';
            sources[plat].releases.push({
                albumId: a.id,
                title: a.title,
                artist: a.artist || artistName,
                cover: a.cover || '',
                year: a.year || 0,
                trackCount: a.trackCount || 0,
                recordType: (a.trackCount && a.trackCount <= 3) ? 'single' : 'album',
            });
        }
    }
    const known = { library: [], soundcloud: [], spotify: [] };
    const profile = []; // the songs of his SoundCloud profile
    const readKnown = () => {
        for (const k of Object.keys(known)) known[k] = [];
        for (const t of knownTracksOf(library, artistName)) {
            const plat = t.service === 'spotify' ? 'spotify' : t.service === 'soundcloud' ? 'soundcloud' : 'library';
            if (plat === 'soundcloud' && !detectedScUserId && (t.uploaderUrl || t.artistId)) detectedScUserId = String(t.uploaderUrl || t.artistId);
            known[plat].push({
                id: t.id,
                title: t.title,
                artist: t.artist || artistName,
                album: t.album || '',
                cover: t.cover || '',
                durationMs: t.durationMs || 0,
                year: t.year || 0,
                createdAt: t.createdAt || (t.year ? Date.UTC(t.year, 0, 1) : 0),
                popularity: (t.playCount || 0) * 100 + 500,
                trackObj: t,
            });
        }
        sources.library.tracks = known.library;
        sources.spotify.tracks = known.spotify;
        sources.soundcloud.tracks = [...known.soundcloud, ...profile];
    };
    readKnown();
    const kept = !offline && targetFold ? cachedPublic(targetFold) : {};
    if (kept.deezer) sources.deezer = kept.deezer;
    if (kept.apple) sources.apple = kept.apple;
    if (onUpdate) onUpdate(mergeArtistCatalog(artistName, sources));

    // 2. Every service at the same time.
    const soundcloud = async () => {
        // If we have a SoundCloud user id and library.soundcloudArtist is available, fetch their profile
        if (!detectedScUserId || !library || typeof library.soundcloudArtist !== 'function' || offline) return;
        const sc = await library.soundcloudArtist(detectedScUserId);
        if (!sc) return;
        for (const t of [...(sc.top || []), ...(sc.recent || []), ...(sc.tracks || [])]) {
            profile.push({
                id: t.id,
                title: t.title,
                artist: t.artist || sc.name || (sc.user && sc.user.name) || artistName,
                album: t.album || '',
                cover: t.cover || '',
                durationMs: t.durationMs || 0,
                createdAt: t.createdAt || 0,
                popularity: Number(t.playbackCount) || 400,
                trackObj: t,
            });
        }
        sources.soundcloud.tracks = [...known.soundcloud, ...profile];
        for (const pl of sc.playlists || []) {
            sources.soundcloud.releases.push({
                title: pl.title,
                artist: sc.name || (sc.user && sc.user.name) || artistName,
                cover: pl.cover || '',
                year: pl.year || 0,
                trackCount: (pl.tracks && pl.tracks.length) || 0,
                recordType: pl.kind || 'album',
                externalUrl: pl.permalinkUrl || '',
            });
        }
    };
    // Last.fm (passed in from fillArtistPage or fetched if signed in)
    const lastfm = async () => {
        let lf = await lastfmData;
        if (!lf && !lastfmData && signedIn && typeof kaona.lastfmArtist === 'function') {
            lf = await askOnce(`lastfm:${askedBy(kaona)}:${artistName}`, () => kaona.lastfmArtist(artistName)).promise;
        }
        const lfTracks = (lf && (lf.tracks || lf.topTracks)) || [];
        if (!Array.isArray(lfTracks)) return;
        for (let i = 0; i < lfTracks.length; i++) {
            const x = lfTracks[i];
            if (!x || !x.name) continue;
            sources.lastfm.tracks.push({
                title: x.name,
                artist: artistName,
                popularity: Number(x.listeners || x.playcount) || (900 - i * 25),
            });
        }
    };
    // Deezer + Apple Music / iTunes public catalog
    const publicOne = async (which) => {
        if (offline || !doFetch || !targetFold || kept[which] !== undefined) return;
        const got = await publicCatalog(which, artistName, doFetch);
        if (got) sources[which] = got;
    };
    const part = (p) => p.then(tell, () => {}); // a quota, no network: the others make the page
    const parts = [part(soundcloud()), part(lastfm()), part(publicOne('deezer')), part(publicOne('apple'))];

    // Discogs (via kaona.discogsSimilar if signed in), once a song of his is known.
    const discogs = async () => {
        if (offline || !signedIn || typeof kaona.discogsSimilar !== 'function') return;
        if (!sources.library.tracks.length) await Promise.all(parts);
        const seedTitle = (sources.library.tracks[0] || sources.deezer.tracks[0] || sources.lastfm.tracks[0] || {}).title;
        if (!seedTitle) return;
        const dg = await askOnce(`discogs:${askedBy(kaona)}:${targetFold}`, () => kaona.discogsSimilar({ artist: artistName, title: seedTitle })).promise;
        if (dg && dg.seed && dg.seed.release) {
            sources.discogs.releases.push({
                title: dg.seed.release,
                artist: artistName,
                year: Number(dg.seed.year) || 0,
                recordType: 'album',
            });
        }
        for (const s of (dg && dg.songs) || []) {
            if (fold(s.artist) === targetFold) {
                sources.discogs.tracks.push({
                    title: s.title,
                    artist: s.artist || artistName,
                    album: s.label || '',
                    year: Number(s.year) || 0,
                    popularity: 350,
                });
            }
        }
    };
    if (reading && onUpdate) reading.then(() => { readKnown(); if (!timer) onUpdate(mergeArtistCatalog(artistName, sources)); }, () => {});
    await Promise.all([...parts, part(discogs())]);
    ended = true;
    clearTimeout(timer);
    return mergeArtistCatalog(artistName, sources);
}

const PLATFORM_LABELS = () => ({
    all: tr('views.artistCatalog.platformAll'),
    library: tr('views.artistCatalog.platformLibrary'),
    soundcloud: 'SoundCloud',
    spotify: 'Spotify',
    deezer: 'Deezer',
    apple: 'Apple Music',
    lastfm: 'Last.fm',
    discogs: 'Discogs',
});

// The tab he opened, for the artist on screen: the page drawn again by the library shows it still.
let openedTab = { artist: '', tab: '' };

/// Renders the multi-platform catalog UI inside an artist page container.
/// The element's `update(catalog, { withPopular, loading })` shows a fuller catalogue in place: the tab stays, and the
/// cards already there are the same elements (no cover loaded twice, no focus lost).
export function renderArtistCatalogSection({
    catalog: first,
    library,
    player,
    toast,
    go,
    trackRows,
    art,
    // The artist page shows its popular songs above (Lucas, 18 Nov.: « populaire, c'est déjà affiché juste au
    // dessus »): then no « Populaires » tab, the albums first.
    withPopular = true,
    // Services still to answer: said beside the title.
    loading = false,
}) {
    const itemsOf = (c) => (c ? c.popular.length + c.albums.length + c.singles.tracks.length + c.singles.releases.length + c.remixes.length + c.remixReleases.length : 0);
    if (!itemsOf(first)) return null;

    let catalog = first;
    let chosen = openedTab.artist === catalog.artistFold ? openedTab.tab : '';
    let activeTab = '';
    let settled = false; // every service has answered

    function toPlayableTrack(entry) {
        if (entry.trackObj) return entry.trackObj;
        if (entry.id && library && typeof library.getTrackSync === 'function') {
            const found = library.getTrackSync(entry.id);
            if (found) return found;
        }
        if (library && typeof library.namedTrack === 'function') {
            return library.namedTrack({
                title: entry.title,
                artist: entry.artist,
                album: entry.album,
                cover: entry.cover,
                durationMs: entry.durationMs,
            });
        }
        return {
            id: entry.id || `cat:${entry.key}`,
            title: entry.title,
            artist: entry.artist,
            album: entry.album,
            cover: entry.cover,
            durationMs: entry.durationMs,
        };
    }

    const labels = PLATFORM_LABELS();
    const badgesOf = (platforms = []) => platforms.map((p) => h('span', { class: `artist-cat__badge artist-cat__badge--${p}`, title: labels[p] || p }, labels[p] || p));

    // ----- The releases: a card per release, kept from one update to the next -----
    const cards = new Map(); // release key -> { el, set(release) }
    function releaseCard(first) {
        let r = first;
        const open = () => {
            // Its page (18 Nov.): the library's album, else the release read on Deezer or Apple Music.
            if (r.albumId && go) go('/album/' + encodeURIComponent(r.albumId));
            else if (r.ref && go) go('/release/' + encodeURIComponent(r.ref));
            else if (go) go('/search?q=' + encodeURIComponent(`${r.artist} ${r.title}`));
        };
        const title = h('div', { class: 'card__title' });
        const sub = h('div', { class: 'card__sub' });
        const badges = h('span', { class: 'artist-cat__badges' });
        const el = h('div', {
            class: 'card artist-cat__card', tabIndex: 0, role: 'button', onclick: open,
            onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); open(); } },
        }, title, sub, badges);
        let cover = null;
        let shown = '';
        const set = (next) => {
            r = next;
            if (cover === null || cover !== r.cover) {
                cover = r.cover;
                const pic = art ? art(cover, { cls: 'card__art', alt: r.title }) : h('div', { class: 'card__art' });
                if (el.firstChild === title) el.prepend(pic); else el.firstChild.replaceWith(pic);
            }
            const text = [r.year ? String(r.year) : '', r.kind === 'ep' ? 'EP' : r.kind === 'single' ? 'Single' : ''].filter(Boolean).join(' · ') || r.artist;
            const now = [r.title, text, ...r.platforms].join('\n');
            if (now === shown) return;
            shown = now;
            title.textContent = r.title;
            sub.textContent = text;
            badges.replaceChildren(...badgesOf(r.platforms));
        };
        set(first);
        return { el, set };
    }
    const grids = { albums: h('div', { class: 'grid artist-cat__grid' }), singles: h('div', { class: 'grid artist-cat__grid' }), remixes: h('div', { class: 'grid artist-cat__grid' }) };
    function fillGrid(grid, releases) {
        const wanted = releases.map((r) => {
            let c = cards.get(r.key);
            if (c) c.set(r); else { c = releaseCard(r); cards.set(r.key, c); }
            return c.el;
        });
        const keep = new Set(wanted);
        for (const el of [...grid.children]) if (!keep.has(el)) el.remove();
        // Only what is new or out of place is put in: a card that does not move keeps the focus.
        wanted.forEach((el, i) => { if (grid.children[i] !== el) grid.insertBefore(el, grid.children[i] || null); });
        return grid;
    }

    // ----- The songs: drawn again only when the list is another one -----
    const lists = new Map(); // tab -> { sig, el }
    function trackList(entries, ctxKey) {
        const sig = entries.map((e) => [e.key, e.id, e.cover, e.album, ...e.platforms].join('|')).join('\n');
        const had = lists.get(ctxKey);
        if (had && had.sig === sig) return had.el;
        const el = renderTrackList(entries, ctxKey);
        lists.set(ctxKey, { sig, el });
        return el;
    }
    function renderTrackList(entries, ctxKey) {
        const tracks = entries.map(toPlayableTrack).filter(Boolean);
        if (trackRows && library && player) {
            return trackRows({
                tracks,
                ctx: { key: `artist-cat:${ctxKey}:${catalog.artistFold}`, title: catalog.artist },
                library,
                player,
                toast,
                covers: true,
                onPlay: (t, idx) => {
                    const ids = tracks.map((x) => {
                        if (library.armNamed) library.armNamed(x.id);
                        return x.id;
                    });
                    player.playTracks(ids, idx, `artist-cat:${ctxKey}:${catalog.artistFold}`, catalog.artist);
                },
            });
        }
        return h('div', { class: 'artist-cat__list' }, entries.map((e) => h('div', { class: 'artist-cat__row' },
            h('span', { class: 'artist-cat__row-title' }, e.title),
            h('span', { class: 'artist-cat__badges' }, badgesOf(e.platforms)))));
    }

    // ----- The tabs: the same buttons all along, their counts follow -----
    const tabs = [
        ['popular', tr('views.artistCatalog.tabPopular'), () => catalog.popular.length],
        ['albums', tr('views.artistCatalog.tabAlbums'), () => catalog.albums.length],
        ['singles', tr('views.artistCatalog.tabSingles'), () => catalog.singles.releases.length + catalog.singles.tracks.length],
        ['remixes', tr('views.artistCatalog.tabRemixes'), () => catalog.remixReleases.length + catalog.remixes.length],
    ].map(([key, label, count]) => {
        const n = h('small', { class: 'artist-cat__count' });
        const el = h('button', {
            type: 'button', role: 'tab', class: 'artist-cat__tab',
            onclick: () => { chosen = key; openedTab = { artist: catalog.artistFold, tab: key }; paint(); },
        }, label, n);
        return { key, el, n, count };
    });

    const body = h('div', { class: 'artist-cat__body' });
    // Said beside the title while a service has still to answer.
    const wait = h('small', { class: 'artist-cat__wait muted', role: 'status' });
    const wrap = h('div', { class: 'section artist-cat' },
        // No platform chips beside « Discographie »: the cards say where they are.
        h('div', { class: 'section__head artist-cat__head' }, h('h2', { class: 'section__title' }, tr('views.artistCatalog.title')), wait),
        h('div', { class: 'artist-cat__tabs', role: 'tablist' }, tabs.map((x) => x.el)),
        body);

    const nothing = () => h('p', { class: 'muted' }, tr('views.artistCatalog.emptySection'));
    function paint() {
        const count = Object.fromEntries(tabs.map((x) => [x.key, x.count()]));
        const usable = (k) => k && (k !== 'popular' || withPopular);
        // Once every service has answered, the tab on screen never changes by itself; before, it is the first one
        // that has something.
        if (usable(chosen)) activeTab = chosen;
        else if (!settled || !usable(activeTab) || !count[activeTab]) activeTab = ['popular', 'albums', 'singles', 'remixes'].find((k) => usable(k) && count[k]) || 'albums';
        for (const x of tabs) {
            x.el.hidden = x.key === 'popular' && !withPopular;
            x.el.classList.toggle('is-on', x.key === activeTab);
            x.el.setAttribute('aria-selected', String(x.key === activeTab));
            x.n.hidden = !count[x.key];
            x.n.textContent = String(count[x.key]);
        }
        settled = !loading;
        wait.hidden = !loading;
        wait.textContent = loading ? tr('views.artistCatalog.loading') : '';
        const [releases, songs] = { popular: [[], catalog.popular], albums: [catalog.albums, []], singles: [catalog.singles.releases, catalog.singles.tracks], remixes: [catalog.remixReleases, catalog.remixes] }[activeTab];
        const parts = !count[activeTab] ? [nothing()]
            : [releases.length ? fillGrid(grids[activeTab], releases) : null, songs.length ? trackList(songs, activeTab) : null].filter(Boolean);
        if (parts.length !== body.children.length || parts.some((el, i) => body.children[i] !== el)) body.replaceChildren(...parts);
    }

    wrap.update = (next, more = {}) => {
        if (next && itemsOf(next)) catalog = next;
        if ('withPopular' in more) withPopular = more.withPopular;
        if ('loading' in more) loading = more.loading;
        paint();
    };
    paint();
    return wrap;
}
