// The computer's player bar when another device of the account plays and
// this one does not: the bar shows that device's song, playing, with its
// position, and its buttons drive it (Kaona Connect). The
// devices button turns purple; « Écouter ici » in its menu brings the sound
// here. The right of the bar (devices, queue, volume) stays this device's.
// The phone has its own (mobile.js, paintRemoteMini); on a narrow window
// that one shows, this one hides (theme.css).

import { h, thumb } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { withoutBrand } from '../config/brand.js';

const SVG = {
    prev: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
    next: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M16 6h2v12h-2zM6 18l8.5-6L6 6z"/></svg>',
    play: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.14v13.72a1 1 0 0 0 1.55.83l10.5-6.86a1 1 0 0 0 0-1.66L9.55 4.31A1 1 0 0 0 8 5.14z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
    device: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5.5" width="13" height="9.5" rx="1.5"/><path d="M6 19h6"/><path d="M9 15v4"/><rect x="17" y="8" width="4.5" height="11" rx="1.2"/></svg>',
};
// « Kaona mobile · iOS » → « iPhone », « Kaona bureau · Windows » → « bureau · Windows »,
// « Kaona bureau · MacBook » → « MacBook ».
const shortName = (name) => withoutBrand(name).replace(/^mobile · iOS$/i, 'iPhone').replace(/^mobile · Android$/i, 'Android').replace(/^bureau · (MacBook|Mac)$/i, '$1');
const clock = (ms) => { const t = Math.max(0, Math.round((ms || 0) / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

export function setupRemoteBar({ bar, connect, getPlayer, toast }) {
    if (!bar || !connect) return;
    let others = [];
    let at = 0;
    let shown = null; // the device the bar shows
    let sig = '';
    let timer = null;
    const el = h('div', { class: 'k-rbar', hidden: true, role: 'region', 'aria-label': t('remoteBar.region') });
    bar.append(el);

    const localPlaying = () => { const p = getPlayer(); return !!(p && p.state().playing); };
    const position = (d) => {
        const s = d.state || {};
        const extra = s.playing ? (d.ageMs || 0) + Math.max(0, Date.now() - at) : 0;
        return Math.min(s.durationMs || Infinity, (s.positionMs || 0) + extra);
    };
    const send = async (cmd, args) => {
        if (!shown) return;
        try { await connect.send(shown.id, cmd, args); } catch (e) { toast(t('remoteBar.error', { msg: e.message || e }), 4000); }
    };

    // The one playing (the latest to say so); a device paused there stays
    // shown until another plays, so its « play » brings it back.
    function pick() {
        if (localPlaying()) return null;
        const playing = others.filter((x) => x.state && x.state.playing && x.state.track).sort((a, b) => (a.ageMs || 0) - (b.ageMs || 0))[0];
        if (playing) return playing;
        return shown ? others.find((x) => x.id === shown.id && x.state && x.state.track) || null : null;
    }

    function paint() {
        shown = pick();
        bar.classList.toggle('is-remote-desk', !!shown);
        const out = bar.querySelector('.k-outbtn');
        if (out) {
            out.classList.toggle('is-remote', !!shown);
            out.title = shown ? t('remoteBar.outTitle', { name: shortName(shown.name) }) : t('remoteBar.outDefault');
        }
        el.hidden = !shown;
        if (!shown) { sig = ''; stopTick(); return; }
        const s = shown.state;
        const tr = s.track;
        const next = [shown.id, tr.ref, tr.title, s.playing, s.durationMs].join('|');
        if (next !== sig) {
            sig = next;
            const btn = (cls, label, svg, onclick) => {
                const b = h('button', { type: 'button', class: cls, 'aria-label': label, title: label, onclick });
                b.innerHTML = svg;
                return b;
            };
            const seek = h('input', { type: 'range', class: 'mu-range mu-range--seek k-rbar__seek', min: '0', max: String(Math.max(1, Math.round((s.durationMs || 0) / 1000))), step: '1', value: '0', 'aria-label': t('remoteBar.position') });
            seek.addEventListener('change', () => send('seek', { seconds: Number(seek.value) || 0 }));
            const where = h('span', { class: 'k-rbar__where' });
            where.innerHTML = SVG.device;
            where.append(t('remoteBar.where', { name: shortName(shown.name) }));
            el.replaceChildren(
                h('div', { class: 'k-rbar__np' },
                    tr.cover ? h('img', { class: 'k-rbar__art', src: thumb(tr.cover, 120), alt: '' }) : h('span', { class: 'k-rbar__art is-empty' }),
                    h('div', { class: 'k-rbar__txt' },
                        h('span', { class: 'k-rbar__t' }, tr.title || ''),
                        h('span', { class: 'k-rbar__a' }, tr.artist || ''),
                        where)),
                h('div', { class: 'k-rbar__ctl' },
                    h('div', { class: 'k-rbar__btns' },
                        btn('mu-ib', t('common.previous'), SVG.prev, () => send('prev')),
                        btn('mu-play', s.playing ? t('common.pause') : t('common.play'), s.playing ? SVG.pause : SVG.play, () => send(s.playing ? 'pause' : 'play')),
                        btn('mu-ib', t('common.next'), SVG.next, () => send('next'))),
                    h('div', { class: 'k-rbar__prog' },
                        h('span', { class: 'mu-time k-rbar__t0' }, '0:00'),
                        seek,
                        h('span', { class: 'mu-time' }, clock(s.durationMs)))));
        }
        tick();
        if (s.playing) startTick(); else stopTick();
    }

    // The position moves between the device's reports (every 15 s, and at each change).
    function tick() {
        if (!shown) return;
        const pos = position(shown);
        const t0 = el.querySelector('.k-rbar__t0');
        if (t0) t0.textContent = clock(pos);
        const seek = el.querySelector('.k-rbar__seek');
        if (seek && document.activeElement !== seek) {
            seek.value = String(Math.round(pos / 1000));
            const max = Number(seek.max) || 1;
            seek.style.setProperty('--p', `${Math.min(100, (Math.round(pos / 1000) / max) * 100)}%`);
        }
    }
    function startTick() { if (!timer) timer = setInterval(tick, 500); }
    function stopTick() { if (timer) { clearInterval(timer); timer = null; } }

    connect.watch((list, when) => { others = list || []; at = when || Date.now(); paint(); });
    // Réglages › Langue: the bar is drawn again in the new language.
    onLangChange(() => { el.setAttribute('aria-label', t('remoteBar.region')); sig = ''; paint(); });
    return { paint, shown: () => shown };
}
