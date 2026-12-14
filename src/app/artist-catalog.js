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

const normTitle = (s) => fold(String(s || '')
    .replace(/\s*[\[(][^\]\)]*(remaster|explicit|official|audio|video|lyrics|hd|hq)[^\]\)]*[\])]/gi, ''));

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

    return {
        artist: artistName,
        artistFold: targetFold,
        platforms: CATALOG_PLATFORMS.filter((p) => activePlatforms.has(p)),
        popular,
        albums,
        singles: { releases: singleReleases, tracks: singleTracks },
        remixes,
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
function writeCache(key, data) {
    const c = readCache();
    c[key] = { at: Date.now(), data };
    const keys = Object.keys(c);
    if (keys.length > MAX_CACHED_ARTISTS) {
        keys.sort((a, b) => (c[a].at || 0) - (c[b].at || 0));
        for (const k of keys.slice(0, keys.length - MAX_CACHED_ARTISTS)) delete c[k];
    }
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(CACHE_KEY, JSON.stringify(c));
    } catch { /* private mode or quota */ }
}

async function fetchDeezerArtistCatalog(artistName, doFetch) {
    const q = encodeURIComponent(artistName);
    const searchRes = await doFetch(`https://api.deezer.com/search/artist?limit=8&q=${q}`, { headers: { Accept: 'application/json' } });
    if (!searchRes.ok) return null;
    const searchBody = await searchRes.json();
    const match = (searchBody.data || [])
        .filter((a) => fold(a.name) === fold(artistName))
        .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0))[0];
    if (!match || !match.id) return null;

    const [topRes, albRes] = await Promise.all([
        doFetch(`https://api.deezer.com/artist/${match.id}/top?limit=15`, { headers: { Accept: 'application/json' } }).catch(() => null),
        doFetch(`https://api.deezer.com/artist/${match.id}/albums?limit=30`, { headers: { Accept: 'application/json' } }).catch(() => null),
    ]);
    const topBody = topRes && topRes.ok ? await topRes.json().catch(() => ({})) : {};
    const albBody = albRes && albRes.ok ? await albRes.json().catch(() => ({})) : {};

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

    return { tracks, releases };
}

async function fetchAppleArtistCatalog(artistName, doFetch) {
    const q = encodeURIComponent(artistName);
    const searchRes = await doFetch(`https://itunes.apple.com/search?term=${q}&entity=musicArtist&limit=5`, { headers: { Accept: 'application/json' } });
    if (!searchRes.ok) return null;
    const searchBody = await searchRes.json();
    const match = (searchBody.results || []).find((a) => fold(a.artistName) === fold(artistName)) || (searchBody.results || [])[0];
    if (!match || !match.artistId) return null;

    const [albRes, songRes] = await Promise.all([
        doFetch(`https://itunes.apple.com/lookup?id=${match.artistId}&entity=album&limit=30`, { headers: { Accept: 'application/json' } }).catch(() => null),
        doFetch(`https://itunes.apple.com/lookup?id=${match.artistId}&entity=song&limit=25`, { headers: { Accept: 'application/json' } }).catch(() => null),
    ]);
    const albBody = albRes && albRes.ok ? await albRes.json().catch(() => ({})) : {};
    const songBody = songRes && songRes.ok ? await songRes.json().catch(() => ({})) : {};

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

    return { tracks, releases };
}

/// Gathers tracks & albums from local library, connected servers (Jellyfin, Subsonic, Uppwind),
/// and already-known Spotify / SoundCloud items in the library, plus public & account catalogs.
export async function fetchArtistCatalog({
    artistName,
    artistId = '',
    scUserId = '',
    library = null,
    kaona = null,
    lastfmData = null,
    fetchImpl = null,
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

        const knownTracks = [
            ...(typeof library.allLocalTracks === 'function' ? library.allLocalTracks() : []),
            ...(typeof library.knownServerTracks === 'function' ? library.knownServerTracks() : []),
        ];
        for (const t of knownTracks) {
            if (fold(t.artist) !== targetFold && fold(t.albumArtist) !== targetFold) continue;
            const plat = t.service === 'spotify' ? 'spotify' : t.service === 'soundcloud' ? 'soundcloud' : 'library';
            if (plat === 'soundcloud' && !detectedScUserId && (t.uploaderUrl || t.artistId)) detectedScUserId = String(t.uploaderUrl || t.artistId);
            sources[plat].tracks.push({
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

        // If we have a SoundCloud user id and library.soundcloudArtist is available, fetch their profile
        if (detectedScUserId && typeof library.soundcloudArtist === 'function' && !library.offlineNow) {
            try {
                const sc = await library.soundcloudArtist(detectedScUserId);
                if (sc) {
                    const scList = [...(sc.top || []), ...(sc.recent || []), ...(sc.tracks || [])];
                    for (const t of scList) {
                        sources.soundcloud.tracks.push({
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
                }
            } catch { /* quota or offline */ }
        }
    }

    // 2. Last.fm (passed in from fillArtistPage or fetched if signed in)
    let lf = lastfmData;
    if (!lf && kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn() && typeof kaona.lastfmArtist === 'function') {
        try { lf = await kaona.lastfmArtist(artistName); } catch { lf = null; }
    }
    const lfTracks = (lf && (lf.tracks || lf.topTracks)) || [];
    if (Array.isArray(lfTracks)) {
        for (let i = 0; i < lfTracks.length; i++) {
            const x = lfTracks[i];
            if (!x || !x.name) continue;
            sources.lastfm.tracks.push({
                title: x.name,
                artist: artistName,
                popularity: Number(x.listeners || x.playcount) || (900 - i * 25),
            });
        }
    }

    // 3. Cached or fresh Deezer + Apple Music / iTunes public catalog
    const offline = library && library.offlineNow;
    if (!offline && doFetch && targetFold) {
        const cached = readCache()[targetFold];
        if (cached && Date.now() - cached.at < CACHE_TTL_MS && cached.data) {
            if (cached.data.deezer) sources.deezer = cached.data.deezer;
            if (cached.data.apple) sources.apple = cached.data.apple;
        } else {
            const [dz, ap] = await Promise.all([
                fetchDeezerArtistCatalog(artistName, doFetch).catch(() => null),
                fetchAppleArtistCatalog(artistName, doFetch).catch(() => null),
            ]);
            if (dz) sources.deezer = dz;
            if (ap) sources.apple = ap;
            if (dz || ap) writeCache(targetFold, { deezer: dz, apple: ap });
        }
    }

    // 4. Discogs (via kaona.discogsSimilar if signed in and a seed song is known)
    if (!offline && kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn() && typeof kaona.discogsSimilar === 'function') {
        const seedTitle = (sources.library.tracks[0] || sources.deezer.tracks[0] || sources.lastfm.tracks[0] || {}).title;
        if (seedTitle) {
            try {
                const dg = await kaona.discogsSimilar({ artist: artistName, title: seedTitle });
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
            } catch { /* discogs not configured or offline */ }
        }
    }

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

/// Renders the multi-platform catalog UI inside an artist page container.
export function renderArtistCatalogSection({
    catalog,
    library,
    player,
    toast,
    go,
    trackRows,
    art,
    // The artist page shows its popular songs above (Lucas, 18 Nov.: « populaire, c'est déjà affiché juste au
    // dessus »): then no « Populaires » tab, the albums first.
    withPopular = true,
}) {
    if (!catalog) return null;
    const totalItems = catalog.popular.length + catalog.albums.length + catalog.singles.tracks.length + catalog.remixes.length;
    if (!totalItems) return null;

    let activePlatform = 'all';
    let activeTab = withPopular ? 'popular'
        : catalog.albums.length ? 'albums' : (catalog.singles.releases.length || catalog.singles.tracks.length) ? 'singles' : catalog.remixes.length ? 'remixes' : 'popular';
    const wrap = h('div', { class: 'section artist-cat' });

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

    function filterByPlatform(list) {
        if (activePlatform === 'all') return list;
        return list.filter((it) => it.platforms && it.platforms.includes(activePlatform));
    }

    function platformBadges(platforms = []) {
        const labels = PLATFORM_LABELS();
        return h('span', { class: 'artist-cat__badges' },
            platforms.map((p) => h('span', { class: `artist-cat__badge artist-cat__badge--${p}`, title: labels[p] || p }, labels[p] || p)));
    }

    function renderReleaseGrid(releases) {
        if (!releases.length) return h('p', { class: 'muted' }, tr('views.artistCatalog.emptySection'));
        return h('div', { class: 'grid artist-cat__grid' }, releases.map((r) => {
            const subParts = [];
            if (r.year) subParts.push(String(r.year));
            if (r.kind === 'ep') subParts.push('EP');
            else if (r.kind === 'single') subParts.push('Single');
            return h('div', {
                class: 'card artist-cat__card',
                tabIndex: 0,
                role: 'button',
                onclick: () => {
                    // Its page (18 Nov.): the library's album, else the release read on Deezer or Apple Music.
                    if (r.albumId && go) go('/album/' + encodeURIComponent(r.albumId));
                    else if (r.ref && go) go('/release/' + encodeURIComponent(r.ref));
                    else if (go) go('/search?q=' + encodeURIComponent(`${r.artist} ${r.title}`));
                },
            },
            art ? art(r.cover, { cls: 'card__art', alt: r.title }) : h('div', { class: 'card__art' }),
            h('div', { class: 'card__title' }, r.title),
            h('div', { class: 'card__sub' }, subParts.join(' · ') || r.artist),
            platformBadges(r.platforms));
        }));
    }

    function renderTrackList(entries, ctxKey) {
        if (!entries.length) return h('p', { class: 'muted' }, tr('views.artistCatalog.emptySection'));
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
            platformBadges(e.platforms))));
    }

    function paint() {
        const labels = PLATFORM_LABELS();
        const popList = filterByPlatform(catalog.popular);
        const albList = filterByPlatform(catalog.albums);
        const sngTracks = filterByPlatform(catalog.singles.tracks);
        const sngRels = filterByPlatform(catalog.singles.releases);
        const rmxList = filterByPlatform(catalog.remixes);

        const tabs = [
            ...(withPopular ? [['popular', tr('views.artistCatalog.tabPopular'), popList.length]] : []),
            ['albums', tr('views.artistCatalog.tabAlbums'), albList.length],
            ['singles', tr('views.artistCatalog.tabSingles'), sngRels.length + sngTracks.length],
            ['remixes', tr('views.artistCatalog.tabRemixes'), rmxList.length],
        ];



        const tabBar = h('div', { class: 'artist-cat__tabs', role: 'tablist' },
            tabs.map(([k, label, count]) => h('button', {
                type: 'button',
                role: 'tab',
                class: 'artist-cat__tab' + (activeTab === k ? ' is-on' : ''),
                'aria-selected': String(activeTab === k),
                onclick: () => { activeTab = k; paint(); },
            }, label, count ? h('small', { class: 'artist-cat__count' }, String(count)) : null)));

        let body = null;
        if (activeTab === 'popular') {
            body = renderTrackList(popList, 'popular');
        } else if (activeTab === 'albums') {
            body = renderReleaseGrid(albList);
        } else if (activeTab === 'singles') {
            body = h('div', { class: 'artist-cat__singles' },
                sngRels.length ? renderReleaseGrid(sngRels) : null,
                sngTracks.length ? renderTrackList(sngTracks, 'singles') : null,
                (!sngRels.length && !sngTracks.length) ? h('p', { class: 'muted' }, tr('views.artistCatalog.emptySection')) : null);
        } else if (activeTab === 'remixes') {
            body = renderTrackList(rmxList, 'remixes');
        }

        wrap.replaceChildren(
            // No platform chips beside « Discographie » any more (Lucas, 18 Nov.): the cards say where they are.
            h('div', { class: 'section__head artist-cat__head' },
                h('h2', { class: 'section__title' }, tr('views.artistCatalog.title'))),
            tabBar,
            body);
    }

    paint();
    return wrap;
}
