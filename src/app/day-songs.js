// A day of the journal (day-sheet.js), what « Tout rejouer » plays: pure, tested in check-radio-keep.mjs.

/** The day's songs to play, in the order heard (Last.fm's and the radios'), each once. Pure. */
export function daySongs(day) {
    const all = [
        ...((day && day.tracks) || []).map((x) => ({ ...x, from: 'lastfm' })),
        ...((day && day.radios) || []).filter((x) => x.artist).map((x) => ({ ...x, from: 'radio' })),
    ].filter((x) => x && x.title).sort((a, b) => (a.at || 0) - (b.at || 0));
    const seen = new Set();
    return all.filter((x) => { const k = String(x.artist || '').toLowerCase() + '|' + String(x.title).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

