// Jam Kaona's QR code (docs/JAM-KAONA.md): the link of the guests' page,
// https://kaona-api.lucasmoreau.fr/jam#<key>, read by a phone's camera from
// the sofa. The fewer its squares, the bigger each one on the TV: the link is
// written in capitals before its # (QR « alphanumeric » mode, 5.5 bits a
// character instead of 8; the address and kaona-api's /JAM route take any
// case), and the key is in capitals already (base32). With the key of 18
// characters kaona-api gives, that makes a code of version 3 (29 × 29
// squares) at level M, instead of version 4 (33 × 33) written as is.
//
// JAM_QR_CAPITALS false: the link as is, one segment of bytes (if a phone
// were ever found that does not open a link in capitals).

import qrcode from 'qrcode-generator';

export const JAM_QR_CAPITALS = true;
// The QR alphanumeric mode's characters.
const ALNUM = /^[0-9A-Z $%*+\-./:]+$/;

/** The QR code's segments for a Jam link: [text, mode] pairs. */
export function jamQrSegments(link, { capitals = JAM_QR_CAPITALS } = {}) {
    const text = String(link || '');
    const m = /^(https?:\/\/[^#\s]+)#([A-Za-z2-7]{16,32})$/.exec(text);
    if (!capitals || !m) return [[text, 'Byte']];
    const head = m[1].toUpperCase();
    const key = m[2].toUpperCase();
    if (!ALNUM.test(head)) return [[text, 'Byte']];
    return [[head, 'Alphanumeric'], ['#', 'Byte'], [key, 'Alphanumeric']];
}

/** The text a phone reads in the code (the segments end to end). */
export const jamQrText = (link, opts) => jamQrSegments(link, opts).map(([t]) => t).join('');

/** The code's squares: { size, dark(row, col) }. */
export function jamQrMatrix(link, opts) {
    const qr = qrcode(0, 'M');
    for (const [data, mode] of jamQrSegments(link, opts)) qr.addData(data, mode);
    qr.make();
    const size = qr.getModuleCount();
    return { size, dark: (r, c) => qr.isDark(r, c) };
}

/**
 * The code as an SVG element: black squares on white, with its quiet zone
 * (`quiet` squares on each side, white too), each square `module` pixels
 * wide (whole pixels: sharp edges on the TV).
 */
export function jamQrSvg(link, { module = 8, quiet = 4, label = 'QR code' } = {}) {
    const { size, dark } = jamQrMatrix(link);
    const total = size + quiet * 2;
    const px = Math.max(1, Math.round(module)) * total;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
    svg.setAttribute('width', String(px));
    svg.setAttribute('height', String(px));
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', String(label));
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', String(total));
    bg.setAttribute('height', String(total));
    bg.setAttribute('fill', '#fff');
    let d = '';
    for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) if (dark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', '#000');
    svg.append(bg, path);
    return svg;
}
