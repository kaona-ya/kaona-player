// The pace of the requests to SoundCloud. Its limits count every request of
// the app (its client id) together, about a hundred a minute, whatever the
// device: each device stays well under that share, a few requests at once.
//
//   'stream'  the song about to play: never waits, but counts
//   'ask'     a search, a page opened, a heart: up to PER_MINUTE
//   'list'    pages of likes and playlists: up to LISTS_PER_MINUTE, after the others,
//             LISTS_AT_ONCE at once: slow pages always leave a search its turn

export const PER_MINUTE = 45;
export const LISTS_PER_MINUTE = 30;
export const AT_ONCE = 3;
export const LISTS_AT_ONCE = 2;
const MINUTE = 60000;

export function createPace({ perMinute = PER_MINUTE, listsPerMinute = LISTS_PER_MINUTE, atOnce = AT_ONCE, listsAtOnce = LISTS_AT_ONCE, now = () => Date.now(), later = (fn, ms) => setTimeout(fn, ms) } = {}) {
    let sent = [];          // when each request of the last minute went
    let running = 0;
    let lists = 0;          // the 'list' ones among them
    let heldUntil = 0;      // no 'list' before then
    let wakeAt = 0;         // when the next look at the queues is due, 0 when none is
    let queues = { ask: [], list: [] };

    const recent = () => { const from = now() - MINUTE; sent = sent.filter((at) => at > from); return sent; };
    /// When a request of `rank` may go, by the count of the last minute (now or before: at once).
    function readyAt(rank) {
        const max = rank === 'list' ? listsPerMinute : perMinute;
        const list = recent();
        const at = list.length < max ? 0 : list[list.length - max] + MINUTE;
        return rank === 'list' ? Math.max(at, heldUntil) : at;
    }
    function pump() {
        while (running < atOnce) {
            const rank = queues.ask.length && readyAt('ask') <= now() ? 'ask' : queues.list.length && lists < listsAtOnce && readyAt('list') <= now() ? 'list' : '';
            if (!rank) break;
            running += 1;
            if (rank === 'list') lists += 1;
            sent.push(now());
            queues[rank].shift()(once(rank));
        }
        if (running >= atOnce) return; // a request that ends pumps again
        const next = ['ask', 'list'].filter((r) => queues[r].length && !(r === 'list' && lists >= listsAtOnce)).map(readyAt);
        if (!next.length) return;
        // A search come after a list may be due sooner than what is already planned.
        const at = Math.max(now() + 20, Math.min(...next));
        if (wakeAt && wakeAt <= at) return;
        wakeAt = at;
        later(() => { if (wakeAt === at) wakeAt = 0; pump(); }, at - now());
    }
    function once(rank) {
        let done = false;
        return () => { if (done) return; done = true; running = Math.max(0, running - 1); if (rank === 'list') lists = Math.max(0, lists - 1); pump(); };
    }
    return {
        /// A request's turn: resolves to the function to call when it is over.
        take(rank = 'list') {
            if (rank === 'stream') { sent.push(now()); return Promise.resolve(() => {}); }
            return new Promise((resolve) => { queues[rank === 'ask' ? 'ask' : 'list'].push(resolve); pump(); });
        },
        /// One more request sent within the same turn (a retry).
        note() { sent.push(now()); },
        /// No list page before `until` (SoundCloud says few requests are left this minute).
        hold(until) { heldUntil = Math.max(heldUntil, until); },
        lastMinute: () => recent().length,
        reset() { sent = []; heldUntil = 0; },
    };
}
