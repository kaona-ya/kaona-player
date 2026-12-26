// What the layout checks share (check-phone-layout.mjs, check-desk-layout.mjs): Kaona Music served by Vite from this
// process on a free port (never 1420, 1421, 1430 or 5174), and a headless Chrome, else Edge, driven through CDP with
// Node's own WebSocket: no dependency. Nothing leaves the machine: every request but the dev server's is refused
// (`answer` may give one an invented reply), and so is the dev bridge (/__kaona), which would eat a queued
// .kaona-cmd.js.

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
export const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const RESERVED = [1420, 1421, 1430, 5174];

function findBrowser() {
    const local = process.env.LOCALAPPDATA || '';
    const candidates = [
        option('--chrome'),
        process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        local && path.join(local, 'Google/Chrome/Application/chrome.exe'),
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
    ];
    return candidates.find((p) => p && fs.existsSync(p)) || null;
}

function freePort() {
    return new Promise((resolve, reject) => {
        const s = net.createServer();
        s.once('error', reject);
        s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
    });
}

/**
 * The dev server and the browser, ready to load `BASE`; null without a browser.
 * `name`: its Chrome profile (one per use, removed at the end: under KAONA_CHROME_PROFILES when it is set, else the
 * system's temporary folder). `api`: the kaona-api address built in, '' for the demo mode. `plugins`: Vite's, more.
 * `answer(url, request)`: a reply { status?, body } for a request that would leave the machine, or null (refused).
 * `local`: the address of a server of this process that the page may reach too (subsonic-mock.mjs).
 */
export async function openLayoutBrowser({ name, api = '', plugins = [], answer = () => null, local = '' }) {
    const browser = findBrowser();
    if (!browser) return null;
    const profile = path.join(process.env.KAONA_CHROME_PROFILES || os.tmpdir(), name);
    const removeProfile = () => {
        for (let i = 0; i < 20; i++) {
            try { fs.rmSync(profile, { recursive: true, force: true }); return; } catch { /* the browser still holds a file */ }
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
        }
    };

    // Vite, as `npm run dev` would, but on a port of its own, without HMR and
    // with its own cache (a `tauri dev` may be using node_modules/.vite).
    const port = await freePort();
    if (RESERVED.includes(port)) throw new Error(`port ${port} réservé`);
    process.env.VITE_KAONA_API = api;
    const { createServer } = await import('vite');
    const vite = await createServer({
        root,
        configFile: path.join(root, 'vite.config.js'),
        cacheDir: path.join(root, 'node_modules/.vite-' + name),
        logLevel: 'error',
        plugins,
        server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
    });
    await vite.listen();
    const BASE = `http://127.0.0.1:${port}`;

    fs.rmSync(profile, { recursive: true, force: true });
    fs.mkdirSync(profile, { recursive: true });
    const chrome = spawn(browser, [
        '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
        '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
        '--disable-background-networking', '--disable-component-update', '--mute-audio', '--hide-scrollbars',
        'about:blank',
    ], { stdio: 'ignore', windowsHide: true });

    let ws = null;
    const close = async () => {
        try { ws && ws.close(); } catch { /* closed */ }
        try { chrome.kill(); } catch { /* gone */ }
        await vite.close().catch(() => {});
        await sleep(400);
        removeProfile();
    };
    try {
        // The port the browser chose, written in its profile.
        let cdpPort = 0;
        for (let i = 0; i < 120 && !cdpPort; i++) {
            try { cdpPort = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch { /* starting */ }
            if (!cdpPort) await sleep(250);
        }
        if (!cdpPort) throw new Error(`le navigateur n'a pas démarré (${browser})`);
        let page = null;
        for (let i = 0; i < 40 && !page; i++) {
            try { page = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* not yet */ }
            if (!page) await sleep(250);
        }
        if (!page) throw new Error("le navigateur n'a pas ouvert de page");

        ws = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', () => reject(new Error('CDP injoignable'))); });
        let seq = 0;
        const pending = new Map();
        const cmd = (method, params = {}) => new Promise((resolve, reject) => {
            const id = ++seq;
            pending.set(id, { resolve, reject, method });
            ws.send(JSON.stringify({ id, method, params }));
        });
        const exceptions = [];
        const refused = new Set();
        const CORS = ['Origin', 'Headers', 'Methods'].map((x) => ({ name: 'Access-Control-Allow-' + x, value: '*' }));
        ws.addEventListener('message', (ev) => {
            const d = JSON.parse(ev.data);
            if (d.id && pending.has(d.id)) {
                const p = pending.get(d.id);
                pending.delete(d.id);
                if (d.error) p.reject(new Error(`${p.method} : ${d.error.message}`));
                else p.resolve(d.result);
            }
            if (d.method === 'Fetch.requestPaused') {
                const { requestId, request } = d.params;
                const u = new URL(request.url);
                if ((u.origin === BASE && !u.pathname.startsWith('/__kaona')) || u.origin === local) { cmd('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
                const r = u.origin === BASE ? null : answer(u, request);
                if (r) {
                    cmd('Fetch.fulfillRequest', {
                        requestId, responseCode: r.status || 200,
                        responseHeaders: [...CORS, { name: 'Content-Type', value: 'application/json' }],
                        body: Buffer.from(request.method === 'OPTIONS' ? '' : JSON.stringify(r.body)).toString('base64'),
                    }).catch(() => {});
                    return;
                }
                refused.add(u.origin + (u.origin === BASE ? u.pathname : ''));
                cmd('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
            }
            if (d.method === 'Runtime.exceptionThrown') {
                const e = d.params.exceptionDetails;
                exceptions.push((e.exception && e.exception.description) || e.text);
            }
        });
        const evaluate = async (expression) => {
            const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
            return r.result.value;
        };
        /** Waits for a page expression to be true (an error meanwhile is a page still loading). */
        const until = async (expression, ms = 30000) => {
            for (const end = Date.now() + ms; Date.now() < end;) {
                try { if (await evaluate(expression)) return true; } catch { /* navigating */ }
                await sleep(100);
            }
            return false;
        };
        const shot = async (file) => {
            const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(file, Buffer.from(data, 'base64'));
        };
        await cmd('Runtime.enable');
        await cmd('Page.enable');
        await cmd('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
        return { BASE, cmd, evaluate, until, shot, exceptions, refused, close };
    } catch (e) {
        await close();
        throw e;
    }
}
