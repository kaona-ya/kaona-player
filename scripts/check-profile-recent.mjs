// « Activité récente » of his profile (src/app/profile-recent.js, Lucas, 25 Nov.): this device's listens with
// his Last.fm scrobbles, one listen once, each song once, newest first. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { recentMusic, withRecentSongs, foundMoreSongs, RECENT_TOLERANCE_MS } from '../src/app/profile-recent.js';

const MIN = 60000;

export async function profileRecentTests(test) {
    const t0 = new Date(2026, 10, 25, 20, 0).getTime();
    const a = { id: 'local:a', title: 'Lever', artist: 'Lumière', album: 'Aurore', cover: 'a.jpg' };
    const b = { id: 'local:b', title: 'Nuit', artist: 'Lumière', album: 'Aurore', cover: 'b.jpg' };
    const plays = [
        { startedAt: t0 - 6 * 24 * 60 * MIN, track: a },
        { startedAt: t0 - 6 * 24 * 60 * MIN - 5 * MIN, track: b },
        { startedAt: t0 - 7 * 24 * 60 * MIN, track: a },
    ];

    await test('profile recent: without Last.fm, the list of before (each song once, the newest plays)', () => {
        for (const lf of [null, undefined, [], [{ title: '' }]]) {
            const r = recentMusic(plays, lf);
            assert.deepEqual(r.map((x) => [x.kind, x.tr.id, x.at]), [['music', 'local:a', plays[0].startedAt], ['music', 'local:b', plays[1].startedAt]]);
        }
        assert.equal(recentMusic(plays, null, { limit: 1 }).length, 1);
    });

    await test('profile recent: the iPhone\'s scrobbles come first, a listen heard here and scrobbled is one row', () => {
        const lf = [
            { title: 'Ailleurs', artist: 'Quelqu\'un', album: 'Loin', cover: '', at: t0 - 10 * MIN, live: false },
            { title: 'Encore', artist: 'Quelqu\'un', album: '', cover: 'e.jpg', at: t0 - 2 * MIN, live: true },
            // The same listen as this device's (Last.fm a few seconds / minutes off, another case): melted.
            { title: 'lever', artist: 'LUMIÈRE', album: 'Aurore', cover: '', at: plays[0].startedAt + 3 * MIN },
            { title: 'Nuit', artist: 'Lumière', album: '', cover: '', at: plays[1].startedAt + 2000 },
            // Ailleurs again yesterday: the song is already in the list.
            { title: 'Ailleurs', artist: 'Quelqu\'un', at: t0 - 24 * 60 * MIN },
        ];
        const r = recentMusic(plays, lf);
        assert.deepEqual(r.map((x) => (x.kind === 'music' ? x.tr.id : x.x.title)), ['Encore', 'Ailleurs', 'local:a', 'local:b']);
        assert.equal(r[0].kind, 'lastfm');
        assert.equal(r[0].x.live, true);
        assert.equal(r[0].x.cover, 'e.jpg');
        assert.ok(r.every((x, i) => !i || r[i - 1].at >= x.at), 'newest first');
        // The device's copy is kept, with its song.
        assert.equal(r[2].kind, 'music');
        assert.equal(r[2].tr, a);
    });

    await test('profile recent: the same song further apart than the tolerance is the song once still; the limit holds', () => {
        const lf = [{ title: 'Lever', artist: 'Lumière', at: plays[0].startedAt + RECENT_TOLERANCE_MS + MIN }];
        const r = recentMusic(plays, lf);
        // The scrobble is the newer listen (the iPhone): the library's song at the scrobble's time, once.
        assert.deepEqual(r.map((x) => x.kind + ':' + (x.tr ? x.tr.id : x.x.title)), ['music:local:a', 'music:local:b']);
        assert.equal(r[0].at, lf[0].at);
        assert.equal(r[0].tr, a);
        // A song unknown here: by its name.
        const u = recentMusic(plays, [{ title: 'Inconnu', artist: 'Personne', at: t0 }]);
        assert.deepEqual(u.map((x) => x.kind + ':' + (x.tr ? x.tr.id : x.x.title)), ['lastfm:Inconnu', 'music:local:a', 'music:local:b']);
        const many = Array.from({ length: 20 }, (_, i) => ({ title: 'T' + i, artist: 'X', at: t0 - i * MIN }));
        assert.equal(recentMusic(plays, many).length, 8);
        assert.equal(recentMusic(plays, many, { limit: 3 }).length, 3);
        // A scrobble without a date (never on page 1, but) is left out.
        assert.equal(recentMusic([], [{ title: 'Sans date', artist: 'X', at: null }]).length, 0);
    });

    await test('profile recent: the newest listens whose song this session had not loaded are asked for by their id', async () => {
        const day = 24 * 60 * MIN;
        const sp = { id: 'sp:today', title: 'Aujourd’hui', artist: 'Quelqu’un' };
        const sub = { id: 'sub:nas:yday', title: 'Hier', artist: 'Lumière' };
        const loaded = new Map();
        const asked = [];
        const lib = {
            getTrackSync: (id) => loaded.get(id) || null,
            load: async (id) => { asked.push(id); if (id === 'sp:today') loaded.set(id, sp); else if (id === 'sub:nas:yday') loaded.set(id, sub); else if (id === 'sub:off:x') throw new Error('server off'); },
        };
        const rows = [
            { startedAt: t0 - 10 * MIN, trackId: 'sp:today', track: null },
            { startedAt: t0 - 20 * MIN, trackId: 'sp:today', track: null },
            { startedAt: t0 - day, trackId: 'sub:nas:yday', track: null },
            { startedAt: t0 - day - MIN, trackId: 'sub:off:x', track: null },
            { startedAt: t0 - day - 2 * MIN, trackId: 'named:gone', track: null },
            { startedAt: t0 - 7 * day, trackId: 'local:a', track: a },
        ];
        const out = await withRecentSongs(rows, { load: lib.load, getTrackSync: lib.getTrackSync });
        assert.deepEqual(out.map((r) => r.track.id), ['sp:today', 'sp:today', 'sub:nas:yday', 'local:a']);
        assert.deepEqual(asked.sort(), ['named:gone', 'sp:today', 'sub:nas:yday', 'sub:off:x'], 'each id asked once, a known song never');
        // Before, the profile showed the listen of 7 days ago first; now today's.
        const r = recentMusic(out, null);
        assert.equal(r[0].tr.id, 'sp:today');
        assert.equal(r[0].at, t0 - 10 * MIN);
        // At most `max` asked; without a loader, the known ones only.
        const few = [];
        await withRecentSongs(rows, { load: async (id) => { few.push(id); }, getTrackSync: () => null, max: 2 });
        assert.equal(few.length, 2);
        assert.deepEqual((await withRecentSongs(rows, {})).map((x) => x.track.id), ['local:a']);
        assert.deepEqual(await withRecentSongs(null, {}), []);
        // Drawn again when songs were found, even with the newest listen already known (today's local song,
        // yesterday's server songs found now); not when nothing more was found.
        const mixed = [{ startedAt: t0, trackId: 'local:b', track: b }, ...rows];
        const resolved = await withRecentSongs(mixed, { load: lib.load, getTrackSync: lib.getTrackSync });
        assert.equal(resolved[0].track.id, 'local:b');
        assert.equal(foundMoreSongs(mixed, resolved), true);
        assert.equal(foundMoreSongs(mixed, await withRecentSongs(mixed, {})), false);
        assert.equal(foundMoreSongs(null, []), false);
    });

    await test('profile recent: ListenBrainz listens stand in for Last.fm’s scrobbles', () => {
        const lb = [{ source: 'listenbrainz', title: 'Ailleurs', artist: 'Quelqu’un', album: 'Loin', cover: '', at: t0 - 30 * MIN }];
        const r = recentMusic(plays, lb);
        assert.equal(r[0].kind, 'lastfm');
        assert.equal(r[0].x.title, 'Ailleurs');
        assert.equal(r[1].tr.id, 'local:a');
    });
}
