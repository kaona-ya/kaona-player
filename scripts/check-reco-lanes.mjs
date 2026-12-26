// « Pourquoi ce titre ? » and « suites au choix » (src/app/recommend.js): how
// each suggested song came (each source's rank, points and weight, the link
// to the seed), the lanes of one source each from the same wave (no request
// more), the book's cards, the controller's choose() and a song's radio; the
// player's replaceUpcoming (packages/music-player) and gapless.js after it.
// Run by scripts/check.mjs.
import assert from 'node:assert/strict';
import { createRecommender, createAutoplay, createSuggestionBook, RECO_LANES, LANE_ORDER } from '../src/app/recommend.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';
import { createEngine } from '../packages/music-player/index.js';
import { createGapless } from '../src/app/gapless.js';

const T = (id, artist, title, extra = {}) => ({ id, artist, title, durationMs: 200000, source: 'sub', ...extra });
const memoryDb = () => { const m = new Map(); return { settings: { get: async (k, f = null) => (m.has(k) ? m.get(k) : f), set: async (k, v) => { m.set(k, v); } } }; };
const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const songs = (...pairs) => pairs.map(([artist, title]) => ({ artist, title }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok) => { for (let i = 0; i < 50 && !ok(); i++) await wait(10); };

// His own songs (Jellyfin), SoundCloud's related songs of the seed, every call counted.
function ownLibrary(own, { sc = {}, mix = [] } = {}) {
    const all = new Map([...own, ...Object.values(sc).flat(), ...mix].map((t) => [t.id, t]));
    const calls = { search: 0, related: 0, mix: 0 };
    return {
        calls,
        getTrackSync: (id) => all.get(id) || null,
        isPlayable: (t) => !!t,
        sourceLabel: (t) => (t.service === 'soundcloud' ? 'SoundCloud' : 'NAS'),
        searchCatalogs: async (q) => { calls.search++; return [{ kind: 'soundcloud', tracks: /seed song/i.test(q) ? [T('sub:sc:seed', 'Seed', 'Song (Official Audio)', { service: 'soundcloud' })] : [] }]; },
        relatedTracks: async (id) => { calls.related++; return sc[id] || []; },
        instantMix: async () => { calls.mix++; return mix; },
        findAlternativesSync: (g) => own.filter((t) => t.title.toLowerCase() === String(g.title).toLowerCase() && t.artist.toLowerCase() === String(g.artist).toLowerCase()).map((track) => ({ track })),
        allLocalTracks: () => [],
        knownServerTracks: () => own,
    };
}
// kaona-api's sources, each call counted.
function counted(methods) {
    const calls = {};
    const out = { isSignedIn: () => true, calls };
    for (const [name, fn] of Object.entries(methods)) out[name] = async (...a) => { calls[name] = (calls[name] || 0) + 1; return fn(...a); };
    return out;
}
const sumOf = (w) => w.parts.reduce((s, x) => s + x.p, 0) + w.fbp;

export async function recoLanesTests(test) {
    await test('pourquoi ce titre: each source’s part (rank in its list, points, learnt weight), the 👍 / 👎, the seed; the parts add up to the score', async () => {
        const OWN = [T('sub:jf:seed', 'Bonobo', 'Kerala'), T('sub:jf:baby', 'Four Tet', 'Baby'), T('sub:jf:awake', 'Tycho', 'Awake'), T('sub:jf:cirrus', 'Bonobo', 'Cirrus'), T('sub:jf:dayvan', 'Boards of Canada', 'Dayvan Cowboy')];
        const library = ownLibrary(OWN);
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        // Last.fm's songs were kept: it weighs more (×1.33).
        book.mark([['z', ['lastfm']]]); book.played('z'); book.left('z', 200, 240);
        const kaona = counted({
            lastfmTrackSimilar: () => ({ similar: [{ name: 'Awake', artist: 'Tycho' }, { name: 'Baby', artist: 'Four Tet' }] }),
            listenbrainzSimilar: () => ({ seed: { recording_mbid: 'x' }, similar: songs(['Boards of Canada', 'Dayvan Cowboy'], ['Four Tet', 'Baby'], ['Nobody He Has', 'Nothing']) }),
            listenbrainzRadio: () => ({ tracks: [] }),
            deezerSimilar: () => ({ seed: { track_id: 1, artist_id: 2, artist: 'Bonobo' }, radio: songs(['Four Tet', 'Baby'], ['Bonobo', 'Otomo'], ['Bonobo', 'Cirrus']), related: [] }),
            listenbrainzPeers: () => ({ status: 'ready', songs: [] }),
        });
        const feedback = { artistScore: (a) => (a === 'Four Tet' ? 1 : 0), disliked: () => false };
        const r = createRecommender({ library, kaona, db: memoryDb(), book, feedback, fetchImpl: null, now: () => 1234 });
        const c = await r.choices([OWN[0]]);
        const w = c.why['sub:jf:baby'];
        assert.deepEqual(w.seed, { id: 'sub:jf:seed', title: 'Kerala', artist: 'Bonobo' }, 'after which song');
        assert.deepEqual(c.seed, w.seed);
        assert.deepEqual(w.parts.map((x) => x.s), ['lastfm', 'lbsimilar', 'deezer'], 'in the order of the badge');
        assert.deepEqual(w.parts[0], { s: 'lastfm', r: 2, n: 2, p: 2, f: 1.33 }, '2 × 1.33 × (1 − ½·1/2)');
        assert.deepEqual(w.parts[1], { s: 'lbsimilar', r: 2, n: 3, p: 1.67, f: 1 });
        assert.deepEqual(w.parts[2], { s: 'deezer', r: 1, n: 3, p: 1.5, f: 1, l: { k: 'radio', artist: 'Bonobo', exact: true } });
        assert.deepEqual([w.fb, w.fbp, w.score], [1, 0.75, 5.92]);
        assert.deepEqual([w.own, w.from, w.at], [true, { kind: 'sub', name: 'NAS' }, 1234]);
        for (const [id, x] of Object.entries(c.why)) assert.ok(Math.abs(sumOf(x) - x.score) < 1e-9, id + ': the parts and the 👍 / 👎 make the score');
        assert.deepEqual(c.why['sub:jf:dayvan'].parts.map((x) => x.s), ['lbsimilar']);
        // Each lane: only what its sources named, by their points alone (and the 👍 / 👎).
        assert.deepEqual(c.lanes.lastfm, ['sub:jf:baby', 'sub:jf:awake'], 'Baby: 2 + 0.75 (👍) over Awake: 2.67');
        assert.deepEqual(c.lanes.deezer, ['sub:jf:baby', 'sub:jf:cirrus'], 'Otomo: no copy of his');
        assert.deepEqual(c.lanes.listenbrainz.slice().sort(), ['sub:jf:baby', 'sub:jf:dayvan']);
        assert.deepEqual([c.lanes.soundcloud, c.lanes.peers], [[], []]);
        assert.ok(c.lanes.mix.includes('sub:jf:cirrus') && c.why['sub:jf:cirrus'].parts.some((x) => x.s === 'artists'), 'the fallbacks in the mix only');
        assert.equal(book.by('sub:jf:baby'), null, 'choices() marks nothing in the book');
    });

    await test('pourquoi ce titre: the links — the original of a cover, like artists (Last.fm), the same artist, Jellyfin’s mix', async () => {
        const cover = T('sub:jf:c', 'Malibu', 'Come Down To Us (Burial Cover)');
        const own = [cover, T('sub:jf:m2', 'Malibu', 'Held'), T('sub:jf:b1', 'Burial', 'Archangel'), T('sub:jf:h1', 'Holly Herndon', 'Movement')];
        const library = ownLibrary(own, { mix: [T('sub:jf:j1', 'Jelly', 'Mixed')] });
        const kaona = counted({
            lastfmTrackSimilar: (v) => ({ similar: v.artist === 'Burial' ? [{ name: 'Archangel', artist: 'Burial' }, { name: 'Movement', artist: 'Holly Herndon' }] : [] }),
            lastfmArtist: (name) => ({ similar: name === 'Burial' ? [{ name: 'Holly Herndon' }] : [] }),
        });
        const c = await createRecommender({ library, kaona, db: memoryDb(), fetchImpl: null }).choices([cover]);
        const part = (id, s) => c.why[id].parts.find((x) => x.s === s);
        assert.deepEqual(part('sub:jf:b1', 'lastfm').l, { k: 'original', artist: 'Burial', title: 'Come Down To Us' }, 'Last.fm asked for the original');
        assert.deepEqual(part('sub:jf:b1', 'artists').l, { k: 'original', artist: 'Burial' });
        assert.deepEqual(part('sub:jf:h1', 'artists').l, { k: 'like', artist: 'Holly Herndon', of: 'Burial' }, 'Holly Herndon is like Burial (Last.fm)');
        assert.deepEqual(part('sub:jf:m2', 'artists').l, { k: 'same', artist: 'Malibu' });
        assert.deepEqual(part('sub:jf:j1', 'jellyfin').l, { k: 'mix' });
        assert.ok(!c.lanes.lastfm.includes('sub:jf:m2') && !c.lanes.lastfm.includes('sub:jf:j1'), 'no fallback in a lane');
    });

    await test('pourquoi ce titre: kindred listeners and the neighbours say what opened the gate for their artist', async () => {
        const OWN = [T('sub:jf:seed', 'Bonobo', 'Kerala'), T('sub:jf:awake', 'Tycho', 'Awake'), T('sub:jf:cirrus', 'Bonobo', 'Cirrus'), T('sub:jf:one', 'Metallica', 'One'), T('sub:jf:sun', 'Caribou', 'Sun'), T('sub:jf:odessa', 'Caribou', 'Odessa')];
        const db = memoryDb();
        await db.settings.set('discover:cache', { songs: [{ title: 'Odessa', artist: 'Caribou' }, { title: 'Enter Sandman', artist: 'Metallica' }] });
        const kaona = counted({
            lastfmTrackSimilar: () => ({ similar: [{ name: 'Dive', artist: 'Tycho' }] }),
            deezerSimilar: () => ({ seed: { track_id: 9, artist_id: 2 }, radio: [], related: [{ name: 'Caribou' }] }),
            listenbrainzPeers: () => ({ status: 'ready', songs: songs(['Metallica', 'One'], ['Tycho', 'Awake'], ['Caribou', 'Sun'], ['Bonobo', 'Cirrus']) }),
        });
        const c = await createRecommender({ library: ownLibrary(OWN), kaona, db, fetchImpl: null }).choices([OWN[0]]);
        const link = (id, s) => c.why[id].parts.find((x) => x.s === s).l;
        assert.deepEqual(link('sub:jf:awake', 'lbpeers'), { k: 'near', artist: 'Bonobo', gate: ['lastfm'] }, 'Tycho: Last.fm named him');
        assert.deepEqual(link('sub:jf:sun', 'lbpeers'), { k: 'near', artist: 'Bonobo', gate: ['deezerRelated'] }, 'Caribou: Deezer’s related artist');
        assert.deepEqual(link('sub:jf:cirrus', 'lbpeers'), { k: 'near', artist: 'Bonobo', gate: ['seed'] }, 'the seed’s own artist');
        assert.deepEqual(link('sub:jf:odessa', 'neighbours'), { k: 'near', artist: 'Bonobo', gate: ['deezerRelated'] });
        assert.ok(!c.why['sub:jf:one'], 'Metallica: no gate, no card');
        assert.deepEqual(c.lanes.peers.slice().sort(), ['sub:jf:awake', 'sub:jf:cirrus', 'sub:jf:sun']);
        assert.deepEqual(c.lanes.neighbours, ['sub:jf:odessa'], 'the neighbours: their own lane');
    });

    // A wave with every source: enough songs he can play, so no fallback (random) comes in.
    const SEED = T('sub:jf:9', 'Seed', 'Song');
    const RICH = [SEED, ...Array.from({ length: 10 }, (_, i) => T('sub:jf:o' + i, 'Artist ' + (i % 6), 'Title ' + i))];
    const SC = { 'sub:sc:seed': [T('sub:sc:r1', 'Artist 0', 'Title 0', { service: 'soundcloud', source: 'soundcloud' }), T('sub:sc:r2', 'Emancipator', 'Soon', { service: 'soundcloud', source: 'soundcloud' }), T('sub:sc:r3', 'Bluewerks', 'Lull', { service: 'soundcloud', source: 'soundcloud' })] };
    const richSetup = (db = memoryDb()) => {
        const library = ownLibrary(RICH, { sc: SC });
        const kaona = counted({
            lastfmTrackSimilar: () => ({ similar: RICH.slice(1, 8).map((t) => ({ name: t.title, artist: t.artist })) }),
            listenbrainzSimilar: () => ({ seed: { recording_mbid: 'x' }, similar: songs(['Artist 1', 'Title 1'], ['Artist 2', 'Title 8'], ['Nobody', 'Nothing']) }),
            listenbrainzRadio: () => ({ tracks: songs(['Artist 3', 'Title 9'], ['Artist 3', 'Title 3']) }),
            deezerSimilar: () => ({ seed: { track_id: 7, artist_id: 1 }, radio: songs(['Artist 4', 'Title 4'], ['Artist 5', 'Title 5']), related: [{ name: 'Artist 2' }] }),
            listenbrainzPeers: () => ({ status: 'ready', songs: songs(['Artist 2', 'Title 2'], ['Stranger', 'Off Topic']) }),
            lastfmArtist: () => ({ similar: [] }),
            // No longer a source (Lucas, 13 nov.): must never be asked (below).
            discogsSimilar: () => ({ configured: true, songs: songs(['Artist 5', 'Title 5']).map((x) => ({ ...x, by: 'label', label: 'Warp', year: 2019 })) }),
        });
        const book = createSuggestionBook({ db: memoryDb() });
        return { library, kaona, book, r: createRecommender({ library, kaona, db, book, fetchImpl: null, now: () => 42 }) };
    };

    await test('suites au choix: the mix is next() exactly, each lane holds only its sources’ songs, and no request more', async () => {
        // The neighbours (Découvrir's cache) play a song of a near artist.
        const withNeighbours = async () => { const db = memoryDb(); await db.settings.set('discover:cache', { songs: [{ title: 'Title 8', artist: 'Artist 2' }] }); return db; };
        const a = richSetup(await withNeighbours());
        const b = richSetup(await withNeighbours());
        await a.book.load(); await b.book.load();
        const avoid = new Set(['sub:jf:o6']);
        const ids = await a.r.next([SEED], { avoid });
        const c = await b.r.choices([SEED], { avoid });
        assert.ok(ids.length >= 8, 'enough: no fallback');
        assert.deepEqual(c.lanes.mix, ids, 'the mix is what next() gives');
        assert.deepEqual(b.kaona.calls, a.kaona.calls, 'the same kaona-api calls');
        assert.deepEqual(b.library.calls, a.library.calls, 'the same SoundCloud search and related songs, no Jellyfin mix');
        assert.deepEqual(b.library.calls, { search: 1, related: 1, mix: 0 });
        assert.equal(a.kaona.calls.lastfmArtist, undefined);
        // next() marks the mix in the book, with its cards; choices() nothing.
        assert.deepEqual(a.book.why(ids[0]), c.why[ids[0]]);
        assert.deepEqual(a.book.by(ids[0]), c.why[ids[0]].parts.map((x) => x.s));
        assert.equal(b.book.by(ids[0]), null);
        assert.deepEqual(Object.keys(c.lanes), ['mix', ...Object.keys(RECO_LANES)]);
        // Lucas, 13 nov.: « on peut arrêter avec les suggestions de Discogs ».
        assert.equal(a.kaona.calls.discogsSimilar, undefined, 'Discogs is not asked');
        assert.ok(!('discogs' in c.lanes) && !LANE_ORDER.includes('discogs'), 'no Discogs lane');
        assert.ok(Object.values(c.why).every((w) => w.parts.every((x) => x.s !== 'discogs')), 'no song by Discogs');
        for (const [lane, srcs] of Object.entries(RECO_LANES)) {
            assert.ok(c.lanes[lane].length > 0, lane + ': something');
            for (const id of c.lanes[lane]) assert.ok(c.why[id].parts.some((x) => srcs.includes(x.s)), `${lane}: ${id} named by one of ${srcs}`);
            const artist = (id) => (a.library.getTrackSync(id) || {}).artist;
            const per = new Map();
            for (const id of c.lanes[lane]) per.set(artist(id), (per.get(artist(id)) || 0) + 1);
            assert.ok([...per.values()].every((k) => k <= 2), lane + ': two at most of one artist');
            assert.ok(!c.lanes[lane].includes('sub:jf:o6'), lane + ': nothing of `avoid`');
        }
        assert.ok(c.lanes.soundcloud.includes('sub:sc:r2'), 'SoundCloud’s discovery, playable in full');
        assert.ok(c.lanes.soundcloud.includes('sub:jf:o0') && !c.lanes.soundcloud.includes('sub:sc:r1'), 'his own copy before SoundCloud’s');
        assert.deepEqual(c.lanes.peers, ['sub:jf:o2'], 'a kindred listener’s song of a near artist, not the stranger');
        assert.deepEqual(c.lanes.listenbrainz.slice().sort(), ['sub:jf:o1', 'sub:jf:o3', 'sub:jf:o8', 'sub:jf:o9']);
        assert.ok(c.why['sub:sc:r2'].own === false && c.why['sub:sc:r2'].from.name === 'SoundCloud', 'a discovery');

        // « kept »: SoundCloud from what is known only. The same session: its related songs, no request.
        const before = { ...a.library.calls };
        const kept = await a.r.choices([SEED], { soundcloud: 'kept' });
        assert.deepEqual(a.library.calls, before, 'no search, no related songs asked');
        assert.ok(kept.lanes.soundcloud.includes('sub:sc:r2'));
        // Nothing known of this song on SoundCloud: nothing asked, an empty lane.
        const fresh = richSetup();
        const k2 = await fresh.r.choices([SEED], { soundcloud: 'kept' });
        assert.deepEqual([fresh.library.calls.search, fresh.library.calls.related], [0, 0]);
        assert.deepEqual(k2.lanes.soundcloud, []);
        assert.ok(k2.lanes.lastfm.length > 0, 'the other sources as they are');
    });

    await test('pourquoi ce titre: the book keeps the cards of the songs added (the 600 newest, as many as the badges), reloads them, never on the account; an older badge has none', async () => {
        const db = memoryDb();
        const book = createSuggestionBook({ db });
        await book.load();
        const card = (i) => ({ seed: { id: 's', title: 'Seed', artist: 'A' }, parts: [{ s: 'lastfm', r: 1, n: 10, p: 2, f: 1 }], fb: 0, fbp: 0, score: 2, own: true, from: { kind: 'sub', name: 'NAS' }, at: i });
        const pairs = [];
        const whys = {};
        for (let i = 0; i < 620; i++) { pairs.push(['id' + i, ['lastfm']]); whys['id' + i] = card(i); }
        book.mark(pairs, whys);
        assert.equal(book.why('id0'), null, 'the oldest go');
        assert.equal(book.label('id0'), '', 'its badge with it');
        assert.deepEqual(book.why('id319'), card(319), 'a badge of these days keeps its card');
        assert.equal(book.label('id319'), 'Last.fm');
        for (let i = 0; i < 620; i++) assert.equal(!!book.label('id' + i), !!book.why('id' + i), 'id' + i + ': a badge and its card go together');
        // Marked again: the newest now.
        book.mark([['id20', ['lastfm']]], { id20: card(999) });
        // Shown in a lane, not added: for the moment only.
        book.show({ lane1: card(7) });
        assert.deepEqual(book.why('lane1'), card(7));
        await wait(1100);
        const kept = await db.settings.get('reco:why');
        assert.equal(Object.keys(kept).length, 600);
        assert.equal(Object.keys(await db.settings.get('reco:by')).length, 600);
        assert.equal(Object.keys(kept).at(-1), 'id20');
        assert.ok(!('lane1' in kept) && !('id0' in kept));
        const again = createSuggestionBook({ db });
        await again.load();
        assert.deepEqual(again.why('id20'), card(999));
        assert.equal(again.why('lane1'), null);
        assert.equal(again.label('id20'), 'Last.fm');
        // A badge from before the cards: the label, no card.
        const old = memoryDb();
        await old.settings.set('reco:by', { x: ['lastfm', 'soundcloud'] });
        const b2 = createSuggestionBook({ db: old });
        await b2.load();
        assert.equal(b2.label('x'), 'Last.fm + SoundCloud');
        assert.equal(b2.why('x'), null);
        // Shown since in a lane of another wave: that card is not its badge's.
        b2.show({ x: card(5), y: card(6) });
        assert.equal(b2.why('x'), null, 'the badge says SoundCloud: no card of another suggestion');
        assert.deepEqual(b2.why('y'), card(6), 'a song with no badge: the lane’s card for the moment');
        assert.ok(!SHARED_SETTINGS.some((k) => k.startsWith('reco:')), 'the book stays on this device');
    });

    // The controller, on the real engine: lanes of a fake recommender, each id a song.
    const host = { getTrackSync: (id) => ({ id, title: id, artist: 'Artist ' + id, streamUrl: 'x.mp3' }), resolveTrack: async (id) => ({ id, title: id, artist: 'Artist ' + id, streamUrl: 'x.mp3' }) };
    const lib = { getTrackSync: (id) => host.getTrackSync(id) };
    const cardsOf = (lanes) => Object.fromEntries(Object.entries(lanes).flatMap(([k, ids]) => ids.map((id) => [id, { seed: {}, parts: [{ s: k === 'mix' || k === 'radio' ? 'lastfm' : RECO_LANES[k][0], r: 1, n: 1, p: 1, f: 1 }], fb: 0, fbp: 0, score: 1, own: true, from: { kind: '', name: '' }, at: 0 }])));
    const lanesOf = (o) => ({ mix: [], soundcloud: [], lastfm: [], listenbrainz: [], deezer: [], peers: [], ...o });
    const fakeReco = (waves, hold = null) => {
        const asked = [];
        return {
            asked, nameKey: (a, t) => a + '|' + t,
            choices: async (seeds, opts) => {
                asked.push({ seeds: seeds.map((s) => s.id), opts });
                if (hold) await hold;
                const lanes = lanesOf(waves[Math.min(asked.length - 1, waves.length - 1)]);
                return { lanes, why: cardsOf(lanes), seed: { id: seeds.at(-1).id, title: seeds.at(-1).title, artist: seeds.at(-1).artist } };
            },
        };
    };

    await test('suites au choix: a song he took out of the list is not offered again, by a lane nor by its count', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco = fakeReco([{ mix: ['m1', 'own1', 'm2'], deezer: ['own1', 'd1'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib });
        engine.playTracks(['own0', 'own1', 'own2'], 0, 'album:x', 'X');
        engine.removeFromNext(0); // own1
        engine.next();
        await until(() => engine.queue().next.length > 1);
        assert.ok(reco.asked[0].opts.avoid.has('own1'));
        assert.deepEqual(engine.queue().next, ['m1', 'm2']);
        assert.deepEqual(autoplay.choices().lanes.map((x) => [x.key, x.count]), [['mix', 2], ['deezer', 1]]);
        autoplay.stop();
    });

    await test('suites au choix: choose() puts another lane in place of the suite’s songs only (the song playing, the queue by hand, the list’s own songs stay), it goes on with it, a list started again goes back to the mix', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const reco = fakeReco([
            { mix: ['m1', 'm2', 'm3'], soundcloud: ['s1', 's2'], lastfm: ['m2'] },
            { mix: ['m4', 'm5'], soundcloud: ['s3', 's4'] },
            { mix: ['m6', 'm7'], soundcloud: ['s5', 's6'] },
        ]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib, book });
        const told = [];
        autoplay.onChange((what, c) => told.push([what, c ? c.current : null]));
        engine.playTracks(['own0', 'own1'], 0, 'album:x', 'X');
        await until(() => engine.queue().next.length > 1);
        assert.deepEqual(engine.queue().next, ['own1', 'm1', 'm2', 'm3'], 'the mix added');
        let c = autoplay.choices();
        assert.deepEqual(c.lanes.map((x) => [x.key, x.count]), [['mix', 3], ['soundcloud', 2], ['lastfm', 1]]);
        assert.deepEqual([c.current, c.chosen, c.pending, c.radio], ['mix', '', false, false]);
        assert.equal(c.seed.id, 'own1', 'the newest seed');
        assert.deepEqual(told.at(-1), ['choices', 'mix'], 'told when the lanes came');
        assert.deepEqual(book.by('m1'), ['lastfm']);
        assert.equal(book.why('m1').lane, undefined, 'the mix: no lane said');
        assert.ok(book.why('s1'), 'a lane’s song shown: its card for the moment');
        assert.equal(book.by('s1'), null, 'not added: not in the badges');

        engine.addToQueue(['q1']);
        assert.equal(autoplay.choose('nope'), 0, 'a lane not offered');
        assert.equal(autoplay.choose('soundcloud'), 2, 'its two songs (the mix after them not counted)');
        assert.equal(engine.state().track, 'own0', 'the song playing stays');
        assert.deepEqual(engine.queue().queue, ['q1'], 'the queue by hand stays');
        assert.deepEqual(engine.queue().next, ['own1', 's1', 's2', 'm1'], 'the list’s own song stays, the suite’s replaced, the mix after it as many as before');
        assert.deepEqual(told.at(-1), ['chosen', 'soundcloud']);
        assert.deepEqual([autoplay.choices().current, autoplay.choices().chosen], ['soundcloud', 'soundcloud']);
        assert.deepEqual(book.by('s1'), ['soundcloud'], 'added: marked');
        assert.equal(book.why('s1').lane, 'soundcloud', 'the card says the lane chosen');
        assert.equal(book.why('m1').lane, undefined, 'the mix after it: no lane said');
        assert.equal(reco.asked.length, 1, 'no wave at the click');

        // The chosen lane goes on at the next list end of this context.
        engine.next(); engine.next(); engine.next(); engine.next(); // q1, own1, s1, s2
        assert.equal(engine.state().track, 's2');
        await until(() => engine.queue().next.length > 1);
        assert.deepEqual(engine.queue().next, ['m1', 's3', 's4'], 'SoundCloud again');
        assert.equal(autoplay.choices().current, 'soundcloud');
        assert.equal(reco.asked.length, 2);
        // Back to the mix by hand: the songs played stay behind.
        assert.equal(autoplay.choose('mix'), 2);
        assert.deepEqual(engine.queue().next, ['m4', 'm5']);
        assert.equal(engine.state().track, 's2');
        engine.prev();
        assert.equal(engine.state().track, 's1', 'the played ones are still there');

        // The same album started again: another list, back to the mix.
        engine.next();
        assert.equal(autoplay.choose('soundcloud'), 2);
        engine.playTracks(['n0'], 0, 'album:x', 'X');
        assert.equal(autoplay.choices(), null, 'its lanes are its own');
        assert.deepEqual(told.at(-1), ['choices', null]);
        await until(() => engine.queue().next.length > 0);
        assert.deepEqual(engine.queue().next, ['m6', 'm7'], 'the mix, not SoundCloud');
        assert.deepEqual([autoplay.choices().current, autoplay.choices().chosen], ['mix', '']);
        autoplay.stop();
    });

    await test('suites au choix: a song’s radio is the lane « radio », the others worked out in the background (SoundCloud from what is known only), chosen in its place, then going on', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        let release;
        const hold = new Promise((r) => { release = r; });
        const reco = fakeReco([
            { mix: ['x1', 'x2'], lastfm: ['l1', 'l2', 'l3'], deezer: ['d1'] },
            { mix: ['x3'], lastfm: ['l4', 'l5'] },
        ], hold);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib, book: null });
        const told = [];
        autoplay.onChange((what, c) => told.push([what, c && c.pending]));
        const r = { ids: ['seed', 'r1', 'r2', 'r3'], key: 'radio:seed', title: 'Radio' };
        engine.playTracks(r.ids, 0, r.key, r.title);
        const asked = autoplay.radio(host.getTrackSync('seed'), r);
        assert.equal(engine.state().track, 'seed', 'the radio plays at once');
        let c = autoplay.choices();
        assert.deepEqual([c.pending, c.radio, c.current], [true, true, 'radio']);
        assert.deepEqual(c.lanes.map((x) => x.key), ['radio']);
        assert.deepEqual(told.at(-1), ['choices', true]);
        release();
        c = await asked;
        assert.deepEqual(c.lanes.map((x) => [x.key, x.count]), [['radio', 3], ['mix', 2], ['lastfm', 3], ['deezer', 1]]);
        assert.equal(c.pending, false);
        assert.deepEqual(told.at(-1), ['choices', false]);
        assert.deepEqual(reco.asked[0].seeds, ['seed']);
        assert.equal(reco.asked[0].opts.soundcloud, 'kept', 'no SoundCloud search nor request more for a radio');
        assert.ok(reco.asked[0].opts.avoid.has('seed'));
        assert.deepEqual(LANE_ORDER.filter((k) => c.lanes.some((x) => x.key === k)), c.lanes.map((x) => x.key), 'in the lanes’ order');

        engine.addToQueue(['u1']);
        assert.equal(autoplay.choose('lastfm'), 3);
        assert.deepEqual(engine.queue().next, ['l1', 'l2', 'l3'], 'the radio’s songs give way');
        assert.deepEqual([engine.state().track, engine.queue().queue], ['seed', ['u1']]);
        assert.equal(autoplay.choose('radio'), 3);
        assert.deepEqual(engine.queue().next, ['r1', 'r2', 'r3'], 'and come back');
        autoplay.choose('lastfm');
        engine.next(); engine.next(); engine.next(); // u1, l1, l2
        await until(() => engine.queue().next.length > 1);
        assert.deepEqual(engine.queue().next, ['l3', 'l4', 'l5'], 'Last.fm goes on at the radio’s end');
        assert.equal(reco.asked[1].opts.soundcloud, undefined, 'a list end asks as before');
        // Another list while a radio works out its lanes: nothing of them shows in it.
        let release2;
        const reco2 = fakeReco([{ mix: ['y1'] }], new Promise((res) => { release2 = res; }));
        const engine2 = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const ap2 = createAutoplay({ player: engine2, recommender: reco2, db: memoryDb(), library: lib });
        engine2.playTracks(['seed', 'r1', 'r2'], 0, 'radio:seed', 'Radio');
        const late = ap2.radio(host.getTrackSync('seed'), { ids: ['seed', 'r1', 'r2'], key: 'radio:seed' });
        engine2.playTracks(['a', 'b', 'c'], 0, 'album:y', 'Y');
        release2();
        assert.equal(await late, null);
        assert.equal(ap2.choices(), null);
        autoplay.stop(); ap2.stop();
    });

    await test('découvrir: choices({ names }) gives each lane its names, played or not — the ones he has nowhere first, his copies after — and the lanes as without', async () => {
        const a = richSetup();
        const b = richSetup();
        const plain = await a.r.choices([SEED]);
        const c = await b.r.choices([SEED], { names: 30 });
        assert.deepEqual(c.lanes, plain.lanes, 'the lanes unchanged');
        const lb = c.names.listenbrainz;
        const nobody = lb.find((x) => x.artist === 'Nobody');
        assert.ok(nobody && nobody.own === '' && nobody.sc === '', 'a name he has nowhere is kept, as a name');
        assert.ok(lb.findIndex((x) => x.own) > lb.indexOf(nobody), 'his copies after');
        assert.ok(lb.filter((x) => x.own).every((x) => a.library.getTrackSync(x.own)), 'his copy by its id');
        assert.ok(c.nameWhy[nobody.key].parts.some((x) => x.s === 'lbsimilar'), 'its card says where it came from');
        assert.ok(c.counts && typeof c.counts.lastfm === 'number');
        assert.equal(plain.names, undefined, 'without the option, nothing more');
        // SoundCloud pausing Kaona (a 429): its songs keep their id, they play once it ends.
        const p = richSetup();
        const playable = p.library.isPlayable;
        p.library.isPlayable = (t) => !!t && t.service !== 'soundcloud' && playable(t);
        const paused = await p.r.choices([SEED], { names: 30 });
        const scNames = Object.values(paused.names).flat().filter((x) => x.sc);
        assert.ok(scNames.length && scNames.every((x) => x.sc.startsWith('sub:sc:')), 'SoundCloud’s songs, not names to search');
    });

    await test('👍 / 👎 de la file: suggested() for the songs put in only; dismiss() takes a song out, the lane’s next one at the end in its place, or nothing in its place', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const reco = fakeReco([{ mix: ['m1', 'm2', 'm3'], soundcloud: ['s1', 's2', 's3'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib, book });
        engine.playTracks(['own0', 'own1'], 0, 'album:x', 'X');
        await until(() => engine.queue().next.length > 1);
        assert.deepEqual(engine.queue().next, ['own1', 'm1', 'm2', 'm3']);
        assert.equal(autoplay.suggested('m2'), true);
        assert.equal(autoplay.suggested('own1'), false, 'the list’s own song: no thumbs');
        assert.equal(autoplay.suggested('s1'), false, 'shown in a lane, not put in');
        assert.equal(autoplay.dismiss('own1'), '', 'not a suggestion: nothing done');
        assert.deepEqual(engine.queue().next, ['own1', 'm1', 'm2', 'm3']);
        // The mix has no other song: m2 leaves, nothing in its place.
        assert.equal(autoplay.dismiss('m2'), '');
        assert.deepEqual(engine.queue().next, ['own1', 'm1', 'm3']);
        assert.equal(autoplay.suggested('m2'), false);
        // SoundCloud chosen: s2 out, s3 comes (s1 is there already).
        assert.equal(autoplay.choose('soundcloud'), 3);
        assert.deepEqual(engine.queue().next.slice(0, 4), ['own1', 's1', 's2', 's3']);
        engine.extend && engine.queue();
        autoplay.choose('mix');
        autoplay.choose('soundcloud');
        const next = engine.queue().next;
        const victim = next.find((id) => id.startsWith('s'));
        const put = autoplay.dismiss(victim);
        assert.ok(!engine.queue().next.includes(victim), 'taken out');
        if (put) assert.ok(engine.queue().next.includes(put) && book.by(put), 'its replacement put in and marked');
        assert.equal(engine.state().track, 'own0', 'the song playing stays');
        assert.equal(reco.asked.length, 1, 'no wave for a 👎');
        autoplay.stop();
    });

    await test('lecteur: dropUpcoming takes the titles not reached yet out, nothing in their place, the one playing and the played ones stay', async () => {
        const e = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        let told = 0;
        e.on(() => { told++; });
        e.playTracks(['t0', 't1', 't2', 't3'], 1, 'album:a', 'A');
        const before = told;
        assert.equal(e.dropUpcoming(['t0', 't1', 't3', 'zz']), 1, 't0 played, t1 playing: only t3');
        assert.equal(told, before + 1);
        assert.deepEqual(e.queue().next, ['t2']);
        assert.equal(e.state().track, 't1');
        assert.equal(e.dropUpcoming(['zz']), 0);
        assert.equal(told, before + 1, 'nothing left: nothing told');
        e.prev();
        assert.equal(e.state().track, 't0');
    });

    await test('lecteur: replaceUpcoming takes out the titles not reached yet and adds others, the one playing, the played ones and the queue kept; one change told; ctx.run counts the lists', async () => {
        const e = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        let told = 0;
        e.on(() => { told++; });
        e.playTracks(['t0', 't1'], 0, 'album:a', 'A');
        assert.equal(e.extend(['a1', 'a2', 'a3']), 3);
        e.next(); e.next();
        assert.equal(e.state().track, 'a1');
        e.addToQueue(['u2']);
        const before = told;
        assert.deepEqual(e.replaceUpcoming(['a1', 'a2', 'a3', 't0'], ['b1', 'b2', 't0', 'b1']), { removed: 2, added: 2, ids: ['b1', 'b2'] });
        assert.equal(told, before + 1, 'one change told');
        assert.equal(e.state().track, 'a1', 'the title playing stays');
        assert.deepEqual(e.queue().queue, ['u2']);
        assert.deepEqual(e.queue().next, ['b1', 'b2'], 't0 is in the list already');
        assert.deepEqual(e.replaceUpcoming(['zz'], []), { removed: 0, added: 0, ids: [] });
        assert.equal(told, before + 1, 'nothing changed: nothing told');
        // None of the new ones can come in (in the list already): the ones to replace stay.
        assert.deepEqual(e.replaceUpcoming(['b1', 'b2'], ['t0', 'a1']), { removed: 0, added: 0, ids: [] });
        assert.deepEqual(e.queue().next, ['b1', 'b2'], 'nothing taken out for nothing');
        assert.equal(told, before + 1);
        assert.deepEqual(e.contextIds(), ['t0', 't1', 'a1', 'b1', 'b2'], 'the whole list, played or not');
        e.removeFromQueue(0);
        e.prev();
        assert.equal(e.state().track, 't1', 'the played ones stay');
        const run = e.state().ctx.run;
        e.playTracks(['t0'], 0, 'album:a', 'A');
        assert.equal(e.state().ctx.run, run + 1, 'the same key played again: another list');
        assert.equal(e.queue().ctx.run, run + 1);
    });

    await test('lecteur: replaceUpcoming in shuffle keeps the drawn order of the others, the heard titles, and comes back so after a restart', async () => {
        const had = globalThis.localStorage;
        globalThis.localStorage = memoryStorage();
        try {
            const s = createEngine({ host, options: { storageKey: 'mp-lanes', mediaSession: false } });
            const list = Array.from({ length: 8 }, (_, i) => 'local:s' + i);
            s.playTracks(list, 0, 'pl:s', 'S', { shuffle: true, random: true });
            s.extend(['a1', 'a2', 'a3']);
            const heard = [s.state().track];
            s.next(); heard.push(s.state().track);
            s.next(); heard.push(s.state().track);
            const others = s.queue().next.filter((id) => !id.startsWith('a'));
            assert.equal(others.length, 5);
            s.replaceUpcoming(['a1', 'a2', 'a3'], ['b1', 'b2']);
            const up = s.queue().next;
            assert.deepEqual(up, [...others, 'b1', 'b2'], 'the others in their drawn order, the new lane after them');
            assert.equal(s.state().shuffle, true);
            assert.equal(s.state().track, heard[2]);
            await wait(1700);
            const bag = JSON.parse(globalThis.localStorage.getItem('mp-lanes:heard'))['pl:s'];
            assert.deepEqual(bag, heard, 'the titles heard in the context, none of the new ones');
            const again = createEngine({ host, options: { storageKey: 'mp-lanes', mediaSession: false } });
            assert.deepEqual(again.queue().next, up, 'kept as it is now');
            assert.equal(again.state().track, heard[2]);
        } finally { globalThis.localStorage = had; }
    });

    await test('lecteur: replaceUpcoming takes out a copy, further in the list, of the song playing from the queue (it would play again right after)', async () => {
        const d = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        d.playTracks(['t0', 't1'], 0, 'album:d', 'D');
        d.extend(['m1', 'm2', 'm3']);
        // « Lire » on a row of the queue: from the queue by hand, still in the list after it.
        d.playNext(['m2']);
        d.next();
        assert.deepEqual([d.state().track, d.state().from], ['m2', 'queue']);
        assert.deepEqual(d.replaceUpcoming(['m1', 'm2', 'm3'], ['s1', 's2']), { removed: 3, added: 2, ids: ['s1', 's2'] });
        assert.equal(d.state().track, 'm2', 'the song playing stays');
        assert.deepEqual(d.queue().next, ['t1', 's1', 's2'], 'and does not come again');
        // Played from the list itself: it stays where it is.
        d.next(); d.next();
        assert.equal(d.state().track, 's1');
        assert.deepEqual(d.replaceUpcoming(['s1', 's2'], ['z1']), { removed: 1, added: 1, ids: ['z1'] });
        assert.deepEqual([d.state().track, d.queue().next], ['s1', ['z1']]);
    });

    await test('suites au choix: a lane chosen that gives a song or two goes on with the mix of the same wave after its songs, as many as the mix alone: no wave of requests at each song', async () => {
        const run = async (lane) => {
            const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
            const book = createSuggestionBook({ db: memoryDb() });
            await book.load();
            // Each wave: six songs in the mix, one of Deezer (his own only), all new.
            const reco = fakeReco(Array.from({ length: 60 }, (_, w) => ({ mix: Array.from({ length: 6 }, (_, k) => `w${w}m${k}`), deezer: [`w${w}d`] })));
            const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib, book });
            engine.playTracks(['own0', 'own1'], 0, 'album:z', 'Z');
            await until(() => engine.queue().next.length > 1);
            if (lane) {
                assert.equal(autoplay.choose(lane), 1);
                assert.deepEqual(engine.queue().next, ['own1', 'w0d', 'w0m0', 'w0m1', 'w0m2', 'w0m3', 'w0m4'], 'its song, then the mix of its wave: six, as the mix alone');
            }
            for (let i = 0; i < 24; i++) { engine.next(); await wait(2); }
            const chips = autoplay.choices();
            autoplay.stop();
            return { reco, engine, chips, book };
        };
        const mix = await run('');
        const dz = await run('deezer');
        assert.ok(mix.reco.asked.length <= 6, 'the mix: a wave every six songs (' + mix.reco.asked.length + ')');
        assert.ok(dz.reco.asked.length <= mix.reco.asked.length, `Deezer chosen: as many waves as the mix (${dz.reco.asked.length} for ${mix.reco.asked.length})`);
        // Deezer's song first, then the mix of its wave; Deezer still the lane.
        const list = dz.engine.contextIds();
        const at = list.indexOf('w1d');
        assert.deepEqual(list.slice(at, at + 7), ['w1d', 'w1m0', 'w1m1', 'w1m2', 'w1m3', 'w1m4', 'w2d'], 'its song, then five of the mix of its wave: six, as the mix alone');
        const w = 'w1';
        assert.deepEqual([dz.chips.current, dz.chips.chosen], ['deezer', 'deezer'], 'the lane goes on');
        assert.equal(dz.book.why(w + 'd').lane, 'deezer', 'its card says the lane chosen');
        assert.equal(dz.book.why(w + 'm0').lane, undefined, 'the mix’s songs say none');
    });

    await test('suites au choix: a lane of the list’s own songs (before where it started, or after a restart) is not offered; choosing it changes nothing and the music goes on', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const reco = fakeReco([{ mix: ['x1', 'x2'], deezer: ['p1', 'p2'], lastfm: ['p3', 'l1'] }, { mix: ['x3', 'x4'], deezer: ['p1', 'p2'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib, book });
        // A click on the album's fourth song: the list starts there.
        const P = ['p1', 'p2', 'p3', 'p4', 'p5'];
        engine.playTracks(P, 3, 'album:bonobo', 'Bonobo');
        await until(() => engine.queue().next.length > 1);
        assert.deepEqual(engine.queue().next, ['p5', 'x1', 'x2']);
        assert.ok(P.every((id) => reco.asked[0].opts.avoid.has(id)), 'the whole list kept out of the wave');
        const c = autoplay.choices();
        assert.deepEqual(c.lanes.map((x) => [x.key, x.count]), [['mix', 2], ['lastfm', 1]], 'Deezer: the album’s songs only; Last.fm: one of its own');
        assert.equal(autoplay.choose('deezer'), 0);
        assert.deepEqual(engine.queue().next, ['p5', 'x1', 'x2'], 'nothing taken out');
        assert.deepEqual([autoplay.choices().current, autoplay.choices().chosen], ['mix', ''], 'nothing chosen');
        assert.equal(autoplay.choose('lastfm'), 1);
        assert.deepEqual(engine.queue().next, ['p5', 'l1', 'x1'], 'its song, then the mix as many as before');
        assert.equal(book.by('p3'), null, 'the album’s song gets no badge');
        await wait(20);
        assert.equal(reco.asked.length, 1, 'no wave asked again for nothing');
        autoplay.stop();
    });

    await test('suites au choix: a song of the list a wave names stays the list’s — choosing a lane after going back never takes it out', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco = fakeReco([{ mix: ['a1', 'm1', 'm2'], soundcloud: ['s1', 's2'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib });
        const A = ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'];
        engine.playTracks(A, 4, 'album:a', 'A');
        await until(() => engine.queue().next.length > 1);
        assert.deepEqual(engine.queue().next, ['a5', 'm1', 'm2']);
        assert.deepEqual(autoplay.choices().lanes.find((x) => x.key === 'mix').ids, ['m1', 'm2'], 'a1 is the album’s, not the suite’s');
        for (let i = 0; i < 4; i++) engine.prev();
        assert.equal(engine.state().track, 'a0');
        assert.equal(autoplay.choose('soundcloud'), 2);
        assert.deepEqual(engine.queue().next, ['a1', 'a2', 'a3', 'a4', 'a5', 's1', 's2'], 'the album whole, the suite replaced');
        autoplay.stop();
    });

    await test('suite automatique: a wave thrown away (another list started meanwhile) is followed by the new list’s own end once done — the music goes on, one wave at a time', async () => {
        let release;
        const hold = new Promise((r) => { release = r; });
        const reco = fakeReco([{ mix: ['a1', 'a2'] }, { mix: ['b1', 'b2', 'b3'] }], hold);
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib });
        engine.playTracks(['a', 'b'], 0, 'album:a', 'A');
        await wait(5);
        assert.equal(reco.asked.length, 1, 'a wave at work');
        // A song alone (the search, « Récents »), while the sources still answer.
        engine.playTracks(['solo'], 0, 'track', '');
        await wait(5);
        assert.equal(reco.asked.length, 1, 'one wave at a time: its own list end waits for the one at work');
        release();
        await until(() => engine.queue().next.length > 0);
        assert.equal(engine.state().track, 'solo');
        assert.deepEqual(engine.queue().next, ['b1', 'b2', 'b3'], 'its own list end, worked on');
        assert.equal(reco.asked.length, 2);
        assert.equal(reco.asked[1].seeds.at(-1), 'solo');
        autoplay.stop();
    });

    await test('suite automatique: five songs alone started one after another while the sources answer ask one wave, then one for the song playing (not one each, thrown away)', async () => {
        let release;
        const hold = new Promise((r) => { release = r; });
        const reco = fakeReco([{ mix: ['x1', 'x2'] }, { mix: ['e1', 'e2', 'e3'] }], hold);
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib });
        for (const s of ['a', 'b', 'c', 'd', 'e']) { engine.playTracks([s], 0, 'track', s); await wait(5); }
        assert.equal(reco.asked.length, 1, 'one wave at work, whatever the list');
        release();
        await until(() => engine.queue().next.length > 0);
        await wait(20);
        assert.equal(engine.state().track, 'e');
        assert.deepEqual(engine.queue().next, ['e1', 'e2', 'e3'], 'the list playing’s own end');
        assert.equal(reco.asked.length, 2);
        assert.equal(reco.asked[1].seeds.at(-1), 'e');
        autoplay.stop();
    });

    await test('suites au choix: a song’s radio asks nothing while « Suite automatique » is off; one of a song or two leaves its lanes to its list end (one wave)', async () => {
        const db = memoryDb();
        await db.settings.set('autoplay:on', false);
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco = fakeReco([{ mix: ['x1'], lastfm: ['l1'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db, library: lib });
        await autoplay.refresh();
        const r = { ids: ['seed', 'r1', 'r2', 'r3'], key: 'radio:seed' };
        engine.playTracks(r.ids, 0, r.key, 'Radio');
        assert.equal(await autoplay.radio(host.getTrackSync('seed'), r), null);
        await wait(20);
        assert.equal(reco.asked.length, 0, 'off: nothing asked');
        assert.equal(autoplay.choices(), null);
        autoplay.stop();
        // A radio of one song more: its list end comes at once.
        const e2 = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco2 = fakeReco([{ mix: ['x1', 'x2'], lastfm: ['l1', 'l2'] }]);
        const ap2 = createAutoplay({ player: e2, recommender: reco2, db: memoryDb(), library: lib });
        const r2 = { ids: ['solo', 'r1'], key: 'radio:solo' };
        e2.playTracks(r2.ids, 0, r2.key, 'Radio');
        const out = await ap2.radio(host.getTrackSync('solo'), r2);
        assert.ok(out, 'its list end works them out, and says them once done (the toast « … suites au choix »)');
        assert.deepEqual(out.lanes.filter((x) => x.key !== 'radio').map((x) => x.key), ['mix', 'lastfm']);
        await until(() => e2.queue().next.length > 1);
        await wait(20);
        assert.equal(reco2.asked.length, 1, 'one wave, not two');
        assert.deepEqual(e2.queue().next, ['r1', 'x1', 'x2']);
        const c = ap2.choices();
        assert.deepEqual([c.radio, c.pending, c.current], [true, false, 'mix']);
        assert.deepEqual(c.lanes.map((x) => [x.key, x.count]), [['radio', 1], ['mix', 2], ['lastfm', 2]], 'the radio’s lane kept');
        ap2.stop();
    });

    await test('suites au choix: clicking chips of a song or two back and forth asks no wave (the mix of the same wave after the lane’s song)', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco = fakeReco(Array.from({ length: 20 }, (_, w) => ({ mix: Array.from({ length: 6 }, (_, k) => `w${w}m${k}`), deezer: [`w${w}d`], peers: [`w${w}p`] })));
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib });
        engine.playTracks(['own0', 'own1'], 0, 'album:hop', 'Hop');
        await until(() => engine.queue().next.length > 1);
        engine.next(); // own1, the album's last song: nothing of it ahead
        await wait(5);
        assert.equal(reco.asked.length, 1);
        for (let i = 0; i < 4; i++) {
            assert.equal(autoplay.choose(i % 2 ? 'peers' : 'deezer'), 1);
            await wait(5);
            assert.equal(autoplay.choose('mix'), 6);
            await wait(5);
        }
        assert.equal(reco.asked.length, 1, 'still the one wave (' + reco.asked.map((a) => a.seeds.at(-1)).join(' ') + ')');
        assert.equal(engine.queue().next.length, 6, 'as many to come as before the clicks');
        autoplay.stop();
    });

    await test('suites au choix: a lane completed by the mix keeps two songs at most of one artist, never two in a row where it can be helped', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const artistOf = (id) => (/^s\d/.test(id) ? 'Seedy' : 'Artist ' + id);
        const lib2 = { getTrackSync: (id) => ({ id, title: id, artist: artistOf(id), streamUrl: 'x.mp3' }) };
        // Deezer's radio of the seed's artist names two of his songs, ListenBrainz's two others (in the mix).
        const wave = (w) => ({ mix: [`x${w}1`, `x${w}2`, `s${w}C`, `x${w}3`, `s${w}D`, `x${w}4`, `x${w}5`], deezer: [`x${w}9`, `s${w}E`, `s${w}F`] });
        const reco = fakeReco([wave(0), wave(1), wave(2)]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib2 });
        const ok = (batch, what) => {
            assert.ok(batch.filter((id) => artistOf(id) === 'Seedy').length <= 2, what + ': two of Seedy at most (' + batch.join(' ') + ')');
            for (let i = 1; i < batch.length; i++) assert.notEqual(artistOf(batch[i]), artistOf(batch[i - 1]), what + ': not twice in a row (' + batch.join(' ') + ')');
        };
        engine.playTracks(['own0', 'own1'], 0, 'album:seedy', 'Seedy');
        await until(() => engine.queue().next.length > 1);
        assert.equal(autoplay.choose('deezer'), 3);
        ok(engine.queue().next.slice(1), 'chosen');
        // The next list end goes on with Deezer, the mix of its wave after it.
        while (engine.queue().next.length >= 2) engine.next();
        await until(() => engine.queue().next.length > 2);
        const list = engine.contextIds();
        const batch = list.slice(list.indexOf('x19'));
        assert.equal(batch.length, 7, 'as many as the mix alone');
        ok(batch, 'a list end');
        autoplay.stop();
    });

    await test('suites au choix: a lane never puts in a song already queued by hand (it would play twice), its chip counts without it', async () => {
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco = fakeReco([{ mix: ['m1', 'm2', 'm3'], lastfm: ['l1', 'l2', 'l3'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib });
        engine.playTracks(['own0', 'own1'], 0, 'album:q', 'Q');
        await until(() => engine.queue().next.length > 1);
        engine.addToQueue(['l2']);
        assert.equal(autoplay.choices().lanes.find((x) => x.key === 'lastfm').count, 2);
        assert.equal(autoplay.choose('lastfm'), 2);
        assert.deepEqual(engine.queue().queue, ['l2']);
        assert.ok(!engine.queue().next.includes('l2'), 'not in the list as well: ' + engine.queue().next.join(' '));
        autoplay.stop();
    });

    await test('pourquoi ce titre: a badge from before the cards shows no card of a lane’s song shown since (another wave than its badge’s)', async () => {
        const db = memoryDb();
        await db.settings.set('reco:by', { d1: ['soundcloud'] });
        const book = createSuggestionBook({ db });
        await book.load();
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const reco = fakeReco([{ mix: ['m1', 'm2'], deezer: ['d1', 'd2'] }]);
        const autoplay = createAutoplay({ player: engine, recommender: reco, db: memoryDb(), library: lib, book });
        engine.playTracks(['own0', 'own1'], 0, 'album:old', 'Old');
        await until(() => engine.queue().next.length > 1);
        assert.equal(book.label('d1'), 'SoundCloud');
        assert.equal(autoplay.why('d1'), null, 'the badge says SoundCloud: not Deezer’s card');
        assert.ok(autoplay.why('d2'), 'a song with no badge: the lane’s card');
        autoplay.stop();
    });

    await test('pourquoi ce titre: the score the card shows is the sum of the lines it shows (as rounded), not a hundredth off', async () => {
        const OWN = [SEED, T('sub:jf:x', 'Xa', 'Xb')];
        const four = (at) => { const l = songs(['Aa', 'A'], ['Bb', 'B'], ['Cc', 'C'], ['Dd', 'D']); l[at] = { artist: 'Xa', title: 'Xb' }; return l; };
        const kaona = counted({
            listenbrainzRadio: () => ({ tracks: four(1) }),
            deezerSimilar: () => ({ seed: { track_id: 1, artist_id: 2, artist: 'Seed' }, radio: four(1), related: [] }),
        });
        const c = await createRecommender({ library: ownLibrary(OWN), kaona, db: memoryDb(), fetchImpl: null }).choices([SEED]);
        const w = c.why['sub:jf:x'];
        assert.deepEqual(w.parts.map((x) => [x.s, x.r, x.n, x.p]), [['listenbrainz', 2, 4, 1.31], ['deezer', 2, 4, 1.31]].sort((a, b) => w.parts.findIndex((x) => x.s === a[0]) - w.parts.findIndex((x) => x.s === b[0])), '1.5 × (1 − ½·1/4) = 1.3125 each');
        assert.equal(w.score, 2.62, '+1,31 +1,31: 2,62 on the card (2,63 from the exact points)');
    });

    await test('pourquoi ce titre: two names of one song he has (a duet credited otherwise) are one — each source keeps its part, both lanes hold it, the points add up', async () => {
        const KISS = T('sub:jf:kiss', 'Calvin Harris & Dua Lipa', 'One Kiss');
        const own = [SEED, KISS];
        const names = (a) => String(a || '').toLowerCase().split(/\s*(?:,|&| feat\.? )\s*/).filter(Boolean);
        const library = {
            ...ownLibrary(own, { sc: { 'sub:sc:seed': [T('sub:sc:k', 'Dua Lipa', 'One Kiss', { service: 'soundcloud', source: 'soundcloud' })] } }),
            // As the library matches: the same title and one artist in common.
            findAlternativesSync: (g) => own.filter((t) => t.title.toLowerCase() === String(g.title).toLowerCase() && names(t.artist).some((a) => names(g.artist).includes(a))).map((track) => ({ track })),
        };
        const kaona = counted({ lastfmTrackSimilar: () => ({ similar: [{ name: 'One Kiss', artist: 'Calvin Harris & Dua Lipa' }] }), lastfmArtist: () => ({ similar: [] }) });
        const c = await createRecommender({ library, kaona, db: memoryDb(), fetchImpl: null }).choices([SEED]);
        const w = c.why['sub:jf:kiss'];
        assert.deepEqual(w.parts.map((x) => x.s), ['soundcloud', 'lastfm'], 'SoundCloud’s upload and Last.fm’s name: one song, both sources');
        assert.ok(Math.abs(sumOf(w) - w.score) < 1e-9, 'the parts make the score');
        assert.ok(c.lanes.lastfm.includes('sub:jf:kiss') && c.lanes.soundcloud.includes('sub:jf:kiss'));
        assert.deepEqual(c.lanes.mix, ['sub:jf:kiss'], 'once');
    });

    await test('gapless: at a natural end the waiting song still starts by the player’s « ended » (the engine is on it already then); « suivant » near the end lets it go', async () => {
        class A { constructor() { const listeners = {}; return { src: '', currentSrc: '', currentTime: 0, duration: NaN, paused: true, ended: false, muted: false, volume: 1, playbackRate: 1, preservesPitch: true, crossOrigin: 'anonymous', dropped: false, addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }, fire(t) { for (const f of listeners[t] || []) f(); }, play() { this.paused = false; this.fire('play'); return Promise.resolve(); }, pause() { if (!this.paused) { this.paused = true; this.fire('pause'); } }, load() {}, removeAttribute() { this.src = ''; this.dropped = true; } }; } }
        const setup = () => {
            const ids = ['t1', 't2', 't3'];
            const main = new A();
            const subs = new Set();
            const p = { i: 0 };
            const player = {
                _audio: main,
                state: () => ({ track: ids[p.i], source: 'tracks', repeat: 'off' }),
                queue: () => ({ queue: [], user: [], next: ids.slice(p.i + 1) }),
                on: (f) => { subs.add(f); return () => subs.delete(f); },
            };
            // The engine's own listener comes first (createEngine, before gapless): it moves on and tells at once.
            p.move = () => { p.i++; for (const f of subs) f(); };
            main.addEventListener('ended', p.move);
            main.src = main.currentSrc = 'http://nas/t1'; main.duration = 200;
            const g = createGapless({ getTrack: (id) => ({ id, streamUrl: 'http://nas/' + id }), AudioClass: A, storage: null });
            g.attach(player);
            main.play();
            main.currentTime = 190; main.fire('timeupdate');
            assert.equal(g.state.next, 't2');
            return { g, main, p };
        };
        const a = setup();
        // Its clock stops a few ms short of its duration (a VBR file): the close watch never sees the end.
        a.main.currentTime = 199.98; a.main.fire('timeupdate');
        a.main.paused = true; a.main.ended = true; a.main.fire('pause'); a.main.fire('ended');
        assert.equal(a.g.state.twin, 't2', 'started at the end, without a gap');
        a.g.reset();
        // « Suivant » in the last seconds: the player loads t2 itself, the one waiting goes at its first tick.
        const b = setup();
        b.p.move();
        b.main.duration = 180; b.main.currentTime = 0.4; b.main.fire('timeupdate');
        assert.deepEqual([b.g.state.next, b.g.state.twin], ['', ''], 'not t2 again at its own end');
    });

    await test('gapless: the song waiting gives way when what follows changes (a lane chosen), the right one loads', async () => {
        const made = [];
        class A { constructor() { const listeners = {}; const el = { src: '', currentSrc: '', currentTime: 0, duration: NaN, paused: true, ended: false, muted: false, volume: 1, playbackRate: 1, preservesPitch: true, crossOrigin: 'anonymous', dropped: false, addEventListener(t, f) { (listeners[t] = listeners[t] || []).push(f); }, fire(t) { for (const f of listeners[t] || []) f(); }, play() { this.paused = false; this.fire('play'); return Promise.resolve(); }, pause() { if (!this.paused) { this.paused = true; this.fire('pause'); } }, load() {}, removeAttribute() { this.src = ''; this.dropped = true; } }; made.push(el); return el; } }
        const ids = ['t1', 't2', 't3'];
        const main = new A();
        made.length = 0;
        const subs = new Set();
        let i = 0;
        const player = {
            _audio: main,
            state: () => ({ track: ids[i], source: 'tracks', repeat: 'off' }),
            queue: () => ({ queue: [], user: [], next: ids.slice(i + 1) }),
            on: (f) => { subs.add(f); return () => subs.delete(f); },
        };
        main.src = main.currentSrc = 'http://nas/t1'; main.duration = 200;
        const g = createGapless({ getTrack: (id) => ({ id, streamUrl: 'http://nas/' + id }), AudioClass: A, storage: null });
        g.attach(player);
        main.play();
        main.currentTime = 190; main.fire('timeupdate');
        assert.equal(g.state.next, 't2');
        // Another lane chosen: t2 leaves the list.
        ids.splice(1, 1, 'b1');
        for (const f of subs) f();
        main.currentTime = 191; main.fire('timeupdate');
        assert.equal(made[0].dropped, true, 'the one waiting goes at the next tick');
        assert.equal(g.state.next, 'b1', 'the new next one loads');
        main.ended = true; main.fire('ended');
        assert.equal(g.state.twin, 'b1', 'and starts at the end, without a gap');
        // Nothing changed after it: the one waiting stays.
        i = 1;
        for (const f of subs) f();
        made[1].duration = 200; made[1].currentTime = 195; made[1].fire('timeupdate');
        assert.equal(g.state.next, 't3');
        for (const f of subs) f();
        assert.equal(g.state.next, 't3');
    });

    await test('suites au choix: a lane short of his songs takes the names he has nowhere, as ghosts; the mix never does', async () => {
        const OWN = [SEED, T('sub:jf:x', 'Xa', 'Xb')];
        const ghosts = new Map();
        const library = {
            ...ownLibrary(OWN),
            namedTrack: (x) => { const id = 'named:' + x.artist + '|' + x.title; ghosts.set(id, { id, ...x }); return { id, ...x }; },
        };
        const kaona = counted({
            deezerSimilar: () => ({ seed: { track_id: 1, artist_id: 2, artist: 'Seed' }, radio: songs(['Xa', 'Xb'], ['Aa', 'A1'], ['Aa', 'A2'], ['Aa', 'A3'], ['Bb', 'B']), related: [] }),
        });
        const c = await createRecommender({ library, kaona, db: memoryDb(), fetchImpl: null }).choices([SEED]);
        assert.deepEqual(c.lanes.deezer, ['sub:jf:x', 'named:Aa|A1', 'named:Aa|A2', 'named:Bb|B'], 'his copy first, then the names: two at most of one artist');
        assert.ok(!c.lanes.mix.some((id) => id.startsWith('named:')), 'the mix: only songs he can play');
        assert.ok(c.why['named:Aa|A1'] && c.why['named:Aa|A1'].parts[0].s === 'deezer', 'a ghost has its card');
    });

    await test('suites au choix: SoundCloud alone (no other source for the song) keeps only the seed’s genre and artist, the fallbacks fill the rest', async () => {
        const SEEDG = T('sub:jf:h', 'Hammock', 'Moonrise', { genre: 'Ambient' });
        const sc = { 'sub:sc:seed': [
            T('sub:sc:f', 'Dj Funk', 'Joga', { service: 'soundcloud', genre: 'Funk Carioca' }),
            T('sub:sc:d', 'Calm Hands', 'Drift', { service: 'soundcloud', genre: 'ambient / drone' }),
            T('sub:sc:t', 'Trendy', 'Hit', { service: 'soundcloud', genre: 'Tech House' }),
        ] };
        const library = { ...ownLibrary([SEEDG], { sc }), searchCatalogs: async () => [{ kind: 'soundcloud', tracks: [T('sub:sc:seed', 'Hammock', 'Moonrise', { service: 'soundcloud' })] }] };
        const r = createRecommender({ library, kaona: counted({}), db: memoryDb(), fetchImpl: null });
        const c = await r.choices([SEEDG]);
        assert.deepEqual(c.lanes.soundcloud, ['sub:sc:d'], 'the ambient one stays, the trending ones go');
        assert.equal(r.lastCounts.soundcloudGated, 2);
        // Backed by another source, SoundCloud is as before.
        const lf = counted({ lastfmTrackSimilar: () => ({ similar: [{ name: 'Awake', artist: 'Tycho' }] }) });
        const c2 = await createRecommender({ library, kaona: lf, db: memoryDb(), fetchImpl: null }).choices([SEEDG]);
        assert.equal(c2.lanes.soundcloud.length, 3);
    });
}
