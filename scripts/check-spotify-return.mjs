// Spotify linked again, or late to answer: the songs kept from the row of before play under the row of today
// (library.js liveRow), the engine asks again when the status could not be read (spotify-engine.js), YouTube comes
// last, a string of songs without a source goes by at a pace that « Pause » stops (fallback.js), and a silent clock is
// made only for the song set to play (silent-clock.js). Invented answers, no network. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createSpotify } from '../src/sources/spotify.js';
import { createSpotifyEngine } from '../src/app/spotify-engine.js';
import { createPortableKeys } from '../src/app/portable-keys.js';
import { createFallback } from '../src/app/fallback.js';
import { CLOCK_PREFIX, clockOf, clockRef } from '../src/app/silent-clock.js';
import { attachStreamElement } from '../src/hosts/stream-element.js';
import { watchAhead } from '../src/app/dom.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await ok()) return true; await wait(10); } return false; };
const json = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });

const T = (n) => String(n).padStart(22, 'A');
const song = (n) => ({
    type: 'track', id: T(n), name: 'Titre ' + n, duration_ms: 200000, artists: [{ name: 'Artiste ' + n }],
    album: { id: T('al' + n), name: 'Album', images: [{ url: 'https://covers.example/' + n }], artists: [{ name: 'Artiste ' + n }] },
    external_urls: { spotify: 'https://open.spotify.com/track/' + T(n) },
});

// A device with its account and an invented Spotify: three liked songs and a playlist of two.
async function device({ storage = memoryStorage(), strict = false } = {}) {
    const writes = [];
    const fetchImpl = async (url, init = {}) => {
        const p = new URL(url).pathname.replace('/v1', '');
        const method = init.method || 'GET';
        if (method !== 'GET') { writes.push(`${method} ${p}`); return json(204); }
        if (p === '/me') return json(200, { id: 'essai' });
        if (p === '/me/playlists') return json(200, { items: [{ id: 'P1', name: 'La mienne', owner: { id: 'essai' }, items: { total: 2 }, snapshot_id: 's' }], next: null, total: 1 });
        if (p === '/me/tracks') return json(200, { items: [1, 2, 3].map((n) => ({ added_at: '2026-01-0' + n, track: song(n) })), next: null, total: 3 });
        if (p === '/playlists/P1/items') return json(200, { items: [4, 5].map((n) => ({ added_at: '2026-01-01', item: song(n) })), next: null, total: 2 });
        return json(404, {});
    };
    const db = createLocalDb({ storage, storageKey: 'kaona:spotify-return' });
    const kaona = createKaonaClient({ db });
    await kaona.load();
    Object.assign(kaona, {
        isSignedIn: () => true, listPlaylists: undefined,
        spotifyStatus: async () => ({ configured: true, linked: true, canPlay: true, user: { id: 'essai', username: 'essai', permalinkUrl: 'https://open.spotify.com/user/essai' } }),
        spotifyUnlink: async () => {}, spotifyToken: async () => ({ accessToken: 'jeton-invente', apiBase: 'https://spotify.example/v1' }),
        forgetSource: async () => {}, putSource: async () => {}, listSources: async () => [],
    });
    const library = createLibrary({ db, platform: { kind: 'tauri', os: 'linux', canScanFolders: false, fileUrl: (p) => p, fetchImpl }, kaona });
    if (strict) library.setSpotifyStrict(() => true);
    await library.load();
    library.setSpotifyPlayable(() => true, { webApi: true });
    return { db, kaona, library, writes, storage };
}
const uriOf = (library, id) => { const d = library.playerTrackSync(id); return d && d.spotify && d.spotify.uri; };

export async function spotifyReturnTests(run) {
    const test = async (name, fn) => {
        const { warn, info } = console;
        console.warn = () => {}; console.info = () => {};
        try { await run(name, fn); } finally { console.warn = warn; console.info = info; }
    };

    await test('spotify linked again: what was kept plays by its real id, hearts and names included, and nothing is written back', async () => {
        const d = await device();
        const { library } = d;
        await library.addService('spotify');
        const before = library.spotifyServer.id;
        assert.ok(await until(() => library.serverPlaylists().some((p) => p.title === 'La mienne')));
        await library.copyServerPlaylist(library.serverPlaylists().find((p) => p.title === 'La mienne').id, { title: 'Copie' });
        const copy = library.playlists.find((p) => p.title === 'Copie');
        const inCopy = (await library.playlistTracks(copy.id))[0].id;
        const loved = (await library.likedEverywhere())[0].id;
        library.toggleLike(inCopy);
        const name = library.portableRef(inCopy);
        assert.match(name, /^src:/);
        assert.equal(uriOf(library, inCopy), 'spotify:track:' + T(4));
        assert.ok(await until(() => d.writes.length === 1), 'the heart goes to Spotify, once');
        d.writes.length = 0;

        await library.unlinkService('spotify');
        for (const id of [inCopy, loved]) assert.ok(!/undefined/.test(String(uriOf(library, id))), 'while it is gone: never a song without its id');
        await library.addService('spotify');
        const after = library.spotifyServer.id;
        assert.notEqual(after, before, 'the row is a new one');
        assert.equal(uriOf(library, inCopy), 'spotify:track:' + T(4), 'a playlist of the device');
        assert.match(uriOf(library, loved), /^spotify:track:A+[123]$/, 'the list still on show');
        assert.equal(library.playerTrackSync(inCopy).id, inCopy, 'under the id the list has');
        assert.ok(library.playerTrackSync(inCopy).cover, 'with its cover');
        assert.equal(library.isLiked(inCopy), true);
        assert.equal(library.isLiked(`sub:${after}:${T(4)}`), true, 'the same song from the new row has its heart');
        assert.equal(library.portableRef(inCopy), name, 'the same name for the account');
        const keys = createPortableKeys(library);
        assert.equal(keys.keyOf(inCopy), name);
        assert.equal(keys.hereOf(inCopy), `sub:${after}:${T(4)}`, 'an old id read from the account finds the song here');
        assert.equal((await library.playlistTracks(copy.id)).length, 2);

        // The next start knows it too.
        await wait(600);
        assert.deepEqual(d.writes, [], 'nothing more sent to Spotify');
        const again = await device({ storage: d.storage });
        await again.library.playlistTracks(copy.id);
        assert.equal(uriOf(again.library, inCopy), 'spotify:track:' + T(4));
        const all = await again.library.likedEverywhere();
        assert.ok(all.length >= 3);
        for (const t of all) assert.match(String(uriOf(again.library, t.id)), /^spotify:track:[A-Za-z0-9]{22}$/, '« Titres likés » after the restart');
    });

    await test('spotify linked again under a strict account: what was erased stays erased, former rows too', async () => {
        const d = await device({ strict: true });
        await d.library.addService('spotify');
        const id = `sub:${d.library.spotifyServer.id}:${T(1)}`;
        await d.library.likedEverywhere();
        await d.library.unlinkService('spotify');
        await wait(600);
        assert.deepEqual(await d.db.settings.get('sources:gone-rows', {}), {}, 'no trace of the row');
        assert.equal(d.library.getTrackSync(id), null);
    });

    await test('spotify late to answer: asked again by itself, the song waits for it, and « not linked » is not asked again', async () => {
        const client = createSpotify({ getToken: async () => ({ accessToken: 'jeton-invente', apiBase: 'https://spotify.example/v1' }), fetchImpl: async () => json(200, { devices: [{ id: 'pc', name: 'PC', type: 'Computer', is_active: true }] }) });
        let coming = null;
        let answer = null;
        let asked = 0;
        const make = () => createSpotifyEngine({
            library: { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {}, setSpotifyComing: (c) => { coming = c; } },
            kaona: { isSignedIn: () => true, spotifyStatus: async () => { asked++; if (!answer) throw new Error('down'); return answer; } },
            platform: { kind: 'tauri', os: 'linux', mobile: false }, retryMs: [40, 40], comingMs: 1500, pollMs: 1e6,
        });
        const engine = make();
        try {
            await engine.start();
            assert.equal(engine.ready, false);
            assert.equal(coming.pending(), true);
            const waiting = coming.wait().then(() => engine.ready);
            answer = { linked: true, canPlay: true, canStream: false };
            assert.equal(await waiting, true, 'the song that waited is told as soon as Spotify is there');
            assert.equal(coming.pending(), false);
        } finally { engine.stop(); }
        asked = 0;
        answer = { linked: false, canPlay: false };
        const other = make();
        try {
            await other.start();
            assert.equal(coming.pending(), false, 'nothing to wait for');
            await wait(150);
            assert.equal(asked, 1);
        } finally { other.stop(); }
    });

    await test('spotify refuses a request: its status and its own words go with the error', async () => {
        const client = createSpotify({ getToken: async () => ({ accessToken: 'jeton-invente', apiBase: 'https://spotify.example/v1' }), fetchImpl: async () => json(400, { error: { status: 400, message: 'Unsupported context uri' } }) });
        await assert.rejects(client.play({ uris: ['spotify:track:x'], deviceId: 'pc' }), (e) => e.status === 400 && e.said === 'Unsupported context uri' && /400/.test(e.message));
    });

    await test('fallback: a video picked by itself gives way to a real source found later, else plays and is left alone a week', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:yt-last' });
        const local = (id, extra = {}) => ({ id: 'local:' + id, path: `/m/${id}.mp3`, folder: '/m', title: 'Nulle part', artist: 'Fantôme', album: 'Disque', durationMs: 210000, ...extra });
        await db.tracks.upsertMany([local('bloque', { access: 'blocked' })]);
        const video = { id: 'yt:ccccccccccc', source: 'youtube', videoId: 'ccccccccccc', title: 'Nulle part', artist: 'Fantôme', durationMs: 210000 };
        const picked = (more = {}) => db.settings.set('kaona:alternatives', { 'local:bloque': { id: video.id, auto: true, snapshot: video, ...more } });
        const open = async () => {
            const kaona = createKaonaClient({ db });
            await kaona.load();
            const library = createLibrary({ db, kaona, platform: { kind: 'test', canScanFolders: false, fileUrl: (p) => 'file://' + p, fetchImpl: async () => json(404, {}) } });
            await library.load();
            await library.setYoutube({ enabled: true });
            return library;
        };
        await picked();
        let library = await open();
        assert.equal(library.playerTrackSync('local:bloque').streamUrl, '', 'the other sources first');
        assert.equal((await library.resolveFallback('local:bloque')).id, video.id, 'nowhere else: the video');
        assert.equal(library.playerTrackSync('local:bloque').youtube.videoId, 'ccccccccccc');
        await until(async () => (await db.settings.get('kaona:alternatives'))['local:bloque'].checked);
        library = await open();
        assert.ok(library.playerTrackSync('local:bloque').streamUrl, 'asked lately: at once');

        // His own pick is his.
        await picked({ auto: false });
        library = await open();
        assert.ok(library.playerTrackSync('local:bloque').streamUrl);

        await db.tracks.upsertMany([local('copie', { title: 'Nulle part' })]);
        await picked({ checked: Date.now() - 8 * 24 * 3600e3 });
        library = await open();
        assert.equal((await library.resolveFallback('local:bloque')).id, 'local:copie');
        assert.equal(library.playerTrackSync('local:bloque').streamUrl, 'file:///m/copie.mp3');
    });

    // A player whose songs have no source at all.
    function emptyPlayer() {
        const p = { at: 0, nexts: 0, pauses: 0, state: () => ({ track: 'x:' + p.at }), queue: () => ({ queue: ['x:' + (p.at + 1)] }), pause: () => { p.pauses++; }, next: () => { p.nexts++; p.at++; } };
        return p;
    }
    const nowhere = { markFailed() {}, getTrackSync: () => null, playerTrackSync: () => null, resolveFallback: async () => null };

    await test('fallback: a string of songs without a source goes by at a pace, « Pause » ends it, and it stops by itself', async () => {
        const p = emptyPlayer();
        const fallback = createFallback({ library: nowhere, toast: () => {}, getPlayer: () => p, skipMs: 30 });
        const fail = () => fallback.onError({ trackId: 'x:' + p.at, reason: 'no-source' });
        fallback.onEvent('play');
        await fail(); await fail();
        assert.equal(p.nexts, 2, 'the first two at once');
        await fail();
        assert.equal(p.nexts, 2, 'then a breath');
        assert.ok(await until(() => p.nexts === 3));
        await fail();
        fallback.onEvent('pause');
        await wait(80);
        assert.equal(p.nexts, 3, 'paused: it goes no further');

        // The time shown is still the one of the song before: it does not start the count again.
        fallback.onEvent('play');
        for (let i = 0; i < 20 && !p.pauses; i++) {
            fallback.onState({ track: 'x:' + p.at, playing: true, unavailable: true, time: 42 });
            const n = p.nexts;
            await fail();
            await until(() => p.nexts > n || p.pauses);
        }
        assert.equal(p.pauses, 1, 'stopped by itself');
        assert.ok(p.nexts <= 16);
    });

    await test('fallback: a Spotify song asked for while Spotify starts waits for it instead of leaving for another source', async () => {
        const done = [];
        const p = { state: () => ({ track: 'sub:sp:a' }), queue: () => ({ queue: [] }), pause() {}, next: () => done.push('next'), loadTrack: () => done.push('load'), play: () => done.push('play') };
        const library = { ...nowhere, spotifySoon: async () => true, resolveFallback: async () => { done.push('search'); return null; } };
        const fallback = createFallback({ library, toast: () => {}, getPlayer: () => new Proxy(p, { get: (o, k) => (k in o ? o[k] : () => done.push(String(k))) }) });
        fallback.onEvent('play');
        await fallback.onError({ trackId: 'sub:sp:a', reason: 'no-source' });
        assert.ok(done.includes('playNext') && !done.includes('search'), 'played again from Spotify: ' + done.join());
    });

    await test('silent clock: a list carries references, the clock is made for the song set to play', async () => {
        const d = await device();
        await d.library.addService('spotify');
        await d.library.likedEverywhere();
        const make = URL.createObjectURL;
        let made = 0;
        URL.createObjectURL = (b) => { made++; return make.call(URL, b); };
        try {
            const ref = d.library.playerTrackSync(`sub:${d.library.spotifyServer.id}:${T(1)}`).streamUrl;
            assert.equal(ref, CLOCK_PREFIX + 200);
            assert.equal(clockRef(0), CLOCK_PREFIX + 1);
            assert.equal(made, 0, 'nothing made for a song of a list');
            assert.equal(clockOf('https://media.example/a.mp3'), 'https://media.example/a.mp3');
            const set = [];
            class El { get src() { return set.at(-1) || ''; } set src(v) { set.push(v); } load() {} pause() {} play() { return Promise.resolve(); } getAttribute() { return this.src; } removeAttribute() {} addEventListener() {} canPlayType() { return ''; } }
            const el = new El();
            attachStreamElement(el, { resolve: async () => null });
            el.src = ref;
            assert.match(set.at(-1), /^blob:/);
            assert.equal(made, 1);
            el.src = 'https://media.example/a.mp3';
            assert.equal(set.at(-1), 'https://media.example/a.mp3');
        } finally { URL.createObjectURL = make; }
    });

    await test('covers ahead: the frame the page scrolls in is watched too where the browser needs it, each row once', () => {
        const had = { IO: globalThis.IntersectionObserver, doc: globalThis.document };
        const all = [];
        class IO { constructor(fn, o) { this.fn = fn; this.o = o; this.on = new Set(); all.push(this); } observe(e) { this.on.add(e); } unobserve(e) { this.on.delete(e); } }
        const frame = {};
        try {
            globalThis.IntersectionObserver = IO;
            globalThis.document = { querySelector: (s) => (s === '.kaona__main' ? frame : null) };
            const seen = [];
            const w = watchAhead((e) => seen.push(e), '1600px 0px');
            assert.equal(all.length, 2);
            assert.equal(all[1].o.root, frame);
            const row = {};
            w.observe(row);
            all[1].fn([{ isIntersecting: true, target: row }]);
            assert.deepEqual(seen, [row]);
            assert.ok(all.every((x) => !x.on.size), 'no longer watched');
            all.length = 0;
            IO.prototype.scrollMargin = '';
            watchAhead(() => {}, '10px');
            assert.equal(all.length, 1, 'the browser knows the margin of a frame');
            assert.equal(all[0].o.scrollMargin, '10px');
        } finally { globalThis.IntersectionObserver = had.IO; globalThis.document = had.doc; }
    });
}
