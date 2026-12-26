// Barres noires (étape 6) : où est l'image dans le cadre du fichier, d'après kaona-api (ffmpeg
// sur le lecteur réseau, /v1/video/recadrage), et ce que mpv en recadre (video-crop) selon le mode du profil.
// « auto » suit les changements de format du film (scènes IMAX…), « crop » garde tout le film
// au format le plus large, « original » laisse le cadre tel quel.

// Ce que reçoit video-crop à l'instant t : 'LxH+X+Y', ou '' pour ne rien recadrer.
import { L } from './i18n.js';

export function cropFor(info, mode, t) {
    if (!info || info.status !== 'pret' || !Array.isArray(info.segments) || !info.segments.length) return '';
    let c = null;
    if (mode === 'crop') c = info.widest;
    else if (mode === 'auto') c = info.segments.find((s) => t >= s.from && t < s.to) || info.segments[info.segments.length - 1];
    if (!c || (c.w >= info.width && c.h >= info.height)) return '';
    return `${c.w}x${c.h}+${c.x}+${c.y}`;
}

// Ce que le lecteur en dit sous les choix.
export function cropNote(info) {
    if (!info) return L('Recherche des barres noires…');
    switch (info.status) {
        case 'pret': {
            if (!info.segments || !info.segments.length) return L('Ce fichier n’a pas de barres noires.');
            const formats = new Set(info.segments.map((s) => `${s.w}x${s.h}`)).size;
            return formats > 1 ? L('Ce film change {n} fois de format.', { n: info.segments.length - 1 }) : L('Ce film garde le même format.');
        }
        case 'attente':
        case 'analyse':
            return 'Le serveur repère les barres noires de ce film (quelques minutes) ; le recadrage suivra.';
        case 'echec':
            return 'Le serveur n’a pas pu lire ce fichier ; il réessaiera demain.';
        default:
            return 'Recadrage indisponible pour ce fichier.';
    }
}

// Le mot du bouton du lecteur.
export const barsShort = (mode) => (mode === 'auto' ? 'auto' : mode === 'crop' ? 'sans barres' : 'original');
