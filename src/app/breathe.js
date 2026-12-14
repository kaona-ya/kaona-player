// A long piece of work gives the thread back for a moment now and then. In Kaona Player the shell
// and both frames (Musique, Vidéo) share one JavaScript thread: while one works, a touch on the tab
// bar waits (Lucas, 15 Nov. 2026: « ça rebascule sur l'accueil »). A message to oneself rather than a
// timer: a hidden frame's timers may be slowed down by WebKit, a message is not. In Node (the
// tests), setImmediate.

let channel = null;
const waiting = [];

/** The thread given back once: whatever else waits (a touch, a timer, the other frame) runs. */
export function breathe() {
    if (typeof process !== 'undefined' && process.versions && process.versions.node && typeof setImmediate === 'function') {
        return new Promise((resolve) => setImmediate(resolve));
    }
    if (typeof MessageChannel !== 'function') return new Promise((resolve) => setTimeout(resolve, 0));
    if (!channel) {
        channel = new MessageChannel();
        channel.port1.onmessage = () => { const next = waiting.shift(); if (next) next(); };
    }
    return new Promise((resolve) => { waiting.push(resolve); channel.port2.postMessage(0); });
}

const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

/**
 * For a loop: `const pace = pacer(); for (…) { …; await pace(); }` gives the thread back after
 * every `ms` of work (8 by default). The clock is read every `every` steps only (it costs too).
 */
export function pacer(ms = 8, every = 16) {
    let since = clock();
    let n = 0;
    return async () => {
        if (++n < every) return;
        n = 0;
        if (clock() - since < ms) return;
        await breathe();
        since = clock();
    };
}
