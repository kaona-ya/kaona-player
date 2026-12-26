// The servers' tokens in the keychain (player/server-secrets.js), over real SQLite files and a keychain made up here:
// the way there, a stop at every single step, no keychain, a silent one, the way back, two frames at once, the shell's
// runs, an account that leaves. No keychain of the computer is opened. Run by scripts/check.mjs, or alone:
//   node scripts/check-server-secrets.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSqlDb } from '../src/db/sql-db.js';
import { keepsSetting, startAccount, leaveDevice, OWNER_KEY, OWNER_EMAIL_KEY } from '../src/app/account-switch.js';
import { runSharedSync, clearVideoPerson } from '../player/shell-lib.js';
import { createServerSecrets, createServerRows, withServerSecrets, serverSecretOf, readAgainOnScreen, slotOf, withoutKey, cleanHistory, PLAIN_KEY, LEFT_KEY } from '../player/server-secrets.js';
import { execute } from './sqlite-exec.mjs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const JF = 'faux-jeton-jellyfin-111', SUB = 'faux-jeton-subsonic-222', SALT = 'faux-sel-333', PLEX = 'faux-jeton-plex-444', VID = 'faux-jeton-video-555';
const ALL = [JF, SUB, SALT, PLEX, VID];
const MUSIC_ROWS = [
    ['s1', 'jellyfin', 'Maison', 'https://jf.example.com', 'ana', JF, 'user-1'],
    ['s2', 'subsonic', 'Musique', 'https://sub.example.com', 'ana', SUB, SALT],
    ['s3', 'plex', 'Plex', 'https://plex.example.com', 'ana', PLEX, ''],
    ['s4', 'soundcloud', 'SoundCloud', 'https://sc.example.com', '', '', ''],
];

/** The keychain, for every test: `down` (it answers nothing), `refuse` (it writes nothing), `lies` (it reads back something else). */
function fakeKeychain() {
    const k = { there: true, down: false, refuse: false, lies: false, map: new Map(), calls: 0 };
    k.call = async (cmd, { side = 'video', id, slot, value }) => {
        k.calls += 1;
        const [, what] = /^(?:plugin:video\|)?(?:video_)?server_secret_(get|set|delete)$/.exec(cmd);
        if (k.down) throw new Error('verrouillé');
        const name = `${side}/${id}/${slot}`;
        if (what === 'get') return k.lies ? 'autre chose' : k.map.get(name) ?? null;
        if (what === 'delete') { k.map.delete(name); return null; }
        if (k.refuse) throw new Error('refusé');
        k.map.set(name, value);
        return null;
    };
    k.of = (side) => serverSecretOf({ call: (c, a) => k.call(c, a), side, available: () => k.there });
    k.names = () => [...k.map.keys()].sort();
    return k;
}

/** The locks of an origin, as two frames share them: one holder at a time, in the order asked. */
function fakeLocks() {
    const tails = new Map();
    return { request: (name, work) => {
        const p = (tails.get(name) || Promise.resolve()).then(() => work({ name }));
        tails.set(name, p.catch(() => {}));
        return p;
    } };
}

/** Numbers drawn from a seed: a failure is played again by its number. */
const drawn = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export async function serverSecretsTests(test) {
    let DatabaseSync;
    try { ({ DatabaseSync } = await import('node:sqlite')); } catch { console.log('  (node:sqlite absent : trousseau des serveurs non essayé)'); return; }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-secrets-'));
    const opened = [];
    let n = 0;
    const file = (schema) => {
        const p = path.join(dir, `${++n}.db`);
        const raw = new DatabaseSync(p);
        opened.push(raw);
        // Speed only (what is wiped is asked by the code under test).
        raw.exec('pragma synchronous = off');
        raw.exec(read(schema));
        return {
            raw, path: p,
            select: async (sql, params = []) => raw.prepare(sql).all(Object.fromEntries(params.map((v, i) => ['$' + (i + 1), v]).filter(([k]) => sql.includes(k)))).map((r) => ({ ...r })),
            execute: async (sql, params = []) => execute(raw, sql, params),
            bytes: () => fs.readFileSync(p).toString('latin1'),
            row: (id) => ({ ...raw.prepare('select * from servers where id = ?').get(id) }),
        };
    };
    const music = () => {
        const db = file('src/db/schema.sql');
        for (const [i, r] of MUSIC_ROWS.entries()) db.raw.prepare('insert into servers (id, kind, name, url, username, token, salt, added_at) values (?,?,?,?,?,?,?,?)').run(...r, i + 1);
        return db;
    };
    const video = () => {
        const db = file('video/src/db/schema.sql');
        db.raw.prepare("insert into servers (id, name, kind, url, username, token, user_id, added_at) values ('jf_1', 'Maison', 'jellyfin', 'https://jf.example.com', 'ana', ?, 'user-1', 1)").run(VID);
        return db;
    };
    const quiet = [];
    const warn = (m) => quiet.push(m);
    const oneOrigin = fakeLocks();
    const secretsOf = (db, k, side = 'music', locks = oneOrigin) => createServerSecrets({ ...db, salted: side === 'music', secret: k.of(side), warn, locks });
    const tokens = async (secrets, db) => (await secrets.open(await db.select('select * from servers order by added_at'))).map((r) => [r.id, r.token, r.salt ?? null]);
    const WHOLE = MUSIC_ROWS.map((r) => [r[0], r[5], r[6]]);
    const without = (text, what) => { for (const s of ALL) assert.ok(!text.includes(s), `${what} : ${s}`); };

    try {
        await test('trousseau des serveurs : la migration vide la base, fichier compris, et rend les mêmes jetons', async () => {
            const db = music();
            const k = fakeKeychain();
            const secrets = secretsOf(db, k);
            assert.ok(db.bytes().includes(JF), 'the test sees what the file holds');
            assert.equal(await secrets.migrate(), 3);
            assert.deepEqual(['s1', 's2', 's3', 's4'].map((id) => [db.row(id).token, db.row(id).salt]), [['keychain:m', 'user-1'], ['keychain:m', ''], ['keychain:m', ''], ['', '']], 'the Jellyfin user stays in its row');
            without(db.bytes(), 'the file');
            assert.deepEqual(k.names(), ['music/s1/m', 'music/s2/m', 'music/s3/m']);
            assert.deepEqual(await tokens(secrets, db), WHOLE);
            const calls = k.calls;
            assert.equal(await secrets.migrate(), 0, 'once');
            assert.equal(k.calls, calls);
        });

        await test('trousseau des serveurs : arrêtée à n’importe quelle étape, la migration ne perd aucun jeton', async () => {
            for (const [after, locks] of [[false, null], [true, null], [false, fakeLocks()], [true, fakeLocks()]]) {
                let at = 0;
                for (let finished = false; !finished;) {
                    at += 1;
                    const db = music();
                    const k = fakeKeychain();
                    let left = at;
                    // The app dies at the step `at`, before or after that step took effect.
                    const dying = (work) => async (...a) => {
                        if (left <= 0) throw new Error('arrêtée');
                        left -= 1;
                        if (left === 0 && !after) throw new Error('arrêtée');
                        const r = await work(...a);
                        if (left === 0) throw new Error('arrêtée');
                        return r;
                    };
                    const real = k.of('music');
                    await createServerSecrets({
                        select: dying(db.select), execute: dying(db.execute), salted: true, warn, locks,
                        secret: { available: () => true, get: dying(real.get), set: dying(real.set), del: dying(real.del) },
                    }).migrate();
                    finished = left > 0;
                    const next = secretsOf(db, k);
                    assert.deepEqual(await tokens(next, db), WHOLE, `step ${at}, ${after ? 'after' : 'before'}, ${locks ? 'locks' : 'no locks'}`);
                    // The next start ends the work.
                    await next.migrate();
                    assert.deepEqual(await tokens(next, db), WHOLE);
                    assert.deepEqual(k.names(), ['music/s1/m', 'music/s2/m', 'music/s3/m']);
                }
                assert.ok(at > 12, `${at} steps tried`);
            }
        });

        await test('trousseau des serveurs : absent, il laisse tout dans la base, comme avant', async () => {
            const db = music();
            const k = fakeKeychain();
            k.there = false;
            const conn = { select: db.select, execute: db.execute };
            const api = withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin });
            assert.deepEqual((await api.servers.list()).map((s) => [s.id, s.token, s.salt]), WHOLE);
            await api.servers.add({ id: 's9', kind: 'jellyfin', name: 'N', url: 'https://n.example.com', username: 'ana', token: 'faux-neuf', salt: 'user-9' });
            await api.servers.update('s1', { token: 'faux-refait', salt: 'user-1' });
            assert.equal(db.row('s9').token, 'faux-neuf');
            assert.equal(db.row('s1').token, 'faux-refait');
            assert.equal(db.row('s2').token, SUB);
            assert.equal(k.calls, 0);
            // An older native side: the question itself fails.
            const old = createServerSecrets({ ...conn, salted: true, secret: { ...k.of('music'), available: async () => { throw new Error('commande inconnue'); } }, warn, locks: null });
            assert.equal(await old.migrate(), 0);
            assert.equal(db.row('s2').token, SUB);
        });

        await test('trousseau des serveurs : il refuse d’écrire ou relit autre chose, rien ne quitte la base', async () => {
            for (const bad of ['refuse', 'lies', 'down']) {
                const db = music();
                const k = fakeKeychain();
                k[bad] = true;
                const secrets = secretsOf(db, k);
                assert.equal(await secrets.migrate(), 0);
                assert.deepEqual(MUSIC_ROWS.map((r) => [r[0], db.row(r[0]).token, db.row(r[0]).salt]), WHOLE, bad);
                await secrets.save({ id: 's1', token: 'faux-refait' }, ({ token }) => db.execute('update servers set token = $1 where id = $2', [token, 's1']));
                assert.equal(db.row('s1').token, 'faux-refait', 'a sign-in is kept all the same');
                k[bad] = false;
                assert.equal(await secrets.migrate(), 3, 'at a later start');
                assert.equal((await tokens(secrets, db))[0][1], 'faux-refait');
            }
        });

        await test('trousseau des serveurs : muet après la migration, un serveur sans session pour ce lancement, rien d’effacé', async () => {
            const db = music();
            const k = fakeKeychain();
            const conn = { select: db.select, execute: db.execute };
            await secretsOf(db, k).migrate();
            const kept = new Map(k.map);
            for (const silent of [() => { k.down = true; }, () => { k.down = false; k.there = false; }]) {
                silent();
                const api = withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin });
                assert.deepEqual((await api.servers.list()).map((s) => [s.token, s.secretUnread === true]), [['', true], ['', true], ['', true], ['', false]]);
                await api.servers.touch('s1');
                await api.servers.update('s1', { url: 'https://neuf.example.com', name: 'Neuf' });
                assert.equal(db.row('s1').token, 'keychain:m');
                await assert.rejects(createServerRows({ ...conn, side: 'music', secret: k.of('music'), warn, locks: oneOrigin }).list(), 'the shell stops');
            }
            // Video writes whole rows: one read during the silence, saved for its name, keeps its token.
            const v = video();
            const kv = fakeKeychain();
            const vs = secretsOf(v, kv, 'video');
            await vs.migrate();
            kv.down = true;
            const [seen] = await vs.open(await v.select('select * from servers'));
            assert.deepEqual([seen.token, seen.secretUnread], ['', true]);
            await vs.save({ ...seen, name: 'Neuf' }, ({ token }) => v.execute('update servers set name = $1, token = $2 where id = $3', ['Neuf', token, seen.id]));
            kv.down = false;
            assert.deepEqual((await vs.open(await v.select('select * from servers'))).map((r) => [r.name, r.token]), [['Neuf', VID]]);
            assert.deepEqual(k.map, kept);
            k.there = true;
            const back = await withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin }).servers.list();
            assert.deepEqual(back.map((s) => [s.id, s.token, s.salt]), WHOLE);
            assert.equal(back[0].url, 'https://neuf.example.com');
            // A database brought from another computer: no entry here. Signed out, the row left as it is.
            k.map.clear();
            assert.deepEqual((await tokens(secretsOf(db, k), db)).map((r) => r[1]), ['', '', '', '']);
            assert.equal(db.row('s1').token, 'keychain:m');
        });

        await test('trousseau des serveurs : le retour en arrière remet les jetons dans la base et les y laisse', async () => {
            const db = music();
            const k = fakeKeychain();
            const secrets = secretsOf(db, k);
            await secrets.migrate();
            db.raw.prepare('insert into settings (key, value) values (?, ?)').run(PLAIN_KEY, 'true');
            k.down = true;
            await secrets.migrate();
            assert.equal(db.row('s1').token, 'keychain:m', 'the keychain silent: not yet');
            k.down = false;
            assert.equal(await secrets.migrate(), 3);
            assert.deepEqual(MUSIC_ROWS.map((r) => [r[0], db.row(r[0]).token, db.row(r[0]).salt]), WHOLE, 'an older version reads them');
            assert.equal(k.map.size, 0);
            await secrets.save({ id: 's1', token: 'faux-refait' }, ({ token }) => db.execute('update servers set token = $1 where id = $2', [token, 's1']));
            await secrets.migrate();
            assert.equal(db.row('s1').token, 'faux-refait');
            assert.ok(keepsSetting(PLAIN_KEY) && keepsSetting(LEFT_KEY));
        });

        await test('trousseau des serveurs : se reconnecter change de case ; arrêté en route, l’ancien jeton ou le nouveau, jamais aucun', async () => {
            for (const locks of [null, fakeLocks()]) for (let at = 1, ended = false; !ended; at += 1) {
                const db = music();
                const k = fakeKeychain();
                await secretsOf(db, k).migrate();
                let left = at;
                const dying = (work) => async (...a) => { if (left <= 0) throw new Error('arrêtée'); left -= 1; return work(...a); };
                const real = k.of('music');
                const conn = { select: dying(db.select), execute: dying(db.execute) };
                const api = createServerSecrets({ ...conn, salted: true, warn, locks, secret: { available: () => true, get: dying(real.get), set: dying(real.set), del: dying(real.del) } });
                const done = await api.save({ id: 's2', token: 'faux-neuf', salt: 'faux-sel-neuf' }, (c) => conn.execute('update servers set token = $1, salt = $2 where id = $3', [c.token, c.salt, 's2'])).then(() => true, () => false);
                const now = (await tokens(secretsOf(db, k), db))[1];
                assert.ok(now[1] === SUB ? now[2] === SALT : now[1] === 'faux-neuf' && now[2] === 'faux-sel-neuf', `step ${at}: ${now}`);
                if (done) assert.equal(now[1], 'faux-neuf');
                // Stopped while tidying, or not at all: once the server goes, nothing of it stays.
                await secretsOf(db, k).forget(['s2'], () => db.execute("delete from servers where id = 's2'"));
                assert.ok(!k.names().some((x) => x.startsWith('music/s2/')), `step ${at}: ${k.names()}`);
                ended = left > 0;
                assert.ok(at < 60);
            }
            const db = music();
            const k = fakeKeychain();
            const conn = { select: db.select, execute: db.execute };
            const api = withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin });
            await api.servers.update('s1', { token: 'faux-a', salt: 'user-1' });
            await api.servers.update('s1', { token: 'faux-b', salt: 'user-1' });
            assert.equal(db.row('s1').salt, 'user-1');
            assert.equal((await api.servers.list())[0].token, 'faux-b');
            assert.equal(k.names().filter((x) => x.startsWith('music/s1/')).length, 1, 'one entry, the one the row names');
            // Its session taken off (an address that is not known to be the same server): no entry either.
            await api.servers.update('s1', { url: 'https://ailleurs.example.com', token: '' });
            assert.deepEqual([db.row('s1').token, db.row('s1').url], ['', 'https://ailleurs.example.com']);
            assert.ok(!k.names().some((x) => x.startsWith('music/s1/')));
            // Added, then removed.
            await api.servers.add({ id: 's9', name: 'N', url: 'https://n.example.com', username: 'ana', token: 'faux-neuf', salt: 'faux-sel' });
            assert.deepEqual([db.row('s9').token, db.row('s9').salt], ['keychain:a', '']);
            assert.deepEqual((await api.servers.list()).filter((s) => s.id === 's9').map((s) => [s.token, s.salt]), [['faux-neuf', 'faux-sel']]);
            await assert.rejects(api.servers.add({ id: 's9', name: 'N', url: 'x', username: '', token: 'faux-double', salt: '' }));
            assert.equal((await api.servers.list()).find((s) => s.id === 's9').token, 'faux-neuf', 'refused: the one there keeps its token');
            await api.servers.remove('s9');
            assert.ok(!k.names().some((x) => x.startsWith('music/s9/')));
        });

        await test('trousseau des serveurs : une migration en retard dans un autre cadre n’écrase pas une reconnexion', async () => {
            const db = music();
            const k = fakeKeychain();
            const real = k.of('music');
            // Without locks: under them the sign-in would wait for the migration.
            const fresh = secretsOf(db, k, 'music', null);
            let first = true;
            const late = createServerSecrets({ ...db, salted: true, warn, locks: null, secret: { ...real, set: async (id, slot, v) => {
                if (first) { first = false; await fresh.save({ id: 's1', token: 'faux-neuf' }, ({ token }) => db.execute('update servers set token = $1 where id = $2', [token, 's1'])); }
                return real.set(id, slot, v);
            } } });
            await late.migrate();
            assert.equal((await tokens(fresh, db))[0][1], 'faux-neuf');
            assert.equal(db.row('s1').token, 'keychain:a');
            // The late copy has no row to name it: it goes with the server.
            await fresh.forget(['s1'], () => db.execute("delete from servers where id = 's1'"));
            assert.ok(!k.names().some((x) => x.startsWith('music/s1/')), k.names().join());
            // Two migrations at once: the same result.
            const db2 = music();
            const k2 = fakeKeychain();
            await Promise.all([secretsOf(db2, k2).migrate(), secretsOf(db2, k2).migrate()]);
            assert.deepEqual(await tokens(secretsOf(db2, k2), db2), WHOLE);
            // A row read just before a sign-in elsewhere: read again, never « signed out ».
            const stale = await db2.select("select * from servers where id = 's1'");
            await secretsOf(db2, k2).save({ id: 's1', token: 'faux-neuf' }, ({ token }) => db2.execute('update servers set token = $1 where id = $2', [token, 's1']));
            assert.equal((await secretsOf(db2, k2).open(stale))[0].token, 'faux-neuf');
        });

        await test('trousseau des serveurs : deux cadres écrivent le même serveur au même instant, dans tous les ordres, il garde un jeton', async () => {
            const db = video();
            const put = (d, token) => d.execute("update servers set token = $1 where id = 'jf_1'", [token]);
            const from = [
                (k) => put(db, VID).then(() => { k.map.clear(); }),
                (k) => put(db, 'keychain:a').then(() => { k.map.clear(); k.map.set('video/jf_1/a', JSON.stringify({ token: VID })); }),
            ];
            for (const locked of [true, false]) {
                for (let seed = 1; seed <= 1200; seed += 1) {
                    const what = `${locked ? 'locks' : 'no locks'}, order ${seed}`;
                    const next = drawn(seed);
                    const k = fakeKeychain();
                    await from[seed % 2](k);
                    // Each call reaches the database or the keychain after a wait, and answers after another.
                    const wait = async () => { for (let i = Math.floor(next() * 6); i > 0; i -= 1) await null; };
                    const slow = (work) => async (...a) => { await wait(); const r = await work(...a); await wait(); return r; };
                    const locks = locked ? fakeLocks() : null;
                    const frame = () => {
                        const real = k.of('video');
                        const d = { select: slow(db.select), execute: slow(db.execute) };
                        const s = createServerSecrets({ ...d, warn, locks, secret: { available: slow(async () => true), get: slow(real.get), set: slow(real.set), del: slow(real.del) } });
                        return { migrate: s.migrate, signIn: (token) => s.save({ id: 'jf_1', kind: 'jellyfin', token }, (c) => put(d, c.token)) };
                    };
                    const [page, shell] = [frame(), frame()];
                    const acts = [page.signIn('faux-page')];
                    acts.push(seed % 3 ? shell.signIn('faux-coque') : shell.migrate());
                    if (seed % 5 === 0) acts.push(page.migrate());
                    await Promise.all(acts);
                    const own = secretsOf(db, k, 'video', locks);
                    const now = (await own.open(await db.select('select * from servers')))[0].token;
                    assert.ok(seed % 3 ? ['faux-page', 'faux-coque'].includes(now) : now === 'faux-page', `${what}: « ${now} »`);
                    if (locked) assert.deepEqual(k.names(), [`video/jf_1/${slotOf(db.row('jf_1').token)}`], what);
                    if (seed % 40 === 0) {
                        const row = db.row('jf_1');
                        await own.forget(['jf_1'], () => db.execute("delete from servers where id = 'jf_1'"));
                        assert.equal(k.map.size, 0, what);
                        db.raw.prepare(`insert into servers (${Object.keys(row).join(', ')}) values (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
                    }
                }
            }
        });

        await test('trousseau des serveurs : une entrée restée d’une connexion arrêtée part avec son serveur, même si la ligne n’en nomme aucune', async () => {
            const db = music();
            const k = fakeKeychain();
            const secrets = secretsOf(db, k);
            await k.of('music').set('s1', 'm', JSON.stringify({ token: JF }));
            await db.execute("update servers set token = '' where id = 's1'");
            // The keychain refuses to delete: noted, gone at the next start.
            const { call } = k;
            k.call = async (cmd, a) => { if (cmd.endsWith('delete')) throw new Error('refusé'); return call(cmd, a); };
            await secrets.forget(['s1'], () => db.execute("delete from servers where id = 's1'"));
            assert.deepEqual(k.names(), ['music/s1/m']);
            k.call = call;
            await secrets.migrate();
            assert.ok(!k.names().some((x) => x.startsWith('music/s1/')), k.names().join());
        });

        await test('trousseau des serveurs : un jeton que le trousseau n’accepte pas reste dans sa ligne, les suivants y vont', async () => {
            const db = music();
            const k = fakeKeychain();
            const { call } = k;
            const long = 'x'.repeat(1300);
            k.call = async (cmd, a) => { if (a.value && a.value.length > 1200) throw new Error('trop long'); return call(cmd, a); };
            await db.execute('update servers set token = $1 where id = $2', [long, 's1']);
            const secrets = secretsOf(db, k);
            for (const moved of [2, 0]) {
                assert.equal(await secrets.migrate(), moved);
                assert.deepEqual(['s1', 's2', 's3'].map((id) => db.row(id).token), [long, 'keychain:m', 'keychain:m']);
            }
            // One entry that cannot be read does not keep the others from coming back.
            k.map.set('music/s2/m', '{"token": "faux-abime');
            await db.execute('insert into settings (key, value) values ($1, $2)', [PLAIN_KEY, 'true']);
            assert.equal(await secrets.migrate(), 1);
            assert.deepEqual(['s2', 's3'].map((id) => db.row(id).token), ['keychain:m', PLEX]);
            // Silent: asked for one row and once more, not for each.
            const db2 = music();
            const k2 = fakeKeychain();
            k2.down = true;
            await secretsOf(db2, k2).migrate();
            assert.ok(k2.calls <= 3, `${k2.calls} calls`);
        });

        await test('trousseau des serveurs : une entrée illisible, un message qui n’en cite rien', async () => {
            for (const text of ['faux-abime-1', '{"token":"faux-abime-2', 'null', '{"autre":"faux-abime-3"}', '"faux-abime-4"']) {
                const db = music();
                const k = fakeKeychain();
                const heard = [];
                const secrets = createServerSecrets({ ...db, salted: true, secret: k.of('music'), warn: (m) => heard.push(m), locks: null });
                await secrets.migrate();
                k.map.set('music/s1/m', text);
                const [r] = await secrets.open(await db.select("select * from servers where id = 's1'"));
                assert.deepEqual([r.token, r.secretUnread], ['', true], text);
                await assert.rejects(secrets.open([db.row('s1')], { strict: true }), (e) => !/faux|abime/.test(String(e.message)));
                assert.equal(heard.length, 1);
                assert.doesNotMatch(heard[0], /faux|abime/);
                assert.equal(db.row('s1').token, 'keychain:m');
            }
        });

        await test('trousseau des serveurs : la synchro Musique ↔ Vidéo ne voit pas la différence et n’écrit aucun jeton en clair', async () => {
            const k = fakeKeychain();
            const m = music();
            const v = file('video/src/db/schema.sql');
            const store = (db, side) => {
                const rows = createServerRows({ select: db.select, execute: db.execute, side, secret: k.of(side), warn, locks: oneOrigin });
                return { rows, getSetting: async (key) => { const [r] = await db.select('select value from settings where key = $1', [key]); return r ? JSON.parse(r.value) : undefined; },
                    setSetting: (key, value) => db.execute('insert into settings (key, value) values ($1, $2) on conflict(key) do update set value = excluded.value', [key, JSON.stringify(value)]),
                    delSetting: (key) => db.execute('delete from settings where key = $1', [key]),
                    listServers: rows.list, insertServer: rows.insert, updateServer: rows.update, deleteServer: rows.remove };
            };
            const ms = store(m, 'music'), vs = store(v, 'video');
            let memo = null;
            const run = () => runSharedSync({ music: ms, video: vs, readMemo: () => memo, writeMemo: (x) => { memo = JSON.parse(JSON.stringify(x)); }, ctx: { now: 1 } });
            assert.equal((await run()).ok, true);
            assert.equal((await vs.listServers())[0].token, JF, 'handed to Video');
            assert.equal(slotOf(v.row('s1').token), 'a');
            without(v.bytes(), 'Video’s file');
            await run();
            await ms.rows.migrate();
            assert.deepEqual([(await run()).wrote, (await run()).wrote], [0, 0], 'the migration is no change');
            // Signed in again in Music: Video follows.
            const conn = { select: m.select, execute: m.execute };
            const page = withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin });
            await page.servers.update('s1', { token: 'faux-neuf', salt: 'user-1' });
            assert.equal((await run()).videoChanged, true);
            assert.equal((await vs.listServers())[0].token, 'faux-neuf');
            assert.ok(!v.bytes().includes('faux-neuf'));
            // The keychain silent: the run stops, nothing is written nor deleted.
            const before = [m.bytes(), v.bytes()];
            k.down = true;
            const stopped = await run();
            assert.deepEqual([stopped.ok, stopped.stage, stopped.wrote], [false, 'read', 0]);
            assert.deepEqual([m.bytes(), v.bytes()], before);
            k.down = false;
            // Removed in Music: gone from Video, with its entry.
            await page.servers.remove('s1');
            await run();
            assert.ok(!k.names().some((x) => x.includes('/s1/')), k.names().join());
        });

        await test('trousseau des serveurs : le compte qui s’en va emporte ses entrées, celles que le trousseau garde partent plus tard', async () => {
            const db = music();
            const k = fakeKeychain();
            const conn = { select: db.select, execute: db.execute };
            const api = withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin });
            await api.servers.update('s1', { name: 'M' });
            await secretsOf(db, k).migrate();
            k.down = true;
            await api.clearPerson({ keepsSetting, put: [] });
            assert.equal((await api.servers.list()).length, 0);
            assert.equal(k.map.size, 3);
            k.down = false;
            await secretsOf(db, k).migrate();
            assert.equal(k.map.size, 0);
            assert.equal((await db.select('select * from settings where key = $1', [LEFT_KEY])).length, 0);
            // A clearing that fails: the rows and their tokens are still there.
            const db2 = music();
            const k2 = fakeKeychain();
            const s2 = secretsOf(db2, k2);
            await s2.migrate();
            await assert.rejects(s2.forget(null, async () => { throw new Error('disque'); }));
            await s2.migrate();
            assert.deepEqual(await tokens(s2, db2), WHOLE);
            // Video's.
            const v = video();
            v.raw.exec(/sql:\s*"(create table if not exists offline_videos[^"]*)"/.exec(read('video/src-tauri/src/lib.rs'))[1]);
            const kv = fakeKeychain();
            const rows = createServerRows({ select: v.select, execute: v.execute, side: 'video', secret: kv.of('video'), warn, locks: oneOrigin });
            await rows.migrate();
            assert.equal((await rows.list())[0].token, VID);
            await rows.forget(null, () => clearVideoPerson({ select: v.select, exec: v.execute, clearSession: async () => {}, files: { pending: async () => [], cancel: async () => {}, ack: async () => {}, remove: async () => {} } }));
            assert.equal(kv.map.size, 0);
        });

        await test('trousseau des serveurs : l’écran « Reconnecte-toi » n’y touche pas ; « Repartir à neuf » et un autre compte ne laissent aucune entrée', async () => {
            for (const next of [null, { id: 'acc-bo', email: 'bo@example.com' }]) {
                const db = music();
                const v = video();
                v.raw.exec(/sql:\s*"(create table if not exists offline_videos[^"]*)"/.exec(read('video/src-tauri/src/lib.rs'))[1]);
                const k = fakeKeychain();
                const conn = { select: db.select, execute: db.execute };
                const api = withServerSecrets(createSqlDb(conn), { ...conn, secret: k.of('music'), warn, locks: oneOrigin });
                await secretsOf(db, k).migrate();
                const rows = createServerRows({ select: v.select, execute: v.execute, side: 'video', secret: k.of('video'), warn, locks: oneOrigin });
                await rows.migrate();
                await api.settings.set(OWNER_KEY, 'acc-ana');
                await api.settings.set(OWNER_EMAIL_KEY, 'ana@example.com');
                const held = k.names();
                assert.equal(held.length, 4);
                let user = null;
                let jobs = [{ id: '1', status: 'attente' }];
                const kaona = { kind: 'http', me: () => user, isSignedIn: () => !!user, signOut: async () => { user = null; } };
                const files = { pending: async () => [], cancel: async () => {}, ack: async () => {}, remove: async () => {} };
                const prepared = { list: async () => jobs, control: async (id, action) => { if (action === 'remove') jobs = jobs.filter((j) => j.id !== id); } };
                // As shell.js clearAccount.
                const clearElsewhere = () => rows.forget(null, () => clearVideoPerson({ select: v.select, exec: v.execute, clearSession: async () => {}, files, prepared }));
                const start = () => startAccount({ db: api, kaona, storage: null, clearElsewhere });

                assert.ok((await start()).lock);
                assert.deepEqual(k.names(), held);
                assert.deepEqual((await api.servers.list()).map((s) => s.token), MUSIC_ROWS.map((r) => r[5]));

                if (next) user = next; else await leaveDevice(api);
                assert.equal((await start()).cleared, true);
                assert.deepEqual([k.names(), jobs], [[], []]);
                for (const d of [db, v]) assert.equal((await d.select('select id from servers')).length, 0);
            }
        });

        await test('trousseau muet au départ de la page (iPhone) : relu au retour à l’écran, puis la page repart, une fois', async () => {
            const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
            const back = async () => { doc.dispatchEvent(new Event('visibilitychange')); await new Promise((r) => setTimeout(r)); };
            const db = music();
            const k = fakeKeychain();
            await secretsOf(db, k).migrate();
            const rows = JSON.stringify(await db.select('select * from servers order by id'));
            let again = 0, playing = false;
            const page = () => {
                const call = readAgainOnScreen((c, a) => k.call(c, a), { again: () => { again += 1; }, busy: () => playing, doc });
                return createServerSecrets({ ...db, salted: true, secret: serverSecretOf({ call, side: 'music', available: () => true }), warn, locks: fakeLocks() });
            };
            k.down = true;
            const first = page();
            assert.deepEqual((await tokens(first, db)).map((r) => r[1]), ['', '', '', '']);
            await back();
            assert.equal(again, 0, 'still off the screen');
            doc.visibilityState = 'visible';
            await back();
            assert.equal(again, 0, 'on the screen, and the keychain still silent');
            k.down = false; playing = true;
            await back();
            assert.equal(again, 0, 'never under what plays');
            playing = false;
            await back();
            assert.equal(again, 1);
            await back();
            assert.equal(again, 1, 'once');
            assert.equal(JSON.stringify(await db.select('select * from servers order by id')), rows, 'nothing written meanwhile');
            without(db.bytes(), 'the file');
            assert.deepEqual(await tokens(page(), db), WHOLE, 'the page that starts over has every token');
            await back();
            assert.equal(again, 1, 'a keychain that answered asks for nothing');
        });

        await test('trousseau muet (iPhone) : une écriture ou un retrait qui échoue ne relance pas la page, les deux pages ont la relecture', async () => {
            const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
            let again = 0;
            const call = readAgainOnScreen(async (cmd) => { if (!/_get$/.test(cmd)) throw new Error('refusé'); return null; }, { again: () => { again += 1; }, doc });
            await assert.rejects(call('server_secret_set', {}), /refusé/);
            await assert.rejects(call('server_secret_delete', {}), /refusé/);
            assert.equal(await call('secret_get', { name: 'x' }), null);
            doc.dispatchEvent(new Event('visibilitychange'));
            await new Promise((r) => setTimeout(r));
            assert.equal(again, 0);
            for (const [host, side] of [['src/hosts/host-tauri.js', "side: 'music', "], ['video/src/hosts/host-tauri.js', '']]) {
                const code = read(host);
                assert.match(code, /const call = info\.os === 'ios' \? readAgainOnScreen\(invoke, \{\s+again: \(\) => location\.reload\(\),\s+busy: /, host);
                assert.ok(code.includes(`serverSecretOf({ call, ${side}available: () => session.available })`), host);
            }
        });

        await test('trousseau de l’iPhone : une entrée se lit téléphone verrouillé, celles d’avant aussi après leur première lecture', () => {
            const rust = read('src-tauri/src/secret_store.rs');
            const iphone = rust.slice(rust.indexOf('mod iphone {'), rust.indexOf('/// How a call to the keychain runs'));
            assert.match(iphone, /pub fn write\([\s\S]*?kSecAttrAccessibleAfterFirstUnlock[\s\S]*?SecItemAdd[\s\S]*?errSecDuplicateItem => update\(&query, &what\)/);
            assert.match(iphone, /pub fn open_when_locked\([\s\S]*?query\.push\(access\(unsafe \{ kSecAttrAccessibleWhenUnlocked \}\)\)/);
            // The move never holds a value, and never deletes.
            assert.ok(!iphone.slice(iphone.indexOf('pub fn open_when_locked')).includes('kSecValueData'));
            assert.ok(!iphone.includes('SecItemDelete'));
        });

        await test('« Reprendre » de Vidéo : les adresses sans la clé du serveur, les anciennes aussi', async () => {
            assert.equal(withoutKey(`https://jf.example.com/Videos/1/stream.mkv?static=true&MediaSourceId=2&ApiKey=${VID}`), 'https://jf.example.com/Videos/1/stream.mkv?static=true&MediaSourceId=2');
            assert.equal(withoutKey(`https://jf.example.com/a?api_key=${VID}#t=1`), 'https://jf.example.com/a#t=1');
            for (const same of ['', 'C:\\films\\a?token=1.mkv', '/films/a.mkv', 'https://jf.example.com/a?tag=1&keyframe=2', 'https://img.example.com/a.jpg?token=faux']) assert.equal(withoutKey(same), same);
            const v = video();
            const add = v.raw.prepare('insert into watch_history (item_id, title, stream_url, position_sec, updated_at) values (?, ?, ?, 42, 7)');
            add.run('w1', 'W1', `https://jf.example.com/v?static=true&ApiKey=${VID}`);
            add.run('w2', 'W2', '/films/w2.mkv');
            v.raw.exec("update servers set token = ''");
            assert.equal(await cleanHistory({ select: v.select, execute: v.execute, warn }), 1);
            assert.deepEqual((await v.select('select item_id, stream_url, position_sec, updated_at from watch_history order by item_id')), [
                { item_id: 'w1', stream_url: 'https://jf.example.com/v?static=true', position_sec: 42, updated_at: 7 },
                { item_id: 'w2', stream_url: '/films/w2.mkv', position_sec: 42, updated_at: 7 }]);
            without(v.bytes(), 'the file');
            assert.equal(await cleanHistory({ select: v.select, execute: v.execute, warn }), 0);
        });

        await test('trousseau des serveurs : les commandes sont là, la page de Vidéo n’atteint que son côté, aucun message ne porte un jeton', () => {
            const rust = read('src-tauri/src/secret_store.rs');
            for (const c of ['get', 'set', 'delete']) {
                assert.ok(read('src-tauri/src/lib.rs').includes(`secret_store::server_secret_${c},`), c);
                assert.ok(read('src-tauri/build.rs').includes(`"video_server_secret_${c}"`), c);
                assert.equal(read('src-tauri/src/video.rs').split(`crate::secret_store::video_server_secret_${c}`).length, 3, `${c}: in both handlers`);
                assert.match(rust, new RegExp(`pub fn video_server_secret_${c}\\([^)]*\\)[^{]*\\{[^}]*server_entry\\("video", &id, &slot\\)`), c);
                assert.ok(!read('src-tauri/build.rs').includes(`"server_secret_${c}"`));
            }
            assert.match(read('video/src/hosts/host-tauri.js'), /secretUnread: srv\.secretUnread/);
            assert.ok(read('scripts/build-player.mjs').includes("'server-secrets.js'"), 'the shell’s page has the file');
            // Whoever reads or writes a token goes through here: no other SQL on them in the pages' code.
            assert.doesNotMatch(read('player/shell.js'), /(FROM|INTO|UPDATE) servers/i);
            assert.match(read('src/hosts/host-tauri.js'), /withServerSecrets\(createSqlDb\(conn\)/);
            assert.match(read('video/src/hosts/host-tauri.js'), /withServerSecrets\(wrapSqlDb\(sql\)/);
            assert.ok(quiet.length > 0);
            without(quiet.join('\n'), 'the journal');
        });
    } finally {
        for (const d of opened) d.close();
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    let passed = 0, failed = 0;
    await serverSecretsTests(async (name, fn) => {
        try { await fn(); passed += 1; console.log('  ok  ', name); }
        catch (e) { failed += 1; console.error('  FAIL', name); console.error(e); }
    });
    console.log(`\n${passed} test group(s) passed${failed ? `, ${failed} failed` : ''}`);
    // None run is no success.
    if (failed || !passed) process.exitCode = 1;
}
