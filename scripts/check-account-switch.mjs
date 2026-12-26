// One account at a time on a device (src/app/account-switch.js): what a person left goes when another account
// signs in or when they sign out, before anything is sent; what is the device's stays. Both databases (SQLite by
// node:sqlite), made-up accounts and servers. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createLocalDb } from '../src/db/local-db.js';
import { createSqlDb } from '../src/db/sql-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createLibrary } from '../src/app/library.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';
import * as shellLib from '../player/shell-lib.js';
import * as accounts from '../src/app/account-switch.js';
import { clearVideoPerson, clearLeftVideoFiles, VIDEO_KEPT_SETTINGS, VIDEO_LEFT_FILES_KEY } from '../player/shell-lib.js';
import { settleAccount, shellAccount, createAccountGate, createAccountQuestion, leaveDevice, restartPage, flushAccount, deviceOwner, keepsSetting, keepsLocal, OWNER_KEY, OWNER_EMAIL_KEY, LEFT_FILES_KEY, ASIDE_PREFIX, CHANGED_KEY } from '../src/app/account-switch.js';

const memoryStorage = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, keys: () => [...m.keys()] };
};
const ANA = { id: 'acc-ana', email: 'ana@example.com' };
const BO = { id: 'acc-bo', email: 'bo@example.com' };

async function sqlite() {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return null; }
    const raw = new DatabaseSync(':memory:');
    raw.exec(fs.readFileSync('src/db/schema.sql', 'utf8'));
    const rust = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
    for (const m of rust.matchAll(/sql:\s*"((?:[^"\\]|\\.)*)"/g)) raw.exec(m[1].replace(/\\\n\s*/g, '').replace(/\\"/g, '"').replace(/\\n/g, '\n'));
    const named = (params) => Object.fromEntries(params.map((v, i) => ['$' + (i + 1), v === undefined ? null : typeof v === 'boolean' ? Number(v) : v]));
    return createSqlDb({
        select: async (sql, params = []) => raw.prepare(sql).all(...(params.length ? [named(params)] : [])),
        execute: async (sql, params = []) => {
            // The plugin runs a list of statements in one call, the values shared.
            const parts = sql.split(';\n').map((s) => s.trim().replace(/;$/, '')).filter(Boolean);
            for (const s of parts) {
                const used = params.length ? Object.fromEntries(Object.entries(named(params)).filter(([k]) => s.includes(k))) : {};
                raw.prepare(s).run(...(Object.keys(used).length ? [used] : []));
            }
            return { rowsAffected: 1 };
        },
    });
}

/// A device Ana used: her servers, playlists, hearts, listens, settings, a download, and a folder of the machine.
async function seed(db, storage) {
    await db.folders.add('/music');
    await db.tracks.upsertMany([{ id: 'local:1', path: '/music/a.flac', folder: '/music', title: 'A', artist: 'X', album: 'Y' }]);
    await db.tracks.incrementPlay('local:1');
    await db.servers.add({ id: 'jf', name: 'Maison', kind: 'jellyfin', url: 'https://jf.example.com', username: 'ana', token: 'made-up', salt: 'u1' });
    await db.servers.add({ id: 'sp', name: 'Spotify', kind: 'spotify', url: 'https://open.spotify.com', username: 'ana', token: '', salt: '' });
    await db.likes.set('sub:jf:1', true);
    await db.playLog.add({ trackId: 'sub:jf:1', startedAt: 5, msPlayed: 1, durationMs: 1, counted: true });
    await db.playlists.create({ id: 'p1', title: 'Ma playlist' });
    await db.playlists.setItems('p1', [{ trackId: 'sub:jf:1', snapshot: { title: 'S' } }]);
    await db.offline.put({ trackId: 'sub:jf:1', path: '/app/offline/1.flac', size: 1, coverPath: '/app/offline/1.jpg', snapshot: { title: 'S' } });
    for (const k of SHARED_SETTINGS) await db.settings.set(k, 'ana');
    await db.settings.set('cache:albums:jf', ['x']);
    await db.settings.set('account:history', { who: ANA.id, after: 3 });
    await db.settings.set('radios:custom', [{ id: 'r1', name: 'Radio inventée' }]);
    await db.settings.set('kaona:deviceId', 'dev-1');
    await db.settings.set('local:roots', { docs: '/music' });
    await db.settings.set('desktop:closeToTray', true);
    for (const k of ['kaona:player:v1', 'kaona:recent-contexts', 'kaona:journal', 'kaona:profileAvatar', 'kaona:userShortcuts', 'kaona:something-new']) storage.setItem(k, 'ana');
    storage.setItem('kaona:volume', '0.5');
    storage.setItem('kaona:player:sync', '{}');
    storage.setItem('site:language', 'fr'); // the site that serves the web version has its own
}

async function assertGone(db, storage, removed) {
    assert.deepEqual(await db.servers.list(), []);
    assert.deepEqual(await db.likes.list(), []);
    assert.deepEqual(await db.playLog.all(), []);
    assert.deepEqual(await db.playlists.list(), []);
    assert.equal((await db.playlists.allItems()).size, 0);
    assert.deepEqual(await db.offline.list(), []);
    assert.deepEqual([...removed].sort(), ['/app/offline/1.flac', '/app/offline/1.jpg']);
    for (const k of SHARED_SETTINGS) if (!['ui:lang', 'player:lang'].includes(k)) assert.equal(await db.settings.get(k, null), null, k);
    for (const k of ['cache:albums:jf', 'account:history', 'account:leaving', 'radios:custom']) assert.equal(await db.settings.get(k, null), null, k);
    for (const k of ['kaona:player:v1', 'kaona:recent-contexts', 'kaona:journal', 'kaona:profileAvatar', 'kaona:userShortcuts', 'kaona:something-new']) assert.equal(storage.getItem(k), null, k);
    // the device's own
    const [track] = await db.tracks.all();
    assert.equal(track.title, 'A');
    assert.equal(track.playCount || 0, 0);
    assert.equal((await db.folders.list()).length, 1);
    assert.equal(await db.settings.get('kaona:deviceId'), 'dev-1');
    assert.deepEqual(await db.settings.get('local:roots'), { docs: '/music' });
    assert.equal(await db.settings.get('desktop:closeToTray'), true);
    assert.equal(storage.getItem('kaona:volume'), '0.5');
    assert.equal(storage.getItem('kaona:player:sync'), '{}');
    assert.equal(storage.getItem('site:language'), 'fr');
}

export async function accountSwitchTests(test) {
    const bases = [['localStorage', () => { const storage = memoryStorage(); return { storage, db: createLocalDb({ storage }) }; }]];
    if (await sqlite()) bases.push(['SQLite', async () => ({ storage: memoryStorage(), db: await sqlite() })]);
    for (const [name, make] of bases) {
        await test(`account switch (${name}): the same account keeps everything, its id noted`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            assert.equal(await deviceOwner(db), ANA.id, 'known from the listens it read, before the mark existed');
            assert.deepEqual(await settleAccount({ db, storage, user: ANA }), { cleared: false });
            assert.equal(await db.settings.get(OWNER_KEY), ANA.id);
            assert.deepEqual(await settleAccount({ db, storage, user: null }), { cleared: false }, 'a session that ended keeps its device');
            assert.equal((await db.servers.list()).length, 2);
            assert.equal(storage.getItem('kaona:player:v1'), 'ana');
        });
        await test(`account switch (${name}): another account finds nothing of the last one`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            const removed = [];
            await db.settings.set('kaona:session', { token: 't', user: BO });
            assert.deepEqual(await settleAccount({ db, storage, user: BO, removeFiles: async (p) => { removed.push(...p); } }), { cleared: true });
            await assertGone(db, storage, removed);
            assert.equal((await db.settings.get('kaona:session')).user.id, BO.id);
            assert.equal(await db.settings.get(OWNER_KEY), BO.id);
            assert.deepEqual(await settleAccount({ db, storage, user: BO }), { cleared: false }, 'once');
        });
        await test(`account switch (${name}): signed out, the device is nobody's; its owner back finds what only it had`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db);
            const removed = [];
            assert.deepEqual(await settleAccount({ db, storage, user: null, removeFiles: async (p) => { removed.push(...p); } }), { cleared: true });
            await assertGone(db, storage, removed);
            assert.equal(await deviceOwner(db), '');
            await settleAccount({ db, storage, user: BO });
            assert.equal(await db.settings.get('radios:custom', null), null, 'not shown to another account');
            await settleAccount({ db, storage, user: ANA });
            assert.equal((await db.settings.get('radios:custom'))[0].id, 'r1');
            assert.equal(storage.getItem('kaona:userShortcuts'), 'ana');
            assert.equal(await db.settings.get(ASIDE_PREFIX + ANA.id, null), null);
        });
        await test(`account switch (${name}): an account erased leaves nothing aside`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db, { forget: true });
            await settleAccount({ db, storage, user: null });
            assert.equal(await db.settings.get(ASIDE_PREFIX + ANA.id, null), null);
        });
        await test(`account switch (${name}): a clearing that fails is said, and tried again`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            const broken = { ...db, clearPerson: async () => { throw new Error('disk'); } };
            const error = console.error; console.error = () => {};
            try {
                assert.deepEqual(await settleAccount({ db: broken, storage, user: BO }), { cleared: false, failed: true, other: true });
                assert.deepEqual(await settleAccount({ db, storage, user: BO, clearElsewhere: async () => { throw new Error('Video'); } }), { cleared: false, failed: true, other: true });
            } finally { console.error = error; }
            assert.equal(await deviceOwner(db), ANA.id);
            assert.deepEqual(await settleAccount({ db, storage, user: BO }), { cleared: true });
        });
        await test(`account switch (${name}): nobody noted, the e-mail whose sources were read says whose it is; that person is asked nothing`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await db.settings.set('account:history', null);
            await db.settings.set('sources:state', { seen: { email: ANA.email, ids: [] } });
            const asked = [];
            const gate = createAccountGate({ db, storage, ask: async (q) => { asked.push(q); return false; } });
            assert.equal(await gate({ id: 'acc-other', email: BO.email }), 'refuse');
            assert.deepEqual(asked, [{ sure: false, known: true, another: true, email: 'a•••@example.com' }]);
            assert.equal(await gate({ id: ANA.id, email: ' Ana@Example.com ' }), 'keep');
            assert.equal(asked.length, 1);
            assert.deepEqual(await settleAccount({ db, storage, user: ANA }), { cleared: false });
            assert.equal((await db.servers.list()).length, 2);
        });
        await test(`account switch (${name}): nobody known, « it is my account » keeps everything; « start fresh » clears, and only then`, async () => {
            for (const answer of ['keep', true]) {
                const { db, storage } = await make();
                await seed(db, storage);
                await db.settings.set('account:history', null);
                const asked = [];
                const gate = createAccountGate({ db, storage, ask: async (q) => { asked.push(q); return answer; } });
                assert.equal(await gate(ANA), answer === 'keep' ? 'keep' : 'restart');
                assert.deepEqual(asked, [{ sure: false, known: false, another: false, email: '' }]);
                assert.deepEqual(await settleAccount({ db, storage, user: ANA }), { cleared: answer === true });
                assert.equal((await db.servers.list()).length, answer === 'keep' ? 2 : 0);
                assert.equal((await db.likes.list()).length, answer === 'keep' ? 1 : 0);
                assert.equal(await db.settings.get(OWNER_KEY), ANA.id);
            }
        });
        await test(`account switch (${name}): nothing goes without a question under an owner that is only guessed`, async () => {
            for (const guess of [(db) => db.settings.set('account:history', { who: BO.id }), (db) => db.settings.set('sources:state', { seen: { email: BO.email } })]) {
                const { db, storage } = await make();
                await seed(db, storage);
                await guess(db);
                assert.deepEqual(await settleAccount({ db, storage, user: ANA }), { cleared: false });
                assert.equal((await db.servers.list()).length, 2);
                assert.equal(await db.settings.get(OWNER_KEY), ANA.id);
            }
        });
        await test(`account switch (${name}): the owner back after a sign-out that did not go through keeps the device`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db);
            const said = console.error; console.error = () => {};
            try {
                const removed = [];
                const r = await settleAccount({ db, storage, user: null, removeFiles: async (p) => { removed.push(...p); return p.length; }, clearElsewhere: async () => { throw new Error('Video'); } });
                assert.deepEqual(r, { cleared: false, failed: true, other: false });
                assert.deepEqual(removed, [], 'no file goes while its row stays');
                assert.equal(storage.getItem('kaona:player:v1'), 'ana');
            } finally { console.error = said; }
            assert.equal(await createAccountGate({ db, storage, ask: async () => { throw new Error('asked'); } })(ANA), 'keep');
            assert.deepEqual(await settleAccount({ db, storage, user: ANA }), { cleared: false });
            assert.equal((await db.servers.list()).length, 2);
        });
        await test(`account switch (${name}): another account whose clearing failed: it is due at the next start, whoever is signed in`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            const said = console.error; console.error = () => {};
            try { await settleAccount({ db: { ...db, clearPerson: async () => { throw new Error('disk'); } }, storage, user: BO }); } finally { console.error = said; }
            assert.deepEqual(await settleAccount({ db, storage, user: null }), { cleared: true });
            assert.equal((await db.servers.list()).length, 0);
        });
        await test(`account switch (${name}): the same e-mail under another id is the same person`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            assert.equal(await db.settings.get(OWNER_EMAIL_KEY), ANA.email);
            const again = { id: 'acc-ana-2', email: ' ANA@example.com' };
            assert.equal(await createAccountGate({ db, storage, ask: async () => { throw new Error('asked'); } })(again), 'keep');
            assert.deepEqual(await settleAccount({ db, storage, user: again }), { cleared: false });
            assert.equal(await db.settings.get(OWNER_KEY), again.id);
            assert.equal((await db.servers.list()).length, 2);
            await settleAccount({ db, storage, user: BO });
            assert.equal(await db.settings.get(OWNER_EMAIL_KEY), BO.email);
            await leaveDevice(db);
            await settleAccount({ db, storage, user: null });
            assert.equal(await db.settings.get(OWNER_EMAIL_KEY, ''), '', 'nobody’s once they left');
        });
        await test(`account switch (${name}): a clearing begun twice keeps what the first pass had set aside`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db);
            const said = console.error; console.error = () => {};
            try { await settleAccount({ db: { ...db, clearPerson: async () => { throw new Error('killed here'); } }, storage, user: null }); } finally { console.error = said; }
            assert.equal(storage.getItem('kaona:userShortcuts'), null, 'the first pass had begun');
            await settleAccount({ db, storage, user: null });
            await settleAccount({ db, storage, user: ANA });
            assert.equal(storage.getItem('kaona:userShortcuts'), 'ana');
            assert.equal((await db.settings.get('radios:custom'))[0].id, 'r1');
        });
        await test(`account switch (${name}): the hearts and the play counts of the folders’ songs come back with their person, no server among what is set aside`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await db.likes.set('local:1', true, 7);
            await db.tracks.incrementPlay('local:1', 9);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db);
            await settleAccount({ db, storage, user: null });
            const aside = await db.settings.get(ASIDE_PREFIX + ANA.id);
            assert.deepEqual(aside.hearts, [['local:1', 7]]);
            assert.ok(!/jf\.example\.com|made-up|sub:/.test(JSON.stringify(aside)), 'neither address nor token');
            assert.equal((await db.likes.list()).length, 0);
            assert.equal((await db.tracks.all())[0].playCount || 0, 0);
            let shown = 0;
            await createAccountGate({ db, storage, ask: async () => false, onBack: async () => { shown++; } })(ANA);
            assert.equal(shown, 1);
            assert.deepEqual((await db.likes.list()).map((l) => [l.trackId, l.createdAt]), [['local:1', 7]]);
            const [track] = await db.tracks.all();
            assert.deepEqual([track.playCount, track.lastPlayedAt], [2, 9]);
        });
        await test(`account switch (${name}): hearts or counts that cannot be put back stop neither a start nor a sign-in, and stay aside`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await db.likes.set('local:1', true, 7);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db);
            await settleAccount({ db, storage, user: null });
            const broken = { ...db, tracks: { ...db.tracks, restorePlays: async () => { throw new Error('refused'); } } };
            const said = console.warn; console.warn = () => {};
            try {
                assert.equal(await createAccountGate({ db: broken, storage, ask: async () => false })(ANA), 'keep');
                assert.deepEqual(await settleAccount({ db: broken, storage, user: ANA }), { cleared: false });
            } finally { console.warn = said; }
            assert.equal((await db.settings.get('radios:custom'))[0].id, 'r1');
            assert.equal((await db.likes.list()).length, 1);
            assert.deepEqual((await db.settings.get(ASIDE_PREFIX + ANA.id)).hearts, []);
            await settleAccount({ db, storage, user: ANA });
            assert.equal((await db.tracks.all())[0].playCount, 1);
            assert.equal(await db.settings.get(ASIDE_PREFIX + ANA.id, null), null);
        });
        await test(`account switch (${name}): a downloaded file that would not go is tried again at the next starts, not for ever, never one in use`, async () => {
            const { db, storage } = await make();
            await seed(db, storage);
            await settleAccount({ db, storage, user: ANA });
            await leaveDevice(db);
            let gone = 1;
            const calls = [];
            const removeFiles = async (p) => { calls.push([...p].sort()); return Math.min(gone, p.length); };
            assert.deepEqual(await settleAccount({ db, storage, user: null, removeFiles }), { cleared: true });
            assert.deepEqual(calls, [['/app/offline/1.flac', '/app/offline/1.jpg']]);
            await db.offline.put({ trackId: 'sub:x:1', path: '/app/offline/1.flac', size: 1, coverPath: null, snapshot: { title: 'S' } });
            gone = 0;
            await settleAccount({ db, storage, user: BO, removeFiles });
            assert.deepEqual(calls[1], ['/app/offline/1.jpg'], 'downloaded again since: left alone');
            gone = 1;
            await settleAccount({ db, storage, user: BO, removeFiles });
            assert.equal(await db.settings.get(LEFT_FILES_KEY, null), null);
            await settleAccount({ db, storage, user: BO, removeFiles });
            assert.equal(calls.length, 3, 'nothing left to try');
            gone = 0;
            await db.settings.set(LEFT_FILES_KEY, { paths: ['/app/offline/2.flac'], tries: 0 });
            for (let i = 0; i < 20; i++) await settleAccount({ db, storage, user: BO, removeFiles });
            assert.ok(calls.length < 12, 'given up after a few starts');
        });
    }

    // ----- the device waits for its owner -----
    const API = 'https://api.example.com';
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    // A made-up kaona-api: `alive`, the tokens it knows; `people`, whose code is typed.
    const server = (...tokens) => {
        const api = { alive: new Set(tokens), people: {}, calls: [], hang: '' };
        api.fetchImpl = async (u, init = {}) => {
            const p = new URL(String(u)).pathname;
            const token = String(new Headers(init.headers).get('authorization') || '').replace('Bearer ', '');
            api.calls.push([init.method, p, token]);
            if (api.hang === p) return new Promise(() => {});
            if (p.endsWith('/verify')) { const { email } = JSON.parse(init.body); const tok = 'new-' + email; api.alive.add(tok); return reply({ token: tok, user: api.people[email], expiresAt: Date.now() + 1e6 }); }
            if (!api.alive.has(token)) return reply({ error: 'session' }, 401);
            if (p.endsWith('/logout')) api.alive.delete(token);
            if (p === '/v1/me' && init.method === 'DELETE') api.alive.delete(token);
            return reply({});
        };
        return api;
    };
    // The account's part of main.js's boot, then what the page does with it.
    const start = async ({ db, storage }, api, more = {}) => {
        const kaona = createKaonaClient({ db, baseUrl: API, fetchImpl: api.fetchImpl });
        await kaona.load();
        const settled = await accounts.startAccount({ db, kaona, storage, ...more });
        const page = { kaona, settled, restarts: 0 };
        kaona.setAccountGate(createAccountGate({ db, storage, ask: more.ask || (async () => { throw new Error('asked'); }) }), () => { page.restarts++; });
        kaona.onSessionEnded(() => { page.restarts++; });
        return page;
    };
    const signedIn = async (make, api) => {
        const world = await make();
        await seed(world.db, world.storage);
        await world.db.settings.set('kaona:session', { token: 'tok-ana', user: ANA });
        assert.equal((await start(world, api)).settled.lock, null);
        return world;
    };
    for (const [name, make] of bases) {
        await test(`account switch (${name}): the owner’s session ended: the device waits for them, nothing is cleared, and they find it all`, async () => {
            const api = server('tok-ana');
            const world = await signedIn(make, api);
            const { db, storage } = world;
            const open = await start(world, api);
            api.alive.clear();
            await assert.rejects(open.kaona.refreshAccount(), (e) => e.status === 401);
            assert.equal(open.restarts, 1, 'the page open starts again');
            for (let i = 0; i < 2; i++) {
                const page = await start(world, api);
                assert.deepEqual(page.settled, { cleared: false, lock: { email: 'a•••@example.com' } });
                assert.equal(page.kaona.isSignedIn(), false);
            }
            assert.equal((await db.servers.list()).length, 2);
            assert.equal((await db.offline.list()).length, 1);
            assert.equal(storage.getItem('kaona:player:v1'), 'ana');
            assert.equal((await start(world, api, { waits: false })).settled.lock, null, 'a phone, a TV: open and signed out, as before');
            api.people[ANA.email] = ANA;
            const page = await start(world, api);
            await page.kaona.verify({ email: ANA.email, code: '1' });
            const back = await start(world, api);
            assert.deepEqual([back.settled.cleared, back.settled.lock, back.kaona.isSignedIn()], [false, null, true]);
            assert.equal((await db.servers.list()).length, 2);
            assert.equal((await db.likes.list()).length, 1);
        });
        await test(`account switch (${name}): the device waiting: « start fresh » and another account both clear it, what its owner made is set aside`, async () => {
            for (const how of ['fresh', 'other']) {
                const api = server('tok-ana');
                const world = await signedIn(make, api);
                const { db, storage } = world;
                await db.settings.set('kaona:session', null);
                api.people[BO.email] = BO;
                const asked = [];
                const page = await start(world, api, { ask: async (q) => { asked.push(q); return asked.length > 1; } });
                assert.ok(page.settled.lock);
                if (how === 'fresh') await leaveDevice(db);
                else {
                    await assert.rejects(page.kaona.verify({ email: BO.email, code: '1' }), (e) => e.code === 'account_kept');
                    assert.ok((await start(world, api)).settled.lock, 'refused: it still waits');
                    page.kaona.verify({ email: BO.email, code: '1' });
                    await new Promise((r) => setTimeout(r, 30));
                    assert.equal(asked[0].sure, true);
                    assert.equal(page.restarts, 1);
                }
                const removed = [];
                assert.equal((await start(world, api, { removeFiles: async (p) => { removed.push(...p); } })).settled.cleared, true);
                await assertGone(db, storage, removed);
                const next = await start(world, api);
                assert.equal(next.settled.lock, null);
                assert.equal(next.kaona.isSignedIn(), how === 'other');
                assert.equal((await db.settings.get(ASIDE_PREFIX + ANA.id)).settings['radios:custom'][0].id, 'r1');
            }
        });
        await test(`account switch (${name}): a device nobody was noted on never waits; nor one whose person signed out`, async () => {
            const world = await make();
            await seed(world.db, world.storage);
            assert.equal((await start(world, server())).settled.lock, null, 'signed out before the marks: everything stays, as before');
            assert.equal((await world.db.servers.list()).length, 2);
            const api = server('tok-ana');
            const left = await signedIn(make, api);
            await leaveDevice(left.db);
            await left.db.settings.set('kaona:session', null);
            assert.equal((await start(left, api)).settled.cleared, true);
            assert.equal((await start(left, api)).settled.lock, null);
        });
        await test(`account switch (${name}): a clearing that did not go through does not open the device; its owner may still come back`, async () => {
            const api = server('tok-ana');
            const world = await signedIn(make, api);
            const { db } = world;
            await leaveDevice(db);
            await db.settings.set('kaona:session', null);
            const said = console.error; console.error = () => {};
            let page;
            try { page = await start(world, api, { clearElsewhere: async () => { throw new Error('Video'); } }); } finally { console.error = said; }
            assert.deepEqual([page.settled.failed, !!page.settled.lock], [true, true]);
            api.people[ANA.email] = ANA;
            await page.kaona.verify({ email: ANA.email, code: '1' });
            const back = await start(world, api);
            assert.deepEqual([back.settled.cleared, back.settled.lock], [false, null]);
            assert.equal((await db.servers.list()).length, 2);
        });
        await test(`account switch (${name}): the app closed in the middle of a sign-out: the next start ends the session on the server too`, async () => {
            const api = server('tok-ana');
            const world = await signedIn(make, api);
            const { db } = world;
            await leaveDevice(db); // and nothing after it
            const page = await start(world, api);
            assert.equal(api.alive.has('tok-ana'), false);
            assert.equal(page.settled.cleared, true);
            assert.equal(page.kaona.isSignedIn(), false);
            assert.equal(await db.settings.get('kaona:session', null), null);
            assert.equal(await deviceOwner(db), '');
            // Another account, accepted while a clearing was due, keeps its session.
            const other = await signedIn(make, server('tok-ana'));
            await leaveDevice(other.db);
            await other.db.settings.set('kaona:session', { token: 'tok-bo', user: BO });
            const bo = server('tok-bo');
            assert.equal((await start(other, bo)).settled.cleared, true);
            assert.equal((await start(other, bo)).kaona.me().id, BO.id);
        });
        await test(`account switch (${name}): nobody noted, another e-mail known: « keep everything » is not taken, whatever is answered`, async () => {
            for (const mark of [['sources:state', { seen: { email: ANA.email } }], ['account:history', { who: ANA.email }]]) {
                const { db, storage } = await make();
                await seed(db, storage);
                await db.settings.set('account:history', null);
                await db.settings.set(...mark);
                const gate = createAccountGate({ db, storage, ask: async () => 'keep' });
                assert.equal(await gate(BO), 'refuse');
                assert.equal(await db.settings.get(OWNER_KEY, ''), '');
                assert.equal((await db.servers.list()).length, 2);
                assert.equal(await gate({ id: 'acc-ana-2', email: ANA.email }), 'keep', 'its own person is asked nothing');
            }
        });
    }

    await test('account switch: only the session’s own refusal ends it: not an earlier one’s, not one while signing out or erasing the account', async () => {
        const db = createLocalDb({ storage: memoryStorage() });
        await db.settings.set('kaona:session', { token: 'old', user: ANA });
        let hold = null;
        let refuseNext = false;
        const fetchImpl = async (u, init = {}) => {
            const p = new URL(String(u)).pathname;
            if (p.endsWith('/verify')) return reply({ token: 'new', user: ANA, expiresAt: 1 });
            if (p.endsWith('/sources')) { await new Promise((r) => { hold = r; }); return reply({}, 401); }
            if (init.method === 'DELETE') { if (hold) hold(); await new Promise((r) => setTimeout(r, 10)); return refuseNext ? reply({}, 401) : reply({}); }
            return reply({});
        };
        const kaona = createKaonaClient({ db, baseUrl: API, fetchImpl });
        await kaona.load();
        let ended = 0;
        kaona.onSessionEnded(() => { ended++; });
        const late = kaona.listSources().catch((e) => e.status);
        await new Promise((r) => setTimeout(r, 5));
        await kaona.verify({ email: ANA.email, code: '1' });
        hold();
        assert.equal(await late, 401);
        assert.deepEqual([kaona.isSignedIn(), ended, (await db.settings.get('kaona:session')).token], [true, 0, 'new']);
        const during = kaona.listSources().catch((e) => e.status);
        await new Promise((r) => setTimeout(r, 5));
        await kaona.deleteAccount();
        assert.equal(await during, 401);
        assert.deepEqual([kaona.isSignedIn(), ended], [false, 0]);
        await kaona.verify({ email: ANA.email, code: '1' });
        refuseNext = true;
        await assert.rejects(kaona.deleteAccount(), (e) => e.status === 401);
        assert.deepEqual([kaona.isSignedIn(), ended], [false, 1], 'it had ended before');
    });

    await test('account switch: a server that never answers a sign-out holds nobody up', async () => {
        const db = createLocalDb({ storage: memoryStorage() });
        await db.settings.set('kaona:session', { token: 'tok-ana', user: ANA });
        const api = server('tok-ana');
        api.hang = '/v1/auth/logout';
        const kaona = createKaonaClient({ db, baseUrl: API, fetchImpl: api.fetchImpl });
        await kaona.load();
        const real = globalThis.setTimeout;
        globalThis.setTimeout = (fn, ms, ...a) => real(fn, Math.min(ms, 20), ...a);
        let r;
        try { r = await Promise.race([kaona.signOut().then(() => 'out'), new Promise((resolve) => real(() => resolve('stuck'), 500))]); } finally { globalThis.setTimeout = real; }
        assert.equal(r, 'out');
        assert.equal(await db.settings.get('kaona:session', null), null);
    });

    await test('account switch: a session made in Kaona Video enters Music only where Music’s own sign-in would ask nothing', async () => {
        const jf = { id: 'jf', name: 'Maison', kind: 'jellyfin', url: 'https://jf.example.com', username: 'ana', token: 'made-up', salt: 'u1' };
        const sp = { id: 'sp', name: 'Spotify', kind: 'spotify', url: 'https://open.spotify.com', username: 'ana', token: '', salt: '' };
        const cases = [
            ['nothing here', {}, []], ['a server alone', {}, [jf]], ['a linked service', {}, [sp]],
            ['the e-mail last read', { 'sources:state': { seen: { email: ANA.email }, known: { jf: 1 } } }, [jf]],
            ['the listens’ account', { 'account:history': { who: ANA.id } }, [jf]],
            ['what an account knows', { 'known:account': { at: 1 } }, []],
            ['an owner', { [OWNER_KEY]: ANA.id, [OWNER_EMAIL_KEY]: ANA.email }, [jf]],
        ];
        for (const [what, settings, servers] of cases) for (const user of [ANA, BO, { id: 'acc-ana-2', email: ' Ana@Example.com' }]) {
            const db = createLocalDb({ storage: memoryStorage() });
            for (const [k, v] of Object.entries(settings)) await db.settings.set(k, v);
            for (const s of servers) await db.servers.add(s);
            let asked = false;
            await createAccountGate({ db, ask: async () => { asked = true; return false; } })(user);
            const put = {};
            const store = (values, rows) => ({ getSetting: async (k) => values[k], setSetting: async (k, v) => { put[k] = v; }, delSetting: async () => {}, listServers: async () => rows, insertServer: async () => {}, updateServer: async () => {}, deleteServer: async () => {} });
            const r = await shellLib.runSharedSync({ music: store({ ...settings }, servers), video: store({ 'kaona:session': { token: 'tok-v', user } }, []) });
            assert.equal(r.ok, true);
            assert.equal(!!put['kaona:session'], !asked, `${what}, ${user.id}`);
        }
    });

    await test('account switch: Kaona Video waits behind an owner who is away, and comes back once the device opens', async () => {
        const store = (session, owner) => ({ getSetting: async (k) => { const v = k === OWNER_KEY ? owner : session; if (v instanceof Error) throw v; return v; } });
        const no = new Error('no answer');
        for (const [session, owner, away] of [[null, ANA.id, true], [no, ANA.id, true], [{ token: 't' }, ANA.id, false], [null, '', false], [null, undefined, false], [null, no, false]]) assert.equal(await shellLib.ownerAway(store(session, owner)), away);
        let away = true;
        let hold = shellLib.createAccountHold({ away: async () => away });
        assert.equal(await hold.check(), true);
        assert.deepEqual([hold.locked, hold.settled], [true, false]);
        hold.lock();
        hold.clearing();
        assert.equal(hold.refuses(), true, 'still while Music clears');
        assert.equal(hold.settle(), true, 'Video was asked for');
        assert.deepEqual([hold.locked, await hold.check(), hold.settle()], [false, false, false]);
        hold.lock({ shown: true });
        assert.equal(hold.settle(), true, 'it was on screen');
        // Open, with nothing to copy (a clearing that did not go through): Video starts, Music’s word is enough.
        hold = shellLib.createAccountHold({ away: async () => true });
        assert.equal(await hold.check(), true);
        assert.equal(hold.settle({ copies: false }), true);
        assert.deepEqual([hold.settled, await hold.check()], [false, false]);
        // Music’s word, come while its database was read, wins.
        let answer;
        hold = shellLib.createAccountHold({ away: () => new Promise((r) => { answer = r; }) });
        const asked = hold.check();
        hold.settle();
        answer(true);
        assert.equal(await asked, false);
    });

    await test('account switch: the films being prepared for a person stop and leave the list, the one under way included; the films made stay', async () => {
        // As prepare60.rs: a running job stops a moment after « cancel », « remove » refused until then.
        const queue = (jobs, stops = 2) => {
            const q = { jobs: jobs.map(([id, status]) => ({ id, status })), running: (jobs.find((j) => j[1] === 'calcul') || [])[0], did: [] };
            q.list = async () => q.jobs.map((j) => ({ ...j }));
            q.control = async (id, action) => {
                const j = q.jobs.find((x) => x.id === id);
                q.did.push(action);
                if (!j) throw new Error('travail inconnu');
                if (action === 'cancel') { j.status = 'annule'; return; }
                assert.equal(action, 'remove');
                if (q.running === id) { if (stops-- <= 0) q.running = ''; throw new Error('arrêtez d’abord ce travail'); }
                assert.ok(['fini', 'erreur', 'annule'].includes(j.status));
                q.jobs = q.jobs.filter((x) => x !== j);
            };
            return q;
        };
        const q = queue([['1', 'calcul'], ['2', 'attente'], ['3', 'fini'], ['4', 'pause'], ['5', 'erreur']]);
        const video = { select: async () => [], exec: async () => {}, clearSession: async () => {}, files: { pending: async () => [], ack: async () => {}, cancel: async () => {}, remove: async () => {} } };
        await clearVideoPerson({ ...video, prepared: q });
        assert.deepEqual(q.jobs, []);
        assert.equal(q.did.filter((a) => a === 'cancel').length, 3);
        const said = console.warn; console.warn = () => {};
        try {
            // One that never stops, or an app without these commands, holds nothing up for ever and fails nothing.
            const stuck = queue([['1', 'calcul'], ['2', 'attente']], Infinity);
            await shellLib.clearPreparedQueue(stuck, { waitMs: 20, everyMs: 5 });
            assert.deepEqual(stuck.jobs.map((j) => j.id), ['1']);
            await clearVideoPerson({ ...video, prepared: { list: async () => { throw new Error('unknown command'); }, control: async () => {} } });
        } finally { console.warn = said; }
        const shell = fs.readFileSync('player/shell.js', 'utf8');
        for (const c of ['prepare60_list', 'prepare60_control']) assert.ok(shell.includes(`plugin:video|${c}`) && fs.readFileSync('src-tauri/build.rs', 'utf8').includes(`"${c}"`), c);
    });

    await test('account switch: the start stops on « sign in again » before the library is made', () => {
        const main = fs.readFileSync(path.join('src', 'main.js'), 'utf8');
        const at = main.indexOf('if (settled.lock) {');
        assert.ok(at > 0 && at < main.indexOf('createLibrary({ db'));
        assert.match(main.slice(at, at + 400), /shell\.lock\(\)[\s\S]*waitForOwner\([\s\S]*return;/);
    });

    await test('account switch: a sign-in asks first; refused, that session is closed and nothing changes; accepted, this page never has it', async () => {
        const storage = memoryStorage();
        const db = createLocalDb({ storage });
        const calls = [];
        const fetchImpl = async (u, init = {}) => {
            const p = new URL(String(u)).pathname;
            calls.push([p, new Headers(init.headers).get('authorization')]);
            const body = p.endsWith('/verify') || p.endsWith('/poll') ? { token: 'tok-bo', user: BO, expiresAt: Date.now() + 1e6 } : {};
            return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const kaona = createKaonaClient({ db, baseUrl: 'https://api.example.com', fetchImpl });
        await kaona.load();
        await db.settings.set(OWNER_KEY, ANA.id);
        let answer = false;
        let restarted = 0;
        kaona.setAccountGate(createAccountGate({ db, storage, ask: async () => answer }), () => { restarted++; });
        for (const signIn of [() => kaona.verify({ email: BO.email, code: '1' }), () => kaona.pollDeviceSignIn('p'), async () => (await kaona.verify({ token: 'x', hold: true })).keep()]) {
            calls.length = 0;
            await assert.rejects(signIn(), (e) => e.code === 'account_kept');
            assert.deepEqual(calls.at(-1), ['/v1/auth/logout', 'Bearer tok-bo']);
            assert.equal(kaona.isSignedIn(), false);
            assert.equal(await db.settings.get('kaona:session', null), null);
        }
        answer = true;
        calls.length = 0;
        kaona.verify({ email: BO.email, code: '1' });
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(restarted, 1);
        assert.equal(kaona.isSignedIn(), false, 'nothing of this page can leave for that account');
        assert.equal((await db.settings.get('kaona:session')).user.id, BO.id);
        assert.deepEqual(calls.map((c) => c[0]), ['/v1/auth/magic-link/verify']);
        // Nobody's device: the first account takes it without a question.
        const db2 = createLocalDb({ storage: memoryStorage() });
        const k2 = createKaonaClient({ db: db2, baseUrl: 'https://api.example.com', fetchImpl });
        await k2.load();
        k2.setAccountGate(createAccountGate({ db: db2, ask: async () => { throw new Error('asked'); } }), () => { throw new Error('restarted'); });
        await k2.verify({ email: BO.email, code: '1' });
        assert.equal(k2.isSignedIn(), true);
        assert.equal(await db2.settings.get(OWNER_KEY), BO.id);
    });

    await test('account switch: an app from before the marks, signed out with an account’s things still here: asked, then cleared', async () => {
        for (const leave of [(db) => db.settings.set('known:account', { at: 1, artists: ['x'], songs: [] }), (db) => db.servers.add({ id: 'sp', kind: 'spotify', name: 'Spotify', url: 'https://open.spotify.com', username: 'ana', token: '', salt: '', addedAt: 1 })]) {
            const db = createLocalDb({ storage: memoryStorage() });
            await leave(db);
            await db.settings.set('youtube:key', 'made-up');
            let answer = false;
            const gate = createAccountGate({ db, ask: async () => answer });
            assert.equal(await gate(BO), 'refuse');
            assert.equal(await db.settings.get('youtube:key'), 'made-up');
            answer = true;
            assert.equal(await gate(BO), 'restart');
            assert.deepEqual(await settleAccount({ db, user: BO }), { cleared: true });
            assert.equal(await db.settings.get('youtube:key', null), null);
            assert.equal((await db.servers.list()).length, 0);
            assert.equal(await deviceOwner(db), BO.id);
            // Theirs after all: nothing goes.
            const kept = createLocalDb({ storage: memoryStorage() });
            await leave(kept);
            assert.equal(await createAccountGate({ db: kept, ask: async () => 'keep' })(BO), 'keep');
            assert.deepEqual(await settleAccount({ db: kept, user: BO }), { cleared: false });
            assert.equal(await deviceOwner(kept), BO.id);
            // The same things under a session still open belong to it: nothing is asked nor cleared.
            const mine = createLocalDb({ storage: memoryStorage() });
            await leave(mine);
            assert.deepEqual(await settleAccount({ db: mine, user: BO }), { cleared: false });
            assert.equal(await deviceOwner(mine), BO.id);
        }
    });

    await test('account switch: the question: « keep all » is an answer when nobody is known, clearing is always said twice, what could not be sent is said', async () => {
        const t = (k) => k.replace('accountSwitch.', '');
        const run = async (answers, sure, sent = true, more = {}) => {
            const seen = [];
            const ask = createAccountQuestion({ t, note: () => 'note', send: async () => sent, confirm: async (text, o) => { seen.push([text, o]); return answers.shift(); } });
            return [await ask({ sure, ...more }), seen];
        };
        let [r, seen] = await run([true], false);
        assert.equal(r, 'keep');
        assert.deepEqual([seen[0][0], seen[0][1].ok, seen[0][1].other, seen[0][1].careful], ['unsure', 'mine', 'fresh', true]);
        assert.equal((await run([false], false))[0], false);
        assert.equal((await run(['other', false], false))[0], false);
        [r, seen] = await run(['other', true], false);
        assert.equal(r, true);
        assert.deepEqual([seen[1][0], seen[1][1].body, seen[1][1].danger, seen[1][1].careful], ['freshAsk', 'note', true, true]);
        // Another account's e-mail is known: it is named, and « keep everything » is no answer.
        const known = { known: true, another: true, email: 'a•••@example.com' };
        [r, seen] = await run([true, true], false, true, known);
        assert.equal(r, true);
        assert.deepEqual([seen[0][0], seen[0][1].ok, seen[0][1].other, seen[0][1].careful], ['unsureOf', 'fresh', undefined, true]);
        assert.deepEqual([seen[1][0], seen[1][1].danger], ['freshAsk', true]);
        assert.equal((await run([true, false], false, true, known))[0], false);
        [r, seen] = await run([false], false, true, known);
        assert.deepEqual([r, seen.length], [false, 1]);
        // Known by its id alone: « start fresh » is put forward, « keep everything » stays.
        assert.equal((await run(['other'], false, true, { known: true }))[0], 'keep');
        assert.equal((await run([true], false, true, { known: true }))[1][0][0], 'unsure', 'known by its id alone: no address to say');
        [r, seen] = await run([true], true);
        assert.equal(r, true);
        assert.deepEqual([seen.length, seen[0][0], seen[0][1].other, seen[0][1].body], [1, 'other', undefined, 'note']);
        [r, seen] = await run([true, false], true, false);
        assert.equal(r, false);
        assert.equal(seen[1][0], 'unsent');
        assert.equal((await run([true, true], true, false))[0], true);
    });

    await test('account switch: a heart the account did not get is counted, kept over a restart, and sent later, its latest word only', async () => {
        const storage = memoryStorage();
        const db = createLocalDb({ storage });
        await db.tracks.upsertMany([1, 2, 3].map((n) => ({ id: 'local:' + n, path: `/music/${n}.flac`, folder: '/music', title: 'T' + n, artist: 'X', album: 'Y' })));
        const net = { on: true, refuse: '', status: 403 };
        const told = [];
        const fetchImpl = async (u, init = {}) => {
            const p = decodeURIComponent(new URL(String(u)).pathname);
            if (!net.on) throw new TypeError('offline');
            const like = /likes\/track\/(.+)$/.exec(p);
            if (like && like[1] === net.refuse) return new Response(JSON.stringify({ error: 'no' }), { status: net.status, headers: { 'content-type': 'application/json' } });
            if (like) told.push([init.method, like[1], init.body || null]);
            return new Response(JSON.stringify(p.endsWith('/verify') ? { token: 'tok', user: ANA, expiresAt: Date.now() + 1e6 } : p.endsWith('/sources') ? [] : {}), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (x) => x, fetchImpl };
        const open = async () => {
            const kaona = createKaonaClient({ db, baseUrl: 'https://api.example.com', fetchImpl });
            await kaona.load();
            const library = createLibrary({ db, platform, kaona, storage });
            await library.load();
            return { kaona, library };
        };
        const wait = () => new Promise((r) => setTimeout(r, 20));
        const { kaona, library } = await open();
        await kaona.verify({ email: ANA.email, code: '1' });
        library.toggleLike('local:1');
        await wait();
        assert.equal(library.unsentLikes(), 0);
        assert.deepEqual(told.map((x) => x.slice(0, 2)), [['PUT', 'local:1']]);
        net.on = false;
        library.toggleLike('local:2');
        library.toggleLike('local:3'); library.toggleLike('local:3');
        await wait();
        assert.equal(library.unsentLikes(), 2);
        await assert.rejects(library.sendLikes());
        net.on = true;
        told.length = 0;
        const again = (await open()).library;
        await wait();
        await again.syncPending();
        assert.equal(again.unsentLikes(), 0);
        assert.deepEqual(told, [['PUT', 'local:2', null], ['DELETE', 'local:3', null]]);
        assert.deepEqual(await db.settings.get('likes:unsent', null), {});
        // One the account will never take is given up; it holds back nobody else's.
        net.refuse = 'local:1';
        again.toggleLike('local:1');
        await wait();
        await again.sendLikes();
        assert.equal(again.unsentLikes(), 0);
        // One it cannot take now stays.
        net.status = 503;
        again.toggleLike('local:1');
        await assert.rejects(again.sendLikes());
        assert.equal(again.unsentLikes(), 1);
        // One still on its way is waited for, not sent twice.
        net.refuse = '';
        await again.sendLikes();
        told.length = 0;
        again.toggleLike('local:3');
        await again.sendLikes();
        assert.deepEqual(told.map((x) => x.slice(0, 2)), [['PUT', 'local:3']]);
        assert.ok(told[0][2], 'the first request, with its song');
        assert.equal(again.unsentLikes(), 0);
        // Signing out counts them.
        const main = fs.readFileSync(path.join('src', 'main.js'), 'utf8');
        assert.match(main, /left: async \(\) => .*library\.unsentLikes\(\)/);
    });

    await test('account switch: a clearing that did not go through is said on the screen; Kaona Video’s part is named inside Kaona Player', () => {
        const main = fs.readFileSync(path.join('src', 'main.js'), 'utf8');
        assert.match(main, /if \(settled\.failed\) app\.toast\(t\('accountSwitch\.failed'\)/);
        assert.match(main, /createAccountQuestion\(\{[^\n]*note: clearedNote/);
        const views = fs.readFileSync(path.join('src', 'app', 'views.js'), 'utf8');
        assert.match(views, /inPlayer = document\.documentElement\.dataset\.inPlayer === '1';\r?\n.*inPlayer \? h\('p', null, t\('accountSwitch\.clearedVideo'\)\)/);
        assert.equal((views.match(/clearedNote\(\)/g) || []).length, 3, 'signing out and deleting the account say it too');
    });

    await test('account switch: the words of a sign-out name what goes and what does not come back, in every language', async () => {
        for (const f of fs.readdirSync(path.join('src', 'app', 'strings'))) {
            const m = (await import('../src/app/strings/' + f)).default;
            if (!m['accountSwitch.leave']) continue;
            for (const v of [m['accountSwitch.leave']].flat()) assert.ok(/Emby/.test(v) && /Plex/.test(v), f);
        }
    });

    await test('account switch: the page waits for Kaona Player’s shell, and says when it never comes', async () => {
        const framed = (parent) => ({ parent });
        const doc = (yes) => ({ documentElement: { hasAttribute: () => yes } });
        const top = {}; top.parent = top;
        assert.equal(await shellAccount({ win: top }), null);
        assert.equal(await shellAccount({ win: framed({ document: doc(false) }) }), null, 'a frame that is not the player');
        assert.equal(await shellAccount({ win: framed({ get document() { throw new Error('another site'); } }) }), null);
        const shell = { document: doc(true) };
        setTimeout(() => { shell.kaonaPlayer = { account: 'here' }; }, 15);
        assert.equal(await shellAccount({ win: framed(shell), everyMs: 5, timeoutMs: 2000 }), 'here');
        await assert.rejects(shellAccount({ win: framed({ document: doc(true) }), everyMs: 5, timeoutMs: 20 }));
    });

    await test('account switch: Kaona Video forgets the person too, its own session, films and places; the folders and the device’s settings stay', async () => {
        let DatabaseSync;
        try { ({ DatabaseSync } = await import('node:sqlite')); } catch { return; }
        const raw = new DatabaseSync(':memory:');
        raw.exec(fs.readFileSync('video/src/db/schema.sql', 'utf8'));
        raw.exec(/sql:\s*"(create table if not exists offline_videos[^"]*)"/.exec(fs.readFileSync('video/src-tauri/src/lib.rs', 'utf8'))[1]);
        const put = (k) => raw.prepare('insert into settings (key, value) values (?, ?)').run(k, '"ana"');
        const personal = ['seerr:config', 'video:profilePrefs', 'video:kidLimit', 'video:homeSnapshot', 'video:notif', 'tv:lgKey', 'tv:ssUnsplashKey', 'kaona:adminUrl', 'video:offline:x', 'video:requestActivities'];
        for (const k of [...personal, ...VIDEO_KEPT_SETTINGS]) put(k);
        raw.exec("insert into servers (id, name, url, token, added_at) values ('jf', 'Maison', 'https://jf.example.com', 'made-up', 1)");
        raw.exec("insert into folders values ('/films', 1)");
        raw.exec("insert into local_videos (id, path, folder, title, position_sec, watched, play_count, last_played_at) values ('v', '/films/v.mkv', '/films', 'V', 12, 1, 3, 4)");
        raw.exec("insert into watch_history (item_id, title, stream_url, updated_at) values ('w', 'W', 'https://jf.example.com/w', 1)");
        raw.exec("insert into offline_videos (item_id, title, path, added_at) values ('o', 'O', '/app/o.mkv', 1)");
        const said = [];
        const storage = memoryStorage();
        storage.setItem('kaona:video-admin', '1');
        await clearVideoPerson({
            select: async (q) => raw.prepare(q).all(),
            exec: async (q, v = []) => raw.prepare(q).run(...(v.length ? [{ $1: v[0] }] : [])),
            clearSession: async () => { said.push('session'); },
            files: { pending: async () => [{ itemId: 'p', result: { path: '/app/p.mkv' } }, { itemId: 'q' }], cancel: async (id) => { said.push('cancel ' + id); }, ack: async (id) => { said.push('ack ' + id); }, remove: async (f) => { said.push('rm ' + f); if (f.includes('/o.')) throw new Error('busy'); } },
            storage,
        });
        assert.deepEqual(said, ['session', 'cancel p', 'ack p', 'rm /app/p.mkv', 'cancel q', 'ack q', 'rm /app/o.mkv']);
        for (const table of ['servers', 'watch_history', 'offline_videos']) assert.equal(raw.prepare('select count(*) n from ' + table).get().n, 0, table);
        assert.deepEqual(raw.prepare('select key from settings').all().map((r) => r.key).sort(), [...VIDEO_KEPT_SETTINGS].sort());
        // The film that would not go: its path kept, tried at a later start, left alone if it is somebody's again.
        const left = () => { const r = raw.prepare('select value from settings where key = ?').get(VIDEO_LEFT_FILES_KEY); return r ? JSON.parse(r.value) : null; };
        assert.deepEqual(left(), ['/app/o.mkv']);
        const later = (o) => clearLeftVideoFiles({ select: async (q) => raw.prepare(q).all(), exec: async (q, v = []) => raw.prepare(q).run(...(v.length ? [{ $1: v[0] }] : [])), files: { pending: async () => [], remove: async () => {}, ...o } });
        await later({ remove: async () => { throw new Error('busy'); } });
        await later({ pending: async () => [{ itemId: 'z' }] });
        assert.deepEqual(left(), ['/app/o.mkv']);
        const rm = [];
        await later({ remove: async (f) => { rm.push(f); } });
        assert.deepEqual([rm, left()], [['/app/o.mkv'], null]);
        raw.prepare('insert into settings (key, value) values (?, ?)').run(VIDEO_LEFT_FILES_KEY, '["/app/o.mkv"]');
        await later({ pending: async () => [{ itemId: 'o', result: { path: '/app/o.mkv' } }], remove: async (f) => { rm.push(f); } });
        assert.deepEqual([rm.length, left()], [1, null]);
        const v = raw.prepare('select title, position_sec p, watched w, play_count c, last_played_at l from local_videos').get();
        assert.deepEqual({ ...v }, { title: 'V', p: 0, w: 0, c: 0, l: null });
        assert.equal(raw.prepare('select count(*) n from folders').get().n, 1);
        assert.equal(storage.getItem('kaona:video-admin'), null);
        // The shell copies nothing between the two before Music has settled the account.
        const shell = fs.readFileSync(path.join('player', 'shell.js'), 'utf8');
        assert.match(shell, /if \(!accountHold\.settled\) \{[^}]*return Promise\.resolve/);
    });

    await test('account switch: a page of before writes nothing over the new account’s base', async () => {
        const storage = memoryStorage();
        const mine = createLocalDb({ storage });
        await mine.settings.set('a', 1);
        const otherTab = createLocalDb({ storage });
        restartPage({ db: mine, storage, go: () => {} });
        assert.ok(storage.getItem(CHANGED_KEY));
        await mine.settings.set('a', 2);
        await otherTab.settings.set('a', 3);
        assert.equal(await createLocalDb({ storage }).settings.get('a'), 1);
    });

    await test('account switch: signing out waits for what is left to send, and says when it could not go', async () => {
        assert.equal(await flushAccount({ jobs: [async () => {}] }), true);
        assert.equal(await flushAccount({ jobs: [async () => {}], left: async () => 2 }), false);
        const warn = console.warn; console.warn = () => {};
        try { assert.equal(await flushAccount({ jobs: [async () => { throw new Error('offline'); }] }), false); } finally { console.warn = warn; }
        assert.equal(await flushAccount({ jobs: [() => new Promise(() => {})], timeoutMs: 20 }), false);
    });

    await test('account switch: no setting of the account, no cache of a person among what the device keeps', () => {
        for (const k of SHARED_SETTINGS) assert.ok(!keepsSetting(k) || ['ui:lang', 'player:lang'].includes(k), k);
        for (const k of ['kaona:player:v1', 'kaona:recent-contexts', 'kaona:spotify-admin', 'kaona:lastfm-days', 'kaona:avatar']) assert.equal(keepsLocal(k), false, k);
        for (const k of ['kaona:db:v1', 'kaona:volume', 'kaona:player:sync', 'kaona:video:db:v1', 'site:language']) assert.equal(keepsLocal(k), true, k);
        // main.js clears before it reads or sends anything.
        const main = fs.readFileSync(path.join('src', 'main.js'), 'utf8');
        const at = (s) => { const i = main.indexOf(s); assert.ok(i > 0, s); return i; };
        assert.ok(at('kaona.load()') < at('startAccount({'));
        for (const later of ['createSettingsSync({', 'createAccountPrefs({', 'loadLang(db)', 'createLibrary({']) assert.ok(at('startAccount({') < at(later), later);
    });
}
