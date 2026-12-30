// Banc d'essai de la carte « Swipes du jour » (26 nov.) : Vite, une page qui monte swipeSection avec des faux
// (kaona, bibliothèque, lecteur, Audio silencieux qui ne décode rien), Chrome sans tête piloté par CDP (--mute-audio,
// rien ne sort de la machine : les pochettes https sont servies ici). Captures carte-*.png et vérification des gestes
// (souris, doigt vers le haut, à gauche, vers le bas, barre de l'extrait, touches). Pas lancé par check.mjs.
//   node scripts/bench-swipe.mjs . <dossier des captures>
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = path.resolve(process.argv[2]);
const shots = path.resolve(process.argv[3]);
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

const COLORS = [['#ff7a59', '#5b2a86'], ['#1fb6a6', '#14213d'], ['#f6c945', '#c0392b'], ['#6a8cff', '#0b0f2a'], ['#e85d9e', '#2c1a4a'], ['#9be15d', '#00495a']];
function coverSvg(n) {
    const [a, b] = COLORS[n % COLORS.length];
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
<radialGradient id="r" cx=".7" cy=".3" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
<rect width="600" height="600" fill="url(#g)"/><circle cx="${180 + n * 40}" cy="${380 - n * 25}" r="${150 + n * 10}" fill="url(#r)"/>
<circle cx="300" cy="300" r="${60 + n * 12}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="3"/>
<text x="40" y="560" font-family="Georgia, serif" font-size="44" fill="#fff" fill-opacity=".85">N° ${n}</text></svg>`;
}

const SONGS = [
    ['Kerala', 'Bonobo', 'Migration', 'Proche de Four Tet, que tu écoutes souvent ces derniers temps'],
    ['Baby', 'Four Tet', 'Sixteen Oceans', 'Proche de Caribou'],
    ['Odessa', 'Caribou', 'Swim', 'Proche de Floating Points'],
    ['Silhouettes', 'Floating Points', 'Crush', 'Proche de Bonobo'],
    ['Teardrop', 'Massive Attack', 'Mezzanine', 'Proche de Portishead'],
    ['Glory Box', 'Portishead', 'Dummy', 'Proche de Massive Attack'],
];

const BENCH = `<!doctype html><html lang="fr" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="color-scheme" content="dark"><title>Banc Swipes</title>
<script>
// Un Audio qui ne décode ni ne joue rien (jamais de son) : il dit seulement ce que ferait un vrai.
window.Audio = class SilentAudio {
  constructor() { this.paused = true; this.ended = false; this.currentTime = 0; this.duration = NaN; this.muted = true; this.volume = 0; this.src = ''; this.preload = ''; this._l = {}; }
  addEventListener(e, f) { (this._l[e] = this._l[e] || []).push(f); }
  emit(e) { (this._l[e] || []).forEach((f) => f()); }
  play() { this.paused = false; this.duration = 30; window.__audio = this; this.emit('loadedmetadata'); this.emit('play'); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.emit('pause'); } }
  removeAttribute() { this.src = ''; }
  load() {}
};
</script></head><body>
<div class="kaona" id="kaona"><header class="kaona__top" id="topbar"></header><aside class="kaona__side" id="sidebar"></aside>
<main class="kaona__main" id="app"><div class="page page--home" id="home"></div></main><footer class="kaona__bar" id="player-bar"></footer><nav class="kaona__tabs" id="tabbar"></nav></div>
<script type="module" src="/__bench.js"></script></body></html>`;

const BENCH_JS = `
import 'uppwind-music-player/music-player.css';
import '/src/theme.css';
import '/src/mobile.css';
import '/src/app/buttons.css';
import { h } from '/src/app/dom.js';
import { swipeSection } from '/src/app/swipe-view.js';
const SONGS = ${JSON.stringify(SONGS)};
const log = window.__log = [];
// ?whole : les titres ont leur durée (barre du titre entier, 30 nov.) et le faux lecteur joue (4 déc.).
const WHOLE = location.search.includes('whole');
const cards = SONGS.map((s, i) => ({ id: 'dz:' + (100 + i), title: s[0], artist: s[1], album: s[2], year: 2010 + i, ...(WHOLE ? { duration: 215 } : {}),
  cover: 'https://e-cdns-images.dzcdn.net/images/cover/bench' + i + '/250x250-000000-80-0-0.jpg', deezerId: String(100 + i),
  previewUrl: 'https://cdnt-preview.dzcdn.net/api/1/1/bench/' + i + '.mp3', why: { text: s[3], kind: 'artist' } }));
const kaona = { me: () => ({ id: 'bench' }), swipeDeck: async (mode, o) => (o && o.more ? { cards: [] } : { date: '2026-11-26', total: cards.length, cards }),
  swipeGesture: async (g) => { log.push('server:' + g.action + ':' + g.id); return { ok: true }; } };
const liked = new Set();
const library = { isLiked: (id) => liked.has(id), toggleLike: (id) => { liked.has(id) ? liked.delete(id) : liked.add(id); log.push('like:' + id); return true; },
  namedTrack: (s) => ({ id: 'named:' + s.title }), armNamed: (id) => id, findAlternativesSync: () => [] };
const q = [];
const main = window.__main = { playing: false, track: '', key: '', time: 0, duration: 0, subs: [] };
const tellMain = () => main.subs.forEach((f) => f(player.state()));
const player = { state: () => (WHOLE ? { playing: main.playing, track: main.track, ctx: { key: main.key }, time: main.time, duration: main.duration, loading: false } : { playing: false }),
  pause() { if (main.playing) { main.playing = false; log.push('main:pause'); tellMain(); } },
  play() { if (!main.playing && main.track) { main.playing = true; log.push('main:play'); tellMain(); } },
  on(f) { main.subs.push(f); },
  playTracks(ids, i, key) { log.push('main:playTracks:' + ids[0]); Object.assign(main, { track: ids[0], key, time: 0.5, duration: 215, playing: true }); tellMain(); return true; },
  seek(t) { log.push('main:seek:' + Math.round(t)); main.time = t; tellMain(); },
  addToQueue: (ids) => { q.push(...ids); log.push('queue:' + ids.join(',')); return true; },
  queue: () => ({ queue: q.slice() }), removeFromQueue: (i) => { log.push('unqueue:' + q[i]); q.splice(i, 1); return true; } };
const toast = (m) => log.push('toast:' + m);
const shelf = (title, n) => h('section', { class: 'section' }, h('h2', { class: 'section__title' }, title),
  h('div', { style: { display: 'flex', gap: '14px', overflow: 'hidden' } }, ...Array.from({ length: n }, () => h('div', { style: { flex: '0 0 120px', height: '120px', borderRadius: '10px', background: 'rgba(255,255,255,.06)' } }))));
const home = document.getElementById('home');
home.append(shelf('Écoutés récemment', 8), swipeSection({ kaona, library, player, toast }), shelf('Pour toi', 8), shelf('Tes playlists', 8));
window.__ready = true;
`;

const port = await freePort();
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);
const vite = await createServer({
    root, configFile: path.join(root, 'vite.config.js'), cacheDir: path.join(root, 'node_modules/.vite-swipe-bench'), logLevel: 'error',
    server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
    plugins: [{
        name: 'swipe-bench',
        resolveId(id) { return id === '/__bench.js' ? '\0bench.js' : null; },
        load(id) { return id === '\0bench.js' ? BENCH_JS : null; },
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                if (!req.url.startsWith('/__bench.html')) return next();
                const html = await server.transformIndexHtml('/__bench.html', BENCH);
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.end(html);
            });
        },
    }],
});
await vite.listen();
const BASE = `http://127.0.0.1:${port}`;

// Profil du navigateur d'essai : sous KAONA_CHROME_PROFILES s'il est donné, sinon le dossier temporaire du système.
const PROFILE = path.join(process.env.KAONA_CHROME_PROFILES || os.tmpdir(), 'kaona-swipe-bench');
fs.rmSync(PROFILE, { recursive: true, force: true });
fs.mkdirSync(PROFILE, { recursive: true });
const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => p && fs.existsSync(p));
const chrome = spawn(browser, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`, '--lang=fr', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--mute-audio', '--hide-scrollbars', 'about:blank',
], { stdio: 'ignore', windowsHide: true });

const results = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra ? ' — ' + extra : '')); };
let ws;
try {
    let cdpPort = 0;
    for (let i = 0; i < 120 && !cdpPort; i++) { try { cdpPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch {} if (!cdpPort) await sleep(250); }
    let page = null;
    for (let i = 0; i < 40 && !page; i++) { try { page = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch {} if (!page) await sleep(250); }
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', () => j(new Error('CDP'))); });
    let seq = 0; const pending = new Map(); const errors = [];
    const cmd = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject, method }); ws.send(JSON.stringify({ id, method, params })); });
    ws.addEventListener('message', (ev) => {
        const d = JSON.parse(ev.data);
        if (d.id && pending.has(d.id)) { const p = pending.get(d.id); pending.delete(d.id); d.error ? p.reject(new Error(p.method + ': ' + d.error.message)) : p.resolve(d.result); }
        if (d.method === 'Fetch.requestPaused') {
            const { requestId, request } = d.params;
            const u = new URL(request.url);
            const m = /\/cover\/bench(\d+)\//.exec(u.pathname);
            if (u.origin === BASE && !u.pathname.startsWith('/__kaona')) cmd('Fetch.continueRequest', { requestId }).catch(() => {});
            else if (m) cmd('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/svg+xml' }], body: Buffer.from(coverSvg(Number(m[1]))).toString('base64') }).catch(() => {});
            else cmd('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
        }
        if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
    });
    await cmd('Page.enable'); await cmd('Runtime.enable');
    await cmd('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    const evalJs = async (expr) => (await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;
    const shot = async (name, clipSel = null) => {
        let clip;
        if (clipSel) {
            const b = await evalJs(`(() => { const r = document.querySelector(${JSON.stringify(clipSel)}).getBoundingClientRect(); return { x: Math.max(0, r.left - 16), y: Math.max(0, r.top - 16), width: r.width + 32, height: r.height + 32 }; })()`);
            clip = { ...b, scale: 1 };
        }
        const { data } = await cmd('Page.captureScreenshot', { format: 'png', ...(clip ? { clip, captureBeyondViewport: true } : {}) });
        const f = path.join(shots, name);
        fs.writeFileSync(f, Buffer.from(data, 'base64'));
        console.log('  capture ' + f);
    };
    const box = (sel) => evalJs(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, top: r.top, left: r.left }; })()`);
    const title = () => evalJs(`document.querySelector('.sw-card__title').textContent`);
    const logNow = () => evalJs('window.__log.slice()');
    const load = async (size) => {
        await cmd('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.dpr || 1, mobile: size.mobile });
        await cmd('Emulation.setTouchEmulationEnabled', size.mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
        await cmd('Page.navigate', { url: BASE + '/__bench.html' });
        for (let i = 0; i < 80; i++) { await sleep(200); if (await evalJs(`!!(window.__ready && document.querySelector('.sw-card__img') && document.querySelector('.sw-card__img').complete && !document.querySelector('.sw[hidden]'))`)) break; }
        await sleep(500);
        // The section in view.
        await evalJs(`document.querySelector('.sw').scrollIntoView({ block: 'start' }); document.getElementById('app').scrollTop -= 12; true`);
        await sleep(200);
    };
    const mouse = (type, x, y, extra = {}) => cmd('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const touch = (type, x, y) => cmd('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });

    // SWIPE_WHOLE=1 : seulement le titre entier (la suite du banc a ses propres échecs, plus anciens).
    const wholeSong = async () => {
        // ----- Le titre entier (4 déc. : curseur qui revenait au début, plusieurs clics, lecture impossible à arrêter) -----
        await cmd('Emulation.setTouchEmulationEnabled', { enabled: false });
        await cmd('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
        await cmd('Page.navigate', { url: BASE + '/__bench.html?whole=1' });
        for (let i = 0; i < 80; i++) { await sleep(200); if (await evalJs(`!!(window.__ready && document.querySelector('.sw-card__img'))`)) break; }
        await sleep(500);
        await evalJs(`document.querySelector('.sw').scrollIntoView({ block: 'start' }); true`);
        await sleep(200);
        let cw = await box('.sw-card');
        await mouse('mouseMoved', cw.x, cw.y);
        await sleep(300);
        let wb = await box('.sw-seek__bar');
        const clickBar = async (f) => { await mouse('mousePressed', wb.left + wb.w * f, wb.y); await mouse('mouseReleased', wb.left + wb.w * f, wb.y); await sleep(250); };
        await clickBar(0.5);
        await sleep(600);
        let lw = await logNow();
        check('titre entier : un clic lance le titre une fois', lw.filter((x) => x.startsWith('main:playTracks')).length === 1, lw.join(' | '));
        await evalJs(`(() => { window.__main.time = 107; window.__main.subs.forEach((f) => f({})); return true; })()`);
        await sleep(700);
        check('titre entier : la barre suit le lecteur (1:47 / 3:35)', await evalJs(`(() => { const t = (document.querySelector('.sw-seek__bar').getAttribute('aria-valuetext') || '').split(' · '); const p = parseFloat(getComputedStyle(document.querySelector('.sw-seek')).getPropertyValue('--p')); return t[0] === '1:47' && t[1] === '3:35' && p > 0.45 && p < 0.55; })()`),
            await evalJs(`document.querySelector('.sw-seek__bar').getAttribute('aria-valuetext')`));
        check('titre entier : aucune durée écrite sur la pochette', await evalJs(`!/\\d:\\d\\d/.test(document.querySelector('.sw-seek').textContent)`));
        wb = await box('.sw-seek__bar');
        await clickBar(0.8); await clickBar(0.6); await clickBar(0.9);
        lw = await logNow();
        check('titre entier : les clics suivants déplacent, sans relancer', lw.filter((x) => x.startsWith('main:playTracks')).length === 1 && lw.filter((x) => x.startsWith('main:seek')).length >= 3, lw.join(' | '));
        await shot('carte-titre-entier.png', '.sw');
        const pw = await box('.sw-card__play');
        check('titre entier : ▶ dit « pause » pendant le titre', await evalJs(`document.querySelector('.sw-card__play').classList.contains('is-playing')`));
        await mouse('mousePressed', pw.x, pw.y); await mouse('mouseReleased', pw.x, pw.y);
        await sleep(300);
        check('titre entier : ▶ met le lecteur en pause', (await logNow()).includes('main:pause') && !(await evalJs('window.__main.playing')));
    };
    if (process.env.SWIPE_WHOLE) { await wholeSong(); check('aucune exception de la page', errors.length === 0, errors.join(' / ')); throw Object.assign(new Error('fini'), { done: true }); }

    // ----- Desktop -----
    await load({ width: 1280, height: 860, mobile: false, dpr: 1 });
    check('bureau : une seule carte, plus de tuiles ni de fenêtre', await evalJs(`document.querySelectorAll('.sw-card').length === 1 && !document.querySelector('.sw-tile, .sw-tiles, .sw-peek, .sw-peek-wrap')`));
    const cover = await evalJs(`document.querySelector('.sw-card__img').getAttribute('src')`);
    check('bureau : pochette demandée en 600 × 600', /600x600/.test(cover), cover);
    check('bureau : « Proche de… » sur une ligne, coupé', await evalJs(`(() => { const w = document.querySelector('.sw-card__why'); const cs = getComputedStyle(w); return cs.whiteSpace === 'nowrap' && cs.textOverflow === 'ellipsis' && w.getBoundingClientRect().height < 26 && w.scrollWidth > w.clientWidth; })()`));
    check('bureau : deux cartes derrière (la pile)', await evalJs(`[...document.querySelectorAll('.sw-back')].filter((b) => !b.hidden && b.querySelector('img')).length === 2`));
    check('bureau : barre d’extrait cachée avant la lecture', await evalJs(`!document.querySelector('.sw-seek').classList.contains('is-on')`));
    check('bureau : aucun backdrop-filter dans la section', await evalJs(`[...document.querySelectorAll('.sw *')].every((el) => { const cs = getComputedStyle(el); return (cs.backdropFilter || 'none') === 'none' && (cs.webkitBackdropFilter || 'none') === 'none'; })`));
    await shot('carte-bureau.png', '.sw');

    // Dragged right, mid-way: the card turns, « Garder » shows.
    let c = await box('.sw-card');
    await mouse('mousePressed', c.x, c.y);
    for (let i = 1; i <= 12; i++) await mouse('mouseMoved', c.x + i * 10, c.y + i * 0.6);
    await sleep(80);
    check('bureau : la carte suit la souris et s’incline', /rotate\(/.test(await evalJs(`document.querySelector('.sw-card').style.transform`)));
    check('bureau : « Garder » se montre en glissant à droite', Number(await evalJs(`document.querySelector('.sw-tag--keep').style.opacity`)) > 0.9);
    await shot('carte-bureau-glisse.png', '.sw');
    await mouse('mouseReleased', c.x + 120, c.y + 7);
    await sleep(450);
    let lg = await logNow();
    check('bureau : lâchée à droite = gardée (like + keep au serveur)', lg.includes('server:keep:dz:100') && lg.some((x) => x.startsWith('like:named:Kerala')), lg.join(' | '));
    check('bureau : la carte suivante est en haut', (await title()) === 'Baby');

    // A short drag springs back.
    c = await box('.sw-card');
    await mouse('mousePressed', c.x, c.y);
    for (let i = 1; i <= 6; i++) { await mouse('mouseMoved', c.x - i * 5, c.y); await sleep(40); }
    await sleep(120);
    await mouse('mouseReleased', c.x - 30, c.y);
    await sleep(450);
    check('bureau : un petit glissé revient à sa place', (await title()) === 'Baby' && (await evalJs(`document.querySelector('.sw-card').style.transform`)) === '');

    // ▶ plays (silent fake), the bar shows; dragging the bar never swipes.
    const pb = await box('.sw-card__play');
    await mouse('mousePressed', pb.x, pb.y); await mouse('mouseReleased', pb.x, pb.y);
    await sleep(200);
    await evalJs(`(() => { const a = window.__audio; a.currentTime = 11; a.emit('timeupdate'); return true; })()`);
    await sleep(350);
    check('bureau : ▶ lance l’extrait (Audio muet), la barre apparaît', await evalJs(`document.querySelector('.sw-card__play').classList.contains('is-playing') && document.querySelector('.sw-seek').classList.contains('is-on') && window.__audio.muted`));
    await shot('carte-bureau-lecture.png', '.sw');
    const sb = await box('.sw-seek__bar');
    await mouse('mousePressed', sb.left + sb.w * 0.2, sb.y);
    for (let i = 1; i <= 10; i++) await mouse('mouseMoved', sb.left + sb.w * (0.2 + i * 0.05), sb.y);
    await mouse('mouseReleased', sb.left + sb.w * 0.7, sb.y);
    await sleep(300);
    const t1 = await evalJs('window.__audio.currentTime');
    check('bureau : la barre déplace l’extrait sans swiper', (await title()) === 'Baby' && Math.abs(t1 - 21) < 1.5, 'currentTime ' + t1);

    // Held still, then let go: springs back (no throw from the speed it had).
    c = await box('.sw-card');
    await mouse('mousePressed', c.x, c.y);
    for (let i = 1; i <= 6; i++) await mouse('mouseMoved', c.x + i * 9, c.y);
    await sleep(250);
    await mouse('mouseReleased', c.x + 54, c.y);
    await sleep(450);
    check('bureau : tenue immobile puis lâchée, la carte revient', (await title()) === 'Baby' && !(await logNow()).includes('server:keep:dz:101'));

    // Keys: the card focused.
    await evalJs(`document.querySelector('.sw-card').focus(); true`);
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' });
    await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await sleep(150);
    check('bureau : Espace met l’extrait en pause', await evalJs(`window.__audio.paused === true`));
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    await sleep(400);
    lg = await logNow();
    check('bureau : ↑ ajoute à la file (keep au serveur)', lg.includes('queue:named:Baby') && lg.includes('server:keep:dz:101') && (await title()) === 'Odessa', lg.slice(-4).join(' | '));
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await sleep(400);
    lg = await logNow();
    check('bureau : Retour arrière annule (sorti de la file)', lg.includes('unqueue:named:Baby') && (await title()) === 'Baby', lg.slice(-3).join(' | '));
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
    await sleep(400);
    // A key held down (auto-repeat): once only.
    const before = (await logNow()).filter((x) => x.startsWith('server:')).length;
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, autoRepeat: true });
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, autoRepeat: true });
    await sleep(300);
    check('bureau : une touche tenue n’agit qu’une fois', (await logNow()).filter((x) => x.startsWith('server:')).length === before);
    check('bureau : ← passe', (await logNow()).includes('server:skip:dz:101') && (await title()) === 'Odessa');
    // Hover without focus.
    await evalJs(`document.activeElement.blur(); true`);
    c = await box('.sw-card');
    await mouse('mouseMoved', c.x, c.y, { buttons: 0 });
    await cmd('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await sleep(400);
    check('bureau : → garde avec la souris sur la section', (await logNow()).includes('server:keep:dz:102') && (await title()) === 'Silhouettes');
    // The buttons.
    const qb = await box('.sw-mini--queue');
    await mouse('mousePressed', qb.x, qb.y); await mouse('mouseReleased', qb.x, qb.y);
    await sleep(400);
    check('bureau : le bouton ↑ ajoute à la file', (await logNow()).includes('queue:named:Silhouettes') && (await title()) === 'Teardrop');

    // ----- Phone 375 -----
    await load({ width: 375, height: 812, mobile: true, dpr: 2 });
    check('téléphone : pas de défilement de côté', await evalJs(`document.documentElement.scrollWidth <= 376`));
    const cb = await box('.sw-card');
    check('téléphone : la carte laisse de la place à côté pour faire défiler', cb.w <= 290 && cb.left >= 30, `largeur ${cb.w}, gauche ${cb.left}`);
    await shot('carte-telephone.png', '.sw');
    await shot('carte-telephone-ecran.png');
    // Up with the finger: the card follows, « En file », the page does not scroll.
    const st0 = await evalJs(`document.getElementById('app').scrollTop`);
    c = await box('.sw-card');
    await touch('touchStart', c.x, c.y);
    for (let i = 1; i <= 14; i++) { await touch('touchMove', c.x + (i % 2), c.y - i * 4); await sleep(16); }
    await sleep(60);
    const upT = await evalJs(`document.querySelector('.sw-card').style.transform`);
    check('téléphone : vers le haut, la carte suit le doigt et dit « En file »', /translate3d\([^,]+, -\d/.test(upT) && Number(await evalJs(`document.querySelector('.sw-tag--queue').style.opacity`)) > 0.5, upT);
    await shot('carte-telephone-haut.png', '.sw');
    const st1 = await evalJs(`document.getElementById('app').scrollTop`);
    check('téléphone : la page ne défile pas pendant le geste vers le haut', Math.abs(st1 - st0) < 2, `${st0} → ${st1}`);
    for (let i = 15; i <= 30; i++) { await touch('touchMove', c.x, c.y - i * 4); await sleep(16); }
    await touch('touchEnd', 0, 0);
    await sleep(450);
    lg = await logNow();
    check('téléphone : lâchée au-delà de 90 px = en file', lg.includes('queue:named:Kerala') && (await title()) === 'Baby', lg.join(' | '));
    // Up, short of the threshold: springs back.
    await touch('touchStart', c.x, c.y);
    for (let i = 1; i <= 10; i++) { await touch('touchMove', c.x, c.y - i * 5); await sleep(16); }
    await sleep(300);
    await touch('touchEnd', 0, 0);
    await sleep(450);
    check('téléphone : un geste vers le haut trop court revient', (await title()) === 'Baby' && !(await logNow()).includes('server:keep:dz:101'));
    // Left with the finger: skipped.
    await touch('touchStart', c.x, c.y);
    for (let i = 1; i <= 14; i++) { await touch('touchMove', c.x - i * 10, c.y + (i % 3)); await sleep(16); }
    await sleep(40);
    await shot('carte-telephone-gauche.png', '.sw');
    await touch('touchEnd', 0, 0);
    await sleep(450);
    check('téléphone : glissée à gauche = passée', (await logNow()).includes('server:skip:dz:101') && (await title()) === 'Odessa');
    // Down with the finger on the card: the page's scroll, no gesture.
    const n0 = (await logNow()).length;
    const sc0 = await evalJs(`document.getElementById('app').scrollTop`);
    await touch('touchStart', c.x, c.y - 60);
    for (let i = 1; i <= 12; i++) { await touch('touchMove', c.x, c.y - 60 + i * 8); await sleep(16); }
    await touch('touchEnd', 0, 0);
    await sleep(450);
    const sc1 = await evalJs(`document.getElementById('app').scrollTop`);
    check('téléphone : vers le bas, aucun geste, la page défile', (await logNow()).length === n0 && (await title()) === 'Odessa' && sc1 < sc0 - 20, `scrollTop ${sc0} → ${sc1}`);
    await load({ width: 375, height: 812, mobile: true, dpr: 2 });
    const pp = await box('.sw-card__play');
    await touch('touchStart', pp.x, pp.y); await touch('touchEnd', 0, 0);
    await sleep(250);
    await evalJs(`(() => { const a = window.__audio; a.currentTime = 9; a.emit('timeupdate'); return true; })()`);
    await sleep(350);
    await shot('carte-telephone-lecture.png', '.sw');

    if (!process.env.SWIPE_WHOLE) await wholeSong();
    check('aucune exception de la page', errors.length === 0, errors.join(' / '));
} catch (e) {
    if (!(e && e.done)) {
        console.log('ERREUR', e && e.stack || e);
        results.push({ name: 'banc', ok: false });
    }
} finally {
    try { ws && ws.close(); } catch {}
    chrome.kill();
    await vite.close();
    await sleep(500);
    try { fs.rmSync(PROFILE, { recursive: true, force: true }); } catch {}
}
const bad = results.filter((r) => !r.ok).length;
console.log(`${results.length - bad} ok, ${bad} en échec`);
process.exit(bad ? 1 : 0);
