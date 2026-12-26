// What this device's session opens on the account (kaona-client withAccess, src/app/session-access.js), against a fake
// kaona-api: adminAccess said or not, each refusal by kind of session in the app's words, the e-mail sign-in then the
// same call once, nothing asked for what the app reads by itself, and the account's deletion after a refusal: asked
// again, for the same account only. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient, isScopeRefusal } from '../src/kaona-client/index.js';
import { createAccountGate, settleAccount } from '../src/app/account-switch.js';
import { signInAgain, deleteAccountFlow } from '../src/app/session-access.js';
import accessStrings, { ACCESS_LANGS, ACCESS_LANGS_LIST } from '../src/app/strings/access.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const ZOE = { id: 'u_1', email: 'zoe@example.org', handle: 'zoe' };
const MAX = { id: 'u_2', email: 'max@example.org', handle: 'max' };
const CODES = { code_scope: 'access.code', media_scope: 'access.media', app_scope: 'access.app' };

/** A kaona-api whose session `tok-old` is refused with `code` on what needs a full one; the e-mail opens `tok-mail`. */
async function device({ code = 'code_scope', user = ZOE, mailOpens = ZOE, me = {} } = {}) {
    const sent = [];
    const fetchImpl = async (url, init) => {
        const path = url.replace('https://api.test', '');
        const token = String(init.headers.Authorization || '').replace('Bearer ', '');
        sent.push(`${init.method} ${path} ${token}`.trim());
        if (path === '/v1/auth/me') return reply(200, { user, ...me });
        if (path === '/v1/auth/magic-link') return reply(200, { expiresInMinutes: 15 });
        if (path === '/v1/auth/magic-link/verify') return JSON.parse(init.body).code === '424242' ? reply(200, { token: 'tok-mail', user: mailOpens, expiresAt: Date.now() + 1e9 }) : reply(400, { error: 'code faux' });
        if (path === '/v1/auth/logout') return reply(200, { ok: true });
        if (code && token === 'tok-old') return reply(403, { error: 'phrase du serveur', code });
        return reply(200, { ok: true, deleted: true, revoked: 1 });
    };
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:access-check' });
    await db.settings.set('kaona:session', { token: 'tok-old', user, expiresAt: Date.now() + 1e9, signedInAt: Date.now() });
    const kaona = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kaona.load();
    return { kaona, db, sent, count: (start) => sent.filter((s) => s.startsWith(start)).length };
}

// The window of the app (email-sign-in.js), answered here: the code typed, or closed.
const mailbox = (kaona, typed = '424242') => () => signInAgain({ kaona, askCode: async (email, check) => (typed ? check(typed) : '') });

export async function sessionAccessTests(test) {
    await test('session access: the administration follows adminAccess when kaona-api says it, isAdmin otherwise', async () => {
        for (const [me, role, access] of [
            [{ isAdmin: true, adminAccess: true }, true, true],
            [{ isAdmin: true, adminAccess: false }, true, false],
            [{ isAdmin: true }, true, true],
            [{ isAdmin: false }, false, false],
            [{ isAdmin: false, adminAccess: false }, false, false],
            [{}, null, null],
        ]) {
            const { kaona, db } = await device({ me });
            await kaona.refreshAccount();
            assert.equal(kaona.isAdmin(), role, JSON.stringify(me));
            assert.equal(kaona.adminAccess(), access, JSON.stringify(me));
            // Kept for a start offline.
            const later = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl: async () => { throw new Error('hors ligne'); } });
            await later.load();
            assert.equal(later.adminAccess(), access, 'read back');
        }
    });

    // Every action of the app that may be refused for the kind of session.
    const actions = {
        'POST /v1/messages/max': (k) => k.sendMessage('max', { text: 'salut' }),
        'POST /v1/me/conversations/max/answer': (k) => k.answerConversation('max', true),
        'POST /v1/me/conversations/max/messages/m1/react': (k) => k.reactToMessage('max', 'm1', '🔥'),
        'POST /v1/block/max': (k) => k.block('max'),
        'DELETE /v1/block/max': (k) => k.unblock('max'),
        'PUT /v1/me/profile': (k) => k.putProfile({ name: 'Zoé' }),
        'POST /v1/soundcloud/link': (k) => k.soundcloudLink(),
        'DELETE /v1/soundcloud/link': (k) => k.soundcloudUnlink(),
        'POST /v1/spotify/link': (k) => k.spotifyLink(),
        'DELETE /v1/spotify/link': (k) => k.spotifyUnlink(),
        'POST /v1/lastfm/link': (k) => k.lastfmLink(),
        'DELETE /v1/lastfm/link': (k) => k.lastfmUnlink(),
        'PUT /v1/listenbrainz/link': (k) => k.listenbrainzLink('jeton-invente'),
        'DELETE /v1/listenbrainz/link': (k) => k.listenbrainzUnlink(),
        'DELETE /v1/me/sessions/s_1': (k) => k.closeSession('s_1'),
        'DELETE /v1/me/sessions': (k) => k.closeOtherSessions(),
        'POST /v1/auth/device-code/approve': (k) => k.approveDeviceCode('ABCD-EFGH'),
    };

    await test('session access: each refusal is said in the app’s words, then the e-mail sign-in and the same call once', async () => {
        for (const [code, key] of Object.entries(CODES)) {
            for (const [route, act] of Object.entries(actions)) {
                const { kaona, sent } = await device({ code });
                await assert.rejects(act(kaona), (e) => isScopeRefusal(e) && e.code === code && e.message === accessStrings[key][0], `${route} ${code}: no window set, the clear words`);
                const asked = [];
                const signIn = mailbox(kaona);
                kaona.setAccessHook(async (q) => { asked.push(q); return (await signIn()) === 'same'; });
                sent.length = 0;
                await act(kaona);
                assert.deepEqual(asked, [{ code, text: accessStrings[key][0] }], route);
                assert.deepEqual(sent.filter((s) => s.startsWith(route + ' ')), [`${route} tok-old`, `${route} tok-mail`], route);
            }
        }
    });

    await test('session access: the window closed, or still refused after it: the refusal, never a loop', async () => {
        const { kaona, count } = await device();
        kaona.setAccessHook(async () => false);
        await assert.rejects(kaona.block('max'), isScopeRefusal);
        assert.equal(count('POST /v1/block/max'), 1);
        let asked = 0;
        kaona.setAccessHook(async () => { asked++; return true; });
        await assert.rejects(kaona.block('max'), isScopeRefusal);
        assert.equal(count('POST /v1/block/max'), 3, 'the same call again once');
        assert.equal(asked, 1);
    });

    await test('session access: what the app reads by itself, and the deletion, open no window', async () => {
        const { kaona } = await device({ code: 'media_scope' });
        kaona.setAccessHook(async () => { throw new Error('asked'); });
        for (const read of [() => kaona.inboxUnread(), () => kaona.inbox(), () => kaona.conversation('max'), () => kaona.markConversationRead('max'), () => kaona.blocks(), () => kaona.sessions(), () => kaona.deleteAccount()]) {
            await assert.rejects(read, (e) => isScopeRefusal(e) && e.message === accessStrings['access.media'][0]);
        }
    });

    await test('session access: an account without an address reads the server’s words, no e-mail window; other 403 as before', async () => {
        const { kaona } = await device({ user: { id: 'u_3', email: null, handle: 'lea' } });
        kaona.setAccessHook(async () => { throw new Error('asked'); });
        await assert.rejects(kaona.approveDeviceCode('ABCD-EFGH'), /phrase du serveur/);
        const old = await device({ code: 'autre_code' });
        old.kaona.setAccessHook(async () => { throw new Error('asked'); });
        await assert.rejects(old.kaona.block('max'), (e) => !isScopeRefusal(e) && /phrase du serveur/.test(e.message));
    });

    await test('session access: signed in again on the same account only; another one is logged out, this device unchanged', async () => {
        const same = await device();
        let told = 0;
        assert.equal(await signInAgain({ kaona: same.kaona, askCode: (email, check) => { assert.equal(email, ZOE.email); return check('424242'); }, onSignedIn: () => { told++; } }), 'same');
        assert.equal(told, 1);
        assert.equal((await same.db.settings.get('kaona:session')).token, 'tok-mail');
        const other = await device({ mailOpens: MAX });
        assert.equal(await signInAgain({ kaona: other.kaona, askCode: (email, check) => check('424242'), onSignedIn: () => { throw new Error('told'); } }), 'other');
        assert.ok(other.sent.includes('POST /v1/auth/logout tok-mail'), 'that session closed');
        assert.equal((await other.db.settings.get('kaona:session')).token, 'tok-old');
        assert.equal(other.kaona.me().id, ZOE.id);
        // A wrong code is the window's to say, nothing changes.
        await assert.rejects(signInAgain({ kaona: same.kaona, askCode: (email, check) => check('000000') }), /code faux/);
    });

    await test('session access: the device keeps its account (createAccountGate): the same one passes without a question, another never reaches it', async () => {
        for (const [mailOpens, answer] of [[ZOE, 'same'], [MAX, 'other']]) {
            const { kaona, db } = await device({ mailOpens });
            await settleAccount({ db, user: ZOE });
            const asked = [], gated = [];
            const gate = createAccountGate({ db, ask: async (q) => { asked.push(q); return true; } });
            kaona.setAccountGate((user) => { gated.push(user.id); return gate(user); }, () => { throw new Error('restarted'); });
            assert.equal(await mailbox(kaona)(), answer);
            assert.deepEqual([gated, asked], [answer === 'same' ? [ZOE.id] : [], []], answer);
            assert.equal(kaona.me().id, ZOE.id);
        }
        // One form for the code sent by e-mail, that of « Reconnecte-toi ».
        const dialog = fs.readFileSync(new URL('../src/app/email-sign-in.js', import.meta.url), 'utf8');
        assert.match(dialog, /import \{ stepForm, codeStep \} from '\.\/account-lock\.js'/);
        assert.doesNotMatch(dialog, /one-time-code/);
    });

    const DEL = 'DELETE /v1/me ';
    await test('account deletion: a full session, or an older kaona-api, deletes after one question', async () => {
        const { kaona, count } = await device({ code: '' });
        let asked = 0;
        assert.equal(await deleteAccountFlow({ kaona, confirm: async () => { asked++; return true; }, signIn: async () => { throw new Error('asked'); } }), 'deleted');
        assert.deepEqual([asked, count(DEL), kaona.isSignedIn()], [1, 1, false]);
    });

    await test('account deletion: refused, signed in by e-mail on the same account, asked again, then deleted', async () => {
        for (const code of Object.keys(CODES)) {
            const { kaona, count, sent } = await device({ code });
            const asked = [];
            const done = await deleteAccountFlow({ kaona, confirm: async (who) => { asked.push([who.id, count(DEL)]); return true; }, signIn: mailbox(kaona) });
            assert.equal(done, 'deleted');
            assert.deepEqual(asked, [[ZOE.id, 0], [ZOE.id, 1]], 'asked before each request');
            assert.deepEqual(sent.filter((s) => s.startsWith(DEL)), [DEL + 'tok-old', DEL + 'tok-mail']);
            assert.equal(kaona.isSignedIn(), false);
        }
    });

    await test('account deletion: refused, then no to the second question, or the window closed: nothing deleted, still signed in', async () => {
        const again = await device();
        const answers = [true, false];
        assert.equal(await deleteAccountFlow({ kaona: again.kaona, confirm: async () => answers.shift(), signIn: mailbox(again.kaona) }), 'cancelled');
        assert.deepEqual([again.count(DEL), again.kaona.isSignedIn()], [1, true]);
        const closed = await device();
        let asked = 0;
        assert.equal(await deleteAccountFlow({ kaona: closed.kaona, confirm: async () => { asked++; return true; }, signIn: mailbox(closed.kaona, '') }), 'cancelled');
        assert.deepEqual([asked, closed.count(DEL), closed.kaona.isSignedIn()], [1, 1, true]);
    });

    await test('account deletion: another account signed in: it stops, no second question, no account deleted', async () => {
        const { kaona, count, db } = await device({ mailOpens: MAX });
        let asked = 0;
        assert.equal(await deleteAccountFlow({ kaona, confirm: async () => { asked++; return true; }, signIn: mailbox(kaona) }), 'other');
        assert.deepEqual([asked, count(DEL)], [1, 1]);
        assert.equal((await db.settings.get('kaona:session')).token, 'tok-old');
        // The page's account changed while he was asked again: never that one.
        const swap = await device();
        let n = 0;
        const done = await deleteAccountFlow({ kaona: swap.kaona, signIn: mailbox(swap.kaona), confirm: async () => {
            if (++n === 2) { await swap.db.settings.set('kaona:session', { token: 'tok-max', user: MAX, expiresAt: Date.now() + 1e9 }); await swap.kaona.load(); }
            return true;
        } });
        assert.equal(done, 'other');
        assert.equal(swap.count(DEL), 1);
    });

    await test('account deletion: an account without an address, or a server in trouble: the error, nothing asked again', async () => {
        const { kaona, count } = await device({ user: { id: 'u_3', email: null, handle: 'lea' } });
        await assert.rejects(deleteAccountFlow({ kaona, confirm: async () => true, signIn: async () => { throw new Error('asked'); } }), /phrase du serveur/);
        assert.equal(count(DEL), 1);
    });

    await test('session access: the settings keep the deletion button and go through the flow; the words in 15 languages', () => {
        const views = fs.readFileSync(new URL('../src/app/views.js', import.meta.url), 'utf8');
        assert.match(views, /done = await deleteAccountFlow\(\{/);
        assert.doesNotMatch(views, /kaona\.deleteAccount\(\)/, 'never past the flow');
        assert.match(views, /kaona\.isAdmin\(\) !== true \|\| kaona\.adminAccess\(\) !== false/, 'the note: an administrator whose session does not open it');
        assert.equal(ACCESS_LANGS_LIST.length, 13);
        const names = (s) => (s.match(/\{\w+\}/g) || []).join();
        for (const [k, [fr, en]] of Object.entries(accessStrings)) {
            assert.ok(fr && en && fr !== en, k);
            assert.doesNotMatch(en, /\btake/i, k);
            for (const s of [en, ...ACCESS_LANGS_LIST.map((l) => ACCESS_LANGS[l][k])]) assert.equal(names(s), names(fr), k);
        }
    });
}
