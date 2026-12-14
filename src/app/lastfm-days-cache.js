// « Tes écoutes, jour par jour » (profile-view.js, calendarBox): the older periods of the calendar kept on the
// device, so that ‹ shows a period he has seen at once, before the server answers (Lucas, 21 Nov.: « changer de
// période avec les flèches met longtemps »). One entry per period (`offset`: so many times 26 weeks back); a
// period moves by a day each day, so what is kept may miss a day at its edge until the answer comes: it is shown
// at once and replaced. Pure but for the storage given.

export const LF_OLD_KEY = 'kaona:lastfm-days-old';
/** No further back than the server reads (kaona-api DAYS_MAX_OFFSET). */
export const LF_OLD_MAX = 9;

const read = (storage) => {
    try {
        const c = JSON.parse((storage && storage.getItem(LF_OLD_KEY)) || 'null');
        return c && typeof c === 'object' && c.p && typeof c.p === 'object' ? c : null;
    } catch { return null; }
};

/** The period kept for `owner` (another account signed in on this device does not see his days), or null. */
export function olderKept(storage, owner, offset) {
    const c = read(storage);
    if (!c || (c.owner || '') !== (owner || '')) return null;
    const e = c.p[String(offset)];
    return e && e.days && typeof e.days === 'object' ? e : null;
}

/** Keeps a period's answer ({ days, tops, since, total, maxOffset }); another owner's periods go. */
export function keepOlder(storage, owner, offset, r, now = Date.now()) {
    const k = Math.floor(Number(offset));
    if (!storage || !r || !r.days || !(k >= 1 && k <= LF_OLD_MAX)) return false;
    const c = read(storage);
    const mine = c && (c.owner || '') === (owner || '') ? c.p : {};
    mine[String(k)] = { at: now, days: r.days, tops: r.tops || null, since: r.since || null, total: Number(r.total) || 0, maxOffset: typeof r.maxOffset === 'number' ? r.maxOffset : undefined };
    const write = (p) => storage.setItem(LF_OLD_KEY, JSON.stringify({ owner: owner || '', p }));
    try { write(mine); return true; } catch {
        // Full: the periods furthest back go first, then nothing is kept.
        const keys = Object.keys(mine).map(Number).sort((a, b) => b - a);
        for (const far of keys) {
            if (far === k) continue;
            delete mine[String(far)];
            try { write(mine); return true; } catch { /* still too much */ }
        }
        return false;
    }
}

/** The period to read ahead once `offset` is on screen: the one before it, while there is one. */
export function periodAhead(offset, { maxOffset = LF_OLD_MAX, olderOk = true } = {}) {
    const next = Math.floor(Number(offset) || 0) + 1;
    return olderOk && next <= Math.min(maxOffset, LF_OLD_MAX) ? next : 0;
}
