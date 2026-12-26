// Local music on the iPhone (src/app/local-ids.js, library.js syncRoots,
// db.rekeyLocal): ids that hash a logical path, the one-time move of every
// stored id, the database following the app's folder when iOS moves it, and
// nothing of all that on a computer or an Android phone. Run by scripts/check.mjs.

import { execute } from './sqlite-exec.mjs';
import assert from 'node:assert/strict';
import { hash } from '../src/app/dom.js';
import { containerOf, logicalPath, localIdFor, planMoves, rewriteText, rewriteStorage, rebase, DOCS_KEY } from '../src/app/local-ids.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createSqlDb } from '../src/db/sql-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { createOpenedFiles, isOpenedId } from '../src/app/opened-files.js';
import { createHost } from '../src/hosts/host-common.js';

const OLD = '/var/mobile/Containers/Data/Application/11111111-2222-3333-4444-555555555555';
const NEW = '/var/mobile/Containers/Data/Application/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE';
const THIRD = '/private/var/mobile/Containers/Data/Application/99999999-8888-7777-6666-555555555555';
const OTHER_APP = '/private/var/mobile/Containers/Data/Application/0F0F0F0F-1111-2222-3333-444444444444/Documents/Rips';
const PICKED = '/private/var/mobile/Containers/Shared/AppGroup/77777777-0000-0000-0000-000000000000/File Provider Storage/Musique';
const oldId = (path) => 'local:' + hash(path);
const newId = (key, rel) => 'local:ios-' + hash(`ios:${key}/${rel}`);

const memory = () => {
    const m = new Map();
    return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, dump: () => Object.fromEntries(m) };
};

const row = (path, folder, extra = {}) => ({ id: oldId(path), path, folder, title: path.split('/').pop(), artist: 'Ann', album: 'Blue', albumArtist: 'Ann', durationMs: 1000, fileSize: 10, modifiedMs: 5, codec: 'MP3', ...extra });

// An iPhone as the library sees it: the app's folder, the folders iOS gives, a scan that lists `files`.
function iphone({ docs, folders = [], files = () => [], unreadable = [] }) {
    const state = { docs, folders, forgotten: [], scans: [] };
    const platform = {
        kind: 'test', os: 'ios', mobile: true, canScanFolders: true, fileUrl: (p) => 'asset://localhost/' + encodeURIComponent(p),
        localRoots: async () => ({ docs: state.docs, folders: state.folders }),
        forgetRoot: async (key) => { state.forgotten.push(key); state.folders = (state.folders || []).filter((f) => f.key !== key); },
        cannotPlayFile: (p) => /\.(ogg|opus|wma|ape)$/i.test(p),
        pickFolders: async () => [state.docs, ...(state.folders || []).map((f) => f.path)],
        scanFolders: async ([folder], onProgress, known) => {
            state.scans.push(folder);
            if (unreadable.includes(folder)) return { tracks: [], unchanged: [], errors: [folder + ': unreadable'], unreadable: [folder] };
            const here = files(folder);
            const same = new Set((known || []).map((k) => k.path));
            return { tracks: here.filter((p) => !same.has(p)).map((p) => ({ path: p, folder, title: p.split('/').pop(), artist: 'Ann', album: 'Blue', albumArtist: 'Ann', durationMs: 1000, fileSize: 10, modifiedMs: 5, codec: 'MP3' })), unchanged: here.filter((p) => same.has(p)), errors: [], notDownloaded: 0 };
        },
    };
    return { platform, state };
}

async function libraryOn(db, platform, storage) {
    const kaona = createKaonaClient({ db });
    await kaona.load();
    const library = createLibrary({ db, platform, kaona, storage });
    await library.load();
    return library;
}

export async function localIdsTests(test) {
    await test('local ids: a computer and an Android phone keep the id that hashes the path', async () => {
        for (const p of ['E:\\Musique\\Daft Punk\\One More Time.flac', '/storage/emulated/0/Music/a.mp3', '/home/me/Musique/é.ogg', OLD + '/Documents/a.mp3']) {
            assert.equal(localIdFor(p, null), 'local:' + hash(p));
        }
        // The whole library, without platform.localRoots: the ids of before, nothing written about roots.
        const db = createLocalDb({ storage: memory(), storageKey: 'kaona:desk' });
        const files = ['E:/Musique/a/1.mp3', 'E:/Musique/a/2.mp3'];
        const platform = { kind: 'test', canScanFolders: true, pickFolders: async () => ['E:/Musique'], fileUrl: (p) => p, scanFolders: async () => ({ tracks: files.map((p) => ({ path: p, folder: 'E:/Musique', title: p, artist: 'Ann', durationMs: 1 })), errors: [] }) };
        const library = await libraryOn(db, platform, memory());
        await library.addFolders();
        assert.deepEqual(library.allLocalTracks().map((t) => t.id).sort(), files.map(oldId).sort());
        assert.equal(library.localIdForPath('E:/Musique/a/1.mp3'), oldId('E:/Musique/a/1.mp3'));
        assert.equal(await db.settings.get('local:roots', null), null);
        assert.deepEqual(Object.keys(library.folders[0]).sort(), ['addedAt', 'lastScanAt', 'path', 'trackCount'], 'a folder is what it was');
        // A folder that does not open (a disk unplugged) keeps its songs there too; emptied, it loses them.
        platform.scanFolders = async () => ({ tracks: [], errors: [], unreadable: ['E:/Musique'] });
        await library.rescan();
        assert.equal(library.allLocalTracks().length, 2);
        platform.scanFolders = async () => ({ tracks: [], errors: [], unreadable: [] });
        await library.rescan();
        assert.equal(library.allLocalTracks().length, 0);
    });

    await test('local ids: on the iPhone the id hashes the root key and the path under the root', () => {
        const roots = [{ key: DOCS_KEY, path: NEW + '/Documents' }, { key: 'f1', path: PICKED }, { key: 'f2', path: PICKED + '/Live' }];
        assert.equal(containerOf(OLD + '/Documents/a.mp3'), OLD);
        assert.equal(containerOf('/Users/x/Library/Developer/CoreSimulator/Devices/D0D0D0D0-1111-2222-3333-444444444444/data/Containers/Data/Application/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE/Documents'), '/Users/x/Library/Developer/CoreSimulator/Devices/D0D0D0D0-1111-2222-3333-444444444444/data/Containers/Data/Application/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE');
        assert.equal(containerOf(PICKED + '/a.mp3'), '');
        assert.equal(logicalPath(NEW + '/Documents/Blue/1.mp3', roots), 'ios:docs/Blue/1.mp3');
        assert.equal(logicalPath(PICKED + '/x.mp3', roots), 'ios:f1/x.mp3');
        assert.equal(logicalPath(PICKED + '/Live/x.mp3', roots), 'ios:f2/x.mp3', 'the deepest root');
        assert.equal(logicalPath(PICKED + 'Bis/x.mp3', roots), null, 'a neighbour is not inside');
        assert.equal(logicalPath('/elsewhere/x.mp3', roots), null);
        // The same file wherever iOS puts the app's folder, and whatever the composition of its name.
        const a = localIdFor(OLD + '/Documents/Blue/Été.mp3', [{ key: DOCS_KEY, path: OLD + '/Documents' }]);
        const b = localIdFor(NEW + '/Documents/Blue/E\u0301te\u0301.mp3', roots);
        assert.equal(a, b);
        assert.equal(a, newId('docs', 'Blue/Été.mp3'));
        assert.match(a, /^local:ios-[0-9a-z]+$/, 'a shape no path-hashed id has');
        assert.equal(localIdFor('/elsewhere/x.mp3', roots), oldId('/elsewhere/x.mp3'), 'outside every root: the path');
        assert.equal(rebase(OLD + '/Documents/a.mp3', [[OLD, NEW]]), NEW + '/Documents/a.mp3');
        assert.equal(rebase(OLD + 'x/Documents/a.mp3', [[OLD, NEW]]), OLD + 'x/Documents/a.mp3');
    });

    await test('local ids: the plan of a first start after the app’s folder moved', () => {
        const docsOld = OLD + '/Documents';
        const tracks = [
            row(docsOld + '/Blue/1.mp3', docsOld, { artworkPath: OLD + '/Library/Caches/fr.lucasmoreau.kaonaplayer/covers/abc.jpg' }),
            row(docsOld + "/It's/2.mp3", docsOld),
        ];
        const roots = [{ key: DOCS_KEY, path: NEW + '/Documents' }];
        const plan = planMoves({ tracks, folders: [{ path: docsOld }], roots, known: null });
        assert.deepEqual(plan.pairs, [[OLD, NEW]]);
        assert.deepEqual(plan.folders, [[docsOld, NEW + '/Documents']]);
        assert.deepEqual(plan.tracks[0], { from: oldId(docsOld + '/Blue/1.mp3'), id: newId('docs', 'Blue/1.mp3'), path: NEW + '/Documents/Blue/1.mp3', folder: NEW + '/Documents', artworkPath: NEW + '/Library/Caches/fr.lucasmoreau.kaonaplayer/covers/abc.jpg' });
        assert.deepEqual(plan.ids, [[oldId(docsOld + '/Blue/1.mp3'), newId('docs', 'Blue/1.mp3')], [oldId(docsOld + "/It's/2.mp3"), newId('docs', "It's/2.mp3")]]);
        assert.deepEqual(plan.former, [docsOld], 'kept until the folder has been scanned again');
        // Done: the same rows planned again ask for nothing.
        const after = tracks.map((t, i) => ({ ...t, ...plan.tracks[i] }));
        const again = planMoves({ tracks: after, folders: [{ path: NEW + '/Documents' }], roots, known: { docs: { path: NEW + '/Documents', former: [docsOld] } } });
        assert.deepEqual([again.tracks, again.folders, again.ids, again.pairs, again.former], [[], [], [], [], [docsOld]]);
        // Scanned since: each song names the id it had under the old folder (a like may have outlived its row).
        const named = planMoves({ tracks: [...after, { ...row(NEW + '/Documents/New.mp3', NEW + '/Documents'), id: newId('docs', 'New.mp3') }], folders: [{ path: NEW + '/Documents' }], roots, known: { docs: { path: NEW + '/Documents', former: [docsOld], scanned: true } } });
        assert.deepEqual([named.tracks, named.folders, named.former], [[], [], []]);
        assert.deepEqual(named.ids, [...plan.ids, [oldId(docsOld + '/New.mp3'), newId('docs', 'New.mp3')]]);
        // A third install: only the paths move, the ids stay.
        const third = planMoves({ tracks: after, folders: [{ path: NEW + '/Documents' }], roots: [{ key: DOCS_KEY, path: THIRD + '/Documents' }], known: { docs: { path: NEW + '/Documents', former: [] } } });
        assert.deepEqual(third.ids, []);
        assert.deepEqual(third.tracks.map((t) => [t.from, t.id, t.path]), after.map((t) => [t.id, t.id, t.path.replace(NEW, THIRD)]));
    });

    await test('local ids: a folder chosen in another app’s data is never taken for the app’s own', () => {
        const docs = NEW + '/Documents';
        const tracks = [
            { ...row(OTHER_APP + '/a.mp3', OTHER_APP), id: newId('f9', 'a.mp3') },
            { ...row(docs + '/b.mp3', docs), id: newId('docs', 'b.mp3') },
        ];
        const roots = [{ key: DOCS_KEY, path: docs }, { key: 'f9', path: OTHER_APP }];
        const known = { docs: { path: docs, former: [] }, f9: { path: OTHER_APP } };
        const plan = planMoves({ tracks, folders: [{ path: docs }, { path: OTHER_APP }], roots, known });
        assert.deepEqual([plan.tracks, plan.folders, plan.ids, plan.pairs], [[], [], [], []]);
        // Its bookmark resolves elsewhere: the rows follow, the ids stay.
        const moved = OTHER_APP.replace('0F0F0F0F', '1E1E1E1E');
        const plan2 = planMoves({ tracks, folders: [{ path: docs }, { path: OTHER_APP }], roots: [roots[0], { key: 'f9', path: moved }], known });
        assert.deepEqual(plan2.pairs, [[OTHER_APP, moved]]);
        assert.deepEqual(plan2.tracks, [{ from: tracks[0].id, id: tracks[0].id, path: moved + '/a.mp3', folder: moved, artworkPath: null }]);
        assert.deepEqual(plan2.folders, [[OTHER_APP, moved]]);
        assert.deepEqual(plan2.ids, []);
    });

    await test('local ids: an id is replaced wherever a text holds it, and nothing else is', () => {
        const a = oldId(OLD + '/Documents/a.mp3');
        const ids = new Map([[a, 'local:ios-zz9']]);
        const albumLike = 'album:' + a; // an album's id has the same look: never touched
        const text = JSON.stringify({ queue: [a, 'sub:s1:42', albumLike], by: { [a]: 3 }, route: '#/track/' + encodeURIComponent(a), key: 'lyrics:' + a, host: 'http://nas.local:8096', other: a + 'x', path: OLD + '/Documents/a.mp3', folder: OLD + '/Documents', url: 'asset://localhost/' + encodeURIComponent(OLD + '/Documents/a.mp3') });
        const out = JSON.parse(rewriteText(text, ids, [[OLD, NEW]]));
        assert.deepEqual(out, { queue: ['local:ios-zz9', 'sub:s1:42', albumLike], by: { 'local:ios-zz9': 3 }, route: '#/track/' + encodeURIComponent('local:ios-zz9'), key: 'lyrics:local:ios-zz9', host: 'http://nas.local:8096', other: a + 'x', path: NEW + '/Documents/a.mp3', folder: NEW + '/Documents', url: 'asset://localhost/' + encodeURIComponent(NEW + '/Documents/a.mp3') });
        assert.equal(rewriteText(rewriteText(text, ids, [[OLD, NEW]]), ids, [[OLD, NEW]]), rewriteText(text, ids, [[OLD, NEW]]), 'twice is once');
        const storage = memory();
        storage.setItem('kaona:player:v1', JSON.stringify({ queue: [a], track: a }));
        storage.setItem('other', 'nothing here');
        assert.equal(rewriteStorage(storage, [...ids]), 1);
        assert.deepEqual(JSON.parse(storage.getItem('kaona:player:v1')), { queue: ['local:ios-zz9'], track: 'local:ios-zz9' });
        assert.equal(rewriteStorage(storage, [...ids]), 0);
    });

    await test('local ids: the first start moves every stored id once, and a moved folder keeps likes and playlists', async () => {
        const docsOld = OLD + '/Documents';
        const one = docsOld + '/Blue/1.mp3';
        const two = docsOld + '/Blue/2.ogg';
        const storage = memory();
        const db = createLocalDb({ storage: memory(), storageKey: 'kaona:ios' });
        // A library of the version before: ids hashed from the path, under the folder of an older install.
        await db.folders.add(docsOld);
        await db.tracks.upsertMany([row(one, docsOld, { artworkPath: OLD + '/Library/Caches/app/covers/c.jpg' }), row(two, docsOld)]);
        await db.tracks.incrementPlay(oldId(one), 123);
        await db.likes.set(oldId(one), true);
        await db.likes.set('sub:s1:9', true);
        // A like whose row is gone while its file is still there (dropped by a scan of the version before).
        const three = docsOld + '/Blue/3.mp3';
        await db.likes.set(oldId(three), true);
        await db.playLog.add({ trackId: oldId(one), startedAt: 1, msPlayed: 900, durationMs: 1000, counted: true });
        await db.playlists.create({ id: 'p1', title: 'Soirée' });
        await db.playlists.setItems('p1', [{ trackId: oldId(two), snapshot: { id: oldId(two), title: '2', path: two, folder: docsOld } }, { trackId: 'sub:s1:9', snapshot: { id: 'sub:s1:9', title: 'Nine' } }]);
        await db.settings.set('lyrics:' + oldId(one), { text: 'la la' });
        await db.settings.set('kaona:alternatives', { [oldId(two)]: { id: 'sub:s1:9' } });
        await db.settings.set('covers:found', { ['album:' + oldId(one)]: 'https://x/c.jpg' });
        storage.setItem('kaona:player:v1', JSON.stringify({ queue: [oldId(one), oldId(two), 'sub:s1:9'], track: oldId(one) }));
        const before = (await db.playlists.list())[0].updatedAt;

        const phone = iphone({ docs: NEW + '/Documents', files: (folder) => ['/Blue/1.mp3', '/Blue/2.ogg', '/Blue/3.mp3'].map((p) => folder + p) });
        let library = await libraryOn(db, phone.platform, storage);
        const idOne = newId('docs', 'Blue/1.mp3');
        const idTwo = newId('docs', 'Blue/2.ogg');
        const idThree = newId('docs', 'Blue/3.mp3');
        const t1 = library.getTrackSync(idOne);
        assert.ok(t1 && library.getTrackSync(idTwo), 'the tracks under their new ids');
        assert.equal(library.getTrackSync(oldId(one)), null);
        assert.equal(t1.path, NEW + '/Documents/Blue/1.mp3');
        assert.equal(t1.folder, NEW + '/Documents');
        assert.equal(t1.artworkPath, NEW + '/Library/Caches/app/covers/c.jpg');
        assert.equal(t1.playCount, 1, 'its count came along');
        assert.deepEqual(library.folders.map((f) => [f.path, f.key, f.missing]), [[NEW + '/Documents', 'docs', false]]);
        assert.equal(library.isLiked(idOne), true);
        assert.equal(library.isLiked('sub:s1:9'), true);
        assert.deepEqual((await db.likes.list()).map((l) => l.trackId).sort(), [idOne, oldId(three), 'sub:s1:9'].sort());
        assert.deepEqual((await db.playLog.all()).map((e) => e.trackId), [idOne]);
        const items = await db.playlists.items('p1');
        assert.deepEqual(items.map((it) => it.trackId), [idTwo, 'sub:s1:9']);
        assert.deepEqual(items[0].snapshot, { id: idTwo, title: '2', path: NEW + '/Documents/Blue/2.ogg', folder: NEW + '/Documents' });
        assert.equal((await db.playlists.list())[0].updatedAt, before, 'the playlist is not « changed here » for the account');
        assert.deepEqual(await db.settings.get('lyrics:' + idOne), { text: 'la la' });
        assert.equal(await db.settings.get('lyrics:' + oldId(one), null), null);
        assert.deepEqual(await db.settings.get('kaona:alternatives'), { [idTwo]: { id: 'sub:s1:9' } });
        assert.deepEqual(await db.settings.get('covers:found'), { ['album:' + oldId(one)]: 'https://x/c.jpg' }, 'an album id is not a track id');
        assert.deepEqual(JSON.parse(storage.getItem('kaona:player:v1')), { queue: [idOne, idTwo, 'sub:s1:9'], track: idOne });
        assert.equal(await db.settings.get('local:ids:pending', null), null);
        assert.deepEqual(await db.settings.get('local:roots'), { docs: { path: NEW + '/Documents', former: [docsOld] } });
        // A playlist of the account still names the old id: it is today's song.
        assert.equal(library.idFromRef(oldId(one)), idOne);
        // What the iPhone does not read is listed and marked, not played.
        assert.equal(library.getTrackSync(idTwo).access, 'blocked');
        assert.match(library.unplayableReason(idTwo), /MP3|OGG/);
        assert.equal(library.unplayableReason(idOne), null);
        assert.equal(library.folders[0].unread, 1);
        // The rescan of the start finds the files where they are: nothing read again, nothing dropped.
        const r = await library.rescan(undefined, { incremental: true });
        assert.equal(r.count, 3);
        assert.deepEqual(library.allLocalTracks().map((t) => t.id).sort(), [idOne, idTwo, idThree].sort());
        assert.equal((await db.settings.get('local:roots')).docs.scanned, true);

        // The next start: the song found again by the scan gets back the like its old id had.
        library = await libraryOn(db, phone.platform, storage);
        assert.equal(library.isLiked(idThree), true);
        assert.deepEqual((await db.likes.list()).map((l) => l.trackId).sort(), [idOne, idThree, 'sub:s1:9'].sort());
        assert.deepEqual(await db.settings.get('local:roots'), { docs: { path: NEW + '/Documents', former: [] } });

        // Started again: nothing to do, nothing written.
        const settled = JSON.stringify([await db.tracks.all(), await db.likes.list(), await db.settings.get('local:roots'), await db.settings.get('local:ids:aliases'), storage.dump()]);
        library = await libraryOn(db, phone.platform, storage);
        assert.equal(JSON.stringify([await db.tracks.all(), await db.likes.list(), await db.settings.get('local:roots'), await db.settings.get('local:ids:aliases'), storage.dump()]), settled);

        // Installed again: iOS moves the app's folder, the ids do not move.
        phone.state.docs = THIRD + '/Documents';
        library = await libraryOn(db, phone.platform, storage);
        assert.equal(library.getTrackSync(idOne).path, THIRD + '/Documents/Blue/1.mp3');
        assert.equal(library.getTrackSync(idOne).artworkPath, THIRD + '/Library/Caches/app/covers/c.jpg');
        assert.equal(library.isLiked(idOne), true);
        assert.deepEqual(library.folders.map((f) => f.path), [THIRD + '/Documents']);
        assert.deepEqual((await db.playlists.items('p1'))[0].snapshot.path, THIRD + '/Documents/Blue/2.ogg');
        await library.rescan(undefined, { incremental: true });
        assert.deepEqual(library.allLocalTracks().map((t) => t.id).sort(), [idOne, idTwo, idThree].sort());
        assert.equal(library.getTrackSync(idOne).playCount, 1);
    });

    await test('local ids: a like whose song an older version dropped comes back with the song', async () => {
        const docsOld = OLD + '/Documents';
        const one = docsOld + '/Blue/1.mp3';
        const db = createLocalDb({ storage: memory(), storageKey: 'kaona:orphan' });
        // The version before, after the app's folder moved: the folder scanned empty, its rows dropped, the like left.
        await db.folders.add(docsOld);
        await db.likes.set(oldId(one), true);
        const phone = iphone({ docs: NEW + '/Documents', files: (folder) => [folder + '/Blue/1.mp3'] });
        let library = await libraryOn(db, phone.platform, memory());
        assert.deepEqual(library.folders.map((f) => f.path), [NEW + '/Documents'], 'the folder follows');
        assert.deepEqual((await db.settings.get('local:roots')).docs.former, [docsOld], 'kept until its songs are there');
        await library.rescan();
        const idOne = newId('docs', 'Blue/1.mp3');
        assert.ok(library.getTrackSync(idOne));
        // The next start knows which old id was that song's.
        library = await libraryOn(db, phone.platform, memory());
        assert.equal(library.isLiked(idOne), true);
        assert.deepEqual((await db.likes.list()).map((l) => l.trackId), [idOne]);
        assert.deepEqual((await db.settings.get('local:roots')).docs.former, []);
    });

    await test('local ids: a folder iOS no longer gives keeps its songs, and comes back chosen again', async () => {
        const docs = NEW + '/Documents';
        const db = createLocalDb({ storage: memory(), storageKey: 'kaona:missing' });
        const phone = iphone({ docs, files: (folder) => (folder === PICKED ? [PICKED + '/a.mp3', PICKED + '/b.mp3'] : []) });
        // The picker: iOS gives the folder (its bookmark kept under a key), then the library learns of it.
        phone.platform.pickFolders = async () => { phone.state.folders = [{ key: 'f1', name: 'Musique', path: PICKED, missing: false, cloud: false }]; return [docs, PICKED]; };
        let library = await libraryOn(db, phone.platform, memory());
        await library.addFolders();
        assert.deepEqual(phone.state.forgotten, []);
        const idA = newId('f1', 'a.mp3');
        assert.deepEqual(library.allLocalTracks().map((t) => t.id).sort(), [idA, newId('f1', 'b.mp3')].sort());
        assert.deepEqual(library.folders.map((f) => [f.key, f.name, f.missing]), [['docs', '', false], ['f1', 'Musique', false]]);
        await library.toggleLike(idA);

        // Its bookmark no longer resolves: nothing scanned there, nothing dropped.
        phone.state.folders = [{ key: 'f1', name: 'Musique', path: PICKED, missing: true }];
        library = await libraryOn(db, phone.platform, memory());
        assert.equal(library.folders.find((f) => f.key === 'f1').missing, true);
        phone.state.scans.length = 0;
        await library.rescan();
        assert.deepEqual(phone.state.scans, [docs]);
        assert.equal(library.allLocalTracks().length, 2);

        // Given, but not readable right now: nothing dropped either.
        phone.state.folders = [{ key: 'f1', name: 'Musique', path: PICKED, missing: false }];
        const dead = iphone({ docs, folders: phone.state.folders, unreadable: [PICKED] });
        library = await libraryOn(db, dead.platform, memory());
        const r = await library.rescan();
        assert.equal(library.allLocalTracks().length, 2);
        assert.equal(r.errors.length, 1);

        // iOS has not answered at all (a slow start): as last time, nothing scanned in the chosen folder.
        const slow = iphone({ docs, folders: null });
        library = await libraryOn(db, slow.platform, memory());
        assert.equal(library.folders.find((f) => f.key === 'f1').waiting, true);
        assert.ok(library.getTrackSync(idA), 'its id did not change');

        // « Choisir à nouveau »: the folder is elsewhere now, its songs keep their ids and the like.
        const elsewhere = PICKED.replace('Musique', 'Music 2');
        const back = iphone({ docs, folders: [{ key: 'f1', name: 'Musique', path: PICKED, missing: true }], files: (folder) => (folder === elsewhere ? [elsewhere + '/a.mp3', elsewhere + '/b.mp3'] : []) });
        back.platform.relinkRoot = async (key) => { back.state.folders = [{ key, name: 'Music 2', path: elsewhere, missing: false }]; return back.state.folders[0]; };
        library = await libraryOn(db, back.platform, memory());
        await library.relinkFolder(PICKED);
        assert.deepEqual(library.folders.map((f) => [f.path, f.key, f.missing]), [[docs, 'docs', false], [elsewhere, 'f1', false]]);
        assert.equal(library.getTrackSync(idA).path, elsewhere + '/a.mp3');
        assert.equal(library.isLiked(idA), true);

        // Removed: its tracks go, and iOS is told to take the access back.
        await library.removeFolder(elsewhere);
        assert.deepEqual(back.state.forgotten, ['f1']);
        assert.equal(library.allLocalTracks().length, 0);
        assert.deepEqual(Object.keys(await db.settings.get('local:roots')), ['docs']);
    });

    await test('local ids: a pass cut short after the database is finished at the next start', async () => {
        const db = createLocalDb({ storage: memory(), storageKey: 'kaona:pending' });
        const storage = memory();
        const a = oldId(OLD + '/Documents/a.mp3');
        storage.setItem('kaona:player:v1', JSON.stringify({ queue: [a] }));
        await db.settings.set('local:ids:pending', { ids: [[a, 'local:ios-abc']], pairs: [] });
        await libraryOn(db, iphone({ docs: NEW + '/Documents' }).platform, storage);
        assert.deepEqual(JSON.parse(storage.getItem('kaona:player:v1')), { queue: ['local:ios-abc'] });
        assert.equal(await db.settings.get('local:ids:pending', null), null);
    });

    await test('opened files: a file of the Files app plays outside the library, and joins it when asked', async () => {
        const docs = NEW + '/Documents';
        const tmp = NEW + '/tmp/opened/Song.mp3';
        const db = createLocalDb({ storage: memory(), storageKey: 'kaona:opened' });
        const onDisk = [];
        const phone = iphone({ docs, files: (folder) => (folder === docs ? onDisk : []) });
        phone.platform.readAudioFile = async (path) => ({ path, title: 'Song', artist: 'Ann', album: 'Blue', durationMs: 61000, artworkPath: NEW + '/Library/Caches/app/covers/s.jpg' });
        phone.platform.importAudioFile = async (path) => { const dest = docs + '/' + path.split('/').pop(); onDisk.push(dest); return dest; };
        const library = await libraryOn(db, phone.platform, memory());
        const played = [];
        const toasts = [];
        const player = { playTracks: (ids, i, kind, title) => played.push({ ids, kind, title }) };
        const opened = createOpenedFiles({ platform: phone.platform, library, getPlayer: () => player, toast: (m, ms, action) => toasts.push({ m, action }) });
        assert.equal(await opened.open([tmp]), true);
        const id = played[0].ids[0];
        assert.ok(isOpenedId(id));
        assert.equal(played[0].kind, 'file');
        assert.deepEqual(opened.track(id), { id, title: 'Song', artist: 'Ann', album: 'Blue', cover: phone.platform.fileUrl(NEW + '/Library/Caches/app/covers/s.jpg'), duration: 61, streamUrl: phone.platform.fileUrl(tmp) });
        assert.equal(library.getTrackSync(id), null, 'not a song of the library');
        assert.equal(library.allLocalTracks().length, 0);
        // The player's host answers for it, counts no listen, and the heart adds it to the music.
        const listens = [];
        const host = createHost({ library, listenRule: { started: (x) => listens.push(x), onEvent() {} }, app: { openedFiles: opened } });
        assert.equal(host.getTrackSync(id).title, 'Song');
        assert.equal((await host.resolveTrack(id)).streamUrl, phone.platform.fileUrl(tmp));
        host.onTrackPlayed(id, 'file');
        assert.deepEqual(listens, []);
        // « Ajouter à ma musique » (the toast's button): copied into the app's folder, a local track like any other.
        assert.ok(toasts[0].action && typeof toasts[0].action.onclick === 'function');
        const localId = await opened.add(id);
        assert.equal(localId, newId('docs', 'Song.mp3'));
        assert.equal(library.getTrackSync(localId).path, docs + '/Song.mp3');
        assert.deepEqual(library.folders.map((f) => f.key), ['docs'], 'the app’s folder joined the library with it');
        // Opened again from its place in the library (« Ouvrir avec » on a file of a music folder): the library's song plays.
        assert.equal(await opened.open([tmp], '/private' + docs + '/Song.mp3'), true);
        assert.deepEqual(played[1].ids, [localId]);
        // A format the iPhone does not read is said, not played.
        assert.equal(await opened.open([NEW + '/tmp/opened/x.ogg']), false);
        assert.equal(played.length, 2);
        assert.match(toasts.at(-1).m, /OGG/);
    });

    await test('local ids: the SQLite side, in one transaction (rekeyLocal of sql-db.js)', async () => {
        let sqlite;
        const warn = process.emitWarning;
        process.emitWarning = () => {}; // « SQLite is an experimental feature »
        try { sqlite = await import('node:sqlite'); } catch { sqlite = null; } finally { process.emitWarning = warn; }
        if (!sqlite || !sqlite.DatabaseSync) return; // a Node without SQLite: the localStorage twin above stands for it
        const raw = new sqlite.DatabaseSync(':memory:');
        const fs = await import('node:fs');
        raw.exec(fs.readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
        raw.exec('alter table local_playlist_items add column snapshot text; alter table local_tracks add column lyrics text; alter table local_tracks add column replay_gain real;');
        raw.exec('create table if not exists offline_tracks (track_id text primary key, path text not null, size integer not null default 0, cover_path text, snapshot text, added_at integer not null);');
        raw.exec('alter table local_tracks add column codec text; alter table local_tracks add column bit_rate integer; alter table local_tracks add column sample_rate integer; alter table local_tracks add column bit_depth integer; alter table local_tracks add column channels integer;');
        const bind = (params) => Object.fromEntries((params || []).map((p, i) => ['$' + (i + 1), typeof p === 'boolean' ? Number(p) : (p === undefined ? null : p)]));
        const executed = [];
        const conn = {
            execute: async (sql, params = []) => { executed.push(sql); execute(raw, sql, params); },
            select: async (sql, params = []) => raw.prepare(sql).all(bind(params)).map((r) => ({ ...r })),
        };
        const db = createSqlDb(conn);
        const docsOld = OLD + '/Documents';
        const one = docsOld + "/It's/1.mp3";
        const two = docsOld + '/Blue/2.mp3';
        await db.folders.add(docsOld);
        await db.tracks.upsertMany([row(one, docsOld, { artworkPath: OLD + '/Library/Caches/app/covers/c.jpg' }), row(two, docsOld)]);
        await db.tracks.incrementPlay(oldId(one), 5);
        await db.likes.set(oldId(one), true);
        await db.playLog.add({ trackId: oldId(two), startedAt: 1, msPlayed: 2, durationMs: 3, counted: true });
        await db.playlists.create({ id: 'p1', title: 'P' });
        await db.playlists.setItems('p1', [{ trackId: oldId(one), snapshot: { id: oldId(one), path: one, folder: docsOld, title: "l'été; \"quoted\"" } }, { trackId: 'sub:s:1', snapshot: null }]);
        await db.settings.set('lyrics:' + oldId(one), 'la; la');
        await db.settings.set('ui:lang', 'fr');
        const roots = [{ key: DOCS_KEY, path: NEW + '/Documents' }];
        const plan = planMoves({ tracks: await db.tracks.all(), folders: await db.folders.list(), roots, known: null });
        executed.length = 0;
        const n = await db.rekeyLocal({ ...plan, marker: ['local:ids:pending', { ids: plan.ids, pairs: plan.pairs }] });
        assert.ok(n > 0);
        const writes = executed.filter((s) => !/^\s*select/i.test(s));
        assert.equal(writes.length, 1, 'one call');
        assert.match(writes[0], /^begin immediate;[\s\S]*commit;$/);
        const idOne = newId('docs', "It's/1.mp3");
        const idTwo = newId('docs', 'Blue/2.mp3');
        const tracks = await db.tracks.all();
        assert.deepEqual(tracks.map((t) => t.id).sort(), [idOne, idTwo].sort());
        const t1 = tracks.find((t) => t.id === idOne);
        assert.deepEqual([t1.path, t1.folder, t1.artworkPath, t1.playCount], [NEW + "/Documents/It's/1.mp3", NEW + '/Documents', NEW + '/Library/Caches/app/covers/c.jpg', 1]);
        assert.deepEqual((await db.folders.list()).map((f) => f.path), [NEW + '/Documents']);
        assert.deepEqual((await db.likes.list()).map((l) => l.trackId), [idOne]);
        assert.deepEqual((await db.playLog.all()).map((e) => e.trackId), [idTwo]);
        const items = await db.playlists.items('p1');
        assert.deepEqual(items.map((it) => it.trackId), [idOne, 'sub:s:1']);
        assert.deepEqual(items[0].snapshot, { id: idOne, path: NEW + "/Documents/It's/1.mp3", folder: NEW + '/Documents', title: "l'été; \"quoted\"" });
        assert.equal(await db.settings.get('lyrics:' + idOne), 'la; la');
        assert.equal(await db.settings.get('lyrics:' + oldId(one), null), null);
        assert.equal(await db.settings.get('ui:lang'), 'fr');
        assert.deepEqual(await db.settings.get('local:ids:pending'), { ids: plan.ids, pairs: plan.pairs });
        // Again with the same plan: the rows are no longer there under their old ids, nothing breaks.
        await db.rekeyLocal(plan);
        assert.deepEqual((await db.tracks.all()).map((t) => t.id).sort(), [idOne, idTwo].sort());
        // And what the plan says now: nothing.
        const again = planMoves({ tracks: await db.tracks.all(), folders: await db.folders.list(), roots, known: { docs: { path: NEW + '/Documents', former: [] } } });
        assert.equal(await db.rekeyLocal(again), 0);
        // A list that fails leaves nothing behind (a statement that cannot run, after one that could).
        const conn2 = { ...conn, select: async (sql, params) => (/from likes/.test(sql) ? [{ track_id: idOne }] : conn.select(sql, params)), execute: async (sql, params = []) => { if (/^begin/.test(sql)) return conn.execute(sql.replace('commit;', 'insert into nowhere values (1);\ncommit;'), params); try { raw.exec(sql); } catch { /* no transaction there */ } } };
        await assert.rejects(createSqlDb(conn2).rekeyLocal({ ids: [[idOne, 'local:ios-zzz']] }));
        assert.deepEqual((await db.likes.list()).map((l) => l.trackId), [idOne], 'rolled back');
        raw.close();
    });
}
