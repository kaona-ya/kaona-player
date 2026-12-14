// Un bouton de la barre du lecteur ne doit pas être remplacé entre l'appui et le relâchement (Lucas, 24 nov. :
// le bouton « 60 » ne s'ouvrait pas toujours). renderTheater() refait toute la barre ; si ça tombe pendant qu'on
// appuie, le navigateur ne voit plus le même élément à l'appui et au relâchement, et le clic est perdu.
// Ici : tant qu'un bouton est tenu, le redessin est mis de côté, puis refait une fois, juste après le clic.
//
// deps : { flush() (le redessin différé), setTimer/clearTimer (les minuteurs, pour les tests), maxMs (garde-fou :
// un relâchement jamais vu ne bloque pas le lecteur plus longtemps) }.

export function createPressGuard({ flush, setTimer = setTimeout, clearTimer = clearTimeout, maxMs = 1500 } = {}) {
    let held = false;
    let pending = false;
    let failsafe = null;

    function release() {
        if (!held) return;
        held = false;
        clearTimer(failsafe);
        failsafe = null;
        if (pending) {
            pending = false;
            // Après l'événement « click », qui suit tout de suite le relâchement.
            setTimer(() => flush(), 0);
        }
    }

    return {
        /** Un appui commence : `onButton` dit si c'est sur un bouton de la barre. */
        down(onButton) {
            if (!onButton) return;
            held = true;
            clearTimer(failsafe);
            failsafe = setTimer(release, maxMs);
        },
        up: release,
        /** À appeler au début du redessin : vrai s'il faut le remettre à plus tard. */
        defer() {
            if (!held) return false;
            pending = true;
            return true;
        },
        isHeld: () => held,
    };
}
