// The true shuffle of the player's engine (packages/music-player): each title
// once a round, a round that goes on from one play of a context to the next,
// the end of a round kept out of the start of the next, and a long shuffled
// list that comes back drawn after a restart.
import assert from 'node:assert/strict';
import { createEngine } from '../packages/music-player/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
const ids = (n, p = 't') => Array.from({ length: n }, (_, i) => `local:${p}${i}`);
const host = { getTrackSync: (id) => ({ id, title: id, artist: 'A', streamUrl: 'x.mp3' }), resolveTrack: async (id) => ({ id, title: id, artist: 'A', streamUrl: 'x.mp3' }) };
const engine = (storageKey = 'mp-test') => createEngine({ host, options: { storageKey, mediaSession: false } });
const round = (e, n) => { const out = [e.state().track]; for (let i = 1; i < n; i++) { e.next(); out.push(e.state().track); } return out; };

export async function shuffleTests(test) {
    const had = globalThis.localStorage;
    const store = memoryStorage();
    globalThis.localStorage = store;
    try {
        await test('shuffle: a round plays each title once, in a drawn order', () => {
            const e = engine();
            const list = ids(50);
            e.playTracks(list, 0, 'pl:a', 'A', { shuffle: true, random: true });
            const r = round(e, 50);
            assert.equal(new Set(r).size, 50, 'no title twice in a round');
            assert.notDeepEqual(r, list, 'not the list order');
        });

        await test('shuffle: the next play of the same context starts with the titles not heard yet', async () => {
            const e = engine();
            const list = ids(40, 'b');
            e.playTracks(list, 0, 'pl:b', 'B', { shuffle: true, random: true });
            const heard = new Set(round(e, 10));
            await new Promise((r) => setTimeout(r, 1700)); // kept a little after
            // Played again later (another day, another start): the 30 others first.
            const e2 = engine();
            e2.playTracks(list, 0, 'pl:b', 'B', { shuffle: true, random: true });
            const next = round(e2, 30);
            assert.equal(next.filter((x) => heard.has(x)).length, 0, 'none of the 10 heard comes back before the 30 others');
            // Then a new round: everything again.
            e2.next();
            assert.ok(heard.has(e2.state().track));
        });

        await test('shuffle: on repeat, the end of a round is kept out of the start of the next', () => {
            for (let k = 0; k < 20; k++) {
                const e = engine('');
                e.playTracks(ids(30, 'c' + k), 0, 'pl:c' + k, 'C', { shuffle: true, random: true });
                e.cycleRepeat(); // all
                const first = round(e, 30);
                e.next();
                const second = [e.state().track, ...round(e, 15).slice(1)];
                const lastOfFirst = new Set(first.slice(-15));
                assert.equal(second.filter((x) => lastOfFirst.has(x)).length, 0, 'the 15 last of a round are in the second half of the next');
            }
        });

        await test('shuffle: a long shuffled list comes back whole and drawn after a restart', async () => {
            const e = engine('mp-long');
            const list = ids(1200, 'd');
            e.playTracks(list, 0, 'pl:d', 'D', { shuffle: true, random: true });
            e.next(); e.next();
            const before = e.queue();
            await new Promise((r) => setTimeout(r, 900)); // garder() waits a little
            const back = engine('mp-long');
            const after = back.queue();
            assert.equal(back.state().track, e.state().track);
            assert.deepEqual(after.next.slice(0, 20), before.next.slice(0, 20), 'the same drawn order, not the list order');
            assert.equal(back.state().shuffle, true);
        });

        await test('shuffle: turned on mid-list, the titles already heard there come last', () => {
            const e = engine('');
            const list = ids(20, 'e');
            e.playTracks(list, 0, 'pl:e', 'E');
            const heard = round(e, 5); // e0..e4, in order
            if (!e.state().shuffle) e.toggleShuffle();
            const r = round(e, 20);
            assert.equal(r[0], heard[4], 'the title playing stays');
            assert.deepEqual(new Set(r.slice(-4)), new Set(heard.slice(0, 4)), 'the 4 heard before it at the end');
        });
    } finally {
        globalThis.localStorage = had;
    }
}
