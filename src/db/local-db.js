// The same data API as sql-db.js, kept in localStorage for the browser build.
// Good enough for servers, likes, settings and a play log; the browser build
// has no local folders (see README).

import { rewriteText } from '../app/local-ids.js';
import { CHANGED_KEY } from '../app/account-switch.js';

export function createLocalDb({ storageKey = 'kaona:db:v1', storage } = {}) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    const now = () => Date.now();
    let data = { tracks: [], folders: [], servers: [], playLog: [], likes: [], playlists: [], playlistItems: {}, settings: {}, seq: 1 };
    // A damaged base's text, until its copy beside is written: nothing goes over the original before that.
    let damaged = '';
    const setAside = () => { if (damaged) store.setItem(storageKey + ':abimee', damaged); damaged = ''; };
    let raw = null;
    try { raw = store && store.getItem(storageKey); } catch { /* no storage (private mode) */ }
    if (raw) {
        // Each record in its own shape: what is not keeps its empty value, the rest is read.
        const shape = (v) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);
        let whole = true;
        try {
            const read = JSON.parse(raw);
            if (shape(read) !== 'object') throw new Error('shape');
            for (const [k, v] of Object.entries(read)) {
                if (k in data && shape(v) !== shape(data[k])) whole = false;
                else data[k] = v;
            }
        } catch { whole = false; }
        if (!whole) {
            damaged = raw;
            try { setAside(); } catch { /* no room for two: tried again at each save */ }
            console.warn('[stockage] base abîmée : ' + (damaged ? 'pas de place pour sa copie, rien n’est enregistré' : 'copie gardée dans ' + storageKey + ':abimee'));
        }
    }
    const copy = (o) => ({ ...o });
    // Full (a few MB per site) or private mode: said once, the session goes on in memory.
    let saveFailed = !!damaged;
    let onSaveFailed = null;
    // Another tab changed the account since this page read the base: its copy is the last account's, never written again.
    const accountMark = () => { try { return store ? store.getItem(CHANGED_KEY) : null; } catch { return null; } };
    const openedAt = accountMark();
    let frozen = false;
    const save = () => {
        if (frozen || accountMark() !== openedAt) return;
        try { if (store) { setAside(); store.setItem(storageKey, JSON.stringify(data)); } saveFailed = false; } catch (e) {
            if (!saveFailed) {
                console.warn('[stockage] enregistrement impossible (stockage du navigateur plein ?)', e && e.name);
                if (onSaveFailed) onSaveFailed(e);
            }
            saveFailed = true;
        }
    };

    return {
        kind: 'local',
        /// `cb` hears of the first save that fails (main.js says it on screen).
        whenSaveFails(cb) { onSaveFailed = cb; if (saveFailed && cb) cb(); },
        /// Nothing more is written by this page, about to start again (account-switch.js): its copy is the last account's.
        freeze() { frozen = true; },
        /// All a person left here (account-switch.js), in one save: what stays is the folders, their songs without
        /// their play counts, and the settings `keepsSetting` keeps. `put`: settings written with it.
        async clearPerson({ keepsSetting, put = [] }) {
            for (const t of data.tracks) { t.playCount = 0; delete t.lastPlayedAt; }
            const settings = Object.fromEntries(Object.entries(data.settings).filter(([k]) => keepsSetting(k)));
            for (const [k, v] of put) settings[k] = v;
            data = { ...data, servers: [], playLog: [], likes: [], playlists: [], playlistItems: {}, offline: [], settings };
            save();
            try { if (store) store.removeItem(storageKey + ':abimee'); } catch { /* no storage */ }
            if (saveFailed) throw new Error('stockage du navigateur');
        },
        // Local ids and paths that changed (sql-db.js rekeyLocal): the same records, saved once.
        async rekeyLocal({ tracks = [], folders = [], ids = [], pairs = [], marker = null } = {}) {
            const map = new Map(ids);
            const viaText = (v) => { const a = JSON.stringify(v); const b = rewriteText(a, map, pairs); return a === b ? v : JSON.parse(b); };
            let n = 0;
            for (const m of tracks) {
                const row = data.tracks.find((t) => t.id === m.from);
                if (!row) continue;
                // « update or replace »: a row already at the new id or the new path gives way.
                data.tracks = data.tracks.filter((t) => t === row || (t.id !== m.id && t.path !== m.path));
                Object.assign(row, { id: m.id, path: m.path, folder: m.folder, artworkPath: m.artworkPath });
                n++;
            }
            for (const [from, to] of folders) {
                const row = data.folders.find((f) => f.path === from);
                if (!row) continue;
                data.folders = data.folders.filter((f) => f === row || f.path !== to);
                row.path = to;
                n++;
            }
            if (map.size) {
                const likes = [];
                for (const l of data.likes) {
                    const id = map.get(l.trackId) || l.trackId;
                    if (id !== l.trackId) n++;
                    if (!likes.some((x) => x.trackId === id)) likes.push({ ...l, trackId: id });
                }
                data.likes = likes;
                for (const e of data.playLog) if (map.has(e.trackId)) { e.trackId = map.get(e.trackId); n++; }
                for (const r of data.offline || []) if (map.has(r.trackId)) { r.trackId = map.get(r.trackId); n++; }
            }
            if (map.size || pairs.length) {
                for (const items of Object.values(data.playlistItems)) {
                    for (const it of items) {
                        const id = map.get(it.trackId) || it.trackId;
                        const snapshot = it.snapshot ? viaText(it.snapshot) : it.snapshot;
                        if (id !== it.trackId || snapshot !== it.snapshot) { it.trackId = id; it.snapshot = snapshot; n++; }
                    }
                }
                const settings = {};
                for (const [k, v] of Object.entries(data.settings)) {
                    if (/^local:(roots|ids:)/.test(k)) { settings[k] = v; continue; }
                    const key = rewriteText(k, map);
                    const value = viaText(v);
                    if (key !== k || value !== v) n++;
                    settings[key] = value;
                }
                data.settings = settings;
            }
            if (!n) return 0;
            if (marker) data.settings[marker[0]] = marker[1];
            save();
            return n;
        },
        tracks: {
            async all() { return data.tracks.map(copy); },
            async byFolder(folder) { return data.tracks.filter((t) => t.folder === folder).map(copy); },
            async count() { return data.tracks.length; },
            async upsertMany(tracks) {
                const byId = new Map(data.tracks.map((t) => [t.id, t]));
                for (const t of tracks) {
                    const prev = byId.get(t.id);
                    byId.set(t.id, Object.assign({ playCount: 0, addedAt: now() }, prev || {}, t, { source: 'local' }));
                }
                data.tracks = [...byId.values()];
                save();
            },
            async removeByFolder(folder) { data.tracks = data.tracks.filter((t) => t.folder !== folder); save(); },
            async removeMissing(folder, keepIds) {
                const keep = new Set(keepIds);
                data.tracks = data.tracks.filter((t) => t.folder !== folder || keep.has(t.id));
                save();
            },
            async incrementPlay(id, at = now()) {
                const t = data.tracks.find((x) => x.id === id);
                if (t) { t.playCount = (t.playCount || 0) + 1; t.lastPlayedAt = at; save(); }
            },
            /// Play counts put back (account-switch.js): [[id, count, last played]], never lower than those here.
            async restorePlays(rows) {
                const byId = new Map(data.tracks.map((t) => [t.id, t]));
                for (const [id, count, at] of rows) {
                    const t = byId.get(id);
                    if (!t) continue;
                    t.playCount = Math.max(t.playCount || 0, Number(count) || 0);
                    if ((Number(at) || 0) > (t.lastPlayedAt || 0)) t.lastPlayedAt = Number(at);
                }
                save();
            },
            async setDuration(id, durationMs) {
                const t = data.tracks.find((x) => x.id === id);
                if (t && !t.durationMs) { t.durationMs = durationMs; save(); }
            },
        },
        folders: {
            async list() { return data.folders.map(copy); },
            async add(path) { if (!data.folders.some((f) => f.path === path)) { data.folders.push({ path, addedAt: now(), lastScanAt: null, trackCount: 0 }); save(); } },
            async remove(path) { data.folders = data.folders.filter((f) => f.path !== path); save(); },
            async setScanned(path, trackCount) { const f = data.folders.find((x) => x.path === path); if (f) { f.lastScanAt = now(); f.trackCount = trackCount; save(); } },
        },
        servers: {
            async list() { return data.servers.map(copy); },
            async add(s) { data.servers.push(Object.assign({ kind: 'subsonic', addedAt: now() }, s)); save(); },
            async remove(id) { data.servers = data.servers.filter((s) => s.id !== id); save(); },
            async touch(id) { const s = data.servers.find((x) => x.id === id); if (s) { s.lastOkAt = now(); save(); } },
            async update(id, fields = {}) { const s = data.servers.find((x) => x.id === id); if (!s) return; for (const k of ['url', 'name', 'token', 'salt']) if (fields[k] != null) s[k] = fields[k]; save(); },
        },
        // The browser cannot download for offline use; the records exist so the
        // library and its tests run the same everywhere.
        offline: {
            async list() { return (data.offline || []).map(copy); },
            async put(row) { data.offline = (data.offline || []).filter((r) => r.trackId !== row.trackId); data.offline.push({ ...row, addedAt: row.addedAt || now() }); save(); },
            async remove(ids) { const set = new Set(ids); data.offline = (data.offline || []).filter((r) => !set.has(r.trackId)); save(); },
        },
        playLog: {
            async add(e) { data.playLog.push({ id: data.seq++, ...e, counted: e.counted ? 1 : 0, synced: 0 }); if (data.playLog.length > 5000) data.playLog = data.playLog.slice(-5000); save(); },
            // Listens read back from the Kaolu Account (account-history.js): already sent, put at their time.
            async addMany(rows) {
                for (const e of rows) data.playLog.push({ id: data.seq++, ...e, counted: e.counted ? 1 : 0, synced: e.synced ? 1 : 0 });
                data.playLog.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
                if (data.playLog.length > 5000) data.playLog = data.playLog.slice(-5000);
                save();
            },
            async unsynced(limit = 200) { return data.playLog.filter((e) => !e.synced && e.counted).slice(0, limit).map(copy); },
            async markSynced(ids) { const set = new Set(ids); for (const e of data.playLog) if (set.has(e.id)) e.synced = 1; save(); },
            async all() { return data.playLog.map(copy); },
            /// The listens of the songs whose id starts with `prefix` (a source taken away).
            async removeByPrefix(prefix) { const p = String(prefix || ''); if (!p) return; data.playLog = data.playLog.filter((e) => !String(e.trackId || '').startsWith(p)); save(); },
            async recent(limit = 50) { return data.playLog.filter((e) => e.counted).slice(-limit).reverse().map(copy); },
            // The counted ones older than `before` (ms), the latest first (history.js).
            async before(before, limit = 200) { return data.playLog.filter((e) => e.counted && e.startedAt < before).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit).map(copy); },
        },
        likes: {
            async list() { return data.likes.map(copy); },
            // `at`: when it was liked, for a heart read back from the Kaolu Account.
            async set(trackId, liked, at = now()) {
                data.likes = data.likes.filter((l) => l.trackId !== trackId);
                if (liked) data.likes.unshift({ trackId, createdAt: at, synced: false });
                save();
            },
        },
        playlists: {
            async list() { return data.playlists.map((p) => ({ ...p, count: (data.playlistItems[p.id] || []).length })).sort((a, b) => b.updatedAt - a.updatedAt); },
            async create({ id, title }) { data.playlists.push({ id, title, updatedAt: now() }); data.playlistItems[id] = []; save(); },
            async rename(id, title) { const p = data.playlists.find((x) => x.id === id); if (p) { p.title = title; p.updatedAt = Math.max(now(), p.updatedAt + 1); save(); } },
            async remove(id) { data.playlists = data.playlists.filter((x) => x.id !== id); delete data.playlistItems[id]; save(); },
            async items(id) { return (data.playlistItems[id] || []).map((it, position) => ({ position, trackId: it.trackId, snapshot: it.snapshot || null })); },
            async allItems() { return new Map(Object.keys(data.playlistItems).map((id) => [id, (data.playlistItems[id] || []).map((it, position) => ({ position, trackId: it.trackId, snapshot: it.snapshot || null }))])); },
            async setItems(id, items) {
                data.playlistItems[id] = items.map((it) => ({ trackId: it.trackId, snapshot: it.snapshot || null }));
                const p = data.playlists.find((x) => x.id === id); if (p) p.updatedAt = Math.max(now(), p.updatedAt + 1);
                save();
            },
            async replace(id, { title, items, updatedAt }) {
                const at = Number.isFinite(updatedAt) ? updatedAt : now();
                const p = data.playlists.find((x) => x.id === id);
                if (p) { p.title = title; p.updatedAt = at; } else data.playlists.push({ id, title, updatedAt: at });
                data.playlistItems[id] = items.map((it) => ({ trackId: it.trackId, snapshot: it.snapshot || null }));
                save();
            },
        },
        // A few MB only: the bulky caches (every server song) stay in memory.
        small: true,
        settings: {
            async get(key, fallback = null) { return key in data.settings ? data.settings[key] : fallback; },
            async set(key, value) { data.settings[key] = value; save(); },
        },
    };
}
