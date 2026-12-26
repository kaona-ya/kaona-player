// The queue on a phone (Lucas, 13 nov.: « les blocs sont simples d'utilisation
// et faciles à swiper »): what its screen shows, from player.queue() alone.
// The song playing, what was queued by hand (played first), then what follows
// from the context; each row keeps its place in the player's own lists, which
// is what jumpTo, removeFromQueue and removeFromNext take.
//
// The player says nothing of the songs already played (queue() starts at the
// one playing, and a shuffled context has no « before »): no history here.

/// How many songs to come the catalog no longer knows (left out of the rows), queued by hand or of the context,
/// without the ones being looked for (queue-fill.js).
export function goneCount(q, resolve, pending = () => false) {
    return [...(q.queue || []), ...(q.next || [])].filter((id) => !pending(id) && !resolve(id)).length;
}

/// { now, user: [{ index, t }], next: [{ off, t }], gone, count }
///   index: its place in q.queue; off: its place in q.next
///   gone:  goneCount()
///   count: the rows to come, the tab's « File d'attente (N) »
export function queueModel(q, st, resolve, pending = () => false) {
    const find = (id) => (id ? resolve(id) || null : null);
    const user = (q.queue || []).map((id, index) => ({ index, t: find(id) })).filter((x) => x.t);
    const next = (q.next || []).map((id, off) => ({ off, t: find(id) })).filter((x) => x.t);
    const id = st && st.track;
    const now = id ? (find(id) || (st.trackData ? { ...st.trackData, albumKey: null } : null)) : null;
    return { now, user, next, gone: goneCount(q, find, pending), count: user.length + next.length };
}

/// What the queue shows, as one string: another one, and it is drawn again.
export function queueSig(q, st) {
    return [(st && st.track) || '', (st && st.from) || '', (q.ctx && q.ctx.title) || '', (q.queue || []).join(','), (q.next || []).join(',')].join('|');
}

/// The « now playing » sheet of a phone has two tabs (Lucas, 13 nov.: the
/// queue inside the sheet, as his reference). May a finger going down close
/// it? On the player's tab, from the top of the screen and not on a control
/// (as before the tabs). On the queue's tab, from the header, or from the list
/// when it is at its top: scrolling the list back up never closes the sheet.
/// The tabs themselves can be pulled on both.
///   tab: 'now' | 'queue'; pageTop, listTop: scrolled to the top;
///   lyrics: the lyrics are open (they take the vertical swipes);
///   onTabs: on the two tabs; onHeader: on the header's line;
///   onControl: on a button, a field, a grip or a panel that scrolls
export function canDragClose({ tab = 'now', pageTop = true, listTop = true, lyrics = false, onTabs = false, onHeader = false, onControl = false } = {}) {
    if (lyrics) return false;
    if (tab === 'queue') return onTabs || (!onControl && (onHeader || listTop));
    return pageTop && (onTabs || !onControl);
}

/// The user's queue with the row `from` moved to `to` (the ids to queue again).
export function movedIds(ids, from, to) {
    const out = ids.slice();
    if (!(from >= 0 && from < out.length && to >= 0 && to < out.length) || from === to) return out;
    const [moved] = out.splice(from, 1);
    out.splice(to, 0, moved);
    return out;
}

// ----- One list (Lucas, 13 nov.) ------------------------------------------------
//
// « Pourquoi il y a deux rubriques dans la file d'attente qui sont "à suivre"
// et "ensuite dans Mix du jour" ? C'est un peu confus, on ne peut pas
// réorganiser la file d'attente parmi ces deux rubriques. » On a phone the
// queue is one list in play order: what was queued by hand, then what follows
// from the context, with no break between them, and a row dropped somewhere
// plays at that place.

/// The rows to come, in play order: [{ lane: 'user' | 'next', at, t }]
///   at: its place in the player's own list (q.queue for 'user', q.next for 'next')
export function queueRows(m) {
    return [...m.user.map(({ index, t }) => ({ lane: 'user', at: index, t })), ...m.next.map(({ off, t }) => ({ lane: 'next', at: off, t }))];
}

/// The player keeps two lists (music-player: fileUser, played first, then the
/// context's order) and can move a song inside each one or put one in at a
/// given place. What the player must be told so that the row `from` of `rows`
/// plays at the place `to`:
///   inside what was queued by hand        moveInQueue(a, b)
///   inside the context                     moveInNext(a, b)
///   a context song up among the others     insertInQueue([id], b), removeFromNext(a, skip: it stays in the list)
///   a queued song down into the context    insertInNext([id], b), removeFromQueue(a)
/// Dropped at the seam of the two (after the last queued song, before the
/// first of the context) a song stays in its own list: nothing to convert,
/// the order is the same. Only the song moved ever changes list, however long
/// the context is. The one put in comes before the one taken out: a queue
/// that is full (insertInQueue gives 0) loses nothing, the run stops there
/// (runMove). [] when there is nothing to do.
///   → [{ op, args }]
export function planMove(rows, from, to) {
    if (!(from >= 0 && from < rows.length && to >= 0 && to < rows.length) || from === to) return [];
    const moved = rows[from];
    const rest = rows.filter((_, i) => i !== from);
    const before = to > 0 ? rest[to - 1] : null;
    const after = to < rest.length ? rest[to] : null;
    const id = moved.t.id;
    // Its place in a list once `moved` has left that list.
    const sans = (x) => (x.lane === moved.lane && x.at > moved.at ? x.at - 1 : x.at);
    // Under a context song: in the context. Above a queued song: with the
    // queued ones. Between the two (or alone): where it already was.
    const lane = before && before.lane === 'next' ? 'next' : after && after.lane === 'user' ? 'user' : moved.lane;
    if (lane === moved.lane) {
        const dest = before && before.lane === lane ? sans(before) + 1 : 0;
        return dest === moved.at ? [] : [{ op: lane === 'user' ? 'moveInQueue' : 'moveInNext', args: [moved.at, dest] }];
    }
    if (lane === 'user') return [{ op: 'insertInQueue', args: [[id], before ? before.at + 1 : 0] }, { op: 'removeFromNext', args: [moved.at, { skip: true }] }];
    return [{ op: 'insertInNext', args: [[id], before.at + 1] }, { op: 'removeFromQueue', args: [moved.at] }];
}

/// « Retirer » of a row drawn a moment ago (its row comes apart first, and another one may have left meanwhile): the
/// song where it is now, at `at` or a little before. false when it is not there any more.
export function takeOut(player, { lane, at, id }) {
    const q = player.queue() || {};
    const list = (lane === 'user' ? q.queue : q.next) || [];
    let i = Math.min(at, list.length - 1);
    while (i >= 0 && list[i] !== id) i -= 1;
    return i >= 0 && (lane === 'user' ? player.removeFromQueue(i) : player.removeFromNext(i));
}

/// Runs a plan on the player; stops at the first step it refuses (a full
/// queue, a row of the next turn of a repeated list, which the player cannot
/// move). true when everything was done.
export function runMove(player, ops) {
    for (const { op, args } of ops) {
        if (typeof player[op] !== 'function' || !player[op](...args)) return false;
    }
    return ops.length > 0;
}
