// The now playing screen's animated background, as chosen
// (src/app/np-backdrop-settings.js): one base, any motions, one intensity,
// sanitised on every read and write, the old single mode carried over once.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { NPBG_KEY, NPBG_DEFAULTS, sanitizeBackdrop, readBackdrop, saveBackdrop, resetBackdrop } from '../src/app/np-backdrop-settings.js';

function memoryStorage(init = {}) {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), keys: () => [...m.keys()] };
}

export async function npBackdropTests(test) {
    await test('np backdrop: the blurred cover, moving and twisted by default, at a strong intensity', () => {
        const s = readBackdrop(memoryStorage());
        assert.equal(s.background, 'blur');
        assert.deepEqual(['orbit', 'drift', 'warp', 'twirl', 'pulse'].map((k) => s[k]), [true, true, true, true, true]);
        assert.equal(s.intensity, 'high');
        assert.equal(s.tint, true);
        assert.equal('viz' in s, false, 'the visualizer is gone');
    });

    await test('np backdrop: anything stored is made valid (unknown base, out of range, wrong types)', () => {
        const s = sanitizeBackdrop({ background: 'neon', intensity: 'insane', speed: 9, opacity: 0.01, bright: '1.1', warp: 'yes', orbit: false, extra: 1 });
        assert.equal(s.background, NPBG_DEFAULTS.background);
        assert.equal(s.intensity, NPBG_DEFAULTS.intensity);
        assert.equal(s.speed, 2);
        assert.equal(s.opacity, 0.3);
        assert.equal(s.bright, 1.1);
        assert.equal(s.warp, NPBG_DEFAULTS.warp, 'not a boolean: the default');
        assert.equal(s.orbit, false);
        assert.equal('extra' in s, false);
        const broken = memoryStorage({ [NPBG_KEY]: '{not json' });
        assert.deepEqual(readBackdrop(broken), { ...NPBG_DEFAULTS });
    });

    await test('np backdrop: the old single mode gives way once, the sliders kept', () => {
        const store = memoryStorage({ 'kaona:npbg-mode': 'black', 'kaona:npbg-opacity': '0.6', 'kaona:npbg-v3': '1' });
        const s = readBackdrop(store);
        assert.equal(s.background, 'blur', 'no black screen any more');
        assert.equal(s.opacity, 0.6);
        assert.deepEqual(store.keys(), [NPBG_KEY], 'the old keys are gone');
        const liquid = readBackdrop(memoryStorage({ 'kaona:npbg-mode': 'liquid', 'kaona:npbg-v3': '1' }));
        assert.equal(liquid.background, 'blur', 'liquid becomes the new default');
    });

    await test('np backdrop: the aura and the black screen, dropped, go back to the blurred cover', () => {
        for (const background of ['aura', 'black']) {
            const store = memoryStorage({ [NPBG_KEY]: JSON.stringify({ background, viz: true, intensity: 'low' }) });
            const s = readBackdrop(store);
            assert.equal(s.background, 'blur');
            assert.equal(s.intensity, 'low', 'the rest kept');
            assert.equal('viz' in s, false);
        }
    });

    await test('np backdrop: a change is saved whole, a reset goes back to the defaults', () => {
        const store = memoryStorage();
        const s = saveBackdrop({ background: 'orb', twirl: false, intensity: 'max' }, store);
        assert.equal(s.background, 'orb');
        assert.equal(JSON.parse(store.getItem(NPBG_KEY)).twirl, false);
        assert.equal(readBackdrop(store).intensity, 'max');
        resetBackdrop(store);
        assert.deepEqual(readBackdrop(store), { ...NPBG_DEFAULTS });
    });

    await test('np backdrop: the phone screen\'s look, one of four, the former « Pochette pleine largeur » carried over', async () => {
        const { readFileSync } = await import('node:fs');
        assert.equal(readBackdrop(memoryStorage()).look, 'melt', 'the default: the screen as it was');
        assert.equal(sanitizeBackdrop({ full: false }).look, 'classic', 'the switch off: the card');
        assert.equal(sanitizeBackdrop({ full: true }).look, 'melt');
        assert.equal(sanitizeBackdrop({ look: 'neon' }).look, 'melt', 'unknown: the default');
        for (const look of ['classic', 'glow', 'melt', 'clear']) {
            const s = sanitizeBackdrop({ look, full: true });
            assert.equal(s.look, look);
            assert.equal(s.full, look === 'melt', 'full follows, for the apps before the choice');
        }
        const store = memoryStorage();
        saveBackdrop({ look: 'glow' }, store);
        assert.equal(readBackdrop(store).look, 'glow');
        const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
        for (const cls of ['np-full', 'np-glow', 'np-clear']) assert.ok(css.includes('.mp-npfs.np-phone.' + cls + ' '), cls + ' styled');
        const js = readFileSync(new URL('../src/app/mobile.js', import.meta.url), 'utf8');
        assert.match(js, /classList\.toggle\('np-glow', s\.look === 'glow'\)/);
        assert.match(readFileSync(new URL('../src/app/np-backdrop-panel.js', import.meta.url), 'utf8'), /chips\(LOOKS\.map/);
    });
}
