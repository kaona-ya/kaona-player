// Emby and Plex as sources (30 Nov. 2026): the user's own servers, kept on this
// device only. Fake servers below; run by scripts/check.mjs.
//  - Emby: the Jellyfin client under /emby, the token in X-Emby-Token and
//    api_key, a row of kind 'emby'.
//  - Plex: plex.tv's PIN (no password anywhere), the account's servers, the
//    music library read through the server's own API, a row of kind 'plex'
//    holding the token and nothing else secret.
//  - Neither is ever sent to kaona-api (its routes know no such kind).

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createLibrary } from '../src/app/library.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });

function fakeEmby() {
    const calls = [];
    const handle = async (u, init = {}) => {
        const h = init.headers || {};
        calls.push({ path: u.pathname, auth: h['X-Emby-Authorization'] || '', token: h['X-Emby-Token'] || '', body: init.body || '' });
        if (u.pathname === '/emby/System/Info/Public') return json(200, { ServerName: 'Salon', Version: '4.9.0.0', Id: 'emby-1', ProductName: 'Emby Server' });
        if (u.pathname === '/emby/Users/AuthenticateByName') {
            const b = JSON.parse(init.body);
            return b.Pw === 'good' ? json(200, { AccessToken: 'emby-token', User: { Id: 'u1', Name: b.Username } }) : json(401);
        }
        if (h['X-Emby-Token'] !== 'emby-token') return json(401);
        if (u.pathname === '/emby/Items' && u.searchParams.get('IncludeItemTypes') === 'MusicAlbum') {
            return json(200, { Items: [{ Id: 'a1', Name: 'Kind of Blue', AlbumArtist: 'Miles Davis', ProductionYear: 1959, ChildCount: 5, ImageTags: { Primary: 'x' } }], TotalRecordCount: 1 });
        }
        return json(200, { Items: [], TotalRecordCount: 0 });
    };
    return { handle, calls };
}

function fakePlex() {
    const calls = [];
    let polls = 0;
    const tv = async (u, init = {}) => {
        const h = init.headers || {};
        calls.push({ host: 'plex.tv', path: u.pathname, method: init.method || 'GET', body: init.body || '', token: h['X-Plex-Token'] || '' });
        if (u.pathname === '/api/v2/pins') return json(201, { id: 77, code: 'ABCD' });
        if (u.pathname === '/api/v2/pins/77') return json(200, { id: 77, authToken: ++polls > 1 ? 'plex-account-token' : null });
        if (h['X-Plex-Token'] !== 'plex-account-token') return json(401);
        if (u.pathname === '/api/v2/user') return json(200, { username: 'lucas-plex' });
        if (u.pathname === '/api/v2/resources') {
            return json(200, [
                { name: 'Salon', provides: 'server', clientIdentifier: 'm1', owned: true, accessToken: 'srv-token', connections: [{ uri: 'https://relay.example:443', local: false, relay: true }, { uri: 'http://192.0.2.10:32400', local: true, relay: false }, { uri: 'https://nas.example:32400', local: false, relay: false }] },
                { name: 'Chromecast', provides: 'player', clientIdentifier: 'p1', connections: [{ uri: 'http://1.2.3.4' }] },
                { name: 'Bureau', provides: 'server', clientIdentifier: 'm2', owned: true, connections: [{ uri: 'https://desk.example:32400' }] },
                { name: 'Chez un ami', provides: 'server', clientIdentifier: 'm3', owned: false, connections: [{ uri: 'https://friend.example:32400' }] },
            ]);
        }
        return json(404);
    };
    const server = async (u, init = {}) => {
        const h = init.headers || {};
        calls.push({ host: u.host, path: u.pathname, query: u.search, token: h['X-Plex-Token'] || u.searchParams.get('X-Plex-Token') || '' });
        if ((h['X-Plex-Token'] || u.searchParams.get('X-Plex-Token')) !== 'srv-token') return json(401);
        if (u.pathname === '/identity') return json(200, { MediaContainer: { machineIdentifier: 'm1' } });
        if (u.pathname === '/library/sections') return json(200, { MediaContainer: { Directory: [{ key: '3', type: 'artist', title: 'Musique' }, { key: '1', type: 'movie' }] } });
        if (u.pathname === '/library/sections/3/albums') {
            return json(200, { MediaContainer: { Metadata: [{ ratingKey: '100', title: 'Kind of Blue', parentTitle: 'Miles Davis', year: 1959, leafCount: 2, thumb: '/library/metadata/100/thumb/1', addedAt: 1700000000, Genre: [{ tag: 'Jazz' }] }] } });
        }
        if (u.pathname === '/library/metadata/100') return json(200, { MediaContainer: { Metadata: [{ ratingKey: '100', title: 'Kind of Blue', parentTitle: 'Miles Davis', year: 1959, leafCount: 2, thumb: '/t' }] } });
        if (u.pathname === '/library/metadata/100/children') {
            return json(200, { MediaContainer: { Metadata: [
                { type: 'track', ratingKey: '101', title: 'So What', grandparentTitle: 'Miles Davis', parentTitle: 'Kind of Blue', parentRatingKey: '100', index: 1, parentIndex: 1, duration: 562000, userRating: 10, Media: [{ audioCodec: 'flac', container: 'flac', bitrate: 900, audioChannels: 2, Part: [{ id: 5, key: '/library/parts/5/1/file.flac' }] }] },
                { type: 'track', ratingKey: '102', title: 'Blue in Green', grandparentTitle: 'Miles Davis', parentTitle: 'Kind of Blue', parentRatingKey: '100', index: 3, parentIndex: 1, duration: 337000, Media: [{ audioCodec: 'mp3', container: 'mp3', bitrate: 320, Part: [{ id: 6, key: '/library/parts/6/1/file.mp3' }] }] },
            ] } });
        }
        return json(200, { MediaContainer: { Metadata: [] } });
    };
    const net = async (url, init = {}) => {
        const u = new URL(url);
        if (u.host === 'plex.tv') return tv(u, init);
        if (u.host === 'nas.example:32400') return server(u, init);
        throw new TypeError('fetch failed'); // the other connections do not answer
    };
    return { net, calls };
}

async function newLibrary(fetchImpl) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:emby-plex:' + Math.random() });
    const kaona = createKaonaClient({ db });
    await kaona.load();
    await kaona.requestMagicLink('lucas@example.test'); // signed in (the demo account)
    const puts = [];
    const put = kaona.putSource.bind(kaona);
    kaona.putSource = async (s) => { puts.push(s); return put(s); };
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl };
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    return { library, puts, db, kaona };
}

export async function embyPlexTests(test) {
    await test('emby: the Jellyfin client under /emby, token in X-Emby-Token and api_key, a row of kind emby, nothing sent to the account', async () => {
        const emby = fakeEmby();
        const { library, puts } = await newLibrary(async (url, init) => {
            const u = new URL(url);
            if (u.host !== 'emby.example') throw new TypeError('fetch failed');
            return emby.handle(u, init);
        });
        const added = await library.addEmby({ name: '', url: 'emby.example', username: 'lucas', password: 'good' });
        assert.equal(added.kind, 'emby');
        assert.equal(added.name, 'Salon');
        assert.equal(added.token, 'emby-token');
        assert.ok(!JSON.stringify(added).includes('good'), 'the password is never kept');
        const auth = emby.calls.find((c) => c.path === '/emby/Users/AuthenticateByName');
        assert.match(auth.auth, /^MediaBrowser Client="Kaona"/);
        assert.ok(emby.calls.some((c) => c.path === '/emby/Items' && c.token === 'emby-token'), 'albums read with the token');
        assert.ok(library.albums().some((a) => a.title === 'Kind of Blue' || a.name === 'Kind of Blue'), 'its albums are in the library');
        assert.equal(puts.length, 0, 'an Emby row never reaches kaona-api');
        assert.match(library.serverById(added.id).url, /^https:\/\/emby\.example$/);
        await assert.rejects(() => library.addEmby({ name: '', url: 'emby.example', username: 'lucas', password: 'bad' }), /./);
    });

    await test('plex: sign in with plex.tv (a PIN, no password), choose a server, read its music, play with the token, nothing sent to the account', async () => {
        const plex = fakePlex();
        const { library, puts } = await newLibrary(plex.net);
        const run = await library.plexSignIn();
        assert.match(run.authUrl, /^https:\/\/app\.plex\.tv\/auth#\?clientID=.+&code=ABCD/);
        const r = await Promise.race([run.done, new Promise((_, no) => setTimeout(() => no(new Error('plex.tv sign-in too slow')), 8000))]);
        assert.equal(r.token, 'plex-account-token');
        assert.equal(r.user, 'lucas-plex');
        assert.deepEqual(r.servers.map((x) => x.token), ['srv-token', 'plex-account-token', ''], 'only servers, not players; the account token only for a server of his own');
        assert.deepEqual(r.servers[0].connections.map((c) => c.relay), [false, false, true], 'relay last');
        assert.equal(r.servers[0].connections[0].url, 'https://nas.example:32400', 'https first');
        // The first connections do not answer here: the one that does is kept (as the screen does).
        let added = null;
        for (const c of r.servers[0].connections) {
            try { added = await library.addPlexServer({ name: 'Salon', url: c.url, token: r.servers[0].token, user: r.user, machineId: 'm1' }); break; } catch { /* next */ }
        }
        assert.ok(added, 'a connection answered');
        assert.equal(added.kind, 'plex');
        assert.equal(added.token, 'srv-token');
        assert.equal(added.url, 'https://nas.example:32400');
        assert.equal(JSON.stringify(plex.calls).includes('password'), false, 'no password in any request');
        const album = library.albums().find((a) => a.title === 'Kind of Blue' || a.name === 'Kind of Blue');
        assert.ok(album, 'its music albums are in the library');
        assert.ok(!plex.calls.some((c) => c.path === '/library/sections/1/albums'), 'only music libraries are read');
        assert.equal(puts.length, 0, 'a Plex row never reaches kaona-api');
    });

    await test('plex client: tracks, quality, favourites, stream by the file with the token, mp3 under a cap', async () => {
        const plex = fakePlex();
        const { createPlex } = await import('../src/sources/plex.js');
        const c = createPlex({ url: 'https://nas.example:32400', token: 'srv-token', clientId: 'dev1', fetchImpl: plex.net });
        await c.ping();
        const a = await c.album('100');
        assert.equal(a.song.length, 2);
        assert.equal(a.song[0].title, 'So What');
        assert.equal(a.song[0].codec, 'FLAC');
        assert.equal(a.song[0].duration, 562);
        assert.equal(a.song[0].starred, true);
        assert.equal(a.song[1].starred, undefined);
        assert.equal(a.song[0].albumId, '100');
        const raw = new URL(c.streamUrl('101'));
        assert.equal(raw.pathname, '/library/parts/5/1/file.flac');
        assert.equal(raw.searchParams.get('X-Plex-Token'), 'srv-token');
        const capped = new URL(c.streamUrl('101', { maxBitRate: 128 }));
        assert.equal(capped.pathname, '/music/:/transcode/universal/start.mp3');
        assert.equal(capped.searchParams.get('musicBitrate'), '128');
        assert.equal(capped.searchParams.get('path'), '/library/metadata/101');
        const unknown = new URL(c.streamUrl('999'));
        assert.equal(unknown.pathname, '/music/:/transcode/universal/start.mp3', 'a song whose file is not known yet goes by the transcoder');
        assert.match(c.coverUrl('100', 300), /\/photo\/:\/transcode\?.*X-Plex-Token=srv-token/);
        await assert.rejects(() => createPlex({ url: 'https://nas.example:32400', token: 'wrong', clientId: 'd', fetchImpl: plex.net }).ping(), /./);
    });
}
