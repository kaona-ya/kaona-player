// Le profil de Kaona Video : le compte Jellyfin d'un serveur ouvre son Kaolu Account. Le serveur des comptes ne connaît
// qu'un Jellyfin ; chaque serveur lui est d'abord présenté par son seul identifiant, avec un jeton inventé
// (nas-probe.js, la même question que l'écoute à plusieurs de Kaona musique). Le vrai jeton ne part que pour le
// serveur reconnu, retenu ensuite sur l'appareil : la question n'est plus posée. Un autre serveur, ou une question
// restée sans réponse : rien ne part.

import { isNasServer, keepNas, notNas } from '../../../src/app/nas-probe.js';

function localDevice() {
    try {
        return globalThis.localStorage || null;
    } catch {
        return null; // stockage refusé
    }
}

/**
 * `getKaona()` : le client Kaolu Account ; `probe(url)` : /System/Info/Public du serveur, ou null ; `deviceName()` : le nom
 * de l'appareil pour la session ; `device` : où retenir le serveur reconnu (localStorage).
 */
export function createNasProfile({ getKaona, probe, deviceName = () => 'Kaona Video', device = localDevice() }) {
    // { answers : le serveur a répondu, id : son identifiant s'il est celui du serveur des comptes, '' sinon }.
    // Le serveur des comptes injoignable : l'erreur remonte.
    async function recognize(srv) {
        const info = await probe(srv.url);
        const serverId = (info && info.Id) || '';
        if (!serverId) return { answers: false, id: '' };
        const mine = await isNasServer(serverId, (token) => getKaona().askJellyfin({ serverId, token }), device);
        return { answers: true, id: mine ? serverId : '' };
    }

    // Le vrai jeton, pour le serveur reconnu ; retenu une fois accepté, oublié si le serveur des comptes en a changé.
    async function present(serverId, send) {
        try {
            const r = await send();
            keepNas(device, serverId);
            return r;
        } catch (err) {
            if (notNas(err)) keepNas(device, '');
            throw err;
        }
    }

    return {
        recognize,

        /** Ouvre le profil avec le premier serveur reconnu de la liste : vrai s'il s'est ouvert. */
        async open(list) {
            for (const srv of list) {
                try {
                    const { id } = await recognize(srv);
                    if (!id) continue;
                    await present(id, () => getKaona().signInWithJellyfin({ serverId: id, token: srv.token, device: deviceName(), localServerId: srv.id }));
                    return true;
                } catch (err) {
                    // Refusé (400) : le serveur suivant. Le reste (réseau, panne) remonte.
                    if (err.status !== 400) throw err;
                }
            }
            return false;
        },

        /** Relie le compte Jellyfin de `srv` au Kaolu Account connecté ; `serverId` vient de recognize(). */
        link: (srv, serverId) => present(serverId, () => getKaona().linkJellyfin({ serverId, token: srv.token, localServerId: srv.id })),
    };
}
