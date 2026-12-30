// What lived on the device only and now follows the Kaolu Account (Lucas, 13 Nov.
// 2026: the app removed, installed again and signed in, « il retrouve tous
// ses paramètres »). The modules keep reading and writing where they always
// did (localStorage, or a setting of this device); this file copies each of
// them into a setting that settings-sync.js shares, and back.
//
//   the device's own                      the account's setting
//   localStorage kaona:npbg               np:backdrop       the whole choice
//   localStorage kaona:lyrics:romanize    lyrics:romanize   on / off
//   localStorage kaona:eq-user-presets    eq:presets        by name
//   localStorage kaona:artist-photo-choice artists:photo    by artist
//   localStorage kaona:lyrics:offsets     lyrics:offsets    by song
//   setting kaona:alternatives            fallback:choices  by song
//   setting radios:saved                  radios:list       by seed song
//
// The first two are one value: the latest change wins (settings-sync.js).
// The others are maps merged entry by entry (timed-map.js): each entry has
// its time, one taken away stays a while as « gone ». The account keeps
// 16 KB a value, so a map sends its newest entries that fit in 15 000
// characters; the device keeps them all (the whole map beside the device's
// own copy), and an older entry goes up when room is made.
//
// A song is named by its source, never by this device's id (portable-keys.js):
// what is kept about a local file stays on the device. An entry about a song
// whose source is not on this device waits, untouched, until it is.
//
// The first time, what the device already had counts as old: the account
// wins a single value, a map takes both sides' entries. Nothing here knows a
// secret: no address but a photo's public one, no token, no cover of a server.
//
//   const prefs = createAccountPrefs({ db, storage: localStorage, adopt: settingsSync.adopt });
//   prefs.attachLibrary(library); await prefs.adopt();     at start, before the first sync
//   prefs.apply(keys)                                      settings-sync's onApplied
//   prefs.refresh()                                        a source came or went

import { NPBG_KEY, NPBG_EVENT, NPBG_DEFAULTS, sanitizeBackdrop, readBackdrop } from './np-backdrop-settings.js';
import { timedOf, mergeTimed, stampPlain, fitTimed, pruneGone, same, canon } from './timed-map.js';
import { onLocalChanged, accountApplied } from './prefs-bus.js';
import { createPortableKeys } from './portable-keys.js';
import { accountCover } from './share-card.js';

export const MAP_CHARS = 15000;

export const ROMANIZE_KEY = 'kaona:lyrics:romanize';
export const OFFSETS_KEY = 'kaona:lyrics:offsets';
export const EQ_PRESETS_KEY = 'kaona:eq-user-presets';
export const PHOTO_CHOICE_KEY = 'kaona:artist-photo-choice';
export const CHOICES_KEY = 'kaona:alternatives';
export const RADIOS_KEY = 'radios:saved';
const MAX_RADIOS = 40; // as radio.js

const readJson = (storage, key, fallback) => {
    try { const v = JSON.parse(storage.getItem(key) || 'null'); return v == null ? fallback : v; } catch { return fallback; }
};
const writeJson = (storage, key, v) => { try { storage.setItem(key, JSON.stringify(v)); } catch { /* full or private */ } };
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const text = (v, max) => String(v == null ? '' : v).slice(0, max);
const objectOf = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// ----- One value ----------------------------------------------------------

const backdrop = {
    setting: 'np:backdrop', local: NPBG_KEY, kind: 'value',
    // (readBackdrop first: it brings the sliders of before 28 Oct. into the key)
    read: ({ storage }) => { const v = readBackdrop(storage); return storage.getItem(NPBG_KEY) === null ? undefined : v; },
    // « Réinitialiser » removes the key: the defaults go up, or the account would bring the old choice back.
    cleared: () => ({ ...NPBG_DEFAULTS }),
    write: ({ storage }, v) => {
        try { storage.setItem(NPBG_KEY, JSON.stringify(sanitizeBackdrop(v))); } catch { /* full or private */ }
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') window.dispatchEvent(new Event(NPBG_EVENT));
    },
};

const romanize = {
    setting: 'lyrics:romanize', local: ROMANIZE_KEY, kind: 'value',
    read: ({ storage }) => { const v = storage.getItem(ROMANIZE_KEY); return v === null ? undefined : v !== 'off'; },
    write: ({ storage }, v) => { try { storage.setItem(ROMANIZE_KEY, v === false ? 'off' : 'on'); } catch { /* private */ } },
};

// ----- Maps ---------------------------------------------------------------

// A photo's address goes up only when it is a plain public one: never one
// that carries a parameter that could be a server's secret.
export const safePhotoUrl = (u) => typeof u === 'string' && /^https?:\/\//i.test(u) && u.length <= 400
    && !/[?&](api_?key|apikey|token|access_token|auth|password|p|t|s|u)=/i.test(u)
    // …and the rule of every picture address the account keeps (share-card.js: a Plex token, this device's own).
    && !!accountCover(u);

const photos = {
    setting: 'artists:photo', local: PHOTO_CHOICE_KEY, kind: 'map', full: 'storage',
    read: ({ storage }) => {
        const out = {};
        for (const [k, u] of Object.entries(objectOf(readJson(storage, PHOTO_CHOICE_KEY, {})))) if (k && safePhotoUrl(u)) out[k] = u;
        return out;
    },
    write: ({ storage }, full) => {
        const map = objectOf(readJson(storage, PHOTO_CHOICE_KEY, {}));
        const before = canon(map);
        for (const [k, e] of Object.entries(full)) {
            if (e.gone) delete map[k];
            else if (safePhotoUrl(e.v)) map[k] = e.v;
        }
        if (canon(map) === before) return false;
        writeJson(storage, PHOTO_CHOICE_KEY, map);
        return true;
    },
};

// A preset as the account keeps it: its ten gains and its 61-point curve to
// the hundredth of a dB (a third of the characters, nothing one can hear).
export function eqPresetOf(p) {
    if (!p || typeof p.name !== 'string' || !p.name.trim() || !Array.isArray(p.gains)) return null;
    const out = { id: text(p.id || '', 40), name: p.name.trim().slice(0, 40), gains: p.gains.slice(0, 10).map(round2), glue: !!p.glue };
    if (p.fm) out.fm = true;
    if (Array.isArray(p.curve) && p.curve.length === 61) out.curve = p.curve.map(round2);
    return out;
}
const eqPresets = {
    setting: 'eq:presets', local: EQ_PRESETS_KEY, kind: 'map', full: 'storage',
    // By name, as audio-output.js saves them (a preset saved under a name replaces the one of that name).
    read: ({ storage, times = {} }) => {
        const out = {};
        const list = readJson(storage, EQ_PRESETS_KEY, []);
        for (const p of Array.isArray(list) ? list : []) {
            const c = eqPresetOf(p);
            if (!c) continue;
            out[c.name.toLowerCase()] = c;
            // Its id says when it was saved (audio-output.js: 'user:' + the time in base 36).
            const m = /^user:([0-9a-z]+)$/.exec(c.id);
            if (m) times[c.name.toLowerCase()] = parseInt(m[1], 36);
        }
        return out;
    },
    write: ({ storage }, full) => {
        const was = readJson(storage, EQ_PRESETS_KEY, []);
        // Oldest first, as they were made.
        const list = Object.values(full).filter((e) => !e.gone).map((e) => eqPresetOf(e.v)).filter(Boolean);
        if (same((Array.isArray(was) ? was : []).map(eqPresetOf), list)) return false;
        writeJson(storage, EQ_PRESETS_KEY, list);
        return true;
    },
};

const offsets = {
    setting: 'lyrics:offsets', local: OFFSETS_KEY, kind: 'map', full: 'storage', library: true,
    read: ({ storage, keys }) => {
        const out = {};
        for (const [id, v] of Object.entries(objectOf(readJson(storage, OFFSETS_KEY, {})))) {
            const k = keys.keyOf(id);
            const n = Number(v);
            if (k && Number.isFinite(n) && n) out[k] = Math.round(n * 10) / 10;
        }
        return out;
    },
    write: ({ storage, keys }, full) => {
        const map = objectOf(readJson(storage, OFFSETS_KEY, {}));
        const before = canon(map);
        for (const [k, e] of Object.entries(full)) {
            const id = keys.idOf(k);
            if (!id) continue;
            if (e.gone) delete map[id];
            else if (Number.isFinite(Number(e.v)) && Number(e.v)) map[id] = Number(e.v);
        }
        if (canon(map) === before) return false;
        writeJson(storage, OFFSETS_KEY, map);
        return true;
    },
    keep: ({ keys }, k) => !keys.idOf(k),
};

// The fallback's choices (library.js « Fallback »): only the user's own ones
// travel (« Remplacer par… », « Ne jamais remplacer », « Refuser »), as names
// of songs. An automatic choice is found again by each device; a snapshot
// (it may hold a server's cover address) never leaves the device.
const altKey = (keys, id) => (String(id).startsWith('yt:') ? String(id) : keys.keyOf(id));
const altId = (keys, key) => (String(key).startsWith('yt:') ? String(key) : keys.idOf(key));
const choiceSig = (c) => (c ? { id: c.auto ? '' : c.id || '', auto: !!(c.id && c.auto), none: !!c.none, refused: [...(c.refused || [])].sort() } : null);
const youtubeSnapshot = (id, yt) => {
    const videoId = String(id).slice(3);
    const artist = text(yt && yt.artist, 120);
    return { id, source: 'youtube', videoId, title: text(yt && yt.title, 200), artist, channel: artist, durationMs: Number(yt && yt.durationMs) || 0, cover: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`, url: 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId) };
};
const choices = {
    setting: 'fallback:choices', local: CHOICES_KEY, kind: 'map', full: 'db', library: true,
    async read({ db, keys, times = {} }, prev = {}, waiting = new Set()) {
        const stored = objectOf(await db.settings.get(CHOICES_KEY, {}));
        const out = {};
        for (const [id, c] of Object.entries(stored)) {
            const k = keys.keyOf(id);
            if (!k || !c) continue;
            times[k] = c.at; // when it was chosen
            const v = {};
            if (c.none) v.none = true;
            else if (c.id && !c.auto) {
                const a = altKey(keys, c.id);
                if (a) {
                    v.alt = a;
                    if (a.startsWith('yt:') && c.snapshot) v.yt = { title: text(c.snapshot.title, 200), artist: text(c.snapshot.artist || c.snapshot.channel, 120), durationMs: Number(c.snapshot.durationMs) || 0 };
                }
            }
            const refused = (c.refused || []).map((x) => altKey(keys, x)).filter(Boolean);
            if (refused.length) v.refused = [...new Set(refused)].sort();
            if (Object.keys(v).length) out[k] = v;
        }
        // Chosen or refused on another device, from a source that is not here
        // (or was not when this device's copy was last written: `waiting`):
        // this device does not hold it, and it is not this device's to drop.
        for (const [k, w] of Object.entries(prev)) {
            if (!keys.idOf(k)) continue; // the song itself is not here: the whole entry waits (keep)
            const was = objectOf(w);
            const notHere = (key) => waiting.has(k) || !altId(keys, key);
            const v = out[k] || {};
            if (!v.none && !v.alt && was.alt && notHere(was.alt)) { v.alt = was.alt; if (was.yt) v.yt = was.yt; }
            const elsewhere = (was.refused || []).filter(notHere);
            if (elsewhere.length) v.refused = [...new Set([...(v.refused || []), ...elsewhere])].sort();
            if (Object.keys(v).length) out[k] = v;
        }
        return out;
    },
    partly: ({ keys }, v) => { const c = objectOf(v); return !!(c.alt && !altId(keys, c.alt)) || (c.refused || []).some((r) => !altId(keys, r)); },
    async write({ db, keys, library }, full) {
        const stored = objectOf(await db.settings.get(CHOICES_KEY, {}));
        const unknown = [];
        let changed = false;
        for (const [k, e] of Object.entries(full)) {
            const id = keys.idOf(k);
            if (!id) continue;
            const cur = stored[id] || null;
            const v = e.gone ? {} : objectOf(e.v);
            // What this device refused and has no name (a local file) stays refused here.
            const refused = [...new Set([...(v.refused || []).map((r) => altId(keys, r)).filter(Boolean), ...((cur && cur.refused) || []).filter((r) => !altKey(keys, r))])];
            const alt = v.alt ? altId(keys, v.alt) : null;
            let next = null;
            if (v.none) next = { none: true, at: e.at, refused };
            else if (alt) {
                const snapshot = alt.startsWith('yt:') ? youtubeSnapshot(alt, v.yt)
                    : (typeof library.trackSnapshot === 'function' && library.trackSnapshot(alt)) || (cur && cur.id === alt ? cur.snapshot || null : null);
                next = { id: alt, auto: false, at: e.at, snapshot, refused };
                if (!snapshot) unknown.push([id, alt]);
            } else if (cur && cur.id && cur.auto) next = { ...cur, refused }; // this device's automatic choice stays
            else if (refused.length) next = { refused, at: e.at };
            if (same(choiceSig(cur), choiceSig(next))) continue;
            if (next) stored[id] = next; else delete stored[id];
            changed = true;
        }
        if (changed) {
            await db.settings.set(CHOICES_KEY, stored);
            if (typeof library.reloadChoices === 'function') await library.reloadChoices();
        }
        // A chosen copy this device has not read yet: asked to its server, behind (never awaited at start).
        if (unknown.length && typeof library.playerTrack === 'function') fillSnapshots({ db, library }, unknown.slice(0, 20)).catch(() => {});
        return changed;
    },
    keep: ({ keys }, k) => !keys.idOf(k),
};
async function fillSnapshots({ db, library }, pairs) {
    let found = false;
    for (const [, alt] of pairs) { try { if (await library.playerTrack(alt)) found = true; } catch { /* its server is down: the automatic choice stands meanwhile */ } }
    if (!found) return;
    const stored = objectOf(await db.settings.get(CHOICES_KEY, {}));
    let changed = false;
    for (const [id, alt] of pairs) {
        const c = stored[id];
        const snapshot = c && c.id === alt && !c.snapshot && typeof library.trackSnapshot === 'function' ? library.trackSnapshot(alt) : null;
        if (snapshot) { c.snapshot = snapshot; changed = true; }
    }
    if (changed) await db.settings.set(CHOICES_KEY, stored);
    if (typeof library.reloadChoices === 'function') await library.reloadChoices();
}

// The radios kept (radio.js): which ones, by their seed song. Their songs are
// this device's own draw (dozens of ids and their snapshots: too much for the
// account, and a radio is made anew from its seed): a radio that arrives is
// drawn when it is opened.
const radios = {
    setting: 'radios:list', local: RADIOS_KEY, kind: 'map', full: 'db', library: true,
    async read({ db, keys, times = {} }) {
        const list = await db.settings.get(RADIOS_KEY, []);
        const out = {};
        for (const e of Array.isArray(list) ? list : []) {
            const k = e && keys.keyOf(e.id);
            if (!k) continue;
            out[k] = { title: text(e.title, 160), st: text(e.seed && e.seed.title, 160), sa: text(e.seed && e.seed.artist, 120) };
            times[k] = e.at; // when it was made: across devices, the 40 latest stay
        }
        return out;
    },
    async write({ db, keys }, full) {
        const stored = await db.settings.get(RADIOS_KEY, []);
        let list = Array.isArray(stored) ? stored.slice() : [];
        const before = canon(list.map((e) => e.id));
        for (const [k, e] of Object.entries(full)) {
            const id = keys.idOf(k);
            if (!id) continue;
            const i = list.findIndex((x) => x.id === id);
            if (e.gone) { if (i >= 0) list.splice(i, 1); continue; }
            if (i >= 0) continue; // here already, with its songs
            const v = objectOf(e.v);
            list.push({ id, title: text(v.title, 160), seed: { id, title: text(v.st, 160), artist: text(v.sa, 120), cover: '' }, at: e.at, ids: [], snaps: {} });
        }
        list = list.sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, MAX_RADIOS);
        if (canon(list.map((e) => e.id)) === before) return false;
        await db.settings.set(RADIOS_KEY, list);
        return true;
    },
    keep: ({ keys }, k) => !keys.idOf(k),
};

export const ACCOUNT_PREFS = [backdrop, romanize, eqPresets, photos, offsets, choices, radios];
/// The settings of ACCOUNT_PREFS that are maps (settings-sync.js merges them).
export const ACCOUNT_MAPS = ACCOUNT_PREFS.filter((i) => i.kind === 'map').map((i) => i.setting);

const fullKey = (item) => (item.full === 'db' ? `account:full:${item.setting}` : `kaona:account:${item.setting}`);

export function createAccountPrefs({ db, storage = null, adopt: adoptSetting = null, items = ACCOUNT_PREFS, now = () => Date.now(), delayMs = 400 } = {}) {
    const UNSET = {};
    const ctx = { db, storage, library: null, keys: null };
    const usable = (item) => !!storage && (!item.library || !!ctx.library);
    const timers = new Map();
    let chain = Promise.resolve(); // one copy at a time: a push never crosses an apply
    const queued = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };

    const readKept = async (item, key, fallback) => (item.full === 'db' ? db.settings.get(key, fallback) : readJson(storage, key, fallback));
    const writeKept = async (item, key, v) => (item.full === 'db' ? db.settings.set(key, v) : writeJson(storage, key, v));
    const readFull = (item) => readKept(item, fullKey(item), null);
    const writeFull = (item, full) => writeKept(item, fullKey(item), full);
    // The entries about songs that were not on this device when its copy was
    // last written: not there yet, so their absence from it means nothing —
    // even once their source has come, until they are written (applyItem).
    const waitingKey = (item) => fullKey(item) + ':waiting';
    const readWaiting = async (item) => { const w = item.keep ? await readKept(item, waitingKey(item), []) : []; return new Set(Array.isArray(w) ? w : []); };

    // The whole map as the device has it now: what changed since it was last
    // looked at gets `at`. The first look ever: `firstAt`.
    async function caughtUp(item, firstAt = null) {
        const kept = await readFull(item);
        const was = timedOf(kept);
        const waiting = await readWaiting(item);
        const times = {}; // an entry's own time, when the device knows it (read fills it)
        const plain = await item.read({ ...ctx, times }, Object.fromEntries(Object.entries(was).filter(([, e]) => !e.gone).map(([k, e]) => [k, e.v])), waiting);
        const at = now();
        // (a real date only: not one from a clock that was wrong, nor from the future)
        const timeOf = (k) => { const t = Math.round(Number(times[k])); return t > 1e12 && t <= at + 86400000 ? t : 0; };
        const full = pruneGone(stampPlain(was, plain, kept === null && firstAt !== null ? firstAt : at, { keep: item.keep ? (k) => waiting.has(k) || item.keep(ctx, k) : null, timeOf }));
        if (kept === null || !same(full, was)) await writeFull(item, full);
        return full;
    }

    // The device's own -> the account's setting.
    async function push(item) {
        if (!usable(item)) return false;
        if (item.kind === 'value') {
            const cur = await db.settings.get(item.setting, UNSET);
            let v = await item.read(ctx);
            if (v === undefined) { if (cur === UNSET || !item.cleared) return false; v = item.cleared(ctx); }
            if (cur !== UNSET && same(cur, v)) return false;
            await db.settings.set(item.setting, v);
            return true;
        }
        const out = fitTimed(await caughtUp(item), MAP_CHARS);
        const cur = await db.settings.get(item.setting, null);
        if (same(timedOf(cur), out)) return false;
        await db.settings.set(item.setting, out);
        return true;
    }

    // The account's setting -> the device's own. True when the device's copy changed.
    async function applyItem(item) {
        if (!usable(item)) return false;
        const remote = await db.settings.get(item.setting, UNSET);
        if (remote === UNSET) return false;
        if (item.kind === 'value') {
            const cur = await item.read(ctx);
            if (cur !== undefined && same(cur, remote)) return false;
            await item.write(ctx, remote);
            return true;
        }
        const mine = await caughtUp(item);
        const full = mergeTimed(mine, remote);
        if (!same(full, mine)) await writeFull(item, full);
        const changed = !!(await item.write(ctx, full));
        if (item.keep) {
            const waiting = Object.entries(full).filter(([k, e]) => !e.gone && (item.keep(ctx, k) || (item.partly && item.partly(ctx, e.v)))).map(([k]) => k);
            if (!same(waiting, [...(await readWaiting(item))])) await writeKept(item, waitingKey(item), waiting);
        }
        // What this device has that the account lacks (an entry of before, room made): up.
        const out = fitTimed(full, MAP_CHARS);
        if (!same(out, timedOf(remote))) await db.settings.set(item.setting, out);
        return changed;
    }

    const told = (item, changed) => { if (changed) accountApplied(item.local); return changed; };

    /// At start, before the first sync: what the device had before these
    /// followed the account is copied once (it counts as old); after that the
    /// setting is the reference and the device's copy is brought back to it.
    function adopt() {
        return queued(async () => {
            for (const item of items) {
                if (!usable(item)) continue;
                try {
                    const has = (await db.settings.get(item.setting, UNSET)) !== UNSET;
                    if (item.kind === 'value') {
                        if (has) { await applyItem(item); continue; }
                        const v = await item.read(ctx);
                        if (v !== undefined) await (adoptSetting || ((k, x) => db.settings.set(k, x)))(item.setting, v);
                        continue;
                    }
                    const full = await caughtUp(item, 1);
                    if (has) { await applyItem(item); continue; }
                    const out = fitTimed(full, MAP_CHARS);
                    if (Object.keys(out).length) await (adoptSetting || ((k, x) => db.settings.set(k, x)))(item.setting, out);
                } catch (e) { console.warn('[compte]', item.setting, e && e.message ? e.message : e); }
            }
        });
    }

    /// settings-sync took these keys from the account: into the device's copies, shown at once.
    function apply(keys) {
        const mine = items.filter((i) => keys.includes(i.setting));
        if (!mine.length) return Promise.resolve([]);
        return queued(async () => {
            const done = [];
            for (const item of mine) {
                try { if (told(item, await applyItem(item))) done.push(item.setting); } catch (e) { console.warn('[compte]', item.setting, e && e.message ? e.message : e); }
            }
            return done;
        });
    }

    /// A source came or went: the entries that waited for it, and the device's own about its songs.
    function refresh() {
        return queued(async () => {
            for (const item of items) {
                if (!item.library || !usable(item)) continue;
                try {
                    const has = (await db.settings.get(item.setting, UNSET)) !== UNSET;
                    if (has) told(item, await applyItem(item)); else await push(item);
                } catch (e) { console.warn('[compte]', item.setting, e && e.message ? e.message : e); }
            }
        });
    }

    function pushSoon(item) {
        clearTimeout(timers.get(item.setting));
        const t = setTimeout(() => { queued(() => push(item)).catch((e) => console.warn('[compte]', item.setting, e && e.message ? e.message : e)); }, delayMs);
        if (t && t.unref) t.unref();
        timers.set(item.setting, t);
    }
    const stop = onLocalChanged((name) => { const item = items.find((i) => i.local === name); if (item) pushSoon(item); });
    // The background's pickers announce a change by this event (np-backdrop-settings.js).
    const onBackdrop = () => { const item = items.find((i) => i.local === NPBG_KEY); if (item) pushSoon(item); };
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener(NPBG_EVENT, onBackdrop);

    return {
        adopt, apply, refresh,
        attachLibrary(library) { ctx.library = library; ctx.keys = library ? createPortableKeys(library) : null; },
        /// One of the device's keys changed (tests; the modules go through prefs-bus.js).
        pushNow: (local) => queued(async () => { const item = items.find((i) => i.local === local || i.setting === local); return item ? push(item) : false; }),
        /// Resolves once every copy asked for so far is done.
        idle: () => chain,
        stop() {
            stop();
            for (const t of timers.values()) clearTimeout(t);
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener(NPBG_EVENT, onBackdrop);
        },
        settings: items.map((i) => i.setting),
    };
}
