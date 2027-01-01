// Tests of the fallback (a track that will not play is played from another
// source, or from YouTube's official player): the normalization and the
// matching (false titles, duplicates, durations), the YouTube Data API client
// against simulated answers, the library's choices, and the player's side run
// on the real engine of uppwind-music-player. scripts/check.mjs runs them.

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { fold, cleanTitle, normalizeTitle, artistNames, durationsMatch, matchScore, rankAlternatives, parseVideoTitle, videoScore, rankVideos } from '../src/app/match.js';
import { createYouTubeSearch, parseIsoDuration, searchQuery, songKey } from '../src/sources/youtube.js';
import { silentWav } from '../src/app/silent-clock.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createHost } from '../src/hosts/host-common.js';
import { createFallback } from '../src/app/fallback.js';
import { songsAhead } from '../src/app/spotify-engine.js';
import { createEngine } from '../packages/music-player/index.js';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const T = (title, artist, seconds, extra = {}) => ({ id: extra.id || `t:${title}|${artist}|${seconds}`, title, artist, durationMs: seconds * 1000, source: 'local', ...extra });

// What uppwind.example/api/tracks answers: "altitude" is also on the disk.
const UPPWIND = {
    albums: [
        { slug: 'eternal-love', title: 'eternal love', year: '2026', artist: 'Uppermost', cover: '', tracks: [
            { id: 'el__altitude', title: 'altitude', artist: 'Uppermost', audio: '/audio-lib/el/altitude.mp3' },
            { id: 'el__blessings', title: 'blessings', artist: 'Uppermost', audio: '/audio-lib/el/blessings.mp3' }] },
    ],
};

// The YouTube Data API, simulated: two videos for "Ghost - Nowhere Song",
// one of them live, one with the wrong length, and the right one.
function fakeYouTube() {
    const calls = [];
    let quota = false;
    const items = {
        aaaaaaaaaaa: { title: 'Ghost - Nowhere Song (Live at Wembley)', channelTitle: 'Ghost', duration: 'PT3M32S' },
        bbbbbbbbbbb: { title: 'Ghost - Nowhere Song (Official Video)', channelTitle: 'GhostVEVO', duration: 'PT5M10S' },
        ccccccccccc: { title: 'Nowhere Song', channelTitle: 'Ghost - Topic', duration: 'PT3M31S' },
        ddddddddddd: { title: 'Nowhere Song (Piano Cover)', channelTitle: 'Some Pianist', duration: 'PT3M30S' },
    };
    const fetchImpl = async (url) => {
        const u = new URL(String(url));
        if (u.hostname !== 'www.googleapis.com') throw new TypeError('unexpected ' + url);
        calls.push(u);
        if (quota) return { ok: false, status: 403, json: async () => ({ error: { code: 403, message: 'The request cannot be completed because you have exceeded your quota.', errors: [{ reason: 'quotaExceeded' }] } }) };
        if (u.pathname.endsWith('/search')) {
            return { ok: true, status: 200, json: async () => ({ items: Object.keys(items).map((videoId) => ({ id: { kind: 'youtube#video', videoId }, snippet: { title: items[videoId].title } })) }) };
        }
        if (u.pathname.endsWith('/videos')) {
            const ids = u.searchParams.get('id').split(',');
            return { ok: true, status: 200, json: async () => ({ items: ids.filter((id) => items[id]).map((id) => ({
                id,
                snippet: { title: items[id].title, channelTitle: items[id].channelTitle, liveBroadcastContent: 'none', thumbnails: { medium: { url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` } } },
                contentDetails: { duration: items[id].duration },
                status: { embeddable: true },
            })) }) };
        }
        return { ok: false, status: 404, json: async () => ({}) };
    };
    return { calls, fetchImpl, setQuota: (v) => { quota = v; } };
}

export async function runFallbackTests(run) {
    // The fallback logs the servers it finds down: kept out of the report.
    const test = async (name, fn) => {
        const warn = console.warn;
        console.warn = () => {};
        try { await run(name, fn); } finally { console.warn = warn; }
    };
    await test('fallback: titles and artists normalized', () => {
        assert.equal(fold('Zénith à l’Aube & Co.'), 'zenith a laube and co');
        assert.equal(normalizeTitle('Lever (Remastered 2011)'), 'lever');
        assert.equal(normalizeTitle('Lever - 2011 Remaster'), 'lever');
        assert.equal(normalizeTitle('LEVER [Official Video]'), 'lever');
        assert.equal(normalizeTitle('Lever (feat. Ann)'), 'lever');
        assert.equal(normalizeTitle('Lever feat. Ann & Bob'), 'lever');
        assert.equal(normalizeTitle('Zénith!'), normalizeTitle('zenith'));
        assert.equal(normalizeTitle('Song Pt. 2'), normalizeTitle('Song Part 2'));
        assert.notEqual(normalizeTitle('Lever (Live)'), normalizeTitle('Lever'), 'a live take is another recording');
        assert.notEqual(normalizeTitle('Lever (Remix)'), normalizeTitle('Lever'));
        assert.equal(normalizeTitle('The Feat of Clay'), 'feat of clay', 'a title with the word "feat" in it keeps it');
        assert.equal(cleanTitle('Lever (Remastered) (Live)'), 'Lever (Live)', 'only the noise goes');
        assert.deepEqual(artistNames('Simon & Garfunkel'), ['simon', 'garfunkel']);
        assert.deepEqual(artistNames('The Beatles'), ['beatles']);
        assert.deepEqual(artistNames('Ann feat. Bob, Cat'), ['ann', 'bob', 'cat']);
        assert.deepEqual(artistNames('Artiste inconnu'), []);
    });

    await test('fallback: matching (false titles, duplicates, durations)', () => {
        // Durations: 5 % of the longer one, never under 2 s; unknown is not a no.
        assert.equal(durationsMatch(200000, 209000), true);
        assert.equal(durationsMatch(200000, 211000), false);
        assert.equal(durationsMatch(30000, 31900), true, 'the 2 s floor');
        assert.equal(durationsMatch(0, 200000), null);
        const altitude = T('Altitude', 'Uppermost', 200, { id: 'sc:1', source: 'soundcloud' });
        assert.ok(matchScore(altitude, T('altitude', 'UPPERMOST', 205)) > 0);
        assert.ok(matchScore(altitude, T('Altitude (Remastered 2026)', 'Uppermost', 200)) > 0);
        assert.ok(matchScore(altitude, T('Altitude', 'Uppermost feat. Avvem', 200)) > 0, 'the artists share a name');
        assert.ok(matchScore(T('Altitude (feat. Avvem)', 'Uppermost', 200), T('Altitude', 'Avvem', 200)) > 0, 'a guest named in the title counts');
        assert.ok(matchScore(altitude, T('Altitude', 'Uppermost', 0)) > 0, 'an unknown duration does not refuse');
        // False titles.
        assert.equal(matchScore(altitude, T('Altitude (Live)', 'Uppermost', 200)), 0);
        assert.equal(matchScore(altitude, T('Altitude Part 2', 'Uppermost', 200)), 0);
        assert.equal(matchScore(altitude, T('Altitude', 'Someone Else', 200)), 0, 'same title, another artist');
        assert.equal(matchScore(altitude, T('Altitude', 'Uppermost', 230)), 0, 'same song name, 15 % longer');
        assert.equal(matchScore(altitude, T('Altitude', 'Artiste inconnu', 0)), 0, 'no artist and no duration: not enough');
        assert.ok(matchScore(altitude, T('Altitude', 'Artiste inconnu', 201)) > 0, 'no artist, but the duration agrees');
        assert.ok(matchScore(altitude, T('altitude', 'Uppermost', 200)) > matchScore(altitude, T('altitude', 'Uppermost', 0)), 'a matching duration ranks higher');
        // Duplicates and ranking.
        const disk = T('Altitude', 'Uppermost', 201, { id: 'local:a' });
        const diskCompil = T('Altitude', 'Uppermost', 201, { id: 'local:b' });
        const server = T('Altitude', 'Uppermost', 200, { id: 'sub:nas:9', source: 'sub', serverId: 'nas' });
        const ranked = rankAlternatives(altitude, [server, disk, disk, diskCompil, altitude, T('Altitude (Live)', 'Uppermost', 200, { id: 'local:c' })], {
            sourceRank: (c) => (c.source === 'local' ? 6 : 4),
            sourceKey: (c) => (c.source === 'local' ? 'local' : `sub:${c.serverId}`),
        });
        assert.deepEqual(ranked.map((r) => r.track.id), ['local:a', 'sub:nas:9'], 'one copy per source, the track itself and the live take left out, local first');
        assert.deepEqual(rankAlternatives(altitude, [disk, server], { refused: ['local:a'] }).map((r) => r.track.id), ['sub:nas:9'], 'a refused copy is not offered');
    });

    await test('fallback: an upload that names the label, the artist and the song stands for the song, and only then', () => {
        const song = T('Slow Ferry', 'pell', 348, { service: 'spotify' });
        const up = (title, seconds = 348, extra = {}) => T(title, 'some label', seconds, { service: 'soundcloud', ...extra });
        const found = (title, seconds, extra) => rankAlternatives(song, [up(title, seconds, extra)]);
        for (const title of ['NORTHQUAY // pell - Slow Ferry', 'pell - Slow Ferry', 'PREMIERE: pell - Slow Ferry [NQ004]', 'NQ004 - pell - Slow Ferry', 'Pell & Oru – Slow Ferry (Original Mix)']) {
            const [r] = found(title);
            assert.ok(r && r.upload, title);
        }
        for (const title of ['NORTHQUAY // someone - Slow Ferry', 'pell - Slow Ferry [Oru Remix]', 'pell - Slow Ferry (Live)', 'pell - Slow Ferry Two', 'Slow Ferry pell']) assert.equal(found(title).length, 0, title);
        assert.equal(found('pell - Slow Ferry', 360).length, 0, 'another length: another edit');
        assert.equal(found('pell - Slow Ferry', 0).length, 0, 'no length to vouch for it');
        assert.equal(rankAlternatives(song, [{ ...up('pell - Slow Ferry'), service: '' }]).length, 0, 'uploads only');
        const both = rankAlternatives(song, [up('pell - Slow Ferry', 348, { id: 'up' }), T('Slow Ferry', 'pell', 346, { id: 'plain' })]);
        assert.deepEqual(both.map((r) => r.track.id), ['plain', 'up'], 'a plain match first');
    });

    await test('fallback: YouTube through the Kaolu Account, no key on the device', async () => {
        const yt = fakeYouTube();
        const store = { c: {} };
        let available = true;
        let key = '';
        const asked = [];
        const remote = {
            available: async () => available,
            search: async (q, { force } = {}) => {
                asked.push({ q, force: !!force });
                if (!available) throw Object.assign(new Error("YouTube n'est pas configuré sur ce serveur"), { status: 503 });
                return [{ videoId: 'ccccccccccc', title: 'Nowhere Song', channel: 'Ghost - Topic', durationMs: 211000, thumb: '' }];
            },
        };
        const client = createYouTubeSearch({ getKey: async () => key, fetchImpl: yt.fetchImpl, remote, cache: { get: async () => store.c, set: async (m) => { store.c = m; } }, now: () => 1e12 });
        const track = { title: 'Nowhere Song', artist: 'Ghost', durationMs: 210000 };
        assert.equal(await client.mode(), 'account');
        const videos = await client.search(track);
        assert.deepEqual(videos.map((v) => v.videoId), ['ccccccccccc']);
        assert.deepEqual(asked, [{ q: 'Ghost Nowhere Song', force: false }], 'the clean query, sent to the account');
        assert.equal(yt.calls.length, 0, 'no call to Google from the device, no key needed');
        await client.search(track);
        assert.equal(asked.length, 1, 'kept on the device too');
        await client.search(track, { force: true });
        assert.equal(asked[1].force, true);

        // Signed out, or a server without a key: the device's own key, if any.
        available = false;
        assert.equal(await client.mode(), 'none');
        key = 'AIza-test';
        assert.equal(await client.mode(), 'key');
        const own = await client.search({ title: 'Nowhere Song', artist: 'Ghost' }, { force: true });
        assert.ok(own.length > 0 && yt.calls.length > 0, 'the own key takes over');
    });

    await test('fallback: YouTube videos ranked, Data API client and cache', async () => {
        assert.equal(parseIsoDuration('PT3M31S'), 211000);
        assert.equal(parseIsoDuration('PT1H2M3S'), 3723000);
        assert.equal(parseIsoDuration('P0D'), 0);
        assert.equal(parseIsoDuration('nonsense'), 0);
        assert.deepEqual(parseVideoTitle('Ghost - Nowhere Song (Official Video)', 'GhostVEVO'), { artist: 'Ghost', title: 'Nowhere Song (Official Video)', channel: 'Ghost' });
        assert.equal(parseVideoTitle('Nowhere Song', 'Ghost - Topic').artist, 'Ghost');
        const track = T('Nowhere Song', 'Ghost', 210);
        assert.equal(videoScore(track, { videoId: 'x', title: 'Ghost - Nowhere Song (Live at Wembley)', channel: 'Ghost', durationMs: 210000 }), 0, 'live');
        assert.equal(videoScore(track, { videoId: 'x', title: 'Nowhere Song (Piano Cover)', channel: 'Some Pianist', durationMs: 210000 }), 0, 'a cover by someone else');
        assert.equal(videoScore(track, { videoId: 'x', title: 'Other Band - Nowhere Song', channel: 'Other Band', durationMs: 210000 }), 0, 'another artist');
        assert.equal(videoScore(track, { videoId: 'x', title: 'Ghost - Nowhere Song', channel: 'Ghost', durationMs: 310000 }), 0, 'strict: the length must agree');
        assert.ok(videoScore(track, { videoId: 'x', title: 'Ghost - Nowhere Song', channel: 'Ghost', durationMs: 310000 }, { strict: false }) > 0, 'kept for the manual choice');
        assert.equal(searchQuery(track), 'Ghost Nowhere Song');
        assert.equal(searchQuery(T('Lever (Remastered 2011)', 'Artiste inconnu', 0)), 'Lever');
        assert.equal(songKey(track), 'ghost|nowhere song');

        const yt = fakeYouTube();
        const store = {};
        let key = '';
        const client = createYouTubeSearch({ getKey: async () => key, fetchImpl: yt.fetchImpl, cache: { get: async () => store.c, set: async (m) => { store.c = m; } }, now: () => 1e12 });
        await assert.rejects(client.search(track), /aucune clé API/);
        assert.equal(yt.calls.length, 0, 'no key, no request');
        key = 'test-key';
        const videos = await client.search(track);
        assert.equal(yt.calls.length, 2, 'one search.list and one videos.list');
        const q = yt.calls[0].searchParams;
        assert.equal(yt.calls[0].pathname, '/youtube/v3/search');
        assert.equal(q.get('type'), 'video');
        assert.equal(q.get('videoCategoryId'), '10');
        assert.equal(q.get('videoEmbeddable'), 'true');
        assert.equal(q.get('q'), 'Ghost Nowhere Song');
        assert.equal(q.get('key'), 'test-key');
        assert.equal(yt.calls[1].searchParams.get('part'), 'contentDetails,snippet,status');
        assert.equal(videos.length, 4);
        assert.deepEqual(rankVideos(track, videos).map((r) => r.video.videoId), ['ccccccccccc'], 'only the right length, not live, not a cover');
        assert.deepEqual(rankVideos(track, videos, { strict: false }).map((r) => r.video.videoId), ['ccccccccccc', 'bbbbbbbbbbb']);
        await client.search(T('Nowhere Song (Remastered)', 'GHOST', 211));
        assert.equal(yt.calls.length, 2, 'the same song again comes from the cache');
        assert.equal(Object.keys(store.c).length, 1, 'kept in the settings');
        yt.setQuota(true);
        await assert.rejects(client.search(track, { force: true }), /quota YouTube du jour épuisé/);
        await assert.rejects(client.search(T('Autre', 'Ghost', 100)), /quota/);
    });

    await test('fallback: the silent clock is a valid WAV of the right length', () => {
        const wav = silentWav(2.5);
        const v = new DataView(wav.buffer);
        assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
        assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
        const rate = v.getUint32(24, true);
        const bytes = v.getUint32(40, true);
        assert.equal(bytes / rate, 2.5, 'its length in seconds');
        assert.equal(wav.length, 44 + bytes);
        assert.ok(wav.slice(44).every((b) => b === 128), 'nothing but silence');
    });

    await test('fallback: the library plays the same song from another source', async () => {
        const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-fallback'), { seconds: 2 });
        const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
        const { url } = await mock.listen(0);
        const yt = fakeYouTube();
        const storage = memoryStorage();
        const db = createLocalDb({ storage });
        // On the disk: "Lever" (also on the server), "Altitude" twice (an album
        // and a compilation, also in the Uppwind catalogue), its live take,
        // "Brume" by someone else, and two tracks SoundCloud-like sources
        // mark as a preview and as blocked.
        const local = (id, title, artist, seconds, extra = {}) => ({ id: 'local:' + id, path: `/m/${id}.mp3`, folder: '/m', title, artist, album: extra.album || 'Disque', durationMs: seconds * 1000, ...extra });
        await db.tracks.upsertMany([
            local('lever', 'Lever', 'Lumière Test', 2),
            local('alt1', 'Altitude', 'Uppermost', 200, { album: 'eternal love' }),
            local('alt2', 'Altitude (Remastered)', 'Uppermost', 200, { album: 'Best of' }),
            local('altlive', 'Altitude (Live)', 'Uppermost', 260),
            local('brume', 'Brume', 'Quelqu’un d’autre', 2),
            local('prev', 'Blessings', 'Uppermost', 180, { access: 'preview' }),
            local('blocked', 'Nowhere Song', 'Ghost', 210, { access: 'blocked' }),
        ]);
        const fetchImpl = async (u, init) => {
            const s = String(u);
            if (s.startsWith('https://uppwind.example/')) return { ok: true, json: async () => UPPWIND };
            if (s.startsWith('https://www.googleapis.com/')) return yt.fetchImpl(u, init);
            return fetch(u, init);
        };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const nas = await library.addServer({ name: 'NAS', url, username: 'kaona', password: 'sesame' });
        const upp = await library.addUppwind({ url: 'https://uppwind.example', artists: 'Uppermost' });
        try {
            // A playable track plays from its own source.
            assert.equal(library.playerTrackSync('local:lever').via, undefined);
            assert.equal(library.playerTrackSync('local:lever').streamUrl, 'file:///m/lever.mp3');

            // The file is gone: the server has the same song.
            library.markFailed('local:lever');
            assert.equal(library.findAlternativesSync(library.getTrackSync('local:lever')).length, 0, 'nothing loaded from the server yet');
            const alt = await library.resolveFallback('local:lever');
            assert.equal(alt.title, 'Lever');
            assert.equal(alt.serverId, nas.id);
            const p = library.playerTrackSync('local:lever');
            assert.equal(p.id, 'local:lever', 'the queue keeps the track');
            assert.equal(p.via.label, 'NAS');
            assert.ok(p.streamUrl.includes('/rest/stream'), 'the server streams it');
            assert.equal(p.title, 'Lever');
            const stored = (await db.settings.get('kaona:alternatives'))['local:lever'];
            assert.equal(stored.id, alt.id, 'remembered for next time');
            assert.equal(stored.auto, true);
            library.rememberDuration('local:lever', 2.01);
            assert.equal(library.getTrackSync('local:lever').durationMs, 2000, 'the alternative’s length is not the track’s');

            // "Brume" by someone else is not the server's "Brume".
            const brume = await library.findAlternatives(library.getTrackSync('local:brume'));
            assert.equal(brume.length, 0);

            // A SoundCloud-like preview: no stream until the search ran, then
            // the Uppwind catalogue's copy (its length is unknown: artist and
            // title vouch for it).
            assert.equal(library.playerTrackSync('local:prev').streamUrl, '');
            const prevAlt = await library.resolveFallback('local:prev');
            assert.equal(prevAlt.serverId, upp.id);
            assert.equal(library.playerTrackSync('local:prev').via.label, 'Catalogue Uppwind');
            assert.equal(library.playerTrackSync('local:prev').streamUrl, 'https://uppwind.example/audio-lib/el/blessings.mp3');

            // Duplicates: two copies of "Altitude" on the disk count once,
            // the live take never; the disk comes before the catalogue.
            const altitude = await library.findAlternatives({ id: 'sc:altitude', title: 'Altitude', artist: 'Uppermost', durationMs: 201000, source: 'soundcloud', access: 'preview' });
            assert.deepEqual(altitude.map((r) => r.label), ['fichiers locaux', 'Catalogue Uppwind']);
            assert.ok(['local:alt1', 'local:alt2'].includes(altitude[0].track.id));

            // Refuse the catalogue's "blessings": nothing else, so the preview
            // plays as a preview once the search has run.
            library.refuseAlternative('local:prev', prevAlt.id);
            assert.equal(library.playerTrackSync('local:prev').via, undefined);
            assert.equal(await library.resolveFallback('local:prev'), null);
            assert.equal(library.playerTrackSync('local:prev').streamUrl, 'file:///m/prev.mp3', 'the preview itself now');

            // The user's own pick applies even when the track plays fine;
            // "never replace" wins over everything; "automatic" goes back.
            library.chooseAlternative('local:alt1', altitude[1].track.id);
            assert.equal(library.playerTrackSync('local:alt1').via.label, 'Catalogue Uppwind');
            library.keepOriginal('local:alt1');
            library.markFailed('local:alt1');
            assert.equal(library.playerTrackSync('local:alt1').via, undefined, 'never replaced');
            library.clearChoice('local:alt1');
            assert.equal(library.playerTrackSync('local:alt1').via.label, 'fichiers locaux', 'failed: the compilation copy');

            // Blocked and nowhere else: YouTube, when it is on.
            assert.equal(await library.resolveFallback('local:blocked'), null, 'YouTube off: nothing');
            assert.equal(yt.calls.length, 0, 'and no request to YouTube');
            await db.settings.set('youtube:key', 'test-key');
            await library.setYoutube({ enabled: true });
            const ytAlt = await library.resolveFallback('local:blocked');
            assert.equal(ytAlt.id, 'yt:ccccccccccc');
            const yp = library.playerTrackSync('local:blocked');
            assert.equal(yp.via.kind, 'youtube');
            assert.equal(yp.youtube.videoId, 'ccccccccccc');
            assert.equal(yp.youtube.url, 'https://www.youtube.com/watch?v=ccccccccccc');
            assert.equal(yp.streamUrl, 'kaona-clock:211', 'the engine gets a silent clock, never YouTube audio');
            assert.equal(Math.round(yp.duration), 211);
            assert.equal(yt.calls.filter((c) => c.pathname.endsWith('/search')).length, 1);

            // A server that does not answer: its tracks play from elsewhere.
            const sub = await library.findAlternatives(library.getTrackSync('local:lever'));
            const subLever = sub[0].track;
            await mock.close();
            await library.findAlternatives(library.getTrackSync('local:brume')); // the search finds the server down
            for (let i = 0; i < 100 && !library.isServerDown(nas.id); i++) await new Promise((r) => setTimeout(r, 10)); // asked whether it is there
            assert.equal(library.isServerDown(nas.id), true);
            assert.equal(library.isPlayable(subLever), false);
            const back = library.playerTrackSync(subLever.id);
            assert.equal(back.via && back.via.label, undefined, 'the disk copy failed earlier in this session');

            // Next session: the choices are still there, the session's failures not.
            const again = createLibrary({ db, platform, kaona });
            await again.load();
            assert.equal(again.playerTrackSync('local:lever').via, undefined, 'the file plays again');
            again.markFailed('local:lever');
            assert.equal(again.playerTrackSync('local:lever').via.label, 'NAS', 'the remembered copy, without a search');
            assert.equal(again.playerTrackSync('local:blocked').via.kind, 'youtube', 'the remembered video, without a search');
            assert.equal(yt.calls.filter((c) => c.pathname.endsWith('/search')).length, 1);
            await again.forgetChoices();
            assert.equal(again.choiceCount, 0);
        } finally {
            await mock.close().catch(() => {});
        }
    });

    await test('fallback: the player switches by itself (real engine, no DOM)', async () => {
        const db = createLocalDb({ storage: memoryStorage() });
        await db.tracks.upsertMany([
            { id: 'local:sc-prev', path: '/m/p.mp3', folder: '/m', title: 'Altitude', artist: 'Uppermost', durationMs: 200000, access: 'preview' },
            { id: 'local:gone', path: '/m/gone.mp3', folder: '/m', title: 'Blessings', artist: 'Uppermost', durationMs: 180000 },
            { id: 'local:next', path: '/m/next.mp3', folder: '/m', title: 'Next', artist: 'Ann', durationMs: 100000 },
            { id: 'local:solo', path: '/m/solo.mp3', folder: '/m', title: 'Seul au monde', artist: 'Ann', durationMs: 100000 },
        ]);
        const fetchImpl = async () => ({ ok: true, json: async () => UPPWIND });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.addUppwind({ url: 'https://uppwind.example', artists: 'Uppermost' });
        const toasts = [];
        let engine = null;
        const fallback = createFallback({ library, toast: (m) => toasts.push(m), getPlayer: () => engine });
        const listenRule = { started() {}, onEvent() {} };
        const app = { onPlayerEvent: (type, data) => fallback.onEvent(type, data) };
        engine = createEngine({ host: createHost({ library, listenRule, app }), options: { storageKey: '', mediaSession: false } });
        engine.on((st) => fallback.onState(st));
        const settle = () => new Promise((r) => setTimeout(r, 30));

        // A preview: the engine has no stream, the fallback finds the
        // catalogue's copy and plays it in its place, same id, same context.
        engine.playTracks(['local:sc-prev', 'local:next'], 0, 'liked', 'Favoris');
        await settle();
        let st = engine.state();
        assert.equal(st.track, 'local:sc-prev');
        assert.equal(st.trackData.via.label, 'Catalogue Uppwind');
        assert.equal(st.trackData.streamUrl, 'https://uppwind.example/audio-lib/el/altitude.mp3');
        assert.equal(engine.queue().next[0], 'local:next', 'the context goes on after it');

        // A stream that fails while it plays (a file gone): the engine reports
        // it (its <audio> stands in for nothing here), the fallback does the rest.
        engine.playTracks(['local:gone'], 0, 'x', 'X');
        fallback.onEvent('play', {});
        fallback.onEvent('error', { trackId: 'local:gone', track: engine.state().trackData, reason: 'unavailable' });
        await settle();
        st = engine.state();
        assert.equal(st.trackData.via.label, 'Catalogue Uppwind');

        // Nothing anywhere: said; alone in its list, the track stays (next()
        // would wrap onto it and fail again, in a loop)…
        let nexts = 0;
        const next = engine.next;
        engine.next = (...a) => { nexts++; return next(...a); };
        library.markFailed('local:solo');
        engine.playTracks(['local:solo'], 0, 'y', 'Y');
        fallback.onEvent('play', {});
        fallback.onEvent('error', { trackId: 'local:solo', track: engine.state().trackData, reason: 'unavailable' });
        await settle();
        assert.ok(toasts.some((m) => /Seul au monde/.test(m) && /aucune autre source/.test(m)));
        assert.equal(nexts, 0, 'no skip onto itself');
        assert.equal(engine.state().track, 'local:solo');
        // …followed by another one, the player goes on to it.
        engine.playTracks(['local:solo', 'local:next'], 0, 'z', 'Z');
        fallback.onEvent('play', {});
        fallback.onEvent('error', { trackId: 'local:solo', track: engine.state().trackData, reason: 'unavailable' });
        await settle();
        assert.equal(nexts, 1);
        assert.equal(engine.state().track, 'local:next');
        engine.destroy();
    });

    await test('fallback: a radio that does not play is said, with its site, and nothing else is tried', async () => {
        const said = [];
        const opened = [];
        const done = [];
        const state = { track: 'radio:nts1' };
        const player = { state: () => state, pause: () => done.push('pause'), next: () => done.push('next'), playNext: () => done.push('playNext'), queue: () => ({ queue: ['local:next'] }) };
        const library = { markFailed: () => done.push('markFailed'), resolveFallback: async () => { done.push('resolve'); return null; }, getTrackSync: () => null };
        const radios = { 'radio:nts1': { name: 'NTS 1', site: 'https://www.nts.live/' }, 'radio:somalush': { name: 'SomaFM Lush', site: '', retired: true }, 'radio:mine': { name: 'La mienne', site: '' } };
        const fallback = createFallback({ library, toast: (m, ms, action) => said.push({ m, action }), getPlayer: () => player, openUrl: (u) => opened.push(u), radioOf: (id) => radios[id] });
        fallback.onEvent('play');
        await fallback.onError({ trackId: 'radio:nts1' });
        assert.deepEqual(done, ['pause'], 'no skip, no other source, nothing marked');
        assert.equal(said.length, 1);
        assert.match(said[0].m, /NTS 1/);
        said[0].action.onclick();
        assert.deepEqual(opened, ['https://www.nts.live/']);
        state.track = 'radio:mine';
        await fallback.onError({ trackId: 'radio:mine' });
        assert.match(said[1].m, /La mienne/);
        assert.equal(said[1].action, undefined, 'no site known: no button');
        state.track = 'radio:somalush';
        await fallback.onError({ trackId: 'radio:somalush', reason: 'no-source' });
        assert.match(said[2].m, /SomaFM Lush · Cette radio n’est plus dans la liste/);
        assert.ok(!done.includes('resolve') && !done.includes('next'));
    });

    await test('fallback: without Premium, a Spotify song says why and the songs after it are not tried', async () => {
        const said = [];
        const done = [];
        const player = { state: () => ({ track: 'sub:sp:a' }), pause: () => done.push('pause'), next: () => done.push('next'), queue: () => ({ queue: ['sub:sp:b'] }) };
        const library = { spotifyNeedsPremium: true, spotifyOnlyLink: () => 'https://open.spotify.com/track/a', markFailed: () => {}, getTrackSync: () => null, resolveFallback: async () => { done.push('resolve'); return null; } };
        const fallback = createFallback({ library, toast: (m) => said.push(m), getPlayer: () => player });
        fallback.onEvent('play');
        await fallback.onError({ trackId: 'sub:sp:a', reason: 'no-source' });
        assert.match(said[0], /Premium/);
        assert.deepEqual(done, ['pause']);
        library.spotifyNeedsPremium = false;
        await fallback.onError({ trackId: 'sub:sp:a', reason: 'no-source' });
        assert.ok(!/Premium/.test(said[1]) && done.includes('next'), 'any other refusal: the next song, as before');
    });

    await test('public covers: Deezer, its album, then Apple at once; a failed lookup is asked again, a miss is kept', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:covers-test' });
        const calls = [];
        let fail = false;
        const json = (o) => ({ ok: true, json: async () => o });
        const fetchImpl = async (u) => {
            const s = decodeURIComponent(String(u)); calls.push(s);
            if (fail) throw new Error('offline');
            if (s.startsWith('https://api.deezer.com/search/track')) return json({ data: /Nuit|Soir/.test(s) ? [{ title: s.includes('Nuit') ? 'Nuit' : 'Soir', artist: { name: 'Lumière' }, album: { cover_big: 'https://dz/' + (s.includes('Nuit') ? 'nuit' : 'soir') + '.jpg' } }] : [] });
            if (s.startsWith('https://api.deezer.com/search/album')) return json({ data: [] });
            if (s.startsWith('https://itunes.apple.com/')) return json({ results: [{ artistName: 'Lumière', trackName: 'Aube', artworkUrl100: 'https://a/100x100bb.jpg' }] });
            throw new Error('unexpected ' + s);
        };
        const platform = { kind: 'tauri', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        assert.equal(await library.findPublicCover({ id: 'named:1', title: 'Nuit', artist: 'Lumière' }), 'https://dz/nuit.jpg');
        assert.equal(calls.length, 1, 'found on Deezer: nothing else asked');
        // A miss on Deezer (the song, then its album): Apple, with no 3 s wait in the line.
        const t0 = Date.now();
        assert.equal(await library.findPublicCover({ id: 'named:2', title: 'Aube', artist: 'Lumière', album: 'Matin' }), 'https://a/600x600bb.jpg');
        assert.ok(Date.now() - t0 < 1500, 'the first Apple search waits for nobody');
        assert.deepEqual(calls.slice(1).map((s) => new URL(s).host), ['api.deezer.com', 'api.deezer.com', 'itunes.apple.com']);
        // Offline: nothing kept, asked again next time.
        fail = true;
        assert.equal(await library.findPublicCover({ id: 'named:3', title: 'Soir', artist: 'Lumière' }), null);
        fail = false;
        assert.equal(await library.findPublicCover({ id: 'named:3', title: 'Soir', artist: 'Lumière' }), 'https://dz/soir.jpg', 'asked again after a failure');
        // Known already (a hit or a real miss): asked once.
        const n = calls.length;
        assert.equal(await library.findPublicCover({ id: 'named:2', title: 'Aube', artist: 'Lumière', album: 'Matin' }), 'https://a/600x600bb.jpg');
        assert.equal(calls.length, n, 'remembered');
        // The failure is said, not taken for « none »; a real miss is « none ».
        fail = true;
        assert.deepEqual(await library.lookPublicCover({ title: 'Brume', artist: 'Lumière' }), { url: '', answered: false });
        fail = false;
        assert.deepEqual(await library.lookPublicCover({ title: 'Nuit', artist: 'Lumière' }), { url: 'https://dz/nuit.jpg', answered: true });
        // A long list: Deezer takes 50 requests in 5 seconds, the lookups wait their turn.
        const at = [];
        platform.fetchImpl = async (u) => { at.push(Date.now()); const title = /(Titre \d+)/.exec(decodeURIComponent(String(u)))[1]; return json({ data: [{ title, artist: { name: 'Lumière' }, album: { cover_big: 'https://dz/x.jpg' } }] }); };
        const found = await Promise.all(Array.from({ length: 12 }, (_, i) => library.findPublicCover({ title: 'Titre ' + i, artist: 'Lumière' })));
        assert.ok(found.every((x) => x === 'https://dz/x.jpg') && at.length === 12);
        assert.ok(at.at(-1) - at[0] >= 11 * 100, `12 lookups in ${at.at(-1) - at[0]} ms`);
    });

    // The iPhone: Spotify plays in its own app only. A song it could not play was « played » by its twin on another
    // Spotify album: a silent clock, the bar moving with no sound.
    await test('fallback: where Spotify plays in its own app, a Spotify song stands for no other song', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:outside-test' });
        await db.tracks.upsertMany([{ id: 'local:gone', path: '/m/gone.mp3', folder: '/m', title: 'Brume', artist: 'Lumière', album: 'Disque', durationMs: 200000 }]);
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl: async () => { throw new Error('offline'); } };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const song = (id, album) => ({ id, title: 'Brume', artist: 'Lumière', album, duration: 200, service: 'spotify', access: 'elsewhere' });
        const [one, two] = library.adoptSongs('sp', [song('a', 'Aurore'), song('b', 'Aurore (Deluxe)')]);
        library.setSpotifyPlayable(() => true);
        library.markFailed(one);
        library.markFailed('local:gone');
        assert.equal((library.activeAlternative(library.getTrackSync(one)) || {}).id, two, 'elsewhere: the twin stands for it');
        assert.equal((library.activeAlternative(library.getTrackSync('local:gone')) || {}).id, two);
        await new Promise((r) => setTimeout(r, 20)); // remembered
        library.setSpotifyOutside(true);
        assert.equal(library.activeAlternative(library.getTrackSync(one)), null, 'the one remembered included');
        assert.equal(library.activeAlternative(library.getTrackSync('local:gone')), null);
        assert.equal(await library.resolveFallback(one), null);
        assert.ok(library.isPlayable(library.getTrackSync(two)), 'the twin asked for itself still goes to the Spotify app');
        // The same Spotify song under another row (a source linked again): refused once, refused there too.
        library.setSpotifyOutside(false);
        const [again] = library.adoptSongs('sp2', [song('a', 'Aurore')]);
        assert.equal(library.isPlayable(library.getTrackSync(again)), false);
        assert.equal((library.activeAlternative(library.getTrackSync(one)) || {}).id, two, 'another release of it may still stand for it');
        library.forgetSpotifyFailures();
        assert.ok(library.isPlayable(library.getTrackSync(again)), 'Spotify ready again: tried again');
    });

    await test('fallback: a song Spotify refuses plays from the likes kept on the device, a song Spotify plays stays there', async () => {
        const db = createLocalDb({ storage: memoryStorage() });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const asked = [];
        Object.assign(kaona, {
            isSignedIn: () => true, soundcloudToken: async () => ({ accessToken: 'made-up', apiBase: 'https://sc.example' }), spotifyToken: async () => ({ accessToken: 'made-up', apiBase: 'https://sp.example/v1' }),
            soundcloudStatus: async () => ({ configured: true, linked: true, user: { id: 'u' } }), spotifyStatus: async () => ({ configured: true, linked: true, canPlay: true, user: { id: 'u' } }),
        });
        const fetchImpl = async (url) => { asked.push(new URL(url).pathname); return { ok: false, status: 404, headers: { get: () => null }, text: async () => '', json: async () => ({}) }; };
        await db.servers.add({ id: 'sc', kind: 'soundcloud', name: 'SoundCloud', url: '' });
        await db.servers.add({ id: 'sp', kind: 'spotify', name: 'Spotify', url: '' });
        await db.settings.set('playlist:kept:splaylist:sc:likes', { at: Date.now(), wholeAt: Date.now(), entry: [
            { id: 'soundcloud:tracks:7', title: 'NORTHQUAY // pell - Slow Ferry', artist: 'NORTHQUAY', duration: 348, access: 'playable', service: 'soundcloud' },
            { id: 'soundcloud:tracks:8', title: 'pell - Takin’ It Slow', artist: 'NORTHQUAY', duration: 200, access: 'playable', service: 'soundcloud' },
        ] });
        const library = createLibrary({ db, platform: { kind: 'test', canScanFolders: false, fileUrl: (p) => p, fetchImpl }, kaona });
        await library.load();
        library.setSpotifyPlayable(() => true, { webApi: true });
        const song = (id, title, seconds) => ({ id, title, artist: 'pell', artists: [{ name: 'pell' }], duration: seconds, service: 'spotify' });
        const [ferry, slow] = library.adoptSongs('sp', [song('A1', 'Slow Ferry', 348), song('A2', 'Takin It Slow', 200)]);
        // What Spotify's player is given with the song to play, from the real library and the real player.
        const player = createEngine({ host: createHost({ library, listenRule: { started() {}, onEvent() {} }, app: { onPlayerEvent() {} } }), options: { storageKey: '', mediaSession: false } });
        const [more, last] = library.adoptSongs('sp', [song('A3', 'Third Quay', 180), song('A4', 'Last Quay', 180)]);
        const ahead = (sleep) => songsAhead({ player, library, sleep }).map((x) => x.uri);
        player.playTracks([ferry, slow, more], 0, 'k', 'List');
        assert.deepEqual(ahead(), ['spotify:track:A2', 'spotify:track:A3']);
        assert.equal(player.state().trackData.duration, 348, 'in seconds: how the engine knows a song is about to end');
        player.playNext(last);
        assert.deepEqual(ahead(), ['spotify:track:A4', 'spotify:track:A2', 'spotify:track:A3'], 'what was asked to play next comes first');
        assert.deepEqual(ahead({ tracksRemaining: 1 }), [], 'the music stops after this one');
        library.markFailed(slow);
        assert.deepEqual(ahead(), ['spotify:track:A4'], 'up to the first song Spotify does not play');
        library.forgetSpotifyFailures();
        player.pause();
        library.markFailed(ferry);
        asked.length = 0;
        const alt = await library.resolveFallback(ferry);
        assert.equal(alt && alt.title, 'NORTHQUAY // pell - Slow Ferry');
        assert.equal(asked.filter((p) => /tracks/.test(p)).length, 0, 'nothing asked of SoundCloud');
        assert.equal(library.activeAlternative(library.getTrackSync(slow)), null, 'Spotify plays this one: it stays at Spotify');
        library.markFailed(slow);
        assert.equal(((await library.resolveFallback(slow)) || {}).title, 'pell - Takin’ It Slow', 'an apostrophe is not another word');
    });
}
