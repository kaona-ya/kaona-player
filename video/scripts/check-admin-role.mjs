// Le rôle d'administrateur : seul GET /v1/auth/me le dit (isAdmin en tête, dans `user` ou dans `features.admin`).
// Sans réponse, la dernière gardée sur l'appareil pour ce même compte ; sinon non. L'administrateur d'un serveur
// Jellyfin n'en devient jamais un. Lancé par scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { adminOf, adminDecision, resolveAccountAdmin, createKaonaClient, VIDEO_ADMIN_KEY, VIDEO_REQUEST_KEY } from '../src/kaona-client/index.js';

assert.equal(adminOf({ isAdmin: true }), true);
assert.equal(adminOf({ isAdmin: false, user: { isAdmin: true } }), false, 'la réponse du haut l’emporte');
assert.equal(adminOf({ user: { id: 'u1', isAdmin: false } }), false);
assert.equal(adminOf({ features: { spotify: true, admin: true } }), true);
assert.equal(adminOf({ user: { id: 'u1' }, features: { spotify: true } }), null, 'pas dit : null, pas false');
assert.equal(adminOf(null), null);

// La règle : la réponse du compte, sinon celle gardée pour ce même compte, sinon non.
assert.deepEqual(adminDecision({ isAdmin: true, kept: null, account: 'u1' }), { allowed: true, keep: 'u1:1' });
assert.deepEqual(adminDecision({ isAdmin: false, kept: 'u1:1', account: 'u1' }), { allowed: false, keep: 'u1:0' });
assert.deepEqual(adminDecision({ isAdmin: null, kept: 'u1:1', account: 'u1' }), { allowed: true, keep: null }, 'kaona-api muet : la réponse gardée');
assert.deepEqual(adminDecision({ isAdmin: null, kept: null, account: 'u1' }), { allowed: false, keep: null }, 'jamais dit : non');
assert.deepEqual(adminDecision({ isAdmin: null, kept: 'u2:1', account: 'u1' }), { allowed: false, keep: '' }, 'gardée pour un autre compte : non, et oubliée');
assert.deepEqual(adminDecision({ isAdmin: null, kept: 'u1:1', account: '' }), { allowed: false, keep: '' }, 'déconnecté : non, et oubliée');

const fakeStore = (init = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};

// Aucun signal de Jellyfin ne rend administrateur : un compte relié à un Jellyfin dont il est l'administrateur, et
// kaona-api qui ne dit rien (ou qui ne répond pas), reste un compte ordinaire.
{
    const session = { token: 't', user: { id: 'u1' }, jellyfin: { serverId: 'srv', userId: 'jf1', name: 'Camille', admin: true } };
    const db = { settings: { get: async (k, d) => (k === 'kaona:session' ? session : d), set: async () => {} } };
    const silent = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ user: { id: 'u1' } }) }) });
    await silent.load();
    assert.equal(silent.jellyfin().admin, true, 'le Jellyfin dit « administrateur »');
    assert.equal(await silent.accountAdmin(fakeStore()), false, 'kaona-api muet, rien de gardé : non');
    const down = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl: async () => { throw new Error('hors ligne'); } });
    await down.load();
    assert.equal(await down.accountAdmin(fakeStore()), false, 'kaona-api injoignable, rien de gardé : non');
    // La réponse gardée pour ce compte vaut tant que kaona-api ne répond pas ; un « non » la remplace.
    const kept = fakeStore({ [VIDEO_ADMIN_KEY]: 'u1:1' });
    assert.equal(await down.accountAdmin(kept), true);
    const no = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ isAdmin: false }) }) });
    await no.load();
    assert.equal(await no.accountAdmin(kept), false);
    assert.equal(kept.getItem(VIDEO_ADMIN_KEY), 'u1:0');
    // Personne de connecté : non, et la réponse gardée s'en va.
    const out = fakeStore({ [VIDEO_ADMIN_KEY]: 'u1:1' });
    assert.equal(await resolveAccountAdmin({ kaona: { isSignedIn: () => false, me: () => null }, store: out }), false);
    assert.equal(out.getItem(VIDEO_ADMIN_KEY), null);
}

const db = { settings: { get: async (k, d) => (k === 'kaona:session' ? { token: 't', user: { id: 'u1' } } : d), set: async () => {} } };
const answers = [{ user: { id: 'u1' }, features: { spotify: true } }, { user: { id: 'u1' }, isAdmin: true }];
const fetchImpl = async () => ({ ok: true, status: 200, json: async () => answers.shift() });
const kaona = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
await kaona.load();
assert.deepEqual(await kaona.accountRole(), { isAdmin: null }, 'une réponse sans isAdmin : rien de dit');
assert.deepEqual(await kaona.accountRole(), { isAdmin: true });

// « Demander » : seulement quand kaona-api l'ouvre à ce compte ; sa dernière réponse vaut quand il ne répond pas,
// jamais pour un autre compte.
{
    const of = async (id, fetchImpl) => {
        const c = createKaonaClient({ db: { settings: { get: async (k, d) => (k === 'kaona:session' ? { token: `t-${id}`, user: { id } } : d), set: async () => {} } }, baseUrl: 'https://api.test', fetchImpl });
        await c.load();
        await c.accountRole().catch(() => {});
        return c;
    };
    const says = (body) => async () => ({ ok: true, status: 200, json: async () => body });
    const down = async () => { throw new Error('hors ligne'); };
    const kept = fakeStore();
    assert.equal((await of('u1', says({ isAdmin: false }))).canRequest(kept), false, 'kaona-api ne le dit pas : non');
    assert.equal((await of('u1', says({ isAdmin: false, canRequest: true }))).canRequest(kept), true);
    assert.equal(kept.getItem(VIDEO_REQUEST_KEY), 'u1:1');
    assert.equal((await of('u1', down)).canRequest(kept), true, 'injoignable : la réponse gardée');
    assert.equal((await of('u1', says({ canRequest: false }))).canRequest(kept), false);
    assert.equal((await of('u2', down)).canRequest(fakeStore({ [VIDEO_REQUEST_KEY]: 'u1:1' })), false, 'un autre compte : non');
    assert.ok(fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8').includes('const mayRequest = () => (isRealAdmin() || kaona.canRequest()) &&'), 'mayRequest');
}

// Les cinq endroits de l'appli qui disent qui est administrateur ne lisent que le rôle du compte : le vrai rôle
// (isRealAdmin), « Lire sur la TV » (canPlayOnTv), la tuile « Mon ordinateur » de la box (syncTvAdmin), la pastille
// « Admin » du profil, et le port admin (checkAdmin). Aucun ne lit l'administrateur d'un Jellyfin.
{
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    const flat = appJs.replace(/\s+/g, ' ');
    assert.ok(!/jellyfin\(\)\?*\.admin\b/.test(appJs), 'jamais kaona.jellyfin().admin');
    assert.ok(!/\bjf\??\.admin\b/.test(appJs), 'jamais jf.admin');
    assert.ok(!/\bjfAdmin\s*(\|\||&&|\)|;|,)/.test(appJs.replace(/let jfAdmin = false;/, '')), 'jamais jfAdmin dans une décision');
    assert.ok(flat.includes('const isRealAdmin = () => accountAdmin === true && !!accountAdminFor && accountAdminFor === currentAccount();'), 'isRealAdmin, pour le compte connecté seulement');
    assert.ok(flat.includes('if (who !== currentAccount()) return;'), 'la réponse pour un compte qui n’est plus connecté est jetée');
    assert.ok(flat.includes('const canPlayOnTv = () => !previewNonAdmin() && isRealAdmin() && !platform.tv;'), 'canPlayOnTv');
    assert.ok(flat.includes("androidOrder('setPcTile', isRealAdmin());") && (flat.match(/\bsetPcTile\b/g) || []).length === 1, 'la tuile de la box');
    assert.ok(flat.includes("isRealAdmin() ? h('span', { class: 'badge badge--dv', style: { marginLeft: '8px' } }, 'Admin') : null"), 'la pastille « Admin »');
    assert.ok(flat.includes('if (hasAdminAccess() && srv) {') && flat.includes("kaona.admin('/admin/v1/moi'"), 'le port admin');
    assert.ok(flat.includes('allowed = typeof kaona.accountAdmin === \'function\' ? (await kaona.accountAdmin()) === true : false;'), 'le rôle vient de resolveAccountAdmin');
    assert.ok(flat.includes('ensureAccountAdmin().then(syncTvAdmin);'), 'la box demande le rôle du compte même sans profil Jellyfin');
}

console.log('check-admin-role : ok');
