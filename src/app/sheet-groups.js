// A song's sheet on a phone (Lucas, 13 nov.: « l'organisation visuelle de ces
// options est plutôt bien agencée », of another app's menu): its actions in a
// few rounded blocks, by meaning, instead of one long list. An item says its
// block (`group`); mobile.js openActionSheet draws the blocks. Nothing here
// touches the page: the order is checked by scripts/check-sheet-groups.mjs.

// The blocks, top to bottom: what plays, the library, where to go, the rest.
export const SHEET_GROUPS = ['play', 'library', 'go', 'more'];

/// The blocks of a sheet, in SHEET_GROUPS' order; inside one the items keep
/// the order they were given in (an item with `lead` goes before the others:
/// the heart, « Aller à l'artiste »), the destructive ones (`danger`) last. An
/// item without a group, or with one unknown, joins the last block; an empty
/// block is left out, and so are the holes (a conditional item that is off).
export function groupItems(items) {
    const last = SHEET_GROUPS[SHEET_GROUPS.length - 1];
    const by = new Map(SHEET_GROUPS.map((g) => [g, []]));
    for (const it of items || []) {
        if (!it) continue;
        by.get(by.has(it.group) ? it.group : last).push(it);
    }
    return SHEET_GROUPS
        .map((group) => {
            const all = by.get(group);
            const safe = all.filter((it) => !it.danger);
            return { group, items: [...safe.filter((it) => it.lead), ...safe.filter((it) => !it.lead), ...all.filter((it) => it.danger)] };
        })
        .filter((b) => b.items.length);
}

/// Whether a sheet is drawn in blocks: one of its items asks for it.
export const isGrouped = (items) => (items || []).some((it) => it && it.group);
