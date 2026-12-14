// « Stretched » on the desktop (2× to 200×): the song decoded whole (or by HTTP
// Range slices on MP3 streams for <1 s startup), Nasca Octavian Paul's stretch
// (paulstretch-core.js) computed in a worker, its chunks scheduled in Web Audio
// into the graph's input (audio-output.js graph(): the equalizer and the reverb
// hear it) while the player's element waits, paused and silent. The player
// knows none of this: the facade (stretch-element.js) shows it its element with
// the stretched clock (3 min at 8× is 24 min on the bar), plays, pauses and
// seeks through it, and says 'ended' at the end, so the next song comes as
// usual.

import { createStretchFacade } from '../hosts/stretch-element.js';
import {
    fetchWhole, fetchRangeSlice, alignMp3Frame, isLikelyMp3,
    FIRST_SLICE_SEC, SLICE_SEC, DEFAULT_BYTERATE,
} from './fetch-whole.js';
import { windowFor } from './paulstretch-core.js';
import { t as tr } from './i18n.js';

const LEVEL = 1.5;        // PaulStretch's output is quieter than the song
const AHEAD = 8;          // seconds of stretched sound ready in advance
const CHUNK_S = 1.5;      // seconds per chunk asked of the worker
const MAX_SONG_S = 20 * 60;
const TICK_MS = 250;

const smooth = (p, v, t, tau) => { try { p.cancelScheduledValues(t); p.setTargetAtTime(v, t, tau); } catch { p.value = v; } };
const refuse = (why) => Object.assign(new Error(why), { stretch: true });

/// Where a song can be read from the page: files of the computer, servers
/// with CORS or through the relay. Not a blob: (SoundCloud by hls.js, the
/// silent clocks of YouTube and Spotify).
export function stretchable(url) {
    return !!url && !/^(blob|data):/i.test(url);
}

/// The engine's word for the screens.
export function stretchNote(phase) {
    return { loading: tr('stretch.loading'), playing: '', paused: tr('stretch.paused'), ended: tr('stretch.ended'), idle: '' }[phase] || '';
}

export function createStretchEngine({ audioOut, getPlayer, toast = () => {}, onChange = () => {}, fetchImpl = (...a) => fetch(...a), makeWorker = defaultWorker, now = () => (typeof performance !== 'undefined' ? performance.now() : 0) }) {
    let R = null;           // the session: one song, one stretch, one start position
    let seq = 0;
    let decoded = null;     // { url, buffer } of the last song decoded whole
    let decoding = null;    // { url, promise }
    let server = null;      // the worker (or its stand-in), made once
    let facade = null;
    let facadeEl = null;
    let failedUrl = '';

    const player = () => getPlayer();
    const element = () => { const p = player(); return p ? p._audio : null; };
    const realDuration = (el) => {
        // The real element's own duration, under the facade's.
        try {
            const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'duration');
            const v = d && d.get ? d.get.call(el) : el.duration;
            return Number.isFinite(v) && v > 0 ? v : 0;
        } catch { return 0; }
    };
    const realTime = (el) => {
        try {
            const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'currentTime');
            const v = d && d.get ? d.get.call(el) : el.currentTime;
            return Number.isFinite(v) ? v : 0;
        } catch { return 0; }
    };
    const setRealTime = (el, t) => {
        try {
            const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'currentTime');
            if (d && d.set) d.set.call(el, t); else el.currentTime = t;
        } catch { /* not seekable yet */ }
    };
    const volume = (el) => {
        if (!el || el.muted) return 0;
        const v = Number(el.volume);
        return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
    };

    // ----- the worker ------------------------------------------------------------------

    function ensureServer() {
        if (server) return server;
        server = makeWorker((m) => onWorker(m));
        return server;
    }

    function onWorker(m) {
        if (!R || !m || m.id !== R.id) return;
        if (m.type === 'error') { fail(R, tr('stretch.failed')); return; }
        if (m.type === 'starved') {
            R.pending = 0;
            if (typeof m.inLeft === 'number') R.inLeft = m.inLeft;
            if (R.slicer && !R.slicer.done) pumpNextSlice(R);
            return;
        }
        if (m.type !== 'chunk') return;
        R.pending = Math.max(0, R.pending - 1);
        if (typeof m.inLeft === 'number') R.inLeft = m.inLeft;
        if (m.frames > 0) {
            const b = R.ctx.createBuffer(2, m.frames, R.sr);
            b.copyToChannel(m.chans[0], 0);
            b.copyToChannel(m.chans[1] && m.chans[1].length ? m.chans[1] : m.chans[0], 1);
            const c = { b, f0: R.f0Next, n: m.frames, src: null };
            R.chunks.push(c);
            R.f0Next += m.frames;
            if (R.phase === 'loading') {
                R.phase = 'paused';
                R.pauseF = 0;
                smooth(R.out.gain, volume(R.el) * LEVEL, R.ctx.currentTime, 0.15);
                if (R.want) resume();
            } else if (R.playing) {
                schedule(c);
            }
        }
        if (m.done) { R.done = true; R.pending = 0; }
        if (R.slicer && !R.slicer.done && R.inLeft < 18 * R.sr) pumpNextSlice(R);
        changed();
    }

    function more(n) {
        // Not before the worker has this song: it would drop the request, and
        // `pending` would wait for it forever (a song slow to fetch, the
        // clock ticking meanwhile).
        if (!R || !R.started || R.done || R.pending > 0 || !server) return;
        R.pending = n;
        server.post({ type: 'more', id: R.id, n });
    }

    // ----- the sound -------------------------------------------------------------------

    function played(r = R) {
        if (!r || !r.ctx) return 0;
        if (!r.playing) return r.pauseF;
        return Math.max(r.anchorF, Math.min(r.f0Next, r.anchorF + (r.ctx.currentTime - r.anchorT) * r.sr));
    }

    // Seconds of the song reached by what has been heard.
    const songPos = (r = R) => (r ? r.from + played(r) / r.sr / r.stretch : 0);

    function schedule(c) {
        const ctx = R.ctx;
        let when = R.anchorT + (c.f0 - R.anchorF) / R.sr;
        // Late (the page was busy): the clock moves rather than a gap or a jump.
        if (when < ctx.currentTime + 0.01) {
            R.anchorT = ctx.currentTime + 0.06;
            R.anchorF = c.f0;
            when = R.anchorT;
        }
        start(c, when, 0);
    }

    function start(c, when, offset) {
        const s = R.ctx.createBufferSource();
        s.buffer = c.b;
        s.connect(R.out);
        s.onended = () => { if (c.src === s) c.src = null; };
        s.start(when, offset);
        c.src = s;
    }

    function silence(r = R) {
        if (!r) return;
        for (const c of r.chunks) {
            if (c.src) { try { c.src.onended = null; c.src.stop(); c.src.disconnect(); } catch { /* gone */ } c.src = null; }
        }
    }

    function resume() {
        if (!R || R.playing || R.phase === 'loading' || !R.ctx) return;
        if (R.ctx.state !== 'running' && R.ctx.resume) R.ctx.resume().catch(() => {});
        const f = R.pauseF;
        R.anchorT = R.ctx.currentTime + 0.05;
        R.anchorF = f;
        R.playing = true;
        for (const c of R.chunks) {
            if (c.f0 + c.n <= f) continue;
            if (c.f0 < f) start(c, R.anchorT, (f - c.f0) / R.sr);
            else schedule(c);
        }
        const first = !R.sounded;
        R.sounded = true;
        R.phase = 'playing';
        if (first && facade) facade.fire('playing');
        changed();
    }

    function hold() {
        if (!R || !R.playing) return;
        R.pauseF = played();
        R.playing = false;
        silence();
        R.phase = 'paused';
        changed();
    }

    function tick() {
        if (!R || !R.ctx) return;
        const f = played();
        // What was heard is let go (a chunk still sounding stays).
        while (R.chunks.length && R.chunks[0].f0 + R.chunks[0].n < f - R.sr * 0.5 && !R.chunks[0].src) R.chunks.shift();
        if (R.slicer && !R.slicer.done && R.inLeft < 18 * R.sr) pumpNextSlice(R);
        if (!R.done && (R.f0Next - f) / R.sr < AHEAD) more(2);
        if (R.done && R.playing && f >= R.f0Next - 1) {
            R.playing = false;
            R.pauseF = R.f0Next;
            R.phase = 'ended';
            smooth(R.out.gain, 0, R.ctx.currentTime, 0.2);
            changed();
            // The player goes on as at any song's end (repeat one included).
            if (facade && facade.engaged) setTimeout(() => { if (facade && facade.engaged) facade.fire('ended'); }, 0);
            return;
        }
        R.progress = Math.max(0, Math.min(1, (R.f0Next - f) / (AHEAD * R.sr)));
        changed();
    }

    // ----- the facade's transport --------------------------------------------------------

    const transport = Object.freeze({
        time: () => (R ? songPos() * R.stretch : 0),
        duration: () => (R ? R.duration * R.stretch : 0),
        paused: () => !(R && R.want),
        loading: () => !!(R && R.want && R.phase === 'loading'),
        play: () => {
            if (!R) return;
            if (R.phase === 'ended') { restart(0, true); facade && facade.fire('play'); return; }
            const was = R.want;
            R.want = true;
            if (R.phase === 'paused') resume();
            if (!was && facade) facade.fire('play');
            if (R.phase === 'loading' && facade) facade.fire('waiting');
            changed();
        },
        pause: () => {
            if (!R) return;
            const was = R.want;
            R.want = false;
            hold();
            if (was && facade) facade.fire('pause');
            changed();
        },
        seek: (s) => {
            if (!R) return;
            const from = Math.max(0, Math.min(R.duration > 0 ? R.duration - 0.5 : Infinity, (Number(s) || 0) / R.stretch));
            restart(from, R.want);
        },
    });

    // ----- a session -------------------------------------------------------------------

    function changed() {
        try { onChange(state()); } catch { /* the screens' own */ }
    }

    function state() {
        return R
            ? { phase: R.phase, progress: R.progress || 0, note: R.note || stretchNote(R.phase), stretch: R.stretch, songPos: songPos(), engaged: true }
            : { phase: 'idle', progress: 0, note: '', stretch: 0, songPos: 0, engaged: false };
    }

    function teardown(r) {
        if (!r) return;
        clearInterval(r.tic);
        if (r.slicer && r.slicer.abort) { try { r.slicer.abort.abort(); } catch { /* ignore */ } }
        if (server) server.post({ type: 'stop', id: r.id });
        if (r.ctx && r.out) {
            smooth(r.out.gain, 0, r.ctx.currentTime, 0.06);
            const srcs = r.chunks.map((c) => c.src).filter(Boolean);
            const out = r.out;
            setTimeout(() => {
                srcs.forEach((s) => { try { s.stop(); s.disconnect(); } catch { /* gone */ } });
                try { out.disconnect(); } catch { /* gone */ }
            }, 300);
        }
        if (r.offVolume) r.offVolume();
    }

    function decodeArrayBuffer(ctx, ab) {
        return new Promise((res, rej) => {
            const p = ctx.decodeAudioData(ab, res, rej);
            if (p && p.then) p.then(res, rej);
        });
    }

    async function decode(url, ctx) {
        if (decoded && decoded.url === url) return decoded.buffer;
        if (decoding && decoding.url === url) return decoding.promise;
        const promise = (async () => {
            const ab = await fetchWhole(url, { fetchImpl });
            const buffer = await decodeArrayBuffer(ctx, ab);
            if (buffer.duration > MAX_SONG_S) throw refuse(tr('stretch.tooLong'));
            decoded = { url, buffer };
            return buffer;
        })();
        decoding = { url, promise };
        try { return await promise; } finally { if (decoding && decoding.promise === promise) decoding = null; }
    }

    // Background slice pump for HTTP 206 MP3 streams started via first-slice Range fetch.
    async function pumpNextSlice(r) {
        const s = r && r.slicer;
        if (!s || s.busy || s.done || R !== r) return;
        s.busy = true;
        try {
            const span = Math.max(131072, Math.round(SLICE_SEC * s.byterate));
            const fromByte = s.nextByte;
            const toByte = s.total != null ? Math.min(s.total - 1, fromByte + span - 1) : fromByte + span - 1;
            const slice = await fetchRangeSlice(r.url, fromByte, toByte, { fetchImpl, signal: s.abort.signal });
            if (R !== r || s.done) return;
            s.nextByte = slice.end + 1;
            const isFinal = !!slice.final || (s.total != null && s.nextByte >= s.total);
            if (isFinal) s.done = true;
            const aligned = alignMp3Frame(slice.buffer, false);
            const buf = await decodeArrayBuffer(r.ctx, aligned);
            if (R !== r) return;
            const L = buf.getChannelData(0).slice();
            const Rch = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : L.slice();
            r.inLeft += L.length;
            ensureServer().post({ type: 'append', id: r.id, chans: [L, Rch], final: isFinal }, [L.buffer, Rch.buffer]);
            if (r.pending === 0) more(2);
        } catch {
            // Slice decode or range failed mid-stream: mark final so the worker finishes cleanly.
            if (R === r && !s.done) {
                s.done = true;
                ensureServer().post({ type: 'append', id: r.id, chans: [new Float32Array(0), new Float32Array(0)], final: true }, []);
            }
        } finally {
            s.busy = false;
        }
    }

    /// Stretched on the song in the element, from `from` seconds of the song
    /// (its current position if absent), playing if `want`. `restored`: the
    /// position is the one the player saved and put back at start, which it
    /// had read stretched.
    async function begin({ stretch, window: windowSec, from = null, want = null, restored = false } = {}) {
        const el = element();
        if (!el || el.__native) return { ok: false, why: tr('stretch.nothing') };
        const raw = el.currentSrc || '';
        if (!stretchable(raw)) return { ok: false, why: tr('stretch.unsupportedSource') };
        if (raw === failedUrl) return { ok: false, why: tr('stretch.notThis') };
        // Building the graph reloads the song (audio-output.js reloadCurrent):
        // the caller begins again once it is back (desktop-fx.js).
        const had = !!(audioOut && audioOut.inGraph);
        if (!audioOut || !audioOut.ensureGraph || !audioOut.ensureGraph()) return { ok: false, why: tr('stretch.desktopOnly') };
        if (!had) return { ok: false, why: 'reloading' };
        const g = audioOut.graph();
        if (!g || !g.input || !g.element) return { ok: false, why: tr('stretch.desktopOnly') };
        const url = audioOut.routeUrl ? audioOut.routeUrl(raw) : raw;

        const wasEngaged = !!(facade && facade.engaged && facadeEl === el);
        const prevWant = R ? R.want : null;
        const playing = wasEngaged ? !!prevWant : !el.paused;
        let pos = from;
        if (pos == null) pos = wasEngaged ? songPos() : realTime(el);
        if (restored && from == null && !wasEngaged) pos /= stretch;

        const old = R;
        R = null;
        teardown(old);

        // The element waits, silent; the player sees the facade from now on.
        if (!wasEngaged) { try { el.pause(); } catch { /* already */ } }
        smooth(g.element.gain, 0, g.ctx.currentTime, 0.05);
        // The facade lets go on the player's load() or removeAttribute('src'):
        // the stretch stops then, even when no 'loadstart' follows (an unknown
        // song, a SoundCloud stream still being resolved).
        if (!facade || facadeEl !== el) { facade = createStretchFacade(el, transport, { onRelease: () => setTimeout(() => { if (R && !(facade && facade.engaged)) end('track'); }, 0) }); facadeEl = el; }
        if (!facade.engaged) facade.engage();
        el.__kaonaNoFade = true;

        const id = ++seq;
        const r = {
            id, el, url, raw, g, ctx: g.ctx, sr: g.ctx.sampleRate,
            stretch, windowSec, from: Math.max(0, pos || 0), want: want != null ? !!want : playing,
            duration: realDuration(el) || 0,
            out: g.ctx.createGain(),
            phase: 'loading', progress: 0, note: '', chunks: [], f0Next: 0, anchorT: 0, anchorF: 0, pauseF: 0,
            playing: false, pending: 0, started: false, done: false, sounded: false, tic: 0, offVolume: null,
            inLeft: 0, slicer: null,
        };
        r.out.gain.value = 0;
        r.out.connect(g.input);
        const onVolume = () => { if (R === r && r.phase !== 'loading') smooth(r.out.gain, volume(el) * LEVEL, r.ctx.currentTime, 0.05); };
        el.addEventListener('volumechange', onVolume);
        r.offVolume = () => el.removeEventListener('volumechange', onVolume);
        r.tic = setInterval(tick, TICK_MS);
        R = r;
        if (r.want) facade.fire('waiting');
        changed();

        try {
            // Fast path: HTTP Range first-slice decoding (~12 s) for MP3 streams when not yet cached whole.
            const canTrySlice = !(decoded && decoded.url === url) && isLikelyMp3(url) && r.from < FIRST_SLICE_SEC * 0.75;
            if (canTrySlice) {
                try {
                    const abort = typeof AbortController !== 'undefined' ? new AbortController() : { signal: undefined, abort() {} };
                    const firstBytes = FIRST_SLICE_SEC * DEFAULT_BYTERATE;
                    const first = await fetchRangeSlice(url, 0, firstBytes - 1, { fetchImpl, signal: abort.signal });
                    if (R !== r) return { ok: false, why: 'stopped' };
                    if (first.status === 206 && !first.final && isLikelyMp3(url, first.contentType)) {
                        const aligned = alignMp3Frame(first.buffer, true);
                        const firstBuf = await decodeArrayBuffer(r.ctx, aligned);
                        if (R !== r) return { ok: false, why: 'stopped' };
                        if (firstBuf.duration > 1) {
                            const byterate = Math.max(8000, Math.round(first.buffer.byteLength / firstBuf.duration));
                            const estDur = r.duration > 0 ? r.duration : (first.total ? first.total / byterate : firstBuf.duration);
                            if (estDur > MAX_SONG_S) throw refuse(tr('stretch.tooLong'));
                            r.duration = estDur;
                            r.from = Math.min(r.from, Math.max(0, firstBuf.duration - 0.25));
                            facade.fire('durationchange');
                            const startF = Math.floor(r.from * firstBuf.sampleRate);
                            const L = firstBuf.getChannelData(0).slice(startF);
                            const Rch = firstBuf.numberOfChannels > 1 ? firstBuf.getChannelData(1).slice(startF) : L.slice();
                            r.inLeft = L.length;
                            r.slicer = { nextByte: first.end + 1, total: first.total, byterate, busy: false, done: false, abort };
                            ensureServer().post({
                                type: 'start', id, chans: [L, Rch], sr: r.sr, stretch, windowSize: windowFor(windowSec, r.sr),
                                seed: 0x51f15e + id, from: 0, chunk: Math.round(CHUNK_S * r.sr), final: false,
                            }, [L.buffer, Rch.buffer]);
                            r.started = true;
                            more(3);
                            pumpNextSlice(r);
                            return { ok: true, why: '' };
                        }
                    } else if (first.final && first.buffer && first.buffer.byteLength > 0) {
                        const wholeBuf = await decodeArrayBuffer(r.ctx, first.buffer);
                        if (wholeBuf.duration <= MAX_SONG_S) decoded = { url, buffer: wholeBuf };
                    }
                } catch (sliceErr) {
                    if (sliceErr && sliceErr.stretch) throw sliceErr;
                    // Fallback to full decode below if range slicing fails.
                }
            }

            const buffer = await decode(url, r.ctx);
            if (R !== r) return { ok: false, why: 'stopped' };
            r.duration = buffer.duration;
            r.from = Math.min(r.from, Math.max(0, buffer.duration - 0.5));
            facade.fire('durationchange');
            const startF = Math.floor(r.from * buffer.sampleRate);
            const L = buffer.getChannelData(0).slice(startF);
            const Rch = buffer.numberOfChannels > 1 ? buffer.getChannelData(1).slice(startF) : L.slice();
            r.inLeft = L.length;
            ensureServer().post({
                type: 'start', id, chans: [L, Rch], sr: r.sr, stretch, windowSize: windowFor(windowSec, r.sr),
                seed: 0x51f15e + id, from: 0, chunk: Math.round(CHUNK_S * r.sr), final: true,
            }, [L.buffer, Rch.buffer]);
            r.started = true;
            more(3);
            return { ok: true, why: '' };
        } catch (e) {
            if (R !== r) return { ok: false, why: 'stopped' };
            const why = (e && e.stretch && e.message) || tr('stretch.loadFailed');
            fail(r, why);
            return { ok: false, why, told: true };
        }
    }

    // Same song, same stretch, another place: from memory, at once.
    function restart(from, want) {
        if (!R) return;
        const { stretch, windowSec } = R;
        begin({ stretch, window: windowSec, from, want });
    }

    // The song could not be stretched: it plays as it is, where it was.
    function fail(r, why) {
        failedUrl = r.raw;
        toast(why, 5000);
        end('error');
    }

    /// Back to the element. 'mode': Stretched left (the element takes over
    /// where the stretch was, playing if it was); 'track': the player moved
    /// to another song (nothing to give back); 'error': like 'mode'.
    function end(reason = 'mode') {
        const r = R;
        R = null;
        const el = facadeEl;
        const was = !!(facade && facade.engaged);
        if (was) facade.disengage();
        if (r) teardown(r);
        if (el) el.__kaonaNoFade = reason === 'track';
        const g = audioOut && audioOut.graph ? audioOut.graph() : null;
        if (reason !== 'track' && g && g.element) smooth(g.element.gain, 1, g.ctx.currentTime, 0.08);
        if (r && reason !== 'track' && el) {
            setRealTime(el, Math.max(0, r.duration > 0 ? Math.min(r.duration - 0.25, songPos(r)) : songPos(r)));
            if (r.want) { try { const p = el.play(); if (p && p.catch) p.catch(() => {}); } catch { /* gone */ } }
        }
        // The player reads its element again: the song's own clock.
        if (was && el && reason !== 'track') { try { el.dispatchEvent(new Event('durationchange')); } catch { /* gone */ } }
        changed();
    }

    return {
        begin,
        end,
        /// The facade let go of the element (load(): the player changes song).
        trackChanged() {
            if (R && !(facade && facade.engaged)) end('track');
            failedUrl = '';
        },
        setParams({ stretch, window: windowSec }) {
            if (!R) return;
            if (stretch === R.stretch && windowSec === R.windowSec) return;
            begin({ stretch, window: windowSec, from: songPos(), want: R.want });
        },
        get engaged() { return !!(facade && facade.engaged && R); },
        state,
        transport,
    };
}

// The stretch in a real worker (Vite bundles it); where workers are refused,
// the same server in the page, a chunk at a time.
function defaultWorker(onMessage) {
    try {
        if (typeof Worker === 'undefined') throw new Error('no worker');
        const w = new Worker(new URL('./paulstretch-worker.js', import.meta.url), { type: 'module' });
        w.onmessage = (e) => onMessage(e.data);
        let fallback = null;
        let lastId = 0;
        // A worker that fails to load: the page takes over from the next song
        // (this one plays as it is: its copy went to the worker).
        w.onerror = () => {
            if (fallback) return;
            fallback = inPage(onMessage);
            if (lastId) onMessage({ type: 'error', id: lastId, message: 'worker' });
        };
        return {
            post: (m, transfer) => {
                if (fallback) { fallback.post(m); return; }
                if (m.type === 'start') lastId = m.id;
                w.postMessage(m, transfer || []);
            },
        };
    } catch {
        return inPage(onMessage);
    }
}

function inPage(onMessage) {
    let handle = null;
    const queue = [];
    import('./paulstretch-worker.js').then((mod) => {
        handle = mod.createStretchServer((m) => setTimeout(() => onMessage(m), 0));
        while (queue.length) handle(queue.shift());
    });
    return { post: (m) => { if (handle) setTimeout(() => handle(m), 0); else queue.push(m); } };
}
