// What « Partager › Kaona » left in the App Group (KaonaShare/ShareViewController
// .swift, share.json), handed to the page each time the app comes to the
// front: window.kaona.share({ url, text }) (src/app/share.js). Watched from
// the first message of the page (WidgetBridge.swift), so the page is there.

import Foundation
import UIKit
import WebKit

private var watching = false

func kaonaWatchShares() {
    DispatchQueue.main.async {
        guard !watching else { return }
        watching = true
        // The page's first message, once a launch: the logs of an earlier version, their addresses cut.
        DispatchQueue.global(qos: .utility).async { kaonaShortenLogs() }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in kaonaCheckShare() }
        kaonaCheckShare()
    }
}

/// kaonaplayer://share (KaonaEntry): the extension has just left something. On
/// a cold start the page is not there yet and share.json waits for its first
/// message (kaonaWatchShares); otherwise now, should the app not have left the
/// front (no didBecomeActive then).
func kaonaShareArrived() {
    DispatchQueue.main.async { if watching { kaonaCheckShare() } }
}

private func kaonaCheckShare() {
    guard let dir = kaonaDir() else { return }
    let file = dir.appendingPathComponent("share.json")
    guard let data = try? Data(contentsOf: file),
          let msg = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
    try? FileManager.default.removeItem(at: file)
    // An old one (Kaona was not opened then): not played out of the blue.
    let at = msg["at"] as? Double ?? 0
    guard Date().timeIntervalSince1970 - at < 15 * 60 else { kaonaLog("partage : trop ancien, ignoré"); return }
    guard let json = try? JSONSerialization.data(withJSONObject: ["url": msg["url"] ?? "", "text": msg["text"] ?? ""]),
          let arg = String(data: json, encoding: .utf8) else { return }
    // In Kaolu Player the song is found and offered by the Music side: shown first (KaonaEntry.showMusic).
    let script = "(function go(n) { var k = window.kaona; if (k && k.share && k.library) { \(KaonaEntry.showMusic) k.share(\(arg)); } else if (n < 60) { setTimeout(function () { go(n + 1); }, 250); } })(0)"
    func find(_ view: UIView) -> WKWebView? {
        if let w = view as? WKWebView { return w }
        for sub in view.subviews { if let w = find(sub) { return w } }
        return nil
    }
    for scene in UIApplication.shared.connectedScenes {
        for window in (scene as? UIWindowScene)?.windows ?? [] {
            if let web = find(window) {
                web.evaluateJavaScript(script, completionHandler: nil)
                kaonaLog("partage : transmis à la page")
                return
            }
        }
    }
}
