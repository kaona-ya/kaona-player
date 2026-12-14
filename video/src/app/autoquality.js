// La qualité « Automatique » du lecteur (un CHOIX du menu Qualité, jamais le réglage par défaut ; Lucas, 13 nov.).
// Ici : ce qui se décide sans la page ni le serveur. Le lecteur donne toutes les deux secondes ce qu'il
// observe (avance du tampon, arrêts de l'image, une mesure de débit quand il en a fait une) ; autoQualityStep
// dit s'il faut changer de palier. Tests : scripts/check-lecteur.mjs (suites de mesures et d'arrêts).
//
// L'échelle d'un film : les qualités converties par le serveur dont le débit est nettement sous celui du
// fichier, puis « Original » tout en haut (le fichier tel quel, son débit moyen = poids ÷ durée). Convertir un
// film vers un débit égal ou supérieur au sien n'apporterait rien.
//
// Ce qu'on sait du réseau, dans le lecteur <video> de l'iPhone (AVPlayer ne dit rien de ses téléchargements) :
// - l'avance du tampon : le nombre de secondes de film reçues par seconde (`fill`). Multiplié par le débit du
//   palier lu, c'est un débit réellement obtenu : un minimum de ce que le lien porte (un tampon plein
//   n'avance plus qu'à la vitesse de lecture), et le vrai débit quand le tampon est presque vide ;
// - une mesure active (`probeMbps`) : quelques mégaoctets demandés au serveur (/Playback/BitrateTest) au
//   lancement, puis seulement quand la lecture est stable depuis un moment et qu'un palier plus haut existe.
// Vaut aussi pour « Original » lu directement (MP4 servi tel quel) : le tampon avance pareil, et le débit du
// fichier est sa moyenne ; une scène plus lourde que la moyenne est couverte par la marge.
//
// Monter demande de la marge (1,6 fois le débit du palier visé) et du temps (40 s sans arrêt, 10 s d'avance) ;
// descendre est rapide (deux arrêts en 30 s, ou un tampon vide pendant 6 s). Après une descente, le palier
// quitté reste fermé une minute, deux si l'on venait d'y monter, puis quatre, jusqu'à dix : pas de va-et-vient.

export const AUTO_QUALITY = 'auto';

export const AUTO_QUALITY_DEFAULTS = {
    settle: 10, // secondes ignorées après un changement (le flux qui redémarre s'arrête lui-même un instant)
    stallWindow: 30,
    downStalls: 2,
    starveBuffer: 1.5,
    starveSec: 6,
    downMargin: 1.25,
    upStable: 40,
    upBuffer: 10,
    upMargin: 1.6,
    probeEvery: 45,
    backoffMin: 60,
    backoffMax: 600,
    quickFall: 120, // redescendre moins de 2 min après être monté : le palier était de trop
};

// Le débit d'un fichier dont on ne sait ni le poids ni la durée, d'après sa définition.
function guessBitrate(sourceHeight) {
    const h = Number(sourceHeight) || 0;
    if (h >= 2000) return 50_000_000;
    if (h >= 1000) return 12_000_000;
    if (h >= 700) return 6_000_000;
    return 3_000_000;
}

/**
 * L'échelle d'un film, du plus léger au plus lourd : [{ id, bitrate }] (bits par seconde).
 * `fileBitrate` : le débit moyen du fichier (0 : inconnu, deviné d'après `sourceHeight`).
 * `capBitrate` : un plafond (données mobiles) ; rien au-dessus, mais toujours au moins le premier palier.
 */
export function autoLadder(profiles, { fileBitrate = 0, sourceHeight = 0, capBitrate = 0 } = {}) {
    const file = Number(fileBitrate) > 0 ? Number(fileBitrate) : guessBitrate(sourceHeight);
    const steps = (Array.isArray(profiles) ? profiles : [])
        .filter((p) => p && Number(p.maxBitrate) > 0 && p.maxBitrate <= file * 0.85)
        .map((p) => ({ id: p.id, bitrate: Number(p.maxBitrate) }))
        .sort((a, b) => a.bitrate - b.bitrate);
    const original = (Array.isArray(profiles) ? profiles : []).find((p) => p && !(Number(p.maxBitrate) > 0));
    if (original) steps.push({ id: original.id, bitrate: file });
    const cap = Number(capBitrate) || 0;
    const kept = cap > 0 ? steps.filter((s, i) => i === 0 || s.bitrate <= cap) : steps;
    return kept;
}

/**
 * Le palier de départ. Avec un débit mesuré (`mbps`) : le plus haut qui laisse `margin` fois son débit (2 : la
 * mesure du lancement est courte). Sans mesure : un palier prudent, le plus haut sous 4 Mb/s (720p).
 */
export function autoStartLevel(ladder, { mbps = null, margin = 2, safeBitrate = 4_000_000 } = {}) {
    const list = Array.isArray(ladder) ? ladder : [];
    let level = 0;
    const room = Number(mbps) > 0 ? (Number(mbps) * 1e6) / margin : safeBitrate;
    for (let i = 0; i < list.length; i++) if (list[i].bitrate <= room) level = i;
    return level;
}

/** Le palier d'une qualité dans l'échelle ; sinon le plus haut dont le débit ne la dépasse pas. */
export function autoLevelOf(ladder, qualityId, bitrate = 0) {
    const list = Array.isArray(ladder) ? ladder : [];
    const exact = list.findIndex((s) => s.id === qualityId);
    if (exact >= 0) return exact;
    let level = 0;
    for (let i = 0; i < list.length; i++) if (Number(bitrate) > 0 && list[i].bitrate <= bitrate) level = i;
    return level;
}

/** L'état de départ d'une lecture en « Automatique », au palier `level`, à l'instant `now` (secondes). */
export function createAutoState(level = 0, now = 0) {
    return {
        level,
        since: now, // le dernier changement de palier
        stalls: [], // les instants des arrêts récents
        calmSince: null, // depuis quand la lecture avance sans arrêt ni attente
        lowSince: null, // depuis quand le tampon est presque vide
        peakFill: 0, // la meilleure avance du tampon vue à ce palier
        upBlockedUntil: 0,
        backoff: 0,
        lastUpAt: null,
        probeAt: now, // pas de mesure avant cet instant
        probeWait: 0, // l'attente entre deux mesures qui n'ont pas suffi à monter
        probeFails: 0,
        estimateMbps: null,
    };
}

/**
 * Un pas de décision. `sample` : {
 *   now      l'instant, en secondes (horloge qui ne recule pas) ;
 *   hold     vrai tant qu'il ne faut rien décider ni compter : un saut dans le film vient d'avoir lieu,
 *            image dans l'image, pause, appli en arrière-plan… ;
 *   playing  la lecture veut avancer (pas en pause) ;
 *   buffer   les secondes de film déjà reçues devant la position ;
 *   stalled  le nombre d'arrêts de l'image depuis le pas précédent ;
 *   fill     les secondes de film reçues par seconde depuis le pas précédent (null : pas mesuré) ;
 *   probeMbps  le résultat d'une mesure demandée (null : aucune ; 0 : elle a échoué).
 * }
 * Rend { state, switchTo, reason, probe } : `switchTo` le palier où passer (ou null), `reason` 'slow' ou
 * 'fast', `probe` le débit (Mb/s) qu'une mesure devrait pouvoir confirmer (ou null : ne rien mesurer).
 */
export function autoQualityStep(state, sample, ladder, options = null) {
    const o = { ...AUTO_QUALITY_DEFAULTS, ...(options || {}) };
    const list = Array.isArray(ladder) ? ladder : [];
    const now = Number(sample.now) || 0;
    const none = (next) => ({ state: next, switchTo: null, reason: null, probe: null });
    if (!state || list.length < 2) return none(state);
    const level = Math.max(0, Math.min(list.length - 1, state.level));

    // Un résultat de mesure se garde toujours, même s'il arrive pendant une attente.
    let next = { ...state, level };
    const probed = sample.probeMbps != null;
    if (probed) {
        if (sample.probeMbps > 0) next = { ...next, estimateMbps: sample.probeMbps, probeFails: 0 };
        else next = { ...next, probeFails: next.probeFails + 1 };
    }

    // Rien n'est compté ni décidé : les compteurs repartent de zéro quand l'attente finit.
    if (sample.hold || now - next.since < o.settle) {
        return none({ ...next, stalls: [], lowSince: null, calmSince: null });
    }

    const newStalls = Math.max(0, Math.round(Number(sample.stalled) || 0));
    const stalls = [...next.stalls.filter((t) => now - t <= o.stallWindow), ...Array.from({ length: newStalls }, () => now)];
    const buffer = Number(sample.buffer) || 0;
    const starved = !!sample.playing && buffer < o.starveBuffer;
    const calmSince = newStalls || starved || next.calmSince == null ? now : next.calmSince;
    const lowSince = starved ? (next.lowSince == null ? now : next.lowSince) : null;
    const fill = sample.fill != null && Number.isFinite(sample.fill) && sample.fill >= 0 ? sample.fill : null;
    const peakFill = fill != null ? Math.max(next.peakFill, Math.min(fill, 12)) : next.peakFill;
    next = { ...next, stalls, calmSince, lowSince, peakFill };

    // Descendre, vite : deux arrêts rapprochés, ou un tampon vide qui dure.
    const stalling = stalls.length >= o.downStalls;
    const starving = lowSince != null && now - lowSince >= o.starveSec;
    if (stalling || starving) {
        if (level === 0) return none({ ...next, stalls: [], lowSince: starved ? now : null });
        let to = level - 1;
        // Tampon presque vide : son avance dit le débit réellement obtenu. On descend jusqu'au palier qu'il porte.
        if (fill != null && fill > 0 && fill < 1) {
            const got = fill * list[level].bitrate;
            while (to > 0 && list[to].bitrate * o.downMargin > got) to -= 1;
        }
        const quick = next.lastUpAt != null && now - next.lastUpAt < o.quickFall;
        const backoff = quick && next.backoff > 0 ? Math.min(o.backoffMax, next.backoff * 2) : quick ? o.backoffMin * 2 : o.backoffMin;
        return {
            state: { ...createAutoState(to, now), backoff, upBlockedUntil: now + backoff, lastUpAt: next.lastUpAt, probeAt: now + backoff, estimateMbps: next.estimateMbps, probeFails: next.probeFails },
            switchTo: to,
            reason: 'slow',
            probe: null,
        };
    }

    // Monter, prudemment : stable depuis un moment, de l'avance, et un débit connu qui laisse de la marge.
    if (level >= list.length - 1) return none(next);
    const stable = stalls.length === 0 && lowSince == null && now - calmSince >= o.upStable && buffer >= o.upBuffer && now >= next.upBlockedUntil;
    if (!stable) return none(next);
    const need = (i) => (list[i].bitrate * o.upMargin) / 1e6;
    if (probed && sample.probeMbps > 0) {
        let to = level;
        for (let i = level + 1; i < list.length; i++) if (need(i) <= sample.probeMbps) to = i;
        if (to > level) {
            return { state: { ...createAutoState(to, now), backoff: next.backoff, lastUpAt: now, probeAt: now + o.probeEvery, estimateMbps: sample.probeMbps }, switchTo: to, reason: 'fast', probe: null };
        }
        // Pas assez de marge : on remesurera plus tard, de moins en moins souvent (90 s, 3 min… jusqu'à 10 min).
        const wait = Math.min(o.backoffMax, (next.probeWait || o.probeEvery) * 2);
        return none({ ...next, probeWait: wait, probeAt: now + wait });
    }
    // Sans mesure possible (deux échecs) : ce que le tampon a montré de mieux à ce palier, un cran à la fois.
    if (next.probeFails >= 2) {
        const shown = (peakFill * list[level].bitrate) / 1e6;
        if (shown >= need(level + 1)) {
            return { state: { ...createAutoState(level + 1, now), backoff: next.backoff, lastUpAt: now, probeFails: next.probeFails, estimateMbps: shown }, switchTo: level + 1, reason: 'fast', probe: null };
        }
        return none(next);
    }
    // Une mesure assez longue pour confirmer jusqu'au plus haut palier : un seul changement, pas un par cran.
    if (now >= next.probeAt) return { state: { ...next, probeAt: now + o.probeEvery }, switchTo: null, reason: null, probe: need(list.length - 1) };
    return none(next);
}

/** Le poids d'une mesure qui doit pouvoir confirmer `needMbps` : une seconde et demie à ce débit, entre 0,5 et 12 Mo. */
export function autoProbeBytes(needMbps, { cellular = false } = {}) {
    const bytes = Math.round(((Number(needMbps) || 1) * 1e6 * 1.5) / 8);
    return Math.max(500_000, Math.min(cellular ? 3_000_000 : 12_000_000, bytes));
}

/** « (réseau lent) », « (réseau rapide) » : la raison d'un changement, à la suite de « Qualité : 720p ». */
export function autoReasonLabel(reason) {
    return reason === 'slow' ? 'réseau lent' : reason === 'fast' ? 'réseau rapide' : '';
}
