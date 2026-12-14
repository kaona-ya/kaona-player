// Découvrir's page of the day, kept on the device ('discover:page', never in
// SHARED_SETTINGS): built at the first visit of the day (not at start), read
// again for the rest of it, so a chip, another view or another of the day's
// seeds never asks the sources again. Yesterday's stays too, for offline (or
// a today that failed); the day before goes.
//
//   { v: 3, day, lbMode,
//     seeds: [{ key, seed: { id, title, artist, cover }, at, partial, redone?, trimmed?,
//               lanes: { mix, soundcloud, lastfm, listenbrainz, deezer, peers },
//               why, names, counts }],
//     snaps: { id: snapshot },          the songs of both days, to find them again
//     eve: { day, lbMode, seeds } | null }
//
// That is what load() and entry() give (lanes of ids, why and names by id).
// Kept, an entry names each song once (`ids`, the lanes by place in it) and
// leaves out what its cards repeat: a day of three seeds, some sixty songs
// each, is about 95 KB so.
//
// A build left partial (neighbours being computed, a source cut at 8 s) is
// made once more, 30 min later, without searching SoundCloud ('kept').
// At start, the ghosts of the page (named:…, SoundCloud's) are adopted again
// from their snapshots (adopt(id, snap): library.adoptSnapshot), as radio.js
// does for the mixes. The value stays within 100 KB: past it, yesterday's
// details go first, then yesterday (it served only while today's was not
// built), today's lean snapshots, the whys and names of the seeds not shown,
// those seeds, the whys and names of the others, then only the lanes' tails;
// never of the seed being kept while the others have some. An entry that
// lost part of its build says so (trimmed): rebuilt once, 'kept'.

import { dayOf, lbModeOf } from './discover-sample.js';

export const PAGE_KEY = 'discover:page';
export const PAGE_V = 3;
export const REDO_MS = 30 * 60 * 1000;
export const PAGE_MAX_BYTES = 100 * 1024;
export const PAGE_LANES = ['mix', 'soundcloud', 'lastfm', 'listenbrainz', 'deezer', 'peers'];

// What a snapshot does not need to find a song again (its server gives the
// rest back once loaded): itemTrack puts back a server song's source and ids,
// a video's address, a ghost's kind.
// The quality fields (bitRate, codec…) come back from the source with the song.
const SNAP_DROP = new Set(['id', 'artworkPath', 'trackNo', 'discNo', 'year', 'genre', 'createdAt', 'playCount', 'addedAt', 'lastPlayedAt', 'folderCover', 'bitRate', 'codec', 'sampleRate', 'bitDepth', 'channels', 'lossless']);
const SUB_DROP = new Set(['source', 'serverId', 'subId']);
const YT_DROP = new Set(['source', 'videoId', 'url', 'channel']);

/// A track's snapshot, smaller: no empty field, nothing its id gives back.
export function slimSnapshot(id, snap) {
    if (!snap || typeof snap !== 'object') return null;
    const s = String(id);
    const sub = s.startsWith('sub:');
    const yt = s.startsWith('yt:');
    const out = {};
    for (const [k, v] of Object.entries(snap)) {
        if (v == null || v === '' || SNAP_DROP.has(k)) continue;
        if ((sub && SUB_DROP.has(k)) || (yt && YT_DROP.has(k))) continue;
        if (!sub && !yt && ((k === 'source' && v === 'ghost') || (k === 'access' && v === 'elsewhere'))) continue;
        out[k] = v;
    }
    return out;
}

const bytesOf = (v) => {
    const s = JSON.stringify(v);
    return typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : s.length;
};
export const pageBytes = bytesOf;

const seedOf = (s) => ({ id: String((s && s.id) || ''), title: (s && s.title) || '', artist: (s && s.artist) || '', cover: (s && s.cover) || '' });
const lanesOf = (e) => Object.values((e && e.lanes) || {}).filter(Array.isArray).flat();
// The songs of entries as the page reads them (their lanes, their seed).
const idsOf = (entries) => {
    const ids = new Set();
    for (const e of entries) {
        for (const id of lanesOf(e)) if (id) ids.add(String(id));
        if (e.seed && e.seed.id) ids.add(String(e.seed.id));
    }
    return ids;
};
// What a card of recommend.js says when it says nothing (put back on reading).
const WHY_DEFAULTS = { fb: 0, fbp: 0, own: false };

// An entry as kept: each song's id once (`ids`), its lanes, why and names
// by place in it; without what every card repeats (the seed, the time of the
// build, the defaults; where it comes from and a source's link, once each in
// `refs`) nor a name's key its id says (named:<key>), nor its length and
// MusicBrainz id when its snapshot (`snaps`) says them (_s: 1 the length, 2 the mbid).
function packEntry(e, snaps = {}) {
    const ids = [];
    const place = new Map();
    const ref = (id) => { const k = String(id); if (!place.has(k)) { place.set(k, ids.length); ids.push(k); } return place.get(k); };
    const refs = [];
    const known = new Map();
    const intern = (o) => { const k = JSON.stringify(o); if (!known.has(k)) { known.set(k, refs.length); refs.push(o); } return known.get(k); };
    const lanes = {};
    for (const [k, v] of Object.entries(e.lanes || {})) if (Array.isArray(v)) lanes[k] = v.filter(Boolean).map(ref);
    const seed = seedOf(e.seed);
    const whys = ids.map((id) => [id, e.why && e.why[id]]).filter(([, w]) => w && typeof w === 'object');
    const ats = new Set(whys.map(([, w]) => w.at));
    const wat = ats.size === 1 ? [...ats][0] : undefined;
    const why = {};
    for (const [id, w] of whys) {
        const { seed: ws, at, ...rest } = w;
        const card = {};
        for (const [k, v] of Object.entries(rest)) if (!(k in WHY_DEFAULTS && WHY_DEFAULTS[k] === v)) card[k] = v;
        if (card.from && typeof card.from === 'object') card.from = intern(card.from);
        if (Array.isArray(card.parts)) card.parts = card.parts.map((x) => (x && x.l && typeof x.l === 'object' ? { ...x, l: intern(x.l) } : x));
        if (ws && !(ws.id === seed.id && ws.title === seed.title && ws.artist === seed.artist)) card.seed = ws;
        if (at !== undefined && at !== wat) card.at = at;
        why[place.get(id)] = card;
    }
    const names = {};
    for (const id of ids) {
        const x = e.names && e.names[id];
        if (!x || typeof x !== 'object') continue;
        const { key, ...rest } = x;
        const n = key && id === 'named:' + key ? rest : { ...x };
        const s = snaps[id];
        let flags = 0;
        if (s && n.durationMs !== undefined && s.durationMs === n.durationMs) { delete n.durationMs; flags |= 1; }
        if (s && n.mbid !== undefined && s.mbid === n.mbid) { delete n.mbid; flags |= 2; }
        if (flags) n._s = flags;
        names[place.get(id)] = n;
    }
    return {
        key: e.key, seed, at: Number(e.at) || 0, partial: !!e.partial, ...(e.redone ? { redone: true } : {}), ...(e.trimmed ? { trimmed: true } : {}),
        ids, lanes, why, ...(wat !== undefined ? { wat } : {}), ...(refs.length ? { refs } : {}), names, counts: e.counts || {},
    };
}

/// An entry as the page reads it: { key, seed, at, partial, redone?, trimmed?,
/// lanes: { lane: [id] }, why: { id: card }, names: { id: name }, counts }
/// (trimmed: lanes cut, or whys and names left out, to keep within 100 KB).
export function unpackEntry(p, snaps = {}) {
    if (!p) return null;
    if (!Array.isArray(p.ids)) return p; // as the page gave it
    const ids = p.ids;
    const refs = Array.isArray(p.refs) ? p.refs : [];
    const seed = seedOf(p.seed);
    const lanes = {};
    for (const [k, v] of Object.entries(p.lanes || {})) lanes[k] = (Array.isArray(v) ? v : []).map((i) => ids[i]).filter(Boolean);
    const why = {};
    for (const [i, w] of Object.entries(p.why || {})) {
        const id = ids[i];
        if (!id || !w) continue;
        const card = { seed: { id: seed.id, title: seed.title, artist: seed.artist }, ...WHY_DEFAULTS, ...w, ...(w.at === undefined && p.wat !== undefined ? { at: p.wat } : {}) };
        if (typeof card.from === 'number') card.from = { ...refs[card.from] };
        if (Array.isArray(card.parts)) card.parts = card.parts.map((x) => (x && typeof x.l === 'number' ? { ...x, l: { ...refs[x.l] } } : x));
        why[id] = card;
    }
    const names = {};
    for (const [i, x] of Object.entries(p.names || {})) {
        const id = ids[i];
        if (!id || !x) continue;
        const { _s: flags, ...n } = x;
        if (!n.key && id.startsWith('named:')) n.key = id.slice(6);
        const s = (snaps && snaps[id]) || {};
        if (flags & 1) n.durationMs = s.durationMs;
        if (flags & 2) n.mbid = s.mbid;
        names[id] = n;
    }
    return { key: p.key, seed, at: Number(p.at) || 0, partial: !!p.partial, ...(p.redone ? { redone: true } : {}), ...(p.trimmed ? { trimmed: true } : {}), lanes, why, names, counts: p.counts || {} };
}

/// The kept value read on `day`: today's page and yesterday's, as kept
/// (null each when there is none; the day before yesterday's is gone).
export function rollPage(stored, day) {
    if (!stored || stored.v !== PAGE_V || !Array.isArray(stored.seeds)) return { today: null, eve: null };
    const own = { day: stored.day, lbMode: stored.lbMode, seeds: stored.seeds };
    if (stored.day === day) return { today: own, eve: stored.eve && stored.eve.day === day - 1 && Array.isArray(stored.eve.seeds) ? stored.eve : null };
    if (stored.day === day - 1) return { today: null, eve: own };
    return { today: null, eve: null };
}

// An entry's lanes cut to `k`, its whys and names left out: marked trimmed
// when it lost something.
const trimLanes = (e, k) => {
    const cut = Object.values(e.lanes || {}).some((ids) => Array.isArray(ids) && ids.length > k);
    return cut ? { ...e, trimmed: true, lanes: Object.fromEntries(Object.entries(e.lanes || {}).map(([l, ids]) => [l, (ids || []).slice(0, k)])) } : e;
};
const bareOf = (e) => {
    const has = (o) => !!o && Object.keys(o).length > 0;
    return has(e.why) || has(e.names) ? { ...e, trimmed: true, why: {}, names: {} } : e;
};
// Lean snapshots, when room is short: no copy of his own servers' songs (his
// index finds them again), no cover of a name (the card's gradient stands in).
const leanSnap = (id, s) => {
    if (id.startsWith('sub:') && !s.service) return null;
    if (id.startsWith('named:') && s.cover) { const { cover, ...rest } = s; return rest; }
    return s;
};

/// The value to keep: today's `seeds` and yesterday's page (entries as the
/// page reads them), with the snapshots they need (`snaps`: slimmed); within
/// `max` bytes: yesterday's details go first, then its lean snapshots,
/// yesterday, today's lean snapshots, the whys and names of the seeds not
/// `current`, those seeds, the whys and names of the others, the lanes'
/// tails, the oldest seeds. `keep` (the seed being kept) loses nothing while
/// the others have something to give.
export function packPage({ day, lbMode, seeds, eve = null, snaps = {}, current = null, keep = null, max = PAGE_MAX_BYTES }) {
    const assemble = (p) => {
        const keep = {};
        const add = (ids, lean) => {
            for (const id of ids) {
                const s = snaps[id];
                if (!s || keep[id]) continue;
                const v = lean ? leanSnap(id, s) : s;
                if (v) keep[id] = v;
            }
        };
        add(idsOf(p.seeds), !!p.lean);
        if (p.eve) add(idsOf(p.eve.seeds), !!p.eveLean);
        const pack = (e) => packEntry(e, keep);
        return { v: PAGE_V, day, lbMode, seeds: p.seeds.map(pack), snaps: keep, eve: p.eve ? { day: p.eve.day, lbMode: p.eve.lbMode, seeds: p.eve.seeds.map(pack) } : null };
    };
    const shown = current ? new Set(current) : null;
    const kept = (e) => keep != null && e.key === keep;
    // The newest `n`, the seed being kept among them.
    const newest = (list, n) => list.slice().sort((a, b) => (kept(b) - kept(a)) || (b.at || 0) - (a.at || 0)).slice(0, n);
    const isShown = (e) => kept(e) || !shown || shown.has(e.key);
    // The day's seeds shown (the newest build when none of them is built).
    const shownOnly = (list) => { const l = list.filter(isShown); return l.length ? l : newest(list, 1); };
    // Every seed but the one being kept (`all`: the shown ones too).
    const others = (list, fn, all = false) => list.map((e) => (kept(e) || (!all && isShown(e)) ? e : fn(e)));
    const bareEve = (p) => p.eve && { ...p.eve, seeds: p.eve.seeds.map((e) => ({ ...e, why: {}, names: {} })) };
    const today = (seedsOf) => (p) => ({ ...p, eve: null, lean: true, seeds: seedsOf(p.seeds) });
    const steps = [
        (p) => p,
        (p) => ({ ...p, eve: bareEve(p) }),
        (p) => ({ ...p, eve: bareEve(p), eveLean: true }),
        (p) => ({ ...p, eve: null }),
        today((l) => l),
        today((l) => others(l, bareOf)),
        today((l) => shownOnly(l)),
        today((l) => others(shownOnly(l), bareOf, true)),
        ...[15, 10, 6].map((k) => today((l) => others(shownOnly(l), (e) => trimLanes(bareOf(e), k), true))),
        ...[3, 1].map((n) => today((l) => others(newest(l, n), (e) => trimLanes(bareOf(e), 6), true))),
        // The seed being kept alone does not fit: it gives too.
        ...[15, 6].map((k) => today((l) => newest(l, 1).map((e) => trimLanes(bareOf(e), k)))),
    ];
    let out = null;
    for (const step of steps) {
        out = assemble(step({ seeds, eve }));
        if (bytesOf(out) <= max) return out;
    }
    return out;
}

/// The one rebuild of a partial build: due 30 min after it, made 'kept';
/// of a trimmed one (cut to keep within 100 KB): at once, 'kept'.
export const redoDue = (e, at) => (e && !e.redone && ((e.partial && at - (Number(e.at) || 0) >= REDO_MS) || e.trimmed) ? 'kept' : null);

export function createDiscoverCache({ db, now = () => Date.now(), snapshot = null, adopt = null, has = null, maxBytes = PAGE_MAX_BYTES }) {
    const today = () => dayOf(now());
    let stored;   // the value kept (undefined: not read yet)
    // One change after the other: two seeds built side by side both stay.
    let queue = Promise.resolve();
    const serial = (fn) => (...args) => { const p = queue.then(() => fn(...args)); queue = p.catch(() => {}); return p; };

    async function read() {
        if (stored !== undefined) return stored;
        stored = await db.settings.get(PAGE_KEY, null).catch(() => null);
        if (!stored || stored.v !== PAGE_V) stored = null;
        return stored;
    }
    let writing = Promise.resolve();
    const write = (v) => {
        stored = v;
        writing = writing.then(() => db.settings.set(PAGE_KEY, v).catch((e) => console.warn('[découvrir]', e.message || e)));
        return writing;
    };
    // Kept entries as the page reads them, with the snapshots of `v`.
    const open = (list, v) => (list || []).map((e) => unpackEntry(e, (v && v.snaps) || {}));
    const openPage = (p, v) => (p ? { day: p.day, lbMode: p.lbMode, seeds: open(p.seeds, v) } : null);

    /// Today's page and yesterday's ({ day, lbMode, seeds }, null when none).
    /// What has had its day goes from the device.
    async function load() {
        const day = today();
        const v = await read();
        const r = rollPage(v, day);
        const out = { today: openPage(r.today, v), eve: openPage(r.eve, v) };
        if (v && !r.today && !r.eve) await write(null);
        else if (v && v.eve && !(r.today && r.eve)) {
            // The day before yesterday's: left out.
            await write(packPage({ day: v.day, lbMode: v.lbMode, seeds: (out.today || out.eve).seeds, snaps: v.snaps || {}, max: maxBytes }));
        }
        return out;
    }

    /// Today's build of a seed (null: not built today).
    async function entry(key) {
        const v = await read();
        const r = rollPage(v, today());
        const e = r.today && r.today.seeds.find((x) => x.key === key);
        return e ? unpackEntry(e, v.snaps || {}) : null;
    }

    /// Keeps a seed's build for today: { key, seed, partial, lanes, why,
    /// names, counts } (`at`: now). Built again the same day, it is the one
    /// rebuild (redone). `current`: the keys of the day's seeds shown (the
    /// others go first when the value grows too big).
    async function put(e, { lbMode = '', current = null } = {}) {
        if (!e || !e.key) return null;
        const day = today();
        const v = await read();
        const r = rollPage(v, day);
        const seeds = r.today ? open(r.today.seeds, v) : [];
        const at = seeds.findIndex((x) => x.key === e.key);
        const next = { ...e, seed: seedOf(e.seed), at: Number(e.at) || now(), partial: !!e.partial, ...(at >= 0 || e.redone ? { redone: true } : {}) };
        if (at >= 0) seeds[at] = next; else seeds.push(next);
        // The snapshots: what was kept, and this build's songs as the library knows them now.
        const snaps = { ...((v && v.snaps) || {}) };
        if (typeof snapshot === 'function') {
            for (const id of idsOf([next])) {
                if (id.startsWith('local:')) continue; // found again by its id
                let s = null;
                try { s = slimSnapshot(id, snapshot(id)); } catch { /* unknown */ }
                if (s) snaps[id] = s;
            }
        }
        const page = packPage({
            day, lbMode: lbMode || (r.today && r.today.lbMode) || lbModeOf(day), seeds,
            eve: r.eve ? { day: r.eve.day, lbMode: r.eve.lbMode, seeds: open(r.eve.seeds, v) } : null,
            snaps, current: current ? [...current, e.key] : null, keep: e.key, max: maxBytes,
        });
        await write(page);
        return openPage(page, page);
    }

    /// 'kept' when the seed's build is partial (30 min on) or trimmed, and
    /// due for its one rebuild.
    async function redo(key) {
        const r = rollPage(await read(), today());
        return redoDue(r.today && r.today.seeds.find((x) => x.key === key), now());
    }

    /// At start: the ghosts of today's and yesterday's pages (names,
    /// SoundCloud's songs, videos) this session does not know, adopted again
    /// from their snapshots. His own servers' songs are left to his index
    /// (`own`: them too). Returns how many.
    async function readopt({ own = false } = {}) {
        if (typeof adopt !== 'function') return 0;
        const v = await read();
        const r = rollPage(v, today());
        const snaps = (v && v.snaps) || {};
        let n = 0;
        for (const id of idsOf([...open(r.today && r.today.seeds, v), ...open(r.eve && r.eve.seeds, v)])) {
            const s = snaps[id];
            if (!s || (!own && id.startsWith('sub:') && !s.service)) continue;
            try {
                if (typeof has === 'function' && has(id)) continue;
                if (adopt(id, s)) n++;
            } catch { /* left */ }
        }
        return n;
    }

    /// The snapshot kept for a song of the page (null: none).
    async function snap(id) {
        const v = await read();
        return (v && v.snaps && v.snaps[id]) || null;
    }

    /// A card out of today's lanes at once (👎, « Pas pour moi »).
    async function removeCard(id) {
        const day = today();
        const v = await read();
        const r = rollPage(v, day);
        const all = r.today ? open(r.today.seeds, v) : [];
        if (!all.some((e) => lanesOf(e).includes(id))) return false;
        const seeds = all.map((e) => ({ ...e, lanes: Object.fromEntries(Object.entries(e.lanes).map(([k, ids]) => [k, ids.filter((x) => x !== id)])) }));
        await write(packPage({ day, lbMode: r.today.lbMode, seeds, eve: r.eve ? { ...r.eve, seeds: open(r.eve.seeds, v) } : null, snaps: v.snaps || {}, max: maxBytes }));
        return true;
    }

    return {
        load: serial(load), entry: serial(entry), put: serial(put), redo: serial(redo), readopt: serial(readopt), snap: serial(snap), removeCard: serial(removeCard),
        get bytes() { return stored ? bytesOf(stored) : 0; },
    };
}
