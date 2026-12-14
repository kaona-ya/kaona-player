// Lot 3 (22 Nov.): the radio that renews itself (living-radio.js) and the missing songs found elsewhere
// (gap-fill.js, spotify-mirror.js keepEquivalent). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { weekKey, planRenew, dueThisWeek, createLivingRadios, LIVING_KEY } from '../src/app/living-radio.js';
import { bestMatch, deezerSongs, youtubeMatch } from '../src/app/gap-fill.js';
import { keepEquivalent, missingSongs, MIRROR_KEY } from '../src/app/spotify-mirror.js';

function memDb(init = {}) {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } }, m };
}

export async function lot3Tests(test) {
    await test('living radio: the week from Monday, its renewal due once a week', () => {
        assert.equal(weekKey(new Date(2026, 10, 22, 23).getTime()), '2026-W47', 'Sunday 22 Nov.');
        assert.equal(weekKey(new Date(2026, 10, 23, 0, 5).getTime()), '2026-W48', 'Monday 23 Nov.');
        assert.equal(weekKey(new Date(2027, 0, 1).getTime()), '2026-W53', '1 Jan. 2027 is in 2026’s last week');
        assert.equal(dueThisWeek({ week: '2026-W47' }, new Date(2026, 10, 23, 9).getTime()), true);
        assert.equal(dueThisWeek({ week: '2026-W48' }, new Date(2026, 10, 25).getTime()), false);
        assert.equal(dueThisWeek(null), false);
    });

    await test('living radio: his liked songs kept (10 at most), the fresh draw, the list padded to its size', () => {
        const current = ['a', 'b', 'c', 'd'];
        const liked = new Set(['b', 'd']);
        assert.deepEqual(planRenew({ current, fresh: ['x', 'b', 'y'], isLiked: (id) => liked.has(id) }), ['b', 'd', 'x', 'y']);
        assert.deepEqual(planRenew({ current, fresh: ['x'], isLiked: () => false }), ['x', 'a', 'b', 'c'], 'a short draw keeps the size');
        assert.equal(planRenew({ current: Array.from({ length: 30 }, (_, i) => 'c' + i), fresh: Array.from({ length: 80 }, (_, i) => 'f' + i), isLiked: () => true }).filter((x) => x.startsWith('c')).length, 10);
        assert.equal(planRenew({ current: [], fresh: Array.from({ length: 80 }, (_, i) => 'f' + i) }).length, 50);
    });

    await test('living radio: made living (its name), renewed once a week, fixed again', async () => {
        let clock = new Date(2026, 10, 22, 12).getTime();
        const lists = new Map([['rd_1', { id: 'rd_1', title: 'Radio · Soir' }], ['p1', { id: 'p1', title: 'Soir' }]]);
        const items = new Map([['rd_1', ['a', 'b', 'c']]]);
        const library = {
            playlists: [...lists.values()], serverPlaylists: () => [],
            playlistById: (id) => lists.get(id) || null,
            renamePlaylist: async (id, title) => { lists.get(id).title = title; },
            playlistItemIds: async (id) => items.get(id) || [],
            setPlaylistTracks: async (id, ids) => { items.set(id, ids); },
            isLiked: (id) => id === 'b',
        };
        let draws = 0;
        const maker = { playlistRadio: async (src, { fresh }) => { draws++; assert.equal(src, 'p1'); assert.equal(fresh, true); return { ids: ['n' + draws, 'm' + draws] }; } };
        const db = memDb();
        const lr = createLivingRadios({ library, db, maker, idOf: (id) => (id === 'p1' ? 'rd_1' : 'rd_x'), now: () => clock });
        await lr.ready;
        assert.equal(lr.menuItem('p1'), null, 'not a radio playlist');
        assert.equal(lr.menuItem('rd_1').label, 'Rendre vivante');
        assert.equal(await lr.makeLiving('rd_1'), true);
        assert.equal(lists.get('rd_1').title, 'Radio fraîche · Soir');
        assert.equal(lr.titleOf('rd_1'), 'Radio fraîche · Soir');
        assert.deepEqual(db.m.get(LIVING_KEY).rd_1.src, 'p1');
        assert.equal(await lr.renewDue(), 0, 'made this week: nothing yet');
        clock = new Date(2026, 10, 23, 8).getTime();
        assert.equal(await lr.renewDue(), 1);
        assert.deepEqual(items.get('rd_1'), ['b', 'n1', 'm1']);
        assert.equal(await lr.renewDue(), 0, 'once a week');
        assert.equal(lr.menuItem('rd_1').label, 'Rendre fixe');
        await lr.makeFixed('rd_1');
        assert.equal(lists.get('rd_1').title, 'Radio · Soir');
        assert.equal(lr.titleOf('rd_1'), null);
        assert.deepEqual(items.get('rd_1'), ['b', 'n1', 'm1'], 'its songs kept as they are');
    });

    await test('missing songs: the best match, Deezer’s answer, a YouTube video of that song', () => {
        const it = { title: 'Spa', artist: 'Anna Erhard', durationMs: 200000 };
        assert.equal(bestMatch(it, [{ id: 'x', title: 'Spa (Live)', artist: 'Other' }, { id: 'y', title: 'Spa', artist: 'Anna Erhard', durationMs: 201000 }]).id, 'y');
        assert.equal(bestMatch(it, [{ id: 'x', title: 'Spa', artist: 'Someone else' }]), null);
        const dz = deezerSongs({ data: [{ id: 3, title: 'Spa', artist: { name: 'Anna Erhard' }, album: { title: 'Botanical Mood', cover_big: 'https://e-cdns-images.dzcdn.net/a.jpg' }, duration: 200 }, { title: 'x' }] });
        assert.deepEqual(dz, [{ title: 'Spa', artist: 'Anna Erhard', album: 'Botanical Mood', cover: 'https://e-cdns-images.dzcdn.net/a.jpg', durationMs: 200000, deezer: '3' }]);
        assert.deepEqual(deezerSongs({ error: {} }), []);
        assert.equal(youtubeMatch(it, [{ id: 'yt:1', title: 'Cats compilation' }, { id: 'yt:2', title: 'Anna Erhard - Spa (Official Video)' }]).id, 'yt:2');
        assert.equal(youtubeMatch(it, [{ id: 'yt:3', title: 'Spa day vlog', artist: 'Someone' }]), null);
    });

    await test('missing songs: an equivalent kept at its place, the twin of its Spotify song, never missing again', async () => {
        const items = ['sub:s:AAA', 'sub:s:CCC'];
        const library = {
            playlistItemIds: async () => items.slice(),
            addToPlaylist: async (id, ids, { quiet, at }) => { assert.equal(quiet, true); items.splice(at ?? items.length, 0, ...ids); return { added: ids.length }; },
        };
        const db = memDb({ 'spotify:mirrorGaps': { list1: { total: 3, copy: 2, items: [{ key: 'BBB' }, { key: 'row7' }] } } });
        const item = { key: 'BBB', title: 'Spa', artist: 'Anna Erhard', why: 'unavailable', url: 'https://open.spotify.com/track/BBB', prev: 'sub:s:AAA' };
        assert.equal(await keepEquivalent({ library, db, playlistId: 'sp_list1', item, trackId: 'sub:jf:99' }), true);
        assert.deepEqual(items, ['sub:s:AAA', 'sub:jf:99', 'sub:s:CCC']);
        assert.deepEqual(db.m.get(MIRROR_KEY).list1.w, { 99: 'BBB' });
        assert.deepEqual(db.m.get('spotify:mirrorGaps').list1.items, [{ key: 'row7' }], 'no longer missing on the page');
        assert.equal(db.m.get('spotify:mirrorGaps').list1.copy, 3);
        // The next pass: Spotify's AAA, BBB, CCC, the copy holds AAA, 99 (BBB's twin), CCC: nothing missing.
        const gaps = missingSongs({ tracks: [{ id: 'sub:s:AAA' }, { id: 'sub:s:BBB', title: 'Spa' }, { id: 'sub:s:CCC' }], read: { rows: ['AAA', 'BBB', 'CCC'], total: 3 }, copy: items.map((id) => ({ id })), twins: db.m.get(MIRROR_KEY).list1.w });
        assert.equal(gaps.items.length, 0);
        // A row with no Spotify song (a local file): put in, no twin.
        await keepEquivalent({ library, db, playlistId: 'sp_list1', item: { key: 'row7', title: 'Local', url: '' }, trackId: 'named:x' });
        assert.deepEqual(Object.keys(db.m.get(MIRROR_KEY).list1.w), ['99']);
        assert.equal(await keepEquivalent({ library, db, playlistId: 'p1', item, trackId: 'x' }), false, 'a copy of Spotify only');
    });
}
