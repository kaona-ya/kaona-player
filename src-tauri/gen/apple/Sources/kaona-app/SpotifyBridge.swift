// Kaona drives the iPhone's Spotify app (Premium): Kaona's own player never
// plays Spotify's audio. The page (src/app/spotify-app.js) drives the app with
// the Web API while it runs; when it does not, the page sends
// { type: "spotify-wake", clientId, uri } (WidgetBridge.swift) and this wakes
// it with the official SDK (SpotifyiOS, App Remote): Spotify opens, starts
// the song and comes back to Kaona by the redirect URL, which must be among
// the Redirect URIs of Kaona's app on developer.spotify.com. Spotify then
// plays on in the background and on the lock screen.

import Foundation
import SpotifyiOS

final class KaonaSpotify {
    static let shared = KaonaSpotify()
    // Kaona Player's scheme (project.yml; kaona-player:// is Kaona Music's). Not
    // used while the app switch is off (spotify-app.js, `switchApp`).
    static let redirect = URL(string: "kaonaplayer://spotify-callback")!

    // Kept: the SDK answers after the app switch.
    private var remote: SPTAppRemote?

    func wake(clientId: String, uri: String) {
        // The SDK opens Spotify: the main thread, the app in front.
        DispatchQueue.main.async {
            let conf = SPTConfiguration(clientID: clientId, redirectURL: KaonaSpotify.redirect)
            let r = SPTAppRemote(configuration: conf, logLevel: .error)
            self.remote = r
            r.authorizeAndPlayURI(uri, asRadio: false, additionalScopes: nil) { installed in
                kaonaLog(installed ? "spotify: réveil de l'app sur \(uri)" : "spotify: l'app Spotify n'est pas installée")
            }
        }
    }
}
