// fetch() through Rust (tauri-plugin-http): every answer is given back, and its connection with it. The plugin's own
// page side is run against a stand-in for Rust that counts what it still holds. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fetch as pluginFetch } from '@tauri-apps/plugin-http';
import { releasingFetch, UNREAD_MS } from '../player/native-fetch.js';

const read = (rel) => readFileSync(new URL('../' + rel, import.meta.url), 'utf8');

/// The Rust side's table: an answer enters at `fetch_send`, leaves when read to the end or cancelled.
function rust(status, chunks) {
    const held = new Map();
    let last = 0;
    return {
        held,
        async invoke(cmd, args) {
            if (cmd === 'plugin:http|fetch') return ++last;
            if (cmd === 'plugin:http|fetch_send') {
                const rid = ++last;
                held.set(rid, chunks.map((c) => new TextEncoder().encode(c)));
                return { status, statusText: '', headers: [], url: 'https://media.example/x', rid };
            }
            if (cmd === 'plugin:http|fetch_read_body') {
                const left = held.get(args.rid);
                if (!left) throw new Error('bad rid');
                const next = left.shift();
                if (!next) { held.delete(args.rid); return Uint8Array.of(1).buffer; }
                return Uint8Array.of(...next, 0).buffer;
            }
            if (cmd === 'plugin:http|fetch_cancel_body') { held.delete(args.rid); return null; }
            throw new Error('unexpected command: ' + cmd);
        },
    };
}

async function withRust(side, run) {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { value: { __TAURI_INTERNALS__: side }, configurable: true, writable: true });
    try { return await run(); } finally {
        if (before) Object.defineProperty(globalThis, 'window', before); else delete globalThis.window;
    }
}
const settle = () => new Promise((r) => setTimeout(r, 5));

/// A clock moved by hand: what `later` was given runs at `ring()`.
function clock() {
    const due = [];
    return { later: (fn, ms) => { due.push({ fn, ms }); return 0; }, due, ring: async () => { for (const d of due.splice(0)) d.fn(); await settle(); } };
}

/// Kaolu Player's two pages, each with its own Uint8Array as in a browser: the shell, with Tauri's page side as it
/// is there, and a frame, with frame-boot.js and the plugin's own code. `android`: a call is written as JSON for
/// postMessage (tauri/scripts/process-ipc-message-fn.js); elsewhere the bytes are the body of a request, as they are.
/// The answer is what Rust would do of them (tauri-plugin-http commands.rs: raw bytes, or a list of numbers).
function shellAndFrame(mode, android) {
    const got = [];
    const page = () => vm.createContext({ Headers, Request, Response, ReadableStream, encodeURIComponent });
    const shell = page();
    vm.runInContext(`var window = globalThis; window.kaonaPlayer = {};
        var written = (message) => JSON.stringify(message, (_k, val) => (val instanceof Uint8Array ? Array.from(val) : val instanceof ArrayBuffer ? Array.from(new Uint8Array(val)) : val));`, shell);
    const answer = async (cmd, body, options) => {
        if (cmd === 'plugin:http|fetch_send') return { status: 204, statusText: '', headers: [], url: 'https://media.example/x', rid: 2 };
        if (cmd !== 'plugin:http|fetch') return null;
        if (!Array.isArray(body)) throw new Error('invalid type: map, expected a sequence');
        const { method } = JSON.parse(decodeURIComponent(options.headers['client-config']));
        got.push(method + ' ' + new TextDecoder().decode(Uint8Array.from(body)));
        return 1;
    };
    const bridge = {};
    Object.defineProperty(bridge, 'invoke', {
        value: async (cmd, payload = {}, options) => {
            if (!android) return answer(cmd, ArrayBuffer.isView(payload) ? Array.from(payload) : payload, options);
            const message = JSON.parse(shell.written({ cmd, payload, options }));
            return answer(message.cmd, message.payload, message.options);
        },
    });
    Object.defineProperty(shell, '__TAURI_INTERNALS__', { value: bridge });

    const frame = page();
    Object.assign(frame, { location: { pathname: `/${mode}/index.html` }, parent: vm.runInContext('window', shell), document: { currentScript: { hasAttribute: (name) => name === 'data-tauri-alias' } } });
    vm.runInContext('var window = globalThis;', frame);
    vm.runInContext(read('player/frame-boot.js'), frame, { filename: 'frame-boot.js' });
    const plugin = read('node_modules/@tauri-apps/plugin-http/dist-js/index.js');
    const code = plugin.replace(/^import \{ invoke \} from '@tauri-apps\/api\/core';/m, 'const invoke = (cmd, args = {}, options) => window.__KP_TAURI_INTERNALS__.invoke(cmd, args, options);')
        .replace(/^export \{ fetch \};/m, 'window.pluginFetch = fetch;');
    assert.ok(!/^(import|export)\b/m.test(code), 'the plugin’s module, read as a script');
    vm.runInContext(`(() => {${code}\n})()`, frame, { filename: 'plugin-http.js' });
    return { got, frame, ask: (init) => vm.runInContext(`window.pluginFetch('https://media.example/x', ${init})`, frame) };
}

export async function nativeFetchTests(test) {
    await test('native fetch: an answer without a body (204) is given back at once, however many are sent', async () => {
        const side = rust(204, []);
        await withRust(side, async () => {
            const ask = releasingFetch(pluginFetch);
            for (let i = 0; i < 50; i++) assert.equal((await ask('https://media.example/progress', { method: 'POST', body: '{}' })).status, 204);
            await settle();
        });
        assert.equal(side.held.size, 0);
    });

    await test('native fetch: an answer whose body nobody reads is given back, one being read or read is left alone', async () => {
        for (const status of [200, 500]) {
            const side = rust(status, ['one', 'two', 'three']);
            await withRust(side, async () => {
                const c = clock();
                const ask = releasingFetch(pluginFetch, { later: c.later });
                await ask('https://media.example/status-only');
                await settle();
                assert.equal(side.held.size, 1, 'unread: still held before the delay');
                assert.equal(c.due[0].ms, UNREAD_MS);
                await c.ring();
                assert.equal(side.held.size, 0, 'unread: given back after it');

                const slow = await ask('https://media.example/slow');
                const reader = slow.body.getReader();
                let text = new TextDecoder().decode((await reader.read()).value);
                await c.ring();
                for (let r = await reader.read(); !r.done; r = await reader.read()) text += new TextDecoder().decode(r.value);
                assert.equal(text, 'onetwothree', 'a body being read is whole');
                assert.equal(side.held.size, 0);

                const whole = await ask('https://media.example/whole');
                assert.equal(await whole.text(), 'onetwothree');
                await c.ring();
                assert.equal(whole.url, 'https://media.example/x');
            });
        }
    });

    await test('native fetch: a network that fails is an error with words, without the address asked for', async () => {
        const side = { invoke: async (cmd, args) => { if (cmd === 'plugin:http|fetch') return 1; throw cmd === 'plugin:http|fetch_send' ? 'error sending request for url (https://media.example/x?ApiKey=made-up)' : args; } };
        await withRust(side, async () => {
            const why = (init) => releasingFetch(pluginFetch, { silent: () => 'no answer' })('https://media.example/x?ApiKey=made-up', init).then(() => null, (e) => e);
            const e = await why();
            assert.ok(e instanceof TypeError, 'what the page’s own fetch() throws');
            assert.equal(e.message, 'no answer');
        });
        // Given up by the one who asked, while Rust waits for the server: said as such.
        const stop = new AbortController();
        let cancelled = null;
        const waiting = { invoke: (cmd) => {
            if (cmd === 'plugin:http|fetch') return Promise.resolve(1);
            if (cmd === 'plugin:http|fetch_cancel') { cancelled('Request cancelled'); return Promise.resolve(); }
            setTimeout(() => stop.abort(), 0);
            return new Promise((_, reject) => { cancelled = reject; });
        } };
        await withRust(waiting, () => assert.rejects(releasingFetch(pluginFetch, { silent: () => 'no answer' })('https://media.example/x', { signal: stop.signal }), { name: 'AbortError' }));
        // An error that has its words keeps them.
        const own = Object.assign(new Error('moved'), { movedTo: 'https://b.example' });
        await assert.rejects(releasingFetch(async () => { throw own; }, { silent: () => 'no answer' })('https://media.example/x'), (e) => e === own);
        assert.match(read('video/src/hosts/host-tauri.js'), /silent: \(\) => L\('Le serveur ne répond pas'\)/);
    });

    await test('native fetch: from a frame of Kaolu Player, Rust gets the bytes of a request, on Android (postMessage) as elsewhere', async () => {
        for (const mode of ['music', 'video']) for (const android of [true, false]) {
            const p = shellAndFrame(mode, android);
            const label = `${mode}, ${android ? 'Android' : 'elsewhere'}`;
            assert.equal((await p.ask("{ method: 'POST', body: JSON.stringify({ name: 'Été' }) }")).status, 204, label);
            assert.equal((await p.ask('{}')).status, 204, label + ': nothing to send');
            // A part of a larger buffer: that part only.
            assert.equal((await p.ask("{ method: 'PUT', body: new Uint8Array([120, 97, 98, 99, 120]).subarray(1, 4) }")).status, 204, label);
            assert.deepEqual(p.got, ['POST {"name":"Été"}', 'GET ', 'PUT abc'], label);
            const direct = (what) => vm.runInContext(`window.__KP_TAURI_INTERNALS__.invoke('plugin:http|fetch', ${what}, { headers: { 'client-config': '%7B%22method%22%3A%22RAW%22%7D' } })`, p.frame);
            await direct('new Uint8Array([120, 97, 98, 99, 120]).subarray(1, 4)');
            await direct('new Uint8Array([97, 98]).buffer');
            assert.deepEqual(p.got.slice(3), ['RAW abc', 'RAW ab'], label + ': a view, a buffer');
        }
    });

    await test('native fetch: both halves of the app go through it, with the plugin at one number in the page and in Rust', async () => {
        for (const host of ['src/hosts/host-tauri.js', 'video/src/hosts/host-tauri.js']) assert.match(read(host), /fetchImpl: releasingFetch\(ownHostFetch\(tauriFetch, \{ say: addressMoved \}\)[,)]/, host);
        const numbers = new Set();
        for (const dir of ['', 'video/']) {
            numbers.add(JSON.parse(read(dir + 'package.json')).dependencies['@tauri-apps/plugin-http']);
            numbers.add(JSON.parse(read(dir + 'package-lock.json')).packages['node_modules/@tauri-apps/plugin-http'].version);
            numbers.add(/^tauri-plugin-http = "=([^"]+)"/m.exec(read(dir + 'src-tauri/Cargo.toml'))?.[1]);
            numbers.add(/name = "tauri-plugin-http"\r?\nversion = "([^"]+)"/.exec(read(dir + 'src-tauri/Cargo.lock'))?.[1]);
        }
        assert.deepEqual([...numbers].length, 1, 'one number everywhere: ' + [...numbers].join(', '));
    });
}
