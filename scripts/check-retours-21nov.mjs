// Retours de Lucas sur l'iPhone, 21 nov. 2026 : l'écran « en cours » mène à ce qui joue (np-route.js), le style des
// boutons des pages (themes.js) et les icônes dessinées des menus du téléphone (sheet-glyphs.js). Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { playingFromRoute } from '../src/app/np-route.js';
import { BUTTON_STYLES, buttonStyleOf, createThemeManager } from '../src/app/themes.js';
import { GLYPH_ICONS } from '../src/app/sheet-glyphs.js';
import { iconPath } from '../src/app/icons.js';
import { STATIONS, stationTrack, stationCover } from '../src/app/live-radios.js';

export async function retours21novTests(test) {
    await test('« Lecture depuis … » mène à sa page : playlist à lui ou d’un serveur, album, mix, Titres likés ; rien pour le reste', () => {
        const lib = { playlists: [{ id: 'p1' }] };
        const q = (key) => ({ ctx: { key } });
        assert.equal(playingFromRoute(q('playlist:p1'), lib), '/playlist/p1');
        assert.equal(playingFromRoute(q('playlist:sub:nas:42'), lib), '/server-playlist/sub%3Anas%3A42');
        assert.equal(playingFromRoute(q('album:album:sub:a b'), lib), '/album/album%3Asub%3Aa%20b');
        assert.equal(playingFromRoute(q('mix:daily'), lib), '/mix/daily');
        assert.equal(playingFromRoute(q('liked'), lib), '/liked');
        assert.equal(playingFromRoute(q('live:fip'), lib), '/live', 'une radio : la page Radio');
        for (const k of ['search:abc', 'queue', 'mix:', 'playlist:', 'album:', '']) assert.equal(playingFromRoute(q(k), lib), null, k);
        assert.equal(playingFromRoute(null, lib), null);
        assert.equal(playingFromRoute(q('playlist:p1'), null), '/server-playlist/p1', 'sans bibliothèque : la page du serveur');
    });

    await test('style des boutons : trois façons, gardé et posé sur <html> ; une valeur inconnue revient à « sans contour »', async () => {
        assert.deepEqual(BUTTON_STYLES, ['plain', 'circle', 'square']);
        assert.equal(buttonStyleOf('square'), 'square');
        assert.equal(buttonStyleOf('rond'), 'plain');
        assert.equal(buttonStyleOf(undefined), 'plain');
        const kept = new Map();
        const db = { settings: { get: async (k, d) => (kept.has(k) ? kept.get(k) : d), set: async (k, v) => { kept.set(k, v); } } };
        const themes = createThemeManager({ db });
        await themes.load();
        assert.equal(themes.state().buttons, 'plain');
        await themes.setButtons('circle');
        assert.equal(kept.get('theme:buttons'), 'circle');
        assert.equal(themes.state().buttons, 'circle');
        await themes.setButtons('n’importe');
        assert.equal(themes.state().buttons, 'plain');
    });

    await test('radio en cours : la pochette du morceau ou le logo de la radio, au choix ; sans pochette donnée, le logo', () => {
        const st = STATIONS.find((s) => s.id === 'kexp') || STATIONS[0];
        const now = { title: 'Spa', artist: 'Anna Erhard', cover: 'https://img.example/spa.jpg' };
        assert.equal(stationTrack(st, { now }).cover, now.cover, 'par défaut : le morceau');
        assert.equal(stationTrack(st, { now, songArt: false }).cover, stationCover(st));
        assert.equal(stationTrack(st, { now: { ...now, cover: '' } }).cover, stationCover(st));
        assert.equal(stationTrack(st, { now, songArt: false }).title, 'Spa', 'le titre reste celui du morceau');
    });

    await test('menus du téléphone : chaque caractère d’icône a son dessin dans icons.js', () => {
        for (const [glyph, name] of Object.entries(GLYPH_ICONS)) assert.ok(iconPath(name), `${glyph} → ${name}`);
        for (const g of ['↳', '≡', '♫', '⧉', '✕', '⤴', '⌂']) assert.ok(GLYPH_ICONS[g], g);
    });
}
