// L'appli entière (createApp) pendant une heure simulée, avec deux serveurs inventés : le second refuse l'accès (403),
// ne répond pas, ou renvoie vers un autre hôte. Compte ce qui est demandé à chacun. Lancé à part par check-server-access.mjs (faux écran, horloge
// remplacée) ; la dernière ligne écrite est le résultat, en JSON.
//   node server-refusal-hour.mjs <refus | panne | renvoi | renvois>  (renvois : les deux serveurs)
//   node server-refusal-hour.mjs <motdepasse | code> [player]  l'adresse du second renvoie ailleurs : une connexion là-bas
//     depuis « Sources », par mot de passe ou par code ; ce que dit l'accueil, ce qui est enregistré. player : dans Kaona Player.

import { mock } from 'node:test';

const mode = process.argv[2];
const signsIn = mode === 'motdepasse' || mode === 'code';
const inPlayer = process.argv[3] === 'player';
const T0 = 1_800_000_000_000;
mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: T0 });

// Le strict nécessaire d'une page.
class Node {
    constructor(tag = '') { Object.assign(this, { tagName: tag.toUpperCase(), children: [], attrs: new Map(), dataset: {}, className: '', scrollTop: 0, isConnected: true, own: '' }); this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }; }
    get classList() {
        const all = () => this.className.split(/\s+/).filter(Boolean);
        const put = (l) => { this.className = [...new Set(l)].join(' '); };
        return { add: (...c) => put([...all(), ...c]), remove: (...c) => put(all().filter((x) => !c.includes(x))), contains: (c) => all().includes(c), toggle: (c, on = !all().includes(c)) => { put(on ? [...all(), c] : all().filter((x) => x !== c)); return on; } };
    }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return this.own + this.children.map((c) => c.textContent).join(' '); }
    set textContent(v) { this.children = []; this.own = String(v); }
    set innerHTML(v) { this.children = []; }
    append(...n) { for (const x of n.flat()) if (x != null && x !== false) { const c = x instanceof Node ? x : Object.assign(new Node(), { own: String(x) }); c.parentElement = this; this.children.push(c); } }
    prepend(...n) { this.append(...n); }
    appendChild(n) { this.append(n); return n; }
    insertBefore(n) { this.append(n); return n; }
    removeChild(n) { this.children = this.children.filter((x) => x !== n); }
    replaceChildren(...n) { this.children = []; this.append(...n); }
    remove() { if (this.parentElement) this.parentElement.removeChild(this); }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    hasAttribute(k) { return this.attrs.has(k); }
    removeAttribute(k) { this.attrs.delete(k); }
    addEventListener(type, f) { (this.heard ||= []).push([type, f]); }
    fire(type, value) { for (const [t, f] of this.heard || []) if (t === type) f({ type, target: { value }, preventDefault() {}, stopPropagation() {} }); }
    all(test) { return this.children.flatMap((c) => [...(test(c) ? [c] : []), ...c.all(test)]); }
    removeEventListener() {} focus() {} blur() {} scrollTo() {} scrollIntoView() {} pause() {}
    querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; } contains() { return false; }
    getBoundingClientRect() { return { left: 0, top: 0, width: 1300, height: 900, right: 1300, bottom: 900 }; }
}
globalThis.requestAnimationFrame = (f) => setTimeout(() => f(Date.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
const listeners = new Map();
const on = (type, f) => listeners.set(type, [...(listeners.get(type) || []), f]);
globalThis.Node = Node;
globalThis.location = { hash: '#/' };
globalThis.window = { innerWidth: 1300, innerHeight: 900, addEventListener: on, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
globalThis.document = { hidden: false, title: '', documentElement: new Node('html'), body: new Node('body'), head: new Node('head'), activeElement: null, createElement: (t) => new Node(t), createElementNS: (n, t) => new Node(t), createTextNode: (t) => Object.assign(new Node(), { own: String(t) }), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener: on, removeEventListener() {} };

// Kaona Player : la coquille qui tient les deux onglets, et ce qui lui est demandé d'ouvrir.
const opened = [];
if (inPlayer) {
    document.documentElement.dataset.inPlayer = '1';
    window.parent = { kaonaPlayer: { cross: { ask: async () => null, provide() {} }, openIn: (tab, route) => { opened.push([tab, route]); return true; } } };
} else window.parent = window;

const asked = { sain: [], autre: [] };
let second = signsIn ? 'renvoi' : { panne: 'panne', renvoi: 'renvoi', renvois: 'renvoi' }[mode] || 'refus';
let first = { panne: 'panne', renvois: 'renvoi' }[mode] || 'ok';
const AILLEURS = 'https://ailleurs.example.com';
// Le serveur au bout de l'adresse : il ouvre une session au même compte.
const thereAnswers = (url) => {
    const body = { '/System/Info/Public': { Id: 'jf-autre', ProductName: 'Jellyfin Server', ServerName: 'autre' }, '/QuickConnect/Initiate': { Code: '123456', Secret: 'attente' }, '/QuickConnect/Connect': { Authenticated: true } }[url.pathname]
        || (url.pathname.startsWith('/Users/Authenticate') ? { AccessToken: 'nouveau', User: { Id: 'u1', Name: 'aube' } } : { Items: [], TotalRecordCount: 0 });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};
globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String((input && input.url) || input));
    const name = { 'sain.example.com': 'sain', 'autre.example.com': 'autre' }[url.hostname];
    if (signsIn && url.origin === AILLEURS) return thereAnswers(url);
    if (!name) throw new TypeError('fetch failed');
    asked[name].push({ at: Date.now() - T0, catalogue: /IncludeItemTypes=Movie(,|%2C)Series/i.test(url.search) && !/IsFavorite/.test(url.search), path: url.pathname });
    const state = name === 'sain' ? first : second;
    if (state === 'panne') throw new TypeError('fetch failed');
    if (state === 'refus') return new Response('{}', { status: 403 });
    if (state === 'renvoi') {
        if (init.redirect === 'manual') return new Response(null, { status: 302, headers: { location: AILLEURS + url.pathname } });
        return Object.defineProperty(new Response('{}', { status: 401 }), 'url', { value: AILLEURS + url.pathname });
    }
    const item = { Id: 'film-' + name, Name: 'Film ' + name, Type: 'Movie', UserData: {} };
    const body = /\/Views$/.test(url.pathname) ? { Items: [{ Id: 'v-' + name, Name: 'Films', CollectionType: 'movies' }] }
        : /\/Latest$/.test(url.pathname) ? [item] : { Items: [item], TotalRecordCount: 1 };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
};

const settle = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const pass = async (seconds) => { for (let i = 0; i < seconds; i += 5) { mock.timers.tick(5000); await settle(); } };

const { createWebPlatform } = await import('../src/hosts/host-web.js');
const { createApp } = await import('../src/app/app.js');
const platform = createWebPlatform(null);
const db = await platform.openDb();
for (const id of ['sain', 'autre']) await db.saveServer({ id, name: 'Serveur ' + id, kind: 'jellyfin', url: `https://${id}.example.com`, token: 'tok', user_id: 'u1', username: 'aube' });
const main = new Node('main');
const app = createApp({ sidebar: new Node('aside'), main, theater: new Node('div'), tabbar: new Node('nav'), platform, db });
let started = false;
const init = app.init().then(() => { started = true; });
for (let i = 0; i < 40 && !started; i++) { await settle(); if (!started) mock.timers.tick(100); }
if (!started) throw new Error('l’appli n’a pas fini de démarrer');
await init;
await settle();

if (signsIn) {
    const show = async (hash) => { window.location = location; location.hash = hash; for (const f of listeners.get('hashchange') || []) f(); await settle(); };
    const out = { avant: await db.getServers() };
    const card = main.all((n) => /server-down/.test(n.className))[0];
    const button = card.all((n) => n.tagName === 'BUTTON')[0];
    out.carte = card.textContent;
    out.bouton = button.textContent.trim();
    location.hash = '#/';
    button.fire('click');
    out.ouvre = opened.length ? opened : location.hash;
    await show('#/sources');
    out.sources = main.all((n) => /video-row__note/.test(n.className)).map((n) => n.textContent.trim());
    const form = main.all((n) => n.tagName === 'FORM')[0];
    const [name, url, user, word] = form.all((n) => n.tagName === 'INPUT');
    for (const [field, value] of [[name, ''], [url, AILLEURS], [user, 'aube'], [word, 'inventé']]) field.fire('input', value);
    if (mode === 'motdepasse') form.fire('submit');
    else form.all((n) => n.tagName === 'BUTTON').at(-1).fire('click');
    for (let i = 0; i < 20 && (await db.getServers()).every((s) => s.token !== 'nouveau'); i++) await pass(5);
    out.apres = await db.getServers();
    console.log(JSON.stringify(out));
    process.exit(0);
}

const mark = () => ({ sain: asked.sain.length, autre: asked.autre.length });
const since = (m) => Object.fromEntries(Object.keys(m).map((k) => [k, asked[k].slice(m[k])]));
const count = (list) => ({ total: list.length, bibliotheques: list.filter((x) => /\/Views$/.test(x.path)).length, catalogue: list.filter((x) => x.catalogue).length, seances: list.filter((x) => x.path === '/Sessions').length });
const from = mark();
const saidBefore = /accès refusé par le serveur/.test(main.textContent);
const home = main.textContent;
await pass(3600);
const hour = since(from);
const out = { saidBefore, sain: count(hour.sain), autre: count(hour.autre), essais: hour.autre.filter((x) => /\/Views$/.test(x.path)).map((x) => Math.round(x.at / 1000)) };
if (mode === 'refus') {
    // Il accepte de nouveau : l'accueil et le catalogue sont relus une fois.
    second = 'ok';
    const back = mark();
    for (let i = 0; i < 600 && /accès refusé par le serveur/.test(main.textContent); i += 5) await pass(5);
    await settle();
    const r = since(back);
    out.retour = { ditEncore: /accès refusé par le serveur/.test(main.textContent), film: /Film autre/.test(main.textContent), sain: count(r.sain), autre: count(r.autre) };
    // Refusé une autre fois : l'attente est repartie de zéro.
    second = 'refus';
    const again = mark();
    await pass(1500);
    out.encore = since(again).autre.filter((x) => /\/Views$/.test(x.path)).map((x) => Math.round(x.at / 1000));
}
if (mode.startsWith('renvoi')) {
    const said = (text) => ({ adresse: text.includes(AILLEURS), panne: /ne répond (toujours )?pas/.test(text), refus: /accès refusé|a expiré/.test(text) });
    out.accueil = said(home);
    window.location = location;
    location.hash = '#/sources';
    for (const f of listeners.get('hashchange') || []) f();
    await settle();
    out.sources = said(main.textContent);
    location.hash = '#/';
    for (const f of listeners.get('hashchange') || []) f();
    // Il répond de nouveau lui-même : l'accueil le retrouve.
    first = second = 'ok';
    await pass(660);
    out.retour = { ...said(main.textContent), film: /Film autre/.test(main.textContent) };
}
console.log(JSON.stringify(out));
process.exit(0);
