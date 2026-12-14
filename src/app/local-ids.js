// Local music where a folder's place on the device is not its name: the iPhone.
//
// iOS gives the app's own folder a new path each time the app is installed
// again (…/Containers/Data/Application/<UUID>/Documents), and a folder chosen
// in Files is reached through a bookmark that may resolve somewhere else
// tomorrow. So there a local id does not hash the file's path: it hashes a
// LOGICAL path, « ios:<root key>/<path under that root> », the root being the
// app's folder (key « docs ») or a chosen folder (its key, kept with its
// bookmark by KaonaFolders, KaonaAudio.swift). The database keeps real paths,
// moved to where the roots are today at each start (planMoves).
//
// Everywhere else (`roots` null) an id is 'local:' + hash(path), as it always
// was: nothing here changes a computer's or an Android phone's ids.
//
// Pure: no database, no platform. library.js drives it, both databases use
// rewriteText (sql-db.js, local-db.js rekeyLocal).

import { hash } from './dom.js';

export const DOCS_KEY = 'docs';

// An app's data folder on iOS, the simulator's included:
// <anything>/Containers/Data/Application/<UUID>.
const CONTAINER = /^(.*?\/Containers\/Data\/Application\/[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})(?=\/|$)/;
export const containerOf = (path) => { const m = CONTAINER.exec(String(path || '')); return m ? m[1] : ''; };

const trimRoot = (p) => String(p || '').replace(/\/+$/, '');
export const isUnder = (path, root) => { const r = trimRoot(root); return !!r && (path === r || String(path).startsWith(r + '/')); };

/// « ios:<key>/<relative path> » for a file under one of the roots (the deepest one), else null.
/// The relative part in NFC: a name that comes back composed differently is the same file.
export function logicalPath(path, roots) {
    const p = String(path || '');
    let best = null;
    for (const r of roots || []) {
        const root = trimRoot(r && r.path);
        if (root && r.key && isUnder(p, root) && (!best || root.length > best.root.length)) best = { key: r.key, root };
    }
    if (!best) return null;
    return `ios:${best.key}/${p.slice(best.root.length).replace(/^\/+/, '').normalize('NFC')}`;
}

/// A local track's id. With roots, from its logical path, in a shape no path-hashed id has
/// (« local:ios-… »: an old id and a new one never meet); without, from the path itself.
export function localIdFor(path, roots) {
    const logical = roots ? logicalPath(path, roots) : null;
    return logical ? 'local:ios-' + hash(logical) : 'local:' + hash(String(path));
}

/// `path` moved by the first pair it is under (the longest old prefix first).
export function rebase(path, pairs) {
    if (!path) return path;
    for (const [from, to] of pairs) if (isUnder(path, from)) return to + String(path).slice(trimRoot(from).length);
    return path;
}

const byLongest = (pairs) => [...pairs].sort((a, b) => b[0].length - a[0].length);

/// What to change in the database so that it agrees with today's roots.
///   tracks, folders : the database's rows (db.tracks.all(), db.folders.list())
///   roots           : [{ key, path }] today; the app's folder is DOCS_KEY
///   known           : what was written last time, { [key]: { path, former } }, or null the first time
/// Gives { tracks: [{ from, id, path, folder, artworkPath }], folders: [[old, new]],
/// ids: [[old, new]], pairs: [[old prefix, new prefix]], former: [paths] }.
/// `former`: the paths the app's folder had while ids hashed paths, kept until that folder has been
/// scanned again and its songs can tell which old ids were theirs (a like may outlive its row: an
/// older version dropped the rows of a folder it no longer found).
export function planMoves({ tracks = [], folders = [], roots = [], known = null }) {
    const docs = roots.find((r) => r.key === DOCS_KEY);
    const container = docs ? containerOf(docs.path) : '';
    // A chosen folder may sit in ANOTHER app's data folder (Files › Sur mon iPhone › that app):
    // what is under a chosen root, at its path of today or of last time, is never the app's own.
    const chosen = [];
    const pairs = [];
    for (const r of roots) {
        if (r.key === DOCS_KEY) continue;
        const before = known && known[r.key] && known[r.key].path;
        chosen.push(r.path);
        if (before && before !== r.path) { chosen.push(before); pairs.push([trimRoot(before), trimRoot(r.path)]); }
    }
    const own = (p) => !!p && !chosen.some((c) => isUnder(p, c));
    // The app's own folder as it was under other installs.
    if (container) {
        const seen = new Set();
        const note = (p) => { const c = own(p) ? containerOf(p) : ''; if (c && c !== container && !seen.has(c)) { seen.add(c); pairs.push([c, container]); } };
        for (const t of tracks) { note(t.path); note(t.folder); note(t.artworkPath); }
        for (const f of folders) note(f.path);
    }
    const sorted = byLongest(pairs);
    const ids = new Map();
    const out = { tracks: [], folders: [], ids: [], pairs: sorted, former: [] };
    for (const t of tracks) {
        const path = rebase(t.path, sorted);
        const folder = rebase(t.folder, sorted);
        const artworkPath = rebase(t.artworkPath, sorted) || null;
        const id = localIdFor(path, roots);
        if (id === t.id && path === t.path && folder === t.folder && artworkPath === (t.artworkPath || null)) continue;
        out.tracks.push({ from: t.id, id, path, folder, artworkPath });
        if (id !== t.id && !ids.has(t.id)) ids.set(t.id, id);
    }
    for (const f of folders) {
        const path = rebase(f.path, sorted);
        if (path !== f.path) out.folders.push([f.path, path]);
    }
    // The first time: every folder of the database was the app's own, under the ids of before.
    // Once that folder has been scanned again (`scanned`, library.js noteScan), each song there
    // says which old ids were its own, whether or not its row had survived.
    const former = known ? ((known[DOCS_KEY] && known[DOCS_KEY].former) || []) : [...new Set(folders.map((f) => trimRoot(f.path)))];
    if (docs && former.length) {
        const root = trimRoot(docs.path);
        const here = known && known[DOCS_KEY] && known[DOCS_KEY].scanned ? tracks.map((t) => rebase(t.path, sorted)).filter((p) => isUnder(p, root)) : [];
        if (here.length) {
            for (const p of here) {
                const rel = p.slice(root.length);
                const id = localIdFor(p, roots);
                for (const f of former) { const old = 'local:' + hash(f + rel); if (old !== id && !ids.has(old)) ids.set(old, id); }
            }
        } else out.former = former;
    }
    out.ids = [...ids];
    return out;
}

// An id as text holds it: « local:<hash> », or « local%3A<hash> » in an address. Not the
// « album:local:<hash> » of a local album (hashed from its names, not from a path).
const ID_TOKEN = /local(:|%3[Aa])([0-9a-z]{1,11})(?![0-9A-Za-z-])/g;

/// `text` (a JSON value, a key, an address) with the ids of `ids` (a Map, old → new) and the
/// paths under the old prefixes of `pairs` replaced. Anything else is left as it is.
export function rewriteText(text, ids, pairs = []) {
    let s = String(text);
    if (ids && ids.size && s.includes('local')) {
        s = s.replace(ID_TOKEN, (m, sep, h, at, all) => {
            if (/album(:|%3[Aa])$/.test(all.slice(Math.max(0, at - 8), at))) return m;
            const to = ids.get('local:' + h);
            if (!to) return m;
            return sep === ':' ? to : encodeURIComponent(to);
        });
    }
    for (const [from, to] of pairs) {
        // In JSON: a string that starts with the prefix. In an address (asset://localhost/<path>): encoded.
        const a = JSON.stringify(from).slice(1, -1);
        const b = JSON.stringify(to).slice(1, -1);
        if (s.includes(a)) s = s.split('"' + a + '/').join('"' + b + '/').split('"' + a + '"').join('"' + b + '"').split('"' + a + '\\"').join('"' + b + '\\"');
        const ea = encodeURIComponent(from);
        if (s.includes(ea)) s = s.split(ea + '%2F').join(encodeURIComponent(to) + '%2F');
    }
    return s;
}

/// The same for what a page keeps in its own storage (the player's queue, the recent screens):
/// every value that changes is written back. Safe to run twice.
export function rewriteStorage(storage, ids, pairs = []) {
    if (!storage) return 0;
    const map = ids instanceof Map ? ids : new Map(ids || []);
    let changed = 0;
    const keys = [];
    try { for (let i = 0; i < storage.length; i++) keys.push(storage.key(i)); } catch { return 0; }
    for (const k of keys) {
        try {
            const v = storage.getItem(k);
            if (typeof v !== 'string') continue;
            const next = rewriteText(v, map, pairs);
            if (next !== v) { storage.setItem(k, next); changed++; }
        } catch { /* a value that will not write stays */ }
    }
    return changed;
}
