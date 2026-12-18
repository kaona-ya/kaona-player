// Les conditions d'utilisation avant le premier message : montrées par l'appli même quand le serveur ne les impose
// pas, d'après `terms.accepted` de GET /v1/auth/me ;
// refusées, rien ne part ; acceptées, POST /v1/me/terms puis le message, et plus de lecture ensuite ; un kaona-api
// sans `terms` (plus ancien) : le message part. Lancé par scripts/check.mjs.

import assert from 'node:assert/strict';
import { createKaonaClient, setVideoTermsHook } from '../src/kaona-client/index.js';

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

function fakeApi({ terms = { version: 1, accepted: false, url: 'https://www.example.com/kaona-player/terms' } } = {}) {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
        const path = url.replace('https://api.test', '');
        calls.push(`${init.method || 'GET'} ${path}`);
        if (path === '/v1/auth/me') return json(200, { user: { id: 'u1' }, ...(terms ? { terms } : {}) });
        if (path === '/v1/me/terms') { if (terms) terms.accepted = true; return json(200, { version: 1, accepted: true }); }
        // Un serveur qui n'impose pas les conditions accepte le message, conditions ou pas.
        if (path.startsWith('/v1/messages/')) return json(200, { message: { id: 7 } });
        if (path === '/v1/duo') return json(200, { duo: { id: 1 } });
        return json(404, { error: 'introuvable' });
    };
    return { calls, fetchImpl };
}
const db = { settings: { get: async () => null, set: async () => {} } };

// Pas encore acceptées : la fenêtre avant le premier message, puis plus jamais.
{
    const { calls, fetchImpl } = fakeApi();
    const kc = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kc.setRawSession({ token: 'tok', user: { id: 'u1', handle: 'ana' } });
    const shown = [];
    setVideoTermsHook(async (t) => { shown.push(t); return true; });
    const r = await kc.sendMessage('@bob', { text: 'Regarde ce film' });
    assert.equal(r.message.id, 7);
    assert.equal(shown.length, 1);
    assert.equal(shown[0].version, 1);
    assert.equal(shown[0].url, 'https://www.example.com/kaona-player/terms');
    assert.deepEqual(calls, ['GET /v1/auth/me', 'POST /v1/me/terms', 'POST /v1/messages/bob']);
    calls.length = 0;
    await kc.sendMessage('bob', { text: 'encore' });
    assert.equal(shown.length, 1, 'une fois acceptées, plus de fenêtre');
    assert.deepEqual(calls, ['POST /v1/messages/bob'], 'ni relecture de /v1/auth/me');
    // L'invitation « Soirée film à deux » passe par les mêmes conditions (déjà acceptées : rien de plus).
    calls.length = 0;
    await kc.duoStart('bob', { film: { tmdbId: 1 } });
    assert.deepEqual(calls, ['POST /v1/duo']);
    // Un autre compte sur le même appareil : relu.
    await kc.setRawSession({ token: 'tok2', user: { id: 'u2', handle: 'zoe' } });
    calls.length = 0;
    await kc.sendMessage('bob', { text: 'salut' });
    assert.equal(calls[0], 'GET /v1/auth/me');
}

// Une invitation à deux avant tout message : la fenêtre aussi.
{
    const { calls, fetchImpl } = fakeApi();
    const kc = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kc.setRawSession({ token: 'tok', user: { id: 'u1', handle: 'ana' } });
    let shown = 0;
    setVideoTermsHook(async () => { shown++; return true; });
    await kc.duoStart('bob', { film: { tmdbId: 1 } });
    assert.equal(shown, 1);
    assert.deepEqual(calls, ['GET /v1/auth/me', 'POST /v1/me/terms', 'POST /v1/duo']);
}

// Refusées : rien ne part.
{
    const { calls, fetchImpl } = fakeApi();
    const kc = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kc.setRawSession({ token: 'tok', user: { id: 'u1', handle: 'ana' } });
    setVideoTermsHook(async () => false);
    await assert.rejects(kc.sendMessage('bob', { text: 'a' }), (e) => e.code === 'terms_declined');
    assert.ok(!calls.some((c) => c.startsWith('POST')), 'ni conditions ni message envoyés');
}

// Déjà acceptées (ailleurs), ou un kaona-api sans `terms` : pas de fenêtre, le message part.
for (const terms of [{ version: 1, accepted: true }, null]) {
    const { calls, fetchImpl } = fakeApi({ terms });
    const kc = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
    await kc.setRawSession({ token: 'tok', user: { id: 'u1', handle: 'ana' } });
    let shown = 0;
    setVideoTermsHook(async () => { shown++; return true; });
    await kc.sendMessage('bob', { text: 'a' });
    assert.equal(shown, 0);
    assert.deepEqual(calls, ['GET /v1/auth/me', 'POST /v1/messages/bob']);
}

setVideoTermsHook(null);
console.log('conditions avant le premier message (Vidéo) : ok');
