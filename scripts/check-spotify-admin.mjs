// Spotify's songs played by Spotify for the administrator account only (src/app/spotify-admin.js): the
// administrator yes, any other account no, the last answer kept on the device while the account's is not known
// (offline, a late answer), never another account's. Then the engine and the iPhone's Spotify app obey it: no
// SDK, no Connect, no token asked, Spotify's songs not playable (the fallback). No network. Run by check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spotifyAdminDecision, createSpotifyAdmin, SPOTIFY_ADMIN_KEY, spotifyStrictDecision, createSpotifyStrict, PREVIEW_NON_ADMIN_KEY } from '../src/app/spotify-admin.js';
import { createSpotifyEngine } from '../src/app/spotify-engine.js';
import { createSpotifyApp } from '../src/app/spotify-app.js';

const memStore = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
};
const fakeKaona = ({ admin = null, id = 'acc-1' } = {}) => {
    const k = { admin, id, asked: [] };
    k.me = () => (k.id ? { id: k.id } : null);
    k.isAdmin = () => k.admin;
    k.isSignedIn = () => !!k.id;
    k.spotifyStatus = async () => { k.asked.push('status'); return { linked: true, canPlay: true, canStream: false }; };
    k.spotifyToken = async () => { k.asked.push('token'); return { canPlay: true, accessToken: 't', clientId: 'c' }; };
    return k;
};

export async function spotifyAdminTests(test) {
    await test('spotify admin: the rule (admin yes, other no, kept answer while unknown, never another account’s)', () => {
        assert.deepEqual(spotifyAdminDecision({ isAdmin: true, account: 'a' }), { allowed: true, keep: 'a:1' });
        assert.deepEqual(spotifyAdminDecision({ isAdmin: false, kept: 'a:1', account: 'a' }), { allowed: false, keep: 'a:0' });
        assert.deepEqual(spotifyAdminDecision({ isAdmin: null, kept: 'a:1', account: 'a' }), { allowed: true, keep: null }, 'offline: the administrator keeps Spotify');
        assert.deepEqual(spotifyAdminDecision({ isAdmin: null, kept: 'a:0', account: 'a' }), { allowed: false, keep: null });
        assert.deepEqual(spotifyAdminDecision({ isAdmin: null, kept: null, account: 'a' }), { allowed: false, keep: null }, 'never said: no Spotify');
        assert.deepEqual(spotifyAdminDecision({ isAdmin: null, kept: 'a:1', account: 'b' }), { allowed: false, keep: '' }, 'another account: the kept answer dropped');
        assert.deepEqual(spotifyAdminDecision({ isAdmin: true, account: '' }), { allowed: false, keep: null }, 'signed out: no Spotify');
        assert.deepEqual(spotifyAdminDecision({ isAdmin: null, kept: 'a:1', account: '' }), { allowed: false, keep: '' }, 'signed out: the kept answer dropped');
    });

    await test('spotify admin: the answer kept on the device, and used while the account says nothing', () => {
        const store = memStore();
        const kaona = fakeKaona({ admin: true });
        const allowed = createSpotifyAdmin({ kaona, store });
        assert.equal(allowed(), true);
        assert.equal(store.getItem(SPOTIFY_ADMIN_KEY), 'acc-1:1');
        kaona.admin = null; // a start offline: the features not read yet
        assert.equal(allowed(), true, 'kept');
        assert.equal(store.getItem(SPOTIFY_ADMIN_KEY), 'acc-1:1', 'null never erases it');
        kaona.admin = false; // no longer the administrator
        assert.equal(allowed(), false);
        kaona.admin = null;
        assert.equal(allowed(), false, 'the newer answer kept');
        const other = fakeKaona({ admin: null, id: 'acc-2' });
        const shared = memStore({ [SPOTIFY_ADMIN_KEY]: 'acc-1:1' });
        assert.equal(createSpotifyAdmin({ kaona: other, store: shared })(), false, 'another account on the device: no Spotify');
        assert.equal(shared.getItem(SPOTIFY_ADMIN_KEY), null, 'and the kept answer dropped');
        // A sign-out drops it too: the same account signing in again waits for its own answer.
        const again = memStore({ [SPOTIFY_ADMIN_KEY]: 'acc-1:1' });
        const out = fakeKaona({ admin: null, id: '' });
        assert.equal(createSpotifyAdmin({ kaona: out, store: again })(), false);
        assert.equal(again.getItem(SPOTIFY_ADMIN_KEY), null);
        // Never a music server's administrator: only kaona-api's isAdmin is read.
        const src = fs.readFileSync(new URL('../src/app/spotify-admin.js', import.meta.url), 'utf8');
        assert.doesNotMatch(src, /jellyfin|IsAdministrator|libraryAdmin/i);
        assert.equal(createSpotifyAdmin({ kaona: null, store })(), false);
    });

    await test('spotify admin: not the administrator, the engine asks nothing and Spotify’s songs are not playable', async () => {
        const playable = [];
        const library = { spotifyServer: { id: 'sp' }, clientOf: () => ({ devices: async () => [{ id: 'd' }] }), setSpotifyPlayable: (fn) => playable.push(fn), setSpotifyHere: () => {} };
        const kaona = fakeKaona({ admin: false });
        const engine = createSpotifyEngine({ library, kaona, platform: { kind: 'web' }, allowed: createSpotifyAdmin({ kaona, store: memStore() }) });
        await engine.start();
        assert.deepEqual(kaona.asked, [], 'no Spotify status asked');
        assert.equal(playable.at(-1), null, 'not playable: the fallback');
        assert.equal(engine.status().here, false);
        assert.deepEqual(await engine.devices(), []);
        await assert.rejects(() => engine.playContext('spotify:playlist:x'));
        // The administrator: the engine goes on as before (Connect here, no SDK in this test).
        const adminKaona = fakeKaona({ admin: true });
        const adminPlayable = [];
        const lib2 = { ...library, setSpotifyPlayable: (fn) => adminPlayable.push(fn) };
        const engine2 = createSpotifyEngine({ library: lib2, kaona: adminKaona, platform: { kind: 'web' }, allowed: createSpotifyAdmin({ kaona: adminKaona, store: memStore() }) });
        await engine2.start();
        engine2.stop();
        assert.deepEqual(adminKaona.asked, ['status']);
        assert.equal(typeof adminPlayable.at(-1), 'function');
        assert.equal(adminPlayable.at(-1)(), true, 'playable by Spotify');
        adminKaona.admin = false; // the account changes its answer: the songs at once to the fallback
        assert.equal(adminPlayable.at(-1)(), false);
    });

    await test('spotify admin: not the administrator, the iPhone’s Spotify app asks no token and takes no song', async () => {
        const playable = [];
        const song = { id: 'sp:1', service: 'spotify', subId: '4uLU6hMCjMI75M1A2tKUQC' };
        const library = { setSpotifyPlayable: (fn) => playable.push(fn), getTrackSync: (id) => (id === song.id ? song : null) };
        const kaona = fakeKaona({ admin: false });
        const app = createSpotifyApp({ library, kaona, getPlayer: () => null, wake: () => {}, allowed: createSpotifyAdmin({ kaona, store: memStore() }) });
        await app.refresh();
        assert.deepEqual(kaona.asked, []);
        assert.equal(playable.at(-1), null);
        assert.equal(app.ready, false);
        assert.equal(app.onEvent('play', { trackId: 'sp:1', track: song }), false, 'the song stays Kaona’s (fallback)');
    });

    await test('spotify admin: app.js gives the rule to the engine and to the iPhone’s Spotify app', () => {
        const src = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
        assert.match(src, /const spotifyForAdmin = createSpotifyAdmin\(\{ kaona \}\);/);
        // The administrator, or an account where Spotify is strict (it plays by Spotify or not at all).
        assert.match(src, /const spotifyStrict = createSpotifyStrict\(\{ kaona \}\);/);
        assert.match(src, /const spotifyPlays = \(\) => spotifyForAdmin\(\) \|\| spotifyStrict\(\);/);
        assert.match(src, /library\.setSpotifyStrict\(spotifyStrict\)/, 'the library knows the strict rule');
        assert.equal((src.match(/allowed: spotifyPlays,/g) || []).length, 2, 'engine and Spotify app');
        assert.match(src, /refreshAccount\(\)\.then\(\(\) => \{[^\n]*spotify\.start\(\)[^\n]*spotifyApp\.refresh\(\)/, 'both look again once the account is read');
    });

    await test('spotify strict: a known non-administrator; never while the account is unknown, never by the preview', () => {
        assert.equal(spotifyStrictDecision({ isAdmin: true, account: 'a' }), false, 'the administrator');
        assert.equal(spotifyStrictDecision({ isAdmin: false, account: 'a' }), true, 'another account');
        assert.equal(spotifyStrictDecision({ isAdmin: null, kept: 'a:1', account: 'a' }), false, 'the administrator offline');
        assert.equal(spotifyStrictDecision({ isAdmin: null, kept: null, account: 'a' }), false, 'never said: as before, not strict');
        assert.equal(spotifyStrictDecision({ isAdmin: null, kept: 'a:0', account: 'a' }), true, 'said no last time');
        assert.equal(spotifyStrictDecision({ isAdmin: null, kept: 'b:0', account: 'a' }), false, 'another account’s answer is not this one’s');
        assert.equal(spotifyStrictDecision({ isAdmin: false, account: '' }), false, 'signed out');
        const store = memStore();
        const kaona = fakeKaona({ admin: true });
        const strict = createSpotifyStrict({ kaona, store });
        assert.equal(strict(), false);
        assert.equal(store.getItem(SPOTIFY_ADMIN_KEY), null, 'reads only, keeps nothing');
        kaona.admin = false;
        assert.equal(strict(), true);
        kaona.admin = true;
        store.setItem(PREVIEW_NON_ADMIN_KEY, '1');
        assert.equal(strict(), false, 'the preview leaves the administrator’s library as it is');
        assert.equal(createSpotifyAdmin({ kaona, store })(), true, 'the preview leaves Spotify playing for the administrator');
    });
}
