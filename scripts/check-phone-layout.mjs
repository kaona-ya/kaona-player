// The page layout at a phone's size and a desktop's, in a real browser: what
// scripts/check.mjs cannot see, since it never opens the interface. Kaona
// 0.2.19 went out with the phone's drawer back in the grid and a page 75 px
// wide (a Living Cover rule at the end of theme.css, fixed by 0681244).
//
//   node scripts/check-phone-layout.mjs [--chrome <path>] [--shots <folder>]
//   npm run check:layout
//
// Vite runs in this process on a free port (never 1420, 1421 or 5174), in demo
// mode (no kaona-api); a headless Chrome, else Edge, is driven through CDP with
// Node's own WebSocket: no dependency. At 375 × 812 then 1024 × 768, in each
// theme of themes.js (document.documentElement.dataset.theme), with each look
// (LOOKS, document.documentElement.dataset.look; Uppwind also without its rail):
//   phone    .kaona has one column the width of the screen, .kaona__side is
//            fixed (and out of sight while closed), .kaona__main is as wide
//            as the screen;
//   desktop  the sidebar and the content side by side.
// Nothing leaves the machine: every request but the dev server's is refused,
// and so is the dev bridge (/__kaona), which would eat a queued .kaona-cmd.js.
// release-all.mjs runs it before the version is bumped. No browser found: it
// says so and fails (CHROME_PATH or --chrome give one).

import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { THEMES, LOOKS } from '../src/app/themes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PHONE = { width: 375, height: 812, mobile: true };
const DESKTOP = { width: 1024, height: 768, mobile: false };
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

// One browser profile per use, removed at the end: under KAONA_CHROME_PROFILES when it is set, else the system's
// temporary folder.
const PROFILE = path.join(process.env.KAONA_CHROME_PROFILES || os.tmpdir(), 'kaona-layout-chrome');
function removeProfile() {
    for (let i = 0; i < 20; i++) {
        try { fs.rmSync(PROFILE, { recursive: true, force: true }); return; } catch { /* the browser still holds a file */ }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
    }
}

// What the page measures, once per theme.
const MEASURE = `(() => {
    const box = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const b = el.getBoundingClientRect();
        return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), bottom: Math.round(b.bottom), width: Math.round(b.width), position: getComputedStyle(el).position };
    };
    const k = document.querySelector('.kaona');
    return {
        theme: document.documentElement.dataset.theme,
        look: document.documentElement.dataset.look,
        folded: document.documentElement.classList.contains('lk-folded'),
        screen: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        columns: k ? getComputedStyle(k).gridTemplateColumns.split(' ').filter(Boolean) : [],
        kaona: box('.kaona'), side: box('.kaona__side'), main: box('.kaona__main'),
    };
})()`;

const near = (a, b) => Math.abs(a - b) <= 1;

function phoneProblems(m) {
    const p = [];
    if (!m.kaona || !m.side || !m.main) return ['.kaona, .kaona__side ou .kaona__main absent'];
    if (m.columns.length !== 1 || !near(parseFloat(m.columns[0]), m.screen)) p.push(`.kaona a ${m.columns.length} colonne(s) (${m.columns.join(' ')}), attendu une seule de ${m.screen}px`);
    if (!near(m.kaona.width, m.screen)) p.push(`.kaona fait ${m.kaona.width}px de large sur ${m.screen}px`);
    if (m.side.position !== 'fixed') p.push(`.kaona__side est en position: ${m.side.position}, attendu fixed (le tiroir)`);
    else if (m.side.right > 0) p.push(`le tiroir fermé est visible (bord droit à ${m.side.right}px)`);
    if (!near(m.main.left, 0) || !near(m.main.width, m.screen)) p.push(`.kaona__main va de ${m.main.left} à ${m.main.right}px, attendu 0 à ${m.screen}px`);
    if (m.scrollWidth > m.screen + 1) p.push(`la page défile de côté (${m.scrollWidth}px pour ${m.screen}px)`);
    return p;
}

function desktopProblems(m) {
    const p = [];
    if (!m.kaona || !m.side || !m.main) return ['.kaona, .kaona__side ou .kaona__main absent'];
    if (m.columns.length !== 2) p.push(`.kaona a ${m.columns.length} colonne(s) (${m.columns.join(' ')}), attendu 2 (barre latérale, contenu)`);
    if (m.side.position === 'fixed') p.push('.kaona__side est en position: fixed (le tiroir du téléphone) sur grand écran');
    // Kaona's sidebar touches the window's edge; Uppwind's is a card floating 10 px away from it (look-uppwind.css),
    // folded into a pill of icons (its rail) until it is opened.
    const sideLeft = m.look === 'uppwind' ? m.side.left >= 0 && m.side.left <= 16 : near(m.side.left, 0);
    const sideWide = m.folded ? m.side.width >= 44 && m.side.width <= 72 : m.side.width >= 120;
    if (!sideLeft || !sideWide) p.push(`la barre latérale va de ${m.side.left} à ${m.side.right}px${m.folded ? ' (repliée)' : ''}`);
    if (m.main.left < m.side.right - 1 || !near(m.main.right, m.screen) || m.main.width < m.screen / 2) p.push(`le contenu va de ${m.main.left} à ${m.main.right}px, la barre latérale finit à ${m.side.right}px`);
    if (m.side.top >= m.main.bottom || m.main.top >= m.side.bottom) p.push('la barre latérale et le contenu ne sont pas côte à côte');
    if (m.scrollWidth > m.screen + 1) p.push(`la page défile de côté (${m.scrollWidth}px pour ${m.screen}px)`);
    return p;
}

async function main() {
    const browser = findBrowser();
    if (!browser) {
        console.log('✗ aucun navigateur (Chrome, Chromium ou Edge) : mise en page non vérifiée (CHROME_PATH ou --chrome)');
        return 1;
    }
    const shots = option('--shots');
    if (shots) fs.mkdirSync(shots, { recursive: true });

    // Vite, as `npm run dev` would, but on a port of its own, without HMR and
    // with its own cache (a `tauri dev` may be using node_modules/.vite).
    const port = await freePort();
    if (RESERVED.includes(port)) throw new Error(`port ${port} réservé`);
    process.env.VITE_KAONA_API = '';
    const { createServer } = await import('vite');
    const vite = await createServer({
        root,
        configFile: path.join(root, 'vite.config.js'),
        cacheDir: path.join(root, 'node_modules/.vite-layout'),
        logLevel: 'error',
        server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
    });
    await vite.listen();
    const BASE = `http://127.0.0.1:${port}`;

    fs.rmSync(PROFILE, { recursive: true, force: true });
    fs.mkdirSync(PROFILE, { recursive: true });
    const chrome = spawn(browser, [
        '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`,
        '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
        '--disable-background-networking', '--disable-component-update', '--mute-audio', '--hide-scrollbars',
        'about:blank',
    ], { stdio: 'ignore', windowsHide: true });

    let ws = null;
    let passed = 0;
    const failures = [];
    try {
        // The port the browser chose, written in its profile.
        let cdpPort = 0;
        for (let i = 0; i < 120 && !cdpPort; i++) {
            try { cdpPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch { /* starting */ }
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
                if (u.origin === BASE && !u.pathname.startsWith('/__kaona')) cmd('Fetch.continueRequest', { requestId }).catch(() => {});
                else { refused.add(u.origin + (u.origin === BASE ? u.pathname : '')); cmd('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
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
        await cmd('Runtime.enable');
        await cmd('Page.enable');
        await cmd('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

        const test = async (name, fn) => {
            try { await fn(); passed++; console.log('  ok  ', name); }
            catch (e) { failures.push(name); console.log('  FAIL', name); console.log('       ' + String(e.message || e).split('\n').join('\n       ')); }
        };

        for (const [label, size, problems] of [['téléphone', PHONE, phoneProblems], ['bureau', DESKTOP, desktopProblems]]) {
            await cmd('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: size.mobile });
            await cmd('Emulation.setTouchEmulationEnabled', size.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
            exceptions.length = 0;
            await cmd('Page.navigate', { url: `${BASE}/` });
            // Booted: window.kaona is set at the end of main.js.
            let booted = false;
            for (let i = 0; i < 150 && !booted; i++) {
                await sleep(200);
                try { booted = await evaluate(`!!(window.kaona && document.querySelector('#sidebar')?.children.length && document.readyState === 'complete')`); } catch { /* navigating */ }
            }
            if (!booted) {
                failures.push(`${label} : démarrage`);
                console.log(`  FAIL ${label} ${size.width} × ${size.height} : l'app n'a pas démarré en 30 s`);
                for (const e of exceptions.slice(0, 3)) console.log('       ' + String(e).split('\n')[0]);
                continue;
            }
            await evaluate('document.fonts.ready.then(() => true)');
            await sleep(300);
            // Each look; Uppwind's as it starts (the sidebar folded into its rail), then with its rail switched off.
            const variants = LOOKS.flatMap((look) => (look === 'uppwind' ? [[look, ''], [look, 'rail']] : [[look, '']]));
            for (const [look, off] of variants) {
                // The « Uppwind » theme is the dark palette with the Uppwind look: both are covered by the others.
                for (const [theme] of THEMES.filter(([id]) => id !== 'uppwind')) {
                    const named = look === 'kaona' ? `thème ${theme}` : `thème ${theme}, style ${look}${off ? ' sans ' + off : ''}`;
                    await test(`${label} ${size.width} × ${size.height}, ${named}`, async () => {
                        const set = `localStorage.removeItem('kaona:lookRail'), document.documentElement.dataset.lookOff = ${JSON.stringify(off)}, document.documentElement.dataset.look = ${JSON.stringify(look)}, document.documentElement.dataset.theme = ${JSON.stringify(theme)}`;
                        const m = await evaluate(`(${set}, new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => ${MEASURE})`);
                        if (m.theme !== theme) throw new Error(`le thème est resté ${m.theme}`);
                        if (shots) {
                            const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
                            fs.writeFileSync(path.join(shots, `layout-${size.width}x${size.height}-${theme}${look === 'kaona' ? '' : '-' + look}${off ? '-sans-' + off : ''}.png`), Buffer.from(data, 'base64'));
                        }
                        const p = problems(m);
                        if (p.length) throw new Error(p.join('\n'));
                    });
                }
            }
            await evaluate(`document.documentElement.dataset.look = 'kaona', document.documentElement.dataset.lookOff = ''`);
            await test(`${label} : aucune exception de la page au démarrage`, async () => {
                if (exceptions.length) throw new Error(exceptions.slice(0, 3).map((e) => String(e).split('\n')[0]).join('\n'));
            });
        }
        if (refused.size) console.log(`  (requêtes refusées : ${[...refused].join(', ')})`);
    } finally {
        try { ws && ws.close(); } catch { /* closed */ }
        try { chrome.kill(); } catch { /* gone */ }
        await vite.close().catch(() => {});
        await sleep(400);
        removeProfile();
    }

    if (failures.length) {
        console.log(`✗ mise en page : ${failures.length} échec(s), ${passed} passed`);
        return 1;
    }
    console.log(`✓ mise en page : ${passed} passed`);
    return 0;
}

main().then((code) => process.exit(code), (e) => { console.log(`✗ mise en page : ${e.message || e}`); process.exit(1); });
