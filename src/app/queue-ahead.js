// The songs to come, far ahead: more than the player's queue() shows (its next 80).
//
// Lucas, 26 Nov. (iPhone, screen locked, « Titres likés »): about fifty Next, then back to the first song.
// What goes to the iPhone's Spotify app (spotify-app.js) was the Spotify songs of queue()'s 80, about
// fifty: Spotify, at the end of that list, went back to its top (the first song), and Kaona, asleep with
// the screen locked, could not send it more. The player itself (packages/music-player) is a dependency:
// its order is read here, never changed.
//   - Not shuffled, its order is the list's (contextIds): the songs after the 80 follow from there.
//   - Shuffled, its drawn order is the one it keeps (localStorage, `kaona:player:v1`: items, order, pos),
//     used only when it agrees with the list and the 80 (else the 80 alone, as before).
//   - Repeat 'all': the list goes round, up to `max`; else it ends at its last song.

export const PLAYER_STORAGE_KEY = 'kaona:player:v1';
const QUEUE_WINDOW = 80; // what queue() shows at most (music-player.js queue())

const idOf = (x) => (x && typeof x === 'object' ? x.id : x);

function keptOrder(storage) {
    try {
        const s = storage !== undefined ? storage : (typeof localStorage !== 'undefined' ? localStorage : null);
        const p = s ? JSON.parse(s.getItem(PLAYER_STORAGE_KEY) || 'null') : null;
        return p && Array.isArray(p.items) && Array.isArray(p.order) ? p : null;
    } catch { return null; }
}

/// The ids to come after the song now, in the player's order: the user's queue, then the context, up to `max`.
export function upcomingAll(p, { max = 500, storage } = {}) {
    if (!p || typeof p.queue !== 'function') return [];
    const q = p.queue() || {};
    const user = (q.user || q.queue || []).map(idOf).filter(Boolean);
    const next = (q.next || q.upNext || []).map(idOf).filter(Boolean);
    const out = [...user, ...next];
    // Fewer than the window: the context ends there (or goes round within it).
    if (next.length < QUEUE_WINDOW || out.length >= max || typeof p.contextIds !== 'function') return out.slice(0, max);
    const ctx = p.contextIds() || [];
    const st = (typeof p.state === 'function' ? p.state() : null) || {};
    const repeat = st.repeat === 'all';
    const last = next[next.length - 1];
    let rest = null;
    if (!st.shuffle) {
        // The 80 are the list's own songs after the one now: the last of them, then on.
        const cur = st.track;
        let at = -1;
        for (let i = ctx.indexOf(cur); i >= 0 && i < ctx.length; i = ctx.indexOf(cur, i + 1)) {
            if (ctx[(i + next.length) % ctx.length] === last) { at = (i + next.length) % ctx.length; break; }
        }
        if (at < 0) at = ctx.lastIndexOf(last);
        if (at >= 0) rest = repeat ? [...ctx.slice(at + 1), ...ctx.slice(0, at + 1)] : ctx.slice(at + 1);
    } else {
        const kept = keptOrder(storage);
        const items = kept && kept.items;
        if (items && items.length === ctx.length && items.every((id, i) => id === ctx[i])) {
            const order = kept.order.map((k) => items[k]);
            // Where the 80 end in the drawn order: their last song, its 79 before it agreeing.
            for (let k = order.indexOf(last); k >= 0; k = order.indexOf(last, k + 1)) {
                const from = k - next.length + 1;
                if (from >= 0 && next.every((id, j) => order[from + j] === id)) { rest = order.slice(k + 1); break; }
            }
            // Its round over with repeat 'all': another one comes, drawn by the player then (not known yet).
        }
    }
    for (const id of rest || []) {
        if (out.length >= max) break;
        out.push(id);
    }
    return out;
}
