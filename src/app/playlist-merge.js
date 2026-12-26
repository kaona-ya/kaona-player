// Two versions of one Kaona playlist made into one (library.js, the playlists on the account), when it was
// changed on two devices since the last version they had in common.
//
// `base`: that common version, { title, refs } (its songs' references in order), or null when it is not
// known. `mine` and `theirs`: { title, updatedAt, items: [{ trackId, snapshot }] }. `key(item)`: the name of
// a song that is the same on both sides.
//
// What either side added is kept, what either side took out goes. Without a common version nothing says a
// song was taken out: both lists are kept, each song once. The newest side gives the order; a song it does
// not have goes after the one it followed on its own side, or at the end when it was at the end.

function counts(keys) {
    const n = new Map();
    for (const k of keys) n.set(k, (n.get(k) || 0) + 1);
    return n;
}

export function mergePlaylists({ base, mine, theirs, key }) {
    const refs = base && Array.isArray(base.refs) ? base.refs : null;
    const was = refs ? counts(refs.map((ref) => key({ trackId: ref }))) : null;
    const mineKeys = mine.items.map(key);
    const theirKeys = theirs.items.map(key);
    const inMine = counts(mineKeys);
    const inTheirs = counts(theirKeys);

    // How many times each song stays: the side that changed it says; both did, the most.
    const left = new Map();
    for (const k of new Set([...mineKeys, ...theirKeys])) {
        const m = inMine.get(k) || 0;
        const t = inTheirs.get(k) || 0;
        const b = was ? was.get(k) || 0 : -1;
        left.set(k, m === b ? t : (t === b ? m : Math.max(m, t)));
    }

    // A song both sides hold is kept as this device wrote it (its snapshot says more than the account's).
    const own = new Map();
    mine.items.forEach((it, i) => { if (!own.has(mineKeys[i])) own.set(mineKeys[i], it); });
    const take = (k) => { const n = left.get(k); if (n > 0) left.set(k, n - 1); return n > 0; };

    const mineFirst = mine.updatedAt > theirs.updatedAt;
    const [lead, leadKeys, other, otherKeys] = mineFirst ? [mine, mineKeys, theirs, theirKeys] : [theirs, theirKeys, mine, mineKeys];
    const placed = []; // { k, it }
    lead.items.forEach((it, i) => { const k = leadKeys[i]; if (take(k)) placed.push({ k, it: own.get(k) || it }); });

    // The other side's own songs, by the song they followed (null: the top of the list).
    const inLead = new Set(placed.map((x) => x.k));
    const after = new Map();
    let waiting = [];
    let last = null;
    other.items.forEach((it, i) => {
        const k = otherKeys[i];
        if (inLead.has(k) && !left.get(k)) {
            if (waiting.length) after.set(last, [...(after.get(last) || []), ...waiting]);
            waiting = [];
            last = k;
        } else if (take(k)) waiting.push({ k, it: own.get(k) || it });
    });
    const out = [...(after.get(null) || [])];
    for (const x of placed) {
        out.push(x);
        const next = after.get(x.k);
        if (next) { out.push(...next); after.delete(x.k); }
    }
    out.push(...waiting);

    const titleWas = base && typeof base.title === 'string' ? base.title : null;
    const title = titleWas !== null && theirs.title === titleWas ? mine.title
        : titleWas !== null && mine.title === titleWas ? theirs.title
            : lead.title;
    const same = (side, keys) => title === side.title && out.length === keys.length && out.every((x, i) => x.k === keys[i]);
    return { title, items: out.map((x) => x.it), sameAsMine: same(mine, mineKeys), sameAsTheirs: same(theirs, theirKeys) };
}
