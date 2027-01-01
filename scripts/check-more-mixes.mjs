// What fills « Pour toi » (more-mixes.js), the place of « Loved » in the side bar (loved-place.js) and the playlists of
// Home that get the side bar's menu (home-hide.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createFeedback } from '../src/app/feedback.js';
import { artistSlots, recentArtists, byVotes, onceEach, repeatIds, mixArtists, songsBy, firstArtist, withoutAlbums } from '../src/app/more-mixes.js';
import { createIndexAsk, indexLists, shownLists } from '../src/app/similar-lists.js';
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
    await test('similar songs: the account’s mixed list takes the place of its two readings, in its own order; without it, the two show', () => {
        const s = (title, artist, more = {}) => ({ title, artist, ...more });
        const named = (x) => (x.title === 'Lost' ? null : { id: 'named:' + x.title, ...x });
        const see = (answer, near = [], votes) => shownLists({ ...indexLists(answer, named), near }, s('Seed', 'Vela'), votes).map((x) => [x.kind, x.tracks.map((y) => y.title)]);
        const fans = [s('One', 'Aster')], gems = [s('Two', 'Norden')], near = [s('Three', 'Kestrel', { id: 'n3' }), s('two', 'norden', { id: 'n2' })];
        const songs = [s('Two', 'Norden', { from: ['gems'] }), s('Four', 'Lune', { from: ['listeners'] }), s('One', 'Aster', { from: ['fans'] }), s('Seed', 'Vela'), s('Lost', 'Mira'), s('', 'Mira'), null];
        assert.deepEqual(see({ fans, gems, songs }, near), [['mix', ['Two', 'Four', 'One']], ['near', ['Three']]]);
        assert.deepEqual(see({ fans, gems }, near), [['fans', ['One']], ['gems', ['Two']], ['near', ['Three']]], 'an index without the mixed list');
        assert.deepEqual(see({ fans, gems, songs: [] }), [['fans', ['One']], ['gems', ['Two']]], 'an empty one');
        for (const none of [null, undefined, {}, { songs: 'x', fans: 3 }]) assert.deepEqual(see(none, near), [['near', ['Three', 'two']]]);
        assert.deepEqual(shownLists({}, s('Seed', 'Vela')), []);
        assert.equal(indexLists({ songs: [s('Two', 'Norden')] }, named).mix[0].cover, '');
        assert.deepEqual(see({ songs }, [], { known: { isNope: (a, t) => t === 'Four' } }), [['mix', ['Two', 'One']]], 'one turned down leaves it');
    });
    await test('similar songs: any signed-in account asks the index; told it is closed to it, it is left alone an hour, and only for that account', async () => {
        const song = { artist: 'Vela', title: 'Seed' };
        const answer = { seed: song, fans: [], gems: [], songs: [{ title: 'One', artist: 'Aster', cover: '', from: ['listeners'] }] };
        let at = 1000, signed = true, who = 'u_1', fail = 0;
        const asked = [];
        // isAdmin says no: the server alone decides.
        const kaona = { isAdmin: () => false, isSignedIn: () => signed, me: () => (signed ? { id: who } : null), similarSongs: async (q) => { asked.push(q); if (fail) throw Object.assign(new Error('no'), { status: fail }); return answer; } };
        const ask = createIndexAsk({ kaona, now: () => at });
        const count = async () => { const n = asked.length; const r = await ask(song); return [asked.length - n, r]; };
        assert.deepEqual(await count(), [1, answer]);
        assert.deepEqual(asked[0], song, 'the song’s name, nothing else');
        for (const status of [500, 429, undefined]) { fail = status || true; assert.deepEqual(await count(), [1, null]); assert.deepEqual(await count(), [1, null], 'a passing failure is asked again'); }
        for (const status of [403, 404]) {
            fail = status;
            assert.deepEqual(await count(), [1, null]);
            assert.deepEqual(await count(), [0, null], 'closed: not asked at every page');
            fail = 0; who = 'u_2';
            assert.deepEqual(await count(), [1, answer], 'another account asks for itself');
            who = 'u_1'; at += 59 * 60 * 1000;
            assert.deepEqual(await count(), [0, null]);
            at += 2 * 60 * 1000;
            assert.deepEqual(await count(), [1, answer], 'opened since: there within the hour, without a new version');
        }
        signed = false;
        assert.deepEqual(await count(), [0, null], 'signed out: nothing leaves');
        for (const none of [null, {}, { similarSongs: async () => answer }]) assert.equal(await createIndexAsk({ kaona: none })(song), null);
    });
    await test('« Loved »: first by default, elsewhere once dragged, and a new playlist still goes under it', () => {
        assert.deepEqual(keptOrder(['liked', 'a', 'b']), ['a', 'b'], 'first is the usual place: not written');
        assert.deepEqual(keptOrder(['a', 'liked', 'b', 'a']), ['a', 'liked', 'b']);
        assert.equal(lovedIndex(['a', 'b'], ['new', 'a', 'b']), 0);
        assert.equal(lovedIndex(['a', 'liked', 'b'], ['a', 'b']), 1);
        assert.equal(lovedIndex(['a', 'gone', 'liked', 'b'], ['new', 'a', 'b']), 2, 'the one before it is gone: after the one above');
        assert.equal(lovedIndex(['gone', 'liked', 'b'], ['b']), 0);
    });
    await test('songs like a song: one turned down leaves every list, by its id or its name, an artist turned down comes last, twice goes', async () => {
        const s = (title, artist, id = 'named:' + title) => ({ id, title, artist });
        const list = [s('One', 'Aster'), s('Two', 'Norden'), s('Three', 'Vela'), s('Four', 'Aster feat. Lune')];
        const names = (o) => byVotes(list, o).map((x) => x.title);
        const feedback = createFeedback({ db: { settings: { get: async (k, d) => d, set: async () => {} } } });
        const heard = [];
        feedback.onChange((id, value, track) => heard.push([id, value, track && track.title]));
        assert.deepEqual(names({}), ['One', 'Two', 'Three', 'Four']);
        await feedback.set('named:One', 'down', list[0]);
        assert.deepEqual(heard, [['named:One', 'down', 'One']], 'the song goes with the choice: the library may not have it');
        assert.deepEqual(names({ feedback }), ['Two', 'Three', 'Four']);
        assert.deepEqual(names({ feedback, order: true }), ['Two', 'Three', 'Four'], 'its artist last');
        await feedback.set('named:Three', 'up', list[2]);
        assert.deepEqual(names({ feedback, order: true }), ['Three', 'Two', 'Four'], 'an artist turned up first');
        await feedback.set('elsewhere', 'down', s('Five', 'Aster'));
        assert.deepEqual(names({ feedback, order: true }), ['Three', 'Two'], 'turned down twice: out');
        assert.deepEqual(names({ known: { isNope: (a, t) => t === 'Two' } }), ['One', 'Three', 'Four'], 'set aside under another id of the same song');
    });
    await test('Home’s right click: a playlist by its route, nothing else', () => {
        assert.equal(playlistIdOf('/playlist/kaona%3Apl1'), 'kaona:pl1');
        assert.equal(playlistIdOf('/server-playlist/sub%3As1%3A4'), 'sub:s1:4');
        assert.equal(playlistIdOf('/liked'), 'liked');
        for (const r of ['/album/1', '/mix/daily', '/playlist/', '', null]) assert.equal(playlistIdOf(r), '');
    });
}
