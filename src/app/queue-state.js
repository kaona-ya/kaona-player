// The queue the player kept at the last stop, made whole before the player reads it again.
//
// The player (packages/music-player, a dependency) keeps its list (`items`) and the order it plays it in (`order`:
// indices of `items`, `pos` the place reached). A song taken out of « À suivre », or skipped by a tap further down, leaves
// `order` and stays in `items`; one put back in may be in `order` twice. When both lengths differ the player drops the
// order at the next start: the songs taken out come back, a shuffle is lost and the place reached is another song's.
// Here `items` is brought down to what `order` plays, in the list's own order; nothing else of what was kept changes.
// What cannot be read (no order, an older or a damaged state) is left as it is: the player then takes the whole list.

/// A kept state with `items` and `order` of one length, playing the same songs in the same order; the state itself when
/// there is nothing to do or nothing sure to do.
export function repairQueueState(state) {
    if (!state || typeof state !== 'object' || !Array.isArray(state.items) || !Array.isArray(state.order)) return state;
    const { items, order } = state;
    if (!order.length || (order.length === items.length && new Set(order).size === items.length)) return state;
    if (!order.every((i) => Number.isInteger(i) && i >= 0 && i < items.length)) return state;
    const kept = [...new Set(order)].sort((a, b) => a - b);
    const place = new Map(kept.map((i, k) => [i, k]));
    const list = kept.map((i) => items[i]);
    const seen = new Set();
    const played = order.map((i) => {
        if (!seen.has(i)) { seen.add(i); return place.get(i); }
        list.push(items[i]); // a song there twice: a place in the list for each
        return list.length - 1;
    });
    return { ...state, items: list, order: played };
}

/// The same on what `storage` keeps under `key`; true when it was rewritten. Never throws, never empties.
export function repairKeptQueue(storage, key) {
    try {
        const state = JSON.parse(storage.getItem(key) || 'null');
        const whole = repairQueueState(state);
        if (whole === state) return false;
        storage.setItem(key, JSON.stringify(whole));
        return true;
    } catch { return false; }
}
