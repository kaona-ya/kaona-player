// Lyrics: from the file's tags when they carry some (plain or LRC), else
// from LRCLIB, an open database with CORS that serves plain and synced
// lyrics for a title, artist, album and duration. Nothing but those four
// fields leaves the device.
// Includes automatic phonetic romanization (Japanese Kana, Korean Hangul,
// Cyrillic, Greek) and bilingual same-timestamp LRC grouping.

import { localChanged } from '../app/prefs-bus.js';
import { userAgent } from '../config/services.js';

const LRCLIB = 'https://lrclib.net/api';

// "[mm:ss.xx] text" lines → [{ t (seconds), text }], or null when not LRC.
export function parseLrc(text) {
    const lines = [];
    const re = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    for (const raw of String(text || '').split(/\r?\n/)) {
        const stamps = [];
        let m; re.lastIndex = 0;
        while ((m = re.exec(raw))) stamps.push(Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0));
        if (!stamps.length) continue;
        const body = raw.replace(/\[[^\]]*\]/g, '').trim();
        for (const t of stamps) lines.push({ t, text: body });
    }
    if (!lines.length) return null;
    return lines.sort((a, b) => a.t - b.t);
}

// What the panel shows: { synced: [{t,text}] | null, plain: string | null, instrumental, source }.
export function fromText(text, source) {
    const synced = parseLrc(text);
    if (synced) return { synced, plain: synced.map((l) => l.text).join('\n'), instrumental: false, source };
    const plain = String(text || '').trim();
    return plain ? { synced: null, plain, instrumental: false, source } : null;
}

// Shifts every synced timestamp by `offsetSec` seconds (clamped to >= 0).
export function applyLyricsOffset(synced, offsetSec = 0) {
    if (!Array.isArray(synced)) return null;
    const delta = Number.isFinite(offsetSec) ? offsetSec : 0;
    return synced.map((l) => ({
        t: Math.max(0, Math.round(((Number(l.t) || 0) + delta) * 1000) / 1000),
        text: l.text || '',
    }));
}

export function formatLrcTimestamp(sec) {
    const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
    const totalCs = Math.round(clamped * 100);
    const mm = Math.floor(totalCs / 6000);
    const ss = Math.floor((totalCs % 6000) / 100);
    const cs = totalCs % 100;
    return `[${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
}

// Serializes synced lines (or plain text fallback) into standard .lrc text.
export function formatLrc(synced, meta = {}) {
    const headers = [];
    if (meta && meta.title) headers.push(`[ti:${String(meta.title).replace(/[\r\n\]]/g, '')}]`);
    if (meta && meta.artist) headers.push(`[ar:${String(meta.artist).replace(/[\r\n\]]/g, '')}]`);
    if (meta && meta.album) headers.push(`[al:${String(meta.album).replace(/[\r\n\]]/g, '')}]`);
    const shifted = Array.isArray(synced) ? applyLyricsOffset(synced, meta && meta.offsetSec ? meta.offsetSec : 0) : null;
    if (!shifted || !shifted.length) {
        const plain = meta && meta.plain ? String(meta.plain).trim() : '';
        return [...headers, plain].filter(Boolean).join('\n');
    }
    const body = shifted.map((l) => `${formatLrcTimestamp(l.t)} ${l.text || ''}`.trimEnd());
    return [...headers, ...body].join('\n');
}

// ----- Phonetic Romanization & Bilingual LRC Grouping ------------------------

const HANGUL_L = ['g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h'];
const HANGUL_V = ['a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu', 'eu', 'ui', 'i'];
const HANGUL_T = ['', 'k', 'k', 'ks', 'n', 'nj', 'nh', 't', 'l', 'lg', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'p', 'bs', 't', 't', 'ng', 't', 't', 'k', 't', 'p', 't'];

const KANA_DIGRAPHS = {
    'きゃ': 'kya', 'きゅ': 'kyu', 'きょ': 'kyo',
    'しゃ': 'sha', 'しゅ': 'shu', 'しょ': 'sho',
    'ちゃ': 'cha', 'ちゅ': 'chu', 'ちょ': 'cho',
    'にゃ': 'nya', 'にゅ': 'nyu', 'にょ': 'nyo',
    'ひゃ': 'hya', 'ひゅ': 'hyu', 'ひょ': 'hyo',
    'みゃ': 'mya', 'みゅ': 'myu', 'みょ': 'myo',
    'りゃ': 'rya', 'りゅ': 'ryu', 'りょ': 'ryo',
    'ぎゃ': 'gya', 'ぎゅ': 'gyu', 'ぎょ': 'gyo',
    'じゃ': 'ja',  'じゅ': 'ju',  'じょ': 'jo',
    'びゃ': 'bya', 'びゅ': 'byu', 'びょ': 'byo',
    'ぴゃ': 'pya', 'ぴゅ': 'pyu', 'ぴょ': 'pyo',
};

const KANA_MONO = {
    'あ': 'a', 'い': 'i', 'う': 'u', 'え': 'e', 'お': 'o',
    'か': 'ka', 'き': 'ki', 'く': 'ku', 'け': 'ke', 'こ': 'ko',
    'さ': 'sa', 'し': 'shi', 'す': 'su', 'せ': 'se', 'そ': 'so',
    'た': 'ta', 'ち': 'chi', 'つ': 'tsu', 'て': 'te', 'と': 'to',
    'な': 'na', 'に': 'ni', 'ぬ': 'nu', 'ね': 'ne', 'の': 'no',
    'は': 'ha', 'ひ': 'hi', 'ふ': 'fu', 'へ': 'he', 'ほ': 'ho',
    'ま': 'ma', 'み': 'mi', 'む': 'mu', 'め': 'me', 'も': 'mo',
    'や': 'ya', 'ゆ': 'yu', 'よ': 'yo',
    'ら': 'ra', 'り': 'ri', 'る': 'ru', 'れ': 're', 'ろ': 'ro',
    'わ': 'wa', 'ゐ': 'wi', 'ゑ': 'we', 'を': 'o', 'ん': 'n',
    'が': 'ga', 'ぎ': 'gi', 'ぐ': 'gu', 'げ': 'ge', 'ご': 'go',
    'ざ': 'za', 'じ': 'ji', 'ず': 'zu', 'ぜ': 'ze', 'ぞ': 'zo',
    'だ': 'da', 'ぢ': 'ji', 'づ': 'zu', 'で': 'de', 'ど': 'do',
    'ば': 'ba', 'び': 'bi', 'ぶ': 'bu', 'べ': 'be', 'ぼ': 'bo',
    'ぱ': 'pa', 'ぴ': 'pi', 'ぷ': 'pu', 'ぺ': 'pe', 'ぽ': 'po',
    'ぁ': 'a', 'ぃ': 'i', 'ぅ': 'u', 'ぇ': 'e', 'ぉ': 'o',
    'ゃ': 'ya', 'ゅ': 'yu', 'ょ': 'yo', 'ゔ': 'vu',
};

const CYRILLIC_MAP = {
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'yo', 'ж': 'zh',
    'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm', 'н': 'n', 'о': 'o',
    'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u', 'ф': 'f', 'х': 'kh', 'ц': 'ts',
    'ч': 'ch', 'ш': 'sh', 'щ': 'shch', 'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
    'є': 'ye', 'і': 'i', 'ї': 'yi', 'ґ': 'g',
};

const GREEK_MAP = {
    'α': 'a', 'β': 'v', 'γ': 'g', 'δ': 'd', 'ε': 'e', 'ζ': 'z', 'η': 'i', 'θ': 'th',
    'ι': 'i', 'κ': 'k', 'λ': 'l', 'μ': 'm', 'ν': 'n', 'ξ': 'x', 'ο': 'o', 'π': 'p',
    'ρ': 'r', 'σ': 's', 'ς': 's', 'τ': 't', 'υ': 'y', 'φ': 'f', 'χ': 'ch', 'ψ': 'ps', 'ω': 'o',
    'ά': 'a', 'έ': 'e', 'ή': 'i', 'ί': 'i', 'ό': 'o', 'ύ': 'y', 'ώ': 'o',
};

export function hasNonLatinScript(text) {
    return /[\u3040-\u30FF\uAC00-\uD7A3\u0400-\u04FF\u0370-\u03FF]/.test(String(text || ''));
}

function kataToHira(str) {
    let out = '';
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code >= 0x30A1 && code <= 0x30F6) out += String.fromCharCode(code - 0x60);
        else out += str[i];
    }
    return out;
}

/// Converts a lyric line containing Korean Hangul, Japanese Kana, Cyrillic or
/// Greek characters into its phonetic Latin romanization; returns null when the
/// line has no transliterable characters.
export function romanizeLine(text) {
    const raw = String(text || '').trim();
    if (!raw || !hasNonLatinScript(raw)) return null;
    const norm = kataToHira(raw);
    let out = '';
    let changed = false;
    let sokuon = false;

    for (let i = 0; i < norm.length; i++) {
        const ch = norm[i];
        const code = ch.charCodeAt(0);

        // Korean Hangul syllable block (U+AC00..U+D7A3)
        if (code >= 0xAC00 && code <= 0xD7A3) {
            const sIdx = code - 0xAC00;
            const l = Math.floor(sIdx / 588);
            const v = Math.floor((sIdx % 588) / 28);
            const t = sIdx % 28;
            const syl = (HANGUL_L[l] || '') + (HANGUL_V[v] || '') + (HANGUL_T[t] || '');
            out += syl;
            if (i + 1 < norm.length) {
                const nextCode = norm.charCodeAt(i + 1);
                if (nextCode >= 0xAC00 && nextCode <= 0xD7A3) out += ' ';
            }
            changed = true;
            continue;
        }

        // Japanese small tsu (sokuon)
        if (ch === 'っ') {
            sokuon = true;
            changed = true;
            continue;
        }

        // Japanese Kana digraphs & monographs
        const pair = norm.slice(i, i + 2);
        if (KANA_DIGRAPHS[pair]) {
            const rom = KANA_DIGRAPHS[pair];
            out += (sokuon ? rom[0] : '') + rom;
            sokuon = false;
            changed = true;
            i++;
            continue;
        }
        if (KANA_MONO[ch]) {
            const rom = KANA_MONO[ch];
            out += (sokuon && rom ? rom[0] : '') + rom;
            sokuon = false;
            changed = true;
            continue;
        }
        if (ch === 'ー') {
            const last = out[out.length - 1];
            if (last && /[aeiou]/.test(last)) out += last;
            changed = true;
            continue;
        }

        // Cyrillic
        const lower = ch.toLowerCase();
        if (Object.prototype.hasOwnProperty.call(CYRILLIC_MAP, lower)) {
            const tr = CYRILLIC_MAP[lower];
            out += ch !== lower && tr ? tr[0].toUpperCase() + tr.slice(1) : tr;
            changed = true;
            continue;
        }

        // Greek
        if (Object.prototype.hasOwnProperty.call(GREEK_MAP, lower)) {
            const tr = GREEK_MAP[lower];
            out += ch !== lower && tr ? tr[0].toUpperCase() + tr.slice(1) : tr;
            changed = true;
            continue;
        }

        out += ch;
    }

    const cleaned = out.replace(/\s{2,}/g, ' ').trim();
    return changed && cleaned && cleaned !== raw ? cleaned : null;
}

/// Groups same-timestamp bilingual LRC lines (`[mm:ss.xx]Line 1` + `[mm:ss.xx]Line 2`)
/// or attaches phonetic romanization (`sub`) when `romanize` is enabled.
export function groupBilingualSynced(synced, { romanize = true } = {}) {
    if (!Array.isArray(synced) || !synced.length) return [];
    const grouped = [];
    for (let i = 0; i < synced.length; i++) {
        const cur = synced[i];
        const text = String(cur.text || '').trim();
        const prev = grouped[grouped.length - 1];
        if (prev && Math.abs(cur.t - prev.t) < 0.025 && text && prev.text && text !== prev.text && !prev.sub) {
            prev.sub = text;
            continue;
        }
        // Check inline "Main / Sub" separator common in dual-language LRC
        let mainText = text;
        let subText = null;
        const slashIdx = text.indexOf(' / ');
        if (slashIdx > 0) {
            const left = text.slice(0, slashIdx).trim();
            const right = text.slice(slashIdx + 3).trim();
            if (left && right && left !== right) {
                mainText = left;
                subText = right;
            }
        }
        grouped.push({ t: cur.t, text: mainText, sub: subText || null });
    }
    if (romanize) {
        for (const item of grouped) {
            if (!item.sub) item.sub = romanizeLine(item.text);
        }
    }
    return grouped;
}

// The offsets (by song) and the romanisation follow the Kaolu Account: account-prefs.js
// copies them from here, told by localChanged. The lyrics typed by hand stay on
// the device: a text of several KB a song does not fit the account's settings.
const OFFSETS_KEY = 'kaona:lyrics:offsets';
const CUSTOM_KEY = 'kaona:lyrics:custom';
const ROMANIZE_KEY = 'kaona:lyrics:romanize';

export function createLyricsPrefs(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
    const readMap = (key) => {
        if (!storage) return {};
        try {
            const raw = storage.getItem(key);
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch { return {}; }
    };
    const writeMap = (key, obj) => {
        if (!storage) return false;
        try { storage.setItem(key, JSON.stringify(obj)); return true; } catch { return false; } // no room left
    };

    function getOffset(trackId) {
        if (!trackId) return 0;
        const map = readMap(OFFSETS_KEY);
        const v = Number(map[trackId]);
        return Number.isFinite(v) ? v : 0;
    }

    function setOffset(trackId, offsetSec) {
        if (!trackId) return 0;
        const map = readMap(OFFSETS_KEY);
        const clamped = Math.max(-30, Math.min(30, Math.round((Number(offsetSec) || 0) * 10) / 10));
        if (clamped === 0) delete map[trackId];
        else map[trackId] = clamped;
        writeMap(OFFSETS_KEY, map);
        localChanged(OFFSETS_KEY);
        return clamped;
    }

    function shiftOffset(trackId, deltaSec) {
        return setOffset(trackId, getOffset(trackId) + (Number(deltaSec) || 0));
    }

    function getCustom(trackId) {
        if (!trackId) return null;
        const map = readMap(CUSTOM_KEY);
        const raw = map[trackId];
        return raw ? fromText(raw, 'Personnalisées') : null;
    }

    function setCustom(trackId, text) {
        if (!trackId) return null;
        const map = readMap(CUSTOM_KEY);
        const trimmed = String(text || '').trim();
        if (!trimmed) delete map[trackId];
        else map[trackId] = trimmed;
        const saved = writeMap(CUSTOM_KEY, map);
        return trimmed ? { ...fromText(trimmed, 'Personnalisées'), saved } : null;
    }

    function getRomanize() {
        if (!storage) return true;
        try { return storage.getItem(ROMANIZE_KEY) !== 'off'; } catch { return true; }
    }

    function setRomanize(on) {
        if (storage) {
            try { storage.setItem(ROMANIZE_KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
        }
        localChanged(ROMANIZE_KEY);
        return !!on;
    }

    return { getOffset, setOffset, shiftOffset, getCustom, setCustom, getRomanize, setRomanize };
}

// The best of a search's answers (Lucas, 7 nov.: « premium »): the same
// length as the song (±2 s, LRCLIB's own tolerance) with synced lyrics first,
// then the same length, then synced, then the first one. The synced lyrics of
// another version (a live, a radio edit) ran out of step with the song.
export function bestHit(list, durationSec = 0) {
    if (!Array.isArray(list) || !list.length) return null;
    const near = (x) => durationSec > 0 && Number.isFinite(Number(x && x.duration)) && Math.abs(Number(x.duration) - durationSec) <= 2;
    return list.find((x) => near(x) && x.syncedLyrics) || list.find(near) || list.find((x) => x && x.syncedLyrics) || list[0];
}

export function createLyricsFinder({ fetchImpl } = {}) {
    const doFetch = fetchImpl || ((...a) => fetch(...a));
    const headers = { Accept: 'application/json', 'User-Agent': userAgent() };

    async function get(params) {
        const url = `${LRCLIB}/get?${new URLSearchParams(params)}`;
        const res = await doFetch(url, { headers });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
        return res.json();
    }
    async function search(params, durationSec = 0) {
        const url = `${LRCLIB}/search?${new URLSearchParams(params)}`;
        const res = await doFetch(url, { headers });
        if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
        return bestHit(await res.json(), durationSec);
    }

    function shape(hit) {
        if (!hit) return null;
        if (hit.instrumental) return { synced: null, plain: null, instrumental: true, source: 'LRCLIB' };
        const synced = hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : null;
        const plain = (hit.plainLyrics || (synced ? synced.map((l) => l.text).join('\n') : '')).trim();
        if (!synced && !plain) return null;
        return { synced, plain: plain || null, instrumental: false, source: 'LRCLIB' };
    }

    // Exact match first (title, artist, album, duration), then a looser search.
    async function find({ title, artist, album, durationSec }) {
        if (!title || !artist) return null;
        const exact = { track_name: title, artist_name: artist };
        if (album) exact.album_name = album;
        if (durationSec) exact.duration = String(Math.round(durationSec));
        let hit = null;
        try { hit = await get(exact); } catch { hit = null; }
        if (!hit) hit = await search({ track_name: title, artist_name: artist }, durationSec);
        return shape(hit);
    }

    return { find };
}
