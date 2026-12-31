// « Assembler un film » (Atelier) : ce qui se calcule sans écran ni Tauri, essayé dans scripts/check-atelier.mjs.
//   - readFile : un fichier tel que `mkvmerge -J` le décrit (atelier.rs), complété par MediaInfo (Atmos, HDR),
//     les deux rapprochés par le numéro de piste (mkvmerge `properties.number` = MediaInfo `ID`) ;
//   - newPlan / addFileToPlan : les pistes cochées, dans l'ordre du nouveau fichier ;
//   - checkPlan : les garde-fous (durées, cadences, place) ; une erreur bloque l'assemblage ;
//   - mergeArgs : les options de mkvmerge (sans -o, qu'atelier.rs ajoute avec --gui-mode).

import { L, getLang } from './i18n.js';
import { capital, systemLangName } from './profile.js';

const NS = 1e9;

/** Ce qu'on peut ajouter à un assemblage : des vidéos, mais aussi du son ou des sous-titres seuls (.mka, .srt…). */
const MERGE_EXT = ['mkv', 'mp4', 'm4v', 'mov', 'ts', 'm2ts', 'avi', 'webm', 'mpg', 'mpeg', 'vob', 'mka', 'mks', 'ac3', 'eac3', 'ec3', 'dts', 'thd', 'truehd', 'flac', 'm4a', 'aac', 'opus', 'srt', 'ass', 'ssa', 'sup'];
export function isMergeSource(path) {
    return MERGE_EXT.includes(String(path || '').split('.').pop().toLowerCase());
}

export const TYPE_LABEL = { video: 'Vidéo', audio: 'Audio', subtitles: 'Sous-titres' };
const TYPE_ORDER = { video: 0, audio: 1, subtitles: 2 };

const LANG_NAMES = {
    fr: 'Français', fre: 'Français', fra: 'Français', en: 'Anglais', eng: 'Anglais', de: 'Allemand', ger: 'Allemand', deu: 'Allemand',
    es: 'Espagnol', spa: 'Espagnol', it: 'Italien', ita: 'Italien', ja: 'Japonais', jpn: 'Japonais', pt: 'Portugais', por: 'Portugais',
    nl: 'Néerlandais', dut: 'Néerlandais', nld: 'Néerlandais', ko: 'Coréen', kor: 'Coréen', zh: 'Chinois', chi: 'Chinois', zho: 'Chinois',
    ru: 'Russe', rus: 'Russe', und: 'Indéterminée',
};

/** « Français (Canada) » pour fr-CA, « Anglais » pour eng, dans la langue de l'interface ; le code tel quel s'il est inconnu. */
export function langLabel(code) {
    const c = String(code || '').trim();
    if (!c) return '';
    if (getLang() !== 'fr') return c.toLowerCase() === 'und' ? L('Indéterminée') : capital(systemLangName(c)) || c;
    const [base, region] = c.split('-');
    const name = LANG_NAMES[base.toLowerCase()];
    if (!name) return c;
    if (region && region.toUpperCase() === 'CA') return `${name} (Canada)`;
    if (region && region.toUpperCase() === 'BE') return `${name} (Belgique)`;
    return name;
}

export function fmtFps(fps) {
    if (!fps) return '';
    const r = Math.round(fps * 1000) / 1000;
    return (Number.isInteger(r) ? String(r) : r.toFixed(3).replace(/0+$/, '')).replace('.', ',');
}

export function fmtDuration(sec) {
    if (!(sec > 0)) return '';
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min ${String(r).padStart(2, '0')} s`;
}

function channelsLabel(n) {
    return { 1: '1.0', 2: '2.0', 3: '2.1', 6: '5.1', 7: '6.1', 8: '7.1' }[n] || (n ? `${n} canaux` : '');
}

function hdrLabel(mi) {
    const f = String((mi && (mi.HDR_Format || '')) + ' ' + ((mi && mi.HDR_Format_Compatibility) || ''));
    const out = [];
    if (/Dolby Vision/i.test(f)) out.push('Dolby Vision');
    if (/2094|HDR10\+/i.test(f)) out.push('HDR10+');
    else if (/2086|HDR10/i.test(f)) out.push('HDR10');
    if (!out.length && /HLG/i.test(String(mi && mi.transfer_characteristics))) out.push('HLG');
    return out.join(' · ');
}

const fileName = (p) => String(p || '').split(/[\\/]/).pop();

/**
 * Un fichier lu : `json` de `mkvmerge -J`, `mi` les pistes de MediaInfo (local_media_info, facultatif).
 * @returns {{ path, name, size, durationSec, fps, chapters, tracks: object[] }}
 */
export function readFile(path, json, { size = 0, mi = null } = {}) {
    const props = (json && json.container && json.container.properties) || {};
    const miTracks = Array.isArray(mi) ? mi : [];
    const miById = new Map();
    for (const t of miTracks) {
        const id = parseInt(t && t.ID, 10);
        if (Number.isFinite(id) && t['@type'] !== 'General') miById.set(id, t);
    }
    const tracks = ((json && json.tracks) || [])
        .filter((t) => t && TYPE_ORDER[t.type] !== undefined)
        .map((t) => {
            const p = t.properties || {};
            const m = miById.get(p.number) || null;
            const fps = t.type === 'video' && p.default_duration ? NS / p.default_duration : 0;
            const commercial = String((m && (m.Format_Commercial_IfAny || '')) + ' ' + ((m && m.Format_AdditionalFeatures) || ''));
            const atmos = t.type === 'audio' && (/atmos/i.test(t.codec || '') || /atmos|JOC/i.test(commercial) || /atmos/i.test(p.track_name || ''));
            return {
                id: t.id,
                number: p.number || 0,
                type: t.type,
                codec: String(t.codec || '').replace('HEVC/H.265/MPEG-H', 'HEVC').replace('AVC/H.264/MPEG-4p10', 'H.264').replace('SubRip/SRT', 'SRT'),
                lang: p.language_ietf || p.language || '',
                name: p.track_name || '',
                default: !!p.default_track,
                forced: !!p.forced_track,
                channels: p.audio_channels || 0,
                resolution: p.pixel_dimensions || '',
                fps,
                atmos,
                hdr: t.type === 'video' ? hdrLabel(m) : '',
                bps: Number(p.tag_bps) || (m && Number(m.BitRate)) || 0,
            };
        });
    const video = tracks.find((t) => t.type === 'video');
    const chapters = ((json && json.chapters) || []).reduce((n, c) => n + (c.num_entries || 0), 0);
    // Un film du lecteur réseau (« nas:<id> ») : le nom de son fichier, que kaona-api donne (jamais son dossier).
    const name = String(path).startsWith('nas:') && json && json.file_name ? fileName(json.file_name) : fileName(path);
    return { path, name, size, durationSec: props.duration ? props.duration / NS : 0, fps: video ? video.fps : 0, chapters, tracks };
}

/** « HEVC · 3840×1606 · 23,976 i/s · Dolby Vision », « E-AC-3 Atmos · 5.1 », « SRT · forcés ». */
export function trackSummary(t) {
    if (t.type === 'video') return [t.codec, t.resolution.replace('x', '×'), t.fps ? `${fmtFps(t.fps)} i/s` : '', t.hdr].filter(Boolean).join(' · ');
    if (t.type === 'audio') return [t.atmos && !/atmos/i.test(t.codec) ? `${t.codec} Atmos` : t.codec, channelsLabel(t.channels)].filter(Boolean).join(' · ');
    return t.codec;
}

const keyOf = (fileIndex, id) => `${fileIndex}:${id}`;

function entry(fileIndex, t, keep) {
    return { key: keyOf(fileIndex, t.id), file: fileIndex, id: t.id, type: t.type, keep, lang: t.lang, name: t.name, default: t.default, forced: t.forced, delayMs: 0 };
}

function sortByType(entries) {
    return entries
        .map((e, i) => [e, i])
        .sort((a, b) => TYPE_ORDER[a[0].type] - TYPE_ORDER[b[0].type] || a[1] - b[1])
        .map(([e]) => e);
}

/** Le plan de départ : toutes les pistes du film de base, gardées, dans leur ordre. */
export function newPlan(files) {
    let plan = [];
    files.forEach((f, i) => {
        plan = addFileToPlan(plan, f, i);
    });
    return plan;
}

/** Les pistes d'un fichier ajouté : celles du film de base gardées, celles des autres à cocher. */
export function addFileToPlan(plan, file, fileIndex) {
    const added = file.tracks.map((t) => entry(fileIndex, t, fileIndex === 0));
    return sortByType([...plan, ...added]);
}

/** Retire un fichier (jamais le film de base) et renumérote ceux d'après. */
export function removeFileFromPlan(plan, fileIndex) {
    return plan
        .filter((e) => e.file !== fileIndex)
        .map((e) => (e.file > fileIndex ? { ...e, file: e.file - 1, key: keyOf(e.file - 1, e.id) } : e));
}

/** Une seule piste par défaut par type : celle-ci, les autres non (mkvmerge ne le fait pas seul). */
export function setDefault(plan, key, on) {
    const target = plan.find((e) => e.key === key);
    if (!target) return plan;
    return plan.map((e) => (e.key === key ? { ...e, default: !!on } : on && e.type === target.type ? { ...e, default: false } : e));
}

/** Coche ou décoche une piste. Cochée, elle perd son « par défaut » s'il y en a déjà un de ce type parmi
 * celles gardées : on ne veut pas deux pistes audio par défaut (la première l'emporterait sans qu'on le voie). */
export function keepTrack(plan, key, on) {
    const target = plan.find((e) => e.key === key);
    if (!target) return plan;
    const clash = on && target.default && plan.some((e) => e.key !== key && e.keep && e.type === target.type && e.default);
    return plan.map((e) => (e.key === key ? { ...e, keep: !!on, default: clash ? false : e.default } : e));
}

/** Monte (-1) ou descend (+1) une piste parmi celles de son type. */
export function movePlan(plan, key, dir) {
    const i = plan.findIndex((e) => e.key === key);
    if (i < 0) return plan;
    let j = i + dir;
    while (j >= 0 && j < plan.length && plan[j].type !== plan[i].type) j += dir;
    if (j < 0 || j >= plan.length) return plan;
    const next = plan.slice();
    [next[i], next[j]] = [next[j], next[i]];
    return next;
}

const trackOf = (files, e) => (files[e.file] ? files[e.file].tracks.find((t) => t.id === e.id) : null);

/** La place que prendra le nouveau fichier, en octets (estimée par les débits, sinon la taille du fichier). */
export function estimateBytes(files, plan) {
    let total = 0;
    const videoFiles = new Set();
    for (const e of plan.filter((x) => x.keep)) {
        const f = files[e.file];
        const t = trackOf(files, e);
        if (!f || !t) continue;
        if (t.bps > 0 && f.durationSec > 0) total += (t.bps * f.durationSec) / 8;
        else if (t.type === 'video') videoFiles.add(e.file);
    }
    for (const i of videoFiles) total += files[i].size || 0;
    return Math.round(total * 1.02 + 50e6);
}

/**
 * Les garde-fous. `free` : la place libre là où s'écrit le fichier (null si inconnue).
 * @returns {{ level: 'error'|'warn', text: string }[]}
 */
export function checkPlan(files, plan, { free = null } = {}) {
    const out = [];
    const kept = plan.filter((e) => e.keep);
    if (!kept.length) return [{ level: 'error', text: 'Coche au moins une piste.' }];
    const videos = kept.filter((e) => e.type === 'video');
    if (!videos.length) out.push({ level: 'warn', text: 'Aucune piste vidéo cochée : le nouveau fichier n’aura que du son ou des sous-titres.' });
    if (videos.length > 1) out.push({ level: 'warn', text: 'Deux pistes vidéo cochées : la plupart des lecteurs ne montrent que la première.' });

    const ref = videos.length ? files[videos[0].file] : files[0];
    const refFps = videos.length ? (trackOf(files, videos[0]) || {}).fps || 0 : ref.fps;
    const others = [...new Set(kept.filter((e) => e.file !== (videos.length ? videos[0].file : 0)).map((e) => e.file))];
    for (const i of others) {
        const f = files[i];
        if (!f) continue;
        if (refFps && f.fps && Math.abs(f.fps - refFps) > 0.01) {
            out.push({
                level: 'error',
                text: L('« {nom} » est à {a} i/s, la vidéo à {b} i/s : ses pistes ne se recalent pas sans ré-encoder le son, ce qui perdrait l’Atmos. Prends une version à la même cadence.', { nom: f.name, a: fmtFps(f.fps), b: fmtFps(refFps) }),
            });
            continue;
        }
        // Des sous-titres seuls n'ont pas de cadence : ils peuvent finir avant le générique sans être décalés.
        const subsOnly = kept.filter((e) => e.file === i).every((e) => e.type === 'subtitles');
        if (ref.durationSec > 0 && f.durationSec > 0 && subsOnly) {
            const diff = f.durationSec - ref.durationSec;
            if (Math.abs(diff) > 2 && Math.abs(diff) / ref.durationSec > 0.03) {
                out.push({ level: 'warn', text: L(diff > 0 ? 'Les sous-titres de « {nom} » s’arrêtent {t} après la fin de la vidéo : vérifie qu’ils sont bien de la même version.' : 'Les sous-titres de « {nom} » s’arrêtent {t} avant la fin de la vidéo : vérifie qu’ils sont bien de la même version.', { nom: f.name, t: fmtDuration(Math.abs(diff)) }) });
            }
        } else if (ref.durationSec > 0 && f.durationSec > 0) {
            const diff = f.durationSec - ref.durationSec;
            const ratio = f.durationSec / ref.durationSec;
            if (Math.abs(ratio - 1) > 0.03) {
                out.push({
                    level: 'error',
                    text: L('« {nom} » dure {a}, la vidéo {b} ({pct} % d’écart) : c’est sans doute une autre cadence (25 contre 24 i/s), qui ne se recale pas sans ré-encoder. Prends une version à la même cadence.', { nom: f.name, a: fmtDuration(f.durationSec), b: fmtDuration(ref.durationSec), pct: Math.round(Math.abs(ratio - 1) * 1000) / 10 }),
                });
            } else if (Math.abs(diff) > 2) {
                out.push({
                    level: 'warn',
                    text: L(diff > 0 ? '« {nom} » dure {n} s de plus que la vidéo (autre montage, générique, logo ?) : vérifie la synchro en lisant le nouveau fichier, et règle un décalage au besoin.' : '« {nom} » dure {n} s de moins que la vidéo (autre montage, générique, logo ?) : vérifie la synchro en lisant le nouveau fichier, et règle un décalage au besoin.', { nom: f.name, n: Math.round(Math.abs(diff)) }),
                });
            }
        }
    }
    for (const type of ['audio', 'subtitles']) {
        if (kept.filter((e) => e.type === type && e.default).length > 1) out.push({ level: 'warn', text: L(type === 'audio' ? 'Plusieurs pistes audio « par défaut » : les lecteurs prendront la première. Gardes-en une seule.' : 'Plusieurs pistes de sous-titres « par défaut » : les lecteurs prendront la première. Gardes-en une seule.') });
    }
    for (const e of kept) {
        if (Math.abs(e.delayMs || 0) > 60000) out.push({ level: 'warn', text: 'Un décalage de plus d’une minute : est-ce bien voulu ?' });
    }
    if (free != null) {
        const need = estimateBytes(files, plan);
        if (free < need) out.push({ level: 'error', text: L('Pas assez de place sur le disque : il faut environ {a} Go, {b} Go sont libres.', { a: Math.ceil(need / 1e9), b: Math.floor(free / 1e9) }) });
    }
    return out;
}

/** Les options de mkvmerge pour ce plan, et les fichiers qu'il lit (dans l'ordre). */
export function mergeArgs(files, plan) {
    const kept = plan.filter((e) => e.keep);
    const used = files.map((_, i) => i).filter((i) => kept.some((e) => e.file === i));
    const base = used.length ? used[0] : 0;
    const args = [];
    for (const i of used) {
        const mine = kept.filter((e) => e.file === i);
        const ids = (type) => mine.filter((e) => e.type === type).map((e) => e.id);
        for (const [type, only, none] of [['video', '--video-tracks', '--no-video'], ['audio', '--audio-tracks', '--no-audio'], ['subtitles', '--subtitle-tracks', '--no-subtitles']]) {
            const list = ids(type);
            if (list.length) args.push(only, list.join(','));
            else args.push(none);
        }
        // Les pièces jointes (polices des sous-titres ASS) du fichier qui donne des sous-titres ; chapitres et
        // étiquettes du seul film de base.
        if (i !== base) {
            args.push('--no-chapters', '--no-global-tags');
            if (!ids('subtitles').length) args.push('--no-attachments');
        }
        for (const e of mine) {
            if (e.lang) args.push('--language', `${e.id}:${e.lang}`);
            args.push('--track-name', `${e.id}:${e.name || ''}`);
            args.push('--default-track-flag', `${e.id}:${e.default ? 1 : 0}`);
            if (e.type === 'subtitles') args.push('--forced-display-flag', `${e.id}:${e.forced ? 1 : 0}`);
            if (e.delayMs && e.type !== 'video') args.push('--sync', `${e.id}:${Math.round(e.delayMs)}`);
        }
        args.push(files[i].path);
    }
    if (kept.length) args.push('--track-order', kept.map((e) => `${used.indexOf(e.file)}:${e.id}`).join(','));
    return { args, inputs: used.map((i) => files[i].path) };
}

/** Le nom proposé : à côté du film de base, « <nom> (assemblé).mkv ». */
export function outputPathFor(basePath) {
    const p = String(basePath || '');
    const cut = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
    const dir = p.slice(0, cut + 1);
    const stem = p.slice(cut + 1).replace(/\.[^.]+$/, '');
    return `${dir}${L('{nom} (assemblé)', { nom: stem })}.mkv`;
}

export function dirOf(path) {
    const p = String(path || '');
    const cut = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'));
    return cut > 0 ? p.slice(0, cut + 1) : p;
}
