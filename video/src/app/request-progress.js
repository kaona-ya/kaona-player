// L'avancement d'un film ou d'une série demandé au lecteur réseau (Lucas, 23 nov.) : le pourcentage, les Go qui restent, le
// temps qui reste, la vitesse, puis « Rangement » et « Disponible ». Sur la fiche (sous ses boutons) et en tête de
// « Mes demandes » (« En cours »), relu toutes les 15 s tant que c'est à l'écran et la fenêtre visible.
// Les données viennent de kaona-api (GET /v1/video/demandes/progression et /v1/video/demandes/en-cours) ; tant que
// ces routes manquent (404), rien ne s'affiche. `progress` va de 0 à 1, comme `downloads[].progress` des demandes.
// Le CSS est dans request-progress.css (importé par main.js : app.js est aussi lu par les tests de node).

import { L } from './i18n.js';
import { h, clear } from './dom.js';
import { posterOf } from './recos.js';

export const PROGRESS_STAGES = ['attente', 'telechargement', 'rangement', 'disponible', 'probleme', 'inconnu'];
const ACTIVE = new Set(['attente', 'telechargement', 'rangement', 'probleme']);
const REFRESH_MS = 15000;

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// « 48,9 » ; « 48 » plutôt que « 48,0 ».
const dec1 = (v) => v.toFixed(1).replace(/\.0$/, '').replace('.', ',');

/** L'étape, toujours l'une de PROGRESS_STAGES (une inconnue devient « inconnu »). */
export function progressStage(p) {
    const s = String((p && p.stage) || '').toLowerCase();
    return PROGRESS_STAGES.includes(s) ? s : 'inconnu';
}

/** Une demande qui avance encore : en attente, en téléchargement, au rangement, ou en panne. */
export const isActiveProgress = (p) => ACTIVE.has(progressStage(p));

/** Le pourcentage entier (0 à 100), ou null. `progress` va de 0 à 1. */
export function progressPercent(p) {
    const v = num(p && p.progress);
    if (v === null) return null;
    return Math.max(0, Math.min(100, Math.floor(v * 100)));
}

/** « 48,9 Go », « 125 Go », « 850 Mo » ; '' sans valeur. */
export function fmtGo(gb) {
    const v = num(gb);
    if (v === null || v < 0) return '';
    if (v < 1) return `${Math.max(1, Math.round(v * 1000))} ${L('Mo')}`;
    return v >= 100 ? `${Math.round(v)} ${L('Go')}` : `${dec1(v)} ${L('Go')}`;
}

/** « 23 Mo/s », « 4,2 Mo/s », « 1,2 Go/s » ; '' à l'arrêt ou sans valeur. */
export function fmtSpeed(mbs) {
    const v = num(mbs);
    if (v === null || v <= 0) return '';
    if (v >= 1000) return `${dec1(v / 1000)} ${L('Go')}/s`;
    return v < 10 ? `${dec1(v)} ${L('Mo')}/s` : `${Math.round(v)} ${L('Mo')}/s`;
}

/** « encore 1 h 12 », « encore 2 h 05 », « encore 2 h », « encore 12 min », « encore 1 j 3 h » ; '' sans valeur. */
export function fmtEta(sec, { bare = false } = {}) {
    const v = num(sec);
    // bare : la durée seule, sans « encore » (la place est courte sur une carte).
    const say = (long, short, vars) => L(bare ? short : long, vars);
    if (v === null || v <= 0) return '';
    if (v < 60) return say('encore moins d’une minute', 'moins d’une minute');
    const min = Math.round(v / 60);
    if (min < 60) return say('encore {n} min', '{n} min', { n: min });
    if (min < 24 * 60) {
        const hh = Math.floor(min / 60);
        const mm = min % 60;
        return mm ? say('encore {h} h {m}', '{h} h {m}', { h: hh, m: String(mm).padStart(2, '0') }) : say('encore {h} h', '{h} h', { h: hh });
    }
    const days = Math.floor(min / 1440);
    const hh = Math.round((min % 1440) / 60);
    return hh && hh < 24 ? say('encore {n} j {h} h', '{n} j {h} h', { n: days, h: hh }) : say('encore {n} j', '{n} j', { n: hh >= 24 ? days + 1 : days });
}

/** Les Go qui restent : ceux du serveur, sinon la taille moins ce qui est arrivé. */
function leftGbOf(p) {
    const left = num(p.leftGb);
    if (left !== null) return left;
    const size = num(p.sizeGb);
    const prog = num(p.progress);
    return size !== null && prog !== null ? Math.max(0, size * (1 - Math.min(1, prog))) : null;
}

/**
 * Ce que l'on affiche : { stage, tone ('accent' | 'dim' | 'red' | 'ok'), pct (0-100 ou null), bar ('fill' | 'busy' |
 * 'none'), text, episodes ('3 épisodes sur 10' ou '') }.
 */
export function progressView(p) {
    const stage = progressStage(p);
    const pct = progressPercent(p);
    const e = p && p.episodes;
    const total = e ? num(e.total) : null;
    const episodes = total ? L((num(e.done) || 0) > 1 ? '{a} épisodes sur {b}' : '{a} épisode sur {b}', { a: num(e.done) || 0, b: total }) : '';
    if (stage === 'telechargement') {
        const left = fmtGo(leftGbOf(p));
        const parts = [pct !== null ? `${pct} %` : '', left ? L(left.startsWith('1 ') ? '{taille} restant' : '{taille} restants', { taille: left }) : '', fmtEta(p.etaSec), fmtSpeed(p.speedMBs)].filter(Boolean);
        return { stage, tone: 'accent', pct, bar: pct !== null ? 'fill' : 'busy', text: parts.length ? parts.join(' · ') : L('Téléchargement…'), episodes };
    }
    if (stage === 'attente') return { stage, tone: 'dim', pct, bar: pct ? 'fill' : 'none', text: L('En attente…'), episodes };
    if (stage === 'rangement') return { stage, tone: 'accent', pct: 100, bar: 'busy', text: L('Arrivée sur Kaona…'), episodes };
    if (stage === 'probleme') {
        const why = String((p && p.problem) || '').trim();
        return { stage, tone: 'red', pct, bar: pct !== null ? 'fill' : 'none', text: why ? L('Problème : {e}', { e: why }) : L('Problème : le téléchargement est bloqué'), episodes };
    }
    if (stage === 'disponible') return { stage, tone: 'ok', pct: 100, bar: 'fill', text: L('Disponible'), episodes };
    return { stage, tone: 'dim', pct: null, bar: 'none', text: '', episodes };
}

// ─── L'affichage ───

// Le bloc d'avancement (fiche ou ligne de « En cours ») : la barre, puis la ligne de chiffres. Mis à jour sur place
// (la télé garde son focus, la page ne saute pas).
function progressBody() {
    const fill = h('span', { class: 'rqp-bar__fill' });
    const bar = h('div', { class: 'rqp-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
    const text = h('div', { class: 'rqp-text' });
    const sub = h('div', { class: 'rqp-sub' });
    return {
        nodes: [bar, text, sub],
        update(v) {
            bar.className = `rqp-bar is-${v.bar} is-${v.tone}`;
            fill.style.width = v.bar === 'fill' ? `${v.pct || 0}%` : '';
            if (v.pct !== null && v.bar === 'fill') bar.setAttribute('aria-valuenow', String(v.pct));
            else bar.removeAttribute('aria-valuenow');
            text.className = `rqp-text is-${v.tone}`;
            text.textContent = v.text;
            sub.textContent = v.episodes;
            sub.hidden = !v.episodes;
        },
    };
}

// Relit `load` toutes les 15 s tant que `el` est dans la page ; rien quand la fenêtre est cachée (elle relit dès
// qu'elle revient), ni pendant une lecture déjà en cours. `load` rend false pour s'arrêter.
function poll(el, load) {
    let busy = false;
    let timer = null;
    let stopped = false;
    const stop = () => {
        stopped = true;
        clearInterval(timer);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    };
    const tick = async (first = false) => {
        if (stopped || busy) return;
        if (!first && !el.isConnected) return stop();
        if (typeof document !== 'undefined' && document.hidden) return;
        busy = true;
        let again = true;
        try {
            again = (await load()) !== false;
        } catch {
            again = true;
        }
        busy = false;
        if (!again || (!first && !el.isConnected)) stop();
    };
    const onVisible = () => {
        if (!document.hidden) tick();
    };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    timer = setInterval(() => tick(), REFRESH_MS);
    if (timer && typeof timer.unref === 'function') timer.unref();
    tick(true);
    return { stop, now: () => tick() };
}

const notThere = (err) => err && (err.status === 404 || err.status === 405 || err.status === 501);

/**
 * La fiche d'un film ou d'une série : le bloc d'avancement, placé juste après `after` (les boutons de la fiche).
 * Rien tant que la demande est inconnue ; « Disponible » et « Lire » quand elle arrive pendant que la fiche est
 * ouverte (`onAvailable` refait la fiche, qui trouve alors le film sur le lecteur réseau). Rend { refresh } : relire tout de
 * suite (après « Demander »).
 */
export function mountSheetProgress({ getKaona, getToken = () => '', tmdbId, type, after, onAvailable }) {
    const kaona = getKaona && getKaona();
    if (!after || !kaona || typeof kaona.requestProgress !== 'function' || (kaona.isSignedIn && !kaona.isSignedIn())) return { refresh() {} };
    const body = progressBody();
    const play = h('button', { class: 'btn btn--primary btn--sm rqp-play', type: 'button', hidden: true, onClick: () => onAvailable && onAvailable() }, 'Lire');
    const block = h('div', { class: 'rqp rqp--sheet', hidden: true, 'aria-live': 'polite' }, ...body.nodes, play);
    after.after(block);
    let seenActive = false;
    let poller = null;
    // Après « Demander » : la demande met un moment à apparaître, on relit encore un peu (8 × 15 s).
    let grace = 0;
    const load = async () => {
        let p;
        try {
            p = await kaona.requestProgress({ tmdb: tmdbId, type: type === 'tv' ? 'tv' : 'movie', jellyfinToken: getToken() });
        } catch (err) {
            if (notThere(err)) {
                block.hidden = true;
                return false;
            }
            return true; // le serveur ne répond pas : on garde ce qui est affiché
        }
        const v = progressView(p);
        if (isActiveProgress(p)) {
            seenActive = true;
            body.update(v);
            play.hidden = true;
            block.hidden = false;
            return true;
        }
        // Arrivé pendant que la fiche est ouverte : « Disponible », puis « Lire ». Déjà là à l'ouverture : rien (la
        // fiche le dit déjà).
        if (v.stage === 'disponible' && seenActive) {
            body.update(v);
            play.hidden = !onAvailable;
            block.hidden = false;
            return false;
        }
        block.hidden = true;
        return grace-- > 0;
    };
    poller = poll(block, load);
    return {
        refresh() {
            if (!block.isConnected) return;
            grace = 8;
            poller.stop();
            poller = poll(block, load);
        },
    };
}

/**
 * « En cours » en tête de « Mes demandes » : une ligne par demande qui avance (affiche, titre, barre, chiffres),
 * toucher ouvre la fiche. Caché quand il n'y a rien ou que kaona-api n'a pas encore la route.
 * `posterFor(tmdbId, type)` : le chemin d'affiche TMDB connu par ailleurs (la liste des demandes).
 */
export function requestsInProgressSection({ getKaona, getToken = () => '', go, posterFor }) {
    const rows = h('div', { class: 'rqp-list' });
    const section = h('section', { class: 'rqp-section', hidden: true }, h('h2', { class: 'section__title' }, 'En cours'), rows);
    const kaona = getKaona && getKaona();
    if (!kaona || typeof kaona.requestsInProgress !== 'function') return section;
    const byKey = new Map();
    const keyOf = (p) => `${p.type === 'tv' ? 'tv' : 'movie'}:${p.tmdbId}`;
    const rowFor = (p) => {
        const kind = p.type === 'tv' ? 'tv' : 'movie';
        const open = () => go(kind === 'tv' ? `#/serie/${p.tmdbId}` : `#/film/${p.tmdbId}`);
        const path = p.posterPath || (posterFor && posterFor(p.tmdbId, kind)) || '';
        const body = progressBody();
        const title = h('button', { class: 'rqp-row__title', type: 'button', onClick: open });
        const row = h(
            'article',
            { class: 'rqp rqp-row' },
            h('button', { class: 'rqp-row__art', type: 'button', 'aria-label': L('Fiche de « {titre} »', { titre: p.title || '' }), 'data-tv-key': `rqp:${kind}:${p.tmdbId}`, onClick: open }, path ? h('img', { src: posterOf(path), alt: '', loading: 'lazy' }) : h('span', { class: 'rqp-row__noart' })),
            h('div', { class: 'rqp-row__body' }, title, ...body.nodes)
        );
        return { row, title, body };
    };
    const load = async () => {
        let list;
        try {
            list = await kaona.requestsInProgress(getToken());
        } catch (err) {
            if (notThere(err)) {
                section.hidden = true;
                return false;
            }
            return true;
        }
        const items = (Array.isArray(list) ? list : (list && list.results) || []).filter((p) => p && p.tmdbId && progressStage(p) !== 'inconnu');
        const keep = new Set(items.map(keyOf));
        for (const [k, r] of byKey) if (!keep.has(k)) (r.row.remove(), byKey.delete(k));
        // Dans l'ordre du serveur (la plus récente en tête), les lignes déjà là gardent leur place dans le DOM.
        items.forEach((p, i) => {
            const k = keyOf(p);
            let r = byKey.get(k);
            if (!r) byKey.set(k, (r = rowFor(p)));
            r.title.textContent = p.title || `TMDB ${p.tmdbId}`;
            r.body.update(progressView(p));
            if (rows.children[i] !== r.row) rows.insertBefore(r.row, rows.children[i] || null);
        });
        if (!items.length) clear(rows);
        section.hidden = !items.length;
        return true;
    };
    poll(section, load);
    return section;
}
