// Tests of the themes, accents and Living Cover (src/app/themes.js). Run by
// scripts/check.mjs.

import assert from 'node:assert/strict';
import {
    THEMES,
    ACCENT_PALETTE,
    hexToRgb,
    rgbToHex,
    liftColor,
    extractLivingPaletteFromPixels,
    deriveDynamicSurfaces,
    resolveEffectiveTheme,
    resolveAccentColors,
    createThemeManager,
    lookPartsShown,
    LOOK_PARTS,
    NEW_INSTALL_KEY,
    NEW_INSTALL_MODE,
} from '../src/app/themes.js';

export async function themesTests(test) {
    await test('themes & living cover: palette extraction, colour lifting and theme manager persistence', async () => {
        assert.deepEqual(THEMES.map(([id]) => id), ['dark', 'light', 'oled', 'warm', 'violet', 'glass', 'dynamic', 'uppwind']);
        assert.equal(ACCENT_PALETTE.length, 8);
        assert.ok(!ACCENT_PALETTE.some((a) => a.id === 'purple'), 'the second lavender is no longer offered');
        assert.equal(resolveAccentColors('purple').hex, '#9b8cff', 'kept by whoever had it');
        assert.deepEqual(lookPartsShown(true), LOOK_PARTS.filter((p) => !['rail', 'topbar', 'pane'].includes(p)), 'the sheet has its own bars');
        assert.deepEqual(lookPartsShown(false), LOOK_PARTS);
        assert.deepEqual(lookPartsShown(false, true), [], 'none on a phone');
        assert.deepEqual(hexToRgb('#0a84ff'), [10, 132, 255]);
        assert.equal(rgbToHex([10, 132, 255]), '#0a84ff');

        // Dark colours get lifted to stay luminous in Living Cover
        const lifted = liftColor([20, 10, 40]);
        assert.ok(Math.max(...lifted) >= 149, 'dark colour lifted to vibrant brightness');

        // 4x4 RGBA image with red top-left, green top-right, blue bottom
        const rgba = new Uint8ClampedArray(4 * 4 * 4);
        for (let y = 0; y < 4; y++) {
            for (let x = 0; x < 4; x++) {
                const i = (y * 4 + x) * 4;
                rgba[i] = y < 2 && x < 2 ? 220 : 20;
                rgba[i + 1] = y < 2 && x >= 2 ? 210 : 20;
                rgba[i + 2] = y >= 2 ? 230 : 20;
                rgba[i + 3] = 255;
            }
        }
        const pal = extractLivingPaletteFromPixels(rgba, 4, 4);
        assert.equal(pal.length, 3);
        assert.ok(pal[0][0] > pal[0][1] && pal[0][0] > pal[0][2], 'sector 0 is predominantly red');
        assert.ok(pal[1][1] > pal[1][0] && pal[1][1] > pal[1][2], 'sector 1 is predominantly green');
        assert.ok(pal[2][2] > pal[2][0] && pal[2][2] > pal[2][1], 'sector 2 is predominantly blue');

        assert.equal(resolveEffectiveTheme('oled'), 'oled');
        assert.equal(resolveEffectiveTheme('warm'), 'warm');
        assert.equal(resolveEffectiveTheme('violet'), 'violet');
        assert.equal(resolveEffectiveTheme('glass'), 'glass');
        assert.equal(resolveEffectiveTheme('dynamic'), 'dynamic');
        assert.equal(resolveEffectiveTheme('uppwind'), 'uppwind');
        const dyn = deriveDynamicSurfaces([[200, 100, 250], [100, 220, 255]]);
        assert.match(dyn.bgHex, /^#[0-9a-f]{6}$/);
        assert.match(dyn.accentHex, /^#[0-9a-f]{6}$/);
        assert.equal(resolveEffectiveTheme('sepia'), 'dark', 'a theme this build does not have falls back to dark');
        assert.equal(resolveEffectiveTheme('light'), 'light', 'the light theme is one of this build\'s');
        assert.equal(createThemeManager({ db: null, light: false }).state().lightOk, false, 'a phone or a TV does not offer the light theme');
        assert.equal(resolveAccentColors('pink').hex, '#ff2d55');
        assert.equal(resolveAccentColors('#123456').id, 'custom');

        const map = new Map();
        const db = {
            settings: {
                get: async (k, d) => (map.has(k) ? map.get(k) : d),
                set: async (k, v) => { map.set(k, v); },
            },
        };
        const tm = createThemeManager({ db });
        await tm.load();
        assert.equal(tm.state().mode, 'dark');
        assert.equal(tm.state().accent, 'kaona', 'by default Kaona keeps its own accent (theme.css)');
        assert.equal(resolveAccentColors('kaona').hex, '#c4a8ff');
        await tm.setMode('warm');
        await tm.setAccent('blue');
        await tm.setLivingCover(true);
        await tm.setLivingOpacity(0.8);
        assert.equal(tm.state().mode, 'warm');
        assert.equal(tm.state().effective, 'warm');
        assert.equal(tm.state().accent, 'blue');
        assert.equal(tm.state().livingCover, true);
        assert.equal(tm.state().livingOpacity, 0.8);
        assert.equal(map.get('theme:mode'), 'warm');
        assert.equal(map.get('theme:accent'), 'blue');
        // The Uppwind theme: its own mode, the dark palette underneath, the Uppwind look; no setting of its own for the look.
        await tm.setMode('uppwind');
        assert.equal(tm.state().mode, 'uppwind');
        assert.equal(tm.state().look, 'uppwind');
        assert.equal(map.get('theme:mode'), 'uppwind');
        assert.ok(!map.has('theme:look'));
        await tm.setMode('violet');
        assert.equal(tm.state().look, 'kaona');
    });
    await test('The Uppwind theme is the default of a device with nothing in it, and only of that one', async () => {
        const dbOf = (map) => ({ settings: { get: async (k, d) => (map.has(k) ? map.get(k) : d), set: async (k, v) => { map.set(k, v); } } });
        // New: Uppwind; the answer is kept, so a library that fills later does not change the theme.
        const fresh = new Map();
        let nothing = true;
        const a = createThemeManager({ db: dbOf(fresh), isNewInstall: async () => nothing });
        await a.load();
        assert.equal(a.state().mode, NEW_INSTALL_MODE);
        assert.equal(fresh.get(NEW_INSTALL_KEY), 'yes');
        assert.ok(!fresh.has('theme:mode'), 'nothing is written as a choice');
        nothing = false;
        const a2 = createThemeManager({ db: dbOf(fresh), isNewInstall: async () => nothing });
        await a2.load();
        assert.equal(a2.state().mode, NEW_INSTALL_MODE);
        // Choosing another theme wins.
        await a2.setMode('warm');
        const a3 = createThemeManager({ db: dbOf(fresh), isNewInstall: async () => true });
        await a3.load();
        assert.equal(a3.state().mode, 'warm');
        // An existing device: dark, and it stays so whatever it holds later.
        const old = new Map();
        const b = createThemeManager({ db: dbOf(old), isNewInstall: async () => false });
        await b.load();
        assert.equal(b.state().mode, 'dark');
        assert.equal(old.get(NEW_INSTALL_KEY), 'no');
        const b2 = createThemeManager({ db: dbOf(old), isNewInstall: async () => true });
        await b2.load();
        assert.equal(b2.state().mode, 'dark');
        // A theme already chosen, even dark: untouched, nothing asked.
        const chosen = new Map([['theme:mode', 'dark']]);
        const c = createThemeManager({ db: dbOf(chosen), isNewInstall: async () => { throw new Error('not asked'); } });
        await c.load();
        assert.equal(c.state().mode, 'dark');
        // A failing check is an existing device.
        const d = createThemeManager({ db: dbOf(new Map()), isNewInstall: async () => { throw new Error('db'); } });
        await d.load();
        assert.equal(d.state().mode, 'dark');
    });
}
