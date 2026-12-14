// Découvrir's draws, the same all day (pure: no DOM, no network).
//
//   dayOf(ms)                 the day number (UTC, as radio.js's mixes)
//   seeded(list, seed)        the same shuffle for one seed (radio.js's)
//   deepSample(list, key)     a lane past the top of its list: its first 8,
//                             plus 7 drawn among its ranks 9 to 50, the same
//                             for one key (`${day}|${seedKey}`)
//   lbModeOf(day)             ListenBrainz's radio mode of the day: easy,
//                             medium, hard in turn (kaona-api takes `mode`)

export const DAY_MS = 86400000;
export const dayOf = (ms = Date.now()) => Math.floor(ms / DAY_MS);

// The same shuffle for one seed (a day, a song): the draw stays put.
// (radio.js's own, copied: it is not exported there.)
export function seeded(list, seed) {
    let h = 2166136261 ^ String(seed).split('').reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619), 0);
    const rnd = () => { h += 0x6d2b79f5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

export const DEEP = { top: 8, more: 7, upTo: 50 };
export const sampleKey = (day, seedKey) => `${day}|${seedKey}`;

/// `list` ranked best first: its first `top`, then `more` drawn among the
/// ranks after them up to `upTo` (9 to 50), kept in their rank order. The
/// same ranks for one key: the lane of a seed stays put all day, another
/// day digs elsewhere in the same (cached) list.
export function deepSample(list, key, { top = DEEP.top, more = DEEP.more, upTo = DEEP.upTo } = {}) {
    const all = Array.isArray(list) ? list : [];
    if (all.length <= top + more) return all.slice(0, Math.max(top + more, 0));
    const ranks = [];
    for (let i = top; i < Math.min(all.length, upTo); i++) ranks.push(i);
    const drawn = seeded(ranks, 'deep:' + key).slice(0, more).sort((a, b) => a - b);
    return [...all.slice(0, top), ...drawn.map((i) => all[i])];
}

export const LB_MODES = ['easy', 'medium', 'hard'];
export const lbModeOf = (day) => LB_MODES[((Math.floor(Number(day) || 0) % 3) + 3) % 3];
