// The iPhone's Spotify app, driven from Kaona (src/app/spotify-app.js), against
// a fake Web API: a Spotify song and the Spotify songs after it go to the
// phone's Spotify app (woken by the SDK when it does not run), Kaona pauses,
// Spotify shows as a device and takes the commands; a link without the
// playback scopes, or Spotify refusing, leaves the song to the fallback.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSpotifyApp, spotifyTrackId, pollDelay } from '../src/app/spotify-app.js';
import { retryAfterMs, spotifyBlocked, spotifyPausedUntil, resetSpotifyPause } from '../src/sources/spotify.js';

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
        if (route === 'PUT /me/player/pause') { st.playing = false; return json(204); }
        if (route === 'POST /me/player/next') return json(204);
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

        await test('spotify app: his own copy (Jellyfin) plays before Spotify when started there; once Spotify plays, it gets the whole list', async () => {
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
    } finally {
        globalThis.localStorage = saveGlobals.localStorage;
        globalThis.document = saveGlobals.document;
    }
}
