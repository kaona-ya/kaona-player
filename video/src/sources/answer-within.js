// Un serveur qui accepte la connexion puis se tait ne fait pas attendre sans fin : passé `ms` sans réponse, la
// demande est abandonnée et l'échec se dit. Seul le début de la réponse est compté : un long téléchargement
// ou un gros catalogue prend le temps qu'il lui faut une fois commencé.

import { L } from '../app/i18n.js';
import { ownHostPageFetch } from '../../../player/own-host.js';

/** Ce que dit une adresse qui renvoie vers une autre (player/own-host.js), et le fetch() de la page avec cette phrase. */
export const addressMoved = (to) => L('Cette adresse renvoie vers {to}. Si c’est le bon serveur, c’est cette adresse qu’il faut saisir', { to });
/** La même chose dans Kaolu Player, où cette adresse se change dans Musique ; Vidéo la reprend. */
export const addressMovedInPlayer = (to) => L('Cette adresse renvoie vers {to}. Si c’est le bon serveur, c’est cette adresse qu’il faut donner dans Musique, page Sources, avec « Changer l’adresse » : Vidéo la reprend', { to });
export const pageFetch = ownHostPageFetch(undefined, { say: addressMoved });
/** L'erreur de cette adresse, quand l'hôte d'arrivée ne donne pas la réponse attendue. */
export const movedError = (to) => Object.assign(new Error(addressMoved(to)), { movedTo: to });

export const ANSWER_MS = 90000;
export const QUICK_ANSWER_MS = 20000;

export function answerWithin(fetchImpl, ms = ANSWER_MS) {
    const doFetch = fetchImpl || pageFetch;
    return (address, init = {}) => {
        const stop = typeof AbortController === 'function' && !init.signal ? new AbortController() : null;
        let timer = null;
        const late = new Promise((_, reject) => {
            timer = setTimeout(() => {
                reject(Object.assign(new Error('le serveur ne répond pas'), { noAnswer: true }));
                if (stop) stop.abort();
            }, ms);
            // Sous Node (tests) : ne retient pas le processus.
            if (timer && typeof timer.unref === 'function') timer.unref();
        });
        const asked = Promise.resolve(doFetch(address, stop ? { ...init, signal: stop.signal } : init));
        asked.catch(() => {}); // abandonnée : son échec n'intéresse plus personne
        return Promise.race([asked, late]).finally(() => clearTimeout(timer));
    };
}
