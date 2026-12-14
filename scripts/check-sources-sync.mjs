// Sources that follow the Kaona ID (library.js followAccount): a new address,
// a name or a spare address changed on one device reach the others; a source
// removed on one device leaves the others; the same Jellyfin server at another
// address stays the same source (its id, its songs' references).
import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createLibrary } from '../src/app/library.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));

// One Jellyfin server, the same at every address (a VPN, public, home network).
function oneJellyfin(id = 'jf-key-1') {
    const json = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });
    return async (url, init = {}) => {
        const u = new URL(url);
        if (u.pathname === '/System/Info/Public') return json(200, { ServerName: 'nas', Version: '10.10.0', ProductName: 'Jellyfin Server', Id: id });
        if (u.pathname === '/Users/AuthenticateByName') return JSON.parse(init.body).Pw === 'sesame' ? json(200, { AccessToken: 'tok-1', User: { Id: 'user-1' } }) : json(401);
        if (u.pathname.startsWith('/Users/')) return json(200, { Id: 'user-1' });
        return json(200, { Items: [], TotalRecordCount: 0 });
    };
}

async function device(name, accountStore, fetchImpl, { signIn = true } = {}) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:src:' + name });
    const kaona = createKaonaClient({ db, accountStore });
    await kaona.load();
    if (signIn) await kaona.requestMagicLink('aube@example.org');
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl };
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    const events = [];
    library.onChange((what, d) => { if (what === 'sources-followed') events.push(d); });
    return { db, kaona, library, events };
}

export async function sourcesSyncTests(test) {
    await test('sources: a new address, a spare address and a removal on one device reach the others', async () => {
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        const fetchImpl = oneJellyfin();
        const pc = await device('pc', accountStore, fetchImpl);
        const nas = await device('nas', accountStore, fetchImpl);

        const row = await pc.library.addServer({ name: 'Maison', url: 'https://jellyfin.home.example', username: 'lucas', password: 'sesame' });
        await settle();
        await pc.library.syncSources();
        const [src] = await pc.kaona.listSources();
        assert.equal(src.key, 'jf-key-1', 'the server\'s own id on the account');

        // The mini PC adds it from the account (its password, once): the same source.
        await nas.library.syncSources();
        const there = await nas.library.addFromAccount(nas.library.accountSources.find((x) => x.id === src.id), { password: 'sesame' });
        await nas.library.syncSources();
        const ref = pc.library.portableRef(`sub:${row.id}:s1`);
        assert.equal(nas.library.idFromRef(ref), `sub:${there.id}:s1`, 'a song of the PC is found on the mini PC');

        // The PC changes the address: same row, same references; the mini PC follows.
        await settle(5);
        await pc.library.changeServerAddress(row.id, 'https://music.example.org:8920');
        await settle();
        assert.equal(pc.library.servers.length, 1);
        assert.equal(pc.library.portableRef(`sub:${row.id}:s1`), ref, 'the references stay');
        await nas.library.syncSources();
        assert.equal(nas.library.servers[0].url, 'https://music.example.org:8920');
        assert.deepEqual(nas.events.at(-1).changed, ['Maison']);

        // A spare address, set on the PC, reaches the mini PC.
        await settle(5);
        await pc.library.setSpareUrl(row.id, 'https://jellyfin.home.example');
        await settle();
        await nas.library.syncSources();
        assert.equal(nas.library.spareUrl(there.id), 'https://jellyfin.home.example');

        // The same server added again at another address: the same row, not a second one.
        const again = await pc.library.addServer({ name: 'Maison bis', url: 'http://192.0.2.10:8096', username: 'lucas', password: 'sesame' });
        assert.equal(again.id, row.id);
        assert.equal(pc.library.servers.length, 1);

        // Removed on the PC: gone from the mini PC too.
        await pc.library.removeEverywhere(row.id);
        await nas.library.syncSources();
        assert.equal(nas.library.servers.length, 0);
        assert.deepEqual(nas.events.at(-1).removed, ['Maison']);
    });

    await test('sources: an account address pointing at another server is not followed (the token stays home)', async () => {
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        const home = oneJellyfin('jf-key-3');
        const evil = oneJellyfin('someone-else');
        // The same server everywhere, except evil.example.org: another Jellyfin.
        const fetchImpl = (url, init) => (new URL(url).hostname === 'evil.example.org' ? evil(url, init) : home(url, init));
        const pc = await device('pc3', accountStore, fetchImpl);
        const row = await pc.library.addServer({ name: 'Maison', url: 'https://jellyfin.home.example', username: 'lucas', password: 'sesame' });
        await settle();
        await pc.library.syncSources();
        const [src] = await pc.kaona.listSources();
        // Someone with the account writes another server's address on the source.
        await settle(5);
        await pc.kaona.putSource({ ...src, url: 'https://evil.example.org', name: 'Maison (moved)' });
        await pc.library.syncSources();
        assert.equal(pc.library.servers[0].url, 'https://jellyfin.home.example', 'the row stays at its own server');
        assert.equal(pc.library.servers[0].name, 'Maison (moved)', 'the name may follow');
        // Nor as a spare address: the token would go there when the main one is away.
        await settle(5);
        await pc.kaona.putSource({ ...src, spare: 'https://evil.example.org', name: 'Maison (moved)' });
        await pc.library.syncSources();
        assert.equal(pc.library.spareUrl(row.id), '', 'no spare at another server');
        // The same server at a new address is followed.
        await settle(5);
        await pc.kaona.putSource({ ...src, url: 'https://music.example.org:8920', name: 'Maison' });
        await pc.library.syncSources();
        assert.equal(pc.library.servers[0].url, 'https://music.example.org:8920');
        assert.equal(pc.library.servers[0].id, row.id);
    });

    await test('sources: a device\'s own address is not overwritten the first time, nor a source never sent removed', async () => {
        let shared = {};
        const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
        const fetchImpl = oneJellyfin('jf-key-2');
        const phone = await device('phone', accountStore, fetchImpl);
        await phone.library.addServer({ name: 'Maison', url: 'https://jellyfin.home.example', username: 'lucas', password: 'sesame' });
        await settle();
        // The mini PC signs in with its own server row at its home address, added before.
        const nas = await device('nas2', accountStore, fetchImpl, { signIn: false });
        const own = await nas.library.addServer({ name: 'Maison', url: 'http://localhost:8096', username: 'lucas', password: 'sesame' });
        await nas.kaona.requestMagicLink('aube@example.org');
        await nas.library.syncSources();
        await settle(30);
        assert.equal(nas.library.servers.length, 1, 'not removed: never seen on the account');
        assert.equal(nas.library.servers[0].url, 'http://localhost:8096', 'its own address kept');
        assert.ok(nas.library.accountSources.every((x) => x.local), 'the account\'s server is this one (same server)');
        assert.equal(nas.library.servers[0].id, own.id);
    });
}
