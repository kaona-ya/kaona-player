// What Kaona Video's film log asked every 10 s (mpv.rs, perf_log; no longer on Linux): the screens' names, which
// mpv's video output answers between two frames. Asked here three times, 3 s apart, from the main thread as any
// command is: how long does each answer take while a film plays? The next counters.js says what the film lost.
(async () => {
    window.__trialLabel = '25 i/s, « display-names » demandé 3 fois';
    for (let i = 1; i <= 3; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const t = performance.now();
        let value;
        try { value = await window.__TAURI_INTERNALS__.invoke('plugin:video|mpv_get_property', { name: 'display-names' }); }
        catch (e) { value = 'erreur ' + e; }
        console.log('[trial] display-names ' + i + ' : ' + Math.round(performance.now() - t) + ' ms (' + JSON.stringify(value) + ')');
    }
})();
