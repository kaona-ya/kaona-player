// The names he gave the bar's folders (Kaolu's, « Radios », each source's), the same on every device: the side bar of a
// computer, a phone's Library.
//
//   setting library:folderNames   { <the folder's name on the account>: <name, '' for its own again> }
//
// A source's folder is `srv:<row id>` on a device, and a row's id is each device's own: its name is kept under the
// source's id on the account. A name written before that is under the row's id: only the device that wrote it knows
// which source it is, and moves it (`shared`).

export const FOLDER_NAMES_KEY = 'library:folderNames';
export const FOLDER_NAME_MAX = 60;

const rowOf = (library, key) => (library.allServers || library.servers || []).find((s) => 'srv:' + s.id === key) || null;

/** A folder's name on every device: 'kaona', 'radios', a source's id on the account; '' for a source that is not here. */
export function folderKeyOf(library, key) {
    if (!String(key).startsWith('srv:')) return String(key || '');
    const row = rowOf(library, key);
    return (row && typeof library.accountSourceId === 'function' && library.accountSourceId(row)) || '';
}

export const namesOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** The name he gave the folder `key` of this device, else ''. */
export function folderNameOf(names, library, key) {
    const shared = folderKeyOf(library, key);
    const name = shared && shared in names ? names[shared] : names[key];
    return typeof name === 'string' ? name : '';
}

/** The names once this folder has that one; the same as its `own`, or none: its own again. */
export function withFolderName(names, library, key, name, own = '') {
    const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, FOLDER_NAME_MAX);
    const given = clean === own ? '' : clean;
    const shared = folderKeyOf(library, key);
    const out = { ...names };
    delete out[key];
    // Said to the other devices too: one that has not moved its former name yet does not bring it back.
    if (shared && shared !== key) out[shared] = given;
    else if (given) out[key] = given;
    return out;
}

/** The names with this device's former ones under their sources' ids, or null when there is none to move. */
export function shared(names, library) {
    const out = { ...names };
    let moved = false;
    for (const key of Object.keys(names)) {
        const to = key.startsWith('srv:') ? folderKeyOf(library, key) : '';
        if (!to) continue;
        if (!(to in out)) out[to] = names[key];
        delete out[key];
        moved = true;
    }
    return moved ? out : null;
}
