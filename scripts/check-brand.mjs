// Unit tests for the name of the brand and of the app: written once for the page (player/brand.js) and once for the
// native code (src-tauri/src/brand.rs). The files that need it as text, Tauri's, Xcode's, Android's and the words of
// the 15 languages, are compared with them here.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as brand from '../player/brand.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const json = (f) => JSON.parse(read(f));
const { BRAND, PLAYER_NAME, ID_NAME, ACCOUNT_NAME, APP_NAME, FORMER_BRANDS, LINK_SCHEMES } = brand;
const PROGRAM = PLAYER_NAME.toLowerCase().replace(' ', '-');
// Of the four schemes, kaonaplayer:// is the phones' alone, and kaona:// is Kaona Music's on the iPhone.
const DESKTOP_SCHEMES = LINK_SCHEMES.filter((s) => s !== 'kaonaplayer');
const PHONE_SCHEMES = LINK_SCHEMES.filter((s) => s !== 'kaona');

// The words of the interface that name Spotify: they do not follow the brand for now.
const isSpotifyWords = (f, line) => /^src\/app\/strings\//.test(f) && /spotify/i.test(line) && !/^\s*(?:\/\/|\*)/.test(line);

export async function brandTests(test) {
    await test('brand: the names, the page’s and the native code’s, and one file for the three frames', async () => {
        assert.equal(BRAND, 'Kaolu');
        assert.deepEqual({ ...APP_NAME }, { player: 'Kaolu Player', voice: 'Kaolu Voice', lab: 'Kaolu Lab', cam: 'Kaolu Cam', files: 'Kaolu Files', clip: 'Kaolu Clip', wheel: 'Kaolu Wheel' });
        assert.deepEqual([brand.SUITE_NAME, ID_NAME, ACCOUNT_NAME.fr, ACCOUNT_NAME.en], ['Kaolu Suite', 'Kaolu ID', 'Compte Kaolu', 'Kaolu Account']);
        assert.equal(read('video/src/app/brand.js'), read('player/brand.js'), 'video/src/app/brand.js is a copy of player/brand.js');
        assert.equal((await import('../src/config/brand.js')).PLAYER_NAME, PLAYER_NAME);
        assert.match(read('scripts/build-player.mjs'), /SHELL_FILES = \[[^\]]*'brand\.js'/, 'served beside the shell');

        const rust = read('src-tauri/src/brand.rs');
        const text = (name) => new RegExp(`pub const ${name}: [^=]*= ([^;]*);`).exec(rust)[1];
        const strings = (name) => [...text(name).matchAll(/"([^"]*)"/g)].map((m) => m[1]);
        assert.deepEqual(strings('PLAYER'), [PLAYER_NAME]);
        assert.deepEqual(strings('PROGRAM'), [PROGRAM]);
        assert.deepEqual(strings('FORMER'), FORMER_BRANDS.flatMap((b) => [`${b} Player`, `${b.toLowerCase()}-player`]));
        assert.deepEqual(strings('SCHEMES'), DESKTOP_SCHEMES.map((s) => `${s}://`));
    });

    await test('brand: Tauri’s, Xcode’s and Android’s files bear the same name and the same links', () => {
        assert.equal(json('src-tauri/tauri.player.conf.json').productName, PLAYER_NAME);
        for (const os of ['windows', 'macos', 'linux']) {
            const c = json(`src-tauri/tauri.player.${os}.conf.json`);
            assert.equal(c.app.windows[0].title, PLAYER_NAME, os);
            assert.equal(c.mainBinaryName, PROGRAM, os);
            assert.deepEqual(c.plugins['deep-link'].desktop.schemes, DESKTOP_SCHEMES, os);
        }
        // The windows bear the name alone: no film title, no description.
        for (const f of ['index.html', 'mini.html', 'player/index.html', 'video/index.html']) assert.ok(read(f).includes(`<title>${PLAYER_NAME}</title>`), f);
        for (const [, title] of read('video/src/app/app.js').matchAll(/setWindowTitle\(([^)]*)\)/g)) assert.equal(title, 'PLAYER_NAME');
        assert.match(read('src/hosts/host-tauri.js'), /mini\.html`, title: PLAYER_NAME,/);
        assert.match(read('src-tauri/linux/kaolu-player.desktop'), new RegExp(`^Name=${PLAYER_NAME}$`, 'm'));
        const hook = read('src-tauri/windows/player-installer-hooks.nsh');
        for (const b of FORMER_BRANDS) assert.ok(hook.includes(`!insertmacro KAOLU_TAKE_FORMER "${b} Player" "${b.toLowerCase()}-player"`), `the installer takes ${b} Player over`);

        const yml = read('src-tauri/gen/apple/project.yml');
        assert.ok(yml.includes(`CFBundleURLSchemes: [${PHONE_SCHEMES.join(', ')}]`), 'project.yml');
        const declared = /<key>CFBundleURLSchemes<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(read('src-tauri/gen/apple/kaona-app_iOS/Info.plist'))[1];
        assert.deepEqual([...declared.matchAll(/<string>([^<]*)</g)].map((m) => m[1]), [...PHONE_SCHEMES], 'Info.plist');
        const android = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
        for (const s of LINK_SCHEMES.filter((x) => x !== 'kaonaplayer')) assert.ok(android.includes(`android:scheme="${s}"`), `Android: ${s}://`);
        assert.match(read('src-tauri/gen/android/app/src/main/res/values/strings.xml'), new RegExp(`<string name="app_name">${PLAYER_NAME}</string>`));
    });

    await test('brand: no former name left in the words, the windows and the native code, « Kaolu » always written the same way', () => {
        const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard', '--', 'src', 'player', 'public', 'video/src', 'video/public', 'src-tauri', 'video/src-tauri', 'README.md', 'index.html', 'video/index.html'], { encoding: 'utf8', maxBuffer: 1 << 26 })
            .split('\n').filter((f) => /\.(js|css|html|json|rs|swift|kt|xml|plist|yml|nsh|desktop|md|strings)$/.test(f) && fs.existsSync(path.join(ROOT, f)));
        assert.ok(files.length > 300, `${files.length} files read`);
        // Where a former name is what is looked for: what an installed copy left, and its takeover.
        const TAKEOVER = new Set([
            'player/brand.js', 'video/src/app/brand.js', 'src-tauri/src/brand.rs', 'src-tauri/windows/player-installer-hooks.nsh',
            'src-tauri/src/startup.rs', 'src-tauri/src/linux.rs', 'src-tauri/src/call_watch.rs', 'src-tauri/src/open_url.rs', 'src-tauri/src/macos.rs',
            'video/src-tauri/src/lib.rs', 'video/src-tauri/src/mpv.rs', 'video/src-tauri/examples/prepare60.rs',
        ]);
        const left = [];
        for (const f of files) {
            read(f).split(/\r?\n/).forEach((line, i) => {
                const at = `${f}:${i + 1}`;
                if (isSpotifyWords(f, line)) return; // the next test
                if (/\b(?:KaoLu|KAOLU(?!_)|Kaolu(?:Player|Voice|Lab|Cam|Files|Clip|Wheel|ID|Suite)\b)/.test(line)) left.push(`${at} (spelling)`);
                if (/kaolu(?:player|voice)? (?:Player|Voice|ID|Suite|Account)\b/.test(line)) left.push(`${at} (capital)`);
                if (!TAKEOVER.has(f) && /(?<![\p{L}\p{N}])Kao(?![\p{L}\p{N}])/u.test(line)) left.push(`${at} (Kao)`);
                if (!TAKEOVER.has(f) && /\bKaona (?:Player|Account|ID|Suite|Speech|Speak|Flow|Lens|Darkroom)\b/.test(line) && !/PRODUCT_NAME/.test(line)) left.push(`${at} (Kaona)`);
                if (/\b(?:kaona|kao)\.lucasmoreau\.fr\b/.test(line)) left.push(`${at} (address)`);
            });
        }
        assert.deepEqual(left, []);
    });

    await test('brand: the words that name Spotify keep the name the published app gives itself, « Kaona », in the 15 languages', () => {
        const dir = 'src/app/strings';
        const wrong = [];
        let kept = 0;
        for (const n of fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.js'))) {
            read(`${dir}/${n}`).split(/\r?\n/).forEach((line, i) => {
                if (!isSpotifyWords(`${dir}/${n}`, line)) return;
                if (/Kaon/.test(line)) kept++;
                if (/(?<![\p{L}\p{N}])Kao(?:lu)?(?![\p{Ll}\p{N}])/u.test(line)) wrong.push(`${n}:${i + 1}`);
            });
        }
        assert.deepEqual(wrong, []);
        assert.ok(kept >= 345, `${kept} lines keep it`);
        // The YouTube channels' playlists are the app's own: their sentence stands apart from the one naming Spotify.
        const yt = read('src/app/strings/ytchannels.js');
        const list = /'ytch\.introList': L\(([\s\S]*?)\),\r?\n/.exec(yt)[1].split(/\r?\n/).filter((l) => l.trim());
        assert.equal(list.length, 15);
        for (const l of list) assert.ok(/Kaolu/.test(l) && !/Kaona|Spotify/.test(l), l);
        for (const f of ['public/sp-relay.html', 'video/public/sp-relay.html']) assert.match(read(f), /<title>Lecteur Spotify · Kaona<\/title>/, f);
        assert.match(read('src/app/spotify-sdk-probe.js'), /name: 'Kaona \(test\)'/);
    });

    await test('brand: the interface sounds, their texts from the kit, in every language', async () => {
        const kit = globalThis.KaonaSons = { version: '1' };
        await import('../vendor/kaona-kit/1.3.0/kaona-sons-textes.js');
        const langs = kit.textes.langues;
        assert.equal(langs.length, 15);
        const before = kit.textes('fr');
        brand.brandSoundTexts(kit); brand.brandSoundTexts(kit);
        for (const l of langs) {
            const texts = kit.textes(l);
            assert.ok(texts.own.includes(`${brand.BRAND} {app}`), `${l}: ${texts.own}`);
            assert.ok(!Object.values(texts).some((x) => /Kaona/.test(x)), l);
        }
        assert.deepEqual({ ...kit.textes('fr'), own: '' }, { ...before, own: '' });
        assert.equal(kit.textes.langues, langs);
        delete globalThis.KaonaSons;
    });

    await test('brand: the settings panel of the account, hidden in the player by its title, in the 15 languages', async () => {
        const hidden = /title === '([^']*)' \|\| title === '([^']*)'/.exec(read('player/frame-boot.js')).slice(1);
        assert.deepEqual(hidden, [ACCOUNT_NAME.en, ACCOUNT_NAME.fr]);
        const dir = 'video/src/app/strings';
        const langs = fs.readdirSync(path.join(ROOT, dir)).filter((n) => /^[a-z]{2}\.js$/.test(n));
        assert.ok(langs.length >= 14, langs.join());
        for (const n of langs) {
            const words = (await import(`../${dir}/${n}`)).default;
            const title = words[ACCOUNT_NAME.fr];
            if (title !== undefined) assert.ok(hidden.includes(title), `${n}: ${title}`);
        }
    });
}
