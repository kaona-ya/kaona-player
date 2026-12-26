// The admin's dashboard (Administration page): the rows of the library table,
// from the items kaona-api reads in Jellyfin (GET /admin/v1/bibliotheque),
// with their filters and sorts. The video badges come from
// inspectMediaStreams, as in the player: same labels, same colours.

import { inspectMediaStreams } from '../sources/jellyfin.js';
import { langKey, langShort, langName } from './profile.js';
import { L, dateLocale, getLang } from './i18n.js';
import { fmtBytes, fmtRuntime } from './dom.js';

const CHANNELS = { 1: '1.0', 2: '2.0', 3: '2.1', 6: '5.1', 7: '6.1', 8: '7.1' };
const FR_EN = new Set(['fre', 'eng']);

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// An audio track's codec as people say it ("TrueHD Atmos", "DTS-HD MA"), and its family for the filters.
export function audioCodec(s = {}) {
    const codec = String(s.Codec || '').toLowerCase();
    const profile = String(s.Profile || '');
    const titles = `${s.Title || ''} ${s.DisplayTitle || ''}`;
    const atmos = /atmos/i.test(profile) || /atmos/i.test(titles);
    if (codec === 'truehd') return { name: atmos ? 'TrueHD Atmos' : 'TrueHD', family: 'truehd', atmos };
    if (codec === 'eac3') return { name: atmos ? 'E-AC-3 Atmos' : 'E-AC-3', family: 'eac3', atmos };
    if (codec === 'ac3') return { name: 'AC-3', family: 'ac3', atmos: false };
    if (codec === 'dts' || codec === 'dca') {
        if (/DTS[:-]X/i.test(`${profile} ${titles}`)) return { name: 'DTS:X', family: 'dtshd', atmos: false };
        if (/\bMA\b|Master Audio/i.test(profile) || /DTS-HD MA/i.test(titles)) return { name: 'DTS-HD MA', family: 'dtshd', atmos: false };
        if (/HRA|High Resolution/i.test(profile)) return { name: 'DTS-HD HRA', family: 'dtshd', atmos: false };
        return { name: 'DTS', family: 'dts', atmos: false };
    }
    if (codec === 'aac') return { name: 'AAC', family: 'aac', atmos: false };
    const other = { flac: 'FLAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis' };
    if (other[codec]) return { name: other[codec], family: 'other', atmos: false };
    if (codec.startsWith('pcm')) return { name: 'PCM', family: 'other', atmos: false };
    return { name: codec ? codec.toUpperCase() : '?', family: 'other', atmos: false };
}

export function channelsLabel(s = {}) {
    const layout = String(s.ChannelLayout || '').toLowerCase();
    const m = /(\d)\.(\d)/.exec(layout);
    if (m) return `${m[1]}.${m[2]}`;
    if (layout === 'stereo') return '2.0';
    if (layout === 'mono') return '1.0';
    return CHANNELS[s.Channels] || (s.Channels ? `${s.Channels} can.` : '');
}

function rangeOf(info) {
    if (info.dvProfile) return { key: 'dv', label: info.dvProfile === 'DV' ? 'Dolby Vision' : `Dolby Vision ${info.dvProfile}` };
    if (info.hdrType === 'HDR10+') return { key: 'hdr10plus', label: 'HDR10+' };
    if (info.hdrType === 'HDR10') return { key: 'hdr10', label: 'HDR10' };
    if (info.hdrType === 'HLG') return { key: 'hlg', label: 'HLG' };
    if (info.hdrType === 'SDR') return { key: 'sdr', label: 'SDR' };
    return { key: '', label: '' };
}

export function buildLibraryRows(items = []) {
    return (Array.isArray(items) ? items : []).map((it) => {
        const info = inspectMediaStreams(it);
        const sources = Array.isArray(it.MediaSources) ? it.MediaSources : [];
        const streams = (sources[0] && sources[0].MediaStreams) || [];
        const audio = streams
            .filter((s) => s.Type === 'Audio')
            .map((s) => {
                const c = audioCodec(s);
                const ch = channelsLabel(s);
                return { label: ch ? `${c.name} ${ch}` : c.name, family: c.family, atmos: c.atmos, lang: langKey(s.Language) || 'und', short: langShort(s.Language) };
            });
        const subtitles = streams
            .filter((s) => s.Type === 'Subtitle')
            .map((s) => ({ lang: langKey(s.Language) || 'und', short: langShort(s.Language), external: !!s.IsExternal, forced: !!s.IsForced }));
        const picture = streams.find((s) => s.Type === 'Video') || {};
        const episode = it.Type === 'Episode';
        return {
            id: it.Id,
            type: episode ? 'Episode' : 'Movie',
            title: String(it.Name || ''),
            series: episode ? { name: String(it.SeriesName || ''), season: it.ParentIndexNumber ?? null, episode: it.IndexNumber ?? null } : null,
            year: it.ProductionYear || null,
            // What the player's badges read (renderBadges), and the range for the filters.
            dvProfile: info.dvProfile,
            hdrType: info.hdrType,
            resolution: info.resolution,
            range: rangeOf(info),
            videoCodec: info.videoCodec,
            bitDepth: info.bitDepth,
            hasAiSubtitles: info.hasAiSubtitles,
            audio,
            subtitles,
            size: info.size,
            bitrate: info.bitrate,
            container: info.container,
            versions: sources.length,
            dateAdded: it.DateCreated || null,
            lastPlayed: it.LastPlayedDate || null,
            path: String((sources[0] && sources[0].Path) || it.Path || ''),
            oneAudio: audio.length === 1,
            noSubsFrEn: !subtitles.some((s) => FR_EN.has(s.lang)),
            // For the columns the admin adds: Jellyfin's picture size and runtime, and what MediaInfo
            // read in the first version's file (kaona-api), once it has.
            width: Number(picture.Width) || 0,
            height: Number(picture.Height) || 0,
            durationSec: Number(it.RunTimeTicks) > 0 ? Number(it.RunTimeTicks) / 1e7 : 0,
            mi: (sources[0] && sources[0].MediaInfo) || null,
        };
    });
}

export const LIBRARY_FILTERS = {
    resolution: [['', 'Toutes résolutions'], ['4k', '4K'], ['1080p', '1080p'], ['sd', '720p et moins']],
    range: [['', 'Toutes plages'], ['dv', 'Dolby Vision'], ['hdr10plus', 'HDR10+'], ['hdr10', 'HDR10'], ['hlg', 'HLG'], ['sdr', 'SDR']],
    audio: [['', 'Tout l’audio'], ['atmos', 'Atmos'], ['truehd', 'TrueHD'], ['dtshd', 'DTS-HD et DTS:X'], ['dts', 'DTS'], ['eac3', 'E-AC-3'], ['ac3', 'AC-3'], ['aac', 'AAC'], ['other', 'Autres']],
};

export function filterLibraryRows(rows = [], f = {}) {
    const q = fold(f.q).trim();
    return rows.filter((r) => {
        if (f.type && r.type !== f.type) return false;
        if (f.resolution === '4k' && r.resolution !== '4K UHD') return false;
        if (f.resolution === '1080p' && r.resolution !== '1080p') return false;
        if (f.resolution === 'sd' && (!r.resolution || r.resolution === '4K UHD' || r.resolution === '1080p')) return false;
        if (f.range && r.range.key !== f.range) return false;
        if (f.audio && !r.audio.some((a) => (f.audio === 'atmos' ? a.atmos : a.family === f.audio))) return false;
        if (f.oneAudio && !r.oneAudio) return false;
        if (f.noSubsFrEn && !r.noSubsFrEn) return false;
        if (q && !fold(`${r.title} ${r.series ? r.series.name : ''} ${r.year || ''} ${r.path}`).includes(q)) return false;
        return true;
    });
}

const RES_RANK = { '4K UHD': 4, '1080p': 3, '720p': 2 };
const RANGE_RANK = { dv: 5, hdr10plus: 4, hdr10: 3, hlg: 2, sdr: 1 };
const AUDIO_RANK = { truehd: 6, dtshd: 5, eac3: 4, dts: 3, ac3: 2, aac: 1, other: 0 };
const pad = (n) => String(n ?? 0).padStart(3, '0');

export const LIBRARY_SORTS = {
    title: (r) => fold(r.series ? `${r.series.name} ${pad(r.series.season)} ${pad(r.series.episode)}` : `${r.title} ${r.year || ''}`),
    video: (r) => (RES_RANK[r.resolution] || (r.resolution ? 1 : 0)) * 10 + (RANGE_RANK[r.range.key] || 0),
    audio: (r) => Math.max(-1, ...r.audio.map((a) => (AUDIO_RANK[a.family] ?? 0) * 2 + (a.atmos ? 1 : 0))),
    subtitles: (r) => r.subtitles.length,
    size: (r) => r.size || 0,
    dateAdded: (r) => Date.parse(r.dateAdded || '') || 0,
    lastPlayed: (r) => Date.parse(r.lastPlayed || '') || 0,
};

export function sortLibraryRows(rows = [], key = 'dateAdded', dir = 'desc') {
    const col = LIBRARY_COLUMNS.find((c) => c.id === key && c.text);
    const get = LIBRARY_SORTS[key] || (col && (col.sort || ((r) => fold(col.text(r))))) || LIBRARY_SORTS.dateAdded;
    const sign = dir === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
        const x = get(a);
        const y = get(b);
        return (x < y ? -1 : x > y ? 1 : 0) * sign;
    });
}

// What the player shows for everyone as « Vous regardez » : « 4K · DV P7 · TrueHD Atmos 7.1 · 48.0 Go »,
// from the playback session (its badges, the audio track playing, the file's size).
export function watchingLabel(s) {
    if (!s) return '';
    const resolution = s.resolution === '4K UHD' ? '4K' : String(s.resolution || '');
    const range = s.dvProfile ? (s.dvProfile === 'DV' ? 'Dolby Vision' : `DV ${s.dvProfile}`) : s.hdrType && s.hdrType !== 'SDR' ? String(s.hdrType) : '';
    const tracks = Array.isArray(s.audioTracksMeta) ? s.audioTracksMeta : [];
    const a = tracks.find((t) => String(t.mpvAid) === String(s.aid)) || tracks.find((t) => t.isDefault) || tracks[0];
    const audio = a ? [a.badge || a.codec, CHANNELS[a.channels] || ''].filter(Boolean).join(' ') : '';
    const size = Number(s.size) > 0 ? fmtBytes(s.size) : '';
    return [resolution, range, audio, size].filter(Boolean).join(' · ');
}

// Why Jellyfin transcodes (its TranscodeReason values), in French.
const REASONS = {
    ContainerNotSupported: 'conteneur non pris en charge',
    VideoCodecNotSupported: 'codec vidéo non pris en charge',
    AudioCodecNotSupported: 'codec audio non pris en charge',
    SubtitleCodecNotSupported: 'sous-titres à incruster',
    AudioIsExternal: 'piste audio externe',
    SecondaryAudioNotSupported: 'piste audio secondaire non prise en charge',
    VideoProfileNotSupported: 'profil vidéo non pris en charge',
    VideoLevelNotSupported: 'niveau vidéo non pris en charge',
    VideoResolutionNotSupported: 'résolution non prise en charge',
    VideoBitDepthNotSupported: 'profondeur de couleur non prise en charge',
    VideoFramerateNotSupported: 'cadence d’images non prise en charge',
    RefFramesNotSupported: 'images de référence non prises en charge',
    AnamorphicVideoNotSupported: 'vidéo anamorphique non prise en charge',
    InterlacedVideoNotSupported: 'vidéo entrelacée non prise en charge',
    AudioChannelsNotSupported: 'nombre de canaux audio non pris en charge',
    AudioProfileNotSupported: 'profil audio non pris en charge',
    AudioSampleRateNotSupported: 'fréquence audio non prise en charge',
    AudioBitDepthNotSupported: 'profondeur audio non prise en charge',
    ContainerBitrateExceedsLimit: 'débit au-dessus de la limite',
    VideoBitrateNotSupported: 'débit vidéo trop élevé',
    AudioBitrateNotSupported: 'débit audio trop élevé',
    UnknownVideoStreamInfo: 'flux vidéo inconnu',
    UnknownAudioStreamInfo: 'flux audio inconnu',
    DirectPlayError: 'échec du Direct Play',
    VideoRangeTypeNotSupported: 'plage dynamique (HDR, DV) non prise en charge',
    VideoCodecTagNotSupported: 'étiquette de codec vidéo non prise en charge',
    StreamCountExceedsLimit: 'trop de pistes',
};
export const transcodeReasonsLabel = (reasons = []) =>
    (Array.isArray(reasons) ? reasons : String(reasons || '').split(','))
        .map((r) => String(r).trim())
        .filter(Boolean)
        .map((r) => REASONS[r] || r)
        .join(', ');

export const playMethodLabel = (m) => ({ DirectPlay: 'Direct Play', DirectStream: 'Direct Stream (remux)', Transcode: 'Transcodage' })[m] || m || '?';

// The admin's tasks (kaona-api, GET /admin/v1/taches): what each state says, a line for the
// « Tâches » card, and the notice once one is done.
const TASK_STATES = {
    attente: 'en attente',
    telechargement: 'téléchargement',
    bloquee: 'bloquée',
    import: 'ajout à la bibliothèque',
    jellyfin: 'arrive dans Jellyfin',
    prete: 'prête',
    echec: 'échec',
};
export const taskStateLabel = (state) => TASK_STATES[state] ? L(TASK_STATES[state]) : String(state || '');

// Le nom de la langue dans la phrase : en français, celui de profile.js ; ailleurs, celui du système.
const inLang = (code) => {
    const name = langName(code);
    if (getLang() === 'fr') return name.toLowerCase();
    const short = langShort(code);
    return short === '?' ? L(name) : new Intl.DisplayNames([dateLocale()], { type: 'language' }).of(short.toLowerCase());
};
export const taskWhat = (t = {}) =>
    t.kind === 'sous-titres' ? L('sous-titres en {langue}', { langue: inLang(t.lang) }) : t.lang ? L('version avec l’audio en {langue}', { langue: inLang(t.lang) }) : L('nouvelle version');

export function taskLine(t = {}) {
    const progress = t.state === 'telechargement' || t.state === 'bloquee' ? ` ${t.progress} %` : '';
    return [taskWhat(t), `${taskStateLabel(t.state)}${progress}`, t.message].filter(Boolean).join(' · ');
}

export function taskNoticeText(t = {}) {
    if (t.state === 'echec') return L('Échec : {e}.', { e: t.message || L('la tâche n’a pas abouti') });
    if (t.kind === 'sous-titres') return L('Les sous-titres en {langue} sont prêts.', { langue: inLang(t.lang) });
    if (!t.lang) return L('La nouvelle version est prête.');
    return /^attention/.test(t.message || '')
        ? L('La nouvelle version est prête, mais sans piste audio en {langue}.', { langue: inLang(t.lang) })
        : L('La version avec l’audio en {langue} est prête.', { langue: inLang(t.lang) });
}

export const bitrateLabel = (bps) => (Number(bps) > 0 ? `${Math.round(Number(bps) / 1e6)} Mb/s` : '');

export const dateLabel = (iso) => {
    const t = Date.parse(iso || '');
    return Number.isFinite(t) ? new Date(t).toLocaleDateString(dateLocale()) : '';
};

// "aujourd'hui", "hier", "il y a 3 j", "il y a 2 mois", or "jamais": calendar days, in local time.
export function lastPlayedLabel(iso, now = Date.now()) {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t)) return 'jamais';
    const day = (ms) => {
        const d = new Date(ms);
        return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    };
    const days = Math.round((day(now) - day(t)) / 86400000);
    if (days <= 0) return 'aujourd’hui';
    if (days === 1) return 'hier';
    if (days < 14) return `il y a ${days} j`;
    if (days < 60) return `il y a ${Math.round(days / 7)} sem.`;
    if (days < 365) return `il y a ${Math.round(days / 30)} mois`;
    const years = Math.round(days / 365);
    return `il y a ${years} an${years > 1 ? 's' : ''}`;
}

// MediaInfo (kaona-api, src/mediainfo.js): what it read in a file, in the player's words.
// It joins the HDR formats of one track with " / " (« Dolby Vision / SMPTE ST 2086 »).
const slashParts = (s) => String(s || '').split(/\s*\/\s*/);
const decimal = (n, digits = 0) => (Number.isFinite(Number(n)) ? Number(n).toFixed(digits).replace('.', ',') : '');

// « Dolby Vision 8.1 (BL+RPU) · HDR10 », « HDR10+ », « HDR10 », « HLG », « SDR ».
export function miHdrLabel(v) {
    if (!v) return '';
    const profiles = slashParts(v.hdrProfile);
    const settings = slashParts(v.hdrSettings);
    const compat = slashParts(v.hdrCompatibility);
    const out = [];
    slashParts(v.hdrFormat).forEach((f, i) => {
        if (/dolby vision/i.test(f)) {
            const m = /(?:dvhe|dvh1|dvav|dva1|dav1)\.0?(\d+)/i.exec(profiles[i] || '');
            let p = m ? m[1] : '';
            if (p === '8') p += /HDR10/i.test(compat[i]) ? '.1' : /HLG/i.test(compat[i]) ? '.4' : /SDR/i.test(compat[i]) ? '.2' : '';
            out.push(`Dolby Vision${p ? ` ${p}` : ''}${settings[i] ? ` (${settings[i]})` : ''}`);
        } else if (/2094/.test(f)) out.push('HDR10+');
        else if (/2086/.test(f)) out.push('HDR10');
        else if (f) out.push(f);
    });
    if (!out.length) return /HLG/i.test(v.transfer) ? 'HLG' : /PQ/i.test(v.transfer) ? 'HDR10' : 'SDR';
    // HDR10+ says HDR10 already.
    return [...new Set(out)].filter((x) => !(x === 'HDR10' && out.includes('HDR10+'))).join(' · ');
}

// The mastering display's light: « 0,005 – 4000 nits ».
export function miLuminanceLabel(v) {
    const m = /min:\s*([\d.]+).*max:\s*([\d.]+)/i.exec((v && v.masteringLuminance) || '');
    return m ? `${String(Number(m[1])).replace('.', ',')} – ${String(Number(m[2])).replace('.', ',')} nits` : '';
}
const luminanceMax = (v) => Number((/max:\s*([\d.]+)/i.exec((v && v.masteringLuminance) || '') || [])[1]) || 0;

export const miCllLabel = (v) => (v && (v.maxCll != null || v.maxFall != null) ? `${v.maxCll ?? '?'} / ${v.maxFall ?? '?'}` : '');

// A rate with one decimal: « 6,4 Mb/s ».
export const rateLabel = (bps) => (Number(bps) > 0 ? `${decimal(Number(bps) / 1e6, 1)} Mb/s` : '');

// « 2022-03-02 03:59:37 UTC », as MediaInfo writes it, as a date.
export const miDateLabel = (s) => dateLabel(String(s || '').replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/, '$1T$2Z'));

// An audio track as the player names it: « DTS-HD MA 5.1 », « E-AC-3 Atmos 5.1 », « TrueHD Atmos 7.1 ».
export function miAudioLabel(a = {}) {
    const c = `${a.commercial || ''} ${a.format || ''} ${a.features || ''}`;
    let name = a.format || '?';
    if (/TrueHD|MLP/i.test(c)) name = 'TrueHD';
    else if (/DTS:X|XLL X/i.test(c)) name = 'DTS:X';
    else if (/Master Audio|XLL/i.test(c)) name = 'DTS-HD MA';
    else if (/High Resolution|XBR/i.test(c)) name = 'DTS-HD HRA';
    else if (/E-AC-3|Digital Plus/i.test(c)) name = 'E-AC-3';
    else if (/AC-3|Dolby Digital/i.test(c)) name = 'AC-3';
    const atmos = /Atmos|JOC/i.test(c) && !name.startsWith('DTS') ? ' Atmos' : '';
    const ch = CHANNELS[a.channels] || (a.channels ? `${a.channels} can.` : '');
    return [`${name}${atmos}`, ch].filter(Boolean).join(' ');
}

const mv = (r) => (r.mi && r.mi.video) || null;

// The table's columns: the title always, the others as the admin chooses (a right click on the
// titles, or « Colonnes »), remembered on the device. The table's own come first, as before; the
// MediaInfo ones fill in once kaona-api has read the file. `text` and `sort` for the plain ones.
export const LIBRARY_COLUMNS = [
    { id: 'video', label: 'Vidéo', group: 'Tableau' },
    { id: 'audio', label: 'Audio', group: 'Tableau' },
    { id: 'subtitles', label: 'Sous-titres', group: 'Tableau' },
    { id: 'size', label: 'Fichier', group: 'Tableau' },
    { id: 'dateAdded', label: 'Ajouté le', group: 'Tableau' },
    { id: 'lastPlayed', label: 'Dernière lecture', group: 'Tableau' },
    { id: 'definition', label: 'Définition', group: 'Jellyfin', text: (r) => (r.width && r.height ? `${r.width}×${r.height}` : ''), sort: (r) => r.width * r.height },
    { id: 'duration', label: 'Durée', group: 'Jellyfin', text: (r) => fmtRuntime(r.durationSec), sort: (r) => r.durationSec },
    { id: 'bitrate', label: 'Débit total', group: 'Jellyfin', text: (r) => rateLabel(r.bitrate), sort: (r) => r.bitrate || 0 },
    { id: 'container', label: 'Conteneur', group: 'Jellyfin', text: (r) => r.container || '' },
    { id: 'audioLangs', label: 'Langues audio', group: 'Jellyfin', text: (r) => [...new Set(r.audio.map((a) => a.short))].join(' ') },
    { id: 'hdr', label: 'HDR détaillé', group: 'MediaInfo', mi: true, text: (r) => miHdrLabel(mv(r)) },
    { id: 'cll', label: 'MaxCLL / MaxFALL', group: 'MediaInfo', mi: true, text: (r) => miCllLabel(mv(r)), sort: (r) => (mv(r) && mv(r).maxCll) ?? -1 },
    { id: 'luminance', label: 'Luminance', group: 'MediaInfo', mi: true, text: (r) => miLuminanceLabel(mv(r)), sort: (r) => luminanceMax(mv(r)) },
    { id: 'mastering', label: 'Couleurs du mastering', group: 'MediaInfo', mi: true, text: (r) => (mv(r) && mv(r).masteringPrimaries) || '' },
    { id: 'videoBitrate', label: 'Débit vidéo', group: 'MediaInfo', mi: true, text: (r) => rateLabel(mv(r) && mv(r).bitrate), sort: (r) => (mv(r) && mv(r).bitrate) || 0 },
    { id: 'frameRate', label: 'Images/s', group: 'MediaInfo', mi: true, text: (r) => (mv(r) && mv(r).frameRate ? decimal(mv(r).frameRate, 3) : ''), sort: (r) => (mv(r) && mv(r).frameRate) || 0 },
    { id: 'audioDetail', label: 'Audio détaillé', group: 'MediaInfo', mi: true, text: (r) => (r.mi ? r.mi.audio.map(miAudioLabel).join(' · ') : '') },
    { id: 'encoder', label: 'Encodeur', group: 'MediaInfo', mi: true, text: (r) => (mv(r) && mv(r).encoder) || '' },
    { id: 'encodedDate', label: 'Encodé le', group: 'MediaInfo', mi: true, text: (r) => miDateLabel(r.mi && r.mi.general.encodedDate), sort: (r) => Date.parse(String((r.mi && r.mi.general.encodedDate) || '').replace(' UTC', 'Z').replace(' ', 'T')) || 0 },
    { id: 'fileTitle', label: 'Titre dans le fichier', group: 'MediaInfo', mi: true, text: (r) => (r.mi && r.mi.general.title) || '' },
    { id: 'chapters', label: 'Chapitres', group: 'MediaInfo', mi: true, text: (r) => (r.mi ? String(r.mi.chapters || 0) : ''), sort: (r) => (r.mi ? r.mi.chapters : -1) },
];
export const DEFAULT_LIBRARY_COLUMNS = ['video', 'audio', 'subtitles', 'size', 'dateAdded', 'lastPlayed'];

// The columns chosen, in the table's order; the first ones until something is chosen.
export function normalizeLibraryColumns(list) {
    if (!Array.isArray(list)) return [...DEFAULT_LIBRARY_COLUMNS];
    return LIBRARY_COLUMNS.map((c) => c.id).filter((id) => list.includes(id));
}

// What MediaInfo's tracks are called in the panel.
function trackTitle(t, counts) {
    const type = t['@type'];
    const n = counts[type] > 1 ? ` ${t['@typeorder'] || ''}`.trimEnd() : '';
    return ({ General: 'Général', Video: 'Vidéo', Audio: 'Audio', Text: 'Sous-titres', Menu: 'Chapitres', Image: 'Image' }[type] || type || 'Piste') + n;
}

const miStr = (v) => (v == null ? '' : String(v).trim());
const miNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};
const miInt = (v) => {
    const m = /-?\d+/.exec(String(v ?? ''));
    return m ? Number(m[0]) : null;
};
const miYes = (v) => /^yes$/i.test(String(v || ''));

// Summarizes raw MediaInfo / ffprobe / built-in tracks into the `{ general, video, audio, text, chapters }` structure.
export function summarizeMediaInfoTracks(tracks = []) {
    const list = Array.isArray(tracks) ? tracks : [];
    const g = list.find((t) => t['@type'] === 'General') || {};
    const v = list.find((t) => t['@type'] === 'Video') || null;
    const menu = list.find((t) => t['@type'] === 'Menu');
    const chapters = menu && menu.extra ? Object.keys(menu.extra).filter((k) => /^_\d\d_\d\d_\d\d/.test(k)).length : 0;
    return {
        general: {
            format: miStr(g.Format),
            duration: miNum(g.Duration),
            bitrate: miNum(g.OverallBitRate),
            encodedDate: miStr(g.Encoded_Date),
            application: miStr(g.Encoded_Application),
            title: miStr(g.Title),
        },
        video: v && {
            format: miStr(v.Format),
            profile: miStr(v.Format_Profile),
            codecId: miStr(v.CodecID),
            width: miInt(v.Width),
            height: miInt(v.Height),
            frameRate: miNum(v.FrameRate),
            bitDepth: miInt(v.BitDepth),
            bitrate: miNum(v.BitRate),
            hdrFormat: miStr(v.HDR_Format),
            hdrProfile: miStr(v.HDR_Format_Profile),
            hdrSettings: miStr(v.HDR_Format_Settings),
            hdrCompatibility: miStr(v.HDR_Format_Compatibility),
            primaries: miStr(v.colour_primaries),
            transfer: miStr(v.transfer_characteristics),
            masteringPrimaries: miStr(v.MasteringDisplay_ColorPrimaries),
            masteringLuminance: miStr(v.MasteringDisplay_Luminance),
            maxCll: miInt(v.MaxCLL),
            maxFall: miInt(v.MaxFALL),
            encoder: miStr(v.Encoded_Library_Name || v.Encoded_Library),
        },
        audio: list
            .filter((t) => t['@type'] === 'Audio')
            .map((a) => ({
                format: miStr(a.Format),
                commercial: miStr(a.Format_Commercial_IfAny),
                features: miStr(a.Format_AdditionalFeatures),
                codecId: miStr(a.CodecID),
                channels: miInt(a.Channels),
                layout: miStr(a.ChannelLayout),
                bitrate: miNum(a.BitRate),
                language: miStr(a.Language),
                title: miStr(a.Title),
                default: miYes(a.Default),
                forced: miYes(a.Forced),
            })),
        text: list
            .filter((t) => t['@type'] === 'Text')
            .map((t) => ({
                format: miStr(t.Format),
                codecId: miStr(t.CodecID),
                language: miStr(t.Language),
                title: miStr(t.Title),
                default: miYes(t.Default),
                forced: miYes(t.Forced),
            })),
        chapters,
    };
}

// The « Informations du fichier » panel: MediaInfo's sections, what matters in French; with `all`,
// every field of every track under MediaInfo's own name (chapters at their time).
export function mediaInfoSections({ summary = null, tracks = [], size = 0 } = {}, { all = false } = {}) {
    if (all) {
        const counts = {};
        for (const t of tracks) counts[t['@type']] = (counts[t['@type']] || 0) + 1;
        return tracks.map((t) => ({
            title: trackTitle(t, counts),
            rows: [
                ...Object.entries(t)
                    .filter(([k]) => !['@type', '@typeorder', 'extra'].includes(k))
                    .map(([k, v]) => [k.replace(/_/g, ' '), typeof v === 'object' ? JSON.stringify(v) : String(v)]),
                ...Object.entries(t.extra || {}).map(([k, v]) => [k.replace(/^_(\d\d)_(\d\d)_(\d\d)_(\d{3})$/, '$1:$2:$3.$4').replace(/_/g, ' '), typeof v === 'object' ? JSON.stringify(v) : String(v)]),
            ],
        }));
    }
    const s = summary || summarizeMediaInfoTracks(tracks);
    const g = s.general || {};
    const v = s.video;
    const keep = (list) => list.filter(([, value]) => value !== '' && value != null);
    const flags = (x, forcedWord) => [x.default ? 'par défaut' : '', x.forced ? forcedWord : ''].filter(Boolean).join(', ');
    const sections = [
        {
            title: 'Général',
            rows: keep([
                ['Conteneur', g.format],
                ['Taille', fmtBytes(size)],
                ['Durée', fmtRuntime(g.duration)],
                ['Débit total', rateLabel(g.bitrate)],
                ['Titre dans le fichier', g.title],
                ['Encodé le', miDateLabel(g.encodedDate)],
                ['Application', g.application],
            ]),
        },
    ];
    if (v) {
        sections.push({
            title: 'Vidéo',
            rows: keep([
                ['Format', [v.format, v.profile].filter(Boolean).join(' ')],
                ['Définition', v.width && v.height ? `${v.width}×${v.height}` : ''],
                ['Images/s', v.frameRate ? decimal(v.frameRate, 3) : ''],
                ['Profondeur', v.bitDepth ? `${v.bitDepth} bits` : ''],
                ['Débit', rateLabel(v.bitrate)],
                ['Plage dynamique', miHdrLabel(v)],
                ['Couleurs', [v.primaries, v.transfer].filter(Boolean).join(' · ')],
                ['Mastering', v.masteringPrimaries],
                ['Luminance', miLuminanceLabel(v)],
                ['MaxCLL / MaxFALL', miCllLabel(v)],
                ['Encodeur', v.encoder],
            ]),
        });
    }
    (s.audio || []).forEach((a, i, list) =>
        sections.push({
            title: list.length > 1 ? `Audio ${i + 1}` : 'Audio',
            rows: keep([
                ['Format', miAudioLabel(a)],
                ['Langue', a.language ? langName(a.language) : ''],
                ['Titre', a.title],
                ['Débit', rateLabel(a.bitrate)],
                ['Enceintes', a.layout],
                ['Piste', flags(a, 'forcée')],
            ]),
        })
    );
    if ((s.text || []).length) {
        sections.push({
            title: 'Sous-titres',
            rows: s.text.map((t) => [t.language ? langName(t.language) : 'Langue inconnue', [t.format, t.title, flags(t, 'forcés')].filter(Boolean).join(' · ')]),
        });
    }
    if (s.chapters) sections.push({ title: 'Chapitres', rows: [['Nombre', String(s.chapters)]] });
    return sections;
}
