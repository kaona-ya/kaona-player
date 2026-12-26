// Which of `ids` « Download » is about: songs of a server (or their stand-in from one), never a streaming
// service's, and only where the server lets this user download (library.mayDownload), or already here.
export function offlineIds(library, ids) {
    const out = [];
    for (const id of ids) {
        const t = library.getTrackSync(id);
        if (!t) continue;
        if (t.source === 'sub' && !t.service) { out.push(id); continue; }
        const alt = typeof library.activeAlternative === 'function' ? library.activeAlternative(t) : null;
        if (alt && alt.id && alt.source === 'sub' && !alt.service) out.push(alt.id);
    }
    return [...new Set(out)].filter((id) => !library.mayDownload || library.isOffline(id) || library.mayDownload(id));
}
