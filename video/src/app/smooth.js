// Le « Mode Smooth 60 i/s » (étude a-lire/mode-smooth-60fps-etude.md, §2.2, 2.3 et 3) : le lecteur réseau interpole le film
// en 60 images par seconde (service kaona-smooth derrière kaona-api) et le sert en HLS ; l'app le lit par son
// lecteur habituel (mpv sur PC, ExoPlayer sur Android et la box, la vidéo de la page sur iPhone).
//
// Le mode local (24 nov., Windows) : mpv passe le film dans VapourSynth (mpv.rs, smooth_local_*) : RIFE v4.6 sur
// une carte Nvidia (TensorRT, un moteur préparé à l'avance, bouton « Préparer »), MVTools sur le processeur sinon.
// Pour tout film lu par mpv (fichier local, Jellyfin, autre serveur). En local, pas de préchargement : le filtre
// travaille en temps réel ; la jauge compare le débit du filtre (estimated-vf-fps) à 59,94 i/s et compte les
// images perdues. « Auto » : le local s'il est prêt (RIFE), sinon le serveur pour un film du Jellyfin relié.
// Le Mac reste « bientôt » (libmpv d'IINA, pas essayé). Dolby Vision 5 refusé en local (couleurs fausses).
// Un bouton « 60 » dans la barre du lecteur ouvre sa fenêtre (mise à jour
// sur place, jamais refaite pour un chiffre : le défilement reste) ; pendant la construction du moteur, aucun
// filtre (lecture normale), puis RIFE se pose tout seul ; jamais MVTools sur une source 4K ; une carte graphique
// occupée (chutes de plus de 5 s) est dite clairement.
// L'option serveur n'apparaît que pour un film du Jellyfin relié : le serveur qui a ouvert le profil Kaolu Account
// (kaona-api refuse à la connexion tout autre ServerId), ou, en second signe, l'adresse du Jellyfin par défaut
// (DEFAULT_JELLYFIN_URL, donnée par la construction ; sans elle, pas de second signe).
// Jamais pour un fichier local, un film hors ligne ou un autre serveur.
//
// Le temps : la timeline HLS repart à 0 au `startPosition` rendu par kaona-api (le début du flux dans le film,
// `base` ici). Tout le reste de l'app parle en temps du film ; toFilm / toStream font le passage. Les vieux
// segments sont effacés : tout saut passe par la route seek (nouveau startPosition, nouvelle generation).
// Une pause de plus de 30 s fait tomber la séance sur le lecteur réseau : à la reprise, elle est recréée sans message.
//
// Les sous-titres restent ceux du film d'origine, dessinés par l'app : demandés à Jellyfin à part (WebVTT),
// décalés de `base` pour mpv et ExoPlayer, gardés en temps du film pour la vidéo de la page (elle compare au
// temps du film). Les sous-titres en image (PGS…) ne peuvent pas suivre : on le dit simplement.
//
// Ce module ne touche ni au DOM ni au stockage au chargement : app.js est aussi lu par les tests de node.

import { h } from './dom.js';
import { L, dateLocale, getLang } from './i18n.js';
import { trackName } from './profile.js';
import { DEFAULT_JELLYFIN_URL } from '../sources/jellyfin.js';

// Le nom d'hôte du Jellyfin par défaut (vide sans VITE_KAONA_JELLYFIN_URL à la construction).
export const SMOOTH_HOST = hostOf(DEFAULT_JELLYFIN_URL);
export const SMOOTH_PREFS_KEY = 'kv:smooth';
export const DEFAULT_SMOOTH_PREFS = Object.freeze({ on: false, source: 'auto', preload: false, level: 'moyen' });
// Le préchargement, en secondes d'avance (§3) : le tampon du lecteur réseau est compressé, il va jusqu'à 60 s.
export const PRELOAD_LEVELS = [
    ['court', 'Court'],
    ['moyen', 'Moyen'],
    ['long', 'Long'],
];
export const PRELOAD_SECONDS = Object.freeze({ nas: Object.freeze({ court: 10, moyen: 30, long: 60 }) });
// Sans préchargement : un segment d'avance (4 s), de quoi partir sans buter tout de suite.
export const MIN_START_SECONDS = 4;
// Les seuils de la jauge (§3) : vert dès ×1,15, orange de ×1,0 à ×1,15, rouge sous ×1,0.
export const GAUGE_GREEN = 1.15;
export const GAUGE_ORANGE = 1.0;

const IMAGE_SUBS = /^(PGS|PGSSUB|DVDSUB|DVBSUB|DVB_SUBTITLE|VOBSUB|XSUB)$/i;
const DEMO_SERVERS = new Set(['demo-showcase', 'jf_kaona_demo']);
const FAILED_STATUS = /^(error|erreur|failed|echec|échec|stopped|arrete|arrêté|killed)$/i;
const DONE_STATUS = /^(done|termine|terminé|complete|finished|fini)$/i;

// ─── Les parties pures (testées dans scripts/check.mjs) ────────────────────────────────────────────────────

export function normalizeSmoothPrefs(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    return {
        on: p.on === true,
        source: ['auto', 'nas', 'local'].includes(p.source) ? p.source : DEFAULT_SMOOTH_PREFS.source,
        preload: p.preload === true,
        level: PRELOAD_LEVELS.some(([id]) => id === p.level) ? p.level : DEFAULT_SMOOTH_PREFS.level,
    };
}

export function loadSmoothPrefs(storage) {
    try {
        const txt = storage && storage.getItem(SMOOTH_PREFS_KEY);
        return normalizeSmoothPrefs(txt ? JSON.parse(txt) : null);
    } catch {
        return normalizeSmoothPrefs(null);
    }
}

export function saveSmoothPrefs(storage, prefs) {
    const p = normalizeSmoothPrefs(prefs);
    try {
        if (storage) storage.setItem(SMOOTH_PREFS_KEY, JSON.stringify(p));
    } catch {
        /* navigation privée, stockage plein : le choix vaut pour cette fois */
    }
    return p;
}

/** Les secondes d'avance d'un niveau de préchargement (« court », « moyen », « long ») pour une cible. */
export function preloadSeconds(level, target = 'nas') {
    const table = PRELOAD_SECONDS[target] || PRELOAD_SECONDS.nas;
    return table[level] ?? table.moyen;
}

/** Ce qu'il faut d'avance avant de lancer l'image : le préchargement choisi, sinon un segment. */
export function startThreshold(prefs, target = 'nas') {
    const p = normalizeSmoothPrefs(prefs);
    return p.preload ? preloadSeconds(p.level, target) : MIN_START_SECONDS;
}

export function readyToStart(state, need) {
    if (state && DONE_STATUS.test(String(state.status || ''))) return true;
    const ahead = Number(state && state.secondsAhead);
    return Number.isFinite(ahead) && ahead >= need;
}

export function prepText(ahead, need) {
    const got = Math.max(0, Math.min(need, Math.floor(Number(ahead) || 0)));
    return L('Préparation du mode fluide… {got} / {need} s', { got, need });
}

/**
 * La jauge : la vitesse du lecteur réseau (×1,0 = juste temps réel), sa couleur et ce qu'elle veut dire. `paused` : l'encodeur
 * s'est arrêté de lui-même à 120 s d'avance (normal) ; sa vitesse ne dit alors rien, jamais « lent ».
 */
export function gaugeOf(speed, { paused = false } = {}) {
    if (paused) return { tone: 'green', label: 'en avance', hint: 'le serveur a pris de l’avance et attend' };
    const v = Number(speed);
    if (speed == null || speed === '' || !Number.isFinite(v) || v <= 0) return { tone: 'none', label: 'mesure…', hint: 'vitesse du serveur en cours de mesure' };
    const label = `×${v.toFixed(2).replace('.', ',')}`;
    if (v >= GAUGE_GREEN) return { tone: 'green', label, hint: 'temps réel assuré' };
    if (v >= GAUGE_ORANGE) return { tone: 'orange', label, hint: 'préchargement conseillé' };
    return { tone: 'red', label, hint: 'trop lent : revenir à la lecture normale ?' };
}

export function hostOf(url) {
    try {
        return new URL(String(url || '')).hostname.toLowerCase();
    } catch {
        return '';
    }
}

/**
 * Le film vient-il du Jellyfin relié ? `linked` : le profil Kaolu Account ouvert par un serveur Jellyfin
 * (kaona.jellyfin() : `serverId` = son ServerId, `localServerId` = son nom dans l'app). L'adresse du serveur
 * (le Jellyfin par défaut, SMOOTH_HOST ; `nasHost` pour un autre) n'est qu'un second signe : le lecteur réseau se joint aussi
 * par d'autres adresses. Sans nom d'hôte connu, ce second signe ne compte pas.
 */
export function nasEligible(session, { linkedLocalServerId = '', linkedJellyfinServerId = '', serverUrl = '', nasHost = SMOOTH_HOST } = {}) {
    const s = session;
    if (!s || s.sourceKind !== 'jellyfin' || s.isOfflinePlayback || s.localPath) return false;
    if (!s.serverId || !s.rawId || DEMO_SERVERS.has(String(s.serverId))) return false;
    const byServerId = !!linkedJellyfinServerId && !!linkedLocalServerId && String(linkedLocalServerId) === String(s.serverId);
    const host = String(nasHost || '').toLowerCase();
    return byServerId || (!!host && hostOf(serverUrl) === host);
}

/**
 * Ce que le PC peut faire en local, d'après smooth_local_status (mpv.rs) :
 *   'ready'   : RIFE sur la carte Nvidia, moteur préparé ;
 *   'prepare' : carte Nvidia et pack complets, moteur pas encore préparé (MVTools en attendant) ;
 *   'light'   : pas de carte Nvidia (ou pas de TensorRT) : MVTools sur le processeur ;
 *   'restart' : pack arrivé après le lecteur : relancer l'app ;
 *   'missing' : pas de pack Smooth sur ce PC ;
 *   ''        : rien (pas Windows, pas mpv, pas de réponse).
 */
export function localStateOf(status) {
    const st = status && typeof status === 'object' ? status : null;
    if (!st || !st.supported) return '';
    if (st.needsRestart) return 'restart';
    if (st.available === 'rife') return 'ready';
    if (st.trtReady && st.available === 'mv') return 'prepare';
    if (st.available === 'mv') return 'light';
    return 'missing';
}

const LOCAL_OPTION = Object.freeze({
    ready: { label: 'Local (GPU)', disabled: false, engine: 'RIFE', ready: true },
    prepare: { label: 'Local (GPU)', disabled: false, note: 'à préparer' },
    light: { label: 'Local', disabled: false, note: 'processeur (MVTools)' },
    restart: { label: 'Local', disabled: true, note: 'relancer l’app' },
    missing: { label: 'Local', disabled: true, note: 'pack absent' },
    soon: { label: 'Local', disabled: true, note: 'bientôt' },
});

/**
 * Les sources proposées : Auto et Serveur Kaona (le lecteur réseau ; Lucas, 26 nov. : « Kaona », pas « lecteur réseau ») pour un film du lecteur réseau ; Local sur le PC (son état : localStateOf),
 * « bientôt » sur le Mac (`localSoon`). Auto existe dès qu'une source sait se choisir seule : le lecteur réseau, ou le
 * local avec RIFE. Rien sur iPhone, Android ou la box pour un film d'ailleurs.
 */
export function smoothOptions({ nas = false, local = '', localSoon = false } = {}) {
    const loc = local || (localSoon ? 'soon' : '');
    const list = [];
    const localReady = loc === 'ready';
    if (nas || localReady) list.push({ id: 'auto', label: 'Auto', disabled: false, note: localReady ? 'ce PC' : 'le serveur Kaolu' });
    if (nas) list.push({ id: 'nas', label: 'Serveur Kaolu', disabled: false, note: `1080p, ${perSecond(60)}` });
    if (loc && LOCAL_OPTION[loc]) {
        const { engine, ...option } = LOCAL_OPTION[loc];
        list.push({ id: 'local', ...option, ...(engine ? { note: `${engine}, ${perSecond(60)}` } : {}) });
    }
    return list;
}

/**
 * La source réellement prise : le choix s'il est possible ; sinon (ou « Auto ») le local prêt (RIFE sur la
 * carte Nvidia), puis le lecteur réseau ; null : rien.
 */
export function resolveSource(choice, options) {
    const list = options || [];
    const usable = list.filter((o) => !o.disabled).map((o) => o.id);
    if (choice === 'local' && usable.includes('local')) return 'local';
    if (choice === 'nas' && usable.includes('nas')) return 'nas';
    if (list.some((o) => o.id === 'local' && o.ready && !o.disabled)) return 'local';
    if (usable.includes('nas')) return 'nas';
    return null;
}

/** Le numéro d'un profil Dolby Vision tel que l'app l'écrit (« P5 », « 8.1 », « Profile 7 ») ; 0 sinon. */
export function dvProfileNumber(p) {
    const m = /(\d+)/.exec(String(p || ''));
    return m ? Number(m[1]) : 0;
}

/**
 * Pourquoi le local refuse ce film : 'dv5' (Dolby Vision 5 : sa couche de base n'est pas de l'HDR10, les images
 * inventées sortiraient vertes et violettes), 'deja-fluide' (plus de 47 i/s) ; '' : il l'accepte.
 */
export function localRefusal(session, { fps = 0 } = {}) {
    const s = session || {};
    if (dvProfileNumber(s.dvProfile) === 5) return 'dv5';
    if (Number(fps) > 47) return 'deja-fluide';
    return '';
}

/** La cadence visée en local : 59,94 i/s pour 23,976 et 29,97 ; 60 sinon (comme smooth_local.vpy). */
export function localTargetFps(srcFps) {
    const f = Number(srcFps);
    if (!(f > 0)) return 60000 / 1001;
    const k = f * 1.001;
    return Math.abs(k - Math.round(k)) < 0.01 && [24, 30].includes(Math.round(k)) && Math.abs(f - Math.round(f)) > 0.01 ? 60000 / 1001 : 60;
}

// La jauge du local : le filtre ne va jamais plus vite que la lecture, donc pas de « ×1,15 » ici. Vert : au
// moins 98 % de la cadence visée et presque aucune image perdue ; orange : 90 % ou quelques pertes ; rouge en
// dessous. `drops` : les images perdues pendant `seconds` (la fenêtre glissante du pilote).
export const LOCAL_GREEN_RATIO = 0.98;
export const LOCAL_ORANGE_RATIO = 0.9;

export function localGaugeOf({ vfFps = 0, target = 60000 / 1001, drops = 0, seconds = 0 } = {}) {
    const v = Number(vfFps);
    if (!(v > 0)) return { tone: 'none', label: 'mesure…', hint: 'débit du filtre en cours de mesure' };
    const ratio = v / (Number(target) || 60000 / 1001);
    const lost = Math.max(0, Number(drops) || 0);
    const perMin = Number(seconds) > 0 ? (lost * 60) / Number(seconds) : lost;
    const label = perSecond(v.toLocaleString(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    if (ratio >= LOCAL_GREEN_RATIO && perMin < 3) return { tone: 'green', label, hint: 'temps réel tenu' };
    if (ratio >= LOCAL_ORANGE_RATIO && perMin < 30) return { tone: 'orange', label, hint: 'quelques images perdues' };
    return { tone: 'red', label, hint: 'trop lent : revenir à la lecture normale ?' };
}

/**
 * Les images par seconde vraiment montrées par le filtre local : celles que mpv lui a demandées moins celles qu'il a
 * perdues, sur les relevés gardés ({ at, asked, drops, generation }, ms). `estimated-vf-fps` ne le dit pas : il se
 * déduit des dates des images et reste à la cadence visée quand le calcul ne suit pas. null : pas assez de relevés
 * (2 s au moins, sans saut ni pause entre eux : le pilote repart alors d'une liste vide).
 */
export const RATE_MIN_MS = 2000;
export const RATE_WINDOW_MS = 5000;
export function obtainedRate(samples) {
    const list = Array.isArray(samples) ? samples : [];
    const last = list[list.length - 1];
    if (!last) return null;
    const first = list.find((x) => last.at - x.at <= RATE_WINDOW_MS) || list[0];
    const ms = last.at - first.at;
    if (!(ms >= RATE_MIN_MS)) return null;
    return Math.max(0, ((last.asked - first.asked - (last.drops - first.drops)) * 1000) / ms);
}

/** Les relevés suivants : vides après un saut (le script repart) ou une remise à zéro des images perdues. */
export function rateSamples(samples, next) {
    const list = Array.isArray(samples) ? samples : [];
    const last = list[list.length - 1];
    if (!last) return [next];
    if (next.at <= last.at) return list;
    if (next.generation !== last.generation || next.drops < last.drops || next.asked < last.asked) return [next];
    const kept = [...list, next];
    while (kept.length > 2 && next.at - kept[1].at >= RATE_WINDOW_MS) kept.shift();
    return kept;
}

/**
 * La cadence à écrire : la cadence visée quand elle est tenue (à 2 % près, la précision du relevé), sinon celle
 * mesurée, à l'unité. À vitesse réduite, le film demande moins d'images : la visée baisse avec lui.
 */
export function shownRate(measured, target, speed = 1) {
    const v = Number(measured);
    if (measured == null || !Number.isFinite(v)) return 0;
    const aim = (Number(target) || 60000 / 1001) * Math.min(1, Number(speed) || 1);
    return v >= aim * LOCAL_GREEN_RATIO ? aim : Math.round(v);
}

// ── L'avance du filtre local : les images déjà calculées après celle que mpv vient de demander, comptées par le
// script (smooth_local.vpy), jamais estimées. ──
const HELD_MEMORY = 1;
const HELD_BATTERY = 2;
const HELD_FILM = 4; // les images de ce film ne se gardent pas (Dolby Vision, HDR10+, AV1), ou mpv ne le sait pas encore
const HELD_REST = 8; // l'avance a été rendue pendant une longue pause

/** { images, seconds, maxSeconds, maxBytes, state } d'après le relevé du lecteur (mpv.rs, SmoothLead) ; null sans relevé,
 *  ou pour un film sans avance : rien n'en est dit à l'écran. */
export function leadOf(sm, { paused = false, emptied = false } = {}) {
    if (!sm || !(Number(sm.fps) > 0) || !sm.engine) return null;
    const images = Math.max(0, Number(sm.lead) || 0);
    const limit = Math.max(0, Number(sm.limit) || 0);
    const held = Number(sm.held) || 0;
    if (held & HELD_FILM) return null;
    let state = '';
    if (held & HELD_REST) state = 'rest';
    else if (!limit) state = 'none';
    else if (images >= limit) state = 'full';
    else if (held & HELD_BATTERY) state = 'battery';
    else if (held & HELD_MEMORY) state = 'memory';
    else if (emptied) state = 'emptied';
    else if (paused) state = 'filling';
    return { images, seconds: images / sm.fps, maxSeconds: limit / sm.fps, maxBytes: limit * (Number(sm.frameBytes) || 0), state };
}

const oneDecimal = (n) => n.toLocaleString(dateLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** « 11,5 s · 690 images · au maximum ». */
export function leadText(lead) {
    if (!lead) return '';
    if (lead.state === 'none') return L('aucune : pas assez de mémoire libre');
    if (lead.state === 'rest') return L('mémoire rendue : le calcul reprend à la lecture');
    const why = { full: 'au maximum', battery: 'batterie faible', memory: 'mémoire presque pleine', emptied: 'vidée par le saut', filling: 'calcul en cours' }[lead.state];
    return [L('{s} s · {n} images', { s: oneDecimal(lead.seconds), n: lead.images }), why ? L(why) : ''].filter(Boolean).join(' · ');
}

// ── Le témoin en direct de la fenêtre « 60 » (Lucas, 24 nov. soir) : le moteur, l'image, la cadence réelle, les
// images perdues des 10 dernières secondes et un verdict simple (Fluide / Limite / Saccadé). ──

/**
 * Les images perdues sur les `ms` dernières millisecondes, d'après des relevés { t, drops } (frame-drop-count de
 * mpv, qui repart de zéro à chaque saut : seuls les relevés d'après la dernière remise à zéro comptent). La base :
 * le dernier relevé d'avant la fenêtre, sinon le premier. { drops, seconds }.
 */
export function dropsInWindow(samples, now = Date.now(), ms = 10000) {
    const list = (Array.isArray(samples) ? samples : []).filter((x) => x && Number.isFinite(Number(x.t)) && Number.isFinite(Number(x.drops)) && Number(x.t) <= now);
    let from = 0;
    for (let i = 1; i < list.length; i++) if (Number(list[i].drops) < Number(list[i - 1].drops)) from = i;
    const tail = list.slice(from);
    const last = tail[tail.length - 1];
    if (!last) return { drops: 0, seconds: 0 };
    let base = tail[0];
    for (const x of tail) if (now - Number(x.t) >= ms) base = x;
    return { drops: Math.max(0, Number(last.drops) - Number(base.drops)), seconds: Math.max(0, (Number(last.t) - Number(base.t)) / 1000) };
}

const VERDICTS = [
    Object.freeze({ tone: 'green', label: 'Fluide' }),
    Object.freeze({ tone: 'orange', label: 'Limite' }),
    Object.freeze({ tone: 'red', label: 'Saccadé' }),
];

/**
 * Le verdict de la fenêtre « 60 » : la cadence sur les seuils de la jauge (98 % / 90 % de la cadence visée ;
 * ×1,15 / ×1,0 pour le lecteur réseau), les images perdues comptées telles quelles sur la fenêtre (une image égarée passe,
 * jusqu'à 5 « Limite », au-delà « Saccadé »), jamais sur moins de 3 s de relevés (après un saut ou au départ,
 * une seule perte ne doit pas valoir 60 par minute). Le pire des signes connus l'emporte.
 * `fps` : la cadence réelle (estimated-vf-fps), `drops` sur `seconds`, `speed` : la vitesse du lecteur réseau (facultative).
 */
export const VERDICT_MIN_SECONDS = 3;
export function fluidityVerdict({ fps = 0, target = 60000 / 1001, drops = 0, seconds = 0, speed = null, paused = false } = {}) {
    if (paused) return { tone: 'none', label: 'En pause' };
    const ranks = [];
    const lost = Math.max(0, Number(drops) || 0);
    if ((Number(seconds) || 0) >= VERDICT_MIN_SECONDS) ranks.push(lost <= 1 ? 0 : lost <= 5 ? 1 : 2);
    const v = Number(fps);
    if (v > 0) {
        const ratio = v / (Number(target) || 60000 / 1001);
        ranks.push(ratio >= LOCAL_GREEN_RATIO ? 0 : ratio >= LOCAL_ORANGE_RATIO ? 1 : 2);
    }
    const sp = Number(speed);
    if (speed != null && speed !== '' && Number.isFinite(sp) && sp > 0) ranks.push(sp >= GAUGE_GREEN ? 0 : sp >= GAUGE_ORANGE ? 1 : 2);
    if (!ranks.length) return { tone: 'none', label: 'Mesure…' };
    return { ...VERDICTS[Math.max(...ranks)] };
}

/** Une cadence, avec la virgule ou le point de la langue : « 60 », « 59,94 », « 23,976 ». */
export function fmtFps(n) {
    const v = Number(n);
    if (!(v > 0)) return '—';
    if (Math.abs(v - Math.round(v)) < 0.005) return String(Math.round(v));
    return v.toLocaleString(dateLocale(), { maximumFractionDigits: 3 });
}

/** La définition d'une image, comme la pastille de qualité : « 4K », « 1440p », « 1080p », « 720p »… */
export function resLabel(w, hgt) {
    const W = Number(w) || 0;
    const H = Number(hgt) || 0;
    if (!W && !H) return '';
    if (W >= 3200 || H >= 2000) return '4K';
    if (W >= 2400 || H >= 1400) return '1440p';
    if (W >= 1800 || H >= 1000) return '1080p';
    if (W >= 1200 || H >= 700) return '720p';
    return `${H || Math.round((W * 9) / 16)}p`;
}

/** « 60 i/s », « 23,976 → 59,94 i/s », dans la langue. */
const perSecond = (n) => L('{n} i/s', { n });
const reduced = (text, yes) => (yes ? L('{text} (réduit en 1080p)', { text }) : text);

/** Une durée écoulée, à la française : « 37 s », « 2 min », « 2 min 10 ». */
export function fmtElapsed(sec) {
    const t = Math.max(0, Math.round(Number(sec) || 0));
    if (t < 60) return `${t} s`;
    const m = Math.floor(t / 60);
    const r = t % 60;
    return r ? `${m} min ${String(r).padStart(2, '0')}` : `${m} min`;
}

/**
 * La ligne « Préparer » : la construction du moteur TensorRT (mpv.rs, smooth_local_status().prepare). Le
 * pourcentage n'est qu'une estimation (trtexec ne dit rien en route) : passé le temps prévu, plus de « 95 % »
 * figé, une barre sans fin et le temps écoulé.
 * { text, pct (0 à 95, ou null), indeterminate, running }.
 */
export function prepareView(p) {
    const st = p || {};
    if (st.running) {
        const el = Math.max(0, Number(st.elapsedSec) || 0);
        const exp = Number(st.expectedSec) > 0 ? Number(st.expectedSec) : 0;
        const est = exp ? (el / exp) * 100 : Number(st.percent) || 0;
        const pct = Math.round(Math.max(0, Math.min(95, est)));
        if (pct < 95) return { text: L('Préparation du moteur… {pct} % · {time}', { pct, time: fmtElapsed(el) }), pct, indeterminate: false, running: true };
        return { text: L('Préparation en cours… {time} — la première fois peut prendre 2 à 4 min', { time: fmtElapsed(el) }), pct: null, indeterminate: true, running: true };
    }
    if (st.error && !st.cancelled) return { text: 'La préparation a échoué : réessayer', pct: null, indeterminate: false, running: false };
    return { text: 'Préparer le moteur RIFE (1 à 4 min, une seule fois)', pct: null, indeterminate: false, running: false };
}

export const prepareLine = (p) => prepareView(p).text;

// MVTools travaille sur le processeur : jamais sur une source plus large que 1920 (la 4K de Lucas, décodée et
// réduite par le processeur pendant que la carte graphique construit le moteur : la lecture saccadait).
export const MV_MAX_WIDTH = 1920;
export const mvAllowed = (width) => !(Number(width) > MV_MAX_WIDTH);

/**
 * Ce que fait le mode local sur ce film, d'après l'état du PC (localStateOf), la préparation en cours et la
 * largeur de la source (video-params/w, avant le filtre) :
 *   'rife'      : RIFE, le moteur est prêt ;
 *   'wait'      : le moteur se construit : aucun filtre (lecture normale), RIFE se posera tout seul à la fin ;
 *   'need-rife' : 4K sans moteur : MVTools trop lent, il faut préparer RIFE ;
 *   'no-4k'     : 4K sans carte Nvidia : rien de possible ;
 *   'mv'        : MVTools (1080p ou moins) ;
 *   'none'      : rien (pas de pack…).
 */
export function localPlan({ state = '', preparing = false, width = 0 } = {}) {
    if (state === 'ready') return 'rife';
    if (preparing) return 'wait';
    if (state !== 'prepare' && state !== 'light') return 'none';
    if (!mvAllowed(width)) return state === 'prepare' ? 'need-rife' : 'no-4k';
    return 'mv';
}

// Les chutes qui durent : le débit du filtre sous 90 % de la cadence visée plus de 5 s d'affilée (une carte
// graphique prise par d'autres apps). `since` : le début de la chute (0 : pas de chute).
export const LOCAL_SLOW_RATIO = 0.9;
export const LOCAL_SLOW_MS = 5000;
export const LOCAL_SLOW_TEXT = 'Ta carte graphique est occupée par d’autres apps : ferme-les ou repasse en lecture normale';

export function localSlowStep(since, { vfFps = 0, target = 60000 / 1001, now = Date.now(), paused = false } = {}) {
    const v = Number(vfFps);
    const low = !paused && v > 0 && v < (Number(target) || 60000 / 1001) * LOCAL_SLOW_RATIO;
    const from = low ? Number(since) || now : 0;
    return { since: from, slow: !!from && now - from > LOCAL_SLOW_MS };
}

/** Une erreur de kaona-api, par son `code` (corps { error, code }) puis son code HTTP ; jamais par son texte. */
export function smoothErrorKind(err) {
    const code = String((err && err.data && err.data.code) || '');
    if (code === 'occupe' || code === 'dv5' || code === 'deja-fluide' || code === 'fichier-absent') return code;
    const status = Number(err && err.status);
    if (status === 404) return 'absent';
    if (status === 503) return 'occupe';
    if (status === 422) return 'dv5';
    if (status === 403) return 'refuse';
    if (err && err.unreachable) return 'injoignable';
    if (err && err.kind) return String(err.kind);
    return 'autre';
}

export const SMOOTH_ERROR_TEXT = Object.freeze({
    absent: '',
    'local-dv5': 'Mode fluide local impossible pour ce film (Dolby Vision 5). Lecture normale.',
    'local-deja-fluide': 'Ce film est déjà à plus de 47 i/s : pas besoin du mode fluide.',
    'local-filtre': 'Le mode fluide local n’a pas démarré : lecture normale.',
    'local-need-rife': 'RIFE est nécessaire pour la 4K : appuie sur Préparer',
    'local-no-4k': 'Mode fluide local impossible en 4K sans carte Nvidia (RIFE) : lecture normale.',
    'local-wait': 'Le moteur RIFE se prépare : lecture normale en attendant, le mode 60 i/s suivra tout seul',
    occupe: 'Mode fluide occupé : le serveur en prépare déjà pour d’autres. Lecture normale.',
    dv5: 'Mode fluide impossible pour ce film (Dolby Vision 5). Lecture normale.',
    'deja-fluide': 'Ce film est déjà à plus de 30 i/s : pas besoin du mode fluide.',
    'fichier-absent': 'Le serveur ne trouve pas le fichier de ce film : lecture normale.',
    audio: 'Le son de ce film ne passe pas sur cet appareil en mode fluide : lecture normale.',
    refuse: 'Mode fluide refusé pour ce film. Lecture normale.',
    injoignable: 'Compte Kaolu injoignable : lecture normale.',
    lent: 'Le serveur prépare trop lentement : lecture normale.',
    flux: 'Le flux du mode fluide ne se lit pas : lecture normale.',
    arret: 'Le serveur a arrêté le mode fluide : lecture normale.',
    autre: 'Mode fluide indisponible : lecture normale.',
});

// Ce que dit la ligne du menu après un refus, pour ce film.
export const SMOOTH_ISSUE_SHORT = Object.freeze({
    occupe: 'occupé',
    dv5: 'Dolby Vision 5',
    'deja-fluide': 'déjà fluide',
    'fichier-absent': 'fichier absent',
    audio: 'son incompatible',
    refuse: 'refusé',
    injoignable: 'injoignable',
    lent: 'trop lent',
    flux: 'flux illisible',
    arret: 'arrêté',
    autre: 'indisponible',
    'need-rife': '4K : RIFE à préparer',
    'no-4k': '4K : RIFE requis',
    wait: 'moteur en préparation',
});

export const toFilm = (base, raw) => (Number(base) || 0) + Math.max(0, Number(raw) || 0);
export const toStream = (base, film) => Math.max(0, (Number(film) || 0) - (Number(base) || 0));

/** Le début du flux dans le film, tel que kaona-api le rend (startPosition), sinon la position demandée. */
export function smoothBase(r, fallback) {
    const n = Number(r && r.startPosition);
    return r && r.startPosition != null && Number.isFinite(n) && n >= 0 ? n : Math.max(0, Number(fallback) || 0);
}

// Le son est copié tel quel par le lecteur réseau : ce que la vidéo de l'iPhone et des ExoPlayer savent lire.
const EASY_AUDIO = /^(AC3|EAC3|E-AC-3|AC-3|AAC|MP3|OPUS|FLAC)$/i;

/**
 * La piste de son à demander au lecteur réseau. `limited` : la vidéo de l'iPhone ('ios') ou ExoPlayer ('android') ; là,
 * TrueHD et DTS ne passent pas toujours : une piste AC-3, E-AC-3 ou AAC (de la même langue d'abord) est prise
 * à la place. Rend { index, changed, ok } ; ok faux : aucune piste lisible, il faut prévenir.
 */
export function pickSmoothAudio(audioTracks, wantedIndex, { limited = '' } = {}) {
    const list = Array.isArray(audioTracks) ? audioTracks : [];
    const chosen = (wantedIndex != null && list.find((a) => Number(a.index) === Number(wantedIndex))) || list.find((a) => a.isDefault) || list[0] || null;
    const index = chosen && chosen.index != null ? Number(chosen.index) : wantedIndex == null ? null : Number(wantedIndex);
    if (!limited || !chosen || EASY_AUDIO.test(String(chosen.codec || ''))) return { index: wantedIndex == null && !limited ? null : index, changed: false, ok: true };
    const easy = list.filter((a) => EASY_AUDIO.test(String(a.codec || '')));
    const better = easy.find((a) => a.lang && a.lang === chosen.lang) || easy[0] || null;
    if (better) return { index: Number(better.index), changed: true, ok: true };
    return { index, changed: false, ok: false };
}

/**
 * L'URL d'un sous-titre de Jellyfin (…/Subtitles/<index>/<ticks>/Stream.<format>) décalée de `sec` : Jellyfin
 * retire ce début aux répliques, qui suivent alors le flux fluide (son 0 = `sec` dans le film). Décalé, le
 * format devient WebVTT (Jellyfin le convertit ; un ASS servi tel quel garderait ses horaires d'origine).
 */
export function shiftSubtitleUrl(url, sec) {
    const u = String(url || '');
    const ticks = Math.max(0, Math.round((Number(sec) || 0) * 1e7));
    if (!ticks) return u;
    return u.replace(/\/Subtitles\/(\d+)\/\d+\/Stream\.[a-z0-9]+/i, (_m, idx) => `/Subtitles/${idx}/${ticks}/Stream.vtt`);
}

export const isImageSub = (codec) => IMAGE_SUBS.test(String(codec || ''));

/**
 * Les pistes en cours, dans la numérotation de Jellyfin (son index de flux), à demander au lecteur réseau : le son par
 * son index, le sous-titre par son index (ou null : aucun). Avec mpv / ExoPlayer, ce que le lecteur a vraiment
 * choisi (ses pistes cochées) passe avant ce que la session a retenu.
 */
export function smoothTracksOf(session, { native = false } = {}) {
    const s = session || {};
    const audio = Array.isArray(s.audioTracksMeta) ? s.audioTracksMeta : [];
    const subs = Array.isArray(s.subtitleTracksMeta) ? s.subtitleTracksMeta : [];
    const tracks = Array.isArray(s.telemetry && s.telemetry.tracks) ? s.telemetry.tracks : [];
    const arc = s.arcSource || null;
    const idx = (m) => (m && m.index != null && Number.isFinite(Number(m.index)) ? Number(m.index) : null);

    let audioIndex = null;
    if (native || arc) {
        const sel = arc ? null : tracks.find((t) => t.trackType === 'audio' && t.selected);
        const aid = arc ? String(arc.aid) : sel ? String(sel.id) : String(s.aid ?? 'auto');
        audioIndex = idx(audio.find((a) => a.mpvAid != null && String(a.mpvAid) === aid));
    } else if (s.aid != null && s.aid !== '' && s.aid !== 'auto' && Number.isFinite(Number(s.aid))) {
        audioIndex = Number(s.aid);
    }

    const byUrl = (u) => subs.find((x) => x.externalUrl && x.externalUrl === u) || null;
    const embedded = (sid) => subs.find((x) => !x.isExternal && x.mpvSid != null && String(x.mpvSid) === String(sid)) || null;
    let sub = null;
    const sid = arc ? String(arc.sid) : String(s.sid ?? 'no');
    if (!arc && s.extSubUrl) sub = byUrl(s.extSubUrl);
    else if (sid.startsWith('ext:')) sub = subs[Number(sid.slice(4))] || null;
    else if (native && !arc && tracks.some((t) => t.trackType === 'sub')) {
        const sel = tracks.find((t) => t.trackType === 'sub' && t.selected);
        sub = !sel ? null : sel.externalUrl ? byUrl(sel.externalUrl) : embedded(sel.id);
    } else if (native || arc) {
        if (sid === 'auto' && !s.subChanged && (s.externalSubs || []).length) sub = byUrl(s.externalSubs[0]);
        else if (sid !== 'no' && sid !== 'auto') sub = embedded(sid);
    } else if (sid !== 'no') {
        sub =
            subs.find((x, i) => sid === String(x.mpvSid ?? x.index ?? i + 1) || sid === String(x.index)) ||
            (sid === 'auto' ? subs.find((x) => x.isDefault) || subs[0] || null : null);
    }
    // Un fichier ajouté dans le lecteur n'est pas sur le serveur : rien à redemander.
    const subIndex = sub && !Array.isArray(sub.cues) ? idx(sub) : null;
    return { audioIndex, subIndex };
}

/**
 * Le retour à la lecture normale : les pistes choisies, dans la numérotation du lecteur (mpv : numéros d'ordre,
 * un sous-titre à côté du fichier par son URL ; la vidéo de la page : l'index de Jellyfin).
 */
export function fileTracksFor(session, { audioIndex = null, subIndex = null } = {}, { native = false } = {}) {
    const s = session || {};
    const audio = Array.isArray(s.audioTracksMeta) ? s.audioTracksMeta : [];
    const subs = Array.isArray(s.subtitleTracksMeta) ? s.subtitleTracksMeta : [];
    const a = audioIndex == null ? null : audio.find((x) => Number(x.index) === Number(audioIndex)) || null;
    const aid = !a ? 'auto' : native ? String(a.mpvAid ?? 'auto') : String(a.index);
    const sub = subIndex == null ? null : subs.find((x) => Number(x.index) === Number(subIndex)) || null;
    if (!sub) return { aid, sid: 'no', extSubUrl: '' };
    if (native) return sub.isExternal ? { aid, sid: 'auto', extSubUrl: sub.externalUrl || '' } : { aid, sid: String(sub.mpvSid), extSubUrl: '' };
    return { aid, sid: String(sub.mpvSid ?? sub.index), extSubUrl: '' };
}

// ─── Le pilote (relié au lecteur par app.js) ───────────────────────────────────────────────────────────────

/**
 * deps : platform, getKaona, toast, getSession, isNative, getWebVideo, linkedProfile (kaona.jellyfin()),
 * serverOf(id) → { url, token }, clientOf(id), render, updateDom, playOptions(session), reloadNormal(),
 * stopAutoQuality(), parseCues(text), syncWebSubtitles(), popoverOpen(), storage (localStorage ou null).
 */
export function createSmooth(deps) {
    const { platform } = deps;
    let prefs = null; // lues au premier besoin (pas au chargement du module)
    let cur = null; // la séance fluide en cours : { s, phase: 'preparing' | 'on', … }
    let serviceMissing = false; // 404 : pas encore en service, l'option se cache jusqu'au prochain démarrage
    let lastIssue = null; // { itemId, kind } : le dernier refus, dit dans le menu pour ce film
    let overlay = null;
    // Le mode local (mpv.rs) : son état sur ce PC (smooth_local_status, relu au besoin), et la séance en cours.
    let localStatus = null;
    let localStatusAt = 0;
    let localFetch = null;
    let loc = null; // { s, engine, target, samples: [{ t, drops }], tone, redSaid, slowSince, slow, downscaled, timer }
    let prepTimer = null;
    let pendingRife = null; // le film qui attend le moteur RIFE (construction en cours, ou 4K sans moteur)

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const storage = () => {
        try {
            return deps.storage !== undefined ? deps.storage : globalThis.localStorage || null;
        } catch {
            return null;
        }
    };
    const getPrefs = () => (prefs = prefs || loadSmoothPrefs(storage()));
    const setPrefs = (patch) => (prefs = saveSmoothPrefs(storage(), { ...getPrefs(), ...patch }));
    const native = () => !!deps.isNative();
    const mine = (s) => !!cur && !!s && cur.s === s;
    const streamOn = (s) => mine(s) && cur.phase === 'on';
    const desktopMpv = () => !!(platform.nativeMpv && !platform.android && !platform.tv);
    const localSoon = () => desktopMpv() && platform.os === 'macos';
    const localPossible = () => desktopMpv() && platform.os === 'windows' && native() && typeof platform.smoothLocalStatus === 'function';
    const localOn = (s) => !!loc && !!s && loc.s === s;

    // L'état du local sans ce qui bouge à chaque seconde (le pourcentage et le temps de la préparation) : seul
    // un vrai changement redessine le menu ; le reste se met à jour sur place (paint).
    const statusShape = (st) => {
        if (!st || typeof st !== 'object') return JSON.stringify(st);
        const p = st.prepare || {};
        return JSON.stringify({ ...st, prepare: { running: !!p.running, done: !!p.done, cancelled: !!p.cancelled, error: p.error || '' } });
    };

    // L'état du local, relu au plus toutes les 5 s (ou de force) ; le menu ouvert se redessine s'il a changé.
    function refreshLocal(force = false) {
        if (!localPossible()) return Promise.resolve(null);
        if (!force && localStatus && Date.now() - localStatusAt < 5000) return Promise.resolve(localStatus);
        if (localFetch) return localFetch;
        const before = statusShape(localStatus);
        const had = !!localStatus;
        const wasReady = localStateOf(localStatus) === 'ready';
        localFetch = platform
            .smoothLocalStatus()
            .catch(() => localStatus) // pas de réponse cette fois : l'état connu reste
            .then((st) => {
                localFetch = null;
                localStatus = st;
                localStatusAt = Date.now();
                // Le bouton « 60 » vient avec le premier état lu : la barre est redessinée, menu ouvert ou non.
                if ((statusShape(st) !== before && deps.popoverOpen()) || (!had && localStateOf(st))) deps.render();
                else if (st) paint();
                // Le moteur vient d'être prêt (ici ou ailleurs) : RIFE prend la place de MVTools, ou se pose.
                if (!wasReady && localStateOf(st) === 'ready' && !prepTimer) switchToRife();
                return st;
            });
        return localFetch;
    }

    function localState() {
        if (localSoon()) return 'soon';
        if (!localPossible()) return '';
        if (!localStatus) {
            refreshLocal();
            return '';
        }
        return localStateOf(localStatus);
    }

    function optionsFor(s) {
        const jf = (deps.linkedProfile && deps.linkedProfile()) || null;
        const srv = s ? deps.serverOf(s.serverId) : null;
        const nas =
            !serviceMissing &&
            nasEligible(s, { linkedLocalServerId: jf && jf.localServerId, linkedJellyfinServerId: jf && jf.serverId, serverUrl: srv && srv.url });
        // Un film hors ligne ou d'ailleurs passe aussi en local : tout ce que lit mpv.
        return smoothOptions({ nas, local: s ? localState() : '' });
    }

    // ── Le mode local : le filtre de mpv sur le film en cours ──
    async function enterLocal(s, { manual = false, switched = false } = {}) {
        if (!s || localOn(s)) return;
        // mpv doit avoir ouvert le film (sa cadence, sa taille, ses couleurs) : 6 s au plus à la main ; au départ
        // automatique, jusqu'à 30 s (un film 4K servi par le réseau s'ouvre lentement : posé trop tôt, le filtre
        // échouait et le menu restait sur « indisponible » jusqu'à le décocher et le recocher ; Lucas, 26 nov.).
        const waitTicks = manual ? 24 : 120;
        for (let i = 0; i < waitTicks && deps.getSession() === s && !(s.telemetry && Number(s.telemetry.width) > 0); i++) await sleep(250);
        if (deps.getSession() !== s) return;
        const tel = s.telemetry || {};
        const refusal = localRefusal(s, { fps: tel.fps });
        if (refusal) {
            lastIssue = { itemId: s.itemId, kind: refusal };
            if (manual) deps.toast(SMOOTH_ERROR_TEXT[`local-${refusal}`]);
            return;
        }
        // Pendant la construction du moteur : aucun filtre (la carte graphique est prise, MVTools saccadait) ;
        // en 4K sans moteur : MVTools trop lent sur le processeur. RIFE se posera tout seul une fois prêt.
        const plan = localPlan({ state: localStateOf(localStatus), preparing: !!(localStatus && localStatus.prepare && localStatus.prepare.running), width: tel.width });
        if (plan !== 'rife' && plan !== 'mv') {
            if (plan === 'none') return;
            lastIssue = { itemId: s.itemId, kind: plan };
            if (plan === 'wait' || plan === 'need-rife') pendingRife = s;
            if (plan === 'wait' && !prepTimer) followPrepare();
            if (manual) deps.toast(SMOOTH_ERROR_TEXT[`local-${plan}`]);
            deps.render();
            return;
        }
        if (cur) leaveQuiet();
        let r;
        try {
            r = await platform.smoothLocalSet(true, 'auto');
        } catch (first) {
            // Au départ automatique, un second essai un peu plus tard avant de dire « indisponible ».
            let err = first;
            if (!manual && deps.getSession() === s) {
                await sleep(4000);
                if (deps.getSession() !== s) return;
                try {
                    r = await platform.smoothLocalSet(true, 'auto');
                    err = null;
                } catch (again) {
                    err = again;
                }
            }
            if (err) {
                lastIssue = { itemId: s.itemId, kind: 'autre' };
                if (manual || deps.getSession() === s) deps.toast(`${L(SMOOTH_ERROR_TEXT['local-filtre'])}${err ? ` (${String(err).slice(0, 120)})` : ''}`);
                return;
            }
        }
        if (deps.getSession() !== s) {
            platform.smoothLocalSet(false).catch(() => {});
            return;
        }
        lastIssue = null;
        const downscaled = Number(tel.width) > 1920 || Number(tel.height) > 1088;
        loc = { s, engine: (r && r.engine) || 'mv', target: localTargetFps(tel.fps), samples: [], tone: '', redSaid: false, slowSince: 0, slow: false, startedAt: Date.now(), downscaled, timer: null, srcW: Number(tel.width) || 0, srcH: Number(tel.height) || 0, srcFps: Number(tel.fps) || 0 };
        ensureLive();
        pendingRife = loc.engine === 'rife' ? null : pendingRife;
        // Réduit en 1920 de large : le recadrage des barres noires (en pixels du fichier) ne vaut plus.
        if (downscaled) {
            s.cropApplied = '';
            platform.mpvSetProperty('video-crop', '').catch(() => {});
        }
        sampleRate(loc);
        startLocalGauge(loc);
        const what = loc.engine === 'rife' ? 'RIFE sur la carte graphique' : 'MVTools sur le processeur';
        if (switched && loc.engine === 'rife') deps.toast('Mode 60 i/s actif');
        else deps.toast(reduced(L('Mode fluide local : {what}', { what: L(what) }), downscaled));
        deps.render();
        refreshLocal(true);
    }

    async function leaveLocal(text = '') {
        const c = loc;
        if (!c) return;
        clearInterval(c.timer);
        loc = null;
        await platform.smoothLocalSet(false).catch(() => {});
        if (text) deps.toast(text);
        deps.render();
    }

    // Seulement en mémoire (le moteur garde le filtre si le même film se recharge, mpv.rs smooth_reapply).
    function dropLocal() {
        if (!loc) return;
        clearInterval(loc.timer);
        loc = null;
    }

    // Le relevé du filtre dans l'état du lecteur : undefined quand ce lecteur ne le donne pas, null quand le filtre
    // n'a encore rien rendu.
    const filterOf = (c) => (c && c.s.telemetry ? c.s.telemetry.smooth : undefined);

    // Un relevé de plus : la cadence obtenue (en lecture seulement), et le moment où un saut a vidé l'avance.
    function sampleRate(c) {
        const sm = filterOf(c);
        if (!sm) return;
        if (sm.generation !== c.generation) {
            if (c.generation) c.emptiedAt = Date.now();
            c.generation = sm.generation;
        }
        if (c.s.paused || (c.s.telemetry && c.s.telemetry.paused)) {
            c.rates = [];
            return;
        }
        c.rates = rateSamples(c.rates, { at: Number(sm.readMs) || 0, asked: Number(sm.asked) || 0, drops: Number(c.s.telemetry.droppedFrames) || 0, generation: sm.generation });
        const v = obtainedRate(c.rates);
        if (v != null) c.rate = v;
    }

    // Les images par seconde montrées en local : mesurées quand le lecteur donne le relevé du filtre (0 : pas encore),
    // sinon la cadence que mpv annonce.
    const localRate = (c) => {
        const tel = (c && c.s.telemetry) || {};
        return tel.smooth === undefined ? Number(tel.renderedFps) || 0 : shownRate(c.rate, c.target, tel.speed);
    };
    const localAim = (c) => c.target * Math.min(1, Number(c.s.telemetry && c.s.telemetry.speed) || 1);

    // Le filtre qui ne calcule pas (son script a échoué, laisse passer l'image telle quelle, ou s'est arrêté) : le mode
    // est coupé et on le dit, plutôt qu'un bouton allumé sur une lecture normale. Un autre moteur que prévu : son vrai nom.
    function checkFilter(c, now) {
        const sm = filterOf(c);
        if (sm === undefined) return false;
        if (sm && sm.engine && sm.engine !== c.engine) {
            c.engine = sm.engine;
            deps.render();
        }
        const pos = Number(c.s.timePos) || 0;
        const working = sm && sm.engine && (sm.asked !== c.askedSeen || sm.generation !== c.generationSeen);
        if (working || c.s.paused || !c.stuck) {
            c.stuck = { at: now, pos };
            c.askedSeen = sm ? sm.asked : -1;
            c.generationSeen = sm ? sm.generation : 0;
            return false;
        }
        // Cinq secondes de film passées sans qu'une image soit demandée au filtre.
        if (now - c.stuck.at < 5000 || pos - c.stuck.pos < 3 || pos > (Number(c.s.duration) || Infinity) - 5) return false;
        lastIssue = { itemId: c.s.itemId, kind: 'autre' };
        leaveLocal(SMOOTH_ERROR_TEXT['local-filtre']);
        return true;
    }

    function localGauge(c) {
        const sm = c.samples;
        const first = sm[0];
        const last = sm[sm.length - 1];
        const drops = first && last ? Math.max(0, last.drops - first.drops) : 0;
        const seconds = first && last ? (last.t - first.t) / 1000 : 0;
        return localGaugeOf({ vfFps: localRate(c), target: localAim(c), drops, seconds });
    }

    function startLocalGauge(c) {
        clearInterval(c.timer);
        c.timer = setInterval(() => {
            if (loc !== c) return clearInterval(c.timer);
            const s = c.s;
            const now = Date.now();
            const tel = s.telemetry || {};
            const d = Number(tel.droppedFrames) || 0;
            sampleRate(c);
            if (checkFilter(c, now)) return;
            // frame-drop-count repart de zéro à chaque saut : la fenêtre aussi, et la chute en cours.
            if (c.samples.length && d < c.samples[c.samples.length - 1].drops) {
                c.samples = [];
                c.slowSince = 0;
            }
            // Les chutes qui durent (plus de 5 s sous 90 % de la cadence visée) : le conseil, dans le menu et une
            // fois en toast. Les 10 premières secondes, le filtre démarre (TensorRT) : rien.
            const starting = now - c.startedAt < 10000;
            const slow = localSlowStep(c.slowSince, { vfFps: localRate(c), target: localAim(c), now, paused: !!s.paused || starting });
            c.slowSince = slow.since;
            if (slow.slow !== c.slow) {
                c.slow = slow.slow;
                if (c.slow && !c.redSaid) {
                    c.redSaid = true;
                    deps.toast(LOCAL_SLOW_TEXT);
                }
            }
            if (s.paused) return paint();
            c.samples.push({ t: now, drops: d });
            while (c.samples.length > 2 && now - c.samples[0].t > 30000) c.samples.shift();
            c.tone = localGauge(c).tone;
            paint();
        }, 1000);
    }

    // ── Les mises à jour sur place : le menu ouvert n'est jamais redessiné pour un chiffre (le défilement reste) ──
    const byId = (id) => (typeof document !== 'undefined' && document.getElementById ? document.getElementById(id) : null);

    // Le conseil sous la jauge, en local : rien, orange (quelques pertes), rouge (trop d'images perdues) ou la
    // carte graphique occupée (le débit du filtre tombé plus de 5 s).
    function localHintKind(s) {
        if (!localOn(s)) return '';
        if (loc.slow) return 'slow';
        const tone = localGauge(loc).tone;
        if (tone === 'red' && loc.samples.length >= 10) return 'red';
        return tone === 'orange' ? 'orange' : '';
    }

    function localHintNodes(kind) {
        if (kind === 'slow' || kind === 'red') {
            const c = loc;
            return [
                h(
                    'div',
                    { class: 'smooth-hint is-red' },
                    h('span', null, kind === 'slow' ? LOCAL_SLOW_TEXT : 'Trop lent : revenir à la lecture normale ?'),
                    h('button', { class: 'smooth-hint__btn', type: 'button', 'data-tv-key': 'smooth:normal', onClick: () => loc === c && leaveLocal('Lecture normale') }, 'Revenir à la lecture normale')
                ),
            ];
        }
        if (kind === 'orange') return [h('div', { class: 'smooth-hint is-orange' }, 'Le filtre suit tout juste : quelques images perdues')];
        return [];
    }

    function paintPrepare(p) {
        const v = prepareView(p);
        const line = byId('smooth-prepare-line');
        const said = L(v.text);
        if (line && line.textContent !== said) line.textContent = said;
        const bar = byId('smooth-prepare-bar');
        if (bar && bar.classList) bar.classList.toggle('is-indeterminate', v.indeterminate);
        const fill = byId('smooth-prepare-fill');
        if (fill && fill.style) fill.style.width = v.indeterminate ? '' : `${v.pct || 0}%`;
    }

    // Ce qui bouge (l'état, la jauge, la préparation, le conseil) : sur les nœuds déjà là, par leur id.
    function paint() {
        const s = deps.getSession();
        if (!s) return;
        const status = byId('smooth-status');
        if (status) {
            const opts = optionsFor(s);
            const t = L(statusText(s, opts.some((o) => !o.disabled), opts));
            if (status.textContent !== t) status.textContent = t;
        }
        const g = localOn(s) ? localGauge(loc) : null;
        const el = byId('smooth-gauge');
        if (el && g) {
            el.className = `smooth-gauge is-${g.tone}`;
            const label = L(g.label);
            if (el.textContent !== label) el.textContent = label;
            el.title = L(g.hint);
        }
        paintPrepare((localStatus && localStatus.prepare) || {});
        paintLive(s);
        const slot = byId('smooth-local-hint');
        if (slot && slot.setAttribute) {
            // Dans la fenêtre « 60 », le verdict dit déjà « Limite » : seul le conseil qui propose d'agir reste.
            const raw = localHintKind(s);
            const kind = slot.getAttribute('data-pop') === '1' && raw === 'orange' ? '' : raw;
            if ((slot.getAttribute('data-kind') || '') !== kind) {
                slot.setAttribute('data-kind', kind);
                slot.textContent = '';
                slot.append(...localHintNodes(kind));
            }
        }
    }

    // ── Le témoin en direct (fenêtre « 60 », panneau « Signal et diagnostic ») ──
    // Les images perdues relevées chaque seconde, pour le local comme pour le lecteur réseau, tant que le mode tourne ou
    // que la fenêtre est ouverte ; le minuteur s'arrête de lui-même ensuite.
    let live = { s: null, samples: [], timer: null };
    const liveWanted = () => {
        const s = deps.getSession();
        return !!s && (deps.popoverOpen() || localOn(s) || mine(s) || pendingRife === s);
    };
    function sampleLive() {
        const s = deps.getSession();
        if (!s) return;
        if (live.s !== s) live = { ...live, s, samples: [] };
        const now = Date.now();
        live.samples.push({ t: now, drops: Number(s.telemetry && s.telemetry.droppedFrames) || 0 });
        while (live.samples.length > 2 && now - live.samples[0].t > 15000) live.samples.shift();
    }
    function ensureLive() {
        if (live.timer || !liveWanted()) return;
        sampleLive();
        live.timer = setInterval(() => {
            if (!liveWanted()) {
                clearInterval(live.timer);
                live = { s: null, samples: [], timer: null };
                return;
            }
            sampleLive();
            paintLive(deps.getSession());
        }, 1000);
        if (live.timer && typeof live.timer.unref === 'function') live.timer.unref();
    }

    // L'avance calculée du mode local sur ce film ; null s'il ne tourne pas ou si le lecteur ne la donne pas.
    function localLead(s) {
        if (!localOn(s)) return null;
        return leadOf(filterOf(loc), { paused: !!s.paused, emptied: !!loc.emptiedAt && Date.now() - loc.emptiedAt < 4000 });
    }

    // La cadence du film et celle montrée (0 : pas encore mesurée) quand le mode tourne ; null sinon.
    function rateNow(s) {
        if (localOn(s)) return { source: loc.srcFps, shown: localRate(loc) };
        if (!streamOn(s)) return null;
        const tel = s.telemetry || {};
        const win = live.s === s ? dropsInWindow(live.samples, Date.now(), 10000) : { drops: 0, seconds: 0 };
        const lost = win.seconds >= VERDICT_MIN_SECONDS ? win.drops / win.seconds : 0;
        return { source: Number(cur.sourceFps) || 0, shown: tel.renderedFps > 0 ? shownRate(tel.renderedFps - lost, cur.outFps, tel.speed) : 0 };
    }

    // Ce que fait le mode sur ce film, en clair ; null s'il ne fait rien (ni en marche, ni en attente de RIFE).
    function liveInfo(s) {
        if (!s) return null;
        const tel = s.telemetry || {};
        const win = live.s === s ? dropsInWindow(live.samples, Date.now(), 10000) : { drops: 0, seconds: 0 };
        const twoDecimals = (v) => v.toLocaleString(dateLocale(), { minimumFractionDigits: Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 });
        const fpsText = (real, target) => perSecond(`${Number(real) > 0 ? twoDecimals(Number(real)) : '—'} / ${fmtFps(target)}`);
        const sessionRes = () => (String(s.resolution || '') === '4K UHD' ? '4K' : String(s.resolution || ''));
        if (localOn(s)) {
            // Les 10 premières secondes, le filtre démarre (TensorRT) : pas de verdict (comme la jauge).
            const starting = (deps.now ? deps.now() : Date.now()) - loc.startedAt < 10000;
            const src = resLabel(loc.srcW, loc.srcH) || sessionRes();
            const out = loc.downscaled ? '1080p' : src;
            const res = src && out && src !== out ? `${src} → ${out}` : src || out;
            const lead = localLead(s);
            const rate = localRate(loc);
            return {
                kind: 'local',
                engine: loc.engine === 'rife' ? 'RIFE · carte graphique' : 'MVTools · processeur',
                io: `${res ? `${res}, ` : ''}${perSecond(`${fmtFps(loc.srcFps)} → ${fmtFps(loc.target)}`)}`,
                fps: fpsText(rate, loc.target),
                drops: win,
                verdict: starting && !s.paused ? { tone: 'none', label: 'Démarrage…' } : fluidityVerdict({ fps: rate, target: localAim(loc), drops: win.drops, seconds: win.seconds, paused: !!s.paused }),
                bufLabel: lead ? 'Avance calculée' : 'Réserve',
                buf: lead ? leadText(lead) : 'aucune : temps réel',
            };
        }
        if (mine(s)) {
            const st = cur.lastState || {};
            const src = cur.downscaled ? sessionRes() || '4K' : resLabel(tel.width, tel.height) || sessionRes();
            const res = cur.downscaled ? `${src} → 1080p` : src;
            const io = `${res ? `${res}, ` : ''}${perSecond(`${fmtFps(cur.sourceFps)} → ${fmtFps(cur.outFps)}`)}`;
            if (cur.phase !== 'on') {
                const need = startThreshold(getPrefs());
                return {
                    kind: 'nas-prep',
                    engine: 'NAS · kaona-smooth',
                    io,
                    fps: fpsText(0, cur.outFps),
                    drops: { drops: 0, seconds: 0 },
                    verdict: { tone: 'none', label: 'Préparation' },
                    bufLabel: 'Réserve',
                    buf: L('{n} / {need} s d’avance', { n: Math.max(0, Math.floor(Number(st.secondsAhead) || 0)), need }),
                };
            }
            const ahead = Number(st.secondsAhead);
            const speed = st.paused ? GAUGE_GREEN : st.speed;
            const g = gaugeOf(st.speed, { paused: !!st.paused });
            return {
                kind: 'nas',
                engine: 'NAS · kaona-smooth',
                io,
                fps: fpsText(tel.renderedFps, cur.outFps),
                drops: win,
                verdict: fluidityVerdict({ fps: tel.renderedFps, target: cur.outFps, drops: win.drops, seconds: win.seconds, speed, paused: !!s.paused }),
                bufLabel: 'Réserve',
                buf: `${Number.isFinite(ahead) ? L('{n} s d’avance', { n: Math.round(ahead) }) : L('mesure…')} · NAS ${L(g.label)}`,
            };
        }
        if (pendingRife === s && getPrefs().on) {
            const p = (localStatus && localStatus.prepare) || {};
            const res = resLabel(tel.width, tel.height) || sessionRes();
            return {
                kind: 'wait',
                engine: p.running ? 'RIFE · moteur en construction' : 'RIFE · moteur à préparer',
                io: `${res ? `${res}, ` : ''}${L('{n} i/s (lecture normale)', { n: fmtFps(tel.fps) })}`,
                fps: fpsText(0, localTargetFps(tel.fps)),
                drops: win,
                verdict: { tone: 'none', label: 'Lecture normale' },
                bufLabel: 'Moteur',
                buf: p.running ? L('en construction · {time}', { time: fmtElapsed(p.elapsedSec) }) : 'à préparer (bouton ci-dessous)',
            };
        }
        return null;
    }

    // `timed` : dire aussi les 10 secondes d'une mesure entière, là où le nom de la ligne ne les dit pas.
    function dropsText(w, timed = false) {
        const several = getLang() === 'fr' ? w.drops > 1 : w.drops !== 1;
        const partial = w.seconds > 0 && w.seconds < 9.5;
        const vars = { n: w.drops, s: partial ? Math.round(w.seconds) : 10 };
        if (partial || timed) return L(several ? '{n} images en {s} s' : '{n} image en {s} s', vars);
        return L(several ? '{n} images' : '{n} image', vars);
    }

    function liveNodes(s) {
        const info = liveInfo(s);
        if (!info) return [];
        const row = (label, id, value, labelId) => [h('span', { class: 'smooth-live__key', id: labelId || null }, label), h('span', { class: 'smooth-live__val', id }, value)];
        return [
            h(
                'div',
                { class: 'smooth-live', id: 'smooth-live', role: 'status' },
                h(
                    'div',
                    { class: 'smooth-live__verdict' },
                    h('span', { class: `smooth-dot is-${info.verdict.tone}`, id: 'smooth-live-dot' }),
                    h('span', { class: 'smooth-live__word', id: 'smooth-live-verdict' }, info.verdict.label),
                    h('span', { class: 'smooth-live__fps', id: 'smooth-live-fps', title: 'Cadence réelle / cadence visée' }, info.fps)
                ),
                h(
                    'div',
                    { class: 'smooth-live__grid' },
                    ...row('Moteur', 'smooth-live-engine', info.engine),
                    ...row('Image', 'smooth-live-io', info.io),
                    ...row('Perdues (10 s)', 'smooth-live-drops', dropsText(info.drops)),
                    ...row(info.bufLabel, 'smooth-live-buf', info.buf, 'smooth-live-buflabel')
                )
            ),
        ];
    }

    function paintLive(s) {
        const box = byId('smooth-live');
        if (!box || !s) return;
        const info = liveInfo(s);
        if (!info) return;
        const set = (id, text) => {
            const el = byId(id);
            const said = L(text);
            if (el && el.textContent !== said) el.textContent = said;
        };
        const dot = byId('smooth-live-dot');
        if (dot) dot.className = `smooth-dot is-${info.verdict.tone}`;
        set('smooth-live-verdict', info.verdict.label);
        set('smooth-live-fps', info.fps);
        set('smooth-live-engine', info.engine);
        set('smooth-live-io', info.io);
        set('smooth-live-drops', dropsText(info.drops));
        set('smooth-live-buflabel', info.bufLabel);
        set('smooth-live-buf', info.buf);
    }

    // Les lignes du panneau « Signal et diagnostic » (clic droit, touche I).
    function diagRows(s) {
        if (!s) return [];
        ensureLive();
        const info = liveInfo(s);
        const mode = `Smooth ${perSecond(60)}`;
        if (!info) return barState().visible ? [[mode, getPrefs().on ? 'activé, pas en marche sur ce film' : 'désactivé']] : [];
        return [
            [mode, `${L(info.engine)} · ${info.io}`],
            ['Smooth · cadence', `${info.fps} · ${L(info.verdict.label)}`],
            ['Smooth · perdues', dropsText(info.drops, true)],
            [`Smooth · ${L(info.bufLabel).toLowerCase()}`, info.buf],
        ];
    }

    // Le moteur RIFE est prêt : le film en cours passe sur RIFE (le filtre reposé à la position du moment ; le
    // script choisit son moteur au chargement). `any` : aussi quand rien n'était posé (fin d'une préparation).
    function switchToRife(any = false) {
        const s = deps.getSession();
        if (!s || !getPrefs().on || mine(s)) return;
        const mvOn = localOn(s) && loc.engine !== 'rife';
        const waiting = !localOn(s) && (any || pendingRife === s);
        if (!mvOn && !waiting) return;
        if (resolveSource(getPrefs().source, optionsFor(s)) !== 'local') return;
        pendingRife = null;
        if (lastIssue && lastIssue.itemId === s.itemId) lastIssue = null;
        if (mvOn) dropLocal(); // smooth_local_set remplace le filtre en place
        enterLocal(s, { manual: true, switched: true });
    }

    // La construction du moteur TensorRT (hors lecture, dans un processus à part) : suivie toutes les secondes.
    // Pendant ce temps, aucun filtre : la carte graphique travaille, MVTools sur le processeur saccadait.
    async function startPrepare() {
        const s = deps.getSession();
        if (s && localOn(s)) {
            dropLocal();
            pendingRife = s;
            await platform.smoothLocalSet(false).catch(() => {});
        } else if (s && getPrefs().on) {
            pendingRife = s;
        }
        if (s && pendingRife === s) lastIssue = { itemId: s.itemId, kind: 'wait' };
        try {
            await platform.smoothLocalPrepare();
        } catch (err) {
            deps.toast(L('Préparation impossible : {why}', { why: String(err).slice(0, 160) }));
            prepareEnded();
            return;
        }
        if (pendingRife) deps.toast('Lecture normale pendant la préparation : le mode 60 i/s se mettra en route tout seul');
        await refreshLocal(true);
        followPrepare();
    }

    // La préparation finie sans moteur (annulée, échouée) : le film reprend ce qu'il peut faire (MVTools jusqu'au
    // 1080p, sinon le message « RIFE est nécessaire »).
    function prepareEnded() {
        const s = deps.getSession();
        if (!s || pendingRife !== s) return;
        pendingRife = null;
        if (lastIssue && lastIssue.itemId === s.itemId) lastIssue = null;
        if (getPrefs().on && !localOn(s) && !mine(s)) enter(s, { manual: false }).catch(() => {});
        else deps.render();
    }

    function followPrepare() {
        clearInterval(prepTimer);
        prepTimer = setInterval(async () => {
            const st = await refreshLocal(true);
            const p = (st && st.prepare) || {};
            paintPrepare(p);
            if (p.running) return;
            clearInterval(prepTimer);
            prepTimer = null;
            if (p.done) {
                const s = deps.getSession();
                const waiting = s && getPrefs().on && (pendingRife === s || (localOn(s) && loc.engine !== 'rife'));
                if (waiting) switchToRife(true);
                else deps.toast('Moteur RIFE prêt : le mode fluide local passe sur la carte graphique');
            } else {
                if (p.error && !p.cancelled) deps.toast(L('La préparation du moteur a échoué : {why}', { why: String(p.error).slice(0, 160) }));
                prepareEnded();
            }
            if (deps.popoverOpen()) deps.render();
        }, 1000);
    }

    async function cancelPrepare() {
        await platform.smoothLocalCancel().catch(() => {});
        await refreshLocal(true);
        deps.toast('Préparation du moteur annulée');
    }

    // ── Le lecteur ──
    async function pausePlayer(on) {
        if (native()) {
            await platform.mpvSetProperty('pause', on ? 'yes' : 'no').catch(() => {});
            return;
        }
        const v = deps.getWebVideo();
        if (!v) return;
        try {
            if (on) v.pause();
            else v.play()?.catch?.(() => {});
        } catch {
            /* rien */
        }
    }

    function subMeta(s, index) {
        if (index == null) return null;
        return (s.subtitleTracksMeta || []).find((x) => Number(x.index) === Number(index)) || null;
    }

    // L'URL du texte d'un sous-titre, demandé à Jellyfin (à côté du fichier : son URL ; dans le fichier : en WebVTT).
    function subUrlOf(s, meta) {
        if (!meta || isImageSub(meta.codec) || Array.isArray(meta.cues)) return '';
        if (meta.isExternal && meta.externalUrl) return meta.externalUrl;
        const client = deps.clientOf(s.serverId);
        if (!client || typeof client.subtitleVttUrl !== 'function') return '';
        return client.subtitleVttUrl({ rawId: s.rawId, mediaSourceId: s.mediaSourceId }, meta.index);
    }

    async function loadWebCues(c) {
        const s = c.s;
        const meta = subMeta(s, c.subIndex);
        const url = subUrlOf(s, meta);
        if (!url) {
            s.webSubCues = [];
            deps.updateDom();
            return;
        }
        if (Array.isArray(meta.smoothCues)) {
            s.webSubCues = meta.smoothCues;
            deps.updateDom();
            return;
        }
        try {
            const res = await (platform.fetchImpl || fetch)(url);
            const cues = res && res.ok ? deps.parseCues(await res.text()) : [];
            meta.smoothCues = cues;
            if (cur === c && c.subIndex === meta.index) s.webSubCues = cues;
        } catch {
            if (cur === c) s.webSubCues = [];
        }
        deps.updateDom();
    }

    // Le flux fluide dans le lecteur, à la position `film` (en temps du film).
    async function playStream(c, film) {
        const s = c.s;
        const startAt = toStream(c.base, film);
        s.streamUrl = c.playlist;
        if (native()) {
            const meta = subMeta(s, c.subIndex);
            const subUrl = subUrlOf(s, meta);
            const subs = subUrl ? [shiftSubtitleUrl(subUrl, c.base)] : [];
            // Box Android : le lecteur arrêté puis relancé à neuf, comme pour un changement de qualité.
            if (platform.android && typeof platform.mpvStop === 'function') {
                await platform.mpvStop().catch(() => {});
                await sleep(700);
            }
            if (cur !== c) return;
            // mpv (ffmpeg) prend une liste qui grandit (sans ENDLIST) pour du direct et partirait près de sa fin :
            // on la lit depuis son début. Sans effet sur les listes finies (celles de Jellyfin).
            if (!platform.android) await platform.mpvSetProperty('demuxer-lavf-o', 'live_start_index=0').catch(() => {});
            await platform
                .mpvPlay(c.playlist, {
                    ...deps.playOptions(s),
                    startSec: startAt,
                    // Le flux fluide n'a qu'une piste de son : celle demandée au lecteur réseau.
                    aid: 'auto',
                    sid: subs.length ? 'auto' : 'no',
                    externalSubs: subs,
                    fps: c.outFps || 60,
                })
                .catch(() => {});
            if (c.wasPaused) await platform.mpvSetProperty('pause', 'yes').catch(() => {});
        } else {
            const v = deps.getWebVideo();
            if (!v) return;
            if (v.dataset) v.dataset.streamUrl = String(c.playlist);
            v.src = c.playlist;
            v.addEventListener(
                'loadedmetadata',
                () => {
                    try {
                        // Toujours posé, même à 0 : la vidéo de la page replacerait sinon le film à sa position
                        // d'ouverture (son propre loadedmetadata), qui ne vaut rien dans le flux fluide.
                        v.currentTime = startAt;
                        if (!c.wasPaused) v.play()?.catch?.(() => {});
                    } catch {
                        /* rien */
                    }
                },
                { once: true }
            );
            loadWebCues(c);
        }
        c.pendingPos = null;
        deps.updateDom();
    }

    // ── Le lecteur réseau ──
    async function fetchState(c) {
        if (!c.stateUrl) return null;
        try {
            const st = await deps.getKaona().smoothState(c.stateUrl);
            if (cur !== c) return null;
            c.lastState = st || null;
            c.stateFails = 0;
            paintGauge(c);
            return st;
        } catch {
            c.stateFails = (c.stateFails || 0) + 1;
            return null;
        }
    }

    function stopRemote(c) {
        if (!c || !c.sid) return;
        const sid = c.sid;
        c.sid = '';
        deps.getKaona().smoothStop(sid, c.token).catch(() => {});
    }

    function clearTimers(c) {
        if (!c) return;
        clearInterval(c.poll);
        clearTimeout(c.seekTimer);
        c.poll = null;
        c.seekTimer = null;
    }

    // Attendre l'avance voulue (préchargement), en le montrant ; faux si la séance a changé ou a échoué.
    async function waitReady(c, gen) {
        const t0 = Date.now();
        while (cur === c && c.gen === gen) {
            const need = startThreshold(getPrefs());
            showOverlay(c, c.lastState ? c.lastState.secondsAhead : 0, need);
            const st = await fetchState(c);
            if (cur !== c || c.gen !== gen) return false;
            if (st && FAILED_STATUS.test(String(st.status || ''))) {
                await fail(c, { kind: 'arret' }, true);
                return false;
            }
            showOverlay(c, st ? st.secondsAhead : 0, need);
            if (readyToStart(st, need)) return true;
            // Plus de 4 relevés manqués d'affilée, ou trop long pour l'avance voulue (moins de ×0,5) : on renonce.
            if ((c.stateFails || 0) > 4 || Date.now() - t0 > (need / 0.5 + 30) * 1000) {
                await fail(c, { kind: 'lent' }, true);
                return false;
            }
            await sleep(1000);
        }
        return false;
    }

    async function prepare(c, film) {
        const gen = ++c.gen;
        c.waiting = true;
        const ok = await waitReady(c, gen);
        if (cur !== c || c.gen !== gen) return;
        c.waiting = false;
        hideOverlay();
        if (!ok) return;
        if (c.phase === 'preparing') await switchIn(c, film);
        else await playStream(c, film);
        startGauge(c);
    }

    async function enter(s, { manual = false } = {}) {
        if (!s || mine(s) || localOn(s)) return;
        if (localPossible()) await refreshLocal(true);
        if (deps.getSession() !== s) return;
        const opts = optionsFor(s);
        const source = resolveSource(getPrefs().source, opts);
        if (source === 'local') return enterLocal(s, { manual });
        if (cur) leaveQuiet();
        if (source !== 'nas') return;
        const srv = deps.serverOf(s.serverId);
        const isNative = native();
        // Juste après l'ouverture, mpv / ExoPlayer n'ont pas encore dit leurs pistes : on attend leur liste
        // (4 s au plus), pour demander au lecteur réseau le son et le sous-titre que le lecteur a vraiment pris.
        if (isNative && !manual) {
            for (let i = 0; i < 16 && deps.getSession() === s && !(s.telemetry && (s.telemetry.tracks || []).length); i++) await sleep(250);
            if (deps.getSession() !== s || cur) return;
        }
        const tracks = smoothTracksOf(s, { native: isNative });
        // Un sous-titre en image (PGS…) ne peut pas suivre : le film part sans, on le dit.
        // Le son : sur l'iPhone et Android, une piste que le lecteur sait lire (le lecteur réseau copie le son tel quel).
        const limited = platform.os === 'ios' ? 'ios' : platform.android ? 'android' : '';
        const audioPick = pickSmoothAudio(s.audioTracksMeta, tracks.audioIndex, { limited });
        if (!audioPick.ok && limited === 'ios') {
            lastIssue = { itemId: s.itemId, kind: 'audio' };
            if (manual) deps.toast(SMOOTH_ERROR_TEXT.audio);
            return;
        }
        if (!audioPick.ok) deps.toast('Le son de ce film (TrueHD ou DTS) risque de ne pas passer ici en mode fluide');
        if (audioPick.changed) deps.toast('Mode fluide : une piste de son en Dolby Digital ou AAC, que cet appareil sait lire');
        tracks.audioIndex = audioPick.index;
        const sm = subMeta(s, tracks.subIndex);
        const imageSub = sm && isImageSub(sm.codec) ? Number(sm.index) : null;
        if (imageSub != null) {
            tracks.subIndex = null;
            deps.toast('Les sous-titres en image (PGS) ne suivent pas le mode fluide : choisissez-en d’autres dans Audio et sous-titres');
        }
        const position = Math.max(0, Number(s.timePos) || Number(s.startSec) || 0);
        const c = {
            s,
            phase: 'preparing',
            gen: 0,
            base: position,
            sid: '',
            playlist: '',
            stateUrl: '',
            outFps: 60,
            downscaled: false,
            audioIndex: tracks.audioIndex,
            subIndex: tracks.subIndex,
            imageSub,
            token: (srv && srv.token) || '',
            wasPaused: !!(s.paused && s.started),
            pendingPos: null,
            lastRaw: 0,
            lastState: null,
            tone: '',
            redSaid: false,
            tracksChanged: false,
            saved: {
                streamUrl: s.streamUrl,
                playMethod: s.playMethod,
                playSessionId: s.playSessionId || '',
                aid: s.aid,
                sid: s.sid,
                externalSubs: s.externalSubs,
                extSubUrl: s.extSubUrl || '',
                subChanged: !!s.subChanged,
                arcSource: s.arcSource || null,
            },
        };
        cur = c;
        lastIssue = null;
        if (typeof deps.stopAutoQuality === 'function') deps.stopAutoQuality();
        await pausePlayer(true);
        showOverlay(c, 0, startThreshold(getPrefs()));
        if (deps.popoverOpen()) deps.render();
        let r;
        try {
            r = await deps.getKaona().smoothStart({ itemId: s.rawId, mediaSourceId: s.mediaSourceId || '', position, audioIndex: tracks.audioIndex, jellyfinToken: c.token, serverId: jellyfinServerId() });
        } catch (err) {
            if (cur === c) await fail(c, err, manual);
            return;
        }
        if (cur !== c) {
            if (r && r.sid) deps.getKaona().smoothStop(r.sid, c.token).catch(() => {});
            return;
        }
        if (!r || !r.sid || !r.playlist) {
            await fail(c, { kind: 'autre' }, manual);
            return;
        }
        adopt(c, r, position);
        // Un saut demandé pendant la demande : le lecteur réseau repart de là.
        if (c.pendingPos != null && Math.abs(c.pendingPos - c.base) > 1) {
            await serverSeek(c, c.pendingPos);
            return;
        }
        await prepare(c, position);
    }

    // La réponse de kaona-api (départ, saut) : { sid, playlist, state, startPosition, generation, downscaled,
    // sourceFps, outFps, audioIndex, … }.
    function adopt(c, r, position) {
        if (r.sid) c.sid = String(r.sid);
        if (r.playlist) c.playlist = String(r.playlist);
        if (r.state) c.stateUrl = String(r.state);
        if (r.downscaled != null) c.downscaled = !!r.downscaled;
        if (Number(r.outFps) > 0) c.outFps = Number(r.outFps);
        if (Number(r.sourceFps) > 0) c.sourceFps = Number(r.sourceFps);
        if (r.generation != null) c.generation = r.generation;
        if (r.audioIndex != null && Number.isFinite(Number(r.audioIndex))) c.audioIndex = Number(r.audioIndex);
        c.base = smoothBase(r, position);
        c.lastState = null;
    }
    const jellyfinServerId = () => {
        const jf = (deps.linkedProfile && deps.linkedProfile()) || null;
        return (jf && jf.serverId) || '';
    };

    // Le flux fluide prend la place du flux normal.
    async function switchIn(c, film) {
        const s = c.s;
        c.phase = 'on';
        s.aid = native() ? 'auto' : c.audioIndex == null ? 'auto' : String(c.audioIndex);
        s.sid = c.subIndex == null ? 'no' : 'auto';
        s.externalSubs = [];
        s.extSubUrl = '';
        s.arcSource = null;
        // La conversion de Jellyfin quittée s'arrête tout de suite sur le serveur.
        const client = deps.clientOf(s.serverId);
        if (c.saved.playSessionId && client && typeof client.stopEncoding === 'function') client.stopEncoding(c.saved.playSessionId).catch(() => {});
        // Réduit en 1080p : le recadrage des barres noires (en pixels du fichier) ne vaut plus.
        if (c.downscaled && native()) {
            s.cropApplied = '';
            platform.mpvSetProperty('video-crop', '').catch(() => {});
        }
        await playStream(c, film);
        deps.toast(reduced(L('Mode fluide : {n} i/s depuis le serveur', { n: fmtFps(c.outFps) }), c.downscaled));
        deps.render();
    }

    function restoreFields(c) {
        const s = c.s;
        const sv = c.saved;
        s.streamUrl = sv.streamUrl;
        s.playMethod = sv.playMethod;
        s.playSessionId = sv.playSessionId;
        s.externalSubs = sv.externalSubs;
        if (!c.tracksChanged && sv.arcSource) {
            Object.assign(s, { aid: sv.aid, sid: sv.sid, extSubUrl: sv.extSubUrl, subChanged: sv.subChanged, arcSource: sv.arcSource });
            return;
        }
        if (native() || c.tracksChanged) {
            // Le sous-titre en image laissé de côté au départ revient avec la lecture normale.
            const subIndex = !c.tracksChanged && c.imageSub != null ? c.imageSub : c.subIndex;
            const f = fileTracksFor(s, { audioIndex: c.audioIndex, subIndex }, { native: native() });
            Object.assign(s, { aid: f.aid, sid: f.sid, extSubUrl: f.extSubUrl, subChanged: sv.subChanged || c.tracksChanged, arcSource: null });
            return;
        }
        Object.assign(s, { aid: sv.aid, sid: sv.sid, extSubUrl: sv.extSubUrl, subChanged: sv.subChanged, arcSource: null });
    }

    // Fin de la séance sans rien relancer (l'appelant recharge déjà, ferme, ou un autre film commence).
    function detach() {
        const c = cur;
        if (!c) return null;
        cur = null;
        clearTimers(c);
        hideOverlay();
        stopRemote(c);
        if (c.phase === 'on') restoreFields(c);
        return c;
    }
    function leaveQuiet() {
        detach();
    }

    // Retour à la lecture normale, à la position du film.
    async function leave(c, text = '') {
        if (cur !== c) return;
        const s = c.s;
        const wasOn = c.phase === 'on';
        if (c.pendingPos != null) s.timePos = c.pendingPos;
        detach();
        if (wasOn) {
            await deps.reloadNormal();
            if (!native()) await deps.syncWebSubtitles();
        } else if (!c.wasPaused) {
            await pausePlayer(false);
        }
        if (text) deps.toast(text);
        deps.render();
    }

    async function fail(c, err, manual) {
        if (cur !== c) return;
        const kind = smoothErrorKind(err);
        if (kind === 'absent') serviceMissing = true;
        lastIssue = { itemId: c.s.itemId, kind };
        // 404 : sans bruit. Kaolu Account injoignable : dit seulement si on vient de le demander.
        const quiet = kind === 'absent' || (kind === 'injoignable' && !manual);
        await leave(c, quiet ? '' : SMOOTH_ERROR_TEXT[kind] || SMOOTH_ERROR_TEXT.autre);
    }

    // Le lecteur réseau repart d'une autre position (saut dans le film), puis le lecteur recharge le flux.
    async function serverSeek(c, film) {
        if (cur !== c) return;
        c.seekTimer = null;
        c.pendingPos = film;
        if (!c.sid) return; // la demande de départ n'a pas encore répondu : elle verra pendingPos
        const gen = ++c.gen;
        c.lastState = null;
        showOverlay(c, 0, startThreshold(getPrefs()));
        let r = null;
        try {
            r = await deps.getKaona().smoothSeek(c.sid, film, c.token);
        } catch (err) {
            if (cur !== c || c.gen !== gen) return;
            // La séance est tombée (longue pause, film lancé ailleurs) : recréée à cette position, sans message.
            if (Number(err && err.status) === 404) {
                c.pendingPos = film;
                await restartWithAudio(c, c.audioIndex, { quiet: true });
                return;
            }
            await leave(c, 'Saut impossible en mode fluide : lecture normale.');
            return;
        }
        if (cur !== c || c.gen !== gen) return;
        adopt(c, r || {}, film);
        c.gen = gen - 1; // prepare() reprend ce numéro
        await prepare(c, film);
    }

    // Une autre piste de son : le lecteur réseau refait le flux avec elle (pas de route pour changer en route).
    // Aussi après une pause de plus de 30 s : la séance est tombée sur le lecteur réseau, elle est recréée sans message.
    async function restartWithAudio(c, audioIndex, { quiet = false } = {}) {
        if (cur !== c) return;
        const s = c.s;
        const film = c.pendingPos != null ? c.pendingPos : s.timePos || 0;
        if (!quiet) c.tracksChanged = true;
        c.audioIndex = audioIndex;
        c.wasPaused = false;
        c.pendingPos = film;
        const gen = ++c.gen;
        clearInterval(c.poll);
        stopRemote(c);
        await pausePlayer(true);
        showOverlay(c, 0, startThreshold(getPrefs()));
        let r;
        try {
            r = await deps.getKaona().smoothStart({ itemId: s.rawId, mediaSourceId: s.mediaSourceId || '', position: film, audioIndex, jellyfinToken: c.token, serverId: jellyfinServerId() });
        } catch (err) {
            if (cur === c && c.gen === gen) await fail(c, err, true);
            return;
        }
        if (cur !== c || c.gen !== gen || !r || !r.sid || !r.playlist) {
            if (r && r.sid && cur !== c) deps.getKaona().smoothStop(r.sid, c.token).catch(() => {});
            if (cur === c && c.gen === gen) await fail(c, { kind: 'autre' }, true);
            return;
        }
        adopt(c, r, film);
        c.gen = gen - 1;
        await prepare(c, film);
    }

    async function chooseSub(c, index) {
        const s = c.s;
        c.subIndex = index;
        c.tracksChanged = true;
        if (!native()) {
            await loadWebCues(c);
            return;
        }
        const url = subUrlOf(s, subMeta(s, index));
        if (!url) await platform.mpvSetProperty('sid', 'no').catch(() => {});
        else await platform.mpvCommand(['sub-add', shiftSubtitleUrl(url, c.base), 'select']).catch(() => {});
    }

    // ── La jauge ──
    function startGauge(c) {
        clearInterval(c.poll);
        c.poll = setInterval(() => {
            if (cur !== c) return clearInterval(c.poll);
            if (c.waiting) return;
            // En pause : le lecteur réseau lâche la séance après 30 s. Rien n'est relevé ; à la reprise après une longue
            // pause, la séance est recréée à la position du film, sans message.
            if (c.s.paused) {
                if (!c.pausedSince) c.pausedSince = Date.now();
                return;
            }
            if (c.pausedSince) {
                const long = Date.now() - c.pausedSince > 25000;
                c.pausedSince = 0;
                if (long) {
                    c.stateFails = 0;
                    restartWithAudio(c, c.audioIndex, { quiet: true });
                    return;
                }
            }
            fetchState(c).then((st) => {
                if (cur !== c) return;
                // Le lecteur réseau ne répond plus pour cette séance (arrêtée, oubliée après une longue pause) : avec mpv
                // ou ExoPlayer, aucune erreur ne remonterait du lecteur ; on revient à la lecture normale.
                if (!st) {
                    if ((c.stateFails || 0) >= 4) fail(c, { kind: 'arret' }, true);
                    return;
                }
                if (FAILED_STATUS.test(String(st.status || ''))) fail(c, { kind: 'arret' }, true);
            });
        }, 2000);
    }

    function paintGauge(c) {
        const g = gaugeOf(c.lastState && c.lastState.speed, { paused: !!(c.lastState && c.lastState.paused) });
        const el = typeof document !== 'undefined' && document.getElementById ? document.getElementById('smooth-gauge') : null;
        if (el) {
            el.className = `smooth-gauge is-${g.tone}`;
            el.textContent = L(g.label);
            el.title = L(g.hint);
        }
        if (c.phase === 'on' && g.tone !== c.tone) {
            const was = c.tone;
            c.tone = g.tone;
            if (g.tone === 'red' && !c.redSaid) {
                c.redSaid = true;
                deps.toast('Mode fluide trop lent : le menu Vidéo propose de revenir à la lecture normale');
            }
            // Le conseil sous la jauge change : le menu ouvert se redessine.
            if (was && deps.popoverOpen()) deps.render();
        }
    }

    // ── L'écran de préparation (verre léger, au centre) ──
    function showOverlay(c, ahead, need) {
        if (typeof document === 'undefined' || !document.body) return;
        if (!overlay) {
            const text = h('div', { class: 'smooth-prep__text' });
            const fill = h('div', { class: 'smooth-prep__fill' });
            const cancel = h(
                'button',
                {
                    class: 'smooth-prep__cancel',
                    type: 'button',
                    onClick: () => {
                        if (cur) leave(cur, 'Mode fluide annulé : lecture normale');
                    },
                },
                'Annuler'
            );
            const box = h('div', { class: 'smooth-prep', role: 'status', 'aria-live': 'polite' }, text, h('div', { class: 'smooth-prep__bar' }, fill), cancel);
            overlay = { box, text, fill };
            document.body.append(box);
        }
        overlay.text.textContent = prepText(ahead, need);
        const pct = need > 0 ? Math.min(100, Math.max(0, ((Number(ahead) || 0) / need) * 100)) : 0;
        overlay.fill.style.width = `${pct.toFixed(1)}%`;
    }
    function hideOverlay() {
        if (overlay && overlay.box && typeof overlay.box.remove === 'function') overlay.box.remove();
        overlay = null;
    }

    // ── Le menu « Vidéo » du lecteur et la fenêtre du bouton « 60 » : l'interrupteur, la source, le préchargement, la jauge ──
    function statusText(s, enabled, opts) {
        if (!enabled) return ((opts || []).find((o) => o.id === 'local') || {}).note || 'bientôt';
        if (localOn(s)) return `${loc.engine === 'rife' ? 'RIFE' : 'MVTools'}${loc.downscaled ? ' · 1080p' : ''}`;
        if (mine(s) && cur.phase === 'preparing') return 'préparation…';
        if (streamOn(s)) return `${perSecond(`${cur.sourceFps ? `${Math.round(cur.sourceFps)} → ` : ''}${fmtFps(cur.outFps)}`)}${cur.downscaled ? ' · 1080p' : ''}`;
        if (lastIssue && lastIssue.itemId === s.itemId && getPrefs().on) return SMOOTH_ISSUE_SHORT[lastIssue.kind] || 'indisponible';
        return getPrefs().on ? 'activé' : 'désactivé';
    }

    function segmented(items, onPick) {
        return h(
            'div',
            { class: 'smooth-seg', role: 'group' },
            ...items.map((it) =>
                h(
                    'button',
                    {
                        class: 'smooth-seg__btn' + (it.selected ? ' is-selected' : ''),
                        type: 'button',
                        disabled: it.disabled || null,
                        'aria-pressed': String(!!it.selected),
                        'data-tv-key': it.key || null,
                        title: it.title || null,
                        onClick: it.disabled ? null : () => onPick(it.id),
                    },
                    it.label,
                    it.note ? h('span', { class: 'smooth-seg__note' }, it.note) : null
                )
            )
        );
    }

    // La forme du menu : ce qui change ses lignes (pas un chiffre). Même forme : le menu ouvert reste tel quel,
    // seuls les textes et la barre bougent (paint) ; autre forme : son contenu est refait, le défilement gardé.
    function shapeKey(s) {
        if (!s) return '';
        const st = localStatus || {};
        const pr = st.prepare || {};
        const nasTone = mine(s) && cur.phase === 'on' ? cur.tone || '' : '';
        return JSON.stringify([
            optionsFor(s),
            getPrefs(),
            localOn(s) ? loc.engine : '',
            mine(s) ? cur.phase : '',
            nasTone,
            localStateOf(st),
            !!pr.running,
            pr.error && !pr.cancelled ? 'erreur' : '',
            lastIssue && lastIssue.itemId === s.itemId ? lastIssue.kind : '',
            pendingRife === s,
            (liveInfo(s) || {}).kind || '',
            // La note de l'avance (sa limite), qui peut arriver après le premier dessin.
            (localLead(s) || {}).maxSeconds || 0,
        ]);
    }

    function section({ inPopover = false } = {}) {
        const s = deps.getSession();
        if (!s) return null;
        const opts = optionsFor(s);
        if (!opts.length) return null;
        const p = getPrefs();
        const enabled = opts.some((o) => !o.disabled);
        const on = enabled && p.on;
        const gauge = localOn(s) ? localGauge(loc) : mine(s) ? gaugeOf(cur.lastState && cur.lastState.speed, { paused: !!(cur.lastState && cur.lastState.paused) }) : null;
        const nodes = inPopover ? [] : [h('div', { class: 'osd-popover__title' }, 'Mode fluide')];
        nodes.push(
            h(
                'button',
                {
                    class: 'osd-popover__item smooth-toggle' + (on ? ' is-selected' : ''),
                    type: 'button',
                    id: 'osd-smooth-toggle',
                    'data-tv-key': 'smooth:toggle',
                    disabled: enabled ? null : true,
                    'aria-pressed': String(on),
                    title: 'Les images manquantes sont inventées : 60 images par seconde, sans saccades',
                    onClick: enabled ? () => toggle() : null,
                },
                h('span', null, 'Mode Smooth (60 i/s)'),
                h(
                    'span',
                    { class: 'osd-popover__val smooth-toggle__val' },
                    h('span', { id: 'smooth-status' }, statusText(s, enabled, opts)),
                    // Dans la fenêtre « 60 », le verdict du témoin remplace la jauge (un seul avis sur la fluidité).
                    gauge && !inPopover ? h('span', { id: 'smooth-gauge', class: `smooth-gauge is-${gauge.tone}`, title: gauge.hint }, gauge.label) : null,
                    h('span', { class: 'smooth-switch' + (on ? ' is-on' : ''), 'aria-hidden': 'true' }, h('span', { class: 'smooth-switch__knob' }))
                )
            )
        );
        if (inPopover) nodes.push(...liveNodes(s));
        if (!enabled) return nodes;
        const chosen = opts.some((o) => o.id === p.source && !o.disabled) ? p.source : opts.some((o) => o.id === 'auto') ? 'auto' : (opts.find((o) => !o.disabled) || {}).id;
        nodes.push(
            h('div', { class: 'smooth-line' }, h('span', { class: 'smooth-line__label' }, 'Source'), segmented(
                opts.map((o) => ({ ...o, selected: o.id === chosen, key: `smooth:src:${o.id}`, title: o.note })),
                (id) => {
                    setPrefs({ source: id });
                    deps.render();
                    // Déjà en marche : on passe à la source choisie (l'état lu au moment du clic).
                    const now = deps.getSession();
                    if (getPrefs().on && now && (loc || cur)) {
                        const want = resolveSource(id, optionsFor(now));
                        if ((want === 'local') !== !!localOn(now)) {
                            const go = async () => {
                                if (localOn(now)) await leaveLocal();
                                else if (mine(now)) await leave(cur);
                                enter(now, { manual: true });
                            };
                            go();
                        }
                    }
                }
            ))
        );
        const effective = resolveSource(chosen, opts);
        if (effective === 'local' || (chosen === 'local' && effective !== 'nas')) {
            nodes.push(...localPart(s, { inPopover }));
            return nodes;
        }
        nodes.push(
            h(
                'button',
                {
                    class: 'osd-popover__item' + (p.preload ? ' is-selected' : ''),
                    type: 'button',
                    'data-tv-key': 'smooth:preload',
                    'aria-pressed': String(p.preload),
                    title: 'Attendre que le serveur ait de l’avance avant de lancer l’image : moins de risques d’arrêt',
                    onClick: () => {
                        setPrefs({ preload: !getPrefs().preload });
                        deps.render();
                    },
                },
                h('span', null, 'Préchargement'),
                h('span', { class: 'osd-popover__val' }, p.preload ? L('{n} s d’avance', { n: preloadSeconds(p.level) }) : 'désactivé')
            )
        );
        if (p.preload) {
            nodes.push(
                h('div', { class: 'smooth-line' }, h('span', { class: 'smooth-line__label' }, 'Avance'), segmented(
                    PRELOAD_LEVELS.map(([id, label]) => ({ id, label, note: `${preloadSeconds(id)} s`, selected: id === p.level, key: `smooth:level:${id}` })),
                    (id) => {
                        setPrefs({ level: id });
                        deps.render();
                    }
                ))
            );
        }
        // Le conseil du serveur : seulement quand c'est son flux qui joue. Le local peut tourner encore un instant ici
        // (la source vient de changer, ou l'état de l'ordinateur n'est pas lu) : sa jauge n'est pas celle du serveur.
        const serverTone = gauge && streamOn(s) ? gauge.tone : '';
        if (serverTone === 'orange') {
            nodes.push(h('div', { class: 'smooth-hint is-orange' }, p.preload ? 'Le serveur suit tout juste : un préchargement plus long aidera' : 'Le serveur suit tout juste : préchargement conseillé'));
        }
        if (serverTone === 'red') {
            const c = cur;
            nodes.push(
                h(
                    'div',
                    { class: 'smooth-hint is-red' },
                    h('span', null, 'Trop lent : revenir à la lecture normale ?'),
                    h('button', { class: 'smooth-hint__btn', type: 'button', 'data-tv-key': 'smooth:normal', onClick: () => leave(c, 'Lecture normale') }, 'Revenir à la lecture normale')
                )
            );
        }
        return nodes;
    }

    // Le menu en local : ni préchargement ni avance (le filtre suit la lecture), le moteur à préparer, la jauge.
    // Les nœuds qui bougent ont un id (paint) : la ligne et la barre de préparation, le conseil sous la jauge.
    function localPart(s, { inPopover = false } = {}) {
        const lead = localLead(s);
        const out = [
            h(
                'div',
                { class: 'smooth-note' },
                lead && lead.maxSeconds > 0
                    ? L('En pause, les images continuent de se calculer : jusqu’à {s} s d’avance, {go} Go de mémoire au plus', { s: Math.round(lead.maxSeconds), go: oneDecimal(lead.maxBytes / 2 ** 30) })
                    : 'En local : temps réel, pas de préchargement'
            ),
        ];
        const st = localStatus || {};
        const state = localStateOf(st);
        const p = st.prepare || {};
        if (state === 'prepare' || p.running) {
            const v = prepareView(p);
            out.push(
                h(
                    'button',
                    {
                        class: 'osd-popover__item smooth-prepare',
                        type: 'button',
                        id: 'smooth-prepare',
                        'data-tv-key': 'smooth:prepare',
                        disabled: p.running ? true : null,
                        title: 'Construit une fois le moteur TensorRT de RIFE pour cette carte graphique (lecture normale pendant ce temps)',
                        onClick: p.running ? null : () => startPrepare(),
                    },
                    h('span', { id: 'smooth-prepare-line' }, v.text)
                )
            );
            if (p.running) {
                if (!prepTimer) followPrepare();
                out.push(
                    h(
                        'div',
                        { class: 'smooth-prep__bar smooth-prepare-bar' + (v.indeterminate ? ' is-indeterminate' : ''), id: 'smooth-prepare-bar' },
                        h('div', { class: 'smooth-prep__fill', id: 'smooth-prepare-fill', style: v.indeterminate ? null : { width: `${v.pct || 0}%` } })
                    ),
                    h('div', { class: 'smooth-note' }, 'Lecture normale pendant la préparation : le mode 60 i/s se mettra en route tout seul'),
                    h('button', { class: 'smooth-hint__btn smooth-prepare-cancel', type: 'button', 'data-tv-key': 'smooth:prepare-cancel', onClick: () => cancelPrepare() }, 'Annuler la préparation')
                );
            }
        }
        if (state === 'light') out.push(h('div', { class: 'smooth-note' }, 'Sans carte Nvidia : MVTools, sur le processeur (jusqu’au 1080p)'));
        const issue = lastIssue && lastIssue.itemId === s.itemId ? lastIssue.kind : '';
        if (!p.running && (issue === 'need-rife' || issue === 'no-4k')) {
            out.push(h('div', { class: 'smooth-hint is-orange' }, SMOOTH_ERROR_TEXT[`local-${issue}`]));
        }
        const raw = localHintKind(s);
        const kind = inPopover && raw === 'orange' ? '' : raw;
        out.push(h('div', { class: 'smooth-hint-slot', id: 'smooth-local-hint', 'data-kind': kind, 'data-pop': inPopover ? '1' : null }, ...localHintNodes(kind)));
        return out;
    }

    // La fenêtre du bouton « 60 » de la barre du lecteur : la même section, avec ce que fait le mode et « Bêta ».
    function popoverHead() {
        return [
            h('div', { class: 'smooth-pop__head' }, h('span', { class: 'smooth-pop__title' }, 'Mode Smooth 60 i/s'), h('span', { class: 'smooth-beta' }, 'Beta')),
            h(
                'p',
                { class: 'smooth-pop__desc' },
                'Invente les images qui manquent : 60 images par seconde au lieu de 24, des mouvements sans saccades.'
            ),
        ];
    }

    function fillPopover(box, s) {
        const part = section({ inPopover: true });
        box.textContent = '';
        box.append(...popoverHead(), ...(part || [h('div', { class: 'smooth-note' }, 'Pas disponible pour ce film sur cet appareil')]));
        box.setAttribute('data-shape', shapeKey(s));
    }

    function popover() {
        const s = deps.getSession();
        if (!s) return null;
        const box = h('div', { class: 'osd-popover osd-popover--smooth', id: 'osd-smooth-popover', role: 'dialog', 'aria-label': 'Mode Smooth 60 i/s' });
        fillPopover(box, s);
        ensureLive();
        return box;
    }

    // La fenêtre déjà ouverte, gardée par app.js (renderTheater) : jamais refaite pour un chiffre. Rend false si
    // elle ne peut pas servir (pas de film) : app.js en dessine alors une neuve.
    function syncPopover(box) {
        const s = deps.getSession();
        if (!s || !box) return false;
        if (box.getAttribute('data-shape') !== shapeKey(s)) {
            const top = box.scrollTop || 0;
            fillPopover(box, s);
            box.scrollTop = top;
        }
        ensureLive();
        paint();
        return true;
    }

    // Le bouton « 60 » : sur l'ordinateur (PC, Mac), quand le mode existe pour ce film ; allumé quand il tourne (ou
    // attend le moteur RIFE, interrupteur allumé).
    function barState() {
        const s = deps.getSession();
        if (!s) return { visible: false, on: false };
        const opts = optionsFor(s);
        const visible = opts.length > 0 && desktopMpv();
        const on = visible && (localOn(s) || mine(s) || (getPrefs().on && pendingRife === s));
        if (on) ensureLive();
        return { visible, on };
    }

    function toggle() {
        const s = deps.getSession();
        const next = !getPrefs().on;
        setPrefs({ on: next });
        if (!next) {
            pendingRife = null;
            if (loc) leaveLocal('Mode fluide désactivé');
            else if (cur) leave(cur, 'Mode fluide désactivé');
            else deps.render();
            return;
        }
        deps.render();
        if (s) enter(s, { manual: true });
    }

    // ── Audio et sous-titres pendant le mode fluide : les pistes du film d'origine ──
    function trackRow(selected, label, value, onClick, disabled = false) {
        return h(
            'button',
            {
                class: 'osd-popover__item osd-popover__item--track' + (selected ? ' is-selected' : ''),
                type: 'button',
                disabled: disabled || null,
                onClick: disabled ? null : onClick,
            },
            h('span', null, label),
            value ? h('span', { class: 'osd-popover__val' }, value) : null
        );
    }

    function audioPopover() {
        const s = deps.getSession();
        if (!streamOn(s)) return null;
        const c = cur;
        const list = s.audioTracksMeta || [];
        const selIndex = c.audioIndex != null ? c.audioIndex : (list.find((a) => a.isDefault) || list[0] || {}).index;
        return h(
            'div',
            { class: 'osd-popover' },
            h('div', { class: 'osd-popover__title' }, 'Pistes Audio'),
            h('div', { class: 'smooth-note' }, 'Mode fluide : le serveur refait le flux avec la piste choisie'),
            ...list.map((a) =>
                trackRow(Number(a.index) === Number(selIndex), trackName({ lang: a.lang, title: a.title }), a.badge || '', () => {
                    if (Number(a.index) !== Number(selIndex)) restartWithAudio(c, Number(a.index));
                    deps.closePopover();
                })
            )
        );
    }

    function subsPopover() {
        const s = deps.getSession();
        if (!streamOn(s)) return null;
        const c = cur;
        const list = (s.subtitleTracksMeta || []).filter((x) => x.index != null && !Array.isArray(x.cues));
        return h(
            'div',
            { class: 'osd-popover' },
            h('div', { class: 'osd-popover__title' }, 'Sous-titres'),
            trackRow(c.subIndex == null, 'Désactivés', '', async () => {
                await chooseSub(c, null);
                deps.closePopover();
            }),
            ...list.map((x) => {
                const image = isImageSub(x.codec);
                return trackRow(
                    Number(x.index) === Number(c.subIndex),
                    trackName({ lang: x.lang, title: x.title, forced: !!x.isForced }),
                    image ? 'en image : pas en mode fluide' : x.isExternal ? L('{codec} · externe', { codec: x.codec || 'SRT' }) : x.codec || '',
                    async () => {
                        await chooseSub(c, Number(x.index));
                        deps.toast(L('Sous-titres : {name}', { name: trackName({ lang: x.lang, title: x.title, forced: !!x.isForced }) }));
                        deps.closePopover();
                    },
                    image
                );
            })
        );
    }

    // ── Les crochets du lecteur (app.js) ──
    return {
        prefs: () => ({ ...getPrefs() }),
        isOn: (s) => mine(s),
        streamOn,
        downscaled: (s) => (streamOn(s) && cur.downscaled) || (localOn(s) && loc.downscaled),
        // Le local en marche sur ce film : mpv_play le garde au rechargement (mpvOutputOptions, smoothLocal).
        keepLocal: (s) => localOn(s),
        localOn,
        // La position du lecteur (dans le flux) ramenée au temps du film.
        mapTime(s, raw) {
            if (!streamOn(s)) return raw;
            cur.lastRaw = Math.max(0, Number(raw) || 0);
            return cur.pendingPos != null ? cur.pendingPos : toFilm(cur.base, raw);
        },
        // Le flux fluide grandit en route : la durée reste celle du film.
        keepsDuration: (s) => streamOn(s),
        // La fin du flux n'est la fin du film qu'aux dix dernières secondes (sinon : le lecteur réseau a du retard). Appelé
        // quand le lecteur dit « fini » : une fausse fin qui dure (8 s) veut dire un flux mort, retour au normal.
        endIsReal(s) {
            if (!streamOn(s)) return true;
            if (s.duration > 0 && (s.timePos || 0) >= s.duration - 10) return true;
            const c = cur;
            if (!c.waiting) {
                const now = Date.now();
                if (!c.eofSince || now - c.eofSeen > 2000) c.eofSince = now;
                c.eofSeen = now;
                if (now - c.eofSince > 8000) fail(c, { kind: 'flux' }, true);
            }
            return false;
        },
        // L'adresse à garder dans l'historique : jamais l'URL signée du flux fluide.
        historyUrl: (s) => (mine(s) ? cur.saved.streamUrl : s && s.streamUrl) || '',
        // Un saut : vrai si le mode fluide s'en charge (le lecteur normal ne doit rien faire de plus).
        seek(s, target) {
            if (!mine(s)) return false;
            const c = cur;
            const film = Math.max(0, Number(target) || 0);
            if (c.phase === 'preparing') {
                c.pendingPos = film;
                clearTimeout(c.seekTimer);
                if (c.sid) c.seekTimer = setTimeout(() => serverSeek(c, c.pendingPos), 450);
                return false; // le lecteur normal (en pause) suit aussi, pour un retour sans surprise
            }
            s.timePos = film;
            // Toujours par le lecteur réseau (les vieux segments sont effacés). Plusieurs appuis d'affilée (saut accéléré, curseur) : une seule demande au lecteur réseau, à la fin.
            c.pendingPos = film;
            if (!c.seekTimer) pausePlayer(true);
            clearTimeout(c.seekTimer);
            c.seekTimer = setTimeout(() => serverSeek(c, c.pendingPos), 450);
            return true;
        },
        // Un autre flux va être chargé (qualité, piste, barre de son) : la séance s'arrête, le flux normal revient.
        beforeReload(s) {
            if (mine(s)) detach();
        },
        // Un autre film commence : la séance précédente s'arrête (le local : mpv_play l'enlève, smoothLocal absent).
        sessionStarting() {
            detach();
            dropLocal();
        },
        // Le film est lancé : le mode fluide se remet de lui-même si l'appareil l'a retenu.
        sessionStarted(s) {
            if (!s || s.duoHold || !getPrefs().on) return;
            enter(s, { manual: false }).catch(() => {});
        },
        // Le lecteur se ferme : arrêt sur le lecteur réseau, et l'adresse d'origine pour l'historique.
        closed(s) {
            if (mine(s)) detach();
            if (localOn(s)) leaveLocal();
        },
        // Le flux fluide refusé par le lecteur : retour à la lecture normale.
        onPlayerError(s) {
            if (!streamOn(s)) return false;
            fail(cur, { kind: 'flux' }, true);
            return true;
        },
        section,
        // Le bouton « 60 » de la barre du lecteur et sa fenêtre (gardée ouverte telle quelle : syncPopover).
        barState,
        popover,
        syncPopover,
        // Le témoin en direct, pour le panneau « Signal et diagnostic » (app.js).
        diagRows,
        liveInfo,
        // La cadence obtenue et l'avance calculée, pour les infos du film et l'écran de pause (app.js).
        rateNow,
        leadLine(s) {
            const lead = localLead(s);
            return lead && lead.state !== 'none' ? leadText(lead) : '';
        },
        audioPopover,
        subsPopover,
    };
}
