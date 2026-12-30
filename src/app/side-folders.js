// Folders made by hand inside a folder of the side bar (Kaolu's playlists, a source's), as deep as wanted.
// Only the display moves: a playlist stays where it is at its source, and the order of the playlists stays the
// one kept elsewhere (library:playlistOrder, library:serverOrder), so a phone shows the same order without folders.
//
//   setting library:subfolders (timed-map.js, on every device)
//     f:<id>    { t: the bar's folder it is in, p: its parent ('' none), n: its name, r: rank, a: the playlist it follows }
//     p:<name>  the id of the folder that holds this playlist (radio-shelf.js shelfName: the same name everywhere)
//
// Pure but for createSideFolders (the store) and the registry at the end.

import { timedOf, plainOf, stampPlain, pruneGone } from './timed-map.js';

export const FOLDERS_KEY = 'library:subfolders';
export const NAME_MAX = 60;
const ROOM = 14800; // a synced setting holds 15 KB (settings-sync.js)
/** A folder's row in the bar, among the playlists' ids. */
export const rowOf = (id) => 'fold:' + id;
export const folderOf = (row) => (String(row || '').startsWith('fold:') ? String(row).slice(5) : '');

const foldersIn = (plain, top) => {
    const out = new Map();
    for (const [k, v] of Object.entries(plain)) {
        if (!k.startsWith('f:') || !v || typeof v !== 'object' || v.t !== top) continue;
        const id = k.slice(2);
        out.set(id, { id, name: String(v.n || ''), parent: String(v.p || ''), rank: Number(v.r) || 0, after: String(v.a || '') });
    }
    // A parent that is gone, or a loop two devices made: the folder comes back to the top.
    for (const id of [...out.keys()].sort()) {
        const f = out.get(id);
        const seen = new Set([id]);
        for (let p = f.parent; p; p = out.get(p).parent) {
            if (!out.has(p) || seen.has(p)) { if (!out.has(p) ? p === f.parent : p === id) f.parent = ''; break; }
            seen.add(p);
        }
    }
    return out;
};

/**
 * What the bar's folder `top` shows: `list` [{ id, name }] (its playlists, in their order) laid out as
 * [{ key, id, name } | { key, folder, name, kids: […] }].
 */
export function treeOf(timed, top, list) {
    const plain = plainOf(timed);
    const folders = foldersIn(plain, top);
    const boxes = new Map([['', []], ...[...folders.keys()].map((id) => [id, []])]);
    for (const p of list) {
        const at = p.name ? String(plain['p:' + p.name] || '') : '';
        boxes.get(folders.has(at) ? at : '').push({ key: p.id, id: p.id, name: p.name || '' });
    }
    const build = (parent) => {
        const own = boxes.get(parent);
        const names = new Set(own.map((p) => p.name).filter(Boolean));
        const subs = [...folders.values()].filter((f) => f.parent === parent).sort((a, b) => (a.rank - b.rank) || (a.id < b.id ? -1 : 1));
        const row = (f) => ({ key: rowOf(f.id), folder: f.id, name: f.name, kids: build(f.id) });
        const out = subs.filter((f) => !names.has(f.after)).map(row);
        for (const p of own) out.push(p, ...(p.name ? subs.filter((f) => f.after === p.name).map(row) : []));
        return out;
    };
    return build('');
}

/** The playlists of a tree, top to bottom. */
export const flatten = (nodes) => nodes.flatMap((n) => (n.folder ? flatten(n.kids) : [n.id]));
/** The folders of a tree with the names above them: [{ id, name, path: […] }]. */
export const foldersList = (nodes, path = []) => nodes.filter((n) => n.folder).flatMap((n) => [{ id: n.folder, name: n.name, path }, ...foldersList(n.kids, [...path, n.name])]);
/** The folder that holds the row `key`: its id, '' at the top, null when it is not there. */
export function parentOf(nodes, key, at = '') {
    for (const n of nodes) {
        if (n.key === key) return at;
        const deeper = n.folder ? parentOf(n.kids, key, n.folder) : null;
        if (deeper !== null) return deeper;
    }
    return null;
}
const nodeOf = (nodes, key) => { for (const n of nodes) { if (n.key === key) return n; const deep = n.folder && nodeOf(n.kids, key); if (deep) return deep; } return null; };
const copyOf = (nodes) => nodes.map((n) => (n.folder ? { ...n, kids: copyOf(n.kids) } : n));

/** The row `key` put in the folder `parent` ('' the top) before the row `before` (null: at its end). Null when it cannot go there. */
export function moveRow(nodes, key, parent, before = null) {
    const moving = nodeOf(nodes, key);
    if (!moving || before === key) return null;
    if (moving.folder && (parent === moving.folder || nodeOf(moving.kids, rowOf(parent)))) return null;
    const out = copyOf(nodes);
    const kidsOf = (id) => { const f = id ? nodeOf(out, rowOf(id)) : null; return id ? f && f.kids : out; };
    const from = kidsOf(parentOf(out, key));
    const to = kidsOf(parent);
    if (!to) return null;
    const [node] = from.splice(from.findIndex((n) => n.key === key), 1);
    const at = before == null ? to.length : to.findIndex((n) => n.key === before);
    to.splice(at < 0 ? to.length : at, 0, node);
    return out;
}

/** The rows of one folder in the order of `keys`. */
export function orderRows(nodes, parent, keys) {
    const out = copyOf(nodes);
    const f = parent ? nodeOf(out, rowOf(parent)) : null;
    const kids = parent ? f && f.kids : out;
    if (!kids) return null;
    const at = new Map(keys.map((k, i) => [k, i]));
    kids.sort((a, b) => (at.has(a.key) ? at.get(a.key) : 1e6) - (at.has(b.key) ? at.get(b.key) : 1e6));
    return out;
}

/** What is kept once `top` is laid out as `nodes`. A playlist that is not in `nodes` (hidden, its source away) keeps its place. */
export function plainWith(plain, top, nodes) {
    const out = { ...plain };
    for (const [k, v] of Object.entries(plain)) if (k.startsWith('f:') && v && v.t === top) delete out[k];
    const walk = (kids, parent) => {
        let after = '';
        kids.forEach((n, r) => {
            if (n.folder) { out['f:' + n.folder] = { t: top, p: parent, n: n.name, r, a: after }; walk(n.kids, n.folder); return; }
            if (!n.name) return;
            after = n.name;
            if (parent) out['p:' + n.name] = parent; else delete out['p:' + n.name];
        });
    };
    walk(nodes, '');
    return out;
}

/** A new folder, first in its parent. */
export function withFolder(plain, top, id, name, parent = '') {
    const ranks = [...foldersIn(plain, top).values()].filter((f) => f.parent === parent).map((f) => f.rank);
    return { ...plain, ['f:' + id]: { t: top, p: parent, n: name, r: Math.min(0, ...ranks) - 1, a: '' } };
}
/** A folder taken away: what it held goes up one step, nothing is lost. */
export function withoutFolder(plain, id) {
    const out = { ...plain };
    const gone = out['f:' + id];
    delete out['f:' + id];
    const up = (gone && gone.p) || '';
    for (const [k, v] of Object.entries(out)) {
        if (k.startsWith('p:') && v === id) { if (up) out[k] = up; else delete out[k]; }
        if (k.startsWith('f:') && v && v.p === id) out[k] = { ...v, p: up, a: gone.a || '', r: gone.r || 0 };
    }
    return out;
}

export function createSideFolders({ db, onChange = () => {}, now = () => Date.now(), newId = () => Math.random().toString(36).slice(2, 7), full = () => 'full' }) {
    let timed = {};
    let chain = Promise.resolve();
    const read = async () => { timed = timedOf(await db.settings.get(FOLDERS_KEY, null).catch(() => null)); };
    // One write after the other, each from what is kept (another device's change may have come in between).
    function write(change) {
        const run = chain.catch(() => {}).then(async () => {
            await read();
            const next = change(plainOf(timed));
            if (!next) return;
            let v = stampPlain(timed, next, now());
            for (const max of [60, 0]) if (JSON.stringify(v).length > ROOM) v = pruneGone(v, max);
            if (JSON.stringify(v).length > ROOM) throw new Error(full());
            await db.settings.set(FOLDERS_KEY, v);
            timed = v;
            onChange();
        });
        chain = run;
        return run;
    }
    return {
        load: async () => { await read(); onChange(); },
        any: (top) => foldersIn(plainOf(timed), top).size > 0,
        tree: (top, list) => treeOf(timed, top, list),
        create: async (top, name, parent = '') => { const id = newId(); await write((p) => withFolder(p, top, id, name.slice(0, NAME_MAX), parent)); return id; },
        rename: (id, name) => write((p) => (p['f:' + id] ? { ...p, ['f:' + id]: { ...p['f:' + id], n: name.slice(0, NAME_MAX) } } : null)),
        remove: (id) => write((p) => withoutFolder(p, id)),
        /** A playlist (its name) into a folder, or out of every one (''). */
        place: (name, id) => write((p) => { const out = { ...p }; if (id) out['p:' + name] = id; else delete out['p:' + name]; return out; }),
        /** The whole layout of `top`, after a row was dragged. */
        arrange: (top, nodes) => write((p) => plainWith(p, top, nodes)),
    };
}

// The side bar's (app.js), for the playlists' right click (library-playlists-ui.js).
let current = null;
export const setSideFolders = (x) => { current = x; };
export const sideFolders = () => current;
