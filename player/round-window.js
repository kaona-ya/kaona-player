// Windows: the window is frameless and transparent (tauri.player.windows.conf.json), so the page draws
// its shape. Not maximized and not full screen, the shell sets data-round="1" on <html> and shell.css
// rounds the two frames and lets the window's corners through; maximized, the window is square again.
// The Mac rounds its own windows and Linux keeps its square one: nothing there.

/** True when the window should show rounded corners. */
export function wantsRound({ windows, maximized, fullscreen }) {
    return !!windows && !maximized && !fullscreen;
}

/** Starts the attribute on `root`; returns a function that stops it. */
export function setupRoundWindow(root = document.documentElement, win = window) {
    const internals = win.__TAURI_INTERNALS__;
    if (!internals || !/Windows/.test(String(win.navigator && win.navigator.userAgent))) return () => {};
    const ask = (cmd) => Promise.resolve(internals.invoke('plugin:window|' + cmd, {})).catch(() => false);
    let seq = 0;
    const sync = async () => {
        const mine = ++seq;
        const maximized = !!(await ask('is_maximized'));
        if (mine !== seq) return;
        // Full screen: a window as large as the screen (no capability to ask Tauri for it from here).
        const fullscreen = !!win.document.fullscreenElement
            || (win.innerWidth >= win.screen.width && win.innerHeight >= win.screen.height);
        if (wantsRound({ windows: true, maximized, fullscreen })) root.setAttribute('data-round', '1');
        else root.removeAttribute('data-round');
    };
    win.addEventListener('resize', sync, { passive: true });
    win.document.addEventListener('fullscreenchange', sync);
    sync();
    return () => {
        win.removeEventListener('resize', sync);
        win.document.removeEventListener('fullscreenchange', sync);
        root.removeAttribute('data-round');
    };
}
