// Android, the iPhone and Windows' bit-perfect mode: the player's <audio>
// element, played by the device's own engine.
//
// A hidden WebView (the phone locked, Kaona behind another app) refuses to
// start a new source: the next track, a choice in Android Auto or a headset's
// "next" stayed silent. So on Android the player's element is this stand-in:
// it has the element's interface (src, load, play, pause, currentTime,
// duration, volume, the events) and hands the sound to ExoPlayer in the app
// (src-tauri/gen/android/.../KaonaAudio.kt), which plays whatever the page
// shows. Its events come back through window.__kaonaAudio.
//
// The iPhone's engine (KaonaAudio.swift) also goes on by itself through the
// next songs the page handed over, the page asleep: it then says `track`,
// and src/app/native-queue.js moves the player there, its loads « adopted »
// (not sent: the engine plays that song already).
//
// The iPhone's speed and effects (native-fx.js, KaonaFx.swift) change the
// engine's rate: setClock() tells this element, which runs the position at
// that rate between the engine's words and, for « Stretched », counts it
// stretched (the song's time × the stretch), as the desktop's transport does.
// The engine's own words stay in the song's time.
//
// Windows (native_audio.rs, in bit-perfect only: Réglages, host-tauri.js)
// plays the file through WASAPI in exclusive mode, in its own format. It says
// what it plays (`quality`: codec, rate, bits, what the card got), kept here
// for the badge. It goes on to the next song by itself, with no gap, when
// the page has told it the address in time (gapless.js, `preload`). It plays
// files, not HLS: made with `{ hls: false }`, this element leaves
// SoundCloud's HLS to hls.js in its real element (pageElement,
// stream-element.js). A source it refuses before it has read it (a codec
// symphonia has no decoder for, Opus; a file it cannot open; an output it
// cannot open) goes to that real element too (_fallbackToPage): the page
// plays it through the system's mixer, and the badge says so.
//
// Only the player's element is native. blob: and data: sources (the silent
// clock of a YouTube fallback, youtube-dock.js) still play in a real element
// of the page, which this one drives and mirrors. uppwind-music-player and
// stream-element.js see an ordinary element.

import { t } from '../app/i18n.js';
import { shortAddresses } from '../app/journal.js';

const MEDIA_ERR = { 1: 'MEDIA_ERR_ABORTED', 2: 'MEDIA_ERR_NETWORK', 3: 'MEDIA_ERR_DECODE', 4: 'MEDIA_ERR_SRC_NOT_SUPPORTED' };
const MIRRORED = ['loadstart', 'emptied', 'loadedmetadata', 'durationchange', 'canplay', 'playing', 'play', 'pause', 'waiting', 'timeupdate', 'seeked', 'ended', 'error'];

/// While `fn` runs, `new Audio()` gives the native element (the player's own,
/// made in its constructor). Every other `new Audio()` stays a real one.
/// `hls: false`: the engine cannot play HLS (Windows'), the page does.
export function withNativeAudio(send, fn, { hls = true } = {}) {
    const Real = window.Audio;
    let made = null;
    function NativeAudio() {
        if (made) return new Real();
        made = new NativeAudioElement(send, Real, { hls });
        return made;
    }
    NativeAudio.prototype = NativeAudioElement.prototype;
    window.Audio = NativeAudio;
    try { return fn(); } finally { window.Audio = Real; }
}

// What a Cast device shows (KaonaCast.kt): the player's track as its source
// loads. None in the tests, nor before the app has started.
function trackMeta() {
    try {
        const p = globalThis.kaona && globalThis.kaona.player;
        const st = p && typeof p.state === 'function' ? p.state() : null;
        // The player's state first, else what it knows of the song (a SoundCloud suggestion).
        const t = [st && st.trackData, st && st.track && typeof p.getTrack === 'function' ? p.getTrack(st.track) : null].find((x) => x && x.title);
        if (!t) return null;
        return { title: t.title || '', artist: t.artist || '', album: t.album || '', cover: /^https?:/.test(t.cover || '') ? t.cover : '' };
    } catch { return null; }
}

export class NativeAudioElement extends EventTarget {
    constructor(send, Real, { hls = true } = {}) {
        super();
        this._send = send;
        this._Real = Real;
        this._src = '';
        this._mode = 'native';     // 'native' or 'html' (blob:, data:)
        this._html = null;         // the real element, made on first need
        this._paused = true;
        this._ended = false;
        this._t = 0;               // position at _at (seconds)
        this._at = 0;
        this._d = NaN;
        this._ready = 0;
        this._rate = 1;            // the engine's speed (setClock)
        this._scale = 1;           // what the player counts: the song's time × this
        this._volume = 1;
        this._muted = false;
        this._error = null;
        this._sentVolume = -1;
        this.preload = 'auto';
        this.autoplay = false;
        this.loop = false;
        this.playbackRate = 1;
        this.__native = true;
        // Whether the engine plays HLS itself (the phones) or the page does (Windows).
        this.nativeHls = hls !== false;
        this._quality = null;      // what the engine says it plays (Windows), for the badge
        this._qualityKey = 'null';
        // Sources the player reaches while catching up with the engine (see above).
        this._adopt = null;        // { srcs: Set, last: src }
        this._headers = null;      // for the next source only (stream-element.js)
        this._srcHeaders = false;  // the current source needed them: the page cannot send them
        this._hadReady = false;    // the engine has read the current source (no page fallback after)
        this._lastNative = null;
        // The phone's word, for this element only.
        window.__kaonaAudio = (s) => this._fromNative(s);
    }

    // ----- the source --------------------------------------------------------------

    get src() { return this._src; }
    set src(v) { this._load(String(v ?? '')); }
    get currentSrc() { return this._src; }
    getAttribute(name) { return String(name).toLowerCase() === 'src' ? (this._src || null) : null; }
    setAttribute(name, value) { if (String(name).toLowerCase() === 'src') this._load(String(value ?? '')); }
    removeAttribute(name) { if (String(name).toLowerCase() === 'src') this._load(''); }
    hasAttribute(name) { return String(name).toLowerCase() === 'src' && !!this._src; }
    // The player calls load() right after setting src: it is loading already.
    load() { if (!this._loaded) this._load(this._src); }
    canPlayType(type) {
        const t = String(type || '').toLowerCase();
        if (/mpegurl|m3u8/.test(t)) return this.nativeHls ? 'probably' : ''; // ExoPlayer's HLS
        return /^audio\//.test(t) ? 'maybe' : '';
    }

    _load(src) {
        const was = this._src;
        this._src = src;
        this._loaded = true;
        this._paused = true;
        this._ended = false;
        this._error = null;
        this._t = 0;
        this._at = performance.now();
        this._d = NaN;
        this._ready = 0;
        this._hadReady = false;
        this._srcHeaders = false;
        this._setQuality(null);
        const html = /^(blob|data):/i.test(src);
        if (html) {
            if (this._mode === 'native' && was) this._send('stop');
            this._mode = 'html';
            const el = this._element();
            el.src = src;
            el.load();
            return;
        }
        if (this._mode === 'html' && this._html) {
            this._html.pause();
            this._html.removeAttribute('src');
            this._html.load();
        }
        this._mode = 'native';
        // Catching up with the engine: it plays that one already, or is past it.
        if (this._adopt && this._adopt.srcs.has(src)) {
            const last = src === this._adopt.last;
            if (last) {
                this._adopt = null;
                const n = this._lastNative;
                if (n && n.src === src) {
                    this._t = Number(n.t) || 0;
                    if (n.d !== null && n.d !== undefined) this._d = Number(n.d);
                    this._ready = Number(n.ready) || 4;
                }
            }
            Promise.resolve().then(() => { this._loaded = false; });
            return;
        }
        const headers = this._headers;
        this._headers = null;
        this._srcHeaders = !!headers;
        // Only a load, never a `stop` first: Windows' engine, gone on by itself
        // to the song preloaded (gapless), adopts the player's load of it.
        if (src) {
            const meta = trackMeta();
            this._loadAt = performance.now();
            this._send('load', { src, ...(headers ? { headers } : {}), ...(meta ? { meta } : {}) });
        }
        else if (was) this._send('stop');
        // The element's own answer, before the phone's: a source is loading.
        if (was) this._fire('emptied');
        if (src) this._fire('loadstart');
        Promise.resolve().then(() => { this._loaded = false; });
    }

    /// The page's real element, for a stream the page decodes itself (hls.js
    /// on Windows' engine, stream-element.js): the engine stops and this
    /// element follows that one until the next source.
    pageElement(src = '') {
        if (this._mode === 'native' && this._src) this._send('stop');
        this._src = String(src || '');
        this._mode = 'html';
        this._paused = true;
        this._ended = false;
        this._error = null;
        this._t = 0;
        this._d = NaN;
        this._ready = 0;
        this._setQuality(null);
        return this._element();
    }

    /// The engine refused the source before reading it (a codec it has no
    /// decoder for, Opus; a file or an output it cannot open): the page's own
    /// element plays the same address, through the system's mixer, and the
    /// player sees no error. The next source goes back to the engine (_load).
    _fallbackToPage() {
        const src = this._src;
        const wanted = !this._paused;
        console.info('[native-audio] le moteur ne lit pas cette source, la page la joue :', shortAddresses(src));
        this._mode = 'html';
        this._paused = true;
        this._ended = false;
        this._error = null;
        this._t = 0;
        this._d = NaN;
        this._ready = 0;
        this._setQuality(null);
        const el = this._element();
        el.src = src;
        el.load();
        if (wanted) {
            const p = el.play();
            if (p && typeof p.catch === 'function') p.catch(() => { /* the element says it: error */ });
        }
    }

    // The real element, for blob: and data: sources; its events are this one's.
    _element() {
        if (this._html) return this._html;
        const el = new this._Real();
        el.preload = 'auto';
        el.volume = this._muted ? 0 : this._volume;
        for (const type of MIRRORED) {
            el.addEventListener(type, () => {
                if (this._mode !== 'html') return;
                if (type === 'error') this._error = el.error;
                this._fire(type);
            });
        }
        this._html = el;
        return el;
    }

    // ----- playing ---------------------------------------------------------------------

    get paused() { return this._mode === 'html' ? this._element().paused : this._paused; }
    get ended() { return this._mode === 'html' ? this._element().ended : this._ended; }
    get readyState() { return this._mode === 'html' ? this._element().readyState : this._ready; }
    get duration() { return this._mode === 'html' ? this._element().duration : this._d * this._scale; }
    get error() { return this._mode === 'html' ? this._element().error : this._error; }
    get networkState() { return this._src ? 2 : 0; }
    get currentTime() {
        if (this._mode === 'html') return this._element().currentTime;
        return this._songTime() * this._scale;
    }
    set currentTime(v) {
        const t = Math.max(0, Number(v) || 0);
        if (this._mode === 'html') { this._element().currentTime = t; return; }
        this._t = t / this._scale;
        this._at = performance.now();
        this._fire('seeking');
        this._send('seek', { t: this._t });
    }

    // Where the engine is in the song now: its last word, run at its speed.
    _songTime() {
        if (this._paused || this._ready < 3) return this._t;
        const t = this._t + ((performance.now() - this._at) / 1000) * this._rate;
        return Number.isFinite(this._d) ? Math.min(t, this._d) : t;
    }

    /// The engine's speed (`rate`) and how the player counts its time
    /// (`scale`: « Stretched », the song's time × the stretch). native-fx.js.
    setClock({ rate = 1, scale = 1 } = {}) {
        const r = Number(rate) > 0 && Number.isFinite(Number(rate)) ? Number(rate) : 1;
        const k = Number(scale) > 0 && Number.isFinite(Number(scale)) ? Number(scale) : 1;
        if (r === this._rate && k === this._scale) return;
        this._t = this._songTime();
        this._at = performance.now();
        const counted = k !== this._scale;
        this._rate = r;
        this._scale = k;
        if (this._mode !== 'native') return;
        if (counted) this._fire('durationchange');
        this._fire('timeupdate');
    }

    play() {
        if (this._mode === 'html') return this._element().play();
        if (!this._src) return Promise.reject(Object.assign(new Error(t('nativeAudio.noSource')), { name: 'NotSupportedError' }));
        if (this._paused) {
            this._paused = false;
            this._ended = false;
            this._at = performance.now();
            this._fire('play');
        }
        this._send('play');
        return Promise.resolve();
    }

    pause() {
        if (this._mode === 'html') { this._element().pause(); return; }
        if (this._paused) return;
        this._t = this._songTime();
        this._at = performance.now();
        this._paused = true;
        this._send('pause');
        this._fire('pause');
    }

    get volume() { return this._volume; }
    set volume(v) {
        const vol = Math.max(0, Math.min(1, Number(v)));
        if (!Number.isFinite(vol) || vol === this._volume) return;
        this._volume = vol;
        this._applyVolume();
        this._fire('volumechange');
    }
    get muted() { return this._muted; }
    set muted(m) {
        if (!!m === this._muted) return;
        this._muted = !!m;
        this._applyVolume();
        this._fire('volumechange');
    }
    _applyVolume() {
        const v = this._muted ? 0 : this._volume;
        if (this._html) this._html.volume = v;
        // Fades send many small steps: only what changes.
        if (Math.abs(v - this._sentVolume) < 0.002) return;
        this._sentVolume = v;
        this._send('volume', { v });
    }

    // ----- the phone's word -----------------------------------------------------------------

    /// What the engine says it plays (Windows: codec, sampleRate, bitDepth,
    /// channels, kbps, lossless, out: what the card got), null when unknown.
    /// A change is a 'quality' event.
    get quality() { return this._quality; }
    _setQuality(q) {
        const next = q && typeof q === 'object' ? q : null;
        const key = JSON.stringify(next);
        if (key === this._qualityKey) return;
        this._qualityKey = key;
        this._quality = next;
        this._fire('quality', next);
    }

    /// HTTP headers the next source wants (SoundCloud's API: its token).
    setNextHeaders(h) { this._headers = h && typeof h === 'object' ? { ...h } : null; }

    /// The engine is on these sources' last one already: the player's loads of
    /// them are not sent (native-queue.js, catching up).
    adopt(srcs) {
        const list = (srcs || []).filter(Boolean);
        this._adopt = list.length ? { srcs: new Set(list), last: list[list.length - 1] } : null;
    }

    _fromNative(s) {
        if (!s) return;
        this._lastNative = s;
        this._nativeAt = performance.now();
        // The engine went on by itself (the iPhone's queue): the page follows.
        if ((s.types || []).includes('track')) {
            const ev = new Event('nativetrack');
            ev.detail = s;
            this.dispatchEvent(ev);
            return;
        }
        if (this._mode !== 'native' || s.src !== this._src) return; // an older source
        this._t = Number(s.t) || 0;
        this._at = performance.now();
        if (s.d !== null && s.d !== undefined) this._d = Number(s.d);
        this._ready = Number(s.ready) || 0;
        if (this._ready >= 1) this._hadReady = true;
        if (s.quality !== undefined) this._setQuality(s.quality);
        for (const type of s.types || []) {
            // A handler moved on to another source (the next track, at a fade's
            // end): the rest of the message was about the old one.
            if (s.src !== this._src) return;
            if (type === 'pause') {
                if (this._paused && !s.ended) continue; // the page paused it itself
                this._paused = true;
            }
            if (type === 'play') {
                if (!this._paused) continue;
                this._paused = false;
            }
            if (type === 'ended') this._ended = true;
            if (type === 'error') {
                const code = Number(s.error) || 4;
                // Refused before it was read (not a stream lost while playing),
                // for what it is (3, 4: not a network error) and not a source
                // wanting headers: the page's element plays it.
                if ((code === 3 || code === 4) && !this._hadReady && !this._srcHeaders && this._src) { this._fallbackToPage(); return; }
                this._error = { code, message: MEDIA_ERR[code] || '' };
            }
            this._fire(type);
        }
    }

    _fire(type, detail) {
        const ev = new Event(type);
        if (detail !== undefined) ev.detail = detail;
        this.dispatchEvent(ev);
        const handler = this['on' + type];
        if (typeof handler === 'function') { try { handler.call(this, ev); } catch { /* the page's own */ } }
    }
}
