// Les sources de démonstration et le relais de la base de films : leurs adresses ne sont jamais dans le code
// (configuration), un relais absent n'est pas une erreur, les clips n'acceptent que des adresses https.

import assert from 'node:assert/strict';
import { createMovieRelay, resolveMovieRelayUrl } from '../src/sources/movie-relay.js';
import { clipSpecs, loadDemoClipSpecs } from '../src/sources/demo-clips.js';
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
}

console.log('  ok   demo sources and film relay: addresses from configuration, a missing relay is quiet, clips only over https');
