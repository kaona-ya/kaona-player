// The mini-player's window (mini.html): shows what the main window plays and
// sends transport commands back over Tauri events (`kaona:mini-state` →
// `kaona:mini-cmd`). Supports both the classic horizontal bar (340×92) and a
// resizable 1:1 cover-art square mode (160×160 to 420×420).

import { t, getLang, setLangSetting, onLangChange } from './app/i18n.js';

export const MINI_SQUARE_MIN = 160;
export const MINI_SQUARE_MAX = 420;
export const MINI_SQUARE_DEFAULT = 240;
export const MINI_BAR_SIZE = Object.freeze({ width: 340, height: 92 });

const MODE_KEY = 'kaona:mini-mode';
const SIZE_KEY = 'kaona:mini-square-size';

export function clampSquareSize(px) {
    const n = Math.round(Number(px) || MINI_SQUARE_DEFAULT);
    return Math.max(MINI_SQUARE_MIN, Math.min(MINI_SQUARE_MAX, n));
}

export function windowSizeForMini(mode, squareSize = MINI_SQUARE_DEFAULT) {
    if (mode === 'square') {
        const s = clampSquareSize(squareSize);
        return { width: s, height: s };
    }
    return { width: MINI_BAR_SIZE.width, height: MINI_BAR_SIZE.height };
}

function initMiniWindow() {
    const $ = (id) => document.getElementById(id);
    const root = $('mini');
    if (!root) return;
    const art = $('art');
    const title = $('title');
    const artist = $('artist');
    const fill = $('fill');
    const prog = $('prog');
    const toggle = $('toggle');
    const likeBtn = $('like');
    const squareBtn = $('square');
    const resizeGrip = $('resize');
    let duration = 0;
    let playing = false;
    let liked = false;
    let hasTrack = false;
    let emit = () => {};
    let tauriWin = null;
    let LogicalSizeCtor = null;

    let mode = 'bar';
    let squareSize = MINI_SQUARE_DEFAULT;
    try {
        if (localStorage.getItem(MODE_KEY) === 'square') mode = 'square';
        squareSize = clampSquareSize(localStorage.getItem(SIZE_KEY) || MINI_SQUARE_DEFAULT);
    } catch { /* ignore */ }

    const send = (cmd, extra = {}) => emit('kaona:mini-cmd', { cmd, ...extra });

    async function applyWindowGeometry() {
        root.classList.toggle('is-square', mode === 'square');
        if (squareBtn) {
            const label = mode === 'square' ? t('desktop.mini.barMode') : t('desktop.mini.squareMode');
            squareBtn.title = label;
            squareBtn.setAttribute('aria-label', label);
            squareBtn.classList.toggle('is-on', mode === 'square');
        }
        if (!tauriWin) return;
        const { width, height } = windowSizeForMini(mode, squareSize);
        try {
            if (LogicalSizeCtor) await tauriWin.setSize(new LogicalSizeCtor(width, height));
            else await tauriWin.setSize({ type: 'Logical', width, height });
        } catch { /* ignore */ }
    }

    function setMode(nextMode) {
        mode = nextMode === 'square' ? 'square' : 'bar';
        try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
        applyWindowGeometry();
    }

    function setSquareSize(nextPx) {
        squareSize = clampSquareSize(nextPx);
        try { localStorage.setItem(SIZE_KEY, String(squareSize)); } catch { /* ignore */ }
        if (mode === 'square') applyWindowGeometry();
    }

    function paintLabels() {
        document.documentElement.lang = getLang();
        if (!hasTrack) title.textContent = t('desktop.mini.nothing');
        prog.title = t('desktop.mini.seek');
        $('prev').setAttribute('aria-label', t('desktop.mini.prevTrack'));
        $('prev').title = t('desktop.mini.prevTrack');
        $('next').setAttribute('aria-label', t('desktop.mini.nextTrack'));
        $('next').title = t('desktop.mini.nextTrack');
        $('close').setAttribute('aria-label', t('desktop.mini.close'));
        $('close').title = t('desktop.mini.close');
        $('main').setAttribute('aria-label', t('desktop.mini.backToKaona'));
        $('main').title = t('desktop.mini.backToKaona');
        $('full').setAttribute('aria-label', t('desktop.mini.fullScreen'));
        $('full').title = t('desktop.mini.fullScreen');
        if (likeBtn) {
            likeBtn.textContent = liked ? '♥' : '♡';
            likeBtn.classList.toggle('is-liked', liked);
            likeBtn.title = t('desktop.tray.like');
            likeBtn.setAttribute('aria-label', t('desktop.tray.like'));
        }
        if (squareBtn) {
            const label = mode === 'square' ? t('desktop.mini.barMode') : t('desktop.mini.squareMode');
            squareBtn.title = label;
            squareBtn.setAttribute('aria-label', label);
        }
        const playLabel = playing ? t('common.pause') : t('common.play');
        toggle.title = playLabel;
        toggle.setAttribute('aria-label', playLabel);
    }
    paintLabels();
    onLangChange(paintLabels);

    function render(st = {}) {
        if (st.lang) setLangSetting(st.lang);
        hasTrack = !!st.title;
        title.textContent = st.title || t('desktop.mini.nothing');
        artist.textContent = st.artist || '';
        if (st.cover) { art.src = st.cover; art.classList.remove('is-empty'); }
        else { art.removeAttribute('src'); art.classList.add('is-empty'); }
        playing = !!st.playing;
        liked = !!st.liked;
        toggle.textContent = playing ? '❚❚' : '▶';
        const playLabel = playing ? t('common.pause') : t('common.play');
        toggle.title = playLabel;
        toggle.setAttribute('aria-label', playLabel);
        if (likeBtn) {
            likeBtn.textContent = liked ? '♥' : '♡';
            likeBtn.classList.toggle('is-liked', liked);
        }
        duration = Number(st.duration) || 0;
        const pct = duration > 0 ? Math.min(100, Math.max(0, ((Number(st.time) || 0) / duration) * 100)) : 0;
        fill.style.width = pct.toFixed(1) + '%';
        if (st.accent) document.documentElement.style.setProperty('--k-accent', st.accent);
    }

    $('prev').addEventListener('click', () => send('prev'));
    toggle.addEventListener('click', () => send('toggle'));
    $('next').addEventListener('click', () => send('next'));
    if (likeBtn) likeBtn.addEventListener('click', () => send('like'));
    if (squareBtn) squareBtn.addEventListener('click', () => setMode(mode === 'square' ? 'bar' : 'square'));
    $('main').addEventListener('click', () => send('show-main'));
    $('full').addEventListener('click', () => send('fullscreen'));
    prog.addEventListener('click', (e) => {
        if (duration <= 0) return;
        const r = prog.getBoundingClientRect();
        const k = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        send('seek', { time: k * duration });
    });

    // Interactive corner resize in 1:1 square mode (160 px .. 420 px)
    if (resizeGrip) {
        let dragging = false;
        let startX = 0, startY = 0, startSize = MINI_SQUARE_DEFAULT;
        resizeGrip.addEventListener('pointerdown', (e) => {
            if (mode !== 'square') return;
            e.stopPropagation();
            e.preventDefault();
            resizeGrip.setPointerCapture(e.pointerId);
            dragging = true;
            startX = e.screenX;
            startY = e.screenY;
            startSize = squareSize;
        });
        resizeGrip.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const delta = Math.max(e.screenX - startX, e.screenY - startY);
            setSquareSize(startSize + delta);
        });
        const endDrag = () => { dragging = false; };
        resizeGrip.addEventListener('pointerup', endDrag);
        resizeGrip.addEventListener('pointercancel', endDrag);
    }

    // Wheel resize in 1:1 square mode when holding Ctrl or Alt
    root.addEventListener('wheel', (e) => {
        if (mode !== 'square' || (!e.ctrlKey && !e.altKey)) return;
        e.preventDefault();
        setSquareSize(squareSize + (e.deltaY < 0 ? 20 : -20));
    }, { passive: false });

    (async () => {
        try {
            const ev = await import('@tauri-apps/api/event');
            const winMod = await import('@tauri-apps/api/window');
            emit = ev.emit;
            tauriWin = winMod.getCurrentWindow();
            LogicalSizeCtor = winMod.LogicalSize || null;
            await ev.listen('kaona:mini-state', (e) => render(e.payload || {}));
            $('close').addEventListener('click', () => tauriWin.hide());
            await applyWindowGeometry();
            // Dragging anywhere that is not a control moves the window: WebView2's
            // data-tauri-drag-region does not reach through the child text nodes.
            document.addEventListener('mousedown', (e) => {
                if (e.button !== 0) return;
                if (e.target.closest('button, #prog, #resize')) return;
                tauriWin.startDragging().catch(() => {});
            });
            send('hello');
        } catch {
            render();
            applyWindowGeometry();
        }
    })();
}

if (typeof document !== 'undefined' && document.getElementById('mini')) {
    initMiniWindow();
}
