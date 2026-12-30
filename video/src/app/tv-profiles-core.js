// Les télés de chaque profil (8 déc. 2026, kaona-api tv.js : /v1/me/tv) : la Télécommande de tous les profils.
// Chaque compte Kaolu Account range ses télés (nom, type, marque, modèle, lieu, adresse locale, MAC, entrée de la
// box), huit au plus ; personne ne voit celles d'un autre (la box du chalet reste sur le profil
// de Camille). Le lecteur réseau ne les pilote pas : elles sont rangées pour l'appli.
//
// Jamais rien d'écrasé :
//   - aucune écriture sans un geste de l'utilisateur : `load()` ne fait que lire ; `add`, `save` et `remove`
//     ne partent que d'un bouton (tv-profiles.js) ;
//   - les réglages de l'appareil (`tv:lgIp`, `tv:lgKey`, `tv:lgInput`, `tv:lgVeille`, `tv:ss*` : la télé LG
//     pilotée par l'ordinateur, l'écran de veille de la box) ne sont ni lus ni écrits ici : app.js passe
//     seulement l'adresse et l'entrée de sa télé pour préremplir un formulaire (`deviceTvDraft`), que
//     l'utilisateur envoie ou non. La clé d'appairage ne quitte jamais l'appareil ;
//   - `save` n'envoie que les champs changés, avec `ifUpdatedAt` : une télé changée depuis un autre appareil
//     (le téléphone de Camille) répond 409, on la relit et le formulaire garde ce que l'utilisateur a tapé ;
//     on ne réessaie jamais sans `ifUpdatedAt` ;
//   - un 409 sur POST est la limite de huit télés, pas un conflit ;
//   - un POST sans réponse (réseau coupé) a peut-être créé la télé : la liste est relue avant tout nouvel
//     essai (un POST ajoute toujours une ligne : pas de doublon) ;
//   - aucune copie sur l'appareil : la liste vient du compte à chaque fois, et une réponse arrivée après un
//     changement de profil (une autre session) est jetée.

export const TV_KINDS = ['lg-webos', 'android-tv', 'google-tv', 'fire-tv', 'samsung-tizen', 'roku', 'apple-tv', 'autre'];
export const KIND_LABELS = {
    'lg-webos': 'LG (webOS)',
    'android-tv': 'Android TV',
    'google-tv': 'Google TV',
    'fire-tv': 'Fire TV',
    'samsung-tizen': 'Samsung (Tizen)',
    roku: 'Roku',
    'apple-tv': 'Apple TV',
    autre: 'Autre',
};
export const TV_MAX = 8;
/** Les champs qu'un profil règle (ceux de PUT /v1/me/tv/:id). */
export const TV_EDIT_FIELDS = ['name', 'kind', 'brand', 'model', 'place', 'ip', 'mac', 'boxInput', 'notes'];

const norm = (k, v) => {
    const s = String(v ?? '').trim();
    return k === 'boxInput' ? s.toUpperCase() : s;
};

/** Ce que le formulaire change par rapport à la télé `before` (les seuls champs envoyés par PUT). */
export function changedFields(before, form) {
    const out = {};
    for (const k of TV_EDIT_FIELDS) {
        if (!form || !(k in form)) continue;
        const next = norm(k, form[k]);
        if (next !== norm(k, before && before[k])) out[k] = next;
    }
    return out;
}

/** Un formulaire complet, pour POST (les champs vides restent vides). */
export function newTvFields(form) {
    const out = {};
    for (const k of TV_EDIT_FIELDS) if (form && form[k] != null) out[k] = norm(k, form[k]);
    if (!TV_KINDS.includes(out.kind)) out.kind = 'autre';
    return out;
}

/**
 * La télé que cet appareil connaît déjà (son adresse et l'entrée de la box), pour préremplir « Ajouter la télé
 * de cet appareil » ; null sans adresse. Rien d'autre (jamais la clé d'appairage).
 */
export function deviceTvDraft({ ip = '', boxInput = '' } = {}) {
    const a = String(ip || '').trim();
    if (!a) return null;
    return { name: 'Télé du salon', kind: 'lg-webos', ip: a, boxInput: String(boxInput || '').trim().toUpperCase() };
}

/** Si la télé de l'appareil est déjà sur le compte (même adresse). */
export function deviceTvListed(tvs, draft) {
    return !!draft && (tvs || []).some((t) => t && String(t.ip || '').trim() === draft.ip);
}

/** Les champs où la version du compte diffère de ce que le formulaire garde (après un 409). */
export function conflictFields(server, form) {
    return Object.keys(changedFields(server, form));
}

const statusOf = (e) => (e && typeof e.status === 'number' ? e.status : 0);

/**
 * `kaona` : le client (myTvs, addTv, updateTv, removeTv, me). Rend { load, add, save, remove, state }.
 * Chaque appel garde l'identifiant du compte du début : une réponse d'un autre compte n'est pas gardée.
 */
export function createTvProfiles({ kaona }) {
    const who = () => {
        try {
            const me = kaona && typeof kaona.me === 'function' ? kaona.me() : null;
            return (me && me.id) || '';
        } catch {
            return '';
        }
    };
    let state = { user: '', tvs: [], max: TV_MAX, kinds: TV_KINDS, unsupported: false, error: '' };

    async function load() {
        const user = who();
        if (!user || !kaona || typeof kaona.myTvs !== 'function') return { ...state, user: '', tvs: [], signedOut: true };
        try {
            const r = await kaona.myTvs();
            if (who() !== user) return { ...state, switched: true };
            state = {
                user,
                tvs: Array.isArray(r && r.tvs) ? r.tvs : [],
                max: Number(r && r.max) || TV_MAX,
                kinds: Array.isArray(r && r.kinds) && r.kinds.length ? r.kinds : TV_KINDS,
                unsupported: false,
                error: '',
            };
        } catch (e) {
            if (who() !== user) return { ...state, switched: true };
            // Un kaona-api sans la route : la section se tait.
            state = { ...state, user, tvs: state.user === user ? state.tvs : [], unsupported: statusOf(e) === 404, error: String((e && e.message) || e) };
        }
        return state;
    }

    async function add(form) {
        const user = who();
        try {
            const r = await kaona.addTv(newTvFields(form));
            if (who() !== user) return { switched: true };
            await load();
            return { tv: r && r.tv };
        } catch (e) {
            if (statusOf(e) === 409) return { limit: true, message: String(e.message || e) };
            if (e && e.unreachable) {
                // Peut-être créée quand même : la liste relue dit ce qu'il en est, avant tout nouvel essai.
                await load();
                return { uncertain: true, message: String(e.message || e) };
            }
            throw e;
        }
    }

    async function save(tv, form) {
        const diff = changedFields(tv, form);
        if (!Object.keys(diff).length) return { unchanged: true, tv };
        const user = who();
        try {
            const r = await kaona.updateTv(tv.id, diff, tv.updatedAt);
            if (who() !== user) return { switched: true };
            const next = r && r.tv;
            if (next) state = { ...state, tvs: state.tvs.map((t) => (t.id === next.id ? next : t)) };
            return { tv: next };
        } catch (e) {
            const s = statusOf(e);
            if (s === 409 || s === 404) {
                await load();
                const server = state.tvs.find((t) => t.id === tv.id) || null;
                if (s === 404 || !server) return { gone: true };
                return { conflict: true, server, fields: conflictFields(server, form) };
            }
            throw e;
        }
    }

    async function remove(tv) {
        try {
            await kaona.removeTv(tv.id);
        } catch (e) {
            if (statusOf(e) !== 404) throw e;
        }
        await load();
        return { ok: true };
    }

    return { load, add, save, remove, state: () => state };
}
