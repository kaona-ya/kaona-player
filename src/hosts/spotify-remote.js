// The iPhone's Spotify app driven by the App Remote of Spotify's iOS SDK
// (SpotifyBridge.swift), not by the Web API: a local link between the two apps,
// outside the Web API and its quota, and without its round trip to Spotify's
// servers: the state comes pushed when it changes, not looked for every 3 s.
// src/app/spotify-app.js uses it while it is connected and falls back on the
// Web API otherwise; the long list of songs sent at once stays a Web API call
// (the App Remote plays one URI and queues one song at a time).
//
// The page → the app, by platform.updateWidget (WidgetBridge.swift):
//   { type: "spotify-remote", id, op: "connect", clientId, token }
//   { type: "spotify-remote", id, op: "disconnect" }
//   { type: "spotify-remote", id, op: "resume" | "pause" | "next" | "prev" }
//   { type: "spotify-remote", id, op: "seek", ms } | { op: "shuffle", value } | { op: "repeat", mode: "off"|"track"|"context" }
//   { type: "spotify-remote", id, op: "play", uri } | { op: "enqueue", uri } | { op: "state" }
// The app → the page, window.__kaonaSpotify(m):
//   { id, ok: true, state? } | { id, ok: false, error }   the answer to a request
//   { event: "state", state }                             Spotify's player, pushed when it changes
//   { event: "link", connected, error? }                  the link made or lost
//   { event: "wake", installed }                          the answer to a wake: is the Spotify app on the phone
// A state: { uri, name, artist, album, durationMs, positionMs, paused, shuffle,
//   repeat: "off"|"track"|"context", contextUri, contextTitle, saved, at, otherAudio },
//   `at` the time the app read it (ms, the Date.now() clock), `otherAudio` whether another app
//   than Kaona sounds on the phone then.
//
// On by default where Spotify plays in its app (the account it is open to,
// spotify-allowed.js); 'off' in localStorage kaona:spotify-remote turns it
// off: the Web API alone, as before.

export const REMOTE_KEY = 'kaona:spotify-remote';

export function spotifyRemoteWanted() {
    try { return localStorage.getItem(REMOTE_KEY) !== 'off'; } catch { return true; }
}

// How long an answer may take: connecting (Spotify asked to accept the link) is the longest.
const TIMEOUT_MS = { connect: 8000, default: 4000 };

export function createSpotifyRemote({ send, win = typeof window !== 'undefined' ? window : globalThis } = {}) {
    let seq = 0;
    let connected = false;
    const pending = new Map(); // id → { resolve, reject, timer }
    const stateWatchers = new Set();
    const linkWatchers = new Set();
    const wakeWatchers = new Set();

    win.__kaonaSpotify = (m) => {
        if (!m || typeof m !== 'object') return;
        if (m.id && pending.has(m.id)) {
            const p = pending.get(m.id);
            pending.delete(m.id);
            clearTimeout(p.timer);
            if (m.ok) p.resolve(m.state || true);
            else p.reject(Object.assign(new Error(m.error || 'App Remote'), { remote: true }));
            return;
        }
        if (m.event === 'state' && m.state) { for (const w of stateWatchers) { try { w(m.state); } catch { /* a watcher's own */ } } return; }
        if (m.event === 'wake') { for (const w of wakeWatchers) { try { w(m.installed !== false); } catch { /* a watcher's own */ } } return; }
        if (m.event === 'link') {
            connected = !!m.connected;
            // Lost: what was asked will not be answered.
            if (!connected) for (const [id, p] of pending) { clearTimeout(p.timer); pending.delete(id); p.reject(Object.assign(new Error(m.error || 'disconnected'), { remote: true })); }
            for (const w of linkWatchers) { try { w(connected, m.error || ''); } catch { /* a watcher's own */ } }
        }
    };

    function request(op, args = {}) {
        const id = `sr${++seq}`;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                pending.delete(id);
                reject(Object.assign(new Error('App Remote: ' + op + ' sans réponse'), { remote: true, timeout: true }));
            }, TIMEOUT_MS[op] || TIMEOUT_MS.default);
            pending.set(id, { resolve, reject, timer });
            Promise.resolve(send({ type: 'spotify-remote', id, op, ...args })).catch((e) => {
                if (!pending.has(id)) return;
                pending.delete(id);
                clearTimeout(timer);
                reject(Object.assign(new Error(String((e && e.message) || e)), { remote: true }));
            });
        });
    }

    return {
        get connected() { return connected; },
        // Resolves once linked; Spotify must run (and play: iOS suspends it otherwise).
        async connect({ clientId, token }) {
            await request('connect', { clientId, token });
            connected = true;
            return true;
        },
        disconnect() { connected = false; return request('disconnect').catch(() => {}); },
        call(op, args = {}) { return request(op, args); },
        onState(fn) { stateWatchers.add(fn); return () => stateWatchers.delete(fn); },
        onWake(fn) { wakeWatchers.add(fn); return () => wakeWatchers.delete(fn); },
        onLink(fn) { linkWatchers.add(fn); return () => linkWatchers.delete(fn); },
    };
}
