// « Appareils connectés » (src/app/sessions-view.js, src/kaona-client sessions / closeSession /
// closeOtherSessions) against a fake kaona-api: the routes and methods sent, an older kaona-api
// without the routes (404: null, no error), this device's own session closed elsewhere (401: signed
// out here), and the rows shown. kaona-api: GET/DELETE /v1/me/sessions.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { sessionRows, sessionGroups, sessionLists, isPlayerSession, shownName, deviceLabel, othersCount } from '../src/app/sessions-view.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function signedIn(fetchImpl) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:sessions-check' });
    await db.settings.set('kaona:session', { token: 'tok-pc', user: { id: 'u_1', email: 'test@example.org', handle: 'testeur' }, expiresAt: Date.now() + 1e9, signedInAt: Date.now() });
    const kaona = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kaona.load();
    return { kaona, db };
}

export async function sessionsTests(test) {
    const list = [
        { id: 's_tv', device: 'Kaona Video · Télé du salon', createdAt: 1, lastSeenAt: 300, expiresAt: 9e12, scope: 'media', current: false },
        { id: 's_pc', device: 'Kaolu Player · PC', createdAt: 1, lastSeenAt: 100, expiresAt: 9e12, scope: 'all', current: true },
        { id: 's_ph', device: 'iPhone\u0007​ de Test', createdAt: 1, lastSeenAt: 500, expiresAt: 9e12, scope: 'all', current: false },
    ];

    await test('sessions: the client asks GET and DELETE /v1/me/sessions with the account session', async () => {
        const sent = [];
        const fetchImpl = async (url, init) => {
            sent.push({ url, method: init.method, auth: init.headers.Authorization });
            if (init.method === 'GET') return reply(200, { sessions: list });
            if (url.endsWith('/v1/me/sessions')) return reply(200, { ok: true, revoked: 2 });
            return reply(200, { ok: true });
        };
        const { kaona } = await signedIn(fetchImpl);
        assert.deepEqual((await kaona.sessions()).map((s) => s.id), ['s_tv', 's_pc', 's_ph']);
        assert.deepEqual(await kaona.closeSession('s_tv'), { ok: true });
        assert.deepEqual(await kaona.closeOtherSessions(), { ok: true, revoked: 2 });
        assert.deepEqual(sent.map((s) => `${s.method} ${s.url.replace('https://api.test', '')}`), ['GET /v1/me/sessions', 'DELETE /v1/me/sessions/s_tv', 'DELETE /v1/me/sessions']);
        assert.ok(sent.every((s) => s.auth === 'Bearer tok-pc'));
        assert.equal(kaona.isSignedIn(), true);
    });

    await test('sessions: an older kaona-api without the routes gives null (the section says so), other errors throw', async () => {
        const { kaona } = await signedIn(async () => reply(404, { error: 'route inconnue' }));
        assert.equal(await kaona.sessions(), null);
        const down = await signedIn(async () => reply(502, { error: 'Jellyfin ne répond pas' }));
        await assert.rejects(() => down.kaona.sessions(), /Jellyfin ne répond pas/);
    });

    await test('sessions: this device signed out from another one (401) is signed out here too', async () => {
        const { kaona, db } = await signedIn(async () => reply(401, { error: 'session expirée ou révoquée' }));
        await assert.rejects(() => kaona.sessions(), /révoquée/);
        assert.equal(kaona.isSignedIn(), false);
        assert.equal(await db.settings.get('kaona:session', null), null);
        await assert.rejects(() => kaona.sessions(), 'no session: refused before any request');
    });

    await test('sessions: rows put this device first, then the most recently seen, names cleaned', () => {
        const rows = sessionRows([...list, null, { device: 'sans id' }]);
        assert.deepEqual(rows.map((r) => r.id), ['s_pc', 's_ph', 's_tv']);
        assert.equal(rows[1].label, 'iPhone de Test', 'control characters out, spaces folded');
        assert.equal(deviceLabel(''), '');
        assert.equal(deviceLabel(null), '');
        assert.equal(deviceLabel('x'.repeat(200)).length, 60);
        assert.equal(othersCount(list), 2);
        assert.equal(othersCount([list[1]]), 0, 'alone: nothing to sign out elsewhere');
        assert.deepEqual(sessionRows(undefined), []);
    });

    await test('sessions: one row per device: this one alone, the others grouped by name, the latest seen first', () => {
        const many = [
            { id: 's_me', device: 'Kaona web · Windows', lastSeenAt: 900, current: true },
            { id: 's_a1', device: 'Kaona Video (mobile)', lastSeenAt: 100 },
            { id: 's_b1', device: 'Kaona mobile · iOS', lastSeenAt: 800 },
            { id: 's_a2', device: 'Kaona Video (mobile)', lastSeenAt: 700 },
            { id: 's_a3', device: 'Kaona Video (mobile)', lastSeenAt: 300 },
            { id: 's_old', device: 'Kaona web · Windows', lastSeenAt: 50 },
            { id: 's_tv', device: 'Kaona TV', lastSeenAt: 600, scope: 'media' },
            { id: 's_tv2', device: 'Kaona TV', lastSeenAt: 500 },
        ];
        const g = sessionGroups(many);
        assert.deepEqual(g.map((x) => [x.label, x.sessions.length, x.current]), [
            ['Kaona web · Windows', 1, true],
            ['Kaona mobile · iOS', 1, false],
            ['Kaona Video (mobile)', 3, false],
            ['Kaona TV', 2, false],
            ['Kaona web · Windows', 1, false],
        ]);
        assert.equal(g[3].scope, 'all', 'one of its sessions is a full one');
        assert.equal(g[2].last, 700, 'its latest visit');
        assert.deepEqual(g[2].sessions.map((x) => x.id), ['s_a2', 's_a3', 's_a1'], 'its sessions, the latest first');
        assert.equal(g.reduce((n, x) => n + x.sessions.length, 0), many.length, 'no session lost');
        assert.deepEqual(sessionGroups(undefined), []);
        assert.equal(sessionGroups([many[6]])[0].scope, 'media', 'only media sessions: said so');
        const src = (f) => fs.readFileSync(new URL('../src/app/' + f, import.meta.url), 'utf8');
        assert.match(src('sessions-view.js'), /for \(const s of g\.sessions\) await kaona\.closeSession\(s\.id\);/, 'a device signed out closes every session of its name');
    });

    await test('sessions: Kaolu Player lists its own devices, the other apps apart, no session lost', () => {
        const s = (id, device, app = null, more = {}) => ({ id, device, app, lastSeenAt: 10, scope: 'all', current: false, ...more });
        const player = [
            s('s_1', 'Kaona web · Linux', null, { current: true }), s('s_2', 'Kaona bureau · Windows'), s('s_3', 'Kaona mobile · iOS'),
            s('s_4', 'Kaona Video (PC)', null, { scope: 'media' }), s('s_5', 'Kaona Video Android'), s('s_6', 'Kaona TV'), s('s_7', 'Téléphone du salon', 'kaona-player'), s('s_16', 'Kao Player · iOS'), s('s_17', 'Kaolu Player · Windows'),
        ];
        const others = [
            s('s_8', 'Kaolu Voice · Poste', 'kaona-flow'), s('s_9', 'Kaona Studio Web Desktop'), s('s_10', 'Kaona Webhook'), s('s_11', 'example.com/ecoute'),
            // The app the session says it is wins over its name; a kaona-api without the field: `app` absent.
            s('s_12', 'Kaona bureau · Windows', 'kaona-files'), { id: 's_13', device: 'Kaolu Cam · Mac' }, s('s_14', ''),
        ];
        assert.ok(player.every(isPlayerSession));
        assert.deepEqual(others.filter(isPlayerSession), []);
        assert.equal(isPlayerSession({ id: 's_15', device: 'Kaona mobile · Android' }), true, 'no field `app`: read from the name');
        const l = sessionLists([...others, ...player]);
        assert.equal(l.player[0].sessions[0].id, 's_1', 'this device first');
        assert.deepEqual([...l.player, ...l.others].flatMap((g) => g.sessions.map((x) => x.id)).sort(), [...player, ...others].map((x) => x.id).sort());
        assert.deepEqual(sessionLists(undefined), { player: [], others: [] });
        assert.equal(shownName('Kaona bureau · Windows'), 'Kaolu Player · Windows');
        assert.equal(shownName('Kaona web · Linux'), 'Kaolu Player (web) · Linux');
        for (const own of ['Kaona Video (PC)', 'Kaona Video Player', 'Kaona Music · Mac']) assert.equal(shownName(own), own, 'an app of its own keeps its name');
        assert.equal(shownName('Kao Player · iOS'), 'Kaolu Player · iOS');
        for (const [then, now] of [['Kaona TV', 'Kaolu TV'], ['Kao Lens · Mac', 'Kaolu Cam · Mac'], ['Kaona Speech · Poste', 'Kaolu Voice · Poste'], ['Kaona Studio Web', 'Kaolu Suite Web'], ['Kaolu Player · Windows', 'Kaolu Player · Windows'], ['Kaonaya PC', 'Kaonaya PC'], ['Le Kaona du salon', 'Le Kaona du salon']]) assert.equal(shownName(then), now, then);
        assert.equal(shownName(''), '');
    });
}
