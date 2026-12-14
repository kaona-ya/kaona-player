// Two bugs of the playback:
//   1. « Chaînes YouTube », « Suivant »: « Spotify : Spotify en pause jusqu'à 12:57 (quota de l'app atteint) »,
//      and the playback stopped. Spotify's pause on Kaona's app no longer stops anything (library.js spotifyOk,
//      fallback.js), its catalogue is asked as little as possible (searchSpotify: kept answers, a pace), and
//      the names of his own lists are looked for ahead (discover-play.js prepare `keep`).
//   2. iPhone, screen locked, « Titres likés »: about fifty Next, then back to the first song. The songs to
//      come are read past the player's 80 (queue-ahead.js), for the iPhone's Spotify app (spotify-app.js) and
//      the native engine (native-queue.js).
// The real library against fake services (check-named-play.mjs), the real player of packages/music-player.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import * as lib from '../src/app/library.js';
import { createFallback } from '../src/app/fallback.js';
import { createHost } from '../src/hosts/host-common.js';
import { createEngine } from '../packages/music-player/index.js';
import * as discoverPlay from '../src/app/discover-play.js';
import { spotifyBlocked, resetSpotifyPause } from '../src/sources/spotify.js';
import { resetSoundcloudUsage } from '../src/sources/soundcloud.js';
import { upcomingAll, PLAYER_STORAGE_KEY } from '../src/app/queue-ahead.js';
import { createSpotifyApp } from '../src/app/spotify-app.js';
import { device, S, settle, memoryStorage } from './check-named-play.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(10); } return false; };

// Spotify's pause, as a 429 brings it (Retry-After 600 s, fakeServices).
async function pauseSpotify(d) {
    d.w.spotify429 = true;
    await d.library.clientOf(d.library.spotifyServer.id).catalogSearch('quelque chose').catch(() => {});
    assert.equal(spotifyBlocked(), true, 'Spotify paused');
    d.w.spotify429 = false;
}

/** A player as the app has it: the real engine on the real library, the fallback listening. */
function playerOf(library, { storageKey = '' } = {}) {
    const toasts = [];
    let engine = null;
    const fallback = createFallback({ library, toast: (m) => toasts.push(String(m)), getPlayer: () => engine });
    const app = { onPlayerEvent: (type, data) => fallback.onEvent(type, data) };
    engine = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app }), options: { storageKey, mediaSession: false } });
    engine.on((st) => fallback.onState(st));
    return { engine, fallback, toasts };
}

export async function quotaPlayTests(run) {
    const test = async (name, fn) => {
        const warn = console.warn;
        console.warn = () => {};
        try { await run(name, fn); } finally { console.warn = warn; resetSoundcloudUsage(); resetSpotifyPause(); }
    };

    await test('quota Spotify : en pause, la lecture continue (autre source, vidéo de la chaîne, titre suivant), dit une fois', async () => {
        const d = await device({ spotify: [S('Chanson A', 'Artiste A'), S('Chanson C', 'Artiste C')] });
        const { library } = d;
        // The engine of the computers: its songs start by the Web API.
        library.setSpotifyPlayable(() => true, { webApi: true });
        d.player(); // the names' resolver (SoundCloud's step, the day's caps)
        // A channel's names: A and C on Spotify, A with its upload's video; B nowhere.
        const gA = library.namedTrack({ title: 'Chanson A', artist: 'Artiste A', durationMs: 200000, ytVideo: 'aaaaaaaaaa1' });
        const gC = library.namedTrack({ title: 'Chanson C', artist: 'Artiste C', durationMs: 200000 });
        for (const g of [gA, gC]) library.armNamed(g.id);
        const spA = await library.resolveFallback(gA.id);
        const spC = await library.resolveFallback(gC.id);
        assert.equal(spA && spA.service, 'spotify', 'A found on Spotify before the pause');
        assert.equal(spC && spC.service, 'spotify');
        const viaOf = (t) => (t && t.via ? (library.getTrackSync(t.via.id) || {}).service || t.via.kind : '');
        const { engine, fallback, toasts } = playerOf(library);
        engine.playTracks([gA.id, gC.id, 'local:lever'], 0, 'playlist:k_yt_test', 'Chaîne');
        fallback.onEvent('play', {});
        await settle();
        assert.equal(viaOf(engine.state().trackData), 'spotify', 'A plays from Spotify');

        // Spotify pauses Kaona's app: its songs cannot start (the engine asks /me/player/play).
        await pauseSpotify(d);
        assert.equal(library.isPlayable(spA), false, 'a Spotify song is not playable while paused');
        assert.notEqual(viaOf(library.playerTrackSync(gC.id)), 'spotify', 'what stands for C is no longer Spotify');
        const message = 'Spotify : ' + (await library.clientOf(library.spotifyServer.id).catalogSearch('x').catch((e) => e.message));
        assert.match(message, /quota/);
        d.w.calls.length = 0; // what comes now: nothing asked of Spotify

        // The engine says A failed (the pause began while it started it): A plays on from its video.
        fallback.onEvent('error', { trackId: gA.id, track: engine.state().trackData, reason: 'spotify', message });
        await settle();
        assert.equal(engine.state().track, gA.id);
        assert.equal(engine.state().trackData.via && engine.state().trackData.via.kind, 'youtube', 'A from its upload’s video, no search');
        assert.equal(d.w.count('youtube'), 0, 'the video kept with the name: no YouTube search');

        // C next, nothing else has it: skipped, the playback goes on with « Lever ».
        engine.next();
        await settle();
        fallback.onEvent('play', {});
        fallback.onEvent('error', { trackId: gC.id, track: engine.state().trackData, reason: 'spotify', message });
        await until(async () => { await settle(); return engine.state().track === 'local:lever'; });
        assert.equal(engine.state().track, 'local:lever', 'on to the next song, not stopped');
        assert.ok(!toasts.some((m) => /lecture arrêtée/.test(m)), 'never « lecture arrêtée »: ' + toasts.join(' | '));
        assert.equal(toasts.filter((m) => /quota/.test(m)).length, 1, 'the pause said once: ' + toasts.join(' | '));
        assert.equal(d.w.count('spotify'), 0, 'Spotify not asked while paused');

        // A real Spotify song (not a name), nowhere else: during the pause it is skipped, the playback goes on.
        engine.playTracks([spC.id, 'local:lever'], 0, 'liked', 'Titres likés');
        fallback.onEvent('play', {});
        await settle();
        // Searched in vain, it is given its stream's placeholder, which Spotify's client refuses (no DOM here:
        // the error the stream element reports, said by hand).
        if (engine.state().track === spC.id) fallback.onEvent('error', { trackId: spC.id, track: engine.state().trackData, reason: 'unplayable', message: 'Titre Spotify' });
        assert.ok(await until(async () => { await settle(); return engine.state().track === 'local:lever'; }), 'past the Spotify song: ' + toasts.join(' | '));
        assert.ok(!toasts.some((m) => /lecture arrêtée/.test(m)));
        engine.destroy();
    });

    await test('quota Spotify : rien de jouable sur plusieurs titres d’affilée, la lecture passe au suivant sans s’arrêter', async () => {
        const d = await device({});
        const { library } = d;
        library.setSpotifyPlayable(() => true, { webApi: true });
        d.player();
        await pauseSpotify(d);
        const ghosts = ['Un', 'Deux', 'Trois', 'Quatre'].map((x) => library.namedTrack({ title: `Rien ${x}`, artist: 'Personne', durationMs: 200000 }));
        for (const g of ghosts) library.armNamed(g.id);
        const { engine, fallback, toasts } = playerOf(library);
        fallback.onEvent('play', {});
        engine.playTracks([...ghosts.map((g) => g.id), 'local:lever'], 0, 'playlist:k_yt_test', 'Chaîne');
        assert.ok(await until(async () => { await settle(); return engine.state().track === 'local:lever'; }, 5000), 'four names found nowhere, then « Lever » plays: ' + toasts.join(' | '));
        assert.ok(!toasts.some((m) => /lecture arrêtée/.test(m)));
        engine.destroy();
    });

    await test('cache Spotify : une réponse gardée (trouvé, rien), jamais redemandée, même après un redémarrage ; un échec n’est pas gardé ; le rythme', async () => {
        const d = await device({ spotify: [S('Trouvée', 'Artiste')] });
        const { library, w } = d;
        const hit = library.namedTrack({ title: 'Trouvée', artist: 'Artiste', durationMs: 200000 });
        const none = library.namedTrack({ title: 'Absente', artist: 'Artiste', durationMs: 200000 });
        for (let i = 0; i < 3; i++) {
            await library.findAlternatives(hit, { remote: true, spotify: true });
            await library.findAlternatives(none, { remote: true, spotify: true });
        }
        assert.equal(w.count('spotify'), 2, 'one search each, then the kept answer');
        assert.equal(library.findAlternativesSync(hit)[0].track.service, 'spotify', 'the song found joins the library');
        // A failure keeps nothing: asked again.
        const fails = library.namedTrack({ title: 'Panne', artist: 'Artiste', durationMs: 200000 });
        w.fail.spotify = true;
        await library.findAlternatives(fails, { remote: true, spotify: true });
        w.fail.spotify = false;
        await library.findAlternatives(fails, { remote: true, spotify: true });
        assert.equal(w.count('spotify'), 4, 'a failed search is made again');
        // Kept on the device: a restart asks nothing.
        await sleep(1700); // the answers written (1.5 s after the last)
        const kept = await d.db.settings.get('spotify:catalog-cache', {});
        assert.ok(Object.keys(kept).length >= 3, 'kept in the device’s settings');
        const again = lib.createLibrary({ db: d.db, platform: d.platform, kaona: d.kaona });
        await again.load();
        again.setSpotifyPlayable(() => true);
        await settle();
        w.calls.length = 0;
        const hit2 = again.namedTrack({ title: 'Trouvée', artist: 'Artiste', durationMs: 200000 });
        const none2 = again.namedTrack({ title: 'Absente', artist: 'Artiste', durationMs: 200000 });
        await again.findAlternatives(hit2, { remote: true, spotify: true });
        await again.findAlternatives(none2, { remote: true, spotify: true });
        assert.equal(w.count('spotify'), 0, 'after a restart: no search');
        assert.equal(again.findAlternativesSync(hit2)[0].track.service, 'spotify', 'the kept song stands for it');
        // The pace: a burst of new names, lib.SPOTIFY_SEARCH_BURST searches in 30 s, the rest not made.
        const many = Array.from({ length: lib.SPOTIFY_SEARCH_BURST + 4 }, (_, i) => again.namedTrack({ title: `Nouvelle ${i}`, artist: 'Artiste', durationMs: 200000 }));
        for (const g of many) await again.findAlternatives(g, { remote: true, spotify: true });
        assert.equal(w.count('spotify'), lib.SPOTIFY_SEARCH_BURST, 'a burst capped');
        assert.equal(again.spotifySearchStats().recent, lib.SPOTIFY_SEARCH_BURST);
    });

    await test('titre suivant préparé : dans une playlist à lui, le nom suivant est cherché d’avance, jamais retiré', async () => {
        const d = await device({ soundcloud: [S('Nuage', 'Nuée')] });
        const { library } = d;
        const np = d.player();
        const g1 = library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 200000 });
        const g2 = library.namedTrack({ title: 'Introuvable', artist: 'Personne', durationMs: 200000 });
        const g3 = library.namedTrack({ title: 'Introuvable Aussi', artist: 'Personne', durationMs: 200000 });
        for (const g of [g1, g2, g3]) library.armNamed(g.id);
        const listeners = new Set();
        const dropped = [];
        let track = 'local:lever';
        let next = [g2.id, g1.id, g3.id];
        const player = {
            state: () => ({ track, time: 0, playing: true, source: 'tracks', from: 'ctx', ctx: { key: 'playlist:k_yt_test', run: 1 } }),
            queue: () => ({ user: [], next }),
            on: (f) => { listeners.add(f); return () => listeners.delete(f); },
            replaceUpcoming: (ids) => { dropped.push(...ids); next = next.filter((x) => !ids.includes(x)); return { removed: 1, added: 0 }; },
        };
        const stop = np.prepare(player, { isMine: () => true, keep: (c) => /^playlist:/.test(c.key), settleMs: 20 });
        assert.equal(d.w.count('soundcloud'), 0, 'nothing at once (a fast skip asks nothing)');
        assert.ok(await until(async () => d.w.count('soundcloud') > 0 || d.w.count('nas') > 0), 'the next name looked for once settled');
        await until(async () => { await settle(); return !!np.standIn(g2.id) || d.w.calls.length > 2; });
        await sleep(50);
        await settle();
        assert.deepEqual(dropped, [], 'his playlist: nothing taken out');
        // The current song moves to g2 (found nowhere): g1, after it, is ready before it comes.
        track = g2.id;
        next = [g1.id, g3.id];
        for (const f of listeners) f(player.state());
        assert.ok(await until(async () => { await settle(); return library.readyState(g1) === 'sc'; }), 'the next song’s source ready ahead: ' + library.readyState(g1));
        assert.deepEqual(dropped, []);
        assert.ok(discoverPlay.KEEP_SETTLE_MS > 0);
        stop();
    });

    await test('file longue (iPhone, app Spotify) : plus de 50 titres envoyés d’un coup, aucun retour au début ; en aléatoire, l’ordre du lecteur', async () => {
        const saved = { localStorage: globalThis.localStorage, document: globalThis.document };
        globalThis.localStorage = memoryStorage();
        globalThis.document = { visibilityState: 'visible', addEventListener() {} };
        try {
            // « Titres likés »: 200 Spotify songs (22-character Spotify ids).
            const sid = (i) => ('S' + String(i).padStart(4, '0')).padEnd(22, 'x');
            const ids = Array.from({ length: 200 }, (_, i) => `sub:sp:t${i}`);
            const tracks = new Map(ids.map((id, i) => [id, { id, title: `Titre ${i}`, artist: 'Artiste', service: 'spotify', subId: sid(i), durationMs: 200000, streamUrl: `https://nas.example/${i}.mp3` }]));
            const library = {
                getTrackSync: (id) => tracks.get(id) || null, playerTrackSync: (id) => tracks.get(id) || null, playerTrack: async (id) => tracks.get(id) || null,
                defaultContext: () => [], rememberDuration() {}, isLiked: () => true, toggleLike: () => true, setSpotifyPlayable() {},
            };
            const engine = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app: { onPlayerEvent() {} } }), options: { storageKey: PLAYER_STORAGE_KEY, mediaSession: false } });
            engine.playTracks(ids, 0, 'liked', 'Titres likés');
            assert.equal(engine.queue().next.length, 80, 'the player shows 80 ahead');
            const ahead = upcomingAll(engine, { max: 1000 });
            assert.deepEqual(ahead, ids.slice(1), 'the 199 after it, past the 80');

            // The hand-off to the phone's Spotify app.
            const calls = [];
            const phone = { id: 'iphone-1', name: 'iPhone de Test', type: 'Smartphone', is_active: true };
            const fetchImpl = async (href, opts = {}) => {
                const u = new URL(href);
                const route = `${opts.method || 'GET'} ${u.pathname.replace(/^\/v1/, '')}`;
                calls.push({ route, body: opts.body ? JSON.parse(opts.body) : null });
                const json = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
                if (route === 'GET /me/player/devices') return json(200, { devices: [phone] });
                if (route === 'GET /me/player') return json(204);
                return json(204);
            };
            const kaona = { spotifyToken: async () => ({ accessToken: 'sp-at', apiBase: 'https://api.spotify.test/v1', clientId: 'kaona-client', canPlay: true }) };
            const app = createSpotifyApp({ library, kaona, getPlayer: () => engine, fetchImpl, switchApp: false, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.onEvent('play', { trackId: ids[0] }), true);
            assert.ok(await until(() => calls.some((c) => c.route === 'PUT /me/player/play')));
            const uris = calls.find((c) => c.route === 'PUT /me/player/play').body.uris;
            assert.equal(uris.length, 200, 'the whole list sent at once (was the 80 shown: about fifty Next, then the top)');
            assert.deepEqual(uris.slice(0, 3), [0, 1, 2].map((i) => `spotify:track:${sid(i)}`));
            assert.equal(new Set(uris).size, uris.length, 'never the first song again');
            app.stop();

            // Shuffled: the player's own drawn order, read where it keeps it, past the 80.
            engine.playTracks(ids, 0, 'liked', 'Titres likés', { shuffle: true, random: true });
            await sleep(900); // the player keeps its order (800 ms after a change)
            const drawn = upcomingAll(engine, { max: 1000 });
            assert.equal(drawn.length, 199, 'the whole round');
            const walked = [];
            for (let i = 0; i < 150; i++) { engine.next(); walked.push(engine.state().track); }
            assert.deepEqual(walked, drawn.slice(0, 150), '150 Next follow the order given');
            assert.ok(!walked.includes(ids[0]) || ids[0] !== walked[0], 'no wrap to the first song');
            engine.destroy();
        } finally {
            globalThis.localStorage = saved.localStorage;
            globalThis.document = saved.document;
        }
    });

    await test('file longue (iPhone, moteur natif) : le moteur 120 titres plus loin, la page le suit ; introuvable, elle n’envoie pas sa vieille liste', async () => {
        const hadWindow = 'window' in globalThis;
        const wasWindow = globalThis.window;
        if (!wasWindow) globalThis.window = globalThis;
        try {
            const { NativeAudioElement } = await import('../src/hosts/native-audio.js');
            const { createNativeQueue } = await import('../src/app/native-queue.js');
            const sent = [];
            const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args || null]), class extends EventTarget {});
            const src = (i) => `https://nas.example/Audio/${i}/universal`;
            const ids = Array.from({ length: 200 }, (_, i) => `t${i}`);
            const tracks = Object.fromEntries(ids.map((id, i) => [id, { title: `T${i}`, artist: 'X', streamUrl: src(i) }]));
            const library = { playerTrackSync: (id) => tracks[id] || null };
            // A player as the real one shows itself: its next 80 only, the whole list by contextIds.
            let pos = 0;
            const listeners = new Set();
            const player = {
                _audio: el,
                state: () => ({ track: ids[pos], playing: true, shuffle: false, repeat: 'off', trackData: tracks[ids[pos]] }),
                queue: () => ({ user: [], next: ids.slice(pos + 1, pos + 81) }),
                contextIds: () => ids.slice(),
                on: (f) => { listeners.add(f); return () => listeners.delete(f); },
                next: () => { pos = Math.min(ids.length - 1, pos + 1); el.src = tracks[ids[pos]].streamUrl; el.load(); el.play(); for (const f of listeners) f(); },
            };
            el.src = src(0);
            await el.play();
            const nq = createNativeQueue({ library, getPlayer: () => player, send: (cmd, args) => sent.push([cmd, args || null]) });
            nq.attach(player);
            nq.push();
            // The engine, alone with the screen locked, 120 songs further (past the page's 80).
            window.__kaonaAudio({ types: ['track'], src: src(120), trackId: 't120', t: 3, d: 210, paused: false, ended: false, ready: 4 });
            assert.equal(player.state().track, 't120', 'the page follows the engine past the 80');
            sent.length = 0;
            nq.push();
            await sleep(300);
            const q = sent.filter(([c]) => c === 'queue').pop();
            assert.ok(q, 'a list sent for the song the engine plays');
            assert.equal(q[1].current.trackId, 't120', 'the list sent is the one after the engine’s song');
            // A song the page cannot find in what comes (another list played elsewhere): its old list is not sent.
            sent.length = 0;
            window.__kaonaAudio({ types: ['track'], src: 'https://nas.example/Audio/autre/universal', trackId: 'autre', t: 3, d: 210, paused: false, ended: false, ready: 4 });
            nq.push();
            await sleep(300);
            assert.equal(sent.filter(([c]) => c === 'queue').length, 0, 'no stale list: the engine keeps its own');
            assert.equal(player.state().track, 't120');
        } finally {
            if (!hadWindow) delete globalThis.window;
            else if (!wasWindow) globalThis.window = wasWindow;
        }
    });
}
