// The desktop's update checks (src/app/updates.js): at start, then once a day
// while the app stays open.

import assert from 'node:assert/strict';
import { createUpdates, AUTO_UPDATE_DELAY_MS } from '../src/app/updates.js';

function fakeDb(values = {}) {
    const m = new Map(Object.entries(values));
    return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } }, m };
}

export async function updatesTests(test) {
    await test('updates: checked again each day while the desktop app stays open', async () => {
        const DAY = 86400000;
        let checks = 0;
        let tick = null;
        const platform = { canUpdate: true, desktop: true, checkUpdate: async () => { checks++; return null; } };
        const db = fakeDb({ 'updates:lastCheck': Date.now() });
        const u = createUpdates({ platform, db, toast() {}, every: (f, ms) => { assert.equal(ms, 3600000); tick = f; } });
        await u.startup();
        assert.ok(tick, 'an hourly timer on the desktop');
        assert.equal(await u.due(), false, 'checked less than a day ago');
        db.m.set('updates:lastCheck', Date.now() - DAY - 1);
        assert.equal(await u.due(), true);
        assert.equal(checks, 1);
        assert.ok(Date.now() - db.m.get('updates:lastCheck') < 1000, 'the check is remembered');
        assert.equal(await u.due(), false, 'not again the same day');
        db.m.set('updates:lastCheck', 0);
        db.m.set('updates:auto', false);
        assert.equal(await u.due(), false, 'turned off in Réglages');
        assert.equal(checks, 1);
        // The phones check at start only.
        let phoneTick = null;
        const phone = createUpdates({ platform: { ...platform, desktop: false }, db: fakeDb({ 'updates:lastCheck': Date.now() }), toast() {}, every: (f) => { phoneTick = f; } });
        await phone.startup();
        assert.equal(phoneTick, null);
    });

    await test('updates: no automatic check in the first 5 minutes after a launch (HANDOFFS/25)', async () => {
        assert.equal(AUTO_UPDATE_DELAY_MS, 5 * 60 * 1000);
        const realSetTimeout = globalThis.setTimeout;
        const delays = [];
        let checks = 0;
        globalThis.setTimeout = (f, ms) => { delays.push(ms); return 0; };
        try {
            const platform = { canUpdate: true, desktop: true, checkUpdate: async () => { checks++; return null; } };
            const u = createUpdates({ platform, db: fakeDb({ 'updates:lastCheck': 0 }), toast() {}, every: (f, ms) => { delays.push(ms); } });
            await u.startup();
        } finally { globalThis.setTimeout = realSetTimeout; }
        assert.equal(checks, 0, 'nothing at once');
        assert.ok(delays.length && delays.every((ms) => ms >= 5 * 60 * 1000), `every automatic check waits 5 minutes or more: ${delays}`);
    });
}
