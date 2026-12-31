// Kaona's journal on the device: the lines of its log (kaona.log, ios-bridge.js),
// the page's warnings and errors, and what was thrown, the last ones kept in
// memory. Réglages › À propos › « Copier le journal » gives them as text, to
// paste where Lucas asks for help: no cable, no debugging needed.
//
// Nothing leaves the device by itself; an address is kept by its host and
// path, and secrets are blotted out (tokens, api keys, passwords).

import { PLAYER_NAME } from '../config/brand.js';

const MAX = 500;
const lines = [];
let installed = false;

// Kept on the device across a restart (iOS may end the app in the
// background): the last start's lines come first, under a mark.
const KEY = 'kaona:journal';
const store = () => { try { return globalThis.localStorage || null; } catch { return null; } };
let saveTimer = 0;
function save() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    const ls = store();
    if (ls) { try { ls.setItem(KEY, JSON.stringify(lines)); } catch { /* full, private */ } }
}
const saveSoon = () => { if (!saveTimer) saveTimer = setTimeout(save, 2000); };
(() => {
    const ls = store();
    if (!ls) return;
    try {
        const before = JSON.parse(ls.getItem(KEY) || '[]');
        if (Array.isArray(before) && before.length) lines.push(...before.slice(-(MAX - 100)).map(String), `— démarrage du ${new Date().toLocaleString('fr-FR')} —`);
    } catch { /* unreadable: started afresh */ }
})();

/** The lines kept so far, forgotten here and on the device: they were another account's (account-switch.js). */
export function forgetJournal() {
    lines.length = 0;
    clearTimeout(saveTimer);
    saveTimer = 0;
    try { const ls = store(); if (ls) ls.removeItem(KEY); } catch { /* private */ }
}

// A token in an address or a header: never in the journal. Query parameters (Subsonic's t and s, Jellyfin's
// api_key, Plex's X-Plex-Token…), Jellyfin's `Token="…"` header, a JSON `"token": "…"`, a header line
// `X-Emby-Token: …`, an address's `user:password@`.
const SECRET = /([?&](?:api_key|apikey|token|access_token|password|p|t|s|key|x-emby-token|x-mediabrowser-token|x-plex-token)=)[^&\s"']+/gi;
const BEARER = /\b(OAuth|Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/g;
const QUOTED = /\b((?:Token|ApiKey|api_key|access_token)\s*=\s*")[^"]*"/gi;
const JSON_SECRET = /("(?:token|access_token|accessToken|refresh_token|refreshToken|password|api_key|apiKey|salt)"\s*:\s*")[^"]*"/gi;
const HEADER = /(?<![?&])\b((?:X-Emby-Token|X-MediaBrowser-Token|X-Plex-Token)\s*[:=]\s*)[^\s,;"'&]+/gi;
const USERINFO = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s@]+@/gi;
export const scrub = (text) => String(text)
    .replace(SECRET, '$1•••').replace(BEARER, '$1 •••').replace(QUOTED, '$1•••"').replace(JSON_SECRET, '$1•••"')
    .replace(HEADER, '$1•••').replace(USERINFO, '$1•••@');

/** Each address cut to its scheme, host and path (no query, no fragment, no `user:password@`): as every log shows them. */
export const shortAddresses = (text) => String(text).replace(/:\/\/(?:[^\s"<>/?#\\]*@)?([^\s"<>?#]*)(?:[?#][^\s"<>]*)?/g, '://$1');

/** A line as the logs keep it: its addresses cut, and no key given outside an address. */
export const cut = (text) => scrub(shortAddresses(text));

// The last start's lines (above) may come from an earlier version: cut too, and kept that way.
{
    let changed = false;
    lines.forEach((line, i) => { const c = cut(line); if (c !== line) { lines[i] = c; changed = true; } });
    if (changed) save();
}

const stamp = () => {
    const d = new Date();
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

const say = (x) => {
    if (x instanceof Error) return `${x.name}: ${x.message}`;
    if (typeof x === 'object' && x !== null) { try { return JSON.stringify(x).slice(0, 300); } catch { return String(x); } }
    return String(x);
};

/** One line, with its time; the oldest go past MAX. */
export function note(level, ...parts) {
    lines.push(`${stamp()} ${level} ${cut(parts.map(say).join(' ')).slice(0, 600)}`);
    if (lines.length > MAX) lines.splice(0, lines.length - MAX);
    saveSoon();
}

/** The page's warnings and errors, and what nobody caught, go in too (once). */
export function installJournal(target = globalThis) {
    if (installed) return;
    installed = true;
    const c = target.console;
    if (c) {
        for (const [method, level] of [['warn', 'avert.'], ['error', 'erreur']]) {
            const orig = c[method] && c[method].bind(c);
            if (!orig) continue;
            c[method] = (...args) => { try { note(level, ...args); } catch { /* never in the way */ } orig(...args); };
        }
    }
    if (typeof target.addEventListener === 'function') {
        target.addEventListener('error', (e) => note('erreur', e.message || 'erreur', e.filename ? `(${String(e.filename).split('/').pop()}:${e.lineno})` : ''));
        target.addEventListener('unhandledrejection', (e) => note('erreur', 'promesse rejetée :', e.reason));
        // Saved at once when the app goes to the background (it may not come back).
        target.addEventListener('pagehide', save);
        if (target.document && typeof target.document.addEventListener === 'function') target.document.addEventListener('visibilitychange', () => { if (target.document.visibilityState === 'hidden') save(); });
    }
}

/** The journal as text, with what it ran on first. */
export function journalText(header = {}) {
    const head = Object.entries(header).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k} : ${v}`);
    return [`Journal de ${PLAYER_NAME}`, ...head, `copié le ${new Date().toLocaleString('fr-FR')}`, '', ...lines].join('\n');
}

export const journalLines = () => lines.slice();
