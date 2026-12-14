// The last song known of each Last.fm friend (friends-panel.js). Lucas, 26 Nov., on the 0.2.54-17: the panel
// listed his Last.fm friends with nothing in their rows. Last.fm answered every user.getRecentTracks with
// « Operation failed » (from 22:42 UTC on 25 Nov.), kaona-api gave each friend `track: null`, and the panel drew
// names only. Each friend's last song read is kept on this device: when an answer has none for him, the kept
// one is shown, never as « en cours » (it is not known to be), with its own time. Pure, tested in
// scripts/check-friends-last.mjs.
//
//   withKnownTracks(friends, kept, { now, maxAgeMs })
//     friends: kaona-api's /v1/lastfm/friends `friends` ([{ name, track | null, … }])
//     kept:    { [lower-case name]: { title, artist, album, cover, at } } (as stored), or anything else
//   -> { friends (each one with his song, the kept one when the answer had none), kept (to store again) }

export const FRIENDS_LAST_KEY = 'kaona:lfFriendsLast';
export const FRIENDS_LAST_MAX_AGE_MS = 60 * 24 * 3600 * 1000;
const KEPT_MAX = 200;

const clean = (tr) => ({
    title: String(tr.title || ''), artist: String(tr.artist || ''), album: String(tr.album || ''),
    cover: String(tr.cover || ''), at: Number(tr.at) || 0,
});

export function withKnownTracks(friends, kept, { now = Date.now(), maxAgeMs = FRIENDS_LAST_MAX_AGE_MS } = {}) {
    const list = Array.isArray(friends) ? friends : [];
    const was = kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    const next = {};
    for (const [k, v] of Object.entries(was)) {
        if (v && typeof v === 'object' && v.title && Number(v.at) > 0 && now - Number(v.at) < maxAgeMs) next[k] = clean(v);
    }
    const out = list.map((f) => {
        if (!f || !f.name) return f;
        const k = String(f.name).toLowerCase();
        const tr = f.track;
        if (tr && tr.title) {
            // A song playing now is kept with the time it was seen playing: later, « il y a … » from then.
            if (!tr.stale) next[k] = clean({ ...tr, at: Number(tr.at) || now });
            return f;
        }
        const old = next[k];
        return old ? { ...f, track: { ...old, live: false, stale: true } } : f;
    });
    // The newest ones when there are too many (friends gone from his list fall out).
    const keys = Object.keys(next);
    if (keys.length > KEPT_MAX) {
        keys.sort((a, b) => next[b].at - next[a].at);
        for (const k of keys.slice(KEPT_MAX)) delete next[k];
    }
    return { friends: out, kept: next };
}
