// « Stretched » without a browser: the facade the player sees while the
// stretch engine plays (src/hosts/stretch-element.js), on a stand-in element
// with stream-element.js on top, and fetchWhole (src/app/fetch-whole.js)
// against the answers of a plain server, the app's relay and Tauri's asset
// protocol. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createStretchFacade } from '../src/hosts/stretch-element.js';
import { attachStreamElement } from '../src/hosts/stream-element.js';
import { fetchWhole, TOO_BIG } from '../src/app/fetch-whole.js';

// Node's EventTarget runs listeners in the order they were added; at the
// target, the DOM runs the capture ones first. The stand-in does as the DOM.
class DomTarget extends EventTarget {
    #l = [];
    addEventListener(type, fn, opts) {
        const capture = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
        if (this.#l.some((l) => l.type === type && l.fn === fn && l.capture === capture)) return;
        this.#l.push({ type, fn, capture, once: !!(opts && opts.once) });
    }
    removeEventListener(type, fn, opts) {
        const capture = typeof opts === 'boolean' ? opts : !!(opts && opts.capture);
        this.#l = this.#l.filter((l) => !(l.type === type && l.fn === fn && l.capture === capture));
    }
    listenerCount(type, capture) { return this.#l.filter((l) => l.type === type && l.capture === capture).length; }
    dispatchEvent(e) {
        let stop = false;
        e.stopImmediatePropagation = () => { stop = true; };
        const mine = this.#l.filter((l) => l.type === e.type);
        for (const l of [...mine.filter((l) => l.capture), ...mine.filter((l) => !l.capture)]) {
            if (stop) break;
            if (l.once) this.removeEventListener(l.type, l.fn, l.capture);
            l.fn.call(this, e);
        }
        return !e.defaultPrevented;
    }
}

// A media element as the page has one: its state behind prototype accessors.
class FakeAudio extends DomTarget {
    constructor() {
        super();
        this.log = [];
        this._src = '';
        this._t = 0;
        this._paused = true;
        this._ready = 0;
        this._d = NaN;
        this._attrs = new Map();
        this.volume = 1;
    }
}
Object.defineProperties(FakeAudio.prototype, {
    src: { configurable: true, enumerable: true, get() { return this._src; }, set(v) { this._src = String(v); this._attrs.set('src', this._src); } },
    currentTime: { configurable: true, enumerable: true, get() { return this._t; }, set(v) { this._t = +v; this.log.push(['native seek', +v]); } },
    duration: { configurable: true, enumerable: true, get() { return this._d; } },
    paused: { configurable: true, enumerable: true, get() { return this._paused; } },
    readyState: { configurable: true, enumerable: true, get() { return this._ready; } },
});
Object.assign(FakeAudio.prototype, {
    load() { this.log.push(['native load', !!this.__kaonaStretched, this._src]); },
    play() { this._paused = false; this.log.push(['native play']); return Promise.resolve(); },
    pause() { this._paused = true; this.log.push(['native pause']); },
    getAttribute(name) { return this._attrs.has(name) ? this._attrs.get(name) : null; },
    removeAttribute(name) { this._attrs.delete(name); if (name === 'src') this._src = ''; this.log.push(['native removeAttribute', name, !!this.__kaonaStretched]); },
});

// The events the player listens to (music-player.js), registered before the
// facade exists, as in the app.
const PLAYER_EVENTS = ['loadedmetadata', 'playing', 'play', 'pause', 'waiting', 'canplay', 'durationchange', 'ended', 'error'];

function setup() {
    const audio = new FakeAudio();
    attachStreamElement(audio, { resolve: async () => ({ url: 'https://nas.example/real.mp3' }) });
    const heard = [];
    for (const n of PLAYER_EVENTS) audio.addEventListener(n, () => heard.push(n));
    const other = [];
    audio.addEventListener('timeupdate', () => other.push('timeupdate'));
    audio.src = 'https://nas.example/1.flac';
    audio.load();
    audio._ready = 4;
    audio._d = 200;
    audio._t = 30;
    const tr = { t: 60, d: 400, paused: true, loading: false, calls: [] };
    const t = {
        time: () => tr.t,
        duration: () => tr.d,
        paused: () => tr.paused,
        loading: () => tr.loading,
        play: () => { tr.calls.push('play'); tr.paused = false; },
        pause: () => { tr.calls.push('pause'); tr.paused = true; },
        seek: (s) => { tr.calls.push(['seek', s]); tr.t = s; },
    };
    const released = [];
    const facade = createStretchFacade(audio, t, { onRelease: (why) => released.push(why) });
    audio.log.length = 0;
    return { audio, heard, other, tr, facade, released };
}

const OWN = ['src', 'getAttribute', 'removeAttribute', 'load', 'play', 'pause', 'currentTime', 'duration', 'paused', 'readyState'];
const ownOf = (o) => Object.fromEntries(OWN.map((k) => [k, Object.getOwnPropertyDescriptor(o, k)]));

// A file as bytes, and servers that answer ranges of it the way each one does.
const bytesOf = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + 7) & 255; return b; };
const MiB = 1024 * 1024;
function server(file, { mode, cap = Infinity, exposeRange = false, exposeLength = true } = {}) {
    const asked = [];
    const fetchImpl = async (url, init = {}) => {
        const range = init.headers && init.headers.Range;
        asked.push(range || null);
        if (mode === 'error') return new Response('non', { status: 404 });
        const m = /^bytes=(\d+)-$/.exec(range || '');
        if (mode === 'plain' || !m) {
            const headers = exposeLength ? { 'Content-Length': String(file.length) } : {};
            return new Response(file.slice(), { status: 200, headers });
        }
        const start = +m[1];
        if (start >= file.length) {
            if (mode === 'empty') return new Response(new Uint8Array(0), { status: 206 });
            return new Response(null, { status: 416 });
        }
        const end = Math.min(file.length, start + cap);
        const headers = exposeRange ? { 'Content-Range': `bytes ${start}-${end - 1}/${file.length}` } : {};
        return new Response(file.slice(start, end), { status: 206, headers });
    };
    return { fetchImpl, asked };
}
const same = (buf, file) => {
    assert.ok(buf instanceof ArrayBuffer);
    assert.equal(buf.byteLength, file.length);
    assert.ok(Buffer.from(buf).equals(Buffer.from(file)), 'same bytes');
};

export async function stretchElementTests(test) {
    await test('stretch facade: engaged, the player reads and drives the transport', async () => {
        const { audio, tr, facade } = setup();
        assert.equal(facade.engaged, false);
        assert.equal(audio.currentTime, 30, 'the real element before engage');
        facade.engage();
        assert.equal(facade.engaged, true);
        assert.equal(audio.__kaonaStretched, true);
        // What the player reads: time(), state(), seek's clamp and readyState test.
        assert.equal(audio.currentTime, 60);
        assert.equal(audio.duration, 400);
        assert.equal(audio.paused, true);
        assert.equal(audio.readyState, 4);
        tr.loading = true;
        assert.equal(audio.readyState, 2, 'decoding: not enough data, seeks still allowed');
        tr.loading = false;
        audio.currentTime = 120;
        audio.currentTime = NaN; // a real element refuses it, the transport never sees it
        assert.deepEqual(tr.calls, [['seek', 120]]);
        assert.equal(audio.currentTime, 120);
        audio.volume = 0; // the player sets volume before play(): untouched, still 0
        const p = audio.play();
        assert.ok(p && typeof p.then === 'function', 'play() gives a promise');
        await p;
        assert.equal(audio.paused, false);
        audio.pause();
        assert.equal(audio.paused, true);
        assert.deepEqual(tr.calls, [['seek', 120], 'play', 'pause']);
        assert.equal(audio.volume, 0);
        assert.deepEqual(audio.log, [], 'the real element is left alone');
        assert.equal(audio.getAttribute('src'), 'https://nas.example/1.flac', 'src stays the player\'s');
        facade.disengage();
    });

    await test('stretch facade: the real element\'s events are hidden while engaged, fire() passes', () => {
        const { audio, heard, other, facade } = setup();
        audio.dispatchEvent(new Event('pause'));
        assert.deepEqual(heard, ['pause'], 'not engaged: everything passes');
        heard.length = 0;
        facade.engage();
        for (const n of ['pause', 'play', 'playing', 'waiting', 'canplay', 'durationchange', 'loadedmetadata', 'ended', 'error', 'timeupdate', 'emptied', 'seeking', 'seeked']) audio.dispatchEvent(new Event(n));
        assert.deepEqual(heard, [], 'the real element\'s story is not the player\'s');
        assert.deepEqual(other, [], 'nor anyone else\'s');
        facade.fire('play');
        facade.fire('playing');
        facade.fire('timeupdate');
        facade.fire('ended');
        assert.deepEqual(heard, ['play', 'playing', 'ended']);
        assert.deepEqual(other, ['timeupdate']);
        facade.disengage();
        heard.length = 0;
        audio.dispatchEvent(new Event('pause'));
        assert.deepEqual(heard, ['pause'], 'given back: the real events pass again');
        // One guard per element, however many facades.
        createStretchFacade(audio, {});
        assert.equal(audio.listenerCount('pause', true), 1);
    });

    await test('stretch facade: a track change gives the element back before it loads', () => {
        const { audio, facade, released, tr } = setup();
        facade.engage();
        // charger(): src = next, then load().
        audio.src = 'https://nas.example/2.flac';
        assert.equal(facade.engaged, true, 'setting src alone keeps it');
        audio.load();
        assert.equal(facade.engaged, false);
        assert.deepEqual(released, ['load']);
        assert.deepEqual(audio.log, [['native load', false, 'https://nas.example/2.flac']], 'the real element loads, given back');
        assert.equal(audio.currentTime, 30, 'the real element again');
        assert.equal(audio.__kaonaStretched, undefined);
        // An unknown track: removeAttribute('src') then load().
        facade.engage();
        audio.log.length = 0;
        audio.removeAttribute('title');
        assert.equal(facade.engaged, true, 'another attribute keeps it');
        audio.removeAttribute('src');
        assert.equal(facade.engaged, false);
        assert.deepEqual(released, ['load', 'removeAttribute']);
        audio.load();
        assert.deepEqual(released, ['load', 'removeAttribute'], 'released once');
        assert.deepEqual(audio.log, [['native removeAttribute', 'title', true], ['native removeAttribute', 'src', false], ['native load', false, '']]);
        assert.deepEqual(tr.calls, [], 'the transport is never driven by a track change');
    });

    await test('stretch facade: disengage puts back exactly what was there, twice is harmless', async () => {
        const { audio, facade, tr } = setup();
        const before = ownOf(audio);
        assert.equal(typeof before.play.value, 'function', 'stream-element\'s own play');
        assert.equal(before.currentTime, undefined);
        facade.engage();
        facade.engage();
        assert.notEqual(Object.getOwnPropertyDescriptor(audio, 'play').value, before.play.value);
        assert.equal(facade.disengage(), true);
        assert.equal(facade.disengage(), false);
        assert.deepEqual(ownOf(audio), before);
        assert.equal(Object.hasOwn(audio, 'currentTime'), false);
        assert.equal('__kaonaStretched' in audio, false);
        await audio.play();
        assert.deepEqual(audio.log, [['native play']], 'play() is the element\'s again');
        // Engaged again later, then a second facade on the same element.
        facade.engage();
        assert.equal(audio.currentTime, tr.t);
        const t2 = { time: () => 7, duration: () => 9, paused: () => false, loading: () => false, play() {}, pause() {}, seek() {} };
        const other = createStretchFacade(audio, t2);
        other.engage();
        assert.equal(facade.engaged, false, 'one facade at a time');
        assert.equal(audio.currentTime, 7);
        other.disengage();
        assert.deepEqual(ownOf(audio), before, 'still exactly the original');
        // A transport that throws on play: the promise rejects, as play() would.
        const t3 = { ...t2, paused: () => true, play() { throw new Error('pas encore décodé'); } };
        const f3 = createStretchFacade(audio, t3);
        f3.engage();
        await assert.rejects(audio.play(), /pas encore décodé/);
        f3.disengage();
        assert.deepEqual(ownOf(audio), before);
    });

    await test('fetchWhole: a plain server gives the whole file at once', async () => {
        const file = bytesOf(3 * MiB + 5);
        const { fetchImpl, asked } = server(file, { mode: 'plain' });
        same(await fetchWhole('https://x.test/a.flac', { fetchImpl }), file);
        assert.deepEqual(asked, ['bytes=0-']);
    });

    await test('fetchWhole: the relay, 2 MiB at a time, no readable Content-Range, 416 past the end', async () => {
        const file = bytesOf(5 * MiB + 123);
        const { fetchImpl, asked } = server(file, { mode: 'relay', cap: 2 * MiB });
        same(await fetchWhole('http://kaonaproxy.localhost/?u=x', { fetchImpl }), file);
        assert.deepEqual(asked, ['bytes=0-', `bytes=${2 * MiB}-`, `bytes=${4 * MiB}-`, `bytes=${5 * MiB + 123}-`]);
        // A file of exactly two answers.
        const even = bytesOf(4 * MiB);
        const s2 = server(even, { mode: 'relay', cap: 2 * MiB });
        same(await fetchWhole('http://kaonaproxy.localhost/?u=y', { fetchImpl: s2.fetchImpl }), even);
        assert.equal(s2.asked.length, 3);
        // A server answering an empty 206 past the end instead of a 416.
        const s3 = server(even, { mode: 'empty', cap: 3 * MiB });
        same(await fetchWhole('https://x.test/b', { fetchImpl: s3.fetchImpl }), even);
        assert.equal(s3.asked.length, 3);
    });

    await test('fetchWhole: the asset protocol, 1000 KiB per range, stops at the readable total', async () => {
        const file = bytesOf(2.5 * MiB);
        const { fetchImpl, asked } = server(file, { mode: 'asset', cap: 1000 * 1024, exposeRange: true });
        same(await fetchWhole('http://asset.localhost/E%3A%5Ca.m4a', { fetchImpl }), file);
        assert.equal(asked.length, 3, 'no request past the end');
        // A server that stops honouring ranges halfway: its 200 is the whole file.
        let n = 0;
        const flaky = async (url, init) => {
            n++;
            if (n === 1) return new Response(file.slice(0, 1000), { status: 206 });
            return new Response(file.slice(), { status: 200 });
        };
        same(await fetchWhole('https://x.test/c', { fetchImpl: flaky }), file);
    });

    await test('fetchWhole: too heavy, HTTP errors, aborted', async () => {
        const file = bytesOf(5 * MiB);
        const relay = server(file, { mode: 'relay', cap: 2 * MiB });
        await assert.rejects(fetchWhole('u', { fetchImpl: relay.fetchImpl, maxBytes: 3 * MiB }), { message: TOO_BIG });
        assert.equal(TOO_BIG, 'Fichier trop lourd pour l’étirement.');
        const plain = server(file, { mode: 'plain' });
        await assert.rejects(fetchWhole('u', { fetchImpl: plain.fetchImpl, maxBytes: MiB }), { message: TOO_BIG }, 'Content-Length says it first');
        const hidden = server(file, { mode: 'plain', exposeLength: false });
        await assert.rejects(fetchWhole('u', { fetchImpl: hidden.fetchImpl, maxBytes: MiB }), { message: TOO_BIG }, 'cut off as it streams');
        const asset = server(file, { mode: 'asset', cap: 1000 * 1024, exposeRange: true });
        await assert.rejects(fetchWhole('u', { fetchImpl: asset.fetchImpl, maxBytes: MiB }), { message: TOO_BIG });
        assert.equal(asset.asked.length, 1, 'the readable total says it at once');
        const gone = server(file, { mode: 'error' });
        await assert.rejects(fetchWhole('u', { fetchImpl: gone.fetchImpl }), (e) => e.status === 404 && /HTTP 404/.test(e.message));
        const ac = new AbortController();
        ac.abort();
        await assert.rejects(fetchWhole('u', { fetchImpl: relay.fetchImpl, signal: ac.signal }), { name: 'AbortError' });
    });
}
