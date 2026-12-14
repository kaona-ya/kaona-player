// A playlist's duplicates: the strict rule of duplicates.js for
// playlists, and the Spotify clean-up of spotify-dedupe.js against a fake Spotify that takes a song out by its
// address (every row of it, as the 2026 Web API does): order kept, each song once, the first round checked
// against a re-read, a journal per playlist so a stop never loses a song nor adds one twice.

import assert from 'node:assert/strict';
import { findDuplicates, strictSignature } from '../src/app/duplicates.js';
import { planSpotifyDedupe, roundOf, runSpotifyDedupe, resumeSpotifyDedupe, storageJournals } from '../src/app/spotify-dedupe.js';

// The fake Spotify playlist: its rows (song ids, null for a row without a song), DELETE by address (every row of
// the song), POST at a place; `ignorePosition`: a Spotify that adds at the end whatever it is told.
function fakeSpotify(rows, { failAddAfter = Infinity, failRemove = false, ignorePosition = false } = {}) {
    const state = { rows: rows.slice(), calls: [], adds: 0, reads: 0 };
    return {
        state,
        read: async () => { state.reads += 1; return state.rows.slice(); },
        remove: async (ids) => {
            assert.ok(ids.length <= 100, 'Spotify takes 100 at most');
            if (failRemove) { const e = new Error('server'); e.status = 502; throw e; }
            state.calls.push(['DELETE', ids.slice()]);
            const out = new Set(ids);
            state.rows = state.rows.filter((id) => !(id && out.has(id)));
        },
        add: async (ids, position) => {
            if (state.adds >= failAddAfter) { const e = new Error('quota'); e.status = 429; throw e; }
            state.adds += 1;
            state.calls.push(['POST', ids.slice(), position]);
            assert.ok(position >= 0 && position <= state.rows.length, `position ${position} within ${state.rows.length}`);
            state.rows.splice(ignorePosition ? state.rows.length : position, 0, ...ids);
        },
    };
}
// The device's storage, as localStorage.
function memStorage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
// What a playlist should be after: each song at its first row only, every other row where it was.
const expected = (rows) => { const seen = new Set(); return rows.filter((id) => !id || (seen.has(id) ? false : (seen.add(id), true))); };

export async function spotifyDedupeTests(test) {
    await test('duplicates (playlists, strict): a live, remix or remastered version stays another song', () => {
        const tracks = [
            { id: 'a', title: 'Two', artist: 'B', durationMs: 200000 },
            { id: 'b', title: 'Two (Remastered 2020)', artist: 'B', durationMs: 200000 },
            { id: 'c', title: 'Two (Live)', artist: 'B', durationMs: 200500 },
            { id: 'd', title: 'Two (feat. X)', artist: 'B, X', durationMs: 201500 },
            { id: 'e', title: 'Two', artist: 'B' },
            { id: 'f', title: 'Two', artist: 'B', durationMs: 204000 },
            { id: 'a', title: 'Two', artist: 'B', durationMs: 200000 },
            { id: 'g', title: 'Other', artist: 'Z', isrc: 'usx1', durationMs: 100000 },
            { id: 'h', title: 'Autre titre', artist: 'Z', isrc: 'USX1', durationMs: 100000 },
        ];
        const r = findDuplicates(tracks, { strict: true });
        // d: the same song with its guest (first artist, title without « feat. »); a twice; h: the same ISRC.
        assert.deepEqual(r.removeIndices, [3, 6, 8]);
        assert.equal(r.exactCount, 1);
        assert.equal(r.nearCount, 2);
        // e (no duration) and f (4 s longer) stay: the strict rule wants the duration known, 3 s apart at most.
        assert.deepEqual(r.keptIds, ['a', 'b', 'c', 'e', 'f', 'g']);
        assert.equal(strictSignature({ title: 'Song [ft. Someone]', artist: 'Main & Other' }), strictSignature({ title: 'Song', artist: 'Main' }));
        // The default rule (queue, local files) is unchanged: a remaster matches.
        assert.equal(findDuplicates(tracks.slice(0, 2)).totalCount, 1);
    });

    await test('spotify dedupe: the plan and each round put back every song at its first row', () => {
        const rows = ['a', 'b', 'a', null, 'c', 'b', 'a', 'd'];
        assert.deepEqual(planSpotifyDedupe(rows), { songs: ['a', 'b'], extra: 3 });
        const { after, adds } = roundOf(rows, ['a', 'b']);
        assert.deepEqual(after, ['a', 'b', null, 'c', 'd']);
        // a and b side by side: one call.
        assert.deepEqual(adds, [{ ids: ['a', 'b'], position: 0 }]);
        assert.deepEqual(roundOf(['x', 'a', 'y', 'a', 'b', 'z', 'b'], ['a', 'b']).adds, [{ ids: ['a'], position: 1 }, { ids: ['b'], position: 3 }]);
    });

    await test('spotify dedupe: a long playlist, 630 rows, 200 duplicates, against a fake Spotify', async () => {
        // 430 songs; 200 more rows repeat some of them, spread through the list.
        const songs = Array.from({ length: 430 }, (_, i) => 's' + i);
        const rows = songs.slice();
        for (let k = 0; k < 200; k++) rows.splice(Math.min(rows.length, 3 + k * 3), 0, songs[(k * 7) % 150]);
        rows.splice(10, 0, null); rows.splice(300, 0, null); // a local file, a song taken down
        const sp = fakeSpotify(rows);
        const journals = storageJournals(memStorage());
        const seen = [];
        const res = await runSpotifyDedupe({ playlistId: 'rr', read: sp.read, remove: sp.remove, add: sp.add, journal: journals.of('rr'), onProgress: (p) => seen.push(p) });
        assert.deepEqual(sp.state.rows, expected(rows));
        assert.equal(sp.state.rows.filter(Boolean).length, 430);
        assert.equal(res.removed, 200);
        assert.equal(res.complete, true);
        assert.equal(res.mismatch, false);
        assert.deepEqual(journals.pending(), [], 'nothing left pending');
        assert.deepEqual(seen.at(-1), { done: res.songs, total: res.songs });
        // The first round is one song, read again after it; then rounds of 25; read at the start and the end.
        const deletes = sp.state.calls.filter((c) => c[0] === 'DELETE');
        assert.equal(deletes[0][1].length, 1);
        assert.equal(deletes.length, 1 + Math.ceil((res.songs - 1) / 25));
        assert.equal(sp.state.reads, 3);
    });

    await test('spotify dedupe: a Spotify that does not put a song back at its place stops after one song', async () => {
        const rows = ['a', 'b', 'a', 'c', 'b', 'd', 'c'];
        const sp = fakeSpotify(rows, { ignorePosition: true });
        const journals = storageJournals(memStorage());
        const res = await runSpotifyDedupe({ playlistId: 'p', read: sp.read, remove: sp.remove, add: sp.add, journal: journals.of('p') });
        assert.equal(res.mismatch, true);
        assert.equal(res.complete, false);
        assert.equal(res.songs, 1);
        // a once (at the end, where this Spotify put it), b and c untouched, nothing pending.
        assert.deepEqual(sp.state.rows, ['b', 'c', 'b', 'd', 'c', 'a']);
        assert.deepEqual(journals.pending(), []);
    });

    await test('spotify dedupe: stopped between taking out and putting back, the songs come back at the next start', async () => {
        const rows = ['a', 'x', 'a', 'b', 'y', 'b', 'c', 'c'];
        const sp = fakeSpotify(rows, { failAddAfter: 2 });
        const journals = storageJournals(memStorage());
        await assert.rejects(runSpotifyDedupe({ playlistId: 'p', read: sp.read, remove: sp.remove, add: sp.add, journal: journals.of('p') }), /quota/);
        // a was done (first round), then b and c taken out: one of them put back, the other kept in the journal.
        assert.deepEqual(journals.pending(), ['p']);
        assert.ok(!sp.state.rows.includes('c'));
        const add = async (ids, position) => { sp.state.rows.splice(position, 0, ...ids); };
        const n = await resumeSpotifyDedupe({ playlistId: 'p', add, journal: journals.of('p'), rows: await sp.read() });
        assert.equal(n, 1);
        assert.deepEqual(sp.state.rows, ['a', 'x', 'b', 'y', 'c']);
        assert.deepEqual(journals.pending(), []);
    });

    await test('spotify dedupe: a playlist stopped half-way keeps its songs to put back while another one is cleaned', async () => {
        const storage = memStorage();
        const A = fakeSpotify(['a1', 'a2', 'a1', 'a3', 'a2', 'a4', 'a3'], { failAddAfter: 1 });
        await assert.rejects(runSpotifyDedupe({ playlistId: 'A', read: A.read, remove: A.remove, add: A.add, journal: storageJournals(storage).of('A'), batch: 5 }), /quota/);
        assert.ok(!A.state.rows.includes('a2') && !A.state.rows.includes('a3'), 'a2 and a3 out of A for now');
        const B = fakeSpotify(['b1', 'b1', 'b2']);
        const rb = await runSpotifyDedupe({ playlistId: 'B', read: B.read, remove: B.remove, add: B.add, journal: storageJournals(storage).of('B') });
        assert.equal(rb.complete, true);
        assert.deepEqual(B.state.rows, ['b1', 'b2']);
        // A's songs are still in its journal, and come back at their places.
        const journals = storageJournals(storage);
        assert.deepEqual(journals.pending(), ['A']);
        const n = await resumeSpotifyDedupe({ playlistId: 'A', add: async (ids, position) => { A.state.rows.splice(position, 0, ...ids); }, journal: journals.of('A'), rows: A.state.rows.slice() });
        assert.equal(n, 2);
        assert.deepEqual(A.state.rows, ['a1', 'a2', 'a3', 'a4']);
        assert.deepEqual(journals.pending(), []);
    });

    await test('spotify dedupe: a put back already done, or a DELETE that failed, is never added twice', async () => {
        // The DELETE failed after the journal was saved: the songs never left, the resume adds nothing.
        const sp = fakeSpotify(['a', 'b', 'a'], { failRemove: true });
        const journals = storageJournals(memStorage());
        await assert.rejects(runSpotifyDedupe({ playlistId: 'p', read: sp.read, remove: sp.remove, add: sp.add, journal: journals.of('p') }), /server/);
        assert.deepEqual(journals.pending(), ['p']);
        assert.equal(await resumeSpotifyDedupe({ playlistId: 'p', add: sp.add, journal: journals.of('p'), rows: await sp.read() }), 0);
        assert.deepEqual(sp.state.rows, ['a', 'b', 'a']);
        assert.deepEqual(journals.pending(), []);
        // Put back, then the app closed before the journal said so: the run that follows does not add it again.
        const j = journals.of('q');
        j.save({ playlistId: 'q', adds: [{ ids: ['a'], position: 0 }, { ids: ['c'], position: 2 }] });
        const q = fakeSpotify(['a', 'b']);
        const res = await runSpotifyDedupe({ playlistId: 'q', read: q.read, remove: q.remove, add: q.add, journal: j });
        assert.equal(res.back, 1);
        assert.deepEqual(q.state.rows, ['a', 'b', 'c']);
        // Another playlist's journal is not this one's.
        assert.equal(await resumeSpotifyDedupe({ playlistId: 'other', add: q.add, journal: journals.of('q'), rows: [] }), 0);
    });

    await test('spotify dedupe: `stop` (the quota pause) ends between rounds, nothing left out', async () => {
        const rows = Array.from({ length: 60 }, (_, i) => 'k' + (i % 30));
        const sp = fakeSpotify(rows);
        const journals = storageJournals(memStorage());
        let rounds = 0;
        const res = await runSpotifyDedupe({ playlistId: 'p', read: sp.read, remove: async (ids) => { rounds += 1; await sp.remove(ids); }, add: sp.add, journal: journals.of('p'), batch: 10, stop: () => rounds >= 2 });
        assert.equal(res.complete, false);
        assert.equal(res.mismatch, false);
        assert.equal(res.songs, 11);
        assert.equal(res.removed, 11);
        assert.deepEqual(journals.pending(), []);
        // Every song still there, the 19 not reached still twice.
        assert.equal(new Set(sp.state.rows).size, 30);
        assert.equal(sp.state.rows.length, 49);
    });
}
