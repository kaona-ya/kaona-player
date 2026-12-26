// Une session que le serveur n'accepte plus (401) se dit comme telle, avec « Se reconnecter ». Un accès refusé
// (403 : horaires du compte, accès à distance, pare-feu) garde la session et se réessaie seul. Une panne, c'est
// quand personne ne répond pour une autre raison. Une adresse qui renvoie vers un autre hôte (player/own-host.js) se
// dit avec l'adresse d'arrivée ; ce serveur-là aussi est redemandé seul.

export const accessLost = (error) => !!error && error.status === 401;
export const accessDenied = (error) => !!error && error.status === 403;
/** L'adresse vers laquelle celle du serveur renvoie, ou ''. */
export const accessMoved = (error) => (error && error.movedTo) || '';

/** La ligne dont l'adresse renvoie ailleurs (`moved` : id → arrivée) et que cette connexion remplace : le même
    compte du même serveur. Sinon null, et toujours dans Kaona Player (`inPlayer`) : l'adresse d'une ligne y est celle
    de Musique (player/shell-lib.js), une connexion faite dans Vidéo a donc la sienne. */
export const movedRow = (servers, moved, auth, { inPlayer = false } = {}) =>
    (!inPlayer && auth && auth.userId && servers.find((s) => s.kind === 'jellyfin' && moved.has(s.id) && s.user_id === auth.userId)) || null;

/** `answered` serveurs ont répondu, `lost` ont une session expirée, `denied` refusent l'accès, `moved` ont une adresse
    qui renvoie ailleurs, sur `servers`. */
export const noServerAnswers = ({ servers, answered, lost, denied = 0, moved = 0 }) => answered === 0 && lost + denied + moved < servers;

export const DENIED_FIRST_MS = 60000;
export const DENIED_MOST_MS = 10 * 60000;

/**
 * Redemander seul aux serveurs qui refusent l'accès (ou dont l'adresse renvoie ailleurs), et à eux seulement : après une minute, puis de moins en moins
 * souvent, dix minutes au plus. Chacun a son attente ; elle repart de zéro quand il accepte.
 *   ask(id)      lui demande une seule chose ; rejette avec l'erreur du serveur ;
 *   busy()       rien n'est demandé pour l'instant (lecture en cours, appli cachée) ;
 *   keep(error)  un autre échec (coupure, erreur du serveur) : continuer de l'attendre à la même allure ;
 *   onChange(id, error)   il n'est plus attendu : il a répondu (`error` null), ou il échoue autrement.
 */
export function createDeniedRetry({ ask, busy = () => false, keep = () => false, onChange, now = () => Date.now() }) {
    const waiting = new Map(); // id -> { delay, timer, asking, askedAt }
    function arm(id, w) {
        clearTimeout(w.timer);
        w.timer = setTimeout(() => {
            if (busy()) arm(id, w);
            else askNow(id, w).catch(() => {});
        }, w.delay);
        if (w.timer && typeof w.timer.unref === 'function') w.timer.unref();
    }
    function drop(id) {
        const w = waiting.get(id);
        if (w) clearTimeout(w.timer);
        waiting.delete(id);
    }
    async function askNow(id, w) {
        if (w.asking) return w.asking;
        clearTimeout(w.timer);
        w.askedAt = now();
        w.asking = (async () => {
            let error = null;
            try { await ask(id); } catch (e) { error = e || new Error('refus'); }
            w.asking = null;
            if (waiting.get(id) !== w) return; // plus attendu : serveur retiré, ou relu entre-temps
            if (accessDenied(error) || accessMoved(error) || (error && !accessLost(error) && keep(error))) {
                w.delay = Math.min(DENIED_MOST_MS, w.delay * 2);
                arm(id, w);
                return;
            }
            drop(id);
            await onChange(id, error);
        })();
        return w.asking;
    }
    return {
        /** Les serveurs qui refusent en ce moment : une attente déjà commencée continue, les autres s'arrêtent. */
        watch(ids) {
            const set = new Set(ids);
            for (const id of [...waiting.keys()]) if (!set.has(id)) drop(id);
            for (const id of set) {
                if (waiting.has(id)) continue;
                const w = { delay: DENIED_FIRST_MS, timer: null, asking: null, askedAt: now() };
                waiting.set(id, w);
                arm(id, w);
            }
        },
        /** Tout de suite (bouton, retour dans l'appli) ; `minGap` : sauf s'il vient d'être demandé. */
        async retryNow({ minGap = 0 } = {}) {
            await Promise.all([...waiting].filter(([, w]) => now() - w.askedAt >= minGap).map(([id, w]) => askNow(id, w)));
        },
    };
}
