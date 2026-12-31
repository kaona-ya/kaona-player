// The names given to the bar's folders, on every device (src/app/folder-names.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { folderKeyOf, folderNameOf, withFolderName, shared, namesOf, FOLDER_NAMES_KEY, FOLDER_NAME_MAX } from '../src/app/folder-names.js';
import { SHARED_SETTINGS } from '../src/app/settings-sync.js';

// The same two sources on two devices: a row's id is each device's own, its account id is the same.
const device = (prefix) => {
    const rows = [{ id: prefix + '1', url: 'https://music.example.com' }, { id: prefix + '2', url: 'spotify' }];
    return { servers: rows, accountSourceId: (row) => 'src:' + row.url };
};

export async function folderNamesTests(test) {
    const [desk, phone] = [device('d'), device('p')];

    await test('folder names: a source\'s folder renamed on a computer has that name on a phone, whose rows have other ids', () => {
        assert.ok(SHARED_SETTINGS.includes(FOLDER_NAMES_KEY), 'the setting follows the account');
        const names = withFolderName({}, desk, 'srv:d1', '  Le   salon ', 'Jellyfin');
        assert.equal(folderNameOf(names, desk, 'srv:d1'), 'Le salon');
        assert.equal(folderNameOf(names, phone, 'srv:p1'), 'Le salon');
        assert.equal(folderNameOf(names, phone, 'srv:p2'), '', 'the other source keeps its own');
        assert.equal(JSON.stringify(names).includes('srv:'), false, 'nothing of this device in it');
        const both = withFolderName(names, phone, 'kaona', 'Mes listes', 'Kaolu');
        assert.equal(folderNameOf(both, desk, 'kaona'), 'Mes listes');
        assert.equal(folderNameOf(both, desk, 'srv:d1'), 'Le salon');
        assert.equal(withFolderName({}, desk, 'radios', 'x'.repeat(200)).radios.length, FOLDER_NAME_MAX);
    });

    await test('folder names: a former name of this device moves under the source\'s id, and never over a newer one', () => {
        const before = { 'srv:d1': 'Salon', 'srv:gone': 'Vieux', kaona: 'Moi' };
        assert.equal(folderNameOf(before, desk, 'srv:d1'), 'Salon', 'read as before until moved');
        assert.equal(folderNameOf(before, phone, 'srv:p1'), '', 'the phone cannot know whose it is');
        assert.equal(shared(before, phone), null, 'nor move it');
        const moved = shared(before, desk);
        assert.equal(folderNameOf(moved, phone, 'srv:p1'), 'Salon');
        assert.equal(moved['srv:gone'], 'Vieux', 'a source that is not here is left alone');
        assert.equal(shared(moved, desk), null, 'once');
        // Another device named it, or gave it its own name back, since.
        const newer = withFolderName(before, phone, 'srv:p1', 'Cuisine', 'Jellyfin');
        assert.equal(folderNameOf(shared(newer, desk), desk, 'srv:d1'), 'Cuisine');
        const own = withFolderName(before, phone, 'srv:p1', '', 'Jellyfin');
        assert.equal(folderNameOf(shared(own, desk), desk, 'srv:d1'), '');
        const back = withFolderName(moved, desk, 'srv:d1', 'Jellyfin', 'Jellyfin');
        assert.equal(folderNameOf(back, phone, 'srv:p1'), '');
    });

    await test('folder names: what is no map, or no longer a source, is no name', () => {
        assert.deepEqual(namesOf(null), {});
        assert.deepEqual(namesOf(['a']), {});
        assert.equal(folderKeyOf(desk, 'srv:nope'), '');
        assert.equal(folderNameOf({ kaona: 3 }, desk, 'kaona'), '');
    });
}
