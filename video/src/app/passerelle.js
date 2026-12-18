// La « passerelle » : la dernière version de l'appli Kaona Video seule (0.3.59, 28 nov. 2026).
// Kaona Video fait désormais partie de Kaona Player (onglet Vidéo, dossier video/ du dépôt
// kaona-player) : les installations existantes de Kaona Video reçoivent cette version, qui ne fait
// qu'une chose au démarrage, dire où aller.
//
// Elle n'apparaît que dans l'appli Kaona Video publiée par ses propres scripts (release-desktop,
// release-android, release-macos), qui construisent avec VITE_KAONA_PASSERELLE=1 (main.js). Jamais
// dans Kaona Player : build-player.mjs ne transmet aucune variable VITE_*, et le cadre Vidéo de
// Kaona Player porte data-in-player="1" (deuxième garde, ici).
//
// Les identifiants des deux applis diffèrent (fr.lucasmoreau.kaona.video… / fr.lucasmoreau.kaona…) :
// aucune mise à jour ne peut changer l'une en l'autre. On propose donc :
//   - « Ouvrir Kaona Player » (ordinateur, si elle est installée : commandes kaona_player_* de lib.rs) ;
//   - « Télécharger Kaona Player » (la fiche de Kaona Studio, dans le navigateur) ;
//   - la façon de désinstaller Kaona Video (Windows : Applications installées ; ailleurs, en clair) ;
//   - « Continuer dans Kaona Video pour l'instant », qui ferme l'écran jusqu'au prochain démarrage.

import { L } from './i18n.js';
import './passerelle.css';

// Kaona Player's download page, from the build (VITE_PLAYER_PAGE_URL); without it the button is left out.
export const PLAYER_PAGE = String((import.meta.env && import.meta.env.VITE_PLAYER_PAGE_URL) || '');
const WINDOWS_APPS = 'ms-settings:appsfeatures';

/** Ouvre une adresse hors de l'appli (le greffon opener de Tauri, sinon une fenêtre du navigateur). */
async function openOutside(url) {
    const tauri = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : null;
    if (tauri && typeof tauri.invoke === 'function') {
        await tauri.invoke('plugin:opener|open_url', { url });
        return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
}

/** Une commande native de l'appli (ordinateur seulement) ; null si elle n'existe pas ici. */
async function native(cmd) {
    const tauri = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : null;
    if (!tauri || typeof tauri.invoke !== 'function') return null;
    try {
        return await tauri.invoke(cmd);
    } catch {
        return null;
    }
}

function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'onClick') node.addEventListener('click', v);
        else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c != null) node.append(c);
    return node;
}

/**
 * L'écran passerelle, par-dessus l'appli. `platform` : celui de detectPlatform() (os, android, tv).
 * Rend l'élément ajouté (pour les essais), ou null quand il ne doit pas paraître.
 */
export async function showPasserelle({ platform = {} } = {}) {
    if (typeof document === 'undefined') return null;
    if (document.documentElement.dataset.inPlayer === '1') return null;
    if (document.getElementById('kv-passerelle')) return document.getElementById('kv-passerelle');

    const os = platform.os || '';
    const phone = !!platform.android || os === 'android' || os === 'ios';
    const desktop = !phone && (os === 'windows' || os === 'macos' || os === 'linux');
    const playerThere = desktop ? (await native('kaona_player_installed')) === true : false;

    const status = el('p', { class: 'kv-passerelle__status', role: 'status', 'aria-live': 'polite' });
    const say = (text) => { status.textContent = text; };

    const actions = el('div', { class: 'kv-passerelle__actions' });
    if (playerThere) {
        actions.append(el('button', { class: 'kv-passerelle__btn kv-passerelle__btn--main', type: 'button', onClick: async () => {
            const ok = (await native('kaona_player_open')) === true;
            if (!ok) say(L('Kaona Player n’a pas pu s’ouvrir.'));
        } }, L('Ouvrir Kaona Player')));
    }
    if (PLAYER_PAGE) actions.append(el('button', { class: `kv-passerelle__btn${playerThere ? '' : ' kv-passerelle__btn--main'}`, type: 'button', onClick: () => {
        openOutside(PLAYER_PAGE).catch(() => say(PLAYER_PAGE));
    } }, L('Télécharger Kaona Player')));
    if (os === 'windows' && !phone) {
        actions.append(el('button', { class: 'kv-passerelle__btn', type: 'button', onClick: () => {
            openOutside(WINDOWS_APPS).catch(() => {});
        } }, L('Désinstaller Kaona Video')));
    }

    let hint = null;
    if (phone) hint = L('Pour désinstaller Kaona Video : appui long sur son icône, puis « Désinstaller ».');
    else if (os === 'macos') hint = L('Pour désinstaller Kaona Video : glissez-la du dossier Applications vers la Corbeille.');

    const later = el('button', { class: 'kv-passerelle__later', type: 'button', onClick: () => {
        root.remove();
        document.documentElement.classList.remove('kv-passerelle-open');
    } }, L('Continuer dans Kaona Video pour l’instant'));

    const root = el('div', { class: 'kv-passerelle', id: 'kv-passerelle', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'kv-passerelle-title' },
        el('div', { class: 'kv-passerelle__card' },
            el('img', { class: 'kv-passerelle__orb', src: '/favicon.png', alt: '', width: 72, height: 72 }),
            el('h1', { class: 'kv-passerelle__title', id: 'kv-passerelle-title' }, L('Kaona Video fait maintenant partie de Kaona Player')),
            el('p', { class: 'kv-passerelle__text' }, L('Les films et les séries sont maintenant dans l’onglet Vidéo de Kaona Player. Cette appli ne recevra plus de mises à jour.')),
            actions,
            hint ? el('p', { class: 'kv-passerelle__hint' }, hint) : null,
            status,
            later,
        ),
    );
    document.body.append(root);
    document.documentElement.classList.add('kv-passerelle-open');
    // La télécommande et le clavier : le premier bouton a le focus.
    const first = actions.querySelector('button');
    if (first) first.focus();
    return root;
}
