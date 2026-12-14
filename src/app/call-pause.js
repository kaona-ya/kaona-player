// « Pause pendant un appel » (Lucas, 13 Nov.: « si je reçois un appel, ça doit se mettre en pause,
// évidemment la lecture reprend après l'appel »). On a computer (Windows, the Mac, Linux), call_watch.rs
// tells when a calling app (Discord, Teams, a browser in Meet, Phone Link or FaceTime for the phone's own
// calls…) holds the microphone: what plays pauses — the music, or the film on screen in Kaona Player —
// and plays again when the call ends, unless he started something himself meanwhile. Réglages › Bureau
// turns it off (`call:pause`, on by default). A phone pauses for a call by itself.

import { t } from './i18n.js';

export const CALL_PAUSE_KEY = 'call:pause';

/**
 * The decision, apart (tested): what to do on a call's start or end.
 * `st`: { active, musicPlaying, filmTaken, pausedMusic, pausedFilm }
 * Returns { pauseMusic, pauseFilm, resumeMusic, resumeFilm, pausedMusic, pausedFilm }.
 */
export function callStep(st) {
    if (st.active) {
        const pauseFilm = !!st.filmTaken;
        const pauseMusic = !pauseFilm && !!st.musicPlaying;
        return { pauseMusic, pauseFilm, resumeMusic: false, resumeFilm: false, pausedMusic: st.pausedMusic || pauseMusic, pausedFilm: st.pausedFilm || pauseFilm };
    }
    return { pauseMusic: false, pauseFilm: false, resumeMusic: !!st.pausedMusic && !st.musicPlaying, resumeFilm: !!st.pausedFilm, pausedMusic: false, pausedFilm: false };
}

export function setupCallPause({ platform, db, getPlayer, toast = () => {} }) {
    if (!platform || typeof platform.onCallState !== 'function') return;
    let pausedMusic = false;
    let pausedFilm = false;
    // Kaona Player's shell (player/shell.js): a film on screen takes « pause » and « play ».
    const film = (action) => {
        try {
            const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
            return !!(kp && typeof kp.takeMediaAction === 'function' && kp.takeMediaAction(action));
        } catch { return false; }
    };
    platform.onCallState(async ({ active, app } = {}) => {
        if ((await db.settings.get(CALL_PAUSE_KEY, true).catch(() => true)) === false) return;
        const player = getPlayer();
        const musicPlaying = !!(player && player.state && player.state().playing);
        // Asking the shell to pause is taking the film: only when a call starts.
        const filmTaken = active ? film('pause') : false;
        const step = callStep({ active: !!active, musicPlaying, filmTaken, pausedMusic, pausedFilm });
        if (step.pauseMusic && player) player.pause();
        if (step.pauseMusic || step.pauseFilm) toast(t('call.paused', { app: app || t('call.someone') }), 3500);
        if (step.resumeFilm) setTimeout(() => film('play'), 700);
        if (step.resumeMusic && player) setTimeout(() => { if (!player.state().playing) player.play(); }, 700);
        pausedMusic = step.pausedMusic;
        pausedFilm = step.pausedFilm;
    }).catch(() => {});
}
