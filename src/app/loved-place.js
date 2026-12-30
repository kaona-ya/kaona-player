// Where « Loved » stands among Kaolu's playlists in the side bar. First, unless it was dragged elsewhere: its row then has
// its own place in the order of the playlists (library:playlistOrder), under this id. Pure (tested).

export const LOVED = 'liked';

/** The order to keep: « Loved » first is the usual place, not written (a new playlist then goes right under it). */
export const keptOrder = (ids) => (ids[0] === LOVED ? ids.slice(1) : ids).filter((id, i, l) => l.indexOf(id) === i);

/** Its place among `ids` (the playlists shown, in their order): after the nearest one that was before it. */
export function lovedIndex(order, ids) {
    for (let i = order.indexOf(LOVED) - 1; i >= 0; i--) {
        const at = ids.indexOf(order[i]);
        if (at >= 0) return at + 1;
    }
    return 0;
}
