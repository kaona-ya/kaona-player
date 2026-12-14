// Les barres de défilement qui ne se montrent que pendant qu'on fait défiler (Lucas, 20 nov., dans Kaona
// Player) : la classe .k-scrolling sur ce qui défile, retirée `delay` ms après le dernier mouvement ; theme.css
// rend le curseur de la barre visible tant qu'elle est là. Un seul écouteur, en capture (le défilement ne
// remonte pas d'un élément à l'autre).

export function installScrollReveal({ doc = document, delay = 900 } = {}) {
    const timers = new Map();
    const onScroll = (e) => {
        let el = e.target;
        // La page elle-même : sa barre est celle de <html>.
        if (!el || el === doc || el === doc.documentElement || el === doc.body) el = doc.scrollingElement || doc.documentElement;
        if (!el || !el.classList) return;
        el.classList.add('k-scrolling');
        clearTimeout(timers.get(el));
        timers.set(
            el,
            setTimeout(() => {
                el.classList.remove('k-scrolling');
                timers.delete(el);
            }, delay)
        );
    };
    doc.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => doc.removeEventListener('scroll', onScroll, { capture: true });
}
