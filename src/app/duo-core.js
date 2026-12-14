// Lot 5 « Social B » (Lucas, 22 Nov.), the part without a screen, read by the Node checks (scripts/check-lot5.mjs):
//   - « Écouter ensemble » from a conversation (kaona-api duo.js): what to do with the other one's playback given
//     what plays here (another song, follow a pause, seek when more than 2.5 s apart, never echo his own), the
//     position extrapolated from the server's clock, what changed here worth sending;
//   - the invitations a message carries (`invite`, never a card: installed apps would play it as a song);
//   - the shared playlists (kaona-api shared-playlists.js): their view cleaned, the songs' snapshots, who added
//     what, a move read from a dragged order.
// No DOM, no CSS: duo-sync.js runs the duo, duo-ui.js and shared-playlist-view.js draw.

import { likeSnapshot } from './social-a-core.js';

/** More apart than this, the one who follows seeks (ms). */
export const DRIFT_MS = 2500;

const str = (v, max = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const ms = (v) => Math.max(0, Math.round(num(v)));
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const handleOf = (v) => str(v, 64).replace(/^@/, '').toLowerCase();

// ----- a song's name --------------------------------------------------------------------------------------------

/** Folded for comparing: lower case, no accents, no « (Remastered 2011) » nor « - Radio Edit ». */
export function fold(s) {
    return String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/\s*[([][^)\]]*(remaster|version|edit|mono|stereo|live|mix)[^)\]]*[)\]]/g, '')
        .replace(/\s+-\s+.*(remaster|version|edit|mono|stereo).*$/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
/** The same song whatever source plays it: « artist|title » folded ('' without a title). */
export function songKey(tr) {
    if (!tr || !str(tr.title)) return '';
    return fold(tr.artist) + '|' + fold(tr.title);
}

/**
 * What may leave the device of a song (sent to the duo, added to a shared playlist): its name, a public cover only
 * (likeSnapshot: never a cover of his own servers), its length. Null without a title.
 */
export function songSnapshot(tr, durationMs = 0) {
    const snap = likeSnapshot(tr);
    if (!snap) return null;
    const d = ms(durationMs || (tr && tr.durationMs) || (tr && tr.duration ? tr.duration * 1000 : 0));
    if (d) snap.durationMs = d;
    return snap;
}

// ----- the duo's playback ---------------------------------------------------------------------------------------

/** A session's view as the server gives it (GET /v1/duo/:id), checked. Null when it is not one. */
export function duoView(v) {
    if (!v || typeof v !== 'object' || !ID_RE.test(str(v.id, 100))) return null;
    const state = ['invited', 'scheduled', 'live', 'declined', 'ended'].includes(v.state) ? v.state : 'ended';
    const members = (Array.isArray(v.members) ? v.members : []).filter((m) => m && str(m.handle)).map((m) => {
        const out = { handle: str(m.handle, 64).replace(/^@/, ''), name: str(m.name, 80), avatar: str(m.avatar, 1000) };
        // A film session (lot 6): ready in Kaona Video, and whether his Jellyfin has the film (false: told).
        if (typeof m.ready === 'boolean') out.ready = m.ready;
        if (typeof m.hasFilm === 'boolean') out.hasFilm = m.hasFilm;
        return out;
    });
    const p = v.playback && typeof v.playback === 'object' && v.playback.track && str(v.playback.track.title) ? v.playback : null;
    const playback = p ? {
        track: { title: str(p.track.title), artist: str(p.track.artist), album: str(p.track.album), cover: str(p.track.cover, 1000), durationMs: ms(p.track.durationMs) },
        positionMs: ms(p.positionMs), playing: !!p.playing, at: ms(p.at), by: str(p.by, 64).replace(/^@/, ''), seq: ms(p.seq), version: ms(p.version),
    } : null;
    // `version`: the session's, bumped by an answer, an end, a block or a playback (what a long poll waits beyond).
    const out = { id: str(v.id, 100), kind: v.kind === 'film' ? 'film' : 'music', state, me: v.me === 'b' ? 'b' : 'a', members, playback, version: ms(v.version) || (playback ? playback.version : 0), now: ms(v.now) };
    // Lot 6: a film night (its film, its time; no song: playback stays null here, Kaona Video follows it).
    if (out.kind === 'film') { out.film = filmOf(v.film); out.startAt = ms(v.startAt); }
    return out;
}

/** The other one of a session (members[0] is a, [1] is b). */
export function otherOf(view) {
    if (!view || !view.members || !view.members.length) return null;
    return view.members[view.me === 'a' ? 1 : 0] || null;
}
/** The version a long poll waits beyond: the session's (none yet: 0). */
export const versionOf = (view) => (view ? view.version || (view.playback ? view.playback.version : 0) : 0);

/**
 * Where his song is now (ms): its position when written, plus the time since on the server's clock while it plays.
 * `serverNow`: the server's time at the answer, `sinceMs`: the local time gone by since that answer came.
 */
export function remotePosition(playback, serverNow, sinceMs = 0) {
    if (!playback) return 0;
    let pos = ms(playback.positionMs);
    if (playback.playing) pos += Math.max(0, ms(serverNow) - ms(playback.at)) + Math.max(0, num(sinceMs));
    const d = playback.track ? ms(playback.track.durationMs) : 0;
    return d ? Math.min(pos, d) : pos;
}

/**
 * What to do with his playback, given what plays here. `local`: { key, playing, positionMs } (null: nothing).
 * Returns { act: 'none', why } or { act: 'play', track, positionMs, playing } (another song) or
 * { act: 'sync', play?: true, pause?: true, seekMs?: n } (the same song).
 */
export function decideRemote({ playback, local = null, me = '', lastVersion = 0, serverNow = 0, sinceMs = 0, driftMs = DRIFT_MS } = {}) {
    if (!playback || !playback.track || !str(playback.track.title)) return { act: 'none', why: 'empty' };
    if (ms(playback.version) <= ms(lastVersion)) return { act: 'none', why: 'old' };
    if (me && handleOf(playback.by) === handleOf(me)) return { act: 'none', why: 'echo' };
    const at = remotePosition(playback, serverNow, sinceMs);
    if (!local || !local.key || local.key !== songKey(playback.track)) return { act: 'play', track: playback.track, positionMs: at, playing: !!playback.playing };
    const out = { act: 'sync' };
    if (playback.playing && !local.playing) out.play = true;
    if (!playback.playing && local.playing) out.pause = true;
    if (Math.abs(ms(local.positionMs) - at) > driftMs) out.seekMs = at;
    if (!out.play && !out.pause && out.seekMs == null) return { act: 'none', why: 'together' };
    return out;
}

/**
 * What changed here since the last look, worth telling the other one: 'track', 'playing', 'seek' or ''.
 * `elapsedMs`: the local time between the two looks (a song playing moved that much by itself).
 */
export function localChange(prev, cur, elapsedMs = 0, driftMs = DRIFT_MS) {
    if (!cur || !cur.key) return '';
    if (!prev || !prev.key || prev.key !== cur.key) return 'track';
    if (!!prev.playing !== !!cur.playing) return 'playing';
    const expected = ms(prev.positionMs) + (prev.playing ? Math.max(0, num(elapsedMs)) : 0);
    return Math.abs(ms(cur.positionMs) - expected) > driftMs ? 'seek' : '';
}

/**
 * The player's state read for the duo: { key, playing, positionMs, track, durationMs, loading } or null when no
 * song of his plays (a radio, an extract, nothing). `state`: player.state() (seconds).
 */
export function localOf(state) {
    if (!state || state.source !== 'tracks' || state.preview || !state.track) return null;
    const tr = state.trackData || null;
    const key = songKey(tr);
    if (!key) return null;
    return { key, playing: !!state.playing, positionMs: ms(num(state.time) * 1000), durationMs: ms(num(state.duration) * 1000), loading: !!state.loading, track: tr, id: String(state.track) };
}

// ----- invitations ----------------------------------------------------------------------------------------------

/**
 * A message's `invite`, checked: { kind: 'listen', session }, { kind: 'sharedPlaylist', playlist, title } or (lot 6)
 * { kind: 'movieNight', session, tmdbId, title, startAt }, else null.
 */
export function parseInvite(x) {
    if (!x || typeof x !== 'object') return null;
    if (x.kind === 'movieNight' && ID_RE.test(str(x.session, 100)) && tmdbIdOf(x.tmdbId)) {
        return { kind: 'movieNight', session: str(x.session, 100), tmdbId: tmdbIdOf(x.tmdbId), title: str(x.title, 200), startAt: ms(x.startAt) };
    }
    if (x.kind === 'listen' && ID_RE.test(str(x.session, 100))) return { kind: 'listen', session: str(x.session, 100) };
    if (x.kind === 'sharedPlaylist' && ID_RE.test(str(x.playlist, 100))) return { kind: 'sharedPlaylist', playlist: str(x.playlist, 100), title: str(x.title, 120) };
    return null;
}

/** The sessions GET /v1/me/duo gives, whatever their wrapping: [view…]. */
export function duoList(r) {
    const raw = Array.isArray(r) ? r : (r && (r.sessions || r.duos || r.duo)) || [];
    return (Array.isArray(raw) ? raw : []).map(duoView).filter(Boolean);
}

/**
 * How a listening invitation shows: 'join' (sent to him, not answered), 'waiting' (his own, not answered),
 * 'live' (going on), 'ended' (declined, ended, or gone from the server). `sessions`: duoList.
 */
export function inviteLook(invite, { mine = false, sessions = [] } = {}) {
    const s = invite && sessions.find((x) => x.id === invite.session);
    if (!s || s.state === 'ended' || s.state === 'declined') return 'ended';
    if (s.state === 'live') return 'live';
    return mine ? 'waiting' : 'join';
}

// ----- shared playlists -----------------------------------------------------------------------------------------

/** A shared playlist's view (bare or in { playlist }), checked. Null when it is not one. */
export function sharedView(r) {
    const v = r && typeof r === 'object' && r.playlist && typeof r.playlist === 'object' ? r.playlist : r;
    if (!v || typeof v !== 'object' || !ID_RE.test(str(v.id, 100))) return null;
    const w = v.with && typeof v.with === 'object' && str(v.with.handle) ? { handle: str(v.with.handle, 64).replace(/^@/, ''), name: str(v.with.name, 80), avatar: str(v.with.avatar, 1000) } : null;
    const items = (Array.isArray(v.items) ? v.items : []).filter((it) => it && str(it.title)).map((it) => ({
        title: str(it.title), artist: str(it.artist), album: str(it.album), cover: str(it.cover, 1000), durationMs: ms(it.durationMs), by: str(it.by, 64).replace(/^@/, ''), at: ms(it.at),
    }));
    const out = { id: str(v.id, 100), title: str(v.title, 120), with: w, items, updatedAt: ms(v.updatedAt), version: ms(v.version) };
    // Who made it, when the server says (« Supprimer » for him, « Quitter » for the other).
    if (typeof v.mine === 'boolean') out.mine = v.mine;
    if (str(v.createdBy)) out.createdBy = str(v.createdBy, 64).replace(/^@/, '');
    return out;
}
/** GET /v1/me/shared-playlists: [view…], newest change first. */
export function sharedList(r) {
    const raw = Array.isArray(r) ? r : (r && r.playlists) || [];
    return (Array.isArray(raw) ? raw : []).map(sharedView).filter(Boolean).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Whether he made it: true, false, or null when the server does not say. */
export function madeByMe(view, myHandle = '') {
    if (!view) return null;
    if (typeof view.mine === 'boolean') return view.mine;
    if (view.createdBy && myHandle) return handleOf(view.createdBy) === handleOf(myHandle);
    if (!view.with) return true; // the other one left: it is his alone
    return null;
}

/** A song's small mark: 'me' (« par toi ») or 'them' (« par Bruno »). */
export const addedBy = (item, myHandle = '') => (item && myHandle && handleOf(item.by) === handleOf(myHandle) ? 'me' : 'them');

/** The songs to send for these tracks: snapshots, without the ones already there (same artist|title) nor twice. */
export function itemsToAdd(tracks, have = []) {
    const seen = new Set((have || []).map(songKey));
    const out = [];
    for (const tr of tracks || []) {
        const snap = songSnapshot(tr);
        const k = snap && songKey(snap);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push(snap);
    }
    return out;
}

/** A dragged order of indexes ('0', '1', … as given back by makeNavSortable) read as one move { from, to }, or null. */
export function moveOf(order) {
    const ids = (order || []).map((x) => Number(x));
    let i = 0;
    while (i < ids.length && ids[i] === i) i++;
    if (i >= ids.length) return null;
    let j = ids.length - 1;
    while (j > i && ids[j] === j) j--;
    if (ids[i] === j) return { from: j, to: i }; // moved up
    if (ids[j] === i) return { from: i, to: j }; // moved down
    return null;
}

/** The items once one moved (what the page shows before the server answers). */
export function moved(items, from, to) {
    const out = [...(items || [])];
    if (from < 0 || from >= out.length || to < 0 || to >= out.length) return out;
    const [x] = out.splice(from, 1);
    out.splice(to, 0, x);
    return out;
}

/** #/shared/<id>: its id, else ''. */
export const sharedIdOf = (parts) => (parts && parts[0] === 'shared' && ID_RE.test(String(parts[1] || '')) ? String(parts[1]) : '');


// ----- lot 6: « Soirée film à deux » ----------------------------------------------------------------------------
// A film chosen in Kaona Video and a time; Kaona Music (always loaded) shows the invitation in the conversation,
// reminds 10 min before (a toast and the system's notification, once) and, from then until 3 h after, a pill above
// the bar whose « Rejoindre » opens Kaona Video on #/film/<tmdbId>?duo=<id> (where the film plays, in sync).

const MIN = 60000;
/** From this long before the time: « Rejoindre », the reminder, the pill. */
export const FILM_SOON_MS = 10 * MIN;
/** Until this long after the time (the server ends a session never live then). */
export const FILM_LATE_MS = 3 * 60 * MIN;
/** The reminder still said this long after the time (the app opened late); later, only the pill. */
export const FILM_REMIND_LATE_MS = 30 * MIN;

const POSTER_RE = /^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i;
function tmdbIdOf(v) { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 1e10 ? n : 0; }

/** A session's film, cleaned: { tmdbId, title, year, posterPath } (posterPath only a TMDB path « /xxx.jpg »). */
export function filmOf(f) {
    if (!f || typeof f !== 'object') return { tmdbId: 0, title: '', year: 0, posterPath: '' };
    const year = Math.round(num(f.year));
    const poster = str(f.posterPath, 200);
    return { tmdbId: tmdbIdOf(f.tmdbId), title: str(f.title, 200), year: year > 1800 && year < 3000 ? year : 0, posterPath: POSTER_RE.test(poster) ? poster : '' };
}
/** TMDB's small poster of a film ('' without a clean path). */
export const posterUrl = (posterPath, size = 'w154') => (POSTER_RE.test(String(posterPath || '')) ? `https://image.tmdb.org/t/p/${size}${posterPath}` : '');

/** Kaona Video's route for a film night: #/film/<tmdbId>?duo=<id> ('' when either is missing). */
export function filmRoute(tmdbId, sessionId) {
    const id = tmdbIdOf(tmdbId);
    const sid = str(sessionId, 100);
    return id && ID_RE.test(sid) ? `#/film/${id}?duo=${encodeURIComponent(sid)}` : '';
}

/** Within the time to join: from 10 min before until 3 h after. */
export function inFilmWindow(startAt, now) { const s = ms(startAt); return !!s && now >= s - FILM_SOON_MS && now <= s + FILM_LATE_MS; }

/**
 * How a film night's invitation shows (its session from GET /v1/me/duo, `sessions`: duoList):
 *   'answer' (sent to him, not answered: « J'y serai » / « Pas dispo »), 'waiting' (his own, not answered:
 *   « En attente… » / « Annuler »), 'scheduled' (accepted, more than 10 min to go: « Prévu », a countdown),
 *   'join' (accepted or live, within the time: « Rejoindre »), 'declined', 'ended' (ended, gone, or too late).
 */
export function filmLook(invite, { mine = false, sessions = [], now = Date.now() } = {}) {
    const s = invite && sessions.find((x) => x.id === invite.session);
    if (!s) return 'ended';
    if (s.state === 'declined') return 'declined';
    const startAt = s.startAt || (invite && invite.startAt) || 0;
    if (s.state === 'ended' || (startAt && s.state !== 'live' && now > startAt + FILM_LATE_MS)) return 'ended';
    if (s.state === 'invited') return mine ? 'waiting' : 'answer';
    if (s.state === 'live') return 'join';
    return startAt && now >= startAt - FILM_SOON_MS ? 'join' : 'scheduled';
}

/** The time left until `startAt` for a countdown: { d, h, m } (rounded up to the minute; all 0 once there). */
export function untilParts(startAt, now) {
    const left = Math.max(0, ms(startAt) - now);
    const mins = Math.ceil(left / MIN);
    return { d: Math.floor(mins / 1440), h: Math.floor((mins % 1440) / 60), m: mins % 60 };
}

/**
 * The reminders of the minute: `remind`, the film nights to tell now (scheduled, from 10 min before until 30 min
 * after the time, not told yet: `told`, their ids), and `pill`, the one to show above the bar (scheduled or live,
 * within the time, the soonest scheduled first; `hidden`: the ids he closed). Only film sessions.
 */
export function filmReminders(sessions, now, { told = [], hidden = [] } = {}) {
    const toldSet = new Set(told);
    const hide = new Set(hidden);
    const films = (sessions || []).filter((s) => s && s.kind === 'film' && s.startAt && s.film && s.film.tmdbId);
    const remind = films.filter((s) => s.state === 'scheduled' && !toldSet.has(s.id) && now >= s.startAt - FILM_SOON_MS && now <= s.startAt + FILM_REMIND_LATE_MS);
    const pill = films.filter((s) => (s.state === 'scheduled' || s.state === 'live') && !hide.has(s.id) && inFilmWindow(s.startAt, now))
        .sort((a, b) => a.startAt - b.startAt)[0] || null;
    return { remind, pill };
}

/** The told reminders kept ({ id: startAt }), without the ones over (a day after their time). */
export function pruneTold(told, now) {
    const out = {};
    for (const [id, at] of Object.entries(told && typeof told === 'object' ? told : {})) if (ID_RE.test(id) && ms(at) + 24 * 60 * MIN > now) out[id] = ms(at);
    return out;
}
