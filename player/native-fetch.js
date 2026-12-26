// fetch() through Rust (tauri-plugin-http), for both halves of the app: src/hosts/host-tauri.js and Kaona Video's.
//
// Rust keeps an answer until its body has been read to the end or cancelled, and over HTTP/2 an answer kept is a
// connection kept. The page often looks at the status alone (an error thrown, a server asked whether it is there) and
// never reads the body: it is cancelled here, once `UNREAD_MS` have passed without anyone starting to read it.
// An answer without a body (204) is the plugin's own to free, from 2.9.0 on.
//
// A network that fails (server off, no connection) comes from Rust as a plain text that holds the address asked for.
// With `silent()`, its sentence in the app's language, it is a TypeError as the page's own fetch() throws.

export const UNREAD_MS = 30000;

/** `doFetch`, whose answers are given back to Rust when nobody reads them. An answer being read is left alone. */
export function releasingFetch(doFetch, { unreadMs = UNREAD_MS, later = (fn, ms) => setTimeout(fn, ms), silent = null } = {}) {
    return async (...args) => {
        let res;
        try { res = await doFetch(...args); } catch (e) {
            if (!silent || typeof e !== 'string') throw e;
            const signal = args[1] && args[1].signal;
            throw signal && signal.aborted ? Object.assign(new Error('aborted'), { name: 'AbortError' }) : new TypeError(silent());
        }
        if (!res || !res.body) return res;
        const timer = later(() => {
            if (res.bodyUsed || res.body.locked) return;
            res.body.cancel().catch(() => { /* already over */ });
        }, unreadMs);
        // Under Node (tests), it does not hold the process.
        if (timer && typeof timer.unref === 'function') timer.unref();
        return res;
    };
}
