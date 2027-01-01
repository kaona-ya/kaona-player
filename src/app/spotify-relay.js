// Spotify's player (the Web Playback SDK) for the Windows app, run in a page
// of its own (public/sp-relay.js), framed from another address: the SDK's
// script cannot reach what the app can (its database, its files). This is a
// stand-in for Spotify.Player with what spotify-engine.js uses of it:
// addListener, connect, setVolume, activateElement, and nextTrack, seek, pause and
// resume when the page knows them (`can`). The songs themselves are started through the Web
// API on its device, as for the SDK in the web version.

import { t } from './i18n.js';
import { services } from '../config/services.js';

// The relay page published with the web version (VITE_SPOTIFY_RELAY, or a copy served from the machine itself,
// e.g. public/ on loopback port 1430). It must not be the app's own address, or it would reach what the app can.
// '' when none is set up.
export const spotifyRelayUrl = () => services().spotifyRelay;

export function createRelayPlayer({ name, volume = 0.8, getToken, url = spotifyRelayUrl() }) {
    if (!url) throw new Error('relay not set up');
    const origin = new URL(url).origin;
    const listeners = new Map();
    let frame = null;
    let loaded = null;
    let connected = null;
    let abilities = [];         // what the page says it does besides
    let asks = 0;
    const asked = new Map();    // id → { resolve, reject } of a request under way
    const post = (msg) => { if (frame && frame.contentWindow) frame.contentWindow.postMessage({ kaona: 'sp', ...msg }, origin); };
    const emit = (ev, data) => { for (const fn of listeners.get(ev) || []) { try { fn(data || {}); } catch (e) { console.warn('[spotify relay]', e); } } };

    function onMessage(e) {
        if (e.origin !== origin || !frame || e.source !== frame.contentWindow) return;
        const m = e.data;
        if (!m || m.kaona !== 'sp') return;
        if (m.type === 'loaded' && loaded) { abilities = Array.isArray(m.can) ? m.can : []; loaded.resolve(); }
        else if (m.type === 'did') { const a = asked.get(m.id); asked.delete(m.id); if (a) { if (m.ok) a.resolve(); else a.reject(new Error('relay')); } }
        else if (m.type === 'need-token') Promise.resolve(getToken()).then((token) => post({ type: 'token', token }), () => post({ type: 'token', token: '' }));
        else if (m.type === 'event') emit(m.name, m.data);
        else if (m.type === 'connected' && connected) connected.resolve(!!m.ok);
    }

    /// A request the page answers; refused when it does not, in a second and a half.
    const ask = (type, more = {}) => new Promise((resolve, reject) => {
        const id = ++asks;
        asked.set(id, { resolve, reject });
        setTimeout(() => { if (asked.delete(id)) reject(new Error('relay')); }, 1500);
        post({ type, id, ...more });
    });

    return {
        addListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); return true; },
        async connect() {
            if (connected) return connected.promise;
            window.addEventListener('message', onMessage);
            let resolveLoaded;
            loaded = { promise: new Promise((r) => { resolveLoaded = r; }), resolve: () => resolveLoaded() };
            let resolveConnected;
            connected = { promise: new Promise((r) => { resolveConnected = r; }), resolve: (ok) => resolveConnected(ok) };
            frame = document.createElement('iframe');
            frame.src = url;
            frame.title = t('spotifyRelay.title');
            // Protected sound (Widevine) and starting without a touch.
            frame.allow = 'encrypted-media; autoplay';
            frame.setAttribute('aria-hidden', 'true');
            frame.tabIndex = -1;
            // Off screen, not hidden: a hidden frame may be put to sleep.
            frame.style.cssText = 'position:fixed;left:-10px;top:-10px;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
            document.body.append(frame);
            const timeout = new Promise((r) => setTimeout(() => r('timeout'), 15000));
            if (await Promise.race([loaded.promise, timeout]) === 'timeout') { this.disconnect(); throw new Error(t('spotifyRelay.timeout')); }
            post({ type: 'init', name, volume });
            const ok = await Promise.race([connected.promise, new Promise((r) => setTimeout(() => r(false), 20000))]);
            if (!ok) this.disconnect();
            return ok;
        },
        setVolume(v) { post({ type: 'volume', value: v }); return Promise.resolve(); },
        can: (what) => abilities.includes(what),
        nextTrack: () => ask('next'),
        seek: (ms) => ask('seek', { value: ms }),
        pause: () => ask('pause'),
        resume: () => ask('resume'),
        activateElement() { post({ type: 'wake' }); },
        disconnect() { window.removeEventListener('message', onMessage); if (frame) frame.remove(); frame = null; connected = null; loaded = null; },
    };
}
