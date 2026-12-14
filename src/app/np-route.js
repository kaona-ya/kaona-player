// The page of what the music plays from (its queue's context key, views.js and mix-view.js): a playlist of his or of
// a server, an album, a mix, Titres likés. Nothing for the rest (a search, the queue itself).
export function playingFromRoute(q, library = null) {
    const key = String((q && q.ctx && q.ctx.key) || '');
    const enc = encodeURIComponent;
    if (key.startsWith('playlist:')) {
        const id = key.slice(9);
        if (!id) return null;
        const mine = library && Array.isArray(library.playlists) && library.playlists.some((p) => p && p.id === id);
        return (mine ? '/playlist/' : '/server-playlist/') + enc(id);
    }
    if (key.startsWith('album:')) return key.length > 6 ? '/album/' + enc(key.slice(6)) : null;
    const mix = /^mix:(daily|discover|hour)$/.exec(key);
    if (mix) return '/mix/' + mix[1];
    if (key === 'liked') return '/liked';
    if (key.startsWith('live:')) return '/live';
    return null;
}
