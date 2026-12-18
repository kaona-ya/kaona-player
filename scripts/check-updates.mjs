// The desktop's update checks (src/app/updates.js): at start, then once a day
// while the app stays open.

import assert from 'node:assert/strict';
import { createUpdates } from '../src/app/updates.js';
import { afterStartup, STARTUP_SETTLE_MAX_MS, UPDATE_CHECK_AFTER_MS } from '../src/app/after-startup.js';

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

    await test('updates: the automatic check starts shortly after the launch, never at once, never later than 60 s', async () => {
        assert.ok(STARTUP_SETTLE_MAX_MS <= 60 * 1000);
        assert.ok(UPDATE_CHECK_AFTER_MS > 0 && UPDATE_CHECK_AFTER_MS <= STARTUP_SETTLE_MAX_MS);
        const realSetTimeout = globalThis.setTimeout;
        const run = async (values) => {
            const delays = [];
            let checks = 0;
            globalThis.setTimeout = (f, ms) => { delays.push(ms); return 0; };
            try {
                const platform = { canUpdate: true, desktop: true, checkUpdate: async () => { checks++; return null; } };
                const u = createUpdates({ platform, db: fakeDb(values), toast() {}, every: () => {} });
                await u.startup();
            } finally { globalThis.setTimeout = realSetTimeout; }
            return { delays, checks };
        };
        const due = await run({ 'updates:lastCheck': 0 });
        assert.equal(due.checks, 0, 'nothing at once');
        assert.deepEqual(due.delays, [UPDATE_CHECK_AFTER_MS], 'one check, scheduled shortly after the launch');
        assert.equal((await run({ 'updates:lastCheck': 0, 'updates:auto': false })).delays.length, 0, 'automatic updates off: nothing scheduled');
        assert.equal((await run({ 'updates:lastCheck': Date.now() })).delays.length, 0, 'checked less than a day ago: nothing scheduled');
    });

    await test('afterStartup: the delay is capped and the task can be cancelled', () => {
        let delay = -1;
        let ran = 0;
        afterStartup(() => ran++, 10 * 60 * 1000, (_f, ms) => { delay = ms; return 1; });
        assert.equal(delay, STARTUP_SETTLE_MAX_MS);
        assert.equal(ran, 0, 'no immediate call');
        let cleared = null;
        afterStartup(() => {}, 1000, () => 42, (id) => { cleared = id; })();
        assert.equal(cleared, 42);
    });
}
