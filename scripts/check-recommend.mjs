// « Suite automatique » (src/app/recommend.js): the songs that follow a song
// when the list ends, crossed from SoundCloud's related songs, Last.fm,
// ListenBrainz and the neighbours, with the 👍 / 👎 and « Pas pour moi ».
import assert from 'node:assert/strict';
import { createRecommender, createAutoplay, createSuggestionBook, RECO_SOURCES, recoSourceLabel, lbUserName } from '../src/app/recommend.js';
import { setLangSetting } from '../src/app/i18n.js';
import { createEngine } from '../packages/music-player/index.js';

const T = (id, artist, title, extra = {}) => ({ id, artist, title, durationMs: 200000, ...extra });

function fakeLibrary() {
    const own = [T('sub:jf:1', 'Bonobo', 'Kerala'), T('sub:jf:2', 'Tycho', 'Awake'), T('sub:jf:3', 'Bonobo', 'Cirrus'), T('sub:jf:4', 'Bonobo', 'Kong'), T('sub:jf:9', 'Seed', 'Song')];
    const sc = { 'sub:sc:seed': [T('sub:sc:r1', 'Tycho', 'Awake', { service: 'soundcloud' }), T('sub:sc:r2', 'Emancipator', 'Soon It Will Be Cold Enough', { service: 'soundcloud' }), T('sub:sc:r3', 'Mixtape', 'Two hours', { service: 'soundcloud', durationMs: 7200000 }), T('sub:sc:r4', 'Nope Artist', 'Bad', { service: 'soundcloud' })] };
    const all = new Map([...own, ...Object.values(sc).flat()].map((t) => [t.id, t]));
    const calls = { search: 0, related: 0 };
    return {
        calls,
        getTrackSync: (id) => all.get(id) || null,
        isPlayable: (t) => !!t && t.access !== 'blocked',
        searchCatalogs: async (q) => { calls.search++; return [{ kind: 'soundcloud', tracks: /seed song/i.test(q) ? [T('sub:sc:seed', 'Seed', 'Song (Official Audio)', { service: 'soundcloud' })] : [] }]; },
        relatedTracks: async (id) => { calls.related++; return sc[id] || []; },
        findAlternativesSync: (g) => own.filter((t) => t.title.toLowerCase() === g.title.toLowerCase() && t.artist.toLowerCase() === g.artist.toLowerCase()).map((track) => ({ track })),
    };
}
const memoryDb = () => { const m = new Map(); return { settings: { get: async (k, f = null) => (m.has(k) ? m.get(k) : f), set: async (k, v) => { m.set(k, v); } } }; };

export async function recommendTests(test) {
    await test('suite automatique: SoundCloud related (found from a Jellyfin song), Last.fm and ListenBrainz crossed, own copy first', async () => {
        const library = fakeLibrary();
        const db = memoryDb();
        await db.settings.set('discover:cache', { songs: [{ title: 'Cirrus', artist: 'Bonobo' }, { title: 'Far Away', artist: 'Someone Unrelated' }] });
        // LB Radio through kaona-api now (401 without a token since December 2025): never a direct call.
        const kaona = { isSignedIn: () => true, lastfmTrackSimilar: async () => ({ similar: [{ name: 'Kerala', artist: 'Bonobo' }, { name: 'Awake', artist: 'Tycho' }, { name: 'Unknown', artist: 'Nobody' }] }), listenbrainzRadio: async () => ({ via: 'artist-radio', tracks: [{ title: 'Kong', artist: 'Bonobo' }, { title: 'Kerala', artist: 'Bonobo' }] }) };
        const fetchImpl = async () => { throw new Error('no direct call to ListenBrainz'); };
        const known = { isNope: (a) => a === 'Nope Artist' };
        const feedback = { artistScore: () => 0, disliked: () => false };
        const r = createRecommender({ library, kaona, db, known, feedback, fetchImpl });
        const ids = await r.next([library.getTrackSync('sub:jf:9')], { n: 10 });
        // Awake: SoundCloud + Last.fm, played from Jellyfin, first.
        assert.equal(ids[0], 'sub:jf:2');
        assert.ok(ids.includes('sub:jf:1'), 'Kerala: Last.fm + ListenBrainz, own copy');
        assert.ok(ids.includes('sub:sc:r2'), 'a SoundCloud discovery, playable in full');
        assert.ok(!ids.includes('sub:sc:r3'), 'no two-hour mixtape');
        assert.ok(!ids.includes('sub:sc:r4'), '« Pas pour moi » left out');
        assert.ok(!ids.includes('sub:sc:r1'), 'the SoundCloud copy of a song he has gives way to his own');
        assert.equal(ids.filter((id) => library.getTrackSync(id).artist === 'Bonobo').length, 2, 'two at most of one artist');
        assert.ok(!ids.some((id, i) => i && library.getTrackSync(id).artist === library.getTrackSync(ids[i - 1]).artist), 'not twice the same artist in a row');
        // The SoundCloud match is kept: no search the second time.
        await r.next([library.getTrackSync('sub:jf:9')]);
        assert.equal(library.calls.search, 1);
        assert.equal(library.calls.related, 1);
    });

    await test('a song known by its name only, turned down under that name, is not named again', async () => {
        const similar = [{ name: 'Kestrel', artist: 'Aune' }, { name: 'Harbour', artist: 'Lisk' }];
        const library = { getTrackSync: () => null, isPlayable: () => true, findAlternativesSync: () => [], searchCatalogs: async () => [], relatedTracks: async () => [], allLocalTracks: () => [], knownServerTracks: () => [], namedId: (x) => 'named:' + x.title };
        const kaona = { isSignedIn: () => true, lastfmTrackSimilar: async () => ({ similar }) };
        const named = async (down) => (await createRecommender({ library, kaona, db: memoryDb(), feedback: { artistScore: () => 0, disliked: (id) => id === down }, fetchImpl: null }).choices([{ id: 's', title: 'Seed', artist: 'Song' }], { n: 10, names: 20 })).names.mix.map((n) => n.title);
        assert.deepEqual((await named('')).sort(), ['Harbour', 'Kestrel']);
        assert.deepEqual(await named('named:Kestrel'), ['Harbour']);
    });

    await test('SoundCloud match of a name: a failed search is no « none », and an old « none » is asked again', async () => {
        const db = memoryDb();
        const kept = () => db.settings.get('reco:soundcloud', {});
        const library = fakeLibrary();
        const answers = library.searchCatalogs;
        const r = createRecommender({ library, db, fetchImpl: null });
        const seed = { artist: 'Seed', title: 'Song' };
        // SoundCloud silent: searchCatalogs says it in its group, without throwing.
        library.searchCatalogs = async () => [{ kind: 'soundcloud', tracks: [], error: 'timeout' }];
        await assert.rejects(r.soundcloudOf(seed), /timeout/);
        library.searchCatalogs = async () => { throw new Error('network'); };
        await assert.rejects(r.soundcloudOf(seed), /network/);
        library.searchCatalogs = async () => [];
        library.offlineNow = true;
        await assert.rejects(r.soundcloudOf(seed), /offline/);
        library.offlineNow = false;
        assert.deepEqual(await kept(), {}, 'nothing kept');
        assert.deepEqual(await r.soundcloudRelated({ id: 'x', ...seed, artist: 'Other' }), [], 'the suite goes on without it');
        library.searchCatalogs = answers;
        assert.equal(await r.soundcloudOf(seed), 'sub:sc:seed', 'found once it answers');
        // Its own « none »: kept, not asked twice.
        assert.equal(await r.soundcloudOf({ artist: 'Nobody', title: 'Nothing' }), '');
        const asked = library.calls.search;
        assert.equal(await r.soundcloudOf({ artist: 'Nobody', title: 'Nothing' }), '');
        assert.equal(library.calls.search, asked);
        // Kept by an earlier version: a « none » is asked again, a match stays.
        const old = memoryDb();
        await old.settings.set('reco:soundcloud', { 'seed|song': { id: '', at: Date.now() }, 'bonobo|kong': { id: 'sub:sc:kong', at: Date.now() } });
        const again = createRecommender({ library, db: old, fetchImpl: null });
        assert.equal(await again.soundcloudOf(seed), 'sub:sc:seed');
        assert.equal(await again.soundcloudOf({ artist: 'Bonobo', title: 'Kong' }, false), 'sub:sc:kong');
    });

    await test('suite automatique: 👎 and an artist set aside are left out', async () => {
        const library = fakeLibrary();
        const kaona = { isSignedIn: () => true, lastfmTrackSimilar: async () => ({ similar: [{ name: 'Kerala', artist: 'Bonobo' }, { name: 'Awake', artist: 'Tycho' }] }) };
        const feedback = { artistScore: (a) => (a === 'Tycho' ? -2 : 0), disliked: (id) => id === 'sub:jf:1' };
        const r = createRecommender({ library, kaona, db: memoryDb(), feedback, fetchImpl: null });
        const ids = await r.next([library.getTrackSync('sub:jf:9')]);
        assert.ok(!ids.includes('sub:jf:2'), 'Tycho: 👎 twice');
        assert.ok(!ids.includes('sub:jf:1'), 'Kerala: 👎');
    });

    await test('suite automatique: a title played alone goes on (« Suivant » works), then again at the end', async () => {
        const library = fakeLibrary();
        const host = { getTrackSync: (id) => ({ ...library.getTrackSync(id), streamUrl: 'x.mp3' }), resolveTrack: async (id) => ({ ...library.getTrackSync(id), streamUrl: 'x.mp3' }) };
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        let asked = 0;
        const recommender = { nameKey: (a, t) => a + '|' + t, next: async () => { asked++; return asked === 1 ? ['sub:jf:1', 'sub:jf:2', 'sub:jf:3'] : ['sub:jf:4']; } };
        const autoplay = createAutoplay({ player: engine, recommender, db: memoryDb(), library });
        engine.playTracks(['sub:jf:9'], 0, 'home:recent', 'Accueil');
        for (let i = 0; i < 20 && engine.queue().next.length === 0; i++) await new Promise((res) => setTimeout(res, 10));
        assert.deepEqual(engine.queue().next, ['sub:jf:1', 'sub:jf:2', 'sub:jf:3']);
        assert.equal(engine.state().ctx.key, 'home:recent', 'the same list, made longer');
        engine.next(); engine.next();
        for (let i = 0; i < 20 && engine.queue().next.length < 2; i++) await new Promise((res) => setTimeout(res, 10));
        assert.deepEqual(engine.queue().next, ['sub:jf:3', 'sub:jf:4'], 'near the end again: more');
        autoplay.stop();
    });

    await test('suite automatique: off in Réglages, on repeat, or with a queue of his own: nothing added', async () => {
        const library = fakeLibrary();
        const host = { getTrackSync: (id) => ({ ...library.getTrackSync(id), streamUrl: 'x.mp3' }), resolveTrack: async (id) => ({ ...library.getTrackSync(id), streamUrl: 'x.mp3' }) };
        const engine = createEngine({ host, options: { storageKey: '', mediaSession: false } });
        const db = memoryDb();
        await db.settings.set('autoplay:on', false);
        let asked = 0;
        const autoplay = createAutoplay({ player: engine, recommender: { nameKey: (a, t) => a + t, next: async () => { asked++; return ['sub:jf:1']; } }, db, library });
        await autoplay.refresh();
        engine.playTracks(['sub:jf:9'], 0, 'x', 'X');
        await new Promise((res) => setTimeout(res, 30));
        assert.equal(asked, 0, 'off');
        await db.settings.set('autoplay:on', true);
        await autoplay.refresh();
        engine.cycleRepeat();
        engine.playTracks(['sub:jf:9'], 0, 'y', 'Y');
        await new Promise((res) => setTimeout(res, 30));
        assert.equal(asked, 0, 'repeat');
        autoplay.stop();
    });
    await test('suite automatique: the book says who suggested a song, and weighs each source by how its songs did', async () => {
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        book.mark([['a', ['lastfm', 'soundcloud']], ['b', ['soundcloud']], ['c', ['soundcloud']], ['d', ['lastfm']]]);
        assert.equal(book.label('a'), 'Last.fm + SoundCloud');
        assert.equal(book.label('zzz'), '');
        for (const id of ['a', 'b', 'c', 'd']) book.played(id);
        book.left('a', 200, 240); // kept
        book.left('b', 8, 240);   // skipped
        book.left('c', 5, 240);   // skipped
        book.left('d', 150, 200); // kept
        book.feedback('d', 'up');
        const s = book.stats;
        assert.deepEqual([s.lastfm.played, s.lastfm.kept, s.lastfm.up], [2, 2, 1]);
        assert.deepEqual([s.soundcloud.played, s.soundcloud.kept, s.soundcloud.skipped], [3, 1, 2]);
        assert.ok(book.factor('lastfm') > 1 && book.factor('soundcloud') < 1, 'the source whose songs are kept weighs more');
        assert.equal(book.factor('listenbrainz'), 1, 'no data: as it is');
    });
    await test('suite automatique: a song nobody knows (a cover) still goes on: like artists, the same artist, the original', async () => {
        const own = [T('sub:jf:c', 'Malibu', 'Come Down To Us (Burial Cover)'), T('sub:jf:m2', 'Malibu', 'Held'), T('sub:jf:b1', 'Burial', 'Archangel'), T('sub:jf:h1', 'Holly Herndon', 'Movement'), T('sub:jf:x', 'Unrelated', 'Song')];
        const byId = new Map(own.map((t) => [t.id, t]));
        const library = { getTrackSync: (id) => byId.get(id), isPlayable: () => true, searchCatalogs: async () => [], relatedTracks: async () => [], findAlternativesSync: () => [], allLocalTracks: () => [], knownServerTracks: () => own, instantMix: async () => [] };
        const asked = [];
        const kaona = { isSignedIn: () => true, lastfmTrackSimilar: async (v) => { asked.push(v); return { similar: [] }; }, lastfmArtist: async (name) => ({ similar: name === 'Burial' ? [{ name: 'Holly Herndon' }] : [] }) };
        const r = createRecommender({ library, kaona, db: memoryDb(), fetchImpl: null });
        const ids = await r.next([own[0]]);
        assert.deepEqual(asked.map((v) => v.artist + ' / ' + v.title), ['Malibu / Come Down To Us (Burial Cover)', 'Malibu / Come Down To Us', 'Burial / Come Down To Us'], 'the original asked too');
        for (const id of ['sub:jf:m2', 'sub:jf:b1', 'sub:jf:h1']) assert.ok(ids.includes(id), id);
        assert.ok(!ids.includes('sub:jf:x'), 'nothing unrelated');
        assert.ok(r.lastCounts.artists > 0);

        // kaona-api deployed: Deezer's and ListenBrainz's artist radios name dozens of songs he has
        // no copy of. Those are names, not songs he can play: the fallbacks still join in.
        let mixes = 0;
        const radios = {
            ...kaona,
            deezerSimilar: async () => ({ seed: { track_id: 11, artist_id: 1 }, radio: Array.from({ length: 30 }, (_, i) => ({ title: 'Radio ' + i, artist: 'Someone ' + i })), related: [] }),
            listenbrainzRadio: async () => ({ via: 'lb-radio', tracks: Array.from({ length: 40 }, (_, i) => ({ title: 'Track ' + i, artist: 'Stranger ' + i })) }),
            listenbrainzSimilar: async () => ({ seed: null, similar: [] }),
            listenbrainzPeers: async () => ({ status: 'ready', songs: [] }),
        };
        const r2 = createRecommender({ library: { ...library, instantMix: async () => { mixes++; return []; } }, kaona: radios, db: memoryDb(), fetchImpl: null });
        const ids2 = await r2.next([own[0]]);
        for (const id of ['sub:jf:m2', 'sub:jf:b1', 'sub:jf:h1']) assert.ok(ids2.includes(id), 'still there with 70 unowned names: ' + id);
        assert.ok(!ids2.includes('sub:jf:x'));
        assert.deepEqual([r2.lastCounts.deezer, r2.lastCounts.listenbrainz], [30, 40]);
        assert.ok(r2.lastCounts.artists > 0, 'like artists and the same artist asked');
        assert.equal(mixes, 1, 'and Jellyfin’s instant mix');

        // Enough songs he can play from the sources themselves: no fallback asked.
        let likeAsked = 0;
        const plenty = Array.from({ length: 10 }, (_, i) => T('sub:jf:p' + i, 'Artist ' + i, 'Title ' + i));
        const all = [...own, ...plenty];
        const rich = {
            isSignedIn: () => true,
            lastfmTrackSimilar: async () => ({ similar: plenty.map((t) => ({ name: t.title, artist: t.artist })) }),
            lastfmArtist: async () => { likeAsked++; return { similar: [] }; },
        };
        const lib3 = { ...library, getTrackSync: (id) => all.find((t) => t.id === id), knownServerTracks: () => all, findAlternativesSync: (g) => all.filter((t) => t.title === g.title && t.artist === g.artist).map((track) => ({ track })) };
        const ids3 = await createRecommender({ library: lib3, kaona: rich, db: memoryDb(), fetchImpl: null }).next([own[0]]);
        assert.equal(ids3.length, 10);
        assert.equal(likeAsked, 0, 'ten songs he can play: the fallbacks stay out');
    });

    // ----- ListenBrainz (similar songs, radio, kindred listeners) and Deezer, through kaona-api -----
    // His own songs (Jellyfin), no SoundCloud: only names cross here.
    const ownLibrary = (own, extra = {}) => {
        const byId = new Map(own.map((t) => [t.id, t]));
        const calls = { search: 0, related: 0, mix: 0 };
        return {
            calls,
            getTrackSync: (id) => byId.get(id) || null,
            isPlayable: (t) => !!t,
            searchCatalogs: async () => { calls.search++; return []; },
            relatedTracks: async () => { calls.related++; return []; },
            instantMix: async () => { calls.mix++; return []; },
            findAlternativesSync: (g) => own.filter((t) => t.title.toLowerCase() === String(g.title).toLowerCase() && t.artist.toLowerCase() === String(g.artist).toLowerCase()).map((track) => ({ track })),
            allLocalTracks: () => [],
            knownServerTracks: () => own,
            ...extra,
        };
    };
    const songs = (...pairs) => pairs.map(([artist, title]) => ({ artist, title }));
    const OWN = [T('sub:jf:seed', 'Bonobo', 'Kerala'), T('sub:jf:baby', 'Four Tet', 'Baby'), T('sub:jf:awake', 'Tycho', 'Awake'), T('sub:jf:cirrus', 'Bonobo', 'Cirrus'),
        T('sub:jf:one', 'Metallica', 'One'), T('sub:jf:sun', 'Caribou', 'Sun'), T('sub:jf:odessa', 'Caribou', 'Odessa'), T('sub:jf:dayvan', 'Boards of Canada', 'Dayvan Cowboy')];

    await test('suite automatique: ListenBrainz’s similar songs, Deezer and Last.fm cross on a song he owns, which comes first; Deezer’s names played from his copies', async () => {
        const library = ownLibrary(OWN);
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const kaona = {
            isSignedIn: () => true,
            lastfmTrackSimilar: async () => ({ similar: [{ name: 'Awake', artist: 'Tycho' }, { name: 'Baby', artist: 'Four Tet' }] }),
            listenbrainzSimilar: async () => ({ seed: { recording_mbid: 'x' }, similar: songs(['Boards of Canada', 'Dayvan Cowboy'], ['Four Tet', 'Baby'], ['Nobody He Has', 'Nothing']) }),
            listenbrainzRadio: async () => ({ via: 'artist-radio', tracks: [] }),
            deezerSimilar: async () => ({ seed: { track_id: 135541760, artist_id: 2108 }, radio: songs(['Four Tet', 'Baby'], ['Bonobo', 'Otomo'], ['Bonobo', 'Cirrus']), related: [{ name: 'Caribou' }] }),
            listenbrainzPeers: async () => ({ status: 'ready', songs: [] }),
        };
        const r = createRecommender({ library, kaona, db: memoryDb(), book, fetchImpl: null });
        const ids = await r.next([OWN[0]], { n: 10 });
        assert.equal(ids[0], 'sub:jf:baby', 'Baby: Last.fm + ListenBrainz + Deezer, the cross wins');
        assert.deepEqual(book.by('sub:jf:baby'), ['lastfm', 'lbsimilar', 'deezer']);
        assert.deepEqual(book.by('sub:jf:dayvan'), ['lbsimilar']);
        assert.ok(ids.includes('sub:jf:cirrus'), 'a name only Deezer gave, played from his own copy');
        // Four songs he can play out of eight names: the fallbacks join in, the same artist's Cirrus among them.
        assert.deepEqual(book.by('sub:jf:cirrus'), ['deezer', 'artists']);
        assert.ok(!ids.some((id) => !library.getTrackSync(id)), 'Otomo, Nothing: names he has no copy of are left out');
        assert.ok(!ids.includes('sub:jf:seed'), 'not the seed itself');
        assert.deepEqual([r.lastCounts.lbsimilar, r.lastCounts.deezer, r.lastCounts.lbpeers], [3, 3, 0]);
        assert.match(book.label('sub:jf:baby'), /^Last\.fm \+ titres proches \(ListenBrainz\) \+ Deezer$/);
    });

    await test('suite automatique: kindred listeners only by an artist the others name (a compatible listener’s off-topic song is not suggested)', async () => {
        const library = ownLibrary(OWN);
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const db = memoryDb();
        await db.settings.set('discover:lb', 'lucas');
        // Découvrir's neighbours: they too read the larger set of near artists (Deezer's related).
        await db.settings.set('discover:cache', { songs: [{ title: 'Odessa', artist: 'Caribou' }, { title: 'Enter Sandman', artist: 'Metallica' }] });
        const asked = [];
        let peersCalls = 0;
        const kaona = {
            isSignedIn: () => true,
            lastfmTrackSimilar: async () => ({ similar: [{ name: 'Dive', artist: 'Tycho' }] }),
            deezerSimilar: async () => ({ seed: { track_id: 135541760, artist_id: 2108 }, radio: [], related: [{ name: 'Caribou' }] }),
            listenbrainzPeers: async (args) => {
                asked.push(args);
                peersCalls++;
                // The first time kaona-api is still at work; the next list end has it.
                if (peersCalls === 1) return { status: 'pending', songs: [] };
                return { status: 'ready', songs: songs(['Metallica', 'One'], ['Tycho', 'Awake'], ['Caribou', 'Sun'], ['Bonobo', 'Cirrus']) };
            },
        };
        const r = createRecommender({ library, kaona, db, book, fetchImpl: null });
        await r.next([OWN[0]]);
        assert.equal(r.lastCounts.lbpeersPending, true);
        assert.equal(r.lastCounts.lbpeers, 0);
        assert.deepEqual(asked[0], { artist: 'Bonobo', title: 'Kerala', user: 'lucas' }, 'his Découvrir name goes along');
        const ids = await r.next([OWN[0]], { n: 12 });
        assert.equal(peersCalls, 2, 'a « pending » answer is not kept: asked again at the next list end');
        assert.equal(r.lastCounts.lbpeersPending, undefined);
        assert.ok(!ids.includes('sub:jf:one'), 'Metallica: named by no other source, not a Deezer related artist: left out, never random');
        assert.ok(ids.includes('sub:jf:awake') && book.by('sub:jf:awake').includes('lbpeers'), 'Tycho is near (Last.fm names him): kept, tagged lbpeers');
        assert.ok(ids.includes('sub:jf:sun'), 'Caribou is near (Deezer’s related artist)');
        assert.ok(ids.includes('sub:jf:cirrus'), 'the seed’s own artist is near');
        assert.ok(ids.includes('sub:jf:odessa') && book.by('sub:jf:odessa').includes('neighbours'), 'the neighbours read the larger near set too');
        assert.ok(!ids.includes('sub:jf:one'));
    });

    await test('suite automatique: Deezer’s artist found by its name alone (a homonym) counts only when another source vouches for it', async () => {
        // Malibu: a song Deezer does not have; the « Malibu » it finds by name is a stranger (a metal band’s cluster).
        const seed = T('sub:jf:malibu', 'Malibu', 'Come Down To Us');
        const library = ownLibrary([seed, ...OWN]);
        const byName = (radio, related, trackId = null) => ({ seed: { track_id: trackId, artist_id: 9, artist: 'Malibu', title: null }, radio, related });
        const homonym = byName(songs(['Metallica', 'One'], ['Malibu', 'Surf']), [{ name: 'Metallica' }]);
        const base = {
            isSignedIn: () => true,
            lastfmTrackSimilar: async () => ({ similar: [{ name: 'Awake', artist: 'Tycho' }] }),
            // A kindred listener’s Metallica: it may come in only if Metallica is near.
            listenbrainzPeers: async () => ({ status: 'ready', songs: songs(['Metallica', 'One'], ['Tycho', 'Awake']) }),
        };
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        const r = createRecommender({ library, kaona: { ...base, deezerSimilar: async () => homonym }, db: memoryDb(), book, fetchImpl: null });
        const ids = await r.next([seed], { n: 12 });
        assert.ok(!ids.includes('sub:jf:one'), 'the homonym’s radio left out, and its related artists open no gate for the kindred listeners');
        assert.ok(ids.includes('sub:jf:awake'), 'the other sources as they are');
        assert.equal(r.lastCounts.deezer, 0);
        assert.equal(r.lastCounts.deezerUnsure, true);

        // The same name, whose related artists another source names too (Last.fm’s Tycho): his, kept.
        const vouched = byName(songs(['Caribou', 'Sun'], ['Malibu', 'Surf']), [{ name: 'Tycho' }, { name: 'Caribou' }]);
        const r2 = createRecommender({ library, kaona: { ...base, deezerSimilar: async () => vouched }, db: memoryDb(), book, fetchImpl: null });
        const ids2 = await r2.next([seed], { n: 12 });
        assert.ok(ids2.includes('sub:jf:sun') && book.by('sub:jf:sun').includes('deezer'), 'Caribou’s Sun, from the vouched radio');
        assert.equal(r2.lastCounts.deezer, 2);
        assert.equal(r2.lastCounts.deezerUnsure, undefined);

        // The song itself found on Deezer: its radio is his artist’s, nobody needs to vouch.
        const r3 = createRecommender({ library, kaona: { ...base, deezerSimilar: async () => byName(homonym.radio, homonym.related, 42) }, db: memoryDb(), fetchImpl: null });
        assert.ok((await r3.next([seed], { n: 12 })).includes('sub:jf:one'));

        // A cover: its original artist vouches; and a way of asking that finds the song wins over the artist alone.
        const cover = T('sub:jf:cover', 'Malibu', 'Come Down To Us (Burial Cover)');
        const asked = [];
        const r4 = createRecommender({
            library: ownLibrary([cover, ...OWN]),
            kaona: { isSignedIn: () => true, deezerSimilar: async (v) => { asked.push(v.title); return byName(songs(['Caribou', 'Odessa']), [{ name: 'Burial' }]); } },
            db: memoryDb(), fetchImpl: null,
        });
        assert.ok((await r4.next([cover])).includes('sub:jf:odessa'), 'Burial, the original, vouches for this Malibu');
        assert.deepEqual(asked, ['Come Down To Us (Burial Cover)', 'Come Down To Us'], 'by name only: the next way of asking is tried for the song');
    });

    await test('suite automatique: an empty or partial kaona-api answer is asked again after ten minutes, a useful one is kept for the session', async () => {
        let clock = Date.now();
        const calls = { sim: 0, peers: 0, dz: 0 };
        let simAnswer = { seed: null, similar: [] }; // acr-lookup down and MusicBrainz knows nothing: kaona-api kept nothing
        const kaona = {
            isSignedIn: () => true,
            listenbrainzSimilar: async () => { calls.sim++; return simAnswer; },
            listenbrainzPeers: async () => { calls.peers++; return { status: 'ready', partial: true, songs: songs(['Tycho', 'Awake']) }; },
            deezerSimilar: async () => { calls.dz++; return { seed: { track_id: 1, artist_id: 2 }, radio: songs(['Four Tet', 'Baby']), related: [] }; },
        };
        const r = createRecommender({ library: ownLibrary(OWN), kaona, db: memoryDb(), fetchImpl: null, now: () => clock });
        await r.next([OWN[0]]);
        assert.deepEqual(calls, { sim: 1, peers: 1, dz: 1 });
        clock += 5 * 60 * 1000;
        await r.next([OWN[0]]);
        assert.deepEqual(calls, { sim: 1, peers: 1, dz: 1 }, 'within ten minutes: nothing asked again');
        clock += 6 * 60 * 1000;
        simAnswer = { seed: { recording_mbid: 'x' }, similar: songs(['Tycho', 'Awake']) };
        await r.next([OWN[0]]);
        assert.deepEqual(calls, { sim: 2, peers: 2, dz: 1 }, 'past ten minutes: the empty and the partial asked again, not the useful one');
        clock += 11 * 60 * 1000;
        await r.next([OWN[0]]);
        assert.deepEqual(calls, { sim: 2, peers: 3, dz: 1 }, 'the similar songs are useful now: kept; the partial still short-lived');
    });

    await test('suite automatique: Découvrir’s ListenBrainz name cleaned before it goes to kaona-api', async () => {
        assert.equal(lbUserName('  lucas  '), 'lucas');
        assert.equal(lbUserName('https://listenbrainz.org/user/lucas/'), 'lucas', 'a pasted profile address');
        assert.equal(lbUserName('https://listenbrainz.org/user/Jean%20Dupont/stats/?range=week'), 'Jean Dupont');
        assert.equal(lbUserName('listenbrainz.org/user/lucas'), 'lucas');
        assert.equal(lbUserName('lucas/'), 'lucas');
        for (const bad of ['', '   ', '..', ' . ', 'a\u0001b', 'x'.repeat(65), 'https://listenbrainz.org/', 'https://', null]) assert.equal(lbUserName(bad), '', JSON.stringify(bad));
        // At a list end: a pasted address gives its name, a name that cannot be one is not sent.
        const asked = [];
        const kaona = { isSignedIn: () => true, listenbrainzPeers: async (args) => { asked.push(args.user); return { status: 'ready', songs: [] }; } };
        for (const v of ['https://listenbrainz.org/user/lucas/', '..']) {
            const db = memoryDb();
            await db.settings.set('discover:lb', v);
            await createRecommender({ library: ownLibrary(OWN), kaona, db, fetchImpl: null }).next([OWN[0]]);
        }
        assert.deepEqual(asked, ['lucas', undefined]);
    });

    await test('suite automatique: a kaona-api without the new routes (404) gives the same songs, each route asked once', async () => {
        const own = [T('sub:jf:s', 'Seed', 'Song'), ...Array.from({ length: 9 }, (_, i) => T('sub:jf:o' + i, 'Artist ' + i, 'Title ' + i))];
        const base = { isSignedIn: () => true, lastfmTrackSimilar: async () => ({ similar: own.slice(1).map((t) => ({ name: t.title, artist: t.artist })) }) };
        const calls = {};
        const missing = (name) => async () => { calls[name] = (calls[name] || 0) + 1; throw Object.assign(new Error('route inconnue'), { status: 404 }); };
        const old = { ...base, listenbrainzSimilar: missing('listenbrainzSimilar'), listenbrainzRadio: missing('listenbrainzRadio'), listenbrainzPeers: missing('listenbrainzPeers'), deezerSimilar: missing('deezerSimilar') };
        const seedOf = (k) => k === 1 ? own[0] : { ...own[0], id: 'sub:jf:s2', title: 'Song Two' };
        const a = createRecommender({ library: ownLibrary(own), kaona: old, db: memoryDb(), fetchImpl: null });
        const b = createRecommender({ library: ownLibrary(own), kaona: base, db: memoryDb(), fetchImpl: null });
        const idsA = [await a.next([seedOf(1)]), await a.next([seedOf(2)])];
        const idsB = [await b.next([seedOf(1)]), await b.next([seedOf(2)])];
        assert.deepEqual(idsA, idsB, 'the same as a kaona-api from before');
        assert.ok(idsA[0].length >= 8);
        assert.deepEqual(calls, { listenbrainzSimilar: 1, listenbrainzRadio: 1, listenbrainzPeers: 1, deezerSimilar: 1 }, 'each asked once over two list ends: set aside after its 404');
        // A failure that is not a 404 (502, timeout): nothing this time, asked again next time.
        let n = 0;
        const flaky = { ...base, deezerSimilar: async () => { n++; throw Object.assign(new Error('Deezer'), { status: 502 }); } };
        const c = createRecommender({ library: ownLibrary(own), kaona: flaky, db: memoryDb(), fetchImpl: null });
        await c.next([seedOf(1)]);
        await c.next([seedOf(1)]);
        assert.equal(n, 2, 'a 502 is not a missing route: asked again at the next list end');
        // Signed out, or the demo client (no such methods): nothing asked, nothing broken.
        const out = { ...old, isSignedIn: () => false };
        for (const k of Object.keys(calls)) calls[k] = 0;
        await createRecommender({ library: ownLibrary(own), kaona: out, db: memoryDb(), fetchImpl: null }).next([seedOf(1)]);
        assert.deepEqual(Object.values(calls), [0, 0, 0, 0]);
        assert.ok((await createRecommender({ library: ownLibrary(own), kaona: { isSignedIn: () => true }, db: memoryDb(), fetchImpl: null }).next([seedOf(1)])).length >= 0);
    });

    await test('suite automatique: offline, nothing is asked of anyone', async () => {
        const calls = [];
        const count = (name, value) => async () => { calls.push(name); return value; };
        const library = ownLibrary(OWN, { offlineNow: true });
        const kaona = {
            isSignedIn: () => true,
            lastfmTrackSimilar: count('lastfm', { similar: [] }), lastfmArtist: count('lastfmArtist', { similar: [] }),
            listenbrainzSimilar: count('lbsimilar', { similar: [] }), listenbrainzRadio: count('lbradio', { tracks: [] }),
            listenbrainzPeers: count('lbpeers', { status: 'ready', songs: [] }), deezerSimilar: count('deezer', { seed: null, radio: [], related: [] }),
        };
        const r = createRecommender({ library, kaona, db: memoryDb(), fetchImpl: async () => { calls.push('fetch'); return { ok: false }; } });
        const ids = await r.next([OWN[0]]);
        assert.deepEqual(calls, [], 'no request to kaona-api, SoundCloud or anyone');
        assert.deepEqual([library.calls.search, library.calls.related, library.calls.mix], [0, 0, 0]);
        assert.ok(ids.every((id) => library.getTrackSync(id).artist === 'Bonobo'), 'only his own songs of the same artist');
    });

    await test('suite automatique: the book knows the new sources (Deezer, ListenBrainz’s similar songs, kindred listeners)', async () => {
        const book = createSuggestionBook({ db: memoryDb() });
        await book.load();
        assert.deepEqual(RECO_SOURCES, ['soundcloud', 'lastfm', 'lbsimilar', 'listenbrainz', 'deezer', 'lbpeers', 'neighbours', 'artists', 'jellyfin']);
        book.mark([['x', ['deezer', 'lbsimilar', 'lbpeers']]]);
        assert.equal(book.label('x'), 'Deezer + titres proches (ListenBrainz) + auditeurs proches (ListenBrainz)');
        assert.equal(recoSourceLabel('deezer'), 'Deezer', 'a brand, not translated');
        assert.equal(book.factor('lbpeers'), 1, 'no data: as it is');
        book.played('x');
        book.left('x', 5, 240);
        const s = book.stats;
        assert.deepEqual([s.deezer.skipped, s.lbsimilar.skipped, s.lbpeers.skipped], [1, 1, 1]);
        assert.ok(book.factor('deezer') < 1, 'it follows kept and skipped like the others');
        setLangSetting('en');
        try { assert.equal(recoSourceLabel('lbpeers'), 'kindred listeners (ListenBrainz)'); } finally { setLangSetting('fr'); }
    });

    await test('suite automatique: « featuring » is a second artist (ListenBrainz spells it out)', async () => {
        const own = [T('sub:jf:s', 'Seed', 'Song'), T('sub:jf:lp', 'Jamie xx', 'Loud Places')];
        const kaona = { isSignedIn: () => true, listenbrainzSimilar: async () => ({ similar: songs(['Jamie xx featuring Romy', 'Loud Places']) }) };
        const r = createRecommender({ library: ownLibrary(own, { findAlternativesSync: (g) => (g.artist === 'Jamie xx featuring Romy' && g.title === 'Loud Places' ? [{ track: own[1] }] : []) }), kaona, db: memoryDb(), fetchImpl: null });
        const ids = await r.next([own[0]]);
        assert.ok(ids.includes('sub:jf:lp'));
        assert.equal(r.nameKey('Jamie xx featuring Romy', 'Loud Places'), r.nameKey('Jamie xx', 'Loud Places'));
    });
}
