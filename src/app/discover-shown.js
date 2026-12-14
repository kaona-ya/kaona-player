// Découvrir's memory of what it showed ('discover:shown', on this device
// only: never in SHARED_SETTINGS), so the page goes deeper day after day
// instead of showing the same top of the lists:
//
//   { [nameKey]: { d, l, n, p } }   d: first day of its showing, l: last day,
//                                   n: days shown, p: day played from Découvrir
//
//   - its score is multiplied by 0.6 to the power of n;
//   - shown 3 days and never played: hidden 30 days;
//   - played from Découvrir: hidden 60 days;
//   - 3000 names at most, each forgotten 60 days after its last day; past
//     3000, the ones that hide nothing go first (a page shows some 180 new
//     names a day: the 3000 latest would bring hidden ones back in 17 days).
//
// The day's page stays put: what is marked today counts from tomorrow on
// (view(day) reads the log as it was before `day`), so a build done again
// in the day (a partial one, another seed) ranks as the first one did.
//
// The key is the engine's (recommend.js's nameKey): the first artist and
// the title without its brackets, folded. Not library.js's matchNamed key.

import { fold, cleanTitle } from './match.js';
import { dayOf } from './discover-sample.js';

export const SHOWN_KEY = 'discover:shown';
export const SHOWN = { penalty: 0.6, hideAfter: 3, hideDays: 30, playedDays: 60, max: 3000, keepDays: 60 };

// recommend.js's firstArtist and nameKey, copied (the same key, tested).
const firstArtist = (t) => String((t && t.artist) || '').split(/,|&| feat\.? | ft\.? | featuring | x /i)[0].trim();
export const nameKey = (artist, title) => fold(firstArtist({ artist })) + '|' + fold(cleanTitle(title || ''));
export const shownKey = (t) => (typeof t === 'string' ? t : nameKey(t && t.artist, t && t.title));

/// Days it was shown before `day` that still count: today's showing counts
/// from tomorrow, and a showing 30 days old is forgotten (a new chance).
export function shownCount(e, day) {
    if (!e || !e.n) return 0;
    if (e.l >= day) return Math.max(0, e.n - 1);
    if (day - e.l > SHOWN.hideDays) return 0;
    return e.n;
}

/// Left out of the lanes on `day`: played from Découvrir these 60 days, or
/// shown 3 days without being played these 30 days. Never on a day it was
/// shown already (the day's page stays put).
export function shownHidden(e, day) {
    if (!e) return false;
    if (e.p && e.p < day && day - e.p <= SHOWN.playedDays) return true;
    if (e.l >= day) return false;
    const playedInRun = !!e.p && e.p >= e.d;
    return !playedInRun && e.n >= SHOWN.hideAfter && day - e.l <= SHOWN.hideDays;
}

/// What its score is multiplied by on `day`: 0 hidden, else 0.6^n.
export const shownFactor = (e, day) => (shownHidden(e, day) ? 0 : SHOWN.penalty ** shownCount(e, day));

// An entry as kept (anything else, from a store edited by hand: none).
const entryOf = (log, k) => { const e = log[k]; return e && typeof e === 'object' && !Array.isArray(e) ? e : null; };

/// Marks `keys` shown on `day` (once a day each). Returns the log.
export function markShown(log, keys, day) {
    for (const k of keys) {
        if (!k) continue;
        const e = entryOf(log, k);
        if (!e || (e.l < day && day - e.l > SHOWN.hideDays)) {
            // First showing, or the first after a month away: a new run.
            log[k] = { d: day, l: day, n: 1, ...(e && e.p ? { p: e.p } : {}) };
        } else if (e.l < day) {
            e.l = day;
            e.n = (e.n || 0) + 1;
        }
    }
    return log;
}

/// Marks `keys` played from Découvrir on `day`.
export function markPlayed(log, keys, day) {
    for (const k of keys) {
        if (!k) continue;
        const e = entryOf(log, k) || (log[k] = { d: day, l: day, n: 1 });
        e.p = day;
    }
    return log;
}

const lastOf = (e) => Math.max(Number(e.l) || 0, Number(e.p) || 0);
/// Still hides its song on a day after `day` (played these 60 days, or shown
/// 3 days and not played these 30): kept before the others.
export const shownHides = (e, day) => !!e && (
    (!!e.p && day - e.p <= SHOWN.playedDays)
    || (!(e.p && e.p >= e.d) && (e.n || 0) >= SHOWN.hideAfter && day - e.l <= SHOWN.hideDays));

/// Forgets what is 60 days old, then keeps 3000: the ones still hiding their
/// song first, then the latest.
export function pruneShown(log, day, { max = SHOWN.max, keepDays = SHOWN.keepDays } = {}) {
    let entries = Object.entries(log || {}).filter(([k, e]) => k && e && typeof e === 'object' && !Array.isArray(e) && day - lastOf(e) <= keepDays);
    if (entries.length > max) {
        const rank = (e) => (shownHides(e, day) ? 1 : 0);
        entries = entries.sort((a, b) => rank(b[1]) - rank(a[1]) || lastOf(b[1]) - lastOf(a[1])).slice(0, max);
    }
    return Object.fromEntries(entries);
}

export function createShownLog({ db, now = () => Date.now() }) {
    let log = null;
    let loading = null;
    const today = () => dayOf(now());

    async function load() {
        if (log) return log;
        if (!loading) {
            loading = (async () => {
                const v = await db.settings.get(SHOWN_KEY, null).catch(() => null);
                log = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
                for (const k of Object.keys(log)) if (!entryOf(log, k)) delete log[k];
                return log;
            })().finally(() => { loading = null; });
        }
        return loading;
    }
    // One write after the other, the log pruned each time.
    let writing = Promise.resolve();
    const save = () => {
        writing = writing.then(async () => {
            log = pruneShown(log, today());
            try { await db.settings.set(SHOWN_KEY, log); } catch (e) { console.warn('[découvrir]', e.message || e); }
        });
        return writing;
    };
    const keysOf = (list) => (Array.isArray(list) ? list : [list]).map(shownKey).filter((k) => k && k !== '|');

    /// The log as it was before `day` (today by default), for a build.
    /// `engine(k)`: the days shown as recommend.js takes them (`shown`),
    /// Infinity when hidden (0.6^Infinity = 0).
    async function view(day = today()) {
        await load();
        const at = (k) => log[shownKey(k)];
        return {
            day,
            count: (k) => shownCount(at(k), day),
            hidden: (k) => shownHidden(at(k), day),
            factor: (k) => shownFactor(at(k), day),
            engine: (k) => (shownHidden(at(k), day) ? Infinity : shownCount(at(k), day)),
        };
    }
    /// The cards shown (tracks, or nameKeys), once a day each.
    async function mark(list, day = today()) {
        await load();
        const keys = keysOf(list);
        if (!keys.length) return;
        const before = JSON.stringify(keys.map((k) => log[k] || null));
        markShown(log, keys, day);
        if (JSON.stringify(keys.map((k) => log[k] || null)) !== before) await save();
    }
    /// A card played from Découvrir.
    async function played(list, day = today()) {
        await load();
        const keys = keysOf(list);
        if (!keys.length) return;
        markPlayed(log, keys, day);
        await save();
    }
    return {
        load, view, mark, played,
        get size() { return log ? Object.keys(log).length : 0; },
        get log() { return log; },
    };
}
