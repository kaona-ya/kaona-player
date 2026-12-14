// Speed and effects on the desktop (src/app/desktop-fx.js) without a window:
// the element's speed and pitch, the reverb asked of the graph, Stretched
// handed to its engine and following the song changes, and the engine itself
// (src/app/stretch-engine.js) on a fake Web Audio graph with the real facade
// and the real PaulStretch server. Run by scripts/check.mjs.

import assert from 'node:assert/strict';

function memoryStorage(init = {}) {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

// An element like the player's: prototype accessors, as a real <audio>.
class FakeMedia extends EventTarget {
    constructor() {
        super();
        this._t = 0; this._d = 180; this._paused = true; this._ready = 4;
        this.playbackRate = 1; this.defaultPlaybackRate = 1; this.preservesPitch = true;
        this.volume = 1; this.muted = false; this.currentSrc = ''; this._src = '';
    }
    get currentTime() { return this._t; }
    set currentTime(v) { this._t = Number(v) || 0; }
    get duration() { return this._d; }
    get paused() { return this._paused; }
    get readyState() { return this._ready; }
    get src() { return this._src; }
    set src(v) { this._src = String(v); this.currentSrc = String(v); }
    play() { this._paused = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); }
    pause() { if (this._paused) return; this._paused = true; this.dispatchEvent(new Event('pause')); }
    load() { this.dispatchEvent(new Event('loadstart')); }
    getAttribute(n) { return n === 'src' ? this._src : null; }
    removeAttribute(n) { if (n === 'src') { this._src = ''; this.currentSrc = ''; } }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

export async function desktopFxTests(test) {
    const { createDesktopFx } = await import('../src/app/desktop-fx.js');

    function setup({ os = 'windows', graph = true, preset = null } = {}) {
        const el = new FakeMedia();
        const calls = { begin: [], end: [], setParams: [], trackChanged: 0, reverb: [], ensure: 0 };
        let engaged = false;
        const engine = {
            begin: async (o) => { calls.begin.push(o); engaged = true; return { ok: true, why: '' }; },
            end: (r) => { calls.end.push(r); engaged = false; },
            setParams: (o) => calls.setParams.push(o),
            trackChanged: () => { calls.trackChanged++; },
            get engaged() { return engaged; },
            state: () => ({ phase: engaged ? 'playing' : 'idle', progress: 0, note: '', stretch: 8, songPos: 0, engaged }),
        };
        const gain = { value: 1, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } };
        const audioOut = {
            supports: { graph, eq: graph, output: false },
            inGraph: graph,
            ensureGraph: () => { calls.ensure++; return graph; },
            graph: () => (graph ? { ctx: { currentTime: 0 }, element: { gain }, input: {}, bus: {}, tail: { gain: { value: 1 } }, end: {} } : null),
        };
        const storage = memoryStorage(preset ? { 'kaona:speed': JSON.stringify(preset) } : {});
        const toasts = [];
        const fx = createDesktopFx({
            platform: { os, mobile: false }, getPlayer: () => ({ _audio: el }), audioOut,
            toast: (t) => toasts.push(t), storage,
            makeEngine: () => engine,
            makeReverb: () => ({ apply: (g, o) => calls.reverb.push({ g: !!g, ...o }) }),
        });
        return { el, fx, calls, storage, toasts, gain };
    }

    await test('effets du bureau : vitesse et hauteur sur l’élément du lecteur', () => {
        const { el, fx, storage } = setup();
        fx.attach();
        assert.equal(fx.supported, true);
        assert.equal(fx.kind, 'desktop');
        assert.equal(fx.stretchMax, 200);
        fx.setPreset('slowed');
        assert.equal(el.defaultPlaybackRate, 0.85);
        assert.equal(el.playbackRate, 0.85);
        assert.equal(el.preservesPitch, false, 'la hauteur suit la vitesse');
        fx.setKeepPitch(true);
        assert.equal(el.preservesPitch, true);
        fx.setRate(1.2);
        assert.equal(fx.state().preset, 'custom');
        assert.equal(el.playbackRate, 1.2);
        assert.equal(JSON.parse(storage.getItem('kaona:speed')).rate, 1.2);
        fx.reset();
        assert.equal(el.playbackRate, 1);
        assert.equal(el.preservesPitch, true);
        assert.equal(fx.state().keepPitch, true, 'le choix de la hauteur reste');
    });

    await test('effets du bureau : réverbération par le graphe, absente dans le navigateur', () => {
        const a = setup();
        a.fx.attach();
        a.fx.setPreset('slowed');
        const last = a.calls.reverb.at(-1);
        assert.deepEqual({ on: last.on, wet: last.wet, direct: last.direct, g: last.g }, { on: true, wet: 0.35, direct: 0.85, g: true });
        assert.ok(a.calls.ensure > 0);
        a.fx.setReverb(false);
        assert.equal(a.calls.reverb.at(-1).on, false);
        // La version web : pas de graphe, la vitesse seule.
        const b = setup({ graph: false });
        b.fx.attach();
        assert.deepEqual(b.fx.caps, { keepPitch: true, reverb: false, stretch: false });
        b.fx.setPreset('stretched');
        assert.equal(b.calls.begin.length, 0);
        assert.equal(b.el.playbackRate, 1);
        // Ni iPhone ni Android : leur moteur a les siens.
        assert.equal(setup({ os: 'ios' }).fx.supported, false);
        assert.equal(setup({ os: 'android' }).fx.supported, false);
    });

    await test('effets du bureau : Stretched confié au moteur, et suivi des changements de titre', async () => {
        const { el, fx, calls, gain } = setup();
        el.src = 'http://asset.localhost/a.flac';
        fx.attach();
        fx.setPreset('stretched');
        await tick();
        assert.equal(calls.begin.length, 1);
        assert.deepEqual({ s: calls.begin[0].stretch, w: calls.begin[0].window }, { s: 8, w: 0.4 });
        fx.setStretch({ stretch: 20 });
        assert.deepEqual(calls.setParams.at(-1), { stretch: 20, window: 0.4 });
        // Un autre titre : l'ancien étirement s'arrête, le nouveau se tait jusqu'à son tour.
        el.dispatchEvent(new Event('loadstart'));
        assert.equal(calls.trackChanged, 1);
        assert.equal(gain.value, 0);
        fx.setPreset('normal');
        assert.deepEqual(calls.end, ['mode']);
    });

    await test('effets du bureau : Stretched gardé au démarrage, position sauvegardée dite étirée', async () => {
        const { el, fx, calls } = setup({ preset: { preset: 'stretched', stretch: 4 } });
        el.src = 'http://asset.localhost/b.mp3';
        el._ready = 0;
        fx.attach();
        await tick();
        assert.equal(calls.begin.length, 0, 'pas avant les métadonnées');
        el._ready = 4;
        el.dispatchEvent(new Event('loadedmetadata'));
        await tick();
        assert.equal(calls.begin.length, 1);
        assert.equal(calls.begin[0].restored, true);
    });

    await engineTests(test);
}

async function engineTests(test) {
    const { createStretchEngine, stretchable } = await import('../src/app/stretch-engine.js');
    const { createStretchServer } = await import('../src/app/paulstretch-worker.js');

    // A fake Web Audio graph: gains, buffers, sources that record their start.
    function fakeGraph() {
        const sources = [];
        const ctx = {
            currentTime: 0, sampleRate: 8000, state: 'running', resume: async () => {},
            createGain: () => ({ gain: { value: 1, cancelScheduledValues() {}, setTargetAtTime(v) { this.value = v; } }, connect() {}, disconnect() {} }),
            createBuffer: (ch, n, sr) => ({ numberOfChannels: ch, length: n, sampleRate: sr, data: [new Float32Array(n), new Float32Array(n)], copyToChannel(a, c) { this.data[c].set(a); } }),
            createBufferSource: () => { const s = { buffer: null, connect() {}, disconnect() {}, stop() { s.stopped = true; }, start(when, off) { s.when = when; s.off = off; } }; sources.push(s); return s; },
            decodeAudioData: (ab) => {
                // A second of a sine at 8 kHz, whatever the bytes.
                const n = 8000 * 2;
                const L = new Float32Array(n).map((_, i) => Math.sin(i / 10) * 0.5);
                return Promise.resolve({ duration: n / 8000, sampleRate: 8000, numberOfChannels: 2, length: n, getChannelData: () => L });
            },
        };
        const g = { ctx, input: { connect() {} }, element: { gain: ctx.createGain().gain }, bus: {}, tail: { gain: { value: 1 } }, end: {} };
        return { g, sources, ctx };
    }

    function setupEngine({ fetchDelay = 0 } = {}) {
        const el = new FakeMedia();
        el.src = 'http://asset.localhost/c.wav';
        el._d = 2;
        const { g, sources, ctx } = fakeGraph();
        const audioOut = { inGraph: true, supports: { graph: true }, ensureGraph: () => true, graph: () => g, routeUrl: (u) => u };
        const fetchImpl = async () => {
            if (fetchDelay) await new Promise((r) => setTimeout(r, fetchDelay));
            return new Response(new Uint8Array(16), { status: 200 });
        };
        // The real stretch server, answered on the next turn as a worker would.
        const makeWorker = (onMessage) => {
            const handle = createStretchServer((m) => setTimeout(() => onMessage(m), 0));
            return { post: (m) => setTimeout(() => handle(m), 0) };
        };
        const toasts = [];
        const engine = createStretchEngine({ audioOut, getPlayer: () => ({ _audio: el }), toast: (t) => toasts.push(t), fetchImpl, makeWorker });
        return { el, engine, g, sources, ctx, toasts };
    }

    await test('Stretched (moteur) : adresses refusées', () => {
        assert.equal(stretchable('blob:http://x/1'), false);
        assert.equal(stretchable(''), false);
        assert.equal(stretchable('http://asset.localhost/a.flac'), true);
    });

    await test('Stretched (moteur) : horloge étirée, lecture, déplacement et retour à l’élément', async () => {
        const { el, engine, g, sources } = setupEngine();
        el._t = 0.5;
        await el.play();
        const res = await engine.begin({ stretch: 4, window: 0.25 });
        assert.equal(res.ok, true, res.why);
        assert.equal(engine.engaged, true);
        // Le lecteur voit l'élément étiré : 2 s à 4× font 8 s.
        assert.equal(el.duration, 8);
        assert.equal(el.paused, false, 'le lecteur le voit jouer');
        assert.ok(Math.abs(el.currentTime - 2) < 1e-6, `0,5 s du titre = 2 s étirées (${el.currentTime})`);
        assert.equal(g.element.gain.value, 0, 'l’élément se tait');
        // Les morceaux arrivent du serveur et partent dans le graphe.
        for (let i = 0; i < 20 && !sources.length; i++) await new Promise((r) => setTimeout(r, 5));
        assert.ok(sources.length > 0, 'des morceaux étirés sont programmés');
        // Pause et reprise par la façade, comme le lecteur les demande.
        el.pause();
        assert.equal(el.paused, true);
        el.play();
        assert.equal(el.paused, false);
        // Un déplacement sur la barre (en secondes étirées).
        el.currentTime = 6;
        await tick();
        assert.ok(Math.abs(el.currentTime - 6) < 1e-6, `6 s étirées (${el.currentTime})`);
        // Retour à la normale : l'élément reprend là où en était l'étirement.
        engine.end('mode');
        assert.equal(engine.engaged, false);
        assert.ok(Math.abs(el.currentTime - 1.5) < 1e-6, `1,5 s du titre (${el.currentTime})`);
        assert.equal(el.duration, 2);
        assert.equal(g.element.gain.value, 1);
    });

    // A stream through the relay, a big file: the engine's clock (250 ms) runs
    // while the song is fetched. It must not ask the worker for sound before
    // the worker has the song (it dropped that request, and the engine then
    // waited for it forever, « Préparation de la version étirée… »).
    await test('Stretched (moteur) : un titre long à charger s’étire quand même', async () => {
        const { el, engine, sources } = setupEngine({ fetchDelay: 700 });
        await el.play();
        // A first song stretched: the worker exists from now on.
        assert.equal((await engine.begin({ stretch: 4, window: 0.25 })).ok, true);
        engine.end('track');
        // The next song, as long to fetch.
        el.src = 'http://asset.localhost/e.wav';
        sources.length = 0;
        const res = await engine.begin({ stretch: 4, window: 0.25, want: true });
        assert.equal(res.ok, true, res.why);
        for (let i = 0; i < 100 && !sources.length; i++) await new Promise((r) => setTimeout(r, 10));
        assert.ok(sources.length > 0, `des morceaux étirés arrivent (phase ${engine.state().phase})`);
        assert.notEqual(engine.state().phase, 'loading');
        engine.end('mode');
    });

    await test('Stretched (moteur) : un changement de titre lâche l’élément aussitôt', async () => {
        const { el, engine } = setupEngine();
        await engine.begin({ stretch: 2, window: 0.25, want: true });
        assert.equal(engine.engaged, true);
        // Le lecteur change de titre : src puis load().
        el.src = 'http://asset.localhost/d.wav';
        el.load();
        assert.equal(engine.engaged, false, 'la façade est retirée avant le chargement');
        engine.trackChanged();
        assert.equal(engine.state().phase, 'idle');
    });

    await test('Stretched (moteur) : un titre inconnu (sans loadstart) arrête aussi l’étirement', async () => {
        const { el, engine } = setupEngine();
        await engine.begin({ stretch: 2, window: 0.25, want: true });
        // Sans src, l'élément ne dit pas loadstart (sélection de ressource).
        el.load = function () {};
        el.removeAttribute('src');
        el.load();
        assert.equal(engine.engaged, false);
        await tick();
        assert.equal(engine.state().phase, 'idle', 'l’étirement s’est arrêté sans attendre loadstart');
        assert.equal(el.duration, el._d, 'l’élément redonne sa propre durée');
    });
}
