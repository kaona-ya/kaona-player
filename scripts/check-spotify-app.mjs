// The iPhone's Spotify app, driven from Kaona (src/app/spotify-app.js), against
// a fake Web API: a Spotify song and the Spotify songs after it go to the
// phone's Spotify app (woken by the SDK when it does not run), Kaona pauses,
// Spotify shows as a device and takes the commands; a link without the
// playback scopes, or Spotify refusing, leaves the song to the fallback.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSpotifyApp, spotifyTrackId, pollDelay } from '../src/app/spotify-app.js';
import { createLatencyProbe } from '../src/app/spotify-latency.js';
import { retryAfterMs, spotifyBlocked, spotifyPausedUntil, resetSpotifyPause, pauseSpotify } from '../src/sources/spotify.js';
import { createSpotifyRemote } from '../src/hosts/spotify-remote.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const until = async (test, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await new Promise((r) => setTimeout(r, 10)); } return false; };

const SID = { s1: '4uLU6hMCjMI75M1A2tKUQC', s2: '0DiWol3AO6WpXZgp0goxAV', s3: '2takcwOaAZWiXQijPHIx7B' };
const tracks = {
    s1: { title: 'One More Time', service: 'spotify', permalinkUrl: `https://open.spotify.com/track/${SID.s1}` },
    s2: { title: 'Aerodynamic', service: 'spotify', subId: SID.s2 },
    y1: { title: 'Lever', service: 'jellyfin' },
    s3: { title: 'Digital Love', service: 'spotify', permalinkUrl: `https://open.spotify.com/intl-fr/track/${SID.s3}` },
};

function fakePlayer(ids) {
    const calls = [];
    let pos = 0;
    let playing = false;
    return {
        calls,
        state: () => ({ track: ids[pos], playing, time: 0 }),
        queue: () => ({ user: [], next: ids.slice(pos + 1) }),
        play: () => { calls.push('play'); playing = true; },
        pause: () => { calls.push('pause'); playing = false; },
        playNext: (l) => calls.push('playNext:' + l.join(',')),
        next: () => calls.push('next'),
        seek: (s) => calls.push('seek:' + s),
        go: (i) => { pos = i; },
    };
}

// The Web API as the app calls it: devices, player, play, pause, next.
function fakeSpotify({ devices = [], refuse = null } = {}) {
    const calls = [];
    const st = { device: null, uri: '', playing: false, progress: 0 };
    const json = (status, body) => ({ ok: status < 300, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
    const fetchImpl = async (href, opts = {}) => {
        const u = new URL(href);
        const route = `${opts.method || 'GET'} ${u.pathname.replace(/^\/v1/, '')}`;
        calls.push({ route, query: Object.fromEntries(u.searchParams), body: opts.body ? JSON.parse(opts.body) : null, auth: opts.headers.Authorization });
        if (refuse && route === 'PUT /me/player/play') return json(403, { error: { status: 403, message: 'Player command failed: Premium required', reason: refuse } });
        if (route === 'GET /me/player/devices') return json(200, { devices });
        if (route === 'GET /me/player') return st.device ? json(200, { device: st.device, is_playing: st.playing, progress_ms: st.progress, item: { uri: st.uri, name: 'One More Time', duration_ms: 320000, artists: [{ name: 'Daft Punk' }], album: { images: [{ url: 'https://i.scdn.co/image/omt' }] } } }) : json(204);
        if (route === 'PUT /me/player/play') {
            const body = opts.body ? JSON.parse(opts.body) : null;
            const d = devices.find((x) => x.id === u.searchParams.get('device_id'));
            if (!d) return json(404, { error: { status: 404, message: 'Device not found' } });
            st.device = d;
            if (body && body.uris) { st.uri = body.uris[0]; st.progress = body.position_ms || 0; }
            st.playing = true;
            return json(204);
        }
        if (route === 'PUT /me/player') {
            // Spotify's transfer: the session goes on on another device.
            const body = opts.body ? JSON.parse(opts.body) : {};
            const d = devices.find((x) => x.id === (body.device_ids || [])[0]);
            if (!d) return json(404, { error: { status: 404, message: 'Device not found' } });
            st.device = d;
            if (body.play) st.playing = true;
            return json(204);
        }
        if (route === 'PUT /me/player/pause') {
            if (st.device && !devices.some((x) => x.id === st.device.id)) return json(404, { error: { status: 404, message: 'Device not found' } });
            st.playing = false;
            return json(204);
        }
        // A device named that Spotify no longer lists: 404, as for every command.
        if (route === 'POST /me/player/next') return u.searchParams.get('device_id') && !devices.some((x) => x.id === u.searchParams.get('device_id')) ? json(404, { error: { status: 404, message: 'Device not found' } }) : json(204);
        if (route === 'POST /me/player/queue') return json(204);
        if (route === 'PUT /me/player/shuffle' || route === 'PUT /me/player/repeat') return st.device ? json(204) : json(404, { error: { status: 404 } });
        if (route === 'PUT /me/player/seek') return json(204); // Spotify still says the old place for a moment
        return json(404, { error: { status: 404, message: 'no route ' + route } });
    };
    // What the SDK does: Spotify opens on the song, plays it, Kaona comes back.
    const wake = ({ uri }) => {
        const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
        devices.push(phone);
        st.device = phone;
        st.uri = uri;
        st.playing = true;
        st.progress = 1200;
    };
    return { calls, fetchImpl, wake, st, devices };
}

// The App Remote as spotify-app.js sees it (src/hosts/spotify-remote.js): a link, commands, pushed state.
function fakeAppRemote({ refuse = false, refuseTimes = 0, silent = false } = {}) {
    const calls = [];
    const links = [];
    const stateW = new Set();
    const linkW = new Set();
    let current = null;
    const ar = {
        connected: false, calls, links, tries: 0, silent,
        async connect(o) { ar.tries++; if (refuse || ar.tries <= refuseTimes) throw new Error('Connection refused'); links.push(o); ar.connected = true; return true; },
        disconnect() { ar.connected = false; return Promise.resolve(); },
        async call(op, args = {}) {
            if (!ar.connected) throw new Error('pas relié');
            calls.push({ op, args });
            // The app gone quiet: spotify-remote.js gives up after its time limit.
            if (ar.silent) throw Object.assign(new Error('App Remote: ' + op + ' sans réponse'), { remote: true, timeout: true });
            if (op === 'state') return current || { uri: '', paused: true };
            return true;
        },
        onState(fn) { stateW.add(fn); return () => stateW.delete(fn); },
        onLink(fn) { linkW.add(fn); return () => linkW.delete(fn); },
        push(s) { current = s; for (const w of stateW) w(s); },
        drop() { ar.connected = false; for (const w of linkW) w(false, 'gone'); },
    };
    return ar;
}

// The player as the screens hear it (packages/music-player: state(), pause(), notify(), on()): its state goes through
// the transport when there is one, its own <audio> otherwise, and its full screen is only drawn when it notifies.
function notifyingPlayer(ids) {
    let pos = 0;
    let heard = false; // its own <audio> sounds
    const listeners = new Set();
    const p = {
        app: null,
        said: [], // what each notification told the screens: [song, playing, loading]
        state: () => { const T = p.app && p.app.transport(); return { track: ids[pos], playing: T ? !T.paused() : heard, loading: T ? T.loading() : false, time: 0, repeat: 'off', shuffle: false }; },
        queue: () => ({ now: ids[pos], user: [], next: ids.slice(pos + 1) }),
        notify: () => { const st = p.state(); p.said.push([st.track, st.playing, st.loading]); for (const fn of listeners) fn(st); if (p.app) p.app.onEvent('state', st); },
        on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        start: () => { heard = true; p.notify(); return p.app.onEvent('play', { trackId: ids[pos] }); },
        pause: () => { const T = p.app && p.app.transport(); if (T) T.pause(); else heard = false; p.notify(); },
        playNext: (l) => { ids.splice(pos + 1, 0, ...l); },
        next: () => { pos++; p.notify(); },
        get last() { return p.said[p.said.length - 1]; },
    };
    return p;
}

const kaonaWith = (canPlay) => ({
    spotifyToken: async () => ({ accessToken: 'sp-at', apiBase: 'https://api.spotify.test/v1', clientId: 'kaona-client', canPlay }),
});
const library = { getTrackSync: (id) => tracks[id] || null, setSpotifyPlayable: (fn) => { library.playable = fn; } };

export async function spotifyAppTests(test) {
    await test('spotify app: the Spotify id of a Kaona track', () => {
        assert.equal(spotifyTrackId(tracks.s1), SID.s1);
        assert.equal(spotifyTrackId(tracks.s2), SID.s2);
        assert.equal(spotifyTrackId(tracks.s3), SID.s3);
        assert.equal(spotifyTrackId(tracks.y1), '');
        assert.equal(spotifyTrackId(null), '');
    });

    const saveGlobals = { localStorage: globalThis.localStorage, document: globalThis.document };
    globalThis.document = { visibilityState: 'visible', addEventListener() {} };
    try {
        await test('spotify app: the songs go to the phone’s Spotify app, woken by the SDK, then driven from Kaona', async () => {
            globalThis.localStorage = memoryStorage();
            const sp = fakeSpotify();
            const player = fakePlayer(['s1', 's2', 'y1', 's3']);
            const wakes = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: true, wake: (m) => { wakes.push(m); setTimeout(() => sp.wake(m), 20); } });
            app.start();
            assert.ok(await until(() => app.ready), 'ready once the token says canPlay');
            assert.ok(library.playable && library.playable(), 'Spotify songs play at once in Kaona (no YouTube search first)');
            const seen = [];
            app.watch((d) => seen.push(d));

            assert.equal(app.onEvent('play', { trackId: 's1' }), true, 'Spotify takes a Spotify song');
            assert.deepEqual(player.calls, ['pause'], 'Kaona pauses at once');
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')), 'played on the phone');
            assert.deepEqual(wakes, [{ clientId: 'kaona-client', uri: `spotify:track:${SID.s1}` }], 'the app was woken on the song');
            const play = sp.calls.find((c) => c.route === 'PUT /me/player/play');
            assert.equal(play.query.device_id, 'iphone-1');
            assert.deepEqual(play.body.uris, [`spotify:track:${SID.s1}`, `spotify:track:${SID.s2}`, `spotify:track:${SID.s3}`], 'the Spotify songs that follow, a song of another source left out (screen locked, Next must go on)');
            assert.ok(play.body.position_ms >= 1200 + 300 && play.body.position_ms < 1200 + 3000, 'on from where the woken app is, plus the time gone since it was read (the start heard twice)');
            assert.equal(play.auth, 'Bearer sp-at');
            assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('kaona:spotify-device')), { id: 'iphone-1', name: 'iPhone de Noé' });

            assert.equal(seen.filter(Boolean)[0].state.track.title, 'One More Time', 'shown at once, before Spotify answers');
            assert.ok(await until(() => seen.some((d) => d && d.state.playing && d.device)), 'Spotify shows as a device that plays');
            const d = seen.filter((x) => x && x.device).pop();
            assert.equal(d.kind, 'spotify');
            assert.equal(d.device, 'iPhone de Noé');
            assert.deepEqual(d.state.track, { ref: `spotify:track:${SID.s1}`, title: 'One More Time', artist: 'Daft Punk', album: '', cover: 'https://i.scdn.co/image/omt' });
            // Kaona's controls on Spotify's song (18 Nov.): what comes next, shuffle and repeat.
            assert.deepEqual(d.state.upNext.map((u) => [u.ref, u.title]), [[`spotify:track:${SID.s2}`, 'Aerodynamic'], [`spotify:track:${SID.s3}`, 'Digital Love']], '« À suivre »: the songs sent after it');
            assert.equal(d.state.repeat, 'off');
            await app.command('shuffle', { value: true });
            assert.ok(sp.calls.some((c) => c.route === 'PUT /me/player/shuffle' && c.query.state === 'true'));
            await app.command('repeat', { mode: 'one' });
            assert.ok(sp.calls.some((c) => c.route === 'PUT /me/player/repeat' && c.query.state === 'track'));

            // A move in the song: the bar is there at once, and stays though Spotify says the old place (18 Nov.).
            await app.command('seek', { seconds: 100 });
            assert.ok(Math.abs(seen.filter(Boolean).pop().state.positionMs - 100000) < 1500, 'at once');
            await app.command('next');
            assert.ok(sp.calls.some((c) => c.route === 'POST /me/player/next' && c.query.device_id === 'iphone-1'));

            // Paused, then Spotify asleep in the background (nothing plays, 204): the session stays,
            // paused on its song (18 Nov.: « en cours » went back to Kaona's old song).
            await app.command('pause');
            sp.st.progress = 64000;
            sp.st.device = null;
            sp.devices.length = 0;
            sp.st.playing = false;
            sp.calls.length = 0;
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'GET /me/player'), 5000), 'asked again');
            await new Promise((r) => setTimeout(r, 50));
            assert.ok(app.session, 'the session stays');
            const paused = seen.filter(Boolean).pop();
            assert.equal(paused.state.playing, false);
            assert.equal(paused.state.track.ref, `spotify:track:${SID.s1}`);
            // Play: Spotify is gone (404), woken on that song, then the same list from it, where it was.
            sp.st.progress = 0;
            {
                const before = wakes.length;
                const list = sp.calls.length;
                await app.command('play');
                assert.equal(wakes.length, before + 1, 'woken again');
                const again = sp.calls.slice(list).filter((c) => c.route === 'PUT /me/player/play' && c.body && c.body.uris).pop();
                assert.ok(again, 'the list sent again');
                assert.equal(again.body.uris[0], `spotify:track:${SID.s1}`);
            }

            // Kaona plays a song of another source itself: Spotify pauses.
            player.go(2);
            assert.equal(app.onEvent('play', { trackId: 'y1' }), false);
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/pause')), 'Spotify paused');
            assert.equal(app.session, null);
            app.stop();
        });

        await test('spotify app: ten Spotify songs asked in a row go through one wake of the Spotify app, not one each', async () => {
            globalThis.localStorage = memoryStorage();
            const sp = fakeSpotify();
            const ids = Array.from({ length: 10 }, (_, i) => `t${i}`);
            const many = {};
            ids.forEach((id, i) => { many[id] = { title: `Titre ${i}`, service: 'spotify', subId: String(i).padStart(22, 'a') }; });
            const lib = { getTrackSync: (id) => many[id] || null, setSpotifyPlayable: () => {} };
            const player = fakePlayer(ids);
            const wakes = [];
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: true, wake: (m) => { wakes.push(m); setTimeout(() => sp.wake(m), 20); } });
            app.start();
            assert.ok(await until(() => app.ready));
            for (const id of ids) app.onEvent('play', { trackId: id });
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')), 'played on the phone');
            assert.equal(wakes.length, 1, 'ten songs asked at once: one wake');
            // The phone vanishes from the devices while Spotify plays (a 404): no second wake, the song goes to the fallback.
            sp.devices.length = 0;
            sp.st.playing = true;
            app.onEvent('play', { trackId: 't9' });
            await new Promise((r) => setTimeout(r, 150));
            assert.equal(wakes.length, 1, 'Spotify alive and playing: never woken again');
            app.stop();
        });

        await test('spotify app: « Titres likés », a song shown as its Jellyfin copy goes to Spotify as its liked Spotify copy (2 songs sent, Next went back to the first)', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            const lib = { ...library, spotifyTwin: (id) => (id === 'y1' ? 's3' : null) };
            const player = fakePlayer(['s1', 'y1', 's2']);
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')));
            assert.deepEqual(sp.calls.find((c) => c.route === 'PUT /me/player/play').body.uris, [`spotify:track:${SID.s1}`, `spotify:track:${SID.s3}`, `spotify:track:${SID.s2}`], 'the Jellyfin copy as its Spotify like, in its place');
            app.stop();
        });

        await test('spotify app: Spotify not open on the phone: no switch to it, the fallback plays the song at once, said once', async () => {
            globalThis.localStorage = memoryStorage();
            const sp = fakeSpotify();
            const player = fakePlayer(['s1', 's2']);
            const wakes = [];
            const released = [];
            const toasts = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: (m) => wakes.push(m), release: (type, data) => released.push([type, data.trackId]), toast: (t) => toasts.push(t) });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => released.length), 'the fallback gets the song back');
            assert.deepEqual(released, [['error', 's1']]);
            assert.deepEqual(wakes, [], 'Spotify never opened');
            assert.ok(!sp.calls.some((c) => c.route === 'PUT /me/player/play'), 'nothing sent to Spotify');
            app.onEvent('play', { trackId: 's2' });
            assert.ok(await until(() => released.length === 2));
            assert.equal(toasts.length, 1, 'said once');
            app.stop();
        });

        await test('spotify app: Spotify not installed on the phone: said at once, no 30 s wait, the fallback gets the song', async () => {
            globalThis.localStorage = memoryStorage();
            const sp = fakeSpotify();
            const player = fakePlayer(['s1', 's2']);
            const win = {};
            const ar = createSpotifyRemote({ send: async () => {}, win });
            const released = [];
            const toasts = [];
            const wakes = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: true, appRemote: ar,
                wake: (m) => { wakes.push(m); setTimeout(() => win.__kaonaSpotify({ event: 'wake', installed: false }), 20); },
                release: (type, data) => released.push([type, data.trackId]), toast: (t) => toasts.push(t) });
            app.start();
            assert.ok(await until(() => app.ready));
            const t0 = Date.now();
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => released.length), 'the fallback gets the song back');
            assert.ok(Date.now() - t0 < 2000, 'at once');
            assert.deepEqual(released, [['error', 's1']]);
            assert.match(toasts[0], /installée/);
            // Asked again: a new wake (Spotify may have been installed meanwhile).
            app.onEvent('play', { trackId: 's2' });
            assert.ok(await until(() => released.length === 2));
            assert.equal(wakes.length, 2);
            app.stop();
        });

        await test('spotify app: Spotify already known, no wake; a followed playlist; refused, the fallback plays the song', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: false }] });
            const player = fakePlayer(['s2', 's3']);
            const wakes = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: (m) => wakes.push(m) });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.onEvent('error', { trackId: 's2', reason: 'youtube' }), true);
            assert.ok(await until(() => app.session), 'playing in Spotify');
            assert.deepEqual(wakes, [], 'no wake: the phone was listed');
            assert.deepEqual(player.calls, [], 'an error: nothing to pause');

            // A followed playlist (no songs given to Kaona): Spotify plays it.
            const d = await app.playContext('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M');
            assert.equal(d.name, 'iPhone de Noé');
            const ctxPlay = sp.calls.filter((c) => c.route === 'PUT /me/player/play').pop();
            assert.deepEqual(ctxPlay.body, { context_uri: 'spotify:playlist:37i9dQZF1DXcBWIGoYBM5M' });
            assert.equal(ctxPlay.query.device_id, 'iphone-1');

            // Without Premium, Spotify refuses: back to the fallback, once.
            const refused = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }], refuse: 'PREMIUM_REQUIRED' });
            const released = [];
            const toasts = [];
            const app2 = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: refused.fetchImpl, wake: () => {}, release: (type, data) => released.push([type, data.trackId]), toast: (t) => toasts.push(t) });
            app2.start();
            assert.ok(await until(() => app2.ready));
            assert.equal(app2.onEvent('error', { trackId: 's2', reason: 'youtube' }), true);
            assert.ok(await until(() => released.length), 'the fallback gets the error back');
            assert.deepEqual(released, [['error', 's2']]);
            assert.match(toasts[0], /Premium/);
            assert.equal(app2.onEvent('error', { trackId: 's2', reason: 'youtube' }), false, 'not asked again for that song');
            app.stop();
            app2.stop();
        });

        await test('spotify app: remote control mode, a Connect device chosen in Kaona plays and is driven from it, the Spotify app never woken', async () => {
            globalThis.localStorage = memoryStorage();
            const pc = { id: 'pc-1', name: 'Bureau', type: 'Computer', is_active: false };
            const box = { id: 'spk-1', name: 'Enceinte', type: 'Speaker', is_active: false, is_restricted: true };
            const sp = fakeSpotify({ devices: [pc, box] });
            const player = fakePlayer(['s1', 's2']);
            const wakes = [];
            const released = [];
            const toasts = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: true,
                wake: (m) => wakes.push(m), release: (type, data) => released.push([type, data.trackId]), toast: (t) => toasts.push(t) });
            app.start();
            assert.ok(await until(() => app.ready));

            // The devices awake, for « Écouter sur »: the restricted one said so and refused.
            const list = await app.devices();
            assert.deepEqual(list.map((d) => [d.id, d.type, d.restricted, d.chosen]), [['pc-1', 'Computer', false, false], ['spk-1', 'Speaker', true, false]]);
            await assert.rejects(app.useDevice('spk-1'), /Enceinte/);
            assert.equal(app.target, null);
            const chosen = await app.useDevice('pc-1');
            assert.deepEqual(chosen, { id: 'pc-1', name: 'Bureau' });
            assert.equal(app.target.id, 'pc-1', 'kept on this device');

            // A Spotify song: played on the computer, not on the phone, no wake.
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => app.session && !app.session.starting), 'playing on the computer');
            const play = sp.calls.find((c) => c.route === 'PUT /me/player/play');
            assert.equal(play.query.device_id, 'pc-1');
            assert.deepEqual(play.body.uris, [`spotify:track:${SID.s1}`, `spotify:track:${SID.s2}`]);
            const shown = [];
            app.watch((d) => shown.push(d));
            assert.ok(await until(() => shown.some((d) => d && d.device === 'Bureau')), 'the device that plays is named');

            // Pause, play, a move in the song: each to the computer.
            await app.command('pause');
            await app.command('play');
            await app.command('seek', { seconds: 95 });
            for (const r of ['PUT /me/player/pause', 'PUT /me/player/seek']) {
                const c = sp.calls.filter((x) => x.route === r).pop();
                assert.equal(c.query.device_id, 'pc-1', r + ' to the chosen device');
            }
            assert.equal(sp.calls.filter((x) => x.route === 'PUT /me/player/seek').pop().query.position_ms, '95000');

            // The computer switched off: play refused (404), no wake, the choice kept.
            sp.devices.splice(0, 1);
            await assert.rejects(app.command('play'), /Bureau/);
            assert.equal(app.target.id, 'pc-1', 'the choice stays: the next songs never fall back to waking the phone');
            await assert.rejects(app.command('play'), /Bureau/, 'asked again: still no wake');

            // The next Spotify song while it is off: the fallback plays it, still no wake.
            app.onEvent('play', { trackId: 's2' });
            assert.ok(await until(() => released.length), 'the fallback plays it');
            assert.deepEqual(released, [['error', 's2']]);
            assert.match(toasts.pop(), /Bureau/);
            assert.deepEqual(wakes, [], 'the Spotify app was never opened');
            app.stop();
        });

        await test('spotify app: remote control mode with the App Remote linked: let go when a device is chosen, the device driven by the Web API, linked again back on this phone', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const pc = { id: 'pc-1', name: 'Bureau', type: 'Computer', is_active: false };
            const sp = fakeSpotify({ devices: [phone, pc] });
            const ar = fakeAppRemote();
            const player = fakePlayer(['s1', 's2']);
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => ar.connected && app.session && !app.session.starting), 'on this phone: linked');
            await app.useDevice('pc-1');
            assert.equal(ar.connected, false, 'let go once the computer is chosen');
            const before = ar.calls.length;
            await app.command('pause');
            await app.command('seek', { seconds: 30 });
            assert.equal(ar.calls.length, before, 'nothing to the App Remote');
            assert.equal(sp.calls.filter((x) => x.route === 'PUT /me/player/seek').pop().query.device_id, 'pc-1', 'the computer by the Web API');
            await new Promise((r) => setTimeout(r, 800));
            assert.equal(ar.connected, false, 'not linked again by a look while the computer is chosen');
            await app.useDevice(null);
            assert.equal(app.target, null);
            assert.ok(await until(() => ar.connected), 'back on this phone: linked again');
            app.stop();
        });

        await test('spotify app: remote control mode, a song Spotify plays on the phone moves to the chosen device (transfer)', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone' }));
            const phone = { id: 'iphone-1', name: 'iPhone', type: 'Smartphone', is_active: true };
            const pc = { id: 'pc-1', name: 'Bureau', type: 'Computer', is_active: false };
            const sp = fakeSpotify({ devices: [phone, pc] });
            const player = fakePlayer(['s1']);
            const wakes = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: true, wake: (m) => wakes.push(m) });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && !app.session.starting && app.session.device.id === 'iphone-1'));
            const list = await app.devices();
            assert.ok(list.find((d) => d.id === 'iphone-1').phone, 'the phone is known as such');
            await app.useDevice('pc-1');
            const tr = sp.calls.filter((c) => c.route === 'PUT /me/player').pop();
            assert.deepEqual(tr.body, { device_ids: ['pc-1'], play: true });
            assert.equal(app.session.device.id, 'pc-1');
            // And back to the phone, awake: the same transfer the other way.
            await app.useDevice(null);
            assert.deepEqual(sp.calls.filter((c) => c.route === 'PUT /me/player').pop().body.device_ids, ['iphone-1']);
            assert.equal(app.target, null);
            assert.deepEqual(wakes, []);
            app.stop();
        });

        await test('spotify app: the user’s own copy (Jellyfin) plays before Spotify when started there; once Spotify plays, it gets the whole list', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            const jf = { id: 'sub:jf:42', source: 'sub', title: 'Digital Love' };
            const own = { s3: jf };          // known to the library already
            const found = { s1: { id: 'sub:jf:7', source: 'sub' } }; // found by a search
            const lib = {
                ...library,
                activeAlternative: (t) => own[Object.keys(tracks).find((k) => tracks[k] === t)] || null,
                localCopy: async (id) => { if (found[id]) { own[id] = found[id]; return found[id]; } return null; },
            };
            const player = fakePlayer(['s2', 's3', 's1']);
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));

            assert.equal(app.onEvent('play', { trackId: 's3' }), false, 'a song he has: Kaona plays his copy');
            assert.equal(app.onEvent('play', { trackId: 's2' }), true);
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')));
            assert.deepEqual(sp.calls.find((c) => c.route === 'PUT /me/player/play').body.uris, [`spotify:track:${SID.s2}`, `spotify:track:${SID.s3}`, `spotify:track:${SID.s1}`], 'Spotify gets the songs he has too: with the screen locked, Kaona cannot take over');

            // Not known yet, found by the search: back to Kaona, from his copy.
            player.go(2);
            const before = sp.calls.length;
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => player.calls.includes('playNext:s1')), 'the song again, now resolved to his copy');
            assert.equal(sp.calls.slice(before).filter((c) => c.route === 'PUT /me/player/play').length, 0, 'nothing sent to Spotify');
            app.stop();
        });

        await test('spotify app: a link without the playback scopes leaves Spotify songs to the fallback', async () => {
            globalThis.localStorage = memoryStorage();
            const sp = fakeSpotify();
            const app = createSpotifyApp({ library, kaona: kaonaWith(false), getPlayer: () => fakePlayer(['s1']), fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            await new Promise((r) => setTimeout(r, 30));
            assert.equal(app.ready, false);
            assert.equal(app.onEvent('play', { trackId: 's1' }), false);
            const offApp = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1']), fetchImpl: sp.fetchImpl, wake: () => {}, enabled: false });
            offApp.start();
            assert.equal(offApp.onEvent('play', { trackId: 's1' }), false, 'off outside the iPhone');
            assert.equal(sp.calls.length, 0);
            app.stop();
            offApp.stop();
        });

        await test('spotify app: the songs after the list go to Spotify’s queue, and at its end Kaona plays on', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            // « Titres likés »: s3 not known yet when s1 is sent, y1 of another source after it.
            const known = new Set(['s1', 's2', 'y1']);
            const lib = { getTrackSync: (id) => (known.has(id) ? tracks[id] : null), setSpotifyPlayable() {} };
            const ids = ['s1', 's2', 's3', 'y1'];
            const player = fakePlayer(ids);
            player.contextIds = () => ids.slice();
            player.playTracks = (l, i) => { player.calls.push(`playTracks:${l[i]}`); return true; };
            const st0 = player.state;
            player.state = () => ({ ...st0(), ctx: { key: 'liked', name: 'Titres likés' } });
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')));
            assert.deepEqual(sp.calls.find((c) => c.route === 'PUT /me/player/play').body.uris, [`spotify:track:${SID.s1}`, `spotify:track:${SID.s2}`]);
            let last = null;
            app.watch((d) => { last = d; });
            assert.ok(await until(() => last && last.state.durationMs === 320000), 'Spotify’s first report');
            known.add('s3');
            // Spotify on the last song sent: the next Spotify song goes to its queue.
            Object.assign(sp.st, { uri: `spotify:track:${SID.s2}`, progress: 318500, playing: true });
            await app.command('play');
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'POST /me/player/queue')), 'queued at Spotify');
            assert.equal(sp.calls.find((c) => c.route === 'POST /me/player/queue').query.uri, `spotify:track:${SID.s3}`);
            assert.ok(await until(() => last && last.state.upNext.some((u) => u.ref === `spotify:track:${SID.s3}`)), 'shown in « À suivre »');
            assert.ok(!player.calls.some((c) => c.startsWith('playTracks')), 'Kaona waits meanwhile');
            // s3 to its end, then Spotify stops on it: Kaona plays y1, the song after it.
            Object.assign(sp.st, { uri: `spotify:track:${SID.s3}`, progress: 318500, playing: true });
            await app.command('play');
            assert.ok(await until(() => last && last.state.track.ref === `spotify:track:${SID.s3}`));
            Object.assign(sp.st, { progress: 0, playing: false });
            await app.command('shuffle', { value: false });
            assert.ok(await until(() => player.calls.includes('playTracks:y1')), 'Kaona goes on from the song after');
            assert.equal(app.session, null, 'Spotify’s session over');
            app.stop();
        });

        await test('spotify app: back after the screen was locked, a list played to its end goes on in Kaona', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const lib = { getTrackSync: (id) => (tracks[id] ? { ...tracks[id], duration: 320 } : null), setSpotifyPlayable() {} };
            const ids = ['s1', 's2', 'y1'];
            const player = fakePlayer(ids);
            player.contextIds = () => ids.slice();
            player.playTracks = (l, i) => { player.calls.push(`playTracks:${l[i]}`); return true; };
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            let last = null;
            app.watch((d) => { last = d; });
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')));
            assert.ok(await until(() => last && last.device && last.state.playing && sp.calls.filter((c) => c.route === 'GET /me/player').length > 0));
            // Locked for a quarter of an hour: Spotify played s1 and s2, then stopped at the top of s2.
            Object.assign(sp.st, { uri: `spotify:track:${SID.s2}`, progress: 0, playing: false });
            const realNow = Date.now;
            Date.now = () => realNow() + 15 * 60 * 1000;
            try {
                await app.command('shuffle', { value: false });
                assert.ok(await until(() => player.calls.includes('playTracks:y1')), 'Kaona goes on with y1');
            } finally { Date.now = realNow; }
            app.stop();
        });

        await test('spotify app: paused by him in the middle of the list, Kaona does not take over', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const lib = { getTrackSync: (id) => (tracks[id] ? { ...tracks[id], duration: 320 } : null), setSpotifyPlayable() {} };
            const ids = ['s1', 's2', 'y1'];
            const player = fakePlayer(ids);
            player.contextIds = () => ids.slice();
            player.playTracks = (l, i) => { player.calls.push(`playTracks:${l[i]}`); return true; };
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            let last = null;
            app.watch((d) => { last = d; });
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')));
            assert.ok(await until(() => last && last.device && last.state.playing && sp.calls.filter((c) => c.route === 'GET /me/player').length > 0));
            Object.assign(sp.st, { uri: `spotify:track:${SID.s1}`, progress: 1500, playing: false });
            await app.command('shuffle', { value: false });
            assert.ok(await until(() => last && !last.state.playing));
            await new Promise((r) => setTimeout(r, 200));
            assert.ok(!player.calls.some((c) => c.startsWith('playTracks')), 'still Spotify’s, paused');
            assert.ok(app.session, 'the session stays');
            app.stop();
        });

        await test('spotify app (12 Dec.): Spotify looked at every 15 s in the middle of a song, every 3 s near its end or just after a change', () => {
            assert.equal(pollDelay({ playing: true, positionMs: 60000, durationMs: 240000 }), 15000, 'mid-song');
            assert.equal(pollDelay({ playing: true, positionMs: 225000, durationMs: 240000 }), 3000, 'near its end: the next song, the end of the list');
            assert.equal(pollDelay({ playing: false, positionMs: 235000, durationMs: 240000 }), 15000, 'paused, even near the end');
            assert.equal(pollDelay({ playing: true, positionMs: 60000, durationMs: 240000, recent: true }), 3000, 'just sent, a command, a move');
            assert.equal(pollDelay({ playing: true, positionMs: 0, durationMs: 0 }), 15000, 'length unknown');
        });

        await test('spotify app (11 Dec.): Retry-After read in seconds or as a date, half an hour without it', () => {
            const h = (v) => ({ get: (k) => (k === 'Retry-After' ? v : null) });
            assert.equal(retryAfterMs(h('52105')), 52105000);
            const at = Date.now() + 2 * 3600000;
            const ms = retryAfterMs(h(new Date(at).toUTCString()));
            assert.ok(Math.abs(ms - 2 * 3600000) < 2000, 'an HTTP date');
            assert.equal(retryAfterMs(h(null)), 30 * 60000, 'missing (CORS)');
            assert.equal(retryAfterMs(undefined), 30 * 60000, 'no headers at all (the fakes)');
            assert.equal(retryAfterMs(h('bientôt')), 30 * 60000, 'unreadable');
        });

        await test('spotify app (11 Dec.): a 429 keeps the shared pause; nothing asked until then, the session ends instead of asking every 3 s', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            let quota = false;
            let sent = 0;
            const fetchImpl = async (href, opts) => {
                sent++;
                if (quota) return { ok: false, status: 429, headers: { get: (k) => (k === 'Retry-After' ? '7200' : null) }, text: async () => JSON.stringify({ error: { status: 429, message: 'API rate limit exceeded' } }) };
                return sp.fetchImpl(href, opts);
            };
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl, switchApp: false, wake: () => {} });
            try {
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && sp.calls.some((c) => c.route === 'PUT /me/player/play')), 'playing in Spotify');
            quota = true;
            assert.ok(await until(() => !app.session, 5000), 'a pause longer than IDLE_MS (2 h) on its look ends the session');
            assert.ok(spotifyBlocked(), 'the pause is the shared one (sources/spotify.js)');
            const left = spotifyPausedUntil() - Date.now();
            assert.ok(left > 7100000 && left <= 7200000, 'for as long as Retry-After says');
            assert.ok(globalThis.localStorage.getItem('kaona:spotify-pause'), 'kept for every screen and a restart');
            const before = sent;
            await new Promise((r) => setTimeout(r, 3500));
            assert.equal(sent, before, 'nothing asked during the pause, no look every 3 s');
            app.stop();
            } finally { resetSpotifyPause(); }
        });

        await test('spotify app: the playlists’ quota used up, a song still starts by the Web API; the player’s own quota closes the player only', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            let quota = false;
            const fetchImpl = async (href, opts) => (quota
                ? { ok: false, status: 429, headers: { get: (k) => (k === 'Retry-After' ? '7200' : null) }, text: async () => JSON.stringify({ error: { status: 429, reason: 'QUOTA_EXCEEDED' } }) }
                : sp.fetchImpl(href, opts));
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl, switchApp: false, wake: () => {} });
            try {
                pauseSpotify(2 * 3600000, 'playlists');
                app.start();
                assert.ok(await until(() => app.ready));
                app.onEvent('play', { trackId: 's1' });
                assert.ok(await until(() => app.session && sp.calls.some((c) => c.route === 'PUT /me/player/play')), 'playing in Spotify');
                quota = true;
                assert.ok(await until(() => spotifyBlocked('player'), 5000));
                assert.equal(spotifyBlocked('library'), false, 'his likes are still read');
                app.stop();
            } finally { resetSpotifyPause(); }
        });

        await test('spotify app (11 Dec.): a short 429 keeps the session, nothing asked during the pause, the looks again after it', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            let quota = false;
            let sent = 0;
            const fetchImpl = async (href, opts) => {
                sent++;
                if (quota) { quota = false; return { ok: false, status: 429, headers: { get: (k) => (k === 'Retry-After' ? '5' : null) }, text: async () => '' }; }
                return sp.fetchImpl(href, opts);
            };
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl, switchApp: false, wake: () => {} });
            try {
                app.start();
                assert.ok(await until(() => app.ready));
                app.onEvent('play', { trackId: 's1' });
                assert.ok(await until(() => app.session && sp.calls.some((c) => c.route === 'PUT /me/player/play')));
                quota = true;
                assert.ok(await until(() => spotifyBlocked(), 5000), 'paused (30 s at least)');
                const before = sent;
                await new Promise((r) => setTimeout(r, 3500));
                assert.ok(app.session, 'a short pause: the session stays');
                assert.equal(sent, before, 'nothing fetched while paused');
                resetSpotifyPause();
                assert.ok(await until(() => sent > before, 5000), 'the looks again after the pause');
                assert.ok(app.session);
                app.stop();
            } finally { resetSpotifyPause(); }
        });

        await test('spotify app (11 Dec.): another failure keeps the session only until IDLE_MS', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            let down = false;
            const fetchImpl = async (href, opts) => (down ? Promise.reject(new TypeError('Load failed')) : sp.fetchImpl(href, opts));
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl, switchApp: false, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && sp.calls.some((c) => c.route === 'PUT /me/player/play')));
            down = true;
            await new Promise((r) => setTimeout(r, 3500));
            assert.ok(app.session, 'a short failure: the session stays');
            const realNow = Date.now;
            Date.now = () => realNow() + 31 * 60000;
            try {
                assert.ok(await until(() => !app.session, 5000), 'idle past IDLE_MS while failing: ended');
            } finally { Date.now = realNow; }
            app.stop();
        });
        await test('spotify app: Kaona\u2019s own « en cours » follows Spotify (its clock, the song Spotify moves to, its own next)', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            // The player as it reads its clock: a pause goes to the transport when there is one.
            let app = null;
            const ids = ['s1', 's2', 'y1', 's3'];
            let pos = 0;
            const calls = [];
            const player = {
                calls,
                state: () => ({ track: ids[pos], playing: false, time: 0 }),
                queue: () => ({ now: ids[pos], user: [], next: ids.slice(pos + 1) }),
                pause: () => { const T = app && app.transport(); if (T) { calls.push('pause:spotify'); T.pause(); } else calls.push('pause:here'); },
                // As the player's charger(): the host may hold the source (host.loadSource()).
                next: () => { pos++; calls.push('next'); const w = app.loadSource(audio, { id: ids[pos] }, 'src:' + ids[pos]); calls.push(w === false ? 'src:set' : 'src:held'); if (w) { const id = ids[pos]; w.then((ok) => held.push([id, ok])); } },
                playNext: (l) => { ids.splice(pos + 1, 0, ...l); calls.push('playNext:' + l.join(',')); },
            };
            const audio = { src: '', load() {} };
            const held = [];
            app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(app.transport(), null, 'no session: the player keeps its own clock');
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.deepEqual(calls, ['pause:here'], 'the hand-off pauses Kaona\u2019s own <audio>, never Spotify');
            assert.ok(await until(() => app.transport() && app.transport().duration() > 0), 'Spotify plays the song on screen: its clock is the player\u2019s');
            assert.equal(app.following, true);
            const T = app.transport();
            assert.equal(T.paused(), false);
            assert.ok(Math.abs(T.duration() - 320) < 0.01, 'Spotify\u2019s length');

            // Spotify goes on to the next song by itself: Kaona\u2019s player moves to it, without playing it.
            const sends = () => sp.calls.filter((c) => c.route === 'PUT /me/player/play').length;
            const sent = sends();
            sp.st.uri = `spotify:track:${SID.s2}`;
            sp.st.progress = 5000;
            calls.length = 0;
            await app.command('shuffle', { value: false }); // a report of Spotify\u2019s comes half a second later
            assert.ok(await until(() => player.queue().now === 's2'), 'Kaona on Spotify\u2019s song');
            assert.deepEqual(calls, ['next', 'src:held', 'pause:here'], 'moved, no source set (nothing may sound over Spotify), Spotify untouched');
            assert.equal(app.plays('s2'), true, 'not a listen of Kaona\u2019s');
            assert.equal(app.onEvent('play', { trackId: 's2' }), true, 'that move\u2019s « play » is Spotify\u2019s already');
            assert.equal(sends(), sent, 'nothing sent again');
            assert.ok(app.transport(), 'the clock is Spotify\u2019s again');
            assert.ok(Math.abs(app.transport().time() - 5) < 1.5, 'at Spotify\u2019s place');

            // The player\u2019s repeat goes to Spotify.
            app.onEvent('state', { track: 's2', repeat: 'one', shuffle: false });
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/repeat' && c.query.state === 'track')), 'repeat one');

            // Kaona\u2019s own « suivant » (its screen): the next Spotify song of the list, by Spotify\u2019s own next.
            pos = 3; // y1 is not on Spotify: the player\u2019s next song that is, s3
            calls.length = 0;
            const nexts = sp.calls.filter((c) => c.route === 'POST /me/player/next').length;
            assert.equal(app.onEvent('play', { trackId: 's3' }), true);
            assert.deepEqual(calls, ['pause:here']);
            assert.ok(app.transport(), 'shown at once on the new song');
            assert.ok(await until(() => sp.calls.filter((c) => c.route === 'POST /me/player/next').length === nexts + 1), 'one POST next');
            assert.equal(sends(), sent, 'the list is not sent again');

            // Pause from the player\u2019s screen: Spotify pauses.
            app.transport().pause();
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/pause')));

            // Kaona plays a song of another source: Spotify\u2019s session ends, the song that waited gets its
            // source only if nothing was loaded since (here y1 was not loaded through next()).
            assert.equal(app.onEvent('play', { trackId: 'y1' }), false);
            assert.equal(app.transport(), null);
            assert.ok(await until(() => held.length === 1), 'the source that waited is released');
            assert.deepEqual(held, [['s2', true]]);
            assert.equal(audio.src, 'src:s2', 'set, never played');
            app.stop();
        });

        await test('spotify app: his own next while Spotify plays, his copies looked for first (none): Spotify goes on to it, nothing sent again', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            const lib = { ...library, localCopy: async () => null };
            const ids = ['s1', 's2', 's3'];
            let pos = 0;
            const player = { state: () => ({ track: ids[pos], playing: false, time: 0 }), queue: () => ({ now: ids[pos], user: [], next: ids.slice(pos + 1) }), pause: () => {}, next: () => { pos++; }, playNext: () => {} };
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.transport()));
            const sends = () => sp.calls.filter((c) => c.route === 'PUT /me/player/play').length;
            const sent = sends();
            pos = 1;
            assert.equal(app.onEvent('play', { trackId: 's2' }), true);
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'POST /me/player/next')), 'Spotify\u2019s own next, once his copy is known not to exist');
            assert.equal(sends(), sent);
            assert.ok(await until(() => app.transport()), 'Kaona\u2019s screen on Spotify\u2019s song');
            app.stop();
        });

        await test('spotify app: Spotify on the liked Spotify copy of his Jellyfin song: Kaona shows his song, credited to Spotify; a song it cannot reach is not tried at every report', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            const lib = { ...library, spotifyTwin: (id) => (id === 'y1' ? 's3' : null) };
            const ids = ['s1', 'y1', 's2'];
            let pos = 0;
            let stuck = false;
            let tries = 0;
            const player = { state: () => ({ track: ids[pos], playing: false, time: 0 }), queue: () => ({ now: ids[pos], user: [], next: ids.slice(pos + 1) }), pause: () => {}, next: () => { tries++; if (!stuck) pos++; }, playNext: () => {} };
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.transport() && app.transport().duration() > 0), 'Spotify has said it plays s1');
            sp.st.uri = `spotify:track:${SID.s3}`;
            await app.command('shuffle', { value: false });
            assert.ok(await until(() => player.queue().now === 'y1'), 'his Jellyfin song on screen');
            assert.equal(app.followedRef, `spotify:track:${SID.s3}`, 'credited to Spotify\u2019s song');
            assert.ok(app.transport());

            stuck = true;
            sp.st.uri = `spotify:track:${SID.s2}`;
            tries = 0;
            await app.command('shuffle', { value: false });
            await new Promise((r) => setTimeout(r, 700));
            await app.command('shuffle', { value: false });
            await new Promise((r) => setTimeout(r, 700));
            assert.equal(tries, 1, 'tried once, not at every report');
            assert.equal(app.transport(), null, 'Kaona not on that song: its own clock');
            app.stop();
        });


        // ----- the App Remote: src/hosts/spotify-remote.js, SpotifyBridge.swift -----
        await test('spotify app, App Remote: linked, Spotify’s state is pushed and the commands go to the app, never GET /me/player', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const player = fakePlayer(['s1', 's2', 'y1', 's3']);
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            let last = null;
            app.watch((d) => { last = d; });
            assert.equal(app.onEvent('play', { trackId: 's1' }), true);
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/play')), 'the long list still goes by the Web API (one call)');
            assert.deepEqual(sp.calls.find((c) => c.route === 'PUT /me/player/play').body.uris, [`spotify:track:${SID.s1}`, `spotify:track:${SID.s2}`, `spotify:track:${SID.s3}`]);
            assert.ok(await until(() => ar.connected), 'linked once Spotify plays');
            assert.deepEqual(ar.links, [{ clientId: 'kaona-client', token: 'sp-at' }], 'with kaona-api’s token: no switch to Spotify');
            ar.push({ uri: `spotify:track:${SID.s1}`, name: 'One More Time', artist: 'Daft Punk', album: 'Discovery', durationMs: 320000, positionMs: 5000, paused: false, shuffle: false, repeat: 'off' });
            assert.ok(await until(() => last && last.state.album === undefined && last.state.track.album === 'Discovery'), 'the pushed state shown');
            assert.deepEqual(Object.keys(last).sort(), ['ageMs', 'at', 'device', 'id', 'kind', 'name', 'state']);
            assert.equal(last.device, 'iPhone de Camille');
            assert.deepEqual(last.state.track, { ref: `spotify:track:${SID.s1}`, title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', cover: '' });
            assert.deepEqual(last.state.upNext.map((u) => u.ref), [`spotify:track:${SID.s2}`, `spotify:track:${SID.s3}`], '« À suivre » as with the Web API');
            const httpBefore = sp.calls.length;
            for (const [cmd, args, op] of [['pause', {}, 'pause'], ['play', {}, 'resume'], ['next', {}, 'next'], ['prev', {}, 'prev'], ['seek', { seconds: 100 }, 'seek'], ['shuffle', { value: true }, 'shuffle'], ['repeat', { mode: 'all' }, 'repeat']]) {
                await app.command(cmd, args);
                assert.equal(ar.calls.filter((c) => c.op !== 'state').pop().op, op, `${cmd} by the App Remote`);
            }
            assert.deepEqual(ar.calls.find((c) => c.op === 'seek').args, { ms: 100000 });
            assert.deepEqual(ar.calls.find((c) => c.op === 'repeat').args, { mode: 'context' });
            await new Promise((r) => setTimeout(r, 1200)); // a look or two (POLL_MS after a command)
            assert.equal(sp.calls.length, httpBefore, 'not one Web API call meanwhile');
            assert.ok(!sp.calls.some((c) => c.route === 'GET /me/player'), 'never GET /me/player while linked');
            assert.ok(ar.calls.some((c) => c.op === 'state'), 'a look asks the app itself');
            app.stop();
        });

        await test('spotify latency: a touch measured to accepted, then to Spotify showing it, and the gap of a move', () => {
            let t = 1000;
            const lines = [];
            const probe = createLatencyProbe({ log: (l) => lines.push(l), now: () => t });
            probe.start('seek', { want: 100000, fromUri: 'spotify:track:a' });
            t += 40; probe.ack('App Remote');
            t += 10;
            assert.equal(probe.see({ uri: 'spotify:track:a', playing: true, positionMs: 20000, at: t }), null, 'still where it was: not seen');
            t += 30;
            const m = probe.see({ uri: 'spotify:track:a', playing: true, positionMs: 100100, at: t });
            assert.deepEqual(m, { what: 'seek', path: 'App Remote', ackMs: 40, seenMs: 80, gapMs: 20 }, 'the place said against the place asked plus the time gone');
            assert.match(lines[0], /seek, par App Remote, accepté en 40 ms, vu en 80 ms, écart 20 ms/);
            probe.start('pause', { fromUri: 'spotify:track:a' });
            t += 500; probe.ack('Web API');
            t += 3000; probe.see({ uri: 'spotify:track:a', playing: false });
            probe.start('next', { fromUri: 'spotify:track:a' });
            t += 16000;
            assert.equal(probe.see({ uri: 'spotify:track:a', playing: true }).seenMs, null, 'never seen: not confirmed');
            assert.deepEqual(probe.summary()['seek · App Remote'], { n: 1, ackMs: 40, seenMs: 80, gapMs: 20 });
            assert.deepEqual(probe.summary()['pause · Web API'], { n: 1, ackMs: 500, seenMs: 3500, gapMs: null });
            // Spotify's state pushed before the command's answer: the answer still completes the measure.
            lines.length = 0;
            probe.start('play', { fromUri: 'spotify:track:a' });
            t += 30;
            probe.see({ uri: 'spotify:track:a', playing: true });
            assert.equal(lines.length, 0, 'not written before its answer');
            t += 20; probe.ack('App Remote');
            assert.match(lines[0], /play, par App Remote, accepté en 50 ms, vu en 30 ms$/);
            assert.deepEqual(probe.list().pop(), { what: 'play', path: 'App Remote', ackMs: 50, seenMs: 30, gapMs: null });
        });

        await test('spotify app, App Remote: an app that no longer answers is let go at once, the next touches go by the Web API', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => ar.connected && app.session && !app.session.starting));
            ar.silent = true;
            await app.command('pause');
            assert.equal(ar.connected, false, 'no answer: the link let go');
            assert.ok(sp.calls.some((c) => c.route === 'PUT /me/player/pause'), 'that pause by the Web API');
            const n = ar.calls.length;
            await app.command('play');
            assert.equal(ar.calls.length, n, 'the next touch does not wait on the App Remote');
            assert.ok(sp.calls.some((c) => c.route === 'PUT /me/player/play' && !c.body), 'by the Web API');
            app.stop();
        });

        await test('spotify app, App Remote: the bar counts on from each pushed state, read at its own time, and a move is measured', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const lines = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar, log: (l) => lines.push(l) });
            app.start();
            assert.ok(await until(() => app.ready));
            let last = null;
            app.watch((d) => { last = d; });
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => ar.connected && app.session && !app.session.starting));
            const uri = `spotify:track:${SID.s1}`;
            const base = { uri, name: 'One More Time', artist: 'Daft Punk', album: 'Discovery', durationMs: 320000, paused: false, shuffle: false, repeat: 'off' };
            // Read by the app 600 ms before the page saw it: the bar is 600 ms further.
            ar.push({ ...base, positionMs: 5000, at: Date.now() - 600 });
            assert.ok(await until(() => last && last.state.track.ref === uri));
            assert.ok(Math.abs(last.state.positionMs - 5600) < 60, `counted from its own time (${last.state.positionMs})`);
            const song = app.latency.list().find((x) => x.what === 'song');
            assert.ok(song && song.path === 'Web API' && song.ackMs != null && song.seenMs != null, `the touch on the song measured: ${JSON.stringify(song)}`);
            // A report close to Kaona's count (under 250 ms): the count stays, the bar does not jump.
            const before = last.state.positionMs + (Date.now() - last.at);
            ar.push({ ...base, positionMs: before + 150, at: Date.now() });
            assert.ok(Math.abs(last.state.positionMs - before) < 60, 'within 250 ms: Kaona’s count kept');
            // Further off (400 ms): the report wins.
            ar.push({ ...base, positionMs: before + 400, at: Date.now() });
            assert.ok(Math.abs(last.state.positionMs - (before + 400)) < 60, 'past 250 ms: Spotify’s place');
            // A move: the bar is there at once, an old report does not pull it back, the new one confirms it.
            await app.command('seek', { seconds: 200 });
            assert.ok(Math.abs(last.state.positionMs - 200000) < 60, 'the bar at the place asked for at once');
            ar.push({ ...base, positionMs: 8000, at: Date.now() });
            assert.ok(Math.abs(last.state.positionMs + (Date.now() - last.at) - 200000) < 200, 'an older report: the place asked for kept');
            ar.push({ ...base, positionMs: 200050, at: Date.now() });
            const m = app.latency.list().find((x) => x.what === 'seek');
            assert.ok(m && m.path === 'App Remote' && m.seenMs != null && Math.abs(m.gapMs) < 200, `measured: ${JSON.stringify(m)}`);
            assert.ok(lines.some((l) => /^mesure spotify : seek, par App Remote, accepté en \d+ ms, vu en \d+ ms, écart -?\d+ ms$/.test(l)), 'written to the log');
            // Linked: no look every 3 s (the state comes pushed), only the first one after the song was sent.
            await new Promise((r) => setTimeout(r, 800));
            const looks = ar.calls.filter((c) => c.op === 'state').length;
            await new Promise((r) => setTimeout(r, 3400));
            assert.equal(ar.calls.filter((c) => c.op === 'state').length, looks, 'no look at POLL_MS while linked');
            assert.ok(!sp.calls.some((c) => c.route === 'GET /me/player'), 'never GET /me/player while linked');
            app.stop();
        });

        await test('spotify app, App Remote: the link lost, the Web API takes over (looks and commands)', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => ar.connected && app.session));
            ar.drop();
            sp.calls.length = 0;
            await app.command('next');
            assert.ok(sp.calls.some((c) => c.route === 'POST /me/player/next'), 'the command by the Web API');
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'GET /me/player'), 5000), 'looked at by the Web API again');
            app.stop();
        });

        await test('spotify app, App Remote: a link refused (Spotify asleep) is not asked again at every look', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote({ refuse: true });
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && sp.calls.some((c) => c.route === 'GET /me/player'), 5000), 'the Web API as before');
            await app.command('pause');
            assert.ok(sp.calls.some((c) => c.route === 'PUT /me/player/pause'));
            assert.equal(ar.tries, 1, 'one try');
            app.stop();
        });

        await test('spotify app, App Remote: refused when the song was sent (Spotify not playing yet), linked at a later look', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote({ refuseTimes: 1 });
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && ar.tries === 1));
            assert.ok(!ar.connected);
            const realNow = Date.now;
            Date.now = () => realNow() + 25000; // past LINK_RETRY_MS
            try {
                await app.command('pause'); // by the Web API, then a look
                assert.ok(await until(() => ar.connected, 3000), 'linked at a later look');
                assert.equal(ar.tries, 2);
                sp.calls.length = 0;
                await app.command('play');
                await new Promise((r) => setTimeout(r, 1200));
                assert.ok(!sp.calls.some((c) => c.route === 'GET /me/player' || c.route === 'PUT /me/player/play'), 'the App Remote from then on');
            } finally { Date.now = realNow; }
            // Lost in the background, linked again at once when back (not after LINK_RETRY_MS).
            ar.drop();
            await app.command('next');
            assert.ok(await until(() => ar.connected, 3000), 'linked again at once');
            app.stop();
        });

        await test('spotify app, App Remote: a pushed state at the end of the list sent, Kaona plays on', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const ids = ['s1', 's2', 'y1'];
            const player = fakePlayer(ids);
            player.contextIds = () => ids.slice();
            player.playTracks = (l, i) => { player.calls.push(`playTracks:${l[i]}`); return true; };
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => ar.connected && app.session));
            let last = null;
            app.watch((d) => { last = d; });
            const s2 = { uri: `spotify:track:${SID.s2}`, name: 'Aerodynamic', artist: 'Daft Punk', album: 'Discovery', durationMs: 320000, positionMs: 318500, paused: false };
            // Spotify on the song sent first, then on the last one near its end.
            ar.push({ ...s2, uri: `spotify:track:${SID.s1}`, name: 'One More Time', positionMs: 1000 });
            assert.ok(await until(() => last && last.state.track.ref === `spotify:track:${SID.s1}`));
            ar.push(s2);
            assert.ok(await until(() => last && last.state.track.ref === s2.uri));
            assert.ok(!player.calls.some((c) => c.startsWith('playTracks')));
            // Spotify stops at the start of its last song: pushed by the app, no look needed.
            ar.push({ ...s2, positionMs: 0, paused: true });
            assert.ok(await until(() => player.calls.includes('playTracks:y1')), 'Kaona goes on with y1');
            assert.equal(app.session, null);
            assert.ok(!ar.connected, 'the link let go with the session');
            app.stop();
        });

        await test('spotify app, App Remote: the Web API paused (429), commands and a new song still go to Spotify', async () => {
            globalThis.localStorage = memoryStorage();
            const phone = { id: 'iphone-1', name: 'iPhone de Camille', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const player = fakePlayer(['s1', 's2', 'y1', 's3']);
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: false, wake: () => {}, appRemote: ar });
            try {
                app.start();
                assert.ok(await until(() => app.ready));
                app.onEvent('play', { trackId: 's1' });
                assert.ok(await until(() => ar.connected && app.session));
                pauseSpotify(2 * 3600000);
                assert.ok(spotifyBlocked());
                sp.calls.length = 0;
                await app.command('pause');
                await app.command('next');
                assert.deepEqual(ar.calls.filter((c) => c.op === 'pause' || c.op === 'next').map((c) => c.op), ['pause', 'next']);
                // Kaona's own next to the next song of the list: Spotify's own next by the App Remote, the list kept.
                player.go(1);
                ar.calls.length = 0;
                assert.equal(app.onEvent('play', { trackId: 's2' }), true);
                assert.ok(await until(() => ar.calls.some((c) => c.op === 'next')), 'next by the App Remote');
                assert.equal(ar.calls.filter((c) => c.op === 'play').length, 0, 'the list kept');
                assert.equal(sp.calls.length, 0, 'not one Web API call');
                // Kaona plays a song of another source itself: Spotify paused by the App Remote, then let go.
                const pausesBefore = ar.calls.filter((c) => c.op === 'pause').length;
                player.go(2);
                assert.equal(app.onEvent('play', { trackId: 'y1' }), false);
                assert.ok(await until(() => ar.calls.filter((c) => c.op === 'pause').length === pausesBefore + 1), 'paused by the App Remote');
                assert.ok(await until(() => !ar.connected), 'the link let go after the pause');
                assert.equal(sp.calls.length, 0, 'still not one Web API call');
                // A new Spotify song, the Web API still paused: by the App Remote, and the ones after it in Spotify's queue, in order.
                player.go(0);
                assert.equal(app.onEvent('play', { trackId: 's1' }), true);
                assert.ok(await until(() => ar.calls.some((c) => c.op === 'enqueue')), 'queued by the App Remote');
                assert.deepEqual(ar.calls.filter((c) => c.op === 'play' || c.op === 'enqueue').map((c) => [c.op, c.args.uri]), [['play', `spotify:track:${SID.s1}`], ['enqueue', `spotify:track:${SID.s2}`], ['enqueue', `spotify:track:${SID.s3}`]]);
                assert.ok(app.session && !app.session.starting, 'Spotify’s session');
                assert.equal(sp.calls.length, 0, 'not one Web API call');
                app.stop();
            } finally { resetSpotifyPause(); }
        });

        await test('spotify app: his own next while Spotify plays, to a song he has himself: his copy plays, Spotify stops (never both)', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            const lib = { ...library, activeAlternative: (t) => (t === tracks.s2 ? { id: 'sub:jf:2', source: 'sub' } : null) };
            const ids = ['s1', 's2', 's3'];
            let pos = 0;
            const player = { state: () => ({ track: ids[pos], playing: false, time: 0 }), queue: () => ({ now: ids[pos], user: [], next: ids.slice(pos + 1) }), pause: () => {}, next: () => { pos++; }, playNext: () => {} };
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {} });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && !app.session.starting));
            pos = 1;
            assert.equal(app.onEvent('play', { trackId: 's2' }), false, 'his copy plays in Kaona');
            assert.equal(app.session, null, 'Spotify\u2019s session over');
            assert.ok(await until(() => sp.calls.some((c) => c.route === 'PUT /me/player/pause')), 'Spotify paused');
            app.stop();
        });

        await test('spotify app: linked by the App Remote, the Spotify app runs: never woken, even after a pause', async () => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const phone = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
            const sp = fakeSpotify({ devices: [phone] });
            const ar = fakeAppRemote();
            const wakes = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: true, wake: (m) => wakes.push(m), appRemote: ar });
            app.start();
            assert.ok(await until(() => app.ready));
            app.onEvent('play', { trackId: 's1' });
            assert.ok(await until(() => app.session && !app.session.starting && ar.connected));
            const woken = wakes.length;
            await app.command('pause');
            // The phone not known any more (as after a reinstall): a song outside the list sent asks where to play.
            globalThis.localStorage.removeItem('kaona:spotify-device');
            app.onEvent('play', { trackId: 's3' });
            assert.ok(await until(() => sp.calls.filter((c) => c.route === 'PUT /me/player/play').length >= 2), 'the new song sent');
            assert.equal(wakes.length, woken, 'no wake while linked');
            app.stop();
        });

        // The full screen's button is drawn when the player notifies, and Spotify's reports never made it notify: after
        // Kaona's own <audio> was paused (pauseHere()), « en pause » stayed on screen over a song that plays.
        const appRemoteState = (id, more = {}) => ({ uri: `spotify:track:${SID[id]}`, name: tracks[id].title, artist: '', album: '', durationMs: 320000, positionMs: 0, paused: false, shuffle: false, repeat: 'off', ...more });
        const linkedSession = async (ids) => {
            globalThis.localStorage = memoryStorage();
            globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify({ id: 'iphone-1', name: 'iPhone de Noé' }));
            const sp = fakeSpotify({ devices: [{ id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone' }] });
            const ar = fakeAppRemote();
            const player = notifyingPlayer(ids);
            // As in the app: his own copy is looked for first (none), Kaona's <audio> paused meanwhile.
            const lib = { ...library, localCopy: async () => null };
            const app = createSpotifyApp({ library: lib, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, wake: () => {}, appRemote: ar });
            player.app = app;
            app.start();
            assert.ok(await until(() => app.ready));
            assert.equal(player.start(), true);
            assert.ok(await until(() => app.session && !app.session.starting && ar.connected));
            return { sp, ar, player, app };
        };

        await test('spotify app: a song handed to Spotify, the player’s screens told it plays (they stayed on « en pause »)', async () => {
            const { ar, player, app } = await linkedSession(['s1', 's2', 's3']);
            assert.deepEqual(player.last, ['s1', true, false], 'told once Spotify has it');
            ar.push(appRemoteState('s1'));
            assert.deepEqual(player.last, ['s1', true, false]);
            app.stop();
        });

        await test('spotify app: Spotify moves on to the next song by itself, the player’s screens told it plays', async () => {
            const { sp, ar, player, app } = await linkedSession(['s1', 's2', 's3']);
            ar.push(appRemoteState('s1', { positionMs: 200000 }));
            const asked = sp.calls.length;
            const ops = ar.calls.length;
            ar.push(appRemoteState('s2'));
            assert.equal(player.queue().now, 's2', 'Kaona on Spotify’s song');
            assert.deepEqual(player.last, ['s2', true, false], 'the last thing told: it plays');
            const told = player.said.length;
            ar.push(appRemoteState('s2', { positionMs: 1000 }));
            ar.push(appRemoteState('s2', { positionMs: 2000 }));
            assert.equal(player.said.length, told, 'told at a change, not at each report');
            assert.equal(sp.calls.length, asked, 'nothing asked of the Web API for it');
            assert.deepEqual(ar.calls.slice(ops).filter((c) => c.op !== 'state'), [], 'no command to Spotify');
            app.stop();
        });

        await test('spotify app: a real pause stays a pause on the player’s screens, asked here, in Spotify, or on the next song', async () => {
            const { ar, player, app } = await linkedSession(['s1', 's2', 's3']);
            const commands = () => ar.calls.map((c) => c.op).filter((op) => op !== 'state');
            ar.push(appRemoteState('s1', { positionMs: 5000 }));
            player.pause();
            assert.deepEqual(player.last, ['s1', false, false], 'paused in Kaona');
            ar.push(appRemoteState('s1', { positionMs: 5200, paused: true }));
            assert.deepEqual(player.last, ['s1', false, false]);
            assert.deepEqual(commands(), ['pause'], 'and nothing starts it again');
            // Played again, then paused, in the Spotify app.
            ar.push(appRemoteState('s1', { positionMs: 5200 }));
            assert.deepEqual(player.last, ['s1', true, false]);
            ar.push(appRemoteState('s1', { positionMs: 9000, paused: true }));
            assert.deepEqual(player.last, ['s1', false, false], 'paused in Spotify: said too');
            // The next song chosen there, paused: shown paused, then playing once Spotify says so.
            ar.push(appRemoteState('s2', { paused: true }));
            assert.deepEqual(player.last, ['s2', false, false]);
            ar.push(appRemoteState('s2'));
            assert.deepEqual(player.last, ['s2', true, false]);
            assert.deepEqual(commands(), ['pause']);
            // Spotify let go (another song started here): its « lecture » does not stay on screen.
            app.onEvent('play', { trackId: 'y1' });
            assert.equal(app.session, null);
            assert.ok(await until(() => player.last[1] === false), 'the player’s own state again');
            app.stop();
        });

        await test('spotify app: the journal says what Spotify reported while it was woken and after (its device, its song, playing, a sound heard on the phone)', async () => {
            globalThis.localStorage = memoryStorage();
            const sp = fakeSpotify();
            const ar = fakeAppRemote();
            const lines = [];
            const player = notifyingPlayer(['s1', 's2']);
            // Spotify already plays another song on a computer, the phone takes a while to have this one.
            const pc = { id: 'pc-1', name: 'Bureau', type: 'Computer', is_active: true };
            sp.devices.push(pc);
            Object.assign(sp.st, { device: pc, uri: `spotify:track:${SID.s3}`, playing: true, progress: 60000 });
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => player, fetchImpl: sp.fetchImpl, switchApp: true, appRemote: ar, log: (l) => lines.push(l),
                wake: (m) => { ar.connected = true; setTimeout(() => ar.push(appRemoteState('s3', { otherAudio: false })), 20); setTimeout(() => sp.wake(m), 1500); } });
            player.app = app;
            app.start();
            assert.ok(await until(() => app.ready));
            player.start();
            assert.ok(await until(() => app.session && !app.session.starting, 5000));
            ar.push(appRemoteState('s1', { otherAudio: false }));
            ar.push(appRemoteState('s1', { otherAudio: false, positionMs: 1000 }));
            ar.push(appRemoteState('s1', { otherAudio: false, positionMs: 1000, paused: true }));
            app.transport().play();
            ar.push(appRemoteState('s1', { otherAudio: true, positionMs: 1000 }));
            const said = lines.filter((l) => /dit :|demandé|appareil/.test(l));
            assert.deepEqual(said, [
                'spotify : App Remote dit : lecture, autre titre, aucun son d’une autre app (réveil)',
                'spotify : Web API dit : lecture, autre titre, sur Computer (réveil)',
                'spotify : Web API dit : lecture, titre affiché, sur Smartphone (réveil)',
                'spotify : appareil « iPhone de Noé » (Smartphone), titre reconnu',
                'spotify : App Remote dit : lecture, titre affiché, aucun son d’une autre app',
                'spotify : App Remote dit : pause, titre affiché, aucun son d’une autre app',
                'spotify : play demandé dans Kaolu',
                'spotify : App Remote dit : lecture, titre affiché, son d’une autre app',
            ]);
            assert.ok(!said.some((l) => /One More Time|Digital Love|spotify:track/.test(l)), 'no title, no address');
            app.stop();
        });

        // A wake with Spotify on another song: `awoken` puts Spotify in the state it has when Kaona is back in front.
        const wokenOn = async ({ known = null, devices = [], awoken }) => {
            globalThis.localStorage = memoryStorage();
            if (known) globalThis.localStorage.setItem('kaona:spotify-device', JSON.stringify(known));
            const sp = fakeSpotify({ devices });
            const lines = [];
            const app = createSpotifyApp({ library, kaona: kaonaWith(true), getPlayer: () => fakePlayer(['s1', 's2']), fetchImpl: sp.fetchImpl, switchApp: true, log: (l) => lines.push(l), wake: () => setTimeout(() => awoken(sp), 20) });
            app.start();
            assert.ok(await until(() => app.ready));
            const from = Date.now();
            app.onEvent('play', { trackId: 's1' });
            const sent = () => sp.calls.filter((c) => c.route === 'PUT /me/player/play' && c.body && c.body.uris);
            return { app, sp, lines, sent, looks: () => sp.calls.filter((c) => c.route === 'GET /me/player').length, took: () => Date.now() - from };
        };
        const PHONE = { id: 'iphone-1', name: 'iPhone de Noé', type: 'Smartphone', is_active: true };
        const PC = { id: 'pc-1', name: 'Bureau', type: 'Computer', is_active: true };
        const known = { id: PHONE.id, name: PHONE.name };
        const plays = (sp, device, sid, more = {}) => { if (!sp.devices.includes(PHONE)) sp.devices.push(PHONE); Object.assign(sp.st, { device, uri: `spotify:track:${sid}`, playing: true, progress: 60000, ...more }); };

        await test('spotify app: woken on another song, the phone known plays: the list goes to it after two looks, from the song’s start', async () => {
            const w = await wokenOn({ known, awoken: (sp) => plays(sp, PHONE, SID.s3) });
            assert.ok(await until(() => w.sent().length === 2, 5000), 'not after 10 s any more');
            assert.ok(w.took() < 4500, `${w.took()} ms`);
            assert.equal(w.sent()[0].query.device_id, PHONE.id, 'first tried as it was: asleep (404)');
            assert.equal(w.sent()[1].query.device_id, PHONE.id);
            assert.deepEqual([w.sent()[1].body.uris[0], w.sent()[1].body.position_ms], [`spotify:track:${SID.s1}`, 0], 'not the other song’s place');
            assert.equal(w.looks(), 2, 'no request more: two looks instead of ten');
            assert.ok(w.lines.some((l) => /appareil .*Smartphone.*titre pas reconnu, téléphone déjà connu/.test(l)));
            w.app.stop();
        });

        await test('spotify app: woken, a computer plays another song, a phone not known, or the phone paused: the list waits', async () => {
            for (const [name, o] of [
                ['a computer', { known, devices: [PC], awoken: (sp) => plays(sp, PC, SID.s3) }],
                ['another phone', { known: { id: 'iphone-9', name: 'Autre' }, awoken: (sp) => plays(sp, PHONE, SID.s3) }],
                ['no phone known', { awoken: (sp) => plays(sp, PHONE, SID.s3) }],
                ['paused', { known, awoken: (sp) => plays(sp, PHONE, SID.s3, { playing: false }) }],
            ]) {
                const w = await wokenOn(o);
                const before = o.known ? 1 : 0;
                await new Promise((r) => setTimeout(r, 3500));
                assert.equal(w.sent().length, before, name);
                assert.ok(!w.sent().some((c) => c.query.device_id === PC.id), name + ': never to the computer');
                w.sp.st.device = null; // its wake still looks: nothing more to find
                w.app.stop();
            }
        });

        await test('spotify app: woken, a computer plays this very song: the list goes to the phone, never to the computer', async () => {
            const w = await wokenOn({ known, devices: [PC], awoken: (sp) => plays(sp, PC, SID.s1, { progress: 5000 }) });
            assert.ok(await until(() => w.sent().length === 2, 5000));
            assert.deepEqual(w.sent().map((c) => c.query.device_id), [PHONE.id, PHONE.id]);
            assert.ok(w.sent()[1].body.position_ms >= 5000, 'on from where it is');
            assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('kaona:spotify-device')), known, 'the computer is not kept as this phone');
            w.app.stop();
            const unknown = await wokenOn({ devices: [PC], awoken: (sp) => plays(sp, PC, SID.s1) });
            await new Promise((r) => setTimeout(r, 3500));
            assert.equal(unknown.sent().length, 0, 'no phone known: nothing sent');
            assert.equal(globalThis.localStorage.getItem('kaona:spotify-device'), null);
            unknown.sp.st.device = null;
            unknown.app.stop();
        });

        await test('spotify-remote (host): requests answered by id, pushed state and the link, refused when unanswered', async () => {
            const win = {};
            const sentMsgs = [];
            const r = createSpotifyRemote({ send: (m) => { sentMsgs.push(m); }, win });
            const states = [];
            r.onState((s) => states.push(s));
            const going = r.connect({ clientId: 'c', token: 't' });
            assert.deepEqual(sentMsgs[0], { type: 'spotify-remote', id: 'sr1', op: 'connect', clientId: 'c', token: 't' });
            win.__kaonaSpotify({ id: 'sr1', ok: true });
            assert.equal(await going, true);
            assert.equal(r.connected, true);
            const st = r.call('state');
            win.__kaonaSpotify({ id: sentMsgs[1].id, ok: true, state: { uri: 'spotify:track:x', paused: true } });
            assert.deepEqual(await st, { uri: 'spotify:track:x', paused: true });
            const refused = r.call('next');
            win.__kaonaSpotify({ id: sentMsgs[2].id, ok: false, error: 'non' });
            await assert.rejects(refused, /non/);
            win.__kaonaSpotify({ event: 'state', state: { uri: 'spotify:track:y' } });
            assert.deepEqual(states, [{ uri: 'spotify:track:y' }]);
            const lost = r.call('pause');
            win.__kaonaSpotify({ event: 'link', connected: false });
            await assert.rejects(lost, /disconnected/);
            assert.equal(r.connected, false);
        });
    } finally {
        globalThis.localStorage = saveGlobals.localStorage;
        globalThis.document = saveGlobals.document;
    }
}
