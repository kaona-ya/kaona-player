// « À découvrir » (Kaona Swipe) : la pile, le geste, les mots des cartes, le client kaona-api et les crochets.
// Importé par check.mjs ; se lance aussi seul (node scripts/check-swipe.mjs).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    tmdbImage,
    runtimeLabel,
    cardTrailer,
    normalizeVideoCard,
    normalizeVideoDeck,
    cardMetaLine,
    peekMetaLine,
    countLabel,
    decideGesture,
    dragFace,
    dragTransform,
    throwOf,
    deckState,
    topCard,
    applyGesture,
    undoGesture,
    withServerRemaining,
    keptCount,
    appendDeck,
    wantMore,
    cardsLeft,
    MORE_AT,
    deckKey,
    cardRoute,
} from '../src/app/swipe-core.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Images, durées, bandes-annonces
assert.equal(tmdbImage('/abc.jpg'), 'https://image.tmdb.org/t/p/w342/abc.jpg');
assert.equal(tmdbImage('/abc.jpg', 'w500'), 'https://image.tmdb.org/t/p/w500/abc.jpg');
assert.equal(tmdbImage('https://x.test/p.jpg'), 'https://x.test/p.jpg');
assert.equal(tmdbImage('javascript:alert(1)'), '');
assert.equal(tmdbImage('/../x.jpg'), '');
assert.equal(runtimeLabel(124), '2 h 04');
assert.equal(runtimeLabel(120), '2 h');
assert.equal(runtimeLabel(45), '45 min');
assert.equal(runtimeLabel(null), '');
assert.equal(cardTrailer('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'Drive My Car').videoId, 'dQw4w9WgXcQ');
assert.equal(cardTrailer({ url: 'https://youtu.be/dQw4w9WgXcQ', name: 'Bande-annonce VF' }).name, 'Bande-annonce VF');
assert.equal(cardTrailer({ key: 'dQw4w9WgXcQ', name: 'Teaser' }).videoId, 'dQw4w9WgXcQ');
assert.equal(cardTrailer({ key: 'pas-une-clé' }), null);
assert.equal(cardTrailer('javascript:alert(1)'), null);
assert.equal(cardTrailer(null), null);

// Cartes et paquet
const raw = {
    date: '2026-11-24',
    total: 15,
    remaining: 3,
    cards: [
        { id: 'm:1', kind: 'movie', tmdbId: 1, title: 'Perfect Days', year: 2023, runtime: 124, genres: ['Drame', { name: 'Comédie' }], posterPath: '/p.jpg', synopsis: '  À Tokyo,\n Hirayama…  ', trailer: { url: 'https://youtu.be/dQw4w9WgXcQ' }, onNas: true, jellyfinId: 'abc', why: { text: 'Parce que tu as aimé Paris, Texas', kind: 'journal' } },
        { id: 't:2', kind: 'tv', tmdbId: 2, title: 'Severance', year: 2022, seasons: 2, genres: [], why: 'Noté 5 étoiles par Margot' },
        { id: 'm:1', kind: 'movie', title: 'Doublon' },
        { id: '', title: 'Sans id' },
        null,
        { id: 'm:3', kind: 'movie', tmdbId: 3, title: 'Aftersun' },
    ],
};
const deck = normalizeVideoDeck(raw);
assert.equal(deck.cards.length, 3, 'doublons et cartes vides écartés');
assert.equal(deck.cards[0].synopsis, 'À Tokyo, Hirayama…');
assert.deepEqual(deck.cards[0].genres, ['Drame', 'Comédie']);
assert.equal(deck.cards[0].trailer.videoId, 'dQw4w9WgXcQ');
assert.equal(deck.cards[1].why.text, 'Noté 5 étoiles par Margot');
assert.equal(deck.cards[2].trailer, null);
assert.equal(deck.remaining, 3);
assert.equal(normalizeVideoDeck(null), null);
assert.equal(normalizeVideoDeck({ cards: Array.from({ length: 30 }, (_, i) => ({ id: `m:${i}`, title: `T${i}` })) }).cards.length, 15, '15 cartes au plus');
assert.equal(cardMetaLine(deck.cards[0]), 'Film · 2023 · 2 h 04');
assert.equal(cardMetaLine(deck.cards[1]), 'Série · 2 saisons');
assert.equal(peekMetaLine(deck.cards[0]), '2023 · 2 h 04 · Drame, Comédie');
assert.equal(peekMetaLine(deck.cards[1]), '2022 · 2 saisons');
assert.equal(countLabel(12), '12 à découvrir');
assert.equal(countLabel(0), 'Terminé');
assert.equal(cardRoute(deck.cards[0], 'nas1'), '#/item/nas1/abc');
assert.equal(cardRoute(deck.cards[0], ''), '#/film/1');
assert.equal(cardRoute(deck.cards[1], 'nas1'), '#/serie/2');

// Le geste
const W = 320;
assert.equal(decideGesture({ dx: 2, dy: -1, ms: 120, width: W }), 'tap');
assert.equal(decideGesture({ dx: 2, dy: -1, ms: 900, width: W }), null, 'un appui long immobile n’est pas un toucher');
assert.equal(decideGesture({ dx: 140, dy: 10, ms: 600, width: W }), 'keep');
assert.equal(decideGesture({ dx: -140, dy: 10, ms: 600, width: W }), 'skip');
assert.equal(decideGesture({ dx: 60, dy: 0, ms: 80, width: W }), 'keep', 'un jeté vif suffit');
assert.equal(decideGesture({ dx: 60, dy: 0, ms: 600, width: W }), null, 'trop court et trop lent : la carte revient');
assert.equal(decideGesture({ dx: 20, dy: -90, ms: 400, width: W }), 'peek');
assert.equal(decideGesture({ dx: 20, dy: -50, ms: 400, width: W }), null);
assert.equal(decideGesture({ dx: 30, dy: 120, ms: 100, width: W }), null, 'vers le bas : rien');
const f0 = dragFace(0, 0, W);
assert.deepEqual([f0.content, f0.keep, f0.skip, f0.peek, f0.crossed], [1, 0, 0, 0, false]);
const fk = dragFace(120, 0, W);
assert.equal(fk.content, 0);
assert.equal(fk.keep, 1);
assert.equal(fk.crossed, true);
assert.equal(fk.action, 'keep');
const fs2 = dragFace(-45, 0, W);
assert.equal(fs2.skip, 0.5);
assert.equal(fs2.crossed, false);
assert.equal(dragFace(5, -80, W).action, 'peek');
assert.ok(dragTransform(32, -10, W).includes('rotateY(-2.2deg)'));
assert.ok(throwOf('keep', 0).transform.startsWith('translate3d(130%'));
assert.ok(throwOf('skip', 3).transform.startsWith('translate3d(-130%'));
assert.ok(throwOf('skip', 3).ms < throwOf('skip', 0).ms, 'plus vif, plus court');

// La pile : garder, passer, annuler, le reste du serveur
let s = deckState(deck);
assert.equal(topCard(s).id, 'm:1');
s = applyGesture(s, 'keep');
s = applyGesture(s, 'skip');
assert.equal(topCard(s).id, 'm:3');
assert.equal(s.remaining, 1);
assert.equal(keptCount(s), 1);
let u = undoGesture(s);
assert.deepEqual(u.undone, { id: 't:2', action: 'skip', index: 1 });
assert.equal(topCard(u.state).id, 't:2');
assert.equal(u.state.remaining, 2);
s = applyGesture(applyGesture(u.state, 'keep'), 'keep');
assert.equal(topCard(s), null);
assert.equal(applyGesture(s, 'keep'), s, 'pile vide : rien');
assert.equal(applyGesture(deckState(deck), 'peek').index, 0, 'l’aperçu ne fait pas avancer la pile');
assert.equal(undoGesture(deckState(deck)).undone, null);
assert.equal(withServerRemaining(deckState(deck), 9).remaining, 9);
assert.equal(withServerRemaining(deckState(deck), 0).remaining, 3, 'jamais sous les cartes encore là');
assert.equal(withServerRemaining(deckState(deck), undefined).remaining, 3);
assert.equal(deckKey('jf1', new Date(2026, 10, 24, 23, 59)), 'jf1|2026-11-24');
assert.notEqual(deckKey('jf1', new Date(2026, 10, 25, 0, 1)), deckKey('jf1', new Date(2026, 10, 24, 23, 59)), 'un nouveau paquet le lendemain');
assert.notEqual(deckKey('nora'), deckKey('lucas'), 'un paquet par profil');

// Le lot de plus (30 nov., le swipe qui apprend) : demandé à MORE_AT cartes du bout, seules les nouvelles cartes
// ajoutées, ce qu'on a fait gardé ; un serveur d'avant (le même paquet) n'ajoute rien.
{
    const mk = (ids) => ({ date: 'd', total: ids.length, remaining: ids.length, cards: ids.map((id) => ({ id: `movie:${id}`, title: `F${id}` })) });
    let s = deckState(mk([1, 2, 3, 4, 5]));
    assert.equal(wantMore(s), false);
    s = applyGesture(applyGesture(s, 'keep'), 'skip');
    assert.equal(cardsLeft(s), MORE_AT);
    assert.equal(wantMore(s), true);
    assert.equal(wantMore(deckState(mk([]))), false, 'un paquet vide : rien à demander');
    const same = appendDeck(s, mk([1, 2, 3, 4, 5]));
    assert.equal(same.added, 0, 'serveur d’avant : rien de nouveau');
    assert.equal(same.state, s);
    const r = appendDeck(s, { total: 10, cards: [...mk([3, 4, 5]).cards, ...mk([6, 7]).cards] });
    assert.equal(r.added, 2);
    assert.deepEqual(r.state.cards.map((c) => c.id), ['movie:1', 'movie:2', 'movie:3', 'movie:4', 'movie:5', 'movie:6', 'movie:7']);
    assert.equal(r.state.index, 2);
    assert.equal(r.state.history.length, 2, 'annuler reste possible');
    assert.equal(r.state.remaining, 5);
    assert.equal(undoGesture(r.state).state.index, 1);
    const swipeJs = fs.readFileSync(path.join(__dirname, '../src/app/swipe-video.js'), 'utf8');
    assert.ok(swipeJs.includes("swipeDeck('video', tok(), { more: true, have: cardsLeft(state) })"));
}

// Le client kaona-api : le paquet (404 = null), le geste, le jeton Jellyfin
{
    const calls = [];
    let deckStatus = 200;
    const fakeFetch = async (url, init = {}) => {
        calls.push({ url, method: init.method || 'GET', headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
        const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
        if (url.startsWith('https://api.test/v1/swipe/paquet')) return deckStatus === 200 ? json(200, raw) : json(deckStatus, { error: 'x' });
        if (url === 'https://api.test/v1/swipe/geste') return json(200, { ok: true, remaining: 2 });
        return json(404, { error: 'introuvable' });
    };
    const kc = createKaonaClient({ db: { settings: { get: async () => null, set: async () => {} } }, baseUrl: 'https://api.test', fetchImpl: fakeFetch });
    assert.equal(await kc.swipeDeck('video', 'jf'), null, 'sans session : rien');
    assert.equal(calls.length, 0);
    await kc.setRawSession({ token: 'tok', user: { id: 'u1', handle: 'lucas' } });
    const d = await kc.swipeDeck('video', 'jf-token');
    assert.equal(d.cards.length, 6);
    assert.equal(calls[0].url, 'https://api.test/v1/swipe/paquet?mode=video');
    assert.equal(calls[0].headers['X-Jellyfin-Token'], 'jf-token');
    assert.equal(calls[0].headers.Authorization, 'Bearer tok');
    const g = await kc.swipeGesture('video', 'm:1', 'keep', 'jf-token');
    assert.equal(g.remaining, 2);
    assert.deepEqual([calls[1].method, calls[1].body], ['POST', { mode: 'video', id: 'm:1', action: 'keep' }]);
    // Un lot de plus (30 nov.) : more=1 et ce que l'appli a encore.
    await kc.swipeDeck('video', 'jf-token', { more: true, have: 2 });
    assert.equal(calls[2].url, 'https://api.test/v1/swipe/paquet?mode=video&more=1&have=2');
    deckStatus = 404;
    assert.equal(await kc.swipeDeck('video', 'jf-token'), null, '404 : pas encore en service, la rubrique se cache');
    deckStatus = 500;
    await assert.rejects(kc.swipeDeck('video', 'jf-token'));
}

// Les crochets : la rubrique avant l'étagère de « Mes demandes », pas sur la télé ; le CSS par main.js.
{
    const appJs = fs.readFileSync(path.join(__dirname, '../src/app/app.js'), 'utf8');
    const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
    assert.ok(mainJs.includes("import './app/swipe-video.css';"));
    const hook = appJs.indexOf('if (!platform.tv) { const disc = videoSwipe.section(); if (disc) main.append(disc); }');
    const shelf = appJs.indexOf("const shelf = h('div', { class: 'home-shelf'");
    assert.ok(hook > 0 && shelf > hook && shelf - hook < 400, 'À découvrir juste au-dessus de Mes demandes');
    assert.ok(appJs.includes('openTrailer: (t, title) => openTrailerModal(t, title)'));
}

console.log('✓ À découvrir (Kaona Swipe) : cartes, geste (garder, passer, aperçu, toucher), pile et annulation, client kaona-api (404 = caché), crochets');
