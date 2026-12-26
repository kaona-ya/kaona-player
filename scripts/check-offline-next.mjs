// No network: the playback goes on to the next song that is on the device (src/app/offline-next.js), whatever
// comes between (a server's songs, Spotify's, more than one in a row), on the real engine, the real fallback and
// the iPhone's real Spotify module. scripts/check.mjs runs them.

import assert from 'node:assert/strict';
import { createEngine } from '../packages/music-player/index.js';
import { createHost } from '../src/hosts/host-common.js';
import { createFallback } from '../src/app/fallback.js';
import { createSpotifyApp } from '../src/app/spotify-app.js';
import { createNativeQueue } from '../src/app/native-queue.js';
import { chromeAudio } from './chrome-audio.mjs';
import { withClock } from './fake-clock.mjs';

const memoryStorage = (o) => { const m = new Map(Object.entries(o)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

const REFUSED = 'error sending request for url (https://api.spotify.com/v1/me/player/play?device_id=abc)';
const sid = (n) => String(n).padEnd(22, '0');

/** `net.down`: no network. `spotify`: the iPhone's Spotify module, its requests failing without a network. */
async function withPlayer(run, { spotify = false, kept = ['aube', 'nuit'] } = {}) {
    const before = globalThis.Audio;
    const nav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const store = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    // The phone's Spotify known from an earlier song: it is asked to play at once.
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: memoryStorage({ 'kaona:spotify-device': JSON.stringify({ id: 'abc', name: 'Téléphone' }) }) });
    const net = { down: false, seen: true };
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return !(net.down && net.seen); } } });
    try { await withClock(async ({ pass }) => {
        const onDevice = (id) => kept.includes(id.split(':')[2]);
        globalThis.Audio = chromeAudio({ serve: (url) => (net.down && !String(url).startsWith('asset:') ? null : { length: 240 }) });
        const songs = new Map();
        for (const n of ['aube', 'brume', 'cime', 'dune', 'nuit', 'orage']) songs.set(`sub:s1:${n}`, { id: `sub:s1:${n}`, title: n, artist: 'Ann', source: 'sub', serverId: 's1', duration: 240 });
        for (const n of ['un', 'deux', 'trois', 'quatre']) songs.set(`sub:sp:${n}`, { id: `sub:sp:${n}`, subId: sid(n), title: n, artist: 'Bob', source: 'sub', serverId: 'sp', service: 'spotify', access: 'elsewhere', duration: 200 });
        const did = { said: [], asked: [], failed: new Set() };
        const library = {
            get offlineNow() { return net.down && net.seen; },
            getTrackSync: (id) => songs.get(id) || null,
            playerTrackSync: (id) => (songs.has(id) ? { ...songs.get(id), streamUrl: onDevice(id) ? `asset://localhost/${id}` : `http://127.0.0.1/${id}` } : null),
            playerTrack: async (id) => library.playerTrackSync(id),
            isPlayable: (t) => (library.offlineNow ? onDevice(t.id) : !did.failed.has(t.id)),
            activeAlternative: () => null, rememberDuration() {}, isLiked: () => false,
            markFailed: (id) => did.failed.add(id), resolveFallback: async () => null, setSpotifyPlayable() {},
        };
        let player = null;
        const startedAt = Date.now();
        const fallback = createFallback({ library, toast: (m) => did.said.push(String(m)), getPlayer: () => player });
        const sp = createSpotifyApp({
            library, getPlayer: () => player, enabled: spotify, toast: (m) => did.said.push(String(m)), release: (type, data) => fallback.onEvent(type, data),
            kaona: { isSignedIn: () => true, spotifyToken: async () => ({ accessToken: 'x', canPlay: true, clientId: 'c' }) },
            fetchImpl: async (u) => { did.asked.push(String(u)); if (net.down) throw new Error(REFUSED); return { ok: true, status: 200, text: async () => JSON.stringify(/\/me\/player\?/.test(String(u)) ? { is_playing: true, progress_ms: Date.now() - startedAt, device: { id: 'abc', name: 'Téléphone', type: 'Smartphone' }, item: { uri: `spotify:track:${sid('un')}`, name: 'un', duration_ms: 200000, artists: [], album: { images: [] } } } : {}) }; },
        });
        const app = {
            onPlayerEvent: (type, data) => { const taken = sp.onEvent(type, data); if (!(taken && type === 'error')) fallback.onEvent(type, data); },
            heldTransport: () => fallback.transport(), spotifyTransport: () => sp.transport(), spotifyLoadSource: (...a) => sp.loadSource(...a),
            onTrackLoad: (id) => fallback.onLoad(id),
        };
        player = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app }), options: { storageKey: '', mediaSession: false } });
        player.on((st) => fallback.onState(st));
        if (spotify) { sp.start(); await pass(50); }
        await pass(50);
        try { await run({ player, did, net, pass, library, st: () => player.state() }); } finally { sp.stop(); }
    }); } finally {
        if (before === undefined) delete globalThis.Audio; else globalThis.Audio = before;
        if (nav) Object.defineProperty(globalThis, 'navigator', nav); else delete globalThis.navigator;
        if (store) Object.defineProperty(globalThis, 'localStorage', store); else delete globalThis.localStorage;
    }
}
const S1 = (...l) => l.map((n) => `sub:s1:${n}`);
const SP = (...l) => l.map((n) => `sub:sp:${n}`);

export async function offlineNextTests(test) {
    await test('offline: past a server’s songs not on the device, however many, to the next one that is; said once', async () => {
        await withPlayer(async ({ player, did, net, pass, st }) => {
            player.playTracks(S1('aube', 'brume', 'cime', 'dune', 'nuit', 'orage'), 0, 'album', 'Album');
            await pass(1000);
            net.down = true;
            player.next();
            await pass(3000);
            assert.equal(st().track, 'sub:s1:nuit');
            assert.equal(st().playing, true);
            assert.equal(did.said.length, 1, did.said.join(' | '));
            assert.match(did.said[0], /téléchargés/);
            player.prev();
            await pass(500);
            assert.equal(st().track, 'sub:s1:aube', 'back to the song heard before, not to one that cannot play');
        });
    });

    await test('offline: a downloaded song that ends goes on by itself to the next one on the device', async () => {
        await withPlayer(async ({ player, net, pass, st }) => {
            player.playTracks(S1('aube', 'brume', 'cime', 'nuit'), 0, 'album', 'Album');
            await pass(1000);
            net.down = true;
            player.trackEnded(); // what the player does at the end of a song
            await pass(1000);
            assert.equal(st().track, 'sub:s1:nuit');
            assert.equal(st().playing, true);
        });
    });

    await test('offline, iPhone: four Spotify songs then a downloaded one: it plays, nothing asked of Spotify', async () => {
        await withPlayer(async ({ player, did, net, pass, st }) => {
            net.down = true;
            player.playTracks([...SP('un', 'deux', 'trois', 'quatre'), ...S1('nuit')], 0, 'playlist:k_1', 'Liste');
            await pass(4000);
            assert.equal(st().track, 'sub:s1:nuit');
            assert.equal(st().playing, true);
            assert.deepEqual(did.asked, []);
            assert.ok(!did.said.some((m) => /https?:/.test(m)), did.said.join(' | '));
        }, { spotify: true });
    });

    await test('iPhone: the network gone before the phone says so: the refused Spotify song is passed, no address in the message', async () => {
        await withPlayer(async ({ player, did, net, pass, st }) => {
            net.down = true;
            net.seen = false;
            player.playTracks([...SP('un'), ...S1('nuit')], 0, 'playlist:k_1', 'Liste');
            await pass(40000);
            assert.equal(st().track, 'sub:s1:nuit', did.said.join(' | '));
            assert.equal(st().playing, true);
            assert.ok(did.asked.some((u) => u.includes('/me/player/play')), 'asked of Spotify, in vain');
            assert.ok(did.said.length > 0 && !did.said.some((m) => /https?:/.test(m)), did.said.join(' | '));
        }, { spotify: true });
    });

    await test('offline: nothing further on the device: it stops there and says why', async () => {
        await withPlayer(async ({ player, did, net, pass, st }) => {
            net.down = true;
            player.playTracks(S1('brume', 'cime', 'dune'), 0, 'album', 'Album');
            await pass(5000);
            assert.equal(st().playing, false);
            assert.equal(st().track, 'sub:s1:brume');
            assert.equal(did.said.length, 1, did.said.join(' | '));
        });
    });

    await test('offline: a list put back paused does not start by itself; « Lire » then goes to a song on the device', async () => {
        await withPlayer(async ({ player, did, net, pass, st }) => {
            net.down = true;
            player.playTracks(S1('brume', 'nuit'), 0, 'album', 'Album', { autoPlay: false });
            await pass(3000);
            assert.deepEqual([st().track, st().playing, did.said.length], ['sub:s1:brume', false, 0]);
            player.play();
            await pass(1000);
            assert.deepEqual([st().track, st().playing], ['sub:s1:nuit', true]);
        });
    });

    await test('offline: the user’s own queue first, its songs not on the device passed too; back online, all plays as before', async () => {
        await withPlayer(async ({ player, did, net, pass, st }) => {
            player.playTracks(S1('aube', 'brume', 'orage'), 0, 'album', 'Album');
            await pass(1000);
            player.addToQueue(S1('cime', 'nuit'));
            net.down = true;
            player.next();
            await pass(1000);
            assert.deepEqual([st().track, st().playing], ['sub:s1:nuit', true]);
            net.down = false;
            player.next();
            await pass(1000);
            assert.deepEqual([st().track, st().playing], ['sub:s1:brume', true], 'the list goes on where it was');
            assert.equal(did.said.length, 1);
        });
    });

    for (const [how, move] of [['« Suivant »', (p) => p.next()], ['the end of the song', null]]) {
        await test(`iPhone: Spotify started with the network, then the network cut, ${how}: on to the downloaded song`, async () => {
            await withPlayer(async ({ player, did, net, pass, st }) => {
                player.playTracks([...SP('un', 'deux', 'trois'), ...S1('nuit')], 0, 'playlist:k_1', 'Liste');
                await pass(3000);
                assert.ok(did.asked.some((u) => u.includes('/me/player/play')), 'Spotify has the song');
                assert.equal(st().transport, true, 'the player follows Spotify’s clock');
                net.down = true;
                await pass(2000);
                if (move) move(player);
                else {
                    assert.equal(st().track, 'sub:sp:un', 'not before its end');
                    await pass(200000);
                }
                await pass(4000);
                assert.equal(st().track, 'sub:s1:nuit', did.said.join(' | '));
                assert.equal(st().playing, true);
                assert.ok(!did.said.some((m) => /https?:/.test(m)), did.said.join(' | '));
            }, { spotify: true });
        });
    }

    await test('offline: a song Spotify plays by itself (the player follows its clock) is left alone', async () => {
        const done = [];
        const p = { state: () => ({ track: 'sub:sp:un', playing: true, transport: true }), queue: () => ({ queue: [], next: S1('nuit') }), next: () => done.push('next'), pause: () => done.push('pause') };
        const library = { offlineNow: true, getTrackSync: (id) => ({ id }), isPlayable: (t) => t.id === 'sub:s1:nuit', activeAlternative: () => null };
        const fallback = createFallback({ library, toast: () => done.push('toast'), getPlayer: () => p });
        fallback.onLoad('sub:sp:un');
        await Promise.resolve();
        fallback.onEvent('play', { trackId: 'sub:sp:un' });
        assert.deepEqual(done, []);
    });

    await test('offline, screen locked: the iPhone’s engine is handed only the songs on the device', async () => {
        const sent = [];
        const ids = S1('aube', 'brume', 'cime', 'nuit');
        const here = (id) => /aube|nuit/.test(id);
        const library = {
            offlineNow: true, getTrackSync: (id) => ({ id, source: 'sub' }), isPlayable: (t) => here(t.id), activeAlternative: () => null,
            playerTrackSync: (id) => ({ id, title: id, streamUrl: (here(id) ? 'asset://localhost/' : 'http://127.0.0.1/') + id }),
        };
        const p = { _audio: { __native: true, src: '' }, state: () => ({ track: ids[0] }), queue: () => ({ user: [], next: ids.slice(1) }), next() {} };
        const q = createNativeQueue({ library, getPlayer: () => p, send: (type, m) => sent.push([type, m]) });
        q.push();
        const list = () => sent.filter(([t]) => t === 'queue').at(-1)[1].items.map((x) => x.trackId);
        assert.deepEqual(list(), S1('nuit'));
        library.offlineNow = false;
        q.push();
        assert.deepEqual(list(), S1('brume', 'cime', 'nuit'));
    });
}
