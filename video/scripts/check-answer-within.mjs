// Un serveur qui se tait ne fait pas attendre sans fin (answer-within.js), et l'attente d'un code Quick Connect
// a une fin (waitQuickConnect). Serveur inventé, horloge simulée. Importé par check.mjs.

import assert from 'node:assert/strict';
import { answerWithin } from '../src/sources/answer-within.js';
import { createJellyfinClient, waitQuickConnect } from '../src/sources/jellyfin.js';

const reply = (status, body) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body || '') });

export async function answerWithinTests() {
    // Muet : abandonné, et la demande arrêtée ; la réponse à temps passe telle quelle, son signal intact.
    let signal = null;
    const mute = answerWithin((_, init) => { signal = init.signal; return new Promise(() => {}); }, 20);
    const keepAlive = setInterval(() => {}, 5);
    const started = Date.now();
    await assert.rejects(mute('https://films.example/Sessions'), (e) => e.noAnswer === true && /ne répond pas/.test(e.message));
    assert.ok(Date.now() - started < 2000);
    assert.equal(signal.aborted, true, 'la demande abandonnée est arrêtée');
    clearInterval(keepAlive);
    const quick = answerWithin(async (address, init) => ({ address, init }), 1000);
    const own = new AbortController().signal;
    assert.equal((await quick('a', { method: 'POST', signal: own })).init.signal, own, 'un signal donné reste le sien');
    assert.equal((await quick('a')).address, 'a');
    await assert.rejects(answerWithin(async () => { throw new TypeError('coupure'); }, 1000)('a'), TypeError);

    // Le client entier : une réponse lente à venir une fois commencée n'est pas coupée.
    const client = createJellyfinClient({ id: 's', name: 'S', url: 'https://films.example', token: 't', userId: 'u', fetchImpl: async () => reply(200, []) });
    assert.deepEqual(await client.getPlayingElsewhere(), []);

    // Quick Connect.
    const wait = (answers, extra = {}) => {
        let t = 0;
        const asked = [];
        const run = waitQuickConnect({
            url: 'https://films.example', secret: 'x', now: () => t, sleep: async (ms) => { t += ms; },
            fetchImpl: async (address) => {
                asked.push(new URL(address).pathname);
                const next = answers.length > 1 ? answers.shift() : answers[0];
                if (next instanceof Error) throw next;
                return next;
            },
            ...extra,
        });
        return { run, asked };
    };
    const access = reply(200, { AccessToken: 'jeton', User: { Id: 'u', Name: 'Ann' } });
    const no = reply(200, { Authenticated: false });
    const yes = reply(200, { Authenticated: true });
    let w = wait([no, new TypeError('coupure'), reply(502), no, yes, access]);
    assert.deepEqual(await w.run, { token: 'jeton', userId: 'u', username: 'Ann' }, 'une coupure passagère n’arrête pas l’attente');
    assert.equal(w.asked.length, 6);
    // Validé : seul l'échange est retenté.
    w = wait([yes, reply(429), access]);
    assert.equal((await w.run).token, 'jeton');
    assert.deepEqual(w.asked.map((p) => p.split('/').pop()), ['Connect', 'AuthenticateWithQuickConnect', 'AuthenticateWithQuickConnect']);
    // Personne ne valide : fini au bout de cinq minutes, avec une phrase.
    w = wait([no]);
    await assert.rejects(w.run, /à temps/);
    assert.equal(w.asked.length, 150);
    // Le serveur ne connaît plus ce code : inutile de continuer.
    w = wait([no, reply(404)]);
    await assert.rejects(w.run, /nouveau/);
    assert.equal(w.asked.length, 2);
    // Un nouveau code demandé : l'ancien n'est plus attendu.
    let stop = false;
    w = wait([no], { stopped: () => { const was = stop; stop = true; return was; } });
    assert.equal(await w.run, null);
    assert.equal(w.asked.length, 1);
}
