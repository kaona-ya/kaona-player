// Sources that follow the Kaolu Account (library.js followAccount): a name changed on
// one device reaches the others; a new address or a spare address is asked about
// on each of them and used after a yes (acceptAddress, keepAddress); a source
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
        assert.equal(nas.library.servers[0].url, 'https://jellyfin.home.example', 'asked first');
        assert.deepEqual(nas.library.askedAddress(there.id), { url: 'https://music.example.org:8920', spare: '' });
        await nas.library.acceptAddress(there.id, nas.library.askedAddress(there.id));
        assert.equal(nas.library.servers[0].url, 'https://music.example.org:8920');
        assert.ok(nas.library.servers[0].token, 'its session kept');
        await pc.library.syncSources();
        assert.equal(pc.library.askedAddress(row.id), null, 'nothing asked on the device that changed it');

        // A spare address, set on the PC, reaches the mini PC.
        await settle(5);
        await pc.library.setSpareUrl(row.id, 'https://jellyfin.home.example');
        await settle();
        await nas.library.syncSources();
        assert.equal(nas.library.spareUrl(there.id), '');
        await nas.library.acceptAddress(there.id, { url: '', spare: 'https://jellyfin.home.example' });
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
        assert.equal(pc.library.askedAddress(row.id), null, 'another server: not even asked');
        // The same server at a new address is followed, once accepted.
        await settle(5);
        await pc.kaona.putSource({ ...src, url: 'https://music.example.org:8920', name: 'Maison' });
        await pc.library.syncSources();
        await pc.library.acceptAddress(row.id, { url: 'https://music.example.org:8920', spare: '' });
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

    // What a host has received that carries a session: Jellyfin's token, Subsonic's u, t and s.
    const keyed = (calls) => calls.filter((c) => /Token="/.test(c.auth) || /[?&][ts]=/.test(c.url));
    // `hosts`: host name -> its answers; `log`: host name -> what it received.
    function watched(hosts) {
        const log = {};
        const fetchImpl = async (url, init = {}) => {
            const { hostname } = new URL(url);
            (log[hostname] = log[hostname] || []).push({ url: String(url), auth: String((init.headers || {}).Authorization || '') });
            if (!hosts[hostname]) throw new TypeError('fetch failed');
            return hosts[hostname](url, init);
        };
        return { log, fetchImpl, at: (host) => log[host] || [] };
    }
    const subsonic = async () => { const body = { 'subsonic-response': { status: 'ok', version: '1.16.1', albumList2: { album: [] }, playlists: { playlist: [] } } }; return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body }; };
    const oneAccount = () => { let shared = {}; return { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } }; };

    await test('sources: an address of the account answered with the same public Id gets no session before the yes', async () => {
        const jf = oneJellyfin('jf-key-4');
        const net = watched({ 'jellyfin.home.example': jf, 'new.example.org': jf });
        const pc = await device('pc4', oneAccount(), net.fetchImpl);
        const row = await pc.library.addServer({ name: 'Maison', url: 'https://jellyfin.home.example', username: 'aube', password: 'sesame' });
        await settle();
        await pc.library.syncSources();
        const [src] = await pc.kaona.listSources();
        for (const change of [{ url: 'https://new.example.org' }, { spare: 'https://new.example.org' }]) {
            await settle(5);
            await pc.kaona.putSource({ ...src, ...change });
            await pc.library.syncSources();
            await settle(30);
            const what = Object.keys(change)[0];
            assert.equal(pc.library.servers[0].url, 'https://jellyfin.home.example', `${what}: the row stays`);
            assert.equal(pc.library.spareUrl(row.id), '', `${what}: no spare taken`);
            assert.deepEqual(keyed(net.at('new.example.org')), [], `${what}: no session sent there`);
            assert.deepEqual(pc.library.askedAddress(row.id), { url: '', spare: '', ...change }, `${what}: asked`);
        }
    });

    await test('sources: another source of the account with the same public Id is not taken as a spare before the yes, and a no is kept', async () => {
        const jf = oneJellyfin('jf-key-5');
        const net = watched({ 'jellyfin.home.example': jf, 'new.example.org': jf });
        const pc = await device('pc5', oneAccount(), net.fetchImpl);
        const row = await pc.library.addServer({ name: 'Maison', url: 'https://jellyfin.home.example', username: 'aube', password: 'sesame' });
        await settle();
        await pc.library.syncSources();
        await pc.kaona.putSource({ id: 'src:other', kind: 'jellyfin', name: 'Maison', url: 'https://new.example.org', username: 'aube', addedAt: 2 });
        await pc.library.syncSources();
        assert.equal(pc.library.spareUrl(row.id), '');
        assert.deepEqual(pc.library.askedAddress(row.id), { url: '', spare: 'https://new.example.org' });
        await pc.library.keepAddress(row.id);
        const again = createLibrary({ db: pc.db, kaona: pc.kaona, platform: { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: net.fetchImpl } });
        await again.load();
        await again.syncSources();
        assert.equal(again.askedAddress(row.id), null, 'not asked again, the app opened again');
        assert.deepEqual(keyed(net.at('new.example.org')), []);
    });

    await test('sources: a Subsonic server\'s new address on the account: nothing goes there before the yes, then it is followed', async () => {
        const net = watched({ 'navidrome.home.example': subsonic, 'new.example.org': subsonic });
        const store = oneAccount();
        const pc = await device('pc6', store, net.fetchImpl);
        const nas = await device('nas6', store, net.fetchImpl);
        const row = await pc.library.addServer({ name: 'Navidrome', url: 'https://navidrome.home.example', username: 'aube', password: 'sesame' });
        assert.equal(row.kind, 'subsonic');
        await settle();
        await pc.library.syncSources();
        await nas.library.syncSources();
        const there = await nas.library.addFromAccount(nas.library.accountSources[0], { password: 'sesame' });
        await nas.library.syncSources();
        await settle(5);
        await pc.kaona.putSource({ ...(await pc.kaona.listSources())[0], url: 'https://new.example.org' });
        await nas.library.syncSources();
        await settle(30);
        assert.equal(nas.library.servers[0].url, 'https://navidrome.home.example', 'the row stays');
        assert.deepEqual(net.at('new.example.org'), [], 'nothing asked there at all');
        assert.deepEqual(nas.library.askedAddress(there.id), { url: 'https://new.example.org', spare: '' });

        // Waiting, its own push leaves the account as the other device wrote it.
        await nas.library.syncSources({ push: true });
        assert.equal((await pc.kaona.listSources())[0].url, 'https://new.example.org');
        // The yes is for the address that was shown, no other.
        await assert.rejects(nas.library.acceptAddress(there.id, { url: 'https://else.example.org', spare: '' }));
        assert.deepEqual(net.at('new.example.org'), []);
        await nas.library.acceptAddress(there.id, nas.library.askedAddress(there.id));
        assert.equal(nas.library.servers[0].url, 'https://new.example.org');
        assert.equal(nas.library.servers[0].id, there.id, 'the same row');
        assert.equal(nas.library.askedAddress(there.id), null);
        assert.ok(keyed(net.at('new.example.org')).length, 'its session works there');
    });

    await test('sources: « keep » leaves the row where it is and the account as it is; a later address is asked about again; an address that is not plain is left', async () => {
        const jf = oneJellyfin('jf-key-7');
        const net = watched({ 'jellyfin.home.example': jf, 'new.example.org': jf, 'later.example.org': jf });
        const pc = await device('pc7', oneAccount(), net.fetchImpl);
        const row = await pc.library.addServer({ name: 'Maison', url: 'https://jellyfin.home.example', username: 'aube', password: 'sesame' });
        await settle();
        await pc.library.syncSources();
        const put = async (change) => { await settle(5); await pc.kaona.putSource({ ...(await pc.kaona.listSources())[0], ...change }); await pc.library.syncSources(); };
        await put({ url: 'https://new.example.org' });
        await pc.library.keepAddress(row.id);
        assert.equal(pc.library.askedAddress(row.id), null);
        await put({ name: 'Chez moi' });
        assert.equal(pc.library.servers[0].name, 'Chez moi');
        assert.equal(pc.library.askedAddress(row.id), null, 'the same address: not asked twice');
        await pc.library.syncSources({ push: true });
        assert.equal((await pc.kaona.listSources())[0].url, 'https://new.example.org', 'the account is not written back');
        await put({ url: 'https://later.example.org' });
        assert.deepEqual(pc.library.askedAddress(row.id), { url: 'https://later.example.org', spare: '' });
        // Back to the address it has: nothing left to ask.
        await put({ url: 'https://jellyfin.home.example' });
        assert.equal(pc.library.askedAddress(row.id), null);
        // A spare chosen by hand while another waits: that one, on the account too.
        await put({ spare: 'https://new.example.org' });
        assert.equal(pc.library.askedAddress(row.id).spare, 'https://new.example.org');
        await pc.library.setSpareUrl(row.id, 'https://jellyfin.home.example/direct');
        await settle(30);
        assert.equal(pc.library.askedAddress(row.id), null);
        assert.equal((await pc.kaona.listSources())[0].spare, 'https://jellyfin.home.example/direct');
        const list = pc.kaona.listSources;
        pc.kaona.listSources = async () => (await list()).map((x) => ({ ...x, url: 'https://jellyfin.home.example@new.example.org', updatedAt: Date.now() + 1000 }));
        await pc.library.syncSources();
        assert.equal(pc.library.askedAddress(row.id), null, 'a user name in the address: not offered');
        assert.equal(pc.library.servers[0].url, 'https://jellyfin.home.example');
        assert.deepEqual([...keyed(net.at('new.example.org')), ...keyed(net.at('later.example.org'))], []);
    });
}
