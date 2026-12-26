// « Soirée film à deux » (lot 6, Lucas, 22 nov.), la part sans écran, lue par les essais de Node
// (scripts/check-movie-sync.mjs) :
//   - la session telle que kaona-api duo.js la rend pour un film (kind 'film', film, startAt, members[i].ready /
//     hasFilm, une lecture sans morceau) ;
//   - l'horloge du serveur (view.now + le temps passé ici depuis la réponse) : le départ commun `playback.at`, la
//     position partagée, ce qu'il faut faire de la lecture de l'autre (attendre le départ, suivre une pause, se
//     recaler au-delà de 3 s, jamais renvoyer ce qu'on vient d'appliquer) ;
//   - ce qui a changé ici et vaut d'être dit (pause, lecture, saut de plus de 2 s d'un relevé au suivant) ;
//   - l'invitation : le jour et l'heure choisis, leur libellé, le lien #/film/<id>?duo=<id>.
// Ni DOM ni CSS : movie-sync.js fait tourner la session, movie-night.js dessine.

import { L, getLang, dateLocale } from './i18n.js';

/** Plus loin que ça de la position partagée, on se recale (ms). */
export const DRIFT_MS = 3000;
/** D'un relevé du lecteur au suivant, un écart plus grand que ça est un saut fait à la main (ms). */
export const JUMP_MS = 2000;
/** « Rejoindre » lance tout seul le film à partir de ce délai avant l'heure (ms). */
export const JOIN_EARLY_MS = 15 * 60 * 1000;
/** Les bornes du serveur pour l'heure d'une invitation. */
export const START_PAST_MS = 5 * 60 * 1000;
export const START_FUTURE_MS = 30 * 24 * 3600 * 1000;

const STATES = ['invited', 'scheduled', 'live', 'declined', 'ended'];
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;
const POSTER_RE = /^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/;

const str = (v, max = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, max) : '');
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const ms = (v) => Math.max(0, Math.round(num(v)));
export const handleOf = (v) => str(v, 64).replace(/^@/, '').toLowerCase();

// ----- la session ----------------------------------------------------------------------------------------------

/** Le film d'une invitation, nettoyé : { tmdbId, title, year, posterPath } ou null. */
export function cleanFilm(f) {
    if (!f || typeof f !== 'object') return null;
    const tmdbId = Math.round(num(f.tmdbId));
    const title = str(f.title, 300);
    if (!(tmdbId > 0) || !title) return null;
    const year = Math.round(num(f.year));
    return { tmdbId, title, year: year > 1000 && year < 3000 ? year : null, posterPath: POSTER_RE.test(String(f.posterPath || '')) ? String(f.posterPath) : '' };
}

/** La vue d'une session (GET /v1/duo/:id, nue ou dans { session }), vérifiée. Null si ce n'en est pas une. */
export function filmView(r) {
    const v = r && typeof r === 'object' && r.session && typeof r.session === 'object' ? r.session : r;
    if (!v || typeof v !== 'object' || !ID_RE.test(str(v.id, 100))) return null;
    const state = STATES.includes(v.state) ? v.state : 'ended';
    const members = (Array.isArray(v.members) ? v.members : []).map((m) => {
        const x = m && typeof m === 'object' ? m : {};
        const out = { handle: str(x.handle, 64).replace(/^@/, ''), name: str(x.name, 80), avatar: str(x.avatar, 1000), ready: !!x.ready };
        // hasFilm : false seulement quand il l'a dit (absent : on ne sait pas encore).
        out.hasFilm = x.hasFilm === false ? false : x.hasFilm === true ? true : null;
        return out;
    });
    const p = v.playback && typeof v.playback === 'object' ? v.playback : null;
    const playback = p ? { positionMs: ms(p.positionMs), playing: !!p.playing, at: ms(p.at), by: str(p.by, 64).replace(/^@/, ''), seq: ms(p.seq), version: ms(p.version) } : null;
    return {
        id: str(v.id, 100),
        kind: v.kind === 'film' ? 'film' : 'music',
        state,
        me: v.me === 'b' ? 'b' : 'a',
        members,
        film: cleanFilm(v.film),
        startAt: ms(v.startAt),
        playback,
        version: ms(v.version) || (playback ? playback.version : 0),
        now: ms(v.now),
    };
}

/** Lui (members[0] est a, [1] est b), puis l'autre. */
export const meOf = (view) => (view && view.members ? view.members[view.me === 'b' ? 1 : 0] || null : null);
export const otherOf = (view) => (view && view.members ? view.members[view.me === 'b' ? 0 : 1] || null : null);
/** Le prénom de quelqu'un, pour les phrases (« Bruno »). */
export function firstName(m) {
    if (!m) return 'ton ami';
    const n = str(m.name, 80);
    return n ? n.split(' ')[0] : m.handle ? '@' + m.handle : 'ton ami';
}

/** Les sessions de GET /v1/me/duo, quel que soit l'emballage : les films seulement. */
export function filmSessions(r) {
    const raw = Array.isArray(r) ? r : (r && r.sessions) || [];
    return (Array.isArray(raw) ? raw : []).map(filmView).filter((v) => v && v.kind === 'film');
}

// ----- l'horloge du serveur -------------------------------------------------------------------------------------

/** L'heure du serveur maintenant : son `now` à la dernière réponse, plus le temps passé ici depuis. */
export const serverNowOf = (clock, localNow) => (clock ? ms(clock.serverNow) + Math.max(0, num(localNow) - num(clock.at)) : ms(localNow));

/** Où en est le film partagé à `serverNow` (ms) : sa position écrite, plus le temps écoulé s'il joue (jamais négatif). */
export function sharedPosition(pb, serverNow) {
    if (!pb) return 0;
    return ms(pb.positionMs) + (pb.playing ? Math.max(0, ms(serverNow) - ms(pb.at)) : 0);
}

/**
 * Que faire de la lecture partagée, vu ce qui joue ici. `local` : { playing, positionMs } (null : pas encore de film).
 * Rend { act: 'none', why } ou { act: 'wait', delayMs, positionMs } (le départ commun est à venir) ou
 * { act: 'sync', play?, pause?, seekMs? }.
 */
export function decideFilm({ playback, local = null, me = '', lastVersion = 0, serverNow = 0, driftMs = DRIFT_MS } = {}) {
    if (!playback) return { act: 'none', why: 'empty' };
    if (ms(playback.version) <= ms(lastVersion)) return { act: 'none', why: 'old' };
    // Ce qu'il a dit lui-même : jamais réappliqué (le serveur, lui, parle aux deux).
    if (me && handleOf(playback.by) === handleOf(me)) return { act: 'none', why: 'echo' };
    if (playback.playing && ms(playback.at) > ms(serverNow)) return { act: 'wait', delayMs: ms(playback.at) - ms(serverNow), positionMs: ms(playback.positionMs) };
    const at = sharedPosition(playback, serverNow);
    const out = { act: 'sync' };
    if (!local) {
        if (playback.playing) out.play = true;
        out.seekMs = at;
        return out;
    }
    if (playback.playing && !local.playing) out.play = true;
    if (!playback.playing && local.playing) out.pause = true;
    if (Math.abs(ms(local.positionMs) - at) > driftMs) out.seekMs = at;
    if (!out.play && !out.pause && out.seekMs == null) return { act: 'none', why: 'together' };
    return out;
}

/**
 * Ce qui a changé ici d'un relevé au suivant : 'playing' (pause ou lecture), 'seek' (un saut à la main) ou ''.
 * Comparé au relevé d'avant, pas à une position de départ : un film qui charge (en retard de moins d'un relevé)
 * n'est pas un saut, et ne tire pas l'autre en arrière.
 */
export function localFilmChange(prev, cur, elapsedMs = 0, jumpMs = JUMP_MS) {
    if (!prev || !cur) return '';
    if (!!prev.playing !== !!cur.playing) return 'playing';
    const expected = ms(prev.positionMs) + (prev.playing ? Math.max(0, num(elapsedMs)) : 0);
    return Math.abs(ms(cur.positionMs) - expected) > jumpMs ? 'seek' : '';
}

/** L'écart à la position partagée (ms, positif : en retard ici) ; `catching` au-delà de `driftMs`. */
export function driftOf({ local, playback, serverNow, driftMs = DRIFT_MS } = {}) {
    if (!local || !playback || !playback.playing || !local.playing) return { behindMs: 0, catching: false };
    if (ms(playback.at) > ms(serverNow)) return { behindMs: 0, catching: false };
    const behindMs = sharedPosition(playback, serverNow) - ms(local.positionMs);
    return { behindMs, catching: Math.abs(behindMs) > driftMs };
}

/** Une lecture changée par l'autre : 'paused', 'resumed' ou ''. Le départ commun (by 'server') n'en est pas un. */
export function playbackEvent(prev, pb, me = '') {
    if (!pb || !prev || ms(pb.version) <= ms(prev.version)) return '';
    if (!pb.by || pb.by === 'server' || (me && handleOf(pb.by) === handleOf(me))) return '';
    if (prev.playing && !pb.playing) return 'paused';
    if (!prev.playing && pb.playing) return 'resumed';
    return '';
}

/** Ce que l'autre a fait entre deux vues : 'left' (parti), 'back' (revenu), 'noFilm' (il n'a pas le film), 'ended', ''. */
export function presenceEvent(prev, view) {
    if (!view) return '';
    if (prev && prev.state !== 'ended' && view.state === 'ended') return 'ended';
    const a = otherOf(prev);
    const b = otherOf(view);
    if (!b) return '';
    if (b.hasFilm === false && (!a || a.hasFilm !== false)) return 'noFilm';
    if (!prev || prev.state !== 'live' || view.state !== 'live' || !a) return '';
    if (a.ready && !b.ready) return 'left';
    if (!a.ready && b.ready) return 'back';
    return '';
}

// ----- ce que montre le panneau ---------------------------------------------------------------------------------

/**
 * Ce que la page fait d'une session ouverte : 'answer' (il est invité, pas encore répondu), 'waitAnswer' (son
 * invitation attend), 'early' (prévue, plus de 15 min avant), 'join' (lancer le film), 'over' (finie, refusée).
 */
export function joinPlan(view, now) {
    if (!view || view.state === 'ended' || view.state === 'declined') return 'over';
    if (view.state === 'invited') return view.me === 'b' ? 'answer' : 'waitAnswer';
    if (view.state === 'scheduled' && view.startAt && ms(now) < view.startAt - JOIN_EARLY_MS) return 'early';
    return 'join';
}

/** La ligne d'état de l'autre (« En attente de Bruno… », « Bruno est prêt »…). */
export function partnerLine(view) {
    const o = otherOf(view);
    const n = firstName(o);
    if (!view) return '';
    if (view.state === 'declined') return L('{nom} ne peut pas cette fois', { nom: n });
    if (view.state === 'ended') return L('Soirée terminée');
    if (o && o.hasFilm === false) return L('{nom} n’a pas ce film sur son Jellyfin', { nom: n });
    if (view.state === 'invited') return L(view.me === 'b' ? '{nom} t’invite' : 'En attente de la réponse de {nom}…', { nom: n });
    if (o && o.ready) return L('{nom} est prêt', { nom: n });
    return L('En attente de {nom}…', { nom: n });
}

/** Le petit texte du lecteur : 'wait' (en attente), 'start' (départ commun à venir), 'sync' (ensemble), 'catch'. */
export function overlayText(phase, view, startInMs = 0) {
    const n = firstName(otherOf(view));
    if (phase === 'catch') return L('Rattrapage…');
    if (phase === 'start') return L('Avec {nom} · départ dans {s} s', { nom: n, s: Math.max(1, Math.ceil(ms(startInMs) / 1000)) });
    if (phase === 'wait') return partnerLine(view);
    if (phase === 'alone') return L('{nom} est parti', { nom: n });
    return L('Avec {nom}', { nom: n });
}

// ----- l'invitation ---------------------------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');
/** « 21:00 » lu : [heures, minutes] ou null. */
export function parseTime(t) {
    const m = /^(\d{1,2})[:h](\d{2})$/.exec(String(t || '').trim());
    if (!m) return null;
    const hh = Number(m[1]); const mm = Number(m[2]);
    return hh < 24 && mm < 60 ? [hh, mm] : null;
}
/** La date d'un jour local en AAAA-MM-JJ. */
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * L'heure choisie (ms, heure de l'appareil) : `day` 'tonight' | 'tomorrow' | 'AAAA-MM-JJ', `time` « 21:00 ».
 * Null si illisible.
 */
export function startAtFrom({ day = 'tonight', time = '21:00' } = {}, nowMs = Date.now()) {
    const hm = parseTime(time);
    if (!hm) return null;
    const base = new Date(nowMs);
    let d;
    if (day === 'tonight') d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hm[0], hm[1]);
    else if (day === 'tomorrow') d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, hm[0], hm[1]);
    else {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ''));
        if (!m) return null;
        d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hm[0], hm[1]);
        if (dayKey(d) !== day) return null; // le 31 février
    }
    return d.getTime();
}

/** Ce qui ne va pas avec cette heure ('' si elle va) : les bornes du serveur. */
export function startAtProblem(startAt, nowMs = Date.now()) {
    if (!startAt) return L('Choisis un jour et une heure');
    if (startAt < nowMs - START_PAST_MS) return L('Cette heure est déjà passée');
    if (startAt > nowMs + START_FUTURE_MS) return L('Au plus dans 30 jours');
    return '';
}

const DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** « ce soir à 21:00 », « demain à 21:00 », « samedi 29 novembre à 21:00 » (heure de l'appareil). */
export function whenLabel(startAt, nowMs = Date.now()) {
    const d = new Date(startAt);
    const n = new Date(nowMs);
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const today = dayKey(n);
    const tomorrow = dayKey(new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1));
    if (dayKey(d) === today) return L(d.getHours() >= 17 ? 'ce soir à {heure}' : 'aujourd’hui à {heure}', { heure: time });
    if (dayKey(d) === tomorrow) return L('demain à {heure}', { heure: time });
    const date = getLang() === 'fr' ? `${DAYS[d.getDay()]} ${d.getDate() === 1 ? '1er' : d.getDate()} ${MONTHS[d.getMonth()]}` : new Intl.DateTimeFormat(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
    return L('{date} à {heure}', { date, heure: time });
}

/** « dans 2 h 05 », « dans 12 min », « maintenant ». */
export function countdownLabel(leftMs) {
    const m = Math.ceil(num(leftMs) / 60000);
    if (m <= 0) return L('maintenant');
    if (m < 60) return L('dans {n} min', { n: m });
    const hh = Math.floor(m / 60);
    if (hh >= 48) return L('dans {n} jours', { n: Math.round(hh / 24) });
    return L('dans {h} h {m}', { h: hh, m: pad(m % 60) });
}

/** Les personnes suivies (GET /v1/me/follows, acceptées), filtrées par la recherche. */
export function pickablePeople(r, q = '') {
    const all = ((r && r.following) || []).filter((p) => p && p.handle && (!p.state || p.state === 'accepted'));
    const s = String(q || '').trim().toLowerCase().replace(/^@/, '');
    return s ? all.filter((p) => String(p.handle).toLowerCase().includes(s) || String(p.name || '').toLowerCase().includes(s)) : all;
}

/** Le reste du lien #/film/<id>[?duo=<id>] : { tmdbId, duo } (duo '' sans session), ou null. */
export function parseFilmPart(part) {
    const m = /^(\d{1,9})(?:\?(.*))?$/.exec(String(part || ''));
    if (!m) return null;
    let duo = '';
    for (const kv of String(m[2] || '').split('&')) {
        const [k, v = ''] = kv.split('=');
        if (k === 'duo' && ID_RE.test(decodeURIComponent(v))) duo = decodeURIComponent(v);
    }
    return { tmdbId: Number(m[1]), duo };
}
