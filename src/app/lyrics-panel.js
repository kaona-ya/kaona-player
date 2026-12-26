// The lyrics panel of the "now playing" screen. The screen itself belongs to
// uppwind-music-player (.mp-npfs); this panel is mounted into it by the app.
// On a desk it slides up over the stage (the "Paroles" button or the L key).
// On a phone it is a card under the player, reached by
// scrolling the screen: it follows the song live, and a tap opens it full
// screen ("open"). Synced lyrics follow the playhead; a tap on a line seeks.
// Includes side-by-side phonetic romanization / bilingual lines and visual
// lyrics card export (D14).

import { h } from './dom.js';
import { applyLyricsOffset, formatLrc, createLyricsPrefs, groupBilingualSynced, romanizeLine } from '../sources/lyrics.js';
import { openLyricsCardModal } from './lyrics-card.js';
import { promptSheet } from './views.js';
import { t as tr, onLangChange } from './i18n.js';
import { onAccountApplied } from './prefs-bus.js';

const SWIPE_PX = 56;
const phone = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 860px)') : { matches: false };

export function createLyricsPanel({ getPlayer, library, toast, storage }) {
    const prefs = createLyricsPrefs(storage);
    let root = null;      // the player's .mp-npfs
    let panel = null;
    let btn = null;
    let open = false;
    let current = null;   // { trackId, data }
    let loading = null;
    let timer = null;
    let lines = [];       // DOM lines for synced lyrics
    let groupedLines = []; // [{ t, text, sub }]
    let activeIndex = -1;

    function adjustOffset(delta) {
        if (!current || !current.trackId || !current.data) return;
        const next = prefs.shiftOffset(current.trackId, delta);
        render(current.data);
        follow();
        if (toast) toast(tr('lyricsPanel.offset', { offset: `${next > 0 ? '+' : ''}${next.toFixed(1)}` }));
    }

    function toggleRomanize() {
        const next = prefs.setRomanize(!prefs.getRomanize());
        if (panel) {
            const rBtn = panel.querySelector('.lyr__tool--rom');
            if (rBtn) rBtn.classList.toggle('is-on', next);
        }
        if (current && current.data) {
            render(current.data);
            follow();
        }
    }
    // An offset or the romanisation changed on another device (account-prefs.js): shown at once.
    const fromAccount = () => {
        const rBtn = panel && panel.querySelector('.lyr__tool--rom');
        if (rBtn) rBtn.classList.toggle('is-on', prefs.getRomanize());
        if (current && current.data) { render(current.data); follow(); }
    };
    onAccountApplied('kaona:lyrics:offsets', fromAccount);
    onAccountApplied('kaona:lyrics:romanize', fromAccount);

    function shareLyricsCard() {
        if (!current || !current.data) return;
        const p = getPlayer();
        const st = p ? p.state() : {};
        const td = (library && current.trackId && library.getTrackSync && library.getTrackSync(current.trackId)) || st.trackData || {};
        const allLines = groupedLines.length
            ? groupedLines.filter((l) => l.text && l.text !== '♪')
            : String(current.data.plain || '').split(/\n/).map((t) => t.trim()).filter(Boolean).map((text) => ({ text, sub: prefs.getRomanize() ? romanizeLine(text) : null }));
        if (!allLines.length) return;
        openLyricsCardModal({
            allLines,
            startIndex: Math.max(0, activeIndex),
            track: td,
            toast,
        });
    }

    async function copyAsLrc() {
        if (!current || !current.data) return;
        const t = library && typeof library.getTrackSync === 'function' ? library.getTrackSync(current.trackId) : null;
        const offsetSec = prefs.getOffset(current.trackId);
        const lrc = formatLrc(current.data.synced, {
            title: t && t.title,
            artist: t && t.artist,
            album: t && t.album,
            offsetSec,
            plain: current.data.plain,
        });
        if (!lrc) return;
        try {
            await navigator.clipboard.writeText(lrc);
            if (toast) toast(tr('lyricsPanel.lrcCopied'));
        } catch {
            if (toast) toast(tr('lyricsPanel.copyFailed'));
        }
    }

    async function editCustomLyrics() {
        if (!current || !current.trackId) return;
        const id = current.trackId;
        const existing = current.data && current.data.synced
            ? formatLrc(current.data.synced, { offsetSec: prefs.getOffset(id) })
            : (current.data && current.data.plain ? current.data.plain : '');
        const text = await promptSheet(tr('lyricsPanel.customPrompt'), existing, { ok: tr('lyricsPanel.save'), placeholder: tr('lyricsPanel.customPlaceholder') });
        if (text === null) return;
        const custom = prefs.setCustom(id, text);
        if (custom) {
            current.data = custom;
            render(custom);
            if (toast) toast(tr(custom.saved ? 'lyricsPanel.customSaved' : 'lyricsPanel.customNotSaved'), custom.saved ? undefined : 6000);
        } else {
            current = null;
            await load();
            if (toast) toast(tr('lyricsPanel.customReset'));
        }
    }

    // The down chevron as a drawing, centred in its round button (the « ⌄ »
    // character sat low in it: Lucas, 6 nov.).
    function chevronButton(cls, label, onclick) {
        const b = h('button', { type: 'button', class: cls, 'aria-label': label, onclick });
        b.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>';
        return b;
    }

    function mount() {
        const fs = document.querySelector('.mp-npfs:not(.k-npfs-remote)');
        if (!fs || fs === root) return !!fs;
        root = fs;
        panel = h('section', { class: 'lyr', 'aria-label': tr('lyricsPanel.title'), 'aria-hidden': 'true' },
            h('div', { class: 'lyr__grip', 'aria-hidden': 'true' }),
            h('div', { class: 'lyr__head' },
                h('span', { class: 'lyr__title' }, tr('lyricsPanel.title')),
                h('span', { class: 'lyr__source' }),
                h('button', { class: 'lyr__tool lyr__tool--rom' + (prefs.getRomanize() ? ' is-on' : ''), 'aria-label': tr('lyricsPanel.romanizeAria'), title: tr('lyricsPanel.romanizeTitle'), onclick: (e) => { e.stopPropagation(); toggleRomanize(); } }, 'Aa'),
                h('button', { class: 'lyr__tool lyr__tool--card', 'aria-label': tr('lyricsPanel.cardAria'), title: tr('lyricsPanel.cardTitle'), onclick: (e) => { e.stopPropagation(); shareLyricsCard(); } }, '📸'),
                h('button', { class: 'lyr__tool', 'aria-label': tr('lyricsPanel.earlierAria'), title: tr('lyricsPanel.earlierTitle'), onclick: (e) => { e.stopPropagation(); adjustOffset(-0.5); } }, tr('lyricsPanel.earlierBtn')),
                h('button', { class: 'lyr__tool', 'aria-label': tr('lyricsPanel.laterAria'), title: tr('lyricsPanel.laterTitle'), onclick: (e) => { e.stopPropagation(); adjustOffset(0.5); } }, tr('lyricsPanel.laterBtn')),
                h('button', { class: 'lyr__tool', 'aria-label': tr('lyricsPanel.copyAria'), title: tr('lyricsPanel.copyTitle'), onclick: (e) => { e.stopPropagation(); copyAsLrc(); } }, '.lrc'),
                h('button', { class: 'lyr__tool', 'aria-label': tr('lyricsPanel.editAria'), title: tr('lyricsPanel.editTitle'), onclick: (e) => { e.stopPropagation(); editCustomLyrics(); } }, '✎'),
                h('button', { class: 'lyr__expand', 'aria-label': tr('lyricsPanel.expand'), onclick: (e) => { e.stopPropagation(); setOpen(true); } }, '⤢'),
                chevronButton('lyr__close', tr('lyricsPanel.close'), (e) => { e.stopPropagation(); setOpen(false); })),
            h('div', { class: 'lyr__body' }));
        // The phone's card: a tap anywhere but a line opens it full screen.
        if (phone.matches) {
            panel.classList.add('lyr--card');
            panel.setAttribute('aria-hidden', 'false');
            panel.addEventListener('click', (e) => { if (!open && !e.target.closest('.lyr__line:not(.lyr__line--plain)')) setOpen(true); });
        }
        root.append(panel);
        // Opening or closing the screen starts or stops the phone's card.
        new MutationObserver(() => onPlayerChange()).observe(root, { attributes: true, attributeFilter: ['class'] });
        // The button sits with the screen's own controls.
        const right = root.querySelector('.npfs__top-r');
        btn = h('button', { type: 'button', class: 'npfs__gear lyr__btn', 'aria-label': tr('lyricsPanel.title'), title: tr('lyricsPanel.button'), 'aria-pressed': 'false', onclick: () => setOpen(!open) });
        // A drawn icon (lines of text and a note), the size of the gear's: the « ♪ » letter came out small and off
        // centre (Lucas, 17 Nov.).
        btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><path d="M4 11h16"/><path d="M4 16h9"/><path d="M17 15.5v5"/><circle cx="15.5" cy="20.5" r="1.5"/></svg>';
        if (right) right.prepend(btn); else root.append(btn);
        // A vertical swipe on the stage opens or closes the panel.
        let y0 = null, x0 = null;
        const stage = root.querySelector('.npfs__stage') || root;
        const start = (e) => { if (e.pointerType === 'mouse' || phone.matches) return; y0 = e.clientY; x0 = e.clientX; };
        const end = (e) => {
            if (y0 == null) return;
            const dy = e.clientY - y0, dx = e.clientX - x0;
            y0 = null;
            if (Math.abs(dy) < SWIPE_PX || Math.abs(dx) > Math.abs(dy)) return;
            if (dy < 0 && !open) setOpen(true);
            else if (dy > 0 && open) setOpen(false);
        };
        stage.addEventListener('pointerdown', start, { passive: true });
        stage.addEventListener('pointerup', end, { passive: true });
        panel.addEventListener('pointerdown', start, { passive: true });
        panel.addEventListener('pointerup', (e) => { if (panel.querySelector('.lyr__body').scrollTop <= 0 || !open) end(e); else y0 = null; }, { passive: true });
        document.addEventListener('keydown', (e) => {
            if (!root.classList.contains('is-on')) return;
            const tag = (e.target && e.target.tagName) || '';
            if ((e.key === 'l' || e.key === 'L') && tag !== 'INPUT' && tag !== 'TEXTAREA' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setOpen(!open); }
        }, true);
        // Échap closes the panel, not the screen under it: on the window, before
        // the player's own handler on the document (Lucas, 6 nov.: Échap shut the
        // screen and left the lyrics open over nothing).
        window.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape' || !open || !root.classList.contains('is-on')) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            setOpen(false);
        }, true);
        return true;
    }

    // The panel outlives a change of language: its labels and the lyrics'
    // messages are written again.
    function relabel() {
        if (!panel) return;
        panel.setAttribute('aria-label', tr('lyricsPanel.title'));
        panel.querySelector('.lyr__title').textContent = tr('lyricsPanel.title');
        panel.querySelector('.lyr__expand').setAttribute('aria-label', tr('lyricsPanel.expand'));
        panel.querySelector('.lyr__close').setAttribute('aria-label', tr('lyricsPanel.close'));
        const tools = panel.querySelectorAll('.lyr__tool');
        const toolLabels = [
            ['romanizeAria', 'romanizeTitle'],
            ['cardAria', 'cardTitle'],
            ['earlierAria', 'earlierTitle', 'earlierBtn'],
            ['laterAria', 'laterTitle', 'laterBtn'],
            ['copyAria', 'copyTitle'],
            ['editAria', 'editTitle'],
        ];
        toolLabels.forEach(([aria, title, text], i) => {
            const b = tools[i];
            if (!b) return;
            b.setAttribute('aria-label', tr('lyricsPanel.' + aria));
            b.title = tr('lyricsPanel.' + title);
            if (text) b.textContent = tr('lyricsPanel.' + text);
        });
        if (btn) { btn.setAttribute('aria-label', tr('lyricsPanel.title')); btn.title = tr('lyricsPanel.button'); }
        if (current && current.data) render(current.data);
    }
    onLangChange(relabel);

    function setOpen(v) {
        if (!panel) return;
        const hadFocus = panel.contains(document.activeElement);
        open = !!v;
        panel.classList.toggle('is-open', open);
        panel.setAttribute('aria-hidden', open || phone.matches ? 'false' : 'true');
        if (btn) btn.setAttribute('aria-pressed', open ? 'true' : 'false');
        root.classList.toggle('has-lyrics', open);
        if (open) {
            load();
            startFollow();
            if (!phone.matches) {
                const closeBtn = panel.querySelector('.lyr__close');
                if (closeBtn && typeof closeBtn.focus === 'function') { try { closeBtn.focus({ preventScroll: true }); } catch { /* ignore */ } }
            }
        } else {
            if (!cardLive()) stopFollow();
            if (hadFocus && btn && typeof btn.focus === 'function') { try { btn.focus({ preventScroll: true }); } catch { /* gone */ } }
        }
        // A computer's screen never scrolls: put back if a focus moved it (Lucas, 6 nov.).
        if (!phone.matches && root.scrollTop) root.scrollTop = 0;
        if (activeIndex >= 0) setTimeout(() => centre(lines[activeIndex], false), 60);
    }

    // The phone's card is live whenever the screen is.
    const cardLive = () => phone.matches && root && root.classList.contains('is-on');

    async function load() {
        const p = getPlayer();
        if (!p || !panel) return;
        const st = p.state();
        const id = st.track;
        const body = panel.querySelector('.lyr__body');
        const src = panel.querySelector('.lyr__source');
        if (!id) { body.replaceChildren(h('p', { class: 'lyr__empty' }, tr('lyricsPanel.nothing'))); return; }
        if (current && current.trackId === id && current.data) return; // a miss is retried on the next open
        current = { trackId: id, data: null };
        lines = []; groupedLines = []; activeIndex = -1;
        src.textContent = '';
        const custom = prefs.getCustom(id);
        if (custom) {
            current.data = custom;
            render(custom);
            return;
        }
        body.replaceChildren(h('p', { class: 'lyr__empty' }, tr('lyricsPanel.searching')));
        const mine = loading = library.lyricsFor(id).catch((e) => ({ error: e.message || String(e) }));
        const data = await mine;
        if (mine !== loading || !current || current.trackId !== id) return;
        current.data = data;
        render(data);
    }

    function render(data) {
        const body = panel.querySelector('.lyr__body');
        const src = panel.querySelector('.lyr__source');
        lines = []; groupedLines = []; activeIndex = -1;
        if (!data || data.error) {
            body.replaceChildren(h('p', { class: 'lyr__empty' }, data && data.error ? tr('lyricsPanel.error', { msg: data.error }) : tr('lyricsPanel.none')));
            return;
        }
        if (data.instrumental) { body.replaceChildren(h('p', { class: 'lyr__empty' }, tr('lyricsPanel.instrumental'))); src.textContent = data.source || ''; return; }
        const offsetSec = current && current.trackId ? prefs.getOffset(current.trackId) : 0;
        const offsetLabel = offsetSec ? ` (${offsetSec > 0 ? '+' : ''}${offsetSec.toFixed(1)} s)` : '';
        src.textContent = (data.source ? tr('lyricsPanel.source', { source: data.source }) : '') + offsetLabel;
        const wantRomanize = prefs.getRomanize();
        if (data.synced) {
            const shifted = applyLyricsOffset(data.synced, offsetSec);
            groupedLines = groupBilingualSynced(shifted, { romanize: wantRomanize });
            lines = groupedLines.map((l, i) => h('p', {
                class: 'lyr__line',
                dataset: { t: String(l.t) },
                onclick: () => { const p = getPlayer(); if (p) { p.seek(l.t); highlight(i, true); } },
            },
                h('span', { class: 'lyr__main' }, l.text || '♪'),
                l.sub ? h('span', { class: 'lyr__sub' }, l.sub) : null,
            ));
            body.replaceChildren(...lines);
        } else {
            body.replaceChildren(...String(data.plain).split(/\n/).map((rawLine) => {
                const sub = wantRomanize ? romanizeLine(rawLine) : null;
                return h('p', { class: 'lyr__line lyr__line--plain' },
                    h('span', { class: 'lyr__main' }, rawLine || ' '),
                    sub ? h('span', { class: 'lyr__sub' }, sub) : null,
                );
            }));
        }
        body.scrollTop = 0;
    }

    function highlight(i, scroll = true) {
        if (i === activeIndex) return;
        if (activeIndex >= 0 && lines[activeIndex]) lines[activeIndex].classList.remove('is-active');
        activeIndex = i;
        const el = lines[i];
        if (el) {
            el.classList.add('is-active');
            if (scroll) centre(el, true);
        }
    }
    function centre(el, smooth) {
        if (!el || !panel) return;
        const body = panel.querySelector('.lyr__body');
        const top = body.scrollTop + (el.getBoundingClientRect().top - body.getBoundingClientRect().top) - (body.clientHeight - el.offsetHeight) / 2;
        body.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
    }

    function follow() {
        if (!open && !cardLive()) { stopFollow(); return; }
        const p = getPlayer();
        if (!p || !lines.length || !groupedLines.length) return;
        const t = p.time() + 0.15;
        let i = -1;
        for (let k = 0; k < groupedLines.length; k++) { if (groupedLines[k].t <= t) i = k; else break; }
        if (i >= 0) highlight(i);
    }
    function startFollow() { stopFollow(); timer = setInterval(follow, 300); follow(); }
    function stopFollow() { clearInterval(timer); timer = null; }

    // The player builds its screen on first open: mount as soon as it appears.
    if (typeof MutationObserver !== 'undefined') {
        new MutationObserver(() => { if (!root && document.querySelector('.mp-npfs:not(.k-npfs-remote)')) mount(); })
            .observe(document.body, { childList: true });
    }

    // Called on every player change: mounts once the screen exists, follows
    // the track while the panel is open.
    function onPlayerChange() {
        if (!mount()) return;
        if (cardLive()) {
            const p = getPlayer();
            const id = p && p.state().track;
            if (id && (!current || current.trackId !== id)) load();
            if (!timer) startFollow();
            return;
        }
        if (!open && timer) stopFollow();
        if (open) {
            const p = getPlayer();
            const id = p && p.state().track;
            if (id && (!current || current.trackId !== id)) load();
        }
    }

    return { onPlayerChange, isOpen: () => open, setOpen };
}
