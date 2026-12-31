// « Partager › Kaona » from Spotify, YouTube, Apple Music, Deezer, Safari…:
// the shared link (or text) is put into the App Group (share.json) and Kaona
// is brought to the front by its URL scheme; the app then hands it to the
// page (WidgetBridge.swift, kaonaCheckShare → window.kaona.share), which
// finds the song on Lucas's server (src/app/share.js).

import UIKit
import UniformTypeIdentifiers

@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let label = UILabel()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.07, green: 0.07, blue: 0.10, alpha: 0.96)
        label.text = kaonaText("Envoi à Kaolu…")
        label.textColor = .white
        label.font = .systemFont(ofSize: 17, weight: .semibold)
        label.textAlignment = .center
        label.numberOfLines = 0
        label.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(label)
        NSLayoutConstraint.activate([
            label.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            label.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            label.leadingAnchor.constraint(greaterThanOrEqualTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
        ])
        collect()
    }

    private func collect() {
        let providers = ((extensionContext?.inputItems as? [NSExtensionItem]) ?? []).flatMap { $0.attachments ?? [] }
        let group = DispatchGroup()
        var url: String?
        var text: String?
        for p in providers {
            if p.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                group.enter()
                p.loadItem(forTypeIdentifier: UTType.url.identifier, options: nil) { item, _ in
                    if let u = item as? URL { url = url ?? u.absoluteString }
                    group.leave()
                }
            } else if p.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
                group.enter()
                p.loadItem(forTypeIdentifier: UTType.plainText.identifier, options: nil) { item, _ in
                    if let s = item as? String { text = text ?? s }
                    group.leave()
                }
            }
        }
        group.notify(queue: .main) { [weak self] in self?.send(url: url, text: text) }
    }

    private func send(url: String?, text: String?) {
        // A link inside the text (some apps share « Écoute X sur Spotify https://… »).
        var link = url
        if link == nil, let t = text, let r = t.range(of: "https?://\\S+", options: .regularExpression) { link = String(t[r]) }
        guard link != nil || !(text ?? "").isEmpty, let dir = kaonaDir() else {
            label.text = kaonaText("Rien à envoyer à Kaolu")
            close(after: 1.2)
            return
        }
        let payload: [String: Any] = ["url": link ?? "", "text": text ?? "", "at": Date().timeIntervalSince1970]
        if let data = try? JSONSerialization.data(withJSONObject: payload) {
            try? data.write(to: dir.appendingPathComponent("share.json"), options: .atomic)
        }
        kaonaLog("partage : reçu \(link ?? text ?? "")")
        label.text = kaonaText("Ouverture de Kaolu…")
        openKaona()
        close(after: 0.4)
    }

    // A share extension cannot open its app directly: the responder chain
    // leads to the application, which opens Kaolu Player by its
    // own scheme (project.yml), kaona-player:// being Kaona Music's.
    private func openKaona() {
        guard let url = URL(string: "kaoluplayer://share") else { return }
        var r: UIResponder? = self
        while let cur = r {
            if let app = cur as? UIApplication {
                app.open(url, options: [:], completionHandler: nil)
                return
            }
            r = cur.next
        }
        kaonaLog("partage : Kaolu pas ouverte (ouvre-la, le titre t'attend)")
    }

    private func close(after seconds: Double) {
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            self?.extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        }
    }
}
