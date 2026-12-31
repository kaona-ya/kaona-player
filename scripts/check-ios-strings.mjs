// What the iPhone shows itself (the widgets, Control Center, the Shortcuts app, notifications, the share sheet), why it
// asks for a permission and what Siri listens for, in the app's languages: Shared/<language>.lproj/Localizable.strings,
// KaonaShare/<language>.lproj/Localizable.strings, kaona-app_iOS/<language>.lproj/InfoPlist.strings and
// AppShortcuts.strings, keyed by the French texts of the Swift files. And what the page hands over for them (ios-bridge.js, ios-lang.js).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LANGS, TABLES, loadAllLangs, setLangSetting, getLangSetting, getLang } from '../src/app/i18n.js';
import { createIosBridge } from '../src/app/ios-bridge.js';
import { setupIosLang } from '../src/app/ios-lang.js';

const APPLE = new URL('../src-tauri/gen/apple/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, APPLE), 'utf8').replace(/\r\n/g, '\n');
const ios = (lang) => (lang === 'zh' ? 'zh-Hans' : lang);

function table(file) {
    const rows = [...read(file).matchAll(/^"((?:[^"\\]|\\.)*)" = "((?:[^"\\]|\\.)*)";$/gm)].map((m) => [m[1], m[2]]);
    const map = new Map(rows);
    assert.equal(map.size, rows.length, file + ': a key twice');
    return map;
}
const texts = (lang) => table(`Shared/${ios(lang)}.lproj/Localizable.strings`);
const share = (lang) => table(`KaonaShare/${ios(lang)}.lproj/Localizable.strings`);
const reasons = (lang) => table(`kaona-app_iOS/${ios(lang)}.lproj/InfoPlist.strings`);
const phrases = (lang) => table(`kaona-app_iOS/${ios(lang)}.lproj/AppShortcuts.strings`);

export async function iosStringsTests(test) {
    const swift = ['Shared/PlaybackIntents.swift', 'KaonaWidget/KaonaWidget.swift', 'KaonaWidget/KaonaVideoActivity.swift', 'Sources/kaona-app/KaonaActivities.swift', 'Sources/kaona-app/KaonaTogether.swift'].map(read).join('\n').replace(/^\s*\/\/.*$/gm, '');
    const slots = (s) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    const languages = LANGS.map(ios).sort();

    await test('iphone strings: the same texts and phrases in each of the app\'s languages, none empty', () => {
        for (const [get, least] of [[texts, 60], [phrases, 20], [share, 3], [reasons, 5]]) {
            const keys = [...get('fr').keys()];
            assert.ok(keys.length >= least);
            for (const lang of LANGS) {
                const map = get(lang);
                assert.deepEqual([...map.keys()], keys, lang);
                for (const [k, v] of map) {
                    assert.ok(v.trim(), `${lang} ${k}`);
                    assert.equal(v.includes('\u2014'), false, `${lang} ${k}`);
                    if (get !== reasons) assert.deepEqual(slots(v), slots(k), `${lang} ${k}`);
                    if (lang === 'fr' && get !== reasons) assert.equal(v, k);
                    if (lang !== 'fr' && k.length > 25 && get !== phrases) assert.notEqual(v, get('fr').get(k), `${lang} ${k}`);
                }
            }
        }
    });

    await test('iphone strings: every text of the Swift files has its line, and no line is left without a text', () => {
        const keys = texts('fr');
        const said = [
            /LocalizedStringResource = "([^"]+)"/g, /TypeDisplayRepresentation = "([^"]+)"/g, /IntentDescription\("([^"]+)"\)/g,
            /@Parameter\(title: "([^"]+)"/g, /requestValueDialog: "([^"]+)"/g, /shortTitle: "([^"]+)"/g, /Label\("([^"]+)"/g,
            /\.(?:configurationDisplayName|displayName|description)\("([^"]+)"\)/g, /kaona(?:Text|Kicker)\("([^"]+)"[,)]/g,
        ].flatMap((re) => [...swift.matchAll(re)].map((m) => m[1])).filter((s) => s !== 'Kaolu Player');
        assert.ok(said.length > 40);
        for (const s of said) assert.ok(keys.has(s), s);
        for (const k of keys.keys()) assert.ok(swift.includes(`"${k}"`), k);
    });

    await test('iphone strings: notifications, the alerts before them and the share sheet say nothing outside the tables', () => {
        // What a person reads there, as a Swift literal (a title that comes from the page is not one).
        const shown = /(?:content\.(?:title|body) = |label\.text = |UIAlertAction\(title: |^\s*title: |^\s*message: |subtitle: )(?!kaonaText\()[^\n]*?"[^"\n]*\p{L}{3}[^"\n]*"/gmu;
        const sheet = read('KaonaShare/ShareViewController.swift');
        for (const file of ['Sources/kaona-app/KaonaActivities.swift', 'KaonaShare/ShareViewController.swift']) {
            assert.deepEqual([...read(file).matchAll(shown)].map((m) => m[0].trim()).filter((s) => !s.includes('msg["')), [], file);
        }
        const keys = [...share('fr').keys()];
        assert.deepEqual([...sheet.matchAll(/kaonaText\("([^"]+)"\)/g)].map((m) => m[1]).sort(), [...keys].sort());
    });

    await test('iphone strings: every permission is explained, English as in Info.plist', () => {
        const asked = [...read('project.yml').matchAll(/^\s*(NS\w+UsageDescription): "([^"]+)"$/gm)].map((m) => [m[1], m[2]]);
        assert.ok(asked.length >= 5);
        assert.deepEqual([...reasons('en')].sort(), asked.sort());
        const plist = read('kaona-app_iOS/Info.plist');
        assert.deepEqual([...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>([^<]+)</g)].map((m) => [m[1], m[2]]).sort(), asked);
        for (const lang of LANGS) for (const [k, v] of reasons(lang)) assert.ok(v.includes('Kaolu Player'), `${lang} ${k}`);
    });

    await test('iphone strings: Siri\'s phrases are those of KaonaShortcuts, each with the app\'s name and what it plays', () => {
        const code = [...swift.matchAll(/phrases: \[([\s\S]*?)\n\s*\], shortTitle/g)].flatMap((m) => [...m[1].matchAll(/^\s*"(.*)",$/gm)].map((x) => x[1]))
            .map((s) => s.replace('\\(\\.$item)', '${item}').replace('\\(.applicationName)', '${applicationName}'));
        assert.deepEqual(code, [...phrases('fr').keys()]);
        for (const lang of LANGS) {
            const map = phrases(lang);
            assert.equal(new Set([...map.values()].map((v) => v.toLowerCase())).size, map.size, lang + ': the same phrase twice');
            for (const [k, v] of map) {
                assert.equal(v.split('${applicationName}').length, 2, `${lang} ${v}`);
                assert.equal(v.includes('${item}'), k.includes('${item}'), `${lang} ${v}`);
                assert.equal(v.replace('${applicationName}', '').replace('${item}', '').includes('$'), false, `${lang} ${v}`);
            }
        }
    });

    await test('iphone strings: the app\'s own words, Loved first among them', async () => {
        await loadAllLangs();
        const same = { Loved: 'common.liked', 'Mix du jour': 'mixView.daily.title', 'Découvertes du jour': 'mixView.discover.title', Artiste: 'iosBridge.artist', 'En cours': 'jam.now', 'Rien en cours': 'views.queue.nothing', Titre: 'views.search.song', Album: 'trackInfo.album' };
        for (const lang of LANGS) for (const [k, key] of Object.entries(same)) assert.equal(texts(lang).get(k), TABLES[lang][key], `${lang} ${k}`);
        assert.equal([...texts('fr').values()].some((v) => /favoris/i.test(v)), false);
        assert.ok(phrases('fr').has('Joue mes favoris dans ${applicationName}'), 'still heard');
    });

    await test('iphone strings: the Xcode project carries every language, for the app and for the widget', () => {
        const listed = (list) => list.split(',').map((s) => s.trim()).sort();
        assert.deepEqual(listed(/CFBundleLocalizations: \[([^\]]+)\]/.exec(read('project.yml'))[1]), languages);
        const plist = /<key>CFBundleLocalizations<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(read('kaona-app_iOS/Info.plist'))[1];
        assert.deepEqual([...plist.matchAll(/<string>([^<]+)</g)].map((m) => m[1]).sort(), languages);
        const project = read('kaona-app.xcodeproj/project.pbxproj');
        const regions = /knownRegions = \(([\s\S]*?)\);/.exec(project)[1];
        for (const lang of languages) {
            assert.match(regions, new RegExp(`^\\s*"?${lang}"?,$`, 'm'), lang);
            for (const [file, times] of [['Localizable', 2], ['AppShortcuts', 1], ['InfoPlist', 1]]) assert.equal([...project.matchAll(new RegExp(`path = "?${lang}\\.lproj/${file}\\.strings"?;`, 'g'))].length, times, `${lang} ${file}`);
        }
        const built = (file) => [...project.matchAll(new RegExp(`/\\* ${file}\\.strings in Resources \\*/ = \\{isa = PBXBuildFile`, 'g'))].length;
        assert.equal(built('Localizable'), 3, 'the app and the widget share one table, the share sheet has its own');
        assert.equal(built('AppShortcuts'), 1, 'the app');
        assert.equal(built('InfoPlist'), 1, 'the app');
    });

    // ----- the page's side ---------------------------------------------------------------
    const bridge = (over = {}) => {
        const sent = [];
        const played = [];
        const library = {
            playlists: [], servers: [], accountSources: [],
            artists: () => [{ id: 'a1', name: 'Кино', trackCount: 3 }, { id: 'a2', name: 'Аквариум', trackCount: 2 }],
            albums: () => [], albumById: () => null, artistById: (id) => ({ id, name: id }), recentPlays: async () => [],
            likedTracks: () => [{ id: 't1' }], getTrackSync: (id) => ({ id, title: id }), isLiked: () => false,
            albumsOfArtist: (id) => [id], mixTrackIds: async (albums) => albums.map((x) => 'of-' + x),
            search: async () => ({ artists: [{ id: 'a1', name: 'Кино' }], albums: [], tracks: [] }),
            ...over,
        };
        const player = { playTracks: (ids, at, key) => played.push([ids, key]) };
        const b = createIosBridge({ library, platform: { mobile: true, os: 'ios', updateWidget: async (m) => { sent.push(m); } }, getPlayer: () => player, go: () => {}, toast: () => {}, radio: {} });
        return { b, sent, played };
    };

    await test('iphone strings: the widgets hear the language shown, chosen in the app or in the iPhone\'s settings', async () => {
        const before = getLangSetting();
        const had = { window: globalThis.window, localStorage: globalThis.localStorage };
        const kept = new Map();
        try {
            setLangSetting('fr');
            globalThis.window = {};
            globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
            const sent = [];
            // The native side answers with the language the app was launched in, whatever was written since.
            let launched = 'fr-FR';
            const updateWidget = async (m) => { sent.push(m); if (m.type === 'lang' && !m.set && m.ask !== false) await globalThis.window.__kaonaAppLang(launched, 'fr-FR'); };
            setupIosLang({ platform: { os: 'ios', updateWidget }, db: null });
            const shown = () => sent.filter((m) => m.type === 'lang').at(-1).shown;
            assert.equal(shown(), 'fr', 'at the start');
            await new Promise((r) => setTimeout(r, 5));
            setLangSetting('zh');
            await new Promise((r) => setTimeout(r, 5));
            assert.equal(getLang(), 'zh', 'the choice holds');
            assert.equal(shown(), 'zh-Hans', 'chosen in the app');
            launched = 'de-DE';
            await globalThis.window.__kaonaAppLang('de-DE', 'fr-FR');
            await new Promise((r) => setTimeout(r, 5));
            assert.equal(getLang(), 'de');
            assert.equal(shown(), 'de', 'chosen in the iPhone\'s settings');
            // « Automatique »: nothing of the app's own, and the phone's language at the next start.
            setLangSetting('auto');
            await new Promise((r) => setTimeout(r, 5));
            assert.equal(sent.filter((m) => m.set).at(-1).set, 'auto');
            assert.equal(shown(), 'fr');
            await globalThis.window.__kaonaAppLang('fr', 'fr');
            assert.equal(getLangSetting(), 'auto', 'still automatic after a start');
            assert.match(read('Sources/kaona-app/WidgetBridge.swift'), /if set == "auto" \{ UserDefaults\.standard\.removeObject\(forKey: "AppleLanguages"\) \}/);
        } finally {
            setLangSetting(before);
            for (const [k, v] of Object.entries(had)) if (v === undefined) delete globalThis[k]; else globalThis[k] = v;
        }
    });

    await test('iphone strings: a request in any alphabet reaches the library, Loved by its name in the app\'s language', async () => {
        const before = getLangSetting();
        try {
            const { b, played } = bridge();
            assert.equal(await b.playQuery('кино'), true);
            assert.equal(played.at(-1)[1], 'mix:artist:a1');
            for (const [lang, word] of [['ja', 'お気に入り'], ['ru', 'Моё избранное'], ['de', 'Favoriten'], ['fr', 'mes favoris'], ['fr', 'Loved']]) {
                setLangSetting(lang);
                assert.equal(await b.playQuery(word), true, word);
                assert.equal(played.at(-1)[1], 'mix:liked', word);
            }
        } finally { setLangSetting(before); }
    });

    await test('iphone strings: Siri\'s names keep every alphabet apart, and are sent again in a new language', async () => {
        const before = getLangSetting();
        const realSet = globalThis.setTimeout;
        try {
            setLangSetting('ru');
            assert.equal(getLang(), 'ru');
            const { b, sent } = bridge();
            globalThis.setTimeout = (fn, _ms, ...a) => realSet(fn, 0, ...a);
            const catalog = async () => { b.onLibraryChange('servers'); for (let i = 0; i < 20; i++) await new Promise((r) => realSet(r, 2)); return sent.filter((m) => m.type === 'catalog'); };
            const first = await catalog();
            assert.equal(first.length, 1);
            const names = first[0].all.map((x) => x.title);
            for (const n of ['Кино', 'Аквариум', TABLES.ru['mixView.daily.title'], TABLES.ru['mixView.discover.title']]) assert.ok(names.includes(n), n);
            assert.equal((await catalog()).length, 1, 'nothing new, nothing sent');
            setLangSetting('de');
            const again = await catalog();
            assert.ok(again.length >= 2);
            assert.ok(again.at(-1).suggested.some((x) => x.title === TABLES.de['iosBridge.siri.liked']));
        } finally { globalThis.setTimeout = realSet; setLangSetting(before); }
    });
}
