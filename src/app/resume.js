// « Reprendre sur un autre appareil ». While a track plays, the device tells
// the account what it plays (kaona-api: PUT /v1/me/now), at most every 20 s
// and at each change of track or of play/pause. At start-up, another device
// picks it up where it stopped with resume(now) (GET /v1/me/now). No card
// offers it any more: another device that plays shows in the player bar
// (remote-bar.js, mobile.js) and its « Écouter ici » is in the devices menu.
//
// Track ids are per device (a server's id here is not its id elsewhere): what
// travels are portable references, a source of the account plus the server's
// own id (library.portableRef / library.idFromRef). A source this device does
// not have is left out, and said so.
//
// A song with no portable reference (a song known by name that plays from
// SoundCloud or Spotify, discover-play.js) still tells the account what plays,
// by its name and its source, without reference: friends see it (« En ce
// moment », « Dernière écoute »), no other device picks it up. Never YouTube
// (Lucas, 25 Nov.). An older kaona-api refuses it (400): nothing more of the
// kind is sent until the app restarts.

import { t } from './i18n.js';
import { accountCover } from './share-card.js';
import { strictTrack } from './spotify-strict.js';

const PUSH_EVERY_MS = 20000;
const MAX_REFS = 120;

// The sources whose songs go to the account without reference.
const NAMED_SOURCES = ['soundcloud', 'spotify'];

/// 'soundcloud' | 'spotify' when the song playing comes from there, '' otherwise (YouTube above all).
export function namedSource(id, d) {
    if (!d || String(id || '').startsWith('yt:') || d.youtube || d.source === 'youtube' || (d.via && d.via.kind === 'youtube')) return '';
    const s = String(d.service || '').toLowerCase();
    return NAMED_SOURCES.includes(s) ? s : '';
}

const fmt = (ms) => { const s = Math.floor((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function createResume({ getPlayer, library, kaona, deviceName, toast, go }) {
    let lastPush = 0;
    let lastKey = '';
    let pushing = false;
    // Only what the user played here goes to the account: a track the player
    // merely restored, paused, at start-up must not overwrite another device.
    let playedHere = false;
    // The account's kaona-api refused a song without reference (an older one).
    let namedRefused = false;

    function payload(p) {
        const st = p.state();
        // Strict Spotify: what Spotify plays is told to nobody, nor kept by the account.
        if (!st.track || !st.trackData || strictTrack(st.trackData)) return null;
        const t = st.trackData;
        const ref = library.portableRef(st.track);
        if (!ref) {
            const source = namedSource(st.track, t);
            if (!source || namedRefused || !String(t.title || '').trim() || !String(t.artist || '').trim()) return null;
            return {
                deviceId: library.deviceId,
                device: deviceName,
                track: { ref: '', title: t.title, artist: t.artist, album: t.album || '', cover: /^https:/.test(t.cover || '') ? accountCover(t.cover) : '', source },
                refs: [],
                positionMs: Math.round((p.time ? p.time() : st.time || 0) * 1000),
                durationMs: Math.round((st.duration || 0) * 1000),
                playing: !!st.playing,
            };
        }
        const q = p.queue();
        const ids = [st.track, ...(q.queue || []), ...(q.next || [])];
        const refs = [];
        for (const id of ids) { if (typeof library.getTrackSync === 'function' && strictTrack(library.getTrackSync(id))) continue; const r = library.portableRef(id); if (r && !refs.includes(r)) refs.push(r); if (refs.length >= MAX_REFS) break; }
        return {
            deviceId: library.deviceId,
            device: deviceName,
            // The cover as the account may keep it: never a server address with its credentials (share-card.js).
            track: { ref, title: t.title || '', artist: t.artist || '', album: t.album || '', cover: accountCover(t.cover) },
            refs,
            ctxKey: st.ctx && st.ctx.key ? st.ctx.key : null,
            ctxTitle: st.ctx && (st.ctx.title || st.ctx.name) ? (st.ctx.title || st.ctx.name) : null,
            positionMs: Math.round((p.time ? p.time() : st.time || 0) * 1000),
            durationMs: Math.round((st.duration || 0) * 1000),
            playing: !!st.playing,
        };
    }

    // Called on every player change: sends when it matters, never in a burst.
    async function onPlayerChange() {
        const p = getPlayer();
        if (!p || !kaona.isSignedIn() || typeof kaona.putNow !== 'function' || pushing) return;
        const st = p.state();
        if (!st.track) return;
        if (st.playing) playedHere = true;
        if (!playedHere) return;
        const key = st.track + '|' + (st.playing ? 1 : 0);
        const due = key !== lastKey || (st.playing && Date.now() - lastPush > PUSH_EVERY_MS);
        if (!due) return;
        const body = payload(p);
        if (!body) return;
        pushing = true;
        lastKey = key;
        lastPush = Date.now();
        try { await kaona.putNow(body); } catch (e) {
            // An older kaona-api wants a reference: no more songs without one this session (no retry every 20 s).
            if (!body.track.ref && e && e.status === 400) namedRefused = true;
            else console.warn('[now]', e.message || e);
        } finally { pushing = false; }
    }

    async function resume(now) {
        const p = getPlayer();
        if (!p) return;
        // A song without reference (SoundCloud, Spotify by name): nothing to pick up here.
        if (!now || !now.track || !now.track.ref) { toast(t('resume.missingSource'), 5000); return; }
        const wanted = [];
        let missing = 0;
        for (const ref of now.refs && now.refs.length ? now.refs : [now.track.ref]) {
            const id = library.idFromRef(ref);
            if (id) wanted.push(id); else missing += 1;
        }
        const first = library.idFromRef(now.track.ref);
        // The engine resolves tracks synchronously: those whose album was not
        // loaded here are asked to their server first (six at a time).
        const known = new Set();
        const ask = async (id) => { try { if (library.getTrackSync(id) || await library.playerTrack(id)) known.add(id); } catch { /* left out */ } };
        if (first) await ask(first);
        const rest = wanted.filter((id) => id !== first);
        for (let i = 0; i < rest.length; i += 6) await Promise.all(rest.slice(i, i + 6).map(ask));
        const ids = wanted.filter((id) => known.has(id));
        missing += wanted.length - ids.length;
        if (!first || !known.has(first) || !ids.length) {
            toast(t('resume.missingSource'), 5000);
            if (go) go('/sources');
            return;
        }
        p.playTracks(ids, Math.max(0, ids.indexOf(first)), now.ctxKey || 'resume', now.ctxTitle || t('resume.ctx'));
        // The position once the track is known to the audio element.
        const target = (now.positionMs || 0) / 1000;
        if (target > 2) {
            const audio = p._audio;
            const seek = () => {
                const cur = p.state && p.state().track;
                if (cur && cur !== first) return;
                try { p.seek(target); } catch { /* not ready */ }
            };
            if (audio && typeof audio.addEventListener === 'function' && !(audio.readyState >= 1)) audio.addEventListener('loadedmetadata', seek, { once: true });
            else setTimeout(seek, 300);
        }
        if (missing) toast(t('resume.leftOut', { n: missing }));
    }

    return { onPlayerChange, resume, payload: () => { const p = getPlayer(); return p ? payload(p) : null; } };
}
