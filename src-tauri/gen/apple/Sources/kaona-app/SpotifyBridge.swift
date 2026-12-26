// Kaona drives the iPhone's Spotify app (Premium): Kaona's own player never
// plays Spotify's audio. The page (src/app/spotify-app.js) drives the app with
// the Web API while it runs; when it does not, the page sends
// { type: "spotify-wake", clientId, uri } (WidgetBridge.swift) and this wakes
// it with the official SDK (SpotifyiOS, App Remote): Spotify opens, starts
// the song and comes back to Kaona by the redirect URL, which must be among
// the Redirect URIs of Kaona's app on developer.spotify.com. Spotify then
// plays on in the background and on the lock screen.
//
// The App Remote's link (src/hosts/spotify-remote.js says the messages):
// { type: "spotify-remote", id, op, … } from the page,
// answers and Spotify's pushed state back by window.__kaonaSpotify. The link
// is made with kaona-api's token (scope app-remote-control), passed by the
// page each time and kept only by the SDK: never logged, never written. It
// needs Spotify running (and playing: iOS suspends it otherwise), and is cut
// when Kaona goes to the background (the SDK's advice); the page links again
// once in front, and uses the Web API meanwhile.
//
// Each state carries `at`, the time it was read here (ms since 1970, the
// page's Date.now() clock): the page counts the song on from that moment,
// not from the moment its script ran.

import AVFoundation
import Foundation
import UIKit
import SpotifyiOS

final class KaonaSpotify: NSObject {
    static let shared = KaonaSpotify()
    // Kaona Player's scheme (project.yml; kaona-player:// is Kaona Music's). Not
    // used while the app switch is off (spotify-app.js, `switchApp`).
    static let redirect = URL(string: "kaonaplayer://spotify-callback")!

    // Kept: the SDK answers after the app switch.
    private var remote: SPTAppRemote?
    // The time of the last wake: Spotify then stays alive while it plays, so a wake asked again within this
    // window (the page asks one per song) is ignored instead of switching to Spotify once more.
    private var wokenAt: Date?
    private static let wakeWindow: TimeInterval = 10

    // The page's link: its App Remote, the connect request it answers, the last cover sent.
    private var link: SPTAppRemote?
    private var connectId: String?
    private var cover: (uri: String, data: String)?
    private var watching = false

    private override init() { super.init() }

    func wake(clientId: String, uri: String) {
        // The SDK opens Spotify: the main thread, the app in front.
        DispatchQueue.main.async {
            if let at = self.wokenAt, Date().timeIntervalSince(at) < KaonaSpotify.wakeWindow {
                kaonaLog("spotify: réveil déjà fait, ignoré")
                return
            }
            self.wokenAt = Date()
            let conf = SPTConfiguration(clientID: clientId, redirectURL: KaonaSpotify.redirect)
            let r = SPTAppRemote(configuration: conf, logLevel: .error)
            self.remote = r
            r.authorizeAndPlayURI(uri, asRadio: false, additionalScopes: nil) { installed in
                if !installed { self.wokenAt = nil }
                self.push(["event": "wake", "installed": installed])
                kaonaLog(installed ? "spotify: réveil de l'app sur \(uri)" : "spotify: l'app Spotify n'est pas installée")
            }
        }
    }

    // ----- the App Remote's link ------------------------------------------------------
    /// A message of the page (WidgetBridge.swift); the SDK wants the main thread.
    func remoteMessage(_ msg: [String: Any]) {
        DispatchQueue.main.async { self.handle(msg) }
    }

    private func handle(_ msg: [String: Any]) {
        let id = msg["id"] as? String ?? ""
        let op = msg["op"] as? String ?? ""
        watchBackground()
        if op == "connect" {
            let clientId = msg["clientId"] as? String ?? ""
            let token = msg["token"] as? String ?? ""
            guard !clientId.isEmpty, !token.isEmpty else { return answer(id, error: "identifiant ou jeton absent") }
            if let r = link, r.isConnected { return answer(id) }
            let conf = SPTConfiguration(clientID: clientId, redirectURL: KaonaSpotify.redirect)
            let r = SPTAppRemote(configuration: conf, logLevel: .error)
            r.connectionParameters.accessToken = token
            r.delegate = self
            link = r
            connectId = id
            r.connect()
            return
        }
        if op == "disconnect" {
            link?.disconnect()
            return answer(id)
        }
        guard let r = link, r.isConnected, let api = r.playerAPI else { return answer(id, error: "pas relié") }
        let done: SPTAppRemoteCallback = { [weak self] _, error in self?.answer(id, error: error?.localizedDescription) }
        let uri = msg["uri"] as? String ?? ""
        switch op {
        case "resume": api.resume(done)
        case "pause": api.pause(done)
        case "next": api.skip(toNext: done)
        case "prev": api.skip(toPrevious: done)
        case "seek": api.seek(toPosition: (msg["ms"] as? NSNumber)?.intValue ?? 0, callback: done)
        case "shuffle": api.setShuffle(msg["value"] as? Bool ?? false, callback: done)
        case "repeat":
            let m = msg["mode"] as? String ?? "off"
            api.setRepeatMode(m == "track" ? .track : m == "context" ? .context : .off, callback: done)
        case "play":
            guard uri.hasPrefix("spotify:") else { return answer(id, error: "adresse Spotify attendue") }
            api.play(uri, callback: done)
        case "enqueue":
            guard uri.hasPrefix("spotify:track:") else { return answer(id, error: "titre Spotify attendu") }
            api.enqueueTrackUri(uri, callback: done)
        case "state":
            api.getPlayerState { [weak self] result, error in
                guard let self = self else { return }
                if let s = result as? SPTAppRemotePlayerState { self.answer(id, state: self.json(s)) }
                else { self.answer(id, error: error?.localizedDescription ?? "pas d'état") }
            }
        default: answer(id, error: "opération inconnue : \(op)")
        }
    }

    /// The SDK's advice: the link goes when Kaona leaves the front, so Spotify may let its stream go.
    private func watchBackground() {
        if watching { return }
        watching = true
        NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            guard let r = self?.link, r.isConnected else { return }
            r.disconnect()
        }
    }

    private func json(_ s: SPTAppRemotePlayerState) -> [String: Any] {
        let t = s.track
        var out: [String: Any] = [
            "uri": t.uri, "name": t.name, "artist": t.artist.name, "album": t.album.name,
            "durationMs": Int(t.duration), "positionMs": s.playbackPosition, "paused": s.isPaused,
            "shuffle": s.playbackOptions.isShuffling,
            "repeat": s.playbackOptions.repeatMode == .track ? "track" : s.playbackOptions.repeatMode == .context ? "context" : "off",
            "contextUri": s.contextURI.absoluteString, "contextTitle": s.contextTitle, "saved": t.isSaved,
        ]
        out["at"] = Int((Date().timeIntervalSince1970 * 1000).rounded())
        // Spotify can say it plays while nothing is heard here: does another app sound on this phone? For the log.
        out["otherAudio"] = AVAudioSession.sharedInstance().isOtherAudioPlaying
        if let c = cover, c.uri == t.uri { out["cover"] = c.data }
        return out
    }

    /// The song's cover, once per song: the App Remote gives an image, not an address (a small JPEG in data:).
    private func fetchCover(_ s: SPTAppRemotePlayerState) {
        let uri = s.track.uri
        if cover?.uri == uri { return }
        cover = (uri, "")
        link?.imageAPI?.fetchImage(forItem: s.track, with: CGSize(width: 300, height: 300)) { [weak self] result, _ in
            guard let self = self, let img = result as? UIImage, let jpg = img.jpegData(compressionQuality: 0.8) else { return }
            self.cover = (uri, "data:image/jpeg;base64," + jpg.base64EncodedString())
            // Pushed again with its cover, if still the song.
            self.link?.playerAPI?.getPlayerState { result, _ in
                if let st = result as? SPTAppRemotePlayerState, st.track.uri == uri { self.push(["event": "state", "state": self.json(st)]) }
            }
        }
    }

    private func answer(_ id: String, error: String? = nil, state: [String: Any]? = nil) {
        if id.isEmpty { return }
        var m: [String: Any] = ["id": id, "ok": error == nil]
        if let e = error { m["error"] = e }
        if let s = state { m["state"] = s }
        push(m)
    }

    private func push(_ m: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: m), let text = String(data: data, encoding: .utf8) else { return }
        KaonaAudio.shared.page("window.__kaonaSpotify && window.__kaonaSpotify(\(text))")
    }
}

extension KaonaSpotify: SPTAppRemoteDelegate, SPTAppRemotePlayerStateDelegate {
    func appRemoteDidEstablishConnection(_ appRemote: SPTAppRemote) {
        kaonaLog("spotify: App Remote relié")
        appRemote.playerAPI?.delegate = self
        appRemote.playerAPI?.subscribe(toPlayerState: { _, error in
            if let e = error { kaonaLog("spotify: abonnement à l'état refusé (\(e.localizedDescription))") }
        })
        if let id = connectId { connectId = nil; answer(id) }
        push(["event": "link", "connected": true])
    }

    func appRemote(_ appRemote: SPTAppRemote, didFailConnectionAttemptWithError error: Error?) {
        // An older link's failure: not the request now waiting.
        guard link === appRemote else { return }
        let why = error?.localizedDescription ?? "refusé"
        kaonaLog("spotify: App Remote pas relié (\(why))")
        if let id = connectId { connectId = nil; answer(id, error: why) }
        link = nil
    }

    func appRemote(_ appRemote: SPTAppRemote, didDisconnectWithError error: Error?) {
        kaonaLog("spotify: App Remote délié" + (error.map { " (\($0.localizedDescription))" } ?? ""))
        if link === appRemote { link = nil }
        var m: [String: Any] = ["event": "link", "connected": false]
        if let e = error { m["error"] = e.localizedDescription }
        push(m)
    }

    func playerStateDidChange(_ playerState: SPTAppRemotePlayerState) {
        push(["event": "state", "state": json(playerState)])
        fetchCover(playerState)
    }
}
