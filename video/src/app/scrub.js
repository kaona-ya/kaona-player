// La barre de lecture au doigt (téléphone) : où tombe le doigt dans le film, et où poser la bulle d'aperçu
// (image du moment visé, heure dessous) pour qu'elle le suive sans sortir de l'écran. Rien ici ne touche à la
// page : des calculs, testés dans scripts/check-lecteur.mjs.

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** La part du film (0..1) sous un doigt posé à `x`, pour une barre qui va de `barLeft` à `barLeft + barWidth`. */
export function scrubRatio(x, barLeft, barWidth) {
    const w = Number(barWidth) || 0;
    if (!(w > 0)) return 0;
    return clamp(((Number(x) || 0) - (Number(barLeft) || 0)) / w, 0, 1);
}

/**
 * Le doigt est-il sur la barre ? Elle ne fait que 4 px de haut : la zone qui compte la déborde, plus haut
 * que bas (`below` s'arrête avant les boutons de la rangée du dessous) et un peu sur les côtés.
 */
export function scrubHit(point, bar, { above = 24, below = 12, side = 14 } = {}) {
    if (!point || !bar || !(bar.width > 0)) return false;
    const mid = bar.top + bar.height / 2;
    return point.x >= bar.left - side && point.x <= bar.left + bar.width + side && point.y >= mid - above && point.y <= mid + below;
}

/**
 * Le centre de la bulle, en abscisse d'écran : sous le doigt, sauf près des bords où elle s'arrête à `min` et
 * `max` (les marges sûres de l'écran : encoche et Dynamic Island en paysage). Une bulle plus large que la
 * place se centre.
 */
export function scrubBubbleCenter({ x, width, min, max }) {
    const w = Math.max(0, Number(width) || 0);
    const lo = Number(min) || 0;
    const hi = Number(max) || 0;
    if (hi - lo <= w) return (lo + hi) / 2;
    return clamp(Number(x) || 0, lo + w / 2, hi - w / 2);
}

/**
 * La plus grande image d'aperçu qui tient : au-dessus de la barre (`barTop`), sous le haut sûr de l'écran
 * (`topLimit`), avec l'heure et le chapitre dessous (`chrome`), et pas plus large que l'écran. Sur un
 * téléphone, 240 px de large suffisent (et laissent voir le film autour) ; ailleurs la vignette garde sa
 * taille tant que l'écran la contient. Rend { maxWidth, maxHeight } ; sous 96 × 54 px elle ne montre plus
 * rien d'utile : `fits` est faux, la bulle garde l'heure seule.
 */
export function scrubThumbLimit({ viewportWidth, barTop, topLimit = 0, phone = false, gap = 44, chrome = 62 }) {
    const vw = Math.max(0, Number(viewportWidth) || 0);
    const maxWidth = Math.max(0, Math.min(phone ? 240 : vw, vw - 44));
    const maxHeight = Math.floor((Number(barTop) || 0) - (Number(topLimit) || 0) - gap - chrome);
    return { maxWidth, maxHeight, fits: maxWidth >= 96 && maxHeight >= 54 };
}

/** Le moment où mène un relâcher : jamais dans la dernière seconde (le film finirait sous le doigt). */
export function scrubTarget(ratio, duration) {
    const dur = Number(duration) || 0;
    if (!(dur > 0)) return 0;
    return clamp((Number(ratio) || 0) * dur, 0, Math.max(0, dur - 1));
}
