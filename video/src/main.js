// Kaona Video Player entry point:
// 1. Detects Tauri Desktop (native libmpv Dolby Vision / HDR10) or Browser
// 2. Opens SQLite database (`kaona-video.db`)
// 3. Mounts the Kaona Video shell & Theater OSD

import './theme.css';
// The shared « Aura » buttons (theme-g.css, aura-g.css, aura-g.js, aura-bind.js), then the app's own touches.
import './app/theme-g.css';
import './app/aura-g.css';
import './app/aura-g.js';
import './app/aura-video.css';
import { setupAura } from './app/aura-bind.js';
import './app/share-video.css';
import './app/inbox-video.css';
// Le panneau des films des amis (app/friends-video.js) : importé ici, app.js étant aussi lu par les tests de node.
import './app/friends-video.css';
// Le tableau de bord de l'administrateur (app/admin-dash.js).
import './app/admin-dash.css';
// « Vidéos en ligne » (app/online-videos.js) : YouTube et Twitch par leurs lecteurs officiels.
import './app/online-videos.css';
import './app/atelier.css';
// La soirée film à deux (app/movie-night.js).
import './app/movie-night.css';
// L'avancement des demandes au lecteur réseau (app/request-progress.js).
import './app/request-progress.css';
// Le mode fluide, Smooth 60 i/s (app/smooth.js).
import './app/smooth.css';
import './app/swipe-video.css';
// La fiche (app/fiche-actions.js, app/format-logos.js) et la recherche (app/search-core.js).
import './app/fiche.css';
import './app/search-view.css';
// Masquer une rubrique de l'accueil (app/home-rows-hide.js).
import './app/home-rows-hide.css';
// Kaona Kit 1.3.0 (kaona-studio fiche de passation 35) : copié tel quel dans vendor/. Les sons d'abord, enveloppés tout de suite par
// app/kaona-gestes.js (seulement le j'aime et l'ajout, 0,5 au plus, jamais pendant une vidéo, Réglages › Sons), puis les gestes.
// Le bloc des réglages (kaona-sons-reglages.js) est chargé dans boot(), APRÈS installSounds() : il retient le KaonaSons
// qu'il trouve, et doit retenir la garde (ses sons d'essai suivent alors les règles du module).
import '../vendor/kaona-kit/1.3.0/kaona-sons.js';
import '../vendor/kaona-kit/1.3.0/kaona-sons-collections.js';
import '../vendor/kaona-kit/1.3.0/kaona-sons-textes.js';
import { installSounds } from './app/kaona-gestes.js';
import '../vendor/kaona-kit/1.3.0/kaona-motion.css';
import '../vendor/kaona-kit/1.3.0/kaona-sons-reglages.css';
import '../vendor/kaona-kit/1.3.0/kaona-motion.js';
import './app/kaona-kit.css';
import './app/light-video.css';
// Kaolu Player sur l'ordinateur : la barre partagée avec Musique, puis la feuille de Vidéo, par-dessus tout le reste.
import '../../player/sheet-bar.css';
import './app/sheet-video.css';
// Sur un téléphone : les Réglages (player/phone-set.js), les mêmes cartes que Musique.
import '../../player/phone-set.css';
import { detectPlatform } from './platform.js';
import { createApp } from './app/app.js';
import { applyTvViewport, detectTvPanel } from './app/tv.js';
import { installDragScroll } from './app/drag-scroll.js';
import { installScrollReveal } from './app/scroll-reveal.js';
import { startLang, L } from './app/i18n.js';
import { bootErrorView } from './app/boot-error.js';
import { installSelects } from './app/kaona-select.js';

async function boot() {
    // Les sons du kit derrière la garde du module Vidéo, avant le premier menu (app/kaona-gestes.js).
    installSounds();
    setupAura();
    await import('../vendor/kaona-kit/1.3.0/kaona-sons-reglages.js').catch((e) => console.error(e));
    // La langue (celle de Kaolu Player, sinon kaona:locale, sinon le système) avant le premier écran (app/i18n.js).
    await startLang().catch((e) => console.error(e));
    const platform = await detectPlatform();
    // La passerelle vers Kaolu Player (app/passerelle.js) : seulement dans l'appli Kaona Video publiée par
    // ses propres scripts (VITE_KAONA_PASSERELLE=1), jamais dans Kaolu Player (ni variable VITE_*, et
    // data-in-player). Avant l'appli : elle paraît même si l'appli ne démarre pas.
    if (import.meta.env.VITE_KAONA_PASSERELLE === '1' && document.documentElement.dataset.inPlayer !== '1') {
        import('./app/passerelle.js').then((m) => m.showPasserelle({ platform })).catch((e) => console.error(e));
    }
    if (platform.os) document.documentElement.classList.add('os-' + platform.os);
    // Dans un navigateur, la page commence sous sa barre d'adresse : pas de marge d'encoche à inventer (theme.css).
    if (platform.name === 'web') document.documentElement.classList.add('is-browser');
    if (platform.tv) {
        document.documentElement.classList.add('is-tv');
        // Box à 2 Go : les garde-fous du Kaona Kit (transitions et gestes coupés) valent aussi dans ce cadre, qui est
        // une page à part de Musique (c'est initKaonaKit de Musique qui pose cet attribut chez elle). 29 nov. 2026.
        if (!document.documentElement.dataset.perf) document.documentElement.dataset.perf = 'low';
        applyTvViewport();
        detectTvPanel();
    }
    // Android : les marges de l'écran (encoche, barre de navigation) en variables CSS.
    try {
        window.KaonaAndroidVideo?.requestInsets?.();
    } catch {
        /* rien */
    }
    // Les rangées horizontales défilent aussi en cliquant-glissant à la souris (pas sur la TV).
    if (!platform.tv) installDragScroll();
    // Les barres de défilement qui n'apparaissent qu'en défilant (theme.css ne s'en sert que dans Kaolu Player).
    if (!platform.tv) installScrollReveal();
    const db = await platform.openDb();

    const app = createApp({
        root: document.getElementById('kaona'),
        sidebar: document.getElementById('sidebar'),
        main: document.getElementById('app'),
        bar: document.getElementById('player-bar'),
        theater: document.getElementById('theater'),
        tabbar: document.getElementById('tabbar'),
        platform,
        db,
    });

    await app.init();
    // Les listes habillées par le menu en verre du kit (kaona-select.js ; jamais sur Google TV).
    installSelects();
    window.kaonaVideo = app;
}

boot().catch((err) => {
    console.error(err);
    const el = document.getElementById('app');
    if (el) el.replaceChildren(bootErrorView(err, { title: L('Kaolu n’a pas pu démarrer'), help: L('Rien n’a été effacé. Réessaie ; si cela recommence, redémarre l’appareil.'), retry: L('Réessayer'), details: L('Détails techniques') }));
});
