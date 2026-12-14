// Songs without a gap on the desktop (src/app/gapless.js): the next song
// waits in a second element and starts when the heard one ends; the player,
// muted, follows; what it does is done to the twin; another song stops it.
// With Windows' engine (a __native element), the engine is only told the
// next song's address in time (`preload`).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createGapless } from '../src/app/gapless.js';

function fakeElement() {
    const listeners = {};
    const el = {
        src: '', currentSrc: '', currentTime: 0, duration: NaN, paused: true, ended: false, muted: false, volume: 1,
        playbackRate: 1, preservesPitch: true, crossOrigin: 'anonymous', plays: 0, dropped: false,
        addEventListener(type, f) { (listeners[type] = listeners[type] || []).push(f); },
        fire(type) { for (const f of listeners[type] || []) f(); },
        play() { this.paused = false; this.plays++; this.fire('play'); return Promise.resolve(); },
        pause() { if (!this.paused) { this.paused = true; this.fire('pause'); } },
        load() {},
        removeAttribute() { this.src = ''; this.dropped = true; },
    };
    return el;
}

function fakePlayer(ids) {
    const main = fakeElement();
    let i = 0;
    const subs = new Set();
    const p = {
        _audio: main,
        state: () => ({ track: ids[i], playing: !main.paused, source: 'tracks', repeat: 'off' }),
        queue: () => ({ queue: [], user: [], next: ids.slice(i + 1) }),
        on: (f) => { subs.add(f); return () => subs.delete(f); },
        notify: () => { for (const f of subs) f(); },
        // The engine on its own end: the next song in the same element, played.
        endTrack() {
            main.currentTime = main.duration; main.paused = true; main.ended = true; main.fire('pause'); main.fire('ended');
            i++;
            main.ended = false; main.currentTime = 0; main.src = 'http://nas/' + ids[i]; main.currentSrc = main.src;
            main.fire('loadstart'); main.play(); p.notify();
        },
        jump(k) { i = k; main.src = 'http://nas/' + ids[i]; main.currentSrc = main.src; main.currentTime = 0; main.fire('loadstart'); main.play(); p.notify(); },
    };
    main.src = 'http://nas/' + ids[0]; main.currentSrc = main.src; main.duration = 200;
    return p;
}

export async function gaplessTests(test) {
    await test('gapless: the next song waits in a twin and starts at the end, the player muted follows', async () => {
        const made = [];
        class A { constructor() { const el = fakeElement(); made.push(el); return el; } }
        const ids = ['t1', 't2', 't3'];
        const tracks = Object.fromEntries(ids.map((id) => [id, { id, streamUrl: 'http://nas/' + id }]));
        const player = fakePlayer(ids);
        const main = player._audio;
        const g = createGapless({ getTrack: (id) => tracks[id], AudioClass: A, volumeOf: () => 0.5, storage: null });
        g.attach(player);
        main.play();

        // Far from the end: nothing loads.
        main.currentTime = 100; main.fire('timeupdate');
        assert.equal(made.length, 0);
        // Twelve seconds from the end: the next song loads, paused.
        main.currentTime = 190; main.fire('timeupdate');
        assert.equal(made.length, 1);
        assert.equal(made[0].src, 'http://nas/t2');
        assert.equal(made[0].paused, true);
        assert.equal(g.state.next, 't2');

        // The end: the twin plays t2 at once; the player loads t2 too, muted.
        player.endTrack();
        assert.equal(made[0].paused, false, 'the twin plays');
        assert.equal(made[0].volume, 0.5, 'at the level the bus would give');
        assert.equal(main.muted, true, 'the player is not heard');
        assert.equal(g.state.twin, 't2');

        // Pause and play on the player: the twin too.
        main.pause();
        assert.equal(made[0].paused, true);
        main.play();
        assert.equal(made[0].paused, false);

        // A seek on the player: the twin goes there.
        made[0].currentTime = 3; main.currentTime = 80; main.fire('seeked');
        assert.equal(made[0].currentTime, 80);

        // The twin nears its end: t3 loads; the twin's end starts it, the twin goes once ended.
        made[0].duration = 200; made[0].currentTime = 195; made[0].fire('timeupdate');
        assert.equal(made.length, 2);
        assert.equal(made[1].src, 'http://nas/t3');
        made[0].ended = true; made[0].paused = true; made[0].fire('ended');
        assert.equal(made[1].paused, false);
        assert.equal(g.state.twin, 't3');
        assert.equal(main.muted, true);

        // Another song chosen: the twins stop, the player is heard again.
        player.jump(0);
        assert.equal(g.active, false);
        assert.equal(main.muted, false);
        assert.equal(made[1].dropped, true);
    });

    await test('gapless on a Mac: the next song starts early, held in a delay line, then lined up on the end', async () => {
        const made = [];
        class A { constructor() { const el = fakeElement(); made.push(el); return el; } }
        const param = (v) => ({ value: v, setValueAtTime(x) { this.value = x; } });
        const node = (extra = {}) => ({ connect() {}, disconnect() {}, ...extra });
        let sound = false;
        const ctx = {
            state: 'suspended', currentTime: 0, sampleRate: 48000, destination: node(),
            createGain: () => node({ gain: param(1) }),
            createDelay: () => node({ delayTime: param(0) }),
            createAnalyser: () => node({ fftSize: 256, getFloatTimeDomainData(b) { b.fill(sound ? 0.5 : 0); } }),
        };
        const through = [];
        const audioOut = { inGraph: true, graph: () => ({ ctx, element: { gain: param(1) } }), addSource: (el, t) => { through.push(t); return true; } };
        const ids = ['t1', 't2'];
        const tracks = Object.fromEntries(ids.map((id) => [id, { id, streamUrl: 'http://nas/' + id }]));
        const player = fakePlayer(ids);
        const main = player._audio;
        const g = createGapless({ getTrack: (id) => tracks[id], AudioClass: A, audioOut, align: () => true, storage: null });
        g.attach(player);
        main.play();
        main.currentTime = 190; main.fire('timeupdate');
        const line = through[0];
        assert.ok(line && line.delay, 'the twin goes through a delay line');
        assert.ok(line.delay.delayTime.value > 1.5, 'held shut until its first sound');
        // 0.85 s from the end: the twin starts, before the player's end.
        main.currentTime = 199.2; main.fire('timeupdate');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(made[0].paused, false, 'the twin plays early');
        // Its first sound comes in: the line goes to what is left of the heard song.
        sound = true;
        await new Promise((r) => setTimeout(r, 30));
        const d = line.delay.delayTime.value;
        assert.ok(d > 0.6 && d < 0.8, 'about 0.8 s left minus the tail, minus the time to come: ' + d);
        // A pause: the line opens, the pause is heard at once.
        player.endTrack();
        main.pause();
        assert.equal(line.delay.delayTime.value, 0);
    });

    await test('gapless: the last song, a crossfade, a stream or « off »: the player alone, as before', async () => {
        const made = [];
        class A { constructor() { const el = fakeElement(); made.push(el); return el; } }
        const tracks = { t1: { id: 't1', streamUrl: 'http://nas/t1' }, t2: { id: 't2', streamUrl: 'kaona-stream:sc:9' } };
        // A SoundCloud stream next: nothing prepared.
        let player = fakePlayer(['t1', 't2']);
        createGapless({ getTrack: (id) => tracks[id], AudioClass: A, storage: null }).attach(player);
        player._audio.play(); player._audio.currentTime = 195; player._audio.fire('timeupdate');
        assert.equal(made.length, 0);
        // A crossfade set: crossfade.js does the end.
        tracks.t2 = { id: 't2', streamUrl: 'http://nas/t2' };
        player = fakePlayer(['t1', 't2']);
        createGapless({ getTrack: (id) => tracks[id], AudioClass: A, crossfadeSeconds: () => 6, storage: null }).attach(player);
        player._audio.play(); player._audio.currentTime = 195; player._audio.fire('timeupdate');
        assert.equal(made.length, 0);
        // Turned off by hand.
        player = fakePlayer(['t1', 't2']);
        createGapless({ getTrack: (id) => tracks[id], AudioClass: A, storage: { getItem: () => 'off' } }).attach(player);
        player._audio.play(); player._audio.currentTime = 195; player._audio.fire('timeupdate');
        assert.equal(made.length, 0);
        // The twin's song is the last: at its end the player, behind, ends too and is heard again.
        player = fakePlayer(['t1', 't2']);
        const g = createGapless({ getTrack: (id) => tracks[id], AudioClass: A, storage: null });
        g.attach(player);
        player._audio.play(); player._audio.currentTime = 195; player._audio.fire('timeupdate');
        player.endTrack();
        const twin = made.at(-1);
        player._audio.duration = 200; player._audio.currentTime = 199.8;
        twin.ended = true; twin.fire('ended');
        assert.equal(g.active, false);
        assert.equal(player._audio.muted, false);
        assert.equal(player._audio.currentTime, 200, 'the player jumps to its own end');
    });

    await test("gapless with Windows' engine: the next song's address is sent once, in time, and again when it changes", async () => {
        const made = [];
        class A { constructor() { const el = fakeElement(); made.push(el); return el; } }
        const ids = ['t1', 't2', 't3'];
        const tracks = Object.fromEntries(['t1', 't2', 't3', 't9'].map((id) => [id, { id, streamUrl: 'http://nas/' + id + '?static=true' }]));
        const player = fakePlayer(ids);
        const main = player._audio;
        main.__native = true;
        const sent = [];
        createGapless({ getTrack: (id) => tracks[id], AudioClass: A, native: (cmd, args) => sent.push([cmd, args]), storage: null }).attach(player);
        main.play();
        // Far from the end: nothing.
        main.currentTime = 100; main.fire('timeupdate');
        assert.deepEqual(sent, []);
        // Twelve seconds from the end: the next song's address, as the player will load it.
        main.currentTime = 190; main.fire('timeupdate');
        main.currentTime = 191; main.fire('timeupdate');
        assert.deepEqual(sent, [['preload', { src: 'http://nas/t2?static=true' }]], 'once');
        // Another song queued next: its address goes.
        ids.splice(1, 0, 't9');
        main.currentTime = 192; main.fire('timeupdate');
        assert.equal(sent.length, 2);
        assert.deepEqual(sent[1], ['preload', { src: 'http://nas/t9?static=true' }]);
        // No twin with the engine: the player's element alone.
        assert.equal(made.length, 0);
        assert.equal(main.muted, false);
        // The next song heard: its own next, near its end.
        player.endTrack();
        main.duration = 200; main.currentTime = 195; main.fire('timeupdate');
        assert.deepEqual(sent[2], ['preload', { src: 'http://nas/t2?static=true' }]);
        // Not sent twice.
        assert.equal(sent.length, 3);
    });

    await test("gapless with Windows' engine: nothing sent when « off », for a stream, or for the last song", async () => {
        const tracks = { t1: { id: 't1', streamUrl: 'http://nas/t1' }, t2: { id: 't2', streamUrl: 'http://nas/t2' }, t3: { id: 't3', streamUrl: 'kaona-stream:sc:9' } };
        const run = (ids, storage) => {
            const player = fakePlayer(ids);
            player._audio.__native = true;
            const sent = [];
            createGapless({ getTrack: (id) => tracks[id], native: (cmd, args) => sent.push([cmd, args]), storage }).attach(player);
            player._audio.play(); player._audio.currentTime = 195; player._audio.fire('timeupdate');
            return sent;
        };
        assert.deepEqual(run(['t1', 't2'], { getItem: () => 'off' }), [], 'kaona:gapless off');
        assert.deepEqual(run(['t1', 't3'], null), [], 'a SoundCloud stream next');
        assert.deepEqual(run(['t1'], null), [], 'the last song');
        assert.equal(run(['t1', 't2'], null).length, 1, 'else sent');
    });
}
