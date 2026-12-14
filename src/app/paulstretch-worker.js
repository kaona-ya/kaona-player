// « Stretched » computed away from the page: a module worker around
// paulstretch-core.js. The page decodes the whole song (or HTTP Range slices),
// hands it over (transferred, not copied) and then asks for the stretched
// sound a few chunks at a time, as fast as it plays them:
//
//   → { type: 'start', id, chans: [L, R], sr, stretch, windowSize, seed, from, chunk, final }
//   → { type: 'append', id, chans: [L, R], final }
//   → { type: 'more', id, n }      ← up to n × { type: 'chunk', id, chans: [L, R], frames, done, inLeft }
//   → { type: 'stop', id }
//   ← { type: 'error', id, message }
//
// One song at a time: a start replaces the session before it, and a message
// for another id (a song already stopped or replaced) is dropped quietly, so
// the page only has to check the id of what comes back. The last chunk of
// sound says done; after it, every 'more' answers an empty chunk with done
// (frames 0), and the decoded samples are let go at the first of them.
//
// createStretchServer is the same protocol as a plain function: the worker
// below, the tests, and the page itself when no Worker starts (it then calls
// the server with a timer between chunks so that the page keeps breathing).

import { createPaulstretch } from './paulstretch-core.js';

const CHUNK = 65536;
const CHUNK_MIN = 1024;
const empty = () => [new Float32Array(0), new Float32Array(0)];

/// The protocol above; `post(message, transfer)` sends an answer.
export function createStretchServer(post) {
    let S = null; // { id, chunk, p } while it plays, { id, p: null } once it is over

    function start(m) {
        S = null;
        const a = m.chans && m.chans[0];
        if (!(a instanceof Float32Array)) throw new Error('Aucun son à étirer.');
        const b = m.chans[1] instanceof Float32Array ? m.chans[1] : a;
        const from = Math.max(0, Math.min(a.length, Math.floor(+m.from || 0)));
        // Views, not copies: the core copies what it keeps, and the song
        // handed over goes away with this message.
        const p = createPaulstretch([a.subarray(from), b.subarray(Math.min(from, b.length))], {
            sr: m.sr, stretch: m.stretch, windowSize: m.windowSize, seed: m.seed, final: m.final !== false,
        });
        S = { id: m.id, chunk: Math.max(CHUNK_MIN, (m.chunk | 0) || CHUNK), p };
    }

    function append(m) {
        if (!S || S.id !== m.id || !S.p) return;
        const a = m.chans && m.chans[0];
        if (!(a instanceof Float32Array)) {
            if (m.final) S.p.append([new Float32Array(0), new Float32Array(0)], true);
            return;
        }
        const b = m.chans[1] instanceof Float32Array ? m.chans[1] : a;
        S.p.append([a, b], !!m.final);
    }

    function finished() {
        S.p = null;
        post({ type: 'chunk', id: S.id, chans: empty(), frames: 0, done: true, inLeft: 0 }, []);
    }

    function more(m) {
        if (!S || S.id !== m.id) return;
        const count = m.n | 0;
        for (let i = 0; i < count; i++) {
            if (!S.p || S.p.done()) { finished(); return; }
            const c = S.p.next(S.chunk);
            if (!c.frames) {
                if (S.p.done()) finished();
                else post({ type: 'starved', id: S.id, inLeft: S.p.inLeft() }, []);
                return;
            }
            post({ type: 'chunk', id: S.id, chans: [c.L, c.R], frames: c.frames, done: S.p.done(), inLeft: S.p.inLeft() }, [c.L.buffer, c.R.buffer]);
        }
    }

    return function onMessage(m) {
        if (!m || typeof m !== 'object') return;
        try {
            if (m.type === 'start') start(m);
            else if (m.type === 'append') append(m);
            else if (m.type === 'more') more(m);
            else if (m.type === 'stop') { if (S && (m.id == null || S.id === m.id)) S = null; }
        } catch (err) {
            if (m.type === 'start' || (S && S.id === m.id)) S = null;
            post({ type: 'error', id: m.id, message: String((err && err.message) || err) }, []);
        }
    };
}

// Only inside a worker: imported by the page (the fallback), this file must
// not take the window's own messages.
if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
    const onMessage = createStretchServer((m, transfer) => self.postMessage(m, transfer || []));
    self.onmessage = (e) => onMessage(e.data);
}
