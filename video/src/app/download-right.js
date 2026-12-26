// Le droit de télécharger que donne le serveur (Jellyfin : « Autoriser le téléchargement » de
// l'utilisateur). Un « non » est retenu, hors ligne compris ; un serveur pas encore demandé, ou qui ne
// connaît pas ce droit, est pris pour un « oui », et redemandé avant de recevoir quoi que ce soit.

const KEY = 'video:noDownload';

export function createDownloadRight({ settings, clientOf, onChange = () => {} }) {
    let refused = new Set();
    const may = (serverId) => !refused.has(serverId);
    return {
        may,
        async load() {
            const kept = await settings().get(KEY, []).catch(() => []);
            refused = new Set(Array.isArray(kept) ? kept : []);
        },
        async ask(serverId) {
            const client = clientOf(serverId);
            if (!client || typeof client.canDownload !== 'function') return true;
            let ok;
            try {
                ok = await client.canDownload();
            } catch {
                return may(serverId);
            }
            if (ok !== may(serverId)) {
                if (ok) refused.delete(serverId);
                else refused.add(serverId);
                await settings().set(KEY, [...refused]).catch(() => {});
                onChange();
            }
            return ok;
        },
    };
}
