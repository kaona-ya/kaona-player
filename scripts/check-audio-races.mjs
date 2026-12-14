// Tests for crossfade and sleep-timer race conditions (src/app/crossfade.js,
// src/app/sleep-timer.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createCrossfade } from '../src/app/crossfade.js';
import { createSleepTimer } from '../src/app/sleep-timer.js';

function fakeAudioElement() {
    const handlers = new Map();
    const el = {
        crossOrigin: 'anonymous',
        preload: 'auto',
        muted: false,
        volume: 0.8,
        paused: false,
        duration: 180,
        currentTime: 0,
        currentSrc: 'https://nas.local/track1.flac',
        src: '',
        addEventListener(type, fn, opts) {
            if (!handlers.has(type)) handlers.set(type, []);
            handlers.get(type).push({ fn, once: !!(opts && opts.once) });
        },
        removeEventListener(type, fn) {
            const list = handlers.get(type) || [];
            const i = list.findIndex((x) => x.fn === fn);
            if (i >= 0) list.splice(i, 1);
        },
        emit(type) {
            const list = [...(handlers.get(type) || [])];
            for (const item of list) {
                if (item.once) el.removeEventListener(type, item.fn);
                item.fn();
            }
        },
        play() { el.paused = false; return Promise.resolve(); },
        pause() { el.paused = true; el.emit('pause'); },
        removeAttribute(k) { if (k === 'src') el.src = ''; },
        load() {},
    };
    return el;
}

export async function audioRacesTests(test) {
    await test('crossfade: pausing or changing track before seeked aborts handover, and pausing during ramp stops ghost', async () => {
        const ghosts = [];
        function FakeGhostAudio() {
            const g = fakeAudioElement();
            ghosts.push(g);
            return g;
        }
        const audio = fakeAudioElement();
        let currentTrack = 't1';
        let nextCalls = 0;
        let fadeInCalls = 0;
        const playerListeners = [];
        const player = {
            _audio: audio,
            state: () => ({ track: currentTrack, repeat: 'off' }),
            queue: () => ({ queue: ['t2'], user: [], next: [] }),
            next: () => { nextCalls++; currentTrack = 't2'; },
            on: (fn) => playerListeners.push(fn),
        };
        const bus = { fadeInNext: () => { fadeInCalls++; } };
        const cf = createCrossfade({ bus, AudioClass: FakeGhostAudio });
        cf.configure(4);
        cf.attach(player);

        // 1) Near the end of t1 (left = 3s <= 4s), timeupdate arms a ghost element.
        audio.currentTime = 177;
        audio.emit('timeupdate');
        assert.equal(ghosts.length, 1, 'a ghost audio element was created');
        const g1 = ghosts[0];

        // User pauses the main player before g1 finishes seeking.
        audio.pause();
        g1.emit('playing');
        g1.emit('seeked');
        assert.equal(nextCalls, 0, 'paused player does not advance to next track');
        assert.equal(fadeInCalls, 0, 'bus.fadeInNext was not triggered');
        assert.equal(g1.paused, true, 'ghost was stopped');

        // 2) Resume on a fresh track t3, let handover complete, then pause mid-ramp.
        currentTrack = 't3';
        for (const fn of playerListeners) fn();
        audio.paused = false;
        audio.currentTime = 177;
        audio.emit('timeupdate');
        assert.equal(ghosts.length, 2, 'second ghost created for t3');
        const g2 = ghosts[1];
        g2.emit('playing');
        g2.emit('seeked');
        assert.equal(nextCalls, 1, 'handover advanced to next track');
        assert.equal(g2.muted, false, 'ghost is unmuted during ramp');

        // Pausing the main audio during the crossfade ramp stops g2 immediately.
        audio.pause();
        assert.equal(g2.paused, true, 'pausing main audio stops the outgoing ghost immediately');
    });

    await test('sleep timer: cancelling or resetting during the fade-out restores volume without pausing', async () => {
        let vol = 0.9;
        let paused = 0;
        const player = {
            state: () => ({ volume: vol, track: 't1' }),
            setVolume: (v) => { vol = v; },
            pause: () => { paused++; },
            on: () => () => {},
        };
        const sleep = createSleepTimer({ getPlayer: () => player, toast: () => {}, fadeMs: 120 });

        // Start a very short timer (0.0005 min = 30 ms) so stopSoftly begins fading.
        sleep.setMinutes(0.0005);
        await new Promise((r) => setTimeout(r, 65));
        assert.ok(vol < 0.9, 'fade-out has started lowering the volume');

        // User schedules a new 15-minute timer while the first one is mid-fade!
        sleep.setMinutes(15);
        await new Promise((r) => setTimeout(r, 120));

        assert.equal(paused, 0, 'cancelled fade must not pause playback');
        assert.equal(vol, 0.9, 'initial volume was restored when the fade was interrupted');
        assert.equal(sleep.status().active, true, 'the new 15-minute timer stays active');
        assert.equal(sleep.status().mode, 'minutes');
        sleep.cancel(true);
    });
}
