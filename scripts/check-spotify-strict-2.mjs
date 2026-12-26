// Strict Spotify, second lot (src/app/spotify-strict.js): for an account that is not the administrator, a Spotify
// song is played by Spotify and by nothing else around it: never merged in a search, no lyrics lookup, never a seed
// for a recommendation, not counted, sent, scrobbled, handed to Siri or the widgets, no effect on it. The
// administrator (rule off) gets exactly what he had. No network. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setStrictRule, strictOn, strictTrack, withoutStrict, strictPlaying, strictPlayingNow, onStrictPlaying, watchStrictPlayback } from '../src/app/spotify-strict.js';
import { mergeVersions, isSpotifyResult } from '../src/app/search-merge.js';
import { createLibrary } from '../src/app/library.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createRecommender, createAutoplay } from '../src/app/recommend.js';
import { createRadio } from '../src/app/radio.js';
import { createIosBridge } from '../src/app/ios-bridge.js';
import { createDesktopFx } from '../src/app/desktop-fx.js';
import { createNativeFx } from '../src/app/native-fx.js';
import { createAudioBus } from '../src/app/audio-bus.js';
import { createGapless } from '../src/app/gapless.js';
import { createResume } from '../src/app/resume.js';
import { createFeedback, mergeFeedback, FEEDBACK_KEY } from '../src/app/feedback.js';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const sp = (id, title, artist, extra = {}) => ({ id, title, artist, service: 'spotify', durationMs: 200000, ...extra });
const loc = (id, title, artist, extra = {}) => ({ id, title, artist, source: 'local', durationMs: 200000, ...extra });
const rule = (on) => setStrictRule(on === null ? null : () => on);

export async function spotifyStrict2Tests(test) {
    await test('strict spotify 2: the gate follows the one rule, never strict when unset, a Spotify song only', () => {
        rule(null);
        assert.equal(strictOn(), false);
        assert.equal(strictTrack(sp('a', 'T', 'A')), false, 'no rule: not strict');
        let on = false;
        setStrictRule(() => on);
        assert.equal(strictTrack(sp('a', 'T', 'A')), false, 'the administrator');
        on = true;
        assert.equal(strictTrack(sp('a', 'T', 'A')), true);
        assert.equal(strictTrack(loc('b', 'T', 'A')), false, 'another source is not touched');
        assert.equal(strictTrack(null), false);
        assert.deepEqual(withoutStrict([sp('a', 'T', 'A'), loc('b', 'T', 'A')]).map((t) => t.id), ['b']);
        on = false;
        assert.equal(withoutStrict([sp('a', 'T', 'A'), loc('b', 'T', 'A')]).length, 2, 'the administrator: the list as it is');
        setStrictRule(() => { throw new Error('boom'); });
        assert.equal(strictOn(), false, 'a rule that fails is not strict');
        rule(null);
    });

    await test('strict spotify 2: following what plays (the effects and the equalizer grey on the flips only)', () => {
        let td = loc('b', 'T', 'A');
        const subs = [];
        const player = { state: () => ({ trackData: td }), on: (fn) => subs.push(fn) };
        const flips = [];
        const off = onStrictPlaying((b) => flips.push(b));
        rule(true);
        watchStrictPlayback(player);
        assert.equal(strictPlayingNow(), false);
        td = sp('a', 'T', 'A');
        subs.forEach((f) => f());
        subs.forEach((f) => f());
        assert.equal(strictPlayingNow(), true);
        assert.equal(strictPlaying(player), true);
        td = loc('b', 'T', 'A');
        subs.forEach((f) => f());
        assert.deepEqual(flips, [true, false], 'told once per change');
        rule(false);
        td = sp('a', 'T', 'A');
        subs.forEach((f) => f());
        assert.equal(strictPlayingNow(), false, 'the administrator: never');
        off();
        rule(null);
    });

    await test('strict spotify 2: search, a Spotify song is never one row with another source’s', () => {
        const kindOf = (t) => (t.service === 'spotify' ? 'spotify' : 'local');
        const found = [loc('l1', 'Lever', 'Lumière Test'), sp('s1', 'Lever', 'Lumière Test'), sp('s2', 'Lever (Remastered 2011)', 'Lumière Test'), loc('l2', 'Brume', 'Lumière Test')];
        const admin = mergeVersions(found, kindOf);
        assert.equal(admin.length, 2, 'the administrator: one row per song, as before');
        assert.deepEqual(admin[0].alsoOn, ['local']);
        const strict = mergeVersions(found, kindOf, { strict: true });
        assert.deepEqual(strict.map((t) => t.id), ['l1', 's1', 's2', 'l2'], 'every Spotify song on its own row, in order');
        assert.ok(strict.every((t) => !t.alsoOn), 'no mark of another source');
        assert.deepEqual(mergeVersions([loc('l1', 'A', 'X'), loc('l9', 'A', 'X')], kindOf, { strict: true }).length, 1, 'the others merge as ever');
        assert.equal(mergeVersions([sp('s1', 'A', 'X'), sp('s1', 'A', 'X')], kindOf, { strict: true }).length, 1, 'the same Spotify song twice: once');
        assert.equal(isSpotifyResult(sp('s', 'A', 'X')), true);
        assert.equal(isSpotifyResult(loc('l', 'A', 'X')), false);
        const views = read('src/app/views.js');
        assert.match(views, /mergeVersions\(r\.tracks, \(x\) => sourceKind\(x, library\), \{ strict: strictSearch\(\) \}\)/, 'his songs');
        assert.match(views, /\[\.\.\.r\.tracks, \.\.\.webTracks\], \(x\) => sourceKind\(x, library\), \{ strict: strictSearch\(\) \}/, 'the ranking pool');
        assert.match(views, /if \(strictSearch\(\) && isSpotifyResult\(s\)\) continue;/, 'the mixed list leaves Spotify to its own section');
        assert.match(views, /if \(strictSearch\(\) && isSpotifyResult\(s\)\) return true;/, 'the phone does not hide a Spotify song under another source’s row');
        assert.match(views, /search:spotify:\$\{text\}/, 'a section of its own');
    });

    await test('strict spotify 2: lyrics, listens, stats, scrobbles and the account’s pool leave a Spotify song out', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:strict2' });
        await db.tracks.upsertMany([{ id: 'local:lever', path: '/m/lever.mp3', folder: '/m', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', durationMs: 200000 }]);
        const urls = [];
        const fetchImpl = async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => [{ trackName: 'Brume', artistName: 'Lumière Test', duration: 200, plainLyrics: 'la la', syncedLyrics: '' }] }; };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const sent = [];
        Object.assign(kaona, { isSignedIn: () => true, syncListens: async (l) => { sent.push(...l); return { sent: l.length }; } });
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        library.adoptSnapshot('ghost:sp1', { title: 'Brume', artist: 'Lumière Test', album: 'Aurore', service: 'spotify', durationMs: 200000 });
        const s1 = library.getTrackSync('ghost:sp1');
        assert.equal(s1 && s1.service, 'spotify', 'a Spotify song in the library');
        const listen = (trackId, at) => ({ trackId, startedAt: at, durationMs: 200000, playedMs: 120000, counted: true, ctxKey: 'x' });

        for (const strict of [false, true]) {
            library.setSpotifyStrict(() => strict);
            urls.length = 0;
            sent.length = 0;
            await db.playLog.clear?.();
            const lyr = await library.lyricsFor('ghost:sp1');
            assert.equal(urls.some((u) => /lrclib/.test(u)), !strict, strict ? 'strict: LRCLIB not asked for a Spotify song' : 'the administrator: LRCLIB asked as before');
            if (strict) assert.equal(lyr, null);
            await db.settings.set('lyrics:ghost:sp1', undefined);
        }

        // Listens: the administrator's are kept and sent; a strict account’s Spotify listen is neither.
        library.setSpotifyStrict(() => false);
        const before = (await db.playLog.all()).length;
        await library.logPlay(listen('ghost:sp1', Date.now() - 5000));
        assert.equal((await db.playLog.all()).length, before + 1, 'the administrator: counted');
        await library.syncPending();
        assert.ok(sent.some((l) => l.trackId === 'ghost:sp1'), 'the administrator: sent to the account');
        assert.ok((await library.recentListens(10)).some((r) => r.trackId === 'ghost:sp1'));
        library.setSpotifyStrict(() => true);
        sent.length = 0;
        const n = (await db.playLog.all()).length;
        await library.logPlay(listen('ghost:sp1', Date.now() - 4000));
        await library.logPlay(listen('local:lever', Date.now() - 3000));
        await library.syncPending();
        assert.equal((await db.playLog.all()).length, n + 1, 'strict: only the local listen is kept');
        assert.ok(!sent.some((l) => l.trackId === 'ghost:sp1'), 'strict: nothing of Spotify sent');
        assert.ok(sent.some((l) => l.trackId === 'local:lever'), 'the other sources go on as ever');
        // A Spotify row already in the log (before the account turned strict): read, counted nor sent.
        await db.playLog.add({ ...listen('ghost:sp1', Date.now() - 2000), synced: false });
        await library.syncPending();
        assert.ok(!sent.some((l) => l.trackId === 'ghost:sp1'), 'strict: an old row is not sent either');
        assert.ok(!(await library.recentListens(50)).some((r) => r.trackId === 'ghost:sp1'), 'strict: not in the history');
        assert.ok(!(await library.recentPlays(50)).some((r) => r.trackId === 'ghost:sp1'));
        const st = await library.stats();
        assert.ok(!JSON.stringify(st).includes('ghost:sp1'), 'strict: not in the statistics');
        assert.ok(!(await library.playLogTimes()).includes(undefined));
        library.setSpotifyStrict(() => false);
        assert.ok((await library.recentListens(50)).some((r) => r.trackId === 'ghost:sp1'), 'the administrator sees them all');

        // Scrobbling « en cours » (scrobble-view.js imports a stylesheet: read as source).
        assert.match(read("src/app/scrobble-view.js"), /if \(strictTrack\(meta\) \|\| strictTrack\(td\)\) return;/);

        // The pool sent to the account for the mixes of the night.
        const { createPreparedMixes } = await import('../src/app/prepared-mixes.js');
        const pool = [];
        for (const strict of [false, true]) {
            library.setSpotifyStrict(() => strict);
            pool.length = 0;
            const k3 = { isSignedIn: () => true, mixes: async () => ({}), putMixPool: async (items) => { pool.push(...items); return { count: items.length }; } };
            const lib2 = { ...library, portableRef: (id) => 'src:' + id, trackSnapshot: (id) => ({ title: 'T' + id, artist: 'A' }), getTrackSync: (id) => (id.startsWith('sp') ? { id, service: 'spotify' } : { id }), strictSpotify: (t) => strict && !!t && t.service === 'spotify' };
            const pm = createPreparedMixes({ kaona: k3, library: lib2, db: null });
            await pm.sendPool([...Array.from({ length: 40 }, (_, i) => 'x' + i), 'sp1', 'sp2']);
            assert.equal(pool.some((i) => i.ref === 'src:sp1'), !strict, strict ? 'strict: no Spotify song in the pool' : 'the administrator: as before');
            assert.equal(pool.length, strict ? 40 : 42);
        }
        library.setSpotifyStrict(null);
    });

    await test('strict spotify 2: a Spotify song is never a seed (recommendations, radios, Suite automatique) and nothing of it is sent', async () => {
        const calls = [];
        const track = (name) => async (...a) => { calls.push(name); return { similar: [], songs: [] }; };
        const kaona = new Proxy({ isSignedIn: () => true }, { get: (o, k) => (k in o ? o[k] : (typeof k === 'string' && /^(lastfm|listenbrainz|ai|deezer)/.test(k) ? track(k) : undefined)) });
        const library = {
            getTrackSync: () => null, isPlayable: () => true, searchCatalogs: async () => { calls.push('searchCatalogs'); return []; },
            relatedTracks: async () => { calls.push('relatedTracks'); return []; }, findAlternativesSync: () => [],
            artists: () => [], artistById: () => null, albumsOfArtist: () => [], albumTracks: async () => [], recentPlays: async () => [],
        };
        const mkDb = () => { const m = new Map(); return { settings: { get: async (k, f = null) => (m.has(k) ? m.get(k) : f), set: async (k, v) => { m.set(k, v); } } }; };
        const seed = sp('sp-seed', 'Brume', 'Lumière Test');
        for (const strict of [false, true]) {
            rule(strict);
            calls.length = 0;
            const r = createRecommender({ library, kaona, db: mkDb(), feedback: { artistScore: () => 0, disliked: () => false }, known: { isNope: () => false }, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) });
            const c = await r.choices([seed], { n: 5 });
            if (strict) {
                assert.deepEqual(calls, [], 'strict: nothing asked about a Spotify song (no artist, no title leaves)');
                assert.equal(c.seed, null);
                assert.deepEqual(Object.values(c.lanes).flat(), []);
                assert.deepEqual(await r.next([seed], { n: 5 }).catch(() => []), [], 'next(): no suite');
            } else {
                assert.ok(calls.length > 0, 'the administrator: the services are asked as before');
            }
            // The last real seed still counts: a Spotify song among others is only left out.
            calls.length = 0;
            const c2 = await r.choices([loc('l1', 'Lever', 'Lumière Test'), seed], { n: 5 });
            assert.equal(c2.seed && c2.seed.id, strict ? 'l1' : 'sp-seed', strict ? 'strict: the song before is the seed' : 'the administrator: the last one');
        }
        // A song's radio.
        for (const strict of [false, true]) {
            rule(strict);
            calls.length = 0;
            const radio = createRadio({ library, kaona: { lastfmArtist: async (n) => { calls.push('lastfmArtist:' + n); return { similar: [] }; } } });
            const r = await radio.radio(seed);
            assert.equal(calls.length > 0, !strict, strict ? 'strict: no Last.fm question about its artist' : 'the administrator: as before');
            if (strict) assert.deepEqual(r.ids, []);
        }
        // « Suite automatique »: a song's radio is not worked out for a Spotify song.
        {
            rule(true);
            let chosen = 0;
            const player = { state: () => ({ track: 'sp-seed', ctx: { key: 'radio:sp-seed' }, repeat: 'off', source: 'tracks' }), queue: () => ({ queue: [], next: [] }), on: () => {}, contextIds: () => [], extend: () => {} };
            const auto = createAutoplay({ player, recommender: { choices: async () => { chosen++; return { lanes: { mix: [] }, why: {}, seed: null }; }, nameKey: () => '' }, db: mkDb(), library: { offlineNow: false, getTrackSync: () => seed } });
            assert.equal(await auto.radio(seed, { ids: ['a', 'b'], key: 'radio:sp-seed' }), null);
            assert.equal(chosen, 0);
        }
        rule(null);
        const reco = read('src/app/recommend.js');
        assert.match(reco, /const seeds = withoutStrict\(seeds0 \|\| \[\]\);/);
    });

    await test('strict spotify 2: Siri, the shortcuts and the widgets never start nor show a Spotify song', async () => {
        const played = [];
        const spTrack = sp('sub:s:1', 'Brume', 'Lumière Test');
        const lcTrack = loc('local:lever', 'Lever', 'Lumière Test');
        const tracks = new Map([[spTrack.id, spTrack], [lcTrack.id, lcTrack]]);
        const sent = [];
        const library = {
            getTrackSync: (id) => tracks.get(id) || null, albumById: () => null, playlists: [], isLiked: () => false,
            likedTracks: () => [spTrack, lcTrack], albums: () => [], artists: () => [], serverPlaylists: () => [], servers: [],
            recentPlays: async () => [{ track: spTrack }, { track: lcTrack }],
            search: async () => ({ artists: [], albums: [], tracks: [spTrack, lcTrack] }),
            albumTracks: async () => [], playerTrack: async (id) => tracks.get(id),
        };
        const platform = { mobile: true, os: 'ios', updateWidget: async (m) => { sent.push(m); }, nativeAudio: false };
        for (const strict of [false, true]) {
            rule(strict);
            played.length = 0;
            sent.length = 0;
            let td = spTrack;
            const player = { playTracks: (ids, at, key) => { played.push(ids.slice()); return true; }, state: () => ({ track: td.id, trackData: td, playing: true }), queue: () => ({ ctx: { key: 'x' } }), _audio: null };
            const radioCalls = [];
            const bridge = createIosBridge({ library, platform, getPlayer: () => player, go: () => {}, toast: () => {}, openNowPlaying: () => {}, radio: { track: async (t) => { radioCalls.push(t.id); } } });
            await bridge.playItem('track', spTrack.id);
            assert.equal(played.length, strict ? 0 : 1, strict ? 'strict: a Spotify song is not started by a command' : 'the administrator: started');
            played.length = 0;
            await bridge.playItem('liked', '');
            assert.deepEqual(played[0], strict ? [lcTrack.id] : [spTrack.id, lcTrack.id], 'a list: Spotify left out only when strict');
            played.length = 0;
            await bridge.playItem('radio', spTrack.id);
            assert.deepEqual(radioCalls, strict ? [] : [spTrack.id]);
            await bridge.playQuery('Brume');
            assert.deepEqual(played.at(-1)?.[0], strict ? lcTrack.id : spTrack.id, 'a spoken request');
            bridge.onPlayerChange();
            assert.equal(sent.some((m) => m.type === 'now' && m.title === 'Brume'), !strict, 'the widgets and the notification');
            const recent = await bridge.recentItems(10);
            assert.equal(recent.some((i) => i.id === spTrack.id), !strict, 'the recents');
        }
        rule(null);
    });

    await test('strict spotify 2: speed, effects, « Stretched » and the equalizer are off while a Spotify song plays', async () => {
        // The administrator: the effects obey whatever plays. Strict: not while a Spotify song plays.
        const listeners = [];
        const mk = (os) => {
            const el = Object.assign(new EventTarget(), { paused: true, playbackRate: 1, defaultPlaybackRate: 1, preservesPitch: true, readyState: 4, __native: os !== 'desktop' });
            const sent = [];
            const platform = os === 'desktop' ? { os: 'windows', desktop: true } : { os, mobile: true, audioCommand: (c, a) => { sent.push([c, a]); return Promise.resolve(); } };
            return { el, sent, platform };
        };
        for (const strict of [false, true]) {
            rule(strict);
            let td = loc('l', 'Lever', 'X');
            const player = { state: () => ({ trackData: td }), on: (fn) => listeners.push(fn) };
            watchStrictPlayback(player);
            const { el, platform } = mk('desktop');
            const fx = createDesktopFx({ platform, getPlayer: () => ({ _audio: el }), audioOut: null, storage: memoryStorage(), toast: () => {}, makeEngine: () => ({ engaged: false, trackChanged() {}, end() {}, setParams() {}, begin: async () => ({ ok: false }), state: () => ({}) }), makeReverb: () => ({ apply() {} }) });
            fx.attach();
            fx.setRate(1.25);
            assert.equal(el.playbackRate, 1.25, 'a song of his own: sped up');
            td = sp('s', 'Brume', 'X');
            listeners.forEach((f) => f());
            assert.equal(fx.blocked, strict);
            assert.equal(el.playbackRate, strict ? 1 : 1.25, strict ? 'strict: back to normal while Spotify plays' : 'the administrator: untouched');
            td = loc('l', 'Lever', 'X');
            listeners.forEach((f) => f());
            assert.equal(el.playbackRate, 1.25, 'the next song of his own: the setting is back');
            assert.equal(fx.state().rate, 1.25, 'the setting itself is never changed');
            td = sp('s', 'Brume', 'X');
            listeners.forEach((f) => f());

            // The phones' engines.
            const n = mk('ios');
            const fxn = createNativeFx({ platform: n.platform, getPlayer: () => ({ _audio: Object.assign(n.el, { src: 'x', setClock() {} }) }), storage: memoryStorage(), toast: () => {} });
            fxn.attach();
            globalThis.__kaonaFx && globalThis.__kaonaFx();
            fxn.setRate(1.2);
            const last = n.sent.filter((c) => c[0] === 'fx').at(-1)[1];
            assert.equal(Math.abs(last.rate - 1) < 0.001, strict, strict ? 'strict: the engine gets the plain speed' : 'the administrator: the speed asked');
            assert.equal(fxn.blocked, strict);

        }
        rule(null);
        listeners.forEach((f) => f()); // nothing is strict any more: the watcher lets go
        assert.equal(strictPlayingNow(), false);
        listeners.length = 0;

        // Normalization: a level for his own songs, none on the clock of a Spotify song.
        for (const strict of [false, true]) {
            let id = 'l';
            const audio = Object.assign(new EventTarget(), { volume: 1, paused: true, currentTime: 0, duration: 200 });
            const bus = createAudioBus({ trackGain: () => -12, exempt: (x) => strict && x === 'sp' });
            bus.attach({ _audio: audio, state: () => ({ track: id }) });
            bus.configure({ normalize: true });
            audio.dispatchEvent(new Event('loadstart'));
            const own = bus.state().factor;
            id = 'sp';
            audio.dispatchEvent(new Event('loadstart'));
            assert.equal(bus.state().factor === 1, strict, strict ? 'strict: no normalization for Spotify' : 'the administrator: normalized like the others');
            assert.ok(own < 1, 'his own songs are normalized');
        }

        // Their section (needs a DOM): greyed and out of reach while blocked.
        const fxv = read('src/app/fx-view.js');
        assert.match(fxv, /wasBlocked \? h\('div', \{ class: 'is-disabled', 'aria-disabled': 'true', inert: true \}, \.\.\.controls\)/);
        assert.match(fxv, /spotifyStrict\.effectsOff/);

        // Gapless and crossfade never touch a Spotify song: the sources say so.
        const gapless = read('src/app/gapless.js');
        assert.match(gapless, /const playable = \(t\) => !!t && !strictTrack\(t\) && !t\.preview/);
        const cross = read('src/app/crossfade.js');
        assert.match(cross, /strictTrack\(st\.trackData\) \|\| strictTrack\(resolveTrack\(upcoming\(\)\)\)/);
        assert.equal(typeof createGapless, 'function');
        const eq = read('src/app/audio-output-view.js');
        assert.match(eq, /onStrictPlaying/, 'the equalizer greys on the flips');
    });

    await test('strict spotify 2: the wiring (one rule, one watcher) and the 15 languages for the new texts', () => {
        const lib = read('src/app/library.js');
        assert.match(lib, /setStrictRule\(spotifyStrictFn\)/, 'the library hands its rule to the gate: one rule only');
        assert.match(lib, /if \(strictSpotify\(t\)\) return null;/, 'lyricsFor');
        const main = read('src/main.js');
        assert.match(main, /watchStrictPlayback\(player\)/);
        assert.match(main, /exempt: \(id\) => strictTrack\(library\.getTrackSync\(id\)\)/);
        for (const lg of ['ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh']) {
            const s = read(`src/app/strings/${lg}.js`);
            assert.match(s, /spotifyStrict\.effectsOff/, lg);
            assert.match(s, /views\.search\.spotifyStrictNote/, lg);
        }
        const views = read('src/app/strings/views.js');
        assert.match(views, /'spotifyStrict\.effectsOff': \['[^']+', '[^']+'\]/);
        assert.match(views, /'views\.search\.spotifyStrictNote': \['[^']+', '[^']+'\]/);
    });

    await test('strict spotify 2: no way out of Spotify is offered on its playlist nor its song, and the texts say Spotify plays', () => {
        const v = read('src/app/views.js');
        const page = v.slice(v.indexOf('export async function viewServerPlaylist('), v.indexOf('export async function viewPlaylist('));
        assert.match(page, /const strict = spotify && !!library\.spotifyStrictOn && library\.spotifyStrictOn\(\);/);
        assert.match(page, /const findBtn = spotify && !strict &&/, 'looked for elsewhere');
        const guarded = (src, re, what) => { const lines = src.split('\n').filter((l) => re.test(l)); assert.ok(lines.length, what); for (const l of lines) assert.match(l, /!strict(Track\(t\))? &&/, what); };
        guarded(page, /onclick: \(\) => radioPlaylist\(/, 'the radio of the playlist');
        guarded(page, /views\.serverPlaylist\.copy(Title|Sub)/, 'the copy into Kaona');
        guarded(page, /go\('\/missing'\)/, 'the songs found nowhere');
        const m = read('src/app/mobile.js');
        for (const k of ["'mobile.sheet.radio'", "'discover2.fromHere'"]) guarded(m, new RegExp('a\\(.*tr\\(' + k.replace(/\./g, '\\.')), k);
        const sheet = m.slice(m.indexOf('export function trackSheet('), m.indexOf('export function tracksSheet('));
        for (const re of [/tr\('mobile\.sheet\.replace'\)/, /tr\('mobile\.sheet\.nope'\)/, /tr\('dig\.title'\)/]) guarded(sheet, re, String(re));
        // No colour nor blurred copy is taken from a Spotify cover.
        assert.match(read('src/app/themes.js'), /if \(strictCover\(url\)\) return null;/);
        assert.match(read('src/app/look-uppwind.js'), /strictCover\(img\.currentSrc\)/);
        const line = (src, key) => src.split('\n').find((l) => l.includes(key)) || '';
        for (const lg of ['services', 'ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh']) {
            const s = read(`src/app/strings/${lg}.js`);
            assert.match(line(s, 'serviceView.spotify.intro'), /Spotify[ -]Premium/, lg);
            for (const k of ['serviceView.spotify.intro', 'serviceView.spPaused']) assert.doesNotMatch(line(s, k), /YouTube|Jellyfin|SoundCloud/, `${lg} ${k}`);
        }
    });

    await test('strict spotify 2: Kaona’s « Titres likés » lists no Spotify song nor folds one into another source’s', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:strict-liked' });
        await db.tracks.upsertMany([
            { id: 'local:brume', path: '/m/brume.mp3', folder: '/m', title: 'Brume', artist: 'Lumière Test', album: 'Aurore', durationMs: 200000 },
            { id: 'local:lever', path: '/m/lever.mp3', folder: '/m', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', durationMs: 180000 },
        ]);
        await db.servers.add({ id: 'spx', name: 'Spotify', url: 'https://open.spotify.com', username: 'me', kind: 'spotify', token: '', salt: '' });
        const asked = [];
        const answer = (body = {}) => ({ ok: true, status: 200, headers: new Map(), json: async () => body, text: async () => JSON.stringify(body) });
        const fetchImpl = async (u, init = {}) => {
            const url = new URL(String(u));
            if (url.pathname.endsWith('/me/library')) { asked.push((init.method || 'GET') + ' ' + url.searchParams.get('uris')); return answer(); }
            return answer({ items: [], total: 0 });
        };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        Object.assign(kaona, { isSignedIn: () => true, spotifyToken: async () => ({ accessToken: 'jeton-invente', expiresAt: Date.now() + 3600e3 }), syncLike: async () => ({ sent: 1 }) });
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        // « Brume » is at Spotify and among the files too; « Nuit » is at Spotify only.
        const [brume, nuit] = library.adoptSongs('spx', [['b', 'Brume'], ['n', 'Nuit']].map(([id, title]) => ({ id, title, artist: 'Lumière Test', album: 'Aurore', duration: 200, service: 'spotify' })));
        const wait = () => new Promise((r) => setTimeout(r, 20));
        const ids = (l) => l.map((x) => x.id).sort();

        library.setSpotifyStrict(() => false);
        for (const id of [brume, nuit, 'local:brume', 'local:lever']) library.toggleLike(id);
        await wait();
        assert.deepEqual(ids(await library.likedEverywhere({ fresh: true })), ['local:brume', 'local:lever', nuit].sort(), 'the administrator: every platform, each song once');
        assert.ok(library.likedTracks().some((x) => x.id === nuit));

        library.setSpotifyStrict(() => true);
        assert.equal(library.likedEverywhereKept(), null, 'the list made under the other rule is not shown');
        assert.deepEqual(ids(await library.likedEverywhere()), ['local:brume', 'local:lever'], 'a strict account: its own songs only');
        assert.deepEqual(ids(library.likedTracks()), ['local:brume', 'local:lever']);
        assert.deepEqual([library.isLiked(brume), library.isLiked(nuit)], [true, true], 'their hearts stay on');
        asked.length = 0;
        library.toggleLike('local:brume');
        await wait();
        assert.deepEqual([library.isLiked('local:brume'), library.isLiked(brume), asked], [false, true, []], 'the file’s heart off: Spotify’s copy is left alone');
        for (const lg of ['ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh', 'views']) {
            const text = read(`src/app/strings/${lg}.js`);
            for (const key of ['subApart', 'emptySubApart']) assert.ok(text.includes(`views.kaonaPlaylist.${key}`), `${lg} ${key}`);
        }
    });

    await test('strict spotify 2: a heart is Spotify’s alone, no Kaona playlist takes a Spotify song, what plays is told to nobody', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:strict3' });
        await db.tracks.upsertMany([{ id: 'local:lever', path: '/m/lever.mp3', folder: '/m', title: 'Lever', artist: 'Lumière Test', album: 'Aurore', durationMs: 200000 }]);
        await db.servers.add({ id: 'spx', name: 'Spotify', url: 'https://open.spotify.com', username: 'me', kind: 'spotify', token: '', salt: '' });
        const asked = [];
        let refuse = false;
        const answer = (status, body = {}) => ({ ok: status < 400, status, headers: new Map(), json: async () => body, text: async () => JSON.stringify(body) });
        const fetchImpl = async (u, init = {}) => {
            const url = new URL(String(u));
            if (url.pathname.endsWith('/me/library')) { asked.push((init.method || 'GET') + ' ' + url.searchParams.get('uris')); return refuse ? answer(500) : answer(200); }
            return answer(200, { items: [], total: 0 });
        };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const told = [];
        const lists = [];
        Object.assign(kaona, {
            isSignedIn: () => true, syncListens: async (l) => ({ sent: l.length }),
            spotifyToken: async () => ({ accessToken: 'jeton-invente', expiresAt: Date.now() + 3600e3 }),
            syncLike: async (trackId, liked) => { told.push((liked ? '+' : '-') + trackId); return { sent: 1 }; },
            putPlaylist: async (b) => { lists.push(b); return { updatedAt: b.updatedAt }; },
        });
        const library = createLibrary({ db, platform, kaona });
        const said = [];
        library.onChange((what, data) => { if (what === 'likeError') said.push(data); });
        await library.load();
        const [a, b] = library.adoptSongs('spx', ['a', 'b'].map((id) => ({ id, title: 'Brume ' + id, artist: 'Lumière Test', album: 'Aurore', duration: 200, service: 'spotify' })));
        assert.equal(library.getTrackSync(a).service, 'spotify');
        const wait = () => new Promise((r) => setTimeout(r, 20));
        const kept = async () => (await db.likes.list()).map((l) => l.trackId);

        // The administrator, as before: kept, told to the account, sent to Spotify, and into any playlist.
        library.setSpotifyStrict(() => false);
        library.toggleLike(a);
        await wait();
        assert.deepEqual([await kept(), told, asked], [[a], ['+' + a], ['PUT spotify:track:a']], 'the administrator’s heart');
        const mine = await library.createPlaylist('Mes titres');
        assert.equal((await library.addToPlaylist(mine.id, [a, 'local:lever'])).added, 2, 'the administrator’s playlist');

        // A strict account: Spotify only.
        library.setSpotifyStrict(() => true);
        told.length = 0;
        asked.length = 0;
        library.toggleLike(b);
        library.toggleLike('local:lever');
        await wait();
        assert.equal(library.isLiked(b), true, 'the heart shows');
        assert.deepEqual(asked, ['PUT spotify:track:b'], 'Spotify is told');
        assert.deepEqual(told, ['+local:lever'], 'the account is not; the other songs go as ever');
        assert.ok(!(await kept()).includes(b), 'nor is it kept here');
        assert.ok(!(await library.likeState()).liked.some((l) => l.id === a || l.id === b), 'nor sent with the rest later');
        library.toggleLike(b);
        await wait();
        assert.deepEqual([library.isLiked(b), asked.at(-1)], [false, 'DELETE spotify:track:b'], 'taken off the same way');
        assert.ok(!JSON.stringify(await db.settings.get('likes:unliked', {})).includes(b), 'and not noted');
        refuse = true;
        library.toggleLike(b);
        await wait();
        assert.deepEqual([library.isLiked(b), said.length, said[0] && said[0].kind], [false, 1, 'spotify'], 'refused by Spotify: the heart goes back, and it is said');
        refuse = false;

        // The heart kept before the account was strict leaves this device and the account, never Spotify.
        told.length = 0;
        asked.length = 0;
        await library.syncPending();
        assert.deepEqual([(await kept()).includes(a), told, asked], [false, ['-' + a], []], 'the old heart');
        await library.adoptAccountLikes({ add: [{ id: b, at: 5 }] });
        await library.syncPending();
        assert.deepEqual([(await kept()).includes(b), told.at(-1)], [false, '-' + b], 'one the account still held');

        const p = await library.createPlaylist('Soir');
        await assert.rejects(library.addToPlaylist(p.id, [a, b]), /Spotify/, 'only Spotify songs: refused, and said why');
        assert.equal((await library.addToPlaylist(p.id, [a, 'local:lever'])).added, 1, 'the others go in');
        await library.setPlaylistTracks(p.id, [a, 'local:lever', b]);
        assert.deepEqual(await library.playlistItemIds(p.id), ['local:lever']);
        assert.deepEqual(library.keepable([a, 'local:lever']), ['local:lever']);
        assert.deepEqual(await library.playlistItemIds(mine.id), [a, 'local:lever'], 'what a playlist held already is not touched');

        // « Plus / moins comme ça »: not on a Spotify song, neither kept nor counted; older choices go.
        const old = { id: b, artist: 'lancer', at: 1 };
        await db.settings.set(FEEDBACK_KEY, { up: [old], down: [], off: [] });
        const fb = createFeedback({ db: db, library });
        await fb.load();
        assert.deepEqual([await fb.set(a, 'up'), fb.can(a), fb.of(b), fb.artistScore('lancer')], [null, false, null, 0]);
        assert.equal(await fb.set('local:lever', 'up'), 'up', 'the other songs, as before');
        const stored = JSON.stringify(await db.settings.get(FEEDBACK_KEY, null));
        assert.ok(stored.includes('local:lever') && !stored.includes(a) && !stored.includes(b), stored);
        assert.ok(!JSON.stringify(mergeFeedback({ up: [old], down: [], off: [] }, null)).includes(b), 'nor taken back from the account');

        // « En ce moment » and Discord.
        const now = [];
        let td = library.getTrackSync(a);
        const state = () => ({ track: td.id, trackData: td, playing: true, time: 3, duration: 200, ctx: null });
        const resume = createResume({ getPlayer: () => ({ state, queue: () => ({ queue: [a], next: ['local:lever'] }), time: () => 3 }), library: { ...library, portableRef: (id) => 'src:' + id }, kaona: { isSignedIn: () => true, putNow: async (x) => { now.push(x); } }, deviceName: 'essai', toast: () => {} });
        await resume.onPlayerChange();
        assert.equal(now.length, 0, 'a Spotify song playing is not told');
        td = library.getTrackSync('local:lever');
        await resume.onPlayerChange();
        assert.equal(now.length, 1, 'another song is');
        assert.ok(!JSON.stringify(now).includes(a), 'without the Spotify songs of its queue');
        assert.match(read('src/app/discord.js'), /if \(!td \|\| !st\.playing \|\| strictTrack\(td\)/, 'nor is Discord');
        assert.match(read('src/app/shared-playlist-view.js'), /const tracks = withoutStrict\(known\)/, 'nor a playlist shared with a friend');
        for (const lg of ['library', 'ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh']) assert.match(read(`src/app/strings/${lg}.js`), /library\.playlist\.spotifyOnly/, lg);
        library.setSpotifyStrict(null);
    });
}
