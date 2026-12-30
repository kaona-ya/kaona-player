// Kaona Video (appli iPhone) : démarre, met à jour et termine les activités en direct.
// KaonaBridge.m reçoit les messages { type: 'activity', ... } de la page et les publie dans la
// notification « KaonaActivityMessage » ; cette classe les écoute (installée au lancement par KaonaBridge.m).
import ActivityKit
import Foundation

@objc(KaonaActivities)
final class KaonaActivities: NSObject {
    private static var installed = false

    @objc static func install() {
        guard !installed else { return }
        installed = true
        NotificationCenter.default.addObserver(forName: Notification.Name("KaonaActivityMessage"), object: nil, queue: .main) { note in
            guard let msg = note.userInfo as? [String: Any] else { return }
            if #available(iOS 16.2, *) {
                handle(msg)
            }
        }
    }

    @available(iOS 16.2, *)
    private static func date(_ value: Any?) -> Date? {
        guard let ms = value as? Double, ms > 0 else { return nil }
        return Date(timeIntervalSince1970: ms / 1000)
    }

    @available(iOS 16.2, *)
    private static func handle(_ msg: [String: Any]) {
        let key = msg["id"] as? String ?? "kaona"
        let kind = msg["kind"] as? String ?? "download"
        let action = msg["action"] as? String ?? "update"
        let state = KaonaActivityAttributes.ContentState(
            title: msg["title"] as? String ?? "Kaolu Player",
            subtitle: msg["subtitle"] as? String ?? "",
            progress: msg["progress"] as? Double ?? -1,
            detail: msg["detail"] as? String ?? "",
            playbackStart: date(msg["playbackStart"]),
            playbackEnd: date(msg["playbackEnd"]),
            done: msg["done"] as? Bool ?? false
        )
        let content = ActivityContent(state: state, staleDate: nil)
        let existing = Activity<KaonaActivityAttributes>.activities.first { $0.attributes.key == key }

        switch action {
        case "end":
            guard let activity = existing else { return }
            Task {
                // Un téléchargement fini reste affiché quelques secondes ; une lecture arrêtée disparaît.
                let policy: ActivityUIDismissalPolicy = state.done && kind == "download" ? .after(Date().addingTimeInterval(6)) : .immediate
                await activity.end(content, dismissalPolicy: policy)
            }
        default:
            if let activity = existing {
                Task { await activity.update(content) }
                return
            }
            guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                KaonaLogLineSwift("activité refusée : activités en direct désactivées")
                return
            }
            do {
                _ = try Activity.request(attributes: KaonaActivityAttributes(kind: kind, key: key), content: content, pushType: nil)
            } catch {
                KaonaLogLineSwift("activité : \(error.localizedDescription)")
            }
        }
    }
}

/// Le journal de KaonaPip.m (Documents/kaona-pip.log), sans passer par un en-tête Objective-C.
func KaonaLogLineSwift(_ text: String) {
    NotificationCenter.default.post(name: Notification.Name("KaonaLog"), object: nil, userInfo: ["text": text])
}
