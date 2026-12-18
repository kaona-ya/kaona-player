// The administrator's test of Spotify's Web Playback SDK (src/app/spotify-sdk-probe.js): only for the account
// kaona-api says is the administrator (isAdmin === true), and the answer is `ready` or the SDK's own error.
// A fake page and a fake SDK: nothing is loaded and nothing plays. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { probeSpotifySdk, sdkProbeAllowed } from '../src/app/spotify-sdk-probe.js';

const kaonaOf = (admin) => ({ isAdmin: () => admin, spotifyToken: async () => ({ accessToken: 'tok' }) });
const fakeDoc = (onScript) => ({ createElement: () => ({}), head: { append: (s) => onScript(s) } });
// A Spotify.Player that answers with `event` ('ready' or an error name) once connected.
const fakeSdk = (event, connected = true) => ({
    Player: class {
        constructor() { this.l = {}; }
        addListener(n, f) { this.l[n] = f; }
        disconnect() { this.gone = true; }
        async connect() { setTimeout(() => this.l[event] && this.l[event]({ message: 'test ' + event }), 5); return connected; }
    },
});

export async function spotifySdkProbeTests(test) {
    await test('spotify sdk probe: only isAdmin === true may see it', () => {
        assert.equal(sdkProbeAllowed(kaonaOf(true)), true);
        for (const v of [false, null, undefined, 'true', 1]) assert.equal(sdkProbeAllowed(kaonaOf(v)), false);
        assert.equal(sdkProbeAllowed(null), false);
    });
    await test('spotify sdk probe: another account does not even load the script', async () => {
        let loaded = false;
        const r = await probeSpotifySdk({ kaona: kaonaOf(false), win: {}, doc: fakeDoc(() => { loaded = true; }) });
        assert.equal(r.ok, false);
        assert.equal(r.state, 'not_allowed');
        assert.equal(loaded, false);
    });
    await test('spotify sdk probe: ready is said as ready', async () => {
        const win = {};
        const r = await probeSpotifySdk({ kaona: kaonaOf(true), win, doc: fakeDoc(() => { win.Spotify = fakeSdk('ready'); setTimeout(() => win.onSpotifyWebPlaybackSDKReady(), 1); }) });
        assert.deepEqual(r, { ok: true, state: 'ready' });
    });
    await test('spotify sdk probe: the SDK refusing is said with its own error', async () => {
        const win = {};
        const r = await probeSpotifySdk({ kaona: kaonaOf(true), win, doc: fakeDoc(() => { win.Spotify = fakeSdk('initialization_error', false); setTimeout(() => win.onSpotifyWebPlaybackSDKReady(), 1); }) });
        assert.equal(r.ok, false);
        assert.equal(r.state, 'initialization_error');
        assert.match(r.message, /initialization_error/);
    });
    await test('spotify sdk probe: a script that does not load is a failure, not a hang', async () => {
        const r = await probeSpotifySdk({ kaona: kaonaOf(true), win: {}, doc: fakeDoc((s) => setTimeout(() => s.onerror(), 1)) });
        assert.equal(r.ok, false);
        assert.equal(r.message, 'script_not_loaded');
    });
    await test('spotify sdk probe: no event at all ends by timeout', async () => {
        const win = {};
        const r = await probeSpotifySdk({ kaona: kaonaOf(true), win, timeoutMs: 80, doc: fakeDoc(() => { win.Spotify = fakeSdk('none'); setTimeout(() => win.onSpotifyWebPlaybackSDKReady(), 1); }) });
        assert.equal(r.ok, false);
        assert.equal(r.state, 'timeout');
    });
}
