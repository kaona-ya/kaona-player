// Découvrir's songs known by name only, played (library.namedTrack and
// discover-play.js): the ghost and its key, how a card says it would play
// without a request, the chain at a click (his copy, the caches, his servers,
// then Spotify, SoundCloud, YouTube on a computer; SoundCloud only on the
// phones), the day's caps, the policy for a ghost nobody clicked, and the
// preparer of a row played. The real library against a fake Jellyfin, Spotify,
// SoundCloud and YouTube (no network); the preparer on a fake player.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary, namedKey, namedId, SPOTIFY_SEARCH_BURST } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createNamedPlayer, footLines, acceptSoundcloud, DISCOVER_CAPS, SPEND_KEY, SC_GUARD } from '../src/app/discover-play.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';
import { resetSoundcloudUsage } from '../src/sources/soundcloud.js';
import { resetSpotifyPause, spotifyBlocked } from '../src/sources/spotify.js';
import { songKey } from '../src/sources/youtube.js';
import { fold } from '../src/app/match.js';
import { createHost } from '../src/hosts/host-common.js';
import { createEngine } from '../packages/music-player/index.js';

export const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const json = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (h) => headers[String(h).toLowerCase()] ?? null }, json: async () => body, text: async () => JSON.stringify(body) });
export const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
// The player's own rule for an id (packages/music-player, ID_RE).
const PLAYER_ID = /^[A-Za-z0-9_.:\-[\]() ]{1,160}$/;

// What each service has: { title, artist, ms } (+ access for SoundCloud).
export function fakeServices({ nas = [], spotify = [], soundcloud = [], youtube = [] } = {}) {
    // fail: { nas, spotify, soundcloud, youtube } answer 500 to a search (a failure, not « none »).
    const w = { calls: [], all: 0, clock: Date.parse('2026-10-28T09:00:00Z'), spotify429: false, fail: {} };
    w.now = () => w.clock;
    w.wait = async (ms) => { w.clock += ms; };
    w.count = (kind) => w.calls.filter((c) => c.kind === kind).length;
    w.index = (kind) => w.calls.findIndex((c) => c.kind === kind);
    const call = (kind, extra = {}) => w.calls.push({ kind, at: w.clock, ...extra });
    const scTrack = (s, i) => ({
        id: 100 + i, urn: `soundcloud:tracks:${100 + i}`, title: s.title, user: { username: s.artist, permalink_url: 'https://soundcloud.com/' + fold(s.artist).replace(/ /g, '') },
        duration: s.ms, full_duration: s.ms, access: s.access || 'playable', permalink_url: `https://soundcloud.com/x/${100 + i}`, artwork_url: null,
    });
    w.fetchImpl = async (url) => {
        const u = new URL(String(url));
        w.all++;
        if (u.hostname === 'nas.test') {
            if (u.pathname.startsWith('/System/')) return json(404, {}); // not a Jellyfin
            const method = u.pathname.replace(/^\/rest\//, '').replace(/\.view$/, '');
            const ok = (extra) => json(200, { 'subsonic-response': { status: 'ok', version: '1.16.1', ...extra } });
            if (method === 'search3') {
                call('nas');
                if (w.fail.nas) return json(500, {});
                const q = fold(u.searchParams.get('query'));
                return ok({ searchResult3: { song: nas.filter((s) => fold(s.title).includes(q)).map((s, i) => ({ id: 'n' + i + fold(s.title).replace(/ /g, ''), title: s.title, artist: s.artist, album: 'Album', duration: s.ms / 1000, suffix: 'mp3' })) } });
            }
            if (method === 'getAlbumList2') return ok({ albumList2: { album: [] } });
            if (method === 'getPlaylists') return ok({ playlists: { playlist: [] } });
            return ok({});
        }
        if (u.hostname === 'api.spotify.com') {
            const p = u.pathname.replace(/^\/v1/, '');
            if (p === '/me') return json(200, { id: 'me-id', display_name: 'Noé' });
            if (p === '/me/playlists' || p === '/me/tracks') return json(200, { items: [], next: null, total: 0 });
            if (p === '/search') {
                call('spotify');
                if (w.spotify429) return json(429, {}, { 'retry-after': '600' });
                if (w.fail.spotify) return json(500, {});
                const m = /track:(.+?) artist:(.+)$/.exec(u.searchParams.get('q') || '');
                const hits = m ? spotify.filter((s) => fold(s.title) === fold(m[1]) && fold(s.artist) === fold(m[2])) : [];
                return json(200, { tracks: { items: hits.map((s, i) => ({ type: 'track', id: 'sp' + i + fold(s.title).replace(/ /g, ''), name: s.title, duration_ms: s.ms, artists: [{ name: s.artist }], album: { name: 'Single', images: [] }, external_urls: {} })), next: null } });
            }
            return json(404, {});
        }
        if (u.hostname === 'api.soundcloud.com') {
            const p = u.pathname;
            if (p === '/me') return json(200, { id: 1, urn: 'soundcloud:users:1', username: 'lucas', permalink_url: 'https://soundcloud.com/lucas' });
            if (p === '/me/playlists' || p === '/me/likes/playlists' || p === '/me/likes/tracks') return json(200, { collection: [], next_href: null });
            if (p === '/tracks') {
                call('soundcloud', { q: u.searchParams.get('q') });
                if (w.fail.soundcloud) return json(500, {});
                const q = fold(u.searchParams.get('q'));
                return json(200, { collection: soundcloud.map(scTrack).filter((x, i) => fold(`${soundcloud[i].artist} ${soundcloud[i].title}`) === q), next_href: null });
            }
            const m = /^\/tracks\/([^/]+)$/.exec(p);
            if (m) { call('sc-track'); const i = soundcloud.findIndex((s, k) => `soundcloud:tracks:${100 + k}` === decodeURIComponent(m[1])); return i >= 0 ? json(200, scTrack(soundcloud[i], i)) : json(404, {}); }
            return json(404, {});
        }
        if (u.hostname === 'www.googleapis.com') {
            const vid = (v) => 'v' + String(youtube.indexOf(v)).padStart(10, '0');
            if (u.pathname.endsWith('/search')) {
                call('youtube');
                if (w.fail.youtube) return json(500, { error: { code: 500, message: 'backend' } });
                const q = fold(u.searchParams.get('q'));
                return json(200, { items: youtube.filter((v) => fold(`${v.artist} ${v.title}`) === q).map((v) => ({ id: { kind: 'youtube#video', videoId: vid(v) }, snippet: { title: v.title } })) });
            }
            if (u.pathname.endsWith('/videos')) {
                const ids = (u.searchParams.get('id') || '').split(',');
                return json(200, { items: youtube.filter((v) => ids.includes(vid(v))).map((v) => ({ id: vid(v), snippet: { title: v.title, channelTitle: `${v.artist} - Topic`, liveBroadcastContent: 'none', thumbnails: {} }, contentDetails: { duration: `PT${Math.round(v.ms / 1000)}S` }, status: { embeddable: true } })) });
            }
        }
        throw new TypeError('unexpected ' + url);
    };
    return w;
}

// The library of a device with his disk (« Lever »), a Jellyfin, SoundCloud and
// Spotify linked through the account, YouTube on with a key of its own.
export async function device(services, { mobile = false, os = 'windows', youtubeCache = null } = {}) {
    resetSoundcloudUsage();
    resetSpotifyPause();
    const w = fakeServices(services);
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:named' });
    await db.tracks.upsertMany([{ id: 'local:lever', path: '/m/lever.mp3', folder: '/m', title: 'Lever', artist: 'Lumière Test', durationMs: 200000 }]);
    if (youtubeCache) await db.settings.set('youtube:cache', youtubeCache);
    const platform = { kind: 'test', mobile, os, canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: w.fetchImpl };
    const kaona = createKaonaClient({ db });
    await kaona.load();
    Object.assign(kaona, {
        soundcloudStatus: async () => ({ configured: true, linked: true, user: { urn: 'soundcloud:users:1', username: 'lucas', permalinkUrl: 'https://soundcloud.com/lucas' } }),
        soundcloudToken: async () => ({ accessToken: 'sc-1', expiresAt: Date.now() + 3600e3 }),
        spotifyStatus: async () => ({ configured: true, linked: true, user: { id: 'me-id', username: 'Noé', permalinkUrl: 'https://open.spotify.com/user/me-id' } }),
        spotifyToken: async () => ({ accessToken: 'sp-1', expiresAt: Date.now() + 3600e3 }),
    });
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    await library.addServer({ name: 'NAS', url: 'https://nas.test', username: 'kaona', password: 'sesame' });
    await library.addService('soundcloud');
    await library.addService('spotify');
    await library.setFallbackSources(true);
    await library.setYoutube({ enabled: true, key: 'yt-test-key' });
    library.setSpotifyPlayable(() => true); // the engine ready
    // The suite's SoundCloud matcher (recommend.js onSoundcloud, in small):
    // a kept answer, or one catalogue search; a search that failed throws,
    // keeping nothing (the contract discover-play.js expects).
    const kept = new Map();
    const soundcloudMatch = async (t, ask = true) => {
        const k = fold(`${t.artist}|${t.title}`);
        if (kept.has(k)) return kept.get(k);
        if (!ask) return '';
        const groups = await library.searchCatalogs(`${t.artist} ${t.title}`, { kinds: ['soundcloud'] });
        const sc = groups.find((g) => g.kind === 'soundcloud');
        if (sc && sc.error) throw new Error(sc.error);
        const hit = sc && sc.tracks.find((x) => fold(x.title) === fold(t.title));
        kept.set(k, hit ? hit.id : '');
        return hit ? hit.id : '';
    };
    await settle();
    w.calls.length = 0; // what the setup asked does not count
    w.all = 0;
    const player = (o = {}) => createNamedPlayer({ library, platform, db, soundcloudMatch, now: w.now, wait: w.wait, ...o });
    return { w, db, library, platform, kaona, kept, soundcloudMatch, player };
}

export const S = (title, artist, ms = 200000, extra = {}) => ({ title, artist, ms, ...extra });

export async function namedPlayTests(run) {
    const test = async (name, fn) => {
        const warn = console.warn;
        console.warn = () => {};
        try { await run(name, fn); } finally { console.warn = warn; resetSoundcloudUsage(); resetSpotifyPause(); }
    };

    await test('named play: namedKey is stable (accents, feat., remaster), the ghost’s id one the player takes', async () => {
        const k = namedKey({ artist: 'Lumière Test', title: 'Zénith' });
        assert.equal(k, 'lumière test|zenith');
        for (const title of ['Zénith (Remastered 2011)', 'Zenith', 'ZÉNITH', 'Zénith feat. Ann', 'Zénith - 2011 Remaster', 'Zénith [Official Video]']) {
            assert.equal(namedKey({ artist: '  LUMIÈRE TEST ', title }), k, title);
        }
        assert.notEqual(namedKey({ artist: 'Lumière Test', title: 'Zénith (Live)' }), k, 'a live take is another song');
        // Not recommend.js's nameKey (its first artist, folded): the whole artist, as written.
        assert.notEqual(namedKey({ artist: 'Jamie xx feat. Romy', title: 'Loud Places' }), namedKey({ artist: 'Jamie xx', title: 'Loud Places' }));
        assert.notEqual(namedKey({ artist: 'Beyoncé', title: 'Halo' }), namedKey({ artist: 'Beyonce', title: 'Halo' }), 'the artist keeps its accents (matchNamed’s key)');
        const id = namedId({ artist: 'Lumière Test', title: 'Zénith (Remastered 2011)' });
        assert.equal(id, namedId({ artist: 'lumière test', title: 'Zenith' }));
        assert.match(id, /^named:[0-9a-z]+$/);
        assert.ok(PLAYER_ID.test(id), 'the key itself (« | », accents) would be refused by the player');
        assert.ok(!PLAYER_ID.test('named:' + k));
    });

    await test('named play: the ghost, and how it would play without a single request', async () => {
        const fresh = { title: 'En Cache', artist: 'Tube' };
        const cache = { [songKey(fresh)]: { at: Date.now(), q: 'Tube En Cache', videos: [{ videoId: 'cccccccccc1', title: 'En Cache', channel: 'Tube - Topic', durationMs: 200000, thumb: '' }] } };
        const d = await device({}, { youtubeCache: cache });
        const { library, w } = d;
        const g = library.namedTrack({ title: 'Nulle Part (Remastered)', artist: 'Personne', durationMs: 201000, mbid: 'mb-1' });
        assert.equal(g.id, namedId({ title: 'Nulle Part', artist: 'Personne' }));
        assert.equal(g.source, 'ghost');
        assert.equal(g.access, 'elsewhere');
        assert.equal(g.durationMs, 201000);
        assert.equal(g.mbid, 'mb-1');
        assert.equal(library.getTrackSync(g.id).title, 'Nulle Part (Remastered)', 'found again by its id');
        assert.equal(library.namedTrack({ title: 'Nulle part', artist: 'personne', cover: 'https://img/x.jpg' }).id, g.id, 'the same song from another source');
        assert.equal(library.getTrackSync(g.id).cover, 'https://img/x.jpg', 'what that source knew better is kept');
        assert.equal(library.namedTrack({ title: '  ', artist: 'X' }), null);
        // The player takes it (its queue keeps it).
        const engine = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app: { onPlayerEvent() {} } }), options: { storageKey: '', mediaSession: false } });
        engine.playTracks(['local:lever', g.id], 0, 'discover:test', 'Découvrir');
        assert.deepEqual(engine.queue().next, [g.id]);
        engine.stop();

        const own = library.namedTrack({ title: 'Lever (Remastered 2011)', artist: 'Lumière Test' });
        const cached = library.namedTrack(fresh);
        const kept = library.namedTrack({ title: 'Déjà Trouvé', artist: 'Quelqu’un' });
        library.rememberAlternative(kept.id, { id: 'yt:kkkkkkkkkk1', source: 'youtube', videoId: 'kkkkkkkkkk1', title: 'Déjà Trouvé', artist: 'Quelqu’un', channel: 'Quelqu’un', durationMs: 0, url: 'https://www.youtube.com/watch?v=kkkkkkkkkk1' });
        assert.equal(library.choiceFor(kept.id).auto, true);
        const np = d.player();
        await np.warm([own.id, cached.id, kept.id, g.id]);
        assert.equal(library.readyState(own), 'own', 'his copy, from the index');
        assert.equal(library.readyState('local:lever'), 'own');
        assert.equal(library.readyState(kept), 'ready', 'a choice kept');
        assert.equal(library.readyState(cached), 'ready', 'in YouTube’s cache');
        assert.equal(library.readyState(g), 'search');
        assert.equal(library.readyState(g, { soundcloud: 'sub:x:soundcloud:tracks:1' }), 'sc', 'a SoundCloud match the suite kept');
        assert.equal(np.state(g.id), 'search');
        assert.equal(np.state(own.id), 'own');
        assert.deepEqual(np.readyOnly([own.id, g.id, cached.id]), [own.id, cached.id]);
        assert.equal(w.all, 0, 'not one request');
        assert.equal(np.spent().youtube, 0);
    });

    await test('named play: the chain at a click, in order, stops at the first success (computer)', async () => {
        const d = await device({
            nas: [S('Sur Le Disque', 'Nas Artiste')],
            spotify: [S('Au Catalogue', 'Spot Artiste')],
            soundcloud: [S('Nuage', 'Nuée'), S('Partout', 'Tous')],
            youtube: [S('Vidéo Seule', 'Tube'), S('Partout', 'Tous')],
        });
        const { library, w } = d;
        const np = d.player();
        const gNas = library.namedTrack({ title: 'Sur Le Disque', artist: 'Nas Artiste', durationMs: 200000 });
        const gSp = library.namedTrack({ title: 'Au Catalogue', artist: 'Spot Artiste', durationMs: 200000 });
        const gSc = library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 205000 });
        const gYt = library.namedTrack({ title: 'Vidéo Seule', artist: 'Tube', durationMs: 200000 });
        const gNone = library.namedTrack({ title: 'Introuvable', artist: 'Personne', durationMs: 200000 });
        const gAll = library.namedTrack({ title: 'Partout', artist: 'Tous', durationMs: 200000 });
        const mark = () => w.calls.length;
        const since = (m, kind) => w.calls.slice(m).filter((c) => c.kind === kind).length;

        let m = mark();
        let t = await np.resolve(gNas.id);
        assert.equal(t.source, 'sub', 'his NAS (matchNamed)');
        assert.deepEqual([since(m, 'spotify'), since(m, 'soundcloud'), since(m, 'youtube')], [0, 0, 0]);
        assert.ok(since(m, 'nas') >= 1);

        m = mark();
        t = await np.resolve(gSp.id);
        assert.equal(t.service, 'spotify');
        assert.deepEqual([since(m, 'spotify'), since(m, 'soundcloud'), since(m, 'youtube')], [1, 0, 0], 'Spotify before SoundCloud on a computer');

        m = mark();
        t = await np.resolve(gSc.id);
        assert.equal(t.service, 'soundcloud');
        assert.deepEqual([since(m, 'spotify'), since(m, 'soundcloud'), since(m, 'youtube')], [1, 1, 0]);

        m = mark();
        t = await np.resolve(gYt.id);
        assert.equal(t.source, 'youtube');
        assert.deepEqual([since(m, 'spotify'), since(m, 'soundcloud'), since(m, 'youtube')], [1, 1, 1]);
        const order = w.calls.slice(m).map((c) => c.kind).filter((k) => k !== 'nas');
        assert.deepEqual(order, ['spotify', 'soundcloud', 'youtube']);

        // On SoundCloud and YouTube both: SoundCloud wins (it plays in full, everywhere).
        m = mark();
        t = await np.resolve(gAll.id);
        assert.equal(t.service, 'soundcloud');
        assert.equal(since(m, 'youtube'), 0);

        m = mark();
        assert.equal(await np.resolve(gNone.id), null);
        assert.deepEqual([since(m, 'spotify'), since(m, 'soundcloud'), since(m, 'youtube')], [1, 1, 1]);
        assert.equal(np.state(gNone.id), 'missing', 'found nowhere: « introuvable ici »');

        // The second click costs nothing, found or not.
        const all = w.all;
        for (const g of [gNas, gSp, gSc, gYt, gAll, gNone]) await np.resolve(g.id);
        assert.equal(w.all - all, 0, 'not one request');
        assert.equal(library.playerTrackSync(gYt.id).via.kind, 'youtube', 'kept by the library: the player gets the video');
        assert.equal(library.playerTrackSync(gSc.id).via.id, library.choiceFor(gSc.id).id, 'the SoundCloud song stands for it');
        assert.ok(library.choiceFor(gSc.id).id.includes('soundcloud:tracks:'));
        assert.equal(library.choiceFor(gSc.id).auto, true);
        assert.equal(np.state(gSc.id), 'sc');
        assert.equal(np.state(gSp.id), 'ready');
        assert.equal(np.state(gNas.id), 'own');

        // Spotify one request at a time, 2 s apart; the day's spend.
        const ats = w.calls.filter((c) => c.kind === 'spotify').map((c) => c.at);
        assert.equal(ats.length, 5);
        for (let i = 1; i < ats.length; i++) assert.ok(ats[i] - ats[i - 1] >= 2000, 'two seconds between two Spotify requests');
        const s = np.spent();
        assert.deepEqual([s.spotify, s.sc, s.youtube], [5, 4, 2]);
        assert.equal(s.soundcloud.search, 4, 'the device’s SoundCloud searches, for the footer');
        assert.deepEqual((await d.db.settings.get(SPEND_KEY)), { day: '2026-10-28', sc: 4, spotify: 5, youtube: 2 });
    });

    await test('named play: a channel’s upload (yt-channels.js) plays from his sources first, its own video last, never a YouTube search', async () => {
        const d = await device({
            nas: [S('Sur Le Disque', 'Nas Artiste')],
            spotify: [S('Au Catalogue', 'Spot Artiste')],
            soundcloud: [S('Nuage', 'Nuée')],
        });
        const { library, w } = d;
        const np = d.player();
        const since = (m, kind) => w.calls.slice(m).filter((c) => c.kind === kind).length;
        const gNas = library.namedTrack({ title: 'Sur Le Disque', artist: 'Nas Artiste', durationMs: 200000, ytVideo: 'vidNas00001' });
        const gSp = library.namedTrack({ title: 'Au Catalogue', artist: 'Spot Artiste', durationMs: 200000, ytVideo: 'vidSpot0001' });
        const gSc = library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 205000, ytVideo: 'vidSc000001' });
        const gVid = library.namedTrack({ title: 'Seulement Sur YouTube', artist: 'Chaîne', durationMs: 200000, ytVideo: 'vidOnly0001' });
        assert.equal(library.getTrackSync(gVid.id).ytVideo, 'vidOnly0001', 'kept on the ghost (and so in a playlist’s snapshot)');
        let m = w.calls.length;
        assert.equal((await np.resolve(gNas.id)).source, 'sub', 'his NAS');
        assert.equal((await np.resolve(gSp.id)).service, 'spotify');
        assert.equal((await np.resolve(gSc.id)).service, 'soundcloud');
        assert.equal(since(m, 'youtube'), 0);
        m = w.calls.length;
        const t = await np.resolve(gVid.id);
        assert.equal(t.source, 'youtube');
        assert.equal(t.videoId, 'vidOnly0001', 'the upload’s own video');
        assert.deepEqual([since(m, 'spotify'), since(m, 'soundcloud'), since(m, 'youtube')], [1, 1, 0], 'Spotify and SoundCloud asked first; no YouTube search');
        assert.equal(np.spent().youtube, 0);
        // A name without a video (Découvrir's) goes on to the search as before.
        assert.equal(library.getTrackSync(library.namedTrack({ title: 'X', artist: 'Y', ytVideo: 'not a video id!' }).id).ytVideo, undefined);
    });

    await test('named play: a channel’s upload kept in a playlist keeps its video after a restart', async () => {
        const storage = memoryStorage();
        const open = async () => {
            const db = createLocalDb({ storage, storageKey: 'kaona:yt-restart' });
            const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p };
            const kaona = createKaonaClient({ db });
            await kaona.load();
            const library = createLibrary({ db, platform, kaona });
            await library.load();
            return library;
        };
        const a = await open();
        const g = a.namedTrack({ title: 'Song', artist: 'Artist', durationMs: 200000, ytVideo: 'vidRestart1' });
        await a.createPlaylistWithId('k_yt_UC58C_BhzlZIJTeomuVSD2lA', 'Houseum');
        await a.addToPlaylist('k_yt_UC58C_BhzlZIJTeomuVSD2lA', [g.id]);
        await settle();
        const b = await open();
        assert.equal(b.getTrackSync(g.id) && b.getTrackSync(g.id).ytVideo, 'vidRestart1', 'the ghost made again from the playlist’s snapshot');
        assert.equal(b.trackSnapshot(g.id).ytVideo, 'vidRestart1');
    });

    await test('named play: SoundCloud refused when not playable, past 10 min or 10 s off the source’s length', async () => {
        assert.equal(acceptSoundcloud({ access: 'playable', durationMs: 200000 }, { durationMs: 209000 }), true);
        assert.equal(acceptSoundcloud({ access: 'playable', durationMs: 200000 }, { durationMs: 211000 }), false);
        assert.equal(acceptSoundcloud({ access: 'playable', durationMs: 230000 }, { durationMs: 0 }), true, 'no length given: not refused for it');
        assert.equal(acceptSoundcloud({ access: 'preview', durationMs: 200000 }, {}), false);
        assert.equal(acceptSoundcloud({ access: 'blocked', durationMs: 200000 }, {}), false);
        assert.equal(acceptSoundcloud({ access: 'playable', durationMs: 601000 }, {}), false);
        const d = await device({ soundcloud: [S('Extrait', 'Pré', 200000, { access: 'preview' }), S('Fleuve', 'Long', 11 * 60000), S('Décalé', 'Écart', 230000), S('Juste', 'Bon', 206000)] }, { mobile: true, os: 'android' });
        const np = d.player();
        const ghosts = [['Extrait', 'Pré'], ['Fleuve', 'Long'], ['Décalé', 'Écart']].map(([title, artist]) => d.library.namedTrack({ title, artist, durationMs: 200000 }));
        for (const g of ghosts) assert.equal(await np.resolve(g.id), null, g.title);
        assert.equal(d.w.count('soundcloud'), 3, 'one search each, no second try');
        assert.equal(np.state(ghosts[0].id), 'missing');
        await np.warm(ghosts.map((g) => g.id));
        assert.equal(np.state(ghosts[2].id), 'missing', 'a refused match is no « SoundCloud » badge');
        const ok = d.library.namedTrack({ title: 'Juste', artist: 'Bon', durationMs: 200000 });
        assert.equal((await np.resolve(ok.id)).service, 'soundcloud', 'within 10 s');
    });

    await test('named play: Spotify paused (a 429) is skipped, its cap untouched', async () => {
        const d = await device({ spotify: [S('Au Catalogue', 'Spot Artiste')], soundcloud: [S('Nuage', 'Nuée')] });
        d.w.spotify429 = true;
        await d.library.clientOf(d.library.spotifyServer.id).catalogSearch('quelque chose').catch(() => {});
        assert.equal(spotifyBlocked(), true);
        d.w.calls.length = 0;
        const np = d.player();
        const g = d.library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 200000 });
        assert.equal((await np.resolve(g.id)).service, 'soundcloud');
        assert.equal(d.w.count('spotify'), 0, 'not asked while paused');
        assert.equal(np.spent().spotify, 0);
        const sp = d.library.namedTrack({ title: 'Au Catalogue', artist: 'Spot Artiste', durationMs: 200000 });
        assert.equal(await np.resolve(sp.id), null);
        assert.equal(d.w.count('spotify'), 0);
    });

    await test('named play: the 11th YouTube search of the day is refused, said once', async () => {
        const songs = Array.from({ length: 11 }, (_, i) => S(`Clip ${i + 1}`, 'Tube'));
        const d = await device({ youtube: songs });
        const np = d.player();
        const said = [];
        np.onChange((what, x) => { if (what === 'limit') said.push(x.kind); });
        const ghosts = songs.map((s) => d.library.namedTrack({ title: s.title, artist: s.artist, durationMs: s.ms }));
        for (const g of ghosts.slice(0, 10)) assert.equal((await np.resolve(g.id)).source, 'youtube', g.title);
        assert.equal(await np.resolve(ghosts[10].id), null);
        assert.equal(d.w.count('youtube'), 10);
        assert.equal(np.spent().youtube, 10);
        assert.equal(np.limits().youtube, true);
        assert.deepEqual(said, ['youtube'], 'one message');
        // The limit only: a later click asks nothing paid again (Spotify's « none » kept for the session).
        assert.equal(await np.resolve(ghosts[10].id), null);
        // Spotify's catalogue at its pace (library.js, 26 Nov.): SPOTIFY_SEARCH_BURST in 30 s, the rest not asked.
        assert.deepEqual([d.w.count('youtube'), d.w.count('spotify'), d.w.count('soundcloud')], [10, SPOTIFY_SEARCH_BURST, 11]);
        // After a restart the same day, on this device: its count is kept.
        assert.equal(d.player().spent().youtube, 0, 'before it has read it');
        const again = d.player();
        await again.ready();
        assert.equal(again.spent().youtube, 10);
        assert.ok(!SHARED_SETTINGS.includes(SPEND_KEY), 'never synced: per device');
    });

    await test('named play: the iPhone and the Android app, SoundCloud only (no Spotify, no YouTube)', async () => {
        for (const os of ['ios', 'android']) {
            const d = await device({ spotify: [S('Au Catalogue', 'Spot Artiste')], soundcloud: [S('Nuage', 'Nuée')], youtube: [S('Vidéo Seule', 'Tube')] }, { mobile: true, os });
            const np = d.player();
            assert.equal(np.phone, true);
            const gSp = d.library.namedTrack({ title: 'Au Catalogue', artist: 'Spot Artiste', durationMs: 200000 });
            const gSc = d.library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 200000 });
            const gYt = d.library.namedTrack({ title: 'Vidéo Seule', artist: 'Tube', durationMs: 200000 });
            const own = d.library.namedTrack({ title: 'Lever', artist: 'Lumière Test' });
            assert.equal(np.state(gSp.id), 'search');
            assert.equal(await np.resolve(gSp.id), null, os);
            assert.equal((await np.resolve(gSc.id)).service, 'soundcloud', os);
            assert.equal(await np.resolve(gYt.id), null, os);
            assert.equal(d.w.count('spotify'), 0, os);
            assert.equal(d.w.count('youtube'), 0, os);
            assert.equal(d.w.count('soundcloud'), 3, os);
            assert.deepEqual([np.spent().spotify, np.spent().youtube], [0, 0]);
            const fresh = d.library.namedTrack({ title: 'Pas Encore', artist: 'Plus Tard' });
            // « Lire » on the iPhone: only what is ready (its native list stops at a song to look for).
            assert.deepEqual(np.forPlay([own.id, gSc.id, fresh.id, gSp.id]), os === 'ios' ? [own.id, gSc.id] : [own.id, gSc.id, fresh.id]);
        }
    });

    await test('named play: offline, not one request; SoundCloud guard at 450 searches and cap of 40', async () => {
        const d = await device({ soundcloud: [S('Nuage', 'Nuée')], youtube: [S('Vidéo Seule', 'Tube')] });
        const g = d.library.namedTrack({ title: 'Vidéo Seule', artist: 'Tube', durationMs: 200000 });
        const own = d.library.namedTrack({ title: 'Lever', artist: 'Lumière Test' });
        await d.library.setOfflineMode('on');
        await settle();
        d.w.calls.length = 0;
        d.w.all = 0;
        const np = d.player();
        assert.equal(await np.resolve(g.id), null);
        assert.equal(await d.library.resolveFallback(g.id), null);
        assert.equal(np.state(g.id), 'offline');
        assert.equal(np.state(own.id), 'own', 'his file plays offline');
        assert.equal(d.w.all, 0, 'nothing asked offline');
        await d.library.setOfflineMode('off');

        // The device's SoundCloud searches at 450: none from Découvrir.
        let usage = { search: SC_GUARD, budget: { search: 600 }, blocked: false };
        const phone = await device({ soundcloud: [S('Nuage', 'Nuée'), ...Array.from({ length: 41 }, (_, i) => S(`Goutte ${i + 1}`, 'Pluie'))] }, { mobile: true, os: 'ios' });
        const guarded = phone.player({ soundcloudUsage: () => usage });
        const gSc = phone.library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 200000 });
        assert.equal(await guarded.resolve(gSc.id), null);
        assert.equal(phone.w.count('soundcloud'), 0);
        assert.equal(guarded.state(gSc.id), 'limit', '« limite du jour »');
        usage = { ...usage, search: SC_GUARD - 1 };
        assert.equal((await guarded.resolve(gSc.id)).service, 'soundcloud', 'a click again once under it');
        assert.equal(phone.w.count('soundcloud'), 1);
        guarded.detach();

        // Forty SoundCloud resolutions a day, not one more.
        const np2 = phone.player();
        const drops = Array.from({ length: 41 }, (_, i) => phone.library.namedTrack({ title: `Goutte ${i + 1}`, artist: 'Pluie', durationMs: 200000 }));
        for (const x of drops.slice(0, DISCOVER_CAPS.sc)) assert.equal((await np2.resolve(x.id)).service, 'soundcloud', x.title);
        assert.equal(await np2.resolve(drops[40].id), null);
        assert.equal(phone.w.count('soundcloud'), 1 + 40);
        assert.equal(np2.spent().sc, 40);
        assert.equal(np2.state(drops[40].id), 'limit');
        assert.deepEqual(np2.forPlay([drops[0].id, drops[40].id]), [drops[0].id]);
    });

    await test('named play: the foot of Découvrir says nothing of a search under its cap', async () => {
        const d = await device({ soundcloud: [S('Nuage', 'Nuée')], youtube: [S('Vidéo Seule', 'Tube')] });
        const np = d.player({ soundcloudUsage: () => ({ search: SC_GUARD - 1, blocked: false }) });
        await np.ready();
        assert.deepEqual(np.pauses(), []);
        assert.equal(footLines(np.pauses(), 3).length, 1, 'only the songs shown');
    });

    await test('named play: at a cap the foot of Découvrir says which search is paused, and until when', async () => {
        const songs = Array.from({ length: DISCOVER_CAPS.youtube }, (_, i) => S(`Clip ${i + 1}`, 'Tube'));
        const d = await device({ youtube: songs });
        let usage = { search: SC_GUARD, blocked: false };
        const np = d.player({ soundcloudUsage: () => usage });
        await np.ready();
        const midnight = Date.parse('2026-10-29T00:00:00Z');
        assert.deepEqual(np.pauses(), [{ service: 'SoundCloud', until: midnight }]);
        const lines = footLines(np.pauses(), 3);
        assert.equal(lines.length, 2);
        assert.match(lines[0], /SoundCloud/);
        // SoundCloud's own pause: the time it gave.
        const until = d.w.now() + 30 * 60000;
        usage = { search: 0, blocked: true, blockedUntil: until };
        assert.deepEqual(np.pauses(), [{ service: 'SoundCloud', until }]);
        usage = { search: 0, blocked: false };
        for (const s of songs) await np.resolve(d.library.namedTrack({ title: s.title, artist: s.artist, durationMs: s.ms }).id);
        assert.deepEqual(np.pauses(), [{ service: 'YouTube', until: midnight }]);
    });

    await test('named play: a ghost nobody armed never reaches a paid search', async () => {
        const fresh = { title: 'En Cache', artist: 'Tube' };
        const cache = { [songKey(fresh)]: { at: Date.now(), q: 'Tube En Cache', videos: [{ videoId: 'cccccccccc1', title: 'En Cache', channel: 'Tube - Topic', durationMs: 200000, thumb: '' }] } };
        const d = await device({ spotify: [S('Au Catalogue', 'Spot Artiste')], soundcloud: [S('Nuage', 'Nuée')], youtube: [S('Vidéo Seule', 'Tube'), S('Vidéo Deux', 'Tube')], nas: [S('Sur Le Disque', 'Nas Artiste')] }, { youtubeCache: cache });
        const { library, w } = d;
        const ghosts = [['Au Catalogue', 'Spot Artiste'], ['Nuage', 'Nuée'], ['Vidéo Seule', 'Tube']].map(([title, artist]) => library.namedTrack({ title, artist, durationMs: 200000 }));
        const paid = () => [w.count('spotify'), w.count('soundcloud'), w.count('youtube')];
        // As fallback.js asks when the player gets to it (no discover-play yet).
        for (const g of ghosts) assert.equal(await library.resolveFallback(g.id), null);
        assert.deepEqual(paid(), [0, 0, 0]);
        // With discover-play's caps in place: the same.
        const np = d.player();
        for (const g of ghosts) assert.equal(await library.resolveFallback(g.id), null, g.title);
        assert.equal((await library.findHomes(ghosts.map((g) => g.id), { youtube: true })).found.length, 0);
        assert.equal(await np.resolve(ghosts[0].id, { armed: false }), null);
        assert.deepEqual(paid(), [0, 0, 0], 'no Spotify, SoundCloud nor YouTube search');
        // What costs nothing still serves: his servers, YouTube's cache.
        const nas = library.namedTrack({ title: 'Sur Le Disque', artist: 'Nas Artiste' });
        assert.equal((await library.resolveFallback(nas.id)).source, 'sub');
        const inCache = library.namedTrack({ ...fresh, durationMs: 200000 });
        assert.equal((await library.resolveFallback(inCache.id)).source, 'youtube');
        assert.deepEqual(paid(), [0, 0, 0]);
        // Armed (a click), the same ghost goes on.
        assert.equal(library.isArmed(ghosts[1].id), false);
        assert.equal((await np.resolve(ghosts[1].id)).service, 'soundcloud');
        assert.equal(library.isArmed(ghosts[1].id), true);
        assert.deepEqual(paid(), [1, 1, 0]);
        // The player's error asks first (unarmed), the click comes while it
        // runs: the one search goes on to the paid steps, for both.
        const late = library.namedTrack({ title: 'Vidéo Deux', artist: 'Tube', durationMs: 200000 });
        const byError = library.resolveFallback(late.id);
        const byClick = np.resolve(late.id);
        const [a, b] = await Promise.all([byError, byClick]);
        assert.equal(a && a.source, 'youtube');
        assert.equal(b && b.id, a.id);
        assert.deepEqual(paid(), [2, 2, 1], 'searched once');
    });

    await test('named play: Spotify and YouTube caps, the day after, through the library’s gate', async () => {
        let resolver = null;
        const lib = { setNamedResolver: (r) => { resolver = r; }, getTrackSync: () => null, offlineNow: false };
        let clock = Date.parse('2026-10-28T09:00:00Z');
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:gate' });
        const np = createNamedPlayer({ library: lib, platform: { mobile: false }, db, now: () => clock, wait: async (ms) => { clock += ms; } });
        const t = { id: 'named:x', title: 'X', artist: 'Y' };
        const start = clock;
        const got = [];
        for (let i = 0; i < 31; i++) got.push(await resolver.take('spotify', t));
        assert.equal(got.filter(Boolean).length, DISCOVER_CAPS.spotify);
        assert.equal(got[30], false);
        assert.equal(clock - start, 29 * 2000, 'one every 2 s');
        for (let i = 0; i < 10; i++) assert.equal(await resolver.take('youtube', t), true);
        assert.equal(await resolver.take('youtube', t), false);
        assert.deepEqual(np.limits(), { sc: false, spotify: true, youtube: true });
        clock += 86400000;
        assert.equal(await resolver.take('youtube', t), true, 'a new day');
        assert.equal(np.spent().youtube, 1);
        lib.offlineNow = true;
        assert.equal(await resolver.take('youtube', t), false, 'nothing offline');
        // The phones: never.
        let phoneGate = null;
        createNamedPlayer({ library: { setNamedResolver: (r) => { phoneGate = r; }, offlineNow: false }, platform: { mobile: true, os: 'ios' }, now: () => clock });
        assert.equal(await phoneGate.take('spotify', t), false);
        assert.equal(await phoneGate.take('youtube', t), false);
    });

    await test('named play: the preparer, one ahead, a second after 20 s, a miss taken out of the list', async () => {
        const ghost = (id) => ({ id, title: id, artist: 'A', source: 'ghost', access: 'elsewhere' });
        function fakeLibrary(results, { youtubeOn = false } = {}) {
            const tracks = new Map();
            const alt = new Map();
            const calls = [];
            const lib = {
                offlineNow: false, youtubeOn, fallbackOn: true, soundcloudServer: null,
                getTrackSync: (id) => tracks.get(id) || null,
                activeAlternative: (t) => alt.get(t.id) || null,
                isPlayable: (t) => t.source !== 'ghost',
                readyState: (t) => (t.source !== 'ghost' ? 'own' : alt.has(t.id) ? 'sc' : 'search'),
                armNamed: (id) => id,
                setNamedResolver() {},
                async resolveFallback(id, o) {
                    calls.push([id, o.youtube]);
                    const r = results[id];
                    if (r === 'ok' || (r === 'yt' && o.youtube)) { const a = { id: 'sub:sc:' + id, service: 'soundcloud' }; alt.set(id, a); return a; }
                    return null;
                },
            };
            return { lib, tracks, calls };
        }
        function fakePlayer(ids, key) {
            let items = [...ids];
            let pos = 0;
            let time = 0;
            const subs = new Set();
            const replaced = [];
            const state = () => ({ source: 'tracks', track: items[pos], time, playing: true, from: 'ctx', ctx: { key, run: 1 } });
            const notify = () => { for (const f of [...subs]) f(state()); };
            return {
                state, queue: () => ({ now: items[pos], next: items.slice(pos + 1), user: [] }),
                on: (fn) => { subs.add(fn); return () => subs.delete(fn); },
                replaceUpcoming(drop) { replaced.push(...drop); const n = items.length; items = items.filter((id, i) => i <= pos || !drop.includes(id)); notify(); return { removed: n - items.length, added: 0 }; },
                at(s) { time = s; notify(); },
                next() { pos++; time = 0; notify(); },
                replaced, get items() { return items; },
            };
        }
        const ids = ['local:own', 'named:g1', 'named:g2', 'named:g3', 'named:g4', 'named:g5'];
        const { lib, tracks, calls } = fakeLibrary({ 'named:g1': 'ok', 'named:g2': 'ok', 'named:g3': 'none', 'named:g4': 'ok', 'named:g5': 'ok' });
        tracks.set('local:own', { id: 'local:own', title: 'own', artist: 'A', source: 'local' });
        for (const id of ids.slice(1)) tracks.set(id, ghost(id));
        const np = createNamedPlayer({ library: lib, platform: {}, now: () => 0 });
        const dropped = [];
        np.onChange((what, x) => { if (what === 'dropped') dropped.push(x.id); });
        const p = fakePlayer(ids, 'discover:seed1:lastfm');
        const stop = np.prepare(p, { isMine: (ctx) => String(ctx.key).startsWith('discover:') });
        await settle();
        assert.deepEqual(calls.map((c) => c[0]), ['named:g1'], 'one ahead, at once');
        p.at(12);
        await settle();
        assert.equal(calls.length, 1, 'skipping fast spends little');
        p.at(20);
        await settle();
        assert.deepEqual(calls.map((c) => c[0]), ['named:g1', 'named:g2'], 'the second after 20 s');
        p.at(45);
        await settle();
        assert.equal(calls.length, 2, 'once per song');
        p.next(); // g1 plays, g2 is ready
        await settle();
        assert.equal(calls.length, 2);
        p.at(21);
        await settle();
        // g3 found nowhere: out of the list before the player gets to it, g4 looked at in its place.
        assert.deepEqual(calls.map((c) => c[0]), ['named:g1', 'named:g2', 'named:g3', 'named:g4']);
        assert.deepEqual(p.replaced, ['named:g3']);
        assert.deepEqual(dropped, ['named:g3']);
        assert.deepEqual(p.items, ['local:own', 'named:g1', 'named:g2', 'named:g4', 'named:g5']);
        assert.equal(np.state('named:g3'), 'missing');
        stop();
        p.next();
        p.at(30);
        await settle();
        assert.equal(calls.length, 4, 'stopped');

        // Another context (an album): left alone.
        const other = fakePlayer(['local:own', 'named:g5'], 'album:x');
        np.prepare(other, { isMine: (ctx) => String(ctx.key).startsWith('discover:') });
        other.at(30);
        await settle();
        assert.equal(calls.length, 4);

        // YouTube on: the second ahead goes without it (the next one only may
        // cost a YouTube search), and is not taken out for that: it gets its
        // YouTube search once it is the next one.
        const y = fakeLibrary({ 'named:y1': 'ok', 'named:y2': 'yt' }, { youtubeOn: true });
        y.tracks.set('local:own', { id: 'local:own', title: 'own', artist: 'A', source: 'local' });
        for (const id of ['named:y1', 'named:y2']) y.tracks.set(id, ghost(id));
        const ny = createNamedPlayer({ library: y.lib, platform: {}, now: () => 0 });
        const py = fakePlayer(['local:own', 'named:y1', 'named:y2'], 'discover:s:deezer');
        ny.prepare(py, { isMine: () => true });
        await settle();
        py.at(20);
        await settle();
        assert.deepEqual(y.calls, [['named:y1', true], ['named:y2', false]]);
        assert.deepEqual(py.replaced, [], 'kept for YouTube');
        py.next();
        await settle();
        assert.deepEqual(y.calls.at(-1), ['named:y2', true]);
        assert.equal(y.lib.activeAlternative({ id: 'named:y2' }).service, 'soundcloud');
        assert.deepEqual(py.replaced, []);
    });
}
