// The interface's texts (src/app/i18n.js): every French key has its counterpart
// in all 15 supported languages (fr, en, es, de, it, pt, nl, pl, tr, ru, ar, sv, ja, ko, zh)
// of the same kind, a key lives in one area only, `{name}` placeholders match,
// and the language setting resolves as Réglages says.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LANGS, AREAS, TABLES, fr, en, t, setLangSetting, getLang, getLangSetting, resolveLang, dateLocale, loadAllLangs, isRtl, LANG_LABELS } from '../src/app/i18n.js';

export async function i18nTests(test) {
    await loadAllLangs();

    await test('i18n: every fr key has a twin in all 15 languages', () => {
        const seen = new Map();
        for (const [area, pairs] of Object.entries(AREAS)) {
            for (const [k, pair] of Object.entries(pairs)) {
                assert.ok(!seen.has(k), `${k} is in both ${seen.get(k)} and ${area}`);
                seen.set(k, area);
                assert.ok(Array.isArray(pair) && pair.length === 2, `${area} › ${k}: [French, English]`);
            }
        }
        const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
        const frKeys = Object.keys(fr).sort();
        for (const lang of LANGS) {
            if (lang === 'fr') continue;
            const dict = TABLES[lang];
            assert.ok(dict, `missing table for ${lang}`);
            for (const k of frKeys) {
                assert.ok(dict[k] != null && dict[k] !== '', `no ${lang} for ${k}`);
                assert.equal(typeof dict[k], typeof fr[k], `${k}: fr and ${lang} of different kinds`);
                if (typeof fr[k] === 'string') {
                    assert.equal(names(dict[k]), names(fr[k]), `${k} (${lang}): placeholders differ`);
                } else if (typeof fr[k] === 'function') {
                    const out0 = dict[k]({ n: 1, s: 1, m: 1, h: 1, added: 1, playlists: 1, favs: 1, matched: 1, total: 2, files: 1, names: ['a'], folders: ['a'] });
                    const out2 = dict[k]({ n: 2, s: 2, m: 2, h: 2, added: 2, playlists: 2, favs: 2, matched: 2, total: 3, files: 2, names: ['a', 'b'], folders: ['a', 'b'] });
                    assert.equal(typeof out0, 'string', `${k} (${lang}): plural fn must return string for 1`);
                    assert.equal(typeof out2, 'string', `${k} (${lang}): plural fn must return string for 2`);
                }
            }
            assert.deepEqual(Object.keys(dict).sort(), frKeys, `${lang}: key set differs from fr`);
        }
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []);
        for (const f of walk('src').filter((p) => !p.includes('strings'))) {
            const s = fs.readFileSync(f, 'utf8');
            for (const m of s.matchAll(/\b(?:t|tr)\(\s*['"]([a-zA-Z0-9_.]+)['"]\s*[,)]/g)) {
                assert.ok(m[1] in fr, `${f}: missing i18n key ${m[1]}`);
            }
        }
    });

    await test('i18n: t() and the language setting across all 15 languages', () => {
        const before = getLang();
        assert.equal(before, 'fr');
        assert.ok(LANGS.includes(resolveLang()), 'no setting follows the system');
        assert.deepEqual(LANGS, ['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh']);
        assert.deepEqual(Object.keys(LANG_LABELS).sort(), [...LANGS].sort());
        setLangSetting('en');
        assert.equal(getLang(), 'en');
        assert.equal(t('common.trackCount', { n: 1 }), '1 song');
        assert.equal(t('common.error', { msg: 'x' }), 'Error: x');
        for (const code of ['es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh']) {
            setLangSetting(code);
            assert.equal(getLang(), code);
            assert.equal(resolveLang(code), code);
            assert.ok(dateLocale().startsWith(code));
            assert.ok(t('common.trackCount', { n: 2 }).includes('2'));
            assert.ok(t('common.error', { msg: 'x' }).includes('x'));
        }
        // Right to left for Arabic only; an unknown value follows the system; « Beta » never takes a circumflex.
        assert.ok(isRtl('ar') && !isRtl('fr') && !isRtl('he'));
        setLangSetting('nope');
        assert.equal(getLangSetting(), 'auto');
        for (const code of LANGS) {
            for (const [k, v] of Object.entries(TABLES[code])) {
                if (typeof v === 'string') assert.ok(!/Bêta/.test(v), `${code} ${k}: « Beta » without a circumflex`);
            }
        }
        // A key a language lacks falls back to English before French.
        TABLES.sv['test.only.en'] = undefined;
        en['test.only.en'] = 'English text';
        fr['test.only.en'] = 'Texte français';
        setLangSetting('sv');
        assert.equal(t('test.only.en'), 'English text');
        delete en['test.only.en']; delete fr['test.only.en']; delete TABLES.sv['test.only.en'];
        setLangSetting('fr');
        assert.equal(t('common.trackCount', { n: 2 }), '2 titres');
        assert.equal(t('common.error', { msg: 'x' }), 'Erreur : x');
        assert.equal(t('no.such.key'), 'no.such.key');
        assert.equal(resolveLang('fr'), 'fr');
        assert.ok(LANGS.includes(resolveLang('auto')));
        setLangSetting(before);
    });

    // In a process of its own: the language is the module's state, and node's navigator and
    // localStorage differ from one machine to the next.
    await test('i18n: a first launch follows the system (English outside the 15), the choice stays in kaona:locale', () => {
        const child = `
            import assert from 'node:assert/strict';
            const store = new Map();
            Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
                getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) } });
            const i18n = await import('./src/app/i18n.js');
            const db = (saved) => ({ settings: { get: async () => saved } });
            assert.equal(i18n.LOCALE_KEY, 'kaona:locale');
            // Nothing stored anywhere.
            assert.equal(await i18n.preloadLang(), false);
            i18n.setSystemLang('de-DE');
            await i18n.loadLang(db(null));
            assert.equal(i18n.getLang(), 'de');
            assert.equal(i18n.getLangSetting(), 'auto');
            assert.equal(store.get('kaona:locale'), 'auto');
            i18n.setSystemLang('he-IL');
            assert.equal(i18n.getLang(), 'en', 'a language outside the 15: English');
            // The choice of this device, read before the database and kept without an account setting.
            store.set('kaona:locale', 'ja');
            await i18n.preloadLang();
            assert.equal(i18n.getLang(), 'ja');
            await i18n.loadLang(db(null));
            assert.equal(i18n.getLang(), 'ja');
            // Réglages (ui:lang) wins, and kaona:locale follows it.
            await i18n.loadLang(db('es'));
            assert.equal(i18n.getLang(), 'es');
            assert.equal(store.get('kaona:locale'), 'es');
            i18n.setLangSetting('it');
            assert.equal(store.get('kaona:locale'), 'it');
        `;
        execFileSync(process.execPath, ['--input-type=module', '-e', child], { stdio: 'inherit' });
    });

    await test('Signaler un bug: beside Réglages, the shell’s under Kaona Player, both as kaona-player', async () => {
        const read = (f) => fs.readFileSync(f, 'utf8');
        // Music alone: beside the title of Réglages. Under Kaona Player: the shell's, never two.
        assert.match(read('src/app/views.js'), /pageWith\(t\('common\.settings'\), null, bugButton\(\{ playerShell, platform \}\)/);
        const { bugButton, bugEnvelope } = await import('../src/app/bug-report.js');
        const { setServices } = await import('../src/config/services.js');
        setServices({ bugReport: 'https://api.example.com/bug-report' });
        assert.equal(bugButton({ playerShell: {} }), null);
        setServices({ bugReport: '' });
        assert.equal(bugButton({}), null, 'no relay configured: no button');
        assert.equal(bugEnvelope({ lang: 'en' }).app, 'kaona-player');
        // The shell: beside the rubrics of Réglages (its bar on a phone, the page's own row on a computer).
        assert.match(read('player/index.html'), /id="player-rubrics"[\s\S]*?<\/div>\s*<button type="button" class="p-bug-btn" id="player-bug-btn">/);
        assert.match(read('player/frame-boot.js'), /row\.appendChild\(group\);\s*row\.appendChild\(bug\);/);
        const shellJs = read('player/shell.js');
        assert.match(shellJs, /app: 'kaona-player',/);
        assert.ok(shellJs.includes("const bugReportUrl = () => BUG_REPORT_URL;"));
        assert.match(shellJs, /fetch\(bugReportUrl\(\),/);
        assert.match(shellJs, /xEl\.setAttribute\('aria-label', s\.bugCancel\)/, 'the × is not left in English');
        const { SHELL_LOCALES, shellStrings } = await import('../player/shell-lib.js');
        const keys = Object.keys(shellStrings('en')).sort();
        for (const code of SHELL_LOCALES) assert.deepEqual(Object.keys(shellStrings(code)).sort(), keys, `${code}: the shell's lines`);
    });

    await test('Signaler un bug: the relay only, the same words in 15 languages, nothing private sent', async () => {
        const { bugEnvelope, bugPayload, bugReportUrl } = await import('../src/app/bug-report.js');
        const { setServices } = await import('../src/config/services.js');
        const { SHELL_LOCALES, shellStrings } = await import('../player/shell-lib.js');
        setServices({ bugReport: 'https://api.example.com/bug-report/' });
        assert.equal(bugReportUrl(), 'https://api.example.com/bug-report', 'the relay is the configured one');
        setServices({ bugReport: 'http://insecure.example.com/x' });
        assert.equal(bugReportUrl(), '', 'plain http to another machine is not taken');
        assert.deepEqual([...SHELL_LOCALES].sort(), [...LANGS].sort(), 'the shell speaks the languages of Music');
        for (const code of LANGS) {
            const s = shellStrings(code);
            for (const k of ['reportBug', 'bugTitle', 'bugSend', 'bugCancel', 'bugSent', 'bugFailed', 'bugTooShort', 'bugCatBug', 'bugCatCrash', 'bugCatUi', 'bugCatPerf', 'bugCatOther']) {
                assert.ok(typeof s[k] === 'string' && s[k], `${code} ${k}`);
            }
            if (code !== 'en') assert.notEqual(s.reportBug, shellStrings('en').reportBug, `${code}: translated`);
        }
        assert.equal(shellStrings('en').reportBug, 'Report a Bug');
        assert.equal(shellStrings('fr').reportBug, 'Signaler un bug');
        const env = bugEnvelope({ version: '0.2.54', platform: { os: 'android', mobile: true, kind: 'tauri' }, lang: 'ar', hash: '#/album/x?token=secret' });
        assert.deepEqual(Object.keys(env).sort(), ['app', 'diagnostics', 'locale', 'platform', 'version']);
        assert.equal(env.locale, 'ar');
        assert.equal(env.diagnostics.screen, '#/album/x', 'no query string');
        const p = bugPayload(env, { category: 'nope', message: '  ' + 'x'.repeat(2100), contact: 'me' });
        assert.equal(p.category, 'bug');
        assert.equal(p.message.length, 2000);
        assert.ok(!/token|secret|password/i.test(JSON.stringify(p)));
        // No webhook address in the app: reports go through Kaona Studio's relay.
        const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.(js|html|json|rs|kt|swift)$/.test(e.name) ? [path.join(d, e.name)] : []);
        for (const f of [...walk('src'), ...walk('player')]) {
            assert.ok(!/discord(app)?\.com\/api\/webhooks/i.test(fs.readFileSync(f, 'utf8')), `${f}: no webhook address`);
        }
    });
}
