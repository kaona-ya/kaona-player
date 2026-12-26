// Ce que lisent les autres appareils du compte, demandé à chaque serveur sans l'user : souvent tant qu'un appareil
// lit, moins souvent sinon, et de moins en moins à un serveur qui refuse ou ne répond pas. Une seule demande à la
// fois par serveur : un serveur lent n'en reçoit pas une deuxième, et ne retarde pas les autres.

export const PLAYING_MS = 4000;
export const QUIET_MS = 15000;
export const REFUSED_FIRST_MS = 60000;
export const FAILED_FIRST_MS = 15000;
export const WAIT_MOST_MS = 10 * 60000;

/**
 *   ask(client)          les séances d'un serveur (une liste) ; rejette avec l'erreur du serveur (`status`) ;
 *   active(session)      cette séance compte comme une lecture en cours ;
 *   onAnswer()           un serveur vient de répondre, ou d'échouer : `lists()` a changé.
 */
export function createSessionsWatch({ ask, active = () => true, onAnswer = () => {}, playingMs = PLAYING_MS, quietMs = QUIET_MS, now = () => Date.now() }) {
    const known = new Map(); // id -> { client, next, asking, list, wait }
    const refused = (e) => !!e && (e.status === 401 || e.status === 403);

    async function askOne(id, s) {
        const { client } = s;
        s.asking = true;
        let list = null;
        let error = null;
        try { list = await ask(client); } catch (e) { error = e || new Error('échec'); }
        s.asking = false;
        if (known.get(id) !== s) return; // serveur retiré ou reconnecté pendant la demande
        if (error) {
            const first = refused(error) ? REFUSED_FIRST_MS : FAILED_FIRST_MS;
            s.wait = Math.min(WAIT_MOST_MS, s.wait ? s.wait * 2 : first);
            s.list = [];
        } else {
            s.wait = 0;
            s.list = Array.isArray(list) ? list : [];
        }
        s.next = now() + (s.wait || (s.list.some(active) ? playingMs : quietMs));
        onAnswer();
    }

    return {
        /** Demande à ceux dont c'est le moment. `clients` : [id, client] ; `skip(id)` : pas à celui-là. */
        tick(clients, skip = () => false) {
            const all = new Map(clients);
            for (const [id, s] of known) if (all.get(id) !== s.client) known.delete(id);
            const asks = [];
            for (const [id, client] of all) {
                let s = known.get(id);
                if (!s) known.set(id, (s = { client, next: 0, asking: false, list: [], wait: 0 }));
                if (skip(id)) { s.list = []; continue; }
                if (!s.asking && now() >= s.next) asks.push(askOne(id, s));
            }
            return Promise.all(asks);
        },
        /** De retour devant l'appli, ou une lecture vient d'être lancée ailleurs : sans attendre l'heure prévue.
            Un serveur qui refuse ou ne répond pas garde son attente. */
        soon() { for (const s of known.values()) if (!s.wait) s.next = 0; },
        /** Ce que chaque serveur a dit en dernier : [{ client, list, failed }] ; `failed` : il n'a pas répondu. */
        lists: () => [...known.values()].map(({ client, list, wait }) => ({ client, list, failed: wait > 0 })),
    };
}
