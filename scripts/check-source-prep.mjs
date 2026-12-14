// « Préparer les sources » (source-prep.js, Lucas, 26 Nov.): a playlist's songs without a source of his looked for
// in the background, from the top down. With a fake library (his servers and SoundCloud, Spotify's catalogue) and a
// fake Découvrir (its Spotify day): a whole preparation (the strict ones replaced in place, a loose one and a
// Spotify one remembered, the video as the last resort, the rest noted), a name whose kept stand-in is its video
// still replaced, the pause on SoundCloud's budget and on Spotify's day and the start again where it was, after a
// restart too, the entry offered only when a song lacks a source, « Arrêter ». Then the real library's
// replacePlaylistItems (one write, each in its place, its date kept, a song already there not twice).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createSourcePrep, KEYS, SC_GUARD, SPOTIFY_RESERVE, nextDay, pendingFree, hasRealSource } from '../src/app/source-prep.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

function memDb(init = {}) {
    const m = new Map(Object.entries(init));
    return { settings: { get: async (k, d) => (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : d), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } }, m };
}
const key = (title) => String(title || '').toLowerCase().replace(/\s*[([][^)\]]*[)\]]/g, '').trim();
const name = (artist, title, ytVideo = '') => ({ id: 'named:' + key(artist) + '-' + key(title).replace(/\W+/g, '_'), title, artist, source: 'ghost', access: 'elsewhere', ...(ytVideo ? { ytVideo } : {}) });

/** His sources in memory: `own` (servers, SoundCloud), `spotify` (the catalogue), the playlists, the choices kept. */
function fakeLibrary({ own = [], spotify = [], soundcloud = true, youtubeOn = true, spotifyCan = true } = {}) {
    const tracks = new Map();
    const lists = new Map();
    const titles = new Map();
    const choices = new Map();
    const joined = new Map();
    const asked = { free: [], spotify: [] };
    const usage = { search: 0, blocked: false, blockedUntil: 0 };
    const writes = [];
    const listeners = new Set();
    const told = { fallback: 0 };
    const lib = {
        tracks, lists, choices, asked, usage, writes, told, offlineNow: false, fallbackOn: true, youtubeOn, down: new Set(),
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
        emit: (what) => { for (const f of listeners) f(what); },
        tellFallback: () => { told.fallback++; },
        get soundcloudServer() { return soundcloud ? { id: 'sc' } : null; },
        soundcloudUsage: () => ({ ...usage }),
        add(pid, title, list) { titles.set(pid, title); lists.set(pid, list.map((t) => { tracks.set(t.id, t); return { trackId: t.id, inListAt: 1000 }; })); },
        ids: (pid) => lists.get(pid).map((it) => it.trackId),
        playlistById: (pid) => (lists.has(pid) ? { id: pid, title: titles.get(pid) } : null),
        playlistTracks: async (pid) => lists.get(pid).map((it) => ({ ...tracks.get(it.trackId) })),
        getTrackSync: (id) => tracks.get(id) || null,
        isPlayable: (t) => !!t && !String(t.id).startsWith('named:') && t.source !== 'ghost',
        activeAlternative: (t) => (t && choices.has(t.id) ? choices.get(t.id) : null),
        rememberAlternative: (id, alt) => { choices.set(id, alt); return alt; },
        rememberVideo: ({ videoId, title, artist }) => ({ id: 'yt:' + videoId, source: 'youtube', title, artist }),
        findAlternativesSync: (t) => [...joined.values()].filter((x) => key(x.title) === key(t.title)).sort((a, b) => (a.service === 'spotify') - (b.service === 'spotify')).map((track) => ({ track })),
        async findAlternatives(t, { spotify: sp = false } = {}) {
            assert.equal(sp, false, 'never Spotify in the free step');
            asked.free.push(t.id);
            if (soundcloud) usage.search += 1;
            // A server that does not answer: the real library says it (server-down) and gives what it has.
            if (lib.down.has(t.id)) { lib.emit('server-down'); return []; }
            for (const o of own) if (key(o.title) === key(t.title)) { joined.set(o.id, o); tracks.set(o.id, o); }
            return lib.findAlternativesSync(t).filter((x) => x.track.service !== 'spotify');
        },
        spotifySearchState: () => ({ can: spotifyCan, pausedUntil: 0, waitMs: 0 }),
        spotifyKept: async () => false,
        async searchSpotify(t) {
            asked.spotify.push(t.id);
            for (const o of spotify) if (key(o.title) === key(t.title)) joined.set(o.id, o);
            return true;
        },
        async replacePlaylistItems(pid, pairs) {
            if (lib.hang) return new Promise(() => {}); // the app closed before its write
            writes.push(pairs.length);
            const items = lists.get(pid);
            let n = 0;
            for (const [from, to] of pairs) {
                const at = items.findIndex((it) => it.trackId === from);
                if (at < 0) continue;
                items[at] = { trackId: to, inListAt: items[at].inListAt };
                n++;
            }
            return { replaced: n };
        },
    };
    return lib;
}
/** Découvrir's day of Spotify: 30, `spent` of them gone. */
const fakeNamed = (spent = 0) => {
    const day = { spotify: spent };
    return { day, phone: false, spent: () => ({ spotify: day.spotify, caps: { spotify: 30 } }), take: async () => { if (day.spotify >= 30) return false; day.spotify += 1; return true; } };
};
function rig({ lib, named = fakeNamed(), db = memDb(), at = Date.UTC(2026, 10, 26, 10) } = {}) {
    const clock = { at };
    const timers = [];
    const toasts = [];
    const prep = createSourcePrep({
        library: lib, db, named, now: () => clock.at, wait: async () => {}, gapMs: 0, findMs: 2000,
        toast: (m) => toasts.push(m), tr: (k, p) => (p ? k + ' ' + JSON.stringify(p) : k),
        schedule: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; }, unschedule: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
    });
    return { prep, clock, timers, toasts, db, named, lib };
}

const OWN = (artist, title, id) => ({ id: 'sub:jf:' + id, title, artist, source: 'sub', serverId: 'jf' });

export async function sourcePrepTests(test) {
    await test('source prep: a whole playlist, top down — strict ones replaced in place, a loose one and Spotify remembered, the video last', async () => {
        const a = name('Fred again..', 'Delilah (pull me out of this)', 'vidA0000001');
        const b = name('Bicep', 'Glue', 'vidB0000001');
        const c = name('Bonobo', 'Kerala', 'vidC0000001');
        const d = name('Four Tet', 'Baby', 'vidD0000001');
        const e = name('Nobody', 'Nowhere Song', 'vidE0000001');
        const f = name('Nobody', 'Nothing At All');
        const mine = { id: 'sub:jf:mine', title: 'Already Here', artist: 'Me', source: 'sub' };
        const lib = fakeLibrary({
            own: [OWN('Fred again..', 'Delilah (pull me out of this)', 'a'), OWN('Bicep', 'Glue', 'b'), OWN('Bonobo', 'Kerala (Dixon Remix)', 'c')],
            spotify: [{ id: 'sub:sp:d', title: 'Baby', artist: 'Four Tet', service: 'spotify', source: 'sub' }],
        });
        lib.add('k_yt_x', 'Slav', [a, mine, b, c, d, e, f]);
        const { prep, toasts } = rig({ lib });
        assert.deepEqual(await prep.offer('k_yt_x'), { kind: 'start', n: 6 }, 'the six names lack a source; his own song does not');
        await prep.start('k_yt_x');
        await prep.kick();
        assert.deepEqual(lib.ids('k_yt_x'), ['sub:jf:a', 'sub:jf:mine', 'sub:jf:b', c.id, d.id, e.id, f.id], 'the two strict ones in their places, the rest left');
        assert.deepEqual(lib.asked.free, [a.id, b.id, c.id, d.id, e.id, f.id], 'from the top down, his own song never searched');
        assert.equal(lib.choices.get(c.id).id, 'sub:jf:c', 'a remix for the original: only remembered, never put in the list');
        assert.equal(lib.choices.get(d.id).id, 'sub:sp:d', 'Spotify: remembered');
        assert.deepEqual(lib.asked.spotify, [d.id, e.id, f.id], 'Spotify only for what his servers and SoundCloud did not have');
        assert.equal(lib.choices.get(e.id).id, 'yt:vidE0000001', 'nothing anywhere: the channel’s video, no search');
        assert.ok(!lib.choices.has(f.id), 'no video: nothing to remember…');
        assert.ok(prep.seen()[f.id], '…but noted as looked for');
        assert.deepEqual(prep.jobs(), {}, 'the job is over');
        assert.ok(toasts.some((m) => m.startsWith('srcprep.done') && m.includes('"title":"Slav"')), 'a toast at the end');
        assert.ok(toasts.some((m) => m.startsWith('srcprep.done') && m.includes('srcprep.replaced') && /n.{0,3}:2/.test(m)), '2 replaced');
        assert.equal(await prep.offer('k_yt_x'), null, 'every song has its source now: no entry');
        assert.equal(lib.writes.length, 1, 'the replacements written together');
    });

    await test('source prep: a name whose kept stand-in is its video is still looked for and replaced', async () => {
        const a = name('Bicep', 'Glue', 'vidB0000001');
        const lib = fakeLibrary({ own: [OWN('Bicep', 'Glue', 'b')] });
        lib.add('p1', 'Mix', [a]);
        lib.choices.set(a.id, { id: 'yt:vidB0000001', source: 'youtube' }); // played once, fell back to the video
        assert.equal(hasRealSource(a, lib), false, 'the video is no source of his');
        const { prep } = rig({ lib });
        assert.equal((await prep.offer('p1')).kind, 'start');
        await prep.start('p1');
        await prep.kick();
        assert.deepEqual(lib.ids('p1'), ['sub:jf:b']);
    });

    await test('source prep: SoundCloud’s budget pauses it, it starts again by itself where it was', async () => {
        const list = Array.from({ length: 6 }, (_, i) => name('Artist ' + i, 'Song ' + i, 'vid0000000' + i));
        const lib = fakeLibrary({ own: [OWN('Artist 4', 'Song 4', 's4')] });
        lib.add('p', 'Long', list);
        lib.usage.search = SC_GUARD - 3; // three searches left today
        const r = rig({ lib });
        await r.prep.start('p');
        await r.prep.kick();
        assert.equal(lib.asked.free.length, 3, 'three songs, then the budget');
        const job = r.prep.jobs().p;
        assert.equal(job.why, 'soundcloud');
        assert.equal(job.pausedUntil, nextDay(r.clock.at), 'until SoundCloud’s next day');
        assert.deepEqual((await r.db.settings.get(KEYS.jobs, {})).p.pausedUntil, job.pausedUntil, 'kept on the device');
        assert.ok(r.toasts.some((m) => m.startsWith('srcprep.pausedToast')), 'said once');
        assert.equal(r.timers.length, 1, 'a wake-up set');
        assert.equal(r.prep.statusOf('p').done, 3, 'the pill: 3 of 6');
        // The next day: the budget is back, the timer fires.
        r.clock.at = job.pausedUntil + 1000;
        lib.usage.search = 0;
        r.timers.shift().fn();
        await r.prep.kick();
        assert.deepEqual(lib.asked.free, list.map((t) => t.id), 'the other three only: none asked twice');
        assert.deepEqual(r.prep.jobs(), {});
        assert.equal(lib.ids('p')[4], 'sub:jf:s4', 'its replacement in its place');
    });

    await test('source prep: Spotify’s day reached — the free steps go on, Spotify waits for the next day, with a reserve for the playback', async () => {
        const list = Array.from({ length: 4 }, (_, i) => name('Artist ' + i, 'Song ' + i));
        const lib = fakeLibrary({ spotify: list.map((t, i) => ({ id: 'sub:sp:' + i, title: t.title, artist: t.artist, service: 'spotify', source: 'sub' })) });
        lib.add('p', 'L', list);
        const named = fakeNamed(30 - SPOTIFY_RESERVE - 1); // one request left for the preparation
        const r = rig({ lib, named });
        await r.prep.start('p');
        await r.prep.kick();
        assert.equal(lib.asked.free.length, 4, 'his servers and SoundCloud for all four first');
        assert.deepEqual(lib.asked.spotify, [list[0].id], 'one Spotify request, the reserve left');
        assert.equal(named.day.spotify, 30 - SPOTIFY_RESERVE, 'the playback keeps its 10');
        const job = r.prep.jobs().p;
        assert.equal(job.why, 'spotify');
        assert.equal(job.pausedUntil, nextDay(r.clock.at));
        assert.equal(r.prep.statusOf('p').later, 3, 'the pill: Spotify, 3 to come');
        // A new day.
        r.clock.at = job.pausedUntil + 1;
        named.day.spotify = 0;
        r.timers.shift().fn();
        await r.prep.kick();
        assert.deepEqual(lib.asked.spotify, list.map((t) => t.id));
        assert.equal(lib.asked.free.length, 4, 'the free steps not made again');
        for (let i = 0; i < 4; i++) assert.equal(lib.choices.get(list[i].id).id, 'sub:sp:' + i);
        assert.deepEqual(r.prep.jobs(), {});
    });

    await test('source prep: after a restart it goes on where it was', async () => {
        const list = Array.from({ length: 5 }, (_, i) => name('Artist ' + i, 'Song ' + i, 'vid0000000' + i));
        const db = memDb();
        const lib = fakeLibrary({ own: [OWN('Artist 3', 'Song 3', 's3')] });
        lib.add('p', 'L', list);
        lib.usage.search = SC_GUARD - 2;
        const one = rig({ lib, db });
        await one.prep.start('p');
        await one.prep.kick();
        assert.equal(lib.asked.free.length, 2);
        // The app closes; it starts again the next day, with a new service (and a new library state).
        const lib2 = fakeLibrary({ own: [OWN('Artist 3', 'Song 3', 's3')] });
        lib2.add('p', 'L', list);
        for (const t of list.slice(0, 2)) lib2.choices.set(t.id, lib.choices.get(t.id)); // the choices kept (kaona:alternatives)
        const two = rig({ lib: lib2, db, at: nextDay(one.clock.at) + 5000 });
        await two.prep.resume();
        await two.prep.kick();
        assert.deepEqual(lib2.asked.free, list.slice(2).map((t) => t.id), 'only the three left');
        assert.equal(lib2.ids('p')[3], 'sub:jf:s3');
        assert.deepEqual(two.prep.jobs(), {});
        assert.deepEqual(await db.settings.get(KEYS.jobs, null), {}, 'nothing left on the device');
    });

    await test('source prep: the entry only when a song lacks a source; « Arrêter » while it runs', async () => {
        const own = { id: 'sub:jf:1', title: 'A', artist: 'X', source: 'sub' };
        const n = name('Y', 'B');
        const lib = fakeLibrary();
        lib.add('all', 'Mine', [own]);
        lib.add('named', 'Names', [n]);
        lib.choices.set(n.id, { id: 'sub:jf:2', source: 'sub' }); // its stand-in found already (a play)
        const r = rig({ lib });
        assert.equal(await r.prep.offer('all'), null, 'his own songs: nothing to prepare');
        assert.equal(await r.prep.offer('named'), null, 'a name with a source of his: nothing either');
        assert.equal(await r.prep.offer('nope'), null, 'no such playlist');
        const c = { library: lib, seen: {}, now: 0 };
        assert.equal(pendingFree(own, c), false);
        assert.equal(pendingFree(n, c), false);
        const m = name('Z', 'C');
        lib.add('one', 'One', [own, m]);
        assert.deepEqual(await r.prep.offer('one'), { kind: 'start', n: 1 });
        assert.equal(pendingFree(m, { library: lib, seen: { [m.id]: { at: 0, step: 'all' } }, now: 1000 }), false, 'looked for lately: not again');
        lib.usage.blocked = true;
        lib.usage.blockedUntil = r.clock.at + 3600000;
        await r.prep.start('one');
        await r.prep.kick();
        assert.deepEqual(await r.prep.offer('one'), { kind: 'stop' }, 'on pause: « Arrêter »');
        assert.equal(r.prep.statusOf('one').paused, r.clock.at + 3600000, 'until SoundCloud’s own time');
        assert.equal(await r.prep.stop('one'), true);
        assert.equal(r.prep.statusOf('one'), null, 'the pill goes');
        assert.deepEqual(await r.prep.offer('one'), { kind: 'start', n: 1 }, 'offered again');
    });

    await test('source prep: a find not written yet (the app closed) takes its place at the next run, without a search', async () => {
        const a = name('Bicep', 'Glue');
        const b = name('Other', 'Thing');
        const db = memDb();
        const lib = fakeLibrary({ own: [OWN('Bicep', 'Glue', 'b')] });
        lib.add('p', 'L', [b, a]);
        lib.hang = true;
        const one = rig({ lib, db });
        await one.prep.start('p');
        one.prep.kick(); // never ends: its write hangs
        for (let i = 0; i < 50 && lib.choices.size < 1; i++) await new Promise((r) => setImmediate(r));
        await new Promise((r) => setImmediate(r));
        assert.equal(lib.choices.get(a.id).id, 'sub:jf:b', 'found and remembered');
        assert.deepEqual(lib.ids('p'), [b.id, a.id], 'not written');
        // The next start: the same choices (kept), the job still there.
        const lib2 = fakeLibrary();
        lib2.add('p', 'L', [b, a]);
        lib2.tracks.set('sub:jf:b', OWN('Bicep', 'Glue', 'b'));
        lib2.choices.set(a.id, lib.choices.get(a.id));
        const two = rig({ lib: lib2, db });
        await two.prep.resume();
        await two.prep.kick();
        assert.deepEqual(lib2.ids('p'), [b.id, 'sub:jf:b'], 'in its place');
        assert.ok(!lib2.asked.free.includes(a.id), 'no search for it');
    });

    await test('source prep: a server that does not answer is no « nothing found »; the pause is said once', async () => {
        const list = Array.from({ length: 4 }, (_, i) => name('Artist ' + i, 'Song ' + i, 'vid0000000' + i));
        const lib = fakeLibrary();
        lib.add('p', 'L', list);
        for (const t of list) lib.down.add(t.id);
        const r = rig({ lib });
        await r.prep.start('p');
        await r.prep.kick();
        assert.equal(r.prep.jobs().p.why, 'error', 'three failures in a row: a pause');
        assert.deepEqual(r.prep.seen(), {}, 'none noted as looked for');
        assert.equal(lib.choices.size, 0, 'no video put in for want of an answer');
        assert.equal(r.toasts.filter((m) => m.startsWith('srcprep.pausedToast')).length, 1);
        // Half an hour later, still down: paused again, not said again.
        r.clock.at = r.prep.jobs().p.pausedUntil + 1;
        r.timers.shift().fn();
        await r.prep.kick();
        assert.equal(r.toasts.filter((m) => m.startsWith('srcprep.pausedToast')).length, 1, 'said once');
        // Back up: done.
        lib.down.clear();
        r.clock.at = r.prep.jobs().p.pausedUntil + 1;
        r.timers.shift().fn();
        await r.prep.kick();
        assert.deepEqual(r.prep.jobs(), {});
        assert.equal(Object.keys(r.prep.seen()).length, 4);
        assert.ok(lib.told.fallback >= 1, 'the app told once a batch, not per song');
    });

    await test('source prep: a song of his that cannot play for now is no song without a source; a ghost is', async () => {
        const lib = fakeLibrary();
        const down = { id: 'sub:jf:9', title: 'X', artist: 'Y', source: 'sub', access: 'playable' };
        const ghost = { id: 'sub:other:9', title: 'X', artist: 'Y', source: 'ghost', access: 'elsewhere' };
        const preview = { id: 'sub:sc:9', title: 'X', artist: 'Y', source: 'sub', access: 'preview' };
        lib.isPlayable = () => false; // the server down, SoundCloud on pause
        assert.equal(hasRealSource(down, lib), true);
        assert.equal(hasRealSource(ghost, lib), false);
        assert.equal(hasRealSource(preview, lib), false);
    });

    await test('source prep: the real library replaces in place, one write, the date kept, a song already there not twice', async () => {
        const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: async () => ({ ok: false, status: 404, text: async () => '' }) };
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:srcprep' });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const p = await library.createPlaylist('Slav');
        const g = ['A', 'B', 'C', 'D'].map((x) => library.namedTrack({ title: 'Song ' + x, artist: 'Artist ' + x, ytVideo: 'vid000000' + x + 'x' }).id);
        await library.addToPlaylist(p.id, g);
        const before = await db.playlists.items(p.id);
        let told = 0;
        library.onChange((what) => { if (what === 'playlists') told++; });
        const r = await library.replacePlaylistItems(p.id, [[g[1], g[3]], [g[2], 'local:zz'], ['named:absent', 'local:yy']]);
        assert.equal(r.replaced, 2, 'the absent one is skipped');
        assert.equal(told, 1, 'one redraw');
        const items = await db.playlists.items(p.id);
        assert.deepEqual(items.map((it) => it.trackId), [g[0], 'local:zz', g[3]], 'B gone (D already there), C replaced in its place');
        assert.equal(items[1].snapshot, null, 'an unknown song: no snapshot');
        assert.equal(items[0].snapshot.inListAt, before[0].snapshot.inListAt);
        // A known song in place of a name: its snapshot, the name's date of entry.
        const r2 = await library.replacePlaylistItems(p.id, [[g[0], g[3]]]);
        assert.equal(r2.replaced, 1);
        assert.deepEqual((await db.playlists.items(p.id)).map((it) => it.trackId), ['local:zz', g[3]]);
        await assert.rejects(() => library.replacePlaylistItems('nope', []), 'no such playlist');
    });
}
