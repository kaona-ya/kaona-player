// Kaolu Account : le QR code d'appairage (affiché par l'appareil à connecter) et sa lecture par la caméra
// d'un appareil déjà connecté. Le QR contient seulement le code court (ABCD-EFGH), valable 5 minutes ;
// c'est l'appareil connecté qui le valide auprès de kaona-api (src/pairing.js du serveur).

import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';

const PREFIX = 'KAONA-PAIR:';

/** Le SVG du QR code d'un code d'appairage. */
export function pairQrSvg(code, { size = 196 } = {}) {
    const qr = qrcode(0, 'M');
    qr.addData(PREFIX + String(code || '').toUpperCase());
    qr.make();
    const n = qr.getModuleCount();
    const quiet = 2;
    const total = n + quiet * 2;
    let path = '';
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR code d'appairage"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** Le SVG du QR code d'une adresse (trakt.tv/activate…), à lire avec un téléphone. */
export function linkQrSvg(url, { size = 150 } = {}) {
    const qr = qrcode(0, 'M');
    qr.addData(String(url || ''));
    qr.make();
    const n = qr.getModuleCount();
    const quiet = 2;
    const total = n + quiet * 2;
    let path = '';
    for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="QR code de l'adresse"><rect width="${total}" height="${total}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`;
}

/** Le code d'appairage lu dans un texte (QR de Kaona, ou code tapé). '' si rien de valable. */
export function pairCodeFrom(text) {
    const m = /([A-HJ-NP-Z2-9]{4})-?([A-HJ-NP-Z2-9]{4})/.exec(String(text || '').toUpperCase().replace(/\s+/g, ''));
    return m ? `${m[1]}-${m[2]}` : '';
}

/**
 * Lit un QR code avec la caméra arrière, dans `video` (un élément <video> déjà dans la page).
 * Rend { stop } ; `onCode(code)` est appelé une fois, au premier code Kaona lu.
 */
export async function scanPairQr(video, onCode) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('caméra indisponible sur cet appareil');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    video.srcObject = stream;
    video.setAttribute('playsinline', '');
    video.muted = true;
    await video.play().catch(() => {});
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let stopped = false;
    let timer = null;
    const stop = () => {
        stopped = true;
        clearTimeout(timer);
        for (const t of stream.getTracks()) t.stop();
        video.srcObject = null;
    };
    const tick = () => {
        if (stopped) return;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (w && h) {
            // Réduit à 640 px de large : assez pour un QR tenu devant l'écran, et rapide.
            const scale = Math.min(1, 640 / w);
            canvas.width = Math.round(w * scale);
            canvas.height = Math.round(h * scale);
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const found = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
            const code = found && found.data.startsWith(PREFIX) ? pairCodeFrom(found.data.slice(PREFIX.length)) : '';
            if (code) {
                stop();
                onCode(code);
                return;
            }
        }
        timer = setTimeout(tick, 200);
    };
    tick();
    return { stop };
}
