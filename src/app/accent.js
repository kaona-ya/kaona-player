// The accent colour follows the cover of what plays: a dominant, saturated
// hue is read from the image and pushed into the theme's variables
// (--k-accent, --k-accent-2 and their rgb forms, used by the background
// glows). Grey covers, missing covers and images the canvas may not read
// (no CORS) leave the default lavender.

import { strictCover } from './spotify-brand.js';

const VARS = ['--k-accent', '--k-accent-2', '--k-accent-rgb', '--k-accent-2-rgb'];
const cache = new Map(); // cover url → hsl triple or null
let pending = 0;

// The accent chosen in Réglages › Apparence (themes.js, setChosenAccent):
// [rgb, rgb2] or null for Kaona's own. Chosen, it wins over the cover's and
// the Pochette vivante's (Lucas, 20 Nov.: changing it changed nothing while
// a cover's colour sat inline on <html>). It is written inline too, so the
// shell passes it on to Kaona Video and paints its own pill with it.
let chosen = null;
// What the cover asked for last, given back when the choice goes back to Kaona's.
let wanted = { kind: 'none' };

function writeVars(a1, a2) {
    if (typeof document === 'undefined') return;
    const st = document.documentElement.style;
    st.setProperty('--k-accent', `rgb(${a1.join(', ')})`);
    st.setProperty('--k-accent-2', `rgb(${a2.join(', ')})`);
    st.setProperty('--k-accent-rgb', a1.join(', '));
    st.setProperty('--k-accent-2-rgb', a2.join(', '));
}

/// The accent chosen in Apparence ([r, g, b] each), or null for Kaona's own
/// (the cover's then, when accent:cover or the Pochette vivante gives one).
export function setChosenAccent(a1, a2 = a1) {
    chosen = Array.isArray(a1) && a1.length === 3 ? [a1, Array.isArray(a2) && a2.length === 3 ? a2 : a1] : null;
    if (chosen) { pending++; writeVars(chosen[0], chosen[1]); return; }
    const w = wanted;
    if (w.kind === 'rgb') setAccentRgb(w.a1, w.a2);
    else if (w.kind === 'cover') applyAccentFromCover(w.url);
    else resetAccent();
}

// The app (Tauri) can fetch from Rust, without CORS: when a cover cannot be
// read by the canvas (a server, or a CDN cache, without CORS headers), its
// bytes are fetched that way and read from a same-origin blob instead.
let nativeFetch = null;
export function setAccentFetch(fetchImpl) { nativeFetch = typeof fetchImpl === 'function' ? fetchImpl : null; }

export function resetAccent() {
    pending++; // a cover still being read does not come back over it
    wanted = { kind: 'none' };
    if (chosen) return writeVars(chosen[0], chosen[1]);
    const s = document.documentElement.style;
    for (const v of VARS) s.removeProperty(v);
}

/// Two colours given as [r, g, b] (the Pochette vivante's, themes.js) as
/// the accent, in place of the one read from the cover.
export function setAccentRgb(a1, a2 = a1) {
    pending++;
    wanted = { kind: 'rgb', a1, a2 };
    if (chosen) return writeVars(chosen[0], chosen[1]);
    writeVars(a1, a2);
}

export async function applyAccentFromCover(url) {
    // A strict account's Spotify cover gives nothing: no colour is read from it.
    if (strictCover(url)) { wanted = { kind: 'none' }; return resetAccent(); }
    if (chosen) { pending++; wanted = { kind: 'cover', url }; return writeVars(chosen[0], chosen[1]); }
    const mine = ++pending;
    if (!url) return resetAccent();
    let hsl = cache.get(url);
    if (hsl === undefined) {
        hsl = await dominantHue(url).catch(() => null);
        cache.set(url, hsl);
    }
    if (mine !== pending) return; // another cover came since
    if (!hsl) return resetAccent();
    wanted = { kind: 'cover', url };
    const [h, s, l] = hsl;
    const a1 = hslToRgb(h, s, l);
    const a2 = hslToRgb((h + 40) % 360, Math.max(0.4, s - 0.1), Math.min(0.86, l + 0.08));
    writeVars(a1, a2);
}

// A cover's dominant colour as [hue, saturation, lightness] (or null): the
// iPhone's icon follows it (app-icon.js).
export async function coverHue(url) {
    if (!url || strictCover(url)) return null;
    let hsl = cache.get(url);
    if (hsl === undefined) {
        hsl = await dominantHue(url).catch(() => null);
        cache.set(url, hsl);
    }
    return hsl;
}

// The hue of a cover as an rgb triple (or null), for a page's own tint.
export async function coverColor(url) {
    if (!url || strictCover(url)) return null;
    let hsl = cache.get(url);
    if (hsl === undefined) {
        hsl = await dominantHue(url).catch(() => null);
        cache.set(url, hsl);
    }
    return hsl ? hslToRgb(hsl[0], hsl[1], 0.42) : null;
}

async function dominantHue(url) {
    try {
        return await hueOfImage(url, true);
    } catch (e) {
        if (!nativeFetch || /^(blob|data):/.test(url)) throw e;
        const res = await nativeFetch(url);
        if (!res.ok) throw new Error('cover ' + res.status);
        const blobUrl = URL.createObjectURL(await res.blob());
        try { return await hueOfImage(blobUrl, false); } finally { URL.revokeObjectURL(blobUrl); }
    }
}

async function hueOfImage(url, cors) {
    const img = new Image();
    if (cors) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('image')); img.src = url; });
    const n = 32;
    const cv = document.createElement('canvas');
    cv.width = n; cv.height = n;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0, n, n);
    const d = g.getImageData(0, 0, n, n).data; // throws on a tainted canvas
    let x = 0, y = 0, sat = 0, weight = 0;
    for (let i = 0; i < d.length; i += 4) {
        const [hue, s, l] = rgbToHsl(d[i], d[i + 1], d[i + 2]);
        // Saturated, mid-light pixels decide; near black and white do not.
        const w = s * Math.max(0, 1 - Math.abs(l - 0.5) * 1.8);
        if (w < 0.05) continue;
        const rad = (hue * Math.PI) / 180;
        x += Math.cos(rad) * w;
        y += Math.sin(rad) * w;
        sat += s * w;
        weight += w;
    }
    if (weight < n * n * 0.02) return null; // a grey cover: keep the default
    const hue = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    // Readable on the dark theme whatever the cover: bounded saturation, fixed lightness.
    return [hue, Math.min(0.72, Math.max(0.42, sat / weight)), 0.72];
}

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = h / 60;
    const xx = c * (1 - Math.abs((hp % 2) - 1));
    let r = 0, g = 0, b = 0;
    if (hp < 1) [r, g, b] = [c, xx, 0];
    else if (hp < 2) [r, g, b] = [xx, c, 0];
    else if (hp < 3) [r, g, b] = [0, c, xx];
    else if (hp < 4) [r, g, b] = [0, xx, c];
    else if (hp < 5) [r, g, b] = [xx, 0, c];
    else [r, g, b] = [c, 0, xx];
    const m = l - c / 2;
    return [r + m, g + m, b + m].map((v) => Math.round(v * 255));
}
