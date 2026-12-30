// The playlists placed in « Radios » (the side bar of a computer): shown in that folder in place of their own.
// Only the display moves: the playlist stays where it is at its source, and goes back to its folder at will.
//
//   setting radios:playlists   { <name>: { v: <rank>, at } | { gone: true, at } }   (timed-map.js, on every device)
//
// The name is the same on every device: a Kaolu playlist's own id, a source's playlist as
// `<the source's account id>|<the playlist's id there>` (a row's id is each device's own).

import { timedOf, plainOf, stampPlain } from './timed-map.js';

export const SHELF_KEY = 'radios:playlists';
export const SHELF_MAX = 150; // a synced setting holds 15 KB (settings-sync.js)

/** The playlist's name on the account; '' when it has none (a folder, « Titres likés », a source that is gone). */
export function shelfName(library, p) {
    if (!p || !p.id || p.folder || p.pinned) return '';
    if (!p.serverId) return String(p.id);
    const row = (library.allServers || library.servers || []).find((s) => s.id === p.serverId);
    if (!row || p.subId == null || typeof library.accountSourceId !== 'function') return '';
    return library.accountSourceId(row) + '|' + p.subId;
}

/** `names` in their order in the folder: by rank, then as they were placed. */
export function shelfOrder(timed) {
    const at = timedOf(timed);
    return Object.entries(plainOf(at)).sort((a, b) => (Number(a[1]) || 0) - (Number(b[1]) || 0) || at[a[0]].at - at[b[0]].at).map(([k]) => k);
}

/** The map once the names are these, in this order. */
export function shelfWith(timed, names, now) {
    return stampPlain(timed, Object.fromEntries([...new Set(names)].filter(Boolean).slice(0, SHELF_MAX).map((n, i) => [n, i])), now);
}

export function createRadioShelf({ db, library, onChange = () => {}, now = () => Date.now() }) {
    let timed = {};
    let names = [];
    let chain = Promise.resolve();
    const adopt = (v) => { timed = timedOf(v); names = shelfOrder(timed); };
    const load = async () => { adopt(await db.settings.get(SHELF_KEY, null).catch(() => null)); onChange(); };
    // One write after the other: each starts from what is kept (another device's change may have come in between).
    function write(next) {
        chain = chain.catch(() => {}).then(async () => {
            adopt(await db.settings.get(SHELF_KEY, null).catch(() => null));
            const v = shelfWith(timed, next(names.slice()), now());
            await db.settings.set(SHELF_KEY, v);
            adopt(v);
            onChange();
        });
        return chain;
    }
    const nameOf = (p) => shelfName(library, p);
    return {
        load,
        nameOf,
        has: (p) => { const n = nameOf(p); return !!n && names.includes(n); },
        /** Those of `list` that are in the folder, in its order. */
        pick(list) {
            const by = new Map(list.map((p) => [nameOf(p), p]));
            return names.map((n) => by.get(n)).filter(Boolean);
        },
        place: (p) => { const n = nameOf(p); return n ? write((l) => [...l.filter((x) => x !== n), n]) : Promise.resolve(); },
        takeOut: (p) => { const n = nameOf(p); return write((l) => l.filter((x) => x !== n)); },
        /** The ones shown here in a new order; those of a source that is not here keep their place after. */
        reorder(list) {
            const moved = list.map(nameOf).filter(Boolean);
            return write((l) => [...moved.filter((n) => l.includes(n)), ...l.filter((n) => !moved.includes(n))]);
        },
    };
}

// The side bar's (app.js), for the playlists' right click (library-playlists-ui.js).
let current = null;
export const setRadioShelf = (x) => { current = x; };
export const radioShelf = () => current;
