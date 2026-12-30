// The artists he follows (Lucas, 17 Nov.: « lorsque je clique sur un artiste, j'aimerais pouvoir avoir la
// possibilité de le follow et activer des notifications pour recevoir des notifications lorsqu'il sort un
// nouveau morceau ou album »). Kaona's own, not Spotify's (following there needs another permission).
//
// Kept in a synced setting (`artists:followed`, settings-sync.js): [{ k: folded name, n: name, b: 1 when the
// bell is on, at }], the newest first, 300 at most. Followed artists are searched first for « Nouveautés »
// (releases-view.js); a release of one whose bell is on, newer than the last one told, is told once on this
// device (the system's notification when allowed, else a message in the app).

import { PLAYER_NAME } from '../config/brand.js';

const KEY = 'artists:followed';
const TOLD = 'artists:toldAt'; // this device's: the date of the newest release told
const MAX = 300;
let list = [];
let dbRef = null;
let loaded = null;
const listeners = new Set();

export const foldArtist = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function loadFollowed(db, { reload = false } = {}) {
    dbRef = db || dbRef;
    if (!dbRef) return Promise.resolve();
    if (loaded && !reload) return loaded;
    loaded = Promise.resolve(dbRef.settings.get(KEY, null)).then((v) => {
        list = Array.isArray(v) ? v.filter((x) => x && typeof x.k === 'string') : [];
        for (const fn of listeners) { try { fn(); } catch { /* gone */ } }
    }).catch(() => {});
    return loaded;
}
export function onFollowed(fn) { listeners.add(fn); return () => listeners.delete(fn); }

const find = (name) => list.find((x) => x.k === foldArtist(name)) || null;
export const isFollowed = (name) => !!find(name);
export const bellOn = (name) => { const x = find(name); return !!(x && x.b); };
/** The names he follows, the newest first. */
export const followedNames = () => list.map((x) => x.n);

async function save() {
    // The account takes 16 KB a key (kaona-api settings.js): the oldest go first.
    while (list.length > 1 && JSON.stringify(list).length > 15000) list.pop();
    if (dbRef) await dbRef.settings.set(KEY, list);
    for (const fn of listeners) { try { fn(); } catch { /* gone */ } }
}

/** Follows (bell on, as he asked for both) or unfollows; resolves with whether he follows now. */
export async function toggleFollow(name, on = !isFollowed(name)) {
    const k = foldArtist(name);
    if (!k) return false;
    list = [...(on ? [{ k, n: String(name), b: 1, at: Date.now() }] : []), ...list.filter((x) => x.k !== k)].slice(0, MAX);
    await save();
    return on;
}

/** The bell of an artist he follows; resolves with whether it is on now. */
export async function toggleBell(name, on = !bellOn(name)) {
    const x = find(name);
    if (!x) return false;
    list = list.map((y) => (y === x ? { ...y, b: on ? 1 : 0 } : y));
    await save();
    return on;
}

/**
 * The releases (releases-view.js newReleases: songs with `artist` and `createdAt`) of the artists whose bell
 * is on, newer than the last told here: told once each. `tell(text)` is the app's message (a toast).
 */
export async function tellReleases(releases, { db = dbRef, tell = () => {}, title = (r) => `${r.artist} · ${r.title}`, heading = PLAYER_NAME, notify = notifier } = {}) {
    const bells = new Set(list.filter((x) => x.b).map((x) => x.k));
    if (!bells.size || !db) return [];
    const toldAt = Number(await Promise.resolve(db.settings.get(TOLD, 0)).catch(() => 0)) || 0;
    const fresh = (releases || []).filter((r) => r && Number(r.createdAt) > toldAt && String(r.artist || '').split(/,|&| feat\.? | ft\.? /i).some((a) => bells.has(foldArtist(a))));
    if (!fresh.length) return [];
    // The first time: nothing old told, only the date kept.
    if (toldAt) {
        const lines = fresh.slice(0, 3).map(title);
        const text = lines.join('\n') + (fresh.length > 3 ? `\n+${fresh.length - 3}` : '');
        // The system's own through the app (platform.notify, desktop), else the web's, else a toast.
        let shown = false;
        if (typeof notify === 'function') shown = (await Promise.resolve(notify({ title: heading, body: text })).catch(() => false)) === true;
        try {
            if (!shown && typeof Notification === 'function' && Notification.permission === 'granted') { new Notification(heading, { body: text, silent: true }); shown = true; }
        } catch { /* not here */ }
        if (!shown) tell(lines[0] + (fresh.length > 1 ? ` (+${fresh.length - 1})` : ''));
    }
    await Promise.resolve(db.settings.set(TOLD, Math.max(...fresh.map((r) => Number(r.createdAt) || 0), toldAt))).catch(() => {});
    return toldAt ? fresh : [];
}

/** Asks the system's permission for notifications, once, when he turns a bell on. */
export function askNotifications() {
    // The app's own notifications (platform.notify) ask nothing more here.
    if (notifier) return;
    try { if (typeof Notification === 'function' && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); } catch { /* not here */ }
}

/**
 * The system's notification of the platform (platform.notify: ({ title, body }) → true when shown), set once
 * at start (main.js); null where there is none.
 */
let notifier = null;
export function setNotifier(fn) { notifier = typeof fn === 'function' ? fn : null; }

/** For the tests. */
export function resetFollowed(items = []) { list = items.slice(); loaded = Promise.resolve(); }
