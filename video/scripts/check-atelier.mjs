// L'Atelier (atelier.js) : le MediaInfo de l'appareil dit tel quel, la page, le choix d'un fichier,
// le glisser-déposer qui inspecte au lieu de lire, et les accroches dans app.js et scan.rs.
// Importé par check.mjs ; se lance aussi seul (node scripts/check-atelier.mjs).

import assert from 'node:assert/strict';
import fs from 'node:fs';

const saved = { document: globalThis.document, Node: globalThis.Node };
class FakeNode {
    constructor(tag, text = '') {
        Object.assign(this, { tagName: tag, className: '', textContent: text, children: [], attrs: {}, listeners: {}, style: { setProperty() {} }, dataset: {}, innerHTML: '' });
    }
    append(...k) { for (const c of k) this.children.push(c); }
    replaceChildren(...k) { this.children = []; this.append(...k); }
    querySelector() { return null; }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
    fire(t, e = {}) { return Promise.all((this.listeners[t] || []).map((f) => f(e))); }
    all() { return this.children.flatMap((c) => [c, ...(c.all ? c.all() : [])]); }
    text() { return [this.textContent, ...this.children.map((c) => (c.text ? c.text() : ''))].join(' ').replace(/\s+/g, ' '); }
}
globalThis.Node = FakeNode;
globalThis.document = { createElement: (t) => new FakeNode(t), createTextNode: (t) => new FakeNode('#text', t) };

const { atelierPage, mediaInfoStatusLabel, isAtelierVideo, staffView, canUseNasAtelier } = await import('../src/app/atelier.js');
const tick = () => new Promise((r) => setTimeout(r, 0));

// Ce que dit la page du MediaInfo de l'appareil.
assert.equal(mediaInfoStatusLabel({ mediainfo: { path: 'C:\\K\\lib\\mediainfo.exe', version: '26.10', bundled: true } }), 'MediaInfo 26.10, livré avec Kaona Player.');
assert.equal(mediaInfoStatusLabel({ mediainfo: { path: 'mediainfo', version: '24.06', bundled: false } }), 'MediaInfo 24.06, installé sur cet ordinateur.');
assert.match(mediaInfoStatusLabel({ mediainfo: null }), /Pas de MediaInfo/);
assert.match(mediaInfoStatusLabel(null), /Pas de MediaInfo/);

// Les fichiers qu'on y dépose.
assert.ok(isAtelierVideo('D:\\Séries\\Bref\\S02E01.mkv') && isAtelierVideo('/x/Film.M2TS'));
assert.ok(!isAtelierVideo('C:\\x\\film.srt') && !isAtelierVideo('C:\\x\\affiche.jpg') && !isAtelierVideo(''));

// La page : l'état, « Choisir un fichier… » qui ouvre le panneau, la liste des vidéos de l'ordinateur.
{
    const opened = [];
    const page = atelierPage({
        platform: { localToolsStatus: async () => ({ mediainfo: { path: 'x', version: '26.10', bundled: true } }) },
        localVideos: [{ title: 'Le Jeu', year: 2018, path: 'E:\\films\\Le Jeu.mkv', size: 2e9 }],
        openInfo: (v) => opened.push(v.path),
        pickFile: async () => 'F:\\Séries\\Severance\\S01E01.mkv',
        toast: () => assert.fail('pas de message'),
    });
    await tick();
    const t = page.text();
    assert.ok(t.includes('Atelier') && t.includes('Infos techniques') && t.includes('MediaInfo 26.10, livré avec Kaona Player.'), t);
    assert.ok(t.includes('Assembler un film') && t.includes('Assembler…') && !t.includes('Bientôt'), 'Assembler un film ouvert');
    assert.ok(t.includes('jamais modifiés'), 'L’original n’est jamais touché, la page le dit');
    const choose = page.all().find((n) => n.tagName === 'button' && n.text().includes('Choisir un fichier'));
    await choose.fire('click');
    await tick();
    const row = page.all().find((n) => n.className === 'video-row');
    await row.fire('click');
    assert.deepEqual(opened, ['F:\\Séries\\Severance\\S01E01.mkv', 'E:\\films\\Le Jeu.mkv']);
}

// Hors de l'application (navigateur), et sans vidéo indexée.
{
    const page = atelierPage({ platform: {}, localVideos: [], openInfo() {}, pickFile: async () => null, toast() {} });
    const t = page.text();
    assert.ok(t.includes('que dans l’application Kaona Player') && t.includes('Aucun dossier vidéo'), t);
}

// L'Atelier du lecteur réseau, « VIP Only » : caché au grand public, montré au VIP et à l'admin, caché à l'admin en aperçu.
{
    const cases = [
        ['grand public', { accountAdmin: false }, false],
        ['VIP', { vipReal: true, accountAdmin: false }, true],
        ['Admin', { adminReal: { ok: true, error: '' }, accountAdmin: true }, true],
        ['Admin sans le port admin', { vipReal: true, accountAdmin: true }, true],
        ['Admin en aperçu utilisateur standard', { adminReal: { ok: true, error: '' }, accountAdmin: true, preview: true }, false],
        ['Admin sans le port admin, en aperçu', { vipReal: true, accountAdmin: true, preview: true }, false],
        // L'appli passe toujours le rôle du compte (true ou false) : un port admin qui répond ne suffit pas.
        ['Port admin joint, compte pas administrateur', { adminReal: { ok: true, error: '' }, accountAdmin: false }, false],
    ];
    for (const [who, signals, shown] of cases) {
        const allowed = canUseNasAtelier(staffView(signals));
        assert.equal(allowed, shown, who);
        const page = atelierPage({ platform: {}, localVideos: [], openInfo() {}, pickFile: async () => null, toast() {}, nas: allowed ? () => true : false });
        await tick();
        assert.equal(page.text().includes('Assembler sur le NAS'), shown, who + ' : la carte');
    }
}

// Les accroches : la route, « Plus » et le menu (ordinateur seulement), le dépôt qui inspecte, MediaInfo livré d'abord.
{
    const appJs = fs.readFileSync(new URL('../src/app/app.js', import.meta.url), 'utf8');
    assert.ok(appJs.includes("add('#/atelier', 'tools', 'Atelier')") && appJs.includes("pcOnly(navItem('#/atelier'"), 'Entrées de l’Atelier');
    const flat = appJs.replace(/\s+/g, ' ');
    assert.ok(flat.includes("else if (route.name === 'atelier' && !platform.android && platform.os !== 'ios') main.append(") && flat.includes("/^#\\/atelier\\/assembler/.test(route.raw) ? atelierMergePage({") && flat.includes(': atelierPage({ platform, localVideos'), 'Les pages, ordinateur seulement');
    // L'Atelier du lecteur réseau : les trois accroches passent par la même règle (admin et VIP).
    assert.ok(flat.includes("/^#\\/atelier\\/nas/.test(route.raw) && nasAtelierAllowed() ? atelierMergePage({ platform: nasAtelierHost(),"), 'La page du NAS');
    assert.equal(flat.split('nas: nasAtelierAllowed() ? () => nasAtelierHost().ready() : false').length - 1, 2, 'La carte, sur l’Atelier et sur Fichiers locaux');
    assert.ok(flat.includes('staffView({ adminReal, vipReal, accountAdmin, preview: previewNonAdmin() })'), 'L’aperçu utilisateur standard compte');
    assert.ok(flat.includes("if (/^#\\/atelier\\/assembler/.test(route.raw) && atelierMergeDrop(paths)) return; if (isAtelierVideo(first)) openLocalFileInfoPanel({ path: first });"), 'Un dépôt sur l’Atelier inspecte, sur Assembler il ajoute');
    assert.ok(appJs.includes("if (atelierMergeWith(v.path)) go('#/atelier/assembler');"), 'Assembler depuis Fichiers de l’ordinateur');
    const lib = fs.readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
    for (const c of ['atelier_status', 'atelier_identify', 'atelier_free_space', 'atelier_merge', 'atelier_cancel', 'atelier_reveal']) assert.ok(lib.includes(`atelier::${c},`), c);
    const scan = fs.readFileSync(new URL('../src-tauri/src/scan.rs', import.meta.url), 'utf8');
    const cand = scan.slice(scan.indexOf('fn mediainfo_candidates()'));
    assert.ok(cand.indexOf('bundled_tool("mediainfo.exe")') < cand.indexOf('out.push("mediainfo".to_string())'), 'Le MediaInfo livré avant celui installé');
    assert.ok(scan.includes('pub async fn local_tools_status()') && scan.includes('"reader": reader'));
    assert.ok(lib.includes('scan::local_tools_status,'));
    const setup = fs.readFileSync(new URL('./setup-tools.mjs', import.meta.url), 'utf8');
    assert.ok(/sha256: '[0-9a-f]{64}'/.test(setup) && setup.includes('empreinte inattendue'), 'Version et empreinte notées, archive vérifiée');
}

// « Assembler un film » : atelier-core.js sur des sorties de mkvmerge -J et de MediaInfo (réduites),
// le cas de Nora : l'image d'un 1080p, l'Atmos d'un remux 4K.
{
    const core = await import('../src/app/atelier-core.js');
    const mkv = (dur, tracks, chapters = 4) => ({ container: { recognized: true, supported: true, type: 'Matroska', properties: { duration: dur } }, tracks, chapters: [{ num_entries: chapters }] });
    const v = (id, dim, dd) => ({ id, type: 'video', codec: 'HEVC/H.265/MPEG-H', properties: { number: id + 1, language: 'eng', language_ietf: 'en-US', default_track: true, pixel_dimensions: dim, default_duration: dd, tag_bps: '3048686' } });
    const a = (id, lang, name, ch, def = false, codec = 'E-AC-3', bps = '768000') => ({ id, type: 'audio', codec, properties: { number: id + 1, language_ietf: lang, track_name: name, audio_channels: ch, default_track: def, tag_bps: bps } });
    const s = (id, lang, name, forced = false) => ({ id, type: 'subtitles', codec: 'SubRip/SRT', properties: { number: id + 1, language_ietf: lang, track_name: name, forced_track: forced } });
    const D = 3434752000000; // 57 min 14 s
    const film1080 = core.readFile('E:\\Films\\Film 1080p.mkv', mkv(D, [v(0, '1920x804', 41708333), a(1, 'fr-FR', 'VFF 5.1', 6, true, 'AC-3', '640000'), s(2, 'fr-FR', 'Forcés', true)]), { size: 8e9 });
    const remux4k = core.readFile('F:\\Remux\\Film 2160p.mkv', mkv(D + 400000000, [v(0, '3840x2160', 41708333), a(1, 'en-US', 'TrueHD 7.1', 8, true, 'TrueHD Atmos', '4500000'), a(2, 'fr-FR', '', 6, false, 'E-AC-3', '768000')]), {
        size: 60e9,
        mi: [{ '@type': 'General' }, { '@type': 'Video', ID: '1', HDR_Format: 'Dolby Vision, Version 1.0, Profile 8.1', HDR_Format_Compatibility: 'HDR10' }, { '@type': 'Audio', ID: '2', Format_Commercial_IfAny: 'Dolby TrueHD with Dolby Atmos' }, { '@type': 'Audio', ID: '3', Format_Commercial_IfAny: 'Dolby Digital Plus with Dolby Atmos' }],
    });
    assert.equal(core.fmtFps(film1080.fps), '23,976');
    assert.equal(core.fmtFps(25), '25');
    assert.equal(remux4k.tracks[0].hdr, 'Dolby Vision · HDR10');
    assert.equal(core.trackSummary(remux4k.tracks[1]), 'TrueHD Atmos · 7.1');
    assert.equal(core.trackSummary(remux4k.tracks[2]), 'E-AC-3 Atmos · 5.1', 'L’Atmos en DD+ vient de MediaInfo (mkvmerge -J ne le dit pas)');
    assert.equal(core.trackSummary(film1080.tracks[0]), 'HEVC · 1920×804 · 23,976 i/s');
    assert.equal(core.langLabel('fr-CA'), 'Français (Canada)');
    assert.equal(core.langLabel('eng'), 'Anglais');

    const files = [film1080, remux4k];
    let plan = core.newPlan(files);
    assert.deepEqual(plan.map((e) => `${e.key}:${e.type}:${e.keep}`), ['0:0:video:true', '1:0:video:false', '0:1:audio:true', '1:1:audio:false', '1:2:audio:false', '0:2:subtitles:true'], 'Le film de base gardé, l’autre à cocher, rangés par type');
    // Cocher l'Atmos du 4K (par défaut dans son fichier) ne fait pas deux pistes audio par défaut.
    const ticked = core.keepTrack(plan, '1:1', true);
    assert.deepEqual(ticked.filter((e) => e.type === 'audio' && e.keep).map((e) => [e.key, e.default]), [['0:1', true], ['1:1', false]]);
    assert.deepEqual(core.checkPlan(files, ticked), []);
    const twoDefaults = plan.map((e) => (e.key === '1:1' ? { ...e, keep: true } : e));
    assert.match(core.checkPlan(files, twoDefaults)[0].text, /Plusieurs pistes audio « par défaut »/);
    // Des sous-titres seuls qui finissent avant le générique : un avertissement, pas un refus.
    const srt = core.readFile('G:\\Film.fr.mks', mkv(D * 0.9, [s(0, 'fr-FR', 'VF')]), { size: 1e5 });
    const pSrt = core.keepTrack(core.addFileToPlan(core.newPlan([film1080]), srt, 1), '1:0', true);
    const cSrt = core.checkPlan([film1080, srt], pSrt);
    assert.ok(cSrt.length === 1 && cSrt[0].level === 'warn' && /s’arrêtent .* avant la fin/.test(cSrt[0].text), JSON.stringify(cSrt));
    // Nora : on garde l'image du 1080p, on prend l'Atmos du 4K, en premier et par défaut ; la VF reste.
    plan = plan.map((e) => (e.key === '1:1' ? { ...e, keep: true } : e));
    plan = core.movePlan(plan, '1:1', -1);
    plan = core.setDefault(plan, '1:1', true);
    assert.deepEqual(plan.filter((e) => e.type === 'audio').map((e) => [e.key, e.default]), [['1:1', true], ['0:1', false], ['1:2', false]], 'Monté en tête, seul par défaut');
    assert.deepEqual(core.movePlan(plan, '0:0', -1), plan, 'La première vidéo ne monte pas plus haut');
    assert.deepEqual(core.checkPlan(files, plan), [], 'Même cadence, 0,4 s d’écart : rien à dire');
    const { args, inputs } = core.mergeArgs(files, plan);
    assert.deepEqual(inputs, ['E:\\Films\\Film 1080p.mkv', 'F:\\Remux\\Film 2160p.mkv']);
    assert.deepEqual(args, [
        '--video-tracks', '0', '--audio-tracks', '1', '--subtitle-tracks', '2',
        '--language', '0:en-US', '--track-name', '0:', '--default-track-flag', '0:1',
        '--language', '1:fr-FR', '--track-name', '1:VFF 5.1', '--default-track-flag', '1:0',
        '--language', '2:fr-FR', '--track-name', '2:Forcés', '--default-track-flag', '2:0', '--forced-display-flag', '2:1',
        'E:\\Films\\Film 1080p.mkv',
        '--no-video', '--audio-tracks', '1', '--no-subtitles', '--no-chapters', '--no-global-tags', '--no-attachments',
        '--language', '1:en-US', '--track-name', '1:TrueHD 7.1', '--default-track-flag', '1:1',
        'F:\\Remux\\Film 2160p.mkv',
        '--track-order', '0:0,1:1,0:1,0:2',
    ]);
    // Un décalage sur une piste audio.
    const delayed = plan.map((e) => (e.key === '1:1' ? { ...e, delayMs: -120 } : e));
    assert.ok(core.mergeArgs(files, delayed).args.join(' ').includes('--sync 1:-120'));
    // Garde-fous : une version à 25 i/s, une autre durée, rien de coché, la place.
    const pal = core.readFile('G:\\Film PAL.mkv', mkv(D, [v(0, '1920x1080', 40000000), a(1, 'fr-FR', 'VF', 6)]), { size: 9e9 });
    let p2 = core.addFileToPlan(core.newPlan([film1080]), pal, 1).map((e) => (e.key === '1:1' ? { ...e, keep: true } : e));
    let c = core.checkPlan([film1080, pal], p2);
    assert.equal(c.length, 1);
    assert.equal(c[0].level, 'error');
    assert.match(c[0].text, /25 i\/s, la vidéo à 23,976 i\/s.*Atmos/);
    const audioOnlyPal = core.readFile('G:\\VF PAL.mka', mkv(D / 1.0427, [a(0, 'fr-FR', 'VF', 6)]), { size: 1e9 });
    p2 = core.addFileToPlan(core.newPlan([film1080]), audioOnlyPal, 1).map((e) => (e.key === '1:0' ? { ...e, keep: true } : e));
    c = core.checkPlan([film1080, audioOnlyPal], p2);
    assert.ok(c[0].level === 'error' && /autre cadence/.test(c[0].text), 'Sans vidéo, la durée trahit le 25 i/s');
    const longer = core.readFile('G:\\Version longue.mkv', mkv(D + 12e9, [a(0, 'fr-FR', 'VF', 6)]), { size: 1e9 });
    p2 = core.addFileToPlan(core.newPlan([film1080]), longer, 1).map((e) => (e.key === '1:0' ? { ...e, keep: true } : e));
    c = core.checkPlan([film1080, longer], p2);
    assert.ok(c[0].level === 'warn' && /12 s de plus/.test(c[0].text), JSON.stringify(c));
    assert.equal(core.checkPlan(files, plan.map((e) => ({ ...e, keep: false })))[0].level, 'error');
    const need = core.estimateBytes(files, plan);
    assert.ok(need > 3e9 && need < 5e9, `estimation ${need}`); // 3 Mb/s d’image + 0,64 + 4,5 + 0 Mb/s de son, 57 min
    assert.match(core.checkPlan(files, plan, { free: 2e9 }).at(-1).text, /Pas assez de place/);
    assert.equal(core.checkPlan(files, plan, { free: 500e9 }).length, 0);
    // Retirer un fichier renumérote ceux d'après.
    const three = core.addFileToPlan(plan, pal, 2);
    assert.ok(core.removeFileFromPlan(three, 1).every((e) => e.file !== 1 || e.key.startsWith('1:')) && core.removeFileFromPlan(three, 1).some((e) => e.key === '1:1' && e.type === 'audio' && !e.keep));
    assert.equal(core.outputPathFor('D:\\Films\\Le Jeu (2018).mkv'), 'D:\\Films\\Le Jeu (2018) (assemblé).mkv');
    assert.equal(core.outputPathFor('/films/x.mp4'), '/films/x (assemblé).mkv');
    assert.equal(core.dirOf('D:\\Films\\a.mkv'), 'D:\\Films\\');

    // La page : un fichier ajouté, ses pistes listées, le bouton Assembler, puis l'assemblage lancé avec ces options.
    const { atelierMergePage, atelierMergeWith } = await import('../src/app/atelier-merge.js');
    const calls = [];
    const platform = {
        atelierIdentify: async () => mkv(D, [v(0, '1920x804', 41708333), a(1, 'fr-FR', 'VFF 5.1', 6, true, 'AC-3', '640000')]),
        localMediaInfo: async () => ({ size: 8e9, tracks: [] }),
        atelierFreeSpace: async () => 400e9,
        atelierMerge: async (args2, inputs2, out) => { calls.push({ args2, inputs2, out }); return 7; },
        onAtelierProgress() {}, onAtelierDone(fn) { doneFn = fn; },
    };
    let doneFn = null;
    globalThis.document.querySelector = () => null;
    assert.ok(atelierMergeWith('E:\\Films\\Film 1080p.mkv'));
    const toasts = [];
    const page = atelierMergePage({ platform, toast: (m) => toasts.push(m), go() {}, pickFile: async () => null, pickOutput: async () => null, openInfo() {}, play() {} });
    for (let i = 0; i < 20 && !page.text().includes('Pistes du nouveau fichier'); i++) await tick();
    const t2 = page.text();
    assert.ok(t2.includes('Film de base') && t2.includes('HEVC · 1920×804 · 23,976 i/s') && t2.includes('AC-3 · 5.1 · Français'), t2);
    const go = page.all().find((n) => n.tagName === 'button' && n.text().includes('Assembler'));
    assert.ok(go && !go.disabled, 'Assembler possible');
    await go.fire('click');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].out, 'E:\\Films\\Film 1080p (assemblé).mkv');
    assert.deepEqual(calls[0].inputs2, ['E:\\Films\\Film 1080p.mkv']);
    // La fin : le nouveau fichier, ses actions, et l'avertissement sans conséquence de mkvmerge (UID) tu.
    doneFn({ job: 7, ok: true, cancelled: false, output: 'E:\\Films\\Film 1080p (assemblé).mkv', warnings: ["'x.mka': Could not keep a track's UID 1 because it is already allocated for another track."], errors: [] });
    const t3 = page.text();
    assert.ok(t3.includes('Nouveau fichier écrit') && t3.includes('Film 1080p (assemblé).mkv') && t3.includes('Afficher dans le dossier') && !t3.includes('UID'), t3);
    doneFn({ job: 7, ok: false, cancelled: false, output: 'x', warnings: [], errors: ['autre'] });
    assert.ok(page.text().includes('Film 1080p (assemblé).mkv'), 'Une fin déjà reçue ne repasse pas');
    assert.deepEqual(toasts, ['Film assemblé']);
}

// Lot 3, le lecteur réseau : l'hôte (atelier-nas.js) parle à kaona-api, la page ne montre que des noms, l'avancement se lit.
{
    const { createNasAtelier, nasPath } = await import('../src/app/atelier-nas.js');
    const { atelierMergePage, atelierMergeWith } = await import('../src/app/atelier-merge.js');
    const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
    const mk = (file, tracks) => ({ file_name: file, container: { recognized: true, supported: true, properties: { duration: 3434752000000 } }, tracks, chapters: [] });
    const calls = [];
    let jobs = [];
    const timers = [];
    const host = createNasAtelier({
        every: 1,
        setTimer: (fn) => timers.push(fn),
        search: async (q) => [{ rawId: A, title: 'Film', year: 2024, type: 'Movie' }, { rawId: 'x', title: 'Série', type: 'Series' }],
        call: async (p, opts = {}) => {
            calls.push([opts.method || 'GET', p, opts.body]);
            if (p === '/etat') return { configured: true, mkvmerge: '99.0', freeGb: 300, jobs };
            if (p === `/pistes/${A}`) return { itemId: A, title: 'Film', year: 2024, name: 'Film.2024.1080p.mkv', size: 8e9, json: mk('Film.2024.1080p.mkv', [{ id: 0, type: 'video', codec: 'HEVC/H.265/MPEG-H', properties: { number: 1, default_duration: 41708333, tag_bps: '3000000' } }, { id: 1, type: 'audio', codec: 'AC-3', properties: { number: 2, audio_channels: 6, default_track: true } }]), mi: [] };
            if (p === `/pistes/${B}`) return { itemId: B, title: 'Film', year: 2024, name: 'Film.2024.2160p.Remux.mkv', size: 60e9, json: mk('Film.2024.2160p.Remux.mkv', [{ id: 0, type: 'video', codec: 'HEVC/H.265/MPEG-H', properties: { number: 1, default_duration: 41708333 } }, { id: 1, type: 'audio', codec: 'E-AC-3', properties: { number: 2, audio_channels: 6, default_track: true, tag_bps: '768000' } }]), mi: [{ '@type': 'Audio', ID: '2', Format_Commercial_IfAny: 'Dolby Digital Plus with Dolby Atmos' }] };
            if (p === '/assembler') { jobs = [{ id: 4, name: opts.body.name, state: 'running', percent: 0, warnings: [], errors: [] }]; return { job: jobs[0] }; }
            throw new Error('inattendu ' + p);
        },
    });
    assert.ok(host.nas);
    assert.deepEqual(await host.findFilms('film'), [{ path: nasPath(A), title: 'Film', year: 2024 }], 'les films seulement');
    assert.ok(atelierMergeWith(nasPath(A), { nas: true }));
    const toasts = [];
    const page = atelierMergePage({ platform: host, toast: (m) => toasts.push(m), go() {}, pickFile: async () => null, openInfo() {}, play() {} });
    for (let i = 0; i < 20 && !page.text().includes('Pistes du nouveau fichier'); i++) await tick();
    let t = page.text();
    assert.ok(t.includes('Assembler un film sur le NAS') && t.includes('Film.2024.1080p.mkv') && t.includes('Nom du nouveau film') && !t.includes('nas:'), t);
    assert.ok(!page.all().some((n) => n.tagName === 'button' && n.text().includes('Changer')), 'pas de choix de dossier sur le NAS');
    // Ajouter le remux par la recherche : son Atmos (par MediaInfo du lecteur réseau).
    page.all().find((n) => n.tagName === 'button' && n.text().includes('Ajouter un film du NAS')).fire('click');
    assert.ok(page.all().some((n) => n.className === 'atelier-merge__find'), 'la recherche s’ouvre');
    const { atelierMergeDrop } = await import('../src/app/atelier-merge.js');
    assert.equal(atelierMergeDrop(['C:\\x.mkv']), false, 'pas de dépôt de fichier de l’ordinateur sur le NAS');
    // (la recherche elle-même : un délai ; on ajoute directement comme le ferait un clic sur un résultat)
    await host.atelierIdentify(nasPath(B));
    const { readFile, trackSummary } = await import('../src/app/atelier-core.js');
    const remux = readFile(nasPath(B), (await host.atelierIdentify(nasPath(B))), { size: 60e9, mi: (await host.localMediaInfo(nasPath(B))).tracks });
    assert.equal(remux.name, 'Film.2024.2160p.Remux.mkv');
    assert.equal(trackSummary(remux.tracks[1]), 'E-AC-3 Atmos · 5.1');
    // Assembler : les fichiers deviennent « nas:<rang> », le nom proposé, l'estimation ; puis l'avancement et la fin.
    const go = page.all().find((n) => n.tagName === 'button' && n.text().includes('Assembler') && !n.text().includes('NAS'));
    await go.fire('click');
    const sent = calls.find((c) => c[1] === '/assembler');
    assert.deepEqual(sent[2].items, [A]);
    assert.equal(sent[2].name, 'Film (2024) - Atelier');
    assert.ok(sent[2].args.includes('nas:0') && !sent[2].args.some((a) => a.startsWith('nas:a')), JSON.stringify(sent[2].args));
    assert.ok(sent[2].bytes > 1e9);
    jobs[0].percent = 40;
    await timers.shift()();
    jobs[0] = { ...jobs[0], state: 'done', percent: 100 };
    await timers.shift()();
    t = page.text();
    assert.ok(t.includes('rangé dans l’Atelier du NAS') && t.includes('Film (2024) - Atelier') && t.includes('Jellyfin'), t);
    assert.deepEqual(toasts, ['Film assemblé sur le NAS']);
}

globalThis.document = saved.document;
globalThis.Node = saved.Node;
console.log('✓ Atelier : MediaInfo de l’appareil dit tel quel, page, choisir un fichier, dépôt qui inspecte, ordinateur seulement, MediaInfo livré d’abord ; Assembler : pistes, Atmos par MediaInfo, 25 contre 23,976 refusé, durées, place, options de mkvmerge, page ; NAS : hôte kaona-api, noms seuls, recherche, avancement');
