// Kaona Video's « cadence cinéma » off, as its setting does (mpv.rs, cinema_cadence: false), set on mpv directly.
(async () => {
    const set = (name, value) => window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_set_property', { name, value });
    try {
        await set('video-sync', 'audio');
        await set('interpolation', 'no');
        console.log('[trial] cadence cinéma : non');
    } catch (e) { console.log('[trial] cadence error ' + e); }
    window.__trialLabel = (window.__trialFilm || '').includes('25') ? '25 i/s, sans cadence' : '24 i/s, sans cadence';
})();
