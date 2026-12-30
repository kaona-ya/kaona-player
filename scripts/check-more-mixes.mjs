// What fills « Pour toi » (more-mixes.js), the place of « Loved » in the side bar (loved-place.js) and the playlists of
// Home that get the side bar's menu (home-hide.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { artistSlots, recentArtists, onceEach, repeatIds, mixArtists, songsBy, firstArtist, withoutAlbums } from '../src/app/more-mixes.js';
import { keptOrder, lovedIndex } from '../src/app/loved-place.js';
import { playlistIdOf } from '../src/app/home-hide.js';

export async function moreMixTests(test) {
    const song = (id, artist) => ({ id, artist });
    await test('on repeat: played twice at least this month, the most played first, what may not play left out', () => {
        const now = 100 * 86400000;
        const play = (id, daysAgo) => ({ track: song(id, 'A'), startedAt: now - daysAgo * 86400000 });
        const plays = [play('a', 1), play('a', 2), play('b', 1), play('b', 3), play('b', 4), play('c', 1), play('d', 40), play('d', 41), play('e', 1), play('e', 1)];
        assert.deepEqual(repeatIds(plays, { now, ok: (id) => id !== 'e' }), ['b', 'a']);
        assert.deepEqual(repeatIds([]), []);
    });
    await test('artist mixes: the ones he plays and likes first, then the library’s; three songs at least, nobody’s left out', () => {
        assert.equal(firstArtist('Aster feat. Norden'), 'Aster');
        const plays = ['1', '2', '3'].flatMap((n) => [{ track: song('a' + n, 'Aster') }]).concat([{ track: song('n1', 'Norden') }, { track: song('v1', 'Various Artists') }, { track: song('v2', 'Various Artists') }, { track: song('v3', 'Various Artists') }]);
        const liked = ['1', '2', '3'].map((n) => song('k' + n, 'Kestrel, Aster'));
        const artists = [{ name: 'Hálden', trackCount: 9 }, { name: 'Norden', trackCount: 1 }, { name: 'Aster', trackCount: 3 }, { name: 'Vela', trackCount: 2 }];
        assert.deepEqual(mixArtists({ plays, liked, artists }), ['Kestrel', 'Aster', 'Hálden']);
        assert.deepEqual(mixArtists({ plays, liked, artists, hidden: new Set(['halden']), max: 1 }), ['Kestrel']);
        assert.deepEqual(songsBy('aster', [...plays.map((p) => p.track), song('a1', 'Aster')]).map((x) => x.id), ['a1', 'a2', 'a3']);
    });
    await test('artist mixes: an artist whose albums are all left out has no card', () => {
        const artists = [{ id: 'a', name: 'Aster', trackCount: 12 }, { id: 'n', name: 'Norden', trackCount: 9 }];
        const albums = [{ artistKey: 'a', trackCount: 12, service: 'spotify' }, { artistKey: 'n', trackCount: 5, service: 'spotify' }, { artistKey: 'n', trackCount: 4 }];
        assert.deepEqual(mixArtists({ artists: withoutAlbums(artists, albums, (al) => al.service === 'spotify') }), ['Norden']);
    });
    await test('artist mixes: a card he chose keeps its artist, the others turn each day, half of them heard lately', () => {
        const ranked = Array.from({ length: 20 }, (_, i) => 'R' + i), recent = ['L0', 'L1', 'R0'];
        const names = (o) => artistSlots({ ranked, recent, n: 4, ...o }).map((x) => x.name);
        assert.deepEqual(names({}), ['R0', 'L0', 'R1', 'L1']);
        assert.notDeepEqual(names({ day: 1 }), names({ day: 2 }));
        assert.deepEqual(names({ day: 5 }), names({ day: 5 }), 'the same all day');
        const pinned = artistSlots({ ranked, recent, pins: { 2: 'R0' }, n: 4, day: 0 });
        assert.deepEqual(pinned[2], { slot: 2, name: 'R0', pinned: true });
        assert.deepEqual(names({ day: 3, pins: { 0: 'R19' } }).slice(1), names({ day: 3 }).slice(1), 'choosing one leaves the others');
        for (let day = 0; day < 40; day++) { const l = names({ day, pins: { 1: 'L1' } }); assert.equal(l[1], 'L1'); assert.equal(new Set(l).size, 4, 'each artist once'); }
        assert.deepEqual(artistSlots({ ranked: ['A'], recent: [], n: 4 }).map((x) => x.name), ['A'], 'no empty card');
    });
    await test('artists heard lately: the last first, once each, among his own only', () => {
        const plays = ['Aster feat. Vela', 'Norden', 'aster', 'Various Artists', 'Kestrel'].map((a, i) => ({ track: song(String(i), a) }));
        assert.deepEqual(recentArtists(plays), ['Aster', 'Norden', 'Kestrel']);
        assert.deepEqual(recentArtists(plays, { among: ['KESTREL', 'Aster'] }), ['Aster', 'KESTREL']);
    });
    await test('similar songs: each once over the lists, never the song itself, two of an artist at most', () => {
        const s = (title, artist) => ({ title, artist });
        const [a, b] = onceEach([[s('One', 'Aster'), s('Seed', 'Vela'), s('Two', 'Aster'), s('Three', 'Aster')], [s('one', 'aster'), s('Four', 'Norden')]], s('Seed', 'Vela'));
        assert.deepEqual([a.map((x) => x.title), b.map((x) => x.title)], [['One', 'Two'], ['Four']]);
    });
    await test('« Loved »: first by default, elsewhere once dragged, and a new playlist still goes under it', () => {
        assert.deepEqual(keptOrder(['liked', 'a', 'b']), ['a', 'b'], 'first is the usual place: not written');
        assert.deepEqual(keptOrder(['a', 'liked', 'b', 'a']), ['a', 'liked', 'b']);
        assert.equal(lovedIndex(['a', 'b'], ['new', 'a', 'b']), 0);
        assert.equal(lovedIndex(['a', 'liked', 'b'], ['a', 'b']), 1);
        assert.equal(lovedIndex(['a', 'gone', 'liked', 'b'], ['new', 'a', 'b']), 2, 'the one before it is gone: after the one above');
        assert.equal(lovedIndex(['gone', 'liked', 'b'], ['b']), 0);
    });
    await test('Home’s right click: a playlist by its route, nothing else', () => {
        assert.equal(playlistIdOf('/playlist/kaona%3Apl1'), 'kaona:pl1');
        assert.equal(playlistIdOf('/server-playlist/sub%3As1%3A4'), 'sub:s1:4');
        assert.equal(playlistIdOf('/liked'), 'liked');
        for (const r of ['/album/1', '/mix/daily', '/playlist/', '', null]) assert.equal(playlistIdOf(r), '');
    });
}
