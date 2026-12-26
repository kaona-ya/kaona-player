// The server's own « download » right (Jellyfin, Emby: the user's policy): where it says no, nothing is
// offered nor fetched. A made-up server. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { offlineIds } from '../src/app/offline-ids.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function server() {
    const state = { may: true, down: false };
    const song = { Id: 's1', Name: 'Lever', Type: 'Audio', AlbumId: 'al1', Album: 'Aurore', AlbumArtist: 'Lumière Test', Artists: ['Lumière Test'], RunTimeTicks: 450000000 };
    const fetchImpl = async (u) => {
        if (state.down) throw new TypeError('fetch failed');
        const url = new URL(String(u));
        const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
        if (url.pathname === '/System/Info/Public') return json({ Id: 'J1', ProductName: 'Jellyfin Server' });
        if (url.pathname === '/Users/AuthenticateByName') return json({ AccessToken: 'tok', User: { Id: 'u1', Name: 'aube' } });
        if (url.pathname === '/Users/u1') return json({ Id: 'u1', Policy: { EnableContentDownloading: state.may } });
        if (url.searchParams.get('Ids')) return json({ Items: [song], TotalRecordCount: 1 });
        if (url.searchParams.get('IncludeItemTypes') === 'MusicAlbum') return json({ Items: [{ Id: 'al1', Name: 'Aurore', Type: 'MusicAlbum' }], TotalRecordCount: 1 });
        return json({ Items: [], TotalRecordCount: 0 });
    };
    return { state, fetchImpl };
}

async function device(jf, storage = memoryStorage()) {
    const db = createLocalDb({ storage });
    const got = [];
    const platform = { kind: 'test', canDownload: true, canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: jf.fetchImpl,
        downloadFile: async (url, name, ext) => { got.push(url); return { path: `/kept/${name}.${ext}`, size: 1 }; } };
    const library = createLibrary({ db, platform, kaona: { ...createKaonaClient({ db }), isSignedIn: () => false }, jellyfinMusic: true });
    await library.load();
    return { library, got };
}
const connect = async (d) => (await d.library.addServer({ url: 'https://jf.example.com', username: 'aube', password: 'x' })).id;

export async function downloadRightTests(test) {
    await test('download right: a server that says no offers no download and nothing is fetched', async () => {
        const jf = server();
        jf.state.may = false;
        const d = await device(jf);
        const id = `sub:${await connect(d)}:s1`;
        await wait();
        await d.library.playerTrack(id);
        assert.equal(d.library.mayDownload(id), false);
        assert.deepEqual(offlineIds(d.library, [id]), [], 'no button: nothing to offer');
        assert.deepEqual(await d.library.planDownloads([id]), []);
        const r = await d.library.downloadTracks([id]);
        // Said as refused, never as « already here ».
        assert.deepEqual([r.done, r.failed, r.skipped, r.refused], [0, 0, 0, 1]);
        assert.deepEqual(d.got, []);
    });

    await test('download right: allowed, it downloads; withdrawn since, it is asked again and nothing more comes', async () => {
        const jf = server();
        const storage = memoryStorage();
        const d = await device(jf, storage);
        const serverId = await connect(d);
        const id = `sub:${serverId}:s1`;
        await wait();
        await d.library.playerTrack(id);
        assert.equal(d.library.mayDownload(id), true);
        assert.deepEqual(offlineIds(d.library, [id]), [id]);
        jf.state.may = false;
        assert.equal((await d.library.downloadTracks([id])).done, 0);
        assert.deepEqual(d.got, []);
        assert.equal(d.library.mayDownload(id), false);
        // Remembered at the next start, server unreachable.
        jf.state.down = true;
        const again = await device(jf, storage);
        assert.equal(again.library.mayDownload(id), false);
        // Given back: offered again.
        jf.state.down = false;
        jf.state.may = true;
        assert.equal((await again.library.downloadTracks([id])).done, 1);
        assert.equal(again.library.mayDownload(id), true);
    });
}
