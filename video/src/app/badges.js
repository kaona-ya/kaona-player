// Les pastilles du format (définition, HDR, son, langue) dans le style choisi : « Minimal » (les pastilles en
// texte de logos.js, par défaut), « Verre », « Couleurs », « Néon », « Partagé », ou un pack d'images dont
// l'utilisateur donne l'adresse (un manifeste JSON de pastilles). Aucun pack n'est proposé par défaut ; un pack
// est lu depuis son lien et jamais copié dans l'appli.

import { L } from './i18n.js';
import { formatLogos } from './logos.js';
import { langInText, langName, langNameFr, langShort } from './profile.js';

export const BADGE_STYLES = [
    ['minimal', 'Minimal'],
    ['verre', 'Verre'],
    ['couleurs', 'Couleurs'],
    ['neon', 'Néon'],
    ['partage', 'Partagé'],
    ['pack', 'Pack d’images (par lien)'],
];

/** Le lien du pack choisi dans les réglages : une adresse https, sinon '' (aucun pack, le style « Verre » à sa place). */
export function badgePackUrl(saved) {
    const u = String(saved || '').trim();
    return /^https:\/\//i.test(u) ? u : '';
}

const CHAN_IDS = { '1.0': 'chan-10', '2.0': 'chan-20', '2.1': 'chan-21', '3.0': 'chan-30', '3.1': 'chan-31', '4.0': 'chan-40', '4.1': 'chan-41', '5.1': 'chan-51', '6.1': 'chan-61', '7.1': 'chan-71' };

// Une pastille : sa famille (couleur), son texte, son texte court (style Partagé), la pastille de logos.js (style
// Minimal), les identifiants d'image d'un pack, et un texte pour les motifs d'un pack.
function chipOfLogo(l, fmt) {
    const dv = String(fmt.dvProfile || '');
    if (l.key === 'dv') {
        const prof = /^P?(\d)/i.exec(dv.replace(/^DV\s*/i, ''));
        return { family: 'hdr', text: 'Dolby Vision', short: 'DV', compact: 'DV', dolby: true, logo: l.svg, title: l.title, pack: [prof ? `hdr-dovi-p${prof[1]}` : '', 'hdr-dovi'].filter(Boolean), probe: `Dolby Vision DV ${dv}` };
    }
    if (l.key === 'hdr') {
        const id = l.title === 'HDR10+' ? 'hdr-hdr10plus' : l.title === 'HLG' ? 'hdr-hlg' : 'hdr-hdr10';
        return { family: 'hdr', text: l.title, short: l.title === 'HLG' ? 'HLG' : 'HDR', logo: l.svg, title: l.title, pack: [id, 'hdr-hdr'], probe: l.title };
    }
    if (l.key === 'res') {
        const text = l.title.startsWith('4K') ? '4K' : l.title.includes('1080') ? '1080p' : '720p';
        return { family: 'res', text, short: text === '4K' ? '4K' : 'HD', logo: l.svg, title: l.title, pack: [text === '4K' ? 'res-4k' : text === '1080p' ? 'res-1080p' : 'res-720p'], probe: text === '4K' ? '2160p 4K' : text };
    }
    const t = String(l.title || '');
    const upper = t.toUpperCase();
    const audio = upper.includes('ATMOS')
        ? { text: 'Atmos', id: 'acodec-atmos' }
        : upper.includes('TRUEHD')
        ? { text: 'TrueHD', id: 'acodec-truehd' }
        : upper.includes('DTS')
        ? { text: 'DTS-HD', id: 'acodec-dtshdma' }
        : upper.includes('PLUS')
        ? { text: 'Dolby Digital+', id: 'acodec-ddp' }
        : { text: 'Dolby Digital', id: 'acodec-ac3' };
    const compact = audio.text === 'Dolby Digital+' ? 'DD+' : audio.text === 'Dolby Digital' ? 'DD' : audio.text;
    return { family: 'audio', text: audio.text, short: audio.text === 'DTS-HD' ? 'DTS' : 'DD', compact, dolby: !upper.includes('DTS'), logo: l.svg, title: t, pack: [audio.id], probe: audio.text };
}

/**
 * Les pastilles d'un format, dans l'ordre : image (Dolby Vision ou HDR), définition, son ; puis, pour le lecteur,
 * la langue entendue avec ses canaux (« Français 5.1 ») et les sous-titres affichés.
 * fmt : { dvProfile, hdrType, resolution, audioTag } (comme formatLogos) ; extra : { audioLang, channels, subLang }.
 */
export function formatChips(fmt = {}, extra = {}) {
    const chips = formatLogos(fmt).map((l) => chipOfLogo(l, fmt));
    const ch = String(extra.channels || '');
    if (extra.audioLang && extra.audioLang !== 'und') {
        const short = langShort(extra.audioLang).toLowerCase();
        chips.push({ family: 'lang', text: [langName(extra.audioLang), ch].filter(Boolean).join(' '), short: short.toUpperCase(), icon: 'audio', pack: [`lang-${short}`], probe: langNameFr(extra.audioLang), title: 'Langue du son' });
    } else if (ch) {
        chips.push({ family: 'lang', text: ch, short: ch, icon: 'audio', pack: [CHAN_IDS[ch] || ''], probe: ch, title: 'Canaux' });
    }
    if (extra.subLang) {
        chips.push({ family: 'subs', text: `${L('Sous-titres')} ${langInText(extra.subLang)}`, short: 'ST', icon: 'subs', pack: [], probe: '', title: 'Sous-titres' });
    }
    return chips;
}

// Un motif de pack qui peut geler l'interface (retour arrière catastrophique) : trop long,
// ou un groupe répété sans borne dont le contenu se répète déjà, « (a+)+ », « (a*)* », « (.*a){2,} »,
// « ((ab)+)+ ».
export const MAX_PATTERN = 400;
const UNBOUNDED = String.raw`(?:[+*]|\{\d*,\})`;
// Un groupe sans parenthèse dedans qui contient une répétition sans borne, lui-même répété sans borne.
const FLAT_NESTED = new RegExp(String.raw`\((?:[^()\\]|\\.)*` + UNBOUNDED + String.raw`(?:[^()\\]|\\.)*\)` + UNBOUNDED);
// Une répétition qui ferme un groupe répété à son tour : « …+)+ », « …)+)* ».
const CLOSING_NESTED = new RegExp(String.raw`(?:[+*]|\})\??\)` + UNBOUNDED);
export function riskyPattern(src) {
    const s = String(src || '');
    return s.length > MAX_PATTERN || FLAT_NESTED.test(s) || CLOSING_NESTED.test(s);
}
// Le premier essai d'un motif plus long que ça : la pastille est retirée (packImage).
export const SLOW_TEST_MS = 5;

// Le manifeste d'un pack tiers : { filters: [{ id, groupId, pattern, imageURL, isEnabled }] }. Les motifs sont ceux
// de Java ou .NET (« (?i)… ») : le drapeau en tête devient celui de JavaScript ; un motif illisible ou risqué
// (riskyPattern) est laissé, la pastille reste trouvable par son identifiant.
export function parseBadgePack(json) {
    const filters = Array.isArray(json && json.filters) ? json.filters : [];
    const out = [];
    for (const f of filters) {
        if (!f || f.isEnabled === false || typeof f.imageURL !== 'string' || !/^https:\/\//i.test(f.imageURL)) continue;
        let re = null;
        try {
            const src = String(f.pattern || '').replace(/^\(\?i\)/, '');
            re = src && !riskyPattern(src) ? new RegExp(src, 'i') : null;
        } catch {
            re = null;
        }
        out.push({ id: String(f.id || ''), group: String(f.groupId || ''), re, img: f.imageURL, name: String(f.name || f.id || '') });
    }
    return out;
}

// L'image d'une pastille dans un pack : par identifiant, sinon par motif.
export function packImage(chip, pack) {
    if (!pack || !pack.length || !chip) return null;
    for (const id of chip.pack || []) {
        const hit = id && pack.find((f) => f.id === id);
        if (hit) return hit;
    }
    if (!chip.probe) return null;
    return pack.find((f) => f.re && timedTest(f, chip.probe)) || null;
}

const clock = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());
// Le premier essai d'un motif est chronométré : au-delà de SLOW_TEST_MS, le motif n'est plus jamais essayé.
function timedTest(f, probe) {
    if (f.timed) return f.re.test(probe);
    const t0 = clock();
    const hit = f.re.test(probe);
    f.timed = true;
    if (clock() - t0 > SLOW_TEST_MS) {
        f.re = null;
        return false;
    }
    return hit;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const AUDIO_ICON =
    '<svg class="kb__glyph kb__glyph--line" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M15.5 8.5a5 5 0 0 1 0 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const SUBS_ICON =
    '<svg class="kb__glyph kb__glyph--line" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M7 11h3M13 11h4M7 15h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

/**
 * Le HTML des pastilles dans un style. Minimal : les pastilles de logos.js (et le texte des langues) ; un pack : ses images, et
 * une pastille « Verre » pour ce qu'il n'a pas. Le texte vient de l'appli (échappé), les images d'un lien https.
 */
export function chipsHtml(chips, style = 'minimal', pack = null, { compact = false } = {}) {
    return chips
        .map((c0) => {
            // Sur les cartes : les textes courts (« DV », « DD+ »), la place y manque.
            const c = compact && c0.compact ? { ...c0, text: c0.compact } : c0;
            const fam = ` kb--${c.family}`;
            const title = esc(c.title || c.text);
            if (style === 'minimal') {
                if (c.logo) return `<span class="kb kb--logo${fam}" title="${title}">${c.logo}</span>`;
                return `<span class="kb kb--plain${fam}" title="${title}">${esc(c.text)}</span>`;
            }
            if (style === 'pack') {
                const hit = packImage(c, pack);
                if (hit) return `<img class="kb kb--img${fam}" src="${esc(hit.img)}" alt="${esc(c.text)}" title="${title}" loading="lazy" referrerpolicy="no-referrer">`;
            }
            const look = style === 'pack' ? 'verre' : style;
            const glyph = c.icon === 'audio' ? AUDIO_ICON : c.icon === 'subs' ? SUBS_ICON : '';
            if (look === 'partage') {
                const seg = c.dolby ? 'Dolby' : esc(c.short || c.text);
                return `<span class="kb kb--partage${fam}" title="${title}"><span class="kb__seg">${seg}</span><span class="kb__label">${esc(c.family === 'res' ? (c.text === '4K' ? 'UHD' : c.text) : c.text.replace(/^Dolby /, ''))}</span></span>`;
            }
            if (look === 'neon') return `<span class="kb kb--neon${fam}" title="${title}">${esc(c.text)}</span>`;
            return `<span class="kb kb--${look}${fam}" title="${title}">${glyph}${esc(c.text)}</span>`;
        })
        .join('');
}
