// Banc d'essai des gestes Kaona Kit 1.3.0 de Kaolu Player (kit-gestures.js) :
// Vite sert une page sous CSP qui monte les vraies fonctions de l'appli (kit-gestures.js, kaona-kit.js, le kit 1.2.0, ses
// feuilles) sur une barre qui imite celle du lecteur (packages/music-player : ses data-mu, et son bouton Lecture réécrit à
// chaque dessin, comme paint() le fait), une liste de titres, une barre latérale, une recherche, des réglages, un plein
// écran. Chrome sans tête (--mute-audio), piloté par CDP : vrais clics, touches, glisser. Pour chaque geste et dans les
// cinq modes (normal, prefers-reduced-motion, html.kaona-calm, html.kaona-lite, html[data-perf="low"]) :
//   - normal : une animation part (sinon le geste ne prouve rien) ; garde-fous : aucune ;
//   - 2 s après : document.getAnimations() en cours = 0, et aucun requestAnimationFrame dans la seconde qui suit ;
//   - l'état final attendu est là ; la console n'a ni erreur ni violation CSP.
// 1.3.0 : le bloc « Interface sounds » (sounds-settings.js) et ses types, sons comptés par un espion posé sur le vrai
// KaonaSons.jouer (jamais à l'oreille : Chrome a --mute-audio) ; retirer de la file ; Messages ; puis, avec --restart,
// un vrai redémarrage de Chrome sur le même profil (les réglages des sons doivent revenir), le téléphone et la TV
// (sans ligne « Hover », cases natives sur la TV), et les captures (--shots=<dossier>).
// Pas lancé par check.mjs (il faut Chrome) :  node scripts/bench-kit.mjs [--modes=normal,calm] [--only=like,queue] [--restart] [--shots=<dossier des captures>]
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const A = {};
for (const a of process.argv.slice(2)) { const m = a.match(/^--([^=]+)(?:=(.*))?$/); if (m) A[m[1]] = m[2] == null ? '1' : m[2]; }
const MODES = (A.modes || 'normal,reduced,calm,lite,perf').split(',');
const ONLY = A.only ? new Set(A.only.split(',')) : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws:; font-src 'self' data:";
const BENCH = `<!doctype html><html lang="fr" data-theme="dark"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><link rel="icon" href="data:,"><title>Banc Kit 1.3.0</title></head><body>
<div class="kaona" id="kaona"><aside class="kaona__side" id="sidebar"></aside><main class="kaona__main" id="app"></main><footer class="kaona__bar" id="player-bar"></footer></div>
<script type="module" src="/__bench.js"></script></body></html>`;

const BENCH_JS = `
import 'uppwind-music-player/music-player.css';
import '/src/theme.css';
import '/src/app/buttons.css';
import '/vendor/kaona-kit/1.3.0/kaona-motion.css';
import '/vendor/kaona-kit/1.3.0/kaona-sons-reglages.css';
import '/vendor/kaona-kit/1.3.0/kaona-sons.js';
import '/vendor/kaona-kit/1.3.0/kaona-motion.js';
import '/vendor/kaona-kit/1.3.0/kaona-sons-collections.js';
import '/vendor/kaona-kit/1.3.0/kaona-sons-textes.js';
import '/vendor/kaona-kit/1.3.0/kaona-sons-reglages.js';
import '/src/app/kaona-kit.css';
import { h } from '/src/app/dom.js';
import { initKaonaKit, attachPlayerMotion } from '/src/app/kaona-kit.js';
import { likeGesture, queueGesture, searchGesture, enhanceView, accentGesture, themeGesture, deletePlaylistGesture, volumeHud, unqueueGesture, messagesGesture, unreadGesture } from '/src/app/kit-gestures.js';
import { soundsSettings } from '/src/app/sounds-settings.js';

const qs = new URLSearchParams(location.search);
const mode = qs.get('mode') || 'normal';
const html = document.documentElement;
// Each run starts with the sounds on and no type off, unless ?keep (the restart check reads what was left).
if (!qs.has('keep')) { try { localStorage.removeItem('kaona:sons'); localStorage.removeItem('kaona:sons:off'); } catch { /* none */ } }
// Google TV (?tv): the bridge the real app has (tv.js isAndroidTv).
if (qs.has('tv')) window.KaonaTv = { isTv: () => true };
// The sounds, counted on the kit's own jouer (under the app's guard and the kit's type filter): [id, played?].
window.__snd = [];
{ const S = window.KaonaSons; const raw = S.jouer.bind(S); S.jouer = (id, o) => { const r = raw(id, o); window.__snd.push([id, !!r]); return r; }; }
if (mode === 'calm') html.classList.add('kaona-calm');
if (mode === 'lite') html.classList.add('kaona-lite');
if (mode === 'perf') html.dataset.perf = 'low';
// Every requestAnimationFrame of the page is counted (the kit has none; the app's code must not either).
const raf = window.requestAnimationFrame.bind(window);
window.__raf = 0;
window.requestAnimationFrame = (cb) => { window.__raf++; return raf(cb); };
const log = window.__log = [];

// ── A player like the real one, without sound: its state, its listeners, its queue.
const listeners = new Set();
const st = { playing: false, track: 't1', trackData: { title: 'Kerala' }, volume: 0.8, muted: false, liked: false };
const user = [];
const tracks = ['t1', 't2', 't3', 't4'];
const titles = { t1: 'Kerala', t2: 'Baby', t3: 'Odessa', t4: 'Silhouettes' };
const emit = () => { paint(); listeners.forEach((f) => f({ ...st })); };
const player = {
  on(f) { listeners.add(f); return () => listeners.delete(f); },
  state: () => ({ ...st, queueLen: user.length }),
  queue: () => ({ user: user.slice(), queue: user.slice(), next: [] }),
  addToQueue(ids) { user.push(...ids); emit(); return true; },
  toggle() { st.playing = !st.playing; emit(); },
  next() { const i = tracks.indexOf(st.track); st.track = tracks[(i + 1) % tracks.length]; st.trackData = { title: titles[st.track] }; emit(); },
  prev() { const i = tracks.indexOf(st.track); st.track = tracks[(i + 3) % tracks.length]; st.trackData = { title: titles[st.track] }; emit(); },
  setVolume(v) { st.volume = v; st.muted = v === 0; emit(); },
};
window.__player = player; window.__st = st; window.__user = user;

// ── The bar: the player's markup (music-player.js), and its paint(), which writes the play icon again each time.
const ICON_PLAY = '<svg class="mu-i" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.6v12.8l10-6.4z" fill="currentColor"/></svg>';
const ICON_PAUSE = '<svg class="mu-i" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.4" y="5" width="3.8" height="14"/><rect x="13.8" y="5" width="3.8" height="14"/></svg>';
const bar = document.getElementById('player-bar');
bar.innerHTML = '<div class="mu-bar"><div class="mu-np"><button type="button" class="mu-np__art"><img alt="" src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2248%22 height=%2248%22%3E%3Crect width=%2248%22 height=%2248%22 fill=%22%23ff7a59%22/%3E%3C/svg%3E" width="48" height="48"></button><span class="mu-np__t">Kerala</span>'
  + '<button type="button" class="mu-ib" data-mu="like" aria-pressed="false" aria-label="Aimer">♥</button></div>'
  + '<div class="mu-ctl"><button type="button" class="mu-ib" data-mu="prev" aria-label="Précédent">‹</button><button type="button" class="mu-play" data-mu="toggle" aria-label="Lecture">' + ICON_PLAY + '</button><button type="button" class="mu-ib" data-mu="next" aria-label="Suivant">›</button></div>'
  + '<div class="mu-side"><button type="button" class="mu-ib" data-mu="queue" aria-pressed="false" aria-label="File d’attente">≡</button>'
  + '<div class="mu-vol"><button type="button" class="mu-ib" data-mu="mute" aria-label="Couper le son">🔈</button><input type="range" min="0" max="1" step="0.01" value="0.8" aria-label="Volume"></div></div></div>';
const B = { toggle: bar.querySelector('[data-mu="toggle"]'), like: bar.querySelector('[data-mu="like"]'), range: bar.querySelector('.mu-vol input'), mute: bar.querySelector('[data-mu="mute"]') };
function paint() {
  B.toggle.innerHTML = st.playing ? ICON_PAUSE : ICON_PLAY;
  B.like.classList.toggle('is-on', st.liked);
  B.like.setAttribute('aria-pressed', String(st.liked));
  bar.querySelector('.mu-np__t').textContent = st.trackData.title;
  if (Number(B.range.value) !== st.volume) B.range.value = String(st.volume);
}
B.toggle.addEventListener('click', () => player.toggle());
bar.querySelector('[data-mu="next"]').addEventListener('click', () => player.next());
bar.querySelector('[data-mu="prev"]').addEventListener('click', () => player.prev());
B.like.addEventListener('click', () => { st.liked = !st.liked; emit(); });
B.range.addEventListener('input', () => { st.volume = Number(B.range.value); st.muted = st.volume === 0; listeners.forEach((f) => f({ ...st })); });
B.mute.addEventListener('click', () => { st.muted = !st.muted; listeners.forEach((f) => f({ ...st })); });

// ── The sidebar: « Titres likés » and a playlist.
const side = document.getElementById('sidebar');
side.append(
  h('button', { class: 'nav__item', 'data-path': '/liked' }, h('span', { class: 'nav__label' }, 'Titres likés')),
  h('button', { class: 'nav__item', 'data-path': '/playlist/p1' }, h('span', { class: 'nav__label' }, 'Soirée')));

// ── A page: rows, a search, settings, the accent and the theme, a playlist to delete, the full screen.
const main = document.getElementById('app');
const rows = h('div', { class: 'rows' }, ...['t1', 't2', 't3'].map((id) => {
  const like = h('button', { class: 'row__like', 'aria-pressed': 'false', 'aria-label': 'Aimer', onclick: (e) => { e.stopPropagation(); const on = like.getAttribute('aria-pressed') !== 'true'; like.classList.toggle('is-on', on); likeGesture(like, on); log.push('like:' + id + ':' + on); } }, '♥');
  const q = h('button', { class: 'row__q', 'aria-label': 'À la file', onclick: () => { player.addToQueue([id]); queueGesture(); } }, '+');
  return h('div', { class: 'row', 'data-id': id }, h('img', { class: 'row__art', alt: '', width: 40, height: 40, src: B.like.ownerDocument.querySelector('.mu-np__art img').src }), h('span', null, titles[id]), like, q);
}));
const results = h('div', { class: 'section search-results' });
const input = h('input', { class: 'search', type: 'search', 'aria-label': 'Recherche' });
input.addEventListener('input', () => {
  const words = input.value;
  results.replaceChildren(...['Kerala', 'Kerala (live)', 'Odessa', 'Baby'].filter((x) => x.toLowerCase().includes(words.trim().toLowerCase()) || !words.trim())
    .map((x) => h('button', { class: 'shelf', 'data-id': x }, h('span', { class: 'shelf__title' }, x))));
  searchGesture(results, words);
});
const settings = h('div', { class: 'section settings' },
  h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'sw1', onchange: (e) => log.push('switch:' + e.target.checked) }), h('span', null, 'Sons de l’interface')),
  h('div', { class: 'chips', role: 'tablist' },
    h('button', { class: 'chip is-on', role: 'tab', 'aria-selected': 'true', onclick: (e) => { for (const c of e.currentTarget.parentNode.querySelectorAll('.chip')) { const on = c === e.currentTarget; c.classList.toggle('is-on', on); c.setAttribute('aria-selected', String(on)); } } }, 'Tout'),
    h('button', { class: 'chip', role: 'tab', 'aria-selected': 'false', onclick: (e) => { for (const c of e.currentTarget.parentNode.querySelectorAll('.chip')) { const on = c === e.currentTarget; c.classList.toggle('is-on', on); c.setAttribute('aria-selected', String(on)); } } }, 'Playlists'),
    h('button', { class: 'chip', role: 'tab', 'aria-selected': 'false' }, 'Albums')),
  h('button', { class: 'theme-swatch', id: 'swatch', 'aria-label': 'Accent', onclick: (e) => { accentGesture(e.currentTarget, '#1fb6a6', () => { html.style.setProperty('--k-accent', '#1fb6a6'); log.push('accent'); }); } }, 'Accent'),
  h('button', { class: 'chip', id: 'theme', onclick: async (e) => { await themeGesture(e.currentTarget, '#000000', () => { html.dataset.theme = 'oled'; log.push('theme'); }); } }, 'Noir OLED'),
  h('button', { class: 'btn', id: 'delete', onclick: () => { deletePlaylistGesture({ id: 'p1', title: 'Soirée', remove: async () => { side.querySelector('[data-path="/playlist/p1"]').remove(); log.push('deleted'); return true; }, restore: () => log.push('restored') }); } }, 'Supprimer « Soirée »'),
  h('button', { class: 'btn', id: 'hudkey', onclick: () => volumeHud(0.4) }, 'HUD'));
// 1.3.0: Réglages › « Interface sounds » (the app's block), the queue page's rows, the Messages panel.
// First, as in main.js: the settings block shows the app's own sounds only once they are on.
initKaonaKit({ mobile: qs.has('phone') });
const sounds = h('div', { class: 'section', id: 'sounds' }, soundsSettings({ platform: { mobile: qs.has('phone') } }));
const qlist = h('div', { class: 'list list--q' }, ...['t2', 't3', 't4'].map((id) => h('div', { class: 'row', 'data-q': id },
  h('img', { class: 'row__art', alt: '', width: 40, height: 40, src: B.like.ownerDocument.querySelector('.mu-np__art img').src }), h('span', null, titles[id]),
  h('button', { class: 'btn btn--mini unq', onclick: (e) => { const r = e.currentTarget.closest('.row'); unqueueGesture(r, () => { r.remove(); log.push('unqueued:' + id); }); } }, 'Retirer'))));
const inboxList = h('div', { class: 'kinbox__list' });
const dot = h('span', { class: 'kinbox__dot' }, '1');
const inbox = h('div', { class: 'section inbox' },
  h('button', { class: 'btn', id: 'msgs', onclick: () => { inboxList.replaceChildren(...['Ana', 'Bo', 'Cy'].map((n) => h('button', { class: 'kinbox__conv' }, n + ' · salut'))); messagesGesture(inboxList); } }, 'Messages'),
  h('button', { class: 'btn', id: 'unread', onclick: () => { dot.textContent = '2'; unreadGesture(dot, 1, 2); } }, 'Nouveau message', dot), inboxList);
main.append(rows, input, results, settings, sounds, qlist, inbox);
enhanceView(main);
window.addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' && e.target === document.body) { player.setVolume(Math.min(1, Math.round((st.volume + 0.1) * 10) / 10)); volumeHud(st.volume); } });

// The full screen (.mp-npfs): its play button with its two drawings, switched by a class.
const fs = h('div', { class: 'mp-npfs is-on' });
fs.innerHTML = '<button type="button" class="npfs__play" data-np="play" aria-label="Lecture"><svg class="npfs__ic-play" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg><svg class="npfs__ic-pause" viewBox="0 0 24 24"><rect x="6.5" y="5" width="4" height="14"/><rect x="13.5" y="5" width="4" height="14"/></svg></button>';
fs.querySelector('[data-np="play"]').addEventListener('click', () => player.toggle());
// A corner only: the real full screen covers the window, the bench needs the rest of the page under the mouse.
fs.style.cssText = 'position: fixed; inset: auto 16px 120px auto; width: 80px; height: 80px; display: grid; place-items: center; opacity: 1; visibility: visible; transform: none; background: transparent; z-index: 50;';
document.body.append(fs);

attachPlayerMotion(bar, player);
window.__ready = true;
`;

const port = await freePort();
const { createServer } = await import(pathToFileURL(path.join(root, 'node_modules/vite/dist/node/index.js')).href);
const vite = await createServer({
    root, configFile: path.join(root, 'vite.config.js'), cacheDir: path.join(os.tmpdir(), 'kaona-vite-kit-bench-' + process.pid), logLevel: 'error',
    server: { port, strictPort: true, host: '127.0.0.1', hmr: false },
    plugins: [{
        name: 'kit-bench',
        resolveId(id) { return id === '/__bench.js' ? '\0kitbench.js' : null; },
        load(id) { return id === '\0kitbench.js' ? BENCH_JS : null; },
        configureServer(server) {
            server.middlewares.use(async (req, res, next) => {
                if (!req.url.startsWith('/__bench.html')) return next();
                const page = await server.transformIndexHtml('/__bench.html', BENCH);
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.end(page);
            });
        },
    }],
});
await vite.listen();
const BASE = `http://127.0.0.1:${port}`;

// A profile of its own for each run (a Chrome still closing keeps its files a moment).
// Profil du navigateur d'essai : sous KAONA_CHROME_PROFILES s'il est donné, sinon le dossier temporaire du système.
const PROFILE = path.join(process.env.KAONA_CHROME_PROFILES || os.tmpdir(), 'kaona-kit-player-bench-' + process.pid);
fs.mkdirSync(PROFILE, { recursive: true });
const browser = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => p && fs.existsSync(p));
if (!browser) { console.error('Chrome introuvable (CHROME_PATH)'); process.exit(2); }
// Always --mute-audio: nothing of the bench is ever heard (the sounds are counted by a spy, never listened to).
const launch = () => spawn(browser, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`, '--lang=fr', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--mute-audio', '--hide-scrollbars',
    '--window-size=1280,860', 'about:blank',
], { stdio: 'ignore', windowsHide: true });
let chrome = launch();

class Cdp {
    constructor(ws) { this.ws = ws; this.n = 0; this.wait = new Map(); this.on = []; ws.addEventListener('message', (e) => this.got(JSON.parse(e.data))); }
    static open(url) { return new Promise((res, rej) => { const ws = new WebSocket(url); ws.addEventListener('open', () => res(new Cdp(ws))); ws.addEventListener('error', rej); }); }
    got(m) {
        if (m.id && this.wait.has(m.id)) { const { res, rej } = this.wait.get(m.id); this.wait.delete(m.id); if (m.error) rej(new Error(m.error.message)); else res(m.result); return; }
        if (m.method) for (const f of this.on) f(m.method, m.params);
    }
    send(method, params = {}) { const id = ++this.n; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.wait.set(id, { res, rej })); }
}

const results = [];
const console_ = [];
const check = (name, ok, extra = '') => { results.push({ name, ok }); console.log((ok ? '  ok   ' : '  FAIL ') + name + (extra ? ' — ' + extra : '')); };
let cdp;
async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('evaluate : ' + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
}
const J = JSON.stringify;
async function center(sel) {
    const p = await ev(`(() => { const e = document.querySelector(${J(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!p) throw new Error('introuvable : ' + sel);
    return p;
}
const mouse = (type, x, y, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
async function click(sel) { const p = await center(sel); await mouse('mouseMoved', p.x, p.y, { button: 'none', clickCount: 0 }); await mouse('mousePressed', p.x, p.y, { buttons: 1 }); await mouse('mouseReleased', p.x, p.y, { buttons: 0 }); }
async function drag(sel, from, to) {
    const r = await ev(`(() => { const e = document.querySelector(${J(sel)}); const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
    const y = r.t + r.h / 2, x0 = r.l + 6 + (r.w - 12) * from, x1 = r.l + 6 + (r.w - 12) * to;
    await mouse('mouseMoved', x0, y, { button: 'none', clickCount: 0 }); await mouse('mousePressed', x0, y, { buttons: 1 });
    for (let k = 1; k <= 6; k++) { await mouse('mouseMoved', x0 + (x1 - x0) * k / 6, y, { buttons: 1 }); await sleep(16); }
    await mouse('mouseReleased', x1, y, { buttons: 0 });
}
async function key(k, code) { await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: k, windowsVirtualKeyCode: code }); await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }); }
async function type(sel, text) { await click(sel); for (const c of text) { await cdp.send('Input.insertText', { text: c }); await sleep(40); } }
const running = () => ev(`document.getAnimations().filter((a) => a.playState === 'running').length`);

// A hover over a menu line, then a click sound, from the page: [[id, played?], ...].
const probeSounds = `(() => { window.__st.playing = false; window.__snd = []; const n = document.querySelector('.nav__item');
  n.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); window.KaonaSons.jouer('click'); return window.__snd; })()`;
const offTypes = `JSON.parse(localStorage.getItem('kaona:sons:off') || '[]')`;
const row = (g) => `.ksons__ligne[data-groupe="${g}"] .ktoggle`;
// The gestures: what to do, whether it animates in normal mode, and the state it must leave.
const GESTURES = [
    // 1.3.0, the sound types: first (the app's guard keeps every sound quiet while music plays, and nothing plays yet).
    ['sndhover', 'sons : couper « Hover » (le survol se tait, le clic reste)', () => click(row('hover')), true,
        `${offTypes}.includes('hover') && document.querySelector('.ksons__ligne[data-groupe="hover"] input').checked === false`,
        async () => { const s = await ev(probeSounds); return J(s) === J([['hover', false], ['click', true]]) || (console.log('      sons', J(s)), false); }],
    ['sndclick', 'sons : couper « Clicks » (le clic se tait, les autres restent)', () => click(row('click')), true,
        `${offTypes}.includes('click') && ${offTypes}.includes('hover')`,
        async () => { const s = await ev(`(() => { window.__snd = []; window.KaonaSons.jouer('click'); window.KaonaSons.jouer('done'); return window.__snd; })()`); return J(s) === J([['click', false], ['done', true]]) || (console.log('      sons', J(s)), false); }],
    ['sndoff', 'sons : tout couper (silence, la liste des types se cache)', () => click('.ksons__ligne--general .ktoggle'), true,
        `window.KaonaSons.couper() === true && localStorage.getItem('kaona:sons') === 'off' && document.querySelector('.ksons__types').hidden`,
        async () => { const s = await ev(`(() => { window.__snd = []; for (const id of ['done', 'notify', 'drop', 'toggle-on']) window.KaonaSons.jouer(id); return window.__snd; })()`); return s.every(([, played]) => !played) || (console.log('      sons', J(s)), false); }],
    ['sndon', 'sons : tout rallumer (les types retrouvent leur état)', () => click('.ksons__ligne--general .ktoggle'), true,
        `window.KaonaSons.couper() === false && !document.querySelector('.ksons__types').hidden && ${offTypes}.includes('hover') && ${offTypes}.includes('click')`],
    ['sndclick2', 'sons : rallumer « Clicks »', () => click(row('click')), true, `!${offTypes}.includes('click')`,
        async () => { const s = await ev(`(() => { window.__snd = []; window.KaonaSons.jouer('click'); return window.__snd; })()`); return J(s) === J([['click', true]]) || (console.log('      sons', J(s)), false); }],
    ['unqueue', 'retirer de la file (la ligne se défait)', () => click('.list--q .row[data-q="t3"] .unq'), true, `!document.querySelector('.list--q .row[data-q="t3"]') && window.__log.includes('unqueued:t3')`, null, true],
    ['msgs', 'Messages : les conversations arrivent', () => click('#msgs'), true, `document.querySelectorAll('.kinbox__list .kinbox__conv').length === 3`],
    ['unread', 'Messages : le compteur des non-lus sursaute', () => click('#unread'), true, `document.querySelector('.kinbox__dot').textContent === '2'`],
    ['like', 'aimer un titre (vers « Titres likés »)', () => click('.row[data-id="t1"] .row__like'), true, `document.querySelector('.row[data-id="t1"] .row__like').getAttribute('aria-pressed') === 'true' && document.querySelector('.row[data-id="t1"] .row__like').classList.contains('is-liked')`],
    ['unlike', 'retirer le j’aime', () => click('.row[data-id="t1"] .row__like'), true, `document.querySelector('.row[data-id="t1"] .row__like').getAttribute('aria-pressed') === 'false'`],
    ['queue', 'ajouter à la file (vol + compteur)', () => click('.row[data-id="t2"] .row__q'), true, `window.__user.length === 1 && document.querySelector('.km-qcount').textContent === '1' && !document.querySelector('.km-qcount').hidden`],
    ['play', 'lecture (le triangle devient deux barres)', () => click('[data-mu="toggle"]'), true, `window.__st.playing && document.querySelector('[data-mu="toggle"] svg.kpp').getAttribute('data-state') === 'pause'`],
    ['pause', 'pause', () => click('[data-mu="toggle"]'), true, `!window.__st.playing && document.querySelector('[data-mu="toggle"] svg.kpp').getAttribute('data-state') === 'play'`],
    ['next', 'suivant (la pochette glisse, le titre change)', () => click('[data-mu="next"]'), true, `window.__st.track === 't2' && document.querySelector('.mu-np__t').textContent.includes('Baby')`],
    ['barlike', 'le cœur de la barre', () => click('[data-mu="like"]'), true, `document.querySelector('[data-mu="like"]').classList.contains('is-liked')`],
    ['volume', 'le volume à la souris (façade sur le curseur)', () => drag('.mu-vol .kvol__track', 0.8, 0.3), true, `Math.abs(window.__st.volume - 0.3) < 0.06 && Math.abs(Number(document.querySelector('.mu-vol input').value) - window.__st.volume) < 0.001`],
    ['mute', 'couper le son', () => click('.mu-vol .kvol__mute'), true, `window.__st.muted && document.querySelector('.mu-vol .kvol').classList.contains('is-muted')`],
    ['hud', 'le volume au clavier (HUD)', async () => { await ev('document.activeElement && document.activeElement.blur && document.activeElement.blur()'); await key('ArrowUp', 38); }, true, `document.querySelector('.khud') && document.querySelector('.khud').classList.contains('is-on')`],
    ['search', 'recherche (cascade + surligneur)', () => type('input.search', 'ker'), true, `document.querySelectorAll('.search-results mark.kmark').length >= 2`],
    ['switch', 'interrupteur', () => click('.settings .ktoggle'), true, `document.querySelector('#sw1').checked && document.querySelector('.settings .ktoggle').getAttribute('aria-checked') === 'true'`],
    ['pill', 'pastille d’onglet', () => click('.chips .chip:nth-of-type(2)'), true, `document.querySelector('.chips .kpill') && !document.querySelector('.chips .kpill').classList.contains('is-off')`],
    ['accent', 'accent (onde)', () => click('#swatch'), true, `window.__log.includes('accent')`],
    ['theme', 'thème (disque, puis le thème quand il couvre tout)', () => click('#theme'), true, `document.documentElement.dataset.theme === 'oled'`, null, true],
    ['fsplay', 'lecture du plein écran', () => click('[data-np="play"]'), true, `window.__st.playing && document.querySelector('[data-np="play"] svg.kpp').getAttribute('data-state') === 'pause'`],
    // The bar's thread runs as long as the bar waits (an allowed exception): the 2 s count from « Annuler ».
    ['delete', 'supprimer une playlist (se défait, Annuler la refait)', async () => { await click('#delete'); await sleep(900); await click('.kundo button'); }, true, `window.__log.includes('deleted') && window.__log.includes('restored') && !document.querySelector('[data-path="/playlist/p1"]')`],
];

async function connect() {
    let cdpPort = 0;
    for (let i = 0; i < 120 && !cdpPort; i++) { try { cdpPort = Number(fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || 0; } catch { /* not yet */ } if (!cdpPort) await sleep(250); }
    if (!cdpPort) throw new Error('Chrome ne répond pas');
    const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const target = list.find((x) => x.type === 'page');
    cdp = await Cdp.open(target.webSocketDebuggerUrl);
    cdp.on.push((method, p) => {
        if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) console_.push(p.type + ': ' + p.args.map((a) => a.value || a.description || '').join(' '));
        if (method === 'Runtime.exceptionThrown') console_.push('exception: ' + ((p.exceptionDetails.exception && p.exceptionDetails.exception.description) || p.exceptionDetails.text));
        if (method === 'Log.entryAdded' && (p.entry.level === 'error' || /Content Security Policy/i.test(p.entry.text))) console_.push('log: ' + p.entry.text + (p.entry.url ? ' (' + p.entry.url + ')' : ''));
    });
    await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
}
async function open(query) {
    await cdp.send('Page.navigate', { url: `${BASE}/__bench.html?${query}` });
    for (let i = 0; i < 200; i++) { if (await ev('window.__ready === true').catch(() => false)) break; await sleep(100); }
    await sleep(800);
}
// A picture of the « Interface sounds » block (and of the page around it).
async function shot(name) {
    if (!A.shots) return;
    fs.mkdirSync(A.shots, { recursive: true });
    const r = await ev(`(() => { const e = document.querySelector('#sounds'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.max(0, r.left - 12), y: Math.max(0, r.top - 12), width: r.width + 24, height: r.height + 24 }; })()`);
    const png = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
    fs.writeFileSync(path.join(A.shots, name + '.png'), Buffer.from(png.data, 'base64'));
    console.log('  capture ' + path.join(A.shots, name + '.png'));
}

try {
    await connect();
    for (const mode of MODES) {
        console.log(`\n== mode ${mode}`);
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: mode === 'reduced' ? 'reduce' : 'no-preference' }] });
        const before = console_.length;
        await cdp.send('Page.navigate', { url: `${BASE}/__bench.html?mode=${mode}` });
        for (let i = 0; i < 200; i++) { if (await ev('window.__ready === true').catch(() => false)) break; await sleep(100); }
        await sleep(1500);
        // At rest, before any gesture.
        await ev('window.__raf = 0');
        await sleep(1000);
        check(`${mode} · au repos : 0 animation, 0 rAF`, (await running()) === 0 && (await ev('window.__raf')) === 0);
        for (const [id, label, act, animates, final, after, late] of GESTURES) {
            if (ONLY && !ONLY.has(id)) continue;
            await ev('window.__raf = 0');
            let peak = 0;
            await act();
            let seen = '';
            for (let k = 0; k < 4; k++) {
                const n = await running();
                if (n > peak) { peak = n; if (mode !== 'normal') seen = await ev(`document.getAnimations().filter((a) => a.playState === 'running').map((a) => (a.constructor.name.replace('CSS', '').replace('Animation', '') || 'web') + ':' + (a.transitionProperty || a.animationName || '') + '@' + ((a.effect && a.effect.target && (a.effect.target.className && a.effect.target.className.baseVal != null ? a.effect.target.className.baseVal : a.effect.target.className)) || '?')).join(', ')`); }
                await sleep(30);
            }
            let okFinal = await ev(final).catch(() => false);
            await sleep(2000);
            // A gesture that applies at the end of its motion (the theme's disc): its state, checked once it is done.
            if (!okFinal && late) okFinal = await ev(final).catch(() => false);
            const left = await running();
            await ev('window.__raf = 0');
            await sleep(1000);
            const rafs = await ev('window.__raf');
            const moved = mode === 'normal' ? (!animates || peak > 0) : peak === 0;
            const extra = after ? await after() : true;
            check(`${mode} · ${label}`, okFinal && moved && left === 0 && rafs === 0 && extra,
                `pic ${peak}, 2 s après ${left}, rAF ${rafs}${okFinal ? '' : ', ÉTAT FINAL ABSENT'}${extra ? '' : ', SUITE ABSENTE'}${seen ? ' [' + seen + ']' : ''}`);
        }
        const errs = console_.slice(before);
        check(`${mode} · console vide (CSP comprise)`, errs.length === 0, errs.slice(0, 4).join(' | '));
        if (mode === 'normal') await shot('musique-reglages-sons-ordinateur');
    }
    const lineState = `(() => { const on = (g) => { const i = document.querySelector('.ksons__ligne[data-groupe="' + g + '"] input'); return i ? i.checked : null; };
        return { general: document.querySelector('.ksons__ligne--general input').checked, hidden: document.querySelector('.ksons__types').hidden,
          hover: on('hover'), click: on('click'), notify: on('notify'), toggles: on('toggles'), feedback: on('feedback'), windows: on('windows'),
          kit: window.KaonaMotion.version + '/' + window.KaonaSons.version, ktoggles: document.querySelectorAll('.ksons .ktoggle').length }; })()`;
    if (A.restart) {
        // The settings survive a restart: a real one (Chrome closed, opened again on the same profile, the page loaded anew).
        console.log('\n== redémarrage');
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
        await open('mode=normal');
        await click(row('hover'));
        await click(row('notify'));
        await sleep(600);
        const left = await ev(lineState);
        const stored = await ev(`[localStorage.getItem('kaona:sons'), localStorage.getItem('kaona:sons:off')]`);
        // Closed the way a user closes it (Browser.close: Chrome writes its storage to disk), not killed: a kill can
        // lose what was written in the last second, which no real restart does.
        await cdp.send('Browser.close').catch(() => {});
        try { cdp.ws.close(); } catch { /* closed */ }
        for (let i = 0; i < 40; i++) { if (chrome.exitCode !== null || chrome.signalCode) break; await sleep(250); }
        await sleep(1500);
        try { fs.rmSync(path.join(PROFILE, 'DevToolsActivePort'), { force: true }); } catch { /* gone */ }
        chrome = launch();
        await connect();
        await open('mode=normal&keep=1');
        const back = await ev(lineState);
        const stored2 = await ev(`[localStorage.getItem('kaona:sons'), localStorage.getItem('kaona:sons:off')]`);
        check('redémarrage · « Hover » et « Notifications » restent coupés, le reste allumé',
            !left.hover && !left.notify && J(back) === J(left) && J(stored2) === J(stored) && back.general && back.click && back.toggles && back.feedback && back.windows,
            `avant ${J(left)} ${J(stored)}, après ${J(back)} ${J(stored2)}`);
        await shot('musique-reglages-sons-apres-redemarrage');
        // The phone and Google TV: no « Hover » row; on the TV, real check boxes (the remote knows them).
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 860, deviceScaleFactor: 1, mobile: true });
        await open('mode=normal&phone=1');
        const ph = await ev(lineState);
        check('téléphone · pas de ligne « Hover », cinq types', ph.hover === null && ph.click !== null && ph.windows !== null, J(ph));
        await shot('musique-reglages-sons-telephone');
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
        await open('mode=normal&tv=1');
        const tv = await ev(lineState);
        check('TV · pas de ligne « Hover », cases natives', tv.hover === null && tv.windows !== null && tv.ktoggles === 0, J(tv));
        await shot('musique-reglages-sons-tv');
        check('kit chargé · KaonaMotion 1.3.0, KaonaSons 1.2.0', tv.kit === '1.3.0/1.2.0', tv.kit);
        const errs = console_.slice();
        check('redémarrage, téléphone, TV · console vide', errs.length === 0, errs.slice(0, 4).join(' | '));
    }
} catch (e) {
    check('banc', false, e.message);
} finally {
    try { chrome.kill(); } catch { /* gone */ }
    await vite.close();
    await sleep(300);
    try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Chrome still closing */ }
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} vérifications passées`);
process.exit(failed ? 1 : 0);
