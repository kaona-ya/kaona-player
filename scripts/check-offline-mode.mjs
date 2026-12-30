// Offline mode (src/app/library.js): with no network, or chosen in Réglages,
// the library is what is on the device: the downloaded albums, the playlists
// they are in, the search among them; nothing else plays, no server is asked.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';
import { createJellyfin } from '../src/sources/jellyfin.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function offlineModeTests(test) {
    await test('a picture replaced on Jellyfin gets a new address (its tag), so downloaded copies are renewed', async () => {
        let tag = 'old';
        const asked = [];
        const fetchImpl = async (u) => {
            asked.push(String(u));
            const item = { Id: 'a1', Name: 'Malibu', Type: 'Audio', AlbumId: 'al1', ImageTags: { Primary: tag } };
            return new Response(JSON.stringify({ Items: [item], TotalRecordCount: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const jf = createJellyfin({ url: 'https://jf.test', token: 't', userId: 'u', fetchImpl });
        const [before] = await jf.songs(['a1']);
        assert.ok(/[?&]Ids=a1(&|$)/.test(new URL(asked[0]).search), 'asked by ids');
        const first = jf.coverUrl(before.coverArt, undefined, before.coverTag);
        assert.ok(first.endsWith('&tag=old'), first);
        tag = 'new';
        const [after] = await jf.songs(['a1']);
        assert.notEqual(jf.coverUrl(after.coverArt, undefined, after.coverTag), first);
        assert.equal(jf.coverUrl('a1'), 'https://jf.test/Items/a1/Images/Primary?maxWidth=600&quality=90', 'no tag: as before');
    });

    await test('Jellyfin « Musique de ce serveur »: a server whose music is off is kept but nothing of it is asked nor listed; on again, its albums come', async () => {
        const asked = [];
        const fetchImpl = async (u) => {
            const url = new URL(String(u));
            asked.push(url.origin);
            const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
            if (url.pathname === '/System/Info/Public') return json({ Id: 'J1', ProductName: 'Jellyfin Server' });
            if (url.pathname === '/Users/AuthenticateByName') return json({ AccessToken: 'tok3', User: { Id: 'u3', Name: 'kid' } });
            if (url.searchParams.get('IncludeItemTypes') === 'MusicAlbum') return json({ Items: [{ Id: 'al1', Name: 'Malibu', AlbumArtist: 'Anderson .Paak', Type: 'MusicAlbum' }], TotalRecordCount: 1 });
            return json({ Items: [], TotalRecordCount: 0 });
        };
        const db = createLocalDb({ storage: memoryStorage() });
        await db.servers.add({ id: 's1', kind: 'jellyfin', name: 'Mine', url: 'https://mine.test', username: 'lucas', token: 'tok', salt: 'u1' });
        await db.servers.add({ id: 'jf_v', kind: 'jellyfin', name: 'Video', url: 'https://video.test', username: 'kid', token: 'tok2', salt: 'u2' });
        await db.settings.set('servers:musicOff', ['jf_v']);
        const kaona = { ...createKaonaClient({ db }), isSignedIn: () => false };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await wait(50);
        assert.deepEqual(library.servers.map((s) => s.id), ['s1'], 'the music’s sources: its own only');
        assert.deepEqual(library.allServers.map((s) => s.id).sort(), ['jf_v', 's1'], 'Sources lists both');
        assert.equal(library.musicOn('jf_v'), false);
        assert.ok(!asked.includes('https://video.test'), 'the server whose music is off is never asked');
        assert.ok(library.albums().every((a) => a.serverId !== 'jf_v'));
        await library.setServerMusic('jf_v', true);
        await wait(50);
        assert.deepEqual(await db.settings.get('servers:musicOff', null), []);
        assert.ok(library.albums().some((a) => a.serverId === 'jf_v'), 'on: its albums are in Music');
        await library.setServerMusic('jf_v', false);
        assert.ok(library.albums().every((a) => a.serverId !== 'jf_v'), 'off again: gone from Music');
        assert.deepEqual(library.servers.map((s) => s.id), ['s1']);
        // A Jellyfin added by hand in Music, inside Kaolu Player too: its music on.
        const db2 = createLocalDb({ storage: memoryStorage() });
        const inPlayer = createLibrary({ db: db2, platform, kaona: { ...createKaonaClient({ db: db2 }), isSignedIn: () => false }, jellyfinMusic: false });
        await inPlayer.load();
        const added = await inPlayer.addServer({ url: 'https://new.test', username: 'kid', password: 'x' });
        assert.equal(inPlayer.musicOn(added.id), true);
        assert.equal(inPlayer.servers.length, 1);
        // Added again by hand after its music was turned off: on again, still one server.
        await inPlayer.setServerMusic(added.id, false);
        const back = await inPlayer.addServer({ url: 'https://new.test', username: 'kid', password: 'x' });
        assert.equal(back.id, added.id);
        assert.equal(inPlayer.musicOn(added.id), true);
        assert.equal(inPlayer.allServers.length, 1);
    });

    await test('Jellyfin: the account\'s address of the same server is offered as the device\'s spare and taken after a yes, nothing added', async () => {
        const ids = { 'https://vpn.test': 'J1', 'https://public.test': 'J1', 'https://other.test': 'J2', 'http://plain.test': 'J1' };
        const fetchImpl = async (u) => {
            const url = new URL(String(u));
            const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
            if (url.pathname === '/System/Info/Public') return json({ Id: ids[url.origin], ProductName: 'Jellyfin Server' });
            return json({ Items: [], TotalRecordCount: 0 });
        };
        const db = createLocalDb({ storage: memoryStorage() });
        await db.servers.add({ id: 's1', kind: 'jellyfin', name: 'NAS', url: 'https://vpn.test', username: 'Lucas', token: 'tok', salt: 'u1' });
        const sources = [
            { id: 'a1', kind: 'jellyfin', name: 'NAS (public)', url: 'https://public.test', username: 'lucas' },
            { id: 'a2', kind: 'jellyfin', name: 'Other', url: 'https://other.test', username: 'lucas' },
            { id: 'a3', kind: 'jellyfin', name: 'Plain', url: 'http://plain.test', username: 'lucas' },
        ];
        const kaona = { ...createKaonaClient({ db }), isSignedIn: () => true, listSources: async () => sources.map((s) => ({ ...s })), putSource: async () => {} };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.syncSources();
        assert.equal(library.spareUrl('s1'), '', 'asked first');
        assert.deepEqual(library.askedAddress('s1'), { url: '', spare: 'https://public.test' }, 'the same server, the same user: offered as its spare');
        await library.acceptAddress('s1', library.askedAddress('s1'));
        assert.equal(library.spareUrl('s1'), 'https://public.test');
        assert.equal(library.servers.length, 1, 'no second server');
        const marked = Object.fromEntries(library.accountSources.map((s) => [s.id, !!s.local]));
        assert.deepEqual(marked, { a1: true, a2: false, a3: false }, 'another server, or plain http: left on offer');
    });

    await test('Jellyfin: its own address never answered, the account\'s is known by the covers of its albums', async () => {
        const alb = (n) => n.repeat(32);
        const asked = [];
        let yes = false;
        const fetchImpl = async (u, init) => {
            const url = new URL(String(u));
            const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
            if (url.origin === 'https://vpn.test') throw new Error('error sending request for url');
            if (!yes && init && init.headers && init.headers.Authorization) asked.push(url.href);
            if (url.pathname === '/System/Info/Public') return json({ Id: url.origin === 'https://public.test' ? 'J1' : 'J2', ProductName: 'Jellyfin Server' });
            if (url.pathname.endsWith('/Images/Primary')) return new Response('img', { status: url.origin === 'https://public.test' ? 200 : 404 });
            return json({ Items: [] });
        };
        const db = createLocalDb({ storage: memoryStorage() });
        await db.servers.add({ id: 's1', kind: 'jellyfin', name: 'NAS', url: 'https://vpn.test', username: 'lucas', token: 'tok', salt: 'u1' });
        // Its albums as last seen (the phone's start shows them before the server answers).
        await db.settings.set('cache:albums:s1', [{ id: alb('a'), name: 'A', artist: 'X', coverArt: alb('a') }, { id: alb('b'), name: 'B', artist: 'Y', coverArt: alb('b') }]);
        const sources = [
            { id: 'a2', kind: 'jellyfin', name: 'Other', url: 'https://other.test', username: 'lucas' },
            { id: 'a1', kind: 'jellyfin', name: 'NAS (public)', url: 'https://public.test', username: 'lucas' },
        ];
        const kaona = { ...createKaonaClient({ db }), isSignedIn: () => true, listSources: async () => sources.map((s) => ({ ...s })), putSource: async () => {} };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.syncSources();
        assert.equal(library.spareUrl('s1'), '', 'asked first');
        assert.deepEqual(library.askedAddress('s1'), { url: '', spare: 'https://public.test' });
        assert.deepEqual(asked, [], 'no key sent to the account\'s address');
        yes = true;
        await library.acceptAddress('s1', library.askedAddress('s1'));
        assert.equal(library.spareUrl('s1'), 'https://public.test');
    });

    await test('Jellyfin: one item is asked as /Items?Ids=<id>, never /Items/<id> (one path for a burst of them)', async () => {
        const asked = [];
        const fetchImpl = async (u) => {
            const url = new URL(String(u));
            asked.push(url.pathname);
            const ids = (url.searchParams.get('Ids') || '').split(',').filter(Boolean);
            const make = (id) => ({ Id: id, Name: 'N-' + id, Type: 'Audio', ChildCount: 1, ImageTags: { Primary: 't' } });
            return new Response(JSON.stringify({ Items: ids.map(make), TotalRecordCount: ids.length }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const jf = createJellyfin({ url: 'https://jf.test', token: 't', userId: 'u', fetchImpl });
        const id = 'ab'.repeat(16);
        assert.equal((await jf.song(id)).title, 'N-' + id);
        assert.equal((await jf.album(id)).name, 'N-' + id);
        assert.equal((await jf.playlist(id)).name, 'N-' + id);
        assert.ok(asked.length >= 3);
        assert.deepEqual(asked.filter((p) => /^\/Items\/[0-9a-f]{32}$/.test(p)), [], 'no per-item page');
        const missing = createJellyfin({ url: 'https://jf.test', token: 't', userId: 'u', fetchImpl: async () => new Response('{"Items":[]}', { status: 200 }) });
        await assert.rejects(missing.song(id), /HTTP 404/);
    });

    await test('Jellyfin: the spare address answers when the main one cannot be reached, and stays until it fails', async () => {
        const down = new Set(['https://vpn.test']);
        const switched = [];
        const fetchImpl = async (u) => {
            const host = new URL(String(u)).origin;
            if (down.has(host)) throw new Error('error sending request for url');
            return new Response(JSON.stringify({ Items: [{ Id: 'a1', Name: 'Song', Type: 'Audio', ImageTags: { Primary: 't' } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
        };
        const jf = createJellyfin({ url: 'https://vpn.test', fallbackUrl: 'https://public.test', token: 't', userId: 'u', fetchImpl, onSwitch: (b) => switched.push(b), isOwn: async () => true });
        assert.equal(jf.base, 'https://vpn.test');
        await jf.songs(['a1']);
        assert.deepEqual(switched, ['https://public.test']);
        assert.ok(jf.coverUrl('a1').startsWith('https://public.test/'), 'covers from the address that answers');
        assert.ok(jf.streamUrl('a1').startsWith('https://public.test/'));
        down.clear(); down.add('https://public.test');
        await jf.songs(['a1']);
        assert.deepEqual(switched, ['https://public.test', 'https://vpn.test'], 'back to the main one');
        down.add('https://vpn.test');
        await assert.rejects(jf.songs(['a1']), /ne répond pas/);
        const solo = createJellyfin({ url: 'https://vpn.test', token: 't', userId: 'u', fetchImpl });
        await assert.rejects(solo.songs(['a1']), /ne répond pas/, 'no spare: said the same way');
    });

    await test('offline mode: only what is on the device, without asking the server', async () => {
        const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-offline'), { seconds: 2 });
        const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
        const { url } = await mock.listen(0);
        const db = createLocalDb({ storage: memoryStorage() });
        const platform = {
            kind: 'test', canScanFolders: false, canDownload: true, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }),
            fileUrl: (p) => 'file://' + p, fetchImpl: fetch,
            downloadFile: async (_u, name, ext) => ({ path: `/dl/${name}.${ext}`, size: 1000 }),
        };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        let closed = false;
        try {
            await library.addServer({ name: 'NAS', url, username: 'kaona', password: 'sesame' });
            assert.equal(library.offlineNow, false);
            const aurore = library.albums().find((a) => a.title === 'Aurore');
            const nuit = library.albums().find((a) => a.title === 'Nuit');
            for (let i = 0; i < 50 && !library.serverPlaylists().length; i++) await wait(20); // its playlists come after its albums
            const demo = library.serverPlaylists().find((p) => p.title === 'Démo');
            assert.ok(aurore && nuit && demo, 'the server loaded');
            // The playlist opened, then the album downloaded: Lever is in both.
            await library.serverPlaylistTracks(demo.id);
            const auroreTracks = await library.albumTracks(aurore.id);
            const r = await library.downloadTracks(auroreTracks.map((t) => t.id));
            assert.equal(r.done, 3);
            assert.equal(library.offlineInfo(auroreTracks[0].id).size, 1000, 'what it weighs (the Téléchargés page)');
            assert.equal(library.offlineInfo('sub:none:x'), null);
            const minuit = (await library.albumTracks(nuit.id)).find((t) => t.title === 'Minuit');
            // « Actualiser les métadonnées »: the server asked again, the songs still there.
            const albumsBefore = library.albums().length;
            const meta = await library.refreshMetadata();
            assert.equal(meta.covers, 0);
            assert.equal(library.albums().length, albumsBefore, 'albums asked again');
            assert.equal((await library.albumTracks(aurore.id)).length, 3);

            // The network goes: the server stops answering, the mode starts.
            const modes = [];
            library.onChange((what, d) => { if (what === 'offline-mode') modes.push(d.on); });
            await mock.close(); closed = true;
            library.setNetworkDown(true);
            assert.deepEqual(modes, [true]);
            assert.equal(library.offlineNow, true);
            assert.equal(library.offlineMode, 'auto', 'not chosen: back by itself');
            await assert.rejects(library.refreshMetadata(), /Hors ligne|Offline/);
            assert.deepEqual(library.albums().map((a) => a.title), ['Aurore']);
            assert.equal(library.albums()[0].trackCount, 3);
            assert.equal(library.albums()[0].cover.startsWith('file:///dl/'), true, 'its cover from the device');
            assert.deepEqual(library.artists().map((a) => a.name), ['Lumière Test']);
            const lists = library.serverPlaylists();
            assert.deepEqual(lists.map((p) => [p.title, p.count]), [['Démo', 1]], 'the playlist, with what plays offline');
            assert.deepEqual((await library.serverPlaylistTracks(demo.id)).map((t) => t.title), ['Lever'], 'without the server');
            assert.deepEqual(library.playlistGroups().map((g) => g.playlists.length), [1]);
            assert.deepEqual((await library.albumTracks(aurore.id)).map((t) => t.title), ['Lever', 'Brume', 'Zénith']);
            const found = await library.search('brume');
            assert.deepEqual(found.tracks.map((t) => t.title), ['Brume'], 'searched on the device');
            assert.equal((await library.search('minuit')).tracks.length, 0);
            assert.deepEqual(await library.searchCatalogs('minuit'), []);
            assert.equal(library.isPlayable(minuit), false, 'not on the device: does not play');
            assert.equal(library.isPlayable(auroreTracks[1]), true);

            // Chosen, then the network comes back: still offline until it is left.
            await library.setOfflineMode('on');
            library.setNetworkDown(false);
            assert.equal(library.offlineNow, true);
            assert.deepEqual(modes, [true], 'no change while chosen');
            await wait(650); // the playlists' record is written

            // Next launch: chosen still, the albums and playlists from the device.
            const again = createLibrary({ db, platform, kaona });
            await again.load();
            assert.equal(again.offlineNow, true);
            assert.deepEqual(again.albums().map((a) => a.title), ['Aurore']);
            assert.deepEqual(again.serverPlaylists().map((p) => [p.title, p.count]), [['Démo', 1]]);
            assert.deepEqual((await again.serverPlaylistTracks(demo.id)).map((t) => t.title), ['Lever']);
            await again.setOfflineMode('auto');
            assert.equal(again.offlineNow, false, 'left: the whole library again');
        } finally {
            if (!closed) await mock.close();
        }
    });
}
