// The library: local tracks (from the scanner, kept in the on-device db),
// Subsonic servers (albums listed at start, tracks fetched per album), likes,
// the play log. It answers the player through playerTrack()/playerTrackSync()
// and tells the UI when something changes through onChange().

import { keptOrder, lovedIndex } from './loved-place.js';
import { createSubsonic, credentialsFor, normalizeUrl, randomSalt } from '../sources/subsonic.js';
import { createJellyfin, probeJellyfin, probeEmby, normalizeJellyfinUrl, quickConnectEnabled, quickConnectState, startQuickConnect, quickConnectApproved, finishQuickConnect, signOutJellyfin } from '../sources/jellyfin.js';
import { createPlex, normalizePlexUrl, startPlexSignIn, pollPlexSignIn, plexServers, plexAccountName } from '../sources/plex.js';
import { cleanQuickConnectArgs, HIDDEN_CHARS } from '../kaona-client/index.js';
import { createUppwindCatalog, normalizeUppwindUrl, parseArtists, UPPWIND_DEFAULT_ARTISTS } from '../sources/uppwind.js';
import { createSoundCloud, LIKES_ALBUM_ID, soundcloudBlocked, soundcloudUsage } from '../sources/soundcloud.js';
import { createSpotify, spotifyBlocked, spotifyPausedUntil, LIKED_ID as SPOTIFY_LIKED_ID } from '../sources/spotify.js';
import { findDuplicates } from './duplicates.js';
import { runSpotifyDedupe, resumeSpotifyDedupe, storageJournals } from './spotify-dedupe.js';
import { cleanForScrobble } from './scrobble-clean.js';
import { STREAM_PREFIX } from '../hosts/stream-element.js';
import { qualityFields } from './track-info.js';
import { hash } from './dom.js';
import { localIdFor, planMoves, rewriteStorage, DOCS_KEY } from './local-ids.js';
import { mergePlaylists } from './playlist-merge.js';
import { note as journal } from './journal.js';
import { deezerTurn } from './artist-photos.js';
import { rankAlternatives, rankVideos, titleKey, uploadKeys, cleanTitle, normalizeTitle, fold as foldName } from './match.js';
import { createYouTubeSearch, videoTrack } from '../sources/youtube.js';
import { clockRef } from './silent-clock.js';
import { createCoverFinder } from '../sources/coverart.js';
import { EDITS_KEY as ALBUM_EDITS_KEY, COVERS_KEY as ALBUM_COVERS_KEY, UNKNOWN_ARTIST, readEdits, editFrom, editedAlbum, editedTrack } from './album-edits.js';
import { serverCreditsOf } from './credits.js';
import { createLyricsFinder, fromText } from '../sources/lyrics.js';
import { computeStats, listeningReport } from './stats.js';
import { parseSearchQuery, filterSearchResults, matchesTrackFilter } from './search-filters.js';
import { parseGainDb } from './audio-bus.js';
import { createStreamQuality } from './stream-quality.js';
import { exportableServer } from './data-export.js';
import { localChanged } from './prefs-bus.js';
import { createPortableKeys } from './portable-keys.js';
import { breathe, pacer } from './breathe.js';
import { likeSnapshot } from './social-a-core.js';
import { accountCover } from './share-card.js';
// `t` names a track all through this file: the texts' function goes by `tr`.
import { t as tr } from './i18n.js';
import { addressMoved } from '../sources/answering.js';
import { purgeSpotifyDevice, SPOTIFY_STRICT_CACHE_MS } from './spotify-purge.js';
import { forgetJournal } from './journal.js';
import { spotifyItemUrl } from './spotify-brand.js';
import { setStrictRule } from './spotify-strict.js';

// What the player gets as the stream of a track whose URL is asked for at play
// time; the host's audio element resolves it (src/hosts/stream-element.js).
export { STREAM_PREFIX };

const norm = (s) => String(s || '').trim().toLowerCase();
// « Various Artists » in every spelling the tags use: one artist.
const VARIOUS = /^(various( artists?)?|varios( artistas)?|vari[ée]s|artistes? (vari[ée]s|divers)|v\.? ?a\.?|compilation)$/i;
export const isVariousArtists = (name) => VARIOUS.test(String(name || '').trim());
const artistName = (name) => (isVariousArtists(name) ? 'Various Artists' : name);
// One collator for every sort: `a.localeCompare(b, 'fr', options)` gives the same order, but
// WebKit makes a new ICU collator at each such call (thousands per sort of the albums).
const collator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function' ? new Intl.Collator('fr', { sensitivity: 'base', numeric: true }) : null;
const compare = collator
    ? (a, b) => collator.compare(String(a || ''), String(b || ''))
    : (a, b) => String(a || '').localeCompare(String(b || ''), 'fr', { sensitivity: 'base', numeric: true });
/// The key of a song known by name (matchNamed's, and the id of its ghost:
/// namedId): the artist as written, the title without its noise (« (Remastered
/// 2011) », « feat. X », accents, case). Not recommend.js's nameKey, which
/// keeps the first artist only and folds it.
export const namedKey = (it) => `${norm(it && it.artist)}|${titleKey({ title: it && it.title }) || norm(it && it.title)}`;
export const namedId = (it) => 'named:' + hash(namedKey(it));
// The pace of the searches in Spotify's catalogue (searchSpotify): a burst, and the 10 minutes.
export const SPOTIFY_SEARCH_BURST = 6;
export const SPOTIFY_SEARCH_BURST_MS = 30000;
export const SPOTIFY_SEARCH_PER_WINDOW = 30;
export const SPOTIFY_SEARCH_WINDOW_MS = 10 * 60000;
const trackSort = (a, b) => ((a.discNo || 1) - (b.discNo || 1)) || ((a.trackNo || 0) - (b.trackNo || 0)) || compare(a.title, b.title);

// A Jellyfin in Docker names itself after its container, a 12-character hex
// id ("0123456789ab"): it is called after its kind instead (« Jellyfin »),
// and a server with no name after its address.
const KIND_NAMES = { jellyfin: 'Jellyfin', emby: 'Emby', plex: 'Plex', subsonic: 'Subsonic', uppwind: 'Catalogue Uppwind' };
export function niceServerName(name, url, kind) {
    const n = String(name || '').trim();
    if (n && !/^[0-9a-f]{12}$/i.test(n)) return n;
    if (KIND_NAMES[kind]) return KIND_NAMES[kind];
    let host = '';
    try { host = new URL(url).hostname.split('.')[0]; } catch { /* no address */ }
    if (host && !/^\d+$/.test(host) && !/^[0-9a-f]{12}$/i.test(host)) return host;
    return n || 'Serveur';
}
const named = (list) => list.map((sv) => ({ ...sv, name: niceServerName(sv.name, sv.url, sv.kind) }));

// Inside Kaolu Player (frame-boot.js marks the page): its Jellyfin servers are
// shared with Kaona Video, and their music is off until asked for.
const inKaonaPlayer = () => typeof document !== 'undefined' && !!document.documentElement && !!document.documentElement.dataset && document.documentElement.dataset.inPlayer === '1';

/// An order (ids) with `ids` put at its head, in their order, each once, the others' places kept (Lucas, 25 Nov.:
/// a new playlist goes first, « là-haut plutôt que là-bas »). Compared as strings (a source's ids may be numbers).
export function orderWithFirst(order, ids, max = 2000) {
    const add = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((id) => id != null && id !== ''))];
    const keys = new Set(add.map(String));
    return [...add, ...(Array.isArray(order) ? order : []).filter((x) => !keys.has(String(x)))].slice(0, max);
}

export function createLibrary({ db, platform, kaona, storage = (typeof localStorage !== 'undefined' ? localStorage : null), jellyfinMusic = !inKaonaPlayer(), downDelay = { first: 30000, most: 5 * 60000 } }) {
    const quality = createStreamQuality({ db, platform }); // stream and download caps
    const local = new Map();          // id -> local track
    const subTracks = new Map();      // id -> server track
    const subAlbums = new Map();      // serverId -> album[]
    const subPlaylists = new Map();   // serverId -> playlist[] (the server's own)
    const subFolders = new Map();     // serverId -> playlist[] (Jellyfin's folders of a playlist, not albums)
    const folderAlbumIds = new Set(); // `${serverId}:${id}` of those folders
    const albumTrackIds = new Map();  // albumId -> [trackId]
    const clients = new Map();        // serverId -> subsonic client
    const durations = new Map();      // id -> ms learnt from the audio element
    const listeners = new Set();
    // The sorted albums and artists kept between calls (albums() below): one more at each change
    // of what they are made of.
    let albumsVer = 0;
    let albumsMemo = null;            // { ver, list, byId }
    let artistsMemo = null;           // { ver, list, byId }
    const albumsChanged = () => { albumsVer += 1; };
    let folders = [];
    let servers = [];
    let likes = new Set();
    // Songs unliked in Kaona that a platform's list may still hold for a while
    // (its copy kept on the device, Spotify's cache): they stay off the hearts
    // and « Titres likés » (Lucas, 6 nov.: « le morceau disparaît… mais finit par revenir »).
    const UNLIKED_KEY = 'likes:unliked';
    const UNLIKED_TTL_MS = 30 * 24 * 3600 * 1000;
    let unliked = new Map();
    // The latest word on each song's heart the Kaolu Account does not have yet: { liked, going (its first request) },
    // sent again by sendLikes().
    const UNSENT_KEY = 'likes:unsent';
    let unsent = new Map();
    let scanning = null;              // { folder, scanned, total } | null
    let accountSources = [];          // the sources kept on the Kaolu Account, with a `local` flag
    // The fallback (see "Fallback" below).
    const downServers = new Set();    // serverId of the servers that did not answer
    const failed = new Set();         // track ids that refused to play in this session
    const failedAtSpotify = new Set(); // their ids at Spotify: another row of the same Spotify song is refused too
    const searched = new Set();       // unplayable ids already searched for, in vain
    const ytTracks = new Map();       // 'yt:<videoId>' -> YouTube video as a track
    let choices = {};                 // trackId -> { id, auto, snapshot, refused, none, at }
    let fallbackOn = true;            // the "other sources" fallback (setting fallback:sources)
    let preferFormat = 'auto';        // 'lossless' or 'lossy': the twin of that kind on a server plays instead (fallback:format)
    let ytOn = false;                 // the YouTube fallback (setting youtube:enabled)

    const emit = (what, detail) => {
        for (const fn of listeners) {
            try { fn(what, detail); } catch (e) { console.error(e); }
        }
    };
    const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

    // Ids. Local ids derive from the path so a rescan keeps play counts; the
    // artist id derives from the name so the same artist merges across sources.
    // On the iPhone the path hashed is a logical one (root key + path under the
    // root, local-ids.js): `idRoots`, null everywhere else (see syncRoots below).
    let idRoots = null;
    const localTrackId = (path) => localIdFor(path, idRoots);
    const artistId = (name) => 'artist:' + hash(norm(artistName(name)) || 'unknown');
    const localAlbumId = (artistName, albumName) => 'album:local:' + hash(norm(artistName) + '|' + norm(albumName));
    const subAlbumId = (serverId, id) => `album:sub:${serverId}:${id}`;
    const subTrackId = (serverId, id) => `sub:${serverId}:${id}`;

    function parseId(id) {
        const s = String(id || '');
        if (s.startsWith('sub:')) {
            const rest = s.slice(4);
            const i = rest.indexOf(':');
            return { kind: 'sub', serverId: liveRow(rest.slice(0, i)), songId: rest.slice(i + 1) };
        }
        if (s.startsWith('local:')) return { kind: 'local' };
        return { kind: 'unknown' };
    }

    // ----- A service linked again --------------------------------------------
    // Spotify and SoundCloud name a song the same way for everyone, but the row of the service is a new one each
    // time it is added. What the device keeps (playlists, queue, hearts, choices) names its songs by the row of
    // then: a row that is gone stands for the service's row of today. The ids kept stay as they are.
    const GONE_ROWS = 'sources:gone-rows';
    const ROW_KINDS = ['spotify', 'soundcloud'];
    let goneRows = {}; // the id of a row that is gone -> its service
    let goneRowsTimer = null;
    // Its songs as they were when the service left, for the lists still on show (this session only).
    const leftSongs = new Map();
    function liveRow(rowId) {
        const kind = goneRows[rowId];
        if (!kind || servers.some((s) => s.id === rowId)) return rowId;
        const row = servers.find((s) => s.kind === kind);
        return row ? row.id : rowId;
    }
    const formerRow = (id) => { const m = /^sub:([^:]+):/.exec(String(id || '')); return !!m && !!goneRows[m[1]]; };
    function saveGoneRows() {
        clearTimeout(goneRowsTimer);
        goneRowsTimer = setTimeout(() => db.settings.set(GONE_ROWS, goneRows).catch(() => {}), 500);
        if (goneRowsTimer && goneRowsTimer.unref) goneRowsTimer.unref();
    }
    function rememberRow(rowId, kind) {
        if (!rowId || !ROW_KINDS.includes(kind) || goneRows[rowId] === kind) return;
        goneRows[rowId] = kind;
        saveGoneRows();
    }
    /// The snapshot kept with a song says which service its row was, for a row gone before this was written down.
    function learnRow(id, snapshot) {
        const m = /^sub:(c[^:]*):./.exec(String(id || ''));
        if (m && snapshot && !goneRows[m[1]] && !servers.some((s) => s.id === m[1])) rememberRow(m[1], snapshot.service);
    }
    /// The songs kept from before play from the row that has just come.
    function backToService(kind) {
        for (const [id, it] of [...ghostItems]) {
            const p = parseId(id);
            if (p.kind !== 'sub' || !it.snapshot || it.snapshot.service !== kind || !serverById(p.serverId)) continue;
            ghosts.delete(id);
            ghostItems.delete(id);
            itemTrack(it);
        }
        for (const [id, t] of [...leftSongs]) {
            if (t.service !== kind) continue;
            leftSongs.delete(id);
            itemTrack({ trackId: id, snapshot: t });
        }
        if (likedMemo) likedMemo.at = 0;
        changed();
    }

    function fromScanned(t) {
        return {
            id: localTrackId(t.path),
            path: t.path,
            title: t.title || 'Sans titre',
            artist: t.artist || 'Artiste inconnu',
            album: t.album || null,
            albumArtist: t.albumArtist || null,
            trackNo: t.trackNo ?? null,
            discNo: t.discNo ?? null,
            year: t.year ?? null,
            genre: t.genre ?? null,
            durationMs: t.durationMs || 0,
            artworkPath: t.artworkPath || null,
            lyrics: t.lyrics || null,
            gainDb: parseGainDb(t.replayGain),
            folder: t.folder,
            fileSize: t.fileSize ?? null,
            modifiedMs: t.modifiedMs ?? null,
            // What the file holds (scan.rs): the quality badge.
            ...qualityFields(t),
            source: 'local',
        };
    }

    // A format this device's player does not read (the iPhone: Ogg, WMA, APE):
    // listed, marked, never played as it is.
    const cannotPlayFile = typeof platform.cannotPlayFile === 'function' ? platform.cannotPlayFile : null;
    const unreadByFolder = new Map(); // folder -> { n, formats }: its songs this device does not read

    function decorateLocal(t) {
        t.source = 'local';
        if (cannotPlayFile && cannotPlayFile(t.path)) t.access = 'blocked';
        if (t.lossless == null) Object.assign(t, qualityFields(t));
        t.albumKey = localAlbumId(t.albumArtist || t.artist, t.album || '');
        t.artistKey = artistId(t.albumArtist || t.artist);
        return t;
    }

    async function reloadLocal() {
        local.clear();
        albumsChanged();
        unreadByFolder.clear();
        for (const row of await db.tracks.all()) {
            const t = decorateLocal(row);
            local.set(row.id, t);
            if (t.access === 'blocked') {
                const u = unreadByFolder.get(t.folder) || { n: 0, formats: new Set() };
                u.n += 1;
                u.formats.add(String(t.path || '').split('.').pop().toUpperCase());
                unreadByFolder.set(t.folder, u);
            }
        }
        for (const key of [...albumTrackIds.keys()]) if (key.startsWith('album:local:')) albumTrackIds.delete(key);
        albumsChanged();
        emit('tracks');
    }

    // How long each step of load() took, in ms ([name, ms]): the journal tells the slow ones (main.js).
    const loadTimes = [];
    const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
    async function timed(name, run) {
        const t0 = clock();
        try { return await run(); } finally { loadTimes.push([name, Math.round(clock() - t0)]); }
    }

    async function load() {
        await ensureDeviceId();
        // Before anything reads an id: the iPhone's folders where they are today.
        await timed('dossiers', () => syncRoots().catch((e) => console.warn('[local]', e && e.message ? e.message : e)));
        folders = await db.folders.list();
        await timed('titres locaux', () => reloadLocal());
        likes = new Set((await db.likes.list()).map((l) => l.trackId));
        unliked = new Map(Object.entries((await db.settings.get(UNLIKED_KEY, {}).catch(() => ({}))) || {}).filter(([, at]) => Date.now() - at < UNLIKED_TTL_MS));
        unsent = new Map(Object.entries((await db.settings.get(UNSENT_KEY, {}).catch(() => ({}))) || {}).map(([id]) => [id, { liked: likes.has(id) }]));
        foundCovers = (await db.settings.get('covers:found', {})) || {};
        albumEdits = await readAlbumEdits();
        albumsChanged();
        songCovers = (await db.settings.get('covers:songs', {})) || {};
        // The servers' list first: a playlist item of a server song resolves to
        // that server (itemTrack), not to a « ghost » kept for the session.
        servers = named(await db.servers.list());
        const rowsKept = await db.settings.get(GONE_ROWS, null).catch(() => null);
        goneRows = rowsKept && typeof rowsKept === 'object' ? { ...rowsKept } : {};
        musicOff = new Set(listOf(await db.settings.get(MUSIC_OFF_KEY, []).catch(() => [])));
        noDownload = new Set(listOf(await db.settings.get(NO_DOWNLOAD_KEY, []).catch(() => [])));
        await timed('playlists', () => loadPlaylists());
        await timed('hors ligne', () => loadOffline());
        await loadOfflineMode();
        if (offlineNow()) await countOwnOffline().catch(() => {});
        await loadFallback();
        await quality.load();
        spareUrls = (await db.settings.get(SPARE_KEY, {}).catch(() => ({}))) || {};
        await loadSourceState();
        await loadAccountRows();
        for (const s of servers) connect(s);
        // Their albums as last seen, at once; the servers answer after 'ready'.
        await timed('albums gardés', async () => {
            for (const s of musicRows()) {
                pendingServers.add(s.id);
                if (await cachedServerAlbums(s.id)) pendingServers.delete(s.id);
            }
        });
        watchFolders();
        // A phone watches no folder: what changed there is read again, quietly.
        if (platform.rescanAtStart && folders.length) setTimeout(() => { rescan(undefined, { incremental: true }).catch((e) => console.warn('[scan]', e)); }, 15000);
        if (typeof platform.onFoldersChanged === 'function') {
            Promise.resolve(platform.onFoldersChanged(onFoldersChanged)).catch((e) => console.warn('[watch]', e));
        }
        emit('ready');
        for (const s of musicRows()) applyKeptPlaylists(s.id).catch(() => {});
        if (offlineNow()) {
            // Offline: the playlists kept on the device stand, no server is asked.
            for (const s of musicRows()) loadServerPlaylists(s.id).catch(() => {});
        } else connectServers();
        const repair = setTimeout(() => repairCovers().then(checkOfflineCovers).catch(() => {}), 30000);
        if (repair && repair.unref) repair.unref();
        syncPending().catch(() => {});
        syncSources().catch((e) => console.warn('[sources]', e));
        const every = setInterval(() => schedulePlaylistSync(0), 5 * 60 * 1000);
        if (every && every.unref) every.unref();
    }

    // Every server's albums, then its playlists (at launch, back online).
    function connectServers() {
        for (const s of musicRows()) {
            loadServerAlbums(s.id).then(() => serverUp(s.id)).catch((e) => {
                console.warn('[subsonic]', s.name, e);
                if (pendingServers.delete(s.id)) emit('albums');
                loadServerPlaylists(s.id).catch(() => {});
                serverDown(s.id, e);
                emit('server-error', { serverId: s.id, error: e });
            });
        }
    }

    // ----- The iPhone's roots (local-ids.js) --------------------------------
    // A platform that says where its music folders are today (platform.localRoots:
    // the app's own folder in Files and the folders chosen there, each under a key
    // that stays) gets ids that hash « key + path under the root », and a database
    // moved to today's paths at each start. The first time, every stored id of a
    // local track is replaced by its new one: the database in one transaction
    // (db.rekeyLocal), then the page's own storage (the player's queue), done
    // again at the next start if it was cut short. Elsewhere: nothing.
    const ROOTS_KEY = 'local:roots';
    const PENDING_KEY = 'local:ids:pending';
    const ALIASES_KEY = 'local:ids:aliases';
    let rootState = null;      // { [key]: { path, name, former, notDownloaded } }, as kept in the settings
    let rootInfo = new Map();  // folder path -> { key, name, missing, waiting, cloud, notDownloaded }
    let idAliases = {};        // old id -> new id: a playlist of the account may still name the old one

    async function syncRoots() {
        if (typeof platform.localRoots !== 'function') return;
        const pending = await db.settings.get(PENDING_KEY, null).catch(() => null);
        if (pending && pending.ids) {
            rewriteStorage(storage, pending.ids, pending.pairs || []);
            await db.settings.set(PENDING_KEY, null);
        }
        idAliases = (await db.settings.get(ALIASES_KEY, {}).catch(() => ({}))) || {};
        const known = (await db.settings.get(ROOTS_KEY, null).catch(() => null)) || null;
        let now = null;
        try { now = await platform.localRoots(); } catch (e) { console.warn('[local]', e && e.message ? e.message : e); }
        const rows = await db.folders.list();
        const has = (path) => rows.some((f) => f.path === path);
        const roots = [];
        if (now && now.docs) roots.push({ key: DOCS_KEY, path: now.docs });
        else if (known && known[DOCS_KEY]) roots.push({ key: DOCS_KEY, path: known[DOCS_KEY].path, waiting: true });
        else return; // never known and no answer: ids stay what they were
        const given = now && Array.isArray(now.folders) ? now.folders : null;
        for (const f of given || []) {
            if (!f || !f.key || f.key === DOCS_KEY) continue;
            const before = known && known[f.key];
            const path = f.path || (before && before.path) || '';
            if (path) roots.push({ key: f.key, path, name: f.name || (before && before.name) || '', missing: !!f.missing, cloud: !!f.cloud });
        }
        // What iOS has not answered about (waiting) or no longer lists (missing), while the library still has it.
        for (const [key, r] of Object.entries(known || {})) {
            if (key === DOCS_KEY || roots.some((x) => x.key === key) || !r || !has(r.path)) continue;
            roots.push({ key, path: r.path, name: r.name || '', ...(given ? { missing: true } : { waiting: true }) });
        }
        const plan = planMoves({ tracks: await db.tracks.all(), folders: rows, roots, known });
        let moved = true;
        if (plan.tracks.length || plan.folders.length || plan.ids.length) {
            try {
                await db.rekeyLocal({ ...plan, marker: [PENDING_KEY, { ids: plan.ids, pairs: plan.pairs }] });
                rewriteStorage(storage, plan.ids, plan.pairs);
                await db.settings.set(PENDING_KEY, null);
                if (plan.ids.length) {
                    Object.assign(idAliases, Object.fromEntries(plan.ids));
                    await db.settings.set(ALIASES_KEY, idAliases);
                }
                journal('kaona', `musique locale : chemins ou identifiants refaits (${plan.tracks.length} titre(s), ${plan.ids.length} identifiant(s), ${plan.folders.length} dossier(s))`);
            } catch (e) {
                moved = false;
                console.warn('[local] identifiants et chemins non mis à jour :', e && e.message ? e.message : e);
            }
        }
        // A first pass that failed: this session keeps the ids of before, the next start tries again.
        if (!moved && !known) { idRoots = null; rootInfo = new Map(); return; }
        const next = {};
        for (const r of roots) {
            const before = (known && known[r.key]) || {};
            next[r.key] = { path: moved ? r.path : (before.path || r.path), ...(r.name ? { name: r.name } : {}), ...(before.notDownloaded ? { notDownloaded: before.notDownloaded } : {}) };
        }
        next[DOCS_KEY].former = moved ? plan.former : ((known && known[DOCS_KEY] && known[DOCS_KEY].former) || plan.former);
        // Scanned since its ids changed: at the next start its songs name their old ids (planMoves).
        if (next[DOCS_KEY].former.length && known && known[DOCS_KEY] && known[DOCS_KEY].scanned) next[DOCS_KEY].scanned = true;
        if (JSON.stringify(next) !== JSON.stringify(known)) await db.settings.set(ROOTS_KEY, next);
        rootState = next;
        idRoots = roots.map((r) => ({ key: r.key, path: r.path }));
        rootInfo = new Map(roots.map((r) => [r.path, { key: r.key, name: r.name || '', missing: !!r.missing, waiting: !!r.waiting, cloud: !!r.cloud, notDownloaded: next[r.key].notDownloaded || 0 }]));
        // For « Copier le journal »: what iOS gave this time (never a path).
        const lost = roots.filter((r) => r.missing).length;
        const late = roots.filter((r) => r.waiting).length;
        if (roots.length > 1 || late) journal('kaona', `musique locale : ${roots.length - 1} dossier(s) de Fichiers${lost ? `, ${lost} introuvable(s)` : ''}${late ? `, ${late} sans réponse d’iOS` : ''}`);
        // A folder chosen that never reached the library (the app closed in between): its access is given back.
        if (moved && given && typeof platform.forgetRoot === 'function') {
            const after = await db.folders.list();
            for (const f of given) if (f && f.key && f.path && !after.some((x) => x.path === f.path)) Promise.resolve(platform.forgetRoot(f.key)).catch(() => {});
        }
    }

    // What the screens show of a folder: on the iPhone, its name in Files, whether iOS still
    // gives it, what iCloud has not brought yet and what this device does not read.
    const localFolders = () => (idRoots
        ? folders.map((f) => { const u = unreadByFolder.get(f.path); return { ...f, ...(rootInfo.get(f.path) || { missing: true }), unread: u ? u.n : 0, unreadFormats: u ? [...u.formats].sort() : [] }; })
        : folders);

    // What the scan said of a root: how many of its files are still in iCloud only; and, for the
    // app's folder whose old ids are still to be matched, that its songs are there now.
    async function noteScan(root, result) {
        const n = Number(result && result.notDownloaded) || 0;
        const st = rootState && rootState[root.key];
        if (!st) return;
        const first = !!(st.former && st.former.length && !st.scanned);
        if ((st.notDownloaded || 0) === n && !first) return;
        if (n) st.notDownloaded = n; else delete st.notDownloaded;
        if (first) st.scanned = true;
        root.notDownloaded = n;
        await db.settings.set(ROOTS_KEY, rootState).catch(() => {});
    }

    // ----- Local folders ---------------------------------------------------

    async function addFolders() {
        return addFolderPaths(await platform.pickFolders());
    }

    // « Ajouter à ma musique » (the iPhone, opened-files.js): a file opened from Files is copied into
    // the app's own folder and read there. Gives its id, or null.
    async function importFile(path) {
        const docs = idRoots && idRoots.find((r) => r.key === DOCS_KEY);
        if (!docs || typeof platform.importAudioFile !== 'function') return null;
        const dest = await platform.importAudioFile(path);
        if (!dest) return null;
        if (folders.some((f) => f.path === docs.path)) await rescan([docs.path], { incremental: true });
        else await addFolderPaths([docs.path]);
        const id = localTrackId(dest);
        return local.has(id) ? id : null;
    }

    // « Choisir à nouveau » (the iPhone): a folder iOS no longer gives is chosen again in Files;
    // its songs keep their ids, likes and counts, whatever its new place.
    async function relinkFolder(path) {
        const root = rootInfo.get(path);
        if (!root || !root.key || root.key === DOCS_KEY || typeof platform.relinkRoot !== 'function') return null;
        const picked = await platform.relinkRoot(root.key);
        if (!picked || !picked.path) return null;
        await syncRoots();
        folders = await db.folders.list();
        await reloadLocal();
        emit('folders');
        return rescan([picked.path]);
    }

    // Folders given some other way (dropped on the window): the same as picked.
    async function addFolderPaths(paths) {
        const known = new Set(folders.map((f) => f.path));
        const picked = [...new Set(paths)].filter((p) => p && !known.has(p));
        if (!picked.length) return { picked: [], count: 0, errors: [] };
        for (const p of picked) await db.folders.add(p);
        // The iPhone: a folder just chosen is one of its roots from now on.
        await syncRoots().catch((e) => console.warn('[local]', e && e.message ? e.message : e));
        folders = await db.folders.list();
        watchFolders();
        emit('folders');
        const r = await rescan(picked);
        return { picked, ...r };
    }

    // A full rescan reads every file again. An incremental one hands the
    // platform what is already known (path, date, size) so unchanged files
    // are kept as they are; the watcher uses it, « Tout rescanner » does not.
    async function rescan(paths = folders.map((f) => f.path), { incremental = false } = {}) {
        if (!paths.length) return { count: 0, errors: [] };
        let count = 0;
        const errors = [];
        const unreadable = []; // the folders that did not open: their songs stay as they are
        // The iPhone had not said where its folders are (a slow start): asked again.
        if (idRoots && [...rootInfo.values()].some((r) => r.waiting)) await syncRoots().catch(() => {});
        try {
            for (const folder of paths) {
                // The iPhone: a folder iOS no longer gives, or has not answered about, keeps its songs as they are.
                const root = idRoots ? (rootInfo.get(folder) || { missing: true }) : null;
                if (root && (root.missing || root.waiting)) continue;
                scanning = { folder, scanned: 0, total: 0 };
                emit('scan', scanning);
                const known = incremental
                    ? [...local.values()]
                        .filter((t) => t.folder === folder && Number.isFinite(t.modifiedMs) && Number.isFinite(t.fileSize))
                        // A file scanned before its codec was kept is read again (scan.rs).
                        .map((t) => ({ path: t.path, modifiedMs: t.modifiedMs, fileSize: t.fileSize, codec: t.codec || null }))
                    : undefined;
                const result = await platform.scanFolders([folder], (p) => {
                    scanning = { folder, scanned: p.scanned, total: p.total };
                    emit('scan', scanning);
                }, known);
                // Not readable now (a disk unplugged, a provider asleep): nothing is dropped.
                const shut = result.unreadable || [];
                if (shut.includes(folder)) { unreadable.push(folder); errors.push(...(result.errors || [])); continue; }
                if (root && root.key) await noteScan(root, result);
                const rows = (result.tracks || []).map(fromScanned);
                const seen = new Set(rows.map((r) => r.id).concat((result.unchanged || []).map(localTrackId)));
                // There but not read this time (a file in use, a folder inside that did not open): a song already
                // in the library keeps its row, its plays and its dates.
                const unread = new Set(result.kept || []);
                const inShut = (p) => shut.some((d) => p.startsWith(d) && /^[\\/]/.test(p.slice(d.length)));
                for (const tr of local.values()) {
                    if (tr.folder === folder && tr.path && (unread.has(tr.path) || inShut(tr.path))) seen.add(tr.id);
                }
                const keepIds = [...seen];
                await db.tracks.upsertMany(rows);
                await db.tracks.removeMissing(folder, keepIds);
                await db.folders.setScanned(folder, keepIds.length);
                count += keepIds.length;
                errors.push(...(result.errors || []));
            }
            folders = await db.folders.list();
            await reloadLocal();
            emit('folders');
            return { count, errors, unreadable };
        } finally {
            scanning = null;
            emit('scan', null);
        }
    }

    async function removeFolder(path) {
        const root = rootInfo.get(path);
        await db.tracks.removeByFolder(path);
        await db.folders.remove(path);
        // The iPhone: the access iOS gave to that folder is given back, its bookmark deleted.
        if (root && root.key && root.key !== DOCS_KEY && typeof platform.forgetRoot === 'function') {
            await Promise.resolve(platform.forgetRoot(root.key)).catch(() => {});
            await syncRoots().catch(() => {});
        }
        folders = await db.folders.list();
        watchFolders();
        await reloadLocal();
        emit('folders');
    }

    // ----- Export ----------------------------------------------------------
    // Everything the user produced, as plain JSON: folders, servers without
    // their secrets (data-export.js exportableServer: the fields named there
    // and no other, never a token, a salt or a password typed in an address),
    // local tracks with their counters, likes and the play log.

    async function exportData() {
        const [tracks, likeRows, plays, serverRows] = await Promise.all([
            db.tracks.all(), db.likes.list(), db.playLog.all(), db.servers.list(),
        ]);
        return {
            kaona: 'export',
            version: 1,
            exportedAt: new Date().toISOString(),
            folders: folders.map((f) => ({ path: f.path, addedAt: f.addedAt, lastScanAt: f.lastScanAt, trackCount: f.trackCount })),
            servers: serverRows.map(exportableServer),
            tracks,
            likes: likeRows,
            plays,
        };
    }

    // ----- Folder watching -------------------------------------------------
    // The platform watches the folders and reports which ones changed. The
    // rescan waits for a quiet moment, takes the changed folders together, and
    // never runs on top of another scan. Platforms without watching are fine.

    const dirty = new Set();
    let watchTimer = null;
    let autoScanning = false;

    function watchFolders() {
        if (typeof platform.watchFolders !== 'function') return;
        Promise.resolve(platform.watchFolders(folders.map((f) => f.path)))
            .then((errors) => { if (Array.isArray(errors) && errors.length) console.warn('[watch]', errors); })
            .catch((e) => console.warn('[watch]', e));
    }

    function onFoldersChanged(changed) {
        const known = new Set(folders.map((f) => f.path));
        for (const p of changed || []) if (known.has(p)) dirty.add(p);
        if (!dirty.size) return;
        clearTimeout(watchTimer);
        watchTimer = setTimeout(() => { autoScan().catch((e) => console.warn('[watch]', e)); }, 1500);
    }

    async function autoScan() {
        if (autoScanning || scanning) {
            clearTimeout(watchTimer);
            watchTimer = setTimeout(() => { autoScan().catch((e) => console.warn('[watch]', e)); }, 1500);
            return;
        }
        autoScanning = true;
        try {
            while (dirty.size) {
                const batch = [...dirty];
                dirty.clear();
                const r = await rescan(batch, { incremental: true });
                emit('watch', { folders: batch, count: r.count, errors: r.errors });
            }
        } finally {
            autoScanning = false;
        }
    }

    // ----- Subsonic servers ------------------------------------------------

    // A source row is a Subsonic server, a Jellyfin server (kind 'jellyfin':
    // the access token in the token column, the user id in the salt column),
    // the Uppwind catalogue (kind 'uppwind': no credentials, the artists in
    // the username column), or SoundCloud and Spotify (kinds 'soundcloud' and
    // 'spotify': no secret at all, the access token comes from kaona-api,
    // which holds the link).
    let deviceId = '';
    function connect(s) {
        // Its music off: no client, so nothing of it is listed, searched nor played.
        if (!musicOn(s.id)) { clients.delete(s.id); return; }
        // The iPhone's effects (native-fx.js) want SoundCloud's MP3 file, not its HLS.
        if (s.kind === 'soundcloud') clients.set(s.id, createSoundCloud({ getToken: (o) => kaona.soundcloudToken(o), fetchImpl: platform.fetchImpl, progressive: () => !!globalThis.__kaonaFxWantsFile }));
        else if (s.kind === 'spotify') clients.set(s.id, createSpotify({ getToken: (o) => kaona.spotifyToken(o), fetchImpl: platform.fetchImpl }));
        else if (s.kind === 'uppwind') clients.set(s.id, createUppwindCatalog({ url: s.url, artists: parseArtists(s.username), fetchImpl: platform.fetchImpl }));
        else if (s.kind === 'jellyfin') {
            const c = createJellyfin({ url: s.url, fallbackUrl: spareUrls[s.id] || '', token: s.token, userId: s.salt, deviceId, fetchImpl: platform.fetchImpl, onSwitch: (to) => switchedAddress(s.id, to), isOwn: (at) => ownServerAt(serverById(s.id) || s, at) });
            clients.set(s.id, c);
            // Its own id, once: the same server at another address is the same source.
            if (!srcState.keys[s.id]) c.serverId().then((k) => { if (k) { srcState.keys[s.id] = k; saveSourceState(); } }).catch(() => {});
        }
        // Emby and Plex (Lucas, 30 Nov.): the user's own servers, on this device only (never on the account).
        else if (s.kind === 'emby') clients.set(s.id, createJellyfin({ url: s.url, token: s.token, userId: s.salt, deviceId, fetchImpl: platform.fetchImpl, flavor: 'emby' }));
        else if (s.kind === 'plex') clients.set(s.id, createPlex({ url: s.url, token: s.token, clientId: deviceId, fetchImpl: platform.fetchImpl }));
        else clients.set(s.id, createSubsonic({ url: s.url, username: s.username, token: s.token, salt: s.salt, fetchImpl: platform.fetchImpl }));
    }
    // Emby and Plex rows stay on this device: kaona-api knows no such kind (a route changes in both repositories or not at all).
    const DEVICE_ONLY = new Set(['emby', 'plex']);
    // The demonstration catalogue (ensureDemoCatalogue) is read-only and kept on this device too.
    let demoId = '';
    const deviceOnly = (s) => !!s && (DEVICE_ONLY.has(s.kind) || (!!demoId && s.id === demoId));
    // « Musique de ce serveur » (Réglages › Sources): a server whose music is
    // off keeps its row (Kaona Video's, the account's: the same server is
    // known, never added again) but has no client: its albums, songs,
    // playlists and searches are not in Music. Kept on this device only.
    // Off by itself, inside Kaolu Player, for a Jellyfin nobody added by hand
    // here: one Kaona Video gave (shell-lib.js planSharedSync) or one the
    // account's Quick Connect brought; the rows there before keep their music.
    const MUSIC_OFF_KEY = 'servers:musicOff';
    const listOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []);
    let musicOff = new Set();
    const musicOn = (id) => !musicOff.has(id);
    const musicRows = () => servers.filter((s) => musicOn(s.id));
    async function saveMusicOff(next) {
        musicOff = next;
        await db.settings.set(MUSIC_OFF_KEY, [...musicOff]);
    }
    async function setServerMusic(id, on) {
        const s = serverById(id);
        if (!s || musicOn(id) === !!on) return;
        const next = new Set(musicOff);
        if (on) next.delete(id); else next.add(id);
        await saveMusicOff(next);
        if (on) {
            connect(s);
            emit('servers');
            if (!offlineNow()) loadServerAlbums(id).then(() => serverUp(id)).catch((e) => { serverDown(id, e); emit('server-error', { serverId: id, error: e }); });
            return;
        }
        clients.delete(id);
        dropServerMusic(id);
        emit('servers');
        emit('albums');
        emit('tracks');
    }
    // A Jellyfin connected by itself, inside Kaolu Player: its music off.
    async function newRowMusic(server) {
        if (server.kind === 'jellyfin' && !jellyfinMusic) await saveMusicOff(new Set([...musicOff, server.id]));
    }

    // A Jellyfin server's spare address (Réglages › Sources): the public one
    // when the phone's VPN is off. Kept on this device only.
    const SPARE_KEY = 'servers:spare';
    let spareUrls = {}; // server id -> url
    const spareUrl = (id) => spareUrls[id] || '';
    async function setSpareUrl(id, url) {
        const c = client(id);
        if (!c || typeof c.setFallback !== 'function') throw new Error(tr('library.spare.notJellyfin'));
        const clean = String(url || '').trim() ? normalizeJellyfinUrl(String(url).trim()) : '';
        // The token travels there when the main address is away: never an address where another server answers.
        if (clean) await refuseOtherJellyfin(serverById(id), await probeJellyfin(clean, platform.fetchImpl));
        spareUrls = { ...spareUrls };
        if (clean) spareUrls[id] = clean; else delete spareUrls[id];
        await db.settings.set(SPARE_KEY, spareUrls);
        c.setFallback(clean);
        // Chosen here: a spare still asked about has its answer.
        const asked = askedOf(id);
        if (asked) setAsked(id, { url: asked.url });
        // At the account's own address, this spare is the account's from now on.
        const kept = srcState.accountAddr[id];
        const row = serverById(id);
        if (kept && plainAddress(kept.url, row.kind) === plainAddress(row.url, row.kind)) forgetKeptAddress(id);
        // Every device of the account gets it (never a password).
        pushSourceChange(serverById(id));
        return clean;
    }
    // The account's Jellyfin source that is a server of this device reached at
    // another address (the same server by its public Id, the same user): it is
    // offered as that server's spare address (askAddress), with nothing to type
    // (the public address added on the desktop, on a phone that reaches the
    // server through its VPN). Nothing is added: the songs, downloads and likes
    // stay as they are. Only an https address: the token may travel there.
    const JFID_KEY = 'servers:jfid';
    let jfIds = null; // server id -> Jellyfin's own Id, kept from when it answered
    const sameUser = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
    // Does the Jellyfin at `url` have this row's own Id? Learned first at the
    // row's own address if unknown; unknown or unreachable: no.
    async function sameJellyfinAt(row, url) {
        const known = srcState.keys[row.id] || (await localJellyfinId(row).catch(() => ''));
        if (!known) return false;
        const info = await probeJellyfin(normalizeJellyfinUrl(url), platform.fetchImpl).catch(() => null);
        return !!(info && info.Id && String(info.Id) === String(known));
    }
    // `info` (probeJellyfin at a new address of this row) names another server than the row's own Id: refused. An Id
    // not known, or no answer: nothing to compare.
    async function refuseOtherJellyfin(row, info) {
        await loadJfIds();
        const known = row ? knownJellyfinId(row) : '';
        if (known && info && info.Id && String(info.Id) !== String(known)) throw new Error(tr('library.address.notSame'));
    }
    // Whether this row's own Jellyfin answers at `url`, asked without the session: its public Id, or (not known here)
    // the covers of its albums. No answer, another server: no.
    const saidOther = new Set(); // rows and addresses already written in the journal
    async function ownServerAt(row, url) {
        await loadJfIds();
        const info = await within(probeJellyfin(url, platform.fetchImpl), 8000, null);
        if (!info) return false;
        const known = knownJellyfinId(row);
        const own = known && info.Id ? String(info.Id) === String(known) : await sameLibraryAt(row, url);
        const which = `${row.id} ${url}`;
        if (own) saidOther.delete(which);
        else if (!saidOther.has(which)) { saidOther.add(which); console.warn('[jellyfin] adresse laissée de côté (autre serveur) :', row.name); }
        return own;
    }
    // The Id of the server that has just accepted this row's session at its own address (a Jellyfin installed again
    // there has another one): kept in place of the one known so far.
    async function learnJellyfinId(id) {
        const row = serverById(id);
        const c = client(id);
        const at = row && row.kind === 'jellyfin' ? normalizeJellyfinUrl(row.url) : '';
        if (!at || !c || c.base !== at) return;
        const info = await within(probeJellyfin(at, platform.fetchImpl), 8000, null);
        const now = serverById(id);
        if (!info || !info.Id || !now || normalizeJellyfinUrl(now.url) !== at) return;
        await keepJellyfinId(id, String(info.Id));
    }
    async function keepJellyfinId(id, key) {
        await loadJfIds();
        if (srcState.keys[id] !== key) { srcState.keys[id] = key; saveSourceState(); }
        if (jfIds[id] && jfIds[id] !== key) {
            jfIds = { ...jfIds, [id]: key };
            await db.settings.set(JFID_KEY, jfIds).catch(() => {});
        }
    }
    async function loadJfIds() {
        if (!jfIds) jfIds = (await db.settings.get(JFID_KEY, {}).catch(() => ({}))) || {};
        return jfIds;
    }
    // A Jellyfin row's server Id as this device knows it without asking the
    // server: kept from when it answered, or said by the account's source of
    // that row (another device learned it). '' when unknown.
    function knownJellyfinId(s) {
        const own = srcState.keys[s.id] || (jfIds && jfIds[s.id]) || '';
        if (own) return own;
        const src = accountSources.find((x) => x.id === accountSourceId(s));
        return (src && src.kind === 'jellyfin' && src.key) || '';
    }
    async function localJellyfinId(s) {
        await loadJfIds();
        if (jfIds[s.id]) return jfIds[s.id];
        const c = client(s.id);
        // An address away may not even fail: a few seconds, then unknown.
        const timeout = new Promise((r) => setTimeout(() => r(''), 5000));
        const id = c && typeof c.serverId === 'function' ? await Promise.race([c.serverId().catch(() => ''), timeout]) : '';
        if (id) {
            jfIds = { ...jfIds, [s.id]: id };
            db.settings.set(JFID_KEY, jfIds).catch(() => {});
        }
        return id;
    }
    const triedAddresses = new Set(); // account addresses checked this session
    async function sameLibraryAt(s, url) {
        const known = (subAlbums.get(s.id) || []).filter((a) => a.cover && /^[0-9a-f]{32}$/i.test(String(a.subId || ''))).slice(0, 2);
        if (known.length < 2) return false;
        const doFetch = platform.fetchImpl || ((...a) => fetch(...a));
        for (const a of known) {
            const timeout = new Promise((r) => setTimeout(() => r(null), 8000));
            const res = await Promise.race([doFetch(`${url}/Items/${a.subId}/Images/Primary?maxWidth=40`).catch(() => null), timeout]);
            if (!res || !res.ok) return false;
        }
        return true;
    }
    async function offerAccountAddresses() {
        if (offlineNow()) return 0;
        const ours = servers.filter((s) => s.kind === 'jellyfin');
        // Its own Id, while it answers: kept for the day the VPN is off.
        for (const s of ours) await localJellyfinId(s);
        let offered = 0;
        for (const src of accountSources) {
            if (src.local || src.kind !== 'jellyfin' || !src.url) continue;
            const url = plainAddress(src.url, 'jellyfin');
            if (!/^https:\/\//i.test(url) || triedAddresses.has(url)) continue;
            // One he said no to, or a question already waiting on that row: nothing more to ask.
            const mine = ours.filter((s) => sameUser(s.username, src.username) && plainAddress(s.url, 'jellyfin') !== url && !spareUrls[s.id] && !askedOf(s.id) && !keptOut(s.id, url));
            if (!mine.length) continue;
            const info = await probeJellyfin(url, platform.fetchImpl);
            if (!info || !info.Id) continue;
            triedAddresses.add(url);
            for (const s of mine) {
                const own = await localJellyfinId(s);
                // Its Id unknown (its address does not answer, never did): the
                // same library if albums known here show their cover there
                // (Jellyfin's ids are its own; no key is sent for a cover).
                if (own ? own !== String(info.Id) : !(await sameLibraryAt(s, url))) continue;
                askAddress(s, { spare: url });
                offered += 1;
                break;
            }
        }
        return offered;
    }

    // The server answers at another address now: the addresses already made
    // from the old one (covers) are made again from the new one.
    const lastBase = new Map(); // server id -> base the covers were made with
    function switchedAddress(id, to) {
        const from = lastBase.get(id) || (servers.find((s) => s.id === id) || {}).url;
        lastBase.set(id, to);
        console.info('[jellyfin] adresse :', to);
        if (!from || from === to) return;
        const fix = (u) => (typeof u === 'string' && u.startsWith(from) ? to + u.slice(from.length) : u);
        for (const map of [subTracks, indexed]) {
            for (const [k, t] of map) if (t.serverId === id && t.cover && t.cover.startsWith(from)) map.set(k, { ...t, cover: fix(t.cover) });
        }
        for (const list of [subAlbums.get(id), subPlaylists.get(id), subFolders.get(id)]) {
            for (const a of list || []) if (a.cover) a.cover = fix(a.cover);
        }
        albumsChanged();
        changed();
        emit('albums');
    }

    // Jellyfin keys its sessions by device: one stable id per install.
    async function ensureDeviceId() {
        if (deviceId) return deviceId;
        deviceId = await db.settings.get('kaona:deviceId', '');
        if (!deviceId) { deviceId = 'kaona-' + randomSalt(16); await db.settings.set('kaona:deviceId', deviceId); }
        return deviceId;
    }
    const client = (serverId) => clients.get(serverId);
    const serverById = (id) => servers.find((s) => s.id === id) || null;

    // ----- Jellyfin without the password (Quick Connect) ----------------------
    // A Jellyfin of the account added here by a code the user approves from a
    // device already signed in to it. Returns { code, done, cancel }: `done`
    // resolves with the server once approved (or rejects: expired, cancelled).
    // A promise given `ms` at most: `fallback` after that (an address away may not even fail).
    const within = (p, ms, fallback) => { let timer = 0; return Promise.race([p, new Promise((r) => { timer = setTimeout(() => r(fallback), ms); })]).finally(() => clearTimeout(timer)); };
    async function quickConnectFromAccount(source, { intervalMs = 2000, timeoutMs = 5 * 60 * 1000 } = {}) {
        if (!source || source.kind !== 'jellyfin') throw new Error(tr('library.quickConnect.jellyfinOnly'));
        const url = normalizeJellyfinUrl(source.url);
        await ensureDeviceId();
        // The user acts in Sources: an automatic add stopped after tries
        // nobody approved may try again (autoConnectNow).
        if (source.id) await clearAutoMisses(source.id);
        if (!(await quickConnectEnabled(url, platform.fetchImpl))) throw new Error(tr('library.quickConnect.disabled'));
        return quickConnectAt(source, url, { intervalMs, timeoutMs, byHand: true });
    }

    // The code asked at `url`, then the wait for its approval (by hand, or by
    // another device of the account), then the row: shared by « Sans mot de
    // passe » and the automatic add below. `reused`: the session went to a
    // row of this device already there for that server and user (none added).
    // A code nobody approved in time rejects with `expired`.
    async function quickConnectAt(source, url, { intervalMs, timeoutMs, byHand = false }) {
        const { code, secret } = await startQuickConnect({ url, deviceId, fetchImpl: platform.fetchImpl });
        let cancelled = false;
        let reused = false;
        const done = (async () => {
            const until = Date.now() + timeoutMs;
            while (!cancelled) {
                if (Date.now() > until) throw Object.assign(new Error(tr('library.quickConnect.expired')), { expired: true });
                if (await quickConnectApproved({ url, secret, deviceId, fetchImpl: platform.fetchImpl })) break;
                await new Promise((r) => setTimeout(r, intervalMs));
            }
            if (cancelled) return null;
            const auth = await finishQuickConnect({ url, secret, deviceId, fetchImpl: platform.fetchImpl });
            await loadJfIds();
            // The server that answers at `url`, always asked (5 s at most): the
            // session is that server's, whatever the account's source says.
            const info = await within(probeJellyfin(url, platform.fetchImpl).catch(() => null), 5000, null);
            const answered = String((info && info.Id) || '');
            // Another server than the account's source answers there (another
            // host at that address: a LAN address on someone else's network):
            // not that source. Nothing is matched or written by the source's
            // Id; this device's own row of that server and user, if any, takes
            // the session (this sign-in ended its earlier one), else it is
            // closed again.
            if (source.key && answered && answered !== String(source.key)) {
                const theirs = jellyfinRowAt({ url, user: auth.user, key: answered });
                if (theirs) await takeSession(theirs, { key: answered, auth });
                else await signOutJellyfin({ url, token: auth.token, deviceId, fetchImpl: platform.fetchImpl });
                throw new Error(tr('library.address.notSame'));
            }
            const key = String(answered || source.key || '');
            // Approved by a session of another Jellyfin user (a device signed in
            // as someone else): not the account's source, nothing is added.
            // This sign-in, with this device's id, has just ended this
            // device's own session of that user there, if it has one: that
            // row (the same server, by its known Id or its address) takes the
            // new session. Otherwise the session is closed again.
            if (source.username && !sameUser(auth.user, source.username)) {
                const theirs = jellyfinRowAt({ url, user: auth.user, key, also: [source.url, source.spare] });
                if (theirs) await takeSession(theirs, { key, auth });
                else await signOutJellyfin({ url, token: auth.token, deviceId, fetchImpl: platform.fetchImpl });
                throw new Error(tr('library.quickConnect.otherUser', { user: source.username }));
            }
            const user = source.username || auth.user;
            // That server and user here already (added meanwhile, or at another
            // address): this sign-in, with the same device id, has just ended
            // that row's session on the server. The row takes the new one and
            // keeps its address; no second row. No server Id is written for it
            // here: its client learns it from the row's own address.
            const there = jellyfinRowFor(source, { url, user, key });
            if (there) {
                await takeSession(there, { key, auth });
                if (byHand) await setServerMusic(there.id, true);
                markLocal();
                reused = true;
                return serverById(there.id);
            }
            const server = {
                id: 's' + hash(url + '|' + user + '|' + Date.now()),
                kind: 'jellyfin',
                name: source.name || auth.user,
                url,
                // The account's user name, so the source keeps its account id.
                username: user,
                token: auth.token,
                salt: auth.userId,
                addedAt: Date.now(),
            };
            // The account's source it comes from: the same id (its songs'
            // references), the server's own Id, and the account's other
            // address, offered as this device's spare (askAddress, once the row
            // is there): only an https one (the token travels there) or the
            // spare the account's source names.
            if (source.id) srcState.ids[server.id] = source.id;
            if (key) srcState.keys[server.id] = key;
            // At another address than the account's own (the https spare, tried
            // first): the account's pair is kept for this row, and is what this
            // device reports of it (toAccountSource), so the account's source
            // and the other devices keep their addresses. The same while its
            // spare waits for a yes here.
            const atHome = !!source.url && normalizeJellyfinUrl(source.url) === url;
            if (source.id && source.url && (!atHome || source.spare)) {
                srcState.accountAddr = { ...(srcState.accountAddr || {}), [server.id]: { url: String(source.url), spare: String(source.spare || ''), ...(atHome ? { direct: true } : {}) } };
            }
            saveSourceState();
            const chosenSpare = source.spare ? normalizeJellyfinUrl(source.spare) : '';
            const spare = [source.url, source.spare].filter(Boolean).map(normalizeJellyfinUrl).find((u) => u !== url && (/^https:\/\//i.test(u) || u === chosenSpare)) || '';
            if (!byHand) await newRowMusic(server);
            await db.servers.add(server);
            servers = named(await db.servers.list());
            connect(server);
            emit('servers');
            if (spare) askAddress(server, { spare: plainAddress(spare, 'jellyfin') });
            // This device's other rows of that user on that server (by its known
            // Id) lost their session to this sign-in: they take the new one.
            for (const s of rowsOfSession(server.id, { key, user: auth.user })) await applyAddress(s, { token: auth.token, salt: auth.userId });
            pushSource(server, source.id ? source : null);
            await loadServerAlbums(server.id);
            return server;
        })();
        return { code, done, cancel: () => { cancelled = true; }, get reused() { return reused; } };
    }

    // A Jellyfin sign-in made with this device's id ends every earlier
    // session of that user from this device on that server (Jellyfin 10.9+).
    // The row that takes the new session, and this device's other rows of
    // that user whose server's Id is known to be that one, all get it: none
    // is left to fail later with nothing said.
    function rowsOfSession(exceptId, { key, user }) {
        if (!key) return [];
        return servers.filter((s) => s.id !== exceptId && s.kind === 'jellyfin' && sameUser(s.username, user) && knownJellyfinId(s) === key);
    }
    async function takeSession(row, { key, auth }) {
        const others = rowsOfSession(row.id, { key, user: auth.user });
        for (const s of [row, ...others]) await applyAddress(s, { token: auth.token, salt: auth.userId });
    }

    // This device's Jellyfin row of `user` (the name compared without case)
    // on a server: the one whose server Id, as this device knows it, is
    // `key`, else one at `url` or at one of `also` (its address or its spare
    // address), unless its known Id is another one. Never a row only because
    // its server's Id is unknown: that may be any server. Null when none.
    function jellyfinRowAt({ url, user, key, also = [] }) {
        const at = new Set([url, ...also].filter(Boolean).map(normalizeJellyfinUrl));
        const mates = servers.filter((s) => s.kind === 'jellyfin' && sameUser(s.username, user));
        const byId = key ? mates.find((s) => knownJellyfinId(s) === key) : null;
        if (byId) return byId;
        return mates.find((s) => {
            const id = knownJellyfinId(s);
            if (key && id && id !== key) return false;
            return at.has(normalizeJellyfinUrl(s.url)) || (!!spareUrls[s.id] && at.has(spareUrls[s.id]));
        }) || null;
    }
    // This device's row for a server and user the account names: the
    // account's source itself (added meanwhile), else a row of that user at
    // that server's known Id or one of its addresses. Null when none.
    function jellyfinRowFor(source, { url, user, key }) {
        return servers.find((x) => isAccountSource(x, source)) || jellyfinRowAt({ url, user, key, also: [source.url, source.spare] });
    }

    // ----- The account's Jellyfin, here by itself ------------------------------
    // A Jellyfin source of the account that this device lacks (the server's own
    // desktop, a new phone): Quick Connect gives this device a code, Kaona
    // Connect takes it to the account's other devices online (`sendOrder`,
    // connect.js 'jellyfinQuickConnect'), the one that has that server,
    // signed in as the source's user, approves it with its own session once
    // its user said « Autoriser », and the server is added here, no password
    // typed. Only the code travels: never a password, never a token.
    // Never offline; Quick Connect off on the server (or nobody to ask):
    // nothing, the source stays on offer in Sources › Sur ton compte.
    // `online()`: the ids of the account's other devices online now. Without
    // one nothing is asked of Jellyfin (no code, nothing counted). Each try
    // of a source is kept on this device (AUTO_TRIED_KEY: when, and the
    // devices online then, a set that only grows): tried again after a day,
    // or sooner only when a device comes online that was not there at the
    // last try (one leaving asks nothing). A code that reached nobody, or an
    // order the account refused (a kaona-api without it), stops that source
    // for the session and for an hour (a relaunch included); no address that
    // answers (the server away for a moment, a captive Wi-Fi): five minutes,
    // the try not counted. After AUTO_MAX_MISSES tries that nobody approved
    // (« Refuser » and no answer look the same from here), that source is
    // not tried by itself any more, until the user acts on it in Sources
    // (« Sans mot de passe », quickConnectFromAccount); « Ne pas ajouter sur
    // cet appareil » (setDeclined) stops it too. While the code waits, it is
    // shown here ('jellyfin-code', app.js): the approving device's question
    // gives its last 3 digits to compare. Not while the account's sources
    // sync (an address it offers may be that source): run again at its end
    // (syncSources).
    const AUTO_TRIED_KEY = 'jellyfin:autoTried'; // account source id -> { at, ids, backoffUntil, misses }
    const AUTO_AGAIN_MS = 24 * 60 * 60 * 1000;
    const AUTO_BACKOFF_MS = 60 * 60 * 1000;
    const AUTO_RETRY_MS = 5 * 60 * 1000;
    const AUTO_MAX_MISSES = 2;
    const autoStopped = new Set(); // account source ids not tried again this session
    const autoChecked = new Map(); // account source id -> devices online when maybeHere said « maybe here »
    let relayRefused = false; // kaona-api does not know the order: nothing more this session
    let syncingSources = 0; // syncSources running (offerAccountAddresses not done yet)
    let autoRun = null;
    let autoAgain = null; // the options of a call that came while busy
    const NOBODY = Symbol('nobody');
    const UNKNOWN = Symbol('unknown order');
    const NOT_YET = Symbol('not yet');
    const NO_ANSWER = Symbol('no answer');
    const QC_OFF = Symbol('quick connect off');
    const loadAutoTried = async () => { const v = await db.settings.get(AUTO_TRIED_KEY, {}).catch(() => ({})); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
    async function saveAutoTried(id, rec) {
        const all = await loadAutoTried();
        const now = Date.now();
        // What can no longer stop a try is dropped (sources gone, old tries);
        // tries nobody approved are kept (they count up to a stop).
        for (const [k, r] of Object.entries(all)) if (!(now - (Number(r && r.at) || 0) < AUTO_AGAIN_MS) && !(Number(r && r.backoffUntil) > now) && !(Number(r && r.misses) > 0)) delete all[k];
        if (rec) all[id] = rec; else delete all[id];
        await db.settings.set(AUTO_TRIED_KEY, all).catch(() => {});
    }
    // The user acted on that source in Sources: its unapproved tries no longer count.
    async function clearAutoMisses(id) {
        const rec = (await loadAutoTried())[id];
        if (!rec || !(Number(rec.misses) > 0)) return;
        const rest = { ...rec };
        delete rest.misses;
        await saveAutoTried(id, Object.keys(rest).length ? rest : null);
    }
    function autoConnectAccountJellyfin(opts = {}) {
        if (syncingSources || autoRun) { autoAgain = opts; return autoRun || Promise.resolve([]); }
        autoRun = autoConnectNow(opts).finally(() => {
            autoRun = null;
            if (autoAgain && !syncingSources) { const again = autoAgain; autoAgain = null; autoConnectAccountJellyfin(again).catch(() => {}); }
        });
        return autoRun;
    }
    // The requester's wait for the approval: longer than the question on the
    // approving device (main.js, 90 s), so a late « Autoriser » is collected.
    async function autoConnectNow({ sendOrder, name = '', online = () => [], intervalMs = 2000, timeoutMs = 3 * 60 * 1000 } = {}) {
        if (typeof sendOrder !== 'function' || !kaona.isSignedIn() || relayRefused) return [];
        await ensureDeviceId();
        await loadJfIds();
        const d = await declinedIds();
        const onlineIds = () => [...new Set((online() || []).map(String).filter(Boolean))];
        const added = [];
        for (const src of [...accountSources]) {
            if (offlineNow() || !kaona.isSignedIn() || syncingSources || relayRefused) break;
            if (src.local || src.kind !== 'jellyfin' || !src.url || d.has(src.id) || autoStopped.has(src.id)) continue;
            if (servers.some((x) => isAccountSource(x, src))) continue;
            // An address asked about, or refused, for a server of this device: that server, not one to add.
            const at = plainAddress(src.url, 'jellyfin');
            if (at && servers.some((x) => (askedOf(x.id) || {}).spare === at || keptOut(x.id, at))) continue;
            const ids = onlineIds();
            if (!ids.length) break;
            const was = (await loadAutoTried())[src.id] || null;
            const now = Date.now();
            // Tries nobody approved: no more by itself, until the user acts in Sources.
            if (was && Number(was.misses) >= AUTO_MAX_MISSES) continue;
            if (was && Number(was.backoffUntil) > now) continue;
            const recent = !!was && now - (Number(was.at) || 0) < AUTO_AGAIN_MS;
            const seen = new Set(recent && Array.isArray(was.ids) ? was.ids.map(String) : []);
            if (recent && ids.every((id) => seen.has(id))) continue;
            const checked = autoChecked.get(src.id);
            if (checked && ids.every((id) => checked.has(id))) continue;
            try {
                if (await maybeHere(src)) { autoChecked.set(src.id, new Set([...(checked || []), ...ids])); continue; }
                // Counted before the code is asked for: a relaunch while it waits asks nothing more.
                await saveAutoTried(src.id, { at: now, ids: [...new Set([...seen, ...ids])].slice(-50), ...(was && Number(was.misses) > 0 ? { misses: Number(was.misses) } : {}) });
                const r = await autoConnectOne(src, { sendOrder, name, online: onlineIds, intervalMs, timeoutMs });
                // Nobody online any more: nothing was asked, nothing counted.
                if (r === NOT_YET) { await saveAutoTried(src.id, was); break; }
                // No address answered (the server away for a moment, a captive
                // Wi-Fi): nothing was asked; the last try stands, and five
                // minutes before the next.
                // The server answered, Quick Connect turned off there: nothing to ask
                // of it before Lucas turns it on (an hour, not again this session).
                if (r === QC_OFF) {
                    console.info('[sources] Jellyfin du compte :', src.name, ': Quick Connect désactivé sur ce serveur, pas de nouvel essai avant une heure');
                    autoStopped.add(src.id);
                    await saveAutoTried(src.id, { ...(was || {}), backoffUntil: Date.now() + AUTO_BACKOFF_MS });
                    continue;
                }
                if (r === NO_ANSWER) {
                    console.info('[sources] Jellyfin du compte :', src.name, ': aucune adresse ne répond, nouvel essai dans cinq minutes au plus tôt');
                    await saveAutoTried(src.id, { ...(was || {}), backoffUntil: Date.now() + AUTO_RETRY_MS });
                    continue;
                }
                // Nobody got the code, or the account refused the order: not
                // again this session, nor for an hour; the try is not counted.
                if (r === NOBODY || r === UNKNOWN) {
                    console.info('[sources] Jellyfin du compte :', src.name, r === UNKNOWN ? 'ordre refusé par le compte' : 'code reçu par personne', ', pas de nouvel essai avant une heure');
                    autoStopped.add(src.id);
                    if (r === UNKNOWN) relayRefused = true;
                    await saveAutoTried(src.id, { ...(was || {}), backoffUntil: Date.now() + AUTO_BACKOFF_MS });
                    continue;
                }
                if (r && r.server && !r.reused) {
                    added.push(r.server.name);
                    emit('jellyfin-auto-added', { name: r.server.name });
                }
            } catch (e) {
                // Expired (nobody approved it), the server away: on offer in Sources.
                console.warn('[sources] Jellyfin du compte non ajouté :', src.name, e.message || e);
                // Nobody approved it (« Refuser », or no answer): counted; at
                // AUTO_MAX_MISSES no more by itself.
                if (e && e.expired) {
                    const rec = (await loadAutoTried())[src.id] || { at: now, ids };
                    const misses = (Number(rec.misses) || 0) + 1;
                    await saveAutoTried(src.id, { ...rec, misses });
                    if (misses >= AUTO_MAX_MISSES) console.info('[sources] Jellyfin du compte :', src.name, ': plus d\'essai automatique (Sources › « Sans mot de passe »)');
                }
            }
        }
        return added;
    }
    // This device may have that server already, at another address: a row of
    // the same user with the server's Id, or one whose server's Id is unknown
    // here (asked of its own address first, kept once known). An unknown one
    // may be that server or any other: nothing proves which, so nothing is
    // asked for (the source stays on offer in Sources). The same server shown
    // by its covers is offered already (offerAccountAddresses, sameLibraryAt).
    async function maybeHere(src) {
        const mates = servers.filter((s) => s.kind === 'jellyfin' && sameUser(s.username, src.username));
        const has = () => !!src.key && mates.some((s) => knownJellyfinId(s) === src.key);
        if (has()) return true;
        for (const s of mates) if (!knownJellyfinId(s)) await localJellyfinId(s);
        return has() || mates.some((s) => !knownJellyfinId(s));
    }
    // The name told to the other devices: no hidden character, 60 at most
    // (whole characters).
    function plainName(name) {
        let out = '';
        for (const ch of String(name || '').replace(new RegExp(HIDDEN_CHARS.source, 'gu'), '').trim()) {
            if (out.length + ch.length > 60) break;
            out += ch;
        }
        return out.trim();
    }
    // What goes to the other devices, by kaona-api's rules (an address that is
    // not https, or not as the API wants it: the server's Id alone). Null when
    // nothing would be taken.
    function relayArgs({ key, url, code, name, user }) {
        return cleanQuickConnectArgs({ key, url, code, name, user }) || (key ? cleanQuickConnectArgs({ key, url: '', code, name, user }) : null);
    }
    // The https addresses first (the code read there cannot be one another
    // host made up), an http one only when no https one answers. A code read
    // at an http address goes without it (the server's Id alone): the
    // approving device then always asks, and says so. While the code waits
    // it is shown on this device ('jellyfin-code': { id, name, code }, then
    // the same with code '' once done), for the other device's user to
    // compare with the 3 digits its question gives. NO_ANSWER: no address
    // that could be told answered; QC_OFF: one answered, Quick Connect off.
    async function autoConnectOne(src, { sendOrder, name, online, intervalMs, timeoutMs }) {
        const key = /^[A-Za-z0-9-]{1,64}$/.test(String(src.key || '')) ? String(src.key) : '';
        const label = plainName(name);
        const user = String(src.username || '');
        const isHttps = (u) => /^https:\/\//i.test(u);
        const urls = [src.url, src.spare].filter(Boolean).map(normalizeJellyfinUrl).filter((u, i, all) => all.indexOf(u) === i);
        let asked = 0;
        let off = 0; // addresses that answered with Quick Connect turned off
        for (const url of [...urls.filter(isHttps), ...urls.filter((u) => !isHttps(u))]) {
            // Nothing to know the server by, as the API would take it: the next address.
            if (!relayArgs({ key, url, code: '000000', name: label, user })) continue;
            asked++;
            // An address away may not even fail: a few seconds, then the next.
            const qc = await within(quickConnectState(url, platform.fetchImpl), 8000, 'away');
            if (qc === 'off') off++;
            if (qc !== 'on') continue;
            // Added meanwhile (a click in Sources, a sync): nothing to ask.
            if (servers.some((x) => isAccountSource(x, src))) return null;
            // Nobody online any more to take the code: none asked of Jellyfin.
            if (!online().length) return NOT_YET;
            const run = await quickConnectAt(src, url, { intervalMs, timeoutMs });
            const stop = () => { run.cancel(); run.done.catch(() => {}); };
            const args = relayArgs({ key, url, code: run.code, name: label, user });
            if (!args) { stop(); return null; }
            emit('jellyfin-code', { id: src.id, name: src.name, code: run.code });
            try {
                let reached;
                try {
                    reached = await sendOrder(args);
                } catch (e) {
                    stop();
                    // The account refused the order itself (400): a kaona-api that
                    // does not know it, or arguments it does not take.
                    if (e && e.status === 400) return /commande inconnue|unknown command/i.test(String(e.message)) ? UNKNOWN : NOBODY;
                    throw e;
                }
                if (Number(reached) === 0) { stop(); return NOBODY; }
                const server = await run.done;
                return server ? { server, reused: run.reused } : null;
            } finally {
                emit('jellyfin-code', { id: src.id, name: src.name, code: '' });
            }
        }
        return asked ? (off ? QC_OFF : NO_ANSWER) : null;
    }

    /// This device's Jellyfin row, signed in as `user` (without case), for a
    /// server another device names: by the server's Id this device knows
    /// already, else by its address or spare address (a known Id that
    /// differs is another server). Nothing is asked of the network. Null
    /// when none.
    async function jellyfinFor({ key = '', url = '', user = '' } = {}) {
        await loadJfIds();
        const k = String(key || '');
        const u = url ? normalizeJellyfinUrl(url) : '';
        const rows = servers.filter((s) => s.kind === 'jellyfin' && s.token && client(s.id) && sameUser(s.username, user));
        if (k) for (const s of rows) if (knownJellyfinId(s) === k) return s;
        if (!u) return null;
        for (const s of rows) {
            const id = knownJellyfinId(s);
            if (k && id && id !== k) continue;
            if (normalizeJellyfinUrl(s.url) === u || spareUrls[s.id] === u) return s;
        }
        return null;
    }

    // Is this row's Jellyfin user an administrator of its server? Asked once
    // per row and session; null when the server does not say (then the
    // approving device asks its user, whatever its setting).
    const adminOf = new Map(); // server id -> boolean
    async function jellyfinIsAdmin(serverId) {
        if (adminOf.has(serverId)) return adminOf.get(serverId);
        const c = client(serverId);
        if (!c || typeof c.isAdministrator !== 'function') return null;
        const v = await within(c.isAdministrator().catch(() => null), 8000, null);
        if (typeof v === 'boolean') adminOf.set(serverId, v);
        return typeof v === 'boolean' ? v : null;
    }

    /// « Autoriser un appareil »: this device's Jellyfin approves a code.
    async function authorizeQuickConnect(serverId, code) {
        const c = client(serverId);
        if (!c || typeof c.authorizeQuickConnect !== 'function') throw new Error(tr('library.quickConnect.authorizeJellyfinOnly'));
        return c.authorizeQuickConnect(code);
    }
    async function quickConnectAvailable(url) { return quickConnectEnabled(normalizeJellyfinUrl(url), platform.fetchImpl); }

    // ----- Emby and Plex ----------------------------------------------------
    // Both are the user's own servers, kept on this device only. Emby: the
    // password is used once, here, for a token (like Jellyfin). Plex: no
    // password at all, plex.tv gives a token once the PIN is approved on its
    // page. Only the token is kept.
    async function addEmby({ name, url, username, password }) {
        const clean = normalizeJellyfinUrl(url);
        if (platform.kind === 'web' && typeof location !== 'undefined' && location.protocol === 'https:' && /^http:/i.test(clean)) throw new Error(tr('library.addServer.mixedContent'));
        await ensureDeviceId();
        const info = await probeEmby(clean, platform.fetchImpl);
        if (!info) throw new Error(tr('library.emby.notFound'));
        const probe = createJellyfin({ url: clean, deviceId, fetchImpl: platform.fetchImpl, flavor: 'emby' });
        const auth = await probe.authenticate(username, password);
        const dup = servers.find((x) => x.kind === 'emby' && x.url === clean && String(x.username || '') === String(username || ''));
        if (dup) await removeServer(dup.id, { sync: false });
        const server = {
            id: 's' + hash(clean + '|' + username + '|' + Date.now()),
            kind: 'emby',
            name: String(name || '').trim() || String(info.ServerName || '').trim() || new URL(clean).host,
            url: clean,
            username,
            token: auth.token,
            salt: auth.userId,
            addedAt: Date.now(),
        };
        if (info.Id) srcState.keys[server.id] = String(info.Id);
        saveSourceState();
        await db.servers.add(server);
        servers = named(await db.servers.list());
        connect(server);
        emit('servers');
        await loadServerAlbums(server.id);
        return server;
    }
    // « Se connecter avec Plex »: { authUrl, code, done, cancel }. `done` ends with the account's
    // Plex servers, [{ name, machineId, token, connections }], to choose from (addPlexServer).
    async function plexSignIn() {
        const clientId = await ensureDeviceId();
        const pin = await startPlexSignIn({ clientId, fetchImpl: platform.fetchImpl });
        let cancelled = false;
        const done = (async () => {
            const until = Date.now() + 5 * 60 * 1000;
            while (!cancelled && Date.now() < until) {
                const token = await pollPlexSignIn({ id: pin.id, code: pin.code, clientId, fetchImpl: platform.fetchImpl });
                if (token) {
                    const [list, user] = await Promise.all([plexServers({ token, clientId, fetchImpl: platform.fetchImpl }), plexAccountName({ token, clientId, fetchImpl: platform.fetchImpl })]);
                    return { token, user, servers: list };
                }
                await new Promise((r) => setTimeout(r, 2000));
            }
            if (cancelled) return null;
            throw new Error(tr('plex.pinExpired'));
        })();
        return { authUrl: pin.authUrl, code: pin.code, done, cancel: () => { cancelled = true; } };
    }
    async function addPlexServer({ name, url, token, user = '', machineId = '' }) {
        const clean = normalizePlexUrl(url);
        const clientId = await ensureDeviceId();
        const probe = createPlex({ url: clean, token, clientId, fetchImpl: platform.fetchImpl });
        await probe.ping();
        const dup = servers.find((x) => x.kind === 'plex' && ((machineId && srcState.keys[x.id] === machineId) || x.url === clean));
        // The same server and person (or one plex.tv did not name): that source, at the address that answers now (its
        // songs, its downloads stay).
        if (dup && machineId && srcState.keys[dup.id] === machineId && (!user || !dup.username || sameUser(dup.username, user))) {
            await applyAddress(dup, { url: clean, token });
            await loadServerAlbums(dup.id);
            return serverById(dup.id);
        }
        if (dup) await removeServer(dup.id, { sync: false });
        const server = {
            id: 's' + hash(clean + '|plex|' + Date.now()),
            kind: 'plex',
            name: String(name || '').trim() || new URL(clean).host,
            url: clean,
            username: String(user || ''),
            token,
            salt: '',
            addedAt: Date.now(),
        };
        if (machineId) srcState.keys[server.id] = machineId;
        saveSourceState();
        await db.servers.add(server);
        servers = named(await db.servers.list());
        connect(server);
        emit('servers');
        await loadServerAlbums(server.id);
        return server;
    }

    async function addServer({ name, url, username, password }, { account = null } = {}) {
        const clean = normalizeUrl(url);
        // A page served in https cannot talk to an http server (mixed content):
        // say so, instead of the bare "Failed to fetch" the browser would give.
        if (platform.kind === 'web' && typeof location !== 'undefined' && location.protocol === 'https:' && /^http:/i.test(clean)) {
            throw new Error(tr('library.addServer.mixedContent'));
        }
        const unreachable = (e) => {
            if (e instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(String(e && e.message))) {
                if (platform.kind !== 'web') return new Error(tr('library.addServer.unreachable'));
                // An address of the home network in https: the server there
                // speaks http only (Jellyfin on 8096, Navidrome on 4533).
                let host = '';
                try { host = new URL(clean).hostname; } catch { /* bad address */ }
                if (/^(\d{1,3}\.){3}\d{1,3}$|^\[|\.local$|\.lan$|\.home$|^localhost$/i.test(host)) {
                    return new Error(tr('library.addServer.httpOnlyLocal'));
                }
                return new Error(tr('library.addServer.unreachableBrowser'));
            }
            return e;
        };
        // A Jellyfin answers /System/Info/Public; anything else is taken for
        // a Subsonic server. Either way the password is used once, here.
        await ensureDeviceId();
        let server;
        const jellyfin = await probeJellyfin(clean, platform.fetchImpl);
        if (jellyfin) {
            const jf = createJellyfin({ url: normalizeJellyfinUrl(clean), deviceId, fetchImpl: platform.fetchImpl });
            let auth;
            try { auth = await jf.authenticate(username, password); } catch (e) { throw unreachable(e); }
            // The same server here already, at another address: that source, at
            // the new address (its id, its songs, its downloads stay).
            const same = jellyfin.Id && servers.find((x) => x.kind === 'jellyfin' && srcState.keys[x.id] === jellyfin.Id && String(x.username || '') === String(username || ''));
            if (same) {
                forgetKeptAddress(same.id);
                setAsked(same.id, null);
                await applyAddress(same, { url: normalizeJellyfinUrl(clean), token: auth.token, salt: auth.userId });
                await setServerMusic(same.id, true); // added by hand
                pushSourceChange(serverById(same.id));
                return serverById(same.id);
            }
            server = {
                id: 's' + hash(clean + '|' + username + '|' + Date.now()),
                kind: 'jellyfin',
                name: String(name || '').trim() || niceServerName(jellyfin.ServerName, clean, 'jellyfin'),
                url: normalizeJellyfinUrl(clean),
                username,
                token: auth.token,
                salt: auth.userId,
                addedAt: Date.now(),
            };
        } else {
            const creds = credentialsFor(password);
            const probe = createSubsonic({ url: clean, username, ...creds, fetchImpl: platform.fetchImpl });
            try { await probe.ping(); } catch (e) { throw unreachable(e); }
            server = {
                id: 's' + hash(clean + '|' + username + '|' + Date.now()),
                kind: 'subsonic',
                name: String(name || '').trim() || new URL(clean).host,
                url: clean,
                username,
                token: creds.token,
                salt: creds.salt,
                addedAt: Date.now(),
            };
        }
        // Its id on the account: the account's source it comes from (or the
        // same server's, by its own id), else its own.
        if (jellyfin && jellyfin.Id) srcState.keys[server.id] = jellyfin.Id;
        const twin = account || accountSources.find((src) => isAccountSource(server, src));
        srcState.ids[server.id] = twin ? twin.id : derivedSourceId(server);
        saveSourceState();
        await db.servers.add(server);
        servers = named(await db.servers.list());
        connect(server);
        emit('servers');
        pushSource(server, twin || null);
        await loadServerAlbums(server.id);
        return server;
    }

    // `account`: the account's source this one comes from. Its artists are
    // kept as they are there (none: the whole catalogue), so the source keeps
    // its account id; typed by hand, none means the default artists.
    async function addUppwind({ url, artists } = {}, { account = null } = {}) {
        const clean = normalizeUppwindUrl(url);
        const list = parseArtists(artists);
        const wanted = (account || list.length) ? list : UPPWIND_DEFAULT_ARTISTS;
        const probe = createUppwindCatalog({ url: clean, artists: wanted, fetchImpl: platform.fetchImpl });
        await probe.ping();
        const server = {
            id: 'u' + hash(clean + '|' + Date.now()),
            kind: 'uppwind',
            name: 'Catalogue Uppwind',
            url: clean,
            username: account ? String(account.username || '') : wanted.join(', '),
            token: '',
            salt: '',
            addedAt: Date.now(),
        };
        // Its id on the account: the account's source it comes from, kept even when its address was written
        // otherwise there (a former address of the catalogue, read as the current one).
        if (account && account.id) { srcState.ids[server.id] = account.id; saveSourceState(); }
        await db.servers.add(server);
        servers = named(await db.servers.list());
        clients.set(server.id, probe); // the catalogue is already loaded
        emit('servers');
        pushSource(server, account);
        await loadServerAlbums(server.id);
        return server;
    }

    // The demonstration catalogue: once, on a first installation (no server, no local song yet; the iPhone's own
    // folder of the app, empty, does not count) and when an address was given by the configuration, a read-only
    // source named « Catalogue Uppwind ». An app that already has music of its own never gets it, an update included.
    // Hidden in one gesture (Réglages › Sources, or its row in the sidebar: setServerMusic off, kept on this device);
    // removed, it does not come back.
    const DEMO_MUSIC_KEY = 'demo:music';
    async function ensureDemoCatalogue(url) {
        const base = String(url || '').trim();
        if (!base) return null;
        const done = await db.settings.get(DEMO_MUSIC_KEY, null).catch(() => null);
        if (done) return null;
        if (servers.length || local.size) { await db.settings.set(DEMO_MUSIC_KEY, { id: '' }); return null; }
        const clean = normalizeUppwindUrl(base);
        const probe = createUppwindCatalog({ url: clean, artists: [], fetchImpl: platform.fetchImpl });
        await probe.ping();
        const server = { id: 'u' + hash(clean + '|demo'), kind: 'uppwind', name: 'Catalogue Uppwind', url: clean, username: '', token: '', salt: '', addedAt: Date.now() };
        demoId = server.id;
        await db.settings.set(DEMO_MUSIC_KEY, { id: server.id });
        await db.servers.add(server);
        servers = named(await db.servers.list());
        clients.set(server.id, probe);
        emit('servers');
        await loadServerAlbums(server.id);
        return server;
    }

    // ----- Sources on the account ------------------------------------------
    // A source has one id across devices: its kind, address and user. That,
    // plus its name, is all Kaona tells the account about it; the password is
    // typed again on each device, once, and the token it yields stays there.

    const derivedSourceId = (s) => 'src:' + hash(`${s.kind || 'subsonic'}|${s.url}|${s.username || ''}`);
    // A source's id on the account, kept from the first time: its address may
    // change, it stays the same source (and its songs' references stay good).
    const accountSourceId = (s) => (s && s.id && srcState.ids[s.id]) || derivedSourceId(s);
    // What this device knows of its sources and the account's (sources:state):
    // the account id of each row, the Jellyfin servers' own ids, the account's
    // last change applied to each row, the account's ids seen last time, and
    // the account's own addresses of a row kept at another one (accountAddr:
    // row id -> { url, spare }, toAccountSource), the account's addresses
    // waiting for a yes (asked: row id -> { url, spare }, askAddress), and the
    // spare ones refused (refused: row id -> addresses).
    const SOURCE_STATE = 'sources:state';
    const noSourceState = () => ({ ids: {}, keys: {}, applied: {}, seen: null, accountAddr: {}, asked: {}, refused: {} });
    let srcState = noSourceState();
    async function loadSourceState() {
        demoId = String((await db.settings.get(DEMO_MUSIC_KEY, null).catch(() => null))?.id || '');
        srcState = { ...noSourceState(), ...((await db.settings.get(SOURCE_STATE, null).catch(() => null)) || {}) };
        for (const k of ['accountAddr', 'asked', 'refused']) if (!srcState[k] || typeof srcState[k] !== 'object') srcState[k] = {};
        let pinned = false;
        for (const s of servers) if (!srcState.ids[s.id]) { srcState.ids[s.id] = derivedSourceId(s); pinned = true; }
        if (pinned) saveSourceState();
    }
    const saveSourceState = () => db.settings.set(SOURCE_STATE, srcState).catch(() => {});
    // A track id that means the same on every device of the account: the
    // server's account source plus the server's own id. Local files keep their
    // id (it only matches on the same machine).
    function portableRef(id) {
        const p = parseId(id);
        if (p.kind === 'sub') {
            const s = serverById(p.serverId);
            return s ? `${accountSourceId(s)}:${p.songId}` : null;
        }
        if (p.kind === 'local') return String(id);
        return null;
    }
    // Back from a reference to this device's id, or null when the source (or
    // the local file) is not here.
    function idFromRef(ref) {
        const m = /^(src:[^:]+):(.+)$/.exec(String(ref || ''));
        if (m) {
            let s = servers.find((x) => accountSourceId(x) === m[1]);
            // Another source of the account for the same server (its own id): this one.
            if (!s) { const src = accountSources.find((x) => x.id === m[1]); s = src ? servers.find((x) => isAccountSource(x, src)) : null; }
            return s ? subTrackId(s.id, m[2]) : null;
        }
        if (String(ref).startsWith('local:')) { const id = idAliases[ref] || String(ref); return local.has(id) ? id : null; }
        return null;
    }

    // A row kept at another address than its account source's own (a Jellyfin
    // added at the https spare, tried first: quickConnectAt; an address of the
    // account waiting for a yes here, or refused: followAddress) reports the
    // account's addresses, not its own: a push from here (a sign-in, a spare)
    // never moves the other devices. Until its address is changed on this
    // device (changeServerAddress).
    const keptAddress = (s) => (s && srcState.accountAddr && srcState.accountAddr[s.id]) || null;
    const toAccountSource = (s) => {
        const kept = keptAddress(s);
        return { id: accountSourceId(s), kind: s.kind || 'subsonic', name: s.name, url: kept ? kept.url : s.url, username: s.username || '', addedAt: s.addedAt || Date.now(), ...(s.kind === 'jellyfin' ? { key: srcState.keys[s.id] || '', spare: kept ? kept.spare || '' : spareUrls[s.id] || '' } : {}) };
    };

    // The Uppwind catalogue as a device reads it: its address and its artists.
    // An account source written otherwise (by hand, another version: no
    // scheme, a trailing slash, another id) is still the same catalogue.
    const catalogueKey = (s) => (s.kind === 'uppwind'
        ? normalizeUppwindUrl(s.url) + '|' + parseArtists(s.username).map((a) => a.toLowerCase()).join(',')
        : null);
    // Is this device's row that source of the account?
    function isAccountSource(row, src) {
        if (accountSourceId(row) === src.id) return true;
        // The account's address of a Jellyfin of this device, taken as its spare.
        if (row.kind === 'jellyfin' && src.kind === 'jellyfin' && spareUrls[row.id] && src.url
            && normalizeJellyfinUrl(src.url) === spareUrls[row.id] && sameUser(row.username, src.username)) return true;
        // The same Jellyfin server at another address (its own id).
        if (src.key && srcState.keys[row.id] === src.key && (src.kind || 'subsonic') === row.kind && String(src.username || '') === String(row.username || '')) return true;
        const key = catalogueKey(row);
        return key !== null && (src.kind || 'subsonic') === row.kind && key === catalogueKey(src);
    }
    // The ids the account knows this row by: its own, and those of the
    // account's sources it stands for.
    const accountIdsOf = (row) => [...new Set([accountSourceId(row), ...accountSources.filter((src) => isAccountSource(row, src)).map((src) => src.id)])];
    function markLocal() {
        accountSources = accountSources.map((r) => ({ ...r, local: servers.some((x) => isAccountSource(x, r)) }));
        emit('account-sources');
    }

    // `account`: the account's source it was added from, which is on the
    // account already: nothing to send (its id may not be this row's).
    function pushSource(server, account = null) {
        // Added on this device: no longer one it refused.
        for (const id of account ? [account.id, accountSourceId(server)] : [accountSourceId(server)]) setDeclined(id, false).catch(() => {});
        if (!kaona.isSignedIn() || deviceOnly(server)) return;
        if (account) { markLocal(); return; }
        kaona.putSource(toAccountSource(server)).then(() => syncSources()).catch((e) => console.warn('[sources]', e));
    }

    // ----- The account's services on every device ---------------------------
    // SoundCloud, Spotify and the Uppwind catalogue need no password: once on
    // the account, every signed-in device adds them by itself, at start and at
    // sign-in. One removed by hand on a device stays off there (`declined`,
    // kept on the device) until it is added again. Jellyfin and Subsonic still
    // ask for their password once per device.
    const AUTO_KINDS = new Set(['soundcloud', 'spotify', 'uppwind']);
    const DECLINED_KEY = 'sources:declined';
    let declined = null;
    const autoAdding = new Map(); // account source id -> the add in progress
    async function declinedIds() {
        if (!declined) declined = new Set(await db.settings.get(DECLINED_KEY, []));
        return declined;
    }
    async function setDeclined(id, on) {
        const d = await declinedIds();
        if (on === d.has(id)) return;
        if (on) d.add(id); else d.delete(id);
        await db.settings.set(DECLINED_KEY, [...d]);
    }
    async function autoAddFromAccount() {
        const d = await declinedIds();
        const added = [];
        for (const src of accountSources) {
            if (src.local || !AUTO_KINDS.has(src.kind) || d.has(src.id)) continue;
            // Another sync is adding it: this one waits for it (and does not count it).
            if (autoAdding.has(src.id)) { await autoAdding.get(src.id).catch(() => {}); continue; }
            // Added meanwhile (another sync, a click): the list above is a snapshot.
            if (servers.some((x) => isAccountSource(x, src))) continue;
            // A service that has its source here already (another link id).
            if ((src.kind === 'soundcloud' || src.kind === 'spotify') && serviceServer(src.kind)) continue;
            const adding = addFromAccount(src);
            autoAdding.set(src.id, adding);
            try {
                const server = await adding;
                if (server) added.push(server.name);
            } catch (e) {
                // Not linked any more, the catalogue away: it stays on offer in Sources.
                console.warn('[sources] ajout automatique impossible :', src.name, e.message || e);
            } finally {
                autoAdding.delete(src.id);
            }
        }
        if (added.length) emit('account-added', { names: added });
        return added;
    }

    /// « Retirer » on this device only: an account service (or the account's
    /// Jellyfin, which comes back by Quick Connect) is not added back here by
    /// itself; the account and the other devices keep it.
    async function removeFromDevice(id) {
        const s = serverById(id);
        if (s && kaona.isSignedIn() && (AUTO_KINDS.has(s.kind) || s.kind === 'jellyfin')) for (const sid of accountIdsOf(s)) await setDeclined(sid, true);
        await removeServer(id);
    }

    /// « Retirer »: off this device and the account, so off every device of
    /// the account. SoundCloud and Spotify keep their own way (their link).
    async function removeEverywhere(id) {
        const s = serverById(id);
        if (!s) return;
        if (s.kind === 'soundcloud' || s.kind === 'spotify' || deviceOnly(s) || !kaona.isSignedIn()) return removeFromDevice(id);
        const ids = accountIdsOf(s);
        await removeServer(id, { sync: false });
        for (const sid of ids) await kaona.forgetSource(sid).catch(() => {});
        await syncSources().catch(() => {});
    }

    /// A new address for a server (Réglages › Sources): the same source, its
    /// songs and downloads kept, the new address on every device (an Emby is on this one only). A Jellyfin's or an
    /// Emby's that leads to another host is refused, before anything is kept or sent.
    async function changeServerAddress(id, url) {
        const s = serverById(id);
        if (!s || !['jellyfin', 'emby', 'subsonic'].includes(s.kind)) throw new Error(tr('library.address.notServer'));
        if (s.kind === 'jellyfin') {
            const clean = normalizeJellyfinUrl(String(url || '').trim());
            const info = await probeJellyfin(clean, platform.fetchImpl, { own: true });
            if (!info) throw new Error(tr('library.address.unreachable'));
            await loadJfIds();
            if (!knownJellyfinId(s)) await localJellyfinId(s); // asked at the address it leaves
            await refuseOtherJellyfin(s, info);
            // Nothing here tells it is the same server: the session stays behind, and is signed in again there.
            const own = await ownServerAt(s, clean);
            if (info.Id) await keepJellyfinId(id, String(info.Id));
            await applyAddress(s, { url: clean, ...(own ? {} : { token: '' }) });
        } else if (s.kind === 'emby') {
            const clean = normalizeJellyfinUrl(String(url || '').trim());
            const info = await probeEmby(clean, platform.fetchImpl, { own: true });
            if (!info) throw new Error(tr('library.emby.notFound'));
            const known = srcState.keys[id] || '';
            if (known && String(info.Id) !== String(known)) throw new Error(tr('library.address.otherEmby'));
            // Its Id not known here: the session stays behind, and is signed in again there (reconnectServer).
            await applyAddress(s, { url: clean, ...(known ? {} : { token: '' }) });
        } else {
            const clean = normalizeUrl(url);
            await createSubsonic({ url: clean, username: s.username, token: s.token, salt: s.salt, fetchImpl: platform.fetchImpl }).ping();
            await applyAddress(s, { url: clean });
        }
        // Its address chosen here: from now on the one the account gets.
        forgetKeptAddress(id);
        setAsked(id, null);
        pushSourceChange(serverById(id));
        return serverById(id);
    }
    // The row at its new address (or name, token): kept, its client made again.
    async function applyAddress(s, { url, name, token, salt } = {}) {
        await db.servers.update(s.id, { url, name, token, salt });
        servers = named(await db.servers.list());
        if (token) setExpired(s.id, false);
        const now = serverById(s.id);
        if (!now) return;
        if (url && url !== s.url) { switchedAddress(s.id, url); moved.delete(s.id); }
        connect(now);
        if (url && url !== s.url && !offlineNow()) loadServerAlbums(s.id).catch(() => {});
        emit('servers');
    }
    // What changed here goes to the account (the others follow at their sync).
    function pushSourceChange(s) {
        if (!s || !kaona.isSignedIn() || deviceOnly(s)) return;
        kaona.putSource(toAccountSource(s)).then(() => syncSources({ auto: false })).catch((e) => console.warn('[sources]', e));
    }
    // The account's changes made on another device, here: a name; a new address
    // or a spare one, asked about first (askAddress: this row's session would
    // go there); a source removed there goes here too. Only what
    // changed after this device last looked (a device's own address is not
    // overwritten the first time), and only a source this device saw on the
    // account before (one added here and not sent yet stays).
    async function followAccount() {
        const email = ((kaona.me && kaona.me()) || {}).email || '';
        const seen = new Set(srcState.seen && srcState.seen.email === email ? srcState.seen.ids : []);
        const removed = [], changed = [];
        for (const row of [...servers]) {
            if (row.kind === 'soundcloud' || row.kind === 'spotify' || deviceOnly(row)) continue;
            const mine = accountSourceId(row);
            const src = accountSources.find((x) => x.id === mine) || accountSources.find((x) => isAccountSource(row, x));
            if (!src) {
                if (seen.has(mine)) { removed.push(row.name); await removeServer(row.id, { sync: false }); }
                continue;
            }
            const at = Number(src.updatedAt) || 0;
            const was = srcState.applied[row.id] || 0;
            if (was && at > was) {
                if (row.kind === 'uppwind') {
                    // No session of its own: its address and its name follow.
                    const url = src.url && src.url !== row.url ? src.url : '';
                    if (url || (src.name && src.name !== row.name)) { await applyAddress(row, { url: url || undefined, name: src.name }); changed.push(src.name || row.name); }
                } else if (await followAddress(row, src)) changed.push(src.name || row.name);
            }
            srcState.applied[row.id] = Math.max(at, was);
        }
        srcState.seen = { email, ids: accountSources.map((x) => x.id) };
        saveSourceState();
        if (removed.length || changed.length) emit('sources-followed', { removed, changed });
    }
    function forgetKeptAddress(id) {
        if (!srcState.accountAddr || !srcState.accountAddr[id]) return;
        const rest = { ...srcState.accountAddr };
        delete rest[id];
        srcState.accountAddr = rest;
        saveSourceState();
    }
    // An address of the account as it is shown, compared and used: http(s), without a user name in it. '' otherwise.
    function plainAddress(url, kind) {
        if (!String(url || '').trim()) return '';
        try {
            const u = new URL(kind === 'jellyfin' ? normalizeJellyfinUrl(url) : normalizeUrl(url));
            if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) return '';
            return u.href.replace(/\/+$/, '');
        } catch { return ''; }
    }
    // The addresses of the account this device was not told to use: kept (srcState.asked) until the user says yes
    // (acceptAddress) or no (keepAddress), on the server's row in Sources. The row's session goes to none before.
    const askedOf = (id) => (srcState.asked && srcState.asked[id]) || null;
    const keptOut = (id, url) => !!url && ((srcState.refused && srcState.refused[id]) || []).includes(url);
    function setAsked(id, what) {
        const { url = '', spare = '' } = what || {};
        const { [id]: had, ...rest } = srcState.asked || {};
        if (!had && !url && !spare) return;
        srcState.asked = url || spare ? { ...rest, [id]: { url, spare } } : rest;
        saveSourceState();
        emit('account-sources');
    }
    function askAddress(row, what) {
        if (!what.url && !what.spare) return;
        const had = askedOf(row.id) || {};
        setAsked(row.id, what);
        if ((had.url || '') !== (what.url || '') || (had.spare || '') !== (what.spare || '')) emit('address-asked', { serverId: row.id });
    }
    /// { url, spare } waiting for a yes on this row ('' for the one that does not change), or null.
    const askedAddress = (id) => { const a = askedOf(id); return a ? { ...a } : null; };
    async function saveSpare(id, spare) {
        spareUrls = { ...spareUrls };
        if (spare) spareUrls[id] = spare; else delete spareUrls[id];
        await db.settings.set(SPARE_KEY, spareUrls).catch(() => {});
        const c = client(id);
        if (c && typeof c.setFallback === 'function') c.setFallback(spare);
    }
    /// Yes: the row goes to the address asked about, `shown` being what the user read (askedAddress): another one
    /// come meanwhile is asked again. Nothing is sent to the account, which has it already.
    async function acceptAddress(id, shown) {
        const row = serverById(id);
        const asked = askedOf(id);
        if (!row || !asked || !shown || asked.url !== (shown.url || '') || asked.spare !== (shown.spare || '')) throw new Error(tr('library.address.changedSince'));
        const jellyfin = row.kind === 'jellyfin';
        if (asked.url && jellyfin) {
            const info = await probeJellyfin(asked.url, platform.fetchImpl, { own: true });
            if (!info) throw new Error(tr('library.address.unreachable'));
            await refuseOtherJellyfin(row, info);
        } else if (asked.url) {
            await createSubsonic({ url: asked.url, username: row.username, token: row.token, salt: row.salt, fetchImpl: platform.fetchImpl }).ping();
        }
        if (asked.spare) await refuseOtherJellyfin(row, await within(probeJellyfin(asked.spare, platform.fetchImpl), 8000, null));
        // Another one asked about, or the row gone, while the server answered.
        if (askedOf(id) !== asked || !serverById(id)) throw new Error(tr('library.address.changedSince'));
        const before = [row.url, spareUrls[id]].map((u) => plainAddress(u, row.kind));
        if (asked.url) await applyAddress(serverById(id), { url: asked.url });
        const now = serverById(id);
        // With it, the spare the account has: the one asked about, none, or the address this row leaves.
        const kept = srcState.accountAddr[id];
        const pair = kept && plainAddress(kept.url, row.kind) === plainAddress(now.url, row.kind) ? plainAddress(kept.spare, row.kind) : null;
        const spare = asked.spare || (jellyfin && asked.url && pair !== null && (!pair || before.includes(pair)) ? pair : before[1]);
        if (spare !== before[1]) await saveSpare(id, spare);
        // With the account's own addresses again: nothing kept aside any more.
        if (pair !== null && pair === spare) forgetKeptAddress(id);
        setAsked(id, null);
        markLocal();
        emit('servers');
        // Asked again, through the spare if its own address is away.
        if (!asked.url && !offlineNow()) loadServerAlbums(id).catch(() => {});
        return now;
    }
    /// No: the row stays where it is, and the same address is not asked about again. The account keeps its own.
    async function keepAddress(id) {
        const asked = askedOf(id);
        if (!asked) return;
        if (asked.spare) srcState.refused = { ...srcState.refused, [id]: [...new Set([...(srcState.refused[id] || []), asked.spare])].slice(-20) };
        const kept = srcState.accountAddr[id];
        if (kept && kept.direct) srcState.accountAddr = { ...srcState.accountAddr, [id]: { url: kept.url, spare: kept.spare } };
        setAsked(id, null);
    }
    // Another device changed this row's source on the account: its name is
    // taken; its addresses are compared. The account's new pair is kept for the
    // row (accountAddr) and is what this device reports of it, until the row has it.
    // Where the row would go: the account's address; for one kept at another
    // address of its source (quickConnectAt), its own when still one of them,
    // else the first https one, or an http one, as the automatic add would have
    // chosen. A Jellyfin only where this server answers with its own Id (never
    // from https to an http address that does not answer, nor to another
    // server): else the row stays as it is, its spare too. A new address is
    // asked about in every case (askAddress), only one the row uses already is
    // taken at once. Its spare: the account's other address when https. Nothing
    // is sent to the account from here. True when the row changed.
    async function followAddress(row, src) {
        const kind = row.kind;
        const jellyfin = kind === 'jellyfin';
        const aside = keptAddress(row);
        const kept = aside || { url: row.url, spare: spareUrls[row.id] || '', direct: true };
        let did = false;
        if (src.name && src.name !== row.name) { await applyAddress(row, { name: src.name }); did = true; }
        const next = { url: String(src.url || ''), spare: jellyfin ? String((src.spare === undefined ? kept.spare : src.spare) || '') : '', ...(kept.direct ? { direct: true } : {}) };
        // The same pair (a name changed, a device's own push of it): the row stays as it is.
        if (!next.url || (next.url === String(kept.url || '') && next.spare === String(kept.spare || ''))) return did;
        // What waited for a yes is the account's no more.
        setAsked(row.id, null);
        const left = (what) => console.warn(`[sources] ${what} du compte non suivie (autre serveur ou injoignable) :`, row.name);
        const plain = (u) => plainAddress(u, kind);
        const same = async (u) => !jellyfin || within(sameJellyfinAt(row, u), 10000, false);
        const isHttps = (u) => /^https:\/\//i.test(u);
        const here = plain(row.url);
        const had = plain(spareUrls[row.id]);
        const addrs = [next.url, next.spare].map(plain).filter((u, i, all) => u && all.indexOf(u) === i);
        let to = kept.direct ? plain(next.url) : addrs.includes(here) ? here : addrs.find(isHttps) || plain(next.url);
        const stays = !to || (to !== here && !(await same(to)));
        if (stays) { left('adresse'); to = here; }
        const home = to === plain(next.url);
        let spare = stays ? had : home ? plain(next.spare) : addrs.find((u) => u !== to && isHttps(u)) || '';
        if (spare && spare !== had && spare !== here && !(await same(spare))) { left('adresse de secours'); spare = had; }
        if (spare === to) spare = '';
        const ownAddress = (u) => u === here || u === had;
        const newSpare = ownAddress(spare) ? '' : spare;
        const ask = to !== here && !ownAddress(to) ? { url: to, spare: newSpare } : newSpare ? { spare: newSpare } : null;
        if (ask || aside) srcState.accountAddr = { ...srcState.accountAddr, [row.id]: next };
        if (home && !ask) forgetKeptAddress(row.id);
        if (!ask || !ask.url) {
            // Gone from the account, or one of the two it had: taken at once. A new one waits.
            const now = ask ? '' : spare;
            if (now !== had) { await saveSpare(row.id, now); did = true; }
            if (to !== here) { await applyAddress(serverById(row.id) || row, { url: to }); did = true; }
        }
        saveSourceState();
        if (ask) askAddress(row, ask);
        return did;
    }

    // Pulls the account's list and marks what this device already has. With
    // `push`, the device's own sources go up first: for the sign-in of a
    // device that already had some.
    // SoundCloud and Spotify are the account's own links: a row whose link this account does not have is not told to it.
    async function isAccounts(s) {
        if (s.kind !== 'soundcloud' && s.kind !== 'spotify') return true;
        try { return !!(await service(s.kind).status()).linked; } catch { return false; }
    }

    async function syncSources({ push = false, auto = true } = {}) {
        if (!kaona.isSignedIn()) {
            if (accountSources.length) { accountSources = []; emit('account-sources'); }
            return accountSources;
        }
        syncingSources++;
        try {
            if (push) for (const s of servers.filter((x) => !deviceOnly(x))) if (await isAccounts(s)) await kaona.putSource(toAccountSource(s));
            accountSources = await kaona.listSources();
            await followAccount();
            markLocal();
            if (auto) await autoAddFromAccount();
            await offerAccountAddresses().catch((e) => console.warn('[sources] adresse du compte :', e.message || e));
        } finally {
            syncingSources--;
        }
        // The sources are known: the playlists' songs can be resolved.
        schedulePlaylistSync(300);
        // Done, the addresses offered: the account's Jellyfin missing here can be
        // asked for (autoConnectAccountJellyfin; main.js listens here).
        if (!syncingSources) {
            if (autoAgain && !autoRun) { const again = autoAgain; autoAgain = null; autoConnectAccountJellyfin(again).catch(() => {}); }
            for (const f of [...syncedHooks]) { try { f(); } catch (e) { console.warn('[sources]', e); } }
        }
        return accountSources;
    }
    // Called after each sync of the account's sources has ended.
    const syncedHooks = new Set();
    function onSourcesSynced(f) { syncedHooks.add(f); return () => syncedHooks.delete(f); }

    async function forgetAccountSource(id) {
        await kaona.forgetSource(id);
        return syncSources();
    }

    // Adds a source of the account on this device. The password goes to the
    // server, to compute the token kept here; the account never sees it.
    async function addFromAccount(source, { password } = {}) {
        if (source.kind === 'soundcloud' || source.kind === 'spotify') return addService(source.kind);
        if (source.kind === 'uppwind') return addUppwind({ url: source.url, artists: source.username }, { account: source });
        return addServer({ name: source.name, url: source.url, username: source.username, password }, { account: source });
    }

    // ----- Linked services: SoundCloud, Spotify ------------------------------
    // The link lives on the Kaolu Account (kaona-api is the OAuth broker): once
    // made from one device, every device signed in to the account adds the
    // source without asking the service again.

    const SERVICES = {
        soundcloud: {
            name: 'SoundCloud', home: 'https://soundcloud.com',
            status: () => kaona.soundcloudStatus(), link: (o) => kaona.soundcloudLink(o), unlink: () => kaona.soundcloudUnlink(),
            key: (u) => u.urn,
        },
        spotify: {
            name: 'Spotify', home: 'https://open.spotify.com',
            status: () => kaona.spotifyStatus(), link: (o) => kaona.spotifyLink(o), unlink: () => kaona.spotifyUnlink(),
            key: (u) => u.id,
        },
    };
    const service = (kind) => { const sv = SERVICES[kind]; if (!sv) throw new Error(tr('library.service.unknown', { kind })); return sv; };
    const serviceServer = (kind) => servers.find((s) => s.kind === kind) || null;
    const soundcloudServer = () => serviceServer('soundcloud');

    // Starts the authorization: kaona-api answers the service's page to open.
    async function linkService(kind, { returnTo } = {}) {
        const r = await service(kind).link({ returnTo });
        return r.authorizeUrl;
    }

    // Asks the account until the link is there (the user is on the service's
    // page meanwhile), then adds the source. `signal` stops the wait.
    // `ready(status)`: what the link must have (a relink for new rights waits for them).
    async function waitForService(kind, { intervalMs = 2000, timeoutMs = 10 * 60 * 1000, signal, ready = null } = {}) {
        const sv = service(kind);
        const until = Date.now() + timeoutMs;
        while (Date.now() < until) {
            if (signal && signal.aborted) return null;
            const st = await sv.status();
            if (st.linked && (!ready || ready(st))) {
                const server = await addService(kind);
                // New rights on a link already here: what uses them starts again.
                if (ready) emit('servers');
                return server;
            }
            if (st.error && !st.pending) throw new Error(st.error);
            await new Promise((r) => setTimeout(r, intervalMs));
        }
        throw new Error(tr('library.service.timeout', { name: sv.name }));
    }

    // Adds the service of the account on this device (once). An automatic
    // add and a click at the same time share the same one.
    const addingService = new Map();
    function addService(kind) {
        const existing = serviceServer(kind);
        if (existing) return Promise.resolve(existing);
        if (!addingService.has(kind)) addingService.set(kind, addServiceNow(kind).finally(() => addingService.delete(kind)));
        return addingService.get(kind);
    }
    async function addServiceNow(kind) {
        const sv = service(kind);
        const st = await sv.status();
        if (!st.linked || !st.user) {
            throw new Error(tr(st.configured === false ? 'library.service.notConfigured' : 'library.service.notLinked', { name: sv.name }));
        }
        const server = {
            id: 'c' + hash(kind + '|' + sv.key(st.user) + '|' + Date.now()),
            kind,
            name: sv.name,
            url: st.user.permalinkUrl || sv.home,
            // Spotify: the account id, stable (the display name can change).
            username: kind === 'spotify' ? (st.user.id || st.user.username) : st.user.username,
            token: '',
            salt: '',
            addedAt: Date.now(),
        };
        await db.servers.add(server);
        servers = named(await db.servers.list());
        connect(server);
        goneSpotify.delete(server.id);
        backToService(kind);
        emit('servers');
        pushSource(server);
        await loadServerAlbums(server.id);
        return server;
    }

    // Unlinks on the account (every device loses it) and removes it here.
    async function unlinkService(kind) {
        const s = serviceServer(kind);
        await service(kind).unlink();
        if (s) {
            const id = accountSourceId(s);
            await removeServer(s.id);
            await kaona.forgetSource(id).catch(() => {});
        }
        await syncSources().catch(() => {});
    }

    async function removeServer(id, { sync = true } = {}) {
        // Spotify leaving a strict account (here or on another device): what this device kept of it goes too
        // (spotify-purge.js). Never for the administrator (spotifyStrictOn is false for him).
        const gone = serverById(id);
        const purged = !!gone && gone.kind === 'spotify' && spotifyStrictOn();
        if (purged) await purgeSpotifyOf(gone).catch(() => {});
        else if (gone && ROW_KINDS.includes(gone.kind)) {
            rememberRow(gone.id, gone.kind);
            for (const [tid, t] of subTracks) if (t.serverId === id) leftSongs.set(tid, t);
        }
        await db.servers.remove(id);
        servers = named(await db.servers.list());
        clients.delete(id);
        // Its downloaded files go with it.
        await removeOffline([...offline.keys()].filter((k) => k.startsWith(`sub:${id}:`)));
        dropServerMusic(id);
        if (likedMemo) likedMemo.at = 0;
        clearSongIndex(id).catch(() => {});
        if (musicOff.has(id)) { const next = new Set(musicOff); next.delete(id); await saveMusicOff(next).catch(() => {}); }
        moved.delete(id);
        delete srcState.ids[id]; delete srcState.keys[id]; delete srcState.applied[id];
        for (const k of ['accountAddr', 'asked', 'refused']) if (srcState[k]) delete srcState[k][id];
        saveSourceState();
        emit('servers');
        emit('tracks');
        if (sync) syncSources().catch(() => {});
    }

    // The ids of a Spotify source's playlists: those read, else those of the list kept on the device.
    // A source gone this way is not written again by the player's queue (host-common.js isTransient).
    const goneSpotify = new Set();
    const spotifyGone = (...keys) => [...goneSpotify].some((id) => keys.some((k) => `${k || ''}:`.includes(`:${id}:`)));
    async function purgeSpotifyOf(server) {
        goneSpotify.add(server.id);
        emit('spotify-leaving', server.id); // the player lets its songs go first (app.js)
        const ids = new Set(serverPlaylists().filter((p) => p.serverId === server.id).map((p) => p.id));
        const raw = await db.settings.get('playlists:kept:' + server.id, null).catch(() => null);
        if (Array.isArray(raw)) for (const p of raw) if (p && p.id) ids.add(serverPlaylistId(server.id, p.id));
        spCache = {};
        clearTimeout(spCacheTimer);
        choices = Object.fromEntries(Object.entries(choices || {}).filter(([k, c]) => !String(k).startsWith(`sub:${server.id}:`) && !(c && c.snapshot && (c.snapshot.service === 'spotify' || String(c.snapshot.id || '').startsWith(`sub:${server.id}:`)))));
        altCache.clear();
        for (const id of [...unsent.keys()]) if (id.startsWith(`sub:${server.id}:`)) unsent.delete(id);
        forgetJournal(); // its lines name songs
        leftSongs.clear();
        // The rows it had before go the same way.
        for (const rowId of Object.keys(goneRows)) {
            if (goneRows[rowId] !== 'spotify') continue;
            await purgeSpotifyDevice({ db, serverId: rowId, log: (m) => console.info(m) }).catch(() => {});
            delete goneRows[rowId];
        }
        saveGoneRows();
        return purgeSpotifyDevice({ db, serverId: server.id, accountIds: accountIdsOf(server), playlistIds: [...ids], log: (m) => console.info(m) });
    }

    // What the library holds of a server's music, in memory (removed, or its music off).
    function dropServerMusic(id) {
        pendingServers.delete(id);
        subAlbums.delete(id);
        albumsChanged();
        subPlaylists.delete(id);
        subFolders.delete(id);
        for (const [tid, t] of subTracks) if (t.serverId === id) subTracks.delete(tid);
        for (const [tid, t] of indexed) if (t.serverId === id) indexed.delete(tid);
        indexedAt.delete(id);
        for (const key of [...albumTrackIds.keys()]) if (key.startsWith(`album:sub:${id}:`)) albumTrackIds.delete(key);
    }

    // A tag of blanks is no name (a Jellyfin album artist of 30 spaces).
    const filled = (...xs) => xs.map((x) => String(x == null ? '' : x).trim()).find(Boolean) || '';

    function normalizeAlbum(serverId, a) {
        const c = client(serverId);
        const artist = filled(a.artist, a.albumArtist) || 'Artiste inconnu';
        return {
            id: subAlbumId(serverId, a.id),
            source: 'sub',
            serverId,
            subId: a.id,
            title: a.name || a.title || 'Album',
            artist,
            artistKey: artistId(artist),
            year: a.year || null,
            cover: c ? c.coverUrl(a.coverArt || a.id, undefined, a.coverArt ? a.coverTag : '') : '',
            // No picture of its own: its address is a guess (requestCovers looks for one online).
            ...(a.coverArt ? {} : { coverGuess: true }),
            trackCount: a.songCount || 0,
            durationMs: (a.duration || 0) * 1000,
            addedAt: a.created ? Date.parse(a.created) || null : null,
            genres: Array.isArray(a.genres) && a.genres.length ? [...a.genres] : (a.genre ? [a.genre] : []),
            ...(a.service ? { service: a.service, permalinkUrl: a.permalinkUrl || '' } : {}),
        };
    }

    function normalizeSong(serverId, s) {
        const c = client(serverId);
        const artist = filled(s.artist, s.albumArtist) || 'Artiste inconnu';
        // In a Jellyfin folder of a playlist, with no picture of its own: the
        // folder's would stand for it; a cover found for the song does.
        const folderCover = !!s.albumId && folderAlbumIds.has(`${serverId}:${s.albumId}`) && (!s.coverArt || s.coverArt === s.albumId);
        const found = folderCover ? songCovers[`${norm(artist)}|${norm(s.title || 'Sans titre')}`] : '';
        return {
            ...(folderCover ? { folderCover: true } : {}),
            id: subTrackId(serverId, s.id),
            source: 'sub',
            serverId,
            subId: s.id,
            title: s.title || 'Sans titre',
            artist,
            album: s.album || null,
            albumArtist: filled(s.albumArtist) || null,
            albumKey: s.albumId ? subAlbumId(serverId, s.albumId) : null,
            artistKey: artistId(filled(s.albumArtist) || artist),
            trackNo: s.track ?? null,
            discNo: s.discNumber ?? null,
            year: s.year ?? null,
            genre: s.genre ?? null,
            // When it came into its playlist (Spotify): what is new for its Kaona copy (spotify-mirror.js).
            ...(s.addedAt ? { addedAt: s.addedAt } : {}),
            durationMs: (s.duration || 0) * 1000,
            // The folder's picture is a playlist's, not the song's: none rather than a wrong one.
            cover: folderCover ? (found && found !== 'none' ? found : '') : (c ? c.coverUrl(s.coverArt || s.albumId, undefined, s.coverArt ? s.coverTag : '') : ''),
            suffix: s.suffix || null,
            // Codec, kbps, Hz, bits, channels, lossless: OpenSubsonic (samplingRate,
            // bitDepth, channelCount), Jellyfin's MediaStreams, SoundCloud's format.
            ...qualityFields(s),
            // OpenSubsonic and Jellyfin (mapped by its client) say how loud it is.
            gainDb: parseGainDb(s.replayGain && s.replayGain.trackGain),
            // A streaming service's own fields (SoundCloud): access and attribution.
            ...(s.service ? { service: s.service, access: s.access || 'playable', permalinkUrl: s.permalinkUrl || '', uploader: s.uploader || '', uploaderUrl: s.uploaderUrl || '' } : {}),
            ...(s.createdAt ? { createdAt: s.createdAt } : {}),
            ...(s.isrc ? { isrc: s.isrc } : {}),
            // Who made it, as the server says (OpenSubsonic's contributors): the album's credits (credits.js).
            ...((credits) => (credits ? { serverCredits: credits } : {}))(serverCreditsOf(s)),
            ...(s.likedAt ? { likedAt: s.likedAt } : {}),
            ...(s.playCount ? { playCount: s.playCount } : {}),
            ...(s.created ? { addedAt: Date.parse(s.created) || undefined } : {}),
        };
    }

    // Every song of the Jellyfin servers, for the smart playlists (and the
    // search's filters alone): kept on the device, asked again once a day,
    // a thousand at a time.
    // Kept in parts of SONG_PART songs (cache:songs:<server> says when and how many, cache:songs:<server>:<k>
    // holds part k), read and made into tracks a slice at a time: twenty thousand songs written, read and
    // made in one go held the page for a second or more at a start (15 Nov.).
    const SONG_INDEX_TTL_MS = 20 * 3600 * 1000;
    const SONG_PART = 1000;
    const songIndexKey = (serverId) => 'cache:songs:' + serverId;
    const songPartKey = (serverId, k) => songIndexKey(serverId) + ':' + k;
    const indexed = new Map();           // id -> track, every server's
    const indexedAt = new Map();         // serverId -> when it was asked
    const indexing = new Map();          // serverId -> the request under way
    const keptReading = new Map();       // serverId -> the kept index being read
    const indexWrites = new Map();       // serverId -> the last write of its index: the next one waits for it
    async function applySongIndex(serverId, raw) {
        // Made aside, the page breathing every few milliseconds; that server's index replaced at once.
        const made = [];
        const pace = pacer();
        for (const s of raw) {
            const t = normalizeSong(serverId, s);
            // A song already known (opened, played) keeps its count of this device.
            const seen = subTracks.get(t.id);
            if (seen && seen.playCount > (t.playCount || 0)) t.playCount = seen.playCount;
            made.push(t);
            await pace();
        }
        for (const [id, t] of indexed) if (t.serverId === serverId) indexed.delete(id);
        for (const t of made) indexed.set(t.id, t);
    }
    // The index kept on the device: { at, songs } or null. One piece of an older version is read too
    // (`whole`), and written again in parts.
    async function readSongIndex(serverId) {
        const head = await db.settings.get(songIndexKey(serverId), null).catch(() => null);
        if (!head || typeof head !== 'object') return null;
        if (Array.isArray(head.songs)) return { at: head.at || 0, songs: head.songs, whole: true };
        const parts = Number(head.parts);
        if (!Number.isInteger(parts) || parts < 0) return null;
        const songs = [];
        for (let k = 0; k < parts; k++) {
            const part = await db.settings.get(songPartKey(serverId, k), null).catch(() => null);
            // A part missing (a write cut short): nothing kept, the server is asked.
            if (!Array.isArray(part)) return null;
            for (const s of part) songs.push(s);
            await breathe();
        }
        return { at: head.at || 0, songs };
    }
    // One write at a time per server; the head emptied first (a write cut short leaves no index rather
    // than a mixed one), the parts, then the head, which says when and how many. Older than the index of
    // this session, or the server gone meanwhile: not written.
    function saveSongIndex(serverId, at, songs) {
        if (db.small) return Promise.resolve();
        const run = (indexWrites.get(serverId) || Promise.resolve()).catch(() => {}).then(async () => {
            if (!serverById(serverId) || (indexedAt.get(serverId) || 0) > at) return;
            const before = await db.settings.get(songIndexKey(serverId), null).catch(() => null);
            await db.settings.set(songIndexKey(serverId), null);
            const parts = Math.ceil(songs.length / SONG_PART);
            for (let k = 0; k < parts; k++) await db.settings.set(songPartKey(serverId, k), songs.slice(k * SONG_PART, (k + 1) * SONG_PART));
            await db.settings.set(songIndexKey(serverId), { at, parts });
            const had = before && Number.isInteger(before.parts) ? before.parts : 0;
            for (let k = parts; k < had; k++) await db.settings.set(songPartKey(serverId, k), null);
        });
        indexWrites.set(serverId, run);
        run.catch(() => {}).finally(() => { if (indexWrites.get(serverId) === run) indexWrites.delete(serverId); });
        return run;
    }
    function clearSongIndex(serverId) {
        if (db.small) return Promise.resolve();
        const run = (indexWrites.get(serverId) || Promise.resolve()).catch(() => {}).then(async () => {
            const head = await db.settings.get(songIndexKey(serverId), null).catch(() => null);
            await db.settings.set(songIndexKey(serverId), null);
            const had = head && Number.isInteger(head.parts) ? head.parts : 0;
            for (let k = 0; k < had; k++) await db.settings.set(songPartKey(serverId, k), null);
        });
        indexWrites.set(serverId, run);
        run.catch(() => {}).finally(() => { if (indexWrites.get(serverId) === run) indexWrites.delete(serverId); });
        return run;
    }
    async function loadKeptIndex(serverId) {
        const kept = db.small ? null : await readSongIndex(serverId).catch(() => null);
        if (kept && Array.isArray(kept.songs)) { await applySongIndex(serverId, kept.songs); indexedAt.set(serverId, kept.at || 0); }
        else indexedAt.set(serverId, 0);
        if (kept && kept.whole) saveSongIndex(serverId, kept.at || 0, kept.songs).catch(() => {});
    }
    async function indexServerSongs(serverId, { fresh = false, wait = true } = {}) {
        const c = client(serverId);
        if (!c || typeof c.allSongs !== 'function') return;
        if (!indexedAt.has(serverId)) {
            if (!keptReading.has(serverId)) keptReading.set(serverId, loadKeptIndex(serverId).finally(() => keptReading.delete(serverId)));
            await keptReading.get(serverId);
        }
        if (offlineNow() || (!fresh && Date.now() - indexedAt.get(serverId) < SONG_INDEX_TTL_MS)) return;
        if (!indexing.has(serverId)) {
            indexing.set(serverId, (async () => {
                const songs = await c.allSongs();
                await applySongIndex(serverId, songs);
                const at = Date.now();
                indexedAt.set(serverId, at);
                // Not in the browser's few MB (local-db.js saves all at each change).
                saveSongIndex(serverId, at, songs).catch(() => {});
            })().finally(() => indexing.delete(serverId)));
        }
        // Kept songs answer at once; the first time, the server's.
        const pending = indexing.get(serverId);
        if (wait && ![...indexed.values()].some((t) => t.serverId === serverId)) await pending;
        else pending.catch((e) => console.warn('[songs]', e.message || e));
    }
    async function indexSongs(o) {
        await Promise.all(musicRows().filter((sv) => sv.kind === 'jellyfin' || sv.kind === 'emby').map((sv) => indexServerSongs(sv.id, o).catch((e) => console.warn('[songs]', e.message || e))));
        return indexed.size;
    }

    // Every server's albums again (a phone's pull to refresh).
    async function refreshServers() {
        await Promise.all(musicRows().map((sv) => loadServerAlbums(sv.id).catch((e) => emit('server-error', { serverId: sv.id, error: e }))));
    }

    // A server's albums, kept on the device from one start to the next: the
    // library shows them at once, before the server answers (then its answer).
    const albumsCacheKey = (serverId) => 'cache:albums:' + serverId;
    const pendingServers = new Set(); // servers whose albums have not come yet, at start

    // A session the server no longer accepts (401): said as such, not as a
    // server that does not answer; « Se reconnecter » signs in again on the same row (reconnectServer).
    const expired = new Set();
    function setExpired(id, on) {
        if (on === expired.has(id)) return;
        if (on) { expired.add(id); heard.delete(id); } else expired.delete(id);
        changed();
        if (on) emit('server-expired', { serverId: id });
    }
    // A server that refuses its library for now (403: the account's hours, remote access, something in front of
    // it). The session holds: said, and asked again by itself, a minute later then less and less often.
    const denied = new Map(); // server id -> { timer, delay }
    const DENIED_FIRST_MS = 60000;
    const DENIED_MOST_MS = 10 * 60000;
    function setDenied(id, on) {
        const had = denied.get(id);
        if (!on) {
            if (!had) return;
            clearTimeout(had.timer);
            denied.delete(id);
            emit('server-up', { serverId: id });
            return;
        }
        if (had && had.timer) return; // asked again soon already
        const note = { delay: had ? Math.min(DENIED_MOST_MS, had.delay * 2) : DENIED_FIRST_MS, timer: null };
        note.timer = setTimeout(() => {
            note.timer = null;
            if (!client(id)) { denied.delete(id); return; }
            if (offlineNow()) { setDenied(id, true); return; }
            loadServerAlbums(id).then(() => serverUp(id)).catch(() => { if (denied.get(id) === note) setDenied(id, true); });
        }, note.delay);
        if (note.timer && note.timer.unref) note.timer.unref();
        denied.set(id, note);
        heard.delete(id);
        if (!had) emit('server-denied', { serverId: id });
    }
    // A server whose address leads to another host: its session stays here (player/own-host.js) and nothing of it
    // comes. Said on its row with that address, and asked again by itself like one that is away (watchDown).
    const moved = new Map(); // server id -> the address it leads to
    function setMoved(id, to) {
        if ((moved.get(id) || '') === to) return;
        if (!to) { moved.delete(id); emit('server-up', { serverId: id }); return; }
        moved.set(id, to);
        heard.delete(id);
        emit('server-moved', { serverId: id });
    }
    /// What to do about it, or ''. Plex gives its servers' addresses itself: it is there that one is changed.
    function movedNote(id) {
        const to = moved.get(id);
        if (!to) return '';
        const s = serverById(id);
        return s && s.kind === 'plex' ? `${tr('plex.addressMoved', { to })} ${tr('plex.addAgain')}` : addressMoved(to);
    }
    const jellyfinLike = (s) => !!s && (s.kind === 'jellyfin' || s.kind === 'emby');
    async function reconnectServer(id, password) {
        const s = serverById(id);
        if (!jellyfinLike(s)) return;
        await ensureDeviceId();
        const home = normalizeJellyfinUrl(s.url);
        let url = (client(id) && client(id).base) || home;
        // Its spare address in use: still this server's when the password goes there.
        if (s.kind === 'jellyfin' && url !== home && !(await ownServerAt(s, url))) url = home;
        const probe = createJellyfin({ url, deviceId, fetchImpl: platform.fetchImpl, ...(s.kind === 'emby' ? { flavor: 'emby' } : {}) });
        const auth = await probe.authenticate(s.username, password);
        if (s.kind === 'jellyfin') {
            // The server that took the password at the row's own address is this row's: its Id now.
            const info = url === home ? await within(probeJellyfin(url, platform.fetchImpl), 5000, null) : null;
            if (info && info.Id) await keepJellyfinId(id, String(info.Id));
            await takeSession(s, { key: knownJellyfinId(s), auth });
        } else {
            const info = await within(probeEmby(url, platform.fetchImpl), 5000, null);
            if (info) { srcState.keys[id] = String(info.Id); saveSourceState(); }
            await applyAddress(s, { token: auth.token, salt: auth.userId });
        }
        pushSourceChange(serverById(id));
        await loadServerAlbums(id);
        serverUp(id);
    }

    async function loadServerAlbums(serverId) {
        try {
            await fetchServerAlbums(serverId);
        } catch (e) {
            refused(serverId, e);
            if (isNetworkError(e) || (e && e.movedTo)) { listMissing.add(serverId); watchDown(serverId); }
            throw e;
        }
        listMissing.delete(serverId);
        const first = !!client(serverId) && !heard.has(serverId);
        if (first) { heard.add(serverId); learnJellyfinId(serverId).catch(() => {}); }
        setDenied(serverId, false);
        setMoved(serverId, '');
        if (client(serverId)) setExpired(serverId, false);
        if (first) emit('server-heard', { serverId });
    }
    // A Jellyfin session is signed in again (« Se reconnecter »); elsewhere the account's own words are asked again.
    function refused(id, e) {
        const s = serverById(id);
        if (!s || !OWN_KINDS.includes(s.kind) || !e) return;
        if (e.movedTo) {
            setExpired(id, false);
            setDenied(id, false);
            setMoved(id, e.movedTo);
            return;
        }
        if (e.status !== 401 && e.status !== 403) return;
        setMoved(id, '');
        const over = e.status === 401 && jellyfinLike(s);
        setExpired(id, over);
        setDenied(id, !over);
    }

    // Whether a server answers and lets in: its list came, or a small question did (a long list is not waited for).
    // Not known yet, it is asked, once a minute at most; 'server-heard' tells when it does.
    const heard = new Set();
    const askedAt = new Map(); // server id -> when
    function hears(id) {
        if (heard.has(id)) return;
        heard.add(id);
        emit('server-heard', { serverId: id });
    }
    function serverAnswers(id) {
        if (downServers.has(id) || denied.has(id) || expired.has(id) || moved.has(id) || offlineNow()) return false;
        const s = serverById(id);
        const c = client(id);
        if (heard.has(id) || !c || !s || !OWN_KINDS.includes(s.kind)) return true;
        if (!(Date.now() - askedAt.get(id) < 60000)) {
            askedAt.set(id, Date.now());
            c.ping().then(() => { if (client(id) === c) hears(id); }, (e) => { refused(id, e); serverDown(id, e); });
        }
        return false;
    }

    async function fetchServerAlbums(serverId) {
        const c = client(serverId);
        if (!c) return;
        askDownloadRight(serverId).catch(() => {}); // beside the albums, never holding them
        const raw = await c.allAlbums();
        await applyServerAlbums(serverId, raw);
        pendingServers.delete(serverId);
        db.settings.set(albumsCacheKey(serverId), raw).catch(() => {});
        await db.servers.touch(serverId);
        servers = named(await db.servers.list());
        emit('albums');
        loadServerPlaylists(serverId).catch((e) => console.warn('[playlists]', e.message || e));
    }

    // The last list kept on the device, if any: true when there was one.
    async function cachedServerAlbums(serverId) {
        const raw = await db.settings.get(albumsCacheKey(serverId), null).catch(() => null);
        if (!Array.isArray(raw) || !raw.length || !client(serverId)) return false;
        await applyServerAlbums(serverId, raw);
        return true;
    }

    // The albums made aside, the page breathing (thousands of them held the thread), then put in place
    // at once; the list of the latest answer stands, as when each was put in place in one go. A server
    // removed meanwhile gets nothing back.
    const albumsTicket = new Map(); // serverId -> the latest list begun
    async function applyServerAlbums(serverId, raw) {
        const ticket = (albumsTicket.get(serverId) || 0) + 1;
        albumsTicket.set(serverId, ticket);
        const made = [];
        const pace = pacer();
        for (const a of raw) {
            // A folder that holds a whole playlist is no album: it lists with the
            // playlists, under its folder's name (its picture is the playlist's).
            if (!a.folder) made.push(normalizeAlbum(serverId, a));
            await pace();
        }
        const c = client(serverId);
        if (albumsTicket.get(serverId) !== ticket || !c || !serverById(serverId)) return;
        subAlbums.set(serverId, made);
        albumsChanged();
        const s = serverById(serverId);
        for (const a of raw) if (a.folder) folderAlbumIds.add(`${serverId}:${a.id}`);
        subFolders.set(serverId, raw.filter((a) => a.folder).map((a) => ({
            id: serverPlaylistId(serverId, 'folder:' + a.id),
            serverId,
            subId: a.id,
            folder: true,
            title: a.folder.name,
            count: a.songCount || 0,
            durationMs: (a.duration || 0) * 1000,
            cover: a.coverArt ? c.coverUrl(a.coverArt, undefined, a.coverTag) : '',
            serverName: s ? s.name : '',
        })));
    }

    // ----- The servers' own playlists -----------------------------------------
    // Read from Jellyfin and Subsonic servers (a source without playlists,
    // like the Uppwind catalogue, has none). They stay on the server: Kaona
    // lists and plays them, edits go through the server's own app.

    const serverPlaylistId = (serverId, id) => `splaylist:${serverId}:${id}`;

    // A streaming service's playlists (Spotify, SoundCloud) are kept on the
    // device: when it refuses for a while (Spotify's quota for the app), the
    // last list stands, and its songs play from Lucas's other sources.
    // Every server's lists are kept on the device (2 000 songs at most each): a
    // playlist opens with what was read last (keptPlaylistTracks), the server read behind.
    const keepsLists = (serverId) => !!serverById(serverId);
    // `reuse`: the list the client read just now (Spotify's checkPlaylists), not asked again.
    // The playlists of a server being read (Lucas, 23 Nov.: « Titres likés » opened at start showed 10 songs, made
    // before Spotify's and SoundCloud's likes lists had come, and kept so): makeLikedEverywhere waits for them.
    const playlistsLoading = new Set();
    async function loadServerPlaylists(serverId, opts = {}) {
        playlistsLoading.add(serverId);
        try { return await loadServerPlaylistsNow(serverId, opts); } finally { playlistsLoading.delete(serverId); }
    }
    async function loadServerPlaylistsNow(serverId, { reuse = false } = {}) {
        const c = client(serverId);
        if (!c || typeof c.playlists !== 'function') return;
        let raw;
        // Every server's list is kept: offline (or refused), the last one stands.
        const keptList = () => db.settings.get('playlists:kept:' + serverId, null).catch(() => null);
        try {
            if (offlineNow()) { raw = await keptList(); if (!Array.isArray(raw)) return; } else {
                raw = reuse ? await c.playlists({ reuse: true }) : await c.playlists();
                if (c.likedMissing) {
                    const had = new Set(raw.map((p) => p.id));
                    raw = [...raw, ...((await keptList()) || []).filter((p) => p && p.liked && !had.has(p.id))];
                }
                db.settings.set('playlists:kept:' + serverId, raw).catch(() => {});
            }
        } catch (e) {
            const kept = await keptList();
            if (!Array.isArray(kept)) throw e;
            console.warn('[playlists] liste gardée :', e.message || e);
            raw = kept;
        }
        await applyServerPlaylists(serverId, c, raw);
    }
    // The playlists kept on the device, at once at start (Lucas, 24 Nov.: « Titres likés » took seconds to open,
    // waiting for Spotify's and SoundCloud's lists, read from the network some 20 s after the start): the
    // network's list replaces them when it comes (loadServerPlaylists).
    async function applyKeptPlaylists(serverId) {
        if (subPlaylists.has(serverId)) return;
        const c = client(serverId);
        if (!c || typeof c.playlists !== 'function') return;
        const raw = await db.settings.get('playlists:kept:' + serverId, null).catch(() => null);
        if (!Array.isArray(raw) || subPlaylists.has(serverId)) return;
        await applyServerPlaylists(serverId, c, raw);
    }
    async function applyServerPlaylists(serverId, c, raw) {
        // Spotify: only the account's own and collaborative playlists (Lucas, 5 Nov.:
        // the followed ones came back from a list kept by an older version).
        raw = raw.filter((p) => !(p && p.service === 'spotify' && p.locked));
        const s = serverById(serverId);
        // A playlist changed at its service since (Spotify's snapshot, Lucas, 21 Nov.): the songs read of it
        // are read again, so its page open, drawn again below ('playlists'), shows the new ones.
        const was = new Map((subPlaylists.get(serverId) || []).map((p) => [p.subId, p.snapshot]));
        for (const p of raw) {
            const before = p && was.get(p.id);
            if (before && p.snapshot && before !== p.snapshot) playlistCache.delete(serverPlaylistId(serverId, p.id));
        }
        subPlaylists.set(serverId, raw.map((p) => ({
            id: serverPlaylistId(serverId, p.id),
            serverId,
            subId: p.id,
            title: p.name || 'Playlist',
            count: p.songCount || 0,
            durationMs: (p.duration || 0) * 1000,
            cover: p.coverArt ? c.coverUrl(p.coverArt, undefined, p.coverTag) : '',
            serverName: s ? s.name : '',
            // SoundCloud: its likes pinned first, the page linked for the attribution.
            ...(p.service ? { service: p.service, permalinkUrl: p.permalinkUrl || '', owner: p.artist || '' } : {}),
            ...(p.pinned ? { pinned: true } : {}),
            // The service's own order (Spotify's, as in its app).
            ...(Number.isFinite(p.order) ? { order: p.order } : {}),
            // Spotify gives the songs of the account's own playlists only.
            ...(p.locked ? { locked: true } : {}),
            ...(p.snapshot ? { snapshot: p.snapshot } : {}),
        })));
        await loadServerOrders();
        applyServerOrder(serverId);
        emit('playlists');
        // The platform's likes kept on the device give their hearts at once (the bar's,
        // a row's), before « Titres likés » is opened; nothing asked of the platform.
        for (const p of serverPlaylists()) if (p.serverId === serverId && isLikesList(p)) keptPlaylistTracks(p.id).then((k) => { if (k && k.list.length) emit('likes', {}); }).catch(() => {});
    }

    // The order Lucas gives a source's playlists in the sidebar (5 Nov.: « réordonner
    // les playlists Spotify »), by dragging them: kept on the account, per source.
    // What he never moved comes after, in the source's own order.
    // Kaona's own playlists in the order he dragged them (the sidebar, Lucas, 16 Nov.); the ones never
    // dragged after, as they come (latest changed first). Synced (settings-sync.js).
    // A new key on 17 Nov. (Lucas: Spotify's order first): the order dragged before was a test.
    const KAONA_ORDER_KEY = 'library:playlistOrder';
    let kaonaOrder = [];
    let kaonaOrderSet = false; // written meanwhile (a new playlist first): the first read, older, is not taken
    Promise.resolve().then(() => db.settings.get(KAONA_ORDER_KEY, null)).then((v) => {
        if (!kaonaOrderSet && Array.isArray(v) && v.length) { kaonaOrder = v; emit('playlists'); }
    }).catch(() => {});
    // The Kaona copies of his Spotify playlists (spotify-mirror.js, ids 'sp_' + Spotify's) follow
    // Spotify's own order when he never dragged them (Lucas, 17 Nov.: « le même ordre … que sur
    // Spotify, mais toujours en me permettant de réordonner »): their rank there, by id.
    function spotifyRanks() {
        const sp = serviceServer('spotify');
        const list = sp ? subPlaylists.get(sp.id) || [] : [];
        const m = new Map();
        list.map((p, i) => [p, Number.isFinite(p.order) ? p.order : 1e6 + i]).sort((a, b) => a[1] - b[1]).forEach(([p], i) => m.set('sp_' + p.subId, i));
        return m;
    }
    function inKaonaOrder(list) {
        const sp = spotifyRanks();
        if (!kaonaOrder.length && !sp.size) return list;
        const pos = new Map(kaonaOrder.map((id, i) => [id, i]));
        const out = list.filter((p) => pos.has(p.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
        // A copy never dragged goes next to its Spotify neighbours: after the nearest one before it there,
        // else before the nearest one after it, else at the end.
        const loose = list.filter((p) => !pos.has(p.id) && sp.has(p.id)).sort((a, b) => sp.get(a.id) - sp.get(b.id));
        for (const p of loose) {
            const r = sp.get(p.id);
            let at = -1;
            out.forEach((q, i) => { if (sp.has(q.id) && sp.get(q.id) < r && (at < 0 || sp.get(q.id) > sp.get(out[at].id))) at = i; });
            if (at >= 0) { out.splice(at + 1, 0, p); continue; }
            const after = out.findIndex((q) => sp.has(q.id) && sp.get(q.id) > r);
            if (after >= 0) out.splice(after, 0, p); else out.push(p);
        }
        // The others (his own playlists never dragged) after, as they come.
        for (const p of list) if (!pos.has(p.id) && !sp.has(p.id)) out.push(p);
        return out;
    }
    async function setKaonaPlaylistOrder(ids) {
        kaonaOrder = keptOrder(ids.filter((id) => typeof id === 'string')).slice(0, 500);
        kaonaOrderSet = true;
        await db.settings.set(KAONA_ORDER_KEY, kaonaOrder);
        emit('playlists');
    }
    // A new playlist goes first (Lucas, 25 Nov.: « là-haut plutôt que là-bas »): its id put at the head of the
    // order he dragged, the others' places kept. Read from the store (the order above loads a moment later: a
    // playlist made at start would otherwise leave the order as [itself]), one after the other (the 13 of
    // « Chaînes YouTube » come back to back). The Spotify copies stay out: they follow Spotify's order (17 Nov.).
    let firstChain = Promise.resolve();
    function putKaonaFirst(ids) {
        const add = (Array.isArray(ids) ? ids : [ids]).filter((id) => typeof id === 'string' && id);
        if (!add.length) return firstChain;
        firstChain = firstChain.catch(() => {}).then(async () => {
            const kept = await db.settings.get(KAONA_ORDER_KEY, null).catch(() => null);
            await setKaonaPlaylistOrder(orderWithFirst(Array.isArray(kept) ? kept : kaonaOrder, add, 500));
        });
        return firstChain;
    }
    // When each new playlist was made, on this device (the store keeps only its last change): the library tab's
    // « Récents » counts it as played then, so a new one is on top there too (the phone's Kaona folder).
    const MADE_KEY = 'library:madeAt';
    let madeAt = {};
    Promise.resolve().then(() => db.settings.get(MADE_KEY, null)).then((v) => {
        if (v && typeof v === 'object' && !Array.isArray(v)) madeAt = { ...v, ...madeAt };
    }).catch(() => {});
    async function noteMade(id) {
        madeAt = Object.fromEntries(Object.entries({ ...madeAt, [id]: Date.now() }).sort((a, b) => b[1] - a[1]).slice(0, 100));
        await db.settings.set(MADE_KEY, madeAt).catch(() => {});
    }
    const playlistMadeAt = (id) => Number(madeAt[id]) || 0;
    async function reloadKaonaOrder() {
        const v = await db.settings.get(KAONA_ORDER_KEY, null).catch(() => null);
        kaonaOrder = Array.isArray(v) ? v : [];
        emit('playlists');
    }
    const ORDER_KEY = 'library:serverOrder';
    let serverOrders = null; // { [serverId]: [subId…] }
    async function loadServerOrders() {
        if (!serverOrders) serverOrders = (await db.settings.get(ORDER_KEY, null).catch(() => null)) || {};
        return serverOrders;
    }
    function applyServerOrder(serverId) {
        const list = subPlaylists.get(serverId);
        const ids = serverOrders && serverOrders[serverId];
        if (!list || !Array.isArray(ids) || !ids.length) return;
        const at = new Map(ids.map((id, i) => [String(id), i]));
        for (const p of list) {
            if (p.ownOrder === undefined) p.ownOrder = Number.isFinite(p.order) ? p.order : null;
            p.order = at.has(String(p.subId)) ? at.get(String(p.subId)) : 1e6 + (p.ownOrder ?? 0);
        }
    }
    /// The playlists of a source in a new order (their ids, from the sidebar).
    async function setServerPlaylistOrder(serverId, ids) {
        await loadServerOrders();
        const subs = new Map((subPlaylists.get(serverId) || []).map((p) => [p.id, p.subId]));
        serverOrders = { ...serverOrders, [serverId]: ids.map((id) => subs.get(id)).filter((x) => x != null).slice(0, 2000) };
        await db.settings.set(ORDER_KEY, serverOrders);
        applyServerOrder(serverId);
        emit('playlists');
    }
    async function reloadServerOrders() {
        serverOrders = null;
        await loadServerOrders();
        for (const id of subPlaylists.keys()) applyServerOrder(id);
        emit('playlists');
    }

    // A server's playlist renamed or deleted there too (Jellyfin), from the
    // library's long press: Kaona shows the server's own list again after.
    async function editServerPlaylist(id, what, title) {
        const p = serverPlaylistById(id);
        const c = p && client(p.serverId);
        const fn = what === 'rename' ? 'renamePlaylist' : 'deletePlaylist';
        if (!p || p.service || !c || typeof c[fn] !== 'function') throw new Error(tr(what === 'rename' ? 'library.serverPlaylist.cantRename' : 'library.serverPlaylist.cantDelete'));
        try {
            await (what === 'rename' ? c[fn](p.subId, title) : c[fn](p.subId));
        } catch (e) {
            const m = String(e && e.message || e);
            throw new Error(/HTTP 40[13]/.test(m) ? tr(what === 'rename' ? 'library.serverPlaylist.refusedRename' : 'library.serverPlaylist.refusedDelete', { server: p.serverName || tr('library.serverPlaylist.theServer') }) : m);
        }
        await loadServerPlaylists(p.serverId);
    }
    async function renameServerPlaylist(id, title) {
        const clean = String(title || '').trim();
        if (!clean) throw new Error(tr('library.playlist.needName'));
        return editServerPlaylist(id, 'rename', clean);
    }
    const removeServerPlaylist = (id) => editServerPlaylist(id, 'delete');
    /// A new playlist made at a source from Kaona (Lucas, 22 Nov.: the « + » of the Spotify, SoundCloud and Jellyfin
    /// folders): its client makes it, the source's list is read again. -> the playlist (its Kaona id), or null.
    const canCreateServerPlaylist = (serverId) => { const c = client(serverId); return !!(c && typeof c.createPlaylist === 'function'); };
    async function createServerPlaylist(serverId, title) {
        const clean = String(title || '').trim();
        if (!clean) throw new Error(tr('library.playlist.needName'));
        const c = client(serverId);
        if (!c || typeof c.createPlaylist !== 'function') throw new Error(tr('sidebarPlus.cannot'));
        const subId = await c.createPlaylist(clean);
        // First in its folder (Lucas, 25 Nov.): before the order he dragged there, the others' places kept.
        if (subId != null) {
            await loadServerOrders();
            serverOrders = { ...serverOrders, [serverId]: orderWithFirst(serverOrders[serverId], [subId]) };
            await db.settings.set(ORDER_KEY, serverOrders).catch(() => {});
        }
        await loadServerPlaylists(serverId);
        return serverPlaylistById(serverPlaylistId(serverId, subId));
    }

    // A folder named like one of the server's playlists is that playlist on
    // the disk (Lucas's downloads by playlist): the playlist alone is listed.
    function shownFolders(serverId) {
        const names = new Set((subPlaylists.get(serverId) || []).map((p) => norm(p.title)));
        return (subFolders.get(serverId) || []).filter((f) => !names.has(norm(f.title)));
    }
    const allFolders = () => [...subFolders.keys()].flatMap(shownFolders);
    const byPinThenTitle = (a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
        || (Number.isFinite(a.order) && Number.isFinite(b.order) && a.serverId === b.serverId ? a.order - b.order : 0)
        || compare(a.title, b.title);
    const serverPlaylists = () => (offlineNow() ? offlinePlaylists() : [...[...subPlaylists.values()].flat(), ...allFolders()]).sort(byPinThenTitle);
    // A hidden folder still opens (an old link, the queue's context).
    const folderById = (id) => [...subFolders.values()].flat().find((p) => p.id === id) || null;
    const serverPlaylistById = (id) => serverPlaylists().find((p) => p.id === id) || (offlineNow() ? null : folderById(id));

    // The sources' playlists by source, for the sidebar's folders: Spotify,
    // then SoundCloud, then the servers by name; in each, the pinned one
    // (liked songs) first.
    const FOLDER_RANK = { spotify: 0, soundcloud: 1 };
    function playlistGroups() {
        const off = offlineNow() ? offlinePlaylists() : null;
        return servers
            .map((s) => ({
                key: 'srv:' + s.id, kind: s.kind || 'subsonic', name: s.name, serverId: s.id,
                playlists: (off ? off.filter((p) => p.serverId === s.id) : [...(subPlaylists.get(s.id) || []), ...shownFolders(s.id)]).sort(byPinThenTitle),
            }))
            .filter((g) => g.playlists.length)
            .sort((a, b) => (FOLDER_RANK[a.kind] ?? 2) - (FOLDER_RANK[b.kind] ?? 2) || compare(a.name, b.name));
    }

    // The songs of a server playlist, in its order, known to the library so
    // the player resolves them.
    // A playlist opened again soon shows at once: thousands of songs are
    // not asked of the server (nor of Spotify's rate limit) every time.
    const PLAYLIST_TTL_MS = 10 * 60 * 1000;
    const playlistCache = new Map(); // id -> { at, list }
    // A copy without `wholeAt` was read whole, when it was kept.
    const adoptKeptLikes = (c, kept) => { if (kept && Array.isArray(kept.entry)) c.adoptLikes(kept.entry, kept.wholeAt || kept.at || 0); };
    async function serverPlaylistTracks(id, { fresh = false } = {}) {
        // Offline: its titles on the device, in its order.
        if (offlineNow()) return offlineListTracks(id);
        const p = serverPlaylistById(id);
        if (!p) throw new Error(tr('library.playlist.notFound'));
        const hit = playlistCache.get(id);
        if (hit && !fresh && Date.now() - hit.at < PLAYLIST_TTL_MS) return hit.list.slice();
        const c = client(p.serverId);
        if (!c) throw new Error(tr('library.server.offline'));
        let full;
        try {
            // Kept up to 6000 songs (thousands of SoundCloud likes: the page opens
            // at once on the copy kept here, then the server is read behind).
            // SoundCloud's likes: what is kept here is given to its client, which then asks only for the new ones.
            if (typeof c.adoptLikes === 'function' && isLikesList(p) && !c.likesKnown) adoptKeptLikes(c, await db.settings.get('playlist:kept:' + id, null).catch(() => null));
            full = p.folder ? await c.album(p.subId) : await c.playlist(p.subId);
            // The likes come as an album (`song`), the playlists as `entry`: both kept
            // (keeping only `entry` had the likes read again every time).
            const songs = full && (full.entry || full.song);
            if (keepsLists(p.serverId) && Array.isArray(songs) && songs.length && songs.length <= 6000) db.settings.set('playlist:kept:' + id, { entry: songs, at: Date.now(), ...(full.wholeAt ? { wholeAt: full.wholeAt } : {}) }).catch(() => {});
        } catch (e) {
            const kept = keepsLists(p.serverId) ? keptForStrict(p.serverId, await db.settings.get('playlist:kept:' + id, null).catch(() => null)) : null;
            if (!kept || !Array.isArray(kept.entry)) throw e;
            full = kept;
        }
        const list = await playlistListOf(p, full);
        playlistCache.set(id, { at: Date.now(), list });
        rememberList(p, list).catch(() => {});
        return list.slice();
    }
    // The songs of a server playlist this session already holds (however old),
    // or offline its titles on the device: never a request (null: none held).
    // A playlist's answer (the server's, or the one kept) as the player's tracks.
    /// Songs a source gave outside its lists (a pasted link): known on this
    /// device from now on, like a playlist's. Their ids, in order.
    function adoptSongs(serverId, songs) {
        return (songs || []).map((s) => { const t = normalizeSong(serverId, s); subTracks.set(t.id, t); return t.id; });
    }
    // Made a slice at a time, the page breathing (a playlist of thousands of songs held the thread).
    async function playlistListOf(p, full) {
        const list = [];
        const pace = pacer();
        for (const s of (full && (full.entry || full.song)) || []) {
            const t = normalizeSong(p.serverId, s);
            subTracks.set(t.id, t);
            list.push(t);
            await pace();
        }
        // A platform's likes (SoundCloud's, Spotify's « Titres likés ») show as hearts
        // here, but for the ones unliked in Kaona since.
        if (isLikesList(p)) {
            const kept = list.filter((t) => !unliked.has(t.id));
            for (const t of kept) likes.add(t.id);
            return kept;
        }
        return list;
    }
    /// The playlist as last read, at once: from memory, else kept on the
    /// device; `fresh` false when the server is due a read (views.js). Null
    /// when nothing was read yet.
    const KEPT_FRESH_MS = 6 * 3600 * 1000;
    // The songs of a Spotify playlist kept on the device of a strict account: a day at most (SPOTIFY_STRICT_CACHE_MS),
    // older is not used (read again from Spotify).
    function keptForStrict(serverId, kept) {
        const s = serverById(serverId);
        if (!kept || !s || s.kind !== 'spotify' || !spotifyStrictOn()) return kept;
        return Number(kept.at) > 0 && Date.now() - Number(kept.at) < SPOTIFY_STRICT_CACHE_MS ? kept : null;
    }
    async function keptPlaylistTracks(id) {
        if (offlineNow()) return { list: await offlineListTracks(id), fresh: true };
        const p = serverPlaylistById(id);
        if (!p) return null;
        const hit = playlistCache.get(id);
        if (hit) return { list: hit.list.slice(), fresh: Date.now() - hit.at < PLAYLIST_TTL_MS };
        const kept = keptForStrict(p.serverId, await db.settings.get('playlist:kept:' + id, null).catch(() => null));
        if (!kept || !Array.isArray(kept.entry) || !kept.entry.length) return null;
        const c = client(p.serverId);
        if (c && typeof c.adoptLikes === 'function' && isLikesList(p)) adoptKeptLikes(c, kept);
        // Read from the service less than six hours ago: not read again at each start (thousands of likes read page
        // after page at each start bring SoundCloud's « Rate Limit Exceeded »).
        // Spotify's likes have their own watch (spotify-watch.js), a SoundCloud like given here is added at once.
        return { list: await playlistListOf(p, kept), fresh: Number(kept.at) > 0 && Date.now() - Number(kept.at) < KEPT_FRESH_MS };
    }

    function cachedPlaylistTracks(id) {
        if (offlineNow()) return offlineListTracks(id);
        const hit = playlistCache.get(id);
        return hit ? hit.list.slice() : null;
    }

    // Every genre of the library with its number of albums, most used first.
    function genres() {
        const counts = new Map();
        for (const a of albums()) for (const g of a.genres || []) {
            const key = String(g).trim();
            if (key) counts.set(key, (counts.get(key) || 0) + 1);
        }
        return [...counts.entries()].map(([name, albumCount]) => ({ name, albumCount }))
            .sort((a, b) => b.albumCount - a.albumCount || compare(a.name, b.name));
    }

    // ----- Derived views ---------------------------------------------------

    function localAlbums() {
        const map = new Map();
        for (const t of local.values()) {
            let a = map.get(t.albumKey);
            if (!a) {
                a = {
                    id: t.albumKey,
                    source: 'local',
                    title: t.album || 'Album inconnu',
                    artist: t.albumArtist || t.artist || 'Artiste inconnu',
                    artistKey: t.artistKey,
                    year: t.year || null,
                    cover: '',
                    trackCount: 0,
                    durationMs: 0,
                    genres: [],
                };
                map.set(t.albumKey, a);
            }
            if (t.genre && !a.genres.includes(t.genre)) a.genres.push(t.genre);
            a.trackCount += 1;
            a.durationMs += t.durationMs || 0;
            if (!a.cover && t.artworkPath) a.cover = platform.fileUrl(t.artworkPath);
            if (!a.year && t.year) a.year = t.year;
            if (Number.isFinite(t.modifiedMs) && t.modifiedMs > (a.addedAt || 0)) a.addedAt = t.modifiedMs;
        }
        for (const a of map.values()) {
            if (!a.cover && foundCovers[a.id] && foundCovers[a.id] !== 'none') a.cover = foundCovers[a.id];
        }
        return [...map.values()];
    }

    // ----- Covers found online -----------------------------------------------
    // Local albums whose files carry no image: MusicBrainz + Cover Art Archive
    // (src/sources/coverart.js). What was found, or 'none', is kept in the
    // settings so the lookup happens once per album.

    let foundCovers = {};
    // An album's title, artist and cover corrected by Lucas (album-edits.js, 21 Nov.): album id → edit.
    let albumEdits = new Map();
    const coverFinder = createCoverFinder({ fetchImpl: platform.fetchImpl });
    const coverPending = new Set();

    // Songs of a Jellyfin folder (a downloaded playlist) carry no picture of
    // their own and showed the folder's: Deezer's public search finds the
    // cover of the album the song is on (artist of exactly that name). Asked
    // from the apps only (Deezer has no CORS for the web), a few at a time,
    // what was found or 'none' kept on the device.
    let songCovers = {};
    let songCoverTimer = 0;
    const songCoverQueue = [];
    let songCoverRunning = false;
    const songCoverKey = (t) => `${norm(t.artist)}|${norm(t.title)}`;
    async function deezerCover(t) {
        // The plain search: its advanced form (artist:"…") answers nothing through the apps' HTTP client.
        const want = norm(String(t.artist || '').split(/,|&| feat\.? | ft\.? /i)[0]);
        const title = normalizeTitle(t.title);
        const q = `${String(t.artist || '').split(/,|&/)[0].trim()} ${cleanTitle(t.title)}`;
        await deezerTurn(); // one quota with the artists' photos: past it, every answer is an error
        const r = await platform.fetchImpl('https://api.deezer.com/search/track?limit=15&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
        if (!r.ok) throw new Error('Deezer ' + r.status);
        const d = await r.json();
        // Exactly that song of exactly that artist: a wrong cover is worse than the folder's.
        // A quota or an error answer: not a miss (it would be kept as « none »).
        if (!d || d.error || !Array.isArray(d.data)) throw new Error('Deezer: ' + ((d && d.error && d.error.message) || 'no data'));
        const hit = d.data.find((x) => x && x.artist && norm(x.artist.name) === want && normalizeTitle(x.title) === title && x.album && x.album.cover_big);
        return hit ? hit.album.cover_big : '';
    }

    // Apple's catalogue (no key; about twenty searches a minute): one search
    // at a time, 3 s apart, shared by every lookup. Deezer's misses used to
    // wait those 3 s each, in the line: the discover cards' covers crawled.
    let appleChain = Promise.resolve();
    const appleSpaced = (fn) => new Promise((resolve, reject) => {
        appleChain = appleChain.then(() => fn().then(resolve, reject)).then(() => new Promise((r) => setTimeout(r, 3000)));
    });
    async function appleCover(t) {
        const want = norm(String(t.artist || '').split(/,|&| feat\.? | ft\.? /i)[0]);
        const title = normalizeTitle(t.title);
        const q = `${String(t.artist || '').split(/,|&/)[0].trim()} ${cleanTitle(t.title)}`;
        return appleSpaced(async () => {
            const r2 = await platform.fetchImpl('https://itunes.apple.com/search?entity=song&limit=15&term=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
            if (!r2.ok) throw new Error('Apple ' + r2.status);
            const d2 = await r2.json();
            const hit2 = ((d2 && d2.results) || []).find((x) => x && norm(x.artistName) === want && normalizeTitle(x.trackName) === title && x.artworkUrl100);
            return hit2 ? hit2.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.') : '';
        });
    }
    function requestSongCovers(list) {
        if (platform.kind !== 'tauri' || typeof platform.fetchImpl !== 'function') return;
        for (const t of list) {
            if (!t || !t.folderCover || songCoverKey(t) in songCovers || songCoverQueue.includes(t)) continue;
            songCoverQueue.push(t);
        }
        if (songCoverRunning) return;
        songCoverRunning = true;
        (async () => {
            while (songCoverQueue.length) {
                const t = songCoverQueue.shift();
                const key = songCoverKey(t);
                if (key in songCovers) continue;
                let url = '';
                try { url = await deezerCover(t); } catch (e) { console.warn('[covers]', t.title, e.message || e); await new Promise((r) => setTimeout(r, 3000)); continue; }
                songCovers[key] = url || 'none';
                if (url) {
                    for (const x of subTracks.values()) if (x.folderCover && songCoverKey(x) === key) x.cover = url;
                    emit('covers', { trackId: t.id, url });
                }
                clearTimeout(songCoverTimer);
                songCoverTimer = setTimeout(() => db.settings.set('covers:songs', songCovers).catch(() => {}), 2000);
                await new Promise((r) => setTimeout(r, 250)); // Deezer allows 50 requests in 5 s
            }
            songCoverRunning = false;
        })();
    }

    // A cover Discord can show (discord.js): the song's own server cover is on
    // the user's own server, out of Discord's reach, so the same picture is looked
    // for in a public catalogue: the song (Deezer, then Apple), then its
    // album on Deezer. Kept with the folder songs' covers, asked once.
    // `lookPublicCover` → { url, answered }: `answered` false when a catalogue failed (offline, a quota), so that
    // whoever keeps the answer does not take it for « none » (artist-photos.js). `findPublicCover`: the address or null.
    const publicCoverAsked = new Map();
    const findPublicCover = (t) => lookPublicCover(t).then((r) => r.url || null);
    function lookPublicCover(t) {
        if (!t || !t.title || platform.kind !== 'tauri' || typeof platform.fetchImpl !== 'function') return Promise.resolve({ url: '', answered: true });
        const key = songCoverKey(t);
        if (key in songCovers) return Promise.resolve({ url: songCovers[key] === 'none' ? '' : songCovers[key], answered: true });
        if (publicCoverAsked.has(key)) return publicCoverAsked.get(key);
        const job = (async () => {
            // The song on Deezer, its album on Deezer, then the song at Apple
            // (spaced): a lookup that failed (offline, quota) is asked again
            // another time, only a real miss is kept as « none ».
            let failed = false;
            const tried = (p) => p.catch(() => { failed = true; return ''; });
            let url = await tried(deezerCover(t));
            if (!url && t.album) {
                const want = norm(String(t.artist || '').split(/,|&| feat\.? | ft\.? /i)[0]);
                const album = normalizeTitle(t.album);
                url = await tried((async () => {
                    await deezerTurn();
                    const r = await platform.fetchImpl('https://api.deezer.com/search/album?limit=15&q=' + encodeURIComponent(`${String(t.artist || '').split(/,|&/)[0].trim()} ${t.album}`), { headers: { Accept: 'application/json' } });
                    if (!r.ok) throw new Error('Deezer ' + r.status);
                    const d = await r.json();
                    if (!d || d.error || !Array.isArray(d.data)) throw new Error('Deezer: no data');
                    const hit = d.data.find((x) => x && x.artist && norm(x.artist.name) === want && normalizeTitle(x.title) === album && x.cover_big);
                    return hit ? hit.cover_big : '';
                })());
            }
            if (!url) url = await tried(appleCover(t));
            if (url || !failed) {
                songCovers[key] = url || 'none';
                clearTimeout(songCoverTimer);
                songCoverTimer = setTimeout(() => db.settings.set('covers:songs', songCovers).catch(() => {}), 2000);
            } else publicCoverAsked.delete(key);
            return { url, answered: !!url || !failed };
        })();
        publicCoverAsked.set(key, job);
        return job;
    }

    async function requestCovers(list) {
        if (!(await db.settings.get('covers:online', true))) return;
        // A local album without a picture, and a server's album that has none of its own (Jellyfin: no Primary
        // image, the address made from its id answers 404). Not
        // an album of an unknown artist: a title alone finds someone else's cover.
        const wants = (a) => (a.source === 'local' ? !a.cover : a.source === 'sub' && a.coverGuess && !a.service && !(albumEdits.get(a.id) || {}).cover);
        const todo = list.filter((a) => wants(a) && a.artist && a.artist !== UNKNOWN_ARTIST && !(a.id in foundCovers) && !coverPending.has(a.id)).slice(0, 20);
        for (const a of todo) {
            coverPending.add(a.id);
            coverFinder.find({ artist: a.artist, album: a.title }).then(async (url) => {
                foundCovers[a.id] = url || 'none';
                albumsChanged();
                await db.settings.set('covers:found', foundCovers);
                if (url) emit('covers', { albumKey: a.id, url });
            }).catch((e) => console.warn('[covers]', a.title, e.message || e)).finally(() => coverPending.delete(a.id));
        }
    }

    // ----- Lyrics -----------------------------------------------------------
    // From the file's tags first, then the cache, then LRCLIB
    // (src/sources/lyrics.js); a miss is cached too so a song is asked once.

    const lyricsFinder = createLyricsFinder({ fetchImpl: platform.fetchImpl });

    async function lyricsFor(id) {
        const t = getTrackSync(id);
        if (strictSpotify(t)) return null; // strict Spotify: no lookup of any kind for a Spotify song
        if (t && t.lyrics) { const local = fromText(t.lyrics, tr('library.lyrics.fromFile')); if (local) return local; }
        const key = 'lyrics:' + id;
        const cached = await db.settings.get(key, undefined);
        if (cached !== undefined && cached !== null) return cached.none ? null : cached;
        if (!t || !(await db.settings.get('lyrics:online', true))) return null;
        const found = await lyricsFinder.find({ title: t.title, artist: t.artist, album: t.album || '', durationSec: (t.durationMs || durations.get(id) || 0) / 1000 });
        await db.settings.set(key, found || { none: true, at: Date.now() });
        return found;
    }

    // ----- Statistics --------------------------------------------------------
    // Strict Spotify: the listens of Spotify's songs are left out of what is counted and shown.
    const countable = (rows) => (spotifyStrictOn() ? rows.filter((r) => !strictSpotify(getTrackSync(r.trackId))) : rows);
    async function stats(opts = {}) {
        return computeStats(countable((await db.playLog.all()).map(hereListen)), getTrackSync, { sourceLabel, ...opts });
    }
    // Réglages › Bilan d'écoute: since a moment (today, the month).
    async function report(opts = {}) {
        return listeningReport(countable((await db.playLog.all()).map(hereListen)), getTrackSync, { sourceLabel, ...opts });
    }

    // Every album and every artist, sorted: asked all the time (each screen, each artist of
    // Home's « Tes artistes », the iPhone's widgets and Siri), they were sorted again at each
    // call, and once more per artist looked up by id: minutes of a frozen phone at a start with
    // thousands of albums (15 Nov.). Both lists are kept until what they come from changes
    // (albumsChanged: the local tracks, a server's albums, a cover or a length found), a lookup
    // by id goes through a map. A local album comes as a copy, as it was made anew at each call.
    // Offline, nothing kept: the downloaded titles' albums are made at each call, as before.
    // (albumsVer and albumsChanged: at the top of createLibrary.)
    const ownAlbum = (a) => (a.source === 'local' ? { ...a, genres: [...a.genres] } : a);
    function sortedAlbums() {
        if (albumsMemo && albumsMemo.ver === albumsVer) return albumsMemo;
        const all = localAlbums();
        for (const list of subAlbums.values()) all.push(...list);
        for (let i = 0; i < all.length; i++) {
            const a = all[i];
            // A server album with no picture of its own: the one found online.
            const found = a.source === 'sub' && a.coverGuess ? foundCovers[a.id] : null;
            const b = found && found !== 'none' ? { ...a, cover: found } : a;
            // A strict account's Spotify album keeps what Spotify gives (title, artist, cover): his corrections stay kept, unused.
            all[i] = albumEdits.size && !strictSpotifyAlbum(b) ? editedAlbum(b, albumEdits.get(b.id), artistId) : b;
        }
        all.sort((a, b) => compare(a.title, b.title));
        const byId = new Map();
        for (const a of all) if (!byId.has(a.id)) byId.set(a.id, a);
        albumsMemo = { ver: albumsVer, list: all, byId };
        return albumsMemo;
    }
    function albums() {
        if (offlineNow()) return [...localAlbums(), ...offlineAlbums()].sort((a, b) => compare(a.title, b.title));
        return sortedAlbums().list.map(ownAlbum);
    }

    function sortedArtists() {
        if (artistsMemo && artistsMemo.ver === albumsVer) return artistsMemo;
        const list = artistsOf(sortedAlbums().list);
        const byId = new Map();
        for (const ar of list) if (!byId.has(ar.id)) byId.set(ar.id, ar);
        artistsMemo = { ver: albumsVer, list, byId };
        return artistsMemo;
    }
    function artists() {
        if (offlineNow()) return artistsOf(albums());
        return sortedArtists().list.map((ar) => ({ ...ar }));
    }
    /// The library's artist of that name (match.js fold: case, accents, « & »), the first in the order
    /// of artists(), as `artists().find(…)` gave it; the radios ask it for dozens of names (radio.js).
    function artistNamed(name) {
        const key = foldName(name);
        if (offlineNow()) return artists().find((a) => foldName(a.name) === key) || null;
        const memo = sortedArtists();
        if (!memo.byFold) {
            memo.byFold = new Map();
            for (const ar of memo.list) { const k = foldName(ar.name); if (!memo.byFold.has(k)) memo.byFold.set(k, ar); }
        }
        const ar = memo.byFold.get(key);
        return ar ? { ...ar } : null;
    }

    function artistsOf(albumList) {
        const map = new Map();
        for (const a of albumList) {
            let ar = map.get(a.artistKey);
            if (!ar) {
                ar = { id: a.artistKey, name: artistName(a.artist), albumCount: 0, trackCount: 0, cover: '' };
                map.set(a.artistKey, ar);
            }
            ar.albumCount += 1;
            ar.trackCount += a.trackCount;
            if (!ar.cover && a.cover) ar.cover = a.cover;
        }
        return [...map.values()].sort((a, b) => compare(a.name, b.name));
    }

    // ----- Local playlists ---------------------------------------------------
    // Kept in the device's database (synced rooms come with kaona-api). Items
    // carry a snapshot of their track: a server track plays from it even when
    // its album has not been loaded in this session.

    let playlists = []; // { id, title, updatedAt, count }

    // A change reads a playlist, alters it and writes it whole: one at a time per playlist, each reading what
    // the one before wrote.
    const playlistWrites = new Map(); // id -> the last change: the next one waits for it
    function inPlaylistTurn(id, change) {
        const run = (playlistWrites.get(id) || Promise.resolve()).catch(() => {}).then(change);
        playlistWrites.set(id, run);
        run.catch(() => {}).finally(() => { if (playlistWrites.get(id) === run) playlistWrites.delete(id); });
        return run;
    }

    async function loadPlaylists() {
        playlists = await db.playlists.list();
        // The playlists' items asked sixteen at a time (a round trip each: ninety of them with Lucas's
        // copies of Spotify), then made into tracks in the playlists' order, as before, the page breathing.
        // Since 16 Nov.: all of them in one query where the database can (the iPhone's journal: 0.5 to 1 s
        // at each start for ninety round trips).
        const all = [];
        const byId = typeof db.playlists.allItems === 'function' ? await db.playlists.allItems().catch(() => null) : null;
        if (byId) for (const p of playlists) all.push(byId.get(p.id) || []);
        else for (let i = 0; i < playlists.length; i += 16) all.push(...await Promise.all(playlists.slice(i, i + 16).map((p) => db.playlists.items(p.id))));
        const pace = pacer();
        for (const items of all) for (const it of items) { itemTrack(it); await pace(); }
    }

    // A playlist item as a track of this device. Its id may be a portable
    // reference from another device (src:…): resolved when the source is
    // here; otherwise the item's snapshot stands as a "ghost" track (access
    // 'elsewhere'), which the fallback finds in the device's other sources,
    // the way it plays a Spotify song.
    const ghosts = new Map(); // id -> track made from a snapshot
    const ghostItems = new Map(); // id -> the item it was made from (backToService)
    function itemTrack(it) {
        let id = String(it.trackId);
        if (id.startsWith('src:')) id = idFromRef(id) || id;
        let t = getTrackSync(id);
        if (!t && it.snapshot && id.startsWith('yt:')) {
            const videoId = id.slice(3);
            t = { ...it.snapshot, id, source: 'youtube', videoId, channel: it.snapshot.artist || '', url: 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) };
            ytTracks.set(id, t);
        }
        if (!t && it.snapshot) {
            learnRow(id, it.snapshot);
            const p = parseId(id);
            if (p.kind === 'sub' && serverById(p.serverId)) {
                t = { ...it.snapshot, id, source: 'sub', serverId: p.serverId, subId: p.songId };
                subTracks.set(id, t);
            } else {
                const access = it.snapshot.access && it.snapshot.access !== 'playable' ? it.snapshot.access : 'elsewhere';
                t = { ...it.snapshot, id, source: 'ghost', serverId: undefined, subId: undefined, access };
                ghosts.set(id, t);
                if (p.kind === 'sub') ghostItems.set(id, { trackId: id, snapshot: it.snapshot });
            }
        }
        return t ? { ...t, id, ...(it.snapshot && it.snapshot.inListAt ? { listAddedAt: it.snapshot.inListAt } : {}) } : null;
    }

    const playlistById = (id) => playlists.find((p) => p.id === id) || null;

    /// A Kaona playlist of a fixed id (`sp_<Spotify id>`, spotify-mirror.js): the same on every device, so the
    /// account keeps one. Made if missing, else the one there.
    /// A new one goes first in Kaona's folder (putKaonaFirst), unless `{ first: false }` (the Spotify copies).
    async function createPlaylistWithId(id, title, { first = true } = {}) {
        const key = String(id || '');
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw new Error('playlist id: ' + key);
        const there = playlistById(key);
        if (there) return there;
        const clean = String(title || '').trim() || 'Playlist';
        await db.playlists.create({ id: key, title: clean });
        playlists = await db.playlists.list();
        if (first) { await putKaonaFirst(key).catch(() => {}); await noteMade(key); }
        emit('playlists');
        schedulePlaylistSync();
        return playlistById(key);
    }
    /// A Kaona playlist's track ids, in its order (this device's, or `src:` ones pulled from the account).
    async function playlistItemIds(id) {
        return (await db.playlists.items(id)).map((it) => it.trackId);
    }

    async function createPlaylist(title) {
        const clean = String(title || '').trim();
        if (!clean) throw new Error(tr('library.playlist.needName'));
        const id = 'p' + hash(clean + '|' + Date.now() + '|' + Math.random());
        await db.playlists.create({ id, title: clean });
        playlists = await db.playlists.list();
        await putKaonaFirst(id).catch(() => {});
        await noteMade(id);
        emit('playlists');
        schedulePlaylistSync();
        return playlistById(id);
    }

    async function renamePlaylist(id, title) {
        const clean = String(title || '').trim();
        if (!clean) throw new Error(tr('library.playlist.needName'));
        await db.playlists.rename(id, clean);
        playlists = await db.playlists.list();
        emit('playlists');
        schedulePlaylistSync();
    }

    async function removePlaylist(id) {
        // Known to the account, or about to be (a sync may be sending it): its deletion goes up at the next
        // sync. Noted before anything else, so that a sync under way does not write it again.
        const p = playlistById(id);
        plRemoving.add(id);
        try {
            const state = await playlistSyncState();
            if (state[id] || canSyncPlaylists()) {
                state[id] = { gone: Math.max(Date.now(), ((p && p.updatedAt) || 0) + 1) };
                await savePlaylistSyncState();
                await db.settings.set(PL_BASE_KEY + id, null);
            }
            await inPlaylistTurn(id, () => db.playlists.remove(id));
        } finally { plRemoving.delete(id); }
        playlists = await db.playlists.list();
        emit('playlists');
        schedulePlaylistSync();
    }

    // Kaona's playlists have no picture of their own: the covers of their
    // first four albums, as a mosaic (views.js). Worked out once per change of
    // the playlist (its updatedAt) and kept on the device; asked while drawing,
    // so the answer comes later, with a « playlists » event.
    const PL_COVERS_KEY = 'playlists:covers';
    let plCovers = null; // id -> { at, urls }
    const plCoversBusy = new Set();
    let plCoversSave = 0;
    // Covers worked out in a burst (every playlist of the sidebar at a first start): one
    // « playlists » event for the burst, not one per playlist (each one drew the sidebar again).
    let plCoversTold = 0;
    const coversWorkedOut = () => { if (!plCoversTold) plCoversTold = setTimeout(() => { plCoversTold = 0; emit('playlists'); }, 60); };
    function playlistCovers(id) {
        const p = playlists.find((x) => x.id === id);
        if (!p) return null;
        const at = p.updatedAt || p.createdAt || 0;
        if (!plCovers) {
            if (!plCoversBusy.has('')) {
                plCoversBusy.add('');
                db.settings.get(PL_COVERS_KEY, {}).catch(() => ({})).then((v) => { plCovers = v && typeof v === 'object' ? v : {}; emit('playlists'); });
            }
            return null;
        }
        const kept = plCovers[id];
        if (kept && kept.at === at) return kept.urls.length ? kept.urls : null;
        if (!plCoversBusy.has(id)) {
            plCoversBusy.add(id);
            playlistTracks(id).then((ts) => {
                const urls = [];
                for (const t of ts) {
                    const c = !t.unavailable && (t.cover || (getTrackSync(t.id) || {}).cover);
                    if (c && !urls.includes(c)) urls.push(c);
                    if (urls.length === 4) break;
                }
                plCovers[id] = { at, urls };
                clearTimeout(plCoversSave);
                plCoversSave = setTimeout(() => db.settings.set(PL_COVERS_KEY, plCovers).catch(() => {}), 2000);
                coversWorkedOut();
            }).catch(() => {}).finally(() => plCoversBusy.delete(id));
        }
        return kept && kept.urls.length ? kept.urls : null;
    }

    // The tracks of a playlist, resolved from the library or from the snapshot.
    async function playlistTracks(id) {
        const items = await db.playlists.items(id);
        return items.map((it) => itemTrack(it) || { id: it.trackId, title: tr('library.playlist.unavailableTrack'), artist: '', album: '', unavailable: true });
    }

    const snapshotOf = (trackId) => {
        const t = getTrackSync(trackId);
        if (!t) return null;
        // The cover path is machine-bound (the id finds it again); the credits are the album's business (credits.js).
        const { artworkPath, serverCredits, ...rest } = t;
        return rest;
    };

    // Appends what the playlist does not hold yet (at `at`, an index, when given); says how many went in.
    // A Kaona copy of a Spotify playlist tells its mirror (spotify-mirror.js), which adds them at Spotify too,
    // later and without holding this up; `quiet`: the mirror's own adds, that came from Spotify.
    function addToPlaylist(id, trackIds, options) {
        return inPlaylistTurn(id, () => addInTurn(id, trackIds, options));
    }
    async function addInTurn(id, wanted, { at: index, quiet = false } = {}) {
        const trackIds = keepable(wanted);
        if (wanted.length && !trackIds.length) throw new Error(tr('library.playlist.spotifyOnly'));
        const items = await db.playlists.items(id);
        const have = new Set(items.map((it) => it.trackId));
        const fresh = [...new Set(trackIds)].filter((tid) => !have.has(tid));
        if (fresh.length) {
            if (!(await db.playlists.list()).some((p) => p.id === id)) throw new Error(tr('library.playlist.notFound'));
            // When each came in (« Date d'ajout », Lucas, 18 Nov.): kept in its snapshot, the stored part of an item.
            const at = Date.now();
            const added = fresh.map((tid) => { const snap = snapshotOf(tid); return { trackId: tid, snapshot: snap ? { ...snap, inListAt: at } : null }; });
            const where = Number.isInteger(index) && index >= 0 && index < items.length ? index : items.length;
            items.splice(where, 0, ...added);
            await db.playlists.setItems(id, items);
            playlists = await db.playlists.list();
            emit('playlists', { id });
            schedulePlaylistSync();
            if (!quiet) toldMirror({ id, op: 'add', trackIds: fresh });
        }
        return { added: fresh.length, skipped: trackIds.length - fresh.length };
    }
    /// A Kaona playlist's songs replaced by `trackIds`, in that order, in one write (a playlist's radio made
    /// anew, library-playlists-ui.js radioPlaylist): one redraw, and no deletion that would go up to the account.
    async function setPlaylistTracks(id, trackIds) {
        if (!playlistById(id)) throw new Error(tr('library.playlist.notFound'));
        const at = Date.now();
        const items = [...new Set(keepable(trackIds))].map((tid) => { const snap = snapshotOf(tid); return { trackId: tid, snapshot: snap ? { ...snap, inListAt: at } : null }; });
        await inPlaylistTurn(id, () => db.playlists.setItems(id, items));
        playlists = await db.playlists.list();
        emit('playlists', { id });
        schedulePlaylistSync();
        return { count: items.length };
    }
    /// Songs of a Kaona playlist replaced in place (« Préparer les sources », source-prep.js: a name by the very song of
    /// his sources): `pairs` [[oldId, newId]], one write, each new song where the old one was, its date of entry kept;
    /// a new song the list holds already only takes the old one out. Spotify's mirror is not told (a name was never
    /// at Spotify). Says how many were replaced.
    function replacePlaylistItems(id, pairs) {
        return inPlaylistTurn(id, () => replaceInTurn(id, pairs));
    }
    async function replaceInTurn(id, pairs) {
        if (!playlistById(id)) throw new Error(tr('library.playlist.notFound'));
        const items = await db.playlists.items(id);
        const have = new Set(items.map((it) => it.trackId));
        let n = 0;
        for (const [from, to] of pairs || []) {
            const at = items.findIndex((it) => it.trackId === from);
            if (at < 0 || !to || from === to || strictSpotifyId(to)) continue;
            if (have.has(to)) { items.splice(at, 1); have.delete(from); n++; continue; }
            const snap = snapshotOf(to);
            const inListAt = (items[at].snapshot && items[at].snapshot.inListAt) || Date.now();
            items[at] = { trackId: to, snapshot: snap ? { ...snap, inListAt } : null };
            have.delete(from);
            have.add(to);
            n++;
        }
        if (!n) return { replaced: 0 };
        await db.playlists.setItems(id, items);
        playlists = await db.playlists.list();
        emit('playlists', { id });
        schedulePlaylistSync();
        return { replaced: n };
    }
    // The Kaona copies of his Spotify playlists (`sp_<id>`) and Spotify agree both ways (spotify-mirror.js
    // setPlaylistMirror): { edited({ id, op, trackIds, spotifyIds }), spotifyIdOf(playlistId, trackId) }.
    let playlistMirror = null;
    function setPlaylistMirror(m) { playlistMirror = m || null; }
    /// The Spotify song a song of a Spotify copy (`sp_<id>`) stands for at Spotify (its twin), or null:
    /// Digging shows the copy with it (digging-kaona.js).
    function mirrorSpotifyIdOf(playlistId, trackId) {
        if (!String(playlistId).startsWith('sp_') || !playlistMirror || typeof playlistMirror.spotifyIdOf !== 'function') return null;
        try { return playlistMirror.spotifyIdOf(playlistId, trackId) || null; } catch { return null; }
    }
    function toldMirror(edit) {
        if (!playlistMirror || !String(edit.id).startsWith('sp_')) return;
        try { playlistMirror.edited(edit); } catch (e) { console.warn('[spotify-mirror]', e.message || e); }
    }
    /// A Kaona track id's Spotify id when it is a song of the linked Spotify (this device's id or the account's
    /// `src:` one), else null.
    function spotifySongId(trackId) {
        const sp = serviceServer('spotify');
        if (!sp) return null;
        let id = String(trackId || '');
        if (id.startsWith('src:')) id = idFromRef(id) || id;
        const p = parseId(id);
        return p.kind === 'sub' && p.serverId === sp.id && p.songId ? p.songId : null;
    }

    /// A playlist of a source copied into a new Kaona playlist, in its order:
    /// from there it mixes with songs of every other source.
    async function copyServerPlaylist(id, { title } = {}) {
        const p = serverPlaylistById(id);
        if (!p) throw new Error(tr('library.playlist.notFound'));
        if (p.service === 'spotify' && spotifyStrictOn()) throw new Error(tr('library.playlist.spotifyOnly'));
        const list = await serverPlaylistTracks(id);
        if (!list.length) throw new Error(tr(p.locked ? 'library.copy.locked' : 'library.copy.empty'));
        const created = await createPlaylist(title || p.title);
        const r = await addToPlaylist(created.id, list.map((t) => t.id));
        return { playlist: playlistById(created.id), added: r.added };
    }

    async function removeFromPlaylist(id, position) {
        const gone = await inPlaylistTurn(id, async () => {
            const items = await db.playlists.items(id);
            const [out] = items.splice(position, 1);
            await db.playlists.setItems(id, items);
            return out;
        });
        playlists = await db.playlists.list();
        emit('playlists', { id });
        schedulePlaylistSync();
        if (gone) await removeAtSpotify(id, [gone.trackId]);
    }
    // The copy of a Spotify playlist (spotify-mirror.js, `sp_<id>`): a song of Spotify taken out of it is taken
    // out at Spotify too (Lucas, 18 Nov.). Kaona's removal stands either way; Spotify's refusal is thrown so the
    // page says it (a link without playlist-modify: link Spotify again).
    async function removeAtSpotify(playlistId, trackIds) {
        if (!String(playlistId).startsWith('sp_')) return;
        const sp = serviceServer('spotify');
        const c = sp ? client(sp.id) : null;
        // Its own Spotify id, else the Spotify twin the mirror added for a song of another source.
        const twin = (tid) => { try { return playlistMirror && playlistMirror.spotifyIdOf ? playlistMirror.spotifyIdOf(playlistId, tid) : null; } catch { return null; } };
        const songs = sp ? [...new Set(trackIds.map((tid) => spotifySongId(tid) || twin(tid)).filter(Boolean))] : [];
        // Told first, even on a device without Spotify: what he took out never comes back from Spotify (the
        // mirror's synced state), even when Spotify refuses it here.
        toldMirror({ id: playlistId, op: 'remove', trackIds, spotifyIds: songs });
        if (!c || typeof c.removeFromPlaylist !== 'function' || !songs.length) return;
        try { await c.removeFromPlaylist(String(playlistId).slice(3), songs); }
        catch (e) {
            const scope = e && (e.status === 403 || e.status === 401);
            const err = new Error(scope ? tr('library.spotifyRemoveScope') : tr('library.spotifyRemoveFailed', { msg: (e && e.message) || String(e) }));
            err.keptInKaona = true;
            throw err;
        }
    }

    /// The Kaona playlists that hold `trackId` (the chooser's ticks, Lucas, 6 nov.:
    /// « on voit dans quelle playlist le morceau est déjà présent »).
    async function playlistsWith(trackId) {
        const out = new Set();
        await Promise.all(playlists.map(async (p) => {
            const items = await db.playlists.items(p.id).catch(() => []);
            if (items.some((it) => it.trackId === trackId)) out.add(p.id);
        }));
        return out;
    }
    /// Which of his Kaona playlists hold a song, for every row of a list at once (29 Nov. evening, Lucas: « une petite
    /// pastille ronde avec l'artwork de la playlist » by each song already in one). One pass over the playlists'
    /// items, kept until a playlist changes (its id, date and count); a row asks `membershipOf` (synchronous: the index
    /// built so far, null until it exists) and an event « membership » says when a new one is ready.
    let memberIdx = null;
    let memberSig = '';
    let memberBusy = false;
    const memberSigOf = () => playlists.map((p) => `${p.id}:${p.updatedAt || p.createdAt || 0}:${p.count || 0}`).join('|');
    async function buildMembership() {
        if (memberBusy) return;
        memberBusy = true;
        const sig = memberSigOf();
        try {
            const idx = new Map();
            await Promise.all(playlists.map(async (p) => {
                const items = await db.playlists.items(p.id).catch(() => []);
                for (const it of items) {
                    if (!it || !it.trackId) continue;
                    const list = idx.get(it.trackId);
                    if (list) list.push(p.id); else idx.set(it.trackId, [p.id]);
                }
            }));
            memberIdx = idx;
            memberSig = sig;
        } finally { memberBusy = false; }
        emit('membership');
        // A playlist changed while it was built: once more.
        if (memberSig !== memberSigOf()) buildMembership();
    }
    function membershipOf(trackId) {
        if (memberSig !== memberSigOf() && !memberBusy) buildMembership();
        if (!memberIdx) return null;
        const ids = memberIdx.get(trackId);
        if (!ids) return [];
        return ids.map((id) => {
            const p = playlists.find((x) => x.id === id);
            if (!p) return null;
            const urls = playlistCovers(id);
            return { id, title: p.title, cover: (urls && urls[0]) || '' };
        }).filter(Boolean);
    }
    /// Takes every copy of `trackId` out of a Kaona playlist; says how many went.
    async function removeTrackFromPlaylist(id, trackId) {
        const went = await inPlaylistTurn(id, async () => {
            const items = await db.playlists.items(id);
            const left = items.filter((it) => it.trackId !== trackId);
            if (left.length < items.length) await db.playlists.setItems(id, left);
            return items.length - left.length;
        });
        if (!went) return 0;
        playlists = await db.playlists.list();
        emit('playlists', { id });
        schedulePlaylistSync();
        await removeAtSpotify(id, [trackId]);
        return went;
    }

    // ----- Duplicates of a Kaona playlist (Lucas, 4 Dec. 2026) -----
    // Found with duplicates.js `strict` (a live, remix or remastered version stays another song), shown on the
    // playlist's page, taken out only once he confirms. In the copy of a Spotify playlist (`sp_<id>`), a song
    // taken out of the copy is taken out at Spotify too, unless the song kept stands for the same Spotify song
    // (a SoundCloud song whose twin is the kept one): Spotify takes a song out by its address, every row of it.
    // Then the rows Spotify holds twice or more (the copy holds each song once) go: spotify-dedupe.js.
    let spotifyDedupeJournals = null;
    const dedupeJournals = () => (spotifyDedupeJournals || (spotifyDedupeJournals = storageJournals()));
    // One clean-up at a time: the start's put back never runs beside a clean-up of the same playlist.
    let spotifyDedupeBusy = false;
    const spotifyRowsOf = (c, subId) => async () => {
        await c.album(subId); // its rows as they are now
        const read = c.playlistRows(subId);
        if (!read || !Array.isArray(read.rows)) throw new Error(tr('library.spotifyRemoveFailed', { msg: 'playlist' }));
        return read.rows;
    };
    function spotifyOfCopy(playlistId) {
        const sp = serviceServer('spotify');
        const c = sp ? client(sp.id) : null;
        return String(playlistId).startsWith('sp_') && c && typeof c.removeFromPlaylist === 'function' && typeof c.addToPlaylist === 'function' && typeof c.playlistRows === 'function' ? c : null;
    }
    /// The duplicates of a Kaona playlist, as its page shows them (duplicates.js findDuplicates, strict).
    async function playlistDuplicates(id) {
        return findDuplicates(await playlistTracks(id), { strict: true });
    }
    /// Its duplicates taken out: Kaona's in one write, then (a Spotify copy) Spotify's rows held twice. `spotify`:
    /// false leaves Spotify's own duplicates. `onProgress({ step: 'spotify', done, total })`. → { removed, spotify }.
    async function cleanPlaylistDuplicates(id, { spotify = true, onProgress = () => {} } = {}) {
        if (!playlistById(id)) throw new Error(tr('library.playlist.notFound'));
        const { report, gone, kept, out } = await inPlaylistTurn(id, async () => {
            const items = await db.playlists.items(id);
            const tracks = items.map((it) => itemTrack(it) || { id: it.trackId, title: '', artist: '', unavailable: true });
            const report = findDuplicates(tracks, { strict: true });
            const gone = new Set(report.removeIndices);
            const kept = items.filter((_, i) => !gone.has(i));
            const out = items.filter((_, i) => gone.has(i)).map((it) => it.trackId);
            if (gone.size) await db.playlists.setItems(id, kept);
            return { report, gone, kept, out };
        });
        let removed = 0;
        if (gone.size) {
            playlists = await db.playlists.list();
            emit('playlists', { id });
            schedulePlaylistSync();
            removed = out.length;
            if (String(id).startsWith('sp_')) {
                const sidOf = (tid) => spotifySongId(tid) || (() => { try { return playlistMirror && playlistMirror.spotifyIdOf ? playlistMirror.spotifyIdOf(id, tid) : null; } catch { return null; } })();
                const keptSongs = new Set(kept.map((it) => sidOf(it.trackId)).filter(Boolean));
                const keptKeys = new Set(kept.map((it) => String(it.trackId).split(':').pop()));
                const songs = [...new Set(out.map(sidOf).filter((x) => x && !keptSongs.has(x)))];
                toldMirror({ id, op: 'remove', trackIds: out.filter((tid) => !keptKeys.has(String(tid).split(':').pop())), spotifyIds: songs });
                const c = spotifyOfCopy(id);
                if (c && songs.length) {
                    try { await c.removeFromPlaylist(String(id).slice(3), songs); }
                    catch (e) {
                        const scope = e && (e.status === 403 || e.status === 401);
                        const err = new Error(scope ? tr('library.spotifyRemoveScope') : tr('library.spotifyRemoveFailed', { msg: (e && e.message) || String(e) }));
                        err.keptInKaona = true;
                        throw err;
                    }
                }
            }
        }
        let atSpotify = null;
        const c = spotify ? spotifyOfCopy(id) : null;
        if (c && !spotifyBlocked('playlists') && !spotifyDedupeBusy) {
            const subId = String(id).slice(3);
            spotifyDedupeBusy = true;
            try {
                atSpotify = await runSpotifyDedupe({
                    playlistId: subId, read: spotifyRowsOf(c, subId), journal: dedupeJournals().of(subId),
                    remove: (ids) => c.removeFromPlaylist(subId, ids),
                    add: (ids, position) => c.addToPlaylist(subId, ids, { position }),
                    onProgress: (p) => onProgress({ step: 'spotify', ...p }),
                    stop: () => spotifyBlocked('playlists'),
                });
            } finally { spotifyDedupeBusy = false; }
        }
        return { removed, exactCount: report.exactCount, nearCount: report.nearCount, spotify: atSpotify };
    }
    /// What a stopped Spotify clean-up took out and did not put back yet (the app closed, the quota's pause): put
    /// back, the playlist read first (only the songs it lacks). At start, then now and then (main.js). → songs.
    async function resumeSpotifyDedupes() {
        const journals = dedupeJournals();
        const pending = journals.pending();
        if (!pending.length || spotifyDedupeBusy || spotifyBlocked('playlists')) return 0;
        const c = spotifyOfCopy('sp_' + pending[0]);
        if (!c) return 0;
        spotifyDedupeBusy = true;
        let n = 0;
        try {
            for (const subId of pending) {
                if (spotifyBlocked('playlists')) break;
                const rows = await spotifyRowsOf(c, subId)();
                n += await resumeSpotifyDedupe({ playlistId: subId, rows, journal: journals.of(subId), add: (ids, position) => c.addToPlaylist(subId, ids, { position }) });
            }
        } finally { spotifyDedupeBusy = false; }
        return n;
    }

    async function movePlaylistItem(id, from, to) {
        const moved = await inPlaylistTurn(id, async () => {
            const items = await db.playlists.items(id);
            if (from === to || from < 0 || from >= items.length) return null;
            const [one] = items.splice(from, 1);
            items.splice(Math.max(0, Math.min(items.length, to)), 0, one);
            await db.playlists.setItems(id, items);
            return one;
        });
        if (!moved) return;
        emit('playlists', { id });
        schedulePlaylistSync();
        toldMirror({ id, op: 'move', trackIds: [moved.trackId] });
    }

    // ----- Playlists on the account ------------------------------------------
    // The Kaolu Account keeps every playlist (kaona-api /v1/me/playlists): items as
    // portable references plus a snapshot without secrets. The device notes,
    // per playlist, the two versions it last agreed on ({ r: the account's
    // updatedAt, l: its own }), or { gone: at } for one deleted here. Then:
    // changed only here → sent; only there → taken; both → the newest wins;
    // deleted on one side and untouched on the other → deleted on both.

    // What this device and the account last agreed on, per playlist: { r, l } the account's date and this
    // device's, `b` when the version itself is kept (PL_BASE_KEY + id: its title and its songs' references, the
    // starting point of a merge), or { gone } the date it was deleted here. Read once, then shared by the sync
    // and by a deletion made meanwhile. On this device only.
    const PL_SYNC_KEY = 'playlists:sync';
    const PL_BASE_KEY = 'playlists:base:';
    let plState = null;
    const plRemoving = new Set(); // being deleted right now
    async function playlistSyncState() {
        if (!plState) { const read = await db.settings.get(PL_SYNC_KEY, {}); if (!plState) plState = read && typeof read === 'object' ? { ...read } : {}; }
        return plState;
    }
    const savePlaylistSyncState = () => db.settings.set(PL_SYNC_KEY, plState);
    const ACCOUNT_SNAPSHOT = ['title', 'artist', 'album', 'albumArtist', 'service', 'access', 'isrc', 'uploader', 'genre', 'permalinkUrl', 'uploaderUrl', 'durationMs', 'year', 'trackNo', 'discNo', 'ytVideo'];
    // A cover address the account may keep: http(s), no credentials in it (a Subsonic cover URL carries the
    // token, a Plex one too: dropped). One rule for all that goes to the account: share-card.js accountCover.
    const shareableUrl = accountCover;
    function accountSnapshot(t) {
        if (!t) return null;
        const out = {};
        for (const k of ACCOUNT_SNAPSHOT) if (t[k] !== undefined && t[k] !== null && t[k] !== '') out[k] = t[k];
        const cover = shareableUrl(t.cover);
        if (cover) out.cover = cover;
        return Object.keys(out).length ? out : null;
    }
    const refOf = (trackId) => (String(trackId).startsWith('src:') ? String(trackId) : portableRef(trackId) || String(trackId));
    const canSyncPlaylists = () => kaona.isSignedIn() && typeof kaona.listPlaylists === 'function';

    let plSyncing = null;
    let plAgain = false;
    let plTimer = null;
    function schedulePlaylistSync(ms = 1500) {
        if (!canSyncPlaylists()) return;
        clearTimeout(plTimer);
        plTimer = setTimeout(() => syncPlaylists().catch((e) => console.warn('[playlists]', e.message || e)), ms);
        if (plTimer && plTimer.unref) plTimer.unref();
    }
    function syncPlaylists() {
        if (plSyncing) { plAgain = true; return plSyncing; }
        plSyncing = (async () => {
            // What changed, summed over the passes (a change during a pass asks for another).
            const total = { sent: 0, taken: 0, removed: 0 };
            try {
                do {
                    plAgain = false;
                    const r = await syncPlaylistsOnce();
                    for (const k of Object.keys(total)) total[k] += r[k];
                } while (plAgain);
            } finally { plSyncing = null; }
            return total;
        })();
        return plSyncing;
    }

    const playlistHere = async (id) => (await db.playlists.list()).find((x) => x.id === id) || null;
    /// The version this device and the account now share. `was`: the note the sync started from; another one
    /// there (deleted meanwhile) stays, and the next pass compares again.
    async function noteSynced(id, state, was, dates, version) {
        if (state[id] === was) await db.settings.set(PL_BASE_KEY + id, version);
        if (state[id] !== was) { plAgain = true; return false; }
        state[id] = { ...dates, b: 1 };
        return true;
    }

    /// This device's version sent: 'sent', 'newer' (the account holds a newer one) or 'gone' (no longer here).
    async function pushPlaylist(id, state) {
        const was = state[id];
        const { p, items } = await inPlaylistTurn(id, async () => ({ p: await playlistHere(id), items: await db.playlists.items(id) }));
        if (!p) return 'gone';
        const body = {
            id, title: p.title, updatedAt: p.updatedAt,
            items: items.map((it) => {
                const snap = accountSnapshot(it.snapshot || getTrackSync(it.trackId));
                return snap ? { ref: refOf(it.trackId), s: snap } : { ref: refOf(it.trackId) };
            }),
        };
        let r;
        try { r = await kaona.putPlaylist(body); } catch (e) {
            if (e && e.status === 409) return 'newer';
            throw e;
        }
        await noteSynced(id, state, was, { r: (r && r.updatedAt) || p.updatedAt, l: p.updatedAt }, { title: p.title, refs: body.items.map((it) => it.ref) });
        return 'sent';
    }

    // A reference of the account as this device names it: a local song under the id it had before the iPhone's
    // ids changed (local-ids.js) is today's.
    const fromAccountRef = (ref) => (String(ref).startsWith('src:') && idFromRef(ref)) || idAliases[ref] || String(ref);
    const playlistItemKey = (it) => refOf(fromAccountRef(it.trackId));
    /// The account's version, its songs named as here; null when the answer holds no list of songs.
    async function readAccountPlaylist(id) {
        const r = await kaona.getPlaylist(id);
        if (!r || !Array.isArray(r.items)) { console.warn('[playlists]', 'no songs in the answer', id); return null; }
        return {
            title: r.title, updatedAt: r.updatedAt,
            items: r.items.map((it) => ({ trackId: fromAccountRef(it.ref), snapshot: it.s || null })),
            version: { title: r.title, refs: r.items.map((it) => String(it.ref)) },
        };
    }

    /// The account's version written whole here, with its date. `seen`: the local date the sync decided on
    /// (null: not here); a playlist changed or deleted since then is left alone, for the next pass to compare
    /// again.
    async function pullPlaylist(id, state, seen) {
        const was = state[id];
        const r = await readAccountPlaylist(id);
        if (!r) return false;
        const taken = await inPlaylistTurn(id, async () => {
            const there = await playlistHere(id);
            if (state[id] !== was || (there ? there.updatedAt : null) !== seen) return false;
            await db.playlists.replace(id, r);
            return true;
        });
        if (!taken) { plAgain = true; return false; }
        const now = await playlistHere(id);
        await noteSynced(id, state, was, { r: r.updatedAt, l: now ? now.updatedAt : 0 }, r.version);
        for (const it of r.items) itemTrack(it);
        return true;
    }

    /// Changed here and on the account: both changes in one version (playlist-merge.js), written here, then sent.
    /// The list written here comes first, the common version after it: stopped in between, the next sync merges
    /// again to the same result.
    async function mergePlaylist(id, state, out) {
        const was = state[id];
        const r = await readAccountPlaylist(id);
        if (!r) return;
        const base = await db.settings.get(PL_BASE_KEY + id, null);
        const merged = await inPlaylistTurn(id, async () => {
            const there = await playlistHere(id);
            if (!there || state[id] !== was) return null;
            const m = mergePlaylists({ base, mine: { ...there, items: await db.playlists.items(id) }, theirs: r, key: playlistItemKey });
            // The account's version as it is keeps its date; another one is newer than both.
            const updatedAt = m.sameAsTheirs ? r.updatedAt : Math.max(Date.now(), there.updatedAt + 1, (Number(r.updatedAt) || 0) + 1);
            await db.playlists.replace(id, { title: m.title, items: m.items, updatedAt });
            return m;
        });
        if (!merged) { plAgain = true; return; }
        if (!merged.sameAsMine) { out.taken++; for (const it of merged.items) itemTrack(it); }
        if (!(await noteSynced(id, state, was, { r: r.updatedAt, l: merged.sameAsTheirs ? r.updatedAt : 0 }, r.version)) || merged.sameAsTheirs) return;
        const sent = await pushPlaylist(id, state);
        if (sent === 'sent') out.sent++;
        else if (sent === 'newer') schedulePlaylistSync(); // changed again elsewhere meanwhile
    }

    async function syncPlaylistsOnce() {
        if (!canSyncPlaylists()) return { sent: 0, taken: 0, removed: 0 };
        const state = await playlistSyncState();
        const out = { sent: 0, taken: 0, removed: 0 };
        try { await syncPlaylistsWith(state, out); } finally { await savePlaylistSyncState(); }
        if (out.taken || out.removed) {
            playlists = await db.playlists.list();
            emit('playlists');
        }
        return out;
    }
    async function syncPlaylistsWith(state, out) {
        const remote = new Map((await kaona.listPlaylists()).map((r) => [r.id, r]));
        const mine = await db.playlists.list();
        const here = new Map(mine.map((p) => [p.id, p]));

        // Deleted here since the last sync: the account learns it.
        for (const [id, st] of Object.entries(state)) {
            if (!st || !st.gone || here.has(id)) continue;
            const r = remote.get(id);
            if (r && !r.deleted) {
                try { await kaona.deletePlaylist(id, st.gone); } catch (e) {
                    if (!(e && e.status === 409)) throw e;
                    delete state[id]; // changed elsewhere afterwards: it comes back below
                    continue;
                }
                remote.set(id, { ...r, deleted: true });
            }
            if (state[id] === st) delete state[id];
            if (r) out.removed++;
        }

        for (const p of mine) {
            if (plRemoving.has(p.id)) continue;
            const st = state[p.id];
            const r = remote.get(p.id);
            const again = !!(st && st.gone); // deleted here, then made again under the same id: this one
            const localChanged = !st || st.l !== p.updatedAt;
            const remoteChanged = !!r && (!st || st.r !== r.updatedAt);
            if (r && r.deleted && st && !localChanged) {
                const erased = await inPlaylistTurn(p.id, async () => {
                    const there = await playlistHere(p.id);
                    if (there && there.updatedAt !== p.updatedAt) return false; // changed meanwhile: kept
                    if (there) await db.playlists.remove(p.id);
                    return true;
                });
                if (!erased) { plAgain = true; continue; }
                await db.settings.set(PL_BASE_KEY + p.id, null);
                if (state[p.id] === st) delete state[p.id];
                out.removed++;
            } else if (localChanged && remoteChanged && !r.deleted && !again) {
                await mergePlaylist(p.id, state, out);
            } else if (localChanged) {
                const sent = await pushPlaylist(p.id, state);
                if (sent === 'sent') out.sent++;
                else if (sent === 'newer' && r && !r.deleted) await mergePlaylist(p.id, state, out);
            } else if (remoteChanged && !r.deleted) {
                if (await pullPlaylist(p.id, state, p.updatedAt)) out.taken++;
            } else if (r && !r.deleted && !st.b) {
                // The same on both sides, its version not kept yet.
                const version = await inPlaylistTurn(p.id, async () => {
                    const there = await playlistHere(p.id);
                    return there && there.updatedAt === p.updatedAt ? { title: there.title, refs: (await db.playlists.items(p.id)).map((it) => refOf(it.trackId)) } : null;
                });
                if (version) await noteSynced(p.id, state, st, { r: st.r, l: st.l }, version);
            }
        }

        for (const r of remote.values()) {
            if (r.deleted || here.has(r.id) || (state[r.id] && state[r.id].gone)) continue;
            if (await pullPlaylist(r.id, state, null)) out.taken++;
        }
    }

    // ----- Offline listening --------------------------------------------------
    // Server tracks copied to the device (platform.downloadFile, Tauri only).
    // The index keeps a snapshot of each track: with no network, the track
    // still lists and plays, from its file.

    const offline = new Map(); // track id → { path, size, coverPath, snapshot, addedAt }

    async function loadOffline() {
        if (!db.offline) return;
        // Never a reason not to start: an older database (or a frontend newer
        // than its app) may not have the table yet.
        let rows = [];
        try { rows = await db.offline.list(); } catch (e) { console.warn('[offline]', e && e.message ? e.message : e); return; }
        // The iPhone's app folder moves when the app is installed again: a
        // file kept is where its name says, in today's folder.
        let dir = '';
        if (typeof platform.offlineDir === 'function') { try { dir = String(await platform.offlineDir() || ''); } catch { dir = ''; } }
        if (dir) {
            const here = (p) => (p && !p.startsWith(dir + '/') ? `${dir}/${String(p).split('/').pop()}` : p);
            let moved = 0;
            rows = await Promise.all(rows.map(async (row) => {
                const next = { ...row, path: here(row.path), coverPath: row.coverPath ? here(row.coverPath) : row.coverPath };
                if (next.path === row.path && next.coverPath === row.coverPath) return row;
                moved += 1;
                await db.offline.put(next).catch(() => {});
                return next;
            }));
            if (moved) console.info('[offline] dossier déplacé : ' + moved + ' titre(s) retrouvé(s)');
        }
        for (const row of rows) {
            offline.set(row.trackId, row);
            if (row.snapshot && row.snapshot.source === 'sub' && !subTracks.has(row.trackId)) subTracks.set(row.trackId, row.snapshot);
        }
    }

    const isOffline = (id) => offline.has(id);
    // What a downloaded title weighs, and since when it is here.
    const offlineInfo = (id) => { const r = offline.get(id); return r ? { size: r.size || 0, addedAt: r.addedAt || 0 } : null; };
    const offlineTracks = () => [...offline.entries()]
        .map(([id, row]) => { const t = getTrackSync(id) || row.snapshot; return t ? { ...t, id } : null; })
        .filter(Boolean);

    // Downloads what is not there yet, one file after the other; says how
    // many went in and which failed. Covers are fetched once per album.
    // The server's own right to download (Jellyfin, Emby). A « no » is remembered, offline too; a server that
    // has not answered yet is taken for a yes, and asked again before anything is fetched.
    const NO_DOWNLOAD_KEY = 'servers:noDownload';
    let noDownload = new Set();
    async function askDownloadRight(serverId) {
        const c = client(serverId);
        if (!c || typeof c.canDownload !== 'function') return true;
        let may;
        try { may = await c.canDownload(); } catch { return !noDownload.has(serverId); }
        if (may === noDownload.has(serverId)) {
            if (may) noDownload.delete(serverId); else noDownload.add(serverId);
            await db.settings.set(NO_DOWNLOAD_KEY, [...noDownload]).catch(() => {});
            emit('servers');
        }
        return may;
    }
    const mayDownload = (id) => { const p = parseId(String(id || '')); return !(p.kind === 'sub' && noDownload.has(p.serverId)); };
    // `ids` without those of a server that says no, each server asked once.
    async function allowedDownloads(ids) {
        const asked = new Map();
        const out = [];
        for (const id of ids) {
            const p = parseId(String(id || ''));
            if (p.kind === 'sub') {
                if (!asked.has(p.serverId)) asked.set(p.serverId, await askDownloadRight(p.serverId));
                if (!asked.get(p.serverId)) continue;
            }
            out.push(id);
        }
        return out;
    }

    // Where a title's file comes from, at the download quality (stream-quality.js).
    function downloadSource(c, t) {
        const suffix = String(t.suffix || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'mp3';
        return typeof c.downloadUrl === 'function'
            ? c.downloadUrl(t.subId, { maxBitRate: quality.download(), suffix })
            : { url: c.streamUrl(t.subId), ext: suffix };
    }

    // The plan of downloads for the phone to make by itself, the app closed
    // (offline-keep.js, KaonaDownloads.kt): each title's address, the file
    // it becomes (as downloadTracks names it), its cover and its snapshot.
    async function planDownloads(ids) {
        const out = [];
        for (const id of await allowedDownloads([...new Set(ids)].filter((x) => !offline.has(x)))) {
            let t = getTrackSync(id);
            if (!t) { try { await playerTrack(id); } catch { /* gone */ } t = getTrackSync(id); }
            if (!t || t.source !== 'sub' || t.service) continue;
            const c = client(t.serverId);
            if (!c) continue;
            const { url, ext } = downloadSource(c, t);
            out.push({
                trackId: id, url, name: 't' + hash(id).toString(36), ext,
                cover: /^https?:/.test(t.cover || '') ? t.cover : '', coverName: 'c' + hash(/^https?:/.test(t.cover || '') ? t.cover : id).toString(36),
                snapshot: snapshotOf(id),
            });
        }
        return out;
    }

    // Titles the phone downloaded by itself: their rows, as downloadTracks writes them.
    async function adoptDownloads(files) {
        let n = 0;
        for (const f of files || []) {
            if (!f || !f.trackId || !f.path || offline.has(f.trackId)) continue;
            const row = { trackId: f.trackId, path: f.path, size: f.size || 0, coverPath: f.coverPath || null, snapshot: f.snapshot || snapshotOf(f.trackId), addedAt: Date.now() };
            await db.offline.put(row);
            offline.set(f.trackId, row);
            n += 1;
        }
        if (n) emit('offline');
        return n;
    }

    async function downloadTracks(ids, { onProgress } = {}) {
        if (!platform.canDownload || typeof platform.downloadFile !== 'function') throw new Error(tr('library.download.needsApp'));
        const wanted = [...new Set(ids)].filter((id) => !offline.has(id));
        const todo = await allowedDownloads(wanted);
        const refused = wanted.length - todo.length; // the server does not let this user download them
        // One file per picture (its address), not per album: a Jellyfin folder
        // of singles is one « album » whose songs each have their own cover.
        const covers = new Map();
        for (const row of offline.values()) if (row.snapshot && /^https?:/.test(row.snapshot.cover || '') && row.coverPath) covers.set(row.snapshot.cover, row.coverPath);
        let done = 0, failed = 0;
        for (const id of todo) {
            let downloadedPath = null;
            let downloadedCover = null;
            let picKey = '';
            try {
                let t = getTrackSync(id);
                if (!t) { await playerTrack(id); t = getTrackSync(id); }
                if (!t || t.source !== 'sub') { failed += 1; continue; }
                // A streaming service's track (SoundCloud) is never copied.
                if (t.service) { failed += 1; continue; }
                const c = client(t.serverId);
                if (!c) { failed += 1; continue; }
                const { url, ext } = downloadSource(c, t);
                const file = await platform.downloadFile(url, 't' + hash(id).toString(36), ext);
                downloadedPath = file && file.path ? file.path : null;
                const pic = /^https?:/.test(t.cover || '') ? t.cover : '';
                let coverPath = pic ? covers.get(pic) || null : null;
                if (!coverPath && pic) {
                    try {
                        coverPath = (await platform.downloadFile(pic, 'c' + hash(pic).toString(36), 'jpg')).path;
                        downloadedCover = coverPath;
                        picKey = pic;
                        covers.set(pic, coverPath);
                    } catch { coverPath = null; }
                }
                const row = { trackId: id, path: file.path, size: file.size || 0, coverPath, snapshot: snapshotOf(id), addedAt: Date.now() };
                await db.offline.put(row);
                offline.set(id, row);
                done += 1;
            } catch (e) {
                if (picKey && downloadedCover) covers.delete(picKey);
                const partial = [downloadedPath, downloadedCover].filter(Boolean);
                if (partial.length && typeof platform.removeFiles === 'function') {
                    try { await platform.removeFiles(partial); } catch { /* ignore cleanup error */ }
                }
                console.warn('[offline]', id, e && e.message ? e.message : e);
                failed += 1;
            }
            if (onProgress) onProgress(done + failed, todo.length);
        }
        if (done) {
            for (const [pid, hit] of playlistCache) {
                const p = serverPlaylistById(pid);
                if (p && hit.list.some((t) => todo.includes(t.id))) await rememberList(p, hit.list).catch(() => {});
            }
        }
        emit('offline');
        return { done, failed, skipped: ids.length - todo.length - refused, ...(refused ? { refused } : {}) };
    }

    // Deletes the files (and a cover no other track needs) and the rows.
    async function removeOffline(ids) {
        const gone = new Set(ids.filter((id) => offline.has(id)));
        if (!gone.size) return 0;
        const keepCovers = new Set([...offline.entries()].filter(([id]) => !gone.has(id)).map(([, r]) => r.coverPath).filter(Boolean));
        const paths = [];
        for (const id of gone) {
            const row = offline.get(id);
            paths.push(row.path);
            if (row.coverPath && !keepCovers.has(row.coverPath) && !paths.includes(row.coverPath)) paths.push(row.coverPath);
        }
        if (typeof platform.removeFiles === 'function') { try { await platform.removeFiles(paths); } catch (e) { console.warn('[offline]', e); } }
        await db.offline.remove([...gone]);
        for (const id of gone) offline.delete(id);
        if (offlineNow()) countOwnOffline().catch(() => {});
        emit('offline');
        return gone.size;
    }

    async function offlineUsage() {
        if (typeof platform.offlineUsage === 'function') { try { return await platform.offlineUsage(); } catch { /* below */ } }
        let bytes = 0;
        for (const row of offline.values()) bytes += row.size || 0;
        return { files: offline.size, bytes };
    }

    // ----- Offline mode --------------------------------------------------------
    // Chosen (Réglages › Hors ligne, offline:mode 'on') or no network ('auto'):
    // the library is what is on the device, its folders and the downloaded
    // titles, with their albums and the playlists they are in. No server is
    // asked; back online, the servers load again.

    const OFFLINE_MODE = 'offline:mode';
    const OFFLINE_LISTS = 'offline:lists';
    let offlineMode = 'auto';
    let netDown = false;
    const offlineNow = () => offlineMode === 'on' || (offlineMode === 'auto' && netDown);
    // A server playlist with titles on the device: what it was, and its
    // songs in order (only the ones on the device play offline).
    const offlineLists = new Map(); // playlist id -> { meta, ids }

    // Downloads made before covers were kept per picture: songs of one
    // « album » (a Jellyfin folder of singles) shared its first cover. Once,
    // online: each gets its own picture again.
    async function repairCovers() {
        if (offlineNow() || !platform.canDownload || typeof platform.downloadFile !== 'function') return;
        if (await db.settings.get('offline:coversV2', false).catch(() => false)) return;
        const byPath = new Map();
        for (const row of offline.values()) {
            if (!row.coverPath || !row.snapshot) continue;
            if (!byPath.has(row.coverPath)) byPath.set(row.coverPath, []);
            byPath.get(row.coverPath).push(row);
        }
        let fixed = 0;
        for (const rows of byPath.values()) {
            const pics = new Set(rows.map((r) => r.snapshot.cover).filter((c) => /^https?:/.test(c || '')));
            if (pics.size < 2) continue;
            for (const row of rows) {
                const pic = row.snapshot.cover;
                if (!/^https?:/.test(pic || '')) continue;
                try {
                    const file = await platform.downloadFile(pic, 'c' + hash(pic).toString(36), 'jpg');
                    const next = { ...row, coverPath: file.path };
                    await db.offline.put(next);
                    offline.set(row.trackId, next);
                    fixed += 1;
                } catch { /* again next time */ return; }
            }
        }
        await db.settings.set('offline:coversV2', true).catch(() => {});
        if (fixed) { console.info('[offline] pochettes corrigées :', fixed); emit('offline'); }
    }

    // A picture replaced on the server (Jellyfin: a new tag in its address)
    // after the song was downloaded: the song's saved copy is replaced too,
    // twice a day at most, online. A song never opened since only has its
    // download's snapshot, so the server is asked, a hundred at a time.
    // « Actualiser les métadonnées » (force) asks at once, and renews the
    // snapshot's names too.
    async function checkOfflineCovers({ force = false } = {}) {
        if (offlineNow() || typeof platform.downloadFile !== 'function') return 0;
        const last = await db.settings.get('offline:coversChecked', 0).catch(() => 0);
        if (!force && Date.now() - (Number(last) || 0) < 12 * 3600 * 1000) return 0;
        const byServer = new Map();
        for (const row of offline.values()) {
            const s = row.snapshot;
            if (!row.coverPath || !s || s.source !== 'sub' || s.service || !s.serverId || !s.subId) continue;
            const c = client(s.serverId);
            if (!c || typeof c.songs !== 'function') continue;
            if (!byServer.has(s.serverId)) byServer.set(s.serverId, []);
            byServer.get(s.serverId).push(row);
        }
        let fixed = 0;
        for (const [serverId, rows] of byServer) {
            const c = client(serverId);
            for (let i = 0; i < rows.length; i += 100) {
                const part = rows.slice(i, i + 100);
                const now = new Map((await c.songs(part.map((r) => r.snapshot.subId))).map((s) => [s.id, normalizeSong(serverId, s)]));
                for (const row of part) {
                    const t = now.get(row.snapshot.subId);
                    if (!t) continue;
                    if (force) {
                        const names = ['title', 'artist', 'album', 'albumArtist', 'year', 'genre'].filter((k) => t[k] !== row.snapshot[k]);
                        if (names.length) {
                            const renamed = { ...row, snapshot: { ...row.snapshot, ...Object.fromEntries(names.map((k) => [k, t[k]])) } };
                            await db.offline.put(renamed);
                            offline.set(row.trackId, renamed);
                            row.snapshot = renamed.snapshot;
                        }
                    }
                    if (!/^https?:/.test(t.cover || '') || t.cover === row.snapshot.cover) continue;
                    const file = await platform.downloadFile(t.cover, 'c' + hash(t.cover).toString(36), 'jpg');
                    const next = { ...offline.get(row.trackId), coverPath: file.path, snapshot: { ...row.snapshot, cover: t.cover } };
                    await db.offline.put(next);
                    offline.set(row.trackId, next);
                    const known = subTracks.get(row.trackId);
                    if (known) subTracks.set(row.trackId, { ...known, cover: t.cover });
                    fixed += 1;
                }
            }
        }
        await db.settings.set('offline:coversChecked', Date.now()).catch(() => {});
        if (fixed) { console.info('[offline] pochettes mises à jour :', fixed); emit('offline'); }
        return fixed;
    }

    // Réglages › Sources › « Actualiser les métadonnées », as Jellyfin's own:
    // every server's albums, playlists and songs asked again now, the songs
    // already shown take their new names and pictures, and the downloaded
    // ones their new covers. Says how many songs and covers.
    async function refreshMetadata() {
        if (offlineNow()) throw new Error(tr('library.offlineNoRefresh'));
        albumTrackIds.clear();
        playlistCache.clear();
        await refreshServers();
        await indexSongs({ fresh: true });
        for (const [id, t] of indexed) {
            const seen = subTracks.get(id);
            if (seen) subTracks.set(id, { ...seen, ...t, playCount: Math.max(seen.playCount || 0, t.playCount || 0) || undefined });
        }
        const covers = await checkOfflineCovers({ force: true }).catch(() => 0);
        changed();
        emit('albums');
        return { songs: indexed.size, covers };
    }

    async function loadOfflineMode() {
        offlineMode = (await db.settings.get(OFFLINE_MODE, 'auto').catch(() => 'auto')) === 'on' ? 'on' : 'auto';
        const lists = await db.settings.get(OFFLINE_LISTS, null).catch(() => null);
        for (const [id, rec] of Object.entries(lists || {})) if (rec && rec.meta && Array.isArray(rec.ids)) offlineLists.set(id, rec);
        const nav = typeof navigator !== 'undefined' ? navigator : null;
        netDown = !!nav && nav.onLine === false;
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('online', () => setNetworkDown(false));
            window.addEventListener('offline', () => setNetworkDown(true));
            // A phone asleep may miss the change: asked again when Kaona comes
            // back to the screen, and every 15 s while there is no network.
            const recheck = () => { if (nav && typeof nav.onLine === 'boolean') setNetworkDown(!nav.onLine); };
            window.addEventListener('focus', recheck);
            window.addEventListener('pageshow', recheck);
            if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) recheck(); });
            const poll = setInterval(() => { if (netDown) recheck(); }, 15000);
            if (poll && poll.unref) poll.unref();
        }
    }
    function modeChanged(was) {
        if (offlineNow() === was) return;
        playlistCache.clear();
        if (!offlineNow()) forgetFailures(() => true); // back online: the network was why
        changed();
        emit('offline-mode', { on: offlineNow() });
        if (!offlineNow()) { connectServers(); syncPending().catch(() => {}); }
        else countOwnOffline().catch(() => {});
    }
    // Kaona's own playlists: how many of their titles play offline.
    let ownOffline = null; // playlist id -> count
    async function countOwnOffline() {
        const m = new Map();
        for (const p of playlists) {
            const items = await db.playlists.items(p.id);
            m.set(p.id, items.filter((it) => offline.has(it.trackId) || String(it.trackId).startsWith('local:')).length);
        }
        ownOffline = m;
        if (offlineNow()) emit('playlists');
    }
    function setNetworkDown(down) {
        const was = offlineNow();
        netDown = !!down;
        modeChanged(was);
    }
    async function setOfflineMode(mode) {
        const was = offlineNow();
        offlineMode = mode === 'on' ? 'on' : 'auto';
        await db.settings.set(OFFLINE_MODE, offlineMode);
        modeChanged(was);
    }

    const offlineCover = (id) => { const row = offline.get(id); return row && row.coverPath ? platform.fileUrl(row.coverPath) : ''; };

    // Kept when one of its titles is on the device, or it is kept up to date
    // there (⤓, offline-keep.js); forgotten otherwise.
    let listsTimer = null;
    async function rememberList(p, list) {
        const ids = list.map((t) => t.id);
        const kept = (await db.settings.get('offline:playlists', []).catch(() => [])) || [];
        const wanted = ids.some((id) => offline.has(id)) || kept.includes(p.id);
        const before = offlineLists.get(p.id);
        if (wanted) {
            const meta = { id: p.id, serverId: p.serverId, subId: p.subId, title: p.title, cover: p.cover || '', serverName: p.serverName || '',
                ...(p.folder ? { folder: true } : {}), ...(p.service ? { service: p.service } : {}), ...(p.pinned ? { pinned: true } : {}) };
            // Its own picture on the device too (a Jellyfin collage, a SoundCloud artwork).
            const kept = before && before.meta.coverPath && before.meta.cover === meta.cover ? before.meta.coverPath : null;
            if (kept) meta.coverPath = kept;
            else if (/^https?:/.test(meta.cover) && platform.canDownload && typeof platform.downloadFile === 'function') {
                try { meta.coverPath = (await platform.downloadFile(meta.cover, 'p' + hash(p.id).toString(36), 'jpg')).path; } catch { /* the titles' covers stand in */ }
            }
            if (before && before.meta.title === meta.title && before.meta.coverPath === meta.coverPath && before.ids.join() === ids.join()) return;
            offlineLists.set(p.id, { meta, ids: ids.slice(0, 5000) });
        } else if (before) {
            offlineLists.delete(p.id);
            if (before.meta.coverPath && typeof platform.removeFiles === 'function') platform.removeFiles([before.meta.coverPath]).catch(() => {});
        } else return;
        clearTimeout(listsTimer);
        listsTimer = setTimeout(() => db.settings.set(OFFLINE_LISTS, Object.fromEntries(offlineLists)).catch(() => {}), 500);
    }
    function offlinePlaylists() {
        const out = [];
        for (const { meta, ids } of offlineLists.values()) {
            const on = ids.filter((id) => offline.has(id));
            if (!on.length) continue;
            const withCover = on.find((id) => offline.get(id).coverPath);
            const own = meta.coverPath ? platform.fileUrl(meta.coverPath) : '';
            out.push({ ...meta, count: on.length, cover: own || (withCover && offlineCover(withCover)) || meta.cover });
        }
        return out;
    }
    function offlineListTracks(id) {
        const rec = offlineLists.get(id);
        if (!rec) return [];
        return rec.ids.filter((x) => offline.has(x)).map((x) => { const t = getTrackSync(x) || offline.get(x).snapshot; return t ? { ...t, id: x, cover: offlineCover(x) || t.cover } : null; }).filter(Boolean);
    }
    // The albums of the downloaded titles (their server's, when it was loaded).
    function offlineAlbums() {
        const map = new Map();
        // The servers' albums by id (the first of an id, as a search through them all would give).
        let serverAlbums = null;
        const knownAlbum = (id) => {
            if (!serverAlbums) {
                serverAlbums = new Map();
                for (const list of subAlbums.values()) for (const x of list) if (!serverAlbums.has(x.id)) serverAlbums.set(x.id, x);
            }
            return serverAlbums.get(id);
        };
        for (const t of offlineTracks()) {
            if (!t.albumKey) continue;
            let a = map.get(t.albumKey);
            if (!a) {
                const known = knownAlbum(t.albumKey);
                const artist = t.albumArtist || t.artist || 'Artiste inconnu';
                a = {
                    ...(known || { id: t.albumKey, source: 'sub', serverId: t.serverId, subId: t.albumKey.split(':').slice(3).join(':'), title: t.album || 'Album', artist, artistKey: artistId(artist), year: t.year || null, genres: t.genre ? [t.genre] : [] }),
                    cover: offlineCover(t.id) || (known && known.cover) || t.cover || '',
                    trackCount: 0, durationMs: 0, addedAt: (offline.get(t.id) || {}).addedAt || null,
                };
                map.set(t.albumKey, a);
            }
            a.trackCount += 1;
            a.durationMs += t.durationMs || 0;
        }
        return [...map.values()];
    }

    const shuffle = (arr) => { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; };

    // A random mix: up to `albumsMax` albums drawn from `list`, their tracks
    // loaded (a server that does not answer is skipped), shuffled, cut to
    // `limit`. Local tracks and the Uppwind catalogue answer at once.
    async function mixTrackIds(list, { limit = 100, albumsMax = 30 } = {}) {
        const picked = shuffle([...list]).slice(0, albumsMax);
        const ids = [];
        for (const a of picked) {
            try { ids.push(...(await albumTracks(a.id)).map((t) => t.id)); } catch { /* skipped */ }
        }
        return shuffle(ids).slice(0, limit);
    }

    const albumById = (id) => {
        if (offlineNow()) return albums().find((a) => a.id === id) || remoteAlbums.get(id) || null;
        const a = sortedAlbums().byId.get(id);
        return (a && ownAlbum(a)) || remoteAlbums.get(id) || null;
    };
    /// A song's album read from its platform when its page opens (a Spotify
    /// song of a playlist: Lucas, 6 nov. « cliquer sur le nom de l'album »).
    const remoteAlbums = new Map();
    const REMOTE_ALBUM = /^album:sub:([^:]+):(al\..+)$/;
    const canOpenAlbum = (t) => !!(t && t.albumKey && (albumById(t.albumKey) || REMOTE_ALBUM.test(t.albumKey)));
    async function openAlbum(id) {
        const known = albumById(id);
        if (known) return known;
        const m = REMOTE_ALBUM.exec(String(id || ''));
        const c = m && client(m[1]);
        if (!c || typeof c.album !== 'function') return null;
        const raw = await c.album(m[2]);
        if (!raw) return null;
        const tracks = (raw.song || []).map((s) => normalizeSong(m[1], s));
        for (const t of tracks) subTracks.set(t.id, t);
        albumTrackIds.set(id, tracks.map((t) => t.id));
        const artist = raw.artist || (tracks[0] && (tracks[0].albumArtist || tracks[0].artist)) || 'Artiste inconnu';
        const a = {
            id, source: 'sub', serverId: m[1], subId: m[2], service: c.kind, remote: true,
            title: raw.title || raw.name || 'Album', artist, artistKey: artistId(artist),
            year: raw.year || null, genres: [], cover: c.coverUrl ? c.coverUrl(raw.coverArt) : '',
            trackCount: tracks.length, durationMs: tracks.reduce((n, t) => n + (t.durationMs || 0), 0),
        };
        remoteAlbums.set(id, a);
        return a;
    }
    // A track's album year, for rules over thousands of tracks: the albums
    // read once (albumById walks them all at each call).
    function albumYears() {
        let years = null;
        return (t) => {
            if (!t || !t.albumKey) return 0;
            if (!years) years = new Map(albums().map((a) => [a.id, a.year]));
            return years.get(t.albumKey) || 0;
        };
    }
    const artistById = (id) => {
        if (offlineNow()) return artists().find((a) => a.id === id) || null;
        const ar = sortedArtists().byId.get(id);
        return ar ? { ...ar } : null;
    };
    const albumsOfArtist = (artistKey) => albums().filter((a) => a.artistKey === artistKey).sort((a, b) => (a.year || 0) - (b.year || 0) || compare(a.title, b.title));

    const albumAsks = new Map(); // album id -> the server's answer on its way
    async function albumTracks(albumId) {
        if (offlineNow() && !albumId.startsWith('album:local:')) {
            return offlineTracks().filter((t) => t.albumKey === albumId).map((t) => ({ ...t, cover: offlineCover(t.id) || t.cover })).sort(trackSort);
        }
        if (albumTrackIds.has(albumId)) return albumTrackIds.get(albumId).map(getTrackSync).filter(Boolean);
        let tracks;
        if (albumId.startsWith('album:local:')) {
            tracks = [...local.values()].filter((t) => t.albumKey === albumId).sort(trackSort);
        } else {
            const m = /^album:sub:([^:]+):(.+)$/.exec(albumId);
            if (!m) return [];
            const c = client(m[1]);
            if (!c) return [];
            // Two pages that want the same album at once: one request.
            let asked = albumAsks.get(albumId);
            if (!asked) { asked = c.album(m[2]).finally(() => albumAsks.delete(albumId)); albumAsks.set(albumId, asked); }
            const raw = await asked;
            tracks = (raw.song || []).map((s) => normalizeSong(m[1], s));
            for (const t of tracks) subTracks.set(t.id, t);
            tracks.sort(trackSort);
        }
        albumTrackIds.set(albumId, tracks.map((t) => t.id));
        return tracks.map(withAlbumEdit);
    }

    function allLocalTracks() {
        return [...local.values()].sort((a, b) =>
            compare(a.albumArtist || a.artist, b.albumArtist || b.artist) || compare(a.album, b.album) || trackSort(a, b));
    }

    const rawTrack = (id) => local.get(id) || subTracks.get(id) || indexed.get(id) || underLiveRow(id) || ghosts.get(id) || ytTracks.get(id) || null;
    // A song named by a row that is gone (liveRow): the one of the row of today, under the id asked for.
    function underLiveRow(id) {
        const m = /^sub:([^:]+):(.+)$/.exec(String(id || ''));
        if (!m || !goneRows[m[1]]) return null;
        const now = subTrackId(liveRow(m[1]), m[2]);
        const t = now === id ? null : subTracks.get(now) || indexed.get(now);
        return t ? { ...t, id } : null;
    }
    // A song of an album he corrected (album-edits.js): shown with the album's new title and artist, a copy made
    // at each call (what is written on the song afterwards, its quality or its length, is in the next one).
    function withAlbumEdit(t) {
        if (!t || !albumEdits.size || !t.albumKey || strictSpotify(t)) return t;
        const edit = albumEdits.get(t.albumKey);
        if (!edit) return t;
        const a = sortedAlbums().byId.get(t.albumKey);
        return editedTrack(t, edit, a && a.orig ? a.orig.artist : '', artistId);
    }
    const getTrackSync = (id) => withAlbumEdit(rawTrack(id));

    /** What he corrected on an album (album-edits.js), or null. */
    const albumEdit = (id) => albumEdits.get(id) || null;
    /**
     * Saves his correction of an album: `form` { title, artist, cover } (cover: undefined keeps the one chosen,
     * '' removes it); what equals the source is no correction. null: all back as the source gives it.
     */
    async function editAlbum(id, form) {
        const a = sortedAlbums().byId.get(id) || remoteAlbums.get(id);
        if (!a) throw new Error(tr('library.albumEdit.unknown'));
        const orig = a.orig || { title: a.title, artist: a.artist };
        const kept = albumEdits.get(id) || null;
        const next = form ? editFrom(orig, form, kept) : null;
        const names = (await db.settings.get(ALBUM_EDITS_KEY, {}).catch(() => ({}))) || {};
        const covers = (await db.settings.get(ALBUM_COVERS_KEY, {}).catch(() => ({}))) || {};
        const named = next && (next.title || next.artist) ? { ...(next.title ? { title: next.title } : {}), ...(next.artist ? { artist: next.artist } : {}) } : null;
        if (named) names[id] = named; else delete names[id];
        if (next && next.cover) covers[id] = next.cover; else delete covers[id];
        await db.settings.set(ALBUM_EDITS_KEY, names);
        await db.settings.set(ALBUM_COVERS_KEY, covers);
        albumEdits = readEdits(names, covers);
        // Named anew, its cover may be found now (a miss under the old names is forgotten).
        if (foundCovers[id] === 'none' && next && (next.title || next.artist)) { delete foundCovers[id]; await db.settings.set('covers:found', foundCovers); }
        albumsChanged();
        emit('tracks');
        return albumById(id);
    }
    /** The edits kept anew (they came from the Kaolu Account). */
    async function readAlbumEdits() {
        return readEdits(await db.settings.get(ALBUM_EDITS_KEY, {}).catch(() => ({})), await db.settings.get(ALBUM_COVERS_KEY, {}).catch(() => ({})));
    }
    async function reloadAlbumEdits() {
        albumEdits = await readAlbumEdits();
        albumsChanged();
    }

    // The songs a rule of the search keeps at most (is:lossless over a whole library; the list draws a
    // few rows at a time).
    const FILTERED_MAX = 1000;
    // `localOnly`: what is loaded on this device, no server asked (Découvrir's « + Choisir », at each key).
    async function search(q, { localOnly = false } = {}) {
        const parsed = parseSearchQuery(q);
        const needle = norm(parsed.text);
        if (!needle && !parsed.hasFilters) return { tracks: [], albums: [], artists: [] };
        const filterCtx = {
            isLiked,
            isOffline,
            serverById,
            albumYear: albumYears(),
            albumOffline: (a) => a.source === 'local' || offlineTracks().some((t) => t.albumKey === a.id),
        };
        // A rule (is:lossless…) reads every Jellyfin song, not only the server's 50 search hits: the
        // index kept on the device first (Lucas, 18 Nov.: « Lossless » found a few of his many FLAC).
        // Kept on the device: at once; never asked yet: the server's answer is waited for, once.
        if (parsed.hasFilters && !offlineNow()) await indexSongs().catch(() => {});
        const ruled = (t) => !parsed.hasFilters || matchesTrackFilter(t, parsed.filters, filterCtx);
        if (!needle && parsed.hasFilters) {
            const seen = new Set();
            const pool = [];
            const push = (t) => { if (t && t.id && !seen.has(t.id)) { seen.add(t.id); pool.push(t); } };
            for (const t of allLocalTracks()) push(t);
            for (const t of subTracks.values()) push(t);
            for (const t of indexed.values()) push(t);
            for (const t of offlineTracks()) push(t);
            const filtered = filterSearchResults({
                tracks: pool,
                albums: albums(),
                artists: artists(),
            }, parsed.filters, filterCtx);
            return {
                tracks: filtered.tracks.slice(0, FILTERED_MAX),
                albums: filtered.albums.slice(0, 40),
                artists: filtered.artists.slice(0, 20),
            };
        }
        // With a rule, the rule before the cap (a hundred mp3 no longer hide the FLAC after them).
        const tracks = allLocalTracks()
            .filter((t) => (norm(t.title).includes(needle) || norm(t.artist).includes(needle) || norm(t.album).includes(needle)) && ruled(t))
            .slice(0, 100);
        // A rule and words: the songs of his servers already on the device too (Jellyfin's whole index).
        if (parsed.hasFilters && !localOnly && !offlineNow()) {
            const seen = new Set(tracks.map((t) => t.id));
            const hit = (t) => t && t.id && !seen.has(t.id) && (norm(t.title).includes(needle) || norm(t.artist).includes(needle) || norm(t.album).includes(needle)) && ruled(t);
            for (const pool of [subTracks.values(), indexed.values()]) {
                for (const t of pool) { if (tracks.length >= FILTERED_MAX) break; if (hit(t)) { seen.add(t.id); tracks.push(t); } }
            }
        }
        const albumsFound = albums().filter((a) => norm(a.title).includes(needle) || norm(a.artist).includes(needle)).slice(0, 40);
        const artistsFound = artists().filter((a) => norm(a.name).includes(needle)).slice(0, 20);
        if (localOnly && !offlineNow()) {
            // His files, then the songs loaded from his servers and Jellyfin's index.
            const seen = new Set(tracks.map((t) => t.id));
            const hit = (t) => t && t.id && !seen.has(t.id) && (norm(t.title).includes(needle) || norm(t.artist).includes(needle));
            for (const pool of [subTracks.values(), indexed.values()]) {
                for (const t of pool) { if (tracks.length >= 100) break; if (hit(t)) { seen.add(t.id); tracks.push(t); } }
            }
            const rawLocal = { tracks, albums: albumsFound, artists: artistsFound };
            return parsed.hasFilters ? filterSearchResults(rawLocal, parsed.filters, filterCtx) : rawLocal;
        }
        if (offlineNow()) {
            const off = offlineTracks().filter((t) => norm(t.title).includes(needle) || norm(t.artist).includes(needle) || norm(t.album).includes(needle));
            const rawOff = { tracks: [...tracks, ...off.slice(0, 100)], albums: albumsFound, artists: artistsFound };
            return parsed.hasFilters ? filterSearchResults(rawOff, parsed.filters, filterCtx) : rawOff;
        }
        await Promise.all(servers.map(async (s) => {
            const c = client(s.id);
            if (!c) return;
            try {
                const r = await c.search(parsed.text);
                for (const song of r.songs) {
                    const t = normalizeSong(s.id, song);
                    subTracks.set(t.id, t);
                    // Found in the index already (a rule and words): once.
                    if (parsed.hasFilters && tracks.some((x) => x.id === t.id)) continue;
                    tracks.push(t);
                }
            } catch (e) { console.warn('[search]', s.name, e); }
        }));
        const rawRes = { tracks, albums: albumsFound, artists: artistsFound };
        return parsed.hasFilters ? filterSearchResults(rawRes, parsed.filters, filterCtx) : rawRes;
    }

    /// Beyond the library: the catalogues of the linked services (Spotify,
    /// SoundCloud), one group per service, for the search page.
    // `kinds`: only those catalogues (the radio asks SoundCloud alone). The
    // same search again within a few hours is answered from memory: each one
    // counts in the services' quotas.
    const catalogMemo = new Map(); // `${kinds}|${text}` -> { at, groups }
    // A playlist radio's engines (radio.js): Jellyfin's InstantMix of a song
    // or playlist of a Jellyfin, SoundCloud's related songs of a SoundCloud song.
    async function instantMix(id, { limit = 50 } = {}) {
        // A server playlist (splaylist:<server>:<id>) or a song (sub:<server>:<id>).
        const pl = /^splaylist:([^:]+):(.+)$/.exec(String(id));
        const p = pl ? { kind: 'sub', serverId: pl[1], songId: pl[2] } : parseId(id);
        if (p.kind !== 'sub') return [];
        const s = serverById(p.serverId);
        const c = s && client(s.id);
        if (!c || typeof c.instantMix !== 'function' || downServers.has(s.id)) return [];
        try { return (await withTimeout(c.instantMix(p.songId, { limit }), 8000)).map((song) => { const t = normalizeSong(s.id, song); if (!subTracks.has(t.id)) subTracks.set(t.id, t); return subTracks.get(t.id); }); } catch (e) { console.warn('[mix]', e.message || e); return []; }
    }
    // « Nouveautés » (releases-view.js): SoundCloud's feed of followed accounts, an hour at most old.
    let feedMemo = null;
    async function soundcloudFeed() {
        if (feedMemo && Date.now() - feedMemo.at < 3600000) return feedMemo.tracks;
        const s = servers.find((x) => x.kind === 'soundcloud');
        const c = s && client(s.id);
        if (!c || typeof c.feedTracks !== 'function') return [];
        const tracks = (await withTimeout(c.feedTracks({ limit: 100 }), 10000)).map((song) => { const t = normalizeSong(s.id, song); subTracks.set(t.id, { ...(subTracks.get(t.id) || {}), ...t }); return subTracks.get(t.id); });
        feedMemo = { at: Date.now(), tracks };
        return tracks;
    }
    // And Spotify's: the new albums of `names` (his artists, most listened
    // first), worked out once a day at most and kept on this device with the
    // artists' Spotify ids (searched once each).
    const SP_RELEASES = 'releases:spotify';
    const SP_IDS = 'releases:spotifyIds';
    async function spotifyReleases({ names = [] } = {}) {
        const s = servers.find((x) => x.kind === 'spotify');
        const c = s && client(s.id);
        if (!c || typeof c.releases !== 'function') return [];
        let kept = await db.settings.get(SP_RELEASES, null).catch(() => null);
        if (!kept || kept.server !== s.id || Date.now() - kept.at > 20 * 3600000) {
            const ids = (await db.settings.get(SP_IDS, {}).catch(() => ({}))) || {};
            const r = await withTimeout(c.releases({ names, ids, days: 30 }), 120000);
            db.settings.set(SP_IDS, r.ids).catch(() => {});
            // A run stopped by the quota is tried again in an hour. What it dates
            // after today goes to « Prochainement » (upcoming.js reads it here).
            kept = { at: r.paused ? Date.now() - 19 * 3600000 : Date.now(), server: s.id, songs: r.paused && kept ? kept.songs : r.songs, upcoming: r.paused && kept ? (kept.upcoming || []) : (r.upcoming || []) };
            db.settings.set(SP_RELEASES, kept).catch(() => {});
        }
        return (kept.songs || []).map((song) => { const t = normalizeSong(s.id, song); subTracks.set(t.id, { ...(subTracks.get(t.id) || {}), ...t }); return subTracks.get(t.id); });
    }
    // A SoundCloud uploader's page (sc-artist-view.js): its account, its most
    // played and latest songs as tracks of the linked SoundCloud source.
    const scArtists = new Map();
    async function soundcloudArtist(profileUrl) {
        const url = String(profileUrl || '');
        const hit = scArtists.get(url);
        if (hit && Date.now() - hit.at < 3600 * 1000) return hit.page;
        const s = servers.find((x) => x.kind === 'soundcloud');
        const c = s && client(s.id);
        if (!c || typeof c.artistPage !== 'function') throw new Error(tr('scArtist.noSource'));
        const raw = await withTimeout(c.artistPage(url), 12000);
        const keep = (song) => { const t = normalizeSong(s.id, song); subTracks.set(t.id, { ...(subTracks.get(t.id) || {}), ...t }); return subTracks.get(t.id); };
        const page = { ...raw, top: raw.top.map(keep), recent: raw.recent.map(keep) };
        scArtists.set(url, { at: Date.now(), page });
        return page;
    }

    async function relatedTracks(id, { limit = 30 } = {}) {
        const p = parseId(id);
        if (p.kind !== 'sub') return [];
        const s = serverById(p.serverId);
        const c = s && client(s.id);
        if (!c || typeof c.related !== 'function') return [];
        try { return (await withTimeout(c.related(p.songId, { limit }), 8000)).map((song) => { const t = normalizeSong(s.id, song); if (!subTracks.has(t.id)) subTracks.set(t.id, t); return subTracks.get(t.id); }); } catch (e) { console.warn('[related]', e.message || e); return []; }
    }

    async function searchCatalogs(q, { kinds = null } = {}) {
        const text = String(q || '').trim();
        if (text.length < 2 || offlineNow()) return [];
        const memoKey = `${kinds ? kinds.join(',') : '*'}|${text.toLowerCase()}`;
        const hit = catalogMemo.get(memoKey);
        if (hit && Date.now() - hit.at < 6 * 3600 * 1000) return hit.groups;
        const groups = await Promise.all(servers.map(async (s) => {
            const c = client(s.id);
            if (!c || typeof c.catalogSearch !== 'function') return null;
            if (kinds && !kinds.includes(s.kind)) return null;
            try {
                const songs = await withTimeout(c.catalogSearch(text), 8000);
                const tracks = songs.map((song) => { const t = normalizeSong(s.id, song); subTracks.set(t.id, t); return t; });
                return tracks.length ? { serverId: s.id, kind: s.kind, name: s.name, tracks } : null;
            } catch (e) { console.warn('[catalogue]', s.name, e.message || e); return { serverId: s.id, kind: s.kind, name: s.name, tracks: [], error: e.message || String(e), quota: !!(e && e.quota) }; }
        }));
        const out = groups.filter(Boolean);
        if (!out.some((g) => g.error)) catalogMemo.set(memoKey, { at: Date.now(), groups: out });
        return out;
    }

    /// YouTube for free text (a search costs quota: on demand only).
    async function searchYouTube(q, { force = false } = {}) {
        const text = String(q || '').trim();
        if (!text || !youtubeAllowed || offlineNow()) return [];
        const videos = await youtube.search({ title: text, artist: '' }, { force });
        return videos.map((v) => { const vt = videoTrack(v); ytTracks.set(vt.id, vt); return vt; });
    }

    /// A YouTube video known by its id (yt-channels.js: a channel's upload none of his sources has), as a song named
    /// as the upload names it. Only where YouTube plays (not on the phones): null elsewhere.
    function rememberVideo({ videoId, title, artist, channel, thumb } = {}) {
        if (!youtubeAllowed || !/^[A-Za-z0-9_-]{6,20}$/.test(String(videoId || ''))) return null;
        const vt = { ...videoTrack({ videoId, title: String(title || ''), channel: String(channel || artist || ''), thumb: thumb || '' }), artist: String(artist || channel || '') };
        ytTracks.set(vt.id, vt);
        return vt;
    }

    // ----- The player's side -----------------------------------------------

    // A downloaded song shows its saved picture, unless the server gave it a
    // new one meanwhile (Jellyfin changes the URL's tag): then the new one, and
    // the saved copy is replaced in the background.
    const coverRefreshing = new Set();
    function refreshOfflineCover(row, pic) {
        if (coverRefreshing.has(row.trackId) || offlineNow() || typeof platform.downloadFile !== 'function') return;
        coverRefreshing.add(row.trackId);
        platform.downloadFile(pic, 'c' + hash(pic).toString(36), 'jpg').then(async (file) => {
            const cur = offline.get(row.trackId);
            if (!cur) return;
            const next = { ...cur, coverPath: file.path, snapshot: { ...(cur.snapshot || {}), cover: pic } };
            await db.offline.put(next);
            offline.set(row.trackId, next);
            emit('offline');
        }).catch(() => {}).finally(() => coverRefreshing.delete(row.trackId));
    }
    const offlineCoverOf = (t) => {
        const row = t.source !== 'local' ? offline.get(t.id) : null;
        if (!row || !row.coverPath) return null;
        const saved = row.snapshot && row.snapshot.cover;
        if (!offlineNow() && /^https?:/.test(t.cover || '') && /^https?:/.test(saved || '') && saved !== t.cover) {
            refreshOfflineCover(row, t.cover);
            return null;
        }
        return platform.fileUrl(row.coverPath);
    };
    const coverFor = (t) => offlineCoverOf(t) || (t.source === 'local'
        ? (t.artworkPath ? platform.fileUrl(t.artworkPath) : (foundCovers[t.albumKey] && foundCovers[t.albumKey] !== 'none' ? foundCovers[t.albumKey] : ''))
        : (t.cover || ''));
    // A source whose URLs are asked for at play time (SoundCloud's expire and
    // are counted) gives the player a placeholder; the host's audio element
    // turns it into the real stream (src/hosts/stream-element.js).
    // Spotify songs: played by Spotify itself (src/app/spotify-engine.js), for
    // the administrator account and the accounts where Spotify is strict (spotify-admin.js); the engine says
    // when it can. Kaona gets a silent
    // clock of the song's length, as for YouTube.
    let spotifyCan = null;
    // The engine of the computers and the web (spotify-engine.js) starts each song by the Web API
    // (/me/player/play): while Spotify pauses Kaona's requests (a 429, « quota de l'app atteint »), a
    // Spotify song cannot play there, so it is not playable, and what stands for a song (a name of a
    // channel's playlist) goes to the other sources at once (else: « Suivant », the toast,
    // and the playback stopped). The iPhone's Spotify app (spotify-app.js) is not that engine.
    let spotifyViaApi = false;
    // Its id at Spotify is needed: a song of a source that is not here (itemTrack) has none.
    const spotifyOk = (t) => !!t && t.service === 'spotify' && !!t.subId && !!spotifyCan && spotifyCan() && !failed.has(t.id) && !failedAtSpotify.has(t.subId) && !(spotifyViaApi && spotifyBlocked('player'));
    // Spotify on its way (the app starts, its server answers again): `spotifySoon` waits for it a moment at most.
    let spotifyComing = null; // { pending(), wait() }
    function setSpotifyComing(c) { spotifyComing = c || null; }
    const spotifyOnItsWay = (t) => !!t && t.service === 'spotify' && !!t.subId && !!spotifyComing && !failed.has(t.id) && !offlineNow() && !spotifyOk(t) && spotifyComing.pending();
    /// True once this Spotify song can play from Spotify after all.
    async function spotifySoon(id) {
        const t = getTrackSync(id);
        if (!spotifyOnItsWay(t)) return false;
        await spotifyComing.wait();
        return spotifyOk(getTrackSync(id));
    }
    function setSpotifyPlayable(fn, { webApi = false } = {}) { spotifyCan = fn || null; spotifyViaApi = !!(fn && webApi); changed(); }
    // The Spotify account linked is not Premium (said by Spotify): it plays nothing in Kaona.
    let spotifyNeedsPremium = false;
    function setSpotifyNeedsPremium(v) { if (spotifyNeedsPremium !== !!v) { spotifyNeedsPremium = !!v; changed(); } }
    // The pause begun or over: what stands for each song is worked out again (altCache), and said.
    let spotifyBlockSeen = false;
    function syncSpotifyBlock() {
        const b = spotifyViaApi && spotifyBlocked('player');
        if (b === spotifyBlockSeen) return;
        spotifyBlockSeen = b;
        changed();
        setTimeout(() => emit('fallback'), 0);
    }
    // Spotify plays on this device (spotify-engine.js `here`): without it, a song
    // that fails never becomes a Spotify song played on another device. Unset: yes.
    let spotifyHere = null;
    const spotifyHereOk = () => !spotifyHere || !!spotifyHere();
    function setSpotifyHere(fn) { spotifyHere = fn || null; changed(); }
    // Spotify plays only in its own app (the iPhone, spotify-app.js): another copy of a song comes first (sourceRank).
    let spotifyOutside = false;
    function setSpotifyOutside(v) { spotifyOutside = !!v; altCache.clear(); if (likedMemo) likedMemo.at = 0; }
    // There, a Spotify song standing for another song would be Kaona's silent clock alone: the Spotify app is handed
    // the song asked for, never what stands for it. So it stands for nothing, one remembered before included.
    const muteStandIn = (a) => spotifyOutside && !!a && a.service === 'spotify';
    // Strict Spotify (spotify-admin.js spotifyStrictDecision): a Spotify song plays by Spotify or not at all. No
    // other source stands for it (the fallback, the own copy, the preferred format), and no other source is looked
    // for it. Read at each use: what was chosen or remembered before stays as it is, unused. Unset: not strict.
    // Nor does a Spotify song stand for another source's song.
    let spotifyStrictFn = null;
    const spotifyStrictOn = () => !!spotifyStrictFn && spotifyStrictFn() === true;
    const strictSpotify = (t) => !!t && t.service === 'spotify' && spotifyStrictOn();
    // The same, from an id alone (a heart or a playlist's row, its song not read yet; the account's `src:` ids too).
    const strictSpotifyId = (id) => spotifyStrictOn() && (!!spotifySongId(id) || strictSpotify(getTrackSync(id)));
    /// The ids a Kaona playlist may hold: for a strict account, a Spotify song stays at Spotify.
    const keepable = (ids) => (spotifyStrictOn() ? (ids || []).filter((id) => !strictSpotifyId(id)) : ids || []);
    // The page on Spotify of a Spotify song that only Spotify may play, for a strict account ('' for any other song).
    // A Spotify album (its tracks come from Spotify's own server) shown to a strict account.
    const strictSpotifyAlbum = (a) => !!a && spotifyStrictOn() && (a.service === 'spotify' || (!!a.serverId && (serverById(a.serverId) || {}).kind === 'spotify'));
    const spotifyOnlyLink = (id) => { const t = getTrackSync(id); return strictSpotify(t) ? spotifyItemUrl(t, 'track') : ''; };
    // Whether a Spotify item (a song, or a cover's address) is shown intact for the account signed in now.
    const spotifyStrictNow = () => spotifyStrictOn();
    function setSpotifyStrict(fn) { spotifyStrictFn = typeof fn === 'function' ? fn : null; setStrictRule(spotifyStrictFn); altCache.clear(); changed(); }

    function streamFor(t) {
        if (t.source === 'local') return platform.fileUrl(t.path);
        if (spotifyOk(t)) return clockRef((t.durationMs || 300000) / 1000);
        const off = offline.get(t.id);
        if (off) return platform.fileUrl(off.path);
        // A YouTube video plays in YouTube's embedded player; the engine gets
        // a silent clock of the same length (silent-clock.js).
        if (t.source === 'youtube') return clockRef((t.durationMs || 600000) / 1000);
        const c = client(t.serverId);
        if (c && typeof c.resolveStream === 'function') return STREAM_PREFIX + t.id;
        // Bit-perfect (Windows' engine, host-tauri.js): the server's file as it
        // is, never transcoded nor capped (Jellyfin, Subsonic).
        if (c && platform.bitPerfect && typeof c.rawUrl === 'function') return c.rawUrl(t.subId);
        return c ? c.streamUrl(t.subId, { maxBitRate: quality.stream(), alac: platform.os === 'ios' || platform.os === 'macos' }) : '';
    }

    // Why a track cannot play in full, or null. A SoundCloud track whose
    // `access` is 'blocked' (rights, region, Go+) does not play at all; a
    // 'preview' one plays its 30 s preview. A fallback (the same title in
    // another source) can hook in here and in resolveStream.
    function unplayableReason(id) {
        const t = getTrackSync(id);
        if (!t) return null;
        if (spotifyOk(t)) return null;
        if (t.access === 'blocked' && t.source === 'local') return tr('localMusic.format', { format: t.codec || String(t.path || '').split('.').pop().toUpperCase() });
        if (t.access === 'blocked') return tr('library.unplayable.soundcloudBlocked');
        if (t.access === 'elsewhere') return t.service === 'spotify'
            ? tr(strictSpotify(t) ? (spotifyNeedsPremium ? 'spotifyEngine.premium' : 'library.unplayable.spotifyOnly') : 'library.unplayable.spotify')
            : tr('library.unplayable.elsewhere');
        return null;
    }
    const isPreviewOnly = (id) => { const t = getTrackSync(id); return !!t && t.access === 'preview'; };

    // The real stream behind a placeholder. A blocked track is refused here,
    // with an explicit error (code 'unplayable'), before any call to the
    // service: the player then shows the reason and moves on.
    async function resolveStream(placeholder) {
        const raw = String(placeholder || '');
        const id = raw.startsWith(STREAM_PREFIX) ? raw.slice(STREAM_PREFIX.length) : raw;
        const reason = unplayableReason(id);
        if (reason) throw Object.assign(new Error(reason), { code: 'unplayable', trackId: id });
        const p = parseId(id);
        const c = p.kind === 'sub' ? client(p.serverId) : null;
        if (!c || typeof c.resolveStream !== 'function') throw new Error(tr('library.stream.noSource'));
        const r = await c.resolveStream(p.songId);
        // The stream chosen (SoundCloud: HLS MP3 128, AAC 160…) says what plays: the badge follows.
        const t = r && r.codec ? subTracks.get(id) : null;
        if (t) Object.assign(t, qualityFields({ ...t, codec: r.codec, bitRate: r.bitRate ?? t.bitRate, lossless: false }));
        return r;
    }
    function toPlayer(t) {
        if (!t) return null;
        return {
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album || '',
            cover: coverFor(t),
            duration: (t.durationMs || durations.get(t.id) || 0) / 1000,
            streamUrl: streamFor(t),
            ...(t.service ? { service: t.service, access: t.access, permalinkUrl: t.permalinkUrl, uploader: t.uploader, uploaderUrl: t.uploaderUrl } : {}),
            ...(t.access === 'blocked' ? { unplayable: unplayableReason(t.id) } : {}),
            ...(t.source === 'youtube' ? { youtube: { videoId: t.videoId, title: t.title, channel: t.channel, url: t.url } } : {}),
            ...(spotifyOk(t) ? { spotify: { id: t.subId, uri: 'spotify:track:' + t.subId, url: t.permalinkUrl || '' } } : {}),
        };
    }
    // What the player gets for an id: the track itself, or, when it cannot
    // play here and another source has the same song, that copy under the
    // track's own id (queue, likes and listens stay on the track), with `via`
    // saying where it really comes from.
    function playerTrackSync(id) {
        const t = getTrackSync(id);
        if (!t) return null;
        const alt = activeAlternative(t);
        // YouTube comes last: another source may have the song by now, so it is looked for first (the error starts it).
        if (alt && (youtubeToCheck(t, alt) || (alt.source === 'youtube' && spotifyOnItsWay(t)))) return { ...toPlayer(t), streamUrl: '', previewUrl: '', audio: '' };
        if (alt) return viaPlayer(t, alt);
        // A SoundCloud preview or a blocked track is searched for before it
        // plays: no stream until the search has run (the error starts it).
        if (needsSearch(t)) return { ...toPlayer(t), streamUrl: '', previewUrl: '', audio: '', access: t.access };
        return toPlayer(t);
    }
    // The same song asked by several parts at once (the bar, the queue, the lyrics…): one request, one answer for all.
    const songAsked = new Map(); // id -> the request on its way
    function playerTrack(id) {
        if (songAsked.has(id)) return songAsked.get(id);
        const p = readPlayerTrack(id).finally(() => songAsked.delete(id));
        songAsked.set(id, p);
        return p;
    }
    async function readPlayerTrack(id) {
        const t = getTrackSync(id);
        if (t) return playerTrackSync(id);
        const p = parseId(id);
        if (p.kind === 'sub') {
            const c = client(p.serverId);
            if (!c) return null;
            let raw;
            try { raw = await c.song(p.songId); serverUp(p.serverId); } catch (e) { serverDown(p.serverId, e); throw e; }
            const nt = normalizeSong(p.serverId, raw);
            subTracks.set(nt.id, nt);
            return playerTrackSync(id) || playerTrackSync(nt.id);
        }
        return null;
    }
    // A song known here only by a snapshot (a Kaona playlist's item, a like, a
    // song sent by Kaona Connect) carries no codec, rate or kbps: its server
    // is asked once, as when it is listed (Lucas, 6 nov.: a song sent to the
    // computer from the phone left its quality pill empty). Personal servers
    // only (Subsonic, Jellyfin): a service's quota is not spent on it.
    const qualityAsked = new Set();
    async function fillQuality(id) {
        const t = getTrackSync(id);
        if (!t || t.source !== 'sub' || qualityFields(t).codec || qualityAsked.has(id)) return false;
        const p = parseId(id);
        const s = p.kind === 'sub' ? serverById(p.serverId) : null;
        const c = s && ['subsonic', 'jellyfin', 'emby', 'plex'].includes(s.kind || 'subsonic') ? client(p.serverId) : null;
        if (!c || typeof c.song !== 'function') return false;
        qualityAsked.add(id);
        try {
            const nt = normalizeSong(p.serverId, await c.song(p.songId));
            const q = qualityFields(nt);
            if (!q.codec) return false;
            Object.assign(t, q);
            if (nt.suffix && !t.suffix) t.suffix = nt.suffix;
            if (Number.isFinite(nt.gainDb) && !Number.isFinite(t.gainDb)) t.gainDb = nt.gainDb;
            return true;
        } catch { return false; }
    }
    function viaPlayer(t, alt) {
        const p = toPlayer(alt);
        const yt = alt.source === 'youtube';
        return {
            ...p,
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album || p.album,
            cover: coverFor(t) || p.cover,
            duration: (alt.durationMs || 0) / 1000 || p.duration,
            via: { id: alt.id, kind: yt ? 'youtube' : 'source', label: sourceLabel(alt), title: alt.title, artist: alt.artist },
            youtube: yt ? { videoId: alt.videoId, title: alt.title, channel: alt.channel, url: alt.url } : undefined,
        };
    }
    function defaultContext() {
        return { ids: allLocalTracks().slice(0, 500).map((t) => t.id), ctxKey: 'library', ctxTitle: tr('common.library') };
    }
    function rememberDuration(id, seconds) {
        // When an alternative played, the duration is the alternative's.
        const t0 = getTrackSync(id);
        if (t0 && activeAlternative(t0)) return;
        const ms = Math.round(seconds * 1000);
        durations.set(id, ms);
        const t = local.get(id);
        if (t && !t.durationMs) {
            t.durationMs = ms;
            albumsChanged();
            db.tracks.setDuration(id, ms).catch(() => {});
        }
    }

    // ----- Fallback ----------------------------------------------------------
    // A track that cannot play here (SoundCloud preview or blocked, server
    // down, file gone) plays from another source that has the same song
    // (match.js) and, if the user turned it on, from YouTube's official
    // player. Choices live in the settings (`kaona:alternatives`): automatic
    // ones apply while the track stays unplayable, the user's own ones always;
    // a refused alternative is never offered again for that track.

    const CHOICES_KEY = 'kaona:alternatives';
    // YouTube's player stops with the screen locked: on the iPhone and the
    // Android app it is not offered at all (Lucas's choice), whatever the
    // synced setting says.
    const youtubeAllowed = !(platform.mobile && (platform.os === 'ios' || platform.os === 'android'));
    let fallbackVersion = 0; // bumps when what is playable changes
    const altCache = new Map(); // trackId -> alternative in force (or null)

    async function loadFallback() {
        fallbackOn = !!(await db.settings.get('fallback:sources', true));
        preferFormat = String(await db.settings.get('fallback:format', 'auto'));
        ytOn = youtubeAllowed && !!(await db.settings.get('youtube:enabled', false));
        const stored = await db.settings.get(CHOICES_KEY, {});
        choices = stored && typeof stored === 'object' ? stored : {};
        for (const c of Object.values(choices)) {
            const snap = c && c.snapshot;
            if (!snap || !snap.id) continue;
            learnRow(snap.id, snap);
            if (snap.source === 'youtube') ytTracks.set(snap.id, snap);
            else if (snap.source !== 'local' && !subTracks.has(snap.id)) {
                const p = parseId(snap.id);
                subTracks.set(snap.id, p.kind === 'sub' && snap.serverId ? { ...snap, serverId: p.serverId } : snap);
            }
        }
    }
    // (told to account-prefs.js: the user's own choices follow the Kaolu Account, as names of songs)
    const saveChoices = () => db.settings.set(CHOICES_KEY, choices).then(() => localChanged(CHOICES_KEY)).catch((e) => console.warn('[fallback]', e));
    const changed = () => { fallbackVersion++; altCache.clear(); };

    const isNetworkError = (e) => e instanceof TypeError || !!(e && e.late) || /Failed to fetch|NetworkError|Load failed|ECONNREFUSED|timed? ?out|délai|error sending request/i.test(String(e && e.message));
    function serverDown(id, e) {
        if (e && e.status === 401 && jellyfinLike(serverById(id))) setExpired(id, true);
        if (e && e.movedTo) refused(id, e);
        if (e && !isNetworkError(e)) return;
        if (downServers.has(id) || checkingDown.has(id)) return;
        // One request that failed or took too long does not make it down: it is asked whether it is there.
        const c = client(id);
        checkingDown.add(id);
        Promise.resolve(c && typeof c.present === 'function' && !(e && e.absent) && !offlineNow() ? c.present() : false).catch(() => false).then((there) => {
            checkingDown.delete(id);
            if (there || (c && client(id) !== c)) return;
            downServers.add(id);
            heard.delete(id);
            changed();
            emit('server-down', { serverId: id });
            watchDown(id);
        });
    }
    const checkingDown = new Set(); // servers being asked whether they are there
    function serverUp(id) {
        if (downServers.delete(id)) { askedAt.delete(id); forgetFailures((t) => t.serverId === id); changed(); emit('server-up', { serverId: id }); }
    }
    // A server of his own that does not answer (it starts after the computer, it restarts) is asked again:
    // 30 s later, then twice as long each time, 5 minutes at most (downDelay). Its songs come back on their own.
    const OWN_KINDS = ['subsonic', 'jellyfin', 'emby', 'plex'];
    // One that is there but whose list did not come (the connection lost on the way) is asked for it the same way.
    const downChecks = new Map(); // server id -> timer
    const listMissing = new Set();
    const toAsk = (id) => downServers.has(id) || listMissing.has(id);
    function watchDown(id, delay = downDelay.first) {
        const s = serverById(id);
        if (downChecks.has(id) || !s || !OWN_KINDS.includes(s.kind)) return;
        const timer = setTimeout(async () => {
            const c = client(id);
            if (c && toAsk(id) && !offlineNow()) {
                // There again: its songs at once, its list behind (it can be long to make).
                if (await c.present().catch(() => false)) { serverUp(id); await loadServerAlbums(id).catch((e) => serverDown(id, e)); }
            }
            downChecks.delete(id);
            if (c && toAsk(id)) watchDown(id, Math.min(downDelay.most, delay * 2));
        }, delay);
        if (timer && timer.unref) timer.unref();
        downChecks.set(id, timer);
    }
    /// Songs that would not play are offered again. Spotify's follow their own rule (forgetSpotifyFailures).
    function forgetFailures(which) {
        let n = 0;
        for (const id of [...failed]) { const t = getTrackSync(id); if (t && t.serverId && t.service !== 'spotify' && which(t)) { failed.delete(id); n++; } }
        return n;
    }

    /// Whether `t` can play from its own source right now.
    function isPlayable(t) {
        if (!t) return false;
        if (offlineNow() && t.source !== 'local' && !offline.has(t.id)) return false;
        // A Spotify song, played by Spotify (spotify-engine.js) when it is ready.
        if (spotifyOk(t)) return true;
        // On the device (offline): its file plays whatever the server does.
        if (offline.has(t.id) && !failed.has(t.id)) return true;
        if (t.access && t.access !== 'playable') return false;
        if (failed.has(t.id)) return false;
        // SoundCloud's quota reached: its songs play from another source, or wait.
        if (t.service === 'soundcloud' && soundcloudBlocked()) return false;
        if (t.serverId && downServers.has(t.serverId)) return false;
        return true;
    }
    const needsSearch = (t) => !offlineNow() && (fallbackOn || ytOn) && !!t.access && t.access !== 'playable' && !spotifyOk(t)
        && !searched.has(t.id) && !(choices[t.id] && choices[t.id].none);

    /// The player reports a track (or the alternative standing for it) that would not play: it is not
    /// offered again in this session; a server's song, for ten minutes only (its server may only have restarted).
    function markFailed(id) {
        if (!id || failed.has(id)) return;
        failed.add(id);
        const t = getTrackSync(id);
        const atSpotify = t && t.service === 'spotify' && t.subId ? t.subId : '';
        if (atSpotify) failedAtSpotify.add(atSpotify);
        changed();
        // A Spotify song that would not start (Spotify still waking up, a device asleep) is tried by
        // Spotify again ten minutes later, not given to YouTube for the whole session (Lucas, 17 Nov.).
        if (t && (t.service === 'spotify' || t.serverId)) {
            const again = setTimeout(() => { if (atSpotify) failedAtSpotify.delete(atSpotify); if (failed.delete(id)) changed(); }, 10 * 60000);
            if (again && again.unref) again.unref();
        }
    }
    /// Spotify ready (spotify-engine.js): its songs that failed before play from Spotify again.
    function forgetSpotifyFailures() {
        let n = failedAtSpotify.size;
        failedAtSpotify.clear();
        for (const id of [...failed]) { const t = getTrackSync(id); if (t && t.service === 'spotify') { failed.delete(id); n++; } }
        if (n) changed();
    }

    function sourceLabel(t) {
        if (!t) return '';
        if (t.source === 'local') return tr('library.source.localFiles');
        if (t.source === 'youtube') return 'YouTube';
        const s = t.serverId ? serverById(t.serverId) : null;
        if (s) return s.name;
        return t.source === 'soundcloud' ? 'SoundCloud' : tr('library.source.other');
    }
    // Ties go to a local file, then a personal server, then the Uppwind
    // catalogue, then SoundCloud and anything newer.
    function sourceRank(t) {
        if (t.source === 'local') return 6;
        const kind = ((t.serverId && serverById(t.serverId)) || {}).kind || t.source;
        // Its source is not here: any copy that is comes before it.
        if (kind === 'ghost') return 0.25;
        if (kind === 'subsonic' || kind === 'jellyfin' || kind === 'emby' || kind === 'plex' || kind === 'sub') return 4;
        if (kind === 'uppwind') return 3;
        // Spotify and SoundCloud. Where Spotify plays in the app itself (a computer), it comes first. On the
        // iPhone it plays only in Spotify's own app, woken each time (Lucas, 26 Nov.: « ça switch très souvent sur
        // Spotify », pénible) : SoundCloud first, unless its daily limit is reached (24 Nov.).
        if (kind === 'spotify' || t.service === 'spotify') return spotifyOutside ? (soundcloudBlocked() ? 2 : 0.5) : 2;
        return 1;
    }
    const sourceKey = (t) => (t.source === 'local' ? 'local' : `${t.source}:${t.serverId || ''}`);

    // Every known track by normalized title, rebuilt when the counts move.
    let index = new Map();
    let indexSig = '';
    function titleIndex() {
        const sig = `${local.size}:${subTracks.size}:${indexed.size}`;
        if (sig !== indexSig) {
            index = new Map();
            // The Jellyfin index too (indexSongs): a song named by Last.fm is
            // found here, not searched for on every server.
            for (const map of [local, subTracks, indexed]) {
                for (const t of map.values()) {
                    if (map === indexed && subTracks.has(t.id)) continue;
                    // An upload under the song its title names too (« Label // Artist - Title »).
                    for (const k of new Set([titleKey(t), ...(t.service === 'soundcloud' ? uploadKeys(t) : [])])) {
                        if (!k) continue;
                        if (!index.has(k)) index.set(k, []);
                        index.get(k).push(t);
                    }
                }
            }
            indexSig = sig;
            altCache.clear();
        }
        return index;
    }

    /// The other copies of `track` the library already holds, best first.
    function findAlternativesSync(track) {
        if (!track || strictSpotify(track)) return [];
        // A name of Découvrir on the phones: never a Spotify song (it would leave Kaona).
        const candidates = (titleIndex().get(titleKey(track)) || []).filter((c) => c.id !== track.id && isPlayable(c) && !muteStandIn(c) && !(c.service === 'spotify' && phoneApp && isNamed(track.id))
            // Another source's song standing for this one: Spotify only where it plays here.
            && !(c.service === 'spotify' && track.service !== 'spotify' && (!spotifyHereOk() || spotifyStrictOn())));
        const refused = (choices[track.id] && choices[track.id].refused) || [];
        return rankAlternatives(track, candidates, { refused, sourceRank, sourceKey })
            .map((r) => ({ ...r, kind: 'source', label: sourceLabel(r.track) }));
    }

    const withTimeout = (p, ms) => {
        let t;
        return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(Object.assign(new Error(tr('library.alternatives.timeout')), { late: true })), ms); })]).finally(() => clearTimeout(t));
    };

    /// The same song in every other source: what is loaded, plus what each
    /// server's search finds for the title (a server that is down is skipped).
    async function findAlternatives(track, { remote = true, spotify = false, ownOnly = false, onMissed = null } = {}) {
        if (!track || strictSpotify(track)) return [];
        const q = cleanTitle(track.title);
        if (remote && q) {
            await Promise.all(servers.map(async (s) => {
                const c = client(s.id);
                if (!c || typeof c.search !== 'function' || s.kind === 'spotify') return;
                // His own servers only: SoundCloud's (the likes and playlists read already) gives songs not kept anyway.
                if (ownOnly && s.kind === 'soundcloud') return;
                if (downServers.has(s.id)) { if (onMissed) onMissed(s.id); return; }
                try {
                    // SoundCloud's looks in what the device holds: the likes kept there first (nothing asked of SoundCloud).
                    if (s.kind === 'soundcloud' && typeof c.adoptLikes === 'function' && !c.likesKnown) {
                        adoptKeptLikes(c, await db.settings.get('playlist:kept:' + serverPlaylistId(s.id, 'likes'), null).catch(() => null));
                    }
                    const r = await withTimeout(c.search(q, { artistCount: 0, albumCount: 1, songCount: s.kind === 'soundcloud' ? 200 : 30 }), 8000);
                    for (const song of (r && r.songs) || []) {
                        const nt = normalizeSong(s.id, song);
                        if (!subTracks.has(nt.id)) subTracks.set(nt.id, nt);
                    }
                    serverUp(s.id);
                } catch (e) { console.warn('[fallback]', s.name, e); if (onMissed) onMissed(s.id); serverDown(s.id, e); }
            }));
            if (spotify) await searchSpotify(track);
        }
        return findAlternativesSync(track);
    }
    // Spotify's catalogue, where Kaona can have Spotify play (the engine
    // ready: the web's player, Connect on a computer, the iPhone's Spotify
    // app): a SoundCloud preview or a blocked song is mostly an official
    // release there. One search, at play time, not while Spotify pauses
    // Kaona's requests (a 429). Its songs join the loaded ones.
    const spotifyCatalogue = () => { const sp = servers.find((s) => s.kind === 'spotify'); const c = sp && client(sp.id); return c && typeof c.catalogSearch === 'function' ? { sp, c } : null; };
    // A search closed, or (where the Web API plays the songs) the player: nothing to look for.
    const spotifySearchGroups = () => (spotifyViaApi ? ['search', 'player'] : ['search']);
    const spotifySearchable = () => !!spotifyCatalogue() && !!spotifyCan && !!spotifyCan() && !spotifyBlocked(...spotifySearchGroups()) && spotifyHereOk() && !spotifyStrictOn();
    // A name as an upload gives it (« Song.m4a », « Song [Label] », « Artist
    // (@handle) »): what a catalogue search can find.
    const searchTitle = (title) => cleanTitle(String(title || '').replace(/\.(m4a|mp3|wav|flac|aiff?|ogg)$/i, '').replace(/\s*\[[^\]]*\]\s*/g, ' '));
    const searchArtist = (artist) => String(artist || '').replace(/\s*\(@[^)]*\)/g, '').split(/,|&| feat\.? | ft\.? | x /i)[0].trim();
    /// The artist page's « Populaires » on Spotify: his top songs, as library songs (played from Spotify when it
    /// can, else from wherever they are found), each with its popularity. Kept six hours.
    const spTopMemo = new Map();
    async function spotifyArtistTop(name) {
        const cat = spotifyCatalogue();
        if (!cat || typeof cat.c.artistTop !== 'function' || offlineNow() || spotifyBlocked('search', 'catalog')) return [];
        const key = String(name || '').toLowerCase();
        const hit = spTopMemo.get(key);
        if (hit && Date.now() - hit.at < 6 * 3600000) return hit.list;
        const songs = await withTimeout(cat.c.artistTop(name), 8000);
        const list = (songs || []).map((song) => { const nt = normalizeSong(cat.sp.id, song); if (!subTracks.has(nt.id)) subTracks.set(nt.id, nt); return { ...subTracks.get(nt.id), popularity: song.popularity || 0 }; });
        spTopMemo.set(key, { at: Date.now(), list });
        return list;
    }

    // An artist's photo on Spotify, when his account is linked (artist-photos.js): '' when there is none or no Spotify.
    async function spotifyArtistImage(name) {
        const cat = spotifyCatalogue();
        if (!cat || typeof cat.c.artistImage !== 'function' || offlineNow() || spotifyBlocked('search')) return '';
        return (await withTimeout(cat.c.artistImage(name), 8000)) || '';
    }

    // Spotify's catalogue asked as little as possible (Lucas, 26 Nov.: « Spotify en pause jusqu'à 12:57
    // (quota de l'app atteint) », the playback stopped). Spotify limits Kaona's app as a whole (every
    // device of the account counts), so:
    //   - each answer is kept on the device (not synced), a song found 30 days, « none » 14 days: a
    //     song tried already is never asked again, across starts; a search that failed keeps nothing;
    //   - at most SPOTIFY_SEARCH_BURST searches in 30 s and SPOTIFY_SEARCH_PER_WINDOW in 10 min: past
    //     them the search is not made (a failure, not « none »: the other sources go on, Spotify later).
    const SP_CACHE_KEY = 'spotify:catalog-cache';
    const SP_HIT_MS = 30 * 86400000;
    const SP_NONE_MS = 14 * 86400000;
    const SP_CACHE_MAX = 1000;
    // A strict account (spotify-admin.js) keeps Spotify's answers a day at most, found or not: a short technical
    // cache, never a copy of the catalogue.
    const spKeepMs = (v) => (spotifyStrictOn() ? SPOTIFY_STRICT_CACHE_MS : v && v.songs && v.songs.length ? SP_HIT_MS : SP_NONE_MS);
    let spCache = null;
    let spCacheLoad = null;
    let spCacheTimer = 0;
    const spAsked = []; // when the last searches were made (ms)
    async function spotifyCache() {
        if (spCache) return spCache;
        spCacheLoad = spCacheLoad || db.settings.get(SP_CACHE_KEY, {}).catch(() => ({})).then((v) => { if (!spCache) spCache = v && typeof v === 'object' && !Array.isArray(v) ? v : {}; });
        await spCacheLoad;
        return spCache;
    }
    function keepSpotifyAnswer(key, songs) {
        // Three songs at most, the fields a match and the player need.
        const slim = (s) => ({ id: s.id, title: s.title, artist: s.artist, albumArtist: s.albumArtist || null, album: s.album || null, albumId: s.albumId || null, year: s.year || null, duration: s.duration || 0, coverArt: s.coverArt, isrc: s.isrc || null, service: 'spotify', access: 'elsewhere', permalinkUrl: s.permalinkUrl || '' });
        spCache[key] = { at: Date.now(), songs: (songs || []).filter((s) => s && s.id).slice(0, 3).map(slim) };
        clearTimeout(spCacheTimer);
        spCacheTimer = setTimeout(() => {
            const now = Date.now();
            const rows = Object.entries(spCache).filter(([, v]) => v && now - v.at < spKeepMs(v));
            rows.sort((a, b) => b[1].at - a[1].at);
            spCache = Object.fromEntries(rows.slice(0, SP_CACHE_MAX));
            db.settings.set(SP_CACHE_KEY, spCache).catch(() => {});
        }, 1500);
        if (spCacheTimer && spCacheTimer.unref) spCacheTimer.unref();
    }
    /// Whether a search may go now (the bursts and the 10 minutes); counted when it does.
    function spotifySearchSlot() {
        const now = Date.now();
        while (spAsked.length && now - spAsked[0] > SPOTIFY_SEARCH_WINDOW_MS) spAsked.shift();
        if (spAsked.length >= SPOTIFY_SEARCH_PER_WINDOW) return false;
        if (spAsked.filter((at) => now - at < SPOTIFY_SEARCH_BURST_MS).length >= SPOTIFY_SEARCH_BURST) return false;
        spAsked.push(now);
        return true;
    }
    /// Whether Spotify's answer for `track` is kept (no request to make).
    async function spotifyKept(track) {
        const q = searchTitle(track && track.title);
        if (!q) return false;
        const artist = searchArtist(track.artist);
        const kept = (await spotifyCache())[(artist ? `track:${q} artist:${artist}` : q).toLowerCase()];
        return !!kept && Date.now() - kept.at < spKeepMs(kept);
    }
    /// Where a catalogue search stands for a long task (source-prep.js), without a request: `can` (Spotify plays
    /// here and its catalogue is linked), `pausedUntil` (Spotify pauses Kaona's app: a 429), `waitMs` (the bursts
    /// and the 10 minutes: when the next search may go).
    function spotifySearchState() {
        const can = !!spotifyCatalogue() && !!spotifyCan && !!spotifyCan() && spotifyHereOk();
        const now = Date.now();
        while (spAsked.length && now - spAsked[0] > SPOTIFY_SEARCH_WINDOW_MS) spAsked.shift();
        let waitMs = 0;
        if (spAsked.length >= SPOTIFY_SEARCH_PER_WINDOW) waitMs = spAsked[0] + SPOTIFY_SEARCH_WINDOW_MS - now;
        const burst = spAsked.filter((at) => now - at < SPOTIFY_SEARCH_BURST_MS);
        if (burst.length >= SPOTIFY_SEARCH_BURST) waitMs = Math.max(waitMs, burst[0] + SPOTIFY_SEARCH_BURST_MS - now);
        return { can, pausedUntil: spotifyPausedUntil(...spotifySearchGroups()), waitMs: Math.max(0, waitMs) };
    }
    /// What the device asked Spotify's catalogue lately, for a look from outside (DevTools, tests).
    const spotifySearchStats = () => ({ recent: spAsked.filter((at) => Date.now() - at < SPOTIFY_SEARCH_WINDOW_MS).length, kept: spCache ? Object.keys(spCache).length : 0 });
    /// The songs Spotify's catalogue has for `track` joined to the loaded ones: true when it answered
    /// (now or before: kept), false when the search could not be made (paused, a failure, the pace).
    async function searchSpotify(track) {
        const q = searchTitle(track.title);
        if (!q || track.service === 'spotify' || !spotifySearchable()) return false;
        const { sp, c } = spotifyCatalogue();
        const artist = searchArtist(track.artist);
        const query = artist ? `track:${q} artist:${artist}` : q;
        const key = query.toLowerCase();
        const cache = await spotifyCache();
        const join = (songs) => { for (const song of songs || []) { const nt = normalizeSong(sp.id, song); if (!subTracks.has(nt.id)) subTracks.set(nt.id, nt); } };
        const kept = cache[key];
        if (kept && Date.now() - kept.at < (kept.songs && kept.songs.length ? SP_HIT_MS : SP_NONE_MS)) { join(kept.songs); return true; }
        if (!spotifySearchSlot()) return false;
        try {
            const songs = await withTimeout(c.catalogSearch(query), 8000);
            join(songs);
            keepSpotifyAnswer(key, songs);
        } catch (e) { console.warn('[fallback] Spotify', e.message || e); return false; } // failed (a timeout, a 429): not « none »
        return true;
    }

    // YouTube: the Data API client (src/sources/youtube.js), its key and its
    // cache in the device's settings.
    const youtube = createYouTubeSearch({
        getKey: () => db.settings.get('youtube:key', ''),
        // Signed in to a Kaona server with a key: the search goes through it.
        remote: {
            available: async () => kaona.isSignedIn() && typeof kaona.youtubeStatus === 'function' && !!(await kaona.youtubeStatus()).configured,
            search: async (q, { force } = {}) => (await kaona.youtubeSearch({ q, force })).videos,
        },
        fetchImpl: platform.fetchImpl,
        cache: { get: () => db.settings.get('youtube:cache', {}), set: (m) => db.settings.set('youtube:cache', m) },
    });

    /// YouTube videos for `track`: from the cache, or one search (101 units).
    /// `strict` keeps those whose duration agrees (the automatic choice).
    async function youtubeAlternatives(track, { strict = true, force = false } = {}) {
        if (!track || strictSpotify(track)) return [];
        const videos = await youtube.search(track, { force });
        const refused = (choices[track.id] && choices[track.id].refused) || [];
        const gone = videos.filter((v) => failed.has('yt:' + v.videoId)).map((v) => 'yt:' + v.videoId);
        return rankVideos(track, videos, { strict, refused: [...refused, ...gone] }).map((r) => {
            const vt = videoTrack(r.video);
            ytTracks.set(vt.id, vt);
            return { track: vt, score: r.score, kind: 'youtube', label: 'YouTube' };
        });
    }
    async function setYoutube({ enabled, key } = {}) {
        if (enabled !== undefined) { ytOn = youtubeAllowed && !!enabled; await db.settings.set('youtube:enabled', !!enabled); }
        if (key !== undefined) await db.settings.set('youtube:key', String(key || '').trim());
        searched.clear();
        changed();
        emit('fallback');
    }
    // A value changed on another device (settings-sync): taken from the settings.
    async function reloadFallbackSettings() {
        fallbackOn = !!(await db.settings.get('fallback:sources', true));
        preferFormat = String(await db.settings.get('fallback:format', 'auto'));
        ytOn = youtubeAllowed && !!(await db.settings.get('youtube:enabled', false));
        searched.clear();
        changed();
        emit('fallback');
    }
    // The choices made on another device arrived (account-prefs.js wrote them in the settings).
    async function reloadChoices() {
        await loadFallback();
        searched.clear();
        changed();
        emit('fallback');
    }
    async function setFallbackSources(on) {
        fallbackOn = !!on;
        await db.settings.set('fallback:sources', fallbackOn);
        searched.clear();
        changed();
        emit('fallback');
    }
    async function setPreferFormat(v) {
        preferFormat = ['auto', 'lossless', 'lossy'].includes(v) ? v : 'auto';
        await db.settings.set('fallback:format', preferFormat);
        searched.clear();
        changed();
        emit('fallback');
    }

    const altTrack = (id) => getTrackSync(id) || ytTracks.get(id) || null;
    const isLosslessTrack = (t) => !!t && (!!t.lossless || /^(flac|wav|alac|aiff?|ape|wv)$/i.test(String(t.suffix || t.codec || '')));
    // The same song on one of his servers, in the format he prefers (Réglages
    // › Format préféré, 1 Nov.): never YouTube or Spotify, and not refused.
    function formatTwin(t, lossless) {
        const refused = (choices[t.id] && choices[t.id].refused) || [];
        const fit = (a) => a && a.id !== t.id && a.source !== 'youtube' && a.service !== 'spotify' && a.service !== 'soundcloud' && isPlayable(a) && isLosslessTrack(a) === lossless && !refused.includes(a.id);
        const r = findAlternativesSync(t).find((x) => fit(x.track));
        return r ? r.track : null;
    }
    /// The lossless copy a server has for a lossy song (the quality pill's offer).
    function losslessTwin(t) {
        if (!t || isLosslessTrack(t) || t.source === 'youtube') return null;
        titleIndex();
        return formatTwin(t, true);
    }

    // The alternative in force for `t`, or null; cached until something
    // playable changes, since the engine asks at every repaint.
    function activeAlternative(t) {
        if (!t || strictSpotify(t)) return null;
        syncSpotifyBlock();
        titleIndex();
        if (altCache.has(t.id)) return altCache.get(t.id);
        const r = computeAlternative(t);
        altCache.set(t.id, r);
        return r;
    }
    function computeAlternative(t) {
        const choice = choices[t.id];
        if (choice && choice.none) return null;
        const usable = (a) => a && isPlayable(a) && !muteStandIn(a) && (a.source !== 'youtube' || ytOn);
        if (choice && choice.id && !choice.auto) {
            const a = altTrack(choice.id);
            if (usable(a)) return a;
        }
        // Lucas's rule: a Spotify song he has elsewhere (Jellyfin, a file) plays
        // from there; Spotify itself only for what he has nowhere else.
        if (t.service === 'spotify' && fallbackOn) {
            const own = (a) => a && a.source !== 'youtube' && a.service !== 'spotify' && isPlayable(a);
            if (choice && choice.id && own(altTrack(choice.id))) return altTrack(choice.id);
            // An upload known by its title only stands in for a song Spotify does not play, never for one it does.
            const best = findAlternativesSync(t).find((r) => own(r.track) && !(r.upload && isPlayable(t)));
            if (best) { setTimeout(() => remember(t.id, best.track, { auto: true }), 0); return best.track; }
        }
        // Format préféré: a song he has in FLAC (or in mp3) on a server plays from there.
        if (preferFormat !== 'auto' && fallbackOn && t.source !== 'youtube' && isPlayable(t)) {
            const lossless = preferFormat === 'lossless';
            if (isLosslessTrack(t) !== lossless) {
                const twin = formatTwin(t, lossless);
                if (twin) { setTimeout(() => remember(t.id, twin, { auto: true }), 0); return twin; }
            }
        }
        if (isPlayable(t)) return null;
        if (choice && choice.id) {
            const a = altTrack(choice.id);
            // YouTube picked by itself gives way to a source found since
            // (Jellyfin, SoundCloud…): YouTube is the last resort.
            const better = a && a.source === 'youtube' && fallbackOn ? findAlternativesSync(t)[0] : null;
            if (better) { setTimeout(() => remember(t.id, better.track, { auto: true }), 0); return better.track; }
            if (usable(a)) return a;
        }
        if (!fallbackOn) return null;
        const best = findAlternativesSync(t)[0];
        if (!best) return null;
        // Found among the loaded tracks: remembered for next time.
        setTimeout(() => remember(t.id, best.track, { auto: true }), 0);
        return best.track;
    }

    // A YouTube video picked by itself is asked about again when the song is played: once a session, unless every
    // source answered « no » less than a week ago (`checked`).
    const YT_CHECK_MS = 7 * 24 * 3600 * 1000;
    const ytChecked = new Set();
    function youtubeToCheck(t, alt) {
        if (!alt || alt.source !== 'youtube' || !fallbackOn || offlineNow() || isNamed(t.id) || ytChecked.has(t.id)) return false;
        const c = choices[t.id];
        return !!c && !!c.auto && c.id === alt.id && !(Date.now() - (c.checked || 0) < YT_CHECK_MS);
    }
    // Every source could be asked: none missed, none paused by its quota.
    const allAsked = (missed) => !missed.length && !soundcloudBlocked() && !(serviceServer('spotify') && (!spotifyCan || spotifyBlocked('player')));
    function noteChecked(id) {
        if (!choices[id]) return;
        choices[id] = { ...choices[id], checked: Date.now() };
        saveChoices();
    }

    /// What will stand for `id` now that it would not play: the remembered
    /// choice, another source (searched), then YouTube when it is on. null when
    /// nothing does; the track then plays as it can (a preview), or not.
    async function resolveFallback(id, { youtube = true } = {}) {
        // A song known by its name only: its own rules (below, matchNamed).
        if (isNamed(id)) return resolveNamed(id, { withYoutube: youtube });
        const t = getTrackSync(id);
        if (!t || strictSpotify(t)) return null;
        const choice = choices[id];
        if (choice && choice.none) return null;
        const now = activeAlternative(t);
        const again = youtubeToCheck(t, now);
        if (now && !again) return now;
        const missed = [];
        if (fallbackOn) {
            const found = (await findAlternatives(t, { remote: true, spotify: true, onMissed: (s) => missed.push(s) })).filter((r) => r.track && r.track.source !== 'youtube');
            if (found.length) { remember(id, found[0].track, { auto: true }); return found[0].track; }
        }
        if (again) {
            ytChecked.add(id);
            if (allAsked(missed)) noteChecked(id);
            changed();
            return now;
        }
        try {
            if (ytOn && youtube) {
                const vids = await youtubeAlternatives(t, { strict: true });
                if (vids.length) {
                    remember(id, vids[0].track, { auto: true });
                    ytChecked.add(id);
                    if (allAsked(missed)) noteChecked(id);
                    return vids[0].track;
                }
            }
        } finally {
            if (!activeAlternative(t) && (youtube || !ytOn)) { searched.add(id); changed(); }
        }
        return null;
    }

    /// The copy of a Spotify song in Lucas's own sources (Jellyfin, Subsonic,
    /// a file), searched once per session; null when he has none, and the
    /// song is then Spotify's (or the fallback's). spotify-app.js asks before
    /// handing a song to the Spotify app.
    // « None of his own » is kept a week on the device, so a big playlist is
    // not searched again at every start.
    const OWN_NONE_KEY = 'kaona:own-none';
    const OWN_NONE_MS = 7 * 24 * 3600 * 1000;
    const ownSearched = new Set();
    let ownNone = null;
    let ownNoneTimer = 0;
    // Read once: two songs asked together share the read, so a « none » kept by
    // the first is not wiped by the second's copy of the stored list.
    let ownNoneLoad = null;
    async function noneKnown(id) {
        if (!ownNone) {
            ownNoneLoad = ownNoneLoad || db.settings.get(OWN_NONE_KEY, {}).catch(() => ({})).then((v) => { if (!ownNone) ownNone = v && typeof v === 'object' ? v : {}; });
            await ownNoneLoad;
        }
        return Date.now() - (ownNone[id] || 0) < OWN_NONE_MS;
    }
    function rememberNone(id) {
        ownNone[id] = Date.now();
        clearTimeout(ownNoneTimer);
        ownNoneTimer = setTimeout(() => {
            const cut = Date.now() - OWN_NONE_MS;
            for (const [k, at] of Object.entries(ownNone)) if (at < cut) delete ownNone[k];
            db.settings.set(OWN_NONE_KEY, ownNone).catch(() => {});
        }, 2000);
    }
    async function localCopy(id) {
        const t = getTrackSync(id);
        // A Spotify song, or any song that does not play from its own source
        // (a SoundCloud preview, a source absent from this device).
        if (!t || (t.service !== 'spotify' && isPlayable(t)) || strictSpotify(t)) return null;
        const now = activeAlternative(t);
        if (now && now.source !== 'youtube') return now;
        if (!fallbackOn || ownSearched.has(id) || (await noneKnown(id))) return null;
        ownSearched.add(id);
        await findAlternatives(t, { remote: true });
        changed();
        const alt = activeAlternative(t);
        if (alt && alt.source !== 'youtube') return alt;
        rememberNone(id);
        return null;
    }
    /// The copies of a list's Spotify songs looked for ahead, two at a time,
    /// so they play from Jellyfin at once (a playlist page, the queue).
    /// Songs known by name only (Last.fm's tops, loved tracks) found in Lucas's
    /// own sources: what the library holds, then each server's search
    /// (Jellyfin, Subsonic; never SoundCloud's catalogue nor YouTube, no quota
    /// spent). A match, or « none », is kept a week on the device.
    /// `items`: [{ title, artist }] → [{ item, track }] (track null when none).
    const NAMED_KEY = 'kaona:named-matches';
    const NAMED_MS = 7 * 24 * 3600 * 1000;
    const NAMED_MISSED_MS = 3600 * 1000; // a « none » while one of his servers did not answer
    let namedMatches = null;
    let namedTimer = 0;
    async function matchNamed(items, { signal, onProgress } = {}) {
        // The kept Jellyfin index first, without waiting for a first download.
        await indexSongs({ wait: false }).catch(() => {});
        if (!namedMatches) { const v = await db.settings.get(NAMED_KEY, {}).catch(() => ({})); namedMatches = v && typeof v === 'object' ? v : {}; }
        const out = new Array(items.length).fill(null);
        let i = 0;
        let done = 0;
        let dirty = false;
        const one = async (k) => {
            const it = items[k];
            const key = namedKey(it);
            // The ghost's own id: the copies Lucas refused for it stay refused.
            const ghost = { id: namedId(it), title: it.title, artist: it.artist, durationMs: 0 };
            const refused = (choices[ghost.id] && choices[ghost.id].refused) || [];
            const kept = namedMatches[key];
            let track = null;
            if (kept && Date.now() - kept.at < NAMED_MS && !(kept.id && refused.includes(kept.id))) {
                track = kept.id ? getTrackSync(kept.id) : null;
                // Not loaded in this session: that one song asked for by its id
                // (one call), rather than searched for again.
                if (kept.id && !track) { try { await playerTrack(kept.id); track = getTrackSync(kept.id); } catch { track = null; } }
                if (!kept.id || track) { out[k] = { item: it, track: track && isPlayable(track) ? track : null }; return; }
            }
            const own = (c) => c && c.source !== 'youtube' && c.service !== 'spotify' && c.service !== 'soundcloud' && isPlayable(c);
            let best = findAlternativesSync(ghost).find((r) => own(r.track));
            let missed = false;
            if (!best) {
                await findAlternatives(ghost, { remote: true, ownOnly: true, onMissed: () => { missed = true; } }).catch(() => { missed = true; });
                best = findAlternativesSync(ghost).find((r) => own(r.track));
            }
            track = best ? best.track : null;
            namedMatches[key] = { id: track ? track.id : '', at: Date.now() - (!track && missed ? NAMED_MS - NAMED_MISSED_MS : 0) };
            dirty = true;
            out[k] = { item: it, track };
        };
        const worker = async () => {
            while (i < items.length && !(signal && signal.aborted)) {
                const k = i++;
                await one(k).catch(() => { out[k] = { item: items[k], track: null }; });
                done++;
                if (onProgress) onProgress(done, items.length);
            }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        if (dirty) {
            clearTimeout(namedTimer);
            namedTimer = setTimeout(() => {
                const cut = Date.now() - NAMED_MS;
                for (const [k, v] of Object.entries(namedMatches)) if (!v || v.at < cut) delete namedMatches[k];
                db.settings.set(NAMED_KEY, namedMatches).catch(() => {});
            }, 1000);
        }
        return out.map((r, k) => r || { item: items[k], track: null });
    }

    // ----- Songs known by name only (Découvrir) -----------------------------
    // A name given by Last.fm, ListenBrainz or Deezer that Lucas has nowhere
    // stands as a ghost `named:<hash of namedKey>` (the player takes ids of
    // [A-Za-z0-9_.:-] only, the key has « | » and accents): it lists, queues
    // and plays like any song, the fallback finding where it plays from.
    // Nothing paid is asked for it until it is « armed » (a click, the next
    // song of a row played: discover-play.js). Unarmed: only what costs no
    // quota (a kept choice, his copies, a SoundCloud match kept, his servers,
    // YouTube's cache). Armed: on a computer and the web Spotify's catalogue,
    // then SoundCloud's, then YouTube; on the phones SoundCloud's only. The
    // SoundCloud step and the day's caps are discover-play's (setNamedResolver).
    const isNamed = (id) => String(id || '').startsWith('named:');
    const phoneApp = !youtubeAllowed; // the iPhone and the Android app
    const armedIds = new Set();
    const spotifyAsked = new Set(); // asked Spotify in vain this session (SoundCloud and YouTube keep their « none »)
    const namedRuns = new Map(); // id -> { armed, p }: one resolution at a time per song
    let namedResolver = null;     // { soundcloud(t, { ask }), take(kind, t) }

    /// The ghost of a song known by name: { title, artist, durationMs, cover, mbid, album }. `ytVideo`: the id of
    /// a YouTube video that is the song (a channel's upload, yt-channels.js), played when nothing else has it
    /// (namedChain), without a search.
    function namedTrack(snap) {
        const title = String((snap && snap.title) || '').trim();
        if (!title) return null;
        const key = namedKey({ title, artist: snap.artist });
        const id = namedId({ title, artist: snap.artist });
        const have = ghosts.get(id);
        if (have) {
            // What another source knew better: its length, its cover.
            for (const k of ['durationMs', 'cover', 'mbid', 'album', 'ytVideo']) if (!have[k] && snap[k]) have[k] = snap[k];
            return { ...have };
        }
        const ytVideo = /^[A-Za-z0-9_-]{6,20}$/.test(String(snap.ytVideo || '')) ? String(snap.ytVideo) : '';
        return itemTrack({ trackId: id, snapshot: {
            title, artist: String(snap.artist || '').trim(), album: snap.album || '',
            durationMs: Number(snap.durationMs) || 0, cover: snap.cover || '',
            ...(snap.mbid ? { mbid: snap.mbid } : {}), ...(ytVideo ? { ytVideo } : {}), named: key,
        } });
    }
    /// A click (or the row played) lets the song's search go as far as the caps allow.
    function armNamed(id) { if (isNamed(id)) armedIds.add(String(id)); return String(id); }
    function setNamedResolver(r) { namedResolver = r || null; }

    function resolveNamed(id, { withYoutube = true } = {}) {
        const run = namedRuns.get(id);
        // One search at a time per song, shared by its callers (the player's
        // error and a click at once): it goes on to the paid steps when the
        // song is armed before it gets there.
        if (run && (run.withYoutube || !withYoutube) && !(run.unarmed && armedIds.has(id))) return run.p;
        const r = { withYoutube, unarmed: false, p: null };
        r.p = (run ? run.p.catch(() => null) : Promise.resolve(null))
            .then((found) => found || namedChain(id, r))
            .finally(() => { if (namedRuns.get(id) === r) namedRuns.delete(id); });
        namedRuns.set(id, r);
        return r.p;
    }
    async function namedChain(id, run) {
        const t = getTrackSync(id);
        if (!t || offlineNow()) return null;
        const choice = choices[id];
        if (choice && choice.none) return null;
        const now = activeAlternative(t);
        if (now) return now;
        const gate = namedResolver || {};
        const keep = (alt) => { remember(id, alt, { auto: true }); return alt; };
        const soundcloud = async (ask) => (fallbackOn && typeof gate.soundcloud === 'function' ? gate.soundcloud(t, { ask }).catch(() => null) : null);
        const take = async (kind) => typeof gate.take === 'function' && !!(await gate.take(kind, t).catch(() => false));
        // A paid step that failed (the network, a timeout, a 429) is no « none ».
        const failed = (kind, e) => { if (e) console.warn('[fallback]', kind, (e && e.message) || e); if (typeof gate.failed === 'function') gate.failed(kind, t); };
        const fine = (a) => !!a && isPlayable(a) && !(((choices[id] || {}).refused) || []).includes(a.id);
        // No quota: SoundCloud's match kept, his servers (kept a week), then YouTube's cache.
        let alt = await soundcloud(false);
        if (alt) return keep(alt);
        if (fallbackOn) {
            const [m] = await matchNamed([{ title: t.title, artist: t.artist }]).catch(() => [null]);
            if (m && fine(m.track)) return keep(m.track);
        }
        const withYoutube = ytOn && run.withYoutube && !phoneApp;
        if (withYoutube) {
            await youtube.readCache().catch(() => {});
            if (youtube.fresh(t)) {
                const vids = await youtubeAlternatives(t, { strict: true }).catch(() => []);
                if (vids.length) return keep(vids[0].track);
            }
        }
        if (offlineNow()) return null;
        // Within the day's caps, armed only (by now: a click meanwhile counts).
        const armed = armedIds.has(id);
        run.unarmed = !armed;
        if (armed && fallbackOn) {
            // A name Spotify answered for already (kept on the device): no request, nothing of the day's cap.
            if (!phoneApp && spotifySearchable() && !spotifyAsked.has(id) && ((await spotifyKept(t)) || await take('spotify'))) {
                if (await searchSpotify(t)) spotifyAsked.add(id);
                else failed('spotify');
                // Also by the name as searched (an upload's « .m4a », « [Label] », « (@handle) » left out).
                const best = findAlternativesSync(t)[0] || findAlternativesSync({ ...t, title: searchTitle(t.title), artist: searchArtist(t.artist) })[0];
                if (best) return keep(best.track);
            }
            alt = await soundcloud(true);
            if (alt) return keep(alt);
        }
        // The very video when the song came from one (a channel's upload, yt-channels.js): last, and no search.
        if (withYoutube && armed && t.ytVideo) {
            const vt = rememberVideo({ videoId: t.ytVideo, title: t.title, artist: t.artist, thumb: t.cover });
            if (vt && fine(vt)) return keep(vt);
        }
        // YouTube: a search, 101 units (armed only; its cache was read above).
        if (withYoutube && armed && !youtube.fresh(t) && await take('youtube')) {
            try {
                const vids = await youtubeAlternatives(t, { strict: true });
                if (vids.length) return keep(vids[0].track);
            } catch (e) { failed('youtube', e); }
        }
        return null;
    }

    /// Where a song would play from, without a single request: 'own' (his
    /// copy), 'sc' (SoundCloud: the song itself, a choice kept, or a match
    /// the suite kept: `soundcloud`, its id), 'ready' (another choice kept:
    /// Spotify, YouTube; or YouTube's cache), 'search' (a search is needed).
    function readyState(track, { soundcloud = '' } = {}) {
        const t = typeof track === 'string' ? getTrackSync(track) : track;
        if (!t) return 'search';
        const kind = (a) => (a.source === 'youtube' || a.service === 'spotify' ? 'ready' : a.service === 'soundcloud' ? 'sc' : 'own');
        const alt = activeAlternative(t) || (t.source !== 'ghost' && isPlayable(t) ? t : null) || (findAlternativesSync(t)[0] || {}).track;
        if (alt) return kind(alt);
        if (offlineNow()) return 'search';
        const kept = namedMatches && namedMatches[namedKey(t)];
        if (kept && kept.id && Date.now() - kept.at < NAMED_MS && !(((choices[t.id] || {}).refused) || []).includes(kept.id)) return 'own';
        if (soundcloud) return 'sc';
        // YouTube's cache, when a video in it stands for the song.
        if (ytOn && youtube.fresh(t)) {
            const refused = (choices[t.id] && choices[t.id].refused) || [];
            if (rankVideos(t, youtube.cached(t) || [], { strict: true, refused }).length) return 'ready';
        }
        return 'search';
    }

    async function prefetchLocalCopies(ids, { signal } = {}) {
        const todo = [...new Set(ids)].filter((id) => { const t = getTrackSync(id); if (!t || (t.service !== 'spotify' && isPlayable(t)) || ownSearched.has(id)) return false; const a = activeAlternative(t); return !a || a.source === 'youtube'; }).slice(0, 2000);
        let i = 0;
        let found = 0;
        const worker = async () => {
            while (i < todo.length && !(signal && signal.aborted)) {
                const id = todo[i++];
                if (await localCopy(id).catch(() => null)) found++;
            }
        };
        await Promise.all([worker(), worker()]);
        if (found) emit('fallback');
        return { searched: todo.length, found };
    }

    /// Where each of `ids` will play from, searched one after the other in
    /// the other sources (YouTube left out unless asked: 101 units a search).
    /// `onProgress(done, total)` follows it; the answer counts what was found.
    async function findHomes(ids, { youtube = false, onProgress, signal } = {}) {
        const found = [];
        const missing = [];
        const list = [...new Set(ids)].filter((id) => getTrackSync(id));
        for (const [i, id] of list.entries()) {
            if (signal && signal.aborted) break;
            const t = getTrackSync(id);
            const alt = isPlayable(t) ? t : await resolveFallback(id, { youtube }).catch(() => null);
            if (alt) found.push({ id, label: sourceLabel(alt), youtube: alt.source === 'youtube' });
            else missing.push(id);
            if (onProgress) onProgress(i + 1, list.length);
        }
        const bySource = {};
        for (const f of found) bySource[f.label] = (bySource[f.label] || 0) + 1;
        return { total: list.length, found, missing, bySource, stopped: !!(signal && signal.aborted) };
    }

    function snapshotOfAny(alt) {
        if (alt.source === 'youtube') return { ...alt };
        if (alt.source === 'local') return null; // found again by its id
        const { artworkPath, ...rest } = alt;
        return rest;
    }
    // `quiet`: not told (source-prep.js remembers a song after another and tells once a batch, tellFallback: the
    // page on show is not drawn again for each).
    function remember(id, alt, { auto, quiet = false }) {
        const prev = choices[id] || {};
        if (prev.id === alt.id && !!prev.auto === !!auto) return;
        if (alt.source === 'youtube') ytTracks.set(alt.id, alt);
        choices[id] = { id: alt.id, auto: !!auto, at: Date.now(), snapshot: snapshotOfAny(alt), refused: prev.refused || [] };
        saveChoices();
        changed();
        if (!quiet) emit('fallback', { id });
    }

    /// The user's own pick ("Remplacer par…"): used from now on, playable or not.
    function chooseAlternative(id, altId) {
        if (strictSpotify(getTrackSync(id))) return; // strict Spotify: nothing stands for a Spotify song
        const alt = altTrack(altId);
        if (!alt) throw new Error(tr('library.alternatives.unknown'));
        remember(id, alt, { auto: false });
    }
    /// "Ne jamais remplacer": the track plays as it is.
    function keepOriginal(id) {
        const prev = choices[id] || {};
        choices[id] = { none: true, at: Date.now(), refused: prev.refused || [] };
        saveChoices(); changed(); emit('fallback', { id });
    }
    /// Back to automatic; refusals stay.
    function clearChoice(id) {
        const prev = choices[id];
        searched.delete(id);
        if (prev) {
            if (prev.refused && prev.refused.length) choices[id] = { refused: prev.refused, at: Date.now() };
            else delete choices[id];
            saveChoices();
        }
        changed(); emit('fallback', { id });
    }
    /// "Refuser": this alternative never stands for the track again.
    function refuseAlternative(id, altId) {
        const prev = choices[id] || {};
        const refused = [...new Set([...(prev.refused || []), altId])];
        choices[id] = prev.id && prev.id !== altId ? { ...prev, refused } : { refused, at: Date.now(), ...(prev.none ? { none: true } : {}) };
        searched.delete(id);
        saveChoices(); changed(); emit('fallback', { id });
    }
    async function forgetChoices() {
        choices = {};
        searched.clear();
        await db.settings.set(CHOICES_KEY, choices);
        changed(); emit('fallback');
    }
    const choiceFor = (id) => choices[id] || null;
    /// What stands for `id` from now on, found by the caller (Découvrir's click):
    /// an automatic choice unless `auto` is false.
    function rememberAlternative(id, alt, { auto = true, quiet = false } = {}) {
        const a = typeof alt === 'string' ? altTrack(alt) : alt;
        if (!a || !a.id) throw new Error(tr('library.alternatives.unknown'));
        remember(String(id), a, { auto, quiet });
        return a;
    }
    /// What stands for some songs changed quietly (rememberAlternative's `quiet`): told once.
    const tellFallback = () => emit('fallback');

    // ----- Likes -----------------------------------------------------------

    // A song of « Titres likés » shown as one copy (a Spotify like played from
    // Jellyfin) stands for every liked copy of it (likedEverywhere): its heart is on,
    // and unliking it unlikes them all, on their platforms.
    let likeAliases = new Map();
    const likedGroup = (id) => {
        const ids = new Set([id, ...(likeAliases.get(id) || [])]);
        // The same song under the rows its service had (liveRow).
        if (likes.size && Object.keys(goneRows).length) for (const x of [...ids]) {
            const m = /^sub:([^:]+):(.+)$/.exec(String(x));
            const row = m && serverById(liveRow(m[1]));
            if (!row || !ROW_KINDS.includes(row.kind)) continue;
            for (const r of [row.id, ...Object.keys(goneRows).filter((k) => goneRows[k] === row.kind)]) {
                const other = subTrackId(r, m[2]);
                if (likes.has(other)) ids.add(other);
            }
        }
        return [...ids];
    };
    const isLiked = (id) => likedGroup(id).some((x) => likes.has(x));
    /// The Spotify copy of a liked song shown as another one (a Spotify like played from Jellyfin or SoundCloud
    /// in « Titres likés »): its id, or null. spotify-app.js sends it to Spotify (else only 2 songs
    /// went, Next went back to the first).
    function spotifyTwin(id) {
        for (const x of likedGroup(id)) {
            const t = getTrackSync(x);
            if (t && t.service === 'spotify') return x;
        }
        return null;
    }
    /// The list of a platform that is its likes: SoundCloud's, Spotify's « Titres likés ».
    function isLikesList(p) {
        const c = p && client(p.serverId);
        return !!c && ((c.kind === 'soundcloud' && p.subId === LIKES_ALBUM_ID) || (c.kind === 'spotify' && p.subId === SPOTIFY_LIKED_ID));
    }
    const saveUnliked = () => db.settings.set(UNLIKED_KEY, Object.fromEntries([...unliked].filter(([id]) => !strictSpotifyId(id)))).catch(() => {});
    /// A heart given or taken in Kaona goes to the song's platform too (Spotify,
    /// SoundCloud, Jellyfin, Subsonic); an unliked song leaves its platform's
    /// likes kept here at once. The platform's refusal is said (`likeError`).
    function toggleLike(id) {
        const liked = !isLiked(id);
        const ids = liked ? [id] : likedGroup(id).filter((x) => likes.has(x));
        // His own gesture (lot 4): the song's name goes to the account with it, for his friends' activity.
        let snap = null;
        try { snap = likeSnapshot(snapshotOf(id)); } catch { /* the heart goes on without it */ }
        for (const x of ids) setLike(x, liked, snap);
        if (likedMemo) likedMemo.at = 0; // made again at the next opening
        emit('likes', { id, liked });
        return liked;
    }
    let unsentDue = false; // a burst of hearts, written once; one write after the other
    let unsentSaved = Promise.resolve();
    const saveUnsent = () => {
        if (unsentDue) return;
        unsentDue = true;
        unsentSaved = unsentSaved.then(() => { unsentDue = false; return db.settings.set(UNSENT_KEY, Object.fromEntries([...unsent].map(([id, w]) => [id, w.liked]))); }).catch(() => {});
    };
    const likeTold = (id, word) => { if (unsent.get(id) === word) { unsent.delete(id); saveUnsent(); } };
    /// A heart given or taken, told to the Kaolu Account; kept to be sent again until the account has it.
    function tellLike(id, liked, snapshot = null) {
        const word = { liked };
        unsent.set(id, word);
        saveUnsent();
        word.going = kaona.syncLike(id, liked, snapshot).then((r) => { if (r && r.sent) likeTold(id, word); }).catch(() => {});
    }
    /// The hearts the account does not have, one after the other (no name goes with them: a friend is not told late).
    /// It rejects when one could not go; one the account refuses for good is given up.
    const refusedForGood = (e) => { const s = (e && e.status) || 0; return s >= 400 && s < 500 && ![401, 408, 429].includes(s); };
    let sendingLikes = null;
    function sendLikes() {
        if (!sendingLikes) sendingLikes = (async () => {
            for (const [id, word] of [...unsent]) {
                await word.going;
                if (!kaona.isSignedIn()) return;
                if (unsent.get(id) !== word) continue; // it went, or a newer word is on its way
                try { if (!(await kaona.syncLike(id, word.liked) || {}).sent) return; } catch (e) { if (!refusedForGood(e)) throw e; }
                likeTold(id, word);
            }
        })().finally(() => { sendingLikes = null; });
        return sendingLikes;
    }
    /// A strict account's heart on a Spotify song: sent to Spotify, whose « Titres likés » (kept a day at most)
    /// says it at the next start. Refused there, it goes back to what it was.
    function heartAtSpotify(p, id, liked) {
        const c = client(p.serverId);
        const list = serverPlaylists().find((l) => l.serverId === p.serverId && isLikesList(l));
        (c ? (liked ? c.star(p.songId) : c.unstar(p.songId)) : Promise.reject(new Error(tr('library.playlist.notFound')))).then(async () => {
            if (!list) return;
            const key = 'playlist:kept:' + list.id;
            const songs = typeof c.likedSongs === 'function' ? c.likedSongs() : null;
            const kept = await db.settings.get(key, null).catch(() => null);
            if (kept) await db.settings.set(key, songs && songs.length ? { ...kept, entry: songs } : null);
        }).catch((e) => {
            console.warn('[like]', e);
            if (likes.has(id) !== liked) return; // changed again meanwhile
            if (liked) likes.delete(id); else { likes.add(id); unliked.delete(id); }
            if (likedMemo) likedMemo.at = 0;
            emit('likes', { id, liked: !liked });
            emit('likeError', { id, liked, kind: 'spotify', status: e && e.status, message: (e && e.message) || String(e) });
        });
    }
    /// The hearts kept before on a strict account's Spotify songs leave this device and the account: Spotify has them.
    async function dropStrictHearts() {
        if (!spotifyStrictOn()) return;
        const old = ((await db.likes.list().catch(() => [])) || []).map((l) => l.trackId).filter(strictSpotifyId);
        for (const id of old) await db.likes.set(id, false);
        const due = [...new Set([...old, ...[...unsent].filter(([id, w]) => w.liked && strictSpotifyId(id)).map(([id]) => id)])];
        for (const id of due) unsent.set(id, { liked: false });
        if (due.length) saveUnsent();
    }
    function setLike(id, liked, snapshot = null) {
        const p = parseId(id);
        if (liked) {
            likes.add(id);
            if (unliked.delete(id)) saveUnliked();
            // Its platform's likes list is read again when next opened (the song back in it).
            if (p.kind === 'sub') for (const l of serverPlaylists()) if (l.serverId === p.serverId && isLikesList(l)) playlistCache.delete(l.id);
        } else { likes.delete(id); unliked.set(id, Date.now()); saveUnliked(); dropFromLikesLists(id); }
        // Strict Spotify: the heart is Spotify's alone, neither kept in Kaona nor told to the account.
        if (strictSpotifyId(id)) { heartAtSpotify(id.startsWith('src:') ? parseId(idFromRef(id) || id) : p, id, liked); return; }
        db.likes.set(id, liked).catch(console.error);
        tellLike(id, liked, snapshot);
        if (p.kind !== 'sub') return;
        const c = client(p.serverId);
        if (c) (liked ? c.star(p.songId) : c.unstar(p.songId)).catch((e) => {
            console.warn('[like]', e);
            emit('likeError', { id, liked, kind: c.kind, status: e && e.status, message: (e && e.message) || String(e) });
        });
    }
    // Liked or unliked on Spotify itself (Lucas, 20 Nov.: « j'ai liké un titre sur Spotify, il n'est pas
    // dans Titres likés »): asked by spotify-watch.js while the window is in front, for one request (the
    // first page of its likes, sources/spotify.js checkLiked). A song liked there comes in (but for one
    // unliked in Kaona after Spotify's date: Spotify late to drop it); one unliked there leaves Kaona's
    // hearts, Kaona's own heart and the account's too, never sent back to Spotify. « Titres likés » is made
    // again, then told (`likes`): the page open is drawn again. Returns { added, removed } or null.
    async function refreshSpotifyLikes() {
        const sp = serviceServer('spotify');
        const c = sp && client(sp.id);
        if (!c || typeof c.checkLiked !== 'function' || offlineNow() || spotifyBlocked('library')) return null;
        const r = await c.checkLiked();
        if (!r || (!r.added.length && !r.removed.length)) return r ? { added: 0, removed: 0 } : null;
        let unlikedChanged = false;
        let added = 0;
        for (const s of r.added) {
            const id = subTrackId(sp.id, s.id);
            const u = unliked.get(id);
            if (u && !((Number(s.likedAt) || 0) > u)) continue;
            if (u) { unliked.delete(id); unlikedChanged = true; }
            if (!likes.has(id)) added++;
            likes.add(id);
        }
        if (unlikedChanged) saveUnliked();
        // Spotify's likes list as the client holds it now: read again at once, as fresh (not the 60 pages
        // of the whole list asked again by likedEverywhere).
        const list = serverPlaylists().find((p) => p.serverId === sp.id && isLikesList(p));
        const songs = typeof c.likedSongs === 'function' ? c.likedSongs() : null;
        const removedIds = r.removed.map((x) => subTrackId(sp.id, x));
        const hearts = removedIds.length ? new Set(((await db.likes.list().catch(() => [])) || []).map((l) => l.trackId)) : new Set();
        for (const id of removedIds) {
            likes.delete(id);
            // A heart given in Kaona (and sent to Spotify) taken off on Spotify: off in Kaona too.
            if (hearts.has(id)) { db.likes.set(id, false).catch(() => {}); tellLike(id, false); }
            // Made again below from the client's list; else taken out of what is kept.
            if (!(list && songs)) dropFromLikesLists(id);
        }
        if (list && songs) {
            const tracks = await playlistListOf(list, { entry: songs });
            playlistCache.set(list.id, { at: Date.now(), list: tracks });
            if (songs.length <= 6000) db.settings.set('playlist:kept:' + list.id, { entry: songs, at: Date.now() }).catch(() => {});
            const row = (subPlaylists.get(sp.id) || []).find((p) => p.id === list.id);
            if (row) row.count = tracks.length;
        }
        if (likedMemo) likedMemo.at = 0;
        // Made from the list just read: one under way since began from the one before (Lucas, 21 Nov.:
        // the page open kept it), so this one waits for it and makes it again.
        await refreshLikedEverywhere({ again: true }).catch(() => {});
        emit('likes', {});
        if (list) emit('playlists', { id: list.id });
        return { added, removed: removedIds.length };
    }
    // A playlist made, renamed or deleted on Spotify (Lucas, 20 Nov.): the sidebar follows. One request (the
    // first page of his playlists, checkPlaylists), the whole list with `deep`; told (`playlists`) only when
    // it changed. Returns true when it did.
    async function refreshSpotifyPlaylists({ deep = false } = {}) {
        const sp = serviceServer('spotify');
        const c = sp && client(sp.id);
        if (!c || typeof c.checkPlaylists !== 'function' || offlineNow() || spotifyBlocked('playlists')) return false;
        if (!(await c.checkPlaylists({ deep }))) return false;
        await loadServerPlaylists(sp.id, { reuse: true });
        return true;
    }

    // An unliked song leaves the platforms' likes lists read (memory) and kept (device).
    function dropFromLikesLists(id) {
        for (const p of serverPlaylists()) {
            if (!isLikesList(p)) continue;
            const hit = playlistCache.get(p.id);
            if (hit) hit.list = hit.list.filter((t) => t.id !== id);
            const key = 'playlist:kept:' + p.id;
            db.settings.get(key, null).then((kept) => {
                const songs = kept && (kept.entry || kept.song);
                if (!Array.isArray(songs)) return;
                const left = songs.filter((s) => s && normalizeSong(p.serverId, s).id !== id);
                if (left.length !== songs.length) return db.settings.set(key, { ...kept, entry: left }); // its dates kept: not due a read for that
            }).catch(() => {});
        }
    }
    /// Kaona's liked songs. For a strict account a Spotify song is not one of them: its heart is on, its place is
    /// Spotify's own « Titres likés », in the Spotify section.
    const likedTracks = () => [...likes].map(getTrackSync).filter((t) => t && !strictSpotify(t));

    /// « Kaona Playlist » (Lucas, 4 nov.): the songs liked anywhere, in one list:
    /// Kaona's hearts, Spotify's « Titres likés », SoundCloud's likes and the
    /// favourites of every Jellyfin or Subsonic server. A song liked on two
    /// platforms is there once, as its best copy (a file, then a server: sourceRank).
    // « Titres likés » kept in memory (Lucas, 17 Nov.: 3 149 songs, too long to open from Home): the list
    // made last is given at once, and made again behind when it is over two minutes old or a heart
    // changed; `liked-everywhere` says when the new one differs. Warmed after the start (app.js).
    let likedMemo = null; // { at, list, sig, strict }
    // Made under the other rule (the account known since): not used.
    const likedMemoOk = () => !!likedMemo && likedMemo.strict === spotifyStrictOn();
    let likedRun = null;
    const likedSig = (list) => list.map((t) => t.id).join(',');
    function refreshLikedEverywhere({ again = false } = {}) {
        if (likedRun && again) return likedRun.catch(() => {}).then(() => refreshLikedEverywhere());
        if (!likedRun) {
            const strict = spotifyStrictOn();
            likedRun = makeLikedEverywhere().then((list) => {
                const sig = likedSig(list);
                const changed = !likedMemo || likedMemo.sig !== sig;
                likedMemo = { at: Date.now(), list, sig, strict };
                if (changed) emit('liked-everywhere', { n: list.length });
                return list;
            }).finally(() => { likedRun = null; });
        }
        return likedRun;
    }
    async function likedEverywhere({ fresh = false } = {}) {
        if (likedMemoOk() && !fresh) {
            if (Date.now() - likedMemo.at > 120000) refreshLikedEverywhere().catch(() => {});
            // A heart taken off since: not shown (the list made again behind brings the new ones).
            return likedMemo.list.filter((t) => !unliked.has(t.id));
        }
        return refreshLikedEverywhere();
    }
    /// The kept list, at once (null before the first one is made).
    const likedEverywhereKept = () => (likedMemoOk() ? likedMemo.list.filter((t) => !unliked.has(t.id)) : null);
    // A server whose likes make « Titres likés » (Spotify, SoundCloud), its albums or its playlists still being
    // read: the list waits for it (20 s at most), else it would be only Kaona's hearts.
    function likesComing() {
        return musicRows().some((s) => {
            const c = client(s.id);
            return !!c && (c.kind === 'spotify' || c.kind === 'soundcloud') && !subPlaylists.has(s.id) && (pendingServers.has(s.id) || playlistsLoading.has(s.id));
        });
    }
    async function likesSettled(ms = 20000) {
        const until = Date.now() + ms;
        while (!offlineNow() && likesComing() && Date.now() < until) await new Promise((r) => setTimeout(r, 300));
    }
    async function makeLikedEverywhere() {
        await likesSettled();
        // When each was liked: Kaona's hearts (its base), Spotify's (added_at).
        // SoundCloud and Jellyfin do not say: their songs keep their own order
        // (newest first for SoundCloud) after the dated ones (Lucas, 4 nov.: « dans le bon ordre »).
        const kaonaAt = new Map(((await db.likes.list().catch(() => [])) || []).map((l) => [l.trackId, l.createdAt || 0]));
        const lists = [likedTracks()];
        const pinned = serverPlaylists().filter((p) => p.pinned);
        const starredOf = async (s) => {
            const c = client(s.id);
            if (!c || typeof c.starred !== 'function') return [];
            const r = await c.starred();
            return adoptSongs(s.id, (r && r.song) || []).map(getTrackSync).filter(Boolean);
        };
        const more = await Promise.all([
            // The copy kept on the device at once (3600 SoundCloud likes), the source read behind.
            ...pinned.map(async (p) => {
                const kept = await keptPlaylistTracks(p.id).catch(() => null);
                if (kept && kept.list.length) { if (!kept.fresh) serverPlaylistTracks(p.id).catch(() => {}); return kept.list; }
                return serverPlaylistTracks(p.id).catch(() => []);
            }),
            ...musicRows().filter((s) => s.kind === 'jellyfin' || s.kind === 'emby' || s.kind === 'plex' || s.kind === 'subsonic' || s.kind === 'sub').map((s) => starredOf(s).catch(() => [])),
        ]);
        lists.push(...more);
        const byKey = new Map();
        const dated = new Map();
        for (const list of lists) {
            for (const t of list) {
                if (!t || !t.id || t.access === 'blocked') continue;
                if (strictSpotify(t)) continue; // never listed with, nor folded into, another source's song
                const key = namedKey(t);
                const had = byKey.get(key);
                if (!had || sourceRank(t) > sourceRank(had) || (sourceRank(t) === sourceRank(had) && formerRow(had.id) && !formerRow(t.id))) byKey.set(key, t);
                // The date stays with the song whichever copy is kept (a Spotify like played from Jellyfin).
                const at = kaonaAt.get(t.id) || t.likedAt || 0;
                if (at > (dated.get(key) || 0)) dated.set(key, at);
            }
        }
        // Every liked copy of a song under its shown one; the platforms' likes as hearts.
        const idsOf = new Map();
        for (const list of lists) for (const t of list) {
            if (!t || !t.id || unliked.has(t.id)) continue;
            if (strictSpotify(t)) { likes.add(t.id); continue; } // its heart alone
            const key = namedKey(t);
            if (!idsOf.has(key)) idsOf.set(key, new Set());
            idsOf.get(key).add(t.id);
            likes.add(t.id);
        }
        const aliases = new Map();
        for (const [key, t] of [...byKey]) {
            const ids = [...(idsOf.get(key) || [])];
            if (!ids.length) { byKey.delete(key); continue; }
            if (ids.length > 1 || ids[0] !== t.id) aliases.set(t.id, ids);
        }
        likeAliases = aliases;
        const all = [...byKey.entries()].map(([key, t], i) => ({ t, at: dated.get(key) || 0, i }));
        return all.sort((a, b) => (b.at - a.at) || (a.i - b.i)).map((x) => x.t);
    }

    // ----- Listens ---------------------------------------------------------

    async function logPlay(listen) {
        // Strict Spotify: a listen played by Spotify is neither kept, counted nor sent anywhere.
        if (listen && strictSpotify(getTrackSync(listen.trackId))) return;
        await db.playLog.add(listen);
        const p = parseId(listen.trackId);
        if (p.kind === 'local') {
            await db.tracks.incrementPlay(listen.trackId, listen.startedAt);
            const t = local.get(listen.trackId);
            if (t) { t.playCount = (t.playCount || 0) + 1; t.lastPlayedAt = listen.startedAt; }
        } else if (p.kind === 'sub') {
            const c = client(p.serverId);
            if (c && (await db.settings.get('scrobbleToServer', true))) {
                c.scrobble(p.songId, listen.startedAt, true).catch((e) => console.warn('[scrobble]', e));
            }
        }
        emit('listen', listen);
        syncPending().catch(() => {});
    }

    async function syncPending() {
        if (!kaona.isSignedIn()) return;
        await dropStrictHearts().catch(() => {});
        await sendLikes().catch(() => {}); // kept for the next time
        let pending = await db.playLog.unsynced(200);
        if (!pending.length) return;
        // Strict Spotify: what Spotify played is not sent (nor read again at the next sync).
        if (spotifyStrictOn()) {
            const own = pending.filter((l) => strictSpotify(getTrackSync(l.trackId)));
            if (own.length) { await db.playLog.markSynced(own.map((e) => e.id)); pending = pending.filter((l) => !own.includes(l)); }
            if (!pending.length) return;
        }
        // Each listen with what it was (the account scrobbles it): known here when it was played.
        const described = pending.map((l) => {
            const t = getTrackSync(l.trackId);
            // A SoundCloud title as Last.fm knows the song (scrobble-clean.js).
            return t && t.title && t.artist && t.artist !== 'Artiste inconnu' ? { ...l, ...cleanForScrobble(t) } : l;
        });
        const r = await kaona.syncListens(described);
        if (r && r.sent) await db.playLog.markSynced(pending.map((e) => e.id));
    }

    /// Every listen, latest first, its track when this device knows it (else
    /// null: a server's or SoundCloud's song not loaded in this session).
    async function recentListens(limit = 60) {
        const rows = countable((await db.playLog.recent(limit)).map(hereListen));
        return rows.map((r) => ({ ...r, track: getTrackSync(r.trackId) }));
    }

    async function recentPlays(limit = 30) {
        const rows = countable((await db.playLog.recent(limit)).map(hereListen));
        // Offline: the cover on the device, not the server's (a broken picture).
        const cover = (t) => (t && offlineNow() && offlineCover(t.id) ? { ...t, cover: offlineCover(t.id) } : t);
        return rows.map((r) => ({ ...r, track: cover(getTrackSync(r.trackId)) })).filter((r) => r.track);
    }

    // ----- Hearts and listens back from the Kaolu Account (account-history.js) ------
    // What the account holds is written here as it is: no platform is told (the
    // heart is already there, or never was its own), nothing goes back to the
    // account, nothing is scrobbled again (a listen read back is « synced »).
    const portable = createPortableKeys({ get servers() { return servers; }, portableRef, idFromRef, accountSourceId });
    // What each row of every device of the account is (`row id -> prefix`,
    // portable-keys.js), as the account last gave it: a listen kept under
    // another install's id finds its song here.
    const ACCOUNT_ROWS = 'account:rows';
    let accountRows = {};
    async function loadAccountRows() {
        const kept = await db.settings.get(ACCOUNT_ROWS, null).catch(() => null);
        accountRows = kept && typeof kept === 'object' ? kept : {};
    }
    async function setAccountRows(rows) {
        accountRows = rows && typeof rows === 'object' ? rows : {};
        await db.settings.set(ACCOUNT_ROWS, accountRows).catch(() => {});
    }
    // A listen of the log with this device's id for its song, when its source is here.
    function hereListen(r) {
        const s = String(r.trackId || '');
        if (s.startsWith('local:') || s.startsWith('yt:')) return r;
        const id = portable.hereOf(s, accountRows);
        return id && id !== s ? { ...r, trackId: id } : r;
    }
    async function likeState() {
        const liked = ((await db.likes.list().catch(() => [])) || []).map((l) => ({ id: l.trackId, at: l.createdAt || 0 }));
        return { liked: liked.filter((l) => !strictSpotifyId(l.id)), unliked: [...unliked].filter(([id]) => !strictSpotifyId(id)).map(([id, at]) => ({ id, at })) };
    }
    /// `add`: [{ id, at }] hearts of the account that are not here; `remove`: ids unliked on another device since.
    async function adoptAccountLikes({ add: offered = [], remove = [] } = {}) {
        // Strict Spotify: one the account still holds is not taken, it is taken off there (sendLikes).
        const add = offered.filter((l) => !strictSpotifyId(l.id));
        if (add.length < offered.length) { for (const l of offered) if (strictSpotifyId(l.id)) unsent.set(l.id, { liked: false }); saveUnsent(); }
        for (const { id, at } of add) { await db.likes.set(id, true, at || undefined); likes.add(id); }
        for (const id of remove) { await db.likes.set(id, false); likes.delete(id); dropFromLikesLists(id); }
        if (add.length || remove.length) { if (likedMemo) likedMemo.at = 0; emit('likes', {}); }
        return add.length + remove.length;
    }
    /// The hearts and the play counts put back in the database (account-switch.js), shown at once.
    async function readBack() {
        for (const l of await db.likes.list()) likes.add(l.trackId);
        await reloadLocal();
        if (likedMemo) likedMemo.at = 0;
        emit('likes', {});
    }
    /// Listens of the account this device does not have: into its log, already counted and sent.
    async function adoptAccountListens(rows) {
        if (!rows.length || typeof db.playLog.addMany !== 'function') return 0;
        await db.playLog.addMany(rows.map((r) => ({ ...r, counted: true, synced: true })));
        return rows.length;
    }

    return {
        load, onChange, exportData, addUppwind, ensureDemoCatalogue,
        // The demonstration catalogue's row ('' when there is none).
        demoSourceId: () => (demoId && servers.some((x) => x.id === demoId) ? demoId : ''),
        albumEdit, editAlbum, reloadAlbumEdits,
        // How long each step of load() took: [name, ms] (main.js tells the slow ones).
        get loadTimes() { return loadTimes.slice(); },
        syncSources, forgetAccountSource, addFromAccount, accountSourceId, portableRef, idFromRef, removeEverywhere, changeServerAddress, askedAddress, acceptAddress, keepAddress,
        // « Ne pas ajouter sur cet appareil » on a source of the account (not added here by itself).
        isDeclined: async (id) => (await declinedIds()).has(id), setDeclined,
        get deviceId() { return deviceId; },
        get accountSources() { return accountSources; },
        get folders() { return localFolders(); },
        // The sources of the music; every row (a server whose music is off too) for Réglages › Sources.
        get servers() { return musicRows(); },
        get allServers() { return servers; },
        musicOn, setServerMusic,
        get scanning() { return scanning; },
        localCount: () => local.size,
        addFolders, addFolderPaths, rescan, removeFolder, relinkFolder, importFile, localIdForPath: (path) => localTrackId(path),
        addServer, addEmby, plexSignIn, addPlexServer, removeServer, removeFromDevice, serverById, refreshServers, refreshMetadata, spareUrl, setSpareUrl, serverBase: (id) => { const c = client(id); return c && c.base ? c.base : ''; }, quickConnectFromAccount, authorizeQuickConnect, quickConnectAvailable, autoConnectAccountJellyfin, jellyfinFor, jellyfinIsAdmin, onSourcesSynced,
        serverPlaylists, serverPlaylistById, serverPlaylistTracks, setServerPlaylistOrder, reloadServerOrders, cachedPlaylistTracks, keptPlaylistTracks, playlistGroups, genres, mixTrackIds, shuffleIds: (ids) => shuffle([...ids]),
        albums, artists, albumById, canOpenAlbum, openAlbum, albumYears, artistById, artistNamed, albumsOfArtist, albumTracks, allLocalTracks, getTrackSync, search, searchCatalogs, searchYouTube, rememberVideo,
        playerTrackSync, playerTrack, spotifySoon, setSpotifyComing, fillQuality, defaultContext, rememberDuration,
        isLiked, toggleLike, likedTracks, resolveStream, unplayableReason, isPreviewOnly,
        linkService, waitForService, addService, unlinkService, serviceServer,
        linkSoundCloud: (o) => linkService('soundcloud', o), waitForSoundCloud: (o) => waitForService('soundcloud', o),
        addSoundCloud: () => addService('soundcloud'), unlinkSoundCloud: () => unlinkService('soundcloud'),
        get soundcloudServer() { return soundcloudServer(); },
        get spotifyServer() { return serviceServer('spotify'); },
        // Offline: the ones with titles on the device, counted so.
        get playlists() { return inKaonaOrder(offlineNow() && ownOffline ? playlists.filter((p) => ownOffline.get(p.id)).map((p) => ({ ...p, count: ownOffline.get(p.id) })) : playlists); },
        setKaonaPlaylistOrder, reloadKaonaOrder, putKaonaFirst, playlistMadeAt,
        /** The place of « Loved » among these playlists' ids (loved-place.js). */
        lovedAt: (ids) => lovedIndex(kaonaOrder, ids),
        // A track kept with its snapshot (a mix of the day saved on the device, radio.js) and found again from it.
        // Every server song known on this device (playlists opened, searches, mixes): smart playlists.
        knownServerTracks: () => [...subTracks.values(), ...[...indexed.values()].filter((t) => !subTracks.has(t.id))],
        // Every Jellyfin song, asked once a day (the smart playlists wait for it the first time).
        indexSongs,
        trackSnapshot: snapshotOf, adoptSnapshot: (id, snapshot) => itemTrack({ trackId: id, snapshot }),
        spotifyArtistTop, spotifyArtistImage,
        playlistById, createPlaylist, createPlaylistWithId, playlistItemIds, keepable, membershipOf, serverPlaylistsOf: (serverId) => (subPlaylists.get(serverId) || []).slice(), renamePlaylist, removePlaylist, renameServerPlaylist, removeServerPlaylist, createServerPlaylist, canCreateServerPlaylist, playlistTracks, playlistCovers, addToPlaylist, setPlaylistTracks, replacePlaylistItems, playlistsWith, removeTrackFromPlaylist, removeFromPlaylist, playlistDuplicates, cleanPlaylistDuplicates, resumeSpotifyDedupes, movePlaylistItem, copyServerPlaylist, syncPlaylists, setPlaylistMirror, mirrorSpotifyIdOf, spotifySongId,
        logPlay, recentPlays, syncPending, sendLikes, unsentLikes: () => unsent.size, readBack,
        likeState, adoptAccountLikes, adoptAccountListens, setAccountRows, playLogTimes: async () => countable(await db.playLog.all()).map((r) => r.startedAt),
        requestCovers, requestSongCovers, findPublicCover, lookPublicCover, instantMix, relatedTracks, soundcloudArtist, soundcloudFeed, spotifyReleases, lyricsFor, stats, report,
        isOffline, offlineInfo, offlineTracks, downloadTracks, mayDownload, planDownloads, adoptDownloads, removeOffline, offlineUsage,
        get offlineNow() { return offlineNow(); },
        get offlineMode() { return offlineMode; },
        get networkDown() { return netDown; },
        setOfflineMode, setNetworkDown,
        get canDownload() { return !!platform.canDownload; },
        trackGain: (id) => { const t = getTrackSync(id); return t && Number.isFinite(t.gainDb) ? t.gainDb : null; },
        // Fallback
        spotifyGone, setSpotifyNeedsPremium, get spotifyNeedsPremium() { return spotifyNeedsPremium; },
        setSpotifyPlayable, setSpotifyHere, setSpotifyOutside, setSpotifyStrict, spotifyStrictOn, strictSpotify, spotifyOnlyLink, spotifyStrictNow, strictSpotifyAlbum, forgetSpotifyFailures, clientOf: (id) => client(id), adoptSongs, isPlayable, markFailed, sourceLabel, likedEverywhere, likedEverywhereKept, refreshLikedEverywhere, spotifyTwin, refreshSpotifyLikes, refreshSpotifyPlaylists, findAlternatives, findAlternativesSync, youtubeAlternatives,
        recentListens, resolveFallback, findHomes, activeAlternative, chooseAlternative, keepOriginal, clearChoice, refuseAlternative,
        forgetChoices, choiceFor, setYoutube, setFallbackSources, reloadFallbackSettings, reloadChoices, altTrack,
        setPreferFormat, losslessTwin, get preferFormat() { return preferFormat; },
        get youtubeOn() { return ytOn; },
        get youtubeAllowed() { return youtubeAllowed; },
        /** A server's albums still to come at start, none kept from last time (« Chargement… »). */
        get loadingServers() { return pendingServers.size > 0; },
        // A sync of the account's sources is running (the automatic Jellyfin waits for its end).
        get syncingSources() { return syncingSources > 0; },
        soundcloudUsage,
        quality,
        localCopy, prefetchLocalCopies, matchNamed,
        // Songs known by name only (Découvrir, discover-play.js).
        namedKey, namedId, namedTrack, isNamed, armNamed, isArmed: (id) => armedIds.has(String(id)), setNamedResolver, readyState, rememberAlternative, tellFallback, spotifySearchable, spotifySearchStats, spotifySearchState, spotifyKept, searchSpotify,
        get fallbackOn() { return fallbackOn; },
        get fallbackVersion() { return fallbackVersion; },
        get choiceCount() { return Object.values(choices).filter((c) => c && (c.id || c.none)).length; },
        youtube,
        isServerDown: (id) => downServers.has(id),
        isAccessExpired: (id) => expired.has(id),
        isAccessDenied: (id) => denied.has(id),
        movedNote,
        serverAnswers,
        reconnectServer,
    };
}
