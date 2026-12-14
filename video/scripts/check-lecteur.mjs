// Tests du confort du lecteur (sans Tauri, sans page) : la barre de lecture au doigt et sa bulle d'aperçu,
// la recherche d'une réplique dans les sous-titres.
// Lancé par scripts/check.mjs.

import assert from 'node:assert/strict';
import { parseTrickplayManifest, pickTrickplayVariant, computeTrickplayCue, STREAM_QUALITY_PROFILES } from '../src/sources/jellyfin.js';
import { autoLadder, autoStartLevel, autoLevelOf, createAutoState, autoQualityStep, autoProbeBytes, autoReasonLabel } from '../src/app/autoquality.js';
import { scrubRatio, scrubHit, scrubBubbleCenter, scrubThumbLimit, scrubTarget } from '../src/app/scrub.js';
import { createPressGuard } from '../src/app/press-guard.js';
import { parseSubtitleTextToCues } from '../src/sources/demo.js';
import {
    foldText,
    queryWords,
    cleanCueText,
    prepareCues,
    searchCues,
    seekForCue,
    searchableTracks,
    defaultSearchTrack,
    subtitleTextKey,
    subtitleTextSource,
    cueCountLabel,
} from '../src/app/subsearch.js';

// 1. La barre de lecture au doigt : où mène le doigt, et où se pose la bulle.
{
    // Un iPhone en portrait : la barre va de 16 à 377 px.
    assert.equal(scrubRatio(16, 16, 361), 0);
    assert.equal(scrubRatio(377, 16, 361), 1);
    assert.equal(scrubRatio(196.5, 16, 361), 0.5);
    assert.equal(scrubRatio(-40, 16, 361), 0, 'le doigt sorti à gauche reste au début');
    assert.equal(scrubRatio(900, 16, 361), 1, 'le doigt sorti à droite reste à la fin');
    assert.equal(scrubRatio(100, 16, 0), 0, 'une barre pas encore mesurée');

    // La zone de toucher déborde la barre (4 px de haut), plus haut que bas.
    const bar = { left: 16, top: 784, width: 361, height: 4 };
    assert.ok(scrubHit({ x: 200, y: 786 }, bar));
    assert.ok(scrubHit({ x: 200, y: 764 }, bar), '22 px au-dessus : encore la barre');
    assert.ok(!scrubHit({ x: 200, y: 750 }, bar), '36 px au-dessus : le titre du film');
    assert.ok(scrubHit({ x: 200, y: 797 }, bar));
    assert.ok(!scrubHit({ x: 200, y: 801 }, bar), '15 px dessous : la rangée des boutons');
    assert.ok(scrubHit({ x: 5, y: 786 }, bar), 'un peu avant le début de la barre');
    assert.ok(!scrubHit({ x: 200, y: 786 }, { ...bar, width: 0 }));
    assert.ok(!scrubHit(null, bar));

    // La bulle (252 px de large) suit le doigt et s'arrête aux bords.
    const place = (x) => scrubBubbleCenter({ x, width: 252, min: 8, max: 385 });
    assert.equal(place(196), 196, 'au milieu : sous le doigt');
    assert.equal(place(16), 134, 'à gauche : collée au bord, entière');
    assert.equal(place(377), 259, 'à droite : collée au bord, entière');
    assert.ok(place(16) - 126 >= 8 && place(377) + 126 <= 385, 'jamais hors de l’écran');
    assert.equal(scrubBubbleCenter({ x: 30, width: 500, min: 8, max: 385 }), 196.5, 'plus large que la place : centrée');
    // En paysage, la Dynamic Island à gauche : la barre commence à 75 px, la bulle ne passe pas dessous.
    assert.equal(scrubBubbleCenter({ x: 75, width: 252, min: 67, max: 785 }), 193);

    // La place de l'image : 240 px sur un téléphone ; plus rien quand la barre est trop haut dans l'écran.
    assert.deepEqual(scrubThumbLimit({ viewportWidth: 393, barTop: 784, topLimit: 67, phone: true }), { maxWidth: 240, maxHeight: 611, fits: true });
    assert.deepEqual(scrubThumbLimit({ viewportWidth: 852, barTop: 339, topLimit: 8, phone: true }), { maxWidth: 240, maxHeight: 225, fits: true });
    assert.equal(scrubThumbLimit({ viewportWidth: 852, barTop: 150, topLimit: 8, phone: true }).fits, false);
    assert.equal(scrubThumbLimit({ viewportWidth: 1920, barTop: 1000 }).maxWidth, 1876, 'ordinateur : la vignette garde sa taille');
    assert.equal(scrubThumbLimit({ viewportWidth: 300, barTop: 600, phone: true }).maxWidth, 240);
    assert.equal(scrubThumbLimit({ viewportWidth: 260, barTop: 600, phone: true }).maxWidth, 216);

    // Le relâcher : jamais dans la dernière seconde du film.
    assert.equal(scrubTarget(0.5, 7200), 3600);
    assert.equal(scrubTarget(1, 7200), 7199);
    assert.equal(scrubTarget(0, 7200), 0);
    assert.equal(scrubTarget(0.5, 0), 0);
    assert.equal(scrubTarget(2, 60), 59);
}

// 2. Les planches trickplay de Jellyfin : la largeur demandée, et la vignette réduite à sa place.
{
    const item = {
        Trickplay: {
            ms1: {
                320: { Width: 320, Height: 180, TileWidth: 10, TileHeight: 10, ThumbnailCount: 720, Interval: 10000 },
                640: { Width: 640, Height: 360, TileWidth: 10, TileHeight: 10, ThumbnailCount: 720, Interval: 10000 },
                160: { Width: 160, Height: 90, TileWidth: 10, TileHeight: 10, ThumbnailCount: 720, Interval: 10000 },
            },
        },
    };
    const tp = parseTrickplayManifest(item, 'ms1');
    assert.equal(tp.widthKey, 640, 'par défaut, la plus large (comme avant)');
    assert.deepEqual(tp.variants.map((v) => v.widthKey), [640, 320, 160]);
    assert.equal(pickTrickplayVariant(tp, 320).widthKey, 320, 'téléphone : la plus petite qui couvre 320 px');
    assert.equal(pickTrickplayVariant(tp, 200).widthKey, 320);
    assert.equal(pickTrickplayVariant(tp, 2000).widthKey, 640, 'rien d’assez large : la plus large');
    assert.equal(pickTrickplayVariant(tp, 0).widthKey, 640, 'sans largeur voulue : rien ne change');
    assert.equal(pickTrickplayVariant(tp, 320).mediaSourceId, 'ms1');
    assert.equal(pickTrickplayVariant(null, 320), null);
    // Un serveur à une seule largeur (le cas courant).
    const one = parseTrickplayManifest({ Trickplay: { ms1: { 320: { Width: 320, Height: 180, TileWidth: 10, TileHeight: 10, ThumbnailCount: 720, Interval: 10000 } } } }, 'ms1');
    assert.equal(pickTrickplayVariant(one, 320), one);
    // Un manifeste d'avant (sans `variants`) passe tel quel.
    const old = { widthKey: 320, width: 320, height: 180, tileWidth: 10, tileHeight: 10, thumbnailCount: 720, intervalMs: 10000 };
    assert.equal(pickTrickplayVariant(old, 320), old);

    // À 1 250 s : vignette 125, planche 1, colonne 5, ligne 2. Réduite à 240 px : 240 × 135, le recadrage suit.
    const full = computeTrickplayCue(one, 'https://jf.example.test', 'film', 'tok', 1250);
    assert.equal(full.scale, 1);
    assert.equal(full.backgroundPosition, '-1600px -360px');
    const small = computeTrickplayCue(one, 'https://jf.example.test', 'film', 'tok', 1250, { maxWidth: 240, maxHeight: 611 });
    assert.equal(small.width, 240);
    assert.equal(small.height, 135);
    assert.equal(small.scale, 0.75);
    assert.equal(small.backgroundSize, '2400px 1350px');
    assert.equal(small.backgroundPosition, '-1200px -270px');
    assert.equal(small.sheetUrl, full.sheetUrl, 'la même planche, affichée plus petit');
    // La hauteur qui commande (paysage, barre haute).
    const low = computeTrickplayCue(one, 'https://jf.example.test', 'film', 'tok', 1250, { maxWidth: 240, maxHeight: 90 });
    assert.equal(low.width, 160);
    assert.equal(low.height, 90);
    // Jamais agrandie.
    assert.equal(computeTrickplayCue(one, 'https://jf.example.test', 'film', 'tok', 0, { maxWidth: 1876, maxHeight: 900 }).width, 320);
    // La dernière vignette du film, pas au-delà.
    assert.equal(computeTrickplayCue(one, 'https://jf.example.test', 'film', 'tok', 99999).thumbIndex, 719);
    console.log('✓ Barre de lecture au doigt : zone de toucher, bulle dans l’écran, vignettes trickplay réduites');
}

// 3. Chercher une réplique : sans accents ni majuscules, dans l'ordre du film, avec un peu de contexte.
{
    assert.equal(foldText('L’École, c’est ÇA !'), 'l ecole  c est ca  ');
    assert.equal(foldText('Ma sœur Lætitia'), 'ma soeur laetitia');
    assert.equal(foldText('NAÏVE — Über'), 'naive   uber');
    assert.deepEqual(queryWords("  L'école  "), ['l', 'ecole']);
    assert.deepEqual(queryWords('…'), []);
    assert.equal(cleanCueText('<i>Le train</i>\nde {\\an8}Marseille &amp; Lyon&nbsp;!'), 'Le train de Marseille & Lyon !');
    assert.equal(cleanCueText('caf&#233; &#x2014; &inconnu;'), 'café — &inconnu;');

    // Le WebVTT que rend Jellyfin, lu par le lecteur (parseSubtitleTextToCues), puis préparé.
    const vtt = [
        'WEBVTT',
        '',
        '1',
        '00:00:01.000 --> 00:00:03.500',
        'Où étais-tu passé ?',
        '',
        '2',
        '00:00:04.000 --> 00:00:07.000',
        'Désolé, je suis allé chercher',
        'ma sœur à la gare.',
        '',
        '00:00:20.000 --> 00:00:23.000',
        'Je croyais que tu avais',
        '',
        '00:00:23.200 --> 00:00:26.000',
        'oublié notre rendez-vous.',
        '',
        '00:00:31.000 --> 00:00:34.000',
        'Ta sœur &amp; moi, on se connaît depuis l’école.',
        '',
        '00:00:31.000 --> 00:00:34.000',
        'Ta sœur &amp; moi, on se connaît depuis l’école.',
        '',
        '01:02:35.000 --> 01:02:38.000',
        '<i>C’est ÇA, ton grand secret ?</i>',
        '',
        '01:02:47.000 --> 01:02:50.000',
        'La bagarre a duré toute la nuit, Garance.',
    ].join('\r\n');
    const cues = prepareCues(parseSubtitleTextToCues(vtt));
    assert.equal(cues.length, 7, 'la réplique répétée au même instant ne compte qu’une fois');
    assert.equal(cues[1].text, 'Désolé, je suis allé chercher ma sœur à la gare.');
    assert.equal(cues[1].folded.length, cues[1].at.length);
    const marked = (hit) => hit.parts.map((p) => (p.hit ? `[${p.t}]` : p.t)).join('');
    const find = (q, opts) => searchCues(cues, q, opts);

    // Accents, majuscules, lettres liées, apostrophes.
    assert.deepEqual(find('soeur').hits.map((x) => x.start), [4, 31]);
    assert.equal(marked(find('SŒUR').hits[0]), 'Désolé, je suis allé chercher ma [sœur] à la gare.');
    assert.equal(marked(find('ecole').hits[0]), 'Ta sœur & moi, on se connaît depuis l’[école].');
    assert.equal(marked(find("l'école").hits[0]), 'Ta sœur & moi, on se connaît depuis [l]’[école].');
    assert.equal(find("l'ecole").total, 1, 'le « l » seul ne vaut pas pour « la gare »');
    assert.equal(marked(find('ca').hits[0]), 'C’est [ÇA], ton grand secret ?');
    // Le début d'un mot, pas son milieu.
    assert.deepEqual(find('gar').hits.map((x) => x.start), [4, 3767], '« gare » et « Garance », pas « bagarre »');
    assert.equal(marked(find('gar').hits[1]), 'La bagarre a duré toute la nuit, [Gar]ance.');
    assert.equal(marked(find('oubli').hits[0]), '[oubli]é notre rendez-vous.');
    // Plusieurs mots : tous dans la réplique, dans n'importe quel ordre.
    assert.deepEqual(find('gare soeur').hits.map((x) => x.start), [4]);
    assert.equal(find('gare secret').total, 0);
    // Une phrase coupée sur deux répliques : la première des deux, la suite surlignée aussi.
    const cut = find('avais oublié');
    assert.equal(cut.total, 1);
    assert.equal(cut.hits[0].start, 20);
    assert.equal(marked(cut.hits[0]), 'Je croyais que tu [avais]');
    assert.equal(cut.hits[0].afterParts.map((p) => (p.hit ? `[${p.t}]` : p.t)).join(''), '[oublié] notre rendez-vous.');
    // Pas à cheval sur deux scènes éloignées.
    assert.equal(find('école secret').total, 0);
    // Le contexte : la réplique d'avant et celle d'après quand elles sont proches.
    const gare = find('gare').hits[0];
    assert.equal(gare.before, 'Où étais-tu passé ?');
    assert.equal(gare.after, '', 'la suivante est à 13 s : une autre scène');
    assert.equal(find('secret').hits[0].before, '');
    assert.equal(find('secret').hits[0].after, '', 'la suivante est à 9 s');
    assert.equal(find('secret', { contextGap: 10 }).hits[0].after, 'La bagarre a duré toute la nuit, Garance.');
    // Trop court, ou rien à chercher.
    assert.equal(find('s').total, 0);
    assert.equal(find('').total, 0);
    assert.equal(find('  …  ').total, 0);
    assert.equal(find('zzz').total, 0);
    assert.deepEqual(searchCues(null, 'gare'), { total: 0, hits: [], words: ['gare'] });
    // La liste s'arrête, le compte continue.
    const many = prepareCues(Array.from({ length: 200 }, (_, i) => ({ start: i * 10, end: i * 10 + 3, text: `Réplique numéro ${i}` })));
    const lots = searchCues(many, 'replique', { limit: 60 });
    assert.equal(lots.total, 200);
    assert.equal(lots.hits.length, 60);
    assert.equal(lots.hits[59].start, 590);
    // Le saut : 1,5 s avant la réplique, jamais avant le début.
    assert.equal(seekForCue({ start: 3755 }), 3753.5);
    assert.equal(seekForCue({ start: 1 }), 0);
    assert.equal(seekForCue(null), 0);
    assert.equal(cueCountLabel(1), '1 réplique');
    assert.equal(cueCountLabel(1842), '1 842 répliques');
    assert.equal(cueCountLabel(0), '0 réplique');

    // Les pistes : le texte se cherche, pas les images ; la piste à l'écran d'abord.
    const subs = [
        { index: 3, mpvSid: 1, lang: 'fre', title: 'Français (PGS)', codec: 'PGSSUB', isDefault: true },
        { index: 4, mpvSid: 2, lang: 'fre', title: 'Français forcés', codec: 'SUBRIP', isForced: true },
        { index: 5, mpvSid: 3, lang: 'eng', title: 'Anglais', codec: 'SUBRIP' },
        { index: 6, mpvSid: 4, lang: 'fre', title: 'Français', codec: 'ASS' },
    ];
    assert.deepEqual(searchableTracks(subs).text.map((s) => s.index), [4, 5, 6]);
    assert.deepEqual(searchableTracks(subs).image.map((s) => s.index), [3]);
    assert.deepEqual(searchableTracks(undefined), { text: [], image: [] });
    assert.equal(defaultSearchTrack(subs, subs[2]).index, 5, 'la piste affichée');
    assert.equal(defaultSearchTrack(subs, subs[0]).index, 6, 'des images à l’écran : le texte de la même langue, complet');
    assert.equal(defaultSearchTrack(subs, null, ['', 'fra']).index, 6, 'rien à l’écran : la langue du profil, pas les forcés');
    assert.equal(defaultSearchTrack(subs, null, ['jpn']).index, 5, 'sinon la première piste complète');
    assert.equal(defaultSearchTrack([subs[0], subs[1]], null).index, 4, 'que des forcés : eux');
    assert.equal(defaultSearchTrack([subs[0]], subs[0]), null, 'que des images : rien à chercher');
    // D'où vient le texte : jamais du serveur pour un film hors ligne.
    assert.deepEqual(subtitleTextSource(subs[2]), { kind: 'server', index: 5 });
    assert.deepEqual(subtitleTextSource({ ...subs[2], offlinePath: '/hors-ligne/film.sub5.vtt' }, { offline: true }), { kind: 'offline', path: '/hors-ligne/film.sub5.vtt' });
    assert.deepEqual(subtitleTextSource(subs[2], { offline: true }), { kind: 'none' }, 'hors ligne sans texte gardé : rien, et rien demandé au serveur');
    assert.deepEqual(subtitleTextSource(subs[0]), { kind: 'none' }, 'des images');
    assert.equal(subtitleTextSource({ lang: 'fre', codec: 'SRT', cues: [{ start: 0, end: 1, text: 'a' }] }).kind, 'cues', 'un fichier chargé à la main');
    assert.deepEqual(subtitleTextSource({ lang: 'eng', codec: 'SRT', index: 2 }, { demo: true }), { kind: 'demo', key: 'eng' });
    assert.deepEqual(subtitleTextSource({ lang: 'fre', codec: 'SRT' }), { kind: 'none' }, 'sans index Jellyfin');
    assert.notEqual(subtitleTextKey(subs[1]), subtitleTextKey(subs[3]));
    assert.equal(subtitleTextKey(subs[2]), subtitleTextKey({ ...subs[2] }));
    console.log('✓ Chercher une réplique : accents, mots, phrase sur deux répliques, contexte, pistes en images');
}

// 4. La qualité « Automatique » : l'échelle d'un film, le palier de départ, et les décisions sur des suites
// de mesures (une toutes les 2 s, comme dans le lecteur).
{
    // Un film de 40 Mb/s (4K) : toutes les qualités converties, puis l'original.
    const big = autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 40_000_000 });
    assert.deepEqual(big.map((s) => s.id), ['360p-700k', '480p-1500k', '720p-4m', '1080p-8m', '1080p-20m', 'original']);
    assert.equal(big[5].bitrate, 40_000_000);
    // Un film de 6 Mb/s : pas de conversion vers 8 ou 20 Mb/s, l'original pèse moins.
    const small = autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 6_000_000 });
    assert.deepEqual(small.map((s) => s.id), ['360p-700k', '480p-1500k', '720p-4m', 'original']);
    // Un tout petit fichier : rien que lui.
    assert.deepEqual(autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 600_000 }).map((s) => s.id), ['original']);
    // Débit inconnu : deviné d'après la définition.
    assert.equal(autoLadder(STREAM_QUALITY_PROFILES, { sourceHeight: 2160 }).at(-1).bitrate, 50_000_000);
    assert.equal(autoLadder(STREAM_QUALITY_PROFILES, { sourceHeight: 1080 }).at(-1).bitrate, 12_000_000);
    // Données mobiles : rien au-dessus de 8 Mb/s ; un film léger garde son original.
    assert.deepEqual(autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 40_000_000, capBitrate: 8_000_000 }).map((s) => s.id), ['360p-700k', '480p-1500k', '720p-4m', '1080p-8m']);
    assert.equal(autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 6_000_000, capBitrate: 8_000_000 }).at(-1).id, 'original');
    assert.deepEqual(autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 600_000_000, capBitrate: 100_000 }).map((s) => s.id), ['360p-700k'], 'toujours un palier');

    // Le départ : prudent sans mesure (720p), sinon ce que la mesure permet avec le double de marge.
    assert.equal(big[autoStartLevel(big)].id, '720p-4m');
    assert.equal(big[autoStartLevel(big, { mbps: 100 })].id, 'original');
    assert.equal(big[autoStartLevel(big, { mbps: 50 })].id, '1080p-20m');
    assert.equal(big[autoStartLevel(big, { mbps: 18 })].id, '1080p-8m');
    assert.equal(big[autoStartLevel(big, { mbps: 2.5 })].id, '360p-700k');
    assert.equal(big[autoStartLevel(big, { mbps: 0.3 })].id, '360p-700k', 'jamais sous le premier palier');
    assert.equal(small[autoStartLevel(small, { mbps: 14 })].id, 'original');
    assert.equal(autoStartLevel([], {}), 0);
    assert.equal(autoLevelOf(big, '1080p-8m'), 3);
    assert.equal(big[autoLevelOf(small, '1080p-20m', 6_000_000)].id, '1080p-8m', 'une qualité hors de l’échelle : le palier que son débit couvre');
    assert.equal(small[autoLevelOf(small, '1080p-20m', 6_000_000)].id, 'original');
    assert.equal(autoProbeBytes(64), 12_000_000);
    assert.equal(autoProbeBytes(64, { cellular: true }), 3_000_000);
    assert.equal(autoProbeBytes(1), 500_000);
    assert.equal(autoReasonLabel('slow'), 'réseau lent');
    assert.equal(autoReasonLabel('fast'), 'réseau rapide');

    // Le déroulé d'une lecture : `at(t)` rend la mesure de l'instant t ; une mesure de débit demandée est
    // rendue 2 s plus tard par `link(t)` (Mb/s, 0 : échec). Rend les changements [instant, qualité, raison].
    const play = (ladder, startLevel, seconds, at, link = () => 50, from = 0, given = null) => {
        let state = given || createAutoState(startLevel, from);
        const changes = [];
        const probes = [];
        let pending = null;
        for (let t = from; t <= from + seconds; t += 2) {
            const s = { hold: false, playing: true, buffer: 30, stalled: 0, fill: 1, ...at(t), now: t, probeMbps: pending != null && t >= pending.at ? pending.mbps : null };
            if (s.probeMbps != null) pending = null;
            const r = autoQualityStep(state, s, ladder);
            state = r.state;
            if (r.probe != null && pending == null) {
                probes.push(t);
                pending = { at: t + 2, mbps: link(t) };
            }
            if (r.switchTo != null) changes.push([t, ladder[r.switchTo].id, r.reason]);
        }
        return { changes, probes, state };
    };

    // a. Un bon réseau, départ prudent : après 40 s sans accroc (10 s de changement de flux à part), une mesure,
    // puis un seul changement, jusqu'au palier que 50 Mb/s portent avec 1,6 de marge (20 × 1,6 = 32 ; 40 × 1,6 = 64).
    const a = play(big, 2, 120, () => ({}));
    assert.deepEqual(a.changes, [[52, '1080p-20m', 'fast']]);
    assert.deepEqual(a.probes.slice(0, 1), [50]);
    // Et jusqu'à l'original quand le lien le porte ; ensuite plus aucune mesure (rien au-dessus).
    const a2 = play(big, 2, 300, () => ({}), () => 200);
    assert.deepEqual(a2.changes, [[52, 'original', 'fast']]);
    assert.equal(a2.probes.length, 1);
    // Un lien juste suffisant pour le palier lu : pas de montée, des mesures de plus en plus espacées.
    const a3 = play(big, 2, 900, () => ({}), () => 9);
    assert.deepEqual(a3.changes, []);
    assert.deepEqual(a3.probes, [50, 142, 324, 686], '90 s, 3 min, 6 min après chaque réponse');

    // b. Deux arrêts de l'image en moins de 30 s : un palier plus bas, tout de suite.
    const b = play(big, 4, 60, (t) => ({ stalled: t === 20 || t === 34 ? 1 : 0 }));
    assert.deepEqual(b.changes, [[34, '1080p-8m', 'slow']]);
    // Un seul arrêt, ou deux éloignés : rien.
    assert.deepEqual(play(big, 4, 100, (t) => ({ stalled: t === 20 || t === 60 ? 1 : 0 }), () => 0).changes, []);

    // c. Le tampon vide pendant 6 s, et il n'avance qu'à 0,3 s de film par seconde : 20 Mb/s × 0,3 = 6 Mb/s
    // obtenus, donc 720p (4 × 1,25 = 5), en sautant le 1080p à 8 Mb/s.
    const c = play(big, 4, 60, (t) => (t >= 20 ? { buffer: 0.4, fill: 0.3 } : {}));
    assert.deepEqual(c.changes[0], [26, '720p-4m', 'slow']);
    // Sans savoir de combien il avance : un seul palier.
    assert.deepEqual(play(big, 4, 30, (t) => (t >= 20 ? { buffer: 0.4, fill: null } : {})).changes[0], [26, '1080p-8m', 'slow']);
    // En pause, un tampon vide n'est pas une panne.
    assert.deepEqual(play(big, 4, 60, (t) => (t >= 20 ? { buffer: 0, playing: false } : {}), () => 0).changes, []);

    // d. Pas de va-et-vient. Le réseau porte le 1080p à 8 Mb/s mais pas à 20 (les mesures disent 40) :
    // monté à 52 s, redescendu, puis le palier d'au-dessus reste fermé 2 min, puis 4, puis 8.
    const flap = play(big, 3, 1500, (t) => ({}), () => 40, 0, null);
    assert.deepEqual(flap.changes, [[52, '1080p-20m', 'fast']], 'sans arrêt, il y reste');
    const d = (() => {
        let state = createAutoState(3, 0);
        const changes = [];
        let pending = null;
        for (let t = 0; t <= 1500; t += 2) {
            const high = big[state.level].id === '1080p-20m';
            // Au palier haut, l'image s'arrête toutes les 8 s une fois le changement passé.
            const stalled = high && t - state.since >= 12 && (t - state.since) % 8 === 0 ? 1 : 0;
            const r = autoQualityStep(state, { now: t, hold: false, playing: true, buffer: high ? 4 : 30, stalled, fill: 1, probeMbps: pending != null && t >= pending ? 40 : null }, big);
            if (pending != null && t >= pending) pending = null;
            state = r.state;
            if (r.probe != null && pending == null) pending = t + 2;
            if (r.switchTo != null) changes.push([t, big[r.switchTo].id, r.reason]);
        }
        return changes;
    })();
    const ups = d.filter((x) => x[2] === 'fast').map((x) => x[0]);
    const downs = d.filter((x) => x[2] === 'slow').map((x) => x[0]);
    assert.equal(ups[0], 52);
    assert.equal(downs[0], 76, 'deux arrêts (68 s et 76 s) : redescendu');
    assert.ok(ups[1] - downs[0] >= 120, `remonté trop tôt (${ups[1] - downs[0]} s)`);
    assert.ok(ups[2] - downs[1] >= 240, `le deuxième retour attend le double (${ups[2] - downs[1]} s)`);
    assert.ok(ups[3] === undefined || ups[3] - downs[2] >= 480, 'puis encore le double');
    assert.ok(ups.length <= 4, `${ups.length} montées en 25 minutes`);

    // e. Rien pendant une attente (un saut dans le film, l'image dans l'image) : les arrêts n'y comptent pas,
    // et la stabilité se recompte après.
    const e = play(big, 4, 120, (t) => (t >= 20 && t < 40 ? { hold: true, stalled: 1, buffer: 0 } : {}), () => 0);
    assert.deepEqual(e.changes, [], 'six arrêts pendant un saut : aucun changement');
    const e2 = play(big, 2, 200, (t) => (t >= 30 && t < 44 ? { hold: true } : {}));
    assert.deepEqual(e2.changes, [[86, '1080p-20m', 'fast']], '40 s de calme après l’attente (44 s), puis la mesure');
    // Juste après un changement de palier (10 s) : le flux qui redémarre ne compte pas comme une panne.
    const settle = play(big, 4, 40, (t) => ({ stalled: t <= 8 ? 1 : 0 }), () => 0);
    assert.deepEqual(settle.changes, []);

    // f. Tout en bas, des arrêts : il n'y a pas plus bas, et rien ne casse.
    assert.deepEqual(play(big, 0, 120, () => ({ stalled: 1, buffer: 0.2, fill: 0.2 }), () => 0).changes, []);
    // Un seul palier : jamais de décision.
    assert.deepEqual(autoQualityStep(createAutoState(0, 0), { now: 100, stalled: 5, buffer: 0, playing: true }, [{ id: 'original', bitrate: 5e5 }]).switchTo, null);

    // g. Les mesures échouent (serveur qui refuse, deux fois) : on monte d'un cran à la fois, sur ce que le
    // tampon a montré. À 720p (4 Mb/s), une avance de 4 s de film par seconde = 16 Mb/s : le 1080p à 8 passe
    // (8 × 1,6 = 12,8), pas d'un coup celui à 20.
    const g = play(big, 2, 400, (t) => ({ fill: t < 30 ? 4 : 1 }), () => 0);
    assert.equal(g.probes.length, 2);
    assert.deepEqual(g.changes, [[98, '1080p-8m', 'fast']], 'à la réponse de la deuxième mesure ratée');
    // Un tampon qui n'a jamais avancé plus vite que la lecture : on reste.
    assert.deepEqual(play(big, 2, 400, () => ({ fill: 1 }), () => 0).changes, []);

    // h. Données mobiles (échelle plafonnée) : une mesure à 200 Mb/s ne mène pas au-dessus de 8 Mb/s.
    const capped = autoLadder(STREAM_QUALITY_PROFILES, { fileBitrate: 40_000_000, capBitrate: 8_000_000 });
    assert.deepEqual(play(capped, 2, 200, () => ({}), () => 200).changes, [[52, '1080p-8m', 'fast']]);
    console.log('✓ Qualité automatique : échelle du film, départ, montée prudente, descente rapide, pas de va-et-vient');
}

// 4. Un bouton de la barre tenu n'est pas remplacé sous le doigt (le bouton « 60 » qui ne s'ouvrait pas, 24 nov.).
{
    const timers = [];
    let flushed = 0;
    const g = createPressGuard({
        flush: () => flushed++,
        setTimer: (fn) => (timers.push(fn), timers.length),
        clearTimer: () => {},
    });
    const runTimers = () => { while (timers.length) timers.shift()(); };
    // Rien de tenu : le redessin passe tout de suite.
    assert.equal(g.defer(), false);
    // Appui ailleurs que sur un bouton : pareil.
    g.down(false);
    assert.equal(g.defer(), false);
    // Appui sur un bouton : le redessin attend, une seule fois, et se fait après le relâchement.
    g.down(true);
    assert.equal(g.defer(), true);
    assert.equal(g.defer(), true);
    assert.equal(flushed, 0);
    g.up();
    assert.equal(flushed, 0, 'pas avant la fin de l’événement click');
    assert.equal(g.isHeld(), false);
    assert.equal(g.defer(), false, 'après le relâchement, le clic peut redessiner');
    timers.shift()(); // le garde-fou posé à l'appui, maintenant sans effet
    runTimers();
    assert.equal(flushed, 1, 'un seul redessin pour tous ceux qui ont attendu');
    // Un relâchement jamais vu : le garde-fou libère la barre.
    g.down(true);
    assert.equal(g.defer(), true);
    timers.shift()();
    assert.equal(g.isHeld(), false);
    runTimers();
    assert.equal(flushed, 2);
    // Relâcher sans rien attendre ne redessine pas.
    g.down(true);
    g.up();
    runTimers();
    assert.equal(flushed, 2);
    console.log('✓ Barre du lecteur : un bouton tenu n’est pas refait sous le doigt, le redessin suit le clic');
}
