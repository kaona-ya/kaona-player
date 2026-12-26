// A tap on a song further down the queue (Lucas, 7 nov.): it plays now and
// the songs before it leave the queue; the ones after it
// follow. Before, it was put first and played, and the songs before it
// stayed ahead (and it came twice).
//
//   user: its place in what was queued by hand (q.queue)
//   next: its place in what follows from the context (q.next)
// The context itself is untouched (the playlist keeps its songs): only the
// play order skips them (music-player removeFromNext, `skip`): with shuffle or repeat, they come back in a later round.

export function jumpTo(player, { user = -1, next = -1 } = {}) {
    if (!player || typeof player.queue !== 'function') return false;
    const q = player.queue();
    const playing = !!player.state().track;
    if (user >= 0) {
        const id = q.queue[user];
        if (!id) return false;
        for (let k = 0; k < user; k++) player.removeFromQueue(0);
        if (playing) player.next(); else player.play();
        return true;
    }
    if (next >= 0) {
        const id = q.next[next];
        if (!id) return false;
        // The songs before it, then itself, leave the context's order; it
        // plays from the front of the queue (what was queued by hand stays after it).
        let gone = 0;
        for (let k = 0; k <= next; k++) { if (player.removeFromNext(0, { skip: true })) gone += 1; else break; }
        player.playNext([id]);
        if (playing) player.next(); else player.play();
        return gone > 0;
    }
    return false;
}

// The index of a row of « À suivre » (what was queued by hand first, then the
// context) in jumpTo's terms.
export function jumpOfIndex(q, i) {
    const n = (q.queue || []).length;
    return i < n ? { user: i } : { next: i - n };
}
