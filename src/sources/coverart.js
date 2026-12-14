// Covers for local albums whose files carry none: MusicBrainz finds the
// release, the Cover Art Archive serves its front image. Both are open APIs
// with CORS; MusicBrainz asks for one request per second and a named client,
// so its searches go through the app's one MusicBrainz queue
// (musicbrainz.js), shared with the credits and the upcoming releases.
// Nothing is sent but the album and artist names.

import { sharedMusicBrainz, mbPhrase } from './musicbrainz.js';

const CAA = 'https://coverartarchive.org';

export function createCoverFinder({ fetchImpl, mb = null } = {}) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const brainz = mb || sharedMusicBrainz({ fetchImpl });

    async function searchRelease(artist, album) {
        const data = await brainz.search('release', `release:${mbPhrase(album)} AND artist:${mbPhrase(artist)}`, { limit: 5 });
        return ((data && data.releases) || []).filter((r) => r.score >= 80);
    }

    async function hasFront(path) {
        try {
            const res = await doFetch(`${CAA}${path}`, { method: 'HEAD', redirect: 'follow' });
            return res.ok;
        } catch { return false; }
    }

    // The front cover's url, or null when nobody has one.
    async function find({ artist, album }) {
        if (!artist || !album) return null;
        const releases = await searchRelease(artist, album);
        for (const r of releases) {
            if (await hasFront(`/release/${r.id}/front-500`)) return `${CAA}/release/${r.id}/front-500`;
            const rg = r['release-group'] && r['release-group'].id;
            if (rg && await hasFront(`/release-group/${rg}/front-500`)) return `${CAA}/release-group/${rg}/front-500`;
        }
        return null;
    }

    return { find };
}
