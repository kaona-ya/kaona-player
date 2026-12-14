// « Suivre ma foulée » without a phone (src/app/stride-core.js, stride.js): the
// curve from the cadence to the speed, the glide on written sequences (slow
// jog, steady, sprint, stop, odd samples), and the page's side against an
// engine played here: the `stride` command, native-fx.js driven, the user's
// own speed back. Run by scripts/check.mjs.
//
// `runs` are also what scripts/check-stride-swift.mjs plays to the iPhone's
// glide (KaonaStrideGlide) on the Mac, to compare.

import assert from 'node:assert/strict';
import { DEFAULTS, LIMITS, SENSES, HOLD, cleanStride, curve, speedAt, zoneOf, walkBelow, createGlide, engineArgs } from '../src/app/stride-core.js';

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/// A run written as the phone's words in time (`said`: [seconds, cadence] one
/// after the other; null for its silence, 'pause' for its word that the runner
/// stopped): ['s', t, cadence] a cadence said, every 2.5 s, ['p', t] « paused »,
/// ['t', t] a step of the glide, every half second.
export function script({ said, tick = 0.5, every = 2.5 }) {
    const events = [];
    let t = 0;
    let lastSaid = -Infinity;
    for (const [seconds, cadence] of said) {
        const end = t + seconds;
        if (cadence === 'pause') events.push(['p', t]);
        for (; t < end - 1e-9; t += tick) {
            if ((typeof cadence === 'function' || typeof cadence === 'number') && t - lastSaid >= every - 1e-9) {
                events.push(['s', t, typeof cadence === 'function' ? cadence(t) : cadence]);
                lastSaid = t;
            }
            events.push(['t', t]);
        }
    }
    return events;
}

/// The run played to the glide: one line per step.
export function play({ settings = null, start = 1, said, events = script({ said }) }) {
    const args = engineArgs(settings);
    const glide = createGlide({ points: args.points, tau: args.tau, hold: args.hold, jump: args.jump, start });
    const out = [];
    for (const [kind, t, c] of events) {
        if (kind === 's') glide.sample(t, c);
        else if (kind === 'p') glide.stopped(t);
        else {
            const s = glide.step(t);
            out.push({ t, speed: s.speed, target: s.target, cadence: s.cadence });
        }
    }
    return out;
}

/// A noise that is the same each time (xorshift), -1 to 1.
function noise(seed = 0x2545f491) {
    let g = seed >>> 0;
    return () => {
        g ^= g << 13; g >>>= 0;
        g ^= g >>> 17;
        g ^= g << 5; g >>>= 0;
        return g / 4294967296 * 2 - 1;
    };
}

const steepest = (lines) => lines.reduce((m, l, i) => (i ? Math.max(m, Math.abs(l.speed - lines[i - 1].speed)) : 0), 0);
const last = (lines) => lines[lines.length - 1];

/// The written sequences, by name.
export const runs = () => {
    const wobble = noise();
    const odd = noise(0x9e3779b9);
    return {
        slowJog: { said: [[60, 148]] },
        steady: { said: [[40, 161], [40, 159], [40, 162]] },
        sprint: { said: [[30, 160], [45, 196]] },
        stop: { said: [[40, 176], [40, null]] },
        pause: { said: [[40, 176], [30, 'pause']] },
        outlier: { said: [[20, 160], [2.5, 236], [30, 160]] },
        noisy: { said: [[120, () => 170 + 6 * wobble()]] },
        hectic: { said: [[120, () => (odd() > 0.8 ? 40 + 200 * Math.abs(odd()) : 166 + 4 * odd())]] },
        walk: { said: [[30, 168], [60, 104]] },
        whole: { start: 0.85, said: [[20, 104], [40, 146], [40, 160], [30, 174], [30, 198], [30, 150], [30, null]] },
        lively: { settings: { sense: 'lively', ref: 172, sprintAt: 190, slow: 0.85, fast: 1.2, sprint: 1.45 }, said: [[30, 172], [30, 158], [30, 184], [30, 199]] },
        soft: { settings: { sense: 'soft', keepPitch: true }, said: [[30, 160], [60, 196], [40, null]] },
    };
};

export async function strideTests(test) {
    await test('foulée : réglages bornés, sprint au-dessus de l’allure normale', () => {
        assert.deepEqual(cleanStride(null), { ...DEFAULTS });
        assert.deepEqual(cleanStride({ ref: 'x', slow: NaN, sense: 'fou' }), { ...DEFAULTS });
        assert.equal(cleanStride({ ref: 50 }).ref, LIMITS.ref[0]);
        assert.equal(cleanStride({ ref: 400 }).ref, LIMITS.ref[1]);
        // The sprint's threshold never under the normal cadence + 10.
        assert.equal(cleanStride({ ref: 180, sprintAt: 150 }).sprintAt, 190);
        assert.equal(cleanStride({ ref: 200, sprintAt: 400 }).sprintAt, 230);
        // The sprint is never slower than « quand j'accélère ».
        assert.equal(cleanStride({ fast: 1.25, sprint: 1.1 }).sprint, 1.25);
        assert.equal(cleanStride({ slow: 0.5 }).slow, 0.8);
        assert.equal(cleanStride({ slow: 1.2 }).slow, 1);
        assert.equal(cleanStride({ sprint: 3 }).sprint, 1.5);
        assert.equal(cleanStride({ keepPitch: 1 }).keepPitch, true);
        assert.equal(cleanStride({ ref: 163.6 }).ref, 164);
    });

    await test('foulée : la courbe (marche 1×, petite foulée lente, allure normale 1×, plus vite, sprint)', () => {
        const pts = curve(null);
        assert.deepEqual(pts, [[120, 1], [130, 0.9], [142, 0.9], [157, 1], [163, 1], [178, 1.15], [185, 1.15], [190, 1.3]]);
        const at = (c) => speedAt(pts, c);
        // Standing, walking: the song as it is.
        for (const c of [0, 60, 104, 120]) assert.equal(at(c), 1, `à ${c}`);
        // A slow jog: a little slower, never under the bound.
        assert.equal(at(136), 0.9);
        assert.ok(near(at(148), 0.94), String(at(148)));
        // « Mon allure normale » and a few steps around it: exactly 1×.
        for (const c of [157, 160, 163]) assert.equal(at(c), 1, `à ${c}`);
        // Faster: quicker, up to the fast bound; the sprint past its threshold.
        assert.ok(near(at(170), 1 + 0.15 * 7 / 15), String(at(170)));
        assert.equal(at(180), 1.15);
        assert.equal(at(185), 1.15);
        assert.equal(at(190), 1.3);
        assert.equal(at(240), 1.3);
        assert.equal(walkBelow(cleanStride(null)), 120);
        // Whatever the settings: the cadences rise, the speed stays within the
        // user's bounds, and never jumps from one step per minute to the next.
        for (const sense of Object.keys(SENSES)) {
            for (const ref of [120, 133, 160, 187, 200]) {
                for (const gap of [10, 14, 25, 60]) {
                    for (const [slow, fast, sprint] of [[0.9, 1.15, 1.3], [0.8, 1.3, 1.5], [1, 1, 1], [0.95, 1.05, 1.05]]) {
                        const cfg = cleanStride({ sense, ref, sprintAt: ref + gap, slow, fast, sprint });
                        const p = curve(cfg);
                        const tag = JSON.stringify(cfg);
                        for (let i = 1; i < p.length; i++) assert.ok(p[i][0] > p[i - 1][0], `cadences croissantes ${tag}`);
                        let before = speedAt(p, 0);
                        assert.equal(before, 1, tag);
                        for (let c = 1; c <= 260; c++) {
                            const v = speedAt(p, c);
                            assert.ok(v >= cfg.slow - 1e-12 && v <= cfg.sprint + 1e-12, `bornes à ${c} ${tag}`);
                            assert.ok(Math.abs(v - before) <= 0.101, `saut à ${c} ${tag}`);
                            if (c > cfg.ref) assert.ok(v >= before - 1e-12, `monte après l’allure normale, à ${c} ${tag}`);
                            before = v;
                        }
                        assert.equal(speedAt(p, cfg.ref), 1, `1× à l’allure normale ${tag}`);
                        assert.equal(speedAt(p, 260), cfg.sprint, tag);
                    }
                }
            }
        }
        // A reference of one's own (« C'est mon allure normale »).
        assert.equal(speedAt(curve({ ref: 172, sprintAt: 197 }), 172), 1);
        assert.equal(speedAt(curve({ ref: 172, sprintAt: 197 }), 160), 0.9 + 0.1 * 6 / 15);
        assert.equal(speedAt([], 150), 1);
    });

    await test('foulée : ce que fait le coureur, pour l’écran', () => {
        const z = (c) => zoneOf(null, c);
        assert.deepEqual([null, 0, 20, 100, 119, 120, 150, 157, 160, 163, 164, 184, 185, 220].map(z),
            ['still', 'still', 'still', 'walk', 'walk', 'slow', 'slow', 'steady', 'steady', 'steady', 'fast', 'fast', 'sprint', 'sprint']);
    });

    const all = runs();
    const lines = Object.fromEntries(Object.entries(all).map(([k, r]) => [k, play(r)]));

    await test('foulée : petite foulée, la musique ralentit un peu, sans à-coup', () => {
        const l = lines.slowJog;
        // The first word alone is not believed (it could be an odd one): 1× until the second.
        assert.ok(l.filter((x) => x.t < 2.5).every((x) => x.speed === 1));
        assert.ok(near(last(l).speed, 0.94), String(last(l).speed));
        for (let i = 1; i < l.length; i++) assert.ok(l[i].speed <= l[i - 1].speed + 1e-12, 'ne remonte pas');
        assert.ok(l.every((x) => x.speed >= 0.9));
        assert.ok(steepest(l) < 0.01, String(steepest(l)));
        // Two thirds of the way some four seconds after it is believed.
        const mid = l.find((x) => x.t === 6.5).speed;
        assert.ok(mid < 0.965 && mid > 0.955, String(mid));
    });

    await test('foulée : à l’allure normale, exactement 1×', () => {
        assert.ok(lines.steady.every((x) => x.speed === 1));
    });

    await test('foulée : le sprint monte au « speed-up » en glissant', () => {
        const l = lines.sprint;
        assert.ok(l.filter((x) => x.t < 32.5).every((x) => x.speed === 1), 'un seul mot ne suffit pas');
        assert.equal(last(l).speed, 1.3);
        assert.equal(last(l).cadence, 196);
        assert.ok(steepest(l) <= 0.3 * (1 - Math.exp(-0.5 / 4)) + 1e-9, String(steepest(l)));
        const at = (t) => l.find((x) => x.t === t).speed;
        assert.ok(at(36.5) > 1.18 && at(36.5) < 1.21, String(at(36.5)));
        assert.ok(at(45) > 1.28, String(at(45)));
        for (let i = 1; i < l.length; i++) assert.ok(l[i].speed >= l[i - 1].speed - 1e-12, 'ne redescend pas');
    });

    await test('foulée : arrêt, la dernière vitesse tient quelques secondes puis revient doucement à 1×', () => {
        const l = lines.stop;
        const running = l.find((x) => x.t === 39.5).speed;
        assert.ok(near(running, 1 + 0.15 * 13 / 15, 1e-6), String(running));
        // The phone last spoke at 37.5 s: its word stands 8 s more.
        assert.ok(l.filter((x) => x.t >= 40 && x.t <= 37.5 + HOLD).every((x) => near(x.speed, running, 1e-6)), 'tient');
        const after = l.filter((x) => x.t > 37.5 + HOLD);
        assert.equal(after[0].cadence, 0);
        for (let i = 1; i < after.length; i++) assert.ok(after[i].speed <= after[i - 1].speed + 1e-12);
        assert.ok(steepest(after) < 0.02, String(steepest(after)));
        assert.equal(last(l).speed, 1);
        assert.ok(after.find((x) => x.t === 50).speed > 1.03, 'pas d’un coup');
        // The phone saying « paused » does not wait for the silence.
        const p = lines.pause;
        assert.equal(p.find((x) => x.t === 40).cadence, 0);
        assert.ok(p.find((x) => x.t === 44).speed < 1.06);
        assert.equal(last(p).speed, 1);
    });

    await test('foulée : un mot aberrant seul est ignoré, le bruit ne fait pas trembler la vitesse', () => {
        assert.ok(lines.outlier.every((x) => x.speed === 1), 'un 236 isolé');
        const n = lines.noisy.filter((x) => x.t > 30);
        const lo = Math.min(...n.map((x) => x.speed)), hi = Math.max(...n.map((x) => x.speed));
        // 170 ± 6 steps a minute is ×1,01 to ×1,13 on the curve: the glide keeps it narrower.
        assert.ok(lo > 1.03 && hi < 1.12, `${lo} ${hi}`);
        assert.ok(steepest(lines.noisy) < 0.012, String(steepest(lines.noisy)));
        // One word in ten far away (40 to 240), the others around 166: it stays there.
        const h = lines.hectic.filter((x) => x.t > 20);
        assert.ok(h.every((x) => x.speed > 0.99 && x.speed < 1.08), `${Math.min(...h.map((x) => x.speed))} ${Math.max(...h.map((x) => x.speed))}`);
    });

    await test('foulée : en marche, retour à 1× ; une sortie entière', () => {
        assert.equal(last(lines.walk).speed, 1);
        assert.equal(last(lines.walk).cadence, 104);
        const w = lines.whole;
        const at = (t) => w.find((x) => x.t === t);
        assert.equal(w[0].speed, 0.85, 'part de la vitesse de l’utilisateur');
        assert.equal(at(19.5).speed, 1, 'marche');
        assert.ok(near(at(59.5).speed, 0.9 + 0.1 * 4 / 15, 1e-3), 'petite foulée');
        assert.equal(at(99.5).speed, 1, 'allure normale');
        assert.ok(near(at(129.5).speed, 1.11, 1e-3), 'plus vite');
        assert.ok(near(at(159.5).speed, 1.3, 1e-3), 'sprint');
        assert.ok(near(at(189.5).speed, 0.9 + 0.1 * 8 / 15, 2e-3), 'récupération');
        assert.equal(last(w).speed, 1, 'arrêt');
        assert.ok(steepest(w) < 0.045, String(steepest(w)));
        assert.ok(w.every((x) => x.speed >= 0.85 && x.speed <= 1.3));
        // « Vive » gets there sooner than « Douce », and with fewer steps a minute.
        const quick = lines.lively, slowOne = lines.soft;
        assert.ok(near(last(quick).speed, 1.45, 1e-3));
        assert.ok(quick.find((x) => x.t === 59.5).speed < 0.86, String(quick.find((x) => x.t === 59.5).speed));
        assert.ok(slowOne.find((x) => x.t === 40).speed < lines.sprint.find((x) => x.t === 40).speed);
    });

    await test('foulée : nouveaux réglages en route, la vitesse ne saute pas', () => {
        const a = engineArgs(null);
        const g = createGlide({ points: a.points, tau: a.tau });
        for (let t = 0; t <= 40; t += 0.5) { if (t % 2.5 === 0) g.sample(t, 172); g.step(t); }
        const before = g.step(40.5).speed;
        const b = engineArgs({ ref: 172 });
        g.tune({ points: b.points, tau: b.tau });
        const s = g.step(41);
        assert.equal(s.target, 1);
        assert.ok(Math.abs(s.speed - before) < 0.02);
        // Bad words change nothing.
        g.sample(42, NaN); g.sample(42, -3); g.sample(42, 'x');
        assert.equal(g.step(42).cadence, 172);
    });

    await strideControllerTests(test);
}

function memoryStorage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
}

async function strideControllerTests(test) {
    const hadWindow = 'window' in globalThis;
    if (!hadWindow) globalThis.window = globalThis;
    const { createNativeFx } = await import('../src/app/native-fx.js');
    const { createStride } = await import('../src/app/stride.js');
    const { NativeAudioElement } = await import('../src/hosts/native-audio.js');

    function bench({ os = 'ios', simulator = false, saved = null, speed = null } = {}) {
        const sent = [];
        const platform = { os, mobile: true, nativeAudio: true, simulator, audioCommand: (cmd, args) => sent.push({ cmd, ...(args || {}) }) };
        const audio = new NativeAudioElement((cmd, args) => platform.audioCommand(cmd, args));
        const storage = memoryStorage();
        if (saved) storage.setItem('kaona:stride', JSON.stringify(saved));
        if (speed) storage.setItem('kaona:speed', JSON.stringify(speed));
        const fx = createNativeFx({ platform, getPlayer: () => ({ _audio: audio }), storage });
        delete globalThis.__kaonaFx;
        fx.attach();
        audio.src = 'https://ex.test/a.mp3';
        // The engine's answer to `fx`: it has the effects (the phones only).
        if (globalThis.__kaonaFx) globalThis.__kaonaFx();
        const toasts = [];
        const stride = createStride({ platform, fx, storage, toast: (m) => toasts.push(m), tr: (k) => k });
        stride.attach();
        const hear = globalThis.__kaonaStride;
        sent.length = 0;
        return { sent, platform, audio, storage, fx, stride, toasts, hear, of: (cmd) => sent.filter((m) => m.cmd === cmd) };
    }

    try {
        await test('foulée : cachée sans podomètre (ordinateur, Android, vieux moteur)', () => {
            for (const os of ['windows', 'android', 'macos', 'linux']) {
                const b = bench({ os });
                assert.equal(b.stride.available, false, os);
                assert.equal(b.stride.turnOn(), false, os);
                assert.equal(b.of('stride').length, 0, os);
            }
            // An iPhone whose engine says nothing (an older build), or has no pedometer.
            const old = bench();
            assert.equal(old.stride.available, false);
            assert.equal(old.stride.turnOn(), false);
            old.hear({ there: false, running: false });
            assert.equal(old.stride.available, false);
            old.hear({ there: true, running: false });
            assert.equal(old.stride.available, true);
            assert.equal(old.stride.on, false);
        });

        await test('foulée : activée, le moteur reçoit la courbe et conduit la vitesse ; l’arrêt rend le réglage de l’utilisateur', () => {
            const b = bench({ speed: { preset: 'slowed' } });
            b.hear({ there: true, running: false });
            assert.equal(b.fx.state().rate, 0.85);
            assert.equal(b.stride.turnOn(), true);
            assert.equal(b.stride.state().status, 'asking');
            // One word, `stride`, and no `fx`: the engine keeps the speed.
            assert.equal(b.of('fx').length, 0);
            const on = b.of('stride')[0];
            assert.equal(on.on, true);
            assert.deepEqual(on.points, curve(null));
            assert.equal(on.tau, 4);
            assert.equal(on.hold, 8);
            assert.equal(on.jump, 25);
            assert.equal(on.keepPitch, false);
            assert.equal(on.ref, 160);
            // It starts from the user's own speed, with their reverb, the pitch following.
            assert.deepEqual(on.fx, { rate: 0.85, keepPitch: false, reverb: true, wet: 0.35, direct: 0.85, smear: false, window: 0.4, stretch: 1 });
            assert.deepEqual(on.own, { rate: 0.85, keepPitch: false, reverb: true, wet: 0.35, direct: 0.85, smear: false, window: 0.4, stretch: 1 });
            assert.deepEqual(b.fx.driven, { rate: 0.85, keepPitch: false });
            // The engine says where it is: the screen and the clock follow, nothing is sent back.
            b.sent.length = 0;
            b.hear({ state: 'on', cadence: 171.4, pace: 331, speed: 1.08 });
            let st = b.stride.state();
            assert.equal(st.status, 'on');
            assert.equal(st.cadence, 171.4);
            assert.equal(st.speed, 1.08);
            assert.equal(st.zone, 'fast');
            assert.equal(b.fx.driven.rate, 1.08);
            assert.equal(b.audio._rate, 1.08);
            assert.equal(b.sent.length, 0);
            // The user's own setting is kept as it was.
            assert.equal(b.fx.state().rate, 0.85);
            assert.equal(JSON.parse(b.storage.getItem('kaona:speed')).preset, 'slowed');
            // A change of the user's sound while driven goes with `stride`, never `fx`.
            b.fx.setReverb(false);
            assert.equal(b.of('fx').length, 0);
            assert.equal(b.of('stride')[0].fx.reverb, false);
            assert.equal(b.of('stride')[0].fx.rate, 1.08);
            assert.equal(b.of('stride')[0].own.rate, 0.85);
            // Off: one word carries the user's own speed, and the page says it too.
            b.sent.length = 0;
            b.stride.turnOff();
            assert.deepEqual(b.of('stride'), [{ cmd: 'stride', on: false, own: { rate: 0.85, keepPitch: false, reverb: false, wet: 0.35, direct: 0.85, smear: false, window: 0.4, stretch: 1 } }]);
            assert.equal(b.of('fx')[0].rate, 0.85);
            assert.equal(b.fx.driven, null);
            assert.equal(b.audio._rate, 0.85);
            st = b.stride.state();
            assert.equal(st.on, false);
            assert.equal(st.cadence, null);
            // A late word from the engine: told off again, nothing driven.
            b.sent.length = 0;
            b.hear({ state: 'on', cadence: 170, speed: 1.07 });
            assert.equal(b.fx.driven, null);
            assert.deepEqual(b.of('stride').map((m) => m.on), [false]);
        });

        await test('foulée : « Stretched » attend, la hauteur gardée si on le veut', () => {
            const b = bench({ speed: { preset: 'stretched', stretch: 8 }, saved: { keepPitch: true } });
            b.hear({ there: true, running: false });
            b.stride.turnOn();
            const on = b.of('stride')[0];
            assert.deepEqual(on.fx, { rate: 1, keepPitch: true, reverb: false, wet: 0.35, direct: 0.85, smear: false, window: 0.4, stretch: 1 });
            assert.equal(on.own.smear, true);
            assert.equal(on.own.rate, 1 / 8);
            // The clock counts the song's own time while driven, stretched again after.
            assert.equal(b.audio._scale, 1);
            b.stride.turnOff();
            assert.equal(b.audio._scale, 8);
            assert.equal(b.of('fx').pop().smear, true);
        });

        await test('foulée : réglages gardés sur le téléphone, envoyés en route, « C’est mon allure normale »', () => {
            const b = bench({ saved: { ref: 150, sense: 'lively' } });
            b.hear({ there: true, running: false });
            assert.equal(b.stride.state().settings.ref, 150);
            assert.equal(b.stride.capture(), false, 'pas en route');
            b.stride.set({ fast: 1.2 });
            assert.equal(b.of('stride').length, 0, 'rien au moteur à l’arrêt');
            assert.equal(JSON.parse(b.storage.getItem('kaona:stride')).fast, 1.2);
            b.stride.turnOn();
            b.hear({ state: 'on', cadence: null, pace: null, speed: 1.001 });
            assert.equal(b.stride.capture(), false, 'pas de cadence');
            assert.equal(b.stride.state().zone, null);
            b.hear({ state: 'on', cadence: 167.6, pace: 340, speed: 1.2 });
            b.sent.length = 0;
            assert.equal(b.stride.capture(), true);
            const s = b.stride.state().settings;
            assert.equal(s.ref, 168);
            assert.equal(s.sprintAt, 168 + 35, 'le sprint reste aussi loin au-dessus');
            const said = b.of('stride')[0];
            assert.deepEqual(said.points, curve(s));
            assert.equal(said.fx.rate, 1.2, 'la vitesse en cours ne saute pas');
            assert.equal(said.tau, 2.5);
            b.stride.set({ keepPitch: true });
            assert.equal(b.of('stride').pop().keepPitch, true);
            assert.equal(b.fx.driven.keepPitch, true);
            // Walking: no reference from there.
            b.hear({ state: 'on', cadence: 96, pace: null, speed: 1 });
            assert.equal(b.stride.capture(), false);
            assert.equal(b.stride.state().zone, 'walk');
        });

        await test('foulée : refus de l’autorisation, arrêt tout seul, page relancée', () => {
            const b = bench();
            b.hear({ there: true, running: false });
            b.stride.turnOn();
            b.sent.length = 0;
            b.hear({ state: 'denied' });
            assert.equal(b.stride.state().status, 'denied');
            assert.equal(b.stride.on, false);
            assert.deepEqual(b.toasts, ['stride.denied']);
            assert.equal(b.fx.driven, null);
            assert.equal(b.of('fx').length, 1, 'le son de l’utilisateur redit au moteur');
            // Asked again: the engine answers again.
            assert.equal(b.stride.turnOn(), true);
            b.hear({ state: 'on', cadence: 160, speed: 1.001 });
            assert.equal(b.stride.state().status, 'on');
            // Twenty minutes without running: the engine stopped by itself.
            b.hear({ state: 'off' });
            assert.equal(b.stride.on, false);
            assert.deepEqual(b.toasts, ['stride.denied', 'stride.stoppedIdle']);
            // Its 'off' not heard (the page slept): back in front, the page asks.
            b.stride.turnOn();
            b.hear({ state: 'on', cadence: 160, speed: 1.001 });
            b.hear({ there: true, running: false });
            assert.equal(b.stride.on, false);
            assert.equal(b.fx.driven, null);
            // While the permission is being asked, « not running yet » changes nothing.
            b.stride.turnOn();
            b.hear({ there: true, running: false });
            assert.equal(b.stride.state().status, 'asking');
            b.stride.turnOff();
            // A page that started again while the engine ran: off, as the page shows.
            const c = bench();
            c.hear({ there: true, running: true });
            assert.deepEqual(c.of('stride').map((m) => m.on), [false]);
            assert.equal(c.stride.on, false);
            // The simulator's played cadence: nowhere else.
            assert.equal(c.stride.fake([[10, 160]]), false);
            const sim = bench({ simulator: true });
            sim.hear({ there: true, running: false });
            assert.equal(sim.stride.fake([[10, 160]]), true);
            assert.deepEqual(sim.of('stride'), [{ cmd: 'stride', fake: [[10, 160]] }]);
        });
    } finally {
        delete globalThis.__kaonaAudio;
        delete globalThis.__kaonaFx;
        delete globalThis.__kaonaStride;
        if (!hadWindow) delete globalThis.window;
    }
}
