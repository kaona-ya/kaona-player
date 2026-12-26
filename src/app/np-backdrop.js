// Animated backgrounds for the full-screen "now playing" view (aside.mp-npfs,
// built by uppwind-music-player), ported from the now playing page of
// the web version's site. The player paints its own background on a 2D canvas with
// ctx.filter = 'blur(…)', which WebKit ignores: on an iPhone the cover came
// out huge, sharp and sliding, and every mode of its settings panel drew the
// same thing anyway. This module hides that canvas and draws its own layers:
//
//   - blur: the cover blurred 30 px at 60 % brightness (a CSS filter on a
//     low-resolution canvas, never ctx.filter), cross-faded on track change;
//   - aura: slow-drifting colour blobs taken from the cover;
//   - orb:  Kaona's orb (src/orb.png) tinted with the cover's main colour,
//     breathing as it wanders slowly around the screen.
//
// Over the base, as on the site, any of these motions at once, all at one
// intensity (np-backdrop-settings.js):
//
//   - orbit: two soft glows in the cover's colours on slow ellipses;
//   - drift: the background pans and zooms very slowly (Ken Burns);
//   - warp:  the background ripples like a liquid;
//   - twirl: a slow twist around the centre, winding and unwinding;
//   - pulse: a breath of scale and light while music plays, the bass's own
//     when the engine sends the music's levels (setLevel: KaonaMeter on the
//     iPhone);
//   - light: soft glows on the bass, never strobing (the levels only).
//
// Kaona adds a visualizer behind the cover (a glow that swells with the bass
// and rings that leave the cover on each beat) and can tint the screen's
// buttons with the cover's colours.
//
// Drift and pulse are a CSS transform on the layer, orbit and the lights a
// small canvas blended "screen". Warp and twirl move every pixel on its own,
// which only a shader does at this cost: a WebGL canvas takes the background
// canvas as a texture and draws it displaced. Without WebGL (or when its
// context is lost, or the canvas is tainted by a cover served without CORS)
// the plain background stays on screen and those two effects do nothing.
//
// The cover, playback and open or closed are read from the player's DOM
// (.npfs__img, root.is-playing, root.is-on), the setting is given
// (configure). One requestAnimationFrame loop at 60 fps runs only while the
// screen is open, the page visible and something moves. Motion slows right
// down when playback pauses, and under prefers-reduced-motion there is a
// single still frame, redrawn on change. Every canvas is drawn at a fraction
// of the screen's resolution: the content is soft by design and the browser's
// upscaling is invisible on it.
//
//   const backdrop = attachBackdrop(document.querySelector('.mp-npfs'));
//   backdrop.configure(readBackdrop());
//   backdrop.destroy();

import orbUrl from '../orb.png';
import '../np-backdrop.css';
import { strictCover } from './spotify-brand.js';

// The portfolio's colours: lilac accent, two deep violets, the page
// background and a mid violet. Used until (or instead of) a cover palette.
const DEFAULT_PALETTE = Object.freeze([
    [189, 171, 232],
    [42, 23, 71],
    [109, 79, 179],
    [58, 38, 96],
    [18, 12, 31],
]);

const BG_DARK = [18, 12, 31];
const PALETTE_FADE_MS = 1500;
const COVER_FADE_MS = 1000;
// 60 fps: at 30 the warp, which moves every pixel, read as small jolts on
// the phone (Lucas, 28 Oct. 2026).
const FRAME_MS = 1000 / 60;
const PAUSED_SPEED = 0.12;
const TAU = Math.PI * 2;

// Until configured: the blurred cover, drifting gently.
const DEFAULT_SPEC = { base: 'blur', black: false, motions: new Set(['drift']), level: 'low', speed: 1, bright: 1, react: false, viz: false, tint: false };

// Each base canvas is the screen divided by this; the warp pass draws at
// its own divider.
const BASE_DIVIDER = { aura: 8, blur: 3, orb: 2 };
const GL_DIVIDER = { aura: 4, blur: 3, orb: 2 };
const FX_DIVIDER = 8;

// --- Colour helpers ----------------------------------------------------------

function clamp01(v) {
    return Math.min(1, Math.max(0, v));
}

function easeInOut(t) {
    return t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
}

function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function rgba(c, alpha) {
    return `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${alpha})`;
}

function rgbToHsl([r, g, b]) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    return [h / 6, s, l];
}

function hslToRgb([h, s, l]) {
    if (s === 0) return [l * 255, l * 255, l * 255];
    const hue = (p, q, t) => {
        let tt = t;
        if (tt < 0) tt += 1;
        if (tt > 1) tt -= 1;
        if (tt < 1 / 6) return p + (q - p) * 6 * tt;
        if (tt < 1 / 2) return q;
        if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue(p, q, h + 1 / 3) * 255, hue(p, q, h) * 255, hue(p, q, h - 1 / 3) * 255];
}

// Clamp lightness into a band: too bright would drown the white text, too
// dark and the colour is just black.
function withLightness(c, min, max, satBoost = 1) {
    const [h, s, l] = rgbToHsl(c);
    return hslToRgb([h, clamp01(s * satBoost), Math.min(max, Math.max(min, l))]);
}

function auraColors(palette) {
    return palette.map((c) => withLightness(c, 0.16, 0.56, 1.1));
}

function orbColor(palette) {
    return withLightness(palette[0], 0.62, 0.8, 1.15);
}

// The two orbiting glows: the cover's first colour and one from further down
// its palette, lifted so that "screen" blending shows them.
function glowColors(palette) {
    return [withLightness(palette[0], 0.5, 0.72, 1.2), withLightness(palette[2], 0.45, 0.68, 1.2)];
}

// --- Cover and palette -------------------------------------------------------

const paletteCache = new Map(); // cover url → palette or null
// The app can fetch a cover from its host without CORS (accent.js does the
// same): a server that refuses CORS still gives its colours, the same ones as
// the living cover's (Lucas, 3 Nov.: a green cover on Home, a violet backdrop).
let coverFetch = null;
export function setBackdropFetch(fetchImpl) { coverFetch = typeof fetchImpl === 'function' ? fetchImpl : null; }
async function loadImageAnyhow(url) {
    try { return { img: await loadImage(url, true), clean: true }; } catch { /* CORS refused */ }
    if (coverFetch && !/^(blob|data):/i.test(url)) {
        try {
            const res = await coverFetch(url);
            if (res && res.ok) {
                const blobUrl = URL.createObjectURL(await res.blob());
                try { return { img: await loadImage(blobUrl, false), clean: true }; } finally { URL.revokeObjectURL(blobUrl); }
            }
        } catch { /* the host could not either */ }
    }
    return { img: await loadImage(url, false), clean: false };
}
// The page's accent (accent.js, the living cover's colours) as a palette,
// when the cover itself cannot be read; null without it.
function accentPalette() {
    if (typeof document === 'undefined') return null;
    const st = getComputedStyle(document.documentElement);
    const rgb = (v) => { const m = String(st.getPropertyValue(v) || '').split(',').map((x) => Number(x)); return m.length === 3 && m.every((x) => Number.isFinite(x)) ? m : null; };
    const a1 = rgb('--k-accent-rgb');
    if (!a1) return null;
    const a2 = rgb('--k-accent-2-rgb') || a1;
    const shade = (c, d) => { const [h, s, l] = rgbToHsl(c); return hslToRgb([h, s, clamp01(l + d)]); };
    return [a1, a2, shade(a1, -0.18), shade(a1, 0.18), shade(a2, -0.12)].map((c) => c.map((v) => Math.round(v)));
}
const PALETTE_CACHE_MAX = 60;

function loadImage(src, cors) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        if (cors) img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`image failed: ${src}`));
        img.src = src;
    });
}

// 5 representative colours from a 32×32 copy of the cover: pixels binned into
// 4-bit-per-channel boxes, near-greys that are very dark or very light left
// out (black borders, white backgrounds), boxes ranked by population weighted
// by saturation, and near-duplicates skipped so the five actually differ.
function readPalette(img) {
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);
    // Throws a SecurityError on a tainted canvas: the caller catches it.
    const { data } = ctx.getImageData(0, 0, size, size);

    const boxes = new Map();
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const [, s, l] = rgbToHsl([r, g, b]);
        if (l < 0.05 || l > 0.97) continue;
        if (s < 0.15 && (l < 0.16 || l > 0.86)) continue;
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const box = boxes.get(key);
        if (box) {
            box.n += 1;
            box.r += r;
            box.g += g;
            box.b += b;
        } else {
            boxes.set(key, { n: 1, r, g, b });
        }
    }
    if (boxes.size === 0) return null;

    const ranked = [...boxes.values()]
        .map((box) => {
            const rgb = [box.r / box.n, box.g / box.n, box.b / box.n];
            // +0.15 so an all-grey cover still ranks by population.
            return { rgb, score: box.n * (rgbToHsl(rgb)[1] + 0.15) };
        })
        .sort((a, b) => b.score - a.score);

    const picked = [];
    for (const { rgb } of ranked) {
        if (picked.every((p) => Math.hypot(p[0] - rgb[0], p[1] - rgb[1], p[2] - rgb[2]) > 48)) picked.push(rgb);
        if (picked.length === 5) break;
    }
    // A near-monochrome cover: fill in with lighter and darker shades.
    const count = picked.length;
    for (let i = 0; picked.length < 5; i += 1) {
        const [h, s, l] = rgbToHsl(picked[i % count]);
        picked.push(hslToRgb([h, s, clamp01(l + (i % 2 ? -0.18 : 0.18))]));
    }
    return picked.map((c) => c.map((v) => Math.round(v)));
}

// The palette of a cover loaded with CORS; null when it cannot be read.
function paletteFor(url, img) {
    if (paletteCache.has(url)) return paletteCache.get(url);
    let palette = null;
    try {
        palette = readPalette(img);
    } catch {
        palette = null;
    }
    paletteCache.set(url, palette);
    if (paletteCache.size > PALETTE_CACHE_MAX) paletteCache.delete(paletteCache.keys().next().value);
    return palette;
}

function drawCoverFit(ctx, img, w, h, alpha) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    if (!iw || !ih) return;
    const scale = Math.max(w / iw, h / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.globalAlpha = 1;
}

// Sizes a canvas to its own box divided by `divider`. Returns true when the
// size changed (which also clears it).
function sizeCanvas(canvas, divider) {
    const cw = canvas.clientWidth || window.innerWidth;
    const ch = canvas.clientHeight || window.innerHeight;
    const w = Math.max(32, Math.round(cw / divider));
    const h = Math.max(32, Math.round(ch / divider));
    if (canvas.width === w && canvas.height === h) return false;
    canvas.width = w;
    canvas.height = h;
    return true;
}

// --- Aura and orb ------------------------------------------------------------

// Each blob wanders on its own Lissajous path. Frequencies in rad/s at full
// speed: every path takes somewhere between half a minute and a minute.
const BLOBS = [
    { ax: 0.32, ay: 0.26, fx: 0.21, fy: 0.17, px: 0.0, py: 1.3, r: 0.62, fr: 0.31 },
    { ax: 0.36, ay: 0.3, fx: 0.13, fy: 0.23, px: 2.1, py: 0.4, r: 0.56, fr: 0.23 },
    { ax: 0.28, ay: 0.36, fx: 0.17, fy: 0.11, px: 4.2, py: 2.6, r: 0.5, fr: 0.37 },
    { ax: 0.4, ay: 0.24, fx: 0.09, fy: 0.19, px: 1.1, py: 5.1, r: 0.48, fr: 0.19 },
    { ax: 0.24, ay: 0.38, fx: 0.19, fy: 0.14, px: 3.3, py: 3.7, r: 0.44, fr: 0.27 },
];

function drawAura(ctx, w, h, palette, phase) {
    const colors = auraColors(palette);
    const big = Math.max(w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = rgba(mix(colors[1], BG_DARK, 0.62), 1);
    ctx.fillRect(0, 0, w, h);
    BLOBS.forEach((b, i) => {
        const c = colors[i % colors.length];
        const x = w * (0.5 + b.ax * Math.sin(phase * b.fx + b.px));
        const y = h * (0.5 + b.ay * Math.cos(phase * b.fy + b.py));
        const r = big * b.r * (1 + 0.1 * Math.sin(phase * b.fr + b.py));
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rgba(c, 0.9));
        g.addColorStop(0.5, rgba(c, 0.42));
        g.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
    });
}

const ORB_TINT_SIZE = 256;
// Where the orb rests when it does not travel (reduced motion).
const ORB_REST = [0.5, 0.74];

// The orb's journey across the screen, as fractions of it. Each axis adds two
// slow sines at unrelated rates, so the path wanders without ever retracing
// the same loop: about one crossing every half minute, always mostly on
// screen (17-83 % across, 32-80 % down).
function orbPosition(phase) {
    return [
        0.5 + 0.25 * Math.sin(phase * 0.061 + 0.7) + 0.08 * Math.sin(phase * 0.137 + 2.3),
        0.56 + 0.17 * Math.sin(phase * 0.049 + 1.9) + 0.07 * Math.sin(phase * 0.113 + 4.1),
    ];
}

// orb.png is a glow on transparency: painting the colour "source-in" over it
// keeps its shape and falloff in the new hue. Cached by colour.
function createOrbTinter() {
    const canvas = document.createElement('canvas');
    canvas.width = ORB_TINT_SIZE;
    canvas.height = ORB_TINT_SIZE;
    const tc = canvas.getContext('2d');
    let key = '';
    return (orb, c) => {
        const next = c.map((v) => Math.round(v)).join(',');
        if (next === key) return canvas;
        tc.globalCompositeOperation = 'source-over';
        tc.clearRect(0, 0, ORB_TINT_SIZE, ORB_TINT_SIZE);
        tc.drawImage(orb, 0, 0, ORB_TINT_SIZE, ORB_TINT_SIZE);
        tc.globalCompositeOperation = 'source-in';
        tc.fillStyle = rgba(c, 1);
        tc.fillRect(0, 0, ORB_TINT_SIZE, ORB_TINT_SIZE);
        key = next;
        return canvas;
    };
}

function drawOrb(ctx, w, h, c, phase, orb, tint, still) {
    const [fx, fy] = still ? ORB_REST : orbPosition(phase);
    const cx = w * fx;
    const cy = h * fy;
    const breath = 1 + 0.07 * Math.sin(phase * 0.9);

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = rgba(BG_DARK, 1);
    ctx.fillRect(0, 0, w, h);

    // Wide, faint halo washing the screen around the orb.
    const haloR = Math.max(w, h) * 0.62 * breath;
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, haloR);
    halo.addColorStop(0, rgba(c, 0.3));
    halo.addColorStop(0.45, rgba(c, 0.1));
    halo.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'lighter';
    const size = Math.min(w, h) * 1.05 * breath;
    if (orb) {
        ctx.globalAlpha = 0.85;
        ctx.drawImage(tint(orb, c), cx - size / 2, cy - size / 2, size, size);
        // A small bright core, as on the logo's orb.
        const core = size * 0.4;
        ctx.globalAlpha = 0.2 + 0.08 * Math.sin(phase * 0.9 + 0.6);
        ctx.drawImage(orb, cx - core / 2, cy - core / 2, core, core);
    } else {
        const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size / 2);
        glow.addColorStop(0, rgba(c, 0.9));
        glow.addColorStop(1, rgba(c, 0));
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
}

// --- Motion constants --------------------------------------------------------

const MOTION_KEYS = ['orbit', 'drift', 'warp', 'twirl', 'pulse', 'light'];

// Per-effect strength, the site's three intensities and Kaona's « Extrême »
// (the cover wrung harder still). Light stays under 0.15 at most: soft
// glows, never a flash.
const LEVELS = {
    low: { orbit: 0.2, drift: 0.6, warp: 0.07, twirl: 0.45, pulse: 0.6, light: 0.05 },
    medium: { orbit: 0.3, drift: 1, warp: 0.12, twirl: 0.8, pulse: 1, light: 0.075 },
    high: { orbit: 0.42, drift: 1.6, warp: 0.2, twirl: 1.3, pulse: 1.5, light: 0.1 },
    max: { orbit: 0.55, drift: 2.2, warp: 0.3, twirl: 2, pulse: 2, light: 0.13 },
};

// A switched effect fades in or out over two or three seconds, never pops.
const AMP_EASE = 2;
// Drift: largest pan as a fraction of the screen, and the zoom swing. The
// base zoom always covers the pan, so no edge ever shows.
const DRIFT_MOVE = 0.022;
const DRIFT_ZOOM = 0.025;
// Pulse: one slow breath every few seconds, a bit of scale and of light.
const BREATH_S = 4;
const PULSE_SCALE = 0.018;
const PULSE_LIGHT = 0.16;
// Twirl winds one way then the other, about once a minute at full speed.
const TWIRL_RATE = 0.11;
// Warp noise: offsets move along circles of this radius, in noise cells.
const WARP_RADIUS = 3;

// The music's levels (setLevel), as the portfolio's useAudioReactive reads
// its analyser: an envelope that rises fast and falls slower, and a beat
// when the bass jumps over its own running mean.
const LEVEL_STALE_MS = 400;
const BASS_ATTACK_S = 0.05;
const BASS_RELEASE_S = 0.22;
const MEAN_TAU_S = 1.2;
const MIN_BEAT_GAP_MS = 170;
const RING_S = 1.4; // a beat's ring, from the cover outwards
const RINGS_MAX = 5;
// The light on the bass rises in 70 ms and fades in 250 ms (the site's).
const LIGHT_ATTACK_S = 0.07;
const LIGHT_RELEASE_S = 0.25;

// The two orbiting glows: ellipse radii as fractions of the screen, period in
// seconds at full speed, direction, starting angle, radius vs the screen.
const ORBITS = [
    { rx: 0.3, ry: 0.22, period: 70, dir: 1, start: 0, size: 0.55 },
    { rx: 0.26, ry: 0.3, period: 97, dir: -1, start: 2.4, size: 0.45 },
];

function circle(phase, rate, shift) {
    return [WARP_RADIUS * Math.cos(phase * rate + shift), WARP_RADIUS * Math.sin(phase * rate + shift)];
}

// --- WebGL warp pass ---------------------------------------------------------

const GL_OPTIONS = {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
    // A software-rendered context would spend the CPU on a decorative
    // effect: better to go without.
    failIfMajorPerformanceCaveat: true,
};

const VERTEX_SHADER = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

// Twirl: rotate each point around the centre by an angle that fades out
// towards the corners. Warp: a two-level domain warp of value noise. The
// noise drifts along offsets computed on the CPU (circles, in double
// precision) rather than a growing time here, which would wreck the hash's
// precision after a few hours.
const FRAGMENT_SHADER = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_aspect;
uniform float u_warp;
uniform float u_twirl;
uniform float u_zoom;
uniform vec4 u_o1;
uniform vec4 u_o2;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  vec2 uv = v_uv;
  vec2 aspect = vec2(u_aspect, 1.0);
  if (u_twirl != 0.0) {
    vec2 p = (uv - 0.5) * aspect;
    float r = length(p) / (0.5 * length(aspect));
    float fall = 1.0 - smoothstep(0.0, 1.0, r);
    float a = u_twirl * fall * fall;
    float s = sin(a);
    float c = cos(a);
    p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    uv = p / aspect + 0.5;
  }
  if (u_warp > 0.0) {
    vec2 q = uv * aspect * 1.8;
    vec2 w = vec2(noise(q + u_o1.xy), noise(q + vec2(5.2, 1.3) + u_o1.zw));
    vec2 d = vec2(
      noise(q + 2.5 * w + vec2(1.7, 9.2) + u_o2.xy),
      noise(q + 2.5 * w + vec2(8.3, 2.8) + u_o2.zw)
    ) - 0.5;
    uv += d * u_warp / aspect;
  }
  uv = 0.5 + (uv - 0.5) * u_zoom;
  gl_FragColor = texture2D(u_tex, clamp(uv, 0.0, 1.0));
}`;

function compileProgram(gl) {
    const compile = (type, source) => {
        const shader = gl.createShader(type);
        if (!shader) return null;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
        gl.deleteShader(shader);
        return null;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = vs && fs ? gl.createProgram() : null;
    if (vs && !program) gl.deleteShader(vs);
    if (fs && !program) gl.deleteShader(fs);
    if (!program) return null;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program;
    gl.deleteProgram(program);
    return null;
}

// Returns { upload(canvas) -> bool, draw(params) -> bool, dispose() }, or
// null when WebGL is missing or refuses the shaders. Nothing here throws.
function createWarpRenderer(canvas) {
    let gl = null;
    try {
        gl = canvas.getContext('webgl', GL_OPTIONS);
    } catch {
        gl = null;
    }
    if (!gl || gl.isContextLost()) return null;
    const program = compileProgram(gl);
    if (!program) return null;
    gl.useProgram(program);

    // One triangle larger than the screen covers it with no seam.
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    // Canvas sizes are not powers of two: no mipmaps, clamped edges.
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);

    const u = {};
    ['u_tex', 'u_aspect', 'u_warp', 'u_twirl', 'u_zoom', 'u_o1', 'u_o2'].forEach((name) => {
        u[name.slice(2)] = gl.getUniformLocation(program, name);
    });
    gl.uniform1i(u.tex, 0);
    let hasTexture = false;

    return {
        // False when the canvas cannot be read (tainted by a cover served
        // without CORS): the caller then shows the plain background.
        upload(source) {
            try {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
                hasTexture = true;
                return true;
            } catch {
                return false;
            }
        },
        draw({ aspect, warp, twirl, zoom, o1, o2 }) {
            if (!hasTexture || gl.isContextLost()) return false;
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.uniform1f(u.aspect, aspect);
            gl.uniform1f(u.warp, warp);
            gl.uniform1f(u.twirl, twirl);
            gl.uniform1f(u.zoom, zoom);
            gl.uniform4fv(u.o1, o1);
            gl.uniform4fv(u.o2, o2);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            return true;
        },
        // The canvas goes away with the backdrop: its context is released at
        // once, as iOS caps the number of live WebGL contexts.
        dispose() {
            if (gl.isContextLost()) return;
            gl.deleteTexture(texture);
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        },
    };
}

// Film grain, drawn once per size from a tile of random greys, then moved
// in steps by CSS. The portfolio's SVG noise is a data: image, which
// Kaona's CSP (img-src) refuses.
function paintGrain(canvas) {
    const w = Math.max(1, Math.round(canvas.clientWidth));
    const h = Math.max(1, Math.round(canvas.clientHeight));
    if (canvas.width === w && canvas.height === h) return;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    const tile = document.createElement('canvas');
    tile.width = 128;
    tile.height = 128;
    const tc = tile.getContext('2d');
    if (!ctx || !tc) return;
    const noise = tc.createImageData(128, 128);
    for (let i = 0; i < noise.data.length; i += 4) {
        const v = Math.random() * 255;
        noise.data[i] = v;
        noise.data[i + 1] = v;
        noise.data[i + 2] = v;
        noise.data[i + 3] = 255;
    }
    tc.putImageData(noise, 0, 0);
    ctx.fillStyle = ctx.createPattern(tile, 'repeat');
    ctx.fillRect(0, 0, w, h);
}

// --- Layers ------------------------------------------------------------------

// The backdrop's elements, inserted just behind the player's shade. The
// "soft" canvases are the ones the blur base blurs (see np-backdrop.css).
function buildLayers(root) {
    const wrap = document.createElement('div');
    wrap.className = 'npbg';
    wrap.setAttribute('aria-hidden', 'true');
    wrap.innerHTML = `
        <div class="npbg__stage">
            <div class="npbg__source"><canvas class="npbg__base npbg__soft"></canvas></div>
            <canvas class="npbg__gl npbg__soft"></canvas>
        </div>
        <canvas class="npbg__fx"></canvas>
        <canvas class="npbg__grain"></canvas>
        <div class="npbg__vig"></div>`;
    const shade = root.querySelector('.npfs__shade');
    root.insertBefore(wrap, shade && shade.parentNode === root ? shade : root.firstChild);
    root.classList.add('has-npbg');
    const q = (sel) => wrap.querySelector(sel);
    return { wrap, stage: q('.npbg__stage'), source: q('.npbg__source'), base: q('.npbg__base'), gl: q('.npbg__gl'), fx: q('.npbg__fx'), grain: q('.npbg__grain') };
}

// A setting (np-backdrop-settings.js) as the drawing needs it. The black
// background is the screen's own (mobile.js hides this layer): nothing is
// drawn under it then, only the visualizer beside the cover, if on.
function specOf(cfg) {
    if (!cfg) return DEFAULT_SPEC;
    const black = cfg.background === 'black';
    const base = ['blur', 'aura', 'orb'].includes(cfg.background) ? cfg.background : 'blur';
    const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
    return {
        base,
        black,
        motions: new Set(black ? [] : MOTION_KEYS.filter((k) => cfg[k])),
        level: LEVELS[cfg.intensity] ? cfg.intensity : 'medium',
        speed: Math.max(0, num(cfg.speed, 1)),
        bright: Math.max(0.3, num(cfg.bright, 1)),
        react: !!cfg.react,
        viz: !!cfg.viz,
        tint: !!cfg.tint,
    };
}

// The screen's buttons and bars in the cover's colours: the player's accent
// only. Kaona's (--k-accent) colours whole cards with white type on them
// (the lyrics), so it keeps its own, darker one (accent.js, Pochette vivante).
const TINT_VARS = ['--mp-accent', '--mp-accent-2', '--npbg-tint-rgb'];
// The cover's colour for the phone's « Lueur » (mobile.css .np-glow), with or without the tint: bright
// enough to glow on the dark screen.
function applyGlow(root, palette) {
    if (!palette) { root.style.removeProperty('--np-glow-rgb'); return; }
    root.style.setProperty('--np-glow-rgb', withLightness(palette[0], 0.55, 0.7, 1.2).map(Math.round).join(', '));
}
function applyTint(root, palette) {
    root.classList.toggle('np-tint', !!palette);
    if (!palette) {
        for (const v of TINT_VARS) root.style.removeProperty(v);
        return;
    }
    const a = withLightness(palette[0], 0.62, 0.78, 1.15).map(Math.round);
    const b = withLightness(palette[2] || palette[0], 0.5, 0.7, 1.1).map(Math.round);
    root.style.setProperty('--mp-accent', `rgb(${a.join(', ')})`);
    root.style.setProperty('--mp-accent-2', `rgb(${b.join(', ')})`);
    root.style.setProperty('--npbg-tint-rgb', a.join(', ')); // the picker's (np-backdrop.css)
}

// --- Public ------------------------------------------------------------------

const attached = new WeakMap(); // root → handle, so a second call is harmless

/// Draws the animated backgrounds behind `root` (the .mp-npfs element) and
/// keeps them in step with it. Returns { destroy() }.
export function attachBackdrop(root) {
    if (!root || typeof document === 'undefined') return { destroy() {} };
    if (attached.has(root)) return attached.get(root);

    const L = buildLayers(root);
    const reducedQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const tint = createOrbTinter();

    let alive = true;
    let on = false;
    let playing = false;
    let visible = !document.hidden;
    let reduced = !!(reducedQuery && reducedQuery.matches);
    let grain = 0; // the grain layer's opacity: the aura's, as on the site

    let mode = { ...DEFAULT_SPEC, base: '' };
    let raf = 0;
    let last = 0;
    let phase = Math.random() * 100;
    let speed = 1;
    let breath = 0;
    const amp = { orbit: 0, drift: 0, warp: 0, twirl: 0, pulse: 0, light: 0 };
    const lvl = { ...LEVELS.medium };
    let coverPalette = null; // the cover's own colours, null without one

    // The music, when the engine says it (setLevel), and the visualizer.
    // mix: how much the music drives (eases between the breath and the bass).
    const audio = { bass: 0, level: 0, at: 0, env: 0, mean: 0, dev: 0, lastBeat: 0, glow: 0, mix: 0 };
    let swell = 0; // the bass's push on the warp, eased: never a jump on a beat
    const rings = []; // beats: { t0, strength }
    let viz = null; // { canvas, ctx, w } beside the cover

    let coverUrl = null;
    let held = false; // a strict account's Spotify cover: left as it is, nothing drawn behind or from it
    let coverToken = 0;
    const cover = { current: null, previous: null, t0: 0 }; // entries: { img, clean }
    const pal = { from: DEFAULT_PALETTE, to: DEFAULT_PALETTE, t0: 0 };
    let orb = null;
    let orbRequested = false;

    let baseCtx = L.base.getContext('2d');
    let baseSized = false;
    let baseDirty = true;
    let baseTainted = false;
    let baseVersion = 0;

    const fxCtx = L.fx.getContext('2d');
    let fxSized = false;
    let fxShown = false;
    let stageTransform = '';

    let renderer = null;
    let glBroken = false;
    let glSized = false;
    let glShown = false;
    let uploaded = { canvas: null, version: -1, failed: false };

    // --- State read from the player's DOM ---

    function readRoot() {
        const nextOn = root.classList.contains('is-on');
        const nextPlaying = root.classList.contains('is-playing');
        if (nextOn === on && nextPlaying === playing) return;
        on = nextOn;
        playing = nextPlaying;
        refresh();
    }

    function configure(cfg) {
        const next = specOf(cfg);
        if (next.black !== mode.black) baseDirty = true; // back from black: drawn again
        if (next.base !== mode.base) {
            L.wrap.className = `npbg npbg--${next.base}`;
            baseSized = false;
            baseDirty = true;
            glSized = false;
        }
        mode = next;
        // The site's grain is the aura's alone: on a blurred cover it only
        // greys the picture.
        grain = mode.base === 'aura' ? 0.07 : 0;
        L.wrap.style.setProperty('--npbg-grain', String(grain));
        setSoft();
        applyTint(root, mode.tint ? coverPalette : null);
        refresh();
    }

    // The background's brightness (Luminosité × 0.85), a little lower for a
    // light cover: white type and buttons stay readable on a pale one.
    function setSoft() {
        let k = 1;
        if (coverPalette) {
            const top = coverPalette.slice(0, 3);
            const light = top.reduce((sum, c) => sum + rgbToHsl(c)[2], 0) / top.length;
            if (light > 0.55) k = Math.max(0.72, 1 - (light - 0.55) * 0.9);
        }
        L.wrap.style.setProperty('--npbg-soft', (0.85 * mode.bright * k).toFixed(3));
    }

    function readCover() {
        const img = root.querySelector('.npfs__img');
        const url = (img && img.getAttribute('src')) || '';
        const hold = strictCover(url);
        if (url === coverUrl && hold === held) return;
        coverUrl = url;
        held = hold;
        L.wrap.classList.toggle('npbg--held', hold);
        if (hold) {
            coverToken += 1;
            coverPalette = null;
            setPalette(null);
            applyTint(root, null);
            applyGlow(root, null);
            if (viz) viz.canvas.style.visibility = 'hidden';
            refresh();
            return;
        }
        // No cover: the blurred one stays rather than cutting to black, and
        // the colours go back to the default ones.
        if (!url) {
            coverPalette = null;
            setPalette(null);
            applyTint(root, null);
            refresh();
            return;
        }
        loadCover(url);
    }

    // CORS first: a cover drawn without it taints the canvas, and the warp
    // pass can no longer read it. A host that refuses gets a second, plain
    // request, and just loses warp, twirl and its own palette.
    function loadCover(url) {
        const token = ++coverToken;
        const done = (img, clean) => {
            if (!alive || token !== coverToken) return;
            cover.previous = cover.current;
            cover.current = { img, clean };
            cover.t0 = performance.now();
            baseDirty = true;
            coverPalette = clean ? paletteFor(url, img) : accentPalette();
            setPalette(coverPalette);
            setSoft();
            applyTint(root, mode.tint ? coverPalette : null);
            applyGlow(root, coverPalette);
            refresh();
        };
        loadImageAnyhow(url).then(({ img, clean }) => done(img, clean), () => {});
    }

    // --- Colours ---

    function paletteNow(now) {
        const k = reduced ? 1 : easeInOut(clamp01((now - pal.t0) / PALETTE_FADE_MS));
        return pal.from.map((c, i) => mix(c, pal.to[i], k));
    }

    // Starts the new fade from wherever the previous one had got to.
    function setPalette(palette) {
        const now = performance.now();
        pal.from = paletteNow(now);
        pal.to = palette || DEFAULT_PALETTE;
        pal.t0 = now;
    }

    // --- Base layer ---

    function blurFading(now) {
        return !!cover.previous && !reduced && now - cover.t0 < COVER_FADE_MS;
    }

    // A canvas once tainted stays so: when no cover without CORS is on it any
    // more, it is swapped for a fresh one the warp pass can read again.
    function cleanBase(now) {
        if (!baseTainted) return;
        const shown = mode.base === 'blur' ? [cover.current, blurFading(now) ? cover.previous : null] : [];
        if (shown.some((c) => c && !c.clean)) return;
        const fresh = L.base.cloneNode(false);
        L.base.replaceWith(fresh);
        L.base = fresh;
        baseCtx = fresh.getContext('2d');
        baseTainted = false;
        baseSized = false;
    }

    function paintBlur(now) {
        const { width: w, height: h } = L.base;
        const k = reduced ? 1 : clamp01((now - cover.t0) / COVER_FADE_MS);
        const draw = (entry, alpha) => {
            drawCoverFit(baseCtx, entry.img, w, h, alpha);
            if (!entry.clean) baseTainted = true;
        };
        baseCtx.clearRect(0, 0, w, h);
        if (cover.previous && k < 1) draw(cover.previous, 1);
        // Eased with a sine, as Full App Display does.
        if (cover.current) draw(cover.current, Math.sin((k * Math.PI) / 2));
        if (k >= 1) cover.previous = null;
        // One more paint swaps a tainted canvas for a clean one.
        if (k >= 1 && baseTainted && cover.current && cover.current.clean) baseDirty = true;
    }

    function paintOrb(now) {
        if (!orbRequested) {
            orbRequested = true;
            loadImage(orbUrl, false).then((img) => {
                orb = img;
                baseDirty = true;
                refresh();
            }, () => {});
        }
        const { width: w, height: h } = L.base;
        drawOrb(baseCtx, w, h, orbColor(paletteNow(now)), phase, orb, tint, reduced);
    }

    function paintBase(now) {
        if (!baseCtx || mode.black) return;
        cleanBase(now);
        if (!baseSized) {
            sizeCanvas(L.base, BASE_DIVIDER[mode.base]);
            baseSized = true;
            baseDirty = true;
        }
        const blur = mode.base === 'blur';
        if (blur && !baseDirty && !blurFading(now)) return;
        baseDirty = false;
        if (mode.base === 'aura') drawAura(baseCtx, L.base.width, L.base.height, paletteNow(now), phase);
        else if (mode.base === 'orb') paintOrb(now);
        else paintBlur(now);
        baseVersion += 1;
    }

    // --- Motion layers ---

    // The warp canvas takes over from the plain one only once it has drawn a
    // frame, and hands back whenever it cannot draw: never a blank frame.
    function showGl(show) {
        if (glShown === show) return;
        glShown = show;
        L.gl.style.visibility = show ? 'visible' : '';
        L.source.style.visibility = show ? 'hidden' : '';
    }

    function showFx(show) {
        if (fxShown === show) return;
        fxShown = show;
        L.fx.style.visibility = show ? 'visible' : '';
        if (!show && fxCtx) fxCtx.clearRect(0, 0, L.fx.width, L.fx.height);
    }

    function paintStage(drive) {
        const d = amp.drift * lvl.drift;
        // The bass swells it further than the breath does.
        const p = amp.pulse * lvl.pulse * drive * (1 + 1.2 * audio.mix);
        let transform = '';
        if (d > 0 || p > 0) {
            const move = DRIFT_MOVE * d;
            const tx = move * Math.sin((phase * TAU) / 47 + 1.3);
            const ty = move * Math.cos((phase * TAU) / 61);
            let scale = 1 + (2 * DRIFT_MOVE + DRIFT_ZOOM + 0.01) * d + DRIFT_ZOOM * d * Math.sin((phase * TAU) / 73);
            scale *= 1 + PULSE_SCALE * p;
            transform = `translate3d(${(tx * 100).toFixed(3)}%, ${(ty * 100).toFixed(3)}%, 0) scale(${scale.toFixed(4)})`;
        }
        if (transform === stageTransform) return;
        L.stage.style.transform = transform;
        stageTransform = transform;
    }

    function paintGlow(x, y, r, c, alpha, mid) {
        const g = fxCtx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, rgba(c, alpha));
        if (mid) g.addColorStop(0.45, rgba(c, alpha * 0.4));
        g.addColorStop(1, rgba(c, 0));
        fxCtx.fillStyle = g;
        fxCtx.fillRect(0, 0, L.fx.width, L.fx.height);
    }

    function paintFx(drive, now) {
        const o = amp.orbit * lvl.orbit;
        const p = amp.pulse * lvl.pulse * drive;
        const l = amp.light * lvl.light * audio.glow;
        if (!fxCtx || (o <= 0 && p <= 0 && l <= 0.001)) {
            showFx(false);
            return;
        }
        if (!fxSized) {
            sizeCanvas(L.fx, FX_DIVIDER);
            fxSized = true;
        }
        const { width: w, height: h } = L.fx;
        const big = Math.max(w, h);
        const glows = glowColors(paletteNow(now));
        fxCtx.clearRect(0, 0, w, h);
        if (o > 0) {
            ORBITS.forEach((spec, i) => {
                const angle = spec.start + (spec.dir * phase * TAU) / spec.period;
                const alpha = o * (0.85 + 0.15 * Math.sin(phase * 0.23 + i * 2.1));
                paintGlow(w * (0.5 + spec.rx * Math.cos(angle)), h * (0.5 + spec.ry * Math.sin(angle)), big * spec.size, glows[i], alpha, true);
            });
        }
        // With the music the pulse's light stays modest: the bass light is there for the hits.
        if (p > 0) paintGlow(w / 2, h / 2, big * 0.6, glows[0], PULSE_LIGHT * p * (1 - audio.mix) + Math.min(0.1, 0.1 * p) * audio.mix, false);
        // A pale tint of the cover, never pure white, a little above the middle.
        if (l > 0.001) {
            const g = fxCtx.createRadialGradient(w / 2, h * 0.48, 0, w / 2, h * 0.48, big * 0.75);
            const c = mix(glows[0], [255, 255, 255], 0.55);
            g.addColorStop(0, rgba(c, l));
            g.addColorStop(0.55, rgba(c, l * 0.45));
            g.addColorStop(1, rgba(c, 0));
            fxCtx.fillStyle = g;
            fxCtx.fillRect(0, 0, w, h);
        }
        showFx(true);
    }

    function paintGl() {
        const w = amp.warp * lvl.warp;
        const t = amp.twirl * lvl.twirl;
        if ((w <= 0 && t <= 0) || glBroken) {
            showGl(false);
            return;
        }
        if (!renderer) {
            renderer = createWarpRenderer(L.gl);
            if (!renderer) {
                glBroken = true;
                return;
            }
            glSized = false;
        }
        const src = L.base;
        if (src !== uploaded.canvas) uploaded = { canvas: src, version: -1, failed: false };
        if (uploaded.failed) {
            showGl(false);
            return;
        }
        if (baseVersion !== uploaded.version) {
            if (!renderer.upload(src)) {
                // Tainted: no point trying again on every frame.
                uploaded.failed = true;
                showGl(false);
                return;
            }
            uploaded.version = baseVersion;
        }
        if (!glSized) {
            sizeCanvas(L.gl, GL_DIVIDER[mode.base]);
            glSized = true;
        }
        const twist = t * Math.sin(phase * TWIRL_RATE);
        showGl(renderer.draw({
            aspect: L.gl.width / L.gl.height,
            // The bass pushes the liquid a little further.
            warp: w * (1 + 0.8 * swell),
            twirl: twist,
            // Displaced samples reach a little past the picture: a few
            // percent of zoom keeps them on it.
            zoom: 1 - Math.min(0.15, w * 0.5 + Math.abs(twist) * 0.03),
            o1: [...circle(phase, 0.031, 0), ...circle(phase, 0.026, 2.1)],
            o2: [...circle(phase, 0.021, 4.2), ...circle(phase, 0.017, 1.3)],
        }));
    }

    function onContextLost(event) {
        event.preventDefault();
        glBroken = true;
        renderer = null;
        showGl(false);
    }

    // The pulse is tied to playback (it fades out on pause), the light to
    // the music's levels.
    function motionOn(key) {
        if (!mode.motions.has(key)) return false;
        if (key === 'pulse') return playing;
        if (key === 'light') return heard();
        return true;
    }

    // --- The music ---

    function heard() {
        return mode.react && playing && performance.now() - audio.at < LEVEL_STALE_MS;
    }

    function stepAudio(dt, now) {
        const on = heard();
        audio.mix += ((on ? 1 : 0) - audio.mix) * Math.min(1, dt * 2);
        if (!on) {
            audio.env -= audio.env * Math.min(1, dt / BASS_RELEASE_S);
            audio.glow -= audio.glow * Math.min(1, dt / LIGHT_RELEASE_S);
            return;
        }
        const b = audio.bass;
        const tau = b > audio.env ? BASS_ATTACK_S : BASS_RELEASE_S;
        audio.env += (b - audio.env) * Math.min(1, dt / tau);
        const k = Math.min(1, dt / MEAN_TAU_S);
        audio.mean += (b - audio.mean) * k;
        audio.dev += (Math.abs(b - audio.mean) - audio.dev) * k;
        // The light follows the bass's jumps over its own mean, not its level.
        const hit = clamp01((b - audio.mean - 0.02) * 4);
        audio.glow += (hit - audio.glow) * Math.min(1, dt / (hit > audio.glow ? LIGHT_ATTACK_S : LIGHT_RELEASE_S));
        if (b > 0.06 && b > audio.mean + Math.max(0.03, 1.5 * audio.dev) && now - audio.lastBeat > MIN_BEAT_GAP_MS) {
            audio.lastBeat = now;
            rings.push({ t0: now, strength: Math.min(1, 0.5 + (b - audio.mean) * 4) });
            if (rings.length > RINGS_MAX) rings.shift();
        }
    }

    // The visualizer, behind the cover: a canvas twice its size, centred on it.
    function paintViz(now) {
        const art = root.querySelector('.npfs__art');
        if (!mode.viz || !art || reduced || held) {
            if (viz) viz.canvas.style.visibility = 'hidden';
            return;
        }
        if (!viz || !viz.canvas.isConnected) {
            const canvas = document.createElement('canvas');
            canvas.className = 'npbg-viz';
            canvas.setAttribute('aria-hidden', 'true');
            art.parentNode.insertBefore(canvas, art);
            viz = { canvas, ctx: canvas.getContext('2d'), w: 0 };
        }
        const aw = art.offsetWidth;
        if (!aw || !viz.ctx) return;
        const size = aw * 2;
        const c = viz.canvas;
        c.style.visibility = 'visible';
        c.style.left = `${art.offsetLeft + aw / 2 - size / 2}px`;
        c.style.top = `${art.offsetTop + art.offsetHeight / 2 - size / 2}px`;
        c.style.width = `${size}px`;
        c.style.height = `${size}px`;
        const px = Math.round(size / 2); // half resolution: it is all soft light
        if (viz.w !== px) {
            c.width = px;
            c.height = px;
            viz.w = px;
        }
        const ctx = viz.ctx;
        const glow = glowColors(paletteNow(now));
        const mid = px / 2;
        const side = px / 2; // the cover's side, in canvas pixels
        ctx.clearRect(0, 0, px, px);
        const e = heard() ? audio.env : 0.25 + 0.15 * Math.sin((breath * TAU) / BREATH_S);
        // The glow swells with the bass, from the cover's edge outwards, in a
        // light tint of its colours (seen on a bright background too).
        const light = mix(glow[0], [255, 255, 255], 0.35);
        const r = side * (0.9 + 0.55 * e);
        const g = ctx.createRadialGradient(mid, mid, side * 0.45, mid, mid, r);
        g.addColorStop(0, rgba(light, 0.75 + 0.25 * e));
        g.addColorStop(0.4, rgba(glow[0], 0.45 + 0.35 * e));
        g.addColorStop(1, rgba(glow[1], 0));
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, px, px);
        // The beats: rounded squares leaving the cover, fading out.
        for (let i = rings.length - 1; i >= 0; i--) {
            const k = (now - rings[i].t0) / (RING_S * 1000);
            if (k >= 1) {
                rings.splice(i, 1);
                continue;
            }
            const half = (side / 2) * (1.02 + 0.9 * k);
            ctx.lineWidth = Math.max(1, side * 0.04 * (1 - k));
            ctx.strokeStyle = rgba(light, 0.85 * rings[i].strength * (1 - k) ** 1.5);
            ctx.beginPath();
            if (ctx.roundRect) ctx.roundRect(mid - half, mid - half, half * 2, half * 2, half * 0.12);
            else ctx.rect(mid - half, mid - half, half * 2, half * 2);
            ctx.stroke();
        }
    }

    function easeMotion(dt) {
        const ease = Math.min(1, dt * AMP_EASE);
        const target = LEVELS[mode.level] || LEVELS.medium;
        MOTION_KEYS.forEach((key) => {
            const goal = motionOn(key) ? 1 : 0;
            amp[key] += (goal - amp[key]) * ease;
            if (Math.abs(goal - amp[key]) < 0.002) amp[key] = goal;
            lvl[key] += (target[key] - lvl[key]) * ease;
        });
    }

    // --- Loop ---

    function running() {
        return alive && on && visible && !reduced && !held;
    }

    function needsFrames(now) {
        // Black: the layer is hidden, only the visualizer (or a fading motion) shows.
        if (mode.black) return mode.viz || MOTION_KEYS.some((key) => amp[key] > 0);
        if (mode.base !== 'blur' || baseDirty || blurFading(now) || mode.viz) return true;
        return MOTION_KEYS.some((key) => motionOn(key) || amp[key] > 0);
    }

    function frame(now) {
        raf = 0;
        if (!running()) {
            last = 0;
            return;
        }
        raf = requestAnimationFrame(frame);
        if (last && now - last < FRAME_MS - 2) return;
        const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
        last = now;
        // Ease towards the target speed over a second or two, so pausing
        // reads as the scene slowing down, not freezing.
        speed += ((playing ? 1 : PAUSED_SPEED) - speed) * Math.min(1, dt * 1.2);
        phase += dt * speed * mode.speed;
        breath += dt;
        easeMotion(dt);
        stepAudio(dt, now);
        swell += ((heard() ? audio.env : 0) - swell) * Math.min(1, dt * 1.5);
        // The music's bass when it is heard, a slow breath otherwise, eased
        // from one to the other.
        const breathe = (1 - Math.cos((breath * TAU) / BREATH_S)) / 2;
        const drive = breathe * (1 - audio.mix) + audio.env * audio.mix;
        paintBase(now);
        paintStage(drive);
        paintFx(drive, now);
        paintGl();
        paintViz(now);
        if (!needsFrames(now)) {
            cancelAnimationFrame(raf);
            raf = 0;
            last = 0;
        }
    }

    // Reduced motion: one still frame, no motion layer at all.
    function renderStill() {
        MOTION_KEYS.forEach((key) => { amp[key] = 0; });
        baseDirty = true;
        paintBase(performance.now());
        paintStage(0);
        showFx(false);
        showGl(false);
        if (viz) viz.canvas.style.visibility = 'hidden';
    }

    // Called after any change: wakes the loop, or redraws the still frame.
    function refresh() {
        if (!alive) return;
        if (on && grain > 0) paintGrain(L.grain);
        if (reduced) {
            if (on && visible && !held) renderStill();
            return;
        }
        if (!raf && running()) raf = requestAnimationFrame(frame);
    }

    // --- Wiring ---

    function onResize() {
        baseSized = false;
        fxSized = false;
        glSized = false;
        refresh();
    }

    function onVisibility() {
        visible = !document.hidden;
        refresh();
    }

    function onReducedChange() {
        reduced = !!reducedQuery.matches;
        if (reduced) {
            cancelAnimationFrame(raf);
            raf = 0;
            last = 0;
        }
        refresh();
    }

    const rootObserver = new MutationObserver(readRoot);
    rootObserver.observe(root, { attributes: true, attributeFilter: ['class'] });
    const treeObserver = new MutationObserver(readCover);
    treeObserver.observe(root, { attributes: true, subtree: true, attributeFilter: ['src'] });
    const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    if (resizeObserver) resizeObserver.observe(L.wrap);
    else window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    reducedQuery?.addEventListener?.('change', onReducedChange);
    L.gl.addEventListener('webglcontextlost', onContextLost);

    configure(null);
    Object.assign(lvl, LEVELS[mode.level]); // no easing in from another level on the first frame
    readCover();
    readRoot();
    refresh();

    let configured = false;
    const handle = {
        /// The setting to draw (np-backdrop-settings.js readBackdrop()).
        configure(cfg) {
            configure(cfg);
            if (!configured) Object.assign(lvl, LEVELS[mode.level]);
            configured = true;
        },
        /// The music, 0 to 1: its bass and its whole level (KaonaMeter).
        setLevel(bass, level) {
            audio.bass = clamp01(Number(bass) || 0);
            audio.level = clamp01(Number(level) || 0);
            audio.at = performance.now();
            // Still frame (reduced motion): the levels change nothing on it.
            if (!raf && !reduced) refresh();
        },
        destroy() {
            if (!alive) return;
            alive = false;
            coverToken += 1;
            cancelAnimationFrame(raf);
            raf = 0;
            rootObserver.disconnect();
            treeObserver.disconnect();
            if (resizeObserver) resizeObserver.disconnect();
            else window.removeEventListener('resize', onResize);
            document.removeEventListener('visibilitychange', onVisibility);
            reducedQuery?.removeEventListener?.('change', onReducedChange);
            L.gl.removeEventListener('webglcontextlost', onContextLost);
            applyTint(root, null);
            renderer?.dispose();
            renderer = null;
            if (viz) viz.canvas.remove();
            L.wrap.remove();
            root.classList.remove('has-npbg');
            attached.delete(root);
        },
    };
    attached.set(root, handle);
    return handle;
}
