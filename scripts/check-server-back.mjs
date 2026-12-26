// Tests of a personal server that stops answering, then answers again: the
// song cut in the middle goes on where it was, the server is asked again on
// its own, and its songs are offered again. scripts/check.mjs runs them.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createFallback } from '../src/app/fallback.js';
import { createHost } from '../src/hosts/host-common.js';
import { createEngine } from '../packages/music-player/index.js';
import { withClock } from './fake-clock.mjs';
import { answering } from '../src/sources/answering.js';
import { createSubsonic } from '../src/sources/subsonic.js';
import { createJellyfin } from '../src/sources/jellyfin.js';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const until = async (ok, ms = 4000) => { const end = Date.now() + ms; while (!ok()) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 20)); } return true; };

/** A player that notes what it is asked. */
function fakePlayer(state) {
    const did = [];
    return {
        did,
        state: () => state,
        pause: () => { did.push('pause'); state.playing = false; },
        playNext: (ids) => did.push('playNext ' + ids[0]),
        next: () => { did.push('next'); state.playing = true; },
        seek: (s) => did.push('seek ' + s),
        queue: () => ({ queue: ['local:after'], next: [] }),
    };
}
const song = { id: 'sub:s1:a', title: 'Aube', artist: 'Ann', source: 'sub', serverId: 's1' };
function fakeLibrary(track = song) {
    const did = [];
    return {
        did,
        getTrackSync: () => track, isPlayable: () => true, activeAlternative: () => null, playerTrackSync: () => track,
        markFailed: (id) => did.push('failed ' + id),
        resolveFallback: async () => { did.push('search'); return null; },
    };
}

export async function serverBackTests(test) {
    await test('server back: a song cut in the middle goes on where it was; the third cut looks elsewhere', async () => {
        const state = { track: song.id, time: 83.4, playing: true };
        const player = fakePlayer(state);
        const library = fakeLibrary();
        const fallback = createFallback({ library, toast: () => {}, getPlayer: () => player, cutWaits: [5, 5] });
        const cut = async () => { fallback.onEvent('play'); await fallback.onError({ trackId: song.id, reason: 'unavailable' }); };
        await cut();
        assert.deepEqual(player.did, ['pause', `playNext ${song.id}`, 'next', 'seek 83.4']);
        assert.deepEqual(library.did, [], 'neither marked nor searched for');
        await cut();
        assert.deepEqual(library.did, []);
        await cut();
        assert.deepEqual(library.did, [`failed ${song.id}`, 'search']);
    });

    await test('server back: a song that never started, a paused one, a file of the disk and another song chosen are not restarted', async () => {
        const run = async ({ track = song, time = 40, play = true, meanwhile = null }) => {
            const state = { track: track.id, time, playing: true };
            const player = fakePlayer(state);
            const library = fakeLibrary(track);
            const fallback = createFallback({ library, toast: () => {}, getPlayer: () => player, cutWaits: [5, 5] });
            if (play) fallback.onEvent('play');
            const done = fallback.onError({ trackId: track.id, reason: 'unavailable' });
            if (meanwhile) meanwhile(state);
            await done;
            return { player: player.did, library: library.did };
        };
        assert.equal((await run({ time: 0 })).player.some((x) => x.startsWith('seek')), false);
        assert.equal((await run({ play: false })).player.some((x) => x.startsWith('seek')), false);
        assert.equal((await run({ track: { ...song, id: 'local:x', serverId: undefined, source: 'local' } })).player.some((x) => x.startsWith('seek')), false);
        assert.equal((await run({ track: { ...song, service: 'soundcloud' } })).player.some((x) => x.startsWith('seek')), false);
        assert.deepEqual(await run({ meanwhile: (st) => { st.track = 'local:other'; } }), { player: ['pause'], library: [] });
    });

    await test('server back: a server that says nothing is given up, and never named with its token', async () => {
        const silent = answering(() => new Promise(() => {}), 20);
        await assert.rejects(silent('https://nas.example/rest/ping?t=secret'), (e) => e instanceof TypeError && /ne répond pas|not answering/.test(e.message));
        const native = answering(async () => { throw 'error sending request for url (https://nas.example/rest/ping?t=secret)'; });
        await assert.rejects(native('x'), (e) => e instanceof TypeError && !/secret|nas\.example/.test(e.message));
        const gone = answering(async () => { throw Object.assign(new Error('stopped'), { name: 'AbortError' }); });
        await assert.rejects(gone('x'), { name: 'AbortError' });
        const sub = createSubsonic({ url: 'https://nas.example', username: 'ann', token: 'secret', salt: 's', fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
        await assert.rejects(sub.ping(), /ne répond pas|not answering/);
        const slow = createJellyfin({ url: 'https://a.example', fallbackUrl: 'https://b.example', token: 't', userId: 'u', isOwn: async () => true, fetchImpl: async (u) => (u.startsWith('https://a.') ? Promise.reject(new TypeError('Failed to fetch')) : { ok: true, status: 200, text: async () => '{"Items":[]}' }) });
        await slow.ping();
        assert.equal(slow.base, 'https://b.example', 'the spare address still answers');
    });

    await test('server back: a silent server is asked again on its own, and its songs are offered again', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-back-'));
        const mock = createMockServer({ catalog: demoCatalog(dir) });
        const { url } = await mock.listen(0);
        let cut = false;
        const fetchImpl = (...a) => (cut ? Promise.reject(new TypeError('Failed to fetch')) : fetch(...a));
        const db = createLocalDb({ storage: memoryStorage() });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona, storage: memoryStorage(), downDelay: { first: 30, most: 60 } });
        try {
            await library.load();
            const server = await library.addServer({ url, username: 'kaona', password: 'sesame' });
            assert.ok(await until(() => library.albums().some((a) => a.serverId === server.id)));
            const album = library.albums().find((a) => a.serverId === server.id);
            const [first] = await library.albumTracks(album.id);
            const track = () => library.getTrackSync(first.id || first);
            assert.equal(library.isPlayable(track()), true);
            const seen = [];
            library.onChange((what) => { if (what === 'server-down' || what === 'server-up') seen.push(what); });
            cut = true;
            await library.findAlternatives({ id: 'x', title: 'Aube', artist: 'Ann', durationMs: 1000 });
            library.markFailed(track().id);
            assert.equal(library.isPlayable(track()), false);
            await new Promise((r) => setTimeout(r, 200));
            assert.deepEqual(seen, ['server-down'], 'still silent: said once');
            cut = false;
            assert.ok(await until(() => seen.includes('server-up')), 'asked again without anything being done');
            assert.equal(library.isPlayable(track()), true);
        } finally {
            await mock.close().catch(() => {});
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    // A made-up Jellyfin seen from a browser: six requests at once, the others wait for a place; one given up
    // frees its place only if it is closed. `state.list`: ms before the albums come; `state.mute`: nothing answers.
    async function browser(run) {
        const state = { mute: false, list: 0, lose: 0, lists: 0, open: 0, asked: 0 };
        const waiting = [];
        const next = () => { while (state.open < 6 && waiting.length) waiting.shift()(); };
        const fetchImpl = (u, init = {}) => new Promise((resolve, reject) => {
            const url = new URL(String(u));
            let placed = false;
            let over = false;
            const end = (fn) => { if (over) return; over = true; if (placed) { state.open--; next(); } fn(); };
            if (init.signal) init.signal.addEventListener('abort', () => end(() => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
            const json = (o) => end(() => resolve(new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })));
            waiting.push(() => {
                if (over) return;
                placed = true;
                state.open++;
                state.asked++;
                if (state.mute) return;
                if (url.pathname === '/System/Info/Public') return json({ Id: 'J1', ProductName: 'Jellyfin Server' });
                if (url.pathname === '/Users/AuthenticateByName') return json({ AccessToken: 'tok', User: { Id: 'u1', Name: 'aube' } });
                if (url.searchParams.get('IncludeItemTypes') === 'MusicAlbum' && ++state.lists <= state.lose) { end(() => reject(new TypeError('Failed to fetch'))); return; }
                if (url.searchParams.get('IncludeItemTypes') === 'MusicAlbum') { setTimeout(() => json({ Items: [{ Id: 'al1', Name: 'Aurore', Type: 'MusicAlbum' }], TotalRecordCount: 1 }), state.list); return; }
                if (url.searchParams.get('Ids')) return json({ Items: [{ Id: url.searchParams.get('Ids'), Name: 'Lever', Type: 'Audio' }], TotalRecordCount: 1 });
                return json({ Items: [], TotalRecordCount: 0 });
            });
            next();
        });
        await withClock(async (clock) => {
            const pass = (ms) => clock.pass(ms, 250);
            const db = createLocalDb({ storage: memoryStorage() });
            const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
            const make = async () => {
                const library = createLibrary({ db, platform, kaona: { ...createKaonaClient({ db }), isSignedIn: () => false }, storage: memoryStorage(), jellyfinMusic: true });
                const said = [];
                library.onChange((what) => { if (what === 'server-down' || what === 'server-up' || what === 'server-error') said.push(what); });
                const loaded = library.load();
                await pass(1000);
                await loaded;
                return { library, said };
            };
            const first = await make();
            const added = first.library.addServer({ url: 'https://jf.example.com', username: 'aube', password: 'x' });
            await pass(2000);
            const { id } = await added;
            await run({ state, pass, make, id });
        });
    }

    await test('server back: a list that takes 50 s, or four minutes, comes; its server is never said to be down', async () => {
        for (const list of [50000, 240000]) {
            await browser(async ({ state, pass, make, id }) => {
                state.list = list;
                const { library, said } = await make();
                await pass(list / 2);
                const song = library.playerTrack(`sub:${id}:s1`);
                await pass(500);
                assert.equal((await song).title, 'Lever', 'its songs play meanwhile');
                await pass(list / 2 + 1000);
                assert.deepEqual(said, []);
                assert.equal(library.isServerDown(id), false);
                assert.ok(library.albums().some((a) => a.serverId === id));
            });
        }
    });

    await test('server back: a list lost on the way is asked for again, and one at a time', async () => {
        await browser(async ({ state, pass, make, id }) => {
            state.lose = 2;
            state.lists = 0;
            const { library, said } = await make();
            assert.equal(library.isServerDown(id), false);
            assert.equal(library.albums().filter((a) => a.serverId === id).length, 1, 'the one kept from the last time');
            await pass(5000);
            assert.equal(state.lists, 1);
            await pass(3 * 60000);
            assert.equal(state.lists, 3);
            assert.ok(!said.includes('server-down'));
            state.list = 200000;
            await pass(20 * 60000);
            assert.equal(state.lists, 3, 'come: not asked for again');
        });
    });

    await test('server back: one request that fails while the server is there does not make it down', async () => {
        await browser(async ({ pass, make, id, state }) => {
            const { library, said } = await make();
            library.clientOf(id).search = async () => { throw new TypeError('Failed to fetch'); };
            const asked = state.asked;
            await Promise.all([library.findAlternatives({ id: 'x', title: 'Aube', artist: 'Ann', durationMs: 1000 }), pass(20000)]);
            assert.equal(state.asked, asked + 1, 'asked whether it is there');
            assert.deepEqual(said, []);
            assert.equal(library.isServerDown(id), false);
        });
    });

    await test('server back: a mute server is given up, its requests closed; back, it is seen within five minutes', async () => {
        await browser(async ({ state, pass, make, id }) => {
            state.mute = true;
            const { library, said } = await make();
            const songs = Promise.allSettled(Array.from({ length: 20 }, (_, i) => library.playerTrack(`sub:${id}:s${i}`)));
            await pass(100000);
            await songs;
            assert.equal(library.isServerDown(id), true);
            assert.equal(said.filter((x) => x === 'server-down').length, 1, 'said once');
            await pass(20 * 60000);
            assert.ok(state.open <= 1, `${state.open} requests still open`);
            state.mute = false;
            await pass(5 * 60000 + 10000);
            assert.equal(library.isServerDown(id), false);
            assert.ok(said.includes('server-up'));
        });
    });

    await test('server back: the song on screen its server does not give is not asked for at every drawing', async () => {
        const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
        const kept = memoryStorage();
        // The queue kept from the last time: its song is not known here yet.
        kept.setItem('p', JSON.stringify({ v: 1, items: ['sub:s1:gone'], order: [0], pos: 0, queue: [], ctx: { key: 'album' }, cur: { id: 'sub:s1:gone', from: 'ctx' }, time: 0 }));
        Object.defineProperty(globalThis, 'localStorage', { value: kept, configurable: true, writable: true });
        try { await withClock(async (clock) => {
            for (const [answer, down, most] of [[async () => { throw new Error('HTTP 403'); }, false, 16], [async () => null, false, 16], [async () => { throw new TypeError('Failed to fetch'); }, true, 0]]) {
                let asked = 0;
                const heard = [];
                const library = { getTrackSync: () => null, playerTrackSync: () => null, isServerDown: () => down, onChange: (cb) => heard.push(cb), playerTrack: () => { asked++; return answer(); } };
                const engine = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app: {} }), options: { storageKey: 'p', mediaSession: false } });
                assert.equal(engine.state().track, 'sub:s1:gone');
                for (let s = 0; s < 3600; s++) { for (let i = 0; i < 4; i++) engine.state(); await clock.pass(1000, 1000); }
                assert.ok(asked <= most, `${asked} requests in an hour`);
                if (down) continue;
                assert.ok(asked > 5, 'still asked now and then');
                const sofar = asked;
                for (const cb of heard) cb('server-up');
                engine.state();
                assert.equal(asked, sofar + 1, 'at once when its server is back');
            }
        }); } finally {
            if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
        }
    });
}
