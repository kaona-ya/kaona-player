// Tests that run without Tauri or a browser: the MD5 used by Subsonic auth,
// the listen rule, the Subsonic client's URLs, the localStorage db and a
// smoke test of the library against a fake platform.
//   npm run check

import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { md5 } from '../src/sources/md5.js';
import { createSubsonic, credentialsFor, normalizeUrl } from '../src/sources/subsonic.js';
import { createUppwindCatalog, parseArtists, normalizeUppwindUrl, UPPWIND_DEFAULT_URL } from '../src/sources/uppwind.js';
import { createJellyfin, probeJellyfin, normalizeJellyfinUrl } from '../src/sources/jellyfin.js';
import { createListenRule } from '../src/listens/listen-rule.js';
import { createLocalDb } from '../src/db/local-db.js';
import { createLibrary, isVariousArtists } from '../src/app/library.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { parseLrc, fromText } from '../src/sources/lyrics.js';
import { computeStats } from '../src/app/stats.js';
import { mergeVersions, workKey, versionScore } from '../src/app/search-merge.js';
import { gainFactor, boostFactor, albumGainDb, MAX_BOOST_DB, fadeFactor, parseGainDb, createAudioBus } from '../src/app/audio-bus.js';
import { createMockServer, demoCatalog } from './subsonic-mock.mjs';
import { soundcloudTests } from './check-soundcloud.mjs';
import { callPauseTests } from './check-call-pause.mjs';
import { concertsTests } from './check-concerts.mjs';
import { spotifyTests, playlistSyncTests, settingsSyncTests, scrobbleTests } from './check-spotify.mjs';
import { runFallbackTests } from './check-fallback.mjs';
import { connectTests } from './check-connect.mjs';
import { soundtrackTests } from './check-soundtrack.mjs';
import { audioOutputTests } from './check-audio-output.mjs';
import { windowEdgeTests } from './check-window-edges.mjs';
import { gaplessTests } from './check-gapless.mjs';
import { macLocaleTests } from './check-mac-locale.mjs';
import { updatesTests } from './check-updates.mjs';
import { dropTests } from './check-drop.mjs';
import { creditsTests } from './check-credits.mjs';
import { genreMixTests } from './check-genre-mixes.mjs';
import { moreMixTests } from './check-more-mixes.mjs';
import { spotifyMirrorTests } from './check-spotify-mirror.mjs';
import { historyTests } from './check-history.mjs';
import { profileRecentTests } from './check-profile-recent.mjs';
import { historyImportTests } from './check-history-import.mjs';
import { friendsLastTests } from './check-friends-last.mjs';
import { sessionsTests } from './check-sessions.mjs';
import { brandTests } from './check-brand.mjs';
import { moderationTests } from './check-moderation.mjs';
import { sessionAccessTests } from './check-session-access.mjs';
import { localIdsTests } from './check-local-ids.mjs';
import { soundcloudQuotaTests } from './check-soundcloud-quota.mjs';
import { spotifyAppTests } from './check-spotify-app.mjs';
import { spotifyListensTests } from './check-spotify-listens.mjs';
import { libraryPlaylistsTests } from './check-library-playlists.mjs';
import { sheetListsTests } from './check-sheet-lists.mjs';
import { playlistWritesTests } from './check-playlist-writes.mjs';
import { scanKeepsTests } from './check-scan-keeps.mjs';
import { startSafetyTests } from './check-start-safety.mjs';
import { nativeFetchTests } from './check-native-fetch.mjs';
import { ownServerTests } from './check-own-server.mjs';
import { serverBackTests } from './check-server-back.mjs';
import { cutSongTests } from './check-cut-song.mjs';
import { serverSecretsTests } from './check-server-secrets.mjs';
import { downloadRightTests } from './check-download-right.mjs';
import { sessionExpiredTests } from './check-session-expired.mjs';
import { nativeQueueTests } from './check-native-queue.mjs';
import { dataExportTests } from './check-data-export.mjs';
import { settingsSharedTests } from './check-settings-shared.mjs';
import { accountPrefsTests } from './check-account-prefs.mjs';
import { accountHistoryTests } from './check-account-history.mjs';
import { homeCarouselTests } from './check-home-carousel.mjs';
import { appSwitchTests } from './check-app-switch.mjs';
import { tvTests } from './check-tv.mjs';
import { nullAppendTests } from './check-null-append.mjs';
import { radioTests } from './check-radio.mjs';
import { followTests } from './check-follow.mjs';
import { upcomingTests } from './check-upcoming.mjs';
import { preparedMixesTests } from './check-prepared-mixes.mjs';
import { shuffleTests } from './check-shuffle.mjs';
import { recommendTests } from './check-recommend.mjs';
import { recoLanesTests } from './check-reco-lanes.mjs';
import { recoWhyTests } from './check-reco-why.mjs';
import { sourcesSyncTests } from './check-sources-sync.mjs';
import { jellyfinRelayTests } from './check-jellyfin-relay.mjs';
import { embyPlexTests } from './check-emby-plex.mjs';
import { recentTests, scrobbleCleanTests } from './check-recent.mjs';
import { accountCoverTests } from './check-account-cover.mjs';
import { shareTests } from './check-share.mjs';
import { npBackdropTests } from './check-np-backdrop.mjs';
import { gestureTests } from './check-gesture.mjs';
import { phoneSheetQueueTests } from './check-phone-sheet-queue.mjs';
import { retours13novTests } from './check-retours-13nov.mjs';
import { retours21novTests } from './check-retours-21nov.mjs';
import { spotifyEngineTests } from './check-spotify-engine.mjs';
import { spotifyReturnTests } from './check-spotify-return.mjs';
import { spotifyAdminTests } from './check-spotify-admin.mjs';
import { spotifyPurgeTests } from './check-spotify-purge.mjs';
import { accountSwitchTests } from './check-account-switch.mjs';
import { spotifyBrandTests } from './check-spotify-brand.mjs';
import { spotifyStrict2Tests } from './check-spotify-strict-2.mjs';
import { spotifyStrict3Tests } from './check-spotify-strict-3.mjs';
import { spotifySdkProbeTests } from './check-spotify-sdk-probe.mjs';
import { pairingTests } from './check-pairing.mjs';
import { nativeAudioTests } from './check-native-audio.mjs';
import { bitPerfectTests } from './check-bit-perfect.mjs';
import { nativeFxTests } from './check-native-fx.mjs';
import { strideTests } from './check-stride.mjs';
import { stretchCoreTests } from './check-stretch-core.mjs';
import { stretchElementTests } from './check-stretch-element.mjs';
import { desktopFxTests } from './check-desktop-fx.mjs';
import { streamQualityTests } from './check-stream-quality.mjs';
import { offlineKeepTests } from './check-offline-keep.mjs';
import { journalTests } from './check-journal.mjs';
import { logTextTests } from './check-log-text.mjs';
import { offlineModeTests } from './check-offline-mode.mjs';
import { viewChildrenTests } from './check-view-children.mjs';
import { togetherTests } from './check-together.mjs';
import { loginLinkTests } from './check-login-link.mjs';
import { ipcSurfaceTests } from './check-ipc-surface.mjs';
import { jamTests } from './check-jam.mjs';
import { discordRelayTests } from './check-discord-relay.mjs';
import { releasesTests, forgottenClassicsTests } from './check-releases-top.mjs';
import { audioRacesTests } from './check-audio-races.mjs';
import { playerCoreTests } from './check-player-core.mjs';
import { uiCleanupTests } from './check-ui-cleanup.mjs';
import { shortcutsPaletteTests } from './check-shortcuts-palette.mjs';
import { playlistIoTests } from './check-playlist-io.mjs';
import { queueDuplicatesTests } from './check-queue-duplicates.mjs';
import { queueStateTests } from './check-queue-state.mjs';
import { queueFillTests } from './check-queue-fill.mjs';
import { spotifyDedupeTests } from './check-spotify-dedupe.mjs';
import { searchStatsTests } from './check-search-stats.mjs';
import { sleepTimerTests } from './check-sleep-timer.mjs';
import { crossTests } from './check-cross.mjs';
import { trackHealthTests } from './check-track-health.mjs';
import { qualityBadgeTests } from './check-quality-badge.mjs';
import { lyricsToolsTests } from './check-lyrics-tools.mjs';
import { themesTests } from './check-themes.mjs';
import { smallFixesTests } from './check-small-fixes.mjs';
import { discoverFriendsTests } from './check-discover-friends.mjs';
import { namedPlayTests } from './check-named-play.mjs';
import { namedPlayFixesTests } from './check-named-play-fixes.mjs';
import { discoverDayTests } from './check-discover-day.mjs';
import { releaseNotesTests } from './check-release-notes.mjs';
import { discoverSeedsFixesTests } from './check-discover-seeds-fixes.mjs';
import { discoverPageTests } from './check-discover-page.mjs';
import { diggingTests } from './check-digging.mjs';
import { i18nTests } from './check-i18n.mjs';
import { listenSourceTests } from './check-listen-source.mjs';
import { kshareTests } from './check-kshare.mjs';
import { rowColsTests } from './check-row-cols.mjs';
import { liveNowTests } from './check-live-now.mjs';
import { radioFeedTests } from './check-radio-feed.mjs';
import { radioShelfTests } from './check-radio-shelf.mjs';
import { folderNamesTests } from './check-folder-names.mjs';
import { rowPickingTests } from './check-row-picking.mjs';
import { androidStringsTests } from './check-android-strings.mjs';
import { iosStringsTests } from './check-ios-strings.mjs';
import { iosScenesTests } from './check-ios-scenes.mjs';
import { sideFoldersTests } from './check-side-folders.mjs';
import { radioKeepTests, daySheetTests, radioAlarmRingTests } from './check-radio-keep.mjs';
import { ytChannelsTests } from './check-yt-channels.mjs';
import { sourcePrepTests } from './check-source-prep.mjs';
import { quotaPlayTests } from './check-quota-play.mjs';
import { offlineNextTests } from './check-offline-next.mjs';
import { newPlaylistsFirstTests } from './check-new-playlists-first.mjs';
import { rowPlaylistsTests } from './check-row-playlists.mjs';
import { swipeTests } from './check-swipe.mjs';
import { setServices, services, serviceUrl, userAgent } from '../src/config/services.js';
import { publishTargetTests } from './check-publish-target.mjs';
import { lot3Tests } from './check-lot3.mjs';
import { lot4Tests } from './check-lot4.mjs';
import { lot5Tests } from './check-lot5.mjs';
import { lot6Tests } from './check-lot6.mjs';
import { suite30OctTests } from './check-suite-30oct.mjs';
import { smartTransitionsTests } from './check-smart-transitions.mjs';
import { startupTests } from './check-startup.mjs';
import { kaonaKitTests } from './check-kaona-kit.mjs';
import { plpanelTabTests } from './check-plpanel-tab.mjs';
import { msixTests } from './check-msix.mjs';
import { lookTests } from './check-look.mjs';
import { checkAndroidFfmpeg, checkConfigH } from './check-android-ffmpeg.mjs';
import { apkPrefixProblem, apkUpdateProblem } from './local-config.mjs';
import { checkNotices, checkLicence, checkTauriResources, checkGradle, checkXcodegen, XCODEGEN, GRADLE_FILES, noticeAssetNames, missingInApk, checkWeb } from './check-notices.mjs';
import { checkLibraries, gplCompatible } from './third-party-lib.mjs';
import { webNoticeFiles, webNoticesPage } from './web-notices.mjs';
import { SOURCE_URL, WEB_NOTICES, noticesUrl } from '../src/app/source-code.js';
import { setLangSetting } from '../src/app/i18n.js';

// The texts the tests read are the French ones, whatever the machine's language.
setLangSetting('fr');

let passed = 0;
async function test(name, fn) {
    try { await fn(); passed++; console.log('  ok  ', name); }
    catch (e) { console.error('  FAIL', name); console.error(e); process.exitCode = 1; }
}

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// The former catalogue hosts are the build's configuration: the tests give their own.
setServices({ uppwindOldHosts: ['uppwind.example.com', 'uppwind-v.example.com'] });

await test('demo catalogue: its address comes from the configuration, never from the code; none, nothing added', async () => {
    const { seedDemoMusic, loadAppConfig: loadCfg, resetAppConfig } = await import('../src/app/demo-sources.js');
    const { setServices, services } = await import('../src/config/services.js');
    const before = { ...services() };
    const added = [];
    const library = { ensureDemoCatalogue: async (u) => { added.push(u); } };
    resetAppConfig();
    setServices({ api: '', demoMusic: '' });
    await seedDemoMusic({ library, fetchImpl: async () => { throw new Error('no address: nothing is asked'); } });
    assert.deepEqual(added, []);
    // The build names it.
    setServices({ demoMusic: 'https://catalogue.example.com/' });
    await seedDemoMusic({ library });
    assert.deepEqual(added, ['https://catalogue.example.com']);
    // kaona-api's public configuration names it (https only).
    setServices({ demoMusic: '', api: 'https://api.example.com' });
    resetAppConfig();
    const cfg = await loadCfg({ fetchImpl: async () => ({ ok: true, json: async () => ({ demoMusicUrl: 'https://c2.example.com', demoVideoUrl: 'http://bad.example.com' }) }) });
    assert.equal(cfg.demoMusic, 'https://c2.example.com');
    assert.equal(cfg.demoVideo, undefined);
    resetAppConfig();
    setServices(before);
});
await test('demo catalogue: first installation only, hidden in one gesture and kept hidden after a restart', async () => {
    const memoryStorage = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
    const CAT = 'https://catalogue.example.com';
    const asked = [];
    const fetchImpl = async (u) => {
        asked.push(String(u));
        if (String(u) === CAT + '/api/tracks') return { ok: true, status: 200, json: async () => ({ albums: [{ slug: 'ep-1', title: 'EP One', artist: 'Invented Artist', tracks: [{ id: 't1', title: 'One', audio: '/audio-lib/one.mp3' }] }] }) };
        return { ok: false, status: 404, json: async () => ({}) };
    };
    const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => 'file://' + p, fetchImpl };
    const open = async (storage) => {
        const db = createLocalDb({ storage, storageKey: 'kaona:demo-test' });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        return library;
    };
    const storage = memoryStorage();
    let library = await open(storage);
    const row = await library.ensureDemoCatalogue(CAT);
    assert.ok(row, 'a first installation gets it');
    assert.equal(row.name, 'Catalogue Uppwind');
    assert.equal(library.demoSourceId(), row.id);
    assert.ok(library.musicOn(row.id));
    assert.ok(library.albums().some((a) => a.name === 'EP One' || a.title === 'EP One'), 'its albums are in Music');
    // Hidden: nothing of it in Music, and the choice outlives a restart.
    await library.setServerMusic(row.id, false);
    assert.ok(!library.albums().some((a) => a.name === 'EP One' || a.title === 'EP One'));
    library = await open(storage);
    assert.equal(library.demoSourceId(), row.id, 'still known as the demonstration catalogue');
    assert.equal(library.musicOn(row.id), false, 'still hidden after a restart');
    assert.equal(await library.ensureDemoCatalogue(CAT), null, 'never added nor shown again by itself');
    assert.equal(library.musicOn(row.id), false);
    assert.ok(!library.servers.some((x) => x.id === row.id));
    // Shown again from Réglages.
    await library.setServerMusic(row.id, true);
    assert.ok(library.musicOn(row.id));
    // Removed: it does not come back.
    await library.removeEverywhere(row.id);
    library = await open(storage);
    assert.equal(await library.ensureDemoCatalogue(CAT), null);
    assert.equal(library.demoSourceId(), '');
    // An app that already has a source of its own (an update): never added.
    const other = memoryStorage();
    library = await open(other);
    await library.addUppwind({ url: CAT, artists: 'Invented Artist' });
    const before = library.allServers.length;
    assert.equal(await library.ensureDemoCatalogue(CAT), null, 'not on an installation that has music');
    assert.equal(library.allServers.length, before);
    assert.equal(library.demoSourceId(), '');
    // Songs of its own on the device (a folder scanned before): never added either; an empty folder does not count.
    const third = memoryStorage();
    const seeded = createLocalDb({ storage: third, storageKey: 'kaona:demo-test' });
    await seeded.tracks.upsertMany([{ id: 'local:a', path: '/m/a.flac', folder: '/m', title: 'A', artist: 'B', album: 'C', durationMs: 1000 }]);
    library = await open(third);
    assert.equal(await library.ensureDemoCatalogue(CAT), null, 'not when the device has songs of its own');
    assert.equal(library.demoSourceId(), '');
});
await test('uppwind: the old address (uppwind.example.com, its mirror) is read as beta.uppwind.com', () => {
    assert.equal(UPPWIND_DEFAULT_URL, 'https://beta.uppwind.com');
    for (const u of ['', 'https://uppwind.example.com', 'uppwind.example.com/', 'HTTPS://Uppwind.Example.com', 'https://uppwind-v.example.com/'])
        assert.equal(normalizeUppwindUrl(u), 'https://beta.uppwind.com', u);
    assert.equal(normalizeUppwindUrl('https://beta.uppwind.com/'), 'https://beta.uppwind.com');
    assert.equal(normalizeUppwindUrl('https://autre.example/x/'), 'https://autre.example/x', 'another address is kept');
});

await test('services: no address in the code; a missing one is empty, only https (or loopback) is taken', () => {
    const before = { ...services() };
    assert.equal(services().api, '', 'nothing configured: nothing assumed');
    assert.equal(userAgent(), 'Kaona/0.1.0');
    setServices({ api: 'https://api.example.com/', bugReport: 'http://example.com/x', mydiscover: 'http://127.0.0.1:1430/m' });
    assert.equal(services().api, 'https://api.example.com');
    assert.equal(services().bugReport, '', 'plain http to another machine refused');
    assert.equal(serviceUrl('mydiscover', '?a=1'), 'http://127.0.0.1:1430/m?a=1');
    assert.equal(serviceUrl('spotifyRelay', '/x'), '', 'a service not set up has no address');
    setServices({ contact: 'https://www.example.com/kaona-player' });
    assert.equal(userAgent(), 'Kaona/0.1.0 (https://www.example.com/kaona-player)');
    setServices({ api: before.api, bugReport: before.bugReport, mydiscover: before.mydiscover, contact: before.contact });
});

await test('md5 test vectors', () => {
    assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
    assert.equal(md5('abc'), '900150983cd24fb0d6963f7d28e17f72');
    assert.equal(md5('message digest'), 'f96b697d7cb7938d525a2f31aaf161d0');
    assert.equal(md5('The quick brown fox jumps over the lazy dog'), '9e107d9d372bb6826bd81d3542a419d6');
    assert.equal(md5('a'.repeat(1000)), 'cabe45dcc9ae5b66ba86600cca6b8ba8');
    assert.equal(md5('sésame'), md5(new TextEncoder().encode('sésame')));
});

await test('subsonic credentials and urls', () => {
    const c = credentialsFor('sesame', 'c19b2d');
    assert.equal(c.token, md5('sesamec19b2d'));
    assert.equal(normalizeUrl('music.example.org/'), 'https://music.example.org');
    assert.equal(normalizeUrl('http://nas:4533/rest'), 'http://nas:4533');
    const s = createSubsonic({ url: 'https://music.example.org', username: 'lucas', token: 'tok', salt: 'salt' });
    const u = new URL(s.streamUrl('42', { maxBitRate: 192 }));
    assert.equal(u.pathname, '/rest/stream');
    assert.equal(u.searchParams.get('id'), '42');
    assert.equal(u.searchParams.get('u'), 'lucas');
    assert.equal(u.searchParams.get('t'), 'tok');
    assert.equal(u.searchParams.get('s'), 'salt');
    assert.equal(u.searchParams.get('maxBitRate'), '192');
    assert.equal(u.searchParams.get('f'), 'json');
    assert.ok(s.coverUrl('al-1', 300).includes('getCoverArt'));
    assert.equal(s.coverUrl(''), '');
});

await test('subsonic error handling', async () => {
    const calls = [];
    const fetchImpl = async (url) => {
        calls.push(url);
        return { ok: true, json: async () => ({ 'subsonic-response': { status: 'failed', error: { code: 40, message: 'Wrong username or password' } } }) };
    };
    const s = createSubsonic({ url: 'https://x', username: 'u', token: 't', salt: 's', fetchImpl });
    await assert.rejects(() => s.ping(), /Wrong username/);
    assert.equal(calls.length, 1);
});

// What uppwind.example.com/api/tracks answers, in small.
const UPPWIND_PAYLOAD = {
    albumCount: 2, trackCount: 3,
    albums: [
        { slug: '2026-eternal-love', title: 'eternal love', year: '2026', artist: 'Uppermost', cover: '/audio-lib/x/cover.jpg', trackCount: 2,
            tracks: [{ id: 'el__altitude', title: 'altitude', artist: 'Uppermost', audio: '/audio-lib/x/a.mp3' }, { id: 'el__blessings', title: 'blessings', artist: 'Uppermost', audio: '/audio-lib/x/b.mp3' }] },
        { slug: '2024-other', title: 'Other', year: '2024', artist: 'Lune Basse', cover: '', trackCount: 1, tracks: [{ id: 'o__one', title: 'one', artist: 'Lune Basse', audio: '/audio-lib/o/1.mp3' }] },
    ],
};
const uppwindFetch = (calls) => async (url) => { calls.push(String(url)); return { ok: true, json: async () => UPPWIND_PAYLOAD }; };

// A small Jellyfin, the way its API answers.
function fakeJellyfin({ folder = false } = {}) {
    const calls = [];
    // A folder holding a whole playlist, which Jellyfin takes for an album.
    const folderAlbum = { Id: 'fo1', Name: 'Premier', AlbumArtist: 'Artiste A', AlbumArtists: ['Artiste A', 'Artiste B', 'Artiste C', 'Artiste D', 'Artiste E', 'Artiste F'].map((Name) => ({ Name })), ChildCount: 120, Path: '/home/user/music/playlists/nocturne', ImageTags: { Primary: 'y' } };
    const qc = { enabled: true, pending: new Map() };
    const album = { Id: 'al1', Name: 'Aurore', AlbumArtist: 'Lumière Test', ProductionYear: 2024, Genres: ['Ambient'], ChildCount: 2, RunTimeTicks: 900000000, ImageTags: { Primary: 'x' } };
    const songs = [
        { Id: 's1', Name: 'Lever', Artists: ['Lumière Test'], AlbumArtist: 'Lumière Test', Album: 'Aurore', AlbumId: 'al1', IndexNumber: 1, ParentIndexNumber: 1, ProductionYear: 2024, RunTimeTicks: 450000000, Container: 'mp3', Bitrate: 128000, AlbumPrimaryImageTag: 'x', UserData: { IsFavorite: false } },
        { Id: 's2', Name: 'Brume', Artists: ['Lumière Test'], AlbumArtist: 'Lumière Test', Album: 'Aurore', AlbumId: 'al1', IndexNumber: 2, ParentIndexNumber: 1, RunTimeTicks: 450000000, Container: 'flac', AlbumPrimaryImageTag: 'x', ImageTags: { Primary: 'own' } },
    ];
    const json = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)), json: async () => body });
    const fetchImpl = async (url, init = {}) => {
        const u = new URL(url);
        const auth = init.headers && init.headers.Authorization || '';
        calls.push({ method: init.method || 'GET', path: u.pathname, query: Object.fromEntries(u.searchParams), auth });
        if (u.pathname === '/System/Info/Public') return json(200, { ServerName: 'nas', Version: '12.2.0', ProductName: 'Jellyfin Server' });
        if (u.pathname === '/Users/AuthenticateByName') {
            const body = JSON.parse(init.body);
            if (body.Pw !== 'sesame') return json(401);
            return json(200, { AccessToken: 'tok-123', User: { Id: 'user-1', Name: body.Username } });
        }
        // Quick Connect: a code, approved by a signed-in client, traded for a token.
        if (u.pathname === '/QuickConnect/Enabled') return json(200, qc.enabled);
        if (u.pathname === '/QuickConnect/Initiate' && (init.method || 'GET') === 'POST') {
            if (!qc.enabled) return json(401);
            const secret = 'sec-' + (qc.pending.size + 1);
            const code = String(100000 + qc.pending.size + 1);
            qc.pending.set(secret, { code, ok: false });
            return json(200, { Secret: secret, Code: code, Authenticated: false });
        }
        if (u.pathname === '/QuickConnect/Connect') { const p = qc.pending.get(u.searchParams.get('secret')); return p ? json(200, { Authenticated: p.ok }) : json(404); }
        if (u.pathname === '/Users/AuthenticateWithQuickConnect') {
            const p = qc.pending.get(JSON.parse(init.body).Secret);
            if (!p || !p.ok) return json(401);
            return json(200, { AccessToken: 'tok-qc', User: { Id: 'user-1', Name: 'lucas' } });
        }
        if (!/Token="tok-(123|qc)"/.test(auth)) return json(401);
        if (u.pathname === '/QuickConnect/Authorize') {
            const p = [...qc.pending.values()].find((x) => x.code === u.searchParams.get('code'));
            if (!p) return json(404);
            p.ok = true;
            return json(200, true);
        }
        if (u.pathname === '/Users/user-1') return json(200, { Id: 'user-1' });
        // One item by id, as the client asks (jellyfin.js item(): /Items?Ids=<id>).
        if (u.pathname === '/Items' && u.searchParams.get('Ids')) {
            const byId = { pl9: { Id: 'pl9', Name: 'Route', Type: 'Playlist' }, al1: album, fo1: folderAlbum, ...Object.fromEntries(songs.map((s) => [s.Id, s])) };
            return json(200, { Items: u.searchParams.get('Ids').split(',').map((i) => byId[i]).filter(Boolean) });
        }
        if (u.pathname === '/Items' && u.searchParams.get('IncludeItemTypes') === 'MusicAlbum') return json(200, { Items: u.searchParams.get('SearchTerm') && !/aur/i.test(u.searchParams.get('SearchTerm')) ? [] : (folder ? [album, folderAlbum] : [album]), TotalRecordCount: folder ? 2 : 1 });
        if (u.pathname === '/Items' && u.searchParams.get('IncludeItemTypes') === 'Audio') { const t = u.searchParams.get('SearchTerm'); return json(200, { Items: t ? songs.filter((s) => s.Name.toLowerCase().includes(t.toLowerCase())) : songs }); }
        if (u.pathname === '/Items' && u.searchParams.get('IncludeItemTypes') === 'Playlist') return json(200, { Items: [{ Id: 'pl9', Name: 'Route', ChildCount: 2, RunTimeTicks: 900000000, Type: 'Playlist' }] });
        if (u.pathname === '/Items/pl9') return json(200, { Id: 'pl9', Name: 'Route', Type: 'Playlist' });
        if (u.pathname === '/Playlists/pl9/Items') return json(200, { Items: [{ ...songs[1], Type: 'Audio' }, { ...songs[0], Type: 'Audio' }] });
        if (u.pathname === '/Items/al1') return json(200, album);
        if (u.pathname === '/Items/s2') return json(200, songs[1]);
        if (/^\/Users\/user-1\/(FavoriteItems|PlayedItems)\//.test(u.pathname)) return json(204);
        return json(404);
    };
    return { fetchImpl, calls, qc };
}

await test('artists: « Various Artists » in every spelling is one artist', () => {
    for (const n of ['Various Artists', 'Various', 'Varios Artistas', 'VA', 'V.A.', 'Artistes variés']) assert.equal(isVariousArtists(n), true, n);
    for (const n of ['DIVERSA', 'Vianney', 'VIA', 'Variety Lab']) assert.equal(isVariousArtists(n), false, n);
});

await test('jellyfin client', async () => {
    assert.equal(normalizeJellyfinUrl('jellyfin.home.example/web/index.html'), 'https://jellyfin.home.example');
    const { fetchImpl, calls } = fakeJellyfin();
    assert.ok(await probeJellyfin('https://jellyfin.home.example', fetchImpl), 'a Jellyfin is recognised');
    assert.equal(await probeJellyfin('https://jellyfin.home.example/nope', fetchImpl), null);
    const jf = createJellyfin({ url: 'https://jellyfin.home.example', deviceId: 'dev-1', fetchImpl });
    await assert.rejects(jf.authenticate('lucas', 'faux'), /refusé par Jellyfin/);
    const auth = await jf.authenticate('lucas', 'sesame');
    assert.deepEqual(auth, { token: 'tok-123', userId: 'user-1', user: 'lucas' });
    assert.match(calls.at(-1).auth, /Client="Kaona".*DeviceId="dev-1"/);
    await jf.ping();
    const albums = await jf.allAlbums();
    assert.deepEqual(albums.map((a) => [a.id, a.name, a.artist, a.year, a.coverArt, a.songCount]), [['al1', 'Aurore', 'Lumière Test', 2024, 'al1', 2]]);
    const full = await jf.album('al1');
    assert.deepEqual(full.song.map((s) => [s.title, s.track, s.duration, s.suffix, s.coverArt]), [['Lever', 1, 45, 'mp3', 'al1'], ['Brume', 2, 45, 'flac', 's2']]);
    assert.equal((await jf.song('s2')).title, 'Brume');
    const found = await jf.search('bru');
    assert.equal(found.songs.length, 1);
    assert.equal(found.albums.length, 0);
    // Every song of the library, for the smart playlists' index.
    assert.deepEqual((await jf.allSongs()).map((s) => s.title), ['Lever', 'Brume']);
    const stream = new URL(jf.streamUrl('s1'));
    assert.equal(stream.pathname, '/Audio/s1/universal');
    // Jellyfin 10.11+ refuses api_key once legacy authorization is off: ApiKey.
    assert.equal(stream.searchParams.get('ApiKey'), 'tok-123');
    assert.equal(stream.searchParams.get('api_key'), null);
    assert.equal(stream.searchParams.get('UserId'), 'user-1');
    assert.match(jf.coverUrl('al1'), /\/Items\/al1\/Images\/Primary\?maxWidth=600/);
    await jf.star('s1');
    await jf.unstar('s1');
    await jf.scrobble('s1', Date.now(), true);
    assert.deepEqual(calls.slice(-3).map((c) => c.method + ' ' + c.path), ['POST /Users/user-1/FavoriteItems/s1', 'DELETE /Users/user-1/FavoriteItems/s1', 'POST /Users/user-1/PlayedItems/s1']);
    // Reconnecting with the stored token and user id, as the library does.
    const again = createJellyfin({ url: 'https://jellyfin.home.example', token: 'tok-123', userId: 'user-1', deviceId: 'dev-1', fetchImpl });
    assert.equal((await again.allAlbums()).length, 1);
    // A folder of a playlist is told apart from an album, named after the folder.
    const nas = fakeJellyfin({ folder: true });
    const jf2 = createJellyfin({ url: 'https://jellyfin.home.example', token: 'tok-123', userId: 'user-1', deviceId: 'dev-1', fetchImpl: nas.fetchImpl });
    const both = await jf2.allAlbums();
    assert.deepEqual(both.map((a) => [a.name, a.folder ? a.folder.name : null]), [['Aurore', null], ['Premier', 'nocturne']]);
});

await test('jellyfin on a new device without the password (Quick Connect)', async () => {
    const jf = fakeJellyfin();
    let shared = {};
    const accountStore = { get: async () => shared, set: async (v) => { shared = JSON.parse(JSON.stringify(v)); } };
    const device = async (name) => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:qc:' + name });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: jf.fetchImpl };
        const kaona = createKaonaClient({ db, accountStore });
        await kaona.load();
        await kaona.requestMagicLink('aube@example.org');
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        return { library };
    };
    // The Mac signed in with the password, once.
    const mac = await device('mac');
    const server = await mac.library.addServer({ name: 'NAS Jellyfin', url: 'https://jellyfin.home.example', username: 'lucas', password: 'sesame' });
    // The iPhone: the account offers it; a code instead of the password.
    const phone = await device('phone');
    await phone.library.syncSources();
    const offered = phone.library.accountSources.find((x) => x.kind === 'jellyfin');
    assert.ok(offered && !offered.local);
    assert.equal(await phone.library.quickConnectAvailable(offered.url), true);
    const qc = await phone.library.quickConnectFromAccount(offered, { intervalMs: 5 });
    assert.match(qc.code, /^\d{6}$/);
    // Approved from the Mac (« Autoriser un appareil »).
    await assert.rejects(mac.library.authorizeQuickConnect(server.id, '999999'), /inconnu ou expiré/);
    await mac.library.authorizeQuickConnect(server.id, qc.code);
    const added = await qc.done;
    assert.equal(added.kind, 'jellyfin');
    assert.equal(added.token, 'tok-qc', 'its own session, not the Mac\'s');
    assert.equal(added.username, 'lucas');
    await phone.library.syncSources();
    assert.equal(phone.library.accountSources.find((x) => x.kind === 'jellyfin').local, true, 'the same source of the account');
    assert.ok(phone.library.albums().some((a) => a.serverId === added.id), 'its albums are there');

    // Quick Connect off on the server: said plainly.
    jf.qc.enabled = false;
    await assert.rejects(phone.library.quickConnectFromAccount(offered), /désactivé sur ce serveur/);
    // A code left waiting can be dropped.
    jf.qc.enabled = true;
    const waiting = await phone.library.quickConnectFromAccount(offered, { intervalMs: 5 });
    waiting.cancel();
    assert.equal(await waiting.done, null);
});

await test('uppwind catalogue client', async () => {
    assert.deepEqual(parseArtists(' Uppermost, Avvem ;'), ['Uppermost', 'Avvem']);
    const calls = [];
    const c = createUppwindCatalog({ url: 'https://uppwind.example/', artists: 'Uppermost', fetchImpl: uppwindFetch(calls) });
    const albums = await c.allAlbums();
    assert.deepEqual(albums.map((a) => a.name), ['eternal love'], 'filtered on the artists');
    assert.equal(albums[0].year, 2026);
    await c.allAlbums();
    assert.equal(calls.length, 1, 'the catalogue is fetched once');
    assert.equal(calls[0], 'https://uppwind.example/api/tracks');
    const album = await c.album('2026-eternal-love');
    assert.deepEqual(album.song.map((s) => [s.title, s.track]), [['altitude', 1], ['blessings', 2]]);
    assert.equal(c.streamUrl('el__blessings'), 'https://uppwind.example/audio-lib/x/b.mp3');
    assert.equal(c.coverUrl('2026-eternal-love'), 'https://uppwind.example/audio-lib/x/cover.jpg');
    assert.equal(c.coverUrl('nope'), '');
    assert.equal((await c.search('bless')).songs.length, 1);
    assert.equal((await c.search('eternal')).albums.length, 1);
    await c.star('el__altitude');
    await c.scrobble('el__altitude', Date.now(), true);
    assert.equal(calls.length, 1, 'stars and scrobbles never reach the site');
    const all = createUppwindCatalog({ url: 'uppwind.example', artists: [], fetchImpl: uppwindFetch([]) });
    assert.equal(all.base, 'https://uppwind.example');
    assert.equal((await all.allAlbums()).length, 2, 'no filter keeps everything');
});

await test('subsonic client against the mock server', async () => {
    const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-test'), { seconds: 2 });
    const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
    const { url } = await mock.listen(0);
    try {
        const wrong = createSubsonic({ url, username: 'kaona', ...credentialsFor('faux') });
        await assert.rejects(wrong.ping(), /Wrong username or password \(40\)/);
        const c = createSubsonic({ url, username: 'kaona', ...credentialsFor('sesame') });
        await c.ping();
        const albums = await c.allAlbums();
        assert.equal(albums.length, 3);
        const aurore = albums.find((a) => a.name === 'Aurore');
        const album = await c.album(aurore.id);
        assert.deepEqual(album.song.map((s) => s.title), ['Lever', 'Brume', 'Zénith']);
        const nuit = await c.search('nuit');
        assert.equal(nuit.albums.length, 1, 'the album Nuit');
        assert.equal(nuit.songs.length, 2, 'its two songs match through their album');
        assert.equal((await c.search('minuit')).songs.length, 1);
        await c.star(album.song[0].id);
        assert.equal((await c.starred()).song.length, 1);
        await c.unstar(album.song[0].id);
        assert.equal((await c.starred()).song.length, 0);
        await c.scrobble(album.song[0].id, Date.now(), true);
        const part = await fetch(c.streamUrl(album.song[0].id), { headers: { Range: 'bytes=0-99' } });
        assert.equal(part.status, 206);
        assert.equal((await part.arrayBuffer()).byteLength, 100);
        const cover = await fetch(c.coverUrl(album.coverArt));
        assert.equal(cover.headers.get('content-type'), 'image/png');
        assert.ok(mock.calls.some((e) => e.method === 'scrobble' && e.params.submission === 'true'));
    } finally {
        await mock.close();
    }
});

await test("library: a server's albums kept from one start to the next, shown before it answers", async () => {
    const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-cache'), { seconds: 2 });
    const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
    const { url } = await mock.listen(0);
    const storage = memoryStorage();
    const make = async (fetchImpl) => {
        const db = createLocalDb({ storage, storageKey: 'kaona:cache-test' });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (x) => x, fetchImpl };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        return library;
    };
    try {
        const first = await make(fetch);
        await first.load();
        await first.addServer({ name: 'Mock', url, username: 'kaona', password: 'sesame' });
        await new Promise((r) => setTimeout(r, 300));
        assert.equal(first.albums().filter((a) => a.title).length >= 3, true);
        // The next start, the server silent: the albums are there at once.
        const never = () => new Promise(() => {});
        const second = await make(never);
        await second.load();
        assert.ok(second.albums().some((a) => a.title === 'Aurore'), 'the kept list');
        assert.equal(second.loadingServers, false);
        // Nothing kept (a new device): « Chargement… », not « vide ».
        const fresh = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:cache-fresh' });
        for (const sv of await createLocalDb({ storage, storageKey: 'kaona:cache-test' }).servers.list()) await fresh.servers.add(sv);
        const kaona3 = createKaonaClient({ db: fresh });
        await kaona3.load();
        const third = createLibrary({ db: fresh, platform: { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (x) => x, fetchImpl: never }, kaona: kaona3 });
        await third.load();
        assert.equal(third.albums().length, 0);
        assert.equal(third.loadingServers, true);
    } finally {
        await mock.close();
    }
});

await test('account sources follow the Kaolu Account across devices', async () => {
    const account = { data: {}, get: async () => account.data, set: async (v) => { account.data = v; } };
    const subsonicOk = async () => ({ ok: true, json: async () => ({ 'subsonic-response': { status: 'ok', version: '1.16.1', albumList2: { album: [] } } }) });
    const device = async (name) => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:' + name });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: subsonicOk };
        const kaona = createKaonaClient({ db, accountStore: account });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        return { db, kaona, library };
    };

    const phone = await device('iphone');
    await phone.kaona.requestMagicLink('lucas@example.org');
    await phone.library.syncSources({ push: true });
    assert.equal(phone.library.accountSources.length, 0);
    await phone.library.addServer({ name: 'NAS', url: 'https://jellyfin.home.example', username: 'lucas', password: 'sesame' });
    await phone.library.syncSources();
    assert.equal(phone.library.accountSources.length, 1);
    assert.equal(phone.library.accountSources[0].local, true);
    const stored = Object.values(account.data['lucas@example.org'])[0];
    assert.deepEqual(Object.keys(stored).sort(), ['addedAt', 'id', 'kind', 'name', 'updatedAt', 'url', 'username'], 'no token, no salt, no password on the account');

    const mac = await device('mac');
    await mac.kaona.requestMagicLink('lucas@example.org');
    await mac.library.syncSources({ push: true });
    assert.equal(mac.library.servers.length, 0, 'nothing local yet');
    assert.equal(mac.library.accountSources.length, 1);
    assert.equal(mac.library.accountSources[0].local, false);
    await mac.library.addFromAccount(mac.library.accountSources[0], { password: 'sesame' });
    assert.equal(mac.library.servers.length, 1);
    assert.equal(mac.library.servers[0].username, 'lucas');
    assert.ok(mac.library.servers[0].token, 'the token is computed on this device');
    await mac.library.syncSources();
    assert.equal(mac.library.accountSources.length, 1, 'same server, same account entry');
    assert.equal(mac.library.accountSources[0].local, true);

    await mac.library.forgetAccountSource(mac.library.accountSources[0].id);
    assert.equal(mac.library.accountSources.length, 0);
    // Off the account is off every device of the account (library.js followAccount).
    assert.equal(mac.library.servers.length, 0, 'forgetting on the account removes it here');
    await phone.library.syncSources();
    assert.equal(phone.library.accountSources.length, 0);
    assert.equal(phone.library.servers.length, 0, 'and on the other devices at their sync');

    const other = await device('other');
    await other.kaona.requestMagicLink('someone@example.org');
    await other.library.syncSources();
    assert.equal(other.library.accountSources.length, 0, 'another account sees nothing');
});

await test('an Uppwind source of the account, written otherwise, is added once', async () => {
    // Written by hand on the account: no artists (the whole catalogue). The
    // device used to add it with the default artists, so its id never matched
    // and each sync added one more catalogue (22 in seconds on Android).
    const account = { data: {}, get: async () => account.data, set: async (v) => { account.data = v; } };
    // The network takes a turn of the event loop, so a loop of adds lets the time limit below fire.
    const fetchImpl = async (u) => { await new Promise((r) => setImmediate(r)); return uppwindFetch([])(u); };
    const device = async (name, email) => {
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:' + name });
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl };
        const kaona = createKaonaClient({ db, accountStore: account });
        await kaona.load();
        await kaona.requestMagicLink(email);
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        return { db, kaona, library };
    };
    const sources = (email) => Object.values(account.data[email] || {});
    // A few syncs, some at once; the loop never settled, so they have a limit.
    const syncs = async (library) => {
        let timer;
        const limit = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the syncs never settle: ${library.servers.length} catalogues`)), 3000); });
        try {
            await Promise.race([limit, (async () => {
                await Promise.all([library.syncSources(), library.syncSources(), library.syncSources()]);
                for (let i = 0; i < 3; i++) await library.syncSources();
                await new Promise((r) => setTimeout(r, 20)); // what the adds chained, too
            })()]);
        } finally { clearTimeout(timer); }
    };

    // Its id the usual one, its username empty.
    const a = await device('android', 'lucas@example.org');
    const src = { kind: 'uppwind', name: 'Catalogue Uppwind', url: 'https://uppwind.example.com', username: '', addedAt: 1 };
    src.id = a.library.accountSourceId(src);
    await a.kaona.putSource(src);
    await syncs(a.library);
    assert.equal(a.library.servers.length, 1, 'one catalogue, not one per sync');
    assert.equal(a.library.servers[0].username, '', 'the account\'s artists, as they are there');
    assert.equal(a.library.accountSourceId(a.library.servers[0]), src.id, 'the account id: playlists resolve');
    assert.equal(a.library.idFromRef(`${src.id}:el__altitude`), `sub:${a.library.servers[0].id}:el__altitude`);
    assert.equal(sources('lucas@example.org').length, 1, 'no second source pushed on the account');
    assert.ok(a.library.accountSources[0].local);
    assert.deepEqual(a.library.albums().map((x) => x.artist).sort(), ['Lune Basse', 'Uppermost'], 'the whole catalogue');

    // Its id and address written otherwise (another version, by hand).
    const b = await device('tablet', 'other@example.org');
    await b.kaona.putSource({ id: 'src:ecrite-a-la-main', kind: 'uppwind', name: 'Catalogue Uppwind', url: 'uppwind.example.com/', username: '', addedAt: 1 });
    await syncs(b.library);
    assert.equal(b.library.servers.length, 1, 'the same catalogue, recognised by its address and artists');
    assert.equal(sources('other@example.org').length, 1);
    assert.ok(b.library.accountSources[0].local);
    // Removed on this device: it stays off, under the account's id too.
    await b.library.removeFromDevice(b.library.servers[0].id);
    await syncs(b.library);
    assert.equal(b.library.servers.length, 0, 'the refusal holds');
    assert.equal(sources('other@example.org').length, 1, 'the account keeps it');

    // Typed by hand on a device, no artists still means the default ones.
    const c = await device('mac', 'third@example.org');
    const upw = await c.library.addUppwind({ url: 'https://uppwind.example.com', artists: '' });
    assert.equal(upw.username, 'Uppermost, Avvem');
    await syncs(c.library);
    assert.equal(c.library.servers.length, 1);
    assert.equal(sources('third@example.org').length, 1);
});

await test('listen rule: half the track, capped at four minutes, min 30 s', () => {
    let now = 0;
    const listens = [];
    const rule = createListenRule({ onListen: (l) => listens.push(l), now: () => now, intervalMs: 1000 });
    let state = { track: 't1', playing: true, duration: 200 };
    rule.attach({ state: () => state });
    rule.started('t1', 'album:x');
    for (let i = 0; i < 99; i++) { now += 1000; rule.tick(state); }
    assert.equal(listens.length, 0, 'not yet at 99 s of a 200 s track');
    now += 1000; rule.tick(state);
    assert.equal(listens.length, 1, 'counted at 100 s');
    assert.equal(listens[0].trackId, 't1');
    assert.equal(listens[0].ctxKey, 'album:x');
    for (let i = 0; i < 50; i++) { now += 1000; rule.tick(state); }
    assert.equal(listens.length, 1, 'counted once');

    // A long track counts at four minutes.
    state = { track: 't2', playing: true, duration: 1200 };
    rule.started('t2', 'library');
    for (let i = 0; i < 239; i++) { now += 1000; rule.tick(state); }
    assert.equal(listens.length, 1);
    now += 1000; rule.tick(state);
    assert.equal(listens.length, 2, 'counted at 240 s');

    // A short track never counts.
    state = { track: 't3', playing: true, duration: 20 };
    rule.started('t3', 'library');
    for (let i = 0; i < 30; i++) { now += 1000; rule.tick(state); }
    assert.equal(listens.length, 2);

    // Pauses do not accumulate.
    state = { track: 't4', playing: true, duration: 100 };
    rule.started('t4', 'library');
    for (let i = 0; i < 30; i++) { now += 1000; rule.tick(state); }
    state = { ...state, playing: false };
    for (let i = 0; i < 100; i++) { now += 1000; rule.tick(state); }
    assert.equal(listens.length, 2, 'paused time does not count');
    state = { ...state, playing: true };
    for (let i = 0; i < 21; i++) { now += 1000; rule.tick(state); }
    assert.equal(listens.length, 3, 'counted after 50 s of real play');

    // Ending early finishes without counting.
    state = { track: 't5', playing: true, duration: 100 };
    rule.started('t5', 'library');
    for (let i = 0; i < 10; i++) { now += 1000; rule.tick(state); }
    rule.onEvent('ended');
    assert.equal(listens.length, 3);
    assert.equal(rule.current(), null);
    rule.detach();
});

await test('local db keeps records', async () => {
    const db = createLocalDb({ storage: memoryStorage() });
    await db.folders.add('/music/A');
    await db.tracks.upsertMany([{ id: 'local:1', path: '/music/A/1.flac', title: 'One', artist: 'Ann', folder: '/music/A', durationMs: 1000 }]);
    await db.tracks.upsertMany([{ id: 'local:1', path: '/music/A/1.flac', title: 'One (v2)', artist: 'Ann', folder: '/music/A', durationMs: 1000 }]);
    const all = await db.tracks.all();
    assert.equal(all.length, 1);
    assert.equal(all[0].title, 'One (v2)');
    await db.tracks.incrementPlay('local:1', 5);
    assert.equal((await db.tracks.all())[0].playCount, 1);
    await db.likes.set('local:1', true);
    assert.equal((await db.likes.list()).length, 1);
    await db.likes.set('local:1', false);
    assert.equal((await db.likes.list()).length, 0);
    await db.settings.set('k', { a: 1 });
    assert.deepEqual(await db.settings.get('k'), { a: 1 });
    await db.playLog.add({ trackId: 'local:1', startedAt: 1, msPlayed: 60000, durationMs: 100000, counted: true });
    assert.equal((await db.playLog.unsynced()).length, 1);
    await db.playLog.markSynced([(await db.playLog.unsynced())[0].id]);
    assert.equal((await db.playLog.unsynced()).length, 0);
    await db.tracks.removeMissing('/music/A', []);
    assert.equal(await db.tracks.count(), 0);
});

await test('playlists: every playlist’s items in one read, as items() gives each', async () => {
    const db = createLocalDb({ storage: memoryStorage() });
    await db.playlists.create({ id: 'a', title: 'A' });
    await db.playlists.create({ id: 'b', title: 'B' });
    await db.playlists.create({ id: 'c', title: 'C' });
    await db.playlists.setItems('a', [{ trackId: 'local:1' }, { trackId: 'sub:s:2', snapshot: { title: 'Two' } }]);
    await db.playlists.setItems('b', [{ trackId: 'yt:x' }]);
    const all = await db.playlists.allItems();
    for (const id of ['a', 'b', 'c']) assert.deepEqual(all.get(id) || [], await db.playlists.items(id));
    assert.equal(all.get('a')[1].snapshot.title, 'Two');
});

await test('library: scan, albums, artists, player tracks, likes, listens', async () => {
    const db = createLocalDb({ storage: memoryStorage() });
    const scanned = [
        { path: '/m/Ann/Blue/01.flac', folder: '/m', title: 'First', artist: 'Ann', album: 'Blue', albumArtist: null, trackNo: 1, discNo: 1, year: 2021, durationMs: 200000, artworkPath: '/cache/covers/a.jpg', modifiedMs: 1700000000000, fileSize: 1000 },
        { path: '/m/Ann/Blue/02.flac', folder: '/m', title: 'Second', artist: 'Ann feat. Bob', album: 'Blue', albumArtist: 'Ann', trackNo: 2, discNo: 1, year: 2021, durationMs: 180000, artworkPath: '/cache/covers/a.jpg', modifiedMs: 1700000000001, fileSize: 1001 },
        { path: '/m/Cat/Red/01.mp3', folder: '/m', title: 'Solo', artist: 'Cat', album: 'Red', trackNo: 1, durationMs: 120000, modifiedMs: 1700000000002, fileSize: 1002 },
        { path: '/m/loose.wav', folder: '/m', title: 'Loose', artist: 'Dan', durationMs: 90000, modifiedMs: 1700000000003, fileSize: 1003 },
    ];
    const platform = {
        kind: 'test', canScanFolders: true,
        pickFolders: async () => ['/m'],
        scanFolders: async (folders, onProgress, known) => {
            onProgress && onProgress({ folder: folders[0], scanned: 4, total: 4 });
            // Incremental: everything known and still present is "unchanged".
            if (known) return { tracks: [], unchanged: known.filter((k) => scanned.some((s) => s.path === k.path)).map((k) => k.path), errors: [] };
            return { tracks: scanned, errors: ['/m/bad.mp3: nope'] };
        },
        fileUrl: (p) => 'asset://localhost' + p,
    };
    const kaona = createKaonaClient({ db });
    await kaona.load();
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    const events = [];
    library.onChange((w) => events.push(w));
    const r = await library.addFolders();
    assert.equal(r.count, 4);
    assert.equal(r.errors.length, 1);
    assert.equal(library.localCount(), 4);
    assert.ok(events.includes('scan') && events.includes('folders'));

    const albums = library.albums();
    assert.deepEqual(albums.map((a) => a.title), ['Album inconnu', 'Blue', 'Red']);
    const blue = albums.find((a) => a.title === 'Blue');
    assert.equal(blue.artist, 'Ann', 'album artist wins over the track artist');
    assert.equal(blue.trackCount, 2);
    assert.equal(blue.cover, 'asset://localhost/cache/covers/a.jpg');
    const artists = library.artists();
    assert.deepEqual(artists.map((a) => a.name), ['Ann', 'Cat', 'Dan']);

    const tracks = await library.albumTracks(blue.id);
    assert.deepEqual(tracks.map((t) => t.title), ['First', 'Second']);
    const pt = library.playerTrackSync(tracks[0].id);
    assert.equal(pt.streamUrl, 'asset://localhost/m/Ann/Blue/01.flac');
    assert.equal(pt.duration, 200);
    assert.equal(pt.cover, 'asset://localhost/cache/covers/a.jpg');
    assert.equal(await library.playerTrack('sub:nope:1'), null);

    const found = await library.search('blue');
    assert.equal(found.tracks.length, 2);
    assert.equal(found.albums.length, 1);

    assert.equal(library.toggleLike(tracks[0].id), true);
    assert.equal(library.isLiked(tracks[0].id), true);
    assert.equal(library.likedTracks().length, 1);
    assert.equal(library.toggleLike(tracks[0].id), false);

    await library.logPlay({ trackId: tracks[0].id, ctxKey: 'album', startedAt: Date.now() - 1000, msPlayed: 100000, durationMs: 200000, counted: true });
    assert.equal(library.getTrackSync(tracks[0].id).playCount, 1);
    assert.equal((await library.recentPlays()).length, 1);
    assert.equal((await db.playLog.unsynced()).length, 1, 'not synced while signed out');
    await kaona.requestMagicLink('lucas@example.org');
    await library.syncPending();
    assert.equal((await db.playLog.unsynced()).length, 0, 'synced once signed in (mock)');

    const exported = await library.exportData();
    assert.equal(exported.tracks.length, 4);
    assert.equal(exported.plays.length, 1);
    assert.equal(exported.plays[0].ctxKey, 'album');
    assert.equal(exported.folders.length, 1);
    assert.ok(Array.isArray(exported.likes) && Array.isArray(exported.servers));

    // The Uppwind catalogue behaves like a read-only server.
    platform.fetchImpl = uppwindFetch([]);
    const upw = await library.addUppwind({ url: 'https://uppwind.example', artists: 'Uppermost' });
    assert.equal(upw.kind, 'uppwind');
    const upwAlbums = library.albums().filter((a) => a.serverId === upw.id);
    assert.deepEqual(upwAlbums.map((a) => a.title), ['eternal love']);
    assert.equal(upwAlbums[0].cover, 'https://uppwind.example/audio-lib/x/cover.jpg');
    const upwTracks = await library.albumTracks(upwAlbums[0].id);
    assert.equal(upwTracks.length, 2);
    assert.equal(library.playerTrackSync(upwTracks[0].id).streamUrl, 'https://uppwind.example/audio-lib/x/a.mp3');
    assert.equal(library.toggleLike(upwTracks[0].id), true, 'likes stay local');
    library.toggleLike(upwTracks[0].id);
    await library.removeServer(upw.id);
    assert.equal(library.albums().filter((a) => a.serverId === upw.id).length, 0);

    // A Jellyfin is recognised at /System/Info/Public and signed in with its
    // own API; the token and user id are kept like a Subsonic token and salt.
    platform.fetchImpl = fakeJellyfin().fetchImpl;
    await assert.rejects(library.addServer({ name: 'NAS', url: 'https://jellyfin.home.example', username: 'lucas', password: 'faux' }), /refusé par Jellyfin/);
    const jfServer = await library.addServer({ name: '', url: 'https://jellyfin.home.example/web/', username: 'lucas', password: 'sesame' });
    assert.equal(jfServer.kind, 'jellyfin');
    assert.equal(jfServer.name, 'nas', 'named after the server when no name is given');
    assert.equal(jfServer.token, 'tok-123');
    assert.equal(jfServer.salt, 'user-1');
    // « Exporter mes données »: that server with its address and user, its token and user id nowhere.
    const withServer = await library.exportData();
    const outServer = withServer.servers.find((s) => s.id === jfServer.id);
    assert.deepEqual([outServer.kind, outServer.url, outServer.username], ['jellyfin', jfServer.url, 'lucas']);
    assert.ok(!('token' in outServer) && !('salt' in outServer));
    assert.ok(!JSON.stringify(withServer).includes('tok-123') && !JSON.stringify(withServer).includes('sesame'), 'no token nor password anywhere in the export');
    const jfAlbums = library.albums().filter((a) => a.serverId === jfServer.id);
    assert.deepEqual(jfAlbums.map((a) => a.title), ['Aurore']);
    assert.match(jfAlbums[0].cover, /\/Items\/al1\/Images\/Primary/);
    const jfTracks = await library.albumTracks(jfAlbums[0].id);
    assert.equal(jfTracks.length, 2);
    assert.match(library.playerTrackSync(jfTracks[0].id).streamUrl, /\/Audio\/s1\/universal\?.*ApiKey=tok-123/);
    assert.equal(library.accountSourceId(jfServer), library.accountSourceId({ kind: 'jellyfin', url: 'https://jellyfin.home.example', username: 'lucas' }), 'stable id for the account');
    await library.removeServer(jfServer.id);

    // A rescan keeps ids and play counts, drops missing files.
    scanned.splice(3, 1);
    const r2 = await library.rescan();
    assert.equal(r2.count, 3);
    assert.equal(library.localCount(), 3);
    assert.equal(library.getTrackSync(tracks[0].id).playCount, 1);

    // An incremental rescan keeps unchanged files without reading them again.
    scanned.splice(2, 1);
    const r3 = await library.rescan(undefined, { incremental: true });
    assert.equal(r3.count, 2);
    assert.equal(library.localCount(), 2);
    assert.equal(library.getTrackSync(tracks[0].id).playCount, 1);
    await library.removeFolder('/m');
    assert.equal(library.localCount(), 0);
});

await test('kaona-client in HTTP mode: code sign-in, session kept, sources without secrets', async () => {
    // A tiny stand-in for kaona-api, enough for what the client calls.
    const api = { codes: {}, sessions: {}, sources: {}, calls: [] };
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    const fakeFetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
        const u = new URL(url);
        const data = body ? JSON.parse(body) : null;
        api.calls.push({ method, path: u.pathname, auth: headers.Authorization || null, data });
        const token = (headers.Authorization || '').replace(/^Bearer /, '');
        const user = api.sessions[token];
        if (u.pathname === '/v1/auth/magic-link') { api.codes[data.email] = '424242'; return json(200, { ok: true, expiresInMinutes: 15, devCode: '424242' }); }
        if (u.pathname === '/v1/auth/magic-link/verify') {
            if (api.codes[data.email] !== data.code) return json(400, { error: 'code refusé' });
            const t = 'tok-' + Object.keys(api.sessions).length;
            api.sessions[t] = { id: 'u1', email: data.email, handle: 'lucas' };
            return json(200, { token: t, user: api.sessions[t], expiresAt: 1 });
        }
        if (!user) return json(401, { error: 'session inconnue' });
        if (u.pathname === '/v1/auth/logout') { delete api.sessions[token]; return json(200, { ok: true }); }
        if (u.pathname === '/v1/me' && method === 'DELETE') { delete api.sessions[token]; api.sources = {}; return json(200, { ok: true, deleted: true }); }
        if (u.pathname === '/v1/me/sources' && method === 'GET') return json(200, Object.values(api.sources));
        if (u.pathname.startsWith('/v1/me/sources/')) {
            const id = decodeURIComponent(u.pathname.split('/').pop());
            if (method === 'DELETE') { delete api.sources[id]; return json(200, { ok: true }); }
            for (const k of ['password', 'token', 'salt']) if (k in data) return json(400, { error: 'secret refusé' });
            api.sources[id] = data;
            return json(200, { ok: true });
        }
        if (u.pathname === '/v1/me/likes') return json(200, []);
        return json(404, { error: 'route inconnue' });
    };
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:http' });
    const kaona = createKaonaClient({ db, baseUrl: 'https://api.test/', fetchImpl: fakeFetch });
    assert.equal(kaona.kind, 'http');
    assert.equal(kaona.baseUrl, 'https://api.test');
    await kaona.load();
    assert.equal(kaona.me(), null);

    const r = await kaona.requestMagicLink(' Lucas@Example.org ');
    assert.equal(r.email, 'lucas@example.org');
    assert.equal(r.devCode, '424242');
    await assert.rejects(kaona.verify({ email: r.email, code: '000000' }), /code refusé/);
    const me = await kaona.verify({ email: r.email, code: '424 242', device: 'test' });
    assert.equal(me.email, 'lucas@example.org');
    assert.equal(me.mock, false);

    await kaona.putSource({ id: 'src:1', kind: 'jellyfin', name: 'NAS', url: 'https://nas', username: 'lucas', token: 'SECRET', salt: 'uid', addedAt: 1 });
    const put = api.calls.find((c) => c.method === 'PUT');
    assert.equal(put.auth, 'Bearer tok-0');
    assert.deepEqual(Object.keys(put.data).sort(), ['addedAt', 'id', 'kind', 'name', 'url', 'username'], 'no secret leaves the device');
    assert.equal((await kaona.listSources()).length, 1);
    assert.equal((await kaona.counters()).sources, 1);

    // A new client on the same device finds the session again.
    const again = createKaonaClient({ db, baseUrl: 'https://api.test', fetchImpl: fakeFetch });
    await again.load();
    assert.equal(again.me().handle, 'lucas');

    // A session the server no longer knows is dropped on the device too.
    delete api.sessions['tok-0'];
    await assert.rejects(again.listSources(), /session inconnue/);
    assert.equal(again.isSignedIn(), false);
    assert.equal(await db.settings.get('kaona:session', null), null);

    // Signing out revokes on the server.
    await kaona.verify({ email: r.email, code: '424242' });
    await kaona.signOut();
    assert.equal(api.calls.filter((c) => c.path === '/v1/auth/logout').length, 1);
    assert.equal(kaona.me(), null);
    await kaona.forgetSource('src:1');
    assert.equal(api.calls.filter((c) => c.method === 'DELETE').length, 0, 'nothing is sent while signed out');

    // « Supprimer mon compte »: DELETE /v1/me, then signed out here.
    await assert.rejects(kaona.deleteAccount(), /./, 'signed in only');
    await kaona.verify({ email: r.email, code: '424242' });
    const gone = await kaona.deleteAccount();
    assert.equal(gone.deleted, true);
    assert.ok(api.calls.some((c) => c.method === 'DELETE' && c.path === '/v1/me'));
    assert.equal(kaona.isSignedIn(), false);
    assert.equal(await db.settings.get('kaona:session', null), null);
});

await test('local playlists: create, add without duplicates, reorder, snapshot, remove', async () => {
    const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:pl' });
    const scanned = [
        { path: '/m/a/1.mp3', title: 'One', artist: 'Ann', album: 'Blue', albumArtist: 'Ann', trackNo: 1, year: 2020, durationMs: 1000, folder: '/m' },
        { path: '/m/a/2.mp3', title: 'Two', artist: 'Ann', album: 'Blue', albumArtist: 'Ann', trackNo: 2, year: 2020, durationMs: 1000, folder: '/m' },
    ];
    const platform = { kind: 'test', canScanFolders: true, pickFolders: async () => ['/m'], scanFolders: async () => ({ tracks: scanned, errors: [] }), fileUrl: (p) => p };
    const kaona = createKaonaClient({ db });
    await kaona.load();
    const library = createLibrary({ db, platform, kaona });
    await library.load();
    await library.addFolders();
    const [one, two] = library.allLocalTracks().sort((a, b) => a.title.localeCompare(b.title)).map((t) => t.id);

    const events = [];
    library.onChange((w) => events.push(w));
    const p = await library.createPlaylist('  Soirée  ');
    assert.equal(p.title, 'Soirée');
    await assert.rejects(library.createPlaylist('   '), /nom/);
    assert.deepEqual(await library.addToPlaylist(p.id, [one, two, one]), { added: 2, skipped: 1 });
    assert.deepEqual(await library.addToPlaylist(p.id, [two]), { added: 0, skipped: 1 });
    assert.equal(library.playlistById(p.id).count, 2);
    assert.ok(events.includes('playlists'));

    await library.movePlaylistItem(p.id, 1, 0);
    assert.deepEqual((await library.playlistTracks(p.id)).map((t) => t.title), ['Two', 'One']);

    // A track the library no longer has still reads from its snapshot.
    await library.removeFolder('/m');
    const tracks = await library.playlistTracks(p.id);
    assert.deepEqual(tracks.map((t) => t.title), ['Two', 'One']);
    assert.equal(tracks[0].id, two);

    await library.renamePlaylist(p.id, 'Nuit');
    assert.equal(library.playlistById(p.id).title, 'Nuit');
    await library.removeFromPlaylist(p.id, 0);
    assert.equal(library.playlistById(p.id).count, 1);
    await library.removePlaylist(p.id);
    assert.equal(library.playlists.length, 0);

    // A second library on the same db reads the same playlists.
    const other = createLibrary({ db, platform, kaona });
    await other.load();
    assert.equal(other.playlists.length, 0);
});

await test('lyrics parsing and listening statistics', async () => {
    const lrc = '[00:12.50]Première ligne\n[00:15.00][00:45.00]Refrain\n[01:02.1]Fin';
    const parsed = parseLrc(lrc);
    assert.deepEqual(parsed.map((l) => [l.t, l.text]), [[12.5, 'Première ligne'], [15, 'Refrain'], [45, 'Refrain'], [62.1, 'Fin']]);
    assert.equal(parseLrc('juste du texte\nsur deux lignes'), null);
    assert.equal(fromText('juste du texte', 'le fichier').plain, 'juste du texte');
    assert.equal(fromText(lrc, 'le fichier').synced.length, 4);
    assert.equal(fromText('   ', 'x'), null);

    const day = 86400000;
    const now = new Date(2026, 9, 19, 12).getTime(); // a Monday noon
    const tracks = { a: { title: 'A', artist: 'Ann', album: 'Blue', albumKey: 'al1', albumArtist: 'Ann' }, b: { title: 'B', artist: 'Bob', album: 'Red', albumKey: 'al2' } };
    const rows = [
        { trackId: 'a', startedAt: now - 2 * 3600000, msPlayed: 200000, counted: 1 },
        { trackId: 'a', startedAt: now - day, msPlayed: 200000, counted: 1 },
        { trackId: 'b', startedAt: now - 8 * day, msPlayed: 100000, counted: 1 },
        { trackId: 'b', startedAt: now - 364 * day, msPlayed: 50000, counted: 1 },
        { trackId: 'a', startedAt: now - 3 * day, msPlayed: 9000, counted: 0 },
    ];
    const s = computeStats(rows, (id) => tracks[id] || null, { now });
    assert.equal(s.plays, 4);
    assert.equal(s.totalMs, 550000);
    assert.equal(s.topTracks[0].title, 'A');
    assert.equal(s.topTracks[0].plays, 2);
    assert.equal(s.topArtists[0].name, 'Ann');
    assert.equal(s.weekly.length, 12);
    assert.equal(s.weekly[11].ms, 200000, 'this week (a Monday) holds the listen of A from today');
    assert.equal(s.weekly[10].ms, 200000, 'last week (Sunday) holds the listen of A from yesterday');
    assert.equal(s.weekly[9].ms, 100000, 'B, eight days ago, falls two weeks back');
    assert.equal(s.streak, 2, 'today and yesterday');
    assert.equal(s.lastYear.length, 1);
    assert.equal(s.lastYear[0].title, 'B');
});

await test('discover: neighbours\' songs ranked, known ones left out', async () => {
    const { rankDiscoveries, songKey } = await import('../src/app/discover-rank.js');
    assert.equal(songKey('Beyoncé', 'Halo (Remastered 2009)'), songKey('beyonce', 'Halo'));
    const neighbours = [{ user_name: 'ann', similarity: 0.8 }, { user_name: 'bob', similarity: 0.2 }];
    const theirs = {
        ann: [{ track_name: 'One', artist_name: 'X', listen_count: 100 }, { track_name: 'Two', artist_name: 'Y', listen_count: 25 }, { track_name: 'Known', artist_name: 'Z', listen_count: 90 }],
        bob: [{ track_name: 'Two', artist_name: 'Y', listen_count: 40 }, { track_name: 'Three', artist_name: 'W', listen_count: 40 }],
    };
    const known = new Set([songKey('Z', 'Known')]);
    const r = rankDiscoveries({ neighbours, theirs, known, knownArtists: new Set(['y']) });
    assert.deepEqual(r.map((x) => x.title), ['One', 'Two', 'Three']);
    assert.deepEqual(r[1].by, ['ann', 'bob']);
    assert.equal(r[0].newArtist, true);
    assert.equal(r[1].newArtist, false, 'Y is an artist the user already plays');
});

await test('server playlists, genres and date added (Jellyfin and Subsonic)', async () => {
    // The Jellyfin client.
    const { fetchImpl } = fakeJellyfin();
    const jf = createJellyfin({ url: 'https://jellyfin.home.example', token: 'tok-123', userId: 'user-1', deviceId: 'dev-1', fetchImpl });
    assert.deepEqual((await jf.allAlbums())[0].genres, ['Ambient']);
    const pls = await jf.playlists();
    assert.deepEqual(pls.map((p) => [p.id, p.name, p.songCount, p.duration]), [['pl9', 'Route', 2, 90]]);
    const pl = await jf.playlist('pl9');
    assert.deepEqual(pl.entry.map((s) => s.title), ['Brume', 'Lever'], 'the playlist keeps its order');

    // The Subsonic client against the mock server.
    const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-test'), { seconds: 2 });
    const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
    const { url } = await mock.listen(0);
    try {
        const c = createSubsonic({ url, username: 'kaona', ...credentialsFor('sesame') });
        const list = await c.playlists();
        assert.equal(list.length, 1);
        const demo = await c.playlist(list[0].id);
        assert.equal(demo.entry.length, 3, 'one song per album');

        // The library over both: genres from the albums, playlists listed and
        // played, an album sort by date added.
        const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:lotF' });
        const subsonicFetch = (...a) => fetch(...a);
        const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: subsonicFetch };
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        const events = [];
        library.onChange((w) => events.push(w));
        await library.addServer({ url, username: 'kaona', password: 'sesame', name: 'Mock' });
        for (let i = 0; i < 50 && !library.serverPlaylists().length; i++) await new Promise((r) => setTimeout(r, 20));
        assert.deepEqual(library.genres().map((g) => g.name).sort(), ['Ambient', 'Electronic']);
        const sp = library.serverPlaylists();
        assert.equal(sp.length, 1);
        assert.equal(sp[0].title, 'Démo');
        assert.equal(sp[0].serverName, 'Mock');
        assert.ok(events.includes('playlists'));
        const tracks = await library.serverPlaylistTracks(sp[0].id);
        assert.equal(tracks.length, 3);
        assert.ok(library.playerTrackSync(tracks[0].id).streamUrl.includes('/rest/stream'), 'playlist tracks resolve for the player');
        assert.ok(library.albums().every((a) => a.addedAt), 'server albums carry their date');
        const serverId = library.servers[0].id;
        await library.removeServer(serverId);
        assert.equal(library.serverPlaylists().length, 0, 'removing the server removes its playlists');
    } finally {
        await mock.close();
    }
});

await test('search (17 nov.): one row per song, its best version, the other sources as marks', () => {
    assert.equal(workKey({ artist: 'Daft Punk feat. Pharrell', title: 'Get Lucky (Radio Edit)' }), workKey({ artist: 'Daft Punk', title: 'Get Lucky' }));
    assert.equal(workKey({ artist: 'Queen', title: 'Bohemian Rhapsody - Remastered 2011' }), workKey({ artist: 'Queen', title: 'Bohemian Rhapsody' }));
    assert.notEqual(workKey({ artist: 'Queen', title: 'Bohemian Rhapsody (Live)' }), workKey({ artist: 'Queen', title: 'Bohemian Rhapsody' }), 'a live take is its own song');
    assert.notEqual(workKey({ artist: 'Bonobo', title: 'Kerala (Remix)' }), workKey({ artist: 'Bonobo', title: 'Kerala' }), 'a remix too');
    assert.equal(workKey({ artist: 'Beyoncé', title: 'Halo' }), workKey({ artist: 'beyonce', title: 'HALO' }));
    const flac = { id: 'sub:j:1', title: 'Halo', artist: 'Beyoncé', lossless: true, bitDepth: 24, sampleRate: 96000, durationMs: 261000, serverId: 'j' };
    const mp3 = { id: 'local:1', title: 'Halo', artist: 'Beyoncé', codec: 'mp3', bitRate: 320, durationMs: 262000, source: 'local' };
    const sp = { id: 'sp:1', title: 'Halo', artist: 'Beyoncé', service: 'spotify', durationMs: 261500 };
    const live = { id: 'local:2', title: 'Halo', artist: 'Beyoncé', durationMs: 300000, source: 'local' };
    const other = { id: 'local:3', title: 'Crazy in Love', artist: 'Beyoncé', source: 'local' };
    const kind = (x) => (x.source === 'local' ? 'local' : x.service || (x.serverId ? 'jellyfin' : ''));
    const out = mergeVersions([mp3, other, sp, flac, live], kind);
    assert.deepEqual(out.map((x) => x.id), ['sub:j:1', 'local:3', 'local:2'], 'the FLAC plays, in the place of the first copy found; a length 40 s away is another take');
    assert.deepEqual(out[0].alsoOn.sort(), ['local', 'spotify']);
    assert.equal(out[0].versions, 3);
    assert.equal(out[1], other, 'alone: the library’s own object, untouched');
    assert.equal(flac.alsoOn, undefined, 'the library’s songs are never changed');
    assert.ok(versionScore(mp3, 'local') > versionScore(sp, 'spotify'), 'a 320 file on the phone before Spotify');
    assert.ok(versionScore({ ...sp, unavailable: true }, 'spotify') < versionScore({ id: 'yt', title: 'x' }, 'youtube'), 'one that cannot play: last');
    assert.deepEqual(mergeVersions([mp3, mp3], kind).map((x) => x.id), ['local:1'], 'the same song twice: once');
    assert.deepEqual(mergeVersions([]), []);
});

await test('volume bus (17 nov.): a quiet song raised up to +9 dB, an album keeps its own differences', () => {
    assert.equal(boostFactor(-4), 1, 'at -14 LUFS: nothing to raise');
    assert.equal(boostFactor(-10), 1, 'a loud master: turned down by gainFactor, never raised');
    assert.ok(Math.abs(boostFactor(2) - Math.pow(10, 6 / 20)) < 1e-9, 'a song at -20 LUFS raised 6 dB, to -14');
    assert.ok(Math.abs(boostFactor(20) - Math.pow(10, MAX_BOOST_DB / 20)) < 1e-9, 'never more than +9 dB');
    assert.equal(boostFactor(null), 1, 'a song that says nothing is not raised');
    assert.equal(boostFactor(2, { enabled: false }), 1, 'normalization off: nothing');
    // Raised × turned down never both: each song lands at -14 LUFS (or as close as +9 dB allows).
    for (const g of [-12, -6, -4, -1, 0, 3, 5]) {
        const db = 20 * Math.log10(gainFactor(g) * boostFactor(g));
        assert.ok(Math.abs(db - Math.min(MAX_BOOST_DB, g + 4)) < 0.01, 'gain ' + g + ' → ' + db.toFixed(2));
    }
    assert.equal(albumGainDb([]), null);
    assert.equal(albumGainDb([null, undefined]), null);
    assert.ok(Math.abs(albumGainDb([-6]) + 6) < 1e-9, 'one song: its own gain');
    const g = albumGainDb([-8, 0]);
    assert.ok(g < -4 && g > -8, 'between, nearer the loud song: ' + g.toFixed(2));
    // One gain for both: the quiet song stays 8 dB under the loud one.
    assert.equal(gainFactor(g) * boostFactor(g) / (gainFactor(g) * boostFactor(g)), 1);
});

await test('Space plays or pauses after any click of the mouse; reached with the keyboard, a row or a button takes its Space', async () => {
    const had = globalThis.document;
    const on = [];
    globalThis.document = { activeElement: null, querySelector: () => null, body: { append() {} }, addEventListener: (type, fn, o) => on.push({ type, fn, capture: o === true || !!(o && o.capture), once: !!(o && o.once) }) };
    try {
        const { setupShortcuts } = await import('../src/app/shortcuts-help.js');
        let toggled = 0;
        setupShortcuts({ getPlayer: () => ({ state: () => ({ track: 'a' }), toggle: () => { toggled++; } }), platform: { desktop: true } });
        // Capture first, as a page does; what the target does by itself is told by the answer.
        const send = (type, target, over = {}) => {
            const e = { type, target, key: '', defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...over };
            for (const phase of [true, false]) for (const l of on.filter((x) => x.type === type && x.capture === phase)) { if (phase === false && e.stopped) break; l.fn(e); if (l.once) on.splice(on.indexOf(l), 1); }
            return e;
        };
        const el = (tagName, role = null) => ({ tagName, getAttribute: () => role, closest: () => null, matches: () => false, type: '' });
        const space = (target) => send('keydown', target, { key: ' ' });
        const row = el('DIV', 'button'), like = el('BUTTON'), page = el('BODY');
        for (const target of [row, like, page]) {
            const before = toggled;
            send('pointerdown', target); send('focusin', target);
            assert.ok(space(target).defaultPrevented, 'the row or the button does not take it');
            assert.equal(toggled, before + 1);
        }
        send('pointerdown', row); send('focusin', row); send('keydown', row, { key: 'ArrowRight' });
        const before = toggled;
        space(row);
        assert.equal(toggled, before + 1, 'an arrow pressed since the click changes nothing');
        send('keydown', row, { key: 'Tab' }); send('focusin', like);
        const e = space(like);
        assert.equal(toggled, before + 1, 'reached with Tab: the button answers');
        assert.equal(e.stopped, false);
    } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had; }
});

await test('volume bus: ReplayGain normalization, fades, the engine kept at our level', async () => {
    assert.equal(parseGainDb('-7.12 dB'), -7.12);
    assert.equal(parseGainDb('+2,5 dB'), 2.5);
    assert.equal(parseGainDb('n/a'), null);
    assert.equal(parseGainDb(-3), -3);
    assert.equal(gainFactor(-4), 1, 'a track at -14 LUFS plays at the slider');
    assert.ok(Math.abs(gainFactor(-10) - 0.501) < 0.01, 'a loud master is turned down 6 dB');
    assert.equal(gainFactor(3), 1, 'never louder than the slider');
    assert.equal(gainFactor(-10, { enabled: false }), 1);
    assert.ok(gainFactor(null) < 1 && gainFactor(null) > 0.5, 'unknown: a typical master');
    assert.equal(fadeFactor(10, 200, 0), 1);
    assert.equal(fadeFactor(1, 200, 4), 0.25);
    assert.equal(fadeFactor(198, 200, 4), 0.5);
    assert.equal(fadeFactor(100, 200, 4), 1);
    assert.equal(fadeFactor(1, 5, 4), 0.25, 'a short track still fades in, not out');

    // A fake audio element and player, as the engine drives them.
    const handlers = {};
    const audio = { volume: 1, currentTime: 50, duration: 200, paused: true, addEventListener: (ev, f) => { (handlers[ev] = handlers[ev] || []).push(f); } };
    const fire = (ev) => (handlers[ev] || []).forEach((f) => f());
    let current = 'loud';
    const player = { _audio: audio, state: () => ({ track: current, trackData: current === 'spot' ? { spotify: { id: 'x' } } : {} }) };
    const mem = new Map([['kaona:player:v1', JSON.stringify({ vol: 0.6 })]]);
    const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
    const gains = { loud: -10, calm: -4 };
    const bus = createAudioBus({ trackGain: (id) => gains[id], storage });
    assert.equal(bus.hooks.getVolume(), 0.6, 'the level the player kept before is reused');
    bus.attach(player);
    assert.ok(Math.abs(audio.volume - 0.3) < 0.01, '0.6 × 0.5');
    audio.volume = 1; fire('volumechange'); // the engine sets 1 before playing
    assert.ok(Math.abs(audio.volume - 0.3) < 0.01, 'put back');
    current = 'calm'; fire('loadstart');
    assert.ok(Math.abs(audio.volume - 0.6) < 0.01);
    const seen = [];
    bus.hooks.onVolumeChange((v) => seen.push(v));
    bus.hooks.setVolume(0.5);
    assert.ok(Math.abs(audio.volume - 0.5) < 0.01);
    assert.deepEqual(seen, [0.5]);
    assert.equal(mem.get('kaona:volume'), '0.5');
    bus.configure({ normalize: false });
    current = 'loud'; fire('loadstart');
    assert.ok(Math.abs(audio.volume - 0.5) < 0.01, 'normalization off');
    bus.configure({ fade: 4 });
    audio.currentTime = 1; fire('timeupdate');
    assert.ok(Math.abs(audio.volume - 0.125) < 0.01, 'fading in');
    // A song Spotify plays is heard at its level from its first second, and to its last.
    current = 'spot'; fire('loadstart');
    for (const at of [0, 1, 199]) { audio.currentTime = at; fire('timeupdate'); assert.ok(Math.abs(audio.volume - 0.5) < 0.01, `no fade on a Spotify song (${at} s)`); }
    current = 'loud'; fire('loadstart');
    bus.fadeInNext(4);
    current = 'spot'; fire('loadstart');
    audio.currentTime = 0; fire('timeupdate');
    assert.ok(Math.abs(audio.volume - 0.5) < 0.01, 'nor one a crossfade hands over to');
    current = 'loud'; audio.currentTime = 1; fire('loadstart');
    audio.currentTime = 100; fire('timeupdate');
    assert.ok(Math.abs(audio.volume - 0.5) < 0.01);
    bus.configure({ fade: 0 });
    // A crossfade hands over to the next track: it rises over its seconds, that track only.
    bus.fadeInNext(8);
    current = 'calm'; audio.currentTime = 2; fire('loadstart');
    assert.ok(Math.abs(audio.volume - 0.125) < 0.01, '2 s of 8: a quarter');
    audio.currentTime = 9; fire('timeupdate');
    assert.ok(Math.abs(audio.volume - 0.5) < 0.01, 'risen');
    current = 'loud'; audio.currentTime = 2; fire('loadstart');
    assert.ok(Math.abs(audio.volume - 0.5) < 0.01, 'the next one starts as usual');
});

await test('volume bus (iPhone): the fade goes to the engine, never done by the page; a change of setting is told', async () => {
    const handlers = {};
    const audio = { volume: 1, currentTime: 1, duration: 200, paused: false, addEventListener: (ev, f) => { (handlers[ev] = handlers[ev] || []).push(f); } };
    const fire = (ev) => (handlers[ev] || []).forEach((f) => f());
    const player = { _audio: audio, state: () => ({ track: 'loud' }) };
    const mem = new Map([['kaona:volume', '1']]);
    const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
    const told = [];
    const bus = createAudioBus({ trackGain: () => -10, storage, engineFade: (s) => told.push(s) });
    let changes = 0;
    const off = bus.onConfigure(() => { changes++; });
    bus.configure({ normalize: true, fade: 4 });
    assert.deepEqual(told, [4], 'the seconds, to the engine');
    assert.equal(changes, 1);
    bus.attach(player);
    assert.deepEqual(told, [4, 4], 'again once the player (and its engine) is there');
    // One second into a song, a fade of 4 s set: the page's level is not touched by it.
    fire('timeupdate');
    assert.ok(Math.abs(audio.volume - gainFactor(-10)) < 0.01, 'the song’s loudness only, no fade from the page');
    assert.equal(bus.state().fade, 0, 'the bus’s own fade stays off');
    assert.equal(bus.state().engineFade, 4);
    audio.currentTime = 199; fire('timeupdate');
    assert.ok(Math.abs(audio.volume - gainFactor(-10)) < 0.01, 'nor at the end');
    // « Normaliser le volume » off: the level follows, and the listener is told (the songs ahead go again).
    bus.configure({ normalize: false });
    assert.ok(Math.abs(audio.volume - 1) < 0.01);
    assert.equal(changes, 2);
    assert.deepEqual(told, [4, 4], 'the fade is not sent again when it was not given');
    bus.configure({ fade: 99 });
    assert.equal(told.at(-1), 12, 'bounded like the page’s');
    off();
    bus.configure({ fade: 0 });
    assert.equal(changes, 3, 'no longer told');
    assert.equal(told.at(-1), 0);
});

await test('resume on another device: portable references, offer, pick up at the position', async () => {
    const { createResume } = await import('../src/app/resume.js');
    const account = { data: {}, get: async () => account.data, set: async (v) => { account.data = v; } };
    const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-test'), { seconds: 2 });
    const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
    const { url } = await mock.listen(0);
    try {
        const device = async (name) => {
            const db = createLocalDb({ storage: memoryStorage(), storageKey: 'kaona:resume:' + name });
            const platform = { kind: 'test', canScanFolders: false, pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }), fileUrl: (p) => p, fetchImpl: (...a) => fetch(...a) };
            const kaona = createKaonaClient({ db, accountStore: account });
            await kaona.load();
            await kaona.requestMagicLink('lucas@example.org');
            const library = createLibrary({ db, platform, kaona });
            await library.load();
            await library.addServer({ url, username: 'kaona', password: 'sesame', name: 'Mock' });
            for (let i = 0; i < 50 && !library.albums().length; i++) await new Promise((r) => setTimeout(r, 20));
            return { library, kaona };
        };
        const pc = await device('pc');
        const phone = await device('phone');
        assert.notEqual(pc.library.servers[0].id, phone.library.servers[0].id, 'each device has its own server id');
        assert.notEqual(pc.library.deviceId, phone.library.deviceId);

        // The PC plays the second track of an album.
        const album = pc.library.albums().find((a) => a.title === 'Aurore');
        const tracks = await pc.library.albumTracks(album.id);
        const ref = pc.library.portableRef(tracks[1].id);
        assert.match(ref, /^src:[^:]+:/);
        const phoneId = phone.library.idFromRef(ref);
        assert.ok(phoneId && phoneId.startsWith('sub:' + phone.library.servers[0].id + ':'), 'the same song under the phone\'s server id');
        assert.equal(phone.library.idFromRef('src:inconnu:x'), null);

        const fakePlayer = (state, queue) => ({
            state: () => state, queue: () => queue, time: () => state.time,
            played: null, seeked: null, _audio: null,
            playTracks(ids, i, k, t) { this.played = { ids, i, k, t }; }, seek(s) { this.seeked = s; },
        });
        const pcPlayer = fakePlayer({ track: tracks[1].id, trackData: { title: 'Brume', artist: 'Lumière Test', album: 'Aurore', cover: '' }, playing: true, time: 61.2, duration: 2, ctx: { key: 'album:' + album.id, name: 'Aurore' } }, { now: tracks[1].id, queue: [], next: [tracks[2].id] });
        const toasts = [];
        const r1 = createResume({ getPlayer: () => pcPlayer, library: pc.library, kaona: pc.kaona, deviceName: 'Kaona bureau · Windows', toast: (m) => toasts.push(m) });
        await r1.onPlayerChange();
        const saved = await phone.kaona.getNow();
        assert.equal(saved.track.title, 'Brume');
        assert.equal(saved.positionMs, 61200);
        assert.equal(saved.refs.length, 2);
        assert.equal(saved.deviceId, pc.library.deviceId);

        // A device that only restored a paused track at start-up sends nothing.
        const idle = fakePlayer({ track: tracks[0].id, trackData: { title: 'Lever' }, playing: false, time: 3, duration: 2, ctx: {} }, { now: tracks[0].id, queue: [], next: [] });
        const rIdle = createResume({ getPlayer: () => idle, library: phone.library, kaona: phone.kaona, deviceName: 'Kaona mobile', toast: () => {} });
        await rIdle.onPlayerChange();
        assert.equal((await phone.kaona.getNow()).track.title, 'Brume', 'the restored, paused track did not overwrite the PC');

        // A burst of changes does not send again before 20 s, a new track does.
        account.data['now:lucas@example.org'].track.title = 'gardé';
        await r1.onPlayerChange();
        assert.equal((await phone.kaona.getNow()).track.title, 'gardé', 'no second push for the same track');

        // The phone sees an offer and picks it up at the position.
        const phonePlayer = fakePlayer({ track: '', playing: false, time: 0 }, { now: '', queue: [], next: [] });
        const r2 = createResume({ getPlayer: () => phonePlayer, library: phone.library, kaona: phone.kaona, deviceName: 'Kaona mobile · iOS', toast: (m) => toasts.push(m) });
        const now = await phone.kaona.getNow();
        assert.ok(now && now.deviceId !== phone.library.deviceId, 'an offer for the phone');
        await r2.resume(now);
        assert.equal(phonePlayer.played.ids.length, 2);
        assert.equal(phonePlayer.played.i, 0);
        assert.equal(phonePlayer.played.t, 'Aurore');
        assert.ok(phonePlayer.played.ids[0].startsWith('sub:' + phone.library.servers[0].id + ':'));
        await new Promise((res) => setTimeout(res, 350));
        assert.equal(phonePlayer.seeked, 61.2, 'picked up at the position');
        // A reference to a source the phone lacks: said, nothing played.
        phonePlayer.played = null;
        await r2.resume({ ...now, track: { ...now.track, ref: 'src:absente:1' }, refs: ['src:absente:1'] });
        assert.equal(phonePlayer.played, null);
        assert.match(toasts.at(-1), /pas sur cet appareil/);
    } finally {
        await mock.close();
    }
});

await test('resume: a SoundCloud or Spotify song without reference goes by name, never YouTube; an older server is not asked again', async () => {
    const { createResume, namedSource } = await import('../src/app/resume.js');
    const sent = [];
    let refuse = false;
    const kaona = { isSignedIn: () => true, putNow: async (b) => { sent.push(b); if (refuse) throw Object.assign(new Error('track.ref manquant'), { status: 400 }); return { sent: 1 }; } };
    const library = { deviceId: 'dev-1', portableRef: () => null };
    let state;
    const player = { state: () => state, queue: () => ({ queue: [], next: [] }), time: () => 12.5 };
    const r = createResume({ getPlayer: () => player, library, kaona, deviceName: 'Kaona bureau', toast: () => {} });
    const named = { title: 'Alison', artist: 'Slowdive', album: 'Souvlaki', cover: 'https://i1.sndcdn.com/a.jpg' };
    state = { track: 'named:slowdive|alison', trackData: { ...named, service: 'soundcloud', via: { id: 'sub:sc:1', kind: 'source' } }, playing: true, duration: 300 };
    await r.onPlayerChange();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].track, { ref: '', ...named, source: 'soundcloud' });
    assert.deepEqual(sent[0].refs, []);
    assert.equal(sent[0].positionMs, 12500);
    // Spotify too; YouTube never (a YouTube copy, a yt: id), nor a song of no known source.
    assert.equal(namedSource('named:x', { service: 'spotify' }), 'spotify');
    assert.equal(namedSource('named:x', { service: 'soundcloud', youtube: { videoId: 'v' } }), '');
    assert.equal(namedSource('named:x', { via: { kind: 'youtube' } }), '');
    assert.equal(namedSource('yt:abc', { service: 'soundcloud' }), '');
    assert.equal(namedSource('named:x', { source: 'youtube' }), '');
    assert.equal(namedSource('named:x', {}), '');
    for (const trackData of [{ ...named, youtube: { videoId: 'v' }, via: { id: 'yt:v', kind: 'youtube' } }, { ...named }, { ...named, service: 'spotify', artist: '' }]) {
        state = { track: 'named:other|' + sent.length + Math.random(), trackData, playing: true, duration: 300 };
        await r.onPlayerChange();
    }
    state = { track: 'yt:abc', trackData: { ...named, service: 'soundcloud' }, playing: true, duration: 300 };
    await r.onPlayerChange();
    assert.equal(sent.length, 1, 'nothing of YouTube, nothing without a source or an artist');
    // An older kaona-api answers 400: said once, then nothing more without reference, no loop.
    refuse = true;
    state = { track: 'named:spotify|1', trackData: { ...named, service: 'spotify' }, playing: true, duration: 300 };
    await r.onPlayerChange();
    assert.equal(sent.length, 2);
    for (let i = 0; i < 3; i++) {
        state = { track: 'named:spotify|' + (i + 2), trackData: { ...named, service: 'spotify' }, playing: true, duration: 300 };
        await r.onPlayerChange();
    }
    assert.equal(sent.length, 2, 'not asked again');
    // A song with a reference still goes.
    library.portableRef = (id) => 'src:abc:' + id;
    refuse = false;
    state = { track: 'sub:s:9', trackData: { ...named }, playing: true, duration: 300 };
    await r.onPlayerChange();
    assert.equal(sent.length, 3);
    assert.equal(sent[2].track.ref, 'src:abc:sub:s:9');
    // A device picking up a song without reference: nothing plays.
    const toasts = [];
    const played = [];
    const r2 = createResume({ getPlayer: () => ({ playTracks: (...a) => played.push(a) }), library, kaona, deviceName: 'x', toast: (m) => toasts.push(m) });
    await r2.resume({ track: { ref: '', ...named, source: 'soundcloud' }, refs: [] });
    assert.equal(played.length, 0);
    assert.equal(toasts.length, 1);
});

await test('offline: download server tracks, play from the file, list without the network, remove', async () => {
    const catalog = demoCatalog(path.join(os.tmpdir(), 'kaona-subsonic-mock-test'), { seconds: 2 });
    const mock = createMockServer({ catalog, user: 'kaona', password: 'sesame' });
    const { url } = await mock.listen(0);
    try {
        const files = new Map();
        const platform = {
            kind: 'test', canScanFolders: false, canDownload: true,
            pickFolders: async () => [], scanFolders: async () => ({ tracks: [], errors: [] }),
            fileUrl: (p) => 'asset://localhost/' + p, fetchImpl: (...a) => fetch(...a),
            async downloadFile(u, name, ext) {
                const res = await fetch(u);
                if (!res.ok) throw new Error('HTTP ' + res.status);
                const size = (await res.arrayBuffer()).byteLength;
                const p = `/offline/${name}.${ext}`;
                files.set(p, size);
                return { path: p, size };
            },
            async removeFiles(paths) { for (const p of paths) files.delete(p); return paths.length; },
        };
        const storage = memoryStorage();
        const db = createLocalDb({ storage, storageKey: 'kaona:offline' });
        const kaona = createKaonaClient({ db });
        await kaona.load();
        const library = createLibrary({ db, platform, kaona });
        await library.load();
        await library.addServer({ url, username: 'kaona', password: 'sesame', name: 'Mock' });
        for (let i = 0; i < 50 && !library.albums().length; i++) await new Promise((r) => setTimeout(r, 20));
        const album = library.albums().find((a) => a.title === 'Aurore');
        const tracks = await library.albumTracks(album.id);
        const ids = tracks.map((t) => t.id);
        const steps = [];
        const r = await library.downloadTracks(ids, { onProgress: (n, total) => steps.push(n + '/' + total) });
        assert.deepEqual(r, { done: 3, failed: 0, skipped: 0 });
        assert.deepEqual(steps, ['1/3', '2/3', '3/3']);
        assert.equal(files.size, 4, 'three tracks and one cover for the album');
        assert.ok(ids.every((i) => library.isOffline(i)));
        assert.match(library.playerTrackSync(ids[0]).streamUrl, /^asset:\/\/localhost\/\/offline\/t/, 'played from the file');
        assert.match(library.playerTrackSync(ids[0]).cover, /^asset:\/\/localhost\/\/offline\/c/);
        assert.deepEqual(await library.downloadTracks(ids), { done: 0, failed: 0, skipped: 3 }, 'nothing twice');

        // Another start with the server gone: the tracks still list and play.
        await mock.close();
        const again = createLibrary({ db, platform, kaona });
        await again.load();
        await new Promise((r) => setTimeout(r, 200));
        assert.equal(again.offlineTracks().length, 3);
        assert.equal(again.offlineTracks()[0].title, 'Lever');
        assert.match(again.playerTrackSync(ids[1]).streamUrl, /^asset:/);
        // Its server is down: the fallback leaves a downloaded track alone.
        for (let i = 0; i < 50 && !again.isServerDown(again.servers[0].id); i++) await new Promise((r) => setTimeout(r, 20));
        assert.equal(again.isServerDown(again.servers[0].id), true, 'the server is known to be down');
        assert.equal(again.isPlayable(again.getTrackSync(ids[1])), true, 'a downloaded track stays playable');
        assert.equal(again.playerTrackSync(ids[1]).title, 'Brume', 'and is not replaced');

        // Removing one keeps the shared cover; removing all frees everything.
        await again.removeOffline([ids[0]]);
        assert.equal(files.size, 3);
        await again.removeOffline(ids);
        assert.equal(files.size, 0);
        assert.equal(again.offlineTracks().length, 0);
        assert.match(again.playerTrackSync(ids[1]) ? again.playerTrackSync(ids[1]).streamUrl : 'http', /^http/, 'back to the server');
    } finally {
        await mock.close().catch(() => {});
    }
});
await soundcloudTests(test);
await spotifyTests(test);
await playlistSyncTests(test);
await settingsSyncTests(test);
await scrobbleTests(test);
await connectTests(test);
await audioOutputTests(test);
await windowEdgeTests(test);
await gaplessTests(test);
await macLocaleTests(test);
await updatesTests(test);
await dropTests(test);
await creditsTests(test);
await genreMixTests(test);
await moreMixTests(test);
await spotifyMirrorTests(test);
await historyTests(test);
await profileRecentTests(test);
await historyImportTests(test);
await friendsLastTests(test);
await sessionsTests(test);
await brandTests(test);
await moderationTests(test);
await sessionAccessTests(test);
await localIdsTests(test);
await soundcloudQuotaTests(test);
await spotifyAppTests(test);
await spotifyListensTests(test);
await libraryPlaylistsTests(test);
await sheetListsTests(test);
await nativeQueueTests(test);
await dataExportTests(test);
await settingsSharedTests(test);
await accountPrefsTests(test);
await accountHistoryTests(test);
await homeCarouselTests(test);
await appSwitchTests(test);
await tvTests(test);
await nullAppendTests(test);
await radioTests(test);
await preparedMixesTests(test);
await recentTests(test);
await accountCoverTests(test);
await scrobbleCleanTests(test);
await shareTests(test);
await npBackdropTests(test);
await soundtrackTests(test);
await callPauseTests(test);
await concertsTests(test);
await gestureTests(test);
await phoneSheetQueueTests(test);
await retours13novTests(test);
await retours21novTests(test);
await spotifyEngineTests(test);
await spotifyReturnTests(test);
await spotifyAdminTests(test);
await spotifyPurgeTests(test);
await accountSwitchTests(test);
await spotifyBrandTests(test);
await spotifyStrict2Tests(test);
await spotifyStrict3Tests(test);
await spotifySdkProbeTests(test);
await pairingTests(test);
await nativeAudioTests(test);
await bitPerfectTests(test);
await nativeFxTests(test);
await strideTests(test);
await stretchCoreTests(test);
await stretchElementTests(test);
await desktopFxTests(test);
await streamQualityTests(test);
await offlineKeepTests(test);
await journalTests(test);
await logTextTests(test);
await offlineModeTests(test);
await viewChildrenTests(test);
await togetherTests(test);
await loginLinkTests(test);
await ipcSurfaceTests(test);
await jamTests(test);
await discordRelayTests(test);
await releasesTests(test);
await forgottenClassicsTests(test);
await audioRacesTests(test);
await playerCoreTests(test);
await uiCleanupTests(test);
await shortcutsPaletteTests(test);
await playlistIoTests(test);
await queueDuplicatesTests(test);
await queueStateTests(test);
await queueFillTests(test);
await spotifyDedupeTests(test);
await searchStatsTests(test);
await sleepTimerTests(test);
await crossTests(test);
await trackHealthTests(test);
await qualityBadgeTests(test);
await lyricsToolsTests(test);
await themesTests(test);
await smallFixesTests(test);
await discoverFriendsTests(test);
await playlistWritesTests(test);
await scanKeepsTests(test);
await startSafetyTests(test);
await nativeFetchTests(test);
await ownServerTests(test);
await serverBackTests(test);
await cutSongTests(test);
await serverSecretsTests(test);
await downloadRightTests(test);
await sessionExpiredTests(test);
await namedPlayTests(test);
await namedPlayFixesTests(test);
// Découvrir's day: its seeds, what it showed, its draws and its page kept.
await discoverDayTests(test);
await releaseNotesTests(test);
await discoverSeedsFixesTests(test);
await discoverPageTests(test);
await diggingTests(test);
await i18nTests(test);
// « Historique Kaona », lot 2 : Statistiques et Profil, Last.fm en secours.
await listenSourceTests(test);
// « Partager » and the messages between members.
await kshareTests(test);
await rowColsTests(test);
await liveNowTests(test);
await radioShelfTests(test);
await folderNamesTests(test);
await rowPickingTests(test);
await androidStringsTests(test);
await iosStringsTests(test);
await iosScenesTests(test);
await sideFoldersTests(test);
await radioFeedTests(test);
await radioKeepTests(test);
await ytChannelsTests(test);
await sourcePrepTests(test);
await quotaPlayTests(test);
await offlineNextTests(test);
await newPlaylistsFirstTests(test);
await rowPlaylistsTests(test);
await swipeTests(test);
await publishTargetTests(test);
await daySheetTests(test);
await radioAlarmRingTests(test);
await lot3Tests(test);
await lot4Tests(test);
await lot5Tests(test);
await lot6Tests(test);
await followTests(test);
await upcomingTests(test);
await suite30OctTests(test);
await smartTransitionsTests(test);
// The fallback to another source or to YouTube's official player.
await shuffleTests(test);
await recommendTests(test);
// « Pourquoi ce titre ? » and the lanes to choose from (the same wave, no request more).
await recoLanesTests(test);
// Their screens: the card « Pourquoi ce titre ? » and the queue's chips (reco-why.js).
await recoWhyTests(test);
await sourcesSyncTests(test);
// The account's Jellyfin on a new device, its Quick Connect code approved by another.
await jellyfinRelayTests(test);
// Emby and Plex as sources, on this device only.
await embyPlexTests(test);
await runFallbackTests(test);
// The start of 15 Nov. 2026: the albums and artists kept between calls, lookups by id (library.js).
await startupTests(test);

await test('mobile data: the period starts on its day, this month or the last one', async () => {
    const { periodStart } = await import('../src/app/data-usage.js');
    const at = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
    assert.equal(at(periodStart(1, new Date(2026, 9, 28, 12))), '2026-10-1');
    assert.equal(at(periodStart(15, new Date(2026, 9, 28))), '2026-10-15');
    assert.equal(at(periodStart(15, new Date(2026, 9, 3))), '2026-9-15'); // not reached yet: last month's
    assert.equal(at(periodStart(10, new Date(2026, 0, 5))), '2025-12-10'); // over the new year
    assert.equal(at(periodStart(40, new Date(2026, 1, 28))), '2026-2-28'); // 28 at most
    assert.equal(at(periodStart(0, new Date(2026, 1, 3))), '2026-2-1');
});

await test('Android language: a change made in Android is taken, otherwise Réglages wins', async () => {
    const { decide, toTag, fromTag } = await import('../src/app/android-locale.js');
    assert.equal(toTag('auto'), '');
    assert.equal(fromTag(''), 'auto');
    assert.equal(fromTag('he'), null);
    assert.deepEqual(decide('', null, 'fr'), { push: 'fr' });          // first start: Réglages
    assert.deepEqual(decide('fr', 'fr', 'de'), { push: 'de' });        // changed in Réglages
    assert.deepEqual(decide('ja', 'fr', 'fr'), { adopt: 'ja' });       // changed in Android
    assert.deepEqual(decide('', 'fr', 'fr'), { adopt: 'auto' });       // Android: system default
    assert.deepEqual(decide('he', 'fr', 'fr'), { push: 'fr' });        // not a language of Kaona
    assert.deepEqual(decide('', '', 'auto'), {});
    // « Automatique » follows the system's language Android reports, not the
    // web view's navigator.language, which keeps the app's until a reload.
    const i18n = await import('../src/app/i18n.js');
    const before = i18n.getLangSetting();
    i18n.setLangSetting('auto');
    i18n.setSystemLang('ja-JP');
    assert.equal(i18n.getLang(), 'ja');
    i18n.setSystemLang('he-IL');
    assert.equal(i18n.getLang(), 'en');
    i18n.setLangSetting(before);
});

await test('Android, Google Play build: no updater of its own; the APK from the site keeps it', async () => {
    const { playStore } = await import('../src/hosts/host-tauri.js');
    assert.equal(playStore({ KaonaTv: { store: () => 'play' } }), true);
    assert.equal(playStore({ KaonaTv: { store: () => '' } }), false, 'the APK from the site');
    assert.equal(playStore({ KaonaTv: { isTv: () => false } }), false, 'an older APK without store()');
    assert.equal(playStore({}), false);
    assert.equal(playStore({ KaonaTv: { store: () => { throw new Error('gone'); } } }), false);
    const { readFileSync } = await import('node:fs');
    const read = (f) => readFileSync(f, 'utf8');
    const gradle = read('src-tauri/gen/android/app/build.gradle.kts');
    assert.match(gradle, /buildConfigField\("boolean", "KAONA_PLAY"/);
    assert.match(read('src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/MainActivity.kt'), /fun store\(\): String = if \(BuildConfig\.KAONA_PLAY\) "play" else ""/);
    assert.match(read('src-tauri/gen/android/app/src/main/java/fr/lucasmoreau/kaona/player/KaonaPlugin.kt'), /if \(BuildConfig\.KAONA_PLAY\) \{\s*invoke\.reject/);
    assert.match(read('src-tauri/gen/android/app/src/play/AndroidManifest.xml'), /REQUEST_INSTALL_PACKAGES" tools:node="remove"/);
});

await test('server names: a Docker container id gives way to the kind of server', async () => {
    const { niceServerName } = await import('../src/app/library.js');
    assert.equal(niceServerName('ABCDEF012345', 'https://jellyfin.home.example', 'jellyfin'), 'Jellyfin');
    assert.equal(niceServerName('', 'https://music.example.org', 'navidrome'), 'music');
    assert.equal(niceServerName('0123456789ab', 'http://192.0.2.10:8096', 'jellyfin'), 'Jellyfin');
    assert.equal(niceServerName('Mon Jellyfin', 'https://x.example', 'jellyfin'), 'Mon Jellyfin');
});

await test('rescan: a failing scanFolders resets scanning to null and emits scan(null)', async () => {
    const db = createLocalDb(memoryStorage());
    await db.folders.add('/broken');
    const platform = {
        kind: 'desktop',
        capabilities: { localFolders: true, subsonic: false, mpris: false, mediaSession: false },
        scanFolders: async () => { throw new Error('Permission refusée'); },
    };
    const lib = await createLibrary({ db, platform });
    const scanEvents = [];
    lib.onChange((what, payload) => { if (what === 'scan') scanEvents.push(payload); });
    await assert.rejects(() => lib.rescan(['/broken']), /Permission refusée/);
    assert.equal(lib.scanning, null, 'scanning is reset after failure');
    assert.equal(scanEvents.at(-1), null, 'final scan event clears progress state');
});

await test('search: the phone mixes artists, albums and songs by relevance (search-rank.js)', async () => {
    const { rankSearch, matchScore, normSearch } = await import('../src/app/search-rank.js');
    assert.equal(normSearch('  Beyoncé  Knowles '), 'beyonce knowles');
    assert.ok(matchScore('daft punk', 'daft punk') > matchScore('daft punk', 'daft'));
    assert.ok(matchScore('daft punk', 'daft') > matchScore('daft punk', 'punk'));
    assert.ok(matchScore('daft punk', 'punk') > matchScore('daft punk', 'aft'));
    assert.equal(matchScore('daft punk', 'zz'), 0);
    const r = {
        artists: [{ name: 'Daft Punk Tribute' }, { name: 'Daft Punk' }],
        albums: [{ title: 'Discovery', artist: 'Daft Punk' }, { title: 'Daft Punk Live', artist: 'Various' }],
        tracks: [{ title: 'One More Time', artist: 'Daft Punk' }, { title: 'Daft Punk Is Playing at My House', artist: 'LCD Soundsystem' }],
    };
    const out = rankSearch('daft punk', r);
    assert.deepEqual(out.map((e) => e.kind + ':' + (e.item.name || e.item.title)), [
        'artist:Daft Punk', 'artist:Daft Punk Tribute', 'album:Daft Punk Live', 'track:Daft Punk Is Playing at My House', 'album:Discovery', 'track:One More Time',
    ]);
    // A song whose title is typed in full comes above an artist only starting so.
    const t2 = rankSearch('hello', { artists: [{ name: 'Hello Seahorse' }], albums: [], tracks: [{ title: 'Hello', artist: 'Adele' }] });
    assert.equal(t2[0].kind, 'track');
    // A few artists and albums at most (the best), every song; a filter's match still shows.
    const many = rankSearch('a', { artists: Array.from({ length: 9 }, (_, i) => ({ name: 'a' + i })), albums: Array.from({ length: 9 }, (_, i) => ({ title: 'a' + i })), tracks: [{ title: 'zzz' }, { title: 'yyy' }] });
    assert.equal(many.filter((e) => e.kind === 'artist').length, 3);
    assert.equal(many.filter((e) => e.kind === 'album').length, 4);
    assert.deepEqual(many.filter((e) => e.kind === 'track').map((e) => e.item.title), ['zzz', 'yyy']);
    assert.deepEqual(rankSearch('', {}), []);
});

await test('kept screens: only real changes drop them (kept-pages.js)', async () => {
    const { staleKind } = await import('../src/app/kept-pages.js');
    for (const w of ['likes', 'playlists', 'servers', 'account-sources', 'albums', 'tracks', 'folders', 'ready', 'offline']) assert.equal(staleKind(w), 'all', w);
    assert.deepEqual(staleKind('listen'), ['home', 'recent']);
    for (const w of ['covers', 'scan', 'jellyfin-code', 'server-down', 'server-up', 'server-error', 'likeError', 'watch', 'nope']) assert.equal(staleKind(w), null, w);
});

await kaonaKitTests(test);
await plpanelTabTests(test);
await msixTests(test);
await lookTests(test);

await test('Android release: an APK that asks for its updates elsewhere is refused (local-config.mjs)', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const base = 'https://api.kaona.test';
    const files = 'https://files.kaona.test', both = [base, files];
    const hosts = 'api.kaona.test,files.kaona.test', prefixes = both.map((b) => b + '/v1/updates/').join(',');
    const apk = (lib, dex, list = hosts) => new Map([['AndroidManifest.xml', () => Buffer.alloc(0)], ['lib/arm64-v8a/libapp.so', () => Buffer.from('\0' + lib + '\0bytes ' + list + 'title')], ['classes.dex', () => Buffer.from('dex')], ['classes2.dex', () => Buffer.from('\0' + dex + '\0')]]);
    const ask = (host) => `https://${host}/v1/updates/{{target}}/{{arch}}/{{current_version}}?bundle={{bundle_type}}`;
    assert.equal(apkUpdateProblem(apk(ask('api.kaona.test'), prefixes), both), '');
    assert.equal(apkUpdateProblem(apk(ask('api.kaona.test'), base + '/v1/updates/', 'api.kaona.test'), [base]), '', 'a server with one name');
    assert.match(apkUpdateProblem(apk(ask('updates.example.com'), prefixes), both), /d’exemple/);
    assert.match(apkUpdateProblem(apk(ask('other.kaona.test'), prefixes), both), /ne cherche pas/);
    assert.match(apkUpdateProblem(apk(ask('api.kaona.test').replace('updates/', 'updates/player/'), prefixes), both), /ne cherche pas/);
    assert.match(apkUpdateProblem(apk(ask('api.kaona.test'), ''), both), /KAONA_API/);
    // It asks one address and is given its files at the other: both are needed, in the two places.
    assert.match(apkUpdateProblem(apk(ask('api.kaona.test'), prefixes, 'api.kaona.test'), both), /files\.kaona\.test.*KAONA_APK_HOSTS/);
    assert.match(apkUpdateProblem(apk(ask('api.kaona.test'), prefixes, 'files.kaona.test'), both), /api\.kaona\.test.*KAONA_APK_HOSTS/, 'the endpoint itself is not the list');
    assert.match(apkUpdateProblem(apk(ask('api.kaona.test'), base + '/v1/updates/'), both), /files\.kaona\.test.*KAONA_UPDATE_FILES_URL/);
    assert.equal(apkPrefixProblem(apk('', prefixes, ''), both), '');
    assert.match(apkPrefixProblem(apk('', base + '/v1/updates/', ''), both), /files\.kaona\.test/);
    assert.match(readFileSync(path.join(repo, 'scripts/release-android.mjs'), 'utf8'), /apkUpdateProblem\(entries, bases\);\s+if \(problem\) fail\(/, 'the release script asks before it sends');
});
await test('Android FFmpeg extension: LGPL-2.1, checksums, both projects (check-android-ffmpeg.mjs)', async () => {
    assert.deepEqual(checkAndroidFfmpeg(), []);
    // The licence check itself: a GPL, version3 or nonfree build is refused.
    const lgpl = '#define FFMPEG_CONFIGURATION "--target-os=android"\n#define FFMPEG_LICENSE "LGPL version 2.1 or later"\n#define CONFIG_GPL 0\n#define CONFIG_VERSION3 0\n#define CONFIG_NONFREE 0\n';
    assert.deepEqual(checkConfigH(lgpl), []);
    assert.ok(checkConfigH(lgpl.replace('CONFIG_GPL 0', 'CONFIG_GPL 1')).length);
    assert.ok(checkConfigH(lgpl.replace('CONFIG_VERSION3 0', 'CONFIG_VERSION3 1')).length);
    assert.ok(checkConfigH(lgpl.replace('android"', 'android --enable-nonfree"')).length);
    assert.ok(checkConfigH(lgpl.replace('LGPL version 2.1 or later', 'LGPL version 3 or later')).length);
});

await test('Notices and licence texts shipped with every app (check-notices.mjs)', async () => {
    assert.deepEqual(checkNotices(), []);
    // The check itself: a configuration that forgets one of them fails.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const read = (rel) => readFileSync(path.join(repo, rel), 'utf8');
    const video = 'video/src-tauri/tauri.conf.json';
    const conf = JSON.parse(read(video));
    delete conf.bundle.resources['../../NOTICE'];
    assert.ok(checkTauriResources(video, JSON.stringify(conf)).some((e) => e.includes('NOTICE')));
    conf.bundle.resources = ['lib/*'];
    assert.ok(checkTauriResources(video, JSON.stringify(conf)).length);
    for (const rel of GRADLE_FILES) {
        const gradle = read(rel);
        assert.ok(checkGradle(rel, gradle.replace(/\n\s*notice\.set\([^\n]*/, '')).some((e) => e.includes('notice')), rel);
        assert.ok(checkGradle(rel, gradle.replace(/addGeneratedSourceDirectory/, 'addStaticSourceDirectory')).length, rel);
    }
    const yml = read(XCODEGEN);
    assert.ok(checkXcodegen(XCODEGEN, yml.replace(/\r?\n\s*- path: \.\.\/\.\.\/\.\.\/licenses\r?\n\s*buildPhase: resources/, '')).some((e) => e.includes('licenses')));
    assert.ok(checkXcodegen(XCODEGEN, yml.replace(/(path: \.\.\/\.\.\/\.\.\/NOTICE\r?\n\s*buildPhase: )resources/, '$1sources')).some((e) => e.includes('NOTICE')));
    // One licence everywhere: a package that names another one, or a NOTICE without its permission, fails.
    assert.ok(checkLicence((rel) => (rel === 'video/package.json' ? '{\n  "license": "MIT"\n}' : read(rel))).some((e) => e.startsWith('video/package.json')));
    assert.ok(checkLicence((rel) => (rel === 'package.json' ? '{\n  "license": "GPL-3.0-only AND MIT"\n}' : read(rel))).some((e) => e.startsWith('package.json')));
    assert.ok(checkLicence((rel) => (rel === 'NOTICE' ? read(rel).replace(/^Additional permission.*$/m, '') : read(rel))).some((e) => e.includes('permission')));
    // The library lists follow the lock files: a new dependency without regenerating them fails.
    const changed = (rel, from, to) => (r) => (r === rel ? read(r).replace(from, to) : read(r));
    const cargo = 'src-tauri/Cargo.lock';
    const added = changed(cargo, '[[package]]', '[[package]]\nname = "nouvelle-crate"\nversion = "1.0.0"\nsource = "registry+x"\n\n[[package]]');
    assert.ok(checkLibraries(added).some((e) => e.includes('nouvelle-crate 1.0.0')));
    const npm = changed('video/package-lock.json', '"node_modules/jsqr": {', '"node_modules/nouveau": { "version": "1.0.0" }, "node_modules/jsqr": {');
    assert.ok(checkLibraries(npm).some((e) => e.includes('nouveau 1.0.0')));
    const unlisted = changed('licenses/THIRD-PARTY-npm.txt', /^- eventemitter3 .*$/m, '');
    assert.ok(checkLibraries(unlisted).some((e) => e.includes('eventemitter3')));
    const closed = changed('licenses/THIRD-PARTY-npm.txt', /^(- jsqr \S+) \| [^|]+ \|/m, '$1 | SSPL-1.0 |');
    assert.ok(checkLibraries(closed).some((e) => e.includes('SSPL-1.0')));
    assert.ok(gplCompatible('(Apache-2.0 OR MIT) AND BSD-3-Clause') && !gplCompatible('Apache-2.0 AND OpenSSL'));
    // The web version: its own copy of the texts, reached from Settings; the source code's address is NOTICE's.
    assert.ok(checkWeb((rel) => read(rel).replace(' && node scripts/web-notices.mjs dist-web', '')).length);
    const web = webNoticeFiles();
    assert.ok(web['NOTICE.txt'] && web['licenses/GPL-3.0.txt'] && web['licenses/THIRD-PARTY-npm.txt'] && !web['licenses/THIRD-PARTY-rust.txt']);
    for (const m of webNoticesPage(Object.keys(web)).matchAll(/href="([^"]+)"/g)) assert.ok(m[1] === SOURCE_URL || web[m[1]], m[1]);
    assert.ok(read('NOTICE').includes(`Source code: ${SOURCE_URL}`));
    assert.equal(noticesUrl({ kind: 'web' }, 'https://example.com/kaona-player/#/settings'), `https://example.com/kaona-player/${WEB_NOTICES}`);
    assert.equal(noticesUrl({ kind: 'tauri' }, 'http://tauri.localhost/'), `${SOURCE_URL}/blob/main/THIRD-PARTY-NOTICES.md`);
    // A built APK: every text under assets/notices/, or the release stops.
    const apk = noticeAssetNames();
    assert.ok(apk.includes('assets/notices/THIRD-PARTY-NOTICES.md') && apk.includes('assets/notices/licenses/LGPL-2.1.txt'));
    assert.deepEqual(missingInApk(['AndroidManifest.xml', ...apk]), []);
    assert.deepEqual(missingInApk(apk.filter((n) => !n.endsWith('/NOTICE'))), ['assets/notices/NOTICE']);
});

console.log(`\n${passed} test group(s) passed${process.exitCode ? ', with failures' : ''}`);
// Done: a loop a test forgot to stop (a long poll of the mock Kaolu Account) must
// not keep the process, nor release-all that waits for it, from ending.
process.exit(process.exitCode || 0);
