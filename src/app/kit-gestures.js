// Kaona Kit 1.2.0, the « vague 2 » gestures of Kaolu Player's Music side (fiche de passation 27, kit/CARTE-DES-GESTES.md,
// « Le plan Vague 2 », Kaolu Player). The kit (vendor/kaona-kit/1.2.0) does the motion; this file says where.
//
// Rules (Lucas, 27 Nov., and hand-over note 21):
// - The final state is always set at once (the kit's rule): a gesture skipped (reduced motion, html.kaona-calm,
//   html.kaona-lite, data-perf="low", a hidden tab, a video playing in full screen) only loses its motion.
// - Nothing over a video that plays: every gesture first asks isVideoFullscreen() (kaona-kit.js).
// - Sounds: only `add` and `like` (a computer) or `drop` (elsewhere), on a like and on an add to the queue or to a playlist, through the kit's `sound: true`, which
//   goes through playUiSound (kaona-kit.js guardKitSounds: ≤ 0.5, silent while music or video plays, `kaona:sons`).
//   No sound on play / pause, on the volume, on a switch, on a deletion.
// - The heart is the app's accent (--kaona-like: var(--kaona-accent), kaona-kit.css).
// - The player (packages/music-player) is a dependency, never changed here: its bar and full screen are dressed from
//   outside, and what it draws again (paint) is followed, not fought.
// - Nothing at rest: no rAF, no interval; observers and listeners only wake up on a change or a gesture.
// - The origin of a gesture is passed by the caller, or is the element the user last pressed outside a menu (lastOrigin):
//   code that runs without a gesture (Kaona Connect, a jam, the mini-player's commands) gets the state only.

import { isVideoFullscreen, ownSound } from './kaona-kit.js';
import { isAndroidTv } from './tv.js';
import { t } from './i18n.js';

function kit() {
    return typeof globalThis !== 'undefined' && globalThis.KaonaMotion && globalThis.KaonaMotion.version ? globalThis.KaonaMotion : null;
}

/** The kit, unless a video plays in full screen (then: the final state only, no motion over the picture). */
function motion() {
    const m = kit();
    if (!m || isVideoFullscreen()) return null;
    return m;
}

/** On screen: connected, laid out, and at least partly inside the window (a drawer closed, a hidden bar: not). */
export function onScreen(el) {
    if (!el || !el.isConnected || typeof el.getClientRects !== 'function' || !el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    const w = (typeof window !== 'undefined' && window.innerWidth) || 0;
    const hgt = (typeof window !== 'undefined' && window.innerHeight) || 0;
    return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && (!w || r.left < w) && (!hgt || r.top < hgt);
}

// ── The origin of a gesture: the element last pressed outside a menu, a sheet or a dialog ──────────────────────────
const MENU_SELECTOR = '.k-menu, .menu, .desk-menu, dialog, .asheet, .sheet, [role="menu"], .kselect__menu';
const ITEM_SELECTOR = '.row, .card, .tile, .shelf, .album, .hero, .search-best__card, [data-track], [data-album], li';
let origin = null;
let originAt = 0;
const ORIGIN_MS = 15000;

function rememberOrigin(e) {
    const el = e.target instanceof Element ? e.target : null;
    if (!el || el.closest(MENU_SELECTOR)) return;
    origin = el;
    originAt = Date.now();
}

/** What a menu's action came from: the row, card or cover the user pressed last, while it is still on screen. */
export function lastOrigin() {
    if (!origin || Date.now() - originAt > ORIGIN_MS || !origin.isConnected) return null;
    return origin;
}

/** The picture of an item (its cover), else the item, else the element itself: what flies. */
export function coverOf(el) {
    if (!el) return null;
    const item = el.closest(ITEM_SELECTOR) || el;
    const pic = item.querySelector('img, .art, .row__art, .shelf__art, .card__art, .mu-np__art');
    return onScreen(pic) ? pic : onScreen(item) ? item : onScreen(el) ? el : null;
}

// ── Aimer (s5·a3, s8·d1, s9·a3) ──────────────────────────────────────────────────────────────────────────────────
/** « Titres likés » in the sidebar (app.js navItem '/liked'), when it is on screen (the phone's drawer: not). */
export function likedTarget() {
    if (typeof document === 'undefined') return null;
    const el = document.querySelector('.nav__item[data-path="/liked"]');
    return onScreen(el) ? (el.querySelector('.nav__icon') || el) : null;
}

/**
 * The heart of a row, of the bar, of a page: the kit's like (the heart that settles and bounces, its ring and sparks, a
 * small heart flying to « Titres likés », `drop`). The button keeps its own classes (is-on): the kit adds .klike,
 * .is-liked and aria-pressed.
 */
export function likeGesture(btn, liked, { fly = true } = {}) {
    if (!btn) return false;
    const m = kit();
    if (!m || typeof m.like !== 'function') { btn.setAttribute('aria-pressed', String(!!liked)); return false; }
    if (isVideoFullscreen()) {
        // The final state, without the motion over the picture.
        btn.classList.add('klike');
        btn.classList.toggle('is-liked', !!liked);
        btn.setAttribute('aria-pressed', String(!!liked));
        return false;
    }
    return m.like(btn, !!liked, { target: liked && fly ? likedTarget() : null, sound: ownSound('like') });
}

// ── Ajouter à la file (s2·m1, s10·m1) et à une playlist (s7·b2, s14·m3) ─────────────────────────────────────────────
let queueBadge = null;
let queuePlayer = null;

/** The bar's queue button, when it is on screen. */
function queueButton() {
    if (typeof document === 'undefined') return null;
    const el = document.querySelector('.mu-bar [data-mu="queue"], [data-mu="queue"]');
    return onScreen(el) ? el : null;
}

function userQueueLength(player) {
    try {
        const q = player && typeof player.queue === 'function' ? player.queue() : null;
        return q && Array.isArray(q.user) ? q.user.length : 0;
    } catch { return 0; }
}

/** The small count on the bar's queue button (the songs added « À suivre »), made once, hidden at zero. */
function ensureQueueBadge() {
    if (queueBadge && queueBadge.isConnected) return queueBadge;
    const btn = typeof document !== 'undefined' ? document.querySelector('[data-mu="queue"]') : null;
    if (!btn) return null;
    queueBadge = btn.querySelector('.km-qcount');
    if (!queueBadge) {
        queueBadge = document.createElement('span');
        queueBadge.className = 'km-qcount';
        queueBadge.setAttribute('aria-hidden', 'true');
        queueBadge.hidden = true;
        btn.appendChild(queueBadge);
    }
    return queueBadge;
}

/** The count follows the queue without moving (a song played, the queue emptied); only an add makes it jump. */
export function syncQueueBadge(player = queuePlayer) {
    const b = ensureQueueBadge();
    if (!b) return;
    const n = userQueueLength(player);
    const txt = n ? String(n) : '';
    if (b.textContent !== txt) b.textContent = txt;
    if (b.hidden !== !n) b.hidden = !n;
}

export function setQueuePlayer(player) {
    queuePlayer = player || null;
    syncQueueBadge();
}

/**
 * After songs went « À suivre » (player.addToQueue): the cover flies to the bar's queue button, which bumps, and its
 * count jumps (`drop` at the arrival). `from`: the element the action came from (else the last one pressed).
 */
export function queueGesture(from = null, player = queuePlayer) {
    const n = userQueueLength(player);
    const b = ensureQueueBadge();
    const m = motion();
    const src = coverOf(from || lastOrigin());
    const dst = queueButton();
    const count = () => {
        if (!b) return;
        if (m && typeof m.counter === 'function') m.counter(b, n || 0, { hideZero: true });
        else { b.textContent = n ? String(n) : ''; b.hidden = !n; }
    };
    if (!m || typeof m.flyTo !== 'function' || !src || !dst) { count(); return false; }
    return m.flyTo(src, dst, { sound: ownSound('add'), onArrive: count });
}

/** The playlist's line in the sidebar (app.js navItem), when it is on screen. */
export function playlistTarget(id) {
    if (typeof document === 'undefined' || !id) return null;
    const path = '/playlist/' + encodeURIComponent(id);
    for (const el of document.querySelectorAll('.nav__item[data-path]')) {
        if (el.getAttribute('data-path') === path && onScreen(el)) return el;
    }
    return null;
}

/** Songs added to a playlist (the chooser, a drop on its line): the cover flies to the playlist, which bumps. */
export function playlistGesture(id, from = null) {
    const m = motion();
    const dst = playlistTarget(id);
    const src = coverOf(from || lastOrigin());
    if (!m || typeof m.flyTo !== 'function' || !src || !dst || src === dst) return false;
    return m.flyTo(src, dst, { sound: ownSound('add') });
}

// ── Lecture / pause (s2·m2) : the bar, the full screen; no sound ─────────────────────────────────────────────────
/**
 * The bar's play button: the player writes its icon again at each paint (music-player.js paint, B.toggle.innerHTML).
 * The kit's icon (playPause.icon) takes its place each time, in the same task, before anything is drawn: the same
 * <svg>, so a morph under way goes on. The button, its label and its listeners stay the player's.
 */
function dressPlayButton(btn, playing) {
    const m = kit();
    if (!btn || !m || !m.playPause || typeof m.playPause.icon !== 'function') return null;
    const icon = m.playPause.icon(!!playing);
    icon.setAttribute('aria-hidden', 'true');
    icon.classList.add('km-pp');
    const put = () => {
        if (btn.firstElementChild === icon && btn.childElementCount === 1) return;
        btn.replaceChildren(icon);
    };
    put();
    const obs = typeof MutationObserver === 'function' ? new MutationObserver(put) : null;
    if (obs) obs.observe(btn, { childList: true });
    btn.classList.add('km-has-pp');
    // put(): the kit's icon back at once. The player's own listener paints before ours (it subscribed first), so a
    // gesture that runs in the same notification puts it back before the morph, instead of waiting for the observer.
    return { icon, put, stop: () => { if (obs) obs.disconnect(); } };
}

/** The full screen's play button keeps its two drawings (shown by a class): the kit's icon goes beside them. */
function dressFullscreenPlay(btn, playing) {
    const m = kit();
    if (!btn || !m || !m.playPause || typeof m.playPause.icon !== 'function') return null;
    let icon = btn.querySelector('svg.kpp');
    if (!icon) {
        icon = m.playPause.icon(!!playing);
        icon.setAttribute('aria-hidden', 'true');
        icon.classList.add('km-pp');
        btn.appendChild(icon);
    }
    btn.classList.add('km-has-pp');
    return icon;
}

/** Plays the morph (and the wave) when the state really changed; never a sound; nothing over a playing video. */
function playPauseGesture(btn, playing) {
    const m = kit();
    if (!btn || !m || typeof m.playPause !== 'function') return false;
    if (isVideoFullscreen()) {
        // The final drawing without motion: the kit sets it at once, then would animate; set it ourselves.
        const svg = btn.querySelector('svg.kpp');
        if (svg && m.playPause.icon) {
            const fresh = m.playPause.icon(!!playing);
            fresh.setAttribute('aria-hidden', 'true');
            fresh.classList.add('km-pp');
            svg.replaceWith(fresh);
        }
        return false;
    }
    return m.playPause(btn, !!playing, { sound: false });
}

// ── Le volume (s3·a1, s5·a5, s15·g10) et le HUD (s6·b2) ──────────────────────────────────────────────────────────
/** « 56 % », as each language writes it (Intl, the app's language). */
function percentText(pct) {
    try { return new Intl.NumberFormat(document.documentElement.lang || undefined, { style: 'percent' }).format(pct / 100); } catch { return pct + ' %'; }
}

/**
 * The kit's volume control in place of the bar's range (a façade): the range and the mute button stay in the page,
 * hidden, and stay the only writers (the player, then audio-bus.js); the kit's control sets the range and sends its
 * `input` / `change`, and presses the mute button. The player's state paints it back (sync).
 */
function dressVolume(bar, player) {
    const m = kit();
    const box = bar && bar.querySelector('.mu-vol');
    if (!m || !m.volume || typeof m.volume.create !== 'function' || !box || box.querySelector('.kvol')) return null;
    const range = box.querySelector('input[type="range"]');
    const muteBtn = box.querySelector('[data-mu="mute"]');
    if (!range) return null;
    const min = Number(range.min || 0);
    const max = Number(range.max || 1) || 1;
    const toUnit = (x) => (Number(x) - min) / (max - min);
    const fromUnit = (u) => min + u * (max - min);
    const st = player && typeof player.state === 'function' ? player.state() : {};
    let muted = !!st.muted;
    const send = (type, u) => {
        range.value = String(fromUnit(u));
        range.dispatchEvent(new Event(type, { bubbles: true }));
    };
    const v = m.volume.create({
        value: Number.isFinite(+st.volume) ? +st.volume : toUnit(range.value),
        muted,
        label: t('kit.volume'),
        muteLabel: (muteBtn && muteBtn.getAttribute('aria-label')) || t('kit.mute'),
        unmuteLabel: t('kit.unmute'),
        valueText: (pct, off) => (off ? t('kit.muted') : percentText(pct)),
        onInput: (u) => send('input', u),
        onChange: (u) => send('change', u),
        onMute: (off) => { if (muteBtn && !!off !== muted) { muted = !!off; muteBtn.click(); } },
    });
    v.el.classList.add('km-vol');
    box.classList.add('km-vol-on');
    box.appendChild(v.el);
    return {
        sync(s) {
            if (!s) return;
            muted = !!s.muted;
            if (Number.isFinite(+s.volume) && Math.abs(v.value() - +s.volume) > 0.004) v.set(+s.volume);
            if (v.muted() !== muted && !(muted === false && +s.volume === 0)) v.mute(muted);
        },
        stop() { v.destroy(); box.classList.remove('km-vol-on'); },
    };
}

/** The glass square of the volume (keys, media keys, the wheel): visual only, never a sound, nothing over a video. */
export function volumeHud(value, muted = false) {
    const m = motion();
    if (!m || !m.hud || typeof m.hud.show !== 'function') return false;
    const x = muted ? 0 : Math.max(0, Math.min(1, Number(value) || 0));
    const pct = Math.round(x * 100);
    m.hud.show({ value: x, label: muted ? t('kit.muted') : t('kit.volumeAt', { pct: percentText(pct) }) });
    return true;
}

/**
 * The bar dressed with the 1.2.0 gestures: play / pause (the morph), the volume (the kit's control), the like
 * (the heart, toward « Titres likés »), the queue count, next / previous (slide + swap: kaona-kit.js keeps the
 * title's swap, the cover slides from the side it goes). Returns a stop().
 */
export function attachBarGestures(bar, player) {
    if (!bar || !player || typeof player.on !== 'function') return () => {};
    setQueuePlayer(player);
    const st0 = player.state ? player.state() : {};
    let playing = !!st0.playing;
    let lastDir = 1;
    let lastTrack = st0.track || '';
    const toggle = bar.querySelector('[data-mu="toggle"]');
    const pp = dressPlayButton(toggle, playing);
    const vol = dressVolume(bar, player);
    const pressed = (b) => b.getAttribute('aria-pressed') === 'true';
    const onClick = (e) => {
        const el = e.target instanceof Element ? e.target : null;
        if (!el) return;
        const heart = el.closest('[data-mu="like-current"], [data-mu="like"]');
        if (heart) {
            // The player marks it in the same click: looked at once that is done.
            const was = pressed(heart);
            setTimeout(() => { if (pressed(heart) !== was) likeGesture(heart, !was); }, 0);
        } else if (el.closest('[data-mu="prev"]')) lastDir = -1;
        else if (el.closest('[data-mu="next"]')) lastDir = 1;
    };
    bar.addEventListener('click', onClick, true);
    // The full screen is drawn by the player when it first opens: dressed once it is in the page.
    let stopFs = null;
    let waitFs = null;
    const findFs = () => {
        const fs = document.querySelector('.mp-npfs:not(.k-npfs-remote)');
        if (!fs || stopFs) return !!stopFs;
        stopFs = attachFullscreenGestures(fs, player);
        return true;
    };
    if (!findFs() && typeof MutationObserver === 'function' && document.body) {
        waitFs = new MutationObserver(() => { if (findFs() && waitFs) { waitFs.disconnect(); waitFs = null; } });
        waitFs.observe(document.body, { childList: true });
    }
    const off = player.on(() => {
        const s = player.state ? player.state() : {};
        if (pp && !!s.playing !== playing) {
            playing = !!s.playing;
            pp.put();
            playPauseGesture(toggle, playing);
        }
        if (vol) vol.sync(s);
        const track = s.track || '';
        if (track && track !== lastTrack) {
            lastTrack = track;
            const m = motion();
            const art = bar.querySelector('.mu-np__art');
            if (m && typeof m.slide === 'function' && art) m.slide(art, null, { dir: lastDir });
            lastDir = 1;
        }
        syncQueueBadge(player);
    });
    return () => {
        bar.removeEventListener('click', onClick, true);
        if (typeof off === 'function') off();
        if (pp) pp.stop();
        if (vol) vol.stop();
        if (waitFs) waitFs.disconnect();
        if (stopFs) stopFs();
    };
}

/** The full screen (.mp-npfs, when it is drawn): its play button morphs too. Returns a stop(). */
export function attachFullscreenGestures(root, player) {
    if (!root || !player || typeof player.on !== 'function') return () => {};
    const btn = root.querySelector('[data-np="play"]');
    if (!btn) return () => {};
    let playing = !!(player.state && player.state().playing);
    dressFullscreenPlay(btn, playing);
    const off = player.on(() => {
        const s = player.state ? player.state() : {};
        if (!!s.playing === playing) return;
        playing = !!s.playing;
        if (!btn.isConnected || !onScreen(btn)) {
            const svg = btn.querySelector('svg.kpp');
            const m = kit();
            if (svg && m && m.playPause.icon) { const f = m.playPause.icon(playing); f.setAttribute('aria-hidden', 'true'); f.classList.add('km-pp'); svg.replaceWith(f); }
            return;
        }
        playPauseGesture(btn, playing);
    });
    return () => { if (typeof off === 'function') off(); };
}

// ── La recherche (s3·a2, s8·f2, s15·s1) ──────────────────────────────────────────────────────────────────────────
/** The words of a search, without its filters (artist:…, is:liked…): what the highlighter looks for. */
export function searchWords(text) {
    return String(text || '').replace(/(^|\s)-?[a-z]+:("[^"]*"|\S+)/gi, ' ').replace(/\s+/g, ' ').trim();
}

/** The results arrive one after the other (the new ones only while typing) and the words found are highlighted. */
export function searchGesture(results, text) {
    const m = kit();
    if (!results || !m) return 0;
    const words = searchWords(text);
    let n = 0;
    if (typeof m.highlight === 'function') {
        if (words) n = m.highlight(results, words, { min: 1 });
        else if (m.highlight.clear) m.highlight.clear(results);
    }
    if (!isVideoFullscreen() && typeof m.cascade === 'function') {
        const items = results.querySelectorAll('.shelf, .row, .card, .search-best__card, .tile');
        if (items.length) m.cascade(items, { container: results, key: (el) => el.getAttribute('data-id') || el.textContent.slice(0, 80) });
    }
    return n;
}

// ── Réglages : interrupteurs (s2·d2), pastilles (s3·a3), accent (s6·b6) ──────────────────────────────────────────
// A line of the one-page Réglages too (settings-sheet.js): its box is in its last cell.
const SWITCH_SELECTOR = 'label.check > input[type="checkbox"], label.kset__row--check > .kset__ctl > input[type="checkbox"]';
const TABS_SELECTOR = '.chips[role="tablist"], .p-rubrics, .seg';
const ACTIVE_TAB = ':scope > .is-on, :scope > [aria-selected="true"], :scope > [aria-pressed="true"], :scope > .is-active';

/** The page's switches (label.check) become the kit's « goutte »; the case stays the source (its change, its label). */
export function enhanceSwitches(root) {
    const m = kit();
    if (!root || !m || !m.toggle || typeof m.toggle.enhance !== 'function' || isAndroidTv()) return 0;
    let n = 0;
    for (const input of root.querySelectorAll(SWITCH_SELECTOR)) {
        if (input._ktoggle || input.disabled && input.closest('[data-native]') || input.matches('[data-native]')) continue;
        const line = input.closest('.kset__row--check');
        const span = line ? line.querySelector('b') : input.parentElement && input.parentElement.querySelector(':scope > span');
        const inst = m.toggle.enhance(input, { label: span ? span.textContent.trim() : '' });
        if (inst) { input.parentElement.classList.add('km-switch'); n++; }
    }
    return n;
}

/**
 * The pastille set again, without sliding, when its row or its tabs change size (4 Dec., Lucas: on Hors-ligne the
 * pastille stood cropped over « Téléchargés »: measured once as the page was drawn, before its font and its layout
 * had settled, it kept that first size). Each row watched once.
 */
const pillWatched = new WeakSet();
function watchPill(host) {
    if (pillWatched.has(host) || typeof ResizeObserver !== 'function') return;
    pillWatched.add(host);
    // In the observer's own call, after layout: the pastille is absolutely placed, its row keeps its size.
    const again = () => {
        const m = kit();
        if (!m || !host.isConnected) return;
        const active = host.querySelector(ACTIVE_TAB);
        // Not while it slides (a click): its own end is right.
        const pastille = host.querySelector(':scope > .kpill');
        if (active && !(pastille && pastille.getAnimations && pastille.getAnimations().length)) m.pill(host, active, { instant: true });
    };
    const ro = new ResizeObserver(again);
    ro.observe(host);
    for (const tab of host.children) if (!tab.classList.contains('kpill')) ro.observe(tab);
}

/** The sliding pastille under the active tab of each tab row of the page (set without sliding, then on a click). */
export function enhanceTabs(root) {
    const m = kit();
    if (!root || !m || typeof m.pill !== 'function') return 0;
    let n = 0;
    for (const host of root.querySelectorAll(TABS_SELECTOR)) {
        const active = host.querySelector(ACTIVE_TAB);
        if (!active) continue;
        m.pill(host, active, { instant: true });
        watchPill(host);
        n++;
    }
    return n;
}

function onTabClick(e) {
    const el = e.target instanceof Element ? e.target : null;
    const host = el && el.closest(TABS_SELECTOR);
    if (!host || !host.classList.contains('kpill-host')) return;
    // After the page's own handler marked the new tab (the same task, or the next one when it draws again).
    queueMicrotask(() => {
        const m = kit();
        if (!m || !host.isConnected) return;
        const active = host.querySelector(ACTIVE_TAB);
        if (active) m.pill(host, active, isVideoFullscreen() ? { instant: true } : undefined);
    });
}

/** The accent chosen in Réglages › Apparence: a wave of the new colour leaves the swatch (applied at once). */
export function accentGesture(swatch, color, apply) {
    const m = motion();
    if (!m || typeof m.themeRipple !== 'function' || !swatch) { if (typeof apply === 'function') apply(); return false; }
    return m.themeRipple(swatch, apply, { mode: 'wave', color: color || undefined });
}

/**
 * The theme chosen (Réglages › Apparence): a disc of the new background opens from the chip (transform / opacity only,
 * decided by Lucas), `apply` runs when it covers the window, then it fades. Without a colour (the same background),
 * with a guard or over a video: `apply` at once. Resolves when `apply` has run.
 */
export function themeGesture(origin, color, apply) {
    const m = motion();
    if (!m || typeof m.themeRipple !== 'function' || !origin || !color) return Promise.resolve(typeof apply === 'function' ? apply() : undefined);
    // Behind the interface, not over it (29 Nov. evening, Lucas: « en arrière-plan plutôt qu'en premier plan », the disc
    // hid the whole player): the kit's disc takes its layer from --kaona-ripple-z; under the page's content (the body's
    // own background is the canvas's, painted first) the new colour spreads over the background while the UI stays
    // visible, and the theme is applied when it covers everything, as before.
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    return new Promise((done) => {
        let ran = false;
        if (root) root.style.setProperty('--kaona-ripple-z', '-1');
        const release = () => { if (root) root.style.removeProperty('--kaona-ripple-z'); };
        const run = () => { if (ran) return; ran = true; Promise.resolve(typeof apply === 'function' ? apply() : undefined).then(done, done); };
        // The disc fades 240 ms after `apply`: its layer goes back to the kit's own once it is gone.
        m.themeRipple(origin, run, { mode: 'cover', color });
        setTimeout(release, 1100);
        // themeRipple calls it at once when it does not move; never wait longer than its disc.
        setTimeout(run, 800);
    });
}

/** After a page is drawn (app.js render): its switches and its tab rows. */
export function enhanceView(root) {
    if (!root) return;
    enhanceSwitches(root);
    enhanceTabs(root);
}

// ── Supprimer une playlist (s15·m2, s6·a8) ───────────────────────────────────────────────────────────────────────
/**
 * A playlist deleted (after its confirmation, library-playlists-ui.js deletePlaylist): its line of the sidebar comes
 * apart in tiles, then the deletion runs (at once without motion); then « Annuler » for 6 s, which makes it again (a new
 * playlist with the same title and songs: the deletion has gone to the account already). `remove` deletes, `restore`
 * makes it again. Without the kit: `remove` at once, no bar.
 */
export async function deletePlaylistGesture({ id, title, remove, restore, fallbackToast = null }) {
    const m = motion();
    const line = playlistTarget(id);
    if (m && typeof m.dissolve === 'function' && line) {
        await new Promise((done) => {
            let called = false;
            const once = () => { if (!called) { called = true; done(); } };
            m.dissolve(line, once, { mode: 'pop' });
            setTimeout(once, 700);
        });
    }
    const ok = await remove();
    const k = kit();
    if (ok && k && typeof k.undoBar === 'function' && typeof restore === 'function') {
        k.undoBar({ text: t('kit.playlistDeleted', { title: title || '' }), actionLabel: t('kit.undo'), timeout: 6000, onUndo: () => { restore(); } });
    } else if (ok && typeof fallbackToast === 'function') fallbackToast();
    return ok;
}

// ── Retirer de la file (s6·a4, s15·m2) ──────────────────────────────────────────────────────────────────────────
/**
 * A song taken out of the queue (« Retirer » of its row): the row comes apart (its cover in tiles, the rest fades),
 * then `remove` runs and the queue page is drawn again (app.js scheduleRender: the list closes up by itself). Without
 * motion (a guard, a video in full screen, a row off screen): `remove` at once. No sound. A second click on a row
 * already coming apart does nothing.
 */
const leaving = new WeakSet();
export function unqueueGesture(row, remove) {
    if (row && leaving.has(row)) return false;
    if (row) { leaving.add(row); setTimeout(() => leaving.delete(row), 1500); }
    const m = motion();
    const run = () => { if (typeof remove === 'function') remove(); };
    if (!m || typeof m.dissolve !== 'function' || !row || !onScreen(row)) { run(); return false; }
    let called = false;
    const once = () => { if (!called) { called = true; run(); } };
    const pic = row.querySelector('img, .art, .row__art');
    m.dissolve(row, once, { mode: 'tiles', tiles: pic ? [pic] : undefined });
    setTimeout(once, 800);
    return true;
}

// ── Messages (s3·c4, s10·e4) : the conversations arrive, the unread count bumps ─────────────────────────────────
/** The panel's conversations arrive one after the other (the ones already seen in this panel do not move again). */
export function messagesGesture(list) {
    const m = motion();
    if (!m || typeof m.cascade !== 'function' || !list) return 0;
    return m.cascade(list.querySelectorAll('.kinbox__conv'), { container: list, key: (el) => el.textContent.slice(0, 80), max: 10 });
}

/** A new unread message: the count on the Messages button bumps (only when it grows; no sound). */
export function unreadGesture(dot, before, after) {
    const m = motion();
    if (!m || typeof m.bump !== 'function' || !dot || !(after > before) || !onScreen(dot)) return false;
    return m.bump(dot, { scale: 1.3 });
}

// ── Start ──────────────────────────────────────────────────────────────────────────────────────────────────────────
let started = false;
/** Once, at start (main.js, after initKaonaKit): the origin of gestures and the tab rows' clicks. */
export function initKitGestures() {
    if (started || typeof document === 'undefined') return;
    started = true;
    document.addEventListener('pointerdown', rememberOrigin, { capture: true, passive: true });
    document.addEventListener('contextmenu', rememberOrigin, { capture: true, passive: true });
    document.addEventListener('click', onTabClick, false);
}
