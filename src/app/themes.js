// Appearance & themes ported from Uppwind:
// - Visual themes: Dark, OLED Black, Warm, Violet, Glass, and
//   Dynamic (full-viewport blurred cover backdrop + WCAG-bounded surfaces).
// - Kaona's accent, 8 Uppwind accent swatches + custom hex colour
// - Living Cover (wall-glow): 3 vivid colours lifted from the current cover
//   projected as a soft ambient radial backdrop behind the app.
// - Dynamic card & album/playlist hero tinting from cover art.

import { h } from './dom.js';
import { t } from './i18n.js';
import { setChosenAccent } from './accent.js';
import { iconPath } from './icons.js';
import { strictCover } from './spotify-brand.js';
import { accentGesture, themeGesture } from './kit-gestures.js';
import { BRAND } from '../config/brand.js';

/** The background a theme will have (its --k-bg), read without showing it: set, read, put back, in one task. */
function newBackground(mode) {
    if (typeof document === 'undefined') return '';
    const html = document.documentElement;
    const before = html.dataset.theme;
    const eff = baseThemeOf(mode);
    if (!eff || eff === before) return '';
    html.dataset.theme = eff;
    const bg = getComputedStyle(html).getPropertyValue('--k-bg').trim();
    if (before == null) delete html.dataset.theme; else html.dataset.theme = before;
    return bg;
}

// The looks of the pages' round buttons (buttons.css, html[data-btn-style]): without outline, in a circle, in a square.
export const BUTTON_STYLES = ['plain', 'circle', 'square'];
export const buttonStyleOf = (v) => (BUTTON_STYLES.includes(v) ? v : 'plain');

// The whole interface's look (html[data-look]): Kaona's own, or Uppwind's (look-uppwind.css and
// look-uppwind.js: the player bar as a floating glass ribbon, the side panels as glass cards, the cover's light).
// The look follows the theme: the « Uppwind » theme is the Uppwind look, every other theme is Kaona's own.
export const LOOKS = ['kaona', 'uppwind'];
export const lookOf = (v) => (LOOKS.includes(v) ? v : 'kaona');
export const lookOfMode = (mode) => (mode === 'uppwind' ? 'uppwind' : 'kaona');
// The parts of the Uppwind look, each ticked or not in Réglages (all on at first). The setting keeps the parts
// switched off (theme:lookOff), so that a part added later starts on; <html data-look-off="…"> lists them.
export const LOOK_PARTS = ['ribbon', 'glow', 'halo', 'next', 'doze', 'ring', 'room', 'glass', 'rail', 'topbar', 'pane'];
export const lookOffOf = (v) => (Array.isArray(v) ? LOOK_PARTS.filter((p) => v.includes(p)) : []);
// Kaolu Player's sheet on a computer (html.k-sheet, desk-layout.js) has its own bars: these parts have nothing to draw.
export const SHEET_PARTS = ['rail', 'topbar', 'pane'];
const onSheet = () => typeof document !== 'undefined' && !!document.documentElement && document.documentElement.classList.contains('k-sheet');
// A phone draws none of them (look-uppwind.css): no switch there either.
export const lookPartsShown = (sheet = onSheet(), phone = false) => (phone ? [] : sheet ? LOOK_PARTS.filter((p) => !SHEET_PARTS.includes(p)) : LOOK_PARTS);

// [id, label]: the label is read in the interface's language each time.
const themeEntry = (id, label) => Object.defineProperty([id], 1, { get: label, enumerable: true });
export const THEMES = [
    themeEntry('dark', () => t('themes.dark')),
    themeEntry('light', () => t('themes.light')),
    themeEntry('oled', () => t('themes.oled')),
    themeEntry('warm', () => t('themes.warm')),
    themeEntry('violet', () => t('themes.violet')),
    themeEntry('glass', () => t('themes.glass')),
    themeEntry('dynamic', () => t('themes.dynamic')),
    themeEntry('uppwind', () => t('themes.uppwind')),
];

// Kaona's own tint (--kg-tint) when no accent is chosen: the lavender of the player's bar and of Kaona Video.
const DEFAULT_TINT = '#c4a8ff';

// The first one is Kaona's own (theme.css): chosen, nothing is overridden.
export const ACCENT_PALETTE = [
    { id: 'kaona', label: BRAND, hex: '#c4a8ff', hex2: '#8fd3ff' },
    { id: 'blue', get label() { return t('themes.accent.blue'); }, hex: '#0a84ff', hex2: '#64d2ff' },
    { id: 'pink', get label() { return t('themes.accent.pink'); }, hex: '#ff2d55', hex2: '#ff9f0a' },
    { id: 'red', get label() { return t('themes.accent.red'); }, hex: '#ff3b30', hex2: '#ff6961' },
    { id: 'orange', get label() { return t('themes.accent.orange'); }, hex: '#ff9500', hex2: '#ffd60a' },
    { id: 'yellow', get label() { return t('themes.accent.yellow'); }, hex: '#ffcc00', hex2: '#ff9f0a' },
    { id: 'green', get label() { return t('themes.accent.green'); }, hex: '#34c759', hex2: '#30d158' },
    { id: 'graphite', get label() { return t('themes.accent.graphite'); }, hex: '#98989d', hex2: '#aeaeb2' },
];

// An accent that has left the palette, still stored on some devices: the same colours, as a custom one.
const FORMER_ACCENTS = { purple: { hex: '#9b8cff', hex2: '#ff7ab6' } };

export function hexToRgb(hex) {
    const clean = String(hex || '').trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]) {
    const c = (v) => Math.max(0, Math.min(255, Math.round(v || 0))).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
}

// Uppwind's np-fx.js lift(): boosts dark or washed-out cover colours so the
// Living Cover glow always stays luminous and colourful.
export function liftColor(c) {
    let r = (c && c[0]) || 0;
    let g = (c && c[1]) || 0;
    let b = (c && c[2]) || 0;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max < 150) {
        const k = max > 8 ? 150 / max : 0;
        if (k > 0) {
            r = Math.min(255, Math.round(r * k));
            g = Math.min(255, Math.round(g * k));
            b = Math.min(255, Math.round(b * k));
        } else {
            return [124, 92, 255];
        }
    }
    const mid = (r + g + b) / 3;
    if (max - min < 45 && max > 0) {
        r = Math.max(0, Math.min(255, Math.round(mid + (r - mid) * 1.9)));
        g = Math.max(0, Math.min(255, Math.round(mid + (g - mid) * 1.9)));
        b = Math.max(0, Math.min(255, Math.round(mid + (b - mid) * 1.9)));
    }
    return [r, g, b];
}

// Pure helper: extracts 3 distinct lifted RGB colours from an RGBA pixel buffer
// of size width × height (Uppwind's 3-region vividness-weighted sampler).
export function extractLivingPaletteFromPixels(data, width, height) {
    const def = [[155, 140, 255], [255, 122, 182], [100, 210, 255]];
    if (!data || !width || !height || data.length < width * height * 4) return def;
    const buckets = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
    ];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const idx = (y * width + x) * 4;
            const a = data[idx + 3];
            if (a < 128) continue;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            const lum = (max + min) / 510;
            // Favour vivid, non-extreme pixels, but keep a small floor so monochrome covers still contribute
            const weight = 0.15 + sat * 1.8 * Math.max(0.1, 1 - Math.abs(lum - 0.5) * 1.6);
            const sector = y < height / 2 ? (x < width / 2 ? 0 : 1) : 2;
            const bk = buckets[sector];
            bk[0] += r * weight;
            bk[1] += g * weight;
            bk[2] += b * weight;
            bk[3] += weight;
        }
    }
    return buckets.map((bk, i) => {
        if (bk[3] <= 0) return def[i];
        return liftColor([
            Math.round(bk[0] / bk[3]),
            Math.round(bk[1] / bk[3]),
            Math.round(bk[2] / bk[3]),
        ]);
    });
}

/// Computes WCAG luminance-bounded dark surface & accent colors from a 3-color
/// cover palette for the « Dynamic » skin.
export function deriveDynamicSurfaces(colors) {
    const c0 = (colors && colors[0]) || [155, 140, 255];
    const c1 = (colors && colors[1]) || [255, 122, 182];
    const bg = [
        Math.max(6, Math.min(28, Math.round(c0[0] * 0.085 + 6))),
        Math.max(6, Math.min(28, Math.round(c0[1] * 0.085 + 6))),
        Math.max(8, Math.min(34, Math.round(c0[2] * 0.10 + 9))),
    ];
    const bg2 = [
        Math.max(10, Math.min(40, Math.round(c0[0] * 0.13 + 10))),
        Math.max(10, Math.min(40, Math.round(c0[1] * 0.13 + 10))),
        Math.max(14, Math.min(46, Math.round(c0[2] * 0.15 + 14))),
    ];
    const acc = liftColor(c0);
    const acc2 = liftColor(c1);
    return {
        bgHex: rgbToHex(bg),
        bg2Hex: rgbToHex(bg2),
        accentHex: rgbToHex(acc),
        accent2Hex: rgbToHex(acc2),
        accentRgb: acc,
        accent2Rgb: acc2,
    };
}

export function resolveEffectiveTheme(mode) {
    return THEMES.some(([id]) => id === mode) ? mode : 'dark';
}

/** The palette a theme is drawn on (html[data-theme]): the Uppwind theme is the dark palette with its own look on top. */
export function baseThemeOf(mode) {
    const eff = resolveEffectiveTheme(mode);
    return eff === 'uppwind' ? 'dark' : eff;
}

export function resolveAccentColors(accentIdOrHex) {
    const preset = ACCENT_PALETTE.find((p) => p.id === accentIdOrHex);
    if (preset) {
        return {
            id: preset.id,
            hex: preset.hex,
            hex2: preset.hex2,
            rgb: hexToRgb(preset.hex),
            rgb2: hexToRgb(preset.hex2),
        };
    }
    const former = Object.hasOwn(FORMER_ACCENTS, String(accentIdOrHex)) ? FORMER_ACCENTS[accentIdOrHex] : null;
    if (former) return { id: accentIdOrHex, hex: former.hex, hex2: former.hex2, rgb: hexToRgb(former.hex), rgb2: hexToRgb(former.hex2) };
    const rgb = hexToRgb(accentIdOrHex);
    if (rgb) {
        const rgb2 = [
            Math.min(255, Math.round(rgb[0] * 0.8 + 55)),
            Math.min(255, Math.round(rgb[1] * 0.8 + 40)),
            Math.min(255, Math.round(rgb[2] * 0.8 + 55)),
        ];
        return {
            id: 'custom',
            hex: rgbToHex(rgb),
            hex2: rgbToHex(rgb2),
            rgb,
            rgb2,
        };
    }
    const def = ACCENT_PALETTE[0];
    return {
        id: def.id,
        hex: def.hex,
        hex2: def.hex2,
        rgb: hexToRgb(def.hex),
        rgb2: hexToRgb(def.hex2),
    };
}

// onPalette(colors): the Pochette vivante's three colours ([r, g, b] each)
// once read for the song that plays, null when it goes off or has no cover.
// isNewInstall(): true on a device that holds nothing yet (app.js). With no theme stored, such a device starts on
// NEW_INSTALL_MODE; the answer is kept once under NEW_INSTALL_KEY (not synced), so later changes to the library never
// switch the theme. Any other device keeps 'dark'. A theme chosen in Réglages is stored under 'theme:mode' and wins.
// `light`: the light theme may show here (a computer); elsewhere, chosen on another device and synced,
// it shows as Sombre.
export const NEW_INSTALL_KEY = 'theme:newInstall';
export const NEW_INSTALL_MODE = 'uppwind';
export function createThemeManager({ db, root = null, fetchImpl = null, onPalette = null, isNewInstall = null, light = true } = {}) {
    let mode = 'dark';
    const shown = (m) => { const eff = resolveEffectiveTheme(m); return eff === 'light' && !light ? 'dark' : eff; };
    let accent = 'kaona';
    let accentSheet = null;
    let dynamicSheet = null;
    let livingCover = false;
    let livingOpacity = 0.55;
    let cardTint = true;
    let buttons = 'plain';
    let lookOff = [];
    let currentCover = '';
    let glowEl = null;
    let dynBackdropEl = null;
    const paletteCache = new Map();
    let pendingCoverSeq = 0;
    let tintInstalled = false;

    function applyDomTheme() {
        if (typeof document === 'undefined') return;
        document.documentElement.dataset.theme = baseThemeOf(shown(mode));
        document.documentElement.dataset.themeMode = mode;
        document.documentElement.dataset.cardTint = cardTint ? 'on' : 'off';
        document.documentElement.dataset.btnStyle = buttons;
        document.documentElement.dataset.look = lookOfMode(mode);
        document.documentElement.dataset.lookOff = (onSheet() ? [...new Set([...lookOff, ...SHEET_PARTS])] : lookOff).join(' ');
    }

    // The CSP (style-src 'self') refuses a <style> element: the chosen accent
    // is a rule of a stylesheet built through the CSSOM. It comes after
    // theme.css and under the cover's accent (accent.js, inline on <html>).
    function applyDomAccent() {
        if (typeof document === 'undefined') return;
        const c = resolveAccentColors(accent);
        // The cover's accent (accent.js) is inline on <html>, over this sheet: a chosen accent
        // goes there too, and the cover's no longer replaces it.
        setChosenAccent(c.id === 'kaona' ? null : c.rgb, c.rgb2);
        if (typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in document)) return;
        if (!accentSheet) {
            accentSheet = new CSSStyleSheet();
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, accentSheet];
        }
        accentSheet.replaceSync(c.id === 'kaona' ? `:root { --kg-tint: ${DEFAULT_TINT}; }` : `:root { --kg-tint: ${c.hex}; --k-accent: ${c.hex}; --k-accent-2: ${c.hex2}; --k-accent-rgb: ${c.rgb.join(', ')}; --k-accent-2-rgb: ${c.rgb2.join(', ')}; }`);
    }

    function applyDynamicSurfaceVars(colors) {
        if (typeof document === 'undefined' || typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in document)) return;
        if (!dynamicSheet) {
            dynamicSheet = new CSSStyleSheet();
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, dynamicSheet];
        }
        if (mode !== 'dynamic' || !colors) {
            dynamicSheet.replaceSync('');
            return;
        }
        const s = deriveDynamicSurfaces(colors);
        dynamicSheet.replaceSync(
            `html[data-theme="dynamic"] { --k-bg: ${s.bgHex}; --k-bg-2: ${s.bg2Hex}; --mp-bg: ${s.bg2Hex}; --k-accent: ${s.accentHex}; --k-accent-2: ${s.accent2Hex}; --k-accent-rgb: ${s.accentRgb.join(', ')}; --k-accent-2-rgb: ${s.accent2Rgb.join(', ')}; }`
        );
    }

    function ensureGlowDom() {
        if (typeof document === 'undefined') return null;
        const hostEl = root || document.getElementById('kaona') || document.body;
        if (!hostEl) return null;
        if (!glowEl || !hostEl.contains(glowEl)) {
            glowEl = document.createElement('div');
            glowEl.className = 'living-cover';
            glowEl.setAttribute('aria-hidden', 'true');
            glowEl.innerHTML = '<div class="living-cover__blob living-cover__blob--0"></div><div class="living-cover__blob living-cover__blob--1"></div><div class="living-cover__blob living-cover__blob--2"></div>';
            hostEl.prepend(glowEl);
        }
        if (!dynBackdropEl || !hostEl.contains(dynBackdropEl)) {
            dynBackdropEl = document.createElement('div');
            dynBackdropEl.className = 'dynamic-backdrop';
            dynBackdropEl.setAttribute('aria-hidden', 'true');
            hostEl.prepend(dynBackdropEl);
        }
        installCardAndHeroTinting(hostEl);
        return glowEl;
    }

    function installCardAndHeroTinting(hostEl) {
        if (tintInstalled || typeof document === 'undefined' || !hostEl || !hostEl.addEventListener) return;
        tintInstalled = true;
        // Hovering a card tints its surface & border with its cover's dominant colour.
        hostEl.addEventListener('pointerover', async (e) => {
            if (!cardTint || !e.target || !e.target.closest) return;
            const card = e.target.closest('.card, .d2-card');
            if (!card || card.dataset.tinted === '1') return;
            const img = card.querySelector && card.querySelector('img');
            const src = img && (img.currentSrc || img.src);
            if (!src) return;
            card.dataset.tinted = '1';
            const pal = await loadCoverPalette(src);
            if (pal && pal[0]) {
                card.style.setProperty('--card-tint-rgb', pal[0].join(', '));
            }
        }, { passive: true });

        // Observe .hero album/playlist views to tint their top backdrop from the hero cover art.
        if (typeof MutationObserver === 'function') {
            const tintHero = async () => {
                if (!cardTint) return;
                const hero = hostEl.querySelector && hostEl.querySelector('.hero');
                if (!hero) return;
                const img = hero.querySelector && hero.querySelector('.hero__art img, img.hero__art');
                const src = img && (img.currentSrc || img.src);
                if (!src || hero.dataset.tintedSrc === src) return;
                hero.dataset.tintedSrc = src;
                const pal = await loadCoverPalette(src);
                if (pal && pal[0]) {
                    hero.style.setProperty('--hero-tint-rgb', pal[0].join(', '));
                    hero.style.setProperty('--hero-tint-2-rgb', (pal[1] || pal[0]).join(', '));
                    hero.classList.add('is-tinted');
                }
            };
            const obs = new MutationObserver(() => { tintHero().catch(() => {}); });
            obs.observe(hostEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
        }
    }

    async function loadCoverPalette(url) {
        if (!url || typeof document === 'undefined' || typeof Image === 'undefined') return null;
        if (strictCover(url)) return null; // a strict account's Spotify cover gives no colour
        if (paletteCache.has(url)) return paletteCache.get(url);
        const readUrl = async (src, cors) => {
            const img = new Image();
            if (cors) img.crossOrigin = 'anonymous';
            img.decoding = 'async';
            await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('img')); img.src = src; });
            const n = 24;
            const cv = document.createElement('canvas');
            cv.width = n;
            cv.height = n;
            const g = cv.getContext('2d', { willReadFrequently: true });
            g.drawImage(img, 0, 0, n, n);
            const d = g.getImageData(0, 0, n, n).data;
            return extractLivingPaletteFromPixels(d, n, n);
        };
        try {
            const pal = await readUrl(url, true);
            paletteCache.set(url, pal);
            return pal;
        } catch {
            if (!fetchImpl || /^(blob|data):/.test(url)) return null;
            try {
                const res = await fetchImpl(url);
                if (!res.ok) return null;
                const blobUrl = URL.createObjectURL(await res.blob());
                try {
                    const pal = await readUrl(blobUrl, false);
                    paletteCache.set(url, pal);
                    return pal;
                } finally {
                    URL.revokeObjectURL(blobUrl);
                }
            } catch {
                return null;
            }
        }
    }

    async function syncLivingCover(coverUrl) {
        if (coverUrl !== undefined) currentCover = coverUrl || '';
        const isDynamic = mode === 'dynamic';
        const wantPalette = livingCover || isDynamic;
        // Pochette vivante on: the page knows it (the empty covers take its colours, theme.css).
        if (typeof document !== 'undefined') document.documentElement.dataset.living = wantPalette ? 'on' : 'off';
        const el = ensureGlowDom();
        if (dynBackdropEl) {
            if (isDynamic && currentCover) {
                dynBackdropEl.style.backgroundImage = `url("${currentCover.replace(/"/g, '\\"')}")`;
                dynBackdropEl.classList.add('is-on');
            } else {
                dynBackdropEl.classList.remove('is-on');
            }
        }
        if (!el) return;
        el.style.setProperty('--lc-opacity', String(livingOpacity));
        if (!wantPalette || !currentCover) {
            ++pendingCoverSeq;
            el.classList.remove('is-on');
            applyDynamicSurfaceVars(null);
            if (onPalette) onPalette(null);
            return;
        }
        const seq = ++pendingCoverSeq;
        const pal = await loadCoverPalette(currentCover);
        if (seq !== pendingCoverSeq) return;
        const colors = pal || [[155, 140, 255], [255, 122, 182], [100, 210, 255]];
        el.style.setProperty('--lc-0', colors[0].join(', '));
        el.style.setProperty('--lc-1', colors[1].join(', '));
        el.style.setProperty('--lc-2', colors[2].join(', '));
        el.classList.toggle('is-on', !!livingCover || isDynamic);
        applyDynamicSurfaceVars(colors);
        // The accent follows the glow's colours (app.js, accent.js).
        if (onPalette) onPalette(colors);
    }

    async function newInstallDefault() {
        if (typeof isNewInstall !== 'function') return false;
        let kept = await db.settings.get(NEW_INSTALL_KEY, null).catch(() => null);
        if (kept !== 'yes' && kept !== 'no') {
            kept = await Promise.resolve(isNewInstall()).then((v) => (v ? 'yes' : 'no'), () => 'no');
            await db.settings.set(NEW_INSTALL_KEY, kept).catch(() => {});
        }
        return kept === 'yes';
    }

    async function load() {
        if (db && db.settings) {
            const [m, a, lc, op, ct, bs, lo, lr] = await Promise.all([
                db.settings.get('theme:mode', null).catch(() => null),
                db.settings.get('theme:accent', 'kaona').catch(() => 'kaona'),
                db.settings.get('theme:livingCover', false).catch(() => false),
                db.settings.get('theme:livingOpacity', 0.55).catch(() => 0.55),
                db.settings.get('theme:cardTint', true).catch(() => true),
                db.settings.get('theme:buttons', 'plain').catch(() => 'plain'),
                db.settings.get('theme:lookOff', []).catch(() => []),
                db.settings.get('theme:livingReset', false).catch(() => true),
            ]);
            if (typeof m === 'string') mode = resolveEffectiveTheme(m);
            else if (await newInstallDefault()) mode = NEW_INSTALL_MODE;
            if (typeof a === 'string') accent = a;
            // The animated background starts off: an older « on » is cleared once, then the user's choice is kept.
            livingCover = lr ? !!lc : false;
            if (!lr) { db.settings.set('theme:livingCover', false).catch(() => {}); db.settings.set('theme:livingReset', true).catch(() => {}); }
            if (Number.isFinite(Number(op))) livingOpacity = Math.max(0.05, Math.min(1, Number(op)));
            cardTint = ct !== false;
            buttons = buttonStyleOf(bs);
            lookOff = lookOffOf(lo);
        }
        applyDomTheme();
        applyDomAccent();
        await syncLivingCover(currentCover);
    }

    const changeListeners = new Set();
    const emitThemeChange = () => { for (const cb of [...changeListeners]) { try { cb(); } catch { /* ignore */ } } };

    async function setMode(nextMode) {
        mode = resolveEffectiveTheme(nextMode);
        applyDomTheme();
        await syncLivingCover(currentCover);
        if (db && db.settings) await db.settings.set('theme:mode', mode).catch(() => {});
        emitThemeChange();
    }

    async function setAccent(nextAccent) {
        accent = String(nextAccent || 'kaona');
        applyDomAccent();
        if (db && db.settings) await db.settings.set('theme:accent', accent).catch(() => {});
        emitThemeChange();
    }

    async function setLivingCover(on) {
        livingCover = !!on;
        await syncLivingCover(currentCover);
        if (db && db.settings) await db.settings.set('theme:livingCover', livingCover).catch(() => {});
        emitThemeChange();
    }

    async function setLivingOpacity(op) {
        livingOpacity = Math.max(0.05, Math.min(1, Number(op) || 0.55));
        if (glowEl) glowEl.style.setProperty('--lc-opacity', String(livingOpacity));
        if (db && db.settings) await db.settings.set('theme:livingOpacity', livingOpacity).catch(() => {});
        emitThemeChange();
    }

    async function setCardTint(on) {
        cardTint = !!on;
        applyDomTheme();
        if (db && db.settings) await db.settings.set('theme:cardTint', cardTint).catch(() => {});
        emitThemeChange();
    }

    async function setButtons(style) {
        buttons = buttonStyleOf(style);
        applyDomTheme();
        if (db && db.settings) await db.settings.set('theme:buttons', buttons).catch(() => {});
        emitThemeChange();
    }

    async function setLookPart(part, on) {
        if (!LOOK_PARTS.includes(part)) return;
        lookOff = lookOffOf(on ? lookOff.filter((p) => p !== part) : [...lookOff, part]);
        applyDomTheme();
        if (db && db.settings) await db.settings.set('theme:lookOff', lookOff).catch(() => {});
        emitThemeChange();
    }

    return {
        load,
        state: () => ({ mode, effective: shown(mode), lightOk: light, accent, livingCover, livingOpacity, cardTint, buttons, look: lookOfMode(mode), lookOff: [...lookOff] }),
        setButtons,
        setLookPart,
        setMode,
        setAccent,
        setLivingCover,
        setLivingOpacity,
        setCardTint,
        onChange(cb) {
            if (typeof cb !== 'function') return () => {};
            changeListeners.add(cb);
            return () => changeListeners.delete(cb);
        },
        loadCoverPalette,
        onCoverChange: (url) => syncLivingCover(url),
    };
}

/** `parts`: its controls alone, for a page that lays them itself (settings-sheet.js). */
export function appearanceSection({ themes, toast, parts = false, phone = false }) {
    if (!themes) return null;
    const st = themes.state();
    const visible = THEMES.filter(([id]) => id !== 'light' || st.lightOk !== false);
    const themeBtns = visible.map(([id, label]) => {
        const bg = newBackground(id) || 'var(--k-bg)';
        return h('button', {
            type: 'button',
            class: 'theme-tile' + (st.mode === id ? ' is-on' : ''),
            'aria-pressed': String(st.mode === id),
            onclick: async (e) => {
                // Kaona Kit 1.2.0 (s3·b1, mode cover): a disc of the new background opens from the tile, then the theme.
                await themeGesture(e.currentTarget, newBackground(id), () => themes.setMode(id));
                for (const b of themeBtns) {
                    const on = b.dataset.themeId === id;
                    b.classList.toggle('is-on', on);
                    b.setAttribute('aria-pressed', String(on));
                }
                if (lookParts) lookParts.hidden = id !== 'uppwind';
                if (toast) toast(t('themes.applied'));
            },
            dataset: { themeId: id },
        }, h('span', { class: 'theme-tile__demo', 'aria-hidden': 'true', style: { background: bg } }), h('span', { class: 'theme-tile__name' }, label));
    });
    // Columns that leave no short row: seven themes in one row, eight in two rows of four, six in three, otherwise the nearest even split.
    const themeCols = visible.length === 7 ? 7 : visible.length === 8 ? 4 : visible.length % 3 === 0 ? 3 : visible.length % 2 === 0 ? 2 : visible.length;

    const swatchBtns = ACCENT_PALETTE.map((p) => {
        const on = st.accent === p.id;
        return h('button', {
            type: 'button',
            class: 'theme-swatch' + (on ? ' is-on' : ''),
            title: p.label,
            'aria-label': t('themes.accentAria', { label: p.label }),
            'aria-pressed': String(on),
            dataset: { accentId: p.id },
            style: { '--sw-color': p.hex },
            onclick: async (e) => {
                // Kaona Kit 1.2.0 (s6·b6, mode wave): the accent applied at once, a wave of it leaves the swatch.
                await accentGesture(e.currentTarget, p.hex, () => themes.setAccent(p.id));
                customSwatch.classList.remove('is-on');
                for (const b of swatchBtns) {
                    const active = b.dataset.accentId === p.id;
                    b.classList.toggle('is-on', active);
                    b.setAttribute('aria-pressed', String(active));
                }
                if (toast) toast(t('themes.accentToast', { label: p.label }));
            },
        });
    });

    const resolvedAccent = resolveAccentColors(st.accent);
    const customColorInput = h('input', {
        type: 'color',
        class: 'theme-color-picker',
        value: resolvedAccent.hex,
        title: t('themes.customColor'),
        'aria-label': t('themes.customAccentAria'),
        oninput: async (e) => {
            customSwatch.classList.add('is-on');
            customSwatch.style.setProperty('--sw-color', e.target.value);
            await themes.setAccent(e.target.value);
            for (const b of swatchBtns) {
                b.classList.remove('is-on');
                b.setAttribute('aria-pressed', 'false');
            }
        },
    });

    // Round, every colour around it; the one chosen in its middle.
    const customOn = !ACCENT_PALETTE.some((p) => p.id === resolvedAccent.id);
    const customSwatch = h('label', { class: 'theme-swatch theme-swatch--custom' + (customOn ? ' is-on' : ''), title: t('themes.customColor'), style: { '--sw-color': customOn ? resolvedAccent.hex : 'transparent' } }, customColorInput);

    const opVal = h('span', { class: 'muted', style: { fontSize: '12px', minWidth: '42px', textAlign: 'right' } }, `${Math.round(st.livingOpacity * 100)} %`);
    const opRow = h('label', { class: 'form__row', style: { alignItems: 'center', gap: '12px', marginTop: '6px', display: st.livingCover ? 'flex' : 'none' } },
        h('span', { class: 'muted', style: { fontSize: '12px' } }, t('themes.glowIntensity')),
        h('input', {
            type: 'range',
            min: '0.05',
            max: '1',
            step: '0.05',
            value: String(st.livingOpacity),
            style: { maxWidth: '200px' },
            oninput: (e) => {
                const v = Number(e.target.value);
                opVal.textContent = `${Math.round(v * 100)} %`;
                themes.setLivingOpacity(v);
            },
        }),
        opVal);

    // Under the themes: each part of the Uppwind look, ticked or not (shown while the Uppwind theme is chosen).
    const offNow = new Set(st.lookOff || []);
    const partsShown = lookPartsShown(undefined, phone);
    const lookParts = partsShown.length && typeof themes.setLookPart === 'function' ? h('fieldset', { class: 'look-parts', hidden: st.mode !== 'uppwind' },
        h('legend', { class: 'muted' }, t('look.parts')),
        ...partsShown.map((part) => h('label', { class: 'check look-parts__p' },
            h('input', { type: 'checkbox', checked: !offNow.has(part), onchange: (e) => themes.setLookPart(part, !!e.target.checked) }),
            ' ', h('span', null, h('span', { class: 'look-parts__name' }, t('look.part.' + part)), h('small', { class: 'muted' }, t('look.part.' + part + '.note')))))) : null;

    // « Style des boutons »: three tiles, each with three buttons drawn in its look.
    const demoIcon = (name) => { const b = h('span', { class: 'btn-style__b', 'aria-hidden': 'true' }); b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${iconPath(name)}</svg>`; return b; };
    const styleTiles = typeof themes.setButtons === 'function' ? BUTTON_STYLES.map((id) => h('button', {
        type: 'button',
        class: 'btn-style btn-style--' + id + ((st.buttons || 'plain') === id ? ' is-on' : ''),
        'aria-pressed': String((st.buttons || 'plain') === id),
        dataset: { btnStyle: id },
        onclick: async (e) => {
            await themes.setButtons(id);
            for (const b of e.currentTarget.parentNode.children) { const on = b.dataset.btnStyle === id; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
        },
    }, h('span', { class: 'btn-style__demo' }, demoIcon('shuffle'), demoIcon('download'), demoIcon('share')),
        t(id === 'circle' ? 'themes.buttonsCircle' : id === 'square' ? 'themes.buttonsSquare' : 'themes.buttonsPlain'))) : [];

    const livingRow = h('label', { class: 'check', style: { marginTop: '6px' } },
        h('input', {
            type: 'checkbox',
            checked: !!st.livingCover,
            onchange: async (e) => {
                const on = !!e.target.checked;
                await themes.setLivingCover(on);
                opRow.style.display = on ? 'flex' : 'none';
                if (toast) toast(on ? t('themes.livingOn') : t('themes.livingOff'));
            },
        }),
        ' ' + t('themes.living'));
    const tintRow = h('label', { class: 'check', style: { marginTop: '8px', display: 'block' } },
        h('input', {
            type: 'checkbox',
            checked: st.cardTint !== false,
            onchange: async (e) => {
                if (themes.setCardTint) await themes.setCardTint(!!e.target.checked);
            },
        }),
        ' ' + t('themes.cardTint'));

    if (parts) {
        return {
            // The themes as choices for the wheel: a small drawing of each in its own colours.
            themes: visible.map(([id, label]) => ({ id, name: label, bg: newBackground(id) || 'var(--k-bg)' })),
            mode: st.mode,
            swatches: h('div', { class: 'theme-swatches' }, ...swatchBtns, customSwatch),
            look: lookParts ? [...lookParts.querySelectorAll('.look-parts__p')] : [],
            buttons: styleTiles.length ? h('div', { class: 'btn-styles', role: 'group', 'aria-label': t('themes.buttons') }, ...styleTiles) : null,
            living: livingRow, glow: opRow, tint: tintRow,
        };
    }

    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('themes.title')),
        styleTiles.length ? h('div', { style: { marginBottom: '4px' } }, h('span', null, t('themes.buttons'))) : null,
        styleTiles.length ? h('div', { class: 'btn-styles', role: 'group', 'aria-label': t('themes.buttons') }, ...styleTiles) : null,
        h('div', { style: { marginBottom: '4px' } }, h('span', null, t('themes.theme'))),
        h('div', { class: 'theme-tiles', role: 'group', 'aria-label': t('themes.theme'), style: { '--tt-cols': String(themeCols) } }, ...themeBtns),
        lookParts,
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' } },
            h('span', { style: { minWidth: '70px' } }, t('themes.accent')),
            h('div', { class: 'theme-swatches' }, ...swatchBtns, customSwatch)),
        // The cover's accent has its own box above (« accent:cover »).
        h('p', { class: 'muted', style: { fontSize: '12px', margin: '0 0 6px' } }, t('themes.coverNote')),
        livingRow,
        opRow,
        // Told by what a mouse points at: not on a phone.
        phone ? null : tintRow);
}
