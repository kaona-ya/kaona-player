// What a page asks the services, asked once. A page is drawn again on the spot when the library changes (a like, a
// playlist read): its answers are then the ones it has, at once, and two parts of it that need the same answer share it.
//
//   const a = askOnce('lastfm:burial', () => kaona.lastfmArtist('Burial'));
//   a.done ? draw(a.value) : a.promise.then(draw)
//
// A failure or an empty answer is null, and never an exception.

const KEEP_MS = 10 * 60 * 1000;
const EMPTY_MS = 60 * 1000; // nothing, or no answer: asked again after this
const MAX = 120;
const asks = new Map(); // key -> { at, done, value, promise }

export function askOnce(key, ask, { keep = KEEP_MS, now = Date.now } = {}) {
    const had = asks.get(key);
    // Without an answer after a minute, it is asked again.
    const good = (a) => now() - a.at < (a.done && a.value != null ? keep : Math.min(keep, EMPTY_MS));
    if (had && good(had)) return had;
    const a = { at: now(), done: false, value: null, promise: null };
    a.promise = Promise.resolve().then(ask).catch(() => null).then((v) => {
        a.value = v == null ? null : v;
        a.done = true;
        a.at = now();
        return a.value;
    });
    asks.delete(key);
    asks.set(key, a);
    while (asks.size > MAX) asks.delete(asks.keys().next().value);
    return a;
}

/** Whose answers these are: the account's id in a key, so that another account never reads them. */
export function askedBy(kaona) {
    try {
        if (!kaona || (typeof kaona.isSignedIn === 'function' && !kaona.isSignedIn())) return '';
        const me = typeof kaona.me === 'function' ? kaona.me() : null;
        return me ? String(me.id || me.handle || 'me') : '';
    } catch { return ''; }
}

export function forgetAsks() { asks.clear(); }
