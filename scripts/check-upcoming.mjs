// « Prochainement » quickly (upcoming.js, Lucas, 18 Nov.: « beaucoup trop long à charger »): the sources
// of names asked together, the artists he follows in the first search, each search's answers kept and
// told as they come, and the page's searches ahead of the rest of the MusicBrainz queue.
import assert from 'node:assert/strict';
import { createUpcoming, seedArtists } from '../src/app/upcoming.js';

const memDb = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } }, m };
};
const deferred = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const settle = async (n = 20) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const names = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`);

export async function upcomingTests(test) {
    await test('upcoming: the artists he follows go first, whole, before the others in turn', () => {
        const got = seedArtists([
            { source: 'soundcloud', artists: ['S1', 'S2'] },
            { source: 'followed', artists: ['F1', 'F2', 'F3'], first: true },
            { source: 'lastfm', artists: ['L1', 'F2'] },
        ], 6);
        assert.deepEqual(got.map((a) => a.name), ['F1', 'F2', 'F3', 'S1', 'L1', 'S2']);
        assert.equal(got[1].source, 'followed');
    });

    await test('upcoming: sources asked together; each search shown as it comes; the page\'s searches go first', async () => {
        const clock = Date.parse('2026-11-18T12:00:00');
        const db = memDb();
        const started = [];
        const sc = deferred();
        const fm = deferred();
        const library = {
            soundcloudServer: { id: 'sc' },
            clientOf: () => ({ followings: () => { started.push('soundcloud'); return sc.promise; } }),
        };
        const kaona = { isSignedIn: () => true, lastfmStats: () => { started.push('lastfm'); return fm.promise; }, scrobbleStatus: async () => ({}) };
        const calls = [];
        const mb = {
            search: (entity, q, o) => {
                const d = deferred();
                calls.push({ q, priority: o.priority, d });
                return d.promise;
            },
        };
        const up = createUpcoming({
            db, library, kaona, mb, now: () => clock,
            followed: () => { started.push('followed'); return names('Followed', 12); },
            fetchImpl: async () => { throw new Error('no ListenBrainz here'); },
        });
        const told = [];
        up.onChange((next, p) => told.push({ n: next.items.length, at: next.at, p }));
        const run = up.refresh();
        await settle();
        assert.deepEqual(started.sort(), ['followed', 'lastfm', 'lastfm', 'soundcloud'], 'every source asked before any answered');
        assert.equal(calls.length, 0, 'MusicBrainz once the names are known');
        sc.resolve(names('Cloud', 15).map((name) => ({ name })));
        fm.resolve({ artists: [] });
        await settle();
        assert.equal(calls.length, 1);
        assert.equal(calls[0].priority, 'low', 'behind, nobody waiting');
        for (const n of names('Followed', 10)) assert.ok(calls[0].q.includes(`artistname:"${n}"`), `${n} in the first search`);
        assert.ok(!calls[0].q.includes('Cloud'), 'the followed ones fill the first search');
        calls[0].d.resolve({ 'release-groups': [{ id: 'rg1', title: 'Soon', 'first-release-date': '2026-12-01', 'primary-type': 'Album', 'artist-credit': [{ name: 'Followed 3' }] }] });
        await settle();
        assert.equal(told.length, 1, 'told after the first search');
        assert.deepEqual([told[0].n, told[0].at, told[0].p.done, told[0].p.total], [1, 0, 10, 27]);
        const l = await up.list();
        assert.deepEqual(l.upcoming.map((i) => i.title), ['Soon'], 'kept and listed before the end');
        assert.equal(l.at, 0, 'not marked as looked at before the end');
        // The page opens: the waiting search moves up, the next ones go first too.
        assert.equal(calls.length, 2);
        assert.equal(calls[1].priority, 'low');
        const again = up.refresh({ priority: 'high' });
        assert.equal(again, run, 'one run at a time');
        await settle();
        assert.equal(calls.length, 3, 'the waiting search asked again, higher');
        assert.deepEqual([calls[2].q, calls[2].priority], [calls[1].q, 'high']);
        calls[1].d.resolve({ 'release-groups': [] });
        calls[2].d.resolve({ 'release-groups': [] });
        await settle();
        assert.equal(calls.length, 4);
        assert.equal(calls[3].priority, 'high');
        calls[3].d.resolve({ 'release-groups': [{ id: 'rg2', title: 'Later', 'first-release-date': '2027-01-10', 'primary-type': 'Single', 'artist-credit': [{ name: 'Cloud 15' }] }] });
        const done = await run;
        assert.equal(done.at, clock);
        assert.deepEqual(done.items.map((i) => i.title).sort(), ['Later', 'Soon']);
        assert.equal(told.length, 3);
        // A next run, nobody waiting: behind again.
        const r2 = up.refresh({ force: true });
        await settle();
        assert.equal(r2 === run, false);
        await r2;
        assert.equal(calls.length, 4, 'ten minutes apart at least');
    });

    await test('upcoming: a source that does not answer holds the others back ten seconds at most', async () => {
        const db = memDb();
        const library = { soundcloudServer: { id: 'sc' }, clientOf: () => ({ followings: () => new Promise(() => {}) }) };
        const calls = [];
        const mb = { search: async (entity, q, o) => { calls.push(o.priority); return { 'release-groups': [] }; } };
        const up = createUpcoming({ db, library, mb, seedTimeoutMs: 30, followed: () => ['Someone'], fetchImpl: async () => { throw new Error('no'); } });
        const r = await up.refresh();
        assert.equal(r.artists, 1);
        assert.deepEqual(r.counts, { followed: 1 });
        assert.deepEqual(calls, ['low']);
    });
}
