// Kaona's App Intents, compiled into the app and the widget (the widget
// declares the buttons, the app runs them; KAONA_APP is defined for the app
// target only, project.yml). They reach the player in the web view: the
// intent finds the WKWebView and calls window.kaona (src/main.js).
//
//   · playback (play/pause, pause, previous, next): AudioPlaybackIntent,
//     run in the app's process without opening it;
//   · play something (an item of the widget's grid, a Siri request): the app
//     opens and plays it (openAppWhenRun), so the page is surely running.
//
// Siri (KaonaShortcuts): « Joue <artiste, album ou titre> dans Kaolu Player »
// recognises the names the app put in catalog.json (KaonaMusicEntity); any
// other request goes through « Joue de la musique dans Kaolu Player », where
// Siri asks what to play.
//
// The texts here are the keys of Shared/<language>.lproj/Localizable.strings,
// Siri's phrases those of kaona-app_iOS/<language>.lproj/AppShortcuts.strings:
// a text changed here is changed there too (scripts/check-ios-strings.mjs).

import AppIntents
import Foundation
#if KAONA_APP
import UIKit
import WebKit
#endif

@available(iOS 17.0, *)
enum KaonaCommand {
    case toggle, next, prev, pause, favorites, radio
    case play(kind: String, id: String)
    case query(String)

    var name: String {
        switch self {
        case .toggle: return "toggle"
        case .next: return "next"
        case .prev: return "prev"
        case .pause: return "pause"
        case .favorites: return "favorites"
        case .radio: return "radio"
        case .play(let kind, let id): return "play \(kind) \(id)"
        case .query(let q): return "query \(q)"
        }
    }

    private static func js(_ s: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [s])) ?? Data("[\"\"]".utf8)
        let arr = String(data: data, encoding: .utf8) ?? "[\"\"]"
        return String(arr.dropFirst().dropLast()) // a JSON string literal
    }

    // What the page runs. It waits (up to ten seconds) for the app to be up:
    // an intent may have just launched it.
    var script: String {
        let body: String
        switch self {
        case .toggle: body = "p.toggle()"
        case .next: body = "p.next()"
        case .prev: body = "p.prev()"
        case .pause: body = "p.pause()"
        case .favorites: body = "k.playItem('liked', '')"
        // The song playing now: its radio (radio.js) follows it.
        case .radio: body = "var t = p.state().track; if (t) k.playItem('radio', t)"
        case .play(let kind, let id): body = "k.playItem(\(KaonaCommand.js(kind)), \(KaonaCommand.js(id)))"
        case .query(let q): body = "k.playQuery(\(KaonaCommand.js(q)))"
        }
        return "(function go(n) { var k = window.kaona, p = k && k.player; if (p && k.library && k.playItem) { " + body + " } else if (n < 40) { setTimeout(function () { go(n + 1); }, 250); } })(0)"
    }
}

@available(iOS 17.0, *)
@MainActor
func kaonaRun(_ command: KaonaCommand) {
    kaonaLog("intent \(command.name): perform")
    #if KAONA_APP
    func find(_ view: UIView) -> WKWebView? {
        if let web = view as? WKWebView { return web }
        for sub in view.subviews { if let web = find(sub) { return web } }
        return nil
    }
    // The web view may not exist yet when the intent launched the app.
    func attempt(_ left: Int) {
        for scene in UIApplication.shared.connectedScenes {
            guard let windows = (scene as? UIWindowScene)?.windows else { continue }
            for window in windows {
                if let web = find(window) {
                    kaonaLog("intent \(command.name): vue web trouvée, état de l'app \(UIApplication.shared.applicationState.rawValue)")
                    web.evaluateJavaScript(command.script) { _, error in
                        kaonaLog("intent \(command.name): " + (error.map { "erreur JS \($0)" } ?? "script exécuté"))
                    }
                    return
                }
            }
        }
        if left > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { attempt(left - 1) } }
        else { kaonaLog("intent \(command.name): aucune vue web (\(UIApplication.shared.connectedScenes.count) scènes)") }
    }
    attempt(20)
    #endif
}

// ----- Playback ---------------------------------------------------------------

@available(iOS 17.0, *)
struct KaonaTogglePlaybackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Lecture ou pause"
    static var description = IntentDescription("Met Kaolu en lecture ou en pause.")
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.toggle)
        return .result()
    }
}

@available(iOS 17.0, *)
struct KaonaNextTrackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Titre suivant"
    static var description = IntentDescription("Passe au titre suivant dans Kaolu.")
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.next)
        return .result()
    }
}

@available(iOS 17.0, *)
struct KaonaPreviousTrackIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Titre précédent"
    static var description = IntentDescription("Revient au titre précédent dans Kaolu.")
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.prev)
        return .result()
    }
}

@available(iOS 17.0, *)
struct KaonaPauseIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Pause"
    static var description = IntentDescription("Met Kaolu en pause.")
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.pause)
        return .result()
    }
}

@available(iOS 17.0, *)
struct KaonaTrackRadioIntent: AudioPlaybackIntent {
    static var title: LocalizedStringResource = "Radio de ce titre"
    static var description = IntentDescription("Lance une radio dans l’esprit du titre en cours.")
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.radio)
        return .result()
    }
}

// ----- Play something (the app opens) --------------------------------------------

@available(iOS 17.0, *)
struct KaonaPlayFavoritesIntent: AppIntent {
    static var title: LocalizedStringResource = "Lire Loved"
    static var description = IntentDescription("Lance Loved en aléatoire dans Kaolu.")
    static var openAppWhenRun = true
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.favorites)
        return .result()
    }
}

/// « Mets mon mix du jour dans Kaolu Player »: the day's mixes (radio.js), as the
/// car's first screen has them (ios-bridge.js playItem, kind « mix »).
@available(iOS 17.0, *)
struct KaonaPlayDailyMixIntent: AppIntent {
    static var title: LocalizedStringResource = "Lire mon mix du jour"
    static var description = IntentDescription("Lance le mix du jour de Kaolu.")
    static var openAppWhenRun = true
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.play(kind: "mix", id: "daily"))
        return .result()
    }
}

@available(iOS 17.0, *)
struct KaonaPlayDiscoveriesIntent: AppIntent {
    static var title: LocalizedStringResource = "Lire mes découvertes du jour"
    static var description = IntentDescription("Lance les découvertes du jour de Kaolu.")
    static var openAppWhenRun = true
    init() {}
    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.play(kind: "mix", id: "discover"))
        return .result()
    }
}

/// A cover of the widget's grid: an album, a track, a playlist…
@available(iOS 17.0, *)
struct KaonaPlayItemIntent: AppIntent {
    static var title: LocalizedStringResource = "Lire un élément"
    static var description = IntentDescription("Lance un album, un titre ou une playlist dans Kaolu.")
    static var openAppWhenRun = true
    static var isDiscoverable = false

    @Parameter(title: "Type") var kind: String
    @Parameter(title: "Identifiant") var itemId: String

    init() {}
    init(kind: String, itemId: String) {
        self.kind = kind
        self.itemId = itemId
    }

    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.play(kind: kind, id: itemId))
        return .result()
    }
}

/// An artist, an album, a playlist or a track of the library, as Siri hears
/// it. The app lists them in catalog.json.
@available(iOS 17.0, *)
struct KaonaMusicEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Musique"
    static var defaultQuery = KaonaMusicQuery()

    var id: String          // "<kind>|<id>"
    var name: String
    var kindLabel: String

    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(name)", subtitle: "\(kindLabel)")
    }

    init(id: String, name: String, kindLabel: String) {
        self.id = id
        self.name = name
        self.kindLabel = kindLabel
    }

    init?(item: KaonaItem) {
        let labels = ["artist": "Artiste", "album": "Album", "track": "Titre", "playlist": "Playlist", "server-playlist": "Playlist", "liked": "Loved", "mix": "Mix"]
        self.init(id: "\(item.kind)|\(item.id)", name: item.title, kindLabel: labels[item.kind].map(kaonaText) ?? item.kind)
    }
}

@available(iOS 17.0, *)
struct KaonaMusicQuery: EntityStringQuery {
    // catalog.json: { "suggested": [items], "all": [items] }
    private func load(_ key: String) -> [KaonaMusicEntity] {
        guard let o = kaonaReadJSON("catalog.json") as? [String: Any], let list = o[key] as? [Any] else { return [] }
        return list.compactMap { KaonaItem($0) }.compactMap { KaonaMusicEntity(item: $0) }
    }

    func entities(for identifiers: [String]) async throws -> [KaonaMusicEntity] {
        let all = load("all") + load("suggested")
        return identifiers.compactMap { id in all.first { $0.id == id } }
    }

    func entities(matching string: String) async throws -> [KaonaMusicEntity] {
        let fold = { (s: String) in s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "fr_FR")) }
        let q = fold(string)
        let all = load("all")
        let exact = all.filter { fold($0.name) == q }
        if !exact.isEmpty { return exact }
        return Array(all.filter { fold($0.name).contains(q) || q.contains(fold($0.name)) }.prefix(12))
    }

    func suggestedEntities() async throws -> [KaonaMusicEntity] {
        load("suggested")
    }
}

/// « Joue Uppermost dans Kaolu Player »
@available(iOS 17.0, *)
struct KaonaPlayEntityIntent: AppIntent {
    static var title: LocalizedStringResource = "Jouer dans Kaolu"
    static var description = IntentDescription("Lance un artiste, un album, une playlist ou un titre de ta bibliothèque.")
    static var openAppWhenRun = true

    @Parameter(title: "Musique") var item: KaonaMusicEntity

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        let parts = item.id.split(separator: "|", maxSplits: 1).map(String.init)
        if parts.count == 2 { kaonaRun(.play(kind: parts[0], id: parts[1])) }
        return .result()
    }
}

/// « Joue de la musique dans Kaolu Player » → « Quel titre, album ou artiste ? »
@available(iOS 17.0, *)
struct KaonaPlayQueryIntent: AppIntent {
    static var title: LocalizedStringResource = "Chercher et jouer dans Kaolu"
    static var description = IntentDescription("Cherche un titre, un album ou un artiste dans ta bibliothèque et le lance.")
    static var openAppWhenRun = true

    @Parameter(title: "Titre, album ou artiste", requestValueDialog: "Quel titre, album ou artiste ?") var query: String

    init() {}

    @MainActor
    func perform() async throws -> some IntentResult {
        kaonaRun(.query(query))
        return .result()
    }
}

#if KAONA_APP
// Siri, Spotlight, the Shortcuts app and the Action button. The app's
// development language is French (project.yml): Siri listens for these
// phrases in French, for AppShortcuts.strings in the other languages.
@available(iOS 17.0, *)
struct KaonaShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: KaonaPlayEntityIntent(), phrases: [
            "Joue \(\.$item) dans \(.applicationName)",
            "Joue \(\.$item) sur \(.applicationName)",
            "Mets \(\.$item) dans \(.applicationName)",
            "Écoute \(\.$item) sur \(.applicationName)",
        ], shortTitle: "Jouer", systemImageName: "play.circle.fill")
        AppShortcut(intent: KaonaPlayQueryIntent(), phrases: [
            "Joue de la musique dans \(.applicationName)",
            "Cherche une chanson dans \(.applicationName)",
        ], shortTitle: "Chercher et jouer", systemImageName: "magnifyingglass")
        AppShortcut(intent: KaonaPlayDailyMixIntent(), phrases: [
            "Mets mon mix du jour dans \(.applicationName)",
            "Joue mon mix du jour dans \(.applicationName)",
            "Lance mon mix du jour sur \(.applicationName)",
        ], shortTitle: "Mix du jour", systemImageName: "sparkles")
        AppShortcut(intent: KaonaPlayDiscoveriesIntent(), phrases: [
            "Joue mes découvertes dans \(.applicationName)",
            "Lance mes découvertes du jour sur \(.applicationName)",
        ], shortTitle: "Découvertes du jour", systemImageName: "safari")
        AppShortcut(intent: KaonaPlayFavoritesIntent(), phrases: [
            "Joue Loved dans \(.applicationName)",
            "Joue mes favoris dans \(.applicationName)",
            "Lance mes favoris sur \(.applicationName)",
        ], shortTitle: "Lire Loved", systemImageName: "heart.fill")
        AppShortcut(intent: KaonaTogglePlaybackIntent(), phrases: [
            "Reprends \(.applicationName)",
            "Lecture \(.applicationName)",
        ], shortTitle: "Lecture ou pause", systemImageName: "playpause.fill")
        AppShortcut(intent: KaonaPauseIntent(), phrases: [
            "Mets \(.applicationName) en pause",
            "Pause \(.applicationName)",
        ], shortTitle: "Pause", systemImageName: "pause.fill")
        AppShortcut(intent: KaonaNextTrackIntent(), phrases: [
            "Titre suivant dans \(.applicationName)",
            "Suivant sur \(.applicationName)",
        ], shortTitle: "Titre suivant", systemImageName: "forward.fill")
        AppShortcut(intent: KaonaTrackRadioIntent(), phrases: [
            "Radio de ce titre dans \(.applicationName)",
            "Lance la radio de ce titre sur \(.applicationName)",
        ], shortTitle: "Radio de ce titre", systemImageName: "dot.radiowaves.left.and.right")
    }
}
#endif
