// A song's radio and the mixes of the day (src/app/radio.js), with a fake
// Last.fm, library and SoundCloud catalogue: the song first, the artists
// like it from the library, the others from SoundCloud (full songs of
// exactly that artist only), no song twice. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createRadio, daySpread } from '../src/app/radio.js';

export async function radioTests(test) {
    await test('radio: the song, then its like artists from the server, the others from SoundCloud', async () => {
        const artists = [{ id: 'ar:flume', name: 'Flume' }, { id: 'ar:odesza', name: 'ODESZA' }];
        const albums = { 'ar:flume': [{ id: 'al:skin' }, { id: 'al:hi' }], 'ar:odesza': [{ id: 'al:moment' }] };
        const tracks = {
            'al:skin': [{ id: 'f1', title: 'Never Be Like You' }, { id: 'f2', title: 'Say It' }, { id: 'f3', title: 'Wall Fuck', access: 'blocked' }, { id: 'f4', title: 'Live DJ Set', duration: 3600 }],
            'al:moment': [{ id: 'o1', title: 'A Moment Apart' }, { id: 'o2', title: 'Higher Ground' }],
            'al:hi': [{ id: 'f5', title: 'Hi This Is Flume' }],
        };
        const now = Date.now();
        const library = {
            artists: () => artists,
            artistById: (id) => artists.find((a) => a.id === id),
            albumsOfArtist: (id) => albums[id] || [],
            albumTracks: async (id) => tracks[id] || [],
            searchCatalogs: async (q) => [{ kind: 'soundcloud', tracks: [
                { id: 'sc1', artist: q, access: 'playable' },
                { id: 'sc2', artist: q, access: 'preview' },
                { id: 'sc3', artist: 'Someone Else', access: 'playable' },
            ] }],
            recentPlays: async () => [{ startedAt: now, track: { artistKey: 'ar:flume' } }, { startedAt: now, track: { artistKey: 'ar:flume' } }],
        };
        const kaona = { lastfmArtist: async (name) => ({ similar: name === 'Flume' ? [{ name: 'Odesza' }, { name: 'Louis The Child' }] : [] }) };
        const radio = createRadio({ library, kaona });

        const r = await radio.radio({ id: 'f1', title: 'Never Be Like You', artist: 'Flume, Kai' });
        assert.equal(r.ids[0], 'f1', 'the song first');
        // One song of each album (17 Nov.): Skin gives f1 or f2 as the day goes, so another album is needed.
        assert.ok(r.ids.some((id) => id === 'f2' || id === 'f5'), 'more of its artist');
        assert.ok(!r.ids.includes('f3'), 'nothing blocked');
        assert.ok(!r.ids.includes('f4'), 'no DJ set (over ten minutes)');
        assert.ok(r.ids.includes('o1') || r.ids.includes('o2'), 'a like artist he has (ODESZA, case aside)');
        assert.ok(r.ids.includes('sc1'), 'a like artist he has not, from SoundCloud');
        assert.ok(!r.ids.includes('sc2') && !r.ids.includes('sc3'), 'no preview, no other artist');
        assert.equal(new Set(r.ids).size, r.ids.length, 'no song twice');
        assert.equal(r.title, 'Radio · Never Be Like You');

        const mix = await radio.dailyMix();
        assert.ok(['f1', 'f2', 'f5'].some((id) => mix.ids.includes(id)), 'the artist of the moment');
        assert.ok(mix.ids.some((id) => id.startsWith('o')), 'and a like one he has');
        assert.ok(!mix.ids.some((id) => id.startsWith('sc')), 'the mix: his own songs only');
        assert.deepEqual((await radio.dailyMix()).ids, mix.ids, 'the same all day');

        const disc = await radio.discoveries();
        assert.deepEqual(disc.ids, ['sc1'], 'discoveries: artists he does not have');

        // Almost nothing played in Kaona yet, years on Last.fm: the mixes start from Last.fm.
        const quiet = { ...library, recentPlays: async () => [] };
        const withLastfm = {
            ...kaona, isSignedIn: () => true,
            lastfmStats: async ({ period }) => ({ artists: period === 'overall' ? [{ name: 'Flume' }, { name: 'Louis The Child' }] : [{ name: 'flume' }] }),
        };
        const r2 = createRadio({ library: quiet, kaona: withLastfm });
        const mix2 = await r2.dailyMix();
        assert.ok(mix2.ids.includes('f1') || mix2.ids.includes('f2'), 'his Last.fm artist, from his server');
        assert.ok(mix2.ids.some((id) => id.startsWith('o')), 'and its like ones he has');
        assert.ok(mix2.ids.includes('sc1'), 'Louis The Child, his on Last.fm, not on his server: from SoundCloud');
        assert.deepEqual((await createRadio({ library: quiet, kaona }).dailyMix()).ids, [], 'without Last.fm nor plays: nothing to start from');
        const disc2 = await r2.discoveries();
        assert.deepEqual(disc2.ids, [], 'Louis The Child is in his Last.fm history: no discovery');

        // Kept on the device: Kaona reopened shows the day's mix at once,
        // its tracks found again from their snapshots, without a search.
        const store = new Map();
        const db = { settings: { get: async (k, d) => (store.has(k) ? structuredClone(store.get(k)) : d), set: async (k, v) => { store.set(k, structuredClone(v)); } } };
        const known = new Map();
        const keeping = { ...library, getTrackSync: (id) => known.get(id) || null, trackSnapshot: (id) => ({ id, title: 'titre ' + id }), adoptSnapshot: (id, s) => { known.set(id, s); return s; } };
        const first = await createRadio({ library: keeping, kaona, db }).dailyMix();
        await new Promise((res) => setTimeout(res, 0));
        assert.ok(store.get('mixes:day'), 'saved on the device');
        let searched = 0;
        const reopened = { ...keeping, albumTracks: async () => { searched++; return []; }, searchCatalogs: async () => { searched++; return []; } };
        const again = await createRadio({ library: reopened, kaona, db }).dailyMix();
        assert.deepEqual(again.ids, first.ids, 'the same mix after a restart');
        assert.equal(searched, 0, 'no search made again');
        assert.ok(first.ids.every((id) => known.has(id)), 'its tracks found again from their snapshots');
    });

    await test('playlist radio: in the spirit of the playlist, none of its songs, two per artist, three engines', async () => {
        // His library: Flume (2 albums), ODESZA, Bonobo; a playlist of Flume and ODESZA songs.
        const artists = [{ id: 'ar:flume', name: 'Flume' }, { id: 'ar:odesza', name: 'ODESZA' }, { id: 'ar:bonobo', name: 'Bonobo' }, { id: 'ar:tourist', name: 'Tourist' }];
        const albums = { 'ar:flume': [{ id: 'al:skin' }, { id: 'al:hifi' }], 'ar:odesza': [{ id: 'al:moment' }], 'ar:bonobo': [{ id: 'al:migration' }], 'ar:tourist': [{ id: 'al:everyday' }] };
        const tracks = {
            'al:skin': [{ id: 'f1', title: 'Never Be Like You', artist: 'Flume', albumKey: 'al:skin' }, { id: 'f2', title: 'Say It', artist: 'Flume' }, { id: 'f3', title: 'Smoke & Retribution', artist: 'Flume' }],
            'al:hifi': [{ id: 'f4', title: 'Sirens', artist: 'Flume' }, { id: 'f5', title: 'Palaces', artist: 'Flume' }],
            'al:moment': [{ id: 'o1', title: 'A Moment Apart', artist: 'ODESZA' }, { id: 'o2', title: 'Higher Ground', artist: 'ODESZA' }, { id: 'o3', title: 'Line of Sight', artist: 'ODESZA' }],
            'al:migration': [{ id: 'b1', title: 'Kerala', artist: 'Bonobo' }, { id: 'b2', title: 'Break Apart', artist: 'Bonobo' }, { id: 'b3', title: 'Bambro Koyo Ganda', artist: 'Bonobo' }],
            'al:everyday': [{ id: 'tr1', title: 'Separate Ways', artist: 'Tourist' }],
        };
        const every = Object.values(tracks).flat();
        const playlist = [tracks['al:skin'][0], tracks['al:skin'][1], tracks['al:moment'][0]]; // f1, f2, o1
        const calls = { similar: [], lb: [], named: [] };
        const library = {
            artists: () => artists,
            artistById: (id) => artists.find((a) => a.id === id),
            albumsOfArtist: (id) => albums[id] || [],
            albumTracks: async (id) => tracks[id] || [],
            getTrackSync: (id) => every.find((t) => t.id === id) || (id.startsWith('sc') ? { id, title: id, artist: 'Someone' } : null),
            playlistById: (id) => (id === 'p1' ? { id, title: 'Soirée' } : null),
            serverPlaylistById: () => null,
            playlistTracks: async () => playlist,
            likedTracks: () => [tracks['al:moment'][1]], // o2 is liked: never proposed
            searchCatalogs: async (q) => [{ kind: 'soundcloud', tracks: [{ id: 'sc:' + q, artist: q, title: 'A ' + q + ' song', access: 'playable' }] }],
            // Last.fm's and LB Radio's named songs, found on his server.
            matchNamed: async (items) => { calls.named.push(...items); return items.map((it) => ({ item: it, track: every.find((t) => t.title === it.title && t.artist === it.artist) || null })); },
            recentPlays: async () => [],
        };
        const kaona = {
            lastfmArtist: async (name) => ({ similar: name === 'Flume' ? [{ name: 'ODESZA', match: 0.9 }, { name: 'Bonobo', match: 0.8 }, { name: 'Louis The Child', match: 0.7 }] : name === 'ODESZA' ? [{ name: 'Tourist', match: 0.8 }, { name: 'Flume', match: 0.7 }] : [] }),
            lastfmTrackSimilar: async ({ artist, title }) => { calls.similar.push(artist + ' — ' + title); return { similar: [{ name: 'Kerala', artist: 'Bonobo' }, { name: 'Say It', artist: 'Flume' }] }; },
            // LB Radio through kaona-api (401 without a token since December 2025): never a direct call.
            listenbrainzRadio: async ({ artist, mode }) => { calls.lb.push(artist + ' · ' + mode); return { via: 'lb-radio', tracks: artist === 'Flume' ? [{ title: 'Line of Sight', artist: 'ODESZA' }, { title: 'Unknown Song', artist: 'Nobody' }] : [] }; },
        };
        const fetchImpl = async () => { throw new Error('no direct call to ListenBrainz'); };
        const radio = createRadio({ library, kaona, fetchImpl });
        const r = await radio.playlistRadio('p1');
        assert.equal(r.title, 'Radio · Soirée');
        assert.equal(r.key, 'radio:pl:p1');
        for (const id of ['f1', 'f2', 'o1']) assert.ok(!r.ids.includes(id), 'nothing of the playlist: ' + id);
        assert.ok(!r.ids.includes('o2'), 'nothing he likes already');
        assert.ok(r.ids.some((id) => id.startsWith('b')), 'a like artist he has (Bonobo), from his server');
        assert.ok(r.ids.includes('tr1'), 'a like artist of its second artist (Tourist)');
        assert.ok(r.ids.includes('sc:Louis The Child'), 'a like artist he has not, from SoundCloud');
        assert.ok(r.ids.includes('o3'), 'LB Radio named a song he has (Line of Sight)');
        assert.ok(calls.similar.some((s) => s.startsWith('Flume — ')), 'Last.fm asked for songs alike the playlist songs');
        assert.deepEqual(calls.lb, ['Flume · medium', 'ODESZA · medium'], 'LB Radio of the playlist’s first artists, through kaona-api');
        assert.ok(calls.named.every((it) => !(it.title === 'Say It' && it.artist === 'Flume')), 'a playlist song named by Last.fm is not looked for');
        const perArtist = new Map();
        for (const id of r.ids) { const t = library.getTrackSync(id); perArtist.set(t.artist, (perArtist.get(t.artist) || 0) + 1); }
        assert.ok([...perArtist.values()].every((n) => n <= 2), 'two songs per artist at most: ' + JSON.stringify([...perArtist]));
        assert.equal(new Set(r.ids).size, r.ids.length, 'no song twice');
        // « Pas pour moi » on an artist: gone from the radio made earlier today too.
        const nopeArtist = library.getTrackSync(r.ids[0]).artist;
        const known = { artist: () => false, song: () => false, isNope: (a) => a === nopeArtist, refreshNopes: async () => {} };
        const sifted = await createRadio({ library, kaona, fetchImpl, known }).playlistRadio('p1');
        assert.ok(sifted.ids.length && sifted.ids.every((id) => library.getTrackSync(id).artist !== nopeArtist), '« Pas pour moi » leaves the radio');
        const again = await radio.playlistRadio('p1');
        assert.deepEqual(again.ids, r.ids, 'the same radio all day');
        assert.equal(calls.lb.length, 4, 'made once per radio instance, two artists each (the second is the « Pas pour moi » one)');
        // A kaona-api from before (no such route: 404), or signed out: the rest of the radio as it is.
        const old = { ...kaona, listenbrainzRadio: async () => { throw Object.assign(new Error('route inconnue'), { status: 404 }); } };
        const without = await createRadio({ library, kaona: old, fetchImpl }).playlistRadio('p1');
        assert.ok(without.ids.length && without.ids.includes('tr1'), 'a radio all the same');
        const out = { ...kaona, isSignedIn: () => false };
        const n = calls.lb.length;
        assert.ok((await createRadio({ library, kaona: out, fetchImpl }).playlistRadio('p1')).ids.length);
        assert.equal(calls.lb.length, n, 'signed out: kaona-api not asked');
        // kaona-api slow (cold, a MusicBrainz lookup first at one call a second): the radio does not wait past its limit (8 s; 50 ms here).
        const slow = { ...kaona, listenbrainzRadio: () => new Promise(() => {}) };
        const t0 = Date.now();
        const capped = await createRadio({ library, kaona: slow, fetchImpl, lbRadioTimeoutMs: 50 }).playlistRadio('p1');
        assert.ok(Date.now() - t0 < 3000, 'not held up by LB Radio: ' + (Date.now() - t0) + ' ms');
        assert.ok(capped.ids.length && capped.ids.includes('tr1'), 'the rest of the radio as it is');
    });

    await test('radio: rerollDaily makes another mix without any song of the previous one', async () => {
        const artists = [
            { id: 'ar:1', name: 'Alpha' },
            { id: 'ar:2', name: 'Beta' },
            { id: 'ar:3', name: 'Gamma' },
        ];
        const albums = {
            'ar:1': [{ id: 'al:1a' }, { id: 'al:1b' }],
            'ar:2': [{ id: 'al:2a' }, { id: 'al:2b' }],
            'ar:3': [{ id: 'al:3a' }, { id: 'al:3b' }],
        };
        const tracks = {
            'al:1a': [{ id: 'a1', title: 'One' }, { id: 'a2', title: 'Two' }, { id: 'a3', title: 'Three' }],
            'al:1b': [{ id: 'a4', title: 'Four' }, { id: 'a5', title: 'Five' }, { id: 'a6', title: 'Six' }],
            'al:2a': [{ id: 'b1', title: 'One' }, { id: 'b2', title: 'Two' }, { id: 'b3', title: 'Three' }],
            'al:2b': [{ id: 'b4', title: 'Four' }, { id: 'b5', title: 'Five' }, { id: 'b6', title: 'Six' }],
            'al:3a': [{ id: 'g1', title: 'One' }, { id: 'g2', title: 'Two' }, { id: 'g3', title: 'Three' }],
            'al:3b': [{ id: 'g4', title: 'Four' }, { id: 'g5', title: 'Five' }, { id: 'g6', title: 'Six' }],
        };
        const now = Date.now();
        // First albumTracks call returns a1..a2 / b1..b2; subsequent calls can also draw from the full pool.
        let calls = 0;
        const library = {
            artists: () => artists,
            artistById: (id) => artists.find((a) => a.id === id),
            albumsOfArtist: (id) => (calls++ < 3 ? [albums[id][0]] : albums[id] || []),
            albumTracks: async (id) => tracks[id] || [],
            searchCatalogs: async () => [],
            recentPlays: async () => [
                { startedAt: now, track: { artistKey: 'ar:1' } },
                { startedAt: now, track: { artistKey: 'ar:2' } },
                { startedAt: now, track: { artistKey: 'ar:3' } },
            ],
        };
        const kaona = { lastfmArtist: async () => ({ similar: [] }) };
        const radio = createRadio({ library, kaona });

        const first = await radio.dailyMix();
        assert.ok(first.ids.length > 0, 'initial daily mix has tracks');
        const firstSet = new Set(first.ids);

        const second = await radio.rerollDaily();
        assert.ok(second.ids.length > 0, 'rerolled daily mix has tracks');
        assert.ok(second.ids.every((id) => !firstSet.has(id)), 'no track from the previous mix in rerollDaily');
        assert.deepEqual((await radio.dailyMix()).ids, second.ids, 'rerollDaily replaces the cached daily mix');
    });

    await test('radio: a mix of the day varied: one song of an album (by its name), two of an artist, never twice in a row', () => {
        // 17 Nov.: songs of a playlist carrying the playlist's album key; four of one album in a row.
        const tr = {};
        const add = (id, artist, album) => { tr[id] = { id, artist, album, albumKey: 'album:sub:s1:playlist' }; return id; };
        const ids = [add('a1', 'A', 'X'), add('a2', 'A', 'X'), add('a3', 'A', 'Y'), add('a4', 'A', 'Z'), add('b1', 'B', 'P'), add('b2', 'B', 'Q'), add('c1', 'C', 'R')];
        const out = daySpread(ids, (id) => tr[id]);
        assert.deepEqual(out.filter((id) => id.startsWith('a')).length, 2, 'two of A');
        assert.ok(!(out.includes('a1') && out.includes('a2')), 'one of album X');
        assert.ok(out.includes('b1') && out.includes('b2') && out.includes('c1'), 'the playlist key does not make one album');
        for (let i = 1; i < out.length; i++) assert.notEqual(tr[out[i]].artist, tr[out[i - 1]].artist, 'never twice in a row');
        // The discoveries: SoundCloud songs with no album, one key per uploader: both of an artist stay.
        const sc = { s1: { id: 's1', artist: 'D', albumKey: 'sc:d' }, s2: { id: 's2', artist: 'D', albumKey: 'sc:d' }, s3: { id: 's3', artist: 'E', albumKey: 'sc:e' } };
        assert.equal(daySpread(['s1', 's2', 's3'], (id) => sc[id], { byAlbum: false }).length, 3, 'byAlbum off: two of D kept');
    });

    await test('radio: the mix of this time of day comes from the listens near this hour (wider when few), two per artist', async () => {
        const at = (h, daysAgo = 1) => { const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(h, 10, 0, 0); return d.getTime(); };
        const h = new Date().getHours();
        const far = (h + 12) % 24;
        const tr = (id, artist) => ({ id, title: id, artist, duration: 200 });
        const known = { a: tr('a', 'X'), b: tr('b', 'X'), c: tr('c', 'X'), d: tr('d', 'Y'), e: tr('e', 'Z') };
        const log = [
            ...['a', 'a', 'b', 'c', 'd'].map((id) => ({ trackId: id, startedAt: at(h), track: known[id] })),
            { trackId: 'e', startedAt: at(far), track: known.e },
        ];
        const library = { recentPlays: async () => log, getTrackSync: (id) => known[id] || null, artists: () => [] };
        const radio = createRadio({ library, kaona: null });
        const r = await radio.hourMix();
        assert.equal(r.key, 'mix:hour');
        // Few listens at this hour (17 Nov.: « Tes nuits » empty): the window grows to the other hours.
        assert.deepEqual([...r.ids].sort(), ['a', 'b', 'd', 'e'], 'two of X at most (the most played), then the other hours');
        // A song played from elsewhere (not in the library) is left out: its page could not show it.
        const lib2 = { recentPlays: async () => [{ trackId: 'z', startedAt: at(h), track: tr('z', 'Q') }, ...log], getTrackSync: (id) => known[id] || null, artists: () => [] };
        const r2 = await createRadio({ library: lib2, kaona: null }).hourMix();
        assert.ok(!r2.ids.includes('z'), 'only songs of the library');
        assert.ok(['morning', 'afternoon', 'evening', 'night'].includes(radio.hourSlot()));
    });
}
