// Lot 4 « Social A » (22 Nov.): the like's snapshot (library.js toggleLike → kaona.syncLike), the client's new
// routes, the compatibility asked three at a time, the activity's pages and reactions, the artist's friends joined
// (social-a-core.js), the texts. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createLibrary } from '../src/app/library.js';
import { createLocalDb } from '../src/db/local-db.js';
import { fr, t } from '../src/app/i18n.js';
import {
    likeSnapshot, cleanCompat, showsCompat, createCompatAsker, compatKey, feedItem, feedPage, joinFeed,
    reactionToSend, withMyReaction, cleanReactions, starsOf, filmName, artistFriend, joinArtistFriends, REACTIONS,
} from '../src/app/social-a-core.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

export async function lot4Tests(test) {
    await test('lot 4: the like snapshot names the song, a public cover only', () => {
        assert.deepEqual(likeSnapshot({ title: ' Nightcall ', artist: 'Kavinsky', album: 'OutRun', cover: 'https://e-cdns-images.dzcdn.net/images/cover/x/500x500.jpg', id: 'sub:1:2', durationMs: 1 }),
            { title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun', cover: 'https://e-cdns-images.dzcdn.net/images/cover/x/500x500.jpg' });
        assert.deepEqual(likeSnapshot({ title: 'A', artist: 'B', cover: 'https://nas.example/Items/1/Images/Primary?api_key=s' }), { title: 'A', artist: 'B' }, 'his Jellyfin never leaves');
        assert.deepEqual(likeSnapshot({ title: 'A', cover: 'asset://localhost/c.jpg' }), { title: 'A' });
        assert.equal(likeSnapshot({ title: '  ' }), null);
        assert.equal(likeSnapshot(null), null);
    });

    await test('lot 4: the client sends the snapshot as the like\'s body only when given, and calls the new routes', async () => {
        const calls = [];
        const fetchImpl = async (url, init = {}) => {
            calls.push([init.method || 'GET', String(url).replace('http://api.test', ''), init.body === undefined ? undefined : JSON.parse(init.body), (init.headers || {})['Content-Type']]);
            return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
        const store = new Map([['kaona:session', { token: 'tok', user: { id: 'u', handle: 'me' } }]]);
        const db = { settings: { get: async (k) => store.get(k) ?? null, set: async (k, v) => { store.set(k, v); } } };
        const k = createKaonaClient({ db, baseUrl: 'http://api.test', fetchImpl });
        await k.load();
        const snap = { title: 'Nightcall', artist: 'Kavinsky' };
        await k.syncLike('sub:1:2', true, snap);
        await k.syncLike('sub:1:2', true);
        await k.syncLike('sub:1:2', false, snap);
        await k.syncLike('sub:1:2', false, null);
        assert.deepEqual(calls[0], ['PUT', '/v1/me/likes/track/sub%3A1%3A2', snap, 'application/json']);
        assert.deepEqual(calls[1], ['PUT', '/v1/me/likes/track/sub%3A1%3A2', undefined, undefined], 'no snapshot: no body, as before');
        assert.deepEqual(calls[2], ['DELETE', '/v1/me/likes/track/sub%3A1%3A2', snap, 'application/json']);
        assert.equal(calls[3][2], undefined);
        calls.length = 0;
        await k.compat('@paul'); await k.compatLastfm('rj'); await k.artistFriends('Four Tet');
        await k.activityFeed(); await k.activityFeed({ scope: 'friends', before: '1732291200000:42' });
        await k.reactActivity(7, '🔥'); await k.reactActivity(7, '');
        assert.deepEqual(calls.map((c) => c[0] + ' ' + c[1]), [
            'GET /v1/compat/paul', 'GET /v1/compat/lastfm/rj', 'GET /v1/artist-friends?name=Four%20Tet',
            'GET /v1/feed/activity?scope=all', 'GET /v1/feed/activity?scope=friends&before=1732291200000%3A42',
            'POST /v1/feed/activity/7/react', 'POST /v1/feed/activity/7/react',
        ]);
        assert.deepEqual([calls[5][2], calls[6][2]], [{ emoji: '🔥' }, { emoji: '' }]);
        // The demo answers empty.
        const mock = createKaonaClient({ db: { settings: { get: async () => null, set: async () => {} } } });
        assert.deepEqual((await mock.activityFeed()).items, []);
        assert.equal((await mock.compat('x')).score, null);
        assert.deepEqual((await mock.artistFriends('x')).friends, []);
        assert.deepEqual((await mock.reactActivity(1, '🔥')).reactions, []);
    });

    await test('lot 4: toggleLike (his gesture) sends the snapshot, the Spotify refresh path never does', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:lot4' });
        const scanned = [{ path: '/m/K/O/01.flac', folder: '/m', title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun', trackNo: 1, durationMs: 200000, artworkPath: '/c/a.jpg', modifiedMs: 1, fileSize: 1 }];
        const platform = { kind: 'test', canScanFolders: true, pickFolders: async () => ['/m'], scanFolders: async () => ({ tracks: scanned, errors: [] }), fileUrl: (p) => 'asset://localhost' + p };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const sent = [];
        kaona.syncLike = async (...a) => { sent.push(a); return { sent: 1 }; };
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.addFolders();
        const album = library.albums().find((a) => a.title === 'OutRun');
        const [tr] = await library.albumTracks(album.id);
        assert.equal(library.toggleLike(tr.id), true);
        assert.equal(library.toggleLike(tr.id), false);
        const want = { title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun' };
        assert.deepEqual(sent, [[tr.id, true, want], [tr.id, false, want]], 'four keys at most, no local cover');
        const src = (await import('node:fs')).readFileSync(new URL('../src/app/library.js', import.meta.url), 'utf8');
        assert.match(src, /db\.likes\.set\(id, false\)\.catch\(\(\) => \{\}\); tellLike\(id, false\);/, 'refreshSpotifyLikes: no snapshot');
        assert.equal((src.match(/tellLike\(/g) || []).length, 3, 'only setLike and the Spotify refresh call it');
        assert.deepEqual(src.match(/kaona\.syncLike\([^)]*\)/g), ['kaona.syncLike(id, liked, snapshot)', 'kaona.syncLike(id, word.liked)'], 'sent again later: no snapshot either');
    });

    await test('lot 4: compatibility cleaned; the pill only for something in common', () => {
        const c = cleanCompat({ handle: 'paul', score: 73, artists: { score: 81, shared: ['Burial', 'burial', '', 'Four Tet'], mine: 300, theirs: 120 }, films: { score: 58, shared: [{ tmdbId: 603, title: 'Matrix', year: 1999, posterPath: '/m.jpg' }, { tmdbId: 603, title: 'dup' }, { title: '' }] }, hidden: [] });
        assert.deepEqual(c.artists, { score: 81, shared: ['Burial', 'Four Tet'], mine: 300, theirs: 120, hidden: false });
        assert.deepEqual(c.films.shared, [{ tmdbId: 603, title: 'Matrix', year: 1999, posterPath: '/m.jpg' }]);
        assert.equal(showsCompat(c), true);
        const lf = cleanCompat({ lastfm: 'rj', score: 40, artists: { score: 40, shared: ['A'], mine: 1, theirs: 1 }, films: null, hidden: [] });
        assert.equal(lf.films, null, 'a Last.fm friend: no films part');
        const hid = cleanCompat({ score: null, artists: null, films: null, hidden: ['stats', 'films'] });
        assert.equal(hid.artists.hidden, true);
        assert.equal(hid.films.hidden, true);
        assert.equal(showsCompat(hid), false);
        assert.equal(showsCompat(cleanCompat({ score: 0 })), false);
        assert.equal(showsCompat(cleanCompat({ score: 'x' })), false);
        assert.equal(compatKey({ kind: 'kaona', handle: '@Paul' }), 'kaona:paul');
        assert.equal(compatKey({ kind: 'lastfm', name: 'RJ' }), 'lastfm:rj');
    });

    await test('lot 4: compatibilities asked three at a time, once a session; a passing failure asked again', async () => {
        let inFlight = 0; let most = 0; const asked = [];
        const fail = new Set(['kaona:e']);
        const ask = async (w) => {
            asked.push(w.handle); inFlight++; most = Math.max(most, inFlight);
            await new Promise((r) => setTimeout(r, 5));
            inFlight--;
            if (w.handle === 'gone') throw Object.assign(new Error('x'), { status: 404 });
            if (fail.has('kaona:' + w.handle)) throw Object.assign(new Error('down'), { status: 503 });
            return { score: 50, artists: { score: 50, shared: ['A'], mine: 1, theirs: 1 }, films: null };
        };
        const a = createCompatAsker({ ask, limit: 3 });
        const who = ['a', 'b', 'c', 'd', 'e', 'gone'].map((handle) => ({ kind: 'kaona', handle }));
        const res = await Promise.all(who.map((w) => a.get(w)));
        assert.equal(most, 3);
        assert.deepEqual(res.map((r) => (r ? r.score : null)), [50, 50, 50, 50, null, null]);
        await a.get(who[0]); await a.get(who[5]);
        assert.equal(asked.filter((x) => x === 'a').length, 1, 'remembered');
        assert.equal(asked.filter((x) => x === 'gone').length, 1, 'a 404 is not asked again');
        fail.clear();
        assert.equal((await a.get(who[4])).score, 50, 'a 503 is asked again');
        assert.equal(a.peek(who[0]).score, 50);
        assert.equal(a.peek({ kind: 'kaona', handle: 'zz' }), undefined);
    });

    await test('lot 4: the feed\'s items checked, its cursor kept as it came, pages joined', () => {
        const who = { handle: 'paul', name: 'Paul', avatar: 'javascript:x', following: null, followsYou: true };
        const page = feedPage({
            items: [
                { id: 3, kind: 'like', at: 30, who, data: { title: 'Nightcall', artist: 'Kavinsky', cover: 'http://nas/x.jpg' }, reactions: [{ emoji: '🔥', n: 2, mine: true }, { emoji: '💩', n: 1 }] },
                { id: 2, kind: 'review', at: 20, who: { handle: 'zoe', following: 'accepted' }, data: { tmdbId: '603', title: 'Matrix', year: 1999, rating: 4.5, text: 'Great', posterPath: '/m.jpg', origin: 'letterboxd' } },
                { id: 1, kind: 'playlist', at: 10, who, data: { title: 'Soir', count: 12, covers: ['https://a/1.jpg', 'ftp://b'] } },
                { id: 0, kind: 'tweet', who, data: { title: 'x' } },
                { id: 9, kind: 'like', who: {}, data: { title: 'x' } },
            ],
            now: [{ who, track: { title: 'A', artist: 'B' }, live: false, at: 5 }, { who: { handle: 'zoe' }, track: { title: 'C' }, live: true }, { who, track: { title: 'dup' } }],
            next: '20:2',
        });
        assert.deepEqual(page.items.map((x) => x.id), [3, 2, 1]);
        assert.equal(page.items[0].who.avatar, '');
        assert.equal(page.items[0].data.cover, '', 'only https covers');
        assert.deepEqual(page.items[0].reactions, [{ emoji: '🔥', n: 2, mine: true }]);
        assert.equal(page.items[1].data.tmdbId, 603);
        assert.equal(page.items[1].data.text, 'Great');
        assert.equal(page.items[1].who.following, 'accepted');
        assert.deepEqual(page.items[2].data.covers, ['https://a/1.jpg']);
        assert.deepEqual(page.now.map((n) => n.who.handle), ['zoe', 'paul'], 'live first, once each');
        assert.equal(page.next, '20:2', 'the cursor as it came');
        assert.equal(feedPage({ items: [], next: null }).next, null);
        assert.deepEqual(joinFeed(page.items, [{ id: 1 }, { id: -1 }]).map((x) => x.id), [3, 2, 1, -1]);
        assert.equal(starsOf(3.5), '★★★½');
        assert.equal(filmName({ title: 'Matrix', year: 1999 }), 'Matrix (1999)');
        assert.equal(feedItem({ id: 4, kind: 'film', who, data: { title: 'X', rating: 9 } }).data.rating, 5);
    });

    await test('lot 4: reactions, one per person, the same again takes it back', () => {
        const r = [{ emoji: '❤️', n: 1, mine: false }, { emoji: '🔥', n: 2, mine: true }];
        assert.equal(reactionToSend(r, '🔥'), '');
        assert.equal(reactionToSend(r, '❤️'), '❤️');
        assert.deepEqual(withMyReaction(r, '❤️'), [{ emoji: '❤️', n: 2, mine: true }, { emoji: '🔥', n: 1, mine: false }]);
        assert.deepEqual(withMyReaction(r, ''), [{ emoji: '❤️', n: 1, mine: false }, { emoji: '🔥', n: 1, mine: false }]);
        assert.deepEqual(withMyReaction([], '😂'), [{ emoji: '😂', n: 1, mine: true }]);
        assert.deepEqual(cleanReactions([{ emoji: '👍', n: 0 }]), []);
        assert.deepEqual(REACTIONS, ['❤️', '🔥', '😮', '😂', '👍']);
    });

    await test('lot 4: the artist\'s friends, a partial answer joined with the next, a member once', () => {
        const first = [
            { kind: 'kaona', handle: 'paul', name: 'Paul', avatar: '', lastfm: 'pj', plays: 40, track: { title: 'Archangel', plays: 9 } },
            { kind: 'lastfm', name: 'rj', realname: 'R J', image: 'https://lastfm/x.png', plays: 312, track: null },
            { kind: 'lastfm', name: 'nobody', plays: 0 },
        ];
        const again = [{ kind: 'lastfm', name: 'PJ', plays: 50 }, { kind: 'lastfm', name: 'rj', plays: 320, track: { title: 'Near Dark' } }, { kind: 'kaona', handle: 'zoe', plays: 5 }];
        const out = joinArtistFriends(first, again);
        assert.deepEqual(out.map((f) => [f.key, f.plays]), [['lastfm:rj', 320], ['kaona:paul', 40], ['kaona:zoe', 5]]);
        assert.equal(out[0].label, 'rj', 'the later word wins (no realname in it)');
        assert.equal(out[0].track.title, 'Near Dark');
        assert.equal(artistFriend({ kind: 'x', plays: 3 }), null);
        assert.equal(joinArtistFriends(Array.from({ length: 20 }, (_, i) => ({ kind: 'lastfm', name: 'u' + i, plays: i + 1 }))).length, 12);
    });

    await test('lot 4: every text built from a kind or a category exists, the privacy default is « followers »', async () => {
        const { VERBS } = await import('../src/app/activity-feed.js').catch(() => ({ VERBS: { like: 'activity.liked', playlist: 'activity.playlist', film: 'activity.film', review: 'activity.review' } }));
        for (const k of [...Object.values(VERBS), 'profile.privacy.activity', 'profile.privacy.activityNote']) assert.ok(k in fr, k);
        for (const k of Object.values(VERBS)) assert.ok(t(k).includes('{name}'), k);
        assert.equal(t('compat.pill', { n: 73 }), '73 % en commun');
        assert.equal(t('artistFriends.plays', { n: 312 }), 'Écoutes : 312');
        const fs = await import('node:fs');
        const pv = fs.readFileSync(new URL('../src/app/profile-view.js', import.meta.url), 'utf8');
        assert.match(pv, /const CATS = \[[^\]]*'activity'\]/);
        assert.match(pv, /activity: 'followers'/);
        const css = fs.readFileSync(new URL('../src/app/social-a.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        assert.ok(!/scrollbar-width/.test(css), 'the bars of theme.css');
        assert.ok(!/#[0-9a-f]{3,6}\b/i.test(css.replace(/#d51007|#fff\b|#ffd36b/gi, '')), 'no colour of its own but Last.fm\'s red, white and the stars');
    });
}
