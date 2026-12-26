// L'épisode d'avant et celui d'après, dans toute la série : la saison en cours d'abord, puis la saison d'à côté quand
// on est à son bord. Les épisodes spéciaux forment une suite à eux : on n'y entre pas depuis une saison, et on n'en
// sort pas vers une saison. Un épisode que le serveur connaît sans l'avoir (fiche sans fichier) est sauté.
// Sans DOM ni réseau à lui (scripts/check-episode-nav.mjs) : `getEpisodes` et `getSeasons` viennent du client Jellyfin.

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Un épisode spécial (saison 0 du serveur). */
export const isSpecial = (ep) => !!ep && (ep.special === true || num(ep.seasonNumber) === 0);

/** Un épisode qui a un fichier : une fiche seule ne se lit pas. */
export const isOnServer = (ep) => !!(ep && ep.rawId) && ep.missing !== true;

const pad = (n) => String(n).padStart(2, '0');

/** « S02E05 », « S00E03 » pour un spécial, '' quand le serveur ne donne aucun numéro. */
export function episodeCode(ep) {
    if (!ep) return '';
    const e = num(ep.episodeNumber);
    const s = isSpecial(ep) ? 0 : num(ep.seasonNumber);
    if (e == null && s == null) return '';
    return `S${pad(s ?? 1)}${e == null ? '' : `E${pad(e)}`}`;
}

/** « S02E05 · Le titre ». */
export const episodeName = (ep) => [episodeCode(ep), ep && ep.title].filter(Boolean).join(' · ');

// Les épisodes de la même suite (la saison ou les spéciaux), dans l'ordre des numéros ; sans numéro, l'ordre du serveur.
function ordered(list, special) {
    return (Array.isArray(list) ? list : [])
        .filter((ep) => ep && ep.rawId && isSpecial(ep) === special)
        .map((ep, at) => ({ ep, at, s: num(ep.seasonNumber) ?? 0, n: num(ep.episodeNumber) }))
        .sort((a, b) => a.s - b.s || (a.n ?? Infinity) - (b.n ?? Infinity) || a.at - b.at)
        .map((x) => x.ep);
}

const lastNumber = (ep) => Math.max(num(ep.episodeNumber) ?? 0, num(ep.episodeNumberEnd) ?? 0);

// Le même épisode sous un autre fichier (deux versions, ou un fichier qui en contient plusieurs) : pas un voisin.
function sameEpisode(a, b) {
    if (a.rawId === b.rawId) return true;
    if (num(a.episodeNumber) == null || num(b.episodeNumber) == null || (num(a.seasonNumber) ?? 0) !== (num(b.seasonNumber) ?? 0)) return false;
    return num(a.episodeNumber) <= lastNumber(b) && num(b.episodeNumber) <= lastNumber(a);
}

function around(list, current) {
    const at = list.findIndex((ep) => ep.rawId === current.rawId);
    if (at < 0) return null;
    const here = list[at];
    const ok = (ep) => isOnServer(ep) && !sameEpisode(ep, here);
    return { here, prev: list.slice(0, at).reverse().find(ok) || null, next: list.slice(at + 1).find(ok) || null };
}

/** Combien d'épisodes manquent entre deux épisodes de la même saison (0 : ils se suivent, ou on ne sait pas). */
export function missingBetween(a, b) {
    if (!a || !b || num(a.episodeNumber) == null || num(b.episodeNumber) == null) return 0;
    if (isSpecial(a) || isSpecial(b) || num(a.seasonNumber) == null || num(a.seasonNumber) !== num(b.seasonNumber)) return 0;
    return Math.max(0, num(b.episodeNumber) - lastNumber(a) - 1);
}

// D'une saison à l'autre, les numéros ne se comparent pas (certaines séries ne repartent pas à 1) : seules comptent les
// fiches sans fichier que le serveur montre entre les deux.
function knownMissing(eps, a, b) {
    const gone = eps.filter((ep) => !isOnServer(ep) && !sameEpisode(ep, a) && !sameEpisode(ep, b));
    return gone.filter((ep, i) => !gone.slice(0, i).some((o) => sameEpisode(o, ep))).length;
}

/**
 * Les voisins de `current` : { prev, next, missing } (`missing` : les épisodes absents du serveur juste avant le
 * suivant). Une saison vide est passée. Une erreur du serveur pour la saison d'à côté laisse ce côté sans voisin.
 */
export async function findNeighbours(current, { getEpisodes, getSeasons }) {
    const none = { prev: null, next: null, missing: 0 };
    if (!current || !current.rawId || !current.seriesId) return none;
    const special = isSpecial(current);
    const own = ordered(await getEpisodes(current.seriesId, current.seasonId || ''), special);
    const found = around(own, current);
    if (!found) return none;
    let { prev, next } = found;
    // Ce qui sépare l'épisode en cours du suivant, d'une saison à l'autre.
    let between = own.slice(own.indexOf(found.here) + 1, next ? own.indexOf(next) : own.length);
    if (!special && current.seasonId && (!prev || !next)) {
        const seasons = (await Promise.resolve(getSeasons(current.seriesId)).catch(() => []))
            .filter((s) => s && s.id && !s.special)
            .sort((a, b) => (num(a.seasonNumber) ?? 0) - (num(b.seasonNumber) ?? 0));
        const at = seasons.findIndex((s) => s.id === current.seasonId);
        const look = async (list, after) => {
            const passed = [];
            for (const s of list) {
                let eps;
                try {
                    eps = ordered(await getEpisodes(current.seriesId, s.id), false);
                } catch {
                    return null;
                }
                const here = eps.filter(isOnServer);
                if (here.length && !after) return here[here.length - 1];
                if (here.length) {
                    between = [...between, ...passed, ...eps.slice(0, eps.indexOf(here[0]))];
                    return here[0];
                }
                passed.push(...eps);
            }
            return null;
        };
        if (at >= 0) {
            [prev, next] = await Promise.all([
                prev || look(seasons.slice(0, at).reverse(), false),
                next || look(seasons.slice(at + 1), true),
            ]);
        }
    }
    const sameSeason = next && num(next.seasonNumber) === num(found.here.seasonNumber);
    return { prev, next, missing: !next ? 0 : sameSeason || special ? missingBetween(found.here, next) : knownMissing(between, found.here, next) };
}

/** Un épisode d'une série : il peut avoir des voisins. */
export const hasNeighbours = (s) => !!(s && s.seriesId && s.rawId && (s.itemType === 'Episode' || s.episodeNumber != null));

/** Une touche média « suivant » ou « précédent » (`side` : 'next', 'prev'). Une série la garde pour elle : l'épisode d'à
 *  côté, ou une phrase au bout de la série, rien tant que le serveur n'a pas répondu. `false` : pas une série. */
export function stepFromKey(s, side, { play, say }) {
    if (!hasNeighbours(s)) return false;
    if (side === 'prev' ? s.prevEpisode : s.nextEpisode) play(side);
    else if (s.neighbours === 'known') say(side === 'prev' ? 'C’est le premier épisode' : 'C’est le dernier épisode');
    return true;
}

const SAME_SEC = 2;
// Sans point de comparaison venu du serveur, sa date et l'heure d'ici : l'écart de deux horloges à l'heure, et celui
// d'une position envoyée toutes les dix secondes.
const CLOCKS_MS = 30000;
const REPORT_SEC = 15;

/** L'épisode a été joué, d'après le serveur, bien après `at` (l'heure de cet appareil). */
export const playedAfter = (ep, at) => (Date.parse((ep && ep.lastPlayedAt) || '') || 0) > at + CLOCKS_MS;

/** Où chaque épisode a été quitté pour un autre, à la seconde près, tant que le lecteur reste ouvert. Un épisode qui
 *  repart, ou le lecteur fermé : c'est la position du serveur qui compte de nouveau. Elle compte aussi quand elle a
 *  bougé depuis le départ : l'épisode a avancé, ou fini, sur un autre appareil. */
export function createLeftAt() {
    const left = new Map();
    // Le serveur comparé à lui-même : une position oubliée (0) ne dit rien, sauf si l'épisode vient d'être vu.
    const elsewhere = (was, ep) => {
        const pos = num(ep.positionSec) ?? 0;
        const since = was.server;
        const moved = pos > SAME_SEC && Math.abs(pos - (since ? since.positionSec : was.positionSec)) > (since ? SAME_SEC : REPORT_SEC);
        const finished = !!ep.watched && !(since && since.watched);
        return (moved || finished) && (!!since || playedAfter(ep, was.at));
    };
    return {
        leave: (id, { positionSec = 0, durationSec = 0, ended = false, at = Date.now() } = {}) => void left.set(id, { positionSec, durationSec, ended, at, server: null }),
        /** Ce que le serveur dit d'un épisode voisin ; seule sa première réponse après le départ sert de repère. */
        listed: (ep) => {
            const was = left.get(ep.id);
            if (was && !was.server) was.server = { positionSec: num(ep.positionSec) ?? 0, watched: !!ep.watched };
        },
        started: (id) => void left.delete(id),
        closed: () => left.clear(),
        /** La position retenue pour cet épisode, sinon celle qu'il porte. */
        seen: (ep) => {
            const was = left.get(ep.id);
            return was && !elsewhere(was, ep) ? was : ep;
        },
    };
}

/** Où reprendre un épisode : sa position, ou le début s'il était à peine commencé, presque fini, ou quitté pendant sa
 *  carte de fin (`ended`) : reprendre là relancerait aussitôt l'enchaînement. */
export function resumePoint(positionSec, durationSec, ended = false) {
    if (ended) return 0;
    const pos = num(positionSec) ?? 0;
    const dur = num(durationSec) ?? 0;
    if (pos <= 5) return 0;
    return dur > 0 && pos >= dur - Math.min(120, dur * 0.05) ? 0 : pos;
}
