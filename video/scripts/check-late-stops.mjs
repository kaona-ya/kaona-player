// La position d'un film lu sans son serveur lui est envoyée quand il répond (late-stops.js). Serveurs inventés.
// Importé par check.mjs.

import assert from 'node:assert/strict';
import { createLateStops } from '../src/app/late-stops.js';
import { createJellyfinClient } from '../src/sources/jellyfin.js';

export async function lateStopsTests() {
    let t = Date.parse('2026-12-01T20:00:00Z');
    let kept = null;
    let told = 0;
    const late = createLateStops({ load: async () => kept, save: async (l) => { kept = l; }, onSent: () => { told += 1; }, now: () => t });
    const reports = [];
    const server = { up: true, played: {}, gone: new Set() };
    const client = {
        getItemDetails: async (id) => {
            if (!server.up) throw new TypeError('coupure');
            if (server.gone.has(id)) throw Object.assign(new Error('absent'), { status: 404 });
            return { lastPlayedAt: server.played[id] || '' };
        },
        reportStop: async (id, source, pos) => { reports.push([id, source, pos]); return server.up; },
    };
    const clients = new Map([['s', client]]);

    assert.equal(await late.add({ serverId: 's', rawId: 'a', positionSec: 4 }), false, 'à peine ouvert');
    assert.equal(await late.add({ serverId: '', rawId: 'a', positionSec: 400 }), false, 'une vidéo de l’appareil n’a pas de serveur');
    // Deux arrêts du même film en même temps que celui d'un autre : le dernier de chacun.
    await Promise.all([
        late.add({ serverId: 's', rawId: 'a', mediaSourceId: 'm', positionSec: 100 }),
        late.add({ serverId: 's', rawId: 'b', positionSec: 900.4 }),
        late.add({ serverId: 's', rawId: 'a', mediaSourceId: 'm', positionSec: 1200 }),
        late.add({ serverId: 'ancien', rawId: 'z', positionSec: 50 }),
    ]);
    assert.deepEqual(kept.map((e) => [e.rawId, e.positionSec]), [['b', 900], ['a', 1200], ['z', 50]]);

    // Le serveur ne répond pas : tout est gardé, et il n'est pas redemandé pour chaque film.
    server.up = false;
    assert.equal(await late.send(clients), 0);
    assert.equal(kept.length, 3);
    // Il répond. « b » a été repris ailleurs depuis : sa position d'ici n'écrase rien.
    server.up = true;
    server.played = { a: '2026-11-30T20:00:00Z', b: '2026-12-01T22:00:00Z' };
    t += 86400000;
    assert.equal(await late.send(clients), 1);
    assert.deepEqual(reports, [['a', 'm', 1200]]);
    assert.deepEqual(kept.map((e) => e.rawId), ['z'], 'un serveur absent garde la sienne');
    assert.equal(told, 1);
    // Le serveur refuse un film, à sa fiche ou à l'arrêt : les autres partent, le sien repasse ensuite.
    const answers = { f1: 'arrêt', f2: 500, f3: '' };
    const asked = [];
    const choosy = new Map([['s', {
        getItemDetails: async (id) => {
            asked.push(id);
            if (Number(answers[id])) throw Object.assign(new Error('refus'), { status: answers[id] });
            return { lastPlayedAt: '' };
        },
        reportStop: async (id) => answers[id] !== 'arrêt',
    }]]);
    for (const rawId of ['f1', 'f2', 'f3']) await late.add({ serverId: 's', rawId, positionSec: 60 });
    assert.equal(await late.send(choosy), 1);
    assert.deepEqual(kept.map((e) => e.rawId), ['z', 'f1', 'f2']);
    await late.add({ serverId: 's', rawId: 'f3', positionSec: 90 });
    answers.f1 = '';
    answers.f2 = 401;
    asked.length = 0;
    assert.equal(await late.send(choosy), 1);
    assert.deepEqual(asked, ['f1', 'f2'], 'accès perdu : le serveur n’est pas redemandé pour les suivants');
    for (const rawId of ['f2', 'f3']) await late.forget({ serverId: 's', rawId });

    // Un film retiré du serveur, une position trop vieille : oubliés.
    await late.add({ serverId: 's', rawId: 'c', positionSec: 60 });
    server.gone.add('c');
    await late.send(clients);
    assert.deepEqual(kept.map((e) => e.rawId), ['z']);
    await late.add({ serverId: 's', rawId: 'd', positionSec: 60 });
    await late.forget({ serverId: 's', rawId: 'd' });
    assert.deepEqual(kept.map((e) => e.rawId), ['z']);
    t += 90 * 86400000;
    await late.add({ serverId: 's', rawId: 'e', positionSec: 60 });
    assert.deepEqual(kept.map((e) => e.rawId), ['e']);

    // Le client dit si le serveur a reçu l'arrêt.
    const jf = (fetchImpl) => createJellyfinClient({ id: 's', name: 'S', url: 'https://films.example', token: 't', userId: 'u', fetchImpl });
    assert.equal(await jf(async () => ({ ok: true, status: 204 })).reportStop('a', 'm', 10), true);
    assert.equal(await jf(async () => ({ ok: false, status: 503 })).reportStop('a', 'm', 10), false);
    assert.equal(await jf(async () => { throw new TypeError('coupure'); }).reportStop('a', 'm', 10), false);
}
