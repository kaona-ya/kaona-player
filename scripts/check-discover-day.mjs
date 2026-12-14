// Découvrir's day: the seeds (discover-seeds.js), the memory of what was
// shown (discover-shown.js), the draws (discover-sample.js) and the page
// kept for the day (discover-cache.js). Run by scripts/check.mjs; no
// network (a fake kaona, library and db).

import assert from 'node:assert/strict';

const DAY = 86400000;
const D = 20389; // 2025-10-28 (UTC)
const at = (day, h = 12) => day * DAY + h * 3600000;
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
// db.settings as the stores keep it: what goes in comes back as JSON.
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

export async function discoverDayTests(test) {
    const { seeded, deepSample, lbModeOf, dayOf } = await import('../src/app/discover-sample.js');
    const S = await import('../src/app/discover-seeds.js');
    const { nameKey, createShownLog, markShown, markPlayed, pruneShown, shownFactor, shownHidden, shownCount, SHOWN_KEY } = await import('../src/app/discover-shown.js');
    const C = await import('../src/app/discover-cache.js');

    // ----- Draws -----------------------------------------------------------------

    await test('discover day: the deep sample keeps the top 8 and 7 of ranks 9 to 50, the same for one day and seed', () => {
        const list = Array.from({ length: 80 }, (_, i) => 'r' + (i + 1));
        const a = deepSample(list, `${D}|daft punk|digital love`);
        assert.equal(a.length, 15);
        assert.deepEqual(a.slice(0, 8), list.slice(0, 8), 'the top 8 as they are');
        const ranks = a.slice(8).map((x) => Number(x.slice(1)));
        assert.ok(ranks.every((r) => r >= 9 && r <= 50), 'drawn among ranks 9 to 50: ' + ranks);
        assert.deepEqual(ranks, ranks.slice().sort((x, y) => x - y), 'kept in their rank order');
        assert.equal(new Set(ranks).size, 7);
        assert.deepEqual(deepSample(list, `${D}|daft punk|digital love`), a, 'the same day and seed: the same draw');
        const others = [1, 2, 3].map((k) => deepSample(list, `${D + k}|daft punk|digital love`).slice(8).join());
        assert.ok(others.some((x) => x !== a.slice(8).join()), 'another day digs elsewhere');
        assert.notDeepEqual(deepSample(list, `${D}|m83|midnight city`).slice(8), a.slice(8), 'another seed too');
        assert.deepEqual(deepSample(list.slice(0, 12), 'k'), list.slice(0, 12), 'a short list stays whole');
        assert.deepEqual(deepSample(null, 'k'), []);
        assert.deepEqual(seeded([1, 2, 3, 4, 5], 'x'), seeded([1, 2, 3, 4, 5], 'x'));
    });

    await test('discover day: ListenBrainz’s radio mode turns each day (easy, medium, hard)', () => {
        assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => lbModeOf(D + k)), ['easy', 'medium', 'hard', 'easy', 'medium', 'hard'].map((_, k) => ['easy', 'medium', 'hard'][(D + k) % 3]));
        assert.notEqual(lbModeOf(D), lbModeOf(D + 1));
        assert.equal(dayOf(at(D, 23)), D);
    });

    // ----- Seeds, the draw ------------------------------------------------------------

    const reservesOf = (n, offset = 0) => [
        { pool: 'recent', items: Array.from({ length: n }, (_, i) => S.seedItem(song(offset + i, `Recent ${i}`), 'recent')) },
        { pool: 'liked', items: Array.from({ length: n }, (_, i) => S.seedItem(song(offset + 100 + i, `Liked ${i}`), 'liked')) },
        { pool: 'forgotten', items: Array.from({ length: n }, (_, i) => S.seedItem({ id: '', title: `Old ${i}`, artist: `Forgotten ${i}` }, 'forgotten')) },
    ];

    await test('discover day: the same day gives the same seeds, one per reserve, three artists', () => {
        const reserves = reservesOf(30);
        const a = S.pickSeeds({ reserves, history: [], day: D });
        assert.equal(a.length, 3);
        assert.deepEqual(a.map((s) => s.pool), ['recent', 'liked', 'forgotten']);
        assert.equal(new Set(a.map((s) => s.artistKey)).size, 3);
        // Recorded, the same day draws them again (its own record is not read).
        const history = S.recordSeeds([], a, D);
        assert.deepEqual(S.pickSeeds({ reserves, history, day: D }).map((s) => s.key), a.map((s) => s.key));
        const next = S.pickSeeds({ reserves, history, day: D + 1 });
        assert.equal(next.length, 3);
        assert.ok(next.every((s) => !a.some((x) => x.key === s.key || x.artistKey === s.artistKey)), 'the next day: other seeds, other artists');
    });

    await test('discover day: no seed nor seed artist again within 14 days when the reserves have enough', () => {
        const reserves = reservesOf(20);
        let history = [];
        const seen = [];
        for (let d = D; d < D + 14; d++) {
            const day = S.pickSeeds({ reserves, history, day: d });
            assert.equal(day.length, 3);
            assert.equal(new Set(day.map((s) => s.artistKey)).size, 3, 'three artists on day ' + d);
            seen.push(...day);
            history = S.recordSeeds(history, day, d);
        }
        assert.equal(new Set(seen.map((s) => s.key)).size, 42, '42 different seeds in two weeks');
        assert.equal(new Set(seen.map((s) => s.artistKey)).size, 42);
        assert.equal(history.length, 42);
        // Over the 60 kept, the oldest go.
        for (let d = D + 14; d < D + 20; d++) history = S.recordSeeds(history, S.pickSeeds({ reserves, history, day: d }), d);
        assert.equal(history.length, 60);
    });

    await test('discover day: three artists a day even when one artist fills a reserve', () => {
        const same = (i, pool) => S.seedItem(song(i, 'Jamie xx'), pool);
        const reserves = [
            { pool: 'recent', items: [same(1, 'recent'), same(2, 'recent'), same(3, 'recent'), S.seedItem(song(4, 'Romy'), 'recent')] },
            { pool: 'liked', items: [same(5, 'liked'), same(6, 'liked'), S.seedItem(song(7, 'Four Tet'), 'liked')] },
            { pool: 'lastfmMonth', items: [same(8, 'lastfmMonth')] },
        ];
        const day = S.pickSeeds({ reserves, history: [], day: D });
        assert.equal(day.length, 3);
        assert.equal(new Set(day.map((s) => s.artistKey)).size, 3, day.map((s) => s.artist).join());
    });

    await test('discover day: an empty reserve gives way to the next one', () => {
        const liked = Array.from({ length: 6 }, (_, i) => S.seedItem(song(i, `Liked ${i}`), 'liked'));
        const day = S.pickSeeds({ reserves: [{ pool: 'recent', items: [] }, { pool: 'liked', items: liked }, { pool: 'playlist', items: [] }], history: [], day: D });
        assert.equal(day.length, 3, 'three seeds from the one reserve with songs');
        assert.ok(day.every((s) => s.pool === 'liked'));
        assert.equal(new Set(day.map((s) => s.artistKey)).size, 3);
        // Nothing anywhere (a new account): no seed, no error.
        assert.deepEqual(S.pickSeeds({ reserves: [{ pool: 'recent', items: [] }], history: [], day: D }), []);
        assert.deepEqual(S.pickSeeds({ reserves: [], history: [], day: D }), []);
        // A small reserve, all seen these 14 days: a seed again rather than none.
        const two = [S.seedItem(song(1, 'A'), 'recent'), S.seedItem(song(2, 'B'), 'recent')];
        const again = S.pickSeeds({ reserves: [{ pool: 'recent', items: two }], history: S.recordSeeds([], two, D - 1), day: D });
        assert.equal(again.length, 2, 'the reserve does not suffice: repeated');
    });

    await test('discover day: « autre graine » draws in the same reserve, none of today’s', () => {
        const reserves = reservesOf(10);
        const today = S.pickSeeds({ reserves, history: [], day: D });
        const history = S.recordSeeds([], today, D);
        const next = S.nextSeed({ reserves, history, day: D, pool: 'liked', taken: today });
        assert.equal(next.pool, 'liked');
        assert.ok(!today.some((s) => s.key === next.key || s.artistKey === next.artistKey));
        // The reserve spent: the next one takes over.
        const lone = [{ pool: 'recent', items: reserves[0].items }, { pool: 'liked', items: [today[1]] }, reserves[2]];
        const over = S.nextSeed({ reserves: lone, history, day: D, pool: 'liked', taken: today });
        assert.equal(over.pool, 'forgotten');
    });

    await test('discover day: the day’s builds, 7 searching SoundCloud, then kept, 12 at most', () => {
        let built = [];
        const modes = [];
        for (let i = 1; i <= 13; i++) { const r = S.buildMode(built, 'k' + i); built = r.built; modes.push(r.mode); }
        assert.deepEqual(modes, [...Array(7).fill('ask'), ...Array(5).fill('kept'), null]);
        assert.equal(built.length, 12);
        assert.equal(S.buildMode(built, 'k2').mode, null, 'past 12 in all, not even a rebuild');
        // Built again: 'kept' once (never a search), then null; it counts.
        const again = S.buildMode(['k1', 'k2'], 'k1');
        assert.deepEqual(again, { mode: 'kept', built: ['k1', 'k2'], again: ['k1'] });
        assert.equal(S.buildMode(again.built, 'k1', { again: again.again }).mode, null, 'a third build');
        assert.equal(S.buildMode(Array.from({ length: 11 }, (_, i) => 'k' + i), 'x', { again: ['k0'] }).mode, null, 'rebuilds count toward the 12');
    });

    // ----- Seeds, the device -----------------------------------------------------------

    function fakeWorld({ signedIn = true, offline = false, scBlocked = false, lastfmFails = false, scHeld = true } = {}) {
        const calls = { stats: [], forgotten: 0, playlist: [], kaonaPlaylist: [] };
        const tracks = new Map();
        const add = (t) => { tracks.set(t.id, t); return t; };
        const recent = Array.from({ length: 12 }, (_, i) => add(song(i, `Recent ${i}`)));
        const old = add(song(50, 'Old Artist'));
        const liked = Array.from({ length: 8 }, (_, i) => add(song(100 + i, `Liked ${i}`)));
        const up = add(song(200, 'Thumbs Up'));
        const scLikes = Array.from({ length: 6 }, (_, i) => add(song(300 + i, `SC ${i}`, { id: `sub:sc:soundcloud:tracks:${i}`, service: 'soundcloud' })));
        const listTracks = Array.from({ length: 5 }, (_, i) => add(song(400 + i, `List ${i}`)));
        const owned = add({ id: 'sub:jf:own', title: 'Blue Monday', artist: 'New Order', cover: 'own-cover', durationMs: 450000 });
        const nowMs = { v: at(D) };
        const library = {
            get offlineNow() { return offline; },
            recentPlays: async () => [
                ...recent.map((t, i) => ({ trackId: t.id, startedAt: nowMs.v - i * 3600000, track: t })),
                { trackId: old.id, startedAt: nowMs.v - 9 * DAY, track: old },
            ],
            likedTracks: () => liked,
            getTrackSync: (id) => tracks.get(id) || null,
            soundcloudUsage: () => ({ search: 10, blocked: scBlocked }),
            serverPlaylists: () => [
                { id: 'pl:sc:likes', serverId: 'sc', subId: 'likes', title: 'Likes', service: 'soundcloud', count: 6 },
                { id: 'pl:jf:1', serverId: 'jf', subId: '1', title: 'Running', count: 5 },
            ],
            serverPlaylistTracks: async (id) => { calls.playlist.push(id); return id === 'pl:sc:likes' ? scLikes : listTracks; },
            // What the session holds, never a request (library.js).
            cachedPlaylistTracks: (id) => (id === 'pl:sc:likes' ? (scHeld ? scLikes : null) : listTracks),
            playlists: [],
            playlistTracks: async (id) => { calls.kaonaPlaylist.push(id); return []; },
            findAlternativesSync: (t) => (t.title === 'Blue Monday' ? [{ track: owned }] : []),
        };
        const top = Array.from({ length: 10 }, (_, i) => ({ name: `Month ${i}`, artist: `Month Artist ${i}`, playcount: 20 - i }));
        top.push({ name: 'Blue Monday', artist: 'New Order', playcount: 5 });
        const kaona = {
            isSignedIn: () => signedIn,
            lastfmStats: async ({ period }) => { calls.stats.push(period); if (lastfmFails) throw new Error('Last.fm down'); return { tracks: period === '1month' ? top : [{ name: 'Week 1', artist: 'Week Artist', playcount: 3 }] }; },
            lastfmForgotten: async () => { calls.forgotten++; if (lastfmFails) throw new Error('Last.fm down'); return { tracks: [{ name: 'Forgot', artist: 'Forgotten One', playcount: 9 }] }; },
        };
        const feedback = { state: { up: [{ id: up.id, artist: 'thumbs up' }], down: [] }, disliked: (id) => id === recent[0].id, artistScore: () => 0 };
        const known = { isNope: (a) => a === 'Recent 1' };
        return { library, kaona, feedback, known, calls, nowMs, recent, liked, scLikes, up, owned };
    }

    await test('discover day: the reserves from the play log (7 days), the likes, the 👍, the SoundCloud likes', async () => {
        const w = fakeWorld();
        const recent = await S.recentReserve({ library: w.library, feedback: w.feedback, known: w.known, now: w.nowMs.v });
        const titles = recent.map((s) => s.title);
        assert.ok(!titles.includes('Song 50'), 'a listen of 9 days ago is not recent');
        assert.ok(!titles.includes('Song 0'), 'a 👎 song is no seed');
        assert.ok(!titles.includes('Song 1'), '« Pas pour moi » is no seed');
        assert.equal(recent.length, 10);
        assert.ok(recent.every((s) => s.pool === 'recent' && s.key && s.artistKey));
        const liked = await S.likedReserve({ library: w.library, feedback: w.feedback, known: w.known });
        const ids = liked.map((s) => s.id);
        assert.ok(w.liked.every((t) => ids.includes(t.id)), 'his likes');
        assert.ok(ids.includes(w.up.id), 'his 👍');
        assert.ok(w.scLikes.every((t) => ids.includes(t.id)), 'his SoundCloud likes, as the session holds them');
        assert.deepEqual(w.calls.playlist, [], 'no request for them');
        // Not held (not loaded this session): not asked for either.
        const cold = fakeWorld({ scHeld: false });
        const without = await S.likedReserve({ library: cold.library, feedback: cold.feedback });
        assert.deepEqual(cold.calls.playlist, []);
        assert.equal(without.length, 9);
        // Mixtapes, unknown artists: no seed.
        assert.equal(S.seedUsable({ title: 'Set', artist: 'DJ', durationMs: 3600000 }), false);
        assert.equal(S.seedUsable({ title: 'Track', artist: 'Artiste inconnu' }), false);
        assert.equal(S.seedUsable({ title: 'Track', artist: 'Someone' }), true);
    });

    await test('discover day: the turning reserve of the day, then the next; without the account or offline, no Last.fm', async () => {
        const start = (pool) => { const i = S.ROTATION.indexOf(pool); let d = D; while (((d % 4) + 4) % 4 !== i) d++; return d; };
        const w = fakeWorld();
        const month = await S.rotatingReserve({ library: w.library, kaona: w.kaona, day: start('lastfmMonth') });
        assert.equal(month.pool, 'lastfmMonth');
        assert.equal(month.items.length, 11);
        assert.deepEqual(w.calls.stats, ['1month']);
        const forgotten = await S.rotatingReserve({ library: w.library, kaona: w.kaona, day: start('forgotten') });
        assert.equal(forgotten.pool, 'forgotten');
        const lists = await S.rotatingReserve({ library: w.library, kaona: w.kaona, day: start('playlist') });
        assert.equal(lists.pool, 'playlist');
        assert.ok(lists.items.length && lists.items.every((s) => s.list && s.list.id === 'pl:jf:1'), 'a playlist of his server, named');
        const week = await S.rotatingReserve({ library: w.library, kaona: w.kaona, day: start('lastfmWeek') });
        assert.equal(week.pool, 'lastfmWeek');
        // Not signed in: Last.fm is not asked, the playlist takes over.
        const out = fakeWorld({ signedIn: false });
        const r = await S.rotatingReserve({ library: out.library, kaona: out.kaona, day: start('lastfmMonth') });
        assert.equal(r.pool, 'playlist');
        assert.deepEqual(out.calls.stats, []);
        assert.equal(out.calls.forgotten, 0);
        // Offline: no call either.
        const off = fakeWorld({ offline: true });
        await S.rotatingReserve({ library: off.library, kaona: off.kaona, day: start('forgotten') });
        assert.deepEqual(off.calls.stats, []);
        assert.equal(off.calls.forgotten, 0);
        // Last.fm failing: asked once, then the playlist.
        const down = fakeWorld({ lastfmFails: true });
        const rd = await S.rotatingReserve({ library: down.library, kaona: down.kaona, day: start('lastfmMonth') });
        assert.equal(rd.pool, 'playlist');
        assert.deepEqual(down.calls.stats, ['1month'], 'Last.fm down: not asked again in the same draw');
        // Nothing at all: an empty reserve, no error.
        const bare = { offlineNow: false, recentPlays: async () => [], likedTracks: () => [], getTrackSync: () => null, playlists: [] };
        const none = await S.collectReserves({ library: bare, kaona: null, day: D, now: at(D) });
        assert.deepEqual(none.map((x) => x.items.length), [0, 0, 0]);
    });

    await test('discover day: the device’s seeds, the same all day, others tomorrow, « autre graine », « + choisir »', async () => {
        const w = fakeWorld();
        const db = fakeDb();
        let soundcloudOk = true;
        const make = () => S.createDiscoverSeeds({ db, library: w.library, kaona: w.kaona, feedback: w.feedback, known: w.known, now: () => w.nowMs.v, soundcloudOk: () => soundcloudOk });
        let seeds = make();
        const a = await seeds.today();
        assert.equal(a.length, 3);
        assert.equal(new Set(a.map((s) => s.artistKey)).size, 3);
        assert.deepEqual(a.slice(0, 2).map((s) => s.pool), ['recent', 'liked']);
        const kept = db.m.get(S.SEEDS_KEY);
        assert.equal(kept.day, D);
        assert.equal(kept.list.length, 3);
        assert.deepEqual(Object.keys(kept.list[0]).sort(), ['a', 'd', 'k', 'r']);
        // The same day, again and after a restart: the same seeds, the reserves not read again.
        assert.deepEqual((await seeds.today()).map((s) => s.key), a.map((s) => s.key));
        const asked = w.calls.stats.length + w.calls.forgotten;
        seeds = make();
        assert.deepEqual((await seeds.today()).map((s) => s.key), a.map((s) => s.key));
        assert.equal(w.calls.stats.length + w.calls.forgotten, asked, 'kept: no reserve read again');
        // « ↻ autre graine »: the same reserve, in its place.
        const other = await seeds.another(a[1].key);
        assert.equal(other.pool, 'liked');
        assert.ok(!a.some((s) => s.key === other.key));
        const now = await seeds.today();
        assert.equal(now[1].key, other.key);
        assert.equal(now.length, 3);
        // Two views asking at once: one draw.
        const twice = S.createDiscoverSeeds({ db: fakeDb(), library: w.library, kaona: w.kaona, now: () => at(D) });
        const [x, y] = await Promise.all([twice.today(), twice.today()]);
        assert.equal(x.length, 3);
        assert.deepEqual(y.map((s) => s.key), x.map((s) => s.key));
        // « + choisir »: his pick joins them.
        const pick = await seeds.choose(w.owned);
        assert.equal(pick.pool, 'chosen');
        assert.equal((await seeds.today()).length, 4);
        // The builds of the day: 7 'ask', then 'kept', none past 12.
        const modes = [];
        for (let i = 0; i < 13; i++) modes.push(await seeds.useSeed('build' + i));
        assert.deepEqual(modes, [...Array(7).fill('ask'), ...Array(5).fill('kept'), null]);
        assert.equal(await seeds.left(), 0);
        assert.equal(await seeds.another(now[0].key), null, 'the day’s 12 spent: no other seed');
        // Tomorrow: other seeds, none of today’s, the count back to zero.
        w.nowMs.v = at(D + 1);
        soundcloudOk = false;
        const b = await seeds.today();
        assert.equal(b.length, 3);
        const todays = [...now, pick];
        assert.ok(b.every((s) => !todays.some((x) => x.key === s.key)), 'none of yesterday’s seeds');
        assert.equal(await seeds.left(), 12);
        assert.equal(await seeds.useSeed(b[0].key), 'kept', 'SoundCloud near its quota: kept, whatever the count');
        const hist = await seeds.history();
        assert.ok(hist.length >= 8 && hist[0].d === D + 1);
        // By default, SoundCloud's own count: 450 searches today, or blocked, and a build searches nothing.
        const usage = { search: 10, blocked: false };
        const guarded = S.createDiscoverSeeds({ db: fakeDb(), library: { ...w.library, soundcloudUsage: () => usage }, now: () => at(D) });
        assert.equal(await guarded.useSeed('a'), 'ask');
        usage.search = S.SC_GUARD;
        assert.equal(await guarded.useSeed('a'), 'kept');
        usage.search = 10; usage.blocked = true;
        assert.equal(await guarded.useSeed('b'), 'kept');
    });

    await test('discover day: a Last.fm seed he has is his own copy (id, cover), found without a request', async () => {
        const w = fakeWorld();
        const reserves = [{ pool: 'recent', items: [] }, { pool: 'liked', items: [] }, { pool: 'lastfmMonth', items: [S.seedItem({ id: '', title: 'Blue Monday', artist: 'New Order' }, 'lastfmMonth')] }];
        const seeds = S.createDiscoverSeeds({ db: fakeDb(), library: { ...w.library, recentPlays: async () => [], likedTracks: () => [], serverPlaylists: () => [], playlists: [] }, kaona: { isSignedIn: () => true, lastfmStats: async () => ({ tracks: [{ name: 'Blue Monday', artist: 'New Order' }] }), lastfmForgotten: async () => ({ tracks: [{ name: 'Blue Monday', artist: 'New Order' }] }) }, now: () => at(D) });
        const [s] = await seeds.today();
        assert.equal(s.title, 'Blue Monday');
        assert.equal(s.id, 'sub:jf:own');
        assert.equal(s.cover, 'own-cover');
        assert.ok(reserves[2].items[0].key === s.key, 'the same key as the name');
    });

    // ----- What was shown --------------------------------------------------------------

    await test('discover day: the journal’s key is the engine’s nameKey (recommend.js)', async () => {
        const { createRecommender } = await import('../src/app/recommend.js');
        const r = createRecommender({ library: {} });
        const names = [
            ['Jamie xx featuring Romy', 'Loud Places'], ['Daft Punk', 'Digital Love - Remastered 2011'], ['Beyoncé & Jay-Z', 'Crazy in Love (feat. Jay-Z)'],
            ['M83', 'Midnight City'], ['AC/DC', 'T.N.T.'], ['ODESZA x Leon Bridges', 'Across The Room (Radio Edit)'], ['Sigur Rós', 'Hoppípolla'],
            ['Aphex Twin, Squarepusher', 'Track ft. Someone'], ['', ''], ['Four Tet', 'Baby [Extended Mix]'],
        ];
        for (const [artist, title] of names) assert.equal(nameKey(artist, title), r.nameKey(artist, title), `${artist} — ${title}`);
        assert.equal(S.seedKeyOf({ artist: 'Jamie xx feat. Romy', title: 'Loud Places' }), r.nameKey('Jamie xx feat. Romy', 'Loud Places'));
    });

    await test('discover day: shown n days, the score times 0.6^n; the page of the day stays put', async () => {
        const db = fakeDb();
        let ms = at(D);
        const log = createShownLog({ db, now: () => ms });
        const k = nameKey('Jamie xx', 'Gosh');
        const before = await log.view();
        assert.equal(before.factor(k), 1);
        await log.mark([{ artist: 'Jamie xx', title: 'Gosh' }, 'm83|midnight city']);
        await log.mark([k]); // the same day: once
        // Today's build again (partial, another seed): ranked as the first one.
        const same = await log.view();
        assert.equal(same.factor(k), 1, 'marked today: counts from tomorrow');
        assert.equal(same.hidden(k), false);
        assert.deepEqual(db.m.get(SHOWN_KEY)[k], { d: D, l: D, n: 1 });
        ms = at(D + 1);
        assert.equal((await log.view()).factor(k), 0.6);
        await log.mark([k]);
        assert.equal((await log.view()).factor(k), 0.6, 'still 0.6 the day of its second showing');
        assert.ok(Math.abs((await log.view(D + 2)).factor(k) - 0.36) < 1e-9);
        assert.equal((await log.view(D + 2)).engine(k), 2, 'the days shown, as the engine takes them');
        // A restart reads the same.
        const again = createShownLog({ db, now: () => at(D + 2) });
        assert.ok(Math.abs((await again.view()).factor(k) - 0.36) < 1e-9);
    });

    await test('discover day: shown 3 days without being played, hidden 30 days; played, hidden 60', () => {
        const log = {};
        for (const d of [D, D + 1, D + 2]) markShown(log, ['a'], d);
        assert.equal(shownHidden(log.a, D + 2), false, 'the third day still shows it');
        assert.equal(shownHidden(log.a, D + 3), true);
        assert.equal(shownFactor(log.a, D + 3), 0);
        assert.equal(shownHidden(log.a, D + 32), true, '30 days after its last showing');
        assert.equal(shownHidden(log.a, D + 33), false);
        assert.equal(shownCount(log.a, D + 33), 0, 'a new chance, its count forgotten');
        markShown(log, ['a'], D + 33);
        assert.deepEqual(log.a, { d: D + 33, l: D + 33, n: 1 }, 'a new run');
        // Played from Découvrir: never again for 60 days.
        markShown(log, ['b'], D);
        markPlayed(log, ['b'], D);
        assert.equal(shownHidden(log.b, D), false, 'the day it was played, the page stays as it was');
        assert.equal(shownHidden(log.b, D + 1), true);
        assert.equal(shownHidden(log.b, D + 60), true);
        assert.equal(shownHidden(log.b, D + 61), false);
        // Played once, shown three days: hidden 60 days by the play, not 30 by the showings.
        for (const d of [D, D + 1, D + 2]) markShown(log, ['c'], d);
        markPlayed(log, ['c'], D + 2);
        assert.equal(shownHidden(log.c, D + 40), true);
        assert.equal(shownHidden(log.c, D + 63), false);
    });

    await test('discover day: the journal forgets after 60 days and keeps 3000 names', async () => {
        const log = {};
        for (let i = 0; i < 3100; i++) markShown(log, ['k' + i], D - 10 + (i % 10));
        markShown(log, ['old'], D - 61);
        markPlayed(log, ['played'], D - 59);
        const kept = pruneShown(log, D);
        assert.equal(Object.keys(kept).length, 3000);
        assert.ok(!('old' in kept), '61 days old: gone');
        assert.ok('played' in kept, 'over the 3000, what hides nothing goes first: played 59 days ago still hides');
        const small = pruneShown({ played: { d: D - 59, l: D - 59, n: 1, p: D - 59 }, old: { d: D - 61, l: D - 61, n: 1 } }, D);
        assert.deepEqual(Object.keys(small), ['played'], 'played 59 days ago: kept while it is hidden');
        // Kept on the device pruned, at the first write.
        const db = fakeDb({ [SHOWN_KEY]: log });
        const shown = createShownLog({ db, now: () => at(D) });
        await shown.mark(['fresh']);
        assert.equal(Object.keys(db.m.get(SHOWN_KEY)).length, 3000);
        assert.ok('fresh' in db.m.get(SHOWN_KEY));
    });

    // ----- The page of the day ------------------------------------------------------

    const entryOf = (key, { partial = false, n = 6, ids = null } = {}) => {
        const list = ids || Array.from({ length: n }, (_, i) => `named:${key}-${i}`);
        return {
            key, seed: { id: 'sub:jf:' + key, title: 'Seed ' + key, artist: 'Seed Artist', cover: 'c' },
            partial,
            lanes: { mix: list.slice(0, 3), soundcloud: [], lastfm: list, listenbrainz: [], deezer: [], peers: [] },
            why: Object.fromEntries(list.map((id, i) => [id, { seed: { id: 'sub:jf:' + key, title: 'Seed ' + key, artist: 'Seed Artist' }, parts: [{ s: 'lastfm', r: i + 1, n: 30, p: 1.5, f: 1 }], fb: 0, fbp: 0, score: 1.5, own: false, from: { kind: 'ghost', name: '' }, at: 123 }])),
            names: Object.fromEntries(list.map((id) => [id, { state: 'search', key: id.slice(6), durationMs: 200000, mbid: '' }])),
            counts: { lastfm: { names: list.length, own: 0, ready: 0, search: list.length } },
        };
    };
    const snapOf = (id) => (id.startsWith('named:') ? { id, title: 'T ' + id, artist: 'A', durationMs: 200000, source: 'ghost', access: 'elsewhere', year: null } : id.startsWith('local:') ? { id, title: 'Local' } : { id, title: 'S', artist: 'A', source: 'sub', serverId: 'jf', subId: id.slice(7), cover: 'c', trackNo: 3, ...(id.includes('soundcloud') ? { service: 'soundcloud' } : {}) });

    await test('discover day: the page kept for the day and the day before; the one before goes', async () => {
        const db = fakeDb();
        let ms = at(D);
        const make = () => C.createDiscoverCache({ db, now: () => ms, snapshot: snapOf });
        let cache = make();
        await cache.put(entryOf('gosh'), { lbMode: 'hard' });
        await cache.put(entryOf('love'));
        let page = await cache.load();
        assert.equal(page.today.day, D);
        assert.equal(page.today.lbMode, 'hard');
        assert.deepEqual(page.today.seeds.map((e) => e.key), ['gosh', 'love']);
        assert.equal(page.eve, null);
        const e = await cache.entry('gosh');
        assert.deepEqual(e.lanes, entryOf('gosh').lanes);
        assert.deepEqual(e.why, entryOf('gosh').why, 'each card’s why as built (its seed and time put back)');
        assert.deepEqual(e.names, entryOf('gosh').names);
        const kept = db.m.get(C.PAGE_KEY);
        assert.equal(kept.v, 3);
        assert.equal(kept.seeds[0].ids[0], 'named:gosh-0', 'each song once, its lanes by place');
        assert.deepEqual(kept.seeds[0].lanes.mix, [0, 1, 2]);
        assert.equal(kept.seeds[0].why[0].seed, undefined, 'the seed is not kept in every card');
        assert.equal(kept.seeds[0].why[0].at, undefined, 'nor the time of the build');
        assert.equal(kept.seeds[0].names[0].key, undefined, 'nor a name’s key its id says');
        assert.equal(kept.seeds[0].names[0].durationMs, undefined, 'nor its length its snapshot says');
        // The next day: yesterday's is the eve, until today's is built.
        ms = at(D + 1);
        cache = make();
        page = await cache.load();
        assert.equal(page.today, null);
        assert.equal(page.eve.day, D);
        assert.equal(await cache.entry('gosh'), null, 'not built today');
        await cache.put(entryOf('city'));
        page = await cache.load();
        assert.deepEqual(page.today.seeds.map((x) => x.key), ['city']);
        assert.equal(page.eve.day, D);
        assert.deepEqual(page.eve.seeds.map((x) => x.key), ['gosh', 'love']);
        // The day after: D+1 is the eve, D is gone with its songs.
        ms = at(D + 2);
        cache = make();
        await cache.put(entryOf('again'));
        const v = db.m.get(C.PAGE_KEY);
        assert.equal(v.day, D + 2);
        assert.equal(v.eve.day, D + 1);
        assert.deepEqual(v.eve.seeds.map((x) => x.key), ['city']);
        assert.ok(!Object.keys(v.snaps).some((id) => id.includes('gosh')), 'the day before yesterday’s snapshots go');
        // Nothing built for two days: all of it goes.
        ms = at(D + 4);
        cache = make();
        page = await cache.load();
        assert.equal(page.today, null);
        assert.equal(page.eve, null);
        assert.equal(db.m.get(C.PAGE_KEY), null);
    });

    await test('discover day: two seeds built side by side are both kept', async () => {
        const db = fakeDb();
        const cache = C.createDiscoverCache({ db, now: () => at(D), snapshot: snapOf });
        await Promise.all([cache.put(entryOf('gosh')), cache.put(entryOf('love')), cache.put(entryOf('city'))]);
        assert.deepEqual(db.m.get(C.PAGE_KEY).seeds.map((e) => e.key).sort(), ['city', 'gosh', 'love']);
    });

    await test('discover day: a partial build is made again once, 30 min later, kept', async () => {
        const db = fakeDb();
        let ms = at(D, 9);
        const cache = C.createDiscoverCache({ db, now: () => ms });
        await cache.put(entryOf('gosh', { partial: true }));
        await cache.put(entryOf('love'));
        assert.equal(await cache.redo('gosh'), null, 'not yet');
        ms += 29 * 60000;
        assert.equal(await cache.redo('gosh'), null);
        ms += 60000;
        assert.equal(await cache.redo('gosh'), 'kept');
        assert.equal(await cache.redo('love'), null, 'a whole build is not made again');
        // Rebuilt, still partial (the neighbours still computed): not again.
        await cache.put(entryOf('gosh', { partial: true }));
        assert.equal((await cache.entry('gosh')).redone, true);
        ms += 5 * 3600000;
        assert.equal(await cache.redo('gosh'), null, 'once only');
        assert.equal(C.redoDue({ partial: true, at: 0 }, C.REDO_MS), 'kept');
        assert.equal(C.redoDue({ partial: true, at: 0, redone: true }, C.REDO_MS), null);
    });

    await test('discover day: at start, the page’s ghosts are adopted again from their snapshots', async () => {
        const db = fakeDb();
        const ids = ['named:jamie xx|gosh', 'sub:sc:soundcloud:tracks:42', 'local:abc', 'sub:jf:known'];
        await C.createDiscoverCache({ db, now: () => at(D), snapshot: snapOf }).put(entryOf('gosh', { ids }));
        const v = db.m.get(C.PAGE_KEY);
        assert.ok(!('local:abc' in v.snaps), 'a file is found again by its id');
        assert.deepEqual(v.snaps['sub:sc:soundcloud:tracks:42'], { title: 'S', artist: 'A', cover: 'c', service: 'soundcloud' }, 'slimmed: the id gives the source back');
        assert.deepEqual(v.snaps['named:jamie xx|gosh'], { title: 'T named:jamie xx|gosh', artist: 'A', durationMs: 200000 }, 'a ghost’s kind, its own (itemTrack puts it back)');
        // A restart: what the session does not know is adopted, the rest left.
        const adopted = [];
        const cache = C.createDiscoverCache({ db, now: () => at(D, 18), adopt: (id, snap) => { adopted.push([id, snap]); return { id, ...snap }; }, has: (id) => id === 'sub:jf:known' });
        assert.equal(await cache.readopt(), 2);
        assert.deepEqual(adopted.map(([id]) => id).sort(), ['named:jamie xx|gosh', 'sub:sc:soundcloud:tracks:42'], 'his own servers’ songs are left to his index');
        assert.deepEqual(adopted.find(([id]) => id.startsWith('named:'))[1], v.snaps['named:jamie xx|gosh']);
        assert.equal(await cache.readopt({ own: true }), 3, 'asked: his own too');
        assert.ok(adopted.some(([id]) => id === 'sub:jf:gosh'));
        assert.deepEqual(await cache.snap('sub:jf:gosh'), { title: 'S', artist: 'A', cover: 'c' });
        // The next day, yesterday's page still finds its ghosts (offline).
        const next = [];
        await C.createDiscoverCache({ db, now: () => at(D + 1), adopt: (id) => { next.push(id); return true; } }).readopt();
        assert.ok(next.includes('named:jamie xx|gosh'));
        // A 👎: the card leaves today's lanes at once.
        assert.equal(await cache.removeCard('named:jamie xx|gosh'), true);
        assert.ok(!(await cache.entry('gosh')).lanes.lastfm.includes('named:jamie xx|gosh'));
    });

    await test('discover day: the page of two days stays near 100 KB with realistic songs', async () => {
        // A seed's lanes as the engine gives them (15 of SoundCloud's related,
        // 12 Last.fm, 20 ListenBrainz, 12 Deezer, 10 neighbours, the mix of 24
        // across them: some sixty songs), with their whys, names and the
        // snapshots the library gives (SoundCloud, his Jellyfin, names).
        const hex = (n, k) => ((n * 2654435761) >>> 0).toString(16).padStart(8, '0').repeat(k).slice(0, 8 * k);
        const snaps = new Map();
        const mbid = (n) => hex(n, 4).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
        const realistic = (day, s, heavy = false) => {
            const tag = `${day % 7}${s}`;
            const sc = Array.from({ length: heavy ? 24 : 15 }, (_, i) => `sub:sc-3f9a2c:soundcloud:tracks:${1200000000 + day * 1000 + s * 100 + i}`);
            const jf = Array.from({ length: heavy ? 10 : 8 }, (_, i) => `sub:jf-0a1b2c:${hex(day * 100 + s * 10 + i, 4)}`);
            const named = Array.from({ length: heavy ? 66 : 40 }, (_, i) => `named:artist ${tag}${i}|a song title ${i}`);
            for (const id of sc) snaps.set(id, { id, source: 'sub', serverId: 'sc-3f9a2c', subId: id.slice(15), title: 'An Upload Title (Original Mix)', artist: 'Some Producer', album: null, albumArtist: null, albumKey: null, artistKey: 'artist:' + hex(7, 1), trackNo: 3, discNo: null, year: 2019, genre: 'Electronic', durationMs: 245000, cover: `https://i1.sndcdn.com/artworks-${hex(9, 2).slice(0, 12)}-${hex(3, 1).slice(0, 6)}-t500x500.jpg`, suffix: 'hls', bitRate: null, gainDb: null, service: 'soundcloud', access: 'playable', permalinkUrl: 'https://soundcloud.com/some-producer/an-upload-title-original-mix', uploader: 'Some Producer', uploaderUrl: 'https://soundcloud.com/some-producer', createdAt: 1600000000000 });
            for (const id of jf) snaps.set(id, { id, source: 'sub', serverId: 'jf-0a1b2c', subId: id.slice(14), title: 'A Song On His Server', artist: 'Band Name', album: 'The Album Name', albumArtist: 'Band Name', albumKey: `album:sub:jf-0a1b2c:${hex(4, 4)}`, artistKey: 'artist:' + hex(5, 1), trackNo: 4, discNo: 1, year: 2014, genre: 'Indie', durationMs: 231000, cover: `https://jellyfin.home.example/Items/${hex(6, 4)}/Images/Primary?maxWidth=300&tag=${hex(8, 4)}`, suffix: 'flac', bitRate: 1011, gainDb: -7.4 });
            for (const id of named) snaps.set(id, { id, title: 'A Song Title', artist: 'Artist Name', durationMs: 214000, cover: 'https://e-cdns-images.dzcdn.net/images/cover/' + hex(2, 4) + '/250x250-000000-80-0-0.jpg', mbid: mbid(id.length), source: 'ghost', access: 'elsewhere' });
            const lanes = heavy
                ? { mix: [sc[0], jf[0], named[0], sc[1], named[30], named[50], ...named.slice(1, 19)], soundcloud: sc, lastfm: [...jf.slice(0, 5), ...named.slice(0, 19)], listenbrainz: named.slice(20, 44), deezer: named.slice(40, 64), peers: named.slice(60, 66).concat(jf.slice(7)) }
                : { mix: [...sc.slice(0, 5), ...jf.slice(0, 2), ...named.slice(0, 17)], soundcloud: sc, lastfm: [...jf.slice(0, 3), ...named.slice(0, 9)], listenbrainz: named.slice(6, 26), deezer: [...named.slice(22, 32), ...jf.slice(3, 5)], peers: [...named.slice(32, 40), ...jf.slice(5, 7)] };
            const all = [...new Set(Object.values(lanes).flat())];
            const why = Object.fromEntries(all.map((id, i) => [id, { seed: { id: jf[0], title: 'Seed', artist: 'Seed Artist' }, parts: [{ s: 'lastfm', r: (i % 30) + 1, n: 30, p: 1.94, f: 1.12 }, { s: 'deezer', r: (i % 50) + 1, n: 50, p: 1.06, f: 0.87, l: { k: 'near', artist: 'Seed Artist' } }].slice(0, 1 + (i % 2)), fb: i % 5 ? 0 : 1, fbp: i % 5 ? 0 : 0.75, score: 3.01, own: id.startsWith('sub:jf'), from: { kind: id.startsWith('named:') ? 'ghost' : 'sub', name: id.startsWith('named:') ? '' : 'Jellyfin' }, at: at(day) }]));
            const names = Object.fromEntries(named.filter((id) => all.includes(id)).map((id) => [id, { state: 'search', key: id.slice(6), durationMs: 214000, mbid: mbid(id.length) }]));
            return { key: `seed ${day} ${s}|title`, seed: { id: jf[0], title: 'Seed', artist: 'Seed Artist', cover: 'https://jellyfin.home.example/Items/x/Images/Primary' }, partial: false, lanes, why, names, counts: { soundcloud: { names: 15, own: 0, ready: 15, search: 0 }, lastfm: { names: 30, own: 3, ready: 2, search: 7 }, listenbrainz: { names: 50, own: 0, ready: 1, search: 19 }, deezer: { names: 50, own: 2, ready: 0, search: 10 }, peers: { names: 12, own: 2, ready: 0, search: 8 } } };
        };
        const kb = (n) => Math.round(n / 1024);
        const db = fakeDb();
        let ms = at(D);
        const cache = C.createDiscoverCache({ db, now: () => ms, snapshot: (id) => snaps.get(id) || null });
        for (let s = 0; s < 3; s++) await cache.put(realistic(D, s));
        const one = db.m.get(C.PAGE_KEY);
        assert.equal(one.seeds.length, 3);
        ms = at(D + 1);
        for (let s = 0; s < 3; s++) await cache.put(realistic(D + 1, s));
        const v = db.m.get(C.PAGE_KEY);
        console.log(`        (discover:page: a day ${kb(C.pageBytes(one))} KB, with yesterday ${kb(C.pageBytes(v))} KB${v.eve ? '' : ', yesterday left out'})`);
        assert.ok(C.pageBytes(one) <= C.PAGE_MAX_BYTES, `a day: ${C.pageBytes(one)} bytes`);
        assert.ok(C.pageBytes(v) <= C.PAGE_MAX_BYTES, `two days: ${C.pageBytes(v)} bytes`);
        // A day of three seeds kept whole: its lanes, whys, names and snapshots.
        const whole = (stored, day) => {
            assert.equal(stored.seeds.length, 3);
            for (let s = 0; s < 3; s++) {
                const want = realistic(day, s);
                const got = C.unpackEntry(stored.seeds[s], stored.snaps);
                assert.deepEqual(got.lanes, want.lanes, 'its lanes whole');
                assert.deepEqual(got.why, want.why, 'each card’s why');
                assert.deepEqual(got.names, want.names);
                for (const id of Object.values(want.lanes).flat()) assert.deepEqual(stored.snaps[id], C.slimSnapshot(id, snaps.get(id)), 'the snapshot of ' + id);
            }
        };
        whole(one, D);
        whole(v, D + 1);
        // Lists twice as deep, twelve seeds a day: still within, the day's seeds shown kept.
        for (let s = 3; s < 12; s++) await cache.put(realistic(D + 1, s, true), { current: [`seed ${D + 1} 0|title`, `seed ${D + 1} 1|title`] });
        const big = db.m.get(C.PAGE_KEY);
        console.log(`        (twelve seeds of deeper lists: ${kb(C.pageBytes(big))} KB, ${big.seeds.length} seeds kept)`);
        assert.ok(C.pageBytes(big) <= C.PAGE_MAX_BYTES, `twelve seeds: ${C.pageBytes(big)} bytes`);
        const keys = big.seeds.map((e) => e.key);
        for (const k of [`seed ${D + 1} 0|title`, `seed ${D + 1} 1|title`, `seed ${D + 1} 11|title`]) assert.ok(keys.includes(k), keys.join());
        assert.ok(big.seeds.every((e) => Object.values(C.unpackEntry(e, big.snaps).lanes).flat().every((id) => big.snaps[id] || id.startsWith('sub:jf'))), 'every song shown can be found again');
    });

    await test('discover day: no discover:* key of the device travels with the account', async () => {
        const { SHARED_SETTINGS } = await import('../src/app/settings-sync.js');
        for (const k of [S.SEEDS_KEY, SHOWN_KEY, C.PAGE_KEY, 'discover:spend', 'discover:cache']) assert.ok(!SHARED_SETTINGS.includes(k), k);
        // The shared ones are his choices, the same on every device: no other discover:* goes in.
        assert.deepEqual(SHARED_SETTINGS.filter((k) => k.startsWith('discover:')).sort(), ['discover:lb', 'discover:nope', 'discover:onlyNew']);
    });
}
