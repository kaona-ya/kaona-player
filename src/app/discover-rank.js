// The scoring of Découvrir (discover.js), without the DOM or the network.

// "Hey Jude (Remastered 2009)" and "hey jude" are the same song for this purpose.
export function songKey(artist, title) {
    const norm = (s) => String(s || '').toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/\s*[([].*?(feat|ft\.|with|remaster|version|edit|mix|live|mono|stereo).*?[)\]]/g, '')
        .replace(/[^a-z0-9]+/g, ' ').trim();
    return norm(artist) + '|' + norm(title);
}
export const artistKey = (artist) => songKey(artist, '').slice(0, -1);

// neighbours: [{ user_name, similarity, label? }] (label: the name shown, when
// user_name is a key such as « lastfm:name »)
// theirs: { user_name: [{ track_name, artist_name, listen_count, ... }] }
// known: Set of songKey the user already played; knownArtists: Set of artistKey.
// Each song scores the sum, over the neighbours who play it, of their
// similarity times the square root of its share of their top listen count.
export function rankDiscoveries({ neighbours, theirs, known, knownArtists = new Set(), limit = 60 }) {
    const songs = new Map();
    for (const n of neighbours) {
        const recs = theirs[n.user_name] || [];
        const top = Math.max(1, ...recs.map((r) => r.listen_count || 0));
        for (const r of recs) {
            const key = songKey(r.artist_name, r.track_name);
            if (known.has(key)) continue;
            let s = songs.get(key);
            if (!s) {
                s = {
                    key, title: r.track_name, artist: r.artist_name, release: r.release_name || '',
                    cover: r.caa_release_mbid && r.caa_id ? `https://coverartarchive.org/release/${r.caa_release_mbid}/${r.caa_id}-250.jpg` : '',
                    mbid: r.recording_mbid || '', score: 0, listens: 0, by: [],
                    newArtist: !knownArtists.has(artistKey(r.artist_name)),
                };
                songs.set(key, s);
            }
            s.score += (n.similarity || 0) * Math.sqrt((r.listen_count || 0) / top);
            s.listens += r.listen_count || 0;
            s.by.push(n.label || n.user_name);
        }
    }
    return [...songs.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}
