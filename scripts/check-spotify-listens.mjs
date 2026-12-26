// The listens of the songs the iPhone's Spotify app plays (src/listens/listen-rule.js createReportedListens, fed by
// src/app/spotify-app.js): counted from Spotify's own reports, for the administrator only.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createListenRule, createReportedListens } from '../src/listens/listen-rule.js';
import { createSpotifyApp } from '../src/app/spotify-app.js';
import { createHost } from '../src/hosts/host-common.js';
import { resetSpotifyPause } from '../src/sources/spotify.js';

const T0 = 1700000000000;
const SID = { a: 'aaaaaaaaaaaaaaaaaaaaaa', b: 'bbbbbbbbbbbbbbbbbbbbbb', twin: 'cccccccccccccccccccccc', c: '3333333333333333333333', d: '4444444444444444444444', short: '5555555555555555555555', unknown: '6666666666666666666666' };
const URI = (k) => `spotify:track:${SID[k]}`;
const tracks = {
    a: { id: 'a', title: 'Aurore', artist: 'Lumière', service: 'spotify', subId: SID.a, durationMs: 200000 },
    b: { id: 'b', title: 'Brume', artist: 'Lumière', service: 'spotify', subId: SID.b, durationMs: 180000 },
    c: { id: 'c', title: 'Dune', artist: 'Lumière', service: 'spotify', subId: SID.c, durationMs: 240000 },
    d: { id: 'd', title: 'Écume', artist: 'Lumière', service: 'spotify', subId: SID.d, durationMs: 200000 },
    short: { id: 'short', title: 'Fin', artist: 'Lumière', service: 'spotify', subId: SID.short, durationMs: 20000 },
    unknown: { id: 'unknown', title: 'Grève', artist: 'Lumière', service: 'spotify', subId: SID.unknown },
    own: { id: 'own', title: 'Clairière', artist: 'Lumière', service: 'jellyfin', durationMs: 999000 },
    twin: { id: 'twin', title: 'Clairière', artist: 'Lumière', service: 'spotify', subId: SID.twin, durationMs: 200000 },
};

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 5)); } return !!fn(); };

// The rule alone: reports at given seconds.
function rule(opts = {}) {
    const out = [];
    const r = createReportedListens({ onListen: (l) => out.push(l), ...opts });
    const say = (sec, id, pos, { playing = true, dur = 200 } = {}) => r.report({ id, songId: id, positionMs: pos * 1000, durationMs: dur * 1000, playing, at: T0 + sec * 1000 });
    const play = (from, to, id, pos, o) => { for (let s = from; s <= to; s += 10) say(s, id, pos + s - from, o); };
    return { out, r, say, play };
}

// spotify-app.js with a player, the App Remote pushing Spotify's states, and the clock in the test's hands.
async function phone({ admin = true, songs = ['a', 'b'], library: more = {} } = {}) {
    globalThis.localStorage = memoryStorage();
    globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'phone-1', name: 'iPhone de Noé' }));
    resetSpotifyPause();
    const listens = [];
    const account = { admin };
    let pos = 0;
    let push = () => {};
    let state = null; // Spotify's last state
    const where = { device: 'phone-1', uri: '', asked: 0 }; // what the Web API says plays, and where
    const player = {
        state: () => ({ track: songs[pos], playing: false, time: 0, from: 'ctx', ctx: { key: 'album:x' } }),
        queue: () => ({ now: songs[pos], user: [], next: songs.slice(pos + 1) }),
        play() {}, pause() {}, playNext() {}, seek() {}, next: () => { if (pos < songs.length - 1) pos++; },
    };
    const library = { getTrackSync: (id) => tracks[id] || null, setSpotifyPlayable() {}, ...more };
    const page = createListenRule({ onListen: (l) => listens.push({ ...l, page: true }) });
    const devices = [{ id: 'phone-1', name: 'iPhone de Noé', type: 'Smartphone' }, { id: 'pc-1', name: 'Bureau', type: 'Computer' }];
    let app = null;
    const realNow = Date.now;
    app = createSpotifyApp({
        library, getPlayer: () => player, wake() {},
        kaona: { spotifyToken: async () => ({ accessToken: 'at', apiBase: 'https://api.spotify.test/v1', clientId: 'c', canPlay: true }) },
        fetchImpl: async (href, o = {}) => {
            const path = new URL(href).pathname;
            const answer = (o.method || 'GET') !== 'GET' ? null : path.endsWith('/devices') ? { devices }
                : path.endsWith('/me/player') && state ? { device: { id: where.device }, is_playing: true, progress_ms: 0, item: { uri: where.uri || state.uri, duration_ms: 200000 } } : null;
            if (answer && answer.item) where.asked++;
            if (answer && answer.item && where.fails) return { ok: false, status: 500, headers: new Map(), text: async () => '' };
            return { ok: true, status: answer ? 200 : 204, headers: new Map(), text: async () => (answer ? JSON.stringify(answer) : '') };
        },
        appRemote: { connected: true, connect: async () => true, disconnect: async () => {}, call: async (op) => { if (op === 'state') { if (!state) throw new Error('later'); return state; } return true; }, onState: (fn) => { push = fn; }, onLink() {} },
        countsListens: () => account.admin === true,
        onListen: (l) => listens.push(l),
        releaseListen: (id) => page.release(id),
    });
    const host = createHost({ library: { playerTrackSync: () => null, ...library }, listenRule: page, app: { spotifyPlays: (id) => app.plays(id) } });
    app.start();
    assert.ok(await until(() => app.ready));
    const begin = async (id = songs[0]) => { app.onEvent('play', { trackId: id }); assert.ok(await until(() => app.session && !app.session.starting), 'Spotify plays'); };
    // `sec` after the start: Spotify says where it is.
    const say = async (sec, k, at, { paused = false, dur = 200, shuffle = false, repeat = 'off' } = {}) => {
        const t = T0 + sec * 1000;
        Date.now = () => t;
        state = { uri: k.startsWith('spotify:') ? k : URI(k), name: 'x', durationMs: dur * 1000, positionMs: at * 1000, paused, shuffle, repeat, at: t };
        // After a silence, the device is asked for: its answer first.
        try { push(state); await new Promise((ok) => setTimeout(ok, 5)); } finally { Date.now = realNow; }
    };
    const play = async (from, to, k, pos0) => { for (let s = from; s <= to; s += 10) await say(s, k, pos0 + s - from); };
    return { app, listens, page, host, account, where, begin, say, play, stop: () => app.stop() };
}

export async function spotifyListensTests(test) {
    await test('spotify listens: half the song, or four minutes; never under 30 s; once', () => {
        const { out, play } = rule();
        play(0, 90, 'a', 0);
        assert.equal(out.length, 0);
        play(100, 190, 'a', 100);
        assert.equal(out.length, 1);
        assert.deepEqual(out[0], { trackId: 'a', ctxKey: '', startedAt: T0, msPlayed: 100000, durationMs: 200000, counted: true });
        play(1000, 1230, 'b', 0, { dur: 1200 });
        assert.equal(out.length, 1);
        play(1240, 1300, 'b', 240, { dur: 1200 });
        assert.equal(out.length, 2, 'four minutes of a long one');
        play(3000, 3020, 'c', 0, { dur: 29 });
        assert.equal(out.length, 2);
    });

    await test('spotify listens: a pause adds nothing, a jump neither', () => {
        const { out, play, say } = rule();
        play(0, 50, 'a', 0);
        say(55, 'a', 55, { playing: false });
        for (let s = 60; s < 900; s += 15) say(s, 'a', 55, { playing: false });
        say(900, 'a', 55);
        play(910, 940, 'a', 65);
        assert.equal(out.length, 0, '95 s heard');
        say(950, 'a', 105);
        assert.equal(out.length, 1);

        const j = rule();
        j.play(0, 20, 'a', 0);
        j.play(21, 41, 'a', 170); // to its end
        assert.equal(j.out.length, 0, 'the part jumped over was not heard');
        const back = rule();
        back.play(0, 110, 'a', 0);
        back.play(111, 260, 'a', 0);
        assert.equal(back.out.length, 1, 'counted, then back to its start by hand: the same listen');
    });

    await test('spotify listens: the next song, and a song that repeats, are listens of their own', () => {
        const { out, play, say } = rule();
        play(0, 190, 'a', 0);
        play(203, 353, 'b', 3);
        assert.deepEqual(out.map((l) => [l.trackId, l.startedAt]), [['a', T0], ['b', T0 + 200000]]);
        play(363, 393, 'b', 163);
        play(405, 505, 'b', 5); // over at 400, again
        assert.deepEqual(out.slice(2).map((l) => [l.trackId, l.startedAt]), [['b', T0 + 400000]]);
        say(505, 'b', 105); // the same report twice
        say(480, 'b', 80); // a late one
        assert.equal(out.length, 3);
    });

    await test('spotify listens: the page asleep, only what Spotify’s place proves', () => {
        const same = rule();
        same.say(0, 'a', 0);
        same.say(120, 'a', 121);
        assert.equal(same.out.length, 1, 'the place moved as the clock did');
        const paused = rule();
        paused.say(0, 'a', 0);
        paused.say(600, 'a', 120);
        assert.equal(paused.out.length, 0, 'not known: heard, or jumped to');
        const other = rule();
        other.say(0, 'a', 0);
        other.say(1000, 'b', 150);
        assert.equal(other.out.length, 0, 'nothing for the songs in between, nor for a place not seen reached');
        other.play(1010, 1040, 'b', 160);
        assert.equal(other.out.length, 0);
        const long = rule();
        long.say(0, 'a', 0);
        long.say(1000, 'b', 10);
        long.play(1010, 1110, 'b', 20);
        assert.deepEqual(long.out.map((l) => [l.trackId, l.startedAt]), [['b', T0 + 990000]]);
    });

    await test('spotify listens: a song the player already counted is not counted again', () => {
        const again = rule({ release: () => ({ counted: true, startedAt: T0 - 300000 }) });
        again.play(0, 400, 'a', 300, { dur: 900 });
        assert.equal(again.out.length, 0);
        const older = rule({ release: () => ({ counted: true, startedAt: T0 - 5000000 }) });
        older.play(0, 100, 'a', 0);
        assert.equal(older.out.length, 1, 'another play, long before');
        // The player's own rule lets go of that song only.
        const page = createListenRule({ onListen() {} });
        page.started('a', '');
        assert.equal(page.release('b'), null);
        assert.equal(page.current().id, 'a');
        assert.equal(page.release('a').id, 'a');
        assert.equal(page.current(), null);
    });

    const saved = { localStorage: globalThis.localStorage, document: globalThis.document };
    globalThis.document = { visibilityState: 'visible', addEventListener() {} };
    try {
        await test('spotify listens: the administrator’s songs, the ones Spotify goes on to by itself too', async () => {
            const p = await phone();
            await p.begin();
            p.host.onTrackPlayed('a', 'album:x');
            assert.equal(p.page.current(), null, 'not the player’s to count');
            await p.play(0, 190, 'a', 0);
            await p.play(202, 332, 'b', 2);
            assert.deepEqual(p.listens, [
                { trackId: 'a', ctxKey: 'album:x', startedAt: T0, msPlayed: 100000, durationMs: 200000, counted: true },
                { trackId: 'b', ctxKey: 'album:x', startedAt: T0 + 200000, msPlayed: 102000, durationMs: 200000, counted: true },
            ]);
            p.stop();
        });

        await test('spotify listens: another account, or one not known, counts nothing; nor once it is no longer the administrator', async () => {
            for (const admin of [false, null, 1]) {
                const p = await phone({ admin });
                await p.begin();
                p.host.onTrackPlayed('a', 'album:x');
                await p.play(0, 190, 'a', 0);
                assert.deepEqual(p.listens, []);
                assert.equal(p.page.current(), null, 'as before: left alone');
                p.stop();
            }
            const p = await phone();
            await p.begin();
            await p.play(0, 90, 'a', 0);
            p.account.admin = null;
            await p.play(100, 120, 'a', 100);
            p.account.admin = true;
            await p.play(130, 190, 'a', 130);
            assert.deepEqual(p.listens, [], 'what was heard before is dropped');
            p.stop();
        });

        // a (200 s) seen at 50 s, then the screen locked: b (180 s) and c (240 s) whole, d (200 s) at 30 s: 600 s later.
        const LIST = ['a', 'b', 'c', 'd'];
        const asleep = async (wake, { songs = LIST, more = {}, from = {} } = {}) => {
            const p = await phone({ songs, library: more });
            await p.begin();
            for (let s = 0; s <= 50; s += 10) await p.say(s, 'a', s, from);
            await wake(p);
            const got = p.listens.map((l) => [l.trackId, (l.startedAt - T0) / 1000]);
            p.stop();
            return got;
        };

        await test('spotify listens: the screen locked over several songs, each counted when the time gone is theirs exactly', async () => {
            assert.deepEqual(await asleep((p) => p.say(650, 'd', 30)), [['a', 0], ['b', 200], ['c', 380]], 'the song now: not half yet');
            assert.deepEqual(await asleep((p) => p.say(740, 'd', 120)), [['a', 0], ['b', 200], ['c', 380], ['d', 620]]);
            assert.deepEqual(await asleep((p) => p.say(210, 'b', 10, { dur: 180 })), [['a', 0]], 'the next song: the first one over');
            assert.deepEqual(await asleep((p) => p.say(652, 'd', 30)), [['a', 0], ['b', 202], ['c', 382]], 'a small difference (rounded lengths)');
            // The device is asked for once a wake, never while the reports come.
            await asleep(async (p) => {
                assert.equal(p.where.asked, 0);
                await p.say(650, 'd', 30);
                await p.play(660, 700, 'd', 40);
                assert.equal(p.where.asked, 1);
            });
            // Woken again and again: nothing twice.
            assert.deepEqual(await asleep(async (p) => { await p.say(210, 'b', 10, { dur: 180 }); await p.say(390, 'c', 10, { dur: 240 }); await p.say(390, 'c', 10, { dur: 240 }); await p.say(650, 'd', 30); await p.play(660, 800, 'd', 40); }),
                [['a', 0], ['b', 200], ['c', 380], ['d', 620]]);
            // Already counted before the lock.
            assert.deepEqual(await asleep(async (p) => { await p.play(60, 150, 'a', 60); await p.say(650, 'd', 30); }), [['a', 0], ['b', 200], ['c', 380]]);
            // Too short to be a listen, but its time counts in the whole.
            assert.deepEqual(await asleep((p) => p.say(250, 'd', 30), { songs: ['a', 'short', 'd'] }), [['a', 0]]);
            // A song sent as its Spotify copy: that copy's length and name.
            assert.deepEqual(await asleep((p) => p.say(430, 'd', 30), { songs: ['a', 'own', 'd'], more: { spotifyTwin: (id) => (id === 'own' ? 'twin' : null) } }), [['a', 0], ['twin', 200]]);
        });

        await test('spotify listens: the screen locked, nothing counted at the least doubt', async () => {
            const none = async (what, wake, opts) => assert.deepEqual(await asleep(wake, opts), [], what);
            await none('paused meanwhile', (p) => p.say(700, 'd', 30));
            await none('a song skipped, or cut short', (p) => p.say(470, 'd', 30));
            await none('a crossfade of several seconds', (p) => p.say(632, 'd', 30));
            await none('a jump in the song now', (p) => p.say(650, 'd', 150));
            await none('Spotify shuffles', (p) => p.say(650, 'd', 30, { shuffle: true }));
            await none('Spotify shuffled', (p) => p.say(650, 'd', 30), { from: { shuffle: true } });
            await none('a song repeats', (p) => p.say(650, 'd', 30, { repeat: 'track' }));
            await none('paused now', (p) => p.say(650, 'd', 30, { paused: true }));
            await none('paused before', async (p) => { await p.say(51, 'a', 50, { paused: true }); await p.say(651, 'd', 30); });
            await none('back in the list', async (p) => { await p.say(60, 'd', 0); await p.say(490, 'b', 10, { dur: 180 }); });
            await none('a length not known', (p) => p.say(650, 'd', 30), { songs: ['a', 'unknown', 'c', 'd'] });
            await none('a song not sent', (p) => p.say(650, 'spotify:track:7777777777777777777777', 30));
            await none('another list sent', async (p) => { await p.app.playContext('spotify:playlist:x'); await p.say(650, 'd', 30); });
            await none('another device chosen', async (p) => { await p.app.useDevice('pc-1'); await p.say(650, 'd', 30); });
            await none('no longer the administrator', async (p) => { p.account.admin = null; await p.say(650, 'd', 30); });
            await none('another device, as the Web API says it', (p) => { p.where.device = 'pc-1'; return p.say(650, 'd', 30); });
            await none('the Web API does not answer', (p) => { p.where.fails = true; return p.say(650, 'd', 30); });
            await none('the Web API says another song', (p) => { p.where.uri = URI('c'); return p.say(650, 'd', 30); });
            // The page started again by the system: what was playing is not known any more.
            const p = await phone({ songs: LIST });
            await p.say(650, 'd', 30);
            assert.deepEqual(p.listens, []);
            p.stop();
        });

        await test('spotify listens: the Web API’s reports: this phone only, and never an answer the page slept through', async () => {
            const run = async ({ device = 'phone-1', slept = 0 }) => {
                globalThis.localStorage = memoryStorage();
                globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'phone-1', name: 'iPhone de Noé' }));
                resetSpotifyPause();
                const real = Date.now;
                let shift = 0;
                Date.now = () => real() + shift;
                const at = { uri: URI('a'), pos: 50, device: 'phone-1' };
                const asked = [];
                const listens = [];
                const songs = [...LIST];
                const player = { state: () => ({ track: songs[0], ctx: { key: 'album:x' } }), queue: () => ({ now: songs[0], user: [], next: songs.slice(1) }), play() {}, pause() {}, playNext() {}, seek() {}, next() { songs.shift(); } };
                const app = createSpotifyApp({
                    library: { getTrackSync: (id) => tracks[id] || null, setSpotifyPlayable() {} }, getPlayer: () => player, wake() {},
                    kaona: { spotifyToken: async () => ({ accessToken: 'at', apiBase: 'https://api.spotify.test/v1', clientId: 'c', canPlay: true }) },
                    fetchImpl: async (href, o = {}) => {
                        if ((o.method || 'GET') !== 'GET' || !new URL(href).pathname.endsWith('/me/player')) return { ok: true, status: 204, text: async () => '' };
                        const body = JSON.stringify({ device: { id: at.device }, is_playing: true, progress_ms: at.pos * 1000, item: { uri: at.uri, duration_ms: 200000 } });
                        if (at.slept) { shift += at.slept * 1000; at.slept = 0; }
                        asked.push(at.uri);
                        return { ok: true, status: 200, text: async () => body };
                    },
                    countsListens: () => true, onListen: (l) => listens.push(l.trackId),
                });
                try {
                    app.start();
                    assert.ok(await until(() => app.ready));
                    app.onEvent('play', { trackId: 'a' });
                    assert.ok(await until(() => asked.length));
                    await new Promise((r) => setTimeout(r, 20));
                    shift = 600000;
                    Object.assign(at, { uri: URI('d'), pos: 30, device, slept });
                    const n = asked.length;
                    await app.command('shuffle', { value: false }); // a command: one look after it
                    assert.ok(await until(() => asked.length > n));
                    await new Promise((r) => setTimeout(r, 20));
                    return listens;
                } finally { app.stop(); Date.now = real; }
            };
            assert.deepEqual(await run({}), ['a', 'b', 'c']);
            assert.deepEqual(await run({ device: 'pc-1' }), [], 'moved to another device in Spotify');
            assert.deepEqual(await run({ slept: 60 }), []);
        });

        await test('spotify listens: one owner for a song the player was already following', async () => {
            const p = await phone();
            p.page.started('a', 'album:x');
            await p.begin();
            await p.play(0, 190, 'a', 0);
            assert.equal(p.page.current(), null);
            assert.equal(p.listens.length, 1);
            // Taken back on this device: the rest of it is not a second listen.
            await p.app.takeHere();
            p.app.onEvent('play', { trackId: 'a' });
            p.host.onTrackPlayed('a', 'album:x');
            assert.equal(p.page.current(), null);
            p.app.onEvent('play', { trackId: 'own' });
            p.host.onTrackPlayed('own', 'album:x');
            assert.equal(p.page.current().id, 'own', 'the next song is the player’s');
            p.stop();
        });

        await test('spotify listens: a song sent as its Spotify copy is a listen of that copy; an unknown song and a chosen device, none', async () => {
            const p = await phone({ songs: ['a', 'own'], library: { spotifyTwin: (id) => (id === 'own' ? 'twin' : null) } });
            await p.begin();
            await p.say(0, 'a', 0);
            await p.play(10, 130, 'twin', 0);
            assert.deepEqual(p.listens.map((l) => l.trackId), ['twin']);
            await p.play(140, 300, 'spotify:track:dddddddddddddddddddddd', 0);
            assert.equal(p.listens.length, 1);
            p.stop();
            const q = await phone();
            await q.app.useDevice('pc-1');
            await q.begin();
            await q.play(0, 190, 'a', 0);
            assert.deepEqual(q.listens, []);
            q.stop();
        });
    } finally {
        globalThis.localStorage = saved.localStorage;
        globalThis.document = saved.document;
    }

    await test('spotify listens: app.js counts for kaona-api’s administrator, not for the value the device keeps for the playback', () => {
        const src = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
        assert.match(src, /countsListens: \(\) => typeof kaona\.isAdmin === 'function' && kaona\.isAdmin\(\) === true,/);
        assert.match(src, /onListen: \(listen\) => library\.logPlay\(listen\)/, 'the same way as any listen');
        assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /^ {8}listenRule,\r?$/m);
    });
}
