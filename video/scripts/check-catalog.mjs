// Le catalogue Vidéo (des milliers de films et de séries) : lu en entier, par pages, avec
// les seuls champs des cartes ; les titres du catalogue redemandent leur fiche avant d'être lus ; les jaquettes à
// la taille de la carte ; la grille dessinée par morceaux.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
    createJellyfinClient,
    catalogStarts,
    needsFullItem,
    sizedPosterUrl,
    posterKey,
    posterSrcset,
    CATALOG_FIELDS,
    CATALOG_PAGE,
    POSTER_STEPS,
} from '../src/sources/jellyfin.js';
import { appendInChunks } from '../src/app/catalog-grid.js';
import { createPosterSizer, supportsAutoSizes } from '../src/app/poster-size.js';

// --- Les pages ---
assert.deepEqual(catalogStarts(2340, 500, 500), [500, 1000, 1500, 2000]);
assert.deepEqual(catalogStarts(500, 500, 500), []);
assert.deepEqual(catalogStarts(81, 500, 81), [], 'une première page courte : tout est là');
assert.deepEqual(catalogStarts(1001, 500, 500), [500, 1000]);
assert.deepEqual(catalogStarts(0, 500, 0), []);
assert.deepEqual(catalogStarts(2340, 500, 300), [], 'le serveur a rendu moins que demandé : pas de page de plus');

// Les champs : rien de ce qui coûtait (People : l'essentiel du temps de lecture), ce qu'il faut aux cartes, tris et filtres.
for (const heavy of ['People', 'Chapters', 'Trickplay', 'MediaStreams', 'Studios']) {
    assert.ok(!CATALOG_FIELDS.split(',').includes(heavy), `${heavy} n'est pas demandé au catalogue`);
}
for (const needed of ['MediaSources', 'Genres', 'ProductionYear', 'ProviderIds', 'ProductionLocations', 'Tags', 'DateCreated', 'Overview', 'CommunityRating']) {
    assert.ok(CATALOG_FIELDS.split(',').includes(needed), `${needed} reste demandé`);
}

// --- getCatalog contre un faux Jellyfin de 1 234 titres ---
const TOTAL = 1234;
const fakeItems = Array.from({ length: TOTAL }, (_, i) => ({
    Id: `id${String(i).padStart(5, '0')}`,
    Name: `Film ${i}`,
    Type: i % 10 === 0 ? 'Series' : 'Movie',
    ImageTags: { Primary: `tag${i}` },
    MediaSources: [{ Id: `ms${i}`, MediaStreams: [{ Type: 'Video', Width: 3840, Height: 2160, VideoRangeType: i % 3 === 0 ? 'DOVIWithHDR10' : 'SDR', DvProfile: i % 3 === 0 ? 8 : undefined }, { Type: 'Audio', Codec: 'truehd', Language: 'fre' }] }],
}));
const calls = [];
let inFlight = 0;
let maxInFlight = 0;
const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight -= 1;
    const start = Number(u.searchParams.get('StartIndex')) || 0;
    const limit = Number(u.searchParams.get('Limit'));
    return { ok: true, status: 200, json: async () => ({ Items: fakeItems.slice(start, start + limit), TotalRecordCount: TOTAL }) };
};
const client = createJellyfinClient({ id: 'srv', name: 'Jellyfin', url: 'http://nas:8096', token: 'jeton', userId: 'u1', fetchImpl });
let firstPage = null;
const list = await client.getCatalog({ includeItemTypes: 'Movie,Series', pageSize: 100, parallel: 3, onFirstPage: (items) => (firstPage = items) });
assert.equal(list.length, TOTAL, 'tout le catalogue, sans limite');
assert.deepEqual(list.map((x) => x.rawId), fakeItems.map((x) => x.Id), 'dans l’ordre du serveur, sans doublon');
assert.equal(firstPage.length, 100, 'la première page arrive à part');
assert.equal(calls.length, Math.ceil(TOTAL / 100), 'une requête par page');
assert.ok(maxInFlight <= 3, `au plus 3 pages à la fois (${maxInFlight})`);
for (const u of calls) {
    assert.equal(u.searchParams.get('Fields'), CATALOG_FIELDS);
    assert.equal(u.searchParams.get('IncludeItemTypes'), 'Movie,Series');
    assert.equal(u.searchParams.get('Limit'), '100');
}
assert.deepEqual(calls.map((u) => Number(u.searchParams.get('StartIndex'))).sort((a, b) => a - b), Array.from({ length: 13 }, (_, k) => k * 100));
assert.ok(list.every((x) => x.partial === true), 'les titres du catalogue sont marqués partiels');
assert.equal(list[0].dvProfile, 'P8', 'les formats viennent de MediaSources');
assert.equal(list[0].resolution.includes('4K'), true);
assert.ok(list[0].posterUrl.includes('maxWidth=600') && list[0].posterUrl.includes('tag=tag0'));
// Une page par défaut : CATALOG_PAGE titres.
calls.length = 0;
await client.getCatalog({ parentId: 'lib1' });
assert.equal(calls[0].searchParams.get('Limit'), String(CATALOG_PAGE));
assert.equal(calls[0].searchParams.get('ParentId'), 'lib1');

// --- Lire un titre du catalogue : sa fiche entière d'abord ---
assert.equal(needsFullItem(list[0]), true, 'partiel : la fiche est redemandée');
assert.equal(needsFullItem({ audioTracks: [] }), false, 'une fiche entière se lit telle quelle');
assert.equal(needsFullItem({}), true, 'sans pistes : la fiche est redemandée');
assert.equal(needsFullItem(null), false);
const appSrc = fs.readFileSync(fileURLToPath(new URL('../src/app/app.js', import.meta.url)), 'utf8');
assert.ok(!/!item\.audioTracks\)/.test(appSrc), 'app.js : plus de garde « !item.audioTracks » qui laisserait passer un titre partiel');
assert.ok((appSrc.match(/needsFullItem\(item\)/g) || []).length >= 4, 'app.js : lecture, reprise et téléchargements passent par needsFullItem');
assert.ok(!/getItems\(\{[^}]*limit: 2000/.test(appSrc), 'app.js : plus de catalogue coupé à 2 000 titres');
assert.ok(!/getItems\(\{\s*parentId[^}]*limit: (180|200)/.test(appSrc), 'app.js : plus de bibliothèque coupée à 200 titres');

// --- Les jaquettes à la taille de la carte ---
const jfPoster = 'http://nas:8096/Items/abc/Images/Primary?tag=t1&maxWidth=600&quality=90';
assert.equal(sizedPosterUrl(jfPoster, 320), 'http://nas:8096/Items/abc/Images/Primary?tag=t1&maxWidth=320&quality=90', 'la qualité et l’étiquette restent');
assert.equal(posterKey(sizedPosterUrl(jfPoster, 240)), posterKey(jfPoster), 'la même image à une autre largeur');
assert.notEqual(posterKey('http://nas:8096/Items/xyz/Images/Primary?tag=t1&maxWidth=600&quality=90'), posterKey(jfPoster));
const tmdb = 'https://image.tmdb.org/t/p/w500/abc.jpg';
assert.equal(sizedPosterUrl(tmdb, 240), tmdb, 'une affiche de TMDB reste telle quelle');
assert.equal(posterSrcset(tmdb), '');
const set = posterSrcset(jfPoster);
assert.equal(set.split(', ').length, POSTER_STEPS.length);
assert.ok(set.startsWith('http://nas:8096/Items/abc/Images/Primary?tag=t1&maxWidth=240&quality=90 240w'));
assert.ok(appSrc.includes('createPosterSizer()'), 'app.js : les jaquettes passent par poster-size.js');

// --- La largeur des jaquettes : Chromium la lit lui-même, WebKit (iPhone, Mac) la fait lire ---
assert.equal(supportsAutoSizes('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'), true);
assert.equal(supportsAutoSizes('Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36'), true);
assert.equal(supportsAutoSizes('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'), false, 'Chromium trop ancien');
assert.equal(supportsAutoSizes('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'), false, 'iPhone');
assert.equal(supportsAutoSizes('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)'), false, 'Mac');
function fakeImg(width = 0, connected = false) {
    const attrs = {};
    return {
        attrs,
        isConnected: connected,
        width,
        setAttribute(k, v) { attrs[k] = String(v); },
        removeAttribute(k) { delete attrs[k]; },
        getBoundingClientRect() { return { width: this.width }; },
        parentElement: null,
    };
}
// Chromium : sizes="auto", tout de suite.
{
    const set = createPosterSizer({ autoSizes: true, makeObserver: null });
    const img = fakeImg();
    set(img, jfPoster);
    assert.equal(img.attrs.sizes, 'auto');
    assert.ok(img.attrs.srcset.includes('maxWidth=240&quality=90 240w'));
    assert.equal(img.attrs.src, jfPoster, 'src reste l’adresse d’origine (repli)');
}
// WebKit : rien avant l'approche de l'écran, puis la largeur mesurée.
{
    let cb = null;
    const watched = [];
    const set = createPosterSizer({ autoSizes: false, makeObserver: (f, opts) => { cb = f; assert.ok(opts.rootMargin); return { observe: (el) => watched.push(el), unobserve: (el) => watched.splice(watched.indexOf(el), 1) }; } });
    const img = fakeImg(0, false);
    set(img, jfPoster);
    assert.equal(img.attrs.src, undefined, 'pas d’adresse avant de connaître la largeur');
    assert.equal(watched.length, 1);
    img.isConnected = true;
    img.width = 110.4; // une carte de l'iPhone
    cb([{ isIntersecting: true, target: img }]);
    assert.equal(img.attrs.sizes, '111px', 'la largeur dessinée, arrondie au-dessus');
    assert.ok(img.attrs.srcset.includes('400w'));
    assert.equal(img.attrs.src, jfPoster);
    assert.equal(watched.length, 0, 'plus observée ensuite');
    // Une jaquette remplacée alors qu'elle est déjà dessinée : mesurée tout de suite.
    const other = 'http://nas:8096/Items/zzz/Images/Primary?tag=t2&maxWidth=600&quality=90';
    set(img, other);
    assert.equal(img.attrs.src, other);
    assert.equal(img.attrs.sizes, '111px');
    // Une affiche de TMDB : telle quelle, sans srcset.
    set(img, tmdb);
    assert.equal(img.attrs.src, tmdb);
    assert.equal(img.attrs.srcset, undefined);
    assert.equal(img.attrs.sizes, undefined);
    // Deux adresses avant l'arrivée à l'écran : la dernière gagne, une seule observation.
    const late = fakeImg(0, false);
    set(late, jfPoster);
    set(late, other);
    assert.equal(watched.length, 1);
    late.width = 159;
    cb([{ isIntersecting: true, target: late }]);
    assert.equal(late.attrs.src, other);
    // Sans largeur lisible (cadre masqué) : l'adresse d'origine, comme avant.
    const hidden = fakeImg(0, false);
    set(hidden, jfPoster);
    cb([{ isIntersecting: true, target: hidden }]);
    assert.equal(hidden.attrs.src, jfPoster);
    assert.equal(hidden.attrs.srcset, undefined);
}
// WebKit sans IntersectionObserver : l'adresse d'origine.
{
    const set = createPosterSizer({ autoSizes: false, makeObserver: null });
    const img = fakeImg();
    set(img, jfPoster);
    assert.equal(img.attrs.src, jfPoster);
    assert.equal(img.attrs.srcset, undefined);
}

// --- La grille par morceaux ---
const queue = [];
const schedule = (fn) => queue.push(fn);
const box = { isConnected: true, kids: [], append(...c) { this.kids.push(...c); } };
const items = Array.from({ length: 1000 }, (_, i) => i);
let done = false;
appendInChunks(box, items, (x) => `carte ${x}`, { first: 120, step: 200, schedule, onDone: () => (done = true) });
assert.equal(box.kids.length, 120, 'les premières cartes tout de suite');
assert.equal(queue.length, 1);
while (queue.length) queue.shift()();
assert.equal(box.kids.length, 1000, 'puis toutes les autres');
assert.equal(box.kids[999], 'carte 999');
assert.equal(done, true);
const box2 = { isConnected: true, kids: [], append(...c) { this.kids.push(...c); } };
appendInChunks(box2, items, (x) => x, { first: 50, step: 100, schedule });
box2.isConnected = false; // la page a changé
while (queue.length) queue.shift()();
assert.equal(box2.kids.length, 50, 'une grille quittée n’est pas continuée');
const box3 = { isConnected: true, kids: [], append(...c) { this.kids.push(...c); } };
const stop = appendInChunks(box3, items, (x) => x, { first: 50, step: 100, schedule });
stop(); // un nouveau tri redessine la grille
while (queue.length) queue.shift()();
assert.equal(box3.kids.length, 50, 'une grille remplacée s’arrête');
const box4 = { isConnected: true, kids: [], append(...c) { this.kids.push(...c); } };
appendInChunks(box4, [1, 2, 3], (x) => x, { first: 120, schedule });
assert.equal(box4.kids.length, 3);
assert.equal(queue.length, 0, 'une petite grille d’un coup');

console.log('check-catalog : catalogue par pages, titres partiels, jaquettes à la taille, grille par morceaux — OK');
