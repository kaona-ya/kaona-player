// The messages between Kaona members (Lucas, 20 Nov., lot 1 of a-lire/PLAN-PARTAGE-MESSAGES.md): an icon in the
// top bar, by the friends' activity, with the number of unread messages; a glass panel under it with the
// conversations, then one conversation and its cards (a song, an album, an artist, a playlist, a film), each with
// « Lire » or « Ouvrir ». A song is found in his own sources the way « Écouter avec » does (friends-panel.js play).
// A new message: the system's notification (platform.notify), else a toast. Read every 30 s while signed in; the
// light route (GET /v1/me/inbox/unread) only, the list when the panel is open.
//
// A shared link opened in Kaona (kaona://k/<code>, main.js) opens its page (a playlist: its card in the panel).
// Lot 1: no reply typed yet (« Envoyer à un ami » of the share menu writes); a request can be accepted or refused.

import { h, clear } from './dom.js';
import { messagesGesture, unreadGesture } from './kit-gestures.js';
import { t } from './i18n.js';
import { icon } from './icons.js';
import { openExternal } from './attribution.js';
import { artistNameRoute } from './sc-artist-view.js';
import { cardLine, cardTarget, publicCover, trackCard } from './share-card.js';
import { addSongDropTarget } from './drag-to-playlist.js';
import { idsForItems, copyKey, findCopy, albumSongs } from './shared-playlist.js';
import { lineSvg, MESSAGE_D, SEND_D, personPic, readyCard } from './share-menu.js';
import { setInboxHooks } from './share-hook.js';
import { accessButton } from './email-sign-in.js';
import { isScopeRefusal } from '../kaona-client/index.js';
import { fillCover } from './artist-photos.js';
// « Signaler » (App Store rule 1.2, Lucas, 30 Nov.): a message, a conversation's last word, a profile.
import { fillReportForm } from './report.js';
// Lot 5: « Écouter ensemble » and « Playlist commune » from a conversation, their invitations (duo-ui.js).
import { threadButtons, inviteBubble, inviteLine } from './duo-ui.js';
import { sharedCardButtons } from './shared-playlist-view.js';
// Lucas, 25 Nov.: the same panel drawn in Kaona Video's frame (inbox-host.js), « Nouveau message », the Hub in Video.
import { shadowOf, musicRoute, playerShell, carryPopupsTo, refreshLook } from './inbox-host.js';
import './share.css';
import './inbox-new.css';
import './moderation.css';

const POLL_MS = 30 * 1000;
const SEEN_KEY = 'kaona:inboxNotified';

function ago(at) {
    const s = Math.max(0, (Date.now() - Number(at || 0)) / 1000);
    if (s < 60) return t('inbox.now');
    if (s < 3600) return t('inbox.minutes', { n: Math.floor(s / 60) });
    if (s < 86400) return t('inbox.hours', { n: Math.floor(s / 3600) });
    return t('inbox.days', { n: Math.floor(s / 86400) });
}

// « Nouveau message »: a pen, drawn as the other line icons of these menus.
const COMPOSE_D = '<path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="m14.5 7.5 3 3"/><path d="M13 20h7"/>';

const KIND_KEY = { track: 'kshare.kind.track', album: 'kshare.kind.album', artist: 'kshare.kind.artist', playlist: 'kshare.kind.playlist', film: 'kshare.kind.film', series: 'kshare.kind.series' };

export function setupInbox({ kaona, platform = null, go = () => {}, library = null, getPlayer = () => null, friends = null, toast = () => {}, getCtx = null }) {
    const buttons = new Set();
    let panel = null;
    let body = null;
    let count = 0;
    let timer = 0;
    let view = { name: 'list' };
    // Where the panel is drawn: null, this page; else Kaona Video's (inbox-video.js): { win, root (a shadow root
    // with this page's look, inbox-host.js), anchor (its button), toast }.
    let host = null;
    const hostWin = () => (host ? host.win : window);
    const say = (msg) => { try { (host && typeof host.toast === 'function' ? host.toast : toast)(msg); } catch { /* none */ } };
    // A screen of Kaona Music asked from the panel: in Video, Kaona Player goes to Music on it.
    const nav = (route) => { if (host) musicRoute(route, host.win); else go(route); };
    const signedIn = () => !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn());
    // The demo account (no kaona-api) has nobody to write to: no « Message », no blocked people.
    const real = () => signedIn() && kaona.kind !== 'mock' && typeof kaona.conversation === 'function';
    const errMsg = (e) => (e && e.message) || String(e);

    // ----- the badge, the notification -------------------------------------------------------------------------

    // Kaona Video's button (inbox-video.js of kaona-video, in Kaona Player) shows the same count.
    const countListeners = new Set();
    function onCount(cb) { if (typeof cb !== 'function') return () => {}; countListeners.add(cb); try { cb(count); } catch { /* its own */ } return () => countListeners.delete(cb); }
    let painted = null;   // the count last painted (null: never, the first paint does not bump)
    function paintCount() {
        for (const cb of [...countListeners]) { try { cb(count); } catch { countListeners.delete(cb); } }
        const before = painted;
        const grew = before !== null && count > before;
        painted = count;
        for (const b of buttons) {
            const dot = b.querySelector('.kinbox__dot');
            dot.textContent = count > 99 ? '99+' : String(count);
            dot.hidden = !count;
            // Kaona Kit (s10·e4): a new unread message, the count bumps (not at the first paint).
            if (grew) unreadGesture(dot, before, count);
            b.setAttribute('aria-label', count ? t('inbox.titleUnread', { n: count }) : t('inbox.title'));
        }
    }
    function seenMark() { try { return Number(localStorage.getItem(SEEN_KEY)) || 0; } catch { return 0; } }
    function setSeenMark(v) { try { localStorage.setItem(SEEN_KEY, String(v)); } catch { /* no storage */ } }

    async function notify(latest) {
        const who = (latest.from && (latest.from.name || '@' + latest.from.handle)) || 'Kaona';
        const what = inviteLine(latest) || latest.text || (latest.card ? cardLine(latest.card) : '');
        const title = latest.request ? t('inbox.notifyRequest', { name: who }) : who;
        let shown = false;
        if (platform && typeof platform.notify === 'function') { try { shown = (await platform.notify({ title, body: what || t('inbox.notifyCard') })) === true; } catch { shown = false; } }
        if (!shown) say(`${title} : ${what}`);
    }

    async function poll() {
        if (!signedIn() || typeof kaona.inboxUnread !== 'function') { count = 0; paintCount(); return; }
        // A phone in the background asks nothing (read again when it comes back, below).
        if (platform && platform.mobile && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        let r;
        try { r = await kaona.inboxUnread(); } catch { return; }
        const before = count;
        count = Number(r && r.count) || 0;
        paintCount();
        const mark = seenMark();
        if (r && r.latest && r.latestAt > mark) {
            // The first time on this device: nothing told of the past.
            // Not for the conversation on screen: it is drawn again below.
            const onScreen = isOpen() && view.name === 'thread' && r.latest.from && r.latest.from.handle === view.handle && document.visibilityState === 'visible';
            // « Ne pas déranger » (kaona-api) : la pastille compte, la notification se tait.
            if (mark && count && !onScreen && !r.dnd) notify(r.latest);
            setSeenMark(r.latestAt);
        }
        if (isOpen() && count !== before && view.name === 'list') renderList();
        // A message of the conversation on screen: drawn again, what he was typing kept.
        if (isOpen() && view.name === 'thread' && r && r.latest && r.latest.from && r.latest.from.handle === view.handle && r.latestAt > (view.at || 0)) {
            renderThread(view.person, { draft: typeof view.draft === 'function' ? view.draft() : '' });
        }
    }

    function start() {
        clearInterval(timer);
        timer = setInterval(poll, POLL_MS);
        poll();
    }
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); });

    // ----- the panel ------------------------------------------------------------------------------------------

    const isOpen = () => !!(panel && panel.classList.contains('is-open'));
    const onPhone = () => {
        const w = hostWin();
        return !!(platform && platform.mobile) && !!w && !!w.matchMedia && w.matchMedia('(max-width: 860px)').matches;
    };
    // A phone: another page shown (a card opened, the tab bar) closes the full screen. Video's page too, once drawn there.
    const watched = new WeakSet();
    function watchWindow(w) {
        // By document: Video's frame keeps its window object when its page loads again, not its listeners.
        if (!w || watched.has(w.document)) return;
        watched.add(w.document);
        w.addEventListener('hashchange', () => { if (isOpen() && hostWin() === w && onPhone()) toggle(false); });
        w.document.addEventListener('pointerdown', outside, true);
        w.document.addEventListener('keydown', onKey, true);
    }
    // In a shadow root (Video), a click's target is the holder: its path tells what was touched.
    const pathOf = (e) => (typeof e.composedPath === 'function' ? e.composedPath() : [e.target]);
    function outside(e) {
        if (!isOpen() || e.currentTarget !== hostWin().document) return;
        const path = pathOf(e);
        if (path.includes(panel)) return;
        for (const b of buttons) if (path.includes(b)) return;
        if (host && host.anchor && path.includes(host.anchor)) return;
        // A share menu opened from a card: it is its own.
        if (path.some((n) => n && n.nodeType === 1 && n.matches && n.matches('.kshare-pop, .asheet-wrap, .sa-sheet-wrap, dialog'))) return;
        toggle(false);
    }
    function onKey(e) {
        if (e.key !== 'Escape' || !isOpen() || e.currentTarget !== hostWin().document) return;
        e.preventDefault();
        if (view.name !== 'list') renderList(); else toggle(false);
    }

    function build() {
        if (!panel) {
            body = h('div', { class: 'kinbox__body' });
            panel = h('section', { class: 'kinbox', role: 'dialog', 'aria-label': t('inbox.title') }, body);
        }
        // Its place: this page's body, or Video's shadow root (the panel goes from one to the other).
        const mount = host ? host.root : document.body;
        if (panel.parentNode !== mount) mount.append(panel);
        watchWindow(hostWin());
    }
    function place() {
        if (!panel) return;
        const w = hostWin();
        const b = host ? (host.anchor && host.anchor.isConnected ? host.anchor : null) : [...buttons].find((x) => x.isConnected && x.offsetParent);
        const r = b ? b.getBoundingClientRect() : { right: w.innerWidth - 16, bottom: 56 };
        panel.style.top = Math.round(r.bottom + 8) + 'px';
        panel.style.right = Math.round(Math.max(8, w.innerWidth - r.right - 8)) + 'px';
    }
    /** Video's holder (inbox-video.js): { win, holder (an element on its body), anchor, toast }; null: this page. */
    function hostOf(opts) {
        if (!opts || !opts.win || opts.win === window || !opts.holder) return null;
        try { return { win: opts.win, root: shadowOf(opts.win, opts.holder), anchor: opts.anchor || null, toast: opts.toast || null }; } catch { return null; }
    }
    let modeWatch = null;
    /**
     * Open or close. `opts`: where (Video's holder, hostOf); none, this page. Without `on`, a button's click: open
     * here unless it is open here already (open in Video, Music's button brings it over).
     */
    function toggle(on, opts = null) {
        const want = hostOf(opts);
        const sameHost = want ? !!(host && host.root === want.root) : !host;
        if (on === undefined) on = !(isOpen() && sameHost);
        if (on && !sameHost) host = want;
        else if (on && want) { host.anchor = want.anchor; host.toast = want.toast; } // Video's bar is drawn again at each screen
        build();
        if (on && host) {
            carryPopupsTo(host.root);
            // Kaona Player going back to Music: the panel drawn in Video closes (its own button opens it there).
            const kp = playerShell();
            if (!modeWatch && kp && typeof kp.onMode === 'function') modeWatch = kp.onMode(() => { if (host && isOpen()) toggle(false); });
        }
        panel.classList.toggle('is-open', on);
        panel.classList.toggle('is-in-video', !!host);
        // Full screen on a phone (share.css): Kaona Player's « Musique | Vidéo » pill leaves (overlay-signal.js).
        panel.classList.toggle('is-full', on && onPhone());
        for (const b of buttons) { b.classList.toggle('is-on', on && !host); b.setAttribute('aria-expanded', on && !host ? 'true' : 'false'); }
        if (host && host.anchor) { host.anchor.classList.toggle('is-on', on); host.anchor.setAttribute('aria-expanded', on ? 'true' : 'false'); }
        if (on) { place(); renderList(); }
    }

    const head = (title, { back = null, extra = null } = {}) => h('div', { class: 'kinbox__head' },
        back ? h('button', { type: 'button', class: 'kinbox__back', 'aria-label': t('kshare.back'), title: t('kshare.back'), onclick: back }, '‹') : null,
        typeof title === 'string' ? h('b', { class: 'kinbox__title' }, title) : title,
        extra);

    /** What could not be read; refused for the kind of session, the sign-in that opens it. */
    const unread = (e, again) => {
        const btn = accessButton({ kaona, e, say, cls: 'kinbox__new-wide', after: () => { again(); poll(); } });
        return [h('p', { class: 'kinbox__empty' }, btn ? errMsg(e) : t('kshare.failed', { msg: errMsg(e) })), btn ? h('div', { class: 'kinbox__new-row' }, btn) : null].filter(Boolean);
    };

    async function renderList() {
        view = { name: 'list' };
        clear(body);
        // A phone: the inbox is a full screen (share.css), « ‹ » closes it.
        // « Nouveau message » (Lucas, 25 Nov.): a member chosen, then the conversation's field.
        const newBtn = real() ? h('button', { type: 'button', class: 'kinbox__back kinbox__new', 'aria-label': t('inbox.newMessage'), title: t('inbox.newMessage'), onclick: () => renderNew() }, lineSvg(COMPOSE_D, 16)) : null;
        body.append(head(t('inbox.title'), { back: onPhone() ? () => toggle(false) : null, extra: newBtn }));
        if (!signedIn()) { body.append(h('p', { class: 'kinbox__empty' }, t('kshare.needAccount'))); return; }
        const list = h('div', { class: 'kinbox__list' }, h('p', { class: 'kinbox__empty' }, t('kshare.loading')));
        body.append(list);
        let convs = [];
        try { convs = ((await kaona.inbox()) || {}).conversations || []; } catch (e) { clear(list); list.append(...unread(e, renderList)); return; }
        if (view.name !== 'list') return;
        clear(list);
        if (!convs.length) {
            list.append(h('p', { class: 'kinbox__empty' }, t('inbox.empty')));
            if (real()) list.append(h('div', { class: 'kinbox__new-row' }, h('button', { type: 'button', class: 'kinbox__new-wide', onclick: () => renderNew() }, lineSvg(COMPOSE_D, 16), h('span', null, t('inbox.newMessage')))));
            return;
        }
        for (const c of convs) {
            const last = c.last;
            const line = last ? (last.mine ? t('inbox.you') + ' ' : '') + (inviteLine(last) || last.text || (last.card ? cardLine(last.card) : '')) : '';
            list.append(h('button', { type: 'button', class: 'kinbox__conv' + (c.unread ? ' is-unread' : ''), onclick: () => renderThread(c.with) },
                personPic(c.with, 'kshare-pic kinbox__pic'),
                h('span', { class: 'kinbox__conv-txt' },
                    h('span', { class: 'kinbox__conv-top' }, h('b', null, c.with.name || '@' + c.with.handle),
                        c.state === 'request' ? h('span', { class: 'kinbox__tag' }, t('inbox.request')) : c.state === 'pending' ? h('span', { class: 'kinbox__tag kinbox__tag--dim' }, t('inbox.pending')) : null,
                        h('small', null, ago(c.at))),
                    h('span', { class: 'kinbox__conv-last' }, line)),
                c.unread ? h('span', { class: 'kinbox__count' }, String(c.unread)) : null));
        }
        // Kaona Kit (s3·c4): the conversations arrive one after the other.
        messagesGesture(list);
    }

    /**
     * « Nouveau message » (Lucas, 25 Nov.): the people he follows and those who follow him first, a search of every
     * member by name (GET /v1/users/search, from two letters); one chosen opens his conversation, its field ready
     * (renderThread: a conversation never begun is « new », kaona-api messages.js; to someone who does not follow
     * him back, the first message goes as a request).
     */
    async function renderNew() {
        view = { name: 'new' };
        clear(body);
        body.append(head(t('inbox.newMessage'), { back: renderList }));
        if (!real()) { body.append(h('p', { class: 'kinbox__empty' }, t('kshare.needAccount'))); return; }
        const field = h('input', { type: 'search', class: 'kshare-field kinbox__new-field', placeholder: t('inbox.newSearch'), 'aria-label': t('inbox.newSearch'), autocomplete: 'off', spellcheck: 'false' });
        const list = h('div', { class: 'kinbox__list kinbox__new-list', role: 'listbox', 'aria-label': t('inbox.newMessage') }, h('p', { class: 'kinbox__empty' }, t('kshare.loading')));
        body.append(h('div', { class: 'kinbox__new-search' }, field), list);
        const here = () => view.name === 'new';
        let friends = null; // null while loading
        let found = [];
        let searched = '';
        let seq = 0;
        let timer = 0;
        const query = () => field.value.trim().toLowerCase().replace(/^@/, '');
        const matches = (p, q) => !q || String(p.handle || '').toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q);
        const open = (p) => renderThread({ handle: p.handle, name: p.name || '', avatar: p.avatar || '' });
        const row = (p) => h('button', { type: 'button', class: 'kshare-person kinbox__new-person', role: 'option', onclick: () => open(p) },
            personPic(p), h('span', { class: 'kshare-person__txt' }, h('b', null, p.name || p.handle), h('small', null, '@' + p.handle)));
        const label = (text) => h('p', { class: 'kinbox__new-label' }, text);
        const paint = () => {
            if (!here()) return;
            clear(list);
            const q = query();
            if (friends === null) { list.append(h('p', { class: 'kinbox__empty' }, t('kshare.loading'))); return; }
            const mine = friends.filter((p) => matches(p, q));
            const known = new Set(friends.map((p) => p.handle));
            const others = q.length >= 2 && searched === q ? found.filter((p) => !known.has(p.handle)) : [];
            if (mine.length) list.append(label(t('inbox.newFriends')), ...mine.map(row));
            if (others.length) list.append(label(t('inbox.newMembers')), ...others.map(row));
            if (!mine.length && !others.length) {
                const waiting = q.length >= 2 && searched !== q;
                list.append(h('p', { class: 'kinbox__empty kinbox__empty--s' },
                    waiting ? t('kshare.loading') : q.length >= 2 ? t('kshare.noMatch') : friends.length ? t('inbox.newTypeMore') : t('inbox.newNoFriends')));
            } else if (q.length < 2 && !others.length) list.append(h('p', { class: 'kinbox__empty kinbox__empty--s' }, t('inbox.newTypeMore')));
        };
        field.addEventListener('input', () => {
            clearTimeout(timer);
            const q = query();
            paint();
            if (q.length < 2 || typeof kaona.searchPeople !== 'function') return;
            timer = setTimeout(async () => {
                const my = ++seq;
                let people = [];
                try { people = ((await kaona.searchPeople(q)) || {}).people || []; } catch { people = []; }
                if (my !== seq || !here()) return;
                found = people;
                searched = q;
                paint();
            }, 250);
        });
        // Entrée: the only one shown (or the first).
        field.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' || e.isComposing) return;
            const first = list.querySelector('.kinbox__new-person');
            if (first) { e.preventDefault(); first.click(); }
        });
        setTimeout(() => { try { field.focus(); } catch { /* gone */ } }, 0);
        try {
            const r = (await kaona.follows()) || {};
            // The ones he follows (accepted) first, then those who follow him; each once.
            const seen = new Set();
            friends = [];
            for (const p of [...(r.following || []).filter((x) => x.state === 'accepted'), ...(r.followers || [])]) {
                if (!p || !p.handle || seen.has(p.handle)) continue;
                seen.add(p.handle);
                friends.push(p);
            }
        } catch (e) {
            friends = [];
            say(t('kshare.failed', { msg: errMsg(e) }));
        }
        paint();
    }

    /**
     * One conversation: its messages (« Messages plus anciens » above), then a field to answer (Lot 2, Lucas,
     * 20 Nov.). Not while his own request waits, nor before he accepts one sent to him. Its « ⋯ »: block.
     * `opts.draft`: what was being typed when it is drawn again (a message arriving).
     */
    async function renderThread(person, { draft = '' } = {}) {
        view = { name: 'thread', handle: person.handle, person, at: 0 };
        clear(body);
        // In Video, the link would move Video's page: Kaona Player goes to Music on the profile instead.
        const who = h('a', { class: 'kinbox__who', href: '#/u/' + encodeURIComponent(person.handle), onclick: (e) => {
            if (host) { e.preventDefault(); toggle(false); nav('/u/' + encodeURIComponent(person.handle)); } else toggle(false);
        } }, personPic(person, 'kshare-pic kinbox__pic--s'), h('b', null, person.name || '@' + person.handle));
        const moreBtn = h('button', { type: 'button', class: 'kinbox__back kinbox__more', 'aria-label': t('inbox.more'), title: t('inbox.more'), 'aria-haspopup': 'menu', onclick: () => threadMenu(person, moreBtn) }, icon('dots', { size: 20 }));
        body.append(head(who, { back: renderList, extra: h('span', { class: 'kinbox__extra' }, ...(host ? [] : threadButtons(person, { refresh: () => renderThread(person), close: () => toggle(false) })), moreBtn) }));
        const list = h('div', { class: 'kinbox__thread' }, h('p', { class: 'kinbox__empty' }, t('kshare.loading')));
        body.append(list);
        let th;
        try { th = await kaona.conversation(person.handle); } catch (e) { clear(list); list.append(...unread(e, () => renderThread(person, { draft }))); return; }
        if (view.name !== 'thread' || view.handle !== person.handle) return;
        clear(list);
        const msgs = th.messages || [];
        view.messages = msgs;
        view.at = msgs.length ? msgs[msgs.length - 1].at : 0;
        if (th.state === 'request') {
            const yes = h('button', { type: 'button', class: 'kshare-send', onclick: () => answer(person, true) }, t('inbox.accept'));
            const no = h('button', { type: 'button', class: 'kinbox__ghost', onclick: () => answer(person, false) }, t('inbox.refuse'));
            body.insertBefore(h('div', { class: 'kinbox__ask' }, h('p', null, t('inbox.askText', { name: person.name || '@' + person.handle })), h('div', { class: 'kinbox__ask-btns' }, no, yes)), list);
        }
        if (th.more && msgs.length) {
            const older = h('button', { type: 'button', class: 'kinbox__older', onclick: async () => {
                older.disabled = true;
                try {
                    const r = await kaona.conversation(person.handle, { before: msgs[0].id });
                    const keep = list.scrollHeight - list.scrollTop;
                    const frag = (r.messages || []).map(bubble);
                    msgs.unshift(...(r.messages || []));
                    older.after(...frag);
                    if (!r.more) older.remove(); else older.disabled = false;
                    list.scrollTop = list.scrollHeight - keep;
                } catch (e) { older.disabled = false; say(t('kshare.failed', { msg: errMsg(e) })); }
            } }, t('inbox.older'));
            list.append(older);
        }
        if (!msgs.length) list.append(h('p', { class: 'kinbox__empty kinbox__empty--s' }, t('inbox.startHint', { name: person.name || '@' + person.handle })));
        for (const m of msgs) list.append(bubble(m));
        if (th.state === 'pending') list.append(h('p', { class: 'kinbox__empty kinbox__empty--s' }, t('inbox.waiting')));
        // « Vu » under his own last message only, when it is the conversation's last.
        const last = msgs[msgs.length - 1];
        if (last && last.mine && th.seenAt >= last.at) list.append(h('p', { class: 'kinbox__seen' }, t('inbox.seen')));
        if (th.state === 'open' || th.state === 'new') body.append(composer(person, list, draft));
        list.scrollTop = list.scrollHeight;
        if (th.state !== 'request' && msgs.length) {
            kaona.markConversationRead(person.handle).then(() => poll()).catch(() => {});
        }
    }

    /** The field under a conversation: Entrée sends, Maj + Entrée goes to the line. */
    function composer(person, list, draft = '') {
        const field = h('textarea', { class: 'kinbox__field', rows: '1', maxlength: '1000', placeholder: t('inbox.writePlaceholder'), 'aria-label': t('inbox.writePlaceholder') });
        field.value = draft;
        const send = h('button', { type: 'button', class: 'kinbox__send', 'aria-label': t('kshare.send'), title: t('kshare.send'), disabled: !draft.trim() }, lineSvg(SEND_D, 18));
        const fit = () => { field.style.height = 'auto'; field.style.height = Math.min(field.scrollHeight, 120) + 'px'; send.disabled = !field.value.trim(); };
        field.addEventListener('input', fit);
        const go = async () => {
            const text = field.value.trim();
            if (!text || send.disabled) return;
            send.disabled = true;
            field.disabled = true;
            try {
                const r = await kaona.sendMessage(person.handle, { text });
                field.value = '';
                if (r && r.conversation && r.conversation.state === 'pending') say(t('kshare.requested', { name: person.name || '@' + person.handle }));
                renderThread(person);
            } catch (e) {
                say(t('kshare.failed', { msg: errMsg(e) }));
                field.disabled = false;
                send.disabled = false;
                field.focus();
            }
        };
        field.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } });
        send.addEventListener('click', go);
        setTimeout(() => { fit(); field.focus(); }, 0);
        view.draft = () => field.value;
        return h('div', { class: 'kinbox__compose' }, field, send);
    }

    /** The conversation's « ⋯ »: block, after a word of what it does. */
    function threadMenu(person, anchor) {
        const old = body.querySelector('.kinbox__menu');
        if (old) { old.remove(); return; }
        const name = person.name || '@' + person.handle;
        const menu = h('div', { class: 'kinbox__menu', role: 'menu' });
        const ask = () => {
            clear(menu);
            menu.append(h('p', null, t('inbox.blockAsk', { name })),
                h('div', { class: 'kinbox__ask-btns' },
                    h('button', { type: 'button', class: 'kinbox__ghost', onclick: () => menu.remove() }, t('inbox.cancel')),
                    h('button', { type: 'button', class: 'kinbox__danger', onclick: async () => {
                        try { await kaona.block(person.handle); } catch (e) { say(t('kshare.failed', { msg: errMsg(e) })); return; }
                        say(t('inbox.blocked', { name }));
                        renderList();
                        poll();
                    } }, t('inbox.block'))));
        };
        const report = () => {
            // His last message in this conversation when there is one; otherwise, his profile.
            const theirs = (view.messages || []).filter((m) => !m.mine);
            const last = theirs[theirs.length - 1];
            reportIn(menu, last ? { kind: 'message', handle: person.handle, messageId: last.id } : { kind: 'profile', handle: person.handle }, person);
        };
        menu.append(h('button', { type: 'button', class: 'kshare-item', role: 'menuitem', onclick: () => { toggle(false); nav('/u/' + encodeURIComponent(person.handle)); } }, h('span', null, t('inbox.seeProfile'))),
            h('button', { type: 'button', class: 'kshare-item kinbox__item--danger', role: 'menuitem', onclick: report }, h('span', null, t('mod.report'))),
            h('button', { type: 'button', class: 'kshare-item kinbox__item--danger', role: 'menuitem', onclick: ask }, h('span', null, t('inbox.block'))));
        anchor.closest('.kinbox__head').after(menu);
    }

    /** The report form drawn in `box` (a menu of the panel); sent: the list when he blocked too, else the thread. */
    function reportIn(box, target, person) {
        fillReportForm(box, {
            kaona, target, say,
            onCancel: () => box.remove(),
            onDone: (r) => {
                box.remove();
                if (r && r.blocked) { blockedCache = null; renderList(); poll(); }
            },
        });
        box.scrollIntoView?.({ block: 'nearest' });
    }

    /** A conversation opened from elsewhere (a profile's « Message »). */
    function openThread(person) {
        build();
        toggle(true);
        renderThread(person);
    }

    // ----- blocking, outside the panel (a profile, Réglages) ----------------------------------------------------

    let blockedCache = null;
    let blockedRefusal = null; // the list refused for the kind of session: said in Réglages, never « nobody blocked »
    async function blockedList(fresh = false) {
        if (!signedIn()) return [];
        if (!blockedCache || fresh) blockedCache = kaona.blocks().then((r) => { blockedRefusal = null; return (r && r.blocked) || []; }).catch((e) => { blockedCache = null; blockedRefusal = isScopeRefusal(e) ? e : null; return []; });
        return blockedCache;
    }
    async function setBlocked(person, on) {
        const name = person.name || '@' + person.handle;
        if (on) await kaona.block(person.handle); else await kaona.unblock(person.handle);
        blockedCache = null;
        say(on ? t('inbox.blocked', { name }) : t('inbox.unblocked', { name }));
        poll();
    }

    /** A profile's buttons (profile-view.js, by « Suivre »): « Message » and « ⋯ » (block or unblock). */
    function profileActions(person, { rerender = null } = {}) {
        if (!real() || !person || !person.handle) return [];
        const msg = h('button', { type: 'button', class: 'pf-follow kinbox__pf-msg', onclick: () => openThread(person) }, lineSvg(MESSAGE_D, 16), h('span', { class: 'pf-follow__l' }, t('inbox.message')));
        const more = h('button', { type: 'button', class: 'pf-follow kinbox__pf-more', 'aria-label': t('inbox.more'), title: t('inbox.more'), 'aria-haspopup': 'menu' }, icon('dots', { size: 20 }));
        more.addEventListener('click', async (e) => {
            e.stopPropagation();
            const had = document.querySelector('.kinbox-pfmenu');
            if (had) { had.remove(); return; }
            const isBlocked = (await blockedList(true)).some((p) => p.handle === person.handle);
            const name = person.name || '@' + person.handle;
            const pop = h('div', { class: 'kshare-pop kinbox-pfmenu', role: 'menu' });
            const close = () => { pop.remove(); document.removeEventListener('pointerdown', away, true); };
            const away = (ev) => { if (!pop.contains(ev.target) && ev.target !== more) close(); };
            const doIt = async () => {
                try { await setBlocked(person, !isBlocked); } catch (err) { say(t('kshare.failed', { msg: errMsg(err) })); }
                close();
                if (rerender) rerender();
            };
            if (isBlocked) pop.append(h('button', { type: 'button', class: 'kshare-item', role: 'menuitem', onclick: doIt }, h('span', null, t('inbox.unblock'))));
            else {
                pop.append(h('button', { type: 'button', class: 'kshare-item kinbox__item--danger', role: 'menuitem', onclick: () => {
                    clear(pop);
                    pop.classList.add('kshare-pop--wide');
                    pop.append(h('p', { class: 'kshare-note' }, t('inbox.blockAsk', { name })),
                        h('div', { class: 'kinbox__ask-btns' },
                            h('button', { type: 'button', class: 'kinbox__ghost', onclick: close }, t('inbox.cancel')),
                            h('button', { type: 'button', class: 'kinbox__danger', onclick: doIt }, t('inbox.block'))));
                } }, h('span', null, t('inbox.block'))));
            }
            pop.append(h('button', { type: 'button', class: 'kshare-item kinbox__item--danger', role: 'menuitem', onclick: () => {
                pop.classList.add('kshare-pop--wide');
                fillReportForm(pop, {
                    kaona, say, target: { kind: 'profile', handle: person.handle },
                    onCancel: close,
                    onDone: (r) => { close(); if (r && r.blocked) { blockedCache = null; poll(); if (rerender) rerender(); } },
                });
            } }, h('span', null, t('mod.reportProfile'))));
            document.body.append(pop);
            const r = more.getBoundingClientRect();
            pop.style.left = Math.round(Math.min(r.left, window.innerWidth - 330)) + 'px';
            pop.style.top = Math.round(r.bottom + 8) + 'px';
            document.addEventListener('pointerdown', away, true);
        });
        return [msg, more];
    }

    /** Réglages › Kaona ID: the people he blocked, each with « Débloquer ». */
    function blockedSection() {
        if (!real() || typeof kaona.blocks !== 'function') return null;
        const list = h('div', { class: 'kinbox-blocked__list' }, h('p', { class: 'muted' }, t('kshare.loading')));
        const paint = async (fresh) => {
            const people = await blockedList(fresh);
            clear(list);
            if (blockedRefusal) {
                const btn = accessButton({ kaona, e: blockedRefusal, say, cls: 'btn btn--mini', after: () => paint(true) });
                list.append(h('div', { class: 'kaccess-note' }, h('p', null, errMsg(blockedRefusal)), btn));
                return;
            }
            if (!people.length) { list.append(h('p', { class: 'muted' }, t('inbox.blockedNone'))); return; }
            for (const p of people) {
                const btn = h('button', { type: 'button', class: 'btn btn--mini', onclick: async () => {
                    btn.disabled = true;
                    try { await setBlocked(p, false); paint(true); } catch (e) { btn.disabled = false; say(t('kshare.failed', { msg: errMsg(e) })); }
                } }, t('inbox.unblock'));
                list.append(h('div', { class: 'kinbox-blocked__row' }, personPic(p), h('span', { class: 'kshare-person__txt' }, h('b', null, p.name || p.handle), h('small', null, '@' + p.handle)), btn));
            }
        };
        paint(true);
        return h('div', { class: 'kinbox-blocked' },
            h('h3', { class: 'kinbox-blocked__title' }, t('inbox.blockedTitle')),
            h('p', { class: 'muted', style: 'font-size:12px;margin:0 0 8px' }, t('inbox.blockedNote')),
            list);
    }

    async function answer(person, accept) {
        try { await kaona.answerConversation(person.handle, accept); } catch (e) { say(t('kshare.failed', { msg: errMsg(e) })); return; }
        if (accept) renderThread(person); else renderList();
        poll();
    }

    // The reactions a message may get (kaona-api messages.js REACTIONS).
    const REACTIONS = ['❤️', '🔥', '😮', '😂', '👍'];

    /** A message: its card, its text, its reactions; « Écouté » under a song he sent once it was played. */
    function bubble(m) {
        const handle = view.handle;
        const reacts = h('div', { class: 'kinbox__reacts' });
        const paintReacts = (list) => {
            clear(reacts);
            for (const r of list || []) reacts.append(h('span', { class: 'kinbox__react' + (r.mine ? ' is-mine' : ''), title: r.mine ? t('inbox.reactMine') : '' }, r.emoji));
            reacts.hidden = !(list || []).length;
        };
        paintReacts(m.reactions);
        // A message of the other one: a small « + » to react (one per person; the same again takes it back).
        let picker = null;
        if (!m.mine && handle) {
            picker = h('div', { class: 'kinbox__picker', hidden: true, role: 'menu' });
            const mineNow = () => ((m.reactions || []).find((r) => r.mine) || {}).emoji || '';
            for (const e of REACTIONS) {
                picker.append(h('button', { type: 'button', class: 'kinbox__pick', role: 'menuitem', 'aria-label': e, onclick: async () => {
                    picker.hidden = true;
                    try {
                        const r = await kaona.reactToMessage(handle, m.id, mineNow() === e ? '' : e);
                        m.reactions = (r && r.message && r.message.reactions) || [];
                        paintReacts(m.reactions);
                    } catch (err) { say(t('kshare.failed', { msg: errMsg(err) })); }
                } }, e));
            }
            picker.append(h('button', { type: 'button', class: 'kinbox__pick kinbox__pick--report', role: 'menuitem', 'aria-label': t('mod.reportMessage'), title: t('mod.reportMessage'), onclick: () => {
                picker.hidden = true;
                const old = body.querySelector('.kinbox__menu');
                if (old) old.remove();
                const box = h('div', { class: 'kinbox__menu', role: 'dialog', 'aria-label': t('mod.reportMessage') });
                const headEl = body.querySelector('.kinbox__head');
                if (headEl) headEl.after(box); else body.prepend(box);
                reportIn(box, { kind: 'message', handle, messageId: m.id }, view.person);
            } }, '⚑ ' + t('mod.report')));
        }
        const reactBtn = picker ? h('button', { type: 'button', class: 'kinbox__react-btn', 'aria-label': t('inbox.react'), title: t('inbox.react'), onclick: () => { picker.hidden = !picker.hidden; } }, '☺') : null;
        const played = m.mine && m.played && m.card && m.card.kind === 'track'
            ? h('small', { class: 'kinbox__played' }, icon('check', { size: 12 }), ' ' + t('inbox.played', { name: (view.person && (view.person.name || '@' + view.person.handle)) || '' })) : null;
        // An invitation (lot 5) is drawn instead of its text (« mets Kaona Player à jour », for the older apps).
        const invite = inviteBubble(m, view.person, { close: () => toggle(false) });
        return h('div', { class: 'kinbox__msg' + (m.mine ? ' is-mine' : '') },
            invite || (m.card ? cardEl(m.card) : null),
            !invite && m.text ? h('p', { class: 'kinbox__text' }, m.text) : null,
            reacts,
            h('div', { class: 'kinbox__meta' }, h('small', { class: 'kinbox__at' }, ago(m.at)), played, reactBtn),
            picker);
    }

    // ----- a card ---------------------------------------------------------------------------------------------

    /** A card: its picture, what it is, its name, and Lire / Ouvrir. */
    function cardEl(received) {
        // Its picture only from the hosts Kaona takes covers from, here and wherever the card is opened.
        const card = { ...received, cover: publicCover(received.cover) };
        const round = card.kind === 'artist';
        const tall = card.kind === 'film' || card.kind === 'series';
        const pic = card.cover
            ? h('img', { class: 'kcard__art', src: card.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', decoding: 'async' })
            : h('span', { class: 'kcard__art kcard__art--none', 'aria-hidden': 'true' }, icon(tall ? 'film' : 'lyrics', { size: 20 }));
        // A picture that does not load (moved, gone): the sign, not an empty square.
        if (card.cover) pic.addEventListener('error', () => pic.replaceWith(h('span', { class: 'kcard__art kcard__art--none', 'aria-hidden': 'true' }, icon(tall ? 'film' : 'lyrics', { size: 20 }))), { once: true });
        if (!card.cover && card.artist && (card.kind === 'track' || card.kind === 'album')) fillCover(pic, { artist: card.artist, title: card.kind === 'track' ? card.title : '', album: card.kind === 'album' ? card.title : card.album || '' });
        const sub = card.kind === 'playlist' ? t('common.trackCount', { n: card.count || (card.items || []).length }) : [card.kind === 'artist' ? '' : card.artist, card.year].filter(Boolean).join(' · ');
        const target = cardTarget(card) || {};
        const playable = !!(target.play || (target.playlist && target.playlist.length) || card.kind === 'album');
        const act = h('button', { type: 'button', class: 'kcard__go', onclick: (e) => { e.stopPropagation(); openCard(card, act); } },
            playable ? icon('play', { size: 15 }) : null, h('span', null, playable ? t('inbox.play') : t('inbox.open')));
        const el = h('div', { class: 'kcard' + (round ? ' kcard--round' : '') + (tall ? ' kcard--tall' : '') },
            pic,
            h('span', { class: 'kcard__txt' },
                h('small', null, t(KIND_KEY[card.kind] || 'kshare.kind.track')),
                h('b', null, card.title),
                sub ? h('span', null, sub) : null),
            act);
        if (card.kind === 'playlist' && (card.items || []).length) return playlistCard(card, el);
        // A film, a series: « À voir » (kaona-api towatch.js) beside « Ouvrir » (Lucas, 21 Nov.; no « Demander » here).
        if ((card.kind === 'film' || card.kind === 'series') && card.ids && card.ids.tmdb && typeof kaona.putToWatch === 'function') {
            return h('div', { class: 'kcard-pl' }, el, h('div', { class: 'kcard__row' }, toWatchButton(card)));
        }
        // A song, an album: « Lire » first, their page beside it (lot 5).
        if (card.kind === 'track' || card.kind === 'album') {
            const page = h('button', { type: 'button', class: 'kcard__mini', onclick: () => { if (openPage(card)) toggle(false); } }, card.kind === 'track' ? t('inbox.songPage') : t('inbox.albumPage'));
            return h('div', { class: 'kcard-pl' }, el, h('div', { class: 'kcard__row' }, page, ...(host ? [] : sharedCardButtons(card, view.name === 'thread' ? view.handle : ''))));
        }
        return el;
    }

    // ----- « À voir » (a film or a series received) -----------------------------------------------------------

    let toWatchSet = null;
    const keyOf = (card) => (card.kind === 'series' ? 'series' : 'film') + ':' + card.ids.tmdb;
    function toWatchKeys(fresh = false) {
        if (!toWatchSet || fresh) toWatchSet = kaona.toWatch().then((r) => new Set(((r && r.items) || []).map((x) => x.kind + ':' + x.tmdbId))).catch(() => new Set());
        return toWatchSet;
    }
    function toWatchButton(card) {
        const kind = card.kind === 'series' ? 'series' : 'film';
        const b = h('button', { type: 'button', class: 'kcard__mini' }, '+ ' + t('inbox.toWatch'));
        const paint = (on) => { b.replaceChildren(...(on ? [icon('check', { size: 13 }), ' '] : ['+ ']), t('inbox.toWatch')); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); };
        toWatchKeys().then((s) => paint(s.has(keyOf(card))));
        b.addEventListener('click', async () => {
            b.disabled = true;
            try {
                const on = (await toWatchKeys()).has(keyOf(card));
                if (on) await kaona.removeToWatch(kind, card.ids.tmdb);
                else await kaona.putToWatch(kind, card.ids.tmdb, { title: card.title, year: card.year || null, poster: card.cover || '', from: view.name === 'thread' ? view.handle : '' });
                paint(!on);
                toWatchKeys(true);
                say(on ? t('inbox.toWatchRemoved', { title: card.title }) : t('inbox.toWatchAdded', { title: card.title }));
            } catch (e) { say(t('kshare.failed', { msg: errMsg(e) })); }
            b.disabled = false;
        });
        return b;
    }

    // ----- a playlist received (Lot 4) ------------------------------------------------------------------------

    const COPIES_KEY = 'kaona:sharedCopies';
    const copies = () => { try { return JSON.parse(localStorage.getItem(COPIES_KEY) || '{}') || {}; } catch { return {}; } };
    const keepCopy = (key, id) => { try { const c = copies(); c[key] = id; localStorage.setItem(COPIES_KEY, JSON.stringify(c)); } catch { /* no storage */ } };
    /** His copy of this playlist, still there: the one made on this device, else one the account brought. */
    async function copyOf(card) {
        const id = copies()[copyKey(card)];
        if (id && library && typeof library.playlistById === 'function' && library.playlistById(id)) return id;
        if (!library || typeof library.playlistTracks !== 'function') return null;
        const found = await findCopy(card, library.playlists || [], (pid) => library.playlistTracks(pid));
        if (found) keepCopy(copyKey(card), found);
        return found || null;
    }

    /** A playlist's card, with its songs to unfold and « Copier dans mes playlists » (or « Ouvrir ma copie »). */
    function playlistCard(card, el) {
        const items = card.items || [];
        const list = h('ol', { class: 'kcard__songs', hidden: true },
            items.map((it) => h('li', null, h('b', null, it.title), it.artist ? h('span', null, it.artist) : null)));
        const more = (card.count || 0) > items.length ? h('p', { class: 'kcard__note' }, t('inbox.plFirst', { n: items.length, total: card.count })) : null;
        if (more) more.hidden = true;
        const songs = h('button', { type: 'button', class: 'kcard__mini', 'aria-expanded': 'false' }, t('inbox.plSongs', { n: items.length }));
        songs.addEventListener('click', () => {
            const open = list.hidden;
            list.hidden = !open;
            if (more) more.hidden = !open;
            songs.setAttribute('aria-expanded', String(open));
        });
        const copyBtn = h('button', { type: 'button', class: 'kcard__mini' });
        const paintCopy = async () => { copyBtn.textContent = (await copyOf(card)) ? t('inbox.plOpenCopy') : t('inbox.plCopy'); };
        copyBtn.textContent = t('inbox.plCopy');
        paintCopy();
        copyBtn.addEventListener('click', async () => {
            const had = await copyOf(card);
            if (had) { toggle(false); nav('/playlist/' + encodeURIComponent(had)); return; }
            if (!library || typeof library.createPlaylist !== 'function') { say(t('inbox.cannotPlay')); return; }
            copyBtn.disabled = true;
            try {
                const { ids, own } = idsForItems(items, library);
                if (!ids.length) throw new Error(t('kshare.nothing'));
                const created = await library.createPlaylist(card.title);
                await library.addToPlaylist(created.id, ids);
                keepCopy(copyKey(card), created.id);
                say(own ? t('inbox.plCopied', { title: card.title, n: ids.length, own }) : t('inbox.plCopiedNamed', { title: card.title, n: ids.length }));
                paintCopy();
            } catch (e) { say(t('kshare.failed', { msg: errMsg(e) })); }
            copyBtn.disabled = false;
        });
        return h('div', { class: 'kcard-pl' }, el, h('div', { class: 'kcard__row' }, songs, copyBtn), list, more);
    }

    async function openCard(card, btn) {
        const target = cardTarget(card);
        if (!target) return;
        if (target.play) {
            if (friends && typeof friends.play === 'function') {
                btn.disabled = true;
                try { await friends.play(target.play); } finally { btn.disabled = false; }
            } else say(t('inbox.cannotPlay'));
            return;
        }
        if (card.kind === 'album') {
            const player = getPlayer();
            if (!player || !library) { say(t('inbox.cannotPlay')); return; }
            btn.disabled = true;
            try {
                const r = await albumSongs(card, { library, fetchImpl: platform && platform.fetchImpl });
                let ids = [];
                if (r && r.own) ids = (await library.albumTracks(r.own)).filter((x) => x.access !== 'blocked').map((x) => x.id);
                else if (r && r.items) ids = idsForItems(r.items, library).ids;
                if (!ids.length) { say(t('inbox.albumNotFound', { title: card.title })); return; }
                ids.forEach((id) => library.armNamed && library.armNamed(id));
                player.playTracks(ids, 0, 'shared:album:' + card.title, card.title);
            } catch (e) { say(t('kshare.failed', { msg: errMsg(e) })); } finally { btn.disabled = false; }
            return;
        }
        if (target.playlist) {
            const player = getPlayer();
            if (!player || !library || typeof library.namedTrack !== 'function') { say(t('inbox.cannotPlay')); return; }
            const ids = [];
            for (const it of target.playlist) {
                const g = library.namedTrack({ title: it.title, artist: it.artist || '', album: it.album || '', durationMs: it.durationMs || 0 });
                if (g) { if (library.armNamed) library.armNamed(g.id); ids.push(g.id); }
            }
            if (!ids.length) { say(t('inbox.cannotPlay')); return; }
            player.playTracks(ids, 0, 'shared:' + card.title, card.title);
            return;
        }
        if (target.artist) { toggle(false); nav(artistNameRoute(target.artist, library)); return; }
        if (target.route) { toggle(false); nav(target.route); return; }
        if (target.video) {
            try {
                const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
                if (kp && typeof kp.openIn === 'function' && kp.openIn('video', target.video)) { toggle(false); return; }
            } catch { /* not in Kaona Player */ }
        }
        if (target.external) openExternal(platform, target.external);
    }

    /** A card's page in Kaona: a song's (found by its name), an album's, an artist's, a film's; false when it has none. */
    function openPage(card) {
        const target = cardTarget(card);
        if (!target) return false;
        if (target.play) {
            const g = library && typeof library.namedTrack === 'function' ? library.namedTrack({ title: target.play.title, artist: target.play.artist, album: target.play.album, cover: target.play.cover }) : null;
            if (!g) return false;
            nav('/track/' + encodeURIComponent(g.id));
            return true;
        }
        if (target.artist) { nav(artistNameRoute(target.artist, library)); return true; }
        if (target.route) { nav(target.route); return true; }
        if (target.video) {
            try {
                const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
                if (kp && typeof kp.openIn === 'function' && kp.openIn('video', target.video)) return true;
            } catch { /* not in Kaona Player */ }
        }
        return false; // a playlist (no page of its own), or a film outside Kaona Player
    }

    /**
     * A shared link opened in Kaona (kaona://k/<code>, main.js): straight to its page (Lucas: « ouverte dans Kaona
     * Player, elle mène à la fiche »); a playlist, or a film outside Kaona Player, shows its card in the panel.
     * The card is as public as its page: read signed in or not.
     */
    async function openShared(code) {
        let card = null;
        try { card = ((await kaona.sharedCard(code)) || {}).card || null; } catch (e) { say(t('kshare.failed', { msg: errMsg(e) })); return; }
        if (!card) return;
        if (openPage(card)) { toggle(false); return; }
        build();
        toggle(true);
        view = { name: 'shared', code };
        clear(body);
        body.append(head(t('inbox.sharedLink'), { back: renderList }), h('div', { class: 'kinbox__thread' }, h('div', { class: 'kinbox__msg' }, cardEl(card))));
    }

    /** The top bar's button (desk-layout.js), by the friends' activity. */
    function button() {
        const b = h('button', { type: 'button', class: 'desk-icon kinbox__btn', title: t('inbox.title'), 'aria-label': t('inbox.title'), 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: () => toggle() },
            lineSvg(MESSAGE_D, 19), h('span', { class: 'kinbox__dot', hidden: true }));
        buttons.add(b);
        paintCount();
        return b;
    }

    // ----- a song let go on a friend (Lot 3, Lucas, 20 Nov.: « glisser un titre sur un ami ») -----------------

    /** The friend's row of the activity panel took a song: a short word if he likes, then it goes as a card. */
    function dropOnFriend(row, trackId) {
        const handle = row.dataset.dropFriend;
        const name = row.dataset.dropName || '@' + handle;
        const tr = library && typeof library.getTrackSync === 'function' ? library.getTrackSync(trackId) : null;
        const card = trackCard(tr);
        if (!handle || !card) { say(t('kshare.nothing')); return; }
        const old = document.querySelector('.kdrop-pop');
        if (old) old.remove();
        const field = h('input', { type: 'text', class: 'kshare-field', maxlength: '1000', placeholder: t('kshare.word'), 'aria-label': t('kshare.word') });
        const send = h('button', { type: 'button', class: 'kshare-send' }, t('kshare.send'));
        const cancel = h('button', { type: 'button', class: 'kinbox__ghost' }, t('inbox.cancel'));
        const pop = h('div', { class: 'kshare-pop kshare-pop--wide kdrop-pop', role: 'dialog', 'aria-label': t('inbox.dropTitle', { name }) },
            h('b', { class: 'kdrop-pop__title' }, t('inbox.dropTitle', { name })),
            h('div', { class: 'kdrop-pop__song' }, h('b', null, card.title), card.artist ? h('span', null, card.artist) : null),
            field,
            h('div', { class: 'kinbox__ask-btns' }, cancel, send));
        const close = () => { pop.remove(); document.removeEventListener('pointerdown', away, true); row.classList.remove('is-drop-sent'); };
        const away = (e) => { if (!pop.contains(e.target)) close(); };
        const go = async () => {
            send.disabled = true;
            send.textContent = t('kshare.sending');
            try {
                const r = await kaona.sendMessage(handle, { text: field.value.trim(), card: await readyCard(() => card) });
                say(r && r.conversation && r.conversation.state === 'pending' ? t('kshare.requested', { name }) : t('kshare.sent', { name }));
                close();
                if (isOpen() && view.name === 'thread' && view.handle === handle) renderThread(view.person);
            } catch (e) {
                say(t('kshare.failed', { msg: errMsg(e) }));
                send.disabled = false;
                send.textContent = t('kshare.send');
            }
        };
        send.addEventListener('click', go);
        cancel.addEventListener('click', close);
        field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
        document.body.append(pop);
        row.classList.add('is-drop-sent');
        // Beside the row, on the panel's left (the panel is at the window's right).
        const r = row.getBoundingClientRect();
        const w = pop.offsetWidth || 320;
        pop.style.left = Math.round(Math.max(8, r.left - w - 10)) + 'px';
        pop.style.top = Math.round(Math.min(Math.max(8, r.top - 10), window.innerHeight - (pop.offsetHeight || 180) - 8)) + 'px';
        setTimeout(() => { field.focus(); document.addEventListener('pointerdown', away, true); }, 0);
    }
    addSongDropTarget('[data-drop-friend]', (row, trackId) => dropOnFriend(row, trackId));

    // A profile's « Message » and « ⋯ », Réglages' blocked people (profile-view.js and views.js ask share-hook.js).
    // A phone's way in (Lucas, 21 nov.): a line « Messages » with its unread count, at the top of Réglages' account
    // (Kaona Player's Réglages have the shell's bar, the home its carousel: no top bar to hold the button there).
    function entryRow() {
        if (!real() || !onPhone()) return null;
        const dot = h('span', { class: 'kinbox__count' });
        const row = h('button', { type: 'button', class: 'kinbox-entry', onclick: () => toggle(true) },
            lineSvg(MESSAGE_D, 20), h('span', { class: 'kinbox-entry__label' }, t('inbox.title')), dot, h('span', { class: 'kinbox-entry__chev', 'aria-hidden': 'true' }, '›'));
        const un = onCount((n) => {
            if (!row.isConnected && row.dataset.shown) { un(); return; }
            dot.textContent = n > 99 ? '99+' : String(n); dot.hidden = !n;
            row.setAttribute('aria-label', n ? t('inbox.titleUnread', { n }) : t('inbox.title'));
        });
        row.dataset.shown = '1';
        return row;
    }
    // Lucas, 22 Nov.: Messages in his profile (« un bouton message en haut à droite de la page profil »), no more a
    // line of Réglages: a round button with the unread count (profile-view.js, through share-hook.js).
    function entryButton() {
        if (!real() || !onPhone()) return null;
        const dot = h('span', { class: 'kinbox__count kinbox-btn__count' });
        const b = h('button', { type: 'button', class: 'kinbox-btn', title: t('inbox.title'), onclick: () => toggle(true) }, lineSvg(MESSAGE_D, 20), dot);
        const un = onCount((n) => {
            if (!b.isConnected && b.dataset.shown) { un(); return; }
            dot.textContent = n > 99 ? '99+' : String(n); dot.hidden = !n;
            b.setAttribute('aria-label', n ? t('inbox.titleUnread', { n }) : t('inbox.title'));
        });
        b.dataset.shown = '1';
        return b;
    }
    /**
     * The Hub (hub-view.js) in Kaona Video's #/hub (Lucas, 25 Nov.; inbox-video.js of kaona-video): the very page,
     * drawn into `opts.holder` (an element of Video's page) with this page's look. `opts`: { win, holder, portal
     * (an element on Video's body, for a sheet opened from it), toast }. A member's page, a Last.fm friend's, a
     * Blend, Réglages: Kaona Player goes to Music on it. `getCtx` (app.js): the screens' ctx (his Blends need its db).
     */
    function hub(opts) {
        if (!opts || !opts.win || !opts.holder) return null;
        const root = shadowOf(opts.win, opts.holder);
        if (opts.portal) { try { carryPopupsTo(shadowOf(opts.win, opts.portal)); } catch { /* the sheet stays out of sight */ } }
        const box = h('div', { class: 'khubv' }, h('p', { class: 'muted khubv__wait' }, t('kshare.loading')));
        root.replaceChildren(box);
        let base = {};
        try { base = (typeof getCtx === 'function' && getCtx()) || {}; } catch { base = {}; }
        const ctx = {
            ...base,
            kaona, platform, library,
            db: base.db || null,
            get player() { return getPlayer(); },
            toast: (m) => { try { (typeof opts.toast === 'function' ? opts.toast : toast)(m); } catch { /* none */ } },
            go: (route) => musicRoute(route, opts.win),
        };
        // Loaded when asked (hub-view.js pulls the profile's pieces: not at this module's load).
        import('./hub-view.js')
            .then((m) => m.viewHub(ctx))
            .then((page) => { refreshLook(opts.win); if (page) box.replaceChildren(page); })
            .catch((e) => box.replaceChildren(h('p', { class: 'muted' }, t('kshare.failed', { msg: errMsg(e) }))));
        return root;
    }

    setInboxHooks({ profileActions, blockedSection, entryRow, entryButton });
    start();
    // `hub`, `t`, `real`: for Kaona Video's side (inbox-video.js): the Hub, its words in his language, a Kaona ID.
    // Where a dialog of the panel goes (terms-gate.js): Video's frame and its shadow root when the panel is drawn there.
    const hostRoot = () => (host ? { doc: host.win.document, parent: host.root } : null);

    return { hostRoot, button, toggle, refresh: poll, openShared, openThread, openNew: () => { toggle(true); renderNew(); }, hub, t, real, profileActions, blockedSection, cardEl, onCount, get count() { return count; } };
}
