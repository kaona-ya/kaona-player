// The equalizer's rules (audio-output.js): which streams Web Audio may hear
// as they are, the relay's address for the others, the preamp against
// clipping; and the graph the speed and effects plug into, checked on a fake
// AudioContext that writes down its nodes and wires. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { corsClean, relayUrl, liveRelayUrl, preampFor, createAudioOutput, EQ_BANDS, EQ_PRESETS } from '../src/app/audio-output.js';

// ----- A Web Audio that only remembers ---------------------------------------

function fakeParam(value = 0) {
    return { value, setTargetAtTime(v) { this.value = v; } };
}

function fakeAudioCtx() {
    const made = [];       // every context built
    class Ctx {
        constructor(opts) {
            this.opts = opts;
            this.state = 'running';
            this.currentTime = 0;
            this.nodes = [];
            this.edges = [];   // [from, to]
            this.sources = new Set();
            this.destination = this.node('destination');
            made.push(this);
        }
        node(kind, extra = {}) {
            const ctx = this;
            const n = {
                kind, ...extra,
                connect(to) { ctx.edges.push([n, to]); return to; },
                disconnect(to) { ctx.edges = ctx.edges.filter(([a, b]) => !(a === n && (to === undefined || b === to))); },
            };
            this.nodes.push(n);
            return n;
        }
        // As in a browser: an element joins one graph, once.
        createMediaElementSource(el) {
            if (this.sources.has(el)) throw new Error('InvalidStateError');
            this.sources.add(el);
            return this.node('source', { el });
        }
        createGain() { return this.node('gain', { gain: fakeParam(1) }); }
        createBiquadFilter() { return this.node('biquad', { type: 'peaking', frequency: fakeParam(350), Q: fakeParam(1), gain: fakeParam(0) }); }
        createAnalyser() { return this.node('analyser', { fftSize: 2048, getFloatTimeDomainData(buf) { buf.fill(0); } }); }
        resume() { this.state = 'running'; return Promise.resolve(); }
        outs(n) { return this.edges.filter(([a]) => a === n).map(([, b]) => b); }
        ins(n) { return this.edges.filter(([, b]) => b === n).map(([a]) => a); }
    }
    return { Ctx, made };
}

function fakeAudio(src = '') {
    const listeners = {};
    return {
        crossOrigin: null,
        currentTime: 0,
        paused: true,
        loads: 0,
        _src: src,
        getAttribute(k) { return k === 'src' ? this._src || null : null; },
        set src(v) { this._src = v; },
        get src() { return this._src; },
        load() { this.loads++; },
        play() { this.paused = false; return Promise.resolve(); },
        addEventListener(type, f) { (listeners[type] = listeners[type] || []).push(f); },
        removeEventListener() {},
        listeners,
    };
}

// build() listens on the document for the first touch or key.
async function withDocument(fn) {
    const had = Object.prototype.hasOwnProperty.call(globalThis, 'document');
    const before = globalThis.document;
    if (!had || !before) globalThis.document = { addEventListener() {}, removeEventListener() {} };
    try { return await fn(); } finally {
        if (!had) delete globalThis.document; else globalThis.document = before;
    }
}

const JELLYFIN = 'https://jellyfin.home.example';
const library = { servers: [{ kind: 'jellyfin', url: JELLYFIN + '/' }, { kind: 'subsonic', url: 'http://192.168.5.10:4533' }] };
const desktop = (os = 'windows') => ({ kind: 'tauri', mobile: false, os });

export async function audioOutputTests(test) {
    await test('equalizer: what Web Audio hears as is, the relay for the rest', () => {
        const here = 'http://tauri.localhost';
        const okOrigins = new Set(['https://jellyfin.home.example']);
        assert.equal(corsClean('http://asset.localhost/E%3A%5Cmusique%5Ca.flac', { here, okOrigins }), true, 'local files');
        assert.equal(corsClean('blob:http://tauri.localhost/1234', { here, okOrigins }), true, 'hls.js and the silent clock');
        assert.equal(corsClean('https://jellyfin.home.example/Audio/x/universal?api_key=k', { here, okOrigins }), true, 'Jellyfin (CORS *)');
        assert.equal(corsClean('http://192.168.5.10:4533/rest/stream.view?id=1', { here, okOrigins }), false, 'a Subsonic server: the relay');
        const r = relayUrl('http://192.168.5.10:4533/rest/stream.view?id=1&u=a', { headers: { Authorization: 'OAuth x' } });
        const u = new URL(r);
        assert.equal(u.origin, 'http://kaonaproxy.localhost');
        assert.equal(u.searchParams.get('u'), 'http://192.168.5.10:4533/rest/stream.view?id=1&u=a');
        assert.deepEqual(JSON.parse(u.searchParams.get('h')), { Authorization: 'OAuth x' });
        assert.ok(relayUrl('https://x.test/a', { windows: false }).startsWith('kaonaproxy://localhost/?u='), 'macOS: the scheme itself');
        assert.equal(corsClean(r, { here, okOrigins }), true, 'the relay is heard');
        // Linux: the app's own server on 127.0.0.1 (local_media.rs), its relay at /r.
        const media = 'http://127.0.0.1:41234/0123abcd';
        const lr = new URL(relayUrl('https://x.test/a', { windows: false, media }));
        assert.equal(lr.origin + lr.pathname, media + '/r', 'Linux: the local server');
        assert.equal(lr.searchParams.get('u'), 'https://x.test/a');
        // Windows: a live radio through the local relay that hands it over as it comes (live_relay.rs).
        const live = 'http://127.0.0.1:50123/0123abcd';
        const fip = 'https://icecast.radiofrance.fr/fip-hifi.aac';
        assert.equal(liveRelayUrl(fip, live), live + '/r?u=' + encodeURIComponent(fip));
        {
            const out = createAudioOutput({ platform: { ...desktop(), liveBase: live }, library, AudioCtx: null, isLive: (u) => u === fip });
            assert.equal(out.routeUrl(fip), live + '/r?u=' + encodeURIComponent(fip), 'a radio: never the relay that holds an answer whole');
            assert.equal(out.routeUrl(out.routeUrl(fip)), out.routeUrl(fip), 'its relayed address is heard as is');
            assert.ok(out.routeUrl('http://192.168.5.10:4533/rest/stream.view?id=1').startsWith('http://kaonaproxy.localhost/'), 'a song: the relay as before');
            const none = createAudioOutput({ platform: desktop(), library, AudioCtx: null, isLive: () => true });
            assert.ok(none.routeUrl(fip).startsWith('http://kaonaproxy.localhost/'), 'no local relay (not Windows): as before');
        }
        // The loudest boost is taken back by the preamp: no clipping.
        assert.ok(Math.abs(preampFor([6, 0, 0]) - Math.pow(10, -6 / 20)) < 1e-9);
        assert.equal(preampFor([-3, -6]), 1, 'cuts need no preamp');
        for (const [k, p] of Object.entries(EQ_PRESETS)) assert.equal(p.gains.length, EQ_BANDS.length, k);
    });

    await test('equalizer: an address of SomaFM he added is never asked through a relay', () => withDocument(() => {
        const soma = 'https://ice2.somafm.com/lush-128-mp3';
        const live = 'http://127.0.0.1:50123/0123abcd';
        for (const platform of [{ ...desktop(), liveBase: live }, desktop('macos'), { ...desktop('linux'), mediaBase: live }]) {
            const { Ctx } = fakeAudioCtx();
            const out = createAudioOutput({ platform, library, AudioCtx: Ctx, isLive: (u) => u === soma });
            assert.equal(out.routeUrl(soma), soma, platform.os);
            const audio = fakeAudio(soma);
            out.attach(audio, { setRoute() {}, usingHls: false });
            out.ensureGraph();
            // It refuses: the player hears the error, nothing is asked again through the relay.
            let stopped = false;
            for (const f of audio.listeners.error || []) f({ stopImmediatePropagation() { stopped = true; } });
            assert.equal(audio.getAttribute('src'), soma, platform.os);
            assert.equal(stopped, false, platform.os);
        }
    }));

    await test('graph: element and generated audio both through the equalizer, then the direct level', () => withDocument(() => {
        const { Ctx, made } = fakeAudioCtx();
        const out = createAudioOutput({ platform: desktop(), library, AudioCtx: Ctx });
        assert.equal(out.graph(), null, 'nothing before an element');
        assert.equal(out.supports.graph, false);
        const audio = fakeAudio('http://192.168.5.10:4533/rest/stream.view?id=1');
        let route = null;
        out.attach(audio, { setRoute(f) { route = f; }, usingHls: false });
        assert.equal(out.supports.graph, true);
        assert.equal(out.supports.eq, true);
        assert.equal(out.graph(), null, 'the equalizer off builds nothing by itself');
        assert.equal(made.length, 0);
        assert.equal(out.inGraph, false);

        assert.equal(out.ensureGraph(), true);
        assert.equal(out.inGraph, true);
        assert.equal(made.length, 1);
        const ctx = made[0];
        assert.deepEqual(ctx.opts, { latencyHint: 'playback' });
        // Building does what the equalizer's building did.
        assert.equal(audio.crossOrigin, 'anonymous');
        assert.equal(typeof route, 'function', 'the relay rule is installed');
        assert.equal(route('http://192.168.5.10:4533/rest/stream.view?id=1', null), out.routeUrl('http://192.168.5.10:4533/rest/stream.view?id=1'));
        assert.equal(audio.loads, 1, 'the song loaded without CORS is loaded again');
        assert.ok(audio.listeners.play && audio.listeners.play.length, 'resumed on play');

        const g = out.graph();
        assert.deepEqual(Object.keys(g).sort(), ['bus', 'ctx', 'element', 'end', 'input', 'tail']);
        assert.equal(g.ctx, ctx);
        const src = ctx.nodes.find((n) => n.kind === 'source');
        const filters = ctx.nodes.filter((n) => n.kind === 'biquad');
        assert.equal(src.el, audio);
        assert.equal(filters.length, EQ_BANDS.length);
        assert.deepEqual(filters.map((b) => b.frequency.value), EQ_BANDS);
        assert.equal(filters[0].type, 'lowshelf');
        assert.equal(filters[filters.length - 1].type, 'highshelf');
        // src → elGain → filters[0], inp → filters[0]
        assert.deepEqual(ctx.outs(src), [g.element]);
        assert.deepEqual(ctx.outs(g.element), [filters[0]]);
        assert.deepEqual(ctx.outs(g.input), [filters[0]]);
        const into = ctx.ins(filters[0]);
        assert.ok(into.length === 2 && into.includes(g.element) && into.includes(g.input), 'two ways in, before the equalizer');
        for (let i = 1; i < filters.length; i++) assert.deepEqual(ctx.outs(filters[i - 1]), [filters[i]], 'band ' + i);
        // … → preamp → tail → meter → destination
        assert.deepEqual(ctx.outs(filters[filters.length - 1]), [g.bus]);
        assert.deepEqual(ctx.outs(g.bus), [g.tail]);
        assert.deepEqual(ctx.outs(g.tail), [g.end]);
        assert.equal(g.end.kind, 'analyser');
        assert.deepEqual(ctx.outs(g.end), [ctx.destination]);
        assert.deepEqual(ctx.ins(ctx.destination), [g.end], 'one way out');
        for (const k of ['element', 'input', 'tail', 'bus']) assert.equal(g[k].gain.value, 1, k + ' rests at 1');
        assert.ok(filters.every((b) => b.gain.value === 0), 'the equalizer off: 0 dB');

        // Idempotent: one context, one source per element.
        const edges = ctx.edges.length;
        assert.equal(out.ensureGraph(), true);
        assert.equal(made.length, 1);
        assert.equal(ctx.edges.length, edges);
        assert.equal(audio.loads, 1);
        assert.equal(out.graph().ctx, ctx);
        assert.equal(out.graph().input, g.input);

        // The crossfade's element still joins at the first band.
        const ghost = fakeAudio();
        assert.equal(out.addSource(ghost), true);
        const gsrc = ctx.nodes.find((n) => n.kind === 'source' && n.el === ghost);
        assert.deepEqual(ctx.outs(gsrc), [filters[0]]);
        assert.equal(out.level(), 0);
    }));

    await test('graph: the equalizer still sets the bands and the preamp, never the direct level', () => withDocument(() => {
        const { Ctx, made } = fakeAudioCtx();
        const out = createAudioOutput({ platform: desktop(), library, AudioCtx: Ctx });
        const audio = fakeAudio();
        out.attach(audio, null);
        out.setEq({ on: true, preset: 'bass' });
        assert.equal(made.length, 1, 'the equalizer on builds the graph');
        const g = out.graph();
        assert.ok(g);
        const filters = made[0].nodes.filter((n) => n.kind === 'biquad');
        assert.deepEqual(filters.map((b) => b.gain.value), EQ_PRESETS.bass.gains);
        assert.ok(Math.abs(g.bus.gain.value - preampFor(EQ_PRESETS.bass.gains)) < 1e-9);
        assert.equal(g.tail.gain.value, 1);
        assert.equal(g.element.gain.value, 1);
        assert.equal(out.ensureGraph(), true);
        assert.equal(made.length, 1);
        assert.deepEqual(filters.map((b) => b.gain.value), EQ_PRESETS.bass.gains, 'ensureGraph keeps the equalizer');
        out.setEq({ on: false });
        assert.ok(filters.every((b) => b.gain.value === 0), 'off: 0 dB');
        assert.equal(g.bus.gain.value, 1);
        assert.equal(out.inGraph, true, 'the element stays in the graph');
        // The Mac builds the same graph, flat while the equalizer is off.
        const second = fakeAudioCtx();
        const out2 = createAudioOutput({ platform: desktop('macos'), library, AudioCtx: second.Ctx });
        out2.attach(fakeAudio(), null);
        assert.equal(out2.ensureGraph(), true);
        const f2 = second.made[0].nodes.filter((n) => n.kind === 'biquad');
        assert.ok(f2.every((b) => b.gain.value === 0));
        assert.equal(out2.graph().bus.gain.value, 1);
    }));

    await test('graph: nowhere but the desktop app with a real element', () => withDocument(() => {
        const { Ctx, made } = fakeAudioCtx();
        const web = createAudioOutput({ platform: { kind: 'web', mobile: false, os: 'windows' }, library, AudioCtx: Ctx });
        web.attach(fakeAudio(), null);
        assert.equal(web.ensureGraph(), false);
        assert.equal(web.graph(), null);
        assert.equal(web.supports.graph, false);
        const noCtx = createAudioOutput({ platform: desktop(), library, AudioCtx: null });
        noCtx.attach(fakeAudio(), null);
        assert.equal(noCtx.ensureGraph(), false);
        assert.equal(noCtx.supports.graph, false);
        // The phone's own player: its own equalizer, no Web Audio graph.
        const native = Object.assign(fakeAudio(), { __native: true });
        const phone = createAudioOutput({ platform: { kind: 'tauri', mobile: true, os: 'android', audioCommand() {} }, library, AudioCtx: Ctx });
        phone.attach(native, null);
        assert.equal(phone.supports.eq, true);
        assert.equal(phone.supports.graph, false);
        assert.equal(phone.ensureGraph(), false);
        assert.equal(phone.graph(), null);
        const before = createAudioOutput({ platform: desktop(), library, AudioCtx: Ctx });
        assert.equal(before.ensureGraph(), false, 'no element yet');
        assert.equal(made.length, 0);
    }));

    await test('graph: a song that errs in CORS mode is asked again through the relay, where it was', () => withDocument(() => {
        const { Ctx } = fakeAudioCtx();
        const out = createAudioOutput({ platform: desktop(), library, AudioCtx: Ctx });
        const url = JELLYFIN + '/Audio/e02e/universal?api_key=k&TranscodingContainer=mp3';
        const audio = fakeAudio(url);
        audio.currentTime = 42;
        audio.paused = false;
        out.attach(audio, { setRoute() {}, usingHls: false });
        assert.equal(out.ensureGraph(), true);
        assert.equal(audio.crossOrigin, 'anonymous');
        // The reload in CORS mode errs (Jellyfin sends no CORS for this song).
        audio.paused = true;
        let hidden = 0;
        const fire = (type) => { for (const f of [...(audio.listeners[type] || [])]) f({ type, stopImmediatePropagation() { hidden++; } }); };
        fire('error');
        assert.equal(hidden, 1, 'the player does not hear it (no fallback to another copy)');
        assert.ok(audio.getAttribute('src').startsWith('http://kaonaproxy.localhost/?u='), 'asked again through the relay');
        assert.ok(audio.getAttribute('src').includes(encodeURIComponent(url)));
        fire('loadedmetadata');
        assert.equal(audio.currentTime, 42, 'where it was');
        assert.equal(audio.paused, false, 'playing again, as before the reload');
        // The relay failing too: the player hears that error, as before.
        fire('error');
        assert.equal(hidden, 1);
    }));

    await test('graph: the equalizer switched on while a radio plays loads it again live, never where it was', () => withDocument(() => {
        const { Ctx } = fakeAudioCtx();
        const fip = 'https://icecast.radiofrance.fr/fip-hifi.aac';
        const live = 'http://127.0.0.1:50123/0123abcd';
        const out = createAudioOutput({ platform: { ...desktop(), liveBase: live }, library, AudioCtx: Ctx, isLive: (u) => u === fip });
        const audio = fakeAudio(fip);
        // The stream-element's detour, reduced: the element keeps the address it was given, the route is asked.
        let route = null;
        audio.currentTime = 14; // fourteen seconds of the radio heard
        audio.paused = false;
        out.attach(audio, { setRoute(f) { route = f; }, usingHls: false });
        assert.equal(out.ensureGraph(), true);
        assert.equal(audio.loads, 1, 'loaded again in CORS mode');
        assert.equal(route(fip), live + '/r?u=' + encodeURIComponent(fip), 'through the relay that hands it over as it comes');
        audio.paused = true; // the reload paused it
        audio.currentTime = 0;
        for (const f of [...(audio.listeners.loadedmetadata || [])]) f({ type: 'loadedmetadata' });
        assert.equal(audio.currentTime, 0, 'no place asked of a stream that has none (it froze there)');
        assert.equal(audio.paused, false, 'playing again');
        // A song is still loaded again where it was.
        const song = 'http://192.168.5.10:4533/rest/stream.view?id=1';
        const { Ctx: Ctx2 } = fakeAudioCtx();
        const out2 = createAudioOutput({ platform: { ...desktop(), liveBase: live }, library, AudioCtx: Ctx2, isLive: (u) => u === fip });
        const a2 = fakeAudio(song);
        a2.currentTime = 42;
        a2.paused = false;
        out2.attach(a2, { setRoute() {}, usingHls: false });
        out2.ensureGraph();
        a2.currentTime = 0;
        for (const f of [...(a2.listeners.loadedmetadata || [])]) f({ type: 'loadedmetadata' });
        assert.equal(a2.currentTime, 42, 'a song: where it was');
    }));

    await test('routeUrl: the relay only for what Web Audio may not hear, in the desktop app', () => {
        const sub = 'http://192.168.5.10:4533/rest/stream.view?id=1&u=a';
        const headers = { Authorization: 'OAuth x' };
        const win = createAudioOutput({ platform: desktop('windows'), library, AudioCtx: null });
        const mac = createAudioOutput({ platform: desktop('macos'), library, AudioCtx: null });
        for (const [name, out] of [['windows', win], ['macos', mac]]) {
            assert.equal(out.routeUrl('http://asset.localhost/E%3A%5Cmusique%5Ca.flac'), 'http://asset.localhost/E%3A%5Cmusique%5Ca.flac', name + ': local files');
            assert.equal(out.routeUrl('asset://localhost/%2FUsers%2Fa.flac'), 'asset://localhost/%2FUsers%2Fa.flac', name + ': asset scheme');
            assert.equal(out.routeUrl('blob:http://tauri.localhost/1234'), 'blob:http://tauri.localhost/1234', name + ': blob');
            const jf = JELLYFIN + '/Audio/x/universal?api_key=k';
            assert.equal(out.routeUrl(jf), jf, name + ': Jellyfin (CORS *)');
        }
        assert.equal(win.routeUrl(sub, { headers }), relayUrl(sub, { headers, windows: true }));
        assert.ok(win.routeUrl(sub).startsWith('http://kaonaproxy.localhost/?u='));
        assert.equal(new URL(win.routeUrl(sub)).searchParams.get('h'), null, 'no headers, no h');
        assert.equal(mac.routeUrl(sub, { headers }), relayUrl(sub, { headers, windows: false }));
        assert.ok(mac.routeUrl(sub).startsWith('kaonaproxy://localhost/?u='));
        // Linux: files and relay from the local server, which answers with CORS.
        const media = 'http://127.0.0.1:41234/0123abcd';
        const lin = createAudioOutput({ platform: { ...desktop('linux'), mediaBase: media }, library, AudioCtx: null });
        const file = media + '/f/%2Fhome%2Fa.flac';
        assert.equal(lin.routeUrl(file), file, 'linux: local files as they are');
        assert.ok(lin.routeUrl(sub).startsWith(media + '/r?u='), 'linux: the relay of the local server');
        assert.equal(lin.routeUrl(lin.routeUrl(sub)), lin.routeUrl(sub), 'linux: already relayed');
        // Already relayed: as is.
        const r = win.routeUrl(sub);
        assert.equal(win.routeUrl(r), r);
        // Outside the desktop app there is no relay.
        const web = createAudioOutput({ platform: { kind: 'web', mobile: false, os: 'windows' }, library });
        assert.equal(web.routeUrl(sub), sub);
        const phone = createAudioOutput({ platform: { kind: 'tauri', mobile: true, os: 'ios' }, library });
        assert.equal(phone.routeUrl(sub), sub);
        // Servers read when asked: a Jellyfin added later is heard as is.
        const lib = { servers: [] };
        const live = createAudioOutput({ platform: desktop(), library: lib, AudioCtx: null });
        const other = 'https://music.example.org/Audio/1/universal';
        assert.notEqual(live.routeUrl(other), other);
        lib.servers.push({ kind: 'jellyfin', url: 'https://music.example.org' });
        assert.equal(live.routeUrl(other), other);
    });
    await test("output on a Mac: the Mac's outputs from Rust, choosing one changes the Mac's", async () => {
        const devices = [
            { id: 'BuiltInSpeakerDevice', label: 'Haut-parleurs MacBook Pro', current: true, airplay: false },
            { id: 'AirPods-UID', label: 'AirPods de Noé', current: false, airplay: false },
        ];
        const set = [];
        let onSys = null;
        const systemOutputs = {
            list: async () => devices.map((d) => ({ ...d })),
            set: async (id) => { set.push(id); for (const d of devices) d.current = d.id === id; },
            onChange: (cb) => { onSys = cb; },
        };
        const out = createAudioOutput({ platform: { ...desktop('macos'), systemOutputs }, library, AudioCtx: null });
        let changes = 0;
        out.onChange(() => changes++);
        out.attach({ addEventListener() {} });
        assert.equal(out.supports.output, true, 'a picker even without mediaDevices');
        const r = await out.outputs();
        assert.equal(r.system, true, 'no « Par défaut » row: one of them is current');
        assert.deepEqual(r.list.map((d) => d.id), ['BuiltInSpeakerDevice', 'AirPods-UID']);
        assert.equal(out.output.id, 'BuiltInSpeakerDevice', 'the current one');
        await out.setOutput('AirPods-UID', 'AirPods de Noé');
        assert.deepEqual(set, ['AirPods-UID']);
        assert.equal(out.output.id, 'AirPods-UID');
        await out.setOutput('');
        assert.deepEqual(set, ['AirPods-UID'], '« default » means nothing to change');
        // Chosen elsewhere (the menu bar): the pickers hear it.
        devices[0].current = true; devices[1].current = false;
        const before = changes;
        onSys();
        await new Promise((res) => setTimeout(res, 0));
        assert.equal(out.output.id, 'BuiltInSpeakerDevice');
        assert.ok(changes > before);
    });
}
