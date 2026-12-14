import assert from 'node:assert/strict';
import { trackSignature, findDuplicates, dedupeTrackIds, removePlaylistDuplicates } from '../src/app/duplicates.js';
import { collectQueueIds, shuffleArray, shuffleUserQueue, dedupeUserQueue, saveQueueAsPlaylist } from '../src/app/queue-tools.js';
import { jumpTo, jumpOfIndex } from '../src/app/queue-jump.js';

export async function queueDuplicatesTests(test) {
    // A player's queue as music-player keeps it: what was queued by hand, then the context's order after pos.
    const fakePlayer = (user, ctxIds) => {
        let fileUser = user.slice();
        const order = ['now', ...ctxIds];
        let pos = 0;
        let cur = 'now';
        return {
            state: () => ({ track: cur }),
            queue: () => ({ queue: fileUser.slice(), next: order.slice(pos + 1) }),
            removeFromQueue: (i) => { if (i < 0 || i >= fileUser.length) return false; fileUser.splice(i, 1); return true; },
            removeFromNext: (o) => { const idx = pos + 1 + o; if (idx >= order.length) return false; order.splice(idx, 1); return true; },
            playNext: (ids) => { fileUser = ids.concat(fileUser); },
            next: () => { if (fileUser.length) cur = fileUser.shift(); else { pos += 1; cur = order[pos]; } },
            play: () => {},
        };
    };
    await test('queue: a tap on song 6 plays it, the songs before it leave, the ones after follow', () => {
        const p = fakePlayer([], ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
        assert.ok(jumpTo(p, { next: 5 }));
        assert.equal(p.state().track, 's6');
        assert.deepEqual(p.queue().next, ['s7', 's8']);
        assert.deepEqual(p.queue().queue, []);
        const u = fakePlayer(['u1', 'u2', 'u3'], ['c1', 'c2']);
        assert.ok(jumpTo(u, jumpOfIndex(u.queue(), 1)));
        assert.equal(u.state().track, 'u2');
        assert.deepEqual(u.queue().queue, ['u3']);
        assert.deepEqual(u.queue().next, ['c1', 'c2']);
        // A context song while songs are queued by hand: it plays, the queued ones stay after it.
        const m = fakePlayer(['u1'], ['c1', 'c2', 'c3']);
        assert.ok(jumpTo(m, jumpOfIndex(m.queue(), 2)));
        assert.equal(m.state().track, 'c2');
        assert.deepEqual(m.queue().queue, ['u1']);
        assert.deepEqual(m.queue().next, ['c3']);
    });
    await test('duplicates: detects exact ID and cross-source artist+title duplicates', () => {
        const tracks = [
            { id: 'sp:1', title: 'Flashback (Original Mix)', artist: 'Uppermost' },
            { id: 'sc:2', title: 'Beautiful Light', artist: 'Uppermost' },
            { id: 'sp:1', title: 'Flashback (Original Mix)', artist: 'Uppermost' },
            { id: 'sub:3', title: 'Flashback', artist: 'UPPERMOST' },
            { id: 'sp:4', title: 'Passion', artist: 'Uppermost' },
        ];
        assert.equal(trackSignature(tracks[0]), trackSignature(tracks[3]), 'cleanTitle + fold normalizes artist and title');
        const report = findDuplicates(tracks);
        assert.equal(report.totalCount, 2);
        assert.equal(report.exactCount, 1);
        assert.equal(report.nearCount, 1);
        assert.deepEqual(report.removeIndices, [2, 3]);
        assert.deepEqual(report.keptIds, ['sp:1', 'sc:2', 'sp:4']);
        // Songs a source no longer has share one placeholder title: they stay.
        const gone = [1, 2].map((n) => ({ id: 'sub:x:' + n, title: 'Titre indisponible', artist: '', unavailable: true }));
        assert.equal(findDuplicates(gone).totalCount, 0, 'unavailable placeholders are not near duplicates');
    });

    await test('duplicates: removePlaylistDuplicates removes in reverse index order', async () => {
        const items = [
            { id: 'a', title: 'One', artist: 'Artist A' },
            { id: 'b', title: 'Two', artist: 'Artist B' },
            { id: 'a', title: 'One', artist: 'Artist A' },
            { id: 'c', title: 'Two (Remastered 2020)', artist: 'artist b' },
        ];
        const removedPositions = [];
        const fakeLibrary = {
            playlistTracks: async () => items.slice(),
            removeFromPlaylist: async (_pid, pos) => {
                removedPositions.push(pos);
                items.splice(pos, 1);
            },
        };
        const res = await removePlaylistDuplicates(fakeLibrary, 'pl-1');
        assert.equal(res.removed, 2);
        assert.deepEqual(removedPositions, [3, 2]);
        assert.deepEqual(items.map((x) => x.id), ['a', 'b']);
    });

    await test('queue-tools: collectQueueIds, shuffleUserQueue, dedupeUserQueue, saveQueueAsPlaylist', async () => {
        const catalog = new Map([
            ['t1', { id: 't1', title: 'Alpha', artist: 'Daft' }],
            ['t2', { id: 't2', title: 'Beta', artist: 'Daft' }],
            ['t3', { id: 't3', title: 'Alpha (Official Video)', artist: 'DAFT' }],
            ['t4', { id: 't4', title: 'Gamma', artist: 'Justice' }],
        ]);
        let userQueue = ['t2', 't1', 't3', 't2', 't4'];
        const fakePlayer = {
            state: () => ({ track: 't1' }),
            queue: () => ({ now: 't1', queue: userQueue.slice(), next: ['t4', 't1'], ctx: { title: 'Mix' } }),
            clearQueue: () => { userQueue = []; },
            addToQueue: (ids) => { userQueue.push(...ids); },
            getTrack: (id) => catalog.get(id) || null,
        };
        const fakeLibrary = {
            getTrackSync: (id) => catalog.get(id) || null,
            createPlaylist: async (name) => ({ id: 'pl-new', title: name }),
            addToPlaylist: async (pid, ids) => {
                fakeLibrary.saved = { pid, ids };
                return { added: ids.length };
            },
        };

        // collectQueueIds deduplicates current + queue + next
        const allIds = collectQueueIds(fakePlayer);
        assert.deepEqual(allIds, ['t1', 't2', 't3', 't4']);

        // dedupeUserQueue removes exact ('t1' seeded by now, duplicate 't2') and fuzzy ('t3' matches 't1')
        const deduped = dedupeUserQueue(fakePlayer, fakeLibrary);
        assert.equal(deduped.removed, 3);
        assert.deepEqual(userQueue, ['t2', 't4']);

        // shuffleUserQueue reorders userQueue with deterministic rng
        const shuffled = shuffleUserQueue(fakePlayer, () => 0);
        assert.equal(shuffled.count, 2);
        assert.deepEqual(new Set(shuffled.ids), new Set(['t2', 't4']));

        // saveQueueAsPlaylist creates a playlist with collected IDs
        const saved = await saveQueueAsPlaylist(fakeLibrary, fakePlayer, 'Ma file du soir');
        assert.ok(saved);
        assert.equal(saved.playlist.title, 'Ma file du soir');
        assert.equal(saved.count, 3);
        assert.deepEqual(fakeLibrary.saved, { pid: 'pl-new', ids: ['t1', 't4', 't2'] });
    });

    await test('queue-tools: dedupeTrackIds and shuffleArray edge cases', () => {
        const res = dedupeTrackIds(['x', 'y', 'x', '', null]);
        assert.deepEqual(res.keptIds, ['x', 'y']);
        assert.equal(res.removedCount, 1);
        assert.deepEqual(shuffleArray([1]), [1]);
    });
}
