// Unit tests for player core modules: feedback (👍 / 👎), known index &
// « Pas pour moi », sleep timer (minutes and end of track), and host-common
// adapter. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createFeedback, FEEDBACK_KEY } from '../src/app/feedback.js';
import { createKnown, artistKey, songKey } from '../src/app/known.js';
import { createSleepTimer } from '../src/app/sleep-timer.js';
import { createHost } from '../src/hosts/host-common.js';

function fakeDb() {
    const store = new Map();
    return {
        store,
        settings: {
            get: async (k, d = null) => (store.has(k) ? store.get(k) : d),
            set: async (k, v) => { store.set(k, v); },
        },
    };
}

export async function playerCoreTests(test) {
    await test('feedback: 👍 and 👎 toggle, artist score sums up minus down, persisted and capped at 60', async () => {
        const db = fakeDb();
        const tracks = new Map([
            ['t1', { id: 't1', title: 'Oxygène', artist: 'Jean-Michel Jarre' }],
            ['t2', { id: 't2', title: 'Équinoxe', artist: 'Jean-Michel Jarre feat. Air' }],
            ['t3', { id: 't3', title: 'Bruit', artist: 'Inconnu' }],
        ]);
        const library = { getTrackSync: (id) => tracks.get(id) || null };
        const fb = createFeedback({ db, library });

        const events = [];
        const off = fb.onChange((id, next) => events.push([id, next]));

        assert.equal(await fb.set('t1', 'up'), 'up');
        assert.equal(fb.of('t1'), 'up');
        assert.equal(fb.artistScore('Jean-Michel Jarre'), 1);

        // Second song by the same main artist (with "feat.") adds to the artist score.
        assert.equal(await fb.set('t2', 'up'), 'up');
        assert.equal(fb.artistScore('jean michel jarre'), 2);

        // Switching t2 from 👍 to 👎 updates the score to 1 - 1 = 0.
        assert.equal(await fb.set('t2', 'down'), 'down');
        assert.equal(fb.disliked('t2'), true);
        assert.equal(fb.artistScore('Jean-Michel Jarre'), 0);

        // Pressing the same choice again removes it.
        assert.equal(await fb.set('t2', 'down'), null);
        assert.equal(fb.disliked('t2'), false);
        assert.equal(fb.of('t2'), null);
        assert.equal(fb.artistScore('Jean-Michel Jarre'), 1);

        off();
        assert.equal(events.length, 4);

        // Reloading from db.settings keeps the state and caps lists at 60.
        const manyUp = Array.from({ length: 75 }, (_, i) => ({ id: 'u' + i, artist: 'a' }));
        await db.settings.set(FEEDBACK_KEY, { up: manyUp, down: [{ id: 't3', artist: 'inconnu' }] });
        const fb2 = createFeedback({ db, library });
        await fb2.load();
        assert.equal(fb2.state.up.length, 60, 'capped at 60 newest entries');
        assert.equal(fb2.state.up[0].id, 'u15');
        assert.equal(fb2.disliked('t3'), true);
    });

    await test('known: artist and song normalization, push once a day, and 90-day « Pas pour moi »', async () => {
        assert.equal(artistKey('Daft Punk feat. Pharrell Williams'), 'daft punk');
        assert.equal(songKey('Air', 'La Femme d’Argent (Live 2001) - Remastered'), 'air|la femme dargent');

        const db = fakeDb();
        const pushedBatches = [];
        const kaona = {
            isSignedIn: () => true,
            getKnown: async () => ({ at: 1000, artists: ['justice'], songs: ['justice|genesis'] }),
            putKnown: async (body) => { pushedBatches.push(body); },
        };
        const library = {
            artists: () => [{ name: 'Phoenix' }],
            likedTracks: () => [{ id: 'l1', title: '1901 (Edit)', artist: 'Phoenix' }],
            playlists: [{ id: 'p1', title: 'Favoris' }],
            playlistTracks: async () => [{ id: 'l2', title: 'Lisztomania', artist: 'Phoenix' }],
            serverPlaylists: () => [],
            recentPlays: async () => [],
        };
        const known = createKnown({ library, kaona, db });
        await known.load();
        assert.equal(known.artist('Justice'), true, 'loaded from account');
        assert.equal(known.artist('Phoenix'), true, 'present in local library');
        assert.equal(known.song('Justice', 'Genesis (Live)'), true);

        const sent = await known.push();
        assert.ok(sent > 0, 'pushed device artists and songs');
        assert.equal(pushedBatches.length, 1);
        assert.equal(await known.push(), 0, 'does not push twice on the same day');

        // « Pas pour moi » marks both the artist and the song for 90 days.
        await known.nope({ artist: 'Artiste Ignoré feat. X', title: 'Chanson (Radio Edit)' });
        assert.equal(known.isNope('Artiste Ignoré', 'Chanson'), true, 'the song, brackets and feat. aside');
        assert.equal(known.isNope('Artiste Ignoré', 'Autre titre'), false, 'since 17 nov., the song only');
        assert.equal(known.isNope('Autre', 'Chanson'), false);
    });

    await test('sleep timer: end-of-track mode pauses as soon as the track changes, and apply() switches modes', async () => {
        let currentTrack = 't1';
        let paused = 0;
        const listeners = new Set();
        const toasts = [];
        const player = {
            state: () => ({ track: currentTrack, volume: 0.8 }),
            setVolume: () => {},
            pause: () => { paused++; },
            on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        };
        const sleep = createSleepTimer({ getPlayer: () => player, toast: (m) => toasts.push(m) });

        sleep.apply('track');
        assert.equal(sleep.status().active, true);
        assert.equal(sleep.status().mode, 'track');

        // Same track emitting an update does not pause.
        for (const fn of listeners) fn();
        assert.equal(paused, 0);

        // Moving to the next track pauses playback and deactivates the timer.
        currentTrack = 't2';
        for (const fn of listeners) fn();
        assert.equal(paused, 1, 'paused when the track changed');
        assert.equal(sleep.status().active, false);
        assert.match(toasts.at(-1), /fin du titre/);

        sleep.apply('15');
        assert.equal(sleep.status().mode, 'minutes');
        assert.ok(sleep.status().remainingMs > 14 * 60000);
        sleep.apply('off');
        assert.equal(sleep.status().active, false);
    });

    await test('host-common: bridges library, listenRule, audio bus and app callbacks', async () => {
        const events = [];
        const library = {
            playerTrackSync: (id) => ({ id, title: 'Aurore', artist: 'Lumière', album: 'Matin', cover: 'asset://localhost/c.jpg' }),
            playerTrack: async (id) => ({ id, title: 'Aurore' }),
            defaultContext: () => ({ ids: ['t1'], index: 0 }),
            rememberDuration: (id, s) => events.push(['dur', id, s]),
            isLiked: (id) => id === 't1',
            toggleLike: async (id) => { events.push(['like', id]); return true; },
        };
        const listenRule = {
            started: (id, ctx) => events.push(['started', id, ctx]),
            onEvent: (t, d) => events.push(['listenEvent', t, d]),
        };
        const app = {
            choosePlaylist: (ids) => events.push(['playlist', ids]),
            onQueueToggle: (open) => events.push(['queue', open]),
            onEngineAudio: (a) => events.push(['audio', a]),
            onBarPaint: (st, n) => events.push(['paint', st, n]),
            onPlayerEvent: (t, d) => events.push(['appEvent', t, d]),
        };
        const bus = { hooks: { onVolumeChange: (v) => events.push(['vol', v]) } };
        const host = createHost({ library, listenRule, app, bus });

        assert.equal(host.getTrackSync('t1').title, 'Aurore');
        assert.equal((await host.resolveTrack('t1')).id, 't1');
        assert.deepEqual(host.getDefaultTracks(), { ids: ['t1'], index: 0 });
        assert.equal(host.isLiked('t1'), true);
        assert.deepEqual(host.getMediaMetadata(host.getTrackSync('t1')).artwork, [{ src: 'asset://localhost/c.jpg', sizes: '600x600' }]);

        host.onTrackPlayed('t1', 'album:a1');
        host.onDurationLoaded('t1', 210);
        host.onAddToPlaylist('t1');
        host.onQueueToggle(null, true);
        host.silenceOthers('audio-el');
        host.onBarPaint('st', 'node');
        host.onEvent('play', { id: 't1' });
        host.onVolumeChange(0.5);

        assert.deepEqual(events.map((e) => e[0]), ['started', 'dur', 'playlist', 'queue', 'audio', 'paint', 'listenEvent', 'appEvent', 'vol']);
    });
}
