// The iPhone's speed and effects (src/app/native-fx.js) without a phone: the
// desktop's settings kept, what the `fx` command says, the engine's answer,
// and the player's clock (src/hosts/native-audio.js, setClock): run at the
// engine's speed, counted stretched for « Stretched ». Run by scripts/check.mjs.

import assert from 'node:assert/strict';

export async function nativeFxTests(test) {
    const hadWindow = 'window' in globalThis;
    if (!hadWindow) globalThis.window = globalThis;
    try {
        await run(test);
    } finally {
        delete globalThis.__kaonaAudio;
        delete globalThis.__kaonaFx;
        if (!hadWindow) delete globalThis.window;
    }
}

function memoryStorage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

async function run(test) {
    const fxm = await import('../src/app/native-fx.js');
    const { NativeAudioElement } = await import('../src/hosts/native-audio.js');
    const { clean, cleanNative, clockOf, nativeFxArgs, createNativeFx, IOS_STRETCH_MAX, IOS_PLAYER_STRETCH_MAX, sliderToStretch, stretchToSlider } = fxm;

    await test('effets iPhone : réglages du bureau gardés (préréglages, bornes, ancien nom)', () => {
        assert.deepEqual(clean({ preset: 'slowed' }).rate, 0.85);
        assert.equal(clean({ preset: 'slowed' }).reverb, true);
        assert.equal(clean({ rate: 3 }).rate, 1.25);
        assert.equal(clean({ rate: 0.1 }).rate, 0.7);
        assert.equal(clean({ rate: 0.85, reverb: true }).preset, 'slowed');
        assert.equal(clean({ rate: 0.9 }).preset, 'custom');
        assert.equal(clean({ preset: 'paulstretch' }).preset, 'stretched');
        assert.equal(cleanNative({ keepPitch: 1 }).keepPitch, true);
        assert.equal(cleanNative(null).keepPitch, false);
        assert.equal(sliderToStretch(stretchToSlider(8)), 8);
    });

    await test('effets iPhone : la commande fx et l’horloge', () => {
        const slowed = cleanNative({ preset: 'slowed' });
        assert.deepEqual(nativeFxArgs(slowed), { rate: 0.85, keepPitch: false, reverb: true, wet: 0.35, direct: 0.85, smear: false, window: 0.4, stretch: 1 });
        assert.deepEqual(clockOf(slowed), { rate: 0.85, scale: 1 });
        const st = cleanNative({ preset: 'stretched', stretch: 8, wet: 0.5, window: 0.2 });
        const a = nativeFxArgs(st);
        assert.equal(a.rate, 1 / 8);
        assert.equal(a.keepPitch, true);
        assert.equal(a.smear, true);
        assert.equal(a.window, 0.2);
        assert.equal(a.wet, 0.45);
        assert.equal(a.direct, 0.725);
        assert.deepEqual(clockOf(st), { rate: 1 / 8, scale: 8 });
        assert.equal(a.stretch, 8);
        // Au-delà de 32 fois (le plus lent d'AVPlayer), le moteur de l'iPhone étire
        // lui-même (KaonaStretch) : jusqu'à 200, et la commande dit combien.
        assert.equal(IOS_PLAYER_STRETCH_MAX, 32);
        assert.equal(IOS_STRETCH_MAX, 200);
        const far = cleanNative({ preset: 'stretched', stretch: 100 });
        assert.deepEqual(clockOf(far), { rate: 1 / 100, scale: 100 });
        assert.equal(nativeFxArgs(far).stretch, 100);
        assert.equal(nativeFxArgs(far).rate, 1 / 100);
        assert.deepEqual(clockOf(cleanNative({ preset: 'stretched', stretch: 999 })), { rate: 1 / IOS_STRETCH_MAX, scale: IOS_STRETCH_MAX });
        // Un titre que le moteur ne sait pas étirer lui-même reste à 32.
        assert.deepEqual(clockOf(far, IOS_PLAYER_STRETCH_MAX), { rate: 1 / 32, scale: 32 });
        // Le curseur va de 2 à 200, ×100 s'y trouve.
        assert.equal(sliderToStretch(0), 2);
        assert.equal(sliderToStretch(100), 200);
        assert.equal(sliderToStretch(stretchToSlider(100)), 100);
        assert.equal(sliderToStretch(stretchToSlider(32)), 32);
    });

    await test('effets iPhone : un titre que le moteur n’étire pas lui-même reste à 32× (horloge, message, ligne)', () => {
        const sent = [];
        const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args]), class {});
        const clocks = [];
        el.setClock = ((orig) => function (c) { clocks.push(c); return orig.call(this, c); })(el.setClock);
        const storage = memoryStorage();
        storage.setItem('kaona:speed', JSON.stringify({ preset: 'stretched', stretch: 100 }));
        const toasts = [];
        const fx = createNativeFx({ platform: { os: 'ios', audioCommand: (cmd, args) => sent.push([cmd, args]) }, getPlayer: () => ({ _audio: el }), storage, toast: (m) => toasts.push(m) });
        fx.attach();
        el.src = 'https://x.test/a.m3u8';
        globalThis.__kaonaFx();
        assert.equal(fx.stretchMax, 200);
        assert.equal(sent.filter(([c]) => c === 'fx').at(-1)[1].stretch, 100);
        assert.deepEqual(clocks.at(-1), { rate: 1 / 100, scale: 100 });
        assert.equal(fx.stretchState().note, '');
        let changes = 0;
        fx.onChange(() => { changes++; });
        // Le moteur refuse ce titre (un flux HLS) : AVPlayer le ralentit 32 fois.
        globalThis.__kaonaStretch({ src: el.src, ok: false, max: 32, why: 'hls' });
        assert.deepEqual(clocks.at(-1), { rate: 1 / 32, scale: 32 });
        assert.equal(toasts.length, 1);
        assert.match(toasts[0], /32/);
        assert.match(fx.stretchState().note, /32/);
        assert.equal(changes, 1);
        // Redit après chaque commande : ni second message ni second dessin.
        globalThis.__kaonaStretch({ src: el.src, ok: false, max: 32, why: 'hls' });
        assert.equal(toasts.length, 1);
        assert.equal(changes, 1);
        // Sous la limite, plus rien à dire ; au-dessus à nouveau, sans le redire.
        fx.setStretch({ stretch: 16 });
        assert.deepEqual(clocks.at(-1), { rate: 1 / 16, scale: 16 });
        assert.equal(fx.stretchState().note, '');
        fx.setStretch({ stretch: 100 });
        assert.deepEqual(clocks.at(-1), { rate: 1 / 32, scale: 32 });
        assert.match(fx.stretchState().note, /32/);
        // Le titre suivant s'étire : le moteur le dit, l'horloge reprend l'étirement demandé.
        el.src = 'https://x.test/b.flac';
        assert.equal(fx.stretchState().note, '');
        // D'abord en préparation (un titre de serveur vient sur le téléphone), puis entendu.
        const before = changes;
        globalThis.__kaonaStretch({ src: el.src, ok: true, max: 32, preparing: true });
        assert.deepEqual(clocks.at(-1), { rate: 1 / 100, scale: 100 });
        assert.match(fx.stretchState().note, /Préparation/);
        assert.equal(changes, before + 1);
        globalThis.__kaonaStretch({ src: el.src, ok: true, max: 32, preparing: false });
        assert.equal(fx.stretchState().note, '');
        assert.equal(changes, before + 2);
        assert.equal(toasts.length, 1);
        delete globalThis.__kaonaStretch;
    });

    await test('effets iPhone : un titre SoundCloud (adresse de substitution) reconnu à l’adresse que le moteur nomme', async () => {
        const { attachStreamElement } = await import('../src/hosts/stream-element.js');
        const sent = [];
        const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args]), class {});
        const clocks = [];
        el.setClock = ((orig) => function (c) { clocks.push(c); return orig.call(this, c); })(el.setClock);
        const real = { 'kaona-stream:sc:1': 'https://sndcdn.example/1/playlist.m3u8', 'kaona-stream:sc:2': 'https://sndcdn.example/2.mp3' };
        attachStreamElement(el, { resolve: async (p) => ({ url: real[p], hls: /m3u8/.test(real[p]) }), nativeHls: () => true, probeNative: async () => true });
        const storage = memoryStorage();
        storage.setItem('kaona:speed', JSON.stringify({ preset: 'stretched', stretch: 100 }));
        const toasts = [];
        const fx = createNativeFx({ platform: { os: 'ios', audioCommand: (cmd, args) => sent.push([cmd, args]) }, getPlayer: () => ({ _audio: el }), storage, toast: (m) => toasts.push(m) });
        fx.attach();
        el.src = 'kaona-stream:sc:1';
        el.load();
        await new Promise((r) => setTimeout(r, 10));
        globalThis.__kaonaFx();
        // Le lecteur voit son adresse de substitution, le moteur a reçu la vraie.
        assert.equal(el.src, 'kaona-stream:sc:1');
        assert.equal(sent.filter(([c]) => c === 'load').at(-1)[1].src, real['kaona-stream:sc:1']);
        assert.deepEqual(clocks.at(-1), { rate: 1 / 100, scale: 100 });
        // Un flux HLS : le moteur le refuse en nommant l'adresse qu'il a.
        globalThis.__kaonaStretch({ src: real['kaona-stream:sc:1'], ok: false, max: 32 });
        assert.deepEqual(clocks.at(-1), { rate: 1 / 32, scale: 32 });
        assert.equal(toasts.length, 1);
        assert.match(fx.stretchState().note, /32/);
        // Le titre suivant, un fichier MP3 : en préparation, puis étiré comme demandé.
        el.src = 'kaona-stream:sc:2';
        el.load();
        await new Promise((r) => setTimeout(r, 10));
        assert.equal(fx.stretchState().note, '');
        globalThis.__kaonaStretch({ src: real['kaona-stream:sc:2'], ok: true, max: 32, preparing: true });
        assert.deepEqual(clocks.at(-1), { rate: 1 / 100, scale: 100 });
        assert.match(fx.stretchState().note, /Préparation/);
        globalThis.__kaonaStretch({ src: real['kaona-stream:sc:2'], ok: true, max: 32, preparing: false });
        assert.equal(fx.stretchState().note, '');
        assert.equal(toasts.length, 1);
        delete globalThis.__kaonaStretch;
    });

    await test('effets iPhone : rien avant la réponse du moteur, puis la section et l’horloge', () => {
        const sent = [];
        const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args]), class {});
        const clocks = [];
        el.setClock = ((orig) => function (c) { clocks.push(c); return orig.call(this, c); })(el.setClock);
        const storage = memoryStorage();
        storage.setItem('kaona:speed', JSON.stringify({ preset: 'sped' }));
        const fx = createNativeFx({ platform: { os: 'ios', audioCommand: (cmd, args) => sent.push([cmd, args]) }, getPlayer: () => ({ _audio: el }), storage });
        fx.attach();
        // Pas de titre : rien d'envoyé (le moteur prendrait l'écran verrouillé).
        assert.equal(sent.filter(([c]) => c === 'fx').length, 0);
        el.src = 'https://x.test/a.mp3';
        assert.deepEqual(sent.filter(([c]) => c === 'fx').map(([, a]) => a.rate), [1.2]);
        // Une version sans KaonaFx ne répond pas : pas de section, horloge intacte.
        assert.equal(fx.supported, false);
        assert.equal(clocks.length, 0);
        globalThis.__kaonaFx();
        assert.equal(fx.supported, true);
        assert.deepEqual(clocks.at(-1), { rate: 1.2, scale: 1 });
        fx.setPreset('stretched');
        assert.deepEqual(clocks.at(-1), { rate: 1 / 8, scale: 8 });
        assert.equal(JSON.parse(storage.getItem('kaona:speed')).preset, 'stretched');
        // Le bureau et le navigateur : rien (desktop-fx.js s'en charge).
        const other = createNativeFx({ platform: { os: 'windows', audioCommand: () => assert.fail('pas sur le bureau') }, getPlayer: () => ({ _audio: el }), storage });
        other.attach();
        assert.equal(other.supported, false);
    });

    await test('effets Android : même commande, étirement limité à 10× (Sonic)', () => {
        const sent = [];
        const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args]), class {});
        const clocks = [];
        el.setClock = ((orig) => function (c) { clocks.push(c); return orig.call(this, c); })(el.setClock);
        const storage = memoryStorage();
        storage.setItem('kaona:speed', JSON.stringify({ preset: 'stretched', stretch: 50 }));
        const fx = createNativeFx({ platform: { os: 'android', audioCommand: (cmd, args) => sent.push([cmd, args]) }, getPlayer: () => ({ _audio: el }), storage });
        fx.attach();
        el.src = 'https://x.test/a.mp3';
        const a = sent.filter(([c]) => c === 'fx').at(-1)[1];
        assert.equal(a.rate, 0.1);
        assert.equal(a.stretch, 10);
        assert.equal(a.smear, true);
        assert.equal(fx.kind, 'android');
        assert.equal(fx.stretchMax, 10);
        globalThis.__kaonaFx();
        assert.equal(fx.supported, true);
        assert.deepEqual(clocks.at(-1), { rate: 0.1, scale: 10 });
    });

    await test('effets iPhone : la barre suit la vitesse et l’étirement (native-audio.js)', async () => {
        const sent = [];
        const el = new NativeAudioElement((cmd, args) => sent.push([cmd, args]), class {});
        el.src = 'https://x.test/b.mp3';
        globalThis.__kaonaAudio({ types: ['loadedmetadata', 'durationchange', 'canplay'], src: el.src, t: 0, d: 180, ready: 4, paused: true });
        assert.equal(el.duration, 180);
        // Étiré 8 fois : 3 min deviennent 24 min, la position compte étiré.
        el.setClock({ rate: 1 / 8, scale: 8 });
        assert.equal(el.duration, 1440);
        globalThis.__kaonaAudio({ types: ['timeupdate'], src: el.src, t: 30, d: 180, ready: 4, paused: true });
        assert.equal(el.currentTime, 240);
        // Un déplacement sur la barre arrive au moteur dans le temps du titre.
        el.currentTime = 800;
        assert.deepEqual(sent.at(-1), ['seek', { t: 100 }]);
        assert.equal(el.currentTime, 800);
        // En lecture, entre deux messages du moteur, la position avance à sa vitesse.
        el.setClock({ rate: 0.5, scale: 1 });
        await el.play();
        globalThis.__kaonaAudio({ types: ['playing'], src: el.src, t: 10, d: 180, ready: 4, paused: false });
        const t0 = el.currentTime;
        await new Promise((r) => setTimeout(r, 120));
        const moved = el.currentTime - t0;
        assert.ok(moved > 0.03 && moved < 0.2, `avance à la moitié du temps réel (${moved})`);
        el.pause();
        assert.deepEqual(sent.at(-1), ['pause', undefined]);
        // Étiré 200 fois (KaonaStretch) : 3 min deviennent 10 h, la barre et les
        // déplacements restent justes.
        el.setClock({ rate: 1 / 200, scale: 200 });
        assert.equal(el.duration, 36000);
        globalThis.__kaonaAudio({ types: ['timeupdate'], src: el.src, t: 30.25, d: 180, ready: 4, paused: true });
        assert.equal(el.currentTime, 6050);
        el.currentTime = 20000;
        assert.deepEqual(sent.at(-1), ['seek', { t: 100 }]);
        await el.play();
        globalThis.__kaonaAudio({ types: ['playing'], src: el.src, t: 100, d: 180, ready: 4, paused: false });
        const s0 = el.currentTime;
        await new Promise((r) => setTimeout(r, 120));
        const crept = el.currentTime - s0;
        assert.ok(crept > 0.05 && crept < 0.4, `la barre étirée avance au rythme du temps réel (${crept})`);
        el.pause();
        // Revenu à la normale : tout comme avant.
        el.setClock({ rate: 1, scale: 1 });
        assert.equal(el.duration, 180);
    });

    await test('effets : le curseur de vitesse est à sa place au-dessus de ×1 (min et max avant la valeur)', async () => {
        // Chromium borne une valeur posée avant min et max à 0–100 : à ×1,2
        // (« Sped up »), le curseur restait dessiné à ×1. Une fausse page qui
        // fait de même.
        const ranges = [];
        const fakeEl = (tag) => {
            const el = {
                tagName: tag.toUpperCase(), children: [], dataset: {}, className: '', textContent: '',
                classList: { toggle() {} },
                attrs: {},
                setAttribute(k, v) {
                    if (k === 'value' && el.attrs.type === 'range') {
                        const lo = Number(el.attrs.min ?? 0), hi = Number(el.attrs.max ?? 100);
                        el.value = String(Math.min(hi, Math.max(lo, Number(v))));
                    }
                    el.attrs[k] = v;
                    if (k === 'type' && v === 'range') ranges.push(el);
                },
                addEventListener() {},
                append(...c) { el.children.push(...c); },
                replaceChildren(...c) { el.children = c; },
            };
            return el;
        };
        const before = { document: globalThis.document, Node: globalThis.Node };
        globalThis.Node = class {};
        globalThis.document = { createElement: fakeEl, createTextNode: (t) => ({ textContent: String(t) }) };
        try {
            const { fxSection } = await import('../src/app/fx-view.js');
            const st = { preset: 'sped', rate: 1.2, reverb: false, keepPitch: false, stretch: 8, wet: 0.5, window: 0.4 };
            fxSection({ fx: { supported: true, kind: 'android', stretchMax: 10, active: true, state: () => st, onChange: () => () => {} } });
            const speed = ranges.find((r) => r.attrs['aria-label'] === 'Vitesse');
            assert.ok(speed, 'curseur de vitesse');
            assert.equal(speed.value, '120');
        } finally {
            for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
        }
    });
}
