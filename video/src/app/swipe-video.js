// « À découvrir » sur l'accueil Vidéo (Kaona Swipe, Lucas, 24 nov.) : une pile de trois cartes de verre, juste
// au-dessus de « Mes demandes ». À droite : « À voir » (le serveur l'y ajoute) ; à gauche : passer ; vers le haut
// ou un toucher : l'aperçu, une fenêtre de verre au centre (affiche, résumé, bande-annonce, fiche). Annuler revient
// sur le dernier geste, serveur compris. Clavier : ← ↑ →, Entrée (aperçu), Retour arrière (annuler).
// Le paquet du jour vient de kaona-api (GET /v1/swipe/paquet) ; pas encore en service (404) : la rubrique se cache.
// Construit à la main (createElement), comme towatch-video.js ; le calcul est dans swipe-core.js, le CSS dans
// swipe-video.css (chargé par main.js).

import {
    normalizeVideoDeck,
    cardMetaLine,
    peekMetaLine,
    countLabel,
    decideGesture,
    dragFace,
    dragTransform,
    throwOf,
    deckState,
    topCard,
    applyGesture,
    undoGesture,
    withServerRemaining,
    keptCount,
    appendDeck,
    wantMore,
    cardsLeft,
    deckKey,
    cardRoute,
    tmdbImage,
} from './swipe-core.js';
import { notifyToWatchChanged, toWatchToastAction, TOWATCH_HASH } from './towatch-video.js';
import { L } from './i18n.js';

const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
};
const button = (cls, text, onClick, label) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
};
const SVG = {
    keep: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    skip: '<path d="M6 6l12 12M18 6L6 18"/>',
    peek: '<path d="M6 14l6-6 6 6"/>',
    film: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M3.5 9h17M3.5 15h17M8 5v14M16 5v14"/>',
};
const svg = (name, size = 20) =>
    `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[name]}</svg>`;
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const LABEL = { keep: 'À voir', skip: 'Passer', peek: 'Aperçu' };

/**
 * La rubrique « À découvrir » : section() la rend (à chaque rendu de l'accueil), la pile et ce qu'on a fait
 * restent ici d'un rendu à l'autre (même profil, même jour).
 * - kaona : le client Kaolu Account (swipeDeck, swipeGesture) ;
 * - token() : le jeton Jellyfin du profil (X-Jellyfin-Token) ; profile() : ce qui distingue le profil ;
 * - nasId() : le serveur du profil (« Disponible sur Kaona » ouvre sa fiche) ; go(route) ;
 * - openTrailer(trailer, title) : la fenêtre des bandes-annonces de l'app ; toast(text) ; haptic(style).
 */
export function createVideoSwipe({ kaona, token = () => '', profile = () => '', nasId = () => '', go = () => {}, openTrailer = () => {}, toast = () => {}, haptic = () => {} } = {}) {
    let key = '';
    let state = null; // deckState, ou null tant que rien n'est lu
    let fetchedAt = 0;
    let loading = null;
    let gone = false; // 404 : pas encore en service, on ne redemande pas avant un moment
    let goneAt = 0;
    let busy = false; // un jeté en cours : on attend qu'il finisse
    let peekClose = null;
    // Un lot de plus (30 nov., le swipe qui apprend) : en cours, ou rien trouvé (pas d'autre essai avant MORE_DRY_MS).
    let moreLoading = null;
    let moreDryAt = 0;
    const MORE_DRY_MS = 10 * 60 * 1000;
    const say = (t, opts) => { try { toast(t, opts); } catch { /* rien */ } };
    const tok = () => { try { return token() || ''; } catch { return ''; } };

    function load(force = false) {
        const k = deckKey(`${(kaona.me && kaona.me() && kaona.me().id) || ''}:${profile() || tok()}`);
        if (k !== key) { key = k; state = null; fetchedAt = 0; gone = false; moreDryAt = 0; }
        if (gone && Date.now() - goneAt < 30 * 60 * 1000) return Promise.resolve(null);
        if (!force && state && Date.now() - fetchedAt < 10 * 60 * 1000) return Promise.resolve(state);
        if (loading) return loading;
        const asked = key;
        loading = kaona
            .swipeDeck('video', tok())
            .then((res) => {
                if (asked !== key) return state;
                if (res == null) { gone = true; goneAt = Date.now(); state = null; return null; }
                const deck = normalizeVideoDeck(res);
                // Une relecture garde ce qu'on a fait (annuler) tant que la pile est la même.
                if (state && deck && state.cards.length && deck.cards.length && state.cards[state.index]?.id === deck.cards[0]?.id) {
                    state = withServerRemaining(state, deck.remaining);
                } else state = deck ? deckState(deck) : null;
                fetchedAt = Date.now();
                return state;
            })
            .catch(() => state)
            .finally(() => { loading = null; });
        return loading;
    }

    /**
     * Près du bout de la pile, un lot de plus (30 nov.) : le serveur le fait après les gestes du jour, il tient donc
     * compte de ce qui vient d'être gardé ou passé. Rien de nouveau (serveur d'avant, plus rien à proposer) : la pile
     * finit comme avant (« Tu as tout vu »), pas d'autre essai avant 10 min.
     */
    function more() {
        if (moreLoading || !state || !wantMore(state) || typeof kaona.swipeDeck !== 'function') return moreLoading;
        if (moreDryAt && Date.now() - moreDryAt < MORE_DRY_MS) return null;
        const asked = key;
        moreLoading = kaona
            .swipeDeck('video', tok(), { more: true, have: cardsLeft(state) })
            .then((res) => {
                if (asked !== key || !state) return;
                const r = appendDeck(state, res ? normalizeVideoDeck(res) : null);
                if (!r.added) { moreDryAt = Date.now(); return; }
                moreDryAt = 0;
                const wasEmpty = !topCard(state);
                state = r.state;
                if (wasEmpty || !busy) paintDeck();
            })
            .catch(() => { moreDryAt = Date.now(); })
            .finally(() => {
                moreLoading = null;
                if (state && !topCard(state)) paintDeck();
            });
        return moreLoading;
    }

    /** Envoie un geste ; en cas d'échec, la pile revient comme avant et un mot le dit. */
    function send(id, action, revert) {
        if (typeof kaona.swipeGesture !== 'function') return;
        kaona
            .swipeGesture('video', id, action, tok())
            .then((r) => {
                if (r && state && action !== 'peek') state = withServerRemaining(state, r.remaining);
                paintCount();
                // Le serveur a ajouté (ou retiré) le titre de « À voir » : la rangée de l'accueil et la page le montrent.
                if (action === 'keep' || action === 'undo') notifyToWatchChanged();
            })
            .catch((e) => {
                if (action === 'peek') return;
                if (revert) revert();
                say(e && e.status === 404 ? 'La découverte n’est pas encore en service.' : 'Pas enregistré : ' + ((e && e.message) || e));
            });
    }

    // Les éléments du rendu courant (un seul accueil à la fois).
    let ui = null;

    function paintCount() {
        if (!ui || !state) return;
        ui.pill.textContent = countLabel(state.remaining);
        ui.undo.disabled = !state.history.length;
        const empty = !topCard(state);
        for (const b of [ui.skip, ui.peek, ui.keep]) b.disabled = empty;
    }

    // Le panneau de droite (bureau) : le détail de la carte du dessus, mis à jour à chaque geste.
    function paintDetail() {
        if (!ui || !ui.detail) return;
        const d = ui.detail;
        const c = state && topCard(state);
        d.classList.toggle('is-empty', !c);
        d.replaceChildren();
        if (!c) return;
        const bg = el('div', 'kvswipe-detail__bg');
        const src = tmdbImage(c.backdropPath, 'w780') || tmdbImage(c.posterPath, 'w500');
        if (src) {
            const img = el('img');
            img.src = src;
            img.alt = '';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            img.draggable = false;
            bg.append(img);
        }
        const body = el('div', 'kvswipe-detail__body');
        if (c.onNas) body.append(el('span', 'kvswipe-peek__nas', L('Disponible sur Kaolu')));
        else body.append(el('div', 'kvswipe-detail__kind', c.kind === 'tv' ? L('Série') : L('Film')));
        body.append(el('h3', 'kvswipe-detail__title', c.title));
        const meta = peekMetaLine(c);
        if (meta) body.append(el('div', 'kvswipe-detail__meta', meta));
        if (c.synopsis) body.append(el('p', 'kvswipe-detail__syn', c.synopsis));
        if (c.why && c.why.text) body.append(el('div', 'kvswipe-card__why kvswipe-detail__why', c.why.text));
        d.append(bg, body);
    }

    // La carte : l'affiche seule, en hauteur (2:3) ; le titre, l'année, la durée et le résumé sont dans le panneau
    // de droite (Lucas, 25 nov.). Sans affiche : le titre écrit sur la vitre.
    function cardEl(c, top) {
        const card = el('div', 'kvswipe-card');
        card.dataset.id = c.id;
        const content = el('div', 'kvswipe-card__content');
        const src = tmdbImage(c.posterPath, 'w342');
        if (src) {
            const img = el('img', 'kvswipe-card__poster');
            img.src = src;
            img.alt = '';
            img.loading = top ? 'eager' : 'lazy';
            img.decoding = 'async';
            img.referrerPolicy = 'no-referrer';
            img.draggable = false;
            content.append(img);
        } else {
            const none = el('div', 'kvswipe-card__none');
            none.innerHTML = svg('film', 28);
            none.append(el('strong', null, c.title));
            content.append(none);
        }
        card.append(content);
        for (const a of ['keep', 'skip', 'peek']) {
            const tag = el('div', `kvswipe-tag kvswipe-tag--${a}`);
            tag.innerHTML = svg(a);
            tag.append(el('span', null, LABEL[a]));
            tag.setAttribute('aria-hidden', 'true');
            card.append(tag);
        }
        return card;
    }

    function setFace(card, face) {
        card.querySelector('.kvswipe-card__content').style.opacity = String(face.content);
        card.querySelector('.kvswipe-tag--keep').style.opacity = String(face.keep);
        card.querySelector('.kvswipe-tag--skip').style.opacity = String(face.skip);
        card.querySelector('.kvswipe-tag--peek').style.opacity = String(face.peek);
    }

    /** La pile : jusqu'à trois cartes, celle du dessus en dernier. arrive : les cartes avancent d'un cran (après un jeté). */
    function paintDeck(arrive = false) {
        if (!ui || !state) return;
        const { deck } = ui;
        deck.replaceChildren();
        paintCount();
        paintDetail();
        const c0 = topCard(state);
        if (!c0 && (moreLoading || (wantMore(state) && !(moreDryAt && Date.now() - moreDryAt < MORE_DRY_MS)))) {
            // Le lot de plus arrive : pas encore « Tu as tout vu ».
            if (!moreLoading) more();
            const wait = el('div', 'kvswipe-done');
            wait.append(el('strong', null, L('Encore quelques titres…')), el('span', null, L('Choisis d’après ce que tu viens de garder ou de passer.')));
            deck.append(wait);
            deck.setAttribute('aria-label', L('Lot suivant en chargement'));
            return;
        }
        if (!c0) {
            const done = el('div', 'kvswipe-done');
            const n = keptCount(state);
            done.append(el('strong', null, L('Tu as tout vu')), el('span', null, (n ? `${L(n > 1 ? '{n} ajoutés à « À voir » aujourd’hui.' : '{n} ajouté à « À voir » aujourd’hui.', { n })} ` : '') + L('Reviens demain pour un nouveau paquet.')));
            if (n) {
                const see = el('button', 'kvswipe-btn kvswipe-done__see', L('Voir « À voir »'));
                see.type = 'button';
                see.addEventListener('click', () => go(TOWATCH_HASH));
                done.append(see);
            }
            deck.append(done);
            deck.setAttribute('aria-label', L('Pile terminée'));
            return;
        }
        const last = Math.min(state.index + 2, state.cards.length - 1);
        const els = [];
        for (let k = last; k >= state.index; k--) {
            const depth = k - state.index;
            const card = cardEl(state.cards[k], depth === 0);
            card.classList.add(`is-depth${depth}`);
            if (arrive && !reduceMotion()) {
                card.classList.remove(`is-depth${depth}`);
                card.classList.add(`is-depth${depth + 1}`, 'is-arriving');
            }
            deck.append(card);
            els.push([card, depth]);
        }
        if (arrive && !reduceMotion()) {
            requestAnimationFrame(() => requestAnimationFrame(() => {
                for (const [card, depth] of els) { card.classList.remove(`is-depth${depth + 1}`, 'is-arriving'); card.classList.add(`is-depth${depth}`); }
            }));
        }
        deck.setAttribute('aria-label', `${c0.title}, ${cardMetaLine(c0)}. ${L('Flèche droite : À voir ; gauche : passer ; haut : aperçu.')}`);
        bind(deck.lastElementChild);
    }

    /** Garder ou passer la carte du dessus : elle part, la suivante avance, le serveur est prévenu. */
    function act(action, vx = 0) {
        if (busy || !state || !ui) return;
        const c = topCard(state);
        if (!c) return;
        if (action === 'peek') return openPeek(c);
        busy = true;
        const card = ui.deck.lastElementChild;
        const before = state;
        state = applyGesture(state, action);
        const t = throwOf(action, vx);
        if (card && card.classList.contains('kvswipe-card') && !reduceMotion()) {
            card.classList.remove('is-dragging');
            card.style.transition = `transform ${t.ms}ms cubic-bezier(.3,.7,.4,1), opacity ${t.ms}ms ease`;
            setFace(card, dragFace(action === 'keep' ? 200 : -200, 0, 320));
            card.style.transform = t.transform;
            card.style.opacity = '0';
        }
        try { haptic(action === 'keep' ? 'medium' : 'light'); } catch { /* rien */ }
        // « Voir À voir » dans le message (Lucas, 25 nov. : il ne trouvait pas où allaient les films gardés).
        if (action === 'keep') say(L('« {titre} » ajouté à « À voir »', { titre: c.title }), { action: toWatchToastAction(go) });
        else say('Passé');
        send(c.id, action, () => {
            // Le serveur a refusé : la carte revient, seulement si rien d'autre n'a bougé depuis.
            if (state && state.history.length && state.history[state.history.length - 1].id === c.id) { state = before; paintDeck(); }
        });
        setTimeout(() => { busy = false; paintDeck(true); }, reduceMotion() ? 0 : Math.min(t.ms, 260));
        // Le geste part d'abord (le lot suivant en tient compte), puis le lot est demandé.
        setTimeout(more, 400);
    }

    function undo() {
        if (busy || !state) return;
        const { state: next, undone } = undoGesture(state);
        if (!undone) return;
        const after = state;
        state = next;
        paintDeck();
        say('Annulé');
        send(undone.id, 'undo', () => { state = after; paintDeck(); });
    }

    function spring(card) {
        card.classList.remove('is-dragging');
        card.style.transition = '';
        card.style.transform = '';
        setFace(card, { content: 1, keep: 0, skip: 0, peek: 0 });
    }

    /** Le doigt ou la souris sur la carte du dessus. */
    function bind(card) {
        if (!card || !card.classList.contains('kvswipe-card')) return;
        let x0 = 0, y0 = 0, dx = 0, dy = 0, t0 = 0, id = null, crossed = false;
        card.addEventListener('pointerdown', (e) => {
            if (busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
            id = e.pointerId;
            x0 = e.clientX; y0 = e.clientY; dx = dy = 0; t0 = performance.now(); crossed = false;
            try { card.setPointerCapture(id); } catch { /* rien */ }
            card.classList.add('is-dragging');
        });
        card.addEventListener('pointermove', (e) => {
            if (e.pointerId !== id) return;
            dx = e.clientX - x0;
            // Vers le bas, la carte résiste (seul le haut a un sens).
            const raw = e.clientY - y0;
            dy = raw < 0 ? raw * 0.9 : raw * 0.15;
            const w = ui.deck.clientWidth || 320;
            card.style.transform = dragTransform(dx, dy, w);
            const face = dragFace(dx, dy, w);
            setFace(card, face);
            if (face.crossed !== crossed) { crossed = face.crossed; if (crossed) { try { haptic('light'); } catch { /* rien */ } } }
        });
        const end = (e) => {
            if (e.pointerId !== id) return;
            id = null;
            const ms = performance.now() - t0;
            const what = e.type === 'pointercancel' ? null : decideGesture({ dx, dy, ms, width: ui.deck.clientWidth || 320 });
            if (what === 'keep' || what === 'skip') return act(what, dx / Math.max(1, ms));
            spring(card);
            if (what === 'peek' || what === 'tap') { const c = topCard(state); if (c) openPeek(c); }
        };
        card.addEventListener('pointerup', end);
        card.addEventListener('pointercancel', end);
        card.addEventListener('lostpointercapture', (e) => { if (id !== null && e.pointerId === id) end({ ...e, type: 'pointercancel', pointerId: id }); });
    }

    /**
     * La tuile du résumé glissée comme l'affiche (Lucas, 26 nov. : « si je swipe le synopsis, ça swipe la rubrique
     * entière ») : le geste mène la carte du dessus, la tuile suit un peu, et elle revient en place à la fin.
     * Un bouton ou un lien de la tuile garde son toucher.
     */
    function bindDetail(detail) {
        let x0 = 0, y0 = 0, dx = 0, dy = 0, t0 = 0, id = null, card = null, crossed = false;
        const back = () => { detail.style.transition = 'transform .35s cubic-bezier(.2,.9,.25,1.1), opacity .25s'; detail.style.transform = ''; detail.style.opacity = ''; };
        detail.addEventListener('pointerdown', (e) => {
            if (busy || (e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('button, a, input')) return;
            card = ui && ui.deck.lastElementChild;
            if (!card || !card.classList.contains('kvswipe-card')) { card = null; return; }
            id = e.pointerId;
            x0 = e.clientX; y0 = e.clientY; dx = dy = 0; t0 = performance.now(); crossed = false;
            try { detail.setPointerCapture(id); } catch { /* rien */ }
            card.classList.add('is-dragging');
            detail.style.transition = 'none';
        });
        detail.addEventListener('pointermove', (e) => {
            if (e.pointerId !== id || !card) return;
            dx = e.clientX - x0;
            const raw = e.clientY - y0;
            dy = raw < 0 ? raw * 0.9 : raw * 0.15;
            const w = ui.deck.clientWidth || 320;
            card.style.transform = dragTransform(dx, dy, w);
            const face = dragFace(dx, dy, w);
            setFace(card, face);
            detail.style.transform = `translate3d(${Math.round(dx * 0.55)}px, 0, 0)`;
            detail.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 420));
            if (face.crossed !== crossed) { crossed = face.crossed; if (crossed) { try { haptic('light'); } catch { /* rien */ } } }
        });
        const end = (e) => {
            if (e.pointerId !== id || !card) return;
            id = null;
            const c0 = card;
            card = null;
            back();
            const ms = performance.now() - t0;
            const what = e.type === 'pointercancel' ? null : decideGesture({ dx, dy, ms, width: ui.deck.clientWidth || 320 });
            if (what === 'keep' || what === 'skip') return act(what, dx / Math.max(1, ms));
            spring(c0);
            if (what === 'peek' || what === 'tap') { const c = topCard(state); if (c) openPeek(c); }
        };
        detail.addEventListener('pointerup', end);
        detail.addEventListener('pointercancel', end);
        detail.addEventListener('lostpointercapture', (e) => { if (id !== null && e.pointerId === id) end({ ...e, type: 'pointercancel', pointerId: id }); });
    }

    // ---- L'aperçu : une fenêtre de verre au centre, rien de voilé derrière ----
    function openPeek(c) {
        if (peekClose) peekClose();
        send(c.id, 'peek');
        const back = document.activeElement;
        const catcher = el('div', 'kvswipe-catch');
        const pop = el('div', 'kvswipe-peek');
        pop.setAttribute('role', 'dialog');
        pop.setAttribute('aria-modal', 'false');
        pop.setAttribute('aria-label', L('Aperçu : {titre}', { titre: c.title }));
        pop.tabIndex = -1;
        const close = () => {
            if (!pop.isConnected) return;
            pop.classList.remove('is-open');
            document.removeEventListener('keydown', onKey, true);
            peekClose = null;
            const gone = () => { pop.remove(); catcher.remove(); };
            if (reduceMotion()) gone(); else setTimeout(gone, 180);
            if (back && back.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true });
            else if (ui && ui.deck.isConnected) ui.deck.focus({ preventScroll: true });
        };
        peekClose = close;
        const onKey = (e) => {
            // La bande-annonce ouverte par-dessus : Échap est à elle (app.js la ferme).
            if (document.querySelector('.trailer-modal')) return;
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
            else if (e.target && e.target.closest && e.target.closest('button') && (e.key === 'Enter' || e.key === ' ')) return;
            else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); decide(e.key === 'ArrowRight' ? 'keep' : 'skip'); }
        };
        const decide = (action) => {
            close();
            if (topCard(state) && topCard(state).id === c.id) act(action);
        };
        catcher.addEventListener('pointerdown', (e) => { e.preventDefault(); close(); });

        const art = el('div', 'kvswipe-peek__art');
        const src = tmdbImage(c.posterPath, 'w500');
        if (src) { const img = el('img'); img.src = src; img.alt = ''; img.referrerPolicy = 'no-referrer'; art.append(img); }
        else art.innerHTML = svg('film', 40);
        const body = el('div', 'kvswipe-peek__body');
        body.append(el('div', 'kvswipe-peek__kicker', c.why && c.why.text ? c.why.text : c.kind === 'tv' ? L('Série') : L('Film')));
        body.append(el('h2', 'kvswipe-peek__title', c.title));
        const meta = peekMetaLine(c);
        if (meta) body.append(el('div', 'kvswipe-peek__meta', meta));
        if (c.onNas) body.append(el('span', 'kvswipe-peek__nas', L('Disponible sur Kaolu')));
        if (c.synopsis) body.append(el('p', 'kvswipe-peek__syn', c.synopsis));
        const links = el('div', 'kvswipe-peek__row');
        if (c.trailer) links.append(button('kvswipe-btn', L('Bande-annonce'), () => { try { openTrailer(c.trailer, c.title); } catch { /* rien */ } }));
        const route = cardRoute(c, c.onNas ? nasId() : '');
        if (route) links.append(button('kvswipe-btn', L('Ouvrir la fiche'), () => { close(); go(route); }));
        const acts = el('div', 'kvswipe-peek__row kvswipe-peek__acts');
        acts.append(button('kvswipe-btn', L('Passer'), () => decide('skip')), button('kvswipe-btn kvswipe-btn--accent', L('À voir'), () => decide('keep')));
        if (links.childElementCount) body.append(links);
        body.append(acts);
        const x = button('kvswipe-peek__close', '×', close, L('Fermer l’aperçu'));
        pop.append(x, art, body);
        document.body.append(catcher, pop);
        document.addEventListener('keydown', onKey, true);
        requestAnimationFrame(() => { pop.classList.add('is-open'); pop.focus({ preventScroll: true }); });
    }

    /** La rubrique de l'accueil ; cachée tant qu'il n'y a pas de pile (ou si le serveur ne la connaît pas). */
    function section() {
        if (!kaona || typeof kaona.swipeDeck !== 'function' || !kaona.isSignedIn()) return null;
        const sec = el('section', 'section kvswipe');
        sec.hidden = true;
        const head = el('div', 'section__head');
        const pill = el('span', 'kvswipe-pill');
        pill.setAttribute('aria-live', 'polite');
        head.append(el('h2', 'section__title', L('À découvrir')), pill);
        const deck = el('div', 'kvswipe-deck');
        deck.tabIndex = 0;
        deck.setAttribute('role', 'group');
        // Les gestes, écrits sous la pile, sont les boutons eux-mêmes (Lucas, 25 nov.) : ← passer · ↑ aperçu · Annuler · garder →.
        const refocus = () => deck.focus({ preventScroll: true });
        const hint = (cls, text, label, onClick) => { const b = button('kvswipe-hint ' + cls, text, onClick, label); b.title = label; return b; };
        const skip = hint('kvswipe-hint--skip', '← passer', 'Passer', () => { act('skip'); refocus(); });
        const peek = hint('kvswipe-hint--peek', '↑ aperçu', 'Aperçu', () => { const c = topCard(state); if (c) openPeek(c); });
        const undoB = hint('kvswipe-hint--undo', 'Annuler', 'Annuler le dernier geste', () => { undo(); refocus(); });
        const keep = hint('kvswipe-hint--keep', 'garder →', 'Ajouter à « À voir »', () => { act('keep'); refocus(); });
        const mid = el('div', 'kvswipe-hints__mid');
        mid.append(peek, el('span', 'kvswipe-hints__dot', '·'), undoB);
        const hints = el('div', 'kvswipe-hints');
        hints.append(skip, mid, keep);
        const box = el('div', 'kvswipe-box');
        box.append(deck, hints);
        // Bureau : la pile d'affiches à gauche, le détail de la carte du dessus à droite ; étroit, le détail sous la pile.
        const detail = el('aside', 'kvswipe-detail');
        detail.setAttribute('aria-live', 'polite');
        const layout = el('div', 'kvswipe-layout');
        layout.append(box, detail);
        sec.append(head, layout);
        deck.addEventListener('keydown', (e) => {
            const k = e.key;
            if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'Enter', 'Backspace'].includes(k) || e.ctrlKey || e.metaKey || e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            if (k === 'Backspace') return undo();
            if (k === 'ArrowRight') return act('keep');
            if (k === 'ArrowLeft') return act('skip');
            const c = topCard(state);
            if (c) openPeek(c);
        });
        ui = { sec, deck, pill, skip, peek, keep, undo: undoB, detail };
        bindDetail(detail);
        const mine = ui;
        let shown = null;
        const show = (s) => {
            if (ui !== mine || s === shown) return;
            shown = s;
            if (!s || (!s.cards.length && !s.history.length)) { sec.hidden = true; return; }
            sec.hidden = false;
            paintDeck();
        };
        if (state && key === deckKey(`${(kaona.me && kaona.me() && kaona.me().id) || ''}:${profile() || tok()}`)) show(state);
        load().then(show);
        return sec;
    }

    return { section, reload: () => load(true), closePeek: () => peekClose && peekClose() };
}
