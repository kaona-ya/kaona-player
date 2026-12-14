// Les jaquettes de Jellyfin à la taille où elles sont dessinées (4 déc. 2026). Le navigateur choisit dans `srcset`
// (jellyfin.js posterSrcset : 240 à 1000 px) le plus petit palier qui couvre la largeur de la carte × la densité de
// l'écran ; il lui faut cette largeur, `sizes` :
// - Chromium 126 et plus (WebView2 de Windows, WebView d'Android) : `sizes="auto"`, il la lit lui-même ;
// - WebKit (iPhone, Mac, Linux) ne connaît pas `sizes="auto"` : la largeur de l'image est lue ici quand elle approche
//   de l'écran (la carte est alors en place), puis l'adresse est posée. Une image déjà dessinée est mesurée tout de
//   suite. Sans largeur lisible, l'adresse d'origine (600 px), comme avant.
// Une adresse qui n'est pas une image de Jellyfin (TMDB…) est posée telle quelle.

import { posterSrcset } from '../sources/jellyfin.js';

/** `sizes="auto"` existe-t-il ici ? Chromium 126 et plus. */
export function supportsAutoSizes(userAgent = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '') {
    const m = /Chrom(?:e|ium)\/(\d+)/.exec(userAgent);
    return !!m && Number(m[1]) >= 126;
}

/**
 * `setPosterSrc(img, url)` : pose l'adresse de la jaquette, à la bonne taille.
 * `autoSizes` : voir supportsAutoSizes ; `makeObserver(cb, opts)` : un IntersectionObserver (remplaçable pour les tests).
 */
export function createPosterSizer({
    autoSizes = supportsAutoSizes(),
    makeObserver = typeof IntersectionObserver === 'function' ? (cb, opts) => new IntersectionObserver(cb, opts) : null,
} = {}) {
    const waiting = new WeakMap(); // image → { url, set } en attente de sa largeur
    let observer = null;

    function plain(img, url) {
        img.removeAttribute('srcset');
        img.removeAttribute('sizes');
        img.setAttribute('src', url);
    }
    // La largeur dessinée de l'image (sa carte lui donne `width: 100%`), sinon celle de son cadre.
    function widthOf(img) {
        const own = img.getBoundingClientRect ? img.getBoundingClientRect().width : 0;
        if (own > 0) return own;
        const box = img.parentElement;
        return box && box.getBoundingClientRect ? box.getBoundingClientRect().width : 0;
    }
    function measured(img, url, set) {
        const w = widthOf(img);
        if (!(w > 0)) return plain(img, url);
        img.setAttribute('sizes', `${Math.ceil(w)}px`);
        img.setAttribute('srcset', set);
        img.setAttribute('src', url);
    }
    function watch(img) {
        if (!observer) {
            observer = makeObserver(
                (entries) => {
                    for (const e of entries) {
                        if (!e.isIntersecting) continue;
                        observer.unobserve(e.target);
                        const w = waiting.get(e.target);
                        waiting.delete(e.target);
                        if (w) measured(e.target, w.url, w.set);
                    }
                },
                // Un peu avant l'écran, comme `loading="lazy"` : la jaquette est là quand la carte arrive.
                { rootMargin: '800px 0px' }
            );
        }
        observer.observe(img);
    }

    return function setPosterSrc(img, url) {
        const set = posterSrcset(url);
        if (!set) {
            waiting.delete(img);
            return plain(img, url);
        }
        if (autoSizes) {
            img.setAttribute('sizes', 'auto');
            img.setAttribute('srcset', set);
            img.setAttribute('src', url);
            return;
        }
        // Déjà dans la page et dessinée (une jaquette remplacée) : mesurée tout de suite.
        if (img.isConnected && widthOf(img) > 0) {
            waiting.delete(img);
            return measured(img, url, set);
        }
        if (!makeObserver) return plain(img, url);
        const already = waiting.has(img);
        waiting.set(img, { url, set });
        if (!already) watch(img);
    };
}
