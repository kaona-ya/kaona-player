// The lists of Kaolu Player's sheet: the page « Playlists » (playlists-page.js, library-playlists.js), the three looks of the bar on the
// left (sidebar-style.js), « Tes artistes » of « Prochainement » (upcoming.js) and the soft scroll bar's thumb
// (soft-scrollbar.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { artistsBySongs, createUpcoming, seedArtists, MAX_ARTISTS } from '../src/app/upcoming.js';
import { thumbOf } from '../video/src/app/soft-scrollbar.js';

const entry = (id, key, extra = {}) => ({ id, title: id, route: '/x/' + id, count: 1, added: 0, idx: 0, source: { key, kind: key, name: key }, ...extra });

export async function sheetListsTests(test) {
    await test('playlists page: every platform together, pinned then liked first, the hidden ones out', async () => {
        const { pageEntries, colsOf, COLS } = await import('../src/app/library-playlists.js');
        const pls = {
            sort: 'alpha', pinned: ['delta'], order: [],
            entries: [entry('liked', 'kaona', { liked: true, title: 'Zz' }), entry('beta', 'kaona'), entry('alpha', 'sp'), entry('delta', 'sp'), entry('gamma', 'jf')],
        };
        assert.deepEqual(pageEntries(pls).map((e) => e.id), ['delta', 'liked', 'alpha', 'beta', 'gamma']);
        assert.deepEqual(pageEntries(pls, { src: 'sp' }).map((e) => e.id), ['alpha', 'delta']);
        assert.deepEqual(pageEntries(pls, { hidden: new Set(['pl:beta', 'folder:jf']) }).map((e) => e.id), ['delta', 'liked', 'alpha']);
        assert.equal(colsOf(undefined), COLS.def);
        assert.equal(colsOf(99), COLS.max);
        assert.equal(colsOf(1), COLS.min);
    });

    await test('side bar: covers of 20 px at first, every choice within its bounds', async () => {
        const { sideStyleOf } = await import('../src/app/sidebar-style.js');
        assert.deepEqual(sideStyleOf(null), { list: 'cover', mark: 'bullet', size: 20, char: '›' });
        assert.deepEqual(sideStyleOf({ list: 'mark', mark: 'custom', size: 400, char: '  ★ab ' }), { list: 'mark', mark: 'custom', size: 48, char: '★a' });
        assert.equal(sideStyleOf({ size: 2 }).size, 16);
        assert.equal(sideStyleOf({ char: '👩‍🎤!' }).char, '👩‍🎤!');
        assert.equal(sideStyleOf({ list: 'x', mark: 'y' }).list, 'cover');
    });

    await test('coming soon: the artists of the liked songs, the most present first; one taken off stays off', async () => {
        const songs = [{ artist: 'Vela' }, { artist: 'Mira Sol, Vela' }, { artist: 'Mira Sol feat. Aster' }, { artist: 'mira sol' }, { artist: '' }, null];
        assert.deepEqual(artistsBySongs(songs), ['Mira Sol', 'Vela']);
        assert.equal(seedArtists([{ source: 'liked', artists: Array.from({ length: 400 }, (_, i) => 'A' + i) }]).length, MAX_ARTISTS);

        const kept = new Map();
        const db = { settings: { get: async (k, d) => (kept.has(k) ? kept.get(k) : d), set: async (k, v) => { kept.set(k, v); } } };
        const mb = { search: async (_, q) => ({ count: 1, 'release-groups': q.includes('Vela') ? [{ id: 'r1', title: 'Soon', 'first-release-date': '2099-01-02', 'primary-type': 'Album', 'artist-credit': [{ name: 'Vela', artist: { id: 'v', name: 'Vela' } }] }] : [] }) };
        const library = { likedTracks: () => songs.filter(Boolean) };
        const up = createUpcoming({ db, library, mb, followed: async () => [] });
        await up.refresh({ force: true });
        let l = await up.list();
        assert.deepEqual(l.who, [{ n: 'Mira Sol', s: 'liked' }, { n: 'Vela', s: 'liked' }]);
        assert.equal(l.upcoming.length, 1);
        await up.mute('Vela');
        l = await up.list();
        assert.deepEqual(l.who.map((a) => a.n), ['Mira Sol']);
        assert.equal(l.upcoming.length, 0);
        assert.deepEqual((await up.seeds()).artists.map((a) => a.name), ['Mira Sol']);
        await up.mute('Vela', false);
        assert.equal((await up.list()).upcoming.length, 1);
        assert.equal(await up.look('Vela'), 1);
        assert.deepEqual((await up.list()).who[0], { n: 'Vela', s: 'followed' });
        // A strict account: Spotify's likes are not read.
        const strict = createUpcoming({ db, mb, followed: async () => [], library: { likedTracks: () => [{ artist: 'Aster', service: 'spotify' }, { artist: 'Norden' }], spotifyStrictNow: () => true } });
        assert.deepEqual((await strict.seeds()).artists.map((a) => a.name), ['Norden']);
    });

    await test('soft scroll bar: nothing to scroll, no thumb; else within its lane from end to end', () => {
        assert.equal(thumbOf({ lane: 500, view: 800, full: 800, top: 0 }), null);
        const a = thumbOf({ lane: 500, view: 800, full: 8000, top: 0 });
        const b = thumbOf({ lane: 500, view: 800, full: 8000, top: 7200 });
        assert.equal(a.at, 0);
        assert.ok(Math.abs(b.at + b.size - 500) < 0.01 && a.size > 20);
    });
}
