// « Musique | Vidéo » (src/app/app-switch.js, src-tauri/src/app_switch.rs):
// Kaona Video as the other mode of one app, an essay on Windows. The button
// shows only where Kaona Video answers, a click goes there once, a failure is
// said, and only a start of the music is told to Kaona Video. The contract
// (docs/PONT-MUSIQUE-VIDEO.md) and the code name the same links and message.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// A DOM small enough for h() (dom.js): elements, classes, attributes, clicks.
function fakeDom() {
    class El {
        constructor(tag) { this.tagName = String(tag).toUpperCase(); this.children = []; this.attrs = new Map(); this.classes = new Set(); this.listeners = new Map(); this.textContent = ''; }
        get className() { return [...this.classes].join(' '); }
        set className(v) { this.classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
        get classList() {
            const c = this.classes;
            return { contains: (k) => c.has(k), toggle: (k, on) => { if (on) c.add(k); else c.delete(k); } };
        }
        setAttribute(k, v) { this.attrs.set(k, String(v)); }
        getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
        addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); }
        click() { for (const fn of this.listeners.get('click') || []) fn({ type: 'click' }); }
        append(...nodes) { this.children.push(...nodes); }
        get text() { return this.textContent + this.children.map((c) => c.text).join(''); }
    }
    return { El, createElement: (tag) => new El(tag), createTextNode: (s) => Object.assign(new El('#text'), { textContent: String(s) }) };
}

// Kaona Video as host-tauri.js gives it: found or not, answering or not.
function fakeHost({ found = false } = {}) {
    const host = {
        found, calls: { go: 0, playing: 0 }, result: null, refuse: false,
        available: async () => host.found,
        go: async () => { host.calls.go++; if (host.refuse) throw new Error('refusé'); },
        playing: async () => { host.calls.playing++; },
        onResult: async (cb) => { host.result = cb; return () => {}; },
    };
    return host;
}

export async function appSwitchTests(test) {
    const { createAppSwitch } = await import('../src/app/app-switch.js');
    const { t } = await import('../src/app/i18n.js');
    const tick = () => new Promise((r) => setTimeout(r, 0));

    async function withDom(fn) {
        const prev = { document: globalThis.document, Node: globalThis.Node };
        const dom = fakeDom();
        globalThis.document = dom;
        globalThis.Node = dom.El;
        try { await fn(dom); } finally { globalThis.document = prev.document; globalThis.Node = prev.Node; }
    }

    await test('Musique | Vidéo: no button without Kaona Video, two segments once it answers its link', () => withDom(async () => {
        assert.equal(createAppSwitch({ platform: {} }).control(), null, 'a Mac, a phone: no Kaona Video to go to');
        const host = fakeHost();
        let drawn = 0;
        const sw = createAppSwitch({ platform: { appSwitch: host }, onChange: () => { drawn++; } });
        await sw.start();
        assert.equal(sw.control(), null);
        assert.equal(drawn, 0);
        host.found = true; // Kaona Video installed since
        assert.equal(await sw.refresh(), true);
        assert.equal(drawn, 1, 'the sidebar is drawn again, once');
        await sw.refresh();
        assert.equal(drawn, 1);
        const el = sw.control();
        assert.ok(el.classList.contains('k-switch'));
        const [music, video] = el.children;
        assert.equal(music.text, t('app.switch.music'));
        assert.equal(video.text, t('app.switch.video'));
        assert.ok(music.classList.contains('is-on') && !video.classList.contains('is-on'), 'this app is the lit segment');
        assert.equal(music.getAttribute('aria-pressed'), 'true');
        music.click();
        assert.equal(host.calls.go, 0, '« Musique » is where we are: nothing to do');
    }));

    await test('Musique | Vidéo: a click goes to Kaona Video once, waits for its answer, and says a failure', () => withDom(async () => {
        const host = fakeHost({ found: true });
        const said = [];
        const sw = createAppSwitch({ platform: { appSwitch: host }, toast: (m) => said.push(m) });
        await sw.start();
        let el = sw.control();
        el.children[1].click();
        el.children[1].click();
        await tick();
        assert.equal(host.calls.go, 1, 'a second click while it opens is not a second window');
        assert.ok(sw.busy && el.classList.contains('is-busy'));
        // The sidebar drawn again meanwhile keeps the wait.
        el = sw.control();
        assert.ok(el.classList.contains('is-busy'));
        host.result('done');
        assert.ok(!sw.busy && !el.classList.contains('is-busy'));
        assert.deepEqual(said, []);
        // Kaona Video never showed (app_switch.rs, 12 s).
        el.children[1].click();
        await tick();
        host.result('failed');
        assert.ok(!sw.busy);
        assert.deepEqual(said, [t('app.switch.failed')]);
        // Refused at once (uninstalled since the button was drawn): said too, and the button goes.
        host.refuse = true;
        host.found = false;
        el.children[1].click();
        await tick();
        await tick();
        assert.equal(said.length, 2);
        assert.ok(!sw.busy);
        assert.equal(sw.control(), null);
    }));

    await test('Musique | Vidéo: only a start of the music is told to Kaona Video (one sound at a time)', async () => {
        const host = fakeHost({ found: true });
        const sw = createAppSwitch({ platform: { appSwitch: host } });
        sw.onPlayer(false);
        assert.equal(host.calls.playing, 0);
        sw.onPlayer(true);
        sw.onPlayer(true); // the next song, a seek: still playing
        assert.equal(host.calls.playing, 1);
        sw.onPlayer(false);
        sw.onPlayer(true); // resumed
        assert.equal(host.calls.playing, 2);
        // No Kaona Video on this platform: nothing is called.
        createAppSwitch({ platform: {} }).onPlayer(true);
        // A phone's host (docs/PONT-MUSIQUE-VIDEO.md §7): only « is it there » and « go »;
        // the system pauses the other sound, and the other app is in front at once.
        let gone = 0;
        const phone = createAppSwitch({ platform: { appSwitch: { available: async () => true, go: async () => { gone++; } } } });
        await phone.start();
        phone.onPlayer(true);
        await phone.go();
        assert.equal(gone, 1);
        assert.ok(phone.available && !phone.busy, 'nothing more to wait for');
    });

    await test('Musique | Vidéo: every language has its words; the code names the same links and message', async () => {
        const keys = ['app.switch.label', 'app.switch.music', 'app.switch.video', 'app.switch.toVideo', 'app.switch.failed'];
        const app = (await import('../src/app/strings/app.js')).default;
        for (const k of keys) assert.ok(Array.isArray(app[k]) && app[k].length === 2 && app[k].every(Boolean), `fr/en ${k}`);
        for (const lang of ['de', 'es', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh']) {
            const words = (await import(`../src/app/strings/${lang}.js`)).default;
            for (const k of keys) assert.ok(typeof words[k] === 'string' && words[k], `${lang} ${k}`);
        }
        const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
        const [rust, links] = [read('src-tauri/src/app_switch.rs'), read('src-tauri/src/open_url.rs')];
        for (const word of ['w!("Kaona.Pont")', 'w!("Kaona.Pont.dev")', '"kaona-video"', 'HWND_BROADCAST', 'const ME: usize = 1', 'const PLAYING: isize = 1', 'const SHOWN: isize = 2']) assert.ok(rust.includes(word), `app_switch.rs has ${word}`);
        assert.ok(links.includes('after_scheme(link).is_some_and(|rest| rest.starts_with("bascule"))'), 'open_url.rs keeps the link from the page');
        // The corner both apps share (Lucas, 12 nov.): « Kaolu Player », the orb at 28 px, the name at 12.5 px.
        const { PLAYER_NAME } = await import('../src/app/app-switch.js');
        assert.equal(PLAYER_NAME, 'Kaolu Player');
        const [page, css] = [read('src/app/app.js'), read('src/theme.css')];
        assert.ok(page.includes(String.raw`h('span', { class: 'brand__dot' }), h('span', { class: 'brand__name' }, PLAYER_NAME.replace(/\s*Player$/, '') + ' ', h('span', { class: 'brand__light' }, 'Player')))`), 'the sidebar says Kaolu Player, « Player » light, a word space after « Kaona » (one run of text)');
        assert.ok(/\.brand \{[^}]*font-size: 12\.5px/.test(css) && /\.brand__dot \{ width: 28px; height: 28px;/.test(css), 'the sizes the contract gives');
    });
    await test('Musique | Vidéo: shown in two places (a phone’s bar, and its drawer behind), both are painted busy', () => withDom(async () => {
        let release = null;
        const sw = createAppSwitch({ platform: { appSwitch: { available: async () => true, go: () => new Promise((r) => { release = r; }) } } });
        await sw.refresh();
        const a = sw.control();
        const b = sw.control();
        assert.ok(a && b && a !== b);
        const going = sw.go();
        assert.ok(a.classList.contains('is-busy') && b.classList.contains('is-busy'), 'both wait');
        release();
        await going;
        assert.ok(!a.classList.contains('is-busy') && !b.classList.contains('is-busy'), 'both done (a phone: at once)');
    }));

    await test('Musique | Vidéo on the iPhone: canOpenURL answers through the page, a missing Kaona Video stays hidden, kaona://bascule is not « Écouter ensemble »', async () => {
        const { iosAppSwitch } = await import('../src/hosts/ios-app-switch.js');
        const win = {};
        const sent = [];
        let there = true;
        const host = iosAppSwitch((m) => { sent.push(m); setTimeout(() => win.__kaonaVideoThere(there), 1); }, { win, wait: 50 });
        assert.equal(await host.available(), true);
        await host.go();
        assert.deepEqual(sent, [{ type: 'app-switch', go: false }, { type: 'app-switch', go: true }]);
        there = false;
        assert.equal(await host.available(), false);
        await assert.rejects(host.go());
        // No answer (an old app without the bridge): not there, in time.
        const mute = iosAppSwitch(() => {}, { win: {}, wait: 20 });
        assert.equal(await mute.available(), false);
        const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
        const apple = 'src-tauri/gen/apple/';
        assert.match(read(apple + 'Sources/kaona-app/WidgetBridge.swift'), /case "app-switch"[\s\S]*kaona-video:\/\/bascule[\s\S]*__kaonaVideoThere/);
        assert.match(read(apple + 'Sources/kaona-app/KaonaAudio.swift'), /url\.host == "bascule"[\s\S]{0,200}return true/);
        assert.match(read(apple + 'kaona-app_iOS/Info.plist'), /LSApplicationQueriesSchemes[\s\S]*?<string>kaona-video<\/string>[\s\S]*?<\/array>/);
        assert.match(read(apple + 'project.yml'), /LSApplicationQueriesSchemes: \[[^\]]*kaona-video/);
        assert.match(read('src/hosts/host-tauri.js'), /info\.os === 'ios' \? \{ appSwitch: iosAppSwitch/);
        // The widget's files in the App Group keep a cover's key, never its address.
        const bridge = read(apple + 'Sources/kaona-app/WidgetBridge.swift');
        assert.match(bridge, /now\["coverKey"\] = cacheCover\([\s\S]{0,300}?now\.removeValue\(forKey: "cover"\)\s*write\(now, to: dir\.appendingPathComponent\("now-playing\.json"\)\)/);
        assert.match(bridge, /it\["coverKey"\] = cacheCover\([^\r\n]*\r?\n\s*it\.removeValue\(forKey: "cover"\)/);
    });
}
