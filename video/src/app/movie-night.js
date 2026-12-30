// « Soirée film à deux » (lot 6, Lucas, 22 nov.) : ce qui se voit dans Kaona Video.
//   - « Inviter à regarder » d'une fiche de film : un panneau de verre léger, un ami (les personnes qu'il suit, avec
//     une recherche), un jour (« Ce soir », « Demain » ou une date), une heure (21:00), « Envoyer l'invitation »
//     (kaona-api duo.js envoie le message ; Kaona Music montre l'invitation et le rappel) ;
//   - #/film/<id>?duo=<id> (le « Rejoindre » de Kaona Music) : la fiche, puis le panneau « Soirée film » (avec qui,
//     où il en est), le film cherché sur son Jellyfin et lancé en pause à 0, sans son, jusqu'au départ commun ;
//   - dans le lecteur, une petite pastille « Avec Bruno » (un point quand on est ensemble, « Rattrapage… ») ;
//     des toasts quand l'autre met en pause, s'absente ou revient.
// Le moteur est dans movie-sync.js, le reste sans écran dans movie-sync-core.js. Le CSS : movie-night.css (main.js).
// Construit à la main (createElement) : rien ne dépend du h() de cette app. Textes en français seulement (Kaona Video
// n'a pas de traductions).

import { L } from './i18n.js';
import { isScopeRefusal } from '../kaona-client/index.js';
import { createMovieSync } from './movie-sync.js';
import {
    cleanFilm, filmView, otherOf, firstName, joinPlan, partnerLine, overlayText, whenLabel, countdownLabel, startAtFrom,
    startAtProblem, pickablePeople, dayKey, serverNowOf, sharedPosition,
} from './movie-sync-core.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svg = (d, size = 18) => { const s = el('span', 'kvmn-icon'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`; return s; };
const ICON_DUO = '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/><circle cx="9.5" cy="11" r="1.6"/><circle cx="14.5" cy="11" r="1.6"/>';
const ICON_X = '<path d="M6 6l12 12M18 6 6 18"/>';
const button = (cls, label, onclick) => { const b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', onclick); return b; };
const say = (toast, m) => { try { toast(m); } catch { /* rien */ } };
const errText = (e) => (e && e.message) || String(e || 'erreur');

function avatar(p) {
    const pic = el('span', 'kvmn-pic');
    if (p && p.avatar && /^(https:|data:image\/)/.test(p.avatar)) { const img = el('img'); img.src = p.avatar; img.alt = ''; img.referrerPolicy = 'no-referrer'; pic.append(img); }
    else pic.textContent = String((p && (p.name || p.handle)) || '?').charAt(0).toUpperCase();
    return pic;
}

// ----- « Inviter à regarder » ------------------------------------------------------------------------------------

/** Le bouton d'une fiche de film. `film` : { tmdbId, title, year, posterPath }. Sans Kaolu Account : rien. */
export function movieInviteButton({ getKaona, film, toast = () => {} }) {
    const k = getKaona();
    const clean = cleanFilm(film);
    if (!clean || !k || typeof k.duoStart !== 'function' || !k.isSignedIn()) return null;
    const btn = el('button', 'btn kvmn-btn');
    btn.type = 'button';
    btn.append(svg(ICON_DUO, 17), el('span', null, L('Inviter à regarder')));
    btn.addEventListener('click', (e) => { e.stopPropagation(); openInviteSheet({ kaona: getKaona(), film: clean, toast }); });
    return btn;
}

/** « Ce soir à 21:00 », « Demain à 21:00 », sinon « Le vendredi 3 mai à 21:00 ». */
function dayLine(at) {
    const label = whenLabel(at);
    const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
    return days <= 1 ? label.replace(/^./, (c) => c.toUpperCase()) : L('Le {quand}', { quand: label });
}

function openInviteSheet({ kaona, film, toast }) {
    document.querySelector('.kvmn-sheet')?.remove();
    const sheet = el('div', 'kvmn-sheet');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', L('Inviter à regarder'));
    const close = () => { sheet.remove(); document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', outside, true); };
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    const outside = (e) => { if (!sheet.contains(e.target)) close(); };

    const head = el('div', 'kvmn-head');
    const titles = el('div', 'kvmn-head__txt');
    titles.append(el('b', null, L('Inviter à regarder')), el('small', null, film.year ? `${film.title} (${film.year})` : film.title));
    const x = button('kvmn-x', '', close); x.title = L('Fermer'); x.setAttribute('aria-label', L('Fermer')); x.append(svg(ICON_X, 16));
    head.append(svg(ICON_DUO, 20), titles, x);

    const field = el('input', 'kvmn-field'); field.type = 'search'; field.placeholder = L('Chercher parmi vos abonnements');
    const list = el('div', 'kvmn-list');
    list.append(el('p', 'kvmn-note', L('Chargement…')));

    // Le jour : ce soir, demain, ou une date.
    let day = 'tonight';
    const days = el('div', 'kvmn-chips');
    const date = el('input', 'kvmn-field kvmn-field--date'); date.type = 'date';
    const today = new Date();
    date.min = dayKey(today);
    date.max = dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 30));
    const chips = [['tonight', 'Ce soir'], ['tomorrow', 'Demain']].map(([v, label]) => {
        const c = button('kvmn-chip', label, () => { day = v; date.value = ''; paintWhen(); });
        c.dataset.v = v;
        return c;
    });
    date.addEventListener('change', () => { if (date.value) { day = date.value; paintWhen(); } });
    days.append(...chips, date);
    const time = el('input', 'kvmn-field kvmn-field--time'); time.type = 'time'; time.value = '21:00'; time.step = '300';
    time.addEventListener('input', () => paintWhen());
    const when = el('p', 'kvmn-when');
    const send = button('kvmn-send', L('Envoyer l’invitation'), () => go());
    send.disabled = true;

    const row = el('div', 'kvmn-row'); row.append(days, time);
    sheet.append(head, field, list, row, when, send);
    document.body.append(sheet);
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => document.addEventListener('pointerdown', outside, true), 0);

    let people = null;
    let chosen = null;
    const startAt = () => startAtFrom({ day, time: time.value }, Date.now());
    function paintWhen() {
        for (const c of chips) c.classList.toggle('is-on', c.dataset.v === day);
        const at = startAt();
        const problem = startAtProblem(at, Date.now());
        when.textContent = problem || (chosen ? L('Avec {nom}, {quand}', { nom: firstName(chosen), quand: whenLabel(at) }) : dayLine(at));
        when.classList.toggle('is-bad', !!problem);
        send.disabled = !chosen || !!problem;
    }
    function paintPeople() {
        list.replaceChildren();
        if (!people) return;
        const shown = pickablePeople(people, field.value);
        if (!shown.length) { list.append(el('p', 'kvmn-note', pickablePeople(people).length ? L('Personne de ce nom') : L('Vous ne suivez encore personne sur Kaolu'))); return; }
        for (const p of shown) {
            const b = button('kvmn-person' + (chosen && chosen.handle === p.handle ? ' is-on' : ''), '', () => { chosen = p; paintPeople(); paintWhen(); });
            const txt = el('span', 'kvmn-person__txt'); txt.append(el('b', null, p.name || p.handle), el('small', null, '@' + p.handle));
            b.append(avatar(p), txt);
            list.append(b);
        }
    }
    field.addEventListener('input', paintPeople);
    paintWhen();
    Promise.resolve(kaona.follows()).then((r) => { people = r || { following: [] }; paintPeople(); }).catch((e) => { list.replaceChildren(el('p', 'kvmn-note', L('Impossible : ') + errText(e))); });
    field.focus();

    async function go() {
        const at = startAt();
        if (!chosen || startAtProblem(at, Date.now())) return;
        send.disabled = true; send.textContent = L('Envoi…');
        try {
            await kaona.duoStart(chosen.handle, { film, startAt: at });
            say(toast, L('Invitation envoyée à {nom} : {quand}', { nom: firstName(chosen), quand: whenLabel(at) }));
            close();
        } catch (e) {
            const msg = e && e.status === 409 ? L('Une soirée film est déjà prévue avec {nom}', { nom: firstName(chosen) }) : e && e.status === 403 && !isScopeRefusal(e) ? L('{nom} ne peut pas recevoir d’invitation de votre part', { nom: firstName(chosen) }) : 'Impossible : ' + errText(e);
            say(toast, msg);
            send.disabled = false; send.textContent = L('Envoyer l’invitation');
        }
    }
}

// ----- la soirée : panneau, lecture, pastille du lecteur ---------------------------------------------------------

/**
 * `player` : l'adaptateur de movie-sync.js (activeSession, togglePlayPause, seekTo, le son retenu) ;
 * `findItem(tmdbId, f)` : le film sur son Jellyfin (ou null) ; `startHeld(item)` : la lecture lancée en pause à 0,
 * sans son ; `markLoaded()` : le voile de chargement retiré ; `closePlayer()` : le lecteur fermé.
 */
export function createMovieNight({ getKaona, toast = () => {}, player, findItem, startHeld, markLoaded = () => {}, closePlayer = () => {} }) {
    let panel = null;       // le panneau monté sur la fiche
    let ctx = null;         // { duoId, tmdbId, f }
    let view = null;        // la dernière vue lue (avant le moteur, ou la sienne)
    let mine = '';          // ce qui se passe ici : '' | 'loading' | 'ready' | 'noFilm' | 'failed'
    let joining = '';       // la session en cours de lancement
    let refreshTimer = 0;

    const sync = createMovieSync({
        getKaona,
        player,
        onChange: (s) => { if (s.view) view = s.view; paint(); paintOverlay(); },
        onEvent: (ev, v, reason) => {
            const n = firstName(otherOf(v || view));
            if (ev === 'paused') say(toast, L('{nom} a mis en pause', { nom: n }));
            else if (ev === 'resumed') say(toast, L('{nom} a repris la lecture', { nom: n }));
            else if (ev === 'left') say(toast, L('{nom} s’est absenté', { nom: n }));
            else if (ev === 'back') say(toast, L('{nom} est de retour', { nom: n }));
            else if (ev === 'noFilm') say(toast, L('{nom} n’a pas ce film sur son Jellyfin', { nom: n }));
            else if (ev === 'ended') say(toast, L('{nom} a quitté la soirée film', { nom: n }));
            else if (ev === 'finished' && reason === 'declined') say(toast, L('{nom} ne peut pas cette fois', { nom: n }));
            else if (ev === 'finished' && reason === 'gone') say(toast, 'La soirée film n’existe plus');
            if (v) view = v;
            paint();
        },
    });

    const kaona = () => getKaona();
    const cur = () => (sync.id && sync.view ? sync.view : view);

    async function join() {
        if (!ctx || joining === ctx.duoId) return;
        const c = ctx;
        joining = c.duoId;
        sync.start(c.duoId, cur());
        mine = 'loading';
        paint();
        try {
            const v0 = cur();
            const item = await findItem(c.tmdbId, c.f, v0 && v0.film);
            if (!item) {
                mine = 'noFilm';
                paint();
                await sync.ready({ ready: false, hasFilm: false }).catch(() => {});
                return;
            }
            await startHeld(item);
            // Prêt une fois le film vraiment chargé (sa durée connue), en pause à 0 : 20 s au plus.
            const t0 = Date.now();
            while (Date.now() - t0 < 20000) {
                const s = player.session();
                if (!s) break;
                if (player.loaded ? player.loaded() : Number(s.duration) > 0) break;
                await new Promise((r) => setTimeout(r, 300));
            }
            if (!player.session()) { mine = 'failed'; paint(); await sync.ready({ ready: false, hasFilm: true }).catch(() => {}); return; }
            try { markLoaded(); } catch { /* rien */ }
            mine = 'ready';
            paint();
            await sync.ready({ ready: true, hasFilm: true });
        } catch (e) {
            mine = 'failed';
            say(toast, 'Soirée film : ' + errText(e));
            paint();
        } finally {
            if (joining === c.duoId) joining = '';
        }
    }

    // Partie d'ici : la session est finie pour les deux, rien ne se relance tout seul.
    function ended() {
        if (view) view = { ...view, state: 'ended' };
        mine = '';
        paint();
        paintOverlay();
    }

    function quit() {
        if (sync.id) sync.leave();
        else if (ctx) Promise.resolve(kaona().duoEnd(ctx.duoId)).catch(() => {});
        if (player.session()) closePlayer();
        ended();
    }

    async function answer(accept) {
        try {
            view = filmView(await kaona().duoAnswer(ctx.duoId, accept)) || view;
            if (!accept) say(toast, 'Invitation refusée');
        } catch (e) { say(toast, L('Impossible : ') + errText(e)); }
        plan();
    }

    /** Ce que la page fait de la session, maintenant. */
    function plan() {
        paint();
        const v = cur();
        if (!v || !ctx) return;
        if (joinPlan(v, Date.now()) === 'join' && !sync.id && !mine) join();
    }

    function paint() {
        if (!panel || !panel.isConnected) return;
        const v = cur();
        panel.replaceChildren();
        const head = el('div', 'kvmn-head');
        const txt = el('div', 'kvmn-head__txt');
        const o = otherOf(v);
        txt.append(el('b', null, L('Soirée film')), el('small', null, o ? L('Avec {nom}', { nom: o.name || '@' + o.handle }) : L('Chargement…')));
        head.append(o ? avatar(o) : svg(ICON_DUO, 20), txt);
        panel.append(head);
        if (!v) return;
        // La fiche n'a pas pu se charger : le film de la session (titre, affiche de TMDB).
        if (ctx && !ctx.f && v.film) {
            const fl = el('div', 'kvmn-film');
            if (v.film.posterPath) { const img = el('img'); img.src = `https://image.tmdb.org/t/p/w154${v.film.posterPath}`; img.alt = ''; img.referrerPolicy = 'no-referrer'; fl.append(img); }
            fl.append(el('b', null, v.film.year ? `${v.film.title} (${v.film.year})` : v.film.title));
            panel.append(fl);
        }
        const p = joinPlan(v, Date.now());
        if (v.startAt && p !== 'over') panel.append(el('p', 'kvmn-when', `${whenLabel(v.startAt).replace(/^./, (c) => c.toUpperCase())} · ${countdownLabel(v.startAt - Date.now())}`));
        const line = el('p', 'kvmn-state');
        const dot = el('span', 'kvmn-dot' + (o && o.ready ? ' is-on' : ''));
        line.append(dot, el('span', null, partnerLine(v)));
        panel.append(line);
        const me = mine === 'loading' ? 'Chargement du film depuis ton Jellyfin…'
            : mine === 'noFilm' ? 'Ce film n’est pas sur ton Jellyfin'
            : mine === 'failed' ? 'Le film ne s’est pas chargé'
            : mine === 'ready' ? (v.state === 'live' ? 'C’est parti' : 'Prêt, en pause au début du film') : '';
        if (me) panel.append(el('p', 'kvmn-mine' + (mine === 'noFilm' || mine === 'failed' ? ' is-bad' : ''), me));
        const acts = el('div', 'kvmn-actions');
        if (p === 'answer') acts.append(button('kvmn-send', L('J’y serai'), () => answer(true)), button('kvmn-ghost', L('Pas dispo'), () => answer(false)));
        else if (p === 'waitAnswer') acts.append(button('kvmn-ghost', L('Annuler l’invitation'), () => quit()));
        else if (p === 'early') acts.append(button('kvmn-send', L('Rejoindre maintenant'), () => join()), button('kvmn-ghost', L('Annuler'), () => quit()));
        else if (p === 'join') {
            if (mine === 'failed' || (!sync.id && !joining)) acts.append(button('kvmn-send', L('Rejoindre'), () => { mine = ''; join(); }));
            acts.append(button('kvmn-ghost', L('Quitter'), () => quit()));
        }
        if (acts.childNodes.length) panel.append(acts);
    }

    // La pastille du lecteur : redessinée à chaque dessin du lecteur (playerExtras), tenue à jour chaque seconde.
    function overlayContent(box) {
        const s = sync.state();
        const v = s.view || view;
        box.replaceChildren();
        box.classList.toggle('is-visible', !!s.running);
        if (!s.running || !v) return;
        let phase = s.phase;
        if (v.state !== 'live') phase = 'wait';
        box.classList.toggle('is-sync', phase === 'sync');
        box.append(el('span', 'kvmn-dot' + (phase === 'sync' ? ' is-on' : '')), el('span', null, overlayText(phase, v, s.startInMs)));
        // Le film partagé joue, celui d'ici reste en pause (un départ refusé sans geste) : « Lancer ».
        const loc = player.session();
        const pb = v.playback;
        if (v.state === 'live' && pb && pb.playing && loc && loc.paused && phase === 'sync' && sharedPosition(pb, serverNowOf({ serverNow: v.now, at: Date.now() }, Date.now())) > 0) {
            box.append(button('kvmn-mini', L('Lancer'), (e) => { e.stopPropagation(); player.release(); player.play(); }));
        }
        const q = button('kvmn-mini kvmn-mini--x', '', (e) => { e.stopPropagation(); quit(); });
        q.title = L('Quitter la soirée'); q.setAttribute('aria-label', L('Quitter la soirée')); q.append(svg(ICON_X, 13));
        box.append(q);
    }
    function paintOverlay() {
        const box = typeof document !== 'undefined' ? document.getElementById('osd-duo') : null;
        if (box) overlayContent(box);
    }

    function ensureRefresh() {
        if (refreshTimer) return;
        refreshTimer = setInterval(() => {
            paintOverlay();
            const live = panel && panel.isConnected;
            if (live && !sync.id) plan(); // l'heure approche : « Rejoindre » tout seul
            else if (live) paint();
            if (!live && !sync.id) { clearInterval(refreshTimer); refreshTimer = 0; }
        }, 1000);
    }

    return {
        /** #/film/<id>?duo=<id> : le panneau sur la fiche (`mount`), et le film lancé quand c'est l'heure. */
        async open({ duoId, tmdbId, f, mount }) {
            const same = ctx && ctx.duoId === duoId;
            ctx = { duoId, tmdbId, f };
            if (!same) { view = null; mine = ''; }
            panel = el('section', 'kvmn-panel');
            panel.setAttribute('aria-live', 'polite');
            mount.prepend(panel);
            ensureRefresh();
            paint();
            if (sync.id === duoId) return; // déjà en cours (la fiche redessinée)
            try {
                view = filmView(await kaona().duoRead(duoId, { after: 0, wait: false }));
            } catch (e) {
                view = null;
                panel.replaceChildren(el('p', 'kvmn-mine is-bad', e && e.status === 404 ? L('Cette soirée film n’existe plus') : L('Soirée film indisponible : ') + errText(e)));
                return;
            }
            if (!view || view.kind !== 'film') { panel.replaceChildren(el('p', 'kvmn-mine is-bad', L('Cette soirée film n’existe plus'))); return; }
            plan();
        },
        /** L'élément du lecteur (playerExtras) : vide tant qu'il n'y a pas de soirée. */
        overlay() {
            // Sans soirée en cours : rien (la pastille naît avec le lecteur de la soirée, lancé après sync.start).
            if (typeof document === 'undefined' || !sync.id) return null;
            const box = el('div', 'kvmn-osd');
            box.id = 'osd-duo';
            box.setAttribute('aria-live', 'polite');
            // Un clic sur la pastille ne met pas le film en pause (le lecteur dessous l'aurait pris).
            box.addEventListener('click', (e) => e.stopPropagation());
            overlayContent(box);
            return box;
        },
        /** Le lecteur fermé (closePlayback) : la soirée finie pour les deux. */
        playerClosed() {
            if (!sync.id) return;
            sync.leave();
            ended();
        },
        get active() { return !!sync.id; },
    };
}
