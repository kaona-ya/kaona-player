// « Écouter ensemble »: a friend hears what plays here, in step, by a link
// the friend opens in Kaona Music (kaona://ensemble/<room>#<token>): on the
// iPhone, Android and the desktop app (Windows, macOS). SharePlay stays in
// the engine (KaonaTogether.swift) but is not offered any more (Lucas,
// 3 Nov.: outside a FaceTime call its sheet showed nothing). The friend's phone never gets this
// device's Jellyfin key: kaona-api opens a listening room (kaona-api
// src/together.js) that keeps the key in memory and lets the guest stream
// only the songs shared there, for that session. KaonaTogether.swift runs
// SharePlay itself; this side, the host's:
//
//   start()  the room (the song now and the next ones), then the activity;
//   at each change of song, play, pause or position: the songs shared, then
//     the state (song, position, playing) to everyone;
//   stop()   the activity ends, the room closes (the guest's links stop).
//
// Only the songs of kaona-api's Jellyfin travel; another song (SoundCloud,
// Spotify, a file of this device) pauses the guests, with a word saying why
// (while Spotify is strict, spotify-strict.js, its song is not named to them).
// The guest's side is the engine's: this page only shows it (`status`).
//
// By a link (Android, the desktop), no engine in between: the host sends its state to
// kaona-api (PUT …/state, at each change and every few seconds); the guest's
// page reads it every two seconds and plays the same song from the room
// (…/stream/<item>?t=), at the same place: a song `together:<item>`, outside
// the library and the listens.

import { t as tr } from './i18n.js';
import { isBuildNas, BUILD_NAS_ID } from './nas-probe.js';
import { strictTrack } from './spotify-strict.js';
import { LINK_SCHEMES } from '../config/brand.js';

const AHEAD = 10;
const BEAT_MS = 5000;
const GUEST_TICK_MS = 2000;
const DRIFT_S = 2.5;    // further from the host than that: the guest seeks
const GUEST_FAILS = 15; // so many reads lost in a row (30 s): the host is gone
const PREFIX = 'together:';
// The schemes only this app's builds declare: `kaona` alone is Kaona Music's too.
const PLAYER_SCHEMES = LINK_SCHEMES.filter((s) => s !== 'kaona');
// A link to a room: https://…/ensemble/<room>#<token>, or kaoluplayer://ensemble/<room>#<token>
// (its older schemes still open: config/brand.js).
const LINK = new RegExp(`(?:(?:${LINK_SCHEMES.join('|')})://ensemble/|/ensemble/)([A-Za-z0-9_-]{16,40})#([A-Za-z0-9_-]{20,80})`);

export const parseTogetherLink = (text) => {
    const m = LINK.exec(String(text || ''));
    return m ? { roomId: m[1], token: m[2] } : null;
};

// This page is the Music side of Kaolu Player (player/shell.js): asked when the
// invitation is written, the page can start before the shell's module.
const inKaonaPlayer = () => { try { return typeof window !== 'undefined' && window.parent !== window && !!window.parent.kaonaPlayer; } catch { return false; } };

// `askJoin()` → Promise<boolean>: a link opened from elsewhere (kaona://ensemble, kaonaplayer://, a page, a share)
// asks before it pauses what plays and follows someone else's room; a link pasted in the
// devices menu by the user is its own answer ({ asked: true }).
// `nasId`: the Id of kaona-api's Jellyfin, named by the build (nas-probe.js).
export function createTogether({ library, kaona, platform, getPlayer, toast = () => {}, log = () => {}, inPlayer = inKaonaPlayer, nasId = BUILD_NAS_ID, askJoin = null }) {
    let room = null;       // { roomId, serverId, shared: Set, link, player }  (link: the guests' link, Android)
    let guest = null;      // { roomId, token, gid, timer, fails, started, item }  (a guest by a link)
    let status = null;     // { role, count, title, artist, cover, playing, shareable }
    let unsub = null;
    let beat = null;
    let lastSig = '';
    const listeners = new Set();
    const tell = () => { for (const f of listeners) { try { f(status); } catch { /* listener */ } } };

    const sharePlay = () => false;
    const byLink = () => (platform.os === 'android' || platform.os === 'ios' || (platform.kind === 'tauri' && !platform.mobile)) && !!kaona.baseUrl && typeof kaona.togetherState === 'function';
    // The phones' share sheet (KaonaAudio "share-text", the iPhone's KaonaShare).
    // The desktop shows the link with a « Copier » button (devices-menu.js):
    // no share sheet there, and a page may write the clipboard only on a click.
    const shareSheet = () => (platform.os === 'android' || (platform.os === 'ios' && !!platform.nativeAudio)) && typeof platform.audioCommand === 'function';
    const available = () => (sharePlay() || byLink()) && typeof kaona.togetherOpen === 'function' && kaona.isSignedIn();

    // The Jellyfin song behind a track (its own, or the copy it plays from).
    function itemOf(id, serverId) {
        const t = library.getTrackSync(id);
        if (!t) return null;
        const alt = t.source === 'sub' ? null : (typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null);
        const x = t.source === 'sub' && !t.service ? t : alt && alt.source === 'sub' && !alt.service ? alt : null;
        if (!x || x.serverId !== serverId || !/^[0-9a-f]{32}$/i.test(String(x.subId || ''))) return null;
        return String(x.subId).toLowerCase();
    }

    function upcoming(p) {
        const q = p.queue();
        return [...(q.user || q.queue || []), ...(q.next || q.upNext || [])].map((x) => (x && typeof x === 'object' ? x.id : x)).filter(Boolean).slice(0, AHEAD);
    }

    async function start() {
        if (!available()) throw new Error(tr(platform.os === 'ios' && !byLink() ? 'together.needsIphone' : 'together.needsAccount'));
        if (guest) leaveGuest();
        const p = getPlayer();
        const st = p && p.state();
        if (!st || !st.track) throw new Error(tr('together.startTrackFirst'));
        // kaona-api's Jellyfin: the one the song plays from.
        const t = library.getTrackSync(st.track);
        const alt = t && t.source !== 'sub' && typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null;
        const own = t && t.source === 'sub' && !t.service ? t : alt;
        const server = own && library.serverById(own.serverId);
        const client = server && server.kind === 'jellyfin' ? library.clientOf(server.id) : null;
        if (!client || typeof client.serverId !== 'function' || !client.token) throw new Error(tr('together.needsJellyfin'));
        const jfId = await client.serverId();
        const tracks = [st.track, ...upcoming(p)].map((id) => itemOf(id, server.id)).filter(Boolean);
        // Only the token of kaona-api's Jellyfin goes to kaona-api: another server is refused here (nas-probe.js).
        if (!isBuildNas(jfId, nasId)) throw new Error(tr('together.needsJellyfin'));
        const r = await kaona.togetherOpen({ serverId: jfId, token: client.token, tracks });
        // `schemes`: the apps the link's page hands the link to, as kaona-api says them (one that
        // does not say opens kaona:// only, Kaona Music's).
        room = { roomId: r.roomId, serverId: server.id, shared: new Set(tracks), link: null, player: Array.isArray(r.schemes) && r.schemes.some((s) => PLAYER_SCHEMES.includes(s)) };
        if (sharePlay()) {
            log('ensemble : salle ouverte, ' + tracks.length + ' titre(s) partagé(s), SharePlay demandé à l’iPhone');
            platform.audioCommand('together-start', { roomId: String(r.roomId || ''), guestToken: String(r.guestToken || ''), apiBase: String(kaona.baseUrl || ''), title: String((st.ctx && st.ctx.title) || tr('together.defaultTitle')) });
        } else {
            // The link: the token after the #, never in a server's log.
            room.link = `${kaona.baseUrl}/ensemble/${r.roomId}#${r.guestToken}`;
            status = { role: 'host', count: 0, title: '', artist: '', cover: '', playing: false, shareable: true };
            log('ensemble : salle ouverte, ' + tracks.length + ' titre(s) partagé(s), lien à partager');
            if (shareSheet()) shareLink();
            tell();
        }
        lastSig = '';
        if (!unsub) unsub = p.on(() => push().catch(() => {}));
        clearInterval(beat);
        beat = setInterval(() => { lastSig = ''; push().catch(() => {}); }, BEAT_MS);
        await push();
    }

    // The songs shared before they play, then the state to everyone.
    async function push() {
        if (!room) return;
        const p = getPlayer();
        const st = p && p.state();
        if (!st) return;
        const item = st.track ? itemOf(st.track, room.serverId) : null;
        const fresh = [st.track, ...upcoming(p)].map((id) => itemOf(id, room.serverId)).filter((x) => x && !room.shared.has(x));
        if (fresh.length) {
            await kaona.togetherShare(room.roomId, fresh).catch((e) => log('ensemble : partage refusé (' + (e.message || e) + ')'));
            for (const x of fresh) room.shared.add(x);
        }
        const unsaid = !item && (strictTrack(st.trackData) || strictTrack(library.getTrackSync(st.track)));
        const t = (!unsaid && st.trackData) || {};
        const positionMs = unsaid ? 0 : Math.round((p.time ? p.time() : st.time || 0) * 1000);
        const durationMs = unsaid ? 0 : Math.round((st.duration || 0) * 1000);
        // A change, or the heartbeat: not each tick of the clock.
        const sig = [item, t.title, !!st.playing, Math.round(positionMs / 3000)].join('|');
        if (sig === lastSig) return;
        lastSig = sig;
        if (room.link) {
            // By a link: kaona-api keeps it for the guests, and says how many listen.
            const r = await kaona.togetherState(room.roomId, {
                itemId: item, title: t.title || '', artist: t.artist || '', album: t.album || '',
                durationMs, positionMs, playing: !!st.playing,
            }).catch((e) => { log('ensemble : état refusé (' + (e.message || e) + ')'); return null; });
            if (r && room && status && typeof r.count === 'number' && r.count !== status.count) {
                if (r.count > status.count) toast(tr('together.listeningWithYou', { n: r.count }), 3000);
                status.count = r.count;
                tell();
            }
            return;
        }
        platform.audioCommand('together-state', {
            itemId: item, title: t.title || '', artist: t.artist || '', album: t.album || '',
            durationMs, positionMs, playing: !!st.playing,
        });
    }

    async function stop() {
        const r = room;
        room = null;
        clearInterval(beat);
        beat = null;
        if (unsub) { unsub(); unsub = null; }
        if (!r || !r.link) platform.audioCommand('together-stop', {});
        if (r) await kaona.togetherClose(r.roomId).catch(() => {});
        status = null;
        tell();
    }

    // The link, to a friend: Android's share sheet (KaonaAudio "share-text"),
    // elsewhere the clipboard (called from a click).
    function shareLink() {
        if (!room || !room.link) return;
        // The app the friend is told about: the one this is, once the link's page opens it
        // (room.player). Until then the page opens Kaona Music, and the invitation says so.
        const text = tr(inPlayer() && room.player ? 'together.invitePlayer' : 'together.invite', { url: room.link });
        if (shareSheet()) platform.audioCommand('share-text', { text, title: tr('together.defaultTitle') });
        else if (navigator.clipboard) navigator.clipboard.writeText(room.link).then(() => toast(tr('together.linkCopied'), 3000), () => toast(tr('together.copyFailed'), 4000));
    }

    // ----- a guest, by a link -------------------------------------------------

    // The room's song, for the player: streamed from kaona-api, never the library's.
    const guestUrl = (g, what, item) => `${kaona.baseUrl}/v1/together/rooms/${encodeURIComponent(g.roomId)}/${what}/${item}?t=${encodeURIComponent(g.token)}`;
    const tracks = new Map(); // together:<item> -> the player's track
    function guestTrack(g, s) {
        const id = PREFIX + s.itemId;
        const t = {
            id, title: s.title || '', artist: s.artist || '', album: s.album || '',
            cover: guestUrl(g, 'cover', s.itemId), duration: (s.durationMs || 0) / 1000,
            streamUrl: guestUrl(g, 'stream', s.itemId),
        };
        tracks.clear();
        tracks.set(id, t);
        return t;
    }

    // A link opened (MainActivity, share.js): true when it was one. Nothing paused nor followed before the yes.
    function join(text, { asked = false } = {}) {
        const l = parseTogetherLink(text);
        if (!l) return false;
        if (!kaona.baseUrl || typeof kaona.togetherGuestState !== 'function') { toast(tr('together.error', { msg: tr('together.impossible') }), 5000); return true; }
        if (guest && guest.roomId === l.roomId) return true;
        if (!asked && typeof askJoin === 'function') {
            Promise.resolve().then(() => askJoin()).then((ok) => { if (ok) enter(l); }, () => {});
            return true;
        }
        enter(l);
        return true;
    }

    function enter(l) {
        if (guest && guest.roomId === l.roomId) return;
        if (room) stop().catch(() => {});
        if (guest) leaveGuest(false);
        const gid = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
        guest = { roomId: l.roomId, token: l.token, gid, timer: null, fails: 0, started: false, item: null };
        status = { role: 'guest', count: 0, title: '', artist: '', cover: '', playing: false, shareable: true };
        log('ensemble : lien ouvert, salle ' + l.roomId.slice(0, 6) + '…');
        const p = getPlayer();
        if (p && p.state().playing) p.pause();
        toast(tr('together.joinedGuest'), 4000);
        tell();
        guestTick();
    }

    async function guestTick() {
        const g = guest;
        if (!g) return;
        clearTimeout(g.timer);
        const t0 = Date.now();
        let r = null;
        try {
            r = await kaona.togetherGuestState(g.roomId, g.token, g.gid);
            g.fails = 0;
        } catch (e) {
            if (guest !== g) return;
            if (e && e.status === 404) { endGuest(tr('together.ended')); return; }
            if (++g.fails >= GUEST_FAILS) { endGuest(tr('together.lost')); return; }
        }
        if (guest !== g) return;
        if (r) follow(g, r, Date.now() - t0);
        g.timer = setTimeout(guestTick, GUEST_TICK_MS);
    }

    // The host's song, at the host's place, playing or not.
    function follow(g, r, rtt) {
        const p = getPlayer();
        const s = r.state;
        const st = p ? p.state() : {};
        // Something else chosen here: this phone leaves the session.
        if (g.started && st.track && !String(st.track).startsWith(PREFIX)) { endGuest(tr('together.leftGuest')); return; }
        Object.assign(status, {
            count: Math.max(0, (r.count || 1) - 1),
            title: (s && s.title) || '', artist: (s && s.artist) || '',
            cover: s && s.itemId ? guestUrl(g, 'cover', s.itemId) : '',
            playing: !!(s && s.playing), shareable: !s || !!s.itemId,
        });
        tell();
        if (!p || !s) return;
        if (!s.itemId) { if (st.playing) p.pause(); return; }
        // Where the host is now: its place when it said it, and the time since.
        const elapsed = s.playing ? Math.max(0, (r.now || 0) - (s.at || 0)) + rtt / 2 : 0;
        // Never past the end (a host's clock ahead, a song that ended there).
        const end = s.durationMs ? s.durationMs / 1000 - 1 : Infinity;
        const target = Math.max(0, Math.min((s.positionMs + elapsed) / 1000, end));
        if (st.track !== PREFIX + s.itemId) {
            g.started = true;
            g.item = s.itemId;
            p.playTracks([guestTrack(g, s)], 0, 'together', tr('together.defaultTitle'));
            // The place, once the song is there; then a pause if the host is paused.
            setTimeout(() => {
                if (guest !== g || p.state().track !== PREFIX + s.itemId) return;
                if (target > 1) p.seek(target + GUEST_TICK_MS / 2000);
                if (!s.playing) p.pause();
            }, 800);
            return;
        }
        const here = typeof p.time === 'function' ? p.time() : st.time || 0;
        if (s.playing && Math.abs(here - target) > DRIFT_S) p.seek(target);
        if (!s.playing && Math.abs(here - target) > DRIFT_S) p.seek(target);
        if (s.playing && !st.playing) p.play();
        if (!s.playing && st.playing) p.pause();
    }

    function endGuest(message) {
        const g = guest;
        guest = null;
        if (g) clearTimeout(g.timer);
        const p = getPlayer();
        if (p && g && g.started && String(p.state().track || '').startsWith(PREFIX) && p.state().playing) p.pause();
        status = null;
        if (message) toast(message, 3000);
        tell();
    }
    const leaveGuest = (say = true) => endGuest(say ? tr('together.leftGuest') : '');

    // What the engine says (window.kaona.together).
    function onEvent(e) {
        if (!e || typeof e !== 'object') return;
        if (e.event === 'joined') {
            status = { role: e.role, count: 0, title: '', artist: '', cover: '', playing: false, shareable: true };
            if (e.role === 'guest') {
                // The host decides here now: this page's own song stops.
                const p = getPlayer();
                if (p && p.state().playing) p.pause();
                toast(tr('together.joinedGuest'), 4000);
            } else toast(tr('together.joinedHost'), 3000);
        } else if (e.event === 'participants' && status) {
            const before = status.count;
            status.count = e.count || 0;
            if (status.role === 'host' && status.count > before) toast(tr('together.listeningWithYou', { n: status.count }), 3000);
        } else if (e.event === 'state' && status) {
            Object.assign(status, { title: e.title || '', artist: e.artist || '', cover: e.cover || '', playing: !!e.playing, shareable: e.shareable !== false });
        } else if (e.event === 'ended') {
            if (room) { const r = room; room = null; clearInterval(beat); if (unsub) { unsub(); unsub = null; } kaona.togetherClose(r.roomId).catch(() => {}); }
            if (status) toast(tr('together.ended'), 3000);
            status = null;
        } else if (e.event === 'error') {
            toast(tr('together.error', { msg: e.message || tr('together.impossible') }), 5000);
            if (room) stop().catch(() => {});
        } else if (e.event === 'cancelled') {
            if (room) stop().catch(() => {});
        }
        tell();
    }

    return {
        start, stop, onEvent, join, shareLink,
        leave: () => (guest ? leaveGuest() : platform.audioCommand('together-leave', {})),
        // The player's track for a room's song (host-common.js).
        track: (id) => tracks.get(id) || null,
        get byLink() { return !!(room && room.link); },
        /// The guests' link while hosting by a link (shown on the desktop).
        get link() { return (room && room.link) || ''; },
        get mode() { return sharePlay() ? 'shareplay' : 'link'; },
        get available() { return available(); },
        get status() { return status; },
        get hosting() { return !!room; },
        onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
        itemOf,
    };
}
