// Discord relay (src/app/discord.js): with nothing playing on this computer,
// the song another device plays (Kaona Connect) goes to Discord; a pause
// there clears it; this computer playing again wins.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { createDiscordPresence, spotifyShownBySpotify } from '../src/app/discord.js';

export async function discordRelayTests(test) {
    await test('discord relay: another device shown when idle, cleared on pause or local play', async () => {
        const sent = [];
        const store = { 'discord:on': true, 'discord:clientId': '123456789012345678' };
        const db = { settings: { get: async (k, d) => (k in store ? store[k] : d), set: async () => {} } };
        const platform = { desktop: true, setDiscordPresence: async (id, p) => { sent.push(p); return true; } };
        const d = createDiscordPresence({ platform, db, findCover: async () => 'https://i.scdn.co/image/abc' });
        await d.load();
        const phone = (playing, positionMs) => [{ id: 'ip', name: 'Kaona mobile · iOS', ageMs: 2000, state: { playing, positionMs, durationMs: 200000, track: { ref: 'r1', title: 'Opera', artist: 'M83', album: 'I Wrote You A Letter', cover: '' } } }];

        d.update({ playing: false, track: null });
        d.relay(phone(true, 30000), Date.now());
        await new Promise((r) => setTimeout(r, 30));
        const shown = sent.filter(Boolean);
        assert.equal(shown[0].title, 'Opera');
        assert.equal(shown[0].album, 'I Wrote You A Letter · sur iPhone');
        assert.ok(Math.abs((Date.now() - shown[0].startMs) / 1000 - 32) < 2, 'position moves on from the report');
        assert.equal(shown.at(-1).cover, 'https://i.scdn.co/image/abc', 'a public cover once found');
        assert.ok(!('sig' in shown[0]) || shown[0].sig === undefined);

        d.relay(phone(false, 40000), Date.now());
        assert.equal(sent.at(-1), null, 'a pause on the phone clears it');

        d.relay(phone(true, 40000), Date.now());
        d.update({ playing: true, track: 'x', time: 10, duration: 100, trackData: { title: 'Local', artist: 'Me', cover: 'https://i.scdn.co/x' } });
        assert.equal(sent.at(-1).title, 'Local', 'this computer first');

        // Long past the song's end without news: shown no more.
        d.update({ playing: false, track: 'x' });
        d.relay([{ ...phone(true, 0)[0], ageMs: 300000 }], Date.now());
        assert.equal(sent.at(-1), null, 'stale report');

        // Relay off.
        store['discord:relay'] = false;
        await d.load();
        d.relay(phone(true, 30000), Date.now());
        assert.equal(sent.at(-1), null, 'relay turned off');
    });

    await test("discord: a song Spotify plays is left to Discord's own Spotify card, unless asked for (two cards, 29 Nov.)", async () => {
        assert.equal(spotifyShownBySpotify({ service: 'spotify' }, false), true);
        assert.equal(spotifyShownBySpotify({ service: 'spotify' }, true), false, 'asked for: Kaona shows it too');
        assert.equal(spotifyShownBySpotify({ service: 'soundcloud' }, false), false);
        assert.equal(spotifyShownBySpotify({ title: 'Local' }, false), false);
        assert.equal(spotifyShownBySpotify(null, false), false);
        const sent = [];
        const store = { 'discord:on': true, 'discord:clientId': '123456789012345678' };
        const db = { settings: { get: async (k, d) => (k in store ? store[k] : d), set: async () => {} } };
        const platform = { desktop: true, setDiscordPresence: async (id, p) => { sent.push(p); return true; } };
        const d = createDiscordPresence({ platform, db, findCover: async () => null });
        await d.load();
        const sp = { playing: true, track: 'sp1', time: 66, duration: 99, trackData: { service: 'spotify', title: 'unfolded', artist: 'shinyhunt' } };
        d.update(sp);
        assert.equal(sent.at(-1) || null, null, 'a Spotify song: no card from Kaona');
        d.update({ playing: true, track: 'loc', time: 5, duration: 99, trackData: { title: 'Local', artist: 'Me' } });
        assert.equal(sent.at(-1).title, 'Local', 'another source: shown as before');
        d.update(sp);
        assert.equal(sent.at(-1), null, 'back to a Spotify song: the card goes');
        store['discord:spotify'] = true;
        await d.load();
        d.update({ ...sp, track: 'sp2' });
        assert.equal(sent.at(-1).title, 'unfolded', 'asked for: shown');
        assert.ok(Math.abs((Date.now() - sent.at(-1).startMs) / 1000 - 66) < 2, "its progress is the player's position");
        // The checkbox, its two texts and its key, in the 15 languages.
        const views = fs.readFileSync(new URL('../src/app/views.js', import.meta.url), 'utf8');
        assert.match(views, /save\('discord:spotify', !!e\.target\.checked\)/);
        for (const lang of ['views', 'ar', 'de', 'es', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'ru', 'sv', 'tr', 'zh']) {
            const text = fs.readFileSync(new URL(`../src/app/strings/${lang}.js`, import.meta.url), 'utf8');
            assert.match(text, /['"]views\.discord\.spotify['"]:/, `${lang}: views.discord.spotify`);
            assert.match(text, /['"]views\.discord\.spotifySub['"]:/, `${lang}: views.discord.spotifySub`);
        }
    });

    await test("discord: the progress bar is the player's position and duration (1 min 06 of 3 min, not 10 s)", async () => {
        const sent = [];
        const store = { 'discord:on': true, 'discord:clientId': '123456789012345678' };
        const db = { settings: { get: async (k, d) => (k in store ? store[k] : d), set: async () => {} } };
        const platform = { desktop: true, setDiscordPresence: async (id, p) => { sent.push(p); return true; } };
        const d = createDiscordPresence({ platform, db, findCover: async () => null });
        await d.load();
        const song = (time, duration) => ({ playing: true, track: 'loc' + time, time, duration, trackData: { title: 'Local', artist: 'Me' } });
        for (const [time, duration] of [[66, 180], [10, 180], [0, 95.5]]) {
            const before = Date.now();
            d.update(song(time, duration));
            const p = sent.at(-1);
            const after = Date.now();
            assert.ok(p.startMs >= before - time * 1000 - 1 && p.startMs <= after - time * 1000 + 1, `start = now - ${time} s`);
            assert.equal(p.endMs - p.startMs, Math.round(duration * 1000), `length = ${duration} s`);
            const elapsed = (Date.now() - p.startMs) / 1000;
            assert.ok(Math.abs(elapsed - time) < 2, `Discord shows ${time} s elapsed`);
        }
        d.update({ playing: true, track: 'live', time: 5, duration: 0, trackData: { title: 'Radio' } });
        assert.equal(sent.at(-1).endMs, null, 'no known duration: no end, no bar');
    });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
    await discordRelayTests(async (_, fn) => fn());
    console.log('discord relay: ok');
    process.exit(0);
}
