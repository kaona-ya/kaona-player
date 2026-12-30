// « FM », the sound of a radio station's transmitter: the song brought to one working level, its bass, its middle and
// its top held by a compressor each, a little presence, then a limiter and a soft edge. What comes out is as loud as
// what went in (measured ten times a second, as the ear weighs it): the sound gets denser, not louder. It stands in
// audio-output.js's graph, after the equalizer and « Glue ». Its figures and pure parts are in eq-core.js.

import { FM, fmClip, fmDriveStep, fmMatchStep, dbOfSamples } from './eq-core.js';

const lin = (db) => Math.pow(10, db / 20);

export function createFmStage(ctx) {
    const gain = (v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    const filter = (type, f, q = 0.707, db = 0) => {
        const b = ctx.createBiquadFilter();
        b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = db;
        return b;
    };
    const comp = ({ threshold, knee, ratio, attack, release }) => {
        const c = ctx.createDynamicsCompressor();
        for (const [k, v] of Object.entries({ threshold, knee, ratio, attack, release })) c[k].value = v;
        return c;
    };
    const chain = (...nodes) => { for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]); return nodes[nodes.length - 1]; };
    // Two in a row make one steep slope (24 dB an octave), the two sides of a cut adding up flat.
    const steep = (type, f) => [filter(type, f, -3.01), filter(type, f, -3.01)];

    const input = gain();
    const drive = gain();
    const sum = gain();
    const output = gain(lin(-6));
    const bands = [];
    const band = (from, cuts, set) => { const c = comp(set); chain(from, ...cuts, c, gain(set.gain), sum); bands.push(c); };

    const low = filter('lowshelf', 85, 0.707, 3);
    const mud = filter('peaking', 320, 0.8, -1.5);
    chain(input, drive, low, mud);
    const above = chain(mud, ...steep('highpass', FM.cuts[0]));
    band(mud, steep('lowpass', FM.cuts[0]), FM.low);
    band(above, steep('lowpass', FM.cuts[1]), FM.mid);
    band(above, steep('highpass', FM.cuts[1]), FM.high);
    const edge = ctx.createWaveShaper();
    edge.curve = fmClip(4097);
    edge.oversample = '2x';
    const last = chain(sum, filter('peaking', 2600, 0.7, 1.1), filter('highshelf', 9500, 0.707, 2.5), comp(FM.limit), gain(FM.limit.gain), edge);
    last.connect(output);

    // The two loudnesses, weighed as the ear does (its top raised, its deep bass out).
    const ear = (from) => {
        const a = ctx.createAnalyser();
        a.fftSize = 8192;
        chain(from, filter('highshelf', 1500, 0.707, 4), filter('highpass', 38, 0.5), a);
        const buf = new Float32Array(a.fftSize);
        return () => { a.getFloatTimeDomainData(buf); return dbOfSamples(buf); };
    };
    const [before, after] = [ear(input), ear(last)];
    let timer = null;
    let [driveDb, matchDb] = [0, -6];
    function listen() {
        const db = before();
        driveDb = fmDriveStep(driveDb, db);
        matchDb = fmMatchStep(matchDb, db, after());
        drive.gain.setTargetAtTime(lin(driveDb), ctx.currentTime, 0.2);
        output.gain.setTargetAtTime(lin(matchDb), ctx.currentTime, 0.08);
    }
    return {
        input, output,
        start() { if (!timer) timer = setInterval(listen, 100); },
        stop() { clearInterval(timer); timer = null; },
        /// How much the middle band holds back, in dB.
        reductionDb: () => Math.abs(Number(bands[1].reduction) || 0),
        levels: () => ({ before: before(), after: after(), driveDb, matchDb }),
    };
}
