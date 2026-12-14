// The self-test's result, as the shell kept it (runSelfTest), in short.
(() => {
    const r = window.kaonaPlayer.lastSelfTest;
    if (!r) return console.log('[trial] selftest none');
    const brief = (f) => f && { loaded: f.loaded, viaParent: f.viaParent, ownBridge: f.ownBridge, invoke: f.invoke && (f.invoke.ok ? 'ok' : f.invoke.error), event: f.event && (f.event.ok ? 'ok' : f.event.error), sql: f.sql && (f.sql.ok ? 'ok' : f.sql.error), titlebar: f.frameBoot && f.frameBoot.titlebar };
    console.log('[trial] selftest ' + JSON.stringify({ waited: r.waited, music: brief(r.frames.music), video: brief(r.frames.video), journal: r.journal }));
})();
