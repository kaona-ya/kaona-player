// The mixes made at night by kaona-api (src/app/prepared-mixes.js, kaona-api
// mixes.js): today's taken at once, found from their account references
// and snapshots, without a search; another day's, or too short, and the
// device makes its own (radio.js). The pool of his playlists goes to the
// account once a day, references only. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createPreparedMixes, slimSnapshot } from '../src/app/prepared-mixes.js';
import { createRadio } from '../src/app/radio.js';
import { registerHooks } from 'node:module';
import { createKaonaClient } from '../src/kaona-client/index.js';

const today = () => Math.floor(Date.now() / 86400000);
const memDb = () => {
    const store = new Map();
    return { store, settings: { get: async (k, d) => (store.has(k) ? structuredClone(store.get(k)) : d), set: async (k, v) => { store.set(k, structuredClone(v)); } } };
};

// A library that knows the account source `src:jf` as its server `s1`.
function fakeLibrary() {
    const tracks = new Map();
    const adopted = [];
    return {
        tracks, adopted,
        servers: [{ id: 'sc1', kind: 'soundcloud' }],
        clientOf: () => ({ songsFrom: (list) => list.map((t) => ({ id: `soundcloud:tracks:${t.id}`, title: t.title, artist: t.user.username, access: 'playable', createdAt: Date.now() - 86400000 })) }),
        adoptSongs: (serverId, songs) => songs.map((s) => { const id = `sub:${serverId}:${s.id}`; tracks.set(id, { ...s, id }); return id; }),
        idFromRef: (ref) => (ref.startsWith('src:jf:') ? 'sub:s1:' + ref.slice(7) : null),
        portableRef: (id) => (id.startsWith('sub:s1:') ? 'src:jf:' + id.slice(7) : id.startsWith('local:') ? id : null),
        getTrackSync: (id) => tracks.get(id) || null,
        adoptSnapshot: (id, s) => { adopted.push(id); const t = { ...s, id }; tracks.set(id, t); return t; },
        trackSnapshot: (id) => tracks.get(id) || null,
        artists: () => [],
        recentPlays: async () => [],
        serverPlaylists: () => [],
    };
}
const refs = (n, from = 0) => Array.from({ length: n }, (_, i) => `src:jf:${from + i}`);
const snaps = (list) => Object.fromEntries(list.map((r) => [r, { title: 'T ' + r, artist: 'A ' + r }]));

// The two screens import views.js (and its CSS): a stand-in, as check-releases-top.mjs does.
let hooked = false;
async function screens() {
    if (!hooked) {
        hooked = true;
        registerHooks({
            resolve(specifier, ctx, next) {
                if (specifier === './views.js' && /\/src\/app\/(releases|top)-view\.js$/.test(ctx.parentURL || '')) return { url: 'data:text/javascript,export function trackRows() {} export default "";', shortCircuit: true };
                return next(specifier, ctx);
            },
            load(url, ctx, next) {
                if (/\.(css|png)$/.test(url)) return { format: 'module', shortCircuit: true, source: 'export default "";' };
                return next(url, ctx);
            },
        });
    }
    const [top, releases] = await Promise.all([import('../src/app/top-view.js'), import('../src/app/releases-view.js')]);
    return { ...top, ...releases };
}

export async function preparedMixesTests(test) {
    const { matchTop, forgottenClassics, newReleases } = await screens();
    await test('prepared mixes: today\'s Mix du jour from its references, without a search', async () => {
        const library = fakeLibrary();
        // Thirty at least (17 Nov.: eleven was too few; under that the device makes its own).
        const daily = refs(40);
        let asked = 0;
        const kaona = { isSignedIn: () => true, mixes: async () => { asked++; return { day: today(), mixes: { daily: { day: today(), refs: [...daily, 'src:other:1'], snapshots: snaps(daily) } }, pool: { count: 100, updatedAt: Date.now() } }; } };
        const prepared = createPreparedMixes({ kaona, library, db: memDb() });
        const ids = await prepared.daily();
        assert.equal(ids.length, 40, 'a source not on this device left out');
        assert.equal(ids[0], 'sub:s1:0');
        assert.equal(library.getTrackSync('sub:s1:3').title, 'T src:jf:3', 'its snapshot adopted');
        await prepared.discover();
        assert.equal(asked, 1, 'read once a day');

        let searched = 0;
        const radio = createRadio({ library: { ...library, albumsOfArtist: () => { searched++; return []; }, searchCatalogs: async () => { searched++; return []; } }, kaona, prepared });
        const mix = await radio.dailyMix();
        assert.deepEqual(mix.ids, ids);
        assert.equal(mix.key, 'mix:daily');
        assert.equal(searched, 0, 'nothing searched');
    });

    await test('prepared mixes: another day\'s, too short, or no account: the device makes its own', async () => {
        const library = fakeLibrary();
        const old = createPreparedMixes({ library, kaona: { isSignedIn: () => true, mixes: async () => ({ mixes: { daily: { day: today() - 1, refs: refs(30), snapshots: snaps(refs(30)) } } }) } });
        assert.equal(await old.daily(), null, 'yesterday\'s mix');
        assert.equal(await createPreparedMixes({ library, kaona: { isSignedIn: () => false, mixes: async () => { throw new Error('no'); } } }).daily(), null);
        // Too short (under 15): radio.js's own mix.
        const short = createPreparedMixes({ library, kaona: { isSignedIn: () => true, mixes: async () => ({ mixes: { daily: { day: today(), refs: refs(5), snapshots: snaps(refs(5)) } } }) } });
        let local = 0;
        const radio = createRadio({ library: { ...library, recentPlays: async () => { local++; return []; } }, kaona: { isSignedIn: () => false }, prepared: short });
        await radio.dailyMix();
        assert.ok(local > 0, 'made on the device');
        // kaona-api down: what was kept on the device the same day.
        const db = memDb();
        const up = createPreparedMixes({ library, db, kaona: { isSignedIn: () => true, mixes: async () => ({ mixes: { daily: { day: today(), refs: refs(16), snapshots: snaps(refs(16)) } } }) } });
        assert.equal((await up.daily()).length, 16);
        await new Promise((r) => setTimeout(r, 0));
        const down = createPreparedMixes({ library: fakeLibrary(), db, kaona: { isSignedIn: () => true, mixes: async () => { throw new Error('offline'); } } });
        assert.equal((await down.daily()).length, 16, 'kept on the device');
    });

    await test('prepared mixes: discoveries and new releases from SoundCloud, as this device\'s songs', async () => {
        const library = fakeLibrary();
        const sc = (id) => ({ id, title: 'Song ' + id, user: { username: 'Someone ' + id } });
        const kaona = { isSignedIn: () => true, mixes: async () => ({ mixes: {
            discover: { day: today(), tracks: Array.from({ length: 10 }, (_, i) => sc(i)) },
            releases: { day: today(), tracks: [sc(50)] },
        } }) };
        const prepared = createPreparedMixes({ kaona, library });
        const radio = createRadio({ library: { ...library, searchCatalogs: async () => { throw new Error('no search'); } }, kaona, prepared });
        const disc = await radio.discoveries();
        assert.equal(disc.ids.length, 10);
        assert.equal(disc.ids[0], 'sub:sc1:soundcloud:tracks:0');
        let read = 0;
        const r = await newReleases({ ...library, soundcloudFeed: async () => { read++; return []; } }, null, null, prepared);
        assert.deepEqual(r.soundcloud.map((t) => t.title), ['Song 50']);
        assert.equal(read, 0, 'his feed not read');
        // Without his SoundCloud on this device: none, and the feed is read as before.
        const bare = createPreparedMixes({ kaona, library: { ...fakeLibrary(), servers: [] } });
        assert.deepEqual(await bare.discover(), []);
        let fed = 0;
        await newReleases({ ...fakeLibrary(), servers: [], soundcloudFeed: async () => { fed++; return []; } }, null, null, bare);
        assert.equal(fed, 1);
    });

    await test('prepared mixes: forgotten classics with a reference found without a search, the rest by name', async () => {
        const library = fakeLibrary();
        const kaona = { isSignedIn: () => true, mixes: async () => ({ mixes: { forgotten: { day: today(), tracks: [{ name: 'A', artist: 'X', playcount: 9, ref: 'src:jf:7', snapshot: { title: 'A', artist: 'X' } }, { name: 'B', artist: 'Y', playcount: 5 }] } } }) };
        const prepared = createPreparedMixes({ kaona, library });
        const list = await forgottenClassics({ ...kaona, lastfmForgotten: async () => { throw new Error('not asked'); } }, 'ever', prepared);
        assert.equal(list.length, 2);
        const named = [];
        const found = await matchTop({ ...library, matchNamed: async (items) => { named.push(...items); return items.map((item) => ({ item, track: { id: 'named:' + item.title } })); } }, list.map((t) => ({ title: t.name, artist: t.artist, ref: t.ref, snapshot: t.snapshot })));
        assert.deepEqual(found.map((r) => r.track.id), ['sub:s1:7', 'named:B'], 'in order');
        assert.deepEqual(named.map((x) => x.title), ['B'], 'only the one without a reference searched');
    });

    await test('prepared mixes: the pool goes to the account once a day, references and plain snapshots only', async () => {
        const library = fakeLibrary();
        const sent = [];
        const kaona = { isSignedIn: () => true, mixes: async () => ({ mixes: {} }), putMixPool: async (items) => { sent.push(items); return { count: items.length }; } };
        const ids = [];
        for (let i = 0; i < 40; i++) { const id = 'sub:s1:' + i; library.tracks.set(id, { id, title: 'T' + i, artist: 'A', duration: 200, artworkPath: { big: 1 }, lyrics: 'x'.repeat(5000) }); ids.push(id); }
        ids.push('local:abc');
        library.tracks.set('local:abc', { id: 'local:abc', title: 'mine', artist: 'me' });
        const db = memDb();
        const prepared = createPreparedMixes({ kaona, library, db });
        assert.equal((await prepared.sendPool(ids)).count, 40);
        assert.equal(sent[0][0].ref, 'src:jf:0');
        assert.ok(!sent[0].some((x) => x.ref.startsWith('local:')), 'no local file');
        assert.deepEqual(Object.keys(sent[0][0].snapshot).sort(), ['artist', 'duration', 'id', 'title'], 'no object, no long text');
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(await prepared.sendPool(ids), null, 'once a day');
        assert.equal(await createPreparedMixes({ kaona, library, db: memDb() }).sendPool(ids.slice(0, 10)), null, 'too few to make a mix');
        assert.deepEqual(slimSnapshot({ a: 1, b: null, c: [1], d: 'ok' }), { a: 1, d: 'ok' });
    });

    await test('prepared mixes: the account client has the routes, the demo the same surface', async () => {
        const calls = [];
        const fetchImpl = async (url, opts) => { calls.push([opts.method, new URL(url).pathname]); return new Response(JSON.stringify({ day: 1, mixes: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } }); };
        const db = memDb();
        const http = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
        const demo = createKaonaClient({ db: memDb() });
        for (const k of ['mixes', 'putMixPool', 'makeMixes']) {
            assert.equal(typeof http[k], 'function', k);
            assert.equal(typeof demo[k], 'function', 'demo ' + k);
        }
        assert.deepEqual((await demo.mixes()).mixes, {}, 'the demo makes none ahead');
        await assert.rejects(() => http.mixes(), 'signed out');
        assert.equal(calls.length, 0);
    });
}
