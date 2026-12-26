// Un film que le lecteur du PC (mpv) n'a pas pu ouvrir, ou qu'il a dû lâcher : fichier abîmé, déplacé, serveur
// injoignable. mpv ne lève pas d'erreur, il revient au repos sans fichier (« idle-active ») : l'image restait noire,
// le compteur à zéro. Pendant un chargement, même lent, il n'est pas au repos ; entre deux fichiers, il l'est un
// instant : d'où plusieurs lectures de suite.

export const IDLE_READS = 4; // à une lecture toutes les 400 ms

/** Un film à la fois. `see(film, état)` : vrai une seule fois, quand le lecteur est resté au repos. */
export function openFailureWatch(reads = IDLE_READS) {
    let film = null;
    let url = '';
    let n = 0;
    let said = false;
    return {
        /** Le film est redemandé (« Réessayer ») : un échec plus court que l'écart entre deux lectures se dit aussi. */
        again() {
            n = 0;
            said = false;
        },
        see(s, st) {
            // Un autre film, ou le même relancé à une autre adresse.
            if (s !== film || String((s && s.streamUrl) || '') !== url) {
                film = s;
                url = String((s && s.streamUrl) || '');
                n = 0;
                said = false;
            }
            if (!st || st.idle !== true) {
                n = 0;
                if (st && st.idle === false) said = false;
                return false;
            }
            n += 1;
            if (said || n < reads) return false;
            said = true;
            return true;
        },
    };
}
