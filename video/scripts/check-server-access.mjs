// Une session expirée (401), un accès refusé (403), une adresse qui renvoie ailleurs ne sont pas des pannes. Serveur inventé.
// Importé par check.mjs.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { accessLost, accessDenied, accessMoved, movedRow, noServerAnswers } from '../src/app/server-access.js';
import { createJellyfinClient, jellyfinError } from '../src/sources/jellyfin.js';

export async function serverAccessTests() {
    const refusal = async (status) => {
        const client = createJellyfinClient({ id: 'srv1', name: 'Essai', url: 'https://jf.example.com', token: 'tok', userId: 'u1', deviceId: 'd1', fetchImpl: async () => new Response('{}', { status }) });
        return client.getVideoLibraries().then(() => null, (e) => e);
    };
    const expired = await refusal(401);
    assert.deepEqual([accessLost(expired), accessDenied(expired)], [true, false], '401 : session expirée');
    const denied = await refusal(403);
    assert.deepEqual([accessLost(denied), accessDenied(denied)], [false, true], '403 : accès refusé, la session tient');
    assert.equal(accessDenied(new TypeError('fetch failed')), false);
    assert.equal(accessLost(jellyfinError(500)), false);
    assert.equal(accessLost(new TypeError('fetch failed')), false);
    // Un autre hôte répond à sa place : c'est son adresse qui est dite, quoi que dise cet hôte.
    const elsewhere = async (reply) => {
        const client = createJellyfinClient({ id: 'srv1', name: 'Essai', url: 'https://jf.example.com', token: 'tok', userId: 'u1', deviceId: 'd1', fetchImpl: async (u) => Object.defineProperty(reply(), 'url', { value: String(u).replace('jf.example.com', 'ailleurs.example.com') }) });
        return client.getVideoLibraries().then(() => null, (e) => e);
    };
    for (const reply of [() => new Response('{}', { status: 403 }), () => new Response('', { status: 404 }), () => new Response('<html></html>')]) {
        const e = await elsewhere(reply);
        assert.deepEqual([accessMoved(e), accessLost(e), accessDenied(e)], ['https://ailleurs.example.com', false, false]);
        assert.ok(e.message.includes('https://ailleurs.example.com'));
    }
    assert.equal(await elsewhere(() => new Response('{"Items":[]}')), null, 'sa réponse, quand il en donne une');
    assert.deepEqual([accessMoved(denied), accessMoved(new TypeError('fetch failed')), accessMoved(null)], ['', '', '']);
    // Connecté de nouveau à la bonne adresse : la même ligne, pour le même compte du même serveur seulement.
    const rows = [{ id: 'a', kind: 'jellyfin', user_id: 'u1' }, { id: 'b', kind: 'jellyfin', user_id: 'u2' }];
    assert.equal(movedRow(rows, new Map([['a', 'x'], ['b', 'x']]), { userId: 'u2' }), rows[1]);
    assert.equal(movedRow(rows, new Map([['a', 'x']]), { userId: 'u2' }), null);
    assert.equal(movedRow(rows, new Map([['a', 'x']]), {}), null);
    assert.equal(movedRow(rows, new Map([['a', 'x'], ['b', 'x']]), { userId: 'u2' }, { inPlayer: true }), null, 'dans Kaona Player, une ligne de plus');
    // Panne : personne ne répond, et pas seulement parce que les accès ont expiré.
    assert.equal(noServerAnswers({ servers: 1, answered: 0, lost: 0 }), true);
    assert.equal(noServerAnswers({ servers: 1, answered: 0, lost: 1 }), false);
    assert.equal(noServerAnswers({ servers: 2, answered: 0, lost: 1 }), true);
    assert.equal(noServerAnswers({ servers: 2, answered: 1, lost: 0 }), false);
    assert.equal(noServerAnswers({ servers: 2, answered: 0, lost: 1, denied: 1 }), false);
    assert.equal(noServerAnswers({ servers: 2, answered: 0, lost: 0, moved: 2 }), false);
    assert.equal(noServerAnswers({ servers: 2, answered: 0, lost: 0, moved: 1 }), true);

    // L'appli entière pendant une heure simulée, deux serveurs (server-refusal-hour.mjs).
    const hour = (mode) => {
        const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(new URL('./server-refusal-hour.mjs', import.meta.url)), mode], { encoding: 'utf8', timeout: 60000 });
        assert.equal(r.status, 0, r.stderr);
        return JSON.parse(r.stdout.trim().split('\n').pop());
    };
    const refused = hour('refus');
    assert.equal(refused.saidBefore, true, 'le refus est dit sur l’accueil');
    // Le serveur sain : la relecture de toutes les dix minutes, comme sans refus ; rien de plus.
    assert.equal(refused.sain.bibliotheques, 6);
    assert.equal(refused.sain.catalogue, 12);
    // Celui qui refuse : cette même relecture, et une demande légère de moins en moins souvent.
    const ownTries = refused.essais.filter((s) => s % 600 !== 0);
    assert.deepEqual(ownTries, [60, 180, 420, 900, 1500, 2100, 2700, 3300]);
    assert.equal(refused.autre.bibliotheques, 6 + ownTries.length);
    assert.equal(refused.autre.catalogue, 12, 'son catalogue : la relecture seulement');
    // Ce que lisent les autres appareils : toutes les 15 s au serveur sain (rien n'y joue), rien à celui qui refuse.
    assert.ok(refused.sain.seances <= 240 && refused.sain.seances >= 200, `${refused.sain.seances} demandes en une heure`);
    assert.equal(refused.autre.seances, 0);
    // Il accepte : tout est relu une fois, l'accueil montre ses films et ne parle plus de refus.
    assert.deepEqual([refused.retour.ditEncore, refused.retour.film], [false, true]);
    assert.deepEqual([refused.retour.sain.bibliotheques, refused.retour.sain.catalogue, refused.retour.autre.catalogue], [1, 2, 2]);
    // Refusé une autre fois : la première attente est de nouveau d'une minute.
    assert.equal(refused.encore[1] - refused.encore[0], 60);
    // Une adresse qui renvoie vers un autre hôte : dite sur l'accueil et dans Sources, jamais comme une panne ; ce
    // serveur est redemandé seul, à la même allure, et revient quand il répond lui-même.
    for (const mode of ['renvoi', 'renvois']) {
        const away = hour(mode);
        const said = { adresse: true, panne: false, refus: false };
        assert.deepEqual([away.accueil, away.sources], [said, said], mode);
        assert.deepEqual(away.essais.filter((s) => s % 600 !== 0), ownTries.concat(ownTries).sort((a, b) => a - b), mode);
        assert.deepEqual(away.retour, { adresse: false, panne: false, refus: false, film: true }, mode);
    }
    // Kaona Video seule : la carte mène à ses propres sources, où une connexion à la bonne adresse garde la ligne.
    for (const way of ['motdepasse', 'code']) {
        const alone = hour(way);
        assert.deepEqual([alone.ouvre, alone.bouton], ['#/sources', 'Sources'], way);
        assert.ok(alone.sources[0].includes('https://ailleurs.example.com') && !/Musique/.test(alone.sources[0] + alone.carte), alone.sources[0]);
        assert.deepEqual(alone.apres.map((s) => [s.id, s.url, s.token]), [['sain', 'https://sain.example.com', 'tok'], ['autre', 'https://ailleurs.example.com', 'nouveau']], way);
    }
    // Une panne (personne ne répond) : tout est réessayé, de cinq secondes à une minute.
    const down = hour('panne');
    assert.deepEqual(down.essais.slice(0, 6), [5, 15, 35, 75, 135, 195]);
    assert.equal(down.sain.bibliotheques, 62);
    assert.equal(down.autre.bibliotheques, 62);
    assert.deepEqual([down.sain.seances, down.autre.seances], [0, 0], 'personne ne répond : rien d’autre n’est demandé');
}
