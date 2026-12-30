// His Spotify playlists as Kaona playlists (spotify-mirror.js): what a pass adds, what never comes
// back, how two devices' states merge, who has them. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { planMirror, mergeMirrors, mirrorId, isOwner, mirroredIds, planName, placeMissing, pushPosition, planMove, explainCount, explainLine, interleave, twinQueries, pickTwin, createSpotifyMirror, MIRROR_KEY, missingSongs, gapsNow, readGaps, restoreMissing, GAPS_KEY } from '../src/app/spotify-mirror.js';
import { createSpotify, resetSpotifyPause, pauseSpotify, spotifyBlocked, spotifyPausedUntil, spotifyGroupOf, planLikedHead, playlistsDiffer } from '../src/sources/spotify.js';
import { createSpotifyWatch } from '../src/app/spotify-watch.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

export async function spotifyMirrorTests(test) {
    await test('Spotify copies: a playlist renamed at Spotify renames its copy, not one he renamed in Kaona (17 Nov.)', () => {
        assert.equal(planName({ kaonaTitle: 'AUBE', spotifyTitle: 'Crépuscule', last: null }), 'Crépuscule', 'a copy made before: the Spotify name once');
        assert.equal(planName({ kaonaTitle: 'AUBE', spotifyTitle: 'Crépuscule', last: 'AUBE' }), 'Crépuscule', 'renamed at Spotify');
        assert.equal(planName({ kaonaTitle: 'Mon nom', spotifyTitle: 'Crépuscule', last: 'AUBE' }), null, 'his own name kept');
        assert.equal(planName({ kaonaTitle: 'Crépuscule', spotifyTitle: 'Crépuscule', last: 'AUBE' }), null, 'already so');
        assert.equal(planName({ kaonaTitle: 'Mon nom', spotifyTitle: 'Crépuscule', last: 'Crépuscule' }), null, 'nothing new at Spotify');
        const m = mergeMirrors({ a: { m: 5, k: 1, t: 'Old', ta: 10 } }, { a: { m: 3, k: 1, t: 'New', ta: 20 } });
        assert.deepEqual(m.a, { m: 5, k: 1, t: 'New', ta: 20 }, 'the newest name, the newest date');
        assert.deepEqual(mergeMirrors({ a: { m: 5, k: 1, t: 'Old', ta: 10 } }, { a: { m: 6, k: 1 } }).a, { m: 6, k: 1, t: 'Old', ta: 10 }, 'a state without a name keeps the one known');
    });
    await test('Spotify copies: the first pass takes the whole playlist in its order, then only what came in after', () => {
        const current = [
            { id: 'sub:c1:AAA', addedAt: 100 },
            { id: 'sub:c1:BBB', addedAt: 300 },
            { id: 'sub:c1:AAA', addedAt: 400 }, // twice in the playlist: once in the copy
            { id: 'sub:c1:CCC', addedAt: 200 },
        ];
        const first = planMirror({ current, existing: null, mark: null });
        assert.deepEqual(first.add, ['sub:c1:AAA', 'sub:c1:BBB', 'sub:c1:CCC']);
        assert.equal(first.mark, 400);
        // He took BBB out in Kaona and added a SoundCloud song; DDD came on Spotify after.
        const existing = ['sub:c1:AAA', 'sub:c1:CCC', 'sub:c9:soundcloud:tracks:7'];
        const next = planMirror({ current: [...current, { id: 'sub:c1:DDD', addedAt: 500 }], existing, mark: 400 });
        assert.deepEqual(next.add, ['sub:c1:DDD'], 'BBB taken out does not come back, DDD comes in');
        assert.equal(next.mark, 500);
        // Nothing new: nothing added, the mark kept.
        assert.deepEqual(planMirror({ current, existing, mark: 500 }), { add: [], mark: 500 });
    });

    await test('Spotify copies: a copy made on another device is taken as it is, its songs known whatever their prefix', () => {
        const pulled = ['src:abc:AAA', 'src:abc:BBB']; // from the account
        const current = [{ id: 'sub:c1:AAA', addedAt: 10 }, { id: 'sub:c1:BBB', addedAt: 20 }, { id: 'sub:c1:NEW', addedAt: 30 }];
        assert.deepEqual(planMirror({ current, existing: pulled, mark: null }), { add: [], mark: 30 }, 'its state not here yet: nothing added');
        assert.deepEqual(planMirror({ current, existing: pulled, mark: 20 }).add, ['sub:c1:NEW'], 'the state here: the new one only, not AAA nor BBB again');
        assert.deepEqual(planMirror({ current: [{ id: 'sub:c1:AAA', addedAt: 99 }], existing: pulled, mark: 20 }).add, [], 'added again on Spotify, already in the copy: not twice');
    });

    await test('Spotify copies: two devices’ states merge by the newest, « made » stays; the copy’s id is the same everywhere', () => {
        assert.deepEqual(mergeMirrors({ a: { m: 5, k: 1 }, b: { m: 9, k: 1 } }, { a: { m: 7, k: 1 }, c: { m: 1, k: 1 } }), { a: { m: 7, k: 1 }, b: { m: 9, k: 1 }, c: { m: 1, k: 1 } });
        assert.deepEqual(mergeMirrors(null, { x: { m: 3, k: 0 } }), { x: { m: 3, k: 0 } });
        assert.equal(mirrorId('37i9dQZF1DXcBWIGoYBM5M'), 'sp_37i9dQZF1DXcBWIGoYBM5M');
        assert.match(mirrorId('37i9dQZF1DXcBWIGoYBM5M'), /^[A-Za-z0-9_-]{1,64}$/, 'an id the account takes');
        // kaona-api says who the administrator is (isAdmin of GET /v1/auth/me): never a handle or an e-mail.
        assert.equal(isOwner({ isAdmin: () => true, me: () => ({ handle: 'aube' }) }), true);
        assert.equal(isOwner({ isAdmin: () => false, me: () => ({ handle: 'aube', email: 'aube@example.org' }) }), false, 'a handle or an e-mail alone gives nothing');
        assert.equal(isOwner({ isAdmin: () => null, me: () => ({ handle: 'aube' }) }), false, 'not said yet: no');
        assert.equal(isOwner({ me: () => ({ handle: 'aube', email: 'aube@mail.example' }) }), false, 'a client without isAdmin: no');
        assert.equal(isOwner({ isAdmin: () => 'yes' }), false, 'only true');
        assert.equal(isOwner(null), false);
        const library = {
            spotifyServer: { id: 'c1' },
            serverPlaylistsOf: () => [{ id: 'splaylist:c1:A', subId: 'A' }, { id: 'splaylist:c1:B', subId: 'B' }],
            playlists: [{ id: 'sp_A' }, { id: 'p123' }],
        };
        assert.deepEqual([...mirroredIds(library)], ['splaylist:c1:A'], 'only the one with its copy leaves the Spotify folder');
    });
    // ----- 201 songs at Spotify, 189 in Kaona; and Kaona → Spotify -----------------------------

    // A playlist of 201 rows as api.spotify.com gives it, 50 a page (one page without its `next`): 197 songs
    // (one of them twice), a local Spotify file, a podcast's episode, a song taken off the catalogue (no id),
    // an empty row.
    const bigPlaylist = () => {
        const track = (i) => ({ type: 'track', id: 'T' + i, name: 'Chanson ' + i, duration_ms: 180000 + i * 1000, artists: [{ name: 'Artiste ' + i }], album: { name: 'Album ' + i, images: [] }, is_local: false });
        const rows = [];
        for (let i = 0; i < 196; i++) rows.push({ added_at: new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString(), item: track(i) });
        rows.splice(20, 0, { added_at: '2026-02-01T00:00:00Z', item: track(5) }); // T5 twice
        rows.splice(40, 0, { added_at: '2026-02-02T00:00:00Z', item: { type: 'track', id: null, uri: 'spotify:local:Moi:Démo:Maquette:200', name: 'Maquette', artists: [{ name: 'Moi' }], album: { name: 'Démo' }, duration_ms: 200000, is_local: true } });
        rows.splice(80, 0, { added_at: '2026-02-03T00:00:00Z', item: { type: 'episode', id: 'EP1', name: 'Un épisode', show: { name: 'Une émission' }, duration_ms: 3600000 } });
        rows.splice(120, 0, { added_at: '2026-02-04T00:00:00Z', item: { type: 'track', id: null, name: 'Disparue', artists: [{ name: 'Fantôme' }], album: { name: 'Perdu' }, duration_ms: 150000, is_local: false } });
        rows.splice(160, 0, { added_at: '2026-02-05T00:00:00Z', item: null });
        return rows;
    };
    const fakeApi = (rows, { pageSize = 50, dropNextAt = 50, itemsWrites = true } = {}) => {
        const calls = [];
        const json = (status, body) => ({ ok: status < 400, status, headers: { get: () => null }, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
        const fetchImpl = async (url, init = {}) => {
            const u = new URL(url);
            const p = u.pathname.replace(/^\/v1/, '');
            calls.push([init.method || 'GET', p + u.search, init.body ? JSON.parse(init.body) : null]);
            if (p === '/me') return json(200, { id: 'me-id' });
            if (p === '/me/playlists') return json(200, { items: [{ id: 'KY', name: 'Crépuscule', owner: { id: 'me-id' }, items: { total: rows.length }, snapshot_id: 's1' }], next: null, total: 1 });
            if (p === '/playlists/KY/items' && (init.method || 'GET') === 'GET') {
                const offset = Number(u.searchParams.get('offset')) || 0;
                const items = rows.slice(offset, offset + pageSize);
                const more = offset + pageSize < rows.length;
                // Spotify leaving out `next` on a page: the client asks the next offset itself.
                const next = more && offset !== dropNextAt ? `${u.origin}${u.pathname}?offset=${offset + pageSize}&limit=${pageSize}` : null;
                return json(200, { items, next, total: rows.length, offset, limit: pageSize });
            }
            if (p === '/playlists/KY/items' && init.method === 'POST' && itemsWrites) return json(201, { snapshot_id: 's2' });
            if (p === '/playlists/KY/tracks' && init.method === 'POST') return json(201, { snapshot_id: 's2' });
            if (p === '/playlists/KY/items' && init.method === 'PUT') return json(200, { snapshot_id: 's3' });
            if (p === '/playlists/KY/items' && init.method === 'DELETE') return json(200, { snapshot_id: 's4' });
            if (p === '/search') return json(200, { tracks: { items: [] } });
            return json(404, {});
        };
        return { calls, fetchImpl };
    };

    await test('Spotify copies: 201 rows at Spotify, why the copy counts fewer, and the rows kept by name', async () => {
        resetSpotifyPause();
        const rows = bigPlaylist();
        assert.equal(rows.length, 201);
        const api = fakeApi(rows);
        const client = createSpotify({ getToken: async () => ({ accessToken: 'a', apiBase: 'https://spotify.test/v1' }), fetchImpl: api.fetchImpl, pageSize: 50 });
        await client.playlists();
        const full = await client.playlist('KY');
        assert.equal(api.calls.filter(([m, path]) => m === 'GET' && path.startsWith('/playlists/KY/items')).length, 5, 'five pages of 50, the one without `next` followed all the same');
        assert.equal(full.song.length, 197, 'every song row (T5 twice)');
        assert.deepEqual(full.extras.map((x) => x.why), ['local', 'episode', 'unavailable', 'missing']);
        assert.deepEqual(full.extras.map((x) => x.index), [40, 80, 120, 160], 'their place among the rows');
        assert.equal(full.extras[0].title, 'Maquette');
        assert.equal(full.extras[1].artist, 'Une émission');
        const read = client.playlistRows('KY');
        assert.equal(read.rows.length, 201, 'every row, at its Spotify position');
        assert.equal(read.rows[40], null);

        // The copy, made as the mirror makes it: songs once each, the named rows as ghosts, in Spotify's order.
        const tracks = full.song.map((s) => ({ id: 'sub:c1:' + s.id, addedAt: s.addedAt, title: s.title, artist: s.artist, durationMs: s.duration * 1000 }));
        const ghost = (x) => (x.title ? { id: 'named:' + x.title, title: x.title, artist: x.artist, durationMs: x.duration * 1000 } : null);
        const current = interleave(tracks, full.extras, ghost);
        assert.equal(current[40].id, 'named:Maquette', 'the local file at its place');
        const first = planMirror({ current, existing: null, mark: null });
        assert.equal(first.add.length, 199, '196 songs + 3 rows kept by name');
        const e = explainCount({ total: read.total, rows: read.rows, extras: read.extras, copy: first.add.length });
        assert.deepEqual({ ...e }, { total: 201, read: 201, songs: 196, duplicates: 1, local: 1, episode: 1, unavailable: 1, missing: 1, copy: 199, notRead: 0 });
        assert.equal(e.copy + e.duplicates + e.missing, e.total, 'what is left is told: one song twice, one empty row');
        assert.match(explainLine('Crépuscule', e), /^Crépuscule : 201 à Spotify, 199 dans Kaolu \(1 doublon/);

        // His copy as it was (189: lost songs, no named rows), mended: what is missing comes in next to its
        // neighbours, but a song he took out (T7) stays out.
        const lost = new Set(['T3', 'T7', 'T50', 'T51', 'T90', 'T150', 'T195']);
        const existing = tracks.map((x) => x.id).filter((id, i, a) => a.indexOf(id) === i && !lost.has(id.split(':').pop()));
        assert.equal(existing.length, 189);
        const mended = planMirror({ current, existing, mark: Date.UTC(2026, 5, 1), removed: ['T7'], reconcile: true });
        assert.deepEqual(mended.add.filter((id) => !id.startsWith('named:')), ['sub:c1:T3', 'sub:c1:T50', 'sub:c1:T51', 'sub:c1:T90', 'sub:c1:T150', 'sub:c1:T195']);
        assert.equal(mended.add.length, 9, '6 songs lost + 3 named rows; T7 he took out stays out');
        const after = existing.slice();
        for (const b of placeMissing({ existing, current, add: mended.add })) after.splice(b.at === null ? after.length : b.at, 0, ...b.ids);
        assert.equal(after.length, 198);
        assert.equal(after.indexOf('sub:c1:T3'), after.indexOf('sub:c1:T4') - 1, 'T3 back before T4');
        assert.equal(after[after.length - 1], 'sub:c1:T195', 'the last one at the end');
        assert.equal(after.indexOf('named:Maquette'), after.indexOf('sub:c1:T39') - 1, 'the local file kept by name, at its Spotify place');
        // Without the mend, the old rule: only what came after the mark; a song he took out, added again on
        // Spotify later, comes back.
        assert.deepEqual(planMirror({ current, existing, mark: Date.UTC(2026, 5, 1) }).add, []);
        const again = [...current, { id: 'sub:c1:T7', addedAt: Date.UTC(2026, 6, 1) }];
        assert.deepEqual(planMirror({ current: again, existing, mark: Date.UTC(2026, 5, 1), removed: ['T7'] }).add, ['sub:c1:T7']);

        // The client's writes: an add at a place, a move, both on /items (2026), /tracks where it is unknown.
        await client.addToPlaylist('KY', ['N'], { position: 2 });
        await client.reorderPlaylist('KY', { from: 5, before: 0 });
        const writes = api.calls.filter(([m]) => m !== 'GET');
        assert.deepEqual(writes, [
            ['POST', '/playlists/KY/items', { uris: ['spotify:track:N'], position: 2 }],
            ['PUT', '/playlists/KY/items', { range_start: 5, insert_before: 0, range_length: 1 }],
        ]);
        assert.equal(client.playlistRows('KY').rows[3], 'N', 'its rows kept in step (N at 2, then T4 moved before it)');
        assert.equal(client.playlistRows('KY').rows[0], 'T4', 'the moved row first');
        const old = fakeApi(rows, { itemsWrites: false });
        const older = createSpotify({ getToken: async () => ({ accessToken: 'a', apiBase: 'https://spotify.test/v1' }), fetchImpl: old.fetchImpl, pageSize: 50 });
        await older.addToPlaylist('KY', ['N']);
        assert.deepEqual(old.calls.map(([m, path, body]) => [m, path, body]), [['POST', '/playlists/KY/items', { uris: ['spotify:track:N'] }], ['POST', '/playlists/KY/tracks', { uris: ['spotify:track:N'] }]]);
    });

    await test('Spotify copies: where a Kaona song goes at Spotify, and a move', () => {
        const sidOf = (id) => (id.startsWith('sp:') ? id.slice(3) : id === 'jf:x' ? 'X' : null);
        const rows = ['A', null, 'B', 'C'];
        // Dropped between B and C in Kaona: before C at Spotify.
        assert.equal(pushPosition({ kaonaIds: ['sp:A', 'sp:B', 'jf:x', 'sp:C'], index: 2, rows, sidOf }), 3);
        // At the end of the copy: after its previous neighbour's row.
        assert.equal(pushPosition({ kaonaIds: ['sp:A', 'sp:C', 'sc:1', 'jf:x'], index: 3, rows, sidOf }), 4);
        assert.equal(pushPosition({ kaonaIds: ['jf:x'], index: 0, rows, sidOf }), null, 'no neighbour: at the end');
        // C moved before A in Kaona: Spotify's row 3 goes before row 0.
        assert.deepEqual(planMove({ kaonaIds: ['sp:C', 'sp:A', 'sp:B'], index: 0, rows, sidOf }), { from: 3, before: 0 });
        assert.equal(planMove({ kaonaIds: ['sp:A', 'sp:B', 'sp:C'], index: 1, rows, sidOf }), null, 'in place already');
    });

    await test('Spotify copies: a song pushed to Spotify comes back from it as the same song (native and twin)', () => {
        // Native: added in Kaona, then at Spotify (a new added_at): already in the copy.
        const existing = ['sub:c1:A', 'sub:c1:N', 'sub:jf:abc'];
        const current = [{ id: 'sub:c1:A', addedAt: 1 }, { id: 'sub:c1:N', addedAt: 900 }, { id: 'sub:c1:TW', addedAt: 901, title: 'Nuit', artist: 'Lune', durationMs: 200000 }];
        assert.deepEqual(planMirror({ current, existing, mark: 10, twins: { abc: 'TW' } }).add, [], 'its twin known: not added');
        assert.deepEqual(planMirror({ current, existing, mark: 10, twins: { abc: 'TW' }, reconcile: true }).add, [], 'nor when mended');
        // Pushed from another device, its twin not here yet: the copy's Jellyfin song of that name stands for it.
        const others = [{ title: 'Nuit', artist: 'Lune', durationMs: 201000 }];
        assert.deepEqual(planMirror({ current, existing, mark: 10, others, reconcile: true }).add, []);
        assert.deepEqual(planMirror({ current, existing, mark: 10, reconcile: true }).add, ['sub:c1:TW'], 'without it: a new song');
        // The twins and the songs taken out go with the synced state, joined.
        const m = mergeMirrors({ a: { m: 1, k: 1, w: { abc: 'TW' }, x: ['Q'] } }, { a: { m: 2, k: 1, v: 2, w: { def: 'TZ' }, x: ['R', 'Q'] } });
        assert.deepEqual(m.a, { m: 2, k: 1, v: 2, w: { abc: 'TW', def: 'TZ' }, x: ['Q', 'R'] });
        assert.deepEqual(twinQueries({ title: 'Nuit (Remastered 2011)', artist: 'Lune feat. Soleil', isrc: 'FR123' }), ['isrc:FR123', 'track:Nuit artist:lune']);
        assert.equal(pickTwin({ title: 'Nuit', artist: 'Lune', durationMs: 200000 }, [{ id: 'Z', title: 'Nuit', artist: 'Autre', duration: 200 }, { id: 'Y', title: 'Nuit', artist: 'Lune', duration: 199 }]).id, 'Y');
        assert.equal(pickTwin({ title: 'Nuit', artist: 'Lune', durationMs: 200000 }, [{ id: 'Z', title: 'Jour', artist: 'Lune', duration: 200 }]), null);
    });

    await test('Spotify copies: Kaona → Spotify, an add at its place, a twin, none, and Spotify refusing', async () => {
        resetSpotifyPause();
        const settings = new Map();
        const db = { settings: { get: async (k, f = null) => (settings.has(k) ? settings.get(k) : f), set: async (k, v) => { settings.set(k, v); } } };
        const sent = [];
        let refuse = null;
        let rows = ['A', null, 'B', 'C'];
        const client = {
            playlistRows: () => ({ rows: rows.slice(), extras: [], total: rows.length }),
            addToPlaylist: async (pl, ids, o) => { if (refuse) throw refuse; sent.push(['add', pl, ids, o]); rows.splice(o.position ?? rows.length, 0, ...ids); },
            reorderPlaylist: async (pl, mv) => { sent.push(['move', pl, mv]); },
            catalogSearch: async (q) => (q.includes('Nuit') ? [{ id: 'TW', title: 'Nuit', artist: 'Lune', duration: 200 }] : []),
        };
        let copy = ['sub:c1:A', 'sub:c1:B', 'sub:c1:C'];
        const known = { 'sub:jf:abc': { id: 'sub:jf:abc', title: 'Nuit', artist: 'Lune', durationMs: 200000 }, 'sub:sc:7': { id: 'sub:sc:7', title: 'Inconnue', artist: 'Personne', durationMs: 100000 } };
        let mirror = null;
        const library = {
            spotifyServer: { id: 'c1' },
            clientOf: () => client,
            serverPlaylistsOf: () => [{ id: 'splaylist:c1:KY', subId: 'KY', title: 'Crépuscule' }],
            playlistById: (id) => (id === 'sp_KY' ? { id, title: 'Crépuscule' } : null),
            playlistItemIds: async () => copy.slice(),
            playlistTracks: async () => copy.map((id) => known[id] || { id }),
            serverPlaylistTracks: async () => [],
            getTrackSync: (id) => known[id] || null,
            spotifySongId: (id) => (id.startsWith('sub:c1:') ? id.slice(7) : null),
            setPlaylistMirror: (m) => { mirror = m; },
        };
        const toasts = [];
        const m = createSpotifyMirror({ library, kaona: { isAdmin: () => true, me: () => ({ handle: 'aube' }) }, db, toast: (msg) => toasts.push(msg), pushDelay: 5 });
        assert.ok(mirror && typeof mirror.edited === 'function', 'library.js is told of the copy’s changes');
        // A Spotify song dropped between A and B (the drag: an add at the end, then a move): one add, before B.
        copy = ['sub:c1:A', 'sub:c1:N', 'sub:c1:B', 'sub:c1:C'];
        mirror.edited({ id: 'sp_KY', op: 'add', trackIds: ['sub:c1:N'] });
        mirror.edited({ id: 'sp_KY', op: 'move', trackIds: ['sub:c1:N'] });
        await m.flushAll();
        assert.deepEqual(sent, [['add', 'KY', ['N'], { position: 2 }]]);
        // A Jellyfin song: its Spotify twin goes, and is kept for the next read and for its removal.
        sent.length = 0;
        copy.push('sub:jf:abc');
        mirror.edited({ id: 'sp_KY', op: 'add', trackIds: ['sub:jf:abc'] });
        await m.flushAll();
        assert.deepEqual(sent, [['add', 'KY', ['TW'], { position: 5 }]]);
        assert.equal(settings.get(MIRROR_KEY).KY.w.abc, 'TW');
        assert.equal(mirror.spotifyIdOf('sp_KY', 'sub:jf:abc'), 'TW', 'removed in Kaona: its twin goes at Spotify');
        // None at Spotify: kept in Kaona, said once (the « added at Spotify too » toasts before it set aside).
        sent.length = 0;
        toasts.length = 0;
        copy.push('sub:sc:7');
        mirror.edited({ id: 'sp_KY', op: 'add', trackIds: ['sub:sc:7'] });
        await m.flushAll();
        assert.deepEqual(sent, []);
        assert.equal(toasts.length, 1);
        assert.match(toasts[0], /Inconnue/);
        mirror.edited({ id: 'sp_KY', op: 'add', trackIds: ['sub:sc:7'] });
        await m.flushAll();
        assert.equal(toasts.length, 1, 'once');
        // Spotify refuses (not his playlist, or the link without playlist-modify): a word, the copy untouched.
        copy.push('sub:c1:Q');
        refuse = Object.assign(new Error('403'), { status: 403 });
        mirror.edited({ id: 'sp_KY', op: 'add', trackIds: ['sub:c1:Q'] });
        await m.flushAll();
        assert.equal(toasts.length, 2);
        assert.match(toasts[1], /Crépuscule/);
        assert.ok(copy.includes('sub:c1:Q'));
        // Taken out in Kaona: kept as « taken out », never back from Spotify.
        mirror.edited({ id: 'sp_KY', op: 'remove', trackIds: ['sub:c1:B'], spotifyIds: ['B'] });
        await m.flushAll();
        await new Promise((r) => setTimeout(r, 10));
        assert.deepEqual(settings.get(MIRROR_KEY).KY.x, ['B']);
        // Another playlist than a copy: nothing.
        mirror.edited({ id: 'p123', op: 'add', trackIds: ['sub:c1:Z'] });
        await m.flushAll();
        assert.equal(sent.length, 0);
    });
    await test('Spotify copies: library.js tells the mirror of a copy’s adds, moves and removals, not of its own pulls', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:mirror-hooks' });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: async () => ({ ok: false, status: 404, text: async () => '' }) };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const told = [];
        library.setPlaylistMirror({ edited: (e) => told.push([e.op, ...e.trackIds]), spotifyIdOf: () => null });
        await library.createPlaylistWithId('sp_KY', 'Crépuscule');
        await library.addToPlaylist('sp_KY', ['a', 'b', 'c'], { quiet: true });
        assert.deepEqual(told, [], 'the mirror’s own adds (from Spotify) are not sent back');
        const r = await library.addToPlaylist('sp_KY', ['x', 'a'], { at: 1 });
        assert.equal(r.added, 1);
        assert.deepEqual(await library.playlistItemIds('sp_KY'), ['a', 'x', 'b', 'c'], 'at its place');
        await library.movePlaylistItem('sp_KY', 1, 3);
        await library.removeFromPlaylist('sp_KY', 0);
        assert.deepEqual(told, [['add', 'x'], ['move', 'x'], ['remove', 'a']]);
        const own = await library.createPlaylist('À moi');
        await library.addToPlaylist(own.id, ['a']);
        assert.equal(told.length, 3, 'a playlist of his own, not a copy: nothing told');
        assert.equal(library.spotifySongId('sub:nowhere:x'), null, 'no Spotify linked: no Spotify id');
    });
    await test('Spotify copies: a pass mends his copy (lost songs, named rows) at their places, quietly, once per change', async () => {
        resetSpotifyPause();
        const settings = new Map([[MIRROR_KEY, { KY: { m: 5000, k: 1, t: 'Crépuscule', ta: 1, x: ['L2'] } }], ['spotify:mirrorSnaps', { KY: 's1' }]]);
        const db = { settings: { get: async (k, f = null) => (settings.has(k) ? settings.get(k) : f), set: async (k, v) => { settings.set(k, v); } } };
        const sTrack = (id, at) => ({ id: 'sub:c1:' + id, addedAt: at, title: 'T ' + id, artist: 'A', durationMs: 1000 });
        const spotifySongs = [sTrack('S1', 1), sTrack('L1', 2), sTrack('S2', 3), sTrack('L2', 4), sTrack('S3', 5)];
        const client = { playlistRows: () => ({ rows: ['S1', 'L1', null, 'S2', 'L2', 'S3'], extras: [{ why: 'local', title: 'Maquette', artist: 'Moi', duration: 200, index: 2, after: 2 }], total: 6 }) };
        let copy = ['sub:c1:S1', 'sub:c1:S2', 'sub:sc:9', 'sub:c1:S3'];
        const adds = [];
        const library = {
            spotifyServer: { id: 'c1' },
            clientOf: () => client,
            serverPlaylistsOf: () => [{ id: 'splaylist:c1:KY', subId: 'KY', title: 'Crépuscule', snapshot: 's1' }],
            syncPlaylists: async () => {},
            playlistById: (id) => (id === 'sp_KY' ? { id, title: 'Crépuscule' } : null),
            playlistItemIds: async () => copy.slice(),
            playlistTracks: async () => copy.map((id) => ({ id, title: id === 'sub:sc:9' ? 'Autre' : 'T ' + id.split(':').pop(), artist: 'A' })),
            serverPlaylistTracks: async () => spotifySongs,
            namedTrack: (x) => ({ id: 'named:' + x.title, title: x.title, artist: x.artist }),
            addToPlaylist: async (id, ids, o) => { adds.push([ids, o]); copy.splice(o.at ?? copy.length, 0, ...ids); return { added: ids.length }; },
            spotifySongId: (id) => (id.startsWith('sub:c1:') ? id.slice(7) : null),
            getTrackSync: () => null,
        };
        const lines = [];
        const m = createSpotifyMirror({ library, kaona: { isAdmin: () => true, me: () => ({ handle: 'aube' }) }, db, wait: async () => {}, log: (l) => lines.push(l) });
        const r = await m.run();
        assert.equal(r.added, 2, 'L1 lost comes back, the local file by name; L2 he took out does not');
        assert.deepEqual(copy, ['sub:c1:S1', 'sub:c1:L1', 'named:Maquette', 'sub:c1:S2', 'sub:sc:9', 'sub:c1:S3']);
        assert.ok(adds.every(([, o]) => o.quiet === true), 'never sent back to Spotify');
        assert.equal(settings.get(MIRROR_KEY).KY.v, 2);
        assert.deepEqual(settings.get(MIRROR_KEY).KY.x, ['L2'], 'its removals kept');
        assert.ok(lines.some((l) => /^Crépuscule : 6 à Spotify, 6 dans Kaolu/.test(l)), lines.join('\n'));
        // What the copy still misses, kept on the device for its page: L2, taken out by him.
        const gaps = await readGaps(db, 'sp_KY');
        assert.deepEqual(gaps.items.map((x) => [x.key, x.why, x.prev]), [['L2', 'removed', 'sub:c1:S2']]);
        assert.equal(gaps.total, 6);
        // Unchanged at Spotify (same snapshot), mended already: not read again.
        adds.length = 0;
        await m.run();
        assert.equal(adds.length, 0);
        // Put back from the page: after S2, quietly; then nothing misses.
        const back = await restoreMissing({ library, db, playlistId: 'sp_KY', item: gaps.items[0] });
        assert.equal(back, true);
        assert.deepEqual(copy.slice(3, 5), ['sub:c1:S2', 'sub:c1:L2']);
        assert.equal(adds.at(-1)[1].quiet, true);
        assert.equal(gapsNow(gaps, copy), null);
    });
    await test('Spotify copies: the songs a copy misses, and why (« X titres manquants »)', () => {
        const tr = (id, title) => ({ id: 'sub:c1:' + id, title, artist: 'A', cover: 'http://c/' + id });
        const tracks = [tr('S1', 'Un'), tr('S2', 'Deux'), tr('S1', 'Un'), tr('S3', 'Trois'), tr('S4', 'Quatre'), tr('S5', 'Cinq')];
        const read = {
            rows: ['S1', 'S2', null, 'S1', null, 'S3', 'S4', null, 'S5'],
            extras: [
                { why: 'local', title: 'Maquette', artist: 'Moi', index: 2, after: 2 },
                { why: 'episode', title: 'Épisode', artist: 'Show', uri: 'spotify:episode:EP1', index: 4, after: 3 },
                { why: 'missing', title: '', artist: '', index: 7, after: 5 },
            ],
            total: 11,
        };
        const copy = [
            { id: 'sub:c1:S1', title: 'Un', artist: 'A' },
            { id: 'named:Maquette', title: 'Maquette', artist: 'Moi' },
            { id: 'sub:jf:x', title: 'Trois', artist: 'A' }, // S3 as a Jellyfin song, by name
            { id: 'sub:sc:7', title: 'Autre', artist: 'B' }, // S4's twin
        ];
        const g = missingSongs({ tracks, read, copy, twins: { 7: 'S4' }, removed: ['S5'], ghost: (x) => ({ id: 'named:' + x.title }) });
        assert.deepEqual(g.items.map((x) => [x.key, x.why]), [['S2', 'notAdded'], ['row4', 'episode'], ['row7', 'missing'], ['S5', 'removed']]);
        assert.equal(g.duplicates, 1, 'S1 twice at Spotify: not missing');
        assert.equal(g.notRead, 2);
        assert.equal(g.items[0].prev, 'sub:c1:S1');
        assert.equal(g.items[0].url, 'https://open.spotify.com/track/S2');
        assert.equal(g.items[1].url, 'https://open.spotify.com/episode/EP1');
        assert.equal(g.items[2].url, '');
        assert.equal(g.items[0].cover, 'http://c/S2');
        const now = gapsNow(g, [...copy.map((x) => x.id), 'sub:c1:S2']);
        assert.equal(now.n, 3 + 2, 'S2 added since: left out; the rows not read counted');
        assert.equal(gapsNow({ items: [], notRead: 0 }, []), null);
        assert.equal(GAPS_KEY, 'spotify:mirrorGaps');
    });

    // ----- 20 Nov.: what he changes on Spotify itself, in Kaona at once (spotify-watch.js) -----------------

    await test('Spotify watch: the first page of his likes tells a like, an unlike, a like again; the counts, a change further down', () => {
        const known = Array.from({ length: 120 }, (_, i) => 'K' + i);
        assert.deepEqual(planLikedHead({ known, knownTotal: 120, head: known.slice(0, 50), total: 120 }), { added: [], removed: [], moved: [], deep: false }, 'nothing changed');
        assert.deepEqual(planLikedHead({ known, knownTotal: 120, head: ['N', ...known.slice(0, 49)], total: 121 }), { added: ['N'], removed: [], moved: [], deep: false }, 'liked on Spotify');
        const noK5 = known.filter((x) => x !== 'K5');
        assert.deepEqual(planLikedHead({ known, knownTotal: 120, head: noK5.slice(0, 50), total: 119 }), { added: [], removed: ['K5'], moved: [], deep: false }, 'unliked on Spotify');
        // Liked at the same second: K49 and K50 swapped at the page's edge. The count says none left.
        assert.deepEqual(planLikedHead({ known, knownTotal: 120, head: [...known.slice(0, 49), 'K50'], total: 120 }), { added: [], removed: [], moved: [], deep: false }, 'not gone');
        assert.deepEqual(planLikedHead({ known, knownTotal: 120, head: ['K100', ...known.slice(0, 49)], total: 120 }), { added: [], removed: [], moved: ['K100'], deep: false }, 'liked again: from far down to the top, nothing taken for gone');
        assert.equal(planLikedHead({ known, knownTotal: 120, head: known.slice(0, 50), total: 119 }).deep, true, 'unliked far down: the count tells it');
        assert.deepEqual(planLikedHead({ known: ['A', 'B', 'C'], knownTotal: 3, head: ['A', 'C'], total: 2, complete: true }).removed, ['B'], 'a short list read whole');
        assert.equal(planLikedHead({ known, knownTotal: 120, head: known.slice(30, 80), total: 90 }).deep, true, 'many gone at once: read it all');
    });

    await test('Spotify watch: his playlists changed at Spotify (made, renamed, changed, deleted), from their first page', () => {
        const pl = (id, name, snap, n = 3) => ({ id, name, snapshot_id: snap, items: { total: n }, owner: { id: 'me' } });
        const known = [pl('A', 'Matin', 's1'), pl('B', 'Soir', 's1')];
        assert.equal(playlistsDiffer({ known, knownTotal: 2, page: [pl('A', 'Matin', 's1'), pl('B', 'Soir', 's1')], total: 2 }), false, 'nothing new');
        assert.equal(playlistsDiffer({ known, knownTotal: 2, page: [pl('C', 'Neuve', 's1'), ...known], total: 3 }), true, 'made on Spotify');
        assert.equal(playlistsDiffer({ known, knownTotal: 2, page: [pl('A', 'Aube', 's2'), known[1]], total: 2 }), true, 'renamed');
        assert.equal(playlistsDiffer({ known, knownTotal: 2, page: [pl('A', 'Matin', 's9', 4), known[1]], total: 2 }), true, 'a song added');
        assert.equal(playlistsDiffer({ known, knownTotal: 2, page: [known[1]], total: 1 }), true, 'deleted');
        assert.equal(playlistsDiffer({ known, knownTotal: 2, page: [known[1], known[0]], total: 2 }), true, 'moved, the whole list on the page');
        const many = Array.from({ length: 80 }, (_, i) => pl('P' + i, 'Liste ' + i, 's1'));
        assert.equal(playlistsDiffer({ known: many, knownTotal: 80, page: many.slice(0, 50), total: 80 }), false);
        assert.equal(playlistsDiffer({ known: many, knownTotal: 80, page: many.slice(0, 50), total: 79 }), true, 'one deleted past the page: the count');
    });

    // His Spotify account as api.spotify.com gives it, changed between two looks: 120 likes (newest first)
    // and his playlists.
    const liveSpotify = () => {
        const track = (id) => ({ type: 'track', id, name: 'Chanson ' + id, duration_ms: 200000, artists: [{ name: 'Artiste ' + id }], album: { name: 'Album ' + id, images: [] }, is_local: false });
        const sp = {
            calls: [],
            likes: Array.from({ length: 120 }, (_, i) => ({ added_at: new Date(Date.UTC(2026, 9, 1) - i * 60000).toISOString(), track: track('K' + i) })),
            lists: [{ id: 'A', name: 'Matin', snapshot_id: 's1', owner: { id: 'me-id' }, items: { total: 2 } }],
            status429: false,
        };
        sp.like = (id) => sp.likes.unshift({ added_at: new Date().toISOString(), track: track(id) });
        sp.unlike = (id) => { sp.likes = sp.likes.filter((r) => r.track.id !== id); };
        const json = (status, body, headers = {}) => ({ ok: status < 400, status, headers: { get: (k) => headers[k] ?? null }, text: async () => JSON.stringify(body) });
        sp.fetchImpl = async (url, init = {}) => {
            const u = new URL(url);
            const p = u.pathname.replace(/^\/v1/, '');
            sp.calls.push((init.method || 'GET') + ' ' + p + u.search);
            if (sp.status429) return json(429, {}, { 'Retry-After': '60' });
            const paged = (list) => {
                const offset = Number(u.searchParams.get('offset')) || 0;
                const limit = Number(u.searchParams.get('limit')) || 20;
                const items = list.slice(offset, offset + limit);
                return json(200, { items, total: list.length + (sp.extraTotal || 0), next: offset + limit < list.length ? `${u.origin}${u.pathname}?offset=${offset + limit}&limit=${limit}` : null });
            };
            if (p === '/me') return json(200, { id: 'me-id', display_name: 'Noé' });
            if (p === '/me/tracks') return paged(sp.likes);
            if (p === '/me/playlists') return paged(sp.lists);
            if (p === '/me/library') return json(200, {});
            const items = p.match(/^\/playlists\/([^/]+)\/items$/);
            if (items) return paged((sp.items && sp.items[decodeURIComponent(items[1])]) || []);
            if (p.startsWith('/tracks/')) return json(200, track(p.split('/').pop()));
            return json(404, {});
        };
        return sp;
    };

    await test('Spotify watch: the client reads one page of his likes, the whole list only when the counts say so', async () => {
        resetSpotifyPause();
        const sp = liveSpotify();
        const client = createSpotify({ getToken: async () => ({ accessToken: 'a', apiBase: 'https://spotify.test/v1' }), fetchImpl: sp.fetchImpl, pageSize: 50 });
        assert.equal(await client.checkLiked(), null, 'nothing read yet: nothing to compare');
        await client.playlists();
        assert.equal(client.likedIds().length, 120);
        const likesCalls = () => sp.calls.filter((c) => c.startsWith('GET /me/tracks')).length;
        let n = likesCalls();
        assert.deepEqual(await client.checkLiked(), { added: [], removed: [], deep: false });
        assert.equal(likesCalls() - n, 1, 'one request');
        sp.like('NEW');
        sp.unlike('K3');
        n = likesCalls();
        const r = await client.checkLiked();
        assert.equal(likesCalls() - n, 1, 'still one request');
        assert.deepEqual(r.added.map((x) => x.id), ['NEW']);
        assert.ok(r.added[0].likedAt > Date.UTC(2026, 9, 2), 'when he liked it');
        assert.deepEqual(r.removed, ['K3']);
        assert.equal(client.likedIds()[0], 'NEW');
        assert.ok(!client.likedIds().includes('K3'));
        // Unliked far down: the whole list again, once.
        sp.unlike('K110');
        n = likesCalls();
        assert.deepEqual(await client.checkLiked(), { added: [], removed: [], deep: false }, 'read whole less than 5 min ago: not again yet');
        assert.equal(likesCalls() - n, 1);
        n = likesCalls();
        const deep = await client.checkLiked({ deepEvery: 0 });
        assert.deepEqual(deep.removed, ['K110']);
        assert.equal(deep.deep, true);
        assert.equal(likesCalls() - n, 1 + 3, 'the page, then the 3 pages of the list');
        assert.deepEqual(await client.checkLiked(), { added: [], removed: [], deep: false }, 'then quiet again');
        // Liked in Kaona (sent to Spotify), Spotify slow to list it: not taken for « unliked on Spotify ».
        await client.song('K3');
        await client.star('K3');
        const slow = await client.checkLiked();
        assert.deepEqual(slow.removed, [], 'liked here a moment ago');
        assert.equal(client.likedIds()[0], 'K3');
        sp.like('K3');
        n = likesCalls();
        assert.deepEqual(await client.checkLiked(), { added: [], removed: [], deep: false }, 'listed by Spotify now: nothing to say');
        assert.equal(likesCalls() - n, 1, 'no whole read');
        // His playlists: one request when nothing changed; a new one read once.
        const listCalls = () => sp.calls.filter((c) => c.startsWith('GET /me/playlists')).length;
        n = listCalls();
        assert.equal(await client.checkPlaylists(), false);
        assert.equal(listCalls() - n, 1);
        sp.lists.unshift({ id: 'B', name: 'Neuve', snapshot_id: 'x1', owner: { id: 'me-id' }, items: { total: 0 } });
        assert.equal(await client.checkPlaylists(), true);
        n = listCalls();
        const lists = await client.playlists({ reuse: true });
        assert.equal(listCalls() - n, 0, 'the list just read, not asked again');
        assert.deepEqual(lists.map((p) => p.name), ['Titres likés', 'Neuve', 'Matin']);
        // Spotify's pause (429, Retry-After): nothing asked until its time.
        sp.status429 = true;
        await assert.rejects(client.checkLiked(), (e) => e.status === 429);
        sp.status429 = false;
        n = sp.calls.length;
        await assert.rejects(client.checkPlaylists(), (e) => e.status === 429);
        assert.equal(sp.calls.length, n, 'paused: no request');
        resetSpotifyPause();
        // Spotify's count is not the rows it gives (a row it hides): compared with its count, never in a loop.
        const odd = liveSpotify();
        odd.extraTotal = 1;
        const c2 = createSpotify({ getToken: async () => ({ accessToken: 'a', apiBase: 'https://spotify.test/v1' }), fetchImpl: odd.fetchImpl, pageSize: 50 });
        await c2.playlists();
        n = odd.calls.length;
        assert.deepEqual(await c2.checkLiked({ deepEvery: 0 }), { added: [], removed: [], deep: false });
        assert.equal(await c2.checkPlaylists(), false);
        assert.equal(await c2.checkPlaylists({ deep: true }), false);
        assert.equal(odd.calls.length - n, 4, 'one request each (the whole list: its page, then the one its count asks for)');
    });

    await test('Spotify watch: a like or an unlike on Spotify, and a playlist made or deleted there, in Kaona at once', async () => {
        resetSpotifyPause();
        const sp = liveSpotify();
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:spotify-watch' });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const synced = [];
        Object.assign(kaona, {
            spotifyStatus: async () => ({ configured: true, linked: true, user: { id: 'me-id', username: 'Noé' }, pending: false, error: null }),
            spotifyToken: async () => ({ accessToken: 'a', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }),
            syncLike: async (id, liked) => { synced.push([id, liked]); },
        });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: sp.fetchImpl };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const server = await library.addService('spotify');
        for (let i = 0; i < 100 && !library.playlistGroups().length; i++) await new Promise((r) => setTimeout(r, 10));
        const sid = (x) => `sub:${server.id}:${x}`;
        const likedList = library.playlistGroups()[0].playlists[0];
        await library.serverPlaylistTracks(likedList.id);
        assert.equal(library.isLiked(sid('K0')), true);
        // A heart given in Kaona long ago on K7 (Kaona's own and the account's), unliked on Spotify now.
        await db.likes.set(sid('K7'), true, Date.now() - 3600e3);
        const told = [];
        library.onChange((what) => told.push(what));
        sp.like('NEW');
        sp.unlike('K7');
        sp.unlike('K2');
        const calls0 = sp.calls.length;
        const r = await library.refreshSpotifyLikes();
        assert.equal(sp.calls.length - calls0, 1, 'one request: ' + sp.calls.slice(calls0).join(', '));
        assert.deepEqual(r, { added: 1, removed: 2 });
        assert.equal(library.isLiked(sid('NEW')), true, 'liked on Spotify: a heart in Kaona');
        assert.equal(library.isLiked(sid('K2')), false, 'unliked on Spotify: off in Kaona');
        assert.equal(library.isLiked(sid('K7')), false);
        assert.ok(!(await db.likes.list()).some((l) => l.trackId === sid('K7')), 'Kaona’s own heart off too');
        assert.deepEqual(synced, [[sid('K7'), false]], 'and the account’s; nothing sent back to Spotify');
        assert.ok(!sp.calls.slice(calls0).some((c) => c.includes('/me/library')));
        const all = await library.likedEverywhere();
        assert.equal(all[0].id, sid('NEW'), 'first in « Titres likés »');
        assert.ok(!all.some((x) => x.id === sid('K2')));
        assert.ok(told.includes('likes'), 'the open page is drawn again');
        assert.equal(library.playlistGroups()[0].playlists[0].count, 119, 'the folder’s count');
        // Unliked in Kaona, Spotify still listing it a moment: not liked again in Kaona.
        library.toggleLike(sid('K0'));
        assert.equal(library.isLiked(sid('K0')), false);
        await library.refreshSpotifyLikes();
        assert.equal(library.isLiked(sid('K0')), false, 'Spotify late: Kaona’s unlike stands');
        // A playlist made on Spotify, then one deleted there: the sidebar follows.
        sp.lists.unshift({ id: 'B', name: 'Neuve', snapshot_id: 'x1', owner: { id: 'me-id' }, items: { total: 0 } });
        assert.equal(await library.refreshSpotifyPlaylists(), true);
        assert.deepEqual(library.playlistGroups()[0].playlists.map((p) => p.title), ['Titres likés', 'Neuve', 'Matin']);
        told.length = 0;
        assert.equal(await library.refreshSpotifyPlaylists(), false, 'nothing new');
        assert.ok(!told.includes('playlists'), 'nothing told');
        sp.lists = sp.lists.filter((p) => p.id !== 'A');
        assert.equal(await library.refreshSpotifyPlaylists(), true);
        assert.deepEqual(library.playlistGroups()[0].playlists.map((p) => p.title), ['Titres likés', 'Neuve'], 'deleted on Spotify: gone');
    });

    await test('Spotify watch: in front at once, then likes every 5 min, playlists every 10 min, the whole list every hour (11 Dec.: Spotify\'s quota); never hidden nor paused; a pass when the playlists changed', async () => {
        resetSpotifyPause();
        let clock = 1000;
        let shown = true;
        const asked = [];
        let listsChanged = false;
        const library = {
            spotifyServer: { id: 'c1' },
            refreshSpotifyLikes: async () => { asked.push('likes'); return { added: 0, removed: 0 }; },
            refreshSpotifyPlaylists: async ({ deep }) => { asked.push(deep ? 'lists-deep' : 'lists'); return listsChanged; },
        };
        let passes = 0;
        const w = createSpotifyWatch({ library, now: () => clock, visible: () => shown, onPlaylists: () => { passes++; }, idleAfter: Infinity });
        await w.check();
        assert.deepEqual(asked, [], 'just started: the start read them');
        clock += 60000;
        await w.check({ front: true });
        assert.deepEqual(asked, [], 'in front a minute after the start: not yet (2 min apart)');
        clock += 61000;
        await w.check({ front: true });
        assert.deepEqual(asked, ['likes', 'lists'], 'in front: at once');
        await w.check({ front: true });
        clock += 90000;
        await w.check({ front: true });
        assert.equal(asked.length, 2, 'not twice in 2 min (focus and visibilitychange together, back and forth)');
        clock += 2 * 60000;
        await w.check();
        assert.equal(asked.length, 2, 'nothing before 5 min');
        clock += 100000;
        await w.check();
        assert.deepEqual(asked.slice(2), ['likes'], 'likes every 5 min');
        clock += 5 * 60000;
        await w.check();
        assert.deepEqual(asked.slice(3), ['likes', 'lists'], 'playlists every 10 min (their first page)');
        shown = false;
        clock += 10 * 60000;
        await w.check();
        assert.equal(asked.length, 5, 'hidden: nothing asked');
        shown = true;
        listsChanged = true;
        clock += 40 * 60000;
        await w.check();
        assert.deepEqual(asked.slice(5), ['likes', 'lists-deep'], 'the whole list every hour');
        assert.equal(passes, 1, 'a changed list starts one pass');
        listsChanged = false;
        // An hour at the window, nothing else: 12 looks at the likes, 6 at the playlists (one of them whole).
        const hour = asked.length;
        for (let i = 0; i < 60 * 12; i++) { clock += 5000; await w.check(); }
        assert.equal(asked.slice(hour).filter((x) => x === 'likes').length, 12);
        assert.equal(asked.slice(hour).filter((x) => x.startsWith('lists')).length, 6);
        assert.equal(asked.slice(hour).filter((x) => x === 'lists-deep').length, 1);
        // Spotify's pause (a 429 elsewhere): nothing.
        const sp = liveSpotify();
        sp.status429 = true;
        const client = createSpotify({ getToken: async () => ({ accessToken: 'a', apiBase: 'https://spotify.test/v1' }), fetchImpl: sp.fetchImpl });
        await client.ping().catch(() => {});
        clock += 120000;
        await w.check({ front: true });
        assert.equal(asked.length, hour + 18, 'paused: nothing asked');
        resetSpotifyPause();
    });

    await test('Spotify watch: nobody at the window for ten minutes, one look an hour; back, a look at once; one list closed, the other still read', async () => {
        resetSpotifyPause();
        let clock = 1000;
        const asked = [];
        const library = {
            spotifyServer: { id: 'c1' },
            refreshSpotifyLikes: async () => { asked.push('likes'); return { added: 0, removed: 0 }; },
            refreshSpotifyPlaylists: async ({ deep }) => { asked.push(deep ? 'lists-deep' : 'lists'); return false; },
        };
        let use = null;
        const w = createSpotifyWatch({ library, now: () => clock, visible: () => true, fast: () => true, listen: () => () => {}, listenUse: (f) => { use = f; return () => { use = null; }; } });
        w.start();
        for (let i = 0; i < 10 * 12; i++) { clock += 5000; await w.check(); }
        const night = asked.length;
        for (let i = 0; i < 8 * 60 * 12; i++) { clock += 5000; await w.check(); }
        const asleep = asked.slice(night);
        assert.ok(asleep.filter((x) => x === 'likes').length <= 8, '« Titres likés » open or not: once an hour');
        assert.ok(asleep.filter((x) => x !== 'likes').length <= 8);
        assert.ok(!asleep.includes('lists-deep'), 'never the whole list with nobody there');
        const back = asked.length;
        clock += 10 * 60000;
        use();
        await w.check();
        assert.ok(asked.slice(back).includes('likes'), 'a click after a while: read at once');
        const there = asked.length;
        clock += 30000;
        use();
        await w.check();
        assert.equal(asked.length, there, 'the next clicks ask nothing more');
        // The playlists' quota used up: his likes still read.
        pauseSpotify(3600000, 'playlists');
        clock += 11 * 60000;
        use();
        await w.check();
        assert.deepEqual(asked.slice(there), ['likes']);
        pauseSpotify(3600000, 'library');
        clock += 11 * 60000;
        use();
        await w.check();
        assert.equal(asked.length, there + 1, 'both closed: nothing');
        w.stop();
        assert.equal(use, null, 'stopped: not listening any more');
        resetSpotifyPause();
    });

    await test('Spotify quota: only the group refused is closed, everything on a rate limit; written in the journal without ids; kept, an older pause read', async () => {
        const ID = 'A1b2C3d4E5f6G7h8I9j0K1';
        const lines = [];
        const hadWindow = globalThis.window;
        const hadStorage = globalThis.localStorage;
        let answer = null;
        const asked = [];
        const client = createSpotify({ getToken: async () => ({ accessToken: 'a', apiBase: 'https://spotify.test/v1' }), fetchImpl: async (href) => {
            const path = new URL(href).pathname.replace('/v1', '');
            asked.push(path);
            const refused = answer ? answer(path) : null;
            if (refused !== null) return { ok: false, status: 429, headers: { get: (k) => (k === 'Retry-After' ? '7200' : null) }, text: async () => refused };
            return { ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify({ items: [], total: 0, id: 'me-id', devices: [], tracks: { items: [] } }) };
        } });
        const quota = JSON.stringify({ error: { status: 429, message: 'Quota exceeded', reason: 'QUOTA_EXCEEDED' } });
        try {
            globalThis.localStorage = memoryStorage();
            globalThis.window = { kaona: { log: (m) => lines.push(m) } };
            assert.deepEqual(['/me/player/play', '/me/playlists', `/playlists/${ID}/items`, '/me/tracks', '/me/library', '/search', `/artists/${ID}/albums`, '/me', 'https://api.spotify.com/v1/me/playlists?offset=50'].map(spotifyGroupOf),
                ['player', 'playlists', 'playlists', 'library', 'library', 'search', 'catalog', 'account', 'playlists']);
            answer = (p) => (p.startsWith('/playlists/') ? quota : null);
            await assert.rejects(client.addToPlaylist(ID, [ID]), (e) => e.quota === true && e.status === 429);
            assert.equal(spotifyBlocked('playlists'), true);
            assert.equal(spotifyBlocked('player'), false);
            assert.equal(spotifyBlocked(), false, 'not everything');
            assert.equal(lines.length, 1);
            assert.match(lines[0], /429 sur \/playlists\/\{id\}\/items \(QUOTA_EXCEEDED\), en pause : playlists/);
            assert.ok(!lines[0].includes(ID), 'no id');
            const n = asked.length;
            await assert.rejects(client.addToPlaylist(ID, [ID]), (e) => e.quota === true);
            assert.equal(asked.length, n, 'the group closed: not asked');
            await client.play({ deviceId: 'd', uris: [`spotify:track:${ID}`] });
            assert.equal(asked.at(-1), '/me/player/play', 'a song still starts');
            // Kept for the next start, each group with its own time.
            pauseSpotify(3600000, 'search');
            const kept = JSON.parse(globalThis.localStorage.getItem('kaona:spotify-pause'));
            assert.deepEqual(Object.keys(kept).sort(), ['playlists', 'search']);
            assert.ok(spotifyPausedUntil('search') < spotifyPausedUntil('playlists'));
            // No reason given (too many at once), or no body: everything waits.
            for (const body of [JSON.stringify({ error: { status: 429, message: 'API rate limit exceeded' } }), '']) {
                resetSpotifyPause();
                answer = () => body;
                await assert.rejects(client.devices(), (e) => e.quota === true);
                assert.equal(spotifyBlocked(), true);
                assert.equal(spotifyBlocked('playlists'), true);
            }
            // A pause written by an older version (a bare time): everything.
            globalThis.localStorage.setItem('kaona:spotify-pause', String(Date.now() + 60000));
            assert.equal(spotifyBlocked('player'), true);
            globalThis.localStorage.setItem('kaona:spotify-pause', 'illisible');
            assert.equal(spotifyBlocked('player'), false);
        } finally {
            resetSpotifyPause();
            if (hadWindow === undefined) delete globalThis.window; else globalThis.window = hadWindow;
            if (hadStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = hadStorage;
        }
    });

    await test('Spotify watch (21 Nov., 11 Dec.): « Titres likés » open, its likes every minute; the shell’s focus heard; a request that hangs does not stop it', async () => {
        resetSpotifyPause();
        let clock = 1000;
        let open = false;
        const asked = [];
        let hang = null;
        const library = {
            spotifyServer: { id: 'c1' },
            refreshSpotifyLikes: () => { asked.push('likes'); return hang || Promise.resolve({ added: 0, removed: 0 }); },
            refreshSpotifyPlaylists: async () => false,
        };
        let front = null;
        let unheard = 0;
        const listen = (f) => { front = f; return () => { unheard++; front = null; }; };
        const w = createSpotifyWatch({ library, now: () => clock, visible: () => true, fast: () => open, listen });
        w.start();
        assert.equal(typeof front, 'function', 'started: listening for « in front again »');
        clock += 61000;
        await w.check();
        assert.deepEqual(asked, [], 'another page: not before 5 min');
        open = true;
        await w.check();
        assert.deepEqual(asked, ['likes'], '« Titres likés » open: every minute');
        clock += 30000;
        await w.check();
        assert.equal(asked.length, 1, 'not every 20 s any more');
        clock += 31000;
        await w.check();
        assert.equal(asked.length, 2);
        clock += 2 * 60000;
        front();
        await w.check({ front: false });
        assert.equal(asked.length, 3, 'the shell’s focus (or the frame shown again)');
        // Spotify never answers: a minute later another look all the same.
        hang = new Promise(() => {});
        clock += 61000;
        w.check();
        clock += 30000;
        w.check();
        assert.equal(asked.length, 4, 'one under way: not twice');
        clock += 31000;
        hang = null;
        await w.check();
        assert.equal(asked.length, 5, 'stuck for a minute: asked again');
        w.stop();
        assert.equal(unheard, 1, 'stopped: not listening any more');
    });

    await test('Spotify likes (21 Nov.): « Titres likés » already new when told; a playlist changed on Spotify read again', async () => {
        resetSpotifyPause();
        const sp = liveSpotify();
        sp.items = { A: [] };
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:spotify-watch-2' });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        Object.assign(kaona, {
            spotifyStatus: async () => ({ configured: true, linked: true, user: { id: 'me-id', username: 'Noé' }, pending: false, error: null }),
            spotifyToken: async () => ({ accessToken: 'a', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }),
            syncLike: async () => {},
        });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: sp.fetchImpl };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const server = await library.addService('spotify');
        for (let i = 0; i < 100 && !library.playlistGroups().length; i++) await new Promise((r) => setTimeout(r, 10));
        const sid = (x) => `sub:${server.id}:${x}`;
        const likedList = library.playlistGroups()[0].playlists[0];
        await library.serverPlaylistTracks(likedList.id);
        await library.likedEverywhere();
        // What the page drawn again on 'likes' gets (views.js viewKaonaPlaylist): the new song, even with a
        // « Titres likés » being made from the list before at that moment.
        let atLikes = null;
        library.onChange((what) => { if (what === 'likes' && atLikes === null) atLikes = (library.likedEverywhereKept() || []).map((x) => x.id); });
        sp.like('FRESH');
        library.likedEverywhere({ fresh: true }).catch(() => {});
        await library.refreshSpotifyLikes();
        assert.ok(atLikes && atLikes[0] === sid('FRESH'), 'first in « Titres likés » when the page is told: ' + (atLikes || []).slice(0, 3).join(', '));
        // His playlist « Matin » open, a song added to it on Spotify: its songs read again.
        const matin = library.playlistGroups()[0].playlists.find((p) => p.title === 'Matin');
        assert.equal((await library.serverPlaylistTracks(matin.id)).length, 0);
        sp.items.A = [{ added_at: new Date().toISOString(), track: { type: 'track', id: 'M1', name: 'Matinale', duration_ms: 1000, artists: [{ name: 'X' }], album: { name: 'Y', images: [] }, is_local: false } }];
        sp.lists[0] = { ...sp.lists[0], snapshot_id: 's2', items: { total: 1 } };
        assert.equal(await library.refreshSpotifyPlaylists(), true);
        assert.deepEqual((await library.serverPlaylistTracks(matin.id)).map((x) => x.id), [sid('M1')], 'the new song, not the songs read before');
    });
}
