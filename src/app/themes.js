// Appearance & themes ported from Uppwind:
// - Visual themes: Dark, OLED Black, Warm, Violet (lucasmoreau.fr), Glass, and
//   Dynamic (full-viewport blurred cover backdrop + WCAG-bounded surfaces).
// - Kaona's accent, 8 Uppwind accent swatches + custom hex colour
// - Living Cover (wall-glow): 3 vivid colours lifted from the current cover
//   projected as a soft ambient radial backdrop behind the app.
// - Dynamic card & album/playlist hero tinting from cover art.

import { h } from './dom.js';
import { t } from './i18n.js';
import { setChosenAccent } from './accent.js';
import { iconPath } from './icons.js';
import { accentGesture, themeGesture } from './kit-gestures.js';

/** The background a theme will have (its --k-bg), read without showing it: set, read, put back, in one task. */
function newBackground(mode) {
    if (typeof document === 'undefined') return '';
    const html = document.documentElement;
    const before = html.dataset.theme;
    const eff = resolveEffectiveTheme(mode);
    if (!eff || eff === before) return '';
    html.dataset.theme = eff;
    const bg = getComputedStyle(html).getPropertyValue('--k-bg').trim();
    if (before == null) delete html.dataset.theme; else html.dataset.theme = before;
    return bg;
}

// The looks of the pages' round buttons (buttons.css, html[data-btn-style]): without outline, in a circle, in a square.
export const BUTTON_STYLES = ['plain', 'circle', 'square'];
export const buttonStyleOf = (v) => (BUTTON_STYLES.includes(v) ? v : 'plain');

// [id, label]: the label is read in the interface's language each time.
const themeEntry = (id, label) => Object.defineProperty([id], 1, { get: label, enumerable: true });
export const THEMES = [
    themeEntry('dark', () => t('themes.dark')),
    themeEntry('oled', () => t('themes.oled')),
    themeEntry('warm', () => t('themes.warm')),
    themeEntry('violet', () => t('themes.violet')),
    themeEntry('glass', () => t('themes.glass')),
    themeEntry('dynamic', () => t('themes.dynamic')),
];

// The first one is Kaona's own (theme.css): chosen, nothing is overridden.
export const ACCENT_PALETTE = [
    { id: 'kaona', label: 'Kaona', hex: '#c4a8ff', hex2: '#8fd3ff' },
    { id: 'purple', get label() { return t('themes.accent.purple'); }, hex: '#9b8cff', hex2: '#ff7ab6' },
    { id: 'blue', get label() { return t('themes.accent.blue'); }, hex: '#0a84ff', hex2: '#64d2ff' },
    { id: 'pink', get label() { return t('themes.accent.pink'); }, hex: '#ff2d55', hex2: '#ff9f0a' },
    { id: 'red', get label() { return t('themes.accent.red'); }, hex: '#ff3b30', hex2: '#ff6961' },
    { id: 'orange', get label() { return t('themes.accent.orange'); }, hex: '#ff9500', hex2: '#ffd60a' },
    { id: 'yellow', get label() { return t('themes.accent.yellow'); }, hex: '#ffcc00', hex2: '#ff9f0a' },
    { id: 'green', get label() { return t('themes.accent.green'); }, hex: '#34c759', hex2: '#30d158' },
    { id: 'graphite', get label() { return t('themes.accent.graphite'); }, hex: '#98989d', hex2: '#aeaeb2' },
];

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
export function createThemeManager({ db, root = null, fetchImpl = null, onPalette = null } = {}) {
    let mode = 'dark';
    let accent = 'kaona';
    let accentSheet = null;
    let dynamicSheet = null;
    let livingCover = false;
    let livingOpacity = 0.55;
    let cardTint = true;
    let buttons = 'plain';
    let currentCover = '';
    let glowEl = null;
    let dynBackdropEl = null;
    const paletteCache = new Map();
    let pendingCoverSeq = 0;
    let tintInstalled = false;

    function applyDomTheme() {
        if (typeof document === 'undefined') return;
        const eff = resolveEffectiveTheme(mode);
        document.documentElement.dataset.theme = eff;
        document.documentElement.dataset.themeMode = mode;
        document.documentElement.dataset.cardTint = cardTint ? 'on' : 'off';
        document.documentElement.dataset.btnStyle = buttons;
    }

    // The CSP (style-src 'self') refuses a <style> element: the chosen accent
    // is a rule of a stylesheet built through the CSSOM. It comes after
    // theme.css and under the cover's accent (accent.js, inline on <html>).
    function applyDomAccent() {
        if (typeof document === 'undefined') return;
        const c = resolveAccentColors(accent);
        // The cover's accent (accent.js) is inline on <html>, over this sheet: a chosen accent
        // goes there too, and the cover's no longer replaces it (Lucas, 20 Nov.).
        setChosenAccent(c.id === 'kaona' ? null : c.rgb, c.rgb2);
        if (typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in document)) return;
        if (!accentSheet) {
            accentSheet = new CSSStyleSheet();
            document.adoptedStyleSheets = [...document.adoptedStyleSheets, accentSheet];
        }
        accentSheet.replaceSync(c.id === 'kaona' ? '' : `:root { --k-accent: ${c.hex}; --k-accent-2: ${c.hex2}; --k-accent-rgb: ${c.rgb.join(', ')}; --k-accent-2-rgb: ${c.rgb2.join(', ')}; }`);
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

    async function load() {
        if (db && db.settings) {
            const [m, a, lc, op, ct, bs] = await Promise.all([
                db.settings.get('theme:mode', 'dark').catch(() => 'dark'),
                db.settings.get('theme:accent', 'kaona').catch(() => 'kaona'),
                db.settings.get('theme:livingCover', false).catch(() => false),
                db.settings.get('theme:livingOpacity', 0.55).catch(() => 0.55),
                db.settings.get('theme:cardTint', true).catch(() => true),
                db.settings.get('theme:buttons', 'plain').catch(() => 'plain'),
            ]);
            if (typeof m === 'string') mode = resolveEffectiveTheme(m);
            if (typeof a === 'string') accent = a;
            livingCover = !!lc;
            if (Number.isFinite(Number(op))) livingOpacity = Math.max(0.05, Math.min(1, Number(op)));
            cardTint = ct !== false;
            buttons = buttonStyleOf(bs);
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

    return {
        load,
        state: () => ({ mode, effective: resolveEffectiveTheme(mode), accent, livingCover, livingOpacity, cardTint, buttons }),
        setButtons,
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

export function appearanceSection({ themes, toast }) {
    if (!themes) return null;
    const st = themes.state();
    const themeBtns = THEMES.map(([id, label]) => h('button', {
        type: 'button',
        class: 'chip' + (st.mode === id ? ' is-on' : ''),
        'aria-pressed': String(st.mode === id),
        onclick: async (e) => {
            // Kaona Kit 1.2.0 (s3·b1, mode cover): a disc of the new background opens from the chip, then the theme.
            await themeGesture(e.currentTarget, newBackground(id), () => themes.setMode(id));
            for (const b of themeBtns) {
                const on = b.dataset.themeId === id;
                b.classList.toggle('is-on', on);
                b.setAttribute('aria-pressed', String(on));
            }
            if (toast) toast(t('themes.applied'));
        },
        dataset: { themeId: id },
    }, label));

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
            await themes.setAccent(e.target.value);
            for (const b of swatchBtns) {
                b.classList.remove('is-on');
                b.setAttribute('aria-pressed', 'false');
            }
        },
    });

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

    // « Style des boutons » (Lucas, 21 nov.): three tiles, each with three buttons drawn in its look.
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

    return h('div', { class: 'section' },
        h('h2', { class: 'section__title' }, t('themes.title')),
        styleTiles.length ? h('div', { style: { marginBottom: '4px' } }, h('span', null, t('themes.buttons'))) : null,
        styleTiles.length ? h('div', { class: 'btn-styles', role: 'group', 'aria-label': t('themes.buttons') }, ...styleTiles) : null,
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' } },
            h('span', { style: { minWidth: '70px' } }, t('themes.theme')),
            h('div', { class: 'top-chips', style: { display: 'flex', gap: '6px', flexWrap: 'wrap', overflow: 'visible' } }, ...themeBtns)),
        h('div', { class: 'form__row', style: { alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' } },
            h('span', { style: { minWidth: '70px' } }, t('themes.accent')),
            h('div', { class: 'theme-swatches' }, ...swatchBtns, customColorInput)),
        // The cover's accent has its own box above (« accent:cover »).
        h('p', { class: 'muted', style: { fontSize: '12px', margin: '0 0 6px' } }, t('themes.coverNote')),
        h('label', { class: 'check', style: { marginTop: '6px' } },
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
            ' ' + t('themes.living')),
        opRow,
        h('label', { class: 'check', style: { marginTop: '8px', display: 'block' } },
            h('input', {
                type: 'checkbox',
                checked: st.cardTint !== false,
                onchange: async (e) => {
                    if (themes.setCardTint) await themes.setCardTint(!!e.target.checked);
                },
            }),
            ' ' + t('themes.cardTint')));
}
