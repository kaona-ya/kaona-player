// The desktop's hall and « Stretched » without a sound card: the impulse
// (the same on every launch, peak at 0.9), the reverb's wires and levels on a
// fake graph (audio-output.js's graph()), PaulStretch's output (length,
// bounds, a fixed seed giving a fixed sound) and the worker's protocol
// (start, more, stop, the end of the song, errors). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { impulse, createReverb } from '../src/app/reverb.js';
import { windowFor, fft, createPaulstretch, render, W_MIN, W_MAX } from '../src/app/paulstretch-core.js';
import { createStretchServer } from '../src/app/paulstretch-worker.js';

// ----- A Web Audio graph that only remembers --------------------------------

function fakeParam(value, schedule) {
    if (!schedule) return { value };
    return {
        value,
        target: value,
        calls: [],
        cancelScheduledValues(t) { this.calls.push(['cancel', t]); },
        setTargetAtTime(v, t, tau) { this.target = v; this.calls.push(['target', v, t, tau]); },
    };
}

function fakeGraph({ schedule = true, sampleRate = 48000 } = {}) {
    const edges = [];      // [from, to]
    const made = { gain: 0, biquad: 0, convolver: 0, buffer: 0 };
    const node = (kind, extra = {}) => {
        const n = Object.assign({
            kind,
            connect(to) { edges.push([n, to]); return to; },
            disconnect(to) {
                for (let i = edges.length - 1; i >= 0; i--) {
                    if (edges[i][0] === n && (to === undefined || edges[i][1] === to)) edges.splice(i, 1);
                }
            },
        }, extra);
        return n;
    };
    const ctx = {
        sampleRate,
        currentTime: 1.5,
        createGain() { made.gain++; return node('gain', { gain: fakeParam(1, schedule) }); },
        createBiquadFilter() {
            made.biquad++;
            return node('biquad', { type: 'lowpass', frequency: fakeParam(350, schedule), Q: fakeParam(1, schedule) });
        },
        createConvolver() { made.convolver++; return node('convolver', { normalize: false, buffer: null }); },
        createBuffer(channels, length, rate) {
            made.buffer++;
            const data = Array.from({ length: channels }, () => new Float32Array(length));
            return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (k) => data[k] };
        },
    };
    const g = {
        ctx,
        input: node('input', { gain: fakeParam(1, schedule) }),
        element: node('element', { gain: fakeParam(1, schedule) }),
        bus: node('preamp', { gain: fakeParam(1, schedule) }),
        tail: node('tail', { gain: fakeParam(1, schedule) }),
        end: node('meter'),
    };
    const linked = (a, b) => edges.filter(([x, y]) => x === a && y === b).length;
    const from = (a) => edges.filter(([x]) => x === a).map(([, y]) => y);
    return { g, ctx, edges, made, linked, from };
}

function fakeTimers() {
    const pending = new Map();
    let seq = 0;
    return {
        later: (fn, ms) => { const id = ++seq; pending.set(id, { fn, ms }); return id; },
        cancel: (id) => { pending.delete(id); },
        pending,
        run() { const all = [...pending.values()]; pending.clear(); for (const t of all) t.fn(); },
    };
}

const level = (p) => ('target' in p ? p.target : p.value);

// ----- Sound to stretch ------------------------------------------------------

function song(frames, sr = 44100) {
    const L = new Float32Array(frames), R = new Float32Array(frames);
    let x = 12345;
    for (let i = 0; i < frames; i++) {
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        const noise = ((x >>> 0) / 4294967296) * 2 - 1;
        // Loud on purpose (peaks at 1): what comes out must stay within [-1, 1].
        L[i] = Math.max(-1, Math.min(1, 0.7 * Math.sin((2 * Math.PI * 220 * i) / sr) + 0.3 * noise));
        R[i] = Math.max(-1, Math.min(1, 0.7 * Math.sin((2 * Math.PI * 330 * i) / sr) - 0.3 * noise));
    }
    return [L, R];
}

const bounded = (a) => a.every((v) => Number.isFinite(v) && Math.abs(v) <= 1);
const sameSamples = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function concat(parts) {
    const n = parts.reduce((s, p) => s + p.length, 0);
    const out = new Float32Array(n);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
}

// What a real postMessage does with a transfer list: the receiver gets the
// buffers, the sender's views are emptied (and a buffer listed twice throws).
function collector() {
    const got = [];
    const post = (m, transfer) => got.push(structuredClone(m, { transfer: transfer || [] }));
    return { got, post };
}

export async function stretchCoreTests(test) {
    await test('réverbération : impulsion déterministe, crête à 0,9', () => {
        const a = impulse(48000), b = impulse(48000);
        assert.equal(a.length, 2);
        assert.ok(a[0] instanceof Float32Array && a[1] instanceof Float32Array);
        assert.equal(a[0].length, 153600);                   // 3.2 s
        assert.equal(impulse(44100)[0].length, 141120);
        assert.equal(impulse(0)[0].length, 153600);          // no rate: 48 kHz
        assert.ok(sameSamples(a[0], b[0]) && sameSamples(a[1], b[1]));
        let peak = 0;
        for (const d of a) for (const v of d) { assert.ok(Number.isFinite(v)); peak = Math.max(peak, Math.abs(v)); }
        assert.ok(Math.abs(peak - 0.9) < 1e-6, `crête ${peak}`);
        // 18 ms of pre-delay, silent.
        assert.ok(a[0].subarray(0, 864).every((v) => v === 0));
        assert.notEqual(a[0][864 + 10], 0);
        assert.ok(!sameSamples(a[0], a[1]), 'deux canaux différents');
        // The hall of feat-uppwind-fx's speed-fx.js (and KaonaFx.swift), sample for sample.
        assert.equal(a[0][1000], Math.fround(-0.2643781900405884));
        assert.equal(a[1][5000], Math.fround(0.0352165512740612));
        assert.equal(a[0][20000], Math.fround(0.313785582780838));
    });

    await test('réverbération : branchée sur le bus, niveaux lissés', () => {
        const f = fakeGraph();
        const t = fakeTimers();
        const rv = createReverb(t);
        rv.apply(f.g, { on: true, wet: 0.35, direct: 0.85 });
        assert.equal(f.made.convolver, 1);
        const [inp] = f.from(f.g.bus);
        assert.equal(f.linked(f.g.bus, inp), 1);
        const [hp] = f.from(inp);
        assert.equal(hp.kind, 'biquad');
        assert.equal(hp.type, 'highpass');
        assert.equal(hp.frequency.value, 160);
        assert.equal(hp.Q.value, 0.7);
        const [conv] = f.from(hp);
        assert.equal(conv.kind, 'convolver');
        assert.equal(conv.normalize, true);
        assert.equal(conv.buffer.numberOfChannels, 2);
        assert.equal(conv.buffer.sampleRate, 48000);
        assert.ok(sameSamples(conv.buffer.getChannelData(1), impulse(48000)[1]));
        const [wet] = f.from(conv);
        assert.deepEqual(f.from(wet), [f.g.end]);
        assert.equal(wet.gain.value, 0, 'le hall part de 0');
        assert.equal(level(wet.gain), 0.35);
        assert.equal(level(f.g.tail.gain), 0.85);
        assert.deepEqual(f.g.tail.gain.calls.at(-1), ['target', 0.85, 1.5, 0.08]);
        // Again (another preset): nothing built twice, the bus wired once.
        rv.apply(f.g, { on: true, wet: 0.45, direct: 0.725 });
        assert.equal(f.made.convolver, 1);
        assert.equal(f.made.buffer, 1);
        assert.equal(f.linked(f.g.bus, inp), 1);
        assert.equal(level(wet.gain), 0.45);
        assert.equal(level(f.g.tail.gain), 0.725);
        assert.equal(t.pending.size, 0);
    });

    await test('réverbération : éteinte, le bus la lâche 1,2 s plus tard', () => {
        const f = fakeGraph();
        const t = fakeTimers();
        const rv = createReverb(t);
        rv.apply(f.g, { on: true, wet: 0.35, direct: 0.85 });
        const [inp] = f.from(f.g.bus);
        const wet = f.from(f.from(f.from(inp)[0])[0])[0];
        rv.apply(f.g, { on: false, wet: 0.35, direct: 0.85 });
        assert.equal(level(wet.gain), 0);
        assert.equal(level(f.g.tail.gain), 1);
        assert.equal(f.linked(f.g.bus, inp), 1, 'encore branchée pendant que le hall se tait');
        assert.deepEqual([...t.pending.values()].map((x) => x.ms), [1200]);
        t.run();
        assert.equal(f.linked(f.g.bus, inp), 0);
        // On, off and on again before the 1.2 s: still wired, once.
        rv.apply(f.g, { on: true, wet: 0.35, direct: 0.85 });
        assert.equal(f.linked(f.g.bus, inp), 1);
        rv.apply(f.g, { on: false });
        rv.apply(f.g, { on: true, wet: 0.35, direct: 0.85 });
        assert.equal(t.pending.size, 0);
        t.run();
        assert.equal(f.linked(f.g.bus, inp), 1);
        assert.equal(f.made.convolver, 1);
        // An off whose timer fires after an on (a timer that cannot be cancelled).
        const loose = { later: t.later, cancel: () => {} };
        const f2 = fakeGraph();
        const rv2 = createReverb(loose);
        rv2.apply(f2.g, { on: true, wet: 0.3, direct: 0.9 });
        rv2.apply(f2.g, { on: false });
        rv2.apply(f2.g, { on: true, wet: 0.3, direct: 0.9 });
        t.run();
        assert.equal(f2.linked(f2.g.bus, f2.from(f2.g.bus)[0]), 1);
    });

    await test('réverbération : sans graphe, sans planification, autre contexte, dispose', () => {
        const t = fakeTimers();
        const rv = createReverb(t);
        assert.doesNotThrow(() => rv.apply(null, { on: true, wet: 0.35, direct: 0.85 }));
        assert.doesNotThrow(() => rv.apply(undefined));
        assert.doesNotThrow(() => rv.dispose());
        // Off before any on: nothing built, the direct level at 1.
        const f0 = fakeGraph();
        f0.g.tail.gain.target = 0.5;
        createReverb(t).apply(f0.g, { on: false });
        assert.equal(f0.made.convolver, 0);
        assert.equal(level(f0.g.tail.gain), 1);
        // A context without setTargetAtTime: the value at once; nonsense levels fall back.
        const f1 = fakeGraph({ schedule: false });
        const rv1 = createReverb(t);
        rv1.apply(f1.g, { on: true, wet: 0.35, direct: 0.85 });
        assert.equal(f1.g.tail.gain.value, 0.85);
        const wet1 = f1.edges.find(([, to]) => to === f1.g.end)[0];
        assert.equal(wet1.gain.value, 0.35);
        rv1.apply(f1.g, { on: true, wet: NaN, direct: -2 });
        assert.equal(wet1.gain.value, 0);
        assert.equal(f1.g.tail.gain.value, 1);
        // The graph built again (another AudioContext): a new hall there, the old one let go.
        const a = fakeGraph(), b = fakeGraph();
        const rv2 = createReverb(t);
        rv2.apply(a.g, { on: true, wet: 0.35, direct: 0.85 });
        const oldInp = a.from(a.g.bus)[0];
        rv2.apply(b.g, { on: true, wet: 0.35, direct: 0.85 });
        assert.equal(a.linked(a.g.bus, oldInp), 0);
        assert.equal(a.edges.filter(([, to]) => to === a.g.end).length, 0);
        assert.equal(b.made.convolver, 1);
        assert.equal(b.from(b.g.bus).length, 1);
        assert.equal(level(b.g.tail.gain), 0.85);
        // dispose: unwired, the direct level back to 1, no timer left.
        rv2.apply(b.g, { on: false });
        assert.equal(t.pending.size, 1);
        rv2.dispose();
        assert.equal(t.pending.size, 0);
        assert.equal(b.from(b.g.bus).length, 0);
        assert.equal(b.edges.filter(([, to]) => to === b.g.end).length, 0);
        assert.equal(level(b.g.tail.gain), 1);
        // A failing context (no convolver): no hall, the direct level left at 1.
        const bad = fakeGraph();
        bad.ctx.createConvolver = () => { throw new Error('non'); };
        const rv3 = createReverb(t);
        assert.doesNotThrow(() => rv3.apply(bad.g, { on: true, wet: 0.35, direct: 0.85 }));
        assert.equal(bad.from(bad.g.bus).length, 0);
        assert.equal(level(bad.g.tail.gain), 1);
    });

    await test('étirement : fenêtres et FFT', () => {
        assert.equal(windowFor(0.4, 44100), 16384);
        assert.equal(windowFor(0.1, 48000), 4096);
        assert.equal(windowFor(0.25, 0), 8192);             // no rate: 44.1 kHz
        assert.equal(windowFor(0.001, 44100), W_MIN);
        assert.equal(windowFor(10, 48000), W_MAX);
        const F = fft(256);
        assert.equal(fft(256), F, 'gardée');
        assert.throws(() => fft(300));
        const re = new Float64Array(256), im = new Float64Array(256);
        for (let i = 0; i < 256; i++) { re[i] = Math.sin(i * 0.37); im[i] = Math.cos(i * 1.3) * 0.5; }
        const r0 = re.slice(), i0 = im.slice();
        F.transform(re, im, false);
        F.transform(re, im, true);
        for (let i = 0; i < 256; i++) {
            assert.ok(Math.abs(re[i] / 256 - r0[i]) < 1e-9 && Math.abs(im[i] / 256 - i0[i]) < 1e-9);
        }
    });

    await test('étirement : longueur ≈ entrée × facteur, bornée, même graine même son', () => {
        const sr = 44100;
        const input = song(22050, sr);                      // 0.5 s
        const opts = { sr, stretch: 4, windowSize: 4096, seed: 7 };
        const [L, R] = render(input, opts);
        assert.equal(L.length, R.length);
        assert.ok(L.length >= 22050 * 4 && L.length <= 22050 * 4 + 4096, `longueur ${L.length}`);
        assert.ok(bounded(L) && bounded(R));
        assert.ok(L.some((v) => Math.abs(v) > 0.01), 'pas du silence');
        const again = render(input, opts);
        assert.ok(sameSamples(L, again[0]) && sameSamples(R, again[1]));
        const other = render(input, { ...opts, seed: 8 });
        assert.ok(!sameSamples(L, other[0]));
        // Pulled in small chunks, the same stream as all at once.
        const p = createPaulstretch(input, { ...opts, final: true });
        assert.equal(p.N, 4096);
        assert.equal(p.expected(), L.length);
        const parts = [[], []];
        while (!p.done()) { const c = p.next(3000); if (!c.frames) break; parts[0].push(c.L); parts[1].push(c.R); }
        assert.ok(sameSamples(concat(parts[0]), L) && sameSamples(concat(parts[1]), R));
        assert.equal(p.outDone(), L.length);
        // 20× on a short window, a mono input.
        const [L20, R20] = render([input[0].subarray(0, 4410)], { sr, stretch: 20, windowSize: 2048, seed: 1 });
        assert.ok(L20.length >= 4410 * 20 && L20.length <= 4410 * 20 + 2048);
        assert.ok(bounded(L20) && bounded(R20));
        // 200× (the settings' ceiling), and the kernel's own bound at 256.
        const far = createPaulstretch([input[0].subarray(0, 2205)], { sr, stretch: 200, windowSize: 2048, seed: 1, final: true });
        assert.equal(far.stretch, 200);
        const [L200] = render([input[0].subarray(0, 2205)], { sr, stretch: 200, windowSize: 2048, seed: 1 });
        assert.ok(L200.length >= 2205 * 200 && L200.length <= 2205 * 200 + 2048, `longueur ${L200.length}`);
        assert.ok(bounded(L200) && L200.some((v) => Math.abs(v) > 0.01));
        assert.equal(createPaulstretch(null, { sr, stretch: 1000, windowSize: 2048 }).stretch, 256);
    });

    await test('étirement : serveur, start puis more par morceaux transférés', () => {
        const sr = 44100;
        const input = song(22050, sr);
        const from = 11025;
        const opts = { sr, stretch: 4, windowSize: 4096, seed: 3 };
        const want = render([input[0].subarray(from), input[1].subarray(from)], opts);
        const { got, post } = collector();
        const serve = createStretchServer(post);
        serve({ type: 'start', id: 1, chans: input.map((c) => c.slice()), ...opts, from, chunk: 2048 });
        assert.equal(got.length, 0, 'start ne répond rien');
        serve({ type: 'more', id: 1, n: 3 });
        assert.equal(got.length, 3);
        for (const m of got) {
            assert.equal(m.type, 'chunk');
            assert.equal(m.id, 1);
            assert.equal(m.frames, 2048);
            assert.equal(m.done, false);
            assert.ok(m.chans[0] instanceof Float32Array && m.chans[0].length === 2048 && m.chans[1].length === 2048);
        }
        serve({ type: 'more', id: 1, n: 10000 });
        const sound = got.filter((m) => m.frames > 0);
        const last = got.at(-1);
        assert.deepEqual([last.type, last.id, last.frames, last.done], ['chunk', 1, 0, true]);
        assert.equal(last.chans.length, 2);
        assert.ok(last.chans.every((c) => c instanceof Float32Array && c.length === 0));
        assert.equal(sound.at(-1).done, true, 'le dernier morceau de son le dit');
        assert.ok(sound.slice(0, -1).every((m) => !m.done));
        assert.equal(got.length, sound.length + 1);
        const outL = concat(sound.map((m) => m.chans[0])), outR = concat(sound.map((m) => m.chans[1]));
        assert.ok(sameSamples(outL, want[0]) && sameSamples(outR, want[1]), 'le son de render() depuis from');
        assert.ok(outL.length >= (22050 - from) * 4 && outL.length <= (22050 - from) * 4 + 4096);
        // After the end, every more says done again.
        const before = got.length;
        serve({ type: 'more', id: 1, n: 4 });
        assert.equal(got.length, before + 1);
        assert.deepEqual([got.at(-1).frames, got.at(-1).done], [0, true]);
    });

    await test('étirement : serveur, transfert réel, stop, remplacement, erreurs', () => {
        const sr = 44100;
        const input = song(8192, sr);
        const opts = { sr, stretch: 2, windowSize: 2048, seed: 5 };
        // The views posted are emptied for the sender: they really were transferred.
        const sent = [];
        const serveT = createStretchServer((m, transfer) => { sent.push(m); structuredClone(m, { transfer }); });
        serveT({ type: 'start', id: 'a', chans: input.map((c) => c.slice()), ...opts, from: 0, chunk: 1024 });
        serveT({ type: 'more', id: 'a', n: 1 });
        assert.equal(sent[0].frames, 1024);
        assert.equal(sent[0].chans[0].length, 0, 'transféré');
        assert.notEqual(sent[0].chans[0].buffer, sent[0].chans[1].buffer);

        const { got, post } = collector();
        const serve = createStretchServer(post);
        const start = (id, extra = {}) => serve({ type: 'start', id, chans: input.map((c) => c.slice()), ...opts, from: 0, chunk: 1024, ...extra });
        // stop drops the session; a more for it gets nothing.
        start(2);
        serve({ type: 'stop', id: 2 });
        serve({ type: 'more', id: 2, n: 2 });
        assert.equal(got.length, 0);
        // A start replaces the one before; a stop for another id leaves it.
        start(3);
        start(4);
        serve({ type: 'more', id: 3, n: 1 });
        assert.equal(got.length, 0);
        serve({ type: 'stop', id: 3 });
        serve({ type: 'more', id: 4, n: 1 });
        assert.equal(got.length, 1);
        assert.equal(got[0].id, 4);
        // Unknown messages and nonsense: ignored.
        assert.doesNotThrow(() => { serve(null); serve('x'); serve({ type: 'what', id: 4 }); });
        assert.equal(got.length, 1);
        // Errors: answered with the id, the session gone.
        got.length = 0;
        start(5, { windowSize: 3000 });
        assert.equal(got.length, 1);
        assert.deepEqual([got[0].type, got[0].id], ['error', 5]);
        assert.match(got[0].message, /power of two/);
        serve({ type: 'more', id: 5, n: 1 });
        assert.equal(got.length, 1);
        serve({ type: 'start', id: 6, sr, stretch: 2 });
        assert.deepEqual([got[1].type, got[1].id, got[1].message], ['error', 6, 'Aucun son à étirer.']);
        // A start past the end of the song: the first more says done.
        got.length = 0;
        start(7, { from: 1e9 });
        serve({ type: 'more', id: 7, n: 3 });
        assert.equal(got.length, 1);
        assert.deepEqual([got[0].id, got[0].frames, got[0].done], [7, 0, true]);
        // Mono, a chunk below the floor (1024), no from.
        got.length = 0;
        serve({ type: 'start', id: 8, chans: [input[0].slice()], ...opts, chunk: 10 });
        serve({ type: 'more', id: 8, n: 1 });
        assert.equal(got[0].frames, 1024);
        assert.ok(bounded(got[0].chans[0]) && bounded(got[0].chans[1]));
    });

    await test('étirement : le fichier du worker ne répond que dans un worker', async () => {
        assert.equal(globalThis.onmessage, undefined, 'importé par la page, il ne prend rien');
        const had = { self: Object.getOwnPropertyDescriptor(globalThis, 'self'), scope: globalThis.WorkerGlobalScope };
        class WorkerGlobalScope {}
        const scope = Object.create(WorkerGlobalScope.prototype);
        const sent = [];
        scope.postMessage = (m, transfer) => sent.push({ m, transfer });
        globalThis.WorkerGlobalScope = WorkerGlobalScope;
        Object.defineProperty(globalThis, 'self', { value: scope, configurable: true, writable: true });
        try {
            await import('../src/app/paulstretch-worker.js?in-worker');
            assert.equal(typeof scope.onmessage, 'function');
            const input = song(4096);
            scope.onmessage({ data: { type: 'start', id: 9, chans: input, sr: 44100, stretch: 2, windowSize: 1024, seed: 1, from: 0, chunk: 1024 } });
            scope.onmessage({ data: { type: 'more', id: 9, n: 1 } });
            assert.equal(sent.length, 1);
            assert.equal(sent[0].m.frames, 1024);
            assert.deepEqual(sent[0].transfer, [sent[0].m.chans[0].buffer, sent[0].m.chans[1].buffer]);
        } finally {
            if (had.self) Object.defineProperty(globalThis, 'self', had.self); else delete globalThis.self;
            if (had.scope === undefined) delete globalThis.WorkerGlobalScope; else globalThis.WorkerGlobalScope = had.scope;
        }
    });
}
