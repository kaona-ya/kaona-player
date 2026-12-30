// Visual lyrics card generator & modal (D14): renders 1 to 4 selected lyric
// lines (with optional phonetic/romanized subtitle), album artwork, title,
// artist, and Kaona Music branding onto a high-resolution Canvas that
// can be copied to the clipboard or saved as a PNG image.

import { h } from './dom.js';
import { icon } from './icons.js';
import { hexToRgb } from './themes.js';
import { t as tr } from './i18n.js';
import { PLAYER_NAME } from '../config/brand.js';

function wrapCanvasLines(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    const out = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
        const test = cur + ' ' + words[i];
        if (ctx.measureText(test).width <= maxWidth) cur = test;
        else { out.push(cur); cur = words[i]; }
    }
    out.push(cur);
    return out;
}

async function loadImage(url) {
    if (!url || typeof Image === 'undefined') return null;
    try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
        return img;
    } catch {
        return null;
    }
}

/// Renders a 1080px-wide visual lyrics card onto `canvas` and returns it.
export async function renderLyricsCardCanvas(canvas, { lines = [], title = '', artist = '', album = '', coverUrl = '', accentHex = '#c4a8ff' } = {}) {
    const W = 1080;
    const picked = (lines || []).slice(0, 4);
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return canvas;

    // Measure wrapped lines first so the card height fits 1..4 lines gracefully
    ctx.font = '700 46px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const maxTextW = W - 160;
    const blocks = picked.map((l) => {
        const mainText = typeof l === 'string' ? l : (l.text || '');
        const subText = typeof l === 'object' && l ? (l.sub || '') : '';
        ctx.font = '700 46px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        const mainWrapped = wrapCanvasLines(ctx, mainText, maxTextW);
        ctx.font = '500 28px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        const subWrapped = subText ? wrapCanvasLines(ctx, subText, maxTextW) : [];
        return { mainWrapped, subWrapped };
    });

    let bodyH = 0;
    for (const b of blocks) {
        bodyH += b.mainWrapped.length * 60;
        if (b.subWrapped.length) bodyH += b.subWrapped.length * 38 + 8;
        bodyH += 28;
    }
    const H = Math.max(1080, Math.min(1440, 380 + bodyH));
    canvas.width = W;
    canvas.height = H;

    const rgb = hexToRgb(accentHex) || [196, 168, 255];

    // Deep atmospheric gradient background
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, `rgb(${Math.round(rgb[0] * 0.28 + 12)}, ${Math.round(rgb[1] * 0.24 + 12)}, ${Math.round(rgb[2] * 0.32 + 18)})`);
    bgGrad.addColorStop(0.55, '#0f1017');
    bgGrad.addColorStop(1, '#08090d');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Radial accent glow in top-left and bottom-right
    const glow1 = ctx.createRadialGradient(W * 0.18, H * 0.14, 10, W * 0.18, H * 0.14, W * 0.65);
    glow1.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.34)`);
    glow1.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow1;
    ctx.fillRect(0, 0, W, H);

    // Subtle glass frame
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 2;
    if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(44, 44, W - 88, H - 88, 36);
        ctx.stroke();
    }

    // Header: Cover Art + Title + Artist
    const img = await loadImage(coverUrl);
    const artX = 88, artY = 92, artS = 124;
    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(artX, artY, artS, artS, 20);
    else ctx.rect(artX, artY, artS, artS);
    ctx.clip();
    if (img) {
        ctx.drawImage(img, artX, artY, artS, artS);
    } else {
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.35)`;
        ctx.fillRect(artX, artY, artS, artS);
    }
    ctx.restore();

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f5f6fa';
    ctx.font = '700 36px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(String(title || '').slice(0, 44), artX + artS + 28, artY + 18);

    ctx.fillStyle = 'rgba(243, 244, 248, 0.72)';
    ctx.font = '500 28px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(String(artist || '').slice(0, 52), artX + artS + 28, artY + 68);

    // Decorative quote glyph
    ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.45)`;
    ctx.font = '800 96px Georgia, serif';
    ctx.fillText('“', 80, 248);

    // Lyric lines
    let y = 320;
    for (const b of blocks) {
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 46px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        for (const wl of b.mainWrapped) {
            ctx.fillText(wl, 88, y);
            y += 60;
        }
        if (b.subWrapped.length) {
            y += 4;
            ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.88)`;
            ctx.font = '500 28px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
            for (const sl of b.subWrapped) {
                ctx.fillText(sl, 88, y);
                y += 38;
            }
        }
        y += 28;
    }

    // Footer watermark
    ctx.fillStyle = 'rgba(243, 244, 248, 0.48)';
    ctx.font = '600 22px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillText(PLAYER_NAME, 88, H - 96);
    if (album) {
        ctx.textAlign = 'right';
        ctx.fillText(String(album).slice(0, 42), W - 88, H - 96);
        ctx.textAlign = 'left';
    }

    return canvas;
}

export function openLyricsCardModal({ allLines = [], startIndex = 0, track = {}, toast = () => {} }) {
    if (typeof document === 'undefined' || !allLines.length) return;
    const baseIdx = Math.max(0, Math.min(allLines.length - 1, startIndex));
    const candidates = allLines.slice(baseIdx, Math.min(allLines.length, baseIdx + 6));
    const selected = new Set([0, ...(candidates.length > 1 ? [1] : [])]);

    const accentHex = getComputedStyle(document.documentElement).getPropertyValue('--k-accent').trim() || '#c4a8ff';
    const previewCanvas = h('canvas', { class: 'lyr-card-modal__canvas', width: 1080, height: 1080 });

    const refreshPreview = () => {
        const chosen = candidates.filter((_, idx) => selected.has(idx)).slice(0, 4);
        renderLyricsCardCanvas(previewCanvas, {
            lines: chosen.length ? chosen : [candidates[0]],
            title: track.title || '',
            artist: track.artist || '',
            album: track.album || '',
            coverUrl: track.cover || '',
            accentHex,
        });
    };

    const lineChips = candidates.map((l, idx) => {
        const text = typeof l === 'string' ? l : (l.text || '');
        const chip = h('button', {
            type: 'button',
            class: 'chip' + (selected.has(idx) ? ' is-on' : ''),
            onclick: () => {
                if (selected.has(idx)) {
                    if (selected.size > 1) selected.delete(idx);
                } else if (selected.size < 4) {
                    selected.add(idx);
                }
                chip.classList.toggle('is-on', selected.has(idx));
                refreshPreview();
            },
        }, text.slice(0, 60));
        return chip;
    });

    const close = () => veil.remove();

    const copyImg = async () => {
        try {
            const blob = await new Promise((res) => previewCanvas.toBlob(res, 'image/png'));
            if (blob && typeof ClipboardItem !== 'undefined' && navigator.clipboard && navigator.clipboard.write) {
                await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
                toast(tr('lyricsPanel.cardCopied'));
                return;
            }
            downloadImg();
        } catch {
            downloadImg();
        }
    };

    const downloadImg = () => {
        const a = document.createElement('a');
        const safeTitle = String(track.title || 'kaona-lyrics').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
        a.download = `${safeTitle}-lyrics.png`;
        a.href = previewCanvas.toDataURL('image/png');
        a.click();
        toast(tr('lyricsPanel.cardSaved'));
    };

    const veil = h('div', { class: 'ask-veil lyr-card-veil', onclick: (e) => { if (e.target === veil) close(); } },
        h('div', { class: 'ask lyr-card-modal', role: 'dialog', 'aria-label': tr('lyricsPanel.cardTitle') },
            h('div', { class: 'keys__head' },
                h('strong', null, tr('lyricsPanel.cardTitle')),
                h('button', { type: 'button', class: 'collab__close', 'aria-label': tr('common.close'), title: tr('common.close'), onclick: close }, icon('close', { size: 16 }))),
            h('div', { class: 'chips lyr-card-modal__chips' }, ...lineChips),
            h('div', { class: 'lyr-card-modal__preview' }, previewCanvas),
            h('div', { class: 'ask__acts' },
                h('button', { type: 'button', class: 'btn', onclick: downloadImg }, tr('lyricsPanel.cardDownload')),
                h('button', { type: 'button', class: 'btn btn--primary', onclick: copyImg }, tr('lyricsPanel.cardCopy')))));

    document.body.append(veil);
    refreshPreview();
}
