// Followed artists and their releases told (artist-follow.js), favourite albums (album-likes.js), an
// artist's own numbers (artist-stats.js ownStats). Lucas, 17 Nov.
import assert from 'node:assert/strict';
import { resetFollowed, toggleFollow, toggleBell, isFollowed, bellOn, followedNames, tellReleases, loadFollowed } from '../src/app/artist-follow.js';
import { resetAlbumLikes, toggleAlbumLike, isAlbumLiked, albumLikeKey, albumLikeRank } from '../src/app/album-likes.js';
import { ownStats } from '../src/app/artist-stats.js';
import { topsOf } from '../src/app/profile-stats.js';
import { hiddenKey, loadHiddenListens, isHiddenListen, hideListens, resetHiddenListens } from '../src/app/history-hidden.js';

const memDb = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } }, m };
};

export async function followTests(test) {
    await test('artists followed: follow (bell on), the bell, unfollow; kept in the synced setting', async () => {
        const db = memDb();
        resetFollowed();
        await loadFollowed(db, { reload: true });
        assert.equal(await toggleFollow('Björk'), true);
        assert.ok(isFollowed('bjork') && bellOn('BJÖRK'), 'by the folded name, the bell on at once');
        assert.equal(await toggleBell('Björk'), false);
        assert.ok(!bellOn('Björk') && isFollowed('Björk'));
        await toggleFollow('Aphex Twin');
        assert.deepEqual(followedNames(), ['Aphex Twin', 'Björk'], 'the newest first');
        assert.equal(db.m.get('artists:followed').length, 2);
        assert.equal(await toggleFollow('Björk'), false);
        assert.ok(!isFollowed('Björk'));
    });

    await test('artists followed: a release told once, only for a bell on, nothing old the first time', async () => {
        const db = memDb();
        resetFollowed();
        await loadFollowed(db, { reload: true });
        await toggleFollow('Burial');
        await toggleFollow('Quiet One');
        await toggleBell('Quiet One', false);
        const told = [];
        const tell = (x) => told.push(x);
        const rel = [{ artist: 'Burial', title: 'Old', createdAt: 100 }, { artist: 'Quiet One', title: 'Q', createdAt: 150 }];
        assert.deepEqual(await tellReleases(rel, { db, tell }), [], 'the first time: the date kept, nothing told');
        assert.equal(db.m.get('artists:toldAt'), 100);
        const next = [...rel, { artist: 'Burial & Four Tet', title: 'New', createdAt: 200 }, { artist: 'Quiet One', title: 'Q2', createdAt: 210 }];
        const out = await tellReleases(next, { db, tell });
        assert.deepEqual(out.map((r) => r.title), ['New'], 'his bell on, newer than told, a featuring counts');
        assert.equal(told.length, 1);
        assert.deepEqual(await tellReleases(next, { db, tell }), [], 'not twice');
    });

    await test('favourite albums: by artist and title folded, the newest first, toggled', async () => {
        resetAlbumLikes();
        const a = { artist: 'Slowdive', title: 'Souvlaki (Deluxe Edition)' };
        const b = { artist: 'slowdive', title: 'Souvlaki' };
        assert.equal(albumLikeKey(a), albumLikeKey(b), '« (Deluxe Edition) » left out');
        assert.equal(await toggleAlbumLike(a), true);
        assert.ok(isAlbumLiked(b));
        await toggleAlbumLike({ artist: 'Cocteau Twins', title: 'Heaven or Las Vegas' });
        assert.equal(albumLikeRank(b), 1);
        assert.equal(await toggleAlbumLike(b), false);
        assert.ok(!isAlbumLiked(a));
    });

    await test('profile tops: an album by artist and title, not by the playlist key its songs carry', () => {
        const tr = (id, album) => ({ id, title: id, artist: 'Slowdive', artistKey: 'ar1', album, albumKey: 'album:sub:s1:playlist' });
        const log = [{ startedAt: 10, track: tr('a', 'Souvlaki') }, { startedAt: 11, track: tr('b', 'Souvlaki') }, { startedAt: 12, track: tr('c', 'Pygmalion') }];
        const tp = topsOf(log, 0, (k) => (k === 'slowdive|souvlaki' ? 'al-souvlaki' : null));
        assert.deepEqual(tp.albums.map((a) => [a.title, a.n, a.id]), [['Souvlaki', 2, 'al-souvlaki'], ['Pygmalion', 1, null]]);
        assert.equal(tp.artists[0].n, 3);
    });

    await test('artist stats: his plays, his rank among his artists, the last twelve weeks', () => {
        const now = Date.UTC(2026, 10, 17);
        const W = 7 * 86400000;
        const p = (k, ago) => ({ track: { artistKey: k }, startedAt: now - ago });
        const log = [p('a', 0), p('a', W + 1), p('a', 13 * W), p('b', 0), p('b', 1), p('b', 2), p('b', 3), p('c', 0)];
        const s = ownStats(log, 'a', now);
        assert.equal(s.plays, 3);
        assert.equal(s.rank, 2, 'b played more');
        assert.equal(s.artists, 3);
        assert.equal(s.weeks.length, 12);
        assert.equal(s.weeks[11], 1, 'this week');
        assert.equal(s.weeks[10], 1, 'last week');
        assert.equal(s.weeks.reduce((x, y) => x + y, 0), 2, 'older than twelve weeks left out');
        assert.equal(ownStats(log, 'z', now).rank, 0, 'never played: no rank');
    });

    await test('history: a listen taken out (Suppr) stays out, by its minute and title, the list under 16 KB', async () => {
        const db = memDb();
        resetHiddenListens();
        await loadHiddenListens(db);
        const at = Date.UTC(2026, 10, 18, 9, 30, 12);
        assert.equal(hiddenKey(at, 'Alison'), hiddenKey(at + 20000, 'ALISON'), 'the same minute, the title folded');
        await hideListens(db, [hiddenKey(at, 'Alison')]);
        assert.ok(isHiddenListen(at + 5000, 'alison'));
        assert.ok(!isHiddenListen(at + 120000, 'Alison'), 'another listen of it stays');
        await hideListens(db, Array.from({ length: 2000 }, (_, i) => hiddenKey(at - i * 600000, 'Song number ' + i)));
        assert.ok(JSON.stringify(db.m.get('history:hidden')).length <= 15000);
        resetHiddenListens();
        await loadHiddenListens(db);
        assert.ok(isHiddenListen(at - 1999 * 600000, 'Song number 1999'), 'the newest kept, read back');
    });
}
