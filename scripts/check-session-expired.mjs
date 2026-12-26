// A Jellyfin session the server no longer accepts: said as such, not as an outage, and signed in again on the
// same row. A made-up server. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { sheetAnswer, downloadSaid } from '../src/app/sheet-words.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

function server() {
    const state = { token: 'tok-1', status: 401, down: false, refuse: false, password: 'x' };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
    const fetchImpl = async (u, init = {}) => {
        if (state.down) throw new TypeError('fetch failed');
        const url = new URL(String(u));
        if (url.pathname === '/System/Info/Public') return json({ Id: 'J1', ProductName: 'Jellyfin Server' });
        if (url.pathname === '/Users/AuthenticateByName') {
            if (JSON.parse(init.body).Pw !== state.password) return json({}, 401);
            return json({ AccessToken: state.token, User: { Id: 'u1', Name: 'aube' } });
        }
        if (state.refuse) return json({}, 403);
        if (!String(new Headers(init.headers).get('authorization') || '').includes(`Token="${state.token}"`)) return json({}, state.status);
        if (url.searchParams.get('IncludeItemTypes') === 'MusicAlbum') return json({ Items: [{ Id: 'al1', Name: 'Aurore', Type: 'MusicAlbum' }], TotalRecordCount: 1 });
        return json({ Items: [], TotalRecordCount: 0 });
    };
    return { state, fetchImpl };
}

async function device(jf, storage = memoryStorage()) {
    const db = createLocalDb({ storage });
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: jf.fetchImpl };
    const library = createLibrary({ db, platform, kaona: { ...createKaonaClient({ db }), isSignedIn: () => false }, jellyfinMusic: true });
    await library.load();
    return { library, db, storage };
}

export async function sessionExpiredTests(test) {
    {
        await test('session expired (401): said as expired, not as unreachable; signed in again on the same row', async () => {
            const jf = server();
            const first = await device(jf);
            const { id } = await first.library.addServer({ url: 'https://jf.example.com', username: 'aube', password: 'x' });
            assert.equal(first.library.isAccessExpired(id), false);
            jf.state.token = 'tok-2'; // the server forgot the old session
            const d = await device(jf, first.storage);
            const said = [];
            d.library.onChange((what) => { if (what === 'server-expired') said.push(what); });
            await d.library.refreshServers();
            assert.equal(d.library.isAccessExpired(id), true);
            assert.equal(d.library.isServerDown(id), false);
            await assert.rejects(d.library.reconnectServer(id, 'wrong'));
            assert.equal(d.library.isAccessExpired(id), true);
            await d.library.reconnectServer(id, 'x');
            assert.equal(d.library.isAccessExpired(id), false);
            assert.equal(d.library.allServers.length, 1);
            assert.equal((await d.db.servers.list())[0].token, 'tok-2');
            assert.ok(d.library.albums().some((a) => a.serverId === id));
        });
    }
    await test('session expired: an unreachable server is not an expired one', async () => {
        const jf = server();
        const first = await device(jf);
        const { id } = await first.library.addServer({ url: 'https://jf.example.com', username: 'aube', password: 'x' });
        jf.state.down = true;
        const d = await device(jf, first.storage);
        await d.library.refreshServers();
        await new Promise((r) => setTimeout(r, 30)); // asked whether it is there
        assert.equal(d.library.isAccessExpired(id), false);
        assert.equal(d.library.isServerDown(id), true);
    });
    await test('session expired: a refusal (403) is not an expired session; it is said, and asked again by itself', async () => {
        const jf = server();
        const first = await device(jf);
        const { id } = await first.library.addServer({ url: 'https://jf.example.com', username: 'aube', password: 'x' });
        jf.state.refuse = true; // the account's hours, remote access, something in front of the server
        const said = [];
        const timers = [];
        const real = globalThis.setTimeout;
        globalThis.setTimeout = (f, ms, ...a) => { if (ms >= 30000 && ms <= 600000) { timers.push({ f, ms }); return { unref() {} }; } return real(f, ms, ...a); };
        try {
            const d = await device(jf, first.storage);
            d.library.onChange((what) => { if (/^server-/.test(what)) said.push(what); });
            await d.library.refreshServers();
            assert.deepEqual([d.library.isAccessExpired(id), d.library.isAccessDenied(id), d.library.isServerDown(id)], [false, true, false]);
            assert.ok(d.library.albums().some((a) => a.serverId === id), 'what was read before stays');
            const asked = () => timers.filter((x) => x.ms === 60000 || x.ms === 120000);
            assert.equal(asked().length, 1);
            asked()[0].f();
            await new Promise((r) => real(r, 30));
            assert.equal(d.library.isAccessDenied(id), true);
            assert.deepEqual(asked().map((x) => x.ms), [60000, 120000], 'later each time');
            assert.equal(said.filter((x) => x === 'server-denied').length, 1, 'said once');
            assert.ok(!said.includes('server-expired'));
            jf.state.refuse = false;
            asked()[1].f();
            await new Promise((r) => real(r, 30));
            assert.equal(d.library.isAccessDenied(id), false, 'back by itself');
        } finally { globalThis.setTimeout = real; }
    });
    await test('session expired: an account without a password signs in again', async () => {
        const jf = server();
        jf.state.password = '';
        const first = await device(jf);
        const { id } = await first.library.addServer({ url: 'https://jf.example.com', username: 'aube', password: '' });
        jf.state.token = 'tok-2';
        const d = await device(jf, first.storage);
        await d.library.refreshServers();
        assert.equal(d.library.isAccessExpired(id), true);
        // The window: nothing typed is an answer there, and only there; « Annuler » never is.
        assert.equal(sheetAnswer('', { type: 'password', empty: true }), '');
        assert.equal(sheetAnswer(' x ', { type: 'password', empty: true }), ' x ');
        assert.equal(sheetAnswer('', { type: 'password' }), null);
        assert.equal(sheetAnswer('  ', {}), null);
        assert.equal(sheetAnswer(' Aube ', {}), 'Aube');
        await d.library.reconnectServer(id, '');
        assert.equal(d.library.isAccessExpired(id), false);
    });
    await test('downloads: how many songs the server refuses is said beside those that came', () => {
        const words = { ready: 'Disponible hors connexion', failed: 'Un échec' };
        assert.equal(downloadSaid({ done: 3, failed: 0, skipped: 0 }, words), 'Disponible hors connexion');
        assert.equal(downloadSaid({ done: 2, failed: 1, skipped: 0 }, words), 'Un échec');
        assert.equal(downloadSaid({ done: 0, failed: 0, skipped: 0, refused: 4 }, words), 'Ce serveur ne permet pas le téléchargement');
        assert.equal(downloadSaid({ done: 3, failed: 0, skipped: 0, refused: 2 }, words), 'Téléchargés : 3 · Refusés par le serveur : 2');
        assert.equal(downloadSaid({ done: 3, failed: 1, skipped: 0, refused: 2 }, words), 'Téléchargés : 3 · Refusés par le serveur : 2 · En échec : 1');
        assert.equal(downloadSaid({ done: 0, failed: 0, skipped: 5, refused: 2 }, words), 'Refusés par le serveur : 2');
    });
}
