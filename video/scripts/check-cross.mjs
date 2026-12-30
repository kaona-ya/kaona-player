// Kaolu Player, côté Vidéo : les recommandations croisées (src/app/cross-match.js, src/app/cross.js, les
// deux recherches légères du client Jellyfin) et le minuteur de veille commun (ce que app.js demande à la
// coquille). Lancé par scripts/check.mjs, ou seul : node scripts/check-cross.mjs

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldText, titleKey, worthAsking, distinctive, mentions, isMusicKind, isDocumentary, creditOf, judgeAbout, pickAbout, matchFilm, WHY_LABELS } from '../src/app/cross-match.js';
import { createCross } from '../src/app/cross.js';
import { createJellyfinClient } from '../src/sources/jellyfin.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// ----- les noms -----------------------------------------------------------------------------------
{
    assert.equal(foldText('  Beyoncé & JAY-Z '), 'beyonce and jay z');
    assert.equal(foldText('Sigur Rós'), 'sigur ros');
    assert.equal(foldText('久石譲'), '久石譲', 'une autre écriture reste lisible');
    assert.equal(titleKey('The Social Network'), 'social network');
    assert.equal(titleKey('Les Choristes'), 'choristes');
    for (const name of ['Various Artists', 'Artistes divers', 'VA', 'Unknown Artist', 'M', '', 'Soundtrack']) assert.equal(worthAsking(name), false, name);
    for (const name of ['Nina Simone', 'U2', 'Air', '久石譲']) assert.equal(worthAsking(name), true, name);
    assert.equal(distinctive('Nina Simone'), true);
    assert.equal(distinctive('Daft Punk'), true);
    for (const name of ['Air', 'Justice', 'Europe', 'The Doors', 'Les Innocents', 'Queen']) assert.equal(distinctive(name), false, name);

    assert.equal(mentions('Nina Simone : La Légende', 'Nina Simone'), true);
    assert.equal(mentions('What Happened, Miss Simone?', 'Nina Simone'), false, 'le nom entier, pas un bout');
    assert.equal(mentions('Queenie', 'Queen'), false, 'en mots entiers');
    assert.equal(mentions('Queen: Live at Wembley', 'Queen'), true);
    assert.equal(mentions('Beatles: Eight Days a Week', 'The Beatles'), true, 'sans l’article');
    assert.equal(mentions('', 'Air'), false);
    console.log('✓ Recommandations croisées : les noms (accents, articles, « Various Artists », mots entiers)');
}

// ----- un titre a-t-il à voir avec l'artiste ? ----------------------------------------------------
{
    const film = (o) => ({ serverId: 's', rawId: o.title, type: 'Movie', originalTitle: '', year: 2000, genres: [], people: [], ...o });
    assert.equal(isMusicKind(film({ genres: ['Drame', 'Musique'] })), true);
    assert.equal(isMusicKind(film({ type: 'MusicVideo' })), true);
    assert.equal(isMusicKind(film({ genres: ['Drama'] })), false);
    assert.equal(isDocumentary(film({ genres: ['Documentaire'] })), true);

    // Un mot courant comme nom d'artiste : jamais sur le titre seul.
    assert.equal(judgeAbout(film({ title: 'Air', genres: ['Drama'] }), 'Air'), null, 'le film de Nike n’est pas le groupe');
    assert.equal(judgeAbout(film({ title: 'Justice League', genres: ['Action'] }), 'Justice'), null);
    assert.equal(judgeAbout(film({ title: 'Europe from Above', genres: ['Documentary'] }), 'Europe'), null, 'un documentaire ne suffit pas pour un seul mot');
    assert.equal(judgeAbout(film({ title: 'The Queen', genres: ['Drama'] }), 'Queen'), null);
    assert.equal(judgeAbout(film({ title: 'Black Sabbath', genres: ['Horror'] }), 'Black Sabbath'), null, 'deux mots, mais ni musique ni documentaire');
    // Avec le genre musical, ou le crédit : oui.
    assert.deepEqual(judgeAbout(film({ title: 'Queen: Live at Wembley', genres: ['Music'] }), 'Queen'), { why: 'music', score: 80 });
    assert.deepEqual(judgeAbout(film({ title: 'Daft Punk Unchained', genres: ['Documentary'] }), 'Daft Punk'), { why: 'doc', score: 75 });
    assert.equal(judgeAbout(film({ title: 'Around the World', type: 'MusicVideo' }), 'Daft Punk'), null, 'un clip sans le nom dans son titre ni crédit');
    assert.deepEqual(judgeAbout(film({ title: 'Daft Punk - Around the World', type: 'MusicVideo' }), 'Daft Punk'), { why: 'clip', score: 85 });
    assert.equal(judgeAbout(film({ title: 'Nina Simone', genres: ['Documentary'] }), 'Various Artists'), null);

    // Crédité : le rôle décide, le sujet du film passe devant.
    const people = (type, role = '') => [{ name: 'Nina Simone', type, role }, { name: 'Autre', type: 'Actor', role: 'X' }];
    assert.deepEqual(creditOf(people('Actor', 'Self (archive footage)'), 'nina simone'), { type: 'Actor', self: true });
    assert.equal(creditOf([{ name: 'Nina', type: 'Actor' }], 'Nina Simone'), null);
    assert.deepEqual(judgeAbout(film({ title: 'What Happened, Miss Simone?', genres: ['Documentary', 'Music'], people: people('Actor', 'Self') }), 'Nina Simone', { credited: true }), { why: 'doc', score: 95 });
    assert.deepEqual(judgeAbout(film({ title: 'Interstellar', genres: ['Science-Fiction'], people: [{ name: 'Hans Zimmer', type: 'Composer', role: '' }] }), 'Hans Zimmer', { credited: true }), { why: 'composer', score: 70 });
    assert.deepEqual(judgeAbout(film({ title: 'Django Unchained', genres: ['Western'], people: [{ name: 'Jamie Foxx', type: 'Actor', role: 'Django' }] }), 'Jamie Foxx', { credited: true }), { why: 'actor', score: 60 });
    assert.deepEqual(judgeAbout(film({ title: 'Un film', people: [{ name: 'Quelqu’un', type: 'Writer' }] }), 'Quelqu’un', { credited: true }), { why: 'credit', score: 50 });
    for (const why of ['clip', 'doc', 'music', 'composer', 'actor', 'credit']) assert.ok(WHY_LABELS[why], why);

    // Les plus sûrs d'abord, un titre une seule fois (crédité et trouvé par son nom).
    const doc = film({ title: 'Nina Simone : La Légende', genres: ['Documentaire', 'Musique'], year: 1992, people: people('Actor', 'Elle-même') });
    const role = film({ title: 'Point of No Return', genres: ['Thriller'], year: 1993, people: people('Composer') });
    const picked = pickAbout('Nina Simone', { credited: [role, doc], named: [{ ...doc, people: [] }, film({ title: 'Simone', genres: ['Comedy'] })] });
    assert.deepEqual(picked.map((p) => [p.item.title, p.why]), [['Nina Simone : La Légende', 'doc'], ['Point of No Return', 'composer']]);
    assert.equal(pickAbout('Nina Simone', { credited: Array.from({ length: 20 }, (_, i) => film({ title: 'F' + i, people: people('Actor') })) }).length, 8, 'huit au plus');
    assert.deepEqual(pickAbout('Air', { named: [film({ title: 'Air', genres: ['Drama'] })] }), []);
    console.log('✓ Recommandations croisées : crédité, nommé dans un film de musique, jamais un mot courant seul');
}

// ----- le film d'une bande originale --------------------------------------------------------------
{
    const items = [
        { rawId: 'd84', title: 'Dune', originalTitle: 'Dune', year: 1984, type: 'Movie' },
        { rawId: 'd21', title: 'Dune', originalTitle: 'Dune', year: 2021, type: 'Movie' },
        { rawId: 'd24', title: 'Dune : Deuxième partie', originalTitle: 'Dune: Part Two', year: 2024, type: 'Movie' },
        { rawId: 'am', title: 'Le Fabuleux Destin d’Amélie Poulain', originalTitle: '', year: 2001, type: 'Movie' },
        { rawId: 'st', title: 'Stranger Things', originalTitle: '', year: 2016, type: 'Series' },
        { rawId: 'gg', title: 'Les Gardiens de la Galaxie', originalTitle: 'Guardians of the Galaxy', year: 2014, type: 'Movie' },
    ];
    const hit = (wanted) => (matchFilm(wanted, items) || {}).rawId || null;
    assert.equal(hit({ film: 'Dune', alt: [], year: 2021 }), 'd21', 'l’année départage les deux « Dune »');
    assert.equal(hit({ film: 'Dune', alt: [], year: 1984 }), 'd84');
    assert.equal(hit({ film: 'Dune: Part Two', alt: ['Dune'], year: 2024 }), 'd24', 'le titre d’origine, en entier');
    assert.equal(hit({ film: 'Dune: Part Three', alt: ['Dune'], year: 2026 }), null, '« Dune » seul ne vaut que la même année');
    assert.equal(hit({ film: 'Le fabuleux destin d’Amélie Poulain', alt: [], year: 0 }), 'am', 'sans année connue : le nom entier suffit');
    assert.equal(hit({ film: 'Stranger Things', alt: [], year: 2019 }), 'st', 'une série dure');
    assert.equal(hit({ film: 'Guardians of the Galaxy: Awesome Mix', alt: ['Guardians of the Galaxy'], year: 2014 }), 'gg');
    assert.equal(hit({ film: 'Guardians of the Galaxy: Awesome Mix', alt: ['Guardians of the Galaxy'], year: 0 }), null);
    assert.equal(hit({ film: 'Drive', alt: [], year: 2011 }), null);
    assert.equal(matchFilm(null, items), null);
    console.log('✓ Recommandations croisées : le film d’une bande originale (titre entier, année, série)');
}

// ----- le client Jellyfin : deux recherches légères -----------------------------------------------
{
    const asked = [];
    const fetchImpl = async (url) => {
        asked.push(String(url));
        const u = new URL(url);
        let body = { Items: [] };
        if (u.pathname === '/Persons') body = { Items: [{ Id: 'p1', Name: 'Nina Simone' }, { Id: 'p2', Name: 'Simone Signoret' }] };
        else if (u.searchParams.get('PersonIds')) body = { Items: [{ Id: 'f1', Type: 'Movie', Name: 'Miss Simone', ProductionYear: 2015, Genres: ['Documentary'], ImageTags: { Primary: 't1' }, People: [{ Name: 'Nina Simone', Type: 'Actor', Role: 'Self' }], MediaSources: [{ Path: '/x.mkv' }] }] };
        else if (u.searchParams.get('SearchTerm')) body = { Items: [{ Id: 'f2', Type: 'MusicVideo', Name: 'Nina Simone - Live', ProductionYear: 1976 }] };
        return { ok: true, status: 200, json: async () => body };
    };
    const client = createJellyfinClient({ id: 'srv', name: 'NAS', url: 'http://nas.test:8096', token: 'JETON', userId: 'u1', fetchImpl });
    const got = await client.findAbout('Nina Simone', { sameName: (n) => foldText(n) === 'nina simone' });
    assert.deepEqual(got.credited.map((x) => [x.rawId, x.people[0].role, x.posterUrl.includes('/Items/f1/Images/Primary')]), [['f1', 'Self', true]]);
    assert.deepEqual(got.named.map((x) => [x.rawId, x.type, x.posterUrl]), [['f2', 'MusicVideo', '']]);
    assert.ok(!JSON.stringify(got).includes('JETON'), 'aucune clé dans ce qui passe à l’autre mode');
    assert.ok(!JSON.stringify(got).includes('/x.mkv'), 'ni flux ni chemin de fichier');
    const byPerson = asked.find((u) => u.includes('PersonIds='));
    assert.ok(byPerson.includes('PersonIds=p1&') || byPerson.endsWith('PersonIds=p1'), 'la personne de ce nom seulement, pas Simone Signoret');
    assert.ok(asked.every((u) => u.startsWith('http://nas.test:8096/')), 'rien ne part ailleurs que sur le serveur de l’utilisateur');
    asked.length = 0;
    const none = await client.findAbout('Inconnu au bataillon', { sameName: () => false });
    assert.deepEqual(none.credited, []);
    assert.equal(asked.filter((u) => u.includes('PersonIds=')).length, 0, 'pas de personne de ce nom : pas de seconde question');
    asked.length = 0;
    await client.findByTitle('Drive');
    assert.ok(asked[0].includes('IncludeItemTypes=Movie%2CSeries') && asked[0].includes('SearchTerm=Drive'));
    assert.deepEqual(await client.findByTitle('  '), []);
    console.log('✓ Recommandations croisées : le client Jellyfin (la personne exacte, titres légers, aucune clé)');
}

// ----- cross.js avec une coquille et des serveurs inventés ----------------------------------------
{
    // La coquille : ses réponses gardées comme createCrossDesk le fait (ici en mémoire, sans durée).
    function fakeShell({ music = {} } = {}) {
        const providers = { music };
        const kept = new Map();
        const log = [];
        const opened = [];
        const kp = {
            cross: {
                provide: (mode, handlers) => { providers[mode] = handlers; },
                async ask(mode, name, arg, options = {}) {
                    const key = mode + '.' + name + JSON.stringify(arg);
                    log.push({ mode, name, arg, options });
                    if (options.cachedOnly) return kept.has(key) ? kept.get(key) : null;
                    if (kept.has(key)) return kept.get(key);
                    const fn = providers[mode] && providers[mode][name];
                    if (!fn) return null;
                    const got = await fn(arg);
                    if (got === undefined) return null;
                    kept.set(key, JSON.parse(JSON.stringify(got)));
                    return kept.get(key);
                },
            },
            openIn: (mode, route) => { opened.push([mode, route]); return true; },
        };
        return { kp, providers, kept, log, opened };
    }
    const item = (o) => ({ serverId: 'srv', type: 'Movie', originalTitle: '', year: 2015, genres: [], people: [], posterUrl: 'http://nas.test/Items/' + o.rawId + '/Images/Primary', ...o });
    const calls = [];
    const server = {
        findAbout: async (name) => {
            calls.push('about:' + name);
            if (name === 'Nina Simone') return { credited: [item({ rawId: 'miss', title: 'What Happened, Miss Simone?', genres: ['Documentary'], people: [{ name: 'Nina Simone', type: 'Actor', role: 'Self' }] })], named: [] };
            if (name === 'Air') return { credited: [], named: [item({ rawId: 'air', title: 'Air', genres: ['Drama'] })] };
            return { credited: [], named: [] };
        },
        findByTitle: async (title) => {
            calls.push('title:' + title);
            return title === 'Drive' ? [item({ rawId: 'drive', title: 'Drive', year: 2011 })] : [];
        },
    };
    const demo = { search: async () => [] }; // le catalogue de démonstration : pas de recherche légère, laissé de côté

    const music = {
        taste: async () => ({ artists: [{ name: 'Air', score: 9 }, { name: 'Nina Simone', score: 7 }, { name: 'Various Artists', score: 5 }], metered: false }),
        likedFilms: async () => [{ film: 'Drive', alt: [], year: 2011, albumId: 'al1', album: 'Drive (Original Motion Picture Soundtrack)', songs: ['Nightcall', 'A Real Hero'], route: '#/album/al1' }, { film: 'Inconnu', alt: [], year: 0, albumId: 'al2', album: 'Inconnu OST', songs: ['x'], route: '#/album/al2' }],
        soundtrackFor: async (film) => (film.title === 'Drive' ? { album: { id: 'al1', title: 'Drive (Original Motion Picture Soundtrack)', artist: 'Cliff Martinez', year: 2011, cover: 'http://music.test/cover?t=clef' }, route: '#/album/al1', liked: ['Nightcall'] } : null),
    };
    const shell = fakeShell({ music });
    let homes = 0;
    const cross = createCross({ clients: () => [server, demo], shell: () => shell.kp, onHome: () => { homes++; }, startDelayMs: 0, gapMs: 0 });
    assert.equal(cross.active, true);
    cross.start();
    assert.deepEqual(Object.keys(shell.providers.video).sort(), ['aboutArtist', 'findFilms']);

    // Ce que Vidéo répond à Musique (« En vidéo » d'une page d'artiste).
    const about = await shell.kp.cross.ask('video', 'aboutArtist', { name: 'Nina Simone' });
    assert.deepEqual(about, [{ serverId: 'srv', rawId: 'miss', title: 'What Happened, Miss Simone?', year: 2015, type: 'Movie', poster: 'http://nas.test/Items/miss/Images/Primary', route: '#/item/srv/miss', why: 'doc' }]);
    assert.deepEqual(await cross.aboutArtist({ name: 'Air' }), [], 'le mot courant : rien');
    assert.deepEqual(await cross.aboutArtist({ name: 'Various Artists' }), [], 'pas même demandé au serveur');
    assert.ok(!calls.includes('about:Various Artists'));

    // L'Accueil : une étagère par artiste qui a quelque chose, et les films des titres aimés.
    await cross.refresh();
    assert.equal(homes, 1);
    const home = cross.home();
    assert.deepEqual(home.shelves.map((s) => [s.artist, s.items.length]), [['Nina Simone', 1]]);
    assert.deepEqual(home.films.map((f) => [f.title, f.route, f.songs]), [['Drive', '#/item/srv/drive', ['Nightcall', 'A Real Hero']]]);
    await cross.refresh();
    assert.equal(homes, 1, 'rien de neuf : l’Accueil n’est pas redessiné');
    const tasteAsk = shell.log.find((l) => l.name === 'taste');
    assert.equal(tasteAsk.options.persist, false, 'les goûts ne sont pas gardés d’un lancement à l’autre');

    // La fiche d'un film : l'album, et le passage en mode Musique.
    const ost = await cross.soundtrackFor({ title: 'Drive', originalTitle: 'Drive', year: 2011, composers: ['Cliff Martinez'] });
    assert.equal(ost.route, '#/album/al1');
    assert.equal(shell.log.find((l) => l.name === 'soundtrackFor').options.persist, false, 'l’adresse de la pochette porte une clé : pas gardée');
    assert.equal(await cross.soundtrackFor({ title: 'Autre film' }), null);
    assert.equal(cross.openInMusic(ost.route), true);
    assert.deepEqual(shell.opened, [['music', '#/album/al1']]);

    // Données mobiles : seulement ce que la coquille sait déjà, le serveur n'est pas interrogé.
    const before = calls.length;
    const shell2 = fakeShell({ music: { ...music, taste: async () => ({ artists: [{ name: 'Nina Simone', score: 7 }], metered: true }) } });
    const cross2 = createCross({ clients: () => [server], shell: () => shell2.kp, startDelayMs: 0, gapMs: 0 });
    cross2.start();
    await cross2.refresh();
    assert.equal(calls.length, before, 'aucune question au serveur en données mobiles');
    assert.deepEqual(cross2.home(), { shelves: [], films: [] });
    assert.ok(shell2.log.filter((l) => l.mode === 'video').every((l) => l.options.cachedOnly === true));

    // Musique n'a pas encore répondu (elle démarre, sa bibliothèque arrive) : rien ne change, et la question est reposée.
    let ready = false;
    const shell5 = fakeShell({ music: { ...music, taste: async () => (ready ? { artists: [{ name: 'Nina Simone', score: 7 }], metered: false } : undefined) } });
    const cross5 = createCross({ clients: () => [server], shell: () => shell5.kp, startDelayMs: 0, gapMs: 0, retryMs: 5 });
    cross5.start();
    await cross5.refresh();
    assert.deepEqual(cross5.home().shelves, []);
    ready = true;
    // (12 déc.) La relance (retryMs : 5 ms) est attendue 2 s au plus, plus 60 ms fixes : check.mjs fait tourner les
    // autres fichiers de test pendant cette attente, et la boucle pouvait rester occupée plus longtemps que cela.
    for (let t = 0; t < 2000 && !cross5.home().shelves.length; t += 10) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(cross5.home().shelves.map((x) => x.artist), ['Nina Simone'], 'reposée toute seule, sans attendre une demi-heure');

    // Un serveur qui ne répond pas : pas de réponse (rien n'est gardé comme « rien »), et pas d'erreur.
    const down = { findAbout: async () => { throw new Error('HTTP 502'); }, findByTitle: async () => { throw new Error('HTTP 502'); } };
    const cross3 = createCross({ clients: () => [down], shell: () => fakeShell().kp, gapMs: 0 });
    assert.equal(await cross3.aboutArtist({ name: 'Nina Simone' }), undefined);
    assert.equal(await cross3.findFilms({ films: [{ film: 'Drive', alt: [], year: 2011 }] }), undefined);
    // Un serveur sur deux répond : sa réponse compte.
    const cross4 = createCross({ clients: () => [down, server], shell: () => fakeShell().kp, gapMs: 0 });
    assert.equal((await cross4.aboutArtist({ name: 'Nina Simone' })).length, 1);

    // Kaona Video seule : rien ne se passe, rien ne casse.
    const alone = createCross({ clients: () => [server], shell: () => null });
    assert.equal(alone.active, false);
    alone.start();
    alone.homeShown();
    await alone.refresh();
    assert.deepEqual(alone.home(), { shelves: [], films: [] });
    assert.equal(await alone.soundtrackFor({ title: 'Drive' }), null);
    assert.equal(alone.openInMusic('#/album/x'), false);
    console.log('✓ Recommandations croisées : les réponses de Vidéo, l’Accueil, données mobiles, serveur muet, appli seule');
}

// ----- app.js : le minuteur commun et les emplacements, lus dans le code --------------------------
{
    const app = fs.readFileSync(path.join(ROOT, 'src/app/app.js'), 'utf8').replace(/\r\n/g, '\n');
    // Dans Kaolu Player, le minuteur est celui de la coquille : rien n'est armé ici.
    const apply = app.slice(app.indexOf('    function applySleepTimer(val) {'), app.indexOf('    function applyTheme('));
    assert.ok(apply.indexOf('const shared = joinSharedSleep();') < apply.indexOf('clearTimeout(sleepTimeout);'), 'la coquille d’abord');
    assert.match(apply, /if \(shared\) \{[\s\S]*?shared\.cancel\(\);[\s\S]*?shared\.set\(\{ end: true \}, 'video'\);[\s\S]*?shared\.set\(\{ minutes: mins \}, 'video'\);[\s\S]*?return;\n        \}\n        clearTimeout\(sleepTimeout\);/);
    assert.match(app, /shared\.join\('video', \{[\s\S]*?onChange\(st\)[\s\S]*?stop\(\) \{\s*if \(!activeSession\) return false;\s*closePlayback\(\);/, 'à l’échéance : le lecteur se ferme, comme avant');
    assert.equal(app.split("sharedSleep()?.ended('video');").length, 3, 'la fin du programme est dite à la coquille (mpv et la page)');
    // Seule, Kaona Video garde ses choix ; dans Kaolu Player, ceux des deux modes.
    assert.match(app, /sharedSleep\(\) \? null : h\('option', \{ value: '90'/);
    assert.match(app, /\['off', 'Désactivée'\], \['end', sleepEndLabel\(\)\], \['15', '15 min'\], \['30', '30 min'\], \['45', '45 min'\], \['60', '60 min'\]\]/);
    assert.match(app, /: \[\['off', 'Désactivée'\], \['end', 'Fin du programme'\], \['15', '15 min'\], \['30', '30 min'\], \['60', '60 min'\], \['90', '90 min'\]\];/);
    assert.match(app, /if \(!shared\) return 'Fin du programme';/);
    // Les recommandations : après l'affichage de l'Accueil, et seulement dans Kaolu Player.
    assert.match(app, /if \(cross\.active && clients\.size > 0\) \{\s*crossHomeSlot = h\('div', \{ class: 'cross-home' \}\);\s*main\.append\(crossHomeSlot\);\s*fillCrossHome\(\);\s*cross\.homeShown\(\);/);
    assert.match(app, /if \(cross\.active && \(item\.type === 'Movie' \|\| item\.type === 'Series'\)\) wrap\.append\(crossSoundtrack\(item\)\);/);
    const css = fs.readFileSync(path.join(ROOT, 'src/theme.css'), 'utf8');
    assert.match(css, /\.cross-home:empty,\s*\.cross-ost-slot:empty \{\s*display: none;/, 'vide, l’emplacement ne prend aucune place');
    console.log('✓ Kaolu Player : le minuteur de veille passe par la coquille, les emplacements des recommandations');
}
