// La couleur dominante d'une image (affiche ou fond), pour teinter le bouton Lecture.
// Jellyfin répond avec Access-Control-Allow-Origin: * : l'image peut être lue dans un canvas.

const cache = new Map();

function toHsl(r, g, b) {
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

/**
 * Teinte vive et lisible tirée de l'image : on ignore les pixels presque gris, presque noirs ou presque blancs,
 * on garde la teinte la plus représentée, puis on fixe saturation et luminosité pour qu'un texte noir reste lisible.
 * Renvoie { h, s, l } (degrés, 0–1, 0–1) ou null si l'image ne se lit pas.
 */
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
                const data = ctx.getImageData(0, 0, size, size).data;
                const buckets = new Array(12).fill(0).map(() => ({ weight: 0, h: 0, s: 0 }));
                for (let i = 0; i < data.length; i += 4) {
                    const [h, s, l] = toHsl(data[i], data[i + 1], data[i + 2]);
                    if (s < 0.22 || l < 0.12 || l > 0.9) continue;
                    const b = buckets[Math.floor(h / 30) % 12];
                    const w = s * (1 - Math.abs(l - 0.5));
                    b.weight += w;
                    b.h += h * w;
                    b.s += s * w;
                }
                const best = buckets.reduce((a, b) => (b.weight > a.weight ? b : a));
                if (best.weight < 0.5) return resolve(null);
                resolve({ h: Math.round(best.h / best.weight), s: Math.min(0.75, Math.max(0.45, best.s / best.weight)), l: 0.72 });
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

/** Pose --tint (couleur du bouton) sur l'élément, si l'image donne une teinte. */
export async function applyTint(el, url) {
    const tint = await dominantTint(url);
    if (!tint || !el) return;
    el.style.setProperty('--tint', `hsl(${tint.h} ${Math.round(tint.s * 100)}% ${Math.round(tint.l * 100)}%)`);
    el.style.setProperty('--tint-dim', `hsl(${tint.h} ${Math.round(tint.s * 100)}% 45%)`);
    el.classList.add('has-tint');
}
