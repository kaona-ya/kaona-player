// D'où viennent les statistiques du compte (Statistiques, Profil) : l'« Historique Kaona »
// (kaona-api listen-stats.js, lot 2 : les écoutes faites dans Kaona et les imports, fondus sans
// doublons) d'abord, Last.fm en secours. Last.fm exige Pro pour toute lecture depuis le 1er déc.
// 2026 : ses routes répondent 502 pour tout le monde, il ne sert plus que si un jour il revient.
//
// Les routes de Kaona rendent les formes de celles de Last.fm (/v1/lastfm/stats, days, recent) : les
// écrans ne changent que leur appel. Chaque réponse porte `source` ('kaona' ou 'lastfm').
//
// Le choix, une fois par compte et par `ttlMs` (GET /v1/me/history/summary) :
//   - l'historique a des écoutes : les routes de Kaona ; une qui échoue (un kaona-api qui a le lot 1
//     sans le lot 2 répond 404, un calcul trop long 503) passe la main à Last.fm pour cet appel ;
//   - l'historique est vide : Last.fm ; s'il ne répond pas, l'erreur porte `historyEmpty` (l'écran
//     propose d'importer son historique plutôt que de dire « Last.fm ne répond pas ») ;
//   - pas de route d'historique (kaona-api d'avant le 2 déc., client de démo) : Last.fm, comme avant.
// Rien n'est demandé tant qu'on n'est pas connecté : `needSession` du client le refuse de toute façon.

const has = (kaona, name) => !!(kaona && typeof kaona[name] === 'function');

/**
 * @param {object} kaona le client de kaona-api (src/kaona-client/)
 * @param {{ now?: () => number, tz?: () => number, ttlMs?: number, owner?: () => string }} [opts]
 *   `tz` : les minutes à ajouter à l'UTC (-getTimezoneOffset()) ; `owner` : le compte connecté (un autre
 *   compte sur l'appareil refait le choix).
 */
export function createListenSource(kaona, {
    now = () => Date.now(),
    tz = () => -new Date().getTimezoneOffset(),
    ttlMs = 10 * 60 * 1000,
    owner = () => { try { const me = kaona && kaona.me ? kaona.me() : null; return (me && (me.handle || me.id || me.email)) || ''; } catch { return ''; } },
} = {}) {
    let probe = null; // { at, owner, p: Promise<{ kaona, empty }> }

    /// L'état de l'historique du compte : `kaona` (des écoutes, les routes existent), `empty` (il répond, vide).
    function state() {
        const who = owner();
        if (probe && probe.owner === who && now() - probe.at < ttlMs && now() >= probe.at) return probe.p;
        const p = !has(kaona, 'historySummary') ? Promise.resolve({ kaona: false, empty: false })
            : kaona.historySummary().then(
                (s) => {
                    const n = Number(s && s.count) || 0;
                    return { kaona: n > 0, empty: n === 0 };
                },
                // Une route absente (404) ou un serveur muet : Last.fm. Redemandé à la prochaine fenêtre.
                () => ({ kaona: false, empty: false }));
        probe = { at: now(), owner: who, p };
        return p;
    }

    /// Kaona puis Last.fm (ou Last.fm seul), selon l'état ; la réponse porte sa source.
    async function ask(kaonaName, kaonaArgs, lastfmName, lastfmArgs) {
        const s = await state();
        let first = null;
        if (s.kaona && has(kaona, kaonaName)) {
            try {
                const r = await kaona[kaonaName](kaonaArgs);
                if (r) return { ...r, source: 'kaona' };
            } catch (e) { first = e; }
        }
        if (has(kaona, lastfmName)) {
            try {
                const r = await kaona[lastfmName](lastfmArgs);
                if (r) return { ...r, source: r.source && r.source !== 'kaona' ? r.source : 'lastfm' };
            } catch (e) {
                if (s.empty) throw Object.assign(new Error(e.message || String(e)), { historyEmpty: true, status: e.status, cause: e });
                throw first || e;
            }
        }
        if (first) throw first;
        if (s.empty) throw Object.assign(new Error('history empty'), { historyEmpty: true });
        return null;
    }

    return {
        /** 'kaona' quand l'historique du compte a des écoutes, 'empty' s'il est vide, null sans historique. */
        async which() { const s = await state(); return s.kaona ? 'kaona' : s.empty ? 'empty' : null; },
        /** La forme de /v1/lastfm/stats : `period` overall, 12month, 6month, 3month, 1month ou 7day. */
        stats({ period = 'overall' } = {}) { return ask('historyStats', { period, tz: tz() }, 'lastfmStats', { period }); },
        /** La forme de /v1/lastfm/days : 26 semaines jour par jour, `offset` fois 26 semaines en arrière. */
        days({ offset = 0 } = {}) { return ask('historyDays', { tz: tz(), offset }, 'lastfmDays', { tz: tz(), offset }); },
        /** La forme de /v1/lastfm/recent : les écoutes nommées les plus récentes, 50 par page. */
        recent({ page = 1 } = {}) { return ask('historyRecent', { page }, 'lastfmRecent', { page }); },
        /** Oublie le choix (un import ajouté ou annulé : l'historique n'est peut-être plus vide). */
        forget() { probe = null; },
    };
}

// Une source par client (les écrans se redessinent souvent : un seul GET summary par fenêtre de `ttlMs`).
const sources = new WeakMap();
export function listenSourceOf(kaona) {
    if (!kaona || typeof kaona !== 'object') return createListenSource(null);
    if (!sources.has(kaona)) sources.set(kaona, createListenSource(kaona));
    return sources.get(kaona);
}
/** Les écrans peuvent-ils lire des statistiques de compte (Kaona ou Last.fm) ? */
export const hasAccountStats = (kaona) => has(kaona, 'historyStats') || has(kaona, 'lastfmStats');
