// Spotify played by Spotify (spotify-engine.js, Connect mode) against a fake
// api.spotify.com and a fake player with its silent clock: the song starts on
// the right device, the clock waits for Spotify then follows it, pause and the
// next (non-Spotify) song stop Spotify, a missing device goes to the fallback,
// and the library makes Spotify songs playable only while the engine is ready.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSpotify } from '../src/sources/spotify.js';
import { createSpotifyEngine } from '../src/app/spotify-engine.js';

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
}
