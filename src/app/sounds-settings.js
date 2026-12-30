// Réglages › « Interface sounds » (Kaona Kit 1.3.0, kaona-studio fiche de passation 35) : l'interrupteur général, puis un
// interrupteur par type de son (Hover, Clicks, Switches, Notifications, Done/copy/cancel/error, Windows). Le bloc est
// celui du kit (vendor/kaona-kit/1.3.0/kaona-sons-reglages.js, KaonaSons.reglages) ; ici seulement les libellés (i18n,
// 15 langues, l'anglais en repli), les types montrés et la place dans la page.
//
// - Sur ordinateur, les collections de Kaolu Player (kaona-kit.js activateSoundCollections) ajoutent au bloc le volume, la
//   collection et chaque son un par un (couper, changer, importer le sien) ; leurs textes viennent du kit.
// - Pas de ligne « Hover » sur un téléphone ni sur la TV (pas de souris) : `groupes` sans 'hover'.
// - Google TV : de vraies cases à cocher (la télécommande les connaît), comme le reste des réglages (kit-gestures.js
//   enhanceSwitches) : les interrupteurs du kit posés par le bloc sont retirés aussitôt (`destroy` de toggle.enhance).
// - Les clés sont celles de toute la suite : `kaona:sons` ('off' : tout coupé) et `kaona:sons:off` (les types coupés),
//   lues par le kit à chaque son : Musique et Vidéo (le même localStorage) suivent le même réglage.
// - Les règles de Lucas restent (kaona-kit.js) : 0,5 au plus, rien pendant une lecture, jamais sur lecture / pause ni le
//   volume. Le filtre des types est celui du kit (dans KaonaSons.jouer) : aucun filtre maison ici.

import { getLang, t } from './i18n.js';
import { isAndroidTv } from './tv.js';
import { brandSoundTexts } from '../config/brand.js';

export const SOUND_TYPES = ['hover', 'click', 'toggles', 'notify', 'feedback', 'windows'];

/** Les types montrés : sans « Hover » sur un téléphone, sur la TV, ou sans souris. */
export function shownSoundTypes({ mobile = false, tv = false, finePointer = true } = {}) {
    return SOUND_TYPES.filter((id) => id !== 'hover' || (!mobile && !tv && finePointer));
}

/** Les libellés du bloc, dans la langue de l'appli. */
export function soundLabels(tr = t) {
    const groups = {};
    for (const id of SOUND_TYPES) groups[id] = tr('settings.sounds.group.' + id);
    return { title: tr('settings.sounds.title'), desc: tr('settings.sounds.sub'), types: tr('settings.sounds.types'), groups };
}

function finePointer() {
    try { return !window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches; } catch { return true; }
}

let current = null;

/**
 * Le bloc, prêt à poser dans la page des réglages (un élément ; rien si le kit manque). Un seul à la fois : celui d'un
 * rendu précédent est défait (son écouteur de 'kaona-sons' avec lui).
 */
export function soundsSettings({ platform = null } = {}) {
    const S = typeof globalThis !== 'undefined' ? globalThis.KaonaSons : null;
    if (typeof document === 'undefined' || !S || typeof S.reglages !== 'function') return null;
    brandSoundTexts(S);
    if (current) { try { current.destroy(); } catch { /* déjà parti */ } current = null; }
    const tv = isAndroidTv();
    const host = document.createElement('div');
    host.className = 'kp-sounds';
    const bloc = S.reglages(host, {
        labels: soundLabels(),
        groupes: shownSoundTypes({ mobile: !!(platform && platform.mobile), tv, finePointer: finePointer() }),
        langue: getLang(),
    });
    if (!bloc) return null;
    if (tv) for (const input of host.querySelectorAll('input[type="checkbox"]')) if (input._ktoggle) input._ktoggle.destroy();
    current = bloc;
    return host;
}
