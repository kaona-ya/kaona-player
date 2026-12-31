// Kaolu Player (iOS) : activités en direct de la vidéo (téléchargements hors-ligne et télécommande TV).
// KaonaBridge.m reçoit les messages { type: 'activity', ... } et publie « KaonaActivityMessage ».
// Plus bas, KaonaFond : un film qui continue de se télécharger écran verrouillé ou dans une autre appli.
import ActivityKit
import BackgroundTasks
import Foundation
import UIKit
import UserNotifications

@objc(KaonaActivities)
final class KaonaActivities: NSObject {
    private static var installed = false
    /// Les activités que le système montre lui-même (la barre d'une tâche continuée, KaonaFond) :
    /// la nôtre se tait pendant ce temps, pour ne pas montrer deux fois le même téléchargement.
    private static var muted = Set<String>()

    @objc static func install() {
        guard !installed else { return }
        installed = true
        NotificationCenter.default.addObserver(forName: Notification.Name("KaonaActivityMessage"), object: nil, queue: .main) { note in
            guard let msg = note.userInfo as? [String: Any] else { return }
            if #available(iOS 16.2, *) {
                handle(msg)
            }
        }
        KaonaFond.shared.install()
    }

    /// Le système montre ce téléchargement : notre activité en direct s'efface (`on`), ou reprend.
    static func mute(_ key: String, _ on: Bool) {
        if !on { muted.remove(key); return }
        muted.insert(key)
        if #available(iOS 16.2, *) {
            for activity in Activity<KaonaActivityAttributes>.activities where activity.attributes.key == key {
                Task { await activity.end(nil, dismissalPolicy: .immediate) }
            }
        }
    }

    /// Toutes les activités en direct finies tout de suite, celles de la vidéo et celle de la musique.
    @available(iOS 16.2, *)
    static func endAll() {
        Task {
            for a in Activity<KaonaActivityAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
            for a in Activity<KaonaNowPlayingAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
        }
    }

    @available(iOS 16.2, *)
    private static func date(_ value: Any?) -> Date? {
        guard let ms = value as? Double, ms > 0 else { return nil }
        return Date(timeIntervalSince1970: ms / 1000)
    }

    /// Les activités des demandes décidées par le relevé du natif (notif-core.js, « suivi ») : celles qui
    /// sont déjà là sont mises à jour ou finies ; aucune n'est commencée d'ici (iOS ne le permet qu'appli à
    /// l'écran, c'est la page qui les commence).
    static func applyFromCore(_ list: [[String: Any]]) {
        guard #available(iOS 16.2, *) else { return }
        DispatchQueue.main.async {
            var updated = 0
            var ended = 0
            for msg in list {
                guard let key = msg["id"] as? String, Activity<KaonaActivityAttributes>.activities.contains(where: { $0.attributes.key == key }) else { continue }
                if msg["action"] as? String == "end" { ended += 1 } else { updated += 1 }
                var copy = msg
                copy["start"] = false
                handle(copy)
            }
            if updated + ended > 0 { KaonaLogLineSwift("suivi des demandes : \(updated) activité(s) mise(s) à jour, \(ended) finie(s) par le relevé") }
        }
    }

    @available(iOS 16.2, *)
    private static func handle(_ msg: [String: Any]) {
        let key = msg["id"] as? String ?? "kaona"
        let kind = msg["kind"] as? String ?? "download"
        let action = msg["action"] as? String ?? "update"
        if muted.contains(key) { return }
        let state = KaonaActivityAttributes.ContentState(
            title: msg["title"] as? String ?? "Kaolu Player",
            subtitle: msg["subtitle"] as? String ?? "",
            progress: msg["progress"] as? Double ?? -1,
            detail: msg["detail"] as? String ?? "",
            playbackStart: date(msg["playbackStart"]),
            playbackEnd: date(msg["playbackEnd"]),
            done: msg["done"] as? Bool ?? false
        )
        // Une demande au lecteur réseau (notif-core.js) : passé cette heure sans nouvelles, l'activité le dit.
        let content = ActivityContent(state: state, staleDate: date(msg["staleAt"]))
        let existing = Activity<KaonaActivityAttributes>.activities.first { $0.attributes.key == key }

        switch action {
        case "end":
            guard let activity = existing else { return }
            Task {
                // « Disponible sur Kaona » reste une heure sur l'écran verrouillé.
                let policy: ActivityUIDismissalPolicy = state.done && kind == "download" ? .after(Date().addingTimeInterval(6)) : state.done && kind == "request" ? .after(Date().addingTimeInterval(3600)) : .immediate
                await activity.end(content, dismissalPolicy: policy)
                if kind == "request" { KaonaLogLineSwift("suivi des demandes : activité finie (\(state.done ? "disponible" : "plus dans la liste"))") }
            }
        default:
            if let activity = existing {
                Task { await activity.update(content) }
                return
            }
            // Une demande au lecteur réseau n'est commencée qu'une fois (`start`) : fermée de la main, elle ne revient pas.
            if kind == "request" && msg["start"] as? Bool != true { return }
            guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                KaonaLogLineSwift("activité refusée : activités en direct désactivées")
                return
            }
            do {
                _ = try Activity.request(attributes: KaonaActivityAttributes(kind: kind, key: key), content: content, pushType: nil)
                if kind == "request" { KaonaLogLineSwift("suivi des demandes : activité commencée (\(state.detail.isEmpty ? "sans pourcentage" : state.detail), \(state.playbackEnd != nil ? "avec" : "sans") temps restant)") }
            } catch {
                KaonaLogLineSwift("activité : \(error.localizedDescription)")
            }
        }
    }
}

func KaonaLogLineSwift(_ text: String) {
    NotificationCenter.default.post(name: Notification.Name("KaonaLog"), object: nil, userInfo: ["text": text])
}

// MARK: - Téléchargement en fond
//
// Un film se télécharge dans le Rust de l'appli (video-src/offline.rs), qui dit ici ce qui lui arrive
// (`kaona_offline_event`, depuis src/video.rs). Tant que l'appli est à l'écran, rien de plus n'est
// nécessaire. Dès qu'elle le quitte (écran verrouillé, autre appli), iOS la suspend en quelques
// secondes et le téléchargement se fige. Depuis iOS 26, une « tâche continuée »
// (BGContinuedProcessingTask) laisse un travail lancé par la personne se poursuivre en arrière-plan,
// réseau compris, avec sa barre d'avancement dans le système et un bouton pour l'arrêter :
//
// - elle se demande au premier plan, à la suite d'un geste (ici : « Télécharger hors ligne ») ;
// - son identifiant est propre à chaque demande (« <appli>.telechargement.<UUID> », permis par le
//   motif « <appli>.telechargement.* » d'Info.plist) et inscrit juste avant d'être soumis ;
// - elle doit dire son avancement (une tâche qui n'avance pas est retirée) ;
// - le système peut la retirer quand il veut, et la personne l'arrêter depuis sa barre : dans les
//   deux cas c'est `expirationHandler`, sans dire lequel. Le téléchargement s'arrête alors au
//   dernier segment entier et garde de quoi reprendre (`kaona_offline_suspend`) ;
// - l'appli retirée du sélecteur d'applis : la tâche est annulée sans prévenir. Ce qui était écrit
//   reste, le film reprend au prochain téléchargement.
//
// Avant iOS 26, ou si la demande est refusée : comme avant, le téléchargement attend le retour de
// l'appli ; l'écran est alors tenu allumé pendant qu'il dure.

/// Rust (src/video.rs) : arrête le téléchargement de ce film, ou de tous (nom vide), au dernier
/// segment entier, en gardant de quoi reprendre. Rend le nombre de téléchargements prévenus.
@_silgen_name("kaona_offline_suspend")
private func kaona_offline_suspend(_ itemId: UnsafePointer<CChar>?) -> UInt32

/// Ce qu'un téléchargement vient de faire (offline.rs, HostEvent, en JSON) : `kind` « start »,
/// « progress », « log », « stopped », « done », « failed », « cancelled ».
@_cdecl("kaona_offline_event")
public func kaonaOfflineEvent(_ json: UnsafePointer<CChar>?) {
    guard let json = json else { return }
    let text = String(cString: json)
    guard let data = text.data(using: .utf8), let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    DispatchQueue.main.async { KaonaFond.shared.handle(msg) }
}

final class KaonaFond {
    static let shared = KaonaFond()

    private struct Download {
        var title: String
        var permille: Int
        /// Ce que la barre du système montre (‰) : il ne recule jamais. iOS arrête une tâche continuée
        /// qui n'avance plus : le 14 nov., un film annoncé à 35 % (une copie d'une autre voie) puis
        /// reparti de 0 % a été arrêté au bout de 45 s alors qu'il arrivait à 23 Mo/s.
        var shown: Int = 0
        /// Le pourcentage que son sous-titre dit déjà.
        var told: Int?
        /// Après un recul : le ‰ réel d'où le téléchargement est reparti, et ce que la barre montrait alors.
        var rebase: (from: Int, at: Int)? = nil
        /// La tâche continuée demandée pour ce film, puis lancée par le système (iOS 26).
        var identifier: String?
        var task: AnyObject?
    }

    /// Tout se passe sur le fil principal, sauf `active`, lu depuis `expirationHandler`.
    private var downloads: [String: Download] = [:]
    private var installed = false
    private let lock = NSLock()
    private var active = true

    private var isActive: Bool {
        get { lock.lock(); defer { lock.unlock() }; return active }
        set { lock.lock(); active = newValue; lock.unlock() }
    }

    private func log(_ text: String) {
        kaonaLog("hors ligne (fond) : \(text)")
    }

    private func percent(_ permille: Int) -> String {
        "\(max(0, min(100, permille / 10))) %"
    }

    /// Ce que l'écran montre, dans la langue de l'appli (le journal garde `percent`).
    private func shownPercent(_ permille: Int) -> String {
        kaonaText("{n} %", ["n": String(max(0, min(100, permille / 10)))])
    }

    private func subtitle(_ permille: Int) -> String {
        kaonaText("Téléchargement hors ligne · {pct}", ["pct": shownPercent(permille)])
    }

    // MARK: Au lancement de l'appli

    func install() {
        guard !installed else { return }
        installed = true
        excludeFilmsFromBackup()
        let center = NotificationCenter.default
        center.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.isActive = true
            self?.keepAwake()
        }
        center.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
            self?.isActive = false
        }
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            for (_, d) in self.downloads {
                let how = d.task != nil ? "la tâche continuée le poursuit" : d.identifier != nil ? "tâche continuée pas encore lancée par le système, il attendra le retour de l’appli" : "pas de tâche continuée, il attendra le retour de l’appli"
                self.log("passé en arrière-plan à \(self.percent(d.permille)), « \(d.title) » : \(how)")
            }
        }
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            guard let self = self else { return }
            for (_, d) in self.downloads { self.log("revenu au premier plan à \(self.percent(d.permille)), « \(d.title) »") }
        }
        #if targetEnvironment(simulator)
        simulatorTrial()
        #endif
    }

    /// Les films hors ligne ne partent pas dans les sauvegardes iCloud ou Finder de l'iPhone : des
    /// Go que le serveur peut redonner. Le dossier reste où il est (Application Support : iOS ne le
    /// vide pas de lui-même, au contraire de Caches).
    private func excludeFilmsFromBackup() {
        guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first,
              let bundle = Bundle.main.bundleIdentifier else { return }
        var folder = support.appendingPathComponent(bundle, isDirectory: true).appendingPathComponent("video-offline", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try folder.setResourceValues(values)
        } catch {
            kaonaLog("hors ligne : le dossier des films n’a pas pu être sorti des sauvegardes (\(error.localizedDescription))")
        }
    }

    // MARK: Ce que dit le téléchargement

    func handle(_ msg: [String: Any]) {
        let kind = msg["kind"] as? String ?? ""
        let id = msg["itemId"] as? String ?? ""
        let title = msg["title"] as? String ?? ""
        let permille = (msg["permille"] as? NSNumber)?.intValue ?? 0
        if let line = msg["line"] as? String, !line.isEmpty { log(line) }
        switch kind {
        case "start":
            start(id, title: title.isEmpty ? kaonaText("Film") : title, permille: permille)
        case "progress":
            progress(id, permille: permille)
        case "done", "stopped", "failed", "cancelled":
            end(id, kind: kind, permille: permille)
        default:
            break
        }
    }

    private func start(_ id: String, title: String, permille: Int) {
        downloads[id] = Download(title: title, permille: permille, shown: max(0, min(999, permille)))
        askForNotificationsOnce()
        if #available(iOS 26.0, *) {
            submit(id)
        } else {
            log("pas de tâche continuée avant iOS 26 : « \(title) » attendra le retour de l’appli si elle quitte l’écran")
        }
        keepAwake()
    }

    private func progress(_ id: String, permille: Int) {
        guard var d = downloads[id] else { return }
        d.permille = permille
        d.shown = Self.forward(d.shown, permille: permille, rebase: &d.rebase)
        if #available(iOS 26.0, *), let task = d.task as? BGContinuedProcessingTask {
            task.progress.completedUnitCount = Int64(d.shown)
            // Une fois par pourcentage : le texte se relit à chaque fois dans la langue de l'appli.
            if d.told != permille / 10 {
                d.told = permille / 10
                task.updateTitle(d.title, subtitle: subtitle(permille))
            }
        }
        downloads[id] = d
    }

    /// Le ‰ à montrer au système pour un ‰ réel : le réel tant qu'il avance ; après un recul (un
    /// téléchargement reparti de plus bas), ce qui reste à faire est réparti au-dessus de ce que la
    /// barre montrait, pour qu'elle avance encore et arrive au bout avec le film.
    static func forward(_ shown: Int, permille: Int, rebase: inout (from: Int, at: Int)?) -> Int {
        let real = max(0, min(999, permille))
        if rebase == nil && real < shown {
            rebase = (from: real, at: shown)
        }
        guard let r = rebase else { return max(shown, real) }
        let span = max(1, 1000 - r.from)
        let mapped = r.at + (real - r.from) * (999 - r.at) / span
        return max(shown, min(999, mapped))
    }

    private func end(_ id: String, kind: String, permille: Int) {
        guard let d = downloads.removeValue(forKey: id) else { return }
        if #available(iOS 26.0, *) {
            if let task = d.task as? BGContinuedProcessingTask {
                if kind == "done" {
                    task.progress.completedUnitCount = task.progress.totalUnitCount
                    task.updateTitle(d.title, subtitle: kaonaText("Prêt à regarder hors ligne"))
                }
                task.setTaskCompleted(success: kind == "done")
            } else if let identifier = d.identifier {
                // Demandée, jamais lancée : elle n'a plus lieu d'être.
                BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: identifier)
            }
        }
        KaonaActivities.mute("dl:\(id)", false)
        keepAwake()
        notify(id, kind: kind, title: d.title, permille: permille)
    }

    /// L'écran reste allumé tant qu'un téléchargement n'a pas de tâche continuée pour le poursuivre
    /// écran verrouillé (avant iOS 26, demande refusée ou pas encore lancée) : sans cela, la mise
    /// en veille de l'écran le figerait. Avec la tâche, l'iPhone se verrouille comme d'habitude.
    private func keepAwake() {
        let needed = downloads.values.contains { $0.task == nil }
        if UIApplication.shared.isIdleTimerDisabled != needed {
            UIApplication.shared.isIdleTimerDisabled = needed
            log(needed ? "écran tenu allumé le temps du téléchargement" : "mise en veille de l’écran rendue au système")
        }
    }

    // MARK: La tâche continuée (iOS 26)

    @available(iOS 26.0, *)
    private func submit(_ id: String) {
        guard var d = downloads[id], let bundle = Bundle.main.bundleIdentifier else { return }
        // Un identifiant par demande : en inscrire un deux fois fait tuer l'appli par le système.
        let identifier = "\(bundle).telechargement.\(UUID().uuidString)"
        let registered = BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { [weak self] task in
            guard let self = self, let task = task as? BGContinuedProcessingTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self.launched(id, identifier: identifier, task: task)
        }
        guard registered else {
            log("tâche continuée refusée à l’inscription (identifiant absent d’Info.plist ?) : « \(d.title) » attendra le retour de l’appli si elle quitte l’écran")
            return
        }
        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: d.title, subtitle: subtitle(d.permille))
        // Pas de place tout de suite : en file d'attente plutôt que refusée.
        request.strategy = .queue
        d.identifier = identifier
        downloads[id] = d
        do {
            try BGTaskScheduler.shared.submit(request)
            log("tâche continuée demandée pour « \(d.title) »")
        } catch {
            d.identifier = nil
            downloads[id] = d
            log("tâche continuée refusée (\(error.localizedDescription), code \((error as NSError).code)) : « \(d.title) » attendra le retour de l’appli si elle quitte l’écran")
        }
    }

    @available(iOS 26.0, *)
    private func launched(_ id: String, identifier: String, task: BGContinuedProcessingTask) {
        guard var d = downloads[id], d.identifier == identifier else {
            // Le téléchargement a fini avant que le système ne lance sa tâche.
            task.setTaskCompleted(success: true)
            return
        }
        task.progress.totalUnitCount = 1000
        task.progress.completedUnitCount = Int64(d.shown)
        task.expirationHandler = { [weak self] in
            // Appelé sur un fil quelconque, avec peu de temps : l'arrêt d'abord, le reste ensuite.
            let stopping = !(self?.isActive ?? false)
            if stopping { _ = id.withCString { kaona_offline_suspend($0) } }
            DispatchQueue.main.async { self?.expired(id, identifier: identifier, stopping: stopping) }
        }
        d.task = task
        downloads[id] = d
        // La barre du système remplace notre activité en direct pour ce film.
        KaonaActivities.mute("dl:\(id)", true)
        log("tâche continuée lancée pour « \(d.title) » à \(percent(d.permille)) : le téléchargement se poursuit écran verrouillé ou dans une autre appli")
        keepAwake()
    }

    @available(iOS 26.0, *)
    private func expired(_ id: String, identifier: String, stopping: Bool) {
        guard var d = downloads[id], d.identifier == identifier, let task = d.task as? BGContinuedProcessingTask else { return }
        if stopping {
            // offline.rs s'arrête au dernier segment entier et le dit (« stopped ») : `end` rend alors
            // la tâche au système. S'il ne disait rien (rien en cours), elle est rendue ici.
            log("le système demande l’arrêt de « \(d.title) » à \(percent(d.permille)) (expiration, ou arrêt depuis sa barre) : arrêt au dernier segment entier")
            DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
                guard let self = self, let late = self.downloads[id], late.identifier == identifier else { return }
                self.log("« \(late.title) » n’a pas confirmé son arrêt : tâche rendue au système")
                self.end(id, kind: "stopped", permille: late.permille)
            }
            return
        }
        // L'appli est à l'écran : le téléchargement n'a pas besoin de la tâche pour continuer.
        log("le système retire la tâche de « \(d.title) » à \(percent(d.permille)) alors que l’appli est à l’écran : le téléchargement continue tant qu’elle y reste")
        task.setTaskCompleted(success: false)
        d.task = nil
        d.identifier = nil
        downloads[id] = d
        KaonaActivities.mute("dl:\(id)", false)
        keepAwake()
    }

    // MARK: Prévenir

    private func topController() -> UIViewController? {
        var top = KaonaAudio.findWeb()?.window?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    /// Au premier téléchargement, et seulement si iOS n'a jamais posé la question : veut-on être
    /// prévenu quand le film est prêt ? Un oui amène la question d'iOS ; un non n'y revient plus.
    private func askForNotificationsOnce() {
        let key = "kaona.fond.notifications.demandees"
        guard !UserDefaults.standard.bool(forKey: key) else { return }
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            guard settings.authorizationStatus == .notDetermined else { return }
            DispatchQueue.main.async {
                guard let top = self.topController() else { return }
                UserDefaults.standard.set(true, forKey: key)
                let alert = UIAlertController(
                    title: kaonaText("Te prévenir quand le film est prêt ?"),
                    message: kaonaText("Kaolu Player peut t’envoyer une notification quand le téléchargement est fini, ou s’il s’arrête."),
                    preferredStyle: .alert
                )
                alert.addAction(UIAlertAction(title: kaonaText("Non merci"), style: .cancel))
                alert.addAction(UIAlertAction(title: kaonaText("Me prévenir"), style: .default) { _ in
                    UNUserNotificationCenter.current().requestAuthorization(options: [.alert]) { granted, _ in
                        DispatchQueue.main.async { self.log("notifications \(granted ? "acceptées" : "refusées")") }
                    }
                })
                top.present(alert, animated: true)
            }
        }
    }

    /// Une notification, sans son, quand le film est prêt ou s'est arrêté pendant que l'appli
    /// n'était pas à l'écran. Rien si les notifications ne sont pas permises, rien pour une annulation.
    private func notify(_ id: String, kind: String, title: String, permille: Int) {
        guard kind != "cancelled", !isActive else { return }
        let content = UNMutableNotificationContent()
        switch kind {
        case "done":
            content.title = kaonaText("Film prêt")
            content.body = kaonaText("« {titre} » est téléchargé : il se regarde sans réseau.", ["titre": title])
        case "stopped":
            content.title = kaonaText("Téléchargement interrompu")
            content.body = kaonaText("« {titre} » s’est arrêté à {pct}. Ouvre Kaolu Player et relance-le : il reprendra où il s’est arrêté.", ["pct": shownPercent(permille), "titre": title])
        default:
            content.title = kaonaText("Téléchargement arrêté")
            content.body = kaonaText("« {titre} » n’a pas pu finir ({pct}). Relance-le depuis Kaolu Player : il reprendra où il s’est arrêté.", ["pct": shownPercent(permille), "titre": title])
        }
        let center = UNUserNotificationCenter.current()
        center.getNotificationSettings { settings in
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else { return }
            center.add(UNNotificationRequest(identifier: "kaona.telechargement.\(id)", content: content, trigger: nil))
        }
    }

    // MARK: Essai dans le simulateur

    #if targetEnvironment(simulator)
    /// Dans le simulateur, et seulement si l'environnement le demande : KAONA_FOND_TEST est l'adresse
    /// d'un film (un faux serveur sur le Mac), téléchargé sans toucher à l'écran ; KAONA_FOND_STOP, le
    /// nombre de secondes après lesquelles faire comme si le système retirait la tâche en arrière-plan.
    private func simulatorTrial() {
        let env = ProcessInfo.processInfo.environment
        guard let address = env["KAONA_FOND_TEST"], !address.isEmpty else { return }
        log("essai : demandé par l’environnement")
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
            guard let web = KaonaAudio.findWeb() else { self?.log("essai : pas de vue web"); return }
            let script = "return await window.__TAURI_INTERNALS__.invoke('plugin:video|offline_download_video', { itemId: 'essai-fond', url: address, container: 'mp4', sidecars: [], title: 'Film d’essai' }).then((r) => 'fini ' + JSON.stringify(r)).catch((e) => 'erreur ' + e)"
            web.callAsyncJavaScript(script, arguments: ["address": address], in: nil, in: .page) { result in
                switch result {
                case .success(let value): self?.log("essai : \(value)")
                case .failure(let error): self?.log("essai : script refusé (\(error.localizedDescription))")
                }
            }
        }
        if let seconds = Double(env["KAONA_FOND_STOP"] ?? "") {
            DispatchQueue.main.asyncAfter(deadline: .now() + 8 + seconds) { [weak self] in
                self?.log("essai : arrêt demandé comme le ferait le système")
                let told = "essai-fond".withCString { kaona_offline_suspend($0) }
                self?.log("essai : \(told) téléchargement(s) prévenu(s)")
            }
        }
    }
    #endif
}
