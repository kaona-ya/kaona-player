// Kaona Player : description d'une activité en direct vidéo (Dynamic Island, écran verrouillé).
// Compilé dans l'app et dans l'extension KaonaWidget.
import ActivityKit
import Foundation

// As KaonaNowPlayingAttributes (KaonaShared.swift): every use is in code marked iOS 16.2 or in the
// widget (iOS 17), the app itself still starts on iOS 15.
@available(iOS 16.2, *)
struct KaonaActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var title: String
        var subtitle: String
        var progress: Double
        var detail: String
        var playbackStart: Date?
        var playbackEnd: Date?
        var done: Bool
    }

    var kind: String
    var key: String
}
