// Kaona's playlists written whole or not at all (sql-db.js), and one write at a time per playlist
// (library.js). The real library on the real SQL database, over node:sqlite, with made-up titles and a
// made-up account. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execute } from './sqlite-exec.mjs';
import { createSqlDb } from '../src/db/sql-db.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { mergePlaylists } from '../src/app/playlist-merge.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const tick = () => new Promise((r) => setTimeout(r, 5));
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const song = (i) => ({ id: `local:t${i}`, path: `/music/t${i}.mp3`, folder: '/music', title: `Titre ${i}`, artist: 'Lumière Test', album: 'Aurore', durationMs: 2000 });
const ids = (from, n) => Array.from({ length: n }, (_, i) => `local:t${from + i}`);

export async function sqlite() {
    const warn = process.emitWarning;
    process.emitWarning = () => {}; // « SQLite is an experimental feature »
    let mod;
    try { mod = await import('node:sqlite'); } finally { process.emitWarning = warn; }
    const raw = new mod.DatabaseSync(':memory:');
    raw.exec(fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
    raw.exec('alter table local_playlist_items add column snapshot text; alter table local_tracks add column lyrics text; alter table local_tracks add column replay_gain real;');
    raw.exec('create table if not exists offline_tracks (track_id text primary key, path text not null, size integer not null default 0, cover_path text, snapshot text, added_at integer not null);');
    raw.exec('alter table local_tracks add column codec text; alter table local_tracks add column bit_rate integer; alter table local_tracks add column sample_rate integer; alter table local_tracks add column bit_depth integer; alter table local_tracks add column channels integer;');
    const bind = (params) => Object.fromEntries((params || []).map((p, i) => ['$' + (i + 1), p === undefined ? null : p]));
    // `cut`: the app stops at this write (it and every later one never reach the database).
    // `spoil`: a statement that cannot run, slipped inside the next transaction, before its commit.
    const state = { writes: 0, cut: 0, spoil: false };
    const sent = []; // what reached the database, in order
    const conn = {
        execute: async (sql, params = []) => {
            if (state.unheard && /^\s*rollback/i.test(sql)) { state.unheard(); return; }
            if (!/^\s*rollback/i.test(sql)) state.writes++;
            if (state.cut && state.writes >= state.cut) throw new Error('coupure');
            if (state.spoil && /^begin/.test(sql)) { state.spoil = false; execute(raw, sql.replace(/commit;\s*$/, 'insert into nowhere values (1);\ncommit;'), params); return; }
            sent.push({ sql, params });
            execute(raw, sql, params);
        },
        select: async (sql, params = []) => raw.prepare(sql).all(bind(params)).map((r) => ({ ...r })),
    };
    const arm = (n) => { state.writes = 0; state.cut = n; };
    const spoil = () => { state.spoil = true; };
    const ignoreRollback = (heard) => { state.unheard = heard; };
    // The app started again: the connection that held an open transaction is gone.
    const restart = () => { state.cut = 0; try { raw.exec('rollback'); } catch { /* none open */ } };
    return { db: createSqlDb(conn), raw, sent, arm, spoil, ignoreRollback, restart, close: () => raw.close() };
}

async function device(db, accountStore) {
    await db.tracks.upsertMany(Array.from({ length: 520 }, (_, i) => song(i)));
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p };
    const kaona = accountStore ? createKaonaClient({ db, accountStore }) : createKaonaClient({ db });
    await kaona.load();
    if (accountStore) await kaona.requestMagicLink('aube@example.org');
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    return { db, library, kaona };
}
const account = () => {
    let shared = {};
    return { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); }, playlist: (id) => shared['#playlists:aube@example.org'][id] };
};
const held = async (db, id) => (await db.playlists.items(id)).map((it) => it.trackId);

export async function playlistWritesTests(test) {
    await test('playlists: a write is the same text whatever the playlist, its values beside it', async () => {
        const sql = await sqlite();
        const { db } = sql;
        const texts = async (id, title, n) => {
            const items = Array.from({ length: n }, (_, i) => ({ trackId: `local:${id}-${i}`, snapshot: i % 2 ? { title: `L’été d'${title} ${i} ; $1`, artist: 'Lumière Test' } : null }));
            sql.sent.length = 0;
            await db.playlists.create({ id, title });
            await db.playlists.setItems(id, items);
            assert.deepEqual((await db.playlists.items(id)).map(({ trackId, snapshot }) => ({ trackId, snapshot })), items, 'order, ids and snapshots as given');
            await db.playlists.replace(id, { title: title + ' bis', items: items.slice().reverse(), updatedAt: 1234567890123 });
            assert.deepEqual((await db.playlists.items(id)).map((it) => it.trackId), items.map((it) => it.trackId).reverse());
            const p = (await db.playlists.list()).find((x) => x.id === id);
            assert.deepEqual([p.title, p.updatedAt, p.count], [title + ' bis', 1234567890123, n]);
            await db.playlists.setItems(id, []);
            assert.equal((await db.playlists.items(id)).length, 0);
            assert.ok((await db.playlists.list()).find((x) => x.id === id).updatedAt > 1234567890123, 'newer than what was there');
            await db.playlists.remove(id);
            for (const { sql: text } of sql.sent) for (const value of [id, title, 'local:', 'Lumière', '1234567890123']) assert.ok(!text.includes(value), `« ${value} » written in the text: ${text.slice(0, 120)}`);
            return sql.sent.map((s) => s.sql);
        };
        const one = await texts('p-aube', 'Aube', 3);
        await new Promise((r) => setTimeout(r, 3));
        assert.deepEqual(await texts('p-crepuscule', 'Crépuscule', 40), one);
        sql.close();
    });

    await test('playlists: a refused row takes the whole write back and leaves no transaction open', async () => {
        const sql = await sqlite();
        const { db } = sql;
        await db.playlists.create({ id: 'p1', title: 'Aube' });
        await db.playlists.setItems('p1', [{ trackId: 'local:a' }, { trackId: 'local:b' }]);
        const open = () => { try { sql.raw.exec('rollback'); return true; } catch { return false; } };
        // The rollbacks sent afterwards are not what closes it: the refused statement does.
        let after = 0;
        sql.ignoreRollback(() => { after++; });
        await assert.rejects(db.playlists.setItems('p1', [{ trackId: 'local:c' }, { trackId: null }]));
        assert.equal(open(), false, 'a song without an id');
        await assert.rejects(db.playlists.replace('p1', { title: null, items: [], updatedAt: 5 }));
        assert.equal(open(), false, 'a playlist without a title');
        await assert.rejects(db.playlists.setItems('nowhere', [{ trackId: 'local:c' }]));
        assert.equal(open(), false, 'a playlist that is not there');
        assert.ok(after > 0);
        assert.deepEqual(await held(db, 'p1'), ['local:a', 'local:b']);
        sql.close();
    });

    await test('playlists: a cut at the 41st write leaves a playlist of 500 whole', async () => {
        const sql = await sqlite();
        const { db, library } = await device(sql.db);
        const p = await library.createPlaylist('Longue');
        await library.addToPlaylist(p.id, ids(0, 500));
        sql.arm(41);
        await library.movePlaylistItem(p.id, 0, 10).catch(() => {});
        sql.restart();
        assert.equal((await held(db, p.id)).length, 500);
        sql.close();
    });

    await test('playlists: a write that fails midway leaves the list as it was', async () => {
        const sql = await sqlite();
        const { db, library } = await device(sql.db);
        const p = await library.createPlaylist('Longue');
        await library.addToPlaylist(p.id, ids(0, 500));
        sql.spoil();
        await assert.rejects(library.movePlaylistItem(p.id, 0, 10));
        assert.deepEqual(await held(db, p.id), ids(0, 500));
        // And the next write goes through.
        await library.movePlaylistItem(p.id, 0, 1);
        assert.equal((await held(db, p.id))[1], 'local:t0');
        sql.close();
    });

    await test('playlists: a removal cut midway keeps the whole playlist', async () => {
        const sql = await sqlite();
        const { db, library } = await device(sql.db);
        const p = await library.createPlaylist('À garder');
        await library.addToPlaylist(p.id, ids(0, 50));
        sql.arm(2);
        await db.playlists.remove(p.id).catch(() => {});
        sql.restart();
        const there = (await db.playlists.list()).some((x) => x.id === p.id);
        assert.equal((await held(db, p.id)).length, there ? 50 : 0, 'whole, or gone with its songs');
        sql.close();
    });

    await test('playlists: the account’s version is taken whole or not at all, on the device and on the account', async () => {
        const shared = account();
        const sql = await sqlite();
        const here = await device(sql.db, shared);
        const p = await here.library.createPlaylist('Partagée');
        await here.library.addToPlaylist(p.id, ids(0, 500));
        await here.library.syncPlaylists();
        await tick();
        // Another device writes its own version, newer: 300 other titles.
        const there = await device(createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pw:there' }), shared);
        await there.library.syncPlaylists();
        await there.library.setPlaylistTracks(p.id, ids(200, 300));
        await there.library.renamePlaylist(p.id, 'Partagée, revue');
        await there.library.syncPlaylists();
        const version = shared.playlist(p.id).updatedAt;

        sql.arm(41);
        await here.library.syncPlaylists().catch(() => {});
        sql.restart();
        const n = (await held(here.db, p.id)).length;
        assert.ok(n === 500 || n === 300, `the old list or the new one, got ${n}`);
        await tick();
        await here.library.syncPlaylists();
        assert.equal(shared.playlist(p.id).items.length, 300, 'the account keeps its version');
        assert.deepEqual(await held(here.db, p.id), ids(200, 300));
        const mine = (await here.db.playlists.list()).find((x) => x.id === p.id);
        assert.equal(mine.title, 'Partagée, revue');
        assert.equal(mine.updatedAt, version, 'the date is the account’s');
        // A change made here afterwards is newer and goes up.
        await here.library.removeFromPlaylist(p.id, 0);
        await here.library.syncPlaylists();
        assert.equal(shared.playlist(p.id).items.length, 299);
        sql.close();
    });

    await test('playlists: two additions made together are both kept', async () => {
        for (const make of [async () => createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pw:two' }), async () => (await sqlite()).db]) {
            const { db, library } = await device(await make());
            const p = await library.createPlaylist('Deux');
            await library.addToPlaylist(p.id, ids(0, 100));
            await Promise.all([library.addToPlaylist(p.id, ['local:t500']), library.addToPlaylist(p.id, ['local:t501'])]);
            assert.deepEqual((await held(db, p.id)).slice(100), ['local:t500', 'local:t501'], db.kind);
            await Promise.all([library.removeTrackFromPlaylist(p.id, 'local:t500'), library.movePlaylistItem(p.id, 0, 5), library.addToPlaylist(p.id, ['local:t502'])]);
            const after = await held(db, p.id);
            assert.equal(after.length, 102, db.kind);
            assert.ok(after.includes('local:t502') && !after.includes('local:t500') && after[5] === 'local:t0', db.kind);
        }
    });

    // Two devices of one account, a playlist of twenty songs known to both. `gate`: runs once, between the
    // account's answer to « read this playlist » and what the device does with it.
    const KINDS = { sqlite: async () => (await sqlite()).db, web: async () => createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pw:' + Math.random() }) };
    async function pair(make) {
        const shared = account();
        const a = await device(await make(), shared);
        const b = await device(await make(), shared);
        const { id } = await a.library.createPlaylist('Commune');
        await a.library.addToPlaylist(id, ids(0, 20));
        await a.library.syncPlaylists();
        await b.library.syncPlaylists();
        assert.equal((await held(b.db, id)).length, 20);
        await tick();
        const gate = (d, method, change) => {
            const real = d.kaona[method];
            d.kaona[method] = async (...args) => { const r = await real(...args); d.kaona[method] = real; return (await change(r)) || r; };
        };
        return { a, b, id, shared, gate };
    }
    const settle = async (...devices) => { for (const d of [...devices, ...devices]) await d.library.syncPlaylists(); };
    const refs = (shared, id) => shared.playlist(id).items.map((it) => it.ref);
    const onBoth = async (name, run) => { for (const [kind, make] of Object.entries(KINDS)) await test(`playlists (${kind}): ${name}`, () => run(make)); };

    await onBoth('changed on two devices, the songs added on each stay', async (make) => {
        const { a, b, id, shared } = await pair(make);
        await a.library.addToPlaylist(id, ids(20, 5));
        await a.library.removeTrackFromPlaylist(id, 'local:t3');
        await a.library.syncPlaylists();
        await tick();
        await b.library.addToPlaylist(id, ['local:t40', 'local:t21']);
        await b.library.removeTrackFromPlaylist(id, 'local:t7');
        await settle(b, a);
        const want = [...ids(0, 20).filter((x) => !['local:t3', 'local:t7'].includes(x)), ...ids(20, 5), 'local:t40'];
        for (const list of [await held(a.db, id), await held(b.db, id), refs(shared, id)]) assert.deepEqual([...list].sort(), [...want].sort());
        assert.deepEqual(await held(a.db, id), await held(b.db, id), 'the same order everywhere');
        // Nothing left to say.
        assert.deepEqual(await a.library.syncPlaylists(), { sent: 0, taken: 0, removed: 0 });
        assert.deepEqual(await b.library.syncPlaylists(), { sent: 0, taken: 0, removed: 0 });
    });

    await onBoth('the older change is kept too when the newest device speaks last', async (make) => {
        const { a, b, id, shared } = await pair(make);
        await b.library.addToPlaylist(id, ['local:t41']);
        await tick();
        await a.library.addToPlaylist(id, ['local:t42']);
        await a.library.renamePlaylist(id, 'Commune, le soir');
        await a.library.syncPlaylists();
        await settle(b, a);
        for (const list of [await held(a.db, id), await held(b.db, id), refs(shared, id)]) assert.deepEqual([...list].sort(), [...ids(0, 20), 'local:t41', 'local:t42'].sort());
        assert.equal(b.library.playlistById(id).title, 'Commune, le soir');
    });

    await onBoth('with no known common version both lists are kept, each song once', async (make) => {
        const { a, b, id, shared } = await pair(make);
        await b.db.settings.set('playlists:sync', {});
        await b.db.settings.set('playlists:base:' + id, null);
        const again = createLibrary({ db: b.db, platform: { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p }, kaona: b.kaona });
        await again.load();
        await a.library.setPlaylistTracks(id, ids(5, 20));
        await a.library.syncPlaylists();
        await tick();
        await again.addToPlaylist(id, ['local:t50']);
        await again.syncPlaylists();
        await a.library.syncPlaylists();
        for (const list of [await held(a.db, id), await held(b.db, id), refs(shared, id)]) assert.deepEqual([...list].sort(), [...ids(0, 25), 'local:t50'].sort());
    });

    await onBoth('an answer without its songs leaves the list as it is, and the others go on', async (make) => {
        const { a, b, id } = await pair(make);
        const other = await a.library.createPlaylist('Autre');
        await a.library.addToPlaylist(other.id, ids(0, 3));
        await a.library.addToPlaylist(id, ids(20, 5));
        await a.library.syncPlaylists();
        const real = b.kaona.getPlaylist;
        let bare = [id];
        b.kaona.getPlaylist = async (x) => { const r = await real(x); if (bare.includes(x)) delete r.items; return r; };
        const warn = console.warn; console.warn = () => {};
        try {
            assert.equal((await b.library.syncPlaylists()).taken, 1);
            assert.equal((await held(b.db, id)).length, 20);
            assert.equal((await held(b.db, other.id)).length, 3);
            // The same with a change made here, and with a playlist this device does not have.
            await b.library.addToPlaylist(id, ['local:t44']);
            await b.library.syncPlaylists();
            assert.equal((await held(b.db, id)).length, 21);
            const third = await a.library.createPlaylist('Troisième');
            await a.library.addToPlaylist(third.id, ids(0, 2));
            await a.library.syncPlaylists();
            bare = [id, third.id];
            await b.library.syncPlaylists();
            assert.equal(b.library.playlistById(third.id), null, 'not made empty');
            bare = [];
            await b.library.syncPlaylists();
            assert.equal((await held(b.db, third.id)).length, 2);
        } finally { console.warn = warn; }
        assert.deepEqual([...await held(b.db, id)].sort(), [...ids(0, 25), 'local:t44'].sort());
    });

    await onBoth('deleted here while the sync reads it, it does not come back', async (make) => {
        const { a, b, id, shared, gate } = await pair(make);
        await a.library.addToPlaylist(id, ids(20, 5));
        await a.library.syncPlaylists();
        gate(b, 'getPlaylist', () => b.library.removePlaylist(id));
        await settle(b);
        assert.equal(b.library.playlistById(id), null);
        assert.equal(shared.playlist(id).deleted, true, 'the account learns it');
        await settle(a, b);
        assert.equal(a.library.playlistById(id), null);
        assert.equal((await b.db.playlists.list()).length, 0);
    });

    await onBoth('deleted here while its first version goes up, it does not come back', async (make) => {
        const { b, shared, gate } = await pair(make);
        const p = await b.library.createPlaylist('Éphémère');
        await b.library.addToPlaylist(p.id, ids(0, 4));
        gate(b, 'putPlaylist', async () => { await tick(); await b.library.removePlaylist(p.id); });
        await settle(b);
        assert.equal(b.library.playlistById(p.id), null);
        assert.equal(shared.playlist(p.id).deleted, true);
    });

    await onBoth('a song added while the sync erases a playlist deleted elsewhere is kept', async (make) => {
        const { a, b, id, shared } = await pair(make);
        await a.library.removePlaylist(id);
        await a.library.syncPlaylists();
        await tick();
        const list = b.db.playlists.list;
        b.db.playlists.list = async () => { const r = await list(); b.db.playlists.list = list; await tick(); await b.library.addToPlaylist(id, ['local:t45']); return r; };
        await settle(b);
        assert.ok(b.library.playlistById(id), 'the playlist stays');
        assert.deepEqual(await held(b.db, id), [...ids(0, 20), 'local:t45']);
        assert.equal(shared.playlist(id).items.length, 21, 'and goes back up');
        // Untouched here, it goes.
        await a.library.syncPlaylists();
        await a.library.removePlaylist(id);
        await settle(a, b);
        assert.equal(b.library.playlistById(id), null);
        await assert.rejects(b.library.addToPlaylist(id, ['local:t46']), 'a song is not said added to a playlist that is gone');
    });

    await test('playlists: a song known under two references is one song in a merge', async () => {
        const key = (it) => ({ 'sub:srv:1': 'src:abc:1' })[it.trackId] || it.trackId;
        const one = (trackId, snapshot = null) => ({ trackId, snapshot });
        const list = (title, updatedAt, ...items) => ({ title, updatedAt, items: items.map((x) => (typeof x === 'string' ? one(x) : x)) });
        const names = (r) => r.items.map((it) => it.trackId);
        const mine = list('P', 5, one('sub:srv:1', { title: 'Aube', path: '/x' }), 'local:a');
        let r = mergePlaylists({ base: null, mine, theirs: list('P', 9, one('src:abc:1', { title: 'Aube' }), 'local:b'), key });
        assert.deepEqual(names(r), ['sub:srv:1', 'local:b', 'local:a'], 'once, as this device holds it');
        // A song put twice on purpose stays twice; taken out once on one side, it is there once.
        const twice = list('P', 1, 'local:a', 'local:a', 'local:b');
        const base = { title: 'P', refs: ['local:a', 'local:a', 'local:b'] };
        r = mergePlaylists({ base, mine: list('P', 5, 'local:a', 'local:b'), theirs: list('P', 9, ...twice.items, 'local:c'), key });
        assert.deepEqual(names(r), ['local:a', 'local:b', 'local:c']);
        r = mergePlaylists({ base, mine: { ...twice, updatedAt: 5 }, theirs: list('Q', 9, ...twice.items), key });
        assert.deepEqual([names(r), r.title], [['local:a', 'local:a', 'local:b'], 'Q']);
        // The newest side gives the order; a song added on the other goes after the one it followed.
        r = mergePlaylists({ base: { title: 'P', refs: ['a', 'b', 'c'] }, mine: list('P', 5, 'a', 'x', 'b', 'c', 'y'), theirs: list('P', 9, 'c', 'a', 'b', 'z'), key });
        assert.deepEqual(names(r), ['c', 'a', 'x', 'b', 'z', 'y']);
        // A title changed on one side only wins over the date.
        r = mergePlaylists({ base: { title: 'P', refs: [] }, mine: list('Mien', 5), theirs: list('P', 9), key });
        assert.equal(r.title, 'Mien');
    });
}
