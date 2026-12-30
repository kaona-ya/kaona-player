// A seed's page of Découvrir (discover-page.js) from a wave of the sources
// (recommender.choices with `names`): pure, no DOM, so the checks read it.

import { LANE_ORDER } from './recommend.js';
import { deepSample, sampleKey } from './discover-sample.js';

const SHOWN_PER_LANE = 15; // cards per lane (top 8 + 7 drawn from ranks 9 to 50)
const LANES = LANE_ORDER.filter((k) => k !== 'radio');

/// The song a name stands for: his copy, SoundCloud's track, else its ghost.
export function idOfName(library, n) {
    if (n.own && library.getTrackSync(n.own)) return n.own;
    if (n.sc) return n.sc;
    const g = library.namedTrack ? library.namedTrack({ title: n.title, artist: n.artist }) : null;
    return g ? g.id : '';
}

/// One seed's page from a wave of the sources (recommender.choices with
/// `names`): per lane, the deep sample of its names (what was shown three days
/// unplayed, or played, hidden for a while), as ids; their cards and names.
export function entryOfWave({ library, seed, wave, shownView, day }) {
    const lanes = {};
    const why = {};
    const names = {};
    for (const key of LANES) {
        const all = (wave.names && wave.names[key]) || [];
        const fresh = shownView ? all.filter((n) => !shownView.hidden(n.key)) : all;
        // Shown before: lower (0.6 a time), the order of the rest kept.
        const ranked = shownView ? fresh.map((n, i) => ({ n, s: n.score * shownView.factor(n.key), i })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.n) : fresh;
        const picked = deepSample(ranked, sampleKey(day, seed.key));
        const ids = [];
        for (const n of picked.slice(0, SHOWN_PER_LANE)) {
            const id = idOfName(library, n);
            if (!id || ids.includes(id)) continue;
            ids.push(id);
            if (!names[id]) names[id] = { key: n.key, title: n.title, artist: n.artist, ...(n.own ? { own: true } : {}) };
            if (!why[id] && wave.nameWhy && wave.nameWhy[n.key]) why[id] = wave.nameWhy[n.key];
        }
        lanes[key] = ids;
    }
    return { key: seed.key, seed: { id: seed.id || '', title: seed.title, artist: seed.artist, cover: seed.cover || '' }, at: Date.now(), partial: !!(wave.counts && wave.counts.lbpeersPending), lanes, why, names, counts: wave.counts || {} };
}

// A source of a song's « why » (recommend.js) to the lane whose mark it gets.
const SOURCE_LANE = { soundcloud: 'soundcloud', lastfm: 'lastfm', lbsimilar: 'listenbrainz', listenbrainz: 'listenbrainz', deezer: 'deezer', deezerRelated: 'deezer', lbpeers: 'peers', neighbours: 'neighbours' };
export const laneOfSource = (s) => SOURCE_LANE[s] || '';

/// The lane a song of the crossed mix is marked with: the source that weighs
/// most in its « why », else 'mix'.
export function mainLaneOf(entry, id) {
    const w = entry && entry.why && entry.why[id];
    const top = ((w && w.parts) || []).slice().sort((a, b) => b.p - a.p)[0];
    return (top && laneOfSource(top.s)) || 'mix';
}

/// A seed's page as one list (Lucas, 18 Nov.: one vertical list, not a row
/// per source): round by round, the n-th song of each lane in `lanes` order
/// (the crossed mix first), each song once (`keyOf`, `skip`: keys left out,
/// the seed's). Each row { id, lane }: the lane its mark shows (its own, or
/// for the mix the source that weighs most). `keep`: the ids that may show.
/// Built at paint time: the pages kept by discover-cache.js need nothing new.
export function listOfEntry(entry, { lanes = LANES, keyOf = (id) => id, keep = () => true, skip = [] } = {}) {
    const per = lanes.map((k) => [k, ((entry && entry.lanes && entry.lanes[k]) || []).filter(keep)]);
    const depth = Math.max(0, ...per.map(([, ids]) => ids.length));
    const taken = new Set(skip);
    const rows = [];
    for (let r = 0; r < depth; r++) {
        for (const [k, ids] of per) {
            const id = ids[r];
            if (!id) continue;
            const key = keyOf(id);
            if (taken.has(key)) continue;
            taken.add(key);
            rows.push({ id, lane: k === 'mix' ? mainLaneOf(entry, id) : k });
        }
    }
    return rows;
}
