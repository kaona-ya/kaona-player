// A rescan drops the songs whose files are gone, and those only: a folder that does not open, a folder inside
// it, a file that could not be read keep their songs, plays and dates. The real library on the real SQL
// database (node:sqlite), with made-up songs. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { sqlite } from './check-playlist-writes.mjs';

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const FILES = ['D:\\Musique\\Aube\\1.flac', 'D:\\Musique\\Aube\\2.flac', 'D:\\Musique\\Auberge\\3.flac', 'D:\\Musique\\4.flac'];
const ROOT = 'D:\\Musique';
const track = (path) => ({ path, folder: ROOT, title: path.split('\\').pop(), artist: 'Ann', album: 'Aube', durationMs: 1000, fileSize: 10, modifiedMs: 5, codec: 'FLAC' });

async function computer(db, answer) {
    const platform = {
        kind: 'test', canScanFolders: true, fileUrl: (p) => 'file://' + p, pickFolders: async () => [ROOT],
        scanFolders: async (_folders, _progress, known) => answer.next(known),
    };
    const kaona = createKaonaClient({ db });
    await kaona.load();
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    return library;
}
const names = async (db) => (await db.tracks.all()).map((t) => t.path.slice(ROOT.length + 1)).sort();

export async function scanKeepsTests(test) {
    for (const [base, make] of [['SQL', sqlite], ['web', async () => ({ db: createLocalDb({ storage: memoryStorage() }), close() {} })]]) {
        await test(`library: a rescan keeps the songs it could not read (${base})`, async () => {
            const { db, close } = await make();
            const answer = { next: () => ({ tracks: FILES.map(track), unchanged: [], errors: [] }) };
            const library = await computer(db, answer);
            await library.addFolders();
            assert.equal((await names(db)).length, 4);
            const first = (await db.tracks.all()).find((t) => t.path === FILES[0]);
            await db.tracks.incrementPlay(first.id, 1234);

            // The disk is unplugged: the folder does not open.
            answer.next = () => ({ tracks: [], unchanged: [], errors: [], unreadable: [ROOT], kept: [] });
            for (const incremental of [true, false]) {
                const r = await library.rescan(undefined, { incremental });
                assert.deepEqual(r.unreadable, [ROOT], 'said');
                assert.equal((await names(db)).length, 4, 'every song is still there');
            }
            assert.equal((await db.tracks.all()).find((t) => t.id === first.id).playCount, 1, 'with its plays');

            // A folder inside does not open: its songs only are kept, a file really gone is dropped.
            answer.next = () => ({ tracks: [], unchanged: [FILES[2]], errors: [], unreadable: ['D:\\Musique\\Aube'], kept: [] });
            let r = await library.rescan(undefined, { incremental: true });
            assert.deepEqual(await names(db), ['Aube\\1.flac', 'Aube\\2.flac', 'Auberge\\3.flac']);
            assert.equal(r.count, 3);
            assert.deepEqual(r.unreadable, []);

            // A folder whose name begins the same is another folder.
            answer.next = () => ({ tracks: [], unchanged: [FILES[1]], errors: [], unreadable: ['D:\\Musique\\Aub'], kept: [FILES[0]] });
            r = await library.rescan(undefined, { incremental: true });
            assert.deepEqual(await names(db), ['Aube\\1.flac', 'Aube\\2.flac'], 'the file in use is kept, the one that is gone is not');

            // Everything deleted for good: nothing is left.
            answer.next = () => ({ tracks: [], unchanged: [], errors: [], unreadable: [], kept: [] });
            await library.rescan();
            assert.deepEqual(await names(db), []);
            close();
        });
    }

    await test('database: many rows, one write', async () => {
        const { db, sent, close } = await sqlite();
        const rows = Array.from({ length: 300 }, (_, i) => ({ ...track(`D:\\Musique\\${i}.flac`), id: `local:n${i}` }));
        await db.tracks.upsertMany(rows);
        for (let i = 0; i < 50; i++) await db.playLog.add({ trackId: `local:n${i}`, startedAt: i + 1, msPlayed: 1000, durationMs: 1000, counted: true });
        const waiting = await db.playLog.unsynced();
        sent.length = 0;
        await db.tracks.removeMissing(ROOT, rows.slice(0, 7).map((t) => t.id));
        await db.playLog.markSynced(waiting.slice(0, 40).map((e) => e.id));
        await db.playLog.markSynced([]);
        assert.equal(sent.length, 2);
        assert.equal(await db.tracks.count(), 7);
        assert.equal((await db.playLog.unsynced()).length, waiting.length - 40);
        close();
    });
}
