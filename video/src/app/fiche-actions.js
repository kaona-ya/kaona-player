// Les boutons de la fiche d'un film ou d'une série (Lucas, 25 nov. : « trop vibe-codé »). Un seul bouton
// principal, « Lire » ou « Reprendre », en verre teinté par l'accent, son icône au trait fin et la version
// (Dolby Vision P8 · 4K…) en petite seconde ligne ; les autres actions en ronds de verre clair, icône fine
// et info-bulle (le nom reste écrit sur la TV, qui n'a pas d'info-bulle). Le style : fiche.css, importé par
// main.js (app.js et ce module sont aussi lus par les tests de node, qui ne chargent pas de CSS).
// Les icônes sont à elles (trait de 1,35) : celles de icons.js servent aussi au lecteur et aux menus.

import { L } from './i18n.js';
import { h } from './dom.js';

const THIN = {
    play: '<path d="M8.2 5.6v12.8a.7.7 0 0 0 1.06.6l10.2-6.4a.7.7 0 0 0 0-1.2L9.26 5a.7.7 0 0 0-1.06.6z"/>',
    restart: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.2v3.6h3.6"/><path d="M10.6 9.6v4.8l3.8-2.4z"/>',
    trailer: '<rect x="3" y="5.5" width="18" height="13" rx="2.4"/><path d="M10.4 9.6v4.8l4-2.4z"/>',
    tv: '<rect x="3" y="5.5" width="18" height="12" rx="2"/><path d="M9 20.5h6"/><path d="M12 17.5v3"/>',
    cast: '<path d="M3.5 9V7.4a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v9.2a2 2 0 0 1-2 2h-4.6"/><path d="M3.5 12.6a6.9 6.9 0 0 1 6.9 6.9"/><path d="M3.5 16.2a3.3 3.3 0 0 1 3.3 3.3"/>',
    heart: '<path d="M12 19.5s-7-4.3-7-9.4A3.9 3.9 0 0 1 12 7.8a3.9 3.9 0 0 1 7 2.3c0 5.1-7 9.4-7 9.4z"/>',
    check: '<path d="m5.5 12.5 4 4 9-9"/>',
    journal: '<path d="M6 4.5h11.5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H6"/><path d="M6 4.5a1.5 1.5 0 0 0-1.5 1.5v12a1.5 1.5 0 0 0 1.5 1.5"/><path d="m9.5 11.6 2 2 3.6-3.8"/>',
    back: '<path d="M19 12H5.5"/><path d="m11 6-6 6 6 6"/>',
    shield: '<path d="M12 3.8 5.5 6.3v5c0 4.1 2.8 7.3 6.5 8.6 3.7-1.3 6.5-4.5 6.5-8.6v-5z"/>',
};

/** Une icône au trait fin (currentColor). */
export function ficheIcon(name, size = 18) {
    const span = h('span', { class: 'kv-ic', 'aria-hidden': 'true' });
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">${THIN[name] || ''}</svg>`;
    return span;
}

/**
 * Le bouton principal : « Lire » ou « Reprendre », la version en petite seconde ligne, et, pour une reprise,
 * l'avancement en filet sous le texte. attrs : les attributs à garder (data-tv-key…).
 */
export function fichePlayButton({ label, sub = '', progress = 0, onClick, attrs = {} }) {
    const pct = Math.max(0, Math.min(100, Math.round(Number(progress) || 0)));
    return h(
        'button',
        { ...attrs, class: 'btn kv-play', type: 'button', title: sub ? `${L(label)} · ${L(sub)}` : label, onClick },
        h('span', { class: 'kv-play__disc' }, ficheIcon('play', 18)),
        h(
            'span',
            { class: 'kv-play__text' },
            h('span', { class: 'kv-play__label' }, label),
            sub ? h('span', { class: 'kv-play__sub' }, sub) : null,
            pct > 0 ? h('span', { class: 'kv-play__bar', style: { '--kv-progress': `${pct}%` } }) : null
        )
    );
}

/**
 * Une action secondaire : un rond de verre clair, son icône fine, son nom en info-bulle (title, aria-label) ;
 * le nom écrit à côté seulement sur la TV (showLabel) ou si on le demande. cls : des classes à garder
 * (btn--fav, is-on…), pour le reste de l'appli qui les cherche.
 */
export function ficheIconButton({ icon, label, title = '', onClick, attrs = {}, cls = '', showLabel = false }) {
    return h(
        'button',
        {
            ...attrs,
            class: `btn kv-act${showLabel ? ' kv-act--labelled' : ''}${cls ? ' ' + cls : ''}`,
            type: 'button',
            title: title || label,
            'aria-label': label,
            onClick,
        },
        ficheIcon(icon, 18),
        h('span', { class: 'kv-act__label' }, label)
    );
}
