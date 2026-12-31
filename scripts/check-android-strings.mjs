// What Android shows itself (the notification, the widgets, the shortcuts, Android Auto) in the app's languages:
// res/values/strings.xml in English, the others in values-<language>/. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LANGS } from '../src/app/i18n.js';

const RES = new URL('../src-tauri/gen/android/app/src/main/res/', import.meta.url);
const read = (dir) => fs.readFileSync(new URL(dir + '/strings.xml', RES), 'utf8');

function parse(xml) {
    const strings = new Map([...xml.matchAll(/<string name="(\w+)"([^>]*)>([^<]*)<\/string>/g)].map((m) => [m[1], { text: m[3], own: m[2].includes('translatable="false"') || m[1] === 'app_name' }]));
    const plurals = new Map([...xml.matchAll(/<plurals name="(\w+)">([\s\S]*?)<\/plurals>/g)].map((m) => [m[1], new Map([...m[2].matchAll(/<item quantity="(\w+)">([^<]*)<\/item>/g)].map((x) => [x[1], x[2]]))]));
    return { strings, plurals };
}

export async function androidStringsTests(test) {
    const base = parse(read('values'));
    const names = [...base.strings].filter(([, s]) => !s.own).map(([k]) => k);

    await test('android strings: the same names in each of the app\'s languages, none left out nor invented', () => {
        assert.equal(LANGS.length, 15);
        assert.ok(names.length > 20);
        for (const lang of LANGS.filter((l) => l !== 'en')) {
            const { strings } = parse(read('values-' + lang));
            assert.deepEqual([...strings.keys()], names, lang);
            for (const [k, { text }] of strings) assert.ok(text.trim(), `${lang} ${k}`);
        }
        assert.deepEqual(fs.readdirSync(RES).filter((d) => /^values-[a-z]{2}$/.test(d)).map((d) => d.slice(7)).sort(), LANGS.filter((l) => l !== 'en').sort());
    });

    await test('android strings: each language has the plural forms its numbers need', () => {
        for (const lang of LANGS) {
            const forms = parse(read(lang === 'en' ? 'values' : 'values-' + lang)).plurals.get('auto_tracks');
            const want = new Intl.PluralRules(lang).resolvedOptions().pluralCategories;
            assert.deepEqual([...forms.keys()].sort(), [...want].sort(), lang);
            for (const [q, text] of forms) assert.ok(text.includes('%d') || ['zero', 'one', 'two'].includes(q), `${lang} ${q}`);
        }
    });

    await test('android strings: apostrophes escaped, no em dash, and the names of what is pointed at exist', () => {
        const used = new Set();
        const walk = (dir) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const at = new URL(f.name + (f.isDirectory() ? '/' : ''), dir); if (f.isDirectory()) walk(at); else if (/\.(kt|xml)$/.test(f.name)) for (const m of fs.readFileSync(at, 'utf8').matchAll(/(?:\bR\.string\.|@string\/)(\w+)/g)) used.add(m[1]); } };
        walk(new URL('../', RES));
        for (const k of used) assert.ok(base.strings.has(k), k);
        for (const lang of LANGS) for (const [k, { text }] of parse(read(lang === 'en' ? 'values' : 'values-' + lang)).strings) {
            assert.equal(/(^|[^\\])'/.test(text), false, `${lang} ${k}`);
            assert.equal(text.includes('\u2014'), false, `${lang} ${k}`);
        }
    });

    await test('android strings: Google Play delivers every language, not only the phone’s', () => {
        assert.match(fs.readFileSync(new URL('../../../build.gradle.kts', RES), 'utf8'), /language\s*\{\s*enableSplit = false/);
    });
}
