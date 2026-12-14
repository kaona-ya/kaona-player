// A film of this machine, opened as Lucas would: « Ouvrir un fichier vidéo » on Kaona Video's Home. Only the
// file dialog is answered here (plugin:dialog|open) with the trial's silent film (no audio track):
// /w/out/film.mp4, or the one film25.js named (window.__trialFilm).
(() => {
    const film = window.__trialFilm || '/w/out/film.mp4';
    const w = window.kaonaPlayer.frames.video;
    const internals = w.__TAURI_INTERNALS__;
    if (!internals.__trialAsked) internals.__trialAsked = internals.invoke;
    const asked = internals.__trialAsked;
    internals.invoke = function (cmd, args, options) {
        if (cmd === 'plugin:dialog|open') {
            console.log('[trial] dialog → ' + film);
            return Promise.resolve(film);
        }
        return asked.call(this, cmd, args, options);
    };
    const button = [...w.document.querySelectorAll('button')].find((b) => /Ouvrir un fichier vidéo/.test(b.textContent || ''));
    if (button) button.click();
    console.log('[trial] open file ' + (button ? 'clicked' : 'button absent'));
})();
