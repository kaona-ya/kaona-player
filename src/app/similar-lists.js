// The lists of « Trouver des titres similaires » (similar-view.js): which ones show, in which order, and what the
// account's index gives for them. Nothing of the page here, so that scripts/check.mjs can run it.

import { onceEach, byVotes } from './more-mixes.js';

export const LISTS = ['mix', 'fans', 'gems', 'near'];

/** What the account's index answered, as lists of tracks (`named` makes one of a name). Its mixed list (`songs`) holds
 * the two others: when it is there it takes their place, in its own order. */
export function indexLists(answer, named) {
    const of = (list) => (Array.isArray(list) ? list : []).filter((x) => x && x.title && x.artist).map((x) => named({ title: x.title, artist: x.artist, cover: x.cover || '' })).filter(Boolean);
    const mix = of(answer && answer.songs);
    return mix.length ? { mix, fans: [], gems: [] } : { mix, fans: of(answer && answer.fans), gems: of(answer && answer.gems) };
}

const CLOSED_MS = 60 * 60 * 1000; // kaona-api said no to this account: not asked again before this

/** Asks the account's index for the songs like one: `ask({ artist, title })` → its answer, or null. kaona-api alone
 * says which accounts it is open to. A refusal (403), or a kaona-api without the route (404), is kept a while for that
 * account; any other failure is not. */
export function createIndexAsk({ kaona, now = () => Date.now() } = {}) {
    let closed = { who: '', until: 0 };
    return async ({ artist, title }) => {
        if (!kaona || typeof kaona.similarSongs !== 'function' || typeof kaona.isSignedIn !== 'function' || !kaona.isSignedIn()) return null;
        const me = typeof kaona.me === 'function' ? kaona.me() : null;
        const who = String((me && (me.id || me.handle || me.email)) || '');
        if (closed.who === who && closed.until > now()) return null;
        try { return await kaona.similarSongs({ artist, title }); } catch (e) {
            if (e && (e.status === 403 || e.status === 404)) closed = { who, until: now() + CLOSED_MS };
            return null;
        }
    };
}

/** The lists as they show, the empty ones left out: [{ kind, tracks }]. The 👍 and 👎 given anywhere in the app count in
 * each (the services' has them in its order already). */
export function shownLists(got, seed, votes = {}) {
    const lists = onceEach(LISTS.map((k) => byVotes(got[k] || [], k === 'near' ? votes : { ...votes, order: true })), seed);
    return LISTS.map((kind, i) => ({ kind, tracks: lists[i] })).filter((x) => x.tracks.length);
}
