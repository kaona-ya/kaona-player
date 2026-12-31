// Line icons for the sidebar and the menus: one stroke, one size, drawn in
// the text's colour (no emoji, no font symbol that each system draws its way).

const PATHS = {
    home: '<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
    discover: '<circle cx="12" cy="12" r="8.5"/><path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1z"/>',
    albums: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.4"/><path d="M12 3.5a8.5 8.5 0 0 1 8.5 8.5"/>',
    artists: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5c1.3-3.9 4.2-5.8 7.5-5.8s6.2 1.9 7.5 5.8"/>',
    tracks: '<path d="M9 17.5V5.5l10-2v12"/><circle cx="6.6" cy="17.5" r="2.4"/><circle cx="16.6" cy="15.5" r="2.4"/>',
    liked: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z"/>',
    recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    // « Prochainement » (upcoming-view.js).
    calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17"/><path d="M8 3v4"/><path d="M16 3v4"/><path d="M8 14h2.5"/>',
    // A song's radios kept (Lucas, 7 nov.: no 📻 emoji).
    radio: '<circle cx="12" cy="12" r="1.8"/><path d="M8.3 8.3a5.2 5.2 0 0 0 0 7.4M15.7 8.3a5.2 5.2 0 0 1 0 7.4M5.5 5.5a9.2 9.2 0 0 0 0 13M18.5 5.5a9.2 9.2 0 0 1 0 13"/>',
    stats: '<path d="M5 20v-7"/><path d="M10 20V5"/><path d="M15 20v-9"/><path d="M20 20V9"/>',
    // The album journal (album-journal-view.js): a notebook with a star.
    journal: '<path d="M6.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v15.5H7.5a2 2 0 0 1-2-2v-14a1 1 0 0 1 1-1z"/><path d="M5.5 18.5a2 2 0 0 1 2-2H19"/><path d="m12.3 6.8 1.1 2.2 2.4.3-1.8 1.7.5 2.4-2.2-1.2-2.2 1.2.5-2.4-1.8-1.7 2.4-.3z"/>',
    // Concerts near him (concerts-view.js): a ticket, notched on both sides.
    // The Bibliothèque's « Sources » and « Masqués » (views.js; Lucas, 21 Nov.: the ☁ and ⦸ glyphs sat off centre).
    cloud: '<path d="M7.5 18.5h9.8a3.7 3.7 0 0 0 .6-7.35A5.6 5.6 0 0 0 7.1 9.9a4.3 4.3 0 0 0 .4 8.6z"/>',
    hidden: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.6 3.2M6.6 7.6A16.6 16.6 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.6 9.6 0 0 0 4.1-.9"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/>',
    ticket: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5v2.3a2.2 2.2 0 0 0 0 4.4v2.3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5v-2.3a2.2 2.2 0 0 0 0-4.4z"/><path d="M14.5 6.5v1.8M14.5 11.1v1.8M14.5 15.7v1.8"/>',
    devices: '<rect x="2.5" y="4.5" width="13" height="9.5" rx="1.6"/><path d="M1.8 18h15"/><rect x="18" y="8" width="4" height="12" rx="1.2"/>',
    offline: '<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>',
    queue: '<path d="M4 6h12"/><path d="M4 11h12"/><path d="M4 16h7"/><path d="M18.5 9.5v7.5"/><circle cx="16.4" cy="17" r="2.1"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    playlist: '<path d="M4 6h11"/><path d="M4 11h11"/><path d="M4 16h6"/><path d="M15 18.5v-6l5-1.2"/><circle cx="13" cy="18.5" r="2"/>',
    // A file with a note: « Ouvrir un fichier » of the sidebar (as Kaona Video's).
    folderAdd: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/><path d="M12 10.8v5M9.5 13.3h5"/>',
    openFile: '<path d="M14 3.5H6.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V9z"/><path d="M14 3.5V9h5.5"/><path d="M11 17.2v-5.4l3.5-.8"/><circle cx="9.6" cy="17.2" r="1.4"/>',
    folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
    speaker: '<rect x="6" y="2.8" width="12" height="18.4" rx="2"/><circle cx="12" cy="14" r="3.3"/><circle cx="12" cy="7" r="1"/>',
    phone: '<rect x="7" y="2.8" width="10" height="18.4" rx="2"/><path d="M11 18h2"/>',
    laptop: '<rect x="4" y="5" width="16" height="10.5" rx="1.6"/><path d="M2.5 19h19"/>',
    prev: '<path d="M6 5v14"/><path d="M18.5 5.5 9 12l9.5 6.5z" fill="currentColor"/>',
    next: '<path d="M18 5v14"/><path d="M5.5 5.5 15 12l-9.5 6.5z" fill="currentColor"/>',
    play: '<path d="M7.5 4.8v14.4L19 12z" fill="currentColor"/>',
    pause: '<rect x="6.5" y="5" width="3.6" height="14" rx="1" fill="currentColor"/><rect x="13.9" y="5" width="3.6" height="14" rx="1" fill="currentColor"/>',
    listenHere: '<path d="M12 3.5v10"/><path d="m7.5 9 4.5 4.5L16.5 9"/><rect x="4" y="16" width="16" height="4.5" rx="1.4"/>',
    send: '<path d="M4 12h11"/><path d="m11 7 5 5-5 5"/><rect x="18" y="5" width="3" height="14" rx="1"/>',
    output: '<rect x="2.5" y="5.5" width="13" height="9.5" rx="1.5"/><path d="M6 19h6"/><path d="M9 15v4"/><rect x="17" y="8" width="4.5" height="11" rx="1.2"/><circle cx="19.25" cy="15.8" r="1.1"/>',
    shuffle: '<path d="M16 4h4v4"/><path d="M4 20 20 4"/><path d="M20 16v4h-4"/><path d="m14.5 14.5 5.5 5.5"/><path d="M4 4l5 5"/>',
    refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4v4.5H15"/>',
    download: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v8"/><path d="m8.5 12 3.5 3.5 3.5-3.5"/>',
    downloaded: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
    // « Plus comme ça » / « moins comme ça » (feedback.js), as on the phone's now playing screen.
    more: '<path d="M7 11v9H4v-9h3zM7 11l4-7c1.4 0 2.3 1 2 2.4L12.4 10H19c1.2 0 2 1.1 1.7 2.2l-1.8 6.3c-.2.9-1 1.5-1.9 1.5H7"/>',
    less: '<path d="M17 13V4h3v9h-3zM17 13l-4 7c-1.4 0-2.3-1-2-2.4l.6-3.6H5c-1.2 0-2-1.1-1.7-2.2l1.8-6.3C5.3 4.6 6.1 4 7 4h10"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5S9.6 5.9 12 3.5z"/>',
    // A song's sheet and the queue on a phone (Lucas, 13 nov.: rows with a
    // line icon, no ↳ ≡ ⚖ ℹ glyph that each system draws its way).
    playNext: '<path d="M4 6h10"/><path d="M4 11h6"/><path d="M4 16h6"/><path d="M14.5 10.5v8l6-4z" fill="currentColor"/>',
    queueAdd: '<path d="M4 6h12"/><path d="M4 11h12"/><path d="M4 16h7"/><path d="M18 13.5v7"/><path d="M14.5 17h7"/>',
    playlistAdd: '<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M6.5 6h11"/><path d="M9 3.5h6"/><path d="M12 12v5"/><path d="M9.5 14.5h5"/>',
    sparkle: '<path d="M12 3.5c.6 4.7 3.3 7.4 8 8-4.7.6-7.4 3.3-8 8-.6-4.7-3.3-7.4-8-8 4.7-.6 7.4-3.3 8-8z"/>',
    nope: '<circle cx="12" cy="12" r="8.5"/><path d="m6 6 12 12"/>',
    replace: '<path d="M4 8h14"/><path d="m14.5 4.5 3.5 3.5-3.5 3.5"/><path d="M20 16H6"/><path d="M9.5 12.5 6 16l3.5 3.5"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><path d="M12 7.6v.1"/>',
    dedupe: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 5.2A1.7 1.7 0 0 0 13.8 4H6a2 2 0 0 0-2 2v7.8a1.7 1.7 0 0 0 1.2 1.7"/><path d="M11.5 14.25h5.5"/>',
    trash: '<path d="M4.5 6.5h15"/><path d="M9.5 6.5V4h5v2.5"/><path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.9h5.4a2 2 0 0 0 2-1.9l.8-12"/><path d="M10 10.5v6"/><path d="M14 10.5v6"/>',
    minus: '<circle cx="12" cy="12" r="8.5"/><path d="M8 12h8"/>',
    lyrics: '<path d="M4 6h16"/><path d="M4 11h16"/><path d="M4 16h9"/>',
    select: '<circle cx="12" cy="12" r="8.5"/><path d="m8.2 12.3 2.6 2.6 5-5.6"/>',
    sliders: '<path d="M6 4v7M6 16v4M12 4v3M12 12v8M18 4v9M18 18v2"/><circle cx="6" cy="13.5" r="2.3"/><circle cx="12" cy="9.5" r="2.3"/><circle cx="18" cy="15.5" r="2.3"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
    // A runner: « Suivre ma foulée » (stride.js).
    stride: '<circle cx="15.2" cy="4.6" r="1.9"/><path d="M7.5 10.2l3.6-2.2 3.2 1.4 1.7 3 3 .8"/><path d="M12.6 8.6l-1.9 5 3.5 2.7-.8 4.7"/><path d="M10.4 14.4l-1.8 2.7-3.8.2"/>',
    backdrop: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17"/><path d="M12 8h7.5"/><path d="M12 12h8.5"/><path d="M12 16h7.5"/>',
    // Jam Kaona (jam-view.js): a QR code's three corners and a few squares.
    jam: '<rect x="3.5" y="3.5" width="6" height="6" rx="1.2"/><rect x="14.5" y="3.5" width="6" height="6" rx="1.2"/><rect x="3.5" y="14.5" width="6" height="6" rx="1.2"/><path d="M14.5 14.5h2.4v2.4h-2.4zM18.1 18.1h2.4v2.4h-2.4zM14.5 20.5h1.2M20.5 14.5v1.2"/>',
    // Two circles that overlap (Blend), a bell (an artist's new releases), a person with a plus (follow), a pencil.
    blend: '<circle cx="9" cy="12" r="5.5"/><circle cx="15" cy="12" r="5.5"/>',
    bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    bellOn: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" fill="currentColor"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    // A person alone (the Profil entry, 27 Nov.).
    user: '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1-3.6 3.9-5.6 7.5-5.6s6.5 2 7.5 5.6"/>',
    follow: '<circle cx="10" cy="8.5" r="3.5"/><path d="M3.5 19.5c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5"/><path d="M19 8v6M16 11h6"/>',
    following: '<circle cx="10" cy="8.5" r="3.5"/><path d="M3.5 19.5c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5"/><path d="M16 11l2 2 4-4"/>',
    pencil: '<path d="M4 20l1-4 11-11 3 3-11 11z"/><path d="M14 7l3 3"/>',
    likedOn: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.1 4.1 0 0 1 12 7.4a4.1 4.1 0 0 1 7.5 2.4C19.5 15.4 12 20 12 20z" fill="currentColor"/>',
    together: '<circle cx="8.5" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M2.5 19c.9-3 3.1-4.5 6-4.5s5.1 1.5 6 4.5"/><path d="M16.5 15c2.3 0 4 1.2 5 3.5"/>',
    share: '<path d="M12 15V4"/><path d="m8 7.5 4-4 4 4"/><path d="M6 11.5v7a1.5 1.5 0 0 0 1.5 1.5h9a1.5 1.5 0 0 0 1.5-1.5v-7"/>',
    up: '<path d="m6 14.5 6-6 6 6"/>',
    down: '<path d="m6 9.5 6 6 6-6"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    youtube: '<rect x="2.8" y="5.6" width="18.4" height="12.8" rx="4"/><path d="M10.2 9.2v5.6l4.7-2.8z"/>',
    reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.6-5.7L4.5 8.6"/><path d="M4.5 4.2v4.4h4.4"/>',
    close: '<path d="m6.5 6.5 11 11"/><path d="m17.5 6.5-11 11"/>',
    pin: '<path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 13v7"/>',
    plus: '<path d="M12 5.5v13"/><path d="M5.5 12h13"/>',
    film: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 5v14M16 5v14M4 9.5h4M16 9.5h4M4 14.5h4M16 14.5h4"/>',
    grip: '<path d="M5 9h14"/><path d="M5 12.5h14"/><path d="M5 16h14"/>',
    // What plays, in the queue: three bars of a level meter.
    playing: '<path d="M6 19v-7"/><path d="M12 19V6"/><path d="M18 19v-10"/>',
    // « ⋯ » and « ☆ », drawn: the same dots and the same star on every system.
    dots: '<circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
    star: '<path d="m12 4 2.5 5.1 5.6.8-4 4 .9 5.6-5-2.7-5 2.7.9-5.6-4-4 5.6-.8z"/>',
    // Fewer or more covers a row, and a grid's two views (playlists-page.js).
    plusSign: '<path d="M12 6v12"/><path d="M6 12h12"/>',
    minusSign: '<path d="M6 12h12"/>',
    gridView: '<rect x="4.5" y="4.5" width="6" height="6" rx="1.6"/><rect x="13.5" y="4.5" width="6" height="6" rx="1.6"/><rect x="4.5" y="13.5" width="6" height="6" rx="1.6"/><rect x="13.5" y="13.5" width="6" height="6" rx="1.6"/>',
    listView: '<path d="M9.5 6.5h10"/><path d="M9.5 12h10"/><path d="M9.5 17.5h10"/><path d="M4.6 6.5h.8"/><path d="M4.6 12h.8"/><path d="M4.6 17.5h.8"/>',
    // A drawn tick (Lucas: never the U+2713 character).
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
    // The playlists' side bar, to open (playlists-sidebar.js): a panel on the left, an arrow coming out of it.
    sidebarOpen: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/><path d="m13.5 9.5 2.5 2.5-2.5 2.5"/>',
    // The side bar, to fold (look-uppwind.js): the same panel, the arrow going back into it.
    sidebarClose: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9 4.5v15"/><path d="m16 9.5-2.5 2.5 2.5 2.5"/>',
};

/// An icon as an element (null for an unknown name, so a text symbol shows instead).
export function icon(name, { size = 18, cls = 'icon' } = {}) {
    const d = PATHS[name];
    if (!d) return null;
    const span = document.createElement('span');
    span.className = cls;
    span.setAttribute('aria-hidden', 'true');
    span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    return span;
}

/// An icon as markup, for the menus' iconHtml (sized by the menu; the same stroke as icon()).
export const iconHtml = (name, size = 18) => (PATHS[name] ? `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>` : '');

export const hasIcon = (name) => Object.prototype.hasOwnProperty.call(PATHS, name);
/// An icon's drawing alone, for an <svg> of the caller's (the phone's tab bar).
export const iconPath = (name) => PATHS[name] || '';
