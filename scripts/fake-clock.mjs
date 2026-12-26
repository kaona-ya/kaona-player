// The clock of a test: setTimeout, setInterval and Date.now of the page, moved by hand. What Node does on its own
// (its connections) keeps the real one, and a real timer cancelled meanwhile is really cancelled.

const breathe = () => new Promise((r) => setImmediate(r));

/** Runs `run(clock)` on a clock that only `clock.pass(ms)` moves, `step` ms at a time, promises settled in between. */
export async function withClock(run) {
    const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, now: Date.now };
    let now = real.now();
    let seq = 0;
    const timers = new Map(); // id -> { id, at, every, fn, args }
    const add = (fn, ms, every, args) => {
        const timer = { id: ++seq, at: now + Math.max(1, Number(ms) || 0), every, fn, args, unref() { return timer; }, ref() { return timer; }, hasRef: () => true, [Symbol.toPrimitive]: () => timer.id };
        timers.set(timer.id, timer);
        return timer;
    };
    const clear = (t) => { if (t && timers.get(t.id) === t) timers.delete(t.id); else if (t && !(t.id && t.fn)) real.clearTimeout(t); };
    globalThis.setTimeout = (fn, ms, ...args) => add(fn, ms, 0, args);
    globalThis.setInterval = (fn, ms, ...args) => add(fn, ms, Math.max(1, Number(ms) || 0), args);
    globalThis.clearTimeout = globalThis.clearInterval = clear;
    Date.now = () => now;
    const tick = (ms) => {
        const end = now + ms;
        for (;;) {
            let next = null;
            for (const t of timers.values()) if (t.at <= end && (!next || t.at < next.at)) next = t;
            if (!next) break;
            now = Math.max(now, next.at);
            if (next.every) next.at = now + next.every; else timers.delete(next.id);
            next.fn(...next.args);
        }
        now = end;
    };
    const pass = async (ms, step = 50) => { for (let t = 0; t < ms; t += step) { tick(Math.min(step, ms - t)); await breathe(); } };
    try { return await run({ pass, tick, breathe }); } finally {
        Object.assign(globalThis, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout, setInterval: real.setInterval, clearInterval: real.clearInterval });
        Date.now = real.now;
    }
}
