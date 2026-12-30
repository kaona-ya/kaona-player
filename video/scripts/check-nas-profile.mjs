// Le profil s'ouvre avec le Jellyfin du serveur des comptes, et avec lui seul (src/app/nas-profile.js) : le vrai client
// Kaolu Account, un serveur des comptes simulé qui répond dans l'ordre du vrai (l'identifiant du serveur, puis le jeton).
// Serveurs, jetons et comptes inventés. Importé par check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createNasProfile } from '../src/app/nas-profile.js';
import { NAS_KEY, PROBE_TOKEN } from '../../src/app/nas-probe.js';

const HOME = { id: 'jf_home', url: 'https://films.example.com', token: 'jeton-de-la-maison' };
const FRIEND = { id: 'jf_ami', url: 'https://ami.example.org', token: 'jeton-chez-un-ami' };

// `cut(n)` : vrai si la connexion au serveur des comptes est coupée à sa n-ième demande.
function setup({ nasId = 'Serveur-Maison', cut = () => false, ids = { [HOME.url]: 'Serveur-Maison', [FRIEND.url]: 'serveur-ami' } } = {}) {
    const world = { nasId, cut, ids };
    const sent = []; // tout ce que le serveur des comptes reçoit : { path, body, auth }
    const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
    const fetchImpl = async (url, init = {}) => {
        const body = init.body ? JSON.parse(init.body) : null;
        const auth = (init.headers || {}).Authorization || '';
        const path = new URL(url).pathname;
        if (world.cut(sent.length + 1)) {
            sent.push({ path, body, auth, cut: true });
            throw new TypeError('coupure');
        }
        sent.push({ path, body, auth });
        if (path === '/v1/auth/magic-link/verify') return answer(200, { token: 'session-mail', user: { id: 'u_mail', email: 'camille@example.org', handle: 'camille' }, expiresAt: 2 });
        if (path === '/v1/auth/logout') return answer(200, { ok: true });
        assert.equal(path, '/v1/auth/jellyfin');
        if (body.serverId !== world.nasId) return answer(400, { error: "ce serveur Jellyfin n'est pas celui du NAS : seul le sien ouvre un Kaolu Account" });
        if (body.token !== HOME.token) return answer(400, { error: 'Jellyfin refuse ce jeton : reconnecte ton serveur dans Kaona' });
        const jellyfin = { serverId: world.nasId, userId: 'jf1', name: 'Camille', admin: false };
        return auth
            ? answer(200, { ok: true, linked: true, user: { id: 'u_mail', email: 'camille@example.org', handle: 'camille' }, jellyfin })
            : answer(200, { token: 'session-jellyfin', user: { id: 'u_jf', email: null, handle: 'camille' }, expiresAt: 1, jellyfin });
    };
    const settings = new Map();
    const db = { settings: { get: async (k, d) => (settings.has(k) ? settings.get(k) : d), set: async (k, v) => { settings.set(k, v); } } };
    const kaona = createKaonaClient({ db, baseUrl: 'https://comptes.example.com', fetchImpl });
    const memory = new Map();
    const device = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
    const probe = async (url) => (world.ids[url] ? { Id: world.ids[url] } : null);
    const profile = createNasProfile({ getKaona: () => kaona, probe, deviceName: () => 'Kaona Video (essai)', device });
    return { world, sent, tokens: () => sent.map((r) => r.body && r.body.token), kaona, settings, memory, profile };
}

export async function nasProfileTests() {
    // Un autre serveur que celui du serveur des comptes : son jeton ne part pas, rien ne s'ouvre.
    {
        const t = setup();
        assert.equal(await t.profile.open([FRIEND]), false);
        assert.deepEqual(t.tokens(), [PROBE_TOKEN], 'un autre serveur : le jeton inventé seulement');
        assert.ok(!JSON.stringify(t.sent).includes(FRIEND.token));
        assert.equal(t.kaona.isSignedIn(), false);
        assert.equal(t.memory.size, 0, 'un autre serveur n’est pas retenu');
    }

    // Le bon serveur : le profil s'ouvre sans rien demander, et la question n'est posée qu'une fois.
    {
        const t = setup();
        assert.equal(await t.profile.open([FRIEND, HOME]), true, 'le bon serveur est trouvé après un autre');
        assert.deepEqual(t.tokens(), [PROBE_TOKEN, PROBE_TOKEN, HOME.token]);
        assert.ok(t.sent.every((r) => !r.auth), 'sans session');
        assert.equal(t.kaona.me().handle, 'camille');
        assert.equal(t.kaona.jellyfin().localServerId, HOME.id, 'le serveur du profil, pour les appels suivants');
        assert.equal(t.settings.get('kaona:session').token, 'session-jellyfin');
        assert.equal(t.memory.get(NAS_KEY), 'serveur-maison', 'retenu, avec la même clé que Kaona musique');
        t.sent.length = 0;
        assert.equal(await t.profile.open([HOME]), true);
        assert.deepEqual(t.tokens(), [HOME.token], 'déjà reconnu : aucune question');
        t.sent.length = 0;
        assert.equal(await t.profile.open([FRIEND]), false);
        assert.deepEqual(t.tokens(), [PROBE_TOKEN], 'un autre serveur ajouté ensuite : la question, sans son jeton');
        assert.equal(t.kaona.isSignedIn(), true, 'le profil ouvert reste ouvert');
    }

    // Le réseau coupé pendant la question : rien ne part, l'erreur se voit, et l'essai suivant réussit.
    {
        const t = setup({ cut: () => true });
        await assert.rejects(t.profile.open([HOME]), (e) => e.unreachable === true);
        assert.deepEqual(t.tokens(), [PROBE_TOKEN], 'réseau coupé : le vrai jeton n’a pas été présenté');
        assert.equal(t.kaona.isSignedIn(), false);
        assert.equal(t.memory.size, 0, 'une question sans réponse ne retient rien');
        t.world.cut = () => false;
        assert.equal(await t.profile.open([HOME]), true, 'le réseau revenu : le profil s’ouvre');
        // Le serveur Jellyfin lui-même ne répond pas : rien n'est demandé.
        t.sent.length = 0;
        t.world.ids = {};
        assert.equal(await t.profile.open([HOME]), false);
        assert.equal(t.sent.length, 0);
    }

    // Coupé juste après la question : l'erreur se voit, le serveur n'est pas retenu, l'essai suivant réussit.
    {
        const t = setup({ cut: (n) => n === 2 });
        await assert.rejects(t.profile.open([HOME]), (e) => e.unreachable === true);
        assert.equal(t.kaona.isSignedIn(), false);
        assert.equal(t.memory.size, 0);
        assert.equal(await t.profile.open([HOME]), true);
    }

    // Une réponse inattendue à la question (le jeton inventé accepté, une panne) : rien d'autre ne part.
    for (const [status, body] of [[200, { token: 'x', user: { id: 'u' } }], [502, { error: 'Jellyfin ne répond pas, réessaie dans un instant' }], [429, { error: 'trop de demandes' }]]) {
        const sent = [];
        const kaona = createKaonaClient({ baseUrl: 'https://comptes.example.com', fetchImpl: async (url, init) => { sent.push(JSON.parse(init.body).token); return { ok: status < 400, status, json: async () => body }; } });
        const profile = createNasProfile({ getKaona: () => kaona, probe: async () => ({ Id: 'serveur-maison' }), device: null });
        await assert.rejects(profile.open([HOME]));
        assert.deepEqual(sent, [PROBE_TOKEN], `réponse ${status} : le jeton inventé seulement`);
        assert.equal(kaona.isSignedIn(), false, 'la question n’ouvre jamais de session');
    }

    // Le serveur des comptes a changé de Jellyfin : l'ancien est oublié, puis traité comme un autre serveur.
    {
        const t = setup();
        await t.profile.open([HOME]);
        t.world.nasId = 'serveur-neuf';
        assert.equal(await t.profile.open([HOME]), false);
        assert.equal(t.memory.size, 0, 'oublié');
        t.sent.length = 0;
        assert.equal(await t.profile.open([HOME]), false);
        assert.deepEqual(t.tokens(), [PROBE_TOKEN]);
    }

    // « Relier mon e-mail » : la question se pose avec la session ouverte sans y toucher, puis le compte est relié.
    {
        const t = setup();
        await t.profile.open([HOME]);
        t.memory.clear();
        t.sent.length = 0;
        assert.deepEqual(await t.profile.recognize(FRIEND), { answers: true, id: '' });
        assert.deepEqual(await t.profile.recognize({ url: 'https://eteint.example.com' }), { answers: false, id: '' });
        assert.deepEqual(await t.profile.recognize(HOME), { answers: true, id: 'Serveur-Maison' });
        assert.deepEqual(t.tokens(), [PROBE_TOKEN, PROBE_TOKEN]);
        assert.ok(t.sent.every((r) => !r.auth), 'la question part sans la session');
        assert.equal(t.kaona.me().handle, 'camille');
        await t.kaona.verify({ email: 'camille@example.org', code: '123456' });
        await t.profile.link(HOME, 'Serveur-Maison');
        assert.equal(t.sent.at(-1).body.token, HOME.token);
        assert.equal(t.sent.at(-1).auth, 'Bearer session-mail');
        assert.equal(t.kaona.jellyfin().localServerId, HOME.id);
        assert.equal(t.memory.get(NAS_KEY), 'serveur-maison');
    }

    // L'appli passe toujours par là, et demande avant de se servir du code reçu par e-mail.
    {
        const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
        assert.ok(!/\.(signInWithJellyfin|linkJellyfin)\(/.test(app), 'app.js ne présente aucun jeton lui-même (nas-profile.js)');
        const link = app.slice(app.indexOf('async function linkProfileEmail('));
        const at = (s) => { const i = link.indexOf(s); assert.ok(i > 0, s); return i; };
        assert.ok(at('nasProfile.recognize(srv)') < at('if (!id) throw') && at('if (!id) throw') < at('verifyByEmail(') && at('verifyByEmail(') < at('nasProfile.link(srv, id)'));
    }
}
