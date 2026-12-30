// Kaona Kit 1.2.0 dans le module Vidéo de Kaolu Player (kaona-os fiche de passation 27, 27 nov. 2026) : les sons discrets et
// les gestes de la vague 2, en un seul endroit. Le kit reste tel quel dans vendor/kaona-kit/1.3.0/ ; ce fichier ne
// fait que l'appeler avec les règles de Lucas pour le lecteur :
//   - des sons d'interface discrets : volume 0,5 au plus, seulement le j'aime et l'ajout à « À voir » (`like` et `add` sur
//     ordinateur, `drop` ailleurs),
//     jamais pendant qu'une vidéo joue (même en pause : le lecteur est ouvert), coupés par Réglages › Sons
//     (localStorage['kaona:sons'] = 'off', la clé de toute la suite, partagée avec la partie Musique) ;
//   - aucun son sur lecture / pause ni sur le volume ;
//   - aucune animation d'interface par-dessus une vidéo qui joue (seules les commandes apparaissent et
//     disparaissent) ;
//   - sur Google TV (html.is-tv) les listes restent natives (kaona-select.js) et les cases aussi.
// Sans page (les tests de node) ou sans kit, chaque fonction pose l'état final et ne fait rien d'autre.

import { getLang } from './i18n.js';
import { isAndroidTv } from '../hosts/android-video.js';
import { brandSoundTexts } from './brand.js';

export const SOUNDS_KEY = 'kaona:sons';
/** Le volume des sons d'interface : 0,5 au plus (la vidéo et la musique passent avant). */
export const UI_VOLUME = 0.5;
/** Les seuls sons que le module Vidéo laisse partir (décision de Lucas, 27 nov.) : la goutte. */
export const ALLOWED_SOUNDS = Object.freeze(['drop', 'goutte']);
/** Les sons de Kaolu Player qui remplacent la goutte sur ordinateur : l'ajout et le j'aime. */
export const OWN_SOUNDS = Object.freeze(['add', 'like']);

const G = typeof globalThis !== 'undefined' ? globalThis : {};
/** KaonaMotion, ou null (pas de page, kit absent). */
export const motion = () => G.KaonaMotion || null;

let videoBusy = () => false;
/** L'appli dit ici quand le lecteur est ouvert (app.js : une séance de lecture, une bande-annonce). */
export function setPlaybackProbe(fn) {
    videoBusy = typeof fn === 'function' ? fn : () => false;
}

/**
 * Une vidéo (ou de la musique) est-elle ouverte ou joue-t-elle ? Le lecteur du module, une <video> ou un <audio> de la
 * page, et dans Kaolu Player la musique de la coquille (window.parent.kaonaPlayer, la même règle que la partie
 * Musique, kaona-player src/app/kaona-kit.js isMediaPlaying).
 */
export function videoPlaying(doc = typeof document !== 'undefined' ? document : null) {
    try {
        if (videoBusy()) return true;
    } catch {
        /* rien */
    }
    try {
        const w = typeof window !== 'undefined' ? window : null;
        const kp = w && w.parent && w.parent !== w ? w.parent.kaonaPlayer : null;
        if (kp && (kp.videoPlaying || kp.playing)) return true;
    } catch {
        /* une autre origine */
    }
    if (!doc || typeof doc.querySelectorAll !== 'function') return false;
    try {
        for (const v of doc.querySelectorAll('video, audio')) if (!v.paused && !v.ended) return true;
    } catch {
        /* une page de test sans vrai DOM */
    }
    return false;
}

function store() {
    try {
        return G.localStorage || null;
    } catch {
        return null;
    }
}
/** Réglages › Sons : allumés tant que la clé de la suite ne dit pas 'off'. */
export function soundsWanted(st = store()) {
    try {
        return !st || st.getItem(SOUNDS_KEY) !== 'off';
    } catch {
        return true;
    }
}
/** Allume ou coupe les sons (la même clé que KaonaSons.couper, retenue pour toute la suite). */
export function setSoundsWanted(on, st = store()) {
    const real = realSons;
    if (real && typeof real.couper === 'function') real.couper(!on);
    else if (st) {
        try {
            if (on) st.removeItem(SOUNDS_KEY);
            else st.setItem(SOUNDS_KEY, 'off');
        } catch {
            /* rien */
        }
    }
    return !!on;
}

/** Un son peut-il partir maintenant ? (permis, réglage allumé, aucune vidéo) */
export function soundAllowed(id, { wanted = soundsWanted(), playing = videoPlaying() } = {}) {
    const k = String(id || '').toLowerCase();
    return (ALLOWED_SOUNDS.includes(k) || (OWN_SOUNDS.includes(k) && collectionsOn())) && !!wanted && !playing;
}

// KaonaSons enveloppé : le kit (les menus de 1.1.0 jouent « hover » et « click » d'eux-mêmes dès que KaonaSons
// existe) ne passe plus que par cette garde. Le vrai moteur reste ici, pour Réglages › Sons.
let realSons = null;
const collectionsOn = () => !!(realSons && typeof realSons.collections === 'function' && realSons.collections());

// Les sons de Kaolu Player et les choix de l'utilisateur (KaonaSons.collections), sur ordinateur, avec une souris : le
// téléphone et Google TV gardent la goutte. Les mêmes clés que la partie Musique.
function activateCollections(real) {
    if (typeof real.collections !== 'function') return;
    try {
        if (onTv() || isAndroidTv() || !G.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
        // « Écouter » dans les réglages passe par jouerBrut : tous les sons, jamais pendant une vidéo.
        const brut = real.jouerBrut;
        real.jouerBrut = (id, o) => (!soundsWanted() || videoPlaying() ? false : brut(id, o));
        real.collections('player', { volume: 100 });
    } catch {
        /* les sons du kit */
    }
}

export function installSounds() {
    const real = G.KaonaSons;
    if (!real || real.__kaonaVideoGate) return real || null;
    realSons = real;
    try {
        real.volume(UI_VOLUME);
    } catch {
        /* rien */
    }
    activateCollections(real);
    const gated = Object.assign({}, real, {
        __kaonaVideoGate: true,
        jouer(id, o) {
            if (!soundAllowed(id)) return false;
            // La partie Musique a pu rallumer les sons depuis le chargement (KaonaSons ne relit pas sa clé).
            try {
                if (real.couper()) real.couper(false);
            } catch {
                /* rien */
            }
            const v = o && o.volume != null ? Math.min(1, +o.volume || 0) : undefined;
            return real.jouer(id, v == null ? o : Object.assign({}, o, { volume: v }));
        },
        volume: (v) => real.volume(typeof v === 'number' ? Math.min(UI_VOLUME, v) : v),
        // L'interrupteur des Réglages passe par setSoundsWanted ; le kit, lui, ne coupe jamais rien.
        couper: (b) => {
            if (b !== undefined) setSoundsWanted(!b);
            return !soundsWanted();
        },
        ecouter: () => () => {},
    });
    G.KaonaSons = gated;
    return gated;
}

// Réglages › Sons (Kaona Kit 1.3.0, kaona-studio fiche de passation 35) : « Interface sounds » et un interrupteur par type de son,
// le bloc du kit (KaonaSons.reglages, chargé par main.js APRÈS installSounds : il tient la garde, donc ses sons d'essai
// suivent les règles du module). Les clés sont celles de la suite (`kaona:sons`, `kaona:sons:off`) : la partie Musique
// montre et suit le même réglage. Pas de ligne « Hover » sur un téléphone ni sur la TV ; sur la TV, de vraies cases.
export const SOUND_TYPES = Object.freeze(['hover', 'click', 'toggles', 'notify', 'feedback', 'windows']);
/** Les types montrés : sans « Hover » sur un téléphone, sur la TV, ou sans souris. */
export function shownSoundTypes({ mobile = false, tv = false, finePointer = true } = {}) {
    return SOUND_TYPES.filter((id) => id !== 'hover' || (!mobile && !tv && finePointer));
}
let soundsBloc = null;
/** Pose le bloc dans `host` ; → l'instance du kit, ou null (pas de kit, pas de page). Un seul à la fois. */
export function soundsBlock(host, { labels, mobile = false, tv = onTv() } = {}) {
    const S = G.KaonaSons;
    if (!host || !S || typeof S.reglages !== 'function') return null;
    if (soundsBloc) {
        try {
            soundsBloc.destroy();
        } catch {
            /* déjà parti */
        }
        soundsBloc = null;
    }
    brandSoundTexts(S);
    let fine = true;
    try {
        fine = !G.matchMedia || G.matchMedia('(hover: hover) and (pointer: fine)').matches;
    } catch {
        /* rien */
    }
    const bloc = S.reglages(host, { labels, groupes: shownSoundTypes({ mobile, tv, finePointer: fine }), langue: getLang() });
    if (bloc && tv) for (const input of host.querySelectorAll('input[type="checkbox"]')) if (input._ktoggle) input._ktoggle.destroy();
    soundsBloc = bloc;
    return bloc;
}

/** La valeur de `o.sound` pour une brique du kit : son conseillé seulement s'il peut partir. */
export const drop = () => (soundAllowed('drop') ? true : false);
/** Le son du j'aime ou de l'ajout : celui de Kaolu Player, sinon la goutte. */
const own = (id) => (soundAllowed(id) ? id : drop());

const onTv = (doc = typeof document !== 'undefined' ? document : null) =>
    !!(doc && doc.documentElement && doc.documentElement.classList.contains('is-tv'));

/** Un élément visible (une cible de vol), parmi des sélecteurs essayés dans l'ordre. */
export function visibleTarget(selectors, doc = typeof document !== 'undefined' ? document : null) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    try {
        for (const sel of [].concat(selectors || [])) {
            for (const el of doc.querySelectorAll(sel) || []) if (el.isConnected && el.getClientRects().length) return el;
        }
    } catch {
        /* une page de test sans vrai DOM */
    }
    return null;
}

/** Le cœur des favoris : l'icône du kit (contour ; pleine quand aimé). */
export function heartIcon() {
    const m = motion();
    return m ? m.like.icon() : null;
}

/** Aimer / ne plus aimer : l'état tout de suite, le cœur qui rebondit et file vers « Mes favoris ». */
export function likeGesture(btn, on, { target = null } = {}) {
    const m = motion();
    if (!btn) return false;
    if (!m) {
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        return false;
    }
    return m.like(btn, on, { target: on ? target || visibleTarget(['[data-kv-nav="#/favorites"]']) : null, sound: own('like') });
}

/** Ajouté à « À voir » : l'affiche vole jusqu'à « Mes favoris » (ou « À voir »), qui sursaute. */
export function flyToList(source, { target = null, onArrive = null } = {}) {
    const m = motion();
    const dst = target || visibleTarget(['[data-kv-nav="#/a-voir"]', '[data-kv-nav="#/favorites"]']);
    if (!m || !source || !dst) {
        if (typeof onArrive === 'function') onArrive();
        return false;
    }
    return m.flyTo(source, dst, { scale: 0.3, sound: own('add'), onArrive });
}

/** Le compteur d'une pastille (le nombre de titres de « À voir »). */
export function countTo(el, n, o = {}) {
    const m = motion();
    if (!el) return false;
    if (!m) {
        el.textContent = String(n);
        return false;
    }
    return m.counter(el, n, o);
}

/** L'icône Lecture / Pause du lecteur (deux moitiés qui changent de forme). */
export function playPauseIcon(playing) {
    const m = motion();
    return m ? m.playPause.icon(!!playing) : null;
}

/**
 * Lecture ↔ pause sur le bouton du lecteur. Règle « rien par-dessus une vidéo qui joue » : la forme ne change en
 * mouvement que quand l'image s'arrête (pause, appuyée à la main, commandes visibles) ; à la reprise, et quand l'état
 * vient d'ailleurs (la fin, la télécommande, Jellyfin), l'icône change d'un coup. Jamais l'onde (un calque sur l'image),
 * jamais de son.
 */
export function playPauseGesture(btn, playing, { animate = false } = {}) {
    const m = motion();
    if (!btn || !m) return false;
    const svg = btn.querySelector('svg.kpp');
    if (!svg) {
        btn.replaceChildren(m.playPause.icon(!!playing));
        return true;
    }
    if (animate && !playing) return m.playPause(btn, false, { wave: false });
    if ((svg.getAttribute('data-state') === 'pause') === !!playing) return false;
    btn.replaceChildren(m.playPause.icon(!!playing));
    return true;
}

/** Le volume au clavier (flèches, M) : le carré de verre façon Mac, sans son. Pas sur la TV (le volume de la télé). */
export function volumeHud(percent, label, { muted = false } = {}) {
    const m = motion();
    if (!m || onTv()) return null;
    const v = muted ? 0 : Math.max(0, Math.min(1, (Number(percent) || 0) / 100));
    return m.hud.show({ value: v, label });
}

/** Les résultats qui arrivent l'un après l'autre (seuls les nouveaux pendant qu'on tape) et les mots trouvés surlignés. */
// La grille est refaite à chaque frappe : les cartes déjà vues sont retenues par `container` (la place fixe de la
// section), pas par la grille. La clé d'une carte : son data-tv-key (card:<id>), sinon son titre.
const cardKey = (el) => (el.dataset && el.dataset.tvKey) || ((el.querySelector && el.querySelector('.poster-card__title, .seerr-card__title')) || el).textContent;
export function searchResults(container, lists, query) {
    const m = motion();
    if (!m || !container) return 0;
    const grids = [].concat(lists || []).filter(Boolean);
    m.cascade(grids.flatMap((g) => Array.from(g.children)), { container, key: cardKey });
    // Le surligneur passe sur les 24 premiers mots trouvés (la limite du kit, ici pour toute la page) ; les suivants
    // sont marqués sans mouvement.
    let n = 0;
    for (const g of grids) for (const t of g.querySelectorAll('.poster-card__title, .seerr-card__title')) n += m.highlight(t, query, { min: 2, max: Math.max(0, 24 - n) });
    return n;
}

/** La pastille qui glisse d'un onglet à l'autre ; `from` : l'onglet d'avant, quand la barre vient d'être redessinée. */
const pillHosts = new Map(); // conteneur → onglet actif, replacés sans glisser quand la fenêtre change de taille
let pillResizeHooked = false;
let pillResizeT = 0;
function hookPillResize() {
    if (pillResizeHooked || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    pillResizeHooked = true;
    window.addEventListener('resize', () => {
        clearTimeout(pillResizeT);
        pillResizeT = setTimeout(() => {
            const m = motion();
            for (const [host, active] of pillHosts) {
                if (!host.isConnected || !active.isConnected) pillHosts.delete(host);
                else if (m) m.pill(host, active, { instant: true });
            }
        }, 120);
    });
}
export function pillTo(host, active, { from = null, instant = false } = {}) {
    const m = motion();
    if (!m || !host || !active) return null;
    if (from && from !== active && from.isConnected) m.pill(host, from, { instant: true });
    pillHosts.set(host, active);
    hookPillResize();
    return m.pill(host, active, { instant });
}

/** Une case à cocher devenue interrupteur « goutte » (la case reste la source) ; native sur la TV. */
export function enhanceToggle(input) {
    const m = motion();
    if (!m || !input || onTv()) return null;
    return m.toggle.enhance(input);
}

/** Un interrupteur neuf ; sur la TV une case native (la télécommande la sait déjà). */
export function makeToggle({ checked = false, label = '', onChange = () => {} } = {}) {
    const m = motion();
    const doc = typeof document !== 'undefined' ? document : null;
    if (!doc) return null;
    if (!m || onTv()) {
        const box = doc.createElement('input');
        box.type = 'checkbox';
        box.checked = !!checked;
        if (label) box.setAttribute('aria-label', label);
        box.addEventListener('change', () => onChange(box.checked));
        return { el: box, set: (b) => (box.checked = !!b), checked: () => box.checked };
    }
    return m.toggle.create({ checked, label, onChange });
}

/**
 * L'accent choisi (Réglages › Apparence) : une onde de la nouvelle couleur part de la pastille (themeRipple, mode
 * 'wave', s6·b6), l'accent posé tout de suite. Jamais pendant une vidéo ; sans kit ou sous un garde-fou : `apply` seul.
 */
export function accentWave(swatch, color, apply) {
    const m = motion();
    if (!m || typeof m.themeRipple !== 'function' || !swatch || videoPlaying()) {
        if (typeof apply === 'function') apply();
        return false;
    }
    return m.themeRipple(swatch, apply, { mode: 'wave', color: color || undefined });
}

/** Le contenu qui arrive du côté où l'on va (une autre saison, l'épisode suivant). */
export function slideTo(el, change, dir = 1) {
    const m = motion();
    if (!m || !el) return typeof change === 'function' ? change() : undefined;
    return m.slide(el, change, { dir });
}

/** Un texte qui change en douceur (le nombre d'épisodes, le titre d'une saison). */
export function swapText(el, text) {
    const m = motion();
    if (!el) return false;
    if (!m) {
        el.textContent = String(text);
        return false;
    }
    return m.swap(el, String(text));
}

/** Un bouton qui confirme (Demander) : reflet tant que ça travaille, puis la coche dessinée, ou il secoue la tête. */
export function confirmButton(btn, opts) {
    const m = motion();
    if (!m || !btn) return null;
    return m.confirm(btn, opts);
}

/** Un refus (une demande qui échoue) : le bouton secoue la tête. */
export function shake(el) {
    const m = motion();
    return m && el ? m.shake(el) : false;
}

/** Retirer un élément d'une liste : il se défait, la liste se referme, puis `done`. */
export function dissolveOut(el, done, { list = null } = {}) {
    const m = motion();
    if (!m || !el) {
        if (typeof done === 'function') done();
        return false;
    }
    return m.dissolve(el, () => (list && m.flip ? m.flip(list, done) : done && done()), { mode: 'pop' });
}

/** La barre « Annuler » ; une seule à la fois. → { undo, commit } */
export function undoBar(opts) {
    const m = motion();
    if (!m) {
        // Sans kit : le retrait se fait tout de suite (un temps plus tard, une fois la barre « rendue »).
        if (opts && typeof opts.onCommit === 'function') Promise.resolve().then(opts.onCommit);
        return null;
    }
    return m.undoBar(opts);
}

/** La coche dessinée du kit (jamais le caractère U+2713). */
export function checkMark(o = { draw: false }) {
    const m = motion();
    return m ? m.check(o) : null;
}
