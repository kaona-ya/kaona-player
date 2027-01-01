// La barre du haut de Kaona Video sur l'ordinateur (navigations « barre » et « capsule ») : autant d'onglets que la
// fenêtre en tient, comme celle de Kaona Music (Lucas, 1er déc. : « plus on élargit, plus on affiche d'onglets ») ;
// ceux qui n'y tiennent pas passent dans « Plus », qui n'apparaît que s'il a quelque chose. Copie de pickFolds de
// Musique (src/app/desk-layout.js de Kaolu Player : video/ ne peut pas l'importer). Pur : app.js mesure et applique.

/**
 * La place gardée à droite des onglets, juste avant les boutons ronds, pour la pilule « Musique | Vidéo » de
 * Kaolu Player (182 px en français, la plus large, son écart de 12 px avec la cloche, les 8 px qu'elle laisse au
 * dernier onglet, une marge) : la coquille ne l'y pose que là où elle ne couvre rien (player/shell-lib.js, pillDock),
 * sinon elle sautait au milieu de la barre de titre, au-dessus des onglets. La même que celle de Musique.
 */
export const PILL_RESERVE = 206;

/**
 * Quels onglets vont dans « Plus » (leurs indices, dans l'ordre) : du dernier vers le premier, jamais un de `keep`,
 * jusqu'à ce que les onglets, leurs écarts et « Plus » (`plus` de large, après le dernier) tiennent dans `room`.
 */
export function pickFolds({ widths = [], gap = 0, room = Infinity, plus = 0, keep = [] } = {}) {
    const folded = new Set();
    const need = () => {
        let sum = 0;
        let shown = 0;
        widths.forEach((w, i) => { if (!folded.has(i)) { sum += w; shown += 1; } });
        return sum + gap * shown + plus; // un écart avant chaque onglet après le premier, et avant « Plus »
    };
    for (let i = widths.length - 1; i >= 0 && need() > room; i--) if (!keep.includes(i)) folded.add(i);
    return [...folded].sort((a, b) => a - b);
}

/**
 * Une tablette dans Kaolu Player : les onglets qui passent dans « Plus » (toujours là, il a d'autres pages) pour laisser
 * à la pilule sa place à côté des boutons ronds. `tabs` et `actions` : les boîtes des onglets et de ces boutons, à
 * l'opposé l'une de l'autre (à gauche et à droite, l'inverse en arabe).
 */
export function tabletFolds({ widths = [], keep = [], gap = 0, plus = 0, tabs, actions } = {}) {
    const room = Math.max(actions.left - tabs.left, tabs.right - actions.right) - PILL_RESERVE;
    return pickFolds({ widths, gap, room, plus, keep });
}

const needOf = (widths, gap, hidden, plus) => {
    let sum = 0;
    let shown = 0;
    widths.forEach((w, i) => { if (!hidden.has(i)) { sum += w; shown += 1; } });
    return sum + gap * Math.max(0, shown - 1) + (plus ? plus + gap : 0);
};

/**
 * Les onglets de la barre, en deux sortes : ceux de `core` (Accueil, Films… ; plié, l'un d'eux fait paraître
 * « Plus ») et les onglets d'appoint (Mes demandes, Hors-ligne, Administration… : montrés s'il reste de la place,
 * sinon effacés sans faire paraître « Plus », car ils ont une autre porte : l'accueil, Réglages). `keep` : jamais
 * cachés (Accueil, l'onglet de la page à l'écran).
 * Rend `hidden` (les indices hors de la barre, dans l'ordre) et `plus` (le bouton « Plus » paraît-il ?) ; quand il
 * paraît, il liste tout ce qui est caché, les onglets d'appoint compris.
 */
export function fitNavTabs({ widths = [], core = [], keep = [], gap = 0, room = Infinity, plus = 0 } = {}) {
    const isCore = (i) => core.includes(i);
    // 1. Sans « Plus » : les onglets d'appoint s'effacent, du dernier vers le premier.
    const first = new Set(pickFolds({ widths, gap, room: room + gap, plus: 0, keep: widths.map((_, i) => i).filter((i) => isCore(i) || keep.includes(i)) }));
    if (needOf(widths, gap, first, 0) <= room) return { hidden: [...first].sort((a, b) => a - b), plus: false };
    // 2. Tous les onglets d'appoint dehors (sauf celui de la page à l'écran), puis les derniers des autres dans « Plus ».
    const hidden = new Set(widths.map((_, i) => i).filter((i) => !isCore(i) && !keep.includes(i)));
    for (let i = widths.length - 1; i >= 0 && needOf(widths, gap, hidden, plus) > room; i--) if (!keep.includes(i)) hidden.add(i);
    return { hidden: [...hidden].sort((a, b) => a - b), plus: true };
}

// Barre d'onglets du téléphone : la taille (1 = normale) à laquelle aucun nom n'en touche un autre. `widths` : la
// largeur de chaque nom ; `cell` : celle d'un onglet ; 4 px entre deux noms, et les deux bouts ont 6 px de marge.
export function tabFit(widths, cell) {
    if (!(cell > 0) || !widths.length) return 1;
    let fit = 1;
    widths.forEach((w, i) => {
        if (i === 0 || i === widths.length - 1) fit = Math.min(fit, (cell + 12) / Math.max(1, w));
        if (i) fit = Math.min(fit, (2 * (cell - 4)) / Math.max(1, w + widths[i - 1]));
    });
    return Math.floor(fit * 100) / 100;
}
