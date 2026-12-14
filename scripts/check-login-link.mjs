// The sign-in link (#/login?token=…) asks before it changes the account and before anything of this device goes
// to it (src/app/login-link.js). The real HTTP client on a fake kaona-api: while the
// question is open, the link's session is held, not installed, so no request carries it. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { loginLinkFlow, accountLabel } from '../src/app/login-link.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const MINE = { id: 'u_me', email: 'moi@example.org', handle: 'moi' };
const THEIRS = { id: 'u_x', email: 'autre@example.org', handle: 'autre' };

async function setup(signedInAs = null) {
    const store = new Map();
    if (signedInAs) store.set('kaona:session', { token: 'tok-me', user: signedInAs, expiresAt: Date.now() + 9e9, signedInAt: 1 });
    const db = { settings: { get: async (k, d) => (store.has(k) ? store.get(k) : d), set: async (k, v) => { store.set(k, v); } } };
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        calls.push({ method: init.method || 'GET', path: u.pathname, auth: (init.headers || {}).Authorization || '' });
        const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
        if (u.pathname === '/v1/auth/magic-link/verify') return json(200, { token: 'tok-link', user: THEIRS, expiresAt: Date.now() + 9e9 });
        if (u.pathname === '/v1/auth/logout') return json(200, { ok: true });
        if (u.pathname === '/v1/auth/me') return json(200, { user: THEIRS });
        return json(404, {});
    };
    const kaona = createKaonaClient({ db, baseUrl: 'https://kaona-api.example', fetchImpl });
    await kaona.load();
    return { kaona, calls, store };
}

export async function loginLinkTests(test) {
    await test('sign-in link: asks before replacing the account, and nothing of this device goes before « it’s mine »', async () => {
        assert.equal(accountLabel({ email: 'a@b.c', handle: 'x' }), 'a@b.c');
        assert.equal(accountLabel({ handle: 'lucas' }), '@lucas');
        assert.equal(accountLabel(null), '?');

        // Already signed in, « no » to the replacement: the link is not even used.
        let s = await setup(MINE);
        const asked = [];
        let pushed = 0;
        let r = await loginLinkFlow({ token: 'T', kaona: s.kaona, ask: async (key, v) => { asked.push([key, v.who]); return false; }, afterSignIn: () => pushed++ });
        assert.deepEqual(r, { kept: true });
        assert.deepEqual(asked, [['replace', 'moi@example.org']]);
        assert.deepEqual(s.calls, [], 'the token never used');
        assert.equal(s.kaona.me().email, 'moi@example.org');

        // Not signed in, the link verified: while asked, no session at all (nothing can sync, pin nor scrobble).
        s = await setup(null);
        let whileAsked = null;
        r = await loginLinkFlow({ token: 'T', kaona: s.kaona, ask: async (key, v) => { whileAsked = { signedIn: s.kaona.isSignedIn(), stored: s.store.get('kaona:session') || null, who: v.who }; return false; }, afterSignIn: () => pushed++ });
        assert.deepEqual(r, { refused: true });
        assert.deepEqual(whileAsked, { signedIn: false, stored: null, who: 'autre@example.org' });
        assert.equal(s.kaona.isSignedIn(), false);
        assert.deepEqual(s.calls.map((c) => [c.path, c.auth]), [['/v1/auth/magic-link/verify', ''], ['/v1/auth/logout', 'Bearer tok-link']], 'only that session’s own logout carries it');
        assert.equal(pushed, 0, 'no sources, playlists nor listens sent');

        // Signed in, « replace » then « not mine »: the device's own account stays as it was.
        s = await setup(MINE);
        r = await loginLinkFlow({ token: 'T', kaona: s.kaona, ask: async (key) => key === 'replace', afterSignIn: () => pushed++ });
        assert.deepEqual(r, { refused: true });
        assert.equal(s.kaona.me().email, 'moi@example.org');
        assert.equal(s.store.get('kaona:session').token, 'tok-me');
        assert.ok(s.calls.every((c) => c.auth !== 'Bearer tok-me'), 'nothing sent with my session either');
        assert.equal(pushed, 0);

        // Both yes: installed, then (only then) this device's sources and pending listens go.
        s = await setup(MINE);
        const order = [];
        r = await loginLinkFlow({ token: 'T', kaona: s.kaona, ask: async (key) => { order.push(key + ':' + (s.kaona.me() || {}).email); return true; }, afterSignIn: () => order.push('push:' + s.kaona.me().email) });
        assert.equal(r.signedIn, true);
        assert.deepEqual(order, ['replace:moi@example.org', 'isYou:moi@example.org', 'push:autre@example.org']);
        assert.equal(s.store.get('kaona:session').token, 'tok-link');

        // The demo client has the same shape.
        const demo = createKaonaClient({ db: { settings: { get: async (k, d) => d, set: async () => {} } } });
        const held = await demo.verify({ token: 'x', hold: true });
        assert.equal(typeof held.keep, 'function');
        assert.equal(typeof held.drop, 'function');

        // No token: nothing.
        assert.deepEqual(await loginLinkFlow({ token: '', kaona: s.kaona, ask: async () => true }), { skipped: true });
    });
}
