// Spotify leaving a strict account (src/app/spotify-purge.js): what the device kept of Spotify goes (caches,
// kept lists, fallback choices, hearts, listens, copies of playlists, Spotify songs of the others, its marks in
// localStorage), the rest stays; the library runs it when its Spotify source is removed for a strict account only,
// never for the administrator; a strict account keeps Spotify's answers a day at most. No network. Run by check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { purgeSpotifyDevice, isSpotifyThing, withoutSpotify, SPOTIFY_STRICT_CACHE_MS } from '../src/app/spotify-purge.js';

const memoryStorage = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
};
const SP = 'spsrv';
const JF = 'jfsrv';
const SP_ACCOUNT = 'src:spotify-essai'; // the source's id on the account
const song = (srv, id) => `sub:${srv}:${id}`;

/// A device of a strict account: Spotify's caches and the user's own things side by side.
async function seed(db, storage) {
    const t = Date.now();
    await db.settings.set('spotify:catalog-cache', { 'daft punk': { at: t, songs: [{ id: 'x', service: 'spotify' }] } });
    await db.settings.set('spotify:mirrors', { a: 1 });
    await db.settings.set('spotify:mirrorSnaps', { a: [1] });
    await db.settings.set('upcoming:kept', { v: 1, items: [{ seed: 'Daft Punk' }] });
    await db.settings.set('playlists:kept:' + SP, [{ id: 'pl1', name: 'Mes titres' }]);
    await db.settings.set(`playlist:kept:splaylist:${SP}:pl1`, { entry: [{ id: 'x' }], at: t });
    await db.settings.set('playlists:kept:' + JF, [{ id: 'j1', name: 'Maison' }]);
    await db.settings.set('releases:kept', { at: t, soundcloud: ['sc1'], spotify: ['spA'], snaps: { sc1: { title: 'SC' }, spA: { title: 'SP', service: 'spotify' } } });
    await db.settings.set('kaona:alternatives', {
        [song(SP, 'aaa')]: { id: song(JF, 'j'), auto: false, at: t },
        [song(JF, 'k')]: { id: song(SP, 'bbb'), snapshot: { id: song(SP, 'bbb'), service: 'spotify' }, at: t },
        [song(JF, 'm')]: { id: 'yt:1', snapshot: { id: 'yt:1', source: 'youtube' }, at: t },
    });
    await db.settings.set('covers:songs', { [song(SP, 'aaa')]: 'https://i.scdn.co/x', [song(JF, 'j')]: 'https://jf.example/c' });
    await db.settings.set('home:recent', [
        { kind: 'track', ref: SP_ACCOUNT + ':aaa', title: 'A', sub: '', cover: '', at: t },
        { kind: 'mix', ref: 'mix:daily', title: 'Mix', sub: 'Mix', cover: 'https://i.scdn.co/image/x', at: t },
        { kind: 'track', ref: 'src:maison:j', title: 'J', sub: '', cover: 'https://jf.example/c', at: t },
    ]);
    await db.settings.set('audio:fade', true);
    await db.likes.set(song(SP, 'aaa'), true);
    await db.likes.set(song(JF, 'j'), true);
    await db.playLog.add({ trackId: song(SP, 'aaa'), startedAt: t - 5000, msPlayed: 1000, durationMs: 1000, counted: true });
    await db.playLog.add({ trackId: song(JF, 'j'), startedAt: t - 4000, msPlayed: 1000, durationMs: 1000, counted: true });
    await db.playlists.create({ id: 'sp_37i9dQZF1DXcBWIGoYBM5M', title: 'Copie' });
    await db.playlists.setItems('sp_37i9dQZF1DXcBWIGoYBM5M', [{ trackId: song(SP, 'aaa'), snapshot: { title: 'A', service: 'spotify' } }]);
    await db.playlists.create({ id: 'p-mine', title: 'Ma playlist' });
    await db.playlists.setItems('p-mine', [{ trackId: song(JF, 'j'), snapshot: { title: 'J' } }, { trackId: song(SP, 'aaa'), snapshot: { title: 'A', service: 'spotify' } }, { trackId: 'src:gone:zzz', snapshot: { title: 'Z', service: 'spotify' } }]);
    for (const k of ['kaona:spotify-device', 'kaona:spotify-remote', 'kaona:spotify:dedupe', 'kaona:digging:twins']) storage.setItem(k, '1');
    storage.setItem('kaona:spotify-admin', 'acc-1:0');
    storage.setItem('kaona:volume', '0.5');
}

async function assertPurged(db, storage) {
    for (const k of ['spotify:catalog-cache', 'spotify:mirrors', 'spotify:mirrorSnaps', 'upcoming:kept', 'playlists:kept:' + SP, `playlist:kept:splaylist:${SP}:pl1`]) {
        assert.equal(await db.settings.get(k, null), null, k);
    }
    assert.deepEqual(await db.settings.get('playlists:kept:' + JF), [{ id: 'j1', name: 'Maison' }]);
    const rel = await db.settings.get('releases:kept');
    assert.deepEqual(rel.spotify, []);
    assert.deepEqual(rel.snaps, { sc1: { title: 'SC' } });
    assert.deepEqual(rel.soundcloud, ['sc1']);
    assert.deepEqual(Object.keys(await db.settings.get('kaona:alternatives')), [song(JF, 'm')], 'choices for or towards a Spotify song go');
    assert.deepEqual(await db.settings.get('covers:songs'), { [song(JF, 'j')]: 'https://jf.example/c' });
    assert.deepEqual((await db.settings.get('home:recent')).map((e) => [e.ref, e.cover]), [['mix:daily', ''], ['src:maison:j', 'https://jf.example/c']], 'Home’s « récents »');
    assert.equal(await db.settings.get('audio:fade'), true);
    assert.deepEqual((await db.likes.list()).map((l) => l.trackId), [song(JF, 'j')]);
    assert.deepEqual((await db.playLog.all()).map((l) => l.trackId), [song(JF, 'j')]);
    assert.deepEqual((await db.playlists.list()).map((p) => p.id), ['p-mine']);
    assert.deepEqual((await db.playlists.items('p-mine')).map((i) => i.trackId), [song(JF, 'j')]);
    for (const k of ['kaona:spotify-device', 'kaona:spotify-remote', 'kaona:spotify:dedupe', 'kaona:digging:twins']) assert.equal(storage.getItem(k), null, k);
    assert.equal(storage.getItem('kaona:spotify-admin'), 'acc-1:0', 'the strict rule’s own mark stays');
    assert.equal(storage.getItem('kaona:volume'), '0.5');
}

const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) };
const fakeKaona = () => ({ isSignedIn: () => false, me: () => null, features: () => ({ spotify: false }), syncSources: async () => ({}), forgetSource: async () => {}, on: () => () => {} });

export async function spotifyPurgeTests(test) {
    await test('spotify purge: the rule of what is Spotify’s', () => {
        const p = 'sub:sp:';
        assert.ok(isSpotifyThing('sub:sp:abc', p));
        assert.ok(isSpotifyThing('spotify:track:abc', p));
        assert.ok(isSpotifyThing('sp_37i9', p));
        assert.ok(isSpotifyThing({ snapshot: { service: 'spotify' } }, p));
        assert.ok(isSpotifyThing({ id: 'sub:sp:1' }, p));
        assert.ok(!isSpotifyThing('sub:jf:abc', p));
        assert.ok(!isSpotifyThing({ id: 'yt:1', snapshot: { source: 'youtube' } }, p));
        assert.equal(withoutSpotify({ a: 1 }, p), null, 'nothing to take: null');
        assert.deepEqual(withoutSpotify({ 'sub:sp:1': 1, b: { id: 'sub:sp:2' }, c: 2 }, p), { c: 2 });
    });

    await test('spotify purge: the device forgets Spotify, keeps the rest; twice is harmless', async () => {
        const storage = memoryStorage();
        const db = createLocalDb({ storage: memoryStorage() });
        await seed(db, storage);
        storage.setItem('kaona:player:v1', JSON.stringify({ v: 1, items: [`sub:${SP}:t1`], order: [0], pos: 0, queue: [], cur: { id: `sub:${SP}:t1` }, vol: 0.4 }));
        await db.settings.set('radio:feedback', { up: [{ id: `sub:${SP}:t1`, artist: 'a', at: 1 }, { id: 'local:x', artist: 'b', at: 2 }], down: [], off: [] });
        const n = await purgeSpotifyDevice({ db, storage, serverId: SP, accountIds: [SP_ACCOUNT], playlistIds: [`splaylist:${SP}:pl1`] });
        assert.equal(n.failed, 0);
        const q = JSON.parse(storage.getItem('kaona:player:v1'));
        assert.deepEqual([q.items, q.cur, q.vol], [[], null, 0.4], 'the player’s queue, its volume kept');
        assert.deepEqual((await db.settings.get('radio:feedback', null)).up.map((x) => x.id), ['local:x'], '« plus comme ça » on its songs');
        assert.equal(n.playlists, 1);
        assert.equal(n.playlistItems, 2);
        await assertPurged(db, storage);
        const again = await purgeSpotifyDevice({ db, storage, serverId: SP, accountIds: [SP_ACCOUNT], playlistIds: [`splaylist:${SP}:pl1`] });
        assert.equal(again.settings + again.maps + again.likes + again.playlists + again.playlistItems + again.local, 0);
        await assertPurged(db, storage);
    });

    await test('spotify purge: a step that fails does not stop the others', async () => {
        const storage = memoryStorage();
        const db = createLocalDb({ storage: memoryStorage() });
        await seed(db, storage);
        db.likes.list = async () => { throw new Error('base fermée'); };
        const n = await purgeSpotifyDevice({ db, storage, serverId: SP });
        assert.equal(n.failed, 1);
        assert.equal(await db.settings.get('spotify:mirrors', null), null);
        assert.equal(storage.getItem('kaona:spotify-device'), null);
    });

    for (const [label, strict] of [['strict account', true], ['administrator', false]]) {
        await test(`spotify purge: the library removing its Spotify source (${label})`, async () => {
            const storage = memoryStorage();
            const db = createLocalDb({ storage: memoryStorage() });
            await db.servers.add({ id: SP, kind: 'spotify', name: 'Spotify', url: 'https://api.spotify.com/v1', username: '' });
            await db.servers.add({ id: JF, kind: 'subsonic', name: 'Maison', url: 'https://jf.example', username: 'ana', token: 't', salt: 's' });
            await seed(db, storage);
            await db.settings.set('sources:state', { ids: { [SP]: SP_ACCOUNT } });
            const library = createLibrary({ db, platform, kaona: fakeKaona() });
            await library.load();
            library.setSpotifyStrict(() => strict);
            const old = globalThis.localStorage;
            globalThis.localStorage = storage;
            try {
                await library.removeServer(SP, { sync: false });
            } finally { if (old === undefined) delete globalThis.localStorage; else globalThis.localStorage = old; }
            assert.deepEqual((await db.servers.list()).map((s) => s.id), [JF]);
            if (strict) {
                await assertPurged(db, storage);
            } else {
                assert.deepEqual(await db.settings.get('spotify:mirrors'), { a: 1 }, 'the administrator keeps his mirror');
                assert.deepEqual((await db.playlists.list()).map((p) => p.id).sort(), ['p-mine', 'sp_37i9dQZF1DXcBWIGoYBM5M']);
                assert.equal((await db.likes.list()).length, 2);
                assert.equal((await db.settings.get('home:recent')).length, 3);
                assert.equal(storage.getItem('kaona:spotify-device'), '1');
            }
        });
    }

    await test('spotify purge: a strict account keeps Spotify’s answers a day at most', () => {
        assert.equal(SPOTIFY_STRICT_CACHE_MS, 24 * 3600 * 1000);
    });
}
