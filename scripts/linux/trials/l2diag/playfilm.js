// A film of this machine, opened as Lucas would: « Ouvrir un fichier vidéo » on Kaona Video's Home. Only the
// file dialog is answered here (plugin:dialog|open) with the trial's silent film (no audio track).
(() => {
    const w = window.kaonaPlayer.frames.video;
    const internals = w.__TAURI_INTERNALS__;
    const asked = internals.invoke;
    internals.invoke = function (cmd, args, options) {
        if (cmd === 'plugin:dialog|open') {
            console.log('[trial] dialog → /w/out/film.mp4');
            return Promise.resolve('/w/out/film.mp4');
        }
        return asked.call(this, cmd, args, options);
    };
    const button = [...w.document.querySelectorAll('button')].find((b) => /Ouvrir un fichier vidéo/.test(b.textContent || ''));
    if (button) button.click();
    console.log('[trial] open file ' + (button ? 'clicked' : 'button absent'));
})();
