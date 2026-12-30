// Line icons for Kaona Video Player (same stroke & visual language as Kaona Music).

const PATHS = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/>',
    hebdo: '<rect x="3" y="4" width="18" height="16" rx="2.4"/><path d="M7 8h6"/><path d="M7 12h10"/><path d="M7 16h7"/><circle cx="16.5" cy="8" r="1.5" fill="currentColor"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    film: '<rect x="3" y="4" width="18" height="16" rx="2.2"/><path d="M7 4v16"/><path d="M17 4v16"/><path d="M3 8h4"/><path d="M3 12h18"/><path d="M3 16h4"/><path d="M17 8h4"/><path d="M17 16h4"/>',
    // Une pellicule devant deux autres, comme le « film.stack » d'Apple sur l'onglet Catalogue de l'iPhone.
    filmStack: '<rect x="3" y="8.5" width="18" height="12" rx="2.2"/><path d="M7 8.5v12"/><path d="M17 8.5v12"/><path d="M3 12.5h4"/><path d="M3 16.5h4"/><path d="M17 12.5h4"/><path d="M17 16.5h4"/><path d="M5.5 5.5h13"/><path d="M8 2.75h8"/>',
    // Une télécommande (corps arrondi, pavé rond et deux touches), comme « appletvremote.gen4 » sur l'iPhone.
    remote: '<rect x="7" y="2.5" width="10" height="19" rx="5"/><circle cx="12" cy="8" r="2.6"/><circle cx="12" cy="14" r="0.9" fill="currentColor"/><circle cx="12" cy="17.6" r="0.9" fill="currentColor"/>',
    // Les pouces de la fiche (Lucas, 11 nov. : les émojis 👍 👎 faisaient trop classique), au trait.
    thumbUp: '<path d="M7 10.5v9.5"/><path d="M7 20H4.8a1.3 1.3 0 0 1-1.3-1.3v-6.9a1.3 1.3 0 0 1 1.3-1.3H7l3.6-6.6a1.9 1.9 0 0 1 3.5 1.3l-.7 4.1h5.3a2 2 0 0 1 2 2.4l-1.4 6.6A2.2 2.2 0 0 1 17.1 20H7"/>',
    thumbDown: '<path d="M17 13.5V4"/><path d="M17 4h2.2a1.3 1.3 0 0 1 1.3 1.3v6.9a1.3 1.3 0 0 1-1.3 1.3H17l-3.6 6.6a1.9 1.9 0 0 1-3.5-1.3l.7-4.1H5.3a2 2 0 0 1-2-2.4l1.4-6.6A2.2 2.2 0 0 1 6.9 4H17"/>',
    tv: '<rect x="2.5" y="6" width="19" height="13" rx="2.2"/><path d="m8 2.5 4 3.5 4-3.5"/><path d="M8 21.5h8"/>',
    anime: '<path d="m12 3 2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/><circle cx="18.5" cy="5.5" r="1.2" fill="currentColor"/>',
    heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z"/>',
    download: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v8"/><path d="m8.5 12 3.5 3.5 3.5-3.5"/>',
    downloaded: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
    trailer: '<rect x="2.5" y="5" width="19" height="14" rx="2.2"/><path d="M2.5 9.5h19"/><path d="m7 5 2 4.5"/><path d="m13 5 2 4.5"/><path d="m10 12 5 2.6-5 2.6z" fill="currentColor"/>',
    skip: '<path d="m5 6 8 6-8 6V6z" fill="currentColor"/><path d="m13 6 6 6-6 6"/><path d="M19 6v12"/>',
    // Épisode suivant et précédent : une flèche pleine et sa barre, l'une le miroir de l'autre.
    nextEpisode: '<path d="M6 5.2v13.6L16.4 12z" fill="currentColor"/><path d="M18.6 5.4v13.2"/>',
    prevEpisode: '<path d="M18 5.2v13.6L7.6 12z" fill="currentColor"/><path d="M5.4 5.4v13.2"/>',
    chapters: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h10"/><circle cx="18" cy="18" r="2" fill="currentColor"/>',
    pip: '<rect x="2.5" y="4.5" width="19" height="15" rx="2.2"/><rect x="11.5" y="11" width="8" height="6.5" rx="1.2" fill="currentColor"/>',
    folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    openFile: '<path d="M14 3.5H6.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V9z"/><path d="M14 3.5V9h5.5"/><path d="m10 12 4.5 2.7L10 17.4z" fill="currentColor"/>',
    server: '<rect x="3" y="4" width="18" height="6" rx="1.8"/><rect x="3" y="14" width="18" height="6" rx="1.8"/><circle cx="7" cy="7" r="1" fill="currentColor"/><circle cx="7" cy="17" r="1" fill="currentColor"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    play: '<path d="M7.5 4.8v14.4L19 12z" fill="currentColor"/>',
    pause: '<rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="currentColor"/><rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="currentColor"/>',
    back: '<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>',
    audio: '<path d="M12 3v18"/><path d="M8 7v10"/><path d="M4 10v4"/><path d="M16 7v10"/><path d="M20 10v4"/>',
    cast: '<path d="M3 9.5V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5.5"/><path d="M3 13a8 8 0 0 1 8 8"/><path d="M3 17a4 4 0 0 1 4 4"/><path d="M3.5 20.5h.01"/>',
    textStyle: '<path d="M3 19 8.5 5l5.5 14"/><path d="M5.2 14h6.6"/><circle cx="18" cy="15.6" r="2.9"/><path d="M20.9 12.5V19"/>',
    subtitles: '<rect x="2.5" y="5" width="19" height="14" rx="2.2"/><path d="M6.5 12h5"/><path d="M14 12h3.5"/><path d="M6.5 15.5h7.5"/><path d="M16.5 15.5h1"/>',
    volume: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a8.5 8.5 0 0 1 0 12"/>',
    mute: '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m21 9-6 6"/><path d="m15 9 6 6"/>',
    fullscreen: '<path d="M8 3.5H3.5V8"/><path d="M16 3.5h4.5V8"/><path d="M8 20.5H3.5V16"/><path d="M16 20.5h4.5V16"/>',
    exitFullscreen: '<path d="M3.5 8H8V3.5"/><path d="M20.5 8H16V3.5"/><path d="M3.5 16H8v4.5"/><path d="M20.5 16H16v4.5"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4v4.5H15"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6.5 7 7.5 19.5h9L17.5 7"/>',
    check: '<path d="m5 12.5 4.5 4.5 9.5-9.5"/>',
    star: '<path d="m12 4 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z"/>',
    external: '<path d="M14 4.5h5.5V10"/><path d="m19.5 4.5-9 9"/><path d="M17.5 14v4a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18V8A1.5 1.5 0 0 1 6 6.5h4"/>',
    journal: '<path d="M5.5 4.5A1.5 1.5 0 0 1 7 3h11.5v15H7a1.5 1.5 0 0 0-1.5 1.5z"/><path d="M5.5 19.5A1.5 1.5 0 0 0 7 21h11.5v-3"/><path d="m9.5 10 2 2 3.5-3.5"/>',
    // Le film préparé en 60 i/s (prepare60.js) : des traits de mouvement et une flèche.
    fluid: '<path d="M3 8h9"/><path d="M5 12h11"/><path d="M3 16h9"/><path d="m16 8 4 4-4 4"/>',
    sparkles: '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
    airplay: '<path d="M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1"/><polygon points="12 15 17 21 7 21 12 15" fill="currentColor"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.9 4.9 1.4 1.4"/><path d="m17.7 17.7 1.4 1.4"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.3 17.7-1.4 1.4"/><path d="m19.1 4.9-1.4 1.4"/>',
    quality: '<rect x="2.5" y="5" width="19" height="14" rx="2.4"/><path d="M7 9.5v5"/><path d="M10.5 9.5v5"/><path d="M7 12h3.5"/><path d="M14 9.5h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-2z"/>',
    aspect: '<rect x="2.5" y="5" width="19" height="14" rx="2.2"/><path d="M6 10V8h2"/><path d="M18 10V8h-2"/><path d="M6 14v2h2"/><path d="M18 14v2h-2"/>',
    rewind: '<polygon points="11 19 2 12 11 5 11 19" fill="currentColor"/><polygon points="22 19 13 12 22 5 22 19" fill="currentColor"/>',
    fastForward: '<polygon points="13 19 22 12 13 5 13 19" fill="currentColor"/><polygon points="2 19 11 12 2 5 2 19" fill="currentColor"/>',
    shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
    folderAdd: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 10.8v5M9.5 13.3h5"/>',
    eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.7 3.2M6.3 7.8A17 17 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.4 9.4 0 0 0 4-.9M9.9 10a3 3 0 0 0 4.1 4.2"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="1" fill="currentColor"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.6" fill="currentColor"/>',
    restart: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>',
    // Les sauts de 10 s au centre de l'image sur téléphone : une flèche ronde, le nombre dedans.
    back10: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/><text x="12.2" y="14.7" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="7.2" font-weight="700" fill="currentColor" stroke="none">10</text>',
    fwd10: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/><text x="11.8" y="14.7" text-anchor="middle" font-family="Inter, system-ui, sans-serif" font-size="7.2" font-weight="700" fill="currentColor" stroke="none">10</text>',
    // Le menu « Plus » des navigations en haut et en rail ; sa flèche.
    more: '<circle cx="5.5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    chevronDown: '<path d="m6.5 9.5 5.5 5.5 5.5-5.5"/>',
    // L'activité des amis (friends-video.js), les mêmes que dans Kaona Music.
    together: '<circle cx="8.5" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M2.5 19c.9-3 3.1-4.5 6-4.5s5.1 1.5 6 4.5"/><path d="M16.5 15c2.3 0 4 1.2 5 3.5"/>',
    close: '<path d="m6.5 6.5 11 11"/><path d="m17.5 6.5-11 11"/>',
    // L'Atelier (atelier.js) : une clé plate, trait fin.
    tools: '<path d="M14.7 6.3a4 4 0 0 0 5 5l-8.6 8.6a2.1 2.1 0 0 1-3-3z"/><path d="M14.7 6.3 17.5 3.5a4 4 0 0 1 3 3l-2.8 2.8"/>',
};

export function icon(name, { size = 18, cls = 'icon' } = {}) {
    const d = PATHS[name];
    if (!d) return null;
    const span = document.createElement('span');
    span.className = cls;
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    return span;
}
