// SoundCloud's quota looked after (src/sources/soundcloud.js): each device
// keeps a budget of stream requests and searches, and once SoundCloud says
// 429 it asks nothing more for some hours. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSoundCloud, soundcloudUsage, soundcloudBlocked, resetSoundcloudUsage, resetTimeOf, SOUNDCLOUD_BUDGET } from '../src/sources/soundcloud.js';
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
        assert.ok(SOUNDCLOUD_BUDGET.streams < 15000 / 4, 'well under the app quota');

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
