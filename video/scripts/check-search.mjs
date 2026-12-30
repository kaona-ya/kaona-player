// La recherche (Lucas, 25 nov.) : « Déjà sur Kaona » d'abord et jamais remplacé par les résultats de TMDB
// arrivés après ; les réponses d'une frappe d'avant ignorées. Et le son montré sur la fiche : la piste
// principale du film, pas la première (un FLAC 2.0 de commentaire ne fait plus « FLAC »).

import assert from 'node:assert/strict';
import { askable, createLatest, externalGroups, searchSectionOrder } from '../src/app/search-core.js';
import { createKaonaClient } from '../src/kaona-client/index.js';
import { pickMainAudio, mainAudioTag, audioRank, inspectMediaStreams } from '../src/sources/jellyfin.js';
import { formatLogoList, formatLogoRowHtml } from '../src/app/format-logos.js';

// ----- La dernière frappe gagne, même quand les réponses arrivent dans le désordre -----
{
    const latest = createLatest();
    const painted = [];
    const later = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));
    const search = async (q, ms) => {
        const token = latest.next();
        const res = await later(ms, q);
        if (latest.isCurrent(token)) painted.push(res);
    };
    // « Ter » répond après « Terminator » : il ne doit rien dessiner.
    await Promise.all([search('Ter', 40), search('Terminator', 5)]);
    assert.deepEqual(painted, ['Terminator']);
}

// ----- L'ordre : Kaona d'abord, TMDB dessous -----
assert.deepEqual(searchSectionOrder({ external: true }), ['local', 'external']);
assert.deepEqual(searchSectionOrder({ external: false }), ['local']);

// ----- Ce qui manque : ni ce que Seerr dit disponible, ni ce que Kaona montre déjà -----
{
    const local = [{ type: 'Movie', tmdbId: '218' }];
    const results = [
        { tmdbId: 218, mediaType: 'movie', title: 'Terminator', status: 0 }, // déjà sur Kaona (Seerr ne le sait pas)
        { tmdbId: 280, mediaType: 'movie', title: 'Terminator 2', status: 5 }, // disponible pour Seerr
        { tmdbId: 87, mediaType: 'movie', title: 'Terminator 3', status: 0 },
        { tmdbId: 218, mediaType: 'tv', title: 'Une série au même numéro', status: 0 }, // autre espace de numéros
        { tmdbId: 5, mediaType: 'tv', title: 'The Sarah Connor Chronicles', status: 4 },
    ];
    const groups = externalGroups(results, local);
    assert.deepEqual(groups.map(([label, list]) => [label, list.map((r) => r.title)]), [
        ['Séries', ['Une série au même numéro', 'The Sarah Connor Chronicles']],
        ['Films', ['Terminator 3']],
    ]);
    assert.deepEqual(externalGroups([{ tmdbId: 218, mediaType: 'movie', status: 0 }], local), []);
    assert.deepEqual(externalGroups(null, null), []);
}

// ----- « Demander » : un titre absent, là en partie ou effacé ; ni demandé, ni en cours, ni là, ni bloqué -----
assert.deepEqual([null, 0, undefined, 4, 7].map(askable), [true, true, true, true, true]);
assert.deepEqual([2, 3, 5, 6].map(askable), [false, false, false, false]);

// ----- La recherche : une connexion qui échoue est retentée une fois, une erreur du serveur jamais -----
{
    const db = { settings: { get: async (k, d = null) => (k === 'kaona:session' ? { token: 't', user: { id: 'u1' } } : d), set: async () => {} } };
    const run = async (answers) => {
        let calls = 0;
        const client = createKaonaClient({
            db,
            baseUrl: 'https://api.test',
            fetchImpl: async (url) => {
                if (!String(url).includes('/v1/video/recherche')) return { ok: true, status: 200, json: async () => ({}) };
                const a = answers[calls++];
                if (a === 'coupé') throw new TypeError('coupé');
                return { ok: a === 200, status: a, json: async () => (a === 200 ? { results: [1] } : { error: 'panne' }) };
            },
        });
        await client.load();
        const out = await client.searchTitles({ q: 'abc' }).catch((e) => e.message);
        return [calls, out.results ? 'ok' : 'erreur'];
    };
    const [once, twice, server] = await Promise.all([run(['coupé', 200]), run(['coupé', 'coupé', 200]), run([502, 200])]);
    assert.deepEqual(once, [2, 'ok']);
    assert.deepEqual(twice, [2, 'erreur']);
    assert.deepEqual(server, [1, 'erreur']);
}

// ----- Le son de la fiche : la piste principale -----
{
    const t = (codec, extra = {}) => ({ codec, profile: '', title: '', channels: 2, isDefault: false, isAtmos: false, badge: codec, ...extra });
    // Lucas : un film avec un FLAC 2.0 en premier et le TrueHD Atmos ensuite.
    const flacFirst = [t('FLAC', { channels: 2, isDefault: true, title: 'Commentaire audio' }), t('TRUEHD', { channels: 8, isAtmos: true, badge: 'TrueHD Atmos' })];
    assert.equal(pickMainAudio(flacFirst).codec, 'TRUEHD');
    // Un FLAC 2.0 qui n'est pas un commentaire, mais à côté d'un DTS-HD MA : le DTS-HD MA.
    const flacStereo = [t('FLAC', { isDefault: true }), t('DTS', { profile: 'DTS-HD MA', channels: 8, badge: 'DTS-HD' })];
    assert.equal(mainAudioTag(pickMainAudio(flacStereo)), 'DTS-HD MA');
    // Le FLAC seul : c'est bien le son du film.
    assert.equal(mainAudioTag(pickMainAudio([t('FLAC', { channels: 6 })])), 'FLAC');
    // Que des commentaires : le meilleur quand même.
    assert.equal(pickMainAudio([t('AC3', { title: 'Director’s commentary' })]).codec, 'AC3');
    // L'ordre de Lucas.
    const order = [
        t('TRUEHD', { isAtmos: true }),
        t('EAC3', { isAtmos: true }),
        t('DTS', { profile: 'DTS:X' }),
        t('TRUEHD'),
        t('DTS', { profile: 'DTS-HD MA' }),
        t('DTS'),
        t('EAC3'),
        t('AC3'),
        t('FLAC'),
    ].map(audioRank);
    for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] > order[i], `rang ${i}`);
    // À rang égal : la piste par défaut, puis plus de canaux.
    const tie = [t('EAC3', { channels: 6, lang: 'eng' }), t('EAC3', { channels: 6, isDefault: true, lang: 'fre' })];
    assert.equal(pickMainAudio(tie).lang, 'fre');
    assert.equal(pickMainAudio([t('AC3', { channels: 2 }), t('AC3', { channels: 6 })]).channels, 6);
    assert.equal(pickMainAudio([]), null);

    // Par inspectMediaStreams : un commentaire FLAC en tête du fichier.
    const info = inspectMediaStreams({
        Id: 'm',
        MediaSources: [
            {
                Id: 's',
                Container: 'mkv',
                MediaStreams: [
                    { Type: 'Video', Codec: 'hevc', Width: 3840, Height: 2160, VideoRangeType: 'DOVIWithHDR10', DvProfile: 8 },
                    { Type: 'Audio', Index: 1, Codec: 'flac', Channels: 2, Title: 'Commentary', IsDefault: true },
                    { Type: 'Audio', Index: 2, Codec: 'truehd', Profile: 'Dolby TrueHD + Dolby Atmos', Channels: 8 },
                ],
            },
        ],
    });
    assert.equal(info.audioTag, 'TrueHD Atmos');
    assert.equal(info.audioTracks[0].badge, 'FLAC'); // les pistes elles-mêmes ne changent pas
}

// ----- Les logos de la fiche -----
{
    const keys = (fmt) => formatLogoList(fmt).map((l) => l.key);
    assert.deepEqual(keys({ dvProfile: 'P8', hdrType: 'Dolby Vision · HDR10', resolution: '4K UHD', audioTag: 'TrueHD Atmos' }), ['dv', 'hdr10', '4k', 'atmos']);
    assert.deepEqual(keys({ hdrType: 'HDR10+', resolution: '4K UHD', audioTag: 'DTS:X' }), ['hdr10plus', '4k', 'dtsx']);
    assert.deepEqual(keys({ hdrType: 'SDR', resolution: '1080p', audioTag: 'DTS-HD MA' }), ['hd', 'dtshdma']);
    // Les anciennes étiquettes (copies hors-ligne, démo) : « DTS-HD », « EAC3 », « Dolby Atmos », « FLAC 2.0 ».
    assert.deepEqual(keys({ audioTag: 'DTS-HD' }), ['dtshd']);
    assert.deepEqual(keys({ audioTag: 'EAC3' }), ['ddp']);
    assert.deepEqual(keys({ audioTag: 'AC3' }), ['dd']);
    assert.deepEqual(keys({ audioTag: 'Dolby Atmos' }), ['atmos']);
    assert.deepEqual(keys({ audioTag: 'TrueHD' }), ['truehd']);
    assert.deepEqual(keys({ audioTag: 'FLAC 2.0' }), ['flac']);
    assert.deepEqual(keys({ audioTag: 'AAC' }), []);
    for (const l of formatLogoList({ dvProfile: 'P8', hdrType: 'HDR10+', resolution: '4K UHD', audioTag: 'TrueHD Atmos' })) {
        assert.ok(l.svg.startsWith('<svg') && l.svg.includes('currentColor') && l.title, l.key);
    }
    // Un profil Dolby Vision piégé (serveur Jellyfin, copie hors-ligne) n'atteint jamais le HTML.
    const trap = `8<img src=https://x/p><a href=https://phish>"'`;
    const row = formatLogoRowHtml({ dvProfile: `P${trap}`, hdrType: 'Dolby Vision' });
    assert.ok(!/<img|<a |phish/.test(row), row);
    assert.equal(formatLogoList({ dvProfile: `P${trap}` })[0].title, 'Dolby Vision');
    assert.ok(formatLogoRowHtml({ dvProfile: 'P8' }).includes('<span class="kv-logo__note">P8</span>'));
    const dvOf = (DvProfile) => inspectMediaStreams({ MediaStreams: [{ Type: 'Video', DvProfile }] }).dvProfile;
    assert.equal(dvOf(8), 'P8');
    assert.equal(dvOf('5'), 'P5');
    assert.equal(dvOf(trap), '');
    assert.equal(dvOf(''), '');
    assert.equal(dvOf(8.5), '');
    assert.equal(dvOf(42), '');
}

console.log('✓ Recherche : Kaona d’abord, TMDB dessous, frappes d’avant ignorées ; son principal de la fiche et ses logos');
