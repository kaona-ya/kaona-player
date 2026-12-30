// Le banc des gestes 1.2.0 et 1.3.0 du module Vidéo : les mêmes fonctions que l'appli (kaona-gestes.js, towatch-video.js).
import '/vendor/kaona-kit/1.3.0/kaona-sons.js';
import '/vendor/kaona-kit/1.3.0/kaona-sons-collections.js';
import '/vendor/kaona-kit/1.3.0/kaona-sons-textes.js';
import * as kg from '/src/app/kaona-gestes.js';
import '/vendor/kaona-kit/1.3.0/kaona-motion.js';
import { toWatchButton, toWatchSection } from '/src/app/towatch-video.js';

// ?tv : Google TV (html.is-tv) ; ?rtl : l'arabe, de droite à gauche ; ?phone : un téléphone Android.
const qs = new URLSearchParams(location.search);
if (qs.has('tv')) document.documentElement.classList.add('is-tv');
if (qs.has('rtl')) { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; }
if (qs.has('phone')) document.documentElement.classList.add('os-android');
kg.installSounds();
const gated = globalThis.KaonaSons;
const j = gated.jouer;
window.__played = [];
gated.jouer = (id, o) => { const r = j(id, o); window.__played.push(id + ':' + r); return r; };
window.__playing = false;
kg.setPlaybackProbe(() => window.__playing);
window.kg = kg;
// 1.3.0 : le bloc des réglages des sons, chargé APRÈS la garde (comme main.js) ; chaque passage part sons allumés.
if (!qs.has('keep')) { localStorage.removeItem('kaona:sons'); localStorage.removeItem('kaona:sons:off'); }
await import('/vendor/kaona-kit/1.3.0/kaona-sons-reglages.js');
kg.soundsBlock(document.getElementById('sounds'), {
    tv: qs.has('tv'),
    mobile: qs.has('phone'),
    labels: { title: 'Interface sounds', desc: 'A soft sound when you add a favourite. Never during a video.', types: 'Sound types',
        groups: { hover: 'Hover (mouse over)', click: 'Clicks', toggles: 'Switches on / off', notify: 'Notifications and messages', feedback: 'Done, copy, cancel, error', windows: 'Windows, drops, capture' } },
});

const $ = (id) => document.getElementById(id);
// Le cœur (app.js toggleFavorite)
let fav = false;
$('fav').addEventListener('click', (e) => { fav = !fav; e.currentTarget.classList.toggle('is-on', fav); kg.likeGesture(e.currentTarget, fav); });
// « À voir »
const items = [{ kind: 'film', tmdbId: 1, title: 'Dune' }, { kind: 'film', tmdbId: 2, title: 'Arrival' }, { kind: 'film', tmdbId: 3, title: 'Heat' }];
const kaona = {
    isSignedIn: () => true,
    toWatch: async () => ({ items: items.slice() }),
    putToWatch: async (kind, tmdbId, o) => { items.push({ kind, tmdbId, title: o.title }); return {}; },
    removeToWatch: async (kind, tmdbId) => { const i = items.findIndex((x) => x.kind === kind && x.tmdbId === tmdbId); if (i >= 0) items.splice(i, 1); window.__removed = (window.__removed || 0) + 1; return {}; },
};
$('towatch-slot').append(toWatchButton({ kaona, kind: 'film', tmdbId: 9, title: 'Blade Runner', toast: () => {} }));
$('towatch-list').append(toWatchSection({ kaona, go: () => {} }));
// Lecture / pause (app.js : icône, pause appuyée en mouvement, reprise d'un coup)
const pp = $('osd-play-btn');
pp.append(kg.playPauseIcon(true));
let paused = false;
pp.addEventListener('click', () => { paused = !paused; kg.playPauseGesture(pp, !paused, { animate: paused }); });
let vol = 50;
$('vol-up').addEventListener('click', () => { vol = Math.min(130, vol + 5); kg.volumeHud(vol, 'Volume ' + vol + ' %'); });
// Recherche (app.js runSearch)
const titles = ['Dune', 'Dune : deuxième partie', 'Drive', 'Détective Dee', 'Le Désert des Tartares'];
$('q').addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    const grid = document.createElement('div');
    grid.className = 'poster-grid';
    for (const t of titles.filter((x) => kg && x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q.normalize('NFD').replace(/[\u0300-\u036f]/g, '')))) {
        const c = document.createElement('div'); c.className = 'poster-card'; c.dataset.tvKey = 'card:' + t;
        const tt = document.createElement('div'); tt.className = 'poster-card__title'; tt.textContent = t; c.append(tt); grid.append(c);
    }
    $('slot').replaceChildren(grid);
    kg.searchResults($('slot'), grid, q);
});
// Tout / Films / Séries (app.js pickType)
$('seg').addEventListener('click', (e) => {
    const btn = e.target.closest('.kv-seg__b'); if (!btn) return;
    const before = $('seg').querySelector('.kv-seg__b.is-on');
    for (const b of $('seg').querySelectorAll('.kv-seg__b')) { b.classList.toggle('is-on', b === btn); b.setAttribute('aria-checked', String(b === btn)); }
    kg.pillTo($('seg'), btn, { from: before });
});
// Saisons (app.js loadEpisodes)
$('seasons').addEventListener('click', (e) => {
    const chip = e.target.closest('.kv-chip'); if (!chip) return;
    const before = $('seasons').querySelector('.btn--primary');
    if (before === chip) return;
    const dir = Number(chip.dataset.s) < Number(before.dataset.s) ? -1 : 1;
    kg.pillTo($('seasons'), chip, { from: before });
    for (const c of $('seasons').children) if (c.classList.contains('kv-chip')) c.classList.toggle('btn--primary', c === chip);
    kg.slideTo($('episodes'), () => { $('episodes').replaceChildren(...[1, 2].map((n) => { const d = document.createElement('div'); d.className = 'ep'; d.textContent = `S${chip.dataset.s} E${n}`; return d; })); }, dir);
});
// L'accent (Réglages › Apparence) : l'onde de la nouvelle couleur
document.getElementById('accent').addEventListener('click', (e) => kg.accentWave(e.currentTarget, '#1fb6a6', () => { window.__accent = '#1fb6a6'; document.documentElement.style.setProperty('--k-accent', '#1fb6a6'); }));
// L'interrupteur (app.js withToggle)
kg.enhanceToggle($('cb'));
// Demander (app.js handleRequest) : réussite, puis échec
$('ask').addEventListener('click', (e) => { const c = kg.confirmButton(e.currentTarget, { label: 'Envoi au NAS…', doneLabel: 'Demandé', hold: 900 }); setTimeout(() => c.done(), 400); });
$('ask-fail').addEventListener('click', (e) => { const c = kg.confirmButton(e.currentTarget, { label: 'Envoi au NAS…' }); setTimeout(() => c.fail(), 400); });
window.__ready = true;
