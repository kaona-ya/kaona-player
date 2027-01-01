// Quick command palette (Ctrl+K / ⌘K): jump to any song, album, artist or
// playlist in the library, or run a player/navigation action from the keyboard.

import { h } from './dom.js';
import { fold } from './match.js';
import { t as tr } from './i18n.js';
import { icon as lineIcon } from './icons.js';
import { GLYPH_ICONS } from './sheet-glyphs.js';
import { strictTrack } from './spotify-strict.js';

export function buildPaletteItems({ query = '', library, actions = [], limit = 20 }) {
    const q = fold(query).trim();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const matchesAll = (text) => {
        if (!tokens.length) return true;
        const f = fold(text);
        return tokens.every((tk) => f.includes(tk));
    };
    const scoreText = (primary, secondary = '') => {
        if (!tokens.length) return 1;
        const p = fold(primary);
        const s = fold(secondary);
        const full = p + ' ' + s;
        if (!tokens.every((tk) => full.includes(tk))) return 0;
        if (p === q) return 100;
        if (p.startsWith(q)) return 80;
        if (tokens.every((tk) => p.includes(tk))) return 60;
        return 35;
    };

    const out = [];

    for (const a of actions) {
        const sc = scoreText(a.title, a.sub || a.keywords || '');
        if (sc > 0) out.push({ ...a, kind: 'action', score: tokens.length ? sc + 5 : 50 });
    }

    if (library) {
        const playlists = [
            ...(library.playlists || []).map((p) => ({
                kind: 'playlist', id: p.id, title: p.title,
                sub: 'Playlist · ' + tr('common.trackCount', { n: p.count || 0 }),
                icon: '♫', route: '/playlist/' + encodeURIComponent(p.id),
            })),
            ...(typeof library.serverPlaylists === 'function' ? library.serverPlaylists() : []).map((p) => ({
                kind: 'server-playlist', id: p.id, title: p.title,
                sub: `Playlist · ${p.serverName || tr('views.src.server')}`,
                icon: '☁', route: '/server-playlist/' + encodeURIComponent(p.id),
            })),
        ];
        for (const p of playlists) {
            const sc = scoreText(p.title, p.sub);
            if (sc > 0) out.push({ ...p, score: sc + 3 });
        }

        if (tokens.length) {
            for (const a of (typeof library.artists === 'function' ? library.artists() : [])) {
                if (!a || !a.name) continue;
                const sc = scoreText(a.name, tr('views.rows.artist'));
                if (sc > 0) {
                    out.push({
                        kind: 'artist', id: a.id || a.name, title: a.name,
                        sub: tr('views.rows.artist') + ' · ' + tr('common.trackCount', { n: a.trackCount || 0 }),
                        icon: '◎', route: '/artist/' + encodeURIComponent(a.id || a.name),
                        score: sc + 2,
                    });
                }
            }
            for (const al of (typeof library.albums === 'function' ? library.albums() : [])) {
                if (!al || !al.title) continue;
                const sc = scoreText(al.title, al.artist || '');
                if (sc > 0) {
                    out.push({
                        kind: 'album', id: al.id, title: al.title,
                        sub: `Album · ${al.artist || tr('common.unknownArtist')}`,
                        icon: '◉', route: '/album/' + encodeURIComponent(al.id),
                        score: sc + 1,
                    });
                }
            }
            const all = library.allLocalTracks || library.allTracks;
            const tracks = typeof all === 'function' ? all.call(library) : [];
            let trackCount = 0;
            for (const t of tracks) {
                if (!t || !t.title || t.unavailable || t.access === 'blocked') continue;
                if (!matchesAll(`${t.title} ${t.artist || ''} ${t.album || ''}`)) continue;
                const sc = scoreText(t.title, `${t.artist || ''} ${t.album || ''}`);
                if (sc > 0) {
                    out.push({
                        kind: 'track', id: t.id, title: t.title,
                        sub: [t.artist, t.album].filter(Boolean).join(' · ') || tr('views.rows.title'),
                        icon: '▶', trackId: t.id,
                        score: sc,
                    });
                    if (++trackCount >= limit * 3) break;
                }
            }
        }
    }

    out.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title), 'fr'));
    return out.slice(0, limit);
}

export function defaultPaletteActions({ getPlayer, go, openSettings = null, radio, sleep, library, toast }) {
    // The song playing, for « Trouver des titres similaires » (its page, similar-view.js, as the track menu does).
    const p = getPlayer && getPlayer();
    const nowId = p && typeof p.state === 'function' ? p.state().track : '';
    const now = nowId && library && typeof library.getTrackSync === 'function' ? library.getTrackSync(nowId) : null;
    return [
        {
            id: 'act:toggle', title: tr('shortcutsHelp.playPause'), sub: tr('commandPalette.toggleSub'), icon: '⏯', keywords: 'play pause stop',
            run: () => { const pl = getPlayer && getPlayer(); if (pl) pl.toggle(); },
        },
        now && go && !strictTrack(now) ? {
            id: 'act:similar', title: tr('mobile.sheet.similar'), sub: [now.title, now.artist].filter(Boolean).join(' · '), icon: '✨', keywords: 'radio titre song similaires similar',
            run: () => go('/similar/' + encodeURIComponent(now.id)),
        } : null,
        {
            id: 'act:daily', title: tr('commandPalette.daily'), sub: tr('commandPalette.dailySub'), icon: '📻', keywords: 'mix radio quotidien',
            // The app's radio (app.js) plays it; its page otherwise.
            run: () => { if (radio && radio.daily) radio.daily(); else if (go) go('/mix/daily'); },
        },
        {
            id: 'act:discover', title: tr('commandPalette.discover'), sub: tr('commandPalette.discoverSub'), icon: '✦', keywords: 'decouvertes mix',
            run: () => { if (radio && radio.discover) radio.discover(); else if (go) go('/mix/discover'); },
        },
        {
            id: 'act:releases', title: tr('commandPalette.releases'), sub: tr('commandPalette.releasesSub'), icon: '🆕', keywords: 'nouveautes sorties releases',
            run: () => go && go('/new'),
        },
        {
            id: 'act:blend', title: tr('views.social.blendBtn'), sub: tr('views.social.blendTitle'), icon: '🤝', keywords: 'blend amis social affinite mix',
            // A Blend starts from someone's profile (Lucas, 20 Nov.): here, the list of his Blends.
            run: () => go && go('/blend'),
        },
        {
            id: 'act:liked', title: tr('commandPalette.liked'), sub: tr('commandPalette.likedSub'), icon: '♥', keywords: 'favoris likes coeur',
            run: () => go && go('/liked'),
        },
        {
            id: 'act:stats', title: tr('commandPalette.stats'), sub: tr('commandPalette.statsSub'), icon: '📊', keywords: 'statistiques top ecoutes',
            run: () => go && go('/stats'),
        },
        {
            id: 'act:queue', title: tr('commandPalette.queue'), sub: tr('commandPalette.queueSub'), icon: '≡', keywords: 'file queue attente',
            run: () => go && go('/queue'),
        },
        {
            id: 'act:sleep30', title: tr('commandPalette.sleep30'), sub: tr('commandPalette.sleep30Sub'), icon: '🌙', keywords: 'minuteur sommeil sleep veille',
            run: () => { if (sleep) sleep.setMinutes(30); },
        },
        {
            id: 'act:offline', title: tr('commandPalette.offline'), sub: tr('commandPalette.offlineSub'), icon: '⤓', keywords: 'hors ligne offline avion',
            run: async () => {
                if (!library || typeof library.setOfflineMode !== 'function') return;
                const next = library.offlineMode === 'on' ? 'auto' : 'on';
                await library.setOfflineMode(next);
                if (toast) toast(next === 'on' ? tr('commandPalette.offlineOn') : tr('commandPalette.offlineAuto'));
            },
        },
        {
            id: 'act:settings', title: tr('commandPalette.settings'), sub: tr('commandPalette.settingsSub'), icon: '⚙', keywords: 'reglages parametres settings',
            run: () => (openSettings ? openSettings() : go && go('/settings')),
        },
    ].filter(Boolean);
}

export function setupCommandPalette({ library, getPlayer, go, openSettings = null, radio, sleep, toast }) {
    let veil = null;
    let prevFocus = null;
    let activeIdx = 0;
    let currentItems = [];

    function close() {
        if (!veil) return;
        veil.remove();
        veil = null;
        if (prevFocus && typeof prevFocus.focus === 'function') {
            try { prevFocus.focus(); } catch { /* element gone */ }
        }
        prevFocus = null;
    }

    function execute(item, { playNext = false } = {}) {
        if (!item) return;
        close();
        if (typeof item.run === 'function') { item.run(); return; }
        const p = getPlayer && getPlayer();
        if (item.kind === 'track' && item.trackId && p) {
            if (playNext && typeof p.playNext === 'function') {
                p.playNext([item.trackId]);
                if (toast) toast(tr('views.row.nextToast', { title: item.title }));
            } else {
                p.playTracks([item.trackId], 0, 'search', item.title);
            }
            return;
        }
        if (item.route && go) go(item.route);
    }

    function open() {
        if (veil) { close(); return; }
        prevFocus = document.activeElement;
        const actions = defaultPaletteActions({ getPlayer, go, openSettings, radio, sleep, library, toast });
        const input = h('input', {
            type: 'search',
            class: 'cmd-palette__input',
            placeholder: tr('commandPalette.placeholder'),
            'aria-label': tr('commandPalette.label'),
            autocomplete: 'off',
            spellcheck: 'false',
        });
        const listEl = h('div', { class: 'cmd-palette__list', role: 'listbox' });

        function paint() {
            currentItems = buildPaletteItems({ query: input.value, library, actions, limit: 16 });
            if (activeIdx >= currentItems.length) activeIdx = Math.max(0, currentItems.length - 1);
            if (!currentItems.length) {
                listEl.replaceChildren(h('div', { class: 'cmd-palette__empty muted' }, tr('commandPalette.noResults')));
                return;
            }
            listEl.replaceChildren(...currentItems.map((it, i) => {
                const row = h('button', {
                    type: 'button',
                    role: 'option',
                    'aria-selected': i === activeIdx ? 'true' : 'false',
                    class: 'cmd-palette__item' + (i === activeIdx ? ' is-active' : ''),
                    onmouseenter: () => {
                        activeIdx = i;
                        for (let k = 0; k < listEl.children.length; k++) {
                            const c = listEl.children[k];
                            c.classList.toggle('is-active', k === activeIdx);
                            c.setAttribute('aria-selected', k === activeIdx ? 'true' : 'false');
                        }
                    },
                    onclick: (e) => execute(it, { playNext: e.shiftKey }),
                },
                h('span', { class: 'cmd-palette__icon', 'aria-hidden': 'true' }, (GLYPH_ICONS[it.icon] && lineIcon(GLYPH_ICONS[it.icon], { size: 16 })) || it.icon || '•'),
                h('span', { class: 'cmd-palette__main' },
                    h('span', { class: 'cmd-palette__title' }, it.title),
                    it.sub ? h('small', { class: 'cmd-palette__sub' }, it.sub) : null));
                return row;
            }));
            const activeEl = listEl.children[activeIdx];
            if (activeEl && typeof activeEl.scrollIntoView === 'function') activeEl.scrollIntoView({ block: 'nearest' });
        }

        input.addEventListener('input', () => { activeIdx = 0; paint(); });
        input.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (currentItems.length) { activeIdx = (activeIdx + 1) % currentItems.length; paint(); }
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (currentItems.length) { activeIdx = (activeIdx - 1 + currentItems.length) % currentItems.length; paint(); }
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (currentItems[activeIdx]) execute(currentItems[activeIdx], { playNext: e.shiftKey });
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
            }
        });

        veil = h('div', { class: 'keys-veil cmd-palette-veil', onclick: (e) => { if (e.target === veil) close(); } },
            h('div', { class: 'keys cmd-palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('commandPalette.label') },
                h('div', { class: 'cmd-palette__head' }, input),
                listEl,
                h('div', { class: 'cmd-palette__foot muted' },
                    tr('commandPalette.foot'))));
        document.body.append(veil);
        activeIdx = 0;
        paint();
        input.focus();
    }

    return { open, close, toggle: () => (veil ? close() : open()) };
}
