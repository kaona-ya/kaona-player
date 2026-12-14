// Extreme ambient time-stretching (2× to 200×) from Uppwind Music Player
// (music-paulstretch-core.js), implementing Nasca Octavian Paul's algorithm:
// - Window of N samples (power of 2, (1 - x²)^1.25);
// - Single complex radix-2 FFT for both stereo channels (L + i·R) with
//   independent randomized phases (seeded xorshift for deterministic output);
// - Inverse FFT, windowed again, 50% overlap-add;
// - Streaming input via append(chans, final) with bounded memory.
//
// Pure computation, no DOM and no Web Audio: it runs in paulstretch-worker.js
// (a module worker), or on the page through the same server when no worker
// can start. The song is decoded whole before (fetch-whole.js), never by
// byte ranges, which only cut MP3 cleanly.

export const W_MIN = 1024;
export const W_MAX = 65536;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export function windowFor(sec, sr) {
    const n = Math.max(1, (sec > 0 ? sec : 0.25) * (sr > 0 ? sr : 44100));
    return clamp(Math.pow(2, Math.round(Math.log2(n))), W_MIN, W_MAX);
}

const ffts = new Map();
export function fft(n) {
    let f = ffts.get(n);
    if (f) return f;
    const lev = Math.round(Math.log2(n));
    if ((1 << lev) !== n) throw new Error('fft: n must be a power of two');
    const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = Math.sin((2 * Math.PI * i) / n); }
    const rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) { let x = i, r = 0; for (let b = 0; b < lev; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
    function transform(re, im, inverse) {
        for (let i = 0; i < n; i++) {
            const j = rev[i];
            if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (let size = 2; size <= n; size <<= 1) {
            const half = size >> 1, step = n / size;
            for (let i = 0; i < n; i += size) {
                for (let j = i, k = 0; j < i + half; j++, k += step) {
                    const l = j + half, c = cos[k], s = inverse ? sin[k] : -sin[k];
                    const tr = re[l] * c - im[l] * s, ti = re[l] * s + im[l] * c;
                    re[l] = re[j] - tr; im[l] = im[j] - ti;
                    re[j] += tr; im[j] += ti;
                }
            }
        }
    }
    f = { n, transform };
    ffts.set(n, f);
    if (ffts.size > 4) ffts.delete(ffts.keys().next().value);
    return f;
}

export function createPaulstretch(entree, opts) {
    const o = opts || {};
    const sr = o.sr > 0 ? o.sr : 44100;
    const N = clamp(o.windowSize > 0 ? o.windowSize : windowFor(0.25, sr), W_MIN, W_MAX);
    if ((N & (N - 1)) !== 0) throw new Error('windowSize must be a power of two');
    const half = N / 2;
    const stretch = clamp(Number.isFinite(+o.stretch) ? +o.stretch : 8, 1, 256);
    const deplace = half / stretch;
    const finFondu = Math.max(16, Math.round(sr * 0.05));
    const F = fft(N);
    const win = new Float64Array(N);
    for (let i = 0; i < N; i++) { const x = -1 + (2 * i) / (N - 1); win[i] = Math.pow(1 - x * x, 1.25); }
    let graine = (o.seed >>> 0) || 0x9e3779b9;
    const alea = () => { graine ^= graine << 13; graine ^= graine >>> 17; graine ^= graine << 5; return (graine >>> 0) / 4294967296; };
    let L = new Float32Array(0), R = new Float32Array(0), base = 0, fin = false;
    let pos = 0;
    let sortis = 0;
    const re = new Float64Array(N), im = new Float64Array(N);
    const oldL = new Float64Array(N), oldR = new Float64Array(N);
    const resteL = new Float32Array(half), resteR = new Float32Array(half);
    let reste = 0, resteDe = 0;

    function append(chans, final) {
        if (fin) return;
        const a = chans && chans[0] ? chans[0] : new Float32Array(0), b = chans && chans[1] ? chans[1] : a;
        const ip = Math.max(base, Math.floor(pos)), garde = ip - base;
        const nL = new Float32Array(L.length - garde + a.length), nR = new Float32Array(nL.length);
        nL.set(L.subarray(garde)); nL.set(a, L.length - garde);
        nR.set(R.subarray(garde)); nR.set(b.length === a.length ? b : a, R.length - garde);
        L = nL; R = nR; base = ip;
        if (final) fin = true;
    }
    const total = () => base + L.length;
    const pret = () => (fin ? pos < total() : Math.floor(pos) + N <= total());
    const finie = () => fin && pos >= total() && reste === 0;

    function pas() {
        const ip = Math.floor(pos), n = total();
        for (let i = 0; i < N; i++) {
            const j = ip + i;
            let a = 0, b = 0;
            if (j < n) {
                const k = j - base;
                a = L[k]; b = R[k];
                if (fin && j >= n - finFondu) { const g = (n - j) / finFondu; a *= g; b *= g; }
            }
            re[i] = a * win[i]; im[i] = b * win[i];
        }
        F.transform(re, im, false);
        for (let k = 1; k < half; k++) {
            const zr = re[k], zi = im[k], wr = re[N - k], wi = im[N - k];
            const ar = zr + wr, ai = zi - wi, br = zi + wi, bi = wr - zr;
            const mx = 0.5 * Math.sqrt(ar * ar + ai * ai), my = 0.5 * Math.sqrt(br * br + bi * bi);
            const px = alea() * 2 * Math.PI, py = alea() * 2 * Math.PI;
            const xr = mx * Math.cos(px), xi = mx * Math.sin(px), yr = my * Math.cos(py), yi = my * Math.sin(py);
            re[k] = xr - yi; im[k] = xi + yr;
            re[N - k] = xr + yi; im[N - k] = yr - xi;
        }
        for (const k of [0, half]) {
            const mx = Math.abs(re[k]), my = Math.abs(im[k]);
            re[k] = mx * Math.cos(alea() * 2 * Math.PI); im[k] = my * Math.sin(alea() * 2 * Math.PI);
        }
        F.transform(re, im, true);
        const k1 = 1 / N;
        for (let i = 0; i < half; i++) {
            const a = re[i] * k1 * win[i] + oldL[half + i], b = im[i] * k1 * win[i] + oldR[half + i];
            resteL[i] = a > 1 ? 1 : a < -1 ? -1 : (a || 0);
            resteR[i] = b > 1 ? 1 : b < -1 ? -1 : (b || 0);
        }
        for (let i = 0; i < N; i++) { oldL[i] = re[i] * k1 * win[i]; oldR[i] = im[i] * k1 * win[i]; }
        reste = half; resteDe = 0;
        pos += deplace;
    }

    function next(max) {
        const m = Math.max(1, Math.floor(max > 0 ? max : half));
        const outL = new Float32Array(m), outR = new Float32Array(m);
        let n = 0;
        while (n < m) {
            if (!reste) { if (!pret()) break; pas(); }
            const k = Math.min(reste, m - n);
            outL.set(resteL.subarray(resteDe, resteDe + k), n); outR.set(resteR.subarray(resteDe, resteDe + k), n);
            n += k; reste -= k; resteDe += k;
        }
        sortis += n;
        return { L: n < m ? outL.slice(0, n) : outL, R: n < m ? outR.slice(0, n) : outR, frames: n };
    }
    const expected = () => Math.ceil(total() / deplace) * half;
    if (entree) append(entree, !!o.final);
    return {
        N, half, stretch, sr, append, next,
        done: finie, ready: pret,
        inLeft: () => Math.max(0, total() - Math.floor(pos)),
        inPos: () => pos, outDone: () => sortis, expected,
    };
}

export function render(chans, opts) {
    const o = Object.assign({}, opts, { final: true });
    const p = createPaulstretch(chans, o);
    const voulu = o.frames > 0 ? Math.floor(o.frames) : p.expected();
    const L = new Float32Array(voulu), R = new Float32Array(voulu);
    let n = 0;
    while (n < voulu && !p.done()) {
        const c = p.next(Math.min(65536, voulu - n));
        if (!c.frames) break;
        L.set(c.L, n); R.set(c.R, n);
        n += c.frames;
    }
    return [n < voulu ? L.slice(0, n) : L, n < voulu ? R.slice(0, n) : R];
}
