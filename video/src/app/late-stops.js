// La position d'un film que son serveur n'a pas reçue (copie lue hors ligne, coupure à la fermeture) : gardée ici,
// puis envoyée quand il répond. Une seule par film, la dernière ; jamais si le film a été repris ailleurs depuis.

const KEPT_MOST = 200;
const KEPT_MS = 60 * 86400000;
const TOO_SHORT_SEC = 10; // ouvert puis refermé : rien à retenir
const CLOCKS_MS = 60000; // l'heure du serveur et celle d'ici ne sont pas à la seconde près

/**
 *   load() / save(list)   la liste gardée par l'appareil ;
 *   onSent()              au moins une position a été reçue.
 */
export function createLateStops({ load, save, onSent = () => {}, now = () => Date.now() }) {
    let queue = Promise.resolve();
    // Une écriture à la fois : lire, changer, écrire.
    const alone = (work) => {
        const run = queue.then(work, work);
        queue = run.catch(() => {});
        return run;
    };
    const read = async () => {
        const list = await load();
        return (Array.isArray(list) ? list : []).filter((e) => e && e.serverId && e.rawId && Number(e.positionSec) > 0 && now() - Number(e.at) < KEPT_MS);
    };
    const same = (a, b) => a.serverId === b.serverId && a.rawId === b.rawId;

    return {
        add({ serverId, rawId, mediaSourceId = '', positionSec }) {
            if (!serverId || !rawId || !(positionSec >= TOO_SHORT_SEC)) return Promise.resolve(false);
            return alone(async () => {
                const entry = { serverId, rawId, mediaSourceId, positionSec: Math.round(positionSec), at: now() };
                const list = (await read()).filter((e) => !same(e, entry));
                await save([...list, entry].slice(-KEPT_MOST));
                return true;
            });
        },
        /** Le film vient d'être lu avec son serveur : ce qui attendait est dépassé. */
        forget(entry) {
            return alone(async () => {
                const list = await read();
                const left = list.filter((e) => !same(e, entry));
                if (left.length !== list.length) await save(left);
            });
        },
        /**
         * `clients` : Map id → client. Un serveur qui ne répond pas garde ses positions pour la prochaine fois. Une
         * position qu'il refuse n'arrête pas les autres : gardée, elle repasse après elles.
         */
        send(clients) {
            return alone(async () => {
                const list = await read();
                if (!list.length) return 0;
                let sent = 0;
                const silent = new Set();
                const left = [];
                const refused = [];
                for (const e of list) {
                    const client = clients.get(e.serverId);
                    if (!client || silent.has(e.serverId)) {
                        left.push(e);
                        continue;
                    }
                    try {
                        const film = await client.getItemDetails(e.rawId);
                        const later = Date.parse(film?.lastPlayedAt || '') > e.at + CLOCKS_MS;
                        if (later) continue;
                        if (await client.reportStop(e.rawId, e.mediaSourceId, e.positionSec)) sent += 1;
                        else refused.push(e);
                    } catch (error) {
                        // Le film n'est plus sur ce serveur : rien à lui dire.
                        if (error && error.status === 404) continue;
                        // Une réponse d'erreur pour ce film-là ; sans réponse, ou l'accès perdu, pas la peine d'insister.
                        if (error && error.status && error.status !== 401) {
                            refused.push(e);
                            continue;
                        }
                        silent.add(e.serverId);
                        left.push(e);
                    }
                }
                if (refused.length || left.length !== list.length) await save([...left, ...refused]);
                if (sent) onSent();
                return sent;
            });
        },
    };
}
