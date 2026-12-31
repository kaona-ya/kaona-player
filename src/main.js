// Kaona boots in three steps: the platform (Tauri or browser) opens the
// database and exposes what the frontend cannot do alone; the library loads
// local tracks, servers and likes; then the player from uppwind-music-player
// is created with a host adapter and mounted in the bottom bar.
//
// Nothing in src/app/, src/sources/ or src/listens/ calls a native API: all of
// it goes through the platform object (src/hosts/).

import { shareCodeOf } from './app/share-card.js';
import 'uppwind-music-player/music-player.css';
import '../vendor/kaona-kit/1.3.0/kaona-motion.css';
import '../vendor/kaona-kit/1.3.0/kaona-sons-reglages.css';
import '../vendor/kaona-kit/1.3.0/kaona-sons.js';
import '../vendor/kaona-kit/1.3.0/kaona-motion.js';
// Kaona Kit 1.3.0: the sound collections and their texts, then the « Interface sounds » block, after the two others.
import '../vendor/kaona-kit/1.3.0/kaona-sons-collections.js';
import '../vendor/kaona-kit/1.3.0/kaona-sons-textes.js';
import '../vendor/kaona-kit/1.3.0/kaona-sons-reglages.js';
import './theme.css';
import { bootErrorView } from './app/boot-error.js';
import './mobile.css';
import './tv.css';
import './app/kaona-kit.css';
// The pages' round buttons, one look chosen in Réglages › Apparence (themes.js): after the others.
import './app/buttons.css';
import './app/glass-polish.css';
// The Uppwind look, chosen in Réglages › Apparence (themes.js, html[data-look]): after the others.
import './app/look-uppwind.css';
// The window's buttons, the menus and tooltips, the light theme (suite-look.css): after the two looks.
import './app/suite-look.css';
// The shared « Aura » buttons (theme-g.css, aura-g.css, aura-g.js), then the app's own touches.
import './app/theme-g.css';
import './app/aura-g.css';
import './app/aura-g.js';
import './app/aura-app.css';
// The light theme's panels, and its words of state (error, warning, done): after every other sheet.
import './app/light-panels.css';
// Kaolu Player on a computer: the sheet (desk-layout.js, html.k-sheet), its bar shared with Video, over everything.
import '../player/sheet-bar.css';
import './app/sheet.css';
import './app/settings-sheet.css';
// Kaolu Player on a phone: Réglages (player/phone-set.js), the same cards as Video's.
import '../player/phone-set.css';
import { setupAura } from './app/aura-bind.js';
// Scroll bars seen only while a box scrolls (theme.css draws them).
import './app/scroll-reveal.js';
import { createPlayer } from 'uppwind-music-player';
import { repairKeptQueue } from './app/queue-state.js';
import { PLAYER_STORAGE_KEY } from './app/queue-ahead.js';
import { installJournal, forgetJournal } from './app/journal.js';
import { startAccount, shellAccount, createAccountGate, createAccountQuestion, leaveDevice, restartPage, onAccountChanged, setLeaving, flushAccount } from './app/account-switch.js';
import { setupBounce } from './app/android-bounce.js';
import { setNativeHaptic } from './app/mobile.js';
import { isAndroidTv, applyTvViewport, setupRemote } from './app/tv.js';
import { detectPlatform } from './platform.js';
import { createLibrary } from './app/library.js';
import { createHost } from './hosts/host-common.js';
import { createAudioBus, gainFactor, boostFactor, albumGainDb, fadeFactor } from './app/audio-bus.js';
import { createAudioOutput } from './app/audio-output.js';
import { createCrossfade } from './app/crossfade.js';
import { createGapless } from './app/gapless.js';
import { createNativeFx } from './app/native-fx.js';
import { strictTrack, watchStrictPlayback } from './app/spotify-strict.js';
import { createStride } from './app/stride.js';
import { createDesktopFx } from './app/desktop-fx.js';
import { createListenRule } from './listens/listen-rule.js';
import { accountLockView } from './app/account-lock.js';
import { loginLinkFlow, ASK_MS } from './app/login-link.js';
import { setupWindowControls } from './app/window-controls.js';
import { createKaonaClient } from './kaona-client/index.js';
import { createApp } from './app/app.js';
import { attachStreamElement } from './hosts/stream-element.js';
import { withNativeAudio } from './hosts/native-audio.js';
import { createNativeQueue, createStreamAhead } from './app/native-queue.js';
import { soundcloudBlocked, logSoundcloudUsage } from './sources/soundcloud.js';
import { createSettingsSync } from './app/settings-sync.js';
import { createSpotifyMirror } from './app/spotify-mirror.js';
import { createAccountPrefs } from './app/account-prefs.js';
import { createAccountHistory } from './app/account-history.js';
import { createConnect, JELLYFIN_ASK_MS } from './app/connect.js';
import { askConfirm } from './app/dialog.js';
import { createNowPlayingAnnouncer } from './app/scrobble-view.js';
import { deviceName, clearedNote } from './app/views.js';
import { loadLang, preloadLang, getLang, t, LANGS, getLangSetting, setLangSetting, onLangSettingChange } from './app/i18n.js';
import { createMacLocale } from './app/mac-locale.js';
import { createAndroidLocale } from './app/android-locale.js';
import { followPlayerLang, playerStrings } from './app/player-lang.js';
import { initKaonaKit, attachPlayerMotion } from './app/kaona-kit.js';
import { installSelects } from './app/kaona-select.js';
import { services } from './config/services.js';
import { LINK_SCHEMES } from './config/brand.js';

// Warnings, errors and Kaona's own lines kept for « Copier le journal » (journal.js).
installJournal();

// The address of kaona-api, from the build's configuration (VITE_KAONA_API). Left out or empty, the demo client
// runs and needs no server at all.
const KAONA_API = services().api;

// The phases of the start that took long (over SLOW_MS), told in the journal once the app is up as
// « lent : <phase> N ms »: what a slow start was busy with, seen on the phone itself (15 Nov.).
const SLOW_MS = 500;
const slowPhases = [];
const now = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
async function phase(name, run) {
    const t0 = now();
    try { return await run(); } finally { const ms = Math.round(now() - t0); if (ms > SLOW_MS) slowPhases.push([name, ms]); }
}
function phaseSync(name, run) {
    const t0 = now();
    try { return run(); } finally { const ms = Math.round(now() - t0); if (ms > SLOW_MS) slowPhases.push([name, ms]); }
}

async function boot() {
    // Dev only: console errors and remote scripts for the phone (src/dev-bridge.js).
    if (import.meta.env.DEV) (await import('./dev-bridge.js')).startDevBridge();
    // A Google TV (MainActivity.kt says so): a page 1920 px wide, before any
    // screen is drawn, and the remote once the app is up (tv.js).
    setupAura();
    const tv = isAndroidTv();
    if (tv) {
        document.documentElement.classList.add('is-tv');
        applyTvViewport();
    }
    const platform = await detectPlatform();
    // The phone's system on the page (os-android, os-ios): Android takes the
    // iPhone's look where the system differs (theme.css, android-bounce.js).
    if (platform.os) document.documentElement.classList.add('os-' + platform.os);
    if (platform.mobile && platform.os === 'android' && !tv) setupBounce(document.getElementById('app'));
    // Android: the page goes under the system bars, whose heights come from the
    // native side (KaonaInsets.kt) as --k-sa-*, read before env(safe-area-inset-*).
    if (platform.mobile && platform.os === 'android' && platform.audioCommand) {
        try { platform.audioCommand('insets', {}); } catch { /* no bridge */ }
        // Taps tick with the system's haptics (KaonaAudio.kt), not the motor's buzz.
        setNativeHaptic((kind) => { try { platform.audioCommand('haptic', { kind }); } catch { /* no bridge */ } });
    }
    // The iPhone: the system's haptic generators by kind (KaonaAudio.swift
    // KaonaHaptics), not the page's switch trick (Lucas, 7 nov.: « premium »).
    if (platform.mobile && platform.os === 'ios' && platform.audioCommand) {
        setNativeHaptic((kind) => { try { platform.audioCommand('haptic', { kind }); } catch { /* no bridge */ } });
    }
    // The language this device last showed (kaona:locale), before the database opens.
    await preloadLang().catch(() => {});
    const db = await phase('base de données', () => platform.openDb());
    const kaona = createKaonaClient({ db, baseUrl: KAONA_API, fetchImpl: platform.fetchImpl });
    await phase('compte', () => kaona.load());
    // One account at a time (src/app/account-switch.js): what the last one left goes before anything is read or sent.
    const pageStorage = (() => { try { return localStorage; } catch { return null; } })();
    const restart = ({ keepJournal = false } = {}) => {
        try { if (platform.nativeAudio && platform.audioCommand) platform.audioCommand('stop', {}); } catch { /* no bridge */ }
        if (!keepJournal) forgetJournal();
        restartPage({ db, storage: pageStorage });
    };
    onAccountChanged(() => { if (typeof db.freeze === 'function') db.freeze(); location.reload(); }, { storage: pageStorage });
    const waits = !platform.mobile && !tv; // for its owner, once their session ended
    const settled = await phase('compte de l’appareil', () => startAccount({
        db, kaona, waits, storage: pageStorage, removeFiles: platform.removeFiles,
        clearElsewhere: async () => {
            if (platform.mobile && platform.audioCommand) platform.audioCommand('account-clear', {});
            const shell = await shellAccount();
            if (shell) await shell.clear();
        },
    }));
    if (settled.cleared) { restart(); return; }
    // The owner's session ended: they sign in again before anything of theirs is read (account-lock.js).
    if (settled.lock) {
        shellAccount().then((shell) => { if (shell) return shell.lock(); }).catch((e) => console.warn('[compte]', e.message));
        await waitForOwner({ db, kaona, platform, storage: pageStorage, settled, restart });
        return;
    }
    // The same while the app is open: the page starts again, on that screen.
    if (waits && typeof kaona.onSessionEnded === 'function') kaona.onSessionEnded(() => { console.warn('[compte] session terminée'); restart({ keepJournal: true }); });
    // Not cleared: nothing is copied to Kaona Video.
    shellAccount().then((shell) => { if (shell) { if (settled.failed) shell.open(); else shell.settled(); } }).catch((e) => console.warn('[compte]', e.message));
    // The shared settings follow the account (src/app/settings-sync.js); the
    // ones another device changed are applied once everything is up.
    const applied = { fn: () => {} };
    // What lived in localStorage or under this device's song ids follows the
    // account too, copied into shared settings (src/app/account-prefs.js): a
    // value taken from the account goes into the device's copy first.
    let accountPrefs = null;
    const settingsSync = createSettingsSync({
        db, kaona,
        onApplied: async (keys) => {
            if (accountPrefs) await accountPrefs.apply(keys).catch((e) => console.warn('[compte]', e.message || e));
            applied.fn(keys);
            // His favourite albums liked on another device (album-likes.js).
            if (keys.includes('albums:liked')) import('./app/album-likes.js').then((m) => m.loadAlbumLikes(db, { reload: true })).catch(() => {});
            // « Chaînes YouTube » ticked or unticked on another device (yt-channels.js).
            if (keys.some((k) => k.startsWith('ytch2:'))) import('./app/yt-channels.js').then((m) => { const yc = m.ytChannels(); if (yc) return yc.reload(); }).catch(() => {});
            if (keys.includes('artists:followed')) import('./app/artist-follow.js').then((m) => m.loadFollowed(db, { reload: true })).catch(() => {});
        },
    });
    accountPrefs = createAccountPrefs({ db, storage: (() => { try { return localStorage; } catch { return null; } })(), adopt: settingsSync.adopt });
    // The interface's language (Réglages › Langue, i18n.js), before any screen.
    await loadLang(db);
    // Kaona Kit 1.1.0: sounds (capped at 0.5, muted during playback, no TV hover) & motion guardrails,
    // then the lists dressed as the kit's glass menu (kaona-select.js; not on Google TV).
    initKaonaKit({ mobile: !!platform.mobile });
    installSelects();
    // The same language in Android's settings (Android 13+).
    createAndroidLocale({ platform, db }).start();
    // The Mac: the same language in System Settings › Langue et région (mac-locale.js).
    if (platform.appLanguage) {
        const macLocale = createMacLocale({
            ...platform.appLanguage, storage: localStorage, langs: LANGS, getSetting: getLangSetting,
            saveSetting: async (v) => { await db.settings.set('ui:lang', v); setLangSetting(v); },
        });
        await macLocale.start();
        onLangSettingChange((v) => { macLocale.push(v); });
    }
    const library = createLibrary({ db, platform, kaona });
    await phase('bibliothèque', () => library.load());
    // What the device had before these followed the account is copied once,
    // before the first sync and before any screen reads it (the equalizer's
    // presets, the « En cours » background…); songs are named by their source.
    accountPrefs.attachLibrary(library);
    await phase('réglages du compte', () => accountPrefs.adopt().catch((e) => console.warn('[compte]', e.message || e)));
    const libraryAt = Math.round(performance.now());

    const listenRule = createListenRule({ onListen: (listen) => library.logPlay(listen) });
    const app = phaseSync('écrans', () => createApp({
        root: document.getElementById('kaona'),
        sidebar: document.getElementById('sidebar'),
        topbar: document.getElementById('topbar'),
        tabbar: document.getElementById('tabbar'),
        scrim: document.getElementById('scrim'),
        main: document.getElementById('app'),
        bar: document.getElementById('player-bar'),
        library,
        platform,
        kaona,
        db,
        listenRule,
    }));
    if (settled.failed) app.toast(t('accountSwitch.failed'), 9000);
    if (typeof db.whenSaveFails === 'function') db.whenSaveFails(() => app.toast(t('main.storageFull'), 9000));
    // The volume goes through Kaona's bus: loudness normalization and fades.
    // Bit-perfect (Windows' engine): the level is the card's, the bus keeps 100 %.
    // The iPhone's engine fades a song's start and end itself (`fade`, KaonaAudio.swift): the page
    // sleeps in the background, where its own fade came and went, and while awake it undid the engine's
    // crossfade, each song rising from silence and sinking into it (Lucas, 13 nov.: « j'ai mis un
    // crossfade de 6 secondes, ça n'a pas appliqué de crossfade »). The bus hands the seconds over and
    // keeps its own fade at 0 there (audio-bus.js, engineFade).
    const engineFade = platform.nativeAudio && platform.os === 'ios' ? (seconds) => platform.audioCommand('fade', { seconds }) : null;
    // Mode Album (Lucas, 17 nov., Réglages › Lecture): an album played as an album keeps its own
    // differences, its quiet song quieter than its loud one; one gain for the record (albumGainDb), from
    // the songs of that album in what plays. Elsewhere, each song its own.
    let playerRef = null;
    const songGain = (id) => {
        const own = library.trackGain(id);
        if (!bus.state().albumMode || !playerRef || typeof playerRef.queue !== 'function') return own;
        let q = null;
        try { q = playerRef.queue(); } catch { return own; }
        const key = q && q.ctx && typeof q.ctx.key === 'string' ? q.ctx.key : '';
        if (!key.startsWith('album:')) return own;
        const t = library.getTrackSync(id);
        const album = t && (t.albumKey || t.album);
        if (!album) return own;
        const same = (q.queue || []).map((x) => library.getTrackSync(x)).filter((x) => x && (x.albumKey || x.album) === album);
        const g = same.length > 1 ? albumGainDb(same.map((x) => library.trackGain(x.id))) : null;
        return Number.isFinite(g) ? g : own;
    };
    // Strict Spotify: no loudness normalization on the clock of a Spotify song (Spotify sets its own level).
    const bus = createAudioBus({ trackGain: songGain, fixedVolume: !!platform.bitPerfect, engineFade, exempt: (id) => strictTrack(library.getTrackSync(id)) });
    bus.configure({ normalize: await db.settings.get('audio:normalize', true), albumMode: (await db.settings.get('audio:album-gain', true)) !== false, fade: Number(await db.settings.get('audio:fade', 0)) || 0 });
    // The iPhone has no volume slider (its buttons set the system's): a level
    // left low (a sleep timer's fade cut short, another device's « volume »)
    // would play in silence with no way back, as on 28 Oct. 2026. Full at
    // every start.
    if (platform.os === 'ios') bus.hooks.setVolume(1);
    const host = createHost({ library, listenRule, app, bus });
    // Android: the player's <audio> is the phone's own player (native-audio.js).
    // Windows' bit-perfect engine too; it plays files, the page plays HLS.
    const makePlayer = (fn) => (platform.nativeAudio ? withNativeAudio(platform.audioCommand, fn, { hls: !platform.bitPerfect }) : fn());
    // The player speaks the interface's language (player-lang.js follows a change).
    const locale = getLang();
    // The queue as it was left: the songs taken out of it stay out (queue-state.js).
    try { repairKeptQueue(localStorage, PLAYER_STORAGE_KEY); } catch { /* no storage (private mode) */ }
    const player = phaseSync('lecteur', () => makePlayer(() => createPlayer({
        root: document.getElementById('player-bar'),
        host,
        options: {
            storageKey: PLAYER_STORAGE_KEY,
            locale,
            strings: playerStrings(locale),
            // The iPhone's native engine shows the lock screen's player itself.
            mediaSession: !(platform.os === 'ios' && platform.nativeAudio),
            // The iPhone's lock screen: previous/next rather than ±10 s.
            mediaSeekButtons: platform.os !== 'ios',
            fullscreen: true,
            canvasVideo: true,
            liveRadio: false,
            // The bar's "+" sends the current track to a local playlist
            // (host.onAddToPlaylist); synced rooms come with kaona-api.
            addButton: true,
            muteQueryParam: false,
        },
    })));
    playerRef = player;
    watchStrictPlayback(player);
    followPlayerLang(document.getElementById('player-bar'));
    // A title in its own direction: too long, it is cut at its end in Arabic too.
    for (const el of document.querySelectorAll('#player-bar :is(.mu-np__t, .mu-np__a)')) el.dir = 'auto';
    attachPlayerMotion(document.getElementById('player-bar'), player);
    // Bit-perfect: the bar shows 100 %, its volume greyed (app.js onBarPaint).
    if (platform.bitPerfect) player.setVolume(1);
    // Streams asked for at play time (SoundCloud) and HLS where the webview has
    // none of its own: the host adapts the player's audio element.
    // The phone's engine is given a SoundCloud song's address ahead (native-queue.js,
    // crossfade into it): the player, getting there, takes that same address.
    // Lucas, 18 Nov.: the journal says what this device spent of SoundCloud, and whether the iPhone's
    // web view could run Spotify's official Web Playback SDK (it needs Widevine): evidence, nothing changes.
    if (platform.os === 'ios' || platform.os === 'android') {
        setTimeout(() => {
            logSoundcloudUsage();
            const say = (m) => { try { window.kaona && window.kaona.log && window.kaona.log(m); } catch { /* no journal */ } };
            if (typeof navigator === 'undefined' || !navigator.requestMediaKeySystemAccess) { say('spotify : pas d’EME dans cette vue web (pas de lecteur Web Playback possible)'); return; }
            navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'], audioCapabilities: [{ contentType: 'audio/mp4;codecs="mp4a.40.2"' }] }])
                .then(() => say('spotify : Widevine présent dans cette vue web'), (e) => say(`spotify : pas de Widevine dans cette vue web (${(e && e.name) || e})`));
        }, 4000);
    }
    const streamsAhead = platform.nativeAudio && (platform.os === 'ios' || platform.os === 'android')
        ? createStreamAhead({ resolve: (ph) => library.resolveStream(ph), blocked: soundcloudBlocked, inUse: (url) => { const n = player._audio._lastNative; return !!n && n.src === url; } }) : null;
    const streamApi = attachStreamElement(player._audio, {
        resolve: (placeholder) => (String(placeholder).startsWith('kaona-stream:radio:') && app.liveRadios ? app.liveRadios.resolveStream(placeholder)
            : streamsAhead ? streamsAhead.take(placeholder, (ph) => library.resolveStream(ph)) : library.resolveStream(placeholder)),
        onResolved: (stream) => { if (stream.preview) app.toast(t('main.preview'), 4000); },
        // A radio says it in its own words (fallback.js).
        onError: (e, placeholder) => { if (!String(placeholder).startsWith('kaona-stream:radio:')) app.toast(t('main.playFailed', { msg: e.message || e }), 5000); },
        // The phone plays HLS itself (ExoPlayer): no hls.js, no probe. Windows'
        // engine does not (nativeHls false): hls.js in the page's element.
        ...(player._audio.__native ? { nativeHls: () => player._audio.nativeHls !== false, probeNative: async () => true } : {}),
        // The Mac's WebKit plays HLS too, but Web Audio does not hear it: hls.js,
        // as on Windows, so the equalizer and the level meter work.
        ...(platform.os === 'macos' && !platform.mobile ? { nativeHls: () => false } : {}),
    });
    // Where the sound goes, and the equalizer (desktop app).
    const audioOut = createAudioOutput({ platform, library, toast: (t, ms) => app.toast(t, ms), isLive: (url) => !!(app.liveRadios && app.liveRadios.isStream(url)) });
    audioOut.attach(player._audio, streamApi);
    app.attachAudioOutput(audioOut);
    // Songs that overlap as one ends (crossfade.js).
    // A native engine (the phones', Windows' bit-perfect one) is told the length;
    // gapless.js and desktop-fx.js below leave such an element alone.
    const crossfade = createCrossfade({ bus, audioOut, stream: streamApi, getTrack: (id) => library.getTrackSync(id), native: platform.nativeAudio ? platform.audioCommand : null });
    crossfade.attach(player);
    crossfade.configure(Number(await db.settings.get('audio:crossfade', 0)) || 0, { smart: (await db.settings.get('audio:crossfade-smart', true)) !== false });
    app.attachCrossfade(crossfade);
    // Without a crossfade, the desktop app goes from one song to the next
    // without a gap (gapless.js), as the phones' engines do; Windows'
    // bit-perfect engine is told the next song ahead (`native`).
    if (platform.kind === 'tauri' && !platform.mobile) {
        createGapless({
            getTrack: (id) => host.getTrackSync(id),
            route: (url, t) => audioOut.routeUrl(url, t),
            audioOut,
            sinkId: () => (platform.systemOutputs ? '' : audioOut.output.id),
            volumeOf: (id, time, duration) => {
                const b = bus.state();
                return b.volume * gainFactor(songGain(id), { enabled: b.normalize }) * fadeFactor(time, duration, b.fade);
            },
            onVolume: (f) => bus.hooks.onVolumeChange(() => f()),
            crossfadeSeconds: () => crossfade.effectiveSeconds(),
            // WebKit (macOS) hears a just-started element in Web Audio 390 to
            // 680 ms late: there, the next song is lined up on the end of the
            // one before, through the graph (550 ms of silence before).
            align: () => platform.os === 'macos' && audioOut.inGraph,
            needsGraph: () => platform.os === 'macos',
            native: player._audio.__native ? platform.audioCommand : null,
            log: (m) => app.log(m),
        }).attach(player);
    }
    // Speed, reverb and « Stretched »: the iPhone's engine does them
    // (native-fx.js), elsewhere the page (desktop-fx.js; reverb and Stretched
    // in the desktop app, where the Web Audio graph is).
    const fx = player._audio.__native
        ? createNativeFx({ platform, getPlayer: () => player, toast: (t, ms) => app.toast(t, ms) })
        : createDesktopFx({ platform, getPlayer: () => player, audioOut, toast: (t, ms) => app.toast(t, ms) });
    fx.attach();
    // « Suivre ma foulée » (stride.js): the runner's cadence drives that speed,
    // where the engine has a pedometer (the iPhone); nothing elsewhere.
    const stride = player._audio.__native ? createStride({ platform, fx, toast: (m, ms) => app.toast(m, ms), tr: t }) : null;
    if (stride) stride.attach();
    app.attachFx(fx, stride);
    listenRule.attach(player);
    bus.attach(player);
    app.attachPlayer(player);
    // The phone's native engine (iPhone, Android) gets the next songs ahead,
    // plays them without a gap, and is followed when it goes on by itself
    // (native-queue.js).
    if (platform.nativeAudio && (platform.os === 'ios' || platform.os === 'android')) {
        const nativeQueue = createNativeQueue({ library, getPlayer: () => player, send: platform.audioCommand, streams: streamsAhead, gainOf: (id) => gainFactor(songGain(id), { enabled: bus.state().normalize }),
            // A quiet song raised past 100 % by the engine, a limiter after it (KaonaAudio.swift EqTap).
            boostOf: platform.os === 'ios' ? (id) => boostFactor(songGain(id), { enabled: bus.state().normalize }) : () => 1 });
        nativeQueue.attach(player);
        // « Normaliser le volume » changed (Réglages, or the account's value): the songs ahead with their new factors.
        bus.onConfigure(() => nativeQueue.push());
    }
    app.attachBus(bus);
    applied.fn = async (keys) => {
        if (keys.some((k) => k.startsWith('audio:'))) {
            // The engine's fade and the songs ahead follow (engineFade, onConfigure above).
            bus.configure({ normalize: await db.settings.get('audio:normalize', true), albumMode: (await db.settings.get('audio:album-gain', true)) !== false, fade: Number(await db.settings.get('audio:fade', 0)) || 0 });
            crossfade.configure(Number(await db.settings.get('audio:crossfade', 0)) || 0, { smart: (await db.settings.get('audio:crossfade-smart', true)) !== false });
        }
        if (keys.includes('fallback:sources') || keys.includes('fallback:format') || keys.includes('youtube:enabled') || keys.includes('youtube:key')) await library.reloadFallbackSettings();
        // The sources' playlists ordered on another device (the sidebar).
        if (keys.includes('library:serverOrder')) await library.reloadServerOrders().catch(() => {});
        // The playlists placed in « Radios » on another device (radio-shelf.js).
        if (keys.includes('radios:playlists') && app.radioShelf) await app.radioShelf.load().catch(() => {});
        // The names of the folders, given on another device (folder-names.js), and their order.
        if (keys.includes('library:folderNames') || keys.includes('library:folderOrder')) await app.refreshFolderPrefs().catch(() => {});
        // Home's « récents » of another device: without Spotify's songs where Spotify is strict (recent-contexts.js).
        if (keys.includes('home:recent') && app.recent) await app.recent.leaveSpotify().catch(() => {});
        // An album corrected on another device (album-edits.js).
        if (keys.includes('albums:edits')) await library.reloadAlbumEdits().catch(() => {});
        // « Plus comme ça » / « moins comme ça » voted on another device (feedback.js).
        if (keys.includes('radio:feedback') && app.feedback) await app.feedback.load().catch(() => {});
        // Discord's Rich Presence from the account (another device, or before a reinstall): on at once.
        if (keys.some((k) => k.startsWith('discord:')) && app.discord) await app.discord.load().then(() => { if (player) app.discord.update(player.state()); }).catch(() => {});
        // Another device changed the language: the screens follow it (onLangChange).
        if (keys.includes('ui:lang')) await loadLang(db);
        // The theme chosen on another device, at once (themes.js).
        if (keys.some((k) => k.startsWith('theme:')) && app.themes) await app.themes.load().catch(() => {});
        if (typeof app.render === 'function') app.render();
    };
    // Kaona Connect: this device on the account's list of players (src/app/connect.js).
    const connect = createConnect({
        getPlayer: () => player, library, kaona, deviceName: deviceName(platform),
        kind: platform.kind === 'tauri' ? (platform.mobile ? 'mobile' : 'desktop') : 'web',
        toast: (t, ms) => app.toast(t, ms),
        db,
        // Another device of the account asks for one of this device's Jellyfin
        // servers: « Autoriser » or « Refuser », no answer in 90 s is a no
        // (its code is waited for longer there). The question gives the
        // code's last 3 digits, to compare with the code that device shows.
        // A code read at an address that is not https: the question says so.
        ask: ({ who, server, user, plain, end }) => askConfirm(t(plain ? 'connect.jellyfinAskPlain' : 'connect.jellyfinAsk', { who, server, user, end }), {
            ok: t('connect.jellyfinAllow'), cancel: t('connect.jellyfinDeny'), careful: true, timeoutMs: JELLYFIN_ASK_MS,
        }),
        // The same request as the system's notification (Lucas, 18 Nov.: « des
        // notifications pour QuickConnect »), when Kaona is not in front
        // (another window, minimized, in the tray); the question waits in the app.
        notify: typeof platform.notify === 'function' ? ({ who, server, end }) => {
            if (typeof document !== 'undefined' && document.hasFocus() && document.visibilityState !== 'hidden') return;
            platform.notify({ title: t('connect.jellyfinNotifyTitle'), body: t('connect.jellyfinNotifyBody', { who, server, end }) }).catch(() => {});
        } : null,
    });
    // A followed artist's release told by the system's notification too (artist-follow.js).
    if (typeof platform.notify === 'function') import('./app/artist-follow.js').then((m) => m.setNotifier(platform.notify)).catch(() => {});
    app.attachConnect(connect);
    // Lucas's Spotify playlists copied into Kaona and fed by what he adds on Spotify (spotify-mirror.js):
    // his account only, where his Spotify is linked; 20 s after start, then every 30 minutes.
    createSpotifyMirror({ library, kaona, db, log: (m) => app.log('[spotify] ' + m), toast: (m, ms) => app.toast(m, ms) }).start();
    // A Spotify clean-up of duplicates (spotify-dedupe.js) stopped between taking songs out and putting them back:
    // they go back 15 s after start, then every 5 min while some are left (the quota's pause lifted).
    const resumeDedupes = () => library.resumeSpotifyDedupes().then((n) => { if (n) app.log(`[spotify] doublons : ${n} titre(s) remis en place`); }).catch((e) => app.log('[spotify] doublons : ' + (e.message || e)));
    setTimeout(() => { resumeDedupes(); setInterval(resumeDedupes, 5 * 60000); }, 15000);
    // « En cours » on Last.fm and ListenBrainz, through the account.
    const announcer = createNowPlayingAnnouncer({ getPlayer: () => player, kaona, library });
    app.attachAnnouncer(announcer);
    announcer.start();
    library.onChange((what) => { if (what === 'account-sources') announcer.refresh(); });
    // The iPhone simulator of the Mac stays off the account's devices, unless
    // a test asks for it (localStorage kaona:connect-simulator = 'on').
    const connectHere = !platform.simulator || (() => { try { return localStorage.getItem('kaona:connect-simulator') === 'on'; } catch { return false; } })();
    if (connectHere) connect.start();
    library.onChange((what) => { if (what === 'account-sources' && connectHere) connect.start(); });
    // The account's Jellyfin missing here: added by itself, its Quick Connect
    // code approved by another device of the account online that has it
    // (library.js autoConnectAccountJellyfin). After each sync of the
    // account's sources has ended (sign-in included; its addresses adopted
    // first) and when the devices online change (not at each heartbeat); the
    // library keeps when it tried each source and for which devices (a day,
    // or a device that was not there), and backs off when nobody took it.
    let onlineKey = '';
    const autoJellyfin = () => {
        if (!connectHere || !kaona.isSignedIn()) return;
        library.autoConnectAccountJellyfin({
            name: deviceName(platform),
            sendOrder: (args) => connect.sendOthers('jellyfinQuickConnect', args),
            online: () => connect.others.map((d) => d.id),
        }).catch((e) => console.warn('[sources]', e.message || e));
    };
    library.onSourcesSynced(autoJellyfin);
    if (connectHere) {
        connect.watch((list) => {
            const key = list.map((d) => d.id).sort().join(',');
            if (key === onlineKey) return;
            onlineKey = key;
            autoJellyfin();
        });
    }
    // At start, after each sync of the account's sources (sign-in included), every five minutes.
    // Read first: a name this device gave a folder long ago never takes the place of a newer one.
    settingsSync.sync().then(() => (kaona.isSignedIn() ? app.shareFolderNames() : null)).catch((e) => console.warn('[réglages]', e.message || e));
    library.onChange((what) => { if (what === 'account-sources') settingsSync.schedule(500); });
    setInterval(() => settingsSync.schedule(0), 5 * 60 * 1000);
    // A source came or went: what the account keeps about its songs (lyrics'
    // offsets, fallback choices, radios) finds them, or waits for them.
    // The hearts and the listens the account holds come back too
    // (src/app/account-history.js), once kaona-api has the routes for it:
    // against one that has not, the first question answers 404 and no other is asked.
    const history = createAccountHistory({ db, kaona, library, log: (m) => app.log(m) });
    const unsent = async () => (await db.playLog.unsynced(1)).length;
    const flush = () => flushAccount({
        jobs: [
            async () => { for (let n = 0; n < 50 && await unsent(); n++) await library.syncPending(); },
            () => library.sendLikes(), () => library.syncPlaylists(), () => settingsSync.sync(), () => history.sync(),
        ],
        left: async () => (await unsent()) + library.unsentLikes(),
    });
    setLeaving({
        flush,
        leave: async ({ forget = false } = {}) => {
            await leaveDevice(db, { forget });
            await kaona.signOut();
            restart();
        },
    });
    if (typeof kaona.setAccountGate === 'function') {
        kaona.setAccountGate(createAccountGate({
            db, storage: pageStorage, onBack: () => library.readBack(),
            ask: createAccountQuestion({ confirm: askConfirm, t, note: clearedNote, send: async () => !kaona.isSignedIn() || flush() }),
        }), () => restart());
    }
    let sourcesTimer = 0;
    const afterSources = () => {
        clearTimeout(sourcesTimer);
        sourcesTimer = setTimeout(() => {
            accountPrefs.refresh().catch((e) => console.warn('[compte]', e.message || e));
            history.sync().catch((e) => console.warn('[compte]', e.message || e));
        }, 2500);
    };
    library.onChange((what) => { if (what === 'servers' || what === 'account-sources') afterSources(); });
    afterSources();
    // His own profile opened (Lucas, 25 Nov.: « Activité récente » 6 days old though he played on the iPhone
    // since): the account's listens again, at most once a minute, the profile drawn again when some came.
    // His own page by its address too (#/u/<his handle>, 26 Nov.).
    let profileSyncAt = 0;
    const ownProfile = (raw) => {
        if (/^\/profile(\?|$)/.test(raw)) return true;
        let handle = '';
        try { handle = String((kaona && typeof kaona.me === 'function' && kaona.me() && kaona.me().handle) || ''); } catch { handle = ''; }
        if (!handle) return false;
        const path = raw.split('?')[0];
        let who = '';
        try { who = decodeURIComponent(path.slice(3)); } catch { who = path.slice(3); }
        return path.startsWith('/u/') && who.toLowerCase() === handle.toLowerCase();
    };
    window.addEventListener('kaona:page', (e) => {
        const raw = String((e.detail && e.detail.raw) || '');
        if (!ownProfile(raw) || Date.now() - profileSyncAt < 60 * 1000) return;
        profileSyncAt = Date.now();
        history.sync().then((r) => {
            if (r && r.listens && r.listens.added && ownProfile(location.hash.replace(/^#/, ''))) app.render();
        }).catch((e2) => console.warn('[compte]', e2.message || e2));
    });
    // Handy in the devtools console.
    // playItem / playQuery: the iPhone's widgets and Siri (ios-bridge.js).
    // Start-up times (ms since the page began), in the journal (adb logcat -s Kaona on Android).
    {
        let shown = false;
        const off = library.onChange((what) => {
            if (shown || what !== 'albums' || library.loadingServers) return;
            shown = true;
            if (typeof off === 'function') off();
            app.log(`démarrage : bibliothèque ${libraryAt} ms, albums de tous les serveurs ${Math.round(performance.now())} ms`);
        });
        app.log(`démarrage : bibliothèque ${libraryAt} ms (${library.albums().length} albums déjà là), page ${Math.round(performance.now())} ms`);
        // Why the page started again (Lucas, 24 Nov.: « l'application crashe et redémarre ») : the page's last
        // heartbeat (every 10 s, localStorage) says when it stopped and whether the app was in the background
        // then (iOS drops a background web page that weighs too much) or in front (a crash, a reload).
        try {
            const HB = 'kaona:heartbeat';
            const last = JSON.parse(localStorage.getItem(HB) || 'null');
            const nav = (performance.getEntriesByType && (performance.getEntriesByType('navigation')[0] || {}).type) || '?';
            if (last && last.t) {
                const ago = Math.round((Date.now() - last.t) / 1000);
                app.log(`redémarrage de la page (${nav}) : dernier signe il y a ${ago} s, ${last.hidden ? 'en arrière-plan' : 'au premier plan'}, écran ${last.route || '?'}, ouverte depuis ${Math.round((last.up || 0) / 1000)} s, ${last.nodes || '?'} éléments, ${last.imgs || '?'} images, vidéo ${last.video ? 'chargée' : 'non'}`);
            }
            const weight = () => {
                let video = false;
                try { video = !!(window.parent && window.parent !== window && window.parent.document.getElementById('frame-video')); } catch { /* another origin */ }
                return { nodes: document.getElementsByTagName('*').length, imgs: document.images.length, video };
            };
            const beat = () => { try { localStorage.setItem(HB, JSON.stringify({ t: Date.now(), hidden: document.hidden, route: location.hash.slice(0, 40), up: Math.round(performance.now()), ...weight() })); } catch { /* full */ } };
            beat();
            setInterval(beat, 10000);
            document.addEventListener('visibilitychange', beat);
            window.addEventListener('pagehide', beat);
        } catch { /* no storage */ }
        // The phases over SLOW_MS (phase() above), the library's own steps among them.
        for (const [name, ms] of slowPhases) {
            app.log(`lent : ${name} ${ms} ms`);
            if (name === 'bibliothèque') for (const [step, n] of library.loadTimes || []) if (n > SLOW_MS) app.log(`lent : bibliothèque › ${step} ${n} ms`);
        }
    }
    // Desktop: a friend's « Écouter ensemble » link clicked (kaona://ensemble/…),
    // or songs opened with Kaona, as paths. Explorer starts one Kaona per song
    // of a selection: those arriving together play as one list.
    if (typeof platform.onOpenUrl === 'function') {
        let songs = [];
        platform.onOpenUrl((url) => {
            // Kaolu Player: what was opened with it is the music's, and what it asks (« ajouter le dossier ? »)
            // must be seen: its Music mode comes on screen, from Vidéo too.
            try {
                const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
                if (kp && kp.mode !== 'music' && typeof kp.setMode === 'function') kp.setMode('music');
            } catch { /* not inside Kaolu Player */ }
            // A shared card (kaona://k/<code>, inbox.js), else « Écouter ensemble ».
            const shared = shareCodeOf(url);
            if (shared && window.__kaonaInbox) { window.__kaonaInbox.openShared(shared); return; }
            if (LINK_SCHEMES.some((s) => url.toLowerCase().startsWith(s + ':'))) { app.together.join(url); return; }
            songs.push(url);
            if (songs.length === 1) setTimeout(() => { const s = songs; songs = []; app.openFiles(s); }, 400);
        }).catch(() => {});
    }
    // The TV's remote, after mobile.js has set Android's Back (tv.js chains it).
    if (tv) setupRemote({ root: () => document.getElementById('kaona'), content: () => document.getElementById('app') });
    window.kaona = { player, library, platform, kaona, db, settingsSync, accountPrefs, accountHistory: history, connect, audioOut, playItem: app.playItem, playQuery: app.playQuery, log: app.log, share: (s) => (app.together.join((s && (s.text || s.url)) || '') || app.share(s)), offlineKeeper: app.offlineKeeper, together: (e) => app.together.onEvent(e), joinTogether: (url) => app.together.join(url), openShared: (code) => !!(window.__kaonaInbox && (window.__kaonaInbox.openShared(code), true)),
        // The iPhone: an audio file opened with the app from Files (KaonaEntry.openFile, opened-files.js).
        openFiles: (paths, from) => app.openFiles(paths, from),
        // « Suivre ma foulée »: `stride.fake([[seconds, steps per minute], …])` plays a cadence in the simulator.
        stride };
}

/** The start that stops on « sign in again »: the language, the window's buttons, and that screen. */
async function waitForOwner({ db, kaona, platform, storage, settled, restart }) {
    await loadLang(db);
    const root = document.getElementById('kaona');
    const main = document.getElementById('app');
    const again = () => restart();
    kaona.setAccountGate(createAccountGate({ db, storage, ask: createAccountQuestion({ confirm: askConfirm, t, note: lockNote }) }), again);
    main.replaceChildren(accountLockView({
        kaona, lock: settled.lock, failed: !!settled.failed, device: deviceName(platform),
        confirm: askConfirm, note: lockNote, fresh: () => leaveDevice(db), restart: again,
    }));
    if (platform.kind === 'tauri' && ['windows', 'macos', 'linux'].includes(platform.os)) setupWindowControls(root, { mac: platform.os === 'macos', edges: platform.os === 'linux' });
    // The sign-in link of the e-mail, opened here: used once, off the address before the page starts again.
    const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
    const token = path === 'login' ? new URLSearchParams(query).get('token') : '';
    if (!token) return;
    history.replaceState(null, '', '#/settings');
    const ask = (key, vars) => askConfirm(t('app.login.' + key, vars), { ok: t('app.login.isYouOk'), cancel: t('app.login.notYou'), careful: true, timeoutMs: ASK_MS });
    try {
        const r = await loginLinkFlow({ token, kaona, ask, device: deviceName(platform) });
        if (r.signedIn) again();
    } catch (e) { console.warn('[compte]', (e && e.message) || e); }
}

/** What goes with « start fresh », and that the account may not have it all: nothing can be sent without its session. */
function lockNote() {
    const note = clearedNote();
    note.append(Object.assign(document.createElement('p'), { textContent: t('accountLock.unsent') }));
    return note;
}

boot().catch((err) => {
    console.error(err);
    const el = document.getElementById('app');
    if (el) el.replaceChildren(bootErrorView(err, { title: t('main.bootFailed'), help: t('main.bootHelp'), retry: t('main.bootRetry'), details: t('main.bootDetails') }));
});
