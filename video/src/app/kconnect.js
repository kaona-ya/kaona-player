// Kaona Connect (kaona-api /v1/connect) pour Kaona Video : cet appareil se signale aux autres appareils
// du compte (toutes les 15 s), et attend leurs ordres (une requête tenue jusqu'à 25 s).
//
// Un seul ordre ici pour l'instant : 'jellyfinQuickConnect'. Un appareil du compte qui n'a pas encore
// le serveur Jellyfin (une TV qu'on vient de connecter) demande aux autres de valider son code Quick
// Connect. Seul le code voyage, jamais un mot de passe ni un jeton (kaona-api cleanQuickConnectArgs).
// Kaona Music parle le même protocole : il peut aussi valider, ou demander.

const HEARTBEAT_MS = 15000;

/**
 * `onCommand(c)` reçoit chaque ordre ({ cmd, args, from, seq }). Rend une fonction qui arrête tout.
 */
export function startKaonaConnect({ kaona, deviceId, name, kind = 'video', onCommand }) {
    let stopped = false;
    let beat = null;
    let after = null;

    const presence = () => kaona.connectPresence(deviceId, { name, kind, state: { playing: false } }).catch(() => {});

    async function inboxLoop() {
        while (!stopped && kaona.isSignedIn()) {
            try {
                const r = await kaona.connectInbox(deviceId, { after: after ?? 0, wait: after !== null });
                if (stopped) return;
                const list = Array.isArray(r?.commands) ? r.commands : [];
                // Au premier passage, les ordres déjà là sont anciens : on les saute.
                if (after !== null) for (const c of list) onCommand?.(c);
                after = Number(r?.seq) || after || 0;
            } catch {
                // Réseau coupé, kaona-api relancé : on attend un peu avant de reprendre.
                await new Promise((res) => setTimeout(res, 5000));
            }
        }
    }

    presence();
    beat = setInterval(presence, HEARTBEAT_MS);
    beat?.unref?.();
    inboxLoop();

    return () => {
        stopped = true;
        clearInterval(beat);
        kaona.connectLeave?.(deviceId).catch(() => {});
    };
}

/** Le texte de vérification montré sur l'appareil qui valide : les 3 derniers chiffres du code. */
export const quickConnectCodeEnd = (code) => String(code || '').slice(-3);
