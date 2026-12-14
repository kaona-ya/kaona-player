// « Déjà dans une de mes playlists » (29 Nov. 2026, Lucas): library.membershipOf (the playlists that hold a song, built in
// one pass, synchronous once ready, an event « membership » when a new index comes) and the pastille at the album column's
// right end (src/app/row-playlists.js, views.js trackRows, row-playlists.css). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) };

async function makeLibrary() {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:member' });
    const kaona = createKaonaClient({ db });
    await kaona.load();
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    return { db, library };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

export async function rowPlaylistsTests(test) {
    await test('row playlists: membershipOf says which playlists hold a song, from an index built once and rebuilt when one changes', async () => {
        const { library } = await makeLibrary();
        const events = [];
        library.onChange((what) => { if (what === 'membership') events.push(what); });
        const a = await library.createPlaylist('Ambient');
        const b = await library.createPlaylist('Jazz');
        await library.addToPlaylist(a.id, ['sub:s1:1', 'sub:s1:2']);
        await library.addToPlaylist(b.id, ['sub:s1:2']);
        assert.equal(library.membershipOf('sub:s1:1'), null, 'no index yet: null, and one is being built');
        await settle();
        assert.ok(events.length >= 1, 'an event « membership » says it is ready');
        assert.deepEqual(library.membershipOf('sub:s1:1').map((p) => p.title), ['Ambient']);
        assert.deepEqual(library.membershipOf('sub:s1:2').map((p) => p.title).sort(), ['Ambient', 'Jazz']);
        assert.deepEqual(library.membershipOf('sub:s1:9'), [], 'in none: an empty list');
        assert.deepEqual(Object.keys(library.membershipOf('sub:s1:1')[0]).sort(), ['cover', 'id', 'title']);
        // A change: the index is built again, the old one served meanwhile.
        await library.addToPlaylist(b.id, ['sub:s1:1']);
        library.membershipOf('sub:s1:1');
        await settle();
        assert.deepEqual(library.membershipOf('sub:s1:1').map((p) => p.title).sort(), ['Ambient', 'Jazz']);
        await library.removeTrackFromPlaylist(a.id, 'sub:s1:1');
        library.membershipOf('sub:s1:1');
        await settle();
        assert.deepEqual(library.membershipOf('sub:s1:1').map((p) => p.title), ['Jazz']);
    });

    await test('row playlists: the pastille sits in the album cell, not on the playlist looked at, up to three, hidden on a phone', () => {
        const src = (f) => fs.readFileSync(new URL('../src/app/' + f, import.meta.url), 'utf8');
        const views = src('views.js');
        assert.match(views, /attachPastille\(\(\(\) => \{[\s\S]*?\}\)\(\), library, t\.id, hereId\)/, 'the album cell, with the song and the playlist looked at');
        assert.match(views, /const hereId = ctx && typeof ctx\.key === 'string' && ctx\.key\.startsWith\('playlist:'\)/, 'not the playlist being looked at');
        const js = src('row-playlists.js');
        assert.match(js, /const MAX = 3;/);
        assert.match(js, /filter\(\(p\) => p\.id !== hereId\)/);
        assert.match(js, /what === 'membership' \|\| what === 'playlists'/, 'drawn again when an index or a cover arrives');
        assert.match(js, /onclick: \(e\) => e\.stopPropagation\(\)/, 'a click opens the playlist, never selects the row');
        const css = src('row-playlists.css');
        assert.match(css, /\.row__sub\.has-pls \{[^}]*padding-right/, 'the cell keeps room for it (its ellipsis stays)');
        assert.match(css, /@media \(max-width: 860px\) \{ \.row__pls \{ display: none; \} \}/);
        assert.doesNotMatch(js + css, /style:|innerHTML/, 'no inline style, no markup string');
    });
}
