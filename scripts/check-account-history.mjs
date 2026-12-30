// Hearts and listens back from the Kaolu Account (src/app/account-history.js): the
// plans (pure), the run against an account that has the routes of
// kaona-api-retrouver-likes-ecoutes.patch and against one that has not
// (nothing asked beyond the first question), and the real library with the
// Uppwind catalogue: removed, installed again, signed in. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createAccountHistory, planLikes, planListens, accountName } from '../src/app/account-history.js';
import { createPortableKeys } from '../src/app/portable-keys.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// The account as kaona-api keeps it once patched (src/app.js): likes under the
// ids the devices sent, listens with a growing id, the rows the devices described.
function account({ routes = true } = {}) {
    const state = { rows: {}, likes: new Map(), listens: [], calls: [], clock: 10000 };
    const like = (trackId, liked, at) => { const was = state.likes.get(trackId); if (!was || was.updatedAt < at) state.likes.set(trackId, { trackId, liked, updatedAt: at }); };
    const noRoute = () => { throw Object.assign(new Error('HTTP 404'), { status: 404 }); };
    return {
        state,
        // What the app of before did: one heart, one listen, under this device's ids.
        oldLike: (trackId, liked, at) => like(trackId, liked, at),
        oldListen: (l) => { if (!state.listens.some((x) => x.trackId === l.trackId && x.startedAt === l.startedAt)) state.listens.push({ id: state.listens.length + 1, ctxKey: null, msPlayed: 120000, durationMs: 200000, ...l }); },
        client: () => ({
            isSignedIn: () => true,
            me: () => ({ id: 'u1', email: 'lucas@example.org' }),
            async getSourceRows() { state.calls.push('getSourceRows'); if (!routes) noRoute(); return { rows: { ...state.rows } }; },
            async putSourceRows({ rows }) {
                state.calls.push('putSourceRows');
                for (const [id, prefix] of Object.entries(rows)) {
                    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !/^(uppwind|src:[A-Za-z0-9_-]{1,64})$/.test(prefix)) throw Object.assign(new Error('ligne invalide'), { status: 400 });
                    state.rows[id] = prefix;
                }
                return { rows: { ...state.rows } };
            },
            async listLikes() { state.calls.push('listLikes'); return [...state.likes.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((l) => ({ ...l })); },
            async putLikes(likes) { state.calls.push('putLikes'); if (!routes) noRoute(); for (const l of likes) like(l.trackId, !!l.liked, l.at); return { ok: true, accepted: likes.length }; },
            async listListens({ after = 0, limit = 500 } = {}) {
                state.calls.push('listListens');
                if (!routes) return state.listens.slice(-limit).reverse(); // the answer of before: an array, latest first
                const page = state.listens.filter((l) => l.id > after).slice(0, limit);
                return { listens: page.map((l) => ({ ...l })), next: page.length ? page[page.length - 1].id : after, more: page.length === limit };
            },
        }),
    };
}

// A device: its rows, its hearts, its log (what library.js gives account-history.js).
function fakeDevice(rows, { locals = [], liked = [], unliked = [], log = [] } = {}) {
    const state = { liked: new Map(liked.map((l) => [l.id, l.at])), unliked: new Map(unliked.map((l) => [l.id, l.at])), log: log.map((l) => ({ ...l })), accountRows: null, settings: new Map() };
    const library = {
        servers: rows.map((r) => ({ id: r.row, kind: r.kind || 'jellyfin', src: r.src })),
        accountSourceId: (s) => s.src,
        portableRef(id) { const m = /^sub:([^:]+):(.+)$/.exec(String(id)); const s = m && library.servers.find((x) => x.id === m[1]); return s ? `${s.src}:${m[2]}` : null; },
        idFromRef(ref) {
            const m = /^(src:[^:]+):(.+)$/.exec(String(ref));
            if (m) { const s = library.servers.find((x) => x.src === m[1]); return s ? `sub:${s.id}:${m[2]}` : null; }
            return locals.includes(ref) ? ref : null;
        },
        likeState: async () => ({ liked: [...state.liked].map(([id, at]) => ({ id, at })), unliked: [...state.unliked].map(([id, at]) => ({ id, at })) }),
        adoptAccountLikes: async ({ add, remove }) => { for (const l of add) state.liked.set(l.id, l.at); for (const id of remove) state.liked.delete(id); },
        adoptAccountListens: async (list) => { state.log.push(...list.map((l) => ({ ...l, counted: true, synced: true }))); return list.length; },
        playLogTimes: async () => state.log.map((l) => l.startedAt),
        setAccountRows: async (r) => { state.accountRows = r; },
    };
    const db = { settings: { get: async (k, d = null) => (state.settings.has(k) ? state.settings.get(k) : d), set: async (k, v) => { state.settings.set(k, v); } } };
    return { state, library, db, locals };
}

export async function accountHistoryTests(test) {
    await test('account history: the hearts’ plan — the account’s latest word for each song, under this device’s ids', () => {
        const keys = createPortableKeys(fakeDevice([{ row: 's9', src: 'src:jf' }, { row: 'u9', kind: 'uppwind', src: 'src:up' }], { locals: ['local:here'] }).library);
        const rows = { s1: 'src:jf', u1: 'uppwind', s9: 'src:jf', u9: 'uppwind' };
        assert.equal(accountName('sub:s1:10', rows), 'src:jf:10');
        assert.equal(accountName('sub:old:10', rows), null, 'a row nobody described');
        assert.equal(accountName('local:f', rows), 'local:f');
        const plan = planLikes({
            rows,
            remote: [
                { trackId: 'sub:s1:10', liked: true, updatedAt: 100 }, // another install's id of a Jellyfin song
                { trackId: 'sub:u1:42', liked: true, updatedAt: 200 }, // an Uppwind song
                { trackId: 'sub:s1:11', liked: true, updatedAt: 50 }, { trackId: 'sub:s9:11', liked: false, updatedAt: 400 }, // liked there, unliked here later
                { trackId: 'sub:s1:12', liked: false, updatedAt: 500 }, // unliked on another device after this one liked it
                { trackId: 'sub:s1:13', liked: true, updatedAt: 300 }, // this device unliked it since
                { trackId: 'local:here', liked: true, updatedAt: 600 }, { trackId: 'local:elsewhere', liked: true, updatedAt: 600 },
                { trackId: 'sub:old:1', liked: true, updatedAt: 700 }, // nobody knows that row
                { trackId: 'sub:s1:14', liked: true, updatedAt: 800 }, // here already
            ],
            liked: [{ id: 'sub:s9:12', at: 450 }, { id: 'sub:s9:14', at: 800 }, { id: 'sub:s9:99', at: 900 }, { id: 'local:mine', at: 950 }],
            unliked: [{ id: 'sub:s9:13', at: 350 }],
            hereOf: (name) => keys.hereOf(name, rows),
            nameOfHere: (id) => keys.keyOf(id) || (id.startsWith('local:') ? id : null),
        });
        assert.deepEqual(plan.add, [{ id: 'sub:s9:10', at: 100 }, { id: 'sub:u9:42', at: 200 }, { id: 'local:here', at: 600 }]);
        assert.deepEqual(plan.remove, ['sub:s9:12']);
        assert.deepEqual(plan.send, [
            { trackId: 'sub:s9:99', liked: true, at: 900 }, // given offline: the account learns it, with its time
            { trackId: 'local:mine', liked: true, at: 950 },
            { trackId: 'sub:s9:13', liked: false, at: 350 },
        ]);
    });

    await test('account history: the listens’ plan — what this device lacks, once, under its ids, a name when the source is not here', () => {
        const keys = createPortableKeys(fakeDevice([{ row: 's9', src: 'src:jf' }]).library);
        const rows = { s1: 'src:jf', n1: 'src:navi', s9: 'src:jf' };
        const have = new Set([1000]);
        const out = planListens([
            { id: 1, trackId: 'sub:s9:a', startedAt: 1000, msPlayed: 5, durationMs: 9 }, // this device's own, come back
            { id: 2, trackId: 'sub:s1:a', ctxKey: 'album:x', startedAt: 2000, msPlayed: 120000, durationMs: 200000 },
            { id: 3, trackId: 'sub:n1:b', startedAt: 3000, msPlayed: 1, durationMs: 2 },
            { id: 4, trackId: 'local:f', startedAt: 4000, msPlayed: 1, durationMs: 2 },
            { id: 5, trackId: 'sub:old:c', startedAt: 5000, msPlayed: 1, durationMs: 2 },
            { id: 6, trackId: 'sub:s1:a', startedAt: 2000, msPlayed: 120000, durationMs: 200000 }, // the same listen twice
            { id: 7, trackId: '', startedAt: 6000 }, { id: 8, trackId: 'sub:s1:a', startedAt: 'x' },
        ], { have, rows, hereOf: (name) => keys.hereOf(name, rows) });
        assert.deepEqual(out, [
            { trackId: 'sub:s9:a', ctxKey: 'album:x', startedAt: 2000, msPlayed: 120000, durationMs: 200000 },
            { trackId: 'src:navi:b', ctxKey: null, startedAt: 3000, msPlayed: 1, durationMs: 2 },
            { trackId: 'local:f', ctxKey: null, startedAt: 4000, msPlayed: 1, durationMs: 2 },
            { trackId: 'sub:old:c', ctxKey: null, startedAt: 5000, msPlayed: 1, durationMs: 2 },
        ]);
        assert.ok(have.has(2000) && have.has(5000));
    });

    await test('account history: a kaona-api without the routes — one question, 404, and nothing else is asked or sent', async () => {
        const acc = account({ routes: false });
        acc.oldLike('sub:s1:10', true, 100);
        acc.oldListen({ trackId: 'sub:s1:10', startedAt: 5000 });
        const d = fakeDevice([{ row: 's9', src: 'src:jf' }], { liked: [{ id: 'sub:s9:1', at: 1 }] });
        const history = createAccountHistory({ db: d.db, kaona: acc.client(), library: d.library, pageDelayMs: 0 });
        assert.deepEqual(await history.sync(), { ok: false });
        assert.deepEqual(await history.sync(), { ok: false });
        assert.deepEqual(acc.state.calls, ['getSourceRows'], 'asked once, not again in this session');
        assert.equal(history.capable, false);
        assert.deepEqual([...d.state.liked.keys()], ['sub:s9:1']);
        assert.equal(d.state.log.length, 0);
        assert.deepEqual(acc.state.rows, {});
        // Signed out, or a client without the methods (the demo): nothing at all.
        const out = createAccountHistory({ db: d.db, kaona: { isSignedIn: () => false, getSourceRows: async () => { throw new Error('asked'); } }, library: d.library });
        assert.deepEqual(await out.sync(), { ok: false });
        // The demo client answers as a server without the route.
        const demoDb = createLocalDb({ storage: memoryStorage() });
        const demo = createKaonaClient({ db: demoDb });
        await demo.load();
        await assert.rejects(() => demo.getSourceRows(), (e) => e.status === 404);
    });

    await test('account history: removed, installed again, signed in — the hearts and the listens are back under the new ids, nothing twice', async () => {
        const acc = account();
        // The install of before, as the app has always sent: hearts and listens under its own ids.
        const before = fakeDevice([{ row: 's1', src: 'src:jf' }, { row: 'u1', kind: 'uppwind', src: 'src:up' }], {
            locals: ['local:f1'],
            liked: [{ id: 'sub:s1:10', at: 100 }, { id: 'sub:u1:42', at: 200 }, { id: 'local:f1', at: 300 }, { id: 'sub:s1:99', at: 500 }],
            log: [{ trackId: 'sub:s1:10', startedAt: 5000 }, { trackId: 'sub:u1:42', startedAt: 6000 }, { trackId: 'local:f1', startedAt: 7000 }],
        });
        acc.oldLike('sub:s1:10', true, 100); acc.oldLike('sub:u1:42', true, 200); acc.oldLike('local:f1', true, 300);
        acc.oldLike('sub:s1:11', true, 50); acc.oldLike('sub:s1:11', false, 400);
        for (const l of before.state.log) acc.oldListen(l);
        // It is updated: it describes its rows, sends the heart given offline, and takes nothing it has.
        const h1 = createAccountHistory({ db: before.db, kaona: acc.client(), library: before.library, pageDelayMs: 0 });
        const r1 = await h1.sync();
        assert.deepEqual(acc.state.rows, { s1: 'src:jf', u1: 'uppwind' });
        assert.deepEqual([r1.likes.added, r1.likes.removed, r1.likes.sent, r1.listens.added], [0, 0, 1, 0]);
        assert.equal(acc.state.likes.get('sub:s1:99').updatedAt, 500, 'with the time it was given');
        assert.equal(before.state.log.length, 3, 'its own listens are not taken twice');

        // Removed and installed again: other rows, no file yet.
        const after = fakeDevice([{ row: 's7', src: 'src:jf' }, { row: 'u7', kind: 'uppwind', src: 'src:up2' }]);
        const h2 = createAccountHistory({ db: after.db, kaona: acc.client(), library: after.library, pageDelayMs: 0 });
        const r2 = await h2.sync();
        assert.deepEqual([...after.state.liked].sort(), [['sub:s7:10', 100], ['sub:s7:99', 500], ['sub:u7:42', 200]], 'the Jellyfin and Uppwind hearts, with their times; the unliked one and the file’s are not');
        assert.equal(r2.likes.sent, 0, 'nothing goes back');
        assert.deepEqual(after.state.log.map((l) => [l.trackId, l.startedAt, l.synced, l.counted]), [['sub:s7:10', 5000, true, true], ['sub:u7:42', 6000, true, true], ['local:f1', 7000, true, true]]);
        assert.deepEqual(after.state.accountRows, { s1: 'src:jf', u1: 'uppwind', s7: 'src:jf', u7: 'uppwind' });
        // Again: the cursor is kept, nothing comes twice.
        const r3 = await h2.sync();
        assert.deepEqual([r3.likes.added, r3.listens.added], [0, 0]);
        assert.equal(after.state.log.length, 3);
        // A listen made here and sent the usual way comes back in the next page: left out.
        after.state.log.push({ trackId: 'sub:s7:10', startedAt: 9000 });
        acc.oldListen({ trackId: 'sub:s7:10', startedAt: 9000 });
        acc.oldListen({ trackId: 'sub:s1:10', startedAt: 9500 }); // and one from another device since
        const r4 = await h2.sync();
        assert.equal(r4.listens.added, 1);
        assert.equal(after.state.log.length, 5);
        // The folder is added again on the same machine: the file's heart finds it.
        after.locals.push('local:f1');
        const r5 = await h2.sync();
        assert.equal(r5.likes.added, 1);
        assert.equal(after.state.liked.get('local:f1'), 300);
        // A heart taken back on the new install (sent the usual way): the old install follows.
        acc.oldLike('sub:s7:10', false, 20000);
        const r6 = await h1.sync();
        assert.equal(r6.likes.removed, 1);
        assert.ok(!before.state.liked.has('sub:s1:10'));
    });

    await test('account history: many listens come by pages, the cursor kept on the device', async () => {
        const acc = account();
        for (let i = 1; i <= 1234; i++) acc.oldListen({ trackId: 'sub:s1:' + (i % 7), startedAt: 100000 + i });
        acc.state.rows.s1 = 'src:jf';
        const d = fakeDevice([{ row: 's7', src: 'src:jf' }]);
        const history = createAccountHistory({ db: d.db, kaona: acc.client(), library: d.library, pageDelayMs: 0 });
        assert.equal((await history.sync()).listens.added, 1234);
        assert.equal(acc.state.calls.filter((c) => c === 'listListens').length, 3);
        assert.deepEqual(await d.db.settings.get('account:history'), { who: 'u1', after: 1234 });
        assert.ok(d.state.log.every((l) => l.trackId.startsWith('sub:s7:')));
    });

    await test('account history: the real library and the Uppwind catalogue — hearts by the catalogue’s id, listens read under this install’s ids', async () => {
        const UPPWIND = { albums: [{ slug: 'el', title: 'eternal love', year: '2026', artist: 'Uppermost', cover: '', tracks: [{ id: 'el__altitude', title: 'altitude', artist: 'Uppermost', audio: '/a/altitude.mp3' }] }] };
        const fetchImpl = async () => ({ ok: true, json: async () => UPPWIND });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const install = async (tracks = []) => {
            const db = createLocalDb({ storage: memoryStorage() });
            if (tracks.length) await db.tracks.upsertMany(tracks);
            const kaona = createKaonaClient({ db }); // the demo, signed out: the library itself sends nothing
            await kaona.load();
            const library = createLibrary({ db, platform, kaona });
            await library.load();
            const upp = await library.addUppwind({ url: 'https://uppwind.example', artists: 'Uppermost' });
            return { db, library, upp };
        };
        const file = { id: 'local:f1', path: '/m/f1.mp3', folder: '/m', title: 'Fichier', artist: 'Moi', album: 'Disque', durationMs: 200000 };
        const acc = account();
        const one = await install([file]);
        const song1 = `sub:${one.upp.id}:el__altitude`;
        one.library.toggleLike(song1);
        one.library.toggleLike('local:f1');
        await wait(5);
        const liked1 = (await one.library.likeState()).liked;
        assert.equal(liked1.length, 2);
        const h1 = createAccountHistory({ db: one.db, kaona: acc.client(), library: one.library, pageDelayMs: 0 });
        assert.equal((await h1.sync()).likes.sent, 2, 'hearts the account never got (signed out then) go up');
        assert.deepEqual(acc.state.rows, { [one.upp.id]: 'uppwind' });
        acc.oldListen({ trackId: song1, startedAt: 1700000000000, msPlayed: 150000, durationMs: 200000 });
        acc.oldListen({ trackId: 'local:f1', startedAt: 1700000300000, msPlayed: 150000, durationMs: 200000 });

        await wait(5); // another install: another row for the catalogue
        const two = await install();
        assert.notEqual(two.upp.id, one.upp.id);
        const song2 = `sub:${two.upp.id}:el__altitude`;
        const h2 = createAccountHistory({ db: two.db, kaona: acc.client(), library: two.library, pageDelayMs: 0 });
        const r = await h2.sync();
        assert.deepEqual([r.likes.added, r.likes.sent, r.listens.added], [1, 0, 2]);
        assert.equal(two.library.isLiked(song2), true, 'the Uppwind heart is back');
        assert.equal(two.library.isLiked('local:f1'), false, 'the file is not on this install');
        const at1 = liked1.find((l) => l.id === song1).at;
        assert.equal((await two.library.likeState()).liked.find((l) => l.id === song2).at, at1, 'with the time it was given');
        const log = await two.db.playLog.all();
        assert.deepEqual(log.map((l) => [l.trackId, l.startedAt, !!l.synced, !!l.counted]), [[song2, 1700000000000, true, true], ['local:f1', 1700000300000, true, true]]);
        assert.deepEqual(await two.db.playLog.unsynced(), [], 'nothing of it is sent back (nor scrobbled again)');
        const recent = await two.library.recentListens(10);
        assert.deepEqual(recent.map((x) => x.trackId), ['local:f1', song2]);
        const stats = await two.library.stats({ now: 1700000400000 });
        assert.equal(stats.totalMs, 300000, 'the statistics count them');

        // A listen kept under another install's id (written before its source was here) is read under this one's.
        await two.db.playLog.addMany([{ trackId: song1, startedAt: 1700000500000, msPlayed: 1000, durationMs: 2000, counted: true, synced: true }, { trackId: 'uppwind:el__altitude', startedAt: 1700000600000, msPlayed: 1000, durationMs: 2000, counted: true, synced: true }]);
        assert.deepEqual((await two.library.recentListens(2)).map((x) => x.trackId), [song2, song2]);
    });
}
