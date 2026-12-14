import assert from 'node:assert/strict';
import {
    parseSearchQuery,
    isLosslessTrack,
    isHiResTrack,
    matchesTrackFilter,
    filterSearchResults,
    hasQueryToken,
    toggleQueryToken,
    searchFilterChips,
} from '../src/app/search-filters.js';
import { computeStats, bestStreakDays, weekdayLabels, listeningReport } from '../src/app/stats.js';
import { hasIcon } from '../src/app/icons.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

export async function searchStatsTests(test) {
    await test('search-filters: parses structured tokens, ranges, quotes, and bare text', () => {
        const q = parseSearchQuery('artist:"Daft Punk" year:2001-2013 is:liked is:lossless source:local harder better');
        assert.equal(q.hasFilters, true);
        assert.equal(q.text, 'harder better');
        assert.deepEqual(q.filters.artists, ['daft and punk'].map(() => 'daft punk'));
        assert.deepEqual(q.filters.years, [{ min: 2001, max: 2013 }]);
        assert.deepEqual(q.filters.sources, ['local']);
        assert.equal(q.filters.flags.has('liked'), true);
        assert.equal(q.filters.flags.has('lossless'), true);

        const q2 = parseSearchQuery('artiste:Uppermost annee:>=2018 is:favori');
        assert.deepEqual(q2.filters.artists, ['uppermost']);
        assert.deepEqual(q2.filters.years, [{ min: 2018, max: Infinity }]);
        assert.equal(q2.filters.flags.has('liked'), true);
    });

    await test('search-filters: matchesTrackFilter, filterSearchResults, and toggleQueryToken', () => {
        const tracks = [
            { id: 'local:1', title: 'Veridis Quo', artist: 'Daft Punk', album: 'Discovery', year: 2001, source: 'local', path: '/music/01.flac' },
            { id: 'sub:s1:2', title: 'Aerodynamic', artist: 'Daft Punk', album: 'Discovery', year: 2001, source: 'sub', serverId: 's1', suffix: 'mp3' },
            { id: 'sub:s2:3', title: 'Beautiful Light', artist: 'Uppermost', album: 'Control', year: 2012, source: 'sub', serverId: 's2', format: 'flac' },
        ];
        const albums = [
            { id: 'al1', title: 'Discovery', artist: 'Daft Punk', year: 2001, source: 'local' },
            { id: 'al2', title: 'Control', artist: 'Uppermost', year: 2012, source: 'sub', serverId: 's2' },
        ];
        const ctx = {
            isLiked: (id) => id === 'local:1' || id === 'sub:s2:3',
            isOffline: (id) => id === 'sub:s2:3',
            serverById: (sid) => (sid === 's1' ? { kind: 'jellyfin' } : { kind: 'uppwind' }),
        };

        assert.equal(isLosslessTrack(tracks[0]), true);
        assert.equal(isLosslessTrack(tracks[1]), false);

        // is:hires: lossless and above the CD, by the catalog's fields.
        assert.equal(isHiResTrack({ codec: 'FLAC', lossless: true, bitDepth: 24, sampleRate: 96000 }), true);
        assert.equal(isHiResTrack({ codec: 'FLAC', lossless: true, bitDepth: 16, sampleRate: 44100 }), false);
        assert.equal(isHiResTrack({ codec: 'MP3', lossless: false, sampleRate: 96000 }), false);
        assert.equal(isLosslessTrack({ codec: 'ALAC', lossless: true }), true, 'the scanner’s fields count');
        const hi = parseSearchQuery('is:hires').filters;
        assert.equal(hi.flags.has('hires'), true);
        assert.equal(hi.flags.has('lossless'), false);
        assert.equal(matchesTrackFilter({ ...tracks[0], bitDepth: 24, sampleRate: 96000 }, hi, ctx), true);
        assert.equal(matchesTrackFilter(tracks[0], hi, ctx), false, 'a CD-quality flac is not hi-res');

        const { filters } = parseSearchQuery('is:liked is:lossless year:<=2010');
        assert.equal(matchesTrackFilter(tracks[0], filters, ctx), true);
        assert.equal(matchesTrackFilter(tracks[1], filters, ctx), false);
        assert.equal(matchesTrackFilter(tracks[2], filters, ctx), false);

        const byUppwind = filterSearchResults({ tracks, albums, artists: [] }, parseSearchQuery('source:uppwind').filters, ctx);
        assert.deepEqual(byUppwind.tracks.map((t) => t.id), ['sub:s2:3']);
        assert.deepEqual(byUppwind.albums.map((a) => a.id), ['al2']);

        // toggleQueryToken adds and removes tokens cleanly
        let raw = 'daft punk';
        raw = toggleQueryToken(raw, 'is:liked');
        assert.equal(hasQueryToken(raw, 'is:liked'), true);
        assert.equal(raw, 'daft punk is:liked');
        raw = toggleQueryToken(raw, 'is:liked');
        assert.equal(hasQueryToken(raw, 'is:liked'), false);
        assert.equal(raw, 'daft punk');
    });

    await test('search-filters: one syntax for the search and the smart playlists, source chips of the linked sources', () => {
        // duration: and is:unplayed.
        const q = parseSearchQuery('night duration:<180 is:unplayed');
        assert.equal(q.text, 'night');
        assert.deepEqual(q.filters.durations, [{ min: -Infinity, max: 179 }]);
        assert.ok(q.filters.flags.has('unplayed'));
        assert.equal(q.hasFilters, true);
        const short = { id: 'a', title: 'Nightcall', artist: 'Kavinsky', durationMs: 170000, playCount: 0 };
        const played = { ...short, id: 'b', playCount: 3 };
        const long = { ...short, id: 'c', durationMs: 400000 };
        assert.equal(matchesTrackFilter(short, q.filters), true);
        assert.equal(matchesTrackFilter(played, q.filters), false, 'is:unplayed');
        assert.equal(matchesTrackFilter(long, q.filters), false, 'duration:<180');
        // A track-level rule leaves the album and artist cards out.
        const r = filterSearchResults({ tracks: [short], albums: [{ title: 'OutRun', artist: 'Kavinsky' }], artists: [{ name: 'Kavinsky' }] }, q.filters);
        assert.deepEqual([r.tracks.length, r.albums.length, r.artists.length], [1, 0, 0]);

        // The chips: the flags always, a source only when it is linked.
        const tokens = (o) => searchFilterChips(o).map(([t]) => t);
        // One « Lossless » chip (Lucas, 18 Nov.): no Hi-Res chip, is:hires still typed.
        assert.deepEqual(tokens({}), ['is:liked', 'is:offline', 'is:lossless']);
        assert.deepEqual(tokens({ kinds: ['jellyfin', 'soundcloud'], hasLocal: true }), ['is:liked', 'is:offline', 'is:lossless', 'source:local', 'source:soundcloud']);
        // A drawn icon (icons.js) before « Hors ligne », no font symbol in a label.
        const offline = searchFilterChips({}).find(([tk]) => tk === 'is:offline');
        assert.equal(offline[2], 'offline');
        assert.ok(hasIcon(offline[2]));
        for (const [, label, ico] of searchFilterChips({ kinds: ['spotify'], hasLocal: true })) {
            assert.ok(!/[←-⯿]/.test(label), 'a label without a symbol: ' + label);
            if (ico) assert.ok(hasIcon(ico), ico);
        }
        assert.ok(tokens({ kinds: ['spotify', 'uppwind'] }).includes('source:spotify'));
    });

    await test('search-filters (18 nov.): « Lossless » finds every FLAC of a Jellyfin library, from its list alone', async () => {
        // Detection from what Jellyfin's list gives (no song's details asked).
        assert.equal(isLosslessTrack({ suffix: 'flac' }), true, 'the container alone');
        assert.equal(isLosslessTrack({ suffix: 'mov,mp4,m4a,3gp,3g2,mj2', codec: 'ALAC' }), true, 'ALAC in an m4a');
        assert.equal(isLosslessTrack({ suffix: 'mov,mp4,m4a,3gp,3g2,mj2', codec: 'AAC' }), false);
        assert.equal(isLosslessTrack({ contentType: 'audio/x-flac' }), true);
        assert.equal(isLosslessTrack({ suffix: 'wav' }), true);
        assert.equal(isLosslessTrack({ suffix: 'aiff' }), true);
        assert.equal(isLosslessTrack({ path: '/music/a/01 Song.FLAC' }), true, 'the file’s extension');
        assert.equal(isLosslessTrack({ suffix: 'mp3', codec: 'MP3', lossless: false }), false);

        // A fake Jellyfin: 300 FLAC (a third 24/96), 50 FLAC whose list has no MediaStreams, 20 ALAC, 200 mp3.
        const songs = [];
        const add = (n, f) => { for (let i = 0; i < n; i++) songs.push(f(songs.length)); };
        const base = (i) => ({ Id: 'id' + i, Name: 'Song ' + i, Type: 'Audio', Artists: ['Artist ' + (i % 30)], Album: 'Album ' + (i % 40), AlbumId: 'al' + (i % 40), RunTimeTicks: 2000000000 + i * 10000000 });
        add(300, (i) => ({ ...base(i), Container: 'flac', MediaStreams: [{ Type: 'Audio', Codec: 'flac', SampleRate: i % 3 ? 44100 : 96000, BitDepth: i % 3 ? 16 : 24, Channels: 2 }] }));
        add(50, (i) => ({ ...base(i), Container: 'flac' }));
        add(20, (i) => ({ ...base(i), Container: 'mov,mp4,m4a,3gp,3g2,mj2', MediaStreams: [{ Type: 'Audio', Codec: 'alac', SampleRate: 44100, BitDepth: 16 }] }));
        add(200, (i) => ({ ...base(i), Container: 'mp3', MediaStreams: [{ Type: 'Audio', Codec: 'mp3', SampleRate: 44100 }] }));
        const fetchImpl = async (u) => {
            const url = new URL(String(u));
            const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
            if (url.pathname === '/Items' && url.searchParams.get('IncludeItemTypes') === 'Audio') {
                const term = (url.searchParams.get('SearchTerm') || '').toLowerCase();
                const list = songs.filter((s) => !term || s.Name.toLowerCase().includes(term));
                const st = Number(url.searchParams.get('StartIndex') || 0);
                const lim = Number(url.searchParams.get('Limit') || 1e9);
                return json({ Items: list.slice(st, st + lim), TotalRecordCount: list.length });
            }
            return json({ Items: [], TotalRecordCount: 0 });
        };
        const db = createLocalDb({ storage: memoryStorage() });
        await db.servers.add({ id: 's1', kind: 'jellyfin', name: 'NAS', url: 'https://jf.test', username: 'lucas', token: 'tok', salt: 'u1' });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const library = createLibrary({ db, platform, kaona: createKaonaClient({ db }) });
        await library.load();
        // No index asked beforehand: the search asks for it (app.js does it later at a start).
        const all = await library.search('is:lossless');
        assert.equal(all.tracks.length, 370, 'every lossless song, not the first hundred');
        assert.ok(all.tracks.every((t) => isLosslessTrack(t)));
        // With words, Jellyfin's search answers 50 songs; the index has the others.
        assert.equal((await library.search('is:lossless song')).tracks.length, 370, 'not only the FLAC among the server’s 50 hits');
        assert.equal((await library.search('is:lossless song 1')).tracks.length, new Set(songs.slice(0, 370).filter((s) => s.Name.includes('Song 1')).map((s) => s.Id)).size);
        assert.equal((await library.search('is:hires')).tracks.length, 100, 'is:hires typed: the 24/96 third');
        const ids = (await library.search('is:lossless song')).tracks.map((t) => t.id);
        assert.equal(new Set(ids).size, ids.length, 'a song found by the index and the server: once');
    });

    await test('search-filters: is:offline keeps only the albums this device can play offline', () => {
        const { filters } = parseSearchQuery('is:offline');
        const albums = [{ id: 'a1', title: 'Local', artist: 'X', source: 'local' }, { id: 'a2', title: 'Server', artist: 'Y', source: 'sub' }];
        const r = filterSearchResults({ tracks: [], albums, artists: [] }, filters, { albumOffline: (a) => a.source === 'local', isOffline: () => false });
        assert.deepEqual(r.albums.map((a) => a.id), ['a1']);
        assert.deepEqual(filterSearchResults({ tracks: [], albums, artists: [] }, filters, {}).albums, [], 'no way to know: no album');
    });

    await test('stats: period filtering (7d, 30d, 12m, all), bestStreak, weekdays, and sources', () => {
        const day = 86400000;
        const now = new Date(2026, 9, 19, 14, 0, 0).getTime(); // Monday Oct 19, 2026
        const catalog = {
            'local:1': { id: 'local:1', title: 'Local Song', artist: 'Artist A', source: 'local' },
            'sub:u1:2': { id: 'sub:u1:2', title: 'Uppwind Song', artist: 'Uppermost', source: 'sub', service: 'uppwind' },
            'yt:abc': { id: 'yt:abc', title: 'YT Song', artist: 'Artist B', source: 'youtube' },
        };
        const rows = [
            // Recent 2-day streak (Today Monday + Yesterday Sunday)
            { trackId: 'local:1', startedAt: now - 1000, msPlayed: 180000, counted: 1 },
            { trackId: 'sub:u1:2', startedAt: now - day, msPlayed: 240000, counted: 1 },
            // 20 days ago: a 4-day historical streak
            { trackId: 'sub:u1:2', startedAt: now - 20 * day, msPlayed: 200000, counted: 1 },
            { trackId: 'sub:u1:2', startedAt: now - 21 * day, msPlayed: 200000, counted: 1 },
            { trackId: 'local:1', startedAt: now - 22 * day, msPlayed: 200000, counted: 1 },
            { trackId: 'yt:abc', startedAt: now - 23 * day, msPlayed: 200000, counted: 1 },
            // 200 days ago
            { trackId: 'yt:abc', startedAt: now - 200 * day, msPlayed: 300000, counted: 1 },
        ];

        const s7 = computeStats(rows, (id) => catalog[id] || null, { now, period: '7d' });
        assert.equal(s7.plays, 2);
        assert.equal(s7.totalMs, 420000);
        assert.equal(s7.streak, 2, 'current streak is 2 days');
        assert.equal(s7.bestStreak, 4, 'best all-time streak is 4 days');
        assert.equal(s7.weekdays.length, 7);
        assert.equal(weekdayLabels().length, 7);
        assert.equal(s7.weekdays[0], 180000, 'Monday ms');
        assert.equal(s7.weekdays[6], 240000, 'Sunday ms');

        const s30 = computeStats(rows, (id) => catalog[id] || null, { now, period: '30d' });
        assert.equal(s30.plays, 6);

        const sAll = computeStats(rows, (id) => catalog[id] || null, { now, period: 'all' });
        assert.equal(sAll.plays, 7);
        assert.equal(sAll.sources[0].label, 'Uppwind');
        assert.equal(sAll.sources[0].ms, 640000);
        assert.equal(bestStreakDays([]), 0);
    });

    await test('listening report: since a moment, lossless and Hi-Res by time, the sources', () => {
        const DAY = 86400000;
        const now = 10 * DAY;
        const tracks = {
            'sub:s1:a': { title: 'A', artist: 'X', codec: 'FLAC', lossless: true, bitDepth: 24, sampleRate: 96000 },
            'sub:s1:b': { title: 'B', artist: 'X', codec: 'FLAC', lossless: true, bitDepth: 16, sampleRate: 44100 },
            'local:c': { title: 'C', artist: 'Y', codec: 'MP3', lossless: false },
            'sc:d': { title: 'D', artist: 'Z', service: 'soundcloud' },
        };
        const rows = [
            { trackId: 'sub:s1:a', startedAt: now - DAY, msPlayed: 60000, counted: 1 },
            { trackId: 'sub:s1:b', startedAt: now - 2 * DAY, msPlayed: 120000, counted: 1 },
            { trackId: 'local:c', startedAt: now - 3 * DAY, msPlayed: 60000, counted: 1 },
            { trackId: 'sc:d', startedAt: now - 4 * DAY, msPlayed: 60000, counted: 1 },
            { trackId: 'local:c', startedAt: now - 5 * DAY, msPlayed: 60000, counted: 0 },
            { trackId: 'sub:s1:a', startedAt: now - 20 * DAY, msPlayed: 60000, counted: 1 },
        ];
        const r = listeningReport(rows, (id) => tracks[id] || null, { since: now - 7 * DAY, now, sourceLabel: (t) => (t.service === 'soundcloud' ? 'SoundCloud' : '') });
        assert.equal(r.plays, 4, 'counted rows of the week only');
        assert.equal(r.ms, 300000);
        assert.equal(r.known, true);
        assert.equal(r.lossless, 75, '180 s of 240 s whose file is known');
        assert.equal(r.hires, 25, 'the 24/96 minute');
        assert.deepEqual(r.sources.map((s) => [s.label, s.share]).slice(0, 1), [['Serveur musical', 60]]);
        assert.equal(r.sources.find((s) => s.label === 'SoundCloud').plays, 1);
        const none = listeningReport(rows, () => null, { since: now + DAY, now });
        assert.deepEqual([none.plays, none.known, none.lossless], [0, false, null]);
    });
}
