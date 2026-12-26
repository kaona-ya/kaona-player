// Le panneau « Signal et diagnostic » : une taille d'image, une fréquence d'écran ou une luminosité qui ne
// sont pas mesurées ne sont pas annoncées. Importé par check.mjs.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { frameSize, sizeLabel, hzPart, hdrOnText, screenLine, factsLine, signalRows } from '../src/app/signal-facts.js';
import { createWebPlatform } from '../src/hosts/host-web.js';
import { deviceSections } from '../src/app/device.js';
import { TABLES, loadAllLangs } from '../src/app/i18n.js';

export async function signalFactsTests() {
    assert.deepEqual(frameSize(null), { width: 0, height: 0 });
    assert.deepEqual(frameSize({ videoWidth: 0, videoHeight: 0 }), { width: 0, height: 0 });
    assert.deepEqual(frameSize({ videoWidth: 640, videoHeight: 360 }), { width: 640, height: 360 });
    assert.equal(sizeLabel(640, 360), '640×360');
    assert.equal(sizeLabel(0, 0), '—');
    assert.equal(sizeLabel(undefined, undefined), '—');
    assert.equal(hzPart(120), ' · 120 Hz');
    assert.equal(hzPart(0), '');
    assert.equal(hzPart(undefined), '');
    // L'écran dit ce qu'il est ; ce qu'il ne dit pas n'est pas écrit, et le film n'en décide pas.
    assert.equal(hdrOnText({ bitsPerChannel: 10, refreshHz: 119.88 }), 'Écran en HDR (10 bits · 119.88 Hz)');
    assert.equal(hdrOnText({ bitsPerChannel: 0, refreshHz: 0 }), 'Écran en HDR');
    const unknown = { supported: false, enabled: false, bitsPerChannel: 0, refreshHz: 0 };
    assert.equal(screenLine({ display: unknown, dropped: 3 }), '— · Images perdues : 3');
    assert.equal(screenLine({ display: { ...unknown, refreshHz: 60 } }), '60 Hz · Images perdues : 0');
    assert.equal(screenLine({ display: { supported: true, enabled: false, bitsPerChannel: 8, refreshHz: 60 } }), 'SDR · 8 bits · 60 Hz · Images perdues : 0');
    assert.equal(screenLine({ display: { supported: true, enabled: true, bitsPerChannel: 10, refreshHz: 120 } }), 'HDR de Windows activé · 10 bits · 120 Hz · Images perdues : 0');
    assert.equal(screenLine({ display: { modeLabel: 'HDR10 HDMI (10 bits)', refreshHz: 24, outputMode: '2160p' }, android: true }), 'HDR10 HDMI (10 bits) · 24 Hz (2160p) · Images perdues : 0');
    assert.equal(factsLine([['Matrice', 'bt.709'], ['Primaires', ''], ['Gamma', 'bt.1886']]), 'Matrice : bt.709 · Gamma : bt.1886');
    assert.equal(factsLine([['', ''], ['Décodeur', undefined]]), '—');
    await signalRowsTests();
    // « Cet appareil » : sur un Mac, le HDR est celui que dit la page, pas « activé » d'office.
    const screenRows = (displayHdr) => Object.fromEntries(deviceSections({ mpv: { available: true }, displayHdr, screen: { width: 1512, height: 982, dpr: 2, hdr: false } }).find((s) => s.title === 'Écran').rows);
    assert.deepEqual(screenRows(unknown), { 'Définition': '3024 × 1964', HDR: 'non' });
    assert.deepEqual(screenRows({ supported: true, enabled: true, bitsPerChannel: 10, refreshHz: 120 }), { 'Définition': '3024 × 1964', HDR: 'pris en charge, activé', Couleurs: '10 bits par couleur', 'Fréquence': '120 Hz' });
    // Le navigateur ne donne pas la fréquence de l'écran.
    const screen = await createWebPlatform(null).mpvDisplayHdr();
    assert.ok(!screen.refreshHz, 'aucune fréquence inventée');
    const app = readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(!/st\.width \|\| \d|st\.height \|\| \d|refreshHz \|\| \d|refreshHz: [1-9]/.test(app), 'aucune valeur par défaut présentée comme mesurée');
    const facts = readFileSync(new URL('../src/app/signal-facts.js', import.meta.url), 'utf8');
    for (const src of [app, facts]) assert.ok(!/st\.(videoCodec|videoFormat|hwdec|colormatrix|primaries|gamma) \|\| '/.test(src), 'aucun format d’image supposé');
    // Le natif : une fréquence d'écran vient de l'écran, jamais du code. (Dans Kaona Player, le téléphone aussi.)
    const player = new URL('../../src-tauri/src/', import.meta.url);
    const natives = [new URL('../src-tauri/src/mpv.rs', import.meta.url), ...['video.rs', 'linux_render.rs'].map((f) => new URL(f, player))].filter((u) => existsSync(u));
    for (const file of natives) {
        const src = readFileSync(file, 'utf8');
        const found = [...src.matchAll(/(?:refresh_hz: |"refreshHz": |=> )(\d+\.\d+),/g)].map((m) => Number(m[1]));
        assert.ok(!found.some((n) => n >= 24 && n <= 240), `${file.pathname.split('/').pop()} : aucune fréquence écrite en dur (${found})`);
    }
}

// Les lignes du panneau : les mêmes en français, et tout dans la langue montrée.
async function signalRowsTests() {
    const box = signalRows({
        renderer: 'android',
        st: { videoCodec: 'hevc', width: 3840, height: 2160, fps: 23.976, renderedFps: 23.9, videoBitrate: 0, sigPeak: 4.93, hwdec: 'c2.dv', load: { cpu: 12, app: 5, freq: 80, freqMhz: 1800, memFree: 700, memTotal: 2000 }, bufferSec: 12.34, droppedFrames: 2, tracks: [{ trackType: 'audio', selected: true, codec: 'truehd', channels: 8 }] },
        session: { playMethod: 'Transcode', dvProfile: 'P7', isDolbyVision: true, hasHdr10Plus: true },
        display: { modeLabel: 'Dolby Vision HDMI actif (12 bits)', refreshHz: 24, outputMode: '2160p' },
        videoFps: 23.976, shownFps: 23.9, kept: { dolbyVision: false, hdr10Plus: true },
    });
    const pc = signalRows({
        renderer: 'mpv',
        st: { vo: 'gpu-next', videoCodec: 'av1', width: 1920, height: 1080, videoBitrate: 8_000_000, videoFormat: 'p010', hwdec: 'nvdec', colormatrix: 'bt.2020-ncl', primaries: 'bt.2020', gamma: 'pq', hdrType: 'HDR10', load: {}, tracks: [] },
        session: {}, display: { enabled: true, bitsPerChannel: 10, refreshHz: 120 }, videoFps: 24, toneMapping: 'Équilibrée', targetPeak: 'auto',
    });
    assert.deepEqual(box, [
        ['Rendu', 'Media3 ExoPlayer · SurfaceView HDR matériel'],
        ['Flux Vidéo', 'HEVC · 3840×2160 @ 23.976 fps · rendu : 23.90 fps (Transcodage)'],
        ['Format Pixel', 'Décodeur : c2.dv'],
        ['Signal HDR / DV', 'Dolby Vision P7 · Pic : 1001 nits'],
        ['Métadonnées HDR', 'Dolby Vision retiré (image HDR10 dessous) · HDR10+ gardé'],
        ['Colorimétrie', '—'],
        ['Conversion HDR', 'Pass-through HDMI matériel direct vers le téléviseur (sans conversion)'],
        ['Écran / Sortie HDMI', 'Dolby Vision HDMI actif (12 bits) · 24 Hz (2160p) · Images perdues : 2'],
        ['Audio', 'TRUEHD · 8 canaux'],
        ['Charge de la box', 'Processeur 12 % · Kaona 5 % · fréquence 80 % (1800 MHz) · mémoire 700 / 2000 Mo libres'],
        ['Réserve', '12.3 s de vidéo chargée d’avance · Images perdues : 2'],
        ['Sous-titres', 'Désactivés'],
    ]);
    assert.deepEqual(pc.slice(1, 7), [
        ['Flux Vidéo', 'AV1 · 1920×1080 @ 24.000 fps (8.0 Mbit/s)'],
        ['Format Pixel', 'p010 · Décodeur : nvdec'],
        ['Signal HDR / DV', 'HDR10'],
        ['Colorimétrie', 'Matrice : bt.2020-ncl · Primaires : bt.2020 · Gamma : pq'],
        ['Conversion HDR', 'Équilibrée · luminosité max : automatique'],
        ['Écran / Sortie HDMI', 'HDR de Windows activé · 10 bits · 120 Hz · Images perdues : 0'],
    ]);
    assert.ok(!signalRows({ session: {} }).some(([k]) => k === 'Conversion HDR'), 'navigateur : rien n’est converti');

    await loadAllLangs();
    for (const lang of Object.keys(TABLES).filter((l) => l !== 'fr')) {
        const missing = new Set();
        const say = (key, vars = {}) => {
            if (/[a-zà-ÿ]{3}/i.test(key) && !(key in TABLES[lang]) && !/^(Dolby Vision|HDR10\+?|HLG) HDMI \(|^SDR/.test(key)) missing.add(key);
            return String(TABLES[lang][key] ?? key).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
        };
        const all = [
            ...signalRows({ renderer: 'android', st: { load: { cpu: 1, app: 2, freq: 3, freqMhz: 4, memFree: 5, memTotal: 6 }, bufferSec: 1, sigPeak: 1, hwdec: 'x', colormatrix: 'x', primaries: 'x', gamma: 'x', tracks: [{ trackType: 'audio', selected: true, codec: 'aac', channels: 2 }] }, session: { playMethod: 'Transcode', dvProfile: 'P5' }, display: { modeLabel: 'HDR10 HDMI actif (10 bits)' }, videoFps: 24, shownFps: 24, kept: { dolbyVision: true, hdr10Plus: false }, say }),
            ...signalRows({ renderer: 'android', st: { load: {} }, session: { dvProfile: 'P7', isDolbyVision: true, hasHdr10Plus: true }, display: { modeLabel: 'Dolby Vision HDMI actif (12 bits)' }, kept: { dolbyVision: false, hdr10Plus: true }, say }),
            ...signalRows({ renderer: 'mpv', session: { isDolbyVision: true, hasHdr10Plus: true }, display: { enabled: true, bitsPerChannel: 10 }, toneMapping: 'Naturelle (recommandée)', targetPeak: 400, kept: { dolbyVision: true, hdr10Plus: false }, say }),
            ...signalRows({ renderer: 'mpv', toneMapping: 'Dynamique, scène par scène', targetPeak: 'auto', say }),
            ...signalRows({ session: {}, say }),
        ];
        for (const key of ['Signal et diagnostic (touche I)', 'Signal et diagnostic', 'Masquer Signal et diagnostic', 'touche I', 'Glisser pour déplacer', 'Fermer (I)', 'Écran en HDR']) say(key);
        assert.deepEqual([...missing], [], `${lang} : des mots du panneau restent en français ou en anglais`);
        assert.doesNotMatch(all.flat().join(' | '), /luminosité|chargée|perdues|gardé|retiré|processeur |fréquence|mémoire|matériel|intégré|Transcodage|actif \(|Désactivés| : /, lang);
    }
}
