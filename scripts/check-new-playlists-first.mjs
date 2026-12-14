// A new playlist goes first (Lucas, 25 Nov.: « les nouvelles playlists doivent être placées tout en haut de mon
// dossier Kaona plutôt que tout en bas […] là-haut plutôt que là-bas »): library.js puts its id at the head of the
// order he dragged (library:playlistOrder), the others' places kept; the Spotify copies keep Spotify's order; a
// source's new playlist goes first in its folder (library:serverOrder); the library tab's custom order puts the
// ones it does not know yet first; « Chaînes YouTube »'s 13 playlists of 0.2.54-15, made at the bottom, go on top
// once for the account (yt-channels.js liftOnce, ytch2:top). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary, orderWithFirst } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { sortEntries } from '../src/app/library-playlists.js';
import { createYtChannels, KEYS } from '../src/app/yt-channels.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: async () => ({ ok: false, status: 404, text: async () => '' }) };
const ORDER = 'library:playlistOrder';

async function makeLibrary(key, { before = null, slowOrder = 0 } = {}) {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:first-' + key });
    if (before) await before(db);
    if (slowOrder) {
        // The order read late at start (a slow store): the first read gives what was there before.
        const get = db.settings.get.bind(db.settings);
        let first = true;
        db.settings.get = async (k, f) => {
            if (k === ORDER && first) { first = false; const v = await get(k, f); await new Promise((r) => setTimeout(r, slowOrder)); return v; }
            return get(k, f);
        };
    }
    const kaona = createKaonaClient({ db });
    await kaona.load();
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    return { db, library };
}
const idsOf = (library) => library.playlists.map((p) => p.id);

export async function newPlaylistsFirstTests(test) {
    await test('new playlists first: orderWithFirst puts them at the head, each once, the others in place', () => {
        assert.deepEqual(orderWithFirst(['a', 'b', 'c'], 'n'), ['n', 'a', 'b', 'c']);
        assert.deepEqual(orderWithFirst(['a', 'b', 'c'], ['x', 'y']), ['x', 'y', 'a', 'b', 'c'], 'several: in their order');
        assert.deepEqual(orderWithFirst(['a', 'b', 'c'], ['b']), ['b', 'a', 'c'], 'one already there moves up, not twice');
        assert.deepEqual(orderWithFirst(null, ['n']), ['n'], 'no order yet');
        assert.deepEqual(orderWithFirst([1, 2], ['2', 3]), ['2', 3, 1], 'a source’s ids compared as strings');
        assert.deepEqual(orderWithFirst(['a', 'b'], ['', null]), ['a', 'b']);
        assert.equal(orderWithFirst(['a', 'b', 'c'], ['n'], 2).length, 2, 'cut at the cap');
    });

    await test('new playlists first: made by hand or by the app, first in Kaona’s folder; his dragged order kept', async () => {
        const { db, library } = await makeLibrary('hand');
        const a = await library.createPlaylist('A');
        const b = await library.createPlaylist('B');
        const c = await library.createPlaylist('C');
        assert.deepEqual(idsOf(library), [c.id, b.id, a.id], 'each new one on top');
        // He drags them: A, C, B.
        await library.setKaonaPlaylistOrder([a.id, c.id, b.id]);
        assert.deepEqual(idsOf(library), [a.id, c.id, b.id]);
        // Edited, an old one does not move (the store's « latest changed first » is not the order).
        await library.renamePlaylist(b.id, 'B bis');
        await library.addToPlaylist(b.id, ['x']);
        assert.deepEqual(idsOf(library), [a.id, c.id, b.id], 'his order, untouched');
        const n = await library.createPlaylist('Nouvelle');
        assert.deepEqual(idsOf(library), [n.id, a.id, c.id, b.id], 'the new one on top, his order after it');
        assert.deepEqual(await db.settings.get(ORDER), [n.id, a.id, c.id, b.id], 'kept (and synced) in library:playlistOrder');
        // Made by the app with its own id (a radio, « Entendu à la radio », a YouTube channel's): first too.
        await library.createPlaylistWithId('k_yt_UC00000000000000000000aa', 'Houseum');
        assert.equal(idsOf(library)[0], 'k_yt_UC00000000000000000000aa');
        // Asked again for one already there: it stays where he put it.
        await library.setKaonaPlaylistOrder([a.id, 'k_yt_UC00000000000000000000aa', n.id, c.id, b.id]);
        await library.createPlaylistWithId('k_yt_UC00000000000000000000aa', 'Houseum');
        assert.deepEqual(idsOf(library), [a.id, 'k_yt_UC00000000000000000000aa', n.id, c.id, b.id], 'not moved');
    });

    await test('new playlists first: a Spotify copy keeps Spotify’s place, not first', async () => {
        const { db, library } = await makeLibrary('spotify');
        const a = await library.createPlaylist('A');
        await library.setKaonaPlaylistOrder([a.id]);
        await library.createPlaylistWithId('sp_KY', 'Crépuscule', { first: false });
        assert.deepEqual(await db.settings.get(ORDER), [a.id], 'its id not put in his order');
        assert.deepEqual(idsOf(library), [a.id, 'sp_KY']);
    });

    await test('new playlists first: back to back (the 13 channels’ playlists), none lost; made at start, his order kept', async () => {
        const { db, library } = await makeLibrary('burst');
        const mine = await library.createPlaylist('Mine');
        await Promise.all(['k_yt_UC0000000000000000000001', 'k_yt_UC0000000000000000000002', 'k_yt_UC0000000000000000000003'].map((id, i) => library.createPlaylistWithId(id, 'Ch ' + i)));
        const order = await db.settings.get(ORDER);
        assert.equal(order.length, 4, 'every one in the order');
        assert.equal(order[3], mine.id, 'his own after them');
        assert.deepEqual([...order].sort(), [...idsOf(library)].sort());
        // A device whose order is read a moment after start: one made meanwhile does not lose his order.
        const late = await makeLibrary('late', {
            before: async (d) => {
                await d.playlists.create({ id: 'x', title: 'X' });
                await d.playlists.create({ id: 'y', title: 'Y' });
                await d.settings.set(ORDER, ['y', 'x']);
            },
            slowOrder: 60,
        });
        const n = await late.library.createPlaylist('Neuve');
        await new Promise((r) => setTimeout(r, 90));
        assert.deepEqual(await late.db.settings.get(ORDER), [n.id, 'y', 'x'], 'stored: the new one, then his order');
        assert.deepEqual(idsOf(late.library), [n.id, 'y', 'x'], 'shown the same, the late first read not taken over it');
    });

    await test('new playlists first: the library tab’s custom order puts the ones it does not know yet first', () => {
        const e = (id, title, added) => ({ id, title, added, idx: 0, source: { key: 'kaona', kind: 'kaona', name: 'Kaona' } });
        const list = [e('a', 'Alpha', 10), e('b', 'Bravo', 20), e('n1', 'Neuve', 50), e('n2', 'Plus neuve', 90)];
        assert.deepEqual(sortEntries(list, 'custom', { order: ['b', 'a'] }).map((x) => x.id), ['n2', 'n1', 'b', 'a'], 'new first, newest first, then his order');
        assert.deepEqual(sortEntries(list, 'custom', { order: [] }).map((x) => x.id), ['a', 'b', 'n1', 'n2'], 'no order yet: by title, as before');
    });

    // « Chaînes YouTube »: a library with the real order's rules, enough for liftOnce.
    function orderedLibrary(ids, db) {
        const shown = () => {
            const kept = db.m.get(ORDER) || [];
            const pos = new Map(kept.map((id, i) => [id, i]));
            return [...ids.filter((id) => pos.has(id)).sort((a, b) => pos.get(a) - pos.get(b)), ...ids.filter((id) => !pos.has(id))];
        };
        return {
            get playlists() { return shown().map((id) => ({ id, title: id })); },
            playlistById: (id) => (ids.includes(id) ? { id } : null),
            putKaonaFirst: async (add) => { db.m.set(ORDER, orderWithFirst(db.m.get(ORDER) || [], add, 500)); },
            shown,
        };
    }
    const memDb = (init = {}) => {
        const m = new Map(Object.entries(init));
        return { m, settings: { get: async (k, d) => (m.has(k) ? m.get(k) : d), set: async (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))); } } };
    };
    const K = (n) => 'k_yt_UC' + String(n).padStart(22, '0');

    await test('yt channels: 0.2.54-15’s playlists put on top of Kaona’s folder once, the others’ order kept', async () => {
        assert.ok(SHARED_SETTINGS.includes(KEYS.top), 'the mark follows the account');
        // Never in his order (made after his last drag): at the bottom, now on top in the order they had.
        let db = memDb({ [ORDER]: ['m2', 'm1'] });
        let library = orderedLibrary(['m1', 'm2', K(1), K(2), K(3)], db);
        assert.deepEqual(library.shown(), ['m2', 'm1', K(1), K(2), K(3)]);
        let yt = createYtChannels({ library, db, wait: async () => {} });
        await yt.refreshIfDue();
        assert.deepEqual(library.shown(), [K(1), K(2), K(3), 'm2', 'm1'], 'on top, his own after in his order');
        assert.equal(db.m.get(KEYS.top), true);
        // He moves one down afterwards: the next passes leave it there.
        db.m.set(ORDER, [K(2), K(3), 'm2', 'm1', K(1)]);
        await yt.refreshIfDue();
        await createYtChannels({ library, db, wait: async () => {} }).refreshIfDue();
        assert.deepEqual(library.shown(), [K(2), K(3), 'm2', 'm1', K(1)], 'not again');

        // Dragged since last night: in his order, at its end. On top too.
        db = memDb({ [ORDER]: ['m1', 'm2', K(1), K(2)] });
        library = orderedLibrary(['m1', 'm2', K(1), K(2)], db);
        await createYtChannels({ library, db, wait: async () => {} }).refreshIfDue();
        assert.deepEqual(library.shown(), [K(1), K(2), 'm1', 'm2']);

        // Done on another device (the mark came with the account): nothing here.
        db = memDb({ [ORDER]: ['m1', K(1)], [KEYS.top]: true });
        library = orderedLibrary(['m1', K(1)], db);
        await createYtChannels({ library, db, wait: async () => {} }).refreshIfDue();
        assert.deepEqual(library.shown(), ['m1', K(1)], 'the shared mark: left where he put it');

        // Already on top (another device's, its mark not here yet): left as they are, the mark set.
        db = memDb({ [ORDER]: [K(1), K(2), 'm1', 'm2'] });
        library = orderedLibrary(['m1', 'm2', K(1), K(2)], db);
        await createYtChannels({ library, db, wait: async () => {} }).refreshIfDue();
        assert.deepEqual(db.m.get(ORDER), [K(1), K(2), 'm1', 'm2']);
        assert.equal(db.m.get(KEYS.top), true);

        // None here yet (the account's playlists not pulled): asked again later, no mark.
        db = memDb({ [ORDER]: ['m1'] });
        library = orderedLibrary(['m1'], db);
        await createYtChannels({ library, db, wait: async () => {} }).refreshIfDue();
        assert.equal(db.m.has(KEYS.top), false);

        // Only some pulled yet (two channels filled, one playlist here): that one up, no mark; the other up when it comes.
        const ch = (n) => 'UC' + String(n).padStart(22, '0');
        const ids = ['m1', K(1)];
        db = memDb({ [ORDER]: ['m1'], [KEYS.on]: [ch(1), ch(2)], [KEYS.marks]: { [ch(1)]: { at: 1 }, [ch(2)]: { at: 1 } } });
        library = orderedLibrary(ids, db);
        yt = createYtChannels({ library, db, wait: async () => {} });
        await yt.refreshIfDue();
        assert.deepEqual(library.shown(), [K(1), 'm1']);
        assert.equal(db.m.has(KEYS.top), false, 'not all here: no mark yet');
        ids.push(K(2));
        await yt.refreshIfDue();
        assert.deepEqual(library.shown(), [K(2), K(1), 'm1'], 'the late one up too, the others in place');
        assert.equal(db.m.get(KEYS.top), true);
    });

    await test('new playlists first: « Récents » of the library tab counts a new playlist as played when made', async () => {
        const { library } = await makeLibrary('recent');
        const old = await library.createPlaylist('Ancienne');
        await new Promise((r) => setTimeout(r, 5));
        const fresh = await library.createPlaylist('Neuve');
        assert.ok(library.playlistMadeAt(fresh.id) > 0);
        const e = (id, made) => ({ id, title: id, added: 0, idx: 0, made, source: { key: 'kaona', kind: 'kaona', name: 'Kaona' } });
        const played = new Map([[old.id, library.playlistMadeAt(fresh.id) - 1], ['p', 10]]);
        const list = [e('p', 0), e(old.id, library.playlistMadeAt(old.id)), e(fresh.id, library.playlistMadeAt(fresh.id))];
        assert.deepEqual(sortEntries(list, 'recent', { played }).map((x) => x.id), [fresh.id, old.id, 'p'], 'the new one above the ones played before it');
        assert.equal(library.playlistMadeAt('nowhere'), 0);
    });
}
