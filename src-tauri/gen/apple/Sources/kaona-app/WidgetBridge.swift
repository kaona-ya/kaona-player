// The app's side of the widgets, Siri and the Dynamic Island. The Rust
// command widget_update (src-tauri/src/widget.rs) calls this C function with
// one JSON message from the page:
//
//   { type: "now", title, artist, cover, playing }   what plays
//   { type: "recent", items: [{ kind, id, title, sub, cover }] }
//   { type: "catalog", suggested: [...], all: [...] } names Siri may hear
//   { type: "pinned", items: [...] }                 the « Épinglées » widget
//   { type: "spotify-wake", clientId, uri }          wakes the Spotify app (SpotifyBridge.swift)
//   { type: "spotify-remote", id, op, … }            the App Remote's link (SpotifyBridge.swift)
//
// Everything goes into the App Group (Library/Kaona, KaonaShared.swift).
// Covers are downloaded there, made small (a widget cannot load the network
// while it draws, and has little memory). Widgets reload once the messages
// settle (iOS merges reloads that come too close and could keep a stale one).
// "now" also drives the Live Activity: the Dynamic Island and lock screen.

import Foundation
import MediaPlayer
import UIKit
import WebKit
import WidgetKit
import AppIntents
#if canImport(ActivityKit)
import ActivityKit
#endif

private let queue = DispatchQueue(label: "fr.lucasmoreau.kaona.bridge")
private var reloadWork: DispatchWorkItem?

@_cdecl("kaona_widget_update")
public func kaonaWidgetUpdate(_ json: UnsafePointer<CChar>) {
    let data = Data(String(cString: json).utf8)
    queue.async { handle(data) }
}

/// Another account on this device, or none any more: the widgets and Siri forget the last one's titles and covers,
/// and with them go what was shared to Kaona, the live activities, the network's caches and the log.
func kaonaWidgetsClear() {
    queue.async {
        if let dir = kaonaDir() {
            for name in ["now-playing.json", "recent.json", "pinned.json", "catalog.json", "share.json", "covers"] {
                try? FileManager.default.removeItem(at: dir.appendingPathComponent(name))
            }
        }
        if #available(iOS 16.2, *) { KaonaActivities.endAll() }
        URLCache.shared.removeAllCachedResponses()
        // The page's caches only: its storage and its databases are the page's to clear (account-switch.js).
        DispatchQueue.main.async {
            WKWebsiteDataStore.default().removeData(ofTypes: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache], modifiedSince: .distantPast) {}
        }
        scheduleReload()
        kaonaForgetLog()
    }
}

/// The first of these languages the app has, English when it has none of them (as i18n.js does).
private func kaonaBestLanguage(_ wanted: [String]) -> String {
    for tag in wanted {
        let code = String(tag.prefix(while: { $0 != "-" && $0 != "_" }))
        if let found = Bundle.main.localizations.first(where: { $0 == code || $0.hasPrefix(code + "-") }) { return found }
    }
    return "en"
}

private func handle(_ data: Data) {
    // « Partager › Kaona »: what was shared, handed to the page (ShareBridge.swift).
    kaonaWatchShares()
    // A SharePlay session may come at any time (KaonaTogether.swift).
    DispatchQueue.main.async { KaonaTogether.shared.watch() }
    guard let dir = kaonaDir(),
          let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    switch msg["type"] as? String ?? "now" {
    case "log":
        kaonaLog("page: \(msg["text"] as? String ?? "")")
    case "icon":
        // Réglages › Icône (app-icon.js): an orb built into the app ("" : the pink one).
        // iOS says so with its own notice; refused in the background.
        let name = msg["name"] as? String ?? ""
        DispatchQueue.main.async {
            guard UIApplication.shared.supportsAlternateIcons else { return }
            let want: String? = name.isEmpty ? nil : name
            if UIApplication.shared.alternateIconName == want { return }
            UIApplication.shared.setAlternateIconName(want) { error in
                kaonaLog("icône : " + (error.map { "refusée (\($0.localizedDescription))" } ?? (want ?? "rose")))
            }
        }
    case "lang":
        // The language the app shows, for what the widgets draw and Siri's
        // answers (KaonaShared.swift, kaonaText).
        if let shown = msg["shown"] as? String, !shown.isEmpty,
           ((kaonaReadJSON("lang.json") as? [String: Any])?["lang"] as? String) != shown {
            write(["lang": shown], to: dir.appendingPathComponent("lang.json"))
            scheduleReload()
        }
        // Kaolu's language in Réglages › Kaolu Player › Langue (ios-lang.js):
        // written there, or the app's own told to the page.
        if let set = msg["set"] as? String, !set.isEmpty {
            // « Automatique »: nothing of its own, the iPhone's languages.
            if set == "auto" { UserDefaults.standard.removeObject(forKey: "AppleLanguages") }
            else { UserDefaults.standard.set([set], forKey: "AppleLanguages") }
            return
        }
        if msg["ask"] as? Bool == false { return }
        let phone = CFPreferencesCopyValue("AppleLanguages" as CFString, kCFPreferencesAnyApplication, kCFPreferencesCurrentUser, kCFPreferencesAnyHost) as? [String] ?? []
        if UserDefaults.standard.stringArray(forKey: "AppleLanguages") == ["auto"] { UserDefaults.standard.removeObject(forKey: "AppleLanguages") }
        let tag = kaonaBestLanguage(UserDefaults.standard.stringArray(forKey: "AppleLanguages") ?? phone)
        let system = phone.isEmpty ? "" : kaonaBestLanguage(phone)
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes {
                for window in (scene as? UIWindowScene)?.windows ?? [] {
                    if let web = kaonaFindWeb(window) {
                        web.evaluateJavaScript("window.__kaonaAppLang && window.__kaonaAppLang('\(tag)', '\(system)')", completionHandler: nil)
                        return
                    }
                }
            }
        }
    case "polish":
        // A native app's page never rubber-bands as a whole, only its lists do
        // (Lucas, 7 nov.: « premium »): the webview's own scroll view stays put;
        // the page's scrolling boxes keep their bounce.
        DispatchQueue.main.async {
            for scene in UIApplication.shared.connectedScenes {
                for window in (scene as? UIWindowScene)?.windows ?? [] {
                    if let web = kaonaFindWeb(window) {
                        web.scrollView.bounces = false
                        web.scrollView.alwaysBounceVertical = false
                        web.scrollView.alwaysBounceHorizontal = false
                        kaonaLog("finition : la page ne rebondit plus d'un bloc")
                        return
                    }
                }
            }
        }
    case "app-switch":
        // « Musique | Vidéo » (app-switch.js, docs/PONT-MUSIQUE-VIDEO.md §7):
        // whether Kaona Video is installed, or open it. Its answer goes back to
        // the page (window.__kaonaVideoThere).
        let go = msg["go"] as? Bool ?? false
        DispatchQueue.main.async {
            guard let url = URL(string: go ? "kaona-video://bascule" : "kaona-video://") else { return }
            let there = UIApplication.shared.canOpenURL(url)
            if go && there {
                UIApplication.shared.open(url) { ok in kaonaLog("bascule : Kaona Video " + (ok ? "ouverte" : "refusée")) }
            }
            for scene in UIApplication.shared.connectedScenes {
                for window in (scene as? UIWindowScene)?.windows ?? [] {
                    if let web = kaonaFindWeb(window) {
                        web.evaluateJavaScript("window.__kaonaVideoThere && window.__kaonaVideoThere(\(there))", completionHandler: nil)
                        return
                    }
                }
            }
        }
    case "spotify-wake":
        let clientId = msg["clientId"] as? String ?? ""
        let uri = msg["uri"] as? String ?? ""
        guard !clientId.isEmpty, uri.hasPrefix("spotify:") else { return }
        KaonaSpotify.shared.wake(clientId: clientId, uri: uri)
    case "spotify-remote":
        // The App Remote's link (SpotifyBridge.swift); the message carries a token: never logged.
        KaonaSpotify.shared.remoteMessage(msg)
    case "recent", "pinned":
        let kind = msg["type"] as? String ?? "recent"
        let items = (msg["items"] as? [[String: Any]]) ?? []
        var out: [[String: Any]] = []
        for var it in items.prefix(12) {
            it["coverKey"] = cacheCover(it["cover"] as? String ?? "", in: dir)
            it.removeValue(forKey: "cover")
            out.append(it)
        }
        write(["items": out], to: dir.appendingPathComponent("\(kind).json"))
        kaonaLog("app: \(out.count) \(kind == "pinned" ? "épinglées" : "récents") transmis")
        scheduleReload()
    case "catalog":
        var copy = msg
        copy.removeValue(forKey: "type")
        write(copy, to: dir.appendingPathComponent("catalog.json"))
        kaonaLog("app: catalogue Siri (\((msg["suggested"] as? [Any])?.count ?? 0) suggestions, \((msg["all"] as? [Any])?.count ?? 0) en tout)")
        if #available(iOS 17.0, *) { KaonaShortcuts.updateAppShortcutParameters() }
    default:
        let title = msg["title"] as? String ?? ""
        guard !title.isEmpty else { return } // nothing loaded yet: keep the last track
        var now = msg
        now["coverKey"] = cacheCover(msg["cover"] as? String ?? "", in: dir)
        // The App Group keeps the picture (covers/<key>.jpg), never its address: a Subsonic one carries the
        // user, the salted token and its salt, as for recent and pinned above.
        now.removeValue(forKey: "cover")
        write(now, to: dir.appendingPathComponent("now-playing.json"))
        kaonaLog("app: en cours « \(title) »")
        scheduleReload()
        updateActivity(now)
        currentCoverKey = now["coverKey"] as? String ?? ""
        DispatchQueue.main.async { lockScreen() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { lockScreen() }
    }
}

private func write(_ obj: Any, to url: URL) {
    if let data = try? JSONSerialization.data(withJSONObject: obj) { try? data.write(to: url, options: .atomic) }
}

private func scheduleReload() {
    reloadWork?.cancel()
    let work = DispatchWorkItem { WidgetCenter.shared.reloadAllTimelines() }
    reloadWork = work
    queue.asyncAfter(deadline: .now() + 0.8, execute: work)
}

/// covers/<key>.jpg, 240 px at most, downloaded once (synchronously: this runs
/// on the bridge's own queue). Returns the key, or "" without a cover.
private func cacheCover(_ url: String, in dir: URL) -> String {
    guard !url.isEmpty, let remote = URL(string: url) else { return "" }
    let key = stableHash(url)
    let folder = dir.appendingPathComponent("covers", isDirectory: true)
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let file = folder.appendingPathComponent("\(key).jpg")
    if FileManager.default.fileExists(atPath: file.path) { return key }
    let sem = DispatchSemaphore(value: 0)
    var body: Data?
    let task = URLSession.shared.dataTask(with: remote) { d, _, _ in body = d; sem.signal() }
    task.resume()
    _ = sem.wait(timeout: .now() + 12)
    guard let d = body, let image = UIImage(data: d) else { return "" }
    let side: CGFloat = 240
    let scale = min(1, side / max(image.size.width, image.size.height))
    let size = CGSize(width: max(1, image.size.width * scale), height: max(1, image.size.height * scale))
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let small = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
    guard let jpg = small.jpegData(compressionQuality: 0.82) else { return "" }
    try? jpg.write(to: file, options: .atomic)
    pruneCovers(folder)
    return key
}

/// A hash that stays the same from one launch to the next (Swift's does not).
private func stableHash(_ s: String) -> String {
    var h: UInt64 = 1469598103934665603
    for b in s.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
    return String(h, radix: 36)
}

/// Keep the last 80 covers.
private func pruneCovers(_ folder: URL) {
    guard let files = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]),
          files.count > 80 else { return }
    let date = { (u: URL) in (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
    for f in files.sorted(by: { date($0) > date($1) }).dropFirst(80) { try? FileManager.default.removeItem(at: f) }
}

// ----- The lock screen's player (the system's Now Playing) ------------------------------
// WebKit runs it from the page's Media Session, but leaves its default ±10 s
// buttons on (iOS then hides previous/next) and may fail to fetch the cover.
// After each change, and every few seconds while the app runs: skip buttons
// off, previous/next on (with our own targets when WebKit set none), and the
// cover the bridge downloaded.

private var currentCoverKey = ""
private var ownTargets = false
private var lockTimer: Timer?

@MainActor
private func lockScreen() {
    // The native engine (KaonaAudio.swift) shows the lock screen's player
    // and answers its buttons itself.
    if KaonaAudio.shared.active || KaonaAudio.shared.yielded { return }
    let cc = MPRemoteCommandCenter.shared()
    cc.skipForwardCommand.isEnabled = false
    cc.skipBackwardCommand.isEnabled = false
    if !ownTargets && !cc.nextTrackCommand.isEnabled {
        ownTargets = true
        cc.nextTrackCommand.addTarget { _ in
            if #available(iOS 17.0, *) { Task { @MainActor in kaonaRun(.next) } }
            return .success
        }
        cc.previousTrackCommand.addTarget { _ in
            if #available(iOS 17.0, *) { Task { @MainActor in kaonaRun(.prev) } }
            return .success
        }
        kaonaLog("app: précédent/suivant de l'écran verrouillé pris en charge par l'app")
    }
    cc.nextTrackCommand.isEnabled = true
    cc.previousTrackCommand.isEnabled = true

    let center = MPNowPlayingInfoCenter.default()
    if var info = center.nowPlayingInfo, info[MPMediaItemPropertyArtwork] == nil,
       let url = kaonaCoverURL(currentCoverKey), let image = UIImage(contentsOfFile: url.path) {
        info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: image.size) { _ in image }
        center.nowPlayingInfo = info
    }
    if lockTimer == nil {
        lockTimer = Timer.scheduledTimer(withTimeInterval: 4, repeats: true) { _ in
            Task { @MainActor in lockScreen() }
        }
    }
}

// ----- Live Activity (Dynamic Island, lock screen) -----------------------------------

// Off: the page's player already shows on the lock screen and in the Dynamic
// Island (the system's Now Playing, from WebKit); a Live Activity doubled it
// with buttons of its own. Any one left from before is ended.
private let liveActivityOn = false

private func updateActivity(_ now: [String: Any]) {
    #if canImport(ActivityKit)
    guard #available(iOS 16.2, *) else { return }
    if !liveActivityOn {
        Task { for a in Activity<KaonaNowPlayingAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) } }
        return
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { kaonaLog("app: Live Activities désactivées"); return }
    let state = KaonaNowPlayingAttributes.ContentState(
        title: now["title"] as? String ?? "",
        artist: now["artist"] as? String ?? "",
        playing: now["playing"] as? Bool ?? false,
        coverKey: now["coverKey"] as? String ?? "")
    let content = ActivityContent(state: state, staleDate: nil)
    Task {
        let running = Activity<KaonaNowPlayingAttributes>.activities
        if let current = running.first {
            await current.update(content)
            for extra in running.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
        } else if state.playing {
            do {
                _ = try Activity.request(attributes: KaonaNowPlayingAttributes(), content: content, pushType: nil)
                kaonaLog("app: Live Activity démarrée")
            } catch {
                kaonaLog("app: Live Activity refusée : \(error)")
            }
        }
    }
    #endif
}

/// The page's web view under `view`, if any.
func kaonaFindWeb(_ view: UIView) -> WKWebView? {
    if let web = view as? WKWebView { return web }
    for sub in view.subviews { if let web = kaonaFindWeb(sub) { return web } }
    return nil
}

// ----- « Suivre ma foulée » ---------------------------------------------------------------
// The music's speed follows the runner's cadence (Lucas, 13 Nov.; the page's
// side is src/app/stride.js, the rule src/app/stride-core.js). The `stride`
// command (KaonaAudio.command) brings the curve the page drew ([steps per
// minute, speed] points), the glide's numbers and the rest of the sound; here:
// - CMPedometer's live updates give the cadence (steps per second) and the
//   pace, « regularly » says Apple, in foreground or background execution: the
//   app runs screen locked while music plays (UIBackgroundModes audio), and the
//   page sleeps then, so the glide runs here and not in the page;
// - the speed goes through the engine's own `fx` (KaonaFx: the rate, the pitch
//   following it or kept), exactly as the page's manual control does;
// - the page is told what happens while the app is in front
//   (window.__kaonaStride), the journal every 15 s (« course : … »).
// The permission (Mouvements et forme) is asked by the first startUpdates, so
// only when the mode is turned on.

import CoreMotion

// stride:glide:begin — scripts/check-stride-swift.mjs compiles these lines alone on the Mac.
/// stride-core.js createGlide, line for line: a cadence far from the last one
/// must be said twice, the last one stands `hold` seconds, the speed goes to
/// the curve's little by little (`tau`). Times in seconds, cadences in steps
/// per minute.
struct KaonaStrideGlide {
    var points: [(Double, Double)] = []
    var tau = 4.0
    var hold = 8.0
    var jump = 25.0
    private(set) var speed = 1.0
    private(set) var target = 1.0
    private(set) var cadence: Double?
    private var pending: Double?
    private var heardAt: Double?
    private var steppedAt: Double?

    init(start: Double) { speed = start }

    static func speedAt(_ points: [(Double, Double)], _ c: Double) -> Double {
        guard let first = points.first, let last = points.last else { return 1 }
        if c <= first.0 { return first.1 }
        for i in 1..<points.count where c <= points[i].0 {
            let a = points[i - 1], b = points[i]
            return a.1 + (b.1 - a.1) * (c - a.0) / (b.0 - a.0)
        }
        return last.1
    }

    mutating func sample(_ t: Double, _ c: Double) {
        guard c.isFinite, c >= 0 else { return }
        heardAt = t
        let again = pending.map { abs(c - $0) <= jump } ?? false
        if abs(c - (cadence ?? 0)) <= jump || again {
            cadence = c
            pending = nil
        } else {
            pending = c
        }
    }

    mutating func stopped(_ t: Double) {
        heardAt = t
        cadence = 0
        pending = nil
    }

    mutating func step(_ t: Double) {
        if let h = heardAt, t - h > hold { cadence = 0; pending = nil }
        target = cadence.map { Self.speedAt(points, $0) } ?? 1
        let dt = steppedAt.map { max(0, t - $0) } ?? 0
        steppedAt = t
        speed += (target - speed) * (1 - exp(-dt / tau))
        if abs(target - speed) < 0.002 { speed = target }
    }
}
// stride:glide:end

final class KaonaStride {
    static let shared = KaonaStride()

    /// This long without a running cadence, the mode stops by itself.
    private let idleLimit = 20.0 * 60
    private let pedometer = CMPedometer()
    private var glide = KaonaStrideGlide(start: 1)
    private var running = false
    private var timer: Timer?
    // The rest of the sound while the mode is on, and the user's own settings
    // for when it stops (native-fx.js nativeFxArgs, both).
    private var fx: [String: Any] = [:]
    private var own: [String: Any]?
    private var keepPitch = false
    private var applied = 0.0
    private var pace: Double?                 // seconds per kilometre
    private var steps: (t: Double, n: Int)?   // for a cadence the pedometer does not give
    private var heardOnce = false
    private var ranAt = 0.0
    private var loggedAt = 0.0
    private var toldAt = 0.0
    private weak var web: WKWebView?
    #if targetEnvironment(simulator)
    private var fake: (from: Double, last: Double, steps: [(Double, Double)])?
    #endif

    private init() {
        // The page woke up: it shows where things are now.
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            if self?.running == true { self?.report() }
        }
    }

    private var now: Double { ProcessInfo.processInfo.systemUptime }

    private var available: Bool {
        #if targetEnvironment(simulator)
        return true // no pedometer there: the cadence is played (`fake`)
        #else
        return CMPedometer.isStepCountingAvailable()
        #endif
    }

    /// The page's word, on the main queue (KaonaAudio.command).
    func command(_ msg: [String: Any]) {
        if msg["ask"] as? Bool == true { tell(["there": available, "running": running]); return }
        #if targetEnvironment(simulator)
        if let seq = msg["fake"] as? [[Any]] { play(seq); return }
        #endif
        guard let on = msg["on"] as? Bool else { return }
        if let o = msg["own"] as? [String: Any] { own = o }
        if !on { stop("à la demande"); return }
        if let f = msg["fx"] as? [String: Any] { fx = f }
        if !running {
            let first = (fx["rate"] as? NSNumber)?.doubleValue ?? 1
            glide = KaonaStrideGlide(start: max(0.5, min(2, first)))
        }
        tune(msg)
        if running { apply(force: true) } else { start(msg) }
    }

    private func tune(_ msg: [String: Any]) {
        let num = { (v: Any?) -> Double? in (v as? NSNumber)?.doubleValue }
        var pts: [(Double, Double)] = []
        for p in (msg["points"] as? [[Any]]) ?? [] {
            if p.count == 2, let x = num(p[0]), let y = num(p[1]), x.isFinite, y.isFinite { pts.append((x, max(0.5, min(2, y)))) }
        }
        var rising = pts.count >= 2
        for i in 1..<max(1, pts.count) where pts[i].0 <= pts[i - 1].0 { rising = false }
        if rising { glide.points = pts }
        if let v = num(msg["tau"]), v > 0 { glide.tau = v }
        if let v = num(msg["hold"]), v > 0 { glide.hold = v }
        if let v = num(msg["jump"]), v > 0 { glide.jump = v }
        keepPitch = msg["keepPitch"] as? Bool ?? false
    }

    private func start(_ msg: [String: Any]) {
        guard available else {
            kaonaLog("course : pas de podomètre sur cet appareil")
            tell(["state": "unavailable"])
            return
        }
        #if !targetEnvironment(simulator)
        switch CMPedometer.authorizationStatus() {
        case .denied, .restricted:
            kaonaLog("course : autorisation refusée (Réglages › Kaolu Player › Mouvements et forme)")
            tell(["state": "denied"])
            return
        case .authorized: kaonaLog("course : autorisation déjà accordée")
        default: kaonaLog("course : autorisation demandée")
        }
        heardOnce = false
        steps = nil
        pedometer.startUpdates(from: Date()) { [weak self] data, error in
            DispatchQueue.main.async { self?.heard(data, error) }
        }
        if CMPedometer.isPedometerEventTrackingAvailable() {
            pedometer.startEventUpdates { [weak self] event, _ in
                guard let event = event, event.type == .pause else { return }
                DispatchQueue.main.async { if let s = self, s.running { s.glide.stopped(s.now) } }
            }
        }
        #else
        // A cadence given before the mode was on starts with it.
        fake?.from = now
        fake?.last = 0
        #endif
        running = true
        pace = nil
        applied = 0
        ranAt = now
        loggedAt = now
        toldAt = 0
        let t = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
        RunLoop.main.add(t, forMode: .common)
        timer = t
        let ref = (msg["ref"] as? NSNumber)?.intValue ?? 0
        let sprintAt = (msg["sprintAt"] as? NSNumber)?.intValue ?? 0
        let low = glide.points.map { $0.1 }.min() ?? 1
        let high = glide.points.map { $0.1 }.max() ?? 1
        kaonaLog("course : mode activé (allure normale \(ref) pas/min, sprint dès \(sprintAt), vitesse de ×\(String(format: "%.2f", low)) à ×\(String(format: "%.2f", high)), hauteur \(keepPitch ? "gardée" : "qui suit la vitesse"))")
        apply(force: true)
        report()
    }

    private func halt() {
        running = false
        timer?.invalidate()
        timer = nil
        #if targetEnvironment(simulator)
        fake = nil
        #else
        pedometer.stopUpdates()
        pedometer.stopEventUpdates()
        #endif
    }

    /// The mode off, the user's own speed back.
    private func stop(_ why: String) {
        let was = running
        halt()
        if var msg = own {
            msg["cmd"] = "fx"
            KaonaAudio.shared.command(msg)
        }
        if was { kaonaLog("course : mode arrêté (\(why))") }
    }

    private func refused() {
        kaonaLog("course : autorisation refusée (Réglages › Kaolu Player › Mouvements et forme)")
        stop("autorisation refusée")
        tell(["state": "denied"])
    }

    private func heard(_ data: CMPedometerData?, _ error: Error?) {
        guard running else { return }
        if let e = error as NSError? {
            let refused = e.domain == CMErrorDomain && [CMErrorMotionActivityNotAuthorized, CMErrorMotionActivityNotEntitled, CMErrorNotAuthorized].contains { Int($0.rawValue) == e.code }
            if refused { self.refused() } else { kaonaLog("course : erreur du podomètre (\(e.code))") }
            return
        }
        guard let d = data else { return }
        if !heardOnce {
            heardOnce = true
            kaonaLog("course : podomètre en route (autorisation accordée, cadence \(CMPedometer.isCadenceAvailable() ? "donnée par l'appareil" : "comptée d'après les pas"))")
        }
        let t = now
        let n = d.numberOfSteps.intValue
        var spm: Double?
        if let c = d.currentCadence?.doubleValue, c.isFinite, c >= 0 {
            spm = c * 60
            steps = (t, n)
        } else if let last = steps {
            // No cadence in this one: the steps since the last, over at least two seconds.
            if t - last.t >= 2 {
                spm = Double(max(0, n - last.n)) / (t - last.t) * 60
                steps = (t, n)
            }
        } else {
            steps = (t, n)
        }
        if let p = d.currentPace?.doubleValue, p.isFinite, p > 0 { pace = p * 1000 } else { pace = nil }
        if let s = spm { glide.sample(t, s) }
    }

    private func tick() {
        guard running else { return }
        let t = now
        #if targetEnvironment(simulator)
        if let f = fake {
            var at = f.from
            var said: Double?
            for s in f.steps {
                if t < at + s.0 { said = s.1; break }
                at += s.0
            }
            if said == nil, t >= at { fake = nil }
            else if let c = said, c >= 0, t - f.last >= 2.5 { glide.sample(t, c); fake?.last = t }
        }
        #else
        // « Ne pas autoriser » at the system's question: seen here too, should
        // the pedometer keep quiet about it.
        if !heardOnce, [.denied, .restricted].contains(CMPedometer.authorizationStatus()) { refused(); return }
        #endif
        glide.step(t)
        let walk = glide.points.first?.0 ?? 0
        if (glide.cadence ?? 0) >= walk { ranAt = t }
        if t - ranAt > idleLimit {
            stop("\(Int(idleLimit / 60)) min sans courir")
            tell(["state": "off"])
            return
        }
        apply(force: false)
        if t - loggedAt >= 15 {
            loggedAt = t
            let speeds = "vitesse ×\(String(format: "%.3f", applied)) (vers ×\(String(format: "%.2f", glide.target)))"
            if let c = glide.cadence {
                let km = pace.map { ", allure \(Int($0) / 60):\(String(format: "%02d", Int($0) % 60)) /km" } ?? ""
                kaonaLog("course : cadence \(Int(c.rounded())) pas/min\(km), \(speeds)")
            } else {
                kaonaLog("course : pas encore de cadence, \(speeds)")
            }
        }
        if t - toldAt >= 1 { report() }
    }

    /// The glide's speed to the engine, when it moved enough to be worth a word
    /// (or reached its target).
    private func apply(force: Bool) {
        var r = glide.speed
        // The pitch following, a song at exactly 1× is read by another
        // algorithm (KaonaFx.algorithm): a runner at the normal cadence goes
        // through 1× again and again, and the song would change hands each
        // time. A hair above (1.7 cents), it stays in the same ones.
        if !keepPitch, abs(r - 1) < 0.001 { r = 1.001 }
        let settled = glide.speed == glide.target
        guard force || abs(r - applied) >= 0.004 || (settled && r != applied) else { return }
        applied = r
        var msg = fx
        msg["cmd"] = "fx"
        msg["rate"] = r
        msg["keepPitch"] = keepPitch
        KaonaAudio.shared.command(msg)
    }

    /// What the page shows, while it is in front (asleep, it would only pile up).
    private func report() {
        guard UIApplication.shared.applicationState == .active else { return }
        toldAt = now
        var msg: [String: Any] = ["state": "on", "speed": applied]
        if let c = glide.cadence { msg["cadence"] = c }
        if let p = pace { msg["pace"] = p }
        tell(msg)
    }

    private func tell(_ msg: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: msg), let json = String(data: data, encoding: .utf8) else { return }
        if web == nil {
            for scene in UIApplication.shared.connectedScenes {
                for window in (scene as? UIWindowScene)?.windows ?? [] where web == nil { web = kaonaFindWeb(window) }
            }
        }
        web?.evaluateJavaScript("window.__kaonaStride && window.__kaonaStride(\(json))", completionHandler: nil)
    }

    #if targetEnvironment(simulator)
    /// A cadence played without moving: [[seconds, steps per minute], …], one
    /// after the other, said every 2.5 s like a pedometer; a negative cadence
    /// is its silence. The simulator only: a phone has its own steps.
    private func play(_ seq: [[Any]]) {
        var list: [(Double, Double)] = []
        for p in seq {
            if p.count == 2, let s = (p[0] as? NSNumber)?.doubleValue, let c = (p[1] as? NSNumber)?.doubleValue, s > 0 { list.append((s, c)) }
        }
        if list.isEmpty { fake = nil } else { fake = (from: now, last: 0, steps: list) }
        kaonaLog("course : essai, cadence jouée (\(list.count) paliers)")
    }
    #endif
}
