// « Exporter mes données » (src/app/data-export.js): on a phone the JSON file
// goes to the system's share sheet (the native engine's `share-file`, as a
// playlist's file does), on a computer to the save dialog; and no server's
// token, salt or password is ever written. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { exportMyData, exportableServer, withoutUserinfo, canShareFile, exportFileName } from '../src/app/data-export.js';

export async function dataExportTests(test) {
    const rows = [
        { id: 's1', kind: 'subsonic', name: 'NAS', url: 'https://nas.example', username: 'lucas', token: 'md5-of-password-and-salt', salt: 'abcdef', addedAt: 1, lastOkAt: 2 },
        { id: 'j1', kind: 'jellyfin', name: 'Jellyfin', url: 'http://lucas:sesame@192.0.2.10:8096/jf', username: 'lucas', token: 'jellyfin-access-token', salt: 'jellyfin-user-id', addedAt: 3, apiKey: 'a-column-added-later', password: 'never-there' },
        { id: 'u1', kind: 'uppwind', name: 'Catalogue Uppwind', url: 'https://beta.uppwind.com', username: 'Uppermost', token: '', salt: '', addedAt: 4 },
    ];
    const library = {
        exportData: async () => ({ kaona: 'export', version: 1, exportedAt: '2026-11-13T10:00:00.000Z', folders: [], servers: rows.map(exportableServer), tracks: [], likes: [{ trackId: 'sub:s1:42', likedAt: 5 }], plays: [] }),
    };
    const date = new Date('2026-11-13T22:15:00Z');

    await test('export: a server goes out with its address, name and user, never a token, a salt or a password', async () => {
        const out = rows.map(exportableServer);
        assert.deepEqual(out[0], { id: 's1', kind: 'subsonic', name: 'NAS', url: 'https://nas.example', username: 'lucas', addedAt: 1, lastOkAt: 2 });
        assert.deepEqual(Object.keys(out[1]).sort(), ['addedAt', 'id', 'kind', 'name', 'url', 'username'], 'only the fields named: a column added later stays in');
        assert.equal(out[1].url, 'http://192.0.2.10:8096/jf', 'a password typed in the address is taken off');
        const text = JSON.stringify(out);
        for (const secret of ['md5-of-password-and-salt', 'abcdef', 'jellyfin-access-token', 'jellyfin-user-id', 'sesame', 'a-column-added-later', 'never-there']) {
            assert.ok(!text.includes(secret), `« ${secret} » is not in the export`);
        }
        assert.equal(withoutUserinfo('https://nas.example/path?x=a@b'), 'https://nas.example/path?x=a@b', 'an @ further on is left alone');
        assert.equal(withoutUserinfo('https://user@nas.example'), 'https://nas.example/');
        assert.equal(withoutUserinfo(''), '');
    });

    await test('export (iPhone, Android): the file goes to the share sheet, as a playlist’s does', async () => {
        const sent = [];
        const saved = [];
        const iphone = { mobile: true, os: 'ios', nativeAudio: true, audioCommand: (cmd, args) => sent.push([cmd, args]), saveTextFile: async (...a) => { saved.push(a); throw new Error('no save dialog on a phone'); } };
        assert.equal(canShareFile(iphone), true);
        const r = await exportMyData({ library, platform: iphone, date });
        assert.deepEqual(r, { shared: true, name: 'kaona-export-2026-11-13.json', where: null });
        assert.equal(saved.length, 0, 'the save dialog is not asked for');
        assert.equal(sent.length, 1);
        const [cmd, args] = sent[0];
        assert.equal(cmd, 'share-file');
        assert.equal(args.name, exportFileName(date));
        assert.equal(args.mime, 'application/json');
        const back = JSON.parse(args.text);
        assert.equal(back.kaona, 'export');
        assert.equal(back.servers.length, 3);
        assert.equal(back.likes[0].trackId, 'sub:s1:42');
        for (const s of back.servers) assert.ok(!('token' in s) && !('salt' in s) && !('password' in s));
        assert.ok(!args.text.includes('jellyfin-access-token') && !args.text.includes('sesame'));

        const android = { mobile: true, os: 'android', nativeAudio: true, audioCommand: (cmd, args) => sent.push([cmd, args]) };
        assert.equal((await exportMyData({ library, platform: android, date })).shared, true);
        assert.equal(sent.at(-1)[0], 'share-file');
    });

    await test('export (computer, browser): the save dialog as before; cancelled says so', async () => {
        const saved = [];
        const desktop = { mobile: false, os: 'windows', audioCommand: () => { throw new Error('not the share sheet'); }, saveTextFile: async (name, text) => { saved.push([name, text]); return 'C:\\Users\\me\\Documents\\' + name; } };
        assert.equal(canShareFile(desktop), false);
        const r = await exportMyData({ library, platform: desktop, date });
        assert.equal(r.shared, false);
        assert.equal(r.where, 'C:\\Users\\me\\Documents\\kaona-export-2026-11-13.json');
        assert.equal(JSON.parse(saved[0][1]).version, 1);
        const cancelled = await exportMyData({ library, platform: { ...desktop, saveTextFile: async () => null }, date });
        assert.deepEqual([cancelled.shared, cancelled.where], [false, null]);
        // An iPhone whose native engine is turned off (Réglages): no share sheet to reach, the old path and its error.
        const plain = { mobile: true, os: 'ios', nativeAudio: false, audioCommand: () => {}, saveTextFile: async () => { throw new Error('sur téléphone, l\'export passe par la feuille de partage'); } };
        await assert.rejects(exportMyData({ library, platform: plain, date }), /feuille de partage/);
    });
}
