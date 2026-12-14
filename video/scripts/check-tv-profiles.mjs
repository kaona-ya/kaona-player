// Les télés de chaque profil (8 déc. 2026, /v1/me/tv de kaona-api) : tv-profiles-core.js contre un faux
// kaona-api qui suit le contrat de kaona-api tv.js (POST ajoute, PUT partiel avec ifUpdatedAt → 409, DELETE,
// huit au plus, chaque compte les siennes). Vérifie : aucune écriture sans geste, les réglages tv:* de
// l'appareil jamais touchés, les deux 409, un POST sans réponse relu avant tout nouvel essai, deux comptes
// séparés. Lancé par scripts/check.mjs.

import assert from 'node:assert/strict';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createTvProfiles, changedFields, deviceTvDraft, deviceTvListed, newTvFields } from '../src/app/tv-profiles-core.js';

// Le faux kaona-api : les télés par compte (le jeton dit le compte).
function fakeApi() {
    const byUser = new Map([['tok-lucas', []], ['tok-camille', []]]);
    let clock = 1000;
    let seq = 0;
    const calls = [];
    let dropNextPost = false;
    const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
    const fetchImpl = async (url, init = {}) => {
        const method = init.method || 'GET';
        const path = new URL(url).pathname;
        const token = String((init.headers || {}).Authorization || '').replace(/^Bearer /, '');
        const body = init.body ? JSON.parse(init.body) : null;
        calls.push({ method, path, token, body });
        const tvs = byUser.get(token);
        if (!tvs) return json(401, { error: 'session inconnue' });
        if (path === '/v1/me/tv' && method === 'GET') return json(200, { tvs: tvs.map((t) => ({ ...t })), max: 8, kinds: ['lg-webos', 'autre'], nasRemote: false });
        if (path === '/v1/me/tv' && method === 'POST') {
            if (tvs.length >= 8) return json(409, { error: 'déjà 8 télés sur ce compte' });
            const t = { id: 'tv_' + ++seq, name: body.name, kind: body.kind || 'autre', brand: '', model: '', place: '', ip: body.ip || '', mac: '', boxInput: body.boxInput || '', notes: '', createdAt: ++clock, updatedAt: clock };
            tvs.push(t);
            if (dropNextPost) { dropNextPost = false; throw new TypeError('network down'); }
            return json(200, { tv: { ...t } });
        }
        const m = /^\/v1\/me\/tv\/([^/]+)$/.exec(path);
        if (m) {
            const t = tvs.find((x) => x.id === decodeURIComponent(m[1]));
            if (!t) return json(404, { error: 'télé inconnue sur ce compte' });
            if (method === 'DELETE') { tvs.splice(tvs.indexOf(t), 1); return json(200, { ok: true }); }
            if (method === 'PUT') {
                if (body.ifUpdatedAt !== undefined && Number(body.ifUpdatedAt) !== t.updatedAt) return json(409, { error: 'changée depuis un autre appareil' });
                for (const [k, v] of Object.entries(body)) if (k !== 'ifUpdatedAt') t[k] = v;
                t.updatedAt = ++clock;
                return json(200, { tv: { ...t } });
            }
        }
        return json(404, { error: 'route inconnue' });
    };
    return { fetchImpl, calls, byUser, dropPost: () => { dropNextPost = true; } };
}

// Une base de réglages d'appareil, avec la télé LG que l'ordinateur pilote déjà.
function deviceDb(token, userId) {
    const store = new Map([
        ['kaona:session', { token, user: { id: userId, handle: userId } }],
        ['tv:lgIp', '192.0.2.10'],
        ['tv:lgKey', 'cle-d-appairage-secrete'],
        ['tv:lgInput', 'HDMI_1'],
        ['tv:lgVeille', true],
        ['tv:ssStyle', 'slides'],
    ]);
    const writes = [];
    return {
        store,
        writes,
        settings: {
            get: async (k, d = null) => (store.has(k) ? store.get(k) : d),
            set: async (k, v) => { writes.push(k); store.set(k, v); },
        },
    };
}

const api = fakeApi();
const lucasDb = deviceDb('tok-lucas', 'u_lucas');
const lucasTvBefore = JSON.stringify([...lucasDb.store].filter(([k]) => k.startsWith('tv:')));
const lucas = createKaonaClient({ db: lucasDb, baseUrl: 'https://api.test', fetchImpl: api.fetchImpl });
await lucas.load();
const tvs = createTvProfiles({ kaona: lucas });

// 1. Lire n'écrit rien, ni sur le compte ni sur l'appareil.
let st = await tvs.load();
assert.deepEqual(st.tvs, []);
assert.ok(api.calls.every((c) => c.method === 'GET'), 'load() ne fait que lire');
assert.deepEqual(lucasDb.writes, [], 'aucun réglage de l’appareil écrit');

// 2. La télé de l'appareil préremplit un formulaire ; rien ne part avant « Ajouter ».
const draft = deviceTvDraft({ ip: await lucasDb.settings.get('tv:lgIp'), boxInput: await lucasDb.settings.get('tv:lgInput') });
assert.deepEqual(draft, { name: 'Télé du salon', kind: 'lg-webos', ip: '192.0.2.10', boxInput: 'HDMI_1' });
assert.ok(!('key' in draft) && !JSON.stringify(draft).includes('cle-d-appairage'), 'la clé d’appairage ne quitte pas l’appareil');
assert.equal(deviceTvListed(st.tvs, draft), false);
assert.equal(deviceTvDraft({ ip: '' }), null);
assert.ok(api.calls.every((c) => c.method === 'GET'), 'préremplir n’envoie rien');

// 3. Ajouter (un geste), puis la télé de l'appareil est reconnue sur le compte.
const added = await tvs.add(draft);
assert.equal(added.tv.name, 'Télé du salon');
assert.equal(api.calls.filter((c) => c.method === 'POST').length, 1);
assert.equal(deviceTvListed(tvs.state().tvs, draft), true, 'plus proposée une seconde fois');

// 4. Enregistrer n'envoie que les champs changés, avec ifUpdatedAt.
const tv = tvs.state().tvs[0];
assert.deepEqual(changedFields(tv, { ...tv, place: ' Salon ', boxInput: 'hdmi_1' }), { place: 'Salon' }, 'HDMI_1 en minuscules n’est pas un changement');
const unchanged = await tvs.save(tv, { ...tv });
assert.equal(unchanged.unchanged, true);
assert.equal(api.calls.filter((c) => c.method === 'PUT').length, 0, 'rien de changé : rien d’envoyé');
const saved = await tvs.save(tv, { ...tv, place: 'Salon' });
const put = api.calls.filter((c) => c.method === 'PUT').at(-1);
assert.deepEqual(put.body, { place: 'Salon', ifUpdatedAt: tv.updatedAt }, 'PUT partiel avec ifUpdatedAt');
assert.equal(saved.tv.place, 'Salon');

// 5. Changée ailleurs entre-temps (un autre appareil) : 409, relue, le formulaire garde ce qui a été tapé.
const stale = tvs.state().tvs[0];
api.byUser.get('tok-lucas')[0].notes = 'réglée depuis le téléphone';
api.byUser.get('tok-lucas')[0].updatedAt += 50;
const putsBefore = api.calls.filter((c) => c.method === 'PUT').length;
const conflict = await tvs.save(stale, { ...stale, model: 'OLED C3' });
assert.equal(conflict.conflict, true);
assert.equal(conflict.server.notes, 'réglée depuis le téléphone', 'la version du compte');
assert.deepEqual(conflict.fields, ['model', 'notes']);
assert.equal(api.calls.filter((c) => c.method === 'PUT').length, putsBefore + 1, 'jamais réessayé seul');
assert.equal(api.byUser.get('tok-lucas')[0].model, '', 'rien d’écrasé sur le compte');
assert.ok(api.calls.filter((c) => c.method === 'PUT').every((c) => 'ifUpdatedAt' in c.body), 'jamais de PUT sans ifUpdatedAt');
// Enregistré de nouveau sur la version relue : seul le modèle part (les notes de l'autre appareil restent).
const again = await tvs.save(conflict.server, { ...stale, model: 'OLED C3', notes: conflict.server.notes });
assert.equal(again.tv.model, 'OLED C3');
assert.equal(again.tv.notes, 'réglée depuis le téléphone');
assert.deepEqual(api.calls.filter((c) => c.method === 'PUT').at(-1).body, { model: 'OLED C3', ifUpdatedAt: conflict.server.updatedAt });

// 6. Un POST sans réponse : la liste est relue (la télé existe peut-être), rien n'est renvoyé seul.
api.dropPost();
const lost = await tvs.add({ name: 'Chambre', kind: 'roku' });
assert.equal(lost.uncertain, true);
assert.equal(tvs.state().tvs.length, 2, 'relue : la télé créée malgré tout est là');
assert.equal(api.calls.filter((c) => c.method === 'POST').length, 2, 'un seul POST');

// 7. La limite de huit : 409 sur POST, ce n'est pas un conflit.
for (let i = tvs.state().tvs.length; i < 8; i++) await tvs.add({ name: 'Télé ' + i });
const full = await tvs.add({ name: 'Neuvième' });
assert.equal(full.limit, true);
assert.equal(tvs.state().tvs.length, 8);
assert.equal(newTvFields({ name: 'X', kind: 'inconnu' }).kind, 'autre');

// 8. Supprimer (un geste) ; supprimée ailleurs : 404 sans erreur.
await tvs.remove(tvs.state().tvs.at(-1));
assert.equal(tvs.state().tvs.length, 7);
const ghost = { ...tvs.state().tvs.at(-1) };
api.byUser.get('tok-lucas').pop();
await tvs.remove(ghost);
assert.equal(tvs.state().tvs.length, 6);
const gone = await tvs.save(ghost, { ...ghost, name: 'Fantôme' });
assert.equal(gone.gone, true, 'enregistrer une télé supprimée ailleurs : signalé, pas recréée');

// 9. Un autre profil (Camille) : ses télés seules ; celles de Lucas ne bougent pas.
const camilleDb = deviceDb('tok-camille', 'u_camille');
const camille = createKaonaClient({ db: camilleDb, baseUrl: 'https://api.test', fetchImpl: api.fetchImpl });
await camille.load();
const camilleTvs = createTvProfiles({ kaona: camille });
assert.deepEqual((await camilleTvs.load()).tvs, [], 'Camille ne voit pas les télés de Lucas');
await camilleTvs.add({ name: 'Box du chalet', kind: 'google-tv' });
assert.equal(api.byUser.get('tok-lucas').length, 6, 'les télés de Lucas ne changent pas');
assert.deepEqual(api.byUser.get('tok-camille').map((t) => t.name), ['Box du chalet']);
assert.equal((await tvs.load()).tvs.some((t) => t.name === 'Box du chalet'), false);

// 10. Une réponse arrivée après un changement de profil est jetée.
let user = 'u_lucas';
const slow = createTvProfiles({
    kaona: {
        me: () => ({ id: user }),
        myTvs: async () => { user = 'u_camille'; return { tvs: [{ id: 'tv_x', name: 'De Lucas' }], max: 8 }; },
    },
});
const late = await slow.load();
assert.equal(late.switched, true);
assert.deepEqual(slow.state().tvs, [], 'rien gardé pour le nouveau profil');

// 11. Un kaona-api sans la route : la section se tait (404), sans erreur.
const old = createTvProfiles({ kaona: { me: () => ({ id: 'u' }), myTvs: async () => { throw Object.assign(new Error('route inconnue'), { status: 404 }); } } });
assert.equal((await old.load()).unsupported, true);

// Les réglages tv:* des deux appareils : identiques du début à la fin, jamais écrits.
assert.equal(JSON.stringify([...lucasDb.store].filter(([k]) => k.startsWith('tv:'))), lucasTvBefore);
assert.ok(!lucasDb.writes.some((k) => k.startsWith('tv:')) && !camilleDb.writes.some((k) => k.startsWith('tv:')), 'aucun tv:* écrit');

console.log('check-tv-profiles : ok');
