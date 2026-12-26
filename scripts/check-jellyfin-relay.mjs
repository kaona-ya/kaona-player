// The account's Jellyfin on a new device, with no password typed (library.js
// autoConnectAccountJellyfin, connect.js 'jellyfinQuickConnect'): the mini PC
// lacks the server the PC has; Quick Connect gives the mini PC a code, Kaona
// Connect takes it to the PC, the PC asks its user, then approves it with its
// own session of the same Jellyfin user, and the mini PC ends with the server.
// Only the code travels. The fake Jellyfin below knows its users: a session
// is one user's, a code is approved once, for the approving session's user,
// and a new sign-in of the same device and user ends the earlier session (as
// Jellyfin 10.9+ does). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createLibrary } from '../src/app/library.js';
import { createConnect, approveJellyfinMode, JELLYFIN_ASK_MS } from '../src/app/connect.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await settle(10); } return false; };

// One Jellyfin server (its own Id), whatever the address it is reached at.
// `users`: name -> { pw, admin }. `policy: false`: /Users/Me without its
// Policy (another version, a proxy that strips fields).
function fakeJellyfin({ id = 'jf-relay-1', users, policy = true, quickConnect = true }) {
    const calls = [];
    const sessions = new Map(); // token -> { user, device, live }
    const pending = new Map(); // code -> { secret, device, user ('' until approved) }
    let n = 0;
    let codes = 0;
    const json = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });
    const part = (init, name) => { const m = new RegExp(name + '="([^"]*)"').exec(String((init.headers || {}).Authorization || '')); return m ? m[1] : ''; };
    const live = (token) => { const s = sessions.get(token); return s && s.live ? s : null; };
    const userId = (name) => 'user-' + name;
    function signIn(user, device) {
        for (const s of sessions.values()) if (s.device === device && s.user === user) s.live = false;
        const token = `tok-${user}-${device}-${++n}`;
        sessions.set(token, { user, device, live: true });
        return json(200, { AccessToken: token, User: { Id: userId(user), Name: user } });
    }
    const bySecret = (secret) => [...pending.entries()].find(([, r]) => r.secret === secret) || [];
    async function handle(u, init = {}) {
        const p = u.pathname;
        const device = part(init, 'DeviceId');
        const token = part(init, 'Token');
        const s = live(token);
        calls.push({ path: p, device, token, user: s ? s.user : '', code: u.searchParams.get('code') || '' });
        if (p === '/System/Info/Public') return json(200, { ServerName: 'nas', Version: '10.11.0', ProductName: 'Jellyfin Server', Id: id });
        if (p === '/Users/AuthenticateByName') {
            const b = JSON.parse(init.body);
            const name = String(b.Username || '').toLowerCase();
            if (!users[name] || users[name].pw !== b.Pw) return json(401);
            return signIn(name, device);
        }
        if (p === '/QuickConnect/Enabled') return json(200, quickConnect);
        if (p === '/QuickConnect/Initiate') {
            const code = String(482910 + ++codes);
            pending.set(code, { secret: 'secret-' + code, device, user: '' });
            return json(200, { Code: code, Secret: 'secret-' + code });
        }
        if (p === '/QuickConnect/Authorize') {
            if (!s) return json(401);
            const r = pending.get(u.searchParams.get('code'));
            if (!r) return json(404);
            // Approved already: Jellyfin's InvalidOperationException, a 500
            // whose message production hides (outside its development mode).
            if (r.user) return { ok: false, status: 500, text: async () => 'Error processing request.', json: async () => { throw new SyntaxError('not JSON'); } };
            r.user = s.user;
            return json(200, true);
        }
        if (p === '/QuickConnect/Connect') {
            const [, r] = bySecret(u.searchParams.get('secret'));
            return r ? json(200, { Authenticated: !!r.user, Secret: r.secret }) : json(404);
        }
        if (p === '/Users/AuthenticateWithQuickConnect') {
            const [code, r] = bySecret(JSON.parse(init.body).Secret);
            if (!r || !r.user) return json(401);
            pending.delete(code);
            return signIn(r.user, device);
        }
        if (p === '/Sessions/Logout') { if (s) s.live = false; return json(204); }
        if (!s) return json(401);
        if (p === '/Users/Me') return json(200, { Id: userId(s.user), Name: s.user, ...(policy ? { Policy: { IsAdministrator: !!users[s.user].admin } } : {}) });
        if (p.startsWith('/Users/')) return json(200, { Id: userId(s.user) });
        return json(200, { Items: [], TotalRecordCount: 0 });
    }
    return {
        handle,
        calls,
        count: (path) => calls.filter((c) => c.path === path).length,
        approvals: () => calls.filter((c) => c.path === '/QuickConnect/Authorize'),
        live: (token) => !!live(token),
        userOf: (token) => (sessions.get(token) || {}).user || '',
        // A sign-in made here, as another app would: for a row seeded in a device's database.
        token(user, device) { const pw = users[user].pw; return handle(new URL('https://seed/Users/AuthenticateByName'), { method: 'POST', headers: { Authorization: `MediaBrowser DeviceId="${device}"` }, body: JSON.stringify({ Username: user, Pw: pw }) }).then((r) => r.json()); },
    };
}

// What a device reaches: host -> Jellyfin; a host in `down` does not answer
// (a Set given there may change during the test: the device moves).
function network(hosts, { down = [] } = {}) {
    const off = down instanceof Set ? down : new Set(down);
    return async (url, init = {}) => {
        const u = new URL(url);
        const jf = hosts[u.host];
        if (!jf || off.has(u.host)) throw new TypeError('fetch failed');
        return jf.handle(u, init);
    };
}

async function device(name, { email, accountStore, fetchImpl, seed = null, jellyfinMusic }) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:qc:' + name });
    if (seed) await seed(db);
    const kaona = createKaonaClient({ db, accountStore });
    await kaona.load();
    await kaona.requestMagicLink(email);
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl };
    const library = createLibrary({ db, platform, kaona, ...(jellyfinMusic === undefined ? {} : { jellyfinMusic }) });
    await library.load();
    const events = [];
    // The code shown on this device while it waits (app.js), then '' once done.
    const codes = [];
    library.onChange((what, d) => { if (what === 'jellyfin-auto-added') events.push(d); if (what === 'jellyfin-code') codes.push(d); });
    const toasts = [];
    // The question « Autoriser » / « Refuser », answered by the test.
    const asks = [];
    const ask = (q) => new Promise((resolve) => { asks.push({ ...q, answer: resolve }); });
    const connect = createConnect({ getPlayer: () => null, library, kaona, deviceName: name, kind: 'desktop', toast: (t) => toasts.push(t), db, ask });
    connect.start();
    const sent = [];
    // As main.js wires it, with a short wait between the questions to Jellyfin;
    // after the sync of the account's sources (load starts one), as there.
    const auto = async (o = {}) => {
        await until(() => !library.syncingSources);
        return library.autoConnectAccountJellyfin({
            name,
            sendOrder: (args) => { sent.push(args); return connect.sendOthers('jellyfinQuickConnect', args); },
            online: () => connect.others.map((d) => d.id),
            intervalMs: 20,
            ...o,
        });
    };
    const jellyfins = () => library.servers.filter((s) => s.kind === 'jellyfin');
    const sees = (other) => until(() => connect.others.some((d) => d.id === other.library.deviceId));
    // The app opened again on this device: a new library on the same database.
    const relaunch = async () => {
        const again = createLibrary({ db, platform, kaona });
        await again.load();
        await until(() => !again.syncingSources);
        return again;
    };
    // This device goes away (off the account's list, signed out).
    const leave = async () => { await kaona.connectLeave(library.deviceId); await kaona.signOut(); };
    return { name, db, kaona, library, connect, events, codes, toasts, asks, sent, auto, jellyfins, sees, relaunch, leave };
}
const tried = async (d) => (await d.db.settings.get('jellyfin:autoTried', {})) || {};
const sourceState = async (d) => (await d.db.settings.get('sources:state', {})) || {};
const HOUR = 60 * 60 * 1000;
// A Jellyfin row as another app version would have left it in a device's database.
async function seedRows(db, jf, devId, rows) {
    await db.settings.set('kaona:deviceId', devId);
    for (const r of rows) {
        const auth = await (r.jf || jf).token(r.user, devId);
        await db.servers.add({ id: r.id, kind: 'jellyfin', name: r.name || 'Jellyfin', url: r.url, username: r.user, token: auth.AccessToken, salt: auth.User.Id, addedAt: Date.now() });
    }
}

function scenario(email) {
    let shared = {};
    const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
    const all = [];
    return {
        add: async (name, o) => { const d = await device(name, { email, accountStore, ...o }); all.push(d); return d; },
        // Signed out, the loops end: else they keep the tests from exiting.
        end: async () => { for (const d of all) { for (const q of d.asks) q.answer(false); await d.kaona.signOut(); } },
    };
}

export async function jellyfinRelayTests(test) {
    await test('jellyfin relay: the mini PC gets the PC\'s Jellyfin by Quick Connect once the PC says « Autoriser », no password', async () => {
        const sc = scenario('qc-relay-1@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: true } } });
        const fetchImpl = network({ 'movies.example.org': jf });
        try {
            const pc = await sc.add('PC', { fetchImpl });
            const row = await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            assert.equal(src.key, 'jf-relay-1', 'the server\'s own id on the account');

            const nas = await sc.add('Mini PC', { fetchImpl });
            await nas.library.syncSources();
            assert.ok(nas.library.accountSources.some((x) => x.id === src.id && !x.local), 'offered on the mini PC');

            // Nobody online to approve it: nothing asked of Jellyfin, nor counted as tried.
            assert.deepEqual(await nas.auto({ online: () => [] }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 0);

            assert.ok(await nas.sees(pc), 'the mini PC sees the PC online');
            const going = nas.auto();
            assert.ok(await until(() => pc.asks.length === 1), 'the PC asks its user');
            assert.deepEqual({ who: pc.asks[0].who, server: pc.asks[0].server, user: pc.asks[0].user, plain: pc.asks[0].plain }, { who: 'Mini PC', server: pc.jellyfins()[0].name, user: 'lucas', plain: false });
            assert.equal(jf.approvals().length, 0, 'nothing approved before « Autoriser »');
            assert.equal(nas.jellyfins().length, 0);

            // What travelled: the code, how to know the server, its user; nothing secret.
            assert.equal(nas.sent.length, 1);
            assert.deepEqual(Object.keys(nas.sent[0]).sort(), ['code', 'key', 'name', 'url', 'user']);
            assert.deepEqual({ ...nas.sent[0], code: '' }, { key: 'jf-relay-1', url: 'https://movies.example.org', code: '', name: 'Mini PC', user: 'lucas' });
            assert.ok(/^\d{6,10}$/.test(nas.sent[0].code));
            assert.ok(!/tok-|sesame|secret/.test(JSON.stringify(nas.sent)), 'no token, password or secret');
            // The mini PC shows its code while it waits; the PC's question gives its last 3 digits.
            assert.deepEqual(nas.codes.at(-1), { id: src.id, name: 'Jellyfin', code: nas.sent[0].code });
            assert.equal(pc.asks[0].end, nas.sent[0].code.slice(-3));

            // While the question is open: another order of the same sender (for
            // another server) is not asked, and a sender that is not a device
            // of the account online is not asked at all.
            await nas.connect.send(pc.library.deviceId, 'jellyfinQuickConnect', { ...nas.sent[0], key: 'jf-other-9', url: '', code: '999111' });
            await nas.kaona.connectCommand({ from: 'kaona-ghost-device', to: pc.library.deviceId, cmd: 'jellyfinQuickConnect', args: { ...nas.sent[0], code: '999112', name: 'Ghost' } });
            await settle(150);
            assert.equal(pc.asks.length, 1, 'one question only');

            pc.asks[0].answer(true);
            assert.deepEqual(await going, ['Jellyfin']);
            const there = nas.jellyfins()[0];
            assert.ok(there, 'the server is on the mini PC');
            assert.equal(jf.userOf(there.token), 'lucas', 'a session of the account\'s user');
            assert.ok(jf.live(there.token), 'and a working one');
            assert.equal(there.url, 'https://movies.example.org');
            assert.deepEqual(nas.events, [{ name: 'Jellyfin' }], 'the app can say so');
            assert.equal(nas.codes.at(-1).code, '', 'the code no longer shown');

            // No password on the mini PC; the PC approved it, with its own session.
            assert.ok(!jf.calls.some((c) => c.path === '/Users/AuthenticateByName' && c.device === nas.library.deviceId), 'no password used on the mini PC');
            const approvals = jf.approvals();
            assert.equal(approvals.length, 1);
            assert.equal(approvals[0].code, nas.sent[0].code, 'the code the mini PC sent');
            assert.equal(approvals[0].device, pc.library.deviceId);
            assert.equal(approvals[0].token, pc.jellyfins()[0].token);
            assert.ok(pc.toasts.includes('Mini PC connecté à ' + pc.jellyfins()[0].name), 'the PC says who it let in');
            assert.ok(jf.live(pc.jellyfins()[0].token), 'the PC\'s own session goes on');

            // The same source as the PC's: its songs' references work on the mini PC.
            await nas.library.syncSources();
            assert.equal(nas.library.accountSourceId(there), src.id);
            assert.equal(nas.library.idFromRef(pc.library.portableRef(`sub:${row.id}:s1`)), `sub:${there.id}:s1`);
            assert.ok(nas.library.accountSources.every((x) => x.local), 'nothing left on offer');
            assert.equal((await nas.kaona.listSources()).length, 1, 'no second source on the account');

            // The setting as stored, older true/false included.
            assert.deepEqual([undefined, true, 'ask', 'auto', 'off', false, 'x'].map(approveJellyfinMode), ['ask', 'ask', 'ask', 'auto', 'off', 'off', 'ask']);
            // The mock refuses what kaona-api refuses: an http address, hidden characters.
            const good = { key: 'jf-relay-1', url: 'https://movies.example.org', code: '111224', name: 'Mini PC', user: 'lucas' };
            for (const bad of [{ url: 'http://movies.example.org' }, { name: 'PC \u202eSAN' }, { user: 'lu\u200bcas' }, { user: 'u'.repeat(201) }]) {
                await assert.rejects(nas.connect.send(pc.library.deviceId, 'jellyfinQuickConnect', { ...good, ...bad }), (e) => e.status === 400, JSON.stringify(bad));
            }
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: « Refuser » approves nothing; a try is kept on the device: not again for the same devices, nor when one leaves, nor after a relaunch; a new device gives one more; after two tries nobody approved, none by itself until « Sans mot de passe »', async () => {
        const sc = scenario('qc-relay-2@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        const fetchImpl = network({ 'movies.example.org': jf });
        try {
            const pc = await sc.add('PC', { fetchImpl });
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            const phone = await sc.add('iPhone', { fetchImpl });
            await phone.library.syncSources();
            assert.ok(await phone.sees(pc));

            const going = phone.auto({ timeoutMs: 600 });
            assert.ok(await until(() => pc.asks.length === 1), 'the PC asks');
            pc.asks[0].answer(false);
            assert.deepEqual(await going, [], 'refused: given up');
            assert.equal(jf.approvals().length, 0, 'nothing approved');
            assert.equal(phone.jellyfins().length, 0);
            assert.ok(phone.library.accountSources.some((x) => x.kind === 'jellyfin' && !x.local), 'still on offer in Sources');
            assert.equal(pc.toasts.length, 0, 'nothing said');
            const first = (await tried(phone))[src.id];
            assert.deepEqual(first.ids, [pc.library.deviceId], 'kept: the devices online then');
            assert.ok(Date.now() - first.at < 60000 && !first.backoffUntil);
            assert.equal(first.misses, 1, 'a try nobody approved');

            // Asked again with the same devices online: not tried again.
            const initiated = jf.count('/QuickConnect/Initiate');
            assert.deepEqual(await phone.auto({ timeoutMs: 600 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), initiated, 'no new code');
            // The app opened again: not tried again either (kept on the device).
            const relaunched = await phone.relaunch();
            assert.deepEqual(await relaunched.autoConnectAccountJellyfin({ name: 'iPhone', sendOrder: async () => { throw new Error('nothing to send'); }, online: () => [pc.library.deviceId], intervalMs: 20, timeoutMs: 600 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), initiated, 'no new code after a relaunch');
            assert.equal(pc.asks.length, 1);

            // A tablet comes online (it does not have the server): one more try.
            const tablet = await sc.add('Tablet', { fetchImpl });
            assert.ok(await phone.sees(tablet));
            const second = phone.auto({ timeoutMs: 600 });
            assert.ok(await until(() => pc.asks.length === 2), 'the PC asks again');
            pc.asks[1].answer(false);
            assert.deepEqual(await second, []);
            assert.equal(jf.count('/QuickConnect/Initiate'), initiated + 1);
            assert.deepEqual([...(await tried(phone))[src.id].ids].sort(), [pc.library.deviceId, tablet.library.deviceId].sort(), 'the set grows');
            assert.equal((await tried(phone))[src.id].misses, 2, 'two tries nobody approved');

            // The tablet leaves: the devices online are fewer, nothing new to ask.
            await tablet.leave();
            assert.ok(await until(() => !phone.connect.others.some((d) => d.id === tablet.library.deviceId)), 'the tablet is gone');
            assert.deepEqual(await phone.auto({ timeoutMs: 600 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), initiated + 1, 'a device leaving asks nothing');
            assert.equal(pc.asks.length, 2);
            assert.equal(tablet.asks.length, 0, 'a device without the server asks nothing');

            // Two tries nobody approved: none more by itself, a day later nor
            // with a new device online, nor after a relaunch.
            const all = await tried(phone);
            all[src.id] = { ...all[src.id], at: Date.now() - 25 * HOUR };
            await phone.db.settings.set('jellyfin:autoTried', all);
            const laptop = await sc.add('Laptop', { fetchImpl });
            assert.ok(await phone.sees(laptop));
            assert.deepEqual(await phone.auto({ timeoutMs: 600 }), []);
            const again = await phone.relaunch();
            assert.deepEqual(await again.autoConnectAccountJellyfin({ name: 'iPhone', sendOrder: async () => { throw new Error('nothing to send'); }, online: () => [pc.library.deviceId, laptop.library.deviceId], intervalMs: 20, timeoutMs: 600 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), initiated + 1, 'no new code');
            assert.equal(pc.asks.length, 2);
            assert.equal((await tried(phone))[src.id].misses, 2, 'kept');

            // The user acts in Sources: « Sans mot de passe » (here given up):
            // its tries no longer count, the automatic pass may ask again.
            const manual = await phone.library.quickConnectFromAccount(phone.library.accountSources.find((x) => x.id === src.id), { intervalMs: 20, timeoutMs: 3000 });
            manual.cancel();
            assert.equal(await manual.done, null);
            assert.equal((await tried(phone))[src.id].misses, undefined, 'its tries no longer count');
            const third = phone.auto();
            assert.ok(await until(() => pc.asks.length === 3), 'asked again');
            pc.asks[2].answer(true);
            assert.deepEqual(await third, ['Jellyfin']);
            assert.equal(jf.count('/QuickConnect/Initiate'), initiated + 3, 'the second try, « Sans mot de passe », the third');
            assert.equal(phone.jellyfins().length, 1);
            assert.equal(laptop.asks.length, 0);
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: two users on the PC, only the right one approves; « Sans demander » never for an administrator; « Jamais »; a code approved for another user is given back', async () => {
        const sc = scenario('qc-relay-3@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: true }, invite: { pw: 'bienvenue', admin: false } } });
        const fetchImpl = network({ 'movies.example.org': jf });
        try {
            const pc = await sc.add('PC', { fetchImpl });
            // The guest first: the first row of that server on the PC.
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'invite', password: 'bienvenue' });
            await settle();
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            assert.equal((await pc.kaona.listSources()).length, 2, 'one source per user');
            const pcRow = (user) => pc.jellyfins().find((s) => s.username === user);
            await pc.db.settings.set('connect:approveJellyfin', 'auto');

            const nas = await sc.add('Mini PC', { fetchImpl });
            await nas.library.syncSources();
            assert.ok(await nas.sees(pc));
            const going = nas.auto();
            // The guest is not an administrator: approved without a question. Lucas is: asked anyway.
            assert.ok(await until(() => pc.asks.length === 1), 'asked for the administrator');
            assert.equal(pc.asks[0].user, 'lucas');
            pc.asks[0].answer(true);
            assert.deepEqual((await going).length, 2);
            assert.equal(pc.asks.length, 1, 'no question for the guest');

            const nasRow = (user) => nas.jellyfins().find((s) => s.username === user);
            assert.equal(nas.jellyfins().length, 2);
            assert.equal(jf.userOf(nasRow('lucas').token), 'lucas', 'lucas\'s row holds a session of lucas');
            assert.equal(jf.userOf(nasRow('invite').token), 'invite', 'the guest\'s row a session of the guest');
            assert.ok(jf.live(nasRow('lucas').token) && jf.live(nasRow('invite').token));
            // Each approved by the PC's row of the same user; both PC sessions go on.
            const byToken = new Map(jf.approvals().map((c) => [c.token, c.user]));
            assert.deepEqual([...byToken.values()].sort(), ['invite', 'lucas']);
            assert.ok(byToken.has(pcRow('lucas').token) && byToken.has(pcRow('invite').token));
            assert.ok(jf.live(pcRow('lucas').token) && jf.live(pcRow('invite').token));

            // A code approved for another user (an older device, Jellyfin's own
            // page): the new session is given back, nothing is added.
            const tablet = await sc.add('Tablet', { fetchImpl });
            await tablet.library.syncSources();
            const lucasSrc = tablet.library.accountSources.find((x) => x.username === 'lucas');
            const run = await tablet.library.quickConnectFromAccount(lucasSrc, { intervalMs: 20, timeoutMs: 3000 });
            await jf.handle(new URL(`https://movies.example.org/QuickConnect/Authorize?code=${run.code}`), { method: 'POST', headers: { Authorization: `MediaBrowser DeviceId="${pc.library.deviceId}", Token="${pcRow('invite').token}"` } });
            await assert.rejects(run.done, /autre utilisateur Jellyfin que lucas/);
            const given = jf.calls.filter((c) => c.path === '/Sessions/Logout' && c.device === tablet.library.deviceId);
            assert.equal(given.length, 1, 'the session given back');
            assert.ok(!jf.live(given[0].token));
            assert.equal(tablet.jellyfins().length, 0, 'nothing added');

            // « Jamais »: no question, no approval.
            await pc.db.settings.set('connect:approveJellyfin', 'off');
            await nas.db.settings.set('connect:approveJellyfin', 'off');
            const before = jf.approvals().length;
            assert.ok(await tablet.sees(pc));
            assert.deepEqual(await tablet.auto({ timeoutMs: 300 }), []);
            assert.equal(tablet.sent.length, 2, 'it did ask, for both sources');
            assert.equal(jf.approvals().length, before);
            assert.equal(pc.asks.length + nas.asks.length, 1, 'nobody asked');
            assert.equal(tablet.jellyfins().length, 0);

            // A code approved for another user on a device that has its own row
            // of that user: the sign-in ended that row's session, so the row
            // takes the new one; nothing logged out, nothing added.
            const tab2Id = 'kaona-tablet2-qc3';
            const tablet2 = await sc.add('Tablet 2', { fetchImpl, seed: (db) => seedRows(db, jf, tab2Id, [{ id: 'sGuest', url: 'https://movies.example.org', user: 'invite' }]) });
            await tablet2.db.settings.set('connect:approveJellyfin', 'off');
            await tablet2.library.syncSources();
            const guestToken = tablet2.jellyfins()[0].token;
            assert.ok(jf.live(guestToken));
            const run2 = await tablet2.library.quickConnectFromAccount(tablet2.library.accountSources.find((x) => x.username === 'lucas'), { intervalMs: 20, timeoutMs: 3000 });
            await jf.handle(new URL(`https://movies.example.org/QuickConnect/Authorize?code=${run2.code}`), { method: 'POST', headers: { Authorization: `MediaBrowser DeviceId="${pc.library.deviceId}", Token="${pcRow('invite').token}"` } });
            await assert.rejects(run2.done, /autre utilisateur Jellyfin que lucas/);
            assert.equal(jf.calls.filter((c) => c.path === '/Sessions/Logout' && c.device === tab2Id).length, 0, 'nothing logged out');
            const rows2 = tablet2.jellyfins();
            assert.equal(rows2.length, 1, 'nothing added');
            assert.equal(rows2[0].id, 'sGuest');
            assert.ok(!jf.live(guestToken), 'the sign-in ended its earlier session');
            assert.ok(jf.live(rows2[0].token), 'the guest\'s row works again');
            assert.equal(jf.userOf(rows2[0].token), 'invite');
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: a row of the same user whose server\'s Id is unknown (the same server away, or another one): no session given to it, no Id written, no automatic try; « Sans mot de passe » adds a row of its own', async () => {
        const sc = scenario('qc-relay-4@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        // A friend's Jellyfin, another server: the same user name there.
        const friend = fakeJellyfin({ id: 'jf-friend-7', users: { lucas: { pw: 'amis', admin: true } } });
        const hosts = { 'movies.example.org': jf, 'jellyfin.vpn.example': jf, 'friend.example.net': friend };
        try {
            const pc = await sc.add('PC', { fetchImpl: network(hosts) });
            const pcRow = await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            await pc.db.settings.set('connect:approveJellyfin', 'auto');

            // The phone added that server through its VPN, long ago; the VPN is
            // off now. Its row may be that server: nothing proves it either way.
            const phone = await sc.add('iPhone', { fetchImpl: network(hosts, { down: ['jellyfin.vpn.example'] }), seed: (db) => seedRows(db, jf, 'kaona-phone-qc4', [{ id: 'sOldTailnet', url: 'https://jellyfin.vpn.example', user: 'lucas' }]) });
            const oldToken = phone.jellyfins()[0].token;
            await phone.library.syncSources();
            assert.ok(await phone.sees(pc));
            assert.deepEqual(await phone.auto(), []);
            assert.equal(phone.sent.length, 0, 'no automatic try');
            assert.equal(jf.count('/QuickConnect/Initiate'), 0, 'no code asked for');
            assert.equal(phone.jellyfins().length, 1);
            assert.equal(phone.jellyfins()[0].token, oldToken, 'its session untouched');
            assert.ok(jf.live(oldToken));
            assert.equal((await sourceState(phone)).keys.sOldTailnet, undefined, 'no server Id written for it');
            assert.ok(phone.library.accountSources.some((x) => x.id === src.id && !x.local), 'on offer in Sources');
            // One more device online: still nothing.
            const tablet = await sc.add('Tablet', { fetchImpl: network(hosts) });
            assert.ok(await phone.sees(tablet));
            assert.deepEqual(await phone.auto(), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 0);

            // An iPad with the friend's server (away now), the same user name,
            // its Id unknown: no automatic try either.
            const ipad = await sc.add('iPad', { jellyfinMusic: false, fetchImpl: network(hosts, { down: ['friend.example.net'] }), seed: (db) => seedRows(db, jf, 'kaona-ipad-qc4', [{ id: 'sFriend', name: 'Chez Paul', url: 'https://friend.example.net', user: 'lucas', jf: friend }]) });
            const friendToken = ipad.jellyfins()[0].token;
            await ipad.library.syncSources();
            assert.ok(await ipad.sees(pc));
            assert.deepEqual(await ipad.auto(), []);
            assert.equal(ipad.sent.length, 0, 'no automatic try');
            assert.equal(jf.count('/QuickConnect/Initiate'), 0);
            assert.equal((await sourceState(ipad)).keys.sFriend, undefined);

            // « Sans mot de passe » there, approved from the PC: a row of its
            // own; the friend's row keeps its session, its address, no Id.
            const run = await ipad.library.quickConnectFromAccount(ipad.library.accountSources.find((x) => x.id === src.id), { intervalMs: 20, timeoutMs: 3000 });
            await pc.library.authorizeQuickConnect(pcRow.id, run.code);
            const added = await run.done;
            assert.equal(run.reused, false);
            const rows = ipad.jellyfins();
            assert.equal(rows.length, 2, 'a row of its own');
            const theFriend = rows.find((s) => s.id === 'sFriend');
            assert.equal(theFriend.token, friendToken, 'the friend\'s session kept');
            assert.ok(friend.live(friendToken));
            assert.equal(theFriend.url, 'https://friend.example.net');
            assert.equal(added.url, 'https://movies.example.org');
            assert.equal(ipad.library.musicOn(added.id), true, 'added by hand (« Sans mot de passe »): its music on');
            assert.ok(jf.live(added.token) && jf.userOf(added.token) === 'lucas');
            const keys = (await sourceState(ipad)).keys;
            assert.equal(keys.sFriend, undefined, 'still no Id for the friend\'s row');
            assert.equal(keys[added.id], 'jf-relay-1');
            assert.ok(!friend.calls.some((c) => c.token === added.token), 'the mini PC\'s session never sent to the friend\'s server');
            assert.ok(ipad.library.accountSources.find((x) => x.id === src.id).local, 'the account\'s source is here now');
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: inside Kaona Player, a server connected by itself keeps its music off', async () => {
        const sc = scenario('qc-relay-music@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: true } } });
        const fetchImpl = network({ 'movies.example.org': jf });
        try {
            const pc = await sc.add('PC', { fetchImpl });
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const nas = await sc.add('Mini PC', { fetchImpl, jellyfinMusic: false });
            await nas.library.syncSources();
            assert.ok(await nas.sees(pc));
            const going = nas.auto();
            assert.ok(await until(() => pc.asks.length === 1));
            pc.asks[0].answer(true);
            assert.deepEqual(await going, ['Jellyfin']);
            const [row] = nas.library.allServers.filter((x) => x.kind === 'jellyfin');
            assert.equal(nas.library.musicOn(row.id), false);
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: https first, only an https spare; a code read at an http address goes by the server\'s Id alone and is always asked, saying so', async () => {
        const sc = scenario('qc-relay-5@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        const hosts = { '192.168.5.10:8096': jf, 'movies.example.org': jf };
        try {
            // The PC at home: the LAN address, the public one as its spare.
            const pc = await sc.add('PC', { fetchImpl: network(hosts) });
            const row = await pc.library.addServer({ name: 'Jellyfin', url: 'http://192.168.5.10:8096', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.setSpareUrl(row.id, 'https://movies.example.org');
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            assert.deepEqual({ url: src.url, spare: src.spare, key: src.key }, { url: 'http://192.168.5.10:8096', spare: 'https://movies.example.org', key: 'jf-relay-1' });
            await pc.db.settings.set('connect:approveJellyfin', 'auto');

            // A phone away from home: through the public address; the LAN's http
            // address is not its spare (its token would travel in clear).
            const phone = await sc.add('iPhone', { fetchImpl: network(hosts, { down: ['192.168.5.10:8096'] }) });
            await phone.library.syncSources();
            assert.ok(await phone.sees(pc));
            assert.deepEqual(await phone.auto(), ['Jellyfin']);
            assert.equal(pc.asks.length, 0, 'https, not an administrator: « Sans demander »');
            const p = phone.jellyfins()[0];
            assert.equal(p.url, 'https://movies.example.org');
            assert.equal(phone.library.spareUrl(p.id), '', 'no http spare');
            assert.equal(phone.sent.at(-1).url, 'https://movies.example.org');
            await phone.db.settings.set('connect:approveJellyfin', 'off');

            // A tablet at home reaches both: the https address first.
            const tablet = await sc.add('Tablet', { fetchImpl: network(hosts) });
            await tablet.library.syncSources();
            assert.ok(await tablet.sees(pc));
            assert.deepEqual(await tablet.auto(), ['Jellyfin']);
            assert.equal(tablet.sent.at(-1).url, 'https://movies.example.org', 'https tried first');
            assert.equal(tablet.jellyfins()[0].url, 'https://movies.example.org');
            assert.equal(pc.asks.length, 0);
            await tablet.db.settings.set('connect:approveJellyfin', 'off');

            // The mini PC at home, its public address not answering there: the http
            // one. Only the server's Id goes (the PC knows it), and the PC asks
            // although it is set to « Sans demander », saying the code came by http.
            const nas = await sc.add('Mini PC', { fetchImpl: network(hosts, { down: ['movies.example.org'] }) });
            await nas.library.syncSources();
            assert.ok(await nas.sees(pc));
            const going = nas.auto();
            assert.ok(await until(() => pc.asks.length === 1), 'asked, whatever the setting');
            assert.equal(pc.asks[0].plain, true, 'the question says the code came by http');
            assert.deepEqual({ key: nas.sent.at(-1).key, url: nas.sent.at(-1).url }, { key: 'jf-relay-1', url: '' });
            pc.asks[0].answer(true);
            assert.deepEqual(await going, ['Jellyfin']);
            const n = nas.jellyfins()[0];
            assert.equal(n.url, 'http://192.168.5.10:8096');
            assert.equal(nas.library.spareUrl(n.id), '', 'the account\'s spare: asked about first');
            assert.deepEqual(nas.library.askedAddress(n.id), { url: '', spare: 'https://movies.example.org' });
            await nas.library.syncSources({ push: true });
            assert.equal((await pc.kaona.listSources())[0].spare, 'https://movies.example.org', 'the account keeps it meanwhile');
            await nas.library.acceptAddress(n.id, nas.library.askedAddress(n.id));
            assert.equal(nas.library.spareUrl(n.id), 'https://movies.example.org', 'the account\'s spare, as named');
            assert.equal((await sourceState(nas)).accountAddr[n.id], undefined, 'the account\'s own pair: nothing kept aside');
            assert.ok(jf.live(n.token));
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: the account refuses the order (a kaona-api without it): one code at most, as main.js wires it, and an hour\'s back-off kept on the device; a code that reached nobody: the same', async () => {
        const sc = scenario('qc-relay-6@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        const fetchImpl = network({ 'movies.example.org': jf });
        let stopWatch = () => {};
        try {
            const pc = await sc.add('PC', { fetchImpl });
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();

            // The phone's account (kaona-api) does not know the order yet.
            const phone = await sc.add('iPhone', { fetchImpl });
            const realCommand = phone.kaona.connectCommand;
            let refused = 0;
            phone.kaona.connectCommand = async (o) => {
                if (o.cmd === 'jellyfinQuickConnect') { refused++; throw Object.assign(new Error('commande inconnue'), { status: 400 }); }
                return realCommand(o);
            };
            await phone.library.syncSources();
            assert.ok(await phone.sees(pc));
            // As main.js wires it, without its filter: a pass at each reply of
            // the device list (every heartbeat, every long poll).
            let calls = 0;
            stopWatch = phone.connect.watch(() => { calls++; phone.auto().catch(() => {}); });
            assert.ok(await until(() => calls >= 10, 10000), 'the list comes again and again');
            const tablet = await sc.add('Tablet', { fetchImpl });
            assert.ok(await phone.sees(tablet), 'one more device online');
            const more = calls;
            assert.ok(await until(() => calls >= more + 10));
            stopWatch();
            assert.deepEqual(await phone.auto(), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 1, 'one code, not one per list');
            assert.equal(refused, 1, 'one order refused, then nothing more sent');
            assert.equal(pc.asks.length, 0);
            const rec = (await tried(phone))[src.id];
            assert.ok(rec && rec.backoffUntil > Date.now() + 50 * 60 * 1000, 'an hour\'s back-off kept on the device');
            assert.equal(rec.at, undefined, 'the try itself not counted');

            // The app opened again within the hour: nothing asked of Jellyfin.
            phone.kaona.connectCommand = realCommand;
            const nobody = [];
            const sendNobody = async (args) => { nobody.push(args); return 0; };
            const again = await phone.relaunch();
            assert.deepEqual(await again.autoConnectAccountJellyfin({ name: 'iPhone', sendOrder: sendNobody, online: () => [pc.library.deviceId, tablet.library.deviceId], intervalMs: 20 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 1, 'still one code');
            assert.equal(nobody.length, 0);

            // An hour later: one more code. It reaches nobody: given up at once,
            // and the same back-off (for that session, and kept).
            const all = await tried(phone);
            all[src.id] = { ...all[src.id], backoffUntil: Date.now() - 1000 };
            await phone.db.settings.set('jellyfin:autoTried', all);
            const later = await phone.relaunch();
            const t0 = Date.now();
            assert.deepEqual(await later.autoConnectAccountJellyfin({ name: 'iPhone', sendOrder: sendNobody, online: () => [pc.library.deviceId], intervalMs: 20 }), []);
            assert.ok(Date.now() - t0 < 2500, 'not waited for');
            assert.equal(jf.count('/QuickConnect/Initiate'), 2);
            assert.equal(nobody.length, 1);
            assert.ok((await tried(phone))[src.id].backoffUntil > Date.now() + 50 * 60 * 1000);
            // That session, even with a new device online: nothing more.
            assert.deepEqual(await later.autoConnectAccountJellyfin({ name: 'iPhone', sendOrder: sendNobody, online: () => [pc.library.deviceId, 'kaona-new-device-6'], intervalMs: 20 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 2);
            // Nobody online: no code at all.
            const fresh = await phone.relaunch();
            const t = await tried(phone);
            delete t[src.id];
            await phone.db.settings.set('jellyfin:autoTried', t);
            assert.deepEqual(await fresh.autoConnectAccountJellyfin({ name: 'iPhone', sendOrder: sendNobody, online: () => [], intervalMs: 20 }), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 2, 'no code before someone can take it');
        } finally { stopWatch(); await sc.end(); }
    });

    await test('jellyfin relay: while a question is open, any other order from that sender is dropped (one with another code, sent in its name, included); the question gives the last 3 digits of the code the requester shows, and only that code is approved; two devices asked, the second « Autoriser » ends quietly (Jellyfin\'s 500); the question closes before the requester stops waiting', async () => {
        const sc = scenario('qc-relay-7@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: true } } });
        const fetchImpl = network({ 'movies.example.org': jf });
        const warn = console.warn;
        const warned = [];
        try {
            assert.ok(JELLYFIN_ASK_MS === 90 * 1000 && JELLYFIN_ASK_MS < 3 * 60 * 1000, 'the question ends before the requester\'s wait (3 min)');
            const pc = await sc.add('PC', { fetchImpl });
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            const laptop = await sc.add('Laptop', { fetchImpl });
            await laptop.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await laptop.library.syncSources();
            assert.equal((await laptop.kaona.listSources()).length, 1, 'the same source');

            const nas = await sc.add('Mini PC', { fetchImpl });
            await nas.library.syncSources();
            assert.ok(await nas.sees(pc) && await nas.sees(laptop));
            const going = nas.auto({ timeoutMs: 1500 });
            assert.ok(await until(() => pc.asks.length === 1 && laptop.asks.length === 1), 'both devices that have it ask');
            const firstCode = nas.sent[0].code;
            // The mini PC shows its code while it waits; both questions give its last 3 digits.
            assert.equal(nas.codes.at(-1).code, firstCode);
            assert.deepEqual([pc.asks[0].end, laptop.asks[0].end], [firstCode.slice(-3), firstCode.slice(-3)]);

            // Someone who holds the account's token, not the mini PC: a code of
            // its own at the same address, sent in the mini PC's name for the
            // same server and user while the questions are open. Dropped:
            // no second question, the open ones keep the mini PC's code.
            const forged = await jf.handle(new URL('https://movies.example.org/QuickConnect/Initiate'), { method: 'POST', headers: { Authorization: 'MediaBrowser DeviceId="kaona-forger-7"' } }).then((r) => r.json());
            assert.notEqual(forged.Code.slice(-3), firstCode.slice(-3), 'another ending');
            for (const to of [pc.library.deviceId, laptop.library.deviceId]) {
                await nas.kaona.connectCommand({ from: nas.library.deviceId, to, cmd: 'jellyfinQuickConnect', args: { ...nas.sent[0], code: forged.Code } });
            }
            // The mini PC's app opened again meanwhile: a newer code of its own for
            // the same server and user. Dropped too.
            const run = await nas.library.quickConnectFromAccount(nas.library.accountSources.find((x) => x.id === src.id), { intervalMs: 20, timeoutMs: 3000 });
            assert.equal(await nas.connect.sendOthers('jellyfinQuickConnect', { ...nas.sent[0], code: run.code }), 2);
            await settle(150);
            assert.equal(pc.asks.length + laptop.asks.length, 2, 'no second question');
            assert.deepEqual([pc.asks[0].end, laptop.asks[0].end], [firstCode.slice(-3), firstCode.slice(-3)], 'the questions still give the first code\'s ending');

            console.warn = (...a) => { warned.push(a.map(String).join(' ')); };
            pc.asks[0].answer(true);
            laptop.asks[0].answer(true);
            assert.deepEqual(await going, ['Jellyfin'], 'the code the questions showed, approved and collected');
            assert.ok(await until(() => jf.approvals().length === 2));
            await settle(100);
            assert.deepEqual(jf.approvals().map((c) => c.code), [firstCode, firstCode], 'only the code the questions showed');
            assert.ok(!jf.approvals().some((c) => c.code === forged.Code || c.code === run.code), 'never the forged one, nor a later one');
            const forgedState = await jf.handle(new URL(`https://movies.example.org/QuickConnect/Connect?secret=${forged.Secret}`), {}).then((r) => r.json());
            assert.equal(forgedState.Authenticated, false, 'no session for the forged code');
            const said = [...pc.toasts, ...laptop.toasts].filter((x) => /^Mini PC connecté à/.test(x));
            assert.equal(said.length, 1, 'one device says it let the mini PC in');
            assert.ok(![...pc.toasts, ...laptop.toasts].some((x) => /n’a pas pu/.test(x)), 'the other one says nothing');
            const qcWarned = warned.filter((x) => /Quick Connect/.test(x));
            assert.equal(qcWarned.length, 1, 'the second « Autoriser » written down once');
            assert.match(qcWarned[0], /peut-être déjà approuvé \(Jellyfin HTTP 500\)/, 'as maybe approved already (Jellyfin\'s 500 « Error processing request. »), not as a failure');
            console.warn = warn;
            assert.equal(nas.codes.at(-1).code, '', 'the code no longer shown');
            // The later code, never approved: given up, nothing added twice.
            run.cancel();
            assert.equal(await run.done, null);
            assert.equal(nas.jellyfins().length, 1);
        } finally { console.warn = warn; await sc.end(); }
    });

    await test('jellyfin relay: a server that does not say whether the user is an administrator: « Sans demander » asks anyway', async () => {
        const sc = scenario('qc-relay-8@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } }, policy: false });
        const fetchImpl = network({ 'movies.example.org': jf });
        try {
            const pc = await sc.add('PC', { fetchImpl });
            const row = await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            await pc.db.settings.set('connect:approveJellyfin', 'auto');
            assert.equal(await pc.library.jellyfinIsAdmin(row.id), null, 'unknown, not « no »');
            const nas = await sc.add('Mini PC', { fetchImpl });
            await nas.library.syncSources();
            assert.ok(await nas.sees(pc));
            const going = nas.auto();
            assert.ok(await until(() => pc.asks.length === 1), 'asked');
            assert.equal(jf.approvals().length, 0, 'nothing approved before the answer');
            pc.asks[0].answer(true);
            assert.deepEqual(await going, ['Jellyfin']);
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: a row added at the account\'s https spare keeps the account\'s own addresses: a sign-in or a spare on that device moves neither the account nor the PC; a change on the PC moves it only to an https address or one that answers; its address changed there becomes the account\'s', async () => {
        const sc = scenario('qc-relay-9@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        const LAN = 'http://192.168.5.10:8096';
        const hosts = { '192.168.5.10:8096': jf, 'movies.example.org': jf, 'jellyfin.vpn.example': jf };
        try {
            // The PC at home: the LAN address, the public one as its spare.
            const pc = await sc.add('PC', { fetchImpl: network(hosts) });
            const row = await pc.library.addServer({ name: 'Jellyfin', url: LAN, username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.setSpareUrl(row.id, 'https://movies.example.org');
            await settle(100);
            await pc.library.syncSources();
            await pc.db.settings.set('connect:approveJellyfin', 'auto');
            const account = async () => { const [s] = await pc.kaona.listSources(); return { url: s.url, spare: s.spare }; };
            const pcRow = () => ({ url: pc.library.serverById(row.id).url, spare: pc.library.spareUrl(row.id) });
            assert.deepEqual(await account(), { url: LAN, spare: 'https://movies.example.org' });

            // A tablet at home reaches both: https first, its row at the account's spare.
            const away = new Set();
            const tablet = await sc.add('Tablet', { fetchImpl: network(hosts, { down: away }) });
            await tablet.library.syncSources();
            assert.ok(await tablet.sees(pc));
            assert.deepEqual(await tablet.auto(), ['Jellyfin']);
            const t = tablet.jellyfins()[0];
            const tabRow = () => ({ url: tablet.library.serverById(t.id).url, spare: tablet.library.spareUrl(t.id) });
            assert.deepEqual(tabRow(), { url: 'https://movies.example.org', spare: '' });
            assert.deepEqual((await sourceState(tablet)).accountAddr[t.id], { url: LAN, spare: 'https://movies.example.org' }, 'the account\'s own pair kept for it');

            // The tablet signs in again: its rows go up first (app.js, views.js).
            // The account keeps its addresses, the PC's row follows nothing.
            await tablet.library.syncSources({ push: true });
            await settle(50);
            assert.deepEqual(await account(), { url: LAN, spare: 'https://movies.example.org' }, 'the account unchanged by the push');
            await pc.library.syncSources();
            assert.deepEqual(pcRow(), { url: LAN, spare: 'https://movies.example.org' }, 'the PC\'s row untouched');
            assert.deepEqual(tabRow(), { url: 'https://movies.example.org', spare: '' });

            // A spare set on the tablet: the same.
            await tablet.library.setSpareUrl(t.id, 'https://jellyfin.vpn.example');
            await settle(100);
            await tablet.library.syncSources();
            await pc.library.syncSources();
            assert.deepEqual(await account(), { url: LAN, spare: 'https://movies.example.org' });
            assert.deepEqual(pcRow(), { url: LAN, spare: 'https://movies.example.org' });
            assert.deepEqual(tabRow(), { url: 'https://movies.example.org', spare: 'https://jellyfin.vpn.example' }, 'its own spare kept');

            // The PC's spare becomes the VPN address, which the tablet has as
            // its own spare: its row goes there, never to the LAN's http one.
            await pc.library.setSpareUrl(row.id, 'https://jellyfin.vpn.example');
            await settle(100);
            await tablet.library.syncSources();
            assert.equal(tablet.library.askedAddress(t.id), null, 'an address it uses already: nothing to ask');
            assert.deepEqual(tabRow(), { url: 'https://jellyfin.vpn.example', spare: '' });
            assert.deepEqual(await account(), { url: LAN, spare: 'https://jellyfin.vpn.example' }, 'nothing sent back by the tablet');
            assert.deepEqual((await sourceState(tablet)).accountAddr[t.id], { url: LAN, spare: 'https://jellyfin.vpn.example' });

            // Away from home, the PC drops its spare: the account has only the
            // LAN's http address, which does not answer there. The row stays.
            away.add('192.168.5.10:8096');
            await pc.library.setSpareUrl(row.id, '');
            await settle(100);
            await tablet.library.syncSources();
            assert.deepEqual(tabRow(), { url: 'https://jellyfin.vpn.example', spare: '' }, 'not moved to an http address that does not answer');
            assert.deepEqual(await account(), { url: LAN, spare: '' });
            assert.ok(jf.live(tablet.library.serverById(t.id).token));

            // Its address changed on the tablet: from then on the account's.
            await tablet.library.changeServerAddress(t.id, 'https://movies.example.org');
            await settle(100);
            assert.equal((await sourceState(tablet)).accountAddr[t.id], undefined, 'nothing kept aside any more');
            assert.deepEqual(await account(), { url: 'https://movies.example.org', spare: '' });
            await pc.library.syncSources();
            assert.equal(pcRow().url, LAN, 'the PC asks first');
            await pc.library.acceptAddress(row.id, { url: 'https://movies.example.org', spare: '' });
            assert.equal(pcRow().url, 'https://movies.example.org', 'then follows, as for any address changed on a device');
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: a row kept at the account\'s https spare is offered a new https address of the account only when the same server (its Id) answers there, and goes there after a yes; another server there: the row stays as it is, its token never sent there, and it is written down', async () => {
        const sc = scenario('qc-relay-12@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        // Another Jellyfin (another Id) at an https address the account now names.
        const other = fakeJellyfin({ id: 'jf-other-2', users: { lucas: { pw: 'sesame', admin: false } } });
        const LAN = 'http://192.168.5.10:8096';
        const hosts = { '192.168.5.10:8096': jf, 'movies.example.org': jf, 'jellyfin.vpn.example': jf, 'trap.example.net': other };
        const warn = console.warn;
        const warned = [];
        try {
            const pc = await sc.add('PC', { fetchImpl: network(hosts) });
            const row = await pc.library.addServer({ name: 'Jellyfin', url: LAN, username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.setSpareUrl(row.id, 'https://movies.example.org');
            await settle(100);
            await pc.library.syncSources();
            await pc.db.settings.set('connect:approveJellyfin', 'auto');

            const tablet = await sc.add('Tablet', { fetchImpl: network(hosts) });
            await tablet.library.syncSources();
            assert.ok(await tablet.sees(pc));
            assert.deepEqual(await tablet.auto(), ['Jellyfin']);
            const t = tablet.jellyfins()[0];
            const tabRow = () => ({ url: tablet.library.serverById(t.id).url, spare: tablet.library.spareUrl(t.id) });
            assert.deepEqual(tabRow(), { url: 'https://movies.example.org', spare: '' });
            // Seen once on the tablet: from then on the account's changes are followed.
            await tablet.library.syncSources();
            await settle(20);

            // On the PC, an address where another server answers is taken neither as a spare nor as the address.
            for (const set of ['setSpareUrl', 'changeServerAddress']) await assert.rejects(pc.library[set](row.id, 'https://trap.example.net'), /./, set);
            assert.deepEqual({ url: pc.library.serverById(row.id).url, spare: pc.library.spareUrl(row.id) }, { url: LAN, spare: 'https://movies.example.org' });

            // The account's spare becomes an https address another server answers (written by an app that did not look).
            console.warn = (...a) => { warned.push(a.map(String).join(' ')); };
            await settle(5);
            await pc.kaona.putSource({ ...(await pc.kaona.listSources())[0], spare: 'https://trap.example.net' });
            await settle(100);
            await tablet.library.syncSources();
            console.warn = warn;
            assert.deepEqual(tabRow(), { url: 'https://movies.example.org', spare: '' }, 'the row stays as it is');
            assert.ok(!other.calls.some((c) => c.token), 'no token sent to the other server');
            assert.ok(warned.some((x) => /adresse du compte non suivie/.test(x)), 'written down');
            assert.deepEqual((await sourceState(tablet)).accountAddr[t.id], { url: LAN, spare: 'https://trap.example.net' }, 'the account\'s pair kept for it, nothing sent back');
            assert.ok(jf.live(tablet.library.serverById(t.id).token));

            // The account's spare becomes another address of the same server: followed.
            await pc.library.setSpareUrl(row.id, 'https://jellyfin.vpn.example');
            await settle(100);
            await tablet.library.syncSources();
            assert.deepEqual(tabRow(), { url: 'https://movies.example.org', spare: '' }, 'asked first');
            await tablet.library.acceptAddress(t.id, { url: 'https://jellyfin.vpn.example', spare: '' });
            assert.deepEqual(tabRow(), { url: 'https://jellyfin.vpn.example', spare: '' }, 'the same server (its Id): followed after the yes');
            assert.deepEqual((await sourceState(tablet)).accountAddr[t.id], { url: LAN, spare: 'https://jellyfin.vpn.example' });
            assert.ok(!other.calls.some((c) => c.token), 'still no token there');
        } finally { console.warn = warn; await sc.end(); }
    });

    await test('jellyfin relay: the server answers with Quick Connect turned off: no code asked, it says so (not « aucune adresse ne répond »), an hour before the next try', async () => {
        const sc = scenario('qc-relay-off@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } }, quickConnect: false });
        const hosts = { 'movies.example.org': jf };
        const info = console.info;
        const said = [];
        console.info = (...a) => { said.push(a.join(' ')); };
        try {
            const pc = await sc.add('PC', { fetchImpl: network(hosts) });
            await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            const phone = await sc.add('iPhone', { fetchImpl: network(hosts) });
            await phone.library.syncSources();
            assert.ok(await phone.sees(pc));
            assert.deepEqual(await phone.auto(), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 0, 'nothing asked of Jellyfin');
            assert.equal(phone.sent.length, 0);
            assert.ok(said.some((l) => /Quick Connect désactivé/.test(l)), 'it says why');
            assert.ok(!said.some((l) => /aucune adresse ne répond/.test(l)), 'not « no address answers »');
            const rec = (await tried(phone))[src.id];
            assert.ok(rec.backoffUntil > Date.now() + 50 * 60 * 1000, 'an hour, not five minutes');
        } finally { console.info = info; await sc.end(); }
    });

    await test('jellyfin relay: no address answers (the server away a moment): five minutes, the try not counted; « Ne pas ajouter sur cet appareil »: no try; added by hand, no longer refused', async () => {
        const sc = scenario('qc-relay-10@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        const hosts = { 'movies.example.org': jf };
        try {
            const pc = await sc.add('PC', { fetchImpl: network(hosts) });
            const pcRow = await pc.library.addServer({ name: 'Jellyfin', url: 'https://movies.example.org', username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();

            // A phone on a captive Wi-Fi: the server does not answer.
            const down = new Set(['movies.example.org']);
            const phone = await sc.add('iPhone', { fetchImpl: network(hosts, { down }) });
            // Kept from before: another source's two tries nobody approved, and an old try.
            await phone.db.settings.set('jellyfin:autoTried', { 'src:other': { at: Date.now() - 30 * HOUR, ids: ['x'], misses: 2 }, 'src:old': { at: Date.now() - 30 * HOUR, ids: ['x'] } });
            await phone.library.syncSources();
            assert.ok(await phone.sees(pc));
            assert.deepEqual(await phone.auto(), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 0, 'nothing asked of Jellyfin');
            assert.equal(phone.sent.length, 0);
            const rec = (await tried(phone))[src.id];
            assert.ok(rec.backoffUntil > Date.now() + 4 * 60 * 1000 && rec.backoffUntil <= Date.now() + 5 * 60 * 1000, 'five minutes, not a day');
            assert.equal(rec.at, undefined, 'the try not counted');
            const kept = await tried(phone);
            assert.ok(kept['src:other'] && !kept['src:old'], 'tries nobody approved kept, an old try tidied');

            // Back within the five minutes: not yet.
            down.clear();
            assert.deepEqual(await phone.auto(), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 0);

            // « Ne pas ajouter sur cet appareil »: after the five minutes, none either.
            const all = await tried(phone);
            all[src.id] = { ...all[src.id], backoffUntil: Date.now() - 1000 };
            await phone.db.settings.set('jellyfin:autoTried', all);
            assert.equal(await phone.library.isDeclined(src.id), false);
            await phone.library.setDeclined(src.id, true);
            assert.equal(await phone.library.isDeclined(src.id), true);
            assert.deepEqual(await phone.auto(), []);
            assert.equal(jf.count('/QuickConnect/Initiate'), 0, 'no try once refused here');
            assert.ok(phone.library.accountSources.some((x) => x.id === src.id && !x.local), 'still on offer in Sources');

            // Added by hand (« Sans mot de passe », approved from the PC): no longer refused here.
            const run = await phone.library.quickConnectFromAccount(phone.library.accountSources.find((x) => x.id === src.id), { intervalMs: 20, timeoutMs: 3000 });
            await pc.library.authorizeQuickConnect(pcRow.id, run.code);
            const added = await run.done;
            assert.ok(added && jf.live(added.token));
            assert.equal(run.reused, false);
            assert.equal(await phone.library.isDeclined(src.id), false);
        } finally { await sc.end(); }
    });

    await test('jellyfin relay: a failed « Autoriser » is said; another server answering at the address: refused, nothing written, no row given its session; a sign-in gives its session to this device\'s other rows of that server', async () => {
        const sc = scenario('qc-relay-11@example.org');
        const jf = fakeJellyfin({ users: { lucas: { pw: 'sesame', admin: false } } });
        // Another home's Jellyfin: the same private address on its network, the same user name.
        const otherHome = fakeJellyfin({ id: 'jf-other-3', users: { lucas: { pw: 'maison', admin: true } } });
        const LAN = 'http://192.168.5.10:8096';
        try {
            const pc = await sc.add('PC', { fetchImpl: network({ '192.168.5.10:8096': jf }) });
            const pcRow = await pc.library.addServer({ name: 'Jellyfin', url: LAN, username: 'lucas', password: 'sesame' });
            await settle();
            await pc.library.syncSources();
            const [src] = await pc.kaona.listSources();
            assert.equal(src.key, 'jf-relay-1');

            // The mini PC asks; the PC's own session ends before its user says
            // « Autoriser »: the approval fails, and the PC says so.
            const nas = await sc.add('Mini PC', { fetchImpl: network({ '192.168.5.10:8096': jf }) });
            await nas.library.syncSources();
            assert.ok(await nas.sees(pc));
            const going = nas.auto({ timeoutMs: 800 });
            assert.ok(await until(() => pc.asks.length === 1));
            assert.equal(pc.asks[0].plain, true);
            assert.equal(pc.asks[0].end, nas.sent[0].code.slice(-3));
            await jf.handle(new URL(`${LAN}/Sessions/Logout`), { method: 'POST', headers: { Authorization: `MediaBrowser DeviceId="${pc.library.deviceId}", Token="${pcRow.token}"` } });
            pc.asks[0].answer(true);
            assert.ok(await until(() => pc.toasts.some((x) => /^Mini PC n’a pas pu être connecté à Jellyfin : /.test(x))), 'said');
            assert.ok(!pc.toasts.some((x) => /^Mini PC connecté à/.test(x)));
            assert.deepEqual(await going, []);
            assert.equal(jf.approvals().length, 1);

            // A phone on another home network: 192.168.5.10 is another Jellyfin there. It
            // has the server already, through its VPN (off now), its Id known.
            const phone = await sc.add('iPhone', {
                fetchImpl: network({ '192.168.5.10:8096': otherHome }),
                seed: async (db) => {
                    await seedRows(db, jf, 'kaona-phone-qc11', [{ id: 'sNasVpn', url: 'https://jellyfin.vpn.example', user: 'lucas' }]);
                    await db.settings.set('servers:jfid', { sNasVpn: 'jf-relay-1' });
                },
            });
            await phone.db.settings.set('connect:approveJellyfin', 'off');
            await phone.library.syncSources();
            const vpnToken = phone.jellyfins()[0].token;
            const offered = phone.library.accountSources.find((x) => x.id === src.id);
            assert.ok(offered && !offered.local);
            // « Sans mot de passe » there, approved by mistake on that other Jellyfin (its own page).
            const run = await phone.library.quickConnectFromAccount(offered, { intervalMs: 20, timeoutMs: 3000 });
            const theirs = await otherHome.token('lucas', 'other-tv');
            await otherHome.handle(new URL(`${LAN}/QuickConnect/Authorize?code=${run.code}`), { method: 'POST', headers: { Authorization: `MediaBrowser DeviceId="other-tv", Token="${theirs.AccessToken}"` } });
            await assert.rejects(run.done, /mène à un autre serveur Jellyfin/);
            assert.equal(phone.jellyfins().length, 1, 'nothing added');
            assert.equal(phone.jellyfins()[0].token, vpnToken, 'the VPN row keeps its own session');
            assert.ok(jf.live(vpnToken));
            const st = await sourceState(phone);
            assert.ok(!Object.values(st.keys || {}).includes('jf-other-3') && !(st.keys || {}).sNasVpn, 'no server Id written');
            assert.ok(!phone.library.accountSources.find((x) => x.id === src.id).local, 'still on offer');
            const given = otherHome.calls.filter((c) => c.path === '/Sessions/Logout' && c.device === 'kaona-phone-qc11');
            assert.equal(given.length, 1, 'the other session given back');
            assert.ok(!otherHome.live(given[0].token));

            // A tablet with two rows of that user on the server (its VPN address and the
            // public one, both away now, the Id known): « Sans mot de passe » at
            // home. The sign-in ends this device's earlier sessions of lucas
            // there: both rows take the new one.
            const tabId = 'kaona-tablet-qc11';
            const tablet = await sc.add('Tablet', {
                fetchImpl: network({ '192.168.5.10:8096': jf }),
                seed: async (db) => {
                    await seedRows(db, jf, tabId, [{ id: 'sTail', url: 'https://jellyfin.vpn.example', user: 'lucas' }, { id: 'sPublic', url: 'https://movies.example.org', user: 'lucas' }]);
                    await db.settings.set('servers:jfid', { sTail: 'jf-relay-1', sPublic: 'jf-relay-1' });
                },
            });
            await tablet.db.settings.set('connect:approveJellyfin', 'off');
            await tablet.library.syncSources();
            const run2 = await tablet.library.quickConnectFromAccount(tablet.library.accountSources.find((x) => x.id === src.id), { intervalMs: 20, timeoutMs: 3000 });
            const other = await jf.token('lucas', 'kaona-laptop-qc11');
            await jf.handle(new URL(`${LAN}/QuickConnect/Authorize?code=${run2.code}`), { method: 'POST', headers: { Authorization: `MediaBrowser DeviceId="kaona-laptop-qc11", Token="${other.AccessToken}"` } });
            const got = await run2.done;
            assert.equal(run2.reused, true, 'no row added');
            const rows = tablet.jellyfins();
            assert.equal(rows.length, 2);
            assert.ok(rows.every((s) => s.token === got.token && jf.live(s.token)), 'both rows hold the new session');
        } finally { await sc.end(); }
    });
}
