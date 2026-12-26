// Tests for playlist Import / Export (.m3u8, .json and plain text lines) in
// src/app/playlist-io.js. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { IMPORT_MAX, formatM3u8, formatPlaylistJson, parsePlaylistImport, resolveImportedItems, isPlaylistLink, readPlaylistLink } from '../src/app/playlist-io.js';

export async function playlistIoTests(test) {
    await test('playlist-io: exports .m3u8 and .json with portable refs, and parses them back', async () => {
        const tracks = [
            { id: 't1', title: 'Veridis Quo', artist: 'Daft Punk', album: 'Discovery', durationMs: 345000, path: '/music/veridis.flac' },
            { id: 't2', title: 'Kelly Watch the Stars', artist: 'Air', album: 'Moon Safari', durationMs: 226000 },
        ];
        const m3u = formatM3u8({ title: 'French Touch', tracks, portableRef: (id) => `src:nas:${id}` });
        assert.match(m3u, /^#EXTM3U\n#PLAYLIST:French Touch\n/);
        assert.match(m3u, /#EXTINF:345,Daft Punk - Veridis Quo\n#KAONA:src:nas:t1\n\/music\/veridis\.flac/);

        const parsedM3u = parsePlaylistImport(m3u);
        assert.equal(parsedM3u.title, 'French Touch');
        assert.equal(parsedM3u.items.length, 2);
        assert.deepEqual(parsedM3u.items[0], {
            artist: 'Daft Punk',
            title: 'Veridis Quo',
            ref: 'src:nas:t1',
            path: '/music/veridis.flac',
        });

        const json = formatPlaylistJson({ title: 'French Touch', tracks, portableRef: (id) => `src:nas:${id}` });
        const parsedJson = parsePlaylistImport(json);
        assert.equal(parsedJson.title, 'French Touch');
        assert.equal(parsedJson.items.length, 2);
        assert.equal(parsedJson.items[1].artist, 'Air');
    });

    await test('playlist-io: a list out of measure is cut, quickly', () => {
        const started = Date.now();
        const long = parsePlaylistImport('#EXTM3U\n#PLAYLIST:' + 'x'.repeat(5000) + '\n' + ' '.repeat(3) + 'a' + ' '.repeat(2_000_000) + 'b\n' + 'Ann - Aube\n'.repeat(30000));
        assert.equal(long.title.length, IMPORT_MAX.chars);
        assert.equal(long.items.length, IMPORT_MAX.songs);
        assert.deepEqual(long.items[1], { artist: 'Ann', title: 'Aube', ref: null, path: null });
        const json = parsePlaylistImport(JSON.stringify([{ title: 'y'.repeat(9000), artist: 5, path: {} }, 7, null, 'x', { ref: 'r' }]));
        assert.deepEqual(json.items.map((x) => [x.title.length, x.artist, x.ref]), [[IMPORT_MAX.chars, '5', null], [0, '', 'r']]);
        assert.ok(Date.now() - started < 3000, `${Date.now() - started} ms`);
    });

    await test('playlist-io: parses plain text « Artist - Title » lines and resolves tracks across the library', async () => {
        const rawText = [
            '1. Daft Punk - Veridis Quo',
            'Air — All I Need',
            'Inconnu - Chanson Introuvable',
        ].join('\n');
        const parsed = parsePlaylistImport(rawText, 'Ma sélection');
        assert.equal(parsed.title, 'Ma sélection');
        assert.equal(parsed.items.length, 3);

        const library = {
            idFromRef: (ref) => (ref === 'src:nas:t1' ? 't1' : null),
            allTracks: () => [
                { id: 't1', title: 'Veridis Quo', artist: 'Daft Punk', path: '/music/veridis.flac' },
                { id: 't3', title: 'All I Need', artist: 'Air' },
            ],
            matchNamed: async () => [],
        };
        const { ids, unmatched } = await resolveImportedItems(parsed.items, library);
        assert.deepEqual(ids, ['t1', 't3']);
        assert.equal(unmatched.length, 1);
        assert.equal(unmatched[0].title, 'Chanson Introuvable');
    });

    await test('playlist-io: a Deezer playlist link read by its public API, a Spotify one through the account', async () => {
        assert.equal(isPlaylistLink('https://www.deezer.com/fr/playlist/908622995'), true);
        assert.equal(isPlaylistLink('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x'), true);
        assert.equal(isPlaylistLink('Daft Punk - One More Time'), false);
        const pages = {
            'https://api.deezer.com/playlist/908622995': { title: 'Chill' },
            'https://api.deezer.com/playlist/908622995/tracks?limit=500': { data: [{ title: 'Teardrop', artist: { name: 'Massive Attack' }, album: { title: 'Mezzanine' } }], next: 'https://api.deezer.com/p2' },
            'https://api.deezer.com/p2': { data: [{ title: 'Roads', artist: { name: 'Portishead' } }] },
        };
        const fetchImpl = async (u) => ({ json: async () => pages[u] || { error: { message: 'no' } } });
        const r = await readPlaylistLink('https://www.deezer.com/fr/playlist/908622995', { fetchImpl });
        assert.equal(r.title, 'Chill');
        assert.deepEqual(r.items.map((x) => x.artist + ' - ' + x.title), ['Massive Attack - Teardrop', 'Portishead - Roads'], 'every page');
        await assert.rejects(() => readPlaylistLink('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', { library: { servers: [] }, fetchImpl }), (e) => e.needsSpotify === true);
        const library = { servers: [{ id: 'sp', kind: 'spotify' }], clientOf: () => ({ playlist: async (id) => ({ title: 'Mix ' + id.slice(0, 4), entry: [{ title: 'Nude', artist: 'Radiohead' }] }) }) };
        const s2 = await readPlaylistLink('spotify:playlist:37i9dQZF1DXcBWIGoYBM5M', { library, fetchImpl });
        assert.deepEqual([s2.title, s2.items[0].title], ['Mix 37i9', 'Nude']);
    });

    await test('playlist-io: a SoundCloud set keeps its own songs, an Apple Music album is read by the iTunes lookup', async () => {
        assert.equal(isPlaylistLink('https://soundcloud.com/lofi-girl/sets/sleep?si=1'), true);
        assert.equal(isPlaylistLink('https://on.soundcloud.com/AbC123'), true);
        assert.equal(isPlaylistLink('https://soundcloud.com/lofi-girl/one-track'), false, 'a single track is not a list');
        assert.equal(isPlaylistLink('https://music.apple.com/fr/album/mezzanine/1440766143'), true);
        assert.equal(isPlaylistLink('https://music.apple.com/us/playlist/chill/pl.u-abc'), true);

        // SoundCloud: through the account, its songs adopted by the library and kept by id.
        await assert.rejects(() => readPlaylistLink('https://soundcloud.com/a/sets/b', { library: { servers: [] } }), (e) => e.needsSoundcloud === true);
        let asked = null;
        const known = new Map();
        const library = {
            servers: [{ id: 'sc', kind: 'soundcloud' }],
            clientOf: () => ({ playlistByUrl: async (u) => { asked = u; return { title: 'Sleep', entry: [{ id: 'soundcloud:tracks:1', title: 'Rain', artist: 'Lo' }, { id: 'soundcloud:tracks:2', title: 'Snow', artist: 'Lo' }] }; } }),
            adoptSongs: (sid, songs) => songs.map((x) => { const id = `sub:${sid}:${x.id}`; known.set(id, { id, title: x.title }); return id; }),
            getTrackSync: (id) => known.get(id) || null,
        };
        const sc = await readPlaylistLink('Écoute ça https://soundcloud.com/lofi-girl/sets/sleep', { library });
        assert.equal(asked, 'https://soundcloud.com/lofi-girl/sets/sleep');
        assert.deepEqual([sc.title, sc.source, sc.items.map((x) => x.id)], ['Sleep', 'soundcloud', ['sub:sc:soundcloud:tracks:1', 'sub:sc:soundcloud:tracks:2']]);
        const r = await resolveImportedItems(sc.items, { ...library, allTracks: () => [] });
        assert.deepEqual([r.ids, r.unmatched], [['sub:sc:soundcloud:tracks:1', 'sub:sc:soundcloud:tracks:2'], []], 'found by their ids, no name search');

        // Apple Music: an album by the public lookup, in disc and track order; a playlist refused.
        let url = null;
        const fetchImpl = async (u) => { url = u; return { json: async () => ({ results: [
            { wrapperType: 'collection', collectionName: 'Mezzanine', artistName: 'Massive Attack' },
            { wrapperType: 'track', trackName: 'Teardrop', artistName: 'Massive Attack', collectionName: 'Mezzanine', discNumber: 1, trackNumber: 3 },
            { wrapperType: 'track', trackName: 'Angel', artistName: 'Massive Attack', collectionName: 'Mezzanine', discNumber: 1, trackNumber: 1 },
        ] }) }; };
        const am = await readPlaylistLink('https://music.apple.com/fr/album/mezzanine/1440766143?l=en', { fetchImpl });
        assert.match(url, /^https:\/\/itunes\.apple\.com\/lookup\?id=1440766143&entity=song&country=fr/);
        assert.deepEqual([am.title, am.items.map((x) => x.title)], ['Mezzanine', ['Angel', 'Teardrop']]);
        await assert.rejects(() => readPlaylistLink('https://music.apple.com/us/playlist/chill/pl.u-abc', { fetchImpl }), (e) => e.applePlaylist === true);
    });
}
