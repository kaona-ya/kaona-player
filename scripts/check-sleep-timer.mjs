import assert from 'node:assert/strict';
import { createSleepTimer, sleepLabel, sleepOptions } from '../src/app/sleep-timer.js';

function makeFakePlayer() {
    let track = 't1';
    let playing = true;
    let volume = 0.8;
    let ctx = { key: 'album:a1', title: 'Discovery' };
    let userQueue = [];
    let nextQueue = ['t2', 't3'];
    const subs = new Set();
    const emit = () => { for (const f of subs) f(); };
    return {
        state: () => ({ track, playing, volume, ctx }),
        queue: () => ({ queue: userQueue, next: nextQueue, ctx }),
        pause: () => { playing = false; },
        setVolume: (v) => { volume = v; },
        on: (f) => { subs.add(f); return () => subs.delete(f); },
        advanceTo: (nextId, nextList = nextQueue, nextCtx = ctx) => {
            track = nextId;
            nextQueue = nextList;
            ctx = nextCtx;
            emit();
        },
    };
}

export async function sleepTimerTests(test) {
    await test('sleep-timer: stops after N tracks (tracks:3) and updates tracksRemaining', () => {
        const player = makeFakePlayer();
        const toasts = [];
        const sleep = createSleepTimer({ getPlayer: () => player, toast: (m) => toasts.push(m) });

        sleep.apply('tracks:3');
        assert.equal(sleep.status().active, true);
        assert.equal(sleep.status().mode, 'tracks');
        assert.equal(sleep.status().tracksRemaining, 3);
        assert.equal(sleep.status().value, 'tracks:3');
        assert.equal(sleepLabel(sleep.status()), 'arrêt dans 3 titres');

        // Advance track 1 -> track 2 (2 tracks remaining)
        player.advanceTo('t2', ['t3']);
        assert.equal(player.state().playing, true);
        assert.equal(sleep.status().tracksRemaining, 2);
        assert.equal(sleepLabel(sleep.status()), 'arrêt dans 2 titres');

        // Advance track 2 -> track 3 (1 track remaining)
        player.advanceTo('t3', ['t4']);
        assert.equal(player.state().playing, true);
        assert.equal(sleep.status().tracksRemaining, 1);
        assert.equal(sleepLabel(sleep.status()), 'arrêt à la fin du titre');

        // Advance track 3 -> track 4 (0 remaining -> pauses!)
        player.advanceTo('t4', []);
        assert.equal(player.state().playing, false);
        assert.equal(sleep.status().active, false);
        assert.ok(toasts.some((m) => m.includes('3 titres écoutés')));
    });

    await test('sleep-timer: stops at the end of album / playlist context', () => {
        const player = makeFakePlayer();
        const sleep = createSleepTimer({ getPlayer: () => player, toast: () => {} });

        sleep.apply('context');
        assert.equal(sleep.status().mode, 'context');
        assert.equal(sleepLabel(sleep.status()), 'arrêt à la fin de l’album / playlist');

        // t1 -> t2 (still has t3 in nextQueue)
        player.advanceTo('t2', ['t3']);
        assert.equal(player.state().playing, true);

        // t2 -> t3 (now nextQueue is empty: t3 is the last track of the album)
        player.advanceTo('t3', []);
        assert.equal(player.state().playing, true);

        // t3 finishes / transitions -> pauses!
        player.advanceTo('t4', []);
        assert.equal(player.state().playing, false);
        assert.equal(sleep.status().active, false);
    });

    await test('sleep-timer: progressive longFade slopes volume down and restores it after pause', async () => {
        const player = makeFakePlayer();
        const volumes = [];
        const origSetVolume = player.setVolume;
        player.setVolume = (v) => { volumes.push(Number(v.toFixed(3))); origSetVolume(v); };

        const sleep = createSleepTimer({
            getPlayer: () => player,
            toast: () => {},
            fadeSteps: 4,
            fadeMs: 12,
            longFadeMs: 24,
        });

        sleep.setMinutes(0.0006, { longFade: true }); // ~36 ms total
        assert.equal(sleep.status().longFade, true);
        assert.match(sleepLabel(sleep.status()), /fondu doux/);

        // Waited for, not timed: a loaded machine runs the timer late.
        const end = Date.now() + 1500;
        while (player.state().playing && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
        assert.equal(player.state().playing, false, 'paused after timer');
        assert.equal(player.state().volume, 0.8, 'original volume restored after pause');
        assert.ok(volumes.length >= 4, 'volume stepped down progressively');
        assert.ok(sleepOptions().some(([k]) => k === 'long:30'));
        assert.ok(sleepOptions().some(([k]) => k === 'context'));
    });
}
