// The player's <audio> element, taught two things it cannot do alone, without
// touching uppwind-music-player (packages/music-player):
//
// 1. A placeholder address. A source whose stream URLs expire and are counted
//    (SoundCloud) gives the player `kaona-stream:<track id>`; when the player
//    sets it, the host asks the source for the real URL and plays that.
// 2. HLS where the browser has no HLS of its own (Chromium, WebView2): hls.js,
//    bundled and loaded on first use, feeds the same element through Media
//    Source Extensions. Safari and WKWebView (macOS, iPhone) play HLS natively
//    and never load it.
//
// 3. A detour (setRoute): the equalizer (audio-output.js) sends a stream
//    without CORS through the desktop app's relay, which Web Audio can hear.
//
// The player only ever sees an element that plays what it was given: `src`,
// `getAttribute('src')`, `load()`, `play()` and `pause()` keep their meaning,
// errors arrive as the element's own 'error' event.

// 4. A live radio (`feed`: its addresses): fed to the element piece by piece (radio-feed.js), which plays at once
//    where the element alone would wait for minutes of an MP3.

import { t } from '../app/i18n.js';
import { feedRadio } from './radio-feed.js';
import { clockOf } from '../app/silent-clock.js';

export const STREAM_PREFIX = 'kaona-stream:';

const HLS_TYPE = 'application/vnd.apple.mpegurl';

/// Whether a fresh media element reaches metadata on `url` (true) or fails (false).
export function probeWithElement(url, make, timeoutMs = 6000) {
    return new Promise((resolve) => {
        const el = make();
        let done = false;
        const end = (ok) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            try { el.removeAttribute('src'); el.load(); } catch { /* gone */ }
            resolve(ok);
        };
        const timer = setTimeout(() => end(false), timeoutMs);
        el.addEventListener('loadedmetadata', () => end(true), { once: true });
        el.addEventListener('error', () => end(false), { once: true });
        el.muted = true;
        el.preload = 'metadata';
        el.src = url;
        try { el.load(); } catch { end(false); }
    });
}

export function attachStreamElement(audio, {
    resolve,                                   // async (placeholder) => { url, hls, preview, headers }
    onResolved = () => {},                     // (stream, placeholder)
    onError = () => {},                        // (error, placeholder)
    loadHls = () => import('hls.js/light'),
    feed = feedRadio,
    nativeHls = () => !!(audio.canPlayType && audio.canPlayType(HLS_TYPE)),
    // Does the native HLS really play this stream? Some Chromium builds answer
    // "maybe" to canPlayType and then fail. A spare element tries the first
    // stream once; the verdict holds for the session.
    probeNative = (url) => probeWithElement(url, () => new audio.constructor()),
} = {}) {
    if (!audio || audio.__kaonaStream) return audio && audio.__kaonaStream;
    const proto = Object.getPrototypeOf(audio);
    const find = (o, k) => { for (let p = o; p; p = Object.getPrototypeOf(p)) { const d = Object.getOwnPropertyDescriptor(p, k); if (d) return d; } return null; };
    const srcDesc = find(proto, 'src');
    const nativeSet = (v) => srcDesc.set.call(audio, v);
    const nativeGet = () => srcDesc.get.call(audio);
    const nativeLoad = proto.load.bind(audio);
    const nativePlay = proto.play.bind(audio);
    const nativePause = proto.pause.bind(audio);
    const nativeGetAttr = find(proto, 'getAttribute').value.bind(audio);
    const nativeRemoveAttr = find(proto, 'removeAttribute').value.bind(audio);

    let logical = '';     // the placeholder the player set, while it is the current one
    let job = 0;          // bumps on every new address: late answers are dropped
    let pending = false;  // the real URL is being asked for
    let wantPlay = false; // play() came while pending
    let hls = null;
    let current = null;   // the stream being played, for the app (preview…)
    let route = null;     // (url, stream) => the address the element really loads
    const routed = (url, stream = null) => { try { return route ? route(url, stream) || url : url; } catch { return url; } };
    let tearing = false;  // hls.js cleaning the element up as it is destroyed
    let attaching = false; // hls.js putting its own blob: address on the element (attachMedia does it at once)
    let nativeVerdict = null; // null until probed, then true (native HLS plays) or false (hls.js)

    function teardown() {
        const h = hls;
        hls = null;
        if (!h) return;
        tearing = true;
        try { h.destroy(); } catch { /* already gone */ } finally { tearing = false; }
    }

    function fail(err, mine, placeholder) {
        if (mine !== job) return;
        pending = false;
        teardown();
        // The player's error handler takes it from here (unavailable, next).
        audio.dispatchEvent(new Event('error'));
        onError(err, placeholder);
    }

    async function attachHls(stream, mine, placeholder) {
        const mod = await loadHls();
        if (mine !== job) return false;
        const Hls = mod.default || mod;
        if (!Hls.isSupported()) throw new Error(t('streamElement.hlsUnsupported'));
        const origin = (u) => { try { return new URL(u).origin; } catch { return ''; } };
        const headers = stream.headers || null;
        hls = new Hls({
            enableWorker: false, // no blob: worker, so no worker-src in the CSP
            preferManagedMediaSource: false, // plain MSE: hls.js sets src, never <source> children
            xhrSetup: headers ? (xhr, url) => {
                if (origin(url) === origin(stream.url)) for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
            } : undefined,
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
            if (!data || !data.fatal) return;
            fail(new Error(t('streamElement.hlsUnreadable', { details: data.details })), mine, placeholder);
        });
        hls.loadSource(stream.url);
        // Windows' engine (native-audio.js, bit-perfect) plays files, not HLS:
        // hls.js feeds the page's real element, which the stand-in follows.
        const media = audio.__native && audio.nativeHls === false && typeof audio.pageElement === 'function' ? audio.pageElement(stream.url) : audio;
        // Wrapped: hls.js attaches again by itself after a decoding error, with another blob: address.
        const attach = hls.attachMedia.bind(hls);
        hls.attachMedia = (m) => { attaching = true; try { attach(m); } finally { attaching = false; } };
        hls.attachMedia(media);
        return true;
    }

    /// The radio fed to the element; false: nothing to feed, the element takes its address itself.
    async function attachFeed(stream, mine, placeholder) {
        // Windows' engine (bit-perfect) reads the address itself.
        if (audio.__native) return false;
        const made = await feed(audio, stream.feed, {
            setSrc: (blob) => { attaching = true; try { nativeSet(blob); nativeLoad(); } finally { attaching = false; } },
            onFail: (e) => fail(e, mine, placeholder),
            stopped: () => mine !== job,
        }).catch(() => null);
        if (mine !== job) { if (made) made.destroy(); return true; }
        if (!made) return false;
        hls = made;
        return true;
    }

    async function useNative(stream) {
        // An engine that says it has no HLS of its own, whatever the options.
        if (audio.__native && audio.nativeHls === false) return false;
        if (!nativeHls()) return false;
        if (nativeVerdict === null) nativeVerdict = await probeNative(stream.url).catch(() => false);
        return nativeVerdict;
    }

    async function start(placeholder, mine) {
        try {
            const stream = await resolve(placeholder);
            if (mine !== job) return;
            if (!stream || !stream.url) throw new Error(t('streamElement.noStream'));
            current = stream;
            const fed = !!stream.feed && (await attachFeed(stream, mine, placeholder));
            if (mine !== job) return;
            const native = !fed && (!stream.hls || (await useNative(stream)));
            if (mine !== job) return;
            if (native) {
                // The phone's own player (native-audio.js) gets the headers a
                // stream wants (SoundCloud's API: its token), an element cannot.
                if (audio.__native && typeof audio.setNextHeaders === 'function') audio.setNextHeaders(stream.headers || null);
                nativeSet(routed(stream.url, stream));
                nativeLoad();
            } else if (!fed && !(await attachHls(stream, mine, placeholder))) {
                return;
            }
            pending = false;
            onResolved(stream, placeholder);
            if (wantPlay) {
                wantPlay = false;
                await nativePlay();
            }
        } catch (err) {
            if (err && err.name === 'AbortError') return; // a newer address took over
            fail(err, mine, placeholder);
        }
    }

    Object.defineProperty(audio, 'src', {
        configurable: true,
        // hls.js compares src with its own blob: URL; the player only needs it set.
        get() { return hls ? nativeGet() : (logical || nativeGet()); },
        set(v) {
            const value = String(clockOf(v) ?? '');
            // hls.js attaching its MediaSource to this element: let it through. Any other blob: is a new song (the
            // silent clock of Spotify and YouTube): the stream before it stops, or both would be heard.
            if ((attaching || tearing) && value.startsWith('blob:')) { nativeSet(value); return; }
            const mine = ++job;
            teardown();
            current = null;
            wantPlay = false;
            if (!value.startsWith(STREAM_PREFIX)) {
                const real = value ? routed(value) : value;
                // A detour: the player still sees the address it gave.
                logical = real !== value ? value : '';
                pending = false;
                nativeSet(real);
                return;
            }
            logical = value;
            pending = true;
            // Whatever played before stops now.
            nativeRemoveAttr('src');
            nativeLoad();
            start(value, mine);
        },
    });
    audio.getAttribute = (name) => (String(name).toLowerCase() === 'src' && logical ? logical : nativeGetAttr(name));
    audio.removeAttribute = (name) => {
        if (String(name).toLowerCase() === 'src' && !tearing) {
            job++;
            logical = '';
            pending = false;
            wantPlay = false;
            current = null;
            teardown();
        }
        return nativeRemoveAttr(name);
    };
    // The player calls load() right after setting src: nothing to load yet.
    audio.load = () => (tearing || !(pending || hls) ? nativeLoad() : undefined);
    audio.play = () => {
        if (pending) { wantPlay = true; return Promise.resolve(); }
        return nativePlay();
    };
    audio.pause = () => { wantPlay = false; return nativePause(); };

    const api = {
        get current() { return current; },
        get usingHls() { return !!hls; },
        get pending() { return pending; },
        get nativeHls() { return nativeVerdict; },
        setRoute(fn) { route = fn || null; },
    };
    audio.__kaonaStream = api;
    return api;
}
