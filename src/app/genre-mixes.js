// The genres of « Pour toi » (Lucas, 13 Nov.: « Shoegaze mix, Alternative mix, Ambience mix, Electronic
// mix, Garage mix, Breakcore mix, Hip hop mix, etc. Bref, je te laisse être créatif »). A family gathers
// the tags its albums and songs carry (Jellyfin, Subsonic, the files, SoundCloud), so « Shoegaze » takes
// « Shoegazing » and « Nugaze »; an album can be in two. His own genres come first when his library
// has them, then the others it has most of. Pure: radio.js makes the mixes, views.js shows the cards.

export const FAMILIES = [
    { slug: 'shoegaze', label: 'Shoegaze', terms: ['shoegaze', 'shoegazing', 'nugaze', 'blackgaze', 'gaze'] },
    { slug: 'alternative', label: 'Alternative', terms: ['alternative', 'alt rock', 'alt-rock', 'alternative rock', 'indie rock', 'grunge', 'noise rock'] },
    { slug: 'ambient', label: 'Ambient', terms: ['ambient', 'dark ambient', 'drone', 'new age', 'field recording', 'soundscape'] },
    { slug: 'electronic', label: 'Electronic', terms: ['electronic', 'electronica', 'electro', 'idm', 'house', 'techno', 'edm', 'trance', 'downtempo', 'synthwave'] },
    { slug: 'garage', label: 'Garage', terms: ['garage', 'uk garage', '2-step', '2 step', 'speed garage', 'bassline', 'future garage'] },
    { slug: 'breakcore', label: 'Breakcore', terms: ['breakcore', 'jungle', 'drum and bass', 'drum & bass', "drum'n'bass", 'dnb', 'drill and bass', 'breakbeat', 'footwork'] },
    { slug: 'hiphop', label: 'Hip-Hop', terms: ['hip hop', 'hip-hop', 'hiphop', 'rap', 'trap', 'boom bap', 'cloud rap', 'drill'] },
    { slug: 'dreampop', label: 'Dream Pop', terms: ['dream pop', 'dreampop', 'ethereal', 'ethereal wave'] },
    { slug: 'postpunk', label: 'Post-Punk', terms: ['post-punk', 'post punk', 'darkwave', 'coldwave', 'new wave', 'gothic rock'] },
    { slug: 'hyperpop', label: 'Hyperpop', terms: ['hyperpop', 'digicore', 'glitchcore', 'pc music', 'bubblegum bass'] },
    { slug: 'indiepop', label: 'Indie Pop', terms: ['indie pop', 'indie-pop', 'bedroom pop', 'twee', 'jangle pop'] },
    { slug: 'lofi', label: 'Lo-Fi', terms: ['lo-fi', 'lofi', 'lo fi', 'chillhop', 'chillwave'] },
    { slug: 'rnb', label: 'R&B Soul', terms: ['r&b', 'rnb', 'rhythm and blues', 'soul', 'neo soul', 'neo-soul'] },
    { slug: 'jazz', label: 'Jazz', terms: ['jazz', 'nu jazz', 'jazz fusion', 'jazz-funk'] },
    { slug: 'punk', label: 'Punk & Emo', terms: ['punk', 'hardcore', 'emo', 'screamo', 'midwest emo', 'pop punk'] },
    { slug: 'metal', label: 'Metal', terms: ['metal', 'black metal', 'doom metal', 'sludge', 'metalcore', 'post-metal'] },
    { slug: 'postrock', label: 'Post-Rock', terms: ['post-rock', 'post rock', 'math rock', 'slowcore'] },
    { slug: 'experimental', label: 'Experimental', terms: ['experimental', 'avant-garde', 'noise', 'glitch', 'musique concrète'] },
    { slug: 'pop', label: 'Pop', terms: ['pop', 'synthpop', 'synth-pop', 'electropop', 'art pop'] },
    { slug: 'folk', label: 'Folk', terms: ['folk', 'indie folk', 'singer-songwriter', 'acoustic', 'americana'] },
    { slug: 'classical', label: 'Classical', terms: ['classical', 'classique', 'orchestral', 'neoclassical', 'modern classical', 'piano'] },
    { slug: 'chanson', label: 'Chanson', terms: ['chanson', 'chanson française', 'variété française', 'french pop', 'pop française'] },
];

/** The genres Lucas named, first when his library has them. */
export const FAVORITES = ['shoegaze', 'alternative', 'ambient', 'electronic', 'garage', 'breakcore', 'hiphop'];

const bySlug = new Map(FAMILIES.map((f) => [f.slug, f]));
export const familyOf = (slug) => bySlug.get(String(slug || '')) || null;

/** A tag as compared: lower case, without accents, its separators as spaces. */
export function foldTag(tag) {
    return String(tag || '')
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[_/|;,]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// A term is in a tag as words of it: « rap » is in « cloud rap » and « rap français », not in « trap »
// nor « rapcore »; « punk » is in « post-punk » (a hyphen ends a word).
function hasTerm(tag, term) {
    const t = foldTag(term);
    if (!t) return false;
    if (tag === t) return true;
    const esc = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[\\s-])${esc}($|[\\s-])`).test(tag);
}

/** The families of one tag (« Alternative Rock » → alternative; « Dream Pop » → dreampop and pop). */
export function tagFamilies(tag) {
    const f = foldTag(tag);
    if (!f) return [];
    return FAMILIES.filter((fam) => fam.terms.some((term) => hasTerm(f, term))).map((fam) => fam.slug);
}

/** The families of an album: its genres, or its songs' genre. */
export function albumFamilies(album) {
    const tags = Array.isArray(album && album.genres) && album.genres.length ? album.genres : (album && album.genre ? [album.genre] : []);
    const out = new Set();
    for (const tag of tags) for (const slug of tagFamilies(tag)) out.add(slug);
    return [...out];
}

/**
 * The genre mixes to show: his own first (FAVORITES, in their order), then the others his library
 * has most of; a family needs `min` albums. At most `max`.
 */
export function genreChoices(albums, { min = 3, max = 8 } = {}) {
    const counts = new Map();
    for (const a of albums || []) for (const slug of albumFamilies(a)) counts.set(slug, (counts.get(slug) || 0) + 1);
    const enough = (slug) => (counts.get(slug) || 0) >= min;
    const mine = FAVORITES.filter(enough);
    const others = [...counts.keys()].filter((s) => enough(s) && !FAVORITES.includes(s)).sort((x, y) => counts.get(y) - counts.get(x) || x.localeCompare(y));
    return [...mine, ...others].slice(0, max).map((slug) => ({ ...familyOf(slug), albums: counts.get(slug) }));
}

/** The colours of a family's card (mobile.css, .mix-art--genre-0 to 7). */
export const genreArt = (slug) => {
    const i = FAMILIES.findIndex((f) => f.slug === slug);
    // Anything else (an artist's mix): colours of its own, always the same.
    return 'genre-' + ((i >= 0 ? i : [...String(slug)].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7)) % 8);
};

/** Whether an album belongs to a family. */
export function albumInFamily(album, slug) {
    return albumFamilies(album).includes(slug);
}
