// scripts/verifier-kit/verifier-video.mjs : `npm run build:web` d'abord, puis `node scripts/verifier-kit/verifier-video.mjs`.
// Chrome (Program Files) sans écran, --mute-audio, ports 9631 (CDP) et 5631 (HTTP), profil et résultats dans le
// dossier temporaire du système (kaona-video-kit). Le banc (harness.html) a une CSP stricte ; l'appli, celle de
// src-tauri/tauri.conf.json. Une transition de couleur de 200 ms au plus n'est pas un mouvement (comme dans le kit).
// Vérification des gestes 1.2.0 et 1.3.0 du module Vidéo dans un Chrome sans écran, le son coupé (--mute-audio).
// KIT_PORT_CDP / KIT_PORT_HTTP : d'autres ports (une autre session peut tenir 9631 et 5631) ; KIT_SHOTS : un dossier
// pour les captures des Réglages › Sons.
// Deux pages : le banc (h/harness.html, CSP stricte, les vraies fonctions de kaona-gestes.js et towatch-video.js) et
// l'appli construite (dist-web, la CSP de tauri.conf.json), Réglages › Sons et Recherche.
// Pour chaque geste : une animation part (mode normal), puis 2 s après la fin : 0 animation, et 0 rAF dans la seconde
// qui suit ; en reduced-motion et html.kaona-calm : 0 animation au geste. Console : 0 erreur, 0 CSP.
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.argv[2] || path.join(ICI, '../..'));
const PORT_CDP = Number(process.env.KIT_PORT_CDP) || 9631, PORT_HTTP = Number(process.env.KIT_PORT_HTTP) || 5631;
const PROFIL = path.join(os.tmpdir(), 'kaona-video-kit-chrome-' + PORT_CDP);
const SHOTS = process.env.KIT_SHOTS || '';
const SORTIE = path.join(os.tmpdir(), 'kaona-video-kit');
fs.mkdirSync(SORTIE, { recursive: true });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const J = JSON.stringify;

const conf = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8'));
const cspApp = Object.entries(conf.app.security.csp).map(([k, v]) => `${k} ${v}`).join('; ');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    let p = decodeURIComponent(u.pathname);
    const base = p.startsWith('/h/') ? ICI : ROOT;
    if (p.startsWith('/h/')) p = p.slice(2);
    const f = path.resolve(base, '.' + p);
    if (!f.startsWith(base) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
    const h = { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' };
    if (p.startsWith('/dist-web/') && f.endsWith('.html')) h['Content-Security-Policy'] = cspApp;
    res.writeHead(200, h);
    fs.createReadStream(f).pipe(res);
});
await new Promise((r) => srv.listen(PORT_HTTP, '127.0.0.1', r));

fs.rmSync(PROFIL, { recursive: true, force: true });
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
    '--headless=new', `--remote-debugging-port=${PORT_CDP}`, `--user-data-dir=${PROFIL}`, '--mute-audio', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--window-size=1400,1000', '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: 'ignore' });

class Cdp {
    constructor(ws) { this.ws = ws; this.n = 0; this.att = new Map(); this.ec = []; ws.addEventListener('message', (e) => this.recu(JSON.parse(e.data))); }
    static ouvrir(url) { return new Promise((res, rej) => { const ws = new WebSocket(url); ws.addEventListener('open', () => res(new Cdp(ws))); ws.addEventListener('error', rej); }); }
    recu(m) {
        if (m.id && this.att.has(m.id)) { const { res, rej } = this.att.get(m.id); this.att.delete(m.id); if (m.error) rej(new Error(m.error.message)); else res(m.result); return; }
        if (m.method) for (const f of this.ec) f(m.method, m.params);
    }
    envoyer(method, params = {}) { const id = ++this.n; this.ws.send(JSON.stringify({ id, method, params })); return new Promise((res, rej) => this.att.set(id, { res, rej })); }
}
let cible = null;
for (let k = 0; k < 60 && !cible; k++) {
    await dormir(250);
    try { cible = (await (await fetch(`http://127.0.0.1:${PORT_CDP}/json/list`)).json()).find((t) => t.type === 'page'); } catch { /* pas encore */ }
}
if (!cible) throw new Error('Chrome ne répond pas');
const cdp = await Cdp.ouvrir(cible.webSocketDebuggerUrl);
const consoleMsgs = [];
cdp.ec.push((m, p) => {
    if (m === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) consoleMsgs.push(`${p.type}: ${p.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
    if (m === 'Runtime.exceptionThrown') consoleMsgs.push('exception: ' + (p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    if (m === 'Log.entryAdded' && (p.entry.level === 'error' || p.entry.level === 'warning')) consoleMsgs.push(`log ${p.entry.source}: ${p.entry.text} ${p.entry.url || ''}`);
});
await cdp.envoyer('Runtime.enable');
await cdp.envoyer('Log.enable');
await cdp.envoyer('Page.enable');
await cdp.envoyer('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const o = window.requestAnimationFrame.bind(window); window.__kraf = 0; window.requestAnimationFrame = (cb) => { window.__kraf++; return o(cb); }; })();` });

async function ev(expr) {
    const r = await cdp.envoyer('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('evaluate : ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
}
async function aller(url, pret) {
    await cdp.envoyer('Page.navigate', { url });
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) { try { if (await ev(`!!(${pret})`)) { await dormir(800); return true; } } catch { /* chargement */ } await dormir(100); }
    chrome.kill(); throw new Error('pas prêt : ' + url + ' / ' + pret + ' | ' + consoleMsgs.join(' | '));
}
async function souris(type, x, y, extra = {}) { await cdp.envoyer('Input.dispatchMouseEvent', Object.assign({ type, x, y, button: 'left', clickCount: 1 }, extra)); }
async function cliquer(sel) {
    const p = await ev(`(() => { const e = document.querySelector(${J(sel)}); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!p) throw new Error('introuvable : ' + sel);
    // Le défilement (scrollIntoView) fait réagir la barre latérale de l'appli : il se termine avant le geste.
    await dormir(400);
    await souris('mouseMoved', p.x, p.y, { button: 'none', clickCount: 0 });
    await souris('mousePressed', p.x, p.y, { buttons: 1 });
    await souris('mouseReleased', p.x, p.y, { buttons: 0 });
}
async function taper(sel, t) { await ev(`document.querySelector(${J(sel)}).focus()`); await cdp.envoyer('Input.insertText', { text: t }); }
const nAnim = () => ev("document.getAnimations().filter((a) => a.playState === 'running').length");
// Permis sans mouvement (comme le kit) : un fondu d'opacité ou un changement de couleur de 200 ms au plus.
const PERMIS = `((a) => !!a.transitionProperty && /^(opacity|color|background-color|border-(top|right|bottom|left)-color|box-shadow|fill|stroke|outline-color)$/.test(a.transitionProperty) && a.effect && a.effect.getTiming().duration <= 200)`;
const nCourt = () => ev(`document.getAnimations().filter((a) => a.playState === 'running' && !${PERMIS}(a)).length`);

const resultats = [];
async function geste(mode, nom, faire, { attente = 0, etat = null } = {}) {
    // Le repos avant le geste
    await dormir(300);
    const avant = await nAnim();
    await faire();
    // Mesuré tôt : le plus court des gestes (ne plus aimer) dure 200 ms.
    await dormir(30);
    const auGeste = await nCourt();
    const listeGeste = (mode !== 'normal' && auGeste) || (process.env.KV_DEBUG && mode === 'normal') ? await ev(`document.getAnimations().filter((a) => a.playState === 'running' && !${PERMIS}(a)).map((a) => { const t = a.effect && a.effect.target; return (t && (typeof t.className === 'string' ? t.className : t.tagName)) + ' ' + (a.animationName || a.transitionProperty || 'waapi') + ' ' + (a.effect && a.effect.getTiming().duration); })`) : [];
    if (attente) await dormir(attente);
    await dormir(2000);
    const apres = await nAnim();
    const liste = apres ? await ev(`document.getAnimations().filter((a) => a.playState === 'running').map((a) => { const t = a.effect && a.effect.target; return (t && (typeof t.className === 'string' ? t.className : t.tagName)) + ' ' + (a.animationName || a.transitionProperty || 'waapi') + ' ' + a.playState; })`) : [];
    await ev('window.__kraf = 0');
    await dormir(1000);
    const raf = await ev('window.__kraf');
    const ok = etat ? await ev(etat) : true;
    const normal = mode === 'normal' || mode === 'rtl';
    const bon = apres === 0 && raf === 0 && !!ok && (normal ? auGeste > 0 : auGeste === 0);
    resultats.push({ mode, nom, avant, auGeste, apres, raf, etat: !!ok, bon, liste });
    console.log(`${bon ? 'OK ' : 'NON'} [${mode}] ${nom} : au geste ${auGeste}, 2 s après ${apres}, rAF ${raf}, état ${ok ? 'oui' : 'NON'}${liste.length ? ' ' + J(liste) : ''}${listeGeste.length ? ' au geste : ' + J(listeGeste) : ''}`);
}

// KIT_MODES : une partie des modes seulement (plusieurs passages en parallèle, chacun sur ses ports).
const MODES = (process.env.KIT_MODES || 'normal,reduced,calm,lite,perf,rtl').split(',');
async function poserMode(mode) {
    await cdp.envoyer('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: mode === 'reduced' ? 'reduce' : 'no-preference' }] });
}
async function calm(mode) {
    if (mode === 'calm') await ev(`document.documentElement.classList.add('kaona-calm')`);
    if (mode === 'lite') await ev(`document.documentElement.classList.add('kaona-lite')`);
    if (mode === 'perf') await ev(`document.documentElement.dataset.perf = 'low'`);
}

const H = `http://127.0.0.1:${PORT_HTTP}/h/harness.html`;
for (const mode of process.env.KV_APP_ONLY ? [] : MODES) {
    await poserMode(mode);
    await aller(H + (mode === 'rtl' ? '?rtl' : ''), 'window.__ready');
    await calm(mode);
    await ev(`localStorage.removeItem('kaona:sons')`);
    await geste(mode, 'Aimer (cœur + vol vers Mes favoris)', () => cliquer('#fav'), { etat: `document.querySelector('#fav').getAttribute('aria-pressed') === 'true' && document.querySelector('#fav').classList.contains('is-liked')` });
    await geste(mode, 'Ne plus aimer', () => cliquer('#fav'), { etat: `document.querySelector('#fav').getAttribute('aria-pressed') === 'false'` });
    await geste(mode, 'À voir : ajouter (vol de l’affiche)', () => cliquer('.kvtowatch-btn'), { attente: 300, etat: `document.querySelector('.kvtowatch-btn').getAttribute('aria-pressed') === 'true' && !!document.querySelector('.kvtowatch-btn .kcheck') && !document.querySelector('.kvtowatch-btn').textContent.includes('\\u2713')` });
    await geste(mode, 'À voir : retirer (dissolve + barre Rétablir) puis Rétablir', async () => { await cliquer('.kvtowatch__x'); await dormir(500); await cliquer('.kundo__btn'); }, { attente: 400, etat: `!document.querySelector('.kundo') && document.querySelectorAll('.kvtowatch__card').length === 4 && !window.__removed` });
    await geste(mode, 'À voir : retirer, délai écoulé (5 s)', () => cliquer('.kvtowatch__x'), { attente: 5600, etat: `!document.querySelector('.kundo') && window.__removed === 1 && document.querySelectorAll('.kvtowatch__card').length === 3` });
    await geste(mode, 'Lecture → pause (dessinée)', () => cliquer('#osd-play-btn'), { etat: `document.querySelector('#osd-play-btn svg.kpp').getAttribute('data-state') === 'play'` });
    // La reprise change l'icône d'un coup : aucune animation attendue, même en mode normal.
    await geste('reprise', 'Pause → lecture (d’un coup, rien sur la vidéo)', () => cliquer('#osd-play-btn'), { etat: `document.querySelector('#osd-play-btn svg.kpp').getAttribute('data-state') === 'pause'` });
    await geste(mode, 'Volume + au clavier (HUD)', () => cliquer('#vol-up'), { etat: `!!document.querySelector('.khud') && getComputedStyle(document.querySelector('.khud')).backdropFilter === 'none'` });
    await geste(mode, 'Recherche : « d » puis « du » (cascade + surligneur)', async () => { await taper('#q', 'du'); }, { etat: `document.querySelectorAll('#slot mark.kmark').length >= 2` });
    await geste(mode, 'Tout → Films (pastille)', () => cliquer('#seg .kv-seg__b:nth-of-type(3)'), { etat: `!!document.querySelector('#seg > .kpill') && document.querySelector('#seg .kv-seg__b:nth-of-type(3)').classList.contains('is-on')` });
    await geste(mode, 'Saison 1 → 2 (pastille + glissement)', () => cliquer('#seasons .kv-chip[data-s="2"]'), { etat: `document.querySelector('#episodes').textContent.includes('S2 E1')` });
    await geste(mode, 'Interrupteur (goutte)', () => cliquer('#cb-row .ktoggle'), { etat: `document.querySelector('#cb').checked === true && document.querySelector('#cb-row .ktoggle').getAttribute('aria-checked') === 'true'` });
    await geste(mode, 'Demander : réussi (confirm, coche dessinée)', () => cliquer('#ask'), { attente: 1400, etat: `!document.querySelector('#ask').classList.contains('is-busy') && !document.querySelector('#ask').dataset.kaonaBusy` });
    await geste(mode, 'Demander : échec (secoue la tête)', () => cliquer('#ask-fail'), { attente: 900, etat: `!document.querySelector('#ask-fail').classList.contains('is-fail')` });
    // 1.3.0 : l'accent en onde, puis Réglages › Sons type par type (le bloc du kit, derrière la garde du module).
    await geste(mode, 'Accent (onde de la nouvelle couleur)', () => cliquer('#accent'), { etat: `window.__accent === '#1fb6a6'` });
    await geste(mode, 'Sons : couper « Clicks »', () => cliquer('#sounds .ksons__ligne[data-groupe="click"] .ktoggle'), { etat: `JSON.parse(localStorage.getItem('kaona:sons:off') || '[]').includes('click') && !document.querySelector('#sounds .ksons__ligne[data-groupe="click"] input').checked` });
    await geste(mode, 'Sons : couper « Windows, drops » (la goutte se tait)', () => cliquer('#sounds .ksons__ligne[data-groupe="windows"] .ktoggle'), { etat: `JSON.parse(localStorage.getItem('kaona:sons:off') || '[]').includes('windows') && KaonaSons.jouer('drop') === false` });
    await geste(mode, 'Sons : couper les sons de Kaolu Player (le j’aime se tait)', () => cliquer('#sounds .ksons__ligne[data-groupe="app"] .ktoggle'), { etat: `JSON.parse(localStorage.getItem('kaona:sons:off') || '[]').includes('app') && KaonaSons.jouer('like') === false` });
    await geste(mode, 'Sons : les rallumer', () => cliquer('#sounds .ksons__ligne[data-groupe="app"] .ktoggle'), { etat: `!JSON.parse(localStorage.getItem('kaona:sons:off') || '[]').includes('app')` });
    await geste(mode, 'Sons : tout couper (la liste se cache)', () => cliquer('#sounds .ksons__ligne--general .ktoggle'), { etat: `localStorage.getItem('kaona:sons') === 'off' && document.querySelector('#sounds .ksons__types').hidden` });
    await geste(mode, 'Sons : tout rallumer (les types gardent leur état)', () => cliquer('#sounds .ksons__ligne--general .ktoggle'), { etat: `localStorage.getItem('kaona:sons') === null && !document.querySelector('#sounds .ksons__types').hidden && JSON.parse(localStorage.getItem('kaona:sons:off')).join() === 'click,windows'` });
    await geste(mode, 'Sons : rallumer « Windows, drops »', () => cliquer('#sounds .ksons__ligne[data-groupe="windows"] .ktoggle'), { etat: `!JSON.parse(localStorage.getItem('kaona:sons:off') || '[]').includes('windows')` });
    if (mode === 'normal' && SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        const r = await ev(`(() => { const e = document.querySelector('#sounds'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left - 8, y: r.top - 8, width: r.width + 16, height: r.height + 16, scale: 1 }; })()`);
        const png = await cdp.envoyer('Page.captureScreenshot', { format: 'png', clip: r });
        fs.writeFileSync(path.join(SHOTS, 'video-banc-reglages-sons.png'), Buffer.from(png.data, 'base64'));
    }
    const sons = await ev('window.__played');
    console.log(`    sons [${mode}] : ${J(sons)}`);
    // Seuls le j'aime et l'ajout partent (les sons de Kaolu Player, sur ordinateur) ; les sons d'essai du bloc (toggle-on, le premier son d'un type) sont arrêtés par la garde.
    resultats.push({ mode, nom: 'sons', sons, bon: sons.filter((s) => s.endsWith(':true')).every((s) => /^(like|add):/.test(s)) && sons.includes('like:true') && sons.includes('add:true') });
    // Pendant une vidéo : ni son, quoi qu'on aime.
    await ev(`window.__played = []; window.__playing = true`);
    await cliquer('#fav'); await dormir(800); await cliquer('#fav');
    const pendant = await ev('window.__played');
    console.log(`    sons pendant une vidéo [${mode}] : ${J(pendant)}`);
    resultats.push({ mode, nom: 'muet pendant la vidéo', bon: pendant.length === 0 });
    await ev(`window.__playing = false; localStorage.setItem('kaona:sons', 'off'); window.__played = []`);
    await cliquer('#fav'); await dormir(800); await cliquer('#fav');
    const coupe = await ev('window.__played');
    resultats.push({ mode, nom: 'muet quand Sons est coupé', bon: coupe.length === 0 });
    await ev(`localStorage.removeItem('kaona:sons')`);
}

// Google TV : les cases restent natives, pas de carré du volume ; le téléphone : la barre « Rétablir » au-dessus
// de la barre d'onglets.
await poserMode('normal');
await aller(H + '?tv', 'window.__ready');
{
    const natif = await ev(`!document.querySelector('#cb-row .ktoggle') && getComputedStyle(document.querySelector('#cb')).display !== 'none' && !document.querySelector('#cb').classList.contains('kselect-native-sr')`);
    await cliquer('#vol-up');
    await dormir(200);
    const hud = await ev(`!document.querySelector('.khud') || getComputedStyle(document.querySelector('.khud')).display === 'none'`);
    console.log(`${natif && hud ? 'OK ' : 'NON'} [tv] case native, pas de carré du volume`);
    resultats.push({ mode: 'tv', nom: 'case native, pas de carré du volume', bon: natif && hud });
    const sonsTv = await ev(`!document.querySelector('#sounds [data-groupe="hover"]') && !!document.querySelector('#sounds [data-groupe="windows"]') && !document.querySelector('#sounds .ktoggle')`);
    console.log(`${sonsTv ? 'OK ' : 'NON'} [tv] Réglages › Sons : pas de « Hover », cases natives`);
    resultats.push({ mode: 'tv', nom: 'Sons : pas de Hover, cases natives', bon: sonsTv });
}
await aller(H + '?phone', 'window.__ready');
{
    const sonsTel = await ev(`!document.querySelector('#sounds [data-groupe="hover"]') && !!document.querySelector('#sounds [data-groupe="click"]')`);
    console.log(`${sonsTel ? 'OK ' : 'NON'} [téléphone] Réglages › Sons : pas de « Hover »`);
    resultats.push({ mode: 'téléphone', nom: 'Sons : pas de Hover', bon: sonsTel });
    await cliquer('.kvtowatch__x');
    await dormir(600);
    const bas = await ev(`(() => { const u = document.querySelector('.kundo'); return u ? Math.round(innerHeight - u.getBoundingClientRect().bottom) : -1; })()`);
    await cliquer('.kundo__btn');
    await dormir(2500);
    const ok = bas >= 80;
    console.log(`${ok ? 'OK ' : 'NON'} [téléphone] barre « Rétablir » à ${bas} px du bas (au-dessus des onglets)`);
    resultats.push({ mode: 'téléphone', nom: 'barre Rétablir au-dessus des onglets', bon: ok });
}

// L'appli construite : Réglages › Sons, et la recherche.
const APP = `http://127.0.0.1:${PORT_HTTP}/dist-web/index.html`;
for (const mode of ['normal', 'reduced']) {
    await poserMode(mode);
    await ev(`localStorage.removeItem('kaona:sons'); localStorage.removeItem('kaona:sons:off')`);
    await aller(APP + '#/settings', `document.querySelector('.kv-sounds-card .ksons__ligne--general .ktoggle')`);
    const G = '.kv-sounds-card .ksons__ligne--general .ktoggle';
    const T = (g) => `.kv-sounds-card .ksons__ligne[data-groupe="${g}"] .ktoggle`;
    await geste(mode, 'Appli : Réglages › Sons coupé', () => cliquer(G), { etat: `localStorage.getItem('kaona:sons') === 'off' && document.querySelector(${J(G)}).getAttribute('aria-checked') === 'false' && document.querySelector('.kv-sounds-card .ksons__types').hidden` });
    await geste(mode, 'Appli : Réglages › Sons rallumé', () => cliquer(G), { etat: `localStorage.getItem('kaona:sons') === null` });
    await geste(mode, 'Appli : Réglages › Sons, « Clicks » coupé', () => cliquer(T('click')), { etat: `JSON.parse(localStorage.getItem('kaona:sons:off') || '[]').join() === 'click'` });
    // Le réglage revient avec une page neuve (le même stockage que l'appli relit à son lancement).
    await aller(APP + '#/settings', `document.querySelector('.kv-sounds-card .ksons__ligne--general .ktoggle')`);
    const garde = await ev(`(() => { const on = (g) => document.querySelector('.kv-sounds-card .ksons__ligne[data-groupe="' + g + '"] input').checked; return !on('click') && on('windows') && on('notify') && document.querySelector('.kv-sounds-card .ksons__ligne--general input').checked; })()`);
    resultats.push({ mode, nom: 'appli : « Clicks » toujours coupé dans une page neuve', bon: garde });
    console.log(`${garde ? 'OK ' : 'NON'} [${mode}] appli : « Clicks » toujours coupé dans une page neuve`);
    if (mode === 'normal' && SHOTS) {
        const r = await ev(`(() => { const e = document.querySelector('.kv-sounds-card'); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: r.width + 16, height: r.height + 16, scale: 1 }; })()`);
        const png = await cdp.envoyer('Page.captureScreenshot', { format: 'png', clip: r });
        fs.writeFileSync(path.join(SHOTS, 'video-appli-reglages-sons.png'), Buffer.from(png.data, 'base64'));
    }
    await geste(mode, 'Appli : Réglages › Sons, « Clicks » rallumé', () => cliquer(T('click')), { etat: `localStorage.getItem('kaona:sons:off') === null` });
    await geste(mode, 'Appli : l’accent (onde)', () => cliquer('.theme-swatches .theme-swatch:not(.is-active)'), { attente: 300 });
    const backdrop = await ev(`[...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return s.backdropFilter && s.backdropFilter !== 'none' && (s.transitionProperty.includes('backdrop') || e.getAnimations().length); }).length`);
    resultats.push({ mode, nom: 'appli : aucun flou animé', bon: backdrop === 0 });
    await aller(APP + '#/search', `document.querySelector('.kv-search .kv-seg__b')`);
    await geste(mode, 'Appli : Recherche, Tout → Séries (pastille)', () => cliquer('.kv-search .kv-seg__b:nth-of-type(3)'), { attente: 600, etat: `document.querySelector('.kv-search .kv-seg__b:nth-of-type(3)').classList.contains('is-on') && !!document.querySelector('.kv-search .kv-seg > .kpill')` });
    await geste(mode, 'Appli : Recherche, Séries → Films', () => cliquer('.kv-search .kv-seg__b:nth-of-type(3)') .then(() => dormir(10)).then(() => cliquer('.kv-search .kv-seg__b:nth-of-type(2)')), { attente: 600, etat: `document.querySelector('.kv-search .kv-seg__b:nth-of-type(2)').getAttribute('aria-checked') === 'true'` });
    const ver = await ev(`globalThis.KaonaMotion && KaonaMotion.version`);
    const gate = await ev(`!!(globalThis.KaonaSons && KaonaSons.__kaonaVideoGate)`);
    const sver = await ev(`globalThis.KaonaSons && KaonaSons.version`);
    resultats.push({ mode, nom: `appli : kit ${ver}, sons ${sver}, garde des sons posée`, bon: ver === '1.3.0' && sver === '1.2.0' && gate });
    await dormir(500);
    await cdp.envoyer('Page.captureScreenshot', { format: 'png' }).then((r) => fs.writeFileSync(path.join(SORTIE, `appli-recherche-${mode}.png`), Buffer.from(r.data, 'base64')));
}

const csp = consoleMsgs.filter((m) => /Content Security Policy|CSP/i.test(m));
console.log('\nConsole (' + consoleMsgs.length + ') :\n' + consoleMsgs.map((m) => '  ' + m.slice(0, 300)).join('\n'));
const bons = resultats.filter((r) => r.mode === 'reprise' ? r.apres === 0 && r.raf === 0 && r.etat && r.auGeste === 0 : r.bon);
const reprises = resultats.filter((r) => r.mode === 'reprise');
for (const r of reprises) r.bon = r.apres === 0 && r.raf === 0 && r.etat && r.auGeste === 0;
const total = resultats.length, nbon = resultats.filter((r) => r.bon).length;
console.log(`\n${nbon} / ${total} contrôles bons ; CSP : ${csp.length}`);
fs.writeFileSync(path.join(SORTIE, 'resultats.json'), JSON.stringify({ resultats, console: consoleMsgs }, null, 2));
cdp.ws.close();
chrome.kill();
srv.close();
await dormir(500);
try { fs.rmSync(PROFIL, { recursive: true, force: true }); } catch { /* Chrome tient encore le dossier */ }
process.exit(nbon === total && csp.length === 0 ? 0 : 1);
