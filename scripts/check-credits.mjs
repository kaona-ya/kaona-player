// Credits (src/app/credits.js) and « Prochainement » (src/app/upcoming.js),
// with the shared MusicBrainz queue (src/sources/musicbrainz.js) and what the
// sources give them (Spotify's dated-ahead albums and followed artists,
// SoundCloud's followings, Jellyfin's People). Fake answers only, no network.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createMusicBrainz, mbClient, mbPhrase } from '../src/sources/musicbrainz.js';
import { createCoverFinder } from '../src/sources/coverart.js';
import { createSpotify, resetSpotifyPause } from '../src/sources/spotify.js';
import { createSoundCloud, resetSoundcloudUsage } from '../src/sources/soundcloud.js';
import { createJellyfin } from '../src/sources/jellyfin.js';
import {
    parseRelease, albumCredits, trackCredits, personOn, mergeEntries, serverEntry, serverCreditsOf,
    parseDiscogsCredits, pickRelease, albumKey, createCredits,
} from '../src/app/credits.js';
import {
    classify, sortKey, countdown, dateLabel, localDay, addDays, seedArtists, releaseGroupsQuery,
    parseReleaseGroups, mergeReleases, upcomingOf, releasedOf, spotifyUpcomingItems, createUpcoming,
} from '../src/app/upcoming.js';

const DAY = 86400000;
const resp = (body, status = 200, headers = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => headers[k] ?? headers[String(k).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => (body == null ? '' : JSON.stringify(body)),
});
const memDb = (init = {}) => {
    const m = { ...init };
    return { m, settings: { get: async (k, fb = null) => (k in m ? m[k] : fb), set: async (k, v) => { m[k] = v; } } };
};
const spaces = (s) => String(s).replace(/[  ]/g, ' ');

// Shaped like MusicBrainz's answer to /release/<id>?inc=…recording-level-rels+work-level-rels.
const RELEASE = {
    id: 'rel-cd',
    title: 'Random Access Memories',
    relations: [
        { 'target-type': 'artist', type: 'producer', attributes: [], artist: { id: 'tb', name: 'Thomas Bangalter' } },
        { 'target-type': 'artist', type: 'producer', attributes: [], artist: { id: 'gm', name: 'Guy-Manuel de Homem-Christo' } },
        { 'target-type': 'artist', type: 'mastering', attributes: [], artist: { id: 'bl', name: 'Bob Ludwig' } },
        { 'target-type': 'artist', type: 'mix', attributes: [], artist: { id: 'mg', name: 'Mick Guzauski' } },
        { 'target-type': 'artist', type: 'art direction', attributes: [], artist: { id: 'wf', name: 'Warren Fu' } },
        { 'target-type': 'label', type: 'phonographic copyright', label: { name: 'Columbia' } },
    ],
    media: [{
        position: 1,
        tracks: [
            { position: 1, title: 'Give Life Back to Music', recording: { id: 'r1', title: 'Give Life Back to Music', relations: [
                { 'target-type': 'artist', type: 'instrument', attributes: ['bass guitar'], artist: { id: 'ne', name: 'Nathan East' } },
                { 'target-type': 'artist', type: 'producer', attributes: ['co'], artist: { id: 'te', name: 'Todd Edwards' } },
                { 'target-type': 'work', type: 'performance', work: { id: 'w1', title: 'Give Life Back to Music', relations: [
                    { 'target-type': 'artist', type: 'writer', attributes: [], artist: { id: 'tb', name: 'Thomas Bangalter' } },
                    { 'target-type': 'artist', type: 'writer', attributes: [], artist: { id: 'nr', name: 'Nile Rodgers' } },
                ] } },
            ] } },
            { position: 2, title: 'The Game of Love', recording: { id: 'r2', title: 'The Game of Love', relations: [
                { 'target-type': 'artist', type: 'vocal', attributes: ['lead vocals'], artist: { id: 'dp', name: 'Daft Punk' } },
                { 'target-type': 'artist', type: 'instrument', attributes: ['bass guitar'], artist: { id: 'ne', name: 'Nathan East' } },
            ] } },
            { position: 3, title: 'Giorgio by Moroder', recording: { id: 'r3', title: 'Giorgio by Moroder', relations: [] } },
        ],
    }],
};
const names = (people) => people.map((p) => p.name);

export async function creditsTests(test) {
    // ----- The shared MusicBrainz queue --------------------------------------------
    await test('musicbrainz: one request at a time, 1.1 s apart, what Lucas opened first, a named client', async () => {
        let clock = 0;
        const sleep = async (ms) => { clock += ms; };
        const seen = [];
        const mb = createMusicBrainz({ fetchImpl: async (url, init) => { seen.push({ q: new URL(url).searchParams.get('query'), at: clock, ua: init.headers['User-Agent'], fmt: new URL(url).searchParams.get('fmt') }); return resp({ q: url }); }, now: () => clock, sleep });
        const a = mb.search('release', 'a', { priority: 'low' });
        const b = mb.search('release', 'b', { priority: 'low' });
        const c = mb.search('release', 'c', { priority: 'high' });
        await Promise.all([a, b, c]);
        assert.deepEqual(seen.map((x) => x.q), ['a', 'c', 'b'], 'the album opened goes before the background look');
        assert.deepEqual(seen.map((x) => x.at), [0, 1100, 2200]);
        assert.ok(seen.every((x) => x.ua === mbClient() && x.fmt === 'json'));
        assert.ok(!/@/.test(mbClient()), 'no e-mail in the User-Agent');
        await mb.search('release', 'a', { priority: 'low' });
        assert.equal(seen.length, 3, 'the same question minutes later: the same answer, not asked again');
        assert.equal(mbPhrase('Discovery "Live" \\ x'), '"Discovery Live x"');
    });

    await test('musicbrainz: a 503 makes everyone wait, the request is asked again, then given up', async () => {
        let clock = 0;
        const sleep = async (ms) => { clock += ms; };
        let n = 0;
        const mb = createMusicBrainz({ fetchImpl: async () => (++n === 1 ? resp({}, 503) : resp({ fine: true })), now: () => clock, sleep });
        const v = await mb.lookup('release', 'x', ['recordings']);
        assert.equal(v.fine, true);
        assert.equal(n, 2);
        assert.ok(clock >= 4000, 'a pause after the 503: ' + clock);
        const busy = createMusicBrainz({ fetchImpl: async () => resp({}, 503, { 'Retry-After': '2' }), now: () => clock, sleep, retries: 2 });
        await assert.rejects(busy.get('/artist/', { query: 'y' }), (e) => e.busy === true && e.status === 503);
    });

    await test('covers: the cover finder asks through the shared MusicBrainz queue (coverart.js still finds the front)', async () => {
        let q = '';
        const heads = [];
        const finder = createCoverFinder({
            mb: { search: async (entity, query) => { assert.equal(entity, 'release'); q = query; return { releases: [{ id: 'r1', score: 95, 'release-group': { id: 'g1' } }, { id: 'r0', score: 40 }] }; } },
            fetchImpl: async (url, init) => { heads.push([url, init && init.method]); return { ok: url.includes('/release-group/g1/') }; },
        });
        assert.equal(await finder.find({ artist: 'Daft Punk', album: 'Discovery "Live"' }), 'https://coverartarchive.org/release-group/g1/front-500');
        assert.equal(q, 'release:"Discovery Live" AND artist:"Daft Punk"');
        assert.deepEqual(heads.map((h) => h[0].replace('https://coverartarchive.org', '')), ['/release/r1/front-500', '/release-group/g1/front-500']);
        assert.ok(heads.every((h) => h[1] === 'HEAD'));
        assert.equal(await finder.find({ artist: '', album: 'X' }), null);
    });

    // ----- Credits: reading MusicBrainz ----------------------------------------------
    await test('credits: a release\'s relationships become roles (album, recordings, works), each person once', () => {
        const e = parseRelease(RELEASE);
        assert.equal(e.mb, 'rel-cd');
        assert.equal(e.tracks.length, 3);
        assert.equal(e.people.filter((p) => p[0] === 'Thomas Bangalter').length, 1, 'producer and writer: one person');
        assert.ok(!e.people.some((p) => p[0] === 'Warren Fu'), 'art direction is not a credit of the sound');
        const g = albumCredits(e);
        assert.deepEqual(g.map((x) => x.role), ['producer', 'mix', 'mastering', 'writer', 'performer']);
        const prod = g[0].people;
        assert.deepEqual(names(prod), ['Guy-Manuel de Homem-Christo', 'Thomas Bangalter', 'Todd Edwards'], 'the whole album first');
        assert.equal(prod[0].album, true);
        assert.deepEqual([prod[2].album, prod[2].tracks, prod[2].notes], [false, 1, ['co']]);
        const perf = g.find((x) => x.role === 'performer').people;
        assert.deepEqual(perf.map((p) => [p.name, p.tracks, p.notes.join()]), [['Nathan East', 2, 'bass guitar'], ['Daft Punk', 1, 'lead vocals']]);
        assert.equal(g.find((x) => x.role === 'mastering').people[0].mbid, 'bl');
        // Each instrument once, whatever order two songs list them in (a real release: Greg Leisz).
        const steel = { people: [['Greg Leisz', 'gl']], album: [], tracks: [{ title: 'a', c: [['performer', 0, 'pedal steel guitar, lap steel guitar']] }, { title: 'b', c: [['performer', 0, 'lap steel guitar, pedal steel guitar']] }] };
        assert.deepEqual(albumCredits(steel)[0].people[0].notes, ['pedal steel guitar', 'lap steel guitar']);
    });

    await test('credits: a song\'s own credits, then its album\'s; found by title, else by its place', () => {
        const e = parseRelease(RELEASE);
        const one = trackCredits(e, { title: 'Give Life Back To Music (Remastered)', trackNo: 9 });
        assert.deepEqual(one.map((x) => x.role), ['producer', 'mix', 'mastering', 'writer', 'performer']);
        assert.deepEqual(names(one.find((x) => x.role === 'writer').people).sort(), ['Nile Rodgers', 'Thomas Bangalter']);
        assert.ok(one.find((x) => x.role === 'producer').people.some((p) => p.name === 'Todd Edwards' && !p.album));
        const third = trackCredits(e, { title: 'Titre local mal nommé', trackNo: 3, discNo: 1 });
        assert.deepEqual(third.map((x) => x.role), ['producer', 'mix', 'mastering'], 'by its place: the album\'s credits only');
        assert.ok(third[0].people.every((p) => p.album));
        assert.deepEqual(trackCredits(null, { title: 'x' }), []);
    });

    await test('credits: a person on an album, by MBID (a namesake stays someone else) or by name', () => {
        const e = parseRelease(RELEASE);
        const tb = personOn(e, { name: 'Thomas Bangalter', mbid: 'tb' });
        assert.deepEqual(tb.album, ['producer']);
        assert.deepEqual(tb.tracks, [{ title: 'Give Life Back to Music', roles: ['writer'] }]);
        assert.deepEqual(tb.roles, ['producer', 'writer']);
        assert.equal(personOn(e, { name: 'Thomas Bangalter', mbid: 'someone-else' }), null);
        assert.deepEqual(personOn(e, { name: 'thomas  bangalter' }).roles, ['producer', 'writer']);
        assert.equal(personOn(e, { name: 'Pharrell Williams' }), null);
    });

    await test('credits: the servers\' own (OpenSubsonic contributors, Jellyfin People) merge with MusicBrainz\'s', () => {
        const sub = serverCreditsOf({
            contributors: [
                { role: 'mixer', artist: { name: 'Mick Guzauski' } },
                { role: 'producer', artist: { name: 'Todd Edwards' } },
                { role: 'performer', subRole: 'guitar', artist: { name: 'Paul Jackson Jr.' } },
                { role: 'maincredit', artist: { name: 'Daft Punk' } },
            ],
            displayComposer: 'Thomas Bangalter; Nile Rodgers',
        });
        assert.deepEqual(sub.map((c) => c.role), ['mix', 'producer', 'performer', 'composer', 'composer']);
        assert.equal(sub[2].note, 'guitar');
        const jf = serverCreditsOf({ people: [{ name: 'Mike Dean', type: 'Mixer' }, { Name: 'Kanye West', Type: 'Producer' }, { name: 'Some Actor', type: 'Actor' }, { name: 'Sir George Solti', type: 'Conductor' }] });
        assert.deepEqual(jf.map((c) => [c.role, c.name, c.note]), [['mix', 'Mike Dean', ''], ['producer', 'Kanye West', ''], ['performer', 'Sir George Solti', 'conductor']]);
        assert.equal(serverCreditsOf({ title: 'nothing said' }), null);
        const srv = serverEntry([{ title: 'Give Life Back to Music', track: 1, disc: 1, credits: sub }, { title: 'No credits', track: 2, credits: [] }], 'subsonic');
        assert.equal(srv.tracks.length, 1);
        const m = mergeEntries({ ...parseRelease(RELEASE), src: ['musicbrainz'] }, srv);
        assert.deepEqual(m.src, ['musicbrainz', 'subsonic']);
        assert.equal(m.people.filter((p) => p[0] === 'Mick Guzauski').length, 1, 'the server\'s name is MusicBrainz\'s person');
        assert.equal(m.people.find((p) => p[0] === 'Mick Guzauski')[1], 'mg', 'with its MBID');
        const g = albumCredits(m);
        const mix = g.find((x) => x.role === 'mix').people;
        assert.deepEqual(mix.map((p) => [p.name, p.album, p.tracks]), [['Mick Guzauski', true, 1]]);
        assert.deepEqual(names(g.find((x) => x.role === 'composer').people).sort(), ['Nile Rodgers', 'Thomas Bangalter']);
        assert.ok(names(g.find((x) => x.role === 'performer').people).includes('Paul Jackson Jr.'));
        assert.equal(mergeEntries(null, srv), srv);
    });

    await test('credits: Discogs\' roles (the hook for a kaona-api route) read as ours', () => {
        const list = parseDiscogsCredits([
            { name: 'Mike Dean (2)', role: 'Mixed By, Producer [Additional]' },
            { name: 'Bob Ludwig', role: 'Mastered By' },
            { name: 'Kanye West', role: 'Executive-Producer' },
            { name: 'Noah Goldstein', anv: 'Noah G.', role: 'Recorded By' },
            { name: 'Someone*', role: 'Photography By' },
        ]);
        assert.deepEqual(list.map((c) => [c.role, c.name, c.note]), [
            ['mix', 'Mike Dean', ''], ['producer', 'Mike Dean', 'additional'], ['mastering', 'Bob Ludwig', ''],
            ['producer', 'Kanye West', 'executive'], ['recording', 'Noah G.', ''],
        ]);
    });

    await test('credits: the release that is this album (its songs\' number, official, its year; editions and other artists aside)', () => {
        const releases = [
            { id: 'deluxe', score: 100, title: 'Random Access Memories', status: 'Official', 'track-count': 22, date: '2023-05-12', 'artist-credit': [{ name: 'Daft Punk', artist: { name: 'Daft Punk' } }] },
            { id: 'boot', score: 100, title: 'Random Access Memories', status: 'Bootleg', 'track-count': 13, 'artist-credit': [{ name: 'Daft Punk' }] },
            { id: 'cd', score: 100, title: 'Random Access Memories', status: 'Official', 'track-count': 13, date: '2013-05-17', 'artist-credit': [{ name: 'Daft Punk' }] },
            { id: 'tribute', score: 100, title: 'Random Access Memories', status: 'Official', 'track-count': 13, 'artist-credit': [{ name: 'Tribute Band' }] },
            { id: 'low', score: 60, title: 'Random Access Memories', status: 'Official', 'track-count': 13, 'artist-credit': [{ name: 'Daft Punk' }] },
        ];
        assert.equal(pickRelease(releases, { artist: 'Daft Punk', title: 'Random Access Memories (Deluxe Edition)', trackCount: 13, year: 2013 }).id, 'cd');
        assert.equal(pickRelease(releases, { artist: 'Daft Punk', title: 'Random Access Memories', trackCount: 22 }).id, 'deluxe');
        assert.equal(pickRelease([releases[3]], { artist: 'Daft Punk', title: 'Random Access Memories' }), null);
        assert.equal(pickRelease(releases, { artist: 'Daft Punk', title: 'Homework' }), null);
        const va = [{ id: 'x', score: 100, title: 'Now 100', 'artist-credit': [{ name: 'Someone' }] }, { id: 'va', score: 100, title: 'Now 100', 'artist-credit': [{ name: 'Various Artists' }] }];
        assert.equal(pickRelease(va, { artist: 'Various Artists', title: 'Now 100' }).id, 'va');
        assert.equal(albumKey('Daft Punk', 'Discovery (Deluxe Edition)'), albumKey('Daft Punk', 'Discovery'));
        assert.equal(albumKey('Kanye West & JAY-Z', 'Watch the Throne'), 'kanye west|watch the throne');
        assert.equal(albumKey('Daft Punk', ''), '');
    });

    await test('credits: asked once per album when its page opens (two MusicBrainz requests, high priority), kept, found by a person', async () => {
        const db = memDb();
        const asked = [];
        const mb = {
            search: async (entity, q, o) => { asked.push(['search', entity, q, o.priority]); return { releases: [{ id: 'rel-cd', score: 100, title: 'Random Access Memories', status: 'Official', 'track-count': 3, 'artist-credit': [{ name: 'Daft Punk' }] }] }; },
            lookup: async (entity, id, inc, o) => { asked.push(['lookup', entity, id, o.priority, inc.join('+')]); return RELEASE; },
        };
        let clock = Date.parse('2026-11-14T12:00:00');
        const credits = createCredits({ db, mb, now: () => clock });
        const album = { id: 'album:local:1', title: 'Random Access Memories', artist: 'Daft Punk', source: 'local' };
        const tracks = [{ title: 'Give Life Back to Music', trackNo: 1 }, { title: 'The Game of Love', trackNo: 2 }, { title: 'Giorgio by Moroder', trackNo: 3 }];
        const e = await credits.forAlbum(album, tracks);
        assert.deepEqual(asked.map((a) => [a[0], a[1], a[3]]), [['search', 'release', 'high'], ['lookup', 'release', 'high']]);
        assert.equal(asked[0][2], 'release:"Random Access Memories" AND artist:"Daft Punk"');
        assert.ok(asked[1][4].includes('recording-level-rels') && asked[1][4].includes('work-level-rels'));
        assert.equal(e.none, false);
        assert.deepEqual(e.src, ['musicbrainz']);
        // The same album from another source: the same credits, nobody asked.
        const again = await credits.forAlbum({ ...album, id: 'album:sub:nas:42' }, tracks);
        assert.equal(asked.length, 2);
        assert.equal(again.mb, 'rel-cd');
        const bob = await credits.person({ name: 'Bob Ludwig', mbid: 'bl' });
        assert.equal(bob.length, 1);
        assert.deepEqual(bob[0].album, ['mastering']);
        assert.deepEqual(bob[0].ids.sort(), ['album:local:1', 'album:sub:nas:42']);
        assert.equal((await credits.person({ name: 'Nobody Here' })).length, 0);
        // Two months later: asked again.
        clock += 61 * DAY;
        await credits.forAlbum(album, tracks);
        assert.equal(asked.length, 4);
    });

    await test('credits: MusicBrainz off, the album\'s Jellyfin still says its People; MusicBrainz busy, asked again within the hour', async () => {
        const db = memDb({ 'credits:online': false });
        let mbAsked = 0;
        const mb = { search: async () => { mbAsked++; return { releases: [] }; }, lookup: async () => { mbAsked++; return null; } };
        const library = { clientOf: () => ({ kind: 'jellyfin', albumPeople: async (id) => { assert.equal(id, 'a1'); return [{ title: 'Song', track: 1, disc: 1, people: [{ name: 'Mike Dean', type: 'Mixer' }] }]; } }) };
        const credits = createCredits({ db, library, mb });
        const e = await credits.forAlbum({ id: 'album:sub:jf:a1', title: 'X', artist: 'Y', source: 'sub', serverId: 'jf', subId: 'a1' }, []);
        assert.equal(mbAsked, 0);
        assert.deepEqual(albumCredits(e).map((g) => [g.role, names(g.people).join()]), [['mix', 'Mike Dean']]);
        assert.deepEqual(e.src, ['jellyfin']);
        // A SoundCloud playlist has no credits to ask.
        assert.equal(await credits.forAlbum({ id: 'p', title: 'Likes SoundCloud', artist: 'me', service: 'soundcloud' }), null);

        let clock = 0;
        let calls = 0;
        const busy = { search: async () => { calls++; throw Object.assign(new Error('MusicBrainz 503'), { busy: true }); }, lookup: async () => null };
        const c2 = createCredits({ db: memDb(), mb: busy, now: () => clock });
        const album = { id: 'a', title: 'Discovery', artist: 'Daft Punk' };
        const r = await c2.forAlbum(album, []);
        assert.equal(r.retry, true);
        assert.equal(r.none, true);
        await c2.forAlbum(album, []);
        assert.equal(calls, 1, 'within the hour: not asked again');
        clock += 2 * 3600000;
        await c2.forAlbum(album, []);
        assert.equal(calls, 2, 'an hour later: asked again, not two weeks');
    });

    await test('credits: a song with no album (a SoundCloud upload) gets its recording\'s credits', async () => {
        const asked = [];
        const mb = {
            search: async (entity, q) => { asked.push([entity, q]); return { recordings: [{ id: 'rec-1', score: 100, title: 'Night Song', length: 200000, 'artist-credit': [{ name: 'Artist' }] }, { id: 'rec-2', score: 100, title: 'Night Song', length: 400000, 'artist-credit': [{ name: 'Artist' }] }] }; },
            lookup: async (entity, id) => { asked.push([entity, id]); return { id, title: 'Night Song', relations: [{ 'target-type': 'artist', type: 'producer', artist: { id: 'px', name: 'Producer X' } }] }; },
        };
        const credits = createCredits({ db: memDb(), mb });
        const { list } = await credits.forTrack({ title: 'Night Song (Official Audio)', artist: 'Artist, Guest', durationMs: 201000 });
        assert.deepEqual(asked, [['recording', 'recording:"Night Song" AND artist:"Artist"'], ['recording', 'rec-1']]);
        assert.deepEqual(list.map((g) => [g.role, names(g.people).join()]), [['producer', 'Producer X']]);
    });

    // ----- What the sources give « Prochainement » -----------------------------------
    await test('spotify: an album dated after today goes to « Prochainement », its songs are not asked; followed artists', async () => {
        resetSpotifyPause();
        const asked = [];
        const fetchImpl = async (url) => {
            const u = new URL(url);
            asked.push(u.pathname);
            if (u.pathname === '/v1/me/tracks') return resp({ items: [], next: null });
            if (u.pathname === '/v1/search') return resp({ artists: { items: [{ id: 'A1', name: 'Bicep' }] } });
            if (u.pathname === '/v1/artists/A1/albums') return resp({ items: [
                { id: 'soon', name: 'Next One', album_type: 'album', release_date: '2099-01-15', release_date_precision: 'day', artists: [{ name: 'Bicep' }], images: [{ url: 'https://i.scdn.co/x' }], external_urls: { spotify: 'https://open.spotify.com/album/soon' } },
                { id: 'fresh', name: 'Just Out', album_type: 'single', release_date: localDay(Date.now() - 3 * DAY), release_date_precision: 'day', artists: [{ name: 'Bicep' }], images: [] },
            ] });
            if (u.pathname === '/v1/albums/fresh/tracks') return resp({ items: [{ id: 't1', name: 'Just Out', artists: [{ name: 'Bicep' }], duration_ms: 200000 }] });
            if (u.pathname === '/v1/me/following') return resp({ artists: { items: [{ id: 'o', name: 'Overmono' }], next: null } });
            return resp({}, 404);
        };
        const sp = createSpotify({ getToken: async () => ({ accessToken: 'tok', apiBase: 'https://api.spotify.com/v1' }), fetchImpl });
        const r = await sp.releases({ names: ['Bicep'], ids: {}, days: 30 });
        assert.deepEqual(r.upcoming.map((a) => [a.id, a.date, a.type, a.url]), [['soon', '2099-01-15', 'album', 'https://open.spotify.com/album/soon']]);
        assert.deepEqual(r.songs.map((s) => s.id), ['t1']);
        assert.ok(!asked.includes('/v1/albums/soon/tracks'), 'no songs asked for an album not out');
        assert.deepEqual(spotifyUpcomingItems(r.upcoming).map((i) => [i.id, i.sources.join(), i.spotifyUrl]), [['sp:soon', 'spotify', 'https://open.spotify.com/album/soon']]);
        assert.deepEqual(await sp.followedArtists(), [{ name: 'Overmono', id: 'o' }]);
        const refused = createSpotify({ getToken: async () => ({ accessToken: 'tok', apiBase: 'https://api.spotify.com/v1' }), fetchImpl: async () => resp({ error: { status: 403, message: 'Insufficient client scope' } }, 403) });
        await assert.rejects(refused.followedArtists(), (e) => e.status === 403);
    });

    await test('soundcloud and jellyfin: the accounts followed (artists only), an album\'s People in one request', async () => {
        resetSoundcloudUsage();
        const sc = createSoundCloud({
            getToken: async () => ({ accessToken: 't', apiBase: 'https://api.soundcloud.com' }),
            fetchImpl: async (url) => { assert.ok(url.includes('/me/followings')); return resp({ collection: [{ username: 'Overmono', permalink_url: 'https://soundcloud.com/overmono', track_count: 40, followers_count: 1000 }, { username: 'a listener', track_count: 0 }], next_href: null }); },
        });
        assert.deepEqual(await sc.followings(), [{ name: 'Overmono', url: 'https://soundcloud.com/overmono', followers: 1000 }]);
        let seen = '';
        const jf = createJellyfin({ url: 'https://jf.test', token: 't', userId: 'u', fetchImpl: async (url) => { seen = url; return resp({ Items: [{ Name: 'Song', IndexNumber: 1, ParentIndexNumber: 1, People: [{ Name: 'Mike Dean', Type: 'Mixer' }, { Name: 'Kanye West', Type: 'Producer', Role: '' }] }] }); } });
        const songs = await jf.albumPeople('a1');
        assert.ok(seen.includes('ParentId=a1') && seen.includes('Fields=People'), seen);
        assert.deepEqual(songs, [{ title: 'Song', track: 1, disc: 1, people: [{ name: 'Mike Dean', type: 'Mixer', role: '' }, { name: 'Kanye West', type: 'Producer', role: '' }] }]);
    });

    // ----- « Prochainement » --------------------------------------------------------
    await test('upcoming: dates ahead, out lately or neither, at their precision; the order; « dans 5 jours »', () => {
        const today = '2026-11-14';
        assert.equal(classify('2026-11-20', today), 'upcoming');
        assert.equal(classify('2026-11-14', today), 'released', 'out today: « Nouveautés »');
        assert.equal(classify('2026-10-20', today), 'released');
        assert.equal(classify('2026-10-10', today), null, 'more than 30 days ago');
        assert.equal(classify('2026-12', today), 'upcoming');
        assert.equal(classify('2026-11', today), null, 'this month: may be out already');
        assert.equal(classify('2027', today), 'upcoming');
        assert.equal(classify('2026', today), null);
        assert.equal(classify('', today), null);
        assert.deepEqual(['2027', '2026-12', '2026-12-04', '2026-11-20'].sort((a, b) => sortKey(a).localeCompare(sortKey(b))), ['2026-11-20', '2026-12-04', '2026-12', '2027']);
        assert.equal(addDays(today, -30), '2026-10-15');
        assert.equal(addDays('2026-12-31', 1), '2027-01-01');
        assert.equal(spaces(countdown('2026-11-15', today, 'fr')), 'demain');
        assert.equal(spaces(countdown('2026-11-19', today, 'fr')), 'dans 5 jours');
        assert.equal(spaces(countdown('2026-12-29', today, 'fr')), 'dans 6 semaines');
        assert.equal(spaces(countdown('2027-03-14', today, 'fr')), 'dans 4 mois');
        assert.equal(spaces(countdown('2026-11-19', today, 'en')), 'in 5 days');
        assert.equal(countdown('2026-12', today, 'fr'), '');
        const label = spaces(dateLabel('2026-11-20', 'fr'));
        assert.ok(label.includes('20') && label.includes('novembre'), label);
        assert.ok(spaces(dateLabel('2026-12', 'fr')).includes('décembre 2026'));
        assert.equal(localDay(new Date(2026, 0, 5, 23, 30).getTime()), '2026-01-05');
    });

    await test('upcoming: the artists watched, a few of each source in turn (followed first), each once, at most 240', () => {
        const sources = [
            { source: 'soundcloud', artists: [{ name: 'Fred again..' }, { name: 'Overmono' }, { name: 'Bicep' }] },
            { source: 'lastfm', artists: [{ name: 'Bicep', mbid: 'bicep-id' }, { name: 'Daft Punk' }, { name: 'Artiste inconnu' }] },
            { source: 'library', artists: ['overmono', 'Justice'] },
        ];
        const all = seedArtists(sources, 60);
        assert.deepEqual(all.map((a) => [a.name, a.source]), [['Fred again..', 'soundcloud'], ['Bicep', 'lastfm'], ['overmono', 'library'], ['Daft Punk', 'lastfm'], ['Justice', 'library']]);
        assert.equal(all.find((a) => a.name === 'Bicep').mbid, 'bicep-id');
        assert.deepEqual(seedArtists(sources, 2).map((a) => a.name), ['Fred again..', 'Bicep']);
        assert.equal(seedArtists(Array.from({ length: 3 }, (_, i) => ({ source: 's' + i, artists: Array.from({ length: 100 }, (_, j) => `A${i}-${j}`) }))).length, 240);
        assert.equal(releaseGroupsQuery([{ name: 'Daft "Punk"' }, { name: 'Bicep', mbid: 'b-1' }], '2026-10-15'), '(artistname:"Daft Punk" OR arid:b-1) AND firstreleasedate:[2026-10-15 TO *]');
    });

    await test('upcoming: MusicBrainz\'s release groups of the batch\'s own artists (no namesake, no partial name, no bootleg)', () => {
        const json = { 'release-groups': [
            { id: 'rg1', title: '(Re)belle', 'first-release-date': '2026-11-20', 'primary-type': 'Album', 'artist-credit': [{ name: 'Adèle Castillon', artist: { id: 'ac', name: 'Adèle Castillon' } }], releases: [{ status: 'Official' }] },
            { id: 'rg2', title: 'What You Want', 'first-release-date': '2026-12-04', 'primary-type': 'Single', 'artist-credit': [{ name: 'Angèle', joinphrase: ' & ', artist: { id: 'an', name: 'Angèle' } }, { name: 'Justice', artist: { id: 'ju', name: 'Justice' } }] },
            { id: 'rg3', title: 'Other Justice', 'first-release-date': '2026-12-10', 'primary-type': 'Album', 'artist-credit': [{ name: 'Justice', artist: { id: 'ju2', name: 'Justice' } }] },
            { id: 'rg4', title: 'League', 'first-release-date': '2026-12-11', 'primary-type': 'Album', 'artist-credit': [{ name: 'Justice League', artist: { id: 'jl', name: 'Justice League' } }] },
            { id: 'rg5', title: 'On Air', 'first-release-date': '2026-12-12', 'primary-type': 'Broadcast', 'artist-credit': [{ name: 'Adèle Castillon' }] },
            { id: 'rg6', title: 'Bootleg', 'first-release-date': '2026-12-12', 'primary-type': 'Album', 'artist-credit': [{ name: 'Adèle Castillon' }], releases: [{ status: 'Bootleg' }] },
            { id: 'rg7', title: 'Talk', 'first-release-date': '2026-12-13', 'primary-type': 'Album', 'secondary-types': ['Interview'], 'artist-credit': [{ name: 'Adèle Castillon' }] },
            { id: 'rg8', title: 'No date', 'first-release-date': '', 'primary-type': 'Album', 'artist-credit': [{ name: 'Adèle Castillon' }] },
        ] };
        const got = parseReleaseGroups(json, [{ name: 'Adele Castillon' }, { name: 'Justice', mbid: 'ju' }]);
        assert.deepEqual(got.map((x) => x.mbid), ['rg1', 'rg2']);
        assert.deepEqual([got[1].artist, got[1].type, got[1].seed, got[1].url], ['Angèle & Justice', 'single', 'justice', 'https://musicbrainz.org/release-group/rg2']);
        assert.equal(got[0].cover, 'https://coverartarchive.org/release-group/rg1/front-250');
    });

    await test('upcoming: one item per release (Spotify\'s day and picture, MusicBrainz\'s EP); announced soonest first, out latest first', () => {
        const mbItem = { id: 'mb:rg8', mbid: 'rg8', title: 'Night Moves', artist: 'Bicep', date: '2026-12', type: 'ep', sources: ['musicbrainz'], cover: 'caa', url: 'mb-url' };
        const spItem = { id: 'sp:1', title: 'Night Moves', artist: 'Bicep', date: '2026-12-04', type: 'single', sources: ['spotify'], cover: 'sp-img', spotifyUrl: 'sp-url' };
        const one = mergeReleases([mbItem, spItem]);
        assert.equal(one.length, 1);
        assert.deepEqual([one[0].date, one[0].sources.join(), one[0].cover, one[0].type, one[0].url, one[0].spotifyUrl], ['2026-12-04', 'musicbrainz,spotify', 'sp-img', 'ep', 'mb-url', 'sp-url']);
        const today = '2026-11-14';
        const items = [
            { title: 'B', artist: 'x', date: '2026-12' }, { title: 'A', artist: 'x', date: '2026-11-20' }, { title: 'C', artist: 'x', date: '2027' },
            { title: 'Out', artist: 'x', date: '2026-11-01' }, { title: 'Out today', artist: 'x', date: '2026-11-14' }, { title: 'Old', artist: 'x', date: '2026-09-01' },
        ];
        assert.deepEqual(upcomingOf(items, today).map((i) => i.title), ['A', 'B', 'C']);
        assert.deepEqual(releasedOf(items, today).map((i) => i.title), ['Out today', 'Out']);
    });

    await test('upcoming: once a day, behind (low priority), SoundCloud followings + Last.fm + plays + library; Spotify follows refused for a week', async () => {
        let clock = Date.parse('2026-11-14T12:00:00');
        const db = memDb({ 'releases:spotify': { at: clock, upcoming: [{ id: 'sp1', title: 'Spotify Only', artist: 'Overmono', date: '2026-12-01', precision: 'day', type: 'album', cover: 'x', url: 'https://open.spotify.com/album/sp1' }] } });
        const searches = [];
        const mb = {
            search: async (entity, q, o) => {
                searches.push({ entity, q, priority: o.priority, limit: o.limit });
                return { 'release-groups': [
                    { id: 'rgA', title: 'Soon', 'first-release-date': '2026-11-20', 'primary-type': 'Album', 'artist-credit': [{ name: 'Fred again..', artist: { id: 'f' } }] },
                    { id: 'rgB', title: 'Out Lately', 'first-release-date': '2026-11-01', 'primary-type': 'Single', 'artist-credit': [{ name: 'Bicep' }] },
                    { id: 'rgC', title: 'Someone else', 'first-release-date': '2026-11-22', 'primary-type': 'Album', 'artist-credit': [{ name: 'Fred' }] },
                ] };
            },
        };
        let spAsked = 0;
        const library = {
            soundcloudServer: { id: 'sc' },
            spotifyServer: { id: 'sp' },
            clientOf: (id) => (id === 'sc'
                ? { followings: async () => [{ name: 'Fred again..' }, { name: 'Overmono' }] }
                : { followedArtists: async () => { spAsked++; throw Object.assign(new Error('forbidden'), { status: 403 }); } }),
            recentPlays: async () => [{ track: { artist: 'Bicep, Guest' } }, { track: { artist: 'Bicep' } }],
            artists: () => [{ name: 'Daft Punk', albumCount: 3, trackCount: 30 }, { name: 'Artiste inconnu', albumCount: 9, trackCount: 90 }],
        };
        const kaona = { isSignedIn: () => true, lastfmStats: async ({ period }) => ({ artists: period === '3month' ? [{ name: 'Bicep' }] : [] }), scrobbleStatus: async () => ({}) };
        const up = createUpcoming({ db, library, kaona, mb, now: () => clock, fetchImpl: async () => { throw new Error('no ListenBrainz here'); } });
        const r = await up.refresh();
        assert.equal(searches.length, 1, '4 artists: one search');
        assert.deepEqual([searches[0].entity, searches[0].priority, searches[0].limit], ['release-group', 'low', 100]);
        assert.ok(searches[0].q.includes('artistname:"Fred again.."') && searches[0].q.endsWith('AND firstreleasedate:[2026-10-15 TO *]'), searches[0].q);
        assert.deepEqual(r.counts, { soundcloud: 2, lastfm: 1, plays: 1, library: 1 });
        assert.equal(r.artists, 4);
        assert.equal(r.spotifyFollow, 'scope');
        assert.equal(spAsked, 1);
        const l = await up.list();
        assert.deepEqual(l.upcoming.map((i) => i.title), ['Soon', 'Spotify Only']);
        assert.deepEqual(l.released.map((i) => i.title), ['Out Lately']);
        // Le calendrier : les mois de la frise, à venir en haut ; une sortie passée « écoutée » d'après l'historique.
        const cal = await up.calendar();
        assert.ok(cal.months.length >= 2, 'des mois à venir et passés');
        assert.ok(cal.months[0].key >= cal.months[cal.months.length - 1].key, 'les plus lointains d’abord');
        const past = cal.months.flatMap((m) => m.items).filter((i) => i.past);
        assert.ok(past.some((i) => i.title === 'Out Lately'));
        assert.ok(past.every((i) => typeof i.heard === 'boolean'));
        assert.equal(spaces(countdown(l.upcoming[0].date, l.today, 'fr')), 'dans 6 jours');
        await up.refresh();
        assert.equal(searches.length, 1, 'the same day: nobody asked');
        clock += 21 * 3600 * 1000;
        await up.refresh();
        assert.equal(searches.length, 2, 'the next day: MusicBrainz again');
        assert.equal(spAsked, 1, 'Spotify refused the scope: not before a week');
        await db.settings.set('credits:online', false);
        clock += 21 * 3600 * 1000;
        await up.refresh();
        assert.equal(searches.length, 2, 'MusicBrainz off in Réglages: nobody asked');
        // Busy half-way: what was found stays, asked again within the hour or two.
        await db.settings.set('credits:online', true);
        const failing = { search: async () => { throw Object.assign(new Error('503'), { busy: true }); } };
        const up2 = createUpcoming({ db, library, kaona, mb: failing, now: () => clock, fetchImpl: async () => { throw new Error('offline'); } });
        clock += 21 * 3600 * 1000;
        const kept = await up2.refresh();
        assert.ok(kept.items.some((i) => i.title === 'Soon'), 'the releases found before stay');
        assert.ok(clock - kept.at > 18 * 3600 * 1000, 'marked to be asked again soon');
    });
}

// Le calendrier des sorties (upcoming.js calendarOf, heardKeys) : la frise et ce qu'il a écouté.
{
    const { calendarOf, heardKeys } = await import('../src/app/upcoming.js');
    const items = [
        { title: 'Isles', artist: 'Bicep', date: '2026-03-10', type: 'album' },
        { title: 'Chroma 000', artist: 'Bicep', date: '2026-06-01', type: 'single' },
        { title: 'Next One', artist: 'Bicep', date: '2026-12-05', type: 'album' },
        { title: 'Old', artist: 'Bicep', date: '2024-01-01', type: 'album' },
        { title: 'Vague', artist: 'Bicep', date: '2026-02', type: 'ep' },
    ];
    const heard = heardKeys([{ artist: 'Bicep', album: 'Isles', title: 'Atlas' }, { artist: 'Bicep, Guest', title: 'Chroma 000' }]);
    const cal = calendarOf(items, '2026-11-22', heard);
    assert.deepEqual(cal.map((m) => m.key), ['2026-12', '2026-06', '2026-03'], 'à venir en haut ; ni l’ancienne (plus d’un an), ni le mois passé sans jour');
    const { mergeReleases } = await import('../src/app/upcoming.js');
    const merged = mergeReleases([{ title: 'X', artist: 'A', date: '2026-03-01', sources: ['musicbrainz'] }, { title: 'X', artist: 'A', date: '2026-12-01', sources: ['musicbrainz'] }, { title: 'X', artist: 'A', date: '2026-12-05', sources: ['spotify'] }]);
    assert.deepEqual(merged.map((m) => m.date), ['2026-03-01', '2026-12-05'], 'le single de mars et l’album de décembre : deux sorties ; décembre fusionné');
    assert.equal(mergeReleases([{ title: 'Y', artist: 'A', date: '2027', sources: ['musicbrainz'] }, { title: 'Y', artist: 'A', date: '2027-03-14', sources: ['spotify'] }]).length, 1, 'une année et un jour de cette année : la même sortie');
    assert.equal(mergeReleases([{ title: 'Z', artist: 'A', date: '2026-12-05', sources: ['musicbrainz'] }, { title: 'Z', artist: 'A', date: '2027-01-20', sources: ['spotify'] }]).length, 1, 'un report de six semaines : la même');
    assert.equal(cal[0].items[0].past, false);
    assert.equal(cal[1].items[0].heard, true, 'un single écouté par son titre');
    assert.equal(cal[2].items[0].heard, true, 'un album écouté par un de ses titres');
    assert.equal(calendarOf(items, '2026-11-22', new Set())[2].items[0].heard, false, 'rien écouté : à rattraper');
    console.log('✓ Calendrier des sorties : frise par mois, écouté ou raté');
}

// L'année passée du calendrier (refreshPast) : trois pages de 100 au plus par lot, gardée à part une semaine.
{
    const { createUpcoming } = await import('../src/app/upcoming.js');
    const store = new Map();
    const db = { settings: { get: async (k, d) => (store.has(k) ? store.get(k) : d), set: async (k, v) => { store.set(k, v); } }, playLog: { all: async () => [] } };
    const pages = [];
    const mb = { search: async (entity, q, o) => { pages.push(o.offset); return { count: 250, 'release-groups': o.offset === 0 ? [{ id: 'rgp', title: 'Last Year', 'first-release-date': '2026-02-10', 'primary-type': 'Album', 'artist-credit': [{ name: 'Bicep' }] }] : [] }; } };
    const up = createUpcoming({ db, mb, now: () => Date.parse('2026-11-22T12:00:00Z'), followed: async () => ['Bicep'], fetchImpl: async () => { throw new Error('offline'); } });
    const r = await up.refreshPast();
    assert.deepEqual(pages, [0, 100, 200], '250 résultats : trois pages');
    assert.deepEqual(r.items.map((i) => i.title), ['Last Year']);
    await up.refreshPast();
    assert.equal(pages.length, 3, 'la même semaine : rien redemandé');
    const cal = await up.calendar();
    assert.ok(cal.months.some((m) => m.items.some((i) => i.title === 'Last Year' && i.past && !i.heard)), 'dans le calendrier, pas écoutée');
    console.log('✓ Calendrier : l’année passée paginée, gardée une semaine');
}
