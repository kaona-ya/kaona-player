import assert from 'node:assert/strict';
import { createQueueFill, serverSilentFor } from '../src/app/queue-fill.js';
import { createHost } from '../src/hosts/host-common.js';
import { withClock } from './fake-clock.mjs';
import { queueModel } from '../src/app/queue-rows.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

export async function queueFillTests(test) {
    await test('queue kept from the last time: its songs are read again from their server, then shown', async () => {
        const catalog = new Map([['sub:s1:a', { id: 'sub:s1:a', title: 'A' }]]);
        const asked = [];
        let drawn = 0;
        const fill = createQueueFill({
            known: (id) => catalog.has(id),
            load: async (id) => { asked.push(id); if (id === 'sub:gone:x') return null; catalog.set(id, { id, title: id.slice(-1).toUpperCase() }); return catalog.get(id); },
            onFound: () => { drawn++; },
        });
        const q = { queue: [], next: ['sub:s1:a', 'sub:s1:b', 'sub:s1:c', 'sub:gone:x'] };
        const resolve = (id) => catalog.get(id) || null;
        fill.ask(q.next);
        // While they are looked for, none is said to be gone.
        const before = queueModel(q, { track: '' }, resolve, fill.pending);
        assert.equal(before.next.length, 1);
        assert.equal(before.gone, 0);
        await settle();
        assert.deepEqual(asked, ['sub:s1:b', 'sub:s1:c', 'sub:gone:x']);
        assert.equal(drawn, 1);
        const after = queueModel(q, { track: '' }, resolve, fill.pending);
        assert.deepEqual(after.next.map((x) => x.t.title), ['A', 'B', 'C']);
        assert.equal(after.gone, 1);
    });
    await test('queue: a song its server does not give is not asked again at each drawing', async () => {
        let at = 0; let calls = 0; let most = 0; let open = 0;
        const fill = createQueueFill({
            known: () => false, now: () => at, atOnce: 2,
            load: async () => { calls++; open++; most = Math.max(most, open); await Promise.resolve(); open--; throw new Error('no answer'); },
        });
        const ids = ['1', '2', '3', '4', '5'];
        fill.ask(ids); fill.ask(ids);
        await settle();
        assert.equal(calls, 5);
        assert.ok(most <= 2);
        fill.ask(ids); await settle();
        assert.equal(calls, 5);
        at = 9 * 60000; fill.ask(ids); await settle();
        assert.equal(calls, 5);
        at = 10 * 60000 + 1; fill.ask(ids); await settle();
        assert.equal(calls, 10);
        fill.again(); fill.ask(ids); await settle();
        assert.equal(calls, 15);
    });
    await test('queue: a server that stops answering is not asked for the other songs, and none is said to be gone', async () => {
        let down = false; let calls = 0; const catalog = new Set();
        const fill = createQueueFill({
            known: (id) => catalog.has(id), skip: () => down, atOnce: 2,
            load: async (id) => { calls++; if (calls === 1) { down = true; throw new Error('no answer'); } if (!down) catalog.add(id); return null; },
        });
        const ids = Array.from({ length: 100 }, (x, i) => 'song' + i);
        fill.ask(ids); await settle(); await settle();
        assert.ok(calls <= 2, `${calls} songs asked of a server that is down`);
        assert.ok(ids.every((id) => fill.pending(id)));
        fill.ask(ids); await settle();
        assert.ok(calls <= 2);
        down = false; fill.again(); fill.ask(ids);
        for (let i = 0; i < 20; i++) await settle();
        assert.equal(catalog.size, 100);
    });

    // A made-up server, with one song.
    async function device() {
        const asked = [];
        const fetchImpl = async (u) => {
            const url = new URL(String(u));
            const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
            if (url.pathname === '/System/Info/Public') return json({ Id: 'J1', ProductName: 'Jellyfin Server' });
            if (url.pathname === '/Users/AuthenticateByName') return json({ AccessToken: 'tok', User: { Id: 'u1', Name: 'aube' } });
            const ids = url.searchParams.get('Ids');
            if (ids) { asked.push(ids); return json({ Items: ids === 's1' ? [{ Id: 's1', Name: 'Lever', Type: 'Audio' }] : [], TotalRecordCount: 0 }); }
            return json({ Items: [], TotalRecordCount: 0 });
        };
        const kept = new Map();
        const storage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
        const db = createLocalDb({ storage });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const library = createLibrary({ db, platform, kaona: { ...createKaonaClient({ db }), isSignedIn: () => false }, jellyfinMusic: true });
        await library.load();
        const server = (await library.addServer({ url: 'https://jf.example.com', username: 'aube', password: 'x' })).id;
        return { library, server, asked };
    }
    await test('a song asked by many parts at once: one request; one the server does not have never marks it as down', async () => {
        const { library, server, asked } = await device();
        const got = await Promise.all(Array.from({ length: 40 }, () => library.playerTrack(`sub:${server}:s1`)));
        assert.ok(got.every((t) => t && t.title === 'Lever'));
        assert.deepEqual(asked.filter((x) => x === 's1'), ['s1']);
        const none = await Promise.allSettled([1, 2, 3].map(() => library.playerTrack(`sub:${server}:gone`)));
        assert.ok(none.every((r) => r.status === 'rejected' || !r.value || !r.value.title));
        assert.equal(asked.filter((x) => x === 'gone').length, 1);
        assert.equal(library.isServerDown(server), false);
        // Over: asked again when it is needed again.
        await library.playerTrack(`sub:${server}:gone`).catch(() => {});
        assert.equal(asked.filter((x) => x === 'gone').length, 2);
    });

    // An hour of a queue of 300 songs kept from the last time, its server (Subsonic, or Jellyfin) in one state from
    // the start.
    async function hour(state, { minutes = 60, then = null, jellyfin = false } = {}) {
        let result = null;
        await withClock(async (clock) => {
            const pass = (ms) => clock.pass(ms, 250);
            let now = 'ok';
            const asked = { songs: 0, all: 0, now: 0, most: 0 };
            const reply = (o) => new Response(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', ...o } }), { status: 200, headers: { 'content-type': 'application/json' } });
            const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
            const ofJellyfin = (url) => {
                if (url.pathname === '/System/Info/Public') return json({ Id: 'J1', ProductName: 'Jellyfin Server' });
                if (url.pathname === '/Users/AuthenticateByName') return json({ AccessToken: 'tok', User: { Id: 'u1', Name: 'aube' } });
                if (now === '403' || now === '401') return json({}, Number(now));
                const id = url.searchParams.get('Ids');
                return json(id ? { Items: [{ Id: id, Name: 'T' + id, Type: 'Audio', RunTimeTicks: 2e9 }], TotalRecordCount: 1 } : { Items: [], TotalRecordCount: 0 });
            };
            const fetchImpl = (u, init = {}) => new Promise((resolve, reject) => {
                const url = new URL(String(u));
                const method = url.pathname.split('/').pop();
                const song = method === 'getSong' || url.searchParams.has('Ids');
                asked.all++;
                if (song) { asked.songs++; asked.most = Math.max(asked.most, ++asked.now); }
                if (init.signal) init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
                const answer = () => {
                    if (song) asked.now--;
                    if (now === 'mute') return;
                    if (now === 'cut') reject(new TypeError('Failed to fetch'));
                    else if (jellyfin) resolve(ofJellyfin(url));
                    else if (now === '403') resolve(new Response('', { status: 403 }));
                    else if (now === 'password') resolve(reply({ status: 'failed', error: { code: 40, message: 'Wrong username or password' } }));
                    else if (method === 'getSong') resolve(reply({ song: { id: url.searchParams.get('id'), title: 'T' + url.searchParams.get('id'), artist: 'Ann', duration: 200 } }));
                    else if (method === 'getAlbumList2') { if (now === 'long') setTimeout(() => resolve(reply({ albumList2: { album: [] } })), 200000); else resolve(reply({ albumList2: { album: [] } })); }
                    else resolve(reply({}));
                };
                setTimeout(answer, 30);
            });
            const kept = new Map();
            const storage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
            const db = createLocalDb({ storage });
            const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
            const make = async () => {
                const library = createLibrary({ db, platform, kaona: { ...createKaonaClient({ db }), isSignedIn: () => false }, storage, jellyfinMusic: true });
                const loaded = library.load();
                await pass(500);
                await loaded;
                return library;
            };
            const first = await make();
            const added = first.addServer({ url: 'https://nas.example.com', username: 'aube', password: 'x' });
            await pass(2000);
            const { id } = await added;
            now = state;
            Object.assign(asked, { songs: 0, all: 0, now: 0, most: 0 });
            const library = await make();
            // As app.js puts them together: the queue filled at each event, the song on screen asked for by the player.
            const ids = Array.from({ length: 300 }, (x, i) => `sub:${id}:${i}`);
            // (The player asks the host for every song it is questioned about and does not know: its getTrack.)
            const host = createHost({ library, listenRule: { started() {}, onEvent() {} }, app: {} });
            const known = (x) => { if (library.getTrackSync(x)) return true; host.resolveTrack(x).catch(() => {}); return false; };
            const fill = createQueueFill({ known, load: library.playerTrack, skip: serverSilentFor(library) });
            library.onChange((what) => { if (['ready', 'servers', 'server-up', 'server-heard'].includes(what)) { if (what === 'server-up') fill.again(); fill.ask(ids); } });
            fill.ask(ids);
            const run = async (min) => { for (let s = 0; s < min * 60; s++) { known(ids[0]); if (s % 20 === 0) ids.forEach(known); await pass(1000); } };
            await run(1);
            const minute = { ...asked };
            await run(minutes - 1);
            result = { minute, hour: { ...asked }, found: ids.filter((x) => library.getTrackSync(x)).length, waiting: ids.every((x) => fill.pending(x)) };
            if (then) { now = then; await run(12); result.after = ids.filter((x) => library.getTrackSync(x)).length; }
        });
        return result;
    }
    await test('queue: its server is asked for its songs once it answers, the album list still on its way or not', async () => {
        for (const [state, jellyfin] of [['ok', false], ['long', false], ['ok', true]]) {
            const r = await hour(state, { minutes: 5, jellyfin });
            assert.equal(r.minute.songs, 300, state);
            assert.equal(r.found, 300, state);
            assert.equal(r.hour.songs, 300, state);
            if (process.env.KAONA_COUNT) console.log(state, JSON.stringify(r));
            assert.ok(r.hour.most <= 4, `${state}: ${r.hour.most} songs asked for at once`);
        }
    });
    await test('queue: a server that is mute, cuts, or refuses is asked for no song of the queue, and little else in an hour', async () => {
        for (const [state, jellyfin] of [['mute', false], ['cut', false], ['403', false], ['password', false], ['mute', true], ['cut', true], ['403', true], ['401', true]]) {
            const r = await hour(state, { then: 'ok', jellyfin });
            if (process.env.KAONA_COUNT) console.log(state, JSON.stringify(r));
            assert.ok(r.minute.songs <= 2, `${state}: ${r.minute.songs} songs asked for in a minute`);
            assert.ok(r.hour.all <= 60, `${state}: ${r.hour.all} requests in an hour`);
            assert.ok(r.waiting, `${state}: none said to be gone`);
            // (An expired session waits for its password.)
            assert.equal(r.after, state === '401' ? 0 : 300, `${state}: all of them once it answers`);
        }
    });
}
