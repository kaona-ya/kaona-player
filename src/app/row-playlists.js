// « Cette chanson est déjà dans une de mes playlists » (29 Nov. 2026, Lucas: « une petite pastille ronde avec l'artwork de la
// playlist » à droite de la colonne Album, dans Titres likés, une playlist ou un album). Au bout de la cellule Album de chaque
// ligne, jusqu'à trois ronds : la pochette de chaque playlist de Kaona qui contient le titre (une lettre quand elle n'en a
// pas), « +N » au-delà ; un clic ouvre la playlist. Pas la playlist qu'on regarde (chaque ligne la montrerait).
// library.membershipOf (library.js) : la liste, synchrone, nulle tant que l'index n'est pas construit ; l'événement
// « membership » (et « playlists », une pochette qui vient d'arriver) redessine toutes les pastilles à l'écran.

import { h, thumb } from './dom.js';
import { playlistArt, onPlaylistArt } from './playlist-art.js';
import './row-playlists.css';

const MAX = 3;
const live = new Set(); // { el, cell, library, trackId, hereId }
let wired = null;

/** The pastille's content for the playlists `list` ([{ id, title, cover }]). */
export function pastilleNodes(list) {
    const shown = list.slice(0, MAX);
    const nodes = shown.map((p) => h('a', {
        class: 'row__pl', href: '#/playlist/' + encodeURIComponent(p.id), title: p.title,
        onclick: (e) => e.stopPropagation(), ondblclick: (e) => e.stopPropagation(),
    }, p.cover
        ? h('img', { class: 'row__pl-art', src: thumb(p.cover, 48), alt: '', loading: 'lazy', decoding: 'async' })
        : h('span', { class: 'row__pl-letter', 'aria-hidden': 'true' }, (String(p.title || '?').trim()[0] || '?').toUpperCase())));
    if (list.length > MAX) nodes.push(h('span', { class: 'row__pl-more', title: list.slice(MAX).map((p) => p.title).join(', ') }, '+' + (list.length - MAX)));
    return nodes;
}

function paint(entry) {
    const { el, cell, library, trackId, hereId } = entry;
    const all = typeof library.membershipOf === 'function' ? library.membershipOf(trackId) : null;
    // L'artwork de la playlist (choisi, ou celui de sa copie Spotify) d'abord ; la pochette de son premier titre
    // seulement quand elle n'en a pas (1er déc., Lucas).
    const list = (all || []).filter((p) => p.id !== hereId).map((p) => ({ ...p, cover: playlistArt(library, p.id) || p.cover }));
    // Une image choisie est une adresse data: de plusieurs dizaines de Ko : la signature n'en garde que la longueur et la fin.
    const sig = list.map((p) => p.id + ':' + String(p.cover || '').length + ':' + String(p.cover || '').slice(-24)).join('|');
    if (el.dataset.sig === sig) return;
    el.dataset.sig = sig;
    el.replaceChildren(...pastilleNodes(list));
    el.hidden = !list.length;
    cell.classList.toggle('has-pls', !!list.length);
}

function repaintAll() {
    for (const e of [...live]) {
        if (!e.el.isConnected) { live.delete(e); continue; }
        paint(e);
    }
}

/** Adds the pastille to a row's album cell and keeps it up to date. `cell` is returned. */
export function attachPastille(cell, library, trackId, hereId = '') {
    if (!cell || !library || typeof library.membershipOf !== 'function' || !trackId) return cell;
    if (!wired && typeof library.onChange === 'function') {
        wired = library.onChange((what) => { if (what === 'membership' || what === 'playlists') repaintAll(); });
        onPlaylistArt(() => repaintAll());
    }
    const el = h('span', { class: 'row__pls', hidden: true });
    cell.append(el);
    const entry = { el, cell, library, trackId, hereId };
    live.add(entry);
    paint(entry);
    return cell;
}
