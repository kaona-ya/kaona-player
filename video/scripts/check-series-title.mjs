// Le nom de la série sur les cartes d'épisodes (series-title.js) et les rubriques masquées de l'accueil
// (home-rows-core.js). Importé par check.mjs ; se lance aussi seul (node scripts/check-series-title.mjs).

import assert from 'node:assert/strict';
import { isPlaceholderTitle, firstRealTitle, cardTitle, seriesTitleFrom, applySeriesTitle, createSeriesNames } from '../src/app/series-title.js';
import { rowIdentity, hiddenRowsKey, parseHiddenRows, withHidden, withShown, readHiddenRows, writeHiddenRows } from '../src/app/home-rows-core.js';

// --- Les noms de modèle ----------------------------------------------------------------------------------
for (const s of ['Titre de la série', 'TITRE DE LA SERIE', ' titre de la serie ', 'Nom de la série', 'Series Title', 'TV Show Name', 'Sans titre', '', null, undefined, 'Untitled']) {
    assert.equal(isPlaceholderTitle(s), true, `« ${s} » est un modèle`);
}
for (const s of ['Northwatch', 'Veille du Nord', 'Le Titre', 'Titre 2', 'The Title of the Series', 'Le Phare Bleu']) {
    assert.equal(isPlaceholderTitle(s), false, `« ${s} » est un vrai titre`);
}
assert.equal(firstRealTitle('Titre de la série', '', 'Northwatch'), 'Northwatch');
assert.equal(firstRealTitle('Titre de la série'), '');

// --- Le titre d'une carte ----------------------------------------------------------------------------------
const ep = (over = {}) => ({ type: 'Episode', seriesId: 's1', serverId: 'nas', seriesName: 'Northwatch', title: 'Le Premier Soir', subtitle: 'Northwatch · S01E01', ...over });
assert.equal(cardTitle(ep()), 'Northwatch', 'un épisode montre sa série');
assert.equal(cardTitle(ep({ seriesName: 'TITRE DE LA SERIE' })), '', 'jamais le modèle, ni le titre de l’épisode à la place');
assert.equal(cardTitle(ep({ seriesName: '' })), '');
assert.equal(cardTitle({ type: 'Movie', title: 'Dune' }), 'Dune');
assert.equal(cardTitle({ type: 'Series', title: 'Titre de la série', originalTitle: 'Northwatch' }), 'Northwatch', 'une série mal nommée : son titre original');
assert.equal(cardTitle(null), '');

// Le nom de la série d'après sa fiche, puis TMDB.
assert.equal(seriesTitleFrom({ title: 'Northwatch' }), 'Northwatch');
assert.equal(seriesTitleFrom({ title: 'Titre de la série', originalTitle: 'Northwatch' }), 'Northwatch');
assert.equal(seriesTitleFrom({ title: 'Titre de la série', originalTitle: '' }, { title: 'Veille du Nord' }), 'Veille du Nord');
assert.equal(seriesTitleFrom({ title: 'Titre de la série' }, null), '');

// Posé sur l'épisode, et dans « Série · S01E01 ».
const e1 = ep({ seriesName: 'Titre de la série', subtitle: 'Titre de la série · S01E01' });
assert.equal(applySeriesTitle(e1, 'Northwatch'), true);
assert.equal(e1.seriesName, 'Northwatch');
assert.equal(e1.subtitle, 'Northwatch · S01E01');
assert.equal(applySeriesTitle(e1, 'Northwatch'), false, 'déjà juste');

// --- La réparation des listes de l'accueil -----------------------------------------------------------------
{
    // Dans le catalogue déjà chargé : corrigé tout de suite, sans requête.
    let asked = 0;
    const names = createSeriesNames({
        catalog: () => [{ type: 'Series', serverId: 'nas', rawId: 's1', title: 'Northwatch' }],
        clientOf: () => ({ getItemDetails: async () => (asked++, { title: 'x' }) }),
    });
    const list = [ep({ seriesName: 'TITRE DE LA SERIE', subtitle: 'TITRE DE LA SERIE · S01E01' }), ep({ seriesId: 's2', seriesName: 'Le Phare Bleu' })];
    assert.equal(names.fix(list), true);
    assert.equal(list[0].seriesName, 'Northwatch');
    assert.equal(list[0].subtitle, 'Northwatch · S01E01');
    assert.equal(list[1].seriesName, 'Le Phare Bleu', 'un vrai nom ne bouge pas');
    assert.equal(asked, 0);
    // Le rafraîchissement suivant redonne le modèle : corrigé pareil, donc la liste ne « change » pas.
    const again = [ep({ seriesName: 'TITRE DE LA SERIE' })];
    names.fix(again);
    assert.equal(again[0].seriesName, 'Northwatch');
}
{
    // Hors du catalogue : la fiche de la série demandée une fois à Jellyfin, puis TMDB si elle aussi est un modèle.
    let asked = 0;
    let late = 0;
    const names = createSeriesNames({
        catalog: () => [],
        clientOf: () => ({ getItemDetails: async (id) => (asked++, { title: 'Titre de la série', originalTitle: '', tmdbId: id === 's1' ? 1001 : null }) }),
        tmdbSerie: async (id) => (id === 1001 ? { title: 'Veille du Nord' } : null),
        onLate: () => late++,
    });
    const a = ep({ seriesName: 'Titre de la série' });
    const b = ep({ seriesName: 'Titre de la série' });
    assert.equal(names.fix([a, b]), false, 'rien de connu tout de suite');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(a.seriesName, 'Veille du Nord');
    assert.equal(b.seriesName, 'Veille du Nord');
    assert.equal(asked, 1, 'une seule demande par série');
    assert.equal(late, 1, 'la page redessinée une fois');
}
{
    // Serveur injoignable : rien posé, et redemandé la fois suivante.
    let asked = 0;
    const names = createSeriesNames({ clientOf: () => ({ getItemDetails: async () => { asked++; throw new Error('hors ligne'); } }) });
    const a = ep({ seriesName: 'Titre de la série' });
    names.fix([a]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(a.seriesName, 'Titre de la série');
    assert.equal(cardTitle(a), '', 'la carte n’affiche toujours pas le modèle');
    names.fix([a]);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(asked, 2);
}

// --- Les rubriques masquées --------------------------------------------------------------------------------
assert.deepEqual(rowIdentity({ title: 'Épisodes à suivre' }), { id: 'titre:episodes-a-suivre', label: 'Épisodes à suivre' });
assert.deepEqual(rowIdentity({ classes: ['section', 'kvswipe'], title: 'À découvrir' }), { id: 'a-decouvrir', label: 'À découvrir' });
assert.deepEqual(rowIdentity({ classes: ['section', 'home-favs'], title: 'Mes favoris' }), { id: 'favoris', label: 'Mes favoris' });
assert.equal(rowIdentity({ title: 'Parce que tu écoutes Daft Punk' }).id, rowIdentity({ title: 'Parce que tu écoutes Air' }).id, 'une seule rubrique pour tous les artistes');
assert.deepEqual(rowIdentity({ dataId: 'hero', dataLabel: 'À la une', title: '' }), { id: 'hero', label: 'À la une' });
assert.equal(rowIdentity({ title: '  ' }).id, '');
// Une rubrique dont le titre a changé de formulation reste masquée, et « Rétablir » la nomme comme aujourd'hui.
for (const [was, now] of [
    ['Pour vous', 'Pour toi'],
    ['Vos bibliothèques Jellyfin', 'Tes bibliothèques Jellyfin'],
    ['Vos films sur ce PC', 'Tes films sur ce PC'],
    ['Parce que vous écoutez Air', 'Parce que tu écoutes Daft Punk'],
]) assert.equal(rowIdentity({ title: now }).id, rowIdentity({ title: was }).id, now);
assert.equal(rowIdentity({ title: 'Pour toi' }).id, 'titre:pour-vous');
assert.deepEqual(parseHiddenRows('[{"id":"titre:pour-vous","label":"Pour vous"}]'), [{ id: 'titre:pour-vous', label: 'Pour toi' }]);

assert.equal(hiddenRowsKey('u1'), 'kaona:video:hiddenRows:u1');
assert.equal(hiddenRowsKey(''), 'kaona:video:hiddenRows:local');
assert.deepEqual(parseHiddenRows('{oops'), []);
assert.deepEqual(parseHiddenRows('{"id":"x"}'), []);
assert.deepEqual(parseHiddenRows('[{"id":"a","label":"A"},{"id":"a"},{"nope":1},{"id":"b"}]'), [{ id: 'a', label: 'A' }, { id: 'b', label: 'b' }]);

let rows = withHidden([], { id: 'titre:reprendre-la-lecture', label: 'Reprendre la lecture' });
rows = withHidden(rows, { id: 'a-decouvrir', label: 'À découvrir' });
rows = withHidden(rows, { id: 'a-decouvrir', label: 'À découvrir' });
assert.equal(rows.length, 2, 'pas de doublon');
assert.deepEqual(withShown(rows, 'a-decouvrir').map((x) => x.id), ['titre:reprendre-la-lecture']);
assert.deepEqual(withShown(rows), [], 'Tout rétablir');

// Par profil, et un stockage qui refuse ne casse rien.
const mem = new Map();
const store = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
writeHiddenRows('alice', rows, store);
assert.deepEqual(readHiddenRows('alice', store), rows);
assert.deepEqual(readHiddenRows('coco', store), [], 'chaque profil les siennes');
writeHiddenRows('alice', [], store);
assert.equal(mem.size, 0);
const broken = { getItem: () => { throw new Error('interdit'); }, setItem: () => { throw new Error('plein'); }, removeItem: () => {} };
assert.deepEqual(readHiddenRows('alice', broken), []);
writeHiddenRows('alice', rows, broken);

console.log('check-series-title: ok');
