// Ce que la session de cet appareil ouvre (kaona-client : adminAccess, withAccess ; email-sign-in.js : verifyByEmail),
// contre un faux kaona-api : adminAccess dit ou non, chaque refus par sa phrase, la connexion par e-mail puis la même
// demande une fois, et jamais un autre compte à la place du premier. Lancé par scripts/check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createKaonaClient, adminAccessOf, isScopeRefusal, setVideoAccessHook } from '../src/kaona-client/index.js';
import { verifyByEmail } from '../src/app/email-sign-in.js';
import { staffView, canUseNasAtelier } from '../src/app/atelier.js';
import en from '../src/app/strings/en.js';

const ZOE = { id: 'u1', email: 'zoe@example.org', handle: 'zoe' };
const MAX = { id: 'u2', email: 'max@example.org', handle: 'max' };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

async function device({ code = 'media_scope', user = ZOE, mailOpens = ZOE, me = {} } = {}) {
    const sent = [];
    const kept = { 'kaona:session': { token: 'tok-old', user, jellyfin: { serverId: 'srv', userId: 'jf1', name: 'Zoé', localServerId: 's1' } } };
    const db = { settings: { get: async (k, d) => kept[k] ?? d, set: async (k, v) => { kept[k] = v; } } };
    const fetchImpl = async (url, init) => {
        const path = url.replace('https://api.test', '');
        const token = String(init.headers.Authorization || '').replace('Bearer ', '');
        sent.push(`${init.method} ${path} ${token}`.trim());
        if (path === '/v1/auth/me') return reply(200, { user, ...me });
        if (path === '/v1/auth/magic-link/verify') return reply(200, { token: 'tok-mail', user: mailOpens });
        if (path === '/v1/auth/logout') return reply(200, { ok: true });
        if (code && token === 'tok-old') return reply(403, { error: 'phrase du serveur', code });
        return reply(200, { ok: true });
    };
    const kaona = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kaona.load();
    return { kaona, sent, kept };
}

// adminAccess : dit (oui, non) ou pas dit (un kaona-api plus ancien) ; toujours pour la session qui l'a demandé.
assert.equal(adminAccessOf({ isAdmin: true, adminAccess: false }), false);
assert.equal(adminAccessOf({ isAdmin: true }), null);
assert.equal(adminAccessOf(null), null);
for (const [me, access] of [[{ isAdmin: true, adminAccess: true }, true], [{ isAdmin: true, adminAccess: false }, false], [{ isAdmin: true }, null]]) {
    const { kaona } = await device({ me });
    assert.equal(kaona.adminAccess(), null, 'rien de demandé encore');
    assert.deepEqual(await kaona.accountRole(), { isAdmin: true }, 'le rôle reste celui du compte');
    assert.equal(kaona.adminAccess(), access);
    // La règle de l'appli (hasAdminAccess) : l'accès quand il est dit, le rôle sinon.
    const view = staffView({ adminReal: { ok: true, error: '' }, accountAdmin: kaona.adminAccess() !== false });
    assert.equal(view.admin.ok, access !== false);
    assert.equal(canUseNasAtelier(view), access !== false);
    await kaona.verify({ email: ZOE.email, code: '424242' });
    assert.equal(kaona.adminAccess(), null, 'une autre session : à demander de nouveau');
}

// Chaque refus : la phrase de l'appli, puis la connexion par e-mail et la même demande, une fois.
const texts = {
    code_scope: 'Cet appareil a été connecté avec un code : pour cela, connectez-vous par e-mail.',
    media_scope: 'Cet appareil est connecté par votre serveur Jellyfin : pour cela, connectez-vous par e-mail.',
    app_scope: 'La connexion de cet appareil est limitée à une appli : pour cela, connectez-vous par e-mail.',
};
const actions = {
    'POST /v1/messages/max': (k) => k.sendMessage('max', { text: 'salut' }),
    'POST /v1/auth/device-code/approve': (k) => k.approveDeviceCode('ABCD-EFGH'),
};
for (const [code, text] of Object.entries(texts)) {
    for (const [route, act] of Object.entries(actions)) {
        const { kaona, sent } = await device({ code });
        setVideoAccessHook(null);
        await assert.rejects(act(kaona), (e) => isScopeRefusal(e) && e.message === text, `${route} ${code}`);
        const asked = [];
        setVideoAccessHook(async (q) => { asked.push(q); await verifyByEmail({ kaona, email: ZOE.email, code: '424242' }); return true; });
        sent.length = 0;
        await act(kaona);
        assert.deepEqual(asked, [{ code, text }], route);
        assert.deepEqual(sent.filter((s) => s.startsWith(route + ' ')), [`${route} tok-old`, `${route} tok-mail`], route);
        // La fenêtre fermée : le refus, une seule demande.
        const closed = await device({ code });
        setVideoAccessHook(async () => false);
        await assert.rejects(act(closed.kaona), (e) => e.message === text);
        assert.equal(closed.sent.filter((s) => s.startsWith(route + ' ')).length, 1);
    }
}
// Un compte sans adresse lit la phrase du serveur ; un autre refus reste tel quel ; aucune fenêtre.
setVideoAccessHook(async () => { throw new Error('demandé'); });
await assert.rejects((await device({ user: { id: 'u3', email: null, handle: 'lea' } })).kaona.approveDeviceCode('ABCD-EFGH'), /phrase du serveur/);
await assert.rejects((await device({ code: 'autre' })).kaona.approveDeviceCode('ABCD-EFGH'), (e) => !isScopeRefusal(e) && /phrase du serveur/.test(e.message));
setVideoAccessHook(null);

// Un autre compte ouvert par l'adresse : sa session est fermée, celle d'avant revient entière.
{
    const { kaona, sent, kept } = await device({ mailOpens: MAX });
    await assert.rejects(verifyByEmail({ kaona, email: ZOE.email, code: '424242' }), (e) => e.stop === true && /autre compte/.test(e.message));
    assert.ok(sent.includes('POST /v1/auth/logout tok-mail'));
    assert.equal(kaona.me().id, ZOE.id);
    assert.equal(kept['kaona:session'].token, 'tok-old');
    assert.equal(kept['kaona:session'].jellyfin.localServerId, 's1');
    // « Relier mon e-mail » : un compte sans adresse rejoint celui qui en a une.
    const alone = await device({ user: { id: 'u3', email: null, handle: 'lea' } });
    assert.equal((await verifyByEmail({ kaona: alone.kaona, email: ZOE.email, code: '424242' })).token, 'tok-old');
    assert.equal(alone.kaona.me().id, ZOE.id);
}

// Le code d'appareil est demandé au nom de Kaona Player, le seul que kaona-api connaisse pour Vidéo.
{
    let asked = null;
    const db = { settings: { get: async (k, d) => d, set: async () => {} } };
    const fetchImpl = async (url, init) => {
        assert.equal(url, 'https://api.test/v1/auth/device-code');
        asked = JSON.parse(init.body);
        return reply(200, { code: 'ABCD-EFGH', pollToken: 'p1', expiresAt: Date.now() + 300000, interval: 2 });
    };
    const shown = await createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl }).startDeviceSignIn({ device: 'Kaona TV' });
    assert.equal(shown.code, 'ABCD-EFGH');
    assert.deepEqual(asked, { device: 'Kaona TV', app: 'kaona-player' });
}

// Dans l'appli : ce qui appelle les routes de l'administration suit l'accès ; le reste suit le rôle.
{
    const flat = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8').replace(/\s+/g, ' ');
    for (const line of [
        'const hasAdminAccess = () => isRealAdmin() && kaona.adminAccess() !== false;',
        'const adminNeedsEmail = () => isRealAdmin() && kaona.adminAccess() === false;',
        'const accountAdmin = hasAdminAccess(); ({ admin: adminState, vip: vipState } = staffView(',
        'if (hasAdminAccess() && srv) {',
        'const staff = hasAdminAccess() && !previewNonAdmin();',
        'const salon = canPlayOnTv() && hasAdminAccess() ?',
        'setVideoAccessHook(({ text }) => signInByEmail(text));',
        // La box oublie le serveur : la liste écrite n'en a plus, ou le compte est déconnecté.
        "servers = await db.getServers(); // La liste écrite, pas les clients : une clé illisible pour le moment n'est pas un serveur retiré. if (!servers.some((s) => s.kind === 'jellyfin')) forgetRemoteBox();",
        'await kaona.signOut().catch(() => {}); forgetRemoteBox();',
    ]) assert.ok(flat.includes(line), line);
    assert.equal((flat.match(/adminAccessNote\(\)/g) || []).length, 3, 'la note : sa fonction, « Mon profil », la page Administration');
    for (const text of Object.values(texts)) assert.ok(en[text] && !/\btake/i.test(en[text]), text);
}

console.log('check-session-access : ok');
