// How a personal server is spoken to: one that takes the connection and then says nothing is given up after
// `ms`, its request closed for good (a browser keeps few open at once for one server). Only the start of its
// answer is counted: a big library takes the time it takes. `present` (a small question, presence() below) is
// asked first: a server slow to answer but there is waited for, `most` in all. A server out of reach is said in
// the app's language, without the address asked for (it can hold the session's token).

import { t } from '../app/i18n.js';
import { ownHostPageFetch } from '../../player/own-host.js';

/// What a server's address that leads to another one says (player/own-host.js), and the page's fetch() with it.
export const addressMoved = (to) => t('library.addressMoved', { to });
export const pageFetch = ownHostPageFetch(undefined, { say: addressMoved });
/// The error of such an address, when the host it leads to does not give the answer expected.
export const movedError = (to, say = addressMoved) => Object.assign(new Error(say(to)), { movedTo: to });

export const ANSWER_MS = 90000; // as Kaona Video's (video/src/sources/answer-within.js)
export const PRESENT_MS = 8000;
const MOST_MS = 10 * 60000;

export function answering(fetchImpl, ms = ANSWER_MS, { present = null, most = MOST_MS } = {}) {
    const doFetch = fetchImpl || pageFetch;
    return async (url, init) => {
        const stop = typeof AbortController === 'function' && !(init && init.signal) ? new AbortController() : null;
        let timer = null;
        let over = false;
        const late = new Promise((_, reject) => {
            let waited = 0;
            const wait = () => { timer = setTimeout(check, ms); };
            const check = async () => {
                waited += ms;
                const there = !!present && waited < most && await present();
                if (over) return;
                if (there) { wait(); return; }
                reject(Object.assign(new Error('silent'), { absent: !!present }));
                if (stop) stop.abort();
            };
            wait();
        });
        try {
            const asked = Promise.resolve(doFetch(url, stop ? { ...init, signal: stop.signal } : init));
            asked.catch(() => {}); // given up: its failure is nobody's any more
            return await Promise.race([asked, late]);
        } catch (e) {
            if (e && (e.name === 'AbortError' || e.movedTo)) throw e;
            // A TypeError, as fetch() throws: the library reads it as « the server may be down ».
            // `absent`: asked just now whether it was there, it did not say so either.
            const silent = new TypeError(t('library.serverSilent'));
            throw e && e.absent ? Object.assign(silent, { absent: true }) : silent;
        } finally { over = true; clearTimeout(timer); }
    };
}

/// Whether a server is there: `urls()`, addresses of a page it gives without any work. Any answer of its own counts,
/// a refusal too; a proxy saying nobody is behind it (5xx) does not.
export function presence(fetchImpl, urls, init) {
    const ask = answering(fetchImpl, PRESENT_MS);
    return async () => {
        for (const url of urls()) {
            try { if ((await ask(url, init)).status < 500) return true; } catch { /* the next address */ }
        }
        return false;
    };
}
