// Découvrir's songs known by name only, played. A name Lucas has nowhere is a
// ghost of the library (library.namedTrack, `named:…`); this says, without a
// request, how it would play (state: his copy, SoundCloud, ready, to search),
// finds where it plays from when it is clicked (resolve: his copy, the
// caches, his servers, then on a computer and the web Spotify, SoundCloud and
// YouTube; on the phones SoundCloud only), within caps of its own per day and
// device (`discover:spend`, never synced), and looks ahead while a row of
// Découvrir plays (prepare): the next song at once, the one after once the
// current one has played 20 s, and what is found nowhere leaves the list
// before the player gets to it, so it never runs into a string of errors.
//
// SoundCloud's catalogue goes through the suite's matcher (recommend.js:
// `(t, ask)` → the SoundCloud id or '', `ask` false: only a match kept),
// injected: its matches are kept 30 days and serve the suite too; it throws
// when its search failed (the network, a timeout, a 429), keeping nothing,
// and the song is then asked again later, never « found nowhere ». Never
// findHomes here (a Spotify search per song), never YouTube nor Spotify on
// the phones, nothing at all offline.

import { t, dateLocale } from './i18n.js';

export const SPEND_KEY = 'discover:spend';
// Per day and device, on top of the services' own budgets: SoundCloud
// resolutions (2 searches at most each), Spotify requests, YouTube searches
// (101 units each).
export const DISCOVER_CAPS = { sc: 40, spotify: 30, youtube: 10 };
export const SC_GUARD = 450;         // the device's SoundCloud searches today past which Découvrir asks none
export const SPOTIFY_GAP_MS = 2000;  // one Spotify request every 2 s at most, never a batch
export const AHEAD_AFTER_S = 20;     // the second song ahead, once the current one has played this long
export const AHEAD_HOPS = 1;         // after a song taken out of the list, the one in its place looked at this many times (the rest: at the next song)
// His own lists (a playlist, « Titres likés », a channel's playlist: `keep`): the next song looked for once the
// current one has played this long (a string of fast skips asks nothing for songs left at once), never taken out.
export const KEEP_SETTLE_MS = 2500;
export const KEEP_AHEAD = 2;         // the iPhone: that many names ahead at most in his own lists
// The day's spend also kept outside the db, read again before each check:
// two tabs of the web (one db blob each) count against the same caps.
export const SHARED_SPEND_KEY = 'kaona:discover-spend';
const SC_MAX_MS = 10 * 60 * 1000;
const SC_DRIFT_MS = 10 * 1000;

/// Whether a SoundCloud track found for `want` (a ghost) may stand for it:
/// playable in full, 10 minutes at most, and within 10 s of the length the
/// source gave (Deezer), when it gave one.
export function acceptSoundcloud(sc, want) {
    if (!sc || sc.access !== 'playable') return false;
    const ms = Number(sc.durationMs) || 0;
    if (ms > SC_MAX_MS) return false;
    const len = Number(want && want.durationMs) || 0;
    return !(len && ms && Math.abs(ms - len) > SC_DRIFT_MS);
}

const READY = new Set(['own', 'sc', 'ready']);
const GONE = new Set(['missing', 'limit', 'offline']);
const KINDS = ['sc', 'spotify', 'youtube'];
const isNamed = (id) => String(id || '').startsWith('named:');
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10); // SoundCloud's budget day

/// The foot of Découvrir: a sentence for each search paused, then how many songs were shown.
export function footLines(pauses, shown) {
    return [
        ...pauses.map((p) => t('discover2.paused', { service: p.service, time: new Date(p.until).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' }) })),
        t('discover2.spent', { shown }),
    ];
}

export function createNamedPlayer({ library, platform = {}, db = null, soundcloudMatch = null, now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), soundcloudUsage = null, storage } = {}) {
    const phone = !!(platform.mobile && (platform.os === 'ios' || platform.os === 'android'));
    const iphone = !!(platform.mobile && platform.os === 'ios');
    const offline = () => !!library.offlineNow;
    const usage = () => { try { return (soundcloudUsage || library.soundcloudUsage || (() => ({})))() || {}; } catch { return {}; } };

    // ----- The day's caps -------------------------------------------------------
    const shared = storage !== undefined ? storage : (typeof localStorage !== 'undefined' ? localStorage : null);
    let spend = { day: dayOf(now()), sc: 0, spotify: 0, youtube: 0 };
    // The larger count of each, the same day (another tab's, the db's).
    const merge = (v) => { if (v && v.day === spend.day) for (const k of KINDS) spend[k] = Math.max(spend[k], Number(v[k]) || 0); };
    const readShared = () => { try { return shared ? JSON.parse(shared.getItem(SHARED_SPEND_KEY) || 'null') : null; } catch { return null; } };
    const loaded = (async () => {
        merge(db ? await db.settings.get(SPEND_KEY, null).catch(() => null) : null);
    })();
    let said = '';                 // the day a cap was said (one message a day)
    function today() {
        const d = dayOf(now());
        if (spend.day !== d) spend = { day: d, sc: 0, spotify: 0, youtube: 0 };
        merge(readShared());
        return spend;
    }
    const save = () => {
        try { if (shared) shared.setItem(SHARED_SPEND_KEY, JSON.stringify(spend)); } catch { /* private mode */ }
        if (db) db.settings.set(SPEND_KEY, { ...spend }).catch(() => {});
    };
    /// The caps reached today (SoundCloud also past the device's guard, or blocked).
    function limits() {
        const s = today();
        const u = usage();
        return {
            sc: s.sc >= DISCOVER_CAPS.sc || (Number(u.search) || 0) >= SC_GUARD || !!u.blocked,
            spotify: s.spotify >= DISCOVER_CAPS.spotify,
            youtube: s.youtube >= DISCOVER_CAPS.youtube,
        };
    }
    /// The searches paused at their cap, among those this device has, each with when it starts again (ms).
    function pauses() {
        const st = steps();
        const lim = limits();
        const s = today();
        const u = usage();
        // The day's counts start again at midnight UTC; SoundCloud's own pause ends when it says.
        const midnight = Date.parse(s.day + 'T00:00:00Z') + 86400000;
        const out = [];
        if (st.sc && lim.sc) {
            const counted = s.sc >= DISCOVER_CAPS.sc || (Number(u.search) || 0) >= SC_GUARD;
            const held = u.blocked ? Number(u.blockedUntil) || 0 : 0;
            out.push({ service: 'SoundCloud', until: Math.max(counted ? midnight : 0, held) || midnight });
        }
        if (st.youtube && lim.youtube) out.push({ service: 'YouTube', until: midnight });
        return out;
    }
    /// Today's counts, the caps and which are reached.
    function spent() {
        const s = today();
        const u = usage();
        return {
            day: s.day, sc: s.sc, spotify: s.spotify, youtube: s.youtube, caps: { ...DISCOVER_CAPS },
            soundcloud: { search: Number(u.search) || 0, budget: (u.budget && u.budget.search) || 600, blocked: !!u.blocked },
            limits: limits(),
        };
    }

    const listeners = new Set();
    const emit = (what, detail) => { for (const fn of listeners) { try { fn(what, detail); } catch (e) { console.warn('[discover-play]', e); } } };
    const limitedIds = new Set(); // songs a cap stopped during their last resolution
    const failedIds = new Set();  // songs a paid step failed for (the network, a timeout): asked again later
    function refused(kind, t) {
        if (t && t.id) limitedIds.add(t.id);
        const d = today().day;
        if (said !== d) { said = d; emit('limit', { kind }); }
    }
    function failed(kind, t) { if (t && t.id) failedIds.add(t.id); }

    // Spotify: one request at a time, 2 s apart.
    let spotifyAt = -Infinity;
    let spotifyTurn = Promise.resolve();
    function spotifySlot() {
        const turn = spotifyTurn.then(async () => {
            const gap = spotifyAt + SPOTIFY_GAP_MS - now();
            if (gap > 0) await wait(gap);
            spotifyAt = now();
        });
        spotifyTurn = turn.catch(() => {});
        return turn;
    }
    /// One paid request of `kind` ('spotify' | 'youtube') for `t`, or false
    /// past the day's cap (the library asks before each).
    async function take(kind, t) {
        await loaded;
        if (offline() || !(kind in DISCOVER_CAPS) || kind === 'sc') return false;
        if (phone) return false; // the phones: SoundCloud only
        if (today()[kind] >= DISCOVER_CAPS[kind]) { refused(kind, t); return false; }
        if (kind === 'spotify') {
            await spotifySlot();
            if (today()[kind] >= DISCOVER_CAPS[kind]) { refused(kind, t); return false; }
        }
        today()[kind] += 1;
        save();
        emit('spent', spent());
        return true;
    }

    // ----- SoundCloud's catalogue (the library's step) -------------------------
    const scKept = new Map();     // ghost id -> SoundCloud id kept by the suite ('' : none, or refused)
    const unchecked = new Set();  // ghosts whose kept match is not loaded yet (access, length unchecked)
    // { id }, or { id: '', error } when the matcher's search failed.
    const match = async (t, ask) => { try { return { id: String((await soundcloudMatch(t, ask)) || '') }; } catch (e) { return { id: '', error: e || new Error('soundcloud') }; } };
    const refusedFor = (t) => ((typeof library.choiceFor === 'function' && library.choiceFor(t.id)) || {}).refused || [];
    const playable = (sc) => typeof library.isPlayable !== 'function' || library.isPlayable(sc);
    // A loaded match that may not stand for the ghost, or no longer plays
    // (failed this session), is no match; SoundCloud blocked, it waits.
    function keptOk(t, id) {
        const sc = id && library.getTrackSync(id);
        if (id && !sc) unchecked.add(t.id); else unchecked.delete(t.id);
        return sc && (refusedFor(t).includes(sc.id) || !acceptSoundcloud(sc, t) || (!playable(sc) && !usage().blocked)) ? '' : id;
    }
    async function soundcloudStep(t, { ask = false } = {}) {
        if (typeof soundcloudMatch !== 'function' || offline()) return null;
        let { id, error } = await match(t, false);
        if (!id && !error && ask) {
            await loaded;
            if (limits().sc) { refused('sc', t); return null; }
            const before = Number(usage().search) || 0;
            today().sc += 1;
            save();
            ({ id, error } = await match(t, true));
            // Answered without a search (a « none » kept, the catalogue's memory): not counted.
            if (!error && (Number(usage().search) || 0) === before) today().sc = Math.max(0, today().sc - 1);
            save();
            emit('spent', spent());
        }
        // A search that failed keeps nothing: a 429 (SoundCloud blocked) is a limit, the rest asked again later.
        if (error) { if (usage().blocked) refused('sc', t); else failed('sc', t); return null; }
        if (!id) { scKept.set(t.id, ''); return null; }
        let sc = library.getTrackSync(id);
        // A match kept from another session: that one song asked for by its id.
        let lost = false;
        if (!sc && typeof library.playerTrack === 'function') { await Promise.resolve(library.playerTrack(id)).catch(() => { lost = true; }); sc = library.getTrackSync(id); }
        if (!sc && lost) { failed('sc', t); return null; }
        unchecked.delete(t.id);
        // It must play now too: a stream that failed lets the chain go on
        // (SoundCloud blocked: the match is kept for later).
        if (sc && !playable(sc)) { if (!usage().blocked) scKept.set(t.id, ''); return null; }
        const ok = sc && !refusedFor(t).includes(sc.id) && acceptSoundcloud(sc, t);
        scKept.set(t.id, ok ? id : '');
        return ok ? sc : null;
    }
    if (typeof library.setNamedResolver === 'function') library.setNamedResolver({ soundcloud: soundcloudStep, take, failed });

    // ----- What a card says -----------------------------------------------------
    const ytPossible = () => !phone && !!library.youtubeOn;
    // The paid steps this device has (a service linked, the fallback on).
    function steps() {
        const other = library.fallbackOn !== false;
        return {
            spotify: other && !phone && typeof library.spotifySearchable === 'function' && !!library.spotifySearchable(),
            sc: other && typeof soundcloudMatch === 'function' && !!library.soundcloudServer,
            youtube: ytPossible(),
        };
    }
    // What a click could still do today: 'search', 'limit' (each step it has
    // is at its cap), 'missing' (none here).
    function reach() {
        const st = steps();
        const lim = limits();
        const kinds = Object.keys(st).filter((k) => st[k]);
        if (!kinds.length) return 'missing';
        return kinds.some((k) => !lim[k]) ? 'search' : 'limit';
    }
    const misses = new Map(); // id -> { armed, youtube }: searched in vain this session

    /// 'own' | 'sc' | 'ready' | 'search' | 'limit' (the day's caps) |
    /// 'missing' (found nowhere, or nothing to search with here) | 'offline'.
    /// No request (warm() first, for SoundCloud's kept matches). `checked`:
    /// a kept match not loaded yet (unchecked) does not count.
    function state(idOrTrack, { checked = false } = {}) {
        const t = typeof idOrTrack === 'string' ? library.getTrackSync(idOrTrack) : idOrTrack;
        if (!t) return 'missing';
        const kept = scKept.get(t.id) || '';
        const hint = kept && library.soundcloudServer && !usage().blocked && !(checked && unchecked.has(t.id)) ? kept : '';
        const rs = library.readyState(t, { soundcloud: hint });
        if (rs !== 'search') return rs;
        if (offline()) return 'offline';
        // SoundCloud's own song while SoundCloud pauses Kaona: back after the pause.
        if (t.service === 'soundcloud' && usage().blocked) return 'limit';
        if (!isNamed(t.id)) return 'missing';
        const miss = misses.get(t.id);
        if (miss && miss.armed && (miss.youtube || !ytPossible())) return 'missing';
        return reach();
    }
    /// SoundCloud's kept matches and YouTube's cache read for `ids`: no request.
    async function warm(ids) {
        if (library.youtube && typeof library.youtube.readCache === 'function') await library.youtube.readCache().catch(() => {});
        if (typeof soundcloudMatch !== 'function') return;
        for (const id of ids || []) {
            const t = isNamed(id) && !scKept.has(id) ? library.getTrackSync(id) : null;
            if (!t) continue;
            const m = await match(t, false);
            if (!m.error) scKept.set(id, keptOk(t, m.id));
        }
    }
    /// The song already known to stand for `id` (a choice kept, SoundCloud's
    /// match loaded), or null: no request. Its cover serves the card.
    function standIn(id) {
        const t = library.getTrackSync(id);
        if (!t) return null;
        const kept = scKept.get(t.id);
        return (kept && library.getTrackSync(kept)) || library.activeAlternative(t) || null;
    }
    /// What plays without any search (the iPhone's « Lire »: its native list
    /// stops at a song still to look for; a SoundCloud match kept but not
    /// checked yet may not play).
    const readyOnly = (ids) => (ids || []).filter((id) => READY.has(state(id, { checked: true })));
    /// What a row hands the player: on the iPhone what is ready, elsewhere all
    /// but what is found nowhere, past the day's caps or offline.
    const forPlay = (ids) => (iphone ? readyOnly(ids) : (ids || []).filter((id) => !GONE.has(state(id))));

    // ----- The chain, at a click ------------------------------------------------
    const runs = new Map(); // id -> { armed, youtube, p }
    async function attemptNow(id, { armed, youtube }) {
        const t = library.getTrackSync(id);
        if (!t) return { track: null, why: 'missing' };
        const there = library.activeAlternative(t) || (!isNamed(id) && library.isPlayable(t) ? t : null);
        if (there) return { track: there, why: 'found' };
        if (offline()) return { track: null, why: 'offline' };
        if (t.service === 'soundcloud' && usage().blocked) return { track: null, why: 'limit' };
        if (!isNamed(id)) return { track: null, why: 'missing' };
        const yt = youtube && ytPossible();
        const miss = misses.get(id);
        // Searched in vain already, as far as this one would go: nothing asked again.
        if (miss && (miss.armed || !armed) && (miss.youtube || !yt)) return { track: null, why: 'missing' };
        if (armed) library.armNamed(id);
        limitedIds.delete(id);
        failedIds.delete(id);
        const track = await library.resolveFallback(id, { youtube: yt }).catch(() => { failedIds.add(id); return null; });
        if (track) { misses.delete(id); emit('found', { id, track }); return { track, why: 'found' }; }
        if (offline()) return { track: null, why: 'offline' };
        // A step failed (the network, a timeout): no « found nowhere », asked again later.
        if (failedIds.has(id)) return { track: null, why: 'later' };
        // A cap stopped it: tried again on a later click (the free steps are
        // kept). Without YouTube while YouTube is still there: it may come
        // later (the next song of a row).
        if (limitedIds.has(id)) return { track: null, why: armed && !yt && ytPossible() && !limits().youtube ? 'later' : 'limit' };
        misses.set(id, { armed, youtube: yt });
        // Without YouTube while it is there: YouTube may come later (the next song of a row).
        if (armed && !yt && ytPossible()) return { track: null, why: 'later' };
        emit('missing', { id });
        return { track: null, why: 'missing' };
    }
    /// Where `id` plays from: { track, why: 'found' | 'missing' | 'limit' | 'offline' | 'later' }.
    function attempt(id, { armed = true, youtube = true } = {}) {
        const key = String(id || '');
        const want = { armed: !!armed, youtube: !!youtube };
        const run = runs.get(key);
        if (run && (run.armed || !want.armed) && (run.youtube || !want.youtube)) return run.p;
        const p = (run ? run.p.catch(() => null) : Promise.resolve(null))
            .then((r) => (r && r.track ? r : attemptNow(key, want)))
            .finally(() => { if (runs.get(key) && runs.get(key).p === p) runs.delete(key); });
        runs.set(key, { ...want, p });
        return p;
    }
    /// The click: the track that stands for `id` (kept by the library: a
    /// second click costs nothing), or null. `armed` false: free steps only.
    const resolve = (id, opts) => attempt(id, opts).then((r) => r.track);

    // ----- Ahead, while a row plays --------------------------------------------
    /// Follows `player` while its context is one of Découvrir's (`isMine(ctx)`):
    /// the song now if it is still a name (a skip faster than this), the next
    /// one at once, the one after once the current one has played 20 s
    /// (skipping fast spends little); one found nowhere (or past the caps)
    /// leaves the list (player.replaceUpcoming), the one in its place looked at
    /// once (AHEAD_HOPS: a row found nowhere is not gone through at once, its
    /// rest waits for the next song). Gives the function that stops it.
    ///
    /// `ahead` (the iPhone): that many names after the song now looked for at
    /// once, one after the other, those found nowhere taken out. Its native
    /// list (native-queue.js) goes on alone, screen locked, only as far as the
    /// first song still to look for.
    ///
    /// `keep(ctx)`: a list of his own (Lucas, 26 Nov.: a channel's playlist, « Suivant » must play at once):
    /// its names are looked for ahead the same way, after KEEP_SETTLE_MS, but none is ever taken out (one
    /// found nowhere is skipped when it comes, fallback.js); on the iPhone KEEP_AHEAD at most.
    function prepare(player, { isMine = () => false, ahead = 0, keep = () => false, settleMs = KEEP_SETTLE_MS } = {}) {
        let stopped = false;
        let current = '';
        let second = false;
        let settleTimer = 0;
        const mine = (st) => !!st && st.source !== 'radio' && !!st.track && !!isMine(st.ctx || {}, st);
        const kept = (st) => !!keep((st && st.ctx) || {}, st);
        const upcoming = () => { const q = player.queue() || {}; return (q.next || q.upNext || []).map((x) => (x && typeof x === 'object' ? x.id : x)).filter(Boolean); };
        const pending = (id) => { if (!isNamed(id)) return false; const t = library.getTrackSync(id); return !!t && !library.activeAlternative(t); };
        async function look(k, youtube, hops = 0) {
            const id = upcoming()[k];
            if (stopped || !pending(id)) return;
            const r = await attempt(id, { armed: true, youtube });
            if (stopped || r.track || r.why === 'later') return;
            const st = player.state();
            if (!mine(st) || st.track === id || !upcoming().includes(id) || kept(st)) return;
            const out = player.replaceUpcoming([id], []);
            // Not taken out (the list wraps around, repeat 'all'): nothing dropped.
            if (out && !out.removed) return;
            emit('dropped', { id, why: r.why });
            // The song now in its place, looked at the same way.
            if (hops < AHEAD_HOPS) await look(k, youtube, hops + 1);
        }
        async function lookAhead(n) {
            let k = 0;
            for (let tries = 0; !stopped && k < n && tries < n * 2; tries++) {
                const id = upcoming()[k];
                if (!id) return;
                if (!pending(id)) { k++; continue; }
                const r = await attempt(id, { armed: true, youtube: false });
                if (stopped) return;
                if (r.track || r.why === 'later') { k++; continue; }
                const st = player.state();
                if (!mine(st) || st.track === id || !upcoming().includes(id)) return;
                if (kept(st)) { k++; continue; }
                const out = player.replaceUpcoming([id], []);
                if (out && !out.removed) { k++; continue; }
                emit('dropped', { id, why: r.why });
            }
        }
        const warn = (e) => console.warn('[discover-play]', e);
        function onState(st) {
            if (stopped || !mine(st)) return;
            const key = `${st.track}|${(st.ctx && st.ctx.run) || 0}`;
            if (key !== current) {
                current = key;
                second = false;
                clearTimeout(settleTimer);
                // Armed at once: the player's own error (fallback.js) may ask first.
                if (st.from !== 'queue' && pending(st.track)) { library.armNamed(st.track); attempt(st.track, { armed: true, youtube: true }).catch(warn); }
                const go = (n) => { if (n > 0) lookAhead(n).catch(warn); else look(0, true).catch(warn); };
                if (kept(st)) {
                    const n = ahead > 0 ? Math.min(ahead, KEEP_AHEAD) : 0;
                    settleTimer = setTimeout(() => { if (!stopped && current === key) go(n); }, settleMs);
                    if (settleTimer && settleTimer.unref) settleTimer.unref();
                } else go(ahead);
            }
            if (!second && !(ahead > 0) && (Number(st.time) || 0) >= AHEAD_AFTER_S) {
                second = true;
                look(1, false).catch(warn);
            }
        }
        const off = player.on(onState);
        onState(player.state());
        return () => { stopped = true; clearTimeout(settleTimer); if (typeof off === 'function') off(); };
    }

    return {
        phone, iphone,
        state, warm, readyOnly, forPlay, resolve, attempt, prepare, standIn,
        limits, pauses, spent,
        /// One paid request of `kind` within the day's caps (source-prep.js asks before each Spotify search).
        take,
        /// 'limit' ({ kind }, once a day: one message), 'spent', 'found', 'missing', 'dropped'.
        onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        ready: () => loaded,
        detach: () => { if (typeof library.setNamedResolver === 'function') library.setNamedResolver(null); },
    };
}
