// Découvrir's seeds, the review's fixes: a seed built again is 'kept' once,
// the journal keeps what still hides a song, the SoundCloud likes are never
// reloaded to pick seeds, a take is a whole word, a kept page cut to fit says
// so. Run by scripts/check.mjs; no network (a fake library and db).

import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

const DAY = 86400000;
const D = 20389; // 2025-10-28 (UTC)
const at = (day, h = 12) => day * DAY + h * 3600000;
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
function fakeDb(init = {}) {
    const m = new Map(Object.entries(init));
    return {
        m,
        settings: {
            async get(k, f = null) { return m.has(k) ? clone(m.get(k)) : f; },
            async set(k, v) { m.set(k, clone(v)); },
        },
    };
}
const song = (i, artist = `Artist ${i}`, extra = {}) => ({ id: `sub:jf:${i}`, title: `Song ${i}`, artist, durationMs: 200000, cover: `c${i}`, ...extra });

export async function discoverSeedsFixesTests(test) {
    const S = await import('../src/app/discover-seeds.js');
    const { createShownLog, markShown, markPlayed, pruneShown, shownFactor, SHOWN_KEY } = await import('../src/app/discover-shown.js');
    const C = await import('../src/app/discover-cache.js');

    // A library with nothing but likes, recent plays and a SoundCloud likes list.
    function fakeLibrary({ held = null, recent = 6 } = {}) {
        const calls = { playlist: 0, recent: 0 };
        const plays = Array.from({ length: recent }, (_, i) => song(i, `Recent ${i}`));
        return {
            calls,
            recentPlays: async () => { calls.recent++; return plays.map((t, i) => ({ trackId: t.id, startedAt: at(D) - i * 3600000, track: t })); },
            likedTracks: () => [song(100, 'Liked')],
            getTrackSync: () => null,
            soundcloudUsage: () => ({ search: 0, blocked: false }),
            serverPlaylists: () => [{ id: 'pl:sc:likes', serverId: 'sc', subId: 'likes', title: 'Likes', service: 'soundcloud', count: 2000 }],
            serverPlaylistTracks: async () => { calls.playlist++; return []; },
            cachedPlaylistTracks: (id) => (id === 'pl:sc:likes' ? held : null),
            playlists: [],
            playlistTracks: async () => [],
        };
    }

    await test('discover seeds: a seed built again is « kept » once, then refused, and counts toward the 12', async () => {
        const db = fakeDb();
        let ms = at(D, 9);
        const seeds = S.createDiscoverSeeds({ db, library: fakeLibrary(), now: () => ms, soundcloudOk: () => true });
        assert.equal(await seeds.useSeed('a|b'), 'ask', 'its first build may search');
        assert.equal(await seeds.useSeed('a|b'), 'kept', 'built again: never a search');
        assert.equal(await seeds.useSeed('a|b'), null, 'a third time: not built');
        assert.equal(await seeds.left(), 10, 'the rebuild counts');
        // Kept on the device: a reload of the page does not reset it.
        const again = S.createDiscoverSeeds({ db, library: fakeLibrary(), now: () => ms, soundcloudOk: () => true });
        assert.equal(await again.useSeed('a|b'), null);
        assert.deepEqual(db.m.get(S.SEEDS_KEY).again, ['a|b']);
        // The rebuild of a partial build, 31 min on: the cache and the seeds agree.
        const cache = C.createDiscoverCache({ db, now: () => ms });
        assert.equal(await again.useSeed('c|d'), 'ask');
        await cache.put({ key: 'c|d', seed: { id: 'x', title: 'D', artist: 'C' }, partial: true, lanes: { mix: ['named:x|y'] }, why: {}, names: {}, counts: {} });
        ms += 31 * 60000;
        assert.equal(await cache.redo('c|d'), 'kept');
        assert.equal(await again.useSeed('c|d'), 'kept');
        // Eleven builds, then the twelfth is the last, rebuilds counted.
        for (let i = 0; i < 7; i++) await again.useSeed('k' + i);
        assert.equal(await again.left(), 1);
        assert.equal(await again.useSeed('k0'), 'kept', 'one rebuild left');
        assert.equal(await again.useSeed('new'), null, '12 in all');
        // Tomorrow: all again.
        ms = at(D + 1, 9);
        assert.equal(await again.useSeed('a|b'), 'ask');
    });

    await test('discover seeds: the journal keeps what still hides a song, at some 180 new names a day', () => {
        let log = {};
        const P = 'played|song';
        const H = 'hidden|song';
        for (let d = 0; d < 60; d++) {
            const day = D + d;
            markShown(log, Array.from({ length: 180 }, (_, i) => `n${d}-${i}|x`), day);
            if (d === 0) { markShown(log, [P], day); markPlayed(log, [P], day); }
            if (d <= 2) markShown(log, [H], day);
            log = pruneShown(log, day);
            assert.ok(Object.keys(log).length <= 3000);
            if (d >= 1 && d <= 59) assert.equal(shownFactor(log[P], day), 0, `played on day 0: still hidden on day ${d}`);
            if (d >= 3 && d <= 32) assert.equal(shownFactor(log[H], day), 0, `shown 3 days: still hidden on day ${d}`);
        }
        assert.equal(shownFactor(log[H], D + 33), 1, 'past its 30 days, a new chance');
        // What hides nothing still goes from the oldest.
        assert.ok(Object.keys(log).some((k) => k.startsWith('n59-')) && !Object.keys(log).some((k) => k.startsWith('n30-')));
    });

    await test('discover seeds: an entry of the journal that is not one is left out, never thrown on', async () => {
        const log = { 'a|b': 5, 'c|d': 'x' };
        assert.doesNotThrow(() => markPlayed(log, ['a|b'], D));
        assert.equal(log['a|b'].p, D);
        markShown(log, ['c|d'], D);
        assert.deepEqual(log['c|d'], { d: D, l: D, n: 1 }, 'counted from now on');
        const db = fakeDb({ [SHOWN_KEY]: { 'a|b': 5, 'c|d': [1], 'e|f': { d: D - 1, l: D - 1, n: 1 } } });
        const shown = createShownLog({ db, now: () => at(D) });
        await shown.played(['a|b']);
        const kept = db.m.get(SHOWN_KEY);
        assert.equal(kept['a|b'].p, D);
        assert.ok(!('c|d' in kept) && 'e|f' in kept);
        assert.equal(shown.size, 2);
    });

    await test('discover seeds: the SoundCloud likes as the session holds them, never reloaded; empty reserves read once more', async () => {
        const held = Array.from({ length: 3 }, (_, i) => song(300 + i, `SC ${i}`, { id: `sub:sc:soundcloud:tracks:${i}`, service: 'soundcloud' }));
        const warm = fakeLibrary({ held });
        const liked = await S.likedReserve({ library: warm });
        assert.equal(liked.length, 4, 'his likes and the SoundCloud ones held');
        assert.equal(warm.calls.playlist, 0, 'no request');
        const cold = fakeLibrary({ held: null });
        assert.equal((await S.likedReserve({ library: cold })).length, 1, 'not held: left out');
        assert.equal(cold.calls.playlist, 0, 'cold: still no request');
        // A library without the accessor: no SoundCloud likes, no request.
        const old = { ...fakeLibrary({ held }), cachedPlaylistTracks: undefined };
        assert.equal((await S.likedReserve({ library: old })).length, 1);
        assert.equal(old.calls.playlist, 0);
        // Every reserve empty: read again once, 15 min on, then left for the day.
        const empty = fakeLibrary({ recent: 0 });
        empty.likedTracks = () => [];
        let ms = at(D, 9);
        const seeds = S.createDiscoverSeeds({ db: fakeDb(), library: empty, now: () => ms });
        await seeds.today();
        await seeds.today();
        assert.equal(empty.calls.recent, 1, 'not again at once');
        ms += S.RESERVES_RETRY_MS;
        await seeds.today();
        assert.equal(empty.calls.recent, 2, 'once more, later');
        ms += 5 * S.RESERVES_RETRY_MS;
        await seeds.today();
        await seeds.another('x');
        assert.equal(empty.calls.recent, 2, 'then left for the day');
        ms = at(D + 1, 9);
        await seeds.today();
        assert.equal(empty.calls.recent, 3, 'tomorrow: read again');
    });

    await test('discover seeds: a take is a whole word, in brackets or after the dash (not « Demons », « Demon Days »)', () => {
        for (const title of ['Demons', 'Obsession', 'Possession', 'Alive', 'Delivery', 'Olive', 'Live Forever', 'Demolition Man', 'Song (Radio Edit)'])
            assert.equal(S.notASeed({ title }), false, title);
        assert.equal(S.notASeed({ title: 'Feel Good Inc.', album: 'Demon Days' }), false);
        for (const title of ['Song (Live)', 'Song - Live at Wembley', 'Song [Demo]', 'Song (Karaoké Version)', 'Song – Instrumental', 'Song (BBC Session)', 'Song (Live 1999 Remaster)'])
            assert.equal(S.notASeed({ title }), true, title);
        assert.equal(S.notASeed({ title: 'Song', album: 'Live at Pompeii' }), true);
        assert.equal(S.notASeed({ title: 'Song', album: 'The Peel Sessions' }), true);
    });

    await test('discover seeds: seven seeds a day stay whole as long as they can; a cut entry says so, the one kept stays whole', async () => {
        const hex = (n, k) => ((n * 2654435761) >>> 0).toString(16).padStart(8, '0').repeat(k).slice(0, 8 * k);
        const snaps = new Map();
        const realistic = (s) => {
            const sc = Array.from({ length: 15 }, (_, i) => `sub:sc-3f9a2c:soundcloud:tracks:${1200000000 + s * 100 + i}`);
            const jf = Array.from({ length: 8 }, (_, i) => `sub:jf-0a1b2c:${hex(s * 10 + i, 4)}`);
            const named = Array.from({ length: 40 }, (_, i) => `named:artist ${s}-${i}|a song title ${i}`);
            for (const id of sc) snaps.set(id, { id, source: 'sub', serverId: 'sc-3f9a2c', title: 'An Upload Title (Original Mix)', artist: 'Some Producer', durationMs: 245000, cover: `https://i1.sndcdn.com/artworks-${hex(9, 2).slice(0, 12)}-t500x500.jpg`, service: 'soundcloud', access: 'playable', permalinkUrl: 'https://soundcloud.com/some-producer/an-upload-title-original-mix', uploader: 'Some Producer', uploaderUrl: 'https://soundcloud.com/some-producer' });
            for (const id of jf) snaps.set(id, { id, source: 'sub', title: 'A Song On His Server', artist: 'Band Name', album: 'The Album Name', durationMs: 231000, cover: `https://jellyfin.home.example/Items/${hex(6, 4)}/Images/Primary?maxWidth=300&tag=${hex(8, 4)}`, suffix: 'flac' });
            for (const id of named) snaps.set(id, { id, title: 'A Song Title', artist: 'Artist Name', durationMs: 214000, cover: 'https://e-cdns-images.dzcdn.net/images/cover/' + hex(2, 4) + '/250x250-000000-80-0-0.jpg', source: 'ghost', access: 'elsewhere' });
            const lanes = { mix: [...sc.slice(0, 5), ...jf.slice(0, 2), ...named.slice(0, 17)], soundcloud: sc, lastfm: [...jf.slice(0, 3), ...named.slice(0, 9)], listenbrainz: named.slice(6, 26), deezer: [...named.slice(22, 32), ...jf.slice(3, 5)], peers: [...named.slice(32, 40), ...jf.slice(5, 7)] };
            const all = [...new Set(Object.values(lanes).flat())];
            const why = Object.fromEntries(all.map((id, i) => [id, { seed: { id: jf[0], title: 'Seed', artist: 'Seed Artist' }, parts: [{ s: 'lastfm', r: (i % 30) + 1, n: 30, p: 1.94, f: 1.12 }], fb: 0, fbp: 0, score: 3.01, own: false, from: { kind: 'sub', name: 'Jellyfin' }, at: at(D) }]));
            const names = Object.fromEntries(named.filter((id) => all.includes(id)).map((id) => [id, { state: 'search', key: id.slice(6), durationMs: 214000 }]));
            return { key: `seed${s}`, seed: { id: jf[0], title: 'Seed', artist: 'Seed Artist', cover: '' }, partial: false, lanes, why, names, counts: { listenbrainz: { names: 50 } } };
        };
        const db = fakeDb();
        let ms = at(D);
        const cache = C.createDiscoverCache({ db, now: () => ms, snapshot: (id) => snaps.get(id) || null });
        const keys = [];
        for (let s = 0; s < 7; s++) {
            ms += 60000;
            keys.push('seed' + s);
            await cache.put(realistic(s), { current: keys.slice() });
            assert.ok(C.pageBytes(db.m.get(C.PAGE_KEY)) <= C.PAGE_MAX_BYTES);
            const mine = await cache.entry('seed' + s);
            assert.deepEqual(mine.lanes, realistic(s).lanes, `seed ${s + 1}, the one just built: its lanes whole`);
            assert.deepEqual(mine.why, realistic(s).why, 'and its whys');
            assert.ok(!mine.trimmed);
            for (let o = 0; o <= s; o++) {
                const e = await cache.entry('seed' + o);
                assert.ok(e, `seed ${o + 1} kept with ${s + 1} built`);
                const whole = isDeepStrictEqual(e.lanes, realistic(o).lanes) && isDeepStrictEqual(e.why, realistic(o).why);
                assert.ok(whole || e.trimmed, `seed ${o + 1} with ${s + 1} built: whole, or it says it is not`);
                assert.equal(await cache.redo('seed' + o), e.trimmed ? 'kept' : null, 'a cut one is rebuilt, kept');
                if (s < 5) assert.deepEqual(e.lanes, realistic(o).lanes, `${s + 1} seeds: every lane whole`);
            }
        }
        // A packed page alone: the one kept loses nothing while others can give.
        const page = C.packPage({ day: D, lbMode: 'easy', seeds: [0, 1, 2, 3, 4, 5, 6, 7].map((s) => ({ ...realistic(s), at: s })), snaps: Object.fromEntries([...snaps].map(([id, v]) => [id, C.slimSnapshot(id, v)])), keep: 'seed0' });
        const first = C.unpackEntry(page.seeds.find((e) => e.key === 'seed0'), page.snaps);
        assert.deepEqual(first.lanes, realistic(0).lanes, 'kept whole, though the oldest');
        assert.ok(!first.trimmed);
    });
}
