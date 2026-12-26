// Ce que lisent les autres appareils, demandé aux serveurs sans les user (sessions-watch.js). Horloge simulée,
// serveurs inventés. Importé par check.mjs ; l'appli entière : check-server-access.mjs.

import assert from 'node:assert/strict';
import { createSessionsWatch } from '../src/app/sessions-watch.js';

export async function sessionsWatchTests() {
    let t = 1_800_000_000_000;
    const asked = { calme: 0, lit: 0, refuse: 0, coupe: 0, lent: 0 };
    let answers = 0;
    const answer = {
        calme: async () => [],
        lit: async () => [{ item: 1 }],
        refuse: async () => { throw Object.assign(new Error('refus'), { status: 403 }); },
        coupe: async () => { throw new TypeError('fetch failed'); },
        lent: () => new Promise(() => {}),
    };
    const clients = new Map(Object.keys(answer).map((id) => [id, { id }]));
    const watch = createSessionsWatch({ ask: (c) => { asked[c.id] += 1; return answer[c.id](); }, onAnswer: () => { answers += 1; }, now: () => t });
    const settle = () => new Promise((r) => setImmediate(r));
    for (let s = 0; s < 3600; s += 4) {
        watch.tick(clients);
        await settle();
        t += 4000;
    }
    assert.equal(asked.lit, 900, 'un appareil lit : toutes les 4 secondes');
    assert.equal(asked.calme, 225, 'rien ne joue : une demande sur quatre');
    assert.ok(asked.refuse <= 10, `un serveur qui refuse : ${asked.refuse} demandes en une heure`);
    assert.ok(asked.coupe <= 12, `un serveur coupé : ${asked.coupe} demandes en une heure`);
    assert.equal(asked.lent, 1, 'un serveur qui ne répond pas n’en reçoit pas une deuxième');
    assert.equal(answers, asked.lit + asked.calme + asked.refuse + asked.coupe, 'chaque réponse est rendue tout de suite, sans attendre le serveur lent');
    const state = Object.fromEntries(watch.lists().map((l) => [l.client.id, l]));
    assert.deepEqual([state.lit.list.length, state.lit.failed, state.coupe.failed, state.calme.failed], [1, false, true, false]);

    // De retour devant l'appli : redemandé tout de suite, sauf à ceux qui échouent.
    const before = { ...asked };
    watch.soon();
    clients.delete('lent');
    await watch.tick(clients);
    assert.deepEqual([asked.calme - before.calme, asked.lit - before.lit, asked.refuse - before.refuse, asked.coupe - before.coupe], [1, 1, 0, 0]);
    // Il répond de nouveau : l'attente repart de zéro.
    answer.coupe = async () => [];
    t += 10 * 60000;
    await watch.tick(clients);
    t += 16000;
    const back = asked.coupe;
    watch.tick(clients);
    assert.equal(asked.coupe, back + 1);
    // `skip` : rien n'est demandé, et ce qu'il disait n'est plus montré.
    await settle();
    t += 60000;
    const n = asked.lit;
    watch.tick(clients, (id) => id === 'lit');
    assert.equal(asked.lit, n);
    assert.equal(watch.lists().find((l) => l.client.id === 'lit').list.length, 0);
    // Un serveur retiré pendant la demande : sa réponse n'est plus attendue.
    watch.tick([]);
    assert.equal(watch.lists().length, 0);
}
