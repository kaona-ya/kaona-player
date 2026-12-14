// « Historique Kaona », lot 2 côté Player (src/app/listen-source.js) : Statistiques et Profil lisent les
// statistiques du compte d'abord dans l'Historique Kaona (kaona-api /v1/me/history/stats, days, recent),
// Last.fm en secours. Sans navigateur ni serveur : un faux client qui compte ses appels.
//
//   node scripts/check-listen-source.mjs
//
// listenSourceTests(test) peut recevoir le lanceur de scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';

const err = (status, message = 'HTTP ' + status) => Object.assign(new Error(message), { status });

/// Un faux client de kaona-api : `history` (le résumé, ou une erreur), et ce que rend chaque route.
function fakeKaona({ summary = { count: 3, named: 3 }, kaona = {}, lastfm = {}, noHistory = false, noLastfm = false } = {}) {
    const calls = [];
    const answer = (name, v, args) => {
        calls.push([name, args]);
        if (v instanceof Error) return Promise.reject(v);
        return Promise.resolve(typeof v === 'function' ? v(args) : v);
    };
    const c = { me: () => ({ handle: 'lucas' }), calls };
    if (!noHistory) {
        c.historySummary = () => answer('historySummary', summary);
        c.historyStats = (a) => answer('historyStats', kaona.stats ?? { user: { playcount: 3 }, listens: 3, named: 3, artists: [], tracks: [], albums: [] }, a);
        c.historyDays = (a) => answer('historyDays', kaona.days ?? { days: { '2026-12-03': 2 }, tops: {}, offset: a.offset, maxOffset: 48, total: 2 }, a);
        c.historyRecent = (a) => answer('historyRecent', kaona.recent ?? { page: a.page, pages: 1, total: 1, tracks: [{ title: 'Song', artist: 'A', at: 1 }] }, a);
    }
    if (!noLastfm) {
        c.lastfmStats = (a) => answer('lastfmStats', lastfm.stats ?? { user: { playcount: 99, url: 'https://last.fm/user/x' }, artists: [], tracks: [], albums: [] }, a);
        c.lastfmDays = (a) => answer('lastfmDays', lastfm.days ?? { days: { '2026-12-03': 9 }, offset: a.offset, total: 9 }, a);
        c.lastfmRecent = (a) => answer('lastfmRecent', lastfm.recent ?? { page: a.page, pages: 2, total: 60, tracks: [] }, a);
    }
    return c;
}
const names = (k) => k.calls.map((x) => x[0]);

export async function listenSourceTests(test) {
    const { createListenSource, listenSourceOf, hasAccountStats } = await import('../src/app/listen-source.js');

    await test('Historique Kaona: an account with listens reads its stats, days and diary from Kaona, Last.fm never asked', async () => {
        const k = fakeKaona();
        const src = createListenSource(k, { tz: () => 60 });
        assert.equal(await src.which(), 'kaona');
        const s = await src.stats({ period: '3month' });
        assert.equal(s.source, 'kaona');
        assert.equal(s.user.playcount, 3);
        const d = await src.days({ offset: 2 });
        assert.equal(d.source, 'kaona');
        assert.deepEqual(d.days, { '2026-12-03': 2 });
        const r = await src.recent({ page: 4 });
        assert.equal(r.source, 'kaona');
        assert.equal(r.page, 4);
        // The device's time zone and the period go to the server as asked.
        assert.deepEqual(k.calls.find((x) => x[0] === 'historyStats')[1], { period: '3month', tz: 60 });
        assert.deepEqual(k.calls.find((x) => x[0] === 'historyDays')[1], { tz: 60, offset: 2 });
        assert.ok(!names(k).some((n) => n.startsWith('lastfm')), 'Last.fm not asked');
        // One summary for all of them (asked again only after ttlMs).
        assert.equal(names(k).filter((n) => n === 'historySummary').length, 1);
    });

    await test('Historique Kaona: a route that fails (lot 1 without lot 2, 503) hands that call to Last.fm', async () => {
        const k = fakeKaona({ kaona: { stats: err(404), days: err(503, 'ce calcul est trop long') } });
        const src = createListenSource(k);
        const s = await src.stats({ period: 'overall' });
        assert.equal(s.source, 'lastfm');
        assert.equal(s.user.playcount, 99);
        assert.equal((await src.days({})).source, 'lastfm');
        // Recent still answers from Kaona.
        assert.equal((await src.recent({ page: 1 })).source, 'kaona');
        assert.deepEqual(names(k), ['historySummary', 'historyStats', 'lastfmStats', 'historyDays', 'lastfmDays', 'historyRecent']);
    });

    await test('Historique Kaona: both fail, the error is Kaona’s (the one that should have answered)', async () => {
        const k = fakeKaona({ kaona: { stats: err(503, 'le serveur calcule') }, lastfm: { stats: err(502, 'Pro Required') } });
        await assert.rejects(createListenSource(k).stats({}), (e) => e.status === 503 && !e.historyEmpty);
    });

    await test('Historique Kaona: an empty history asks Last.fm; Last.fm down, the error says « empty » (import, not « Last.fm is down »)', async () => {
        const ok = fakeKaona({ summary: { count: 0 } });
        const src = createListenSource(ok);
        assert.equal(await src.which(), 'empty');
        assert.equal((await src.stats({})).source, 'lastfm');
        assert.ok(!names(ok).includes('historyStats'), 'an empty history is not asked its stats');

        const down = fakeKaona({ summary: { count: 0 }, lastfm: { stats: err(502, 'Last.fm : Pro Required') } });
        await assert.rejects(createListenSource(down).stats({}), (e) => e.historyEmpty === true && e.status === 502);
        // No Last.fm at all (a client without its routes): still « empty ».
        const none = fakeKaona({ summary: { count: 0 }, noLastfm: true });
        await assert.rejects(createListenSource(none).stats({}), (e) => e.historyEmpty === true);
    });

    await test('Historique Kaona: a kaona-api without the history routes (404 on summary) or a client without them is Last.fm, as before', async () => {
        const old = fakeKaona({ summary: err(404) });
        const src = createListenSource(old);
        assert.equal(await src.which(), null);
        assert.equal((await src.recent({ page: 2 })).source, 'lastfm');
        await assert.rejects(createListenSource(fakeKaona({ summary: err(404), lastfm: { stats: err(400, 'Relie Last.fm') } })).stats({}),
            (e) => /Relie Last\.fm/.test(e.message) && !e.historyEmpty, 'Last.fm’s own message (« Relie Last.fm ») is kept');
        const noHist = fakeKaona({ noHistory: true });
        assert.equal((await createListenSource(noHist).days({})).source, 'lastfm');
        assert.equal(await createListenSource(null).stats({}), null, 'no client: nothing to show, nothing thrown');
    });

    await test('Historique Kaona: the choice is kept ttlMs, made again for another account, and forgotten after an import', async () => {
        let t = 1000;
        let count = 0;
        let who = 'lucas';
        const k = fakeKaona({ summary: () => ({ count }) });
        const src = createListenSource(k, { now: () => t, ttlMs: 60000, owner: () => who });
        assert.equal(await src.which(), 'empty');
        count = 5;
        t += 1000;
        assert.equal(await src.which(), 'empty', 'kept within ttlMs');
        src.forget();
        assert.equal(await src.which(), 'kaona', 'an import made: asked again');
        count = 0;
        who = 'autre';
        assert.equal(await src.which(), 'empty', 'another account: asked again');
        who = 'lucas';
        t += 61000;
        count = 7;
        assert.equal(await src.which(), 'kaona', 'after ttlMs: asked again');
        assert.equal(names(k).filter((n) => n === 'historySummary').length, 4);
        // A failed summary is not kept past its window either (no history route is a lasting answer, a 503 is not).
        const flaky = fakeKaona({ summary: err(503) });
        const s2 = createListenSource(flaky, { now: () => t, ttlMs: 10 });
        assert.equal(await s2.which(), null);
    });

    await test('Historique Kaona: one source per client (a single summary for Statistiques and Profil), and which clients have account stats', async () => {
        const k = fakeKaona();
        assert.equal(listenSourceOf(k), listenSourceOf(k));
        await listenSourceOf(k).stats({});
        await listenSourceOf(k).days({});
        assert.equal(names(k).filter((n) => n === 'historySummary').length, 1);
        assert.equal(hasAccountStats(k), true);
        assert.equal(hasAccountStats(fakeKaona({ noHistory: true })), true);
        assert.equal(hasAccountStats(fakeKaona({ noHistory: true, noLastfm: true })), false);
        assert.equal(hasAccountStats(null), false);
    });

    await test('Historique Kaona: the client asks the routes of kaona-api#10 with their parameters', async () => {
        const { createKaonaClient } = await import('../src/kaona-client/index.js');
        const asked = [];
        const fetchImpl = async (url, init) => {
            asked.push([init && init.method || 'GET', String(url).replace(/^https?:\/\/[^/]+/, '')]);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const store = new Map([['kaona:session', { token: 't', user: { handle: 'lucas' } }]]);
        const db = { settings: { get: async (k, d = null) => store.get(k) ?? d, set: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } } };
        const k = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
        await k.load();
        assert.ok(k.isSignedIn());
        await k.historyStats({ period: '2024-03', tz: -300 });
        await k.historyDays({ tz: 60, offset: 3 });
        await k.historyDays({ tz: 0 });
        await k.historyRecent({ page: 2 });
        assert.deepEqual(asked, [
            ['GET', '/v1/me/history/stats?period=2024-03&tz=-300'],
            ['GET', '/v1/me/history/days?tz=60&offset=3'],
            ['GET', '/v1/me/history/days?tz=0'],
            ['GET', '/v1/me/history/recent?page=2'],
        ]);
    });

    await test('Historique Kaona: Statistiques and Profil read the account through listen-source.js, not Last.fm directly', () => {
        const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
        const stats = read('src/app/stats-lastfm.js');
        assert.match(stats, /listenSourceOf\(kaona\)\.stats\(\{ period \}\)/);
        assert.ok(!/kaona\.lastfmStats\(/.test(stats));
        assert.match(stats, /e\.historyEmpty/, 'an empty history offers the import');
        const profile = read('src/app/profile-view.js');
        for (const direct of ['kaona.lastfmStats(', 'kaona.lastfmDays(', 'kaona.lastfmRecent(']) assert.ok(!profile.includes(direct), direct);
        assert.match(profile, /listenSourceOf\(kaona\)\.days\(/);
        assert.match(profile, /listenSourceOf\(kaona\)\.recent\(/);
        assert.match(profile, /listenSourceOf\(kaona\)\.stats\(/);
        assert.match(read('src/app/views.js'), /hasAccountStats\(kaona\)/);
        assert.match(read('src/app/history-import-view.js'), /listenSourceOf\(kaona\)\.forget\(\)/, 'an import made or undone: the choice is made again');
    });
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/').replace(/^\//, '')}`) {
    let failed = 0;
    await listenSourceTests(async (name, fn) => {
        try { await fn(); console.log('ok   ' + name); } catch (e) { failed++; console.error('FAIL ' + name + '\n     ' + (e.stack || e)); }
    });
    process.exit(failed ? 1 : 0);
}
