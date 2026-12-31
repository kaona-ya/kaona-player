// Kaolu Player: the first script of each frame. scripts/build-player.mjs puts
// it in the <head> of /music/index.html and /video/index.html, before the app's
// module, as a classic script: it has run when the app asks for Tauri.
//
// On the iPhone, Tauri gives its bridge (window.__TAURI_INTERNALS__) to the top
// page only, the shell. A frame takes its parent's: the calls leave through the
// shell and the answers come back to it, to the callbacks kept there.
// On Windows, Tauri gives each frame a bridge of its own, which cannot be
// replaced and hears no event: the build has renamed Tauri's globals in the
// app's scripts (tauriAlias), and the frame finds the shell's bridge under
// those names instead.
// Kaona Video's own commands are an inline plugin named « video » on the Rust
// side: its frame says « plugin:video|… » for them, without a line changed in
// Kaona Video.
//
// Étape 2 & 3 inside the shell:
//   - isolated per-frame hash history (back in Music never rewinds Video);
//   - CSS animations paused & rAF throttled while the frame is out of sight;
//   - in Video's #/settings, duplicate General blocks (Kaolu Account, global theme,
//     and duplicate Jellyfin server form) point to General.
(function () {
    'use strict';

    // <video-command> The same lines as videoCommand in shell-lib.js: check-player.mjs compares them.
    function videoCommand(cmd) {
        return typeof cmd === 'string' && !cmd.startsWith('plugin:') ? 'plugin:video|' + cmd : cmd;
    }
    // </video-command>

    // <tauri-alias> The same lines as tauriAlias in shell-lib.js: check-player.mjs compares them.
    function tauriAlias(text) {
        return String(text).replace(/__TAURI_((?:[A-Z]+_)*)INTERNALS__/g, '__KP_TAURI_$1INTERNALS__');
    }
    // </tauri-alias>

    // <phone-settings> The same lines as phoneSettings in shell-lib.js: check-player.mjs compares them.
    function phoneSettings(ua, touch, mouse) {
        if (mouse || /GoogleTV|Android TV|AFT|BRAVIA|sdk_google_atv|Leanback/i.test(ua)) return false;
        return /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && touch > 1);
    }
    // </phone-settings>

    var mode = location.pathname.startsWith('/video/') ? 'video' : 'music';
    var boot = { mode: mode, tauri: false };
    var up = null;
    var inPlayer = false;
    try {
        up = window.parent;
        var base = null;
        // A parent from elsewhere (the page shown inside another site) cannot be read: no bridge.
        try {
            // The shell's page says what it is (index.html, data-kaona-player): its first frame can
            // start before the shell's module has run and set kaonaPlayer (always so on Windows).
            inPlayer = up !== window && (!!up.kaonaPlayer || !!(up.document && up.document.documentElement && up.document.documentElement.hasAttribute('data-kaona-player')));
            base = up !== window ? up.__TAURI_INTERNALS__ : null;
        } catch (e) {
            inPlayer = false;
            base = null;
        }
        // The build says, on this script's tag, that it renamed Tauri's globals in the app's scripts.
        var aliased = false;
        try { aliased = typeof document !== 'undefined' && !!document.currentScript && document.currentScript.hasAttribute('data-tauri-alias'); } catch (e) { aliased = false; }
        var mine = null;
        // Bytes sent as they are (tauri-plugin-http 2.9: the body of a request) are made in this frame. On
        // Android the shell's page writes them into a message and knows them by « instanceof Uint8Array »,
        // false for those of another page: Rust got an object and refused every request, a GET too. They
        // become the shell's own Uint8Array here, over the same memory.
        var shellBytes = function (args) {
            if (args instanceof ArrayBuffer) return new up.Uint8Array(args);
            return ArrayBuffer.isView(args) ? new up.Uint8Array(args.buffer, args.byteOffset, args.byteLength) : args;
        };
        if (base) {
            mine = Object.create(base);
            // Tauri's own invoke is read-only: a plain « mine.invoke = » would not take.
            Object.defineProperty(mine, 'invoke', {
                configurable: true,
                writable: true,
                value: function (cmd, args, options) { return base.invoke(mode === 'video' ? videoCommand(cmd) : cmd, shellBytes(args), options); },
            });
        }
        if (aliased) {
            // The names the app asks for are free: the shell's bridge under them. A window of its
            // own with the same scripts (Kaona Music's mini-player) finds its own bridge there.
            boot.alias = true;
            var from = mine ? up : window;
            Object.getOwnPropertyNames(from).forEach(function (name) {
                var alias = tauriAlias(name);
                if (alias === name) return;
                var value = mine && name === '__TAURI_INTERNALS__' ? mine : from[name];
                try { Object.defineProperty(window, alias, { configurable: true, writable: true, value: value }); } catch (e) { boot.error = alias + ': ' + String((e && e.message) || e); }
            });
            boot.tauri = !!mine && window[tauriAlias('__TAURI_INTERNALS__')] === mine;
        } else if (mine) {
            var own = Object.getOwnPropertyDescriptor(window, '__TAURI_INTERNALS__');
            try {
                Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, writable: true, value: mine });
            } catch (e) {
                boot.error = 'own __TAURI_INTERNALS__, not replaceable: ' + String((e && e.message) || e);
            }
            if (window.__TAURI_INTERNALS__ === mine) {
                boot.tauri = true;
                // The rest of what Tauri put on the top page (__TAURI_EVENT_PLUGIN_INTERNALS__, isTauri).
                Object.getOwnPropertyNames(up).forEach(function (name) {
                    if (name === '__TAURI_INTERNALS__' || (name.indexOf('__TAURI') !== 0 && name !== 'isTauri') || name in window) return;
                    try { Object.defineProperty(window, name, { configurable: true, writable: true, value: up[name] }); } catch (e) { /* not ours to set */ }
                });
            } else if (!boot.error) {
                boot.error = 'own __TAURI_INTERNALS__, not replaceable' + (own ? ' (configurable: ' + !!own.configurable + ', writable: ' + !!own.writable + ')' : '');
            }
        }
    } catch (e) {
        boot.error = String((e && e.message) || e);
    }
    try { Object.defineProperty(window, '__kaonaFrameBoot', { configurable: true, writable: true, value: boot }); } catch (e) { window.__kaonaFrameBoot = boot; }

    // The shell leaves a frame's window alone until its page has started (shell.js, frameWindow):
    // this is that moment. Written on the shell's page too, for a shell whose module has not run yet.
    if (inPlayer) {
        try {
            (up.__kaonaFrameStarted || (up.__kaonaFrameStarted = {}))[mode] = true;
            if (up.kaonaPlayer && typeof up.kaonaPlayer.frameStarted === 'function') up.kaonaPlayer.frameStarted(mode);
        } catch (e) { /* the shell hears the frame's « load » */ }
    }

    if (!inPlayer || typeof document === 'undefined' || typeof window.addEventListener !== 'function') return;

    var docEl = document.documentElement;
    if (docEl) docEl.dataset.inPlayer = '1';
    // A computer (a mouse), as the shell decides it (shell.js, FINE_POINTER): there the frame keeps its
    // bar at the top in Réglages, and the rubrics are in the page (section 4).
    var desk = false;
    try { desk = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches; } catch (e) { desk = false; }
    if (docEl && desk) docEl.dataset.kpDesk = '1';
    // A phone or a tablet: Réglages carries its own title and tabs, in the page too (player/phone-set.css).
    var phone = false;
    try { phone = phoneSettings(String(navigator.userAgent || ''), navigator.maxTouchPoints || 0, desk) && !(window.KaonaTv && typeof window.KaonaTv.isTv === 'function' && window.KaonaTv.isTv()); } catch (e) { phone = false; }
    if (docEl && phone) docEl.dataset.kpPhone = '1';

    // Fallback if a WebKit frame lacked its own script message handler: stamp mode and forward to top.
    try {
        var hasOwnHandler = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kaona);
        var topHandler = up && up.webkit && up.webkit.messageHandlers && up.webkit.messageHandlers.kaona;
        if (!hasOwnHandler && topHandler) {
            window.webkit = {
                messageHandlers: {
                    kaona: {
                        postMessage: function (msg) {
                            var payload = msg && typeof msg === 'object' ? Object.assign({ mode: mode }, msg) : msg;
                            return topHandler.postMessage(payload);
                        },
                    },
                },
            };
        }
    } catch (e) { /* ignore */ }

    // 1. Isolated per-mode hash history: history.back() stays inside this frame's own stack
    //    instead of rewinding the sibling iframe in WebKit's shared session history.
    //    (check-player.mjs runs this part with two made-up frames on one made-up history.)
    try {
        var hist = window.history;
        if (hist && typeof hist.replaceState === 'function') {
            // Each app's Home, as its router writes it (Kaona Music: #/home, Kaona Video: #/).
            var HOME = mode === 'video' ? '#/' : '#/home';
            var atHome = function (h) { return h === '' || h === '#' || h === '#/' || h === HOME; };
            var stack = [location.hash || ''];
            var idx = 0;
            // The hash a back or forward of ours is going to (null: none under way). Not a yes/no flag:
            // a move that does not change the hash brings no hashchange, the flag stayed set and the
            // next real navigation was taken for ours (written over the current entry, not added).
            var pendingHash = null;
            var origPush = hist.pushState.bind(hist);
            var origReplace = hist.replaceState.bind(hist);

            var pushEntry = function (cur) {
                if (stack[idx] === cur) return;
                stack = stack.slice(0, idx + 1);
                stack.push(cur);
                if (stack.length > 80) stack.shift();
                idx = stack.length - 1;
            };
            hist.pushState = function (state, title, url) {
                var r = origPush(state, title, url);
                pushEntry(location.hash || '');
                return r;
            };
            hist.replaceState = function (state, title, url) {
                var r = origReplace(state, title, url);
                stack[idx] = location.hash || '';
                return r;
            };
            window.addEventListener('hashchange', function () {
                var cur = location.hash || '';
                if (pendingHash !== null) {
                    var ours = cur === pendingHash;
                    pendingHash = null;
                    if (ours) { stack[idx] = cur; return; }
                }
                pushEntry(cur);
            }, true);

            // To an entry of this frame's stack: the current entry of the shared history is replaced,
            // nothing is added to it and nothing of the other frame is walked through.
            var showEntry = function (hash) {
                if ((location.hash || '') === hash) return;
                pendingHash = hash;
                location.replace(location.pathname + location.search + (hash ? hash : '#'));
            };
            var stepFrameHistory = function (delta) {
                var d = Number(delta) || 0;
                if (!d) return;
                var cur = location.hash || '';
                var dir = d < 0 ? -1 : 1;
                var next = Math.max(0, Math.min(stack.length - 1, idx + d));
                // An entry with the hash already on screen (replaceState made two neighbours alike) is no
                // move for the app, which waits for a hashchange: on to the first one that differs.
                while (stack[next] === cur && next + dir >= 0 && next + dir < stack.length) next += dir;
                if (stack[next] !== cur) {
                    idx = next;
                    showEntry(stack[idx]);
                    return;
                }
                idx = next;
                // Back with nothing behind in this frame (the frame was loaded again on a deep screen, a
                // link opened it there): its own Home, never the other frame's history, never nothing.
                if (dir < 0 && !atHome(cur)) {
                    stack = [HOME];
                    idx = 0;
                    showEntry(HOME);
                }
            };
            Object.defineProperty(hist, 'back', { configurable: true, writable: true, value: function () { stepFrameHistory(-1); } });
            Object.defineProperty(hist, 'forward', { configurable: true, writable: true, value: function () { stepFrameHistory(1); } });
            Object.defineProperty(hist, 'go', { configurable: true, writable: true, value: stepFrameHistory });
            // This frame's own entries: the shared history's length counts the other frame's too.
            Object.defineProperty(hist, 'length', { configurable: true, get: function () { return stack.length; } });
        }
    } catch (e) { /* keep native history if locked */ }

    // 2. Hidden-frame CSS animation pause + Video unified-settings styles.
    try {
        var style = document.createElement('style');
        style.id = 'kaona-player-frame-style';
        style.textContent = [
            'html[data-frame-hidden="1"] *, html[data-frame-hidden="1"] *::before, html[data-frame-hidden="1"] *::after { animation-play-state: paused !important; transition: none !important; }',
            '[data-kp-hidden="1"] { display: none !important; }',
            // The phone: the shell's bar of rubrics takes the top, the frame's own title goes.
            'html[data-in-player="1"][data-settings-open="1"]:not([data-kp-desk="1"]):not([data-kp-phone="1"]) .kaona__main { padding-top: calc(var(--k-sa-top, env(safe-area-inset-top, 0px)) + 56px) !important; }',
            'html[data-in-player="1"][data-settings-open="1"]:not([data-kp-desk="1"]):not([data-kp-phone="1"]) .page > .page__head { display: none !important; }',
            // A tablet: that row stands over Kaona Video's own bar, which goes meanwhile (it ends lower than the row).
            'html[data-in-player="1"][data-settings-open="1"]:not([data-kp-desk="1"]) .kaona[data-nav="barre"] > .kaona__side { visibility: hidden; }',
            // Video's settings at full width (Lucas, 25 Nov., as Music's settings-layout.css): the friends' films
            // panel (kaona-video friends-video.js, .vfp) slides away while they show, back as it was after.
            'html[data-in-player="1"][data-settings-open="1"] .vfp.is-open { transform: translateX(calc(100% + 24px)); visibility: hidden; pointer-events: none; transition: transform .22s cubic-bezier(.2, .8, .2, 1), visibility 0s linear .22s; }',
            'html[data-in-player="1"][data-settings-open="1"].has-vfpanel .kaona__main { margin-right: 0; }',
            // A computer: the rubrics and « Signaler un bug » under the page's title (section 4).
            // Kaona Music's look without a bar at the top: the mode switch (38 px) sits over the page's first 44 px, so the page starts below it.
            'html[data-look="kaona"][data-kp-desk="1"] .kaona__main { padding-top: 48px; }',
            // The update banner (Tauri only) under the shell's mode switch and the frame's bar, as Music's
            // (theme.css, data-desk-layout a/b): at 42 px the switch covered its text and its button.
            'html[data-kp-desk="1"] .update-banner { top: 104px; }',
            '.kp-set-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 2px 0 20px; }',
            '.kp-set-rubrics { display: inline-grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 2px; padding: 3px; border-radius: 12px; border: 0; background: rgba(255,255,255,0.04); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.06); }',
            '.kp-set-rubrics button { margin: 0; height: 32px; padding: 1px 18px 0; border: 0; border-radius: 9px; background: none; color: rgba(255,255,255,0.62); font: inherit; font-size: 12.5px; font-weight: 500; line-height: 1; white-space: nowrap; cursor: pointer; transition: background .15s ease, color .15s ease; }',
            '.kp-set-rubrics button:hover { color: #fff; }',
            '.kp-set-rubrics button.is-on { background: rgba(255,255,255,0.1); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.1); color: #fff; cursor: default; }',
            '.kp-set-bug { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 8px; height: 38px; padding: 0 18px; border: 0; border-radius: 12px; background: rgba(255,255,255,0.07); -webkit-backdrop-filter: blur(22px) saturate(1.3); backdrop-filter: blur(22px) saturate(1.3); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08), inset 0 1px 0 rgba(255,255,255,0.12); color: rgba(255,255,255,0.88); font: inherit; font-size: 13px; font-weight: 500; line-height: 1; cursor: pointer; transition: background .15s ease, color .15s ease; }',
            '.kp-set-bug:hover { background: rgba(255,255,255,0.1); color: #fff; }',
            '.kp-set-bug svg { width: 15px; height: 15px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }',
            'html[data-theme="light"] .kp-set-rubrics { background: rgba(255,255,255,0.35); box-shadow: inset 0 0 0 1px rgba(20,24,34,0.08); }',
            'html[data-theme="light"] .kp-set-rubrics button { color: rgba(28,30,36,0.62); }',
            'html[data-theme="light"] .kp-set-rubrics button:hover { color: #1c1e24; }',
            'html[data-theme="light"] .kp-set-rubrics button.is-on { background: rgba(255,255,255,0.85); box-shadow: inset 0 0 0 1px rgba(20,24,34,0.08); color: #1c1e24; }',
            'html[data-theme="light"] .kp-set-bug { background: rgba(255,255,255,0.55); box-shadow: inset 0 0 0 1px rgba(20,24,34,0.07); color: #1c1e24; }',
            'html[data-theme="light"] .kp-set-bug:hover { background: rgba(255,255,255,0.72); color: #1c1e24; }',
            // Kaona Video's bar on a computer, as Music's (Lucas, 13 Nov.): « Player » light, the cog as
            // Music's (its muted colour, 18 px), the profile's letter where Music has it.
            '.kp-brand-light { font-weight: 300; }',
            // The profile round the same in both modes (Lucas, 16 Nov.): Music's colours, not Kaona Video's
            // theme accent, and the Kaolu Account's avatar over the letter.
            'html[data-kp-desk="1"] .kaona[data-nav] .nav-avatar__dot { position: relative; overflow: hidden; background: linear-gradient(135deg, #c4a8ff, #6d4cff); color: #0b0c10; }',
            '.nav-avatar__dot img.kp-avatar-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }',
            '.kp-ost-btn { display: inline-flex; align-items: center; gap: 8px; padding: 11px 18px; }',
            'html[data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon { color: var(--k-muted, rgba(243,244,248,0.72)); }',
            'html[data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon:hover, html[data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon.is-active { color: var(--k-fg, rgb(243,244,248)); }',
            'html[data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon svg { width: 18px; height: 18px; stroke-width: 1.7; }',
            // Under Music's Uppwind look (section 10), its circles too (look-uppwind.css).
            'html[data-music-look="uppwind"][data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon { background: rgba(255,255,255,0.05); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08); transition: background-color .15s ease, color .15s ease; }',
            'html[data-music-look="uppwind"][data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon:is(:hover, :focus-visible) { background: rgba(255,255,255,0.1); }',
            'html[data-music-look="uppwind"][data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon:is(.is-active, .is-on, [aria-expanded="true"]) { background: rgba(255,255,255,0.12); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.16); color: var(--k-accent, #c4a8ff); }',
            'html[data-music-look="uppwind"][data-theme="light"][data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon { background: rgba(255,255,255,0.4); box-shadow: inset 0 0 0 1px rgba(20,24,34,0.08); }',
            'html[data-music-look="uppwind"][data-theme="light"][data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon:is(:hover, :focus-visible, .is-active, .is-on, [aria-expanded="true"]) { background: rgba(20,24,34,0.07); }',
            'html[data-music-look="uppwind"][data-theme="light"][data-kp-desk="1"] .kaona[data-nav="barre"] .nav-actions .nav-icon:is(.is-active, .is-on, [aria-expanded="true"]) { color: color-mix(in srgb, var(--k-accent, #c4a8ff) 62%, black); }',
            // A narrow window: Kaona Video closes up its bar from 1120 px down (its name goes, its tabs tighten),
            // Music's does the same from 1160 px (theme.css), where its longer tabs leave the pill no room. Video's
            // from 1160 px too, so that both modes stay the same at every width.
            '@media (min-width: 1121px) and (max-width: 1160px) { html[data-kp-desk="1"] .kaona[data-nav="barre"] > .kaona__side { gap: 12px; padding-left: 20px; padding-right: 20px; } html[data-kp-desk="1"] .kaona[data-nav="barre"] .nav-brand__name { display: none; } html[data-kp-desk="1"] .kaona[data-nav="barre"] .nav-tab { padding: 8px 9px; font-size: 14px; } }',
            // Kaona Video's film or series page on a computer: its « Retour » stood above the poster, which then
            // goes up by the bar's 112 px: the button hid under the picture and left a 50 px band at the top of
            // the window (Lucas's Mac, 14 Nov.; the PC the same). The button is laid over the poster instead, top left.
            'html[data-kp-desk="1"] .kaona__main .detail-back:has(+ .detail-hero) { position: absolute; top: 112px; left: 26px; z-index: 3; margin: 0 !important; }',
            'html[data-kp-desk="1"] .kaona__main .detail-back:has(+ .detail-hero) .btn { background: rgba(11, 12, 16, 0.5); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); }',
            'html[data-theme="light"][data-kp-desk="1"] .kaona__main .detail-back:has(+ .detail-hero) .btn { background: rgba(255,255,255,0.55); color: #1c1e24; }',
            // Kaolu Player's sheet: the three rubrics as its other tabs, the same row in both frames.
            '.kp-set-head--sheet.kp-set-head { justify-content: flex-start; margin: 14px 0 0; }',
            '.kp-set-head--sheet > .kp-set-rubrics.kp-set-rubrics { display: flex; gap: 2px; padding: 0; border-radius: 0; background: none; box-shadow: none; }',
            // Their words start under the title's, and the one shown has the line of the bar's tabs (sheet-bar.css .ks-ul).
            '.kp-set-head--sheet > .kp-set-rubrics.kp-set-rubrics { position: relative; gap: 28px; }',
            'html .kp-set-head--sheet > .kp-set-rubrics > button { height: 34px; padding: 0; border-radius: 4px; background: none; box-shadow: none; color: var(--ks-muted); font-size: 14px; font-weight: 550; line-height: 34px; }',
            'html .kp-set-head--sheet > .kp-set-rubrics > button:is(:hover, .is-on) { background: none; box-shadow: none; color: var(--ks-fg); }',
            '.kp-set-head--sheet .ks-ul { top: 32px; }',
            // Video's rubric laid over Music's Réglages (shell.js): only its cards show, on Music's page and under Music's bar.
            // Its title and tabs, at the very same place, take over once the line has slid (`kp-laid-head`).
            'html.kp-laid, html.kp-laid body, html.kp-laid #app, html.kp-laid .kaona { background: none !important; transition: none !important; }',
            'html.kp-laid body::before, html.kp-laid body::after, html.kp-laid .kaona::before, html.kp-laid .kaona::after { content: none !important; }',
            'html.kp-laid .kaona > .kaona__side { visibility: hidden; }',
            'html.k-sheet.kp-laid:not(#_) .kaona[data-nav] > .kaona__main { margin-bottom: var(--kp-under, 8px); background: none; box-shadow: none; }',
            // Unseen, but the tabs still take the click.
            'html.kp-laid:not(.kp-laid-head) .kv-setpage :is(.page__head, .kp-set-head) { opacity: 0; }',
            // One rubric's cards for the other's in a single frame: only the line slides (a page drawn again stays still too).
            'html.kp-laid .kaona > .kaona__main.view-enter > * { animation: none !important; }',
            'html.kp-under .page--sheet { visibility: hidden; }',
            'html.kp-over .page--sheet > .kset { display: none; }',
            '.kp-general-note { margin: 8px 0 4px; display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 12.5px; color: var(--k-muted, rgba(243,244,248,0.72)); }',
            '.kp-general-btn { display: inline-flex; align-items: center; height: 32px; padding: 1px 13px 0; border-radius: 999px; border: 1px solid rgba(255,255,255,0.16); background: rgba(255,255,255,0.08); color: #fff; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }',
            'html[data-theme="light"] .kp-general-btn { border-color: rgba(20,24,34,0.1); background: rgba(255,255,255,0.55); color: #1c1e24; }',
        ].join('\n');
        // Kaona Video's bar at the top: no dark veil there either (Lucas, 21 Nov.: « j'aime pas le fait qu'il y ait un
        // gradient vers le noir »), as Music's (theme.css). Scrolled, its own solid tint stays.
        if (mode === 'video') style.textContent += " .kaona[data-nav='barre']:not(.is-nav-solid) > .kaona__side { background: none !important; }";
        (document.head || docEl).appendChild(style);
    } catch (e) { /* ignore */ }

    // Pause high-frequency rAF loops while hidden (after initial 3.5 s boot window),
    // keeping a 500 ms safety pulse so awaited rAF promises never hang.
    try {
        var bootedAt = Date.now();
        var frameHidden = false;
        var origRaf = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : null;
        var origCaf = typeof window.cancelAnimationFrame === 'function' ? window.cancelAnimationFrame.bind(window) : null;
        if (origRaf && origCaf) {
            var nextRafId = 1;
            var queuedRaf = new Map();
            var slowTimer = null;
            var flushRaf = function (ts) {
                if (!queuedRaf.size) return;
                var batch = Array.from(queuedRaf.values());
                queuedRaf.clear();
                var stamp = typeof ts === 'number' ? ts : (window.performance && performance.now ? performance.now() : Date.now());
                for (var i = 0; i < batch.length; i++) {
                    try { batch[i](stamp); } catch (err) { setTimeout(function (ex) { throw ex; }, 0, err); }
                }
            };
            window.requestAnimationFrame = function (cb) {
                if (typeof cb !== 'function') return 0;
                if (!frameHidden || Date.now() - bootedAt < 3500) return origRaf(cb);
                var id = 0x40000000 + (nextRafId++);
                queuedRaf.set(id, cb);
                if (!slowTimer) {
                    slowTimer = setTimeout(function () {
                        slowTimer = null;
                        flushRaf();
                    }, 500);
                }
                return id;
            };
            window.cancelAnimationFrame = function (id) {
                if (queuedRaf.delete(id)) return;
                origCaf(id);
            };
            window.addEventListener('kaona:mode', function (ev) {
                var vis = !!(ev && ev.detail && ev.detail.visible);
                frameHidden = !vis;
                if (docEl) docEl.dataset.frameHidden = frameHidden ? '1' : '0';
                if (!frameHidden && queuedRaf.size) {
                    if (slowTimer) { clearTimeout(slowTimer); slowTimer = null; }
                    origRaf(flushRaf);
                }
            });
        }
    } catch (e) { /* ignore */ }

    // 3. Video #/settings deduplication: General owns Kaolu Account, Jellyfin servers,
    //    language and global theme; Video keeps playback OSD, profiles, offline & local files.
    if (mode === 'video') {
        var isVidSettings = function () {
            var h = String(location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0];
            return h === 'settings' || h === 'reglages';
        };
        var openGeneral = function (ev) {
            if (ev) { ev.preventDefault(); ev.stopPropagation(); }
            try {
                if (up && up.kaonaPlayer && typeof up.kaonaPlayer.openSettings === 'function') {
                    up.kaonaPlayer.openSettings('general');
                }
            } catch (e) { /* ignore */ }
        };
        var dedupeVideoSettings = function () {
            var on = isVidSettings();
            if (docEl) docEl.dataset.settingsOpen = on ? '1' : '0';
            // A phone's page is laid without them (video/src/app/phone-settings.js).
            if (!on || !document.body || phone) return;

            var panels = document.querySelectorAll('.card-panel');
            for (var i = 0; i < panels.length; i++) {
                var panel = panels[i];
                var titleEl = panel.querySelector('.card-panel__title');
                var title = titleEl ? String(titleEl.textContent || '').trim() : '';
                if (title === 'Kaolu Account' || title === 'Compte Kaolu' || title === 'Kaona Video') {
                    panel.dataset.kpHidden = '1';
                    continue;
                }
                if (panel.classList.contains('appearance')) {
                    var subs = panel.querySelectorAll('h3.settings-sub');
                    for (var s = 0; s < subs.length; s++) {
                        var st = String(subs[s].textContent || '').trim();
                        if (st === 'L’interface' || st === "L'interface") subs[s].dataset.kpHidden = '1';
                    }
                    var choices = panel.querySelectorAll('.choice');
                    for (var ch = 0; ch < choices.length; ch++) {
                        var lblEl = choices[ch].querySelector('.choice__label');
                        var lbl = lblEl ? String(lblEl.textContent || '').trim() : '';
                        if (lbl === 'Thème' || lbl === 'Couleur d’accent' || lbl === "Couleur d'accent" || choices[ch].querySelector('[aria-label="Thème"]')) {
                            choices[ch].dataset.kpHidden = '1';
                        }
                    }
                    var fields = panel.querySelectorAll('.form-field');
                    for (var f = 0; f < fields.length; f++) {
                        var ft = String(fields[f].textContent || '').trim();
                        if (
                            ft.indexOf('Couleur d’accent') === 0 ||
                            ft.indexOf("Couleur d'accent") === 0 ||
                            ft.indexOf('Couleurs vivantes') === 0 ||
                            ft.indexOf('Intensité de l’Affiche vivante') === 0 ||
                            ft.indexOf("Intensité de l'Affiche vivante") === 0 ||
                            fields[f].querySelector('.swatch')
                        ) {
                            fields[f].dataset.kpHidden = '1';
                        }
                    }
                }
                if (panel.classList.contains('sources-card')) {
                    // Redirect Jellyfin server management to General while preserving profile switcher, offline & local files.
                    var rows = panel.querySelectorAll('.sources-card__row');
                    for (var r = 0; r < rows.length; r++) {
                        var txt = String(rows[r].textContent || '');
                        if (txt.indexOf('Jellyfin') >= 0 && !rows[r].dataset.kpWired) {
                            rows[r].dataset.kpWired = '1';
                            rows[r].addEventListener('click', openGeneral, true);
                        }
                    }
                    var choices = panel.querySelectorAll('.sources-card__choice');
                    for (var c = 0; c < choices.length; c++) {
                        var ct = String(choices[c].textContent || '');
                        if (ct.indexOf('Jellyfin') >= 0 && !choices[c].dataset.kpWired) {
                            choices[c].dataset.kpWired = '1';
                            choices[c].addEventListener('click', openGeneral, true);
                        }
                    }
                    var oldNote = panel.querySelector('.kp-general-note');
                    // Written in another language (Réglages › Langue changed since): written again.
                    if (oldNote && oldNote.dataset.lang !== String((up && up.kaonaPlayer && up.kaonaPlayer.language) || '')) oldNote.remove();
                    if (!panel.querySelector('.kp-general-note')) {
                        var strings = null;
                        try { strings = up && up.kaonaPlayer && up.kaonaPlayer.strings ? up.kaonaPlayer.strings() : null; } catch (e) { strings = null; }
                        var note = document.createElement('div');
                        note.className = 'kp-general-note';
                        try { note.dataset.lang = String((up && up.kaonaPlayer && up.kaonaPlayer.language) || ''); } catch (e) { /* the shell is going */ }
                        var span = document.createElement('span');
                        span.textContent = (strings && strings.sharedSourcesNote) || 'Kaolu Account & Jellyfin are shared in General.';
                        var btn = document.createElement('button');
                        btn.type = 'button';
                        btn.className = 'kp-general-btn';
                        btn.textContent = (strings && strings.openGeneralSources) || 'General';
                        btn.addEventListener('click', openGeneral);
                        note.appendChild(span);
                        note.appendChild(btn);
                        panel.appendChild(note);
                    }
                }
            }
        };
        window.addEventListener('hashchange', function () {
            dedupeVideoSettings();
            setTimeout(dedupeVideoSettings, 80);
        });
        window.addEventListener('kaona:shell-lang', function () { try { dedupeVideoSettings(); } catch (e) { /* the page changed under us */ } });
        var startVideoObserver = function () {
            dedupeVideoSettings();
            var target = document.getElementById('app') || document.body;
            if (target && typeof MutationObserver === 'function') {
                new MutationObserver(function () {
                    if (isVidSettings()) dedupeVideoSettings();
                }).observe(target, { childList: true, subtree: true });
            }
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startVideoObserver, { once: true });
        else startVideoObserver();
    }

    // 4. A computer (Lucas, 13 Nov.: the shell's bar at the top of Réglages ran over the header, its title
    //    and the profile; « vraiment identique entre les deux modes »):
    //    - Réglages: « Général | Musique | Vidéo » and « Signaler un bug » in a line under the page's
    //      title, in the page itself (the shell keeps its bar for the phone);
    //    - Kaona Video's bar (« barre »): « Recherche » a tab right of « Accueil », as in Music, instead of
    //      the magnifier at the right. Kaona Video's own button does the work.
    //    A phone or a tablet: the same row in the page, as tabs that stay at the top once scrolled to.
    if (desk || phone) {
        var shellStrings = function () {
            try { return up && up.kaonaPlayer && typeof up.kaonaPlayer.strings === 'function' ? up.kaonaPlayer.strings() : null; } catch (e) { return null; }
        };
        var settingsRubric = function () {
            var raw = String(location.hash || '').replace(/^#\/?/, '');
            var head = raw.split(/[/?]/)[0];
            if (head !== 'settings' && head !== 'reglages') return null;
            if (mode === 'video') return 'video';
            var tab = /[?&]tab=(general|video)(&|$)/.exec(raw);
            return tab ? tab[1] : 'music';
        };
        var visibleTitle = function () {
            var all = document.querySelectorAll('.page__title');
            for (var i = 0; i < all.length; i++) if (all[i].offsetParent !== null) return all[i];
            return null;
        };
        var BUG_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 9V7a4 4 0 0 1 8 0v2"/><rect x="6" y="9" width="12" height="11" rx="6"/><path d="M12 9v11M3 13h3M18 13h3M4.5 8.5l2 1.5M19.5 8.5l-2 1.5M4.5 18.5l2-1.5M19.5 18.5l-2-1.5"/></svg>';
        var shellLang = function () {
            try { return String((up && up.kaonaPlayer && up.kaonaPlayer.language) || ''); } catch (e) { return ''; }
        };
        // The line under the rubric shown, as under the bar's tabs (sheet-bar.js sheetUnderline): it slides to the one chosen.
        var slideRubric = function (group, still) {
            var line = group.querySelector('.ks-ul');
            var tab = group.querySelector('button.is-on');
            if (!line || !tab || !tab.offsetWidth) return;
            var left = tab.offsetLeft;
            var same = line.dataset.left === String(left);
            if (same && !still) return;
            line.classList.toggle('is-still', !!still || !line.dataset.left);
            line.classList.toggle('is-back', Number(line.dataset.left || 0) > left);
            line.style.left = left + 'px';
            line.style.right = (group.clientWidth - left - tab.offsetWidth) + 'px';
            line.dataset.left = String(left);
        };
        var markRubric = function (row, rubric) {
            var tabs = row.querySelectorAll('.kp-set-rubrics button');
            for (var k = 0; k < tabs.length; k++) {
                var on = ['general', 'music', 'video'][k] === rubric;
                tabs[k].className = on ? 'is-on' : '';
                tabs[k].setAttribute('aria-selected', String(on));
            }
            slideRubric(row.querySelector('.kp-set-rubrics'), false);
        };
        // A phone: the tabs' place in the page. Scrolled past it, they stay at the top, under the system's bar.
        var scroller = function (row) { return row ? row.closest('.kaona__main') : null; };
        var tabsPlace = function (row, main) {
            var above = row.previousElementSibling;
            var pinned = parseFloat(getComputedStyle(row).top) || 0;
            return above ? Math.max(0, above.offsetTop + above.offsetHeight - pinned) : 0;
        };
        var pinTabs = function (row) {
            var main = scroller(row);
            if (!main) return;
            var top = main.scrollTop;
            row.classList.toggle('is-stuck', top > tabsPlace(row, main));
            var cap = row.parentNode.querySelector('.kp-set-cap');
            if (cap) cap.classList.toggle('is-over', top > 6);
        };
        // From one tab to the next, in the same frame or the other: the title as it was, the new cards from their first.
        var leaveAt = function (row) {
            var main = scroller(row);
            try { if (main) up.__kpSetTop = { top: main.scrollTop, at: Date.now() }; } catch (e) { /* the shell is going */ }
        };
        var arriveAt = function (row) {
            var main = scroller(row);
            var kept = null;
            try { kept = up.__kpSetTop; } catch (e) { kept = null; }
            if (!main || !kept || Date.now() - kept.at > 8000) return;
            // Once: a page drawn again later stays where the finger left it.
            up.__kpSetTop = null;
            main.scrollTop = Math.min(kept.top, Math.ceil(tabsPlace(row, main)) + 1);
            pinTabs(row);
        };
        var watchTabs = function (row) {
            var main = scroller(row);
            if (!main) return;
            if (!main.__kpPinned) {
                main.__kpPinned = true;
                main.addEventListener('scroll', function () {
                    var now = document.querySelector('.kp-set-head--phone');
                    if (now) pinTabs(now);
                }, { passive: true });
            }
            pinTabs(row);
        };
        var settingsHead = function (rubric) {
            var s = shellStrings() || {};
            var row = document.createElement('div');
            row.className = 'kp-set-head';
            row.dataset.rubric = rubric;
            row.dataset.lang = shellLang();
            // The sheet: its own row (the page ends with « Signaler un bug », settings-sheet.js).
            var sheet = document.documentElement.classList.contains('k-sheet');
            if (phone) { sheet = true; row.classList.add('kp-set-head--phone'); }
            if (sheet) row.classList.add('kp-set-head--sheet');
            var group = document.createElement('div');
            group.className = 'kp-set-rubrics';
            group.setAttribute('role', 'tablist');
            group.setAttribute('aria-label', s.settingsGroup || 'Réglages');
            ['general', 'music', 'video'].forEach(function (r) {
                var b = document.createElement('button');
                b.type = 'button';
                b.setAttribute('role', 'tab');
                b.setAttribute('aria-selected', String(r === rubric));
                if (r === rubric) b.className = 'is-on';
                b.textContent = s[r] || ({ general: 'Général', music: 'Musique', video: 'Vidéo' })[r];
                b.addEventListener('click', function () {
                    // Laid over Music's page, « Vidéo » may be on its way out, or this frame just left under the click:
                    // the rubric asked for comes (shell.js).
                    var laid = document.documentElement.classList.contains('kp-laid');
                    var here = !laid && !(up && up.kaonaPlayer && up.kaonaPlayer.mode !== mode);
                    if (r === settingsRubric() && here) return;
                    // At once, while the other rubric is drawn (in the other frame, hidden till then: shell.js).
                    if (!laid) markRubric(row, r);
                    if (phone) leaveAt(row);
                    try { if (up && up.kaonaPlayer && typeof up.kaonaPlayer.openSettings === 'function') up.kaonaPlayer.openSettings(r); } catch (e) { /* ignore */ }
                });
                group.appendChild(b);
            });
            row.appendChild(group);
            if (sheet) {
                var line = document.createElement('i');
                line.className = 'ks-ul is-still';
                line.setAttribute('aria-hidden', 'true');
                group.appendChild(line);
                // Its first place, and again when the words change width (the font arrived).
                if (typeof ResizeObserver === 'function') new ResizeObserver(function () { slideRubric(group, true); }).observe(group);
                return row;
            }
            var bug = document.createElement('button');
            bug.type = 'button';
            bug.className = 'kp-set-bug';
            bug.innerHTML = BUG_SVG;
            var label = document.createElement('span');
            label.textContent = s.reportBug || 'Signaler un bug';
            bug.appendChild(label);
            bug.addEventListener('click', function () {
                try { if (up && up.kaonaPlayer && typeof up.kaonaPlayer.openBugModal === 'function') up.kaonaPlayer.openBugModal(); } catch (e) { /* ignore */ }
            });
            row.appendChild(bug);
            return row;
        };
        // Kaona Video's Réglages are written in French only: their title in the language of the rest of the
        // page (Music's « Général » and « Musique », the shell's rubrics), not « Réglages » beside « Settings »
        // (Lucas, 25 Nov.). Its own word only, never the title of one of its other pages. Also straight from
        // the page's changes (startDesk), before it is painted: no « Réglages » a moment.
        var retitleVideoSettings = function (title) {
            if (mode !== 'video') return;
            if (title === undefined) title = settingsRubric() ? visibleTitle() : null;
            if (!title) return;
            var word = (shellStrings() || {}).settings;
            var shown = String(title.textContent || '').trim();
            if (word && shown !== word && (shown === 'Réglages' || shown === title.dataset.kpTitle)) {
                title.textContent = word;
                title.dataset.kpTitle = word;
            }
        };
        var placeSettingsHead = function () {
            var rubric = settingsRubric();
            var rows = document.querySelectorAll('.kp-set-head');
            // Before its title is looked for: a phone's is drawn by phone-set.css, under this mark.
            if (phone && rubric) docEl.dataset.kpSet = '1';
            var title = rubric ? visibleTitle() : null;
            var anchor = title ? (title.closest('.page__head') || title) : null;
            var lang = shellLang();
            for (var i = 0; i < rows.length; i++) {
                if (anchor && rows[i].previousElementSibling === anchor && rows[i].dataset.lang === lang) {
                    if (rows[i].dataset.rubric === rubric) { anchor = null; continue; }
                    // The sheet's page stays from one rubric to the next (app.js): the row too. It says the rubric drawn under it.
                    var page = anchor.closest('.page--sheet');
                    if (page) {
                        markRubric(rows[i], rubric);
                        rows[i].dataset.rubric = page.dataset.rubric || rubric;
                        if (phone && rows[i].dataset.rubric === rubric && up.kaonaPlayer && up.kaonaPlayer.mode === mode) arriveAt(rows[i]);
                        anchor = null;
                        continue;
                    }
                }
                rows[i].remove();
            }
            if (anchor) {
                var made = settingsHead(rubric);
                anchor.insertAdjacentElement('afterend', made);
                if (phone) {
                    if (!anchor.parentNode.querySelector('.kp-set-cap')) {
                        var cap = document.createElement('div');
                        cap.className = 'kp-set-cap';
                        cap.setAttribute('aria-hidden', 'true');
                        anchor.insertAdjacentElement('beforebegin', cap);
                    }
                    watchTabs(made);
                    slideRubric(made.querySelector('.kp-set-rubrics'), true);
                }
            }
            if (phone && !rubric) delete docEl.dataset.kpSet;
            retitleVideoSettings(title);
        };
        var placeVideoSearchTab = function () {
            // The sheet's bar has its own search (sheet-bar.js).
            if (mode !== 'video' || document.documentElement.classList.contains('k-sheet')) return;
            var bar = document.querySelector('.kaona[data-nav="barre"]');
            if (!bar) return;
            var tabs = bar.querySelector('.nav-tabs');
            var icon = bar.querySelector('.nav-actions .nav-icon[title="Recherche"]');
            if (!tabs || !icon) return;
            icon.dataset.kpHidden = '1';
            var tab = tabs.querySelector('.kp-search-tab');
            if (!tab) {
                var home = tabs.querySelector('.nav-tab[title="Accueil"]');
                if (!home) { delete icon.dataset.kpHidden; return; }
                tab = document.createElement('button');
                tab.type = 'button';
                tab.className = 'nav-tab kp-search-tab';
                tab.title = 'Recherche';
                tab.setAttribute('aria-label', 'Recherche');
                var span = document.createElement('span');
                span.className = 'nav__label';
                span.textContent = 'Recherche';
                tab.appendChild(span);
                home.insertAdjacentElement('afterend', tab);
            }
            // « Découvrir » just after « Recherche », as in Music's bar (Lucas, 17 Nov.).
            var disc = tabs.querySelector('.nav-tab[title="Découvrir"]');
            if (disc && tab.nextElementSibling !== disc) tab.insertAdjacentElement('afterend', disc);
            // The button of this drawing of the bar (Kaona Video draws it again at each screen).
            tab.onclick = function () { icon.click(); };
            var on = icon.classList.contains('is-active');
            tab.classList.toggle('is-active', on);
            if (on) tab.setAttribute('aria-current', 'page');
            else tab.removeAttribute('aria-current');
        };
        // « Kaona » bold and « Player » light, as Music's corner (app.js; Lucas, 13 Nov.).
        var lightenVideoBrand = function () {
            if (mode !== 'video') return;
            var name = document.querySelector('.nav-brand__name');
            if (!name || name.querySelector('.kp-brand-light') || String(name.textContent || '').trim() !== 'Kaolu Player') return;
            name.textContent = 'Kaolu ';
            var light = document.createElement('span');
            light.className = 'kp-brand-light';
            light.textContent = 'Player';
            name.appendChild(light);
        };
        // The Kaolu Account's avatar chosen on Kaolu Suite (Music's settings-sync.js keeps it, same storage) in Kaona
        // Video's profile round, as in Music's (Lucas, 16 Nov.); the letter stays under it.
        var paintVideoAvatar = function () {
            if (mode !== 'video') return;
            var dot = document.querySelector('.nav-avatar__dot');
            if (!dot) return;
            var url = '';
            try { url = localStorage.getItem('kaona:profileAvatar') || ''; } catch (e) { url = ''; }
            var img = dot.querySelector('img.kp-avatar-img');
            if (!url) { if (img) img.remove(); return; }
            if (img && img.getAttribute('src') === url) return;
            if (!img) {
                img = document.createElement('img');
                img.className = 'kp-avatar-img';
                img.alt = '';
                img.referrerPolicy = 'no-referrer';
                img.onerror = function () { img.remove(); };
                dot.appendChild(img);
            }
            img.src = url;
        };
        // The profile round, as Music's (desk-layout.js): a click opens his Kaolu Player profile, Music's
        // #/profile, Music coming on screen (Lucas, 20 Nov.: it opened Réglages › Général); signed out, that
        // page says how to sign in. A right click: Réglages › Général, as before (Kaona Video's own opened
        // Sources, the pill staying and moving: Lucas, 17 Nov.).
        if (mode === 'video') {
            var avatarOf = function (ev) {
                var btn = ev.target && ev.target.closest ? ev.target.closest('.kaona[data-nav="barre"] .nav-actions .nav-avatar') : null;
                return btn && docEl && docEl.dataset.kpDesk === '1' ? btn : null;
            };
            document.addEventListener('click', function (ev) {
                if (!avatarOf(ev)) return;
                try {
                    var kp = up && up.kaonaPlayer;
                    if (!kp) return;
                    if (typeof kp.openIn === 'function' && kp.openIn('music', '#/profile')) {
                        ev.preventDefault();
                        ev.stopPropagation();
                    } else if (typeof kp.openSettings === 'function') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        kp.openSettings('general');
                    }
                } catch (e) { /* the shell is not there: Kaona Video's own way */ }
            }, true);
            document.addEventListener('contextmenu', function (ev) {
                if (!avatarOf(ev)) return;
                try {
                    if (up && up.kaonaPlayer && typeof up.kaonaPlayer.openSettings === 'function') {
                        ev.preventDefault();
                        ev.stopPropagation();
                        up.kaonaPlayer.openSettings('general');
                    }
                } catch (e) { /* idem */ }
            }, true);
        }
        if (desk && mode === 'video') window.addEventListener('storage', function (e) { if (!e.key || e.key === 'kaona:profileAvatar') { try { paintVideoAvatar(); } catch (err) { /* ignore */ } } });
        var deskTimer = null;
        var deskPass = function () {
            deskTimer = null;
            if (desk) try { placeVideoSearchTab(); } catch (e) { /* the app's page changed under us */ }
            try { placeSettingsHead(); } catch (e) { /* idem */ }
            if (desk) try { lightenVideoBrand(); } catch (e) { /* idem */ }
            if (desk) try { paintVideoAvatar(); } catch (e) { /* idem */ }
        };
        // No browser menu on a right click in Music (Lucas, 13 Nov.: « à aucun moment on devrait avoir
        // Print and Save as »): last of all, on the window, once the app's own menus (a song, a card)
        // and its double right click have had the click; a field and a selected text keep Copier,
        // Coller. Kaona Video has its own menus already (its setupContextMenu).
        if (desk && mode === 'music') {
            window.addEventListener('contextmenu', function (e) {
                if (e.defaultPrevented) return;
                var t = e.target && e.target.nodeType === 1 ? e.target : (e.target && e.target.parentElement);
                if (t && t.closest && t.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
                var sel = window.getSelection && window.getSelection();
                if (sel && !sel.isCollapsed && t && sel.containsNode(t, true)) return;
                e.preventDefault();
            });
        }
        var deskSoon = function () { if (!deskTimer) deskTimer = setTimeout(deskPass, 0); };
        window.addEventListener('hashchange', deskSoon);
        // Réglages › Langue changed (shell.js tellLang): the rubrics and the title again, in the new language.
        window.addEventListener('kaona:shell-lang', deskSoon);
        // The rubric clicked shows at once (settingsHead); once the shell has shown or hidden this frame, the
        // row says this frame's rubric again (seen in the bench: « Vidéo » still lit back in « Général »).
        window.addEventListener('kaona:mode', function (ev) {
            var rows = document.querySelectorAll('.kp-set-head');
            var now = settingsRubric();
            for (var i = 0; i < rows.length; i++) {
                markRubric(rows[i], (rows[i].closest('.page--sheet') && now) || rows[i].dataset.rubric);
                if (phone && ev && ev.detail && ev.detail.visible && !ev.detail.early) arriveAt(rows[i]);
            }
        });
        var startDesk = function () {
            deskPass();
            if (typeof MutationObserver === 'function' && document.body) {
                new MutationObserver(function () {
                    try {
                        retitleVideoSettings();
                        // Réglages drawn again without its rubrics: they are back before the screen shows it.
                        if (settingsRubric() ? !document.querySelector('.kp-set-head') : phone && docEl.dataset.kpSet === '1') placeSettingsHead();
                    } catch (e) { /* the page changed under us */ }
                    deskSoon();
                }).observe(document.body, { childList: true, subtree: true });
            }
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startDesk, { once: true });
        else startDesk();
    }

    // 5. Video: « Bande originale » on a film's or a series' page (Lucas's brainstorms, 13–14 Nov.). The
    //    button names the film to the shell (its title, its year, read from the page), which brings Music
    //    on screen on its soundtrack (shell.js openSoundtrack, Kaona Music's #/soundtrack). Kaona Video is
    //    not changed: the button joins its row of actions each time it draws one.
    if (mode === 'video') {
        var placeSoundtrack = function () {
            var actions = document.querySelector('.detail-hero__actions');
            if (!actions || actions.querySelector('.kp-ost-btn')) return;
            var titleEl = document.querySelector('.detail-hero__title');
            var logo = document.querySelector('.detail-hero__logo');
            var title = String((titleEl && titleEl.textContent) || (logo && logo.getAttribute('alt')) || '').trim();
            if (!title) return;
            var year = 0;
            var spans = document.querySelectorAll('.detail-hero__meta span, .detail-hero__meta-row span');
            for (var i = 0; i < spans.length; i++) {
                var m = /^(19|20)\d{2}$/.exec(String(spans[i].textContent || '').trim());
                if (m) { year = Number(m[0]); break; }
            }
            var words = null;
            try { words = up && up.kaonaPlayer && typeof up.kaonaPlayer.strings === 'function' ? up.kaonaPlayer.strings() : null; } catch (e) { words = null; }
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn kp-ost-btn';
            // A note beside the name, as the row's other buttons have theirs; on the phone, a
            // note above the name like the other buttons of the row (Lucas, 23 Nov.; Kaona Video's theme.css shows it).
            var note = document.createElement('span');
            note.className = 'icon kv-ph-ic';
            note.setAttribute('aria-hidden', 'true');
            note.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
            btn.appendChild(note);
            var label = document.createElement('span');
            label.textContent = (words && words.soundtrack) || 'Soundtrack';
            btn.appendChild(label);
            btn.addEventListener('click', function () {
                try { if (up && up.kaonaPlayer && typeof up.kaonaPlayer.openSoundtrack === 'function') up.kaonaPlayer.openSoundtrack({ title: title, year: year }); } catch (e) { /* ignore */ }
            });
            actions.appendChild(btn);
        };
        var ostTimer = null;
        var ostSoon = function () {
            if (ostTimer) return;
            ostTimer = setTimeout(function () { ostTimer = null; try { placeSoundtrack(); } catch (e) { /* the page changed under us */ } }, 0);
        };
        var startSoundtrack = function () {
            ostSoon();
            if (typeof MutationObserver === 'function' && document.body) new MutationObserver(ostSoon).observe(document.body, { childList: true, subtree: true });
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startSoundtrack, { once: true });
        else startSoundtrack();
    }

    // 5b. Video: its windows (Demander, a version, the trailer: .kv-modal, .trailer-modal, put on the body) cover
    // the page, and the shell's « Musique | Vidéo » pill goes away under them, as Music's do (overlay-signal.js).
    // Lucas, 23 Nov.: the pill sat on the close button of « Demander ». Read from the page each time it changes.
    if (inPlayer && mode === 'video') {
        var coverSaid = null;
        var coverQueued = false;
        var tellCover = function () {
            coverQueued = false;
            var on = false;
            try { on = !!document.querySelector('.kv-modal, .trailer-modal'); } catch (e) { on = false; }
            window.__kaonaCovered = on;
            if (on === coverSaid) return;
            try {
                if (up && up.kaonaPlayer && typeof up.kaonaPlayer.setCovered === 'function') { up.kaonaPlayer.setCovered('video', on); coverSaid = on; }
            } catch (e) { /* no shell above */ }
        };
        var coverSoon = function () { if (!coverQueued) { coverQueued = true; Promise.resolve().then(tellCover); } };
        var startCover = function () {
            tellCover();
            if (typeof MutationObserver === 'function' && document.body) new MutationObserver(coverSoon).observe(document.body, { childList: true });
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startCover, { once: true });
        else startCover();
    }

    // 6. Linux and the Mac (the build says so on this script's tag, data-kp-titlebar: build-player.mjs,
    // TITLEBAR_PLATFORMS). WebKitGTK gives Tauri's page scripts to the top page only (wry,
    // UserContentInjectedFrames::TopFrame), and so does WKWebView (WKUserScript forMainFrameOnly,
    // docs/KAONA-PLAYER-MAC.md): neither frame has Tauri's title-bar script (drag.js), and a bar marked
    // data-tauri-drag-region would neither move nor maximize the window. drag.js's rules, here, through
    // the shell's bridge. Kaona Video's page draws its window buttons on Windows only (host-tauri.js,
    // windowControls): on Linux they are added to its bar here, the same as its own (setupWindowControls
    // in its app.js), and its top bar moves the window by its empty parts, as on Windows. Kaona Music's
    // frame resizes the window from its edges itself (window-controls.js, `edges`); Kaona Video's does it here.
    // The Mac hides the system's traffic lights as Kaona Music does (macos.rs): the same buttons there; its
    // window has edges of its own (a titled window), and a double click maximizes on the release (drag.js).
    var titlebar = false;
    try { titlebar = !!document.currentScript && document.currentScript.hasAttribute('data-kp-titlebar'); } catch (e) { titlebar = false; }
    var mac = false;
    try { mac = /Mac/.test(String(navigator.platform || '')) || /Macintosh/.test(String(navigator.userAgent || '')); } catch (e) { mac = false; }
    if (titlebar && desk) {
        boot.titlebar = true;
        var winInvoke = function (cmd, args) {
            try { return Promise.resolve(window.__TAURI_INTERNALS__.invoke('plugin:window|' + cmd, args || {})); } catch (e) { return Promise.reject(e); }
        };
        var DRAG_ATTR = 'data-tauri-drag-region';
        var CLICKABLE = { A: 1, BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SUMMARY: 1 };
        var ROLES = { button: 1, link: 1, menuitem: 1, tab: 1, checkbox: 1, radio: 1, switch: 1, option: 1 };
        // Kaona Video's bars, which its page marks on Windows only: the 30 px band and the top bar.
        var VIDEO_BARS = '.k-winbar, .kaona[data-nav="barre"] > .kaona__side';
        var clickable = function (el) {
            return !!CLICKABLE[el.tagName]
                || (el.hasAttribute('contenteditable') && el.getAttribute('contenteditable') !== 'false')
                || (el.hasAttribute('tabindex') && el.getAttribute('tabindex') !== '-1')
                || !!ROLES[el.getAttribute('role')];
        };
        var dragAttr = function (el) {
            var attr = el.getAttribute(DRAG_ATTR);
            if (attr === null && mode === 'video' && typeof el.matches === 'function' && el.matches(VIDEO_BARS)) attr = '';
            return attr;
        };
        // drag.js's isDragRegion: bare or "true" → direct clicks on the element; "deep" → its subtree;
        // "false" → never; a clickable element without the attribute stops the walk.
        var dragRegion = function (path) {
            for (var i = 0; i < path.length; i++) {
                var el = path[i];
                if (!el || el.nodeType !== 1 || typeof el.getAttribute !== 'function') continue;
                var attr = dragAttr(el);
                if (attr === null && clickable(el)) return false;
                if (attr === null) continue;
                if (attr === 'false') return false;
                if (attr === 'deep') return true;
                if (attr === '' || attr === 'true') return el === path[0];
            }
            return false;
        };
        var downX = 0;
        var downY = 0;
        document.addEventListener('mousedown', function (e) {
            if (e.button !== 0 || (e.detail !== 1 && e.detail !== 2)) return;
            if (!dragRegion(typeof e.composedPath === 'function' ? e.composedPath() : [e.target])) return;
            // The Mac maximizes on the release, if the pointer has not moved since (drag.js, as the system does).
            if (mac && e.detail === 2) { downX = e.clientX; downY = e.clientY; return; }
            e.preventDefault();
            e.stopImmediatePropagation();
            winInvoke(e.detail === 2 ? 'internal_toggle_maximize' : 'start_dragging').catch(function () { /* the window is gone */ });
        });
        if (mac) {
            document.addEventListener('mouseup', function (e) {
                if (e.button !== 0 || e.detail !== 2 || e.clientX !== downX || e.clientY !== downY) return;
                if (!dragRegion(typeof e.composedPath === 'function' ? e.composedPath() : [e.target])) return;
                winInvoke('internal_toggle_maximize').catch(function () { /* the window is gone */ });
            });
        }

        if (mode === 'video') {
            var maxed = false;
            var full = false;
            var WIN_GLYPHS = {
                min: '<path d="M0.5 5.5h10"/>',
                max: '<rect x="0.5" y="0.5" width="10" height="10"/>',
                restore: '<rect x="0.5" y="2.5" width="8" height="8"/><path d="M2.5 2.5v-2h8v8h-2"/>',
                close: '<path d="m0.5 0.5 10 10"/><path d="m10.5 0.5-10 10"/>',
            };
            var glyph = function (name) {
                return '<svg viewBox="0 0 11 11" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1">' + WIN_GLYPHS[name] + '</svg>';
            };
            var maxBtn = null;
            var syncWindow = function () {
                Promise.all([winInvoke('is_maximized').catch(function () { return false; }), winInvoke('is_fullscreen').catch(function () { return false; })]).then(function (r) {
                    maxed = !!r[0];
                    full = !!r[1];
                    if (maxBtn) {
                        maxBtn.innerHTML = glyph(maxed ? 'restore' : 'max');
                        maxBtn.title = maxed ? 'Restaurer' : 'Agrandir';
                        maxBtn.setAttribute('aria-label', maxBtn.title);
                    }
                    if (document.body) document.body.classList.toggle('is-fullscreen', full);
                });
            };
            var button = function (cls, label, name, cmd) {
                var b = document.createElement('button');
                b.type = 'button';
                b.className = 'k-winbtn k-winbtn--ctl ' + cls;
                b.title = label;
                b.setAttribute('aria-label', label);
                b.innerHTML = glyph(name);
                b.addEventListener('click', function () { winInvoke(cmd).catch(function () { /* ignore */ }); });
                return b;
            };
            // The bar is made once by Kaona Video (renderWindowQuickBar), in the body.
            var placeButtons = function () {
                var bar = document.querySelector('.k-winbar');
                if (!bar || !document.body || document.body.classList.contains('has-winctl')) return !!bar;
                maxBtn = button('k-winbtn--max', 'Agrandir', 'max', 'toggle_maximize');
                var box = document.createElement('div');
                box.className = 'k-winbtns k-winbar__ctl';
                box.append(button('k-winbtn--min', 'Réduire', 'min', 'minimize'), maxBtn, button('k-winbtn--close', 'Fermer', 'close', 'close'));
                bar.append(box);
                document.body.classList.add('has-winctl');
                syncWindow();
                return true;
            };
            var startButtons = function () {
                if (placeButtons() || typeof MutationObserver !== 'function' || !document.body) return;
                var watch = new MutationObserver(function () { if (placeButtons()) watch.disconnect(); });
                watch.observe(document.body, { childList: true });
            };
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startButtons, { once: true });
            else startButtons();

            // Réglages › Vidéo: what only Windows does with a film's HDR (its HDR switch, an HDR signal sent
            // to the screen). On Linux the film is always converted for the screen (mpv.rs as vendored,
            // win_hdr: no HDR screen), so the two rows would change nothing.
            var WINDOWS_ONLY = ['HDR de Windows pendant les films', 'Envoyer le HDR à l’écran', "Envoyer le HDR à l'écran"];
            var hideWindowsRows = function () {
                var at = String(location.hash || '').replace(/^#\/?/, '').split(/[/?]/)[0];
                if (at !== 'settings' && at !== 'reglages') return;
                var labels = document.querySelectorAll('.form-field > label');
                for (var i = 0; i < labels.length; i++) {
                    if (WINDOWS_ONLY.indexOf(String(labels[i].textContent || '').trim()) >= 0 && labels[i].parentNode) labels[i].parentNode.dataset.kpHidden = '1';
                }
            };
            window.addEventListener('hashchange', function () { setTimeout(hideWindowsRows, 80); });
            var startRows = function () {
                hideWindowsRows();
                var target = document.getElementById('app') || document.body;
                if (target && typeof MutationObserver === 'function') new MutationObserver(hideWindowsRows).observe(target, { childList: true, subtree: true });
            };
            if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startRows, { once: true });
            else startRows();
            window.addEventListener('resize', syncWindow, { passive: true });
            window.addEventListener('focus', function () { if (document.body) document.body.classList.remove('is-unfocused'); });
            window.addEventListener('blur', function () { if (document.body) document.body.classList.add('is-unfocused'); });

            // The window's edges: Linux's, a window without a title bar (a Mac's has its own).
            if (!mac) {
                // The window's edges and corners (5 px), as Kaona Music's window-controls.js (edgeAt).
                var CURSORS = { North: 'n-resize', South: 's-resize', East: 'e-resize', West: 'w-resize', NorthEast: 'ne-resize', NorthWest: 'nw-resize', SouthEast: 'se-resize', SouthWest: 'sw-resize' };
                var edgeOf = function (e) {
                    if (maxed || full || document.fullscreenElement) return '';
                    if (e.target && typeof e.target.closest === 'function' && e.target.closest('.k-winbtns')) return '';
                    var w = window.innerWidth, h = window.innerHeight, x = e.clientX, y = e.clientY, border = 8;
                    var ns = y < border ? 'North' : y >= h - border ? 'South' : '';
                    var we = x < border ? 'West' : x >= w - border ? 'East' : '';
                    return ns + we;
                };
                var shown = '';
                window.addEventListener('mousemove', function (e) {
                    var dir = edgeOf(e);
                    if (dir === shown) return;
                    shown = dir;
                    if (docEl) docEl.style.cursor = dir ? CURSORS[dir] : '';
                }, { passive: true });
                window.addEventListener('mousedown', function (e) {
                    if (e.button !== 0) return;
                    var dir = edgeOf(e);
                    if (!dir) return;
                    e.preventDefault();
                    e.stopPropagation();
                    winInvoke('start_resize_dragging', { value: dir }).catch(function () { /* ignore */ });
                }, true);
            }
        }
    } else if (desk && window.__TAURI_INTERNALS__ && /Windows/.test(String((window.navigator && window.navigator.userAgent) || ''))) {
        // Windows: the window is frameless and transparent, and its frames cover all of it; Tauri's own
        // script moves it, but the edges are not always grabbable. A press within 8 px of an edge starts
        // the resize here (same rules as above; never over the window's buttons, nor maximized).
        (function () {
            var invoke = function (cmd, args) {
                try { return Promise.resolve(window.__TAURI_INTERNALS__.invoke('plugin:window|' + cmd, args || {})); } catch (e) { return Promise.reject(e); }
            };
            var locked = false;
            var syncLock = function () {
                Promise.all([invoke('is_maximized').catch(function () { return false; }), invoke('is_fullscreen').catch(function () { return false; })])
                    .then(function (r) { locked = !!r[0] || !!r[1]; });
            };
            syncLock();
            window.addEventListener('resize', syncLock, { passive: true });
            var CURSORS = { North: 'n-resize', South: 's-resize', East: 'e-resize', West: 'w-resize', NorthEast: 'ne-resize', NorthWest: 'nw-resize', SouthEast: 'se-resize', SouthWest: 'sw-resize' };
            var edgeOf = function (e) {
                if (locked || document.fullscreenElement) return '';
                if (e.target && typeof e.target.closest === 'function' && e.target.closest('.k-winbtns')) return '';
                var w = window.innerWidth, h = window.innerHeight, x = e.clientX, y = e.clientY, border = 8;
                var ns = y < border ? 'North' : y >= h - border ? 'South' : '';
                var we = x < border ? 'West' : x >= w - border ? 'East' : '';
                return ns + we;
            };
            var shown = '';
            window.addEventListener('mousemove', function (e) {
                var dir = edgeOf(e);
                if (dir === shown) return;
                shown = dir;
                if (docEl) docEl.style.cursor = dir ? CURSORS[dir] : '';
            }, { passive: true });
            window.addEventListener('mousedown', function (e) {
                if (e.button !== 0) return;
                var dir = edgeOf(e);
                if (!dir) return;
                e.preventDefault();
                e.stopPropagation();
                invoke('start_resize_dragging', { value: dir }).catch(function () { /* ignore */ });
            }, true);
        })();
    }
    // 7. The same computers (data-kp-titlebar): what Kaona Video's and Kaona Music's pages expect of a
    //    Windows PC and do not find there.
    //    - Music: the Mac's media keys and Control Center come to the music player's own Media Session
    //      handlers (WebKit publishes « À l'écoute » itself), never through Kaona Music's host
    //      (host-tauri.js, onMediaAction) as Windows' do: a film on screen would never hear them, and play
    //      would start the music over it. Each handler asks the shell first (takeMediaAction): with a film on
    //      screen, play and pause are its play/pause (the session is the music's, paused, so the key always
    //      says « play »), previous and next its episodes, or 10 s in a film; 10 s back and on are always that.
    //    - Video: the screen's HDR switch is Windows' (mpv.rs answers fixed values elsewhere): no button
    //      that does nothing.
    if (titlebar && desk && mode === 'music') {
        try {
            var session = navigator.mediaSession;
            if (session && typeof session.setActionHandler === 'function') {
                var setHandler = session.setActionHandler.bind(session);
                var FOR_FILM = { play: 'toggle', pause: 'toggle', stop: 'stop', previoustrack: 'prev', nexttrack: 'next', seekbackward: 'back', seekforward: 'forward' };
                session.setActionHandler = function (action, handler) {
                    if (typeof handler !== 'function' || !FOR_FILM[action]) return setHandler(action, handler);
                    return setHandler(action, function (details) {
                        try {
                            if (up.kaonaPlayer && typeof up.kaonaPlayer.takeMediaAction === 'function' && up.kaonaPlayer.takeMediaAction(FOR_FILM[action])) return undefined;
                        } catch (e) { /* the shell is going */ }
                        return handler(details);
                    });
                };
                boot.mediaKeys = true;
            }
        } catch (e) { /* no Media Session here */ }
    }
    if (titlebar && desk && mode === 'video') {
        try {
            var hdrStyle = document.createElement('style');
            hdrStyle.textContent = '.k-winbar__quick .k-winbtn[title^="Écran"] { display: none !important; }';
            (document.head || docEl).appendChild(hdrStyle);
        } catch (e) { /* ignore */ }
    }
    // 8. Video, every platform: Kaona Video (main 8679c63, its app.js, theater.append) hands its player the
    //    phone's level bars and centre buttons even where there are none (a computer: null), and
    //    Element.append writes « null » for each: « nullnullnull » at the top left of a film (seen under Linux
    //    and on the Mac, 14 Nov.). Until Kaona Video leaves them out, the frame takes such text away.
    if (mode === 'video' && typeof MutationObserver === 'function') {
        var dropNulls = function (box) {
            for (var c = box.firstChild; c; ) {
                var next = c.nextSibling;
                if (c.nodeType === 3 && c.data === 'null') box.removeChild(c);
                c = next;
            }
        };
        var watchTheater = function () {
            var theater = document.getElementById('theater');
            if (!theater) return;
            dropNulls(theater);
            new MutationObserver(function () { dropNulls(theater); }).observe(theater, { childList: true });
            boot.nullText = true;
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchTheater, { once: true });
        else watchTheater();
    }
    // 9. The shell follows the page's theme (its mode switch and rubrics are drawn in the shell's own document).
    try {
        var syncTheme = function () {
            var shell = window.parent.document;
            if (!shell || !shell.documentElement) return;
            shell.documentElement.setAttribute('data-theme', document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
        };
        if (window.parent !== window && typeof MutationObserver === 'function') {
            new MutationObserver(syncTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
            syncTheme();
        }
    } catch (e) { /* ignore */ }
    // 10. Video's round buttons follow Music's look: Music writes its look on the shell's document, Video reads it there.
    try {
        var shellRoot = window.parent !== window && window.parent.document && window.parent.document.documentElement;
        if (shellRoot && typeof MutationObserver === 'function') {
            var from = mode === 'video' ? shellRoot : document.documentElement;
            var to = mode === 'video' ? document.documentElement : shellRoot;
            var fromAttr = mode === 'video' ? 'data-music-look' : 'data-look';
            var syncLook = function () { to.setAttribute('data-music-look', from.getAttribute(fromAttr) || ''); };
            new MutationObserver(syncLook).observe(from, { attributes: true, attributeFilter: [fromAttr] });
            syncLook();
        }
    } catch (e) { /* ignore */ }
})();
