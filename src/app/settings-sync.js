// The settings that follow the Kaolu Account (kaona-api /v1/me/settings). Only the
// keys listed here travel; the device keeps its id, its session, its update
// settings and its caches. Discord's application and the personal YouTube key
// travel too, set once for the account: the
// key is the one secret kaona-api keeps (settings.js, KEPT_SECRETS); no other
// key, token nor session ever does (check-spotify.mjs).
//
// A key added here must pass kaona-api's rules (src/settings.js: a name of
// letters, digits and « : _ . - », none of the words key, token, secret,
// password, session, salt, cookie; a value under 16 KB; 100 keys an account),
// checked in scripts/check-settings-shared.mjs. Never a secret, never what
// belongs to one device (an id of this device's rows, a size of its screen,
// its storage, its output).
//
// It wraps db.settings.set: a shared key changed on this device gets the time
// of the change (kept under 'settings:sync') and goes up a moment later. A
// sync takes what the account has newer, key by key, and sends what this
// device has newer. `onApplied(keys)` tells the app which values came from
// another device, so it can apply them now (the volume bus, the fallback).
// A key of MERGES is not taken whole: both sides changed, the two values are
// merged (feedback.js: each choice carries its time) and the result goes up.

import { mergeFeedback } from './feedback.js';
import { mergeMirrors } from './spotify-mirror.js';
import { mergeFit } from './timed-map.js';

export const SHARED_SETTINGS = [
    'audio:normalize', 'audio:album-gain', 'audio:fade', 'player:lang', 'ui:lang',
    'lyrics:online', 'covers:online', 'credits:online', 'scrobbleToServer',
    'fallback:sources', 'youtube:enabled',
    'discover:lb', 'discover:onlyNew',
    'accent:cover',
    'playlist:descriptions',
    'albums:sort', 'artists:sort', 'tracks:sort',
    // The library's playlists (library-playlists.js): pinned on top, their order.
    'library:pinned', 'library:sort', 'library:kaonaOrder', 'library:playlistOrder', 'search:hiddenArtists', 'albums:liked', 'albums:favFirst', 'artists:followed', 'profile:bio', 'profile:favFilms', 'profile:favAlbums', 'profile:privacy', 'history:hidden', 'home:hidden', 'home:artistMixes', 'library:hidden',
    // The order of each source's playlists in the sidebar (library.js setServerPlaylistOrder).
    'library:serverOrder',
    // The side bar's folders: their order and the names he gave them (app.js, 21 Nov.).
    'library:folderOrder', 'library:folderNames', 'albums:edits', 'albums:hidden',
    // The playlists placed in « Radios » (radio-shelf.js).
    'radios:playlists',
    // The folders he made inside the side bar's folders (side-folders.js).
    'library:subfolders',
    // Home's « récents » grid, the same on every device (recent-contexts.js).
    'home:recent',
    // « Pas pour moi » (known.js): left out of radios and discoveries everywhere.
    'discover:nope',
    // The look (themes.js), the crossfade, the smart playlists, the library's
    // view and the last searches: signed in on a new device, all there.
    'theme:mode', 'theme:accent', 'theme:livingCover', 'theme:livingOpacity', 'theme:lookOff',
    'audio:crossfade', 'autoplay:on', 'library:view', 'library:order', 'search:recent',
    // « Plus comme ça » / « moins comme ça » (feedback.js): voted once, everywhere.
    'radio:feedback',
    // « Radio fraîche » (living-radio.js): which radios renew each week, from what, the week last renewed.
    'radios:living',
    // Plain choices that had stayed on the device (installed again and signed
    // in, every setting comes back): the crossfade's
    // « jamais dans un album », the cards' tint, lossless or lossy for a song's
    // twin, the order of Home's lists.
    'audio:crossfade-smart', 'theme:cardTint', 'fallback:format',
    'home:sort:playlists', 'home:sort:albums', 'home:sort:artists',
    // Set once for the account: Discord's Rich Presence (its application, discord.js)
    // and the optional personal YouTube Data key of the official fallback (library.js).
    'discord:on', 'discord:clientId', 'youtube:key',
    // The user's Spotify playlists copied into Kaona (spotify-mirror.js): what came in already, per playlist.
    'spotify:mirrors',
    // The album journal's card at an album's end, on or off (album-journal-view.js).
    'journal:prompt',
    // Concerts (concerts.js): the user's city and how far they would go, set once for every device.
    'concerts:place', 'concerts:radius',
    // What lived in localStorage or under this device's song ids, copied here
    // by account-prefs.js (the list and the rules are there): the « En cours »
    // screen's background, the lyrics' romanisation, then five maps merged
    // entry by entry: the equalizer's own presets, the artists' photos chosen
    // by hand, the lyrics' offsets, the fallback's own choices, the radios kept.
    'np:backdrop', 'lyrics:romanize',
    'eq:presets', 'artists:photo', 'lyrics:offsets', 'fallback:choices', 'radios:list',
    // « Chaînes YouTube » (yt-channels.js): the channels ticked, those he added, each channel's mark (its newest upload
    // handled, so another device does not add it again) and when the last refresh began (one device every 12 h).
    // In place of 0.2.54-14's `ytchannels:*` (made for the wrong channels: begun again, not one key more).
    // And the mark of 0.2.54-15's playlists put on top of Kaona's folder once (yt-channels.js liftOnce).
    'ytch2:on', 'ytch2:custom', 'ytch2:marks', 'ytch2:run', 'ytch2:top',
];
const mergeMap = mergeFit(15000);
export const MERGES = {
    'radio:feedback': mergeFeedback, 'spotify:mirrors': mergeMirrors,
    'eq:presets': mergeMap, 'artists:photo': mergeMap, 'lyrics:offsets': mergeMap, 'fallback:choices': mergeMap, 'radios:list': mergeMap,
    'radios:playlists': mergeMap, 'library:subfolders': mergeMap,
};
const STAMPS_KEY = 'settings:sync';
// kaona-api reads 64 KB a request (its MAX_BODY) and a value may weigh 16 KB:
// what goes up is cut in requests well under that, in bytes.
const BODY_BYTES = 40 * 1024;
const bytesOf = (v) => new TextEncoder().encode(JSON.stringify(v)).length;
export function inBatches(send, max = BODY_BYTES) {
    const out = [];
    let cur = null;
    let size = 0;
    for (const [k, e] of Object.entries(send)) {
        const n = bytesOf(k) + bytesOf(e) + 2;
        if (!cur || size + n > max) { cur = {}; size = 16; out.push(cur); }
        cur[k] = e;
        size += n;
    }
    return out;
}

export function createSettingsSync({ db, kaona, keys = SHARED_SETTINGS, merges = MERGES, onApplied = () => {}, now = () => Date.now() } = {}) {
    const shared = new Set(keys);
    const rawSet = db.settings.set.bind(db.settings);
    let stamps = null;
    let timer = null;
    let running = null;
    let again = false;
    const refused = new Set(); // keys the account refused this session (too long): kept out of the sends

    async function loadStamps() {
        if (stamps) return stamps;
        stamps = await db.settings.get(STAMPS_KEY, null);
        if (!stamps) {
            // First run: what this device already set counts as old, so the
            // account wins where it has a value and learns the others.
            stamps = {};
            // (a fallback object: the stores turn an undefined fallback into null)
            const unset = {};
            for (const k of keys) if ((await db.settings.get(k, unset)) !== unset) stamps[k] = 1;
            await rawSet(STAMPS_KEY, stamps);
        } else {
            // A key shared since this device began syncing: its own value, if
            // it has one, counts as old too (and goes up), as on a first run.
            const unset = {};
            let added = false;
            for (const k of keys) if (!(k in stamps) && (await db.settings.get(k, unset)) !== unset) { stamps[k] = 1; added = true; }
            if (added) await rawSet(STAMPS_KEY, stamps);
        }
        return stamps;
    }

    const usable = () => kaona.isSignedIn() && typeof kaona.getSettings === 'function';

    function schedule(ms = 1500) {
        if (!usable()) return;
        clearTimeout(timer);
        timer = setTimeout(() => sync().catch((e) => console.warn('[réglages]', e.message || e)), ms);
        if (timer && timer.unref) timer.unref();
    }

    db.settings.set = async (key, value) => {
        await rawSet(key, value);
        if (!shared.has(key)) return;
        (await loadStamps())[key] = now();
        await rawSet(STAMPS_KEY, stamps);
        schedule();
    };

    async function syncOnce() {
        if (!usable()) return { taken: [], sent: [] };
        await loadStamps();
        const remote = ((await kaona.getSettings()) || {}).values || {};
        // The avatar chosen on Kaolu Suite (the Kaolu Suite site writes profile:avatar to the account): the
        // profile button of Kaolu Player's bar wears it, in both modes (desk-layout.js, frame-boot.js).
        try { keepProfileAvatar(remote['profile:avatar']); } catch { /* no storage */ }
        const taken = [];
        const send = {};
        for (const k of keys) {
            const r = remote[k];
            const l = stamps[k];
            if (r && l && r.at !== l && merges[k]) {
                // Both sides have one: merged, kept here and sent if the account lacks some of it.
                const mine = await db.settings.get(k, null);
                const v = merges[k](mine, r.v);
                const at = Math.max(r.at, l, now());
                if (JSON.stringify(v) !== JSON.stringify(mine)) { await rawSet(k, v); taken.push(k); }
                if (JSON.stringify(v) !== JSON.stringify(r.v) && !refused.has(k)) send[k] = { v, at };
                stamps[k] = send[k] ? at : r.at;
            } else if (r && (!l || r.at > l)) {
                await rawSet(k, r.v);
                stamps[k] = r.at;
                taken.push(k);
            } else if (l && (!r || l > r.at) && !refused.has(k)) {
                // A value from before the sync (stamp 1) goes up as 2: the next
                // device in the same case takes it instead of keeping its own.
                const at = l === 1 ? 2 : l;
                send[k] = { v: await db.settings.get(k, null), at };
                stamps[k] = at;
            }
        }
        for (const part of inBatches(send)) {
            try { await kaona.putSettings({ values: part }); } catch (e) {
                // « valeur trop longue : home:recent »: that key stays here, the others go.
                const m = /trop longue : ([a-zA-Z0-9:_.-]+)/.exec(String(e && e.message || ''));
                if (!m || !part[m[1]]) throw e;
                refused.add(m[1]);
                delete stamps[m[1]];
                delete part[m[1]];
                delete send[m[1]];
                console.warn('[réglages]', m[1], 'refusé par le compte (trop long) : gardé sur cet appareil');
                if (Object.keys(part).length) await kaona.putSettings({ values: part });
            }
        }
        await rawSet(STAMPS_KEY, stamps);
        if (taken.length) onApplied(taken);
        return { taken, sent: Object.keys(send) };
    }

    function sync() {
        if (running) { again = true; return running; }
        running = (async () => {
            const total = { taken: [], sent: [] };
            try {
                do {
                    again = false;
                    const r = await syncOnce();
                    total.taken.push(...r.taken);
                    total.sent.push(...r.sent);
                } while (again);
            } finally { running = null; }
            return total;
        })();
        return running;
    }

    /// A value this device had before its key was shared (account-prefs.js
    /// copies it from localStorage): old, as on a first run. The account wins
    /// where it has one (a key of MERGES: both are merged), and learns it otherwise.
    async function adopt(key, value) {
        await rawSet(key, value);
        if (!shared.has(key)) return;
        const s = await loadStamps();
        if (!s[key]) { s[key] = 1; await rawSet(STAMPS_KEY, s); }
    }

    return { sync, schedule, adopt, keys };
}

// The avatar of the Kaolu Account, as Kaolu Suite keeps it in the account (profile:avatar: { v: its address }),
// kept for the bar's profile button (desk-layout.js; frame-boot.js gives it to Kaona Video's): an https
// address only. An event tells this page; the other frame hears the storage change.
export const PROFILE_AVATAR_KEY = 'kaona:profileAvatar';
function keepProfileAvatar(entry) {
    const v = entry && typeof entry === 'object' ? entry.v : entry;
    const url = typeof v === 'string' && /^https:\/\//.test(v) ? v : '';
    if (typeof localStorage === 'undefined') return;
    if ((localStorage.getItem(PROFILE_AVATAR_KEY) || '') === url) return;
    if (url) localStorage.setItem(PROFILE_AVATAR_KEY, url);
    else localStorage.removeItem(PROFILE_AVATAR_KEY);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof Event === 'function') window.dispatchEvent(new Event('kaona:avatar'));
}
