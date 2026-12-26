/// A queue kept from the last time holds songs the catalog has not read yet
/// (an album opened from its server, then the app started again). Each one is
/// asked of its server once, a few at a time, and the queue is drawn again.
/// A song its server does not have is not asked for again before ten minutes.
///
///   known(id):  the song is in the catalog
///   load(id):   reads it from its server; null when it has no server to ask
///   skip(id):   its server does not answer, has not yet, or refuses for now: nothing is asked, the song is not said
///               to be gone
///   onFound():  songs were added to the catalog, or the search is over
/// `skip` for the library's songs: one of a server is asked for once that server is known to answer.
export const serverSilentFor = (library) => (id) => {
    const [kind, server] = String(id).split(':');
    return kind === 'sub' && !library.serverAnswers(server);
};

export function createQueueFill({ known, load, skip = () => false, onFound = () => {}, atOnce = 4, max = 300, retryMs = 10 * 60000, now = () => Date.now() }) {
    const waiting = []; // asked, not started
    const pending = new Set(); // waiting or being read
    const missed = new Map(); // id -> when nothing came back
    let running = 0;

    function step() {
        while (running < atOnce && waiting.length) {
            const id = waiting.shift();
            if (skip(id)) { pending.delete(id); continue; }
            running++;
            Promise.resolve().then(() => load(id)).catch(() => null).then(() => {
                running--;
                pending.delete(id);
                if (known(id)) missed.delete(id); else if (!skip(id)) missed.set(id, now());
                if (!running && !waiting.length) onFound();
                else step();
            });
        }
    }

    return {
        /// Looks for the songs of `ids` that are not known, the first ones first.
        ask(ids) {
            for (const id of ids || []) {
                if (!id || pending.has(id) || pending.size >= max || known(id) || skip(id)) continue;
                if (missed.has(id) && now() - missed.get(id) < retryMs) continue;
                pending.add(id);
                waiting.push(id);
            }
            step();
        },
        /// A server answers again: what it did not give may be asked now.
        again() { missed.clear(); },
        pending: (id) => pending.has(id) || skip(id),
    };
}
