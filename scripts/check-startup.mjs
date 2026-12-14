// What froze Kaona Player's start on the iPhone (15 Nov. 2026): the library's albums sorted again at
// each call of albums(), and once more for each artist or album looked up by id (Home's « Tes
// artistes », the iPhone's widgets and Siri: minutes of a frozen page with thousands of albums).
// The lists are kept until what they come from changes: the same answers as before, without the
// sorts. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { fold } from '../src/app/match.js';
import { breathe, pacer } from '../src/app/breathe.js';
import { createRadio } from '../src/app/radio.js';
import { createMockServer } from './subsonic-mock.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// The order and the lookups as the library made them before (a sort at each call, a search through it).
const frOrder = (a, b) => String(a || '').localeCompare(String(b || ''), 'fr', { sensitivity: 'base', numeric: true });
const plain = (x) => JSON.parse(JSON.stringify(x));

// A catalogue of `n` albums for the mock server: titles that sort with accents, case and numbers.
function bigCatalog(n, file) {
    const words = ['Été', 'ete', 'Album 10', 'Album 9', 'Zéro', 'aube', 'Ça', 'Œuvre', 'nuit', 'Nuit', 'éclat', 'Eclat'];
    const albums = [];
    for (let i = 0; i < n; i++) {
        const artist = `Artiste ${(i * 7919) % Math.max(1, Math.floor(n / 3))}`;
        albums.push({
            id: 'al' + i, name: `${words[i % words.length]} ${(i * 31) % 97}`, artist, artistId: 'ar' + artist, year: 1990 + (i % 30), genre: 'Pop', cover: null,
            songs: [{ id: 's' + i, title: 'Titre ' + i, track: 1, file, suffix: 'wav', contentType: 'audio/wav', duration: 60 }],
        });
    }
    const artists = new Map();
    for (const a of albums) { const x = artists.get(a.artistId) || { id: a.artistId, name: a.artist, albumCount: 0 }; x.albumCount += 1; artists.set(a.artistId, x); }
    return { albums, artists: [...artists.values()] };
}

export async function startupTests(test) {
    await test('library: albums and artists kept between calls, the same answers as a sort at each call, a lookup by id without one', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-startup-'));
        const file = path.join(dir, 'a.wav');
        fs.writeFileSync(file, Buffer.alloc(64));
        const mock = createMockServer({ catalog: bigCatalog(3000, file), user: 'kaona', password: 'sesame' });
        const { url } = await mock.listen(0);
        const scanned = [
            { path: '/m/Été/01.flac', folder: '/m', title: 'Un', artist: 'Ann', album: 'Été 5', trackNo: 1, durationMs: 0, modifiedMs: 1700000000000, fileSize: 1 },
            { path: '/m/Été/02.flac', folder: '/m', title: 'Deux', artist: 'Ann', album: 'Été 5', trackNo: 2, durationMs: 1000, modifiedMs: 1700000000001, fileSize: 1 },
            { path: '/m/nuit/01.flac', folder: '/m', title: 'Trois', artist: 'Artiste 3', album: 'nuit 4', trackNo: 1, durationMs: 2000, artworkPath: '/c/n.jpg', modifiedMs: 1700000000002, fileSize: 1 },
        ];
        const platform = {
            kind: 'test', canScanFolders: true, fetchImpl: fetch,
            pickFolders: async () => ['/m'],
            scanFolders: async () => ({ tracks: scanned, errors: [] }),
            fileUrl: (p) => 'asset://localhost' + p,
        };
        try {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:startup' });
            const kaona = createKaonaClient({ db });
            await kaona.load();
            const library = createLibrary({ db, platform, kaona });
            await library.load();
            await library.addFolders();
            const server = await library.addServer({ name: 'Mock', url, username: 'kaona', password: 'sesame' });
            const all = library.albums();
            assert.equal(all.length, 3002, 'two local albums and the server’s 3000');
            // The order a sort at each call gave (stable: the local albums before a server's of the same title).
            const again = [...all].sort((a, b) => frOrder(a.title, b.title));
            assert.deepEqual(all.map((a) => a.id), again.map((a) => a.id));
            assert.ok(all.findIndex((a) => a.source === 'local' && a.title === 'Été 5') < all.findIndex((a) => a.source === 'sub' && a.title === 'Été 5'), 'a local album before a server’s of the same title');
            // Artists: by name, their counts and their first cover, as a pass over the sorted albums gives.
            const artists = library.artists();
            const byKey = new Map();
            for (const a of all) {
                const ar = byKey.get(a.artistKey) || { id: a.artistKey, albumCount: 0, trackCount: 0, cover: '' };
                ar.albumCount += 1; ar.trackCount += a.trackCount; if (!ar.cover && a.cover) ar.cover = a.cover;
                byKey.set(a.artistKey, ar);
            }
            assert.equal(artists.length, byKey.size);
            assert.deepEqual(artists.map((a) => a.name), [...artists].sort((a, b) => frOrder(a.name, b.name)).map((a) => a.name));
            for (const ar of artists) {
                const ref = byKey.get(ar.id);
                assert.deepEqual([ar.albumCount, ar.trackCount, ar.cover], [ref.albumCount, ref.trackCount, ref.cover], ar.name);
            }
            const ann = artists.find((a) => a.name === 'Ann');
            assert.deepEqual(plain(library.artistById(ann.id)), plain(ann));
            assert.equal(library.artistById('artist:nobody'), null);
            // Lookups by id: what a search through albums() found.
            for (const a of all.filter((_, i) => i % 97 === 0)) assert.deepEqual(plain(library.albumById(a.id)), plain(a));
            assert.equal(library.albumById('album:sub:nope:1'), null);

            // What a caller does with its answer stays its own: a sorted copy, a local album changed.
            const mine = library.albums();
            mine.reverse();
            mine.find((a) => a.source === 'local').title = 'changed';
            library.artists()[0].name = 'changed';
            assert.deepEqual(library.albums().map((a) => a.id), all.map((a) => a.id));
            assert.ok(!library.albums().some((a) => a.title === 'changed'));
            assert.ok(!library.artists().some((a) => a.name === 'changed'));
            assert.notEqual(library.albumById(all.find((a) => a.source === 'local').id), library.albumById(all.find((a) => a.source === 'local').id), 'a local album is a new object at each call, as before');

            // Kept until what they come from changes: a length learnt, a rescan, a server gone.
            const unknown = all.find((a) => a.source === 'local' && a.title === 'Été 5');
            const first = (await library.albumTracks(unknown.id))[0];
            library.rememberDuration(first.id, 90);
            assert.equal(library.albumById(unknown.id).durationMs, 91000, 'the length learnt counts at once');
            scanned.push({ path: '/m/new/01.flac', folder: '/m', title: 'Quatre', artist: 'Bea', album: 'Aube 1', trackNo: 1, durationMs: 1, modifiedMs: 1700000000003, fileSize: 1 });
            await library.rescan();
            assert.ok(library.albums().some((a) => a.title === 'Aube 1'), 'a rescan’s album');
            assert.ok(library.artists().some((a) => a.name === 'Bea'), 'and its artist');
            await library.removeServer(server.id);
            assert.equal(library.albums().length, 3);
            assert.equal(library.albumById(all.find((a) => a.source === 'sub').id), null);

            // What froze the start: an artist and an album looked up by id, hundreds of times (Home's
            // « Tes artistes », the widgets' recent albums). Minutes before; nothing now.
            const server2 = await library.addServer({ name: 'Mock', url, username: 'kaona', password: 'sesame' });
            const list = library.albums();
            const ids = library.artists().map((a) => a.id);
            const t0 = performance.now();
            for (let i = 0; i < 400; i++) { library.artistById(ids[i % ids.length]); library.albumById(list[(i * 13) % list.length].id); library.albums(); library.artists(); }
            const ms = performance.now() - t0;
            assert.ok(ms < 1500, `400 lookups of each kind on 3000 albums in ${Math.round(ms)} ms`);

            // An artist by name (the radios, radio.js ownArtist): what artists().find(fold equal) gave.
            const names = ['ann', 'ANN', 'Artiste 3', 'artiste 3 ', 'Artiste 12', 'Àrtiste 12', 'nobody', 'Bea'];
            for (const n of names) assert.deepEqual(plain(library.artistNamed(n)), plain(library.artists().find((a) => fold(a.name) === fold(n)) || null), n);
            await library.removeServer(server2.id);
            assert.equal(library.artistNamed('Artiste 12'), null, 'gone with its server');
        } finally {
            await mock.close();
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    await test('library: the Jellyfin songs kept in parts, read and made a slice at a time, the same tracks as in one piece', async () => {
        const N = 4500;
        const raw = Array.from({ length: N }, (_, i) => ({
            Id: 'song' + i, Name: 'Titre ' + i, Artists: ['Artiste ' + (i % 300)], AlbumArtist: 'Artiste ' + (i % 300), Album: 'Album ' + (i % 450), AlbumId: 'alb' + (i % 450),
            IndexNumber: 1 + (i % 10), ParentIndexNumber: 1, ProductionYear: 2000 + (i % 25), RunTimeTicks: 1800000000, Container: 'flac', AlbumPrimaryImageTag: 'x',
            MediaStreams: [{ Type: 'Audio', Codec: 'flac', SampleRate: 44100, BitDepth: 16, Channels: 2 }], UserData: { IsFavorite: false, PlayCount: i % 3 }, DateCreated: '2025-01-01T00:00:00Z',
        }));
        let silent = false;
        let songCalls = 0;
        const reply = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        const fetchImpl = async (url, init = {}) => {
            const u = new URL(url);
            if (u.pathname === '/System/Info/Public') return reply({ ProductName: 'Jellyfin Server', ServerName: 'nas', Id: 'jf-startup' });
            if (u.pathname === '/Users/AuthenticateByName') return reply({ AccessToken: 'tok-s', User: { Id: 'user-s', Name: 'lucas' } });
            if (silent) return new Promise(() => {}); // the next starts: the server does not answer
            if (u.pathname === '/Items' && u.searchParams.get('IncludeItemTypes') === 'Audio') {
                songCalls += 1;
                const start = Number(u.searchParams.get('StartIndex') || 0);
                return reply({ Items: raw.slice(start, start + Number(u.searchParams.get('Limit') || N)) });
            }
            return reply({ Items: [] });
        };
        const storage = memoryStorage();
        // A database that keeps the big caches, as the phone's SQLite does (local-db.js says it is small).
        const open = () => ({ ...createLocalDb({ storage, storageKey: 'kaona:songs' }), small: false });
        const start = async () => {
            const db = open();
            const kaona = createKaonaClient({ db });
            await kaona.load();
            const library = createLibrary({ db, platform: { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (x) => x, fetchImpl }, kaona });
            await library.load();
            return { db, library };
        };
        const until = async (ok, what) => { for (let i = 0; i < 400 && !(await ok()); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(await ok(), what); };
        const first = await start();
        const server = await first.library.addServer({ name: 'NAS', url: 'https://nas.example', username: 'lucas', password: 'x' });
        const key = 'cache:songs:' + server.id;
        assert.equal(await first.library.indexSongs(), N);
        assert.equal(songCalls, 5, 'asked a thousand at a time');
        await until(async () => { const head = await first.db.settings.get(key, null); return head && head.parts === 5; }, 'the head says five parts');
        const parts = await Promise.all([0, 1, 2, 3, 4].map((k) => first.db.settings.get(key + ':' + k, null)));
        assert.deepEqual(parts.map((p) => p.length), [1000, 1000, 1000, 1000, 500]);
        assert.deepEqual(parts.flat().map((s) => s.id), raw.map((s) => s.Id), 'every song, in order');
        const track = (lib, i) => plain(lib.getTrackSync(`sub:${server.id}:song${i}`));
        const before = [0, 1, 999, 1000, 4499].map((i) => track(first.library, i));
        assert.ok(before.every((t) => t && t.title), 'the songs are tracks');

        // The next start, the server silent: the parts read, the same tracks, the page breathing meanwhile.
        silent = true;
        const second = await start();
        let ticks = 0;
        let ticking = true;
        const tick = () => { if (!ticking) return; ticks += 1; setImmediate(tick); };
        setImmediate(tick);
        assert.equal(await second.library.indexSongs(), N);
        ticking = false;
        assert.ok(ticks >= 5, `the thread given back between the parts and while the songs were made (${ticks} turns)`);
        assert.deepEqual([0, 1, 999, 1000, 4499].map((i) => track(second.library, i)), before);

        // An older version's one piece: read as it is, written again in parts.
        await second.db.settings.set(key, { at: Date.now(), songs: parts.flat() });
        for (let k = 0; k < 5; k++) await second.db.settings.set(key + ':' + k, null);
        const third = await start();
        assert.equal(await third.library.indexSongs(), N);
        assert.deepEqual([0, 1, 999, 1000, 4499].map((i) => track(third.library, i)), before);
        await until(async () => { const head = await third.db.settings.get(key, null); return head && head.parts === 5 && !head.songs; }, 'the one piece written again in parts');

        // A part missing (a write cut short): nothing kept, the server asked (here silent: nothing yet).
        await third.db.settings.set(key + ':2', null);
        const fourth = await start();
        assert.equal(await fourth.library.indexSongs({ wait: false }), 0);

        // The server removed: its index goes with it, every part.
        const fifth = await start();
        await fifth.library.removeServer(server.id);
        await until(async () => (await fifth.db.settings.get(key, null)) === null && (await fifth.db.settings.get(key + ':0', null)) === null, 'head and parts emptied');
    });

    await test('mix du jour: the pool of the playlists kept in parts, read back with its snapshots (and in one piece as before)', async () => {
        const N = 1200;
        const tracks = Array.from({ length: N }, (_, i) => ({ id: 'sub:s:t' + i, title: 'Titre ' + i, artist: 'Artiste ' + (i % 97), album: 'Album ' + (i % 300), albumKey: 'album:sub:s:a' + (i % 300), duration: 200 }));
        const snapOf = (id) => ({ id, title: 'Titre ' + id.slice(7), artist: 'Snap', durationMs: 200000 });
        const store = new Map();
        const db = { settings: { get: async (k, d = null) => (store.has(k) ? JSON.parse(store.get(k)) : d), set: async (k, v) => { store.set(k, JSON.stringify(v)); } } };
        const lib = ({ reads = true, known = true } = {}) => {
            const adopted = new Map();
            return {
                adopted,
                serverPlaylists: () => [{ id: 'splaylist:s:1', serverId: 's', title: 'Une' }, { id: 'splaylist:s:2', serverId: 's', title: 'Deux' }],
                serverPlaylistTracks: (id) => (reads ? Promise.resolve(id.endsWith('1') ? tracks.slice(0, 700) : tracks.slice(600)) : new Promise(() => {})),
                trackSnapshot: snapOf,
                getTrackSync: (id) => (known ? tracks.find((t) => t.id === id) || null : null),
                adoptSnapshot: (id, s) => { adopted.set(id, s); },
                artists: () => [], artistById: () => null, albumsOfArtist: () => [], recentPlays: async () => [],
            };
        };
        const first = createRadio({ library: lib(), db });
        const mix = await first.dailyMix();
        assert.ok(mix.ids.length >= 15, 'made from the playlists');
        for (let i = 0; i < 200 && !(store.has('mix:pool') && JSON.parse(store.get('mix:pool')).parts); i++) await new Promise((r) => setTimeout(r, 5));
        const head = JSON.parse(store.get('mix:pool'));
        assert.equal(head.items.length, N, 'every song once');
        assert.equal(head.parts, 3);
        assert.ok(!('snaps' in head), 'the snapshots in their parts, not in the list');
        const parts = [0, 1, 2].map((k) => JSON.parse(store.get('mix:pool:' + k)));
        assert.deepEqual(parts.map((p) => Object.keys(p).length), [500, 500, 200]);
        assert.deepEqual(parts[2]['sub:s:t1199'], snapOf('sub:s:t1199'));
        // The next start, the servers silent and the songs not known yet: the kept pool, its snapshots.
        const later = lib({ reads: false, known: false });
        const again = await createRadio({ library: later, db }).rerollDaily();
        assert.ok(again.ids.length >= 15, 'a mix from the pool kept');
        assert.ok(again.ids.every((id) => later.adopted.has(id)), 'each song known by its snapshot');
        assert.deepEqual(later.adopted.get(again.ids[0]), snapOf(again.ids[0]));
        // An older version's pool, in one piece: read as it is.
        const snaps = Object.assign({}, ...parts);
        store.set('mix:pool', JSON.stringify({ day: head.day, items: head.items, snaps }));
        for (const k of [0, 1, 2]) store.delete('mix:pool:' + k);
        const old = lib({ reads: false, known: false });
        const fromOld = await createRadio({ library: old, db }).rerollDaily();
        assert.ok(fromOld.ids.length >= 15 && fromOld.ids.every((id) => old.adopted.has(id)), 'the one piece too');
    });

    await test('breathe: a long loop gives the thread back every few milliseconds, at no cost in between', async () => {
        const pace = pacer(4);
        let turns = 0;
        let on = true;
        const tick = () => { if (on) { turns += 1; setImmediate(tick); } };
        setImmediate(tick);
        const t0 = performance.now();
        let paced = 0;
        while (performance.now() - t0 < 60) { for (let i = 0; i < 2000; i++) Math.sqrt(i); await pace(); paced += 1; }
        on = false;
        assert.ok(turns >= 5, `others ran meanwhile (${turns})`);
        assert.ok(paced > turns, 'not a pause at every step');
        await breathe();
    });
}
