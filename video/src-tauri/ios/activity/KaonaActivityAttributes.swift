// Kaona Video : description d'une activité en direct (Dynamic Island, écran verrouillé).
// Ce fichier est compilé deux fois, dans l'appli et dans l'extension KaonaActivity : le type doit être
// identique des deux côtés (iOS les relie par son nom).
import ActivityKit
import Foundation

struct KaonaActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        /// Titre du film ou de l'épisode.
        var title: String
        /// Deuxième ligne : « Téléchargement hors ligne », « Sur la TV du salon »…
        var subtitle: String
        /// Avancement de 0 à 1 (téléchargement), ou -1 s'il n'y en a pas.
        var progress: Double
        /// Petit texte de droite : « 42 % », « 1,2 Go sur 4,8 Go »…
        var detail: String
        /// Lecture sur la TV : début et fin calculés, pour une barre qui avance seule. nil en pause.
        var playbackStart: Date?
        var playbackEnd: Date?
        /// Terminé (téléchargement fini, lecture arrêtée).
        var done: Bool
    }

    /// « download » ou « tv ».
    var kind: String
    /// Identifiant stable choisi par la page (un par téléchargement, un pour la TV).
    var key: String
}
