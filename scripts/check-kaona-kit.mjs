// Unit tests for Kaona Kit 1.2.0 integration rules in Kaolu Player (src/app/kaona-kit.js, kaona-select.js,
// updates.js) and the vendored kit itself (vendor/kaona-kit/1.2.0, copied as is from kaona-os).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { playUiSound, setUiSoundVolume, guardKitSounds, activateSoundCollections, ownSound, UI_SOUND_MAX_VOLUME } from '../src/app/kaona-kit.js';
import { compareVersions, shortNotes } from '../src/app/updates.js';
import kitStrings, { KIT_LANGS } from '../src/app/strings/kit.js';

// sha256 of kaona-studio docs/kaona-studio/kit/ 1.3.0 (30 Nov. 2026): a copy edited by hand fails here.
// kaona-sons.js is 1.2.0; the collections (each app's own sounds), their texts and the « Interface sounds » block come with it.
const KIT_130 = {
    'kaona-sons.js': '17bcf5b9385801977771e5ce35404d773be44179d4175ba94d84b932f64940ef',
    'kaona-motion.js': 'a80d486cf5d75a5fcb6acf574a4f37d53ade088e7743ec1b37560a6ea55966b1',
    'kaona-motion.css': '53fc7ead4e5fb3c8ccb274f5d6082ed5a1f302d1876b546b93a00b62dd0490e6',
    'kaona-sons-collections.js': '9992080ef4ab7a3d800b8862408c4491ecfe2f0933967713fdcdfb0d9bd7076c',
    'kaona-sons-textes.js': '34815ec7f469283290982da91972b519ea425b69ed3cbe54a33b9aa00e67f1df',
    'kaona-sons-reglages.js': '4e14c6054d3eb3988f57f448a3763e3e3c0c000f33840f020cc445b494801e60',
    'kaona-sons-reglages.css': '01407b8f141117cb7460155bff76c995ebcb0e3fdc523273b08e30213bb9791d',
};

export async function kaonaKitTests(test) {
    await test('kaona-kit: vendor/kaona-kit/1.3.0 files are present and byte-identical to the kit', () => {
        for (const [f, sum] of Object.entries(KIT_130)) {
            const p = path.join('vendor', 'kaona-kit', '1.3.0', f);
            assert.ok(fs.existsSync(p), `missing ${p}`);
            assert.equal(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'), sum, `${p} differs from Kaona Kit 1.3.0`);
        }
        for (const old of ['1.0.0', '1.1.0', '1.2.0']) assert.ok(!fs.existsSync(path.join('vendor', 'kaona-kit', old)), `${old} is gone`);
        const main = fs.readFileSync(path.join('src', 'main.js'), 'utf8');
        for (const f of Object.keys(KIT_130)) assert.ok(main.includes(`../vendor/kaona-kit/1.3.0/${f}`), `main.js loads 1.3.0/${f}`);
        assert.ok(!/kaona-kit\/1\.[012]\.0/.test(main), 'main.js no longer loads 1.0.0, 1.1.0 or 1.2.0');
        const at = (f) => main.indexOf(`../vendor/kaona-kit/1.3.0/${f}`);
        const order = ['kaona-sons.js', 'kaona-motion.js', 'kaona-sons-collections.js', 'kaona-sons-textes.js', 'kaona-sons-reglages.js'].map(at);
        assert.ok(order.every((x, i) => i === 0 || order[i - 1] < x), 'sons, motion, collections, texts, then the settings block');
        const motion = fs.readFileSync(path.join('vendor', 'kaona-kit', '1.3.0', 'kaona-motion.js'), 'utf8');
        assert.match(motion, /select: \{ create: selectCreate, enhance: selectEnhance \}/);
        assert.match(motion, /const VERSION = '1\.3\.0'/);
        assert.match(fs.readFileSync(path.join('vendor', 'kaona-kit', '1.3.0', 'kaona-sons.js'), 'utf8'), /VERSION = '1\.2\.0'/);
    });

    await test('kaona-kit: volume cap 0.5, silence during playback, and Google TV hover block', () => {
        assert.equal(UI_SOUND_MAX_VOLUME, 0.5);
        const played = [];
        let vol = 0.8;
        let muted = false;
        const fakeSons = {
            volume: (v) => { if (typeof v === 'number') vol = v; return vol; },
            couper: (b) => { if (b !== undefined) muted = !!b; return muted; },
            jouer: (id, o) => { played.push({ id, o, vol }); return true; },
        };
        assert.equal(playUiSound('click', {}, { sons: fakeSons, isPlaying: () => false, isTv: () => false }), true);
        assert.equal(vol, 0.5, 'volume clamped to 0.5 max');
        assert.equal(played.at(-1).id, 'click');
        assert.equal(playUiSound('click', {}, { sons: fakeSons, isPlaying: () => true, isTv: () => false }), false);
        assert.equal(playUiSound('drop', {}, { sons: fakeSons, isPlaying: () => true, isTv: () => false }), false);
        assert.equal(playUiSound('notify', {}, { sons: fakeSons, isPlaying: () => true, isTv: () => false }), false);
        assert.equal(playUiSound('hover', {}, { sons: fakeSons, isPlaying: () => false, isTv: () => true }), false);
        assert.equal(playUiSound('grain', {}, { sons: fakeSons, isPlaying: () => false, isTv: () => true }), false);
        assert.equal(playUiSound('hover', {}, { sons: fakeSons, isPlaying: () => false, isTv: () => false }), true);
        fakeSons.couper(true);
        assert.equal(playUiSound('click', {}, { sons: fakeSons, isPlaying: () => false, isTv: () => false }), false);
        const prev = globalThis.KaonaSons;
        globalThis.KaonaSons = fakeSons;
        try {
            assert.equal(setUiSoundVolume(0.95), 0.5);
            assert.equal(setUiSoundVolume(0.3), 0.3);
        } finally {
            globalThis.KaonaSons = prev;
        }
    });

    await test('kaona-kit: the kit’s own sounds (select hover/click, toast notify) obey the same rules', () => {
        let playing = false;
        let tv = false;
        let vol = 0.8;
        const heard = [];
        const sons = {
            volume: (v) => { if (typeof v === 'number') vol = v; return vol; },
            couper: () => false,
            jouer: (id) => { heard.push(id); return true; },
        };
        guardKitSounds(sons, { isPlaying: () => playing, isTv: () => tv });
        const wrapped = sons.jouer;
        guardKitSounds(sons, { isPlaying: () => playing, isTv: () => tv });
        assert.equal(sons.jouer, wrapped, 'wrapped once');
        // What KaonaMotion.select does on its own: G.KaonaSons.jouer('hover' | 'click').
        assert.equal(sons.jouer('click'), true);
        assert.equal(vol, 0.5, 'capped at 0.5 through the wrapper too');
        playing = true;
        assert.equal(sons.jouer('click'), false, 'silent while music or video plays');
        assert.equal(sons.jouer('notify'), false);
        playing = false;
        tv = true;
        assert.equal(sons.jouer('hover'), false, 'no hover on Google TV');
        assert.deepEqual(heard, ['click']);
    });

    await test('kaona-kit: Kaolu Player’s own sounds on a computer only; « listen » obeys the same rules', () => {
        let playing = false;
        let app = '';
        let options = null;
        let vol = 0.8;
        const heard = [];
        const sons = {
            volume: (v) => { if (typeof v === 'number') vol = v; return vol; },
            couper: () => false,
            jouer: (id) => { heard.push(id); return true; },
            jouerBrut: (id) => { heard.push('brut:' + id); return true; },
            collections: (id, o) => { if (id !== undefined) { app = id; options = o; } return app; },
        };
        for (const no of [{ mobile: true }, { tv: true }, { finePointer: false }]) {
            assert.equal(activateSoundCollections({ mobile: false, tv: false, finePointer: true, api: sons, ...no }), false, JSON.stringify(no));
        }
        assert.equal(app, '');
        assert.equal(ownSound('like', sons), true, 'the kit’s own sound (drop) elsewhere');
        assert.equal(activateSoundCollections({ mobile: false, tv: false, finePointer: true, api: sons }), true);
        assert.equal(app, 'player');
        assert.equal(options.volume, 100, 'the choice goes down from 0.5, never up');
        assert.equal(ownSound('like', sons), 'like');
        guardKitSounds(sons, { isPlaying: () => playing, isTv: () => false });
        assert.equal(sons.jouerBrut('like'), true);
        assert.equal(vol, 0.5, 'capped at 0.5');
        playing = true;
        assert.equal(sons.jouerBrut('like'), false, 'silent while music or video plays');
        assert.deepEqual(heard, ['brut:like']);
    });

    // The iPhone's three points (27 Nov.): the audio context woken inside a touch (WKWebView), silent
    // while the native engine plays (rule 3, above), never a sound on play / pause or the volume.
    await test('kaona-kit: iPhone, audio woken in a touch, phone player controls silent, native session untouched', () => {
        const src = fs.readFileSync(path.join('src', 'app', 'kaona-kit.js'), 'utf8');
        const unlock = src.slice(src.indexOf('function setupIosAudioUnlock'), src.indexOf('function setupDelegatedSounds'));
        assert.match(unlock, /addEventListener\('pointerup', unlock/, 'woken on pointerup');
        assert.match(unlock, /addEventListener\('click', unlock/, 'and on click');
        assert.match(unlock, /isMediaPlaying\(\)\) return/, 'no wake-up sound while music plays');
        assert.match(unlock, /jouer\('click', \{ volume: 0 \}\)/, 'the wake-up sound is silent');
        const silent = src.match(/const SILENT_CONTROL_SELECTOR = '([^']+)'/)[1];
        for (const s of ['[data-mu="toggle"]', '[data-mu="mute"]', '.mu-vol', 'input[type="range"]']) assert.ok(silent.includes(s), `${s} stays silent`);
        const clicky = src.match(/const CLICK_SOUND_SELECTOR = '([^']+)'/)[1];
        // The phone's full-screen player and mini bar (mobile.js): play, next, seek and volume make no sound.
        assert.ok(!/npfs|np-phone|mp-mini|npfs__seek/.test(clicky), 'no sound on the phone player controls');
        // KaonaAudio.swift keeps the app's AVAudioSession in .playback for the native engine: Kaolu Player never
        // asks the kit for another one (KaonaSons.session, navigator.audioSession).
        for (const f of fs.readdirSync(path.join('src', 'app')).filter((n) => n.endsWith('.js'))) {
            const text = fs.readFileSync(path.join('src', 'app', f), 'utf8');
            assert.ok(!/KaonaSons\.session\(|audioSession\.type/.test(text), `${f} leaves the audio session to the native engine`);
        }
    });

    await test('kaona-kit: versions compared as semver, 0.2.54-24 format included', () => {
        assert.equal(compareVersions('0.2.54-24', '0.2.54-6'), 1);
        assert.equal(compareVersions('0.2.54-10', '0.2.54-9'), 1);
        assert.equal(compareVersions('0.2.54-9', '0.2.54-10'), -1);
        assert.equal(compareVersions('0.2.54', '0.2.54-24'), 1, 'a release after its pre-releases');
        assert.equal(compareVersions('0.2.55-1', '0.2.54-24'), 1);
        assert.equal(compareVersions('0.2.10', '0.2.9'), 1);
        assert.equal(compareVersions('v0.2.54-24', '0.2.54-24'), 0);
        assert.equal(compareVersions('0.2.54-24', '0.2.54-24'), 0);
        assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.11'), -1);
        assert.equal(compareVersions('1.0.0-alpha', '1.0.0-1'), 1, 'numeric identifiers sort first');
    });

    await test('kaona-kit: release notes cut to 4 short bullets at most', () => {
        const long = 'Digging : les playlists Kaona en tuiles dans la grille de MyDiscover, comme les albums de Spotify, et bien plus encore';
        const n = shortNotes(`## 0.2.55\n- Swipes en une carte\n- ${long}\n* **Barre** du haut alignée\n1. Recherche à gauche de Messages\n- Cinquième point`);
        assert.equal(n.length, 4);
        assert.equal(n[0], 'Swipes en une carte');
        assert.ok(n[1].length <= 90 && n[1].endsWith('…'), n[1]);
        assert.equal(n[2], 'Barre du haut alignée');
        assert.deepEqual(shortNotes(''), []);
        assert.equal(shortNotes('a\nb\nc\nd\ne', { count: 3 }).length, 3);
    });

    await test('kaona-kit: Profil and Sources & comptes strings in the 15 languages', () => {
        const keys = ['kp.profile.title', 'kp.profile.short', 'kp.profile.sub', 'kp.sources.title', 'kp.sources.sub', 'kp.updates.upToDate', 'kp.updates.checkAgain', 'kp.updates.whatsNew'];
        for (const k of keys) {
            assert.ok(kitStrings[k] && kitStrings[k][0] && kitStrings[k][1], `fr/en for ${k}`);
            for (const lang of Object.keys(KIT_LANGS)) assert.ok(KIT_LANGS[lang][k], `${lang} for ${k}`);
        }
        assert.equal(Object.keys(KIT_LANGS).length, 13, '13 more languages beside fr and en');
        assert.equal(kitStrings['kp.sources.title'][0], 'Sources & comptes');
        for (const k of ['kp.updates.upToDate', 'kp.updates.whatsNew']) for (const lang of Object.keys(KIT_LANGS)) assert.ok(KIT_LANGS[lang][k].includes('{v}'), `${lang} ${k} keeps {v}`);
        const all = JSON.stringify([kitStrings, KIT_LANGS]);
        assert.ok(!all.includes(String.fromCodePoint(0x2713)) && !all.includes(String.fromCodePoint(0x26A1)), 'no U+2713 nor U+26A1');
    });

    // Kaona Kit 1.2.0, the « vague 2 » gestures (src/app/kit-gestures.js, hand-over note 27; scripts/bench-kit.mjs runs them).
    await test('kaona-kit 1.2.0: gestures branched where the plan says, sounds and guards as Lucas decided', () => {
        const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');
        const g = read('src', 'app', 'kit-gestures.js');
        // Nothing at rest: no frame loop, no interval.
        assert.ok(!/requestAnimationFrame|setInterval/.test(g.replace(/\/\/[^\n]*/g, '')), 'no rAF nor setInterval');
        // Play / pause and the volume: never a sound.
        assert.match(g, /m\.playPause\(btn, !!playing, \{ sound: false \}\)/);
        assert.ok(!/volume\.create\(\{[\s\S]{0,600}sound:/.test(g), 'the volume has no sound');
        // Only the like and the add (Kaolu Player's own sounds, or `drop`): no sound on the switch, the undo bar, the deletion.
        const code = g.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const sounds = [...code.matchAll(/sound: ([^,}\s]+)/g)].map((m) => m[1]);
        assert.ok(sounds.every((x) => x === 'false' || x === "ownSound('like')" || x === "ownSound('add')"), `sounds: ${sounds.join(',')}`);
        for (const fn of ['m.like(', "m.flyTo(src, dst, { sound: ownSound('add')"]) assert.ok(g.includes(fn), fn);
        for (const no of ['m.toggle.enhance(input, { label', 'k.undoBar({', "m.dissolve(line, once, { mode: 'pop' })"]) {
            const at = g.indexOf(no);
            assert.ok(at !== -1 && !/sound/.test(g.slice(at, g.indexOf(')', at) + 1)), `${no} without sound`);
        }
        // Nothing over a playing video: every motion asks first.
        assert.ok((g.match(/isVideoFullscreen\(\)/g) || []).length >= 6);
        // The player stays untouched: dressed from outside.
        assert.ok(!fs.existsSync(path.join('packages', 'music-player', 'kit-gestures.js')));
        assert.match(g, /new MutationObserver\(put\)/);
        assert.match(g, /range\.dispatchEvent\(new Event\(type, \{ bubbles: true \}\)\)/, 'the volume is a façade over the range');
        // Where they are branched.
        const views = read('src', 'app', 'views.js');
        assert.ok((views.match(/queueGesture\(\)/g) || []).length >= 7, 'views.js: queue adds');
        assert.ok(views.includes('likeGesture(likeBtn, liked);') && views.includes('searchGesture(results, text);'));
        for (const f of ['album-menu.js', 'discover.js', 'library-playlists-ui.js', 'mobile.js', 'share.js']) assert.ok(read('src', 'app', f).includes('queueGesture();'), f);
        const app = read('src', 'app', 'app.js');
        assert.ok(app.includes('if (r.added) playlistGesture(p.id);') && app.includes('enhanceView(view);'));
        assert.ok(read('src', 'app', 'themes.js').includes('accentGesture(e.currentTarget, p.hex') && read('src', 'app', 'themes.js').includes("themeGesture(e.currentTarget, newBackground(id)"));
        assert.ok(read('src', 'app', 'shortcuts-help.js').includes('volumeHud(next);'));
        assert.ok(read('src', 'app', 'library-playlists-ui.js').includes('deletePlaylistGesture({') && read('src', 'app', 'library-playlists-ui.js').includes("askConfirm(t('views.playlist.deleteConfirm'"), 'the confirmation stays');
        assert.ok(read('src', 'app', 'kaona-kit.js').includes('attachBarGestures(bar, player)'));
        // The heart is the accent; the app's own transitions stop under the four guards.
        const css = read('src', 'app', 'kaona-kit.css');
        assert.match(css, /--kaona-like: var\(--kaona-accent\);/);
        for (const guard of ['html.kaona-calm *', 'html.kaona-lite *', 'html[data-perf="low"] *']) assert.ok(css.includes(guard), guard);
        assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n\s+\*, \*::before, \*::after \{ transition: none !important; \}/);
    });

    // Kaona Kit 1.3.0 (hand-over note 35): « Interface sounds » and one switch per sound type, the kit's block.
    await test('kaona-kit 1.3.0: the sounds block, no Hover row on phone or TV, its texts in the 15 languages', async () => {
        const { SOUND_TYPES, shownSoundTypes, soundLabels } = await import('../src/app/sounds-settings.js');
        assert.deepEqual(SOUND_TYPES, ['hover', 'click', 'toggles', 'notify', 'feedback', 'windows']);
        assert.deepEqual(shownSoundTypes({}), SOUND_TYPES, 'a computer with a mouse: the six');
        for (const o of [{ tv: true }, { mobile: true }, { finePointer: false }]) assert.ok(!shownSoundTypes(o).includes('hover'), JSON.stringify(o));
        const labels = soundLabels((k) => k);
        assert.equal(labels.title, 'settings.sounds.title');
        assert.deepEqual(Object.keys(labels.groups), SOUND_TYPES);
        const keys = ['settings.sounds.title', 'settings.sounds.sub', 'settings.sounds.types', ...SOUND_TYPES.map((g) => 'settings.sounds.group.' + g)];
        for (const k of keys) {
            assert.ok(kitStrings[k] && kitStrings[k][0] && kitStrings[k][1], `fr/en for ${k}`);
            for (const lang of Object.keys(KIT_LANGS)) assert.ok(KIT_LANGS[lang][k], `${lang} for ${k}`);
        }
        assert.equal(kitStrings['settings.sounds.title'][1], 'Interface sounds');
        assert.equal(kitStrings['settings.sounds.group.hover'][1], 'Hover (mouse over)');
        assert.equal(kitStrings['settings.sounds.group.windows'][1], 'Windows, drops, capture');
        const views = fs.readFileSync(path.join('src', 'app', 'views.js'), 'utf8');
        assert.ok(views.includes('const soundsRow = () => soundsSettings({ platform });'), 'views.js shows the block');
        // No filter of our own on the types: the kit's jouer filters (playUiSound keeps Lucas's rules only).
        assert.ok(!/kaona:sons:off|couperGroupe|groupeCoupe/.test(fs.readFileSync(path.join('src', 'app', 'kaona-kit.js'), 'utf8')), 'kaona-kit.js has no type filter');
    });

    // The carte's rows branched with 1.3.0 (P2): remove from the queue, Messages.
    await test('kaona-kit 1.3.0: remove from the queue (dissolve), Messages (cascade, bump), without sound', async () => {
        const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r\n/g, '\n');
        const g = read('src', 'app', 'kit-gestures.js');
        assert.match(g, /m\.dissolve\(row, once, \{ mode: 'tiles', tiles: pic \? \[pic\] : undefined \}\)/, 'the row in tiles, no sound');
        assert.match(g, /m\.cascade\(list\.querySelectorAll\('\.kinbox__conv'\)/);
        assert.match(g, /m\.bump\(dot, \{ scale: 1\.3 \}\)/);
        const views = read('src', 'app', 'views.js');
        assert.equal((views.match(/unqueueGesture\(e && e\.currentTarget && e\.currentTarget\.closest\('\.row'\)/g) || []).length, 2, 'both lists of the queue page');
        assert.ok(views.includes('onclick: (e) => { e.stopPropagation(); onclick(e); }'), 'miniBtn passes its event');
        const inbox = read('src', 'app', 'inbox.js');
        assert.ok(inbox.includes('messagesGesture(list);') && inbox.includes('if (grew) unreadGesture(dot, before, count);'));
        // Without a page: the final state only (remove runs at once).
        const { unqueueGesture, messagesGesture, unreadGesture } = await import('../src/app/kit-gestures.js');
        let removed = 0;
        assert.equal(unqueueGesture(null, () => removed++), false);
        assert.equal(removed, 1);
        assert.equal(messagesGesture(null), 0);
        assert.equal(unreadGesture(null, 1, 2), false);
    });

    await test('kaona-kit 1.2.0: the new texts in the 15 languages, no U+2713 in the app', async () => {
        const { searchWords } = await import('../src/app/kit-gestures.js');
        assert.equal(searchWords('kerala artist:bonobo is:liked'), 'kerala');
        assert.equal(searchWords('  four   tet '), 'four tet');
        assert.equal(searchWords('year:2020'), '');
        for (const k of ['kit.volume', 'kit.mute', 'kit.unmute', 'kit.muted', 'kit.volumeAt', 'kit.undo', 'kit.playlistDeleted']) {
            assert.ok(kitStrings[k] && kitStrings[k][0] && kitStrings[k][1], `fr/en for ${k}`);
            for (const lang of Object.keys(KIT_LANGS)) assert.ok(KIT_LANGS[lang][k], `${lang} for ${k}`);
        }
        for (const lang of Object.keys(KIT_LANGS)) {
            assert.ok(KIT_LANGS[lang]['kit.volumeAt'].includes('{pct}'), `${lang} kit.volumeAt keeps {pct}`);
            assert.ok(KIT_LANGS[lang]['kit.playlistDeleted'].includes('{title}'), `${lang} kit.playlistDeleted keeps {title}`);
        }
        const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]);
        const files = [...walk('src'), ...walk('player')].filter((f) => /\.(js|css|html)$/.test(f));
        const ticks = files.filter((f) => /[✓✔✅]/u.test(fs.readFileSync(f, 'utf8')));
        assert.deepEqual(ticks, [], 'no tick character in the app');
    });
}
