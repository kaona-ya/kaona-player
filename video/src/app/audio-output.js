// La sortie audio du lecteur mpv, réglée par appareil (Réglages) : par défaut, le son est décodé
// ici (tout se décode, TrueHD et DTS-HD compris) ; avec un ampli ou une barre de son HDMI, les
// formats qu'il accepte partent tels quels (audio-spdif de mpv), la sortie lui étant réservée
// (mode exclusif). Le mode nuit a besoin d'un son décodé : il l'emporte.

export const AMP_FORMATS = [
    ['ac3', 'Dolby Digital'],
    ['eac3', 'Dolby Digital Plus'],
    ['truehd', 'Dolby TrueHD (Atmos)'],
    ['dts', 'DTS'],
    ['dts-hd', 'DTS-HD MA'],
];

// Ceux que prennent presque tous les amplis et barres de son ; TrueHD et DTS-HD se cochent à la main.
export const DEFAULT_AMP_FORMATS = ['ac3', 'eac3', 'dts'];
// Ce que l'ancienne sortie exclusive envoyait : gardé pour qui l'avait choisie.
export const LEGACY_AMP_FORMATS = ['ac3', 'eac3', 'truehd', 'dts-hd'];

// Les formats cochés, dans l'ordre de la liste ; `fallback` quand rien n'a encore été choisi.
export function normalizeAmpFormats(list, fallback = DEFAULT_AMP_FORMATS) {
    const chosen = Array.isArray(list) ? list : fallback;
    return AMP_FORMATS.map(([id]) => id).filter((id) => chosen.includes(id));
}

// Ce que reçoit mpv : audioExclusive (la sortie réservée à l'ampli) et audioSpdif, les formats
// envoyés tels quels ('' : tout est décodé ici).
export function audioOutputOptions({ amp = false, formats = [], night = false } = {}) {
    return {
        audioExclusive: !!amp,
        audioSpdif: amp && !night ? normalizeAmpFormats(formats).join(',') : '',
    };
}
