// Notifications « nouvel épisode » et « ce que j'ai demandé est prêt », côté page : les réglages, et ce
// que la page remet au natif pour qu'il fasse les relevés sans elle (appli fermée, arrière-plan).
//
// Sur iPhone (Kaolu Player), le natif s'appelle KaonaNotifications et se joint par
// window.webkit.messageHandlers.kaonaNotif (ios-native.js, nativeNotif) : chaque message a une réponse.
//   hello                          → son état : { supported, version, auth, on, core, background, lastCheck }
//   core { version, source }       → le texte de notif-core.js, que le natif exécute tel quel
//   config { on, settings, jellyfin, kaona }   → voir notifConfig ci-dessous ; { on: false } efface tout
//   ask                            → la phrase puis la question d'iOS ; répond l'état
//   check                          → un relevé tout de suite
//   openSettings                   → les Réglages de l'iPhone, à la page de l'appli
// Ailleurs (PC, TV, Android tant que son natif ne répond pas à « hello »), rien ici ne fait quoi que ce soit
// et la carte des réglages n'existe pas.
//
// Ce qui part vers le natif reste dans l'appli : l'adresse du Jellyfin, l'identifiant du profil, et deux
// secrets (l'en-tête d'autorisation Jellyfin, le jeton Kaolu Account) que le natif range dans le trousseau de
// l'iPhone. Rien de cela ne va dans une notification, dans le journal ni dans le groupe d'apps.

import { L, getLang } from './i18n.js';
import { NOTIF_TEXTS, notifCore, notifCoreSource } from './notif-core.js';

// `follow` : suivre les demandes en cours sur l'écran verrouillé (activités en direct, notif-core.js) ; sans
// notification, donc activé d'office.
export const NOTIF_DEFAULTS = { episodes: false, requests: false, quiet: true, follow: true };

export function normalizeNotifSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    return { episodes: s.episodes === true, requests: s.requests === true, quiet: s.quiet !== false, follow: s.follow !== false };
}

/** Les phrases de notif-core.js dans la langue montrée, par leur phrase française ; null en français, où il a les siennes. */
export const notifTexts = () => (getLang() === 'fr' ? null : Object.fromEntries(NOTIF_TEXTS.map((fr) => [fr, L(fr)])));

/**
 * Ce que la page remet au natif, ses phrases comprises (`settings.texts`, hors du français). `server` : le Jellyfin du profil ({ id, url, user_id, token }), `authHeader` :
 * l'en-tête que la page envoie elle-même à ce serveur, `session` : la session Kaolu Account ({ token, user }).
 * Un réglage activé sans ce qu'il lui faut (pas de serveur, pas de profil) est remis comme coupé.
 */
export function notifConfig({ settings, server = null, authHeader = '', kaonaBase = '', session = null, canRequests = false } = {}) {
    const s = normalizeNotifSettings(settings);
    const jellyfin =
        server && server.url && server.user_id && authHeader
            ? { base: String(server.url).replace(/\/+$/, ''), userId: String(server.user_id), serverId: String(server.id), auth: String(authHeader) }
            : null;
    const kaona =
        canRequests && kaonaBase && session && session.token
            ? { base: String(kaonaBase).replace(/\/+$/, ''), token: String(session.token), account: String((session.user && session.user.id) || '') }
            : null;
    const episodes = s.episodes && !!jellyfin;
    const requests = s.requests && !!kaona && !!jellyfin;
    const follow = s.follow && !!kaona && !!jellyfin;
    if (!episodes && !requests && !follow) return { on: false };
    const texts = notifTexts();
    return { on: true, settings: { episodes, requests, quiet: s.quiet, follow, ...(texts ? { texts } : {}) }, jellyfin, kaona: requests || follow ? kaona : null };
}

/** L'état que le natif répond, dit en une phrase pour la carte des réglages ('' : rien à dire). */
export function notifStatusText(status, settings) {
    const s = normalizeNotifSettings(settings);
    if (!status) return '';
    if (status.auth === 'denied') return 'Les notifications de Kaolu Player sont coupées dans les Réglages de l’iPhone.';
    if (!(s.episodes || s.requests)) return '';
    if (status.auth === 'notDetermined') return 'L’iPhone n’a pas encore donné son accord : décoche puis recoche une case pour qu’il te le demande.';
    if (status.background === 'denied') return 'L’actualisation en arrière-plan est coupée pour Kaolu Player dans les Réglages de l’iPhone : tu ne seras prévenu qu’en ouvrant l’appli.';
    if (status.background === 'restricted') return 'L’actualisation en arrière-plan est bloquée sur cet iPhone : tu ne seras prévenu qu’en ouvrant l’appli.';
    return '';
}

/**
 * Le lien entre la page et le natif. `send(op, body)` : nativeNotif ; `read()` : ce que la page a sous la
 * main à cet instant, tel que notifConfig le demande, ou null tant qu'elle n'a pas lu ses serveurs et sa session.
 */
export function createNotif({ send, read }) {
    let status = null;
    let coreSent = false;
    let last = '';

    async function hello() {
        const st = await send('hello');
        status = st && st.supported ? st : null;
        return status;
    }

    // Tout redire au natif : au démarrage, au retour dans l'appli, quand le profil ou un réglage change.
    async function sync() {
        if (!(await hello())) return null;
        const version = notifCore().version;
        if (!coreSent || status.core !== version) {
            const st = await send('core', { version, source: notifCoreSource() });
            coreSent = !!(st && st.core === version);
        }
        // Une page qui démarre ne sait pas encore (`read` rend null) : rien n'est dit, surtout pas « coupé »,
        // qui ferait tout effacer au natif, ce qu'il a déjà annoncé compris.
        const known = read();
        if (!known) return status;
        const config = notifConfig(known);
        const text = JSON.stringify(config);
        // Redit même inchangé si le natif a perdu ses secrets (jeton refusé par le serveur).
        if (text !== last || status.needs) {
            const st = await send('config', config);
            if (st && st.supported) {
                status = st;
                last = text;
            }
        }
        return status;
    }

    return {
        get status() {
            return status;
        },
        available: () => !!status,
        hello,
        sync,
        // La question d'iOS, précédée de sa phrase (le natif la pose) : répond l'état d'après.
        async ask() {
            const st = await send('ask');
            if (st && st.supported) status = st;
            return status;
        },
        check: () => send('check'),
        openSettings: () => send('openSettings'),
    };
}
