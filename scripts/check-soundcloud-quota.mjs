// SoundCloud's quota looked after (src/sources/soundcloud.js): each device
// keeps a budget of stream requests, searches and likes read, a pace under
// the app's limit, and once SoundCloud says 429 it pauses what was refused. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSoundCloud, soundcloudUsage, soundcloudBlocked, resetSoundcloudUsage, resetTimeOf, resetOfHeaders, LIKES_ALBUM_ID, SOUNDCLOUD_BUDGET } from '../src/sources/soundcloud.js';
import { createPace } from '../src/sources/soundcloud-pace.js';
import { createSpotify, spotifyBlocked, spotifyPausedUntil, resetSpotifyPause } from '../src/sources/spotify.js';

export async function soundcloudQuotaTests(test) {
    await test('soundcloud quota: counted per device, a 429 pauses SoundCloud, nothing asked while paused', async () => {
        resetSoundcloudUsage();
        let calls = 0;
        let limited = false;
        const fetchImpl = async (url) => {
            calls++;
            const json = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
            if (limited) return json(429, { code: 429, message: 'rate limit' });
            if (/\/streams$/.test(new URL(url).pathname)) return json(200, { hls_mp3_128_url: 'https://cf-hls-media.sndcdn.com/x.m3u8' });
            return json(200, { collection: [] });
        };
        const sc = createSoundCloud({ getToken: async () => ({ accessToken: 'tok', apiBase: 'https://api.soundcloud.test' }), fetchImpl });
        await sc.resolveStream('soundcloud:tracks:1');
        await sc.catalogSearch('flume');
        const u = soundcloudUsage();
        assert.equal(u.streams, 1);
        assert.equal(u.search, 1);
        assert.ok(SOUNDCLOUD_BUDGET.streams <= 1500 / 4 && SOUNDCLOUD_BUDGET.likes <= 500 / 4, 'well under the app quota');

        limited = true;
        await assert.rejects(sc.resolveStream('soundcloud:tracks:2'), (e) => e.quota === true && /quota SoundCloud atteint/.test(e.message));
        assert.equal(soundcloudBlocked(), true, 'paused after the 429');
        const before = calls;
        await assert.rejects(sc.resolveStream('soundcloud:tracks:3'), (e) => e.quota === true);
        await assert.rejects(sc.catalogSearch('odesza'), (e) => e.quota === true);
        assert.equal(calls, before, 'nothing sent to SoundCloud while paused');
        resetSoundcloudUsage();
        assert.equal(soundcloudBlocked(), false);

        // SoundCloud's own reset time (18 Nov.): the pause ends then, not some hours later.
        const body = '{"code":429,"errors":[{"meta":{"rate_limit":{"bucket":"by-client","max_nr_of_requests":15000,"time_window":"PT24H"},"remaining_requests":0,"reset_time":"2026/11/18 14:18:00 +0000"}}]}';
        assert.equal(resetTimeOf(body), Date.UTC(2026, 10, 18, 14, 18, 0));
        assert.equal(resetTimeOf('{"reset_time":"2026/11/18 16:18:00 +0200"}'), Date.UTC(2026, 10, 18, 14, 18, 0));
        assert.equal(resetTimeOf('{"code":429}'), 0);
        const soon = new Date(Date.now() + 90 * 60000);
        const p2 = (n) => String(n).padStart(2, '0');
        const at = `${soon.getUTCFullYear()}/${p2(soon.getUTCMonth() + 1)}/${p2(soon.getUTCDate())} ${p2(soon.getUTCHours())}:${p2(soon.getUTCMinutes())}:${p2(soon.getUTCSeconds())} +0000`;
        const sc2 = createSoundCloud({ getToken: async () => ({ accessToken: 'tok', apiBase: 'https://api.soundcloud.test' }), fetchImpl: async () => ({ ok: false, status: 429, text: async () => `{"errors":[{"reset_time":"${at}"}]}` }) });
        await assert.rejects(sc2.resolveStream('soundcloud:tracks:9'), (e) => e.quota === true);
        const until = soundcloudUsage().blockedUntil;
        assert.ok(Math.abs(until - Math.floor(soon.getTime() / 1000) * 1000) < 2000, 'paused until the reset time SoundCloud gave');
        resetSoundcloudUsage();
    });

    // A fake SoundCloud: `n` likes, newest first, `per` a page; `refuse(path)` gives a 429's headers, or null.
    const fakeSoundCloud = ({ n = 12, per = 4, refuse = () => null, headers = () => ({}) } = {}) => {
        const state = { likes: Array.from({ length: n }, (_, i) => n - i), paths: [] };
        const track = (id) => ({ urn: `soundcloud:tracks:${id}`, title: `Titre ${id}`, user: { username: 'Artiste' }, duration: 60000 });
        const answer = (status, body, h) => ({ ok: status < 400, status, headers: { get: (k) => h[k] ?? null }, text: async () => JSON.stringify(body) });
        const fetchImpl = async (href, { method = 'GET' } = {}) => {
            const u = new URL(href);
            state.paths.push(u.pathname);
            const no = refuse(u.pathname);
            if (no) return answer(429, { error: 'Rate Limit Exceeded' }, no);
            const h = headers(u.pathname);
            if (u.pathname === '/playlists') { state.made = { urn: 'soundcloud:playlists:77', title: 'Nouvelle' }; return answer(201, state.made, h); }
            if (u.pathname === '/me/playlists') return answer(200, { collection: state.made ? [state.made] : [] }, h);
            if (method !== 'GET') return answer(200, {}, h);
            if (u.pathname === '/me/likes/tracks') {
                const from = Number(u.searchParams.get('from')) || 0;
                return answer(200, { collection: state.likes.slice(from, from + per).map(track), next_href: from + per < state.likes.length ? `https://api.soundcloud.test/me/likes/tracks?from=${from + per}` : null }, h);
            }
            if (/\/streams$/.test(u.pathname)) return answer(200, { hls_mp3_128_url: 'https://media.example.com/x.m3u8' }, h);
            if (u.pathname === '/me') return answer(200, { username: 'essai' }, h);
            return answer(200, { collection: [] }, h);
        };
        const client = () => createSoundCloud({ getToken: async () => ({ accessToken: 'tok', apiBase: 'https://api.soundcloud.test' }), fetchImpl });
        const reads = () => state.paths.filter((p) => p === '/me/likes/tracks').length;
        return { state, client, reads };
    };
    const idsOf = (r) => r.song.map((x) => Number(x.id.split(':').pop()));

    await test('soundcloud likes: a search never reads them, and once known only the new ones are asked', async () => {
        resetSoundcloudUsage();
        const fake = fakeSoundCloud();
        const sc = fake.client();
        await Promise.all(Array.from({ length: 8 }, () => sc.search('titre')));
        assert.equal(fake.state.paths.length, 0, 'eight songs looked for at once: nothing asked');
        const [first] = await Promise.all([sc.album(LIKES_ALBUM_ID), sc.album(LIKES_ALBUM_ID)]);
        assert.equal(fake.reads(), 3, 'twelve likes, four a page, read once for both');
        assert.equal(soundcloudUsage().likes, 3, 'and counted');
        assert.equal((await sc.search('titre 12')).songs.length, 1, 'found once known');

        // Two liked elsewhere and a recent one unliked: one page, the rest kept.
        fake.state.likes = [14, 13, ...fake.state.likes.filter((x) => x !== 11)];
        const second = await sc.album(LIKES_ALBUM_ID);
        assert.equal(fake.reads(), 4, 'one page more');
        assert.deepEqual(idsOf(second), fake.state.likes);
        assert.deepEqual(second.song.map((x) => x.track), second.song.map((_, i) => i + 1));
        assert.equal(second.wholeAt, first.wholeAt, 'the last whole read keeps its date');

        // The app opened again: the copy kept on the device is enough to start from.
        const again = fake.client();
        again.adoptLikes(second.song, second.wholeAt);
        assert.equal((await again.search('titre 14')).songs.length, 1, 'found without a request');
        assert.equal(fake.reads(), 4);
        assert.deepEqual(idsOf(await again.album(LIKES_ALBUM_ID)), fake.state.likes);
        assert.equal(fake.reads(), 5);
        // A heart given or taken in Kaona changes the list here, without reading it again.
        await again.unstar('soundcloud:tracks:13');
        await again.star('soundcloud:tracks:5');
        assert.deepEqual(again.likedIds().slice(0, 3), ['soundcloud:tracks:5', 'soundcloud:tracks:14', 'soundcloud:tracks:12']);
        assert.equal(fake.reads(), 5);
        // A copy more than a day old: read whole.
        const old = fake.client();
        old.adoptLikes(second.song, Date.now() - 25 * 3600 * 1000);
        await old.album(LIKES_ALBUM_ID);
        assert.equal(fake.reads(), 9, 'thirteen likes: four pages');
        resetSoundcloudUsage();
    });

    await test('soundcloud quota: the likes refused do not stop the songs, and the pause is the one SoundCloud gives', async () => {
        resetSoundcloudUsage();
        const real = Date.now;
        let ahead = 0;
        Date.now = () => real() + ahead;
        try {
            const fake = fakeSoundCloud({ refuse: (p) => (p.startsWith('/me/likes/') ? { 'Retry-After': '7200' } : null) });
            const sc = fake.client();
            await assert.rejects(sc.album(LIKES_ALBUM_ID), (e) => e.quota === true);
            assert.equal(soundcloudBlocked(), true, 'everything waits a moment: which limit it was is not said');
            ahead = 61000;
            assert.equal(soundcloudBlocked(), false, 'a minute later the songs play');
            assert.ok((await sc.resolveStream('soundcloud:tracks:1')).url);
            const before = fake.reads();
            await assert.rejects(sc.album(LIKES_ALBUM_ID), (e) => e.quota === true);
            assert.equal(fake.reads(), before, 'the likes wait for the time SoundCloud gave');
            // His own playlists are still listed, a new one too; the ones he likes are said missing.
            assert.deepEqual(await sc.allAlbums(), []);
            const made = await sc.createPlaylist('Nouvelle');
            assert.ok((await sc.playlists()).some((p) => p.id === made), 'the new one is there');
            assert.equal(sc.likedMissing, true);
            ahead = 7201000;
            await assert.rejects(sc.album(LIKES_ALBUM_ID), (e) => e.quota === true);
            assert.equal(fake.reads(), before + 1, 'asked again after');

            // A heart refused: the likes wait, not the songs.
            resetSoundcloudUsage();
            const hearts = fakeSoundCloud({ refuse: (p) => (p.startsWith('/likes/') ? { 'Retry-After': '7200' } : null) });
            const own = hearts.client();
            await assert.rejects(own.star('soundcloud:tracks:3'), (e) => e.quota === true);
            ahead += 61000;
            assert.ok((await own.resolveStream('soundcloud:tracks:1')).url);
            const sent = hearts.state.paths.length;
            await assert.rejects(own.star('soundcloud:tracks:3'), (e) => e.quota === true);
            assert.equal(hearts.state.paths.length, sent, 'not asked again before the time given');

            // No time given: a minute, then two, then four.
            resetSoundcloudUsage();
            const mute = fakeSoundCloud({ refuse: () => ({}) }).client();
            for (const minutes of [1, 2, 4]) {
                await assert.rejects(mute.catalogSearch('x'), (e) => e.quota === true);
                assert.ok(Math.abs(soundcloudUsage().blockedUntil - Date.now() - minutes * 60000) < 2000, `${minutes} min`);
                ahead += minutes * 60000 + 1000;
            }
        } finally { Date.now = real; resetSoundcloudUsage(); }
    });

    await test('soundcloud quota: SoundCloud says few likes reads are left, the last ones are not taken', async () => {
        resetSoundcloudUsage();
        const reset = String(Math.floor(Date.now() / 1000) + 5 * 3600);
        const fake = fakeSoundCloud({ n: 4, headers: (p) => (p.startsWith('/me/likes/') ? { 'X-Ratelimit-Remaining': '8', 'X-Ratelimit-Reset': reset } : {}) });
        const sc = fake.client();
        await sc.album(LIKES_ALBUM_ID);
        await assert.rejects(sc.album(LIKES_ALBUM_ID), (e) => e.quota === true);
        assert.equal(fake.reads(), 1);
        await sc.star('soundcloud:tracks:2'); // the last ones are for the hearts
        assert.equal(soundcloudBlocked(), false);
        assert.equal(resetOfHeaders({ headers: { get: (k) => (k === 'X-Ratelimit-Reset' ? '1000' : null) } }, 500000), 1000000);
        assert.equal(resetOfHeaders({}), 0, 'no headers');
        resetSoundcloudUsage();
    });

    await test('soundcloud pace: a share of the minute, few at once, a song about to play never waits', async () => {
        let time = 0;
        const timers = [];
        const pace = createPace({ perMinute: 4, listsPerMinute: 2, atOnce: 2, now: () => time, later: (fn, ms) => timers.push({ fn, at: time + ms }) });
        const settle = () => new Promise((r) => setImmediate(r));
        const go = async (ms) => { time += ms; for (const x of timers.splice(0)) { if (x.at <= time) x.fn(); else timers.push(x); } await settle(); };
        const went = [];
        const ask = (rank, name) => pace.take(rank).then((over) => { went.push(name); return over; });
        const lists = ['l1', 'l2', 'l3'].map((n) => ask('list', n));
        await settle();
        assert.deepEqual(went, ['l1', 'l2'], 'two at once');
        const search = ask('ask', 'q1');
        await ask('stream', 's1');
        assert.deepEqual(went, ['l1', 'l2', 's1'], 'the song does not wait');
        (await lists[0])();
        await settle();
        assert.deepEqual(went, ['l1', 'l2', 's1', 'q1'], 'the search before the third page');
        (await lists[1])(); (await search)();
        await settle();
        assert.equal(went.length, 4, 'the lists had their share of this minute');
        await go(30000);
        assert.equal(went.length, 4);
        await go(30001);
        assert.deepEqual(went.slice(4), ['l3'], 'the next minute');

        // A list held for long does not make a search that comes after it wait as long.
        time = 0; timers.length = 0; went.length = 0;
        const held = createPace({ perMinute: 1, listsPerMinute: 1, atOnce: 2, now: () => time, later: (fn, ms) => timers.push({ fn, at: time + ms }) });
        const after = (rank, name) => held.take(rank).then((over) => { went.push(name); over(); });
        await after('ask', 'first');
        held.hold(300000);
        after('list', 'page'); after('ask', 'search');
        await go(60001);
        assert.deepEqual(went, ['first', 'search']);
        await go(240000);
        assert.deepEqual(went, ['first', 'search', 'page']);
    });

    await test('soundcloud pace: list pages left without an answer leave a search its turn', async () => {
        const pace = createPace();
        for (let i = 0; i < 4; i++) pace.take('list'); // never over
        let went = false;
        const over = pace.take('ask').then((done) => { went = true; return done; });
        await new Promise((r) => setImmediate(r));
        assert.equal(went, true);
        (await over)();
    });

    await test('soundcloud: a request, or a token, left without an answer is given up and gives its turn back; an error keeps its words', async () => {
        resetSoundcloudUsage();
        let mute = true;
        let cut = 0;
        const fetchImpl = (url, init) => (mute
            ? new Promise((_, no) => { init.signal.addEventListener('abort', () => { cut++; no(new Error('aborted')); }); })
            : Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ collection: [{ id: 1, urn: 'soundcloud:tracks:1', title: 'Lune' }] }) }));
        const token = { accessToken: 'tok', apiBase: 'https://api.soundcloud.test' };
        const sc = createSoundCloud({ getToken: async () => token, fetchImpl, silentMs: 30 });
        const left = await Promise.allSettled([1, 2, 3, 4].map((n) => sc.catalogSearch('q' + n)));
        assert.ok(left.every((r) => r.status === 'rejected'), 'all given up, the fourth after the first three');
        assert.equal(cut, 4, 'their requests closed');
        mute = false;
        assert.equal((await sc.catalogSearch('lune')).length, 1, 'the next one goes');
        const noToken = createSoundCloud({ getToken: () => new Promise(() => {}), fetchImpl, silentMs: 30 });
        await assert.rejects(noToken.catalogSearch('lune'));
        const refused = createSoundCloud({ getToken: async () => { throw new Error('reconnect'); }, fetchImpl, silentMs: 30 });
        await assert.rejects(refused.catalogSearch('lune'), /reconnect/);
        resetSoundcloudUsage();
    });

    await test('spotify quota: a 429 is waited out for the time Spotify gives, nothing asked meanwhile', async () => {
        resetSpotifyPause();
        let calls = 0;
        const fetchImpl = async () => {
            calls++;
            return { ok: false, status: 429, headers: { get: (k) => (k === 'Retry-After' ? '41753' : null) }, text: async () => '{"error":{"status":429}}' };
        };
        const sp = createSpotify({ getToken: async () => ({ accessToken: 'at', expiresAt: Date.now() + 3600e3, apiBase: 'https://spotify.test/v1' }), fetchImpl });
        await assert.rejects(sp.playlists(), (e) => e.quota === true && /Spotify en pause jusqu’à/.test(e.message));
        assert.equal(spotifyBlocked(), true);
        const until = spotifyPausedUntil();
        assert.ok(until - Date.now() > 11 * 3600 * 1000, 'about 11.6 h, as Spotify said');
        const before = calls;
        await assert.rejects(sp.playlists(), (e) => e.quota === true);
        assert.equal(calls, before, 'nothing sent during the pause');
        resetSpotifyPause();
    });
}
