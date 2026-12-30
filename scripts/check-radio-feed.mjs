// A live radio fed to the element piece by piece (src/hosts/radio-feed.js), its addresses (live-radios.js) and its
// place in the player's element (stream-element.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { feedType, openRadio, feedRadio } from '../src/hosts/radio-feed.js';
import { attachStreamElement } from '../src/hosts/stream-element.js';
import { STATIONS, customStation, feedUrls, feedWay, stationTrack } from '../src/app/live-radios.js';

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(ok, ms = 2000) { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('too long'); await tick(); } }

class FakeBuffer extends EventTarget {
    constructor() { super(); this.at = 0; this.from = 0; this.pieces = []; }
    get buffered() { const { from, at } = this; return { length: at > from ? 1 : 0, start: () => from, end: () => at }; }
    appendBuffer(b) { setTimeout(() => { this.pieces.push(b); this.at += b.length; this.dispatchEvent(new Event('updateend')); }, 0); }
    remove(a, b) { setTimeout(() => { this.from = b; this.dispatchEvent(new Event('updateend')); }, 0); }
}
function fakeSource() {
    const made = [];
    class MS extends EventTarget {
        static isTypeSupported(x) { return x === 'audio/mpeg' || x === 'audio/aac'; }
        constructor() { super(); made.push(this); }
        addSourceBuffer(type) { this.type = type; this.buffer = new FakeBuffer(); return this.buffer; }
    }
    return { MS, made };
}
class FakeMedia extends EventTarget {
    constructor() { super(); this.currentTime = 0; this.paused = false; }
}
/** Servers by address: a list of pieces then the end, `hold` to stay open, or an error. */
function servers(table) {
    const calls = [];
    const fetchImpl = async (url, { signal }) => {
        calls.push(url);
        const s = table[url];
        if (!s) throw new TypeError('Failed to fetch');
        const left = [...(typeof s.pieces === 'function' ? s.pieces() : s.pieces || [])];
        return {
            ok: (s.status || 200) < 400, body: { getReader: () => ({ read: () => (left.length ? Promise.resolve({ done: false, value: left.shift() })
                : s.hold ? new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted')))) : Promise.resolve({ done: true })) }) },
            headers: { get: () => s.type || 'audio/mpeg' },
        };
    };
    return { calls, fetchImpl };
}
const sec = (n) => new Uint8Array(n); // a byte is a second in FakeBuffer
const plug = (media, made) => ({ makeUrl: () => 'blob:radio', dropUrl: () => {}, setSrc: (u) => { media.src = u; setTimeout(() => made[made.length - 1].dispatchEvent(new Event('sourceopen')), 0); } });

export async function radioFeedTests(test) {
    await test('radio fed: the kinds of sound the page can feed', () => {
        for (const x of ['audio/mpeg', 'audio/mpeg, audio/mpeg', 'Audio/MP3; charset=x']) assert.equal(feedType(x), 'audio/mpeg', x);
        for (const x of ['audio/aac', 'audio/aacp']) assert.equal(feedType(x), 'audio/aac', x);
        for (const x of ['application/ogg', 'text/html', '', null]) assert.equal(feedType(x), '', String(x));
    });

    await test('radio fed: each address in turn, the first that can be fed', async () => {
        const net = servers({ b: { type: 'text/html', hold: true }, c: { status: 502 }, d: { type: 'audio/aacp', hold: true } });
        const got = await openRadio(['a', 'b', 'c', 'd', 'e'], { fetchImpl: net.fetchImpl });
        assert.equal(got.type, 'audio/aac');
        assert.deepEqual(net.calls, ['a', 'b', 'c', 'd']);
        assert.equal(await openRadio(['a', 'b'], { fetchImpl: net.fetchImpl }), null);
    });

    await test('radio fed: heard from the first bytes, what was heard is let go', async () => {
        const { MS, made } = fakeSource();
        const media = new FakeMedia();
        const net = servers({ a: { pieces: [sec(30), sec(10)], hold: true } });
        const feed = await feedRadio(media, ['a'], { MS, fetchImpl: net.fetchImpl, ...plug(media, made) });
        await until(() => made[0].buffer && made[0].buffer.at === 40);
        assert.equal(media.src, 'blob:radio');
        assert.equal(made[0].duration, Infinity);
        assert.equal(made[0].buffer.mode, 'sequence');
        feed.destroy();

        const long = servers({ a: { pieces: () => Array.from({ length: 40 }, () => sec(10)), hold: true } });
        const other = fakeSource();
        const heard = new FakeMedia();
        const timer = setInterval(() => { const b = other.made[0] && other.made[0].buffer; if (b) heard.currentTime = b.at; }, 1);
        const second = await feedRadio(heard, ['a'], { MS: other.MS, fetchImpl: long.fetchImpl, ...plug(heard, other.made) });
        await until(() => other.made[0].buffer && other.made[0].buffer.at === 400);
        clearInterval(timer);
        assert.ok(other.made[0].buffer.from >= 300, 'kept: ' + (400 - other.made[0].buffer.from) + ' s');
        second.destroy();
    });

    await test('radio fed: a stream cut is opened again; one that no longer answers says so once', async () => {
        const { MS, made } = fakeSource();
        const media = new FakeMedia();
        let left = 3;
        const net = servers({ a: { pieces: () => (left-- > 0 ? [sec(2)] : []) } });
        const errors = [];
        await feedRadio(media, ['a'], { MS, fetchImpl: net.fetchImpl, retryMs: 1, onFail: (e) => errors.push(e.message), ...plug(media, made) });
        await until(() => errors.length);
        assert.equal(made[0].buffer.at, 6, 'three openings, one after the other');
        await tick(30);
        assert.equal(errors.length, 1);
    });

    await test('radio fed: stopped, nothing more is asked nor said', async () => {
        const { MS, made } = fakeSource();
        const media = new FakeMedia();
        const net = servers({ a: { pieces: [sec(2)] } });
        const errors = [];
        const feed = await feedRadio(media, ['a'], { MS, fetchImpl: net.fetchImpl, retryMs: 20, onFail: (e) => errors.push(e), ...plug(media, made) });
        await until(() => made[0].buffer && made[0].buffer.at === 2);
        feed.destroy();
        const n = net.calls.length;
        await tick(80);
        assert.equal(net.calls.length, n);
        assert.deepEqual(errors, []);
    });

    await test('radio fed: in the player’s element, else the address itself', async () => {
        const make = () => {
            class Media extends EventTarget {
                constructor() { super(); this._src = ''; this.plays = 0; }
                get src() { return this._src; }
                set src(v) { this._src = String(v); }
                getAttribute(k) { return k === 'src' ? this._src : null; }
                removeAttribute() { this._src = ''; }
                load() {} pause() {} canPlayType() { return ''; }
                async play() { this.plays++; }
            }
            return new Media();
        };
        const answer = async () => ({ url: 'https://radio.example/mp3', hls: false, feed: ['x'] });
        const a = make();
        let ended = 0;
        const api = attachStreamElement(a, { resolve: answer, feed: async (m, urls, o) => { assert.deepEqual(urls, ['x']); o.setSrc('blob:radio'); return { destroy: () => { ended++; } }; } });
        a.src = 'kaona-stream:radio:x';
        a.play();
        await until(() => a.plays === 1);
        assert.equal(a._src, 'blob:radio');
        assert.equal(api.usingHls, true, 'no crossfade, no reload over it');
        a.src = 'https://music.example/song.mp3';
        assert.equal(ended, 1);
        assert.equal(a._src, 'https://music.example/song.mp3');

        const b = make();
        attachStreamElement(b, { resolve: answer, feed: async () => null });
        b.src = 'kaona-stream:radio:x';
        b.play();
        await until(() => b.plays === 1);
        assert.equal(b._src, 'https://radio.example/mp3');
    });

    await test('radio fed: the Windows app only, and each station’s addresses', () => {
        const MS = class {};
        assert.equal(feedWay({ kind: 'tauri', os: 'windows', mobile: false }, MS), true);
        for (const p of [null, { kind: 'web', os: 'windows' }, { kind: 'tauri', os: 'macos' }, { kind: 'tauri', os: 'linux' }, { kind: 'tauri', os: 'ios', mobile: true }, { kind: 'tauri', os: 'windows', nativeAudio: true }]) assert.equal(feedWay(p, MS), false);
        assert.equal(feedWay({ kind: 'tauri', os: 'windows' }, undefined), false);
        const relay = 'http://127.0.0.1:5000/tok';
        const by = (id) => STATIONS.find((s) => s.id === id);
        const r = (u) => relay + '/r?u=' + encodeURIComponent(u);
        assert.deepEqual(feedUrls(by('nts1'), relay), [by('nts1').direct, by('nts1').url, r(by('nts1').url)]);
        assert.deepEqual(feedUrls(by('nova'), relay), [relay + '/a?u=' + encodeURIComponent(by('nova').url), by('nova').url]);
        assert.deepEqual(feedUrls(by('wfmu')), [by('wfmu').url]);
        const soma = customStation({ name: 'La mienne', url: 'https://ice6.somafm.com/lush-128-mp3' });
        assert.deepEqual(feedUrls(soma, relay), [soma.url], 'never sent on by the relay');
        for (const s of STATIONS.filter((x) => /ntslive/.test(x.url))) assert.match(s.direct || '', /^https:/, s.id);
        assert.equal(stationTrack(by('wfmu'), { feed: true }).streamUrl, 'kaona-stream:radio:wfmu');
        assert.equal(stationTrack({ ...by('wfmu'), retired: true }, { feed: true }).streamUrl, '');
    });
}
