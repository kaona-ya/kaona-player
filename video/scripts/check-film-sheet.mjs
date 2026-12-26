// La fiche d'un film quand son serveur est éteint : dans l'appli native, le réseau échoue avec un texte et non une
// erreur (tauri-plugin-http). L'appli entière (createApp) sur un faux écran, dans un processus à part ; serveur inventé.
// Importé par check.mjs.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export async function filmSheetTests() {
    const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), 'fiche'], { encoding: 'utf8', timeout: 30000 });
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout.trim().split('\n').pop());
    assert.match(out.eteint, /Le serveur ne répond pas/);
    assert.match(out.eteint, /Réessayer/);
    assert.doesNotMatch(out.eteint, /undefined|Erreur|example\.com/, 'ni « undefined », ni l’adresse demandée');
    assert.match(out.muet, /Le serveur ne répond pas/, 'accepte la connexion puis se tait');
    assert.match(out.absent, /Erreur : .*404/, 'une réponse du serveur garde sa raison');
    assert.match(out.revenu, /Film revenu/, '« Réessayer » : la fiche, sans quitter la page');
    assert.doesNotMatch(out.revenu, /ne répond pas/);
    console.log('✓ Fiche d’un film : un serveur éteint se dit, avec « Réessayer »');
}

async function page() {
    class Node {
        constructor(tag = '') { Object.assign(this, { tagName: tag.toUpperCase(), children: [], attrs: new Map(), dataset: {}, className: '', scrollTop: 0, isConnected: true, own: '', clicks: [] }); this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' }; }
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
        addEventListener(type, f) { if (type === 'click') this.clicks.push(f); }
        removeEventListener() {} focus() {} blur() {} scrollTo() {} scrollIntoView() {} pause() {}
        querySelector() { return null; } querySelectorAll() { return []; } closest() { return null; } contains() { return false; }
        getBoundingClientRect() { return { left: 0, top: 0, width: 1300, height: 900, right: 1300, bottom: 900 }; }
        *all() { yield this; for (const c of this.children) yield* c.all(); }
    }
    globalThis.requestAnimationFrame = (f) => setTimeout(() => f(Date.now()), 0);
    globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
    globalThis.Node = Node;
    globalThis.location = { hash: '#/' };
    globalThis.window = { innerWidth: 1300, innerHeight: 900, location, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }) };
    globalThis.document = { hidden: false, title: '', documentElement: new Node('html'), body: new Node('body'), head: new Node('head'), activeElement: null, createElement: (t) => new Node(t), createElementNS: (n, t) => new Node(t), createTextNode: (t) => Object.assign(new Node(), { own: String(t) }), getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
    console.warn = console.error = () => {};

    // Ce que fait le module de Tauri : une réponse, ou un texte avec l'adresse demandée dedans.
    let mode = 'eteint';
    const rust = async (input) => {
        const url = String((input && input.url) || input);
        if (mode === 'eteint') throw `error sending request for url (${url})`;
        if (mode === 'muet') throw Object.assign(new Error('le serveur ne répond pas'), { noAnswer: true });
        if (mode === 'absent') return new Response('{}', { status: 404 });
        const film = { Id: 'film1', Name: 'Film revenu', Type: 'Movie', UserData: {}, MediaSources: [] };
        return new Response(JSON.stringify(/\/Items\/film1$/.test(new URL(url).pathname) ? film : { Items: [], TotalRecordCount: 0 }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    globalThis.fetch = rust;
    const { createWebPlatform } = await import('../src/hosts/host-web.js');
    const { releasingFetch } = await import('../../player/native-fetch.js');
    const { ownHostFetch } = await import('../../player/own-host.js');
    const { createApp } = await import('../src/app/app.js');
    const platform = { ...createWebPlatform(null), fetchImpl: releasingFetch(ownHostFetch(rust), { silent: () => 'Le serveur ne répond pas' }) };
    const db = await platform.openDb();
    await db.saveServer({ id: 'srv', name: 'Maison', kind: 'jellyfin', url: 'https://jf.example.com', token: 'tok', user_id: 'u1', username: 'aube' });
    const main = new Node('main');
    const app = createApp({ sidebar: new Node('aside'), main, theater: new Node('div'), tabbar: new Node('nav'), platform, db });
    const settle = () => new Promise((r) => setTimeout(r, 40));
    await app.init();
    const out = {};
    for (const m of ['muet', 'absent', 'eteint']) {
        mode = m;
        app.go('#/');
        app.go('#/item/srv/film1');
        await settle();
        out[m] = main.textContent;
    }
    mode = 'ok';
    for (const el of [...main.all()]) if (/Réessayer/.test(el.textContent) && el.tagName === 'BUTTON') el.clicks.forEach((f) => f({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el }));
    await settle();
    out.revenu = main.textContent;
    console.log(JSON.stringify(out));
    process.exit(0);
}

if (process.argv[2] === 'fiche') await page();
