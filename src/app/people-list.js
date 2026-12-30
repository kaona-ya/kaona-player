// The members he may follow, asked from the account (people.js draws them).

const KEEP_MS = 5 * 60 * 1000;
let kept = null; // { who, at, p }

/** Those he does not follow yet, asked at most every five minutes. Null when the server does not answer. */
export function peopleToFollow(kaona, { now = Date.now() } = {}) {
    const me = kaona && kaona.me ? kaona.me() : null;
    if (!me || typeof kaona.discoverProfiles !== 'function') return Promise.resolve(null);
    if (!kept || kept.who !== me.handle || now - kept.at > KEEP_MS) {
        const entry = { who: me.handle, at: now, p: null };
        entry.p = kaona.discoverProfiles().then((r) => ((r && r.people) || []).filter((p) => p && p.handle && !p.following && p.handle !== me.handle),
            () => { if (kept === entry) kept = null; return null; });
        kept = entry;
    }
    return kept.p;
}
