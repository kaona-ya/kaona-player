// « À découvrir » (Kaona Swipe, 24 nov.) : ce qui se calcule sans page. Les cartes du paquet du jour (kaona-api
// GET /v1/swipe/paquet), le geste décidé par le doigt ou la souris, l'état de la pile (garder, passer, annuler),
// et les mots des cartes. Le DOM est dans swipe-video.js ; essais dans scripts/check-swipe.mjs.

import { parseTrailerUrl } from '../sources/jellyfin.js';
import { L } from './i18n.js';

const TMDB = 'https://image.tmdb.org/t/p/';
const TMDB_PATH = /^\/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$/i;

/** L'image TMDB d'un chemin (« /abc.jpg ») à la taille voulue ; une adresse https passe telle quelle. */
export function tmdbImage(path, size = 'w342') {
    const p = String(path || '').trim();
    if (TMDB_PATH.test(p)) return `${TMDB}${size}${p}`;
    if (/^https:\/\//i.test(p)) return p;
    return '';
}

/** « 2 h 04 », « 45 min » (TMDB donne des minutes) ; '' sans durée. */
export function runtimeLabel(minutes) {
    const m = Math.round(Number(minutes) || 0);
    if (m <= 0) return '';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${String(r).padStart(2, '0')}` : `${h} h`;
}

/** La bande-annonce d'une carte, quelle que soit sa forme (adresse, { url, name }, { key } YouTube), prête pour la fenêtre des bandes-annonces. */
export function cardTrailer(t, title = '') {
    if (!t) return null;
    const name = (t && typeof t === 'object' && t.name) || (title ? `${title} — Bande-annonce` : 'Bande-annonce');
    let url = '';
    if (typeof t === 'string') url = t;
    else if (typeof t === 'object') url = t.url || (t.key && /^[A-Za-z0-9_-]{11}$/.test(String(t.key)) ? `https://www.youtube.com/watch?v=${t.key}` : '');
    if (!/^https?:\/\//i.test(String(url || ''))) return null;
    return parseTrailerUrl(url, String(name));
}

const str = (v, max = 400) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, max));
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

/** Une carte vidéo du serveur, nettoyée ; null si elle n'est pas utilisable (ni id, ni titre). */
export function normalizeVideoCard(c) {
    if (!c || typeof c !== 'object') return null;
    const id = str(c.id, 120);
    const title = str(c.title, 200);
    if (!id || !title) return null;
    const kind = c.kind === 'tv' ? 'tv' : 'movie';
    const why = c.why && typeof c.why === 'object' ? { text: str(c.why.text, 160), kind: str(c.why.kind, 40) } : { text: str(c.why, 160), kind: '' };
    return {
        id,
        kind,
        tmdbId: num(c.tmdbId),
        title,
        year: num(c.year),
        runtime: num(c.runtime),
        seasons: num(c.seasons),
        genres: (Array.isArray(c.genres) ? c.genres : []).map((g) => str(g && typeof g === 'object' ? g.name : g, 40)).filter(Boolean).slice(0, 6),
        posterPath: str(c.posterPath, 300),
        backdropPath: str(c.backdropPath, 300),
        synopsis: str(c.synopsis, 1400),
        trailer: cardTrailer(c.trailer, title),
        onNas: !!c.onNas,
        jellyfinId: str(c.jellyfinId, 80),
        why,
    };
}

/** La réponse du paquet, nettoyée : { date, total, remaining, cards }. null quand il n'y a rien à montrer du tout. */
export function normalizeVideoDeck(res) {
    if (!res || typeof res !== 'object') return null;
    const seen = new Set();
    const cards = [];
    for (const raw of Array.isArray(res.cards) ? res.cards : []) {
        const c = normalizeVideoCard(raw);
        if (!c || seen.has(c.id)) continue;
        seen.add(c.id);
        cards.push(c);
        if (cards.length >= 15) break;
    }
    const remaining = Number.isFinite(Number(res.remaining)) ? Math.max(0, Number(res.remaining)) : cards.length;
    const total = Number.isFinite(Number(res.total)) ? Math.max(0, Number(res.total)) : cards.length;
    return { date: str(res.date, 20), total: Math.max(total, cards.length), remaining: Math.max(remaining, cards.length), cards };
}

/** La ligne sous le titre d'une carte : « Film · 2023 · 2 h 04 », « Série · 2 saisons ». */
export function cardMetaLine(c) {
    if (!c) return '';
    const parts = [c.kind === 'tv' ? L('Série') : L('Film')];
    if (c.kind === 'tv') {
        if (c.seasons) parts.push(`${c.seasons} saison${c.seasons > 1 ? 's' : ''}`);
        else if (c.year) parts.push(String(c.year));
    } else {
        if (c.year) parts.push(String(c.year));
        const rt = runtimeLabel(c.runtime);
        if (rt) parts.push(rt);
    }
    return parts.join(' · ');
}

/** L'aperçu : « 2023 · 2 h 04 · Drame, Comédie » (série : les saisons à la place de la durée). */
export function peekMetaLine(c) {
    if (!c) return '';
    const parts = [];
    if (c.year) parts.push(String(c.year));
    if (c.kind === 'tv') { if (c.seasons) parts.push(`${c.seasons} saison${c.seasons > 1 ? 's' : ''}`); }
    else { const rt = runtimeLabel(c.runtime); if (rt) parts.push(rt); }
    if (c.genres && c.genres.length) parts.push(c.genres.slice(0, 3).join(', '));
    return parts.join(' · ');
}

/** La pastille du compte. */
export function countLabel(remaining) {
    const n = Math.max(0, Number(remaining) || 0);
    return n ? L('{n} à découvrir', { n }) : L('Terminé');
}

// ---- Le geste ----

export const SWIPE = { throwRatio: 0.32, throwVelocity: 0.55, peekPx: 70, tapPx: 6, tapMs: 350, facePx: 90 };

/**
 * Ce que décide un geste relâché : 'keep' (à droite), 'skip' (à gauche), 'peek' (vers le haut), 'tap' (un simple
 * toucher, qui vaut aperçu), ou null (la carte revient à sa place).
 * dx, dy : le déplacement (px, dy négatif vers le haut) ; ms : la durée ; width : la largeur de la pile.
 */
export function decideGesture({ dx = 0, dy = 0, ms = 1000, width = 320 } = {}) {
    const t = Math.max(1, Number(ms) || 1);
    const w = Math.max(1, Number(width) || 1);
    if (Math.hypot(dx, dy) <= SWIPE.tapPx && t <= SWIPE.tapMs) return 'tap';
    const vx = dx / t;
    if (-dy > Math.abs(dx) && -dy > SWIPE.peekPx) return 'peek';
    if (Math.abs(dy) > Math.abs(dx) * 1.5) return null;
    if (dx > w * SWIPE.throwRatio || vx > SWIPE.throwVelocity) return 'keep';
    if (dx < -w * SWIPE.throwRatio || vx < -SWIPE.throwVelocity) return 'skip';
    return null;
}

/** Pendant le geste : l'effacement du contenu, le mot qui apparaît, et si le seuil est passé (petit retour haptique). */
export function dragFace(dx = 0, dy = 0, width = 320) {
    const up = -dy > Math.abs(dx);
    const p = Math.min(1, Math.max(Math.abs(dx), -dy, 0) / SWIPE.facePx);
    const crossed = up ? -dy > SWIPE.peekPx : Math.abs(dx) > Math.max(1, width) * SWIPE.throwRatio;
    return {
        content: 1 - p,
        keep: !up && dx > 0 ? p : 0,
        skip: !up && dx < 0 ? p : 0,
        peek: up ? p : 0,
        crossed,
        action: crossed ? (up ? 'peek' : dx > 0 ? 'keep' : 'skip') : null,
    };
}

/** La transformation de la carte tenue : déplacement, bascule en 3D (rotateY) et légère rotation (rotateZ). */
export function dragTransform(dx = 0, dy = 0, width = 320) {
    const w = Math.max(1, width);
    const r = (n) => Math.round(n * 100) / 100;
    return `translate3d(${r(dx)}px, ${r(dy)}px, 0) rotateY(${r((-dx / w) * 22)}deg) rotateZ(${r((dx / w) * 6)}deg)`;
}

/** Le jeté : la carte part du côté du geste, plus vite quand le geste était vif (ms). */
export function throwOf(action, vx = 0) {
    const dir = action === 'keep' ? 1 : -1;
    const speed = Math.min(2.5, Math.abs(Number(vx) || 0));
    return { transform: `translate3d(${dir * 130}%, 0, 0) rotateY(${dir * -28}deg) rotateZ(${dir * 8}deg)`, ms: Math.round(Math.max(180, 380 - speed * 80)) };
}

// ---- La pile ----

/** L'état de la pile : les cartes, celle du dessus (index), ce qui a été fait (pour annuler), le reste du jour. */
export function deckState(deck) {
    const cards = (deck && deck.cards) || [];
    return { cards, index: 0, history: [], remaining: deck ? deck.remaining : cards.length, total: deck ? deck.total : cards.length };
}

export const topCard = (s) => (s && s.index < s.cards.length ? s.cards[s.index] : null);

/** Garder ou passer la carte du dessus. Rien quand la pile est vide. */
export function applyGesture(s, action) {
    const c = topCard(s);
    if (!c || (action !== 'keep' && action !== 'skip')) return s;
    return { ...s, index: s.index + 1, history: [...s.history, { id: c.id, action, index: s.index }], remaining: Math.max(0, s.remaining - 1) };
}

/** Annuler le dernier geste : la carte revient dessus. { state, undone } (undone : le geste annulé, ou null). */
export function undoGesture(s) {
    const last = s && s.history.length ? s.history[s.history.length - 1] : null;
    if (!last) return { state: s, undone: null };
    return { state: { ...s, index: last.index, history: s.history.slice(0, -1), remaining: s.remaining + 1 }, undone: last };
}

/** Le reste annoncé par le serveur après un geste (s'il le dit), sans descendre sous les cartes encore là. */
export function withServerRemaining(s, remaining) {
    if (!Number.isFinite(Number(remaining))) return s;
    return { ...s, remaining: Math.max(Number(remaining), s.cards.length - s.index) };
}

/** Encore combien de cartes à montrer avant le bout de la pile. */
export const cardsLeft = (s) => (s ? Math.max(0, s.cards.length - s.index) : 0);

/** Un lot de plus est à demander (30 nov.) : à MORE_AT cartes du bout ou moins. */
export const MORE_AT = 3;
export const wantMore = (s) => !!s && s.cards.length > 0 && cardsLeft(s) <= MORE_AT;

/**
 * Le lot de plus ajouté à la pile (30 nov.) : les cartes nouvelles seulement, au bout, ce qu'on a fait gardé (annuler).
 * Renvoie { state, added } ; un serveur d'avant (qui rend le même paquet) n'ajoute rien.
 */
export function appendDeck(s, deck) {
    if (!s || !deck || !Array.isArray(deck.cards)) return { state: s, added: 0 };
    const have = new Set(s.cards.map((c) => c.id));
    const fresh = deck.cards.filter((c) => c && c.id && !have.has(c.id));
    if (!fresh.length) return { state: s, added: 0 };
    const cards = [...s.cards, ...fresh];
    return { state: { ...s, cards, remaining: Math.max(s.remaining + fresh.length, cards.length - s.index), total: Math.max(Number(deck.total) || 0, cards.length) }, added: fresh.length };
}

/** Combien ont été gardées aujourd'hui (le mot de fin). */
export const keptCount = (s) => (s ? s.history.filter((h) => h.action === 'keep').length : 0);

/** La clé du paquet en mémoire : le profil (son jeton Jellyfin, son Kaolu Account) et le jour. */
export function deckKey(profile, now = new Date()) {
    const d = now instanceof Date ? now : new Date(now);
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return `${String(profile || '')}|${day}`;
}

/** Où mène « Ouvrir la fiche » : la fiche Kaona du lecteur réseau quand le titre y est, sinon la fiche TMDB. */
export function cardRoute(c, nasServerId = '') {
    if (!c) return '';
    if (c.onNas && c.jellyfinId && nasServerId) return `#/item/${nasServerId}/${c.jellyfinId}`;
    if (!c.tmdbId) return '';
    return c.kind === 'tv' ? `#/serie/${c.tmdbId}` : `#/film/${c.tmdbId}`;
}
