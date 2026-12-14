// « Chaînes YouTube »: one Kaona playlist per YouTube channel he ticks (Réglages › Musique,
// yt-channels-view.js), filled with the songs the channel posts, played from his sources (Spotify, SoundCloud,
// his servers) and from YouTube only as a last resort.
//
//   - The channels: the list's own (yt-channels-seed.js, empty by default: `seed` for another one), and those he
//     adds by their address or @handle. The list's own are ticked until he chooses for Kaona's administrator only
//     (`isAdmin`: kaona-api's isAdmin for the account, never a music server's administrator); every other account
//     gets them unticked, as suggestions. A channel the account already fills (a mark, below) and never chose
//     stays ticked; a ticked channel that is neither in the list nor among his is shown as one of his, named after
//     its playlist until a pass reads its name.
//   - The uploads: through the account (kaona-api's /v1/youtube/channel, the server's key: the 300 latest, with
//     their lengths, kept there 6 h), else (signed out) the channel's public Atom feed through the app's native
//     fetch (its ~15 latest only).
//   - The first pass fills a playlist at once: every upload that is a song (yt-channels-core.js uploadSong:
//     shorts, long mixes, sets… skipped) goes in as a song known by name (`named:`, library.namedTrack), which
//     looks for where it plays when it plays (Spotify, SoundCloud, his servers: namedChain), the upload's video
//     kept with it for the last resort, without a search. Not one search per song: 300 would not fit in a day.
//   - Then, in the background and run after run, a budget of searches (searchCap, about 120 a run; SoundCloud's
//     600 a day and device are shared with the rest of the app; never Spotify's catalogue, whose pause on Kaona's
//     app stopped the playback on 26 Nov.) replaces those names by the song of his sources
//     when the artist, the title and the version agree (strictMatch: a remix is never the original), newest first,
//     the channels in turn.
//   - The next passes put the new uploads on top. At most 300 a playlist: the oldest go.
//   - What the account keeps (settings-sync.js): the ticked ids (unset: the default above), the channels he added,
//     each channel's mark ({ at, full, seen }: another device does not add them again) and the last refresh (one
//     device every 12 h). This device keeps which names it looked for in vain (`tried`).
//   - 0.2.54-14's keys (`ytchannels:*`) are left behind; its playlists `k_yt_<id>` of channels not in the list
//     are deleted once, and a playlist of a channel still in it is filled anew (no mark yet).
//   - A new channel's playlist goes first in Kaona's folder (library.js putKaonaFirst); 0.2.54-15's,
//     made at the bottom, are put on top once for the account (liftOnce, `ytch2:top`).

import defaultSeed from './yt-channels-seed.js';
import { YOUTUBE_API } from '../sources/youtube.js';
import { FEED_URL, CHANNEL_ID, PLAYLIST_PREFIX, playlistIdOf, PLAYLIST_CAP, parseFeed, uploadSong, planFill, parseChannelInput, strictMatch, channelList } from './yt-channels-core.js';

export const KEYS = {
    on: 'ytch2:on', // shared: the ticked channel ids (unset: all of the list)
    custom: 'ytch2:custom', // shared: the channels he added ({ id, name, handle, thumb })
    marks: 'ytch2:marks', // shared: channel id -> { at, full, seen }
    run: 'ytch2:run', // shared: when the last refresh began (ms)
    tried: 'ytch2:tried', // this device: named id -> searches made in vain
    upgraded: 'ytch2:upgradeAt', // this device: when the names were last looked for
    migrated: 'ytch2:migrated', // this device: 0.2.54-14's playlists cleaned up
    top: 'ytch2:top', // shared: 0.2.54-15's playlists, made at the bottom of Kaona's folder, put on top once
};
export const REFRESH_MS = 12 * 3600000;
export const UPGRADE_MS = 6 * 3600000;
const TRIES = 3;
// The device's SoundCloud searches today past which the names wait (the rest of the app needs some).
const SC_GUARD = 400;
const isNamed = (id) => String(id || '').startsWith('named:');
const isVideo = (id) => String(id || '').startsWith('yt:');

let current = null;
/** The app's one (made by app.js), for the settings' list. */
export const ytChannels = () => current;

export function createYtChannels({ library, db, kaona = null, platform = {}, isAdmin = null, seed = defaultSeed, toast = () => {}, now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)), gapMs = 700, findMs = 9000, searchCap = 120 } = {}) {
    let ticked = null; // null: never chosen (the administrator: all of the list; anyone else: none)
    let admin = false;
    let custom = [];
    let marks = {};
    let tried = {};
    const status = new Map(); // channel id -> { busy, queued, count, found, error }
    const listeners = new Set();
    const told = (id) => { for (const f of [...listeners]) { try { f(id); } catch { /* gone */ } } };
    const queue = [];
    let working = null;
    let upgrading = null;
    const failedAt = {}; // channel id -> when its last pass failed (not asked again every hour)
    let armedOnce = false;
    let starting = null; // a refresh begun by refreshIfDue, until its queue runs

    const fetchImpl = platform && typeof platform.fetchImpl === 'function' ? platform.fetchImpl : null;
    const viaAccount = () => !!(kaona && typeof kaona.youtubeChannel === 'function' && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
    const canFetch = () => viaAccount() || !!fetchImpl;
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const arr = (v) => (Array.isArray(v) ? v : []);

    async function load() {
        const on = await db.settings.get(KEYS.on, null);
        ticked = Array.isArray(on) ? on.filter((id) => CHANNEL_ID.test(id)) : null;
        custom = arr(await db.settings.get(KEYS.custom, [])).filter((c) => c && CHANNEL_ID.test(c.id));
        marks = obj(await db.settings.get(KEYS.marks, {}));
        tried = obj(await db.settings.get(KEYS.tried, {}));
    }
    /** Whether this account is Kaona's administrator: asked again until it says yes (the account's answer may come later). */
    async function checkAdmin() {
        if (admin || typeof isAdmin !== 'function') return admin;
        let v = false;
        try { v = (await Promise.race([isAdmin(), new Promise((r) => setTimeout(() => r(false), 9000))])) === true; } catch { v = false; }
        if (v && !admin) { admin = true; told(''); }
        return admin;
    }
    const ready = load().catch(() => {}).then(() => checkAdmin()).catch(() => {});

    // Never written until he chooses: a device's default would undo another's choice. Unchosen: the list's own for
    // the administrator, and every channel the account already fills (its mark, kept by the account).
    const tickedIds = () => (ticked === null
        ? [...new Set([...(admin ? seed.map((c) => c.id) : []), ...Object.keys(marks).filter((id) => CHANNEL_ID.test(id))])]
        : ticked);
    // A ticked channel neither in the list nor among his: one of his, named after its playlist (or its id).
    const orphans = () => {
        const known = new Set([...seed, ...custom].map((c) => c && c.id));
        return tickedIds().filter((id) => !known.has(id)).map((id) => {
            const p = library.playlistById ? library.playlistById(playlistIdOf(id)) : null;
            return { id, name: (p && (p.title || p.name)) || id, handle: '', thumb: '' };
        });
    };
    const channels = () => channelList(seed, [...custom, ...orphans()].map((c) => ({ ...c, custom: true })));
    const channelOf = (id) => channels().find((c) => c.id === id) || null;
    const isTicked = (id) => tickedIds().includes(id);
    const markOf = (id) => obj(marks[id]);

    async function getText(url) {
        if (!fetchImpl) throw new Error('no native fetch');
        const r = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/atom+xml, application/xml, text/html;q=0.9, */*;q=0.8', 'Accept-Language': 'en' } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.text();
    }

    /** A channel's uploads, newest first: { channel, entries, whole } (whole: through the account, all it has up to 300). */
    async function uploads(channelId, { max }) {
        if (viaAccount()) {
            try {
                const r = await kaona.youtubeChannel({ id: channelId, max });
                const entries = arr(r && r.videos).map((v) => ({ videoId: v.videoId, title: v.title, published: Number(v.published) || 0, durationMs: Number(v.durationMs) || 0, thumb: v.thumb || '', embeddable: v.embeddable !== false }));
                return { channel: (r && r.channel) || {}, entries, whole: true, complete: !!(r && r.complete) };
            } catch (e) {
                // The account cannot (no key there, a server without the route yet, its day spent): the feed, when
                // this device reads one; the 300 come under at a later pass (planFill).
                if (!fetchImpl) throw e;
            }
        }
        const feed = parseFeed(await getText(FEED_URL(channelId)));
        return { channel: feed.channel, entries: feed.entries, whole: false, complete: false };
    }

    // ----- The playlist ------------------------------------------------------------------------------------
    async function counts(channelId) {
        const pid = playlistIdOf(channelId);
        if (!library.playlistById(pid) || typeof library.playlistItemIds !== 'function') return { count: 0, found: 0 };
        const ids = await library.playlistItemIds(pid).catch(() => []);
        return { count: ids.length, found: ids.filter((x) => !isNamed(x) && !isVideo(x)).length };
    }
    function setStatus(id, patch) {
        status.set(id, { ...(status.get(id) || {}), ...patch });
        told(id);
    }

    /** The upload as a song known by name, its video kept for the last resort: its id, or ''. */
    function nameOf(entry, channelName) {
        const song = uploadSong(entry, channelName);
        if (song.skip) return '';
        const g = library.namedTrack({ title: song.title, artist: song.artist, album: '', cover: entry.thumb || '', durationMs: entry.durationMs || 0, ...(entry.embeddable !== false ? { ytVideo: entry.videoId } : {}) });
        // Armed: played from the playlist (its Play, shuffled, from the queue), it may look for where it plays.
        if (g && typeof library.armNamed === 'function') library.armNamed(g.id);
        return g ? g.id : '';
    }
    const namesOf = (entries, channelName) => [...new Set(entries.map((e) => nameOf(e, channelName)).filter(Boolean))];

    async function fill(channelId) {
        await ready;
        if (!isTicked(channelId) || !canFetch()) return;
        const ch = channelOf(channelId) || { id: channelId, name: channelId };
        setStatus(channelId, { busy: true, error: '' });
        try {
            const mark = markOf(channelId);
            // Once the 300 were read, the next passes ask for the latest 50 (the server reads its 300 at most once
            // in 6 h for every account anyway: a lighter answer); all of them newer: the 300.
            let got = await uploads(channelId, { max: mark.full ? 50 : PLAYLIST_CAP });
            if (got.whole && mark.full && got.entries.length && !got.complete && got.entries.every((e) => e.published > (Number(mark.at) || 0))) got = await uploads(channelId, { max: PLAYLIST_CAP });
            if (!isTicked(channelId)) return; // unticked meanwhile
            const read = got.channel || {};
            if (!seed.some((c) => c.id === channelId) && !custom.some((c) => c.id === channelId) && read.name) {
                // A ticked channel the list does not hold: kept among his, with what the pass read.
                custom = [...custom, { id: channelId, name: read.name, handle: read.handle || '', thumb: read.thumb || '' }];
                await db.settings.set(KEYS.custom, custom);
            }
            const name = ch.name && ch.name !== channelId ? ch.name : read.name || channelId;
            const pid = playlistIdOf(channelId);
            const had = !!library.playlistById(pid);
            if (!had) await library.createPlaylistWithId(pid, name);
            const plan = planFill(got.entries, mark, { whole: got.whole });
            // No mark yet and a playlist there (0.2.54-14's, of the feed's 15): made anew, whole.
            if (had && !marks[channelId] && typeof library.setPlaylistTracks === 'function') {
                await library.setPlaylistTracks(pid, namesOf(plan.top, name).slice(0, PLAYLIST_CAP));
            } else {
                const top = namesOf(plan.top, name);
                const bottom = namesOf(plan.bottom, name);
                if (top.length) await library.addToPlaylist(pid, top, { at: 0 });
                if (bottom.length) await library.addToPlaylist(pid, bottom);
            }
            if (!isTicked(channelId)) return;
            // At most 300: the oldest go.
            const ids = await library.playlistItemIds(pid).catch(() => []);
            for (let k = ids.length - 1; k >= PLAYLIST_CAP; k--) await library.removeFromPlaylist(pid, k);
            marks = { ...marks, [channelId]: plan.mark };
            await db.settings.set(KEYS.marks, marks);
            setStatus(channelId, { busy: false, error: '', ...(await counts(channelId)) });
        } catch (e) {
            failedAt[channelId] = now();
            setStatus(channelId, { busy: false, error: (e && e.message) || String(e) });
        } finally {
            if (status.get(channelId) && status.get(channelId).busy) setStatus(channelId, { busy: false });
        }
    }

    // ----- The names replaced by his songs, in the background -------------------------------------------------
    /** A song of his sources that is truly this one: free first (what the name already plays from), then a search. */
    async function findOwn(t, spend) {
        const song = { artist: t.artist, title: t.title };
        const free = typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null;
        if (free && free.id && free.source !== 'youtube' && strictMatch(free, song)) return free;
        if (!spend()) return undefined; // no search left
        let list = [];
        try {
            list = typeof library.findAlternatives === 'function'
                // Never Spotify's catalogue here (Lucas, 26 Nov.: 120 searches a pass brought Spotify's pause on
                // Kaona's app, « quota de l'app atteint », and the playback stopped): his servers and SoundCloud;
                // a name still looks in Spotify when it plays (library.js namedChain, its answers kept).
                ? await Promise.race([library.findAlternatives(t, { remote: true, spotify: false }), new Promise((r) => setTimeout(() => r([]), findMs))])
                : [];
        } catch { list = []; }
        return (list || []).map((x) => x && x.track).find((x) => x && x.id && x.source !== 'youtube' && !isNamed(x.id) && strictMatch(x, song)) || null;
    }
    const scBusy = () => {
        try {
            const u = typeof library.soundcloudUsage === 'function' ? library.soundcloudUsage() || {} : {};
            return !!u.blocked || (Number(u.search) || 0) >= SC_GUARD;
        } catch { return false; }
    };

    /** The names of the ticked channels looked for, newest first, one channel after the other, within the budget. */
    async function upgrade() {
        if (upgrading) return upgrading;
        upgrading = (async () => {
            await ready;
            let budget = searchCap;
            const spend = () => { if (budget <= 0 || scBusy()) return false; budget--; return true; };
            await db.settings.set(KEYS.upgraded, now()).catch(() => {});
            const lanes = [];
            for (const id of tickedIds()) {
                const pid = playlistIdOf(id);
                if (!library.playlistById(pid)) continue;
                const ids = await library.playlistItemIds(pid).catch(() => []);
                const todo = ids.filter((x) => isNamed(x) && (Number(tried[x]) || 0) < TRIES);
                if (todo.length) lanes.push({ id, pid, todo });
            }
            let dirty = false;
            while (lanes.some((l) => l.todo.length) && budget > 0 && !scBusy()) {
                for (const lane of lanes) {
                    const x = lane.todo.shift();
                    if (!x || !isTicked(lane.id)) continue;
                    const t = library.getTrackSync(x);
                    if (!t || !t.title) continue;
                    const before = budget;
                    const best = await findOwn(t, spend);
                    if (best === undefined) break; // the budget spent
                    if (best) {
                        const ids = await library.playlistItemIds(lane.pid).catch(() => []);
                        const at = ids.indexOf(x);
                        if (at >= 0) {
                            await library.removeFromPlaylist(lane.pid, at);
                            if (!ids.includes(best.id)) await library.addToPlaylist(lane.pid, [best.id], { at });
                        }
                        delete tried[x];
                        setStatus(lane.id, await counts(lane.id));
                    } else tried[x] = (Number(tried[x]) || 0) + 1;
                    dirty = true;
                    if (budget < before) await wait(gapMs);
                }
            }
            if (dirty) {
                // What is no longer in any of the playlists is forgotten.
                const still = new Set();
                for (const id of tickedIds()) for (const x of await library.playlistItemIds(playlistIdOf(id)).catch(() => [])) still.add(x);
                for (const k of Object.keys(tried)) if (!still.has(k)) delete tried[k];
                await db.settings.set(KEYS.tried, tried).catch(() => {});
            }
        })().catch(() => {}).finally(() => { upgrading = null; told(''); });
        return upgrading;
    }

    function enqueue(ids) {
        for (const id of ids) if (!queue.includes(id)) { queue.push(id); setStatus(id, { queued: true }); }
        if (working) return working;
        working = (async () => {
            while (queue.length) {
                const id = queue.shift();
                setStatus(id, { queued: false });
                await fill(id);
                if (queue.length) await wait(gapMs);
            }
            // Every playlist filled first; then the names looked for, every 6 h at most (a channel failing again
            // and again does not spend the budget each hour).
            const looked = Number(await db.settings.get(KEYS.upgraded, 0)) || 0;
            if (now() - looked >= UPGRADE_MS) await upgrade();
        })().finally(() => { working = null; told(''); });
        return working;
    }

    // ----- 0.2.54-14's playlists ---------------------------------------------------------------------------
    async function migrate() {
        if (await db.settings.get(KEYS.migrated, false)) return;
        const lists = library.playlists;
        if (!Array.isArray(lists)) return;
        // Nothing of the account's channels known yet (its settings not pulled): nothing deleted, asked again later.
        if (ticked === null && !Object.keys(marks).length && !custom.length && !seed.length) return;
        const keep = new Set([...channels().map((c) => c.id), ...Object.keys(marks)].map((id) => playlistIdOf(id)));
        for (const p of lists) {
            if (p && String(p.id).startsWith(PLAYLIST_PREFIX) && !keep.has(p.id)) await library.removePlaylist(p.id).catch(() => {});
        }
        await db.settings.set(KEYS.migrated, true);
    }

    // ----- 0.2.54-15's playlists, at the bottom of Kaona's folder --------------------------------------------
    // Made before a new playlist went first: put on top
    // once, in the order they had, the others' places kept. Once for the account (a shared mark: moved since on
    // one device, not put back on another), and only those still at the bottom (after every other playlist of
    // his order, or never in it): ones another device already put on top stay where he puts them.
    async function liftOnce() {
        if (library.offlineNow || typeof library.putKaonaFirst !== 'function') return;
        // Offline the account's order may be older than this device's: later.
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        if (await db.settings.get(KEYS.top, false)) return;
        const lists = library.playlists;
        if (!Array.isArray(lists)) return;
        const ids = lists.map((p) => p && p.id).filter(Boolean);
        const ours = (id) => String(id).startsWith(PLAYLIST_PREFIX);
        if (!ids.some(ours)) return; // none here yet (the account's not pulled): asked again at the next pass
        const kept = await db.settings.get('library:playlistOrder', null).catch(() => null);
        const pos = new Map((Array.isArray(kept) ? kept : []).map((id, i) => [id, i]));
        const here = new Set(ids);
        let lastOther = -1;
        for (const [id, i] of pos) if (here.has(id) && !ours(id) && i > lastOther) lastOther = i;
        const low = ids.filter((id) => ours(id) && (!pos.has(id) || pos.get(id) > lastOther));
        if (low.length) await library.putKaonaFirst(low);
        // The mark once every channel filled (by any device) has its playlist here: the rest, pulled later, too.
        if (tickedIds().filter((id) => marks[id]).every((id) => here.has(playlistIdOf(id)))) await db.settings.set(KEYS.top, true);
    }

    // ----- What the list does ----------------------------------------------------------------------------
    async function setTicked(channelId, on) {
        await ready;
        if (!CHANNEL_ID.test(channelId)) return;
        const was = isTicked(channelId);
        if (on === was) return;
        const cur = tickedIds();
        ticked = on ? [...cur, channelId] : cur.filter((x) => x !== channelId);
        await db.settings.set(KEYS.on, ticked);
        if (on) { enqueue([channelId]); return; }
        await forget(channelId);
    }
    /** A channel unticked (here or on another device): its playlist deleted, its mark forgotten. */
    async function forget(channelId) {
        const qi = queue.indexOf(channelId);
        if (qi >= 0) queue.splice(qi, 1);
        const pid = playlistIdOf(channelId);
        if (library.playlistById(pid)) await library.removePlaylist(pid).catch(() => {});
        if (marks[channelId]) { const { [channelId]: _, ...rest } = marks; marks = rest; await db.settings.set(KEYS.marks, marks).catch(() => {}); }
        status.delete(channelId);
        told(channelId);
    }

    const notFound = () => Object.assign(new Error('notfound'), { code: 'notfound' });
    /** The user's own YouTube Data API key (the fallback's, Réglages), or ''. */
    const userKey = async () => String((await db.settings.get('youtube:key', '').catch(() => '')) || '').trim();
    /**
     * A channel by the official YouTube Data API v3 (channels.list, 1 unit), with the user's own key: by its @handle
     * (forHandle) or its id. null when there is no key; `notfound` when YouTube knows no such channel.
     */
    async function byDataApi(ask) {
        const key = await userKey();
        const doFetch = fetchImpl || (typeof fetch === 'function' ? (...a) => fetch(...a) : null);
        if (!key || !doFetch) return null;
        const u = new URL(YOUTUBE_API + '/channels');
        u.searchParams.set('part', 'snippet');
        if (ask.id) u.searchParams.set('id', ask.id); else u.searchParams.set('forHandle', ask.handle);
        u.searchParams.set('key', key);
        const r = await doFetch(u.href, { method: 'GET', headers: { Accept: 'application/json' } });
        if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
        let body = null;
        try { body = JSON.parse(await r.text()); } catch { body = null; }
        const it = body && Array.isArray(body.items) ? body.items[0] : null;
        if (!it || !CHANNEL_ID.test(it.id || '')) throw notFound();
        const sn = it.snippet || {};
        const th = sn.thumbnails || {};
        const custom = typeof sn.customUrl === 'string' && sn.customUrl.startsWith('@') ? sn.customUrl : '';
        return { id: it.id, name: sn.title || ask.handle || it.id, handle: ask.handle || custom, thumb: (th.default || th.medium || {}).url || '' };
    }

    /**
     * « Ajouter une chaîne »: an address (/@handle, /channel/UC…), a @handle or a channel id (UC…); the channel found,
     * added and ticked. Found through the account, else by the official YouTube Data API with the user's own key, else
     * (an id only) by the channel's public feed. No page of YouTube is ever read: a @handle with neither the account
     * nor a key is refused with `code: 'handle'` (paste the channel's id instead).
     */
    async function addChannel(input) {
        await ready;
        const ask = parseChannelInput(input);
        if (!ask) throw Object.assign(new Error('bad'), { code: 'bad' });
        const hasKey = !!(await userKey());
        if (!canFetch() && !hasKey) throw Object.assign(new Error('offline'), { code: 'unavailable' });
        let found = null;
        let accountSaid = null; // the account's error, when it answered
        if (viaAccount()) {
            // Through the account: the channel by its handle or id (never a search by name).
            let r = null;
            try { r = await kaona.youtubeChannel({ ...(ask.id ? { id: ask.id } : { handle: ask.handle }), max: PLAYLIST_CAP }); } catch (e) { accountSaid = e || new Error('account'); }
            if (r && r.channel && CHANNEL_ID.test(r.channel.id || '')) found = { id: r.channel.id, name: r.channel.name || ask.handle || r.channel.id, handle: r.channel.handle || ask.handle || '', thumb: r.channel.thumb || '' };
        }
        if (!found && hasKey) {
            try { found = await byDataApi(ask); } catch (e) { if (!ask.id || !fetchImpl) throw e && e.code === 'notfound' ? e : (e && e.status === 404 ? notFound() : e); }
        }
        if (!found && ask.id) {
            if (!fetchImpl) throw accountSaid && accountSaid.status !== 404 ? accountSaid : notFound();
            const feed = parseFeed(await getText(FEED_URL(ask.id)).catch(() => ''));
            if (!feed.channel.name) throw notFound();
            found = { id: ask.id, name: feed.channel.name, handle: '', thumb: '' };
        } else if (!found) {
            // A @handle the account did not find: not found. Without the account nor a key: its id is asked for.
            if (accountSaid) throw accountSaid.status === 404 ? notFound() : accountSaid;
            if (viaAccount()) throw notFound();
            throw Object.assign(new Error('handle'), { code: 'handle' });
        }
        if (!seed.some((c) => c.id === found.id) && !custom.some((c) => c.id === found.id)) {
            custom = [...custom, found];
            await db.settings.set(KEYS.custom, custom);
        }
        await setTicked(found.id, true);
        return found;
    }
    /** A channel he added, taken off the list (unticked first). */
    async function removeChannel(channelId) {
        await setTicked(channelId, false);
        custom = custom.filter((c) => c.id !== channelId);
        await db.settings.set(KEYS.custom, custom);
        told(channelId);
    }

    /** « Mettre à jour », and at start when the last refresh (any device's) is 12 h old. */
    async function refresh() {
        await ready;
        await checkAdmin();
        if (!canFetch()) return;
        await migrate().catch(() => {});
        if (!tickedIds().length) return;
        await db.settings.set(KEYS.run, now());
        return enqueue([...tickedIds()]);
    }
    /** The names of the channels' playlists armed (a session's first look): any way they are played, they look. */
    async function armNames() {
        if (armedOnce || typeof library.armNamed !== 'function') return;
        armedOnce = true;
        for (const id of tickedIds()) {
            const pid = playlistIdOf(id);
            if (!library.playlistById(pid)) continue;
            for (const x of await library.playlistItemIds(pid).catch(() => [])) if (isNamed(x)) library.armNamed(x);
        }
    }

    /** Once an hour: the uploads every 12 h (any device's), the names every 6 h (this device's). */
    async function refreshIfDue() {
        await ready;
        await checkAdmin();
        await armNames().catch(() => {});
        await liftOnce().catch(() => {});
        if (!canFetch() || !tickedIds().length) return false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
        const last = Number(await db.settings.get(KEYS.run, 0)) || 0;
        // Never filled here (a first start, an update): at once.
        const unfilled = tickedIds().some((id) => !marks[id] && !(failedAt[id] && now() - failedAt[id] < 3 * 3600000));
        if (unfilled || now() - last >= REFRESH_MS) { starting = refresh().catch(() => {}).finally(() => { starting = null; }); return true; }
        const looked = Number(await db.settings.get(KEYS.upgraded, 0)) || 0;
        if (!working && now() - looked >= UPGRADE_MS) { upgrade(); return true; }
        return false;
    }

    /** The account's values changed (another device): channels unticked there lose their playlist here too. */
    async function reload() {
        const before = new Set(tickedIds());
        await load();
        const after = new Set(tickedIds());
        for (const id of before) if (!after.has(id)) await forget(id);
        told('');
    }

    /** A row's line: { busy, queued, count, found, error }; the counts worked out once when unknown. */
    function statusOf(channelId) {
        const s = status.get(channelId);
        if (!s && isTicked(channelId)) {
            status.set(channelId, {});
            counts(channelId).then((c) => setStatus(channelId, c)).catch(() => {});
        }
        return s || {};
    }

    const api = {
        ready, channels, isTicked, ticked: () => [...tickedIds()], setTicked, addChannel, removeChannel,
        refresh, refreshIfDue, reload, statusOf, canFetch, viaAccount, busy: () => !!working || !!upgrading || !!starting, fill, upgrade, migrate, armNames,
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    };
    current = api;
    return api;
}
