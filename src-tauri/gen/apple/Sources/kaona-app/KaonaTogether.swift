// Listening together during a FaceTime call (SharePlay): the host's phone
// says what plays and where; a friend's phone plays the same song, from
// kaona-api's listening room (kaona-api src/together.js), never with the
// host's Jellyfin key: the activity carries the room and its guest token,
// good for that session and its shared songs only.
//
// The page drives the host's side (src/app/together.js): `together-start`
// opens the activity, `together-state` sends the song and position at each
// change, `together-stop` ends it. A guest's phone plays in KaonaAudio's
// guest mode (the page's own player stays aside) and keeps in step: the
// position is the host's, plus the time since it was sent. A guest's play,
// pause or seek goes to the host, whose page applies it and tells everyone.
// The page hears window.kaona.together({ role, event, ... }).

import Foundation
import GroupActivities
import Combine
import UIKit

/// Called by main.mm before the app starts: SharePlay sessions are heard as
/// soon as it has launched. Before, only a song played or a widget update
/// started listening, so a friend's phone (no account, nothing played)
/// never joined the call's session.
@_cdecl("kaona_launch")
public func kaonaLaunch() {
    // The music folders chosen in Files: found again and their access taken before the page
    // asks for them (KaonaFolders, KaonaAudio.swift); the copies of files opened last time, gone.
    KaonaEntry.clearOpened()
    KaonaFolders.shared.start()
    // « Nouvel épisode », « ta demande est prête » : en place avant la fin du lancement (KaonaNotifications, plus bas).
    KaonaNotifications.shared.launch()
    NotificationCenter.default.addObserver(forName: UIApplication.didFinishLaunchingNotification, object: nil, queue: .main) { note in
        KaonaTogether.shared.watch()
        // kaona:// links and the icon's quick actions (KaonaEntry, KaonaAudio.swift).
        KaonaEntry.shared.install(launchOptions: note.userInfo)
    }
}

struct KaonaListenTogether: GroupActivity {
    static let activityIdentifier = "fr.lucasmoreau.kaonaplayer.listen-together"
    var roomId: String
    var guestToken: String
    var apiBase: String
    var title: String

    var metadata: GroupActivityMetadata {
        var m = GroupActivityMetadata()
        m.title = title.isEmpty ? "Écouter ensemble" : title
        m.subtitle = "Kaolu Player"
        m.type = .listenTogether
        return m
    }
}

/// What the host plays now. `itemId` nil: a song that cannot be shared (not
/// on the network drive's Jellyfin): the guests pause.
struct TogetherState: Codable {
    var itemId: String?
    var title: String
    var artist: String
    var album: String
    var durationMs: Double
    var positionMs: Double
    var playing: Bool
    var sentAt: Double       // the host's clock, ms
}

/// A guest's wish, for the host to apply.
struct TogetherControl: Codable {
    var cmd: String          // play, pause, seek
    var positionMs: Double?
}

final class KaonaTogether {
    static let shared = KaonaTogether()

    private var session: GroupSession<KaonaListenTogether>?
    private var messenger: GroupSessionMessenger?
    private var subs = Set<AnyCancellable>()
    private var tasks: [Task<Void, Never>] = []
    private var hosting = ""            // the room this phone opened
    private var watching = false
    private var lastState: TogetherState?
    // Made early: it learns about a FaceTime call over time (a fresh one says « no » at first).
    private let observer = GroupStateObserver()

    var isGuest: Bool { session != nil && session?.activity.roomId != hosting }

    /// At start: a call's activity reaches this phone whenever it comes.
    func watch() {
        guard !watching else { return }
        watching = true
        kaonaLog("ensemble : à l’écoute des sessions SharePlay")
        Task { @MainActor in
            for await s in KaonaListenTogether.sessions() {
                kaonaLog("ensemble : session reçue (\(s.activity.roomId == self.hosting ? "hôte" : "invité"))")
                self.configure(s)
            }
        }
    }

    // ----- the page's commands (host) ---------------------------------------------------

    func command(_ cmd: String, _ msg: [String: Any]) {
        watch()
        if cmd != "together-state" { kaonaLog("ensemble : commande \(cmd)") }
        switch cmd {
        case "together-start": start(msg)
        case "together-state": sendState(msg)
        case "together-stop": stop()
        case "together-leave": leave()
        default: break
        }
    }

    private func start(_ msg: [String: Any]) {
        guard let room = msg["roomId"] as? String, let token = msg["guestToken"] as? String, let api = msg["apiBase"] as? String else {
            kaonaLog("ensemble : démarrage impossible, salle incomplète (\(msg.keys.sorted().joined(separator: ",")))")
            return
        }
        hosting = room
        let activity = KaonaListenTogether(roomId: room, guestToken: token, apiBase: api, title: msg["title"] as? String ?? "")
        Task { @MainActor in
            // In a FaceTime call: started for everyone. Otherwise the system's
            // sheet invites someone (Messages, FaceTime).
            kaonaLog("ensemble : démarrage (appel FaceTime : \(self.observer.isEligibleForGroupSession ? "oui" : "non"))")
            guard self.observer.isEligibleForGroupSession else { self.invite(activity); return }
            let result = await activity.prepareForActivation()
            switch result {
            case .activationPreferred:
                do {
                    let ok = try await activity.activate()
                    kaonaLog("ensemble : activation \(ok ? "acceptée" : "refusée")")
                } catch {
                    kaonaLog("ensemble : activation impossible (\(error.localizedDescription))")
                    self.page(["role": "host", "event": "error", "message": error.localizedDescription])
                }
            case .activationDisabled:
                kaonaLog("ensemble : SharePlay désactivé")
                self.page(["role": "host", "event": "error", "message": "SharePlay est désactivé dans les réglages de FaceTime"])
            case .cancelled:
                kaonaLog("ensemble : annulé")
                self.page(["role": "host", "event": "cancelled"])
            @unknown default: break
            }
        }
    }

    @MainActor private func invite(_ activity: KaonaListenTogether) {
        guard #available(iOS 15.4, *) else {
            page(["role": "host", "event": "error", "message": "Lance d’abord un appel FaceTime, puis « Écouter ensemble »"])
            return
        }
        guard let root = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow?.rootViewController }).first else { return }
        do {
            let sheet = try GroupActivitySharingController(activity)
            kaonaLog("ensemble : feuille d’invitation affichée")
            var top = root
            while let p = top.presentedViewController { top = p }
            top.present(sheet, animated: true)
        } catch {
            kaonaLog("ensemble : invitation impossible (\(error.localizedDescription))")
            page(["role": "host", "event": "error", "message": "Lance d’abord un appel FaceTime, puis « Écouter ensemble »"])
        }
    }

    private func sendState(_ msg: [String: Any]) {
        guard let messenger = messenger, !isGuest else { return }
        let num = { (v: Any?) -> Double in (v as? Double) ?? Double(v as? Int ?? 0) }
        let state = TogetherState(
            itemId: msg["itemId"] as? String,
            title: msg["title"] as? String ?? "", artist: msg["artist"] as? String ?? "", album: msg["album"] as? String ?? "",
            durationMs: num(msg["durationMs"]), positionMs: num(msg["positionMs"]), playing: msg["playing"] as? Bool ?? false,
            sentAt: Date().timeIntervalSince1970 * 1000)
        lastState = state
        Task { try? await messenger.send(state) }
    }

    private func stop() {
        session?.end()
        cleanup()
    }

    private func leave() {
        session?.leave()
        cleanup()
    }

    // ----- the session ---------------------------------------------------------------

    @MainActor private func configure(_ s: GroupSession<KaonaListenTogether>) {
        cleanup()
        session = s
        let m = GroupSessionMessenger(session: s)
        messenger = m
        let host = s.activity.roomId == hosting
        s.$state.sink { [weak self] state in
            if case .invalidated = state { DispatchQueue.main.async { self?.ended() } }
        }.store(in: &subs)
        s.$activeParticipants.sink { [weak self] list in
            DispatchQueue.main.async {
                guard let self = self else { return }
                self.page(["role": host ? "host" : "guest", "event": "participants", "count": max(0, list.count - 1)])
                // Someone new: the song now, at once.
                if host, let st = self.lastState { Task { try? await m.send(st) } }
            }
        }.store(in: &subs)
        tasks.append(Task { [weak self] in
            for await (state, _) in m.messages(of: TogetherState.self) { await MainActor.run { self?.apply(state) } }
        })
        tasks.append(Task { [weak self] in
            for await (control, _) in m.messages(of: TogetherControl.self) { await MainActor.run { self?.obey(control) } }
        })
        s.join()
        kaonaLog("ensemble : session \(host ? "lancée" : "rejointe")")
        page(["role": host ? "host" : "guest", "event": "joined", "title": s.activity.title])
        if !host { KaonaAudio.shared.guestMode = true }
    }

    private func ended() {
        let wasGuest = isGuest
        cleanup()
        if wasGuest { KaonaAudio.shared.guestStop() }
        page(["role": wasGuest ? "guest" : "host", "event": "ended"])
        kaonaLog("ensemble : session terminée")
    }

    private func cleanup() {
        for t in tasks { t.cancel() }
        tasks = []
        subs = []
        messenger = nil
        if session != nil, isGuest { KaonaAudio.shared.guestMode = false }
        session = nil
        lastState = nil
    }

    // A guest: the host's song, where it is now.
    @MainActor private func apply(_ st: TogetherState) {
        guard let s = session, isGuest else { return }
        let a = s.activity
        guard let item = st.itemId, item.range(of: "^[0-9a-fA-F]{32}$", options: .regularExpression) != nil else {
            KaonaAudio.shared.guestPause()
            page(["role": "guest", "event": "state", "title": st.title, "artist": st.artist, "shareable": false, "playing": false])
            return
        }
        let q = "t=" + (a.guestToken.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")
        let src = "\(a.apiBase)/v1/together/rooms/\(a.roomId)/stream/\(item)?\(q)"
        let cover = "\(a.apiBase)/v1/together/rooms/\(a.roomId)/cover/\(item)?\(q)"
        let since = st.playing ? max(0, Date().timeIntervalSince1970 * 1000 - st.sentAt) : 0
        let at = (st.positionMs + since) / 1000
        KaonaAudio.shared.guestPlay(src: src, meta: ["title": st.title, "artist": st.artist, "album": st.album, "cover": cover], at: at, playing: st.playing)
        page(["role": "guest", "event": "state", "title": st.title, "artist": st.artist, "cover": cover, "shareable": true, "playing": st.playing])
    }

    // The host: a guest's play, pause or seek, applied by the page (which then tells everyone).
    @MainActor private func obey(_ c: TogetherControl) {
        guard !isGuest else { return }
        switch c.cmd {
        case "play": KaonaAudio.shared.page("window.kaona && window.kaona.player && window.kaona.player.play()")
        case "pause": KaonaAudio.shared.page("window.kaona && window.kaona.player && window.kaona.player.pause()")
        case "seek": if let p = c.positionMs { KaonaAudio.shared.page("window.kaona && window.kaona.player && window.kaona.player.seek(\(p / 1000))") }
        default: break
        }
    }

    /// A guest's own buttons (lock screen, headphones): asked of the host.
    func control(_ cmd: String, positionMs: Double? = nil) {
        guard let m = messenger, isGuest else { return }
        Task { try? await m.send(TogetherControl(cmd: cmd, positionMs: positionMs)) }
    }

    private func page(_ event: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: event), let json = String(data: data, encoding: .utf8) else { return }
        KaonaAudio.shared.page("window.kaona && window.kaona.together && window.kaona.together(\(json))")
    }
}

// MARK: - Notifications : « nouvel épisode », « ce que tu as demandé est prêt » (Kaona Video)
//
// Sans serveur de push : l'appli regarde elle-même, d'ici, sans la page (en arrière-plan la vue web
// ne tourne pas, et le cadre Vidéo peut ne jamais avoir été ouvert) :
//   - à chaque retour au premier plan (au plus tous les quarts d'heure) ;
//   - en arrière-plan, quand iOS la réveille (BGAppRefreshTask) : c'est iOS qui choisit quand, d'après
//     l'usage de l'appli, souvent quelques fois par jour, parfois pas du tout (appli retirée du
//     sélecteur d'applis, économie d'énergie, « Actualisation en arrière-plan » coupée). Trente
//     secondes au plus par réveil.
//
// Ce qu'il faut demander et ce qu'il faut annoncer se décide dans Kaona Video
// (src/app/notif-core.js), dont la page remet le texte : il est exécuté ici tel quel par
// JavaScriptCore (une seule règle, testée avec la page). Ce code-ci fait le reste : les requêtes, l'état
// gardé sur l'appareil, les notifications, et l'ouverture de la bonne fiche quand on en touche une.
//
// La page parle par window.webkit.messageHandlers.kaonaNotif (un message, une réponse), accepté
// seulement de l'origine de l'appli (un cadre étranger, YouTube, n'y a pas droit) :
//   hello        → l'état : { supported, version, auth, background, on, core, needs, lastCheck }
//   core         { version, source }                       le texte de notif-core.js
//   config       { on, settings, jellyfin, kaona }         de quoi faire les relevés ; { on: false } efface tout
//   ask          la phrase, puis la question d'iOS         → l'état
//   check        un relevé tout de suite
//   pending      (la coquille) → { route } : la fiche à ouvrir après un toucher, rendue une fois
//   openSettings les Réglages de l'iPhone, à la page de l'appli
//
// Où vont les choses : l'en-tête d'autorisation de Jellyfin et le jeton Kaolu Account, dans le trousseau de
// l'iPhone (lisibles après le premier déverrouillage, jamais copiés vers un autre appareil) ; les
// adresses, les réglages et ce qui a déjà été vu, dans Application Support de l'appli. Rien dans le
// groupe d'apps, rien dans le journal (des nombres et des codes seulement), rien dans une notification
// (un titre, un texte, la fiche à ouvrir).
//
// Une notification porte l'identifiant que kaona-api donnera à ses vraies notifications push
// (« ep:… », « req:… ») : le jour où elles existent, la même nouvelle ne s'affiche pas deux fois.

import BackgroundTasks
import JavaScriptCore
import Security
import UserNotifications
import WebKit

// own-host:begin (compilé seul par scripts/check-own-host-swift.mjs)
/// Redirections des demandes natives : ce qui nomme une session ne va qu'au serveur pour lequel il a été fait, la même
/// règle que player/own-host.js. Sur le même hôte, et jamais de https vers http, la demande garde ses en-têtes
/// (URLSession lui retire toujours `Authorization`) ; vers un autre hôte elle continue sans eux, et n'en revient pas.
/// Rien n'est écrit d'ici : ce sont toutes des questions (GET).
final class OwnHost: NSObject, URLSessionTaskDelegate {
    static let names = [
        "Authorization", "Cookie", "Proxy-Authorization",
        "X-Api-Key", "X-Emby-Authorization", "X-Emby-Token", "X-Jellyfin-Token", "X-MediaBrowser-Token", "X-Plex-Token",
    ]
    /// Les demandes parties vers un autre hôte (sur la file du délégué, une à la fois).
    private var left = Set<Int>()

    static func same(_ from: URL?, _ to: URL?) -> Bool {
        guard let from = from, let to = to, let host = from.host, host.lowercased() == to.host?.lowercased() else { return false }
        return from.scheme?.lowercased() != "https" || to.scheme?.lowercased() == "https"
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let first = task.originalRequest else { completionHandler(nil); return }
        let stays = OwnHost.same(first.url, newRequest.url)
        if !stays {
            left.insert(task.taskIdentifier)
        } else if left.contains(task.taskIdentifier) {
            completionHandler(nil)
            return
        }
        var next = newRequest
        for name in OwnHost.names {
            next.setValue(stays ? first.value(forHTTPHeaderField: name) : nil, forHTTPHeaderField: name)
        }
        completionHandler(next)
    }
}
// own-host:end

final class KaonaNotifications: NSObject, UNUserNotificationCenterDelegate, WKScriptMessageHandlerWithReply {
    static let shared = KaonaNotifications()

    private let taskId = (Bundle.main.bundleIdentifier ?? "fr.lucasmoreau.kaonaplayer") + ".nouveautes"
    private let keychain = "fr.lucasmoreau.kaonaplayer.notifications"
    /// Les relevés, l'état et le trousseau : un à la fois, jamais sur le fil principal.
    private let work = DispatchQueue(label: "fr.lucasmoreau.kaonaplayer.notifications")
    private var running = false
    private var lastCheck = Date.distantPast
    private var waiting: [(Bool) -> Void] = []
    private var session: URLSession?
    /// Sur le fil principal.
    private var attached = false
    private var pendingRoute: String?
    /// Appli en arrière-plan mais pas suspendue (de la musique joue) : le suivi des demandes continue.
    private var aliveTimer: Timer?

    private func log(_ text: String) {
        kaonaLog("notifications : \(text)")
    }

    // MARK: Au lancement

    /// Avant le démarrage de l'appli (kaona_launch) : iOS exige que le délégué des notifications et le
    /// relevé d'arrière-plan soient en place avant la fin du lancement, sans quoi un toucher sur une
    /// notification appli fermée, ou un réveil, se perd.
    func launch() {
        UNUserNotificationCenter.current().delegate = self
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: taskId, using: nil) { [weak self] task in
            guard let self = self else { task.setTaskCompleted(success: false); return }
            self.refresh(task)
        }
        if !registered { log("relevé d’arrière-plan non inscrit (identifiant absent d’Info.plist ?)") }
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.didFinishLaunchingNotification, object: nil, queue: .main) { [weak self] _ in
            self?.attach(0)
            #if targetEnvironment(simulator)
            self?.simulatorTrial()
            #endif
        }
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.aliveTimer?.invalidate()
            self?.aliveTimer = nil
            // Une appli réveillée en arrière-plan n'avait peut-être pas encore de vue web.
            self?.attach(0)
            self?.check("retour au premier plan", force: false)
        }
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            self?.work.async { self?.schedule() }
            // Tant qu'iOS laisse l'appli tourner (une musique qui joue), une demande en cours est relue toutes
            // les 3 minutes ; une appli suspendue ne passe simplement pas ici.
            self?.aliveTimer?.invalidate()
            self?.aliveTimer = Timer.scheduledTimer(withTimeInterval: 180, repeats: true) { [weak self] _ in
                guard let self = self else { return }
                self.work.async {
                    guard self.following() else { return }
                    self.check("arrière-plan, appli encore active", force: true)
                }
            }
        }
    }

    /// Le canal de la page, posé sur la vue web dès qu'elle existe.
    private func attach(_ attempt: Int) {
        if attached { return }
        guard let web = KaonaAudio.findWeb() else {
            if attempt < 60 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.attach(attempt + 1) }
            }
            return
        }
        attached = true
        web.configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "kaonaNotif")
        log("canal de la page posé")
        // La page l'apprend (elle redit alors ce qu'elle sait) ; une fiche attend peut-être d'être ouverte.
        tellPage("notif")
        if pendingRoute != nil { tellPage("notif-open") }
    }

    private func tellPage(_ type: String) {
        KaonaAudio.findWeb()?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('kaona-native',{detail:{type:'\(type)'}}));", completionHandler: nil)
    }

    // MARK: Ce que dit la page

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(nil, "message illisible")
            return
        }
        // Les pages de l'appli seulement : un canal de script est offert à tous les cadres de la vue web.
        let origin = message.frameInfo.securityOrigin
        guard let page = message.webView?.url, let host = page.host,
              origin.protocol == (page.scheme ?? ""), origin.host == host, origin.port == (page.port ?? 0) else {
            log("message refusé : il ne vient pas d’une page de l’appli")
            replyHandler(nil, "refusé")
            return
        }
        switch op {
        case "hello":
            status(replyHandler)
        case "core":
            let version = (body["version"] as? NSNumber)?.intValue ?? 0
            let source = body["source"] as? String ?? ""
            work.async {
                if version > 0, source.count < 200_000, let core = Core(source), core.version == version, let dir = self.dir() {
                    try? Data(source.utf8).write(to: dir.appendingPathComponent("core.js"), options: .atomic)
                    self.writeJSON("core.json", ["version": version])
                    self.log("cœur reçu de la page (version \(version))")
                } else {
                    self.log("cœur refusé : illisible")
                }
                self.status(replyHandler)
            }
        case "config":
            #if targetEnvironment(simulator)
            if trialOwnsConfig { status(replyHandler); return }
            #endif
            work.async {
                self.configure(body)
                self.status(replyHandler)
            }
        case "ask":
            ask(replyHandler)
        case "check":
            check("demandé par la page", force: true)
            replyHandler(["ok": true], nil)
        case "pending":
            let route = pendingRoute ?? ""
            pendingRoute = nil
            replyHandler(["route": route], nil)
        case "openSettings":
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            replyHandler(["ok": true], nil)
        default:
            replyHandler(nil, "inconnu")
        }
    }

    /// L'état, pour la carte des réglages : ce qu'iOS permet, et ce qui manque ici.
    private func status(_ reply: @escaping (Any?, String?) -> Void) {
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            var auth = "notDetermined"
            switch settings.authorizationStatus {
            case .authorized: auth = "authorized"
            case .denied: auth = "denied"
            case .provisional: auth = "provisional"
            case .ephemeral: auth = "ephemeral"
            default: auth = "notDetermined"
            }
            DispatchQueue.main.async {
                var background = "available"
                switch UIApplication.shared.backgroundRefreshStatus {
                case .denied: background = "denied"
                case .restricted: background = "restricted"
                default: background = "available"
                }
                self.work.async {
                    let cfg = self.readJSON("config.json")
                    let on = cfg?["on"] as? Bool ?? false
                    // Un jeton refusé par son serveur a été jeté : la page doit en redonner un.
                    let needs = on && ["jellyfin", "kaona"].contains { cfg?[$0] is [String: Any] && self.secret($0) == nil }
                    let out: [String: Any] = [
                        "supported": true, "version": 1, "auth": auth, "background": background, "on": on,
                        "core": (self.readJSON("core.json")?["version"] as? NSNumber)?.intValue ?? 0,
                        "needs": needs, "lastCheck": self.lastCheck.timeIntervalSince1970 > 0 ? self.lastCheck.timeIntervalSince1970 * 1000 : 0,
                    ]
                    DispatchQueue.main.async { reply(out, nil) }
                }
            }
        }
    }

    /// Un autre compte sur cet appareil : coupées, jusqu'à ce que la page du nouveau les rallume. Celles déjà
    /// affichées (épisodes, demandes, films téléchargés) quittent l'écran verrouillé et le centre de notifications.
    func forget() {
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        work.async { self.configure(["on": false]) }
    }

    /// Ce que la page remet (sur `work`). Coupé : tout est effacé, jetons compris.
    private func configure(_ body: [String: Any]) {
        guard body["on"] as? Bool == true else {
            setSecret("jellyfin", nil)
            setSecret("kaona", nil)
            if let dir = dir() {
                try? FileManager.default.removeItem(at: dir.appendingPathComponent("config.json"))
                try? FileManager.default.removeItem(at: dir.appendingPathComponent("state.json"))
            }
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: taskId)
            let center = UNUserNotificationCenter.current()
            center.getPendingNotificationRequests { requests in
                center.removePendingNotificationRequests(withIdentifiers: requests.map { $0.identifier }.filter { self.ours($0) })
            }
            log("coupées : jetons et état effacés")
            return
        }
        var cfg: [String: Any] = ["on": true, "settings": body["settings"] as? [String: Any] ?? [:]]
        for name in ["jellyfin", "kaona"] {
            guard var part = body[name] as? [String: Any], let base = part["base"] as? String,
                  let url = URL(string: base), url.scheme == "http" || url.scheme == "https" else {
                setSecret(name, nil)
                continue
            }
            // Le secret part au trousseau, le reste dans le fichier.
            let key = name == "jellyfin" ? "auth" : "token"
            setSecret(name, part[key] as? String)
            part.removeValue(forKey: key)
            cfg[name] = part
        }
        writeJSON("config.json", cfg)
        let s = cfg["settings"] as? [String: Any] ?? [:]
        log("activées (épisodes \(s["episodes"] as? Bool == true ? "oui" : "non"), demandes \(s["requests"] as? Bool == true ? "oui" : "non"), suivi \(s["follow"] as? Bool == true ? "oui" : "non"), pas la nuit \(s["quiet"] as? Bool == true ? "oui" : "non"))")
        schedule()
        check("réglages", force: true)
    }

    private func topController() -> UIViewController? {
        var top = KaonaAudio.findWeb()?.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    /// Une phrase, puis la question d'iOS, quand la personne active un réglage ; rien si iOS a déjà sa réponse.
    private func ask(_ reply: @escaping (Any?, String?) -> Void) {
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            DispatchQueue.main.async {
                guard settings.authorizationStatus == .notDetermined, let top = self.topController() else {
                    self.status(reply)
                    return
                }
                let alert = UIAlertController(
                    title: kaonaText("Te prévenir des nouveautés ?"),
                    message: kaonaText("Kaolu Player peut t’envoyer une notification quand un nouvel épisode arrive ou quand ce que tu as demandé est prêt. L’iPhone va te demander ton accord."),
                    preferredStyle: .alert
                )
                alert.addAction(UIAlertAction(title: kaonaText("Plus tard"), style: .cancel) { _ in self.status(reply) })
                alert.addAction(UIAlertAction(title: kaonaText("Continuer"), style: .default) { _ in
                    center.requestAuthorization(options: [.alert]) { granted, _ in
                        self.log(granted ? "acceptées dans iOS" : "refusées dans iOS")
                        self.status(reply)
                    }
                })
                top.present(alert, animated: true)
            }
        }
    }

    // MARK: Le relevé

    /// Un relevé, si les notifications sont activées. `force` : sans attendre le quart d'heure.
    /// `done` (sur `work`) : faux si rien n'a pu être décidé.
    func check(_ why: String, force: Bool, done: ((Bool) -> Void)? = nil) {
        work.async {
            guard let cfg = self.readJSON("config.json"), cfg["on"] as? Bool == true else { done?(true); return }
            if self.running {
                if let done = done { self.waiting.append(done) }
                return
            }
            if !force && Date().timeIntervalSince(self.lastCheck) < 15 * 60 { done?(true); return }
            guard let dir = self.dir(), let source = try? String(contentsOf: dir.appendingPathComponent("core.js"), encoding: .utf8), let core = Core(source) else {
                self.log("relevé impossible (\(why)) : la page n’a pas encore remis de quoi décider")
                done?(false)
                return
            }
            self.running = true
            self.lastCheck = Date()
            if let done = done { self.waiting.append(done) }
            self.run(why, cfg, core)
        }
    }

    private func finish(_ ok: Bool) {
        running = false
        session?.finishTasksAndInvalidate()
        session = nil
        let told = waiting
        waiting = []
        for done in told { done(ok) }
    }

    private func run(_ why: String, _ cfg: [String: Any], _ core: Core) {
        let now = (Date().timeIntervalSince1970 * 1000).rounded()
        var tz = TimeZone.current.secondsFromGMT() / 60
        #if targetEnvironment(simulator)
        if let trial = trialTz { tz = trial }
        #endif
        // Le cœur ne voit ni adresse ni jeton : qui est le profil, et où ouvrir une fiche.
        var who: [String: Any] = [:]
        if let jf = cfg["jellyfin"] as? [String: Any] { who["jellyfin"] = ["userId": jf["userId"] ?? "", "serverId": jf["serverId"] ?? ""] }
        if let ka = cfg["kaona"] as? [String: Any] { who["kaona"] = ["account": ka["account"] ?? ""] }
        var input: [String: Any] = ["config": who, "settings": cfg["settings"] ?? [String: Any](), "now": now, "tzOffsetMin": tz]
        if let state = readJSON("state.json") { input["state"] = state }
        guard let first = core.call("plan", input) as? [[String: Any]] else {
            log("relevé (\(why)) : rien à demander")
            finish(false)
            return
        }
        fetch(first, cfg) { answers in
            var all = answers
            input["responses"] = all
            // Second tour : ce qui vient d'arriver, ou attend 8 h, est-il déjà vu ?
            let second = core.call("plan", input) as? [[String: Any]] ?? []
            self.fetch(second, cfg) { more in
                for (key, value) in more { all[key] = value }
                input["responses"] = all
                let codes = all.keys.sorted().map { "\($0) \((all[$0] as? [String: Any])?["status"] ?? 0)" }.joined(separator: ", ")
                guard let out = core.call("decide", input) as? [String: Any], let state = out["state"] as? [String: Any] else {
                    self.log("relevé (\(why)) : rien de décidé (\(codes))")
                    self.finish(false)
                    return
                }
                // L'état d'abord : une appli coupée ici perd une annonce plutôt que de la redire.
                self.writeJSON("state.json", state)
                let cancel = out["cancel"] as? [String] ?? []
                if !cancel.isEmpty { UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: cancel) }
                let activities = out["activities"] as? [[String: Any]] ?? []
                if !activities.isEmpty { KaonaActivities.applyFromCore(activities) }
                let notes = out["notify"] as? [[String: Any]] ?? []
                self.log("relevé (\(why)) : \(out["log"] as? String ?? "") ; \(notes.count) à annoncer, \(cancel.count) retirée(s) (\(codes))")
                self.post(notes, cfg, now) { self.finish(true) }
            }
        }
    }

    /// La requête d'un service (« jellyfin », « kaona »), avec son secret ; nil s'il manque.
    /// `jellyfinToken` : le jeton du profil Jellyfin en plus (X-Jellyfin-Token, kaona-api redemande au lecteur réseau qui
    /// est le profil), tiré de l'en-tête d'autorisation gardé au trousseau.
    private func request(_ service: String, _ path: String, _ cfg: [String: Any], jellyfinToken: Bool = false) -> URLRequest? {
        guard path.hasPrefix("/"), let part = cfg[service] as? [String: Any], let base = part["base"] as? String,
              let url = URL(string: base + path), url.scheme == "http" || url.scheme == "https",
              let secret = secret(service) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 8)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(service == "kaona" ? "Bearer \(secret)" : secret, forHTTPHeaderField: "Authorization")
        if jellyfinToken {
            guard let header = self.secret("jellyfin"), let range = header.range(of: #"Token="([^"]+)""#, options: .regularExpression) else { return nil }
            let token = header[range].dropFirst(7).dropLast()
            request.setValue(String(token), forHTTPHeaderField: "X-Jellyfin-Token")
        }
        return request
    }

    /// Une demande au lecteur réseau avance encore (l'état du dernier relevé, sur `work`).
    private func following() -> Bool {
        guard let prog = readJSON("state.json")?["prog"] as? [String: Any], let active = prog["active"] as? [String: Any] else { return false }
        return !active.isEmpty
    }

    private func net() -> URLSession {
        if let s = session { return s }
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 8
        c.timeoutIntervalForResource = 10
        c.waitsForConnectivity = false
        c.httpCookieStorage = nil
        c.urlCache = nil
        let s = URLSession(configuration: c, delegate: OwnHost(), delegateQueue: nil)
        session = s
        return s
    }

    /// Les requêtes d'un tour, ensemble. `done` sur `work` : { clé: { status, body } } ; 0 sans réponse.
    private func fetch(_ plan: [[String: Any]], _ cfg: [String: Any], _ done: @escaping ([String: Any]) -> Void) {
        let group = DispatchGroup()
        let lock = NSLock()
        var out: [String: Any] = [:]
        for item in plan {
            guard let key = item["key"] as? String, let service = item["service"] as? String, let path = item["path"] as? String else { continue }
            guard let request = request(service, path, cfg, jellyfinToken: item["jellyfinToken"] as? Bool == true) else {
                out[key] = ["status": 0, "body": NSNull()]
                continue
            }
            group.enter()
            net().dataTask(with: request) { data, response, _ in
                var code = (response as? HTTPURLResponse)?.statusCode ?? 0
                // Un autre hôte a répondu (redirection) et veut une session : ce n'est pas un refus de ce serveur.
                if code == 401, !OwnHost.same(request.url, response?.url) {
                    code = 0
                    self.log("\(service) : l’adresse renvoie vers un autre serveur, jeton gardé")
                }
                var body: Any = NSNull()
                if code == 200, let data = data, data.count < 8_000_000, let json = try? JSONSerialization.jsonObject(with: data) { body = json }
                lock.lock()
                out[key] = ["status": code, "body": body]
                lock.unlock()
                if code == 401 {
                    // Jeton refusé : jeté, la page en redonnera un à sa prochaine ouverture.
                    self.work.async {
                        self.setSecret(service, nil)
                        self.log("\(service) : jeton refusé par le serveur, la page devra en redonner un")
                    }
                }
                group.leave()
            }.resume()
        }
        group.notify(queue: work) {
            lock.lock()
            let answers = out
            lock.unlock()
            done(answers)
        }
    }

    /// L'affiche d'une notification, téléchargée si elle vient vite ; sinon la notification part sans.
    private func poster(_ spec: [String: Any]?, _ cfg: [String: Any], _ done: @escaping (URL?) -> Void) {
        var wanted: URLRequest?
        if let service = spec?["service"] as? String, let path = spec?["path"] as? String {
            wanted = request(service, path, cfg)
        } else if let text = spec?["url"] as? String, let url = URL(string: text), url.scheme == "https" {
            wanted = URLRequest(url: url)
        }
        guard var request = wanted else { done(nil); return }
        request.timeoutInterval = 5
        request.setValue("image/jpeg,image/png,image/*", forHTTPHeaderField: "Accept")
        net().dataTask(with: request) { data, response, _ in
            guard (response as? HTTPURLResponse)?.statusCode == 200, let data = data, data.count < 4_000_000,
                  let image = UIImage(data: data), let jpeg = image.jpegData(compressionQuality: 0.85) else { done(nil); return }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("kaona-affiche-\(UUID().uuidString).jpg")
            do {
                try jpeg.write(to: file)
                done(file)
            } catch {
                done(nil)
            }
        }.resume()
    }

    /// Les notifications décidées : tout de suite, ou à l'heure dite (8 h après une nuit). Sans son.
    private func post(_ notes: [[String: Any]], _ cfg: [String: Any], _ now: Double, _ done: @escaping () -> Void) {
        let group = DispatchGroup()
        for note in notes {
            guard let id = note["id"] as? String, let title = note["title"] as? String else { continue }
            group.enter()
            poster(note["image"] as? [String: Any], cfg) { file in
                let content = UNMutableNotificationContent()
                content.title = title
                content.body = note["body"] as? String ?? ""
                content.threadIdentifier = note["thread"] as? String ?? "kaona"
                let what: [String: Any] = ["v": 1, "kind": note["kind"] as? String ?? ""]
                content.userInfo = ["route": note["route"] as? String ?? "", "kaona": what]
                if let file = file, let attachment = try? UNNotificationAttachment(identifier: "affiche", url: file, options: nil) {
                    content.attachments = [attachment]
                }
                let delay = (((note["at"] as? NSNumber)?.doubleValue ?? now) - now) / 1000
                let trigger: UNNotificationTrigger? = delay > 5 ? UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false) : nil
                UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: id, content: content, trigger: trigger)) { error in
                    if let error = error { self.log("notification refusée par iOS : \(error.localizedDescription)") }
                    group.leave()
                }
            }
        }
        group.notify(queue: work) { done() }
    }

    // MARK: En arrière-plan

    /// Demande à iOS le prochain réveil : pas avant une heure, et quand il le voudra bien (sur `work`).
    private func schedule() {
        guard readJSON("config.json")?["on"] as? Bool == true else { return }
        let request = BGAppRefreshTaskRequest(identifier: taskId)
        // Une demande au lecteur réseau en cours : un réveil plus tôt (iOS reste seul juge de l'heure réelle).
        request.earliestBeginDate = Date(timeIntervalSinceNow: following() ? 15 * 60 : 60 * 60)
        do {
            try BGTaskScheduler.shared.submit(request)
        } catch {
            log("réveil d’arrière-plan refusé par iOS (code \((error as NSError).code))")
        }
    }

    /// iOS a réveillé l'appli : le prochain réveil est demandé d'abord, puis un relevé, rendu à temps.
    private func refresh(_ task: BGTask) {
        log("réveil en arrière-plan")
        let lock = NSLock()
        var told = false
        let tell: (Bool) -> Void = { ok in
            lock.lock()
            let first = !told
            told = true
            lock.unlock()
            if first { task.setTaskCompleted(success: ok) }
        }
        task.expirationHandler = { [weak self] in
            self?.work.async {
                self?.log("réveil : temps écoulé, relevé interrompu")
                self?.session?.invalidateAndCancel()
            }
            tell(false)
        }
        work.async { self.schedule() }
        check("arrière-plan", force: true) { ok in tell(ok) }
    }

    // MARK: Une notification à l'écran, une notification touchée

    private func ours(_ id: String) -> Bool {
        id.hasPrefix("ep:") || id.hasPrefix("req:")
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // Les nôtres se montrent aussi quand l'appli est à l'écran ; les autres (un film téléchargé,
        // KaonaFond) restent comme avant : rien tant que l'appli est devant.
        completionHandler(ours(notification.request.identifier) ? [.banner, .list] : [])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let request = response.notification.request
        let info = request.content.userInfo
        if response.actionIdentifier == UNNotificationDefaultActionIdentifier, ours(request.identifier) || info["kaona"] != nil {
            DispatchQueue.main.async { self.open(self.route(info)) }
        }
        completionHandler()
    }

    /// La fiche d'une notification : écrite dedans (les nôtres), ou déduite de ce que kaona-api y mettra
    /// (push : l'identifiant Jellyfin, sans le serveur de cet appareil, que seul l'appareil connaît).
    private func route(_ info: [AnyHashable: Any]) -> String? {
        if let route = info["route"] as? String, route.hasPrefix("#/") { return route }
        guard let k = info["kaona"] as? [String: Any] else { return nil }
        let item = k["item"] as? String ?? ""
        let server = (readJSON("config.json")?["jellyfin"] as? [String: Any])?["serverId"] as? String ?? ""
        if !item.isEmpty, !server.isEmpty { return "#/item/\(server)/\(item)" }
        if let tmdb = (k["tmdbId"] as? NSNumber)?.intValue, tmdb > 0 { return (k["mediaType"] as? String == "tv" ? "#/serie/" : "#/film/") + String(tmdb) }
        return k["kind"] as? String == "request" ? "#/demandes" : nil
    }

    /// Gardée jusqu'à ce que la coquille la demande (« pending ») : au départ à froid, la page n'est pas encore là.
    private func open(_ route: String?) {
        guard let route = route else { return }
        pendingRoute = route
        log("notification touchée : fiche à ouvrir")
        tellPage("notif-open")
    }

    // MARK: Ce qui est gardé sur l'appareil

    private func dir() -> URL? {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        var folder = support.appendingPathComponent("kaona-notifications", isDirectory: true)
        if !FileManager.default.fileExists(atPath: folder.path) {
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            // Propre à cet appareil (comme les jetons du trousseau) : pas dans ses sauvegardes.
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? folder.setResourceValues(values)
        }
        return folder
    }

    private func readJSON(_ name: String) -> [String: Any]? {
        guard let dir = dir(), let data = try? Data(contentsOf: dir.appendingPathComponent(name)) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private func writeJSON(_ name: String, _ object: [String: Any]) {
        guard let dir = dir(), let data = try? JSONSerialization.data(withJSONObject: object) else { return }
        // Lisible écran verrouillé (un réveil d'arrière-plan), une fois l'iPhone déverrouillé depuis son démarrage.
        try? data.write(to: dir.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func secret(_ account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychain, kSecAttrAccount as String: account,
            kSecReturnData as String: true, kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var found: CFTypeRef?
        if SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess, let data = found as? Data { return String(data: data, encoding: .utf8) }
        #if targetEnvironment(simulator)
        return trialSecrets[account]
        #else
        return nil
        #endif
    }

    private func setSecret(_ account: String, _ value: String?) {
        let item: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: keychain, kSecAttrAccount as String: account]
        SecItemDelete(item as CFDictionary)
        #if targetEnvironment(simulator)
        trialSecrets[account] = nil
        #endif
        guard let value = value, !value.isEmpty else { return }
        var add = item
        add[kSecValueData as String] = Data(value.utf8)
        // Un réveil d'arrière-plan arrive écran verrouillé ; jamais vers un autre appareil ni une sauvegarde.
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let result = SecItemAdd(add as CFDictionary, nil)
        if result != errSecSuccess {
            log("trousseau : jeton non gardé (code \(result))")
            #if targetEnvironment(simulator)
            // Un build d'essai non signé n'a pas de trousseau : le faux jeton de l'essai reste en mémoire.
            trialSecrets[account] = value
            #endif
        }
    }

    /// Le texte de notif-core.js dans JavaScriptCore : rien d'autre que lui, ni réseau ni fichier.
    private final class Core {
        private let context: JSContext
        let version: Int

        init?(_ source: String) {
            guard let context = JSContext() else { return nil }
            context.evaluateScript("var core = \(source);")
            guard context.exception == nil,
                  context.evaluateScript("typeof core === 'object' && typeof core.plan === 'function' && typeof core.decide === 'function'")?.toBool() == true else { return nil }
            self.context = context
            self.version = Int(context.evaluateScript("core.version | 0")?.toInt32() ?? 0)
        }

        /// `core.<name>(input)`, tout en JSON de part et d'autre.
        func call(_ name: String, _ input: [String: Any]) -> Any? {
            guard let data = try? JSONSerialization.data(withJSONObject: input), let text = String(data: data, encoding: .utf8) else { return nil }
            context.exception = nil
            context.setObject(text, forKeyedSubscript: "input" as NSString)
            guard let out = context.evaluateScript("JSON.stringify(core.\(name)(JSON.parse(input)))"), context.exception == nil, out.isString,
                  let json = out.toString()?.data(using: .utf8) else { return nil }
            return try? JSONSerialization.jsonObject(with: json)
        }
    }

    // MARK: Essai dans le simulateur

    #if targetEnvironment(simulator)
    private var trialOwnsConfig = false
    private var trialTz: Int?
    private var trialSecrets: [String: String] = [:]

    /// Dans le simulateur, et seulement si l'environnement le demande : KAONA_NOTIF_TEST est l'adresse
    /// d'un faux Jellyfin et d'un faux kaona-api sur le Mac (de faux jetons, aucun vrai serveur). Sans
    /// personne pour toucher l'écran : l'accord est provisoire (iOS le donne sans question, les
    /// notifications arrivent sans bruit), le cadre Vidéo est ouvert pour que la page remette le cœur,
    /// puis trois relevés (le premier, silencieux ; des nouveautés ; des nouveautés « la nuit »), ce
    /// qu'iOS a reçu est écrit au journal, et la première notification est « touchée ».
    private func simulatorTrial() {
        guard let base = ProcessInfo.processInfo.environment["KAONA_NOTIF_TEST"], !base.isEmpty else { return }
        log("essai : demandé par l’environnement")
        let center = UNUserNotificationCenter.current()
        // « phrase » : seulement la phrase qui précède la question d'iOS, laissée à l'écran (personne n'y touche).
        if base == "phrase" {
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) {
                self.status { status, _ in
                    let said = status as? [String: Any] ?? [:]
                    self.log("essai, état avant la phrase : \(said)")
                }
                self.ask { status, _ in
                    let said = status as? [String: Any] ?? [:]
                    self.log("essai, état après la phrase : \(said)")
                }
            }
            return
        }
        center.requestAuthorization(options: [.alert, .provisional]) { granted, _ in
            self.log("essai : accord provisoire \(granted ? "donné" : "refusé")")
        }
        let later: (Double, @escaping () -> Void) -> Void = { seconds, step in DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: step) }
        let config: (Bool) -> Void = { quiet in
            self.writeJSON("config.json", [
                "on": true, "settings": ["episodes": true, "requests": true, "quiet": quiet],
                "jellyfin": ["base": base, "userId": "u1", "serverId": "essai"], "kaona": ["base": base, "account": "essai"],
            ])
        }
        let step: (@escaping () -> Void) -> Void = { then in
            guard let url = URL(string: base + "/__step") else { return }
            URLSession.shared.dataTask(with: url) { _, _, _ in then() }.resume()
        }
        let report: (String, @escaping () -> Void) -> Void = { label, then in
            center.getDeliveredNotifications { delivered in
                center.getPendingNotificationRequests { pending in
                    for n in delivered {
                        let c = n.request.content
                        self.log("essai, \(label), reçue : \(n.request.identifier) | \(c.title) | \(c.body) | affiche \(c.attachments.count) | fiche \(c.userInfo["route"] as? String ?? "")")
                    }
                    for r in pending {
                        let at = (r.trigger as? UNTimeIntervalNotificationTrigger)?.nextTriggerDate().map { ISO8601DateFormatter().string(from: $0) } ?? "?"
                        self.log("essai, \(label), en attente : \(r.identifier) | \(r.content.title) | \(r.content.body) | pour \(at)")
                    }
                    self.log("essai, \(label) : \(delivered.count) reçue(s), \(pending.count) en attente")
                    then()
                }
            }
        }
        later(8) {
            KaonaAudio.findWeb()?.evaluateJavaScript("window.kaonaPlayer && window.kaonaPlayer.setMode('video')", completionHandler: nil)
        }
        later(30) {
            self.trialOwnsConfig = true
            self.work.async {
                self.log("essai : cœur \(self.readJSON("core.json")?["version"] ?? "absent")")
                self.setSecret("jellyfin", "MediaBrowser Client=\"Essai\", Token=\"jeton-essai-jf\"")
                self.setSecret("kaona", "jeton-essai-kaona")
                if let dir = self.dir() { try? FileManager.default.removeItem(at: dir.appendingPathComponent("state.json")) }
                config(false)
                center.removeAllDeliveredNotifications()
                center.removeAllPendingNotificationRequests()
                self.schedule()
            }
            self.check("essai 1, premier relevé", force: true) { _ in
                step {
                    self.check("essai 2, des nouveautés", force: true) { _ in
                        later(2) {
                            report("après le relevé 2") {
                                // « La nuit » : l'heure de l'appareil décalée pour qu'il y soit 2 h.
                                let hour = Calendar(identifier: .gregorian).dateComponents(in: TimeZone(identifier: "UTC")!, from: Date()).hour ?? 0
                                self.work.async {
                                    self.trialTz = (2 - hour) * 60
                                    config(true)
                                }
                                step {
                                    self.check("essai 3, la nuit", force: true) { _ in
                                        later(2) {
                                            report("après le relevé de nuit") {
                                                center.getDeliveredNotifications { delivered in
                                                    DispatchQueue.main.async {
                                                        self.open(delivered.first.flatMap { self.route($0.request.content.userInfo) } ?? "#/demandes")
                                                        later(5) {
                                                            let read = "JSON.stringify({ mode: window.kaonaPlayer && window.kaonaPlayer.mode, fiche: (function () { try { return window.kaonaPlayer.frames.video.location.hash; } catch (e) { return String(e); } })() })"
                                                            KaonaAudio.findWeb()?.evaluateJavaScript(read) { value, _ in
                                                                self.log("essai, après le toucher : \(value as? String ?? "?")")
                                                            }
                                                            // La carte « Notifications » de Réglages › Vidéo, amenée à l'écran.
                                                            later(3) {
                                                                KaonaAudio.findWeb()?.evaluateJavaScript("window.kaonaPlayer && window.kaonaPlayer.openSettings('video')", completionHandler: nil)
                                                            }
                                                            later(8) {
                                                                let card = "(function () { try { var c = window.kaonaPlayer.frames.video.document.getElementById('notif-card'); if (c) c.scrollIntoView({ block: 'start' }); return c ? c.innerText.replace(/\\s+/g, ' ').slice(0, 260) : 'carte absente'; } catch (e) { return String(e); } })()"
                                                                KaonaAudio.findWeb()?.evaluateJavaScript(card) { value, _ in
                                                                    self.log("essai, la carte des réglages : \(value as? String ?? "?")")
                                                                }
                                                            }
                                                            // Rien ne reste de l'essai : ni faux jeton, ni état, ni notification, ni le mode Vidéo.
                                                            later(24) {
                                                                self.work.async {
                                                                    self.configure(["on": false])
                                                                    self.trialTz = nil
                                                                    center.removeAllDeliveredNotifications()
                                                                    self.log("essai : fini, tout est effacé")
                                                                }
                                                                KaonaAudio.findWeb()?.evaluateJavaScript("window.kaonaPlayer && window.kaonaPlayer.setMode('music')", completionHandler: nil)
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    #endif
}
