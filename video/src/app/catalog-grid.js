// Les grilles du catalogue (Films, Séries, Animés, Documentaires, bibliothèques) dessinées par morceaux : les
// premières cartes tout de suite, la suite quand la page a la main libre. Mesuré le 4 déc. 2026 dans un Chrome sans
// tête avec le catalogue de Lucas (2 246 films) : les 2 246 cartes d'un coup figeaient la page 0,6 à 1 s (une tâche
// de 270 à 520 ms) ; l'écran n'en montre qu'une cinquantaine.

export const GRID_FIRST = 120;
export const GRID_STEP = 200;

const idle = (fn) =>
    typeof requestIdleCallback === 'function' ? requestIdleCallback(fn, { timeout: 100 }) : setTimeout(fn, 16);

/**
 * Ajoute à `container` une carte `make(item, index)` par titre de `list` : les `first` premières tout de suite, puis
 * `step` par morceau. S'arrête seule si `container` quitte la page. Rend une fonction qui arrête la suite (une grille
 * redessinée par un tri ou un filtre arrête l'ancienne).
 */
export function appendInChunks(container, list, make, { first = GRID_FIRST, step = GRID_STEP, schedule = idle, onDone = null } = {}) {
    let i = 0;
    let stopped = false;
    const add = (n) => {
        const end = Math.min(list.length, i + n);
        const cards = [];
        for (; i < end; i++) cards.push(make(list[i], i));
        container.append(...cards);
    };
    add(first);
    const more = () => {
        if (stopped || container.isConnected === false) return;
        add(step);
        if (i < list.length) schedule(more);
        else if (onDone) onDone();
    };
    if (i < list.length) schedule(more);
    else if (onDone) onDone();
    return () => {
        stopped = true;
    };
}
