// Home's « récents » grid (src/app/recent-contexts.js), with two fake
// devices that reach the same Jellyfin under their own server ids: what one
// starts (an album, a playlist of the server, a mix, a song) is noted once,
// latest first, and the other finds it again as its own. Run by
// scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createRecentContexts } from '../src/app/recent-contexts.js';

// A device: its server id for the shared source « src:jf ».
function device(serverId) {
    const sub = (rest) => `sub:${serverId}:${rest}`;
    // An album and a server's playlist have ids of their own (library.js subAlbumId, serverPlaylistId).
    const album = 'album:' + sub('al1');
    const playlist = `splaylist:${serverId}:pl9`;
    const albums = new Map([[album, { id: album, title: 'Discovery', artist: 'Daft Punk', cover: 'https://jf.example/al1.jpg' }]]);
    const serverPlaylists = new Map([[playlist, { id: playlist, title: 'electronic', cover: 'https://jf.example/pl9.jpg' }]]);
    return {
        sub, album, playlist,
        library: {
            portableRef: (id) => (String(id).startsWith(`sub:${serverId}:`) ? 'src:jf:' + String(id).slice(`sub:${serverId}:`.length) : null),
            idFromRef: (ref) => (String(ref).startsWith('src:jf:') ? sub(String(ref).slice(7)) : null),
            albumById: (id) => albums.get(id) || null,
            playlistById: (id) => (id === 'p42' ? { id, title: 'Ma playlist' } : null),
            serverPlaylistById: (id) => serverPlaylists.get(id) || null,
        },
    };
}

function sharedDb() {
    const store = new Map();
    return { settings: { get: async (k, d) => (store.has(k) ? structuredClone(store.get(k)) : d), set: async (k, v) => { store.set(k, structuredClone(v)); } } };
}

// A device with the real library, and a music server that has one album and one playlist. The server's id is its own.
async function realDevice(serverId) {
    const m = new Map();
    const storage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
    const db = createLocalDb({ storage, storageKey: 'kaona:recent-' + serverId });
    await db.servers.add({ id: serverId, kind: 'subsonic', name: 'Maison', url: 'https://media.example', username: 'essai', token: 't', salt: 's' });
    const song = { id: 't1', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', albumId: 'al1', duration: 200 };
    const answers = {
        getAlbumList2: { albumList2: { album: [{ id: 'al1', name: 'Aurore', artist: 'Lumière Test', songCount: 1, duration: 200 }] } },
        getAlbum: { album: { id: 'al1', name: 'Aurore', artist: 'Lumière Test', song: [song] } },
        getPlaylists: { playlists: { playlist: [{ id: 'pl9', name: 'Soirée', songCount: 1 }] } },
        getPlaylist: { playlist: { id: 'pl9', name: 'Soirée', entry: [song] } },
    };
    const fetchImpl = async (url) => {
        const method = new URL(String(url)).pathname.replace(/^\/rest\//, '').replace(/\.view$/, '');
        // Every page of the albums after the first is empty.
        const later = method === 'getAlbumList2' && Number(new URL(String(url)).searchParams.get('offset')) > 0;
        const body = { 'subsonic-response': { status: 'ok', version: '1.16.1', ...(later ? { albumList2: {} } : answers[method]) } };
        return { ok: true, status: 200, headers: new Map(), json: async () => body, text: async () => JSON.stringify(body) };
    };
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
    const library = createLibrary({ db, platform, kaona: { isSignedIn: () => false, me: () => null, features: () => ({}), on: () => () => {} } });
    await library.load();
    await library.refreshServers();
    return { library, album: library.albums()[0], playlist: library.serverPlaylists()[0] };
}

export async function recentTests(test) {
    await test('home « récents »: an album and a playlist of a server, with the library’s own ids, are found on another device', async () => {
        const pc = await realDevice('pc1');
        const phone = await realDevice('ph7');
        assert.equal(pc.album.id, 'album:sub:pc1:al1');
        assert.equal(pc.playlist.id, 'splaylist:pc1:pl9');
        const db = sharedDb();
        const rPc = createRecentContexts({ library: pc.library, db });
        const rPhone = createRecentContexts({ library: phone.library, db });
        const [track] = await pc.library.albumTracks(pc.album.id);
        const state = (key) => ({ track: track.id, playing: true, ctx: { key, title: 'Contexte' }, trackData: track });
        await rPc.note(state('album:' + pc.album.id));
        await rPc.note(state('playlist:' + pc.playlist.id));
        const list = await rPhone.list();
        assert.deepEqual(list.map((e) => [e.kind, e.title]), [['server-playlist', 'Soirée'], ['album', 'Aurore']], 'what was started, not its song alone');
        assert.ok(!JSON.stringify(list).includes('pc1'), 'no id of the PC in what travels');
        assert.deepEqual(list.map((e) => rPhone.resolve(e)), [
            { route: '/server-playlist/' + encodeURIComponent(phone.playlist.id) },
            { route: '/album/' + encodeURIComponent(phone.album.id) },
        ]);
    });

    await test('home « récents »: albums, playlists, mixes and songs, shared by the devices', async () => {
        const pc = device('pc1');
        const phone = device('ph7');
        const db = sharedDb(); // the account's copy of home:recent, as settings-sync carries it
        const rPc = createRecentContexts({ library: pc.library, db });
        const rPhone = createRecentContexts({ library: phone.library, db });
        const state = (track, key, title, playing = true) => ({ track, playing, ctx: { key, title }, trackData: { title: 'Titre', artist: 'Artiste', cover: 'https://jf.example/t.jpg' } });

        await rPc.note(state(pc.sub('t1'), 'album:' + pc.album, 'Discovery'));
        await rPc.note(state(pc.sub('t2'), 'album:' + pc.album, 'Discovery'));
        await rPc.note(state(pc.sub('t3'), 'playlist:' + pc.playlist, 'electronic'));
        await rPc.note(state(pc.sub('t4'), 'playlist:p42', 'Ma playlist'));
        await rPc.note(state(pc.sub('t5'), 'mix:daily', 'Mix du jour'));
        await rPc.note(state(pc.sub('t6'), 'search:daft', 'Recherche'));
        await rPc.note(state(pc.sub('t7'), 'album:' + pc.album, 'Discovery', false));
        await rPc.note(state('local:C:/a.flac', 'search:x', 'Recherche'));

        const list = await rPhone.list();
        assert.deepEqual(list.map((e) => e.kind), ['track', 'mix', 'playlist', 'server-playlist', 'album'], 'latest first, the album once, a paused start and a file of the PC not noted');
        assert.equal(list[4].title, 'Discovery');
        assert.ok(list.every((e) => !JSON.stringify(e).includes('pc1')), 'no id of the PC in what travels');

        const routes = list.map((e) => rPhone.resolve(e));
        assert.deepEqual(routes[4], { route: '/album/' + encodeURIComponent(phone.album) }, 'the album, as the phone knows it');
        assert.deepEqual(routes[3], { route: '/server-playlist/' + encodeURIComponent(phone.playlist) });
        assert.deepEqual(routes[2], { route: '/playlist/p42' });
        assert.deepEqual(routes[1], { route: '/mix/daily' });
        assert.deepEqual(routes[0], { trackId: phone.sub('t6') }, 'the song played from a search');

        // Played again: back on top, still once.
        await rPhone.note(state(phone.sub('t9'), 'album:' + phone.album, 'Discovery'));
        const again = await rPc.list();
        assert.equal(again[0].kind, 'album');
        assert.equal(again.filter((e) => e.kind === 'album').length, 1);
    });
}

export async function scrobbleCleanTests(test) {
    const { cleanForScrobble: c } = await import('../src/app/scrobble-clean.js');
    await test('scrobbles: SoundCloud titles as Last.fm knows the songs, other sources untouched', async () => {
        const sc = (artist, title, uploader = artist) => c({ artist, title, service: 'soundcloud', uploader });
        assert.deepEqual(sc('QUIET BISON', 'QUIET BISON - Goblin [FREE DL]'), { artist: 'QUIET BISON', title: 'Goblin', album: '' });
        assert.deepEqual(sc('Thissongissick.com', 'Dzeko & Torres - 2014 In 10 Minutes'), { artist: 'Dzeko & Torres', title: '2014 In 10 Minutes', album: '' }, 'a channel posting someone else');
        assert.equal(sc('k?d', 'Justice - We Are Your Friends (k?d Remix)').title, 'We Are Your Friends (k?d Remix)', 'a remix keeps its name');
        assert.equal(sc('Gavrosh', 'Flume - Never Be Like You (Gavrosh remix) [FREE DL]').artist, 'Flume');
        assert.deepEqual(sc('Lofi Label', 'Artist X - Night Drive | FREE DOWNLOAD'), { artist: 'Artist X', title: 'Night Drive', album: '' });
        assert.equal(sc('Sorrow', 'Acedia - Original Mix').title, 'Acedia');
        assert.equal(sc('ODESZA', 'Higher Ground (feat. Naomi Wild)').title, 'Higher Ground (feat. Naomi Wild)', 'a feat. stays');
        assert.deepEqual(c({ artist: 'Burial', title: 'Archangel [FREE DL]', service: '' }), { artist: 'Burial', title: 'Archangel [FREE DL]', album: '' }, 'not SoundCloud: untouched');
    });
}
