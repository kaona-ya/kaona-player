// Kaolu Player's web half (player/, scripts/build-player.mjs,
// src-tauri/tauri.player.conf.json), without a browser:
//   - the pure parts of the shell (player/shell-lib.js): Home routes, the pill,
//     where each native name goes, Kaona Video's commands as « plugin:video|… »;
//   - player/frame-boot.js run in a fake window: a browser, the iPhone (the
//     parent's bridge), Windows and Android (a bridge of their own that cannot
//     be replaced), and its copy of the command renaming against shell-lib's;
//   - the shell's page: no inline script nor style, the frames as agreed;
//   - what the two databases share (shell-lib.js runSharedSync), run on two
//     made-up stores: the Kaolu Account session, the Jellyfin servers, the theme;
//   - frame-boot.js's history, run with two made-up frames on one history;
//   - who holds the lock screen (createYieldMachine); « Signaler un bug »;
//   - the one sleep timer of both modes (createSleepClock) and what one mode
//     asks the other (createCrossDesk), each with two made-up apps;
//   - Kaona Music's own « Musique | Vidéo » left out inside the player;
//   - the Tauri config: every source both apps allow is allowed;
//   - dist-player/, when it has been built (node scripts/build-player.mjs).
//
//   node scripts/check-player.mjs
//
// playerTests(test) can be handed the runner of scripts/check.mjs.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    MODES, MODE_KEY, LANG_CACHE_KEY, SELFTEST_KEY, MUSIC_NAMES, VIDEO_NAMES, BOTH_NAMES,
    SHELL_LOCALES, SETTINGS_RUBRICS, PROFILE_RETRY_MS,
    shellLocale, shellStrings,
    routeTarget, normalMode, videoCommand, tauriAlias, TAURI_ALIAS_PLATFORMS, TITLEBAR_PLATFORMS, bootTag, phoneSettings,
    isMusicHome, isVideoHome, isHome, isMusicSettings, isVideoSettings, isSettingsRoute, musicSettingsRubric, videoRoute,
    pillVisible, pillLabels, soundtrackOffer,
    normalizeServerUrl, jellyfinServerKey, sameJellyfinUser, tokenMark, musicServerToVideo, videoServerToMusic, musicThemeToVideo,
    runSharedSync, createHeldNative, createYieldMachine, closeFilm, bugReportDetails, screenOf, deviceOf,
    wantsSelfTest, buildWantsSelfTest, isAppObject, withTimeout, plain,
    SLEEP_KEY, SLEEP_CHOICES, SLEEP_LATE_MS, createSleepClock, CROSS_KEY, CROSS_TTL_MS, crossKey, createCrossDesk,
    STALL_TICK_MS, STALL_MIN_MS, createStallWatch, stallLine,
    secureSessionStore, KEYCHAIN_MARK, SESSION_SECRET,
    SUITE_LOCALE_KEY, startLocale, settingsFrame, leavesForVideo, VIDEO_TAB_ROUTES, settingsDrawn, reloadNow,
} from '../player/shell-lib.js';
import { LANGS } from '../src/app/i18n.js';
import { playerUpdateEndpoints } from './local-config.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIDEO_DIR = path.resolve(process.env.KAONA_VIDEO_DIR || path.join(ROOT, 'video'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();

// frame-boot.js in a window of our making. `parent` null: the page is the top one.
function runFrameBoot({ pathname, parent = null, own = undefined, alias = false } = {}) {
    const win = { location: { pathname } };
    win.window = win;
    win.parent = parent || win;
    if (own !== undefined) Object.defineProperty(win, '__TAURI_INTERNALS__', { value: own });
    // The tag build-player.mjs writes where it renamed Tauri's globals (Windows).
    if (alias) win.document = { currentScript: { hasAttribute: (name) => name === 'data-tauri-alias' } };
    vm.runInNewContext(read('player/frame-boot.js'), win, { filename: 'frame-boot.js' });
    return win;
}

// A top page as Tauri leaves it: read-only members on a read-only bridge (tauri/scripts/core.js).
function tauriParent() {
    const calls = [];
    const base = {};
    Object.defineProperty(base, 'invoke', { value: (cmd, args, options) => { calls.push({ cmd, args, options }); return Promise.resolve('answer:' + cmd); } });
    Object.defineProperty(base, 'transformCallback', { value: () => 7 });
    Object.defineProperty(base, 'metadata', { value: { currentWindow: { label: 'main' } } });
    const parent = { kaonaPlayer: {}, somethingElse: 1 };
    Object.defineProperty(parent, '__TAURI_INTERNALS__', { value: base });
    Object.defineProperty(parent, '__TAURI_EVENT_PLUGIN_INTERNALS__', { value: { unregisterListener() {} } });
    Object.defineProperty(parent, 'isTauri', { value: true });
    return { parent, base, calls };
}

// ---------------------------------------------------------------- made-up stores, frames and history
//
// A database as runSharedSync sees it (shell.js's stores, without SQLite): the
// settings by key, the rows of `servers`, and a count of what was written.
function fakeStore({ settings = {}, servers = [] } = {}) {
    const copy = (v) => JSON.parse(JSON.stringify(v));
    const s = { settings: copy(settings), servers: copy(servers), writes: 0, log: [], failRead: false };
    const reading = async (fn) => { if (s.failRead) throw new Error('read failed'); return fn(); };
    const wrote = (line) => { s.writes += 1; s.log.push(line); };
    return Object.assign(s, {
        getSetting: (key) => reading(() => (key in s.settings ? copy(s.settings[key]) : undefined)),
        listServers: () => reading(() => copy(s.servers)),
        setSetting: async (key, value) => { wrote('set ' + key); s.settings[key] = copy(value); },
        delSetting: async (key) => { wrote('del ' + key); delete s.settings[key]; },
        insertServer: async (row) => { wrote('insert ' + row.id); if (!s.servers.some((r) => r.id === row.id)) s.servers.push(copy(row)); },
        updateServer: async (id, fields) => { wrote('update ' + id + ' ' + Object.keys(fields).join('+')); const r = s.servers.find((x) => x.id === id); if (r) Object.assign(r, fields); },
        deleteServer: async (id) => { wrote('delete ' + id); s.servers = s.servers.filter((r) => r.id !== id); },
    });
}

// Both databases and the memo between them. run(ctx) is one run of the sync; settle() runs it once
// more and says that this second run wrote nothing (no ping-pong).
function fakeWorld({ music = {}, video = {} } = {}) {
    const w = { music: fakeStore(music), video: fakeStore(video), memo: null, now: 1000000 };
    w.run = async (ctx = {}) => {
        const before = { m: w.music.writes, v: w.video.writes };
        const res = await runSharedSync({ music: w.music, video: w.video, readMemo: () => w.memo, writeMemo: (m) => { w.memo = JSON.parse(JSON.stringify(m)); }, ctx: { now: w.now, ...ctx } });
        return { ...res, musicWrites: w.music.writes - before.m, videoWrites: w.video.writes - before.v };
    };
    w.settle = async (ctx = {}) => {
        const again = await w.run(ctx);
        assert.equal(again.wrote, 0, 'a second run writes nothing (music: ' + w.music.log.slice(-3).join(' | ') + ' ; video: ' + w.video.log.slice(-3).join(' | ') + ')');
        return again;
    };
    return w;
}

const SESSION = 'kaona:session';
// Example values only (RFC 2606, RFC 5737): no real server's name or address in the tests.
const JF_PUBLIC = 'https://jellyfin.example.com:8920';
const JF_LAN = 'http://192.0.2.22:8096';
const musicServer = (over = {}) => ({ id: 's1', kind: 'jellyfin', name: 'Jellyfin', url: JF_LAN, username: 'lucas', token: 'jf-token-1', salt: 'uid-42', added_at: 1700000000000, ...over });
const videoServer = (over = {}) => ({ id: 'jf_abc', name: 'Jellyfin', kind: 'jellyfin', url: JF_LAN, fallback_url: '', username: 'lucas', token: 'jf-token-v', user_id: 'uid-42', added_at: 1700000000001, ...over });

// The two frames of the player as frame-boot.js finds them: each its own window, location and
// history object, on ONE session history (the specification's « joint session history »). `joint`
// counts what a frame adds to it and, above all, every call of the browser's own back/forward/go:
// those are the calls that would walk through the other frame's entries.
function fakeFrames() {
    const joint = { pushed: [], replaced: 0, nativeMoves: 0 };
    const make = (mode, startHash = '', parent = { kaonaPlayer: {} }) => {
        const heard = [];           // the hashchange listeners, in the order they were added
        let hash = startHash;
        const move = (next, how) => {
            const to = next === '#' ? '' : next;
            const changed = to !== hash;
            hash = to;
            if (how === 'push') joint.pushed.push(mode + ' ' + to); else joint.replaced += 1;
            if (changed) for (const fn of [...heard]) fn({ type: 'hashchange' });
        };
        const hashOf = (url) => { const i = String(url).indexOf('#'); return i < 0 ? '' : String(url).slice(i); };
        const location = {
            pathname: `/${mode}/index.html`,
            search: '',
            get hash() { return hash; },
            set hash(v) { const h = String(v).startsWith('#') ? String(v) : '#' + v; if (h !== hash) move(h, 'push'); },
            replace(url) { move(hashOf(url), 'replace'); },
        };
        const history = Object.create({ get length() { return joint.pushed.length + 1; } });
        history.pushState = (state, title, url) => { hash = hashOf(url); joint.pushed.push(mode + ' ' + hash); };
        history.replaceState = (state, title, url) => { hash = hashOf(url); joint.replaced += 1; };
        history.back = () => { joint.nativeMoves += 1; };
        history.forward = () => { joint.nativeMoves += 1; };
        history.go = () => { joint.nativeMoves += 1; };
        const element = () => ({ style: {}, dataset: {}, appendChild() {}, textContent: '' });
        const win = {
            location,
            history,
            document: { documentElement: element(), head: element(), body: null, readyState: 'complete', createElement: element, getElementById: () => null, querySelectorAll: () => [], addEventListener() {} },
            addEventListener: (type, fn) => { if (type === 'hashchange') heard.push(fn); },
            setTimeout: () => 0,
            parent,    // the shell is there (no Tauri bridge: not needed here)
        };
        win.window = win;
        vm.runInNewContext(read('player/frame-boot.js'), win, { filename: 'frame-boot.js' });
        // The app's own router, after frame-boot: it only hears hashchange.
        const app = { changes: 0 };
        heard.push(() => { app.changes += 1; });
        return { win, location, history: win.history, app, get hash() { return hash; } };
    };
    return { joint, make };
}

// A frame of the player on the Mac (WKWebView): no bridge of its own, the shell's taken (tauriParent),
// a mouse (matchMedia), the tag build-player writes for the Mac (data-kp-titlebar; data-tauri-alias for
// Windows instead), the listeners and elements frame-boot.js uses.
function webkitFrame({ mode = 'music', mac = true, desk = true, alias = false, titlebar = !alias, theater = null } = {}) {
    const t = tauriParent();
    const listeners = {};
    const winListeners = {};
    const el = (tag = 'DIV', attrs = {}, matchList = []) => {
        const node = {
            nodeType: 1, tagName: tag.toUpperCase(), attrs: { ...attrs }, children: [], listeners: {}, dataset: {}, style: {},
            className: '', title: '', innerHTML: '', textContent: '', parentNode: null,
            classList: { set: new Set(), add(...c) { c.forEach((x) => this.set.add(x)); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
            getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
            hasAttribute(n) { return n in this.attrs; },
            setAttribute(n, v) { this.attrs[n] = String(v); },
            removeAttribute(n) { delete this.attrs[n]; },
            matches(sel) { return sel.split(',').some((x) => matchList.includes(x.trim())); },
            closest() { return null; },
            append(...kids) { kids.forEach((k) => { k.parentNode = this; this.children.push(k); }); },
            appendChild(c) { this.append(c); return c; },
            addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); },
            querySelector(sel) { return sel === '.k-winbar__ctl' ? this.children.find((c) => /k-winbar__ctl/.test(c.className)) || null : null; },
        };
        return node;
    };
    const winbar = el('div', {}, ['.k-winbar']);
    const body = el('body');
    const document = {
        documentElement: el('html'), head: el('head'), body, readyState: 'complete',
        currentScript: { hasAttribute: (name) => (alias && name === 'data-tauri-alias') || (titlebar && name === 'data-kp-titlebar') },
        createElement: (tag) => el(tag),
        getElementById: (id) => (id === 'theater' ? theater : null),
        querySelector: (sel) => (sel === '.k-winbar' && mode === 'video' ? winbar : null),
        querySelectorAll: () => [],
        addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    };
    const win = {
        location: { pathname: `/${mode}/index.html`, search: '', hash: '', replace() {} },
        history: { pushState() {}, replaceState() {} },
        document,
        navigator: {
            platform: mac ? 'MacIntel' : 'Linux x86_64',
            userAgent: mac ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15' : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15',
            mediaSession: { handlers: {}, setActionHandler(action, fn) { this.handlers[action] = fn; } },
        },
        matchMedia: () => ({ matches: desk }),
        addEventListener: (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); },
        setTimeout: (fn) => { fn(); return 1; },
        innerWidth: 1280, innerHeight: 820,
        parent: t.parent,
    };
    // A page that watches its nodes (frame-boot.js, section 8): the callbacks kept, to be run by the test.
    const observers = [];
    if (theater) win.MutationObserver = class { constructor(cb) { observers.push(cb); } observe() {} disconnect() {} };
    win.window = win;
    vm.runInNewContext(read('player/frame-boot.js'), win, { filename: 'frame-boot.js' });
    // A press as WebKit gives it: the element under the pointer first, then its ancestors.
    const press = (type, path, { detail = 1, x = 10, y = 4, button = 0 } = {}) => {
        const ev = { type, button, detail, clientX: x, clientY: y, prevented: false, stopped: false, composedPath: () => path, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; }, stopPropagation() { this.stopped = true; } };
        for (const fn of listeners[type] || []) fn(ev);
        return ev;
    };
    return { win, calls: t.calls, listeners, winListeners, press, el, winbar, body, shell: t.parent.kaonaPlayer, session: win.navigator.mediaSession, observers };
}

export async function playerTests(test) {
    await test('Kaolu Player: Kaona Video’s own commands go to the plugin « video », a plugin’s are left alone', () => {
        assert.equal(videoCommand('platform_info'), 'plugin:video|platform_info');
        assert.equal(videoCommand('save_text_file'), 'plugin:video|save_text_file');
        assert.equal(videoCommand('plugin:sql|load'), 'plugin:sql|load');
        assert.equal(videoCommand('plugin:event|listen'), 'plugin:event|listen');
        assert.equal(videoCommand('plugin:video|platform_info'), 'plugin:video|platform_info', 'never twice');
        assert.equal(videoCommand(undefined), undefined);
        assert.equal(videoCommand(42), 42);
    });

    await test('Kaolu Player: frame-boot.js renames as shell-lib.js does (two copies, one rule)', () => {
        const text = read('player/frame-boot.js');
        const cut = /\/\/ <video-command>[^\n]*\n([\s\S]*?)\/\/ <\/video-command>/.exec(text);
        assert.ok(cut, 'the copy is between its two marks');
        assert.equal(squash(cut[1]), squash(videoCommand.toString()), 'same lines');
        const copy = new Function(cut[1] + '\nreturn videoCommand;')();
        for (const cmd of ['platform_info', 'update_check', 'plugin:sql|select', 'plugin:', '', 'Plugin:x', null, undefined, 3, {}]) {
            assert.deepEqual(copy(cmd), videoCommand(cmd), `same answer for ${JSON.stringify(cmd)}`);
        }
        assert.ok(!/^\s*(import|export)\b/m.test(text), 'a classic script: no import, no export');
    });

    await test('Kaolu Player: a frame in a browser, or the page on its own, is left as it is', () => {
        const alone = runFrameBoot({ pathname: '/music/index.html' });
        assert.deepEqual({ ...alone.__kaonaFrameBoot }, { mode: 'music', tauri: false });
        assert.ok(!('__TAURI_INTERNALS__' in alone));
        const framed = runFrameBoot({ pathname: '/video/index.html', parent: { kaonaPlayer: {} } });
        assert.deepEqual({ ...framed.__kaonaFrameBoot }, { mode: 'video', tauri: false });
        assert.ok(!('__TAURI_INTERNALS__' in framed), 'the app takes its web host');
        // Kaona Music as its own Tauri app (the top page): its bridge is not touched.
        const own = { invoke() {} };
        const top = runFrameBoot({ pathname: '/index.html', own });
        assert.equal(top.__TAURI_INTERNALS__, own);
        assert.equal(top.__kaonaFrameBoot.tauri, false);
        // Shown inside a page from elsewhere: the parent cannot be read, and that is no error.
        const foreign = {};
        Object.defineProperty(foreign, '__TAURI_INTERNALS__', { get() { throw new Error('SecurityError'); } });
        const shown = runFrameBoot({ pathname: '/music/index.html', parent: foreign });
        assert.deepEqual({ ...shown.__kaonaFrameBoot }, { mode: 'music', tauri: false });
    });

    await test('Kaolu Player: on the iPhone a frame takes its parent’s bridge; the video frame’s commands are renamed', async () => {
        const m = tauriParent();
        const music = runFrameBoot({ pathname: '/music/index.html', parent: m.parent });
        assert.deepEqual({ ...music.__kaonaFrameBoot }, { mode: 'music', tauri: true });
        assert.equal(Object.getPrototypeOf(music.__TAURI_INTERNALS__), m.base, 'the parent’s bridge behind the frame’s');
        assert.equal(music.__TAURI_INTERNALS__.metadata, m.base.metadata);
        assert.equal(await music.__TAURI_INTERNALS__.invoke('platform_info', { a: 1 }, 'opt'), 'answer:platform_info');
        assert.deepEqual(m.calls, [{ cmd: 'platform_info', args: { a: 1 }, options: 'opt' }], 'Kaona Music’s commands as they are');
        assert.equal(music.__TAURI_EVENT_PLUGIN_INTERNALS__, m.parent.__TAURI_EVENT_PLUGIN_INTERNALS__);
        assert.equal(music.isTauri, true);
        assert.ok(!('kaonaPlayer' in music) && !('somethingElse' in music), 'only Tauri’s names are copied');
        assert.ok(Object.getOwnPropertyDescriptor(music, '__TAURI_INTERNALS__').configurable);

        const v = tauriParent();
        const video = runFrameBoot({ pathname: '/video/index.html', parent: v.parent });
        assert.deepEqual({ ...video.__kaonaFrameBoot }, { mode: 'video', tauri: true });
        assert.equal(await video.__TAURI_INTERNALS__.invoke('platform_info'), 'answer:plugin:video|platform_info');
        await video.__TAURI_INTERNALS__.invoke('plugin:sql|load', { db: 'sqlite:kaona-video.db' });
        await video.__TAURI_INTERNALS__.invoke('update_check', undefined, { headers: {} });
        assert.deepEqual(v.calls, [
            { cmd: 'plugin:video|platform_info', args: undefined, options: undefined },
            { cmd: 'plugin:sql|load', args: { db: 'sqlite:kaona-video.db' }, options: undefined },
            { cmd: 'plugin:video|update_check', args: undefined, options: { headers: {} } },
        ]);
        assert.equal(video.__TAURI_INTERNALS__.transformCallback, v.base.transformCallback, 'callbacks stay the parent’s');
        assert.ok(!Object.prototype.hasOwnProperty.call(v.base, '__kaona'), 'the parent’s bridge is not written to');
        assert.equal(v.base.invoke('x') instanceof Promise, true);
    });

    await test('Kaolu Player: Windows and Android, a frame’s own bridge cannot be replaced, and frame-boot says so', () => {
        const m = tauriParent();
        const own = { plugins: {} };
        const win = runFrameBoot({ pathname: '/music/index.html', parent: m.parent, own });
        assert.equal(win.__TAURI_INTERNALS__, own, 'Tauri’s own, still there');
        assert.equal(win.__kaonaFrameBoot.tauri, false);
        assert.match(win.__kaonaFrameBoot.error, /own __TAURI_INTERNALS__, not replaceable/);
        assert.ok(!('__TAURI_EVENT_PLUGIN_INTERNALS__' in win), 'nothing half done');
    });

    await test('Kaolu Player: a frame that starts before the shell’s module still knows it is in the player', () => {
        assert.match(read('player/index.html'), /<html\b[^>]*\bdata-kaona-player\b/, 'the shell’s page says what it is');
        // The shell as its first frame finds it on Windows: the page is there, kaonaPlayer is not yet.
        const early = { document: { documentElement: { hasAttribute: (name) => name === 'data-kaona-player' } } };
        assert.equal(fakeFrames().make('music', '', early).win.document.documentElement.dataset.inPlayer, '1');
        // A page of the app shown in someone else's frame: not the player.
        const other = { document: { documentElement: { hasAttribute: () => false } } };
        assert.equal(fakeFrames().make('music', '', other).win.document.documentElement.dataset.inPlayer, undefined);
        // The frame says when its page starts: the shell reads no frame before that (shell.js, frameWindow).
        const heard = [];
        const shell = { kaonaPlayer: { frameStarted: (m) => heard.push(m) } };
        fakeFrames().make('video', '', shell);
        assert.deepEqual(heard, ['video']);
        assert.deepEqual({ ...shell.__kaonaFrameStarted }, { video: true });
        assert.deepEqual({ ...early.__kaonaFrameStarted }, { music: true }, 'kept for a shell whose module has not run yet');
        assert.equal(other.__kaonaFrameStarted, undefined, 'nothing is written on someone else’s page');
        assert.match(read('player/shell.js'), /frames\[m\] && frameStarted\[m\] && frames\[m\]\.contentWindow/, 'the one place that reads a frame’s window waits for it');
        assert.equal(read('player/shell.js').split('contentWindow').length, 2, 'and it is the only one');
        // A computer: the pill leaves the window buttons alone (both apps draw them at the top right).
        const css = read('player/shell.css');
        assert.match(css, /@media \(hover: hover\) and \(pointer: fine\) \{[\s\S]*?\n {4}\.p-switch \{[^}]*left: 50%/, 'in the middle of the title bar by default');
        // Over a bar at the top (Kaona Video, Music's layouts a and b): on its line, left of its round buttons (shell.js, dockPill).
        // No blur under the pill on Music's bar: Chromium drew its lower edge again when the page beside it changed.
        assert.match(css, /html\[data-mode='music'\]\[data-pill-docked\] \.p-switch \{[^}]*[^-]backdrop-filter: none/);
        assert.match(css, /html\[data-pill-docked\] \.p-switch \{[^}]*top: var\(--p-pill-top[^}]*left: var\(--p-pill-left/);
        assert.match(read('player/shell.js'), /function dockPill\(\)/);
    });

    await test('net_guard: Kaona Video’s copy is Kaona Music’s, as it is', () => {
        assert.equal(read('video/src-tauri/src/net_guard.rs').replace(/\r\n/g, '\n'), read('src-tauri/src/net_guard.rs').replace(/\r\n/g, '\n'));
    });

    // libmpv: only the LGPL build, with its licence and the address of its sources (12 Dec. 2026).
    await test('libmpv: the LGPL build only, with its licence and its sources', async () => {
        const setupMpv = read('video/scripts/setup-mpv.mjs');
        assert.ok(!/startsWith\(`mpv-dev-\$\{arch\}/.test(setupMpv), 'setup-mpv never takes the GPL build of mpv');
        assert.match(setupMpv, /asset: 'mpv-dev-lgpl-x86_64-2[^']+'/, 'setup-mpv takes the LGPL build');
        assert.match(setupMpv, /asset: 'mpv-dev-lgpl-aarch64-2[^']+'/, 'setup-mpv takes the LGPL build on ARM');
        // One version, one SHA-256 per archive (two Windows, one Mac): never « the latest ».
        assert.equal((setupMpv.match(/sha256: '[0-9a-f]{64}'/g) || []).length, 3, 'each archive has its SHA-256');
        assert.ok(!/releases\/latest/.test(setupMpv), 'setup-mpv takes no « latest » release');
        assert.match(setupMpv, /libmpvLicenceOf\(targetDll\)/, 'setup-mpv checks the DLL it installs');
        assert.match(read('scripts/release-player.mjs'), /\['libmpv-LICENSE\.txt', 'libmpv-SOURCE\.txt', 'libmpv-FFmpeg-LGPL-3\.0\.txt', 'libmpv-FFmpeg-GPL-3\.0\.txt'\]/, 'libmpv’s notices checked before a release');
        assert.ok(read('scripts/vendor-video.mjs').includes("'libmpv-LICENSE.txt', 'libmpv-SOURCE.txt', 'libmpv-FFmpeg-LGPL-3.0.txt', 'libmpv-FFmpeg-GPL-3.0.txt'"), 'libmpv’s notices vendored with the DLL');
        assert.ok(fs.existsSync(path.join(ROOT, 'THIRD-PARTY-NOTICES.md')), 'THIRD-PARTY-NOTICES.md');
        {
            const lic = await import(pathToFileURL(path.join(ROOT, 'video/scripts/libmpv-licence.mjs')).href);
            const dir = fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'kp-libmpv-'));
            fs.writeFileSync(path.join(dir, 'lgpl.dll'), 'x -Dgpl=false x');
            fs.writeFileSync(path.join(dir, 'gpl.dll'), 'x -Dgpl=true x');
            fs.writeFileSync(path.join(dir, 'none.dll'), 'x');
            assert.equal(lic.libmpvLicenceOf(path.join(dir, 'lgpl.dll')), 'lgpl');
            assert.equal(lic.libmpvLicenceOf(path.join(dir, 'gpl.dll')), 'gpl');
            assert.equal(lic.libmpvLicenceOf(path.join(dir, 'none.dll')), 'unknown');
            assert.equal(lic.mpvCommitOf('mpv-dev-lgpl-x86_64-20261210-git-afd386480c.7z'), 'afd386480c');
            lic.writeLibmpvNotices(dir, { asset: 'mpv-dev-lgpl-x86_64-20261210-git-afd386480c.7z' });
            assert.match(fs.readFileSync(path.join(dir, 'libmpv-LICENSE.txt'), 'utf8'), /LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1/);
            assert.match(fs.readFileSync(path.join(dir, 'libmpv-SOURCE.txt'), 'utf8'), /mpv-player\/mpv\/commit\/afd386480c/);
            // FFmpeg, linked in the DLL under the LGPL v3: its text and the GPL v3 it completes.
            assert.match(fs.readFileSync(path.join(dir, 'libmpv-FFmpeg-LGPL-3.0.txt'), 'utf8'), /LESSER GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
            assert.match(fs.readFileSync(path.join(dir, 'libmpv-FFmpeg-GPL-3.0.txt'), 'utf8'), /^\s*GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/);
            assert.deepEqual(lic.LIBMPV_NOTICES, ['libmpv-LICENSE.txt', 'libmpv-SOURCE.txt', 'libmpv-FFmpeg-LGPL-3.0.txt', 'libmpv-FFmpeg-GPL-3.0.txt']);
            // A folder set up before: the FFmpeg texts added, libmpv-SOURCE.txt keeps its archive and gains FFmpeg's lines.
            fs.rmSync(path.join(dir, 'libmpv-FFmpeg-LGPL-3.0.txt'));
            fs.rmSync(path.join(dir, 'libmpv-FFmpeg-GPL-3.0.txt'));
            fs.writeFileSync(path.join(dir, 'libmpv-SOURCE.txt'), 'libmpv-2.dll : mpv\nArchive : mpv-dev-lgpl-x86_64-20261210-git-afd386480c.7z\n');
            assert.deepEqual(lic.completeLibmpvNotices(dir).sort(), ['libmpv-FFmpeg-GPL-3.0.txt', 'libmpv-FFmpeg-LGPL-3.0.txt', 'libmpv-SOURCE.txt']);
            const kept = fs.readFileSync(path.join(dir, 'libmpv-SOURCE.txt'), 'utf8');
            assert.match(kept, /Archive : mpv-dev-lgpl-x86_64-20261210-git-afd386480c\.7z/, 'the archive noted before is kept');
            assert.match(kept, /FFmpeg/);
            assert.ok(fs.existsSync(path.join(dir, 'libmpv-FFmpeg-LGPL-3.0.txt')) && fs.existsSync(path.join(dir, 'libmpv-FFmpeg-GPL-3.0.txt')));
            assert.deepEqual(lic.completeLibmpvNotices(dir), [], 'nothing more the second time');
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    // The Mac's libmpv and the libraries copied with it: a library that is not cleared
    // stops setup-mpv and the macOS release, as on Windows.
    await test('libmpv on the Mac: setup and release stop on a library that is not cleared', async () => {
        const lic = await import(pathToFileURL(path.join(ROOT, 'video/scripts/libmpv-licence.mjs')).href);
        const make = (files) => {
            const dir = fs.mkdtempSync(path.join(process.env.TEMP || process.env.TMPDIR || '/tmp', 'kp-maclibs-'));
            for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
            return dir;
        };
        const ffLgpl = 'x --prefix=/opt --enable-version3 --enable-shared x LGPL version 3 or later x';
        const good = make({ 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavcodec.61.dylib': ffLgpl, 'libass.9.dylib': 'x', 'libfribidi.0.dylib': 'x', 'notes.txt': 'x' });
        const ok = lic.checkMacLibraries(good);
        assert.equal(ok.ok, true, lic.describeMacCheck(ok));
        assert.equal(ok.libraries.find((l) => l.name === 'libavcodec.61.dylib').licence, 'LGPL-3.0+');
        const cases = {
            'GPL libmpv': { 'libmpv.2.dylib': 'x -Dgpl=true x' },
            'libmpv without its build options': { 'libmpv.2.dylib': 'x' },
            'FFmpeg --enable-gpl': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavcodec.61.dylib': 'x --prefix=/opt --enable-gpl x' },
            'FFmpeg saying GPL': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavcodec.61.dylib': 'x GPL version 3 or later x' },
            'FFmpeg --enable-nonfree': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavformat.61.dylib': 'x --prefix=/opt --enable-nonfree x' },
            'FFmpeg nonfree': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavformat.61.dylib': 'x nonfree and unredistributable x' },
            'FFmpeg without its licence': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavutil.59.dylib': 'x' },
            'FFmpeg with another library’s configure line only': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libavcodec.61.dylib': 'x --prefix=/x --disable-examples --enable-vp9-highbitdepth x' },
            'a GPL-only library': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libdvdnav.4.dylib': 'x' },
            'an unknown library': { 'libmpv.2.dylib': 'x -Dgpl=false x', 'libsomething.1.dylib': 'x' },
            'no libmpv': { 'libass.9.dylib': 'x' },
        };
        for (const [what, files] of Object.entries(cases)) {
            const dir = make(files);
            assert.equal(lic.checkMacLibraries(dir).ok, false, what);
            fs.rmSync(dir, { recursive: true, force: true });
        }
        fs.rmSync(good, { recursive: true, force: true });
        const setupMpv = read('video/scripts/setup-mpv.mjs');
        assert.ok(!/console\.warn\(`\[setup:mpv\] ATTENTION/.test(setupMpv), 'no warning only: the setup fails');
        assert.match(setupMpv, /checkMacLibraries\(libDir\)/, 'setup-mpv checks the Mac libraries, the ones already there included');
        assert.match(read('scripts/release-player-macos-build.mjs'), /checkMacLibraries\(libFrom\)/, 'the macOS release checks what it copies');
    });

    await test('Kaolu Player: once MyDiscover’s page is in the main window, a film, the media controls and the window’s place still find that window', () => {
        // Tauri's get_webview_window gives nothing for a window that holds a second webview (embed.rs).
        const src = path.join(ROOT, 'src-tauri/src');
        // lib.rs: Linux at start, before any second webview, and it needs the page; essai.rs: the Mac's trial build only.
        const atStart = { 'lib.rs': 1, 'essai.rs': 2 };
        for (const file of fs.readdirSync(src).filter((f) => f.endsWith('.rs'))) {
            const found = (read(`src-tauri/src/${file}`).match(/get_webview_window\("main"\)/g) || []).length;
            assert.equal(found, atStart[file] || 0, `${file}: get_window("main"), the window itself`);
        }
        assert.ok(!/get_webview_window\(&?label\)/.test(read('src-tauri/src/window_places.rs')), 'window_places.rs: a window by its name');
        // The film engine is Kaona Video's file, adapted by vendor-video.mjs, which stops if the line has moved.
        assert.match(read('scripts/vendor-video.mjs'), /mpv = mpv\.replace\(mainWindow, '\.get_window\("main"\)'\)/, 'mpv.rs, as Kaolu Player compiles it');
        // What Rust refuses is a sentence, not an Error: said as it is.
        assert.match(read('video/src/app/app.js'), /n’a pas pu lire ce fichier : \{e\}', \{ e: \(err && err\.message\) \|\| String\(err\) \}/, 'the reason of a refused film');
    });

    await test('Kaolu Player on Windows: Kaona Video’s own player serves the same commands, and a film of mpv’s keeps to the one-sound rule', () => {
        const rust = read('src-tauri/src/video.rs');
        const lists = [...rust.matchAll(/generate_handler!\[\s*#!\[plugin\(video\)\]([\s\S]*?)\]\)/g)].map((m) => m[1].split(',').map((x) => x.trim().split('::').pop()).filter(Boolean).sort());
        assert.equal(lists.length, 2, 'one handler for a computer (Windows, the Mac), one for a phone');
        assert.deepEqual(lists[0], lists[1], 'the same names on both: the page asks the same things');
        // Each one also in build.rs (the plugin's ACL): a command missing there is « not allowed » (the Atelier, 24 Nov.).
        const acl = read('src-tauri/build.rs');
        for (const name of lists[0]) assert.ok(acl.includes(`"${name}"`), `${name}: in build.rs's VIDEO_COMMANDS`);
        for (const name of ['local_tools_status', 'atelier_identify', 'atelier_merge', 'atelier_cancel']) assert.ok(lists[0].includes(name), `the Atelier: ${name}`);
        // The Video mode's « Rechercher une mise à jour » asks Kaolu Player's own updater, on a computer and on Android;
        // only an iPhone answers « nothing ».
        assert.match(rust, /#\[cfg\(any\(desktop, target_os = "android"\)\)\]\s*#\[tauri::command\]\s*async fn update_check\([^)]*\)[^{]*\{\s*crate::update::update_check\(app\)\.await/, 'video update_check → Kaolu Player’s updater');
        assert.match(rust, /#\[cfg\(target_os = "ios"\)\]\s*#\[tauri::command\]\s*fn update_check\(\)/, 'nothing on an iPhone');
        assert.match(rust, /#\[cfg\(any\(desktop, target_os = "android"\)\)\]\s*#\[tauri::command\]\s*async fn update_install\([^)]*\)[^{]*\{\s*crate::update::update_install\(app\)\.await/, 'video update_install → Kaolu Player’s updater');
        assert.match(rust, /#\[cfg\(target_os = "ios"\)\]\s*#\[tauri::command\]\s*fn update_install\(\)/, 'nothing on an iPhone');
        // Both pages can ask for the install: one runs, the other ends with it; a download that goes quiet stops (tested in update.rs).
        const upd = read('src-tauri/src/update.rs').split('#[cfg(test)]')[0];
        assert.match(upd, /pub async fn update_install<[\s\S]*?one_at_a_time\(work, /, 'update_install shares the install that runs');
        for (const step of ['updater.check()', 'download']) assert.ok(upd.includes(`unless_quiet(QUIET, &last, ${step})`), `${step}: stopped when nothing comes`);
        assert.ok(!upd.includes('download_and_install') && /const QUIET: Duration = Duration::from_secs\(60\);/.test(upd), 'no limit on the install itself');
        // A release carries the Atelier's tools (release-player.mjs stops without them).
        assert.match(read('scripts/release-player.mjs'), /\['mediainfo\.exe', 'mkvmerge\.exe', 'mediainfo-LICENSE\.txt', 'mkvtoolnix-COPYING\.txt'\]/, 'the Atelier’s tools checked before a release');
        // Off a computer (a phone): the phone's answers; on Windows, the Mac and Linux Kaona Video's own code.
        for (const name of ['mpv_play', 'mpv_get_state', 'lgtv_request', 'move_windows_off_screen']) assert.ok(new RegExp('#\\[cfg\\(not\\(any\\(windows, target_os = "macos", target_os = "linux"\\)\\)\\)\\]\\s*#\\[tauri::command\\]\\s*(async )?fn ' + name + '\\(').test(rust), `${name}: a phone’s answer, off a computer only`);
        assert.match(rust, /#\[cfg\(target_os = "linux"\)\]\s*#\[path = "linux_render\.rs"\]\s*pub\(crate\) mod linux_render;/, 'Linux: mpv draws under the page (linux_render.rs)');
        assert.match(read('scripts/vendor-video.mjs'), /function linuxMpv\(/, 'Linux: mpv.rs vendored with its render API');
        const lib = read('src-tauri/src/lib.rs');
        assert.ok(lib.includes('video::pause_film(') && lib.includes('video::shutdown(_app)'), 'a hidden window pauses the film; mpv goes before the app');
        const vendor = read('scripts/vendor-video.mjs');
        for (const name of ['mpv.rs', 'screen_sync.rs', 'winmove.rs', 'lgtv.rs', 'libmpv-2.dll']) assert.ok(vendor.includes(name), `vendored: ${name}`);
        // The television's watcher is Kaolu Player's since 13 Nov. (Lucas): its own « Run » value,
        // Kaona Video's configuration and lock (one watcher at a time), never from a test build.
        assert.match(vendor, /files\.set\('veille\.rs', veille\.replace\(run, 'pub const RUN_VALUE: &str = "Kaolu Player \(veille de la TV\)";'\)\)/, 'the watcher, under a « Run » value of Kaolu Player’s');
        const videoRs = read('src-tauri/src/video.rs');
        assert.match(videoRs, /const PLAYER_ID: &str = "fr\.lucasmoreau\.kaonaplayer";/);
        assert.match(videoRs, /fn lg_watch_configure\(app: tauri::AppHandle,[^)]*\)[^{]*\{\s*if app\.config\(\)\.identifier != PLAYER_ID \{\s*return Ok\(\(\)\);/, 'only the installed Kaolu Player writes the watcher’s settings');
        assert.match(videoRs, /pub fn take_over_watcher\(app: &tauri::AppHandle\) \{\s*(?:\/\/[^\n]*\n\s*)*if app\.config\(\)\.identifier != PLAYER_ID(?: \|\| crate::packaging::is_msix_packaged\(\))? \{\s*return;/, 'only the installed Kaolu Player takes the watcher over (not the Store package either)');
        assert.match(lib, /if video::watcher_asked\(\) \{\s*video::run_watcher\(\);\s*return;\s*\}/, '--veille-lg: the watcher alone, before Tauri');
        assert.ok(lib.indexOf('video::watcher_asked()') < lib.indexOf('tauri::generate_context!()'), 'the watcher starts before any window');
        assert.ok(lib.includes('video::take_over_watcher(app.handle());'), 'taken over at each start');
        const shell = read('player/shell.js');
        assert.ok(/if \(nativeFilm\(\)\) window\.__TAURI_INTERNALS__\.invoke\('plugin:video\|mpv_set_property', \{ name: 'pause', value: 'yes' \}\)/.test(shell), 'pauseVideo pauses mpv too');
        assert.ok(/if \(nativePaused && !paused\) pauseMusic\(\);/.test(shell), 'a film that plays again stops the music');
        assert.ok(/mode === 'video' && next !== 'video' && videoPlaying\(\)\) pauseVideo\(\);/.test(shell), 'leaving Video pauses its film');
        assert.match(read('player/shell.css'), /html\[data-native-film\] #frame-video \{\s*background: transparent;/);
        const conf = JSON.parse(read('src-tauri/tauri.player.windows.conf.json'));
        assert.equal(conf.app.windows[0].transparent, true, 'mpv draws under the page');
        assert.deepEqual(conf.bundle.resources, { 'lib/*': 'lib/', '../THIRD-PARTY-NOTICES.md': 'THIRD-PARTY-NOTICES.md', '../NOTICE': 'NOTICE', '../licenses/*': 'licenses/' }, 'lib/ beside the exe (mpv.rs), the notices and licence texts installed too');
        for (const f of ['THIRD-PARTY-NOTICES.md', 'NOTICE', 'licenses/LGPL-2.1.txt', 'licenses/LGPL-3.0.txt', 'licenses/GPL-3.0.txt', 'licenses/MPL-2.0.txt', 'licenses/OFL-1.1-Inter.txt']) assert.ok(fs.existsSync(path.join(ROOT, f)), `${f}, installed with the app`);
        // Kaolu Player is the main player (Lucas, 13 Nov.): « Écouter ensemble » links and the audio files
        // open it, under a file type of its own (Kaona Music's, KaonaMusic.Audio, comes back if it goes).
        assert.deepEqual(conf.plugins['deep-link'].desktop.schemes, ['kaoluplayer', 'kaoplayer', 'kaona'], 'kaoluplayer:// and the older two open Kaolu Player');
        assert.deepEqual(conf.plugins.updater.endpoints, ['https://updates.example.com/v1/updates/player/{{target}}/{{arch}}/{{current_version}}?bundle={{bundle_type}}'], 'its own updates, not Kaona Music’s');
        {
            // A release never carries the committed example address: without the local file, every release script stops.
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaona-endpoints-'));
            const put = (name, host) => fs.writeFileSync(path.join(dir, 'src-tauri', name), JSON.stringify({ plugins: { updater: { endpoints: [`https://${host}/v1/updates/player/{{target}}/{{arch}}/{{current_version}}`] } } }));
            try {
                fs.mkdirSync(path.join(dir, 'src-tauri'));
                assert.throws(() => playerUpdateEndpoints(dir), /aucune adresse/);
                put('tauri.player.conf.json', 'updates.example.com');
                assert.throws(() => playerUpdateEndpoints(dir), /celle d’exemple/);
                put('tauri.player.local.conf.json', 'updates.kaona.test');
                assert.equal(playerUpdateEndpoints(dir).length, 1);
                fs.writeFileSync(path.join(dir, 'src-tauri', 'tauri.player.local.conf.json'), JSON.stringify({ plugins: { updater: { endpoints: ['https://updates.kaona.test/v1/updates/music/{{target}}'] } } }));
                assert.throws(() => playerUpdateEndpoints(dir), /ailleurs que sur/);
            } finally { fs.rmSync(dir, { recursive: true, force: true }); }
            for (const f of ['release-player.mjs', 'release-player-linux.mjs', 'release-player-macos-build.mjs']) assert.match(read('scripts/' + f), /playerUpdateEndpoints\(root\); \} catch \(e\) \{ fail\(e\.message\); \}/, f);
        }
        assert.ok(conf.bundle.icon.every((p) => p.startsWith('icons-player/')), 'its own icon');
        const music = JSON.parse(read('src-tauri/tauri.windows.conf.json'));
        assert.equal(conf.bundle.fileAssociations.length, 1);
        assert.equal(conf.bundle.fileAssociations[0].name, 'KaonaPlayer.Audio', 'its own file type, not KaonaMusic.Audio');
        assert.deepEqual(conf.bundle.fileAssociations[0].ext, music.bundle.fileAssociations[0].ext, 'the audio files Kaona Music opens');
        // kaona-os hand-over note 25 §3.10 (27 Nov.): the installer never starts the app on its own. Its own hook
        // (not Kaona Music's, which uninstalls an older « Kaona »): the last page's « Run » box not ticked,
        // nothing started by a silent install even with /R. The app's own update is passive (/P /R), not
        // silent: the app comes back after it.
        assert.equal(conf.bundle.windows.nsis.installerHooks, './windows/player-installer-hooks.nsh', 'its own installer hook, not Kaona Music’s');
        assert.equal(conf.bundle.windows.nsis.displayLanguageSelector, false, 'no language window in the installer (hand-over note 25)');
        const hook = read('src-tauri/windows/player-installer-hooks.nsh');
        const hookCode = hook.split(/\r?\n/).filter((l) => !l.trim().startsWith(';')).join('\n');
        assert.match(hookCode, /^!define MUI_FINISHPAGE_RUN_NOTCHECKED$/m, '« Run Kaolu Player » is not ticked on the last page');
        assert.match(hookCode, /!macro NSIS_HOOK_POSTINSTALL\s+\$\{If\} \$\{Silent\}\s+StrCpy \$CMDLINE ""\s+\$\{EndIf\}\s+!macroend/, 'a silent install never starts the app, even with /R');
        // A copy under a former name of the app: its shortcuts lead to the new program before it is uninstalled, as an
        // update (/UPDATE: the data and the startup entry stay), and nothing else is started.
        assert.match(hookCode, /!macro NSIS_HOOK_PREINSTALL\n\s*!insertmacro KAOLU_TAKE_FORMER "Kao Player" "kao-player"\n\s*!insertmacro KAOLU_TAKE_FORMER "Kaona Player" "kaona-player"\n!macroend/, 'each former name, the latest first');
        const pre = /!macro KAOLU_TAKE_FORMER former program\n([\s\S]*?)\n!macroend/.exec(hookCode)[1];
        assert.match(pre, /ReadRegStr \$R0 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\$\{former\}" "InstallLocation"/);
        assert.match(pre, /\$\{AndIf\} \$R0 != \$INSTDIR\s+\$\{AndIf\} \$\{FileExists\} "\$R0\\uninstall\.exe"/, 'only a former copy, somewhere else');
        assert.deepEqual(hookCode.match(/^\s*(?:Exec|ExecWait|ExecShell|RunAsUser)\b.*$/gm).map((l) => l.trim()), [`ExecWait '"$R0\\uninstall.exe" /S /UPDATE _?=$R0'`], 'its uninstaller alone, as an update');
        assert.ok(pre.lastIndexOf('KAOLU_TAKE_') > 0 && pre.lastIndexOf('KAOLU_TAKE_') < pre.indexOf('ExecWait'), 'the shortcuts first');
        for (const place of ['KAOLU_TAKE_SHORTCUT "$SMPROGRAMS" "${former}" "${program}"', 'KAOLU_TAKE_SHORTCUT "$DESKTOP" "${former}" "${program}"']) assert.ok(pre.includes(place), place);
        // A pin keeps its file's name: one made under the first name may lead to the second's program.
        for (const pin of ['Kao Player', 'Kaona Player']) assert.ok(pre.includes(`\\User Pinned\\TaskBar" "${pin}" "\${program}"`), `pin ${pin}`);
        assert.match(hookCode, /SetPath\} \$0 '\(w "\$INSTDIR\\\$\{MAINBINARYNAME\}\.exe"\)'\s+\$\{IShellLink::SetWorkingDirectory\} \$0 '\(w "\$INSTDIR"\)'/, 'the program and its folder');
        assert.ok(!/RMDir \/r|fr\.lucasmoreau/.test(hookCode), 'no folder emptied, the data never touched');
        // Kaona Music's installer (its own hook, which also uninstalls an older « Kaona »): the same two rules.
        assert.equal(JSON.parse(read('src-tauri/tauri.windows.conf.json')).bundle.windows.nsis.installerHooks, './windows/installer-hooks.nsh');
        const musicHook = read('src-tauri/windows/installer-hooks.nsh').split(/\r?\n/).filter((l) => !l.trim().startsWith(';')).join('\n');
        assert.match(musicHook, /^!define MUI_FINISHPAGE_RUN_NOTCHECKED$/m, 'Kaona Music: « Run » not ticked either');
        assert.match(musicHook, /!macro NSIS_HOOK_POSTINSTALL\s+\$\{If\} \$\{Silent\}\s+StrCpy \$CMDLINE ""\s+\$\{EndIf\}\s+!macroend/, 'Kaona Music: a silent install never starts the app');
        assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).plugins.updater.windows.installMode, 'passive', 'the update is passive (/P /R): a quiet one (/S) would not bring the app back');
        assert.equal(conf.mainBinaryName, 'kaolu-player');
        // hand-over note 25 §3.11: the phone app starts nothing at boot. WorkManager's RECEIVE_BOOT_COMPLETED is taken
        // out of the merged manifest, and the app's own manifest never asks for it.
        const manifest = read('src-tauri/gen/android/app/src/main/AndroidManifest.xml');
        const boot = manifest.match(/<uses-permission[^>]*RECEIVE_BOOT_COMPLETED[^>]*>/g) || [];
        assert.deepEqual(boot, ['<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" tools:node="remove" />'], 'RECEIVE_BOOT_COMPLETED removed from the merged manifest');
        assert.ok(!/<action android:name="android\.intent\.action\.BOOT_COMPLETED"/.test(manifest), 'no receiver of its own at boot');
        // 2 Dec. 2026: the databases and the preferences hold tokens; they stay out of Google's backup.
        assert.match(manifest, /<application\s+android:allowBackup="false"/, 'no Google backup of the app’s data');
        // The video player's state is read by any frame of the page (addJavascriptInterface): the address it
        // names never carries a key or a token, in both copies of the Kotlin (Kaolu Player's and Kaona Video's).
        for (const tree of ['src-tauri/gen/android', 'video/src-tauri/gen/android']) {
            const kt = read(tree + '/app/src/main/java/fr/lucasmoreau/kaona/video/android/KaonaVideoPlayer.kt');
            const names = kt.match(/\.put\("filename", [^\n]*/g) || [];
            assert.ok(names.length >= 2 && names.every((l) => /\.put\("filename", (""|redactUrl\(currentUrl\)\.)/.test(l)), tree + ': filename through redactUrl');
        }
    });

    await test('the app’s name changed, not what the installed copies hang on: identifiers, update channel and key, links, file type; what bears the name is taken over', () => {
        const json = (f) => JSON.parse(read(f));
        const base = json('src-tauri/tauri.player.conf.json');
        assert.equal(base.productName, 'Kaolu Player');
        // The settings, the databases, the keychain and the login item follow the identifier: it never changes.
        assert.equal(base.identifier, 'fr.lucasmoreau.kaonaplayer');
        assert.match(read('src-tauri/gen/android/app/build.gradle.kts'), /applicationId = "fr\.lucasmoreau\.kaona\.player"/);
        const yml = read('src-tauri/gen/apple/project.yml');
        for (const id of ['fr.lucasmoreau.kaonaplayer', 'group.fr.lucasmoreau.kaonaplayer']) assert.ok(yml.includes(id), id);
        assert.match(yml, /CFBundleDisplayName: Kaolu Player/);
        for (const f of ['kaona-app_iOS', 'KaonaShare', 'KaonaWidget']) assert.match(read(`src-tauri/gen/apple/${f}/Info.plist`), /<key>CFBundleDisplayName<\/key>\s*<string>Kaolu Player<\/string>/, f);
        assert.match(read('src-tauri/gen/android/app/src/main/res/values/strings.xml'), /<string name="app_name">Kaolu Player<\/string>/);
        for (const os of ['windows', 'macos', 'linux']) {
            const c = json(`src-tauri/tauri.player.${os}.conf.json`);
            assert.equal(c.app.windows[0].title, 'Kaolu Player', os);
            assert.equal(c.mainBinaryName, 'kaolu-player', os);
            assert.deepEqual(c.plugins['deep-link'].desktop.schemes, ['kaoluplayer', 'kaoplayer', 'kaona'], os);
            assert.deepEqual(c.plugins.updater.endpoints, ['https://updates.example.com/v1/updates/player/{{target}}/{{arch}}/{{current_version}}?bundle={{bundle_type}}'], os);
        }
        assert.match(json('src-tauri/tauri.conf.json').plugins.updater.pubkey, /^dW50cnVzdGVk/);
        // The .deb takes the place of the former packages, and the former programs' names still start the app.
        const deb = json('src-tauri/tauri.player.linux.conf.json').bundle.linux.deb;
        for (const k of ['provides', 'conflicts', 'replaces']) assert.deepEqual(deb[k], ['kao-player', 'kaona-player'], k);
        assert.deepEqual(deb.files, { '/usr/bin/kao-player': 'linux/kaona-player', '/usr/bin/kaona-player': 'linux/kaona-player' });
        const wrapper = fs.readFileSync(path.join(ROOT, 'src-tauri/linux/kaona-player'), 'utf8');
        assert.ok(wrapper.startsWith('#!/bin/sh\n') && !wrapper.includes('\r'), 'a shell script, in LF');
        assert.match(wrapper, /^exec \/usr\/bin\/kaolu-player "\$@"$/m);
        // Started with the session: the entries of the former name, before the watcher looks for its own.
        const lib = read('src-tauri/src/lib.rs');
        assert.ok(lib.indexOf('startup::take_new_name(app.handle());') > 0 && lib.indexOf('startup::take_new_name(app.handle());') < lib.indexOf('video::take_over_watcher(app.handle());'));
        const startup = read('src-tauri/src/startup.rs');
        assert.match(startup, /if app\.config\(\)\.identifier != "fr\.lucasmoreau\.kaonaplayer" \|\| crate::packaging::is_msix_packaged\(\) \{\s*return;/);
        assert.ok(['pair("Kaona Player (veille de la TV)", "Kaolu Player (veille de la TV)")', 'pair("Kao Player (veille de la TV)", "Kaolu Player (veille de la TV)")', 'crate::brand::FORMER'].every((x) => startup.includes(x)) && read('scripts/vendor-video.mjs').includes('"Kaolu Player (veille de la TV)"'), 'the watcher’s entry under one name');
        assert.match(read('src-tauri/src/macos.rs'), /"fr\.lucasmoreau\.kaonaplayer" => Some\("Kaolu Player\.app"\)/);
        // The files of a release: the new name to send, both read.
        const release = read('scripts/release-player.mjs');
        assert.match(release, /const name = `KaoluPlayer_\$\{version\}_/);
        assert.match(release, /\[`\$\{product\}_`, 'KaoluPlayer_', 'Kao Player_', 'KaoPlayer_', 'Kaona Player_', 'KaonaPlayer_'\]/);
    });

    await test('no text of the app still bears a former name of the suite, in the 15 languages', async () => {
        const dirs = ['src/app/strings', 'video/src/app/strings'];
        const left = [];
        // « Kaona Video », the separate app that sends its users here, keeps its name; « Kaonaya » and the
        // folder of the converted films (already on the disks) too.
        const kept = /Kaona Video|Kaona 60 i-s|Kaonay?ia|Kaonaya/g;
        for (const f of [...dirs.flatMap((d) => fs.readdirSync(path.join(ROOT, d)).map((n) => `${d}/${n}`)), 'player/shell-lib.js']) {
            read(f).split(/\r?\n/).forEach((line, i) => {
                if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
                if (/^src\/app\/strings\//.test(f) && /spotify/i.test(line)) return; // these keep « Kaona »: check-brand.mjs
                if (/(?<![A-Za-z.])Kaona(?![A-Z])/.test(line.replace(kept, ''))) left.push(`${f}:${i + 1}`);
                if (/\bKaos\b/.test(line)) left.push(`${f}:${i + 1} (Kaos)`);
            });
        }
        assert.deepEqual(left, []);
    });

    await test('Kaona Video on Android: the Kaona home screen opens from the app, or from Android through its alias', () => {
        const manifest = read('video/src-tauri/gen/android/app/src/main/AndroidManifest.xml');
        const home = manifest.match(/<activity\s+android:name="\.KaonaHome"[^>]*>/)[0];
        assert.match(home, /android:exported="false"/, 'the screen itself is the app’s own');
        const alias = manifest.match(/<activity-alias\s+android:name="\.KaonaHomeLauncher"[^>]*>/)[0];
        assert.match(alias, /android:exported="true"/, 'Android opens it as the home screen');
        for (const tree of ['src-tauri/gen/android', 'video/src-tauri/gen/android']) {
            const kt = read(tree + '/app/src/main/java/fr/lucasmoreau/kaona/video/android/KaonaHome.kt');
            const create = kt.slice(kt.indexOf('override fun onCreate('), kt.indexOf('setContentView('));
            assert.ok(create.length > 100 && !/setAsHome|getBooleanExtra/.test(create), tree + ': what opens the screen never changes the home screen of the box');
        }
    });

    await test('Kaona Video on a box: forgetting the server stops its service and erases what it kept', () => {
        for (const tree of ['src-tauri/gen/android', 'video/src-tauri/gen/android']) {
            const at = tree + '/app/src/main/java/fr/lucasmoreau/kaona/video/android/';
            assert.match(read(at + 'KaonaVideoPlayer.kt'), /fun forgetRemote\(\) \{[^}]*KaonaRemoteService\.forget\(/, tree);
            const service = read(at + 'KaonaRemoteService.kt');
            const forget = service.slice(service.indexOf('fun forget('), service.indexOf('fun start('));
            for (const part of ['.clear().commit()', 'stopService(', 'KaonaHome.HOME_FILE', 'KaonaDream.SCREENSAVER_FILE']) assert.ok(forget.includes(part), `${tree}: ${part}`);
        }
    });

    await test('Update of the app on a box: from the checked address only, and judged by ApkRules', () => {
        const at = 'app/src/main/java/fr/lucasmoreau/kaona/';
        for (const tree of ['src-tauri/gen/android/', 'video/src-tauri/gen/android/']) {
            const kt = read(tree + at + 'video/android/KaonaVideoPlayer.kt');
            const from = kt.indexOf('fun downloadAndInstallUpdate(');
            const update = kt.slice(from, kt.indexOf('fun getSetupJson(', from));
            assert.ok(update.indexOf('instanceFollowRedirects = false') > 0 && update.indexOf('instanceFollowRedirects = false') < update.indexOf('conn.responseCode'), tree + ': no redirect followed');
            assert.equal((kt.match(/ApkCheck\.refusal\(act, apk\)/g) || []).length, 2, tree + ': at the download and at the resumed install');
            const asked = update.indexOf('if (!UpdateAddress.accepts(url, UPDATE_PREFIXES)) return done(');
            assert.ok(asked > 0 && asked < update.indexOf('openConnection()'), tree + ': the address judged before anything is downloaded');
            // The address asked and the one the files are at: both reach the app (UpdateAddressTest.kt tries the rule).
            assert.match(read(tree + 'app/build.gradle.kts'), /listOf\("KAONA_API", "KAONA_UPDATE_FILES_URL"\)[\s\S]*?buildConfigField\("String", "KAONA_UPDATE_PREFIXES", /, tree);
        }
        for (const f of ['src/main/java/fr/lucasmoreau/kaona/video/android/UpdateAddress.kt', 'src/test/java/fr/lucasmoreau/kaona/video/android/UpdateAddressTest.kt']) {
            assert.equal(read('video/src-tauri/gen/android/app/' + f), read('src-tauri/gen/android/app/' + f), f + ': one text in both projects');
        }
        // Kaona Video's copy judges as Kaolu Player's: only the package, the app's name and the comment differ.
        const rules = (file) => read(file).replace(/\r/g, '').replace(/^package .*$/m, '').replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/Kaona Vidéo|Kaolu Player/g, 'Kaona');
        for (const name of ['ApkRules.kt', 'ApkCheck.kt']) {
            assert.equal(rules('video/src-tauri/gen/android/' + at + 'video/android/' + name), rules('src-tauri/gen/android/' + at + 'player/' + name), name);
        }
    });

    await test('Kaona Video on Android: the orders that set the device come by the app’s own channel', () => {
        const at = '/app/src/main/java/fr/lucasmoreau/kaona/video/android/';
        const orders = [
            'setRemoteConfig', 'forgetRemote', 'tapAt', 'downloadAndInstallUpdate',
            // The box's own settings: its home screen, the computer's tile, the interface's rate, the picture.
            'setHomeMode', 'setHomeReplace', 'setPcTile', 'openAccessibilitySettings', 'setUiRefresh', 'setPictureOverlay', 'setTvPicture',
            // Kaona Home: opened, and the lists it and the screensaver show.
            'openKaonaHome', 'setHomeItems', 'setScreensaverItems',
        ];
        for (const tree of ['src-tauri/gen/android', 'video/src-tauri/gen/android']) {
            const kt = read(tree + at + 'KaonaVideoPlayer.kt').replace(/\r/g, '');
            const exposed = [...kt.matchAll(/^\s*@JavascriptInterface\b[\s\S]*?\bfun (\w+)\(/gm)].map((m) => m[1]);
            assert.ok(exposed.length > 30 && exposed.length === (kt.match(/^\s*@JavascriptInterface\b/gm) || []).length, tree + ': every @JavascriptInterface function read');
            for (const name of orders) {
                assert.ok(!exposed.includes(name), `${tree}: ${name} not on window.KaonaAndroidVideo`);
                assert.ok(kt.includes(`"${name}" -> bridge.${name}(`), `${tree}: ${name} through AppOrders`);
            }
            // What the channel is given is read by its type: a text, a yes or no, a whole number.
            for (const typed of ['bridge.setHomeMode(args.getString(0))', 'bridge.setHomeReplace(args.getBoolean(0))', 'bridge.setPcTile(args.getBoolean(0))', 'bridge.setUiRefresh(args.getString(0))', 'bridge.setPictureOverlay(args.getInt(0), args.getInt(1))', 'bridge.setTvPicture(args.getString(0))', 'bridge.setHomeItems(args.getString(0))', 'bridge.setScreensaverItems(args.getString(0))']) {
                assert.ok(kt.includes(typed), `${tree}: ${typed}`);
            }
            assert.ok(kt.includes('if (mode != "kaona" && mode != "video") return'), tree + ': the home mode is one of the two');
            assert.ok(!/\bsetHomeLauncher\b/.test(kt), tree + ': setHomeLauncher is gone');
            // The two lists are written off the main thread, one after the other; forgetting the box comes after them.
            assert.ok(kt.includes('private val boxFiles = java.util.concurrent.Executors.newSingleThreadExecutor()'), tree + ': one writer');
            assert.ok(kt.includes('writeBoxFile(KaonaHome.HOME_FILE, json)') && kt.includes('writeBoxFile(KaonaDream.SCREENSAVER_FILE, json)'), tree + ': both lists through it');
            assert.equal((kt.match(/\.writeText\(json\)/g) || []).length, 1, tree + ': written in one place');
            // Forgetting the box, by the page or by a change of account: the files go at once, then again after the lists that were waiting.
            const service = read(tree + at + 'KaonaRemoteService.kt').replace(/\r/g, '');
            const forget = service.slice(service.indexOf('fun forget(ctx: Context) {'), service.indexOf('fun start(ctx: Context) {'));
            assert.match(forget, /java\.io\.File\(ctx\.filesDir, name\)\.delete\(\)[\s\S]*KaonaVideoPlayer\.dropBoxFiles\(ctx\.filesDir\)/, tree + ': forget, at once and by the queue');
            assert.equal((kt.match(/\bdropBoxFiles\(/g) || []).length, 1, tree + ': the bridge leaves it to forget');
            assert.match(kt, /fun forgetRemote\(\) \{\s+val ctx = activityRef \?: return\s+KaonaRemoteService\.forget\(ctx\.applicationContext\)\s+\}/, tree + ': forgetRemote');
            // « Reprendre », read by the box itself: written by the same queue, and only for the server and account it was read from.
            const resume = read(tree + at + 'HomeResume.kt').replace(/\r/g, '');
            const queued = resume.slice(resume.indexOf('KaonaVideoPlayer.onBoxFiles {'));
            assert.ok(resume.includes('KaonaVideoPlayer.onBoxFiles {') && (resume.match(/\.writeText\(/g) || []).length === 1 && queued.includes('file.writeText(obj.toString())'), tree + ': HomeResume writes by the queue');
            assert.match(queued, /^KaonaVideoPlayer\.onBoxFiles \{\s+if \(who\(KaonaRemoteService\.readConfig\(app\)\) != who\(cfg\)\) return@onBoxFiles\s/, tree + ': HomeResume, the same server still');
            assert.ok(resume.includes('listOf("base", "token", "userId", "serverId").map { c.optString(it) }'), tree + ': what names a server and its account');
            const channel = read(tree + at + 'AppOrders.kt');
            assert.ok(channel.includes('setOf("http://tauri.localhost", "https://tauri.localhost")'), tree + ': the app’s pages only');
            assert.match(channel, /addWebMessageListener\(webView, NAME, ORIGINS\)/);
        }
        assert.equal(read('src-tauri/gen/android' + at + 'AppOrders.kt'), read('video/src-tauri/gen/android' + at + 'AppOrders.kt'), 'the same in both apps');
        assert.equal(read('src-tauri/gen/android' + at + 'HomeResume.kt'), read('video/src-tauri/gen/android' + at + 'HomeResume.kt'), 'HomeResume, the same in both apps');
    });

    await test('Kaolu Player on the iPhone: a clearing of the account leaves nothing of it outside the page', () => {
        const app = 'src-tauri/gen/apple/Sources/kaona-app/';
        const body = (text, from, to) => { const i = text.indexOf(from); assert.ok(i >= 0, from); return text.slice(i, text.indexOf(to, i)); };
        const order = body(read(app + 'KaonaAudio.swift'), 'case "account-clear":', 'return');
        for (const call of ['KaonaDownloads.shared.clear()', 'KaonaNotifications.shared.forget()', 'kaonaWidgetsClear()']) assert.ok(order.includes(call), call);
        const clear = body(read(app + 'WidgetBridge.swift'), 'func kaonaWidgetsClear()', 'private func handle(');
        for (const part of ['"now-playing.json"', '"recent.json"', '"pinned.json"', '"catalog.json"', '"share.json"', '"covers"', 'KaonaActivities.endAll()', 'URLCache.shared.removeAllCachedResponses()', 'kaonaForgetLog()']) assert.ok(clear.includes(part), part);
        assert.match(clear, /ofTypes: \[WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache\]/, 'caches only, never the page’s storage');
        const forgetLog = body(read('src-tauri/gen/apple/Shared/KaonaShared.swift'), 'func kaonaForgetLog()', 'func kaonaReadJSON(');
        assert.ok(forgetLog.includes('"debug.log"') && forgetLog.includes('"kaona-pip.log"'));
        assert.match(body(read(app + 'KaonaTogether.swift'), 'func forget()', 'private func configure('), /removeAllDeliveredNotifications\(\)/);
        const ended = body(read(app + 'KaonaActivities.swift'), 'static func endAll()', 'private static func date(');
        for (const kind of ['KaonaActivityAttributes', 'KaonaNowPlayingAttributes']) assert.ok(ended.includes(`Activity<${kind}>.activities`), kind);
    });

    await test('Kaolu Player on Android: the tokens go to SecretVault, by commands Rust and Kotlin both name', () => {
        const kt = read('src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/KaonaPlugin.kt');
        const rust = read('src-tauri/src/secret_store.rs');
        for (const name of ['secretAvailable', 'secretGet', 'secretSet', 'secretDelete']) {
            assert.match(kt, new RegExp(`@Command\\s+fun ${name}\\(`), name);
            assert.ok(rust.includes(`"${name}"`), name);
        }
        const vault = read('src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/SecretVault.kt');
        assert.ok(vault.includes('"AndroidKeyStore"') && !/\bLog\.|println/.test(vault), 'the key in the Keystore, nothing in the journal');
    });

    await test('Kaolu Player on a WebKit computer (the Mac): a frame’s title bar moves the window as Tauri’s drag.js does', () => {
        const f = webkitFrame({ mode: 'music' });
        assert.equal(f.win.__kaonaFrameBoot.tauri, true, 'the shell’s bridge, as on the iPhone');
        assert.equal(f.win.__kaonaFrameBoot.titlebar, true, 'the build marks the Mac (TITLEBAR_PLATFORMS)');
        assert.ok(TITLEBAR_PLATFORMS.includes('macos'));
        const bar = f.el('div', { 'data-tauri-drag-region': '' });
        const down = f.press('mousedown', [bar, f.body]);
        assert.deepEqual(f.calls.map((c) => c.cmd), ['plugin:window|start_dragging'], 'a press on the bar moves the window');
        assert.ok(down.prevented && down.stopped, 'no text cursor, nothing else hears it');
        f.calls.length = 0;
        // A button on the bar keeps its click; a child of a bare region is not the region (drag.js).
        f.press('mousedown', [f.el('button'), bar, f.body]);
        f.press('mousedown', [f.el('span'), bar, f.body]);
        assert.equal(f.calls.length, 0);
        // « deep »: anywhere inside; « false »: never.
        f.press('mousedown', [f.el('span'), f.el('div', { 'data-tauri-drag-region': 'deep' })]);
        f.press('mousedown', [f.el('div', { 'data-tauri-drag-region': 'false' })]);
        assert.deepEqual(f.calls.map((c) => c.cmd), ['plugin:window|start_dragging']);
        f.calls.length = 0;
        // The Mac: a double click maximizes on the release, if the pointer has not moved.
        f.press('mousedown', [bar], { detail: 2, x: 30, y: 6 });
        assert.equal(f.calls.length, 0, 'nothing on the second press');
        f.press('mouseup', [bar], { detail: 2, x: 31, y: 6 });
        assert.equal(f.calls.length, 0, 'moved: nothing');
        f.press('mousedown', [bar], { detail: 2, x: 30, y: 6 });
        f.press('mouseup', [bar], { detail: 2, x: 30, y: 6 });
        assert.deepEqual(f.calls.map((c) => c.cmd), ['plugin:window|internal_toggle_maximize']);
        // Linux's WebKitGTK: the same, a double click maximizes on the press (drag.js).
        const l = webkitFrame({ mode: 'music', mac: false });
        l.press('mousedown', [l.el('div', { 'data-tauri-drag-region': '' })], { detail: 2 });
        assert.deepEqual(l.calls.map((c) => c.cmd), ['plugin:window|internal_toggle_maximize']);
        // Windows (WebView2 gives drag.js to every frame) and the iPhone (no mouse): nothing added.
        for (const other of [webkitFrame({ alias: true }), webkitFrame({ desk: false })]) {
            assert.equal(other.win.__kaonaFrameBoot.titlebar, undefined);
            assert.equal((other.listeners.mousedown || []).length, 0);
        }
    });

    await test('Kaolu Player on a WebKit computer (the Mac): the media keys reach a film on screen before the music', () => {
        const f = webkitFrame({ mode: 'music' });
        assert.equal(f.win.__kaonaFrameBoot.mediaKeys, true);
        const heard = [];
        // The music player sets its handlers as packages/music-player does (navigator.mediaSession).
        for (const a of ['play', 'pause', 'stop', 'previoustrack', 'nexttrack', 'seekbackward', 'seekforward', 'seekto']) f.session.setActionHandler(a, (d) => heard.push(a + (d ? ':' + d.seekTime : '')));
        f.session.setActionHandler('nexttrack', null);
        assert.equal(f.session.handlers.nexttrack, null, 'a handler taken away stays away');
        f.session.setActionHandler('nexttrack', () => heard.push('nexttrack'));
        // No film: the music's own.
        let film = false;
        const taken = [];
        f.shell.takeMediaAction = (a) => { taken.push(a); return film; };
        f.session.handlers.play();
        f.session.handlers.seekto({ seekTime: 42 });
        assert.deepEqual(heard, ['play', 'seekto:42']);
        // A film on screen: play and pause are its play/pause, previous and next its episodes or its 10 s, « 10 s back »
        // and « on » always a jump in it, seekto the music's.
        film = true;
        heard.length = 0;
        taken.length = 0;
        for (const a of ['play', 'pause', 'previoustrack', 'nexttrack', 'stop', 'seekbackward', 'seekforward']) f.session.handlers[a]();
        assert.deepEqual(taken, ['toggle', 'toggle', 'prev', 'next', 'stop', 'back', 'forward']);
        assert.deepEqual(heard, [], 'the music does not start over the film');
        // Video's frame and Windows: nothing wrapped.
        assert.equal(webkitFrame({ mode: 'video' }).win.__kaonaFrameBoot.mediaKeys, undefined);
        assert.equal(webkitFrame({ mode: 'music', alias: true }).win.__kaonaFrameBoot.mediaKeys, undefined);
    });

    await test('Kaolu Player: a media key changes episode in a series, moves by 10 s in a film', async () => {
        const { mediaToFilm } = await import('../player/shell-lib.js');
        const sent = [];
        const mpv = (cmd, args) => sent.push([cmd, ...Object.values(args).flat()].join(' '));
        const press = (action, step, more = { mpv }) => { sent.length = 0; return mediaToFilm(action, { step, ...more }); };
        // A film: 10 s on and back, whoever plays it.
        const film = () => false;
        assert.equal(press('next', film), true);
        assert.deepEqual(sent, ['mpv_command seek 10 relative']);
        assert.equal(press('prev', film), true);
        assert.deepEqual(sent, ['mpv_command seek -10 relative']);
        const tag = { currentTime: 4, paused: true, play() { this.paused = false; return Promise.resolve(); }, pause() { this.paused = true; } };
        const page = { mpv: null, video: () => tag };
        press('prev', film, page);
        assert.equal(tag.currentTime, 0);
        press('next', film, page);
        assert.equal(tag.currentTime, 10);
        // An episode: the one beside, and nothing moves in this one; at the end of the series too, where step() says so.
        const asked = [];
        const series = (side) => { asked.push(side); return true; };
        assert.equal(press('next', series), true);
        assert.equal(press('prev', series, page), true);
        assert.deepEqual([asked, sent, tag.currentTime], [['next', 'prev'], [], 10]);
        // « 10 s back », « 10 s on » and the others never change episode.
        for (const [action, said] of [['back', 'mpv_command seek -10 relative'], ['forward', 'mpv_command seek 10 relative'], ['toggle', 'mpv_command cycle pause'], ['play', 'mpv_set_property pause no'], ['stop', 'mpv_set_property pause yes']]) {
            assert.equal(press(action, series), true);
            assert.deepEqual(sent, [said]);
        }
        press('toggle', series, page);
        assert.equal(tag.paused, false);
        assert.equal(asked.length, 2);
        // Not a key of a film, or no player to hand it to: the music's.
        assert.equal(press('seekto', series), false);
        assert.equal(press('toggle', film, { mpv: null, video: () => null }), false);
    });

    await test('Kaolu Player on a WebKit computer (the Mac): the Video mode has the window buttons Kaona Video draws on Windows', () => {
        const f = webkitFrame({ mode: 'video' });
        const group = f.winbar.children.find((c) => /k-winbar__ctl/.test(c.className));
        assert.ok(group, 'the buttons in Kaona Video’s own bar');
        assert.deepEqual(group.children.map((b) => b.className), ['k-winbtn k-winbtn--ctl k-winbtn--min', 'k-winbtn k-winbtn--ctl k-winbtn--max', 'k-winbtn k-winbtn--ctl k-winbtn--close']);
        assert.deepEqual(group.children.map((b) => b.title), ['Réduire', 'Agrandir', 'Fermer']);
        assert.ok(f.body.classList.contains('has-winctl'), 'Kaona Video’s own styles for them');
        // Its bars move the window as on Windows: the 30 px band and the top bar (« barre »), unmarked by its page.
        f.calls.length = 0;
        f.press('mousedown', [f.winbar, f.body]);
        f.press('mousedown', [f.el('aside', {}, ['.kaona[data-nav="barre"] > .kaona__side']), f.body]);
        assert.deepEqual(f.calls.map((c) => c.cmd), ['plugin:window|start_dragging', 'plugin:window|start_dragging']);
        // A Mac window has edges of its own: no resizing from the page there.
        assert.equal((f.winListeners.mousemove || []).length, 0);
        f.calls.length = 0;
        for (const b of group.children) b.listeners.click[0]();
        assert.deepEqual(f.calls.map((c) => c.cmd), ['plugin:window|minimize', 'plugin:window|toggle_maximize', 'plugin:window|close'], 'the window’s own commands, not the plugin video’s');
        // Music draws its own (window-controls.js): nothing added there.
        const m = webkitFrame({ mode: 'music' });
        assert.equal(m.winbar.children.length, 0);
        // Linux: the same buttons, and the edges.
        assert.ok((webkitFrame({ mode: 'video', mac: false }).winListeners.mousemove || []).length > 0);
        // Windows: Kaona Video draws them itself.
        assert.equal(webkitFrame({ mode: 'video', alias: true }).winbar.children.length, 0);
    });

    await test('Kaolu Player on a computer: a film’s page starts at the top of the window, its « Retour » over the poster', () => {
        const text = read('player/frame-boot.js');
        assert.match(text, /html\[data-kp-desk="1"\] \.kaona__main \.detail-back:has\(\+ \.detail-hero\) \{ position: absolute; top: 112px; left: 26px;/);
        // Kaona Video pulls its poster up by the bar’s height: what stood above it made the band.
        assert.match(text, /\.detail-back:has\(\+ \.detail-hero\) \.btn \{ background: rgba\(11, 12, 16, 0\.5\)/);
    });

    await test('Kaolu Player on a computer: Kaona Music’s update banner stays clear of the pill, the bar and the window’s buttons', async () => {
        // Linux, 14 Nov.: « Kaolu Player … est disponible », at the top right of the Music frame, went under the pill
        // the shell lays over the frame on the bar's line (dockPill), which hid most of « Installer et relancer ».
        const bare = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, '');
        const rulesIn = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: squash(m[1]), body: squash(m[2]) }));
        const one = (rules, sel) => { const found = rules.filter((r) => r.sel === sel); assert.equal(found.length, 1, `one rule « ${sel} »`); return found[0].body; };
        const prop = (body, name) => { const m = new RegExp(`(?:^|;) ?${name}: ([^;]+);`).exec(body); return m ? m[1].trim() : null; };
        const px = (value, what) => { const m = /^(-?[\d.]+)px\b/.exec(String(value)); assert.ok(m, `${what}: « ${value} » in px`); return Number(m[1]); };
        const theme = rulesIn(bare('src/theme.css'));

        // Kaona Music alone: its banner where it was.
        const own = one(theme, '.update-banner');
        assert.deepEqual([prop(own, 'position'), prop(own, 'top'), prop(own, 'right')], ['fixed', '14px', '14px']);
        // Every other rule that places the banner is under data-desk-layout, which only Kaolu Player's Music frame
        // on a computer has (desk-layout.js: frame-boot.js's data-in-player first).
        const placing = theme.filter((r) => r.sel !== '.update-banner' && r.sel.split(/\s*,\s*/).some((s) => /\.update-banner$/.test(s)));
        assert.ok(placing.length >= 2, 'the banner has its own place in Kaolu Player');
        for (const r of placing) for (const s of r.sel.split(/\s*,\s*/)) assert.match(s, /^html\[data-desk-layout(?:='[abcd]')?\] \.update-banner$/, s);
        const { deskLayoutApplies } = await import('../src/app/desk-layout.js');
        const saved = globalThis.document;
        try {
            const page = (inPlayer) => ({ documentElement: { dataset: inPlayer ? { inPlayer: '1' } : {}, classList: { contains: () => false } } });
            globalThis.document = page(true);
            assert.equal(deskLayoutApplies({ desktop: true, mobile: false }), true, 'Kaolu Player on a computer');
            globalThis.document = page(false);
            assert.equal(deskLayoutApplies({ desktop: true, mobile: false }), false, 'Kaona Music alone');
        } finally {
            if (saved === undefined) delete globalThis.document;
            else globalThis.document = saved;
        }
        // Where it starts in each layout: the rules in their order, the last that applies wins (all as specific).
        const bannerTop = (layout) => {
            let top = null;
            for (const r of placing) {
                const applies = r.sel.split(/\s*,\s*/).some((s) => s === 'html[data-desk-layout] .update-banner' || s === `html[data-desk-layout='${layout}'] .update-banner`);
                if (applies && prop(r.body, 'top')) top = px(prop(r.body, 'top'), `the banner's top in ${layout}`);
            }
            assert.ok(top !== null, `the banner has a top in ${layout}`);
            return top;
        };

        // The window's strip (its buttons at the top right) and the pill on a computer (player/shell.css), whose
        // height is made of its border, its padding, and its buttons' padding and line.
        const strip = px(prop(one(theme, '.k-winbar'), 'height'), 'the strip');
        const shellCss = bare('player/shell.css');
        const desk = /@media \(hover: hover\) and \(pointer: fine\) \{([\s\S]*?)\n\}/.exec(shellCss);
        assert.ok(desk, 'shell.css has its block for a computer');
        const base = rulesIn(shellCss.slice(0, desk.index));
        const deskRules = rulesIn(desk[1]);
        const border = px(prop(one(base, '.p-switch'), 'border'), 'the pill’s border');
        const lineHeight = Number(prop(one(deskRules, '.p-switch__seg'), 'line-height'));
        const vpad = (body) => px(String(prop(body, 'padding')).split(' ')[0], 'a padding');
        const pillHeight = (pill, seg) => 2 * border + 2 * vpad(pill) + 2 * vpad(seg) + px(prop(seg, 'font-size'), 'a font size') * lineHeight;
        // A phone: the pill under the clock, the banner under it across the screen, its two buttons kept together.
        const phone = rulesIn(bare('src/mobile.css'));
        const place = one(phone, "html[data-in-player='1']:not([data-desk-layout]):not(.is-tv) .update-banner");
        const under = (value) => { const m = /^calc\(var\(--k-sa-top, env\(safe-area-inset-top, 0px\)\) \+ (\d+)px\)$/.exec(String(value)); assert.ok(m, `under the clock: « ${value} »`); return Number(m[1]); };
        const touch = one(base, '.p-switch');
        assert.ok(under(prop(place, 'top')) >= under(prop(touch, 'top')) + 40 + 8, 'the banner under the phone’s pill (40 px high)');
        assert.ok(prop(place, 'left') && prop(place, 'right'), 'the banner between the two edges');
        assert.equal(prop(one(theme, '.update-banner__acts'), 'display'), 'contents', 'a computer: the banner as it was');
        assert.equal(prop(one(phone, "html[data-in-player='1']:not([data-desk-layout]):not(.is-tv) .update-banner__acts"), 'display'), 'flex');
        // c and d: the pill in the middle of the strip; the banner under the strip.
        const inStrip = one(deskRules, '.p-switch');
        const stripPillBottom = px(prop(inStrip, 'top'), 'the pill’s top') + pillHeight(inStrip, one(deskRules, '.p-switch__seg'));
        assert.ok(stripPillBottom <= strip, `the pill within the strip (${stripPillBottom} px, the strip ${strip} px)`);
        for (const layout of ['c', 'd']) assert.ok(bannerTop(layout) >= strip + 8, `${layout}: the banner at ${bannerTop(layout)} px, under the strip`);
        // a and b: the pill on the bar's line, in the middle of its round buttons (dockPill), and the bar's buttons in
        // the middle of the room under the strip: the pill ends inside the bar, the banner starts under it.
        assert.match(read('player/shell.js'), /root\.style\.setProperty\('--p-pill-top', Math\.round\(place\.mid - r\.height \/ 2\) \+ 'px'\);/);
        const bar = px(prop(one(theme, "html[data-desk-layout='a'] .kaona, html[data-desk-layout='b'] .kaona"), 'grid-template-rows'), 'the bar’s row');
        // The bar's own rule (a narrow window's, theme.css, has the same selector and only its padding).
        const sides = theme.filter((r) => r.sel === "html[data-desk-layout='a'] .kaona__side, html[data-desk-layout='b'] .kaona__side" && prop(r.body, 'align-items'));
        assert.equal(sides.length, 1, 'the bar’s own rule');
        const side = sides[0].body;
        assert.equal(prop(side, 'align-items'), 'center');
        const room = px(prop(side, 'padding'), 'the bar’s padding at the top');
        const dockedBottom = room + (bar - room) / 2 + pillHeight(one(deskRules, 'html[data-pill-docked] .p-switch'), one(deskRules, 'html[data-pill-docked] .p-switch__seg')) / 2;
        assert.ok(dockedBottom <= bar, `the docked pill within the bar (${dockedBottom} px, the bar ${bar} px)`);
        for (const layout of ['a', 'b']) assert.ok(bannerTop(layout) >= bar + 8, `${layout}: the banner at ${bannerTop(layout)} px, under the bar`);
    });

    await test('A wide tablet: Kaona Music’s side panel and page start under the clock, and under the shell’s rubrics in Réglages; a computer keeps its layout', () => {
        const bare = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, '');
        const rulesIn = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: squash(m[1]), body: squash(m[2]) }));
        const prop = (rules, sel, name) => {
            const values = rules.filter((r) => r.sel === sel).map((r) => new RegExp(`(?:^|;) ?${name}: ([^;]+);`).exec(r.body)).filter(Boolean);
            assert.equal(values.length, 1, `one ${name} in « ${sel} »`);
            return values[0][1].trim();
        };
        // A length of the styles in px, on a screen whose system bar is `inset` px high.
        const px = (value, inset) => {
            const sum = value.replace(/var\(--k-sa-top, env\(safe-area-inset-top, 0px\)\)/g, `${inset}px`).replace(/calc/g, '').replace(/px/g, '');
            assert.match(sum, /^[\d\s.()+*/-]+$/, `« ${value} » in px`);
            return Function(`return ${sum}`)();
        };
        // The wide screens' block of mobile.css; .kaona's box holds its padding (theme.css).
        const theme = rulesIn(bare('src/theme.css'));
        assert.equal(prop(theme, '*', 'box-sizing'), 'border-box');
        const mobile = bare('src/mobile.css');
        const wide = [...mobile.matchAll(/@media \(min-width: 861px\) \{((?:[^{}]+\{[^{}]*\})*)\s*\}/g)].flatMap((m) => rulesIn(m[1]));
        // A phone or a tablet has its rubrics in the page (data-kp-phone): the rule is for the shell's own row.
        const settings = "html[data-in-player='1']:not([data-kp-desk]):not([data-kp-phone]):not([data-desk-layout]):not(.is-tv) body[data-tab='settings'] .kaona";
        const top = prop(wide, '.kaona', 'padding-top');
        const under = prop(wide, settings, 'padding-top');
        // The rubrics: their row (player/shell.css), as high as its buttons.
        const shell = rulesIn(bare('player/shell.css'));
        const bar = /padding: (calc\(var\(--k-sa-top, env\(safe-area-inset-top, 0px\)\) \+ \d+px\)) calc\(.*?\)\)\) (\d+px) /.exec(shell.find((r) => r.sel === '.p-settings-bar').body);
        assert.ok(bar, 'the row of the rubrics has its room at the top and at the bottom');
        const box = 'html .p-switch, html .p-rubrics';
        assert.equal(prop(shell, box, 'border'), '0');
        const buttons = 2 * px(prop(shell, box, 'padding'), 0) + px(prop(shell, 'html .p-switch .p-switch__seg, html .p-rubrics .p-rubrics__seg', 'height'), 0);
        for (const inset of [0, 24, 32]) {
            assert.equal(px(top, inset), inset, `the layout starts under a bar of ${inset} px`);
            assert.ok(px(under, inset) >= px(bar[1], inset) + buttons + px(bar[2], inset), `in Réglages, under the rubrics (${px(under, inset)} px)`);
        }
        // The rubrics' row shows without a mouse only: the shell and the frame ask the same question. A computer's own
        // layouts are left out of the rule.
        const mouse = "matchMedia('(hover: hover) and (pointer: fine)').matches";
        assert.ok(read('player/shell.js').includes(`const FINE_POINTER = typeof matchMedia === 'function' && ${mouse}`));
        assert.match(read('player/shell.js'), /settingsBar\.hidden = FINE_POINTER \|\|/);
        assert.ok(read('player/frame-boot.js').includes(`desk = typeof matchMedia === 'function' && ${mouse}`));
    });

    // A function of the shell by its name, as shell.js has it ('' when there is none).
    const shellSource = read('player/shell.js').replace(/\r\n/g, '\n');
    const shellFunction = (name) => (new RegExp(`\\nfunction ${name}\\([\\s\\S]*?\\n\\}\\n`).exec(shellSource) || [''])[0];

    await test('A tablet lying down: the pill stands on Kaona Video’s bar and covers nothing; Music and a phone keep it in its corner', async () => {
        const { pillDock, PILL_GAP } = await import('../player/shell-lib.js');
        // Boxes measured in the Android app, 1280 x 800, French: Video's name, its tabs, its round buttons.
        const rect = (left, right, top, bottom) => ({ left, right, top, bottom, width: right - left, height: bottom - top });
        const bar = rect(0, 1280, 0, 88);
        const items = [rect(30, 191, 40, 72), rect(213, 292, 37, 75), rect(641, 715, 37, 75), ...[1018, 1064, 1110, 1156].map((x) => rect(x, x + 40, 36, 76)), rect(1202, 1250, 37, 75)];
        const wide = (/\nconst WIDE_SCREEN = .*\n/.exec(shellSource) || [''])[0];
        const place = ({ mode, width, dir = 'ltr' }) => {
            const flip = (r) => (dir === 'rtl' ? rect(1280 - r.right, 1280 - r.left, r.top, r.bottom) : r);
            const attrs = new Set(['data-pill-docked']);
            const style = {};
            const root = {
                dir, style: { setProperty: (k, v) => { style[k] = parseFloat(v); } },
                hasAttribute: (a) => attrs.has(a), setAttribute: (a) => attrs.add(a), removeAttribute: (a) => attrs.delete(a),
                toggleAttribute: (a, on) => (on ? attrs.add(a) : attrs.delete(a)),
            };
            const box = (r) => ({ getBoundingClientRect: () => flip(r) });
            const side = { ...box(bar), querySelectorAll: () => items.map(box) };
            const names = { pill: { hidden: false, ...box(rect(0, 169, 0, 38)) }, root, mode, pillDock, FINE_POINTER: false, pillWaiting: false, pillResizedAt: 0, PILL_SETTLE_MS: 0,
                frameWindow: () => ({ document: { getElementById: () => side } }), window: { innerWidth: width },
                matchMedia: (q) => ({ matches: width >= Number(/min-width: (\d+)px/.exec(q)[1]) }) };
            new Function(...Object.keys(names), `${wide}${shellFunction('dockPill')}dockPill();`)(...Object.values(names));
            return attrs.has('data-pill-docked') ? { left: style['--p-pill-left'], top: style['--p-pill-top'] } : null;
        };
        assert.deepEqual(place({ mode: 'video', width: 1280 }), { left: 1018 - PILL_GAP - 169, top: 37 }, 'beside the round buttons, on their line');
        assert.deepEqual(place({ mode: 'video', width: 1280, dir: 'rtl' }), { left: 1280 - 1018 + PILL_GAP, top: 37 }, 'in Arabic, on their other side');
        assert.equal(place({ mode: 'music', width: 1280 }), null, 'Music: its corner');
        assert.equal(place({ mode: 'video', width: 900 }), null, 'a phone: its corner');
        // The styles without a mouse: the place found wins over the corner, mirrored or not.
        const touch = /@media not all and \(hover: hover\) and \(pointer: fine\) \{([\s\S]*?)\n\}/.exec(read('player/shell.css').replace(/\r\n/g, '\n'))[1];
        const docked = touch.indexOf('html[data-pill-docked] .p-switch {');
        assert.ok(docked > touch.indexOf('html[dir="rtl"] .p-switch {'), 'after the mirrored corner');
        assert.match(touch.slice(docked), /\{\s*top: var\(--p-pill-top, 42px\);\s*right: auto;\s*left: var\(--p-pill-left, 50%\);/);
        // Réglages › Vidéo: the shell's rubrics stand there instead of that bar.
        assert.ok(read('player/frame-boot.js').includes(`'html[data-in-player="1"][data-settings-open="1"]:not([data-kp-desk="1"]) .kaona[data-nav="barre"] > .kaona__side { visibility: hidden; }'`));
    });

    await test('Kaolu Player: Réglages opened from Music and left there gives Video back the screen it was on', async () => {
        const lib = await import('../player/shell-lib.js');
        const start = ({ video, ready = true, sheet = false }) => {
            const frames = { music: { location: { hash: '#/home' } }, video: { location: { hash: video } } };
            const up = { music: true, video: ready };
            const nothing = () => {};
            const withTimeout = () => ({ catch: () => ({ then: (f) => f() }) });
            const names = { ...lib, withTimeout, frames, up, nothing, sheet };
            const code = ['openSettings', 'leaveSettings', 'giveMusicBack', 'giveVideoBack', 'goSettingsRoute', 'setMode', 'dropVideoRubric'].map(shellFunction).join('');
            const shell = new Function(...Object.keys(names), `
                let mode = 'music', modeSeq = 0, settingsOrigin = null, settingsRubric = '', settingsTicket = 0, settingsComing = null;
                let borrowedMusicPrevHash = null, borrowedVideoPrevHash = null, droppedVideoHash = '';
                const SETTINGS_WAIT_MS = 0, SETTINGS_FIRST_WAIT_MS = 0, modeListeners = [], accountHold = { locked: false, refuses: () => false };
                const refreshChrome = nothing, tellMode = nothing, flushReloads = nothing, filmShowing = nothing, localStorage = { setItem: nothing };
                const syncSharedState = () => Promise.resolve();
                const frameReady = (m) => up[m], frameWindow = (m) => (up[m] ? frames[m] : null), frameHash = (m) => (up[m] ? frames[m].location.hash : '');
                const showFrame = (m) => { mode = m; };
                const appUp = frameReady, warmVideoSettings = nothing;
                const laid = false, layHead = nothing, sheetUp = () => sheet;
                const revealSettings = (rubric) => { goSettingsRoute(rubric); showFrame(settingsFrame(rubric)); };
                ${code}
                return { openSettings, setMode, leave: (hash) => { frames.music.location.hash = hash; leaveSettings(); }, mode: () => mode };
            `)(...Object.values(names));
            return { ...shell, frames, up };
        };
        for (const before of ['#/movies', '#/', '']) {
            const s = start({ video: before });
            s.openSettings('general');
            s.openSettings('video');
            assert.equal(s.frames.video.location.hash, '#/settings', 'the rubric « Vidéo » is Video’s page');
            s.openSettings('general');
            s.openSettings('video');
            s.openSettings('music');
            s.leave('#/home');
            assert.equal(s.mode(), 'music');
            assert.equal(s.frames.video.location.hash, before || '#/', `Video is back on « ${before} »`);
        }
        // Left before Video's frame had started on that rubric: put back when Video is shown.
        const late = start({ video: '#/settings', ready: false });
        late.openSettings('general');
        late.openSettings('video');
        late.openSettings('general');
        late.leave('#/home');
        late.up.video = true;
        late.setMode('video');
        assert.equal(late.frames.video.location.hash, '#/', 'Video opens on its Home');
        // A screen Video was sent to since stays as it is.
        const own = start({ video: '#/movies' });
        own.openSettings('video');
        own.openSettings('general');
        own.frames.video.location.hash = '#/series';
        own.leave('#/home');
        assert.equal(own.frames.video.location.hash, '#/series');
        // A computer's sheet: under « Vidéo », Music's page is on that rubric too, and never left on it.
        const over = start({ video: '#/movies', sheet: true });
        over.openSettings('general');
        over.openSettings('video');
        assert.equal(over.frames.music.location.hash, '#/settings?tab=video');
        assert.equal(over.frames.video.location.hash, '#/settings');
        over.openSettings('music');
        assert.equal(over.frames.music.location.hash, '#/settings');
        over.openSettings('video');
        over.setMode('video');
        assert.equal(over.frames.music.location.hash, '#/settings?tab=general', 'not left on an empty page');
        assert.equal(over.frames.video.location.hash, '#/movies');
        // The iPhone's bar leaves Réglages by itself: the same there.
        assert.match(read('player/shell.js'), /settingsOrigin = null;\s*if \(targetMode === 'music'\) giveVideoBack\(\); else borrowedVideoPrevHash = null;\s*if \(mode !== targetMode\) showFrame\(targetMode\);/);
    });

    await test('Kaolu Player on a computer: a narrow Music bar folds its last tabs into « Plus », the search open or not', async () => {
        const { pickFolds } = await import('../src/app/desk-layout.js');
        // Seven tabs of 80 px, 4 px apart: 7 * 80 + 6 * 4 = 584 without « Plus » (70 px); with it and six tabs, 574.
        const widths = Array(7).fill(80);
        assert.deepEqual(pickFolds({ widths, gap: 4, room: 700, plus: 70 }), [], 'room enough: nothing folded');
        assert.deepEqual(pickFolds({ widths, gap: 4, room: 584, plus: 70 }), [], 'exactly enough without « Plus » (3 Dec.: it was counted anyway)');
        assert.deepEqual(pickFolds({ widths, gap: 4, room: 583, plus: 70 }), [6], 'one pixel short: the last tab, and « Plus »');
        assert.deepEqual(pickFolds({ widths: [0, 0, ...widths], gap: 4, room: 584, plus: 70 }), [], 'hidden titles (no width) take no gap');
        // French at 1400 px (3 Dec.): Accueil … Prochainement and Hub, 688 px of 724: no « Plus ».
        assert.deepEqual(pickFolds({ widths: [0, 0, 70, 88, 76, 71, 126, 65, 126, 46], gap: 2, room: 723.6, plus: 66, keep: [2, 4] }), [], 'French at 1400 px: every tab on the bar');
        assert.deepEqual(pickFolds({ widths, gap: 4, room: 500, plus: 70, keep: [0, 2] }), [5, 6], 'from the last, as many as needed');
        assert.deepEqual(pickFolds({ widths, gap: 4, room: 400, plus: 70, keep: [0, 2, 5] }), [1, 3, 4, 6], 'never the tabs kept (Accueil, Playlists, the one on screen)');
        assert.deepEqual(pickFolds({ widths, gap: 4, room: 10, plus: 70, keep: [0, 1] }), [2, 3, 4, 5, 6], 'all it may, when nothing is enough');
        assert.deepEqual(pickFolds({}), [], 'no tabs');
        // The room is measured to the round buttons, less what the search still has to grow; « Plus » is always made.
        const desk = read('src/app/desk-layout.js');
        assert.match(desk, /const room = \(rtl \? nr\.right - rr\.right : rr\.left - nr\.left\) - TABS_GAP - \(search \? search\.growth\(\) : 0\);/);
        assert.match(desk, /shell\.placePill\(\)/, 'the shell is told: the pill leaves once the bar says the page');
        assert.match(read('player/shell.js'), /&& !modeInBar\(\) && pillVisible\(/, 'no pill over the sheet, in either mode');
        assert.match(desk, /moreBtn\.hidden = !more\.children\.length;/, '« Plus » shows only with something in it');
        assert.match(desk, /document\.fonts\.ready\.then\(\(\) => scheduleFit\(\)\)/, 'measured again once the fonts are in (4 déc. : premier calcul avec la police de secours, pilule hors de la barre à 1400 px)');
        assert.match(read('player/shell.js'), /placePill: refreshPill,/, 'the shell offers placePill');
        assert.match(read('src/theme.css'), /\.desk-menu__btn\[hidden\] \{ display: none !important; \}/, 'the hidden « Plus » is hidden');
    });

    await test('Kaolu Player on a computer: the same bar in both modes, the search a round button, « Local » last, a menu hidden comes back', async () => {
        const desk = read('src/app/desk-layout.js');
        assert.match(desk, /const TABS = \['\/home', '\/discover', null, '\/albums', '\/digging', '\/live', '\/upcoming', '\/tracks'\];/, 'the bar’s tabs, « Local » last');
        assert.match(desk, /const NOT_TABS = \['\/search', '\/artists', '\/recent', '\/stats', '\/hub'\];/, 'no tab of these (their pages stay)');
        assert.match(desk, /\[window\.__kaonaBell, window\.__kaonaInbox, window\.__kaonaFriends\]/, 'the bell just left of Messages');
        assert.match(desk, /if \(open\) open\.remove\(\);/, '« Ouvrir un fichier » is on the Local files page, not in « Plus »');
        // Kaona Video's bar: the same order, « Local » last (local, offline, admin under it).
        const vapp = read('video/src/app/app.js');
        const vstart = vapp.indexOf('if (playerBar()) {', vapp.indexOf('function deskNavEntries()'));
        const ventries = vapp.slice(vstart, vapp.indexOf('].filter(', vstart));
        const at = (hash) => ventries.indexOf(`entry('${hash}'`);
        assert.ok(at('#/') >= 0 && at('#/') < at('#/decouvrir') && at('#/decouvrir') < at('#/movies') && at('#/movies') < at('#/local'), 'Video: Accueil, Découvrir, Films… Local');
        assert.match(ventries, /sheetBar\(\) \? null : entry\('#\/search'/, 'a tab in a browser only: the sheet has its round button');
        for (const gone of ['#/hub', '#/demandes', '#/offline', '#/admin']) assert.equal(at(gone), -1, `${gone} is no tab`);
        // The shared bar's own rules.
        const { underlineMove, hiddenMenus, setHiddenMenus, modeWords } = await import('../player/sheet-bar.js');
        assert.equal(underlineMove({ left: 10, width: 50 }, { left: 90, width: 40 }), 'end', 'to the right, the right edge leaves first');
        assert.equal(underlineMove({ left: 90, width: 40 }, { left: 10, width: 50 }), 'start');
        assert.equal(underlineMove({ left: 10, width: 50 }, { left: 10.4, width: 50 }), 'none');
        assert.equal(underlineMove(null, { left: 10, width: 50 }), 'none', 'nothing to slide from');
        assert.equal(typeof modeWords, 'function');
        const kept = new Map();
        const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
        assert.deepEqual(hiddenMenus('music', store), []);
        setHiddenMenus('music', ['/live', '/live', '/upcoming'], store);
        assert.deepEqual(hiddenMenus('music', store), ['/live', '/upcoming']);
        assert.deepEqual(hiddenMenus('video', store), [], 'each mode its own');
        setHiddenMenus('music', [], store);
        assert.equal(kept.size, 0);
        for (const bad of ['{', '{"a":1}', '[1,null]']) assert.deepEqual(hiddenMenus('music', { getItem: () => bad }), []);
        // The playlists' bar: dragged narrow, it folds.
        const { sidebarAt } = await import('../src/app/playlists-sidebar.js');
        assert.deepEqual(sidebarAt(90), { rail: true, width: 0 });
        assert.equal(sidebarAt(240).width, 240);
        assert.ok(sidebarAt(2000).width < 600 && sidebarAt(140).width >= 140, 'within its bounds');
        // Réglages: the wheel and the lines.
        const { typedChoice, openTop } = await import('../src/app/wheel.js');
        const langs = [{ name: 'Deutsch', alt: 'Allemand' }, { name: 'Español', alt: 'Espagnol' }, { name: 'Italiano', alt: 'Italien' }];
        assert.equal(typedChoice(langs, 'esp'), 1);
        assert.equal(typedChoice(langs, 'all'), 0, 'by the name in the language on screen too');
        assert.equal(typedChoice(langs, ''), -1);
        assert.equal(typedChoice(langs, 'zz'), -1);
        assert.ok(openTop({ top: 20, height: 40 }, { top: 0, bottom: 900 }) + 20 >= 10, 'near the top, the open wheel stays in the page');
        const { nameAndNote } = await import('../src/app/settings-sheet.js');
        assert.deepEqual(nameAndNote('Ouvrir au démarrage (réduit dans la barre)'), ['Ouvrir au démarrage', 'Réduit dans la barre']);
        assert.deepEqual(nameAndNote('Ouvrir au démarrage'), ['Ouvrir au démarrage', '']);
        const views = read('src/app/views.js');
        assert.match(views, /export async function viewLocalDuplicates\(args\)/);
        assert.match(read('src/app/app.js'), /case 'tracks': return arg === 'duplicates' \? views\.viewLocalDuplicates\(ctx\) : views\.viewTracks\(ctx\);/);
        const profile = read('src/app/profile-view.js');
        assert.match(profile, /\['diary', t\('profile\.tab\.diary'\)\], \.\.\.\(self \? \[\['artists', t\('common\.artists'\)\]\] : \[\]\), \['stats', t\('profile\.tab\.stats'\)\]/, 'Artistes between Journal and Statistiques, on his own profile');
    });

    await test('Music bell (4 déc.): Kaona Video’s icon and bubble, the releases kept newest first, counted since last opened', async () => {
        const bell = read('src/app/music-bell.js');
        const video = read('video/src/app/prepare60.js');
        const path = (src) => (/const BELL_D = '([^']+)'/.exec(src) || [])[1];
        assert.ok(path(bell) && path(bell) === path(video), 'the same bell as Kaona Video');
        assert.match(bell, /width="18" height="18" fill="none" stroke="currentColor" stroke-width="1\.7"/, 'its size and stroke, as Video’s in Kaolu Player');
        const { addReleases, unseenCount, BELL_MAX } = await import('../src/app/music-bell.js');
        let rows = addReleases([], [{ id: 'a', artist: 'Bicep', title: 'Apricots', createdAt: 5 }], 100);
        rows = addReleases(rows, [{ id: 'a', artist: 'Bicep', title: 'Apricots', createdAt: 5 }, { id: 'b', artist: 'Floating Points', title: 'Vocoder', createdAt: 9 }], 200);
        assert.deepEqual(rows.map((r) => r.id), ['rel:b', 'rel:a'], 'no twice the same, the newest first');
        assert.equal(unseenCount(rows, 150), 1, 'one since the list was opened');
        assert.equal(unseenCount(rows, 0), 2);
        const many = addReleases([], Array.from({ length: 50 }, (_, i) => ({ id: String(i), artist: 'X', title: 'T' + i })), 1);
        assert.equal(many.length, BELL_MAX, 'kept to BELL_MAX');
        const css = read('src/theme.css');
        // Kaona Video's round buttons as Kaolu Player draws them (frame-boot.js), the same in Music's bar.
        const boot = read('player/frame-boot.js');
        // Music's muted white, by the theme's variable: written in full, the icons were white on the light theme.
        assert.match(boot, /\.nav-actions \.nav-icon \{ color: var\(--k-muted, rgba\(243,244,248,0\.72\)\); \}/);
        assert.match(boot, /\.nav-actions \.nav-icon\.is-active \{ color: var\(--k-fg, rgb\(243,244,248\)\); \}/);
        // Music's inbox drawn in Video's page: the light theme's rules ask the shadow root's holder.
        const host = read('src/app/inbox-host.js');
        const light = new RegExp(/const LIGHT = \/(.+)\/g;/.exec(host)[1], 'g');
        const said = (css) => css.replace(light, ':host([data-theme="light"])');
        assert.equal(said('html[data-theme="light"] .kinbox::before { a: b }'), ':host([data-theme="light"]) .kinbox::before { a: b }');
        assert.equal(said('html[data-theme="light"]:not(.is-tv) .kbell-pop, html[data-theme="light"] .x { a: b }'), ':host([data-theme="light"]) .kbell-pop, :host([data-theme="light"]) .x { a: b }');
        assert.equal(said('html[data-theme="light"][data-look="kaona"] .x, .y { a: b }'), 'html[data-theme="light"][data-look="kaona"] .x, .y { a: b }');
        assert.match(host, /sameTheme\(win, holder\);/);
        assert.match(boot, /\.nav-actions \.nav-icon svg \{ width: 18px; height: 18px; stroke-width: 1\.7; \}/);
        assert.match(css, /html\[data-desk-layout\] \.desk-right \.nav__item \{ color: rgba\(243, 244, 248, 0\.72\);/, 'Music’s round buttons in Video’s grey');
        assert.match(css, /html\[data-desk-layout\] \.desk-right \.nav__item \.nav__icon svg \{ width: 18px; height: 18px; stroke-width: 1\.7; \}/, 'every icon 18 px, a 1.7 stroke, as Video’s');
        assert.doesNotMatch(css, /\.desk-right \.desk-icon \.kinbox__dot \{ top: 3px/, 'the Messages bubble where Video puts it');
    });

    await test('Kaolu Player on a computer: the pill sits on the bar only where it covers nothing; a narrow window closes the bar up in both modes', async () => {
        const { pillDock, PILL_GAP, PILL_ROOM } = await import('../player/shell-lib.js');
        // Boxes measured in the Windows test app (WebView2), Music's layout a, French: the bar is 94 px high, its
        // tabs, its cog and its profile are centred on y = 62, the pill is 182 px wide on the bar.
        const rect = (left, right, top = 43, bottom = 81) => ({ left, right, top, bottom, width: right - left, height: bottom - top });
        const barOf = (width) => rect(0, width, 0, 94);
        const PILL = 182;
        const brand = [rect(30, 186, 46, 78), rect(30, 62, 46, 78)];
        const tabs = [[208, 286], [288, 390], [392, 476], [478, 574], [576, 655], [657, 738], [740, 814]].map(([l, r]) => rect(l, r));
        const round = (cog) => [rect(cog, cog + 40, 42, 82), rect(cog + 46, cog + 94)];
        const dock = (width, items) => pillDock({ bar: barOf(width), items, pillWidth: PILL, viewWidth: width });

        // 1280 px: on the bar's line, left of the cog, as before.
        const wide = dock(1280, [...brand, ...tabs, ...round(1156)]);
        assert.deepEqual(wide, { left: 1156 - PILL_GAP - PILL, mid: 62 });
        // Before the bar closed up: at 1120 px the pill covered « Plus », at 900 px (the bar then 942 px wide) the round
        // buttons ran into the tabs, which joined them, and it went over « Accueil », « Recherche », « Playlists ».
        assert.equal(dock(1120, [...brand, ...tabs, ...round(996)]), null, '1120 px, wide tabs: the title bar, not « Plus »');
        assert.equal(pillDock({ bar: barOf(942), items: [...brand, ...tabs, ...round(818)], pillWidth: PILL, viewWidth: 900 }), null, '900 px: never over the tabs');
        // The bar closed up (theme.css; Kaona Video's tabs, measured too, are the same from x = 64): from 920 px, Kaona
        // Player's least width, the pill has its room; under it, the title bar.
        const orb = [rect(20, 52, 46, 78)];
        const close = [[64, 132], [134, 225], [227, 301], [303, 388], [390, 459], [461, 533], [535, 601]].map(([l, r]) => rect(l, r));
        const at920 = dock(920, [...orb, ...close, ...round(806)]);
        assert.ok(at920 && at920.left >= 601 + PILL_ROOM && at920.left + PILL <= 806 - PILL_GAP, `920 px: docked between « Plus » and the cog (${JSON.stringify(at920)})`);
        assert.equal(dock(900, [...orb, ...close, ...round(786)]), null, '900 px: the title bar');
        assert.ok(dock(1160, [...orb, ...close, ...round(1046)]), '1160 px, closed up');
        assert.ok(dock(1161, [...brand, ...tabs, ...round(1038)]), '1161 px, open again: room still');
        // Nothing to sit beside, or no bar at the top: the title bar.
        assert.equal(dock(1280, [...brand, ...tabs]), null, 'no round buttons at the right');
        assert.equal(pillDock({ bar: rect(0, 280, 0, 820), items: tabs, pillWidth: PILL, viewWidth: 1280 }), null, 'the side bar (d)');
        assert.equal(pillDock({ bar: rect(0, 76, 0, 820), items: tabs, pillWidth: PILL, viewWidth: 1280 }), null, 'the rail (c)');
        assert.equal(pillDock({ bar: null }), null);
        // shell.js measures the pill as it is on the bar, then keeps it there or sends it back.
        const js = read('player/shell.js');
        assert.match(js, /if \(bar\) root\.setAttribute\('data-pill-docked', ''\);\s*const r = pill\.getBoundingClientRect\(\);\s*const rtl = root\.dir === 'rtl';\s*let place = bar \? pillDock\(\{ bar, items, pillWidth: r\.width, viewWidth: window\.innerWidth, rtl \}\) : null;/);
        assert.match(js, /root\.toggleAttribute\('data-pill-docked', !!place\);/);
        // 4 déc. (Lucas : la pilule « toute petite et plaquée en haut de la fenêtre » un instant quand la fenêtre
        // rétrécit) : pendant un redimensionnement elle reste sur la barre, la vraie réponse une fois la fenêtre immobile.
        assert.match(js, /if \(!place && bar && wasDocked && Date\.now\(\) - pillResizedAt < PILL_SETTLE_MS\) \{\s*place = pillDock\(\{[^}]*keep: true, rtl \}\);\s*pillSettleLater\(\);/);
        assert.match(js, /window\.addEventListener\('resize', \(\) => \{ pillResizedAt = Date\.now\(\); dockPill\(\); \}\);/);
        {
            const tight = [rect(0, 200, 30, 60), rect(560, 760, 30, 60), rect(800, 840, 30, 60), rect(850, 890, 30, 60)];
            const bar = { left: 0, top: 0, right: 900, bottom: 90, width: 900, height: 90 };
            assert.equal(pillDock({ bar, items: tight, pillWidth: 182, viewWidth: 900 }), null, 'no room: off the bar');
            const kept = pillDock({ bar, items: tight, pillWidth: 182, viewWidth: 900, keep: true });
            assert.ok(kept && kept.left === 800 - PILL_GAP - 182, 'resizing: kept on the bar, left of the round buttons');
        }
        // Arabic: the round buttons are at the left end of the bar, the pill goes just right of them, never over them.
        {
            const mirror = (r) => rect(1280 - r.right, 1280 - r.left, r.top, r.bottom);
            const rround = round(1156).map(mirror);
            const rtabs = tabs.map(mirror);
            const edge = Math.max(...rround.map((r) => r.right));
            const ar = pillDock({ bar: barOf(1280), items: [...rtabs, ...rround], pillWidth: PILL, viewWidth: 1280, rtl: true });
            assert.deepEqual(ar, { left: edge + PILL_GAP, mid: 62 }, 'rtl: right of the round buttons');
            assert.equal(pillDock({ bar: barOf(1280), items: rtabs, pillWidth: PILL, viewWidth: 1280, rtl: true }), null, 'rtl: no round buttons');
            assert.equal(pillDock({ bar: barOf(900), items: [...tabs, ...round(786)].map((r) => rect(900 - r.right, 900 - r.left, r.top, r.bottom)), pillWidth: PILL, viewWidth: 900, rtl: true }), null, 'rtl: never over the tabs');
            assert.match(read('player/shell.css'), /@media not all and \(hover: hover\) and \(pointer: fine\) \{\s*html\[dir="rtl"\] \.p-switch \{/, 'rtl: the mirrored corner is for phones only');
        }
        assert.match(js, /side\.querySelectorAll\('button, a, \[class\*="brand"\]'\)/, 'the name counts as what stands on the bar');

        // The bar closed up: Music's (theme.css) as Kaona Video's own (901 to 1120 px), from the same 1160 px in both.
        const theme = read('src/theme.css');
        assert.match(theme, /html\[data-desk-layout='a'\] \.kaona,\s*html\[data-desk-layout='b'\] \.kaona \{[^}]*grid-template-columns: minmax\(0, 1fr\);/, 'the bar never makes the page wider than the window');
        const music = /@media \(max-width: (\d+)px\) \{\s*html\[data-desk-layout='a'\] \.kaona__side,\s*html\[data-desk-layout='b'\] \.kaona__side \{ padding-left: 20px; padding-right: 20px; \}([\s\S]*?)\n\}/.exec(theme);
        assert.ok(music, 'theme.css closes up the bar of a and b');
        assert.match(music[2], /\.kaona__side > \.brand \.brand__name \{ display: none; \}/, 'the name goes, the orb stays');
        assert.match(music[2], /\.kaona__side > \.nav > \.nav__item \{ padding: 0 9px; font-size: 14px; \}/);
        const frame = read('player/frame-boot.js');
        const video = /@media \(min-width: 1121px\) and \(max-width: (\d+)px\) \{ html\[data-kp-desk="1"\] \.kaona\[data-nav="barre"\] > \.kaona__side \{ gap: 12px; padding-left: 20px; padding-right: 20px; \} html\[data-kp-desk="1"\] \.kaona\[data-nav="barre"\] \.nav-brand__name \{ display: none; \} html\[data-kp-desk="1"\] \.kaona\[data-nav="barre"\] \.nav-tab \{ padding: 8px 9px; font-size: 14px; \} \}/.exec(frame);
        assert.ok(video, 'frame-boot.js closes up Kaona Video’s bar from further up');
        assert.equal(music[1], video[1], 'both modes from the same width');
        const videoTheme = path.join(VIDEO_DIR, 'src/theme.css');
        if (fs.existsSync(videoTheme)) {
            const own = /@media \(min-width: 901px\) and \(max-width: 1120px\) \{([\s\S]*?)\n\}/.exec(fs.readFileSync(videoTheme, 'utf8'));
            assert.ok(own, 'Kaona Video’s own narrow bar, 901 to 1120 px');
            const body = squash(own[1]);
            for (const decl of ['gap: 12px;', 'padding-left: 20px;', 'padding-right: 20px;', 'display: none;', 'padding: 8px 9px;', 'font-size: 14px;']) assert.ok(body.includes(decl), `Kaona Video: ${decl}`);
        }
        // Kaolu Player's window is never narrower than Kaona Video's least: at 900 px Video left its bar for its phone
        // layout (tabs at the bottom, no window buttons; its bar is from 901 px).
        let least = 920;
        const videoConf = path.join(VIDEO_DIR, 'src-tauri/tauri.conf.json');
        if (fs.existsSync(videoConf)) least = JSON.parse(fs.readFileSync(videoConf, 'utf8')).app.windows[0].minWidth;
        assert.ok(least >= 901);
        for (const os of ['windows', 'linux', 'macos']) {
            const win = JSON.parse(read(`src-tauri/tauri.player.${os}.conf.json`)).app.windows[0];
            assert.ok(win.minWidth >= least, `${os}: minWidth ${win.minWidth} (Kaona Video's ${least})`);
        }
    });

    await test('Kaolu Player: the « null » Kaona Video writes for the phone’s missing bars leaves its player (« nullnullnull »)', () => {
        const kids = [];
        const node = (props) => Object.assign({ get nextSibling() { return kids[kids.indexOf(this) + 1] || null; } }, props);
        const theater = { get firstChild() { return kids[0] || null; }, removeChild(c) { kids.splice(kids.indexOf(c), 1); } };
        kids.push(node({ nodeType: 1, name: 'stage' }), node({ nodeType: 3, data: 'null' }), node({ nodeType: 3, data: 'null' }), node({ nodeType: 1, name: 'bar' }), node({ nodeType: 3, data: 'null' }), node({ nodeType: 3, data: 'nullité' }));
        const f = webkitFrame({ mode: 'video', theater });
        assert.equal(f.win.__kaonaFrameBoot.nullText, true);
        assert.deepEqual(kids.map((k) => k.name || k.data), ['stage', 'bar', 'nullité'], 'at start');
        kids.splice(1, 0, node({ nodeType: 3, data: 'null' }));
        for (const cb of f.observers) cb([]);
        assert.deepEqual(kids.map((k) => k.name || k.data), ['stage', 'bar', 'nullité'], 'at each drawing of the player');
        // Music has no player of Kaona Video's.
        assert.equal(webkitFrame({ mode: 'music', theater }).win.__kaonaFrameBoot.nullText, undefined);
    });

    await test('Kaolu Player on the Mac: its own configuration, Kaona Video’s player and the test build’s folder', () => {
        const conf = JSON.parse(read('src-tauri/tauri.player.macos.conf.json'));
        const player = JSON.parse(read('src-tauri/tauri.player.conf.json'));
        const music = JSON.parse(read('src-tauri/tauri.macos.conf.json'));
        const win = conf.app.windows[0];
        assert.equal(win.title, 'Kaolu Player');
        // The rights holder, one name everywhere: « Lucas Moreau (Kaonaya) », in the Mac's
        // NSHumanReadableCopyright in both Mac configs (tauri.macos.conf.json is merged first, Kaolu Player's own over
        // it) and the Linux .deb's Maintainer, which tauri-bundler takes from Cargo.toml's authors before the
        // publisher. The Windows publisher stays Kaonaya: the NSIS installer keeps its registry key under it.
        assert.equal(conf.bundle.copyright, '© Lucas Moreau (Kaonaya)');
        assert.equal(music.bundle.copyright, '© Lucas Moreau (Kaonaya)');
        assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).bundle.copyright, '© Lucas Moreau (Kaonaya)');
        assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).bundle.publisher, 'Kaonaya');
        assert.match(read('src-tauri/Cargo.toml'), /^authors = \["Lucas Moreau \(Kaonaya\)( <[^>]+>)?"\]\r?$/m, 'the .deb Maintainer');
        assert.match(read('NOTICE'), /^Copyright \(C\) 2026 Lucas Moreau \(Kaonaya\)\r?$/m);
        assert.equal(win.transparent, true, 'mpv draws under the page');
        assert.equal(win.titleBarStyle, 'Overlay', 'the page’s own bar, as Kaona Music on the Mac');
        assert.equal(JSON.parse(read('src-tauri/tauri.conf.json')).app.macOSPrivateApi, true, 'a transparent window on the Mac needs it, in the base config (tauri-build checks it against Cargo.toml)');
        assert.match(read('src-tauri/Cargo.toml'), /^tauri = \{[^\n]*"macos-private-api"/m, 'and its feature');
        assert.equal(conf.mainBinaryName, 'kaolu-player', 'not Kaona Music’s kaona-app');
        assert.deepEqual(conf.plugins.updater.endpoints, ['https://updates.example.com/v1/updates/player/{{target}}/{{arch}}/{{current_version}}?bundle={{bundle_type}}'], 'its own updates');
        assert.ok(conf.bundle.icon.every((p) => p.startsWith('icons-player/')), 'its own icon');
        assert.ok(conf.bundle.icon.includes('icons-player/icon.icns'));
        // libmpv and its libraries where mpv.rs looks (Contents/Resources/lib); the third-party notices and the
        // licence texts beside them.
        assert.deepEqual(conf.bundle.resources, { 'lib/*': 'lib/', '../THIRD-PARTY-NOTICES.md': 'THIRD-PARTY-NOTICES.md', '../NOTICE': 'NOTICE', '../licenses/*': 'licenses/' });
        assert.deepEqual(conf.bundle.fileAssociations[0].ext, music.bundle.fileAssociations[0].ext, 'the audio files Kaona Music opens');
        assert.equal(conf.bundle.fileAssociations[0].rank, 'Alternate', 'offered, never taken from the user’s choice');
        assert.equal(conf.bundle.macOS.hardenedRuntime, true, 'notarized as Kaona Music is');
        // No exception to the hardened runtime: mpv's Lua scripts, whose LuaJIT it kills, are not loaded
        // on the Mac (vendor-video.mjs, load-scripts=no; Kaona Video uses none).
        assert.equal(conf.bundle.macOS.entitlements, undefined);
        const vendor = read('scripts/vendor-video.mjs');
        for (const name of ['load-scripts', 'load-auto-profiles', 'load-select', 'load-osd-console', 'load-stats-overlay', 'ytdl']) assert.ok(vendor.includes(`'${name}'`), `mpv on the Mac: ${name}=no`);
        const rust = read('src-tauri/src/video.rs');
        assert.match(rust, /#\[cfg\(target_os = "macos"\)\]\s*#\[path = "mac_film\.rs"\]\s*mod mac_render;/, 'mpv draws in a view under the page, Kaolu Player’s own');
        for (const name of ['lgtv', 'mpv', 'screen_sync', 'winmove']) assert.match(rust, new RegExp('#\\[cfg\\(any\\(windows, target_os = "macos", target_os = "linux"\\)\\)\\]\\s*#\\[path = "\\.\\./video-src/' + name + '\\.rs"\\]\\s*mod ' + name + ';'), `${name}: a computer’s (Windows, the Mac, Linux)`);
        assert.match(rust, /#\[cfg\(windows\)\]\s*#\[path = "\.\.\/video-src\/veille\.rs"\]/, 'the television’s watcher stays Windows’');
        assert.match(read('scripts/vendor-video.mjs'), /\['screen_sync\.rs', 'winmove\.rs', 'lgtv\.rs'\]/, 'vendored, without Kaona Video’s mac_render.rs');
        const lib = read('src-tauri/src/lib.rs');
        assert.match(lib, /macos::hide_traffic_lights\(window\);[\s\S]{0,200}video::redraw\(\);/, 'a new size draws mpv’s view again');
        // Films timed on the screen (15 Nov.): a display link only tells mpv each refresh, a thread of
        // ours draws (under CGL's lock, as Apple's GLEssentials), mpv knows the refresh rate; a repeated
        // frame is not swapped again unless mpv interpolates.
        const film = read('src-tauri/src/mac_film.rs');
        const refresh = film.slice(film.indexOf('unsafe extern "C" fn on_refresh'), film.indexOf('fn render_loop'));
        assert.match(refresh, /report\(swap\.ctx\)/, 'each refresh told to mpv');
        assert.doesNotMatch(refresh, /draw\(|FILM\.lock/, 'no drawing on the display link: a refresh it overran was lost to mpv');
        assert.match(film, /\.name\("kaona-film"\.into\(\)\)\.spawn\(render_loop\)/, 'a drawing thread of its own');
        assert.match(film, /static SWAP_INTERVAL: AtomicI32 = AtomicI32::new\(0\);/, 'a swap that does not wait for the screen');
        assert.match(film, /let repeat = !again\s*&& !INTERPOLATION\.load/, 'repeats kept when mpv interpolates');
        assert.ok(film.includes('b"interpolation\\0"') && film.includes('mpv_observe_property'), 'interpolation followed by a client of its own');
        for (const name of ['CVDisplayLinkStart', 'CVDisplayLinkStop', 'mpv_render_context_report_swap', 'display-fps-override', 'CGLLockContext']) assert.ok(film.includes(name), `mac_film.rs: ${name}`);
        for (const name of ['attach', 'detach', 'redraw', 'moved']) assert.match(film, new RegExp(`pub fn ${name}\\(`), `mac_film.rs: ${name}, as mpv.rs and video.rs call it`);
        assert.match(lib, /tauri::WindowEvent::Moved\(_\) => video::moved\(\)/, 'another screen, maybe another refresh rate');
        // The test build's folder: debug builds only, a test identifier only.
        assert.match(lib, /#\[cfg\(all\(target_os = "macos", debug_assertions\)\)\]\s*mod essai;/);
        const essai = read('src-tauri/src/essai.rs');
        assert.match(essai, /if !app\.config\(\)\.identifier\.ends_with\("\.essai"\) \{\s*return;/, 'never the installed Kaolu Player');
        // Kaolu Player is the main player (Lucas, 13 Nov.): the installed app takes kaona:// on the Mac too, a test
        // build never; the audio files are only offered.
        assert.match(rust, /pub fn take_links\(app: &tauri::AppHandle\) \{[\s\S]{0,200}if app\.config\(\)\.identifier != "fr\.lucasmoreau\.kaonaplayer" \{\s*return;/);
        assert.match(lib, /#\[cfg\(target_os = "macos"\)\]\s*video::take_links\(app\.handle\(\)\);/);
        assert.deepEqual(conf.plugins['deep-link'].desktop.schemes, ['kaoluplayer', 'kaoplayer', 'kaona']);
        // The Mac's icon on Apple's grid (make-mac-icon.py player), from the Windows icon's source.
        assert.ok(fs.existsSync(path.join(ROOT, 'src-tauri/icons-player/app-icon.png')));
    });

    await test('Kaolu Player: Tauri’s page globals are renamed by one rule, in shell-lib.js and in frame-boot.js', () => {
        assert.equal(tauriAlias('window.__TAURI_INTERNALS__.invoke'), 'window.__KP_TAURI_INTERNALS__.invoke');
        assert.equal(tauriAlias('"__TAURI_EVENT_PLUGIN_INTERNALS__"in window'), '"__KP_TAURI_EVENT_PLUGIN_INTERNALS__"in window');
        for (const kept of ['__TAURI_TO_IPC_KEY__', '__TAURI__', '__TAURI_INVOKE_KEY__', 'isTauri', '__TAURI_INTERNALS_', 'TAURI_INTERNALS__']) assert.equal(tauriAlias(kept), kept, `${kept} stays`);
        const once = tauriAlias('a.__TAURI_INTERNALS__;b.__TAURI_EVENT_PLUGIN_INTERNALS__;c.__TAURI_TO_IPC_KEY__');
        assert.equal(once, 'a.__KP_TAURI_INTERNALS__;b.__KP_TAURI_EVENT_PLUGIN_INTERNALS__;c.__TAURI_TO_IPC_KEY__');
        assert.equal(tauriAlias(once), once, 'renaming twice changes nothing');
        const text = read('player/frame-boot.js');
        const cut = /\/\/ <tauri-alias>[^\n]*\n([\s\S]*?)\/\/ <\/tauri-alias>/.exec(text);
        assert.ok(cut, 'the copy is between its two marks');
        assert.equal(squash(cut[1]), squash(tauriAlias.toString()), 'same lines');
        assert.deepEqual(TAURI_ALIAS_PLATFORMS, ['windows', 'android']);
    });

    await test('Kaolu Player: Réglages of a phone, said by one rule in shell-lib.js and in frame-boot.js', () => {
        const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
        const android = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36';
        const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
        const tv = 'Mozilla/5.0 (Linux; Android 14; Google TV Streamer) AppleWebKit/537.36 Leanback';
        assert.equal(phoneSettings(iphone, 5, false), true);
        assert.equal(phoneSettings(android, 5, false), true);
        assert.equal(phoneSettings(mac, 5, false), true, 'an iPad says it is a Mac, with fingers');
        assert.equal(phoneSettings(mac, 0, false), false);
        assert.equal(phoneSettings(android, 5, true), false, 'with a mouse: the computer’s row');
        assert.equal(phoneSettings(tv, 0, false), false);
        assert.equal(phoneSettings('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10, false), false);
        const text = read('player/frame-boot.js');
        const cut = /\/\/ <phone-settings>[^\n]*\n([\s\S]*?)\/\/ <\/phone-settings>/.exec(text);
        assert.ok(cut, 'the copy is between its two marks');
        assert.equal(squash(cut[1]), squash(phoneSettings.toString()), 'same lines');
        // Each app draws its own page of a phone, from the one set of lines, only where the frame says it.
        assert.match(read('player/phone-set.js'), /dataset\.kpPhone === '1'/);
        for (const f of ['src/app/views.js', 'video/src/app/app.js']) assert.match(read(f), /onPhoneSettings\(\)/, f);
    });

    await test('Kaolu Player: on Windows the frame’s app asks for the renamed globals and finds the shell’s bridge there', async () => {
        const m = tauriParent();
        const own = { plugins: {} };
        const music = runFrameBoot({ pathname: '/music/index.html', parent: m.parent, own, alias: true });
        assert.deepEqual({ ...music.__kaonaFrameBoot }, { mode: 'music', tauri: true, alias: true });
        assert.equal(music.__TAURI_INTERNALS__, own, 'Tauri’s own bridge is left where it is');
        assert.equal(Object.getPrototypeOf(music.__KP_TAURI_INTERNALS__), m.base, 'the shell’s bridge under the renamed name');
        assert.equal(await music.__KP_TAURI_INTERNALS__.invoke('platform_info'), 'answer:platform_info');
        assert.equal(music.__KP_TAURI_EVENT_PLUGIN_INTERNALS__, m.parent.__TAURI_EVENT_PLUGIN_INTERNALS__, 'the events are the shell’s too');
        assert.ok(!('__KP_TAURI_TO_IPC_KEY__' in music) && !('kaonaPlayer' in music), 'only Tauri’s globals');

        const v = tauriParent();
        const video = runFrameBoot({ pathname: '/video/index.html', parent: v.parent, own: {}, alias: true });
        assert.deepEqual({ ...video.__kaonaFrameBoot }, { mode: 'video', tauri: true, alias: true });
        assert.equal(await video.__KP_TAURI_INTERNALS__.invoke('mpv_status'), 'answer:plugin:video|mpv_status');
        await video.__KP_TAURI_INTERNALS__.invoke('plugin:sql|load', { db: 'sqlite:kaona-video.db' });
        assert.deepEqual(v.calls.map((c) => c.cmd), ['plugin:video|mpv_status', 'plugin:sql|load']);

        // A window of its own with the same scripts (the mini-player): its own bridge under those names.
        const mini = runFrameBoot({ pathname: '/music/mini.html', own, alias: true });
        assert.deepEqual({ ...mini.__kaonaFrameBoot }, { mode: 'music', tauri: false, alias: true });
        assert.equal(mini.__KP_TAURI_INTERNALS__, own);
        // The same tag with no Tauri above (the built page opened in a browser): nothing to give.
        const web = runFrameBoot({ pathname: '/music/index.html', parent: { kaonaPlayer: {} }, alias: true });
        assert.deepEqual({ ...web.__kaonaFrameBoot }, { mode: 'music', tauri: false, alias: true });
        assert.ok(!('__KP_TAURI_INTERNALS__' in web));
    });

    await test('Kaolu Player’s AppImage carries what plays sound: GStreamer’s modules, and an FFmpeg without its GPL parts', async () => {
        const linux = JSON.parse(read('src-tauri/tauri.player.linux.conf.json')).bundle.linux;
        assert.equal(linux.appimage.bundleMediaFramework, true, 'without the modules, a song opened freezes the pages');
        assert.equal(linux.appimage.files['/usr/share/doc/kaona-sound/SOURCE.txt'], '/opt/kaona-sound/SOURCE.txt', 'the sources of its FFmpeg, named inside');
        for (const p of ['alsa', 'plugins-base', 'plugins-good']) {
            const doc = `/usr/share/doc/gstreamer1.0-${p}/copyright`;
            assert.equal(linux.appimage.files[doc], doc, `the licence of the modules of gstreamer1.0-${p}`);
        }
        const image = read('scripts/linux/Dockerfile');
        assert.match(image, /^ENV GSTREAMER_PLUGINS_DIR=\/opt\/kaona-sound\/plugins\r?$/m, 'the modules chosen, not all of the system’s');
        assert.doesNotMatch(image, /--enable-(gpl|nonfree)|gstreamer1\.0-(libav|plugins-ugly)/, 'never Ubuntu’s FFmpeg, a GPL build');
        assert.match(image, /CONFIG_GPL 0\$' config\.h && grep -q '\^#define CONFIG_NONFREE 0\$'/, 'the image is refused otherwise');
        assert.match(read('scripts/linux-player.mjs'), /--bundles appimage \$\{confs\} \$\{appimage\} && \$\{sound\}/, 'each AppImage built is read again (appimage-sound.sh)');
        assert.match(read('THIRD-PARTY-NOTICES.md'), /^## Son de l'AppImage Linux — GStreamer/m);
    });

    await test('Kaolu Player on Linux: frame-boot.js does the work of Tauri’s title-bar script in each frame, and gives Video its window buttons and edges', async () => {
        assert.deepEqual(TITLEBAR_PLATFORMS, ['linux', 'macos']);
        assert.equal(bootTag(), '<script src="/frame-boot.js"></script>');
        assert.equal(bootTag({ alias: true }), '<script src="/frame-boot.js" data-tauri-alias></script>');
        assert.equal(bootTag({ titlebar: true }), '<script src="/frame-boot.js" data-kp-titlebar></script>');
        const linux = JSON.parse(read('src-tauri/tauri.player.linux.conf.json'));
        assert.equal(linux.mainBinaryName, 'kaolu-player', 'its own program, beside Kaona Music’s kaona-app');
        assert.deepEqual(linux.bundle.resources, { '../THIRD-PARTY-NOTICES.md': 'THIRD-PARTY-NOTICES.md', '../NOTICE': 'NOTICE', '../licenses/*': 'licenses/' }, 'the notices installed (libmpv is the system’s)');
        assert.equal(linux.app.windows[0].decorations, false, 'no title bar of the system’s, as Kaona Music on Linux');
        assert.equal(linux.bundle.linux.deb.desktopTemplate, 'linux/kaolu-player.desktop', 'its own desktop entry, not Kaona Music’s');
        assert.match(read('src-tauri/linux/kaolu-player.desktop'), /^Name=Kaolu Player$/m);
        // Kaolu Player is the main player on Linux too (Lucas, 14 Nov.: « Oui, comme Windows »): its desktop entry
        // declares kaona:// and the audio files Kaona Music opens, and the installed app takes them at its start.
        assert.deepEqual(linux.plugins['deep-link'].desktop.schemes, ['kaoluplayer', 'kaoplayer', 'kaona'], 'kaoluplayer:// and the older two open Kaolu Player');
        const musicLinux = JSON.parse(read('src-tauri/tauri.linux.conf.json'));
        assert.deepEqual(linux.bundle.fileAssociations, musicLinux.bundle.fileAssociations, 'the audio files Kaona Music opens, by their MIME types');
        assert.match(read('src-tauri/linux/kaolu-player.desktop'), /^Exec=\{\{exec\}\} %U$/m, 'a link or the songs opened, as arguments');
        assert.match(read('src-tauri/linux/kaolu-player.desktop'), /^\{\{#if mime_type\}\}\r?\nMimeType=\{\{mime_type\}\}\r?\n\{\{\/if\}\}$/m, 'the types in the entry');
        const linuxRs = read('src-tauri/src/linux.rs');
        assert.match(linuxRs, /pub fn take_kaona_types\(config_dir: std::path::PathBuf\)/);
        assert.match(linuxRs, /if launched\.is_none\(\) \|\| launched != std::env::current_exe\(\)/, 'the installed Kaolu Player only, never a build beside it');
        assert.match(linuxRs, /\["kaona", "kaolu player", "kaolu-player", "kao player", "kao-player"\]\.iter\(\)\.any\(\|ours\| id\.starts_with\(ours\)\)/, 'taken from Kaona Music, from itself or nothing, never from another player');
        assert.match(linuxRs, /if takes\(current\.as_deref\(\)\) && !\(scheme && mine\) \{/, 'an audio type written even when the desktop picks Kaolu Player by itself');
        assert.match(read('src-tauri/src/lib.rs'), /if linux::is_player\(\) \{[\s\S]{0,400}linux::take_kaona_types\(dir\);/);
        assert.ok(linux.bundle.icon.every((p) => p.startsWith('icons-player/')), 'its own icon');
        assert.deepEqual(linux.plugins.updater.endpoints, ['https://updates.example.com/v1/updates/player/{{target}}/{{arch}}/{{current_version}}?bundle={{bundle_type}}'], 'its own updates');

        // A frame of the player on a computer, as WebKitGTK leaves it: the shell's bridge only.
        const frame = (mode, { titlebar = true } = {}) => {
            const calls = [];
            const base = {};
            Object.defineProperty(base, 'invoke', { value: (cmd, args) => { calls.push({ cmd, args }); return Promise.resolve(/is_(maximized|fullscreen)$/.test(cmd) ? false : null); } });
            const parent = { kaonaPlayer: {} };
            Object.defineProperty(parent, '__TAURI_INTERNALS__', { value: base });
            const listeners = (box) => (type, fn, opts) => { (box[type] || (box[type] = [])).push({ fn, capture: opts === true || !!(opts && opts.capture) }); };
            const element = (tagName = 'DIV', { attrs = {}, matches = [], parentNode = null } = {}) => {
                const classes = new Set();
                const el = {
                    nodeType: 1, tagName, style: {}, dataset: {}, children: [], textContent: '', innerHTML: '', parentNode,
                    classList: { add: (...c) => c.forEach((x) => classes.add(x)), remove: (...c) => c.forEach((x) => classes.delete(x)), toggle: (c, on) => { if (on === undefined ? !classes.has(c) : on) classes.add(c); else classes.delete(c); }, contains: (c) => classes.has(c) },
                    getAttribute: (n) => (n in attrs ? attrs[n] : null), hasAttribute: (n) => n in attrs, setAttribute: (n, v) => { attrs[n] = String(v); }, removeAttribute: (n) => { delete attrs[n]; },
                    matches: (sel) => sel.split(',').some((one) => { const x = one.trim(); return matches.includes(x) || (/^\.[\w-]+$/.test(x) && String(el.className || '').split(/\s+/).includes(x.slice(1))); }),
                    closest: (sel) => { for (let at = el; at; at = at.parentNode) if (at.matches(sel)) return at; return null; },
                    append: (...kids) => kids.forEach((k) => { k.parentNode = el; el.children.push(k); }),
                    appendChild: (k) => { el.append(k); return k; },
                    addEventListener: listeners(attrs.__on = {}),
                    querySelector: () => null, querySelectorAll: () => [],
                };
                return el;
            };
            const docOn = {};
            const winOn = {};
            const body = element('BODY');
            const bar = mode === 'video' ? element('DIV', { matches: ['.k-winbar'], parentNode: body }) : null;
            const doc = {
                documentElement: element('HTML'), head: element('HEAD'), body, readyState: 'complete',
                currentScript: { hasAttribute: (n) => titlebar && n === 'data-kp-titlebar' },
                createElement: (tag) => element(String(tag).toUpperCase()),
                getElementById: () => null, querySelectorAll: () => [],
                querySelector: (sel) => (sel === '.k-winbar' ? bar : null),
                addEventListener: listeners(docOn),
            };
            const win = {
                location: { pathname: `/${mode}/index.html`, search: '', hash: '', replace() {} },
                history: { pushState() {}, replaceState() {}, back() {}, forward() {}, go() {}, length: 1 },
                document: doc, parent, innerWidth: 1280, innerHeight: 820,
                matchMedia: (q) => ({ matches: /pointer: fine/.test(q), addEventListener() {}, addListener() {} }),
                addEventListener: listeners(winOn), setTimeout: () => 0, clearTimeout() {},
            };
            win.window = win;
            vm.runInNewContext(read('player/frame-boot.js'), win, { filename: 'frame-boot.js' });
            // A press, as WebKit delivers it: the window's capturing listeners, then the document's.
            const press = (target, { detail = 1, button = 0, x = 400, y = 15, ancestors = [] } = {}) => {
                const e = { button, detail, clientX: x, clientY: y, target, stopped: false, prevented: false, composedPath: () => [target, ...ancestors, body] };
                e.preventDefault = () => { e.prevented = true; };
                e.stopPropagation = () => { e.stopped = true; };
                e.stopImmediatePropagation = () => { e.stopped = true; };
                for (const l of winOn.mousedown || []) if (l.capture && !e.stopped) l.fn(e);
                for (const l of docOn.mousedown || []) if (!e.stopped) l.fn(e);
                return e;
            };
            const tick = () => new Promise((r) => setImmediate(r));
            return { win, calls, press, element, bar, body, tick, cmds: () => calls.map((c) => c.cmd) };
        };

        const music = frame('music');
        assert.equal(music.win.__kaonaFrameBoot.titlebar, true);
        const winbar = music.element('DIV', { attrs: { 'data-tauri-drag-region': '' } });
        music.press(winbar);
        music.press(winbar, { detail: 2 });
        assert.deepEqual(music.cmds(), ['plugin:window|start_dragging', 'plugin:window|internal_toggle_maximize'], 'drag, then a double click maximizes');
        const before = music.calls.length;
        music.press(music.element('BUTTON'), { ancestors: [winbar] });
        music.press(music.element('SPAN'), { ancestors: [winbar] });
        music.press(winbar, { button: 2 });
        music.press(winbar, { detail: 3 });
        const off = music.element('DIV', { attrs: { 'data-tauri-drag-region': 'false' } });
        music.press(music.element('SPAN'), { ancestors: [off, music.element('DIV', { attrs: { 'data-tauri-drag-region': 'deep' } })] });
        assert.equal(music.calls.length, before, 'a button, a child of a bare region, a right click, a triple click: no drag');
        music.press(music.element('SPAN'), { ancestors: [music.element('DIV', { attrs: { 'data-tauri-drag-region': 'deep' } })] });
        assert.equal(music.cmds().at(-1), 'plugin:window|start_dragging', '« deep »: anywhere inside');
        assert.equal(music.body.classList.contains('has-winctl'), false, 'Kaona Music draws its own buttons');

        // Kaona Video's page leaves its bars unmarked on Linux: the band and the top bar's empty parts drag.
        const video = frame('video');
        await video.tick();
        const ctl = video.bar.children.find((k) => k.className === 'k-winbtns k-winbar__ctl');
        assert.ok(ctl, 'the window buttons, in Kaona Video’s band');
        assert.deepEqual(ctl.children.map((b) => b.className), ['k-winbtn k-winbtn--ctl k-winbtn--min', 'k-winbtn k-winbtn--ctl k-winbtn--max', 'k-winbtn k-winbtn--ctl k-winbtn--close']);
        assert.equal(video.body.classList.contains('has-winctl'), true, 'Kaona Video’s own style for them');
        ctl.children[0].getAttribute('__on').click[0].fn();
        ctl.children[2].getAttribute('__on').click[0].fn();
        assert.deepEqual(video.cmds().filter((c) => !/is_(maximized|fullscreen)$/.test(c)), ['plugin:window|minimize', 'plugin:window|close']);
        video.press(video.bar);
        const side = video.element('NAV', { matches: ['.kaona[data-nav="barre"] > .kaona__side'] });
        video.press(side);
        video.press(video.element('BUTTON'), { ancestors: [side] });
        assert.deepEqual(video.cmds().filter((c) => /dragging$/.test(c)), ['plugin:window|start_dragging', 'plugin:window|start_dragging'], 'the band and the bar, not its buttons');
        const edge = video.press(video.element('DIV'), { x: 2, y: 400 });
        // The page's objects are of its own realm (vm): compared as plain data.
        const plainData = (v) => JSON.parse(JSON.stringify(v));
        assert.deepEqual(plainData(video.calls.at(-1)), { cmd: 'plugin:window|start_resize_dragging', args: { value: 'West' } });
        assert.ok(edge.stopped && edge.prevented, 'the page does not get the press');
        video.press(video.element('DIV'), { x: 1279, y: 819 });
        assert.deepEqual(plainData(video.calls.at(-1).args), { value: 'SouthEast' }, 'a corner');
        const n = video.calls.length;
        video.press(ctl.children[2], { x: 1279, y: 2 });
        assert.equal(video.calls.length, n, 'never over the window’s buttons');

        // Elsewhere (no attribute: Windows, the iPhone), nothing of this.
        const plain = frame('video', { titlebar: false });
        await plain.tick();
        plain.press(plain.bar);
        plain.press(plain.element('DIV', { attrs: { 'data-tauri-drag-region': '' } }));
        assert.equal(plain.win.__kaonaFrameBoot.titlebar, undefined);
        assert.deepEqual(plain.cmds(), []);
        assert.equal(plain.bar.children.length, 0);
    });

    await test('Kaolu Player: the Home of each mode, as each app’s router reads its hash', () => {
        for (const hash of ['', '#', '#/', '#/home', '#/home?', '#/home?k=', '#/home?x=1']) assert.equal(isMusicHome(hash), true, `music home: « ${hash} »`);
        for (const hash of ['#/home?k=album', '#/home?x=1&k=artist', '#/library', '#/library?f=album', '#/album/12', '#/settings', '#/queue', '#/home/extra', '#/sources?spotify=retour']) assert.equal(isMusicHome(hash), false, `not music home: « ${hash} »`);
        for (const hash of ['', '#', '#/', undefined, null]) assert.equal(isVideoHome(hash), true, `video home: « ${hash} »`);
        for (const hash of ['#/item/s/1', '#/library/s/v', '#/film/603', '#/decouvrir', '#/play/s/1', '#/reglages']) assert.equal(isVideoHome(hash), false, `not video home: « ${hash} »`);
        assert.equal(isHome('music', '#/'), true);
        assert.equal(isHome('video', '#/home'), false, 'Kaona Video has no #/home');
        assert.equal(isHome('music', '#/item/s/1'), false);
    });

    await test('Kaolu Player: « Bande originale » is offered when a film was seen to its end, never for an episode', () => {
        const film = { title: 'Drive', subtitle: '2011', duration: 6000, position: 5700 };
        assert.equal(soundtrackOffer(film), 'Drive');
        assert.equal(soundtrackOffer({ ...film, position: 3000 }), null, 'closed halfway');
        assert.equal(soundtrackOffer({ ...film, duration: 1400, position: 1390 }), null, 'too short for a film');
        assert.equal(soundtrackOffer({ ...film, subtitle: 'Severance · S02E03' }), null, 'an episode');
        assert.equal(soundtrackOffer({ ...film, title: 'Saison 2 Épisode 4' }), null);
        assert.equal(soundtrackOffer({ ...film, title: '' }), null);
        assert.equal(soundtrackOffer(null), null);
        const shellJs = read('player/shell.js');
        assert.match(shellJs, /const title = soundtrackOffer\(nativeSeen\);\s*nativeSeen = null;\s*if \(title\) offerSoundtrack\(\{ title \}\);/, 'asked when the film closes');
    });

    await test('Kaolu Player: the pill shows on the Home of the mode on screen, never over a film', () => {
        assert.equal(pillVisible({ mode: 'music', hash: '#/home' }), true);
        assert.equal(pillVisible({ mode: 'music', hash: '#/home?k=album' }), false);
        assert.equal(pillVisible({ mode: 'music', hash: '#/album/3' }), false);
        assert.equal(pillVisible({ mode: 'music', hash: '', videoPlaying: true }), true, 'a film behind does not hide it over the music');
        assert.equal(pillVisible({ mode: 'video', hash: '#/' }), true);
        assert.equal(pillVisible({ mode: 'video', hash: '' }), true, 'a frame not loaded yet: a way back');
        assert.equal(pillVisible({ mode: 'video', hash: '#/', videoPlaying: true }), false);
        assert.equal(pillVisible({ mode: 'video', hash: '#/item/s/1' }), false);
        // A computer: in the title bar, on every screen, never over a film.
        assert.equal(pillVisible({ mode: 'music', hash: '#/album/3', desktop: true }), true);
        assert.equal(pillVisible({ mode: 'video', hash: '#/item/s/1', desktop: true }), true);
        assert.equal(pillVisible({ mode: 'video', hash: '#/', videoPlaying: true, desktop: true }), false);
        // Lucas, 13 nov.: the pill showed over the queue's tab of the « now playing » screen.
        assert.equal(pillVisible({ mode: 'music', hash: '#/home', covered: true }), false, 'a sheet, the player or the drawer over Home');
        assert.equal(pillVisible({ mode: 'music', hash: '#/home', covered: false }), true, 'and it comes back');
        assert.equal(pillVisible({ mode: 'music', hash: '#/album/3', covered: false }), false);
        assert.deepEqual(pillLabels('fr-FR'), { music: 'Musique', video: 'Vidéo', group: 'Mode de Kaolu Player' });
        assert.deepEqual(pillLabels('fr'), pillLabels('FR-ca'));
        for (const lang of ['en-US', 'de', 'fro', '', undefined]) assert.deepEqual({ ...pillLabels(lang), group: 0 }, { music: 'Music', video: 'Video', group: 0 }, `« ${lang} »`);
    });

    await test('Kaolu Player: each native name goes to its frame, __kaonaCast to the mode on screen', () => {
        assert.deepEqual(MODES, ['music', 'video']);
        assert.equal(MODE_KEY, 'kaona:player:mode');
        assert.equal(SELFTEST_KEY, 'kaona:player:selftest');
        assert.deepEqual(MUSIC_NAMES, ['kaona', '__kaonaAudio', '__kaonaDownloaded', '__kaonaNet', '__kaonaVideoThere', '__kaonaAppLang', '__kaonaData', '__kaonaLocale', '__kaonaLevel', '__kaonaOutputChanged', '__kaonaNetStats', 'kaonaBack', '__kaonaFx', '__kaonaFxWantsFile', '__kaonaShuffleBy', '__kaonaOutputInfo', '__kaonaFolders', '__kaonaStretch', '__kaonaStride', '__kaonaNativeNext', '__kaonaSpotify']);
        assert.deepEqual(VIDEO_NAMES, ['kaonaVideo', '__kaonaRemoteMessage', '__kaonaPlaybackError', '__kaonaTvPicture', '__kaonaVideoFallback', '__kaonaVideoFolders']);
        assert.deepEqual(BOTH_NAMES, ['__kaonaCast']);
        const all = [...MUSIC_NAMES, ...VIDEO_NAMES, ...BOTH_NAMES];
        assert.equal(new Set(all).size, all.length, 'no name twice');
        for (const mode of MODES) {
            for (const n of MUSIC_NAMES) assert.equal(routeTarget(n, mode), 'music');
            for (const n of VIDEO_NAMES) assert.equal(routeTarget(n, mode), 'video');
            assert.equal(routeTarget('__kaonaCast', mode), mode);
        }
        assert.equal(routeTarget('kaonaPlayer', 'music'), null);
        assert.equal(normalMode('video'), 'video');
        for (const v of ['music', '', null, undefined, 'Video', 'tv']) assert.equal(normalMode(v), 'music');
        // What Kaona Music's iPhone side calls on the page is all routed.
        const apple = path.join(ROOT, 'src-tauri/gen/apple/Sources');
        if (fs.existsSync(apple)) {
            const called = new Set();
            const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.(swift|m|mm)$/.test(e.name)) for (const m of fs.readFileSync(p, 'utf8').matchAll(/\b(__kaona[A-Za-z]+)\b/g)) called.add(m[1]); } };
            walk(apple);
            for (const n of called) assert.ok(routeTarget(n, 'music'), `${n} (called by the native code) has a frame`);
        }
    });

    await test('Kaolu Player: the self-test’s helpers (asked by ?selftest=1 or the stored switch, never hanging)', async () => {
        assert.equal(wantsSelfTest('?selftest=1', null), true);
        assert.equal(wantsSelfTest('?a=b&selftest=1', null), true);
        assert.equal(wantsSelfTest('?selftest=0', null), false);
        assert.equal(wantsSelfTest('', 'on'), true);
        assert.equal(wantsSelfTest('', 'off'), false);
        assert.equal(wantsSelfTest(undefined, undefined), false);
        // A test build (build-player.mjs --selftest) asks for it in /player-build.json.
        assert.equal(buildWantsSelfTest({ selftest: true }), true);
        for (const b of [null, undefined, {}, { selftest: false }, { selftest: 'true' }, { selftest: 1 }, 'selftest', true]) assert.equal(buildWantsSelfTest(b), false, JSON.stringify(b));
        assert.match(read('player/shell.js'), /fetch\('\/player-build\.json'\)[\s\S]*buildWantsSelfTest\(build\) \? runSelfTest\(\)/, 'the shell reads the build’s flag at start');
        assert.match(read('scripts/build-player.mjs'), /if \(flag\('--selftest'\)\) build\.selftest = true;/);
        // window.kaona is the page's <div id="kaona"> until main.js has set the app there.
        assert.equal(isAppObject({ nodeType: 1, id: 'kaona' }), false, 'the element of that name is not the app');
        assert.equal(isAppObject({ player: {} }), true);
        for (const v of [undefined, null, '', 0, 'kaona']) assert.equal(isAppObject(v), false);
        assert.equal(await withTimeout(Promise.resolve(3), 50), 3);
        assert.equal(await withTimeout(4, 50), 4);
        await assert.rejects(withTimeout(new Promise(() => {}), 20, 'no answer'), /no answer \(20 ms\)/);
        await assert.rejects(withTimeout(Promise.reject(new Error('refused')), 50), /refused/);
        assert.deepEqual(plain({ a: 1, f() {}, u: undefined }), { a: 1 });
        assert.equal(plain(undefined), null);
        const loop = {}; loop.self = loop;
        assert.equal(typeof plain(loop), 'string');
    });

    await test('Kaolu Player: the shell’s page has no inline script nor style, and its frames are as agreed', () => {
        const html = read('player/index.html');
        assert.ok(html.includes('<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">'));
        assert.ok(!/<style\b/i.test(html) && !/\sstyle\s*=/i.test(html), 'no inline style (style-src \'self\')');
        assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline handler');
        const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
        assert.deepEqual(scripts.map((s) => [/\bsrc="([^"]+)"/.exec(s[1])?.[1], s[2].trim()]), [['/shell.js', '']], 'one script, external');
        assert.match(html, /<link rel="stylesheet" href="\/shell\.css"/);
        assert.match(html, /<iframe id="frame-music"[^>]*\bsrc="\/music\/index\.html"[^>]*\ballow="autoplay; fullscreen; picture-in-picture; encrypted-media"[^>]*\ballowfullscreen[^>]*><\/iframe>/);
        assert.ok(!html.includes('frame-video'), 'Kaona Video’s frame is made at its first use');

        const js = read('player/shell.js');
        assert.match(js, /el\.id = 'frame-' \+ m;[\s\S]*el\.setAttribute\('allow', ALLOW\);[\s\S]*el\.src = SRC\[m\] \+ hash;/, 'the same frame, permissions before its address');
        assert.match(js, /const ALLOW = 'autoplay; fullscreen; picture-in-picture; encrypted-media';/);
        assert.match(js, /video: '\/video\/index\.html'/);
        assert.ok(!/innerHTML|cssText|setAttribute\('style'|insertAdjacentHTML|\beval\(|new Function/.test(js), 'nothing the CSP would refuse');
        for (const word of ["'kaona:mode'", "'kaona-native'", "'--native-tabbar-h'", "'player-selftest'", "'widget_update'", "'plugin:event|listen'", "'plugin:event|emit'", "'plugin:event|unlisten'", "'plugin:sql|load'", "'plugin:sql|select'", "'platform_info'", 'window.kaonaPlayer = kaonaPlayer']) assert.ok(js.includes(word), `shell.js has ${word}`);
        assert.match(js, /import \{[\s\S]*\} from '\.\/shell-lib\.js';/);

        const css = read('player/shell.css');
        const rule = (sel) => { const m = new RegExp(sel.replace(/[.[\]]/g, '\\$&') + '\\s*\\{([^}]*)\\}').exec(css); assert.ok(m, `shell.css has ${sel}`); return squash(m[1]); };
        const frame = rule('.p-frame');
        for (const decl of ['position: fixed;', 'inset: 0;', 'width: 100%;', 'height: 100%;', 'border: 0;']) assert.ok(frame.includes(decl), `.p-frame ${decl}`);
        const hidden = rule('.p-frame.is-hidden');
        assert.ok(hidden.includes('visibility: hidden;') && hidden.includes('pointer-events: none;') && !hidden.includes('display'), 'hidden, never display: none');
        const pill = rule('.p-switch');
        for (const decl of ['top: calc(var(--k-sa-top, env(safe-area-inset-top, 0px)) + 6px);', 'right: calc(16px + var(--k-sa-right, env(safe-area-inset-right, 0px)));', 'border-radius: 999px;', 'background: linear-gradient(160deg, rgba(255, 255, 255, 0.07), rgba(255, 255, 255, 0.015));', 'backdrop-filter: blur(18px) saturate(1.6);']) assert.ok(pill.includes(decl), `.p-switch ${decl}`);
        const seg = rule('.p-switch__seg');
        for (const decl of ['min-width: 72px;', 'font-size: 13px;', 'font-weight: 600;']) assert.ok(seg.includes(decl), `.p-switch__seg ${decl}`);
        assert.match(css, /html, body \{[^}]*background: #0b0c10;/);
        assert.match(css, /html, body \{[^}]*margin: 0;/);
    });

    await test('Kaolu Player: inside the player, Kaona Music leaves out its own « Musique | Vidéo » (iPhone and Windows)', () => {
        const host = read('src/hosts/host-tauri.js');
        assert.match(host, /const inPlayer = \(\(\) => \{ try \{ return window\.parent !== window && !!window\.parent\.kaonaPlayer; \} catch \{ return false; \} \}\)\(\);/);
        assert.match(host, /\.\.\.\(!inPlayer && info\.os === 'windows' && !info\.mobile \? \{\s*appSwitch: \{/);
        assert.match(host, /\.\.\.\(inPlayer \? \{\} : info\.os === 'ios' \? \{ appSwitch: iosAppSwitch\(/);
        assert.equal(host.match(/appSwitch:/g).length, 2, 'no other way in');
        assert.match(read('.gitignore'), /^dist-player\/\r?$/m);
    });

    await test('Kaolu Player: Réglages is one page in one language over the two frames (Lucas, 25 Nov.)', () => {
        // The language chosen (kaona:locale, Music's i18n.js) before the last one Music said, before the system's.
        assert.equal(SUITE_LOCALE_KEY, 'kaona:locale');
        assert.equal(startLocale({ setting: 'fr', cached: 'en', system: 'en-US' }), 'fr');
        assert.equal(startLocale({ setting: 'auto', cached: 'de', system: 'en-US' }), 'de');
        assert.equal(startLocale({ setting: 'auto', system: 'en-US' }), 'en');
        assert.equal(startLocale({ setting: null, cached: null, system: 'pt-BR' }), 'pt');
        assert.equal(startLocale({ setting: 'xx', system: 'he' }), 'en');
        for (const loc of SHELL_LOCALES) assert.ok(shellStrings(loc).settings, `${loc}.settings`);
        assert.equal(shellStrings('fr').settings, 'Réglages');
        assert.equal(shellStrings('en').settings, 'Settings');
        // Each rubric's frame, shown once it draws that rubric.
        assert.equal(settingsFrame('general'), 'music');
        assert.equal(settingsFrame('music'), 'music');
        assert.equal(settingsFrame('video'), 'video');
        assert.equal(settingsDrawn({ rubric: 'video', hash: '#/home', head: 'video', desk: true }), false, 'not its settings yet');
        assert.equal(settingsDrawn({ rubric: 'video', hash: '#/settings', head: null, desk: true }), false, 'its row of rubrics not drawn yet');
        assert.equal(settingsDrawn({ rubric: 'video', hash: '#/settings', head: 'video', desk: true }), true);
        assert.equal(settingsDrawn({ rubric: 'general', hash: '#/settings', head: 'music', desk: true }), false, '« Musique » is not « Général »');
        assert.equal(settingsDrawn({ rubric: 'general', hash: '#/settings?tab=general', head: 'general', desk: true }), true);
        assert.equal(settingsDrawn({ rubric: 'music', hash: '#/settings?tab=general', head: 'general', desk: true }), false);
        assert.equal(settingsDrawn({ rubric: 'music', hash: '#/settings?tab=video', head: 'video', desk: true }), false, '« Vidéo » is not « Musique »');
        assert.equal(musicSettingsRubric('#/settings?tab=video'), 'video');
        assert.equal(settingsDrawn({ rubric: 'music', hash: '#/settings', title: true }), true, 'neither a computer nor a phone: its title drawn');
        assert.equal(settingsDrawn({ rubric: 'music', hash: '#/settings', title: false }), false);
        // A frame loaded again: never Video while it shows Réglages, nor under a film; Music never on screen.
        assert.equal(reloadNow('video', { mode: 'video', settingsOpen: true }), false);
        assert.equal(reloadNow('video', { mode: 'music', settingsOpen: true }), true, 'hidden: at once, before it is shown');
        assert.equal(reloadNow('video', { mode: 'video', settingsOpen: false }), true);
        assert.equal(reloadNow('video', { mode: 'music', film: true }), false);
        assert.equal(reloadNow('music', { mode: 'music' }), false);
        assert.equal(reloadNow('music', { mode: 'video', sounding: true }), false);
        assert.equal(reloadNow('music', { mode: 'video', settingsOpen: true }), true);

        const shellJs = read('player/shell.js');
        // Shown once drawn, not in the same moment as its route is set.
        assert.match(shellJs, /function revealSettings\(rubric, ticket, wait, seq\) \{[\s\S]*?if \(!settingsOrigin \|\| ticket !== settingsTicket \|\| seq !== modeSeq\) \{\s*if \(ticket === settingsTicket\) settingsComing = null;\s*return;/, 'not shown once Réglages was left');
        assert.match(shellJs, /settingsShownIn\(rubric\)/);
        assert.match(shellJs, /startLocale\(\{ setting: localStorage\.getItem\(SUITE_LOCALE_KEY\)/);
        assert.match(shellJs, /reloadNow\('video', \{ mode, settingsOpen: !!settingsOrigin, film: filmShowing\(\) \}\)/);
        const boot = read('player/frame-boot.js');
        assert.match(boot, /addEventListener\('kaona:shell-lang', deskSoon\)/);
        assert.match(boot, /var retitleVideoSettings = function \(title\)/);
    });

    await test('Kaolu Player: the shell’s words are in Kaona Music’s languages, and it follows Music’s (no language of its own)', () => {
        assert.deepEqual([...SHELL_LOCALES].sort(), [...LANGS].sort(), 'the shell’s languages are Kaona Music’s');
        const keys = Object.keys(shellStrings('en'));
        for (const loc of SHELL_LOCALES) {
            const s = shellStrings(loc);
            assert.deepEqual(Object.keys(s).sort(), [...keys].sort(), `${loc}: the same lines as English`);
            for (const k of keys) assert.ok(typeof s[k] === 'string' && s[k].length > 0, `${loc}.${k}`);
        }
        assert.equal(shellLocale('pt-BR'), 'pt');
        assert.equal(shellLocale('zh_Hans'), 'zh');
        assert.equal(shellLocale('he'), 'en', 'a language Music has not: English, never a mirrored screen');
        assert.equal(shellLocale(''), 'en');
        assert.equal(shellStrings('he'), shellStrings('en'));
        assert.equal(LANG_CACHE_KEY, 'kaona:player:lang');

        const shellJs = read('player/shell.js');
        assert.ok(!/documentElement\.(lang|dir)\s*=/.test(shellJs), 'no frame’s lang or dir is written');
        // Arabic, Music's one right-to-left language (24 Nov.): the shell's own controls follow it (shell.css
        // html[dir="rtl"]), and that is the only direction it writes.
        assert.deepEqual(shellJs.match(/\.dir\s*=(?!=).*/g), [".dir = shellLang === 'ar' ? 'rtl' : 'ltr';"], 'right to left for Arabic only');
        assert.ok(!/setItem\('kaona:locale'/.test(shellJs) && !/'ui:lang'/.test(shellJs), 'no language setting written by the shell');
        assert.ok(!/OLD_KEYS = \[[^\]]*'kaona:locale'/.test(shellJs), 'the shell keeps the kaona:locale of Music');
        const appJs = read('src/app/app.js');
        assert.match(appJs, /parentShell\.setLanguage\(getLang\(\)\);/);
        assert.match(appJs, /onLangChange\(\(code\) => \{ try \{ parentShell\.setLanguage\(code\); \}/);
        const views = read('src/app/views.js');
        assert.ok(!/playerShell\.(setLocale|localeOptions|getLocaleSetting)/.test(views), '« Général » has Music’s own language row');
        assert.equal(views.match(/langRow\(\)/g).length, 2, 'one row, in « Général » and in Kaona Music alone');
        // iOS's Réglages offer the same languages (zh is zh-Hans there), and an iPhone starts in portrait.
        const yml = read('src-tauri/gen/apple/project.yml');
        const listed = /CFBundleLocalizations: \[([^\]]*)\]/.exec(yml)[1].split(',').map((x) => x.trim().replace('zh-Hans', 'zh'));
        assert.deepEqual(listed.sort(), [...LANGS].sort());
        assert.match(yml, /UISupportedInterfaceOrientations:\r?\n\s+- UIInterfaceOrientationPortrait\r?\n\s+#/, 'portrait alone for an iPhone');

        assert.deepEqual(SETTINGS_RUBRICS, ['general', 'music', 'video']);
        assert.equal(isMusicSettings('#/settings'), true);
        assert.equal(isMusicSettings('#/settings?tab=general'), true);
        assert.equal(isMusicSettings('#/home'), false);
        assert.equal(isVideoSettings('#/settings'), true);
        assert.equal(isVideoSettings('#/movies'), false);
        assert.equal(isSettingsRoute('music', '#/settings?tab=general'), true);
        assert.equal(isSettingsRoute('video', '#/settings'), true);
        assert.equal(musicSettingsRubric('#/settings'), 'music');
        assert.equal(musicSettingsRubric('#/settings?tab=general'), 'general');
        assert.equal(musicSettingsRubric('#/home'), null);
    });

    await test('Kaolu Player (iOS): a notification touched opens Video on its screen; the background check is declared', () => {
        // The screen a notification asks for: a route of Kaona Video's router, nothing else.
        for (const ok of ['#/item/nas/abc123', '#/film/603', '#/serie/1396', '#/demandes', '#/', '#/item/jf-1.2/0a1b-2c3d']) assert.equal(videoRoute(ok), ok, ok);
        for (const bad of ['', null, undefined, 42, 'item/nas/abc', '#item', '/video/index.html#/x', 'https://ailleurs.example/#/x', '#//ailleurs.example/x', '#/a b', '#/a"b', "#/a'b", '#/<x>', 'javascript:alert(1)', '#/' + 'x'.repeat(301)]) assert.equal(videoRoute(bad), '', String(bad));
        const shellJs = read('player/shell.js');
        assert.match(shellJs, /if \(detail\.type === 'notif-open' \|\| detail\.type === 'notif'\) askPendingNotification\(\);/);
        assert.match(shellJs, /postMessage\(\{ op: 'pending' \}\)/);
        assert.match(shellJs, /const hash = videoRoute\(route\);\r?\n\s+if \(!hash\) return false;/, 'the route is checked before it reaches the frame');
        assert.match(shellJs, /setMode\(normalMode\(storedMode\)\);\r?\n[^\n]*\r?\naskPendingNotification\(\);/, 'asked at a cold start, over the mode restored');
        // iOS wakes the app for it (BGAppRefreshTask): the identifier and « fetch », in project.yml and in the
        // Info.plist Xcode builds with (written by « xcodegen generate » from project.yml).
        const yml = read('src-tauri/gen/apple/project.yml');
        const plist = read('src-tauri/gen/apple/kaona-app_iOS/Info.plist');
        assert.match(yml, /UIBackgroundModes: \[[^\]]*\bfetch\b[^\]]*\]/);
        assert.match(yml, /BGTaskSchedulerPermittedIdentifiers: \[[^\]]*"\$\(PRODUCT_BUNDLE_IDENTIFIER\)\.nouveautes"[^\]]*\]/);
        assert.match(plist, /<key>UIBackgroundModes<\/key>\s*<array>[\s\S]*?<string>fetch<\/string>[\s\S]*?<\/array>/);
        assert.match(plist, /<key>BGTaskSchedulerPermittedIdentifiers<\/key>\s*<array>[\s\S]*?<string>\$\(PRODUCT_BUNDLE_IDENTIFIER\)\.nouveautes<\/string>[\s\S]*?<\/array>/);
        // Every identifier declared needs its handler before the launch ends, and the notifications' delegate
        // too (a touch on a notification with the app closed): both from kaona_launch, before the app starts.
        const swift = read('src-tauri/gen/apple/Sources/kaona-app/KaonaTogether.swift');
        assert.match(swift, /public func kaonaLaunch\(\) \{[\s\S]*?KaonaNotifications\.shared\.launch\(\)[\s\S]*?\r?\n\}/);
        assert.match(swift, /taskId = \(Bundle\.main\.bundleIdentifier \?\? "fr\.lucasmoreau\.kaonaplayer"\) \+ "\.nouveautes"/);
        const launch = /func launch\(\) \{([\s\S]*?)\r?\n    \}/.exec(swift)[1];
        assert.match(launch, /UNUserNotificationCenter\.current\(\)\.delegate = self/);
        assert.match(launch, /BGTaskScheduler\.shared\.register\(forTaskWithIdentifier: taskId/);
        // The secrets go to the keychain, on this device only, and never to the journal or the App Group.
        const notif = swift.slice(swift.indexOf('final class KaonaNotifications'));
        assert.match(notif, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
        assert.ok(!/kaonaDir\(\)|kaonaGroupId/.test(notif), 'nothing of it in the App Group');
        for (const line of notif.split(/\r?\n/).filter((l) => /\blog\(/.test(l))) assert.ok(!/secret|auth\b|token\b/.test(line.replace(/setSecret\([^)]*\)/g, '')), 'no secret in a journal line: ' + line.trim());
        assert.match(notif, /origin\.protocol == \(page\.scheme \?\? ""\), origin\.host == host, origin\.port == \(page\.port \?\? 0\)/, 'the page’s channel answers the app’s own pages only');
        assert.ok(!/content\.sound/.test(notif), 'silent');
    });

    await test('Kaolu Player: Réglages opens on « Général » from every button, and is left for the mode it was opened from', async () => {
        // Opened from Video, « Général » is Music's page: Home or a back returns to Video, a page chosen there stays.
        assert.equal(leavesForVideo({ origin: 'video', hash: '#/home', before: '#/albums' }), true);
        assert.equal(leavesForVideo({ origin: 'video', hash: '#/albums', before: '#/albums' }), true, 'a back');
        assert.equal(leavesForVideo({ origin: 'video', hash: '#/profile', before: '#/home' }), false);
        assert.equal(leavesForVideo({ origin: 'music', hash: '#/home', before: null }), false);
        assert.equal(leavesForVideo({ origin: 'video', hash: '#/home' }), false, 'Music’s frame was not lent');
        for (const [tab, route] of Object.entries(VIDEO_TAB_ROUTES)) assert.equal(videoRoute(route), route, tab);
        const shellJs = read('player/shell.js');
        for (const ev of ['hashchange', 'popstate']) assert.ok(shellJs.includes(`w.addEventListener('${ev}', routeChanged[m]);`), ev);
        assert.match(shellJs, /const routeChanged = \{ music: \(\) => onFrameRouteChange\('music'\), video: \(\) => onFrameRouteChange\('video'\) \};/);
        assert.match(shellJs, /function onFrameRouteChange\(from = mode\) \{[\s\S]{0,1100}?\n    if \(from !== mode\) \{ refreshChrome\(\); return; \}/, 'the hidden frame leaves nothing');
        assert.match(shellJs, /detail\.id === 'settings' \|\| \(targetMode === 'video' && detail\.id === 'sources'\)\) \{\r?\n\s+openSettings\('general'\);/, 'the iPhone’s bar');
        // From one rubric to another nothing empties: Music's cards stay under « Vidéo » till Video's are laid over them,
        // and Video's till Music has drawn the rubric asked for.
        const viewsJs = fs.readFileSync(new URL('../src/app/views.js', import.meta.url), 'utf8');
        const swapRubric = new Function(`${viewsJs.match(/export (function swapRubric[\s\S]*?\n\})/)[1]}\nreturn swapRubric;`)();
        const sheet = (rubric) => { const p = { dataset: { rubric }, kset: null, querySelector: () => p.kset }; p.kset = { replaceWith: (n) => { p.kset = n; } }; return p; };
        const [page, films, general] = [sheet('music'), sheet('video'), sheet('general')];
        const cards = page.kset;
        assert.equal(swapRubric(page, films), true);
        assert.deepEqual([page.dataset.rubric, page.kset === cards], ['video', true], 'the cards stay');
        assert.equal(swapRubric(page, general), true);
        assert.deepEqual([page.dataset.rubric, page.kset === general.kset], ['general', true]);
        assert.match(shellJs, /if \(sheet && sheet\.dataset\.rubric !== rubric\) return false;/, 'the cards drawn, not only their tab');
        assert.match(shellJs, /if \(mode === 'video'\) settingsComing = r;\r?\n\s+goSettingsRoute\(r\);/, 'chosen, never taken for a « back »');
        // One layout on the sheet, whatever an earlier version kept.
        const { deskLayout } = await import('../src/app/desk-layout.js');
        assert.equal(deskLayout(), 'a');
        // « Back » from « Vidéo » laid over Music's page: Music's own rubric, Video's frame off the screen.
        assert.match(shellJs, /laid && !settingsComing && musicSettingsRubric\(frameHash\('music'\)\) !== 'video'\) \{[\s\S]{0,260}?showFrame\('music'\);/);
        // Light with Music, whatever theme Video had, and its own again after.
        const el = (v) => ({ v, getAttribute() { return this.v; }, setAttribute(_, x) { this.v = x; }, removeAttribute() { this.v = null; } });
        const src = shellJs.slice(shellJs.indexOf('let themeSaved'), shellJs.indexOf('function copyAccent()'));
        const copyLight = new Function(`${src}\nreturn copyLight;`)();
        for (const own of [null, 'dynamic']) {
            const [music, films] = [el('light'), el(own)];
            copyLight(music, films);
            assert.equal(films.v, 'light');
            music.v = null;
            copyLight(music, films);
            assert.equal(films.v, own);
        }
        // Kaona Video's buttons: none goes to its own settings by itself but through goNav (the TV, and Video alone).
        const video = read('video/src/app/app.js');
        assert.match(video, /if \(hash === '#\/settings' && !platform\.tv\) \{[\s\S]{0,260}?shell\.openSettings\('general'\)/);
        assert.match(video, /onClick: \(\) => goNav\(t\.hash\)/);
        assert.match(video, /'aria-label': 'Réglages', onClick: \(\) => goNav\('#\/settings'\)/);
        assert.match(video, /if \(nativeTabHashes\[id\]\) goNav\(nativeTabHashes\[id\]\);/);
    });

    await test('Kaolu Player: Kaona Music alone keeps its tabs as they were (the native bar and its rules are the player’s)', () => {
        const appJs = read('src/app/app.js');
        assert.match(appJs, /const inPlayer = \(\(\) => \{ try \{ return window\.parent !== window && !!window\.parent\.kaonaPlayer; \} catch \{ return false; \} \}\)\(\);/);
        assert.match(appJs, /if \(inPlayer && key === 'settings' && route\.raw !== '\/settings\?tab=general'\) \{ openGeneralSettings\(\); return; \}/);
        assert.match(appJs, /if \(current !== key\) \{\r?\n\s+go\(lastOfTab\[key\] \|\| path, \{ restore: true \}\);/);
        assert.match(appJs, /if \(!inPlayer \|\| !platform\.mobile \|\| platform\.os !== 'ios' \|\| !handler\) return;/);
        assert.match(appJs, /if \(inPlayer && platform\.mobile && platform\.os === 'ios'\) \{\r?\n\s+window\.addEventListener\('kaona-native'/);
        assert.ok(!/setLang:/.test(read('src/main.js')), 'main.js as before');
    });

    await test('Kaolu Player: a server’s row from one database to the other (example values)', () => {
        const mSrv = musicServer({ id: 'jf-1', url: JF_PUBLIC + '/' });
        const vMapped = musicServerToVideo(mSrv, JF_LAN + '/');
        assert.equal(vMapped.url, JF_PUBLIC);
        assert.equal(vMapped.fallback_url, JF_LAN);
        assert.equal(vMapped.user_id, 'uid-42');
        assert.equal(jellyfinServerKey(mSrv), jellyfinServerKey(vMapped));
        const backToM = videoServerToMusic(vMapped);
        assert.equal(backToM.row.salt, 'uid-42');
        assert.equal(backToM.spareUrl, JF_LAN);
        assert.equal(normalizeServerUrl('HTTPS://JELLYFIN.EXAMPLE.COM:8920///'), JF_PUBLIC);
        assert.equal(sameJellyfinUser({ salt: 'AB-CD' }, { user_id: 'abcd' }), true);
        assert.equal(sameJellyfinUser({ salt: 'a', username: 'x' }, { user_id: 'b', username: 'x' }), false, 'the id says, not the name');
        assert.equal(sameJellyfinUser({ salt: '', username: 'Lucas' }, { user_id: 'b', username: 'lucas ' }), true);
        const vt = musicThemeToVideo({ mode: 'oled', accent: 'purple', livingCover: true, livingOpacity: 0.7 });
        assert.deepEqual(vt, { id: 'oled', accent: '#9b8cff', livingCover: true, livingIntensity: 0.7, cardTint: true });
        assert.equal(musicThemeToVideo({ mode: 'dark', accent: 'kaona' }).id, 'default');
        assert.ok(tokenMark('abc') && tokenMark('abc') === tokenMark('abc') && tokenMark('abc') !== tokenMark('abd') && !tokenMark('abc').includes('abc'));
        assert.equal(tokenMark(''), '');
    });

    await test('Kaolu Player sync, Kaolu Account: a sign-out in Music sticks; Video’s own profile is never touched nor copied', async () => {
        const mine = { token: 'T1', user: { id: 'u1', email: 'a@example.com' }, expiresAt: 1, signedInAt: 1 };
        // Signed in in Music, Video has no Jellyfin server: the session reaches Video.
        const w = fakeWorld({ music: { settings: { [SESSION]: mine } } });
        let r = await w.run({ boot: true });
        assert.equal(r.ok, true);
        assert.deepEqual(w.video.settings[SESSION], mine);
        assert.equal(r.videoChanged, true);
        assert.equal(r.musicChanged, false);
        await w.settle();
        // Sign-out in Music: gone from Video too, and nothing brings it back.
        delete w.music.settings[SESSION];
        r = await w.run();
        assert.equal(w.video.settings[SESSION], undefined);
        assert.equal(r.musicWrites, 0);
        await w.settle();
        // Video, still running, writes its copy again: removed again, Music stays signed out.
        w.video.settings[SESSION] = mine;
        r = await w.run();
        assert.equal(w.video.settings[SESSION], undefined);
        assert.equal(w.music.settings[SESSION], undefined, 'the sign-out sticks');
        assert.equal(w.music.writes, 0, 'Music’s database was never written');
        // Video opens its own profile from its Jellyfin token: kept, never copied into Music.
        const own = { token: 'TV', user: { id: 'u9' }, jellyfin: { serverId: 'srv', userId: 'uid-42', admin: true, localServerId: 's1' } };
        w.video.settings[SESSION] = own;
        r = await w.run({ boot: true });
        assert.equal(r.wrote, 0);
        assert.equal(w.music.settings[SESSION], undefined);
        assert.deepEqual(w.video.settings[SESSION], own);
        // The user signs in again in Music (another token): Video’s profile keeps its `jellyfin` field.
        w.music.settings[SESSION] = { ...mine, token: 'T2' };
        r = await w.run();
        assert.equal(r.wrote, 0);
        assert.deepEqual(w.video.settings[SESSION], own, 'the jellyfin field is preserved');
        assert.ok(!JSON.stringify(w.memo).includes('T2') && !JSON.stringify(w.memo).includes('TV'), 'no token in the memo');

        // A plain session in Video that is not Music’s: Music’s replaces it. One made in Video while
        // Music never had any (first run): it goes to Music.
        const w2 = fakeWorld({ music: { settings: { [SESSION]: mine } }, video: { settings: { [SESSION]: { token: 'OLD', user: { id: 'u1' } } } } });
        await w2.run();
        assert.deepEqual(w2.video.settings[SESSION], mine);
        await w2.settle();
        const w3 = fakeWorld({ video: { settings: { [SESSION]: { token: 'TP', user: { id: 'u3' } } } } });
        r = await w3.run({ boot: true });
        assert.equal(w3.music.settings[SESSION].token, 'TP');
        assert.equal(r.musicChanged, true);
        await w3.settle();
        // The device is somebody's (Music notes whose): only that person's session goes to Music from Video.
        for (const [user, goes] of [[{ id: 'u3' }, true], [{ id: 'u4', email: ' A@Example.com' }, true], [{ id: 'u4', email: 'b@example.com' }, false], [{ id: 'u4' }, false]]) {
            const w4 = fakeWorld({ music: { settings: { 'account:owner': 'u3', 'account:ownerEmail': 'a@example.com' } }, video: { settings: { [SESSION]: { token: 'TP', user } } } });
            r = await w4.run({ boot: true });
            assert.equal(r.musicChanged, goes);
            assert.equal(!!w4.music.settings[SESSION], goes);
            assert.equal(w4.video.settings[SESSION].token, 'TP');
            await w4.settle();
        }
    });

    await test('Kaolu Player sync, Kaolu Account: Video with a Jellyfin server opens its own profile first; Music’s session only when it cannot', async () => {
        const mine = { token: 'T1', user: { id: 'u1' } };
        const w = fakeWorld({ music: { settings: { [SESSION]: mine }, servers: [musicServer()] } });
        // The app starts: the server goes to Video, the session waits for Video’s own attempt.
        let r = await w.run({ boot: true, videoLoaded: false });
        assert.equal(w.video.servers.length, 1);
        assert.equal(w.video.settings[SESSION], undefined);
        assert.equal(r.waitingForVideo, true);
        r = await w.settle({ videoLoaded: true });
        assert.equal(r.waitingForVideo, true);
        // Video is up and still signed out after its delay (not its server, or it did not answer): Music’s session.
        r = await w.run({ videoLoaded: true, videoSettled: true });
        assert.deepEqual(w.video.settings[SESSION], mine);
        assert.equal(r.videoChanged, true);
        await w.settle({ videoLoaded: true, videoSettled: true });
        // A start soon after: the copy stays. A start later: taken back before Video starts, it tries again.
        w.now += PROFILE_RETRY_MS - 1000;
        r = await w.run({ boot: true, videoLoaded: false });
        assert.equal(r.wrote, 0);
        w.now += 2000;
        r = await w.run({ boot: true, videoLoaded: false });
        assert.equal(w.video.settings[SESSION], undefined, 'taken back: Video may open its own profile');
        // Never under a running Video (only at the app’s start, before its frame).
        w.video.settings[SESSION] = mine;
        w.now += PROFILE_RETRY_MS + 1;
        r = await w.run({ boot: false, videoLoaded: true, videoSettled: true });
        assert.equal(r.wrote, 0);
        // This time Video opened its profile: nothing more is ever done to it.
        w.video.settings[SESSION] = { token: 'TV', user: { id: 'u1' }, jellyfin: { admin: true } };
        w.now += PROFILE_RETRY_MS + 1;
        r = await w.run({ boot: true, videoLoaded: false });
        assert.equal(r.wrote, 0);
        assert.equal(w.video.settings[SESSION].jellyfin.admin, true);
    });

    await test('Kaolu Player, Video: an address that leads elsewhere is put right in Music’s Sources; a sign-in made in Video all the same is a row of its own, and stays', async () => {
        // The whole of Video (video/scripts/server-refusal-hour.mjs): its card, its button, its form.
        const video = (way) => {
            const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(new URL('../video/scripts/server-refusal-hour.mjs', import.meta.url)), way, 'player'], { encoding: 'utf8', timeout: 60000 });
            assert.equal(r.status, 0, r.stderr);
            return JSON.parse(r.stdout.trim().split('\n').pop());
        };
        const OLD = 'https://autre.example.com';
        const NEW = 'https://ailleurs.example.com';
        for (const way of ['motdepasse', 'code']) {
            const said = video(way);
            const w = fakeWorld({ music: { servers: said.avant.map(({ user_id: salt, fallback_url, ...s }) => ({ ...s, salt })) }, video: { servers: said.avant } });
            await w.run({ boot: true });
            await w.settle();
            w.video.servers = said.apres;
            for (let n = 0; n < 2; n++) {
                await w.run();
                for (const [tab, rows] of [['Video', w.video.servers], ['Music', w.music.servers]]) {
                    const at = rows.map((s) => `${s.url} ${s.token}`);
                    assert.ok(!at.includes(`${OLD} nouveau`), `${way}, ${tab}: the new session stays with its own address (${at.join(', ')})`);
                    assert.equal(at.filter((x) => x === `${NEW} nouveau`).length, 1, `${way}, ${tab}: ${at.join(', ')}`);
                    assert.equal(at.filter((x) => x === `${OLD} tok`).length, 1, `${way}, ${tab}: ${at.join(', ')}`);
                }
            }
            await w.settle();
            // Put right in Music afterwards: nothing keeps the old address, on either side.
            w.music.servers.find((s) => s.url === OLD).url = NEW;
            await w.run();
            await w.settle();
            assert.ok(![...w.music.servers, ...w.video.servers].some((s) => s.url === OLD), way);
            // What Video says leads to where the address is changed.
            assert.deepEqual(said.ouvre, [['music', '#/sources']]);
            assert.match(said.bouton, /Musique/);
            for (const text of [said.carte, ...said.sources]) {
                assert.ok(text.includes(NEW), text);
                assert.match(text, /Musique.*« Changer l’adresse »/, text);
            }
            assert.equal(said.sources.length, 1);
        }
    });

    await test('Kaolu Player sync, servers: by id, the address is Music’s (in place), the user is Video’s; a union at first run', async () => {
        const w = fakeWorld({ music: { servers: [musicServer()] } });
        await w.run({ boot: true });
        assert.deepEqual(w.video.servers.map((s) => [s.id, s.url, s.token, s.user_id]), [['s1', JF_LAN, 'jf-token-1', 'uid-42']]);
        await w.settle();
        // The address edited in Music: the Video row updated in place, by its id. No delete, no insert.
        w.music.servers[0].url = JF_PUBLIC;
        w.video.log.length = 0;
        await w.run();
        assert.deepEqual(w.video.log, ['update s1 url']);
        assert.equal(w.video.servers[0].url, JF_PUBLIC);
        await w.settle();
        // At the app’s start, with Video behind (its row still at the old address): Music is not put back.
        w.video.servers[0].url = JF_LAN;
        w.video.log.length = 0;
        await w.run({ boot: true });
        assert.equal(w.music.writes, 0, 'no run ever writes Music’s rows');
        assert.equal(w.music.servers[0].url, JF_PUBLIC);
        assert.deepEqual(w.video.log, ['update s1 url']);
        // Music’s spare address goes with it.
        w.music.settings['servers:spare'] = { s1: JF_LAN + '/' };
        await w.run();
        assert.equal(w.video.servers[0].fallback_url, JF_LAN);
        await w.settle();
        // Signed out in Music at another address: Video, still signed in, goes there after the sign-in only.
        const { token } = w.music.servers[0];
        Object.assign(w.music.servers[0], { url: 'https://other.example.org', token: '' });
        await w.run();
        assert.equal(w.video.servers[0].url, JF_PUBLIC);
        Object.assign(w.music.servers[0], { url: JF_PUBLIC, token });
        await w.run();
        await w.settle();

        // « Changer de profil » in Video: another user on the same row. Left alone.
        Object.assign(w.video.servers[0], { username: 'kid', user_id: 'uid-77', token: 'kid-token' });
        let r = await w.run();
        assert.equal(r.wrote, 0, 'a profile chosen in Video is not overwritten');
        // Music signs in again on its server (new token): not for another user’s row.
        w.music.servers[0].token = 'jf-token-2';
        r = await w.run();
        assert.equal(r.wrote, 0);
        assert.equal(w.video.servers[0].token, 'kid-token');
        // Video back on the same user with a token of its own: kept (Music’s did not change since).
        Object.assign(w.video.servers[0], { username: 'lucas', user_id: 'uid-42', token: 'video-own-token' });
        r = await w.run();
        assert.equal(r.wrote, 0);
        // Music’s token changes again: the same user’s row gets it.
        w.music.servers[0].token = 'jf-token-3';
        w.video.log.length = 0;
        await w.run();
        assert.deepEqual(w.video.log, ['update s1 token']);
        assert.equal(w.video.servers[0].token, 'jf-token-3');
        await w.settle();

        // First run, each side with a server the other has not, no memo: joined, nothing deleted.
        const u = fakeWorld({ music: { servers: [musicServer({ id: 'm1', url: 'https://a.example.net' })] }, video: { servers: [videoServer({ id: 'jf_b', url: 'https://b.example.net', fallback_url: JF_LAN })] } });
        await u.run({ boot: true });
        assert.deepEqual(u.music.servers.map((s) => s.id).sort(), ['jf_b', 'm1']);
        assert.deepEqual(u.video.servers.map((s) => s.id).sort(), ['jf_b', 'm1']);
        assert.equal(u.music.servers.find((s) => s.id === 'jf_b').salt, 'uid-42');
        assert.deepEqual(u.music.settings['servers:spare'], { jf_b: JF_LAN });
        assert.ok(![...u.music.log, ...u.video.log].some((l) => l.startsWith('delete') || l.startsWith('del ')));
        await u.settle();
        // An empty side at the app’s start (Music’s table empty, the memo lost): Video keeps its server, Music gets it.
        const e = fakeWorld({ video: { servers: [videoServer()] } });
        await e.run({ boot: true });
        assert.equal(e.video.servers.length, 1);
        assert.equal(e.music.servers.length, 1);
        await e.settle();
        // The same server added on both sides apart (other ids): paired by address and user, no double.
        const p = fakeWorld({ music: { servers: [musicServer({ url: JF_PUBLIC + '/' })] }, video: { servers: [videoServer({ url: JF_PUBLIC })] } });
        r = await p.run();
        assert.equal(r.wrote, 0);
        assert.equal(p.memo.servers.s1.v, 'jf_abc');
        // Same address, another user, other ids: two servers (never matched by the address alone).
        const d = fakeWorld({ music: { servers: [musicServer()] }, video: { servers: [videoServer({ user_id: 'uid-77', username: 'kid' })] } });
        await d.run();
        assert.equal(d.video.servers.length, 2);
        assert.equal(d.video.servers.find((s) => s.id === 'jf_abc').token, 'jf-token-v');
    });

    await test('Kaolu Player sync: a server Video gives Music comes with its music off; Music’s own rows keep theirs', async () => {
        const w = fakeWorld({ music: { servers: [musicServer({ id: 'm1', url: 'https://a.example.net' })], settings: { 'servers:musicOff': ['old'] } }, video: { servers: [videoServer({ id: 'jf_b', url: 'https://b.example.net' })] } });
        await w.run({ boot: true });
        assert.deepEqual(w.music.servers.map((s) => s.id).sort(), ['jf_b', 'm1']);
        assert.deepEqual(w.music.settings['servers:musicOff'], ['old', 'jf_b'], 'Video’s server off, Music’s own on, what was off stays');
        assert.ok(w.music.log.indexOf('set servers:musicOff') < w.music.log.indexOf('insert jf_b'), 'off before the row is there');
        await w.settle();
        // Turned on in Sources (taken off the list): left on, nothing offered again.
        w.music.settings['servers:musicOff'] = ['old'];
        await w.settle();
        assert.ok(!w.music.settings['servers:musicOff'].includes('jf_b'));
        // Nothing offered: the setting is not written.
        const q = fakeWorld({ music: { servers: [musicServer()] }, video: { servers: [videoServer()] } });
        await q.run({ boot: true });
        assert.equal(q.music.settings['servers:musicOff'], undefined);
    });

    await test('Kaolu Player sync: a server removed in Music leaves Video and is not offered back; a read that fails changes nothing', async () => {
        const w = fakeWorld({ music: { servers: [musicServer()] } });
        await w.run();
        await w.settle();
        w.music.servers = [];
        w.video.log.length = 0;
        await w.run();
        assert.deepEqual(w.video.log, ['delete s1']);
        await w.settle();
        // Video makes a row for that address again (from the account): Music is not given it back.
        w.video.servers.push(videoServer({ id: 'jf_again' }));
        let r = await w.run();
        assert.equal(r.musicWrites, 0);
        assert.equal(w.music.servers.length, 0);
        // Added again in Music: the two are one server again.
        w.music.servers.push(musicServer({ id: 's2' }));
        r = await w.run();
        assert.equal(r.wrote, 0);
        assert.equal(w.memo.servers.s2.v, 'jf_again');
        assert.deepEqual(w.memo.gone, []);

        // A read that fails, on either side: nothing written, the memo as it was.
        for (const side of ['music', 'video']) {
            const f = fakeWorld({ music: { settings: { [SESSION]: { token: 'T', user: { id: 'u' } } }, servers: [musicServer()] }, video: { servers: [videoServer({ id: 'jf_x', url: 'https://x.example.org' })] } });
            await f.run();
            const memo = JSON.stringify(f.memo);
            const counts = [f.music.writes, f.video.writes];
            // The worst case: the other side changed a lot meanwhile.
            f.music.servers = [];
            delete f.music.settings[SESSION];
            f[side].failRead = true;
            const res = await f.run();
            assert.equal(res.ok, false);
            assert.equal(res.stage, 'read');
            assert.deepEqual([f.music.writes, f.video.writes], counts, `${side} unreadable: nothing written`);
            assert.equal(JSON.stringify(f.memo), memo);
        }
        // Not a list for the rows is a failed read too (never « no server »).
        const g = fakeWorld({ video: { servers: [videoServer()] } });
        g.music.listServers = async () => null;
        assert.equal((await g.run()).ok, false);
        assert.equal(g.video.writes + g.music.writes, 0);

        // The theme: Music’s explicit choices only (cardTint is not pushed as Music’s default).
        const t = fakeWorld({ music: { settings: { 'theme:mode': 'oled' } } });
        await t.run();
        assert.deepEqual(t.video.settings, { 'theme:id': 'oled' });
        await t.settle();
        t.music.settings['theme:cardTint'] = true;
        const tr = await t.run();
        assert.equal(t.video.settings['theme:cardTint'], true);
        assert.equal(tr.videoChanged, false, 'a theme is no reason to load Video again');
        await t.settle();

        // The stores of shell.js: Music’s rows cannot be updated or deleted, the UPDATE’s columns are a fixed list.
        const shellJs = read('player/shell.js');
        assert.match(shellJs, /updateServer: \(\) => Promise\.reject\(/);
        assert.match(shellJs, /deleteServer: \(\) => Promise\.reject\(/);
        assert.match(read('player/server-secrets.js'), /const CHANGED_BY_SHELL = \['url', 'fallback_url', 'token'\];/);
        assert.ok(!/prefer/.test(shellJs));
    });

    await test('Kaolu Player history: each frame its own stack on the shared history; back at the bottom goes Home; the frames never rewind each other', () => {
        const { joint, make } = fakeFrames();
        const music = make('music');
        const video = make('video');
        music.location.hash = '#/album/1';
        video.location.hash = '#/item/s1/42';
        music.location.hash = '#/artist/2';
        assert.equal(music.history.length, 3);
        assert.equal(video.history.length, 2, 'its own entries, not the shared count');
        // Back in Video: Video’s previous screen, Music where it was.
        video.history.back();
        assert.equal(video.hash, '');
        assert.equal(music.hash, '#/artist/2');
        // Back in Music, twice, then once more at the bottom (on Home): nothing moves.
        music.history.back();
        assert.equal(music.hash, '#/album/1');
        music.history.back();
        assert.equal(music.hash, '');
        music.history.back();
        assert.equal(music.hash, '');
        assert.equal(video.hash, '');
        music.history.forward();
        assert.equal(music.hash, '#/album/1');
        music.history.go(1);
        assert.equal(music.hash, '#/artist/2');
        music.history.go(-2);
        assert.equal(music.hash, '');
        assert.equal(joint.nativeMoves, 0, 'the browser’s own back/forward/go are never called');
        assert.equal(joint.pushed.length, 3, 'a back adds nothing to the shared history');

        // pushState and replaceState are followed.
        music.history.pushState(null, '', '#/queue');
        assert.equal(music.history.length, 2);
        music.history.replaceState(null, '', '#/queue?x=1');
        music.history.back();
        assert.equal(music.hash, '');
        music.history.forward();
        assert.equal(music.hash, '#/queue?x=1');

        // A frame loaded again on a deep screen: back goes to ITS Home, once.
        const deepVideo = make('video', '#/item/s1/42');
        deepVideo.history.back();
        assert.equal(deepVideo.hash, '#/');
        assert.equal(deepVideo.app.changes, 1);
        deepVideo.history.back();
        assert.equal(deepVideo.hash, '#/');
        const deepMusic = make('music', '#/album/7');
        deepMusic.history.back();
        assert.equal(deepMusic.hash, '#/home');
        assert.equal(joint.nativeMoves, 0);

        // Two neighbours alike after a replaceState: back goes to the first screen that differs (the app
        // hears a hashchange), and the next navigation is added, not swallowed.
        const m = make('music');
        m.location.hash = '#/search?q=abc';
        m.location.hash = '#/search';
        m.history.replaceState(null, '', '#/search?q=abc');
        const before = m.app.changes;
        m.history.back();
        assert.equal(m.hash, '');
        assert.equal(m.app.changes, before + 1);
        m.location.hash = '#/album/9';
        assert.equal(m.history.length, 2);
        m.history.back();
        assert.equal(m.hash, '');
        m.history.forward();
        assert.equal(m.hash, '#/album/9');
    });

    await test('Kaolu Player, native words kept while an app starts: the last of each type, always before a newer one', () => {
        const heard = [];
        const up = { music: false, video: false };
        const held = createHeldNative({ up: (m) => up[m], dispatch: (m, d) => heard.push(`${m} ${d.type} ${d.height ?? ''}`.trim()) });
        const take = () => heard.splice(0, heard.length);
        for (const m of MODES) held.send(m, { type: 'tabbar-height', height: 0 });
        held.send('music', { type: 'ready' });
        assert.deepEqual(take(), []);
        // The app is up before what was kept is given: the newer height has the last word.
        up.music = true;
        held.send('music', { type: 'tabbar-height', height: 83 });
        assert.deepEqual(take(), ['music tabbar-height 0', 'music ready', 'music tabbar-height 83']);
        held.flush('music');
        assert.deepEqual(take(), [], 'given once');
        // The other frame, still starting: only the last height is kept.
        held.send('video', { type: 'tabbar-height', height: 83 });
        up.video = true;
        held.flush('video');
        assert.deepEqual(take(), ['video tabbar-height 83']);
    });

    await test('Kaolu Player lock screen: a video takes it, and the music has it back when the video pauses, ends, leaves, or the page starts again', () => {
        const calls = [];
        const m = createYieldMachine({ setYield: (on) => calls.push('yield ' + on), setFilm: (on) => calls.push('film ' + on), pauseMusic: () => calls.push('pause-music') });
        const take = () => calls.splice(0, calls.length);
        // The shell starts: said to the native side even though nothing was on.
        m.boot();
        assert.deepEqual(take(), ['film false', 'yield false']);
        // A muted preview does not count.
        assert.equal(m.videoPlay({}, { muted: true }), false);
        assert.deepEqual(take(), []);
        // A trailer from a file (no film player): on at play, off at pause.
        const trailer = {};
        assert.equal(m.videoPlay(trailer), true);
        assert.deepEqual(take(), ['pause-music', 'yield true']);
        m.videoPlay(trailer);
        assert.deepEqual(take(), ['pause-music'], 'said once');
        m.videoStop(trailer);
        assert.deepEqual(take(), ['yield false']);
        assert.equal(m.yielded, false);
        // … off when it ends (the same word), and when it left the page without a word.
        m.videoPlay(trailer);
        m.videoStop(trailer);
        m.videoPlay(trailer);
        take();
        m.prune(() => true);
        assert.equal(m.yielded, true);
        m.prune(() => false);
        assert.deepEqual(take(), ['yield false']);
        // A film: on while it is open (paused too), off when it closes.
        const film = {};
        m.filmChange(true);
        assert.deepEqual(take(), ['film true', 'pause-music', 'yield true']);
        m.videoPlay(film, { muted: true });
        m.videoStop(film);
        assert.equal(m.yielded, true, 'a paused film keeps the lock screen');
        // Music starts during the film: the lock screen is the music’s at once; the film resumed takes it again.
        take();
        m.musicStart();
        assert.deepEqual(take(), ['yield false']);
        m.videoPlay(film);
        assert.deepEqual(take(), ['pause-music', 'yield true']);
        m.filmChange(false);
        assert.deepEqual(take(), ['film false', 'yield false']);
        // Video’s frame loaded again under a film; the page starting again after one.
        m.filmChange(true);
        take();
        m.frameReload();
        assert.deepEqual(take(), ['film false', 'yield false']);
        m.filmChange(true);
        take();
        m.boot();
        assert.deepEqual(take(), ['film false', 'yield false']);
        assert.equal(m.film, false);

        const shellJs = read('player/shell.js');
        assert.match(shellJs, /\nyieldMachine\.boot\(\);/, 'said at each start of the page');
        assert.match(shellJs, /for \(const type of \['pause', 'ended', 'emptied'\]\) el\.addEventListener\(type, \(\) => yieldMachine\.videoStop\(el\)\);/);
        // No frame is loaded again but through flushReloads (never under a film), and Video is not shown late.
        assert.equal(shellJs.match(/location\.reload\(\)/g).length, 2);
        // The rules of when: reloadNow (shell-lib.js), never under a film, Music never on screen nor playing.
        assert.match(shellJs, /else if \(reloadNow\('video', \{ mode, settingsOpen: !!settingsOrigin, film: filmShowing\(\) \}\)\) \{/);
        assert.match(shellJs, /else if \(reloadNow\('music', \{ mode: laid \? 'music' : mode, sounding: musicSounding\(\) \}\)\) \{/);
        assert.equal(reloadNow('video', { mode: 'music', film: true }), false);
        assert.equal(reloadNow('music', { mode: 'music' }), false);
        assert.match(shellJs, /if \(seq !== modeSeq\) return;/);
    });

    await test('Kaolu Player, Music asked for under a film (a link, something shared): the film is closed first, Music waits until it has left the page', async () => {
        // Kaona Video's closePlayback: the film stops at once, its screen goes a little later.
        const film = { open: true, onPage: true, closed: 0 };
        const close = () => { film.closed += 1; film.open = false; return new Promise((done) => setTimeout(() => { film.onPage = false; done(); }, 30)); };
        const showing = () => film.open || film.onPage;
        const seen = [];
        const waiting = closeFilm({ close, showing, ms: 1000, every: 5 }).then((closed) => { seen.push(showing()); return closed; });
        assert.equal(film.closed, 1, 'asked at once');
        assert.deepEqual(seen, [], 'not before the film has left the page');
        assert.equal(await waiting, true);
        assert.deepEqual(seen, [false]);
        // No film (asked twice, the second link of a pair): nothing to wait for.
        assert.equal(await closeFilm({ close, showing, ms: 1000, every: 5 }), true);
        // A film that cannot be closed (no such command, an error, a refusal): said, after `ms` and no longer.
        const t0 = Date.now();
        assert.equal(await closeFilm({ close: () => { throw new TypeError('no closePlayback'); }, showing: () => true, ms: 40, every: 5 }), false);
        assert.equal(await closeFilm({ close: () => Promise.reject(new Error('refused')), showing: () => true, ms: 40, every: 5 }), false);
        assert.ok(Date.now() - t0 < 1000);
        // What says whether a film shows cannot be read (the frame is gone): no film.
        assert.equal(await closeFilm({ showing: () => { throw new Error('gone'); }, ms: 40, every: 5 }), true);

        // The shell: setMode('music') is what a link calls (KaonaEntry.showMusic); the pill is hidden over a film.
        const shellJs = squash(read('player/shell.js'));
        const at = shellJs.indexOf("if (next === 'music' && filmShowing()) {");
        assert.ok(at > shellJs.indexOf('function setMode(next) {'), 'in setMode');
        const branch = shellJs.slice(at, shellJs.indexOf('showFrame(next);', at));
        assert.match(branch, /closeFilm\(\{ close: \(\) => frameWindow\('video'\)\[APP_GLOBAL\.video\]\.closePlayback\(\), showing: filmShowing \}\)\.then\(\(closed\) => \{/);
        assert.match(branch, /if \(!closed\) pauseVideo\(\); if \(seq !== modeSeq\) return; showFrame\('music'\); shown\(\); \}\); return mode; \}/, 'Music shown after the film, and not at all when another frame was asked for meanwhile');
        assert.equal(branch.match(/showFrame\(/g).length, 1, 'never shown before the film is gone');
        assert.match(read('src-tauri/gen/apple/Sources/kaona-app/KaonaAudio.swift'), /static let showMusic = "[^"]*window\.kaonaPlayer\.setMode\('music'\);"/);
    });

    await test('Kaolu Player: the shared thread watched, a freeze over 1.5 s told once, a sleeping page never', () => {
        assert.equal(STALL_TICK_MS, 250);
        assert.equal(STALL_MIN_MS, 1500);
        let now = 1000;
        let hidden = false;
        const told = [];
        const watch = createStallWatch({ now: () => now, hidden: () => hidden, report: (ms) => told.push(ms) });
        // Ticks on time, or a little late (a busy second): nothing.
        for (let i = 0; i < 8; i++) { now += 250 + (i % 3) * 300; assert.equal(watch.tick(), 0); }
        assert.deepEqual(told, []);
        // Frozen 145 s (15 Nov.): told once, when the tick finally comes; the ticks after it are on time.
        now += 250 + 145000;
        assert.equal(watch.tick(), 145000);
        now += 250;
        assert.equal(watch.tick(), 0);
        assert.deepEqual(told, [145000]);
        // Just under the line, then just over.
        now += 250 + 1499;
        watch.tick();
        now += 250 + 1500;
        watch.tick();
        assert.deepEqual(told, [145000, 1500]);
        // The app in the background: no tick for ten minutes, then back. A sleep, not a freeze, whether the
        // tick comes before or after the page hears it is shown again.
        hidden = true; watch.sleep();
        now += 600000;
        hidden = false;
        assert.equal(watch.tick(), 0, 'the tick before visibilitychange');
        watch.sleep();
        now += 250;
        assert.equal(watch.tick(), 0);
        hidden = true; watch.sleep();
        now += 600000;
        hidden = false; watch.sleep();
        now += 250;
        assert.equal(watch.tick(), 0, 'the tick after visibilitychange');
        // A tick while hidden (a timer let through): never told.
        hidden = true;
        now += 9000;
        assert.equal(watch.tick(), 0);
        hidden = false;
        now += 250;
        assert.equal(watch.tick(), 0);
        now += 250 + 2400;
        assert.equal(watch.tick(), 2400);
        assert.deepEqual(told, [145000, 1500, 2400]);
        // A report that throws does not stop the watch.
        const bad = createStallWatch({ now: () => now, report: () => { throw new Error('no journal'); } });
        now += 250 + 5000;
        assert.equal(bad.tick(), 5000);
        // The journal's words.
        assert.equal(stallLine(145000, 'video', '#/movies'), 'coquille : page bloquée 145,0 s (mode video, écran #/movies)');
        assert.equal(stallLine(2449, 'music', ''), 'coquille : page bloquée 2,4 s (mode music, écran #/)');
        // The shell runs it, on its own interval, and tells the native journal (KaonaBridge.m, « page : »).
        const shellJs = squash(read('player/shell.js'));
        assert.match(shellJs, /setInterval\(\(\) => stallWatch\.tick\(\), STALL_TICK_MS\)/);
        assert.match(shellJs, /postNative\(\{ type: 'log', text: line \}\)/);
        assert.match(shellJs, /\[document, 'visibilitychange'\], \[window, 'pagehide'\], \[window, 'pageshow'\]/);
    });

    await test('Kaolu Player (iPhone): a tab touched while the page is busy stays selected until the page takes it, the last one touched wins', () => {
        const m = squash(read('src-tauri/gen/apple/Sources/kaona-app/KaonaBridge.m'));
        assert.match(m, /static const NSTimeInterval KaonaTapGrace = 1\.5;/);
        // The touch: remembered with its mode and a number (the last one touched wins), sent with « heard ».
        const select = m.slice(m.indexOf('- (void)tabBar:(UITabBar *)tabBar didSelectItem:(UITabBarItem *)item {'), m.indexOf('#pragma mark Messages de la page et des cadres'));
        assert.match(select, /NSUInteger seq = \+\+self\.tapSeq; self\.tappedId = tabId; self\.tappedMode = barMode;/);
        assert.match(select, /\} heard:\^\{ .*dispatch_after\(dispatch_time\(DISPATCH_TIME_NOW, \(int64_t\)\(KaonaTapGrace \* NSEC_PER_SEC\)\)/);
        assert.match(select, /if \(!me \|\| me\.tapSeq != seq \|\| !me\.tappedId\) return; me\.tappedId = nil; \[me applyTabBar\];/, 'the grace over, the page’s own word');
        // « heard »: once WebKit has run the event's script, at once without a page.
        assert.match(m, /if \(!json \|\| !self\.webView\) \{ if \(heard\) heard\(\); return; \}/);
        assert.match(m, /completionHandler:heard \? \^\(id result, NSError \*error\) \{ heard\(\); \} : nil\]/);
        // The bar keeps the tab touched over the page's older word; the page on that tab ends the hold.
        assert.match(m, /if \(!self\.activeOverride && self\.tappedId && \[self\.tappedMode isEqualToString:m\]\) active = self\.tappedId;/);
        assert.match(m, /self\.activeByMode\[m\] = msg\[@"active"\]; \/\/ The page is on the tab touched: nothing held any more\. if \(self\.tappedId && \[self\.tappedMode isEqualToString:m\] && \[msg\[@"active"\] isEqualToString:self\.tappedId\]\) self\.tappedId = nil;/);
    });

    await test('Kaolu Player sleep timer: one for both modes, on the wall clock; each app ends its own way; « the end » is the first one’s', () => {
        let now = 1_700_000_000_000;
        const timers = new Map();
        let seq = 0;
        let kept = null;
        const make = () => createSleepClock({
            now: () => now,
            setTimer: (fn, ms) => { timers.set(++seq, { fn, ms }); return seq; },
            clearTimer: (id) => { timers.delete(id); },
            read: () => kept,
            write: (v) => { kept = v; },
        });
        // The page's timers, run as far as the wall clock has got (a page that slept runs none meanwhile).
        const runTimers = () => { for (const [id, t] of [...timers]) { timers.delete(id); t.fn(); } };
        const app = (name, log, playing = false) => ({
            onChange: (st, why) => log.push(name + ' ' + why + ' ' + (st.active ? (st.kind === 'end' ? 'end' : st.minutes + 'min') : 'off')),
            stop: (info) => log.push(name + ' stop' + (info.late ? ' late' : '')),
            playing: () => playing,
        });
        const log = [];
        const take = () => log.splice(0);
        const clock = make();
        assert.deepEqual(SLEEP_CHOICES, [15, 30, 45, 60]);
        assert.deepEqual(clock.state(), { active: false, kind: null, endAt: 0, minutes: 0, by: null, remainingMs: null });
        clock.join('music', app('music', log, 'track'));
        clock.join('video', app('video', log));
        assert.deepEqual(take(), ['music join off', 'video join off'], 'each app hears the state as it comes in');

        // Set from Video: shown in Music too, the same end.
        const st = clock.set({ minutes: 30 }, 'video');
        assert.deepEqual([st.active, st.kind, st.minutes, st.by, st.endAt - now, st.remainingMs], [true, 'minutes', 30, 'video', 30 * 60000, 30 * 60000]);
        assert.deepEqual(take(), ['music set 30min', 'video set 30min']);
        assert.deepEqual(kept, { endAt: now + 30 * 60000, minutes: 30, by: 'video' }, 'kept for the next start of the page');
        assert.ok([...timers.values()].every((t) => t.ms <= 15000), 'never one long wait: the wall clock is looked at again');
        now += 10 * 60000;
        runTimers();
        assert.equal(clock.state().remainingMs, 20 * 60000);
        assert.deepEqual(take(), [], 'not yet');
        // Changing mode changes nothing; set again from Music, it replaces the one before.
        clock.set({ minutes: 15 }, 'music');
        assert.deepEqual(take(), ['music set 15min', 'video set 15min']);
        now += 15 * 60000;
        runTimers();
        assert.deepEqual(take(), ['music stop', 'video stop', 'music fired off', 'video fired off'], 'every app stops what it plays, then the screens');
        assert.equal(clock.state().active, false);
        assert.equal(kept, null);
        assert.equal(timers.size, 0);

        // The page slept (the phone locked): no timer ran; awake long after, the stop is « late ».
        clock.set({ minutes: 45 }, 'music');
        take();
        timers.clear();
        now += 45 * 60000 + SLEEP_LATE_MS + 1;
        assert.equal(clock.check(), true, 'looked at when the page wakes');
        assert.deepEqual(take(), ['music stop late', 'video stop late', 'music fired off', 'video fired off']);
        assert.equal(clock.check(), false);

        // Cancelled: nothing stops.
        clock.set({ minutes: 60 }, 'video');
        clock.cancel();
        assert.deepEqual(take(), ['music set 60min', 'video set 60min', 'music cancel off', 'video cancel off']);
        now += 61 * 60000;
        runTimers();
        assert.deepEqual(take(), []);
        clock.cancel();
        assert.deepEqual(take(), [], 'nothing to cancel, nothing said');
        assert.equal(clock.set({ minutes: 0 }).active, false);
        assert.equal(clock.set({ minutes: 'x' }).active, false);

        // « À la fin » : of what plays (the film before the music); the first app to get there ends it for both.
        assert.deepEqual(clock.target(), { mode: 'music', what: 'track' });
        clock.join('video', app('video', log, 'episode'));
        take();
        assert.deepEqual(clock.target(), { mode: 'video', what: 'episode' });
        clock.set({ end: true }, 'video');
        assert.deepEqual(take(), ['music set end', 'video set end']);
        assert.equal(kept, null, 'not kept for the next start: each app watches its own end');
        assert.equal(timers.size, 0, 'no clock for it');
        assert.equal(clock.ended('nobody'), false);
        assert.equal(clock.ended('video'), true);
        assert.deepEqual(take(), ['music done off', 'video done off']);
        assert.equal(clock.ended('music'), false, 'already over');
        clock.set({ minutes: 15 }, 'music');
        assert.equal(clock.ended('music'), false, 'a timer in minutes is not ended by a song’s end');
        take();

        // An app whose page is gone (its frame loaded again) does not hold the others back.
        clock.join('video', { onChange: () => { throw new Error('dead frame'); }, stop: () => { throw new Error('dead frame'); } });
        now += 15 * 60000;
        runTimers();
        assert.deepEqual(take(), ['music stop', 'music fired off']);
        const leave = clock.join('video', app('video', log));
        take();
        leave();
        clock.set({ minutes: 15 }, 'music');
        assert.deepEqual(take(), ['music set 15min'], 'left: no longer told');

        // The page starts again: the minutes left go on; a time that passed meanwhile stops nothing.
        const next = make();
        const log2 = [];
        assert.equal(next.restore().remainingMs, 15 * 60000);
        next.join('music', app('music', log2));
        assert.deepEqual(log2.splice(0), ['music join 15min']);
        now += 16 * 60000;
        const later = make();
        assert.equal(later.restore().active, false);
        assert.equal(kept, null, 'dropped');
        later.join('music', app('music', log2));
        assert.deepEqual(log2.splice(0), ['music join off'], 'no stop for a time that passed while the app was closed');
        kept = { endAt: now + 99 * 3600000 };
        assert.equal(make().restore().active, false, 'a time that makes no sense is not taken');

        const shellJs = read('player/shell.js').replace(/\r\n/g, '\n');
        assert.match(shellJs, /const sleepClock = createSleepClock\(\{ read: \(\) => readJson\(SLEEP_KEY\), write: \(v\) => writeJson\(SLEEP_KEY, v\) \}\);/);
        assert.match(shellJs, /sleepClock\.restore\(\);\nfor \(const \[target, type\] of \[\[document, 'visibilitychange'\], \[window, 'pageshow'\], \[window, 'focus'\]\]\) \{\n    target\.addEventListener\(type, \(\) => \{ sleepClock\.check\(\); \}\);/, 'the time is looked at each time the page wakes');
        assert.equal(SLEEP_KEY, 'kaona:player:sleep');
    });

    await test('Kaolu Player cross desk: one mode asks the other; answers are kept a time, and stand in while the other app is not loaded', async () => {
        let now = 5_000_000;
        let kept = null;
        const make = (opts = {}) => createCrossDesk({ now: () => now, read: () => kept, write: (v) => { kept = v; }, askMs: 60, ...opts });
        const desk = make();
        assert.equal(crossKey('video', 'aboutArtist', { name: 'Nina Simone', b: 1 }), crossKey('video', 'aboutArtist', { b: 1, name: 'Nina Simone' }), 'the same question whatever the order of its fields');
        assert.notEqual(crossKey('video', 'aboutArtist', { name: 'A' }), crossKey('music', 'aboutArtist', { name: 'A' }));

        // Nobody to ask (Kaona Video's frame is made at its first opening only): no answer, and no error.
        assert.equal(await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' }), null);
        assert.equal(desk.has('video', 'aboutArtist'), false);

        let calls = 0;
        let answer = [{ title: 'What Happened, Miss Simone?', route: '#/item/s/1' }];
        const leave = desk.provide('video', { aboutArtist: async (arg) => { calls++; return arg.name === 'Nina Simone' ? answer : []; } });
        assert.equal(desk.has('video', 'aboutArtist'), true);
        const first = await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' });
        assert.deepEqual(first, answer);
        assert.notEqual(first, answer, 'a copy: nothing of the frame’s page is held');
        assert.deepEqual(await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' }), answer);
        assert.equal(calls, 1, 'asked once, then kept');
        assert.deepEqual(await desk.ask('video', 'aboutArtist', { name: 'Personne' }), []);
        await desk.ask('video', 'aboutArtist', { name: 'Personne' });
        assert.equal(calls, 2, '« nothing » is an answer too, kept as long');
        assert.deepEqual(Object.keys(kept).sort(), [crossKey('video', 'aboutArtist', { name: 'Nina Simone' }), crossKey('video', 'aboutArtist', { name: 'Personne' })].sort());

        // After its time, asked again; a shorter time can be asked for.
        now += CROSS_TTL_MS + 1;
        answer = [{ title: 'Nina Simone : La Légende', route: '#/item/s/2' }];
        assert.deepEqual(await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' }), answer);
        assert.equal(calls, 3);
        now += 1000;
        await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' }, { maxAgeMs: 500 });
        assert.equal(calls, 4);
        // Mobile data: what is known already, nobody asked, however old.
        now += CROSS_TTL_MS * 3;
        assert.deepEqual(await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' }, { cachedOnly: true }), answer);
        assert.equal(await desk.ask('video', 'aboutArtist', { name: 'Jamais demandé' }, { cachedOnly: true }), null);
        assert.equal(calls, 4);

        // The other app is not there any more (or the page started again): the last answer stands in.
        leave();
        assert.deepEqual(await desk.ask('video', 'aboutArtist', { name: 'Nina Simone' }), answer);
        const desk2 = make();
        assert.deepEqual(await desk2.ask('video', 'aboutArtist', { name: 'Nina Simone' }), answer, 'kept from one start of the page to the next');

        // No answer yet (undefined), an error, no answer in time: not kept, the last answer stands.
        let mode = 'undefined';
        desk2.provide('video', { aboutArtist: async () => { calls++; if (mode === 'throw') throw new Error('HTTP 502'); if (mode === 'hang') return new Promise(() => {}); return undefined; } });
        for (mode of ['undefined', 'throw', 'hang']) assert.deepEqual(await desk2.ask('video', 'aboutArtist', { name: 'Nina Simone' }), answer, mode);
        for (mode of ['undefined', 'throw']) assert.equal(await desk2.ask('video', 'aboutArtist', { name: 'Nouveau' }), null, mode);
        assert.ok(!Object.keys(kept).some((k) => k.includes('Nouveau')), 'a failure is not an answer');

        // The same question asked twice at once is asked once.
        let slow = 0;
        desk2.provide('music', { taste: async () => { slow++; await new Promise((r) => setTimeout(r, 10)); return { artists: [{ name: 'Nina Simone' }] }; } });
        const [a, b] = await Promise.all([desk2.ask('music', 'taste', null, { persist: false }), desk2.ask('music', 'taste', null, { persist: false })]);
        assert.deepEqual(a, b);
        assert.equal(slow, 1);
        // persist: false (an answer carrying an address with a key in it): this run of the page only.
        desk2.provide('music', { soundtrackFor: () => ({ album: { cover: 'http://music.test/cover?t=clef' } }) });
        await desk2.ask('music', 'soundtrackFor', { title: 'Drive' }, { persist: false });
        assert.ok(!JSON.stringify(kept).includes('clef'), 'never written to the device’s storage');
        assert.ok(!JSON.stringify(kept).includes('taste'));
        assert.equal(await make().ask('music', 'soundtrackFor', { title: 'Drive' }, { persist: false }), null, 'gone with the page');

        // No more kept than a set number, the oldest going first; forget() drops everything.
        const small = make({ max: 3 });
        small.provide('video', { aboutArtist: (arg) => [arg.name] });
        for (const name of ['a', 'b', 'c', 'd', 'e']) { now += 10; await small.ask('video', 'aboutArtist', { name }); }
        assert.equal(Object.keys(kept).length, 3);
        assert.ok(Object.keys(kept).every((k) => /"(c|d|e)"/.test(k)), 'the latest ones');
        small.forget();
        assert.equal(kept, null);
        assert.equal(await small.ask('video', 'aboutArtist', { name: 'e' }, { cachedOnly: true }), null);
        assert.equal(make().provide('elsewhere', {}) instanceof Function, true, 'a mode that does not exist provides nothing');

        // The shell: the desk, the clock, and a screen of the other mode opened in place.
        const shellJs = read('player/shell.js').replace(/\r\n/g, '\n');
        assert.match(shellJs, /const crossDesk = createCrossDesk\(\{ read: \(\) => readJson\(CROSS_KEY\), write: \(v\) => writeJson\(CROSS_KEY, v\) \}\);/);
        assert.match(shellJs, /\n    sleep: \{\n[\s\S]*?join: \(m, handlers\) => sleepClock\.join\(m, handlers\),[\s\S]*?\n    cross: \{\n[\s\S]*?ask: \(m, name, arg, options\) => crossDesk\.ask\(m, name, arg, options\),[\s\S]*?\n    openIn,\n/);
        const openIn = shellJs.slice(shellJs.indexOf('function openIn(m, hash) {'), shellJs.indexOf('// ---------------------------------------------------------------- native → page'));
        assert.match(openIn, /if \(!MODES\.includes\(m\) \|\| typeof hash !== 'string' \|\| !hash\.startsWith\('#\/'\)\) return false;/, 'a route of the app, nothing else');
        assert.match(openIn, /whenVideoCanStart\(hash, \(\) => \{/, 'Kaona Video not started yet starts on that screen');
        assert.match(openIn, /if \(w\.location\.hash !== hash\) w\.location\.hash = hash;/);
        assert.equal(CROSS_KEY, 'kaona:player:cross');
    });

    await test('Kaolu Player « Signaler un bug »: the form shows what is sent; screens can be left out; the request gives up', () => {
        const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
        const build = { date: '2026-11-12T19:15:09.481Z', platform: 'ios', music: { commit: 'c582ad32ef1563d9', version: '0.2.51', dirty: true }, video: { commit: '8615ce82b4b2ccf5', version: '0.3.52' } };
        const d = bugReportDetails({ mode: 'video', musicHash: '#/search?q=my+words', videoHash: '#/item/s1/42?autoplay=1', build, userAgent: ua });
        assert.deepEqual(d, {
            build: { date: '2026-11-12T19:15:09.481Z', platform: 'ios', music: '0.2.51 c582ad3 dirty', video: '0.3.52 8615ce8' },
            device: 'iPhone, iOS 18.5',
            screens: { shown: 'video', music: '#/search', video: '#/item/s1/42' },
        });
        assert.equal(screenOf('#/login?token=abc'), '#/login', 'nothing after « ? »');
        assert.equal(screenOf(''), '#/');
        assert.equal(deviceOf('Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) x'), 'iPad, iOS 17.4');
        const bare = bugReportDetails({ mode: 'music', musicHash: '#/album/1', videoHash: '#/', build: null, userAgent: ua, includeScreens: false });
        assert.deepEqual(bare, { build: null, device: 'iPhone, iOS 18.5' });

        const html = read('player/index.html');
        assert.match(html, /<pre class="p-modal__pre" id="player-bug-preview"><\/pre>/);
        assert.match(html, /<input type="checkbox" id="player-bug-screens" checked \/>/);
        const shellJs = read('player/shell.js');
        assert.match(shellJs, /\.\.\.\(refreshBugPreview\(\) \|\| bugEnvelope\(\)\),/, 'sent as shown');
        assert.match(shellJs, /setTimeout\(\(\) => ctrl\.abort\(\), BUG_REPORT_TIMEOUT_MS\)/);
        assert.ok(!/userAgent: navigator\.userAgent,\r?\n\s+build: buildCache,\r?\n\s+\},\r?\n\s+\};\r?\n\s+const res/.test(shellJs));
        // Bug report relay safety: central endpoint only, zero Discord webhook URL anywhere in player/.
        assert.ok(shellJs.includes("from './shell-config.js'"), 'the relay comes from the configuration');
        assert.doesNotMatch(shellJs, /https?:\/\/[^\s'"`]*\/bug-report/, 'and no address of it is written in the shell');
        for (const f of ['player/index.html', 'player/shell.js', 'player/shell-lib.js', 'player/frame-boot.js']) {
            assert.ok(!/discord(?:app)?\.com\/api\/webhooks/i.test(read(f)), `no Discord webhook in ${f}`);
        }
    });

    await test('asset protocol: no file of the disk by default, the scope is opened from Rust (media_scope.rs)', () => {
        const scopeOf = (file) => { const c = JSON.parse(read(file)); return c.app && c.app.security && c.app.security.assetProtocol ? c.app.security.assetProtocol.scope : undefined; };
        const base = scopeOf('src-tauri/tauri.conf.json');
        assert.deepEqual(base, [], 'tauri.conf.json: assetProtocol.scope stays []');
        for (const f of fs.readdirSync(path.join(ROOT, 'src-tauri')).filter((n) => /^tauri\..*conf\.json$/.test(n))) {
            const s = scopeOf('src-tauri/' + f);
            const list = Array.isArray(s) ? s : s && Array.isArray(s.allow) ? s.allow : [];
            assert.ok(!list.some((p) => /^\**$|^\/\*\*$|^[A-Za-z]:[\/]\*\*$/.test(String(p))), `${f}: no whole-disk pattern in assetProtocol.scope`);
        }
        const rs = read('src-tauri/src/media_scope.rs');
        assert.ok(/media_scope::plugin\(\)/.test(read('src-tauri/src/lib.rs')), 'lib.rs registers the scope plugin');
        assert.ok(rs.includes('select path from local_folders') && rs.includes('select path from folders'), 'the saved folders of both databases are opened at start');
        assert.ok(/allow_dirs\(&app, &folders\)/.test(read('src-tauri/src/scan.rs')) && /allow_dirs\(&app, &folders\)/.test(read('src-tauri/src/watch.rs')), 'scan and watch open their folders');
    });

    await test('Kaolu Account token: into the keychain, migrated from the row, never a silent sign-out (secureSessionStore)', async () => {
        const FAKE = 'faux-jeton-essai-0000';
        const make = ({ available = true, failGet = false, failSet = false, kept = null } = {}) => {
            const box = { row: undefined, secret: kept, warns: [] };
            const store = secureSessionStore({
                row: { get: async () => (box.row === undefined ? null : JSON.parse(JSON.stringify(box.row))), set: async (v) => { box.row = v; } },
                secret: {
                    available,
                    get: async () => { if (failGet) throw new Error('verrouillé'); return box.secret; },
                    set: async (v) => { if (failSet) throw new Error('refusé'); box.secret = v; },
                    del: async () => { box.secret = null; },
                },
                warn: (m) => box.warns.push(m),
            });
            return { box, store };
        };
        assert.equal(SESSION_SECRET, 'kaona-session-token');
        // A sign-in: the token in the keychain, the row without it.
        let { box, store } = make();
        await store.set({ token: FAKE, user: { id: 'u1' }, expiresAt: 1 });
        assert.equal(box.secret, FAKE);
        assert.equal(box.row.token, undefined);
        assert.equal(box.row.tokenIn, KEYCHAIN_MARK);
        assert.deepEqual(await store.get(), { token: FAKE, user: { id: 'u1' }, expiresAt: 1 });
        // A sign-out: no row, no entry.
        await store.set(null);
        assert.equal(box.row, null);
        assert.equal(box.secret, null);
        assert.equal(await store.get(), null);
        // An old row in clear: copied, read back, then taken out of the row; the session is the same.
        ({ box, store } = make());
        box.row = { token: FAKE, user: { id: 'u2' } };
        assert.deepEqual(await store.get(), { token: FAKE, user: { id: 'u2' } });
        assert.equal(box.secret, FAKE);
        assert.equal(box.row.token, undefined);
        assert.deepEqual(await store.get(), { token: FAKE, user: { id: 'u2' } });
        // The keychain refusing: the row stays in clear, the session works, said once.
        ({ box, store } = make({ failSet: true }));
        box.row = { token: FAKE, user: { id: 'u3' } };
        assert.equal((await store.get()).token, FAKE);
        assert.equal(box.row.token, FAKE);
        await store.set({ token: FAKE, user: { id: 'u3' } });
        assert.equal(box.row.token, FAKE);
        assert.equal(box.warns.length, 1);
        // No keychain on this platform (Android, Linux): as before.
        ({ box, store } = make({ available: false }));
        await store.set({ token: FAKE, user: {} });
        assert.equal(box.row.token, FAKE);
        assert.equal(box.secret, null);
        // The keychain failing to answer for a token kept there: an error (the shell's run stops), never null, nothing written.
        ({ box, store } = make({ failGet: true, kept: FAKE }));
        box.row = { tokenIn: KEYCHAIN_MARK, user: { id: 'u4' } };
        await assert.rejects(() => store.get());
        assert.deepEqual(box.row, { tokenIn: KEYCHAIN_MARK, user: { id: 'u4' } });
        // A mock session (no token) is kept as it is.
        ({ box, store } = make());
        await store.set({ email: 'a@b.c', mock: true });
        assert.deepEqual(box.row, { email: 'a@b.c', mock: true });
        // The shell and Kaona Music read Music's session through it, never the row alone.
        assert.match(read('player/shell.js'), /key === SESSION_KEY \? musicSessionStore\(\)/);
        assert.match(read('src/hosts/host-tauri.js'), /const session = await keychainSecret\(SESSION_SECRET, call\);[\s\S]{0,400}return withSecureSession\(db, session\)/);
        assert.match(read('src-tauri/src/secret_store.rs'), /const ALLOWED: &\[&str\] = &\["kaona-session-token", VIDEO_SESSION\];/);
    });

    // Video's session and the shell's copy of Music's (planSharedSync's hand) go through the same
    // secureSessionStore, with Video's own keychain entry, never in clear in kaona-video.db.
    await test('Kaolu Account token of Video: the shell’s copy and Video’s own sign-in go to the keychain, an old clear row is moved', async () => {
        const FAKE = 'faux-jeton-video-0000';
        const vault = { video: null, music: null };
        const keyed = (base, name) => {
            const store = secureSessionStore({
                row: { get: async () => { const v = await base.getSetting('kaona:session'); return v === undefined ? null : v; }, set: (v) => base.setSetting('kaona:session', v) },
                secret: { available: true, get: async () => vault[name], set: async (v) => { vault[name] = v; }, del: async () => { vault[name] = null; } },
            });
            return { ...base, getSetting: (k) => (k === 'kaona:session' ? store.get() : base.getSetting(k)), setSetting: (k, v) => (k === 'kaona:session' ? store.set(v) : base.setSetting(k, v)), delSetting: (k) => (k === 'kaona:session' ? store.set(null) : base.delSetting(k)) };
        };
        // Music signed in, Video without a Jellyfin server: the shell hands Music's session to Video.
        const music = fakeStore({ settings: {} });
        const video = fakeStore({ settings: {} });
        const m = keyed(music, 'music');
        await m.setSetting('kaona:session', { token: FAKE, user: { id: 'u1' } });
        const v = keyed(video, 'video');
        const res = await runSharedSync({ music: m, video: v, ctx: { now: 1, boot: true } });
        assert.equal(res.ok, true);
        assert.equal(vault.video, FAKE, 'the copy is in Video’s keychain entry');
        assert.equal(video.settings['kaona:session'].token, undefined, 'never in clear in kaona-video.db');
        assert.equal(video.settings['kaona:session'].tokenIn, KEYCHAIN_MARK);
        assert.equal((await v.getSetting('kaona:session')).token, FAKE, 'read back whole');
        // A second run: the same session on both sides, nothing written.
        const again = await runSharedSync({ music: m, video: v, ctx: { now: 2 } });
        assert.equal(again.wrote, 0);
        // An old clear row (before this version): moved at the first read, then out of the row.
        const old = fakeStore({ settings: { 'kaona:session': { token: FAKE, user: { id: 'u2' }, jellyfin: { serverId: 's' } } } });
        vault.video = null;
        const ov = keyed(old, 'video');
        assert.equal((await ov.getSetting('kaona:session')).token, FAKE);
        assert.equal(vault.video, FAKE);
        assert.equal(old.settings['kaona:session'].token, undefined, 'migrated: grep of the row finds no token');
        // Wired: the shell's videoStore, Video's host (its frame), and the plugin's commands with their ACL.
        assert.match(read('player/shell.js'), /key === SESSION_KEY \? videoSessionStore\(\)/);
        assert.match(read('player/shell.js'), /invokeTop\('plugin:video\|session_secret_get'\)/);
        assert.match(read('video/src/hosts/host-tauri.js'), /const session = await videoSessionSecret\(call\);[\s\S]{0,300}return withSecureSession\(db, session\)/);
        const rust = read('src-tauri/src/secret_store.rs');
        assert.match(rust, /pub const VIDEO_SESSION: &str = "kaona-video-session-token";/);
        assert.match(rust, /pub fn session_secret_get\(app: tauri::AppHandle\) -> Result<Option<String>, String> \{\s*get\(&imp::vault\(&app\), VIDEO_SESSION\)/, 'no name taken from the page');
        for (const c of ['session_secret_available', 'session_secret_get', 'session_secret_set', 'session_secret_delete']) {
            assert.ok(read('src-tauri/build.rs').includes(`"${c}"`), c);
            assert.equal(read('src-tauri/src/video.rs').split(`crate::secret_store::${c}`).length, 3, `${c}: in both handlers`);
        }
    });

    await test('Kaolu Player: the Tauri config names the app, takes dist-player/ as it is, and allows what both apps allow', () => {
        const conf = JSON.parse(read('src-tauri/tauri.player.conf.json'));
        assert.equal(conf.productName, 'Kaolu Player');
        assert.equal(conf.identifier, 'fr.lucasmoreau.kaonaplayer');
        assert.deepEqual(conf.build, { frontendDist: '../dist-player', beforeBuildCommand: '' });
        // tauri.ios.conf.json is merged before a --config file: all it sets is set again here.
        const ios = JSON.parse(read('src-tauri/tauri.ios.conf.json'));
        for (const key of Object.keys(ios)) if (key !== '$schema') assert.ok(key in conf, `the iPhone’s ${key} is overridden`);
        const csp = conf.app.security.csp;
        const tokens = (s) => String(s || '').split(/\s+/).filter(Boolean);
        assert.deepEqual(tokens(csp['script-src']), ["'self'"]);
        assert.ok(tokens(csp['frame-src']).includes("'self'"), 'the two frames');
        const sources = [['Kaona Music', path.join(ROOT, 'src-tauri/tauri.conf.json')]];
        const videoConf = path.join(VIDEO_DIR, 'src-tauri/tauri.conf.json');
        if (fs.existsSync(videoConf)) sources.push(['Kaona Video', videoConf]);
        const wanted = new Map();
        for (const [name, file] of sources) {
            const theirs = JSON.parse(fs.readFileSync(file, 'utf8')).app.security.csp;
            for (const [directive, value] of Object.entries(theirs)) {
                assert.ok(directive in csp, `${directive} (${name})`);
                for (const t of tokens(value)) {
                    assert.ok(tokens(csp[directive]).includes(t), `${directive} ${t} (${name})`);
                    wanted.set(directive, (wanted.get(directive) || new Set()).add(t));
                }
            }
        }
        // Nothing more than the union, but 'self' for the frames, and `kaonafilm:` for the films
        // kept offline: Kaolu Player's own protocol (video.rs), served with the iPhone's Kaona Video
        // (its branch `kaona-player`, whose CSP has it too) and unused with Kaona Video's main.
        const ours = { 'frame-src': ["'self'"], 'img-src': ['kaonafilm:', 'http://kaonafilm.localhost'], 'media-src': ['kaonafilm:', 'http://kaonafilm.localhost'] };
        if (sources.length === 2) {
            for (const [directive, value] of Object.entries(csp)) {
                const extra = tokens(value).filter((t) => !(wanted.get(directive) || new Set()).has(t) && !(directive !== 'frame-src' && (ours[directive] || []).includes(t)));
                assert.deepEqual(extra, directive === 'frame-src' ? ["'self'"] : [], `${directive}: nothing of our own`);
            }
        }
    });

    const dist = path.join(ROOT, 'dist-player');
    if (!fs.existsSync(path.join(dist, 'player-build.json'))) {
        console.log('  (dist-player/ absent : node scripts/build-player.mjs, puis relancer pour vérifier le build)');
        return;
    }
    await test('Kaolu Player, built: the shell’s files are the sources, both apps are there with their commits', () => {
        for (const f of ['index.html', 'shell.js', 'shell-lib.js', 'shell.css', 'frame-boot.js']) {
            assert.ok(fs.existsSync(path.join(dist, f)), `dist-player/${f}`);
            assert.ok(fs.readFileSync(path.join(dist, f)).equals(fs.readFileSync(path.join(ROOT, 'player', f))), `dist-player/${f} is player/${f} (build again)`);
        }
        const build = JSON.parse(fs.readFileSync(path.join(dist, 'player-build.json'), 'utf8'));
        assert.match(build.music.commit, /^[0-9a-f]{40}$/);
        assert.match(build.video.commit, /^[0-9a-f]{40}$/);
        assert.ok(typeof build.date === 'string' && build.date, 'a date');
        assert.match(build.music.version, /^\d+\.\d+\.\d+/);
        assert.match(build.video.version, /^\d+\.\d+\.\d+/);
    });
    await test('Kaolu Player, built: frame-boot.js is before each app’s module, every address is under its folder and exists', () => {
        // A Windows build renamed Tauri's globals and says so on the tag (build-player.mjs); a Linux
        // build says that frame-boot.js does the title bar's work.
        const built = JSON.parse(fs.readFileSync(path.join(dist, 'player-build.json'), 'utf8'));
        const aliased = !!built.tauriAlias;
        for (const mode of MODES) {
            const html = fs.readFileSync(path.join(dist, mode, 'index.html'), 'utf8');
            const boot = html.indexOf(bootTag({ alias: aliased, titlebar: !!built.titlebar }));
            if (aliased) {
                const scripts = fs.readdirSync(path.join(dist, mode, 'assets')).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(dist, mode, 'assets', f), 'utf8')).join('\n');
                assert.ok(scripts.includes('__KP_TAURI_INTERNALS__'), `${mode}: asks for the renamed bridge`);
                assert.equal(tauriAlias(scripts) === scripts, true, `${mode}: no Tauri global left under its own name`);
            }
            const mod = html.search(/<script\b[^>]*\btype\s*=\s*"module"/);
            assert.ok(boot >= 0, `${mode}: frame-boot.js is there`);
            assert.equal(html.split('/frame-boot.js').length, 2, `${mode}: once`);
            assert.ok(mod > boot, `${mode}: before the first module`);
            assert.ok(boot > html.indexOf('<head>') && boot < html.indexOf('</head>'), `${mode}: in the <head>`);
            assert.ok(!/<script\b(?![^>]*\bsrc=)[^>]*>/.test(html), `${mode}: no inline script`);
            const urls = [...html.matchAll(/\b(?:src|href)\s*=\s*"([^"]*)"/g)].map((m) => m[1]).filter((u) => u !== '/frame-boot.js');
            assert.ok(urls.length >= 2, `${mode}: a script and a style sheet at least`);
            for (const url of urls) {
                assert.ok(url.startsWith(`/${mode}/`), `${mode}: ${url} is under /${mode}/`);
                assert.ok(fs.existsSync(path.join(dist, decodeURIComponent(url.split(/[?#]/)[0]))), `${mode}: ${url} exists`);
            }
            assert.ok(urls.some((u) => u.startsWith(`/${mode}/assets/`) && u.endsWith('.js')), `${mode}: its module`);
        }
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    let passed = 0;
    let failed = 0;
    const test = async (name, fn) => {
        try { await fn(); passed++; console.log('  ok  ', name); }
        catch (e) { failed++; process.exitCode = 1; console.log('  FAIL', name); console.log('       ' + String((e && e.stack) || e).split('\n').slice(0, 6).join('\n       ')); }
    };
    await playerTests(test);
    console.log(`\n${passed} test group(s) passed${failed ? `, ${failed} failed` : ''}`);
}
