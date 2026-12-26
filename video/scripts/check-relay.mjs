// Les sources de démonstration et le relais de la base de films : leurs adresses ne sont jamais dans le code
// (configuration), un relais absent n'est pas une erreur, les clips n'acceptent que des adresses https.

import assert from 'node:assert/strict';
import { createMovieRelay, resolveMovieRelayUrl } from '../src/sources/movie-relay.js';
import { clipSpecs, loadDemoClipSpecs, shuffledClips } from '../src/sources/demo-clips.js';
import { loadAppConfig, resetAppConfig } from '../src/sources/app-config.js';
import { createDemoClient, createDemoItem } from '../src/sources/demo.js';

const json = (body, status = 200) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

{
    // Pas d'adresse : le relais n'est pas configuré, et ne répond rien (jamais une erreur).
    const none = createMovieRelay({});
    assert.equal(none.configured, false);
    assert.equal(await none.search({ q: 'x' }), null);
    assert.equal(await none.film(1), null);
    // Une adresse non https est ignorée.
    assert.equal(createMovieRelay({ url: 'http://relay.example.com' }).configured, false);
}

{
    const calls = [];
    const relay = createMovieRelay({ url: 'https://relay.example.com/', fetchImpl: async (u) => { calls.push(u); return { ok: true, status: 200, json: async () => ({ results: [{ tmdbId: 1 }], title: 'T' }) }; } });
    assert.equal(relay.configured, true);
    await relay.search({ q: 'alien', type: 'movie', genre: '' });
    assert.equal(calls[0], 'https://relay.example.com/search?q=alien&type=movie');
    const f = await relay.film(42);
    assert.equal(calls[1], 'https://relay.example.com/film/42');
    assert.equal(f.nas.status, 'absent', 'a sheet from the relay is on no server of one’s own');
    assert.deepEqual(f.cast, []);
}

{
    // Un relais qui n'existe pas (404) ou qui tombe : null, puis plus de requête pendant une minute.
    let n = 0;
    const relay = createMovieRelay({ url: 'https://relay.example.com', fetchImpl: async () => { n++; return { ok: false, status: 404, json: async () => null }; } });
    assert.equal(await relay.search({ q: 'a' }), null);
    assert.equal(await relay.search({ q: 'ab' }), null);
    assert.equal(n, 1);
    // 429 : une limite, dite comme telle.
    const limited = createMovieRelay({ url: 'https://relay.example.com', fetchImpl: json({}, 429) });
    assert.equal((await limited.search({ q: 'ab' })).limited, true);
}

{
    // L'adresse du relais : le réglage, sinon la configuration publique de kaona-api (https seulement).
    resetAppConfig();
    assert.equal(await resolveMovieRelayUrl({ setting: 'https://mine.example.com/' }), 'https://mine.example.com');
    const cfg = await loadAppConfig({ apiBase: 'https://api.example.com', fetchImpl: json({ movieRelayUrl: 'https://r.example.com/', demoVideoUrl: 'http://clear.example.com' }) });
    assert.equal(cfg.movieRelayUrl, 'https://r.example.com');
    assert.equal(cfg.demoVideoUrl, '', 'an address that is not https is dropped');
    resetAppConfig();
    assert.deepEqual(await loadAppConfig({ apiBase: 'https://api.example.com', fetchImpl: json({}, 500) }), {});
    resetAppConfig();
}

{
    // Les clips : https seulement, un identifiant et un titre, lus dans le lecteur comme un film de la démo.
    const specs = clipSpecs({ clips: [
        { id: 'a-1', title: 'Clip A', video: 'https://media.example.com/a.mp4', poster: 'https://media.example.com/a.jpg', durationSec: 200, kind: 'clip', artist: 'Artiste' },
        { id: 'b', title: 'Sans https', video: 'http://media.example.com/b.mp4' },
        { id: '', title: 'Sans id', video: 'https://media.example.com/c.mp4' },
    ] });
    assert.equal(specs.length, 1);
    assert.equal(specs[0].streamUrl, 'https://media.example.com/a.mp4');
    const items = specs.map(createDemoItem);
    const client = createDemoClient({ clips: items });
    const list = await client.getItems({ includeItemTypes: 'Movie' });
    assert.ok(list.some((x) => x.rawId === 'clip-a-1'), 'the clip is in the demo catalogue');
    assert.deepEqual(await loadDemoClipSpecs({ url: 'http://x.example.com' }), []);
    assert.deepEqual(await loadDemoClipSpecs({ url: 'https://x.example.com', fetchImpl: async () => { throw new Error('down'); } }), []);
    // Un ordre mélangé à chaque démarrage, sauf « shuffle »: false ; rien ne se perd ni ne se double.
    const six = { clips: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id, title: 'Clip ' + id, video: `https://media.example.com/${id}.mp4` })) };
    const served = (m) => async () => ({ ok: true, json: async () => m });
    const mixed = await loadDemoClipSpecs({ url: 'https://x.example.com', fetchImpl: served(six), random: () => 0 });
    assert.deepEqual(mixed.map((c) => c.rawId), ['clip-b', 'clip-c', 'clip-d', 'clip-e', 'clip-f', 'clip-a']);
    const kept = await loadDemoClipSpecs({ url: 'https://x.example.com', fetchImpl: served({ ...six, shuffle: false }), random: () => 0 });
    assert.deepEqual(kept.map((c) => c.rawId), ['clip-a', 'clip-b', 'clip-c', 'clip-d', 'clip-e', 'clip-f']);
    assert.deepEqual(shuffledClips([1, 2, 3, 4, 5]).sort(), [1, 2, 3, 4, 5]);
}

{
    // Les films de la démo : décidé une fois (première installation), « Masquer » tient ; sans relais, aucune carte ;
    // une fiche absente du relais est laissée de côté ; la bande-annonce s'ouvre sur sa page https.
    const F = await import('../src/sources/demo-films.js');
    assert.deepEqual(F.DEMO_FILM_IDS, [603, 194, 77338, 508442, 5915, 157336]);
    const store = () => { const m = new Map(); return { settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, v); } } }; };
    const fresh = store();
    assert.equal(await F.demoFilmsOn({ db: fresh, firstRun: true }), true, 'première installation : affichée');
    assert.equal(await F.demoFilmsOn({ db: fresh, firstRun: false }), true, 'décidé une fois, gardé');
    await F.hideDemoFilms(fresh);
    assert.equal(await F.demoFilmsOn({ db: fresh, firstRun: true }), false, 'masquée : le reste');
    const updated = store();
    assert.equal(await F.demoFilmsOn({ db: updated, firstRun: false }), false, 'une installation qui a déjà ses vidéos : jamais');
    assert.equal(await F.demoFilmsOn({ db: updated, firstRun: true }), false);
    assert.deepEqual(await F.loadDemoFilms({ relay: createMovieRelay({}) }), [], 'sans relais : aucune carte');
    const relay = { configured: true, film: async (id) => (id === 194 ? null : id === 5915 ? Promise.reject(new Error('down')) : { tmdbId: id, title: 'Film ' + id, year: 2001, posterPath: id === 603 ? '/abc.jpg' : 'http://bad' }) };
    const cards = await F.loadDemoFilms({ relay });
    assert.deepEqual(cards.map((c) => c.tmdbId), [603, 77338, 508442, 157336], 'les fiches absentes sont laissées de côté, l’ordre gardé');
    assert.equal(cards[0].posterPath, '/abc.jpg');
    assert.equal(cards[1].posterPath, '', 'un chemin d’affiche inattendu est ignoré');
    assert.equal(F.trailerPage({ url: 'https://www.youtube.com/watch?v=abcdefghijk' }), 'https://www.youtube.com/watch?v=abcdefghijk');
    assert.equal(F.trailerPage({ url: 'javascript:alert(1)' }), '');
    assert.equal(F.trailerPage(null), '');
    // Une fiche du relais : sa bande-annonce par trailerButton (page officielle), jamais la fenêtre intégrée.
    const appJs = (await import('node:fs')).readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    // Le logo TMDB, sous l'avis, dans la section de la rangée : masqué avec elle.
    const rowFn = appJs.slice(appJs.indexOf('function demoFilmsRow'), appJs.indexOf('function trailerButton'));
    assert.ok(/class: 'tmdb-logo/.test(rowFn) && rowFn.indexOf('tmdb-logo') > rowFn.indexOf('tmdb-notice'), 'le logo TMDB suit l’avis, dans la rangée');
    assert.ok((await import('node:fs')).existsSync(new URL('../src/assets/tmdb-logo.svg', import.meta.url)), 'le fichier officiel du logo TMDB');
    assert.equal((appJs.match(/actions\.append\(trailerButton\(trailer, f\.title, fromRelay\)\)/g) || []).length, 2, 'fiche film et fiche série');
    assert.ok(!/openTrailerModal\(trailer, f\.title\)\)/.test(appJs.replace(/function trailerButton[\s\S]*?\n    }\n/, '')), 'plus d’appel direct à la fenêtre depuis les fiches');
}

console.log('  ok   demo sources and film relay: addresses from configuration, a missing relay is quiet, clips only over https');
