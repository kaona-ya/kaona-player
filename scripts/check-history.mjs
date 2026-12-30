// Historique (src/app/history.js) and the album journal (src/app/album-journal.js),
// Lucas's requests of 13 Nov.: the listens merged and grouped by day, a page
// at a time, nothing shown twice; the journal's entries, kept on the device,
// synced through the Kaolu Account (the demo form, and the HTTP one's routes),
// and the watcher of an album heard whole. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { mergeListens, groupByDay, dayTitle, createHistoryFeed, deviceSource, listenBrainzSource, fromListenBrainz, TOLERANCE_MS } from '../src/app/history.js';
import { albumKey, cleanEntry, cleanRating, cleanNote, publicCover, mergeEntries, journalOrder, albumCompletion, createAlbumJournal, createAlbumWatcher, NOTE_MAX } from '../src/app/album-journal.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createKaonaClient } from '../src/kaona-client/index.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const MIN = 60000;
const HOUR = 60 * MIN;

export async function historyTests(test) {
    await test('history: one listen once across sources, repeats kept, the device copy first', () => {
        const t0 = new Date(2026, 10, 13, 14, 32).getTime();
        const track = { id: 'local:1', title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', cover: '' };
        const list = mergeListens([
            { source: 'listenbrainz', at: Math.floor(t0 / 1000) * 1000, title: 'One More Time', artist: 'Daft Punk', album: 'Discovery', cover: 'https://coverartarchive.org/release/x/1-250.jpg' },
            { source: 'device', at: t0 + 420, trackId: 'local:1', track, title: track.title, artist: track.artist, album: track.album, cover: '' },
            // Played again four minutes later: another listen, on both.
            { source: 'device', at: t0 + 4 * MIN, trackId: 'local:1', track, title: track.title, artist: track.artist },
            { source: 'listenbrainz', at: t0 + 4 * MIN, title: 'One More Time (Remastered)', artist: 'Daft Punk' },
            // A cleaned SoundCloud title the same second: one listen whatever its name.
            { source: 'device', at: t0 + 10 * MIN, trackId: 'sc:9', title: 'Artist - Song [FREE DL]', artist: 'label' },
            { source: 'listenbrainz', at: t0 + 10 * MIN + 900, title: 'Song', artist: 'Artist' },
            // Another song a minute after: its own listen.
            { source: 'listenbrainz', at: t0 + 11 * MIN, title: 'Aerodynamic', artist: 'Daft Punk' },
        ]);
        assert.deepEqual(list.map((e) => [e.title, e.sources.join('+')]), [
            ['Aerodynamic', 'listenbrainz'], ['Artist - Song [FREE DL]', 'device+listenbrainz'], ['One More Time', 'device+listenbrainz'], ['One More Time', 'device+listenbrainz'],
        ]);
        assert.equal(list[3].cover, 'https://coverartarchive.org/release/x/1-250.jpg', 'the device copy borrows the cover');
        assert.equal(list[3].trackId, 'local:1', 'and stays playable');
        // Two copies of one source are never one listen.
        assert.equal(mergeListens([{ source: 'device', at: t0, title: 'A' }, { source: 'device', at: t0 + 1000, title: 'A' }]).length, 2);
    });

    await test('history: by day, « Aujourd\'hui », « Hier », then the date', () => {
        const now = new Date(2026, 10, 13, 20, 0).getTime();
        const at = (d, h) => new Date(2026, 10, d, h, 0).getTime();
        const days = groupByDay([{ at: at(13, 18) }, { at: at(13, 9) }, { at: at(12, 23) }, { at: at(10, 8) }]);
        assert.deepEqual(days.map((d) => [d.day, d.entries.length]), [['2026-11-13', 2], ['2026-11-12', 1], ['2026-11-10', 1]]);
        assert.equal(dayTitle(days[0].start, now), "Aujourd'hui");
        assert.equal(dayTitle(days[1].start, now), 'Hier');
        assert.match(dayTitle(days[2].start, now), /^Mardi 10 novembre$/);
        assert.match(dayTitle(new Date(2025, 0, 5).getTime(), now), /2025/, 'another year says it');
    });

    await test('history: the feed merges a page at a time, newest first, nothing twice, a failing source left out', async () => {
        const end = new Date(2026, 10, 13, 22, 0).getTime();
        // The device: one listen every 7 minutes; ListenBrainz: the same ones plus every other player's, every 3 minutes.
        const dev = Array.from({ length: 300 }, (_, i) => ({ source: 'device', at: end - i * 7 * MIN, title: 'D' + i, artist: 'X', trackId: 'l:' + i }));
        const lb = [...dev.map((e) => ({ source: 'listenbrainz', at: e.at, title: e.title, artist: 'X' })), ...Array.from({ length: 500 }, (_, i) => ({ source: 'listenbrainz', at: end - i * 3 * MIN - 30000, title: 'L' + i, artist: 'Y' }))].sort((a, b) => b.at - a.at);
        const pager = (all, size) => ({ name: 'x', label: 'x', page: async (before) => { const items = all.filter((e) => !before || e.at < before).slice(0, size); return { items, more: items.length === size }; } });
        const feed = createHistoryFeed({ sources: [pager(dev, 50), pager(lb, 100)], batch: 40 });
        const seen = [];
        let last = Infinity;
        for (let i = 0; i < 100 && !feed.done; i++) {
            const r = await feed.next();
            for (const e of r.entries) { assert.ok(e.at <= last, 'never above what was shown'); last = e.at; seen.push(e); }
        }
        assert.ok(feed.done);
        assert.equal(seen.length, 800, 'every listen, once');
        assert.equal(new Set(seen.map((e) => e.title)).size, 800);
        assert.ok(seen.filter((e) => e.title.startsWith('D')).every((e) => e.source === 'device' && e.sources.length === 2), 'the device copies, with ListenBrainz melted in');
        assert.equal(feed.shown.length, 800);

        const broken = { name: 'listenbrainz', label: 'ListenBrainz (@x)', page: async () => { throw new Error('down'); } };
        const f2 = createHistoryFeed({ sources: [pager(dev.slice(0, 10), 50), broken] });
        const r2 = await f2.next();
        assert.equal(r2.entries.length, 10);
        assert.ok(r2.done);
        assert.deepEqual(f2.errors().map((e) => e.label), ['ListenBrainz (@x)']);
        assert.ok(TOLERANCE_MS >= 60000);
    });

    await test('history: the device\'s play log a page at a time, songs it no longer knows left out', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'hist' });
        const t0 = new Date(2026, 10, 13, 12, 0).getTime();
        for (let i = 0; i < 5; i++) await db.playLog.add({ trackId: 'local:' + i, startedAt: t0 + i * MIN, msPlayed: 100000, durationMs: 200000, counted: true });
        await db.playLog.add({ trackId: 'local:skip', startedAt: t0 + 10 * MIN, msPlayed: 1000, durationMs: 200000, counted: false });
        assert.deepEqual((await db.playLog.before(t0 + 3 * MIN, 10)).map((r) => r.trackId), ['local:2', 'local:1', 'local:0']);
        const src = deviceSource({ db, limit: 2, resolve: async (rows) => rows.map((r) => (r.trackId === 'local:3' ? null : { id: r.trackId, title: 'T' + r.trackId, artist: 'A' })) });
        const p1 = await src.page(0);
        assert.deepEqual(p1.items.map((e) => e.trackId), ['local:4'], 'local:3 is gone from this device');
        assert.equal(p1.oldest, t0 + 3 * MIN, 'the page still went back past it');
        assert.ok(p1.more);
        const feed = createHistoryFeed({ sources: [src] });
        const r = await feed.next();
        assert.deepEqual(r.entries.map((e) => e.trackId), ['local:4', 'local:2', 'local:1', 'local:0']);
    });

    await test('history: ListenBrainz\'s public listens, its covers from the Cover Art Archive', async () => {
        const rel = '76df3287-6cda-33eb-8e9a-044b5e15ffdd';
        const e = fromListenBrainz({ listened_at: 1763040000, track_metadata: { artist_name: 'Daft Punk', track_name: 'Digital Love', release_name: 'Discovery', mbid_mapping: { caa_id: 123, caa_release_mbid: rel, recording_mbid: 'nope' } } });
        assert.deepEqual({ at: e.at, cover: e.cover, mbid: e.mbid, album: e.album }, { at: 1763040000000, cover: `https://coverartarchive.org/release/${rel}/123-250.jpg`, mbid: '', album: 'Discovery' });
        assert.equal(fromListenBrainz({ listened_at: 1, track_metadata: {} }), null);
        const asked = [];
        const fetchImpl = async (url) => { asked.push(url); return { ok: true, json: async () => ({ payload: { listens: [{ listened_at: 1763040000, track_metadata: { artist_name: 'A', track_name: 'B' } }] } }) }; };
        const src = listenBrainzSource({ user: 'lucas m', fetchImpl, count: 1 });
        const p = await src.page(1763050000999);
        assert.equal(asked[0], 'https://api.listenbrainz.org/1/user/lucas%20m/listens?count=1&max_ts=1763050000');
        assert.equal(p.items.length, 1);
        assert.ok(p.more);
    });

    await test('album journal: keys, ratings by halves, notes of 280, covers from public catalogues only', () => {
        assert.equal(albumKey({ artist: 'Daft Punk', title: 'Discovery (Deluxe Edition)' }), albumKey({ artist: 'daft punk', title: 'Discovery' }));
        assert.equal(albumKey({ artist: 'VA', title: 'Hits' }), albumKey({ artist: 'Various Artists', title: 'Hits' }));
        assert.notEqual(albumKey({ artist: 'Daft Punk', title: 'Alive 1997' }), albumKey({ artist: 'Daft Punk', title: 'Alive 2007' }));
        assert.deepEqual([0.2, 0.5, 3.3, 3.8, 5, 6, null, 'x'].map(cleanRating), [null, 0.5, 3.5, 4, 5, null, null, null]);
        assert.equal(Array.from(cleanNote('é'.repeat(400))).length, NOTE_MAX);
        assert.equal(cleanNote(' a\r\nb\u0007 '), 'a\nb');
        assert.equal(publicCover('http://asset.localhost/C%3A/Music/cover.jpg'), '', 'never a file of the device');
        assert.equal(publicCover('https://nas.example/rest/getCoverArt?id=1&t=tok&s=salt'), '', 'never a server address');
        assert.equal(publicCover('https://coverartarchive.org/release/x/1-250.jpg'), 'https://coverartarchive.org/release/x/1-250.jpg');
        const e = cleanEntry({ key: 'daft punk|discovery', artist: 'Daft Punk', album: 'Discovery', rating: 4.5, note: 'Un sommet.', firstListen: '2026-02-30', cover: 'asset://x', updatedAt: 10, path: 'C:/x', token: 'x' });
        assert.deepEqual(e, { key: 'daft punk|discovery', artist: 'Daft Punk', album: 'Discovery', updatedAt: 10, rating: 4.5, note: 'Un sommet.', firstListen: '', createdAt: 10 });
        const merged = mergeEntries({ 'x|a': { ...e, key: 'x|a', updatedAt: 5 }, 'x|b': { ...e, key: 'x|b', updatedAt: 9 } }, ['x|b'], [{ ...e, key: 'x|a', updatedAt: 7, rating: 1 }, { ...e, key: 'x|b', updatedAt: 8, rating: 1 }]);
        assert.equal(merged.entries['x|a'].rating, 1, 'the account newer: taken');
        assert.equal(merged.entries['x|b'].rating, 4.5, 'the device newer: kept, still to send');
        assert.deepEqual(merged.pending, ['x|b']);
        const order = journalOrder({ 1: { ...e, key: '1', firstListen: '2026-01-02', rating: 5 }, 2: { ...e, key: '2', firstListen: '2026-03-01', rating: 2 }, 3: { key: '3', deleted: true, updatedAt: 1 } });
        assert.deepEqual(order.map((x) => x.key), ['2', '1'], 'the latest first listen first, the removed out');
        assert.deepEqual(journalOrder({ 1: { ...e, key: '1', firstListen: '2026-01-02', rating: 5 }, 2: { ...e, key: '2', firstListen: '2026-03-01', rating: 2 } }, 'rating').map((x) => x.key), ['1', '2']);
    });

    await test('album journal: kept signed out, then the same on two devices through the Kaolu Account (demo form)', async () => {
        const shared = {};
        const accountStore = { get: async () => JSON.parse(JSON.stringify(shared)), set: async (v) => { for (const k of Object.keys(shared)) delete shared[k]; Object.assign(shared, JSON.parse(JSON.stringify(v))); } };
        const device = async (name) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: name });
            const kaona = createKaonaClient({ db, accountStore });
            await kaona.load();
            let clock = 1000;
            const journal = createAlbumJournal({ db, kaona, now: () => (clock += 1000) });
            return { db, kaona, journal };
        };
        const pc = await device('pc');
        const album = { id: 'album:local:1', title: 'Discovery', artist: 'Daft Punk', year: 2001, cover: 'http://asset.localhost/c.jpg' };
        await pc.journal.save(album, { rating: 4.5, note: 'Deux lignes.', firstListen: '2026-11-13' });
        assert.equal(pc.journal.status.signedIn, false);
        assert.equal(pc.journal.pending, 1, 'signed out: waits on the device');
        assert.equal(pc.journal.forAlbum({ title: 'Discovery (Deluxe)', artist: 'Daft Punk' }).rating, 4.5);
        assert.equal(pc.journal.list()[0].cover, undefined, 'the file\'s cover stays on the device');

        await pc.kaona.requestMagicLink('lucas@example.org');
        await pc.journal.sync();
        assert.equal(pc.journal.pending, 0, 'sent once signed in');
        const phone = await device('phone');
        await phone.kaona.requestMagicLink('lucas@example.org');
        await phone.journal.sync();
        assert.deepEqual(phone.journal.list().map((e) => [e.album, e.rating, e.note, e.firstListen]), [['Discovery', 4.5, 'Deux lignes.', '2026-11-13']]);
        await phone.journal.remove(phone.journal.list()[0].key);
        await phone.journal.sync();
        await pc.journal.sync();
        assert.deepEqual(pc.journal.list(), [], 'removed on the phone, gone on the computer');
        // Kept across a restart of the app.
        const again = createAlbumJournal({ db: pc.db, kaona: pc.kaona });
        await again.ready;
        assert.equal(again.list().length, 0);
        assert.equal(again.pending, 0);
    });

    await test('album journal: the HTTP form\'s routes, a kaona-api without them leaves the journal on the device', async () => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'http' });
        await db.settings.set('kaona:session', { token: 'tok', user: { id: 'u', email: 'l@x.org', handle: 'l' } });
        const asked = [];
        let missing = true;
        const fetchImpl = async (url, opts) => {
            asked.push([opts.method, url.replace('https://api.test', ''), opts.headers.Authorization || '', opts.body ? JSON.parse(opts.body) : null]);
            if (missing) return { ok: false, status: 404, json: async () => ({ error: 'route inconnue' }) };
            if (opts.method === 'GET') return { ok: true, status: 200, json: async () => ({ entries: [], at: 77 }) };
            return { ok: true, status: 200, json: async () => ({ entries: JSON.parse(opts.body).entries, at: 78 }) };
        };
        const kaona = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl });
        await kaona.load();
        const journal = createAlbumJournal({ db, kaona });
        await journal.save({ title: 'Homework', artist: 'Daft Punk' }, { rating: 5 });
        await journal.sync();
        assert.equal(journal.status.routeMissing, true);
        assert.equal(journal.pending, 1, 'still waiting');
        missing = false;
        await journal.sync();
        assert.equal(journal.pending, 0);
        assert.deepEqual(asked.slice(-2).map((a) => [a[0], a[1], a[2]]), [['GET', '/v1/me/journal', 'Bearer tok'], ['PUT', '/v1/me/journal', 'Bearer tok']]);
        assert.equal(asked[asked.length - 1][3].entries[0].rating, 5);
        await journal.sync();
        // The account's clock at the last read (not the write's: another device's change in between is not missed).
        assert.equal(asked[asked.length - 1][1], '/v1/me/journal?since=77', 'then only what changed since');
    });

    await test('album journal: « écouté en entier » once every song counted in the album\'s context, when the player moves on', async () => {
        const tracks = [{ id: 'a1', durationMs: 200000 }, { id: 'a2', durationMs: 200000 }, { id: 'a3', durationMs: 200000 }, { id: 'intro', durationMs: 12000 }];
        assert.deepEqual(albumCompletion({ tracks, heard: new Set(['a1', 'a2']) }), { complete: false, required: 3, missing: 1 });
        assert.equal(albumCompletion({ tracks: tracks.slice(0, 2), heard: new Set(['a1', 'a2']) }).complete, false, 'a single is no album');
        const done = [];
        let clock = 0;
        const w = createAlbumWatcher({ albumTracks: async () => tracks, onComplete: (id) => done.push(id), now: () => clock });
        const ctx = 'album:album:sub:jf:9';
        w.onState({ track: 'a1', playing: true });
        await w.onListen({ trackId: 'a1', ctxKey: ctx });
        await w.onListen({ trackId: 'a2', ctxKey: 'playlist:p1' });
        await w.onListen({ trackId: 'a2', ctxKey: ctx });
        w.onState({ track: 'a3', playing: true, time: 30, duration: 200 });
        await w.onListen({ trackId: 'a3', ctxKey: ctx });
        assert.deepEqual(done, [], 'still in its last song');
        w.onState({ track: 'a3', playing: false, time: 80, duration: 200 });
        assert.deepEqual(done, [], 'paused in its middle: waits');
        w.onState({ track: 'a1', playing: false, time: 0, duration: 200 });
        assert.deepEqual(done, ['album:sub:jf:9'], 'the queue ended: now');
        w.onState({ track: 'x', playing: true });
        assert.equal(done.length, 1, 'once');
        // Half of it yesterday, half today: another run.
        await w.onListen({ trackId: 'a1', ctxKey: ctx });
        clock += 7 * HOUR;
        await w.onListen({ trackId: 'a2', ctxKey: ctx });
        await w.onListen({ trackId: 'a3', ctxKey: ctx });
        w.onState({ track: 'y', playing: true });
        assert.equal(done.length, 1);
    });
}
