// Le panneau des films des amis (src/app/friends-video.js) : en passant sur
// l'onglet Vidéo, le panneau demandait de se connecter avec son Kaolu Account alors que l'utilisateur l'était. Ouvert à
// 1,5 s, il se lisait avant la session (kaona.load(), plus loin dans init) et le disait pour une minute.
// Lancé par scripts/check.mjs, ou seul : node scripts/check-friends-video.mjs

import assert from 'node:assert/strict';

// Un DOM juste assez grand pour le panneau.
class FakeNode {}
class FakeText extends FakeNode {
    constructor(text) { super(); this.textContent = String(text); this.parentNode = null; }
}
class FakeEl extends FakeNode {
    constructor(tag) {
        super();
        this.tagName = String(tag).toUpperCase();
        this.children = [];
        this.attrs = {};
        this.dataset = {};
        this.className = '';
        this.parentNode = null;
        this.listeners = {};
        const props = {};
        this.style = { setProperty: (k, v) => { props[k] = v; }, getPropertyValue: (k) => props[k] || '' };
        const self = this;
        this.classList = {
            contains: (c) => self.className.split(/\s+/).includes(c),
            add: (...cs) => { for (const c of cs) if (!self.classList.contains(c)) self.className = (self.className + ' ' + c).trim(); },
            remove: (...cs) => { self.className = self.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
            toggle: (c, on) => { const want = on === undefined ? !self.classList.contains(c) : !!on; if (want) self.classList.add(c); else self.classList.remove(c); return want; },
        };
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
    removeEventListener() {}
    append(...nodes) { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    replaceWith() {}
    get textContent() { return this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this.children = [new FakeText(v)]; }
    set innerHTML(v) { this.children = [new FakeText('')]; }
    querySelector(sel) {
        const cls = sel.startsWith('.') ? sel.slice(1) : null;
        for (const c of this.children) {
            if (!(c instanceof FakeEl)) continue;
            if (cls && c.classList.contains(cls)) return c;
            const deeper = c.querySelector(sel);
            if (deeper) return deeper;
        }
        return null;
    }
    getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 300, height: 0 }; }
    get isConnected() { return true; }
}

const saved = { document: globalThis.document, window: globalThis.window, Node: globalThis.Node, localStorage: globalThis.localStorage, Image: globalThis.Image };
const root = new FakeEl('html');
root.dataset.inPlayer = '1';
globalThis.Node = FakeNode;
globalThis.document = {
    documentElement: root,
    body: new FakeEl('body'),
    createElement: (tag) => new FakeEl(tag),
    createTextNode: (t) => new FakeText(t),
    getElementById: () => null,
};
globalThis.window = { innerWidth: 1400, innerHeight: 900, addEventListener() {}, parent: null };
globalThis.window.parent = globalThis.window;
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.Image = class { set src(v) { this._src = v; } };

try {
    const { setupVideoFriends } = await import('../src/app/friends-video.js');
    const text = () => globalThis.document.body.children[0].textContent;

    // La session pas encore lue : pas de « Connecte ton Compte Kaolu », le panneau attend.
    let loaded = false;
    let signed = false;
    const kaona = {
        isSignedIn: () => signed,
        friendsFeed: async () => ({ friends: [{ handle: 'nora', name: 'Nora', film: { title: 'Le Phare Bleu', tmdbId: 1001, watchedOn: '2026-11-25' } }] }),
        letterboxdFriendsFeed: async () => ({ items: [], username: 'alice' }),
    };
    const friends = setupVideoFriends({ getKaona: () => kaona, go: () => {}, ready: () => loaded });
    friends.toggle(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.doesNotMatch(text(), /Connecte ton Compte Kaolu/, 'pas de demande de connexion avant que la session soit lue');
    assert.match(text(), /Chargement/);

    // La session lue (app.js relit le panneau tout de suite) : ses amis, sans attendre la minute suivante.
    loaded = true;
    signed = true;
    await friends.refresh();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(text(), /Le Phare Bleu/);
    assert.doesNotMatch(text(), /Connecte ton Compte Kaolu/);
    friends.toggle(false);

    // Session lue mais vide alors que Kaona Music est connectée (la règle 4 de la coquille, une vingtaine de
    // secondes) : il attend ; Kaona Music sans session : il demande de se connecter.
    let musicSigned = true;
    const shell = { kaonaPlayer: { frames: { get music() { return { kaona: { kaona: { isSignedIn: () => musicSigned } } }; } } } };
    globalThis.window.parent = shell;
    signed = false;
    friends.toggle(true);
    await new Promise((r) => setTimeout(r, 0));
    assert.doesNotMatch(text(), /Connecte ton Compte Kaolu/, 'Kaona Music connectée : pas de demande de connexion');
    musicSigned = false;
    await friends.refresh();
    assert.match(text(), /Connecte ton Compte Kaolu/, 'personne de connecté : il le dit');
    signed = true;
    await friends.refresh();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(text(), /Le Phare Bleu/, 'la session arrivée : ses amis');
    friends.toggle(false);
    globalThis.window.parent = globalThis.window;

    // Sans le paramètre ready (les autres appelants) : comme avant.
    const bare = setupVideoFriends({ getKaona: () => ({ isSignedIn: () => true, friendsFeed: kaona.friendsFeed }), go: () => {} });
    bare.toggle(true);
    await new Promise((r) => setTimeout(r, 0));
    bare.toggle(false);
    console.log('✓ Amis (Vidéo) : pas de « Connecte ton Compte Kaolu » avant que la session soit lue, relu dès qu’elle l’est');
} finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
}
