// Découvrir's songs known by name, played: what the review of the chain found
// (one test each). The free YouTube cache before any paid step; the preparer
// never goes through a row at once nor drops a song the list wraps to; a
// failed search (SoundCloud, Spotify, YouTube) is no « found nowhere »; the
// second song ahead waits for YouTube past SoundCloud's cap; the spend shared
// by two tabs; a SoundCloud match kept but unchecked is not « ready » on the
// iPhone; a SoundCloud copy that no longer plays lets the chain go on; a copy
// of his servers he refused does not come back. No network (fakes).
// Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createNamedPlayer, DISCOVER_CAPS } from '../src/app/discover-play.js';
import { resetSoundcloudUsage } from '../src/sources/soundcloud.js';
import { resetSpotifyPause } from '../src/sources/spotify.js';
import { songKey } from '../src/sources/youtube.js';
import { device, S, settle, memoryStorage } from './check-named-play.mjs';

const ghost = (id) => ({ id, title: id, artist: 'A', source: 'ghost', access: 'elsewhere' });

// A small library for the preparer: `results[id]` 'ok' (found), 'yt' (found
// with YouTube only), anything else found nowhere.
function fakeLibrary(results, { youtubeOn = false } = {}) {
    const tracks = new Map();
    const alt = new Map();
    const calls = [];
    const lib = {
        offlineNow: false, youtubeOn, fallbackOn: true, soundcloudServer: null,
        getTrackSync: (id) => tracks.get(id) || null,
        activeAlternative: (t) => alt.get(t.id) || null,
        isPlayable: (t) => t.source !== 'ghost',
        readyState: (t) => (t.source !== 'ghost' ? 'own' : alt.has(t.id) ? 'sc' : 'search'),
        armNamed: (id) => id,
        setNamedResolver() {},
        async resolveFallback(id, o) {
            calls.push([id, o.youtube]);
            const r = results[id];
            if (r === 'ok' || (r === 'yt' && o.youtube)) { const a = { id: 'sub:sc:' + id, service: 'soundcloud' }; alt.set(id, a); return a; }
            return null;
        },
    };
    for (const id of Object.keys(results)) tracks.set(id, ghost(id));
    tracks.set('local:own', { id: 'local:own', title: 'own', artist: 'A', source: 'local' });
    return { lib, tracks, calls };
}
// The player's queue as music-player.js keeps it: `next` wraps around with
// repeat 'all', replaceUpcoming only takes from what follows the song now.
function fakePlayer(ids, key, { repeat = 'off', pos: at = 0 } = {}) {
    let items = [...ids];
    let pos = at;
    let time = 0;
    const subs = new Set();
    const replaced = [];
    const state = () => ({ source: 'tracks', track: items[pos], time, playing: true, from: 'ctx', ctx: { key, run: 1 } });
    const notify = () => { for (const f of [...subs]) f(state()); };
    return {
        state,
        queue: () => ({ now: items[pos], next: repeat === 'all' ? [...items.slice(pos + 1), ...items.slice(0, pos)] : items.slice(pos + 1), user: [] }),
        on: (fn) => { subs.add(fn); return () => subs.delete(fn); },
        replaceUpcoming(drop) { const n = items.length; items = items.filter((id, i) => i <= pos || !drop.includes(id)); if (items.length < n) replaced.push(...drop); notify(); return { removed: n - items.length, added: 0 }; },
        at(s) { time = s; notify(); },
        next() { pos++; time = 0; notify(); },
        replaced, get items() { return items; },
    };
}

export async function namedPlayFixesTests(run) {
    const test = async (name, fn) => {
        const warn = console.warn;
        console.warn = () => {};
        try { await run(name, fn); } finally { console.warn = warn; resetSoundcloudUsage(); resetSpotifyPause(); }
    };

    await test('named play fixes: YouTube’s cache answers before any paid step (no Spotify, no SoundCloud spent)', async () => {
        const fresh = { title: 'En Cache', artist: 'Tube' };
        const cache = { [songKey(fresh)]: { at: Date.now(), q: 'Tube En Cache', videos: [{ videoId: 'cccccccccc1', title: 'En Cache', channel: 'Tube - Topic', durationMs: 200000, thumb: '' }] } };
        const d = await device({ spotify: [S('Autre', 'Spot')], soundcloud: [S('Nuage', 'Nuée')] }, { youtubeCache: cache });
        const np = d.player();
        const g = d.library.namedTrack({ ...fresh, durationMs: 200000 });
        await np.warm([g.id]);
        assert.equal(np.state(g.id), 'ready', 'the card says it plays');
        const t = await np.resolve(g.id);
        assert.equal(t && t.source, 'youtube');
        assert.deepEqual([d.w.count('spotify'), d.w.count('soundcloud'), d.w.count('youtube')], [0, 0, 0], 'nothing paid');
        assert.deepEqual([np.spent().spotify, np.spent().sc, np.spent().youtube], [0, 0, 0]);
    });

    await test('named play fixes: a row found nowhere is not gone through at once (one song in its place, the rest at the next song)', async () => {
        const ids = ['local:own', ...Array.from({ length: 12 }, (_, i) => `named:n${i}`)];
        const { lib, calls } = fakeLibrary(Object.fromEntries(ids.slice(1).map((id) => [id, 'none'])));
        const np = createNamedPlayer({ library: lib, platform: {}, now: () => 0 });
        const p = fakePlayer(ids, 'discover:s:lastfm');
        np.prepare(p, { isMine: () => true });
        await settle();
        assert.deepEqual(calls.map((c) => c[0]), ['named:n0', 'named:n1'], 'the next one, then the one in its place: no more');
        assert.deepEqual(p.replaced, ['named:n0', 'named:n1']);
        p.at(5);
        await settle();
        assert.equal(calls.length, 2, 'nothing more while it plays');
        p.at(20);
        await settle();
        assert.equal(calls.length, 4, 'the second ahead after 20 s, one in its place');
        p.next();
        await settle();
        // At the next song: itself (still a name: n2, never looked at), the next one and one in its place.
        assert.deepEqual(calls.slice(4).map((c) => c[0]), ['named:n2', 'named:n5', 'named:n6']);
    });

    await test('named play fixes: the iPhone (ahead) looks for the next names at once, those found nowhere taken out', async () => {
        const ids = ['local:own', 'named:a', 'named:x', 'named:b', 'named:c', 'named:d'];
        const { lib, calls } = fakeLibrary({ 'named:a': 'ok', 'named:x': 'none', 'named:b': 'ok', 'named:c': 'ok', 'named:d': 'ok' });
        const np = createNamedPlayer({ library: lib, platform: {}, now: () => 0 });
        const p = fakePlayer(ids, 'discover:s:lastfm');
        np.prepare(p, { isMine: () => true, ahead: 3 });
        await settle();
        assert.deepEqual(calls.map((c) => c[0]), ['named:a', 'named:x', 'named:b', 'named:c'], 'three found ahead, the one found nowhere in between');
        assert.deepEqual(p.replaced, ['named:x']);
        p.at(20);
        await settle();
        assert.equal(calls.length, 4, 'no second look at 20 s');
    });

    await test('named play fixes: repeat « all », a song found nowhere the list wraps to is not « dropped » again and again', async () => {
        const { lib, calls } = fakeLibrary({ 'named:a': 'none', 'named:b': 'ok' });
        const np = createNamedPlayer({ library: lib, platform: {}, now: () => 0 });
        assert.equal((await np.attempt('named:a')).why, 'missing');
        const dropped = [];
        np.onChange((what) => { if (what === 'dropped') dropped.push(what); });
        const p = fakePlayer(['named:a', 'named:b', 'local:own'], 'discover:s:deezer', { repeat: 'all', pos: 2 });
        np.prepare(p, { isMine: () => true });
        await settle();
        assert.deepEqual(dropped, [], 'not taken out: nothing said');
        assert.equal(calls.length, 1);
        assert.deepEqual(p.items, ['named:a', 'named:b', 'local:own']);
    });

    await test('named play fixes: a SoundCloud search that failed keeps nothing, the song asked again later (the phones)', async () => {
        const d = await device({ soundcloud: [S('Nuage', 'Nuée')] }, { mobile: true, os: 'android' });
        const np = d.player();
        const g = d.library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 200000 });
        d.w.fail.soundcloud = true;
        const r = await np.attempt(g.id);
        assert.equal(r.track, null);
        assert.equal(r.why, 'later', 'no « introuvable »');
        assert.equal(np.state(g.id), 'search');
        assert.deepEqual(np.forPlay([g.id]), [g.id]);
        d.w.fail.soundcloud = false;
        const t = await np.resolve(g.id);
        assert.equal(t && t.service, 'soundcloud', 'searched again, found');

        // SoundCloud blocked by its search (a 429): a limit, not a miss.
        let usage = { search: 10, budget: { search: 600 }, blocked: false };
        const g2 = d.library.namedTrack({ title: 'Pluie', artist: 'Nuée', durationMs: 200000 });
        const failing = createNamedPlayer({ library: d.library, platform: d.platform, soundcloudMatch: async (t, ask) => { if (!ask) return ''; usage = { ...usage, blocked: true }; throw new Error('429'); }, soundcloudUsage: () => usage, now: d.w.now });
        assert.equal((await failing.attempt(g2.id)).why, 'limit');
        assert.equal(failing.state(g2.id), 'limit');
        failing.detach();
    });

    await test('named play fixes: a Spotify or YouTube search that failed is no « found nowhere » (computer)', async () => {
        const d = await device({ spotify: [S('Au Catalogue', 'Spot Artiste')], youtube: [S('Vidéo Seule', 'Tube')] });
        const np = d.player();
        const gYt = d.library.namedTrack({ title: 'Vidéo Seule', artist: 'Tube', durationMs: 200000 });
        d.w.fail.youtube = true;
        const r = await np.attempt(gYt.id);
        assert.deepEqual([r.track, r.why], [null, 'later']);
        assert.equal(np.state(gYt.id), 'search', 'still to search, not « introuvable »');
        assert.deepEqual(np.forPlay([gYt.id]), [gYt.id]);
        d.w.fail.youtube = false;
        assert.equal((await np.resolve(gYt.id)).source, 'youtube', 'asked again once the network is back');

        const gSp = d.library.namedTrack({ title: 'Au Catalogue', artist: 'Spot Artiste', durationMs: 200000 });
        d.w.fail.spotify = true;
        d.w.fail.youtube = true;
        assert.equal((await np.attempt(gSp.id)).why, 'later');
        d.w.fail.spotify = false;
        d.w.fail.youtube = false;
        assert.equal((await np.resolve(gSp.id)).service, 'spotify', 'Spotify asked again: its failure was not kept as « none »');
    });

    await test('named play fixes: the second ahead past SoundCloud’s cap waits for YouTube, it is not taken out', async () => {
        const songs = [S('Clip A', 'Tube'), S('Clip B', 'Tube')];
        const d = await device({ youtube: songs });
        d.library.setSpotifyPlayable(() => false); // Spotify not searchable here
        const usage = { search: 460, budget: { search: 600 }, blocked: false };
        const np = d.player({ soundcloudUsage: () => usage });
        const [a, b] = songs.map((s) => d.library.namedTrack({ title: s.title, artist: s.artist, durationMs: s.ms }));
        const p = fakePlayer(['local:lever', a.id, b.id], 'discover:s:lastfm');
        np.prepare(p, { isMine: () => true });
        for (let i = 0; i < 5; i++) await settle();
        assert.equal(d.library.activeAlternative(a).source, 'youtube');
        p.at(20);
        for (let i = 0; i < 5; i++) await settle();
        assert.deepEqual(p.replaced, [], 'kept for YouTube');
        assert.equal(np.state(b.id), 'search');
        assert.equal(d.w.count('youtube'), 1);
        p.next();
        for (let i = 0; i < 5; i++) await settle();
        assert.equal(d.library.activeAlternative(b).source, 'youtube', 'its YouTube search once it is the next one');
        assert.equal(d.w.count('soundcloud'), 0);
    });

    await test('named play fixes: two tabs of the web share the day’s caps', async () => {
        const storage = memoryStorage();
        const clock = Date.parse('2026-10-28T09:00:00Z');
        const tab = () => {
            let gate = null;
            const lib = { setNamedResolver: (r) => { gate = r; }, getTrackSync: () => null, offlineNow: false };
            const db = createLocalDb({ storage, storageKey: 'kaona:db:v1' });
            const np = createNamedPlayer({ library: lib, platform: { mobile: false }, db, storage, now: () => clock, wait: async () => {} });
            return { np, take: (k) => gate.take(k, { id: 'named:x' }) };
        };
        const A = tab();
        const B = tab(); // opened before A spends anything
        await B.np.ready();
        for (let i = 0; i < DISCOVER_CAPS.youtube; i++) assert.equal(await A.take('youtube'), true);
        assert.equal(await B.take('youtube'), false, 'the other tab sees the cap');
        assert.equal(B.np.spent().youtube, DISCOVER_CAPS.youtube);
        assert.equal(B.np.limits().youtube, true);
        assert.equal(await A.take('spotify'), true);
        assert.equal(B.np.spent().spotify, 1);
    });

    await test('named play fixes: on the iPhone, a SoundCloud match kept but not checked yet is not « ready »', async () => {
        const g = { id: 'named:k', title: 'Extrait', artist: 'Pré', source: 'ghost', access: 'elsewhere', durationMs: 200000 };
        const tracks = new Map([[g.id, g]]);
        const lib = {
            offlineNow: false, youtubeOn: false, fallbackOn: true, soundcloudServer: { id: 'sc' },
            getTrackSync: (id) => tracks.get(id) || null,
            activeAlternative: () => null, isPlayable: (t) => t.source !== 'ghost', choiceFor: () => null,
            readyState: (t, { soundcloud } = {}) => (soundcloud ? 'sc' : 'search'),
            playerTrack: async (id) => { tracks.set(id, { id, service: 'soundcloud', access: 'preview', durationMs: 30000 }); },
            armNamed: (id) => id, setNamedResolver() {},
        };
        const np = createNamedPlayer({ library: lib, platform: { mobile: true, os: 'ios' }, soundcloudMatch: async () => 'sc:1', soundcloudUsage: () => ({ search: 0 }), now: () => 0 });
        await np.warm([g.id]);
        assert.equal(np.state(g.id), 'sc', 'the badge, without a request');
        assert.deepEqual(np.readyOnly([g.id]), [], 'not handed to the native list unchecked');
        assert.deepEqual(np.forPlay([g.id]), []);
    });

    await test('named play fixes: a SoundCloud copy that no longer plays lets the chain go on (Spotify)', async () => {
        const d = await device({ spotify: [S('Nuage', 'Nuée')], soundcloud: [S('Nuage', 'Nuée')] });
        const np = d.player();
        const g = d.library.namedTrack({ title: 'Nuage', artist: 'Nuée', durationMs: 200000 });
        assert.ok(await d.soundcloudMatch(g, true), 'a match kept by the suite');
        const sc = await np.resolve(g.id);
        assert.equal(sc.service, 'soundcloud', 'the free step first');
        assert.equal(d.w.count('spotify'), 0);
        d.library.markFailed(sc.id); // its stream failed
        assert.equal(d.library.activeAlternative(g), null);
        const r = await np.attempt(g.id);
        assert.notEqual(r.track && r.track.id, sc.id, 'not the copy that failed');
        assert.equal(r.track && r.track.service, 'spotify');
        assert.equal(d.w.count('spotify'), 1);
        assert.notEqual(np.state(g.id), 'sc');
    });

    await test('named play fixes: a copy of his servers he refused does not come back', async () => {
        const d = await device({ nas: [S('Sur Le Disque', 'Nas Artiste')], youtube: [S('Sur Le Disque', 'Nas Artiste')] });
        const np = d.player();
        const g = d.library.namedTrack({ title: 'Sur Le Disque', artist: 'Nas Artiste', durationMs: 200000 });
        const copy = await np.resolve(g.id);
        assert.equal(copy.source, 'sub');
        d.library.refuseAlternative(g.id, copy.id);
        assert.notEqual(d.library.readyState(g), 'own', 'the refused copy is no « own »');
        const t = await np.resolve(g.id);
        assert.notEqual(t && t.id, copy.id);
        assert.equal(t && t.source, 'youtube');
        assert.equal(d.library.activeAlternative(g).id, t.id);
        const [m] = await d.library.matchNamed([{ title: 'Sur Le Disque', artist: 'Nas Artiste' }]);
        assert.equal(m.track, null, 'matchNamed reads the same refusals');
    });

    await test('named play fixes: « none » while one of his servers failed is asked again an hour later, a true one a week later', async () => {
        const d = await device({ nas: [S('Sur Le Disque', 'Nas Artiste')] });
        const now = Date.now;
        const look = async (title) => (await d.library.matchNamed([{ title, artist: 'Nas Artiste' }]))[0].track;
        try {
            d.w.fail.nas = true;
            assert.equal(await look('Sur Le Disque'), null);
            d.w.fail.nas = false;
            assert.equal(await look('Absent'), null);
            const asked = d.w.count('nas');
            assert.equal(await look('Sur Le Disque'), null, 'not at once');
            assert.equal(d.w.count('nas'), asked);
            const later = now() + 3600 * 1000 + 1000;
            Date.now = () => later;
            assert.equal((await look('Sur Le Disque')).title, 'Sur Le Disque');
            const found = d.w.count('nas');
            assert.equal(await look('Absent'), null);
            assert.equal(d.w.count('nas'), found, 'the true « none » is kept');
        } finally { Date.now = now; }
    });
}
