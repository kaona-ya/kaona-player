// The library tab's playlists (src/app/library-playlists.js): one list over
// every source, a folder per platform, and the orders (recent, added, alpha,
// creator, custom). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { playlistEntries, sortEntries, folders, lastPlayed, shadowedBySpotify } from '../src/app/library-playlists.js';

const library = {
    playlists: [{ id: 'p1', title: 'Été', count: 3, updatedAt: 300 }, { id: 'p2', title: 'apéro', count: 1, updatedAt: 100 }],
    playlistGroups: () => [
        { key: 'srv:sp', kind: 'spotify', name: 'Spotify', playlists: [
            { id: 'splaylist:sp:a', title: 'Zen', owner: 'Lucas', count: 10, cover: 'https://i.scdn.co/a' },
            { id: 'splaylist:sp:b', title: 'Rap FR', owner: 'Spotify', count: 50, locked: true },
        ] },
        { key: 'srv:jf', kind: 'jellyfin', name: 'my-nas', playlists: [
            { id: 'splaylist:jf:c', title: 'Bureau', count: 7, created: '2026-10-01T10:00:00Z' },
        ] },
        { key: 'srv:sc', kind: 'soundcloud', name: 'SoundCloud', playlists: [{ id: 'splaylist:sc:d', title: 'Likes', owner: 'lunadrift', count: 4, pinned: true }] },
    ],
    recentPlays: async () => [
        { ctxKey: 'playlist:splaylist:jf:c', startedAt: 2000 },
        { ctx_key: 'playlist:p2', started_at: 1000 },
        { ctx_key: 'album:x', started_at: 3000 },
    ],
};

export async function libraryPlaylistsTests(test) {
    await test('library playlists: a Jellyfin copy of an own Spotify playlist is left out, « Titres likés » first', () => {
        const groups = [
            { kind: 'spotify', key: 'sp', name: 'Spotify', playlists: [{ id: 'sp1', title: 'Chill Été' }, { id: 'sp2', title: 'Suivie', locked: true }] },
            { kind: 'jellyfin', key: 'jf', name: 'NAS', playlists: [{ id: 'jf1', title: 'chill ete ' }, { id: 'jf2', title: 'Suivie' }, { id: 'jf3', title: 'Seulement ici' }] },
        ];
        assert.deepEqual([...shadowedBySpotify(groups)], ['jf1']);
        const entries = [
            { id: 'a', title: 'A', liked: false, source: { kind: 'spotify', name: 'Spotify' }, owner: '', added: 2, idx: 0 },
            { id: 'liked', title: 'Titres likés', liked: true, source: { kind: 'kaona', name: 'Kaona' }, owner: '', added: 0, idx: -1 },
            { id: 'b', title: 'B', liked: false, source: { kind: 'kaona', name: 'Kaona' }, owner: '', added: 1, idx: 1 },
        ];
        for (const s of ['alpha', 'added', 'recent', 'creator', 'custom']) assert.equal(sortEntries(entries, s, { order: ['b', 'a'] })[0].id, 'liked', s);
    });
    await test('library playlists: every source, folders per platform, the five orders', async () => {
        const all = playlistEntries({ ...library, likedTracks: () => [1, 2, 3] }, 'lucas');
        // « Titres likés »: a playlist of Kaona's, first, never edited.
        assert.deepEqual({ id: all[0].id, route: all[0].route, count: all[0].count, kind: all[0].source.kind, locked: all[0].locked, liked: all[0].liked }, { id: 'liked', route: '/liked', count: 3, kind: 'kaona', locked: true, liked: true });
        // A Spotify playlist only followed (no songs given) is left out (Lucas, 4 Nov.).
        assert.equal(all.length, 6);
        assert.equal(playlistEntries(library, 'lucas').length, 5, 'a library without likes: none');
        const entries = all.filter((e) => !e.liked);
        assert.equal(entries.length, 5);
        assert.equal(entries.find((e) => e.id === 'splaylist:sp:b'), undefined);
        assert.deepEqual(entries.find((e) => e.id === 'p1').source, { key: 'kaona', kind: 'kaona', name: 'Kaona' });
        assert.equal(entries.find((e) => e.id === 'p1').route, '/playlist/p1');
        assert.equal(entries.find((e) => e.id === 'splaylist:sp:a').route, '/server-playlist/splaylist%3Asp%3Aa');

        // Spotify, SoundCloud, then the servers; no folder for Kaona's own.
        assert.deepEqual(folders(entries).map((f) => `${f.name}:${f.count}`), ['Spotify:1', 'SoundCloud:1', 'Jellyfin:1'], 'a server says what it is');

        const ids = (l) => l.map((e) => e.id);
        assert.deepEqual(ids(sortEntries(entries, 'alpha')), ['p2', 'splaylist:jf:c', 'p1', 'splaylist:sc:d', 'splaylist:sp:a'], 'accents and case folded (apéro, Été)');
        assert.deepEqual(ids(sortEntries(entries, 'creator')), ['p1', 'p2', 'splaylist:sp:a', 'splaylist:sc:d', 'splaylist:jf:c'], 'mine first in their own order (Kaona, then Spotify as arranged there), then the others by creator');

        const played = await lastPlayed(library);
        assert.deepEqual([...played.entries()], [['splaylist:jf:c', 2000], ['p2', 1000]], 'only playlist contexts');
        assert.deepEqual(ids(sortEntries(entries, 'recent', { played })).slice(0, 2), ['splaylist:jf:c', 'p2']);

        const added = ids(sortEntries(entries, 'added'));
        assert.equal(added[0], 'splaylist:jf:c', 'Jellyfin’s date first');
        assert.ok(added.indexOf('p1') < added.indexOf('p2'), 'a newer Kaona playlist first');

        const custom = ids(sortEntries(entries, 'custom', { order: ['splaylist:sp:a', 'p2'] }));
        // Since 25 Nov. (Lucas: the new ones on top): the ones not in his order yet first, the newest first, then his order.
        assert.deepEqual(custom, ['splaylist:jf:c', 'p1', 'splaylist:sc:d', 'splaylist:sp:a', 'p2'], 'the unknown ones first (newest first), then the custom order');
    });
}
