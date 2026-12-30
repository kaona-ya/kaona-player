// An album's tags corrected in Kaona (Lucas, 21 Nov.: « pas mal d'albums avec artistes inconnus […] corriger ces
// erreurs d'assignement d'artistes […] le bon artiste et le bon titre d'album », and covers missing): its title, its
// artist and its cover, kept in the settings, never written to the server or the files: the names in
// `albums:edits` (synced with the Kaolu Account), the covers in `albums:covers` (on this device: a picture is too heavy
// for a synced value, 16 KB). The library shows the album, and its songs, with them (library.js `sortedAlbums`,
// `getTrackSync`). Pure.

export const EDITS_KEY = 'albums:edits';
export const COVERS_KEY = 'albums:covers';
/** The albums taken off the page Albums (views.js viewAlbums): keys `album:<id>`. */
export const HIDDEN_KEY = 'albums:hidden';
export const UNKNOWN_ARTIST = 'Artiste inconnu';

const text = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
/** A cover he chose: a picture as a data: address (no SVG: it could carry a script), up to 600 KB. */
export const safeCover = (v) => (typeof v === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(v) && v.length <= 600 * 1024 ? v : '');

/** What is kept for an album, made safe: { title?, artist?, cover? }, or null when nothing is left. */
export function safeEdit(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const out = {};
    const title = text(raw.title, 200);
    const artist = text(raw.artist, 200);
    const cover = safeCover(raw.cover);
    if (title) out.title = title;
    if (artist) out.artist = artist;
    if (cover) out.cover = cover;
    return Object.keys(out).length ? out : null;
}

/** All the edits kept, made safe: a Map album id → edit. `names`: id → { title, artist }; `covers`: id → data:. */
export function readEdits(names, covers = null) {
    const map = new Map();
    const add = (id, e) => { const s = safeEdit({ ...(map.get(id) || {}), ...e }); if (id && s) map.set(id, s); };
    if (names && typeof names === 'object') for (const [id, e] of Object.entries(names).slice(0, 5000)) add(id, e && typeof e === 'object' ? { title: e.title, artist: e.artist } : {});
    if (covers && typeof covers === 'object') for (const [id, c] of Object.entries(covers).slice(0, 2000)) add(id, { cover: c });
    return map;
}

/**
 * The edit to keep after he saved the form: only what differs from the album as its source gives it (`orig`:
 * { title, artist }). A field put back as it was is no edit. `cover`: undefined keeps the one kept, '' removes it.
 */
export function editFrom(orig, form, kept = null) {
    const o = orig || {};
    const title = text(form && form.title, 200);
    const artist = text(form && form.artist, 200);
    const cover = form && form.cover !== undefined ? safeCover(form.cover) : (kept && kept.cover) || '';
    return safeEdit({
        title: title && title !== o.title ? title : '',
        artist: artist && artist !== o.artist ? artist : '',
        cover,
    });
}

/** The album with its edit: a copy (the source's own title and artist kept in `orig`), or the album itself. */
export function editedAlbum(a, edit, artistId) {
    if (!a || !edit) return a;
    const artist = edit.artist || a.artist;
    return {
        ...a,
        title: edit.title || a.title,
        artist,
        artistKey: edit.artist && typeof artistId === 'function' ? artistId(artist) : a.artistKey,
        cover: edit.cover || a.cover,
        orig: { title: a.title, artist: a.artist, cover: a.cover },
        edited: true,
    };
}

/**
 * A song of an edited album: the album's new title, and its new artist where the song had none of its own (no
 * artist, or the album's old one: a guest on one song keeps his name). `origArtist`: the album's artist as the
 * source gives it.
 */
export function editedTrack(t, edit, origArtist = '', artistId = null) {
    if (!t || !edit) return t;
    const out = { ...t };
    if (edit.title) out.album = edit.title;
    if (edit.artist) {
        const own = String(t.artist || '').trim();
        if (!own || own === UNKNOWN_ARTIST || (origArtist && own === origArtist)) out.artist = edit.artist;
        if (t.albumArtist !== undefined || own === UNKNOWN_ARTIST) out.albumArtist = edit.artist;
        // Its artist's link leads to the new artist's page (library.js: the key of the album artist, or the artist).
        if (typeof artistId === 'function' && t.artistKey !== undefined) out.artistKey = artistId(out.albumArtist || out.artist);
    }
    // The cover he chose is the album's: its songs' too (theirs is the album's, often missing as well).
    if (edit.cover) out.cover = edit.cover;
    return out;
}
