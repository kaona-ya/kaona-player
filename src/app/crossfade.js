// A real crossfade between two songs (desktop and web): the player has one
// <audio> element, so the end of the outgoing song goes on in a second one
// that fades out, while the player moves to the next song, which fades in
// (audio-bus.js, fadeInNext). Setting « audio:crossfade », in seconds, plus
// « audio:crossfade-smart » (Smart Crossfade / Automix):
//  - Preserves gapless transitions between two consecutive tracks of the same
//    album played in order (effectiveSeconds() returns 0 so gapless.js takes
//    over without overlapping live albums, concept albums or classical works);
//  - Uses an equal-power (cos / sin) crossfade curve so energy stays constant
//    at the midpoint (-3 dB dip avoided);
//  - Triggers the fade early when the outgoing track's outro is already silent
//    in the Web Audio meter (audioOut.level() < 0.012).
//
// Only where a second element can play the same address: files of the
// device, Jellyfin, Subsonic (through the equalizer too: audio-output.js
// takes the second element in its graph). A SoundCloud stream (hls.js), a
// YouTube video or a Spotify song (a silent clock) ends as before. The
// phones' engines crossfade by themselves (KaonaAudio.kt, two ExoPlayers;
// KaonaAudio.swift, a second AVPlayer): `native` hands them the length.

import { strictTrack } from './spotify-strict.js';

const direct = (src) => /^(https?:|asset:)/i.test(String(src || ''));

/// Equal-power crossfade gains for progress `k` in `0..1`.
export function equalPowerGains(k) {
    const t = Math.max(0, Math.min(1, Number(k) || 0));
    const angle = t * Math.PI * 0.5;
    return {
        out: Math.cos(angle),
        in: Math.sin(angle),
    };
}

/// True when `cur` and `next` are consecutive tracks of the same album played
/// in order (not shuffled), where gapless playback should take precedence over
/// a crossfade overlap. Same album: the same album key, or (no key on either)
/// the same album title and album artist. Consecutive: the next track number,
/// or track 1 of the next disc; with no numbers on both, the same album is
/// enough (Lucas, 7 Nov., « jamais dans un album »).
/// The iPhone's engine has the same rule (KaonaAudio.swift, albumNeighbours).
export function isConsecutiveAlbumTransition(cur, next, { shuffle = false } = {}) {
    if (shuffle || !cur || !next) return false;
    const fold = (v) => String(v || '').trim().toLowerCase();
    const k1 = fold(cur.albumKey), k2 = fold(next.albumKey);
    let same;
    if (k1 && k2) same = k1 === k2;
    else same = !!fold(cur.album) && fold(cur.album) === fold(next.album)
        && fold(cur.albumArtist || cur.artist) === fold(next.albumArtist || next.artist);
    if (!same) return false;
    const num = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : 0; };
    const d1 = num(cur.discNo ?? cur.discNumber) || 1;
    const d2 = num(next.discNo ?? next.discNumber) || 1;
    const t1 = num(cur.trackNo ?? cur.trackNumber);
    const t2 = num(next.trackNo ?? next.trackNumber);
    if (t1 && t2) return (d1 === d2 && t2 === t1 + 1) || (d2 === d1 + 1 && t2 === 1);
    return !t1 && !t2;
}

export function createCrossfade({ bus, audioOut = null, stream = null, native = null, getTrack = null, AudioClass = typeof Audio !== 'undefined' ? Audio : null }) {
    let seconds = 0;
    let smart = true;
    let nativeMode = false;
    let player = null;
    let audio = null;
    let armed = '';       // the track already handed over
    let ghost = null;     // the outgoing song's second element
    let ramp = 0;

    function stopGhost() {
        clearInterval(ramp);
        if (!ghost) return;
        try { ghost.pause(); ghost.removeAttribute('src'); ghost.load(); } catch { /* gone */ }
        ghost = null;
    }

    function upcoming() {
        if (!player) return null;
        const q = player.queue();
        const raw = (q.queue && q.queue[0]) || (q.user && q.user[0]) || (q.next && q.next[0]) || null;
        return raw && typeof raw === 'object' ? raw.id : raw;
    }

    function resolveTrack(id) {
        if (!id) return null;
        if (typeof getTrack === 'function') {
            const t = getTrack(id);
            if (t) return t;
        }
        if (player && typeof player.getTrack === 'function') {
            return player.getTrack(id);
        }
        return null;
    }

    function shouldSkipForAlbum() {
        if (!smart || !player) return false;
        const st = player.state();
        if (!st || !st.track || st.shuffle) return false;
        const nextId = upcoming();
        if (!nextId) return false;
        const cur = resolveTrack(st.track) || st.trackData;
        const next = resolveTrack(nextId);
        return isConsecutiveAlbumTransition(cur, next, { shuffle: !!st.shuffle });
    }

    function effectiveSeconds() {
        if (!seconds) return 0;
        if (shouldSkipForAlbum()) return 0;
        return seconds;
    }

    function handOver() {
        const st = player.state();
        const src = audio.currentSrc;
        stopGhost();
        const g = new AudioClass();
        g.crossOrigin = audio.crossOrigin;
        g.preload = 'auto';
        // At the speed and pitch of the song that is leaving (desktop-fx.js).
        try {
            g.defaultPlaybackRate = audio.playbackRate || 1;
            g.playbackRate = audio.playbackRate || 1;
            if ('preservesPitch' in g) g.preservesPitch = audio.preservesPitch !== false;
        } catch { /* ignore */ }
        g.muted = true;
        const from = audio.volume;
        const fadeSec = seconds;
        const useEqualPower = smart;
        let started = false;
        const give = () => {
            if (started) return;
            if (ghost !== g || !player || !audio || audio.paused || player.state().track !== armed) {
                if (ghost === g) stopGhost();
                return;
            }
            started = true;
            // In step with the song that is leaving, then the player moves on.
            g.muted = false;
            g.volume = from;
            // Through the equalizer when it is on, else to the chosen output.
            const inGraph = !!(audioOut && audioOut.addSource && audioOut.addSource(g));
            if (!inGraph && audioOut && audioOut.output && audioOut.output.id && typeof g.setSinkId === 'function') g.setSinkId(audioOut.output.id).catch(() => {});
            bus.fadeInNext(fadeSec, { equalPower: useEqualPower });
            player.next();
            const t0 = Date.now();
            ramp = setInterval(() => {
                const k = Math.min(1, (Date.now() - t0) / (fadeSec * 1000));
                const outGain = useEqualPower ? equalPowerGains(k).out : (1 - k);
                try { g.volume = Math.max(0, from * outGain); } catch { /* gone */ }
                if (k >= 1) stopGhost();
            }, 50);
        };
        g.addEventListener('playing', () => {
            if (started) return;
            const t = audio.currentTime + 0.04;
            g.addEventListener('seeked', give, { once: true });
            try { g.currentTime = t; } catch { give(); }
        }, { once: true });
        g.addEventListener('error', () => { if (!started) stopGhost(); }, { once: true });
        // Nothing within two seconds: the song ends as it would have.
        setTimeout(() => { if (!started && ghost === g) stopGhost(); }, 2000);
        ghost = g;
        armed = st.track;
        g.src = src + (src.includes('#') ? '' : `#t=${audio.currentTime.toFixed(2)}`);
        const p = g.play();
        if (p && p.catch) p.catch(() => { if (!started) stopGhost(); });
    }

    function onTime() {
        const eff = effectiveSeconds();
        if (!eff || !player || !audio || audio.paused) return;
        // « Stretched » (desktop-fx.js): the song is not the element's to fade.
        if (audio.__kaonaStretched || audio.__kaonaNoFade) return;
        const d = audio.duration;
        if (!Number.isFinite(d) || d < eff * 2 + 10) return;
        const left = d - audio.currentTime;
        // Well before the end (a new play of the same song, a seek back): it may hand over again.
        if (left > eff + 3.5 && !ghost) armed = '';
        // Smart Automix: if the song is within (eff + 3s) of the end and the Web Audio
        // output meter is already silent (< 0.012 RMS), start the handover early.
        let triggerWindow = eff;
        if (smart && left <= eff + 3 && left > eff && audioOut && audioOut.inGraph && typeof audioOut.level === 'function') {
            const rms = audioOut.level();
            if (typeof rms === 'number' && rms > 0 && rms < 0.012) triggerWindow = eff + 3;
        }
        if (left > triggerWindow || left < 1) return;
        const st = player.state();
        if (!st.track || armed === st.track || st.repeat === 'one') return;
        // Strict Spotify: never a crossfade out of a Spotify song, nor into one.
        if (strictTrack(st.trackData) || strictTrack(resolveTrack(upcoming()))) return;
        if (!direct(audio.currentSrc) || (stream && stream.usingHls)) return;
        if (!upcoming()) return;
        handOver();
    }

    return {
        attach(p) {
            player = p;
            audio = p && p._audio;
            if (audio && audio.__native && typeof native === 'function') { nativeMode = true; audio = null; native('crossfade', { seconds, smart }); return; }
            if (!audio || audio.__native || !AudioClass) { audio = null; return; }
            audio.addEventListener('timeupdate', onTime);
            audio.addEventListener('pause', () => { if (ghost) stopGhost(); });
            // A new song, or the user's own move: the armed mark is for that song only.
            p.on(() => { const st = p.state(); if (st.track !== armed && !ghost) armed = ''; });
        },
        configure(s, opts = {}) {
            if (s !== undefined && s !== null) seconds = Math.max(0, Math.min(12, Number(s) || 0));
            if (opts && typeof opts.smart === 'boolean') smart = opts.smart;
            if (nativeMode) native('crossfade', { seconds, smart });
            if (!seconds) stopGhost();
        },
        setSmart(on) { smart = !!on; if (nativeMode) native('crossfade', { seconds, smart }); },
        get seconds() { return seconds; },
        get smart() { return smart; },
        effectiveSeconds,
        get supported() { return !!audio || nativeMode; },
    };
}
