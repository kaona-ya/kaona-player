// Tests of a server's song cut while it plays, on the real engine and an <audio> that insists as Chrome's does
// (chrome-audio.mjs), the clock simulated: « Lire » and a pause during the wait, a server gone for good, a
// stream that cannot be entered in the middle. scripts/check.mjs runs them.

import assert from 'node:assert/strict';
import { createEngine } from '../packages/music-player/index.js';
import { createHost } from '../src/hosts/host-common.js';
import { createFallback } from '../src/app/fallback.js';
import { chromeAudio } from './chrome-audio.mjs';
import { withClock } from './fake-clock.mjs';

let pass = null; // the test's clock (withPlayer)

/** Two songs of one server; `serve` answers each request of a stream (chrome-audio.mjs). */
async function withPlayer(serve, run, { elsewhere = async () => null } = {}) {
    const before = globalThis.Audio;
    try { await withClock(async (clock) => {
        pass = clock.pass;
        globalThis.Audio = chromeAudio({ serve });
        const song = (n) => ({ id: `sub:s1:${n}`, title: n, artist: 'Ann', source: 'sub', serverId: 's1', duration: 240 });
        const songs = new Map(['aube', 'brume'].map((n) => [`sub:s1:${n}`, song(n)]));
        const did = { said: [], failed: [], searched: [] };
        const failed = new Set();
        const library = {
            getTrackSync: (id) => songs.get(id) || null,
            playerTrackSync: (id) => (songs.has(id) ? { ...songs.get(id), streamUrl: `http://127.0.0.1/${id}`, ...(songs.get(id).via ? { via: songs.get(id).via } : {}) } : null),
            playerTrack: async (id) => library.playerTrackSync(id),
            isPlayable: (t) => !failed.has(t.id), activeAlternative: () => null, rememberDuration() {}, isLiked: () => false,
            markFailed: (id) => { did.failed.push(id); failed.add(id); },
            resolveFallback: async (id) => { did.searched.push(id); return elsewhere(id, songs); },
        };
        let player = null;
        const fallback = createFallback({ library, toast: (m) => did.said.push(m), getPlayer: () => player });
        const app = { onPlayerEvent: (type, data) => fallback.onEvent(type, data), heldTransport: () => fallback.transport(), onTrackLoad: (id) => fallback.onLoad(id) };
        player = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app }), options: { storageKey: '', mediaSession: false } });
        player.on((st) => fallback.onState(st));
        await pass(50);
        await run({ player, did, audio: player._audio, st: () => player.state() });
    }); } finally {
        if (before === undefined) delete globalThis.Audio; else globalThis.Audio = before;
    }
}
const LIST = ['sub:s1:aube', 'sub:s1:brume'];
/** Plays to a cut at 20 s, up to the moment the element says it. */
async function toTheCut(player) {
    player.playTracks(LIST, 0, 'album', 'Album');
    await pass(20500 + 31000 + 500);
}

export async function cutSongTests(test) {
    await test('cut song: it goes on by itself where it was, once the server is back', async () => {
        let up = 0;
        await withPlayer(() => (up++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, did, audio, st }) => {
            await toTheCut(player);
            assert.equal(audio.asked.length, 1);
            assert.equal(Math.round(st().time), 20);
            await pass(2500);
            assert.equal(audio.asked.length, 2);
            assert.equal(st().playing, true);
            assert.ok(st().time >= 20 && st().time < 23, `at ${st().time}`);
            assert.deepEqual([did.failed, did.searched], [[], []]);
        });
    });

    await test('cut song: « Lire » during the wait goes on at once, at the place kept', async () => {
        let n = 0;
        await withPlayer(() => (n++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, audio, st }) => {
            await toTheCut(player);
            player.play();
            await pass(300);
            assert.equal(audio.asked.length, 2, 'the wait is not finished first');
            await pass(1000);
            assert.equal(st().playing, true);
            assert.equal(st().loading, false);
            assert.ok(st().time > 20 && st().time < 22, `at ${st().time}`);
            await pass(8000);
            assert.equal(audio.asked.length, 2, 'and not a second time');
        });
    });

    await test('cut song: a pause during the wait wins, whoever asks; « Lire » goes on there, even much later', async () => {
        for (const ask of [(p) => p.pause(), (p) => p.toggle(), (p) => p.stop(), (p) => { if (p.state().playing) p.pause(); }]) {
            let n = 0;
            await withPlayer(() => (n++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, audio, st }) => {
                await toTheCut(player);
                ask(player);
                assert.equal(st().playing, false);
                await pass(60000);
                assert.equal(audio.asked.length, 1, 'nothing asked for again');
                assert.equal(st().playing, false);
                player.toggle();
                await pass(1000);
                assert.equal(st().playing, true);
                assert.ok(st().time >= 20 && st().time < 22, `at ${st().time}`);
            });
        }
    });

    await test('cut song: paused while the element still insists, it stays paused; « Lire » goes on there', async () => {
        let n = 0;
        await withPlayer(() => (n++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, did, audio, st }) => {
            player.playTracks(LIST, 0, 'album', 'Album');
            await pass(25000);
            player.pause();
            await pass(60000);
            assert.equal(st().playing, false);
            assert.deepEqual([audio.asked.length, did.searched], [1, []]);
            player.play();
            await pass(1000);
            assert.equal(st().playing, true);
            assert.ok(st().time >= 20 && st().time < 22, `at ${st().time}`);
        });
    });

    await test('cut song: a place chosen during the wait, « Suivant », the same song started again', async () => {
        let n = 0;
        await withPlayer(() => (n++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, audio, st }) => {
            await toTheCut(player);
            player.seek(100);
            await pass(2500);
            assert.ok(st().time >= 100 && st().time < 103, `at ${st().time}`);
            assert.equal(audio.asked.length, 2);
        });
        n = 0;
        await withPlayer(() => (n++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, audio, st }) => {
            await toTheCut(player);
            player.next();
            await pass(8000);
            assert.equal(st().track, LIST[1]);
            assert.equal(audio.asked.length, 2, 'the song left is not asked for');
        });
        n = 0;
        await withPlayer(() => (n++ ? { length: 240 } : { length: 240, stop: 20 }), async ({ player, audio, st }) => {
            await toTheCut(player);
            player.playTracks(LIST, 0, 'album', 'Album');
            await pass(8000);
            assert.equal(audio.asked.length, 2);
            assert.ok(st().time > 6 && st().time < 9, `from its start: ${st().time}`);
        });
    });

    await test('cut song: a server gone for good is asked twice more, then another source, then it is said', async () => {
        let n = 0;
        await withPlayer(() => (n++ ? null : { length: 240, stop: 20 }), async ({ player, did, audio, st }) => {
            await toTheCut(player);
            await pass(5 * 60000);
            assert.equal(audio.asked.filter((x) => x.endsWith('aube')).length, 3);
            assert.equal(did.searched[0], LIST[0]);
            assert.ok(did.said.some((m) => /aube/.test(m)), 'said');
            assert.ok(did.searched.includes(LIST[1]), 'and the next one was tried');
            assert.equal(st().playing, false, 'nothing left: it says it is stopped');
            const asked = audio.asked.length;
            await pass(10 * 60000);
            assert.equal(audio.asked.length, asked, 'nothing more is asked for');
        });
    });

    await test('cut song: found elsewhere, it plays from there; not if a pause was asked for while it was looked for', async () => {
        const elsewhere = (wait) => async (id, songs) => {
            await new Promise((r) => setTimeout(r, wait));
            songs.set(id, { ...songs.get(id), via: { id: 'local:copy', label: 'Disque', kind: 'local' } });
            return songs.get(id);
        };
        for (const paused of [false, true]) {
            let n = 0;
            await withPlayer(() => (n++ === 0 ? { length: 240, stop: 20 } : n > 3 ? { length: 240 } : null), async ({ player, did, audio, st }) => {
                await toTheCut(player);
                await pass(1500 + 31000 + 6000 + 31000 + 1000);
                assert.deepEqual(did.searched, [LIST[0]]);
                assert.equal(st().loading, true, 'looked for');
                if (paused) player.pause();
                await pass(10000);
                assert.equal(st().playing, !paused);
                assert.equal(audio.asked.length, paused ? 3 : 4);
                if (paused) { player.play(); await pass(1000); assert.equal(st().playing, true); assert.equal(audio.asked.length, 4); }
            }, { elsewhere: elsewhere(5000) });
        }
    });

    await test('cut song: one that goes forward between two cuts is always taken up again', async () => {
        let stop = 0;
        await withPlayer(() => ({ length: 240, stop: (stop += 25) }), async ({ player, did, audio, st }) => {
            player.playTracks(LIST, 0, 'album', 'Album');
            await pass(8 * 60000);
            assert.ok(audio.asked.length > 5, `${audio.asked.length} requests`);
            assert.ok(st().time > 120, `at ${st().time}`);
            assert.deepEqual(did.searched, []);
        });
    });

    await test('cut song: a stream without a known length never starts again from zero', async () => {
        await withPlayer(() => ({ length: Infinity, stop: 65 }), async ({ player, did, audio }) => {
            player.playTracks(LIST, 0, 'album', 'Album');
            await pass(65000 + 31000 + 1500);
            assert.deepEqual(did.searched, [LIST[0]], 'another source is looked for');
            await pass(10 * 60000);
            assert.equal(audio.asked.filter((x) => x.endsWith('aube')).length, 1);
        });
    });

    // The server's song has no answer the first time (then its copy on the device does); the other one is on the device.
    const noNetwork = async (run, opts) => {
        const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
        let n = 0;
        try { await withPlayer((src) => (src.endsWith('aube') && !n++ ? null : { length: 240 }), run, opts); } finally {
            if (before) Object.defineProperty(globalThis, 'navigator', before); else delete globalThis.navigator;
        }
    };
    await test('no network: a song that does not load is said and passed over, the next one on the device plays', async () => {
        await noNetwork(async ({ player, did, st }) => {
            player.playTracks(LIST, 0, 'album', 'Album');
            await pass(31000 + 3000);
            assert.deepEqual(did.searched, [LIST[0]], 'looked for on the device first');
            assert.equal(did.said.length, 1);
            assert.deepEqual([st().track, st().playing], [LIST[1], true]);
        });
    });
    await test('no network: the same song kept on the device plays in its place', async () => {
        const elsewhere = async (id, songs) => {
            const twin = { id: 'local:aube', source: 'local' };
            songs.set(id, { ...songs.get(id), via: twin });
            return twin;
        };
        await noNetwork(async ({ player, did, st }) => {
            player.playTracks(LIST, 0, 'album', 'Album');
            await pass(31000 + 3000);
            assert.deepEqual(did.searched, [LIST[0]]);
            assert.deepEqual([st().track, st().playing], [LIST[0], true], 'the song asked for, not the next one');
        }, { elsewhere });
    });
}
