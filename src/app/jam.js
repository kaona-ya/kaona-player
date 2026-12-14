// Jam Kaona (docs/JAM-KAONA.md), the host's side: a jukebox for a party.
// This device (the TV, side Musique) opens a room on kaona-api (src/jam.js)
// with the token of kaona-api's own Jellyfin server, which kaona-api keeps for the room's
// life and never hands to a guest; no Kaona ID is needed (the TV's Music is
// not signed in, on purpose). Its QR code (jam-qr.js, jam-view.js) opens the
// guests' page; every few seconds this side tells kaona-api what plays, its
// queue (who added what) and what its list plays after, and takes the songs
// the guests added: each one found on that Jellyfin (library.playerTrack)
// and put at the end of the player's queue (« À suivre »), where the host
// moves or removes it as any other. The host also pauses the additions,
// renews the QR code, sends a guest away and ends the Jam.
//
// The room's own token stays on this device for the page's life only
// (sessionStorage: a layout of the TV changed reloads the page, the Jam goes
// on); the app closed, the Jam ends on kaona-api after ten minutes without news.

import { t as tr } from './i18n.js';
import { isNasServer, keepNas, keptNas, notNas, PROBE_TOKEN } from './nas-probe.js';

const SYNC_MS = 3000;
const SOON_MS = 400;
const QUEUE_MAX = 100;
const NEXT_MAX = 5;
const LOST_AFTER = 3; // syncs lost in a row before the host is told
const KEEP_KEY = 'kaona:jam:room';
const ITEM = /^[0-9a-f]{32}$/i;
// The Jellyfin picture of a song, in its cover's address (sources/jellyfin.js coverUrl).
const PICTURE = /\/Items\/([0-9a-f]{32})\/Images\/Primary/i;

const clean = (v, n = 60) => (typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, n) : '');
const idOf = (x) => (x && typeof x === 'object' ? x.id : x);

const pageStore = () => {
    try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null; } catch { return null; }
};
const deviceStore = () => {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};

// Only the token of kaona-api's own Jellyfin goes to kaona-api, never a friend's (no Jellyfin's
// token is tried in turn until one is accepted): nas-probe.js says which server it is first.
export const JAM_PROBE_TOKEN = PROBE_TOKEN;

export function createJam({ library, kaona, getPlayer, toast = () => {}, log = () => {}, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = (h) => clearTimeout(h), store = pageStore(), device = deviceStore() }) {
    let room = null; // { roomId, hostToken, key, link, expiresAt, serverId, after, open, guests, by, fails }
    let starting = null;
    let error = '';
    let timer = null;
    let dueAt = 0;
    let busy = false;
    let again = false;
    let unsub = null;
    let lastSig = '';
    const listeners = new Set();

    const supported = () => !!(kaona && kaona.baseUrl && typeof kaona.jamOpen === 'function');
    const jellyfins = () => (library.servers || []).filter((s) => s && s.kind === 'jellyfin');

    function status() {
        return {
            on: !!room,
            starting: !!starting,
            error,
            link: room ? room.link : '',
            guests: room ? room.guests.slice() : [],
            open: room ? room.open : true,
            expiresAt: room ? room.expiresAt : 0,
        };
    }
    function tell() {
        const s = status();
        for (const f of listeners) {
            try { f(s); } catch { /* a listener */ }
        }
    }

    // The room kept for the page's life (a reload of the TV's page, not the app closed).
    function keep() {
        if (!store) return;
        try {
            if (!room) store.removeItem(KEEP_KEY);
            else store.setItem(KEEP_KEY, JSON.stringify({ ...room, guests: [], fails: 0, by: [...room.by.entries()] }));
        } catch { /* full, private */ }
    }
    function listen() {
        const p = getPlayer();
        if (!unsub && p && typeof p.on === 'function') unsub = p.on(onPlayer);
        return p;
    }

    function schedule(ms) {
        clearTimer(timer);
        dueAt = Date.now() + ms;
        timer = setTimer(() => { sync(); }, ms);
    }
    // Something changed here (a song, play or pause, the queue): kaona-api hears it soon.
    function soon() {
        if (!room) return;
        if (busy) { again = true; return; }
        if (!timer || dueAt - Date.now() > SOON_MS) schedule(SOON_MS);
    }
    // The player tells of every change; only what the guests see counts.
    function onPlayer() {
        const p = getPlayer();
        if (!room || !p) return;
        const st = p.state() || {};
        const q = p.queue() || {};
        const sig = [st.track, !!st.playing, (q.user || q.queue || []).map(idOf).join(','), (q.next || q.upNext || []).slice(0, NEXT_MAX).map(idOf).join(',')].join('|');
        if (sig === lastSig) return;
        lastSig = sig;
        soon();
    }

    async function start() {
        if (room) return status();
        if (starting) return starting;
        error = '';
        starting = (async () => {
            if (!supported()) throw new Error(tr('jam.noServer'));
            const list = jellyfins();
            if (!list.length) throw new Error(tr('jam.needsJellyfin'));
            let last = null;
            const candidates = [];
            for (const s of list) {
                const c = library.clientOf(s.id);
                if (!c || !c.token || typeof c.serverId !== 'function') continue;
                let sid = '';
                try { sid = String(await c.serverId() || '').toLowerCase(); } catch { sid = ''; }
                if (sid) candidates.push({ s, c, sid });
            }
            // The one kept on this device: asked first, without a question. Each other one asked about without its token.
            const kept = keptNas(device);
            candidates.sort((a, b) => (b.sid === kept) - (a.sid === kept));
            let nas = null;
            for (const x of candidates) {
                try {
                    if (await isNasServer(x.sid, (token) => kaona.jamOpen({ serverId: x.sid, token }), device)) { nas = x; last = null; break; }
                } catch (e) { last = e; break; }
            }
            if (nas) {
                try {
                    const r = await kaona.jamOpen({ serverId: nas.sid, token: nas.c.token });
                    room = { roomId: r.roomId, hostToken: r.hostToken, key: r.key, link: r.link, expiresAt: r.expiresAt || 0, serverId: nas.s.id, after: 0, open: true, guests: [], by: new Map(), fails: 0 };
                    keepNas(device, nas.sid);
                } catch (e) {
                    last = e;
                    // No longer kaona-api's (a Jellyfin set up again): forgotten, asked about next time.
                    if (notNas(e)) keepNas(device, '');
                }
            }
            // A kaona-api that does not know the Jam yet (its route unknown): it must be updated.
            if (!room && last && last.status === 404) throw new Error(tr('jam.notDeployed'));
            if (!room) throw new Error((last && last.message) || tr('jam.needsJellyfin'));
            log('jam : ouverte');
            keep();
            lastSig = '';
            await sync();
            return status();
        })();
        tell();
        try {
            return await starting;
        } catch (e) {
            error = (e && e.message) || tr('jam.impossible');
            throw e;
        } finally {
            starting = null;
            tell();
        }
    }

    // A song as the guests see it: its title, its artist, and when it comes
    // from kaona-api's Jellyfin its id and its picture's (shown through kaona-api).
    function describe(r, id, data) {
        const t = library.getTrackSync(id) || data || null;
        if (!t || !t.title) return null;
        const own = t.source === 'sub' && !t.service && t.serverId === r.serverId && ITEM.test(String(t.subId || '')) ? String(t.subId).toLowerCase() : null;
        const pic = own ? PICTURE.exec(String(t.cover || '')) : null;
        return {
            itemId: own,
            img: pic ? pic[1].toLowerCase() : own,
            title: String(t.title).slice(0, 200),
            artist: String(t.artist || '').slice(0, 200),
            album: String(t.album || '').slice(0, 200),
            durationMs: Math.round(Number(t.durationMs) || Number(t.duration || 0) * 1000) || 0,
        };
    }

    // What kaona-api keeps for the guests: the song now, the queue (who added what), the list after.
    function snapshot(r) {
        const p = getPlayer();
        const st = (p && p.state()) || {};
        const q = (p && p.queue()) || {};
        const user = (q.user || q.queue || []).map(idOf).filter(Boolean).slice(0, QUEUE_MAX);
        // Who added a song is forgotten once it has played or left the queue.
        const keep = new Set(user);
        if (st.track) keep.add(st.track);
        for (const k of [...r.by.keys()]) if (!keep.has(k)) r.by.delete(k);
        const now = st.track ? describe(r, st.track, st.trackData) : null;
        return {
            open: r.open,
            after: r.after,
            current: now ? {
                ...now,
                durationMs: Math.round((st.duration || 0) * 1000) || now.durationMs,
                positionMs: Math.round(((p && typeof p.time === 'function' ? p.time() : st.time) || 0) * 1000),
                playing: !!st.playing,
            } : null,
            queue: user.map((id) => {
                const e = describe(r, id);
                const b = r.by.get(id);
                return e && b && b.by ? { ...e, by: b.by } : e;
            }).filter(Boolean),
            next: (q.next || q.upNext || []).map(idOf).filter(Boolean).slice(0, NEXT_MAX).map((id) => describe(r, id)).filter(Boolean),
        };
    }

    // The guests' songs: found on kaona-api's Jellyfin, at the end of the queue. Each one once.
    async function take(r, adds) {
        const p = getPlayer();
        for (const a of adds) {
            if (!a || !Number.isSafeInteger(a.id) || a.id <= r.after) continue;
            r.after = a.id;
            again = true;
            const item = typeof a.itemId === 'string' && ITEM.test(a.itemId) ? a.itemId.toLowerCase() : '';
            if (!item || !p) continue;
            const id = `sub:${r.serverId}:${item}`;
            try {
                if (!library.getTrackSync(id)) await library.playerTrack(id);
            } catch (e) {
                log('jam : titre introuvable sur le serveur (' + ((e && e.message) || e) + ')');
                continue;
            }
            if (room !== r) return;
            const q = p.queue() || {};
            if ((q.user || q.queue || []).map(idOf).includes(id)) continue;
            if (!p.addToQueue([id])) continue;
            const name = clean(a.byName, 24);
            r.by.set(id, { by: typeof a.by === 'string' ? a.by : '', name });
            toast(tr('jam.added', { name: name || tr('jam.aGuest'), title: clean(a.title, 120) || '…' }), 4000);
        }
    }

    async function sync() {
        clearTimer(timer);
        timer = null;
        dueAt = 0;
        const r = room;
        if (!r) return;
        if (busy) { again = true; return; }
        // No player yet (the page starting again): nothing to say, nothing to take.
        if (!listen()) { schedule(SOON_MS); return; }
        busy = true;
        try {
            const res = (await kaona.jamSync(r.roomId, r.hostToken, snapshot(r))) || {};
            if (room !== r) return;
            r.fails = 0;
            if (Array.isArray(res.guests)) r.guests = res.guests.filter((g) => g && typeof g.id === 'string').map((g) => ({ id: g.id, name: clean(g.name, 24), here: !!g.here }));
            if (res.expiresAt) r.expiresAt = res.expiresAt;
            await take(r, Array.isArray(res.adds) ? res.adds : []);
            keep();
        } catch (e) {
            if (room !== r) return;
            // Over on kaona-api (ten minutes without news, the server restarted, eight hours).
            if (e && e.status === 404) { end(tr('jam.ended')); return; }
            if (++r.fails === LOST_AFTER) toast(tr('jam.lost'), 5000);
        } finally {
            busy = false;
            if (room === r) {
                const soonAgain = again;
                again = false;
                schedule(soonAgain ? SOON_MS : SYNC_MS);
                tell();
            }
        }
    }

    function end(message) {
        room = null;
        keep();
        clearTimer(timer);
        timer = null;
        if (unsub) { unsub(); unsub = null; }
        if (message) toast(message, 5000);
        tell();
    }

    async function stop() {
        const r = room;
        if (!r) return;
        end('');
        log('jam : arrêtée');
        await kaona.jamClose(r.roomId, r.hostToken).catch(() => {});
    }

    // ----- the host's hand (jam-view.js) -----------------------------------------

    /** The queue as the panel shows it: the player's « À suivre », who added what. */
    function rows() {
        const p = getPlayer();
        const q = (p && p.queue()) || {};
        return (q.user || q.queue || []).map(idOf).filter(Boolean).map((id, index) => {
            const t = library.getTrackSync(id) || (p && typeof p.getTrack === 'function' ? p.getTrack(id) : null) || {};
            const b = room ? room.by.get(id) : null;
            return { index, id, title: t.title || '', artist: t.artist || '', cover: t.cover || '', by: b ? b.name : '' };
        });
    }
    /** The song playing, who added it if a guest did. */
    function playing() {
        const p = getPlayer();
        const st = (p && p.state()) || {};
        if (!st.track) return null;
        const t = library.getTrackSync(st.track) || st.trackData || {};
        const b = room ? room.by.get(st.track) : null;
        return { id: st.track, title: t.title || '', artist: t.artist || '', cover: t.cover || '', by: b ? b.name : '', playing: !!st.playing };
    }
    function move(index, delta) {
        const p = getPlayer();
        if (!p || typeof p.moveInQueue !== 'function') return false;
        const ok = p.moveInQueue(index, index + delta);
        if (ok) soon();
        return ok;
    }
    function remove(index) {
        const p = getPlayer();
        if (!p || typeof p.removeFromQueue !== 'function') return false;
        const ok = p.removeFromQueue(index);
        if (ok) soon();
        return ok;
    }
    function setOpen(v) {
        if (!room) return;
        room.open = !!v;
        tell();
        schedule(0);
    }
    async function newQr() {
        const r = room;
        if (!r) return;
        const res = await kaona.jamNewKey(r.roomId, r.hostToken);
        if (room !== r || !res || !res.link) return;
        r.key = res.key;
        r.link = res.link;
        keep();
        tell();
    }
    async function removeGuest(guestId) {
        const r = room;
        if (!r) return;
        const res = await kaona.jamRemoveGuest(r.roomId, r.hostToken, guestId);
        if (room !== r) return;
        if (res && res.link) { r.key = res.key; r.link = res.link; }
        r.guests = r.guests.filter((g) => g.id !== guestId);
        keep();
        tell();
    }

    /** The Jam of this page before a reload (sessionStorage): on again, if kaona-api still has it. */
    function resume() {
        if (room || !store) return false;
        let kept = null;
        try { kept = JSON.parse(store.getItem(KEEP_KEY) || 'null'); } catch { kept = null; }
        if (!kept || typeof kept.roomId !== 'string' || typeof kept.hostToken !== 'string' || typeof kept.link !== 'string' || typeof kept.serverId !== 'string') return false;
        room = {
            roomId: kept.roomId, hostToken: kept.hostToken, key: String(kept.key || ''), link: kept.link, expiresAt: Number(kept.expiresAt) || 0,
            serverId: kept.serverId, after: Number.isSafeInteger(kept.after) ? kept.after : 0, open: kept.open !== false, guests: [], fails: 0,
            by: new Map(Array.isArray(kept.by) ? kept.by.filter((x) => Array.isArray(x) && typeof x[0] === 'string' && x[1] && typeof x[1] === 'object') : []),
        };
        log('jam : reprise après rechargement');
        lastSig = '';
        tell();
        schedule(SOON_MS);
        return true;
    }

    return {
        start, stop, resume, rows, playing, move, remove, setOpen, newQr, removeGuest,
        /** A Jam can start here: kaona-api is the real one. Its Jellyfin is checked at start(). */
        get supported() { return supported(); },
        get status() { return status(); },
        get on() { return !!room; },
        onChange(f) { listeners.add(f); return () => listeners.delete(f); },
        // For the tests: one round now.
        sync,
    };
}
