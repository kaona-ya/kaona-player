// Kaona Video — Visual Themes, Accent Swatches, Living Cover (Affiche vivante) & Card/Hero Tinting
// Ported from Kaona Music (kaona-app/src/app/themes.js & accent.js) so Kaona Video shares the
// exact same visual identity, 6 skins, 9 accent swatches, and 3-blob Living Cover ambient glow.

export const THEMES = [
    { id: 'default', label: 'Sombre (Kaona)' },
    { id: 'light', label: 'Clair' },
    { id: 'oled', label: 'Noir OLED' },
    { id: 'warm', label: 'Ambre chaud' },
    { id: 'violet', label: 'Violet' },
    { id: 'glass', label: 'Verre (translucide)' },
    { id: 'dynamic', label: 'Dynamique (affiche)' },
];

export const ACCENT_SWATCHES = [
    { id: 'lavender', label: 'Lavande', hex: '#9b8cff' },
    { id: 'rose', label: 'Rose corail', hex: '#ff7ab6' },
    { id: 'cyan', label: 'Cyan polaire', hex: '#64d2ff' },
    { id: 'emerald', label: 'Émeraude', hex: '#5ce1a6' },
    { id: 'amber', label: 'Ambre', hex: '#ffb35c' },
    { id: 'crimson', label: 'Carmin', hex: '#ff6b6b' },
    { id: 'indigo', label: 'Indigo', hex: '#7c83ff' },
    { id: 'lime', label: 'Citron vert', hex: '#b8f26b' },
    { id: 'gold', label: 'Or doux', hex: '#f5d06f' },
];

export function hexToRgbTuple(hex) {
    const clean = String(hex || '').trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbTupleToHex(rgb) {
    if (!Array.isArray(rgb) || rgb.length < 3) return '#9b8cff';
    const clamp = (v) => Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
    return (
        '#' +
        [clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2])]
            .map((v) => v.toString(16).padStart(2, '0'))
            .join('')
    );
}

export function liftForDarkUi([r, g, b]) {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    let nr = r;
    let ng = g;
    let nb = b;
    if (lum < 110) {
        const lift = (115 - lum) / 255;
        nr = Math.round(r + (255 - r) * lift);
        ng = Math.round(g + (255 - g) * lift);
        nb = Math.round(b + (255 - b) * lift);
    } else if (lum > 225) {
        nr = Math.round(r * 0.85);
        ng = Math.round(g * 0.85);
        nb = Math.round(b * 0.85);
    }
    return [nr, ng, nb];
}

export function companionTuple([r, g, b]) {
    return [
        Math.min(255, Math.round(r * 0.65 + b * 0.35 + 30)),
        Math.min(255, Math.round(g * 0.75 + r * 0.25 + 25)),
        Math.min(255, Math.round(b * 0.8 + g * 0.2 + 35)),
    ];
}

/**
 * Extracts 3 distinct vivid RGB tuples from RGBA pixel data for the Living Cover
 * ambient blobs (`--lc-0`, `--lc-1`, `--lc-2`).
 */
export function extractLivingPaletteFromPixels(data, pixelCount) {
    const buckets = new Map();
    for (let i = 0; i < pixelCount * 4; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a < 128) continue;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        if (max < 24) continue;
        const sat = max === 0 ? 0 : (max - min) / max;
        const weight = 1 + sat * 5 + (max > 60 && max < 235 ? 1.5 : 0);
        const key = `${r >> 5},${g >> 5},${b >> 5}`;
        let bk = buckets.get(key);
        if (!bk) {
            bk = { w: 0, r: 0, g: 0, b: 0 };
            buckets.set(key, bk);
        }
        bk.w += weight;
        bk.r += r * weight;
        bk.g += g * weight;
        bk.b += b * weight;
    }
    if (!buckets.size) {
        return [
            [155, 140, 255],
            [255, 122, 182],
            [100, 210, 255],
        ];
    }
    const sorted = [...buckets.values()]
        .sort((a, b) => b.w - a.w)
        .map((bk) => liftForDarkUi([Math.round(bk.r / bk.w), Math.round(bk.g / bk.w), Math.round(bk.b / bk.w)]));

    const picked = [sorted[0]];
    const dist = (c1, c2) => Math.hypot(c1[0] - c2[0], c1[1] - c2[1], c1[2] - c2[2]);
    for (const cand of sorted.slice(1)) {
        if (picked.every((p) => dist(p, cand) >= 48)) {
            picked.push(cand);
            if (picked.length >= 3) break;
        }
    }
    while (picked.length < 3) {
        picked.push(companionTuple(picked[picked.length - 1]));
    }
    return picked;
}

/**
 * Derives dark background & panel surfaces (`--dyn-bg`, `--dyn-bg-2`) from a primary RGB tuple
 * for the `dynamic` theme.
 */
export function deriveDynamicSurfaces([r = 155, g = 140, b = 255] = []) {
    const bg = [
        Math.max(6, Math.min(28, Math.round(r * 0.08 + 7))),
        Math.max(6, Math.min(28, Math.round(g * 0.08 + 8))),
        Math.max(8, Math.min(34, Math.round(b * 0.1 + 11))),
    ];
    const bg2 = [
        Math.max(10, Math.min(42, Math.round(r * 0.13 + 12))),
        Math.max(10, Math.min(42, Math.round(g * 0.13 + 13))),
        Math.max(14, Math.min(50, Math.round(b * 0.15 + 17))),
    ];
    return {
        bgHex: rgbTupleToHex(bg),
        bg2Hex: rgbTupleToHex(bg2),
        bgRgb: bg,
        bg2Rgb: bg2,
    };
}

/**
 * Deterministic rich palette from a title/seed string when an image URL is unavailable or fails CORS.
 */
export function paletteFromSeed(seed = '') {
    const s = String(seed || 'Kaona Video');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    const hue0 = Math.abs(h) % 360;
    const hue1 = (hue0 + 52) % 360;
    const hue2 = (hue0 + 295) % 360;
    const hslToRgb = (deg, sat = 0.78, light = 0.66) => {
        const c = (1 - Math.abs(2 * light - 1)) * sat;
        const x = c * (1 - Math.abs(((deg / 60) % 2) - 1));
        const m = light - c / 2;
        let r = 0, g = 0, b = 0;
        if (deg < 60) [r, g, b] = [c, x, 0];
        else if (deg < 120) [r, g, b] = [x, c, 0];
        else if (deg < 180) [r, g, b] = [0, c, x];
        else if (deg < 240) [r, g, b] = [0, x, c];
        else if (deg < 300) [r, g, b] = [x, 0, c];
        else [r, g, b] = [c, 0, x];
        return [
            Math.round((r + m) * 255),
            Math.round((g + m) * 255),
            Math.round((b + m) * 255),
        ];
    };
    return [
        hslToRgb(hue0, 0.82, 0.68),
        hslToRgb(hue1, 0.78, 0.64),
        hslToRgb(hue2, 0.75, 0.66),
    ];
}

const paletteCache = new Map();

// Quatre lectures de couleurs à la fois au plus : la couleur du programme affiché passe avant les
// dizaines de cartes d'une grille.
let paletteBusy = 0;
const paletteWaiting = [];
function paletteSlot() {
    if (paletteBusy < 4) {
        paletteBusy += 1;
        return Promise.resolve();
    }
    return new Promise((resolve) => paletteWaiting.push(resolve));
}
function paletteDone() {
    const next = paletteWaiting.shift();
    if (next) next();
    else paletteBusy = Math.max(0, paletteBusy - 1);
}

export async function extractPaletteFromUrl(url, fetchImpl = null, fallbackSeed = '') {
    const key = String(url || fallbackSeed || '').trim();
    if (!key) return null;
    if (paletteCache.has(key)) return paletteCache.get(key);
    if (!url || typeof document === 'undefined' || typeof Image === 'undefined') {
        const seeded = paletteFromSeed(key);
        paletteCache.set(key, seeded);
        return seeded;
    }

    const sampleImg = (img) => {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext && canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const colors = extractLivingPaletteFromPixels(data, size * size);
        paletteCache.set(key, colors);
        return colors;
    };

    const loadImg = (src, cors) =>
        new Promise((resolve) => {
            const img = new Image();
            if (cors) img.crossOrigin = 'anonymous';
            img.onload = () => {
                try {
                    resolve(sampleImg(img));
                } catch {
                    resolve(null);
                }
            };
            img.onerror = () => resolve(null);
            img.src = src;
        });

    // Les couleurs se lisent sur 24 × 24 px : une image Jellyfin minuscule suffit (avant, l'affiche ou le
    // fond entiers, 600 à 1920 px, se téléchargeaient une deuxième fois pour ça : l'accent tardait).
    const src = /\/Items\/[^/]+\/Images\//.test(url) && /[?&]maxWidth=\d+/.test(url) ? url.replace(/([?&])maxWidth=\d+/, '$1maxWidth=48').replace(/([?&])quality=\d+/, '$1quality=60') : url;
    await paletteSlot();
    let colors;
    try {
        colors = await loadImg(src, true);
    } finally {
        paletteDone();
    }
    if (!colors && fetchImpl && /^https?:/i.test(src) && typeof URL !== 'undefined' && URL.createObjectURL) {
        try {
            const r = await fetchImpl(src);
            if (r && r.ok) {
                const blobUrl = URL.createObjectURL(await r.blob());
                try {
                    colors = await loadImg(blobUrl, false);
                } finally {
                    URL.revokeObjectURL(blobUrl);
                }
            }
        } catch {
            /* ignore network/CORS fallback error */
        }
    }
    if (!colors) {
        colors = paletteFromSeed(fallbackSeed || url);
        paletteCache.set(key, colors);
    }
    return colors;
}

export function setAccentRgb(primary, secondary = null) {
    if (typeof document === 'undefined' || !document.documentElement || !Array.isArray(primary)) return;
    const p = liftForDarkUi(primary);
    const s = Array.isArray(secondary) ? liftForDarkUi(secondary) : companionTuple(p);
    const root = document.documentElement.style;
    const pHex = rgbTupleToHex(p);
    const sHex = rgbTupleToHex(s);
    root.setProperty('--k-accent', pHex);
    root.setProperty('--k-accent-2', sHex);
    root.setProperty('--k-accent-rgb', `${p[0]}, ${p[1]}, ${p[2]}`);
    root.setProperty('--k-accent-2-rgb', `${s[0]}, ${s[1]}, ${s[2]}`);
}

export function resetAccent() {
    if (typeof document === 'undefined' || !document.documentElement) return;
    const root = document.documentElement.style;
    root.setProperty('--k-accent', '#9b8cff');
    root.setProperty('--k-accent-2', '#8fd3ff');
    root.setProperty('--k-accent-rgb', '155, 140, 255');
    root.setProperty('--k-accent-2-rgb', '143, 211, 255');
}

import { createFlowBackground } from './flow-bg.js';

export function createThemeManager({ db, root = null, fetchImpl = null, onPalette = null } = {}) {
    let currentTheme = 'default';
    let customAccent = '';
    // Living Cover (Affiche vivante) is ON by default so Kaona Video immediately adapts to the active programme!
    let livingCover = true;
    let livingIntensity = 0.62;
    let cardTint = true;
    // Le fond animé (flow-bg.js) à la place du halo : l'affiche floutée en mouvement.
    let livingFlow = false;
    let flow = null;
    let glowEl = null;
    let dynBackdropEl = null;
    let lastCoverUrl = '';
    let lastSeedTitle = '';
    let lastPalette = null;

    function ensureGlowEl() {
        if (glowEl || typeof document === 'undefined') return glowEl;
        const host = root || document.getElementById('kaona') || document.body;
        if (!host) return null;
        glowEl = document.createElement('div');
        glowEl.className = 'living-cover';
        glowEl.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < 3; i++) {
            const blob = document.createElement('div');
            blob.className = `living-cover__blob living-cover__blob--${i}`;
            glowEl.append(blob);
        }
        if (typeof host.prepend === 'function') host.prepend(glowEl);
        else if (typeof host.append === 'function') host.append(glowEl);
        return glowEl;
    }

    function ensureDynamicBackdropEl() {
        if (dynBackdropEl || typeof document === 'undefined') return dynBackdropEl;
        const host = root || document.getElementById('kaona') || document.body;
        if (!host) return null;
        dynBackdropEl = document.createElement('div');
        dynBackdropEl.className = 'dynamic-backdrop';
        dynBackdropEl.setAttribute('aria-hidden', 'true');
        if (typeof host.prepend === 'function') host.prepend(dynBackdropEl);
        else if (typeof host.append === 'function') host.append(dynBackdropEl);
        return dynBackdropEl;
    }

    function applyThemeDom(themeId) {
        currentTheme = THEMES.some((t) => t.id === themeId) ? themeId : 'default';
        if (typeof document !== 'undefined' && document.documentElement) {
            if (currentTheme === 'default') {
                document.documentElement.removeAttribute('data-theme');
            } else {
                document.documentElement.setAttribute('data-theme', currentTheme);
            }
        }
        syncDynamicBackdrop();
    }

    function syncDynamicBackdrop() {
        if (typeof document === 'undefined' || !document.documentElement) return;
        const el = ensureDynamicBackdropEl();
        const isDyn = currentTheme === 'dynamic';
        if (el) {
            el.classList.toggle('is-on', isDyn && !!lastCoverUrl);
            if (isDyn && lastCoverUrl) {
                el.style.backgroundImage = `url("${lastCoverUrl.replace(/"/g, '\\"')}")`;
            }
        }
        if (isDyn && lastPalette && lastPalette[0]) {
            const surf = deriveDynamicSurfaces(lastPalette[0]);
            document.documentElement.style.setProperty('--dyn-bg', surf.bgHex);
            document.documentElement.style.setProperty('--dyn-bg-2', surf.bg2Hex);
        } else {
            document.documentElement.style.removeProperty?.('--dyn-bg');
            document.documentElement.style.removeProperty?.('--dyn-bg-2');
        }
    }

    function applyCardTintDom(enabled) {
        cardTint = enabled !== false;
        if (typeof document !== 'undefined' && document.documentElement) {
            document.documentElement.setAttribute('data-card-tint', cardTint ? 'on' : 'off');
        }
    }

    function applyCustomAccentDom(hex) {
        customAccent = String(hex || '').trim();
        const rgb = hexToRgbTuple(customAccent);
        if (!rgb) return false;
        setAccentRgb(rgb);
        return true;
    }

    function applyLivingDom() {
        const el = ensureGlowEl();
        if (typeof document !== 'undefined' && document.documentElement) {
            if (livingCover) document.documentElement.setAttribute('data-living', 'on');
            else document.documentElement.removeAttribute('data-living');
            if (livingCover && livingFlow) document.documentElement.setAttribute('data-living-flow', 'on');
            else document.documentElement.removeAttribute('data-living-flow');
        }
        if (!el) return;
        // La force reste dans les couleurs : `is-on` seul fait apparaître ou disparaître la lueur en fondu.
        el.classList.toggle('is-on', !!livingCover && !livingFlow);
        el.style.setProperty('--lc-opacity', String(livingIntensity));
        if (livingCover && livingFlow && !flow) {
            const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
            // La box (Google TV) : une toile à mi-définition, 24 images par seconde.
            const lowPower = typeof document !== 'undefined' && document.documentElement.classList.contains('is-tv');
            flow = createFlowBackground({ host: root, reducedMotion: reduce, lowPower });
            if (flow && lastPalette) flow.setColors(lastPalette);
        }
        if (flow) {
            flow.setIntensity(livingIntensity);
            flow.setOn(livingCover && livingFlow);
        }
    }

    async function updateLivingCover(url, seedTitle = '') {
        lastCoverUrl = String(url || '').trim();
        if (seedTitle) lastSeedTitle = String(seedTitle);

        const needPalette = livingCover || currentTheme === 'dynamic';
        if (!needPalette) return null;
        const el = ensureGlowEl();
        const colors = await extractPaletteFromUrl(lastCoverUrl, fetchImpl, lastSeedTitle || 'Kaona Video');
        if (!colors) return null;
        lastPalette = colors;
        if (flow) flow.setColors(colors);
        if (el) {
            colors.forEach(([r, g, b], idx) => {
                el.style.setProperty(`--lc-${idx}`, `${r}, ${g}, ${b}`);
            });
        }
        syncDynamicBackdrop();
        if (livingCover) {
            setAccentRgb(colors[0], colors[1]);
        }
        if (typeof onPalette === 'function') onPalette(livingCover ? colors : null);
        return colors;
    }

    async function load() {
        if (!db || !db.settings) {
            applyThemeDom(currentTheme);
            applyCardTintDom(cardTint);
            applyLivingDom();
            await updateLivingCover('', 'Kaona Video');
            return;
        }
        const [savedTheme, savedAccent, savedLiving, savedIntensity, savedCardTint, savedFlow] = await Promise.all([
            db.settings.get('theme:id', 'default').catch(() => 'default'),
            db.settings.get('theme:accent', '').catch(() => ''),
            // 0.3.22 : l'Affiche vivante et la teinte des cartes sont coupées par défaut (Réglages,
            // Apparence, « Couleurs vivantes », pour les mettre).
            db.settings.get('theme:livingCover', false).catch(() => false),
            db.settings.get('theme:livingIntensity', 0.62).catch(() => 0.62),
            db.settings.get('theme:cardTint', false).catch(() => false),
            db.settings.get('theme:livingFlow', false).catch(() => false),
        ]);
        livingFlow = savedFlow === true;
        applyThemeDom(savedTheme || 'default');
        applyCardTintDom(savedCardTint === true);
        livingCover = savedLiving === true;
        livingIntensity = Math.max(0.15, Math.min(1, Number(savedIntensity) || 0.62));
        applyLivingDom();
        if (savedAccent) {
            customAccent = String(savedAccent);
            if (!livingCover) applyCustomAccentDom(savedAccent);
        }
        await updateLivingCover(lastCoverUrl, lastSeedTitle || 'Kaona Video');
    }

    return {
        load,
        get current() {
            return currentTheme;
        },
        get livingCover() {
            return livingCover;
        },
        get livingFlow() {
            return livingFlow;
        },
        // « Fond animé » : l'affiche floutée en mouvement au lieu du halo (l'affiche vivante reste active).
        async setLivingFlow(on) {
            livingFlow = !!on;
            applyLivingDom();
            if (flow && livingFlow && lastPalette) flow.setColors(lastPalette);
            if (db && db.settings) await db.settings.set('theme:livingFlow', livingFlow);
        },
        get livingCoverIntensity() {
            return livingIntensity;
        },
        get cardTint() {
            return cardTint;
        },
        get customAccent() {
            return customAccent;
        },
        state: () => ({
            theme: currentTheme,
            customAccent,
            livingCover,
            livingIntensity,
            cardTint,
            lastCoverUrl,
            lastPalette,
        }),
        async setTheme(themeId) {
            applyThemeDom(themeId);
            if (currentTheme === 'dynamic' && (lastCoverUrl || lastSeedTitle)) {
                await updateLivingCover(lastCoverUrl, lastSeedTitle);
            }
            if (db && db.settings) await db.settings.set('theme:id', currentTheme);
        },
        async cycleTheme() {
            const idx = THEMES.findIndex((t) => t.id === currentTheme);
            const next = THEMES[(idx + 1) % THEMES.length] || THEMES[0];
            await this.setTheme(next.id);
            return next;
        },
        async setCardTint(on) {
            applyCardTintDom(!!on);
            if (db && db.settings) await db.settings.set('theme:cardTint', cardTint);
        },
        async setCustomAccent(hex) {
            const clean = String(hex || '').trim();
            customAccent = clean;
            if (clean && !livingCover) applyCustomAccentDom(clean);
            else if (!clean && !livingCover) resetAccent();
            if (db && db.settings) await db.settings.set('theme:accent', customAccent);
        },
        async setLivingCover(on) {
            livingCover = !!on;
            applyLivingDom();
            if (livingCover) {
                await updateLivingCover(lastCoverUrl, lastSeedTitle || 'Kaona Video');
            } else {
                if (customAccent) applyCustomAccentDom(customAccent);
                else resetAccent();
                if (typeof onPalette === 'function') onPalette(null);
            }
            if (db && db.settings) await db.settings.set('theme:livingCover', livingCover);
        },
        async setLivingIntensity(val) {
            livingIntensity = Math.max(0.15, Math.min(1, Number(val) || 0.62));
            applyLivingDom();
            if (db && db.settings) await db.settings.set('theme:livingIntensity', livingIntensity);
        },
        async setLivingCoverIntensity(val) {
            return this.setLivingIntensity(val);
        },
        onCoverChange(url, seedTitle = '') {
            return updateLivingCover(url, seedTitle);
        },
        async tintCardFromUrl(cardEl, url, seedTitle = '') {
            if (!cardEl || !cardTint) return;
            // Une grille de 200 affiches : seules celles qui arrivent à l'écran lisent leur couleur.
            if (typeof IntersectionObserver === 'function' && !cardEl.__kvSeen) {
                await new Promise((resolve) => {
                    const io = new IntersectionObserver((entries) => {
                        if (entries.some((e) => e.isIntersecting)) {
                            io.disconnect();
                            resolve();
                        }
                    }, { rootMargin: '200px' });
                    io.observe(cardEl);
                });
                cardEl.__kvSeen = true;
            }
            const colors = await extractPaletteFromUrl(url, fetchImpl, seedTitle);
            if (colors && colors[0] && cardEl.style) {
                const [r, g, b] = colors[0];
                cardEl.style.setProperty('--card-tint-rgb', `${r}, ${g}, ${b}`);
            }
        },
        async tintHeroFromUrl(heroEl, url, seedTitle = '') {
            if (!heroEl || !cardTint) return;
            const colors = await extractPaletteFromUrl(url, fetchImpl, seedTitle);
            if (colors && colors[0] && heroEl.style) {
                const [r, g, b] = colors[0];
                heroEl.style.setProperty('--hero-tint-rgb', `${r}, ${g}, ${b}`);
                heroEl.classList.add('is-tinted');
            }
        },
    };
}
