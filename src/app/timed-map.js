// A map that two devices can merge: each entry carries the time it was set,
// and an entry taken away stays a while as « gone », so a device that still
// has it does not bring it back.
//
//   { key: { v, at } | { gone: true, at } }
//
// Used by what follows the Kaolu Account entry by entry (account-prefs.js: the
// equalizer's own presets, the artists' photos chosen by hand, the lyrics'
// offsets, the fallback's choices, the radios kept). Pure: values in, values
// out, the same answer whichever side merges.

const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]); return o; }
    return v;
};
/// The same text for the same value, whatever the order of its keys.
export const canon = (v) => JSON.stringify(sortKeys(v === undefined ? null : v));
export const same = (a, b) => canon(a) === canon(b);

const entryOf = (e) => {
    if (!e || typeof e !== 'object') return null;
    const at = Math.round(Number(e.at));
    if (!Number.isFinite(at) || at <= 0) return null;
    return e.gone ? { gone: true, at } : { v: e.v === undefined ? null : e.v, at };
};
// Oldest first, then by key: one order for one content.
const ordered = (map) => {
    const out = {};
    for (const [k, e] of Object.entries(map).sort((a, b) => (a[1].at - b[1].at) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) out[k] = e;
    return out;
};

/// Anything stored, as a clean timed map (what is not one: empty).
export function timedOf(value) {
    const out = {};
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [k, e] of Object.entries(value)) { const c = entryOf(e); if (c) out[k] = c; }
    }
    return ordered(out);
}

// At the same time: taken away wins, then the greater text (any rule, the same on both sides).
const wins = (e, was) => e.at > was.at || (e.at === was.at && (e.gone ? !was.gone : !was.gone && canon(e.v) > canon(was.v)));

/// Two devices' maps as one: for each key, the latest entry (set or taken away).
export function mergeTimed(a, b) {
    const out = { ...timedOf(a) };
    for (const [k, e] of Object.entries(timedOf(b))) if (!out[k] || wins(e, out[k])) out[k] = e;
    return ordered(out);
}

/// The timed map after the device's plain map (`key -> value`) changed: an
/// entry that did not change keeps its time, a new or changed one gets `at`,
/// one that is no longer there becomes « gone ». `keep(key)`: an entry this
/// device cannot have (a song of a source that is not here) is left as it is.
/// `timeOf(key)`: the own time of an entry seen for the first time, when it
/// has one (when the radio was made, the choice taken), instead of the moment
/// it is looked at. One that changed, or came back, is of now: it must win
/// over what it replaces.
export function stampPlain(prev, plain, at, { keep = null, timeOf = null } = {}) {
    const was = timedOf(prev);
    const out = {};
    for (const [k, v] of Object.entries(plain || {})) {
        if (v === undefined) continue;
        const e = was[k];
        out[k] = e && !e.gone && same(e.v, v) ? e : { v, at: (!e && timeOf && timeOf(k)) || at };
    }
    for (const [k, e] of Object.entries(was)) {
        if (k in out) continue;
        out[k] = e.gone || (keep && keep(k)) ? e : { gone: true, at };
    }
    return ordered(out);
}

/// `key -> value` of what is set.
export function plainOf(timed) {
    const out = {};
    for (const [k, e] of Object.entries(timedOf(timed))) if (!e.gone) out[k] = e.v;
    return out;
}

/// The newest entries that fit in `maxChars` of JSON (the account keeps
/// 16 KB a value): the oldest are left out, and of what was taken away only
/// the `maxGone` latest are remembered. Always the newest in a row, never an
/// older one slipped in because it is smaller: two devices that each cut
/// their own map then agree on one list instead of swapping entries for ever.
/// (An entry too big to ever go is passed over, whatever is around it.)
export function fitTimed(timed, maxChars = 15000, { maxGone = 60 } = {}) {
    const newest = Object.entries(timedOf(timed)).reverse();
    const out = {};
    let size = 2;
    let gone = 0;
    for (const [k, e] of newest) {
        if (e.gone && ++gone > maxGone) continue;
        const add = JSON.stringify(k).length + JSON.stringify(e).length + 2;
        if (add > maxChars / 2) continue;
        if (size + add > maxChars) break;
        size += add;
        out[k] = e;
    }
    return ordered(out);
}

/// The same map without its oldest « gone » beyond `max` (the device's whole map does not grow for ever).
export function pruneGone(timed, max = 300) {
    const all = timedOf(timed);
    const gone = Object.keys(all).filter((k) => all[k].gone);
    for (const k of gone.slice(0, Math.max(0, gone.length - max))) delete all[k];
    return all;
}

/// What settings-sync.js merges with (MERGES): both sides' entries, cut to fit.
export const mergeFit = (maxChars = 15000) => (a, b) => fitTimed(mergeTimed(a, b), maxChars);
