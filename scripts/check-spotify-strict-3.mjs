// Strict Spotify, third lot: Home's « récents » (recent-contexts.js), Kaona Connect (connect.js) and « Écouter
// ensemble » (together.js). For an account that is not the administrator, a song Spotify plays is neither kept in
// the recents nor sent with the settings, and neither the account's devices nor the guests are told its name. The
// administrator (rule off) gets exactly what he had. No network. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createRecentContexts } from '../src/app/recent-contexts.js';
import { createSettingsSync } from '../src/app/settings-sync.js';
import { createConnect } from '../src/app/connect.js';
import { createTogether } from '../src/app/together.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const KEY = 'home:recent';
const SPOTIFY_COVER = 'https://i.scdn.co/image/0123456789abcdef';
const HOME_COVER = 'https://media.example/c.jpg';

// A device with a Spotify source and a music server, its account, and the settings' sync between them.
async function device({ account = {} } = {}) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:strict-recents' });
    await db.servers.add({ id: 'spx', kind: 'spotify', name: 'Spotify', url: 'https://open.spotify.com', username: 'essai', token: '', salt: '' });
    await db.servers.add({ id: 'srv', kind: 'subsonic', name: 'Maison', url: 'https://media.example', username: 'essai', token: 't', salt: 's' });
    const none = { ok: true, status: 200, headers: new Map(), json: async () => ({ items: [], total: 0 }), text: async () => '{}' };
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: async () => none };
    const sent = [];
    const kaona = {
        isSignedIn: () => true, me: () => ({ id: 'acc-1' }), features: () => ({}), on: () => () => {},
        listSources: async () => [], syncSources: async () => ({}), spotifyToken: async () => ({ accessToken: 'jeton-invente', expiresAt: Date.now() + 3600e3 }),
        getSettings: async () => ({ values: structuredClone(account) }),
        putSettings: async ({ values }) => { sent.push(structuredClone(values)); Object.assign(account, structuredClone(values)); },
    };
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    let recent = null;
    const sync = createSettingsSync({ db, kaona, onApplied: (keys) => { if (keys.includes(KEY) && recent && recent.leaveSpotify) return recent.leaveSpotify(); } });
    const [spotify] = library.adoptSongs('spx', [{ id: 'a', title: 'Brume', artist: 'Lumière Test', album: 'Aurore', duration: 200, service: 'spotify' }]);
    const [own] = library.adoptSongs('srv', [{ id: 'b', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', duration: 200 }]);
    recent = createRecentContexts({ library, db });
    const state = (id, key, cover) => ({ track: id, trackData: { ...library.getTrackSync(id), cover }, playing: true, ctx: { key, title: 'Contexte' } });
    return {
        db, library, recent, sync, sent, account, spotify, own, state,
        kept: () => db.settings.get(KEY, []),
        sentRecents: () => sent.filter((v) => v[KEY]).map((v) => v[KEY].v),
    };
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const bare = (list) => list.map(({ at, ...e }) => e);

export async function spotifyStrict3Tests(test) {
    await test('strict spotify 3: a Spotify song leaves nothing in Home’s « récents », on the device nor on the account', async () => {
        const d = await device();
        d.library.setSpotifyStrict(() => true);
        try {
            assert.equal(d.library.getTrackSync(d.spotify).service, 'spotify');
            const pl = await d.library.createPlaylist('Ma playlist');
            for (const key of ['search:x', 'album:album:sub:spx:al1', 'playlist:splaylist:spx:pl1', 'mix:daily', 'mix:liked', 'playlist:' + pl.id]) await d.recent.note(d.state(d.spotify, key, SPOTIFY_COVER));
            await d.sync.sync();
            assert.deepEqual(await d.kept(), [], 'nothing kept, whatever it was started from');
            assert.deepEqual(d.sentRecents().flat(), [], 'nothing sent');
            // The player's own copy of the song may not say its service: the library's does.
            const st = d.state(d.spotify, 'search:x', SPOTIFY_COVER);
            delete st.trackData.service;
            await d.recent.note(st);
            assert.deepEqual(await d.kept(), []);
            // The next song of the same mix, from another source: the mix is noted then.
            await d.recent.note(d.state(d.own, 'mix:daily', HOME_COVER));
            await d.recent.note(d.state(d.own, 'search:x', HOME_COVER));
            await d.sync.sync();
            assert.deepEqual((await d.kept()).map((e) => [e.kind, e.cover]), [['track', HOME_COVER], ['mix', HOME_COVER]], 'the other sources, as ever');
            assert.deepEqual(d.sentRecents().at(-1), await d.kept());
        } finally { d.library.setSpotifyStrict(null); }
    });

    await test('strict spotify 3: a playlist of Spotify never enters the « récents », even from a song of another source', async () => {
        const d = await device();
        const pl = { id: 'splaylist:spx:pl1', serverId: 'spx', subId: 'pl1', title: 'Soirée', service: 'spotify' };
        d.library.serverPlaylistById = (id) => (id === pl.id ? pl : null);
        try {
            d.library.setSpotifyStrict(() => true);
            await d.recent.note(d.state(d.own, 'playlist:' + pl.id, HOME_COVER));
            assert.deepEqual((await d.kept()).map((e) => [e.kind, e.title]), [['track', 'Lever']], 'the song itself, as before');
            d.library.setSpotifyStrict(() => false);
            await d.recent.note(d.state(d.own, 'playlist:' + pl.id, HOME_COVER));
            assert.deepEqual((await d.kept()).map((e) => [e.kind, e.title]), [['server-playlist', 'Soirée'], ['track', 'Lever']], 'the administrator');
            d.library.setSpotifyStrict(() => true);
            assert.equal(await d.recent.leaveSpotify(), true, 'and what was kept of it goes');
            assert.deepEqual((await d.kept()).map((e) => e.kind), ['track']);
        } finally { d.library.setSpotifyStrict(null); }
    });

    await test('strict spotify 3: the administrator’s « récents » are kept and sent as before', async () => {
        const d = await device();
        d.library.setSpotifyStrict(() => false);
        try {
            const ref = d.library.portableRef(d.spotify);
            await d.recent.note(d.state(d.spotify, 'search:x', SPOTIFY_COVER));
            await d.recent.note(d.state(d.spotify, 'mix:daily', SPOTIFY_COVER));
            const wanted = [
                { kind: 'mix', ref: 'mix:daily', title: 'Contexte', sub: 'Mix', cover: SPOTIFY_COVER },
                { kind: 'track', ref, title: 'Brume', sub: 'Lumière Test', cover: SPOTIFY_COVER },
            ];
            assert.deepEqual(bare(await d.kept()), wanted);
            const before = await d.kept();
            if (d.recent.leaveSpotify) assert.equal(await d.recent.leaveSpotify(), false, 'nothing to do for him');
            assert.deepEqual(await d.kept(), before);
            assert.deepEqual(await d.recent.list(), before);
            await d.sync.sync();
            assert.deepEqual(d.sentRecents().at(-1), before);
        } finally { d.library.setSpotifyStrict(null); }
    });

    await test('strict spotify 3: what the « récents » held of Spotify goes once the account is known, and what another device sends', async () => {
        const d = await device();
        let strict = false;
        d.library.setSpotifyStrict(() => strict);
        try {
            const ref = d.library.portableRef(d.spotify);
            const own = d.library.portableRef(d.own);
            const old = [
                { kind: 'track', ref, title: 'Brume', sub: 'Lumière Test', cover: '', at: 9 },
                { kind: 'mix', ref: 'mix:daily', title: 'Mix du jour', sub: 'Mix', cover: SPOTIFY_COVER, at: 8 },
                { kind: 'album', ref: 'src:elsewhere:al9', title: 'Aurore', sub: 'Lumière Test', cover: SPOTIFY_COVER, at: 7 },
                { kind: 'playlist', ref: 'sp_0123456789', title: 'Copie', sub: 'Playlist', cover: '', at: 6 },
                { kind: 'track', ref: own, title: 'Lever', sub: 'Lumière Test', cover: HOME_COVER, at: 5 },
            ];
            const left = [{ ...old[1], cover: '' }, old[4]];
            await d.db.settings.set(KEY, old);
            await d.recent.cleaned;
            assert.deepEqual(await d.recent.list(), old, 'the account not known yet: as it is');
            strict = true;
            assert.deepEqual(await d.recent.list(), left, 'known: not shown any more');
            assert.equal(await d.recent.leaveSpotify(), true);
            assert.deepEqual(await d.kept(), left, 'nor kept');
            assert.equal(await d.recent.leaveSpotify(), false, 'once is enough');
            await d.sync.sync();
            assert.deepEqual(d.account[KEY].v, left, 'and the account’s copy is replaced');

            // An older version of the app, on another device, sends one again.
            d.account[KEY] = { v: old, at: Date.now() + 1000 };
            await d.sync.sync();
            await settle();
            assert.deepEqual(await d.kept(), left);
            assert.match(read('src/main.js'), /keys\.includes\('home:recent'\)[^\n]*app\.recent\.leaveSpotify\(\)/);
            assert.match(read('src/app/app.js'), /recent\.leaveSpotify\(\)/);
        } finally { d.library.setSpotifyStrict(null); }
    });

    await test('strict spotify 3: Kaona Connect tells the other devices neither the Spotify song playing nor those that follow', async () => {
        const songs = {
            'sub:spx:a': { id: 'sub:spx:a', title: 'Brume', artist: 'Lumière Test', album: 'Aurore', cover: SPOTIFY_COVER, service: 'spotify' },
            'sub:srv:b': { id: 'sub:srv:b', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', cover: HOME_COVER },
        };
        const make = () => {
            const told = [];
            const orders = [];
            let track = 'sub:spx:a';
            let next = ['sub:srv:b'];
            const player = { state: () => ({ track, trackData: songs[track], playing: true, volume: 0.5, duration: 200, time: 3, shuffle: true, repeat: 'all', ctx: { title: 'Contexte' } }), time: () => 3, queue: () => ({ queue: [], next }), pause() {}, play: async () => {}, on: () => () => {} };
            const library = { deviceId: 'kaona-essai', portableRef: (id) => 'src:' + id.slice(4), idFromRef: () => null, getTrackSync: (id) => songs[id] || null, isLiked: () => true };
            const kaona = { isSignedIn: () => true, connectPresence: async (id, b) => { told.push(structuredClone(b.state)); }, connectCommand: async (c) => { orders.push(c); } };
            const connect = createConnect({ getPlayer: () => player, library, kaona, deviceName: 'essai' });
            return { told, orders, connect, play: (id, after) => { track = id; next = after; } };
        };
        const library = (await device()).library;
        try {
            library.setSpotifyStrict(() => true);
            const s = make();
            await s.connect.publish();
            assert.deepEqual(s.told.at(-1), { playing: true, volume: 0.5, shuffle: true, repeat: 'all' }, 'it plays, and nothing of what');
            await assert.rejects(s.connect.handOver({ id: 'autre', name: 'autre' }), /Spotify/);
            assert.deepEqual(s.orders, [], 'nor sent to another device');
            s.play('sub:srv:b', ['sub:spx:a', 'sub:srv:b']);
            await s.connect.publish();
            const st = s.told.at(-1);
            assert.deepEqual([st.track.title, st.refs, st.upNext.map((x) => x.title)], ['Lever', ['src:srv:b'], ['Lever']], 'another song, without the Spotify ones of its queue');
            await s.connect.handOver({ id: 'autre', name: 'autre' });
            assert.deepEqual(s.orders.at(-1).args.refs, ['src:srv:b']);

            library.setSpotifyStrict(() => false);
            const a = make();
            await a.connect.publish();
            assert.deepEqual(a.told.at(-1), {
                playing: true, positionMs: 3000, durationMs: 200000, volume: 0.5, shuffle: true, repeat: 'all',
                track: { ref: 'src:spx:a', title: 'Brume', artist: 'Lumière Test', album: 'Aurore', cover: SPOTIFY_COVER },
                ctxTitle: 'Contexte', liked: true,
                upNext: [{ ref: 'src:srv:b', title: 'Lever', artist: 'Lumière Test', cover: HOME_COVER }],
                refs: ['src:spx:a', 'src:srv:b'],
            }, 'the administrator, as before');
            await a.connect.handOver({ id: 'autre', name: 'autre' });
            assert.deepEqual(a.orders.at(-1).args, { refs: ['src:spx:a', 'src:srv:b'], index: 0, positionMs: 3000, ctxTitle: 'Contexte' });
            for (const lg of ['app', 'ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh']) assert.match(read(`src/app/strings/${lg}.js`), /connect\.spotifyStays/, lg);
        } finally { library.setSpotifyStrict(null); }
    });

    await test('strict spotify 3: « Écouter ensemble » pauses the guests on a Spotify song without naming it', async () => {
        const ITEM = 'a'.repeat(32);
        const songs = {
            own: { id: 'own', source: 'sub', serverId: 'jf', subId: ITEM, title: 'Lever', artist: 'Lumière Test', album: 'Aurore' },
            spotify: { id: 'spotify', source: 'sub', serverId: 'spx', subId: 'a', service: 'spotify', title: 'Brume', artist: 'Lumière Test', album: 'Aurore' },
        };
        const { library: rule } = await device();
        const run = async (strict) => {
            rule.setSpotifyStrict(() => strict);
            const states = [];
            let track = 'own';
            const listeners = [];
            const player = { state: () => ({ track, trackData: songs[track], playing: true, duration: 200, time: 3 }), time: () => 3, queue: () => ({ queue: [], next: [] }), on: (f) => { listeners.push(f); return () => {}; }, pause() {} };
            const kaona = { baseUrl: 'https://kaona-api.example', isSignedIn: () => true, togetherOpen: async () => ({ roomId: 'salle-essai-0123456789', guestToken: 'jeton-invente' }), togetherShare: async () => ({}), togetherClose: async () => ({}), togetherState: async (id, s) => { states.push(s); return { count: 0 }; } };
            const library = { getTrackSync: (id) => songs[id] || null, serverById: (id) => ({ id, kind: id === 'jf' ? 'jellyfin' : 'spotify' }), clientOf: () => ({ token: 'jeton-invente', serverId: async () => 'jf-essai' }) };
            const tg = createTogether({ library, kaona, platform: { kind: 'tauri', mobile: false, os: 'windows' }, getPlayer: () => player, nasId: 'jf-essai' });
            await tg.start();
            track = 'spotify';
            for (const f of listeners) f();
            await settle();
            await tg.stop();
            return states;
        };
        try {
            const told = await run(true);
            assert.equal(told[0].title, 'Lever');
            assert.deepEqual(told.at(-1), { itemId: null, title: '', artist: '', album: '', durationMs: 0, positionMs: 0, playing: true }, 'no song shared: the guests pause');
            assert.deepEqual((await run(false)).at(-1), { itemId: null, title: 'Brume', artist: 'Lumière Test', album: 'Aurore', durationMs: 200000, positionMs: 3000, playing: true }, 'the administrator, as before');
        } finally { rule.setSpotifyStrict(null); }
    });
}
