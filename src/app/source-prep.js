// « Préparer les sources » (Lucas, 26 Nov., after the 0.2.54-17: « une option, quand je fais clic droit sur la
// playlist, afin de charger les sources […] ça évite de faire Next Song et de devoir attendre »). A playlist's
// songs without a source of their own (the names of a YouTube channel's playlist, `named:` with their `ytVideo`;
// a song of a source this device lacks) are looked for in the background, from the top down, so that « Suivant »
// plays at once:
//
//   1. His servers (Jellyfin, Subsonic) and SoundCloud, in one search per song (library.findAlternatives, never
//      Spotify there). A song that is truly this one (yt-channels-core.js strictMatch: one artist in common, the
//      same title and version) takes the name's place in the playlist (library.replacePlaylistItems, its place
//      kept). One that only resembles it (match.js's score) is remembered as the name's stand-in
//      (library.rememberAlternative): it plays from there at once, the list is left as it is.
//   2. Spotify's catalogue, for what step 1 found nowhere, on a computer only and within the existing caps: the
//      library's 6 searches in 30 s and 30 in 10 min (spotifySearchState), Découvrir's 30 a day (discover-play.js
//      take), of which SPOTIFY_RESERVE stay for the playback. A song Spotify answered for already (kept 30 days,
//      « none » 14 days) asks nothing. A Spotify song is only remembered, never put in the list (on the phones
//      it would leave Kaona). These songs come after the whole list has had step 1, so that the day's cap of
//      Spotify never holds up the free searches of the rest.
//   3. Nothing found: the channel's very video (`ytVideo`) is remembered as the last resort, when this device plays
//      YouTube (a computer with YouTube on); never a YouTube search (101 units). Either way the song is noted as
//      looked for (`srcprep:seen`, 14 days) and not looked for again.
//
// A quota reached (SoundCloud's device budget past SC_GUARD or its 429, Spotify's pause or its day, offline) puts the
// preparation on pause; it starts again by itself when the quota is back, where it was (what was looked for is
// noted song by song), and after a restart too (`srcprep:jobs`, read at start). Nothing of this leaves the device.
//
// No DOM here: views.js draws the pill (« Sources : 142 / 297 · 38 remplacés »), the menus offer the entry
// (offer), app.js makes the one of the app. Read by scripts/check-source-prep.mjs.

import { strictMatch } from './yt-channels-core.js';

export const KEYS = {
    jobs: 'srcprep:jobs', // this device: playlist id -> { at, title, replaced, pausedUntil, why }
    seen: 'srcprep:seen', // this device: track id -> { at, step: 'free' (Spotify still to ask) | 'all' }
};
export const SEEN_MS = 14 * 86400000;
export const SPOTIFY_RESERVE = 10; // of Découvrir's 30 Spotify requests a day, left to the playback
export const SC_GUARD = 450;       // the device's SoundCloud searches today past which it waits (600 a day)
export const SPOTIFY_WAIT_MAX_MS = 60000; // a pace's wait longer than this: a pause
export const OFFLINE_RETRY_MS = 10 * 60000;
export const FAIL_RETRY_MS = 30 * 60000;
const FAILS = 3;   // searches failed in a row (the network) before a pause
const TITLE_FAILS = 2; // a song whose search fails this often in a run waits for the next one (never a loop)
const BATCH = 8;   // replacements written together (one redraw for several)

const isNamed = (id) => String(id || '').startsWith('named:');
const isVideoId = (id) => String(id || '').startsWith('yt:');
/** The next day of the services' budgets (UTC, as soundcloud.js and discover-play.js count them), a minute past. */
export const nextDay = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + 60000; };

/**
 * Whether `t` (a playlist's song) plays from a source of his already: a song of its own source, or a stand-in that
 * is not YouTube. A name whose stand-in is the video still lacks one (the video is the last resort).
 */
export function hasRealSource(t, library) {
    if (!t || t.unavailable) return true; // nothing to look for
    // A song of a source of his counts as one even while it cannot play (a server down, SoundCloud's pause, a
    // failure this session): only a song of a source this device lacks (a ghost) or a preview looks for another.
    if (!isNamed(t.id) && t.source !== 'ghost' && (!t.access || t.access === 'playable')) return true;
    const alt = typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null;
    return !!alt && alt.source !== 'youtube' && !isNamed(alt.id);
}
/** The song already standing for a name (no search) when it is truly the name's (strictMatch): it takes its place. */
export function sureStandIn(t, library) {
    if (!t || !isNamed(t.id) || typeof library.activeAlternative !== 'function') return null;
    const alt = library.activeAlternative(t);
    return alt && alt.id && alt.source !== 'youtube' && alt.service !== 'spotify' && !isNamed(alt.id) && !isVideoId(alt.id) && strictMatch(alt, { artist: t.artist, title: t.title }) ? alt : null;
}
/** Whether `t` is still to look for (step 1): no source of his, and not looked for in the last 14 days. */
export function pendingFree(t, { library, seen, now }) {
    if (!t || !t.id || !t.title || isVideoId(t.id)) return false;
    const s = seen[t.id];
    if (s && now - (Number(s.at) || 0) < SEEN_MS) return false;
    return !hasRealSource(t, library);
}
/** Whether `t` waits for Spotify (step 2): looked for in vain on his servers and SoundCloud, Spotify not asked yet. */
export function pendingSpotify(t, { library, seen, now }) {
    const s = t && seen[t.id];
    if (!s || s.step !== 'free' || now - (Number(s.at) || 0) >= SEEN_MS) return false;
    return !hasRealSource(t, library);
}

export function createSourcePrep({
    library, db, named = null, toast = () => {}, tr = (k) => k, now = () => Date.now(),
    wait = (ms) => new Promise((r) => setTimeout(r, ms)),
    schedule = (fn, ms) => { const h = setTimeout(fn, ms); if (h && h.unref) h.unref(); return h; },
    unschedule = (h) => clearTimeout(h), gapMs = 700, findMs = 9000,
} = {}) {
    let jobs = {};
    let seen = {};
    const status = new Map(); // playlist id -> { total, done, replaced, later }
    const listeners = new Set();
    const told = (id) => { for (const f of [...listeners]) { try { f(id); } catch { /* gone */ } } };
    let running = null;
    let timer = null;
    let current = '';       // the playlist being prepared
    const stopped = new Set();
    let pairs = [];         // [[name, song]] of `current`, not written yet
    let fails = 0;
    const titleFails = new Map(); // track id -> searches failed in this run
    let downs = 0;                // servers found down (the library's 'server-down'): a search then failed
    if (typeof library.onChange === 'function') library.onChange((what) => { if (what === 'server-down') downs++; });
    let quietN = 0;               // stand-ins remembered quietly since the last word to the app
    const remember = (id, alt) => { library.rememberAlternative(id, alt, { quiet: true }); quietN++; };
    const tell = () => { if (quietN && typeof library.tellFallback === 'function') { quietN = 0; library.tellFallback(); } };

    const loaded = (async () => {
        const j = await db.settings.get(KEYS.jobs, {}).catch(() => ({}));
        jobs = j && typeof j === 'object' && !Array.isArray(j) ? j : {};
        const s = await db.settings.get(KEYS.seen, {}).catch(() => ({}));
        seen = s && typeof s === 'object' && !Array.isArray(s) ? s : {};
    })();
    const saveJobs = () => db.settings.set(KEYS.jobs, jobs).catch(() => {});
    function saveSeen() {
        const cut = now() - SEEN_MS;
        for (const [k, v] of Object.entries(seen)) if (!v || (Number(v.at) || 0) < cut) delete seen[k];
        return db.settings.set(KEYS.seen, seen).catch(() => {});
    }
    const ctx = () => ({ library, seen, now: now() });

    // ----- What this device can ask --------------------------------------------------------------------------
    const isPhone = () => !!(named && named.phone);
    /** Step 2 possible here: a computer, Spotify linked and playing here. */
    function spotifyHere() {
        if (isPhone() || !named || typeof named.take !== 'function' || typeof library.searchSpotify !== 'function') return false;
        if (library.fallbackOn === false) return false;
        const st = typeof library.spotifySearchState === 'function' ? library.spotifySearchState() : null;
        return !!(st && st.can);
    }
    /** SoundCloud's device budget (step 1 spends one search a song when SoundCloud is linked): when it is back, or 0. */
    function soundcloudWait() {
        if (!library.soundcloudServer || typeof library.soundcloudUsage !== 'function') return 0;
        let u = {};
        try { u = library.soundcloudUsage() || {}; } catch { u = {}; }
        if (u.blocked) return Math.max(Number(u.blockedUntil) || 0, now() + 60000);
        if ((Number(u.search) || 0) >= SC_GUARD) return nextDay(now());
        return 0;
    }

    const soundcloudBlocked = () => { try { return !!library.soundcloudServer && !!(library.soundcloudUsage() || {}).blocked; } catch { return false; } };

    // ----- One song ----------------------------------------------------------------------------------------
    const usable = (x) => x && x.id && x.source !== 'youtube' && !isNamed(x.id) && !isVideoId(x.id);
    /** The channel's own video as the last resort (no search), when this device plays YouTube. */
    function videoStandIn(t) {
        if (!t.ytVideo || !library.youtubeOn || typeof library.rememberVideo !== 'function') return false;
        if (library.activeAlternative && library.activeAlternative(t)) return true;
        const vt = library.rememberVideo({ videoId: t.ytVideo, title: t.title, artist: t.artist, thumb: t.cover || '' });
        if (!vt) return false;
        try { remember(t.id, vt); } catch { return false; }
        return true;
    }
    /** Step 1: 'replaced' | 'found' | 'none' | { pause, why } | 'failed'. */
    async function freeStep(t) {
        const sc = soundcloudWait();
        if (sc) return { pause: sc, why: 'soundcloud' };
        let list;
        let late = null;
        const down0 = downs;
        try {
            list = await Promise.race([library.findAlternatives(t, { remote: true, spotify: false }), new Promise((r) => { late = setTimeout(() => r(null), findMs); })]);
        } catch { list = null; } finally { clearTimeout(late); }
        // SoundCloud's 429 meanwhile: its answer is no « none » (its budget reached by this very search is: it answered).
        const scNow = soundcloudWait();
        if (scNow && soundcloudBlocked()) return { pause: scNow, why: 'soundcloud' };
        if (!Array.isArray(list)) return 'failed';
        const cands = list.map((x) => x && x.track).filter(usable);
        const want = { artist: t.artist, title: t.title };
        // Never a Spotify song in the list (on the phones it would leave Kaona): remembered only, below.
        const sure = isNamed(t.id) ? cands.find((c) => c.service !== 'spotify' && strictMatch(c, want)) : null;
        if (sure) {
            // Played from there at once, and put in the list at the next write.
            try { remember(t.id, sure); } catch { /* the list is enough */ }
            pairs.push([t.id, sure.id]);
            return 'replaced';
        }
        if (cands[0]) {
            try { remember(t.id, cands[0]); return 'found'; } catch { /* as none */ }
        }
        // A server that did not answer (down, its 8 s): nothing said about it, asked again later.
        if (downs !== down0) return 'failed';
        return 'none';
    }
    /** Step 2: 'found' | 'none' | 'skip' (Spotify not here) | { pause, why } | 'failed'. */
    async function spotifyStep(t) {
        if (!spotifyHere()) return 'skip';
        let st = library.spotifySearchState();
        if (st.pausedUntil && st.pausedUntil > now()) return { pause: st.pausedUntil, why: 'spotify' };
        const kept = typeof library.spotifyKept === 'function' && !!(await library.spotifyKept(t).catch(() => false));
        if (!kept) {
            if (st.waitMs > SPOTIFY_WAIT_MAX_MS) return { pause: now() + st.waitMs, why: 'spotify' };
            if (st.waitMs > 0) await wait(st.waitMs + 250);
            const sp = typeof named.spent === 'function' ? named.spent() : null;
            if (sp && sp.caps && (Number(sp.spotify) || 0) >= (Number(sp.caps.spotify) || 0) - SPOTIFY_RESERVE) return { pause: nextDay(now()), why: 'spotify' };
            if (!(await named.take('spotify', t).catch(() => false))) return { pause: nextDay(now()), why: 'spotify' };
            st = library.spotifySearchState();
            if (st.pausedUntil && st.pausedUntil > now()) return { pause: st.pausedUntil, why: 'spotify' };
        }
        const ok = await library.searchSpotify(t).catch(() => false);
        if (!ok) {
            const later = library.spotifySearchState();
            if (later.pausedUntil && later.pausedUntil > now()) return { pause: later.pausedUntil, why: 'spotify' };
            return 'failed';
        }
        const best = (library.findAlternativesSync(t) || []).map((x) => x && x.track).find((x) => x && x.id && x.source !== 'youtube' && !isNamed(x.id));
        if (!best) return 'none';
        try { remember(t.id, best); } catch { return 'none'; }
        return 'found';
    }

    // ----- A playlist --------------------------------------------------------------------------------------
    async function flush(pid) {
        tell();
        if (!pairs.length) return 0;
        const batch = pairs;
        pairs = [];
        let n = 0;
        try { n = (await library.replacePlaylistItems(pid, batch)).replaced || 0; } catch { n = 0; }
        if (n && jobs[pid]) { jobs[pid] = { ...jobs[pid], replaced: (Number(jobs[pid].replaced) || 0) + n }; await saveJobs(); }
        return n;
    }
    async function tracksOf(pid) {
        if (!library.playlistById(pid)) return null;
        try { return await library.playlistTracks(pid); } catch { return null; }
    }
    /** { total, done, replaced, later, paused, why } of a playlist, from its songs and its job. */
    async function countsOf(pid, tracks = null) {
        const list = tracks || (await tracksOf(pid)) || [];
        const c = ctx();
        const left = list.filter((t) => pendingFree(t, c)).length;
        const later = spotifyHere() ? list.filter((t) => pendingSpotify(t, c)).length : 0;
        const j = jobs[pid] || {};
        return { total: list.length, done: list.length - left, replaced: Number(j.replaced) || 0, later, paused: Number(j.pausedUntil) || 0, why: j.why || '' };
    }
    async function setStatus(pid, tracks = null) {
        status.set(pid, { ...(await countsOf(pid, tracks)), running: current === pid });
        told(pid);
    }
    async function pause(pid, until, why) {
        await flush(pid);
        if (!jobs[pid]) return;
        // Said once for a pause and its retries (offline for an hour: one toast), again for another reason.
        const first = jobs[pid].told !== why;
        jobs[pid] = { ...jobs[pid], pausedUntil: until, why, told: why };
        await saveJobs();
        await saveSeen();
        if (first) toast(tr('srcprep.pausedToast', { why: tr('srcprep.why.' + why), time: clock(until) }), 6000);
    }
    const clock = (ms) => { try { return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
    const note = (id, step) => { seen[id] = { at: now(), step }; };

    /** Prepares `pid` until it is done, paused, or stopped: 'done' | 'paused' | 'stopped' | 'gone'. */
    async function runJob(pid) {
        current = pid;
        fails = 0;
        let sinceSave = 0;
        try {
            // Step 1 for the whole list, then step 2; the list read again after each pass (edited meanwhile).
            for (let pass = 0; pass < 50; pass++) {
                let tracks = await tracksOf(pid);
                if (!tracks) return 'gone';
                // The names a song of his already stands for, truly theirs (his Jellyfin's index, a find of a run
                // cut before its write): in their place at once, no search.
                for (const t of tracks) { const sure = sureStandIn(t, library); if (sure) pairs.push([t.id, sure.id]); }
                if (pairs.length) { await flush(pid); tracks = (await tracksOf(pid)) || tracks; }
                await setStatus(pid, tracks);
                const skip = (t) => (titleFails.get(t.id) || 0) >= TITLE_FAILS;
                const free = tracks.filter((t) => pendingFree(t, ctx()) && !skip(t));
                const sp = !free.length && spotifyHere() ? tracks.filter((t) => pendingSpotify(t, ctx()) && !skip(t)) : [];
                if (!free.length && !sp.length) return 'done';
                const spotifyLater = spotifyHere();
                for (const t of free.length ? free : sp) {
                    if (stopped.has(pid)) return 'stopped';
                    if (library.offlineNow) { await pause(pid, now() + OFFLINE_RETRY_MS, 'offline'); return 'paused'; }
                    const r = free.length ? await freeStep(t) : await spotifyStep(t);
                    if (stopped.has(pid)) return 'stopped';
                    if (r && r.pause) { await pause(pid, r.pause, r.why); return 'paused'; }
                    if (r === 'failed') {
                        titleFails.set(t.id, (titleFails.get(t.id) || 0) + 1);
                        if (++fails >= FAILS) { await pause(pid, now() + FAIL_RETRY_MS, 'error'); return 'paused'; }
                        continue; // not noted: asked again at the next pass or the next run
                    }
                    fails = 0;
                    if (jobs[pid] && jobs[pid].told) jobs[pid] = { ...jobs[pid], told: '' };
                    if (free.length) {
                        if (r === 'none') {
                            // The video stands for it now; Spotify, where it is, comes after the whole list.
                            videoStandIn(t);
                            note(t.id, spotifyLater ? 'free' : 'all');
                        } else note(t.id, 'all');
                    } else {
                        if (r === 'none' || r === 'skip') videoStandIn(t);
                        note(t.id, 'all');
                    }
                    if (pairs.length >= BATCH) await flush(pid);
                    if (++sinceSave >= BATCH) { sinceSave = 0; tell(); await saveSeen(); }
                    const s = status.get(pid);
                    if (s) { status.set(pid, { ...s, done: Math.min(s.total, s.done + (free.length ? 1 : 0)), replaced: (Number((jobs[pid] || {}).replaced) || 0) + pairs.length, later: Math.max(0, (s.later || 0) - (free.length ? 0 : 1)) }); told(pid); }
                    await wait(gapMs);
                }
                await flush(pid);
                await saveSeen();
            }
            return 'done';
        } finally {
            await flush(pid).catch(() => {});
            tell();
            await saveSeen();
            titleFails.clear();
            current = '';
        }
    }

    /** Every job not on pause, one after the other; then a wake-up at the first pause's end. */
    function kick() {
        if (running) return running;
        running = (async () => {
            await loaded;
            for (;;) {
                const due = Object.entries(jobs).filter(([, j]) => !(Number(j.pausedUntil) > now())).sort((a, b) => (a[1].at || 0) - (b[1].at || 0));
                if (!due.length) break;
                const [pid, j] = due[0];
                if (j.pausedUntil) { jobs[pid] = { ...j, pausedUntil: 0, why: '' }; await saveJobs(); }
                const r = await runJob(pid).catch(() => 'error');
                const title = (jobs[pid] && jobs[pid].title) || (library.playlistById(pid) || {}).title || '';
                if (r === 'done' || r === 'gone' || r === 'stopped' || r === 'error') {
                    const replaced = Number((jobs[pid] || {}).replaced) || 0;
                    delete jobs[pid];
                    stopped.delete(pid);
                    await saveJobs();
                    if (r === 'done') toast(tr('srcprep.done', { title, count: tr('srcprep.replaced', { n: replaced }) }), 6000);
                }
                await setStatus(pid).catch(() => {});
            }
            wake();
        })().finally(() => { running = null; told(''); });
        return running;
    }
    function wake() {
        if (timer) { unschedule(timer); timer = null; }
        const next = Object.values(jobs).map((j) => Number(j.pausedUntil) || 0).filter(Boolean).sort((a, b) => a - b)[0];
        if (!next) return;
        // Asked again at least every 6 h (a clock changed, a device asleep).
        timer = schedule(() => { timer = null; kick(); }, Math.min(Math.max(1000, next - now() + 1000), 6 * 3600000));
    }

    // ----- What the app asks -------------------------------------------------------------------------------
    /** The menus' entry: { kind: 'start', n } (songs without a source of his), { kind: 'stop' }, or null. */
    async function offer(pid) {
        await loaded;
        if (jobs[pid]) return { kind: 'stop' };
        if (typeof library.playlistById !== 'function' || !library.playlistById(pid)) return null;
        const tracks = await tracksOf(pid);
        if (!tracks) return null;
        const n = tracks.filter((t) => pendingFree(t, ctx())).length;
        return n ? { kind: 'start', n } : null;
    }
    /** « Préparer les sources »: noted (it goes on after a restart), and begun when nothing else runs. */
    async function start(pid) {
        await loaded;
        const p = library.playlistById(pid);
        if (!p) return false;
        if (!jobs[pid]) {
            jobs[pid] = { at: now(), title: p.title || '', replaced: 0, pausedUntil: 0, why: '' };
            await saveJobs();
            toast(tr('srcprep.started', { title: p.title || '' }), 4000);
        }
        stopped.delete(pid);
        await setStatus(pid);
        kick();
        return true;
    }
    /** « Arrêter »: what was found stays, the rest is not looked for. */
    async function stop(pid) {
        await loaded;
        if (!jobs[pid]) return false;
        if (current === pid) stopped.add(pid);
        delete jobs[pid];
        await saveJobs();
        status.delete(pid);
        told(pid);
        toast(tr('srcprep.stopped'), 3000);
        return true;
    }
    /** At start: the jobs left (paused, or cut by the app's end) go on. */
    async function resume() {
        await loaded;
        if (Object.keys(jobs).length) kick();
        return running;
    }
    /** The pill's line, or null when nothing is prepared for `pid`. */
    function statusOf(pid) {
        if (!jobs[pid]) return null;
        const s = status.get(pid);
        if (!s && !status.has(pid)) { status.set(pid, null); setStatus(pid).catch(() => {}); }
        const j = jobs[pid];
        return { total: 0, done: 0, later: 0, ...(s || {}), replaced: (Number(j.replaced) || 0) + (current === pid ? pairs.length : 0), paused: Number(j.pausedUntil) > now() ? Number(j.pausedUntil) : 0, why: j.why || '', running: current === pid };
    }

    const api = {
        ready: loaded, offer, start, stop, resume, statusOf, kick,
        busy: () => !!running, jobs: () => ({ ...jobs }), seen: () => ({ ...seen }),
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    };
    current0 = api;
    return api;
}

let current0 = null;
/** The app's one (made by app.js), for the menus and the playlist's page. */
export const sourcePrep = () => current0;
