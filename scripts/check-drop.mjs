// A drop on the window (drop.js): what is a song, what is a folder, which
// folders a song outside the library brings in; a song opened with Kaona
// (« Ouvrir avec », open_url.rs) plays the same way. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { sortDropped, foldersFor, setupDrop } from '../src/app/drop.js';

export async function dropTests(test) {
    await test('drop: folders join the library, songs outside it bring their folder (asked first)', () => {
        const r = sortDropped(['E:\\Musique\\Daft Punk - Discovery (2001)', 'C:\\Users\\me\\Downloads\\One More Time.MP3', 'C:\\Users\\me\\Downloads\\pochette.jpg', 'D:\\Vrac\\a.flac']);
        assert.deepEqual(r.folders, ['E:\\Musique\\Daft Punk - Discovery (2001)']);
        assert.deepEqual(r.files, ['C:\\Users\\me\\Downloads\\One More Time.MP3', 'D:\\Vrac\\a.flac']);
        assert.equal(r.ignored, 1, 'the cover is not audio');
        // A path with its separators lost is no place on the disk: nothing is added.
        assert.deepEqual(sortDropped(['D:Vracmusique\u0001 - Titre.mp3']), { files: [], folders: [], ignored: 1 });
        const lib = ['E:\\Musique', 'D:\\Vrac\\'];
        assert.deepEqual(foldersFor(r.files, lib), ['C:\\Users\\me\\Downloads'], 'only the one outside');
        assert.deepEqual(foldersFor(['e:/musique/x/y.mp3'], lib), [], 'case and slashes do not matter');
        assert.deepEqual(foldersFor(['E:\\Musique2\\y.mp3'], lib), ['E:\\Musique2'], 'a neighbour is not inside');
    });
    await test('drop: a song opened with Kaona (« Ouvrir avec ») plays, without a drop zone', async () => {
        const el = () => ({ setAttribute() {}, append() {}, replaceChildren() {}, addEventListener() {} });
        const before = globalThis.document;
        globalThis.document = { createElement: el, createTextNode: () => ({}), body: el() };
        try {
            const played = [];
            const toasts = [];
            const library = {
                folders: [{ path: 'E:/Musique' }],
                localIdForPath: (p) => 'local:' + p,
                getTrackSync: (id) => ({ id }),
                addFolderPaths: async () => { throw new Error('no folder to add'); },
            };
            const player = { playTracks: (ids, i, kind, title) => played.push({ ids, kind, title }) };
            // No onFileDrop (a page without the drop): open() is still there.
            const open = setupDrop({ platform: {}, library, getPlayer: () => player, toast: (m) => toasts.push(m) });
            assert.equal(typeof open, 'function');
            open(['E:/Musique/a.flac', 'E:/Musique/b.mp3']);
            await new Promise((r) => setTimeout(r, 0));
            assert.equal(played.length, 1, toasts.join(' | '));
            assert.deepEqual(played[0].ids, ['local:E:/Musique/a.flac', 'local:E:/Musique/b.mp3']);
            assert.equal(played[0].kind, 'drop');
            assert.ok(played[0].title && played[0].title !== 'drop.openedCtx', 'its own title: ' + played[0].title);
        } finally {
            globalThis.document = before;
        }
    });
}
