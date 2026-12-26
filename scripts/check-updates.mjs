// The desktop's update checks (src/app/updates.js): at start, then once a day
// while the app stays open.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createUpdates, UP_TO_DATE_FOR_MS } from '../src/app/updates.js';
import { t, loadAllLangs, setLangSetting, getLangSetting, LANGS } from '../src/app/i18n.js';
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

    await test('updates: Réglages asks again once « À jour » is old, never when the automatic checks are off', async () => {
        let checks = 0;
        let answer = null;
        const platform = { canUpdate: true, desktop: false, appVersion: async () => '1.0.0', checkUpdate: async () => { checks++; if (answer instanceof Error) throw answer; return answer; } };
        const open = (values) => { const db = fakeDb(values); const said = []; return { db, said, u: createUpdates({ platform, db, toast: (m) => said.push(m), every: () => {} }) }; };
        const old = () => ({ 'updates:lastCheck': Date.now() - UP_TO_DATE_FOR_MS - 1, 'updates:lastFound': '' });

        const recent = open({ 'updates:lastCheck': Date.now() - 1000, 'updates:lastFound': '' });
        assert.equal(await recent.u.refresh(), false, 'a check of a moment ago still stands');
        const off = open({ ...old(), 'updates:auto': false });
        assert.equal(await off.u.refresh(), false, 'the automatic checks are off');
        assert.equal(checks, 0);

        const a = open(old());
        assert.equal(await a.u.refresh(), true, 'an old check: asked again');
        assert.equal(a.u.upToDate.version, '1.0.0');
        assert.equal(await a.u.refresh(), false, 'and not on every drawing of the page');
        assert.equal(checks, 1);
        assert.deepEqual(a.said, [], 'without a word');

        answer = new Error('away');
        const away = open(old());
        const before = away.db.m.get('updates:lastCheck');
        assert.equal(await away.u.refresh(), false, 'the server is away: nothing new to draw');
        assert.equal(away.db.m.get('updates:lastCheck'), before, 'the old check keeps its date');
        assert.equal(await away.u.refresh(), false);
        assert.equal(checks, 2, 'not asked again at once');
        assert.deepEqual(away.said, []);
    });

    await test('updates: a download that went quiet is said in the page’s language, the progress until then', async () => {
        const rust = fs.readFileSync(new URL('../src-tauri/src/update.rs', import.meta.url), 'utf8').match(/const STALLED: &str = "([^"]+)";/);
        assert.ok(rust, 'update.rs says it');
        await loadAllLangs();
        const before = getLangSetting();
        try {
            for (const lang of ['fr', 'en', 'ja']) {
                setLangSetting(lang);
                const said = [];
                let tell = null;
                const platform = { canUpdate: true, desktop: true, onUpdateProgress: async (f) => { tell = f; return () => { tell = null; }; }, installUpdate: async () => { tell({ received: 30, total: 100 }); throw rust[1]; } };
                await createUpdates({ platform, db: fakeDb(), toast: (m) => said.push(m), every: () => {} }).install();
                assert.deepEqual(said, [t('updates.downloading'), t('updates.progress', { pct: 30 }), t('updates.failed', { msg: t('updates.stalled') })], lang);
                assert.equal(said[2].includes(rust[1]), lang === 'fr', lang);
                assert.equal(tell, null, 'nothing listens any more');
            }
        } finally { setLangSetting(before); }
    });

    await test('updates: Android without the right to install apps: said in the page’s language, without the native code', async () => {
        const kt = fs.readFileSync(new URL('../src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/KaonaPlugin.kt', import.meta.url), 'utf8')
            .match(/canRequestPackageInstalls\(\)\) \{\s*invoke\.reject\("([^"]+)", "([^"]+)"\)/);
        assert.ok(kt, 'KaonaPlugin.kt says it');
        await loadAllLangs();
        const before = getLangSetting();
        try {
            for (const lang of LANGS) {
                setLangSetting(lang);
                const said = [];
                // Tauri writes a plugin's refusal « [code] - message ».
                const platform = { canUpdate: true, desktop: false, onUpdateProgress: async () => () => {}, installUpdate: async () => { throw `[${kt[2]}] - ${kt[1]}`; } };
                await createUpdates({ platform, db: fakeDb(), toast: (m) => said.push(m), every: () => {} }).install();
                assert.deepEqual(said, [t('updates.downloading'), t('updates.failed', { msg: t('updates.notAllowed') })], lang);
                assert.doesNotMatch(said[1], /\[|updates\./, lang);
                if (lang !== 'fr') assert.doesNotMatch(said[1], /Autorise|autorise|applis/, lang);
            }
        } finally { setLangSetting(before); }
    });

    await test('updates: on a phone, an installation that did not happen is offered again', async () => {
        const shown = [];
        class FakeNode { dataset = {}; style = {}; append() {} addEventListener() {} setAttribute() {} remove() { shown.splice(shown.indexOf(this), 1); } }
        const realDocument = globalThis.document;
        const realNode = globalThis.Node;
        globalThis.Node = FakeNode;
        globalThis.document = { createElement: () => new FakeNode(), createTextNode: () => new FakeNode(), body: { append: (n) => shown.push(n) } };
        try {
            let refuse = true;
            let db = fakeDb({ 'updates:lastCheck': Date.now() });
            const platform = {
                canUpdate: true, desktop: false, appVersion: async () => '1.0.0',
                checkUpdate: async () => ({ version: '1.1.0', current: '1.0.0' }),
                onUpdateProgress: async () => () => {},
                installUpdate: async () => { assert.equal(db.m.get('updates:pending'), '1.1.0'); if (refuse) throw 'permission'; },
            };
            const u = createUpdates({ platform, db, toast() {}, every: () => {} });
            await u.check();
            await u.install();
            assert.equal(shown.length, 1, 'refused: the banner is back');
            assert.equal(db.m.get('updates:pending'), '');
            refuse = false;
            await u.install();
            assert.equal(shown.length, 0, 'handed to Android: no banner');

            // Closed by Android while the user was in its settings.
            db = fakeDb({ 'updates:lastCheck': Date.now(), 'updates:pending': '1.1.0' });
            await createUpdates({ platform, db, toast() {}, every: () => {} }).startup();
            assert.equal(shown.length, 1, 'offered again at the next start');
            shown.length = 0;
            db = fakeDb({ 'updates:lastCheck': Date.now(), 'updates:pending': '1.0.0' });
            await createUpdates({ platform, db, toast() {}, every: () => {} }).startup();
            assert.equal(shown.length, 0, 'installed since: nothing to offer');
            assert.equal(db.m.get('updates:pending'), '');
        } finally { globalThis.document = realDocument; globalThis.Node = realNode; }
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
