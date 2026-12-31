// Notifications « nouvel épisode » et « ma demande est prête » : ce qui se décide sans réseau
// (src/app/notif-core.js) et ce que la page remet au natif (src/app/notif.js).

import assert from 'node:assert/strict';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NOTIF_TEXTS, notifCore, notifCoreSource } from '../src/app/notif-core.js';
import { LANGS, TABLES, loadAllLangs } from '../src/app/i18n.js';
import { createRequestActivities } from '../src/app/request-activity.js';
import { notifConfig, normalizeNotifSettings, notifStatusText, createNotif, NOTIF_DEFAULTS } from '../src/app/notif.js';

await loadAllLangs();

const DAY = 86400000;
const T0 = Date.UTC(2026, 10, 14, 12, 0, 0); // un samedi à midi (heure universelle)
const iso = (ms) => new Date(ms).toISOString();

const config = { jellyfin: { userId: 'u1', serverId: 'nas' }, kaona: { account: 'acc1' } };
const ok = (body) => ({ status: 200, body });
const ep = (id, seriesId, series, season, episode, added, extra = {}) => ({
    Id: id,
    Type: 'Episode',
    Name: extra.name ?? `Titre ${episode}`,
    SeriesId: seriesId,
    SeriesName: series,
    ParentIndexNumber: season,
    IndexNumber: episode,
    DateCreated: iso(added),
    UserData: { Played: !!extra.played },
    ...(extra.raw || {}),
});
const req = (id, extra = {}) => ({ id, tmdbId: 600 + id, mediaType: 'movie', title: `Film ${id}`, approval: 'acceptée', status: 3, jellyfinId: null, posterPath: `/p${id}.jpg`, ...extra });

// Un relevé complet : `episodes` (les derniers ajoutés), les séries suivies, les demandes.
function responses({ episodes = [], nextup = [], favorites = [], requests = null, played = null } = {}) {
    const r = {
        episodes: ok({ Items: episodes }),
        nextup: ok({ Items: nextup.map((s) => ({ Id: `next-${s}`, SeriesId: s })) }),
        favorites: ok({ Items: favorites.map((s) => ({ Id: s })) }),
    };
    if (requests) r.requests = ok({ results: requests });
    if (played) r.played = ok({ Items: played.map(([id, p]) => ({ Id: id, UserData: { Played: p } })) });
    return r;
}

export function notifTests() {
    const core = notifCore();
    const both = { episodes: true, requests: true, quiet: false };
    const epsOnly = { episodes: true, requests: false, quiet: false };

    // ---- Le texte remis au natif se suffit : exécuté dans un contexte vide, il décide pareil.
    {
        const alone = vm.runInNewContext(notifCoreSource(), {});
        assert.equal(alone.version, core.version);
        const first = { config, settings: both, state: null, now: T0, responses: responses({ episodes: [ep('e1', 's1', 'Severance', 2, 4, T0 - DAY)], nextup: ['s1'], requests: [req(1)] }) };
        const a = core.decide(first);
        const b = JSON.parse(JSON.stringify(alone.decide(JSON.parse(JSON.stringify(first)))));
        assert.deepEqual(b, JSON.parse(JSON.stringify(a)), 'le cœur seul décide comme le module');
        const second = { config, settings: both, state: a.state, now: T0 + 3600000, responses: responses({ episodes: [ep('e2', 's1', 'Severance', 2, 5, T0 + 60000), ep('e1', 's1', 'Severance', 2, 4, T0 - DAY)], nextup: ['s1'], requests: [req(1, { approval: 'terminée' })] }) };
        assert.deepEqual(JSON.parse(JSON.stringify(alone.decide(JSON.parse(JSON.stringify(second))))), JSON.parse(JSON.stringify(core.decide(second))));
        assert.deepEqual(JSON.parse(JSON.stringify(alone.plan({ config, settings: both, now: T0 }))), core.plan({ config, settings: both, now: T0 }));
        assert.ok(!/\bimport\b|\brequire\(/.test(notifCoreSource()), 'rien d’importé dans le cœur');
    }

    // ---- Ce qu'un relevé demande
    {
        const p = core.plan({ config, settings: both, now: T0 });
        assert.deepEqual(p.map((x) => [x.key, x.service]), [['nextup', 'jellyfin'], ['favorites', 'jellyfin'], ['episodes', 'jellyfin'], ['requests', 'kaona']]);
        assert.ok(p[0].path.startsWith('/Shows/NextUp?UserId=u1&'), p[0].path);
        // « Suivie » : un épisode vu depuis moins d'un an.
        assert.ok(p[0].path.includes(`NextUpDateCutoff=${encodeURIComponent(iso(T0 - 365 * DAY))}`), p[0].path);
        assert.ok(p[1].path.includes('Filters=IsFavorite') && p[1].path.includes('IncludeItemTypes=Series'));
        assert.ok(p[2].path.includes('SortBy=DateCreated&SortOrder=Descending') && p[2].path.includes('IncludeItemTypes=Episode') && p[2].path.includes('Fields=DateCreated'));
        assert.equal(p[3].path, '/v1/video/demandes');
        for (const x of p) assert.ok(x.path.startsWith('/') && !/token|api_key/i.test(x.path), 'un chemin, sans secret');
        assert.deepEqual(core.plan({ config, settings: { episodes: false, requests: false }, now: T0 }), []);
        assert.deepEqual(core.plan({ config: { kaona: {} }, settings: both, now: T0 }).map((x) => x.key), ['requests'], 'sans Jellyfin : les demandes seules');
        assert.deepEqual(core.plan({ config: { jellyfin: config.jellyfin }, settings: both, now: T0 }).map((x) => x.key), ['nextup', 'favorites', 'episodes'], 'sans Kaolu Account : les épisodes seuls');
    }

    // ---- Épisodes : le premier relevé retient, sans rien annoncer
    const old = [ep('e1', 's1', 'Severance', 2, 4, T0 - DAY), ep('x1', 's9', 'Autre série', 1, 1, T0 - 2 * DAY)];
    const first = core.decide({ config, settings: epsOnly, state: null, now: T0, responses: responses({ episodes: old, nextup: ['s1'] }) });
    assert.deepEqual(first.notify, []);
    assert.deepEqual(Object.keys(first.state.ep.seen).sort(), ['s1:2:4', 's9:1:1']);
    assert.equal(first.state.ep.since, T0);
    assert.equal(first.state.req, null, 'les demandes ne sont pas suivies');

    // ---- Un nouvel épisode d'une série suivie (À suivre)
    const t1 = T0 + 4 * 3600000;
    const e5 = ep('e5', 's1', 'Severance', 2, 5, T0 + 3600000, { name: 'Trojan’s Horse' });
    const second = core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: responses({ episodes: [e5, ...old], nextup: ['s1'] }) });
    assert.equal(second.notify.length, 1);
    assert.deepEqual(
        { ...second.notify[0] },
        {
            id: 'ep:s1:2:5',
            kind: 'episode',
            thread: 'episodes',
            title: 'Nouvel épisode : Severance',
            body: 'S02E05 · Trojan’s Horse',
            route: '#/item/nas/e5',
            item: 'e5',
            keys: ['s1:2:5'],
            image: { service: 'jellyfin', path: '/Items/s1/Images/Primary?maxWidth=480&quality=85' },
            at: t1,
        }
    );
    assert.deepEqual(second.cancel, []);
    assert.deepEqual(second.state.pending, {}, 'annoncée tout de suite : rien n’attend');
    // Jamais deux fois : le même relevé, puis le même épisode sous un autre identifiant (un meilleur fichier).
    const again = core.decide({ config, settings: epsOnly, state: second.state, now: t1 + 60000, responses: responses({ episodes: [e5, ...old], nextup: ['s1'] }) });
    assert.deepEqual(again.notify, []);
    const better = core.decide({ config, settings: epsOnly, state: second.state, now: t1 + DAY, responses: responses({ episodes: [ep('e5-4k', 's1', 'Severance', 2, 5, t1 + DAY - 1000), ...old], nextup: ['s1'] }) });
    assert.deepEqual(better.notify, [], 'un meilleur fichier du même épisode n’est pas un nouvel épisode');

    // ---- Ce qui ne s'annonce pas
    const quietCase = (episode, follow = { nextup: ['s1'] }) => core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: responses({ episodes: [episode, ...old], ...follow }) });
    assert.deepEqual(quietCase(ep('p', 's1', 'Severance', 2, 5, T0 + 1000, { played: true })).notify, [], 'déjà vu');
    assert.deepEqual(quietCase(ep('n', 's9', 'Autre série', 1, 2, T0 + 1000)).notify, [], 'une série qu’on ne suit pas');
    assert.deepEqual(quietCase(ep('o', 's1', 'Severance', 1, 3, T0 - 30 * DAY)).notify, [], 'un vieux fichier remonté dans la liste');
    assert.equal(quietCase(ep('r', 's1', 'Severance', 2, 5, T0 - DAY)).notify.length, 1, 'un fichier créé peu avant le premier relevé, rangé après');
    assert.deepEqual(quietCase(ep('s', 's1', 'Severance', 0, 1, T0 + 1000)).notify, [], 'un épisode hors saison');
    assert.deepEqual(quietCase(ep('m', 's1', 'Severance', 2, null, T0 + 1000)).notify, [], 'pas encore de numéro');
    assert.deepEqual(quietCase(ep('v', 's1', 'Severance', 2, 6, T0 + 1000, { raw: { LocationType: 'Virtual' } })).notify, [], 'annoncé mais pas sur le serveur');
    // Un épisode retenu alors qu'on ne suivait pas la série ne revient pas quand on la met en favori.
    const ignored = quietCase(ep('n', 's9', 'Autre série', 1, 2, T0 + 1000));
    assert.ok(ignored.state.ep.seen['s9:1:2']);
    assert.deepEqual(core.decide({ config, settings: epsOnly, state: ignored.state, now: t1 + 1000, responses: responses({ episodes: [ep('n', 's9', 'Autre série', 1, 2, T0 + 1000), ...old], favorites: ['s9'] }) }).notify, []);
    // En favori, sans rien en avoir vu : suivie.
    const fav = quietCase(ep('n', 's9', 'Autre série', 1, 2, T0 + 1000), { favorites: ['s9'] });
    assert.equal(fav.notify.length, 1);
    assert.equal(fav.notify[0].title, 'Nouvel épisode : Autre série');
    // Un titre qui n'en est pas un : le numéro seul.
    assert.equal(quietCase(ep('g', 's1', 'Severance', 2, 5, T0 + 1000, { name: 'Épisode 5' })).notify[0].body, 'S02E05');
    assert.equal(quietCase(ep('g', 's1', 'Severance', 2, 5, T0 + 1000, { name: 'Episode 5' })).notify[0].body, 'S02E05');
    assert.equal(quietCase(ep('g', 's1', 'Severance', 12, 105, T0 + 1000, { name: '' })).notify[0].body, 'S12E105');

    // ---- Plusieurs épisodes d'une série d'un coup : une seule notification, vers la série
    {
        const two = core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: responses({ episodes: [ep('e6', 's1', 'Severance', 2, 6, T0 + 2000), ep('e5', 's1', 'Severance', 2, 5, T0 + 1000), ...old], nextup: ['s1'] }) });
        assert.equal(two.notify.length, 1);
        assert.deepEqual([two.notify[0].id, two.notify[0].title, two.notify[0].body, two.notify[0].route, two.notify[0].item], ['ep:s1:2:5', 'Severance : 2 nouveaux épisodes', 'S02E05 et S02E06', '#/item/nas/s1', '']);
        const three = core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: responses({ episodes: [ep('e7', 's1', 'Severance', 3, 1, T0 + 3000), ep('e6', 's1', 'Severance', 2, 6, T0 + 2000), ep('e5', 's1', 'Severance', 2, 5, T0 + 1000), ep('n', 's9', 'Autre série', 1, 2, T0 + 1000), ...old], nextup: ['s1'], favorites: ['s9'] }) });
        assert.deepEqual(three.notify.map((n) => [n.title, n.body]), [['Severance : 3 nouveaux épisodes', 'S02E05 à S03E01'], ['Nouvel épisode : Autre série', 'S01E02 · Titre 2']]);
        // Pas plus de six par relevé ; le reste est retenu sans être annoncé.
        const many = Array.from({ length: 9 }, (_, i) => ep(`m${i}`, `serie${i}`, `Série ${i}`, 1, 1, T0 + 1000));
        const flood = core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: responses({ episodes: [...many, ...old], favorites: many.map((m) => m.SeriesId) }) });
        assert.equal(flood.notify.length, 6);
        assert.match(flood.log, /3 de plus retenues/);
        assert.deepEqual(core.decide({ config, settings: epsOnly, state: flood.state, now: t1 + 1000, responses: responses({ episodes: [...many, ...old], favorites: many.map((m) => m.SeriesId) }) }).notify, []);
    }

    // ---- Un serveur qui ne répond pas : rien n'est changé, rien n'est annoncé, le relevé suivant reprend
    {
        const down = core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: { episodes: { status: 0, body: null }, nextup: ok({ Items: [] }), favorites: ok({ Items: [] }) } });
        assert.deepEqual(down.notify, []);
        assert.deepEqual(down.state.ep, first.state.ep);
        const half = core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: { ...responses({ episodes: [e5, ...old] }), nextup: { status: 500, body: { error: 'x' } } } });
        assert.deepEqual(half.notify, [], 'sans la liste des séries suivies, on ne décide pas');
        assert.deepEqual(half.state.ep, first.state.ep);
        assert.equal(core.decide({ config, settings: epsOnly, state: half.state, now: t1 + 1000, responses: responses({ episodes: [e5, ...old], nextup: ['s1'] }) }).notify.length, 1);
        // Un refus (401) non plus.
        assert.deepEqual(core.decide({ config, settings: epsOnly, state: first.state, now: t1, responses: { episodes: { status: 401, body: {} }, nextup: { status: 401, body: {} }, favorites: { status: 401, body: {} } } }).state.ep, first.state.ep);
    }

    // ---- Les demandes
    const reqOnly = { episodes: false, requests: true, quiet: false };
    const r0 = core.decide({ config, settings: reqOnly, state: null, now: T0, responses: responses({ requests: [req(1), req(2, { approval: 'terminée', status: 5 })] }) });
    assert.deepEqual(r0.notify, [], 'premier relevé : rien');
    assert.deepEqual(Object.keys(r0.state.req.ready), ['2']);
    assert.equal(r0.state.ep, null);
    {
        // Le film 1 arrive (Seerr : disponible), sans identifiant Jellyfin connu.
        const r1 = core.decide({ config, settings: reqOnly, state: r0.state, now: t1, responses: responses({ requests: [req(1, { status: 5 }), req(2, { approval: 'terminée', status: 5 })] }) });
        assert.equal(r1.notify.length, 1);
        assert.deepEqual(
            { ...r1.notify[0] },
            { id: 'req:1', kind: 'request', thread: 'demandes', title: 'Film 1 est prêt', body: 'Le film que tu as demandé est arrivé.', route: '#/film/601', item: '', keys: [], image: { url: 'https://image.tmdb.org/t/p/w342/p1.jpg' }, at: t1 }
        );
        assert.deepEqual(core.decide({ config, settings: reqOnly, state: r1.state, now: t1 + 1000, responses: responses({ requests: [req(1, { status: 5 }), req(2, { approval: 'terminée', status: 5 })] }) }).notify, [], 'jamais deux fois');
        // Une série, avec sa fiche dans Jellyfin : second tour (déjà vue ?), puis l'annonce.
        const serie = req(3, { mediaType: 'tv', title: 'The Bear', approval: 'terminée', status: 4, jellyfinId: 'jf3', posterPath: null });
        const withSerie = { requests: [serie, req(1), req(2, { approval: 'terminée', status: 5 })] };
        const round2 = core.plan({ config, settings: reqOnly, state: r0.state, now: t1, responses: responses(withSerie) });
        assert.deepEqual(round2, [{ key: 'played', service: 'jellyfin', path: '/Users/u1/Items?Ids=jf3&EnableTotalRecordCount=false&EnableImages=false' }]);
        // Sans la réponse de Jellyfin : on attend le relevé suivant plutôt que d'annoncer un film peut-être vu.
        const wait = core.decide({ config, settings: reqOnly, state: r0.state, now: t1, responses: responses(withSerie) });
        assert.deepEqual(wait.notify, []);
        assert.equal(wait.state.req.ready['3'], undefined);
        const told = core.decide({ config, settings: reqOnly, state: wait.state, now: t1 + 1000, responses: responses({ ...withSerie, played: [['jf3', false]] }) });
        assert.deepEqual([told.notify[0].id, told.notify[0].title, told.notify[0].body, told.notify[0].route, told.notify[0].image], ['req:3', 'The Bear est prêt', 'La série que tu as demandée est arrivée.', '#/item/nas/jf3', null]);
        // Déjà vu : retenu, pas annoncé.
        const seen = core.decide({ config, settings: reqOnly, state: wait.state, now: t1 + 1000, responses: responses({ ...withSerie, played: [['jf3', true]] }) });
        assert.deepEqual(seen.notify, []);
        assert.ok(seen.state.req.ready['3']);
        // Demandée et déjà prête entre deux relevés (jamais vue « en cours ») : annoncée.
        const fast = core.decide({ config, settings: reqOnly, state: r0.state, now: t1, responses: responses({ requests: [req(7, { approval: 'terminée' }), req(1), req(2, { approval: 'terminée', status: 5 })] }) });
        assert.deepEqual(fast.notify.map((n) => n.id), ['req:7']);
        // Sans titre, sans fiche TMDB.
        const bare = core.decide({ config, settings: reqOnly, state: r0.state, now: t1, responses: responses({ requests: [req(8, { title: '', tmdbId: null, status: 5, posterPath: null }), req(9, { title: ' ', mediaType: 'tv', tmdbId: null, status: 5, posterPath: 'https://ailleurs/x.jpg' })] }) });
        assert.deepEqual(bare.notify.map((n) => [n.title, n.route, n.image]), [['Ton film est prêt', '#/demandes', null], ['Ta série est prête', '#/demandes', null]]);
        // Une demande refusée, en attente, en téléchargement : rien.
        assert.deepEqual(core.decide({ config, settings: reqOnly, state: r0.state, now: t1, responses: responses({ requests: [req(1, { approval: 'refusée' }), req(4, { approval: 'en attente', status: null }), req(5, { status: 4 })] }) }).notify, []);
        // Demandes illisibles : rien de changé.
        assert.deepEqual(core.decide({ config, settings: reqOnly, state: r0.state, now: t1, responses: { requests: { status: 502, body: null } } }).state.req, r0.state.req);
        // Une demande dite prête il y a longtemps, toujours dans la liste : jamais redite.
        const longAgo = core.decide({ config, settings: reqOnly, state: r0.state, now: T0 + 500 * DAY, responses: responses({ requests: [req(2, { approval: 'terminée', status: 5 })] }) });
        assert.deepEqual(longAgo.notify, []);
        assert.ok(longAgo.state.req.ready['2']);
    }

    // ---- « Pas entre 23 h et 8 h » : l'heure de remise
    {
        const at = (h, m, tz = 0) => Date.UTC(2026, 10, 14, h, m) - tz * 60000; // l'heure de l'appareil, en heure universelle
        assert.equal(core.deliverAt(at(22, 59), true), at(22, 59), '22 h 59 : tout de suite');
        assert.equal(core.deliverAt(at(23, 0), true), Date.UTC(2026, 10, 15, 8, 0), '23 h : demain 8 h');
        assert.equal(core.deliverAt(at(2, 30), true), Date.UTC(2026, 10, 14, 8, 0), '2 h 30 : 8 h le jour même');
        assert.equal(core.deliverAt(at(7, 59), true), Date.UTC(2026, 10, 14, 8, 0));
        assert.equal(core.deliverAt(at(8, 0), true), at(8, 0), '8 h : tout de suite');
        assert.equal(core.deliverAt(at(2, 30), false), at(2, 30), 'réglage coupé : à toute heure');
        // À Paris l'hiver (une heure d'avance) et à New York (cinq de retard).
        assert.equal(core.deliverAt(at(23, 30, 60), true, 60), Date.UTC(2026, 10, 15, 8, 0) - 60 * 60000);
        assert.equal(core.deliverAt(at(21, 0, 60), true, 60), at(21, 0, 60));
        assert.equal(core.deliverAt(at(3, 0, -300), true, -300), Date.UTC(2026, 10, 14, 8, 0) + 300 * 60000);
        // Le dernier jour du mois, de l'année.
        assert.equal(core.deliverAt(Date.UTC(2026, 11, 31, 23, 30), true), Date.UTC(2027, 0, 1, 8, 0));
    }

    // ---- La nuit : remis à 8 h, et retiré si on l'a regardé entre-temps
    {
        const night = Date.UTC(2026, 10, 15, 0, 30); // 1 h 30 à Paris
        const eight = Date.UTC(2026, 10, 15, 7, 0); // 8 h à Paris
        const quiet = { episodes: true, requests: true, quiet: true };
        const base = core.decide({ config, settings: quiet, state: null, now: T0, tzOffsetMin: 60, responses: responses({ episodes: old, nextup: ['s1'], requests: [req(1, { jellyfinId: 'jf1' })] }) });
        const lists = { episodes: [e5, ...old], nextup: ['s1'], requests: [req(1, { jellyfinId: 'jf1', status: 5 })] };
        const n = core.decide({ config, settings: quiet, state: base.state, now: night, tzOffsetMin: 60, responses: responses({ ...lists, played: [['jf1', false]] }) });
        assert.deepEqual(n.notify.map((x) => [x.id, x.at]), [['ep:s1:2:5', eight], ['req:1', eight]]);
        assert.deepEqual(n.state.pending, { 'ep:s1:2:5': { at: eight, kind: 'episode', item: 'e5', keys: ['s1:2:5'] }, 'req:1': { at: eight, kind: 'request', item: 'jf1', keys: [] } });
        assert.match(n.log, /remises à 8 h/);
        // Le relevé suivant, toujours la nuit : rien de neuf, rien de retiré ; il redemande si c'est vu.
        const later = night + 3600000;
        assert.deepEqual(core.plan({ config, settings: quiet, state: n.state, now: later, responses: responses(lists) }), [{ key: 'played', service: 'jellyfin', path: '/Users/u1/Items?Ids=e5,jf1&EnableTotalRecordCount=false&EnableImages=false' }]);
        const same = core.decide({ config, settings: quiet, state: n.state, now: later, tzOffsetMin: 60, responses: responses({ ...lists, played: [['e5', false], ['jf1', false]] }) });
        assert.deepEqual([same.notify, same.cancel], [[], []]);
        assert.deepEqual(same.state.pending, n.state.pending);
        // Regardés dans la nuit : les deux notifications en attente sont retirées.
        const watched = core.decide({ config, settings: quiet, state: n.state, now: later, tzOffsetMin: 60, responses: responses({ episodes: [{ ...e5, UserData: { Played: true } }, ...old], nextup: ['s1'], requests: lists.requests, played: [['e5', true], ['jf1', true]] }) });
        assert.deepEqual(watched.cancel.sort(), ['ep:s1:2:5', 'req:1']);
        assert.deepEqual(watched.state.pending, {});
        assert.deepEqual(watched.notify, []);
        // 8 h passées : plus rien n'attend.
        const morning = core.decide({ config, settings: quiet, state: n.state, now: eight + 60000, tzOffsetMin: 60, responses: responses({ ...lists, played: [] }) });
        assert.deepEqual([morning.state.pending, morning.cancel, morning.notify], [{}, [], []]);
        // Le jour, avec le réglage : tout de suite.
        const day = core.decide({ config, settings: quiet, state: base.state, now: T0 + 3600000, tzOffsetMin: 60, responses: responses({ ...lists, played: [['jf1', false]] }) });
        assert.deepEqual(day.notify.map((x) => x.at), [T0 + 3600000, T0 + 3600000]);
        assert.deepEqual(day.state.pending, {});
    }

    // ---- Un réglage coupé oublie son état : réactivé, il repart d'un premier relevé silencieux
    {
        const off = core.decide({ config, settings: { episodes: false, requests: false, quiet: true }, state: second.state, now: t1, responses: {} });
        assert.deepEqual([off.state.ep, off.state.req, off.notify], [null, null, []]);
        const back = core.decide({ config, settings: epsOnly, state: off.state, now: t1 + DAY, responses: responses({ episodes: [ep('e6', 's1', 'Severance', 2, 6, t1 + 1000), e5, ...old], nextup: ['s1'] }) });
        assert.deepEqual(back.notify, []);
        assert.equal(back.state.ep.since, t1 + DAY);
    }
    // ---- Un autre profil : pareil
    {
        const other = core.decide({ config: { ...config, jellyfin: { userId: 'u2', serverId: 'nas' } }, settings: epsOnly, state: second.state, now: t1 + DAY, responses: responses({ episodes: [ep('e6', 's1', 'Severance', 2, 6, t1 + 1000), e5, ...old], nextup: ['s1'] }) });
        assert.deepEqual(other.notify, []);
        assert.equal(other.state.who, 'u2|acc1');
    }
    // ---- Ni l'état ni le mot du journal ne portent un titre ou un secret
    {
        const text = JSON.stringify(second.state) + second.log + first.log;
        assert.ok(!/Severance|Trojan|Bearer|Token/i.test(text), text);
    }
    // ---- L'état ne grossit pas sans fin, et rien de plus vieux qu'un an n'est « nouveau »
    {
        const far = t1 + 450 * DAY;
        const ancient = ep('a1', 's1', 'Severance', 1, 1, T0 + DAY);
        const res = core.decide({ config, settings: epsOnly, state: second.state, now: far, responses: responses({ episodes: [ancient], nextup: ['s1'] }) });
        assert.deepEqual(res.notify, [], 'ajouté il y a plus d’un an');
        assert.deepEqual(Object.keys(res.state.ep.seen), ['s1:1:1'], 'ce qui a été vu il y a plus de 400 jours est oublié');
        assert.equal(res.state.ep.since, far - 365 * DAY);
    }

    // ---- Le suivi des demandes (activités en direct) : en-cours de kaona-api, « prêt » avant Seerr
    {
        const follow = { episodes: false, requests: true, quiet: false, follow: true };
        const prog = (list) => ({ status: 200, body: list });
        const dl = { tmdbId: 700, type: 'movie', title: 'Le Phare Bleu', stage: 'telechargement', progress: 0.42, leftGb: 48.9, sizeGb: 84.5, etaSec: 4320, speedMBs: 23 };
        const plan0 = core.plan({ config, settings: follow, now: T0 });
        assert.deepEqual(plan0.find((x) => x.key === 'progress'), { key: 'progress', service: 'kaona', path: '/v1/video/demandes/en-cours', jellyfinToken: true });
        assert.equal(core.plan({ config, settings: { ...follow, follow: false }, now: T0 }).some((x) => x.key === 'progress'), false);
        // L'activité : le pourcentage, ce qui reste, la vitesse ; la barre et le compte à rebours avancent seuls.
        const a = core.activity(dl, T0);
        assert.deepEqual([a.id, a.kind, a.action, a.detail, a.subtitle], ['req:movie:700', 'request', 'update', '42 %', '48,9 Go restants · 23 Mo/s']);
        assert.equal(a.playbackEnd, T0 + 4320000);
        assert.ok(Math.abs((T0 - a.playbackStart) / (a.playbackEnd - a.playbackStart) - 0.42) < 1e-6, 'la barre est à 42 % maintenant');
        assert.equal(a.staleAt, T0 + 4320000);
        assert.equal(core.activity({ ...dl, etaSec: null }, T0).playbackEnd, 0, 'sans estimation, pas de compte à rebours');
        assert.equal(core.activity({ ...dl, stage: 'rangement' }, T0).subtitle, 'Arrivée sur Kaolu…');
        assert.equal(core.activity({ ...dl, stage: 'attente', progress: 0 }, T0).subtitle, 'En attente…');
        assert.equal(core.activity({ ...dl, stage: 'probleme', problem: 'Aucune source' }, T0).subtitle, 'Problème : Aucune source');
        assert.equal(core.activity({ ...dl, type: 'tv', episodes: { total: 10, done: 3 } }, T0).subtitle, '48,9 Go restants · 23 Mo/s · 3 épisodes sur 10');
        const done = core.activity({ ...dl, stage: 'disponible' }, T0);
        assert.deepEqual([done.action, done.done, done.subtitle], ['end', true, 'Disponible sur Kaolu']);
        assert.equal(core.activity({ ...dl, stage: 'inconnu' }, T0), null);
        // Premier relevé : les activités, rien d'annoncé.
        const r1 = core.decide({ config, settings: follow, now: T0, responses: { progress: prog([dl, { tmdbId: 701, type: 'movie', title: 'Déjà là', stage: 'disponible' }]) } });
        assert.deepEqual(r1.activities.map((x) => [x.id, x.action]), [['req:movie:700', 'update']], 'ce qui était déjà disponible ne fait rien');
        assert.deepEqual(r1.notify, []);
        assert.deepEqual(Object.keys(r1.state.prog.active), ['req:movie:700']);
        // Il arrive : l'activité finit sur « Disponible », la notification part (une fois).
        const r2 = core.decide({ config, settings: follow, state: r1.state, now: T0 + 3600000, responses: { progress: prog([{ ...dl, stage: 'disponible' }]) } });
        assert.deepEqual(r2.activities.map((x) => [x.id, x.action, x.done]), [['req:movie:700', 'end', true]]);
        assert.deepEqual(r2.notify.map((x) => [x.id, x.title, x.route]), [['req:movie:700', 'Le Phare Bleu est prêt', '#/film/700']]);
        const r3 = core.decide({ config, settings: follow, state: r2.state, now: T0 + 3700000, responses: { progress: prog([{ ...dl, stage: 'disponible' }]) } });
        assert.deepEqual([r3.notify, r3.activities], [[], []], 'jamais deux fois');
        // Seerr la dit prête ensuite : pas de seconde notification.
        const seerr = { requests: ok({ results: [req(1, { tmdbId: 700, approval: 'terminée', status: 5 })] }) };
        const r4 = core.decide({ config, settings: follow, state: { ...r3.state, req: { ready: {} } }, now: T0 + 3800000, responses: { progress: prog([]), ...seerr } });
        assert.deepEqual(r4.notify, [], 'déjà annoncée par le suivi');
        // Sans « demande prête » activé : l'activité seule.
        const quiet = { ...follow, requests: false };
        const q1 = core.decide({ config, settings: quiet, now: T0, responses: { progress: prog([dl]) } });
        const q2 = core.decide({ config, settings: quiet, state: q1.state, now: T0 + 60000, responses: { progress: prog([{ ...dl, stage: 'disponible' }]) } });
        assert.deepEqual([q2.notify, q2.activities.map((x) => x.action)], [[], ['end']]);
        // Retirée de la liste : son activité s'arrête, sans « Disponible ».
        const g = core.decide({ config, settings: quiet, state: q1.state, now: T0 + 60000, responses: { progress: prog([]) } });
        assert.deepEqual(g.activities.map((x) => [x.id, x.action, x.done]), [['req:movie:700', 'end', false]]);
        // Illisible (jeton Jellyfin refusé…) : rien ne change.
        const bad = core.decide({ config, settings: quiet, state: q1.state, now: T0 + 60000, responses: { progress: { status: 403, body: null } } });
        assert.deepEqual([bad.activities, bad.state.prog], [[], q1.state.prog]);
        assert.match(bad.log, /suivi : illisible \(403\)/);
        // Un état de la version 1 est repris (pas de premier relevé pour les demandes).
        const old = { v: 1, who: 'u1|acc1', ep: null, req: { ready: { 5: T0 } }, pending: {} };
        assert.deepEqual(core.decide({ config, settings: follow, state: old, now: T0, responses: { progress: prog([]), requests: ok({ results: [] }) } }).state.req.ready, { 5: T0 });
        assert.ok(!/Projet/.test(JSON.stringify(r2.state) + r2.log), 'ni titre dans l’état ni dans le journal');
    }

    // ---- Dans la langue de l'appli : les phrases que la page remet (`settings.texts`), le journal et l'état inchangés
    {
        const source = notifCoreSource();
        // La liste à traduire est exactement ce que le cœur dit.
        const asked = new Set();
        for (let at = source.indexOf('say('); at >= 0; at = source.indexOf('say(', at + 4)) {
            let depth = 0;
            let end = at + 3;
            do depth += { '(': 1, ')': -1 }[source[end]] || 0; while (depth && ++end < source.length);
            for (const m of source.slice(at, end).matchAll(/'((?:[^'\\]|\\.)*)'/g)) if (m[1] !== '1 ') asked.add(m[1]);
        }
        assert.deepEqual([...asked].sort(), [...NOTIF_TEXTS].sort());
        const all = { episodes: true, requests: true, quiet: false, follow: true };
        const dl = { tmdbId: 700, type: 'tv', title: 'Phare {n}', stage: 'telechargement', progress: 0.42, leftGb: 48.9, sizeGb: 84.5, speedMBs: 23, episodes: { total: 10, done: 3 } };
        const lists = { nextup: ['s1', 's9'], requests: [req(1, { status: 5 }), req(8, { title: '', status: 5 }), req(9, { title: '', mediaType: 'tv', status: 5 })] };
        const news = [e5, ep('n1', 's9', 'Autre série', 1, 2, T0 + 1000), ep('n2', 's9', 'Autre série', 1, 3, T0 + 1000), ...old];
        const run = (texts) => {
            const settings = texts ? { ...all, texts } : all;
            const progress = (stage) => ({ progress: { status: 200, body: [{ ...dl, stage }] } });
            const zero = core.decide({ config, settings, now: T0, responses: { ...responses({ episodes: old, nextup: ['s1'], requests: [] }), ...progress('telechargement') } });
            const out = core.decide({ config, settings, state: zero.state, now: t1, responses: { ...responses({ episodes: news, ...lists }), ...progress('disponible') } });
            return { zero, out, seen: ['attente', 'rangement', 'probleme'].map((stage) => core.activity({ ...dl, stage }, T0, texts)) };
        };
        const french = run(null);
        const said = (r) => [...r.out.notify.flatMap((n) => [n.title, n.body]), ...[...r.zero.activities, ...r.out.activities, ...r.seen].flatMap((a) => [a.subtitle, a.detail])];
        assert.equal(french.out.notify.length, 6);
        for (const code of LANGS.filter((c) => c !== 'fr')) {
            const texts = Object.fromEntries(NOTIF_TEXTS.map((fr) => [fr, TABLES[code][fr]]));
            for (const [k, v] of Object.entries(texts)) assert.ok(v, `${code} : « ${k} »`);
            const r = run(texts);
            const words = said(r);
            assert.equal(words.length, said(french).length);
            for (const w of words) assert.ok(!/\{(?!n\})/.test(w), `${code} : ${w}`);
            // Rien ne reste en français (« Phare {n} » est un titre : ses accolades aussi restent).
            assert.ok(!/est prêt|demandé|arrivé|épisode sur|épisodes sur|restant|Nouvel|nouveaux|Disponible sur|attente|téléchargement|Mo\/s| à S/.test(words.join('\n')), `${code} :\n${words.join('\n')}`);
            assert.ok(words.some((w) => w.includes('Phare {n}')), code);
            assert.deepEqual([r.out.log, r.out.state, r.zero.log, r.out.notify.map((n) => [n.id, n.route, n.at])], [french.out.log, french.out.state, french.zero.log, french.out.notify.map((n) => [n.id, n.route, n.at])], code);
        }
        const de = run(TABLES.de);
        assert.deepEqual(de.out.notify.slice(0, 2).map((n) => [n.title, n.body]), [['Neue Folge: Severance', 'S02E05 · Trojan’s Horse'], ['Autre série: 2 neue Folgen', 'S01E02 und S01E03']]);
        assert.deepEqual([de.zero.activities[0].subtitle, de.zero.activities[0].detail], ['noch 48,9 GB · 23 MB/s · 3 von 10 Folgen', '42 %']);
        // La page remet ses phrases avec les réglages, dans la langue montrée ; en français, rien de plus (dans un
        // processus à part : la langue est celle de tout le module).
        const child = `
import assert from 'node:assert/strict';
import { setLang } from './src/app/i18n.js';
import { notifConfig, notifTexts } from './src/app/notif.js';
import { createRequestActivities } from './src/app/request-activity.js';
const given = { settings: { episodes: true }, server: { id: 'nas', url: 'https://jf.exemple.test', user_id: 'u1' }, authHeader: 'x' };
assert.equal('texts' in notifConfig(given).settings, false);
await setLang('ja');
assert.equal(notifConfig(given).settings.texts['Nouvel épisode : {serie}'], '新しいエピソード：{serie}');
assert.deepEqual(notifConfig(given).settings.texts, notifTexts());
const sent = [];
const ra = createRequestActivities({ load: async () => [{ tmdbId: 5, type: 'movie', title: 'X', stage: 'rangement' }], send: (m) => sent.push(m), readStarted: async () => [], saveStarted: async () => {} });
await ra.tick();
assert.deepEqual([sent[0].subtitle, sent[0].detail], ['Kaoluに追加中…', '100%']);
`;
        execFileSync(process.execPath, ['--input-type=module', '-e', child], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'pipe' });
    }

    // ---- Ce que la page remet au natif
    {
        assert.deepEqual(NOTIF_DEFAULTS, { episodes: false, requests: false, quiet: true, follow: true }, 'les notifications coupées au départ, la nuit protégée, le suivi (sans notification) activé');
        assert.deepEqual(normalizeNotifSettings(null), NOTIF_DEFAULTS);
        assert.deepEqual(normalizeNotifSettings({ episodes: 1, requests: true, quiet: false }), { episodes: false, requests: true, quiet: false, follow: true });
        const server = { id: 'nas', url: 'https://jf.exemple.test/', user_id: 'u1', token: 'jeton-jf' };
        const session = { token: 'jeton-kaona', user: { id: 'acc1' } };
        const full = { settings: { episodes: true, requests: true, quiet: true }, server, authHeader: 'MediaBrowser Token="jeton-jf"', kaonaBase: 'https://api.exemple.test/', session, canRequests: true };
        assert.deepEqual(notifConfig(full), {
            on: true,
            settings: { episodes: true, requests: true, quiet: true, follow: true },
            jellyfin: { base: 'https://jf.exemple.test', userId: 'u1', serverId: 'nas', auth: 'MediaBrowser Token="jeton-jf"' },
            kaona: { base: 'https://api.exemple.test', token: 'jeton-kaona', account: 'acc1' },
        });
        assert.deepEqual(notifConfig({ ...full, settings: { ...NOTIF_DEFAULTS, follow: false } }), { on: false }, 'rien d’activé : rien ne part, surtout pas un jeton');
        const followOnly = notifConfig({ ...full, settings: NOTIF_DEFAULTS });
        assert.deepEqual([followOnly.on, followOnly.settings, !!followOnly.kaona], [true, { episodes: false, requests: false, quiet: true, follow: true }, true], 'par défaut : le suivi des demandes seul, avec le jeton Kaona');
        assert.deepEqual(notifConfig({ ...full, server: null }), { on: false }, 'sans serveur : rien');
        assert.deepEqual(notifConfig({ ...full, authHeader: '' }), { on: false });
        const noProfile = notifConfig({ ...full, canRequests: false });
        assert.deepEqual([noProfile.settings, noProfile.kaona], [{ episodes: true, requests: false, quiet: true, follow: false }, null], 'sans profil du NAS : les épisodes seuls, pas de jeton Kaona remis');
        assert.equal(notifConfig({ ...full, settings: { episodes: true, requests: false, follow: false } }).kaona, null, 'les demandes et le suivi coupés : pas de jeton Kaona remis');
        assert.deepEqual(notifConfig({ ...full, session: null }).settings, { episodes: true, requests: false, quiet: true, follow: false });
        // L'état dit en une phrase.
        const on = { episodes: true, requests: false, quiet: true };
        assert.equal(notifStatusText(null, on), '');
        assert.equal(notifStatusText({ auth: 'authorized', background: 'available' }, on), '');
        assert.match(notifStatusText({ auth: 'denied' }, NOTIF_DEFAULTS), /coupées dans les Réglages/);
        assert.equal(notifStatusText({ auth: 'notDetermined' }, NOTIF_DEFAULTS), '');
        assert.match(notifStatusText({ auth: 'notDetermined' }, on), /pas encore donné son accord/);
        assert.match(notifStatusText({ auth: 'authorized', background: 'denied' }, on), /arrière-plan est coupée/);
        assert.match(notifStatusText({ auth: 'authorized', background: 'restricted' }, on), /bloquée/);
    }
    console.log('✓ Notifications : nouvel épisode, demande prête, jamais deux fois, premier relevé silencieux, pas la nuit');
}

export async function notifLinkTests() {
    const core = notifCore();
    // Hors de l'appli iPhone (aucune réponse) : rien d'autre n'est envoyé.
    {
        const sent = [];
        const n = createNotif({ send: async (op) => (sent.push(op), null), read: () => ({}) });
        assert.equal(await n.sync(), null);
        assert.deepEqual(sent, ['hello']);
        assert.equal(n.available(), false);
    }
    const server = { id: 'nas', url: 'https://jf.exemple.test', user_id: 'u1', token: 'jeton-jf' };
    let settings = { episodes: true, requests: false, quiet: true };
    const native = { supported: true, version: 1, auth: 'authorized', on: false, core: 0, needs: false };
    const sent = [];
    const n = createNotif({
        send: async (op, body = {}) => {
            sent.push([op, body]);
            if (op === 'core') native.core = body.version;
            if (op === 'config') {
                native.on = !!body.on;
                native.needs = false;
            }
            if (op === 'ask') native.auth = 'authorized';
            return { ...native };
        },
        read: () => ({ settings, server, authHeader: 'MediaBrowser Token="jeton-jf"', kaonaBase: 'https://api.exemple.test', session: null, canRequests: false }),
    });
    // Une page qui démarre (serveurs et session pas encore lus) ne dit rien de ses réglages : « coupé » ferait
    // tout effacer au natif. Le cœur, lui, peut déjà partir.
    {
        const early = [];
        const boot = createNotif({ send: async (op, body = {}) => (early.push([op, body]), { supported: true, version: 1, auth: 'authorized', on: true, core: core.version, needs: false }), read: () => null });
        assert.equal((await boot.sync()).on, true);
        assert.deepEqual(early.map(([op]) => op), ['hello', 'core']);
    }
    const st = await n.sync();
    assert.equal(st.on, true);
    assert.deepEqual(sent.map(([op]) => op), ['hello', 'core', 'config']);
    assert.equal(sent[1][1].version, core.version);
    assert.equal(sent[1][1].source, notifCoreSource());
    assert.equal(sent[2][1].jellyfin.auth, 'MediaBrowser Token="jeton-jf"');
    // Rien n'a changé : seul « hello » repart (ni le cœur ni les secrets).
    sent.length = 0;
    await n.sync();
    assert.deepEqual(sent.map(([op]) => op), ['hello']);
    // Un réglage change : la configuration seule.
    settings = { episodes: false, requests: false, quiet: true };
    sent.length = 0;
    await n.sync();
    assert.deepEqual(sent.map(([op, body]) => [op, body.on]), [['hello', undefined], ['config', false]]);
    assert.deepEqual(Object.keys(sent[1][1]), ['on'], 'coupé : aucun secret remis');
    // Le natif a perdu ses secrets (jeton refusé) : tout lui est redit, même inchangé.
    settings = { episodes: true, requests: false, quiet: true };
    await n.sync();
    native.needs = true;
    sent.length = 0;
    await n.sync();
    assert.deepEqual(sent.map(([op]) => op), ['hello', 'config']);
    // Un natif d'une autre version du cœur : le cœur lui est remis de nouveau.
    native.core = 0;
    sent.length = 0;
    await n.sync();
    assert.deepEqual(sent.map(([op]) => op), ['hello', 'core']);
    assert.equal((await n.ask()).auth, 'authorized');
    console.log('✓ Notifications : ce que la page remet au natif, et quand');

    // L'activité en direct d'une demande, appli à l'écran : commencée une fois, mise à jour, finie.
    {
        let t = T0;
        let list = [];
        let saved = ['req:movie:9'];
        const sent = [];
        const ra = createRequestActivities({ load: async () => list, send: (m) => sent.push(m), readStarted: async () => saved, saveStarted: async (ids) => (saved = ids), now: () => t });
        const dl = { tmdbId: 700, type: 'movie', title: 'Film', stage: 'telechargement', progress: 0.5, etaSec: 600 };
        assert.equal(ra.nextDelay(), 300000, 'rien en cours : toutes les 5 minutes');
        ra.kick();
        assert.equal(ra.nextDelay(), 20000, 'après « Demander » : de près');
        list = [dl, { ...dl, tmdbId: 800, stage: 'attente', progress: 0 }];
        await ra.tick();
        assert.deepEqual(sent.map((m) => [m.id, m.action, m.start]), [['req:movie:700', 'update', true], ['req:movie:800', 'update', true], ['req:movie:9', 'end', undefined]], 'commencées (juste après « Demander », même en attente) ; une ancienne disparue est finie');
        assert.deepEqual(saved, ['req:movie:700', 'req:movie:800']);
        list = [dl];
        sent.length = 0;
        t += 20000;
        await ra.tick();
        assert.deepEqual(sent.map((m) => [m.id, m.action, m.start]), [['req:movie:700', 'update', false], ['req:movie:800', 'end', undefined]], 'pas recommencée (fermée de la main, elle ne revient pas) ; sortie de la liste : finie');
        sent.length = 0;
        list = [{ ...dl, stage: 'disponible' }];
        await ra.tick();
        assert.deepEqual(sent.map((m) => [m.action, m.done, m.subtitle]), [['end', true, 'Disponible sur Kaolu']]);
        assert.deepEqual(saved, []);
        sent.length = 0;
        const broken = createRequestActivities({ load: async () => { throw new Error('hors ligne'); }, send: (m) => sent.push(m), readStarted: async () => ['req:movie:1'], saveStarted: async () => {} });
        assert.equal(await broken.tick(), null);
        assert.deepEqual(sent, [], 'illisible : rien ne change');
        const logs = [];
        let offered = 0;
        const many = createRequestActivities({ load: async () => [1, 2, 3, 4, 5].map((n) => ({ ...dl, tmdbId: n })), send: (m) => sent.push(m), readStarted: async () => [], saveStarted: async () => {}, onStart: () => offered++, log: (x) => logs.push(x) });
        await many.tick();
        await many.tick();
        assert.equal(sent.filter((m) => m.start).length, 3, 'au plus trois suivies, même relevé après relevé');
        assert.equal(offered, 1);
        assert.deepEqual(logs, ['suivi (page) : 5 en cours (telechargement 5), 3 activité(s) commencée(s), 3 suivie(s)']);
        sent.length = 0;
        const waiting = createRequestActivities({ load: async () => [{ ...dl, stage: 'attente' }, { ...dl, tmdbId: 2, stage: 'probleme' }], send: (m) => sent.push(m), readStarted: async () => [], saveStarted: async () => {} });
        await waiting.tick();
        assert.deepEqual(sent.map((m) => m.start), [false, false], 'en attente ou bloquée : pas d’activité commencée');
        console.log('✓ Demandes en cours sur l’écran verrouillé : commencée une fois, mise à jour, « Disponible »');
    }
}
