// Lucas' feedback of 13 nov. on Kaona Player's queue tab: the queue as one
// list that can be reordered as a whole (src/app/queue-rows.js planMove),
// « Pas pour moi » that takes the song out of a mix of the day at once
// (src/app/radio.js siftIds, planNope), and the shell's pill that leaves when
// something covers Home (src/app/overlay-signal.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { queueModel, queueRows, planMove, runMove } from '../src/app/queue-rows.js';
import { siftIds, planNope, isDayMix } from '../src/app/radio.js';
import { createKnown } from '../src/app/known.js';
import { COVER_SELECTOR, isCovered, watchCover } from '../src/app/overlay-signal.js';

// The player's two lists as music-player keeps them (fileUser, then the
// context's order from the song playing), with the functions planMove uses.
function fakePlayer(queue, next, { room = 200, tail = Infinity } = {}) {
    const q = { queue: queue.slice(), next: next.slice() };
    const calls = [];
    const ok = (i, n) => Number.isInteger(i) && i >= 0 && i < n;
    return {
        q, calls,
        order: () => [...q.queue, ...q.next],
        moveInQueue(f, t) { calls.push('moveInQueue'); if (!ok(f, q.queue.length) || !ok(t, q.queue.length) || f === t) return false; const [m] = q.queue.splice(f, 1); q.queue.splice(t, 0, m); return true; },
        // `tail`: how many of `next` the player can reach (a repeated list shows its next turn too).
        moveInNext(f, t) { calls.push('moveInNext'); const n = Math.min(q.next.length, tail); if (!ok(f, n) || !ok(t, n) || f === t) return false; const [m] = q.next.splice(f, 1); q.next.splice(t, 0, m); return true; },
        removeFromQueue(i) { calls.push('removeFromQueue'); if (!ok(i, q.queue.length)) return false; q.queue.splice(i, 1); return true; },
        removeFromNext(i) { calls.push('removeFromNext'); if (!ok(i, Math.min(q.next.length, tail))) return false; q.next.splice(i, 1); return true; },
        insertInQueue(ids, at) { calls.push('insertInQueue'); const l = ids.slice(0, Math.max(0, room - q.queue.length)); if (!l.length) return 0; q.queue.splice(Math.max(0, Math.min(q.queue.length, at)), 0, ...l); return l.length; },
        insertInNext(ids, at) { calls.push('insertInNext'); q.next.splice(Math.max(0, Math.min(q.next.length, at)), 0, ...ids); return ids.length; },
    };
}
const resolve = (id) => (id === 'gone' ? null : { id, title: id.toUpperCase(), artist: 'x' });
const rowsOf = (p) => queueRows(queueModel(p.q, { track: 'now' }, resolve));
const moved = (list, from, to) => { const out = list.slice(); const [m] = out.splice(from, 1); out.splice(to, 0, m); return out; };

export async function retours13novTests(test) {
    await test('queue, one list: the rows come in play order, each with its own list and place', () => {
        const p = fakePlayer(['a', 'gone', 'b'], ['c', 'gone', 'd']);
        assert.deepEqual(rowsOf(p).map((r) => [r.lane, r.at, r.t.id]), [['user', 0, 'a'], ['user', 2, 'b'], ['next', 0, 'c'], ['next', 2, 'd']]);
        assert.deepEqual(queueRows(queueModel({}, null, resolve)), []);
    });

    await test('queue, one list: a row dropped anywhere plays at that place, nothing lost, nothing twice', () => {
        // Every move of every list: what the player then plays is the list as dragged.
        for (const [queue, next] of [[['a', 'b', 'c'], ['d', 'e', 'f']], [[], ['d', 'e', 'f']], [['a', 'b', 'c'], []], [['a'], ['d']], [['a', 'b'], ['d', 'e', 'f', 'g']]]) {
            const n = queue.length + next.length;
            for (let from = 0; from < n; from++) {
                for (let to = 0; to < n; to++) {
                    const p = fakePlayer(queue, next);
                    const before = p.order();
                    const ops = planMove(rowsOf(p), from, to);
                    if (from === to) { assert.deepEqual(ops, []); continue; }
                    assert.equal(runMove(p, ops), true, `${queue}|${next} ${from}→${to}`);
                    assert.deepEqual(p.order(), moved(before, from, to), `${queue}|${next} ${from}→${to}: ${JSON.stringify(ops)}`);
                    assert.equal(new Set(p.order()).size, n);
                    assert.ok(ops.length <= 2, 'only the song moved changes list, however long the context');
                }
            }
        }
    });

    await test('queue, one list: which calls, and a song at the seam stays in its own list', () => {
        const rows = rowsOf(fakePlayer(['a', 'b', 'c'], ['d', 'e', 'f']));
        // Inside each list: the player's own move.
        assert.deepEqual(planMove(rows, 0, 1), [{ op: 'moveInQueue', args: [0, 1] }]);
        assert.deepEqual(planMove(rows, 5, 4), [{ op: 'moveInNext', args: [2, 1] }]);
        // A context song up among the queued ones: put in first, then taken out of the context.
        assert.deepEqual(planMove(rows, 4, 1), [{ op: 'insertInQueue', args: [['e'], 1] }, { op: 'removeFromNext', args: [1, { skip: true }] }]);
        assert.deepEqual(planMove(rows, 3, 0), [{ op: 'insertInQueue', args: [['d'], 0] }, { op: 'removeFromNext', args: [0, { skip: true }] }]);
        // A queued song down into the context.
        assert.deepEqual(planMove(rows, 0, 4), [{ op: 'insertInNext', args: [['a'], 2] }, { op: 'removeFromQueue', args: [0] }]);
        assert.deepEqual(planMove(rows, 1, 5), [{ op: 'insertInNext', args: [['b'], 3] }, { op: 'removeFromQueue', args: [1] }]);
        // The seam (after the last queued song, before the first of the context): no conversion.
        assert.deepEqual(planMove(rows, 0, 2), [{ op: 'moveInQueue', args: [0, 2] }], 'a queued song dropped last of the queued ones');
        assert.deepEqual(planMove(rows, 5, 3), [{ op: 'moveInNext', args: [2, 0] }], 'a context song dropped first of the context');
        assert.deepEqual(planMove(rows, 2, 2), []);
        assert.deepEqual(planMove(rows, -1, 2), []);
        assert.deepEqual(planMove(rows, 0, 6), []);
        // A hidden song (the catalog lost it) keeps the places right.
        const holes = fakePlayer(['a', 'gone', 'b'], ['gone', 'c', 'd']);
        assert.deepEqual(planMove(rowsOf(holes), 3, 0), [{ op: 'insertInQueue', args: [['d'], 0] }, { op: 'removeFromNext', args: [2, { skip: true }] }]);
        assert.equal(runMove(holes, planMove(rowsOf(holes), 3, 0)), true);
        assert.deepEqual(holes.order(), ['d', 'a', 'gone', 'b', 'gone', 'c']);
    });

    await test('queue, one list: a move the player refuses loses nothing', () => {
        // The queue is full: the song is not put in, so it is not taken out of the context.
        const full = fakePlayer(['a', 'b'], ['c', 'd'], { room: 2 });
        assert.equal(runMove(full, planMove(rowsOf(full), 3, 0)), false);
        assert.deepEqual(full.order(), ['a', 'b', 'c', 'd']);
        assert.deepEqual(full.calls, ['insertInQueue'], 'stopped at the step refused');
        // A repeated list: the rows of its next turn cannot be moved inside the context.
        const loop = fakePlayer([], ['c', 'd', 'c2', 'd2'], { tail: 2 });
        assert.equal(runMove(loop, planMove(rowsOf(loop), 3, 0)), false);
        assert.deepEqual(loop.order(), ['c', 'd', 'c2', 'd2']);
        // Queued by hand from that next turn: it plays there, and stays in the list's next turn.
        const loop2 = fakePlayer(['a', 'b'], ['c', 'd', 'c2'], { tail: 2 });
        assert.equal(runMove(loop2, planMove(rowsOf(loop2), 4, 1)), false);
        assert.deepEqual(loop2.order(), ['a', 'c2', 'b', 'c', 'd', 'c2']);
        assert.equal(runMove(fakePlayer([], []), []), false, 'nothing to do');
        assert.equal(runMove({}, [{ op: 'moveInQueue', args: [0, 1] }]), false, 'an older player without the call');
    });

    const tracks = {
        m1: { id: 'm1', title: 'One', artist: 'Bonobo' }, m2: { id: 'm2', title: 'Two', artist: 'Tycho' },
        m3: { id: 'm3', title: 'Three', artist: 'Bonobo feat. Rhye' }, m4: { id: 'm4', title: 'Four', artist: 'Four Tet' },
    };
    const trackOf = (id) => tracks[id] || null;
    const memoryDb = () => { const s = new Map(); return { settings: { get: async (k, d = null) => (s.has(k) ? s.get(k) : d), set: async (k, v) => { s.set(k, v); } } }; };

    await test('« pas pour moi » (17 nov.): this song leaves a list in hand at once; this artist, its own song always, the others mostly', async () => {
        const known = createKnown({ library: { artists: () => [] }, kaona: null, db: memoryDb() });
        const ids = ['m1', 'm2', 'lost', 'm3', 'm4'];
        assert.deepEqual(siftIds(ids, trackOf, known.isNope), ids, 'nothing set aside yet');
        await known.nope(tracks.m1);
        assert.deepEqual(siftIds(ids, trackOf, known.isNope), ['m2', 'lost', 'm3', 'm4'], 'the song only; one the library lost stays');
        await known.nope(tracks.m4, 'artist');
        assert.equal(known.isNope('Four Tet', 'Four'), true, 'the song named, always');
        // The artist's other songs: about one in four passes, not the same ones each day.
        const titles = Array.from({ length: 400 }, (_, i) => 'Song ' + i);
        const pass = (day) => titles.filter((x) => !known.isNope('Four Tet', x, day));
        const d1 = pass(20000);
        const d2 = pass(20001);
        assert.ok(d1.length > 60 && d1.length < 140, 'about a quarter: ' + d1.length);
        assert.notDeepEqual(d1, d2, 'another quarter the next day');
        assert.deepEqual(pass(20000), d1, 'the same all day');
        assert.equal(known.isNope('Bonobo', 'Another'), false, 'a song set aside leaves its artist alone');
        assert.deepEqual(siftIds([], trackOf, known.isNope), []);
    });

    await test('« pas pour moi » on a song of the mix playing: out of what comes next, skipped when it plays', () => {
        for (const key of ['mix:daily', 'mix:discover', 'mix:hour']) assert.equal(isDayMix(key), true, key);
        for (const key of ['album:3', 'radio:m1', 'playlist:mix', '', null, undefined]) assert.equal(isDayMix(key), false, String(key));
        const out = (id) => id === 'm1' || id === 'm3'; // Bonobo set aside
        const mix = { ctx: { key: 'mix:daily' }, queue: ['m4', 'm1', 'm2', 'm1'], next: ['m2', 'm3', 'm1', 'm4', 'm3'] };
        // From a row of the mix's page or of the queue: another song plays on.
        assert.deepEqual(planNope(mix, { track: 'm2' }, tracks.m1, out), { dropNext: ['m3', 'm1'], dropQueue: [3, 1], skip: false });
        // From the « … » of the song playing.
        assert.deepEqual(planNope(mix, { track: 'm1' }, tracks.m1, out), { dropNext: ['m3', 'm1'], dropQueue: [3, 1], skip: true });
        // Another song of the same artist plays: it goes on (only the song named is skipped).
        assert.equal(planNope(mix, { track: 'm3' }, tracks.m1, out).skip, false);
        // An album, a playlist, a song's radio: he chose those songs, nothing leaves.
        const none = { dropNext: [], dropQueue: [], skip: false };
        assert.deepEqual(planNope({ ...mix, ctx: { key: 'album:9' } }, { track: 'm1' }, tracks.m1, out), none);
        assert.deepEqual(planNope({ ...mix, ctx: { key: 'radio:m1' } }, { track: 'm1' }, tracks.m1, out), none);
        assert.deepEqual(planNope(null, null, tracks.m1, out), none);
        assert.deepEqual(planNope(mix, { track: 'm1' }, null, out), none);
        // Not recorded (a song without an artist): nothing leaves, nothing is skipped.
        assert.deepEqual(planNope(mix, { track: 'm1' }, tracks.m1, () => false), none);
    });

    // A page reduced to what isCovered and watchCover read.
    function fakePage(layers = new Set()) {
        const watchers = [];
        const doc = { body: {}, layers, querySelector: (sel) => (sel === COVER_SELECTOR && layers.size ? {} : null) };
        const win = { MutationObserver: class { constructor(cb) { this.cb = cb; watchers.push(this); } observe() {} disconnect() { watchers.splice(watchers.indexOf(this), 1); } } };
        const change = async (fn) => { fn(); for (const w of watchers) w.cb(); await Promise.resolve(); await Promise.resolve(); };
        return { doc, win, change };
    }

    await test('Kaona Player: the music tells the shell what covers its page, read from the page each time', async () => {
        for (const sel of ['.mp-npfs.is-on', '.asheet-wrap.is-on', 'dialog[open]', '#kaona.is-menu-open', '.ask-veil', '.k-rnp.is-on']) assert.ok(COVER_SELECTOR.includes(sel), sel);
        // What takes the whole window behind a veil (Lucas, 21 Nov.): a cover opened large, the shortcuts, the palette.
        for (const sel of ['.k-czoom', '.keys-veil']) assert.ok(COVER_SELECTOR.split(', ').includes(sel), sel);
        const { readFileSync } = await import('node:fs');
        const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
        assert.match(read('src/app/cover-zoom.js'), /class: 'k-czoom'/, 'the cover opened large is that layer');
        assert.match(read('src/app/shortcuts-help.js'), /class: 'keys-veil'/);
        assert.match(read('src/app/command-palette.js'), /class: 'keys-veil cmd-palette-veil'/);
        const { doc, win, change } = fakePage();
        const said = [];
        let shell = null; // not there yet (the frame can start first)
        const stop = watchCover({ doc, win, shell: () => shell });
        assert.equal(win.__kaonaCovered, false);
        assert.deepEqual(said, []);
        // The « now playing » screen opens before the shell is there: said once it is.
        await change(() => doc.layers.add('np'));
        assert.equal(win.__kaonaCovered, true, 'the shell reads it when it wires the frame');
        shell = { setCovered: (mode, on) => said.push([mode, on]) };
        await change(() => doc.layers.add('sheet'));
        assert.deepEqual(said, [['music', true]]);
        // A sheet closes over the open player: still covered, nothing said again.
        await change(() => doc.layers.delete('sheet'));
        assert.deepEqual(said, [['music', true]]);
        // The player closes (its button, a drag, a route: the class goes either way).
        await change(() => doc.layers.delete('np'));
        assert.deepEqual(said, [['music', true], ['music', false]]);
        assert.equal(isCovered(doc), false);
        stop();
        await change(() => doc.layers.add('np'));
        assert.equal(said.length, 2, 'stopped');
        // No observer (an old webview), no shell: Kaona Music alone, nothing breaks.
        assert.equal(typeof watchCover({ doc, win: {}, shell: () => null }), 'function');
        assert.equal(isCovered({ querySelector() { throw new Error('x'); } }), false);
    });
}
