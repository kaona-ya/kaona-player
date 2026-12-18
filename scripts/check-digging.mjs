// Digging (his MyDiscover in Kaona's side bar): the saved albums, one
// request to a fake api.spotify.com at most once an hour and none during the
// quota pause; the playlists from the Spotify folder already loaded; the
// routes read as what the page is asked to open. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { setServices } from '../src/config/services.js';

// The page's address is the build's configuration: the tests give their own.
setServices({ mydiscover: 'https://www.example.com/mydiscover' });
import { createSpotify, resetSpotifyPause, spotifyBlocked } from '../src/sources/spotify.js';
import { diggingAlbums, diggingPlaylists, refreshDiggingAlbums, diggingSelectOf, resetDigging, diggingKaonaPlaylists, diggingKaonaPath } from '../src/app/digging.js';
import { createDiggingKaona, createTwinCache, buildRows, knownRow, encodePick, fromBase64Url, toBase64Url, coverHash, twinKey, MAX_SONGS, MAX_DATA, tilesData, coverToken } from '../src/app/digging-kaona.js';

const API = 'https://spotify.test/v1';
const json = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k] ?? null }, text: async () => JSON.stringify(body), json: async () => body });
const saved = (id, name, artist) => ({ added_at: '2026-10-01T00:00:00Z', album: {
    id, name, artists: [{ name: artist }, { name: 'Invité' }],
    images: [{ url: `https://i.scdn.co/640/${id}`, width: 640 }, { url: `https://i.scdn.co/300/${id}`, width: 300 }, { url: `https://i.scdn.co/64/${id}`, width: 64 }],
    tracks: { items: [] },
} });

function fakeSpotify(answer) {
    const sp = { calls: [] };
    sp.fetchImpl = async (url) => {
        const u = new URL(url);
        sp.calls.push(u.pathname + u.search);
        return answer(u);
    };
    sp.client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: API }), fetchImpl: sp.fetchImpl });
    return sp;
}
const libraryOf = (client, extra = {}) => ({ spotifyServer: { id: 7 }, clientOf: (id) => (id === 7 ? client : null), offlineNow: false, ...extra });

export async function diggingTests(test) {
    await test('digging: the saved albums are one /me/albums request, the first 50, smallest cover', async () => {
        resetSpotifyPause();
        const sp = fakeSpotify((u) => (u.pathname === '/v1/me/albums' ? json(200, { items: [saved('4aawyAB9vmqN3uQ7FjRGTy', 'Global Warming', 'Pitbull'), { album: null }], next: `${API}/me/albums?offset=50&limit=50` }) : json(404, {})));
        const list = await sp.client.savedAlbums();
        assert.deepEqual(sp.calls, ['/v1/me/albums?limit=50'], 'one request, the next page not followed');
        assert.deepEqual(list, [{ id: '4aawyAB9vmqN3uQ7FjRGTy', name: 'Global Warming', artist: 'Pitbull', cover: 'https://i.scdn.co/64/4aawyAB9vmqN3uQ7FjRGTy' }]);
    });

    await test('digging: albums asked again only after an hour, a failure waits too, nothing during the pause', async () => {
        resetSpotifyPause();
        resetDigging();
        let fail = false;
        const sp = fakeSpotify(() => (fail ? json(500, {}) : json(200, { items: [saved('1ATL5GLyefJaxhQzSPVrLX', 'Discovery', 'Daft Punk')] })));
        let changes = 0;
        const library = libraryOf(sp.client);
        const t0 = Date.now();
        assert.equal(await refreshDiggingAlbums({ library, onChange: () => changes++, now: t0 }), true);
        assert.deepEqual(diggingAlbums().map((a) => a.name), ['Discovery']);
        assert.equal(changes, 1, 'the side bar drawn again once');
        assert.equal(await refreshDiggingAlbums({ library, now: t0 + 30 * 60 * 1000 }), false, 'kept for the hour');
        assert.equal(sp.calls.length, 1);

        fail = true;
        assert.equal(await refreshDiggingAlbums({ library, now: Date.now() + 61 * 60 * 1000 }), false, 'Spotify asked, answered badly');
        assert.equal(sp.calls.length, 2);
        assert.deepEqual(diggingAlbums().map((a) => a.name), ['Discovery'], 'the list there was is kept');
        assert.equal(await refreshDiggingAlbums({ library, now: Date.now() + 62 * 60 * 1000 }), false, 'a failure waits its hour too');
        assert.equal(sp.calls.length, 2);

        // The quota pause: nothing asked, even forced.
        fail = false;
        const pausing = fakeSpotify(() => json(429, {}, { 'Retry-After': '600' }));
        await assert.rejects(pausing.client.savedAlbums(), (e) => e.quota === true);
        assert.equal(spotifyBlocked(), true);
        assert.equal(await refreshDiggingAlbums({ library, force: true }), false);
        assert.equal(sp.calls.length, 2, 'nothing sent during the pause');
        resetSpotifyPause();

        // Offline, or no Spotify source: nothing either.
        assert.equal(await refreshDiggingAlbums({ library: { ...library, offlineNow: true }, force: true }), false);
        assert.equal(await refreshDiggingAlbums({ library: { ...library, spotifyServer: null }, force: true }), false);
        assert.equal(sp.calls.length, 2);
        assert.equal(await refreshDiggingAlbums({ library, force: true }), true, 'forced, with Spotify there');
        assert.equal(sp.calls.length, 3);
        resetDigging();
    });

    await test('digging: two refreshes at once make one request', async () => {
        resetSpotifyPause();
        resetDigging();
        let release;
        const gate = new Promise((r) => { release = r; });
        const sp = fakeSpotify(async () => { await gate; return json(200, { items: [] }); });
        const library = libraryOf(sp.client);
        const a = refreshDiggingAlbums({ library });
        const b = refreshDiggingAlbums({ library });
        release();
        assert.deepEqual(await Promise.all([a, b]), [true, true]);
        assert.equal(sp.calls.length, 1);
        resetDigging();
    });

    await test('digging: the playlists are the Spotify folder, his own only, liked songs first', () => {
        const library = { playlistGroups: () => [
            { key: 'srv:7', kind: 'spotify', playlists: [
                { subId: 'liked', title: 'Titres likés', pinned: true },
                { subId: '37i9dQZF1DXcBWIGoYBM5M', title: 'Today’s Top Hits', locked: true },
                { subId: 'pl0fakePlaylist0000001', title: 'Matin' },
            ] },
            { key: 'srv:2', kind: 'jellyfin', playlists: [{ subId: 'abc', title: 'Jellyfin' }] },
        ] };
        assert.deepEqual(diggingPlaylists(library), [
            { kind: 'liked', id: '', title: 'Titres likés' },
            { kind: 'playlist', id: 'pl0fakePlaylist0000001', title: 'Matin' },
        ]);
        assert.deepEqual(diggingPlaylists({ playlistGroups: () => [] }), []);
    });

    await test('digging: a pick goes to the page once, in its first address or by embed_select; clicked again, again', async () => {
        const prev = { document: globalThis.document, window: globalThis.window, raf: globalThis.requestAnimationFrame };
        const el = () => ({ className: '', setAttribute() {}, addEventListener() {}, append() {}, isConnected: true, getBoundingClientRect: () => ({ left: 240, top: 0, width: 800, height: 600 }) });
        globalThis.document = { createElement: el };
        globalThis.window = { addEventListener() {}, removeEventListener() {} };
        globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
        try {
            const { viewMyDiscover, hideMyDiscover, reselectDigging } = await import('../src/app/mydiscover-view.js');
            const shows = [];
            const sent = [];
            let made = false;
            let pageThere = true;
            const platform = {
                embedShow: async ({ url }) => { shows.push(url); const created = !made; made = true; return created; },
                embedSelect: async (s) => { sent.push(s); return pageThere; },
                embedBounds: async () => {}, embedHide: async () => {},
            };
            const tick = () => new Promise((r) => setTimeout(r, 0));
            const open = async (select) => { viewMyDiscover({ platform, main: null, select }); await tick(); };

            await open({ kind: 'album', id: '4aawyAB9vmqN3uQ7FjRGTy' });
            assert.equal(shows[0], 'https://www.example.com/mydiscover?embed=kaona#album=4aawyAB9vmqN3uQ7FjRGTy&n=0', 'made with the pick in its address');
            assert.deepEqual(sent, [], 'nothing more to send');
            await open({ kind: 'album', id: '4aawyAB9vmqN3uQ7FjRGTy' });
            await open({ kind: 'album', id: '4aawyAB9vmqN3uQ7FjRGTy' });
            assert.deepEqual(sent, [], 'drawn again (library events): nothing sent');

            await open({ kind: 'playlist', id: 'pl0fakePlaylist0000001' });
            await open({ kind: 'playlist', id: 'pl0fakePlaylist0000001' });
            assert.deepEqual(sent, [{ kind: 'playlist', id: 'pl0fakePlaylist0000001', n: 1 }]);
            reselectDigging();
            await tick();
            assert.deepEqual(sent.at(-1), { kind: 'playlist', id: 'pl0fakePlaylist0000001', n: 2 }, 'clicked again: sent again, a new n');

            // The page elsewhere (Spotify's sign-in): asked again at the next render.
            pageThere = false;
            await open({ kind: 'liked' });
            pageThere = true;
            await open({ kind: 'liked' });
            await open({ kind: 'liked' });
            assert.deepEqual(sent.slice(2), [{ kind: 'liked', id: '', n: 3 }, { kind: 'liked', id: '', n: 4 }]);

            await open(null);
            assert.deepEqual(sent.at(-1), { kind: 'home', id: '', n: 5 }, '#/digging: the page’s root');
            assert.ok(shows.slice(1).every((u) => u.startsWith('https://www.example.com/mydiscover?embed=kaona')));

            const before = sent.length;
            hideMyDiscover(platform);
            reselectDigging();
            await tick();
            assert.equal(sent.length, before, 'hidden: nothing sent');
        } finally {
            globalThis.document = prev.document;
            globalThis.window = prev.window;
            globalThis.requestAnimationFrame = prev.raf;
        }
    });

    await test('digging: for the administrator kaona-api names (isAdmin), never by a handle or an e-mail', async () => {
        const { canMyDiscover } = await import('../src/app/mydiscover-view.js');
        const desk = { embedShow: async () => {} };
        assert.equal(canMyDiscover(desk, { isAdmin: () => true }), true);
        assert.equal(canMyDiscover(desk, { isAdmin: () => false, me: () => ({ handle: 'aube', email: 'aube@example.org' }) }), false);
        assert.equal(canMyDiscover(desk, { isAdmin: () => null }), false, 'not said yet: no');
        assert.equal(canMyDiscover(desk, { me: () => ({ handle: 'aube' }) }), false, 'a client without isAdmin: no');
        assert.equal(canMyDiscover({}, { isAdmin: () => true }), false, 'no webview over the page: no');
        assert.equal(canMyDiscover(desk, null), false);
    });

    await test('digging: routes read as the page’s pick', () => {
        assert.deepEqual(diggingSelectOf(['digging', 'album', '4aawyAB9vmqN3uQ7FjRGTy']), { kind: 'album', id: '4aawyAB9vmqN3uQ7FjRGTy' });
        assert.deepEqual(diggingSelectOf(['digging', 'playlist', 'pl0fakePlaylist0000001']), { kind: 'playlist', id: 'pl0fakePlaylist0000001' });
        assert.deepEqual(diggingSelectOf(['digging', 'liked']), { kind: 'liked' });
        assert.deepEqual(diggingSelectOf(['digging']), { kind: 'home' });
        assert.deepEqual(diggingSelectOf(['mydiscover']), { kind: 'home' });
        assert.deepEqual(diggingSelectOf(['digging', 'album', "x'); alert(1)"]), { kind: 'home' }, 'a bad id is the root');
        assert.deepEqual(diggingSelectOf(['digging', 'artist', 'abc']), { kind: 'home' });
    });
    // ----- the Kaona section (26 Nov.) -----

    await test('digging: Spotify playlists, a bad id and a missing Spotify folder left out', () => {
        const library = { playlistGroups: () => [
            { key: 'srv:7', kind: 'spotify', playlists: [
                { subId: 'pl0fakePlaylist0000001', title: 'Matin' },
                { subId: "x'); alert(1)", title: 'Bad' },
                { subId: '', title: 'Empty' },
            ] },
        ] };
        assert.deepEqual(diggingPlaylists(library).map((p) => p.title), ['Matin']);
        assert.deepEqual(diggingPlaylists({ playlistGroups: () => [{ key: 'srv:2', kind: 'jellyfin', playlists: [{ subId: 'abc', title: 'J' }] }] }), []);
        assert.deepEqual(diggingPlaylists(null), []);
    });

    await test('digging: the Kaona section is the side bar’s Kaona folder, liked first, its order and names, hidden ones out', () => {
        const library = { playlists: [
            { id: 'ytc_UCabc', title: 'Chaîne · Nardwuar' },
            { id: 'p1x2', title: 'GTA 6 · Vice City' },
            { id: 'sp_pl0fakePlaylist0000001', title: 'Crépuscule' },
            { id: 'phidden', title: 'Masquée' },
            { id: 'bad id/../x', title: 'Not a route' },
        ] };
        const hidden = new Set(['pl:phidden']);
        const list = diggingKaonaPlaylists(library, hidden, 'Titres likés');
        assert.deepEqual(list, [
            { kind: 'kaona-liked', id: '', title: 'Titres likés' },
            { kind: 'kaona', id: 'ytc_UCabc', title: 'Chaîne · Nardwuar' },
            { kind: 'kaona', id: 'p1x2', title: 'GTA 6 · Vice City' },
            { kind: 'kaona', id: 'sp_pl0fakePlaylist0000001', title: 'Crépuscule' },
        ]);
        assert.deepEqual(diggingKaonaPlaylists(library, ['folder:kaona']), [], 'the folder hidden: no section');
        assert.deepEqual(diggingKaonaPlaylists({ playlists: [] }).map((p) => p.kind), ['kaona-liked'], 'no playlist yet: the liked songs still');
        // Live: the section is read from library.playlists at each render.
        library.playlists.push({ id: 'pnew', title: 'Nouvelle' });
        assert.equal(diggingKaonaPlaylists(library, hidden).at(-1).title, 'Nouvelle');
        assert.deepEqual(list.map(diggingKaonaPath), ['/digging/kaona-liked', '/digging/kaona/ytc_UCabc', '/digging/kaona/p1x2', '/digging/kaona/sp_pl0fakePlaylist0000001']);
    });

    await test('digging: Kaona routes are refs, a bad id is the root', () => {
        assert.deepEqual(diggingSelectOf(['digging', 'kaona', 'p1x2']), { kind: 'kaona-ref', ref: { kind: 'kaona', id: 'p1x2' } });
        assert.deepEqual(diggingSelectOf(['digging', 'kaona-liked']), { kind: 'kaona-ref', ref: { kind: 'kaona-liked', id: '' } });
        assert.deepEqual(diggingSelectOf(['digging', 'kaona', "p'); alert(1)"]), { kind: 'home' });
        assert.deepEqual(diggingSelectOf(['digging', 'kaona', '']), { kind: 'home' });
    });

    await test('digging: a Kaona list is base64url JSON, accents and emoji kept, nothing the script quote could break', () => {
        const rows = [['4aawyAB9vmqN3uQ7FjRGTy', 'Été 🌴 « Ça va »', 'Céline & Ömer', 'ab67616d00001e02ff9ca10b55ce82ae553c8228', 'Disque']];
        const data = encodePick('Crépuscule ✨', rows);
        assert.match(data, /^[A-Za-z0-9_-]+$/);
        assert.deepEqual(JSON.parse(fromBase64Url(data)), { v: 1, t: 'Crépuscule ✨', x: rows });
        assert.equal(fromBase64Url(toBase64Url('a'.repeat(70000))).length, 70000, 'long texts in chunks');
        assert.equal(coverHash('https://i.scdn.co/image/ab67616d00001e02ff9ca10b55ce82ae553c8228'), 'ab67616d00001e02ff9ca10b55ce82ae553c8228');
        assert.equal(coverHash('https://i.ytimg.com/vi/x/hq.jpg'), '', 'only Spotify’s covers');
        assert.equal(twinKey({ isrc: 'usrc1', title: 'x' }), 'isrc:USRC1');
        assert.equal(twinKey({ title: 'Hello (Official Video)', artist: 'Adele, X' }), 'n:adele|hello');
    });

    // A library with a Spotify source (row 7) and the songs of a Kaona playlist from several sources.
    const SP = (sid) => 'sub:7:' + sid;
    const kaonaLibrary = (extra = {}) => {
        const songs = new Map([
            [SP('1ATL5GLyefJaxhQzSPVrLX'), { id: SP('1ATL5GLyefJaxhQzSPVrLX'), title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', cover: 'https://i.scdn.co/image/ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', service: 'spotify' }],
            [SP('2LTlO3NuNVN70lp2ZbVswF'), { id: SP('2LTlO3NuNVN70lp2ZbVswF'), title: 'Gods Plan', artist: 'Drake', cover: 'https://i.scdn.co/image/ab67616d0000b273bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', service: 'spotify' }],
        ]);
        const tracks = [
            songs.get(SP('1ATL5GLyefJaxhQzSPVrLX')),
            { id: 'jf:9:abc', title: 'Gods Plan', artist: 'Drake', service: 'jellyfin' },
            { id: 'yt:AAA', title: 'Bohemian Rhapsody (Official Video)', artist: 'Queen', cover: 'https://i.ytimg.com/vi/AAA/hq.jpg', service: 'youtube' },
            { id: 'sc:1:42', title: 'Ghost Song', artist: 'Nobody', service: 'soundcloud' },
            // A channel's uploads (yt-channels.js): songs known by name, « Artist - Title » already split.
            { id: 'named:queen|bohemian rhapsody live', title: 'Bohemian Rhapsody (Live Aid 1985)', artist: 'Queen', cover: 'https://i.ytimg.com/vi/fJ9rUzIMcZQ/hqdefault.jpg', ytVideo: 'fJ9rUzIMcZQ' },
            { id: 'named:nardwuar|interview', title: 'Nardwuar vs. Somebody', artist: 'NardwuarServiette', ytVideo: 'abcdefghijk' },
            { id: 'x:gone', title: 'Gone', unavailable: true },
            { id: SP('1ATL5GLyefJaxhQzSPVrLX'), title: 'One More Time', artist: 'Daft Punk', service: 'spotify' },
        ];
        return {
            spotifyServer: { id: 7 }, offlineNow: false,
            playlists: [{ id: 'p1', title: 'Crépuscule' }],
            spotifySongId: (id) => (String(id).startsWith('sub:7:') ? String(id).slice(6) : null),
            spotifyTwin: (id) => (id === 'jf:9:abc' ? SP('2LTlO3NuNVN70lp2ZbVswF') : null),
            getTrackSync: (id) => songs.get(id) || null,
            mirrorSpotifyIdOf: () => null,
            playlistTracks: async () => tracks.slice(),
            likedEverywhereKept: () => [tracks[0], tracks[1]],
            ...extra,
        };
    };
    const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
    const settle = () => new Promise((r) => setTimeout(r, 5));

    await test('digging: a Kaona song’s Spotify version, from what Kaona knows (no request)', async () => {
        const library = kaonaLibrary();
        const cache = createTwinCache(memStore());
        assert.deepEqual(buildRows({ library, tracks: [null], cache }), { rows: [], missing: [] });
        const tracks = await library.playlistTracks();
        const r = buildRows({ library, tracks, playlistId: 'p1', cache });
        assert.deepEqual(r.rows.map((x) => x[0]), ['1ATL5GLyefJaxhQzSPVrLX', '2LTlO3NuNVN70lp2ZbVswF'], 'its own, its liked twin; each once');
        assert.deepEqual(r.rows[0], ['1ATL5GLyefJaxhQzSPVrLX', 'One More Time', 'Daft Punk', 'ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'Discovery']);
        assert.equal(r.rows[1][3], 'ab67616d0000b273bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'the twin’s own cover');
        assert.deepEqual(r.missing.map((t) => t.id), ['yt:AAA', 'sc:1:42', 'named:queen|bohemian rhapsody live', 'named:nardwuar|interview'], 'to search, the songs known by name too; the unavailable one never');
        // A Spotify copy's twin (spotify-mirror.js), then a song found before (the cache).
        const mirrored = kaonaLibrary({ mirrorSpotifyIdOf: (pl, tid) => (pl === 'sp_X' && tid === 'yt:AAA' ? '7tFiyTwD0nx5a1eklYtX2J' : null) });
        assert.deepEqual(knownRow({ library: mirrored, track: tracks[2], playlistId: 'sp_X', cache }), ['7tFiyTwD0nx5a1eklYtX2J', 'Bohemian Rhapsody (Official Video)', 'Queen', '', ''], 'no YouTube cover handed over');
        cache.put(twinKey(tracks[3]), ['3n3Ppam7vgaVa1iaRUc9Lp', 'Ghost Song', 'Nobody', '', '']);
        assert.equal(knownRow({ library, track: tracks[3], cache })[0], '3n3Ppam7vgaVa1iaRUc9Lp');
        const big = Array.from({ length: MAX_SONGS + 5 }, (_, i) => ({ id: SP('a'.repeat(21) + (i % 10)), title: 't' + i }));
        assert.equal(buildRows({ library, tracks: big, cache }).rows.length, 10, 'each Spotify song once');

        // Too long for the fragment: the last songs left out, under MAX_DATA.
        const long = Array.from({ length: MAX_SONGS }, (_, i) => ({ id: SP(String(i).padStart(22, 'b')), title: '夜'.repeat(200), artist: '雨'.repeat(200), album: '星'.repeat(200) }));
        const k = createDiggingKaona({ library: kaonaLibrary({ clientOf: () => null, playlistTracks: async () => long }), cache: createTwinCache(memStore()), onPick: () => {} });
        k.open({ kind: 'kaona', id: 'p1' });
        await settle();
        assert.ok(k.pick.id.length <= MAX_DATA && k.pick.found > 0 && k.pick.found < MAX_SONGS, k.pick.id.length + ' / ' + k.pick.found);
        assert.equal(k.pick.total, MAX_SONGS);
    });

    // A fake Spotify catalogue: Queen is found, the rest not; every request counted.
    const catalogue = (opts = {}) => fakeSpotify((u) => {
        if (opts.pause) return json(429, {}, { 'Retry-After': '600' });
        if (u.pathname !== '/v1/search') return json(404, {});
        const q = u.searchParams.get('q') || '';
        const items = /Bohemian Rhapsody|Under Pressure/.test(q) ? (/Under Pressure/.test(q) ? [{ id: '2PgDT2dIsWKY6UZqNVxIb6', name: 'Under Pressure', artists: [{ name: 'Queen' }, { name: 'David Bowie' }], album: { name: 'Hot Space', images: [] }, duration_ms: 248000 }] : [{ id: '7tFiyTwD0nx5a1eklYtX2J', name: 'Bohemian Rhapsody', artists: [{ name: 'Queen' }], album: { name: 'A Night at the Opera', images: [{ url: 'https://i.scdn.co/image/ab67616d0000b273cccccccccccccccccccccccccccccccccccccccc' }] }, duration_ms: 354000 }]) : [];
        return json(200, { tracks: { items } });
    });

    await test('digging: a Kaona playlist opened: its list sent, the others searched one at a time, spaced, kept', async () => {
        resetSpotifyPause();
        const sp = catalogue();
        const library = kaonaLibrary({ clientOf: (id) => (id === 7 ? sp.client : null) });
        const store = memStore();
        const picks = [];
        const waits = [];
        let T = 1e6;
        const clock = () => T;
        const wait = async (ms) => { waits.push(ms); T += ms; };
        const k = createDiggingKaona({ library, cache: createTwinCache(store), onPick: (p) => picks.push(p), wait, clock, gapMs: 1500, debounceMs: 0 });
        assert.deepEqual(k.open({ kind: 'kaona', id: 'p1' }), { kind: 'kaona', pending: true }, 'pending while read');
        await settle();
        await k.idle();
        assert.equal(picks.length, 2, 'the known songs at once, then with what was found');
        const first = JSON.parse(fromBase64Url(picks[0].id));
        assert.equal(first.t, 'Crépuscule');
        assert.deepEqual(first.x.map((x) => x[0]), ['1ATL5GLyefJaxhQzSPVrLX', '2LTlO3NuNVN70lp2ZbVswF']);
        const second = JSON.parse(fromBase64Url(picks[1].id));
        assert.deepEqual(second.x.map((x) => x[0]), ['1ATL5GLyefJaxhQzSPVrLX', '2LTlO3NuNVN70lp2ZbVswF', '7tFiyTwD0nx5a1eklYtX2J'], 'in the playlist’s order');
        assert.equal(second.x[2][3], 'ab67616d0000b273cccccccccccccccccccccccccccccccccccccccc');
        assert.deepEqual({ found: picks[1].found, total: picks[1].total }, { found: 3, total: 6 }, 'counted once each, the unavailable one out');
        // The video, Ghost Song, the live upload, the interview: one search each (no ISRC), one at a time, 1.5 s
        // apart; only the video is found (« Official Video » is noise, « Live Aid 1985 » is another version).
        assert.equal(sp.calls.length, 4, sp.calls.join(' '));
        assert.ok(sp.calls.every((c) => c.startsWith('/v1/search?')));
        assert.deepEqual(waits, [1500, 1500, 1500]);
        assert.deepEqual(k.open({ kind: 'kaona', id: 'p1' }), picks[1], 'drawn again: the same pick, nothing made again');

        // Opened again later: the answers kept on the device, nothing asked.
        const again = [];
        const k2 = createDiggingKaona({ library, cache: createTwinCache(store), onPick: (p) => again.push(p), wait: async () => {}, debounceMs: 0 });
        k2.open({ kind: 'kaona', id: 'p1' });
        await settle();
        await k2.idle();
        assert.equal(again.length, 1);
        assert.equal(again[0].sig, picks[1].sig);
        assert.equal(sp.calls.length, 4, 'found and not found both kept');

        // Two playlists clicked one after the other: their searches stay spaced too.
        const sp2 = catalogue();
        const lib2 = kaonaLibrary({ clientOf: () => sp2.client, playlistTracks: async () => [{ id: 'yt:N', title: 'Unknown one', artist: 'Nobody' }] });
        const w2 = [];
        const k3 = createDiggingKaona({ library: lib2, cache: createTwinCache(memStore()), wait: async (ms) => { w2.push(ms); T += ms; }, clock, gapMs: 1500, debounceMs: 0 });
        k3.open({ kind: 'kaona', id: 'p1' });
        await settle();
        await k3.idle();
        k3.close();
        lib2.playlistTracks = async () => [{ id: 'yt:M', title: 'Another one', artist: 'Nobody' }];
        k3.open({ kind: 'kaona', id: 'p1' });
        await settle();
        await k3.idle();
        assert.equal(sp2.calls.length, 2);
        assert.deepEqual(w2, [1500], 'the second opening waits for the first one’s search');
    });

    await test('digging: searches stop at the cap, in the quota pause, when another list opens', async () => {
        resetSpotifyPause();
        const sp = catalogue();
        const many = Array.from({ length: 50 }, (_, i) => ({ id: 'yt:' + i, title: 'Song number ' + i, artist: 'Band ' + i, service: 'youtube' }));
        const library = kaonaLibrary({ clientOf: () => sp.client, playlistTracks: async () => many.slice() });
        const k = createDiggingKaona({ library, cache: createTwinCache(memStore()), wait: async () => {}, maxLookups: 30, debounceMs: 0 });
        k.open({ kind: 'kaona', id: 'p1' });
        await settle();
        await k.idle();
        assert.equal(sp.calls.length, 30, 'at most 30 searches an opening');
        // A library change: the list made again, the new songs searched within what is left (nothing).
        k.changed('playlists', { id: 'p1' });
        await settle();
        await k.idle();
        assert.equal(sp.calls.length, 30, 'the cap holds across changes');

        // The pause: nothing asked.
        const pausing = catalogue({ pause: true });
        await assert.rejects(pausing.client.catalogSearch('x'));
        assert.equal(spotifyBlocked(), true);
        const k2 = createDiggingKaona({ library, cache: createTwinCache(memStore()), wait: async () => {}, debounceMs: 0 });
        k2.open({ kind: 'kaona', id: 'p1' });
        await settle();
        await k2.idle();
        assert.equal(sp.calls.length, 30, 'nothing during the pause');
        resetSpotifyPause();

        // Digging left (or another list opened): the searches stop at their next step.
        let release;
        const gate = new Promise((r) => { release = r; });
        const slow = fakeSpotify(async () => { await gate; return json(200, { tracks: { items: [] } }); });
        const k3 = createDiggingKaona({ library: { ...library, clientOf: () => slow.client }, cache: createTwinCache(memStore()), wait: async () => {}, debounceMs: 0 });
        k3.open({ kind: 'kaona', id: 'p1' });
        await settle();
        k3.close();
        release();
        await k3.idle();
        assert.equal(slow.calls.length, 1, 'one request was under way, no other');
        assert.equal(k3.current, null);
    });

    await test('digging: a channel’s upload (a song known by name) found at Spotify by its title and artist', async () => {
        resetSpotifyPause();
        const sp = catalogue();
        const upload = { id: 'named:queen|under pressure', title: 'Under Pressure', artist: 'Queen & David Bowie', cover: 'https://i.ytimg.com/vi/a01QQZyl-_I/hqdefault.jpg', ytVideo: 'a01QQZyl-_I' };
        const library = kaonaLibrary({ clientOf: () => sp.client, playlistTracks: async () => [upload], playlists: [{ id: 'ytc_UCqueen', title: 'Chaîne · Queen Official' }] });
        const picks = [];
        const k = createDiggingKaona({ library, cache: createTwinCache(memStore()), onPick: (p) => picks.push(p), wait: async () => {}, debounceMs: 0 });
        k.open({ kind: 'kaona', id: 'ytc_UCqueen' });
        await settle();
        await k.idle();
        assert.equal(sp.calls.length, 1);
        assert.match(decodeURIComponent(sp.calls[0]).replace(/[+]/g, " "), /track:Under Pressure artist:queen/i);
        const got = JSON.parse(fromBase64Url(picks.at(-1).id));
        assert.equal(got.t, 'Chaîne · Queen Official');
        assert.deepEqual(got.x.map((x) => x[0]), ['2PgDT2dIsWKY6UZqNVxIb6']);
        assert.deepEqual({ found: picks.at(-1).found, total: picks.at(-1).total }, { found: 1, total: 1 });
    });

    await test('digging: Kaona’s liked songs, and a playlist edited: sent again only when the list differs', async () => {
        resetSpotifyPause();
        const library = kaonaLibrary({ clientOf: () => null });
        const picks = [];
        const k = createDiggingKaona({ library, cache: createTwinCache(memStore()), onPick: (p) => picks.push(p), likedTitle: () => 'Liked songs', debounceMs: 0 });
        k.open({ kind: 'kaona-liked' });
        await settle();
        assert.equal(JSON.parse(fromBase64Url(picks[0].id)).t, 'Liked songs');
        assert.equal(picks[0].found, 2);
        k.changed('likes', { id: 'x' });
        await settle();
        assert.equal(picks.length, 1, 'the same list: not sent again');
        library.likedEverywhereKept = () => [library.getTrackSync(SP('2LTlO3NuNVN70lp2ZbVswF'))];
        k.changed('likes', { id: 'x' });
        await settle();
        assert.equal(picks.length, 2, 'a heart taken off: the new list');
        assert.equal(picks[1].found, 1);
        k.open({ kind: 'kaona', id: 'p1' });
        await settle();
        assert.equal(picks.length, 3, 'a playlist opened: its list');
        k.changed('playlists', { id: 'other' });
        k.changed('likes', { id: 'x' });
        await settle();
        assert.equal(picks.length, 3, 'another playlist’s change, a heart: nothing');
    });

    await test('digging: a Kaona pick goes to the page as kaona=<data>, not while pending, again when it changed', async () => {
        const prev = { document: globalThis.document, window: globalThis.window, raf: globalThis.requestAnimationFrame };
        const el = () => ({ className: '', setAttribute() {}, addEventListener() {}, append() {}, isConnected: true, getBoundingClientRect: () => ({ left: 240, top: 0, width: 800, height: 600 }) });
        globalThis.document = { createElement: el };
        globalThis.window = { addEventListener() {}, removeEventListener() {} };
        globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
        try {
            const { viewMyDiscover, hideMyDiscover, pickDigging } = await import('../src/app/mydiscover-view.js');
            const shows = [];
            const sent = [];
            const platform = {
                embedShow: async ({ url }) => { shows.push(url); return false; },
                embedSelect: async (s) => { sent.push(s); return true; },
                embedBounds: async () => {}, embedHide: async () => {},
            };
            const tick = () => new Promise((r) => setTimeout(r, 0));
            const open = async (select) => { viewMyDiscover({ platform, main: null, select }); await tick(); };
            pickDigging();
            await open({ kind: 'kaona', pending: true });
            await open({ kind: 'kaona', pending: true });
            assert.deepEqual(sent, [], 'pending: nothing sent, not even the root');
            const a = { kind: 'kaona', id: encodePick('Crépuscule', [['1ATL5GLyefJaxhQzSPVrLX', 'a', 'b', '', '']]), sig: 's1' };
            await open(a);
            await open(a);
            assert.equal(sent.length, 1);
            assert.equal(sent[0].kind, 'kaona');
            assert.equal(sent[0].id, a.id);
            const b = { ...a, id: encodePick('Crépuscule', []), sig: 's2' };
            await open(b);
            assert.equal(sent.length, 2, 'a changed list: sent again');
            hideMyDiscover(platform);
            // Made on a ready Kaona list: it rides in the first address.
            const made = { ...platform, embedShow: async ({ url }) => { shows.push(url); return true; } };
            viewMyDiscover({ platform: made, main: null, select: a });
            await tick();
            assert.equal(shows.at(-1), 'https://www.example.com/mydiscover?embed=kaona#kaona=' + a.id + '&n=0');
            hideMyDiscover(made);
            viewMyDiscover({ platform: made, main: null, select: { kind: 'kaona', pending: true } });
            await tick();
            assert.equal(shows.at(-1), 'https://www.example.com/mydiscover?embed=kaona', 'pending: the page’s root address');
            hideMyDiscover(made);
        } finally {
            globalThis.document = prev.document;
            globalThis.window = prev.window;
            globalThis.requestAnimationFrame = prev.raf;
        }
    });
    // ----- the tiles of MyDiscover's grid (27 Nov.) -----

    await test('digging: Kaona’s playlists as tiles: liked first, the side bar’s order, public covers only', () => {
        const H = 'ab67616d0000b273aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        assert.equal(coverToken('https://i.scdn.co/image/' + H), 's' + H);
        assert.equal(coverToken('https://image-cdn-ak.spotifycdn.com/image/' + H), 'c' + H);
        assert.equal(coverToken('https://mosaic.scdn.co/640/' + H + H), 'm' + H + H);
        assert.equal(coverToken('https://i.ytimg.com/vi/a01QQZyl-_I/hqdefault.jpg'), 'ya01QQZyl-_I');
        assert.equal(coverToken('https://jellyfin.lan/Items/1/Images/Primary?api_key=SECRET'), '', 'a server’s picture (its key) stays here');
        assert.equal(coverToken('data:image/jpeg;base64,AAAA'), '', 'a chosen picture stays here');
        assert.equal(coverToken('asset://localhost/C:/cover.jpg'), '');
        const lists = diggingKaonaPlaylists({ playlists: [
            { id: 'sp_pl0fakePlaylist0000001', title: 'Crépuscule' },
            { id: 'p1', title: 'GTA VI · Vice City' },
            { id: 'ytc_UCx', title: 'Chaîne · Nardwuar' },
            { id: 'phid', title: 'Masquée' },
        ] }, new Set(['pl:phid']), 'Titres likés');
        const t = tilesData(lists, {
            artOf: (id) => (id === 'sp_pl0fakePlaylist0000001' ? 'https://mosaic.scdn.co/640/' + H + H : id === 'p1' ? 'data:image/jpeg;base64,AAAA' : ''),
            coversOf: (id) => (id === 'p1' ? ['https://jellyfin.lan/x?api_key=K', 'https://i.ytimg.com/vi/abcdefghijk/mqdefault.jpg', 'https://i.scdn.co/image/' + H, 'https://i.scdn.co/image/' + H] : null),
            likedCovers: () => ['https://i.scdn.co/image/' + H],
        });
        assert.match(t.data, /^[A-Za-z0-9_-]+$/);
        assert.deepEqual(JSON.parse(fromBase64Url(t.data)), { v: 1, x: [
            ['liked', '', 'Titres likés', ['s' + H]],
            ['kaona', 'sp_pl0fakePlaylist0000001', 'Crépuscule', ['m' + H + H]],
            ['kaona', 'p1', 'GTA VI · Vice City', ['yabcdefghijk', 's' + H]],
            ['kaona', 'ytc_UCx', 'Chaîne · Nardwuar', []],
        ] });
        assert.equal(tilesData(lists).sig, tilesData(lists).sig, 'the same list, the same signature');
        assert.notEqual(tilesData(lists).sig, tilesData(lists.slice(0, 2)).sig, 'a playlist gone: another one');
        assert.equal(tilesData([]), null);
    });

    await test('digging: the tiles ride with the pick, go alone when they change, never twice', async () => {
        const prev = { document: globalThis.document, window: globalThis.window, raf: globalThis.requestAnimationFrame };
        const el = () => ({ className: '', setAttribute() {}, addEventListener() {}, append() {}, isConnected: true, getBoundingClientRect: () => ({ left: 240, top: 0, width: 800, height: 600 }) });
        globalThis.document = { createElement: el };
        globalThis.window = { addEventListener() {}, removeEventListener() {} };
        globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };
        try {
            const { viewMyDiscover, hideMyDiscover, pickDigging } = await import('../src/app/mydiscover-view.js');
            const shows = [];
            const sent = [];
            let made = false;
            const platform = {
                embedShow: async ({ url }) => { shows.push(url); const c = !made; made = true; return c; },
                embedSelect: async (s) => { sent.push(s); return true; },
                embedBounds: async () => {}, embedHide: async () => {},
            };
            hideMyDiscover(platform);
            const tick = () => new Promise((r) => setTimeout(r, 0));
            const A = { data: 'TILESa', sig: 'a' };
            const B = { data: 'TILESb', sig: 'b' };
            // The page made by this screen (a new module state: made === false only once in this test).
            viewMyDiscover({ platform, main: null, select: { kind: 'home' }, lists: A });
            await tick();
            assert.ok(shows.at(-1).endsWith('#lists=TILESa&n=0') || sent.some((x) => x.kind === 'lists' && x.id === 'TILESa'), 'the first tiles, in the address or sent');
            const before = sent.length;
            viewMyDiscover({ platform, main: null, select: { kind: 'home' }, lists: A });
            await tick();
            assert.equal(sent.length, before, 'drawn again, the same tiles: nothing');
            viewMyDiscover({ platform, main: null, select: { kind: 'home' }, lists: B });
            await tick();
            assert.deepEqual(sent.at(-1), { kind: 'lists', id: 'TILESb', n: sent.at(-1).n }, 'changed: sent alone');
            pickDigging();
            viewMyDiscover({ platform, main: null, select: { kind: 'kaona', id: 'PICK', sig: 'p1' }, lists: B });
            await tick();
            assert.deepEqual(sent.at(-1), { kind: 'kaona', id: 'PICK', lists: 'TILESb', n: sent.at(-1).n }, 'a pick: the tiles with it');
            const n = sent.length;
            viewMyDiscover({ platform, main: null, select: { kind: 'kaona', id: 'PICK', sig: 'p1' }, lists: B });
            await tick();
            assert.equal(sent.length, n, 'nothing new: nothing sent');
            viewMyDiscover({ platform, main: null, select: { kind: 'kaona', pending: true }, lists: A });
            await tick();
            assert.deepEqual(sent.at(-1), { kind: 'lists', id: 'TILESa', n: sent.at(-1).n }, 'a pick pending: the new tiles alone');
            hideMyDiscover(platform);
        } finally {
            globalThis.document = prev.document;
            globalThis.window = prev.window;
            globalThis.requestAnimationFrame = prev.raf;
        }
    });
}
