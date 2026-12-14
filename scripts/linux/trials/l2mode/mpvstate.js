// mpv's state, in short (mpv_get_state), and what the shell and Kaona Video's page say of the film.
(async () => {
    try {
        const s = await window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_get_state');
        const pick = ['available', 'active', 'paused', 'timePos', 'duration', 'volume', 'muted', 'vo', 'hwdec', 'width', 'height', 'fps', 'renderedFps', 'droppedFrames', 'videoCodec', 'eof'];
        const brief = {};
        for (const k of pick) brief[k] = s[k];
        brief.displayHdr = s.displayHdr;
        const v = window.kaonaPlayer.frames.video;
        brief.page = { hash: v ? String(v.location.hash) : null, native: !!(v && v.document.body.classList.contains('is-playing-native')), playing: !!(v && v.document.body.classList.contains('is-playing')) };
        brief.shell = { nativeFilm: document.documentElement.hasAttribute('data-native-film'), mode: window.kaonaPlayer.mode };
        console.log('[trial] mpv_state ' + JSON.stringify(brief));
    } catch (e) { console.log('[trial] mpv_state error ' + e); }
})();
