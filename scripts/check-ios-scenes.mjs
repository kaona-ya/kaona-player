// The iPhone app and iOS's scenes. Built with the iOS 27 SDK, an app that neither declares a scene manifest
// (UIApplicationSceneManifest, Info.plist) nor answers application:configurationForConnectingSceneSession:options:
// is stopped by iOS 27 at launch. Kaolu Player declares none: tao's app delegate answers. On scenes, links, files and
// the icon's quick actions come to the scene's delegate, not to the app's (KaonaEntry, KaonaAudio.swift).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8').replace(/\r\n/g, '\n');
const APPLE = 'src-tauri/gen/apple/';
const MANIFEST = 'UIApplicationSceneManifest';
/** The oldest tao seen answering for its scenes. */
const TAO = [0, 37, 1];

const code = (s) => s.replace(/^\s*\/\/.*$/gm, '');
const atLeast = (v, min) => { for (let i = 0; i < min.length; i += 1) if (v[i] !== min[i]) return v[i] > min[i]; return true; };

/** Does iOS 27 let the app start: its Info.plist and its Cargo.lock. */
export function startsOnScenes(plist, lock) {
    if (plist.includes(`<key>${MANIFEST}</key>`)) return true;
    const m = /\[\[package\]\]\nname = "tao"\nversion = "(\d+)\.(\d+)\.(\d+)/.exec(lock);
    return !!m && atLeast(m.slice(1).map(Number), TAO);
}

export async function iosScenesTests(test) {
    const plist = read(APPLE + 'kaona-app_iOS/Info.plist');
    const project = read(APPLE + 'project.yml').replace(/^\s*#.*$/gm, '');
    const audio = code(read(APPLE + 'Sources/kaona-app/KaonaAudio.swift'));

    await test('iphone scenes: iOS 27 lets the app start, by a scene manifest or by tao\'s answer', () => {
        const lock = (v) => `[[package]]\nname = "tao"\nversion = "${v}"\n`;
        assert.equal(startsOnScenes('', lock('0.36.9')), false);
        assert.equal(startsOnScenes('', lock('0.37.0')), false);
        assert.equal(startsOnScenes('', lock('0.37.1')), true);
        assert.equal(startsOnScenes('', lock('1.0.0')), true);
        assert.equal(startsOnScenes('', ''), false);
        assert.equal(startsOnScenes(`<key>${MANIFEST}</key>`, ''), true);
        assert.ok(startsOnScenes(plist, read('src-tauri/Cargo.lock')), 'neither a scene manifest nor a tao that answers for its scenes');
        assert.equal(project.includes(MANIFEST), plist.includes(MANIFEST), 'project.yml and Info.plist disagree');
    });

    await test('iphone scenes: links, files and quick actions are taken on the scene, app open or closed', () => {
        const install = audio.slice(audio.indexOf('private func installScene()'), audio.indexOf('private static func put('));
        assert.ok(install.length > 500);
        for (const s of ['"TaoSceneDelegate"', 'scene(_:openURLContexts:)', 'windowScene(_:performActionFor:completionHandler:)', 'scene(_:willConnectTo:options:)', 'options.urlContexts', 'options.shortcutItem']) assert.ok(install.includes(s), s);
    });

    await test('iphone scenes: a quick action shows the Music side, the search its own screen', () => {
        const perform = audio.slice(audio.indexOf('func perform(_ type: String)'), audio.indexOf('func setShortcuts('));
        const plays = perform.split('\n').filter((l) => l.includes('playItem('));
        assert.equal(plays.length, 3);
        for (const l of plays) assert.ok(l.includes('music: true'), l.trim());
        assert.ok(perform.includes("window.kaonaPlayer.openIn('music', '#/search')"));
        assert.match(read('player/shell.js'), /const kaonaPlayer = \{[\s\S]*?\n {4}openIn,\n/);
    });

    await test('iphone scenes: windows are looked for in the scenes, never on the app', () => {
        for (const dir of [APPLE + 'Sources/kaona-app/', APPLE + 'Shared/']) {
            for (const f of fs.readdirSync(new URL(dir, ROOT)).filter((n) => /\.(swift|m|mm)$/.test(n))) {
                const s = code(read(dir + f));
                assert.doesNotMatch(s, /UIApplication\.shared\.(?:keyWindow|windows|delegate\??\.window)|sharedApplication\.(?:keyWindow|windows|delegate\.window)/, f);
            }
        }
    });
}
