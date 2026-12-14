// A cover's main colour, bright enough for black text on it: the Play pill
// of Home's cards (home-carousel.js), as Kaona Video's (its src/app/tint.js).
// The picture is read in a small canvas; a server that does
// not allow it (no Access-Control-Allow-Origin) leaves the pill white.

const cache = new Map();

function toHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let hue;
    if (max === r) hue = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    return [hue * 60, s, l];
}

/**
 * The hue most present among the picture's coloured pixels (the nearly grey,
 * black or white ones left out), its saturation kept between 45 and 75 %,
 * its lightness set at 72 %. { h, s, l } (degrees, 0–1, 0–1), or null.
 */
export function tintOfPixels(data) {
    const buckets = Array.from({ length: 12 }, () => ({ weight: 0, h: 0, s: 0 }));
    for (let i = 0; i < data.length; i += 4) {
        const [hue, s, l] = toHsl(data[i], data[i + 1], data[i + 2]);
        if (s < 0.22 || l < 0.12 || l > 0.9) continue;
        const b = buckets[Math.floor(hue / 30) % 12];
        const w = s * (1 - Math.abs(l - 0.5));
        b.weight += w;
        b.h += hue * w;
        b.s += s * w;
    }
    const best = buckets.reduce((a, b) => (b.weight > a.weight ? b : a));
    if (best.weight < 0.5) return null;
    return { h: Math.round(best.h / best.weight), s: Math.min(0.75, Math.max(0.45, best.s / best.weight)), l: 0.72 };
}

export function dominantTint(url) {
    if (!url || typeof Image === 'undefined' || typeof document === 'undefined') return Promise.resolve(null);
    if (cache.has(url)) return cache.get(url);
    const promise = new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.decoding = 'async';
        img.onload = () => {
            try {
                const size = 32;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, size, size);
                resolve(tintOfPixels(ctx.getImageData(0, 0, size, size).data));
            } catch {
                resolve(null);
            }
        };
        img.onerror = () => resolve(null);
        img.src = url;
    });
    cache.set(url, promise);
    return promise;
}

/** --tint (the pill's colour) on the element, when the picture gives one. */
export async function applyTint(el, url) {
    const tint = await dominantTint(url);
    if (!tint || !el) return;
    el.style.setProperty('--tint', `hsl(${tint.h} ${Math.round(tint.s * 100)}% ${Math.round(tint.l * 100)}%)`);
    el.classList.add('has-tint');
}
