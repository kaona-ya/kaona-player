// The stand-in of the player's <audio> on Android (src/hosts/native-audio.js),
// without a phone: the commands it sends, the phone's events it relays, the
// end of a track, a blob: source in a real element, stream-element.js on top.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';

export async function nativeAudioTests(test) {
    // The page's window, for these tests only (the others need none).
    const hadWindow = 'window' in globalThis;
    const oldAudio = globalThis.Audio;
    if (!hadWindow) globalThis.window = globalThis;
    try {
        await run(test);
    } finally {
        delete globalThis.__kaonaAudio;
        if (oldAudio === undefined) delete globalThis.Audio; else globalThis.Audio = oldAudio;
        if (!hadWindow) delete globalThis.window;
    }
}

async function run(test) {
    const { NativeAudioElement, withNativeAudio } = await import('../src/hosts/native-audio.js');
    const { attachStreamElement } = await import('../src/hosts/stream-element.js');

    // A real element of the page, for blob: sources.
    class FakeReal extends EventTarget {
        constructor() { super(); this.src = ''; this.paused = true; this.currentTime = 0; this.duration = NaN; this.readyState = 0; this.volume = 1; this.error = null; this.ended = false; }
        load() {} play() { this.paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
        pause() { this.paused = true; this.dispatchEvent(new Event('pause')); } removeAttribute() { this.src = ''; }
    }
    const make = () => {
        const sent = [];
        const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args || null]), FakeReal);
        const phone = (types, extra = {}) => window.__kaonaAudio({ src: el.src, t: 0, d: 200, paused: false, ended: false, ready: 4, types, ...extra });
        const events = [];
        for (const t of ['loadstart', 'emptied', 'play', 'playing', 'pause', 'ended', 'error', 'loadedmetadata', 'timeupdate', 'volumechange', 'seeking']) el.addEventListener(t, () => events.push(t));
        return { el, sent, phone, events };
    };

    await test('native audio: a track loads, plays, pauses, seeks and ends on the phone', async () => {
        const { el, sent, phone, events } = make();
        el.src = 'https://nas.example/stream/1.mp3';
        el.load();
        assert.deepEqual(sent, [['load', { src: 'https://nas.example/stream/1.mp3' }]]);
        assert.equal(el.getAttribute('src'), 'https://nas.example/stream/1.mp3');
        await el.play();
        assert.equal(el.paused, false);
        assert.deepEqual(sent.at(-1), ['play', null]);
        phone(['loadedmetadata', 'durationchange', 'canplay']);
        phone(['playing'], { t: 1.5 });
        assert.equal(el.duration, 200);
        assert.ok(el.currentTime >= 1.5);
        el.currentTime = 42;
        assert.deepEqual(sent.at(-1), ['seek', { t: 42 }]);
        el.pause();
        assert.equal(el.paused, true);
        assert.deepEqual(sent.at(-1), ['pause', null]);
        el.volume = 0.5;
        el.volume = 0.5005; // a fade's tiny step: not sent
        assert.deepEqual(sent.filter(([c]) => c === 'volume'), [['volume', { v: 0.5 }]]);
        await el.play();
        phone(['pause', 'ended'], { t: 200, ended: true, paused: true });
        assert.equal(el.ended, true);
        assert.equal(el.paused, true);
        assert.deepEqual(events.filter((e) => ['play', 'playing', 'pause', 'ended'].includes(e)), ['play', 'playing', 'pause', 'play', 'pause', 'ended']);
        // A pause handler that moves on (a fade's end): the end that came with
        // it is not the new track's.
        el.src = 'https://nas.example/stream/3.mp3';
        await el.play();
        const onPause = () => { el.removeEventListener('pause', onPause); el.src = 'https://nas.example/stream/4.mp3'; };
        el.addEventListener('pause', onPause);
        const before = events.filter((e) => e === 'ended').length;
        window.__kaonaAudio({ src: 'https://nas.example/stream/3.mp3', t: 200, d: 200, types: ['pause', 'ended'], ended: true });
        assert.equal(events.filter((e) => e === 'ended').length, before);
        assert.equal(el.ended, false);
        // An answer about an older source is ignored.
        el.src = 'https://nas.example/stream/2.mp3';
        window.__kaonaAudio({ src: 'https://nas.example/stream/1.mp3', t: 9, d: 9, types: ['ended'], ended: true });
        assert.equal(el.ended, false);
    });

    await test('native audio: the phone pauses (headphones pulled), errors reach the player', async () => {
        const { el, phone, events } = make();
        el.src = 'https://nas.example/a.flac';
        await el.play();
        phone(['playing']);
        phone(['pause'], { paused: true });
        assert.equal(el.paused, true);
        phone(['error'], { error: 2 });
        assert.equal(el.error.code, 2);
        assert.ok(events.includes('error'));
    });

    await test('native audio: a source the engine cannot read (Opus) goes to the page\'s element, the next one back to the engine', async () => {
        const { el, sent, phone, events } = make();
        el.src = 'http://asset.localhost/E%3A%5CMusique%5Ca.opus';
        el.load();
        await el.play();
        assert.equal(sent.length, 2, 'load, play');
        // The engine: « codec non géré », before any reading (ready 0).
        phone(['error'], { error: 4, ready: 0, d: null });
        assert.ok(!events.includes('error'), 'the player sees no error');
        assert.equal(el.error, null);
        assert.equal(el._mode, 'html');
        assert.equal(el._html.src, 'http://asset.localhost/E%3A%5CMusique%5Ca.opus', 'the same address, in the page\'s element');
        assert.equal(el.paused, false, 'played on, as the player had asked');
        assert.equal(el.quality, null, 'nothing from the engine: the badge falls back on the catalogue');
        assert.equal(sent.length, 2, 'no stop: the engine has nothing');
        assert.equal(el.src, 'http://asset.localhost/E%3A%5CMusique%5Ca.opus');
        // A file the engine cannot open, the same way.
        el.src = 'http://asset.localhost/E%3A%5CMusique%5Cb.flac';
        el.load();
        assert.deepEqual(sent.at(-1), ['load', { src: 'http://asset.localhost/E%3A%5CMusique%5Cb.flac' }], 'the next source goes to the engine');
        assert.equal(el._mode, 'native');
        assert.equal(el._html.src, '', 'the page\'s element let go of the old one');
        phone(['error'], { error: 3, ready: 0, d: null });
        assert.equal(el._mode, 'html');
        assert.ok(!events.includes('error'));
        // A stream lost while playing is an error, as before: the engine had read it.
        el.src = 'https://nas.example/c.flac';
        el.load();
        await el.play();
        phone(['loadedmetadata', 'canplay']);
        phone(['error'], { error: 3, ready: 0, d: null });
        assert.equal(el._mode, 'native');
        assert.equal(el.error.code, 3);
        assert.ok(events.includes('error'));
        // A network error too, and a source wanting headers (the page cannot send them).
        el.src = 'https://nas.example/d.flac';
        phone(['error'], { error: 2, ready: 0, d: null });
        assert.equal(el._mode, 'native');
        assert.equal(el.error.code, 2);
        el.setNextHeaders({ Authorization: 'OAuth x' });
        el.src = 'https://api.soundcloud.example/e';
        assert.deepEqual(sent.at(-1), ['load', { src: 'https://api.soundcloud.example/e', headers: { Authorization: 'OAuth x' } }]);
        phone(['error'], { error: 4, ready: 0, d: null });
        assert.equal(el._mode, 'native');
        assert.equal(el.error.code, 4);
    });

    await test('native audio: a blob: clock plays in a real element, the phone stops', async () => {
        const { el, sent, events } = make();
        el.src = 'https://nas.example/a.mp3';
        el.src = 'blob:tauri.localhost/clock';
        assert.deepEqual(sent.at(-1), ['stop', null]);
        await el.play();
        assert.equal(el.paused, false);
        assert.equal(el._html.src, 'blob:tauri.localhost/clock');
        assert.ok(events.includes('play'));
        el.src = 'https://nas.example/b.mp3';
        assert.equal(el._html.paused, true);
        assert.deepEqual(sent.at(-1), ['load', { src: 'https://nas.example/b.mp3' }]);
    });

    await test('native audio: only the player gets it, stream-element.js works on top', async () => {
        const sent = [];
        class Real { constructor() { this.real = true; } }
        window.Audio = Real;
        let first, second;
        withNativeAudio((c, a) => sent.push([c, a]), () => { first = new window.Audio(); second = new window.Audio(); });
        assert.ok(first instanceof NativeAudioElement);
        assert.ok(second.real);
        assert.equal(window.Audio, Real);
        attachStreamElement(first, { resolve: async () => ({ url: 'https://sndcdn.example/playlist.m3u8', hls: true }), nativeHls: () => true, probeNative: async () => true });
        first.src = 'kaona-stream:sc:1';
        first.load();
        await first.play();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(first.getAttribute('src'), 'kaona-stream:sc:1');
        assert.deepEqual(sent.filter(([c]) => c === 'load').at(-1), ['load', { src: 'https://sndcdn.example/playlist.m3u8' }]);
        assert.deepEqual(sent.at(-1), ['play', undefined]);
    });

    await test('native audio: the engine says what it plays (quality), once per change', async () => {
        const { el, phone } = make();
        const seen = [];
        el.addEventListener('quality', (e) => seen.push(e.detail));
        assert.equal(el.quality, null);
        el.src = 'https://nas.example/Audio/s1/stream?static=true';
        assert.equal(seen.length, 0, 'nothing known, nothing changed');
        const q = { codec: 'FLAC', sampleRate: 96000, bitDepth: 24, channels: 2, kbps: 2304, lossless: true, out: { sampleRate: 96000, bitDepth: 24, exclusive: true, device: 'AIR 192|4' } };
        phone(['loadedmetadata', 'durationchange'], { quality: q });
        assert.deepEqual(el.quality, q);
        assert.equal(seen.length, 1);
        phone(['timeupdate'], { quality: JSON.parse(JSON.stringify(q)) });
        phone(['timeupdate']);
        assert.equal(seen.length, 1, 'the same quality again is no change');
        phone(['timeupdate'], { quality: { ...q, out: { ...q.out, exclusive: false, sampleRate: 48000 } } });
        assert.equal(seen.length, 2);
        assert.equal(el.quality.out.exclusive, false);
        // Another source: unknown until the engine speaks.
        el.src = 'https://nas.example/Audio/s2/stream?static=true';
        assert.equal(el.quality, null);
        assert.equal(seen.length, 3);
        assert.equal(seen.at(-1), null);
        // An older source's quality is not this one's.
        window.__kaonaAudio({ src: 'https://nas.example/Audio/s1/stream?static=true', t: 1, d: 9, types: ['timeupdate'], quality: q });
        assert.equal(el.quality, null);
    });

    await test('native audio: an engine without HLS (Windows) leaves it to hls.js in the page\'s element', async () => {
        const sent = [];
        window.Audio = FakeReal;
        let el;
        withNativeAudio((c, a) => sent.push([c, a]), () => { el = new window.Audio(); }, { hls: false });
        assert.ok(el instanceof NativeAudioElement);
        assert.equal(el.nativeHls, false);
        assert.equal(el.canPlayType('application/vnd.apple.mpegurl'), '');
        let attached = null;
        let destroyed = 0;
        class FakeHls {
            static isSupported() { return true; }
            static Events = { ERROR: 'hlsError' };
            on() {}
            loadSource(u) { this.url = u; }
            attachMedia(m) { attached = m; m.src = 'blob:tauri.localhost/mse'; }
            destroy() { destroyed++; }
        }
        const api = attachStreamElement(el, {
            resolve: async () => ({ url: 'https://sndcdn.example/playlist.m3u8', hls: true }),
            loadHls: async () => FakeHls,
            // What main.js gives a native element: the element's own word wins.
            nativeHls: () => true,
            probeNative: async () => true,
        });
        const events = [];
        el.addEventListener('playing', () => events.push('playing'));
        el.src = 'kaona-stream:sc:1';
        el.load();
        await el.play();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(api.usingHls, true);
        assert.equal(sent.filter(([c]) => c === 'load').length, 0, 'the engine never gets the HLS');
        assert.ok(attached && attached !== el && attached === el._html, 'hls.js feeds the real element');
        assert.equal(el.getAttribute('src'), 'kaona-stream:sc:1');
        // The real element's events are the player's.
        attached.dispatchEvent(new Event('playing'));
        assert.deepEqual(events, ['playing']);
        assert.equal(el.paused, false);
        // The next song, a file: back to the engine.
        el.src = 'https://nas.example/Audio/s1/stream?static=true';
        assert.equal(destroyed, 1);
        assert.deepEqual(sent.filter(([c]) => c === 'load').at(-1), ['load', { src: 'https://nas.example/Audio/s1/stream?static=true' }]);
        assert.equal(api.usingHls, false);
    });

    await test("native audio: Windows' engine goes on to the preloaded song, the player's own load of it is adopted", async () => {
        const { el, sent, events } = make();
        const a = 'https://nas.example/Audio/a/stream?static=true';
        const b = 'https://nas.example/Audio/b/stream?static=true';
        const engine = (src, types, extra = {}) => window.__kaonaAudio({ src, t: 0, d: 200, ready: 4, ended: false, types, ...extra });
        el.src = a;
        await el.play();
        engine(a, ['loadedmetadata', 'durationchange']);
        engine(a, ['canplay']);
        engine(a, ['play', 'playing'], { t: 0.1 });
        // The player, at the end, loads the next song and plays it (music-player.js).
        el.addEventListener('ended', () => { el.src = b; el.play(); }, { once: true });
        const from = sent.length;
        const mark = events.length;
        // The engine's words at a gapless end: the old song ends, the next plays already.
        engine(a, ['timeupdate', 'pause', 'ended'], { t: 200, ended: true });
        engine(b, ['loadstart']);
        engine(b, ['loadedmetadata', 'durationchange']);
        engine(b, ['canplay']);
        engine(b, ['play', 'playing'], { t: 0.01 });
        // Its answer to the player's load of b, where b is.
        engine(b, ['loadstart'], { t: 1.3 });
        engine(b, ['loadedmetadata', 'durationchange'], { t: 1.3 });
        engine(b, ['canplay'], { t: 1.3 });
        engine(b, ['play', 'playing'], { t: 1.3 });
        assert.deepEqual(sent.slice(from), [['load', { src: b }], ['play', null]], 'a load, no stop that would end b');
        const after = events.slice(mark);
        assert.deepEqual(after.slice(0, 3), ['timeupdate', 'pause', 'ended'], 'a ends as before');
        assert.equal(after.slice(3).filter((e) => e === 'pause' || e === 'ended').length, 0, 'no pause for b');
        assert.equal(el.src, b);
        assert.equal(el.paused, false);
        assert.equal(el.ended, false);
        assert.ok(el.currentTime >= 1.3, 'b where the engine is, not at 0: ' + el.currentTime);
    });
}
