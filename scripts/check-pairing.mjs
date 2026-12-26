// Signing in a new device from one already signed in: the demo clients
// between them, and the HTTP client against a fake kaona-api speaking the
// routes of its src/pairing.js. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { pairCodeNotice, ageMinutes } from '../src/app/pair-warning.js';
import { pairCodeNotice as videoPairCodeNotice } from '../video/src/app/pair-warning.js';
import fs from 'node:fs';
import { formatPairCode, pairCodeBackspace, pairCodeCaret, pairCodeUseful, PAIR_CODE_ATTRS } from '../src/app/pair-code-input.js';
import { pairCodeFrom } from '../video/src/app/pair-qr.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const device = async (name, opts = {}) => {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pair:' + name });
    const kaona = createKaonaClient({ db, ...opts });
    await kaona.load();
    return { db, kaona };
};

// A kaona-api reduced to sign-in: magic link with a fixed code, device codes.
// `lookup`: what kaona-api adds to a lookup (sameNetwork, requestedAt since kaonaya-studio/kaona-api#2).
function fakeApi({ lookup = {} } = {}) {
    const sessions = new Map(); // token -> email
    const codes = new Map(); // code -> { pollToken, device, email }
    let n = 0;
    const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
    return async (url, { method, headers = {}, body } = {}) => {
        const path = new URL(url).pathname;
        const b = body ? JSON.parse(body) : {};
        const email = sessions.get(String(headers.Authorization || '').replace('Bearer ', ''));
        if (method === 'POST' && path === '/v1/auth/magic-link') return reply(200, { ok: true, expiresInMinutes: 15, devCode: '123456' });
        if (method === 'POST' && path === '/v1/auth/magic-link/verify') {
            const token = 'tok' + ++n; sessions.set(token, b.email);
            return reply(200, { token, user: { id: 'u1', email: b.email, handle: 'lucas' }, expiresAt: Date.now() + 1e9 });
        }
        if (method === 'POST' && path === '/v1/auth/device-code') {
            const code = 'ABCD-EFG' + ++n; codes.set(code.replace('-', ''), { pollToken: 'poll' + n, device: b.device, app: b.app, email: null });
            return reply(200, { code, pollToken: 'poll' + n, expiresAt: Date.now() + 300000, interval: 2 });
        }
        if (method === 'POST' && path === '/v1/auth/device-code/poll') {
            const [key, c] = [...codes].find(([, x]) => x.pollToken === b.pollToken) || [];
            if (!c) return reply(410, { error: 'code expiré : recommence depuis le nouvel appareil' });
            if (!c.email) return reply(200, { pending: true });
            codes.delete(key);
            const token = 'tok' + ++n; sessions.set(token, c.email);
            return reply(200, { token, user: { id: 'u1', email: c.email, handle: 'lucas' }, expiresAt: Date.now() + 1e9 });
        }
        if (method === 'POST' && (path === '/v1/auth/device-code/lookup' || path === '/v1/auth/device-code/approve')) {
            if (!email) return reply(401, { error: 'connexion requise' });
            const c = codes.get(String(b.code).toUpperCase().replace(/[\s-]+/g, ''));
            if (!c) return reply(404, { error: 'code inconnu ou expiré' });
            if (path.endsWith('/lookup')) return reply(200, { device: c.device, app: c.app || null, expiresAt: Date.now() + 300000, ...lookup });
            c.email = email;
            return reply(200, { ok: true, device: c.device });
        }
        return reply(404, { error: 'route inconnue' });
    };
}

export async function pairingTests(test) {
    await test('pairing code field: only the 8 letters and digits are typed, the dash comes by itself (30 Nov.)', () => {
        assert.equal(formatPairCode('abcd1234'), 'ABCD-1234');
        assert.equal(formatPairCode('ABCD-1234'), 'ABCD-1234', 'pasted with its dash: the same');
        assert.equal(formatPairCode(' ab cd - 12 34 '), 'ABCD-1234', 'spaces and dashes ignored');
        assert.equal(formatPairCode('abc'), 'ABC');
        assert.equal(formatPairCode('abcd'), 'ABCD-', 'the dash right after the fourth');
        assert.equal(formatPairCode('abcd', true), 'ABCD', 'not put back while erasing');
        assert.equal(formatPairCode('ABCD1234XYZ'), 'ABCD-1234', '8 at most');
        assert.equal(formatPairCode('IO01'), 'IO01-', 'the alphabet is the server\'s business');
        // Backspace right after the dash takes the letter before it.
        assert.deepEqual(pairCodeBackspace('ABCD-', 5), { value: 'ABC', caret: 3 });
        assert.deepEqual(pairCodeBackspace('ABCD-EFGH', 5), { value: 'ABCE-FGH', caret: 3 });
        assert.equal(pairCodeBackspace('ABCD-EF', 7), null, 'elsewhere: the browser erases');
        assert.equal(pairCodeBackspace('ABC', 3), null);
        // The caret after the same letters and digits, one more past the fourth.
        assert.equal(pairCodeUseful('AB-C', 4), 3);
        assert.equal(pairCodeCaret(3, 'ABXC-DEF'), 3);
        assert.equal(pairCodeCaret(4, 'ABCD-EF'), 5);
        assert.equal(pairCodeCaret(6, 'ABCD-EF'), 7);
        assert.equal(pairCodeCaret(9, 'ABCD-EFGH'), 9);
        assert.equal(PAIR_CODE_ATTRS.autocomplete, 'one-time-code');
        assert.equal(PAIR_CODE_ATTRS.maxlength, '9');
        // Kaona Video: the same file, and the help text takes a code typed with a space.
        const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
        assert.equal(read('../video/src/app/pair-code-input.js'), read('../src/app/pair-code-input.js'), 'the two copies are identical');
        assert.match(read('../video/src/app/app.js'), /bindPairCodeInput\(\s*h\('input', \{\s*class: 'text-input pair-code-input'/);
        assert.match(read('../src/app/views.js'), /const input = bindPairCodeInput\(h\('input'/);
        assert.equal(pairCodeFrom('abcd efgh'), 'ABCD-EFGH');
        assert.equal(pairCodeFrom('ABCD-EFGH'), 'ABCD-EFGH');
    });


    await test('device sign-in: the demo phone is signed in by the demo PC', async () => {
        const pc = await device('pc');
        await pc.kaona.requestMagicLink('lucas@example.org');
        const phone = await device('phone');
        assert.equal(phone.kaona.isSignedIn(), false);

        const shown = await phone.kaona.startDeviceSignIn({ device: 'Kaona mobile · Android' });
        assert.match(shown.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
        assert.equal(await phone.kaona.pollDeviceSignIn(shown.pollToken), null);
        await assert.rejects(phone.kaona.lookupDeviceCode(shown.code), /Connecte-toi/);

        assert.equal((await pc.kaona.lookupDeviceCode(shown.code.toLowerCase())).device, 'Kaona mobile · Android');
        assert.equal((await pc.kaona.approveDeviceCode(shown.code)).ok, true);
        const me = await phone.kaona.pollDeviceSignIn(shown.pollToken);
        assert.equal(me.email, 'lucas@example.org');
        assert.equal(phone.kaona.isSignedIn(), true);
        await assert.rejects(phone.kaona.pollDeviceSignIn(shown.pollToken), (e) => e.status === 410);
    });

    await test('device sign-in: the HTTP client keeps the session it is handed', async () => {
        const fetchImpl = fakeApi();
        const pc = await device('http-pc', { baseUrl: 'http://api.test', fetchImpl });
        await pc.kaona.requestMagicLink('lucas@example.org');
        await pc.kaona.verify({ email: 'lucas@example.org', code: '123456' });
        const phone = await device('http-phone', { baseUrl: 'http://api.test', fetchImpl });

        const shown = await phone.kaona.startDeviceSignIn({ device: 'Kaona mobile · Android' });
        assert.equal(await phone.kaona.pollDeviceSignIn(shown.pollToken), null);
        const asked = await pc.kaona.lookupDeviceCode(shown.code);
        assert.equal(asked.device, 'Kaona mobile · Android');
        assert.equal(asked.app, 'kaona-player', 'the code says which app asks for its session');
        await pc.kaona.approveDeviceCode(shown.code);
        assert.equal((await phone.kaona.pollDeviceSignIn(shown.pollToken)).email, 'lucas@example.org');

        // The session is stored: the next start of the app is signed in.
        const saved = await phone.db.settings.get('kaona:session', null);
        assert.ok(saved && saved.token);
        await assert.rejects(pc.kaona.approveDeviceCode('ZZZZ-ZZZZ'), (e) => e.status === 404);
        await assert.rejects(phone.kaona.pollDeviceSignIn(shown.pollToken), (e) => e.status === 410);
    });
    // Phishing by device code: the warning shown before approving.
    await test('device sign-in: a code from another network warns, an older kaona-api changes nothing', () => {
        const now = 1_800_000_000_000;
        for (const notice of [pairCodeNotice, videoPairCodeNotice]) {
            // Without these fields: no warning.
            assert.deepEqual(notice({ device: 'Kaona Player — Salon', expiresAt: now + 300000 }, now), { otherNetwork: false, ageMs: null });
            assert.deepEqual(notice(null, now), { otherNetwork: false, ageMs: null });
            // null: same address, or nothing known. Never a warning (a relay puts strangers behind one address).
            assert.deepEqual(notice({ device: 'x', sameNetwork: null, requestedAt: null }, now), { otherNetwork: false, ageMs: null });
            assert.equal(notice({ device: 'x', sameNetwork: true }, now).otherNetwork, false);
            // false: requested from another address.
            assert.deepEqual(notice({ device: 'x', sameNetwork: false, requestedAt: now - 150000 }, now), { otherNetwork: true, ageMs: 150000 });
            assert.equal(notice({ device: 'x', sameNetwork: false }, now).ageMs, null);
            // A clock a little ahead on the server: never a negative age.
            assert.equal(notice({ requestedAt: now + 2000 }, now).ageMs, 0);
        }
        assert.equal(ageMinutes(59_999), 0);
        assert.equal(ageMinutes(150_000), 2);
    });

    await test('device sign-in: the HTTP client hands over sameNetwork and requestedAt', async () => {
        const requestedAt = Date.now() - 90_000;
        for (const [lookup, expected] of [
            [{}, { otherNetwork: false, ageMs: null }],
            [{ sameNetwork: null, requestedAt }, { otherNetwork: false }],
            [{ sameNetwork: false, requestedAt }, { otherNetwork: true }],
        ]) {
            const fetchImpl = fakeApi({ lookup });
            const pc = await device('warn-pc-' + JSON.stringify(lookup), { baseUrl: 'http://api.test', fetchImpl });
            await pc.kaona.requestMagicLink('lucas@example.org');
            await pc.kaona.verify({ email: 'lucas@example.org', code: '123456' });
            const tv = await device('warn-tv-' + JSON.stringify(lookup), { baseUrl: 'http://api.test', fetchImpl });
            const shown = await tv.kaona.startDeviceSignIn({ device: 'Kaona Player — Salon' });
            const notice = pairCodeNotice(await pc.kaona.lookupDeviceCode(shown.code));
            assert.equal(notice.otherNetwork, expected.otherNetwork);
            if ('ageMs' in expected) assert.equal(notice.ageMs, expected.ageMs);
            else assert.ok(notice.ageMs >= 90_000 && notice.ageMs < 120_000, String(notice.ageMs));
        }
    });
}
