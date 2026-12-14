// Technical inspector for a single track and health diagnostics for the
// library (missing covers, missing years, missing durations, unavailable items,
// ReplayGain coverage). Pure functions, no network calls.

import { t as tr, dateLocale } from './i18n.js';

function fmtDurationSec(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return null;
    const s = Math.round(sec);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')} (${s} s)`;
}

function fmtBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return null;
    if (bytes < 1024) return tr('trackInfo.bytes', { n: bytes });
    if (bytes < 1024 * 1024) return tr('trackInfo.kb', { n: (bytes / 1024).toFixed(1) });
    return tr('trackInfo.mb', { n: (bytes / (1024 * 1024)).toFixed(2) });
}

// ----- What plays: the quality pill and the sheet's « Sortie » ----------------
// One reading for every screen: the pill (« FLAC 24/96 », « MP3 320 ») on the
// now playing screens, in the mini-player and in the computer's bar
// (mobile.js paintQuality, quality-badge.js), and the technical sheet's rows.
// The track's own fields (library.js normalizeSong, sql-db.js) say what the
// file holds; an engine's reading of the song playing (`out`) wins over them:
// the phone's (window.__kaonaOutputInfo: KaonaAudio.swift, KaonaOutput.kt) or Windows'
// (native_audio.rs, `quality` on the audio element, mapped by engineOut).

const LOSSLESS_CODECS = /^(FLAC|WAV|ALAC|AIFF|AIF|APE|WV|WAVPACK|DSD|DSF|DFF|PCM|TTA|TAK|SHN|MLP|TRUEHD)$/;
// Containers, MIME subtypes and ffmpeg names to the codec's usual name.
const ALIAS = {
    MPEG: 'MP3', MP3: 'MP3', MPGA: 'MP3', 'X-MP3': 'MP3', 'X-MPEG': 'MP3',
    MP4: 'AAC', M4A: 'AAC', 'X-M4A': 'AAC', MPEG4: 'AAC', MP4A: 'AAC', 'AAC_LATM': 'AAC',
    VORBIS: 'OGG', OGA: 'OGG', 'X-VORBIS': 'OGG', 'X-OGG': 'OGG',
    'X-FLAC': 'FLAC', 'X-WAV': 'WAV', WAVE: 'WAV', 'X-AIFF': 'AIFF', AIF: 'AIFF', 'X-APE': 'APE', 'X-MONKEYS-AUDIO': 'APE',
    'X-MS-WMA': 'WMA', WAVPACK: 'WV', 'X-WAVPACK': 'WV', 'X-OPUS': 'OPUS',
    HLS: null, MPEGURL: null, 'X-MPEGURL': null, STREAM: null, OCTET: null, 'OCTET-STREAM': null,
};

/// The codec's usual name, in capitals, from a codec, a suffix or a MIME type;
/// null when nothing says it (a stream, an unknown file).
export function normalizeCodec(raw) {
    const c = String(raw || '').trim().replace(/^(audio|video|application)\//i, '').replace(/;.*$/, '').trim().toUpperCase();
    if (!c) return null;
    if (c in ALIAS) return ALIAS[c];
    if (/^PCM/.test(c)) return 'WAV';
    if (/^WMA/.test(c)) return 'WMA';
    if (/^(HE-?AAC|AAC)/.test(c)) return 'AAC';
    if (/^MP3|^MPEG-?3/.test(c)) return 'MP3';
    if (!/^[A-Z0-9-]{2,12}$/.test(c)) return null;
    return c;
}

export const isLossless = (codec) => LOSSLESS_CODECS.test(String(codec || '').toUpperCase());

const num = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : null);

/// The quality fields of a source's song (Subsonic, Jellyfin, SoundCloud…) or
/// of a local row, in the track's own names.
export function qualityFields(s) {
    if (!s || typeof s !== 'object') return {};
    const codec = normalizeCodec(s.codec || s.suffix || s.contentType);
    const out = {
        codec,
        bitRate: num(s.bitRate),
        sampleRate: num(s.sampleRate ?? s.samplingRate),
        bitDepth: num(s.bitDepth),
        channels: num(s.channels ?? s.channelCount),
    };
    out.lossless = typeof s.lossless === 'boolean' ? s.lossless : (codec ? isLossless(codec) : null);
    return out;
}

/// Above the CD: more than 16 bits or more than 48 kHz.
export const isHiRes = (q) => !!q && ((q.bitDepth > 16) || (q.sampleRate > 48000));

/// The small tag after a song's title in a list (Lucas, 3 Nov.): « Hi-Res »
/// when the file goes above the CD, else the lossless codec's name (« FLAC »,
/// « ALAC », « WAV »); nothing for a lossy song or when nothing is known.
/// `title`: the details, for the pointer (« FLAC · 24 bits · 96 kHz »).
export function listTag(track) {
    const q = qualityFields(track);
    if (!q.lossless) return null;
    const hires = isHiRes(q);
    const title = [q.codec, q.bitDepth ? tr('trackInfo.bits', { n: q.bitDepth }) : null, q.sampleRate ? khz(q.sampleRate) : null].filter(Boolean).join(' · ');
    return { text: hires ? 'Hi-Res' : (q.codec || 'FLAC'), hires, title };
}

const USUAL_KBPS = [32, 48, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
/// An engine's measured rate counts the whole file (tags, padding): 321 → 320,
/// 162 → 160 (within 3 %); otherwise the number as it is (a VBR file's 245).
export function usualRate(kbps) {
    const k = num(kbps);
    if (!k) return null;
    return USUAL_KBPS.find((u) => Math.abs(u - k) <= u * 0.03) || k;
}

/// 44100 → « 44.1 », 48000 → « 48 », 96000 → « 96 » (the pill's spelling, a dot).
export function khzLabel(sampleRate) {
    const sr = num(sampleRate);
    return sr ? String(Math.round(sr / 100) / 10) : null;
}
const fmt = (n, digits = 1) => Number(n).toLocaleString(dateLocale(), { maximumFractionDigits: digits });
// The sheet's spelling, in the reader's language: « 44,1 kHz ».
const khz = (hz) => tr('trackInfo.khz', { n: fmt(Math.round(hz / 100) / 10) });

/// The name of the system's mixer, for « mélangeur Windows ».
export function osName() {
    const ua = typeof navigator !== 'undefined' ? `${navigator.platform || ''} ${navigator.userAgent || ''}` : '';
    if (/Win/i.test(ua)) return 'Windows';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    if (/Mac/i.test(ua)) return 'macOS';
    if (/Linux|X11/i.test(ua)) return 'Linux';
    return 'OS';
}

/// What the output does now on the computer: Windows' native engine's
/// `quality` on its audio element when it has one, else the Web Audio
/// graph's sample rate (the system's mixer).
export function liveQuality(player, audioOut = null) {
    const a = player && player._audio;
    if (a && a.quality && typeof a.quality === 'object') return a.quality;
    const sr = audioOut && typeof audioOut.sampleRate === 'function' ? audioOut.sampleRate() : null;
    return num(sr) ? { out: { sampleRate: num(sr), exclusive: false } } : null;
}

/// Windows' engine reading ({ codec, sampleRate, bitDepth, channels, kbps,
/// lossless, out: { sampleRate, bitDepth, exclusive, device, mixer } }) in the
/// pill's `out` names, the iPhone's (codec, bits, fileRate, kbps, routeName,
/// outRate, plus outBits and exclusive), for the song `trackId`: the engine
/// speaks of what plays now. An iPhone reading (no `out` object) is returned
/// as it is.
export function engineOut(live, trackId = null) {
    if (!live || typeof live !== 'object') return null;
    const o = live.out;
    if (!o || typeof o !== 'object') return live;
    const res = { trackId: live.trackId != null ? live.trackId : trackId };
    if (live.codec) res.codec = live.codec;
    if (num(live.bitDepth)) res.bits = num(live.bitDepth);
    if (num(live.sampleRate)) res.fileRate = num(live.sampleRate);
    if (num(live.channels)) res.channels = num(live.channels);
    if (num(live.kbps)) res.kbps = num(live.kbps);
    if (typeof live.lossless === 'boolean') res.lossless = live.lossless;
    if (num(o.sampleRate)) res.outRate = num(o.sampleRate);
    if (num(o.bitDepth)) res.outBits = num(o.bitDepth);
    if (typeof o.exclusive === 'boolean') res.exclusive = o.exclusive;
    if (o.device) res.routeName = String(o.device);
    if (o.mixer) res.mixer = String(o.mixer);
    return res;
}

/// The engine's reading for the song `trackId` playing now, on any device:
/// the iPhone's own word, else Windows' engine or the page's Web Audio graph.
export function playingOut(player, audioOut, trackId) {
    const ios = typeof window !== 'undefined' ? window.__kaonaOutputInfo : null;
    if (ios && typeof ios === 'object') return ios.trackId === trackId ? ios : null;
    return engineOut(liveQuality(player, audioOut), trackId);
}

/// Does the card receive what the file holds? Exclusive mode, the file's
/// rate, no fewer bits. `file`: { sampleRate, bitDepth } (the engine's or the
/// track's).
export function isBitPerfect(file, out) {
    if (!out || out.exclusive !== true || !file || !num(file.sampleRate)) return false;
    if (num(out.outRate) !== num(file.sampleRate)) return false;
    if (num(file.bitDepth) && num(out.outBits) && num(out.outBits) < num(file.bitDepth)) return false;
    return true;
}

// The file as the engine reads it, over the track's own fields: the engine
// decodes the file, it knows better than a server's catalog, and a snapshot
// (a search result, a suggestion) may carry nothing.
function fileOf(track, out) {
    const q = qualityFields(track);
    const live = out && out.codec ? out : null;
    if (!live) return q;
    const codec = normalizeCodec(live.codec) || q.codec;
    const lossless = typeof live.lossless === 'boolean' ? live.lossless : isLossless(codec);
    return {
        codec,
        // A lossless file's rate is what the engine measured (a catalog may
        // guess it); a lossy file keeps its catalog's nominal rate.
        bitRate: lossless ? (num(live.kbps) || q.bitRate) : q.bitRate,
        sampleRate: num(live.fileRate) || q.sampleRate,
        bitDepth: num(live.bits) || q.bitDepth,
        channels: num(live.channels) || q.channels,
        lossless,
    };
}

// The « Audio » parts: « FLAC · Sans perte · 24 bits · 96 kHz · stéréo · 2304 kbps ».
function audioParts(q) {
    const parts = [];
    if (q.codec) parts.push(q.codec);
    if (q.lossless) parts.push(tr('trackInfo.lossless'));
    if (q.bitDepth) parts.push(tr('trackInfo.bits', { n: q.bitDepth }));
    if (q.sampleRate) parts.push(khz(q.sampleRate));
    if (q.channels === 1) parts.push(tr('trackInfo.mono'));
    else if (q.channels === 2) parts.push(tr('trackInfo.stereo'));
    else if (q.channels) parts.push(tr('trackInfo.channels', { n: q.channels }));
    if (q.bitRate) parts.push(`${q.bitRate} kbps`);
    return parts;
}

// Where the sound goes and how: « DAC USB · 96 kHz » (the iPhone), « Haut-parleurs
// · 24 bits · 96 kHz · bit-perfect » or « 32 bits · 44,1 kHz · mélangeur
// Windows » (the computer). `file` is what the song holds, for bit-perfect.
const ROUTES = { usb: 'trackInfo.routeUsb', bluetooth: 'trackInfo.routeBluetooth', speaker: 'trackInfo.routeSpeaker', wired: 'trackInfo.routeWired' };
function sinkParts(out, file = null) {
    const where = ROUTES[out.route] ? tr(ROUTES[out.route]) : out.route === 'airplay' ? 'AirPlay' : out.route === 'carplay' ? 'CarPlay' : String(out.routeName || '');
    const parts = [where];
    if (num(out.outBits)) parts.push(tr('trackInfo.bits', { n: num(out.outBits) }));
    if (num(out.outRate)) parts.push(khz(out.outRate));
    // Only an engine that says how it opens the card (Windows, the page's
    // Web Audio graph) gets a word; the iPhone's route says it already.
    const held = { sampleRate: out.fileRate || (file && file.sampleRate), bitDepth: out.bits || (file && file.bitDepth) };
    if (out.exclusive === true && isBitPerfect(held, out)) parts.push(tr('quality.bitPerfect'));
    else if (out.exclusive === false) parts.push(tr('quality.mixer', { os: out.mixer || osName() }));
    return parts.filter(Boolean);
}

// What the engine reads and where the sound goes (the iPhone: KaonaAudio.swift's
// window.__kaonaOutputInfo; the computer: engineOut): « FLAC · 24 bits · 96 kHz »,
// then « DAC USB · 96 kHz ». Bluetooth says the sound is re-encoded there.
// `file` (the track's qualityFields) stands in for what the engine leaves out.
export function outputRows(out, file = null) {
    if (!out || typeof out !== 'object') return [];
    const rows = [];
    const read = [];
    const codec = normalizeCodec(out.codec);
    if (codec) read.push(codec);
    if (num(out.bits)) read.push(tr('trackInfo.bits', { n: num(out.bits) }));
    if (num(out.fileRate)) read.push(khz(out.fileRate));
    if (read.length) rows.push({ label: tr('trackInfo.played'), value: read.join(' · ') });
    const sink = sinkParts(out, file);
    if (sink.length) rows.push({ label: tr('trackInfo.output'), value: sink.join(' · ') });
    return rows;
}

// A short word on the quality playing, for the now playing screens, the
// mini-player and the computer's bar: « FLAC 24/96 », « FLAC », « MP3 320 », or
// « MP3 320 · converti » when a server turned a lossless file into mp3 (a cap
// on mobile data). The engine's own reading (`out`, for this song only) wins
// over the library's fields. `bitPerfect`: a lossless file the card gets as
// it is (Windows' exclusive mode at the file's rate), the pill's green; an
// MP3 sent untouched is still an MP3.
export function qualityBadge(track, { out = null, capKbps = 0, units = false } = {}) {
    if (!track) return null;
    const own = qualityFields(track);
    const live = out && out.trackId === track.id && out.codec ? out : null;
    const f = fileOf(track, live);
    const codec = f.codec || (own.lossless ? 'FLAC' : null);
    if (!codec) return null;
    // The whole word (`text`: « FLAC 24/96 · 2304 kbps », « MP3 320 kbps · 44.1 kHz »,
    // Lucas, 1 Nov.) and its first part (`short`), for a pill with no room for
    // the rest (the bar's narrow column, the phone's mini-player: paintPill).
    const k = khzLabel(f.sampleRate);
    // A server at a cap (mobile data) sends its lossless files as mp3, before the engine says.
    if (!live && own.lossless && capKbps > 0 && /^sub:/.test(String(track.id || ''))) {
        const short = `MP3 ${capKbps} kbps`;
        return { text: `${short} · ${tr('quality.converted')}`, short, lossless: false, converted: true, bitPerfect: false };
    }
    if (f.lossless) {
        // `units`: the computer's bar says what the numbers are (Lucas, 4 Nov.: « 16 bits · 44,1 kHz »).
        const detail = units
            ? [f.bitDepth ? ` ${tr('trackInfo.bits', { n: f.bitDepth })}` : '', k ? ` ${k} kHz` : ''].filter(Boolean).join(' ·')
            : f.bitDepth && k ? ` ${f.bitDepth}/${k}` : (k && live ? ` ${k}k` : '');
        const short = codec + (units && detail ? ' ·' : '') + detail;
        return { text: short + (f.bitRate ? ` · ${f.bitRate} kbps` : ''), short, lossless: true, converted: false, bitPerfect: isBitPerfect(f, live) };
    }
    // A lossless file the engine reads as a lossy one: the server converted it.
    const converted = !!live && !!own.lossless;
    const kbps = live && num(live.kbps) ? usualRate(live.kbps) : (converted ? capKbps : (own.bitRate || capKbps));
    const short = codec + (kbps > 0 ? ` ${kbps} kbps` : '');
    const rest = converted ? ` · ${tr('quality.converted')}` : (k ? ` · ${k} kHz` : '');
    return { text: short + rest, short, lossless: false, converted, bitPerfect: false };
}

/// The rows of the quality sheet behind the pill (mobile.js openQualitySheet):
/// codec and lossless or lossy, resolution, channels, rate, file size, what
/// the engine read when it says, and where the sound goes (the engine's word,
/// else the system's mixer: the page plays). Null when the codec is unknown.
export function qualityRows(track, out = null) {
    if (!track) return null;
    const live = out && out.trackId === track.id ? out : null;
    const f = fileOf(track, live && live.codec ? live : null);
    if (!f.codec) return null;
    const rows = [];
    rows.push({ key: 'codec', label: tr('quality.codec'), value: `${f.codec} · ${f.lossless ? tr('trackInfo.lossless') : tr('quality.lossy')}` });
    const res = [];
    if (f.bitDepth) res.push(tr('trackInfo.bits', { n: f.bitDepth }));
    if (f.sampleRate) res.push(khz(f.sampleRate));
    if (res.length) rows.push({ key: 'resolution', label: tr('quality.resolution'), value: res.join(' · ') });
    if (f.channels) rows.push({ key: 'channels', label: tr('quality.channels'), value: f.channels === 1 ? tr('trackInfo.mono') : f.channels === 2 ? tr('trackInfo.stereo') : tr('trackInfo.channels', { n: f.channels }) });
    if (f.bitRate) rows.push({ key: 'bitrate', label: tr('quality.bitrate'), value: `${fmt(f.bitRate, 0)} kbps` });
    const size = fmtBytes(track.fileSize || track.size);
    if (size) rows.push({ key: 'size', label: tr('quality.size'), value: size });
    const sink = live ? sinkParts(live, f) : [];
    rows.push({ key: 'output', label: tr('trackInfo.output'), value: (sink.length ? sink : [tr('quality.mixer', { os: osName() })]).join(' · ') });
    return rows;
}

/// The pill's tooltip: « FLAC · Sans perte · 24 bits · 96 kHz → sortie 24 bits
/// · 96 kHz · bit-perfect », or the file alone when the output is unknown.
export function qualityTitle(track, out = null) {
    if (!track) return '';
    const live = out && out.trackId === track.id ? out : null;
    const f = fileOf(track, live);
    const src = audioParts(f).join(' · ');
    const sink = live ? sinkParts(live, f) : [];
    return sink.length ? tr('quality.tooltip', { src, out: sink.join(' · ') }) : src;
}

// `output` is an engine's reading of this song while it plays: the iPhone's
// (window.__kaonaOutputInfo) or Windows' `quality` (engineOut maps it); the
// « Fichier lu » and « Sortie » rows (outputRows) when it is known.
export function describeTrackInfo(track, library = null, output = null) {
    if (!track || typeof track !== 'object') return null;
    const id = String(track.id || '');
    const portableRef = library && typeof library.portableRef === 'function' ? library.portableRef(id) : null;
    const title = track.title || tr('trackInfo.untitled');
    const artist = track.artist || tr('common.unknownArtist');
    const album = track.album || '';
    const year = Number.isFinite(track.year) && track.year > 0 ? track.year : null;
    const durationSec = track.durationMs > 0
        ? Math.round(track.durationMs / 1000)
        : (Number.isFinite(track.duration) && track.duration > 0 ? Math.round(track.duration) : null);
    const source = track.service || track.source || 'inconnu';
    const sourceLabel = (library && typeof library.sourceLabel === 'function' && library.sourceLabel(track))
        || track.service || track.source || tr('trackInfo.unknown');
    const quality = qualityFields(track);
    const codec = quality.codec;
    const lossless = !!quality.lossless;
    const { bitRate, sampleRate, bitDepth, channels } = quality;
    const out = engineOut(output, id);
    const bitPerfect = !!out && isBitPerfect({ sampleRate: out.fileRate || sampleRate, bitDepth: out.bits || bitDepth }, out);
    const fileSize = Number.isFinite(track.fileSize) && track.fileSize > 0
        ? track.fileSize
        : (Number.isFinite(track.size) && track.size > 0 ? track.size : null);
    const path = track.path ? String(track.path) : null;
    const rawGain = Number.isFinite(track.gainDb)
        ? track.gainDb
        : (library && typeof library.trackGain === 'function' ? library.trackGain(id) : null);
    const gainDb = Number.isFinite(rawGain) ? Math.round(rawGain * 100) / 100 : null;

    const offlineRaw = library && typeof library.offlineInfo === 'function' ? library.offlineInfo(id) : null;
    const isOff = !!(offlineRaw || (library && typeof library.isOffline === 'function' && library.isOffline(id)));
    const offline = isOff
        ? {
            downloaded: true,
            bytes: offlineRaw && Number.isFinite(offlineRaw.bytes) ? offlineRaw.bytes : null,
            mime: offlineRaw && offlineRaw.mime ? offlineRaw.mime : null,
        }
        : { downloaded: false, bytes: null, mime: null };

    const alt = library && typeof library.activeAlternative === 'function' ? library.activeAlternative(track) : null;
    const alternative = alt
        ? {
            id: alt.id,
            title: alt.title || title,
            sourceLabel: (library && typeof library.sourceLabel === 'function' && library.sourceLabel(alt)) || alt.source || tr('trackInfo.otherSource'),
        }
        : null;

    const playable = library && typeof library.isPlayable === 'function' ? !!library.isPlayable(track) : !track.unavailable;
    const access = track.access || (track.unavailable ? 'unavailable' : 'playable');
    const playCount = Number.isFinite(track.playCount) && track.playCount > 0 ? track.playCount : 0;

    // `key`: the phone's sheet leaves some out (mobile.js INFO_HIDDEN).
    const rows = [
        { key: 'title', label: tr('views.rows.title'), value: title },
        { key: 'artist', label: tr('views.rows.artist'), value: artist },
    ];
    if (album) rows.push({ key: 'album', label: tr('trackInfo.album'), value: album + (year ? ` (${year})` : '') });
    else if (year) rows.push({ key: 'year', label: tr('trackInfo.year'), value: String(year) });
    if (durationSec) rows.push({ key: 'duration', label: tr('trackInfo.duration'), value: fmtDurationSec(durationSec) });
    rows.push({ key: 'source', label: tr('trackInfo.source'), value: sourceLabel });
    rows.push({ key: 'id', label: tr('trackInfo.id'), value: id });
    if (portableRef && portableRef !== id) rows.push({ key: 'ref', label: tr('trackInfo.portableRef'), value: portableRef });

    const formatParts = audioParts(quality);
    if (fileSize) formatParts.push(fmtBytes(fileSize));
    if (formatParts.length) rows.push({ label: tr('trackInfo.audio'), value: formatParts.join(' · ') });
    rows.push(...outputRows(out, quality));

    rows.push({
        label: 'ReplayGain',
        value: gainDb != null ? `${gainDb > 0 ? '+' : ''}${gainDb.toFixed(2)} dB` : tr('trackInfo.notSet'),
    });
    rows.push({
        label: tr('trackInfo.offline'),
        value: offline.downloaded
            ? tr('trackInfo.onDevice') + (offline.bytes ? ` (${fmtBytes(offline.bytes)})` : '')
            : tr('trackInfo.notDownloaded'),
    });
    if (alternative) {
        rows.push({ label: tr('trackInfo.fallback'), value: `${alternative.sourceLabel} (${alternative.id})` });
    }
    if (!playable || access !== 'playable') {
        rows.push({ label: tr('trackInfo.status'), value: access === 'preview' ? tr('trackInfo.preview') : access === 'blocked' ? tr('trackInfo.blocked') : tr('trackInfo.unavailable') });
    }
    if (path) rows.push({ key: 'path', label: tr('trackInfo.path'), value: path });
    if (playCount > 0) rows.push({ label: tr('trackInfo.localPlays'), value: String(playCount) });

    return {
        id,
        portableRef,
        title,
        artist,
        album,
        year,
        durationSec,
        source,
        sourceLabel,
        codec,
        lossless,
        bitRate,
        sampleRate,
        bitDepth,
        channels,
        bitPerfect,
        fileSize,
        path,
        gainDb,
        offline,
        alternative,
        playable,
        access,
        playCount,
        rows,
    };
}

export function formatTrackInfoText(info) {
    if (!info || !Array.isArray(info.rows)) return '';
    return info.rows.map((r) => tr('trackInfo.line', { label: r.label, value: r.value })).join('\n');
}

export function auditLibraryHealth(library, { tracks = null, albums = null } = {}) {
    const albumList = Array.isArray(albums)
        ? albums
        : (library && typeof library.albums === 'function' ? library.albums() : []);
    const trackList = Array.isArray(tracks)
        ? tracks
        : (library && typeof library.allLocalTracks === 'function' ? library.allLocalTracks() : []);

    const missingCoverAlbums = [];
    const missingYearAlbums = [];
    for (const a of albumList) {
        if (!a) continue;
        const entry = { key: a.key || a.id || '', title: a.title || tr('trackInfo.untitled'), artist: a.artist || tr('common.unknownArtist') };
        if (!a.cover || !String(a.cover).trim()) missingCoverAlbums.push(entry);
        if (!Number.isFinite(a.year) || a.year <= 0) missingYearAlbums.push(entry);
    }

    const missingDurationTracks = [];
    const missingGainTracks = [];
    const unavailableTracks = [];
    for (const t of trackList) {
        if (!t) continue;
        const entry = { id: t.id || '', title: t.title || tr('trackInfo.untitled'), artist: t.artist || tr('common.unknownArtist'), source: t.service || t.source || 'local' };
        const hasDur = (Number.isFinite(t.durationMs) && t.durationMs > 0) || (Number.isFinite(t.duration) && t.duration > 0);
        if (!hasDur) missingDurationTracks.push(entry);
        if ((t.source === 'local' || t.source === 'sub' || !t.source) && !Number.isFinite(t.gainDb)) {
            missingGainTracks.push(entry);
        }
        if (t.unavailable || t.access === 'blocked' || t.access === 'preview') {
            unavailableTracks.push({ ...entry, reason: t.access || 'unavailable' });
        }
    }

    const totalIssues = missingCoverAlbums.length
        + missingYearAlbums.length
        + missingDurationTracks.length
        + unavailableTracks.length;

    return {
        albumCount: albumList.length,
        trackCount: trackList.length,
        missingCoverAlbums,
        missingYearAlbums,
        missingDurationTracks,
        missingGainTracks,
        unavailableTracks,
        totalIssues,
    };
}
