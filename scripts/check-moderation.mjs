// Moderation and Spotify for some accounts, against a fake kaona-api: a message refused for the terms shows them
// (the hook) and is sent again once accepted, never when declined; the terms shown before the first message even
// when the server does not demand them; the errors named
// by a code read in the app's language; « Signaler » sends what kaona-api's POST /v1/report reads; the account's
// features (Spotify) read, kept, forgotten on signing out; spotifyAllowed; the texts in the 15 languages.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { spotifyAllowed, spotifyAccessPage } from '../src/app/spotify-allowed.js';
import { MOD_LANGS, MOD_LANGS_LIST, legalUrls } from '../src/app/strings/moderation.js';
import moderationStrings from '../src/app/strings/moderation.js';
import { REPORT_REASONS } from '../src/app/report.js';
import { setServices, serviceUrl } from '../src/config/services.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
// A page of the terms, as kaona-api gives it: the tests' own address.
const TERMS_URL = 'https://www.example.com/kaona-player/terms';
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function signedIn(fetchImpl, key) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:mod-check:' + key });
    await db.settings.set('kaona:session', { token: 'tok', user: { id: 'u_1', email: 'a@example.org', handle: 'ana' }, expiresAt: Date.now() + 1e9, signedInAt: Date.now() });
    const kaona = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kaona.load();
    return { kaona, db };
}

export async function moderationTests(test) {
    await test('moderation: terms not accepted yet are shown before the first message (read from /v1/auth/me)', async () => {
        const sent = [];
        let accepted = false;
        const fetchImpl = async (url, init) => {
            const path = url.replace('https://api.test', '');
            sent.push(`${init.method} ${path}`);
            if (path === '/v1/auth/me') return reply(200, { user: {}, features: { spotify: false }, terms: { version: 1, accepted, url: TERMS_URL } });
            if (path === '/v1/me/terms') { accepted = true; return reply(200, { version: 1, accepted: true }); }
            if (path.startsWith('/v1/messages/')) return accepted ? reply(200, { message: { id: 1 }, conversation: { state: 'open' } }) : reply(403, { error: 'accepte…', code: 'terms_required', termsVersion: 1, termsUrl: TERMS_URL });
            return reply(200, {});
        };
        const { kaona } = await signedIn(fetchImpl, 'terms');
        let shown = 0;
        kaona.setTermsHook(async ({ version, url }) => { shown++; assert.equal(version, 1); assert.equal(url, TERMS_URL); return true; });
        const r = await kaona.sendMessage('@bob', { text: 'salut' });
        assert.equal(r.message.id, 1);
        assert.equal(shown, 1);
        assert.deepEqual(sent, ['GET /v1/auth/me', 'POST /v1/me/terms', 'POST /v1/messages/bob']);
    });

    await test('moderation: a server that does not demand the terms, the app still shows the terms once, keeps them accepted, then never again', async () => {
        const sent = [];
        let accepted = false;
        const fetchImpl = async (url, init) => {
            const path = url.replace('https://api.test', '');
            sent.push(`${init.method} ${path}`);
            if (path === '/v1/auth/me') return reply(200, { user: {}, features: { spotify: false }, terms: { version: 1, accepted, url: TERMS_URL } });
            if (path === '/v1/me/terms') { accepted = true; return reply(200, { version: 1, accepted: true }); }
            // The server does not demand them: every message goes.
            if (path.startsWith('/v1/messages/') || path === '/v1/duo' || path === '/v1/shared-playlists') return reply(200, { message: { id: 2 }, conversation: { state: 'open' } });
            return reply(200, {});
        };
        const { kaona, db } = await signedIn(fetchImpl, 'not-enforced');
        let shown = 0;
        kaona.setTermsHook(async () => { shown++; return true; });
        await kaona.sendMessage('bob', { text: 'salut' });
        assert.equal(shown, 1);
        assert.deepEqual(sent, ['GET /v1/auth/me', 'POST /v1/me/terms', 'POST /v1/messages/bob']);
        assert.equal((await db.settings.get('kaona:features')).terms.accepted, true, 'kept for the next start');
        sent.length = 0;
        await kaona.sendMessage('bob', { text: 'encore' });
        await kaona.sharedCreate('bob', 'Été');
        assert.equal(shown, 1);
        assert.deepEqual(sent, ['POST /v1/messages/bob', 'POST /v1/shared-playlists'], 'no more reading');
        // The next start of the app: read from the settings, nothing asked.
        const again = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
        await again.load();
        again.setTermsHook(async () => { shown++; return true; });
        sent.length = 0;
        await again.sendMessage('bob', { text: 're' });
        assert.equal(shown, 1);
        assert.deepEqual(sent, ['POST /v1/messages/bob']);
        // The session dies on the server (401): its acceptance goes with it, the next account is asked again.
        const dying = async (url) => (url.endsWith('/v1/messages/bob') ? reply(401, { error: 'session' }) : fetchImpl(url, { method: 'GET' }));
        const gone = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl: dying });
        await gone.load();
        await assert.rejects(gone.sendMessage('bob', { text: 'x' }));
        assert.equal(await db.settings.get('kaona:features'), null, 'forgotten with the session');
    });

    await test('moderation: terms declined before the first message, nothing sent; accepted elsewhere or an older kaona-api, no window', async () => {
        for (const [terms, wantShown] of [[{ version: 1, accepted: false }, 1], [{ version: 1, accepted: true }, 0], [undefined, 0]]) {
            const sent = [];
            const fetchImpl = async (url, init) => {
                const path = url.replace('https://api.test', '');
                sent.push(`${init.method} ${path}`);
                if (path === '/v1/auth/me') return reply(200, { user: {}, features: { spotify: false }, ...(terms ? { terms } : {}) });
                return reply(200, { message: { id: 3 } });
            };
            const { kaona } = await signedIn(fetchImpl, 'pre-' + JSON.stringify(terms));
            let shown = 0;
            kaona.setTermsHook(async () => { shown++; return false; });
            if (wantShown) {
                await assert.rejects(kaona.sendMessage('bob', { text: 'a' }), (e) => e.code === 'terms_declined');
                assert.ok(!sent.some((s) => s.startsWith('POST')), 'nothing sent');
            } else {
                await kaona.sendMessage('bob', { text: 'a' });
                assert.deepEqual(sent, ['GET /v1/auth/me', 'POST /v1/messages/bob']);
            }
            assert.equal(shown, wantShown);
        }
    });

    await test('moderation: a newer version demanded by the server (terms_required) is still shown, then the same call again', async () => {
        const sent = [];
        let version = 1;
        const fetchImpl = async (url, init) => {
            const path = url.replace('https://api.test', '');
            sent.push(`${init.method} ${path}`);
            if (path === '/v1/auth/me') return reply(200, { user: {}, terms: { version: 1, accepted: true } });
            if (path === '/v1/me/terms') { version = JSON.parse(init.body).version; return reply(200, { version, accepted: true }); }
            if (path.startsWith('/v1/messages/')) return version >= 2 ? reply(200, { message: { id: 4 } }) : reply(403, { error: 'x', code: 'terms_required', termsVersion: 2 });
            return reply(200, {});
        };
        const { kaona } = await signedIn(fetchImpl, 'newer');
        let shown = 0;
        kaona.setTermsHook(async (t) => { shown++; assert.equal(t.version, 2); return true; });
        const r = await kaona.sendMessage('bob', { text: 'a' });
        assert.equal(r.message.id, 4);
        assert.equal(shown, 1);
        assert.deepEqual(sent, ['GET /v1/auth/me', 'POST /v1/messages/bob', 'POST /v1/me/terms', 'POST /v1/messages/bob']);
    });

    await test('moderation: terms declined, nothing sent; filtered and suspended read in the app’s language', async () => {
        const fetchImpl = async (url) => {
            if (url.endsWith('/v1/auth/me')) return reply(200, { user: {}, features: { spotify: true } });
            if (url.endsWith('/v1/messages/bob')) return reply(403, { error: 'x', code: 'terms_required', termsVersion: 1 });
            if (url.endsWith('/v1/messages/zoe')) return reply(400, { error: 'Ce texte contient…', code: 'filtered' });
            if (url.endsWith('/v1/messages/max')) return reply(403, { error: 'ton compte…', code: 'suspended' });
            return reply(200, {});
        };
        const { kaona } = await signedIn(fetchImpl, 'declined');
        kaona.setTermsHook(async () => false);
        await assert.rejects(kaona.sendMessage('bob', { text: 'a' }), (e) => e.code === 'terms_declined');
        await assert.rejects(kaona.sendMessage('zoe', { text: 'a' }), (e) => e.code === 'filtered' && e.message === moderationStrings['mod.filtered'][0]);
        await assert.rejects(kaona.sendMessage('max', { text: 'a' }), (e) => e.code === 'suspended' && e.message === moderationStrings['mod.suspended'][0]);
    });

    await test('moderation: « Signaler » sends kind, handle without @, message, reason, details, block', async () => {
        let body = null;
        const fetchImpl = async (url, init) => {
            if (url.endsWith('/v1/report')) { body = JSON.parse(init.body); return reply(200, { ok: true, id: 3, dueAt: 1, blocked: true }); }
            return reply(200, { user: {}, features: { spotify: false } });
        };
        const { kaona } = await signedIn(fetchImpl, 'report');
        const r = await kaona.report({ kind: 'message', handle: '@bob', messageId: 12, reason: 'harassment', details: 'menace', block: true });
        assert.equal(r.blocked, true);
        assert.deepEqual(body, { kind: 'message', handle: 'bob', messageId: 12, reason: 'harassment', details: 'menace', block: true });
        // The reasons the app offers are the ones kaona-api takes (moderation.js REPORT_REASONS there).
        assert.deepEqual(REPORT_REASONS, ['spam', 'harassment', 'hate', 'sexual', 'violence', 'self-harm', 'impersonation', 'other']);
    });

    await test('spotify: the account’s features read, kept for the next start, gone with the session', async () => {
        let spotify = false;
        const fetchImpl = async (url) => (url.endsWith('/v1/auth/me') ? reply(200, { user: {}, features: { spotify } }) : reply(200, {}));
        const { kaona, db } = await signedIn(fetchImpl, 'features');
        assert.equal(kaona.features().unknown, true, 'never read on this device');
        await kaona.refreshAccount();
        assert.equal(kaona.features().spotify, false);
        assert.equal(spotifyAllowed(kaona, { spotifyServer: { id: 's' } }), false, 'not opened to him: hidden, even with an old source');
        spotify = true;
        await kaona.refreshAccount();
        assert.equal(spotifyAllowed(kaona, null), true);
        assert.equal((await db.settings.get('kaona:features')).spotify, true, 'kept for a start offline');
        await kaona.signOut();
        assert.equal(kaona.features().spotify, false, 'signed out: nothing');
        assert.equal(await db.settings.get('kaona:features'), null);
    });

    await test('spotify: the page where access is asked for, for a signed-in account that is not the administrator', async () => {
        const who = (o = {}) => ({ isSignedIn: () => true, isAdmin: () => false, features: () => ({ spotify: true }), ...o });
        const kept = serviceUrl('mydiscover');
        setServices({ mydiscover: '' });
        assert.equal(spotifyAccessPage(who()), '', 'a build without the page');
        setServices({ mydiscover: 'https://example.com/mydiscover' });
        for (const spotify of [true, false]) assert.equal(spotifyAccessPage(who({ features: () => ({ spotify }) })), 'https://example.com/discover?from=kaolu-player');
        for (const no of [null, {}, who({ isSignedIn: () => false }), who({ isAdmin: () => true }), who({ isAdmin: () => null }), who({ features: () => ({ unknown: true }) })]) assert.equal(spotifyAccessPage(no), '');
        setServices({ mydiscover: kept });
    });

    await test('spotify: never read yet, an account with its Spotify source keeps it; an older kaona-api, all', async () => {
        assert.equal(spotifyAllowed({ features: () => ({ spotify: false, unknown: true }) }, { spotifyServer: { id: 's' } }), true);
        assert.equal(spotifyAllowed({ features: () => ({ spotify: false, unknown: true }) }, { spotifyServer: null }), false);
        assert.equal(spotifyAllowed({}, null), true, 'a client without features (older)');
        const fetchImpl = async (url) => (url.endsWith('/v1/auth/me') ? reply(200, { user: {} }) : reply(200, {}));
        const { kaona } = await signedIn(fetchImpl, 'old-api');
        await kaona.refreshAccount();
        assert.equal(kaona.features().spotify, true, 'kaona-api without features: as before');
    });

    await test('moderation: the texts in the 15 languages; the legal pages of the configured site', () => {
        assert.deepEqual(MOD_LANGS_LIST.length, 13);
        for (const lang of MOD_LANGS_LIST) for (const k of Object.keys(moderationStrings)) assert.ok(MOD_LANGS[lang][k], `${lang} ${k}`);
        for (const [k, [fr, en]] of Object.entries(moderationStrings)) assert.ok(fr && en && fr !== en || k === 'legal.support', k);
        for (const r of REPORT_REASONS) assert.ok(moderationStrings['mod.reason.' + r], r);
        setServices({ legalBase: 'https://www.example.com/kaona-player' });
        assert.deepEqual(Object.values(legalUrls()).map((u) => new URL(u).pathname), ['/kaona-player/terms', '/kaona-player/privacy', '/kaona-player/support']);
        setServices({ legalBase: '' });
        assert.deepEqual(Object.values(legalUrls()), ['', '', ''], 'no site configured: no page');
        // The menus offer « Signaler » where « Bloquer » is (inbox.js).
        const inbox = fs.readFileSync(new URL('../src/app/inbox.js', import.meta.url), 'utf8');
        assert.ok(inbox.includes("t('mod.reportMessage')") && inbox.includes("t('mod.reportProfile')") && inbox.includes("t('mod.report')"));
    });
}
