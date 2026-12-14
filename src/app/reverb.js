// The hall behind « Slowed + reverb » and « Stretched » on the desktop, plus
// the « Club outside » (behind the door) acoustic stage from Uppwind Music
// Player (music-speed.js). It lives in audio-output.js's graph, in parallel
// with the dry sound:
//
//   bus (after the equalizer) ─┬─ tail (the direct level) ──────────────── end
//                              ├─ inp → highpass → convolver → wet ─────── end
//                              └─ clubChain (24 dB/oct wall LP + sub bump
//                                 + corridor IR) ───────────────────────── end
//
// The highpass (160 Hz) keeps the bass out of the hall, where it only blurs.
// Off, the wet level falls to 0 and the bus lets the hall go 1.2 s later:
// cutting it at once would click, and a convolver that hears nothing costs
// nothing. The impulse comes from a seeded generator, so the hall is the same
// on every launch, and the same as the iPhone's (KaonaFx.swift draws it alike).

import { clubParams } from './native-fx.js';

const TAU = 0.08;
const LET_GO_MS = 1200;

/// Stereo dark hall impulse response (3.2 s, 18 ms pre-delay, 6 ms attack,
/// low-pass sweeping from 9 kHz down to 1.5 kHz, seeded PRNG), peak at 0.9.
export function impulse(sr) {
    const s = sr > 0 ? sr : 48000;
    const duree = 3.2, pre = 0.018, attaque = 0.006, pente = 3.2;
    const n = Math.round(s * duree), p0 = Math.round(s * pre), na = Math.max(1, Math.round(s * attaque));
    const out = [new Float32Array(n), new Float32Array(n)];
    let graine = 0x2545f491;
    const alea = () => { graine ^= graine << 13; graine ^= graine >>> 17; graine ^= graine << 5; return ((graine >>> 0) / 4294967296) * 2 - 1; };
    let m = 0;
    for (let c = 0; c < 2; c++) {
        const d = out[c];
        let lp = 0;
        for (let i = p0; i < n; i++) {
            const t = (i - p0) / (n - p0);
            const fc = 9000 * Math.pow(1500 / 9000, t);
            const a = Math.exp((-2 * Math.PI * fc) / s);
            lp = (1 - a) * alea() + a * lp;
            const v = lp * Math.pow(1 - t, pente) * Math.min(1, (i - p0) / na);
            d[i] = v;
            if (Math.abs(v) > m) m = Math.abs(v);
        }
    }
    const k = m > 0 ? 0.9 / m : 0;
    for (let c = 0; c < 2; c++) {
        const d = out[c];
        for (let i = 0; i < n; i++) d[i] = Number.isFinite(d[i] * k) ? d[i] * k : 0;
    }
    return out;
}

/// Stereo heavy-wall / corridor impulse response for « Club outside » (1.6 s,
/// 14 ms pre-delay, 4 ms attack, low-pass sweeping from 420 Hz down to 140 Hz,
/// steep decay 4.2, peak at 0.9).
export function clubImpulse(sr) {
    const s = sr > 0 ? sr : 48000;
    const duree = 1.6, pre = 0.014, attaque = 0.004, pente = 4.2;
    const n = Math.round(s * duree), p0 = Math.round(s * pre), na = Math.max(1, Math.round(s * attaque));
    const out = [new Float32Array(n), new Float32Array(n)];
    let graine = 0x517cc1b7;
    const alea = () => { graine ^= graine << 13; graine ^= graine >>> 17; graine ^= graine << 5; return ((graine >>> 0) / 4294967296) * 2 - 1; };
    let m = 0;
    for (let c = 0; c < 2; c++) {
        const d = out[c];
        let lp = 0;
        for (let i = p0; i < n; i++) {
            const t = (i - p0) / (n - p0);
            const fc = 420 * Math.pow(140 / 420, t);
            const a = Math.exp((-2 * Math.PI * fc) / s);
            lp = (1 - a) * alea() + a * lp;
            const v = lp * Math.pow(1 - t, pente) * Math.min(1, (i - p0) / na);
            d[i] = v;
            if (Math.abs(v) > m) m = Math.abs(v);
        }
    }
    const k = m > 0 ? 0.9 / m : 0;
    for (let c = 0; c < 2; c++) {
        const d = out[c];
        for (let i = 0; i < n; i++) d[i] = Number.isFinite(d[i] * k) ? d[i] * k : 0;
    }
    return out;
}

// A gain glides (no click when a preset changes while the song plays); a
// context that cannot schedule takes the value at once.
const smooth = (p, v, t) => {
    try { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, TAU); } catch { p.value = v; }
};
const level = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);

/// The reverb on audio-output.js's graph (`g` is audioOut.graph(), or null
/// when there is none: then nothing happens). `later`/`cancel` are the timers,
/// replaceable for the tests.
export function createReverb({ later = (fn, ms) => setTimeout(fn, ms), cancel = (id) => clearTimeout(id) } = {}) {
    let rv = null;          // { ctx, inp, hp, conv, wet, bus (connected to inp, or null) }
    let cl = null;          // { ctx, inp, hpSub, subBump, mudDip, lp1, lp2, dry, conv, wet, bus }
    let on = false;
    let clubOn = false;
    let timer = null;
    let clubTimer = null;
    let last = null;        // the last graph seen, whose direct level dispose() puts back

    const stopTimer = () => { if (timer != null) { cancel(timer); timer = null; } };
    const stopClubTimer = () => { if (clubTimer != null) { cancel(clubTimer); clubTimer = null; } };

    function unplug(r) {
        if (r && r.bus) { try { r.bus.disconnect(r.inp); } catch { /* already gone */ } r.bus = null; }
    }

    function drop() {
        stopTimer();
        stopClubTimer();
        if (rv) {
            unplug(rv);
            try { rv.wet.disconnect(); } catch { /* already gone */ }
            rv = null;
        }
        if (cl) {
            unplug(cl);
            try { cl.dry.disconnect(); } catch { /* already gone */ }
            try { cl.wet.disconnect(); } catch { /* already gone */ }
            cl = null;
        }
    }

    // Once per AudioContext: the convolver's buffer is 3.2 s of stereo, drawn
    // and normalized once (normalize before the buffer, or it is not applied).
    function build(g) {
        const c = g.ctx;
        const inp = c.createGain();
        const hp = c.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 160;
        hp.Q.value = 0.7;
        const conv = c.createConvolver();
        conv.normalize = true;
        const ir = impulse(c.sampleRate);
        const buf = c.createBuffer(2, ir[0].length, c.sampleRate);
        for (let k = 0; k < 2; k++) buf.getChannelData(k).set(ir[k]);
        conv.buffer = buf;
        const wet = c.createGain();
        wet.gain.value = 0;
        inp.connect(hp);
        hp.connect(conv);
        conv.connect(wet);
        wet.connect(g.end);
        return { ctx: c, inp, hp, conv, wet, bus: null };
    }

    function buildClub(g, door = 0.35) {
        const c = g.ctx;
        const cp = clubParams(door);
        const inp = c.createGain();
        const hpSub = c.createBiquadFilter();
        hpSub.type = 'highpass';
        hpSub.frequency.value = 28;
        hpSub.Q.value = 0.7;
        const subBump = c.createBiquadFilter();
        subBump.type = 'peaking';
        subBump.frequency.value = 68;
        subBump.Q.value = 1.35;
        subBump.gain.value = cp.subGainDb;
        const mudDip = c.createBiquadFilter();
        mudDip.type = 'peaking';
        mudDip.frequency.value = 360;
        mudDip.Q.value = 1.1;
        mudDip.gain.value = cp.midCutDb;
        const lp1 = c.createBiquadFilter();
        lp1.type = 'lowpass';
        lp1.frequency.value = cp.lp1Hz;
        lp1.Q.value = cp.lp1Q;
        const lp2 = c.createBiquadFilter();
        lp2.type = 'lowpass';
        lp2.frequency.value = cp.lp2Hz;
        lp2.Q.value = cp.lp2Q;
        const dry = c.createGain();
        dry.gain.value = 0;
        const conv = c.createConvolver();
        conv.normalize = true;
        const ir = clubImpulse(c.sampleRate);
        const buf = c.createBuffer(2, ir[0].length, c.sampleRate);
        for (let k = 0; k < 2; k++) buf.getChannelData(k).set(ir[k]);
        conv.buffer = buf;
        const wet = c.createGain();
        wet.gain.value = 0;
        inp.connect(hpSub);
        hpSub.connect(subBump);
        subBump.connect(mudDip);
        mudDip.connect(lp1);
        lp1.connect(lp2);
        lp2.connect(dry);
        dry.connect(g.end);
        lp2.connect(conv);
        conv.connect(wet);
        wet.connect(g.end);
        return { ctx: c, inp, hpSub, subBump, mudDip, lp1, lp2, dry, conv, wet, bus: null };
    }

    function apply(g, { on: want = false, wet = 0, direct = 1, club: wantClub = false, door = 0.35 } = {}) {
        on = !!want;
        clubOn = !!wantClub;
        if (!g || !g.ctx) return;
        last = g;
        // Another context (the graph was built again): the old hall belongs to it.
        if ((rv && rv.ctx !== g.ctx) || (cl && cl.ctx !== g.ctx)) drop();
        if (on && !rv) {
            try { rv = build(g); } catch { rv = null; }
        }
        if (clubOn && !cl) {
            try { cl = buildClub(g, door); } catch { cl = null; }
        }
        const t = g.ctx.currentTime || 0;
        stopTimer();
        stopClubTimer();
        if (rv) {
            if (on && !rv.bus) { g.bus.connect(rv.inp); rv.bus = g.bus; }
            smooth(rv.wet.gain, on ? level(wet, 0) : 0, t);
            if (!on && rv.bus) {
                const r = rv;
                timer = later(() => {
                    timer = null;
                    if (!on && rv === r) unplug(r);
                }, LET_GO_MS);
            }
        }
        if (cl) {
            const cp = clubParams(door);
            smooth(cl.subBump.gain, cp.subGainDb, t);
            smooth(cl.mudDip.gain, cp.midCutDb, t);
            smooth(cl.lp1.frequency, cp.lp1Hz, t);
            smooth(cl.lp1.Q, cp.lp1Q, t);
            smooth(cl.lp2.frequency, cp.lp2Hz, t);
            smooth(cl.lp2.Q, cp.lp2Q, t);
            if (clubOn && !cl.bus) { g.bus.connect(cl.inp); cl.bus = g.bus; }
            smooth(cl.dry.gain, clubOn ? cp.dryGain : 0, t);
            smooth(cl.wet.gain, clubOn ? cp.wetGain : 0, t);
            if (!clubOn && cl.bus) {
                const cNode = cl;
                clubTimer = later(() => {
                    clubTimer = null;
                    if (!clubOn && cl === cNode) unplug(cNode);
                }, LET_GO_MS);
            }
        }
        if (g.tail) {
            const targetDirect = clubOn && cl ? 0 : (on && rv ? level(direct, 1) : 1);
            smooth(g.tail.gain, targetDirect, t);
        }
    }

    function dispose() {
        on = false;
        clubOn = false;
        drop();
        if (last && last.tail) smooth(last.tail.gain, 1, last.ctx.currentTime || 0);
        last = null;
    }

    return { apply, dispose };
}
