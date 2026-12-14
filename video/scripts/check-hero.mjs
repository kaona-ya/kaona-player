// Le carrousel « À la une » de l'accueil : films et séries à parts égales (hero-mix.js).
// Importé par check.mjs ; se lance aussi seul (node scripts/check-hero.mjs).

import assert from 'node:assert/strict';
import { heroKind, heroRing, balancedSample } from '../src/app/hero-mix.js';

const film = (n) => ({ id: `f${n}`, type: 'Movie', title: `Film ${n}` });
const serie = (n) => ({ id: `s${n}`, type: 'Series', title: `Série ${n}` });
const ep = (n) => ({ id: `e${n}`, type: 'Episode', seriesId: `s${n}`, title: `Épisode ${n}` });

assert.equal(heroKind(film(1)), 'film');
assert.equal(heroKind(serie(1)), 'series');
assert.equal(heroKind(ep(1)), 'series');
assert.equal(heroKind({ type: 'Video' }), 'film');

// La réserve telle que l'accueil la construit : « À suivre » et les ajouts récents (séries) d'abord, les films loin derrière.
const pool = [ep(1), ep(2), ep(3), serie(4), serie(5), serie(6), serie(7), serie(8), serie(9), film(1), film(2), film(3), film(4), film(5)];
const kinds = (r) => r.map(heroKind);
for (let turn = 0; turn < 30; turn++) {
    const r = heroRing(pool, turn, 8);
    assert.equal(r.length, 8);
    assert.equal(kinds(r).filter((k) => k === 'film').length, 4, `tour ${turn} : quatre films sur huit`);
    for (let k = 1; k < r.length; k++) assert.notEqual(heroKind(r[k]), heroKind(r[k - 1]), `tour ${turn} : en alternance`);
    assert.equal(new Set(r.map((i) => i.id)).size, 8, 'pas de doublon');
}
assert.equal(heroKind(heroRing(pool, 0)[0]), 'film');
assert.equal(heroKind(heroRing(pool, 1)[0]), 'series');
assert.notEqual(heroRing(pool, 0)[0].id, heroRing(pool, 2)[0].id, 'un autre titre à la visite suivante');
// Un côté qui manque : l'autre complète.
assert.deepEqual(kinds(heroRing([film(1), serie(1), serie(2), serie(3), serie(4), serie(5), serie(6), serie(7)], 0, 8)), ['film', 'series', 'series', 'series', 'series', 'series', 'series', 'series']);
assert.equal(heroRing([serie(1), serie(2)], 3, 8).length, 2);
assert.deepEqual(heroRing([], 0), []);
assert.deepEqual(heroRing(null, 0), []);

// Le tirage du catalogue : moitié films, moitié séries.
let seed = 1;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const catalog = [...Array.from({ length: 50 }, (_, i) => serie(i)), ...Array.from({ length: 6 }, (_, i) => film(i))];
const s8 = balancedSample(catalog, 8, rand);
assert.equal(s8.length, 8);
assert.equal(kinds(s8).filter((k) => k === 'film').length, 4);
assert.equal(kinds(balancedSample([film(1), ...Array.from({ length: 20 }, (_, i) => serie(i))], 8, rand)).filter((k) => k === 'film').length, 1);
assert.equal(balancedSample([film(1), film(2)], 8, rand).length, 2);

console.log('✓ À la une : films et séries en alternance, à parts égales, tirage du catalogue équilibré');
