// « Plus comme ça » / « moins comme ça » (up / down) on the now playing
// screen, the queue and Découvrir: for the mixes and radios (radio.js). A
// song set aside never comes back in a mix; an artist's score is its ups
// minus its downs (below zero: set aside, above: first). Kept in the
// settings ('radio:feedback'), which follow the Kaolu Account (settings-sync.js):
// each choice carries its time and a choice taken back stays a while as
// `off`, so two devices merge (mergeFeedback) instead of one undoing the other.

import { fold } from './match.js';

export const FEEDBACK_KEY = 'radio:feedback';
const MAX = 60; // per list: the settings value stays small
const MAX_CHARS = 15000; // the account keeps 16 KB a value: the oldest go first

const firstArtist = (t) => fold(String((t && t.artist) || '').split(/,|&| feat\.? | ft\.? | x /i)[0].trim());
const listOf = (v, k) => (v && Array.isArray(v[k]) ? v[k].filter((x) => x && x.id) : []);

// Strict Spotify (library.js `keepable`): a choice on a Spotify song is neither kept, nor sent, nor counted in a mix.
// Set by createFeedback for mergeFeedback too, which settings-sync.js calls on its own.
let mayKeep = () => true;
const kept = (list) => list.filter((x) => mayKeep(x.id));

/// Small enough for the account: the oldest choice taken back first, then the oldest.
function trim(state) {
    const s = { up: kept(state.up).slice(-MAX), down: kept(state.down).slice(-MAX), off: kept(state.off).slice(-MAX) };
    while (JSON.stringify(s).length > MAX_CHARS) {
        if (s.off.length) { s.off.shift(); continue; }
        const k = !s.down.length || (s.up.length && (s.up[0].at || 0) <= (s.down[0].at || 0)) ? 'up' : 'down';
        if (!s[k].length) break;
        s[k].shift();
    }
    return s;
}

/// Two devices' lists as one: for each song the latest choice ('up', 'down'
/// or taken back), oldest first in each list.
export function mergeFeedback(a, b) {
    const last = new Map();
    for (const v of [a, b]) for (const k of ['up', 'down', 'off']) for (const x of listOf(v, k)) {
        const was = last.get(x.id);
        if (!was || (Number(x.at) || 0) > (Number(was.x.at) || 0)) last.set(x.id, { k, x });
    }
    const out = { up: [], down: [], off: [] };
    for (const { k, x } of [...last.values()].sort((p, q) => (Number(p.x.at) || 0) - (Number(q.x.at) || 0))) out[k].push(x);
    return trim(out);
}

export function createFeedback({ db, library = null, now = () => Date.now() }) {
    mayKeep = (id) => !library || typeof library.keepable !== 'function' || library.keepable([id]).length > 0;
    let state = { up: [], down: [], off: [] }; // { id, artist, at } each, oldest first
    const listeners = new Set();

    /// Read again (another device's choices arrived: settings-sync.js).
    async function load() {
        const v = await db.settings.get(FEEDBACK_KEY, null).catch(() => null);
        if (v && Array.isArray(v.up) && Array.isArray(v.down)) state = trim({ up: listOf(v, 'up'), down: listOf(v, 'down'), off: listOf(v, 'off') });
    }
    const save = () => db.settings.set(FEEDBACK_KEY, state).catch(() => {});

    /// Whether a song may be given a choice (not a Spotify song when Spotify is strict).
    const can = (id) => mayKeep(id);
    /// 'up', 'down' or null for a song.
    const of = (id) => (!can(id) ? null : state.up.some((x) => x.id === id) ? 'up' : state.down.some((x) => x.id === id) ? 'down' : null);

    /// The same choice again takes it back. `track`: the song when the library
    /// may not have it (a suggestion from SoundCloud), for its artist.
    async function set(id, value, track = null) {
        if (!can(id)) return null;
        const t = (library ? library.getTrackSync(id) : null) || track;
        const at = now();
        const was = of(id);
        const drop = (list) => list.filter((x) => x.id !== id);
        const next = was === value ? null : value;
        state = { up: drop(state.up), down: drop(state.down), off: drop(state.off) };
        if (next) state[next].push({ id, artist: firstArtist(t), at });
        else if (was) state.off.push({ id, at });
        state = trim(state);
        await save();
        for (const f of listeners) { try { f(id, next, t); } catch { /* listener */ } }
        return next;
    }

    const artistScore = (artist) => {
        const a = fold(artist);
        const count = (list) => kept(list.filter((x) => x.artist === a)).length;
        return count(state.up) - count(state.down);
    };

    return {
        load, can, of, set, artistScore,
        disliked: (id) => of(id) === 'down',
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
        get state() { return { up: kept(state.up), down: kept(state.down), off: kept(state.off) }; },
    };
}
