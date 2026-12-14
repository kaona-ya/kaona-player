// La box du salon, pilotable à distance : Kaona Video se déclare auprès de Jellyfin comme un écran
// qui sait lire des vidéos, et écoute ses ordres (WebSocket /socket). « Lire sur la TV » du PC (et le
// « Lire sur » de l'appli Jellyfin) passe par là : Jellyfin relaie, le compte protège.
//
// Ordres gérés :
// - Play (PlayNow) : lancer le film à la position donnée ;
// - Playstate : Stop, Pause, Unpause, PlayPause, Seek ;
// - GeneralCommand DisplayMessage : un message à l'écran ;
// - GeneralCommand SetAudioStreamIndex, SetSubtitleStreamIndex : la télécommande du téléphone.

const RETRY_MS = [2000, 5000, 15000, 30000, 60000];

/**
 * Branche un serveur Jellyfin. `handlers` : { play(rawId, startSec), playstate(cmd, seekSec), message(text),
 * audio(index), subtitle(index) } (index : celui de Jellyfin, -1 pour couper les sous-titres).
 * Rend une fonction qui coupe tout.
 */
export function startRemoteTarget(client, handlers) {
    let ws = null;
    let keepAlive = null;
    let retry = null;
    let attempt = 0;
    let stopped = false;

    const send = (type, data) => {
        try {
            ws?.send(JSON.stringify(data === undefined ? { MessageType: type } : { MessageType: type, Data: data }));
        } catch {
            /* rien */
        }
    };

    const schedule = () => {
        if (stopped) return;
        clearTimeout(retry);
        retry = setTimeout(connect, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
    };

    async function connect() {
        if (stopped) return;
        try {
            await client.reportRemoteCapabilities();
        } catch {
            return schedule();
        }
        // Demo web (Kaona Studio) : le catalogue de demonstration n'a pas de socket (adresse vide), rien a ouvrir.
        const socketUrl = client.remoteSocketUrl();
        if (!socketUrl) return;
        try {
            ws = new WebSocket(socketUrl);
        } catch {
            return schedule();
        }
        ws.onopen = () => {
            attempt = 0;
        };
        ws.onclose = () => {
            clearInterval(keepAlive);
            keepAlive = null;
            ws = null;
            schedule();
        };
        ws.onerror = () => {
            /* onclose suit */
        };
        ws.onmessage = (ev) => {
            let m;
            try {
                m = JSON.parse(ev.data);
            } catch {
                return;
            }
            if (m.MessageType === 'ForceKeepAlive') {
                // Jellyfin donne le délai : un signe de vie deux fois plus souvent.
                const every = Math.max(10, Number(m.Data) || 60) * 500;
                clearInterval(keepAlive);
                keepAlive = setInterval(() => send('KeepAlive'), every);
                send('KeepAlive');
                return;
            }
            handleRemoteMessage(m, handlers);
        };
    }

    connect();
    return () => {
        stopped = true;
        clearTimeout(retry);
        clearInterval(keepAlive);
        try {
            ws?.close();
        } catch {
            /* rien */
        }
    };
}

/**
 * Un ordre de Jellyfin (déjà décodé) vers les `handlers`. Sert à la WebSocket de la page et au service
 * Android « toujours prêt » (KaonaRemoteService.kt), qui garde la connexion même Kaona fermé.
 */
export function handleRemoteMessage(m, handlers) {
    const d = (m && m.Data) || {};
    switch (m && m.MessageType) {
        case 'Play': {
            const ids = Array.isArray(d.ItemIds) ? d.ItemIds : [];
            if (!ids.length) break;
            if (d.PlayCommand && d.PlayCommand !== 'PlayNow') break;
            handlers.play?.(String(ids[Number(d.StartIndex) || 0] || ids[0]), (Number(d.StartPositionTicks) || 0) / 1e7);
            break;
        }
        case 'Playstate':
            handlers.playstate?.(String(d.Command || ''), (Number(d.SeekPositionTicks) || 0) / 1e7);
            break;
        case 'GeneralCommand':
            if (d.Name === 'DisplayMessage') {
                const a = d.Arguments || {};
                // « Écouter sur ce PC » (audio-follow.js) : un message de la box, pas un texte à afficher.
                if (a.Header === 'kaona-audio') handlers.audioShare?.(String(a.Text || ''));
                // Pavé tactile du téléphone (renderRemoteView) : une touche de télécommande pour la box.
                else if (a.Header === 'kaona-key') handlers.key?.(String(a.Text || ''));
                else handlers.message?.([a.Header, a.Text].filter(Boolean).join(' · '));
            } else if (d.Name === 'SetAudioStreamIndex') {
                handlers.audio?.(Number(d.Arguments?.Index));
            } else if (d.Name === 'SetSubtitleStreamIndex') {
                handlers.subtitle?.(Number(d.Arguments?.Index));
            }
            break;
        default:
            break;
    }
}
