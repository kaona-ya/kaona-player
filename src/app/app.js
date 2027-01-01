// The shell: sidebar, hash router, toasts, and the bridge between the player's
// events and the screens.

import { spotifyAllowed } from './spotify-allowed.js';
import { showTermsGate } from './terms-gate.js';
import { emailSignIn } from './email-sign-in.js';
import { mirroredIds } from './spotify-mirror.js';
import { loadPlaylistArt, onPlaylistArt, playlistArt } from './playlist-art.js';
import { loadAlbumLikes } from './album-likes.js';
import { loadFollowed, tellReleases } from './artist-follow.js';
import { setupMusicBell } from './music-bell.js';
import { viewProfile } from './profile-view.js';
import { viewLastfmProfile } from './hub-view.js';
import { setupFriendsPanel } from './friends-panel.js';
import './settings-layout.js'; // the settings at full width, the side panels away (Lucas, 25 Nov.)
import { setupShare } from './share-menu.js';
import { setupInbox } from './inbox.js';
import { setupDuo } from './duo-ui.js';
import { loadSideStyle, rowCover } from './sidebar-style.js';
import { LOVED } from './loved-place.js';
import { setupShared, viewShared, sharedNavItems, sharedChooserRows } from './shared-playlist-view.js';
import { createLiveRadios, viewLive, openRadioMenu, openRadioEditor, nowLine } from './live-view.js';
import { stationCover, groupStations, mergeOrder, siteOf } from './live-radios.js';
import { h, clear, lastSegment, thumb } from './dom.js';
import * as views from './views.js';
import { viewMissing } from './missing-view.js';
import { createRadio, planNope } from './radio.js';
import { createPreparedMixes } from './prepared-mixes.js';
import { createFeedback } from './feedback.js';
import { createKnown } from './known.js';
import { viewReleases, newReleases } from './releases-view.js';
// Credits and « Prochainement » (Lucas, 13 Nov.): credits.js, upcoming.js and their screens.
import { createCredits } from './credits.js';
import { albumCreditsSection, trackCreditsBlock, viewPerson } from './credits-view.js';
import { createUpcoming } from './upcoming.js';
import { viewUpcoming } from './upcoming-view.js';
import { viewMix } from './mix-view.js';
import { viewRadio, viewRadios } from './radio-view.js';
import { viewSimilar, similarList } from './similar-view.js';
import { viewScArtist, artistRoute } from './sc-artist-view.js';
import { setupIosLang } from './ios-lang.js';
import { skeletonPage } from './skeleton.js';
import { shadowedBySpotify } from './library-playlists.js';
import { setupAppIcon } from './app-icon.js';
import { createShare, parseShared } from './share.js';
import { createTogether } from './together.js';
import { createJam } from './jam.js';
import { setupJamView } from './jam-view.js';
import { createAppSleepTimer } from './sleep-shared.js';
import { createCross } from './cross.js';
import { createUpdates } from './updates.js';
import { createDiscordPresence } from './discord.js';
import { applyAccentFromCover, resetAccent, setAccentFetch, setAccentRgb } from './accent.js';
import { setBackdropFetch } from './np-backdrop.js';
import { createThemeManager } from './themes.js';
import { createRecommender, createAutoplay, createSuggestionBook } from './recommend.js';
import { createDataUsage } from './data-usage.js';
import { canMyDiscover, viewMyDiscover, hideMyDiscover, reselectDigging, pickDigging } from './mydiscover-view.js';
import { diggingAlbums, diggingPlaylists, refreshDiggingAlbums, diggingSelectOf, diggingKaonaPlaylists, diggingKaonaPath } from './digging.js';
import { createDiggingKaona, tilesData, KAONA_ID } from './digging-kaona.js';
import { createLyricsPanel } from './lyrics-panel.js';
import { createSimilarPanel } from './similar-panel.js';
import { setupCoverZoom } from './cover-zoom.js';
import { createResume } from './resume.js';
import { createRecentContexts } from './recent-contexts.js';
import { createNowPlayingCredit, setAttributionPlatform, spotifyMark, spotifyName, soundcloudMark, jellyfinMark, openExternal } from './attribution.js';
import { setStrictProbe, strictCover } from './spotify-brand.js';
import { createFallback } from './fallback.js';
import { createYouTubeDock } from './youtube-dock.js';
import { createSpotifyEngine, songsAhead } from './spotify-engine.js';
import { spotifyAhead } from '../config/services.js';
import { createSpotifyAdmin, createAccountAdmin, createSpotifyStrict } from './spotify-admin.js';
import { setupDrop } from './drop.js';
import { createOpenedFiles } from './opened-files.js';
import { viewTopLastfm, forgottenClassics, matchTop } from './top-view.js';
// Concerts near him by the artists he plays (Lucas, 13 Nov.).
import { createConcerts } from './concerts.js';
import { viewConcerts } from './concerts-view.js';
import { setupSideResize } from './side-resize.js';
import { setupShortcuts } from './shortcuts-help.js';
import { createUserShortcuts } from './user-shortcuts.js';
import { appActions } from './app-actions.js';
import { setupCommandPalette } from './command-palette.js';
import { setupDevicesMenu } from './devices-menu.js';
import { formatQuickConnectCode } from './connect.js';
import { setupWindowControls } from './window-controls.js';
import { seedDemoMusic } from './demo-sources.js';
import { afterStartup } from './after-startup.js';
import { installTooltips } from './tooltips.js';
import { createAppSwitch, PLAYER_NAME } from './app-switch.js';
import { setupDeskLayout, arrangeDeskSidebar, deskTopBar, focusBarSearch, heartByTitle } from './desk-layout.js';
import { onHiddenMenus } from '../../player/sheet-bar.js';
// Historique and the album journal (Lucas, 13 Nov.): history-view.js, album-journal-view.js.
import { viewHistory } from './history-view.js';
import { setupAlbumJournal, viewAlbumJournal } from './album-journal-view.js';
import { viewJournal } from './journal-tabs.js';

// The app's name where the system shows it (the tray): Kaolu Player.
const APP_NAME = PLAYER_NAME;
import { setupBarSleep } from './bar-sleep.js';
import { setupUppwindLook } from './look-uppwind.js';
import { createRadioKeep } from './radio-keep.js';
import { createYtChannels } from './yt-channels.js';
import { openYtChannels } from './yt-channels-view.js';
import { createSourcePrep } from './source-prep.js';
import { createRadioAlarm, setupBarAlarm } from './radio-alarm.js';
import { setupCallPause } from './call-pause.js';
import { viewSoundtrack } from './soundtrack-view.js';
import { setupBarThumbs } from './bar-thumbs.js';
import { setupBarMore } from './bar-more.js';
import { setupBarOffline } from './bar-offline.js';
import { setupQualityBadge } from './quality-badge.js';
import { setupSoundPopover } from './sound-popover.js';
import { setupDragToPlaylist } from './drag-to-playlist.js';
import { icon, hasIcon, iconPath } from './icons.js';
import { openReplaceSheet } from './replace-sheet.js';
import { createQueueFill, serverSilentFor } from './queue-fill.js';
import { setupMobile, haptic, syncNowPlaying, openQueueTab, refreshQueueTab, setupDevices, setupSpotifyRemote, openActionSheet, openWhySheet, openRemoteNowPlaying, openQualitySheet, openTrackInfoSheet } from './mobile.js';
import { setTrackInfoExtra } from './mobile.js';
import { trackSamplesBlock, personWorksSection } from './music-links-view.js';
import { setupWhyCard } from './reco-why.js';
import { createSpotifyApp } from './spotify-app.js';
import { setupArtistPhotos, prefetchArtistPhotos, noteArtistWork } from './artist-photos.js';
import { isVariousArtists } from './library.js';
import { viewDiscover } from './discover.js';
import { viewDiscoverPage } from './discover-page.js';
import { createNamedPlayer } from './discover-play.js';
import { createDiscoverSeeds } from './discover-seeds.js';
import { createDiscoverCache } from './discover-cache.js';
import { createShownLog } from './discover-shown.js';
import { viewDevices } from './connect-view.js';
import { setupRemoteBar } from './remote-bar.js';
import { createIosBridge } from './ios-bridge.js';
import { createOfflineKeeper } from './offline-keep.js';
import { lockBarVolume } from './audio-output.js';
import { accountName, onLangChange, getLang, t } from './i18n.js';
import { askConfirm } from './dialog.js';
import { loginLinkFlow, ASK_MS } from './login-link.js';
import { makeNavSortable, makeFolderSortable, makeTreeSortable, orderFolders } from './nav-sort.js';
import { createRadioShelf, setRadioShelf } from './radio-shelf.js';
import { FOLDER_NAMES_KEY, folderKeyOf, folderNameOf, withFolderName, namesOf, shared as sharedNames } from './folder-names.js';
import { createSideFolders, setSideFolders, rowOf, folderOf, flatten, foldersList, parentOf, moveRow, orderRows, NAME_MAX } from './side-folders.js';
import { staleKind } from './kept-pages.js';
import { watchCover } from './overlay-signal.js';
import { playlistGesture, enhanceView } from './kit-gestures.js';
import { setPlaylistShell, radioPlaylistId } from './library-playlists-ui.js';
import { createLivingRadios } from './living-radio.js';
import { BRAND } from '../config/brand.js';

export function createApp({ sidebar, main, topbar = null, tabbar = null, scrim = null, root = null, bar = null, library, platform, kaona, db, listenRule = null }) {
    let player = null;
    let route = parseHash();
    let renderTimer = null;
    // « Musique | Vidéo » (app-switch.js): made further down, once the desktop is set up.
    let appSwitch = null;
    // Kaolu Player on a computer: the music side's layout (desk-layout.js, A by default).
    const deskLayoutOn = setupDeskLayout(platform);
    let toastEl = null;

    // The sleep timer and the accent colour belong to the shell: they outlive
    // the screens. The accent follows the cover unless the setting says no.
    setAccentFetch(platform.fetchImpl);
    setBackdropFetch(platform.fetchImpl);
    // Theme, chosen accent and the cover's glow (themes.js, Réglages › Apparence).
    const themes = createThemeManager({
        db, root, fetchImpl: platform.fetchImpl,
        // The light theme: a computer only (the phone and the TV draw their own dark screens).
        light: !platform.mobile && !document.documentElement.classList.contains('is-tv'),
        // A device with no track, folder, server or play yet starts on the Uppwind theme (themes.js).
        isNewInstall: async () => {
            const [tracks, folders, servers] = await Promise.all([db.tracks.count(), db.folders.list(), db.servers.list()]);
            return !tracks && !folders.length && !servers.length;
        },
        // Pochette vivante on: the accent takes its colours; off again, the
        // cover's accent (accent:cover) or the one chosen in Apparence.
        onPalette: (colors) => {
            if (colors) setAccentRgb(colors[0], colors[1]);
            else if (accentOn) applyAccentFromCover(lastCover || '');
            else resetAccent();
        },
    });
    themes.load().catch(() => {});
    // Inside Kaolu Player: the one timer of Musique and Vidéo, held by the shell (sleep-shared.js).
    const sleep = createAppSleepTimer({ getPlayer: () => player, toast, platform });
    // Inside Kaolu Player: what Musique and Vidéo tell each other (cross.js); nothing on its own.
    const cross = createCross({ library });
    cross.start();
    // Desktop: the timer's moon in the player bar, next to « + » (bar-sleep.js).
    if (!platform.mobile) setupBarSleep({ bar, sleep });
    if (deskLayoutOn) heartByTitle(bar);
    // The Uppwind look's behaviours around the bar (look-uppwind.js), when it is the look chosen in Apparence.
    const uppwindLook = setupUppwindLook({ bar, side: sidebar, getPlayer: () => player, themes, platform, go: (path) => go(path) });
    const lyricsPanel = createLyricsPanel({ getPlayer: () => player, library, toast });
    // ----- Credits and « Prochainement » (Lucas, 13 Nov.) -----
    // Who made a record (credits.js: MusicBrainz, the servers' tags; Discogs
    // through kaona-api once it has the route, its token never on a device),
    // and what his artists announced (upcoming.js), each kept on the device.
    const credits = createCredits({
        db, library, fetchImpl: platform.fetchImpl,
        discogs: typeof kaona.discogsCredits === 'function' ? (q) => (kaona.isSignedIn() ? kaona.discogsCredits(q) : null) : null,
    });
    const upcoming = createUpcoming({ db, library, kaona, fetchImpl: platform.fetchImpl });
    // A song's technical sheet (mobile.js) ends with its credits; a name opens its page.
    // … then what it samples and who sampled it (music-links-view.js, Lucas 22 Nov.), played as Découvrir plays.
    const linksDeps = { kaona, library, get named() { return discoverKit.named; }, player: () => player, go, toast };
    setTrackInfoExtra((t) => {
        const blocks = [trackCreditsBlock(t, { credits, go }), trackSamplesBlock(t, linksDeps)].filter(Boolean);
        return blocks.length > 1 ? h('div', null, ...blocks) : blocks[0] || null;
    });
    // -----
    // The desktop's full-screen « now playing »: its similar songs, as on the phone (similar-panel.js).
    const similarPanel = platform.mobile ? null : createSimilarPanel({ getPlayer: () => player, library, similar: (track) => recommender.choices([track], { n: 12, soundcloud: 'kept' }).then((c) => c.lanes.mix || []) });
    // A playlist's cover, clicked: big in the middle of the window, leaning toward the pointer.
    setupCoverZoom();
    // What was played lately, for Home's grid, shared by the devices (recent-contexts.js).
    const recent = createRecentContexts({ library, db });
    // The album journal (album-journal.js): synced with the Kaolu Account, its card at an album's end.
    const albumJournal = setupAlbumJournal({ library, db, kaona, toast });
    // « Reprendre sur un autre appareil » (src/app/resume.js).
    const resume = createResume({ getPlayer: () => player, library, kaona, deviceName: views.deviceName(platform), toast, go });
    // SoundCloud's attribution in the player's own screens (attribution.js).
    setAttributionPlatform(platform);
    const credit = createNowPlayingCredit({
        getPlayer: () => player, platform,
        getStream: () => (player && player._audio && player._audio.__kaonaStream ? player._audio.__kaonaStream.current : null),
        // The iPhone's Spotify app playing the song on screen (spotify-app.js, made further down: asked
        // before that, it throws, and the credit takes it as none).
        spotifyRef: () => spotifyApp.followedRef,
    });
    let accentOn = true;
    let lastCover = null;
    db.settings.get('accent:cover', true).then((v) => { accentOn = !!v; if (!accentOn) resetAccent(); });
    function setAccentFromCover(on) {
        accentOn = !!on;
        if (themes.state().livingCover) return; // the Pochette vivante gives the accent
        if (!accentOn) resetAccent();
        else if (player) applyAccentFromCover((player.state().trackData || {}).cover || '');
    }
    // The fallback: another source, or YouTube's official player, for a track
    // that will not play (fallback.js, youtube-dock.js, replace-sheet.js).
    const replace = (id) => openReplaceSheet({ id, library, toast, getPlayer: () => player, restart: (tid) => fallback.restart(tid) });
    const fallback = createFallback({ library, toast, getPlayer: () => player, chooseFor: replace, openUrl: (u) => openExternal(platform, u),
        radioOf: (id) => { const st = liveRadios.byId(id); return st ? { name: st.name, site: siteOf(st), retired: !!st.retired } : null; } });
    const ytDock = createYouTubeDock({
        platform, toast,
        onFail: ({ trackId, message }) => {
            const data = { trackId, track: player ? player.state().trackData : null, reason: 'youtube', message: t('app.engine.youtube', { msg: message }) };
            // A Spotify song YouTube refuses (in the background): the Spotify app.
            if (!spotifyApp.onEvent('error', data)) fallback.onError(data);
        },
    });
    // Spotify songs are played by Spotify itself, through its official SDK or
    // Spotify Connect. For the administrator account (spotify-admin.js), a song
    // it will not play goes to the fallback. For an account where Spotify is
    // strict (spotifyStrictDecision), a Spotify song plays by Spotify or not at
    // all. An account not known yet: as before (no Spotify, the fallback). The
    // iPhone hands Spotify's songs to its Spotify app instead (spotify-app.js),
    // which goes on with the screen locked.
    const spotifyForAdmin = createSpotifyAdmin({ kaona });
    const spotifyStrict = createSpotifyStrict({ kaona });
    const spotifyPlays = () => spotifyForAdmin() || spotifyStrict();
    if (typeof library.setSpotifyStrict === 'function') library.setSpotifyStrict(spotifyStrict);
    // What shows a Spotify cover intact for a strict account (spotify-brand.js, attribution.css): a mark on the page.
    setStrictProbe(spotifyStrict);
    // Home's « récents » let go of Spotify's songs as soon as the account is known strict, and when a source arrives.
    let strictWas = false;
    const markStrict = (what) => {
        const on = spotifyStrict() === true;
        document.documentElement.toggleAttribute('data-sp-strict', on);
        if (on && (!strictWas || what === 'servers')) recent.leaveSpotify().catch(() => {});
        strictWas = on;
    };
    markStrict();
    library.onChange(markStrict);
    const spotify = createSpotifyEngine({
        library, kaona, platform, toast,
        enabled: !(platform.mobile && platform.os === 'ios'),
        allowed: spotifyPlays,
        log: (line) => { if (window.kaona && typeof window.kaona.log === 'function') window.kaona.log(line); },
        // The songs that follow, for Spotify to have the next one ready.
        upcoming: spotifyAhead(platform) ? () => songsAhead({ player, library, sleep: sleep.status() }) : null,
        onFail: ({ trackId, message, whole }) => fallback.onError({ trackId, track: player ? player.state().trackData : null, reason: 'spotify', message: whole ? message : t('app.engine.spotify', { msg: message }) }),
    });
    library.onChange((what) => { if (what === 'servers' || what === 'account-sources') spotify.start().catch(() => {}); });
    // A server that no longer accepts this device's session: said once, with the way to sign in again.
    const sayExpired = (id) => {
        const s = library.serverById(id);
        if (s) toast(t('sources.expiredToast', { name: s.name }), 8000, { label: t('sources.reconnect'), onclick: () => go('/sources') });
    };
    library.onChange((what, d) => { if (what === 'server-expired' && d) sayExpired(d.serverId); });
    // One that refuses for now: said once, asked again by the library.
    const sayDenied = (id) => { const s = library.serverById(id); if (s) toast(t('sources.deniedToast', { name: s.name }), 6000); };
    library.onChange((what, d) => { if (what === 'server-denied' && d) sayDenied(d.serverId); });
    // One whose address leads to another host: said once, its row in Sources has that address and what to do.
    const sayMoved = (id) => { const s = library.serverById(id); if (s) toast(`${s.name} · ${t('sources.moved')}`, 8000, { label: t('views.summary.manage'), onclick: () => go('/sources') }); };
    library.onChange((what, d) => { if (what === 'server-moved' && d) sayMoved(d.serverId); });
    // An address of the account waiting for a yes on this device: said, answered on its row in Sources.
    const sayAsked = (id) => { const s = library.serverById(id); if (s) toast(t('sources.askedToast', { name: s.name }), 8000, { label: t('views.summary.manage'), onclick: () => go('/sources') }); };
    library.onChange((what, d) => { if (what === 'address-asked' && d) sayAsked(d.serverId); });
    for (const s of library.allServers || []) if (library.askedAddress(s.id)) sayAsked(s.id);
    for (const s of library.allServers || []) { if (library.movedNote(s.id)) sayMoved(s.id); else if (library.isAccessExpired(s.id)) sayExpired(s.id); else if (library.isAccessDenied(s.id)) sayDenied(s.id); }
    // A source changed or removed on another device of the account (library.js followAccount).
    library.onChange((what, d) => {
        if (what !== 'sources-followed' || !d) return;
        if (d.removed && d.removed.length) toast(t('app.sources.removedElsewhere', { names: d.removed.join(', ') }), 4500);
        if (d.changed && d.changed.length) toast(t('app.sources.changedElsewhere', { names: d.changed.join(', ') }), 4500);
    });
    library.onChange((what, d) => {
        if (what !== 'covers' || !d || !d.trackId || !d.url) return;
        for (const img of main.querySelectorAll(`[data-track-id="${CSS.escape(d.trackId)}"] img`)) img.src = d.url;
    });
    spotify.start().catch(() => {});
    // A song's radio and the mixes of the day (radio.js), played at once.
    // What he knows already, the same on every device (known.js, kaona-api): radios and discoveries leave it out.
    const known = createKnown({ library, kaona, db });
    library.onChange((what) => {
        if (what !== 'ready') return;
        known.load().then(() => known.push()).catch(() => {});
    });
    // The demonstration catalogue, once, a little after the first screen (demo-sources.js). Not on 'ready': main.js
    // loads the library before the app exists, so that first 'ready' has gone by when the app listens.
    afterStartup(() => seedDemoMusic({ library, fetchImpl: platform.fetchImpl }), 3000);
    // 👍 / 👎 (feedback.js): what the mixes and radios keep or set aside.
    const feedback = createFeedback({ db, library });
    feedback.load().catch(() => {});
    // Spotify removed (library.js purgeSpotifyOf): its song stops and its songs leave the queue.
    library.onChange((what, serverId) => {
        if (what !== 'spotify-leaving' || !player) return;
        const its = (id) => String(id || '').startsWith(`sub:${serverId}:`);
        const q = player.queue();
        const queued = q.queue || [];
        for (let i = queued.length - 1; i >= 0; i--) if (its(queued[i])) player.removeFromQueue(i);
        const next = (q.next || []).filter(its);
        if (next.length && typeof player.dropUpcoming === 'function') player.dropUpcoming(next);
        if (its(player.state().track)) player.pause();
    });
    // A source removed: what the device erased with it (spotify-purge.js) is not written again.
    library.onChange((what) => { if (what === 'servers') feedback.load().catch(() => {}); });
    // The artist's name in the player bar leads to its page (a SoundCloud
    // song: its uploader's SoundCloud page, sc-artist-view.js).
    // On the document, in the capture phase (18 Nov.: « j'ai cliqué sur le nom d'un artiste qui était dans ma
    // playbar, mais ça n'a rien fait »): the bar may be mounted elsewhere than #player-bar, and its own click
    // (the cover, the text) must not take it first.
    document.addEventListener('click', (e) => {
        const a = e.target && e.target.closest ? e.target.closest('.mu-np__a') : null;
        if (!a || !player || a.closest('.asheet')) return;
        const id = player.state().track;
        const route = artistRoute(id ? (library.getTrackSync(id) || player.getTrack(id)) : null, library);
        if (!route) return;
        e.preventDefault();
        e.stopPropagation();
        go(route);
    }, true);
    // Desktop: the same, next to the bar's repeat button (bar-thumbs.js).
    const barThumbs = platform.mobile ? null : setupBarThumbs({ bar, feedback, getPlayer: () => player, toast });
    if (barThumbs) feedback.onChange(() => barThumbs.paint());
    // Desktop: « Télécharger pour écouter hors ligne » for the song playing, right of the moon (bar-offline.js, 20 Nov.).
    const barOffline = platform.mobile ? null : setupBarOffline({ bar, library, getPlayer: () => player, toast });
    // What plays (« FLAC 24/96 », « MP3 320 ») under the title in the computer's bar
    // (quality-badge.js, the common pill); a click opens the technical sheet. Painted
    // with the bar and at every player change; the engine's word repaints « en cours »
    // too. The phones' bar pill is mobile.js's (barQuality).
    const qualityBadge = platform.mobile ? null : setupQualityBadge({ bar, getPlayer: () => player, getAudioOut: () => ctx.audioOut, library, openInfo: (t) => openTrackInfoSheet(t), onQuality: () => syncNowPlaying(), marks: { spotify: spotifyName, soundcloud: soundcloudMark, jellyfin: jellyfinMark } });
    // The mixes made at night by kaona-api (its mixes.js), when the account has them.
    const prepared = createPreparedMixes({ kaona, db, library });
    const radioMaker = createRadio({ library, kaona, db, known, feedback, prepared });
    // « Radio fraîche » (living-radio.js): a kept radio made living, renewed each week.
    createLivingRadios({ library, db, maker: radioMaker, idOf: radioPlaylistId, toast });
    // The live radios (live-view.js): NTS, FIP, Nova… songs of passage for the player (host-common.js).
    const liveRadios = createLiveRadios({ db, getPlayer: () => player, toast, platform, findCover: (q) => (typeof library.findPublicCover === 'function' ? library.findPublicCover(q) : null) });
    // The song a radio plays, kept: its ♥, « Entendu à la radio », the radios' journal (radio-keep.js).
    const radioKeep = createRadioKeep({ library, liveRadios, getPlayer: () => player, kaona, db, toast });
    // « Chaînes YouTube » (yt-channels.js): a Kaona playlist per channel he ticks (Réglages › Musique),
    // looked at again when the last refresh (any device's) is 12 h old: a minute after start (the sources up and the
    // account's settings synced by then).
    // The list's channels are ticked by default for Kaona's administrator only: kaona-api's isAdmin for the account
    // (createAccountAdmin, the rule of Spotify's, never a music server's administrator); suggestions for the others.
    const accountIsAdmin = createAccountAdmin({ kaona, allowed: spotifyForAdmin });
    const ytChannels = createYtChannels({ library, db, kaona, platform, toast, isAdmin: async () => accountIsAdmin() });
    // Then once an hour, for an app left open for days (it does nothing until the 12 h are past).
    { const ytStart = setTimeout(() => { ytChannels.refreshIfDue().catch(() => {}); }, 60000); if (ytStart && ytStart.unref) ytStart.unref(); }
    { const ytHourly = setInterval(() => { ytChannels.refreshIfDue().catch(() => {}); }, 3600000); if (ytHourly && ytHourly.unref) ytHourly.unref(); }
    // The radio alarm (radio-alarm.js): on a computer, its bell after the moon; the tray's tooltip says the next one.
    const radioAlarm = platform.desktop && !platform.mobile ? createRadioAlarm({ db, liveRadios, getPlayer: () => player, platform, toast, onChange: () => { try { pushTooltip(); } catch { /* not ready */ } } }) : null;
    if (radioAlarm) setupBarAlarm({ bar, alarm: radioAlarm, radios: liveRadios });
    // Desktop, a narrow window: the buttons it has no room for, behind « … » (bar-more.js).
    if (!platform.mobile) setupBarMore({ bar, openActionSheet });
    const concerts = createConcerts({ db, kaona, library, known, seedArtists: (n) => radioMaker.seedArtists(n), fetchImpl: platform.fetchImpl, toast, go });
    // « Suite automatique » (recommend.js): similar songs when the list ends.
    // Who suggested each song, and how each source does (Statistiques, the badges).
    const book = createSuggestionBook({ db });
    book.load().catch(() => {});
    feedback.onChange((id, value) => book.feedback(id, value));
    // A thumb down taken back, or turned up, anywhere: the song may come again in the mixes.
    // One given, from the bar, the full screen or a menu: the song leaves the mix playing and the suggestions, for 90 days.
    feedback.onChange((id, value, track) => {
        const x = track || library.getTrackSync(id) || (player && player.getTrack(id));
        if (x && radio) (value === 'down' ? radio.nope(x, 'song', { quiet: true }) : radio.unnope(x)).catch(() => {});
    });
    // Ghosts in the lanes everywhere. The iPhone's native list stops at a
    // song still to look for: there, a lane's names are looked for ahead
    // (prepare's `ahead`, below).
    const recommender = createRecommender({ library, kaona, db, known, feedback, book });
    // Découvrir (discover-page.js): its ghosts played within the day's caps,
    // the day's seeds, its page kept, what it showed.
    const discoverKit = {
        named: createNamedPlayer({ library, platform, db, soundcloudMatch: (t, ask) => recommender.soundcloudOf(t, ask) }),
        seeds: createDiscoverSeeds({ db, library, kaona, feedback, known }),
        cache: createDiscoverCache({ db, snapshot: (id) => library.getTrackSync(id), adopt: (id, snap) => (typeof library.adoptSnapshot === 'function' ? library.adoptSnapshot(id, snap) : null), has: (id) => !!library.getTrackSync(id) }),
        shown: createShownLog({ db }),
        // The cards of the Découvrir page on show, by song id: « Pourquoi ce titre ? » (setupWhyCard).
        whys: new Map(),
    };
    // « Préparer les sources » (source-prep.js, a playlist's right click): its songs without a source of his looked
    // for in the background, within the caps of Découvrir (its Spotify) and of SoundCloud; what was left on pause or
    // cut by the app's end goes on a minute after start.
    const srcPrep = createSourcePrep({ library, db, named: discoverKit.named, toast: (m, ms) => toast(m, ms), tr: t });
    { const prepStart = setTimeout(() => { srcPrep.resume().catch(() => {}); }, 60000); if (prepStart && prepStart.unref) prepStart.unref(); }
    let autoplay = null;
    // How a suggested song came (« Pourquoi ce titre ? »): the book's card, or a lane's on show.
    // A Découvrir card's own (discover-page.js keeps them in discoverKit.whys) when the book has none.
    const whyOf = (id) => (autoplay ? autoplay.why(id) : book.why(id)) || (discoverKit.whys.get(id) || null);
    // Android: Kaona's mobile data this month and its cap (data-usage.js).
    const dataUsage = createDataUsage({ platform, library, getPlayer: () => player, toast: (m, ms) => toast(m, ms) });
    // `started(r)`: once it plays (a song's radio: its other lanes, recommend.js).
    async function playRadio(build, waitText = t('app.radio.preparing'), started = null) {
        if (!player) return;
        if (library.offlineNow) { toast(t('app.radio.offline'), 3500); return; }
        // Ready ahead (the mixes are made in the background): no message.
        const wait = setTimeout(() => toast(waitText, 2500), 250);
        try {
            const r = await build();
            clearTimeout(wait);
            if (!r.ids.length) { toast(t('app.radio.nothing'), 4500); return; }
            player.playTracks(r.ids, 0, r.key, r.title);
            toast(t('app.radio.playing', { title: r.title, n: r.ids.length }));
            if (started) started(r);
        } catch (e) { clearTimeout(wait); toast(t('app.radio.failed', { msg: e.message || e }), 4500); }
    }
    // The two mixes of the day, made once the library is there: a tap on
    // their card then plays at once (radio.js keeps them for the day).
    // Once a day: at start, and when the app comes back to the front on a new day.
    // Its steps, and a screen built at start, in the journal when slow (« lent : <step> N ms », over
    // 500 ms, in the first two minutes): what a frozen start was busy with, on the phone itself
    // (15 Nov.; main.js tells the boot's own phases).
    const SLOW_MS = 500;
    const sinceStart = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : 0);
    let mixesWarmDay = -1;
    const warmMixes = () => {
        if (library.offlineNow) return;
        const today = Math.floor(Date.now() / 86400000);
        if (mixesWarmDay === today) return;
        // Another day since the app was opened (it stayed in memory): Home is
        // of yesterday (its cards, the time of day's mix, what was played).
        if (mixesWarmDay >= 0) newDay();
        mixesWarmDay = today;
        setTimeout(() => {
            // Home shows their covers once they are made.
            const homeAgain = () => views.refreshMixCovers(library, radio);
            // Every Jellyfin song (library.js): the smart playlists, and the
            // songs the mixes name found without a search.
            slowStep('index des titres', () => library.indexSongs()).catch(() => {});
            slowStep('mix du jour', () => radioMaker.dailyMix()).then(homeAgain).catch(() => {}).then(() => slowStep('découvertes', () => radioMaker.discoveries())).then(homeAgain).catch(() => {})
                // The forgotten classics' songs found in the library ahead (top-view.js).
                .then(() => slowStep('classiques oubliés', async () => { if (kaona.isSignedIn()) { const list = await forgottenClassics(kaona, 'ever', prepared); await matchTop(library, list.map((t) => ({ title: t.name, artist: t.artist, playcount: t.playcount, ref: t.ref, snapshot: t.snapshot }))); } }))
                // Nouveautés: Spotify's releases are worked out once a day, ahead of the page.
                // A release of an artist he follows, bell on (artist-follow.js): told once.
                .then(() => slowStep('nouveautés', () => newReleases(library, kaona, db, prepared).then((r) => tellReleases([...r.spotify, ...r.soundcloud], { db, tell: (text) => toast(t('artist.follow.newRelease', { text })), heading: t('artist.follow.newReleaseTitle') }).then((told) => { if (window.__kaonaBell) window.__kaonaBell.addReleases(told); })))).catch(() => {})
                // « Prochainement »: MusicBrainz asked for his artists' releases, behind (upcoming.js).
                .then(() => slowStep('prochainement', () => upcoming.refresh())).catch(() => {})
                .catch(() => {});
        }, 6000);
    };
    function slowNote(name, t0) {
        const ms = Math.round(sinceStart() - t0);
        if (ms > SLOW_MS && sinceStart() < 120000) iosBridge.log(`lent : ${name} ${ms} ms`);
    }
    function slowStep(name, run) {
        const t0 = sinceStart();
        return Promise.resolve().then(run).finally(() => slowNote(name, t0));
    }
    const newDay = () => { try { dataVer += 1; if ((route.parts[0] || 'home') === 'home') scheduleRender(0); } catch { /* not started yet */ } };
    library.onChange((what) => { if (what === 'ready' || what === 'servers') warmMixes(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && mixesWarmDay >= 0) warmMixes(); });
    // A song's radio with its other lanes worked out (autoplay.radio): how
    // many, and « Choisir », the queue and its chips.
    function radioChoices(r, out) {
        const others = out ? out.lanes.filter((x) => x.key !== 'radio').length : 0;
        if (!others || !player || player.state().ctx.key !== r.key) return;
        toast(t('reco.radio.choices', { title: r.title, n: others }), 9000, { label: t('reco.radio.choose'), onclick: openQueue });
    }
    const radioLanes = (tr) => (r) => { if (autoplay) autoplay.radio(tr, r).then((out) => radioChoices(r, out)).catch(() => {}); };
    // The page shown and those kept for a way back, told what may play now.
    const siftPages = () => {
        for (const el of [shown && shown.el, ...[...kept.values()].map((c) => c.el)]) {
            if (el && typeof el.kaonaSift === 'function') el.kaonaSift(radioMaker.keeps);
        }
    };
    const radio = {
        // The tray, Siri and the lock screen: the song, then its page of songs like it (similar-view.js), played at once.
        track: (tr) => playRadio(async () => {
            const { ids, key, title } = await similarList(tr, { library, kaona, recommender, feedback, known });
            const named = ids.filter((id) => String(id).startsWith('named:'));
            if (library.armNamed) named.forEach((id) => library.armNamed(id));
            // A phone's own list, screen locked, stops at a song still to look for: those come last there.
            const list = platform.mobile ? [...ids.filter((id) => !named.includes(id)), ...named] : ids;
            return { ids: list.length ? [tr.id, ...list.filter((id) => id !== tr.id)] : [], key, title };
        }, t('mobile.similar.wait')),
        // The song of a radio kept from before (« Radios »).
        seedOf: (id) => radioMaker.radioSeed(id),
        build: (tr, opts) => (library.offlineNow ? Promise.reject(new Error(t('app.radio.offline'))) : radioMaker.trackRadio(tr, opts)),
        play: (tr, r, { shuffle = false } = {}) => {
            if (!player || !r.ids.length) return;
            player.playTracks(r.ids, 0, r.key, r.title, shuffle ? { shuffle: true, random: true } : undefined);
            radioLanes(tr)(r);
        },
        saved: () => radioMaker.savedRadios(),
        forget: (id) => radioMaker.forgetRadio(id),
        playlist: (id) => playRadio(() => radioMaker.playlistRadio(id), t('app.radio.waitPlaylist')),
        // « Pas pour moi »: the song and its artist out of radios and discoveries (known.js).
        // On a song of a mix of the day it leaves that mix at once (Lucas, 13 nov.: « ça agirait
        // comme un bouton "supprimer du mix" »): the mix's page (shown, or kept for a back), Home's
        // covers, and what plays when that mix is the context: its songs to come, and the song
        // itself when it is the one playing (radio.js planNope). The mix kept for the day needs
        // nothing: it is sifted each time it is asked for (radio.js sift).
        // Asked by « Moins de titres comme ça » (feedback.js, above). `scope`: 'song', that song only; 'artist', the
        // artist made rare (known.js), what plays sifted the same way.
        nope: async (tr, scope = 'song', { quiet = false } = {}) => {
            await known.nope(tr, scope);
            if (!quiet) toast(t(scope === 'artist' ? 'app.radio.nopeArtist' : 'app.radio.nope', { title: tr.title, artist: tr.artist }), 3500);
            siftPages();
            if (player) {
                const plan = planNope(player.queue(), player.state(), tr, (id) => !radioMaker.keeps([id]).length);
                if (plan.dropNext.length && typeof player.dropUpcoming === 'function') player.dropUpcoming(plan.dropNext);
                for (const i of plan.dropQueue) player.removeFromQueue(i);
                if (plan.skip) player.next();
            }
            views.refreshMixCovers(library, radio);
        },
        // « Plus » or « moins de titres comme ça » taken back or changed: the song may come again.
        unnope: async (tr) => { if (await known.unnope(tr)) { siftPages(); views.refreshMixCovers(library, radio); } },
        daily: () => playRadio(() => radioMaker.dailyMix(), t('app.radio.waitDaily')),
        discover: () => playRadio(() => radioMaker.discoveries(), t('app.radio.waitDiscover')),
        peek: (kind) => radioMaker.peek(kind),
        // A mix made (or being made), for its page (mix-view.js).
        make: (kind, arg) => (kind === 'genre' ? radioMaker.genreMix(arg) : kind === 'artist' ? radioMaker.artistMix(arg) : kind === 'repeat' ? radioMaker.repeatMix() : kind === 'discover' ? radioMaker.discoveries() : kind === 'hour' ? radioMaker.hourMix() : radioMaker.dailyMix()),
        // The slot of the day (morning, afternoon, evening, night): Home's card and the mix's page.
        hourSlot: () => radioMaker.hourSlot(),
        // The mix kept on the device, at once (yesterday's while today's is made).
        quick: (kind) => radioMaker.quick(kind === 'discover' ? 'discover' : 'mix'),
        reroll: () => radioMaker.rerollDaily().then((r) => { views.refreshMixCovers(library, radio); return r; }),
    };
    // Smart downloads (offline-keep.js): the most played titles of the year
    // (Last.fm, found on the servers; else this device's own listens), once a
    // day, and today's mix.
    async function topTracks() {
        const day = new Date().toISOString().slice(0, 10);
        const memo = await db.settings.get('offline:topMemo', null).catch(() => null);
        if (memo && memo.day === day && Array.isArray(memo.ids)) return memo.ids;
        let ids = [];
        try {
            const s = kaona.isSignedIn() ? await kaona.lastfmStats({ period: '12month' }) : null;
            const items = ((s && s.tracks) || []).slice(0, 300).map((t) => ({ title: t.name, artist: t.artist }));
            if (items.length) ids = ((await library.matchNamed(items)) || []).map((r) => r && r.track && r.track.id).filter(Boolean);
        } catch { /* no Last.fm */ }
        if (ids.length < 50) {
            const count = new Map();
            for (const p of await library.recentPlays(5000).catch(() => [])) count.set(p.track.id, (count.get(p.track.id) || 0) + 1);
            ids = [...ids, ...[...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id)];
        }
        ids = [...new Set(ids)].slice(0, 200);
        await db.settings.set('offline:topMemo', { day, ids }).catch(() => {});
        return ids;
    }
    const offlineKeeper = createOfflineKeeper({
        library, db, toast, offlineIds: views.offlineIds, background: platform.backgroundDownloads || null,
        smart: { top: topTracks, mix: async () => ((await radioMaker.dailyMix().catch(() => null)) || {}).ids || [] },
    });
    const ctx = {
        radio, offlineKeeper, recent, themes, prepared,
        albumJournal: albumJournal.journal,
        get autoplay() { return autoplay; },
        dataUsage,
        book, recommender, feedback, known, discoverKit,
        // The screens' Spotify: the engine, or on the iPhone its Spotify app
        // (spotify-app.js), for « Lire sur Spotify » on a followed playlist.
        get spotify() { return iphoneSpotify ? spotifyAppScreens : spotify; },
        library, platform, kaona, db, go, toast, sleep, cross, setAccentFromCover, replace,
        // The profile's journal rows (« + Playlist », 20 Nov.).
        choosePlaylist,
        applyDesktopSettings: () => applyDesktopSettings(),
        get player() { return player; },
        rerender: () => { refreshHidden(); dataVer += 1; scheduleRender(0); },
        // Credits under an album's songs (views.js viewAlbum), « Prochainement » (Lucas, 13 Nov.).
        credits, upcoming,
        albumCredits: (album, tracks) => albumCreditsSection(album, tracks, { credits, go, platform }),
        // The iPhone: « Ouvrir un fichier audio… » (opened-files.js); null elsewhere.
        get openPassingFile() { return canOpenPassing() ? openPassingFile : null; },
        // « Ouvrir un fichier… » de l'ordinateur, sur la page Fichiers locaux (1er déc.) ; null ailleurs.
        get openFile() { return canOpenFile() ? openFilePicker : null; },
    };
    // The queue kept from the last time: its songs read again from their server (queue-fill.js).
    const drawQueue = () => { refreshQueueTab(); if (window.__kaonaFriends) window.__kaonaFriends.refreshQueue(); if (route.parts[0] === 'queue') scheduleRender(); };
    const queueFill = ctx.queueFill = createQueueFill({ known: (id) => !!library.getTrackSync(id) || !!(player && player.getTrack(id)), load: library.playerTrack, skip: serverSilentFor(library), onFound: drawQueue });
    const fillQueue = () => { if (player) { const q = player.queue(); queueFill.ask([...q.queue, ...q.next]); } };
    library.onChange((what) => { if (what === 'ready' || what === 'servers' || what === 'server-up' || what === 'server-heard') { if (what === 'server-up') queueFill.again(); fillQueue(); } });
    // The side bar's right-click on a playlist (« Modifier », « Radio »…) works from the first screen (20 Nov.).
    setPlaylistShell(ctx);
    // The moon of « En cours » too: in Kaolu Player the timer may change from the Video mode, with no tap here.
    sleep.onChange(() => { refreshQueueTab(); if (platform.mobile) { try { syncNowPlaying(); } catch { /* not set up yet */ } } if (route.parts[0] === 'queue' || route.parts[0] === 'settings') scheduleRender(); });

    function parseHash() {
        const raw = location.hash.replace(/^#/, '') || '/home';
        const [path, qs] = raw.split('?');
        const parts = path.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
        return { raw, path, parts, query: new URLSearchParams(qs || '') };
    }

    // A link opens its screen at the top; going back or switching tab
    // finds a screen where it was left (scrollMemory, per route).
    const scrollMemory = new Map();
    let freshNav = false;
    let inAppNavs = 0;
    let navDir = 1;      // the next screen comes from the right (1) or the left (-1: back)
    let pendingDir = 0;  // for render(): the phone's slide (mobile.css .page--fwd / --back)
    // A tab's root taken again (its tab tapped, Lucas, 8 nov.: « Bibliothèque »
    // from a playlist was slow): it slides in as a back and shows its kept
    // screen at once, though history moves forward (navDir stays 1).
    let slideBack = false;
    let pendingReuse = false; // for render(): a kept screen may stand in on a forward move
    // Back without waiting (Lucas, 7 nov.: « premium »): the screen left is
    // kept, as a native app keeps the screen under the one pushed, and a back
    // (the arrow, Android's button, the swipe from the left edge) shows it at
    // once, where it was. Kept only when whole (its rows all drawn, on screen
    // for more than a second), for ten minutes, while nothing changed since.
    const KEEPABLE = new Set(['home', 'library', 'albums', 'artists', 'album', 'artist', 'liked', 'recent', 'tracks', 'kaona-playlist', 'playlist', 'server-playlist', 'search', 'sc-artist', 'top', 'new']);
    const kept = new Map(); // raw → { el, at, ver }
    // One more at each change that alters a kept screen (likes, playlists,
    // sources, the library's content, language, hidden items: staleKind()).
    // Not at each listen, cover, scan step or network blip: on the phone they
    // came all the time, every kept screen was dropped and a back rebuilt it.
    let dataVer = 0;
    let shown = null;       // the screen on display: { raw, head, el, at }
    let gestureBack = false; // the edge swipe slid the screens itself (mobile.js)
    let navRender = false;   // the next render() follows a navigation (its outline may show)
    const trail = [];       // the screens a back goes through, the last one first out
    function keepShown() {
        if (!shown || !shown.el) return;
        kept.delete(shown.raw);
        if (!KEEPABLE.has(shown.head) || Date.now() - shown.at < 1000 || shown.el.querySelector('[data-partial]')) return;
        kept.set(shown.raw, { el: shown.el, head: shown.head, at: Date.now(), ver: dataVer });
        while (kept.size > 6) kept.delete(kept.keys().next().value);
    }
    // The phone in the background: the kept screens let go (a « Titres likés » of 3700 rows among them), the app
    // lighter while iOS weighs it (Lucas, 24 Nov.: the page started again after a while in the background).
    if (typeof document !== 'undefined' && typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) {
        document.addEventListener('visibilitychange', () => { if (document.hidden && kept.size) kept.clear(); });
    }
    function keptPage(raw) {
        const c = kept.get(raw);
        if (!c) return null;
        if (c.ver !== dataVer || Date.now() - c.at > 10 * 60 * 1000) { kept.delete(raw); return null; }
        return c;
    }
    // The kept screens of these kinds only (a listen: Home's and Écoutes récentes').
    function dropKept(heads) {
        for (const [raw, c] of kept) if (heads.includes(c.head)) kept.delete(raw);
    }
    const isTabRoot = (raw) => Object.values(TAB_ROOTS).includes(raw);
    // Where a back goes, and the screen kept for it (mobile.js draws it under the finger).
    function backTarget() {
        if (inAppNavs > 0 && history.length > 1) return trail[trail.length - 1] || null;
        return TAB_ROOTS[tabOf(route)] || '/home';
    }
    function canBack() {
        if (inAppNavs > 0 && history.length > 1) return true;
        return (TAB_ROOTS[tabOf(route)] || '/home') !== route.raw;
    }
    function peekBack() {
        const raw = backTarget();
        const c = raw ? keptPage(raw) : null;
        return c ? { el: c.el, scroll: scrollMemory.get(raw) || 0 } : null;
    }
    function go(path, { restore = false } = {}) {
        setMenu(false);
        freshNav = !restore;
        location.hash = '#' + path;
    }
    // A tab's root (its screen kept): at once, sliding in as a back.
    function goTabRoot(path) {
        if (keptPage(path)) slideBack = true;
        go(path, { restore: true });
    }
    // Back: the previous screen of the app, or the root of the current tab
    // when the app was opened on this screen.
    function back({ gesture = false } = {}) {
        navDir = -1;
        gestureBack = gesture === true;
        if (inAppNavs > 0 && history.length > 1) { inAppNavs -= 2; history.back(); return; }
        go(TAB_ROOTS[tabOf(route)] || '/home');
    }
    // Android's back button, once nothing is open on top (mobile.js): the
    // previous screen, then the Home tab; false on Home (the app goes behind).
    function systemBack() {
        const head = route.parts[0] || 'home';
        if (!(head in TAB_ROOTS)) { back(); return true; }
        if (head !== 'home') { go('/home'); return true; }
        return false;
    }

    // Narrow screens: the sidebar is a drawer behind the top bar's menu button;
    // any navigation closes it, so does a tap outside.
    function setMenu(open) {
        if (root) root.classList.toggle('is-menu-open', !!open);
    }
    // The top bar of a phone. On the root of a tab: the orb (it opens the
    // account panel), then on Home what to show (everything, playlists,
    // albums, artists), elsewhere the tab's name.
    const TAB_NAMES = () => ({ search: t('common.search'), library: t('common.library'), discover: t('common.discover'), settings: t('common.settings') });
    const HOME_KINDS = views.homeKinds;
    // Home on its carousel (views.js homeHasHero): no bar over it. Said by the
    // page once it shows (render), foreseen before that (the outline's shape).
    let heroShown = null; // { raw, on }
    const heroTop = () => (heroShown && heroShown.raw === route.raw ? heroShown.on : (route.parts[0] || 'home') === 'home' && views.homeHasHero({ platform, library }, route.query.get('k') || ''));
    // Deeper: a back arrow and the screen's title, shown once the page's own
    // title has scrolled away.
    let topTitle = null;
    function renderTopbar() {
        if (!topbar) return;
        clear(topbar);
        const head = route.parts[0] || 'home';
        const isRoot = head in TAB_ROOTS;
        topbar.classList.toggle('is-deep', !isRoot);
        document.body.classList.toggle('is-deep-page', !isRoot);
        document.body.dataset.tab = isRoot ? head : '';
        document.body.classList.toggle('is-offline', !!library.offlineNow);
        const offPill = () => (library.offlineNow ? h('button', { class: 'off-pill', 'aria-label': t('app.offline.more'), onclick: () => {
            haptic();
            const chosen = library.offlineMode === 'on';
            openActionSheet({
                cover: null, title: t('common.offline'),
                sub: chosen ? t('app.offline.chosen') : t('app.offline.noNetwork'),
                items: [
                    chosen ? { icon: '↻', label: t('app.offline.goOnline'), onclick: async () => { await library.setOfflineMode('auto'); toast(library.offlineNow ? t('app.offline.stillOffline') : t('app.offline.backOnline')); } } : null,
                    { icon: '⤓', label: t('app.offline.downloaded'), onclick: () => go('/offline') },
                ].filter(Boolean),
            });
        } }, t('common.offline')) : null);
        // Home on its carousel: a bare bar (mobile.css), only « Musique | Vidéo »
        // under the clock, as in Kaona Video; the chips are under the carousel.
        // An empty library (views.homeIsEmpty): the same bare bar, its chips would filter nothing.
        const emptyHome = isRoot && head === 'home' && !route.query.get('k') && views.homeIsEmpty({ platform, library });
        const bare = isRoot && head === 'home' && (heroTop() || emptyHome);
        topbar.classList.toggle('is-bare', bare);
        topbar.classList.toggle('is-empty-home', !!(bare && emptyHome && !heroTop()));
        if (bare) {
            topTitle = null;
            // On a phone only: a computer's narrow window has it in its sidebar.
            topbar.append(...[platform.mobile && appSwitch && appSwitch.control()].filter(Boolean));
            // His avatar at the left, on the line of « Musique | Vidéo » (Lucas, 21 nov.): his Kaona profile; signed
            // out, the same round with a person in it, to the profile page and its « Se connecter » (24 nov.).
            const av = profileAvatar() || signedOutAvatar();
            if (av) topbar.append(av);
            return;
        }
        if (isRoot) {
            topTitle = null;
            const kind = head === 'home' ? route.query.get('k') || '' : '';
            topbar.append(
                // A phone has its « Réglages » tab (Lucas, 12 nov.): the orb and its
                // panel stay for a computer's narrow window, which has no such tab.
                ...(platform.mobile ? [] : [h('button', { class: 'orb-btn', 'aria-label': t('app.account.settings'), onclick: () => { haptic(); setMenu(!(root && root.classList.contains('is-menu-open'))); } })]),
                ...[offPill()].filter(Boolean),
                head === 'home'
                    ? h('div', { class: 'top-chips', role: 'tablist' }, HOME_KINDS().map(([k, label]) => h('button', {
                        class: 'chip' + (kind === k ? ' is-on' : ''), role: 'tab', 'aria-selected': String(kind === k),
                        onclick: () => { haptic(); go(k ? '/home?k=' + k : '/home'); },
                    }, label)))
                    : head === 'library'
                        ? h('div', { class: 'top-lib' }, h('div', { class: 'greeting' }, TAB_NAMES().library),
                            h('div', { class: 'top-chips' }, HOME_KINDS().slice(1).map(([k, label]) => {
                                const on = route.query.get('f') === k;
                                return h('button', { class: 'chip' + (on ? ' is-on' : ''), onclick: () => { haptic(); go(on ? '/library' : '/library?f=' + k); } }, label);
                            }), ...libraryPlaces()))
                        : head === 'search'
                            // « Recherche » then its field on the same line (seatTopField).
                            ? h('div', { class: 'top-search' }, h('div', { class: 'greeting' }, TAB_NAMES().search), h('div', { class: 'top-field' }))
                            : h('div', { class: 'greeting' }, TAB_NAMES()[head] || ''),
                ...[(head === 'home' || head === 'settings') && phoneInbox()].filter(Boolean));
            // The bar drawn again under the same screen (offline or back online): its field again.
            if (shown && shown.raw === route.raw) seatTopField(shown.el);
            return;
        }
        const arrow = h('button', { class: 'back-btn', 'aria-label': t('common.back'), onclick: back });
        arrow.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
        topTitle = h('div', { class: 'top-title' }, currentTitle());
        topbar.append(arrow, topTitle, ...[offPill()].filter(Boolean));
    }
    // A phone's way to his Kaona profile (profile-view.js, Lucas 21 nov.: « aucun moyen d'accéder à mon profil »): his
    // round picture at the top left of the home's bare bar; his letter without one. Signed in to Kaolu Account only.
    function profileAvatar() {
        if (!platform.mobile || !kaona || typeof kaona.isSignedIn !== 'function' || !kaona.isSignedIn()) return null;
        const me = typeof kaona.me === 'function' ? kaona.me() || {} : {};
        const handle = String(me.handle || me.email || '?');
        let url = '';
        try { url = localStorage.getItem('kaona:profileAvatar') || ''; } catch { /* no storage */ }
        if (!url && me.avatar && /^(https:|data:image\/)/.test(me.avatar)) url = me.avatar;
        const letter = h('span', { class: 'top-avatar__letter' }, handle.charAt(0).toUpperCase());
        const b = h('button', { type: 'button', class: 'top-avatar', 'aria-label': t('profile.openMine'), title: t('profile.openMine'), onclick: () => { haptic(); go('/profile'); } }, letter);
        if (url && /^(https:|data:image\/|blob:)/.test(url)) {
            const img = h('img', { src: url, alt: '', referrerpolicy: 'no-referrer', decoding: 'async' });
            img.onerror = () => img.remove();
            b.append(img);
        }
        return b;
    }
    function signedOutAvatar() {
        if (!platform.mobile) return null;
        const b = h('button', { type: 'button', class: 'top-avatar top-avatar--out', 'aria-label': t('profile.signIn'), title: t('profile.signIn'), onclick: () => { haptic(); go('/profile'); } });
        b.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5c1.4-3.4 4-5 7-5s5.6 1.6 7 5"/></svg>';
        return b;
    }
    // A phone's Bibliothèque (Lucas, 21 nov.: « une pastille en plus à côté de Artistes pour Radio… et Hub »): two chips
    // that lead to those pages, the rest of the list without scrolling all the way down.
    function libraryPlaces() {
        if (!platform.mobile) return [];
        return [['/live', t('live.title')], ['/profile?tab=friends', t('profile.tab.friends')]].map(([to, label]) => h('button', { class: 'chip chip--go', onclick: () => { haptic(); go(to); } }, label));
    }
    // Messages on a phone (inbox.js, Lucas 21 nov.): the inbox's button at the right of the Réglages tab's top bar
    // (and of the home's when it has one: the carousel's bare bar keeps « Musique | Vidéo » alone), with
    // its number of unread messages; one button, moved from one drawing of the bar to the next. Only signed in
    // to a real kaona-api (the demo has nobody to write to).
    let phoneInboxBtn = null;
    function phoneInbox() {
        const box = platform.mobile ? window.__kaonaInbox : null;
        if (!box || !kaona || kaona.kind === 'mock' || typeof kaona.isSignedIn !== 'function' || !kaona.isSignedIn()) return null;
        if (!phoneInboxBtn) { phoneInboxBtn = box.button(); phoneInboxBtn.classList.add('kinbox__btn--phone'); }
        return phoneInboxBtn;
    }
    // The search field on the top bar's line, at the right of « Recherche » (Lucas, 13 nov.:
    // « la barre de recherche pourrait être à droite du mot recherche »). It stays the page's
    // own field (views.js viewSearch: its text, its debounce, its clear button): only its seat
    // changes, so a kept page finds it again, and a window made wide (no top bar) has it back
    // in the page. Moved, a field loses the focus: given back.
    const topbarShown = window.matchMedia('(max-width: 860px)');
    function seatTopField(view) {
        const f = view && view.kaonaTopField;
        if (!f) return;
        const slot = topbarShown.matches && topbar ? topbar.querySelector('.top-field') : null;
        const seat = slot || f.home;
        if (f.el.parentNode === seat) return;
        const focused = document.activeElement === f.input;
        seat.replaceChildren(f.el);
        if (focused) { try { f.input.focus({ preventScroll: true }); } catch { /* gone */ } }
    }
    topbarShown.addEventListener('change', () => { if (shown) seatTopField(shown.el); });
    const currentTitle = () => { const t = main.querySelector('.page h1, .page h2'); return t ? t.textContent : ''; };
    // From where the bar counts as over a scrolled page: a deeper screen once
    // its title is gone, Home's carousel a little later (as Kaona Video's veil).
    const scrolledAt = () => (topbar.classList.contains('is-deep') ? 56 : topbar.classList.contains('is-bare') ? 12 : 4);
    // Deeper screens: once the page's own title is gone; a tab's root: as soon
    // as the page moves under the bar (its glass shows then).
    main.addEventListener('scroll', () => { if (topbar) topbar.classList.toggle('is-scrolled', main.scrollTop > scrolledAt()); }, { passive: true });
    // The bar floats over a tab's page on a phone (mobile.css): the page starts
    // under it, by its height, which changes with its chips and the notch.
    if (topbar && typeof ResizeObserver === 'function') {
        new ResizeObserver(() => { document.documentElement.style.setProperty('--k-top-h', topbar.offsetHeight + 'px'); }).observe(topbar);
    }

    // The tab bar of a phone, under the player: four places, like a streaming
    // app, then « Réglages » at the right (Lucas, 12 nov., as Kaona Video's: it
    // takes the place of the orb). Every screen of the library belongs to the
    // Library tab.
    const TAB_ICONS = {
        home: '<path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
        library: '<path d="M4 3v18M9 3v18M14 4l6 16"/>',
        discover: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
        settings: iconPath('settings'),
    };
    const LIBRARY_ROUTES = new Set(['missing', 'library', 'albums', 'album', 'artists', 'artist', 'tracks', 'liked', 'recent', 'queue', 'playlist', 'stats', 'radio', 'radios', 'history', 'journal', 'concerts']);
    // Opened from the library's row on a phone (views.js viewLibrary).
    if (platform.mobile) for (const r of ['new', 'upcoming']) LIBRARY_ROUTES.add(r);
    // The sources are reached from Réglages: its tab's.
    const SETTINGS_ROUTES = new Set(['settings', 'sources']);
    const TAB_ROOTS = { home: '/home', search: '/search', library: '/library', discover: '/discover', settings: '/settings' };
    // The last screen of each tab: a tab brings back where it was left.
    const lastOfTab = {};
    function tabOf(r) {
        const head = r.parts[0] || 'home';
        if (head === 'home' || head === 'search' || head === 'discover') return head;
        if (head === 'friends') return 'discover';
        if (SETTINGS_ROUTES.has(head)) return 'settings';
        return LIBRARY_ROUTES.has(head) ? 'library' : '';
    }
    const NATIVE_TAB_SYMBOLS = {
        home: 'house',
        search: 'magnifyingglass',
        library: 'books.vertical',
        discover: 'safari',
        settings: 'gearshape',
    };
    const isFullPlayerOpen = () => !!document.querySelector('.mp-npfs.is-on, .k-rnp.is-on');
    // A sheet of actions, a dialog or a question over the page: the iPhone's own tab bar is drawn
    // above the web view and hid the sheet's last lines (Lucas, 13 nov.: « l'information est
    // masquée par la pilule en bas »). It leaves while one is open, as under any iOS sheet.
    const isSheetOpen = () => !!document.querySelector('.asheet-wrap.is-on, .pset-sheet-wrap.is-on, dialog[open], .ask-veil');
    // Inside Kaolu Player (the shell above this frame, found as host-tauri.js finds it). The native
    // bar and what it changes for the tabs are the player's alone: Kaona Music on its own keeps its
    // tabs exactly as they were.
    const inPlayer = (() => { try { return window.parent !== window && !!window.parent.kaonaPlayer; } catch { return false; } })();
    // Réglages (the cog, the phone's tab, the account's menu, Ctrl+K…) opens Kaolu Player's « Général » first,
    // through the shell so its rubrics follow; Kaona Music alone has no rubrics and opens its settings.
    function openGeneralSettings() {
        if (inPlayer) {
            try {
                const shell = window.parent.kaonaPlayer;
                if (shell && typeof shell.openSettings === 'function') { setMenu(false); freshNav = true; shell.openSettings('general'); return; }
            } catch { /* the shell is gone */ }
            go('/settings?tab=general');
            return;
        }
        go('/settings');
    }
    function selectTab(key, path = TAB_ROOTS[key]) {
        if (!path) return;
        const current = tabOf(route);
        // Réglages opened from Kaona Video: the other tabs lead back to it.
        if (inPlayer && current === 'settings' && key !== 'settings') {
            try {
                const shell = window.parent.kaonaPlayer;
                if (shell && typeof shell.leaveSettingsFor === 'function' && shell.leaveSettingsFor(key)) return;
            } catch { /* the shell is gone */ }
        }
        if (inPlayer && isFullPlayerOpen() && player && typeof player.closeFullscreen === 'function') player.closeFullscreen();
        // In the player, Réglages opens on « Général », at the top. Alone, a tab comes back where it was left,
        // Réglages like the others.
        if (inPlayer && key === 'settings' && route.raw !== '/settings?tab=general') { openGeneralSettings(); return; }
        if (inPlayer && key === 'settings') { main.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        if (current !== key) {
            go(lastOfTab[key] || path, { restore: true });
            return;
        }
        if (route.raw !== path) goTabRoot(path);
        else main.scrollTo({ top: 0, behavior: 'smooth' });
    }
    function pushNativeTabs() {
        const handler = typeof window !== 'undefined' && window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.kaona;
        if (!inPlayer || !platform.mobile || platform.os !== 'ios' || !handler) return;
        document.documentElement.classList.add('has-native-tabbar');
        const current = tabOf(route);
        try {
            handler.postMessage({
                type: 'tabbar',
                mode: 'music',
                active: current,
                visible: !isFullPlayerOpen(),
                // Hidden without giving its room back (KaonaBridge.m): the page under the sheet does not move.
                covered: isSheetOpen(),
                tabs: [
                    { id: 'home', label: t('common.home'), symbol: NATIVE_TAB_SYMBOLS.home },
                    { id: 'search', label: t('common.search'), symbol: NATIVE_TAB_SYMBOLS.search },
                    { id: 'library', label: t('common.library'), symbol: NATIVE_TAB_SYMBOLS.library },
                    { id: 'discover', label: t('common.discover'), symbol: NATIVE_TAB_SYMBOLS.discover },
                    { id: 'settings', label: t('common.settings'), symbol: NATIVE_TAB_SYMBOLS.settings },
                ],
            });
        } catch { /* bridge unavailable */ }
    }
    function renderTabs() {
        pushNativeTabs();
        if (!tabbar) return;
        clear(tabbar);
        const current = tabOf(route);
        for (const [key, label, path] of [['home', t('common.home'), '/home'], ['search', t('common.search'), '/search'], ['library', t('common.library'), '/library'], ['discover', t('common.discover'), '/discover'], ['settings', t('common.settings'), '/settings']]) {
            // The active tab again: back to its root, then to the top.
            const onclick = () => {
                haptic();
                selectTab(key, path);
            };
            const btn = h('button', { class: 'tab' + (current === key ? ' is-active' : ''), 'aria-current': current === key ? 'page' : null, onclick });
            btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TAB_ICONS[key]}</svg>`;
            btn.append(h('span', { class: 'tab__label' }, label));
            tabbar.append(btn);
        }
    }
    if (inPlayer && platform.mobile && platform.os === 'ios') {
        window.addEventListener('kaona-native', (ev) => {
            const d = ev && ev.detail;
            if (!d || typeof d !== 'object') return;
            if (d.type === 'ready') pushNativeTabs();
            else if (d.type === 'tabbar-height' && typeof d.height === 'number') {
                document.documentElement.style.setProperty('--native-tabbar-h', Math.round(d.height) + 'px');
            } else if (d.type === 'tab' && (!d.mode || d.mode === 'music') && d.id) {
                selectTab(d.id);
            }
        });
        if (typeof MutationObserver === 'function' && document.body) {
            // One look per burst of changes (a list that fills changes hundreds of nodes).
            const barState = () => (isFullPlayerOpen() ? 'f' : '') + (isSheetOpen() ? 's' : '');
            let lastBar = barState();
            let barQueued = false;
            new MutationObserver(() => {
                if (barQueued) return;
                barQueued = true;
                Promise.resolve().then(() => {
                    barQueued = false;
                    const now = barState();
                    if (now === lastBar) return;
                    lastBar = now;
                    pushNativeTabs();
                });
            }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'open'] });
        }
    }
    // Inside Kaolu Player: the shell's pill leaves when something covers this page (overlay-signal.js).
    // Asked of the frame itself, not of `inPlayer`: this page can start before the shell's module.
    if ((() => { try { return window.parent !== window; } catch { return false; } })()) watchCover({ shell: () => { try { return window.parent.kaonaPlayer || null; } catch { return null; } } });
    // Inside Kaolu Player: tell the shell whenever Music's servers, account or theme change so Video stays in sync.
    try {
        const parentShell = window.parent !== window ? window.parent.kaonaPlayer : null;
        if (parentShell && typeof parentShell.notifySync === 'function') {
            library.onChange((what) => {
                if (!what || what === 'ready' || what === 'albums' || what === 'account-sources' || what === 'servers') {
                    parentShell.notifySync('music');
                }
            });
            if (themes && typeof themes.onChange === 'function') {
                themes.onChange(() => parentShell.notifySync('music'));
            }
        }
        // The shell's own words (« Musique | Vidéo », the rubrics, « Signaler un bug ») are shown in
        // the language shown here: said at start and at each change. i18n.js's onLangChange hears
        // Réglages › Langue, the account's settings and iOS's Réglages (ios-lang.js) alike.
        if (parentShell && typeof parentShell.setLanguage === 'function') {
            parentShell.setLanguage(getLang());
            onLangChange((code) => { try { parentShell.setLanguage(code); } catch { /* the shell is gone */ } });
        }
    } catch { /* standalone */ }
    if (scrim) scrim.addEventListener('click', () => setMenu(false));
    renderTopbar();
    renderTabs();

    // `action` { label, onclick }: a button in it (a song's radio: « Choisir »).
    function toast(message, ms = 2600, action = null) {
        if (toastEl) toastEl.remove();
        const el = action
            ? h('div', { class: 'toast toast--act', role: 'status' }, h('span', null, message),
                h('button', { type: 'button', class: 'toast__act', onclick: () => { el.remove(); if (el === toastEl) toastEl = null; action.onclick(); } }, action.label))
            : h('div', { class: 'toast', role: 'status' }, message);
        toastEl = el;
        document.body.append(el);
        setTimeout(() => { if (el === toastEl) { el.remove(); toastEl = null; } else el.remove(); }, ms);
    }
    // The queue (its chips), the « now playing » screen closed first; on a
    // phone it is that screen's own tab (mobile.js).
    function openQueue() {
        if (openQueueTab()) return;
        if (player && typeof player.closeFullscreen === 'function') player.closeFullscreen();
        go('/queue');
    }
    // « Voir les scores des sources »: Statistiques, at its table (views.js recoScores).
    function openRecoScores() {
        if (player && typeof player.closeFullscreen === 'function') player.closeFullscreen();
        go('/stats');
        let tries = 0;
        const reach = () => {
            const el = main.querySelector('.reco-scores');
            if (!el) { if (++tries < 20) setTimeout(reach, 150); return; }
            el.scrollIntoView({ block: 'start', behavior: 'smooth' });
            keepAt(el);
        };
        setTimeout(reach, 150);
    }
    // What loads above the table (the Last.fm tab's statistics, a request)
    // pushes it down: reached again each time it moves, until Lucas scrolls
    // himself, leaves the page or a few seconds pass.
    function keepAt(el) {
        if (typeof ResizeObserver !== 'function' || !el.parentElement) return;
        let top = el.offsetTop;
        const ro = new ResizeObserver(() => {
            if (!el.isConnected) { stop(); return; }
            if (el.offsetTop === top) return;
            top = el.offsetTop;
            el.scrollIntoView({ block: 'start' });
        });
        const HIS = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
        const timer = setTimeout(() => stop(), 8000);
        function stop() {
            ro.disconnect();
            clearTimeout(timer);
            for (const ev of HIS) window.removeEventListener(ev, stop, true);
        }
        for (const ev of HIS) window.addEventListener(ev, stop, true);
        ro.observe(el.parentElement);
    }

    async function routeView(r) {
        const [head, arg] = r.parts;
        switch (head) {
            case 'album': return views.viewAlbum(arg, ctx);
            // A song's page, a discography's release (18 Nov.).
            case 'track': return views.viewTrack(arg, ctx);
            case 'release': return views.viewRelease(arg, ctx);
            case 'albums': return views.viewAlbums(ctx);
            case 'library': return views.viewLibrary(ctx);
            case 'friends':
            case 'discover': return r.query.get('v') === '1' ? viewDiscover(ctx) : viewDiscoverPage(ctx, r.query);
            case 'artists': return views.viewArtists(ctx);
            case 'artist': return views.viewArtist(arg, ctx);
            case 'tracks': return arg === 'duplicates' ? views.viewLocalDuplicates(ctx) : views.viewTracks(ctx);
            // « Titres likés »: every platform's likes in one Kaona playlist (Lucas, 5 nov.).
            case 'liked': case 'kaona-playlist': return views.viewKaonaPlaylist(ctx);
            // Récents became Historique, by day (history-view.js); #/journal: the albums rated.
            // One Journal (Lucas, 18 Nov.): the listens, the albums rated, the albums liked (journal-tabs.js).
            case 'recent': case 'history': return viewJournal(ctx, 'listens');
            case 'journal': return viewJournal(ctx, arg === 'liked' ? 'liked' : 'rated');
            case 'search': return views.viewSearch(r.query.get('q') || '', ctx);
            // A film's soundtrack, asked from Kaolu Player's Video mode (soundtrack-view.js).
            case 'soundtrack': return viewSoundtrack({ title: r.query.get('title') || '', year: r.query.get('year') || '' }, ctx);
            case 'queue': return views.viewQueue(ctx);
            case 'sources': return views.viewSources(ctx);
            case 'settings': return views.viewSettings(ctx, r.query);
            case 'login': return viewLogin(r.query.get('token'));
            case 'playlist': return views.viewPlaylist(arg, ctx);
            case 'server-playlist': return views.viewServerPlaylist(arg, ctx);
            case 'stats': return views.viewStats(ctx);
            // « Comparer les recommandations » (a test page): each source's and each AI's picks side by side.
            // Digging: Lucas's MyDiscover, the site's page in a webview of its
            // own, opened on what the route picks (#/mydiscover: its root).
            case 'mydiscover':
            case 'digging':
                if (!canMyDiscover(platform, kaona)) return views.viewHome(ctx);
                refreshDigging();
                {
                    // A Kaona playlist: the list Kaona makes of it; anything else stops its searches.
                    const sel = diggingSelectOf(r.parts);
                    if (sel.kind !== 'kaona-ref') diggingKaona.close();
                    // His Kaona playlists as the first tiles of the page's grid (Lucas, 27 Nov.), sent when they change.
                    return viewMyDiscover({ platform, main, select: sel.kind === 'kaona-ref' ? diggingKaona.open(sel.ref) : sel, lists: diggingTiles() });
                }
            case 'top': return viewTopLastfm(ctx);
            case 'concerts': return viewConcerts({ concerts, platform, toast, go });
            // The live radios (live-view.js, Lucas, 21 Nov.).
            case 'live': return viewLive({ radios: liveRadios, toast, first: platform.mobile ? views.radioShelfSection(ctx) : null });
            case 'offline': return views.viewOffline(ctx);
            case 'missing': return viewMissing(ctx);
            // #/mix/genre/<family>: a genre's mix (« Pour toi », genre-mixes.js).
            case 'mix': return viewMix(arg === 'genre' || arg === 'artist' ? arg + ':' + decodeURIComponent(r.parts[2] || '') : arg, ctx);
            // The Kaolu Player profile (profile-view.js): his own, or someone's (#/u/<handle>).
            case 'profile': return viewProfile('', ctx);
            case 'u': return viewProfile(decodeURIComponent(arg || ''), ctx);
            case 'radio': return viewRadio(arg, ctx);
            case 'radios': return viewRadios(ctx);
            // « Trouver des titres similaires », from a song's menu (similar-view.js).
            case 'similar': return viewSimilar(arg, ctx);
            case 'sc-artist': return viewScArtist(arg, ctx);
            // A Blend starts only from someone's profile (20 Nov.); #/blend lists his, #/blend?id=<id> one (social.js).
            case 'blend': return views.viewBlend(ctx);
            // The former Hub (an old link): its members, his Blends and his friends are in the profile's Friends tab.
            case 'hub': setTimeout(() => location.replace('#/profile?tab=friends'), 0); return h('div', { class: 'page' });
            case 'lastfm': return viewLastfmProfile(decodeURIComponent(arg || ''), ctx);
            case 'new': return viewReleases(ctx);
            // « Prochainement » (upcoming-view.js) and a person's credits (credits-view.js).
            case 'upcoming': return viewUpcoming(ctx);
            case 'person': return viewPerson(arg || '', ctx, r.query).then((page) => {
                // Tout le travail de la personne chez MusicBrainz, au-delà de la bibliothèque (music-links-view.js).
                const mb = r.query && typeof r.query.get === 'function' ? r.query.get('mb') : '';
                const more = personWorksSection(mb, arg || '', linksDeps);
                if (more && page) page.append(more);
                return page;
            });
            case 'devices': return viewDevices(ctx);
            // A playlist shared with someone of a conversation (lot 5, shared-playlist-view.js).
            case 'shared': return viewShared(arg || '', ctx);
            default: return views.viewHome(ctx);
        }
    }

    // #/login?token=… is the link of the sign-in e-mail. The token is used once,
    // then the route moves on so a reload does not try it again. Asked before the account changes and before
    // anything of this device goes to it (login-link.js).
    // The questions are asked over Settings (the render is not held while they wait).
    function viewLogin(token) {
        if (token) loginLink(token);
        go('/settings?tab=general');
        return h('div', { class: 'view' });
    }
    async function loginLink(token) {
        const ask = (key, vars) => askConfirm(t('app.login.' + key, vars), {
            ok: t(key === 'replace' ? 'app.login.replaceOk' : 'app.login.isYouOk'),
            cancel: t(key === 'replace' ? 'common.cancel' : 'app.login.notYou'),
            careful: true,
            timeoutMs: ASK_MS,
        });
        try {
            const r = await loginLinkFlow({
                token, kaona, ask, device: views.deviceName(platform),
                afterSignIn: () => {
                    library.syncPending().catch(() => {});
                    library.syncSources({ push: true }).catch(() => {});
                },
            });
            if (r.signedIn) toast(t('app.login.signedIn'));
            else if (r.refused) toast(t('app.login.signedOut'), 5000);
            // Settings was drawn while asked: drawn again with the account as it now is.
            if (r.signedIn) { dataVer += 1; scheduleRender(0); }
        } catch (e) { toast(t('app.login.refused', { msg: e.message || e }), 5000); }
    }

    let renderSeq = 0;
    let pendingScroll = null;
    // A screen drawn again whose list is still filling (data-partial): on the page but out of sight (laid
    // out at the width of the one shown, so its rows are measured; fixed, no height: no scroll bar), until
    // it reaches the place scrolled to (or is whole, or for 3 s at most): a heart given at the top of the
    // list is not held up. False when another render came since.
    async function fillOutOfSight(view, alive) {
        const was = view.getAttribute('style');
        for (const [k, v] of [['position', 'fixed'], ['top', '0'], ['left', '0'], ['width', main.clientWidth + 'px'], ['height', '0'], ['overflow', 'hidden'], ['visibility', 'hidden'], ['pointer-events', 'none']]) view.style.setProperty(k, v);
        view.setAttribute('aria-hidden', 'true');
        main.append(view);
        const until = Date.now() + 3000;
        const short = () => view.querySelector('[data-partial]') && view.scrollHeight < main.scrollTop + main.clientHeight + 400;
        while (alive() && short() && Date.now() < until) await new Promise((res) => setTimeout(res, 30));
        if (was == null) view.removeAttribute('style'); else view.setAttribute('style', was);
        view.removeAttribute('aria-hidden');
        if (!alive()) { view.remove(); return false; }
        return true;
    }
    async function render() {
        // A computer has no queue page: « /queue » opens the right panel on its queue tab and leaves the page.
        if (route.parts[0] === 'queue' && !platform.mobile && window.__kaonaFriends) {
            window.__kaonaFriends.toggle(true, 'queue');
            if (history.length > 1) history.back(); else location.replace('#/home');
            return;
        }
        const mine = ++renderSeq;
        const r = route;
        const t0 = sinceStart();
        let view;
        // A back, or a tab's root / a tab's last screen taken again: the kept
        // screen, as it was left (no rebuild, no outline).
        const back = pendingDir < 0 || pendingReuse ? keptPage(r.raw) : null;
        pendingReuse = false;
        const nav = navRender;
        navRender = false;
        let outlined = false;
        kept.delete(r.raw); // shown now: kept again when it is left
        // Réglages' rubrics on the sheet are one page: only what is under its tabs changes.
        const rubrics = !back && shown && shown.head === 'settings' && r.parts[0] === 'settings' && shown.el && shown.el.isConnected && shown.el.classList.contains('page--sheet') ? shown.el : null;
        if (back) view = back.el;
        else {
            // A screen slow to build: its outline at once, sliding in (skeleton.js).
            const slow = nav && !gestureBack && !rubrics ? setTimeout(() => {
                if (mine !== renderSeq) return;
                const sk = skeletonPage(r.parts[0] || 'home', { hero: !!(topbar && topbar.classList.contains('is-bare') && !topbar.classList.contains('is-empty-home')) });
                if (pendingDir && platform.mobile) sk.classList.add(pendingDir < 0 ? 'page--back' : 'page--fwd');
                clear(main);
                main.append(sk);
                main.scrollTop = 0;
                outlined = true;
            }, 140) : 0;
            try {
                view = await routeView(r);
            } catch (e) {
                console.error(e);
                view = h('div', { class: 'empty' }, h('strong', null, t('app.pageCrashed')), String(e.message || e));
            }
            clearTimeout(slow);
        }
        if (mine !== renderSeq) return;
        if (rubrics && view && view.classList && view.classList.contains('page--sheet')) {
            const top = shown.raw === r.raw ? main.scrollTop : 0;
            if (views.swapRubric(rubrics, view)) {
                pendingDir = 0; pendingScroll = null; gestureBack = false;
                try { enhanceView(rubrics); } catch { /* a page drawn without them */ }
                main.scrollTop = top;
                if (topbar) topbar.classList.toggle('is-scrolled', top > scrolledAt());
                shown = { raw: r.raw, head: 'settings', el: rubrics, at: Date.now() };
                window.dispatchEvent(new CustomEvent('kaona:page', { detail: { raw: r.raw, kept: false } }));
                return;
            }
        }
        // The screen on display drawn again (a like read from Spotify): a long list
        // (« Titres likés », thousands of songs) draws its rows a batch at a time (views.js fillLater), so put in
        // at once it is too short for the place he had scrolled to and the page jumped up. It fills out of
        // sight first, behind the one shown, then takes its place at the same place.
        if (!back && !nav && shown && shown.raw === r.raw && main.scrollTop > main.clientHeight && view && view.querySelector && view.querySelector('[data-partial]')) {
            if (!(await fillOutOfSight(view, () => mine === renderSeq))) return;
        }
        const scrollTop = main.scrollTop;
        // Another screen: MyDiscover's webview steps aside.
        // Another screen, or Home standing in for it (the Kaolu Account gone): the webview steps aside.
        if (!((r.parts[0] === 'mydiscover' || r.parts[0] === 'digging') && canMyDiscover(platform, kaona))) { hideMyDiscover(platform); diggingKaona.close(); }
        clear(main);
        if (view && view.classList) view.classList.remove('page--fwd', 'page--back', 'page--fade');
        // The edge swipe already slid them: a screen not kept only fades in.
        if (gestureBack || outlined) { if (!back && view && view.classList) view.classList.add('page--fade'); }
        else if (pendingDir && platform.mobile && view && view.classList) view.classList.add(pendingDir < 0 ? 'page--back' : 'page--fwd');
        pendingDir = 0;
        gestureBack = false;
        main.append(view);
        // Kaona Kit 1.2.0: the page's switches and tab rows (kit-gestures.js).
        try { enhanceView(view); } catch { /* a page drawn without them */ }
        if (!back) slowNote('écran ' + (r.raw || '/home'), t0);
        seatTopField(view);
        // Home with its carousel or without (offline, an empty library): the bar follows.
        const hero = !!(view && view.classList && view.classList.contains('has-hero'));
        const foreseen = !!(topbar && topbar.classList.contains('is-bare') && !topbar.classList.contains('is-empty-home'));
        heroShown = { raw: r.raw, on: hero };
        if (r.raw === route.raw && hero !== foreseen) renderTopbar();
        if (pendingScroll != null) { main.scrollTop = pendingScroll; pendingScroll = null; } else if (r.raw === route.raw) main.scrollTop = scrollTop;
        if (topbar) topbar.classList.toggle('is-scrolled', main.scrollTop > scrolledAt());
        if (topTitle) topTitle.textContent = currentTitle();
        markPlaying();
        shown = { raw: r.raw, head: r.parts[0] || 'home', el: view, at: Date.now() };
        window.dispatchEvent(new CustomEvent('kaona:page', { detail: { raw: r.raw, kept: !!back } }));
    }

    // The current screen again. It is never in `kept` (keepShown takes it out
    // when it is left), so repainting it alone leaves the kept ones valid:
    // whoever changes data a kept screen shows bumps dataVer itself.
    // « Titres likés » on screen (#/liked, or #/kaona-playlist its other name).
    const likesShown = () => route.parts[0] === 'liked' || route.parts[0] === 'kaona-playlist';
    function scheduleRender(delay = 40) {
        clearTimeout(renderTimer);
        renderTimer = setTimeout(() => { render().catch(console.error); }, delay);
    }

    // Digging's Kaona playlists (digging-kaona.js): the list of the one open, made then sent to the page;
    // ready or changed, Digging is drawn again (only a new list is sent) and its count in the side bar.
    const diggingKaona = createDiggingKaona({
        library,
        likedTitle: () => t('common.liked'),
        onPick: () => { if (route.parts[0] === 'digging') { sidebarSoon(); scheduleRender(0); } },
    });

    function markPlaying() {
        const id = player ? player.state().track : '';
        main.querySelectorAll('[data-track-id]').forEach((el) => el.classList.toggle('is-playing', !!id && el.dataset.trackId === id));
    }

    // extra.again: what a click does on the item of the screen already shown.
    function navItem(label, path, count, extra = {}) {
        const active = route.path === path || (path !== '/albums' && route.path.startsWith(path + '/')) || (path === '/albums' && route.parts[0] === 'album') || (path === '/tracks' && route.path === '/offline');
        return h('button', { class: 'nav__item' + (active ? ' is-active' : '') + (extra.sub ? ' nav__item--sub' : '') + (extra.cover ? ' nav__item--pl' : ''), 'data-path': path, title: extra.title || null, 'aria-label': label, onclick: () => { if (route.path === path && extra.again) { extra.again(); return; } if (extra.pick) extra.pick(); if (extra.open) { extra.open(); return; } go(path); } },
            extra.mark ? extra.mark() : extra.icon ? (hasIcon(extra.icon) ? icon(extra.icon, { cls: 'nav__icon' }) : h('span', { 'aria-hidden': 'true' }, extra.icon)) : null,
            extra.cover || null,
            h('span', { class: 'nav__label' }, label),
            extra.pinned ? pinMark() : null,
            count != null ? h('small', null, String(count)) : null);
    }
    // A pinned playlist's mark in the bar (Lucas, 22 Nov.: « un indicatif très minimaliste, visuel et sobre »): a
    // thin pin, dim, after its name.
    function pinMark() {
        const el = h('span', { class: 'nav__pin', 'aria-label': t('views.library.pinned'), title: t('views.library.pinned') });
        el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2v.8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
        return el;
    }

    loadSideStyle();
    // The playlists in folders: Kaona's own (they mix every source), then one
    // per source with its mark. Folded folders are remembered on the device.
    const FOLDS_KEY = 'kaona:side:folded';
    const folded = new Set((() => { try { return JSON.parse(localStorage.getItem(FOLDS_KEY) || '[]'); } catch { return []; } })());
    function toggleFold(key) {
        if (folded.has(key)) folded.delete(key); else folded.add(key);
        try { localStorage.setItem(FOLDS_KEY, JSON.stringify([...folded])); } catch { /* private mode */ }
        renderSidebar();
    }
    const MARKS = {
        spotify: () => spotifyMark('sp-mark nav__mark'),
        soundcloud: () => soundcloudMark('sc-mark nav__mark nav__mark--sc'),
        jellyfin: () => jellyfinMark('jf-mark nav__mark'),
        kaona: () => h('span', { class: 'nav__mark nav__mark--orb', 'aria-hidden': 'true' }),
    };
    const markOf = (kind) => MARKS[kind] || (() => icon('cloud', { size: 16, cls: 'nav__mark' }) || h('span', { class: 'nav__mark', 'aria-hidden': 'true' }, '☁'));
    // Playlists and folders hidden in the library (« Masquer », synced).
    let hiddenKeys = new Set();
    let pinnedIds = new Set(); // library:pinned, marked in the bar
    async function refreshHidden() {
        hiddenKeys = new Set((await db.settings.get('library:hidden', [])) || []);
        try { const p = await db.settings.get('library:pinned', []); pinnedIds = new Set(Array.isArray(p) ? p : []); } catch { pinnedIds = new Set(); }
        // A radio hidden or restored (live-view.js keeps its own copy of the list).
        if (typeof liveRadios !== 'undefined' && liveRadios) liveRadios.refreshHidden().catch(() => {});
        renderSidebar();
    }
    async function hidePlaylist(key, title) {
        const list = [...new Set([...(await db.settings.get('library:hidden', [])) || [], key])].slice(-500);
        await db.settings.set('library:hidden', list);
        toast(t('app.sidebar.hidden', { title }), 3500);
        refreshHidden();
    }
    // A right click on a playlist of the sidebar: hide it.
    const hideOnRightClick = (el, key, title) => { el.addEventListener('contextmenu', (e) => { e.preventDefault(); hidePlaylist(key, title); }); return el; };
    // A folder of the sidebar: its button, then its items while open. `menu(e)`: its right click.
    function folderEls(key, label, mark, items, onReorder = null, menu = null, count = 0, drop = null, tree = null) {
        const open = !folded.has(key);
        const btn = h('button', { class: 'nav__folder' + (open ? ' is-open' : ''), 'aria-expanded': String(open), onclick: () => toggleFold(key) },
            h('span', { class: 'nav__chev', 'aria-hidden': 'true' }, '›'), mark(), h('span', { class: 'nav__label' }, label), count ? h('small', { class: 'nav__count' }, String(count)) : null);
        if (menu) btn.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); menu(e); });
        const out = [btn];
        if (open && tree) out.push(makeTreeSortable(h('div', { class: 'nav__group nav__group--root' }, ...items), tree, drop));
        else if (open) out.push(onReorder ? makeNavSortable(h('div', { class: 'nav__group' }, ...items), onReorder, drop) : h('div', { class: 'nav__group' }, ...items));
        return out;
    }
    // The folders' order and the names he gave them (Lucas, 21 Nov.: « reorder les dossiers de playlist ainsi que
    // les radios », « clic droit sur un dossier pour le camoufler ou l'éditer »), on all his devices.
    const FOLDER_ORDER_KEY = 'library:folderOrder';
    let folderOrder = [];
    let folderNames = {}; // folder-names.js
    const folderName = (key) => folderNameOf(folderNames, library, key);
    async function refreshFolderPrefs() {
        try { const o = await db.settings.get(FOLDER_ORDER_KEY, []); folderOrder = Array.isArray(o) ? o : []; } catch { folderOrder = []; }
        folderNames = namesOf(await db.settings.get(FOLDER_NAMES_KEY, {}).catch(() => null));
        sidebarSoon();
    }
    /** This device's former names of its sources' folders, put where the others read them: once the account has been read. */
    async function shareFolderNames() {
        const next = sharedNames(namesOf(await db.settings.get(FOLDER_NAMES_KEY, {}).catch(() => null)), library);
        if (!next) return;
        await db.settings.set(FOLDER_NAMES_KEY, next);
        folderNames = next;
        sidebarSoon();
    }
    async function setFolderOrder(keys) {
        folderOrder = keys.slice(0, 100);
        await db.settings.set(FOLDER_ORDER_KEY, folderOrder);
        renderSidebar();
    }
    async function renameFolder(key, own) {
        const { promptSheet } = await import('./views.js');
        const name = await promptSheet(t('folder.renameTitle'), folderName(key) || own, { placeholder: own, ok: t('folder.rename') });
        if (name == null) return;
        folderNames = withFolderName(folderNames, library, key, name, own);
        await db.settings.set(FOLDER_NAMES_KEY, folderNames);
        renderSidebar();
    }
    // A platform's settings: Réglages, at the part that names it (its heading), shown a moment.
    // (The sources are in the « Général » rubric of Réglages.)
    function openPlatformSettings(word) {
        // On the sheet the platforms have their own page; the account's part stays in Réglages.
        go(document.documentElement.classList.contains('k-sheet') && word !== accountName() ? '/sources' : '/settings?tab=general');
        let tries = 0;
        const find = () => {
            // Its own part (« Kaolu Account »), else « Sources », where Spotify, SoundCloud and the servers are.
            const heads = [...document.querySelectorAll('.page h2, .page h3, .section__title')];
            const head = heads.find((el) => el.textContent.toLowerCase().includes(String(word).toLowerCase())) || heads.find((el) => /^sources$/i.test(el.textContent.trim()));
            if (head) { head.scrollIntoView({ block: 'start', behavior: 'smooth' }); head.classList.add('is-flash'); setTimeout(() => head.classList.remove('is-flash'), 1600); return; }
            if (++tries < 30) setTimeout(find, 100);
        };
        setTimeout(find, 120);
    }
    const PLATFORM_WORD = { kaona: accountName(), spotify: 'Spotify', soundcloud: 'SoundCloud', jellyfin: 'Jellyfin', subsonic: 'Subsonic', uppwind: 'Uppwind' };
    const FLINE = {
        hide: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c5 0 8.5 4.5 9.5 6a17 17 0 0 1-2.6 3.2M6.6 7.6A16.6 16.6 0 0 0 2.5 12c1 1.5 4.5 6 9.5 6a9.6 9.6 0 0 0 4.1-.9"/><path d="M9.9 10a3 3 0 0 0 4.1 4.1"/>',
        edit: '<path d="M4.5 19.5l.9-3.6L15.8 5.5a1.9 1.9 0 0 1 2.7 2.7L8.1 18.6z"/><path d="M14 7.3l2.7 2.7"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        radios: '<rect x="3.5" y="9" width="17" height="11" rx="2.5"/><path d="M7 9l9.5-5M7 13h5"/><circle cx="16" cy="14.5" r="2"/>',
        back: '<path d="M8.5 6 4 10.5 8.5 15"/><path d="M4 10.5h10.5a5 5 0 0 1 0 10H11"/>',
        fold: '<path d="m6 9 6 6 6-6"/>',
        folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
        out: '<path d="M12 19V6"/><path d="M6.5 11.5 12 6l5.5 5.5"/>',
        remove: '<path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.2h9.4L17.5 7"/>',
        youtube: '<rect x="2.8" y="5.6" width="18.4" height="12.8" rx="4"/><path d="M10.2 9.2v5.6l4.7-2.8z"/>',
    };
    const fline = (n) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${FLINE[n]}</svg>`;
    /** The right click on a folder: hide it, rename it, its platform's settings, and what it adds. */
    function folderMenu(f, e) {
        const own = f.own;
        openActionSheet({
            title: f.label, sub: f.label !== own ? own : (f.kind === 'radios' ? t('live.title') : PLATFORM_WORD[f.kind] || ''), className: 'asheet--plmenu',
            at: { x: e.clientX, y: e.clientY },
            items: [
                f.kind === 'kaona' && { iconHtml: fline('plus'), label: t('common.newPlaylist'), onclick: () => newPlaylist() },
                f.top && { iconHtml: fline('folder'), label: t('folder.new'), onclick: () => newSideFolder(f.top) },
                f.kind === 'kaona' && { iconHtml: fline('youtube'), label: t('ytch.one'), onclick: () => openYtChannels({ toast, go }) },
                f.kind === 'radios' && { iconHtml: fline('plus'), label: t('live.addOne'), onclick: () => openRadioEditor({ radios: liveRadios, toast }) },
                f.kind !== 'kaona' && f.kind !== 'radios' && folderAdd(f) && { iconHtml: fline('plus'), label: folderAdd(f).label, onclick: () => folderAdd(f).run() },
                { iconHtml: fline('fold'), label: folded.has(f.key) ? t('folder.open') : t('folder.fold'), onclick: () => toggleFold(f.key) },
                { iconHtml: fline('edit'), label: t('folder.rename'), onclick: () => renameFolder(f.key, own) },
                f.kind === 'radios'
                    ? { iconHtml: fline('settings'), label: t('folder.radioPage'), onclick: () => go('/live') }
                    : { iconHtml: fline('settings'), label: t('folder.settings', { name: PLATFORM_WORD[f.kind] || own }), onclick: () => openPlatformSettings(PLATFORM_WORD[f.kind] || own) },
                { iconHtml: fline('hide'), label: t('folder.hide'), onclick: () => hidePlaylist('folder:' + f.key, f.label) },
            ].filter(Boolean),
        });
    }
    // The radios, in a folder of their own (Lucas, 21 Nov.): a click plays one, a right click is its menu, dragged
    // they take another place.
    function radioItems() {
        const on = liveRadios.playing();
        return liveRadios.all().map((st) => {
            const n = nowLine(liveRadios.nowOf(st.id));
            const el = h('button', {
                class: 'nav__item nav__item--sub nav__radio' + (on === 'radio:' + st.id ? ' is-active' : ''), title: n ? st.name + ' · ' + n : st.name,
                onclick: () => liveRadios.play(st),
                oncontextmenu: (e) => { e.preventDefault(); e.stopPropagation(); openRadioMenu({ radios: liveRadios, station: st, at: { x: e.clientX, y: e.clientY }, toast }); },
            }, h('img', { class: 'nav__mark nav__mark--logo', src: stationCover(st), alt: '' }),
            // What it plays now beside its name (Lucas, 21 Nov.: « à côté du nom de la radio […] le titre et de
            // l'artiste »), kept up to date in place (paintRadioNow), not by drawing the bar again.
            h('span', { class: 'nav__label' }, h('span', { class: 'nav__radioname' }, st.name), h('span', { class: 'nav__radionow' }, n)),
            // Its style on the right (Lucas, 22 Nov.: « le genre à droite des noms de radio »).
            st.tag ? h('span', { class: 'nav__radiogenre', title: st.tag }, st.tag) : null);
            el.dataset.sortId = st.id;
            return el;
        });
    }
    // The radios in folders by kind of music (Lucas, 22 Nov.: « des sous-dossiers de genre »): each folder opens
    // and folds on its own (folded at first, kept on the device), its radios dragged within it.
    const RADIO_OPEN_KEY = 'kaona:side:radioOpen';
    const radioOpen = new Set((() => { try { return JSON.parse(localStorage.getItem(RADIO_OPEN_KEY) || '[]'); } catch { return []; } })());
    function toggleRadioGroup(name) {
        if (radioOpen.has(name)) radioOpen.delete(name); else radioOpen.add(name);
        try { localStorage.setItem(RADIO_OPEN_KEY, JSON.stringify([...radioOpen])); } catch { /* private mode */ }
        renderSidebar();
    }
    function radioFolders() {
        const rows = radioItems();
        const byId = new Map(rows.map((el) => [el.dataset.sortId, el]));
        const on = liveRadios.playing();
        return groupStations(liveRadios.all()).map((g) => {
            const open = radioOpen.has(g.name);
            const playingHere = g.stations.some((st) => on === 'radio:' + st.id);
            const btn = h('button', { class: 'nav__item nav__item--sub nav__subfold' + (open ? ' is-open' : '') + (playingHere ? ' is-playing' : ''), 'aria-expanded': String(open), onclick: () => toggleRadioGroup(g.name) },
                h('span', { class: 'nav__chev', 'aria-hidden': 'true' }, '›'),
                h('span', { class: 'nav__label' }, g.name),
                h('small', null, String(g.stations.length)));
            const box = h('div', { class: 'nav__subfoldbox' }, btn);
            if (open) {
                const ids = g.stations.map((st) => st.id);
                box.append(makeNavSortable(h('div', { class: 'nav__group nav__group--radios' }, ...ids.map((id) => byId.get(id)).filter(Boolean)),
                    (moved) => liveRadios.setOrder(mergeOrder(liveRadios.all().map((st) => st.id), moved)).catch((e) => toast(e.message || String(e)))));
            }
            return box;
        });
    }
    // The radios of the bar and of the pinned panel (its copy), as each station's song changes.
    function paintRadioNow() {
        const byId = new Map(liveRadios.all().map((st) => [st.id, st]));
        for (const el of document.querySelectorAll('.nav__radio[data-sort-id]')) {
            const st = byId.get(el.dataset.sortId);
            if (!st) continue;
            const n = nowLine(liveRadios.nowOf(st.id));
            const line = el.querySelector('.nav__radionow');
            if (line && line.textContent !== n) line.textContent = n;
            el.title = n ? st.name + ' · ' + n : st.name;
        }
    }
    // While the radios show in the bar, what they play is asked again now and then (refreshAll: once a minute at
    // most, two at a time), not when the window is hidden.
    setInterval(() => {
        // Only while a radio's row is on screen (the Playlists menu open, the panel shown): a closed menu keeps
        // its rows in the page, and each reading opens some radios' streams.
        if (document.hidden) return;
        const ids = radiosOnScreen();
        if (ids.length) liveRadios.refreshAll(ids).catch(() => {});
    }, 60000);
    // The radio rows really in view (some ninety stations: not every one's stream opened each minute).
    function radiosOnScreen() {
        const vh = window.innerHeight || 800;
        return [...new Set([...document.querySelectorAll('.nav__radio[data-sort-id]')].filter((el) => {
            const r = el.getBoundingClientRect();
            if (!r.width || r.bottom <= 0 || r.top >= vh) return false;
            // Inside its scrolling box's view too.
            const box = el.closest('.plpanel__body, .desk-menu__panel, .nav');
            if (!box) return true;
            const b = box.getBoundingClientRect();
            return r.bottom > b.top && r.top < b.bottom;
        }).map((el) => el.dataset.sortId))];
    }
    // The playlists placed in « Radios » (radio-shelf.js): dragged onto that folder or by their right click, and back.
    // While « Radios » is hidden they show in their own folders.
    // A phone shows them on its Radios page (views.js radioShelfSection), drawn again with the Library's lists.
    const shelf = createRadioShelf({ db, library, onChange: () => { sidebarSoon(); if (platform.mobile && ['library', 'live'].includes(route.parts[0])) { dataVer += 1; scheduleRender(); } } });
    const shelfOn = () => !hiddenKeys.has('folder:radios');
    const placedPlaylists = (groups = library.playlistGroups(), hidden = hiddenKeys) => (hidden.has('folder:radios') ? [] : shelf.pick([...library.playlists, ...groups.flatMap((g) => g.playlists)].filter((p) => !hidden.has('pl:' + p.id))));
    const playlistOf = (id) => library.playlistById(id) || (library.serverPlaylistById && library.serverPlaylistById(id)) || null;
    const homeKey = (p) => (p.serverId ? 'srv:' + p.serverId : 'kaona');
    function homeName(p) {
        const key = homeKey(p);
        const g = p.serverId ? library.playlistGroups().find((x) => x.key === key) : null;
        return folderName(key) || (g ? g.name : BRAND);
    }
    const shelfFailed = (e) => toast(e.message || String(e));
    function placeInRadios(p, { undo = true } = {}) {
        return shelf.place(p).then(() => toast(t('radioShelf.placed', { title: p.title }), 6000, undo ? { label: t('kit.undo'), onclick: () => shelf.takeOut(p).catch(shelfFailed) } : null)).catch(shelfFailed);
    }
    function backHome(p) {
        return shelf.takeOut(p).then(() => toast(t('radioShelf.backDone', { title: p.title, name: homeName(p) }), 6000, { label: t('kit.undo'), onclick: () => shelf.place(p).catch(shelfFailed) })).catch(shelfFailed);
    }
    setRadioShelf({
        /** Those in the folder, none while it is hidden (`hidden`: library:hidden as just read). */
        placed: (hidden) => placedPlaylists(undefined, hidden),
        menuItem(p) {
            if (!p || !shelfOn() || !shelf.nameOf(p)) return null;
            return shelf.has(p)
                ? { iconHtml: fline('back'), label: t('radioShelf.back', { name: homeName(p) }), onclick: () => backHome(p) }
                : { iconHtml: fline('radios'), label: t('radioShelf.place'), onclick: () => placeInRadios(p) };
        },
    });
    const toRadios = {
        key: (id) => { const p = shelfOn() && playlistOf(id); return p && shelf.nameOf(p) ? 'radios' : ''; },
        run: (id) => { const p = playlistOf(id); if (p) placeInRadios(p); },
    };
    const toHome = {
        key: (id) => { const p = playlistOf(id); return p ? homeKey(p) : ''; },
        run: (id) => { const p = playlistOf(id); if (p) backHome(p); },
    };
    // The folders he makes inside a folder of the bar (side-folders.js), as deep as he likes: « + » or a right click makes
    // one, rows and folders are dragged between one another, or moved by their right click.
    const folders = createSideFolders({ db, onChange: () => sidebarSoon(), full: () => t('folder.full') });
    /** The name of a folder of the bar on every device ('' when it takes no folder). */
    function topOf(key) {
        return key === 'kaona' || String(key).startsWith('srv:') ? folderKeyOf(library, key) : '';
    }
    // A row's name on every device, « Loved » among them.
    const rowName = (p) => (p && p.id === LOVED ? LOVED : p ? shelf.nameOf(p) : '');
    const tops = new Map(); // what each one shows: { list, name }, for the menus
    const treeNow = (top) => folders.tree(top, (tops.get(top) || { list: [] }).list);
    async function askFolder(title, value = '') {
        const { promptSheet } = await import('./views.js');
        const name = await promptSheet(title, value, { placeholder: t('folder.renameTitle'), ok: value ? t('folder.rename') : t('app.newPlaylist.create') });
        return String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
    }
    async function newSideFolder(top, parent = '', fill = null) {
        const name = await askFolder(t('folder.new'));
        if (!name) return;
        try {
            const id = await folders.create(top, name, parent);
            if (fill) await fill(id);
        } catch (e) { shelfFailed(e); }
    }
    function arrangeTree(top, next, setOrder) {
        if (!next) return;
        const ids = flatten(next);
        const before = flatten(treeNow(top));
        folders.arrange(top, next).then(() => (ids.join('\n') !== before.join('\n') ? setOrder(ids) : null)).catch(shelfFailed);
    }
    /** Where a playlist or a folder may go: the folders of its part of the bar, a new one, or out of them. */
    function moveMenu({ top, key, title, at, into }) {
        const tree = treeNow(top);
        const here = parentOf(tree, key);
        openActionSheet({
            title, sub: t('folder.moveTo'), className: 'asheet--plmenu', at,
            items: [
                here ? { iconHtml: fline('out'), label: (tops.get(top) || {}).name, onclick: () => into('') } : null,
                ...foldersList(tree).filter((f) => f.id !== here && moveRow(tree, key, f.id)).map((f) => ({ iconHtml: fline('folder'), label: f.name, sub: f.path.join(' › '), onclick: () => into(f.id) })),
                { iconHtml: fline('plus'), label: t('folder.new'), onclick: () => newSideFolder(top, folderOf(key) ? here || '' : '', into) },
            ].filter(Boolean),
        });
    }
    const intoFolder = (top, id) => (to) => {
        const next = moveRow(treeNow(top), rowOf(id), to, null);
        // A folder just made is not in the tree shown yet when the menu made it: read again.
        return next ? folders.arrange(top, next).catch(shelfFailed) : null;
    };
    function sideFolderMenu(top, node, e) {
        const at = { x: e.clientX, y: e.clientY };
        const key = 'sub:' + node.folder;
        openActionSheet({
            title: node.name, sub: (tops.get(top) || {}).name || '', className: 'asheet--plmenu', at,
            items: [
                { iconHtml: fline('folder'), label: t('folder.new'), onclick: () => newSideFolder(top, node.folder) },
                top === 'kaona' && { iconHtml: fline('plus'), label: t('common.newPlaylist'), onclick: () => newPlaylist(node.folder) },
                { iconHtml: fline('fold'), label: folded.has(key) ? t('folder.open') : t('folder.fold'), onclick: () => toggleFold(key) },
                { iconHtml: fline('edit'), label: t('folder.rename'), onclick: async () => { const name = await askFolder(t('folder.renameTitle'), node.name); if (name && name !== node.name) folders.rename(node.folder, name).catch(shelfFailed); } },
                { iconHtml: fline('back'), label: t('folder.moveTo'), trailing: '›', onclick: () => setTimeout(() => moveMenu({ top, key: rowOf(node.folder), title: node.name, at, into: intoFolder(top, node.folder) }), 0) },
                { iconHtml: fline('remove'), label: t('folder.delete'), sub: t('folder.deleteSub'), onclick: () => folders.remove(node.folder).catch(shelfFailed) },
            ].filter(Boolean),
        });
    }
    setSideFolders({
        menuItem(p, at) {
            if (platform.mobile) return null; // a phone draws none of the folders made in the bar
            const name = rowName(p);
            const top = name && !(p.id !== LOVED && shelfOn() && shelf.has(p)) ? topOf(homeKey(p)) : '';
            if (!top || !tops.has(top)) return null;
            return { iconHtml: fline('folder'), label: t('folder.moveTo'), trailing: '›', onclick: () => setTimeout(() => moveMenu({ top, key: p.id, title: p.title, at, into: (to) => folders.place(name, to).catch(shelfFailed) }), 0) };
        },
    });
    function treeRows(top, nodes, row) {
        return nodes.map((n) => {
            if (!n.folder) return row(n.id);
            const key = 'sub:' + n.folder;
            const open = !folded.has(key);
            const btn = h('button', { class: 'nav__item nav__item--sub nav__subfold nav__tfold' + (open ? ' is-open' : ''), 'aria-expanded': String(open), title: n.name, onclick: () => toggleFold(key) },
                icon('folder', { cls: 'nav__foldic' }), h('span', { class: 'nav__label' }, n.name), open ? null : h('small', null, String(flatten(n.kids).length)));
            btn.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); sideFolderMenu(top, n, e); });
            const box = h('div', { class: 'nav__treebox', dataset: { sortId: n.key, folder: n.folder } }, btn);
            if (open && n.kids.length) box.append(h('div', { class: 'nav__group nav__group--tree', dataset: { tree: n.folder } }, ...treeRows(top, n.kids, row)));
            return box;
        });
    }
    // The songs liked on every platform.
    function lovedRow() {
        const el = navItem(t('common.liked'), '/liked', null, { icon: 'liked', sub: true, cover: rowCover(playlistArt(library, LOVED), 'loved'), pinned: pinnedIds.has(LOVED) });
        el.dataset.sortId = LOVED;
        return el;
    }
    function kaonaRow(p) {
        const cover = playlistArt(library, p.id) || (typeof library.playlistCovers === 'function' && library.playlistCovers(p.id) || [])[0];
        const el = hideOnRightClick(navItem(p.title, '/playlist/' + encodeURIComponent(p.id), null, { icon: 'playlist', cover: rowCover(cover), sub: true, title: t('app.sidebar.dragHint'), pinned: pinnedIds.has(p.id) }), 'pl:' + p.id, p.title);
        el.dataset.dropPlaylist = p.id;
        el.dataset.sortId = p.id;
        return el;
    }
    function serverRow(p, kind, serverId) {
        const el = hideOnRightClick(navItem(p.title, '/server-playlist/' + encodeURIComponent(p.id), null, { ...(p.folder ? { icon: 'folder' } : { mark: markOf(kind) }), cover: rowCover(p.cover, p.folder ? 'folder' : p.pinned ? 'liked' : 'playlist'), sub: true, title: p.folder ? t('app.sidebar.serverFolder') : p.locked ? t('app.sidebar.locked') : p.pinned ? t('app.sidebar.rightClickHide') : t('app.sidebar.dragOrHide'), pinned: pinnedIds.has(p.id) }), 'pl:' + p.id, p.title);
        if (!p.pinned && !p.folder && p.serverId === serverId) el.dataset.sortId = p.id;
        return el;
    }
    function playlistFolders() {
        const list = [];
        const folder = (key, label, mark, count, items, onReorder, kind = key, drop = null, more = {}) => list.push({ key, own: label, label: folderName(key) || label, mark, items, onReorder, kind, count, drop, ...more });
        // A folder's playlists, laid out in the folders he made there when there are some.
        tops.clear();
        const laid = (key, name, rows, row, setOrder) => {
            const top = topOf(key);
            const plain = { rows: () => rows.map(row), more: { top } };
            if (!top) return plain;
            tops.set(top, { list: rows.filter((p) => !p.pinned && !p.folder).map((p) => ({ id: p.id, name: rowName(p) })), name: folderName(key) || name });
            if (!folders.any(top)) return plain;
            const by = new Map(rows.map((p) => [p.id, p]));
            return {
                rows: () => [...rows.filter((p) => p.pinned || p.folder).map(row), ...treeRows(top, treeNow(top), (id) => row(by.get(id)))],
                more: { top, tree: {
                    move: (k, parent, before) => arrangeTree(top, moveRow(treeNow(top), k, parent, before), setOrder),
                    order: (parent, keys) => arrangeTree(top, orderRows(treeNow(top), parent, keys), setOrder),
                } },
            };
        };
        const groups = library.playlistGroups();
        const kindOf = new Map(groups.map((g) => [g.serverId, g.kind]));
        const shown = (p) => !hiddenKeys.has('pl:' + p.id);
        const placed = placedPlaylists(groups);
        const away = new Set(placed.map((p) => p.id));
        const own = library.playlists.filter((p) => !away.has(p.id));
        // « Loved » among them: first, or where he dragged it (loved-place.js).
        const withLoved = (list) => { const at = typeof library.lovedAt === 'function' ? library.lovedAt(list.map((p) => p.id)) : 0; return [...list.slice(0, at), { id: LOVED }, ...list.slice(at)]; };
        const setOwnOrder = (ids) => library.setKaonaPlaylistOrder(mergeOrder(withLoved(library.playlists).map((p) => p.id), ids));
        const kaonaLaid = laid('kaona', BRAND, withLoved(own.filter(shown)), (p) => (p.id === LOVED ? lovedRow() : kaonaRow(p)), setOwnOrder);
        folder('kaona', BRAND, MARKS.kaona, own.length, [
            ...kaonaLaid.rows(),
            ...sharedNavItems(navItem),
            h('button', { class: 'nav__item nav__item--sub nav__add', onclick: newPlaylist }, t('app.sidebar.newPlaylist')),
        // Dragged, a Kaona playlist takes another place (Lucas, 16 Nov.), on all his devices (library:playlistOrder).
        ], typeof library.setKaonaPlaylistOrder === 'function' ? (ids) => setOwnOrder(ids).catch((e) => toast(e.message || String(e))) : null, 'kaona', toRadios, kaonaLaid.more);
        // His radios, after Kaona's folder until he moves it.
        if (!hiddenKeys.has('folder:radios')) folder('radios', t('folder.radios'), () => h('span', { class: 'nav__mark nav__mark--radio', 'aria-hidden': 'true' }, icon('radio', { size: 15 })), liveRadios.all().length + placed.length, [
            // The playlists he placed there, above the kinds of music, dragged among themselves.
            ...(placed.length ? [makeNavSortable(h('div', { class: 'nav__group nav__group--shelf' }, ...placed.map((p) => (p.serverId ? serverRow(p, kindOf.get(p.serverId), p.serverId) : kaonaRow(p)))),
                (ids) => shelf.reorder(ids.map(playlistOf).filter(Boolean)).catch(shelfFailed), toHome)] : []),
            ...radioFolders()], null, 'radios');
        // Jellyfin playlists named as one of the account's Spotify playlists stay out (library-playlists.js),
        // and Spotify playlists that have their Kaona copy (spotify-mirror.js): the copy is in Kaona's folder.
        const shadow = shadowedBySpotify(groups);
        const mirrored = mirroredIds(library);
        for (const g of groups) {
            if (hiddenKeys.has('folder:' + g.key)) continue;
            // Dragged, a playlist takes another place among its source's (« Titres likés » stays first).
            const here = g.playlists.filter((p) => !away.has(p.id));
            const inOrder = () => g.playlists.filter((p) => !p.pinned && !p.folder).map((p) => p.id);
            const rows = laid(g.serverId ? g.key : '', g.name, here.filter((p) => shown(p) && !shadow.has(p.id) && !mirrored.has(p.id)), (p) => serverRow(p, g.kind, g.serverId), (ids) => library.setServerPlaylistOrder(g.serverId, mergeOrder(inOrder(), ids)));
            folder(g.key, g.name, markOf(g.kind), here.length, rows.rows(),
                g.serverId ? (ids) => library.setServerPlaylistOrder(g.serverId, here.length < g.playlists.length ? mergeOrder(g.playlists.filter((p) => !p.pinned && !p.folder).map((p) => p.id), ids) : ids).catch((e) => toast(e.message || String(e))) : null, g.kind, toRadios, rows.more);
        }
        // In his order; each folder in a box of its own, its title dragged to move it.
        const kaonaHidden = hiddenKeys.has('folder:kaona');
        const folds = orderFolders(list.filter((f) => !(f.key === 'kaona' && kaonaHidden)), folderOrder).map((f) => {
            const box = h('div', { class: 'nav__fold' }, ...folderEls(f.key, f.label, f.mark, f.items, f.onReorder, (e) => folderMenu(f, e), f.count, f.drop, f.tree));
            box.dataset.foldKey = f.key;
            return box;
        });
        const box = makeFolderSortable(h('div', { class: 'nav__folds' }, ...folds), (keys) => setFolderOrder(keys).catch((e) => toast(e.message || String(e))));
        // What the « + » beside a folder's name makes (playlists-sidebar.js), kept on the box as its order is.
        box._folderAdd = (key) => folderAdd(list.find((f) => f.key === key));
        return [box];
    }
    // The « + » of a folder (Lucas, 22 Nov.: « ce bouton plus également à côté du dossier radio et à côté du
    // dossier Spotify, Soundcloud et Jellyfin »): a Kaona playlist, a radio, or a playlist made at that source.
    function folderAdd(f) {
        if (!f) return null;
        // Kaolu's: a playlist or a YouTube channel, the two in a small menu under the « + ».
        if (f.kind === 'kaona') {
            return { label: t('ytch.addBtn'), run: (at) => (at ? openActionSheet({ className: 'asheet--plmenu', at, items: [
                { iconHtml: fline('plus'), label: t('common.newPlaylist'), onclick: () => newPlaylist() },
                { iconHtml: fline('folder'), label: t('folder.new'), onclick: () => newSideFolder('kaona') },
                { iconHtml: fline('youtube'), label: t('ytch.one'), onclick: () => openYtChannels({ toast, go }) },
            ] }) : newPlaylist()) };
        }
        if (f.kind === 'radios') return { label: t('live.addOne'), run: () => openRadioEditor({ radios: liveRadios, toast }) };
        const serverId = String(f.key).startsWith('srv:') ? f.key.slice(4) : '';
        if (!serverId || !['spotify', 'soundcloud', 'jellyfin'].includes(f.kind) || typeof library.canCreateServerPlaylist !== 'function' || !library.canCreateServerPlaylist(serverId)) return null;
        const where = PLATFORM_WORD[f.kind] || f.own;
        return { label: t('sidebarPlus.newAt', { where }), run: () => newServerPlaylist(serverId, where) };
    }
    async function newServerPlaylist(serverId, where) {
        const { promptSheet } = await import('./views.js');
        const name = await promptSheet(t('sidebarPlus.newAt', { where }), '', { placeholder: t('app.newPlaylist.placeholder'), ok: t('app.newPlaylist.create') });
        if (!name) return;
        try {
            const p = await library.createServerPlaylist(serverId, name);
            toast(t('sidebarPlus.made', { title: name, where }));
            if (p) go('/server-playlist/' + encodeURIComponent(p.id));
        } catch (e) {
            const m = String((e && e.message) || e);
            toast(/403|forbidden|refus/i.test(m) ? t('sidebarPlus.refused', { where }) : m);
        }
    }
    // Digging (Lucas's MyDiscover): the page, then what it opens, from his
    // Spotify (digging.js): the albums he saved, his own playlists, shown only
    // while Digging is open. No right click, no drop: the page is theirs.
    // Clicked again, the page opens it again.
    function diggingNav() {
        const again = reselectDigging;
        const pick = pickDigging;
        const item = navItem(t('desk.discoveries'), '/digging', null, { icon: 'discover', again, pick });
        // The bar at the top (desk-layout.js): its sub-items would go into « Plus »; the page's grid has them.
        if (route.parts[0] !== 'digging' || (deskLayoutOn && deskTopBar())) return [item];
        const albums = diggingAlbums().map((a) => {
            const label = a.artist ? a.artist + ' – ' + a.name : a.name;
            return navItem(label, '/digging/album/' + a.id, null, { icon: 'albums', sub: true, title: label, again, pick });
        });
        const lists = diggingPlaylists(library).map((p) => navItem(p.title, p.kind === 'liked' ? '/digging/liked' : '/digging/playlist/' + p.id, null, { mark: MARKS.spotify, sub: true, title: p.title, again, pick }));
        // His Kaona playlists (digging.js): the side bar's Kaona folder, its names, its order, its hidden ones.
        // The one open says in its title (no count in the bar) how many of its songs the page shows: those with
        // a Spotify version.
        const open = diggingKaona.current;
        const shown = diggingKaona.pick;
        const kaonaLists = diggingKaonaPlaylists(library, hiddenKeys, t('common.liked')).map((p) => {
            const here = !!open && open.kind === p.kind && (open.id || '') === (p.id || '') && !!shown;
            const title = here ? p.title + ' · ' + t('digging.kaona.found', { found: shown.found, total: shown.total }) : p.title;
            return navItem(p.title, diggingKaonaPath(p), null, { icon: p.kind === 'kaona-liked' ? 'liked' : 'playlist', sub: true, title, again, pick });
        });
        return [
            item,
            ...(kaonaLists.length ? folderEls('dig:kaona', folderName('kaona') || BRAND, MARKS.kaona, kaonaLists) : []),
            ...(albums.length ? folderEls('dig:albums', t('app.sidebar.likedAlbums'), MARKS.spotify, albums) : []),
            ...(lists.length ? folderEls('dig:playlists', t('common.playlists'), MARKS.spotify, lists) : []),
        ];
    }
    // The page's Kaona tiles (digging-kaona.js tilesData): the side bar's Kaona folder, with their covers.
    function diggingTiles() {
        const lists = diggingKaonaPlaylists(library, hiddenKeys, t('common.liked'));
        return tilesData(lists, {
            artOf: (id) => playlistArt(library, id),
            coversOf: (id) => (typeof library.playlistCovers === 'function' ? library.playlistCovers(id) : null),
            likedCovers: () => ((typeof library.likedEverywhereKept === 'function' && library.likedEverywhereKept()) || []).slice(0, 12).map((x) => x && x.cover).filter(Boolean),
        });
    }
    // A Kaona tile clicked in the page (embed.rs `digging:open`): opened as a pick of Digging, the playlist checked
    // against his own (a hidden one too: he saw it there).
    function openDiggingTile({ kind, id } = {}) {
        if (!canMyDiscover(platform, kaona)) return;
        let path = '';
        if (kind === 'kaona-liked') path = '/digging/kaona-liked';
        else if (kind === 'kaona' && KAONA_ID.test(String(id || '')) && (library.playlists || []).some((p) => p && p.id === id)) path = '/digging/kaona/' + encodeURIComponent(id);
        if (!path) return;
        if (route.path === path) { reselectDigging(); return; }
        pickDigging();
        go(path);
    }
    if (typeof platform.onDiggingOpen === 'function') platform.onDiggingOpen(openDiggingTile).catch(() => {});

    // Its saved albums asked of Spotify at most once an hour, never during
    // the quota pause (digging.js): at start, when the sources change, when
    // Digging opens. Never from renderSidebar, which runs on every change.
    function refreshDigging() {
        if (canMyDiscover(platform, kaona)) refreshDiggingAlbums({ library, onChange: renderSidebar }).catch(() => {});
    }

    // A burst of library changes (a server's albums, the playlists' covers, a scan): the sidebar,
    // which holds every playlist, drawn once for the burst rather than once per change.
    let sidebarTimer = 0;
    // The demonstration catalogue (the label's music, added on a first installation): one discreet row at the
    // foot of the list while it is shown, with its « Masquer » at hand. Hidden, the row goes too; Réglages › Sources
    // shows it again. Nothing of it is put forward anywhere else.
    function demoNavItems() {
        const id = typeof library.demoSourceId === 'function' ? library.demoSourceId() : '';
        if (!id || !library.musicOn(id)) return [];
        const s = (library.allServers || library.servers).find((x) => x.id === id);
        const hide = async () => {
            try {
                await library.setServerMusic(id, false);
                toast(t('views.demo.hiddenToast'), 5000);
            } catch (e) { toast(e.message || String(e)); }
            sidebarSoon();
        };
        const menu = (e) => openActionSheet({
            title: s ? s.name : 'Uppwind', sub: t('views.demo.sub'), className: 'asheet--plmenu',
            at: e ? { x: e.clientX, y: e.clientY } : undefined,
            items: [
                { iconHtml: fline('hide'), label: t('views.demo.hide'), onclick: hide },
                { iconHtml: fline('settings'), label: t('views.summary.manage'), onclick: () => go('/sources') },
            ],
        });
        // A click opens its menu where it was made (navItem's `open` gets no event: the pointer is kept first).
        let at = null;
        // « Uppwind » and its « Démo » tag: the full name does not fit beside them in the sidebar's width.
        const row = navItem('Uppwind', '/sources', t('views.demo.navTitle'), { mark: markOf('uppwind'), title: t('views.demo.sub'), open: () => menu(at) });
        row.addEventListener('pointerdown', (e) => { at = e; });
        row.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); menu(e); });
        const x = h('button', { type: 'button', class: 'nav__demo-hide', title: t('views.demo.hide'), 'aria-label': t('views.demo.hide'), onclick: (e) => { e.stopPropagation(); hide(); } });
        x.innerHTML = fline('hide');
        // No title of its own: the last .nav__title is the playlists' (desk-layout.js moves what follows it into
        // their panel), so the row stays with them in every layout.
        return [h('div', { class: 'nav__demo' }, row, x)];
    }
    library.onChange((what) => { if (what === 'servers') sidebarSoon(); });
    if (deskLayoutOn) onHiddenMenus(sidebarSoon);
    function sidebarSoon() {
        if (!sidebarTimer) sidebarTimer = setTimeout(() => { sidebarTimer = 0; renderSidebar(); }, 0);
    }
    function renderSidebar() {
        if (sidebarTimer) { clearTimeout(sidebarTimer); sidebarTimer = 0; }
        renderTopbar();
        clear(sidebar);
        const me = kaona.me();
        // On a phone the tabs do the navigation: the orb opens this account
        // panel instead of the sidebar's lists (theme.css shows one or the other).
        const accItem = (icon, label, action) => h('button', { class: 'account__item', onclick: () => { setMenu(false); if (typeof action === 'function') action(); else go(action); } },
            h('span', { class: 'account__icon', 'aria-hidden': 'true' }, icon), label);
        sidebar.append(
            h('div', { class: 'account' },
                h('div', { class: 'account__head' },
                    h('span', { class: 'account__orb', 'aria-hidden': 'true' }),
                    h('div', { class: 'account__who' },
                        h('div', { class: 'account__name' }, me ? '@' + me.handle : BRAND),
                        h('div', { class: 'account__sub' }, me ? (me.email || accountName()) : t('app.account.noId')))),
                h('div', { class: 'account__items' },
                    // The app's own icons (Lucas, 4 Nov.: the signs looked like special characters).
                    accItem(icon('settings', { size: 20 }), me ? t('app.account.settings') : t('app.account.signInSettings'), openGeneralSettings),
                    // « Profil » (the Kaolu Account: avatar, name, friends, activity) and « Sources & comptes » (Spotify,
                    // Last.fm, YouTube channels, music servers…), two entries told apart.
                    me ? accItem(icon('user', { size: 20 }), t('kp.profile.short'), '/profile') : null,
                    accItem(icon('globe', { size: 20 }), t('kp.sources.title'), '/sources'),
                    accItem(icon('playlist', { size: 20 }), t('common.newPlaylist'), newPlaylist),
                    accItem(icon('journal', { size: 20 }), t('journal.title'), '/recent'),
                    // The iPhone: a file of the Files app, played as it is (opened-files.js).
                    canOpenPassing() ? accItem(icon('openFile', { size: 20 }), t('localMusic.openFile'), openPassingFile) : null,
                    accItem(icon('devices', { size: 20 }), t('common.devices'), '/devices'),
                    accItem(icon('queue', { size: 20 }), t('common.queue'), '/queue'))),
            // « Kaolu Player » (Lucas, 12 nov.): the name Kaona Music and Kaona Video both wear in this corner (docs/PONT-MUSIQUE-VIDEO.md §1).
            // « Kaona » bold, « Player » light (Lucas, 13 Nov.), the same in Kaona Video's corner (frame-boot.js).
            // One run of text beside the orb: the two words a word space apart, as in Kaona Video, not the
            // flex gap that keeps the orb away (Lucas, 14 Nov., on the Mac: Video's spacing is the nicer one).
            h('div', { class: 'brand' }, h('span', { class: 'brand__dot' }), h('span', { class: 'brand__name' }, PLAYER_NAME.replace(/\s*Player$/, '') + ' ', h('span', { class: 'brand__light' }, 'Player'))),
            // « Musique | Vidéo »: only where Kaona Video answers.
            ...[appSwitch && appSwitch.control()].filter(Boolean),
            // The shortcut in its title: the sidebar is too narrow for « Ouvrir un fichier… » and it.
            ...(canOpenFile() ? [h('button', { type: 'button', class: 'side__open-btn', title: `${t('app.sidebar.openFileTitle')} (${platform.os === 'macos' ? '⌘O' : 'Ctrl+O'})`, onclick: openFilePicker },
                icon('openFile', { size: 17 }), h('span', null, t('app.sidebar.openFile')))] : []),
            // Lucas's sidebar: the places, then the playlists; no counts. The
            // devices and the queue are the player bar's buttons, the sources
            // live in Réglages, which stays at the foot.
            h('nav', { class: 'nav' },
                h('div', { class: 'nav__title nav__title--first' }, t('app.sidebar.browse')),
                navItem(t('common.home'), '/home', null, { icon: 'home' }),
                navItem(t('common.search'), '/search', null, { icon: 'search' }),
                navItem(t('common.discover'), '/discover', null, { icon: 'discover' }),
                ...(canMyDiscover(platform, kaona) ? diggingNav() : []),
                navItem(t('common.albums'), '/albums', null, { icon: 'albums' }),
                navItem(t('common.artists'), '/artists', null, { icon: 'artists' }),
                navItem(t('common.tracks'), '/tracks', null, { icon: 'tracks' }),
                navItem(t('journal.title'), '/recent', null, { icon: 'journal' }),
                navItem(t('upcoming.title'), '/upcoming', null, { icon: 'calendar' }),
                navItem(t('common.stats'), '/stats', null, { icon: 'stats' }),
                navItem(t('live.tab'), '/live', null, { icon: 'radio' }),
                // « Téléchargés » is a tab of « Titres » now (19 Nov.).
                h('div', { class: 'nav__title' }, t('common.playlists')),
                ...playlistFolders(),
                ...demoNavItems()),
            h('div', { class: 'side__foot' },
                // Kaolu Player's bar: a round button titled « Réglages », as Kaona Video's (Lucas, 16 Nov.).
                navItem(t('common.settings'), '/settings', null, { icon: 'settings', open: openGeneralSettings, title: deskLayoutOn ? t('common.settings') : me ? t('app.sidebar.signedInAs', { handle: me.handle }) : t('app.sidebar.signIn') }),
                me ? h('small', { class: 'side__who' }, '@' + me.handle) : null));
        if (deskLayoutOn) arrangeDeskSidebar(sidebar);
    }

    // « Ouvrir un fichier » (Lucas, 5 nov., as in Kaona Video): the system's
    // dialog, then what drop.js does with a file dropped on the window.
    function canOpenFile() { return !!(platform.desktop && !platform.mobile && typeof platform.pickFiles === 'function'); }
    async function openFilePicker() {
        if (!canOpenFile()) return;
        try {
            const paths = await platform.pickFiles();
            if (paths && paths.length && openFiles) openFiles(paths);
        } catch (e) { toast(e.message || String(e)); }
    }
    // The iPhone: one file of the Files app, played as a song of passage, outside the
    // library, with « Ajouter à ma musique » (opened-files.js).
    function canOpenPassing() { return typeof platform.readAudioFile === 'function' && typeof platform.pickFiles === 'function'; }
    async function openPassingFile() {
        try {
            const paths = await platform.pickFiles();
            if (paths && paths.length && openedFiles) await openedFiles.open(paths);
        } catch (e) { toast(e.message || String(e)); }
    }

    // Playlists: the chooser lists give ids to, and the "new" button of the
    // sidebar. The chooser is a dialog with the playlists and a field for a
    // new one; a choice appends the tracks and says what went in.
    // `into`: the side bar's folder it goes in (side-folders.js).
    async function newPlaylist(into = '') {
        const name = await views.promptSheet(t('common.newPlaylist'), '', { placeholder: t('app.newPlaylist.placeholder'), ok: t('app.newPlaylist.create') });
        if (!name) return;
        try {
            const p = await library.createPlaylist(name);
            if (typeof into === 'string' && into) await folders.place(shelf.nameOf(p), into).catch(shelfFailed);
            go('/playlist/' + encodeURIComponent(p.id));
        } catch (e) { toast(e.message || String(e)); }
    }
    /** `onAdded`: once they are in a playlist. */
    function choosePlaylist(trackIds, { onAdded = null } = {}) {
        const asked = [...new Set((trackIds || []).filter(Boolean))];
        const ids = library.keepable(asked);
        // Strict Spotify: its songs stay at Spotify, and it is said.
        if (ids.length < asked.length) toast(t('library.playlist.spotifyOnly'), 5000);
        if (!ids.length) return;
        const prev = document.activeElement;
        document.querySelectorAll('dialog.sheet').forEach((d) => d.remove());
        const dlg = h('dialog', { class: 'sheet' });
        const close = () => {
            try { dlg.close(); } catch { /* closed */ }
            dlg.remove();
            if (prev && typeof prev.focus === 'function') { try { prev.focus(); } catch { /* gone */ } }
        };
        const pick = async (p) => {
            try {
                const r = await library.addToPlaylist(p.id, ids);
                if (r.added) playlistGesture(p.id);
                toast(r.added ? t('app.chooser.added', { n: r.added, title: p.title }) : t('app.chooser.already', { title: p.title }));
                if (onAdded) onAdded();
            } catch (e) { toast(t('app.chooser.failed', { msg: e.message || e })); }
            close();
        };
        const input = h('input', { type: 'text', placeholder: t('app.chooser.placeholder'), 'aria-label': t('app.chooser.nameLabel') });
        const create = async () => {
            const name = input.value.trim();
            if (!name) { input.focus(); return; }
            try { await pick(await library.createPlaylist(name)); } catch (e) { toast(e.message || String(e)); }
        };
        // One song (the bar's « + », a row's menu) (Lucas, 6 nov.): every
        // playlist with a tick where the song is already, « Titres likés » first; a
        // click adds or takes it out, and the list stays open until « Terminé ».
        const one = ids.length === 1 ? ids[0] : null;
        const tick = (on) => h('span', { class: 'sheet__tick' + (on ? ' is-on' : ''), 'aria-hidden': 'true' }, on ? icon('check', { size: 14 }) : '');
        const checkRow = (label, on, flip, count = null) => {
            const btn = h('button', { class: 'sheet__item sheet__item--check' + (on ? ' is-on' : ''), role: 'menuitemcheckbox', 'aria-checked': String(on) });
            const paint = (v) => { on = v; btn.classList.toggle('is-on', v); btn.setAttribute('aria-checked', String(v)); btn.replaceChildren(...[tick(v), h('span', { class: 'sheet__name' }, label), count != null ? h('small', null, String(count)) : null].filter(Boolean)); };
            btn.onclick = async () => { btn.disabled = true; try { paint(await flip(!on)); } catch (e) { toast(t('app.chooser.failed', { msg: e.message || e })); } btn.disabled = false; };
            paint(on);
            return btn;
        };
        const listEl = h('div', { class: 'sheet__list' });
        if (one) {
            listEl.append(h('p', { class: 'muted', style: { padding: '4px 10px', margin: 0 } }, '…'));
            library.playlistsWith(one).then((inside) => {
                listEl.replaceChildren(
                    checkRow(t('common.liked'), library.isLiked(one), async (want) => { if (want !== library.isLiked(one)) library.toggleLike(one); return library.isLiked(one); }),
                    ...library.playlists.map((p) => checkRow(p.title, inside.has(p.id), async (want) => {
                        if (want) { await library.addToPlaylist(p.id, [one]); toast(t('app.chooser.added', { n: 1, title: p.title })); }
                        else { await library.removeTrackFromPlaylist(p.id, one); toast(t('app.chooser.removed', { title: p.title })); }
                        return want;
                    }, p.count)));
            }).catch((e) => toast(e.message || String(e)));
        } else {
            listEl.append(...library.playlists.map((p) => h('button', { class: 'sheet__item', onclick: () => pick(p) }, '♫ ' + p.title, h('small', null, String(p.count)))));
            if (!library.playlists.length) listEl.append(h('p', { class: 'muted', style: { padding: '4px 10px 10px', margin: 0 } }, t('app.chooser.empty')));
        }
        dlg.append(
            h('div', { class: 'sheet__head' }, t('app.chooser.title'), h('small', null, t('common.trackCount', { n: ids.length }))),
            listEl,
            sharedChooserRows(ids, { close }),
            h('form', { class: 'sheet__new', onsubmit: (e) => { e.preventDefault(); create(); } },
                input,
                h('button', { class: 'btn btn--primary', type: 'submit' }, t('app.newPlaylist.create')),
                h('button', { class: 'btn', type: 'button', onclick: close }, one ? t('app.chooser.done') : t('common.cancel'))));
        dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
        dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
        document.body.append(dlg);
        dlg.showModal();
    }
    views.setPlaylistChooser(choosePlaylist);
    views.setReplacer(replace);

    // A song dragged onto a playlist of the sidebar (drag-to-playlist.js).
    if (!platform.mobile) setupDragToPlaylist({ library, toast });
    // Quick command palette (Ctrl+K / ⌘K) and keyboard shortcuts (shortcuts-help.js).
    const palette = !platform.mobile ? setupCommandPalette({ library, getPlayer: () => player, go, openSettings: openGeneralSettings, radio, sleep, toast }) : null;
    if (!platform.mobile) setupShortcuts({ getPlayer: () => player, platform, onOpenPalette: () => palette && palette.toggle() });
    // The shortcuts the user adds (Réglages › Raccourcis, or a right click › Ajouter un raccourci…).
    const showMusic = () => { try { if (inPlayer && window.parent.kaonaPlayer.mode !== 'music') window.parent.kaonaPlayer.setMode('music'); } catch { /* the shell is gone */ } };
    if (!platform.mobile) ctx.userShortcuts = createUserShortcuts({ platform, go, toast, actions: () => appActions({
        show: showMusic, getPlayer: () => player, library, toast, sleep, radio, desktop: !!platform.desktop, mac: platform.os === 'macos',
        go: (path) => { showMusic(); go(path); },
        lyrics: () => { const p = player; if (!p) return; showMusic(); const on = lyricsPanel.isOpen(); if (!on && !p.isFullscreenOpen()) p.openFullscreen(); lyricsPanel.setOpen(!on); },
        openMini: () => openMini(), openPalette: () => { showMusic(); palette.toggle(); }, openSettings: openGeneralSettings,
    }) });
    // "/" goes to the search and focuses it, unless the user is typing.
    document.addEventListener('keydown', (e) => {
        // Ctrl+Shift+M (⌘⇧M on a Mac): the mini-player (desktop app).
        if (platform.desktop && (platform.os === 'macos' ? e.metaKey : e.ctrlKey) && e.shiftKey && (e.key === 'M' || e.key === 'm')) { e.preventDefault(); openMini(); return; }
        // Ctrl+O (⌘O): « Ouvrir un fichier », as in Kaona Video.
        if (canOpenFile() && (platform.os === 'macos' ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); openFilePicker(); return; }
        const tag = (e.target && e.target.tagName) || '';
        const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
        // ⌘F on a Mac, as in every app there.
        const macFind = platform.os === 'macos' && e.metaKey && !e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F');
        if (macFind || (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) {
            e.preventDefault();
            go('/search');
            if (deskLayoutOn && deskTopBar()) { focusBarSearch(); return; }
            setTimeout(() => { const el = root.querySelector('.search'); if (el) { el.focus(); el.select(); } }, 120);
        }
    });

    window.addEventListener('hashchange', () => {
        scrollMemory.set(route.raw, main.scrollTop);
        keepShown();
        const leaving = route.raw;
        route = parseHash();
        if (navDir < 0) { if (trail.length && trail[trail.length - 1] === route.raw) trail.pop(); }
        else { trail.push(leaving); if (trail.length > 60) trail.shift(); }
        inAppNavs += 1;
        pendingDir = slideBack ? -1 : navDir;
        pendingReuse = navDir < 0 || slideBack || isTabRoot(route.raw) || lastOfTab[tabOf(route)] === route.raw;
        slideBack = false;
        navDir = 1;
        navRender = true;
        pendingScroll = freshNav ? 0 : (scrollMemory.get(route.raw) || 0);
        freshNav = false;
        const tab = tabOf(route);
        if (tab) lastOfTab[tab] = route.raw;
        setMenu(false);
        renderSidebar();
        renderTabs();
        syncQueueButton();
        render().catch(console.error);
    });

    // The bar's queue button is a toggle: it opens the queue screen and, pressed
    // again, goes back where the user was. Its pressed state follows the route.
    let routeBeforeQueue = '/home';
    function onQueueToggle(open) {
        // A phone: the queue is a tab of the « now playing » sheet (the page stays for its links).
        if (open && route.parts[0] !== 'queue' && openQueueTab()) { syncQueueButton(); return; }
        // A computer: the queue is the right panel's first tab, never a page of its own.
        if (!platform.mobile && window.__kaonaFriends) { window.__kaonaFriends.toggle(open, 'queue'); return; }
        if (open) {
            if (route.parts[0] !== 'queue') { routeBeforeQueue = route.raw; go('/queue'); }
        } else if (route.parts[0] === 'queue') {
            go(routeBeforeQueue || '/home');
        }
    }
    function syncQueueButton() {
        const btn = document.querySelector('[data-mu="queue"]');
        if (!btn) return;
        const fp = window.__kaonaFriends;
        const on = !platform.mobile && fp ? fp.isOpen() && fp.tab() === 'queue' : route.parts[0] === 'queue';
        btn.setAttribute('aria-pressed', String(on));
        btn.classList.toggle('is-on', on);
    }

    // The account's Jellyfin asked for by this device (library.js
    // autoConnectAccountJellyfin): its Quick Connect code stays on screen while
    // another device's user is asked « Autoriser ? » with the code's last 3
    // digits, so they approve only the code they can see here.
    const codeBanners = new Map(); // account source id -> its element
    function quickConnectBanner({ id = '', code = '' } = {}) {
        const was = codeBanners.get(id);
        if (was) { was.remove(); codeBanners.delete(id); }
        if (!code) return;
        const el = h('div', { class: 'toast toast--sticky', role: 'status' }, t('app.jellyfinCodeWaiting', { code: formatQuickConnectCode(code) }));
        document.body.append(el);
        codeBanners.set(id, el);
    }

    library.onChange((what, data) => {
        const stale = staleKind(what);
        if (stale === 'all') dataVer += 1;
        else if (stale) dropKept(stale);
        if (what === 'jellyfin-code') { quickConnectBanner(data); return; }
        iosBridge.onLibraryChange(what);
        diggingKaona.changed(what, data);
        sidebarSoon();
        // During a scan only the Sources page needs to repaint; any other
        // change repaints the current screen.
        if (what === 'scan') { if (route.parts[0] === 'sources') scheduleRender(120); return; }
        // An automatic rescan already repainted through 'folders'; just say so.
        if (what === 'watch') {
            const names = (data && data.folders ? data.folders : []).map(lastSegment).join(', ');
            toast(t('app.watch.updated', { names, n: data ? data.count : 0 }));
            return;
        }
        // Historique puts a new listen on top itself (history-view.js): no page drawn again.
        if (what === 'listen') return;
        if (what === 'likes') {
            // The bar's heart follows (a platform's likes read, a heart taken elsewhere).
            if (player && typeof player.paintBar === 'function') player.paintBar();
            if (likesShown()) scheduleRender();
            return;
        }
        // The platform refused the heart (Spotify without its likes' permission yet).
        if (what === 'likeError') {
            const platform = data && data.kind === 'spotify' ? 'Spotify' : data && data.kind === 'soundcloud' ? 'SoundCloud' : data && data.kind === 'jellyfin' ? 'Jellyfin' : t('app.like.theServer');
            toast(data && data.kind === 'spotify' && data.status === 403 ? t('app.like.spotifyScope') : t('app.like.refused', { platform, msg: (data && data.message) || '' }), 7000);
            return;
        }
        // The account's services, added on this device without a click.
        if (what === 'account-added') toast(t('app.accountAdded', { names: data.names.join(', ') }));
        // The account's Jellyfin, approved by another device (no password typed).
        if (what === 'jellyfin-auto-added') toast(t('app.jellyfinAutoAdded', { name: data.name }), 4500);
        // Search keeps its field and its results while typing: rebuilt, the
        // field lost its letters for a moment and the phone's keyboard jumped.
        // Its results come from the next letter typed; a new source still repaints.
        if (route.parts[0] === 'search' && what !== 'servers' && what !== 'ready' && what !== 'account-sources') return;
        scheduleRender();
    });

    let queueSig = '';
    // The iPhone's widgets, Siri and Dynamic Island; Android's notification.
    // The iPhone: Kaona's language in iOS's Réglages too (ios-lang.js), its icon (app-icon.js).
    setupIosLang({ platform, db });
    const appIcon = setupAppIcon({ platform });
    const iosBridge = createIosBridge({ library, platform, db, radio, getPlayer: () => player, go, toast, openNowPlaying: () => { if (compactBar.matches) openNowPlaying(); } });
    // « Écouter ensemble » (SharePlay on the iPhone, together.js, KaonaTogether.swift).
    // A link opened from elsewhere asks before it pauses the music and follows the room.
    const together = createTogether({
        library, kaona, platform, getPlayer: () => player, toast, log: (t) => iosBridge.log(t),
        askJoin: () => askConfirm(t('together.joinAsk'), { ok: t('together.joinOk'), careful: true, timeoutMs: ASK_MS }),
    });
    // Jam Kaona (jam.js, docs/JAM-KAONA.md of google-tv-player): a jukebox for a party; friends scan the QR code
    // and add songs from their phone. On the computer, from the devices menu (Lucas, 17 Nov.: « porter le Jam sur
    // Windows »), as the TV's.
    const jam = createJam({ library, kaona, getPlayer: () => player, toast, log: (t) => iosBridge.log(t) });
    let jamView = null;
    if (jam.supported && platform.kind === 'tauri' && !platform.mobile) {
        jamView = setupJamView({ jam, getPlayer: () => player, toast });
        jam.resume();
    }
    // The iPhone's Spotify app plays Spotify's songs, driven from here (spotify-app.js).
    // Artists' own photos (Jellyfin's, else Deezer's confirmed by a song he played), on their cards.
    setupArtistPhotos({ kaona, fetchImpl: platform.fetchImpl, library });
    // What he played (8 Dec., « raphaël » wore a namesake's face): the songs of the listening log confirm an
    // artist's photo (artist-photos.js); read once, before the prefetch.
    let worksNoted = null;
    const noteWorks = () => (worksNoted = worksNoted || Promise.resolve().then(() => library.recentListens(3000)).then((rows) => {
        for (const r of rows || []) { const tr = r && r.track; if (tr && tr.artist) noteArtistWork(tr.artist, { title: tr.title, album: tr.album }); }
    }).catch(() => {}));
    // Warmed in the background once the library is there: the cards then
    // show their photo at once.
    let photoTimer = 0;
    const warmPhotos = () => {
        clearTimeout(photoTimer);
        photoTimer = setTimeout(async () => { await noteWorks(); prefetchArtistPhotos(library.artists().map((a) => a.name).filter((n) => !isVariousArtists(n)).slice(0, 600)); }, 4000);
    };
    library.onChange((what) => { if (what === 'servers' || what === 'albums' || what === 'ready') warmPhotos(); });
    warmPhotos();
    // Playlists downloaded with ⤓, and the favourites when chosen, stay on the
    // device: their new songs come down by themselves (offline-keep.js).
    offlineKeeper.start();
    // The iPhone's Spotify (its app, spotify-app.js): only for an account Spotify is open to (spotify-allowed.js).
    const iphoneSpotify = !!(platform.mobile && platform.os === 'ios') && spotifyAllowed(kaona, library);
    const spotifyAppScreens = { get ready() { return spotifyApp.ready; }, playContext: (uri) => spotifyApp.playContext(uri) };
    const spotifyApp = createSpotifyApp({
        library, kaona, getPlayer: () => player, toast, fetchImpl: platform.fetchImpl,
        wake: (m) => iosBridge.spotifyWake(m), log: (t) => iosBridge.log(t),
        release: (type, data) => fallback.onEvent(type, data),
        enabled: iphoneSpotify,
        allowed: spotifyPlays,
        // Lucas, 18 Nov.: « réveille Spotify » (Spotify not running: it opens on the song, then comes back).
        switchApp: iphoneSpotify,
        // The SDK's App Remote, when the host gives one (src/hosts/spotify-remote.js): the Web API stays the fallback.
        appRemote: iphoneSpotify ? platform.spotifyRemote || null : null,
        // Its songs are listens for the administrator only, as kaona-api said it for this very session: no answer for
        // it (the value the device keeps for the playback is not one) and any other account count nothing.
        countsListens: () => typeof kaona.isAdmin === 'function' && kaona.isAdmin() === true,
        onListen: (listen) => library.logPlay(listen).catch((e) => console.warn('[spotify-app]', e)),
        releaseListen: (id) => (listenRule ? listenRule.release(id) : null),
    });
    // The iPhone: Spotify only in its own app, so a song's other copy (SoundCloud) comes first (library.js sourceRank).
    if (iphoneSpotify && typeof library.setSpotifyOutside === 'function') library.setSpotifyOutside(true);
    // Nothing to play: a phone hides the mini-player rather than show an empty one.
    const syncIdle = () => { if (root && player) root.classList.toggle('is-player-idle', !player.currentInfo().id); };

    // Folders and songs dropped on the window (drop.js).
    const openFiles = platform.desktop ? setupDrop({ platform, library, getPlayer: () => player, toast, root }) : null;
    // The iPhone: a file opened from the Files app (opened-files.js).
    const openedFiles = canOpenPassing() ? createOpenedFiles({ platform, library, getPlayer: () => player, toast, log: (m) => iosBridge.log(m) }) : null;
    // The sidebar's width (wide windows; the phone's drawer keeps its own).
    if (!platform.mobile) setupSideResize(root);
    // A music link pasted anywhere but in a field (Ctrl+V): Spotify, YouTube,
    // Apple Music, Deezer or SoundCloud, found on his servers, as the iPhone's
    // « Partager › Kaona » does (share.js).
    if (!platform.mobile) {
        document.addEventListener('paste', (e) => {
            const el = e.target;
            if (el && el.closest && el.closest('input, textarea, select, [contenteditable="true"]')) return;
            const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
            if (!['spotify', 'youtube', 'apple', 'deezer', 'short', 'soundcloud'].includes(parseShared({ text }).kind)) return;
            e.preventDefault();
            createShare({ library, fetchImpl: platform.fetchImpl, toast, getPlayer: () => player, go, openSheet: openActionSheet, choosePlaylist }).handle({ text }).catch((err) => toast(t('app.paste.error', { msg: err.message || err })));
        });
    }
    // Windows, the Mac and Linux: the window's buttons in the page, top right
    // (window-controls.js); the Mac's own traffic lights are hidden (macos.rs).
    const winControls = platform.kind === 'tauri' && ['windows', 'macos', 'linux'].includes(platform.os)
        ? setupWindowControls(root, { mac: platform.os === 'macos', edges: platform.os === 'linux', themes, toast, onSettings: openGeneralSettings })
        : Promise.resolve(null);
    // A computer with a mouse (not a phone, not the TV): the page draws the tooltips (tooltips.js).
    if (!platform.mobile && !document.documentElement.classList.contains('is-tv')) installTooltips();

    // Desktop integration: what the media keys and the
    // tray menu ask for, and the tray tooltip that follows the track.
    // « Démarrer réduit » and « Masquer du Dock quand réduit » (8 Dec.): off, and on (the Mac's behaviour until then).
    const DESKTOP_DEFAULTS = { 'desktop:mediaKeys': true, 'desktop:closeToTray': true, 'desktop:startHidden': false, 'desktop:hideDock': true };
    async function applyDesktopSettings() {
        if (!platform.desktop) return;
        const [keys, tray, startHidden, hideDock] = await Promise.all(Object.keys(DESKTOP_DEFAULTS).map((k) => db.settings.get(k, DESKTOP_DEFAULTS[k])));
        const taken = [];
        try { taken.push(...((await platform.setMediaKeys(keys)) || [])); } catch (e) { console.warn('[media keys]', e); }
        ctx.shortcutsTaken = taken;
        platform.setCloseToTray(tray).catch(() => {});
        if (platform.setStartHidden) platform.setStartHidden(!!startHidden).catch(() => {});
        if (platform.setHideDock) platform.setHideDock(!!hideDock).catch(() => {});
    }
    applyDesktopSettings();
    // Discord Rich Presence: off until the user turns it on (Réglages › Bureau).
    const discord = createDiscordPresence({ platform, db, findCover: (td) => library.findPublicCover(td) });
    ctx.discord = discord;
    discord.load().then(() => { if (player) discord.update(player.state()); });
    // Desktop updates: a quiet daily check, a banner when one is waiting.
    // A version waiting is also an icon beside « Réduire » (window-controls.js, 8 Dec.): a click installs it.
    // The Vidéo tab draws its own window buttons: it reads the version waiting in kaona:updateWaiting (same origin)
    // and asks for the install by kaona:updateInstall, done here (only this tab holds the updates).
    const updates = createUpdates({ platform, db, toast, appName: APP_NAME, onAvailable: (found) => {
        winControls.then((c) => { if (c) c.setUpdate(found && found.version, () => updates.install()); }).catch(() => {});
        try {
            if (found && found.version) localStorage.setItem('kaona:updateWaiting', String(found.version));
            else localStorage.removeItem('kaona:updateWaiting');
        } catch { /* private mode */ }
    } });
    ctx.updates = updates;
    if (platform.desktop && typeof window !== 'undefined') {
        // A version left from an older start is not shown by the Vidéo tab before this one says it again.
        try { localStorage.removeItem('kaona:updateWaiting'); } catch { /* private mode */ }
        window.addEventListener('storage', (e) => { if (e.key === 'kaona:updateInstall' && e.newValue) updates.install(); });
    }
    updates.startup();
    // « Musique | Vidéo » (an essay on Windows): the sidebar is drawn again when Kaona Video is found.
    if (platform.appSwitch) {
        appSwitch = createAppSwitch({ platform, toast, onChange: () => renderSidebar() });
        appSwitch.start().catch(() => {});
    }
    // A call on the PC pauses what plays and resumes it after (call-pause.js, Lucas, 13 Nov.).
    if (platform.desktop) setupCallPause({ platform, db, getPlayer: () => player, toast });
    if (platform.desktop && typeof platform.onMediaAction === 'function') {
        platform.onMediaAction((action) => {
            if (!player) return;
            if (action === 'toggle') player.toggle();
            else if (action === 'next') player.next();
            else if (action === 'prev') player.prev();
            else if (action === 'stop') player.pause();
            // Linux's media controls (mpris.rs): play, pause, a position in seconds.
            else if (action === 'play') player.play();
            else if (action === 'pause') player.pause();
            else if (action.startsWith('seek:')) { const s = Number(action.slice(5)); if (Number.isFinite(s)) player.seek(s); }
            else if (action === 'mini' && typeof ctx.openMini === 'function') ctx.openMini();
            // The tray's « Similaires » and « J'aime ce titre », as Android's tile.
            else if (action === 'radio' || action === 'like') {
                const id = player.state().track;
                const tr = id ? (library.getTrackSync(id) || player.getTrack(id)) : null;
                if (!tr) toast(t('desktop.tray.nothing'));
                else if (action === 'radio') radio.track(tr);
                else toast(library.toggleLike(tr.id) ? t('mobile.like.added') : t('mobile.like.removed'));
            }
            // The Mac's Kaona › Réglages… (⌘,).
            else if (action === 'settings') openGeneralSettings();
            // A pinned playlist from the taskbar's menu (jumplist.rs): « play:kind|id ».
            else if (action.startsWith('play:')) { const [kind, ...id] = action.slice(5).split('|'); iosBridge.playItem(kind, id.join('|')); }
        }).catch((e) => console.warn('[media actions]', e));
    }
    // The taskbar button's menu (Windows) and the Dock icon's (macOS): the
    // playlists pinned in the library (library:pinned), again when they change.
    if (typeof platform.setJumpList === 'function') {
        let lastPins = '';
        const pushPins = async () => {
            const ids = (await db.settings.get('library:pinned', [])) || [];
            const pins = [];
            for (const id of ids) {
                const local = library.playlistById(id);
                const server = !local && library.serverPlaylistById ? library.serverPlaylistById(id) : null;
                if (local) pins.push({ kind: 'playlist', id, title: local.title });
                else if (server) pins.push({ kind: 'server-playlist', id, title: server.title });
            }
            // What was played lately (Android's « Récents » widget): albums, songs, playlists.
            const kinds = new Set(['album', 'track', 'playlist', 'server-playlist']);
            const recent = (await iosBridge.recentItems(6).catch(() => []))
                .filter((it) => kinds.has(it.kind))
                .map((it) => ({ kind: it.kind, id: String(it.id), title: it.sub ? `${it.title} - ${it.sub}` : it.title }));
            const labels = { pinned: t('desktop.jump.pinned'), recent: t('common.recent'), toggle: t('desktop.tray.toggle'), next: t('desktop.tray.next'), prev: t('desktop.tray.prev'), mini: t('desktop.tray.mini') };
            const sig = JSON.stringify([pins, recent, labels]);
            if (sig === lastPins) return;
            lastPins = sig;
            await platform.setJumpList(pins, recent, labels);
        };
        setTimeout(() => pushPins().catch((e) => console.warn('[jump list]', e)), 5000);
        setInterval(() => pushPins().catch(() => {}), 60000);
    }
    let lastTooltip = '';
    let lastTaskbar = null;
    // The tray's tooltip is the application's name, nothing else.
    function pushTooltip() {
        if (!platform.desktop || !player) return;
        const tip = APP_NAME;
        if (tip !== lastTooltip) { lastTooltip = tip; platform.setTrayTooltip(tip).catch(() => {}); }
    }

    // Linux: GNOME's media controls (mpris.rs) get the song when it changes,
    // plays or pauses, and the position when it jumps; they count the
    // seconds between themselves. Windows too while the native engine plays
    // (smtc.rs): out of it, WebView2 shows the page's own, and Kaona's are hidden.
    // The Mac's « À l'écoute » the same way, but only while the bit-perfect
    // engine plays the song: WebKit publishes what a real <audio> plays.
    const ownControls = platform.desktop && (platform.os === 'linux' || (platform.os === 'windows' && platform.nativeAudio) || (platform.os === 'macos' && platform.bitPerfect));
    let mprisSig = '';
    let mprisAt = null;
    const macEngine = () => {
        const el = player && player._audio;
        return !!(el && el.__native && el._mode !== 'html');
    };
    function pushMpris() {
        if (!ownControls || !player) return;
        if (platform.os === 'macos' && !macEngine()) {
            if (mprisSig) { mprisSig = ''; mprisAt = null; platform.setNowPlaying({ title: '' }).catch(() => {}); }
            return;
        }
        const st = player.state();
        const td = st.trackData;
        if (!td || !td.title) return;
        const time = st.time || 0;
        const sig = [st.track, td.title, td.artist, td.album, td.cover, !!st.playing, Math.round(st.duration || 0)].join('|');
        const expected = mprisAt ? mprisAt.time + (mprisAt.playing ? (Date.now() - mprisAt.when) / 1000 : 0) : time;
        const seeked = !!mprisAt && sig === mprisSig && Math.abs(time - expected) > 2;
        if (sig === mprisSig && !seeked) return;
        mprisSig = sig;
        mprisAt = { time, playing: !!st.playing, when: Date.now() };
        platform.setNowPlaying({ id: String(st.track || ''), title: td.title, artist: td.artist || '', album: td.album || '', cover: td.cover || '', playing: !!st.playing, position: time, duration: st.duration || 0, seeked }).catch(() => {});
    }
    if (ownControls) setInterval(pushMpris, 1000);
    // Windows: the song's progress under the taskbar button, green while it
    // plays, yellow paused (taskbar.rs); sent when it moves by a thousandth.
    let taskbarSig = '';
    function pushTaskbarProgress() {
        if (!player || !platform.setTaskbarProgress) return;
        const st = player.state();
        const done = st.track && st.duration > 0 ? Math.min(1, (st.time || 0) / st.duration) : -1;
        const sig = `${Math.round(done * 1000)}|${!!st.playing}`;
        if (sig === taskbarSig) return;
        taskbarSig = sig;
        platform.setTaskbarProgress(done, !!st.playing).catch(() => {});
    }
    if (platform.desktop && platform.os === 'windows') setInterval(pushTaskbarProgress, 1000);
    else if (platform.desktop && platform.os === 'windows') platform.setNowPlaying({}).catch(() => {});

    // Mini-player (desktop): the state goes out at most four times a second
    // while it plays, at once on any change; commands come back.
    let miniTimer = null;
    function miniState() {
        if (!player) return { lang: getLang() };
        const st = player.state();
        const td = st.trackData;
        return td ? { title: td.title, artist: td.artist || '', cover: td.cover || '', playing: !!st.playing, liked: !!(st.track && library.isLiked && library.isLiked(st.track)), time: st.time || 0, duration: st.duration || 0,
            accent: getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim(), lang: getLang() } : { lang: getLang() };
    }
    const pushMini = () => { if (platform.desktop) platform.sendMini(miniState()).catch(() => {}); };
    async function openMini() {
        try {
            if (!(await platform.openMini())) return;
            pushMini();
            clearInterval(miniTimer);
            miniTimer = setInterval(() => { if (player && player.state().playing) pushMini(); }, 1000);
        } catch (e) { toast(t('app.miniFailed', { msg: e.message || e })); }
    }
    ctx.openMini = openMini;
    // From the mini-player: the window comes back, fills the screen, and
    // shows the full-screen « now playing »; closing that view gives the
    // screen back.
    // The full-screen « now playing » on a computer: a double click anywhere
    // but on its controls fills the screen, another gives the window back;
    // closing the view gives it back too. The web version uses the
    // browser's full screen.
    if (!platform.mobile) {
        const filled = () => (platform.desktop ? !!(root && root.classList.contains('is-fullscreen')) : !!document.fullscreenElement);
        const fill = (on) => {
            if (platform.desktop && typeof platform.setFullscreen === 'function') {
                if (root) root.classList.toggle('is-fullscreen', on);
                platform.setFullscreen(on).catch(() => {});
            } else if (on) document.documentElement.requestFullscreen?.().catch(() => {});
            else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        };
        let watched = null;
        document.addEventListener('dblclick', (e) => {
            const view = e.target.closest && e.target.closest('.mp-npfs.is-on');
            if (!view || e.target.closest('button, input, select, a, .lyr, .npfs__set, .npfs__ctl, .npfs__prog, .npd-row, .npd-ctx, .npfs__title, .npfs__artist')) return;
            e.preventDefault();
            fill(!filled());
            if (watched !== view) {
                watched = view;
                new MutationObserver(() => { if (!view.classList.contains('is-on') && filled()) fill(false); })
                    .observe(view, { attributes: true, attributeFilter: ['class'] });
            }
        });
        // A double right click goes from the full-screen « now playing » back to
        // the app, and from the app to it (Lucas, 6 nov.). Not where a right
        // click opens a menu of its own (a song's row, a card).
        let lastRight = null;
        document.addEventListener('contextmenu', (e) => {
            const view = e.target.closest && e.target.closest('.mp-npfs.is-on');
            if (view && !e.target.closest('input, textarea, .lyr, .sim, .npfs__set')) e.preventDefault();
            if (e.defaultPrevented && !view) { lastRight = null; return; }
            const now = Date.now();
            const twice = lastRight && now - lastRight.at < 450 && Math.hypot(e.clientX - lastRight.x, e.clientY - lastRight.y) < 24;
            lastRight = twice ? null : { at: now, x: e.clientX, y: e.clientY };
            if (!twice) return;
            e.preventDefault();
            if (view) {
                if (view.classList.contains('k-npfs-remote')) { const close = view.querySelector('[data-np="close"]'); if (close) close.click(); }
                else if (player) player.closeFullscreen();
            } else if (!e.target.closest('input, textarea, select, [contenteditable="true"], .sheet, .ctx-menu')) {
                if (player && (player.currentInfo().id || (remoteBar && remoteBar.shown()))) player.openFullscreen();
            }
        });
    }
    async function openFullscreenWindow() {
        await platform.showMain().catch(() => {});
        if (!player || !player.currentInfo().id || typeof platform.setFullscreen !== 'function') return;
        await platform.setFullscreen(true).catch(() => {});
        if (root) root.classList.add('is-fullscreen');
        openNowPlaying();
        const view = document.querySelector('.mp-npfs:not(.k-npfs-remote)');
        if (!view) return;
        const watch = new MutationObserver(() => {
            if (view.classList.contains('is-on')) return;
            watch.disconnect();
            if (root) root.classList.remove('is-fullscreen');
            platform.setFullscreen(false).catch(() => {});
        });
        watch.observe(view, { attributes: true, attributeFilter: ['class'] });
    }
    if (platform.desktop && typeof platform.onMiniCommand === 'function') {
        platform.onMiniCommand(({ cmd, time }) => {
            if (cmd === 'hello') return pushMini();
            if (cmd === 'show-main') return platform.showMain().catch(() => {});
            if (cmd === 'fullscreen') return openFullscreenWindow();
            if (!player) return;
            if (cmd === 'toggle') player.toggle();
            else if (cmd === 'next') player.next();
            else if (cmd === 'prev') player.prev();
            else if (cmd === 'seek' && Number.isFinite(time)) player.seek(time);
            else if (cmd === 'like' && player.state().track && library.toggleLike) library.toggleLike(player.state().track).then(() => pushMini()).catch(() => {});
            setTimeout(pushMini, 80);
        }).catch(() => {});
    }

    function attachPlayer(p) {
        player = p;
        uppwindLook.refresh();
        if (typeof p.extend === 'function') {
            autoplay = createAutoplay({ player: p, recommender, db, library, book, log: (x) => iosBridge.log(x) });
            // A row of Découvrir, or a lane of the suite (its ghosts, recommend.js), playing:
            // the next ghosts looked for ahead, the ones found nowhere taken out.
            // His own lists too (Lucas, 26 Nov.: a channel's playlist, « Suivant » at once): their names looked
            // for ahead, never taken out of them (`keep`).
            const discoverish = (c) => /^(discover:|artist-cat:|blend:)/.test(String((c && c.key) || '')) || !!(autoplay && autoplay.choices && (autoplay.choices() || {}).chosen);
            discoverKit.named.prepare(p, { ahead: platform.mobile && platform.os === 'ios' ? 6 : 0, isMine: () => true, keep: (c) => !discoverish(c) });
            discoverKit.cache.readopt().catch(() => {});
            // Lanes come (a list end, a song's radio) or one is chosen: the queue's chips follow.
            autoplay.onChange(() => { refreshQueueTab(); if (window.__kaonaFriends) window.__kaonaFriends.refreshQueue(); if (route.parts[0] === 'queue') scheduleRender(); });
        }
        setTimeout(() => { iosBridge.start(); spotifyApp.start(); dataUsage.start(); }, 1500);
        ytDock.attach(p);
        spotify.attach(p);
        albumJournal.attach(p);
        syncIdle();
        let coverFor = '';
        p.on(() => {
            fallback.onState(p.state());
            syncIdle();
            markPlaying();
            // The song playing and the next ones, from a Jellyfin folder: their own covers.
            const now = p.state().track || '';
            if (now !== coverFor && library.requestSongCovers) {
                coverFor = now;
                const q = p.queue();
                const ids = [now, ...(q.queue || q.user || []), ...(q.next || [])].slice(0, 6).map((x) => (x && typeof x === 'object' ? x.id : x));
                library.requestSongCovers(ids.map((id) => library.getTrackSync(id)).filter(Boolean));
            }
            lyricsPanel.onPlayerChange();
            if (similarPanel) similarPanel.onPlayerChange();
            if (barThumbs) barThumbs.paint();
            if (barOffline) barOffline.paint();
            if (qualityBadge) qualityBadge.paint(p.state());
            syncNowPlaying();
            resume.onPlayerChange();
            recent.note(p.state()).catch(() => {});
            credit.onPlayerChange();
            if (platform.desktop) {
                pushMini();
                discord.update(p.state());
                const st = p.state();
                pushTooltip();
                pushMpris();
                // Still « pause » while YouTube or Spotify starts: the button shows what is meant.
                const playingNow = !!(st.playing || (st.track && (ytDock.starting || spotify.starting)));
                if (playingNow !== lastTaskbar && platform.setTaskbarPlaying) { lastTaskbar = playingNow; platform.setTaskbarPlaying(playingNow).catch(() => {}); }
                // One sound at a time: Kaona Video pauses its film (app-switch.js).
                if (appSwitch) appSwitch.onPlayer(playingNow);
            }
            // The phone follows the track and play/pause, nothing finer: the
            // iPhone's widgets and Dynamic Island, the Android notification
            // and lock screen (ios-bridge.js).
            iosBridge.onPlayerChange();
            const cover = (p.state().trackData || {}).cover || '';
            if (cover !== lastCover) {
                lastCover = cover;
                if (accentOn && !themes.state().livingCover) applyAccentFromCover(cover);
                document.documentElement.toggleAttribute('data-sp-held', strictCover(cover));
                themes.onCoverChange(strictCover(cover) ? '' : cover).catch(() => {});
                if (appIcon) appIcon.onCover(cover).catch(() => {});
            }
            // The sidebar count and the queue screen follow the player's queue.
            const q = p.queue();
            const sig = q.now + '|' + q.queue.join(',') + '|' + q.next.join(',');
            if (sig !== queueSig) {
                queueSig = sig;
                fillQueue();
                renderSidebar();
                if (window.__kaonaFriends) window.__kaonaFriends.refreshQueue();
                if (route.parts[0] === 'queue') scheduleRender();
            }
        });
        fillQueue();
        renderSidebar();
        syncQueueButton();
        render().catch(console.error);
    }

    // Under 1000 px the player hides its full-screen button (music-player.css),
    // so on a phone the bar itself opens the "now playing" screen: a tap on
    // the cover, the title, or anywhere in the bar that is not a control.
    const compactBar = window.matchMedia('(max-width: 1000px)');
    function openNowPlaying() {
        if (player && player.currentInfo().id) player.openFullscreen();
    }
    if (bar) {
        bar.addEventListener('click', (e) => {
            if (!compactBar.matches || e.target.closest('button, a, input')) return;
            openNowPlaying();
        });
    }

    function onPlayerEvent(type, data) {
        // A Spotify song goes to the Spotify app: its error is not the fallback's.
        const toSpotify = spotifyApp.onEvent(type, data);
        if (!(toSpotify && type === 'error')) fallback.onEvent(type, data);
        if (type === 'error') iosBridge.log(`erreur de lecture : ${(data && (data.id || data.trackId)) || '?'} (${(data && data.reason) || 'inconnue'})`);
        if (type === 'navigate' && compactBar.matches) {
            openNowPlaying();
        } else if (type === 'navigate' && data && data.id) {
            const t = library.getTrackSync(data.id);
            if (t && t.albumKey) go('/album/' + encodeURIComponent(t.albumKey));
        } else if (type === 'like') {
            markPlaying();
            if (likesShown()) scheduleRender();
        }
    }

    renderSidebar();
    refreshHidden();
    refreshFolderPrefs();
    shelf.load().catch(() => {});
    folders.load().catch(() => {});
    // The radios' folder follows his stations, their order and what they play.
    liveRadios.onChange((what) => { if (what !== 'now') sidebarSoon(); else paintRadioNow(); });
    liveRadios.ready.then(() => { sidebarSoon(); setTimeout(() => { const ids = radiosOnScreen(); if (!document.hidden && ids.length) liveRadios.refreshAll(ids).catch(() => {}); }, 4000); });
    // The bar's radios scrolled into view: theirs asked (once a minute each at most, live-view.js).
    let radioScrollTimer = 0;
    document.addEventListener('scroll', (e) => {
        if (!(e.target && e.target.querySelector && e.target.querySelector('.nav__radio'))) return;
        clearTimeout(radioScrollTimer);
        radioScrollTimer = setTimeout(() => { const ids = radiosOnScreen(); if (ids.length) liveRadios.refreshAll(ids).catch(() => {}); }, 800);
    }, { capture: true, passive: true });
    // Digging's albums once the Spotify source is known (at start, or linked later).
    library.onChange((what) => { if (what === 'ready' || what === 'servers' || what === 'account-sources') refreshDigging(); });
    refreshDigging();
    // « Titres likés » made once the sources are read, out of the way (library.js likedEverywhere):
    // opened from Home, it shows at once (Lucas, 17 Nov.).
    let likedWarm = 0;
    // The pictures of his Kaona playlists (playlist-art.js): read once, drawn again when one changes.
    loadPlaylistArt(db).then(() => { dataVer += 1; sidebarSoon(); scheduleRender(); }).catch(() => {});
    // His favourite albums (album-likes.js): the hearts on the covers, « Favoris en premier ».
    loadAlbumLikes(db).then(() => { dataVer += 1; scheduleRender(); }).catch(() => {});
    loadFollowed(db).catch(() => {});
    // The friends' panel (friends-panel.js): its button in the top bar (desk-layout.js), on a computer.
    // A phone has no panel: the same rows in the profile's Friends tab.
    // The bell left of Messages (music-bell.js, Lucas 4 Dec.: the same round buttons as Kaona Video's bar).
    window.__kaonaBell = setupMusicBell({ go });
    window.__kaonaFriends = setupFriendsPanel({ kaona, go, library, platform, getPlayer: () => player, toast, autoOpen: !platform.mobile,
        // The panel's queue and history tabs: the same rows as the pages' (views.viewQueue, history-view.js).
        queueBody: () => views.viewQueue(ctx, { embedded: true }),
        historyBody: () => viewHistory(ctx),
        onState: () => syncQueueButton() });
    if (!platform.mobile) sidebarSoon();
    // « Partager » on the pages and the messages between members (share-menu.js, inbox.js): the inbox's button by the friends'.
    // A phone too (Lucas, 21 nov.): the menu as a sheet, the inbox full screen with its button on the home's top bar.
    setupShare({ kaona, platform, toast });
    window.__kaonaInbox = setupInbox({ kaona, platform, go, library, getPlayer: () => player, friends: window.__kaonaFriends || null, toast, getCtx: () => ctx });
    // The terms of use before the first message (App Store rule 1.2): kaona-api refuses it until they are accepted,
    // the client shows them here and sends again (kaona-client withTerms, terms-gate.js).
    if (typeof kaona.setTermsHook === 'function') kaona.setTermsHook(({ url }) => {
        // The panel drawn in Video's frame: the dialog there too, else it would open in the hidden Music.
        const where = window.__kaonaInbox && typeof window.__kaonaInbox.hostRoot === 'function' ? window.__kaonaInbox.hostRoot() : null;
        return showTermsGate({ url, platform, ...(where || {}) });
    });
    // An action refused for the kind of session (a device code, a media server): signed in by e-mail here, then it goes on.
    if (typeof kaona.setAccessHook === 'function') kaona.setAccessHook(async ({ text }) => {
        const where = window.__kaonaInbox && typeof window.__kaonaInbox.hostRoot === 'function' ? window.__kaonaInbox.hostRoot() : null;
        const r = await emailSignIn({ kaona, device: views.deviceName(platform), text, ...(where || {}) });
        if (r === 'other') throw new Error(t('access.other'));
        return r === 'same';
    });
    // What the account may see (Spotify), read again at each start: kept for the next one (kaona-client features).
    // Its isAdmin opens Digging (canMyDiscover): the side bar and the screen drawn again once it is known.
    if (typeof kaona.refreshAccount === 'function' && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn()) kaona.refreshAccount().then(() => { markStrict(); sidebarSoon(); scheduleRender(); spotify.start().catch(() => {}); spotifyApp.refresh(); }).catch(() => {});
    if (platform.mobile) { renderTopbar(); if (typeof kaona.onChange === 'function') kaona.onChange(() => renderTopbar()); }
    // Shared playlists and the film night with a friend: on a computer for now (kaona-player-windows).
    if (!platform.mobile) { setupShared({ kaona, library, toast, go, getPlayer: () => player, onChange: () => sidebarSoon() }); setupDuo({ kaona, library, getPlayer: () => player, toast, bar, go, notify: platform.notify }); }
    onPlaylistArt(() => { dataVer += 1; sidebarSoon(); scheduleRender(); });
    library.onChange((what) => {
        if (what !== 'ready' && what !== 'servers' && what !== 'playlists') return;
        clearTimeout(likedWarm);
        likedWarm = setTimeout(() => {
            const run = () => { if (typeof library.likedEverywhereKept === 'function') library.likedEverywhere().catch(() => {}); };
            if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 }); else run();
        }, 6000);
    });
    // Phone gestures and the action sheet (mobile.js). Pulling a screen down
    // reloads the servers' albums and the account's sources.
    setupMobile({
        book, why: whyOf, recoScores: openRecoScores,
        // The queue's tab of the « now playing » sheet: the /queue page's own rows and tools.
        queueBody: (o = {}) => views.viewQueue({ ...ctx, go: o.go || go }, { embedded: true, onNow: o.onNow, firstRows: o.firstRows }),
        main, bar, library, go, toast, back, systemBack, radio, together, feedback, peekBack, canBack, openJam: jamView ? () => jamView.open() : null,
        // « Suivre ma foulée », from the now playing screen's menu (made after this: asked when needed).
        stride: () => ctx.stride,
        // « Titres similaires » under the player's lyrics: the crossed sources' mix for that song (no SoundCloud search spent).
        similar: (track) => recommender.choices([track], { n: 8, soundcloud: 'kept' }).then((c) => c.lanes.mix || []),
        // Android: the system's audio output picker (Bluetooth, speakers, car).
        outputs: typeof platform.showAudioOutputs === 'function' ? () => platform.showAudioOutputs() : null,
        // iPhone: the system's output picker (AirPlay, Bluetooth), opened by the engine (KaonaRoutePicker).
        routePicker: platform.os === 'ios' && platform.nativeAudio && typeof platform.audioCommand === 'function' ? () => platform.audioCommand('route-picker', {}) : null,
        // iPhone and Android: the native engine's levels for the now playing visualizer (KaonaMeter);
        // none when the iPhone plays through the page (Réglages › Son).
        meter: (platform.os === 'ios' || platform.os === 'android') && platform.nativeAudio && typeof platform.audioCommand === 'function' ? (on) => platform.audioCommand('meter', { on }) : null,
        getPlayer: () => player,
        addToPlaylist: (ids) => choosePlaylist(ids),
        replace,
        // A new copy for the song playing (the FLAC twin) applies at once.
        restart: (id) => fallback.restart(id),
        // The month's mobile data under the player (data-usage.js).
        dataUsage,
        sleep,
        refresh: async () => { await Promise.all([library.refreshServers(), library.syncSources().catch(() => {})]); toast(t('app.libraryUpdated')); },
        // What the output does (the « Sortie » line and the pill's colour), once attached.
        audioOut: () => ctx.audioOut || null,
        // « Son » in the now playing screen's menu: the speed and its effects, and the name of an equalizer's preset.
        fx: () => ctx.fx || null,
        ask: (title, v) => views.promptSheet(title, v),
        // The bar's pill: mobile.js's on the phones, quality-badge.js's on the computer.
        barQuality: !!platform.mobile,
    });
    setupSpotifyRemote(spotifyApp);
    // Réglages › Langue: everything the shell drew is drawn again, the
    // mini-player and the tray menu follow (no reload).
    // A Mac's menu bar and Dock menu come with them (macos.rs, `set_labels`).
    const MAC_MENU = ['about', 'settings', 'services', 'hide', 'hideOthers', 'showAll', 'edit', 'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'playback', 'window', 'minimize', 'zoom', 'fullscreen', 'closeWindow', 'front'];
    const trayLabels = () => ({
        ...Object.fromEntries(['show', 'toggle', 'prev', 'next', 'like', 'mini', 'quit'].map((id) => [id, t('desktop.tray.' + id)])),
        radio: t('row.similar'),
        ...(platform.os === 'macos' ? {
            ...Object.fromEntries(MAC_MENU.map((id) => [id, t('desktop.macMenu.' + id, { name: APP_NAME })])),
            dockPlay: t('common.play'),
            dockPause: t('common.pause'),
        } : {}),
    });
    const pushTray = () => { if (platform.desktop && typeof platform.setTrayLabels === 'function') platform.setTrayLabels(trayLabels()).catch(() => {}); };
    pushTray();
    onLangChange(() => {
        dataVer += 1;
        renderSidebar();
        renderTabs();
        render().catch(console.error);
        pushMini();
        pushTray();
        pushTooltip();
        if (player) discord.update(player.state());
    });
    // The position read again every 10 s: when the player's clock is put right late (Spotify's, which corrects it
    // by polling), the card Discord shows follows it even if no change event came (Lucas, 29 Nov.: 0:10 on Kaona's
    // card, 1:06 on Spotify's). discord.update sends only what changed.
    if (platform.desktop) setInterval(() => { if (player && discord.enabled) discord.update(player.state()); }, 10000);

    // The volume bus (normalization, fades) is set from the settings.
    function attachBus(b) { ctx.bus = b; }
    // « En cours » for Last.fm and ListenBrainz (src/app/scrobble-view.js), for Réglages.
    function attachAnnouncer(a) { ctx.announcer = a; }
    // The output and the equalizer of this computer (audio-output.js).
    function attachAudioOutput(o) {
        ctx.audioOut = o;
        soundPopover();
    }
    // Desktop: one glass panel for speed, effects and the equalizer, before the
    // devices button (sound-popover.js, Lucas 4 nov.).
    let soundPop = null;
    function soundPopover() {
        if (platform.mobile) return;
        if (soundPop) soundPop.refresh();
        else soundPop = setupSoundPopover({ bar, getAudioOut: () => ctx.audioOut, getFx: () => ctx.fx, toast, isPlaying: () => !!(player && player.state().playing), ask: (title, v) => views.promptSheet(title, v) });
    }
    function attachCrossfade(c) { ctx.crossfade = c; }
    function attachFx(f, stride = null) {
        ctx.fx = f;
        ctx.stride = stride; // « Suivre ma foulée » (stride.js), where there is one
        soundPopover();
    }
    // Kaona Connect (src/app/connect.js), for the Devices page.
    let remoteBar = null;
    function attachConnect(c) {
        ctx.connect = c;
        // The bar's devices button, next to the queue (desktop and web).
        if (!platform.mobile) setupDevicesMenu({ bar, connect: c, getAudioOut: () => ctx.audioOut, toast, go, here: () => platform.thisDevice, together: platform.kind === 'tauri' ? together : null, openJam: jamView ? () => jamView.open() : null });
        // The iPhone: Kaona pauses while its Spotify app plays (spotify-app.js).
        c.setStarting(() => ytDock.starting || spotify.starting || spotifyApp.playing);
        // Another device plays: the computer's bar shows it and drives it (remote-bar.js).
        if (!platform.mobile) remoteBar = setupRemoteBar({ bar, connect: c, getPlayer: () => player, toast });
        // Discord on this computer shows what the phone plays (discord.js, relay), even hidden in the tray.
        if (platform.desktop && ctx.discord) c.watch((list, at) => ctx.discord.relay((list || []).filter((d) => { const ref = d && d.state && d.state.track && d.state.track.ref; return !ref || library.keepable([ref]).length > 0; }), at), { background: true });
        // The phone's devices button, in the mini-player and « en cours ».
        setupDevices({ connect: c, kind: platform.kind === 'tauri' ? (platform.mobile ? 'mobile' : 'desktop') : 'web' });
    }

    let suggestedPill = null;
    function paintSuggested(st) {
        const holder = document.querySelector('.mp-bar .mu-np__txt');
        if (!holder) return;
        if (!suggestedPill || !holder.contains(suggestedPill)) {
            suggestedPill = document.createElement('span');
            suggestedPill.className = 'k-reco';
            holder.append(suggestedPill);
        }
        // Hovered or focused: « Pourquoi ce titre ? » (reco-why.js); a click, the same as a sheet.
        // A button with a mouse only: a touch screen (VoiceOver, TalkBack) opens it by the « … » menus.
        const mouse = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover)').matches;
        if (mouse !== (suggestedPill.getAttribute('role') === 'button')) {
            if (mouse) { suggestedPill.tabIndex = 0; suggestedPill.setAttribute('role', 'button'); } else { suggestedPill.removeAttribute('tabindex'); suggestedPill.removeAttribute('role'); }
        }
        const label = st && st.track && !(st.trackData && st.trackData.via) ? book.label(st.track) : '';
        suggestedPill.hidden = !label;
        if (label) { if (suggestedPill.dataset.whyId !== st.track) suggestedPill.dataset.whyId = st.track; } else delete suggestedPill.dataset.whyId;
        const text = label ? t('reco.suggestedBy', { sources: label }) : '';
        if (suggestedPill.textContent !== text) suggestedPill.textContent = text;
    }
    // The card over the badges (the bar's pill, the queue's tags) and the lanes' chips, with a mouse.
    const trackOf = (id) => {
        const st = player ? player.state() : null;
        return library.getTrackSync(id) || (player && player.getTrack(id)) || (st && st.track === id ? st.trackData : null);
    };
    setupWhyCard({
        why: whyOf, by: (id) => book.by(id), track: trackOf, stats: openRecoScores,
        open: (id) => { const tr = trackOf(id); if (tr) openWhySheet({ ...tr, id }); },
    });

    return {
        themes,
        radioShelf: shelf,
        refreshFolderPrefs, shareFolderNames,
        attachBus, attachConnect, attachAnnouncer, attachAudioOutput, attachCrossfade, attachFx, attachPlayer, onPlayerEvent,
        // The iPhone's widgets and Siri ask for these (ios-bridge.js).
        playItem: (k, i) => iosBridge.playItem(k, i), playQuery: (q) => iosBridge.playQuery(q), log: (t) => iosBridge.log(t), onQueueToggle, go, back, toast, render, choosePlaylist, replace,
        // « Partager › Kaona » (share.js, the iPhone's share extension).
        // The phone's own downloads, recorded when it says it made some (KaonaDownloads.kt).
        offlineKeeper,
        together,
        // Home's « récents », when another device's list arrives (main.js, settings-sync.js).
        recent,
        // The live radios (host-common.js plays their stations as songs of passage).
        liveRadios,
        radioKeep,
        jam,
        // Songs opened with Kaona (open_url.rs, drop.js).
        // On the iPhone a file of the Files app, with the place it came from (KaonaEntry.openFile).
        openFiles: (paths, from) => { if (openedFiles) openedFiles.open(paths, from); else if (openFiles) openFiles(paths); },
        openedFiles,
        // Read again when another device's votes arrive (main.js, settings-sync.js).
        feedback,
        // Read again when its settings arrive from the account (main.js): Discord's application.
        discord,
        share: (shared) => createShare({ library, fetchImpl: platform.fetchImpl, toast, getPlayer: () => player, go, openSheet: openActionSheet, choosePlaylist, log: (t) => iosBridge.log(t) }).handle(shared),
        onEngineAudio: (audio) => { ytDock.setAudio(audio); spotify.setAudio(audio); },
        // The iPhone's Spotify app as the player's clock (spotify-app.js transport(), host-common.js).
        spotifyTransport: () => spotifyApp.transport(),
        // A server's song cut while it played, held until it goes on (fallback.js).
        heldTransport: () => fallback.transport(),
        onTrackLoad: (id) => fallback.onLoad(id),
        spotifyLoadSource: (audio, t, src) => spotifyApp.loadSource(audio, t, src),
        spotifyPlays: (id) => spotifyApp.plays(id),
        onBarPaint: (st) => { fallback.onBarPaint(st); paintSuggested(st); if (qualityBadge) qualityBadge.paint(st); if (platform.bitPerfect) lockBarVolume(bar); },
        // The bar shows another device (remote-bar.js): full screen is that device's song.
        openFullscreen: () => !!(remoteBar && remoteBar.shown() && openRemoteNowPlaying()),
    };
}
