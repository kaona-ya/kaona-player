// « Swipes du jour » beside Home's carousel, in a real browser (3 Dec. 2026, Lucas: « Swipes n'apparaît plus sur la
// même ligne que le carrousel »). The web version in the desktop top-bar layout (« a »), with a small fake library
// on the page's storage and a fake deck from the demo client; nothing leaves the machine.
//   node scripts/check-home-swipe.mjs [--chrome <path>] [--shots <folder>] [--lang fr|en|…]   (French by default:
//   Lucas's language, and its labels are the widest of the top bar)
//
// What it holds to: in the 1280 px window Kaolu Player opens with, and at 1400 px, the card stands on the
// carousel's line, the playlists' bar folded or not, the friends' panel out too at 1400 px; in a narrower page the
// card goes back to its own section, then comes back when there is room again (no reload: the page's width).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const option = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 5174 is the Uppwind site's on Lucas's machine, 1420/1421 the app's dev server.
const RESERVED = [1420, 1421, 5174];
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

function findBrowser() {
    const local = process.env.LOCALAPPDATA;
    return [
        option('--chrome'), process.env.CHROME_PATH,
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        local && path.join(local, 'Google/Chrome/Application/chrome.exe'),
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
    ].find((p) => p && fs.existsSync(p)) || null;
}

// One browser profile per use, removed at the end: under KAONA_CHROME_PROFILES when it is set, else the system's
// temporary folder.
const PROFILE = path.join(process.env.KAONA_CHROME_PROFILES || os.tmpdir(), 'kaona-home-swipe-chrome');

// Ten albums of six songs (the shortcut tiles), a mock session (the deck is asked only signed in).
const tracks = [];
for (let a = 0; a < 10; a++) {
    for (let n = 0; n < 6; n++) tracks.push({ id: `local:essai${a}-${n}`, path: `C:/Musique/A${a}/${n}.flac`, folder: 'C:/Musique', title: `Titre ${a}.${n}`, artist: `Artiste ${a}`, album: `Album ${a}`, duration: 200 + n, trackNo: n + 1 });
}
const SEED = { tracks, folders: [{ path: 'C:/Musique' }], servers: [], playLog: [], likes: [], playlists: [], playlistItems: {}, settings: { 'kaona:session': { email: 'essai@kaona.test', handle: 'essai', signedInAt: 1764720000000, mock: true } }, seq: 100 };
const DECK = { date: '2026-12-03', total: 8, cards: Array.from({ length: 8 }, (_, i) => ({ id: 'dz:' + (1000 + i), title: `Carte ${i + 1}`, artist: `Artiste Swipe ${i}`, album: `Album Swipe ${i}`, year: 2024, cover: `https://covers.kaona.test/${i}.svg`, why: { text: 'Proche de Artiste 1', kind: 'artist' }, duration: 210 })) };
const COLORS = ['#7c3aed', '#0f766e', '#b45309', '#be185d', '#15803d', '#1d4ed8', '#9333ea', '#dc2626'];
const cover = (i) => `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="${COLORS[i % COLORS.length]}"/><circle cx="150" cy="150" r="80" fill="rgba(255,255,255,.25)"/></svg>`;

const MEASURE = `(() => {
    const page = document.querySelector('#app .page--home');
    const box = (sel) => { const el = page && page.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), width: Math.round(b.width) }; };
    return {
        layout: document.documentElement.dataset.deskLayout || '',
        page: page ? Math.round(page.getBoundingClientRect().width) : 0,
        side: !!(page && page.querySelector(':scope > .sw.sw--side')),
        hero: box(':scope > .desk-hero'), sw: box(':scope > .sw:not([hidden])'), tiles: box('.home__recent > .tiles'),
    };
})()`;

function besideProblems(m, { minHero = 300 } = {}) {
    const p = [];
    if (!m.hero || !m.sw || !m.tiles) return [`carrousel, carte ou tuiles absents (${JSON.stringify(m)})`];
    if (!m.side) p.push(`la carte n'est pas à côté du carrousel (page de ${m.page}px)`);
    if (m.sw.top !== m.hero.top) p.push(`pas sur la même ligne : carrousel à ${m.hero.top}px, carte à ${m.sw.top}px`);
    if (m.hero.right > m.sw.left) p.push(`ordre attendu carrousel | carte : ${m.hero.left}-${m.hero.right}, ${m.sw.left}-${m.sw.right}`);
    if (m.page >= 1040) {
        // La petite grille à droite de la carte, sur la même ligne et de la même hauteur.
        if (m.tiles.top !== m.hero.top || m.tiles.left < m.sw.right) p.push(`la grille n'est pas à droite de la carte : ${m.tiles.left}px, ${m.tiles.top}px (carte jusqu'à ${m.sw.right}px, ${m.sw.top}px)`);
    } else if (m.tiles.top <= m.hero.top || Math.abs(m.tiles.left - m.hero.left) > 1 || Math.abs(m.tiles.right - m.sw.right) > 1) p.push(`les pochettes ne sont pas dessous, sur toute la largeur : ${m.tiles.left}-${m.tiles.right}`);
    if (m.hero.width < minHero) p.push(`carrousel trop étroit : ${m.hero.width}px`);
    return p;
}
function ownSectionProblems(m) {
    if (!m.hero || !m.sw) return [`carrousel ou carte absents (${JSON.stringify(m)})`];
    const p = [];
    if (m.side) p.push(`la carte reste à côté du carrousel sur une page de ${m.page}px`);
    if (m.sw.top <= m.hero.top) p.push(`la carte n'est pas sous le carrousel (${m.sw.top}px, carrousel à ${m.hero.top}px)`);
    return p;
}

async function main() {
    const browser = findBrowser();
    if (!browser) { console.log('✗ aucun navigateur (Chrome, Chromium ou Edge) : accueil non vérifié (CHROME_PATH ou --chrome)'); return 1; }
    const shots = option('--shots');
    if (shots) fs.mkdirSync(shots, { recursive: true });

    const port = await freePort();
    if (RESERVED.includes(port)) throw new Error(`port ${port} réservé`);
    process.env.VITE_KAONA_API = '';
    const { createServer } = await import('vite');
    const vite = await createServer({ root, configFile: path.join(root, 'vite.config.js'), cacheDir: path.join(root, 'node_modules/.vite-home-swipe'), logLevel: 'error', server: { port, strictPort: true, host: '127.0.0.1', hmr: false } });
    await vite.listen();
    const BASE = `http://127.0.0.1:${port}`;

    fs.rmSync(PROFILE, { recursive: true, force: true });
    fs.mkdirSync(PROFILE, { recursive: true });
    const chrome = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore', windowsHide: true });

    let ws = null;
    let passed = 0;
    const failures = [];
    try {
        let cdpPort = 0;
        for (let i = 0; i < 120 && !cdpPort; i++) {
            try { cdpPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch { /* starting */ }
            if (!cdpPort) await sleep(250);
        }
        if (!cdpPort) throw new Error(`le navigateur n'a pas démarré (${browser})`);
        let target = null;
        for (let i = 0; i < 40 && !target; i++) {
            try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* not yet */ }
            if (!target) await sleep(250);
        }
        if (!target) throw new Error("le navigateur n'a pas ouvert de page");
        ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', () => reject(new Error('CDP injoignable'))); });
        let seq = 0;
        const pending = new Map();
        const cmd = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject, method }); ws.send(JSON.stringify({ id, method, params })); });
        const exceptions = [];
        ws.addEventListener('message', async (ev) => {
            const d = JSON.parse(ev.data);
            if (d.id && pending.has(d.id)) {
                const p = pending.get(d.id);
                pending.delete(d.id);
                if (d.error) p.reject(new Error(`${p.method} : ${d.error.message}`)); else p.resolve(d.result);
            }
            if (d.method === 'Runtime.exceptionThrown') { const e = d.params.exceptionDetails; exceptions.push((e.exception && e.exception.description) || e.text); }
            if (d.method !== 'Fetch.requestPaused') return;
            const { requestId, request } = d.params;
            const u = new URL(request.url);
            const fulfill = (body, type) => cmd('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Access-Control-Allow-Origin', value: '*' }], body: Buffer.from(body).toString('base64') }).catch(() => {});
            if (u.hostname === 'covers.kaona.test') return fulfill(cover(Number((u.pathname.match(/(\d+)/) || [])[1] || 0)), 'image/svg+xml');
            // The computer's platform (the web one says neither desktop nor Windows) and a deck from the demo client.
            if (u.origin === BASE && (u.pathname === '/src/hosts/host-web.js' || u.pathname === '/src/kaona-client/index.js')) {
                let body = await (await fetch(request.url)).text();
                const before = body;
                if (u.pathname === '/src/hosts/host-web.js') body = body.replace("kind: 'web',", "kind: 'web', desktop: true, os: 'windows',");
                else body = body.replace(/async swipeDeck\(\) \{ throw Object\.assign\([^\n]*\n/, `async swipeDeck() { return ${JSON.stringify(DECK)}; },\n`);
                if (body === before) exceptions.push(`banc : ${u.pathname} n'a pas pu être adapté`);
                return fulfill(body, 'text/javascript');
            }
            if (u.origin === BASE) return cmd('Fetch.continueRequest', { requestId }).catch(() => {});
            return cmd('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        });
        const evaluate = async (expression) => {
            const r = await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
            if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
            return r.result.value;
        };
        await cmd('Runtime.enable');
        await cmd('Page.enable');
        await cmd('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
        // Inside Kaolu Player (frame-boot.js sets it there), the top-bar layout, the fake library.
        await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `
            (function mark() {
                const set = () => { document.documentElement.dataset.inPlayer = '1'; };
                if (document.documentElement) set();
                else new MutationObserver((r, o) => { if (document.documentElement) { set(); o.disconnect(); } }).observe(document, { childList: true });
            })();
            if (!localStorage.getItem('kaona:db:v1')) localStorage.setItem('kaona:db:v1', ${JSON.stringify(JSON.stringify(SEED))});
            localStorage.setItem('kaona:deskLayout', 'a');
            localStorage.setItem('kaona:locale', ${JSON.stringify(option('--lang') || 'fr')});
        ` });

        const shoot = async (name) => {
            if (!shots) return;
            const { data } = await cmd('Page.captureScreenshot', { format: 'png' });
            fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
        };
        // Home with its carousel and the card shown, then a moment for the observers.
        const openHome = async (width, { folded }) => {
            await cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
            await cmd('Page.navigate', { url: `${BASE}/#/home` });
            await sleep(300);
            await evaluate(`localStorage.setItem('kaona:sidebarRail', ${JSON.stringify(folded ? '1' : '0')}); true`);
            await cmd('Page.reload', { ignoreCache: false });
            let ready = false;
            for (let i = 0; i < 150 && !ready; i++) {
                await sleep(200);
                try { ready = await evaluate(`!!(window.kaona && document.querySelector('#app .page--home > .desk-hero') && document.querySelector('#app .page--home > .sw:not([hidden])') && document.documentElement.classList.contains('k-rail') === ${!!folded})`); } catch { /* loading */ }
            }
            if (!ready) throw new Error(`l'accueil n'a pas montré carrousel et carte en 30 s${exceptions.length ? ' : ' + String(exceptions[0]).split('\n')[0] : ''}`);
            await sleep(700);
        };
        const test = async (name, fn) => {
            try { await fn(); passed++; console.log('  ok  ', name); }
            catch (e) { failures.push(name); console.log('  FAIL', name); console.log('       ' + String(e.message || e).split('\n').join('\n       ')); }
        };

        for (const [width, folded, label] of [[1280, false, 'fenêtre de 1280 px (taille d\'ouverture)'], [1400, false, '1400 px'], [1280, true, '1280 px, barre des playlists repliée'], [1400, true, '1400 px, barre des playlists repliée']]) {
            await test(`accueil, ${label} : Swipes sur la ligne du carrousel`, async () => {
                await openHome(width, { folded });
                const m = await evaluate(MEASURE);
                await shoot(`accueil-${width}${folded ? '-repliee' : ''}`);
                const p = besideProblems(m);
                if (p.length) throw new Error(p.join('\n'));
            });
        }
        await test('barre du haut à 1400 px : Accueil puis Découvrir, « Local » en dernier, la cloche à gauche de Messages', async () => {
            await openHome(1400, { folded: false });
            const bar = await evaluate(`(() => {
                const side = document.querySelector('.kaona__side');
                const nav = side && side.querySelector('nav');
                const tabs = nav ? [...nav.children].filter((e) => e.offsetParent && e.textContent.trim()) : [];
                const more = tabs.find((e) => /^(Plus|More)$/.test((e.textContent || '').trim()));
                const first = tabs[0] ? (tabs[0].getAttribute('href') || tabs[0].dataset.route || tabs[0].textContent || '').trim() : '';
                const right = side ? [...side.querySelectorAll(':scope > .desk-right > *')].map((e) => e.className) : [];
                return { first, labels: tabs.map((e) => (e.textContent || '').trim()), more: !!more, right };
            })()`);
            const p = [];
            if (!/home|Accueil/.test(bar.first)) p.push(`premier onglet : « ${bar.first} » (${bar.labels.join(', ')})`);
            if (!/^(Découvrir|Discover)$/.test(bar.labels[1] || '') || bar.labels.at(-1) !== 'Local') p.push(`ordre : ${bar.labels.join(', ')}`);
            const bell = bar.right.findIndex((c) => /(^| )kbell( |$)/.test(c));
            const inbox = bar.right.findIndex((c) => /kinbox__btn/.test(c));
            if (bell < 0 || (inbox >= 0 && bell !== inbox - 1)) p.push(`boutons ronds : ${bar.right.join(' | ')}`);
            if (bar.more) console.log(`    (« Plus » à 1400 px : ${bar.labels.join(', ')})`);
            if (p.length) throw new Error(p.join('\n'));
        });
        await test('accueil, deux panneaux ouverts : la carte reste à 1400 px, passe dessous dans une page étroite, puis revient', async () => {
            await openHome(1400, { folded: false });
            const panel = (open) => evaluate(`document.documentElement.classList.toggle('has-fpanel', ${open}); true`);
            const at = async (width) => { await cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(900); return evaluate(MEASURE); };
            await panel(true);
            const p = besideProblems(await at(1400));
            await shoot('accueil-1400-deux-panneaux');
            const narrow = await at(1100);
            await shoot('accueil-1100-deux-panneaux');
            p.push(...ownSectionProblems(narrow));
            await panel(false);
            p.push(...besideProblems(await at(1400)));
            if (p.length) throw new Error(p.join('\n'));
        });
        await test('accueil : aucune exception de la page', async () => {
            if (exceptions.length) throw new Error(exceptions.slice(0, 3).map((e) => String(e).split('\n')[0]).join('\n'));
        });
    } finally {
        try { ws && ws.close(); } catch { /* closed */ }
        try { chrome.kill(); } catch { /* gone */ }
        await vite.close().catch(() => {});
        await sleep(400);
        for (let i = 0; i < 20; i++) {
            try { fs.rmSync(PROFILE, { recursive: true, force: true }); break; } catch { await sleep(150); }
        }
    }
    if (failures.length) { console.log(`✗ accueil et Swipes : ${failures.length} échec(s), ${passed} passed`); return 1; }
    console.log(`✓ accueil et Swipes : ${passed} passed`);
    return 0;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
