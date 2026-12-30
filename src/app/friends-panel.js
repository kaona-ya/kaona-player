// The friends' panel (Lucas, 17 Nov.: « une sidebar optionnelle qu'on peut afficher ou masquer à droite, qui
// fait voir l'activité de ses amis ») on a computer: for each one he
// follows, the song playing now (a green dot) or the last one, and the last film or episode he logged in his
// journal (Letterboxd or Kaona's: never a film only started). What each friend hides stays hidden: the server
// (kaona-api profiles.js feed) sends only what he may see. Shown or hidden from the top bar's button, the
// choice kept on this device; read again every minute while open.
//
// His Last.fm friends too (Lucas, 18 Nov.: « l'activité de mes amis sur Spotify et LastFM […] je peux ensuite
// cliquer sur les morceaux qu'ils écoutent pour les écouter dans le Kaolu Player »): what each one plays now or
// played last (kaona-api scrobble.js friendsActivity); a click plays it here, found wherever it plays from
// (library.namedTrack: his servers, Spotify, SoundCloud, YouTube). Spotify gives no app its users' friends.
//
// The Kaona users he follows (Lucas, 20 Nov.) in the same glass rows, mixed with his Last.fm friends: their
// Kaona picture (a click: their profile, #/u/<handle>), their song (a click plays it here), « Écouter avec »
// read from their profile. One who is a Last.fm friend too shows once (the feed gives his linked Last.fm's
// name when his listens show), with whichever song is the newer.

import { h, thumb } from './dom.js';
import { t, onLangChange } from './i18n.js';
import { icon } from './icons.js';
import { bindEdgeResize, mirrored } from './side-resize.js';
import { openExternal } from './attribution.js';
import { knownCover, fillCover } from './artist-photos.js';
import { withKnownTracks, FRIENDS_LAST_KEY } from './friends-last.js';
import { peopleToFollow } from './people-list.js';
import { personLine } from './people.js';
import './profile.css';
import './hub.css';
import './friends-panel.css';

const KEY = 'kaona:friendsPanel';
const PEOPLE_FOLD_KEY = 'kaona:peopleFolded';
const foldedPeople = () => { try { return localStorage.getItem(PEOPLE_FOLD_KEY) === '1'; } catch { return false; } };
const REFRESH_MS = 60 * 1000;
const LASTFM_WAIT_MS = 6000;
// Last.fm's « no picture » (a grey star) is no cover.
const LASTFM_STAR = /2a96cbd8b46e442fc41c2b86b821562f/;
const realCover = (url) => (url && !LASTFM_STAR.test(String(url)) ? String(url) : '');

function ago(at) {
    const s = Math.max(0, (Date.now() - Number(at)) / 1000);
    if (s < 3600) return t('profile.ago.min', { n: Math.max(1, Math.round(s / 60)) });
    if (s < 86400) return t('profile.ago.hour', { n: Math.round(s / 3600) });
    const n = Math.round(s / 86400);
    return n === 1 ? t('profile.ago.day1') : t('profile.ago.day', { n });
}

// A still picture (Lucas, 18 Nov.: « certains amis ont des photos de profil en GIF animé »): the picture's
// first frame drawn on a canvas, whatever its format (a GIF stays still); not loadable: the first letter.
export function stillImg(url, letter, size = 80) {
    const canvas = h('canvas', { width: String(size), height: String(size), 'aria-hidden': 'true' });
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.borderRadius = '50%';
    canvas.style.display = 'block';
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.onload = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const s = Math.min(img.naturalWidth, img.naturalHeight) || 1;
        ctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    };
    img.onerror = () => canvas.replaceWith(document.createTextNode(letter));
    img.src = url;
    return canvas;
}

export function setupFriendsPanel({ kaona, go, library = null, platform = null, getPlayer = () => null, toast = null, autoOpen = true, queueBody = null, historyBody = null, onState = null }) {
    let panel = null;
    let body = null;
    let timer = 0;
    const buttons = new Set();
    const isOpen = () => !!(panel && panel.classList.contains('is-open'));
    // The same rows in a page (Lucas, 21 Nov., iPhone: « mets l'activité des amis en haut du Hub »): each one
    // painted with the panel's, read again every minute while it is on screen.
    const inlineHosts = new Set();
    let inlineTimer = 0;
    const liveHosts = () => { for (const el of [...inlineHosts]) if (!el.isConnected) inlineHosts.delete(el); return [...inlineHosts]; };
    // The panel holds three tabs (queue, history, friends' activity); the friends' rows are read only while
    // theirs is the one shown, or while a page holds them.
    const TABS = [['queue', 'common.queue'], ['history', 'history.title'], ['friends', 'sidePanel.friends']];
    const TAB_KEY = 'kaona:sidePanelTab';
    let active = 'queue';
    try { const k = localStorage.getItem(TAB_KEY); if (TABS.some(([id]) => id === k)) active = k; } catch { /* no storage */ }
    const panes = {};
    let tabEls = {};
    const friendsShown = () => isOpen() && active === 'friends';
    const wanted = () => friendsShown() || liveHosts().length > 0;

    // A friend's name on his picture's pointer (20 Nov.): one bubble on the page, on the panel's left at the
    // picture's height (above it when the panel takes the whole width), so it covers neither the song nor its
    // cover. Not a CSS ::after: the picture's ::after is the green « playing now » dot (the two made a green
    // ellipse), and the panel's body, which scrolls, would clip it.
    let tipEl = null;
    function tipShow(anchor, text) {
        text = String(text || '').trim();
        if (!text || !panel || !anchor.isConnected || !panel.contains(anchor)) return;
        if (!tipEl) { tipEl = h('div', { class: 'fpanel-tip', 'aria-hidden': 'true' }); document.body.append(tipEl); }
        tipEl.textContent = text;
        const a = anchor.getBoundingClientRect();
        const p = panel.getBoundingClientRect();
        const w = tipEl.offsetWidth;
        const ht = tipEl.offsetHeight;
        let left = p.left - 10 - w;
        let top = a.top + a.height / 2 - ht / 2;
        const above = left < 8;
        if (above) { left = Math.max(8, Math.min(window.innerWidth - w - 8, a.left + a.width / 2 - w / 2)); top = a.top - ht - 8; }
        tipEl.classList.toggle('is-above', above);
        tipEl.style.left = Math.round(left) + 'px';
        tipEl.style.top = Math.round(Math.max(8, top)) + 'px';
        tipEl.classList.add('is-on');
    }
    function tipHide() { if (tipEl) tipEl.classList.remove('is-on'); }

    const WIDTH_KEY = 'kaona:friendsPanelWidth';
    // 296 px on Kaolu Player's sheet (sheet.css), 280 px in a narrower window.
    const DEFAULT_WIDTH = document.documentElement.classList.contains('k-sheet') ? (window.innerWidth > 1330 ? 296 : 280) : 300;
    function build() {
        if (panel) return;
        body = h('div', { class: 'fpanel__body', role: 'tabpanel' });
        panes.friends = body;
        panes.queue = h('div', { class: 'fpanel__body fpanel__pane--queue', role: 'tabpanel' });
        panes.history = h('div', { class: 'fpanel__body fpanel__pane--history', role: 'tabpanel' });
        tabEls = {};
        const strip = h('div', { class: 'fpanel__tabs', role: 'tablist', 'aria-label': t('sidePanel.tabs') },
            ...TABS.map(([id, key]) => (tabEls[id] = h('button', { type: 'button', class: 'fpanel__tab', role: 'tab', 'data-tab': id, onclick: () => showTab(id) }, t(key)))));
        panel = h('aside', { class: 'fpanel', 'aria-label': t('sidePanel.tabs') },
            h('div', { class: 'fpanel__head' }, strip,
                h('button', { type: 'button', class: 'fpanel__x', 'aria-label': t('common.close'), onclick: () => toggle(false) }, icon('close', { size: 16 }))),
            panes.queue, panes.history, body);
        syncTabs();
        const close = panel.querySelector('.fpanel__x');
        body.addEventListener('scroll', tipHide, { passive: true });
        // Its width: its left edge, dragged or moved with the arrows (side-resize.js), kept on the device.
        const grip = h('div', { class: 'fpanel__grip', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': t('sideResize.label') });
        panel.append(grip);
        let saved = 0;
        try { saved = Number(localStorage.getItem(WIDTH_KEY)) || 0; } catch { /* no storage */ }
        bindEdgeResize(grip, {
            limits: panelLimits,
            grows: () => (mirrored() ? 1 : -1),
            apply: setWidth,
            keep: (w) => { try { localStorage.setItem(WIDTH_KEY, String(w)); } catch { /* no storage */ } },
            reset: () => { saved = 0; setWidth(DEFAULT_WIDTH); try { localStorage.removeItem(WIDTH_KEY); } catch { /* no storage */ } },
            current: () => saved || panel.getBoundingClientRect().width,
            remember: (w) => { saved = w; },
            activeClass: 'is-fpanel-resizing',
            host: document.documentElement,
        });
        if (saved) setWidth(saved);
        // The 45 % bound follows the window: a width kept in a wide window shrinks with it, and comes back.
        window.addEventListener('resize', () => { if (saved) setWidth(saved); }, { passive: true });
        document.body.append(panel);
        // Another language: its words, and the pane shown, drawn again.
        onLangChange(() => {
            for (const [id, key] of TABS) tabEls[id].textContent = t(key);
            for (const el of [panel, strip]) el.setAttribute('aria-label', t('sidePanel.tabs'));
            close.setAttribute('aria-label', t('common.close'));
            grip.setAttribute('aria-label', t('sideResize.label'));
            for (const el of [panes.queue, panes.history]) el.replaceChildren();
            if (isOpen()) showTab(active);
        });
    }
    // At most 45 % of the window, and never less than 620 px left to the page (a narrow window keeps the 300 px).
    function panelLimits() { return { min: DEFAULT_WIDTH, max: Math.max(DEFAULT_WIDTH, Math.min(Math.round(window.innerWidth * 0.45), window.innerWidth - 620)) }; }
    function panelWidth(px) { const { min, max } = panelLimits(); return Math.max(min, Math.min(max, Math.round(px))); }
    function setWidth(px) { document.documentElement.style.setProperty('--fpanel-w', panelWidth(px) + 'px'); }

    // One row's data, whoever it comes from: `key` namespaced (a Kaona @ may be someone's Last.fm name).
    function kaonaEntry(f) {
        const l = f.listening;
        const name = f.name || f.handle || '';
        return {
            key: 'k:' + f.handle, handle: f.handle, label: name,
            who: f.name && f.handle && f.name !== f.handle ? `${f.name} (@${f.handle})` : '@' + (f.handle || ''),
            image: f.avatar ? thumb(f.avatar, 80) : '', open: () => go('/u/' + encodeURIComponent(f.handle)),
            track: l && (l.title || l.artist) ? { title: l.title || '', artist: l.artist || '', album: l.album || '', cover: l.cover || '', live: !!l.live, at: l.at || 0 } : null,
            film: f.film || null, at: Number(f.at) || 0, lastfm: f.lastfm || '', lfName: '',
            // Ce qu'il regarde en ce moment (Kaona Video) et son statut (kaona-api profiles.js).
            watching: f.watching || null, dnd: f.status === 'ne-pas-deranger',
        };
    }
    function lastfmEntry(f) {
        return {
            key: 'lf:' + f.name, handle: '', label: f.realname || f.name || '',
            who: f.realname && f.name && f.realname !== f.name ? `${f.realname} (${f.name})` : (f.realname || f.name || ''),
            image: f.image || '', open: () => go('/lastfm/' + encodeURIComponent(f.name)),
            track: f.track || null, film: null, at: (f.track && f.track.at) || 0, lastfm: '', lfName: f.name || '',
        };
    }
    // A Kaona user who is a Last.fm friend too: his Kaona row, with the Last.fm song when it is the newer
    // (playing now there and not here, or later); « Écouter avec » then asks Last.fm.
    function merge(k, lf) {
        const a = k.track;
        const b = lf.track;
        const lfNewer = b && (!a || (b.live && !a.live) || (!a.live && !b.live && (b.at || 0) > (a.at || 0)));
        return lfNewer ? { ...k, track: b, lfName: lf.lfName, at: Math.max(k.at, b.at || 0) } : k;
    }

    // « Écouter avec » (Lucas, 18 Nov.: « je peux me calquer sur ce qu'ils écoutent en temps réel »): his
    // friend's song, asked every 20 seconds; a new one playing there plays here. Stops on « Arrêter », or when
    // the friend plays nothing for ten minutes.
    let along = null; // { key, label, poll, song, timer, quietSince }
    function stopAlong() {
        if (!along) return;
        clearInterval(along.timer);
        along = null;
        // A song of his still being looked for does not start after « Arrêter ».
        dropPending();
        if (wanted()) refresh();
    }
    async function alongTick() {
        const mine = along;
        if (!mine || mine.asking) return;
        mine.asking = true;
        let tr = null;
        try { tr = await mine.poll(); } catch { return; } finally { mine.asking = false; }
        // Stopped, or another friend followed meanwhile (20 Nov.: his answer played over the new friend's song).
        if (along !== mine) return;
        if (!tr || !tr.live) {
            mine.quietSince = mine.quietSince || Date.now();
            if (Date.now() - mine.quietSince > 10 * 60 * 1000) { toastSafe(t('friends.alongEnded', { name: mine.label })); stopAlong(); }
            return;
        }
        mine.quietSince = 0;
        const key = (tr.artist + '|' + tr.title).toLowerCase();
        if (key === mine.song) return;
        mine.song = key;
        play(tr, { friend: mine.key });
    }
    // His song now: from Last.fm for a Last.fm friend (or a Kaona one whose newer song came from there), else
    // from his Kaona profile (what he lets him see: a private session gives none).
    function pollOf(e) {
        if (e.lfName && kaona.lastfmFriendNow) return async () => { const r = await kaona.lastfmFriendNow(e.lfName); return (r && r.track) || null; };
        if (e.handle && kaona.profile) return async () => { const r = await kaona.profile(e.handle); return (r && r.listening) || null; };
        return async () => null;
    }
    function startAlong(e) {
        // The friend followed before stops without a refresh of its own (one, below).
        if (along) { clearInterval(along.timer); along = null; }
        along = { key: e.key, label: e.label, poll: pollOf(e), song: '', timer: setInterval(alongTick, 20000), quietSince: 0, asking: false };
        // His song on the row plays at once (no wait for the answer); the ticks follow it.
        const now = e.track && e.track.live ? e.track : null;
        if (now) { along.song = (now.artist + '|' + now.title).toLowerCase(); play(now, { friend: e.key }); } else { dropPending(); alongTick(); }
        toastSafe(t('friends.alongStarted', { name: along.label }));
        if (wanted()) refresh();
    }
    const toastSafe = (msg) => { try { if (typeof toast === 'function') toast(msg); } catch { /* no toast */ } };

    // A friend's song, played here (Lucas, 20 Nov.: « parfois rien ne se lance, ou ça finit en pause », two
    // friends' songs clicked one after the other). Where it plays from is found first, then it plays: the
    // song no longer goes to the player as a bare name that fails first (fallback.js's error path: its pause,
    // its search, its restart, its « lu depuis Spotify » toast), and the last click wins: what an earlier
    // one finds later is dropped. Found on Spotify or on his servers, that song itself plays (no stand-in).
    let playSeq = 0;
    let loading = ''; // the row (its key) whose song is being looked for
    function setLoading(name) {
        loading = name || '';
        for (const el of document.querySelectorAll('.fpanel__glass[data-fk]')) el.classList.toggle('is-loading', !!loading && el.dataset.fk === loading);
    }
    // What is being looked for will not play (another friend followed, « Arrêter »).
    function dropPending() { playSeq++; setLoading(''); }
    const spotifyTried = new Set(); // names asked of Spotify by a click in vain this session
    async function play(tr, { friend = '' } = {}) {
        const player = getPlayer();
        if (!player || !library || !library.namedTrack) return;
        const seq = ++playSeq;
        const q = tr.artist && tr.title ? { artist: tr.artist, title: tr.title, album: tr.album || '' } : null;
        const cover = realCover(tr.cover) || (q && knownCover(q)) || '';
        const g = library.namedTrack({ title: tr.title, artist: tr.artist, album: tr.album || '', cover });
        if (!g) return;
        library.armNamed(g.id);
        setLoading(friend);
        let alt = null;
        try {
            const ghost = (library.getTrackSync && library.getTrackSync(g.id)) || g;
            alt = (library.activeAlternative && library.activeAlternative(ghost)) || null;
            if (!alt && library.resolveFallback) alt = await library.resolveFallback(g.id).catch(() => null);
            // Découvrir's day caps reached (the library's paid steps count against them): a click, deliberate,
            // asks Spotify itself, once per song a session.
            if (!alt && seq === playSeq && !spotifyTried.has(g.id) && library.findAlternatives && library.spotifySearchable && library.spotifySearchable()) {
                spotifyTried.add(g.id);
                const found = await library.findAlternatives(ghost, { remote: true, ownOnly: true, spotify: true }).catch(() => []);
                alt = (found && found[0] && found[0].track) || null;
                if (alt && library.rememberAlternative) { try { library.rememberAlternative(g.id, alt); } catch { /* kept or not: it plays */ } }
            }
        } finally {
            if (seq === playSeq) setLoading('');
        }
        if (seq !== playSeq) return; // another song clicked meanwhile
        if (!alt) { toastSafe(t('friends.notFound', { title: tr.title || '' })); return; }
        // The song found itself when the library knows it (Spotify, his servers); a YouTube video stands in for the name.
        const id = alt.source !== 'youtube' && library.getTrackSync && library.getTrackSync(alt.id) ? alt.id : g.id;
        // Its own queue each time (18 Nov.: a second song clicked went on with the first).
        player.playTracks([id], 0, 'friends:' + id, t('friends.title'));
    }
    // A song clicked by hand: following another friend stops (his next song would replace it).
    function playClicked(e, tr) {
        if (along && along.key !== e.key) stopAlong();
        play(tr, { friend: e.key });
    }

    // The song's cover: Last.fm's, else (none, or its grey star)
    // the one found by its name (artist-photos.js: Deezer, iTunes), a neutral square meanwhile.
    function songCover(tr) {
        const q = tr && tr.artist && tr.title ? { artist: tr.artist, title: tr.title, album: tr.album || '' } : null;
        const wait = () => {
            const el = h('span', { class: 'fpanel__gcover fpanel__gcover--wait', 'aria-hidden': 'true' });
            if (q) fillCover(el, q);
            return el;
        };
        const url = realCover(tr && tr.cover) || (q && knownCover(q)) || '';
        if (!url) return wait();
        const img = h('img', { class: 'fpanel__gcover', src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
        img.addEventListener('error', () => { if (img.parentNode) img.replaceWith(wait()); }, { once: true });
        return img;
    }

    // A friend, maquette B (Lucas, 18 Nov.), Last.fm's or Kaona's: one glass pill holding his picture, the
    // song's cover, the song and his name, and when. A click on the pill plays the song here; on his picture,
    // his page (Last.fm's, or his Kaona profile). « Écouter avec » is the round button of a friend playing now.
    // A Kaona friend with no song to show: his last film logged, else his name; the pill opens his profile.
    function glassRow(e) {
        const tr0 = e.track;
        // Une vieille chanson s'efface devant le film qu'il regarde en ce moment.
        const tr = tr0 && !tr0.live && e.watching ? null : tr0;
        const live = !!(tr && tr.live);
        const letter = (e.label || '?').charAt(0).toUpperCase();
        const on = !!(along && along.key === e.key);
        const av = h('button', { type: 'button', class: 'fpanel__av' + (live ? ' is-live' : ''), 'aria-label': e.who || null, onclick: (ev) => { ev.stopPropagation(); tipHide(); e.open(); } },
            e.image ? stillImg(e.image, letter) : letter);
        av.addEventListener('pointerenter', () => tipShow(av, e.who));
        av.addEventListener('pointerleave', tipHide);
        av.addEventListener('focus', () => { if (av.matches(':focus-visible')) tipShow(av, e.who); });
        av.addEventListener('blur', tipHide);
        // Ce qu'il regarde passe avant une chanson qui n'est plus en direct.
        const watch = !(tr && tr.live) && e.watching;
        const film = !tr && (watch || e.film);
        const act = tr ? () => playClicked(e, tr) : e.handle ? () => { tipHide(); e.open(); } : null;
        let cover;
        if (tr) cover = songCover(tr);
        else if (film && film.poster) cover = h('img', { class: 'fpanel__gcover' + (watch ? ' is-live' : ''), src: film.poster, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
        else cover = h('span', { class: 'fpanel__gcover' }, icon(film ? 'film' : 'playing', { size: 13 }));
        const stars = film && film.rating ? '★'.repeat(Math.floor(film.rating)) + (film.rating % 1 ? '½' : '') : '';
        // A Kaona member's row takes a song let go on it (inbox.js: sent to him as a recommendation).
        return h('div', { class: 'fpanel__glass' + (act ? ' is-playable' : '') + (tr && loading && loading === e.key ? ' is-loading' : ''), 'data-fk': e.key, 'data-drop-friend': e.handle || null, 'data-drop-name': e.handle ? e.label || e.handle : null, role: act ? 'button' : null, tabindex: act ? '0' : null, 'aria-label': tr ? t('friends.playIt') : act ? e.who || null : null,
            onclick: act, onkeydown: act ? (ev) => { if (ev.key === 'Enter') act(); } : null },
            av,
            cover,
            // The song, then its artist (Lucas, 18 Nov.: « le nom de l'ami » only on his picture's pointer).
            h('span', { class: 'fpanel__gtxt' },
                h('b', null, tr ? tr.title || '—' : film ? film.title || '—' : e.label),
                h('span', null, tr ? tr.artist || '' : watch ? t('friends.watching') : film ? stars || (film.year ? String(film.year) : '') : '')),
            h('span', { class: 'fpanel__gside' },
                h('small', { class: live || watch ? 'is-live' : '' }, e.dnd ? t('profile.status.dnd') : live || watch ? t('profile.live') : tr && tr.at ? ago(tr.at) : film && e.at ? ago(e.at) : ''),
                live ? h('button', { type: 'button', class: 'fpanel__galong' + (on ? ' is-on' : ''), title: on ? t('friends.alongStop') : t('friends.along'), 'aria-label': on ? t('friends.alongStop') : t('friends.along'), onclick: (ev) => { ev.stopPropagation(); if (on) stopAlong(); else startAlong(e); } }, icon('together', { size: 13 })) : null));
    }

    let refreshSeq = 0;
    // Where the rows go: the panel's body when its friends' tab is shown, and each page holding them (inline()).
    const targets = () => [...(friendsShown() && body ? [body] : []), ...liveHosts()];
    async function refresh() {
        if (!wanted()) return;
        const seq = ++refreshSeq;
        if (!kaona || !kaona.isSignedIn || !kaona.isSignedIn()) { for (const el of targets()) el.replaceChildren(h('p', { class: 'fpanel__empty' }, t('friends.signIn'))); return; }
        const [feed, lf, people] = await Promise.all([
            kaona.friendsFeed().then((r) => ({ list: (r && r.friends) || [] }), (e) => ({ error: e })),
            // Last.fm silent, slow or refused: its friends are left out, without a word; Kaolu's never wait for it.
            typeof kaona.lastfmFriends === 'function' ? Promise.race([kaona.lastfmFriends(), new Promise((r) => { setTimeout(r, LASTFM_WAIT_MS, null); })]).catch(() => null) : null,
            peopleToFollow(kaona),
        ]);
        // A later refresh (« Écouter avec » started or stopped meanwhile) paints, not this one.
        if (!wanted() || seq !== refreshSeq) return;
        // Last.fm silent on a friend's songs (26 Nov.: every row empty): his last song known here (friends-last.js).
        if (lf && Array.isArray(lf.friends)) {
            let kept = null;
            try { kept = JSON.parse(localStorage.getItem(FRIENDS_LAST_KEY) || 'null'); } catch { kept = null; }
            const known = withKnownTracks(lf.friends, kept);
            lf.friends = known.friends;
            try { localStorage.setItem(FRIENDS_LAST_KEY, JSON.stringify(known.kept)); } catch { /* no storage */ }
        }
        // One list (no « Sur Kaona » / « Sur Last.fm » titles, Lucas, 18 Nov.): the Kaona users he follows and
        // his Last.fm friends, each once, the ones playing now first, then the latest.
        const entries = (feed.list || []).filter((f) => f && f.handle).map(kaonaEntry);
        const byLastfm = new Map();
        entries.forEach((e, i) => { if (e.lastfm) byLastfm.set(e.lastfm.toLowerCase(), i); });
        for (const f of (lf && lf.friends) || []) {
            if (!f || !f.name) continue;
            const i = byLastfm.get(String(f.name).toLowerCase());
            if (i != null) entries[i] = merge(entries[i], lastfmEntry(f)); else entries.push(lastfmEntry(f));
        }
        const liveOf = (e) => ((e.track && e.track.live) || e.watching ? 1 : 0);
        const atOf = (e) => (e.track && e.track.at) || e.at || 0;
        entries.sort((a, b) => liveOf(b) - liveOf(a) || atOf(b) - atOf(a));
        tipHide();
        for (const target of targets()) {
            // In a page: the first five, the rest behind « Tout afficher » (kept open once asked).
            const inPage = target !== body;
            const shown = inPage && !target.dataset.all ? entries.slice(0, 5) : entries;
            const parts = shown.map(glassRow);
            if (inPage && shown.length < entries.length) {
                parts.push(h('button', { type: 'button', class: 'fpanel__more', onclick: () => { target.dataset.all = '1'; refresh(); } }, t('friends.showAll', { n: entries.length })));
            }
            if (along) parts.unshift(h('div', { class: 'fpanel__alongbar' }, icon('together', { size: 14 }), h('span', null, t('friends.alongWith', { name: along.label })), h('button', { type: 'button', class: 'fpanel__alongstop', onclick: stopAlong }, t('friends.alongStop'))));
            if (!entries.length) {
                const e = feed.error;
                parts.push(h('p', { class: 'fpanel__empty' }, e ? t(e.status === 404 ? 'profile.socialSoon' : 'activity.failed') : t('friends.empty')));
            }
            // The members to follow (people.js), after his friends; all of them, and the search by name, in his profile.
            if (!inPage) {
                const some = (people || []).slice(0, entries.length ? 4 : 8);
                if (some.length) {
                    // Folded from its heading, and it stays so (this device).
                    const lines = h('div', { class: 'ppl-list' }, some.map((p) => personLine(p, { kaona, go, toast: toastSafe })));
                    lines.hidden = foldedPeople();
                    const fold = h('button', { type: 'button', class: 'ppl-fold', 'aria-expanded': String(!lines.hidden), onclick: () => {
                        lines.hidden = !lines.hidden;
                        fold.setAttribute('aria-expanded', String(!lines.hidden));
                        try { localStorage.setItem(PEOPLE_FOLD_KEY, lines.hidden ? '1' : '0'); } catch { /* no storage */ }
                    } }, h('span', null, t('people.title')), icon('down', { size: 12 }));
                    parts.push(h('h3', { class: 'ppl-title' }, fold), lines);
                }
                parts.push(h('button', { type: 'button', class: 'fpanel__more', onclick: () => go('/profile?tab=friends') }, t('friends.find')));
            }
            target.replaceChildren(...parts);
        }
    }

    /** The rows in a page (the Hub's top, on a phone): an element painted with the panel's, while it is on screen. */
    function inline() {
        const host = h('div', { class: 'fpanel__inline' }, h('p', { class: 'fpanel__empty' }, t('profile.loading')));
        inlineHosts.add(host);
        setTimeout(refresh, 0);
        if (!inlineTimer) {
            inlineTimer = setInterval(() => {
                if (!liveHosts().length) { clearInterval(inlineTimer); inlineTimer = 0; return; }
                // A phone in the background asks nothing.
                if (typeof document !== 'undefined' && document.hidden) return;
                refresh();
            }, REFRESH_MS);
        }
        return host;
    }

    // The top bar's friends button is lit while the panel shows the friends' tab.
    function syncButtons() {
        const on = friendsShown();
        for (const b of buttons) { b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    }
    // The tab shown: its pane, its tab (aria-selected), kept on this device; the pane read afresh.
    function syncTabs() {
        for (const [id] of TABS) {
            if (panes[id]) panes[id].hidden = id !== active;
            if (tabEls[id]) { tabEls[id].classList.toggle('is-on', id === active); tabEls[id].setAttribute('aria-selected', String(id === active)); tabEls[id].tabIndex = id === active ? 0 : -1; }
        }
    }
    let queueAt = 0;
    let historyAt = 0;
    /** The queue's rows, drawn again (a change in the queue, the sleep timer…), the scroll kept. */
    function refreshQueue(force = false) {
        if (!isOpen() || active !== 'queue' || typeof queueBody !== 'function') return;
        const pane = panes.queue;
        // A row held or swiped is not replaced under the pointer: drawn again a moment after.
        if (!force && pane.querySelector('.is-dragging, .is-swiping')) { clearTimeout(queueAt); queueAt = setTimeout(() => refreshQueue(), 250); return; }
        const at = pane.scrollTop;
        try { pane.replaceChildren(queueBody()); } catch (e) { console.warn('[queue]', e); pane.replaceChildren(h('p', { class: 'fpanel__empty' }, t('app.pageCrashed'))); }
        pane.scrollTop = at;
    }
    async function refreshHistory(force = false) {
        if (!isOpen() || active !== 'history' || typeof historyBody !== 'function') return;
        const pane = panes.history;
        if (!force && pane.firstChild && Date.now() - historyAt < 30000) return;
        historyAt = Date.now();
        if (!pane.firstChild) pane.replaceChildren(h('p', { class: 'fpanel__empty' }, t('profile.loading')));
        try {
            const el = await historyBody();
            if (active === 'history' && isOpen() && el) pane.replaceChildren(el);
        } catch (e) { console.warn('[history]', e); pane.replaceChildren(h('p', { class: 'fpanel__empty' }, t('activity.failed'))); }
    }
    function showTab(id) {
        if (!TABS.some(([k]) => k === id)) return;
        build();
        active = id;
        try { localStorage.setItem(TAB_KEY, id); } catch { /* no storage */ }
        syncTabs();
        syncButtons();
        tipHide();
        if (isOpen()) { if (id === 'friends') refresh(); else if (id === 'queue') refreshQueue(true); else refreshHistory(true); }
        if (typeof onState === 'function') onState();
    }

    function toggle(on = !isOpen(), tab = '') {
        build();
        if (tab && TABS.some(([k]) => k === tab)) { active = tab; try { localStorage.setItem(TAB_KEY, tab); } catch { /* no storage */ } syncTabs(); }
        panel.classList.toggle('is-open', on);
        if (!on) tipHide();
        document.documentElement.classList.toggle('has-fpanel', on);
        try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* no storage */ }
        syncButtons();
        clearInterval(timer);
        // A window in the background asks nothing (26 Nov.: about 31 Last.fm calls every two minutes, all night).
        if (on) {
            if (active === 'friends') refresh(); else if (active === 'queue') refreshQueue(true); else refreshHistory(true);
            timer = setInterval(() => { if (typeof document === 'undefined' || !document.hidden) refresh(); }, REFRESH_MS);
        }
        if (typeof onState === 'function') onState();
    }

    /** The top bar's button (desk-layout.js). */
    function button() {
        const b = h('button', { type: 'button', class: 'desk-icon fpanel__btn', title: t('friends.title'), 'aria-label': t('friends.title'), 'aria-pressed': friendsShown() ? 'true' : 'false', onclick: () => (friendsShown() ? toggle(false) : toggle(true, 'friends')) }, icon('together', { size: 19 }));
        b.classList.toggle('is-on', friendsShown());
        buttons.add(b);
        return b;
    }

    // Back in front: read again at once (the minute's reads were skipped while hidden).
    let shownAt = 0;
    try {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden || !isOpen() || Date.now() - shownAt < REFRESH_MS) return;
            shownAt = Date.now();
            refresh();
        });
    } catch { /* no document */ }
    // Open at start when he left it open.
    try { if (autoOpen && localStorage.getItem(KEY) === '1') setTimeout(() => toggle(true), 1500); } catch { /* no storage */ }
    // The Hub's Last.fm pages (« Écouter avec », 20 Nov.).
    const listenWith = ({ lastfm, label }) => startAlong(lastfmEntry({ name: lastfm, realname: label }));
    // play: a song by name found in his sources (inbox.js plays a card received with it).
    return { toggle, button, refresh, refreshQueue, showTab, isOpen, tab: () => active, inline, listenWith, play: (tr) => play(tr) };
}
