// Spotify played by Spotify (spotify-engine.js, Connect mode) against a fake
// api.spotify.com and a fake player with its silent clock: the song starts on
// the right device, the clock waits for Spotify then follows it, pause and the
// next (non-Spotify) song stop Spotify, a missing device goes to the fallback,
// and the library makes Spotify songs playable only while the engine is ready.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createSpotify } from '../src/sources/spotify.js';
import { createAudioBus } from '../src/app/audio-bus.js';
import { createSpotifyEngine } from '../src/app/spotify-engine.js';
import { spotifyAhead } from '../src/config/services.js';
import { createRelayPlayer } from '../src/app/spotify-relay.js';

const until = async (test, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await new Promise((r) => setTimeout(r, 15)); } return false; };

function fakeSpotify() {
    const f = { calls: [], devices: [{ id: 'dev-phone', name: 'iPhone de Noé', type: 'Smartphone', is_active: false }, { id: 'dev-pc', name: 'PC-SALON', type: 'Computer', is_active: false }], playing: null, delayStart: 60 };
    const json = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });
    f.fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        const method = init.method || 'GET';
        const body = init.body ? JSON.parse(init.body) : null;
        f.calls.push(`${method} ${u.pathname}${u.search}`);
        if (u.pathname === '/v1/me/player/devices') return json(200, { devices: f.devices });
        if (u.pathname === '/v1/me/player/play') {
            if (!f.devices.length) return json(404, { error: { status: 404, message: 'Player command failed: No active device found' } });
            if (body && body.uris) {
                const pos = body.position_ms || 0;
                f.playing = { id: body.uris[0].split(':').pop(), positionMs: pos, playing: false, device: u.searchParams.get('device_id'), at: Date.now() };
                // Spotify takes a moment before it really plays.
                setTimeout(() => { if (f.playing) { f.playing.playing = true; f.playing.at = Date.now(); } }, f.delayStart);
            } else if (body && body.context_uri) { f.context = body.context_uri; }
            else if (f.playing) { f.playing.playing = true; f.playing.at = Date.now(); }
            return json(204);
        }
        if (u.pathname === '/v1/me/player/pause') { if (f.playing) { f.playing.positionMs += Date.now() - f.playing.at; f.playing.playing = false; } return json(204); }
        if (u.pathname === '/v1/me/player/seek') { if (f.playing) { f.playing.positionMs = Number(u.searchParams.get('position_ms')); f.playing.at = Date.now(); } return json(204); }
        if (u.pathname === '/v1/me/player/volume') { f.volume = Number(u.searchParams.get('volume_percent')); return json(204); }
        if (u.pathname === '/v1/me/player') {
            if (!f.playing) return json(204);
            const p = f.playing;
            // Relinking: the song plays under the market's id, the asked one in linked_from.
            const item = f.relink ? { id: 'relinked-' + p.id, linked_from: { id: p.id } } : { id: p.id };
            return json(200, { is_playing: p.playing, progress_ms: p.positionMs + (p.playing ? Date.now() - p.at : 0), item, device: { id: p.device, name: 'PC-SALON' } });
        }
        return json(404, { error: { status: 404, message: 'not found' } });
    };
    return f;
}

// The player as the engine sees it, with an audio element standing for the clock.
function fakePlayer() {
    const listeners = new Set();
    const audio = { paused: true, currentTime: 0, volume: 0.8, muted: false, ev: {},
        addEventListener(e, fn) { (this.ev[e] ||= []).push(fn); },
        fire(e) { for (const fn of this.ev[e] || []) fn(); },
        play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } };
    let st = { track: '', trackData: null, playing: false, time: 0 };
    const tell = () => { for (const f of listeners) f(st); };
    return {
        audio, on: (f) => { listeners.add(f); return () => listeners.delete(f); },
        state: () => ({ ...st, time: audio.currentTime }),
        set(next) { st = { ...st, ...next }; tell(); },
        pause() { st = { ...st, playing: false }; audio.pause(); tell(); },
    };
}

export async function spotifyEngineTests(test) {
    await test('spotify « here »: a song that fails becomes Spotify’s only on this device — inside Kaona, or the Connect device chosen here; never the account’s active device elsewhere', async () => {
        const sp = fakeSpotify();
        const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl: sp.fetchImpl });
        let here = null;
        const library = { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {}, setSpotifyHere: (fn) => { here = fn; } };
        const kaona = { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: false }) };
        const engine = createSpotifyEngine({ library, kaona, platform: { kind: 'tauri', os: 'linux', mobile: false }, pollMs: 40, tickMs: 10 });
        await engine.start();
        assert.equal(engine.mode, 'connect');
        assert.ok(here && here() === false && engine.here === false, 'Connect on a device picked by itself: not here');
        await engine.useDevice('dev-pc');
        assert.equal(here(), true, 'chosen on this device: here');
        engine.stop();
        // Off (the iPhone: spotify-app.js): the library is left as it is.
        let touched = false;
        createSpotifyEngine({ library: { ...library, setSpotifyHere: () => { touched = true; } }, kaona, platform: { kind: 'tauri', os: 'ios', mobile: true }, enabled: false });
        assert.equal(touched, false);
    });

    await test('spotify without Premium: the refusal is known as such, said, and forgotten once a song plays', async () => {
        const sp = fakeSpotify();
        let refuse = true;
        const fetchImpl = async (url, init) => (refuse && /\/me\/player\/play/.test(String(url))
            ? { ok: false, status: 403, text: async () => '', json: async () => ({ error: { status: 403, reason: 'PREMIUM_REQUIRED' } }) }
            : sp.fetchImpl(url, init));
        const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl });
        const needs = [];
        const said = [];
        const fails = [];
        const library = { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {}, setSpotifyNeedsPremium: (v) => needs.push(v) };
        const kaona = { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: false }) };
        const engine = createSpotifyEngine({ library, kaona, platform: { kind: 'tauri', mobile: false }, toast: (m) => said.push(m), onFail: (e) => fails.push(e), pollMs: 40, tickMs: 10 });
        const player = fakePlayer();
        engine.setAudio(player.audio);
        engine.attach(player);
        await engine.start();
        player.set({ track: 'a', trackData: { spotify: { id: 'a', uri: 'spotify:track:a' } }, playing: true });
        assert.ok(await until(() => fails.length === 1));
        assert.deepEqual(needs, [true]);
        assert.match(said[0], /Premium/);
        refuse = false;
        player.set({ track: 'b', trackData: { spotify: { id: 'b', uri: 'spotify:track:b' } }, playing: true });
        assert.ok(await until(() => needs.length === 2));
        assert.equal(needs[1], false, 'a song plays: Premium after all');
        engine.stop();
    });

    await test('spotify « Restriction violated »: the device is made active and the song asked for again, then from its album; another refusal is not insisted on, and Spotify’s words go to the journal', async () => {
        const warned = [];
        const warn = console.warn;
        console.warn = (...a) => warned.push(a.join(' '));
        // `refuses(body, sp)` says which commands Spotify turns down, `said` with what words.
        const run = async (refuses, said, songs = ['a'], listed = {}) => {
            const sp = fakeSpotify();
            const bodies = [];
            sp.active = false;
            const fetchImpl = async (url, init = {}) => {
                const path = new URL(url).pathname;
                const body = init.body ? JSON.parse(init.body) : null;
                if (path === '/v1/me/player' && init.method === 'PUT') { bodies.push(body); sp.active = true; return { ok: true, status: 204, text: async () => '' }; }
                if (path.startsWith('/v1/tracks/')) return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'a', album: { id: 'alb' }, ...listed }) };
                if (path === '/v1/me/player/play') {
                    bodies.push(body);
                    if (refuses(body, sp)) return { ok: false, status: 403, text: async () => (typeof said === 'string' ? said : JSON.stringify({ error: said })) };
                }
                return sp.fetchImpl(url, init);
            };
            const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl });
            const fails = [];
            const library = { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {} };
            const engine = createSpotifyEngine({ library, kaona: { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: false }) }, platform: { kind: 'tauri', mobile: false }, onFail: (e) => fails.push(e), pollMs: 40, tickMs: 10, transferMs: 5 });
            const player = fakePlayer();
            engine.setAudio(player.audio);
            engine.attach(player);
            await engine.start();
            for (const id of songs) {
                const n = bodies.length;
                player.set({ track: id, trackData: { spotify: { id, uri: 'spotify:track:' + id } }, playing: true });
                await until(() => bodies.length > n);
                await new Promise((r) => setTimeout(r, 120));
            }
            engine.stop();
            return { bodies, fails };
        };
        const restricted = { status: 403, message: 'Player command failed: Restriction violated', reason: 'UNKNOWN' };
        try {
            const woken = await run((b, sp) => !sp.active, restricted, ['a', 'b']);
            assert.deepEqual(woken.bodies.map((b) => (b.uris ? b.uris[0] : b.device_ids ? 'transfer ' + b.play : 'album')), ['spotify:track:a', 'transfer false', 'spotify:track:a', 'spotify:track:b'], 'once active, the next song starts directly');
            assert.equal(woken.fails.length, 0);
            const album = await run((b) => !!b.uris, restricted, ['a', 'b']);
            assert.deepEqual(album.bodies.filter((b) => b.context_uri).map((b) => [b.context_uri, b.offset.uri]), [['spotify:album:alb', 'spotify:track:a'], ['spotify:album:alb', 'spotify:track:b']]);
            assert.equal(album.bodies.filter((b) => b.uris).length, 2, 'the album first for the second song');
            const never = await run(() => true, restricted);
            assert.equal(never.fails.length, 1, 'said once to the fallback');
            assert.equal(never.bodies.length, 4);
            assert.equal(never.fails[0].message, 'Spotify a refusé de lancer ce titre');
            assert.equal(never.fails[0].whole, true, 'no « Spotify : » before a sentence that names it');
            const withdrawn = await run(() => true, restricted, ['a'], { is_playable: false });
            assert.equal(withdrawn.bodies.length, 1, 'a song Spotify no longer plays: asked for once');
            assert.equal(withdrawn.fails.length, 1);
            const other = await run(() => true, 'User not registered');
            assert.equal(other.bodies.length, 1, 'another refusal: not insisted on');
            assert.equal(other.fails.length, 1);
        } finally { console.warn = warn; }
        assert.ok(warned.some((w) => w.includes('Restriction violated UNKNOWN')), 'Spotify’s own words');
        assert.ok(warned.some((w) => w.includes('User not registered')), 'a plain sentence too');
        assert.ok(warned.some((w) => w.includes('started (album)')), 'which way worked');
        assert.ok(warned.some((w) => w.includes('not playable at Spotify')));
    });

    await test('spotify played by Spotify: the right device, the clock follows, pause and next stop it, no device → fallback', async () => {
        const sp = fakeSpotify();
        const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl: sp.fetchImpl });
        let playable = null;
        const library = { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: (fn) => { playable = fn; } };
        const kaona = { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: false }) };
        const fails = [];
        const engine = createSpotifyEngine({ library, kaona, platform: { kind: 'tauri', mobile: false }, onFail: (e) => fails.push(e), pollMs: 40, tickMs: 10 });
        const player = fakePlayer();
        engine.setAudio(player.audio);
        engine.attach(player);
        await engine.start();
        assert.equal(engine.mode, 'connect', 'no SDK in the app: Spotify Connect');
        assert.equal(engine.ready, true);
        assert.ok(playable && playable(), 'the library is told Spotify songs can play');
        assert.deepEqual(engine.device, { id: 'dev-pc', name: 'PC-SALON' }, 'the computer, on the desktop app');

        // A Spotify song plays in Kaona: Spotify starts it, the clock waits (still « starting » for Connect), then goes.
        sp.relink = true;
        player.audio.paused = false;
        player.set({ track: 'sub:sp:omt', trackData: { title: 'One More Time', spotify: { id: 'omt', uri: 'spotify:track:omt' } }, playing: true });
        assert.ok(await until(() => sp.calls.some((c) => c.startsWith('PUT /v1/me/player/play?device_id=dev-pc'))), 'played on the computer');
        assert.equal(player.audio.paused, true, 'the clock waits for Spotify');
        assert.equal(engine.starting, true, 'Connect sees it starting');
        assert.ok(await until(() => !player.audio.paused), 'then plays once Spotify does, under a relinked id too');
        assert.equal(engine.starting, false);
        // Spotify is the reference: a clock far off is put right.
        sp.playing.positionMs = 90000; sp.playing.at = Date.now();
        assert.ok(await until(() => Math.abs(player.audio.currentTime - 90) < 2), 'the clock follows Spotify');

        // Seek and volume from Kaona go to Spotify.
        player.audio.currentTime = 120; player.audio.fire('seeking');
        assert.ok(await until(() => sp.calls.some((c) => c.startsWith('PUT /v1/me/player/seek?position_ms=120000'))));
        player.audio.volume = 0.5; player.audio.fire('volumechange');
        assert.ok(await until(() => sp.volume === 50), 'volume');

        // Pause in Kaona: Spotify pauses.
        player.set({ playing: false });
        player.audio.paused = true;
        assert.ok(await until(() => sp.calls.some((c) => c.startsWith('PUT /v1/me/player/pause'))));
        // A song of another source: Spotify stops (no radio after the song).
        const pauses = sp.calls.filter((c) => c.startsWith('PUT /v1/me/player/pause')).length;
        player.set({ track: 'local:x', trackData: { title: 'Lever' }, playing: true });
        assert.ok(await until(() => sp.calls.filter((c) => c.startsWith('PUT /v1/me/player/pause')).length > pauses || !sp.playing.playing));

        // A playlist that is not his: played as a context in Spotify.
        await engine.playContext('spotify:playlist:pl-ed');
        assert.equal(sp.context, 'spotify:playlist:pl-ed');

        // No Spotify app awake anywhere: the fallback takes the song.
        sp.devices = [];
        await engine.useDevice('dev-pc').catch(() => {});
        engine.stop();
        const engine2 = createSpotifyEngine({ library, kaona, platform: { kind: 'tauri', mobile: true }, onFail: (e) => fails.push(e), pollMs: 40, tickMs: 10 });
        const p2 = fakePlayer();
        engine2.setAudio(p2.audio);
        engine2.attach(p2);
        await engine2.start();
        p2.set({ track: 'sub:sp:dl', trackData: { title: 'Digital Love', spotify: { id: 'dl', uri: 'spotify:track:dl' } }, playing: true });
        assert.ok(await until(() => fails.some((f) => f.trackId === 'sub:sp:dl')), 'said to the fallback');
        assert.match(fails.find((f) => f.trackId === 'sub:sp:dl').message, /aucun appareil Spotify actif/);
        engine2.stop();

        // On the iPhone the engine stays off: spotify-app.js drives Spotify there.
        const appSays = () => true;
        playable = appSays;
        const ios = createSpotifyEngine({ library, kaona, platform: { kind: 'tauri', mobile: true, os: 'ios' }, enabled: false });
        await ios.start();
        assert.equal(ios.ready, false);
        assert.equal(playable, appSays, 'the library switch stays with spotify-app.js');
        ios.stop();

        // Not linked for playback: the engine stays off, the library keeps the fallback.
        const off = createSpotifyEngine({ library, kaona: { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: false }) }, platform: { kind: 'tauri' } });
        await off.start();
        assert.equal(off.ready, false);
        assert.equal(playable, null, 'Spotify songs go back to the fallback');
        off.stop();
    });
    // Spotify's own player in the app (its SDK): its states come by events, before or after the answer to the request.
    const sdkRun = async ({ onPlay, onSeek = () => {}, onResume = () => {} }) => {
        const sp = fakeSpotify();
        const ev = {};
        const state = (over = {}) => ev.player_state_changed({ paused: false, loading: false, position: 0, track_window: { current_track: { id: 'a' } }, ...over });
        const fetchImpl = async (url, init = {}) => {
            const u = new URL(url);
            sp.calls.push(`${init.method || 'GET'} ${u.pathname}`);
            const ok = { ok: true, status: 204, text: async () => '' };
            if (u.pathname === '/v1/me/player/play') { if (init.body && JSON.parse(init.body).uris) await onPlay(state); else await onResume(state); return ok; }
            if (u.pathname === '/v1/me/player/seek') { onSeek(Number(u.searchParams.get('position_ms')), state); return ok; }
            if (u.pathname === '/v1/me/player' && sp.now) return { ok: true, status: 200, text: async () => JSON.stringify(sp.now) };
            return ok;
        };
        const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl });
        const fails = [];
        const volumes = [];
        const relayPlayer = () => ({ addListener: (n, f) => { ev[n] = f; }, async connect() { setTimeout(() => ev.ready({ device_id: 'dev-kaolu' }), 0); return true; }, setVolume: async (v) => { volumes.push(v); }, activateElement() {}, disconnect() {} });
        const hadDoc = globalThis.document;
        if (!hadDoc) globalThis.document = { addEventListener() {}, removeEventListener() {} };
        const engine = createSpotifyEngine({ library: { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {} }, kaona: { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: true }) }, platform: { kind: 'tauri', os: 'windows', mobile: false }, onFail: (e) => fails.push(e), tickMs: 10, nudgeMs: 120, settleMs: 80, startMs: 600, relayPlayer, widevine: async () => true });
        const player = fakePlayer();
        engine.setAudio(player.audio);
        engine.attach(player);
        await engine.start();
        await until(() => engine.mode === 'sdk');
        if (!hadDoc) delete globalThis.document;
        const play = () => { player.audio.paused = false; player.set({ track: 'a', trackData: { spotify: { id: 'a', uri: 'spotify:track:a' } }, playing: true }); };
        const started = async () => await until(() => engine.starting, 300) && until(() => !engine.starting && !player.audio.paused, 500);
        return { started, sp, ev, state, engine, player, fails, volumes, play, count: (c) => sp.calls.filter((x) => x === c).length };
    };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    await test('spotify in the app: « playing » said before the answer to the request is kept', async () => {
        const r = await sdkRun({ onPlay: async (state) => { await wait(40); state(); await wait(40); } });
        r.play();
        assert.ok(await until(() => r.player.audio.paused, 200), 'the clock waits');
        await wait(100); // before the look at a silent song (nudgeMs)
        assert.equal(r.player.audio.paused, false, 'and goes at once');
        assert.equal(r.engine.starting, false);
        r.engine.stop();
    });

    await test('spotify in the app: a volume that keeps moving goes to Spotify as it moves, not once it stops', async () => {
        const r = await sdkRun({ onPlay: async (state) => { setTimeout(state, 50); } });
        r.play();
        assert.ok(await r.started());
        r.volumes.length = 0;
        for (let i = 0; i <= 20; i++) { r.player.audio.volume = i / 20; r.player.audio.fire('volumechange'); await wait(30); }
        assert.ok(r.volumes.length >= 3, `sent on the way: ${r.volumes.length}`);
        assert.ok(await until(() => r.volumes.at(-1) === 1, 300), 'and the last level last');
        r.engine.stop();
    });

    await test('spotify in the app: with a fade of 8 s set, a song is not silent at its start', async () => {
        // Spotify takes longer to answer than a level waits before it is sent.
        const r = await sdkRun({ onPlay: async (state) => { await wait(550); state(); } });
        const { audio } = r.player;
        audio.duration = 200;
        // As a browser does: the event comes with every new level.
        let level = 0.8;
        Object.defineProperty(audio, 'volume', { get: () => level, set: (v) => { if (v !== level) { level = v; audio.fire('volumechange'); } } });
        const bus = createAudioBus({ storage: { getItem: () => '0.8', setItem() {} } });
        r.player._audio = audio;
        bus.attach(r.player);
        bus.configure({ normalize: false, fade: 8 });
        r.play();
        audio.fire('loadstart');
        await wait(20);
        assert.ok(await until(() => !r.engine.starting && !audio.paused, 2000));
        audio.fire('play');
        // Longer than the wait before a level is sent.
        for (let i = 0; i < 12; i++) { await wait(50); audio.currentTime += 0.05; audio.fire('timeupdate'); }
        assert.ok(r.volumes.every((v) => v > 0.75), `levels sent: ${r.volumes.join(', ')}`);
        audio.paused = true; audio.fire('pause');
        r.engine.stop();
    });

    await test('spotify in the app: the clock waits while Spotify still loads the song', async () => {
        const r = await sdkRun({ onPlay: async (state) => { setTimeout(() => state({ loading: true }), 10); } });
        r.play();
        await wait(70);
        assert.equal(r.player.audio.paused, true, 'loading: no sound yet, the bar does not move');
        r.state();
        assert.ok(await until(() => !r.player.audio.paused, 200));
        r.engine.stop();
    });

    await test('spotify in the app: a pause of an instant while a song starts neither pauses Kaolu nor asks again; a real one does pause', async () => {
        const r = await sdkRun({ onPlay: async (state) => { setTimeout(state, 50); } });
        let paused = 0;
        const pause = r.player.pause.bind(r.player);
        r.player.pause = () => { paused++; pause(); };
        r.play();
        assert.ok(await r.started());
        r.state({ paused: true });
        r.player.set({});
        await wait(30);
        r.state();
        await wait(120);
        assert.equal(paused, 0);
        assert.equal(r.count('PUT /v1/me/player/play'), 1, 'asked for once');
        r.state({ paused: true });
        assert.ok(await until(() => paused === 1, 400), 'paused for good at Spotify: Kaolu pauses too');
        r.engine.stop();
    });

    await test('spotify in the app: resumed long after its start, a song is given its time again, not taken from Spotify', async () => {
        const r = await sdkRun({ onPlay: async (state) => { setTimeout(state, 50); }, onResume: async (state) => { setTimeout(state, 100); } });
        r.play();
        assert.ok(await r.started());
        r.player.audio.paused = true;
        r.player.set({ playing: false });
        r.state({ paused: true });
        await wait(650);
        r.player.audio.paused = false;
        r.player.set({ playing: true });
        await wait(250);
        assert.equal(r.fails.length, 0);
        assert.equal(r.player.audio.paused, false);
        r.engine.stop();
    });

    await test('spotify in the app: a song that stays silent is looked at and woken up by itself; a bar moved meanwhile is sent once it plays', async () => {
        const seeks = [];
        const r = await sdkRun({ onPlay: async (state) => { setTimeout(() => state({ paused: true }), 5); }, onResume: async (state) => { setTimeout(state, 5); }, onSeek: (ms) => seeks.push(ms) });
        r.play();
        await wait(40);
        r.player.audio.currentTime = 60; r.player.audio.fire('seeking');
        await wait(20);
        assert.deepEqual(seeks, [], 'nothing to move yet');
        assert.ok(await until(() => !r.player.audio.paused, 500), 'woken up');
        assert.ok(await until(() => seeks.length === 1, 200));
        assert.equal(seeks[0], 60000);
        // No event at all: Spotify is asked what it plays.
        const q = await sdkRun({ onPlay: async () => {} });
        q.sp.now = { is_playing: true, progress_ms: 0, item: { id: 'a' }, device: { id: 'dev-kaolu', name: 'x' } };
        q.play();
        assert.ok(await until(() => !q.player.audio.paused && q.count('GET /v1/me/player') === 1, 500));
        r.engine.stop(); q.engine.stop();
    });

    // Spotify's player with a list, as the real one: it goes on to the next song by itself or when told to, and passes
    // over a song it does not play. `answerMs`: how long each request takes, `soundMs`: then the sound.
    const listRun = async ({ queue, lost = [], ahead = true, answerMs = 20, soundMs = 20, seconds = 200, mute = false, nudgeMs = 2000, place = null, nextMs = 150, doubtMs }) => {
        const said = [];
        const spo = { uris: [], at: -1, startedAt: 0, asks: [], heard: [], shuffles: [], volume: 0.8, playing: false, refuseNext: false, deafNext: false };
        const ev = {};
        const idOf = (uri) => uri.split(':')[2];
        const tell = () => { if (spo.playing) spo.heard.push(idOf(spo.uris[spo.at]) + (spo.volume ? '' : ' (silent)')); ev.player_state_changed({ paused: !spo.playing, loading: false, position: Date.now() - spo.startedAt, track_window: { current_track: { id: spo.uris[spo.at] ? idOf(spo.uris[spo.at]) : '' } } }); };
        const goTo = (i) => { while (i < spo.uris.length && lost.includes(idOf(spo.uris[i]))) i++; spo.playing = i < spo.uris.length; spo.at = Math.min(i, spo.uris.length - 1); spo.startedAt = Date.now(); setTimeout(tell, soundMs); };
        const answer = (status, body = '') => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => body });
        const fetchImpl = async (url, init = {}) => {
            const p = new URL(url).pathname.replace('/v1', '');
            const body = init.body ? JSON.parse(init.body) : null;
            if (p === '/me/player/shuffle') { spo.shuffles.push(new URL(url).searchParams.get('state')); return answer(204); }
            if (p.startsWith('/me/player')) spo.asks.push(p.replace('/me/player', '') + (body && body.uris ? ' ' + body.uris.map(idOf).join(',') : ''));
            await wait(answerMs);
            if (p === '/me/player/play' && body && body.uris) {
                if (body.uris.length === 1 && lost.includes(idOf(body.uris[0]))) return answer(403, JSON.stringify({ error: { status: 403, message: 'Player command failed: Restriction violated', reason: 'UNKNOWN' } }));
                spo.uris = body.uris;
                if (mute && lost.includes(idOf(body.uris[0]))) { spo.playing = false; return answer(204); }
                goTo(0); return answer(204);
            }
            if (p === '/me/player/next') { if (spo.refuseNext) return answer(403, '{}'); if (!spo.deafNext) goTo(spo.at + 1); return answer(204); }
            if (p === '/me/player/pause') { if (spo.refusePause) return answer(500, '{}'); if (spo.playing) { spo.playing = false; tell(); } return answer(204); }
            if (p === '/me/player/play') { spo.playing = true; tell(); return answer(204); }
            if (p.startsWith('/tracks/')) return answer(200, JSON.stringify({ id: 'x', is_playable: !lost.includes(p.split('/')[2]), album: { id: 'alb' } }));
            return answer(204);
        };
        const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl });
        const relayPlayer = () => ({ addListener: (n, f) => { ev[n] = f; }, async connect() { setTimeout(() => ev.ready({ device_id: 'dev-kaolu' }), 0); return true; }, setVolume: async (v) => { spo.volume = v; }, activateElement() {}, disconnect() {},
            // `place`: what the page does without a request to Spotify ({ can, refuse }).
            ...(place && { can: (what) => place.can.includes(what),
                nextTrack: async () => { spo.asks.push('next in place'); if (place.refuse) throw new Error('no'); if (!spo.deafNext) setTimeout(() => goTo(spo.at + 1), spo.lateNext || 0); },
                pause: async () => { spo.asks.push('pause in place'); if (place.refuse) throw new Error('no'); if (place.deafPause) return; spo.playing = false; tell(); },
                resume: async () => { spo.asks.push('resume in place'); if (place.refuse) throw new Error('no'); spo.playing = true; tell(); },
                seek: async (ms) => { spo.asks.push('seek in place ' + ms); if (place.refuse) throw new Error('no'); } }) });
        const hadDoc = globalThis.document;
        if (!hadDoc) globalThis.document = { addEventListener() {}, removeEventListener() {} };
        const fails = [];
        const k = { queue: queue.slice(), at: -1 };
        const songOf = (id) => (id.startsWith('own') ? null : { id, uri: 'spotify:track:' + id });
        const engine = createSpotifyEngine({ library: { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {} }, kaona: { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: true }) }, platform: { kind: 'tauri', os: 'windows', mobile: false },
            onFail: (e) => fails.push(e.trackId), tickMs: 5, nudgeMs, settleMs: 80, startMs: 3000, nextMs, doubtMs, transferMs: 5, pressMs: 25, relayPlayer, widevine: async () => true, log: (l) => said.push(l),
            upcoming: ahead ? () => { const out = []; for (const id of k.queue.slice(k.at + 1)) { const s = songOf(id); if (!s) break; out.push(s); } return out; } : null });
        const player = fakePlayer();
        const playAt = (i) => { k.at = i; const id = k.queue[i]; player.audio.currentTime = 0; player.audio.paused = false; player.set({ track: id, trackData: { spotify: songOf(id) || undefined, duration: seconds }, playing: true }); };
        let nexts = 0;
        player.next = () => { nexts++; playAt(k.at + 1); };
        engine.setAudio(player.audio);
        engine.attach(player);
        await engine.start();
        await until(() => engine.mode === 'sdk');
        if (!hadDoc) delete globalThis.document;
        // The song Kaona wants, heard, its clock going.
        const sounds = (id) => until(() => spo.playing && idOf(spo.uris[spo.at]) === id && player.state().track === id && !engine.starting && !player.audio.paused && spo.volume > 0, 1500);
        return { engine, player, spo, k, said, fails, playAt, sounds, skip: () => playAt(k.at + 1), end: () => { goTo(spo.at + 1); }, nearEnd: () => { spo.startedAt = Date.now() - (seconds - 0.2) * 1000; tell(); player.audio.currentTime = seconds - 0.2; }, get nexts() { return nexts; } };
    };

    await test('spotify, the songs that follow given ahead: « Suivant » is a step in the list, three quick ones too', async () => {
        const r = await listRun({ queue: ['a', 'b', 'c', 'd', 'own1', 'e'] });
        r.playAt(0);
        assert.ok(await r.sounds('a'));
        assert.deepEqual(r.spo.asks, ['/play a,b,c,d'], 'up to the first song Spotify does not play');
        await wait(20);
        r.skip();
        assert.ok(await r.sounds('b'));
        assert.deepEqual(r.spo.asks.slice(1), ['/next']);
        assert.match(r.said.at(-1), /son après \d+ ms \(réponse \d+ ms, suivant\)/);
        r.playAt(0);
        assert.ok(await r.sounds('a'), 'back: asked for');
        r.spo.asks.length = 0;
        r.skip(); await wait(5); r.skip(); await wait(5); r.skip();
        assert.ok(await r.sounds('d'));
        assert.deepEqual(r.spo.asks, ['/next', '/play d'], 'the song passed over is not asked for');
        assert.ok(!r.spo.heard.slice(-3).includes('c'));
        r.skip();
        assert.ok(await until(() => !r.spo.playing), 'another source: Spotify stops');
        assert.deepEqual(r.spo.shuffles, ['false'], 'Spotify\'s own shuffle off, once');
        assert.equal(r.fails.length, 0);
        r.engine.stop();
        const off = await listRun({ queue: ['a', 'b'], ahead: false });
        off.playAt(0); await off.sounds('a'); off.skip();
        assert.ok(await off.sounds('b'));
        assert.deepEqual(off.spo.asks, ['/play a', '/play b'], 'not asked to: one song at a time, as before');
        assert.equal(off.spo.shuffles.length, 0);
        off.engine.stop();
    });

    await test('spotify, the songs that follow given ahead: at the end of a song Spotify goes on, Kaolu follows without asking', async () => {
        const r = await listRun({ queue: ['a', 'b', 'c'], seconds: 10 });
        r.playAt(0);
        assert.ok(await r.sounds('a'));
        r.nearEnd();
        r.end();
        await wait(60);
        assert.equal(r.nexts, 0, 'its clock is about to end: left to it');
        r.skip();
        assert.ok(await r.sounds('b'));
        assert.deepEqual(r.spo.asks, ['/play a,b,c']);
        assert.equal(r.spo.heard.filter((x) => x === 'b').length, 1, 'started once');
        // Sent on from elsewhere in the middle of a song: Kaolu goes along, once.
        r.end(); await wait(60);
        assert.ok(await r.sounds('c'));
        assert.equal(r.nexts, 1);
        assert.equal(r.spo.asks.length, 1);
        r.engine.stop();
    });

    await test('spotify, the songs that follow given ahead: a list changed meanwhile, no song that is not wanted is heard', async () => {
        const r = await listRun({ queue: ['a', 'b', 'c'], seconds: 10 });
        r.playAt(0);
        assert.ok(await r.sounds('a'));
        r.k.queue = ['a', 'z', 'b'];
        r.nearEnd();
        r.end();
        await wait(40);
        assert.equal(r.spo.volume, 0, 'gone on to the wrong one: silent at once');
        r.skip();
        assert.ok(await r.sounds('z'));
        assert.equal(r.spo.asks.at(-1), '/play z,b');
        // The next one is from another source now, then the level is back.
        r.k.queue = ['a', 'z', 'own1'];
        r.nearEnd();
        r.end(); await wait(40);
        assert.equal(r.spo.volume, 0);
        r.skip();
        assert.ok(await until(() => !r.spo.playing && r.spo.volume > 0));
        // Chosen elsewhere in the list: never by steps.
        r.k.queue = ['a', 'b', 'c'];
        r.playAt(0); await r.sounds('a');
        r.playAt(2);
        assert.ok(await r.sounds('c'));
        assert.equal(r.spo.asks.at(-1), '/play c');
        r.engine.stop();
    });

    await test('spotify, the songs that follow given ahead: a song Spotify passes over goes to the fallback, the one after it is not heard in its place', async () => {
        for (const queue of [['a', 'lost', 'c'], ['lost', 'c']]) {
            const warn = console.warn; console.warn = () => {};
            const r = await listRun({ queue, lost: ['lost'] });
            try {
                r.playAt(0);
                if (queue[0] === 'a') { assert.ok(await r.sounds('a')); r.skip(); }
                assert.ok(await until(() => r.fails.length === 1), queue.join());
                assert.deepEqual(r.fails, ['lost']);
                assert.ok(await until(() => !r.spo.playing && r.spo.volume > 0), 'Spotify stops, its level as it was');
                assert.ok(r.spo.asks.includes('/play lost'), 'asked for on its own, for Spotify to say why');
            } finally { console.warn = warn; r.engine.stop(); }
        }
    });

    await test('spotify, the songs that follow given ahead: in the app, not in the browser, not when the build says 0', async () => {
        assert.equal(spotifyAhead({ kind: 'tauri' }, {}), true);
        assert.equal(spotifyAhead({ kind: 'tauri' }, { VITE_SPOTIFY_AHEAD: '' }), true);
        assert.equal(spotifyAhead({ kind: 'tauri' }, { VITE_SPOTIFY_AHEAD: '0' }), false);
        assert.equal(spotifyAhead({ kind: 'web' }, {}), false);
    });

    await test('spotify, « Suivant » on a song it does not play: Spotify is asked whether it does, the fallback comes sooner, the song of before stops', async () => {
        const warn = console.warn; console.warn = () => {};
        const run = (lost, answerMs) => listRun({ queue: ['a', 'b', 'c'], lost, answerMs, place: { can: ['nextTrack', 'seek', 'pause', 'resume'] }, nextMs: 700, doubtMs: 100 });
        const r = await run(['b'], 10);
        const slow = await run([], 10);
        try {
            r.playAt(0); assert.ok(await r.sounds('a'));
            r.spo.deafNext = true; // stays on the song it plays
            const from = Date.now();
            r.skip();
            assert.ok(await until(() => r.fails.length === 1));
            assert.ok(Date.now() - from < 500, 'before the whole wait is over');
            assert.deepEqual(r.fails, ['b']);
            assert.ok(!r.spo.asks.includes('/play b'), 'not asked for: Spotify said it does not play it');
            assert.ok(await until(() => !r.spo.playing), 'the song of before is not heard under the fallback');
            // Playable, and late: waited for, asked for once.
            slow.playAt(0); assert.ok(await slow.sounds('a'));
            slow.spo.asks.length = 0;
            slow.spo.lateNext = 250;
            slow.skip();
            assert.ok(await slow.sounds('b'));
            assert.deepEqual(slow.spo.asks, ['next in place']);
        } finally { console.warn = warn; r.engine.stop(); slow.engine.stop(); }
    });

    await test('spotify, the songs that follow given ahead: Spotify says nothing of a song it does not play, it is asked for on its own and the fallback takes it', async () => {
        const warn = console.warn; console.warn = () => {};
        const r = await listRun({ queue: ['a', 'lost', 'c'], lost: ['lost'], mute: true, nudgeMs: 60 });
        try {
            r.playAt(1);
            assert.ok(await until(() => r.fails.length === 1, 1500), 'well before the wait for a sound is over');
            assert.deepEqual(r.fails, ['lost']);
            assert.deepEqual(r.spo.asks.slice(0, 2), ['/play lost,c', '/play lost']);
            assert.ok(r.spo.volume > 0);
            r.playAt(2);
            assert.ok(await r.sounds('c'), 'the song after it plays and is heard');
        } finally { console.warn = warn; r.engine.stop(); }
    });

    await test('spotify, the songs that follow given ahead: a step refused or not followed, the song is asked for as before', async () => {
        const warn = console.warn; console.warn = () => {};
        try {
            for (const how of ['refuseNext', 'deafNext']) {
                const r = await listRun({ queue: ['a', 'b', 'c'] });
                r.playAt(0); await r.sounds('a');
                r.spo[how] = true;
                r.skip();
                assert.ok(await r.sounds('b'), how);
                assert.deepEqual(r.spo.asks.slice(1), ['/next', '/play b,c']);
                assert.equal(r.fails.length, 0);
                // Paused, then on to the next one: asked for, a step would not start it.
                r.player.set({ playing: false }); r.player.audio.paused = true;
                await until(() => !r.spo.playing);
                r.skip();
                assert.ok(await r.sounds('c'));
                assert.equal(r.spo.asks.at(-1), '/play c');
                r.engine.stop();
            }
        } finally { console.warn = warn; }
    });

    await test('spotify, the bar: a click moves it twice to the same place, Spotify is asked once; another place just after is asked for too', async () => {
        const seeks = [];
        const r = await sdkRun({ onPlay: async (state) => { setTimeout(state, 40); }, onSeek: (ms) => seeks.push(ms) });
        r.play();
        assert.ok(await r.started());
        const move = (s) => { r.player.audio.currentTime = s; r.player.audio.fire('seeking'); };
        move(60); move(60);
        await wait(30);
        assert.deepEqual(seeks, [60000]);
        move(90); move(90); move(60);
        await wait(30);
        assert.deepEqual(seeks, [60000, 90000, 60000]);
        await wait(320);
        move(60);
        await wait(30);
        assert.equal(seeks.length, 4, 'the same place asked for again later is another click');
        r.engine.stop();
    });

    await test('spotify in place: « Suivant » and the bar go to the page’s player without a request; an older page or a refusal, as before', async () => {
        const warn = console.warn; console.warn = () => {};
        try {
            const go = async (place, ahead = true) => {
                const r = await listRun({ queue: ['a', 'b', 'c', 'd'], place, ahead });
                r.playAt(0); assert.ok(await r.sounds('a'));
                r.spo.asks.length = 0;
                r.skip(); assert.ok(await r.sounds('b'));
                r.player.audio.currentTime = 50; r.player.audio.fire('seeking'); r.player.audio.fire('seeking');
                await wait(60);
                return r;
            };
            const can = ['nextTrack', 'seek'];
            const r = await go({ can });
            assert.deepEqual(r.spo.asks, ['next in place', 'seek in place 50000']);
            assert.match(r.said.join('\n'), /son après \d+ ms \(suivant sur place\)[^]*déplacé à 50 s \(sur place\)/);
            r.skip(); await wait(5); r.skip(); // two quick ones
            assert.ok(await r.sounds('d'));
            assert.deepEqual(r.spo.asks.slice(2), ['next in place', 'next in place']);
            r.engine.stop();
            const old = await go({ can: [] });
            assert.deepEqual(old.spo.asks, ['/next', '/seek']);
            old.engine.stop();
            const no = await go({ can, refuse: true });
            assert.deepEqual(no.spo.asks, ['next in place', '/play b,c,d', 'seek in place 50000', '/seek']);
            assert.equal(no.fails.length, 0);
            no.engine.stop();
            const off = await go({ can }, false);
            assert.deepEqual(off.spo.asks, ['/play b', '/seek'], 'the songs not given ahead: nothing in place');
            off.engine.stop();
        } finally { console.warn = warn; }
    });

    await test('spotify, « Suivant » pressed nine times: two requests, only the last song is heard; on to another source, nothing late', async () => {
        const warn = console.warn; const warned = []; console.warn = (...x) => warned.push(x.join(' '));
        try {
            for (const [place, ahead] of [[null, true], [null, false], [{ can: ['nextTrack', 'seek', 'pause', 'resume'] }, true]]) {
                // From another source: nothing of Spotify's plays yet.
                const r = await listRun({ queue: ['own0', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], place, ahead, answerMs: 60 });
                r.playAt(0);
                for (let i = 0; i < 9; i++) { r.skip(); await wait(12); }
                assert.ok(await r.sounds('i'));
                assert.deepEqual(r.spo.asks, [ahead ? '/play a,b,c,d,e,f,g,h,i' : '/play a', '/play i']);
                assert.deepEqual(r.spo.heard.filter((x) => !x.endsWith('(silent)')), [], 'none of those passed over is heard');
                r.engine.stop();
                // A step Spotify does not follow, then on to another source before it is given up.
                const q = await listRun({ queue: ['a', 'b', 'own1', 'c'], place, ahead });
                q.playAt(0); await q.sounds('a');
                await wait(60);
                q.spo.deafNext = true;
                q.skip(); await wait(60); q.skip();
                assert.ok(await until(() => !q.spo.playing));
                const asks = q.spo.asks.length;
                await wait(250);
                assert.equal(q.spo.asks.length, asks, 'the song left behind is not asked for');
                assert.equal(q.fails.length, 0);
                q.engine.stop();
            }
            assert.ok(!warned.some((x) => /not there/.test(x)));
        } finally { console.warn = warn; }
    });

    await test('spotify by Connect: « Suivant » pressed nine times, two requests, the last song plays', async () => {
        const sp = fakeSpotify();
        const client = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl: sp.fetchImpl });
        const engine = createSpotifyEngine({ library: { spotifyServer: { id: 'sp' }, clientOf: () => client, setSpotifyPlayable: () => {} }, kaona: { isSignedIn: () => true, spotifyStatus: async () => ({ linked: true, canPlay: true, canStream: false }) }, platform: { kind: 'tauri', mobile: false }, pollMs: 40, tickMs: 10, pressMs: 25 });
        const player = fakePlayer();
        engine.setAudio(player.audio);
        engine.attach(player);
        await engine.start();
        for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) {
            player.audio.paused = false;
            player.set({ track: id, trackData: { spotify: { id, uri: 'spotify:track:' + id } }, playing: true });
            await wait(12);
        }
        assert.ok(await until(() => !player.audio.paused && sp.playing && sp.playing.id === 'i'));
        assert.equal(sp.calls.filter((c) => c.startsWith('PUT /v1/me/player/play')).length, 2);
        engine.stop();
    });

    await test('spotify in place: pause and play without a request; a pause refused leaves Spotify silent under the other source', async () => {
        const can = ['nextTrack', 'seek', 'pause', 'resume'];
        const r = await listRun({ queue: ['a', 'b'], place: { can } });
        r.playAt(0); await r.sounds('a');
        r.spo.asks.length = 0;
        r.player.audio.paused = true; r.player.set({ playing: false });
        assert.ok(await until(() => !r.spo.playing));
        r.player.audio.paused = false; r.player.set({ playing: true });
        assert.ok(await r.sounds('a'));
        assert.deepEqual(r.spo.asks, ['pause in place', 'resume in place']);
        assert.match(r.said.join('\n'), /pause \(sur place\) en \d+ ms[^]*son après \d+ ms \(reprise sur place\)/);
        r.engine.stop();
        // Told to pause, it goes on: asked for as before.
        const deaf = await listRun({ queue: ['a', 'own1'], place: { can, deafPause: true } });
        deaf.playAt(0); await deaf.sounds('a');
        deaf.spo.asks.length = 0;
        deaf.skip();
        assert.ok(await until(() => !deaf.spo.playing));
        assert.deepEqual(deaf.spo.asks, ['pause in place', '/pause']);
        deaf.engine.stop();
        const q = await listRun({ queue: ['a', 'own1', 'b'] });
        q.playAt(0); await q.sounds('a');
        await wait(60);
        q.spo.refusePause = true;
        q.skip();
        assert.ok(await until(() => q.spo.volume === 0), 'still playing at Spotify, not heard');
        q.spo.refusePause = false;
        await wait(60);
        q.skip();
        assert.ok(await q.sounds('b'), 'its level is back with the next song');
        q.engine.stop();
    });

    await test('spotify relay: the page says what it does in place, does it and answers; the two copies are the same', async () => {
        const page = fs.readFileSync(new URL('../public/sp-relay.js', import.meta.url), 'utf8');
        assert.equal(fs.readFileSync(new URL('../video/public/sp-relay.js', import.meta.url), 'utf8'), page);
        const had = { window: globalThis.window, document: globalThis.document };
        const origin = 'https://relay.test';
        const did = [];
        let refuse = false;
        const hear = new Set();
        const pageHears = [];
        const inPage = { postMessage: (data) => setTimeout(() => { for (const f of pageHears) f({ origin: 'http://tauri.localhost', source: appWindow, data }); }, 0) };
        const appWindow = { postMessage: (data, to) => { if (to === 'http://tauri.localhost') setTimeout(() => { for (const f of [...hear]) f({ origin, source: inPage, data }); }, 0); }, addEventListener: (_, f) => hear.add(f), removeEventListener: (_, f) => hear.delete(f) };
        class Player { addListener() {} async connect() { return true; } async nextTrack() { did.push('next'); if (refuse) throw new Error('no'); } async seek(ms) { did.push(ms); } async pause() { did.push('pause'); } async resume() { did.push('resume'); } async setVolume() {} }
        const load = (text) => vm.runInNewContext(text, { window: { parent: appWindow, Spotify: { Player }, addEventListener: (_, f) => { pageHears.length = 0; pageHears.push(f); } }, setTimeout, JSON, Math, Number, String, Promise, Object, Error });
        try {
            globalThis.window = appWindow;
            const run = async (text) => {
                globalThis.document = { createElement: () => ({ style: {}, setAttribute() {}, remove() {}, contentWindow: inPage }), body: { append() { load(text); } } };
                const p = createRelayPlayer({ name: 'x', getToken: async () => 't', url: origin + '/sp-relay.html' });
                assert.equal(await p.connect(), true);
                return p;
            };
            const p = await run(page);
            assert.ok(['nextTrack', 'seek', 'pause', 'resume'].every((x) => p.can(x)) && !p.can('previousTrack'));
            await p.nextTrack(); await p.seek(61234.5); await p.pause(); await p.resume();
            assert.deepEqual(did, ['next', 61235, 'pause', 'resume']);
            refuse = true;
            await assert.rejects(p.nextTrack());
            p.disconnect();
            const before = await run(page.replace(", can: CAN", ''));
            assert.equal(before.can('nextTrack'), false, 'a page of before says nothing');
            before.disconnect();
        } finally { Object.assign(globalThis, had); if (!had.window) delete globalThis.window; if (!had.document) delete globalThis.document; }
    });
}
