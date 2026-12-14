// Kept offline by themselves (src/app/offline-keep.js): the favourites and the
// ⤓ playlists, on Wi-Fi only, again when the Wi-Fi comes back and after a heart.
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createOfflineKeeper, OFFLINE_LIKED, OFFLINE_PLAYLISTS, OFFLINE_TOP, OFFLINE_MIX } from '../src/app/offline-keep.js';

function fakeWorld() {
    const settings = new Map();
    const db = { settings: { get: async (k, d) => (settings.has(k) ? settings.get(k) : d), set: async (k, v) => { settings.set(k, v); } } };
    const offline = new Set();
    const downloads = [];
    const libListeners = [];
    const netListeners = [];
    const quality = { metered: false, onChange: (cb) => netListeners.push(cb) };
    let liked = [{ id: 'a' }, { id: 'b' }];
    const library = {
        canDownload: true,
        quality,
        likedTracks: () => liked,
        playlistTracks: async (id) => (id === 'p1' ? [{ id: 'c' }, { id: 'd', unavailable: true }] : []),
        serverPlaylistTracks: async () => [{ id: 'e' }],
        isOffline: (id) => offline.has(id),
        downloadTracks: async (ids) => { downloads.push([...ids]); ids.forEach((i) => offline.add(i)); return { done: ids.length, failed: 0 }; },
        onChange: (cb) => libListeners.push(cb),
        getTrackSync: (id) => ({ id }),
        // A gigabyte a title: the room counts quickly.
        offlineUsage: async () => ({ bytes: offline.size * 1e9 }),
        removeOffline: async (ids) => { ids.forEach((i) => offline.delete(i)); return ids.length; },
    };
    let top = [];
    let mix = [];
    const timers = [];
    const fakeTimers = {
        setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
        clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); },
        setInterval: () => 0,
    };
    const toasts = [];
    const handed = [];
    let phoneMade = [];
    const acked = [];
    const background = {
        schedule: (items, opts) => handed.push({ items, opts }),
        collect: async () => phoneMade,
        ack: (ids) => acked.push(...ids),
    };
    library.planDownloads = async (ids) => ids.map((id) => ({ trackId: id, url: 'https://nas/' + id, name: 't' + id, ext: 'flac' }));
    library.adoptDownloads = async (files) => { files.forEach((f) => offline.add(f.trackId)); return files.length; };
    const keeper = createOfflineKeeper({ library, db, toast: (t) => toasts.push(t), offlineIds: (_lib, ids) => ids, timers: fakeTimers, background, smart: { top: async () => top, mix: async () => mix } });
    return {
        keeper, library, db, settings, offline, downloads, toasts, timers, quality, handed, acked,
        phoneMakes: (files) => { phoneMade = files; },
        setLiked: (l) => { liked = l; },
        setSmart: (t, m) => { top = t; mix = m; },
        heart: () => libListeners.forEach((cb) => cb('likes')),
        network: (metered) => { quality.metered = metered; netListeners.forEach((cb) => cb(metered)); },
        fire: async (ms) => { const t = timers.find((x) => x.ms === ms); assert.ok(t, `a ${ms} ms timer`); timers.splice(timers.indexOf(t), 1); await t.fn(); },
    };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

export async function offlineKeepTests(test) {
    await test('offline keep: smart downloads, the user’s lists first, within their room, yesterday’s mix gone', async () => {
        const w = fakeWorld();
        await w.keeper.setKept(OFFLINE_MIX, true);
        await w.keeper.setKept(OFFLINE_TOP, true);
        await w.keeper.setKept('p1', true);
        await w.keeper.setCapGb(4);
        w.setSmart(['t1', 't2', 't3'], ['m1', 'm2', 'c']);
        const r = await w.keeper.sync();
        assert.deepEqual(w.downloads[0], ['c'], 'the user’s list first');
        assert.equal(r.capped, true, 'stopped at the room given');
        assert.ok(w.offline.size <= 4 + 10, 'a batch at most past the room');
        assert.ok(w.offline.has('c'));
        // The next day: another mix; the old one leaves, « c » stays (the user’s list has it).
        w.setSmart(['t1'], ['m9']);
        await w.keeper.setCapGb(50);
        await w.keeper.sync();
        assert.ok(!w.offline.has('m1') && !w.offline.has('t2'), 'what left the smart lists went');
        assert.ok(w.offline.has('c') && w.offline.has('t1') && w.offline.has('m9'));
        // Smart lists are never handed to the phone (they keep to their room).
        w.setSmart(['n1'], []);
        assert.ok(!(await w.keeper.missing()).includes('n1'));
        // If a smart source fails transiently during sync, already-downloaded smart tracks stay.
        w.setSmart(null, ['m9']);
        w.library.serverPlaylistTracks = async () => { throw new Error('offline'); };
        await w.keeper.setKept('splaylist:err', true);
        await w.keeper.sync();
        assert.ok(w.offline.has('t1') && w.offline.has('m9'), 'transient failure does not purge smart downloads');
    });

    await test('offline keep: favourites and ⤓ playlists come down, what is there stays', async () => {
        const w = fakeWorld();
        await w.keeper.setKept(OFFLINE_LIKED, true);
        await w.keeper.setKept('p1', true);
        await w.keeper.setKept('splaylist:x', true);
        assert.deepEqual(w.settings.get(OFFLINE_PLAYLISTS), [OFFLINE_LIKED, 'p1', 'splaylist:x']);
        const r = await w.keeper.sync();
        assert.equal(r.done, 4);
        assert.deepEqual(w.downloads, [['a', 'b'], ['c'], ['e']], 'an unavailable song is skipped');
        assert.match(w.toasts[0], /4 nouveaux titres/);
        const again = await w.keeper.sync();
        assert.equal(again.done, 0);
        assert.equal(w.downloads.length, 3, 'nothing twice');
        await w.keeper.setKept('p1', false);
        assert.deepEqual(w.settings.get(OFFLINE_PLAYLISTS), [OFFLINE_LIKED, 'splaylist:x']);
    });

    await test('offline keep: on mobile data it waits for the Wi-Fi, unless asked', async () => {
        const w = fakeWorld();
        await w.keeper.setKept(OFFLINE_LIKED, true);
        w.keeper.start();
        w.network(true);
        const r = await w.keeper.sync();
        assert.equal(r.skipped, 'mobile');
        assert.equal(w.downloads.length, 0);
        assert.equal(w.keeper.waitingWifi, true);
        w.network(false); // back on Wi-Fi: the waiting pass runs
        await settle(); await settle();
        assert.deepEqual(w.downloads, [['a', 'b']]);
        // Allowed on mobile data, or forced from the settings.
        w.setLiked([{ id: 'a' }, { id: 'b' }, { id: 'f' }]);
        w.network(true);
        assert.equal((await w.keeper.sync({ force: true })).done, 1);
        await w.keeper.setWifiOnly(false);
        w.setLiked([{ id: 'g' }]);
        assert.equal((await w.keeper.sync()).done, 1);
    });

    await test('offline keep: on mobile data the phone takes the rest over, its files recorded at the next start', async () => {
        const w = fakeWorld();
        await w.keeper.setKept(OFFLINE_LIKED, true);
        w.network(true);
        await w.keeper.sync();
        await settle(); await settle();
        assert.equal(w.handed.length, 1);
        assert.deepEqual(w.handed[0].items.map((i) => i.trackId), ['a', 'b']);
        assert.equal(w.handed[0].opts.wifiOnly, true);
        // The phone made them while Kaona was closed: recorded, acknowledged, said.
        w.phoneMakes([{ trackId: 'a', path: '/d/offline/ta.flac', size: 10 }, { trackId: 'b', path: '/d/offline/tb.flac', size: 12 }]);
        assert.equal(await w.keeper.collect(), 2);
        assert.deepEqual(w.acked, ['a', 'b']);
        assert.match(w.toasts.at(-1), /2 titres téléchargés pendant ton absence/);
        assert.equal((await w.keeper.missing()).length, 0);
        assert.equal(await w.keeper.handOver(), 0, 'nothing left to hand over');
    });

    await test('offline keep: a heart brings the new favourite down a minute later', async () => {
        const w = fakeWorld();
        w.keeper.start();
        w.heart();
        await w.fire(60000); // favourites not kept: nothing
        await settle();
        assert.equal(w.downloads.length, 0);
        await w.keeper.setKept(OFFLINE_LIKED, true);
        w.heart(); w.heart(); // two hearts, one pass
        assert.equal(w.timers.filter((t) => t.ms === 60000).length, 1);
        await w.fire(60000);
        await settle(); await settle();
        assert.deepEqual(w.downloads, [['a', 'b']]);
        // A device that cannot download does nothing.
        w.library.canDownload = false;
        assert.equal((await w.keeper.sync()).skipped, 'device');
    });
}
