// Pure math core for the Kaona Signature Equalizer & Glue stage:
//  - 61 log-spaced control points across 20 Hz .. 20 kHz (6 points/octave)
//  - Exact RBJ cookbook peaking-EQ magnitude response in dB
//  - Damped least-squares solver fitting 10-band (standard) or 31-band (1/3-octave)
//    filters to a drawn 61-point target curve
//  - Freehand pencil segment interpolation with Gaussian neighborhood smoothing
//  - Parametric node-to-curve synthesis
//  - Glue stage soft-clipping WaveShaper curve and auto-loudness makeup step

export const FREQ_MIN = 20;
export const FREQ_MAX = 20000;
export const FREQ_COUNT = 61;
export const GAIN_LIMIT = 15;
export const DEFAULT_SR = 48000;

export const F10 = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const F31 = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160,
  200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600,
  2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000,
  20000,
];

const LOG_SPAN = Math.log(FREQ_MAX / FREQ_MIN);

export function freqAt(i) {
  const t = Math.max(0, Math.min(1, i / (FREQ_COUNT - 1)));
  return FREQ_MIN * Math.exp(LOG_SPAN * t);
}

export function idxOfFreq(hz) {
  const f = Math.max(FREQ_MIN, Math.min(FREQ_MAX, Number(hz) || FREQ_MIN));
  return (Math.log(f / FREQ_MIN) / LOG_SPAN) * (FREQ_COUNT - 1);
}

export function clampGain(v, limit = GAIN_LIMIT) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-limit, Math.min(limit, n));
}

export function flatCurve() {
  return new Array(FREQ_COUNT).fill(0);
}

export function isFlatCurve(curve) {
  if (!Array.isArray(curve)) return true;
  return curve.every((v) => Math.abs(Number(v) || 0) < 0.05);
}

export function peakingOmega(f0, sr, Q) {
  const w0 = (2 * Math.PI * f0) / sr;
  const alpha = Math.sin(w0) / (2 * Q);
  return { w0, alpha, cosW0: Math.cos(w0) };
}

export function peakingMagDbFromOmega(w0, cosW0, alpha, gainDb, w) {
  if (Math.abs(gainDb) < 1e-6) return 0;
  const A = Math.pow(10, gainDb / 40);
  const b0 = 1 + alpha * A;
  const b1 = -2 * cosW0;
  const b2 = 1 - alpha * A;
  const a0 = 1 + alpha / A;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha / A;
  const cw = Math.cos(w);
  const c2 = Math.cos(2 * w);
  const sw = Math.sin(w);
  const s2 = Math.sin(2 * w);
  const nr = b0 + b1 * cw + b2 * c2;
  const ni = -(b1 * sw + b2 * s2);
  const dr = a0 + a1 * cw + a2 * c2;
  const di = -(a1 * sw + a2 * s2);
  const mag2 = (nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di);
  return 10 * Math.log10(Math.max(1e-18, mag2));
}

export function peakingMagDb(f0, gainDb, Q, freq, sr = DEFAULT_SR) {
  const { w0, cosW0, alpha } = peakingOmega(f0, sr, Q);
  const w = (2 * Math.PI * freq) / sr;
  return peakingMagDbFromOmega(w0, cosW0, alpha, gainDb, w);
}

export function cascadeMagDb(bands, freq, sr = DEFAULT_SR) {
  const w = (2 * Math.PI * freq) / sr;
  let sum = 0;
  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (!b || !b.gain) continue;
    const q = b.Q || 1.4;
    const { w0, cosW0, alpha } = peakingOmega(b.freq, sr, q);
    sum += peakingMagDbFromOmega(w0, cosW0, alpha, b.gain, w);
  }
  return sum;
}

function solveLinear(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    let max = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > max) { max = v; piv = r; }
    }
    if (max < 1e-12) continue;
    if (piv !== col) {
      const tmp = M[col];
      M[col] = M[piv];
      M[piv] = tmp;
    }
    const diag = M[col][col];
    for (let c = col; c <= n; c++) M[col][c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r][c] -= f * M[col][c];
    }
  }
  return M.map((row) => row[n]);
}

function fitToBands(curve, bandFreqs, Q, sr = DEFAULT_SR, lambda = 0.08, limit = GAIN_LIMIT) {
  const m = FREQ_COUNT;
  const n = bandFreqs.length;
  const y = new Array(m);
  for (let i = 0; i < m; i++) {
    y[i] = clampGain(curve && curve[i] !== undefined ? curve[i] : 0, limit);
  }
  const omegas = bandFreqs.map((f0) => peakingOmega(f0, sr, Q));
  const ws = new Array(m);
  for (let i = 0; i < m; i++) ws[i] = (2 * Math.PI * freqAt(i)) / sr;

  // Build normalized basis matrix B (m x n) where B[i][j] is response at freqAt(i) for +1 dB on band j
  const B = Array.from({ length: m }, () => new Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    const { w0, cosW0, alpha } = omegas[j];
    for (let i = 0; i < m; i++) {
      B[i][j] = peakingMagDbFromOmega(w0, cosW0, alpha, 1, ws[i]);
    }
  }

  // Normal equations (B^T B + lambda I) g = B^T y
  const BtB = Array.from({ length: n }, () => new Array(n).fill(0));
  const Bty = new Array(n).fill(0);
  for (let j = 0; j < n; j++) {
    for (let k = j; k < n; k++) {
      let s = 0;
      for (let i = 0; i < m; i++) s += B[i][j] * B[i][k];
      BtB[j][k] = s;
      BtB[k][j] = s;
    }
    BtB[j][j] += lambda;
    let sy = 0;
    for (let i = 0; i < m; i++) sy += B[i][j] * y[i];
    Bty[j] = sy;
  }

  const raw = solveLinear(BtB, Bty);
  return bandFreqs.map((freq, j) => ({
    freq,
    Q,
    gain: Math.round(clampGain(raw[j], limit) * 100) / 100,
  }));
}

export function fit(curve, sr = DEFAULT_SR) {
  return fitToBands(curve, F31, 4.318, sr, 0.08, GAIN_LIMIT);
}

export function fit10(curve, sr = DEFAULT_SR, freqs = F10, Q = 1.4, limit = 12) {
  return fitToBands(curve, freqs, Q, sr, 0.06, limit);
}

export function curveFromGains(gains, freqs = F10, sr = DEFAULT_SR, Q = 1.4) {
  const bands = freqs.map((freq, i) => ({
    freq,
    Q,
    gain: Number(gains && gains[i]) || 0,
  }));
  const out = new Array(FREQ_COUNT);
  for (let i = 0; i < FREQ_COUNT; i++) {
    out[i] = Math.round(clampGain(cascadeMagDb(bands, freqAt(i), sr), GAIN_LIMIT) * 100) / 100;
  }
  return out;
}

export function drawSegment(curve, i0, g0, i1, g1, smoothRadius = 2) {
  const next = Array.isArray(curve) && curve.length === FREQ_COUNT
    ? curve.slice()
    : flatCurve();
  const a = Math.max(0, Math.min(FREQ_COUNT - 1, Math.round(i0)));
  const b = Math.max(0, Math.min(FREQ_COUNT - 1, Math.round(i1)));
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const span = b - a;
  for (let idx = lo; idx <= hi; idx++) {
    const t = span === 0 ? 1 : (idx - a) / span;
    next[idx] = clampGain(g0 + (g1 - g0) * t);
  }
  if (smoothRadius > 0) {
    const copy = next.slice();
    const sLo = Math.max(0, lo - smoothRadius);
    const sHi = Math.min(FREQ_COUNT - 1, hi + smoothRadius);
    for (let idx = sLo; idx <= sHi; idx++) {
      let wSum = 0;
      let vSum = 0;
      for (let d = -smoothRadius; d <= smoothRadius; d++) {
        const k = idx + d;
        if (k < 0 || k >= FREQ_COUNT) continue;
        const w = Math.exp(-(d * d) / (2 * (smoothRadius * 0.7) ** 2));
        wSum += w;
        vSum += copy[k] * w;
      }
      if (wSum > 0) next[idx] = Math.round(clampGain(vSum / wSum) * 100) / 100;
    }
  }
  return next;
}

export function defaultNodes() {
  return [
    { freq: 60, gain: 0, q: 1.1 },
    { freq: 250, gain: 0, q: 1.2 },
    { freq: 1000, gain: 0, q: 1.2 },
    { freq: 4000, gain: 0, q: 1.2 },
    { freq: 12000, gain: 0, q: 1.1 },
  ];
}

export function curveFromNodes(nodes, sr = DEFAULT_SR) {
  if (!Array.isArray(nodes) || !nodes.length) return flatCurve();
  const bands = nodes.map((n) => ({
    freq: Math.max(FREQ_MIN, Math.min(FREQ_MAX, Number(n.freq) || 1000)),
    gain: clampGain(n.gain),
    Q: Math.max(0.3, Math.min(8, Number(n.q) || 1.2)),
  }));
  const out = new Array(FREQ_COUNT);
  for (let i = 0; i < FREQ_COUNT; i++) {
    out[i] = Math.round(clampGain(cascadeMagDb(bands, freqAt(i), sr)) * 100) / 100;
  }
  return out;
}

export function glueCurve(n = 4097) {
  const c = new Float32Array(n);
  const k = 1.6;
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

export function glueStep(currentMk, grDb) {
  const cur = Number.isFinite(currentMk) ? currentMk : 1.08;
  const gr = Math.max(0, Math.min(18, Math.abs(Number(grDb) || 0)));
  // Compensate ~55% of compressor gain reduction on top of base +0.65 dB glue trim
  const targetDb = 0.65 + gr * 0.55;
  const targetLin = Math.pow(10, Math.min(9, targetDb) / 20);
  const alpha = targetLin > cur ? 0.18 : 0.08;
  return cur + (targetLin - cur) * alpha;
}

// « FM » (fm-stage.js): where its three bands are cut, and what holds each.
export const FM = Object.freeze({
  cuts: [150, 4200],
  low: { threshold: -28, knee: 10, ratio: 2.8, attack: 0.008, release: 0.18, gain: 0.81 },
  mid: { threshold: -30, knee: 10, ratio: 2.8, attack: 0.005, release: 0.18, gain: 0.84 },
  high: { threshold: -32, knee: 10, ratio: 1.9, attack: 0.002, release: 0.1, gain: 0.8 },
  limit: { threshold: -20, knee: 5, ratio: 14, attack: 0.001, release: 0.12, gain: 0.7 },
});
const between = (v, a, b) => Math.min(b, Math.max(a, v));

/** Its last edge: untouched under 60 %, rounded above, never over 1. */
export function fmClip(n = 4097) {
  const c = new Float32Array(n);
  const [from, room] = [0.6, 0.36];
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    const a = Math.abs(x);
    c[i] = Math.sign(x) * (a <= from ? a : from + room * Math.tanh((a - from) / room));
  }
  return c;
}

/** The level of a stretch of sound, in dB; -Infinity for silence. */
export function dbOfSamples(buf) {
  let s = 0;
  for (const v of buf) s += v * v;
  return buf.length && s > 0 ? 10 * Math.log10(s / buf.length) : -Infinity;
}

/** The way in, eased towards the working level (-14 dB): a quiet song is held as a loud one is. A silence moves nothing. */
export function fmDriveStep(cur, inDb) {
  if (!Number.isFinite(inDb) || inDb < -50) return cur;
  return cur + (between(-14 - inDb, -6, 12) - cur) * 0.04;
}

/** The way out, eased towards the loudness that came in. */
export function fmMatchStep(cur, inDb, outDb) {
  if (!Number.isFinite(inDb) || !Number.isFinite(outDb) || inDb < -50 || outDb < -50) return cur;
  return cur + (between(inDb - outDb, -24, 10) - cur) * 0.15;
}

function makeCurve(fn) {
  const out = new Array(FREQ_COUNT);
  for (let i = 0; i < FREQ_COUNT; i++) {
    out[i] = Math.round(clampGain(fn(freqAt(i), i)) * 100) / 100;
  }
  return out;
}

export const SIGNATURE_CURVES = {
  flat: flatCurve(),
  warm: makeCurve((f) => {
    const x = Math.log2(f / 120);
    return 3.5 * Math.exp(-0.5 * x * x) - 1.8 / (1 + Math.exp(-(Math.log2(f / 5500)) * 2));
  }),
  air: makeCurve((f) => {
    return 4.5 / (1 + Math.exp(-Math.log2(f / 6000) * 2.2)) + 1.2 * Math.exp(-0.6 * Math.log2(f / 70) ** 2);
  }),
  club: makeCurve((f) => {
    const bass = 5.5 * Math.exp(-0.65 * Math.log2(f / 65) ** 2);
    const mud = -2.2 * Math.exp(-0.9 * Math.log2(f / 320) ** 2);
    const top = 3.2 * Math.exp(-0.7 * Math.log2(f / 9500) ** 2);
    return bass + mud + top;
  }),
  smile: makeCurve((f) => {
    const lo = 4.2 * Math.exp(-0.55 * Math.log2(f / 75) ** 2);
    const mid = -2.6 * Math.exp(-0.65 * Math.log2(f / 950) ** 2);
    const hi = 4.0 * Math.exp(-0.55 * Math.log2(f / 9000) ** 2);
    return lo + mid + hi;
  }),
};
