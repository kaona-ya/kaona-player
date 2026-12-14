// Kaona's language in the Mac's System Settings (src/app/mac-locale.js):
// Réglages › Langue written there, a change made there read at start.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createMacLocale } from '../src/app/mac-locale.js';

const LANGS = ['fr', 'en', 'es', 'de', 'zh'];

function setup({ sys = '', setting = 'fr', stored = {} } = {}) {
    const s = { sys, setting, writes: [], saves: [], store: { ...stored } };
    const storage = { getItem: (k) => (k in s.store ? s.store[k] : null), setItem: (k, v) => { s.store[k] = String(v); } };
    s.m = createMacLocale({
        read: async () => s.sys || null,
        write: async (v) => { s.writes.push(v); s.sys = v || ''; },
        storage, langs: LANGS,
        getSetting: () => s.setting,
        saveSetting: async (v) => { s.saves.push(v); s.setting = v; },
    });
    return s;
}

export async function macLocaleTests(test) {
    await test('mac language: the first start writes Réglages › Langue to the Mac', async () => {
        const s = setup({ setting: 'fr' });
        await s.m.start();
        assert.deepEqual(s.writes, ['fr']);
        assert.deepEqual(s.saves, []);
        // Nothing changed: nothing written again.
        await s.m.start();
        assert.deepEqual(s.writes, ['fr']);
    });

    await test('mac language: chosen in System Settings, Réglages follows at the next start', async () => {
        const s = setup({ setting: 'fr' });
        await s.m.start();
        s.sys = 'en-GB';
        await s.m.start();
        assert.deepEqual(s.saves, ['en']);
        // Réglages now says en: the Mac's en-GB stays as it is.
        await s.m.push('en');
        assert.deepEqual(s.writes, ['fr']);
        await s.m.start();
        assert.deepEqual(s.saves, ['en']);
        // « Langue du système » there: « Automatique » here; zh-Hans is zh.
        s.sys = '';
        await s.m.start();
        assert.equal(s.setting, 'auto');
        s.sys = 'zh-Hans';
        await s.m.start();
        assert.equal(s.setting, 'zh');
        // A language Kaona does not have: Réglages stays.
        s.sys = 'ko';
        await s.m.start();
        assert.equal(s.setting, 'zh');
    });

    await test('mac language: chosen in Réglages, written to the Mac; « Automatique » clears it', async () => {
        const s = setup({ setting: 'fr' });
        await s.m.start();
        await s.m.push('de');
        await s.m.push('auto');
        assert.deepEqual(s.writes, ['fr', 'de', null]);
        await s.m.start();
        assert.deepEqual(s.saves, []);
    });
}
