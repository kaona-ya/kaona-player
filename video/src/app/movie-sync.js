// « Soirée film à deux » (lot 6) : le moteur qui garde deux lecteurs ensemble, sans écran (movie-night.js dessine,
// scripts/check-movie-sync.mjs le conduit avec un faux lecteur et une fausse horloge). Chacun lit le film sur son
// propre Jellyfin ; kaona-api duo.js ne garde que { positionMs, playing, at, by, version }.
//
//   - une attente longue sur GET /v1/duo/:id?after=<version de la session>&wait=1 ;
//   - le départ commun : la session passe « live » avec playback.at dans le futur (by 'server') : le film attend en
//     pause à 0, puis part à `at` (l'horloge du serveur), le son rendu à ce moment ;
//   - sa lecture (une version plus récente, pas de moi) : pause ou lecture suivies, position = positionMs + (maintenant
//     − at) quand elle joue, recalage au-delà de 3 s ; ce qu'on vient d'appliquer n'est jamais renvoyé ;
//   - ce qu'il fait ici (relevé toutes les 500 ms dans activeSession : pause, lecture, saut de plus de 2 s) part au
//     serveur, en cours seulement ;
//   - en retard de plus de 3 s alors que les deux lisent : un recalage (« Rattrapage… »), au plus toutes les 8 s.
//
// `player` : { session() → { paused, timePos (s), duration, started } | null, play(), pause(), seek(sec), release() }
// (release : rend le son retenu pendant l'attente ; app.js, par togglePlayPause / seekTo / activeSession).

import { filmView, decideFilm, localFilmChange, driftOf, playbackEvent, presenceEvent, serverNowOf, sharedPosition, meOf, DRIFT_MS } from './movie-sync-core.js';

const APPLY_HOLD_MS = 1500;   // après une pause, une lecture ou un saut appliqués : ce que dit le lecteur est à nous
const CATCH_GAP_MS = 8000;    // un recalage au plus toutes les 8 s (un film qui charge n'en déclenche pas en boucle)
const MIN_SEND_GAP_MS = 350;  // le serveur prend 5 écritures par seconde au plus (prêt et lecture ensemble)
const INVITED_WAIT_MS = 3000;

export function createMovieSync({
    getKaona, player, now = () => Date.now(), setTimer = (f, t) => setTimeout(f, t), clearTimer = (x) => clearTimeout(x),
    onChange = () => {}, onEvent = () => {}, tickMs = 500,
} = {}) {
    let gen = 0;
    let id = '';
    let view = null;
    let clock = null;           // { serverNow, at } : l'heure du serveur à la dernière réponse, et l'heure d'ici
    let lastPb = null;          // la dernière lecture appliquée ou vue (sa version)
    let hold = 0;
    let prev = null;            // le relevé d'avant { playing, positionMs, at }
    let seq = 0;
    let startTimer = 0;
    let startAt = 0;            // heure locale du départ commun attendu (0 : aucun)
    let tickTimer = 0;
    let sendTimer = 0;
    let lastSentAt = 0;
    let lastCatchAt = -Infinity;
    let phase = 'wait';         // 'wait' | 'start' | 'sync' | 'catch' | 'alone'
    let sendFails = 0;

    const kaona = () => getKaona();
    const live = () => !!view && view.state === 'live';
    const myHandle = () => (meOf(view) && meOf(view).handle) || '';
    const serverNow = () => serverNowOf(clock, now());
    const sleep = (t, g) => new Promise((res) => setTimer(() => res(g === gen), t));

    function localNow() {
        let s = null;
        try { s = player.session(); } catch { s = null; }
        if (!s) return null;
        return { playing: !s.paused, positionMs: Math.max(0, Math.round((Number(s.timePos) || 0) * 1000)), started: !!s.started, duration: Number(s.duration) || 0 };
    }
    // Le film vraiment chargé ici (le lecteur le dit : `player.loaded()`), pas seulement la session créée.
    const loaded = (l) => {
        if (!l) return false;
        try { if (typeof player.loaded === 'function') return !!player.loaded(); } catch { return false; }
        return l.duration > 0;
    };
    function snapshot() {
        return { id, view, phase, startInMs: startAt ? Math.max(0, startAt - now()) : 0, running: !!id };
    }
    function setPhase(p) {
        if (p === phase) return;
        phase = p;
        onChange(snapshot());
    }
    // Le son retenu pendant l'attente, rendu (app.js : sans effet s'il n'y a plus rien à rendre).
    function release() {
        try { player.release(); } catch { /* rien */ }
    }

    // ----- la boucle --------------------------------------------------------------------------------------------
    async function loop(g) {
        let fails = 0;
        while (g === gen) {
            const t0 = now();
            let r;
            try {
                r = await kaona().duoRead(id, { after: view ? view.version : 0, wait: true });
            } catch (e) {
                if (g !== gen) return;
                if (e && (e.status === 404 || e.status === 403 || e.status === 410)) { finish('gone'); return; }
                fails++;
                if (!(await sleep(Math.min(30000, 2000 * fails), g))) return;
                continue;
            }
            if (g !== gen) return;
            fails = 0;
            const was = view ? view.version : 0;
            handle(r);
            if (g !== gen) return;
            if (now() - t0 < 1000 && (view ? view.version : 0) === was) { if (!(await sleep(live() ? 2000 : INVITED_WAIT_MS, g))) return; }
        }
    }

    /** Une réponse du serveur (la vue de la session). */
    function handle(r, again = false) {
        const v = again ? r : filmView(r);
        if (!v || v.id !== id) return;
        if (view && v.version < view.version) return; // une réponse plus vieille arrivée après
        const before = again ? v : view;
        view = v;
        if (!again) clock = { serverNow: v.now || 0, at: now() };
        const ev = presenceEvent(before, v);
        if (ev) onEvent(ev, v);
        if (v.state === 'ended' || v.state === 'declined') { finish(v.state); return; }
        if (!before || before.state !== v.state || before.version !== v.version) onChange(snapshot());
        if (v.state !== 'live') return;
        const pb = v.playback;
        if (pb && (!lastPb || pb.version > lastPb.version)) {
            // Pas encore de film chargé ici : sa lecture attend (tick la reprend dès que le film est là).
            if (!loaded(localNow())) return;
            const pev = playbackEvent(lastPb, pb, myHandle());
            const d = decideFilm({ playback: pb, local: localNow(), me: myHandle(), lastVersion: lastPb ? lastPb.version : 0, serverNow: serverNow() });
            lastPb = pb;
            apply(d, pb);
            if (pev) onEvent(pev, v);
        } else if (phase === 'wait' && !startAt) setPhase('sync');
    }

    // ----- sa lecture, appliquée ici ----------------------------------------------------------------------------
    function apply(d, pb) {
        if (d.act === 'none') { if (!startAt && phase !== 'catch') setPhase('sync'); return; }
        if (d.act === 'wait') {
            // Le départ commun : en pause à sa position (0), puis lecture à `at`.
            clearTimer(startTimer);
            const cur = localNow();
            hold = now() + d.delayMs + APPLY_HOLD_MS;
            try {
                if (cur && cur.playing) player.pause();
                if (cur && Math.abs(cur.positionMs - d.positionMs) > 500) player.seek(d.positionMs / 1000);
            } catch { /* le lecteur a dit non : le prochain mot réessaie */ }
            startAt = now() + d.delayMs;
            setPhase('start');
            const g = gen;
            startTimer = setTimer(() => { if (g === gen) commonStart(pb); }, d.delayMs);
            return;
        }
        clearTimer(startTimer);
        startAt = 0;
        hold = now() + APPLY_HOLD_MS;
        try {
            if (d.seekMs != null) player.seek(d.seekMs / 1000);
            if (d.play) { release(); player.play(); }
            if (d.pause) player.pause();
        } catch { /* comme plus haut */ }
        rebase();
        setPhase('sync');
    }

    function commonStart(pb) {
        startAt = 0;
        const cur = localNow();
        const at = sharedPosition(pb, serverNow());
        hold = now() + APPLY_HOLD_MS;
        try {
            if (!cur || Math.abs(cur.positionMs - at) > 1000) player.seek(at / 1000);
            release();
            if (!cur || !cur.playing) player.play();
        } catch { /* rien */ }
        rebase();
        setPhase('sync');
    }

    // ----- ce qu'il fait ici ------------------------------------------------------------------------------------
    function rebase() { const l = localNow(); prev = l ? { ...l, at: now() } : null; }

    function tick() {
        const g = gen;
        if (!id) return;
        const cur = localNow();
        const t = now();
        if (!cur) { prev = null; return; }
        // Sa lecture laissée de côté tant que le film chargeait : appliquée maintenant.
        if (live() && view.playback && loaded(cur) && (!lastPb || view.playback.version > lastPb.version)) { handle(view, true); return; }
        // Il lance lui-même le film pendant l'attente : le son revient.
        if (cur.playing && !startAt) release();
        if (t < hold || !live() || startAt) { prev = { ...cur, at: t }; return; }
        const change = cur.started ? localFilmChange(prev, cur, prev ? t - prev.at : 0) : '';
        prev = { ...cur, at: t };
        if (change) { send(); return; }
        // Le retard : recalé sur la position partagée, sans la renvoyer.
        const pb = view.playback;
        if (pb && cur.started && t - lastCatchAt > CATCH_GAP_MS) {
            const dr = driftOf({ local: cur, playback: pb, serverNow: serverNow() });
            if (dr.catching) {
                lastCatchAt = t;
                hold = t + APPLY_HOLD_MS;
                setPhase('catch');
                try { player.seek(sharedPosition(pb, serverNow()) / 1000); } catch { /* rien */ }
                return;
            }
        }
        if (phase === 'catch' && t - lastCatchAt > 2500) setPhase('sync');
        if (g !== gen) return;
    }

    function send() {
        if (!live()) return;
        clearTimer(sendTimer);
        const gap = now() - lastSentAt;
        if (gap < MIN_SEND_GAP_MS) { sendTimer = setTimer(send, MIN_SEND_GAP_MS - gap); return; }
        const cur = localNow();
        if (!cur) return;
        lastSentAt = now();
        const g = gen;
        seq++;
        // Tout de suite la lecture partagée devient la mienne (même version : rien à appliquer) : un saut fait ici
        // n'est pas « rattrapé » en arrière pendant que le serveur répond.
        if (view.playback || lastPb) {
            const base = view.playback || lastPb;
            view = { ...view, playback: { positionMs: cur.positionMs, playing: cur.playing, at: serverNow(), by: myHandle(), seq, version: base.version } };
        }
        Promise.resolve(kaona().duoPlayback(id, { positionMs: cur.positionMs, playing: cur.playing, seq }))
            .then((r) => {
                if (g !== gen) return;
                sendFails = 0;
                const v = filmView(r);
                // Ma propre lecture : la version retenue, rien à appliquer.
                if (v && v.playback && (!lastPb || v.playback.version > lastPb.version)) lastPb = v.playback;
                if (v && v.id === id && (!view || v.version >= view.version)) { view = v; clock = { serverNow: v.now || 0, at: now() }; }
            })
            // Refusé ou perdu : redit (l'état du moment) quelques fois, sauf une session qui n'est plus en cours.
            .catch((e) => { if (g === gen && !(e && e.status === 409) && ++sendFails <= 5) sendTimer = setTimer(send, e && e.status === 429 ? 600 : 1500); });
    }

    function startTicking(g) {
        const run = () => { if (g !== gen) return; tick(); tickTimer = setTimer(run, tickMs); };
        tickTimer = setTimer(run, tickMs);
    }

    function finish(reason) {
        const was = id;
        gen++;
        clearTimer(startTimer); clearTimer(tickTimer); clearTimer(sendTimer);
        startAt = 0;
        release();
        id = '';
        phase = 'alone';
        onChange(snapshot());
        if (was) onEvent('finished', view, reason);
    }

    return {
        /** Suivre la session `sid` (rien si c'est déjà elle). `initial` : une vue déjà lue. */
        start(sid, initial = null) {
            if (id === sid) return;
            if (id) finish('replaced');
            gen++;
            id = sid;
            view = null; clock = null; lastPb = null; hold = 0; prev = null; seq = 0; startAt = 0; lastCatchAt = -Infinity; sendFails = 0;
            phase = 'wait';
            if (initial) handle(initial);
            if (!id) return;
            const g = gen;
            loop(g);
            startTicking(g);
        },
        /** « Prêt » (film trouvé, chargé, en pause à 0) ou pas : sa réponse est lue comme une vue. */
        async ready(state) {
            if (!id) return null;
            const sid = id;
            const r = await kaona().duoReady(sid, state);
            if (id === sid) handle(r);
            return r;
        },
        /** Le lecteur fermé, ou « Quitter » : la session se termine pour les deux. */
        leave() {
            const sid = id;
            if (!sid) return;
            finish('left');
            Promise.resolve(kaona().duoEnd(sid)).catch(() => {});
        },
        /** Arrêter de suivre sans rien dire au serveur. */
        stop() { if (id) finish('stopped'); },
        state: snapshot,
        get id() { return id; },
        get view() { return view; },
        // Pour les essais : un relevé tout de suite.
        tick,
        DRIFT_MS,
    };
}
