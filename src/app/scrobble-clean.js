// A song as Last.fm and ListenBrainz should hear it. SoundCloud titles are
// written by their uploaders: « Artiste - Titre [FREE DL] », a label posting
// « Artist - Title (Original Mix) », the uploader's name in the artist field.
// Sent as is, they pollute his history, and with it his Last.fm neighbours,
// similar artists and ListenBrainz recommendations. Other sources (Jellyfin,
// files, Spotify) carry real tags and go untouched.
//
//   cleanForScrobble({ artist, title, album, service, uploader }) → { artist, title, album }

// Promotional noise, in brackets or after a dash: never part of the song's name.
const PROMO = /\b(free\s*(dl|download)|download\s*(link|in\s*desc(ription)?)?|out\s*now|buy\s*=?\s*free|premiere|exclusive|clip\s*officiel|official\s*(video|audio)|hq|hd|320\s*kbps|bandcamp|soundcloud\s*exclusive|support\s*on|link\s*in\s*bio)\b/i;
// Version words that belong to the song (a remix is another track for Last.fm).
const VERSION = /\b(remix|edit|bootleg|flip|vip|rework|cover|version|mix|dub|refix|re-?edit)\b/i;

const squeeze = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function stripPromo(title) {
    let s = String(title || '');
    // [FREE DL], (Out Now), 【FREE DOWNLOAD】, {Premiere}: bracketed promotional groups go.
    s = s.replace(/[([{【「『]([^()[\]{}【】「」『』]*)[)\]}】」』]/g, (all, inner) => (PROMO.test(inner) && !VERSION.test(inner) ? ' ' : all));
    // A trailing « | FREE DOWNLOAD » or « - Out now on X ».
    s = s.replace(/\s[|]\s.*$/, (all) => (PROMO.test(all) ? '' : all));
    s = s.replace(/\s[-–—]\s([^-–—]*)$/, (all, tail) => (PROMO.test(tail) && !VERSION.test(tail) ? '' : all));
    // A bare « FREE DL » left at the end.
    s = s.replace(/\s+(free\s*(dl|download))\s*$/i, '');
    return squeeze(s);
}

export function cleanForScrobble({ artist = '', title = '', album = '', service = '', uploader = '' } = {}) {
    const out = { artist: squeeze(artist), title: squeeze(title), album: squeeze(album) };
    if (service !== 'soundcloud') return out;
    let t = stripPromo(out.title);
    // « Artist - Title » in the title, posted by the artist or a label/channel:
    // the part before the dash is the artist, when the uploader is the field's
    // artist (SoundCloud fills it with the uploader) or the dash part names
    // someone else.
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
    if (m) {
        const before = squeeze(m[1]);
        const after = squeeze(m[2]);
        const up = squeeze(uploader || artist).toLowerCase();
        const fieldIsUploader = !artist || squeeze(artist).toLowerCase() === up;
        // Not « Title - Remix » nor a version tail: the dash splits artist and title.
        if (fieldIsUploader && before.length <= 80 && !VERSION.test(after.split(/[([]/)[0]) || (fieldIsUploader && /[([]/.test(after))) {
            out.artist = before;
            t = after;
        }
    }
    // « Original Mix » is the song itself (Last.fm has it without).
    t = t.replace(/\s*[([]original mix[)\]]\s*$/i, '').replace(/\s[-–—]\s*original mix\s*$/i, '');
    out.title = squeeze(t) || out.title;
    return out;
}
