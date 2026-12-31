// What the app, the widgets and the intents share: the App Group folder, a
// small log in it, the files the app writes there (now-playing.json,
// recent.json, catalog.json, covers/), and the Live Activity's attributes.
// Library/Kaona is the only App Group folder `devicectl device copy from`
// can read back, so everything lives there.

import Foundation
#if canImport(ActivityKit)
import ActivityKit
#endif

let kaonaGroupId = "group.fr.lucasmoreau.kaonaplayer"

/// Library/Kaona in the App Group, created on first use; nil when the process
/// has no access to the group (an entitlement or provisioning problem).
func kaonaDir() -> URL? {
    guard let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: kaonaGroupId) else { return nil }
    let dir = base.appendingPathComponent("Library/Kaona", isDirectory: true)
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
}

/// Held while the log is read and written again: a line under way never brings back a log that was just erased.
private let logLock = NSLock()

/// A text for the log, each address cut to its scheme, host and path: no query, no fragment, no `user:password@`.
func kaonaShort(_ text: String) -> String {
    text.replacingOccurrences(of: #"://(?:[^\s"<>/?#\\]*@)?([^\s"<>?#]*)(?:[?#][^\s"<>]*)?"#, with: "://$1", options: .regularExpression)
}

/// One line in debug.log: time, process, message (its addresses cut, kaonaShort). The log keeps its last 64 KB.
func kaonaLog(_ message: String) {
    guard let dir = kaonaDir() else { return }
    logLock.lock()
    defer { logLock.unlock() }
    let file = dir.appendingPathComponent("debug.log")
    let who = Bundle.main.bundleIdentifier ?? "?"
    let line = "\(ISO8601DateFormatter().string(from: Date())) [\(who)] \(kaonaShort(message))\n"
    var data = (try? Data(contentsOf: file)) ?? Data()
    data.append(Data(line.utf8))
    if data.count > 65_536 { data = data.suffix(49_152) }
    try? data.write(to: file, options: .atomic)
}

/// The logs already there with their addresses cut too; every line stays, but the first of a log when it is only
/// the end of one, without its time (the log cut to its last 64 KB).
func kaonaShortenLogs() {
    logLock.lock()
    defer { logLock.unlock() }
    let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    for file in [kaonaDir()?.appendingPathComponent("debug.log"), docs?.appendingPathComponent("kaona-pip.log")].compactMap({ $0 }) {
        guard let data = try? Data(contentsOf: file) else { continue }
        let text = String(decoding: data, as: UTF8.self)
        var cut = kaonaShort(text)
        if cut.range(of: #"^(\d{4}-\d\d-\d\dT|\d\d:\d\d:\d\d)"#, options: .regularExpression) == nil, let end = cut.firstIndex(of: "\n") { cut = String(cut[cut.index(after: end)...]) }
        if cut != text { try? Data(cut.utf8).write(to: file, options: .atomic) }
    }
}

/// The log erased, with its copy in Documents (KaonaPip.m writes both).
func kaonaForgetLog() {
    logLock.lock()
    defer { logLock.unlock() }
    if let dir = kaonaDir() { try? FileManager.default.removeItem(at: dir.appendingPathComponent("debug.log")) }
    if let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
        try? FileManager.default.removeItem(at: docs.appendingPathComponent("kaona-pip.log"))
    }
}

/// A JSON file of the folder, as a dictionary or an array.
func kaonaReadJSON(_ name: String) -> Any? {
    guard let dir = kaonaDir(), let data = try? Data(contentsOf: dir.appendingPathComponent(name)) else { return nil }
    return try? JSONSerialization.jsonObject(with: data)
}

/// The language the widgets draw in: the one shown in the app, which writes it here (lang.json, src/app/ios-lang.js),
/// or the system's choice for this process while the app has said nothing.
func kaonaLang() -> String {
    if let o = kaonaReadJSON("lang.json") as? [String: Any], let code = o["lang"] as? String,
       Bundle.main.localizations.contains(code) { return code }
    return Bundle.main.preferredLocalizations.first ?? "fr"
}

/// A text of Localizable.strings in that language; the key is the French text.
func kaonaText(_ key: String) -> String {
    guard let path = Bundle.main.path(forResource: kaonaLang(), ofType: "lproj"), let bundle = Bundle(path: path) else {
        return NSLocalizedString(key, comment: "")
    }
    return bundle.localizedString(forKey: key, value: nil, table: nil)
}

/// The same with its values: « {titre} » in the text is replaced by the one of that name, in the order given.
func kaonaText(_ key: String, _ values: KeyValuePairs<String, String>) -> String {
    values.reduce(kaonaText(key)) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
}

/// The same in capitals, by that language's own rules (the Turkish i).
func kaonaKicker(_ key: String) -> String {
    kaonaText(key).uppercased(with: Locale(identifier: kaonaLang()))
}

/// The local file of a cover the app downloaded (covers/<key>.jpg), by its key.
func kaonaCoverURL(_ key: String) -> URL? {
    guard !key.isEmpty, let dir = kaonaDir() else { return nil }
    let url = dir.appendingPathComponent("covers/\(key).jpg")
    return FileManager.default.fileExists(atPath: url.path) ? url : nil
}

/// Something to play, as the app describes it in recent.json and catalog.json:
/// kind is album, track, artist, playlist, server-playlist or liked.
struct KaonaItem: Hashable {
    let kind: String
    let id: String
    let title: String
    let sub: String
    let coverKey: String

    init?(_ any: Any) {
        guard let o = any as? [String: Any], let kind = o["kind"] as? String, let id = o["id"] as? String,
              let title = o["title"] as? String, !title.isEmpty else { return nil }
        self.kind = kind
        self.id = id
        self.title = title
        self.sub = o["sub"] as? String ?? ""
        self.coverKey = o["coverKey"] as? String ?? ""
    }
}

#if canImport(ActivityKit)
/// The Live Activity (Dynamic Island, lock screen) of what plays.
@available(iOS 16.2, *)
struct KaonaNowPlayingAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var artist: String
        var playing: Bool
        var coverKey: String
    }
}
#endif
