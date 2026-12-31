// The sound of Kaona on the iPhone: AVPlayer in the app, driven by the page
// through the stand-in of its <audio> element (src/hosts/native-audio.js, the
// `native_audio` command, src-tauri/src/lib.rs), like ExoPlayer on Android.
//
// One difference with Android: iOS suspends a web view in the background when
// no sound plays in it, so the page may sleep while this plays. The page hands
// over the next songs ahead (`queue`: address, title, artist, cover), and
// AVQueuePlayer goes on through them by itself, without a gap, screen locked;
// it tells the page (`track`), which catches up when it wakes
// (src/app/native-queue.js). The lock screen's player and the system's
// buttons (play, pause, next, previous, position) are this engine's own.
//
// Its events go back to the page as the element's own (playing, pause,
// ended, timeupdate…), with the position and duration, through
// window.__kaonaAudio.
//
// Like Android's engine, it crossfades (`crossfade`, crossfade.js): a few
// seconds before the end, a second AVPlayer carries on with the song that is
// leaving and fades it out while the queue moves on to the next one, which
// fades in. And it equalizes (`eq`, audio-output.js): the ten bands, as
// biquad filters in an audio tap on each song (KaonaEq, at the end of this file).
//
// High resolution (1 Nov.): each song asks iOS for its own sample rate on a
// wire or a USB DAC, and the page learns what is read and where it goes
// (window.__kaonaOutputInfo, the track's info sheet). Mobile data: KaonaNet
// says when the network is metered and counts the engine's bytes there.

import Accelerate
import AVFoundation
import AVKit
import Foundation
import MediaPlayer
import MediaToolbox
import Network
import UIKit
import UniformTypeIdentifiers
import WebKit

@_cdecl("kaona_audio_command")
public func kaonaAudioCommand(_ json: UnsafePointer<CChar>) {
    let data = Data(String(cString: json).utf8)
    guard let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    DispatchQueue.main.async { KaonaAudio.shared.command(msg) }
}

final class KaonaAudio: NSObject {
    static let shared = KaonaAudio()

    struct Song {
        let src: String
        var meta: [String: Any]
        var trackId: String { meta["trackId"] as? String ?? "" }
    }

    /// True once the page plays through this engine (WidgetBridge then leaves
    /// the lock screen to it).
    private(set) var active = false
    /// True while a film plays in Kaona Video: WebKit owns Now Playing & PiP.
    private(set) var yielded = false
    /// A guest of a SharePlay session (KaonaTogether): the host decides.
    var guestMode = false

    private let player = AVQueuePlayer()
    private var current: Song?
    private var upcoming: [Song] = []          // after the current one, in order
    private var history: [Song] = []           // the ones before, for « previous »
    private var songOf: [ObjectIdentifier: Song] = [:]
    // How long a song's file took to be ready with precise timing (Lucas, 18 Nov.: in the journal, once).
    private var readyWatch: [ObjectIdentifier: NSKeyValueObservation] = [:]
    private var metaSent = false
    private var pausedByPage = true
    private var tick: Timer?
    private var observations: [NSKeyValueObservation] = []
    private var itemObservation: NSKeyValueObservation?
    private weak var web: WKWebView?
    private var artwork: (url: String, art: MPMediaItemArtwork)?
    // The cover tall and moving on the lock screen (iOS 26, KaonaLockArt): an MPMediaItemAnimatedArtwork, kept as Any
    // so this class builds for older systems too.
    private var lockArt: (url: String, art: Any)?
    private var commandsReady = false
    private var commandTargets: [(MPRemoteCommand, Any)] = []
    // Crossfade: its length (0: none), the page's volume, the song leaving.
    private var fadeSeconds: Double = 0
    private var pageVolume: Float = 1
    private var ghost: AVPlayer?
    private var ghostWatch: NSKeyValueObservation?
    private var fadeTimer: Timer?
    private var fadedSrc = ""
    // The crossfade's share of the queue's player while two songs overlap (nil: none), and the song it
    // rose: that one's start is not faded again.
    private var crossK: Float?
    // Lucas, 18 Nov. (« un petit pop au début du fondu »): the leaving song's level when the ghost took
    // it over, and while that hand-over lasts (120 ms, both players on the same song), nothing else
    // sets the levels.
    private var ghostLevel: Float?
    private var overlapping = false
    private var crossedSrc = ""
    // The leaving song's loudness factor over the rising one's while they overlap: the page's level
    // becomes the rising song's as the queue moves on (regain), the ghost keeps its own song's.
    private var ghostRatio: Float = 1
    // « Fondu » of a song's start and end (`fade`, audio:fade), in seconds (0: none): worked out here on
    // the song's own time, so it goes on screen locked, the page asleep. `endFade`: a song in its last
    // seconds, whether its end fades (decided once, as it gets there: applyVolume, edgeFactor).
    private var edgeSeconds: Double = 0
    private var edgeTimer: Timer?
    private var endFade: (src: String, fades: Bool)?
    // Where a jump the engine makes itself is about to land in the song's time (a seek's target, 0 for
    // the lock screen's « next »), and the level in force where it leaves: until it has landed, « Fondu »
    // gives the lower of the two, so neither place is heard at the other's level (jump(to:)).
    private var landing: (t: Double, cap: Float)?

    private override init() {
        super.init()
        player.automaticallyWaitsToMinimizeStalling = true
        player.actionAtItemEnd = .advance
        // Its speed (KaonaFx.swift), kept after each play() before iOS 16.
        // After init: KaonaFx reads KaonaAudio.shared (guestMode), not made yet here.
        DispatchQueue.main.async { [weak self] in if let p = self?.player { KaonaFx.shared.watch(p) } }
        observations.append(player.observe(\.timeControlStatus, options: [.new]) { [weak self] p, _ in
            DispatchQueue.main.async { self?.statusChanged(p.timeControlStatus) }
        })
        observations.append(player.observe(\.currentItem, options: [.old, .new]) { [weak self] _, change in
            let old = change.oldValue ?? nil
            DispatchQueue.main.async { self?.itemChanged(from: old) }
        })
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(interrupted(_:)), name: AVAudioSession.interruptionNotification, object: nil)
        nc.addObserver(self, selector: #selector(routeChanged(_:)), name: AVAudioSession.routeChangeNotification, object: nil)
        nc.addObserver(self, selector: #selector(failed(_:)), name: .AVPlayerItemFailedToPlayToEndTime, object: nil)
        // « Stretched » past AVPlayer's slowest rate: what KaonaStretch says of the song it has.
        KaonaStretch.shared.onEvent = { [weak self] src, event in self?.stretchSaid(src, event) }
        #if targetEnvironment(simulator)
        KaonaStretch.selfTest()
        routeTest()
        #endif
    }

    // ----- the page's commands ---------------------------------------------------------

    func command(_ msg: [String: Any]) {
        let cmd = msg["cmd"] as? String ?? ""
        // Downloads, Kaona closed (KaonaDownloads, at the end of this file):
        // not the player's business, it stays as it is.
        switch cmd {
        case "downloads":
            KaonaDownloads.shared.schedule((msg["items"] as? [[String: Any]]) ?? [], dir: msg["dir"] as? String ?? "", wifiOnly: msg["wifiOnly"] as? Bool ?? true)
            return
        case "downloads-collect": KaonaDownloads.shared.collect(); return
        // Another account on this device (account-switch.js): what is kept of the last one outside the page.
        case "account-clear":
            KaonaDownloads.shared.clear()
            KaonaNotifications.shared.forget()
            kaonaWidgetsClear()
            return
        case "downloads-ack": KaonaDownloads.shared.ack((msg["ids"] as? [String]) ?? []); return
        // The music folders chosen in Files (KaonaFolders, at the end of this file).
        case "folders", "folders-pick", "folders-remove": KaonaFolders.shared.command(cmd, msg); return
        // The output picker (AirPlay, Bluetooth, the speaker), as the system's
        // own button opens it: the page's element plays nothing here, its
        // picker showed nothing (mobile.js addAirPlay, Lucas, 3 Nov.).
        case "route-picker": KaonaRoutePicker.shared.show(); return
        // The icon's quick actions, named in the page's language (ios-bridge.js pushShortcuts).
        case "shortcuts": KaonaEntry.shared.setShortcuts((msg["items"] as? [[String: Any]]) ?? []); return
        // A playlist exported (playlist-io.js): a file through the share sheet.
        case "share-file": KaonaShare.presentFile(name: msg["name"] as? String ?? "playlist.m3u8", text: msg["text"] as? String ?? "", title: msg["title"] as? String ?? ""); return
        // « Écouter ensemble » by a link (together.js shareLink): the share sheet.
        case "share-text": KaonaShare.present(text: msg["text"] as? String ?? "", title: msg["title"] as? String ?? ""); return
        // Listening together (KaonaTogether.swift).
        case "together-start", "together-state", "together-stop", "together-leave":
            KaonaTogether.shared.command(cmd, msg)
            return
        // The now playing screen's visualizer (np-backdrop.js): the music's
        // levels while it is open (KaonaMeter, at the end of this file).
        case "meter":
            let on = msg["on"] as? Bool ?? false
            KaonaMeter.shared.set(on: on)
            if on { for item in player.items() { KaonaEq.shared.attach(to: item) } }
            return
        // Speed, reverb and « Stretched » (KaonaFx.swift): the songs there now,
        // then the page knows the engine has them (native-fx.js).
        case "fx":
            KaonaFx.shared.set(msg)
            applyFx()
            run("window.__kaonaFx && window.__kaonaFx()")
            return
        // Mobile data (stream-quality.js, data-usage.js): metered or not, and
        // what the music took there since a time.
        case "network": KaonaNet.shared.watch(); return
        // A tap, a gesture, a lifted row (mobile.js haptic): the system's own
        // feedback, by kind (KaonaHaptics, at the end of this file).
        case "haptic": KaonaHaptics.play(msg["kind"] as? String ?? "selection"); return
        // « Suivre ma foulée » (stride.js): the runner's cadence drives the speed
        // (KaonaStride, at the end of WidgetBridge.swift).
        case "stride": KaonaStride.shared.command(msg); return
        case "yield":
            setYield(msg["on"] as? Bool ?? false)
            return
        // Kaolu Player's sleep timer (sleep-shared.js): the time to stop at, or « at the end of this
        // song », kept here because the page sleeps behind a locked screen (setSleep, below).
        case "sleep":
            setSleep(msg)
            return
        case "data-usage":
            let since = (msg["since"] as? NSNumber)?.doubleValue ?? 0
            run("window.__kaonaData && window.__kaonaData(\(KaonaNet.shared.bytes(since: since / 1000)))")
            return
        default: break
        }
        KaonaTogether.shared.watch()
        // A guest of a SharePlay session: the host's song plays here, the
        // page's own player stays aside (its volume still counts).
        if guestMode && ["load", "play", "pause", "seek", "queue", "stop", "meta", "crossfade"].contains(cmd) { return }
        KaonaDownloads.shared.start()
        if yielded && ["load", "play"].contains(cmd) { setYield(false) }
        if !active { active = true; setupCommands() }
        switch cmd {
        case "load": load(msg["src"] as? String ?? "", headers: msg["headers"] as? [String: String], meta: msg["meta"] as? [String: Any])
        case "play":
            pausedByPage = false
            activateSession()
            if player.currentItem == nil, let c = current { enqueue(c, after: nil) }
            if stretchPlays() { nowPlaying(); break }
            if let item = player.currentItem, item.currentTime() >= item.duration, item.duration.isNumeric { player.seek(to: .zero) }
            player.play()
            nowPlaying()
        case "pause":
            pausedByPage = true
            dropFade()
            player.pause()
            KaonaStretch.shared.pause()
            nowPlaying()
        case "seek":
            dropFade()
            let t = max(0, (msg["t"] as? Double) ?? Double(msg["t"] as? Int ?? 0))
            if stretching {
                KaonaStretch.shared.seek(to: t)
                emit(["seeked", "timeupdate"])
                nowPlaying()
                break
            }
            // Back to the start with « Fondu », it begins in silence: not at this place's level until
            // the completion below.
            jump(to: t)
            seekQueue(to: t) { [weak self] in
                if self?.landing?.t == t { self?.landing = nil }
                // Where it landed decides its fade again (a song a crossfade rose, sought back to its
                // start), at once: paused, the fade's clock does not run.
                self?.crossedSrc = ""
                self?.syncEdgeTimer()
                self?.applyVolume()
                self?.emit(["seeked", "timeupdate"]); self?.nowPlaying()
            }
        case "volume":
            pageVolume = Float(max(0, min(1, (msg["v"] as? Double) ?? 1)))
            applyVolume()
        // « Fondu » of a song's start and end (audio-bus.js engineFade): the seconds, 0 for none.
        case "fade":
            let before = edgeSeconds
            edgeSeconds = max(0, min(12, (msg["seconds"] as? Double) ?? Double(msg["seconds"] as? Int ?? 0)))
            if before != edgeSeconds { kaonaLog("audio natif : fondu de début et de fin de titre réglé à \(Int(edgeSeconds)) s") }
            // Said again as it was (the page does at each setting saved): what was decided for a song
            // in its last seconds stays.
            if before != edgeSeconds { endFade = nil }
            syncEdgeTimer()
            applyVolume()
        case "crossfade":
            let before = (fadeSeconds, smartFade)
            fadeSeconds = max(0, min(12, (msg["seconds"] as? Double) ?? Double(msg["seconds"] as? Int ?? 0)))
            if let smart = msg["smart"] as? Bool { smartFade = smart }
            if before != (fadeSeconds, smartFade) { kaonaLog("audio natif : fondu enchaîné réglé à \(Int(fadeSeconds)) s, jamais dans un album \(smartFade)") }
            if fadeSeconds == 0 { stopFade() }
        case "eq":
            let num = { (v: Any?) -> [Double] in ((v as? [Any]) ?? []).map { ($0 as? Double) ?? Double($0 as? Int ?? 0) } }
            let pre = (msg["preampDb"] as? Double) ?? Double(msg["preampDb"] as? Int ?? 0)
            KaonaEq.shared.set(on: msg["on"] as? Bool ?? false, bands: num(msg["bands"]), gains: num(msg["gains"]), preampDb: pre)
            // Turned on: the songs already there get the filters too.
            if KaonaEq.shared.on { for item in player.items() { KaonaEq.shared.attach(to: item) } }
        case "stop":
            stopFade()
            leaveStretch(resume: false, why: "arrêt")
            player.removeAllItems()
            current = nil
            upcoming = []
            emit(["emptied"])
        case "queue": queue(msg)
        case "meta":
            if var c = current, (msg["src"] as? String ?? c.src) == c.src {
                for (k, v) in msg where k != "cmd" { c.meta[k] = v }
                current = c
                nowPlaying()
            }
        default: break
        }
    }

    // A source: the current one again (the page catching up), one of the next
    // ones (the page moved on to it: jump there), or a new list of one.
    private func load(_ src: String, headers: [String: String]? = nil, meta: [String: Any]? = nil) {
        if src.isEmpty { command(["cmd": "stop"]); return }
        // A file of the phone starts at once (Lucas, 7 Nov.: « lecture
        // instantanée »): nothing to wait for; a stream keeps AVPlayer's
        // wait against stalls.
        player.automaticallyWaitsToMinimizeStalling = !(Self.url(src)?.isFileURL ?? false)
        // The song the fade went on to: the page catching up.
        if let c = current, c.src != src { stopFade() }
        if let c = current, c.src == src {
            emit(metaSent ? ["canplay"] : ["loadstart"])
            return
        }
        if let i = upcoming.firstIndex(where: { $0.src == src }) {
            // Skip to it: the ones before it are dropped (the page chose).
            if let c = current { history.append(c) }
            let target = upcoming[i]
            upcoming.removeFirst(i + 1)
            replaceAll(with: target)
            emit(["emptied", "loadstart"])
            return
        }
        if let c = current { history.append(c); if history.count > 500 { history.removeFirst() } }
        upcoming = []
        // The page's words for it (title, artist, cover) come with it: the
        // lock screen shows them from the start, never an empty song.
        var m: [String: Any] = meta ?? [:]
        if let h = headers { m["headers"] = h }
        replaceAll(with: Song(src: src, meta: m))
        emit(["emptied", "loadstart"])
    }

    private func replaceAll(with song: Song) {
        player.removeAllItems()
        songOf = [:]
        current = song
        metaSent = false
        enqueue(song, after: nil)
        enqueueNext()
        // Its level from its first sample (a fade set: it rises from silence).
        landing = nil
        applyVolume()
        syncStretch()
        nowPlaying()
    }

    // What comes after the current song, from the page (it may sleep later).
    private func queue(_ msg: [String: Any]) {
        let list = (msg["items"] as? [[String: Any]]) ?? []
        var songs = list.compactMap { m -> Song? in
            guard let src = m["src"] as? String, !src.isEmpty else { return nil }
            return Song(src: src, meta: m)
        }
        if let curMeta = msg["current"] as? [String: Any], var c = current, (curMeta["src"] as? String) == c.src {
            for (k, v) in curMeta { c.meta[k] = v }
            current = c
            nowPlaying()
        }
        // Lucas, 23 Nov.: Next on the locked screen, in « Titres likés », went back to the songs heard
        // already. The page, asleep, still on an older song, sent the songs after that one: the engine,
        // further on, took them as its next ones. A list for another song than this one: only what
        // comes after this one in it is kept; for a song heard already, the engine keeps its own list.
        if let c = current, let pageSrc = (msg["current"] as? [String: Any])?["src"] as? String, !pageSrc.isEmpty, pageSrc != c.src {
            if let i = songs.firstIndex(where: { $0.src == c.src }) {
                songs = Array(songs[(i + 1)...])
                kaonaLog("audio natif : liste de la page en retard, \(i + 1) titre(s) déjà joués retirés")
            } else if history.contains(where: { $0.src == pageSrc }) {
                // The page's song is one heard already: its list is behind this one.
                kaonaLog("audio natif : liste de la page en retard (titre déjà joué), liste gardée")
                return
            }
        }
        upcoming = songs
        queueShuffled = msg["shuffle"] as? Bool ?? false
        // The item waiting in AVQueuePlayer must be the new next one.
        let items = player.items()
        if items.count > 1 {
            for extra in items.dropFirst() { player.remove(extra); songOf[ObjectIdentifier(extra)] = nil }
        }
        enqueueNext()
    }

    private func enqueue(_ song: Song, after: AVPlayerItem?) {
        guard let url = Self.url(song.src) else { return }
        // A stream that wants headers (SoundCloud's API: its token).
        let headers = song.meta["headers"] as? [String: String] ?? [:]
        var opts: [String: Any] = [:]
        if !headers.isEmpty { opts["AVURLAssetHTTPHeaderFieldsKey"] = headers }
        // Lucas, 18 Nov.: at a crossfade between two Jellyfin songs, the end « stuttered, its last notes
        // again and again ». The ghost (maybeFade) asks for precise timing, this item did not: on an MP3
        // or a FLAC without a seek table its clock is an estimate from the bitrate, and the ghost, put at
        // this item's time on its own exact clock, played other seconds of the song. With a crossfade
        // set, a file (not an HLS stream: its segments are timed exactly) now has the same clock as its ghost.
        let precise = fadeSeconds > 0 && !Self.isHLS(url)
        if precise { opts[AVURLAssetPreferPreciseDurationAndTimingKey] = true }
        let asset = AVURLAsset(url: url, options: opts)
        let item = AVPlayerItem(asset: asset)
        if precise {
            let key = ObjectIdentifier(item)
            let t0 = Date()
            let title = (song.meta["title"] as? String) ?? "?"
            readyWatch[key] = item.observe(\.status, options: [.new]) { [weak self] it, _ in
                guard it.status != .unknown else { return }
                DispatchQueue.main.async {
                    kaonaLog("audio natif : « \(title) » prêt en \(String(format: "%.1f", Date().timeIntervalSince(t0))) s (temps précis)")
                    self?.readyWatch[key] = nil
                }
            }
        }
        KaonaFx.shared.prepare(item)
        item.kaonaBoost = Self.boost(of: song)
        if KaonaEq.shared.on || KaonaFx.shared.needsTap || KaonaMeter.shared.on || item.kaonaBoost > 1.001 { KaonaEq.shared.attach(to: item) }
        songOf[ObjectIdentifier(item)] = song
        if player.canInsert(item, after: after) { player.insert(item, after: after) }
    }

    // The speed and effects on every song there, the crossfade's ghost too.
    private func applyFx() {
        var players: [AVPlayer] = [player]
        var items = player.items()
        if let g = ghost {
            players.append(g)
            if let gi = g.currentItem { items.append(gi) }
        }
        KaonaFx.shared.apply(players: players, items: items)
        if KaonaFx.shared.needsTap { for item in items { KaonaEq.shared.attach(to: item) } }
        syncStretch()
        nowPlaying()
    }

    // One song waiting behind the current one, for a gapless change.
    private func enqueueNext() {
        guard player.items().count == 1, let next = upcoming.first, let cur = player.currentItem else { return }
        enqueue(next, after: cur)
    }

    // ----- what AVPlayer says ------------------------------------------------------------

    private func itemChanged(from old: AVPlayerItem?) {
        itemObservation = nil
        landing = nil // landed (« next »), or a seek in a song that is gone
        guard let item = player.currentItem else {
            // The list ran out: the page decides what comes next.
            if old != nil, current != nil { emit(["pause", "ended"], ended: true) }
            return
        }
        if let song = songOf[ObjectIdentifier(item)] {
            if let c = current, c.src != song.src {
                // AVQueuePlayer went on by itself to the next song: its own
                // loudness (audio-bus.js), the page's volume holding the last one's.
                regain(from: c, to: song)
                history.append(c)
                if history.count > 500 { history.removeFirst() }
                if let i = upcoming.firstIndex(where: { $0.src == song.src }) { upcoming.removeFirst(i + 1) }
                current = song
                metaSent = false
                emit(["track"], extra: ["trackId": song.trackId])
                // The sleep timer's « à la fin du titre »: that song is over, this one does not start.
                if sleepTrack { sleepStop("fin du titre") }
            }
            // Another song than the one a crossfade rose: that mark was for it only.
            if song.src != crossedSrc { crossedSrc = "" }
        }
        // The new song's level at once (its start fades in when « Fondu » is set).
        syncEdgeTimer()
        applyVolume()
        if let old = old { songOf[ObjectIdentifier(old)] = nil }
        itemObservation = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            DispatchQueue.main.async { self?.itemStatus(it) }
        }
        // A song queued ahead is ready already: its status never changes again.
        if item.status == .readyToPlay { describe(item) }
        enqueueNext()
        syncStretch()
        nowPlaying()
    }

    private func itemStatus(_ item: AVPlayerItem) {
        guard item === player.currentItem else { return }
        switch item.status {
        case .readyToPlay:
            if !metaSent { metaSent = true; emit(["loadedmetadata", "durationchange", "canplay"]) }
            nowPlaying()
            describe(item)
        case .failed:
            // The address without its query: a stream's key never goes to the log.
            let shown = current.map { String($0.src.split(separator: "?", maxSplits: 1).first ?? "").prefix(90) } ?? ""
            kaonaLog("audio natif : erreur \(item.error?.localizedDescription ?? "?") sur \(shown)")
            let ns = item.error as NSError?
            let code = ns?.domain == NSURLErrorDomain ? 2 : 4
            emit(["error"], extra: ["error": code])
        default: break
        }
    }

    @objc private func failed(_ n: Notification) {
        guard let item = n.object as? AVPlayerItem, item === player.currentItem else { return }
        DispatchQueue.main.async { self.emit(["error"], extra: ["error": 2]) }
    }

    private func statusChanged(_ status: AVPlayer.TimeControlStatus) {
        // KaonaStretch has the song: the queue's player stays paused, whatever started it.
        if stretching, status != .paused { player.pause(); return }
        switch status {
        case .playing:
            emit(["playing"])
            heardCheck()
            tick?.invalidate()
            // In the common modes, like the two fades' clocks: a finger scrolling the page (the run loop
            // in its tracking mode) stopped them, a song starting then stayed silent, a crossfade stuck.
            let t = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in
                self?.emit(["timeupdate"]); self?.maybeFade()
                self?.sleepCheck()
                self?.syncEdgeTimer()
                if let s = self { KaonaNet.shared.count(s.player.items(), current: s.player.currentItem) }
                self?.keepLockScreen()
            }
            RunLoop.main.add(t, forMode: .common)
            tick = t
        case .waitingToPlayAtSpecifiedRate:
            emit(["waiting"])
        case .paused:
            tick?.invalidate()
            tick = nil
        @unknown default: break
        }
        syncEdgeTimer()
        applyVolume()
        nowPlaying()
    }

    // A call, Siri, another app's sound: paused, and on again when it ends.
    @objc private func interrupted(_ n: Notification) {
        guard let raw = n.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
        DispatchQueue.main.async {
            if type == .began {
                kaonaLog("audio natif : session audio prise par une autre app")
                self.dropFade()
                KaonaStretch.shared.pause()
                if !self.pausedByPage { self.emit(["pause"]) }
            } else if let o = n.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt,
                      AVAudioSession.InterruptionOptions(rawValue: o).contains(.shouldResume), !self.pausedByPage {
                self.activateSession()
                if !self.stretchPlays() { self.player.play() }
                self.emit(["play"])
            }
        }
    }

    // Headphones pulled: paused, like every music app.
    @objc private func routeChanged(_ n: Notification) {
        DispatchQueue.main.async { self.routeMoved() }
        guard let raw = n.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
        DispatchQueue.main.async {
            guard !self.pausedByPage else { return }
            self.pausedByPage = true
            self.dropFade()
            self.player.pause()
            KaonaStretch.shared.pause()
            self.emit(["pause"])
        }
    }

    // The page's volume is the user's level times the song's loudness factor
    // (`gain`, 0.05 to 1). Going on alone, the engine swaps the factor; the
    // page sets the same when it catches up.
    /// A quiet song raised past 100 % (the page's `boost`, audio-bus.js boostFactor: 1 to +9 dB), in
    /// its tap, a limiter after it (EqTap.amplify). Lucas, 17 nov.: « remonter les morceaux doux ».
    static func boost(of song: Song) -> Float {
        let b = (song.meta["boost"] as? Double) ?? Double(song.meta["boost"] as? Int ?? 1)
        return Float(max(1, min(2.82, b.isFinite ? b : 1)))
    }

    private func regain(from old: Song, to new: Song) {
        guard let g0 = old.meta["gain"] as? Double, let g1 = new.meta["gain"] as? Double, g0 > 0.01, g1 > 0.01, g0 != g1 else { return }
        pageVolume = Float(max(0, min(1, Double(pageVolume) / g0 * g1)))
        // In a crossfade the ghost still plays the old song: not at the new one's factor.
        if crossK != nil { ghostRatio *= Float(g0 / g1) }
        applyVolume()
    }

    // ----- the volume ----------------------------------------------------------------------
    // One place works it out: the page's level (the listener's × the song's loudness) × the crossfade's
    // share × the fade of the song's start and end. Nothing else writes `player.volume`, so a pause, a
    // seek or a skip in the middle of a fade never leaves it low: the next call puts it where the
    // song's time says.

    private func applyVolume() {
        // KaonaStretch's song: the page's level as it is (no « Fondu » on a song stretched for hours).
        KaonaStretch.shared.volume = pageVolume
        if overlapping { return }
        if let k = crossK {
            // Two songs overlap: the crossfade is the fade of both, nothing else on them (but the
            // sleep timer's last seconds, on both). The ghost goes down from the level its song had.
            player.volume = pageVolume * k * sleepK
            let full = min(1, pageVolume * ghostRatio) * sleepK
            ghost?.volume = min(full, ghostLevel ?? full) * (1 - k)
            return
        }
        let v = pageVolume * edgeFactor() * sleepK
        if abs(player.volume - v) > 0.0005 { player.volume = v }
    }

    // ----- the sleep timer (Kaolu Player, sleep-shared.js) ----------------------------------
    // The page's own timer never comes behind a locked screen (the page sleeps while this plays): the
    // page says here when to stop (`at`, the wall clock's milliseconds, with the seconds of the fade
    // before it) or « at the end of this song » (`track`), and neither to cancel. The time is looked at
    // on the playing song's half-second tick, against the wall clock: nothing playing then, nothing
    // to stop, and a time long past is forgotten (a song started again the morning after plays on).

    private var sleepAt: Double = 0            // seconds since 1970 (0: none)
    private var sleepFadeSeconds: Double = 4
    private var sleepTrack = false
    private var sleepK: Float = 1              // the fade's share of the level, 1 outside it
    private var sleepFader: Timer?

    private func setSleep(_ msg: [String: Any]) {
        let was = sleepAt > 0 || sleepTrack
        sleepFader?.invalidate()
        sleepFader = nil
        sleepAt = 0
        sleepTrack = msg["track"] as? Bool ?? false
        if sleepK != 1 { sleepK = 1; applyVolume() }
        let at = ((msg["at"] as? NSNumber)?.doubleValue ?? 0) / 1000
        if at > Date().timeIntervalSince1970 {
            sleepAt = at
            sleepFadeSeconds = max(0, min(120, (msg["fade"] as? NSNumber)?.doubleValue ?? 4))
            kaonaLog("audio natif : minuteur de sommeil, arrêt dans \(Int((at - Date().timeIntervalSince1970) / 60)) min")
        } else if sleepTrack {
            kaonaLog("audio natif : minuteur de sommeil, arrêt à la fin du titre")
        } else if was {
            kaonaLog("audio natif : minuteur de sommeil annulé")
        }
    }

    /// On the playing song's tick, and ten times a second during the fade.
    private func sleepCheck() {
        guard sleepAt > 0 else { return }
        let left = sleepAt - Date().timeIntervalSince1970
        if left <= -5 {
            // Its time passed while nothing played: over, nothing is stopped.
            sleepFader?.invalidate()
            sleepFader = nil
            sleepAt = 0
            if sleepK != 1 { sleepK = 1; applyVolume() }
            return
        }
        if left <= 0 { sleepStop("heure atteinte"); return }
        guard sleepFadeSeconds > 0, left <= sleepFadeSeconds else { return }
        sleepK = Float(max(0, min(1, left / sleepFadeSeconds)))
        applyVolume()
        if sleepFader == nil {
            let t = Timer(timeInterval: 0.1, repeats: true) { [weak self] _ in self?.sleepCheck() }
            RunLoop.main.add(t, forMode: .common)
            sleepFader = t
        }
    }

    /// The timer's end: paused as by the listener, the level back for next time; the page is told.
    private func sleepStop(_ why: String) {
        sleepFader?.invalidate()
        sleepFader = nil
        sleepAt = 0
        sleepTrack = false
        if !pausedByPage || player.timeControlStatus != .paused {
            pausedByPage = true
            dropFade()
            player.pause()
            emit(["pause"])
        }
        sleepK = 1
        applyVolume()
        nowPlaying()
        kaonaLog("audio natif : minuteur de sommeil, lecture arrêtée (\(why))")
    }

    /// A song's length: AVPlayer's, else the page's (a stream whose length it does not know); 0 unknown.
    private func songLength(of item: AVPlayerItem, _ song: Song) -> Double {
        let d = item.duration.seconds
        if d.isFinite && d > 0 { return d }
        return (song.meta["duration"] as? Double) ?? Double(song.meta["duration"] as? Int ?? 0)
    }

    /// Whether this song's end is to be crossed with the next one (maybeFade's own conditions): the
    /// crossfade is then its fade out, and the next song's fade in.
    private func crossfadeAhead(_ cur: Song, _ d: Double) -> Bool {
        guard fadeSeconds > 0, !sleepTrack, let next = upcoming.first, next.src != cur.src else { return false }
        // Prepared for this song and given up (its end not loaded in time, a second player that stayed
        // silent): it is not tried again (maybeFade), its end is « Fondu »'s.
        if fadedSrc == cur.src && ghost == nil && fadeTimer == nil { return false }
        if smartFade && !queueShuffled && Self.albumNeighbours(cur.meta, next.meta) { return false }
        return d.isFinite && d >= fadeSeconds * 2 + 10
    }

    /// « Fondu » at the current song's time, 0 to 1: the curve of audio-bus.js fadeFactor (it rises over
    /// its first seconds and, when it is longer than twice the fade, falls over its last ones). Not on
    /// top of a crossfade: the song one rose does not rise again, and an end that will be crossed with
    /// the next song (crossfadeAhead) does not fall first; album neighbours, a last song, a song with
    /// nothing known after it keep their fade. A guest of a SharePlay session: the host's sound as it is.
    private func edgeFactor() -> Float {
        guard edgeSeconds > 0, !guestMode, let item = player.currentItem else { return 1 }
        // The item's song, with the page's latest words when it is the current one (its length).
        var known = songOf[ObjectIdentifier(item)]
        if let c = current, known == nil || known?.src == c.src { known = c }
        guard let song = known else { return 1 }
        let t = landing?.t ?? item.currentTime().seconds
        // Not started yet: silent until its time is known (it rises from there), never a burst.
        guard t.isFinite else { return item.status == .readyToPlay ? 1 : 0 }
        var f: Double = 1
        if t < edgeSeconds, song.src != crossedSrc { f = min(f, max(0, t / edgeSeconds)) }
        let d = songLength(of: item, song)
        if d.isFinite, d > edgeSeconds * 2 {
            let left = d - t
            if left < edgeSeconds {
                // Decided once, as the song gets there: a next song found later does not bring the level
                // back up (maybeFade then leaves this end alone), nor a list changed take it down.
                if endFade?.src != song.src { endFade = (song.src, !crossfadeAhead(song, d)) }
                if endFade?.fades == true { f = min(f, max(0, left / edgeSeconds)) }
            } else if endFade?.src == song.src {
                endFade = nil // sought back before its end: decided again when it returns there
            }
        }
        return min(Float(f), landing?.cap ?? 1)
    }

    /// Whether the current song is in the seconds « Fondu » works on: its first ones, its last ones, and
    /// the two before those (the half-second tick is what finds it getting there).
    private func nearEdge() -> Bool {
        guard let item = player.currentItem else { return false }
        let t = landing?.t ?? item.currentTime().seconds
        guard t.isFinite, t >= edgeSeconds else { return true }
        var known = songOf[ObjectIdentifier(item)]
        if let c = current, known == nil || known?.src == c.src { known = c }
        guard let song = known else { return false }
        let d = songLength(of: item, song)
        return d.isFinite && d > edgeSeconds * 2 && d - t < edgeSeconds + 2
    }

    /// The fade's own clock, finer than the half-second tick, while a song plays its first or last
    /// seconds with « Fondu » set; not for the rest of the song (asked again by the tick, at a new song,
    /// after a seek). Stopped, the level is set a last time: where the song's time says, to stay.
    private func syncEdgeTimer() {
        let want = edgeSeconds > 0 && player.timeControlStatus != .paused && nearEdge()
        if !want, edgeTimer != nil { applyVolume() }
        if want, edgeTimer == nil {
            let t = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in self?.applyVolume() }
            RunLoop.main.add(t, forMode: .common)
            edgeTimer = t
        } else if !want, let t = edgeTimer {
            t.invalidate()
            edgeTimer = nil
        }
    }

    /// A jump the engine makes itself is about to start (a seek, the lock screen's « next »): from now
    /// the level is the one of where it lands (`landing`), no higher than this place's; applyVolume
    /// goes back to the song's own time once it has landed (the seek's completion, itemChanged).
    private func jump(to t: Double) {
        // With a song there only: its change or its seek's end is what clears `landing`.
        guard player.currentItem != nil else { return }
        let cap = edgeFactor()
        crossedSrc = ""
        landing = (t, cap)
        syncEdgeTimer()
        applyVolume()
    }

    // ----- a guest of a SharePlay session (KaonaTogether) ------------------------------

    /// The host's song at `at` seconds: loaded when it changes, moved when
    /// it drifts by more than a second and a half, playing or paused as there.
    func guestPlay(src: String, meta: [String: Any], at: Double, playing: Bool) {
        if !active { active = true; setupCommands() }
        guestMode = true
        KaonaFx.shared.follow(player) // the host's time: at 1
        stopFade()
        leaveStretch(resume: false, why: "invité d'une écoute à deux")
        if current?.src != src {
            upcoming = []
            replaceAll(with: Song(src: src, meta: meta))
            player.seek(to: CMTime(seconds: at, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero)
        } else if let item = player.currentItem, abs(item.currentTime().seconds - at) > 1.5 {
            player.seek(to: CMTime(seconds: at, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero)
        }
        pausedByPage = !playing
        if playing { activateSession(); player.play() } else { player.pause() }
        nowPlaying()
    }

    func guestPause() {
        pausedByPage = true
        player.pause()
        nowPlaying()
    }

    /// The session over: silence, and the page's player is back in charge.
    func guestStop() {
        guestMode = false
        KaonaFx.shared.follow(player)
        player.pause()
        player.removeAllItems()
        current = nil
        upcoming = []
        emit(["emptied"])
        nowPlaying()
    }

    // ----- « Stretched » past AVPlayer's slowest rate (KaonaStretch, KaonaFx.swift) ------------
    // Past 32 times KaonaStretch decodes the song and stretches it itself. The queue's item stays
    // loaded, paused: the list, the lock screen and the page's words go on from here, in the song's
    // time, and the queue's player takes the song back where it is when the stretch is left. No
    // crossfade nor « Fondu » meanwhile. A song KaonaStretch cannot read (an HLS stream) stays with
    // the queue's player, at its slowest, and the page is told.

    private var stretchSrc = ""        // the song KaonaStretch has: it prepares it or plays it
    private var stretchRefused = ""    // the current song, when KaonaStretch could not read it
    private var seeking: (item: AVPlayerItem, to: Double)?   // a seek of the queue's player, not landed yet
    private var seekNo = 0
    #if targetEnvironment(simulator)
    private var pageSpy: ((String) -> Void)?   // routeTest: the page's scripts kept, not sent
    #endif

    /// KaonaStretch has the current song: the queue's player stays paused.
    private var stretching: Bool { !stretchSrc.isEmpty && stretchSrc == current?.src }

    /// Whether this song is KaonaStretch's to start, not the queue's player's.
    private func stretchTakes(_ src: String?) -> Bool {
        guard let src = src, !src.isEmpty else { return false }
        return KaonaFx.shared.wantsStretch && src != stretchRefused
    }

    /// The queue's player to `t` in its song, exactly. Until it lands its own time is still the old
    /// place: `queueTime` says where it is going.
    private func seekQueue(to t: Double, then: (() -> Void)? = nil) {
        seekNo += 1
        let n = seekNo
        seeking = player.currentItem.map { (item: $0, to: t) }
        player.seek(to: CMTime(seconds: t, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if n == self.seekNo { self.seeking = nil }
                then?()
            }
        }
    }

    /// Where the queue's player is in this item, or is going.
    private func queueTime(_ item: AVPlayerItem) -> Double {
        if let s = seeking, s.item === item { return s.to }
        return item.currentTime().seconds
    }

    /// The queue's player has the current song back at `at`: where KaonaStretch had got to, or was
    /// sent before its first sound (while it has the song, a seek goes to it alone).
    private func handBack(at: Double) {
        guard let item = player.currentItem, let cur = current, songOf[ObjectIdentifier(item)]?.src == cur.src else { return }
        if !(abs(queueTime(item) - at) <= 0.05) { seekQueue(to: at) { [weak self] in self?.nowPlaying() } }
    }

    /// After anything that changes who plays the current song (the `fx` command, another song, a
    /// guest's session): KaonaStretch begins it, follows the settings, or hands it back.
    private func syncStretch() {
        guard let cur = current else { leaveStretch(resume: false, why: "plus de titre"); return }
        if stretchRefused != cur.src { stretchRefused = "" }
        guard stretchTakes(cur.src), let url = Self.url(cur.src) else {
            leaveStretch(resume: true, why: "réglage")
            sayStretch()
            return
        }
        let fx = KaonaFx.shared.settings()
        if stretchSrc == cur.src {
            KaonaStretch.shared.retune(stretch: fx.stretch, window: fx.window)
            sayStretch()
            return
        }
        // Another song, or this one taken from the queue's player: from where it is.
        dropFade()
        var at = 0.0
        if let item = player.currentItem, songOf[ObjectIdentifier(item)]?.src == cur.src {
            let t = queueTime(item)
            if t.isFinite, t > 0 { at = t }
        }
        player.pause()
        stretchSrc = cur.src
        KaonaStretch.shared.begin(src: cur.src, url: url, headers: cur.meta["headers"] as? [String: String] ?? [:], at: at,
                                  stretch: fx.stretch, window: fx.window, volume: pageVolume, play: !pausedByPage)
        if !pausedByPage { emit(["waiting"]) }
        sayStretch()
    }

    /// « Play » for the current song when KaonaStretch has it, or takes it now; false: the queue's player.
    private func stretchPlays() -> Bool {
        syncStretch()
        guard stretching else { return false }
        let st = KaonaStretch.shared
        let sounding = st.playing
        st.play()
        // As the queue's player says when it starts: it sounds, or the song is still coming (`.ready` then).
        if stretching, !sounding { emit([st.playing ? "playing" : "waiting"]) }
        // A server's song that waited, paused, starts coming to the phone now.
        if stretching, st.busy { sayStretch() }
        return true
    }

    /// KaonaStretch lets the song go. `resume`: the queue's player has it back, where it had got to.
    private func leaveStretch(resume: Bool, why: String) {
        guard !stretchSrc.isEmpty else { return }
        let mine = stretching
        let at = KaonaStretch.shared.position
        stretchSrc = ""
        KaonaStretch.shared.stop(why)
        guard resume, mine, player.currentItem != nil else { return }
        handBack(at: at)
        if !pausedByPage { player.play() }
        applyVolume()
        nowPlaying()
    }

    private func stretchSaid(_ src: String, _ event: KaonaStretch.Event) {
        guard src == stretchSrc, stretching else { return }
        switch event {
        case .ready:
            emit(KaonaStretch.shared.playing ? ["playing", "timeupdate"] : ["timeupdate"])
            sayStretch()
            nowPlaying()
        case .tick:
            emit(["timeupdate"])
            keepLockScreen()
        case .refused(_, let at):
            // Not a song it can read: the queue's player has it, slowed as far as it goes.
            stretchSrc = ""
            stretchRefused = src
            sayStretch()
            handBack(at: at)
            if !pausedByPage { player.play() }
            nowPlaying()
        case .ended:
            // As the queue's player at a song's end: the next one (the page may sleep), else the page decides.
            stretchSrc = ""
            KaonaStretch.shared.stop("fin du titre")
            if !upcoming.isEmpty, player.items().count < 2 { enqueueNext() }
            if !upcoming.isEmpty, player.items().count >= 2 { player.advanceToNextItem() } else { player.removeAllItems() }
        }
    }

    /// The page's clock and the line under its controls (native-fx.js onStretch): this song is
    /// stretched as asked (`preparing`: not heard yet, a server's song is coming to the phone), or
    /// stays at the queue's player's slowest.
    private func sayStretch() {
        guard KaonaFx.shared.wantsStretch, let cur = current else { return }
        let o: [String: Any] = ["src": cur.src, "ok": stretchRefused != cur.src, "max": Int(KaonaFx.playerStretchMax),
                                "preparing": stretching && KaonaStretch.shared.busy]
        guard let data = try? JSONSerialization.data(withJSONObject: o), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__kaonaStretch && window.__kaonaStretch(\(json))")
    }

    // ----- crossfade ---------------------------------------------------------------------
    // The song leaving goes on in `ghost`, in step with the queue's, then the
    // queue moves on (the page follows, as at a song's end): the next song
    // rises while the ghost fades out. Not for a short song, nor when the next
    // is the same (« repeat this song »), nor with nothing after.

    // Lucas, 4 Nov.: some songs ended without a crossfade. The ghost was made
    // at the fade's start and had two seconds to load the song's end again
    // from the server (a stream, mobile data): often too little. It is now
    // made 12 s before, waits at the fade's point, and starts in step then.
    // A stream with no length known to AVPlayer takes the page's (`duration`).
    private var ghostReady = false
    private var ghostParking = false

    // Smart transitions (Lucas, 7 Nov.), with the
    // page's « crossfade intelligent » (`smart`, crossfade.js):
    //  - never inside an album: two tracks of an album one after the other
    //    (not shuffled) follow each other without a gap, as the album goes
    //    (albumNeighbours, the page's isConsecutiveAlbumTransition);
    //  - the fade on the song's real end: when the ghost is prepared, the
    //    file's last 25 s are read (AVAssetReader, a file or a plain HTTP
    //    file; not an HLS stream) and the end of its last 50 ms above
    //    -45 dBFS is where the fade ends; the silence after is skipped (the
    //    ghost stops with the fade). Not read, or too late: the file's end.
    private var smartFade = true
    private var queueShuffled = false
    private var realEnd: (src: String, at: Double)?

    private func maybeFade() {
        sayWhyNoFade()
        guard fadeSeconds > 0, fadeTimer == nil, !pausedByPage,
              let item = player.currentItem, let cur = current,
              let next = upcoming.first, next.src != cur.src else {
            if ghost != nil && fadeTimer == nil && (current == nil || current?.src != fadedSrc) { stopFade() }
            return
        }
        // Another song than the one prepared for (a skip): that ghost goes.
        if ghost != nil && fadedSrc != cur.src { stopFade() }
        // Its end is fading out already (« Fondu »: its next song came too late to cross them): no
        // crossfade on top, which would bring it back up.
        if let e = endFade, e.src == cur.src, e.fades {
            if ghost != nil { stopFade() }
            return
        }
        // Never inside an album.
        if smartFade && !queueShuffled && Self.albumNeighbours(cur.meta, next.meta) {
            if ghost != nil && fadeTimer == nil { stopFade() }
            return
        }
        // The sleep timer stops at this song's end: it is not crossed with a song that will not play.
        if sleepTrack {
            if ghost != nil { stopFade() }
            return
        }
        var d = item.duration.seconds
        if !d.isFinite || d <= 0 { d = (cur.meta["duration"] as? Double) ?? Double(cur.meta["duration"] as? Int ?? 0) }
        guard d.isFinite, d >= fadeSeconds * 2 + 10 else { return }
        let now = item.currentTime().seconds
        let left = fadeEnd(cur.src, d) - now
        if let g = ghost {
            if ghostReady, left <= fadeSeconds, left > 0.6 { startGhost(g) }
            else if !ghostReady, left <= 0.6 { kaonaLog("audio natif : fondu enchaîné manqué (fin pas chargée à temps)"); stopFade() }
            return
        }
        guard fadedSrc != cur.src, d - now <= fadeSeconds + 30, d - now > 1 else { return }
        fadedSrc = cur.src
        realEnd = nil
        // Lucas, 7 Nov.: at the fade the song stopped short and a few seconds
        // of it came again. A compressed stream's seek (MP3, FLAC without a
        // seek table) is an estimate from its bitrate: the ghost took the song
        // over a few seconds off. Its own asset now asks for precise timing,
        // prepared 30 s before (it may read more of the file); not ready in
        // time, the song ends as it would have, without a jump.
        var opts: [String: Any] = [AVURLAssetPreferPreciseDurationAndTimingKey: true]
        if let h = cur.meta["headers"] as? [String: String], !h.isEmpty { opts["AVURLAssetHTTPHeaderFieldsKey"] = h }
        let ghostAsset: AVAsset = (item.asset as? AVURLAsset).map { AVURLAsset(url: $0.url, options: opts) } ?? item.asset
        let gi = AVPlayerItem(asset: ghostAsset)
        let askedAt = Date()
        gi.preferredForwardBufferDuration = fadeSeconds + 6
        KaonaFx.shared.prepare(gi)
        gi.kaonaBoost = Self.boost(of: cur)
        if KaonaEq.shared.on || KaonaFx.shared.needsTap || KaonaMeter.shared.on || gi.kaonaBoost > 1.001 { KaonaEq.shared.attach(to: gi) }
        let g = AVPlayer(playerItem: gi)
        g.volume = 0
        g.automaticallyWaitsToMinimizeStalling = false
        ghost = g
        ghostReady = false
        let src = cur.src
        // Ready: at the fade's point, paused, its buffer filling.
        ghostWatch = gi.observe(\.status, options: [.initial, .new]) { [weak self] it, _ in
            DispatchQueue.main.async {
                guard let self = self, self.ghost === g else { return }
                if it.status == .failed { self.stopFade(); return }
                guard it.status == .readyToPlay, !self.ghostReady, self.ghostWatch != nil else { return }
                self.ghostWatch = nil
                self.parkGhost(g, src: src, d: d, askedAt: askedAt)
            }
        }
        if smartFade, let ua = ghostAsset as? AVURLAsset { findRealEnd(src: src, url: ua.url, options: opts, ghost: g) }
    }

    /// Where the fade ends: the song's real end when it was read, else the file's.
    private func fadeEnd(_ src: String, _ d: Double) -> Double {
        if let r = realEnd, r.src == src, r.at < d { return r.at }
        return d
    }

    /// The ghost waits at the fade's point (paused, its buffer filling). The
    /// real end found while it went there: it goes again, before that end.
    private func parkGhost(_ g: AVPlayer, src: String, d: Double, askedAt: Date) {
        guard ghost === g, fadeTimer == nil, !ghostParking else { return }
        let end = fadeEnd(src, d)
        let pos = player.currentTime().seconds
        let target = CMTime(seconds: max((pos.isFinite ? pos : 0) + 1, end - fadeSeconds), preferredTimescale: 1000)
        ghostReady = false
        ghostParking = true
        g.seek(to: target, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] ok in
            DispatchQueue.main.async {
                guard let self = self, self.ghost === g else { return }
                self.ghostParking = false
                guard ok else { self.stopFade(); return }
                if abs(self.fadeEnd(src, d) - end) > 0.5 { self.parkGhost(g, src: src, d: d, askedAt: askedAt); return }
                self.ghostReady = true
                kaonaLog("audio natif : fondu prêt en \(String(format: "%.1f", Date().timeIntervalSince(askedAt))) s (position précise)")
            }
        }
    }

    /// Tracks of an album one after the other: the same album (its key, or
    /// its title and album artist without one), the next track or the next
    /// disc's first; no numbers on both, the same album is enough.
    private static func albumNeighbours(_ a: [String: Any], _ b: [String: Any]) -> Bool {
        func text(_ v: Any?) -> String { ((v as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
        func num(_ v: Any?) -> Int {
            if let n = v as? NSNumber { return max(0, n.intValue) }
            if let s = v as? String, let n = Int(s.trimmingCharacters(in: .whitespaces)) { return max(0, n) }
            return 0
        }
        func artist(_ m: [String: Any]) -> String { let x = text(m["albumArtist"]); return x.isEmpty ? text(m["artist"]) : x }
        let k1 = text(a["albumKey"]), k2 = text(b["albumKey"])
        let same: Bool
        if !k1.isEmpty && !k2.isEmpty { same = k1 == k2 }
        else { let t1 = text(a["album"]); same = !t1.isEmpty && t1 == text(b["album"]) && artist(a) == artist(b) }
        guard same else { return false }
        let d1 = max(1, num(a["discNo"])), d2 = max(1, num(b["discNo"]))
        let n1 = num(a["trackNo"]), n2 = num(b["trackNo"])
        if n1 > 0 && n2 > 0 { return (d1 == d2 && n2 == n1 + 1) || (d2 == d1 + 1 && n2 == 1) }
        return n1 == 0 && n2 == 0
    }

    /// An HLS stream (SoundCloud's): timed by its segments, never a file to read.
    private static func isHLS(_ url: URL) -> Bool {
        let path = url.path.lowercased()
        return path.hasSuffix(".m3u8") || path.hasSuffix(".m3u") || url.absoluteString.lowercased().contains("m3u8")
            || url.pathComponents.contains(where: { $0.lowercased() == "hls" })
    }

    /// The song's real end, read in the background; on the main queue then.
    private func findRealEnd(src: String, url: URL, options: [String: Any], ghost g: AVPlayer) {
        let scheme = (url.scheme ?? "").lowercased()
        let path = url.path.lowercased()
        guard url.isFileURL || scheme == "http" || scheme == "https" else { return }
        // An HLS stream (SoundCloud's): not a file to read.
        guard !path.hasSuffix(".m3u8"), !path.hasSuffix(".m3u"), !url.absoluteString.lowercased().contains("m3u8"),
              !url.pathComponents.contains(where: { $0.lowercased() == "hls" }) else { return }
        let asset = AVURLAsset(url: url, options: options)
        let askedAt = Date()
        Task.detached(priority: .utility) {
            guard let track = try? await asset.loadTracks(withMediaType: .audio).first,
                  let length = try? await asset.load(.duration) else {
                DispatchQueue.main.async { KaonaAudio.shared.realEndFound(src: src, at: nil, duration: 0, askedAt: askedAt, ghost: g) }
                return
            }
            let total: Double = length.seconds
            // The reading blocks: on a queue of its own, not the tasks' threads.
            DispatchQueue.global(qos: .utility).async {
                let at: Double? = (total.isFinite && total > 30) ? KaonaAudio.lastSound(asset: asset, track: track, duration: total) : nil
                DispatchQueue.main.async { KaonaAudio.shared.realEndFound(src: src, at: at, duration: total, askedAt: askedAt, ghost: g) }
            }
        }
    }

    private func realEndFound(src: String, at: Double?, duration: Double, askedAt: Date, ghost g: AVPlayer) {
        guard let cur = current, cur.src == src, fadedSrc == src else { return }
        let took = Date().timeIntervalSince(askedAt)
        guard let at = at, took <= 12 else {
            kaonaLog("audio natif : fin réelle non lue, fondu à la fin du fichier")
            return
        }
        let silence = duration - at
        let pos = player.currentTime().seconds
        // Less than half a second of silence, or found too late: as before.
        guard silence >= 0.5, pos.isFinite, at > pos + 2 else { return }
        realEnd = (src, at)
        kaonaLog("audio natif : fin réelle à \(String(format: "%.1f", at)) s (silence de \(String(format: "%.1f", silence)) s)")
        if ghost === g, fadeTimer == nil, ghostReady, let item = g.currentItem {
            let d = item.duration.seconds.isFinite ? item.duration.seconds : duration
            parkGhost(g, src: src, d: max(d, duration), askedAt: askedAt)
        }
    }

    /// The end of the last 50 ms window above -45 dBFS (first channel) in
    /// the file's last 25 s; nil when it cannot be read, or all of it is quiet.
    private static func lastSound(asset: AVURLAsset, track: AVAssetTrack, duration d: Double) -> Double? {
        guard let reader = try? AVAssetReader(asset: asset) else { return nil }
        let span: Double = min(25, d)
        let from: Double = d - span
        reader.timeRange = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 1000), duration: CMTime(seconds: span, preferredTimescale: 1000))
        let settings: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false,
        ]
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: settings)
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { return nil }
        reader.add(output)
        guard reader.startReading() else { return nil }
        // -45 dBFS as a mean square: 10^(-45/10).
        let threshold: Float = powf(10, -4.5)
        let deadline = Date().addingTimeInterval(10)
        var start: Double = -1
        var rate: Double = 0
        var channels: Int = 1
        var window: Int = 1
        var acc: Float = 0
        var inWindow: Int = 0
        var frames: Int = 0
        var last: Double? = nil
        var samples: [Float] = []
        while let sb = output.copyNextSampleBuffer() {
            if Date() > deadline { reader.cancelReading(); return nil }
            if start < 0 {
                guard let fd = CMSampleBufferGetFormatDescription(sb),
                      let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(fd)?.pointee,
                      asbd.mSampleRate > 0 else { continue }
                rate = asbd.mSampleRate
                channels = max(1, Int(asbd.mChannelsPerFrame))
                window = max(1, Int(rate * 0.05))
                let pts: Double = CMSampleBufferGetPresentationTimeStamp(sb).seconds
                start = pts.isFinite ? pts : from
            }
            guard let block = CMSampleBufferGetDataBuffer(sb) else { continue }
            let bytes: Int = CMBlockBufferGetDataLength(block)
            let count: Int = bytes / MemoryLayout<Float>.size
            let n: Int = count / channels
            guard n > 0 else { continue }
            if samples.count < count { samples = [Float](repeating: 0, count: count) }
            let status: OSStatus = samples.withUnsafeMutableBytes { (raw: UnsafeMutableRawBufferPointer) -> OSStatus in
                guard let dest = raw.baseAddress else { return -1 }
                return CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: count * MemoryLayout<Float>.size, destination: dest)
            }
            guard status == kCMBlockBufferNoErr else { continue }
            var i: Int = 0
            while i < n {
                let take: Int = min(window - inWindow, n - i)
                var sq: Float = 0
                samples.withUnsafeBufferPointer { (p: UnsafeBufferPointer<Float>) in
                    guard let base = p.baseAddress else { return }
                    vDSP_svesq(base + i * channels, vDSP_Stride(channels), &sq, vDSP_Length(take))
                }
                acc += sq
                inWindow += take
                i += take
                frames += take
                if inWindow >= window {
                    if acc / Float(inWindow) > threshold { last = start + Double(frames) / rate }
                    acc = 0
                    inWindow = 0
                }
            }
        }
        guard reader.status == .completed, rate > 0 else { return nil }
        if inWindow > 0, acc / Float(inWindow) > threshold { last = start + Double(frames) / rate }
        return last
    }

    private func startGhost(_ g: AVPlayer) {
        ghostReady = false
        var started = false
        ghostWatch = g.observe(\.timeControlStatus, options: [.new]) { [weak self] p, _ in
            guard p.timeControlStatus == .playing else { return }
            DispatchQueue.main.async {
                guard let self = self, self.ghost === g, !started else { return }
                started = true
                // In step with the queue's song (a short seek: its buffer is there), then the hand-over.
                g.seek(to: self.player.currentTime() + CMTime(seconds: 0.05, preferredTimescale: 1000), toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] ok in
                    DispatchQueue.main.async {
                        guard let self = self, self.ghost === g else { return }
                        if ok { self.handOver(to: g) } else { self.stopFade() }
                    }
                }
            }
        }
        g.seek(to: player.currentTime(), toleranceBefore: .zero, toleranceAfter: .zero)
        g.play()
        KaonaFx.shared.follow(g)
        // Nothing within two seconds: the song ends as it would have.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self = self, self.ghost === g, !started else { return }
            kaonaLog("audio natif : fondu enchaîné manqué (second lecteur muet)")
            self.stopFade()
        }
    }

    private func handOver(to g: AVPlayer) {
        ghostWatch = nil
        if player.items().count < 2 { enqueueNext() }
        guard player.items().count >= 2 else { stopFade(); return }
        // Both players on the leaving song for 120 ms: the ghost rises to its level as the queue's
        // player goes down, so a few milliseconds between them or a level apart is never a click.
        let level = player.volume
        overlapping = true
        let o0 = Date()
        let overlap = Timer(timeInterval: 0.01, repeats: true) { [weak self] t in
            guard let self = self else { t.invalidate(); return }
            guard self.ghost === g, self.overlapping else { t.invalidate(); return }
            let s = Float(min(1, Date().timeIntervalSince(o0) / 0.12))
            g.volume = level * s
            self.player.volume = level * (1 - s)
            if s >= 1 {
                t.invalidate()
                self.overlapping = false
                self.ghostLevel = level
                self.crossOver(to: g)
            }
        }
        RunLoop.main.add(overlap, forMode: .common)
    }

    private func crossOver(to g: AVPlayer) {
        guard ghost === g, player.items().count >= 2 else { stopFade(); return }
        // The song that rises: the crossfade is its fade in (edgeFactor). From here the ghost has the
        // page's level and the queue's player none (applyVolume, crossK).
        crossedSrc = songOf[ObjectIdentifier(player.items()[1])]?.src ?? ""
        // Lucas, 18 Nov. (the end heard again): both clocks at the hand-over, in the journal.
        let mainAt = player.currentTime().seconds, ghostAt = g.currentTime().seconds
        kaonaLog("audio natif : fondu, titre sortant à \(String(format: "%.2f", mainAt)) s, second lecteur à \(String(format: "%.2f", ghostAt)) s")
        crossK = 0
        applyVolume()
        player.advanceToNextItem()
        player.play()
        let t0 = Date()
        // On the song's real end: the fade ends there, the silence after is not heard.
        var length = fadeSeconds
        if let r = realEnd, r.src == fadedSrc {
            let pos = g.currentTime().seconds
            if pos.isFinite { length = min(fadeSeconds, max(1, r.at - pos)) }
        }
        var stalled = false
        let timer = Timer(timeInterval: 0.05, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            let k = Float(min(1, Date().timeIntervalSince(t0) / length))
            if !stalled, g.timeControlStatus != .playing {
                stalled = true
                kaonaLog("audio natif : fondu, le second lecteur s'arrête (\(g.timeControlStatus == .paused ? "en pause" : "attend des données"))")
            }
            self.crossK = k
            self.applyVolume()
            if k >= 1 { self.stopFade() }
        }
        RunLoop.main.add(timer, forMode: .common)
        fadeTimer = timer
        kaonaLog("audio natif : fondu enchaîné (\(Int(length)) s)")
    }

    /// The listener's own move (a pause, a seek, a call, headphones pulled): what was prepared goes, and
    /// the song may be prepared again. `fadedSrc` kept, a song sought or paused in its last half minute
    /// ended without a crossfade.
    private func dropFade() {
        stopFade()
        fadedSrc = ""
    }

    /// In the journal, once a song: why its end will not be crossed with the next one (asked in its last
    /// half minute, where the fade is prepared). Lucas, 13 nov.: a crossfade set and not heard, and
    /// nothing said which of these it was.
    private var fadeSaid = ""
    private func sayWhyNoFade() {
        guard fadeSeconds > 0, fadeTimer == nil, ghost == nil, !pausedByPage,
              let item = player.currentItem, let cur = current, fadeSaid != cur.src else { return }
        var d = item.duration.seconds
        if !d.isFinite || d <= 0 { d = (cur.meta["duration"] as? Double) ?? Double(cur.meta["duration"] as? Int ?? 0) }
        let now = item.currentTime().seconds
        guard d.isFinite, d > 0, now.isFinite, d - now <= fadeSeconds + 30, d - now > 1 else { return }
        var why = ""
        if let next = upcoming.first {
            if next.src == cur.src { why = "le titre suivant est le même" }
            else if smartFade && !queueShuffled && Self.albumNeighbours(cur.meta, next.meta) { why = "titres voisins d'un même album" }
            else if d < fadeSeconds * 2 + 10 { why = "titre trop court" }
        } else { why = "pas de titre suivant connu du moteur (à chercher : SoundCloud, repli)" }
        guard !why.isEmpty else { return }
        fadeSaid = cur.src
        kaonaLog("audio natif : pas de fondu enchaîné pour « \((cur.meta["title"] as? String) ?? "?") » : \(why)")
    }

    private func stopFade() {
        fadeTimer?.invalidate()
        fadeTimer = nil
        ghostWatch = nil
        if let g = ghost { g.pause(); g.replaceCurrentItem(with: nil) }
        ghost = nil
        ghostReady = false
        ghostParking = false
        crossK = nil
        ghostRatio = 1
        overlapping = false
        ghostLevel = nil
        applyVolume()
    }

    // ----- the lock screen and the system's buttons ---------------------------------------

    private func activateSession() {
        let s = AVAudioSession.sharedInstance()
        // Taking the session silences the app that sounds (Spotify's, driven from the page): written when there is one.
        let other = s.isOtherAudioPlaying
        do {
            try s.setCategory(.playback, mode: .default, options: [])
            try s.setActive(true)
            if other { kaonaLog("audio natif : session audio prise, une autre app jouait") }
        } catch {
            kaonaLog("audio natif : session audio refusée (\(error.localizedDescription))")
        }
    }

    // Once per song, what should make it heard: a song that plays in silence
    // (« Écouter sur cet appareil », 28 Oct.) says here which link is missing.
    private var heardOf: ObjectIdentifier?
    private func heardCheck() {
        guard let item = player.currentItem, heardOf != ObjectIdentifier(item) else { return }
        heardOf = ObjectIdentifier(item)
        let s = AVAudioSession.sharedInstance()
        let route = s.currentRoute.outputs.map { "\($0.portType.rawValue)" }.joined(separator: "+")
        let fx = KaonaFx.shared.settings()
        let tap = item.audioMix != nil
        // What the lock screen shows (the page's words come after the song's start).
        let song = songOf[ObjectIdentifier(item)]
        let title: String = ((song?.src == current?.src ? current?.meta["title"] : nil) ?? song?.meta["title"]) as? String ?? "?"
        let vol = String(format: "%.2f", player.volume)
        let page = String(format: "%.2f", pageVolume)
        kaonaLog("audio natif : son « \(title) » volume \(vol) (page \(page)), muet \(player.isMuted), vitesse \(player.rate), sortie \(route.isEmpty ? "aucune" : route), session \(s.category.rawValue) volume système \(String(format: "%.2f", s.outputVolume)), tap \(tap) (égaliseur \(KaonaEq.shared.on), réverb \(fx.reverb), flou \(fx.smear), niveaux \(KaonaMeter.shared.on)), fondu \(fadeTimer != nil), fondu de titre \(Int(edgeSeconds)) s, invité \(guestMode)")
    }

    private func setYield(_ on: Bool) {
        if on {
            guard !yielded else { return }
            yielded = true
            if !pausedByPage || player.timeControlStatus != .paused {
                pausedByPage = true
                dropFade()
                player.pause()
                KaonaStretch.shared.pause()
                emit(["pause"])
            }
            for (cmd, token) in commandTargets {
                cmd.removeTarget(token)
            }
            commandTargets.removeAll()
            commandsReady = false
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            MPNowPlayingInfoCenter.default().playbackState = .unknown
            kaonaLog("audio natif : écran verrouillé cédé à la vidéo")
        } else {
            guard yielded else { return }
            yielded = false
            if active {
                setupCommands()
                nowPlaying()
            }
            kaonaLog("audio natif : écran verrouillé repris")
        }
    }

    private func setupCommands() {
        guard !commandsReady, !yielded else { return }
        commandsReady = true
        commandTargets.removeAll()
        let cc = MPRemoteCommandCenter.shared()
        let addTarget = { [weak self] (cmd: MPRemoteCommand, handler: @escaping (MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus) in
            let token = cmd.addTarget(handler: handler)
            self?.commandTargets.append((cmd, token))
        }
        cc.skipForwardCommand.isEnabled = false
        cc.skipBackwardCommand.isEnabled = false
        cc.playCommand.isEnabled = true
        cc.pauseCommand.isEnabled = true
        cc.togglePlayPauseCommand.isEnabled = true
        cc.nextTrackCommand.isEnabled = true
        cc.previousTrackCommand.isEnabled = true
        cc.changePlaybackPositionCommand.isEnabled = true
        addTarget(cc.playCommand) { [weak self] _ in self?.systemPlay(true); return .success }
        addTarget(cc.pauseCommand) { [weak self] _ in self?.systemPlay(false); return .success }
        addTarget(cc.togglePlayPauseCommand) { [weak self] _ in
            guard let self = self else { return .commandFailed }
            self.systemPlay(self.stretching ? !KaonaStretch.shared.playing : self.player.timeControlStatus == .paused)
            return .success
        }
        addTarget(cc.nextTrackCommand) { [weak self] _ in self?.systemNext(); return .success }
        addTarget(cc.previousTrackCommand) { [weak self] _ in self?.systemPrevious(); return .success }
        addTarget(cc.changePlaybackPositionCommand) { [weak self] e in
            guard let e = e as? MPChangePlaybackPositionCommandEvent else { return .commandFailed }
            if self?.guestMode == true { KaonaTogether.shared.control("seek", positionMs: e.positionTime * 1000); return .success }
            self?.command(["cmd": "seek", "t": e.positionTime])
            return .success
        }
        kaonaLog("audio natif : boutons du système pris en charge")
    }

    private func systemPlay(_ play: Bool) {
        // A guest's buttons are asked of the host, who tells everyone.
        if guestMode { KaonaTogether.shared.control(play ? "play" : "pause"); return }
        if play {
            pausedByPage = false
            activateSession()
            if !stretchPlays() { player.play() }
            emit(["play"])
        } else {
            pausedByPage = true
            dropFade()
            player.pause()
            KaonaStretch.shared.pause()
            emit(["pause"])
        }
        nowPlaying()
    }

    // Next: the engine goes on by itself (the page may sleep), the page follows.
    private func systemNext() {
        if guestMode { return } // the host chooses the songs
        if !upcoming.isEmpty {
            if player.items().count < 2 { enqueueNext() }
            // The next song's level before its first sample (« Fondu »: from silence), not this song's
            // until itemChanged, a moment after. A crossfade under way keeps its own levels.
            if crossK == nil { jump(to: 0) }
            // Stretched past the player's slowest rate, the next song is KaonaStretch's to start (itemChanged).
            let stretched = stretchTakes(upcoming.first?.src)
            player.advanceToNextItem()
            if !pausedByPage, !stretched { player.play() }
        } else {
            // The page catches up with this engine first (native-queue.js), then goes on: never back to its old song.
            run("window.__kaonaNativeNext ? window.__kaonaNativeNext() : (window.kaona && window.kaona.player && window.kaona.player.next())")
        }
    }

    // Previous: the start of the song after three seconds, else the one before.
    private func systemPrevious() {
        if guestMode { return }
        if (stretching ? KaonaStretch.shared.position : player.currentTime().seconds) > 3 || history.isEmpty {
            command(["cmd": "seek", "t": 0.0])
            return
        }
        stopFade()
        let prev = history.removeLast()
        if let c = current { regain(from: c, to: prev); upcoming.insert(c, at: 0) }
        player.removeAllItems()
        songOf = [:]
        current = prev
        metaSent = false
        enqueue(prev, after: nil)
        enqueueNext()
        // Its level from its first sample, as replaceAll does.
        landing = nil
        applyVolume()
        if !pausedByPage, !stretchTakes(prev.src) { player.play() }
        syncStretch()
        emit(["track"], extra: ["trackId": prev.trackId])
        nowPlaying()
    }

    private func nowPlaying() {
        guard active, !yielded else { return }
        var info: [String: Any] = [:]
        let m = current?.meta ?? [:]
        info[MPMediaItemPropertyTitle] = m["title"] as? String ?? ""
        info[MPMediaItemPropertyArtist] = m["artist"] as? String ?? ""
        if let album = m["album"] as? String { info[MPMediaItemPropertyAlbumTitle] = album }
        if let item = player.currentItem {
            let d = item.duration.seconds
            if d.isFinite { info[MPMediaItemPropertyPlaybackDuration] = d }
            // A live radio (live-radios.js, NTS, FIP…): no end, the lock screen says « En direct » without a bar.
            if item.status == .readyToPlay, item.duration.isIndefinite { info[MPNowPlayingInfoPropertyIsLiveStream] = true }
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = item.currentTime().seconds
        }
        var paused = player.timeControlStatus == .paused
        var rate = Double(KaonaFx.shared.rate)
        if stretching {
            // KaonaStretch's song: its place in the song's own time, going 1/stretch as fast.
            let st = KaonaStretch.shared
            paused = !st.playing
            rate = st.rate
            info[MPNowPlayingInfoPropertyElapsedPlaybackTime] = st.position
            if info[MPMediaItemPropertyPlaybackDuration] == nil, st.duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = st.duration }
        }
        info[MPNowPlayingInfoPropertyPlaybackRate] = paused ? 0.0 : rate
        let cover = m["cover"] as? String ?? ""
        if let a = artwork, a.url == cover { info[MPMediaItemPropertyArtwork] = a.art }
        else if !cover.isEmpty { loadArtwork(cover) }
        if #available(iOS 26.0, *), let a = lockArt, a.url == cover { KaonaLockArt.shared.put(a.art, in: &info) }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        MPNowPlayingInfoCenter.default().playbackState = paused ? .paused : .playing
    }

    // The lock screen showed the buttons without the title, the artist nor
    // the cover (Lucas, 6 Nov.): something else wrote over it (the web view's
    // own player). While a song plays, its words are put back, said once a song.
    private var lockScreenFixedFor = ""
    private func keepLockScreen() {
        guard active, !yielded, let c = current, let title = c.meta["title"] as? String, !title.isEmpty else { return }
        let shown = MPNowPlayingInfoCenter.default().nowPlayingInfo?[MPMediaItemPropertyTitle] as? String ?? ""
        guard shown != title else { return }
        if lockScreenFixedFor != c.src {
            lockScreenFixedFor = c.src
            kaonaLog("écran verrouillé : « \(shown) » au lieu de « \(title) », remis")
        }
        nowPlaying()
    }

    private func loadArtwork(_ cover: String) {
        guard let url = URL(string: cover) else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data = data, let image = UIImage(data: data) else { return }
            DispatchQueue.main.async {
                guard let self = self, (self.current?.meta["cover"] as? String) == cover else { return }
                self.artwork = (cover, MPMediaItemArtwork(boundsSize: image.size) { _ in image })
                self.nowPlaying()
                // The tall moving cover of the lock screen (Lucas, 26 Nov.), made once per cover.
                if #available(iOS 26.0, *) {
                    KaonaLockArt.shared.prepare(cover, image: image) { [weak self] art in
                        guard let self = self, (self.current?.meta["cover"] as? String) == cover else { return }
                        self.lockArt = (cover, art)
                        self.nowPlaying()
                    }
                }
            }
        }.resume()
    }

    // ----- the page --------------------------------------------------------------------

    private func emit(_ types: [String], extra: [String: Any] = [:], ended: Bool = false) {
        var s = extra
        s["types"] = types
        s["src"] = current?.src ?? ""
        let item = player.currentItem
        s["t"] = item.map { max(0, $0.currentTime().seconds) } ?? 0
        let d = item?.duration.seconds ?? .nan
        s["d"] = d.isFinite ? d : NSNull()
        s["paused"] = player.timeControlStatus == .paused
        s["ended"] = ended
        s["ready"] = item?.status == .readyToPlay ? 4 : (item == nil ? 0 : 1)
        if stretching {
            // KaonaStretch's song: where it is in the song, whether it sounds (the queue's item waits, paused).
            let st = KaonaStretch.shared
            s["t"] = st.position
            if !d.isFinite, st.duration > 0 { s["d"] = st.duration }
            s["paused"] = !st.playing
            if st.ready { s["ready"] = 4 }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: s), let json = String(data: data, encoding: .utf8) else { return }
        run("window.__kaonaAudio && window.__kaonaAudio(\(json))")
    }

    /// A script for the page (KaonaDownloads' answers).
    func page(_ script: String) { DispatchQueue.main.async { self.run(script) } }

    private func run(_ script: String) {
        #if targetEnvironment(simulator)
        if let spy = pageSpy { spy(script); return }
        #endif
        if web == nil { web = Self.findWeb() }
        web?.evaluateJavaScript(script, completionHandler: nil)
    }

    static func findWeb() -> WKWebView? {
        func find(_ view: UIView) -> WKWebView? {
            if let w = view as? WKWebView { return w }
            for sub in view.subviews { if let w = find(sub) { return w } }
            return nil
        }
        for scene in UIApplication.shared.connectedScenes {
            for window in (scene as? UIWindowScene)?.windows ?? [] { if let w = find(window) { return w } }
        }
        return nil
    }

    // A server's stream (http, https, HLS), or a file of the device: an
    // offline song, which the page knows as asset://localhost/<path>.
    static func url(_ src: String) -> URL? {
        for prefix in ["asset://localhost/", "http://asset.localhost/", "https://asset.localhost/"] where src.hasPrefix(prefix) {
            let path = String(src.dropFirst(prefix.count)).removingPercentEncoding ?? ""
            return URL(fileURLWithPath: path.hasPrefix("/") ? path : "/" + path)
        }
        return URL(string: src)
    }
}

#if targetEnvironment(simulator)
// The simulator only, and never a sound: with KAONA_STRETCH_ROUTE=<a silent WAV file> in the app's
// environment (and a second one beside it, « -2 »), the page's commands are given to the engine as
// the page sends them, « Stretched » at 100 times, KaonaStretch in its offline mode (no output
// device), and the state after each one is written beside the file (<file>.route.log) with the
// scripts meant for the page (kept, not sent). The queue's player is never started: the song is only
// handed back to it paused.
extension KaonaAudio {
    fileprivate func routeTest() {
        guard let path = ProcessInfo.processInfo.environment["KAONA_STRETCH_ROUTE"], FileManager.default.fileExists(atPath: path) else { return }
        let log = path + ".route.log"
        try? FileManager.default.removeItem(atPath: log)
        let write = { (line: String) in
            NSLog("%@", "stretched, routage : " + line)
            let old = (try? String(contentsOfFile: log, encoding: .utf8)) ?? ""
            try? (old + line + "\n").write(toFile: log, atomically: true, encoding: .utf8)
        }
        let first = URL(fileURLWithPath: path).absoluteString
        let second = URL(fileURLWithPath: path.replacingOccurrences(of: ".wav", with: "-2.wav")).absoluteString
        // `fx` without its answer to the page, which would send its own settings back.
        let setFx = { (k: Double) in
            KaonaFx.shared.set(["rate": 1 / k, "keepPitch": true, "reverb": false, "wet": 0.45, "direct": 0.725, "smear": true, "window": 0.4, "stretch": k])
            self.applyFx()
        }
        let say = { (label: String) in
            let st = KaonaStretch.shared
            let info = MPNowPlayingInfoCenter.default().nowPlayingInfo ?? [:]
            let num = { (k: String) -> String in (info[k] as? NSNumber).map { String(format: "%.4f", $0.doubleValue) } ?? "-" }
            let title = String((self.current?.src ?? "aucun").suffix(14))
            write("\(label) | titre \(title) | KaonaStretch : l'a \(self.stretching), prêt \(st.ready), joue \(st.playing), position \(String(format: "%.3f", st.position)) s, vitesse \(String(format: "%.5f", st.rate)) | lecteur de la file : état \(self.player.timeControlStatus.rawValue) (0 = pause), \(self.player.items().count) élément(s), temps \(String(format: "%.3f", self.player.currentTime().seconds)) s, volume de la page \(self.pageVolume) | écran verrouillé : \(num(MPNowPlayingInfoPropertyElapsedPlaybackTime)) s à \(num(MPNowPlayingInfoPropertyPlaybackRate)), durée \(num(MPMediaItemPropertyPlaybackDuration))")
        }
        let served = ProcessInfo.processInfo.environment["KAONA_STRETCH_ROUTE_HTTP"]
        let steps: [(Double, () -> Void)] = [
            (6, {
                write("routage : \(first)")
                self.pageSpy = { script in
                    if script.contains("__kaonaLevel") || script.contains("__kaonaNet") || script.contains("__kaonaOutputInfo") { return }
                    let s = script.replacingOccurrences(of: "window.__kaonaAudio && window.__kaonaAudio", with: "page")
                        .replacingOccurrences(of: "window.__kaonaStretch && window.__kaonaStretch", with: "page, stretch")
                        .replacingOccurrences(of: first, with: "<1>").replacingOccurrences(of: second, with: "<2>")
                    write("    → " + String(s.prefix(240)))
                }
                KaonaStretch.silentEngine(true)
                setFx(100)
                self.command(["cmd": "load", "src": first, "meta": ["title": "essai 1", "duration": 3.0]])
                self.command(["cmd": "queue", "items": [["src": second, "title": "essai 2", "trackId": "essai-2"]]])
                self.command(["cmd": "play"])
            }),
            (2.5, { say("1 lecture ×100"); self.command(["cmd": "pause"]) }),
            (0.8, { say("2 pause"); self.command(["cmd": "seek", "t": 1.5]) }),
            (0.8, { say("3 déplacé à 1,5 s, en pause"); self.command(["cmd": "play"]) }),
            (1.5, { say("4 reprise"); setFx(150) }),
            (1.5, { say("5 réglé ×150"); self.command(["cmd": "pause"]); setFx(16) }),
            (1.0, { say("6 ×16, en pause : rendu au lecteur de la file"); setFx(100) }),
            (1.5, { say("7 ×100 de nouveau, en pause"); self.command(["cmd": "volume", "v": 0.5]); self.command(["cmd": "seek", "t": 2.9]); self.command(["cmd": "play"]) }),
            (4.0, { say("8 fin du premier titre : le moteur est passé au suivant"); self.command(["cmd": "seek", "t": 2.9]) }),
            (4.0, { say("9 fin du dernier titre : à la page de décider"); self.command(["cmd": "stop"]) }),
            // A server's song (KAONA_STRETCH_ROUTE_HTTP: the same silence over http): loaded paused,
            // nothing is downloaded; play brings it to the phone.
            (0.8, {
                say("10 arrêt")
                guard let http = ProcessInfo.processInfo.environment["KAONA_STRETCH_ROUTE_HTTP"] else { return }
                self.command(["cmd": "pause"])
                self.command(["cmd": "load", "src": http, "meta": ["title": "essai http", "duration": 3.0]])
            }),
            (2.0, { say("11 titre de serveur chargé en pause : pas encore demandé"); self.command(["cmd": "play"]) }),
            (2.5, { say("12 titre de serveur en lecture"); self.command(["cmd": "pause"]); self.command(["cmd": "stop"]) }),
            // A seek before KaonaStretch's first sound goes to it alone: the queue's player gets the
            // place with the song (the stretch left, then a song refused), and the other way round a
            // seek of the queue's player not landed yet is where KaonaStretch starts. Always paused.
            (0.8, {
                say("13 arrêt")
                guard let http = served else { return }
                self.command(["cmd": "load", "src": http + "?essai=2", "meta": ["title": "essai http 2", "duration": 3.0]])
            }),
            (2.0, { say("14 titre de serveur chargé en pause"); if served != nil { self.command(["cmd": "seek", "t": 1.5]) } }),
            (0.5, { say("15 déplacé à 1,5 s avant tout téléchargement"); if served != nil { setFx(16) } }),
            (1.0, {
                say("16 ×16 : le lecteur de la file l'a, à 1,5 s")
                guard served != nil else { return }
                self.command(["cmd": "seek", "t": 2.0])
                setFx(100)
            }),
            (1.0, {
                say("17 déplacé à 2 s et ×100 aussitôt : KaonaStretch part de 2 s")
                guard let http = served else { return }
                self.command(["cmd": "stop"])
                // « m3u8 » in the address: KaonaStretch takes it for an HLS stream and refuses it.
                self.command(["cmd": "load", "src": http + "?essai=m3u8", "meta": ["title": "essai refusé", "duration": 3.0]])
            }),
            (2.0, {
                say("18 titre que KaonaStretch refusera, chargé en pause")
                guard served != nil else { return }
                self.command(["cmd": "seek", "t": 1.5])
                // Play asks KaonaStretch for it; paused at once, the queue's player never starts.
                self.command(["cmd": "play"])
                self.command(["cmd": "pause"])
            }),
            (1.5, { say("19 refusé avant le premier son : le lecteur de la file l'a, à 1,5 s, en pause"); self.command(["cmd": "stop"]) }),
            (0.8, {
                say("20 arrêt")
                KaonaStretch.silentEngine(false)
                self.pageSpy = nil
                write("fini")
            }),
        ]
        func go(_ i: Int) {
            guard i < steps.count else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + steps[i].0) { steps[i].1(); go(i + 1) }
        }
        go(0)
    }
}
#endif

// ----- downloads, Kaona closed ------------------------------------------------------------
// What the ⤓ lists still miss when Kaona leaves the screen (offline-keep.js):
// handed to iOS, whose background session downloads it even with the app
// closed or the phone locked (Wi-Fi only unless the page says otherwise).
// The files go where the app puts its own (offline.rs: <app data>/offline/
// <name>.<ext>, the page gives the folder); the next start collects them
// (`downloads-collect`, window.__kaonaDownloaded), records them, then
// acknowledges (`downloads-ack`), as Android's KaonaDownloads.kt.

final class KaonaDownloads: NSObject, URLSessionDownloadDelegate {
    static let shared = KaonaDownloads()
    private let lock = NSLock()
    private let doneKey = "kaona.downloads.done"
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.background(withIdentifier: "fr.lucasmoreau.kaona.player.downloads")
        c.sessionSendsLaunchEvents = true
        c.isDiscretionary = false
        c.httpMaximumConnectionsPerHost = 2
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()
    private var started = false

    /// Once per launch: what iOS finished meanwhile comes in.
    func start() {
        guard !started else { return }
        started = true
        _ = session
    }

    // Letters, digits, dash and underscore only, as offline.rs: a name, never a path.
    private static func safe(_ s: String, _ max: Int) -> String {
        String(s.filter { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }.prefix(max))
    }

    private func doneList() -> [[String: Any]] {
        guard let data = UserDefaults.standard.data(forKey: doneKey),
              let list = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return [] }
        return list
    }
    private func saveDone(_ list: [[String: Any]]) {
        if let data = try? JSONSerialization.data(withJSONObject: list) { UserDefaults.standard.set(data, forKey: doneKey) }
    }

    func schedule(_ items: [[String: Any]], dir: String, wifiOnly: Bool) {
        start()
        guard !dir.isEmpty else { return }
        session.getAllTasks { tasks in
            let running = Set(tasks.compactMap { Self.job($0)?["trackId"] as? String })
            self.lock.lock()
            let done = Set(self.doneList().compactMap { $0["trackId"] as? String })
            self.lock.unlock()
            var n = 0
            var covers = Set(tasks.compactMap { Self.job($0)?["coverName"] as? String })
            for it in items {
                guard let tid = it["trackId"] as? String, !running.contains(tid), !done.contains(tid),
                      let s = it["url"] as? String, s.hasPrefix("http"), let url = URL(string: s) else { continue }
                var job = it
                job["dir"] = dir
                job["kind"] = "track"
                self.resume(url: url, job: job, wifiOnly: wifiOnly)
                n += 1
                // Its album's cover, once.
                if let c = it["cover"] as? String, c.hasPrefix("http"), let cu = URL(string: c),
                   let cn = it["coverName"] as? String, !cn.isEmpty, !covers.contains(cn),
                   !FileManager.default.fileExists(atPath: "\(dir)/\(Self.safe(cn, 64)).jpg") {
                    covers.insert(cn)
                    self.resume(url: cu, job: ["kind": "cover", "dir": dir, "name": cn, "ext": "jpg", "coverName": cn], wifiOnly: wifiOnly)
                }
            }
            if n > 0 { kaonaLog("hors ligne : \(n) titre(s) confié(s) à iOS (\(wifiOnly ? "Wi-Fi" : "tout réseau")), \(running.count) déjà en cours") }
        }
    }

    /// Another account on this device: nothing more is fetched for the last one, and the files made for it go.
    func clear() {
        start()
        dropDone()
        // Once more after the cancelling: one may have finished meanwhile.
        session.getAllTasks { tasks in
            tasks.forEach { $0.cancel() }
            self.dropDone()
        }
    }
    private func dropDone() {
        lock.lock()
        let list = doneList()
        saveDone([])
        lock.unlock()
        for row in list { if let path = row["path"] as? String { try? FileManager.default.removeItem(atPath: path) } }
    }

    private func resume(url: URL, job: [String: Any], wifiOnly: Bool) {
        var req = URLRequest(url: url)
        req.allowsCellularAccess = !wifiOnly
        let task = session.downloadTask(with: req)
        if let data = try? JSONSerialization.data(withJSONObject: job) { task.taskDescription = String(data: data, encoding: .utf8) }
        task.resume()
    }

    private static func job(_ task: URLSessionTask) -> [String: Any]? {
        guard let s = task.taskDescription, let data = s.data(using: .utf8) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    // The file, moved at once (iOS deletes it after this call).
    func urlSession(_ s: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        guard let job = Self.job(downloadTask), let dir = job["dir"] as? String else { return }
        let status = (downloadTask.response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            kaonaLog("hors ligne : le serveur répond \(status) (\(job["kind"] as? String ?? ""))")
            return
        }
        let name = Self.safe(job["kind"] as? String == "cover" ? job["coverName"] as? String ?? "" : job["name"] as? String ?? "", 64)
        let ext = Self.safe(job["ext"] as? String ?? "", 5).isEmpty ? "bin" : Self.safe(job["ext"] as? String ?? "", 5)
        guard !name.isEmpty else { return }
        let fm = FileManager.default
        let target = URL(fileURLWithPath: dir).appendingPathComponent("\(name).\(ext)")
        do {
            try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            if fm.fileExists(atPath: target.path) { try fm.removeItem(at: target) }
            try fm.moveItem(at: location, to: target)
        } catch {
            kaonaLog("hors ligne : \(name).\(ext) non enregistré (\(error.localizedDescription))")
            return
        }
        guard job["kind"] as? String == "track", let tid = job["trackId"] as? String else { return }
        let size = ((try? fm.attributesOfItem(atPath: target.path))?[.size] as? NSNumber)?.int64Value ?? 0
        var row: [String: Any] = ["trackId": tid, "path": target.path, "size": size, "snapshot": job["snapshot"] ?? NSNull()]
        if let cn = job["coverName"] as? String, !cn.isEmpty { row["coverName"] = Self.safe(cn, 64); row["dir"] = dir }
        lock.lock()
        var list = doneList()
        list.removeAll { ($0["trackId"] as? String) == tid }
        list.append(row)
        saveDone(list)
        lock.unlock()
    }

    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let error = error, let job = Self.job(task), job["kind"] as? String == "track" else { return }
        kaonaLog("hors ligne : un titre n'a pas pu venir (\(error.localizedDescription))")
    }

    /// The files made, to the page (its cover too, once it is there).
    func collect() {
        start()
        lock.lock()
        let list = doneList()
        lock.unlock()
        let fm = FileManager.default
        let out: [[String: Any]] = list.map { row in
            var r = row
            if let cn = row["coverName"] as? String, let dir = row["dir"] as? String {
                let p = "\(dir)/\(cn).jpg"
                if fm.fileExists(atPath: p) { r["coverPath"] = p }
            }
            r["coverName"] = nil
            r["dir"] = nil
            return r
        }
        guard let data = try? JSONSerialization.data(withJSONObject: out), let json = String(data: data, encoding: .utf8) else { return }
        KaonaAudio.shared.page("window.__kaonaDownloaded && window.__kaonaDownloaded(\(json))")
    }

    /// Recorded by the page: off the list.
    func ack(_ ids: [String]) {
        let gone = Set(ids)
        lock.lock()
        saveDone(doneList().filter { !gone.contains($0["trackId"] as? String ?? "") })
        lock.unlock()
    }
}

// ----- the equalizer --------------------------------------------------------------------
// The ten bands of audio-output.js (low shelf, peaks, high shelf, like the
// desktop's Web Audio filters), with the preamp that keeps a boost from
// clipping. An audio processing tap on each song's item runs them (Accelerate's
// biquads, one chain per channel). AVFoundation gives no tap on an HLS stream
// (SoundCloud): those play as they are.

final class KaonaEq {
    static let shared = KaonaEq()

    private let lock = NSLock()
    private var _on = false
    private var bands: [Double] = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
    private var gains: [Double] = Array(repeating: 0, count: 10)
    private var preampDb: Double = 0
    private var version = 1

    var on: Bool { lock.lock(); defer { lock.unlock() }; return _on }

    func set(on: Bool, bands: [Double], gains: [Double], preampDb: Double) {
        lock.lock()
        _on = on
        if !bands.isEmpty { self.bands = bands }
        if gains.count == self.bands.count { self.gains = gains.map { max(-12, min(12, $0)) } }
        self.preampDb = max(-24, min(0, preampDb))
        version += 1
        lock.unlock()
    }

    func settings() -> (on: Bool, bands: [Double], gains: [Double], preampDb: Double, version: Int) {
        lock.lock(); defer { lock.unlock() }
        return (_on, bands, gains, preampDb, version)
    }

    /// The filters on this song (once): its audio track gets the tap.
    func attach(to item: AVPlayerItem) {
        guard item.audioMix == nil else { return }
        Task {
            guard let track = try? await item.asset.loadTracks(withMediaType: .audio).first else { return }
            await MainActor.run {
                guard item.audioMix == nil, let tap = EqTap.make(boost: item.kaonaBoost) else { return }
                let params = AVMutableAudioMixInputParameters(track: track)
                params.audioTapProcessor = tap
                let mix = AVMutableAudioMix()
                mix.inputParameters = [params]
                item.audioMix = mix
            }
        }
    }

    /// One biquad as Accelerate wants it: b0, b1, b2, a1, a2 (a0 = 1).
    /// kind 0: low shelf, 1: peak (Q 1, as Web Audio's), 2: high shelf.
    static func biquad(freq: Double, gainDb: Double, kind: Int, rate: Double) -> [Double] {
        let f = min(freq, rate * 0.45)
        let a = pow(10, gainDb / 40)
        let w = 2 * Double.pi * f / rate
        let cw = cos(w), sw = sin(w)
        var b0, b1, b2, a0, a1, a2: Double
        switch kind {
        case 0, 2:
            let alpha = sw / 2 * sqrt(2.0)
            let s = 2 * sqrt(a) * alpha
            if kind == 0 {
                b0 = a * ((a + 1) - (a - 1) * cw + s); b1 = 2 * a * ((a - 1) - (a + 1) * cw); b2 = a * ((a + 1) - (a - 1) * cw - s)
                a0 = (a + 1) + (a - 1) * cw + s; a1 = -2 * ((a - 1) + (a + 1) * cw); a2 = (a + 1) + (a - 1) * cw - s
            } else {
                b0 = a * ((a + 1) + (a - 1) * cw + s); b1 = -2 * a * ((a - 1) + (a + 1) * cw); b2 = a * ((a + 1) + (a - 1) * cw - s)
                a0 = (a + 1) - (a - 1) * cw + s; a1 = 2 * ((a - 1) - (a + 1) * cw); a2 = (a + 1) - (a - 1) * cw - s
            }
        default:
            let alpha = sw / 2
            b0 = 1 + alpha * a; b1 = -2 * cw; b2 = 1 - alpha * a
            a0 = 1 + alpha / a; a1 = -2 * cw; a2 = 1 - alpha / a
        }
        return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
    }
}

/// One song's tap: its sample rate, its filters, their memory per channel.
/// KaonaStretch (KaonaFx.swift) runs the same chain on the sound it makes itself (`prepare`, `render`).
final class EqTap {
    var rate: Double = 44100
    var float = true
    var setup: vDSP_biquad_Setup?
    var sections = 0
    var delays: [[Float]] = []
    var applied = 0
    var preamp: Float = 1
    var scratch: [Float] = []
    var low: Float = 0      // the meter's low-pass (the bass), first channel
    let fx = KaonaFxTap()   // speed's companions: reverb, smear (KaonaFx.swift)
    var boost: Float = 1    // a quiet song raised (KaonaAudio.boost), the limiter after it
    var limit: Float = 1    // the limiter's gain now (1: nothing taken)

    deinit { if let s = setup { vDSP_biquad_DestroySetup(s) } }

    static func make(boost: Float = 1) -> MTAudioProcessingTap? {
        let me = EqTap()
        me.boost = max(1, boost)
        var callbacks = MTAudioProcessingTapCallbacks(
            version: kMTAudioProcessingTapCallbacksVersion_0,
            clientInfo: UnsafeMutableRawPointer(Unmanaged.passRetained(me).toOpaque()),
            init: { _, clientInfo, storageOut in storageOut.pointee = clientInfo },
            finalize: { tap in Unmanaged<EqTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).release() },
            prepare: { tap, _, format in
                let me = Unmanaged<EqTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                me.rate = format.pointee.mSampleRate > 0 ? format.pointee.mSampleRate : 44100
                me.float = format.pointee.mFormatFlags & kAudioFormatFlagIsFloat != 0 && format.pointee.mBitsPerChannel == 32
                me.applied = 0
                me.fx.reset(rate: me.rate)
            },
            unprepare: nil,
            process: { tap, frames, _, buffers, framesOut, flagsOut in
                guard MTAudioProcessingTapGetSourceAudio(tap, frames, buffers, flagsOut, nil, framesOut) == noErr else { return }
                let me = Unmanaged<EqTap>.fromOpaque(MTAudioProcessingTapGetStorage(tap)).takeUnretainedValue()
                let list = UnsafeMutableAudioBufferListPointer(buffers)
                me.process(list, frames: Int(framesOut.pointee))
                me.fx.process(list, frames: Int(framesOut.pointee), float: me.float)
                me.amplify(list, frames: Int(framesOut.pointee))
                if KaonaMeter.shared.on { me.measure(list, frames: Int(framesOut.pointee)) }
            })
        var tap: MTAudioProcessingTap?
        guard MTAudioProcessingTapCreate(kCFAllocatorDefault, &callbacks, kMTAudioProcessingTapCreationFlag_PostEffects, &tap) == noErr else { return nil }
        return tap
    }

    /// Away from a tap (KaonaStretch's own buffers, 32-bit floats): the format, as the tap's `prepare`.
    func prepare(rate r: Double) {
        rate = r > 0 ? r : 44100
        float = true
        applied = 0
        fx.reset(rate: rate)
    }

    /// The tap's chain on a buffer of KaonaStretch: the filters, the reverb (not the smear: that sound
    /// is stretched already), the visualizer's levels.
    func render(_ list: UnsafeMutableAudioBufferListPointer, frames: Int) {
        process(list, frames: frames)
        fx.process(list, frames: frames, float: float, smear: false)
        if KaonaMeter.shared.on { measure(list, frames: frames) }
    }

    private func refresh(_ s: (on: Bool, bands: [Double], gains: [Double], preampDb: Double, version: Int), channels: Int) {
        if let old = setup { vDSP_biquad_DestroySetup(old) }
        let n = s.bands.count
        var coefs: [Double] = []
        for (i, f) in s.bands.enumerated() {
            coefs += KaonaEq.biquad(freq: f, gainDb: s.gains[i], kind: i == 0 ? 0 : (i == n - 1 ? 2 : 1), rate: rate)
        }
        setup = vDSP_biquad_CreateSetup(coefs, vDSP_Length(n))
        sections = n
        delays = Array(repeating: Array(repeating: 0, count: 2 * n + 2), count: channels)
        preamp = Float(pow(10, s.preampDb / 20))
        applied = s.version
    }

    /// A quiet song raised by `boost`, then held under -1 dBFS: a peak limiter, its gain falling at once on
    /// a peak and rising back over about 150 ms (no clipping, the sound of the song kept everywhere else).
    /// One gain for all the channels of a frame, so the stereo image never moves.
    func amplify(_ list: UnsafeMutableAudioBufferListPointer, frames: Int) {
        guard boost > 1.001, float, frames > 0 else { return }
        let ceiling: Float = 0.891 // -1 dBFS
        let release = Float(1 - exp(-1 / (0.15 * rate)))
        var chans: [(UnsafeMutablePointer<Float>, Int)] = []
        for buffer in list {
            guard let data = buffer.mData?.assumingMemoryBound(to: Float.self) else { continue }
            let stride = max(1, Int(buffer.mNumberChannels))
            for c in 0..<stride { chans.append((data + c, stride)) }
        }
        guard !chans.isEmpty else { return }
        var g = limit
        var i = 0
        while i < frames {
            var peak: Float = 0
            for (p, stride) in chans { peak = max(peak, abs(p[i * stride])) }
            let want = peak * boost > ceiling ? ceiling / (peak * boost) : 1
            g = want < g ? want : g + (want - g) * release
            let k = boost * g
            for (p, stride) in chans { p[i * stride] *= k }
            i += 1
        }
        limit = g
    }

    /// The levels of this buffer, as heard (after the filters): the whole
    /// signal's and the bass's (a one-pole low-pass near 150 Hz).
    func measure(_ list: UnsafeMutableAudioBufferListPointer, frames: Int) {
        guard float, frames > 0, let buffer = list.first, let data = buffer.mData?.assumingMemoryBound(to: Float.self) else { return }
        let stride = max(1, Int(buffer.mNumberChannels))
        let k = Float(1 - exp(-2 * Double.pi * 150 / rate))
        var all: Float = 0, bass: Float = 0
        var i = 0
        while i < frames {
            let v = data[i * stride]
            low += k * (v - low)
            all += v * v
            bass += low * low
            i += 1
        }
        KaonaMeter.shared.feed(level: sqrt(all / Float(frames)), bass: sqrt(bass / Float(frames)))
    }

    func process(_ list: UnsafeMutableAudioBufferListPointer, frames: Int) {
        let s = KaonaEq.shared.settings()
        guard s.on, float, frames > 0 else { return }
        let channels = list.reduce(0) { $0 + Int($1.mNumberChannels) }
        if applied != s.version || setup == nil || delays.count != channels { refresh(s, channels: channels) }
        guard let setup = setup else { return }
        if scratch.count < frames { scratch = Array(repeating: 0, count: frames) }
        var ch = 0
        for buffer in list {
            guard let data = buffer.mData?.assumingMemoryBound(to: Float.self) else { ch += Int(buffer.mNumberChannels); continue }
            let stride = Int(buffer.mNumberChannels)
            for c in 0..<stride {
                let p = data + c
                // Gathered, filtered, put back (a channel of an interleaved buffer too).
                vDSP_vsmul(p, vDSP_Stride(stride), [preamp], &scratch, 1, vDSP_Length(frames))
                delays[ch].withUnsafeMutableBufferPointer { d in
                    scratch.withUnsafeMutableBufferPointer { b in
                        vDSP_biquad(setup, d.baseAddress!, b.baseAddress!, 1, b.baseAddress!, 1, vDSP_Length(frames))
                    }
                }
                scratch.withUnsafeBufferPointer { b in
                    var i = 0
                    while i < frames { p[i * stride] = b[i]; i += 1 }
                }
                ch += 1
            }
        }
    }
}

// ----- the visualizer's levels ----------------------------------------------------------
// While the now playing screen is open (the page's `meter` command), the songs'
// tap measures what is heard (EqTap.measure) and the page gets the bass and the
// whole level, 0 to 1, thirty times a second: window.__kaonaLevel(bass, level).
// No tap on an HLS stream (SoundCloud): the page then breathes on its own.

final class KaonaMeter {
    static let shared = KaonaMeter()

    private let lock = NSLock()
    private var _on = false
    private var level: Float = 0
    private var bass: Float = 0
    private var at: TimeInterval = 0
    private var timer: Timer?

    var on: Bool { lock.lock(); defer { lock.unlock() }; return _on }

    func set(on: Bool) {
        lock.lock(); _on = on; lock.unlock()
        DispatchQueue.main.async {
            self.timer?.invalidate()
            self.timer = nil
            guard on else { return }
            self.timer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30, repeats: true) { [weak self] _ in self?.tick() }
        }
    }

    /// From the audio thread: the last buffer's RMS, whole and bass.
    func feed(level: Float, bass: Float) {
        lock.lock()
        self.level = level
        self.bass = bass
        at = ProcessInfo.processInfo.systemUptime
        lock.unlock()
    }

    private func tick() {
        lock.lock()
        let fresh = ProcessInfo.processInfo.systemUptime - at < 0.3
        let l = level, b = bass
        lock.unlock()
        guard fresh else { return }
        // dB to 0...1: -60 dB is silence, -10 dB (bass) or -6 dB (all) is full.
        let norm = { (v: Float, top: Float) -> Float in
            let db = 20 * log10(max(v, 1e-6))
            return max(0, min(1, (db + 60) / (60 + top)))
        }
        let script = String(format: "window.__kaonaLevel&&window.__kaonaLevel(%.3f,%.3f)", norm(b, -10), norm(l, -6))
        KaonaAudio.shared.page(script)
    }
}

// ----- high resolution: the song's sample rate, and where the sound goes ---------------

extension KaonaAudio {
    private static var described: ObjectIdentifier?
    private static var format: (trackId: String, codec: String, bits: Int, rate: Double, kbps: Int)?

    /// Once per song: its codec, bit depth and sample rate, read from the file.
    fileprivate func describe(_ item: AVPlayerItem) {
        guard Self.described != ObjectIdentifier(item) else { return }
        Self.described = ObjectIdentifier(item)
        let trackId = songOf[ObjectIdentifier(item)]?.trackId ?? current?.trackId ?? ""
        Task { @MainActor in
            guard let track = try? await item.asset.loadTracks(withMediaType: .audio).first,
                  let desc = try? await track.load(.formatDescriptions).first,
                  let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(desc)?.pointee else { return }
            guard item === self.player.currentItem else { return }
            let codec: String
            switch asbd.mFormatID {
            case kAudioFormatFLAC: codec = "flac"
            case kAudioFormatAppleLossless: codec = "alac"
            case kAudioFormatMPEG4AAC, kAudioFormatMPEG4AAC_HE, kAudioFormatMPEG4AAC_HE_V2: codec = "aac"
            case kAudioFormatMPEGLayer3: codec = "mp3"
            case kAudioFormatLinearPCM: codec = "pcm"
            case kAudioFormatOpus: codec = "opus"
            default: codec = ""
            }
            // Lossless files say their source depth in the flags (1: 16, 2: 20, 3: 24, 4: 32 bits).
            var bits = Int(asbd.mBitsPerChannel)
            if codec == "flac" || codec == "alac" { bits = [1: 16, 2: 20, 3: 24, 4: 32][Int(asbd.mFormatFlags)] ?? 0 }
            let kbps = Int(((try? await track.load(.estimatedDataRate)) ?? 0) / 1000)
            Self.format = (trackId, codec, bits, asbd.mSampleRate, kbps)
            self.askRate()
        }
    }

    /// On a wire or a USB DAC, the song's own rate (a 96 kHz file at 96 kHz,
    /// not mixed down to 48). The speaker and Bluetooth keep theirs: a change
    /// there buys nothing and may click between songs.
    private func askRate() {
        let s = AVAudioSession.sharedInstance()
        let (route, _) = Self.route(s)
        if let f = Self.format, f.rate > 0, route == "usb" || route == "wired", abs(s.sampleRate - f.rate) > 1 {
            do { try s.setPreferredSampleRate(f.rate) } catch {
                kaonaLog("audio natif : fréquence \(Int(f.rate)) Hz refusée (\(error.localizedDescription))")
            }
        }
        // iOS takes a moment to switch the hardware: then what it gives.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.publishOutput(log: true) }
    }

    fileprivate func routeMoved() {
        askRate()
    }

    private static func route(_ s: AVAudioSession) -> (String, String) {
        guard let out = s.currentRoute.outputs.first else { return ("", "") }
        switch out.portType {
        case .usbAudio: return ("usb", out.portName)
        case .bluetoothA2DP, .bluetoothLE, .bluetoothHFP: return ("bluetooth", out.portName)
        case .airPlay: return ("airplay", out.portName)
        case .builtInSpeaker, .builtInReceiver: return ("speaker", out.portName)
        case .headphones, .lineOut: return ("wired", out.portName)
        case .carAudio: return ("carplay", out.portName)
        default: return ("", out.portName)
        }
    }

    private static var lastLogged = ""
    private func publishOutput(log: Bool) {
        let s = AVAudioSession.sharedInstance()
        let (route, name) = Self.route(s)
        // A wire or a USB DAC gets the samples as they are (no other app mixed at another rate): direct, like Windows' exclusive mode.
        var o: [String: Any] = ["route": route, "routeName": name, "outRate": s.sampleRate, "exclusive": route == "usb" || route == "wired"]
        if let f = Self.format {
            o["trackId"] = f.trackId; o["codec"] = f.codec; o["bits"] = f.bits; o["fileRate"] = f.rate; o["kbps"] = f.kbps
            o["sampleRate"] = f.rate; o["bitDepth"] = f.bits
        }
        guard let data = try? JSONSerialization.data(withJSONObject: o), let json = String(data: data, encoding: .utf8) else { return }
        page("window.__kaonaOutputInfo = \(json); window.__kaonaOutputChanged && window.__kaonaOutputChanged()")
        let line = "audio natif : lu \(Self.format.map { "\($0.codec) \($0.bits) bits \(Int($0.rate)) Hz \($0.kbps) kbit/s" } ?? "?"), sortie \(name.isEmpty ? route : name) \(Int(s.sampleRate)) Hz"
        if log && line != Self.lastLogged { Self.lastLogged = line; kaonaLog(line) }
    }
}

// ----- mobile data: metered or not, and the engine's bytes there ------------------------

/// NWPathMonitor says when the network costs (mobile data, a hotspot), as
/// iOS sees it through a VPN such as mesh VPN: window.__kaonaNet(metered).
/// The bytes AVPlayer brought in while metered are added up per day
/// (UserDefaults), so data-usage.js can ask for a month from any day.
final class KaonaNet {
    static let shared = KaonaNet()
    private let monitor = NWPathMonitor()
    private var watching = false
    private(set) var metered = false
    private var seen: [ObjectIdentifier: Int64] = [:]
    private var days: [String: Int64]
    // Every ten minutes of these two days: [Wi-Fi, mobile data] bytes, for
    // the flow under the quality sheet (mobile.js netBlock, Lucas, 3 Nov.).
    private var slots: [String: [Int64]]
    private var dirty = false
    private var savedAt = Date()
    private static let key = "kaona.cellular.days"
    private static let slotsKey = "kaona.net.slots"
    private static let slotSeconds = 600.0

    private init() {
        days = (UserDefaults.standard.dictionary(forKey: Self.key) as? [String: NSNumber])?.mapValues { $0.int64Value } ?? [:]
        slots = (UserDefaults.standard.dictionary(forKey: Self.slotsKey) as? [String: [NSNumber]])?.mapValues { $0.map { $0.int64Value } } ?? [:]
    }

    func watch() {
        if watching { tell(); return }
        watching = true
        monitor.pathUpdateHandler = { [weak self] path in
            let m = path.status == .satisfied && (path.isExpensive || path.usesInterfaceType(.cellular))
            DispatchQueue.main.async {
                guard let self = self else { return }
                if m != self.metered { kaonaLog("réseau : \(m ? "données mobiles" : "Wi-Fi ou câble")") }
                self.metered = m
                self.tell()
            }
        }
        monitor.start(queue: DispatchQueue(label: "kaona.net"))
    }

    private func tell() { KaonaAudio.shared.page("window.__kaonaNet && window.__kaonaNet(\(metered))") }

    private var ticks = 0
    /// Every five seconds while playing: the rate seen on the wire and the
    /// day's mobile data, for the now playing screen (window.__kaonaNetStats).
    private func stats(_ current: AVPlayerItem?) {
        let last = current?.accessLog()?.events.last
        var kbps = 0
        if let e = last, e.observedBitrate > 0 { kbps = Int(e.observedBitrate / 1000) }
        else if let e = last, e.indicatedBitrate > 0 { kbps = Int(e.indicatedBitrate / 1000) }
        let today = bytes(since: Calendar.current.startOfDay(for: Date()).timeIntervalSince1970)
        // The last 24 hours by ten minutes: [start (s), Wi-Fi, mobile data].
        let from = Int((Date().timeIntervalSince1970 - 86400) / Self.slotSeconds)
        let recent: [[Int64]] = slots.compactMap { (k, v) -> [Int64]? in
            guard let i = Int(k), i >= from, v.count == 2 else { return nil }
            return [Int64(Double(i) * Self.slotSeconds), v[0], v[1]]
        }.sorted { $0[0] < $1[0] }
        // How far ahead the song is loaded, and where it stands.
        var buffered = 0.0, position = 0.0, duration = 0.0
        if let item = current {
            position = max(0, item.currentTime().seconds)
            if item.duration.isNumeric { duration = item.duration.seconds }
            for r in item.loadedTimeRanges {
                let t = r.timeRangeValue
                let end = t.start.seconds + t.duration.seconds
                if end > position, t.start.seconds <= position + 1 { buffered = max(buffered, end - position) }
            }
        }
        let o: [String: Any] = ["kbps": kbps, "today": today, "metered": metered, "recent": recent, "buffered": buffered, "position": position, "duration": duration]
        guard let data = try? JSONSerialization.data(withJSONObject: o), let json = String(data: data, encoding: .utf8) else { return }
        KaonaAudio.shared.page("window.__kaonaNetStats && window.__kaonaNetStats(\(json))")
    }

    /// Twice a second while playing: what each song in the queue brought in
    /// since the last look, counted when the network is metered.
    func count(_ items: [AVPlayerItem], current: AVPlayerItem? = nil) {
        ticks += 1
        if ticks % 10 == 0 { stats(current) }
        var now: [ObjectIdentifier: Int64] = [:]
        var added: Int64 = 0
        for item in items {
            let id = ObjectIdentifier(item)
            let total = item.accessLog()?.events.reduce(Int64(0)) { $0 + max(0, $1.numberOfBytesTransferred) } ?? 0
            let before = seen[id] ?? 0
            if total > before { added += total - before }
            now[id] = max(total, before)
        }
        seen = now
        if added > 0 {
            let slot = String(Int(Date().timeIntervalSince1970 / Self.slotSeconds))
            var pair = slots[slot] ?? [0, 0]
            pair[metered ? 1 : 0] += added
            slots[slot] = pair
            dirty = true
            if Date().timeIntervalSince(savedAt) > 20 { save() }
        }
        guard metered, added > 0 else { return }
        let day = Self.dayKey(Date())
        days[day, default: 0] += added
        dirty = true
        if Date().timeIntervalSince(savedAt) > 20 { save() }
    }

    /// The bytes counted since a time (seconds since 1970), whole days.
    func bytes(since: Double) -> Int64 {
        save()
        let from = Self.dayKey(Date(timeIntervalSince1970: since))
        return days.filter { $0.key >= from }.values.reduce(0, +)
    }

    private func save() {
        savedAt = Date()
        guard dirty else { return }
        dirty = false
        // Ninety days are enough for any month.
        let old = Self.dayKey(Date().addingTimeInterval(-90 * 86400))
        days = days.filter { $0.key >= old }
        UserDefaults.standard.set(days.mapValues { NSNumber(value: $0) }, forKey: Self.key)
        let oldSlot = Int((Date().timeIntervalSince1970 - 48 * 3600) / Self.slotSeconds)
        slots = slots.filter { (Int($0.key) ?? 0) >= oldSlot }
        UserDefaults.standard.set(slots.mapValues { $0.map { NSNumber(value: $0) } }, forKey: Self.slotsKey)
    }

    private static func dayKey(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}

// ----- The output picker, the share sheet ---------------------------------------------

/// AVRoutePickerView draws the system's button; off screen, its tap is sent
/// by hand and the picker (AirPlay, Bluetooth, the speaker) comes up.
final class KaonaRoutePicker {
    static let shared = KaonaRoutePicker()
    private var picker: AVRoutePickerView?

    func show() {
        DispatchQueue.main.async {
            guard let web = KaonaAudio.findWeb(), let host = web.window ?? web.superview else { kaonaLog("sortie : pas de fenêtre pour le sélecteur"); return }
            let p = self.picker ?? AVRoutePickerView(frame: CGRect(x: -300, y: -300, width: 44, height: 44))
            if p.superview == nil { p.alpha = 0.01; host.addSubview(p) }
            self.picker = p
            guard let button = p.subviews.compactMap({ $0 as? UIButton }).first else { kaonaLog("sortie : bouton du sélecteur introuvable"); return }
            button.sendActions(for: .touchUpInside)
        }
    }
}

/// The system's share sheet, over the page (Messages, Mail, the clipboard).
enum KaonaShare {
    static func present(text: String, title: String) {
        guard !text.isEmpty else { return }
        present(items: [text])
    }

    /// A text file (a playlist's M3U or JSON) handed to the share sheet: Files, Mail, AirDrop…
    static func presentFile(name: String, text: String, title: String) {
        let safe = name.replacingOccurrences(of: "[\\/:*?\"<>|]", with: "_", options: .regularExpression)
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(safe.isEmpty ? "playlist.m3u8" : safe)
        do { try text.write(to: url, atomically: true, encoding: .utf8) } catch { kaonaLog("partage : fichier impossible (\(error.localizedDescription))"); return }
        present(items: [url])
    }

    private static func present(items: [Any]) {
        DispatchQueue.main.async {
            guard let web = KaonaAudio.findWeb(), let root = web.window?.rootViewController else { kaonaLog("partage : pas de fenêtre"); return }
            var top = root
            while let next = top.presentedViewController { top = next }
            let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = web
                pop.sourceRect = CGRect(x: web.bounds.midX, y: web.bounds.maxY - 80, width: 1, height: 1)
            }
            top.present(sheet, animated: true)
        }
    }
}

// ----- What reaches the app from outside -------------------------------------------
// A kaona:// link (a friend's « Écouter ensemble », together.js) and the
// icon's quick actions (a long press on it): Tauri's app delegate answers
// neither, so the two methods are added to its class once the app has
// launched (kaona_launch, KaonaTogether.swift); one that was there is kept
// and called too. The page may not be there yet (a cold start): the script
// waits for `window.kaona` (main.js).
private typealias KaonaOpenUrlFn = @convention(c) (AnyObject, Selector, UIApplication, URL, NSDictionary) -> Bool
private typealias KaonaShortcutFn = @convention(c) (AnyObject, Selector, UIApplication, UIApplicationShortcutItem, @escaping (Bool) -> Void) -> Void
private typealias KaonaSceneUrlsFn = @convention(c) (AnyObject, Selector, UIScene, NSSet) -> Void
private typealias KaonaSceneShortcutFn = @convention(c) (AnyObject, Selector, UIWindowScene, UIApplicationShortcutItem, @escaping (Bool) -> Void) -> Void
private typealias KaonaSceneConnectFn = @convention(c) (AnyObject, Selector, UIScene, UISceneSession, UIScene.ConnectionOptions) -> Void

final class KaonaEntry {
    static let shared = KaonaEntry()
    private static let prefix = "fr.lucasmoreau.kaona.player."
    /// Kaolu Player's URL schemes (project.yml, CFBundleURLSchemes): its own and the older ones.
    static let schemes: Set<String> = ["kaoluplayer", "kaoplayer", "kaonaplayer"]
    /// The shell of Kaolu Player shows its Music side; nothing in Kaona Music alone.
    static let showMusic = "if (window.kaonaPlayer && typeof window.kaonaPlayer.setMode === 'function' && window.kaonaPlayer.mode !== 'music') window.kaonaPlayer.setMode('music');"
    private var originalOpen: IMP?
    private var originalShortcut: IMP?
    private var waiting: [String] = []
    private var timer: Timer?
    private var tries = 0

    func install(launchOptions: [AnyHashable: Any]?) {
        guard let delegate = UIApplication.shared.delegate else { kaonaLog("entrée : pas de délégué"); return }
        let cls: AnyClass = type(of: delegate)
        let openSel = #selector(UIApplicationDelegate.application(_:open:options:))
        let openBlock: @convention(block) (AnyObject, UIApplication, URL, NSDictionary) -> Bool = { me, app, url, opts in
            let mine = KaonaEntry.shared.open(url)
            if let o = KaonaEntry.shared.originalOpen { return unsafeBitCast(o, to: KaonaOpenUrlFn.self)(me, openSel, app, url, opts) || mine }
            return mine
        }
        originalOpen = Self.put(cls, openSel, imp_implementationWithBlock(openBlock), types: "B@:@@@")
        let actSel = #selector(UIApplicationDelegate.application(_:performActionFor:completionHandler:))
        let actBlock: @convention(block) (AnyObject, UIApplication, UIApplicationShortcutItem, @escaping (Bool) -> Void) -> Void = { me, app, item, done in
            KaonaEntry.shared.perform(item.type)
            if let o = KaonaEntry.shared.originalShortcut { unsafeBitCast(o, to: KaonaShortcutFn.self)(me, actSel, app, item, done) } else { done(true) }
        }
        originalShortcut = Self.put(cls, actSel, imp_implementationWithBlock(actBlock), types: "v@:@@@?")
        kaonaLog("entrée : liens et actions rapides branchés sur \(NSStringFromClass(cls))")
        installScene()
        if let item = launchOptions?[UIApplication.LaunchOptionsKey.shortcutItem] as? UIApplicationShortcutItem { perform(item.type) }
        if let url = launchOptions?[UIApplication.LaunchOptionsKey.url] as? URL { _ = open(url) }
    }

    // iOS 27 runs an app built with its SDK on scenes, a scene manifest in the
    // Info.plist or not, and tao then gives the scene its own delegate
    // (TaoSceneDelegate, tao 0.37 ios/scene.rs). A link no longer reaches the app
    // delegate there: it comes to scene(_:openURLContexts:), and the one that
    // launched the app is in the options of scene(_:willConnectTo:options:),
    // which tao does not read. The icon's quick actions go the same two ways:
    // windowScene(_:performActionFor:completionHandler:), and the options of the
    // connection. All are taken on that class, tao's own called too.
    private var originalSceneUrls: IMP?
    private var originalSceneShortcut: IMP?
    private var originalSceneConnect: IMP?

    private func installScene() {
        guard let cls: AnyClass = NSClassFromString("TaoSceneDelegate") else { kaonaLog("entrée : pas de délégué de scène (liens par le délégué de l’app)"); return }
        let urlsSel = #selector(UISceneDelegate.scene(_:openURLContexts:))
        let urlsBlock: @convention(block) (AnyObject, UIScene, NSSet) -> Void = { me, scene, contexts in
            for case let c as UIOpenURLContext in contexts { _ = KaonaEntry.shared.open(c.url) }
            if let o = KaonaEntry.shared.originalSceneUrls { unsafeBitCast(o, to: KaonaSceneUrlsFn.self)(me, urlsSel, scene, contexts) }
        }
        originalSceneUrls = Self.put(cls, urlsSel, imp_implementationWithBlock(urlsBlock), types: "v@:@@")
        let actSel = #selector(UIWindowSceneDelegate.windowScene(_:performActionFor:completionHandler:))
        let actBlock: @convention(block) (AnyObject, UIWindowScene, UIApplicationShortcutItem, @escaping (Bool) -> Void) -> Void = { me, scene, item, done in
            KaonaEntry.shared.perform(item.type)
            if let o = KaonaEntry.shared.originalSceneShortcut { unsafeBitCast(o, to: KaonaSceneShortcutFn.self)(me, actSel, scene, item, done) } else { done(true) }
        }
        originalSceneShortcut = Self.put(cls, actSel, imp_implementationWithBlock(actBlock), types: "v@:@@@?")
        let connectSel = #selector(UISceneDelegate.scene(_:willConnectTo:options:))
        let connectBlock: @convention(block) (AnyObject, UIScene, UISceneSession, UIScene.ConnectionOptions) -> Void = { me, scene, session, options in
            if let o = KaonaEntry.shared.originalSceneConnect { unsafeBitCast(o, to: KaonaSceneConnectFn.self)(me, connectSel, scene, session, options) }
            for c in options.urlContexts { _ = KaonaEntry.shared.open(c.url) }
            if let item = options.shortcutItem { KaonaEntry.shared.perform(item.type) }
        }
        originalSceneConnect = Self.put(cls, connectSel, imp_implementationWithBlock(connectBlock), types: "v@:@@@")
        kaonaLog("entrée : liens et actions rapides branchés sur la scène, \(NSStringFromClass(cls))")
    }

    /// Adds the method to the class, or replaces it and gives back what was there.
    private static func put(_ cls: AnyClass, _ sel: Selector, _ imp: IMP, types: String) -> IMP? {
        if let m = class_getInstanceMethod(cls, sel) {
            let old = method_getImplementation(m)
            method_setImplementation(m, imp)
            return old
        }
        class_addMethod(cls, sel, imp, types)
        return nil
    }

    /// A link of ours: true when it was taken. kaoluplayer://, kaoplayer:// and kaonaplayer:// are
    /// Kaolu Player's (project.yml); kaona:// is Kaona Music's, which iOS hands to that app.
    func open(_ url: URL) -> Bool {
        // A file of the Files app (« Ouvrir avec Kaolu Player »): openFile, below.
        if url.isFileURL { return openFile(url) }
        let scheme = url.scheme?.lowercased() ?? ""
        guard scheme == "kaona" || Self.schemes.contains(scheme) else { return false }
        if url.host == "ensemble" {
            kaonaLog("entrée : lien d’écoute à deux (\(scheme)://)")
            run("if (!(window.kaona.joinTogether && window.kaona.joinTogether(\(Self.quote(url.absoluteString))))) return 'err:lien d’écoute non reconnu par la page';", music: true)
            return true
        }
        // A card shared from Kaona (kaonaplayer://k/<code>, the public page of kaona-api): its page, or the
        // inbox showing it (inbox.js openShared), in the Music mode.
        if url.host == "k", let code = url.pathComponents.dropFirst().first, code.range(of: "^[A-Za-z0-9]{10}$", options: .regularExpression) != nil {
            kaonaLog("entrée : carte partagée (\(scheme)://k/)")
            run("if (!(window.kaona.openShared && window.kaona.openShared(\(Self.quote(code))))) return 'err:carte partagée non reconnue par la page';", music: true)
            return true
        }
        // « Partager › Kaolu Player » (KaonaShare): what was shared waits in the
        // App Group, the link only brings the app to the front (ShareBridge.swift).
        if Self.schemes.contains(scheme), url.host == "share" {
            kaonaLog("entrée : partage")
            kaonaShareArrived()
            return true
        }
        // Back from the Spotify app after a wake (SpotifyBridge.swift): the app is
        // in front again, the page drives Spotify by the Web API.
        if Self.schemes.contains(scheme), url.host == "spotify-callback" {
            kaonaLog("entrée : retour de Spotify")
            return true
        }
        // « Musique | Vidéo » (docs/PONT-MUSIQUE-VIDEO.md §7): Kaona Video hands
        // over; the app comes to the front and stays on its screen.
        if url.host == "bascule" {
            kaonaLog("entrée : bascule depuis Kaona Video")
            return true
        }
        kaonaLog("entrée : lien \(scheme):// inconnu (\(url.host ?? ""))")
        return false
    }

    func perform(_ type: String) {
        let kind = type.hasPrefix(Self.prefix) ? String(type.dropFirst(Self.prefix.count)) : type
        kaonaLog("entrée : action rapide \(kind)")
        switch kind {
        case "mix.daily": run("window.kaona.playItem('mix', 'daily')", music: true)
        case "mix.discover": run("window.kaona.playItem('mix', 'discover')", music: true)
        case "liked": run("window.kaona.playItem('liked', '')", music: true)
        case "search": run("if (window.kaonaPlayer && window.kaonaPlayer.openIn) window.kaonaPlayer.openIn('music', '#/search'); else location.hash = '#/search';")
        default: return
        }
    }

    func setShortcuts(_ items: [[String: Any]]) {
        let icons: [String: UIApplicationShortcutIcon.IconType] = ["play": .play, "shuffle": .shuffle, "love": .love, "search": .search]
        let list = items.compactMap { it -> UIApplicationShortcutItem? in
            guard let type = it["type"] as? String, let title = it["title"] as? String, !title.isEmpty else { return nil }
            let icon = (it["icon"] as? String).flatMap { icons[$0] }.map { UIApplicationShortcutIcon(type: $0) }
            return UIApplicationShortcutItem(type: Self.prefix + type, localizedTitle: title, localizedSubtitle: it["subtitle"] as? String, icon: icon, userInfo: nil)
        }
        DispatchQueue.main.async { UIApplication.shared.shortcutItems = list }
    }

    // The page, once `window.kaona` is there; one script after the other.
    // `music`: a link for the Music side. In Kaolu Player the page is the shell
    // (player/shell.js) and `window.kaona` its Music frame's: Music is put on
    // screen first, whatever mode was shown (a cold start included: the shell is
    // there before its frame's `window.kaona`).
    private func run(_ script: String, music: Bool = false) {
        waiting.append(music ? Self.showMusic + " " + script : script)
        tries = 0
        pump()
    }

    private func pump() {
        timer?.invalidate()
        timer = nil
        guard !waiting.isEmpty else { return }
        guard let web = KaonaAudio.findWeb() else { later(); return }
        let script = waiting[0]
        let wrapped = "(function(){ if (!(window.kaona && typeof window.kaona.playItem === 'function')) return false; try { \(script) } catch (e) { return 'err:' + e; } return true; })()"
        web.evaluateJavaScript(wrapped) { [weak self] result, _ in
            guard let self = self else { return }
            if let ok = result as? Bool, ok { kaonaLog("entrée : remis à la page"); self.waiting.removeFirst(); self.tries = 0; self.pump(); return }
            if let s = result as? String, s.hasPrefix("err:") { kaonaLog("entrée : \(s)"); self.waiting.removeFirst(); self.pump(); return }
            self.later()
        }
    }

    private func later() {
        tries += 1
        if tries > 60 { kaonaLog("entrée : la page n’est pas venue"); waiting.removeAll(); return }
        timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: false) { [weak self] _ in self?.pump() }
    }

    private static func quote(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s]), let j = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(j.dropFirst().dropLast())
    }

    // ----- An audio file opened with the app (Files › Ouvrir avec, Partager) ----------
    // The file is copied into the app's temporary folder while iOS gives it (a file opened in
    // place is only readable between « start » and « stop »), then handed to the page with the
    // place it came from, on the Music side of Kaolu Player (src/app/opened-files.js).
    private static let openedDir = FileManager.default.temporaryDirectory.appendingPathComponent("opened", isDirectory: true)
    private static let audioExtensions: Set<String> = ["mp3", "flac", "wav", "m4a", "aac", "aiff", "aif", "ogg", "opus", "wma", "ape", "alac"]
    private var lastOpened: (path: String, at: Date)?

    /// At launch: what earlier sessions left there.
    static func clearOpened() { try? FileManager.default.removeItem(at: openedDir) }

    private func openFile(_ url: URL) -> Bool {
        guard Self.audioExtensions.contains(url.pathExtension.lowercased()) else {
            kaonaLog("entrée : fichier d’un autre type (.\(url.pathExtension))")
            return false
        }
        // A cold start gives the same file twice (the launch options, then the delegate).
        if let last = lastOpened, last.path == url.path, Date().timeIntervalSince(last.at) < 5 { return true }
        lastOpened = (url.path, Date())
        kaonaLog("entrée : fichier audio à ouvrir")
        DispatchQueue.global(qos: .userInitiated).async {
            let granted = url.startAccessingSecurityScopedResource()
            defer { if granted { url.stopAccessingSecurityScopedResource() } }
            let fm = FileManager.default
            try? fm.createDirectory(at: Self.openedDir, withIntermediateDirectories: true)
            let dest = Self.openedDir.appendingPathComponent(url.lastPathComponent)
            var failure: String?
            var coordError: NSError?
            NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &coordError) { readable in
                do {
                    try? fm.removeItem(at: dest)
                    try fm.copyItem(at: readable, to: dest)
                } catch { failure = error.localizedDescription }
            }
            if let e = coordError { failure = e.localizedDescription }
            DispatchQueue.main.async {
                if let f = failure { kaonaLog("entrée : fichier illisible (\(f))"); return }
                kaonaLog("entrée : fichier copié (\(granted ? "ouvert sur place" : "copie d’iOS")), donné à la page")
                self.run("if (window.kaonaPlayer && window.kaonaPlayer.setMode) window.kaonaPlayer.setMode('music'); if (window.kaona.openFiles) window.kaona.openFiles([\(Self.quote(dest.path))], \(Self.quote(url.path)))")
            }
        }
        return true
    }
}

// ----- Music folders chosen in Files -------------------------------------------------
// « + Dossier de musique » (host-tauri.js pickFolders): the system's folder picker, then a
// bookmark of the folder kept in the app's own preferences under a key that stays (the songs'
// ids hash that key, src/app/local-ids.js). At launch each bookmark is resolved and its access
// taken for the whole session (startAccessingSecurityScopedResource): the scan (scan.rs) and
// the player then read plain paths under it, the access being the process's, not the URL
// object's. The page asks where the folders are today (`folders`), picks one (`folders-pick`;
// with `key`, the folder picked takes the key of one that was lost) and gives one back
// (`folders-remove`). Answers go to window.__kaonaFolders({ id, … }).
// Kaona Video (Kaolu Player) keeps its own folders here too, with `kind: "video"` in each
// command: a list of its own, never given to the music, answered through
// window.__kaonaVideoFolders (player/shell-lib.js VIDEO_NAMES). A folder without kind is music's.

final class KaonaFolders: NSObject, UIDocumentPickerDelegate {
    static let shared = KaonaFolders()
    private static let storeKey = "kaona.folders"

    private struct Root {
        let key: String
        var name: String
        var path: String          // where it was found last
        var bookmark: Data
        var url: URL?             // its access held for the session; nil: not found
        var cloud = false
        var kind = "music"        // « video » : un dossier de Kaona Video
    }

    private var roots: [Root] = []
    private let ready = DispatchGroup()
    private var started = false
    private var asking: (id: String, key: String?, kind: String)?

    /// At launch (kaona_launch), off the main thread: a file provider may take its time, and
    /// the page's first question (`folders`) waits for the end.
    func start() {
        guard !started else { return }
        started = true
        ready.enter()
        DispatchQueue.global(qos: .userInitiated).async {
            let stored = (UserDefaults.standard.array(forKey: Self.storeKey) as? [[String: Any]]) ?? []
            var list: [Root] = []
            var changed = false
            for e in stored {
                guard let key = e["key"] as? String, let data = e["bookmark"] as? Data else { continue }
                var root = Root(key: key, name: e["name"] as? String ?? "", path: e["path"] as? String ?? "", bookmark: data, url: nil, kind: e["kind"] as? String ?? "music")
                if Self.resolve(&root) { changed = true }
                list.append(root)
            }
            DispatchQueue.main.async {
                self.roots = list
                if changed { self.save() }
                if !list.isEmpty { kaonaLog("dossiers : \(list.count) signet(s), \(list.filter { $0.url != nil }.count) retrouvé(s)") }
                self.ready.leave()
            }
        }
    }

    /// Resolves the bookmark and takes the folder's access. True when what is stored must be
    /// written again (a stale bookmark made anew, a folder found at another path).
    private static func resolve(_ root: inout Root) -> Bool {
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: root.bookmark, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else {
            kaonaLog("dossiers : « \(root.name) » introuvable (signet)")
            return false
        }
        let granted = url.startAccessingSecurityScopedResource()
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
            if granted { url.stopAccessingSecurityScopedResource() }
            kaonaLog("dossiers : « \(root.name) » introuvable (\(granted ? "dossier absent" : "accès refusé"))")
            return false
        }
        var changed = false
        if stale, let fresh = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) {
            root.bookmark = fresh
            changed = true
        }
        if root.path != url.path { root.path = url.path; changed = true }
        root.url = url
        root.cloud = isCloud(url)
        kaonaLog("dossiers : « \(root.name) » retrouvé\(stale ? ", signet refait" : "")\(granted ? "" : ", sans accès à prendre")\(root.cloud ? ", iCloud" : "")")
        return changed
    }

    private static func isCloud(_ url: URL) -> Bool {
        if (try? url.resourceValues(forKeys: [.isUbiquitousItemKey]))?.isUbiquitousItem == true { return true }
        return url.path.contains("/Mobile Documents/")
    }

    /// A key from the folder's path when it is first chosen (FNV-1a): the same folder removed
    /// and chosen again gets its key back, and its songs their ids.
    private static func key(for path: String) -> String {
        var h: UInt64 = 0xcbf29ce484222325
        for b in path.utf8 { h = (h ^ UInt64(b)) &* 0x100000001b3 }
        return "f" + String(h, radix: 36)
    }

    private static func plain(_ path: String) -> String { path.hasPrefix("/private/var/") ? String(path.dropFirst(8)) : path }
    private static func inside(_ path: String, _ folder: String) -> Bool {
        let p = plain(path), f = plain(folder)
        return !f.isEmpty && (p == f || p.hasPrefix(f + "/"))
    }

    func command(_ cmd: String, _ msg: [String: Any]) {
        let id = msg["id"] as? String ?? ""
        let kind = msg["kind"] as? String ?? "music"
        ready.notify(queue: .main) {
            switch cmd {
            case "folders":
                let mine = self.roots.filter { $0.kind == kind }
                kaonaLog("dossiers (\(kind)) : \(mine.count) donné(s) à la page, \(mine.filter { $0.url == nil }.count) introuvable(s) ; formats non lus ici : \(Self.unread.joined(separator: " "))")
                self.answer(id, ["folders": mine.map { Self.describe($0) }, "unread": Self.unread], kind)
            case "folders-pick":
                self.pick(id: id, key: msg["key"] as? String, kind: kind)
            case "folders-remove":
                if let key = msg["key"] as? String { self.remove(key, kind) }
                self.answer(id, ["ok": true], kind)
            default: break
            }
        }
    }

    /// Of what the scan lists (scan.rs AUDIO_EXT), the extensions AVFoundation does not read on
    /// this version of iOS (Ogg and Opus are read by recent ones): listed, never played (host-tauri.js).
    private static let unread: [String] = {
        let read = AVURLAsset.audiovisualTypes().compactMap { UTType($0.rawValue) }
        return ["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "aiff", "aif", "alac", "wma", "ape"].filter { ext in
            guard let type = UTType(filenameExtension: ext) else { return true }
            return !read.contains { type == $0 || type.conforms(to: $0) }
        }
    }()

    private static func describe(_ r: Root) -> [String: Any] {
        ["key": r.key, "name": r.name, "path": r.path, "missing": r.url == nil, "cloud": r.cloud]
    }

    private func pick(id: String, key: String?, kind: String) {
        guard asking == nil else { answer(id, ["picked": NSNull()], kind); return }
        guard let web = KaonaAudio.findWeb(), let root = web.window?.rootViewController else {
            kaonaLog("dossiers : pas de fenêtre pour le sélecteur")
            answer(id, ["error": "window"], kind)
            return
        }
        var top = root
        while let next = top.presentedViewController { top = next }
        asking = (id, key, kind)
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder])
        picker.delegate = self
        picker.allowsMultipleSelection = false
        top.present(picker, animated: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard let a = asking else { return }
        asking = nil
        answer(a.id, ["picked": NSNull()], a.kind)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let a = asking else { return }
        asking = nil
        guard let url = urls.first else { answer(a.id, ["picked": NSNull()], a.kind); return }
        let granted = url.startAccessingSecurityScopedResource()
        guard let data = try? url.bookmarkData(options: [], includingResourceValuesForKeys: nil, relativeTo: nil) else {
            if granted { url.stopAccessingSecurityScopedResource() }
            kaonaLog("dossiers : pas de signet pour le dossier choisi (accès \(granted ? "donné" : "refusé"))")
            answer(a.id, ["error": "bookmark"], a.kind)
            return
        }
        let key = a.key ?? Self.key(for: url.path)
        let root = Root(key: key, name: FileManager.default.displayName(atPath: url.path), path: url.path, bookmark: data, url: url, cloud: Self.isCloud(url), kind: a.kind)
        // Imbriqué : seulement dans la liste de la même appli (un dossier de films peut être dans celui de la musique).
        let nested = roots.contains { $0.kind == a.kind && $0.key != key && (Self.inside(url.path, $0.path) || Self.inside($0.path, url.path)) }
        let index = roots.firstIndex { $0.key == key && $0.kind == a.kind }
        if let i = index {
            roots[i].url?.stopAccessingSecurityScopedResource()
            roots[i] = root
        } else {
            roots.append(root)
        }
        save()
        kaonaLog("dossiers : « \(root.name) » choisi\(index != nil ? " (déjà connu)" : "")\(granted ? "" : ", sans accès à prendre")\(root.cloud ? ", iCloud" : "")")
        answer(a.id, ["picked": Self.describe(root), "existing": index != nil && a.key == nil, "nested": nested], a.kind)
    }

    private func remove(_ key: String, _ kind: String) {
        guard let i = roots.firstIndex(where: { $0.key == key && $0.kind == kind }) else { return }
        roots[i].url?.stopAccessingSecurityScopedResource()
        kaonaLog("dossiers : « \(roots[i].name) » retiré")
        roots.remove(at: i)
        save()
    }

    private func save() {
        UserDefaults.standard.set(roots.map { ["key": $0.key, "name": $0.name, "path": $0.path, "bookmark": $0.bookmark, "kind": $0.kind] as [String: Any] }, forKey: Self.storeKey)
    }

    private func answer(_ id: String, _ body: [String: Any], _ kind: String) {
        var m = body
        m["id"] = id
        guard let data = try? JSONSerialization.data(withJSONObject: m), let json = String(data: data, encoding: .utf8) else { return }
        let reply = kind == "video" ? "__kaonaVideoFolders" : "__kaonaFolders"
        KaonaAudio.shared.page("window.\(reply) && window.\(reply)(\(json))")
    }
}

/// The haptics of the page (mobile.js haptic): one generator per kind, kept
/// prepared, on the main thread as UIKit wants (Lucas, 7 nov.: « premium »).
enum KaonaHaptics {
    private static var selection: UISelectionFeedbackGenerator?
    private static var light: UIImpactFeedbackGenerator?
    private static var medium: UIImpactFeedbackGenerator?
    private static var notice: UINotificationFeedbackGenerator?

    static func play(_ kind: String) {
        DispatchQueue.main.async {
            switch kind {
            case "light":
                let g = light ?? UIImpactFeedbackGenerator(style: .light)
                light = g
                g.impactOccurred()
                g.prepare()
            case "medium":
                let g = medium ?? UIImpactFeedbackGenerator(style: .medium)
                medium = g
                g.impactOccurred()
                g.prepare()
            case "success":
                let g = notice ?? UINotificationFeedbackGenerator()
                notice = g
                g.notificationOccurred(.success)
                g.prepare()
            default:
                let g = selection ?? UISelectionFeedbackGenerator()
                selection = g
                g.selectionChanged()
                g.prepare()
            }
        }
    }
}

// The boost of a song's item (KaonaAudio.boost), kept on the item: a tap made later for it (the
// equalizer turned on, the meter, an effect) raises it too.
private var kaonaBoostKey: UInt8 = 0
extension AVPlayerItem {
    var kaonaBoost: Float {
        get { (objc_getAssociatedObject(self, &kaonaBoostKey) as? NSNumber)?.floatValue ?? 1 }
        set { objc_setAssociatedObject(self, &kaonaBoostKey, NSNumber(value: newValue), .OBJC_ASSOCIATION_RETAIN_NONATOMIC) }
    }
}

// ----- The lock screen's tall moving cover ----------------------------------------------------------------------------
//
// The cover over the whole lock screen, melting at its top and its bottom. Since iOS 26 an app gives it as a short local video that loops (MPNowPlayingInfoProperty3x4AnimatedArtwork, an
// MPMediaItemAnimatedArtwork; Apple's « Providing animated artwork for media items »). Kaona has covers only: the video
// is made here from the cover, 3:4, a slow zoom and a sideways drift that come back where they started (no jump at
// the loop), 12 s, once per cover, kept in Caches (KaonaLockFilm, below). The system shows the still preview when it does not animate
// (Reduce Motion, Low Power, heat).
@available(iOS 26.0, *)
final class KaonaLockArt {
    static let shared = KaonaLockArt()
    private let queue = DispatchQueue(label: "fr.lucasmoreau.kaona.lockart", qos: .utility)
    private let keep = 60
    private var told = false
    // The cover on the lock screen now: the film of another one stops there.
    private let lock = NSLock()
    private var wanted = ""
    private lazy var dir: URL = {
        let d = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("KaonaLockArt", isDirectory: true)
        try? FileManager.default.createDirectory(at: d, withIntermediateDirectories: true)
        // Films left unfinished when the app was closed.
        for f in (try? FileManager.default.contentsOfDirectory(at: d, includingPropertiesForKeys: nil)) ?? [] where !f.lastPathComponent.hasPrefix("v1-") {
            try? FileManager.default.removeItem(at: f)
        }
        return d
    }()

    private func isWanted(_ id: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return wanted == id
    }

    /// The key the lock screen takes, if this system takes one (supportedAnimatedArtworkKeys).
    private var key: String? {
        let keys = MPNowPlayingInfoCenter.supportedAnimatedArtworkKeys
        if !told {
            told = true
            kaonaLog("écran verrouillé : pochettes animées acceptées : \(keys.isEmpty ? "aucune" : keys.joined(separator: ", "))")
        }
        return keys.contains(MPNowPlayingInfoProperty3x4AnimatedArtwork) ? MPNowPlayingInfoProperty3x4AnimatedArtwork : nil
    }

    func put(_ art: Any, in info: inout [String: Any]) {
        guard let k = key, let a = art as? MPMediaItemAnimatedArtwork else { return }
        info[k] = a
    }

    private func hash(_ text: String) -> String {
        var h: UInt64 = 0xcbf29ce484222325
        for b in text.utf8 { h ^= UInt64(b); h = h &* 0x100000001b3 }
        return String(h, radix: 16)
    }

    /// The animated artwork of this cover, to `done` on the main queue: at once when made before, else once
    /// the film is made, unhurried. Never when another cover is asked for meanwhile.
    func prepare(_ cover: String, image: UIImage, done: @escaping (Any) -> Void) {
        guard key != nil else { return }
        let id = "v1-" + hash(cover)
        let url = dir.appendingPathComponent(id + ".mp4")
        lock.lock()
        wanted = id
        lock.unlock()
        queue.async {
            guard self.isWanted(id), let cg = image.cgImage else { return }
            guard let film = KaonaLockFilm(cg), let first = film.still() else { return }
            let preview = UIImage(cgImage: first)
            let fm = FileManager.default
            if fm.fileExists(atPath: url.path) {
                try? fm.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
            } else {
                let t0 = Date()
                guard film.write(to: url, while: { self.isWanted(id) }) else { return }
                kaonaLog("écran verrouillé : pochette animée faite en \(String(format: "%.1f", Date().timeIntervalSince(t0))) s")
                self.prune()
            }
            let art = MPMediaItemAnimatedArtwork(artworkID: id, previewImageRequestHandler: { _, give in give(preview) }, videoAssetFileURLRequestHandler: { _, give in give(url) })
            DispatchQueue.main.async { done(art) }
        }
    }

    // The 60 latest covers kept (about 2 MB each).
    private func prune() {
        let fm = FileManager.default
        guard let files = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let dated = files.filter { $0.pathExtension == "mp4" }.map { ($0, (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast) }
        guard dated.count > keep else { return }
        for (u, _) in dated.sorted(by: { $0.1 > $1.1 }).dropFirst(keep) { try? fm.removeItem(at: u) }
    }
}

// lockart:film:begin (compiled alone by scripts/check-lockart-swift.mjs)
/// The film of a cover. iOS closes an app that keeps the processor busy in the background (80 % over a minute), music
/// or not: the cover is brought to its size once, not at each frame, and a rest three times as long as the work follows
/// each frame, so the film takes a quarter of one core at most, whatever the phone's speed.
struct KaonaLockFilm {
    static let width = 750, height = 1000
    static let fps: Int32 = 30
    static let seconds = 12.0
    static let zoom = 0.07
    static let rest = 3.0
    private let cover: CGImage

    private static func canvas(_ w: Int, _ h: Int, data: UnsafeMutableRawPointer? = nil, bytesPerRow: Int = 0) -> CGContext? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        return CGContext(data: data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: bytesPerRow, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    }

    init?(_ cg: CGImage) {
        let iw = Double(cg.width), ih = Double(cg.height)
        guard iw > 0, ih > 0 else { return nil }
        // As large as the closest zoom shows it.
        let scale = max(Double(Self.width) / iw, Double(Self.height) / ih) * (1 + Self.zoom)
        let w = Int((iw * scale).rounded()), h = Int((ih * scale).rounded())
        guard let c = Self.canvas(w, h) else { return nil }
        c.setFillColor(gray: 0, alpha: 1)
        c.fill(CGRect(x: 0, y: 0, width: w, height: h))
        c.interpolationQuality = .high
        c.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let made = c.makeImage() else { return nil }
        cover = made
    }

    // Where the loop is at `t` (0 to 1): the zoom and the drift go and come back, so the last frame is the first.
    private func draw(at t: Double, into c: CGContext) {
        let w = Double(Self.width), h = Double(Self.height)
        let a = 2 * Double.pi * t
        let scale = (1 + Self.zoom * (1 - cos(a)) / 2) / (1 + Self.zoom)
        let dw = Double(cover.width) * scale, dh = Double(cover.height) * scale
        c.interpolationQuality = .low
        c.draw(cover, in: CGRect(x: -(dw - w) * (0.5 + 0.38 * sin(a)), y: -(dh - h) / 2, width: dw, height: dh))
    }

    /// The first frame, for when the lock screen does not animate.
    func still() -> CGImage? {
        guard let c = Self.canvas(Self.width, Self.height) else { return nil }
        draw(at: 0, into: c)
        return c.makeImage()
    }

    /// The film written to `url`; nothing there when it fails or when `wanted` says no on the way.
    func write(to url: URL, while wanted: () -> Bool) -> Bool {
        let tmp = url.deletingLastPathComponent().appendingPathComponent(UUID().uuidString + ".mp4")
        guard let writer = try? AVAssetWriter(outputURL: tmp, fileType: .mp4) else { return false }
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Self.width,
            AVVideoHeightKey: Self.height,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 3_000_000, AVVideoMaxKeyFrameIntervalKey: Int(Self.fps)],
        ])
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: Self.width,
            kCVPixelBufferHeightKey as String: Self.height,
        ])
        guard writer.canAdd(input) else { return false }
        writer.add(input)
        guard writer.startWriting() else { return false }
        writer.startSession(atSourceTime: .zero)
        let frames = Int(Self.seconds * Double(Self.fps))
        var ok = true, left = false
        for i in 0..<frames {
            // A writer the system interrupted is never ready again.
            while !input.isReadyForMoreMediaData, writer.status == .writing { Thread.sleep(forTimeInterval: 0.02) }
            guard wanted() else { left = true; break }
            let start = DispatchTime.now().uptimeNanoseconds
            guard writer.status == .writing, append(i, of: frames, to: adaptor) else { ok = false; break }
            Thread.sleep(forTimeInterval: Self.rest * Double(DispatchTime.now().uptimeNanoseconds - start) / 1e9)
        }
        if ok, !left {
            input.markAsFinished()
            let wait = DispatchSemaphore(value: 0)
            writer.finishWriting { wait.signal() }
            wait.wait()
        }
        let fm = FileManager.default
        guard ok, !left, writer.status == .completed else {
            if !left { kaonaLog("écran verrouillé : pochette animée ratée (\(writer.error?.localizedDescription ?? "?"))") }
            if writer.status == .writing { writer.cancelWriting() }
            try? fm.removeItem(at: tmp)
            return false
        }
        try? fm.removeItem(at: url)
        do { try fm.moveItem(at: tmp, to: url) } catch { try? fm.removeItem(at: tmp); return false }
        return true
    }

    private func append(_ i: Int, of frames: Int, to adaptor: AVAssetWriterInputPixelBufferAdaptor) -> Bool {
        autoreleasepool {
            guard let pool = adaptor.pixelBufferPool else { return false }
            var pb: CVPixelBuffer?
            CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
            guard let buf = pb else { return false }
            CVPixelBufferLockBaseAddress(buf, [])
            if let c = Self.canvas(Self.width, Self.height, data: CVPixelBufferGetBaseAddress(buf), bytesPerRow: CVPixelBufferGetBytesPerRow(buf)) {
                draw(at: Double(i) / Double(frames), into: c)
            }
            CVPixelBufferUnlockBaseAddress(buf, [])
            return adaptor.append(buf, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: Self.fps))
        }
    }
}
// lockart:film:end
