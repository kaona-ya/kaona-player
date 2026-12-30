import assert from 'node:assert/strict';
import { createEngine } from '../packages/music-player/index.js';
import { repairQueueState, repairKeptQueue } from '../src/app/queue-state.js';
import { jumpTo } from '../src/app/queue-jump.js';
import { queueModel, queueRows, planMove, runMove, takeOut } from '../src/app/queue-rows.js';

const KEY = 'kaona:player:v1';
const memoryStorage = (first = {}) => { const m = new Map(Object.entries(first)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const host = { getTrackSync: (id) => ({ id, title: id, artist: 'Artiste inventé', streamUrl: `https://music.example.com/${id}.mp3` }) };

// What Kaolu Player 0.3.11 keeps, as it wrote it: an album of six songs, the second one playing, the third and the fifth
// taken out of « À suivre », two songs queued by hand.
const KEPT_0_3_11 = '{"v":1,"items":["sub:s1:a1","sub:s1:a2","sub:s1:a3","sub:s1:a4","sub:s1:a5","sub:s1:a6"],"order":[0,1,3,5],"pos":1,"queue":["local:u1","local:u2"],"ctx":{"key":"album:x","name":"Un album"},"cur":{"id":"sub:s1:a2","from":"ctx"},"time":42.5,"vol":0.6,"mute":false,"shuffle":false,"repeat":"off","source":"tracks"}';

export async function queueStateTests(test) {
    // Starts the player as the app does: what was kept is made whole, then read.
    const start = () => { repairKeptQueue(globalThis.localStorage, KEY); return createEngine({ host, options: { storageKey: KEY, mediaSession: false } }); };
    const withStorage = async (first, fn) => {
        const had = globalThis.localStorage;
        globalThis.localStorage = memoryStorage(first);
        try { return await fn(globalThis.localStorage); } finally { globalThis.localStorage = had; }
    };

    await test('file gardée : celle de la 0.3.11 est relue sans perte, les titres retirés ne reviennent pas', () => withStorage({ [KEY]: KEPT_0_3_11 }, () => {
        const e = start();
        const q = e.queue(), st = e.state();
        assert.equal(st.track, 'sub:s1:a2');
        assert.deepEqual(q.queue, ['local:u1', 'local:u2'], 'the songs queued by hand');
        assert.deepEqual(q.next, ['sub:s1:a4', 'sub:s1:a6'], 'what was left of the album');
        assert.equal(q.ctx.key, 'album:x'); assert.equal(q.ctx.name, 'Un album');
        const kept = JSON.parse(globalThis.localStorage.getItem(KEY)), before = JSON.parse(KEPT_0_3_11);
        for (const k of Object.keys(before)) if (k !== 'items' && k !== 'order') assert.deepEqual(kept[k], before[k], `${k} unchanged`);
        // Shuffle on then off: the list is drawn again, without them.
        e.toggleShuffle(); e.toggleShuffle();
        assert.ok(!e.contextIds().includes('sub:s1:a3') && !e.contextIds().includes('sub:s1:a5'));
    }));

    await test('file gardée : retirer, sauter, déplacer, en aléatoire aussi ; la même file après une relance', () => withStorage({}, async () => {
        const ids = Array.from({ length: 12 }, (_, i) => 'local:t' + i);
        for (const shuffle of [false, true]) {
            const e = createEngine({ host, options: { storageKey: KEY, mediaSession: false } });
            e.playTracks(ids, 0, 'pl:a', 'Liste', { shuffle });
            e.addToQueue(['local:u1']);
            e.next(); e.next();
            const out = e.queue().next[1];
            assert.ok(e.removeFromNext(1));
            assert.ok(jumpTo(e, { next: 2 }), 'a tap further down: the songs before it leave');
            e.moveInNext(0, 2);
            e.insertInNext([ids[0]], 1); // one already played, put back
            const want = e.queue(), at = e.state().track;
            await wait(900); // kept 800 ms after a change
            const again = start();
            assert.equal(again.state().track, at);
            assert.deepEqual(again.queue().next, want.next, shuffle ? 'shuffled' : 'in the list’s order');
            assert.deepEqual(again.queue().queue, want.queue);
            assert.ok(!again.queue().next.includes(out), 'the song taken out');
            assert.equal(again.state().shuffle, shuffle);
            e.destroy(); again.destroy();
        }
    }));

    await test('file : un titre retiré ne revient ni par l’aléatoire, ni au tour suivant, ni à la relance ; un titre sauté, si', () => withStorage({}, async () => {
        const ids = Array.from({ length: 10 }, (_, i) => 'local:t' + i);
        const all = (e) => [e.state().track, ...e.queue().next];
        for (const shuffle of [false, true]) {
            const e = createEngine({ host, options: { storageKey: KEY, mediaSession: false } });
            e.playTracks(ids, 0, 'pl:a', 'Liste', { shuffle });
            const out = [e.queue().next[2], e.queue().next[4]];
            e.removeFromNext(4); e.removeFromNext(2);
            const left = ids.filter((id) => !out.includes(id)).sort();
            const same = (what) => assert.deepEqual(all(e).sort(), left, what);
            e.toggleShuffle(); same('shuffle turned over'); e.toggleShuffle(); same('and back');
            if (!e.state().shuffle) e.toggleShuffle();
            e.cycleRepeat(); // repeat the list
            const round = []; for (let k = 0; k < 24; k++) { e.next(); round.push(e.state().track); }
            assert.ok(!round.some((id) => out.includes(id)), 'three rounds later');
            assert.equal(e.extend([out[0], 'local:plus']), 1, 'the songs that follow by themselves do not bring it back');
            assert.ok(!e.contextIds().some((id) => out.includes(id)));
            // Put back (« Annuler », the last one first): their places in the list again.
            e.insertInNext([out[0]], 0); e.insertInNext([out[1]], 1);
            assert.deepEqual(e.contextIds(), [...ids, 'local:plus'], 'the list as it was');
            assert.deepEqual(e.queue().next.slice(0, 2), out);
            await wait(900);
            const kept = JSON.parse(globalThis.localStorage.getItem(KEY));
            assert.equal(kept.items.length, 11);
            e.destroy();
            globalThis.localStorage.removeItem(KEY);
        }
        // Passed over by a tap further down: back when the order is made again, as before.
        const e = createEngine({ host, options: { storageKey: KEY, mediaSession: false } });
        e.playTracks(ids, 0, 'pl:a', 'Liste', { shuffle: false });
        assert.ok(jumpTo(e, { next: 4 }));
        assert.equal(e.state().track, 'local:t5');
        assert.deepEqual(e.queue().next, ids.slice(6));
        assert.deepEqual(e.contextIds(), ids);
        e.toggleShuffle();
        assert.ok(['local:t1', 'local:t2'].every((id) => e.queue().next.includes(id)));
        e.destroy();
    }));

    await test('file : un titre glissé de la suite vers la file à la main reste dans la liste', () => withStorage({}, () => {
        const ids = Array.from({ length: 6 }, (_, i) => 'local:t' + i);
        const e = createEngine({ host, options: { storageKey: KEY, mediaSession: false } });
        e.playTracks(ids, 0, 'pl:a', 'Liste', { shuffle: false });
        e.addToQueue(['local:u1', 'local:u2']);
        const rows = queueRows(queueModel(e.queue(), e.state(), host.getTrackSync));
        assert.ok(runMove(e, planMove(rows, 4, 1))); // t3 between u1 and u2
        assert.deepEqual(e.queue().queue, ['local:u1', 'local:t3', 'local:u2']);
        assert.deepEqual(e.queue().next, ['local:t1', 'local:t2', 'local:t4', 'local:t5'], 'not twice in the same round');
        assert.deepEqual(e.contextIds(), ids);
        assert.deepEqual(e.removedIds(), []);
        e.destroy();
    }));

    await test('file : deux « Retirer » cliqués vite retirent les deux titres visés', () => withStorage({}, () => {
        const ids = Array.from({ length: 6 }, (_, i) => 'local:t' + i);
        const e = createEngine({ host, options: { storageKey: KEY, mediaSession: false } });
        e.playTracks(ids, 0, 'pl:a', 'Liste', { shuffle: false });
        e.addToQueue(['local:u1', 'local:u2', 'local:u3']);
        const drawn = e.queue(); // the rows on screen when both are clicked
        const row = (lane, at) => ({ lane, at, id: (lane === 'user' ? drawn.queue : drawn.next)[at] });
        assert.ok(takeOut(e, row('next', 0))); assert.ok(takeOut(e, row('next', 2)));
        assert.deepEqual(e.queue().next, ['local:t2', 'local:t4', 'local:t5']);
        assert.equal(takeOut(e, row('next', 0)), false, 'the same row again: nothing leaves');
        assert.ok(takeOut(e, row('user', 0))); assert.ok(takeOut(e, row('user', 2)));
        assert.deepEqual(e.queue().queue, ['local:u2']);
        assert.equal(takeOut(e, row('user', 2)), false);
        assert.deepEqual(e.queue().next, ['local:t2', 'local:t4', 'local:t5']);
        e.destroy();
    }));

    await test('file gardée : un ancien format, un état abîmé ou vide ne vide jamais la file', async () => {
        const base = JSON.parse(KEPT_0_3_11);
        const { order, ...noOrder } = base;
        const cases = {
            'sans ordre': noOrder,
            'ordre vide': { ...base, order: [] },
            'ordre hors de la liste': { ...base, order: [0, 1, 99] },
            'ordre illisible': { ...base, order: ['a', null, 2] },
            'ordre en texte': { ...base, order: '0,1,2' },
            'sans version': (({ v, ...rest }) => ({ ...rest, order: [0, 1, 2, 3, 4, 5] }))(base),
        };
        for (const [name, state] of Object.entries(cases)) {
            const raw = JSON.stringify(state);
            await withStorage({ [KEY]: raw }, () => {
                const e = start();
                assert.equal(globalThis.localStorage.getItem(KEY), raw, `${name} : left as it was`);
                assert.equal(e.contextIds().length, 6, `${name} : the whole list`);
                assert.deepEqual(e.queue().queue, base.queue, `${name} : the songs queued by hand`);
                assert.equal(e.state().track, 'sub:s1:a2', `${name} : the song playing`);
                e.destroy();
            });
        }
        // Older still: no list at all, only the volume or the songs queued by hand.
        for (const raw of ['{"vol":0.6}', '{"queue":["local:u1"],"track":"local:u1"}', 'null', '', '{abîmé', '[]', '12']) {
            const store = memoryStorage({ [KEY]: raw });
            assert.equal(repairKeptQueue(store, KEY), false);
            assert.equal(store.getItem(KEY), raw);
        }
        assert.equal(repairKeptQueue({ getItem() { throw new Error('mode privé'); } }, KEY), false);
        assert.equal(repairKeptQueue({ getItem: () => KEPT_0_3_11, setItem() { throw new Error('plein'); } }, KEY), false, 'no room to write: what was kept stays');
    });

    await test('file gardée : une file entière n’est pas réécrite ; un titre là deux fois garde ses deux places', () => {
        const whole = { v: 1, items: ['a', 'b', 'c'], order: [2, 0, 1], pos: 1 };
        assert.equal(repairQueueState(whole), whole);
        const twice = repairQueueState({ v: 1, items: ['a', 'b', 'c', 'd'], order: [3, 0, 3, 1], pos: 0 });
        assert.equal(new Set(twice.order).size, 4);
        assert.deepEqual(twice.order.map((i) => twice.items[i]), ['d', 'a', 'd', 'b']);
        assert.deepEqual(twice.items.slice(0, 3), ['a', 'b', 'd'], 'the list keeps its own order');
    });
}
