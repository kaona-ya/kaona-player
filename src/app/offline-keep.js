// Kept on the device: the playlists downloaded with ⤓ (views.js) and, when
// chosen, the favourites ('liked' in the same list, offline:playlists). Their
// new songs come down by themselves: 20 s after start, every half hour, when
// the Wi-Fi comes back, a minute after a heart. On Wi-Fi only unless the user
// says otherwise (offline:wifiOnly; library.quality says mobile data).
// Songs no longer liked or no longer in a playlist stay until removed.
//
// The phones also hand what is missing to the system (platform
// .backgroundDownloads: KaonaDownloads.kt, KaonaAudio.swift) when they cannot
// take it now (mobile data) or when Kaona leaves the screen: it comes down
// later, app closed, on Wi-Fi; at the next start the page records those files.
//
// Smart downloads, in the same list: 'top' (the most played titles, `smart
// .top()`) and 'mix' (today's mix, `smart.mix()`). They come after the user's
// own lists and stop at the room given to them (offline:capGb, 5 Go by
// default, all downloads counted); what only they brought and left them
// (yesterday's mix) goes again, unless a list of the user's has it.

import { t } from './i18n.js';

export const OFFLINE_PLAYLISTS = 'offline:playlists';
export const OFFLINE_LIKED = 'liked';
export const OFFLINE_TOP = 'top';
export const OFFLINE_MIX = 'mix';
export const OFFLINE_WIFI_ONLY = 'offline:wifiOnly';
export const OFFLINE_CAP = 'offline:capGb';
const OFFLINE_SMART_IDS = 'offline:smartIds';
const SMART = [OFFLINE_TOP, OFFLINE_MIX];

// The browser's timers, called bare (a call through an object is an
// "Illegal invocation" in a page); the tests give their own.
const BROWSER_TIMERS = {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (fn, ms) => setInterval(fn, ms),
};

export function createOfflineKeeper({ library, db, toast = () => {}, offlineIds, timers = BROWSER_TIMERS, background = null, smart = {} }) {
    let running = null;
    let waitingWifi = false;
    let likeTimer = null;
    let started = false;

    const kept = async () => (await db.settings.get(OFFLINE_PLAYLISTS, [])) || [];
    const wifiOnly = async () => (await db.settings.get(OFFLINE_WIFI_ONLY, true)) !== false;
    const capGb = async () => { const g = Number(await db.settings.get(OFFLINE_CAP, 5)); return Number.isFinite(g) && g >= 0 ? g : 5; };
    // The user's lists first, the smart ones last (they stop at the room left).
    const ordered = (list) => [...list.filter((x) => !SMART.includes(x)), ...SMART.filter((x) => list.includes(x))];
    const onMobileData = () => !!(library.quality && library.quality.metered);

    async function setKept(id, on) {
        if (!id) return;
        const list = await kept();
        const next = on ? [...new Set([...list, id])] : list.filter((x) => x !== id);
        await db.settings.set(OFFLINE_PLAYLISTS, next);
    }

    // What the kept lists miss on this device.
    async function missing() {
        const out = [];
        for (const id of await kept()) {
            // The smart lists keep to their room: the page brings them itself.
            if (SMART.includes(id)) continue;
            let tracks = [];
            try { tracks = await tracksOf(id); } catch { continue; }
            const ids = offlineIds(library, tracks.filter((t) => t && !t.unavailable && t.access !== 'blocked').map((t) => t.id));
            for (const x of ids) if (!library.isOffline(x) && !out.includes(x)) out.push(x);
        }
        return out;
    }

    // To the phone, for later (Android): what is missing, with the Wi-Fi rule.
    async function handOver() {
        if (!background || !library.canDownload || typeof library.planDownloads !== 'function') return 0;
        const ids = await missing();
        if (!ids.length) return 0;
        const plan = await library.planDownloads(ids);
        if (plan.length) background.schedule(plan, { wifiOnly: await wifiOnly() });
        return plan.length;
    }

    // What the phone downloaded while Kaona was closed.
    async function collect() {
        if (!background || typeof library.adoptDownloads !== 'function') return 0;
        const files = await background.collect();
        if (!files.length) return 0;
        const n = await library.adoptDownloads(files);
        background.ack(files.map((f) => f.trackId));
        if (n) toast(t('offlineKeep.whileAway', { n }), 3500);
        return n;
    }

    async function tracksOf(id) {
        if (id === OFFLINE_LIKED) return library.likedTracks();
        if (SMART.includes(id)) {
            const fn = smart[id];
            const ids = typeof fn === 'function' ? (await fn()) || [] : [];
            return ids.map((x) => library.getTrackSync(x)).filter(Boolean);
        }
        return id.startsWith('splaylist:') ? library.serverPlaylistTracks(id) : library.playlistTracks(id);
    }

    // What is missing of the kept lists comes down; says how many.
    async function sync({ force = false } = {}) {
        if (running) return running;
        if (!library.canDownload) return { done: 0, skipped: 'device' };
        if (!force && onMobileData() && await wifiOnly()) {
            waitingWifi = true;
            handOver().catch(() => {});
            return { done: 0, skipped: 'mobile' };
        }
        waitingWifi = false;
        running = (async () => {
            let done = 0;
            let failed = 0;
            let capped = false;
            const mine = new Set();        // in the user's own lists
            const wanted = new Set();      // in the smart ones today
            const smartIds = new Set((await db.settings.get(OFFLINE_SMART_IDS, [])) || []);
            const lists = ordered(await kept());
            let complete = true;
            for (const id of lists) {
                let tracks = [];
                try { tracks = await tracksOf(id); } catch { complete = false; continue; }
                const ids = offlineIds(library, tracks.filter((t) => t && !t.unavailable && t.access !== 'blocked').map((t) => t.id));
                const isSmart = SMART.includes(id);
                for (const x of ids) (isSmart ? wanted : mine).add(x);
                const missing = ids.filter((x) => !library.isOffline(x));
                if (!missing.length) continue;
                if (!isSmart) {
                    const r = await library.downloadTracks(missing).catch(() => ({ done: 0, failed: missing.length }));
                    done += r.done || 0;
                    failed += r.failed || 0;
                    continue;
                }
                // Ten at a time, while there is room.
                const room = (await capGb()) * 1e9;
                for (let i = 0; i < missing.length; i += 10) {
                    const used = ((await library.offlineUsage().catch(() => null)) || {}).bytes || 0;
                    if (used >= room) { capped = true; break; }
                    const part = missing.slice(i, i + 10);
                    const r = await library.downloadTracks(part).catch(() => ({ done: 0, failed: part.length }));
                    for (const x of part) if (library.isOffline(x)) smartIds.add(x);
                    done += r.done || 0;
                    failed += r.failed || 0;
                }
            }
            // What only the smart lists brought, and that left them.
            const stale = complete ? [...smartIds].filter((x) => !wanted.has(x) && !mine.has(x)) : [];
            if (stale.length) await library.removeOffline(stale).catch(() => 0);
            await db.settings.set(OFFLINE_SMART_IDS, [...smartIds].filter((x) => !stale.includes(x) && !mine.has(x)));
            if (done) toast(t('offlineKeep.newDownloaded', { n: done }), 3500);
            return { done, failed, capped, removed: stale.length };
        })();
        try { return await running; } finally { running = null; }
    }

    function start() {
        if (started) return;
        started = true;
        // What the phone downloaded meanwhile first, then the rest.
        timers.setTimeout(() => { collect().catch(() => {}).then(() => sync()).catch(() => {}); }, 20000);
        // Leaving the screen with something missing: the phone takes it over.
        if (background && typeof document !== 'undefined') {
            // The iPhone stops the page in the background: handed over even while it downloads.
            document.addEventListener('visibilitychange', () => { if (document.hidden && (!running || background.always)) handOver().catch(() => {}); });
        }
        timers.setInterval(() => { sync().catch(() => {}); }, 30 * 60 * 1000);
        // Back on Wi-Fi with something waiting.
        if (library.quality && typeof library.quality.onChange === 'function') {
            library.quality.onChange(() => { if (waitingWifi && !onMobileData()) sync().catch(() => {}); });
        }
        // A heart while the favourites are kept: a minute later (several hearts, one pass).
        library.onChange((what) => {
            if (what !== 'likes') return;
            if (likeTimer) timers.clearTimeout(likeTimer);
            likeTimer = timers.setTimeout(async () => {
                likeTimer = null;
                if ((await kept()).includes(OFFLINE_LIKED)) sync().catch(() => {});
            }, 60000);
        });
    }

    return {
        start, sync, kept, setKept, wifiOnly, missing, handOver, collect,
        setWifiOnly: (on) => db.settings.set(OFFLINE_WIFI_ONLY, !!on),
        capGb, setCapGb: (g) => db.settings.set(OFFLINE_CAP, Math.max(0, Number(g) || 0)),
        get waitingWifi() { return waitingWifi; },
    };
}
