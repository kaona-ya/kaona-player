// Les formats sur la fiche d'un film ou d'une série : le nom de chaque format, écrit (« Dolby Vision »,
// « 4K Ultra HD », « DTS-HD »…), en SVG monochrome (currentColor) : il prend la couleur du texte, donc du thème.
// Aucun logo de marque, rien de téléchargé. Les textes ont une longueur fixée (textLength) : la pastille garde
// sa forme quelle que soit la police de l'appareil.
// Sans DOM : formatLogoList et formatLogoRowHtml rendent des chaînes (testés par scripts/check-search.mjs).

const H = 20; // hauteur de la boîte (viewBox) ; les marques s'alignent sur une ligne de base à y = 15
const SANS = "font-family=\"'Inter', 'Segoe UI', 'Helvetica Neue', Arial, sans-serif\"";

// Un texte de largeur fixée.
function txt(x, y, w, size, weight, s, extra = '') {
    return `<text x="${x}" y="${y}" ${SANS} font-size="${size}" font-weight="${weight}" textLength="${w}" lengthAdjust="spacingAndGlyphs"${extra}>${s}</text>`;
}

function svg(width, body, label) {
    const w = Math.ceil(width);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${H}" width="${w}" height="${H}" role="img" aria-label="${label}" fill="currentColor">${body}</svg>`;
}

// « Dolby » puis le nom du format, en capitales espacées et plus fines (VISION, ATMOS, DIGITAL PLUS) ou
// tel qu'il s'écrit (TrueHD).
function dolby(word, wordW, label, { caps = true } = {}) {
    const body =
        txt(0, 15, 30, 13.2, 700, 'Dolby') +
        (caps ? txt(34, 15, wordW, 8.6, 500, word, ' letter-spacing="1.4"') : txt(34, 15, wordW, 12.4, 400, word));
    return svg(34 + wordW + 0.5, body, label);
}

// « HDR10 », « HDR10+ », en texte.
function hdr(plus) {
    const word = plus ? 'HDR10+' : 'HDR10';
    const w = plus ? 49 : 41;
    return svg(w + 0.5, txt(0, 15, w, 13.2, 800, word), word);
}

// « 4K », puis « UHD » plus fin.
function uhd() {
    const body = txt(0, 15, 17, 13.2, 800, '4K') + txt(21, 15, 22, 11, 500, 'UHD', ' letter-spacing="1"');
    return svg(43.5, body, '4K Ultra HD');
}

// « DTS », puis la variante plus fine : « DTS:X », « DTS-HD », « DTS-HD MA ».
function dts(kind) {
    let body = txt(0, 15, 26, 13.2, 800, 'DTS');
    let w = 26.5;
    if (kind === 'x') {
        body += txt(29, 15, 12, 11, 500, ':X', ' letter-spacing="1"');
        w = 41.5;
    } else if (kind === 'ma' || kind === 'hd') {
        body += txt(29, 15, 20, 11, 500, '-HD', ' letter-spacing="1"');
        w = 49.5;
        if (kind === 'ma') {
            body += txt(52, 15, 17, 11, 500, 'MA', ' letter-spacing="1"');
            w = 69.5;
        }
    }
    const label = kind === 'x' ? 'DTS:X' : kind === 'ma' ? 'DTS-HD Master Audio' : kind === 'hd' ? 'DTS-HD' : 'DTS';
    return svg(w, body, label);
}

// Un mot seul, en capitales fines et espacées (FLAC, LPCM, HLG, 1080p).
function plain(word, w, label) {
    return svg(w + 0.5, txt(0, 14.6, w, 11, 600, word, ' letter-spacing="1"'), label);
}

/**
 * Les logos d'un titre, dans l'ordre : Dolby Vision, HDR, définition, son (la piste principale : item.audioTag,
 * cf. pickMainAudio dans src/sources/jellyfin.js). Lit aussi les anciennes étiquettes (« DTS-HD », « EAC3 »,
 * « Dolby Atmos », « FLAC 2.0 ») des copies hors-ligne et de la démo.
 * fmt : { dvProfile, hdrType, resolution, audioTag } → [{ key, title, svg, note }]
 */
export function formatLogoList(fmt = {}) {
    const out = [];
    const hdrType = String(fmt.hdrType || '');
    // « P5 », « P8 » ou « DV » seulement : la valeur vient d'un serveur ou d'une copie hors-ligne.
    const dvRaw = String(fmt.dvProfile || '');
    const dv = /^(P\d{1,2}|DV)$/.test(dvRaw) ? dvRaw : dvRaw || hdrType.includes('Dolby Vision') ? 'DV' : '';
    if (dv) out.push({ key: 'dv', title: `Dolby Vision${dv !== 'DV' ? ' ' + dv : ''}`, svg: dolby('VISION', 33, 'Dolby Vision'), note: /^P\d/.test(dv) ? dv : '' });
    if (hdrType.includes('HDR10+')) out.push({ key: 'hdr10plus', title: 'HDR10+', svg: hdr(true) });
    else if (hdrType.includes('HDR10')) out.push({ key: 'hdr10', title: 'HDR10', svg: hdr(false) });
    else if (!dv && hdrType.includes('HLG')) out.push({ key: 'hlg', title: 'HLG', svg: plain('HLG', 21, 'HLG') });

    const res = String(fmt.resolution || '');
    if (res.startsWith('4K') || res === '2160p') out.push({ key: '4k', title: '4K Ultra HD', svg: uhd() });
    else if (res === '1080p') out.push({ key: 'hd', title: 'Full HD 1080p', svg: plain('1080p', 34, '1080p') });
    else if (res === '720p') out.push({ key: 'hd', title: 'HD 720p', svg: plain('720p', 27, '720p') });

    const tag = String(fmt.audioTag || '').toUpperCase();
    const audio = (() => {
        if (tag.includes('ATMOS')) return { key: 'atmos', title: tag.includes('TRUEHD') ? 'Dolby Atmos (TrueHD)' : 'Dolby Atmos', svg: dolby('ATMOS', 31, 'Dolby Atmos') };
        if (/DTS[:\s-]?X\b/.test(tag)) return { key: 'dtsx', title: 'DTS:X', svg: dts('x') };
        if (tag.includes('DTS') && /\bMA\b|MASTER/.test(tag)) return { key: 'dtshdma', title: 'DTS-HD Master Audio', svg: dts('ma') };
        if (tag.includes('DTS-HD') || tag.includes('DTS HD')) return { key: 'dtshd', title: 'DTS-HD', svg: dts('hd') };
        if (tag.includes('DTS')) return { key: 'dts', title: 'DTS', svg: dts('') };
        if (tag.includes('TRUEHD')) return { key: 'truehd', title: 'Dolby TrueHD', svg: dolby('TrueHD', 37, 'Dolby TrueHD', { caps: false }) };
        if (tag === 'EAC3' || tag === 'E-AC-3' || tag.includes('DIGITAL PLUS') || tag === 'DD+' || tag === 'DDP') return { key: 'ddp', title: 'Dolby Digital Plus', svg: dolby('DIGITAL PLUS', 58, 'Dolby Digital Plus') };
        if (tag === 'AC3' || tag === 'AC-3' || tag === 'DOLBY DIGITAL' || tag === 'DD') return { key: 'dd', title: 'Dolby Digital', svg: dolby('DIGITAL', 34, 'Dolby Digital') };
        if (tag.startsWith('FLAC')) return { key: 'flac', title: 'FLAC (sans perte)', svg: plain('FLAC', 27, 'FLAC') };
        if (tag.startsWith('PCM') || tag.startsWith('LPCM')) return { key: 'pcm', title: 'PCM (sans perte)', svg: plain('LPCM', 31, 'LPCM') };
        return null;
    })();
    if (audio) out.push(audio);
    return out;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** La rangée de logos en HTML (vide s'il n'y en a aucun). Les SVG sont fixes ; titres et notes, échappés. */
export function formatLogoRowHtml(fmt = {}) {
    return formatLogoList(fmt)
        .map((l) => `<span class="kv-logo kv-logo--${esc(l.key)}" title="${esc(l.title)}">${l.svg}${l.note ? `<span class="kv-logo__note">${esc(l.note)}</span>` : ''}</span>`)
        .join('');
}
