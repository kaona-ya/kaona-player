// La cadence d'une vidéo, pour la pastille « FPS » et les infos de lecture (3 déc. 2026 : le simulateur de
// l'iPhone affichait « 23,976 FPS » pour une vidéo à 30 i/s). Plus jamais de 23,976 inventé : la cadence du
// fichier (mpv), sinon celle que Jellyfin donne, sinon celle mesurée sur les images montrées par le navigateur
// (requestVideoFrameCallback, ramenée à une cadence connue), sinon rien (pas de pastille).

import { dateLocale } from './i18n.js';

/** Les cadences connues des vidéos (i/s). */
export const STANDARD_RATES = [23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60, 100, 119.88, 120];

const positive = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 && n <= 1000 ? n : 0;
};

/** Une cadence mesurée, ramenée à la cadence connue la plus proche (à 1 % près) ; 0 si aucune n'est assez proche. */
export function snapRate(measured) {
    const m = positive(measured);
    if (!m) return 0;
    let best = 0;
    for (const r of STANDARD_RATES) if (Math.abs(m - r) / r <= 0.01 && (!best || Math.abs(m - r) < Math.abs(m - best))) best = r;
    return best;
}

/**
 * La cadence à montrer : celle du fichier lue par le lecteur (mpv), puis celle de la session (Jellyfin, le fichier
 * de l'appareil), puis une mesure ramenée à une cadence connue. 0 quand on ne sait pas.
 */
export function videoRate({ telemetryFps = 0, sessionFps = 0, measuredFps = 0 } = {}) {
    return positive(telemetryFps) || positive(sessionFps) || snapRate(measuredFps);
}

/** « 30 », « 29,97 », « 23,976 » (deux cadences voisines ne sont jamais arrondies l'une sur l'autre), virgule ou point selon la langue. */
export function rateLabel(v) {
    const n = Number(v) || 0;
    return Math.abs(n - Math.round(n)) < 0.004 ? String(Math.round(n)) : n.toLocaleString(dateLocale(), { maximumFractionDigits: 3 });
}

/** « 23,976 → 59,94 FPS » : la cadence du film puis celle montrée ; celle du film seule tant que l'autre n'est pas mesurée. */
export function rateChange(source, shown) {
    const from = positive(source);
    const to = positive(shown);
    if (!from) return to ? `${rateLabel(to)} FPS` : '';
    return to && rateLabel(to) !== rateLabel(from) ? `${rateLabel(from)} → ${rateLabel(to)} FPS` : `${rateLabel(from)} FPS`;
}

/** « 30 FPS », ou '' sans cadence connue (la pastille ne se montre pas). */
export function fpsBadgeText(args) {
    const fps = videoRate(args);
    return fps > 0 ? `${rateLabel(fps)} FPS` : '';
}

/**
 * « 120 Hz », ou '' quand la fréquence de l'écran n'est pas connue (6 déc. : la pastille écrivait « 60 Hz » sur
 * l'iPhone, où ni mpv ni la box ne la donnent ; un iPhone ProMotion est à 120 Hz). Même règle que la pastille FPS.
 */
export function hzBadgeText(hz) {
    const n = positive(hz);
    return n ? `${rateLabel(n)} Hz` : '';
}

/**
 * La cadence des images d'une durée de média à l'autre : la médiane des écarts entre images (une image sautée ou
 * répétée ne la déplace pas), ramenée à une cadence connue. `times` : les mediaTime successifs (s). 0 si trop peu.
 */
export function rateFromFrameTimes(times, { minFrames = 24 } = {}) {
    const gaps = [];
    for (let i = 1; i < (times || []).length; i++) {
        const d = Number(times[i]) - Number(times[i - 1]);
        // Entre 1/121 s et 1/10 s : un saut dans le film ou une pause ne compte pas.
        if (d > 1 / 121 && d < 0.1) gaps.push(d);
    }
    if (gaps.length < minFrames) return 0;
    gaps.sort((a, b) => a - b);
    const mid = gaps.length >> 1;
    const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
    return snapRate(1 / median);
}

/**
 * Mesure la cadence d'un <video> par requestVideoFrameCallback (WebKit, Chromium), une fois : `onRate(fps)` reçoit
 * une cadence connue, puis la mesure s'arrête. Rend une fonction qui l'arrête. Rien sans requestVideoFrameCallback.
 */
export function watchFrameRate(video, onRate, { frames = 48 } = {}) {
    if (!video || typeof video.requestVideoFrameCallback !== 'function' || typeof onRate !== 'function') return () => {};
    const times = [];
    let handle = 0;
    let stopped = false;
    const tick = (_now, meta) => {
        if (stopped) return;
        const t = meta && Number(meta.mediaTime);
        if (Number.isFinite(t) && (!times.length || t !== times[times.length - 1])) times.push(t);
        if (times.length > frames) {
            const fps = rateFromFrameTimes(times);
            if (fps > 0) { stopped = true; onRate(fps); return; }
            times.splice(0, times.length - frames);
        }
        handle = video.requestVideoFrameCallback(tick);
    };
    handle = video.requestVideoFrameCallback(tick);
    return () => {
        stopped = true;
        try { if (typeof video.cancelVideoFrameCallback === 'function') video.cancelVideoFrameCallback(handle); } catch { /* gone */ }
    };
}
