// Songs that follow each other without a gap (desktop app, Windows and macOS),
// as the phones' engines do (KaonaAudio.kt, KaonaAudio.swift). The player has
// one <audio> element and loads the next song only once the first has ended:
// 20 to 40 ms of silence with a file of this computer, the server's answer
// time with Jellyfin (150 ms and more), a click in a live album or a mix.
//
// So the next song waits, loaded, in a second element (a « twin »), and
// starts the moment the audible one ends. The player goes on as before,
// muted, a fraction of a second behind (the time it takes to load): its
// title, bar, queue, listens and Now Playing are still the truth. What it
// does is done to the twin too: pause and play, seek, speed, volume. At the
// next end the twin hands over to the next twin, and so on; anything else
// (another song chosen, an error) stops the twins and the player is heard
// again.
//
// Only songs with a plain address: files of this computer, Jellyfin,
// Subsonic. Not with a crossfade (crossfade.js does the end itself), nor
// « Stretched » (desktop-fx.js), SoundCloud (hls.js), YouTube or Spotify (a
// silent clock), « repeat one ». localStorage « kaona:gapless » = 'off' turns
// it off.
//
// On a Mac (align), WebKit hears a just-started element in Web Audio some
// 390 ms late, sometimes 500 or 680: the next song starts 850 ms before the
// end, through the equalizer's graph and a delay line held shut; the moment
// its first sound comes in, the line is set so that it goes out just as the
// last sound of the one before. The heard song's own delay is taken off the
// start of the next, so that delays do not add up from song to song.
//
// There, the end is watched on the audio clock: a hidden window's timers run
// four times a second on a Mac, its audio events on time. (Not on Windows,
// where the audio clock wakes the page by 10 ms steps, and timers run.)
//
// Windows' bit-perfect engine (a `__native` player element, native-audio.js)
// has no twin: the page only tells it the next song's address in time
// (`preload`, through `native`), and the engine goes on to it in the same
// stream when the heard one ends (src-tauri/src/engine). The player, on the
// heard song's `ended`, loads the next one as usual: the engine adopts that
// load (it plays the song already).

import { strictTrack } from './spotify-strict.js';

const direct = (u) => /^(https?:|asset:)/i.test(String(u || ''));
const PREPARE_S = 12;   // the next song loads this long before the end
const FINE_S = 1.5;     // the end is watched closely from there
// macOS (WebKit), measured with tones recorded at the graph's output:
const ALIGN_EARLY_S = 0.85; // the next song starts this long before the end (680 ms start, the tail, a margin)
const ALIGN_TAIL_S = 0.111; // the last sound reaches Web Audio with this much left on currentTime
const ALIGN_START_S = 0.39; // play() to its first sound in Web Audio, most often
const HOLD_S = 1.9;         // the delay line, shut, until the first sound comes

export function createGapless({
    getTrack,                       // id → the player's track
    route = (url) => url,           // the address Web Audio may hear (audio-output.js routeUrl)
    audioOut = null,                // the equalizer's graph
    sinkId = () => '',              // the output chosen in Kaona (Windows; a Mac changes its own)
    volumeOf = () => 1,             // (id, time, duration) → the twin's volume
    onVolume = null,                // (f) → called when the level changes
    crossfadeSeconds = () => 0,
    align = () => false,            // macOS: the next song lined up on the end of the one before (see go)
    needsGraph = () => false,       // macOS: through the equalizer's graph, where the alignment is done
    native = null,                  // (cmd, args) → Windows' engine (platform.audioCommand), for a __native element
    AudioClass = typeof Audio !== 'undefined' ? Audio : null,
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
    log = () => {},
} = {}) {
    let player = null;
    let main = null;
    let twin = null;      // { el, id, from, line }: heard now, the player muted; `from` the song the player still ends
    let next = null;      // { el, id, line }: loaded, waits for the end of the heard one
    let fine = null;      // stops the close watch of the end
    let volTimer = 0;

    const off = () => { try { return storage && storage.getItem('kaona:gapless') === 'off'; } catch { return false; } };
    const srcOf = (t) => (t ? String(t.streamUrl || (typeof t.audio === 'string' ? t.audio : '') || '') : '');
    const playable = (t) => !!t && !strictTrack(t) && !t.preview && direct(srcOf(t)) && !srcOf(t).startsWith('kaona-stream:');

    function allowed() {
        if (!player || !main || !AudioClass || off() || crossfadeSeconds() > 0) return false;
        if (main.__kaonaStretched || main.__kaonaNoFade) return false;
        const st = player.state();
        return st.source !== 'radio' && st.repeat !== 'one';
    }

    // ----- Windows' engine: the next song's address, in time ---------------------

    let preloaded = '';   // the address last sent, for the heard song

    function watchNative() {
        if (!player || !main || off() || typeof native !== 'function') return;
        const st = player.state();
        if (st.source === 'radio' || st.repeat === 'one') return;
        const d = main.duration;
        if (!Number.isFinite(d) || main.paused) return;
        const left = d - main.currentTime;
        if (!(left < PREPARE_S && left > 0)) return;
        const id = upcoming();
        const t = id && getTrack(id);
        if (!t || !playable(t)) return;
        // Once per next song; again if the queue's next changes.
        const src = srcOf(t);
        if (src === preloaded) return;
        preloaded = src;
        native('preload', { src });
        log('sans blanc : ' + id + ' préparé par le moteur');
    }

    function upcoming() {
        const q = player.queue();
        return (q.queue && q.queue[0]) || (q.user && q.user[0]) || (q.next && q.next[0]) || null;
    }

    // ----- elements -----------------------------------------------------------

    function drop(el, line = null) {
        if (el) { try { el.pause(); el.removeAttribute('src'); el.load(); } catch { /* gone */ } }
        // What the delay line still holds is not heard either.
        if (line) { halt(line.poll); try { line.output.disconnect(); line.mute.disconnect(); } catch { /* gone */ } }
    }

    // The delay line of an aligned twin: shut (HOLD_S) until its first sound,
    // and a tap that hears that sound come in.
    function lineFor(ctx) {
        const input = ctx.createGain();
        const delay = ctx.createDelay(2);
        delay.delayTime.value = HOLD_S;
        const tap = ctx.createAnalyser();
        tap.fftSize = 256;
        const mute = ctx.createGain();
        mute.gain.value = 0;
        input.connect(delay);
        input.connect(tap);
        tap.connect(mute);
        mute.connect(ctx.destination);
        return { ctx, input, output: delay, delay, tap, mute, d: HOLD_S, poll: null };
    }

    function halt(stopFn) { if (stopFn) stopFn(); }

    // fn every `ms`: on a Mac on the audio clock (a silent source that ends),
    // else a timer. Returns what stops it.
    function every(ms, fn) {
        const g = align() && audioOut && audioOut.inGraph ? audioOut.graph() : null;
        if (!g || g.ctx.state !== 'running' || typeof g.ctx.createConstantSource !== 'function') {
            const id = setInterval(fn, ms);
            return () => clearInterval(id);
        }
        let on = true;
        const sink = g.ctx.createGain();
        sink.gain.value = 0;
        sink.connect(g.ctx.destination);
        const once = () => {
            const o = g.ctx.createConstantSource();
            o.connect(sink);
            o.onended = () => { o.disconnect(); if (on) fn(); if (on) once(); };
            o.start();
            o.stop(g.ctx.currentTime + ms / 1000);
        };
        once();
        return () => { on = false; try { sink.disconnect(); } catch { /* gone */ } };
    }

    function setDelay(line, d) {
        if (!line) return;
        halt(line.poll);
        line.poll = null;
        line.d = Math.max(0, Math.min(HOLD_S, d));
        try { line.delay.delayTime.setValueAtTime(line.d, line.ctx.currentTime); } catch { line.delay.delayTime.value = line.d; }
    }

    function make(t) {
        const el = new AudioClass();
        el.preload = 'auto';
        el.crossOrigin = main.crossOrigin || 'anonymous';
        if (needsGraph() && audioOut && !audioOut.inGraph) audioOut.ensureGraph();
        const inGraph = !!(audioOut && audioOut.inGraph);
        const line = inGraph && align() ? lineFor(audioOut.graph().ctx) : null;
        el.src = inGraph ? route(srcOf(t), t) : srcOf(t);
        // Through the equalizer, else to the chosen output (Windows).
        if (inGraph) audioOut.addSource(el, line);
        else if (sinkId() && typeof el.setSinkId === 'function') el.setSinkId(sinkId()).catch(() => {});
        try {
            el.defaultPlaybackRate = main.playbackRate || 1;
            el.playbackRate = main.playbackRate || 1;
            if ('preservesPitch' in el) el.preservesPitch = main.preservesPitch !== false;
        } catch { /* ignore */ }
        el.addEventListener('error', () => { if (twin && twin.el === el) stop('erreur du titre suivant'); else if (next && next.el === el) { drop(el, next.line); next = null; } });
        el.addEventListener('timeupdate', () => { if (twin && twin.el === el) { level(); watch(el); } });
        el.addEventListener('ended', () => { if (twin && twin.el === el) endOf(el); });
        try { el.load(); } catch { /* ignore */ }
        return { el, line };
    }

    function later(el, line) {
        const bye = () => setTimeout(() => drop(el, line), 2000 + (line ? line.d * 1000 : 0));
        if (el.ended) bye();
        else el.addEventListener('ended', bye, { once: true });
    }

    // The player silenced or heard again. In the equalizer's graph, at its way
    // in too: WebKit (macOS) still sends a muted element to Web Audio.
    function silence(on) {
        if (!main) return;
        main.muted = on;
        const g = audioOut && audioOut.inGraph ? audioOut.graph() : null;
        if (g && g.element) {
            try { g.element.gain.cancelScheduledValues(g.ctx.currentTime); g.element.gain.setValueAtTime(on ? 0 : 1, g.ctx.currentTime); } catch { g.element.gain.value = on ? 0 : 1; }
        }
    }

    function level() {
        if (!twin) return;
        try { twin.el.volume = Math.max(0, Math.min(1, volumeOf(twin.id, twin.el.currentTime, twin.el.duration))); } catch { /* gone */ }
    }

    // ----- the end of the heard song ------------------------------------------

    function heard() { return twin ? twin.el : main; }
    // When the heard song's last sound goes out (performance.now() time), on a Mac.
    function offAt() {
        const h = heard();
        const left = (h.duration - h.currentTime) / (h.playbackRate || 1);
        return performance.now() + (left - ALIGN_TAIL_S + (twin && twin.line ? twin.line.d : 0)) * 1000;
    }
    function heardId() { return twin ? twin.id : player.state().track; }

    // Called on each tick of the heard song: the next one loads, then the end is watched closely.
    function watch(el) {
        if (!allowed()) { if (next) { drop(next.el, next.line); next = null; } return; }
        // What follows the heard song changed (a lane chosen, a song queued,
        // « suivant » pressed): the one waiting goes, the right one loads now.
        // On the heard song's ticks only: at its natural end the player is on
        // the waiting song already when its 'ended' starts it (no tick between).
        if (next && player.state().track === heardId() && upcoming() !== next.id) {
            log('sans blanc : ' + next.id + ' n’est plus le suivant');
            halt(fine);
            fine = null;
            drop(next.el, next.line);
            next = null;
        }
        const d = el.duration;
        if (!Number.isFinite(d) || el.paused) return;
        const left = d - el.currentTime;
        if (!next && left < PREPARE_S && left > 0.5) {
            // The player is on the heard song (not still finishing the one before).
            if (player.state().track !== heardId()) return;
            const id = upcoming();
            const t = id && getTrack(id);
            if (!t || !playable(t)) return;
            if (!twin && (!direct(main.currentSrc) || (main.__kaonaStream && main.__kaonaStream.usingHls))) return;
            next = { id, ...make(t) };
            log('sans blanc : ' + id + ' préparé');
        }
        if (next && left < FINE_S && !fine) {
            fine = every(4, () => {
                const h = heard();
                if (!next || !h || h.paused) { halt(fine); fine = null; return; }
                const left = (h.duration - h.currentTime) / (h.playbackRate || 1);
                if (left <= (next.line ? ALIGN_EARLY_S - (twin && twin.line ? twin.line.d : 0) : 0.002)) go();
            });
        }
    }

    // The next song starts; the heard one has just ended.
    function go() {
        halt(fine);
        fine = null;
        const n = next;
        next = null;
        if (!n) return;
        // Still the song after the heard one (the player may have moved to it already).
        if (!allowed() || (upcoming() !== n.id && player.state().track !== n.id)) { drop(n.el, n.line); return; }
        const off = n.line ? offAt() : 0;
        const before = twin;
        twin = { el: n.el, id: n.id, from: player.state().track, line: n.line };
        level();
        const p = n.el.play();
        if (n.line) lineUp(n.line, off, performance.now());
        if (p && p.catch) p.catch(() => { if (twin && twin.el === n.el) stop('lecture refusée'); });
        // The one that ends is never cut: its last milliseconds are still on
        // their way to the speakers. It goes once ended; the player, muted
        // when it loads the next song (its 'loadstart' and 'play').
        if (before) later(before.el, before.line);
        syncVolTimer();
    }

    // The twin's first sound comes into its line: it goes out at `off`. A song
    // that starts with silence: lined up on the usual start.
    function lineUp(line, off, startedAt) {
        const buf = new Float32Array(line.tap.fftSize);
        const sr = line.ctx.sampleRate;
        line.poll = every(2, () => {
            const now = performance.now();
            line.tap.getFloatTimeDomainData(buf);
            const i = buf.findIndex((v) => Math.abs(v) > 0.001);
            if (i >= 0) {
                const came = now - ((buf.length - i) / sr) * 1000;
                setDelay(line, Math.max((off - came) / 1000, (now - came) / 1000 + 0.005));
                log('sans blanc : aligné, ' + Math.round(came - startedAt) + ' ms pour démarrer');
            } else if (now >= off) setDelay(line, (off - startedAt) / 1000 - ALIGN_START_S);
        });
    }

    // The twin ended and no other follows: the player, behind, ends now too
    // (heard again, it goes on to the next song as before).
    function endOf(el) {
        if (next) { go(); return; }
        if (!twin || twin.el !== el) return;
        const { id, line } = twin;
        twin = null;
        // Its last sound is still in its line.
        drop(el);
        if (line) setTimeout(() => drop(null, line), line.d * 1000 + 200);
        silence(false);
        syncVolTimer();
        if (player.state().track === id && Number.isFinite(main.duration)) { try { main.currentTime = main.duration; } catch { /* ignore */ } }
    }

    function stop(why) {
        halt(fine);
        fine = null;
        if (next) { drop(next.el, next.line); next = null; }
        if (twin) {
            log('sans blanc : arrêt (' + why + ')');
            const t = twin;
            twin = null;
            // Heard again where the twin was, if the player is on that song.
            if (player.state().track === t.id && Math.abs(main.currentTime - t.el.currentTime) > 0.25) { try { main.currentTime = t.el.currentTime; } catch { /* ignore */ } }
            drop(t.el, t.line);
        }
        silence(false);
        syncVolTimer();
    }

    // A fade at the start or end of songs (audio-bus.js) needs more than four beats a second.
    function syncVolTimer() {
        const want = !!twin;
        if (want && !volTimer) volTimer = setInterval(level, 100);
        if (!want && volTimer) { clearInterval(volTimer); volTimer = 0; }
    }

    return {
        attach(p) {
            player = p;
            main = p && p._audio;
            if (main && main.__native) {
                main.addEventListener('timeupdate', watchNative);
                // A new heard song: its own next is sent (even the same address, a queue of one).
                main.addEventListener('loadstart', () => { preloaded = ''; });
                return;
            }
            if (!main || !AudioClass) { main = null; return; }
            main.addEventListener('timeupdate', () => { if (!twin) watch(main); });
            // The heard one is the player: its end starts the next song (if the watch missed it).
            main.addEventListener('ended', () => { if (!twin && next) go(); });
            main.addEventListener('loadstart', () => { if (twin) silence(true); });
            // What the player does, the twin does.
            // Paused: the delay line goes to nothing, the pause is not half a second late.
            main.addEventListener('pause', () => { if (twin && !main.ended) { twin.el.pause(); setDelay(twin.line, 0); } });
            main.addEventListener('play', () => {
                if (!twin) return;
                silence(true);
                if (twin.el.paused && !twin.el.ended) { level(); twin.el.play().catch(() => stop('reprise refusée')); }
            });
            main.addEventListener('seeked', () => {
                if (!twin || player.state().track !== twin.id) return;
                if (Math.abs(twin.el.currentTime - main.currentTime) > 0.25) { try { twin.el.currentTime = main.currentTime; } catch { /* ignore */ } setDelay(twin.line, 0); }
                if (next) { drop(next.el, next.line); next = null; }
            });
            main.addEventListener('ratechange', () => {
                for (const x of [twin && twin.el, next && next.el]) {
                    if (!x) continue;
                    try { x.playbackRate = main.playbackRate; if ('preservesPitch' in x) x.preservesPitch = main.preservesPitch !== false; } catch { /* ignore */ }
                }
            });
            // Another song than the twin's (or the one the player still ends): the twins stop.
            p.on(() => {
                const st = p.state();
                if (twin) {
                    if (st.track === twin.id) twin.from = '';
                    else if (st.track !== twin.from) stop('autre titre');
                    else if (!allowed()) stop('réglage');
                } else if (next && st.track !== heardId()) { drop(next.el, next.line); next = null; }
            });
            if (typeof onVolume === 'function') onVolume(level);
        },
        /// A crossfade chosen, « Stretched »… : back to the player alone.
        reset() { stop('réglage'); },
        get active() { return !!twin; },
        get state() { return { twin: twin ? twin.id : '', next: next ? next.id : '' }; },
    };
}
