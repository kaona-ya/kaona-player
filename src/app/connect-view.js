// The Devices page (#/devices). The account's other players,
// what they play, and their remote: previous, play/pause, next, position,
// volume, « Écouter ici » and « Envoyer ma lecture ». Kept up to date by
// Kaona Connect's long polling while the page is open.

import { h, thumb } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const fmt = (ms) => { const s = Math.max(0, Math.floor((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const KIND_ICON = { desktop: 'laptop', mobile: 'phone', web: 'globe' };

export function viewDevices({ connect, kaona, toast, go, library }) {
    // A song's cover: the one the other device sent, else this device's own for the same song (a server's
    // cover with credentials in its address is never sent: connect.js).
    const coverOf = (tr) => {
        if (tr.cover) return tr.cover;
        try {
            const id = library && tr.ref && typeof library.idFromRef === 'function' ? library.idFromRef(tr.ref) : null;
            return (id && (library.getTrackSync(id) || {}).cover) || '';
        } catch { return ''; }
    };
    const root = h('div', { class: 'page devices' });
    const head = h('div', { class: 'page__head' }, h('h1', { class: 'page__title' }, t('common.devices')));
    const list = h('div', { class: 'devices__list' });
    root.append(head,
        h('p', { class: 'muted' }, t('connectView.intro')),
        list);

    if (!kaona.isSignedIn()) {
        list.append(h('div', { class: 'empty' }, h('strong', null, t('connectView.signInTitle')), h('p', null, t('connectView.signInText')),
            h('button', { class: 'btn', onclick: () => go('/settings?tab=general') }, t('connectView.signIn'))));
        return root;
    }
    if (!connect) { list.append(h('p', { class: 'muted' }, t('connectView.starting'))); return root; }
    connect.start();

    let devices = [];
    let receivedAt = Date.now();
    const cards = new Map();
    // Where each one is now, from what it said and how old that is.
    const position = (d) => { const s = d.state || {}; return Math.min(s.durationMs || Infinity, (s.positionMs || 0) + (s.playing ? (d.ageMs || 0) + (Date.now() - receivedAt) : 0)); };

    function act(fn, done) {
        return async (e) => {
            const b = e && e.currentTarget;
            if (b) b.disabled = true;
            try { await fn(); if (done) toast(done); } catch (err) { toast(err.message || String(err), 5000); }
            if (b) b.disabled = false;
        };
    }

    function card(d) {
        const s = d.state || {};
        const tr = s.track;
        const bar = h('input', { type: 'range', class: 'device__seek', min: 0, max: Math.max(1, Math.round((s.durationMs || 0) / 1000)), value: Math.round(position(d) / 1000), disabled: !tr, 'aria-label': t('connectView.position'),
            onchange: (e) => connect.send(d.id, 'seek', { seconds: Number(e.target.value) }).catch((err) => toast(err.message || String(err))) });
        const time = h('span', { class: 'device__time' }, tr ? `${fmt(position(d))} / ${fmt(s.durationMs)}` : '');
        const vol = Number.isFinite(s.volume) ? h('input', { type: 'range', class: 'device__vol', min: 0, max: 100, value: Math.round(s.volume * 100), 'aria-label': t('connectView.volume'),
            onchange: (e) => connect.send(d.id, 'volume', { value: Number(e.target.value) / 100 }).catch((err) => toast(err.message || String(err))) }) : null;
        const el = h('div', { class: 'device' + (s.playing ? ' is-playing' : '') },
            h('div', { class: 'device__head' },
                icon(KIND_ICON[d.kind] || 'speaker', { size: 22, cls: 'device__icon' }),
                h('div', { class: 'device__name' }, d.name, h('small', null, s.playing ? t('connectView.playing') : tr ? t('connectView.paused') : t('connectView.idle')))),
            tr ? h('div', { class: 'device__now' },
                coverOf(tr) ? h('img', { class: 'device__art', src: thumb(coverOf(tr), 168), alt: '', loading: 'lazy' }) : h('div', { class: 'device__art art--empty' }, '♪'),
                h('div', { class: 'device__track' }, h('strong', null, tr.title || t('connectView.untitled')), h('span', { class: 'muted' }, [tr.artist, tr.album].filter(Boolean).join(' · ')))) : null,
            tr ? h('div', { class: 'device__progress' }, bar, time) : null,
            h('div', { class: 'device__controls' },
                h('button', { class: 'btn btn--icon', 'aria-label': t('common.previous'), disabled: !tr, onclick: act(() => connect.send(d.id, 'prev')) }, icon('prev', { size: 16 })),
                h('button', { class: 'btn btn--primary btn--icon', 'aria-label': s.playing ? t('common.pause') : t('common.play'), disabled: !tr, onclick: act(() => connect.send(d.id, s.playing ? 'pause' : 'play')) }, icon(s.playing ? 'pause' : 'play', { size: 16 })),
                h('button', { class: 'btn btn--icon', 'aria-label': t('common.next'), disabled: !tr, onclick: act(() => connect.send(d.id, 'next')) }, icon('next', { size: 16 })),
                vol),
            h('div', { class: 'device__actions' },
                h('button', { class: 'btn', disabled: !tr, title: t('connectView.takeTitle'), onclick: act(() => connect.takeOver(d), t('connectView.taken')) }, icon('listenHere', { size: 16 }), t('connectView.listenHere')),
                h('button', { class: 'btn', title: t('connectView.sendTitle'), onclick: act(() => connect.handOver(d), t('connectView.sent', { name: d.name })) }, icon('send', { size: 16 }), t('connectView.send'))));
        el._tick = () => { if (!tr) return; if (document.activeElement !== bar) bar.value = Math.round(position(d) / 1000); time.textContent = `${fmt(position(d))} / ${fmt(s.durationMs)}`; };
        return el;
    }

    function paint() {
        cards.clear();
        if (!devices.length) {
            list.replaceChildren(h('div', { class: 'empty' }, h('strong', null, t('connectView.emptyTitle')),
                t('connectView.emptyText')));
            return;
        }
        list.replaceChildren(...devices.map((d) => { const c = card(d); cards.set(d.id, c); return c; }));
    }
    list.append(h('p', { class: 'muted' }, t('connectView.searching')));
    let mounted = false;
    let stop = () => {};
    let ticker = null;
    const cleanup = () => {
        if (ticker) { clearInterval(ticker); ticker = null; }
        stop();
    };
    stop = connect.watch((ds, at) => {
        if (root.isConnected) mounted = true;
        else if (mounted) { cleanup(); return; }
        devices = ds;
        receivedAt = at;
        paint();
    });
    ticker = setInterval(() => {
        if (!root.isConnected) { cleanup(); return; }
        mounted = true;
        for (const c of cards.values()) if (c._tick) c._tick();
    }, 1000);
    if (ticker && ticker.unref) ticker.unref();
    root._cleanup = cleanup;
    return root;
}
