// Les formats sur les jaquettes (Dolby Vision, Dolby Atmos, HDR10, 4K, DTS…) : des pastilles en texte, en
// petits SVG monochromes (currentColor), pour un bandeau discret en bas de l'affiche. Aucun logo de marque :
// seulement le nom du format, écrit. Rien à charger, net à toutes les tailles, et la couleur suit le thème.

const H = 20; // hauteur commune de la boîte (viewBox), en unités SVG
const FONT = "font-family=\"Inter, 'Segoe UI', system-ui, sans-serif\"";

// Largeur approximative d'un texte (Inter gras), pour régler la boîte sans mesurer dans la page.
function textWidth(text, size, spacing = 0) {
    let w = 0;
    for (const ch of text) w += /[MW]/.test(ch) ? 0.86 : /[A-Z0-9+]/.test(ch) ? 0.61 : /[il:.]/.test(ch) ? 0.28 : 0.56;
    return w * size + spacing * Math.max(0, text.length - 1);
}

function svg(width, body, label) {
    const w = Math.ceil(width);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${H}" height="${H}" width="${w}" role="img" aria-label="${label}" fill="currentColor">${body}</svg>`;
}

// « DOLBY » puis le format, en texte : « DOLBY VISION », « DOLBY ATMOS », « DOLBY TRUEHD », « DOLBY DIGITAL+ ».
function dolby(word, label) {
    return wordmark('DOLBY', word, label);
}

// Un sigle gras, éventuellement suivi d'un petit mot plus fin : « 4K UHD », « HDR10+ », « DTS HD ».
function wordmark(main, sub, label) {
    const size = 13;
    const mainW = textWidth(main, size, 0.4);
    let body = `<text x="0" y="15" ${FONT} font-size="${size}" font-weight="800" letter-spacing="0.4">${main}</text>`;
    let width = mainW;
    if (sub) {
        const sx = mainW + 4;
        body += `<text x="${sx}" y="14.6" ${FONT} font-size="8.5" font-weight="600" letter-spacing="0.8" opacity="0.85">${sub}</text>`;
        width = sx + textWidth(sub, 8.5, 0.8);
    }
    return svg(width + 1, body, label);
}

/**
 * Les logos d'un titre, dans l'ordre : image (Dolby Vision ou HDR), définition, son.
 * item : { dvProfile, hdrType, resolution, audioTag } (src/sources/jellyfin.js).
 */
export function formatLogos(item) {
    const logos = [];
    const hdr = String(item.hdrType || '');
    const dv = item.dvProfile || (hdr.includes('Dolby Vision') ? 'DV' : '');
    if (dv) logos.push({ key: 'dv', title: `Dolby Vision${dv !== 'DV' ? ' ' + dv : ''}`, svg: dolby('VISION', 'Dolby Vision') });
    if (hdr.includes('HDR10+')) logos.push({ key: 'hdr', title: 'HDR10+', svg: wordmark('HDR10+', '', 'HDR10+') });
    else if (!dv && hdr.includes('HDR10')) logos.push({ key: 'hdr', title: 'HDR10', svg: wordmark('HDR10', '', 'HDR10') });
    else if (!dv && hdr.includes('HLG')) logos.push({ key: 'hdr', title: 'HLG', svg: wordmark('HLG', '', 'HLG') });

    const res = String(item.resolution || '');
    if (res.startsWith('4K')) logos.push({ key: 'res', title: '4K Ultra HD', svg: wordmark('4K', 'UHD', '4K Ultra HD') });
    else if (res === '1080p') logos.push({ key: 'res', title: 'Full HD 1080p', svg: wordmark('HD', '1080P', 'Full HD 1080p') });
    else if (res === '720p') logos.push({ key: 'res', title: 'HD 720p', svg: wordmark('HD', '720P', 'HD 720p') });

    const audio = String(item.audioTag || '').toUpperCase();
    if (audio.includes('ATMOS')) logos.push({ key: 'audio', title: item.audioTag, svg: dolby('ATMOS', 'Dolby Atmos') });
    else if (audio === 'TRUEHD') logos.push({ key: 'audio', title: 'Dolby TrueHD', svg: dolby('TRUEHD', 'Dolby TrueHD') });
    else if (audio.includes('DTS')) logos.push({ key: 'audio', title: 'DTS-HD', svg: wordmark('DTS', 'HD', 'DTS-HD') });
    else if (audio === 'EAC3') logos.push({ key: 'audio', title: 'Dolby Digital Plus', svg: dolby('DIGITAL+', 'Dolby Digital Plus') });
    else if (audio === 'AC3') logos.push({ key: 'audio', title: 'Dolby Digital', svg: dolby('DIGITAL', 'Dolby Digital') });
    return logos;
}
