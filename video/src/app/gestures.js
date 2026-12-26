// iOS Touch Gesture & Orientation Engine for Kaona Video Player:
// - Double-tap left (-10 s) / Double-tap right (+10 s) with cumulative ripple animation
// - Vertical pan on left half = Brightness (Luminosité) ; right half = Volume
// - Long press on video = 2× accelerated playback while finger remains pressed
// - Pinch-to-zoom (2 fingers) = toggle between 16:9 original ('contain') and OLED fullscreen fill ('cover')
// - Automatic Landscape orientation lock on playback start & Portrait restoration on close

import { L } from './i18n.js';

export const DOUBLE_TAP_WINDOW_MS = 300;
export const LONG_PRESS_DELAY_MS = 400;
export const SWIPE_THRESHOLD_PX = 12;

/**
 * Switches the iPhone / mobile viewport into Landscape mode when video playback begins.
 */
export async function enterMobileLandscape(platform = null) {
    if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-orientation', 'landscape');
        document.body?.classList.add('is-landscape');
    }
    if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.lock === 'function') {
        try {
            await screen.orientation.lock('landscape');
        } catch {
            // Safari / WKWebView may manage orientation natively via AVPlayer / fullscreen
        }
    }
    if (platform && typeof platform.setOrientation === 'function') {
        try {
            await platform.setOrientation('landscape');
        } catch { /* ignore */ }
    }
    return 'landscape';
}

/**
 * Restores Portrait orientation when the video player is closed.
 */
export async function exitMobileLandscape(platform = null) {
    if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-orientation', 'portrait');
        document.body?.classList.remove('is-landscape');
    }
    if (typeof screen !== 'undefined' && screen.orientation) {
        try {
            if (typeof screen.orientation.lock === 'function') {
                await screen.orientation.lock('portrait-primary');
            }
        } catch {
            try {
                screen.orientation.unlock?.();
            } catch { /* ignore */ }
        }
    }
    if (platform && typeof platform.setOrientation === 'function') {
        try {
            await platform.setOrientation('portrait');
        } catch { /* ignore */ }
    }
    return 'portrait';
}

/**
 * Creates a touch gesture controller for the mobile video stage.
 */
export function createPlayerGestureController({
    getBrightness = () => 100, // 20..140 (%)
    getVolume = () => 100, // 0..130 (%)
    getZoomMode = () => 'contain', // 'contain' (16:9) | 'cover' (Plein écran OLED)
    onSingleTap = () => {},
    onDoubleTapSeek = () => {},
    onBrightnessChange = () => {},
    onVolumeChange = () => {},
    onLongPressSpeed = () => {},
    onZoomModeChange = () => {},
    onGestureHudHide = () => {},
    // Réglables par l'appelant (téléphone : barres de niveau, app.js) ; les défauts gardent l'ancien geste.
    swipeThresholdPx = SWIPE_THRESHOLD_PX, // déplacement avant de décider : toucher, horizontal ou niveau
    travel = 0.72, // part de la hauteur de l'image qui vaut toute l'échelle
    edgeGuardPx = 0, // bande des bords de l'écran laissée aux gestes du système
    brightnessRange = [20, 140],
    volumeRange = [0, 130],
    canAdjust = () => true, // (cible) : false laisse le glissement vertical sans effet
    onLevelStart = () => {},
    onLevelEnd = () => {},
} = {}) {
    let lastTapTime = 0;
    let lastTapX = 0;
    let lastTapY = 0;
    let lastTapSide = null;
    let cumulativeSeekSec = 0;
    let singleTapTimer = null;

    let touchActive = false;
    let startX = 0;
    let startY = 0;
    let startBrightness = 100;
    let startVolume = 100;
    let gestureMode = null; // 'swipe-brightness' | 'swipe-volume' | 'long-press' | 'pinch' | 'ignore-…' | null
    let edgeStart = false;
    let longPressTimer = null;
    let initialPinchDistance = 0;

    function clearLongPressTimer() {
        if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
        }
    }

    /**
     * Programmatic or touch-driven tap handler (detects double-tap left -10s / right +10s vs single tap).
     */
    function registerTap(clientX, clientY, stageWidth = 852, now = Date.now()) {
        const w = Math.max(1, Number(stageWidth) || 852);
        const side = clientX < w * 0.45 ? 'left' : clientX > w * 0.55 ? 'right' : 'center';
        const dt = now - lastTapTime;
        const dist = Math.hypot(clientX - lastTapX, clientY - lastTapY);

        if (side !== 'center' && dt > 0 && dt <= DOUBLE_TAP_WINDOW_MS && dist < 80 && (lastTapSide === side || lastTapSide === null)) {
            if (singleTapTimer) {
                clearTimeout(singleTapTimer);
                singleTapTimer = null;
            }
            const deltaSec = side === 'left' ? -10 : 10;
            cumulativeSeekSec = lastTapSide === side ? cumulativeSeekSec + deltaSec : deltaSec;
            lastTapTime = now;
            lastTapX = clientX;
            lastTapY = clientY;
            lastTapSide = side;

            const payload = {
                side,
                deltaSec,
                cumulativeSec: cumulativeSeekSec,
                label: side === 'left' ? `${cumulativeSeekSec} s` : `+${cumulativeSeekSec} s`,
                clientX,
                clientY,
            };
            onDoubleTapSeek(payload);
            return { type: 'double-tap', ...payload };
        }

        lastTapTime = now;
        lastTapX = clientX;
        lastTapY = clientY;
        lastTapSide = side === 'center' ? null : side;
        cumulativeSeekSec = 0;

        if (singleTapTimer) clearTimeout(singleTapTimer);
        singleTapTimer = setTimeout(() => {
            singleTapTimer = null;
            onSingleTap({ clientX, clientY });
        }, DOUBLE_TAP_WINDOW_MS);

        return { type: 'single-tap-pending', side, clientX, clientY };
    }

    /**
     * Vertical swipe calculation:
     * - Left half (`startX < stageWidth / 2`): adjusts Brightness (`20 %` .. `140 %`)
     * - Right half (`startX >= stageWidth / 2`): adjusts Volume (`0 %` .. `130 %`)
     */
    function swipeVertical(originX, originY, currentY, stageWidth = 852, stageHeight = 393, baseValue = null) {
        const w = Math.max(1, Number(stageWidth) || 852);
        const h = Math.max(120, Number(stageHeight) || 393);
        const dy = originY - currentY; // Upward movement -> positive delta
        const deltaPct = Math.round((dy / (h * travel)) * 100);
        const isLeftHalf = originX < w * 0.5;

        if (isLeftHalf) {
            const initial = baseValue != null ? Number(baseValue) : startBrightness;
            const percent = Math.max(brightnessRange[0], Math.min(brightnessRange[1], Math.round(initial + deltaPct)));
            const brightness = Number((percent / 100).toFixed(2));
            const payload = {
                target: 'brightness',
                side: 'left',
                brightness,
                percent,
                deltaPercent: deltaPct,
                label: L('Luminosité · {n} %', { n: percent }),
            };
            onBrightnessChange(payload);
            return payload;
        } else {
            const initial = baseValue != null ? Number(baseValue) : startVolume;
            const volume = Math.max(volumeRange[0], Math.min(volumeRange[1], Math.round(initial + deltaPct)));
            const payload = {
                target: 'volume',
                side: 'right',
                volume,
                percent: Math.min(100, volume),
                deltaPercent: deltaPct,
                label: L('Volume · {n} %', { n: volume }),
            };
            onVolumeChange(payload);
            return payload;
        }
    }

    /**
     * Long-press 2x speed activation & release.
     */
    function beginLongPress() {
        gestureMode = 'long-press';
        const payload = { active: true, speed: 2.0, label: 'Lecture accélérée 2×' };
        onLongPressSpeed(payload);
        return payload;
    }

    function endLongPress() {
        const wasLongPress = gestureMode === 'long-press';
        if (wasLongPress) {
            gestureMode = null;
            const payload = { active: false, speed: 1.0, label: L('Vitesse normale 1×') };
            onLongPressSpeed(payload);
            return payload;
        }
        return { active: false, speed: 1.0 };
    }

    /**
     * Two-finger pinch-to-zoom:
     * - Pinch out (`scale > 1.12`) -> `'cover'` (Remplissage plein écran OLED de l'iPhone)
     * - Pinch in (`scale < 0.88`) -> `'contain'` (Format original 16:9)
     */
    function pinch(initialDist, currentDist) {
        const d0 = Math.max(1, Number(initialDist) || 100);
        const d1 = Math.max(1, Number(currentDist) || 100);
        const scale = d1 / d0;
        let nextMode = getZoomMode();

        if (scale > 1.12) {
            nextMode = 'cover';
        } else if (scale < 0.88) {
            nextMode = 'contain';
        } else {
            return { changed: false, mode: nextMode, scale };
        }

        const label =
            nextMode === 'cover'
                ? 'Remplissage plein écran OLED'
                : 'Format original 16:9';
        const payload = { changed: true, mode: nextMode, scale, label };
        onZoomModeChange(payload);
        return payload;
    }

    /**
     * Attaches native touch listeners (`touchstart`, `touchmove`, `touchend`, `touchcancel`) to a stage element.
     */
    function attach(stageEl) {
        if (!stageEl || typeof stageEl.addEventListener !== 'function') return () => {};

        const onTouchStart = (e) => {
            if (!e.touches || e.touches.length === 0) return;

            if (e.touches.length === 2) {
                clearLongPressTimer();
                gestureMode = 'pinch';
                const t0 = e.touches[0];
                const t1 = e.touches[1];
                initialPinchDistance = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
                return;
            }

            if (e.touches.length === 1) {
                const t = e.touches[0];
                touchActive = true;
                gestureMode = null;
                startX = t.clientX;
                startY = t.clientY;
                edgeStart = false;
                if (edgeGuardPx > 0 && typeof window !== 'undefined') {
                    const vw = window.innerWidth || 0;
                    const vh = window.innerHeight || 0;
                    edgeStart =
                        startX < edgeGuardPx || startY < edgeGuardPx || (vw > 0 && startX > vw - edgeGuardPx) || (vh > 0 && startY > vh - edgeGuardPx);
                }
                startBrightness = getBrightness();
                startVolume = getVolume();

                clearLongPressTimer();
                longPressTimer = setTimeout(() => {
                    if (touchActive && !gestureMode) {
                        beginLongPress();
                    }
                }, LONG_PRESS_DELAY_MS);
            }
        };

        const onTouchMove = (e) => {
            if (!e.touches || e.touches.length === 0) return;
            const rect = stageEl.getBoundingClientRect?.() || { width: 852, height: 393 };

            if (e.touches.length === 2 || gestureMode === 'pinch') {
                clearLongPressTimer();
                if (e.touches.length === 2 && initialPinchDistance > 10) {
                    const t0 = e.touches[0];
                    const t1 = e.touches[1];
                    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
                    pinch(initialPinchDistance, dist);
                }
                return;
            }

            if (!touchActive || gestureMode === 'long-press') {
                if (e.touches.length === 1) {
                    const t = e.touches[0];
                    if (Math.hypot(t.clientX - startX, t.clientY - startY) > swipeThresholdPx * 1.5) {
                        clearLongPressTimer();
                    }
                }
                return;
            }

            const t = e.touches[0];
            const dx = t.clientX - startX;
            const dy = t.clientY - startY;

            if (!gestureMode && (Math.abs(dx) > swipeThresholdPx || Math.abs(dy) > swipeThresholdPx)) {
                clearLongPressTimer();
                if (Math.abs(dy) > Math.abs(dx) * 1.15) {
                    const target = startX - (rect.left || 0) < (rect.width || 852) * 0.5 ? 'brightness' : 'volume';
                    if (edgeStart || !canAdjust(target)) {
                        gestureMode = 'ignore-vertical';
                    } else {
                        gestureMode = `swipe-${target}`;
                        onLevelStart({ target });
                    }
                } else {
                    gestureMode = 'ignore-horizontal';
                }
            }

            if (gestureMode === 'swipe-brightness' || gestureMode === 'swipe-volume') {
                if (e.cancelable) e.preventDefault();
                swipeVertical(
                    startX - (rect.left || 0),
                    startY,
                    t.clientY,
                    rect.width || 852,
                    rect.height || 393,
                    gestureMode === 'swipe-brightness' ? startBrightness : startVolume
                );
            }
        };

        const onTouchEnd = (e) => {
            clearLongPressTimer();
            const rect = stageEl.getBoundingClientRect?.() || { width: 852, height: 393 };

            if (gestureMode === 'long-press') {
                endLongPress();
                touchActive = false;
                return;
            }

            if (gestureMode === 'swipe-brightness' || gestureMode === 'swipe-volume' || gestureMode === 'pinch') {
                if (gestureMode !== 'pinch') onLevelEnd({ target: gestureMode === 'swipe-brightness' ? 'brightness' : 'volume' });
                gestureMode = null;
                touchActive = false;
                onGestureHudHide();
                return;
            }

            if (touchActive && !gestureMode) {
                const changed = e.changedTouches && e.changedTouches[0];
                const tapX = changed ? changed.clientX : startX;
                const tapY = changed ? changed.clientY : startY;
                registerTap(tapX, tapY, rect.width || 852, Date.now());
            }

            touchActive = false;
            gestureMode = null;
        };

        stageEl.addEventListener('touchstart', onTouchStart, { passive: true });
        stageEl.addEventListener('touchmove', onTouchMove, { passive: false });
        stageEl.addEventListener('touchend', onTouchEnd);
        stageEl.addEventListener('touchcancel', onTouchEnd);

        return () => {
            clearLongPressTimer();
            stageEl.removeEventListener('touchstart', onTouchStart);
            stageEl.removeEventListener('touchmove', onTouchMove);
            stageEl.removeEventListener('touchend', onTouchEnd);
            stageEl.removeEventListener('touchcancel', onTouchEnd);
        };
    }

    return {
        attach,
        registerTap,
        swipeVertical,
        beginLongPress,
        endLongPress,
        pinch,
    };
}
