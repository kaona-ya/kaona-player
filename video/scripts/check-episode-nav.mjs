// L'épisode précédent et le suivant (src/app/episode-nav.js, sources/jellyfin.js, app.js). Séries inventées, sans réseau.
// Importé par check.mjs.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createLeftAt, episodeCode, episodeName, findNeighbours, hasNeighbours, isOnServer, isSpecial, missingBetween, resumePoint, stepFromKey } from '../src/app/episode-nav.js';
import { pickTracksForProfile } from '../src/app/profile.js';
import { createJellyfinClient } from '../src/sources/jellyfin.js';

const ep = (s, n, more = {}) => ({ id: `srv:s${s}e${n}`, rawId: `s${s}e${n}`, serverId: 'srv', seriesId: 'serie', seasonId: `saison${s}`, seasonNumber: s, episodeNumber: n, title: `Partie ${n}`, special: s === 0, ...more });
const serie = {
    saison0: [ep(0, 1), ep(0, 2)],
    // Dans le désordre, et un spécial que le serveur range parmi les épisodes de la saison.
    saison1: [ep(1, 2), ep(1, 1), ep(0, 1), ep(1, 3)],
    saison2: [],
    // Le 2 est une fiche sans fichier ; le 4 existe en deux versions ; un même fichier tient le 5 et le 6.
    saison3: [ep(3, 1), ep(3, 2, { missing: true }), ep(3, 3), ep(3, 4), ep(3, 4, { rawId: 's3e4-vo' }), ep(3, 5, { episodeNumberEnd: 6 }), ep(3, 7)],
};
const asked = [];
const client = {
    getEpisodes: async (series, season) => { asked.push(season); return season ? serie[season] || [] : Object.values(serie).flat(); },
    getSeasons: async () => [{ id: 'saison3', seasonNumber: 3 }, { id: 'saison0', seasonNumber: 0, special: true }, { id: 'saison1', seasonNumber: 1 }, { id: 'saison2', seasonNumber: 2 }],
};
const around = async (e, c = client) => {
    const r = await findNeighbours(e, c);
    return [r.prev?.rawId ?? null, r.next?.rawId ?? null, r.missing];
};

export async function episodeNavTests() {
    assert.deepEqual(await around(ep(1, 2)), ['s1e1', 's1e3', 0]);
    assert.deepEqual(asked, ['saison1'], 'au milieu d’une saison, rien d’autre n’est demandé');
    assert.deepEqual(await around(ep(1, 1)), [null, 's1e2', 0], 'le premier de la série : pas les spéciaux avant lui');
    assert.deepEqual(await around(ep(1, 3)), ['s1e2', 's3e1', 0], 'd’une saison à l’autre, la saison vide passée');
    assert.deepEqual(await around(ep(3, 1)), ['s1e3', 's3e3', 1], 'l’épisode sans fichier est sauté et compté');
    assert.deepEqual(await around(ep(3, 3)), ['s3e1', 's3e4', 0]);
    assert.deepEqual(await around(ep(3, 4)), ['s3e3', 's3e5', 0], 'l’autre version du même épisode n’est pas le suivant');
    assert.deepEqual(await around(ep(3, 5)), ['s3e4-vo', 's3e7', 0], 'un fichier qui tient deux épisodes : rien ne manque');
    assert.deepEqual(await around(ep(3, 7)), ['s3e5', null, 0], 'le dernier');
    assert.deepEqual(await around(ep(0, 1)), [null, 's0e2', 0]);
    assert.deepEqual(await around(ep(0, 2)), ['s0e1', null, 0], 'les spéciaux restent entre eux');
    // Sans saison connue : toute la série d'un coup.
    assert.deepEqual(await around({ ...ep(1, 3), seasonId: null }), ['s1e2', 's3e1', 0]);
    // Un film, un épisode que le serveur ne montre plus, la saison d'à côté qui ne répond pas.
    assert.deepEqual(await around({ rawId: 'film', title: 'Un film' }), [null, null, 0]);
    assert.deepEqual(await around(ep(1, 9)), [null, null, 0]);
    const half = { ...client, getEpisodes: async (series, season) => { if (season !== 'saison1') throw new Error('coupure'); return serie.saison1; } };
    assert.deepEqual(await around(ep(1, 3), half), ['s1e2', null, 0]);
    // La saison d'à côté ne répond pas : pas de suivant pris dans celle d'après.
    const hole = { ...client, getEpisodes: async (series, season) => { if (season === 'saison2') throw new Error('coupure'); return serie[season]; } };
    assert.deepEqual(await around(ep(1, 3), hole), ['s1e2', null, 0]);
    // Au bord d'une saison, les fiches sans fichier sont sautées et comptées, des deux côtés ; pas les numéros, qui ne
    // repartent pas toujours à 1. Deux fiches du même épisode ne comptent qu'une fois.
    const edge = {
        saison1: [ep(1, 3), ep(1, 4, { missing: true }), ep(1, 4, { rawId: 's1e4-bis', missing: true })],
        saison2: [ep(2, 1, { missing: true }), ep(2, 2)],
        saison3: [ep(3, 14)],
    };
    const edges = { getEpisodes: async (series, season) => (season ? edge[season] : Object.values(edge).flat()), getSeasons: async () => [1, 2, 3].map((n) => ({ id: `saison${n}`, seasonNumber: n })) };
    assert.deepEqual(await around(ep(1, 3), edges), [null, 's2e2', 2]);
    assert.deepEqual(await around({ ...ep(1, 3), seasonId: null }, edges), [null, 's2e2', 2]);
    assert.deepEqual(await around(ep(2, 2), edges), ['s1e3', 's3e14', 0]);
    await assert.rejects(findNeighbours(ep(1, 3), { ...client, getEpisodes: async () => { throw new Error('coupure'); } }), /coupure/);

    assert.equal(episodeCode(ep(2, 5)), 'S02E05');
    assert.equal(episodeCode(ep(0, 3)), 'S00E03');
    assert.equal(episodeCode({ title: 'x' }), '');
    assert.equal(episodeName(ep(1, 2)), 'S01E02 · Partie 2');
    assert.equal(episodeName(null), '');
    assert.equal(missingBetween(ep(1, 1), ep(1, 4)), 2);
    assert.equal(missingBetween(ep(1, 1), ep(2, 4)), 0, 'd’une saison à l’autre, on ne sait pas');
    assert.equal(isSpecial(ep(0, 1)), true);
    assert.equal(isOnServer(ep(1, 1, { missing: true })), false);

    assert.equal(resumePoint(700, 2400), 700);
    assert.equal(resumePoint(3, 2400), 0, 'à peine commencé');
    assert.equal(resumePoint(2350, 2400), 0, 'presque fini');
    assert.equal(resumePoint(null, null), 0);
    assert.equal(resumePoint(1365, 1440), 1365, 'un générique de 90 s : la position seule ne suffit pas à le voir');
    assert.equal(resumePoint(1365, 1440, true), 0, 'quitté pendant sa carte de fin : depuis le début');

    // Une touche média (player/shell.js) : une série la garde pour elle, même au bout ou avant la réponse du serveur ; un
    // film la laisse, elle y avance ou recule de 10 s.
    const did = [];
    const key = (s, side) => stepFromKey(s, side, { play: (x) => did.push(x), say: (x) => did.push(x) });
    const episode = { ...ep(1, 2), neighbours: 'known', prevEpisode: ep(1, 1), nextEpisode: null };
    assert.equal(hasNeighbours(episode), true);
    assert.equal(key(episode, 'prev'), true);
    assert.equal(key(episode, 'next'), true);
    assert.equal(key({ ...episode, prevEpisode: null }, 'prev'), true);
    assert.equal(key({ ...episode, neighbours: 'wait' }, 'next'), true);
    assert.deepEqual(did, ['prev', 'C’est le dernier épisode', 'C’est le premier épisode']);
    assert.equal(key({ rawId: 'f', itemType: 'Movie' }, 'next'), false);
    assert.equal(key(null, 'next'), false);
    assert.equal(did.length, 3);

    // Quitté à 302 s pour le suivant, revu depuis sa fiche jusqu'à 622 s et fermé : « Précédent » repart de 622, la position
    // du serveur. Le lecteur resté ouvert : la seconde exacte, même quand le serveur l'a oubliée.
    const left = createLeftAt();
    const one = { id: 'srv:s1e1', positionSec: 0, durationSec: 2400 };
    const start = (e, at) => { const seen = left.seen(e); left.started(e.id); return at ?? resumePoint(seen.positionSec, seen.durationSec); };
    left.leave(one.id, { positionSec: 302, durationSec: 2400 });
    start({ id: 'srv:s1e2' }, 0);
    assert.equal(start(one), 302);
    left.leave(one.id, { positionSec: 302, durationSec: 2400 });
    start({ id: 'srv:s1e2' }, 0);
    left.closed();
    start(one, 302);
    left.closed();
    start({ id: 'srv:s1e2' }, 0);
    assert.equal(start({ ...one, positionSec: 622 }), 622);
    // Sans fermer entre-temps : l'épisode qui repart ne garde rien de l'ancien départ.
    left.leave(one.id, { positionSec: 302 });
    left.started(one.id);
    assert.equal(left.seen({ ...one, positionSec: 622 }).positionSec, 622);

    // L'épisode a avancé sur un autre appareil entre-temps : la position la plus récente. Le serveur se compare à lui-même
    // (ce qu'il en disait juste après le départ, puis maintenant) : son horloge peut avancer ou retarder.
    const T0 = Date.parse('2026-01-10T20:00:00Z');
    const said = (positionSec, at, more = {}) => ({ id: 'srv:s1e1', positionSec, durationSec: 2400, lastPlayedAt: at == null ? '' : new Date(T0 + at * 1000).toISOString(), ...more });
    const back = ({ at = 302, ended = false, listed = null, now }) => {
        const l = createLeftAt();
        l.leave('srv:s1e1', { positionSec: at, durationSec: 2400, ended, at: T0 });
        for (const e of [].concat(listed || [])) l.listed(e);
        const seen = l.seen(now);
        return resumePoint(seen.positionSec, seen.durationSec, seen.ended);
    };
    assert.equal(back({ listed: said(302, -300), now: said(900, 60) }), 900, 'joué ailleurs jusqu’à 900 s');
    assert.equal(back({ listed: said(302, -4000), now: said(900, -3000) }), 900, 'même quand l’horloge du serveur retarde d’une heure');
    assert.equal(back({ listed: said(302, -300), now: said(900, -300) }), 900, 'déjà ouvert ailleurs, il y a continué');
    assert.equal(back({ listed: said(302, -300), now: said(40, 60) }), 40, 'repris ailleurs depuis le début');
    assert.equal(back({ listed: said(302, -300), now: said(0, 60, { watched: true }) }), 0, 'fini ailleurs');
    assert.equal(back({ ended: true, at: 2300, listed: said(0, -300), now: said(900, 60) }), 900, 'quitté pendant sa carte de fin, revu ailleurs');
    // Personne d'autre : la seconde exacte d'ici, même si le serveur l'a oubliée, ou si son horloge avance.
    assert.equal(back({ at: 100, listed: said(0, -300), now: said(0, -300) }), 100);
    assert.equal(back({ at: 100, listed: said(0, 3600), now: said(0, 3600) }), 100);
    assert.equal(back({ listed: said(301.4, -300), now: said(302.1, -300) }), 302);
    // Notre propre arrêt, noté par le serveur après la première liste : rien de neuf.
    assert.equal(back({ at: 100, listed: said(98, -300), now: said(0, 2) }), 100);
    assert.equal(back({ listed: said(295, -300), now: said(302, 2) }), 302);
    // Seule la première liste après le départ compte : la suivante contient déjà ce que l'autre appareil a fait.
    assert.equal(back({ listed: [said(302, -300), said(900, 600)], now: said(900, 600) }), 900);
    // Pas de liste (serveur absent au départ) : il faut une date bien après le départ.
    assert.equal(back({ now: said(900, 600) }), 900);
    assert.equal(back({ now: said(0, 2) }), 302);
    assert.equal(back({ now: said(0, null) }), 302);
    // Reparti ici : l'ancien départ et sa liste sont oubliés.
    const again = createLeftAt();
    again.leave('srv:s1e1', { positionSec: 302 });
    again.listed(said(302, -300));
    again.started('srv:s1e1');
    assert.equal(again.seen(said(12, 0)).positionSec, 12);

    // Ce que le client Jellyfin en dit : spécial, fiche sans fichier, fichier qui tient deux épisodes.
    const items = [
        { Id: 'a', Type: 'Episode', Name: 'A', SeriesId: 'serie', SeasonId: 'x', ParentIndexNumber: 0, IndexNumber: 3 },
        { Id: 'b', Type: 'Episode', Name: 'B', SeriesId: 'serie', SeasonId: 'x', ParentIndexNumber: 1, IndexNumber: 4, IndexNumberEnd: 5, LocationType: 'FileSystem' },
        { Id: 'c', Type: 'Episode', Name: 'C', SeriesId: 'serie', SeasonId: 'x', ParentIndexNumber: 1, IndexNumber: 6, LocationType: 'Virtual' },
    ];
    const jf = createJellyfinClient(
        { id: 'srv', url: 'https://jellyfin.example.com', userId: 'u', token: 't', fetchImpl: async () => new Response(JSON.stringify({ Items: items }), { status: 200, headers: { 'content-type': 'application/json' } }) }
    );
    const [a, b, c] = await jf.getEpisodes('serie', 'x');
    assert.equal(isSpecial(a), true);
    assert.equal(episodeCode(a), 'S00E03');
    assert.equal(b.episodeNumberEnd, 5);
    assert.equal(isOnServer(b), true);
    assert.equal(isOnServer(c), false);

    // Les pistes suivent d'un épisode à l'autre par leur langue ; des sous-titres choisis dans la langue entendue aussi.
    const audio = [{ lang: 'jpn', mpvAid: 1, isDefault: true }, { lang: 'fre', mpvAid: 2 }];
    const subs = [{ lang: 'eng', mpvSid: 1 }, { lang: 'fre', mpvSid: 2 }];
    assert.deepEqual(pickTracksForProfile(audio, subs, { audioLang: 'fre', subtitleLang: 'fre' }), { aid: '2', sid: 'no' });
    assert.deepEqual(pickTracksForProfile(audio, subs, { audioLang: 'fre', subtitleLang: 'fre', subAsked: true }), { aid: '2', sid: '2' });
    assert.deepEqual(pickTracksForProfile(audio, subs, { audioLang: 'fre', subtitleLang: 'eng', subAsked: true }), { aid: '2', sid: '1' });

    // app.js : une seule porte vers l'épisode d'à côté, et la position de celui qu'on quitte gardée avant le suivant.
    const app = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.doesNotMatch(app, /playJellyfinItem\((?:activeSession|s)\??\.(?:next|prev)Episode/, 'un épisode voisin part par playNeighbour()');
    assert.match(app, /if \(activeSession && activeSession\.itemId !== session\.itemId\) leaveSession\(activeSession\);\r?\n\s+leftAt\.started\(session\.itemId\);/);
    const body = (name) => app.slice(app.indexOf(`async function ${name}(`)).split(/\r?\n    }\r?\n/)[0];
    // Le lecteur fermé : la position gardée est oubliée, et un lancement encore en préparation n'aboutit pas.
    assert.match(body('loadNeighbours'), /if \(found\) for \(const ep of \[found\.prev, found\.next\]\) if \(ep\) leftAt\.listed\(ep\);/);
    assert.match(body('closePlayback'), /playRequest\+\+;\s+leftAt\.closed\(\);/);
    const launch = body('playJellyfinItem');
    assert.match(launch, /if \(dropped\(\)\) return;\s+await startPlaybackSession\(/);
    assert.match(launch, /if \(dropped\(\)[^)]*[^;]*\) return;\s+client\.reportStart\(/);
    console.log('check-episode-nav : ok');
}
