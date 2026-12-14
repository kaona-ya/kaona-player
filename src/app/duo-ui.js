// « Écouter ensemble » from a conversation (Lucas, 22 Nov., lot 5), what shows: the two thin buttons of a
// conversation's head (« Écouter ensemble », « Playlist commune »), the invitation a message carries instead of its
// text (« Rejoindre » / « Pas maintenant », « En attente… » / « Annuler », « Terminé »), and while two listen
// together a discreet light glass pill above the player's bar: « En écoute avec Bruno », his picture, « Quitter ».
// The engine is duo-sync.js; each one plays the song by its name on his own sources (library.namedTrack, as
// « Écouter avec » of friends-panel.js), never the other's server (together.js streams the host's: not this).

import { h } from './dom.js';
import { t, dateLocale } from './i18n.js';
import { lineSvg, personPicture } from './social-a-ui.js';
import { createDuoSync } from './duo-sync.js';
import { parseInvite, inviteLook, duoList, otherOf, filmLook, filmReminders, filmRoute, posterUrl, pruneTold, untilParts } from './duo-core.js';
import { openSharedWith, sharedInviteBody } from './shared-playlist-view.js';
import './social-b.css';

// Thin line drawings (stroke 1.5): headphones, two people with a list.
export const LINE_B = {
    listen: '<path d="M4.5 15v-3a7.5 7.5 0 0 1 15 0v3"/><rect x="3.5" y="14" width="4" height="6" rx="1.6"/><rect x="16.5" y="14" width="4" height="6" rx="1.6"/>',
    sharedList: '<path d="M3.5 6.5h10"/><path d="M3.5 11h10"/><path d="M3.5 15.5h5"/><circle cx="15.5" cy="15.2" r="2.1"/><path d="M11.8 21c.6-1.9 2-2.9 3.7-2.9s3.1 1 3.7 2.9"/><circle cx="19.6" cy="9.4" r="1.7"/><path d="M18.6 13.4c1.6-.2 2.9.5 3.4 2"/>',
    two: '<circle cx="8.5" cy="9" r="3"/><circle cx="16.5" cy="10" r="2.4"/><path d="M2.5 19c.9-3 3.1-4.5 6-4.5s5.1 1.5 6 4.5"/><path d="M16.5 15c2.3 0 4 1.2 5 3.5"/>',
    // Lot 6: a film's clapper, a thin cross (hide).
    film: '<rect x="3.5" y="9" width="17" height="11" rx="1.6"/><path d="M3.5 9l1.3-4.2h15.5L20.5 9"/><path d="M9 4.8L7.6 9"/><path d="M14.5 4.8L13.1 9"/>',
    close: '<path d="M6.5 6.5l11 11"/><path d="M17.5 6.5l-11 11"/>',
};

let api = null;
const nameOf = (p) => (p && (p.name || (p.handle ? '@' + p.handle : ''))) || '';

/** The conversation's head: « Écouter ensemble » and « Playlist commune » (none without setupDuo: the phone). */
export function threadButtons(person, opts = {}) { return api ? api.threadButtons(person, opts) : []; }
/** A message's invitation, drawn instead of its text; null when it carries none (or the screen has no duo). */
export function inviteBubble(m, person, opts = {}) {
    const inv = parseInvite(m && m.invite);
    return inv && api ? api.inviteBubble(inv, m, person, opts) : null;
}
/** A short line for an invitation (the conversations' list, a notification), '' when there is none. */
export function inviteLine(m) {
    const inv = parseInvite(m && m.invite);
    if (!inv) return '';
    if (inv.kind === 'movieNight') return t('film.inviteLine', { title: inv.title || t('film.kicker') });
    return inv.kind === 'listen' ? t('duo.inviteLine') : t('sharedPl.inviteLine', { title: inv.title || t('sharedPl.kicker') });
}

export function setupDuo({ kaona, library, getPlayer = () => null, toast = () => {}, bar = null, go = () => {}, notify = null }) {
    const say = (msg) => { try { toast(msg); } catch { /* none */ } };
    const errMsg = (e) => (e && e.message) || String(e);
    const real = () => !!(kaona && typeof kaona.isSignedIn === 'function' && kaona.isSignedIn() && kaona.kind !== 'mock' && typeof kaona.duoStart === 'function');
    let partner = null; // the other one: { handle, name, avatar }
    let pill = null;
    let playSeq = 0;
    const bubbles = new Set(); // the invitations on screen, repainted when the duo changes

    // A song of his, played here by its name, on his sources (found first, as friends-panel.js play).
    async function playSong(track, { playing = true } = {}) {
        const p = getPlayer();
        if (!p || !library || typeof library.namedTrack !== 'function') return false;
        const seq = ++playSeq;
        const g = library.namedTrack({ title: track.title, artist: track.artist || '', album: track.album || '', cover: track.cover || '' });
        if (!g) { say(t('duo.notFound', { title: track.title })); return false; }
        if (typeof library.armNamed === 'function') library.armNamed(g.id);
        let alt = null;
        try {
            const ghost = (library.getTrackSync && library.getTrackSync(g.id)) || g;
            alt = (library.activeAlternative && library.activeAlternative(ghost)) || null;
            if (!alt && library.resolveFallback) alt = await library.resolveFallback(g.id).catch(() => null);
        } catch { alt = null; }
        if (seq !== playSeq) return false; // another song of his came meanwhile
        const id = alt && alt.source !== 'youtube' && library.getTrackSync && library.getTrackSync(alt.id) ? alt.id : g.id;
        if (!alt && library.resolveFallback) { say(t('duo.notFound', { title: track.title })); return false; }
        return p.playTracks([id], 0, 'duo:' + engine.id, t('duo.with', { name: nameOf(partner) }), { autoPlay: playing }) !== false;
    }

    const engine = createDuoSync({
        kaona, getPlayer, playSong,
        me: () => { try { return (kaona.me() || {}).handle || ''; } catch { return ''; } },
        onChange: (s) => { const o = s && s.members ? otherOf(s) : null; if (o) partner = { ...partner, ...o }; paintPill(); repaintBubbles(); },
        onEnd: (reason) => {
            const name = nameOf(partner);
            if (reason === 'left') say(t('duo.left'));
            else if (reason === 'declined') say(t('duo.declined', { name }));
            else if (reason === 'ended') say(t('duo.endedByOther', { name }));
            else say(t('duo.endedServer'));
            partner = null;
            sessionsAt = 0;
            paintPill();
            repaintBubbles();
        },
    });

    // ----- the pill above the bar -------------------------------------------------------------------------------

    function place() {
        const r = bar && bar.isConnected ? bar.getBoundingClientRect() : null;
        let bottom = r && r.height ? Math.max(12, window.innerHeight - r.top + 10) : 96;
        if (pill && !pill.hidden) { pill.style.bottom = Math.round(bottom) + 'px'; bottom += pill.offsetHeight + 8; }
        // Lot 6: a film night's pill, above the listening one when both show.
        if (filmPill && !filmPill.hidden) filmPill.style.bottom = Math.round(bottom) + 'px';
    }
    function paintPill() {
        const state = engine.state;
        if (!state) { if (pill) pill.hidden = true; place(); return; }
        if (!pill) {
            pill = h('div', { class: 'sb-pill', role: 'status' });
            document.body.append(pill);
            window.addEventListener('resize', place);
        }
        const live = state === 'live';
        const name = nameOf(partner);
        const leave = h('button', { type: 'button', class: 'sb-btn sb-btn--ghost sb-pill__leave', onclick: () => engine.leave() }, live ? t('duo.leave') : t('duo.cancel'));
        pill.replaceChildren(
            personPicture(partner && partner.avatar, name, { cls: 'sa-av sb-pill__av', size: 64 }),
            h('span', { class: 'sb-pill__txt' + (live ? ' is-live' : '') }, live ? t('duo.with', { name }) : t('duo.waitingFor', { name })),
            leave);
        pill.hidden = false;
        place();
    }

    // ----- the sessions he has (an invitation's state) ----------------------------------------------------------

    let sessionsAt = 0;
    let sessionsP = null;
    function sessions() {
        if (!sessionsP || Date.now() - sessionsAt > 5000) {
            sessionsAt = Date.now();
            sessionsP = kaona.myDuos().then(duoList).catch(() => []);
        }
        return sessionsP;
    }

    async function startWith(person, refresh) {
        if (!real() || !person || !person.handle) return;
        try {
            const r = await kaona.duoStart(person.handle);
            const s = r && r.session;
            const sid = typeof s === 'string' ? s : s && s.id;
            if (!sid || (s && s.kind === 'film')) throw new Error('?'); // never a film night (lot 6) in the music engine
            partner = { handle: person.handle, name: person.name || '', avatar: person.avatar || '' };
            // The pair's session already there (one per pair): his invitation waiting for him is accepted.
            let first = s && typeof s === 'object' ? s : null;
            const invitedMe = !!(first && first.me === 'b' && first.state === 'invited');
            if (invitedMe) { const v = await kaona.duoAnswer(sid, true); if (v && typeof v === 'object') first = v; }
            if (engine.id && engine.id !== sid) await engine.leave();
            if (engine.id !== sid) engine.start(sid, { asInviter: !(first && first.me === 'b'), first });
            sessionsAt = 0;
            paintPill();
            say(invitedMe ? t('duo.joined', { name: nameOf(person) }) : t('duo.sent', { name: nameOf(person) }));
            if (typeof refresh === 'function') refresh();
        } catch (e) {
            say(e && e.status === 403 ? t('duo.cannot', { name: nameOf(person) }) : t('duo.failed', { msg: errMsg(e) }));
        }
    }

    async function join(inv, person, { answer = true } = {}) {
        try {
            const v = answer ? await kaona.duoAnswer(inv.session, true) : null;
            partner = { handle: person.handle, name: person.name || '', avatar: person.avatar || '' };
            if (engine.id && engine.id !== inv.session) await engine.leave();
            engine.start(inv.session, { asInviter: false, first: v && typeof v === 'object' ? v : null });
            sessionsAt = 0;
            paintPill();
            say(t('duo.joined', { name: nameOf(person) }));
        } catch (e) {
            // 409: too late (the invitation ended) or answered already elsewhere.
            sessionsAt = 0;
            say(e && (e.status === 409 || e.status === 404) ? t('duo.endedServer') : t('duo.failed', { msg: errMsg(e) }));
        }
        repaintBubbles();
    }
    async function decline(inv) {
        try { await kaona.duoAnswer(inv.session, false); } catch (e) { if (!(e && (e.status === 409 || e.status === 404))) say(t('duo.failed', { msg: errMsg(e) })); }
        sessionsAt = 0;
        repaintBubbles();
    }
    async function cancel(inv) {
        if (engine.id === inv.session) await engine.leave();
        else { try { await kaona.duoEnd(inv.session); } catch { /* ended already */ } }
        sessionsAt = 0;
        repaintBubbles();
    }

    // ----- the conversation's head and its invitations ----------------------------------------------------------

    function threadButtons(person, { refresh = null, close = () => {} } = {}) {
        if (!real() || !person || !person.handle) return [];
        const listen = h('button', { type: 'button', class: 'kinbox__back sb-head-btn', 'aria-label': t('duo.listen'), title: t('duo.listen'), onclick: () => startWith(person, refresh) }, lineSvg(LINE_B.listen, 17));
        const shared = h('button', { type: 'button', class: 'kinbox__back sb-head-btn', 'aria-label': t('duo.sharedBtn'), title: t('duo.sharedBtn'), onclick: async () => { if (await openSharedWith(person)) close(); } }, lineSvg(LINE_B.sharedList, 17));
        return [listen, shared];
    }

    function repaintBubbles() { for (const b of [...bubbles]) { if (!b.isConnected) bubbles.delete(b); else b._paint(); } }

    function inviteBubble(inv, m, person, { close = () => {} } = {}) {
        if (inv.kind === 'sharedPlaylist') return sharedInviteBody(inv, { close });
        if (inv.kind === 'movieNight') return filmBubble(inv, m, person, { close });
        const name = nameOf(person);
        const box = h('div', { class: 'sb-invite' });
        box._paint = async () => {
            const list = await sessions();
            let look = inviteLook(inv, { mine: !!m.mine, sessions: list });
            const mineNow = engine.id === inv.session;
            if (mineNow && engine.state === 'live') look = 'live';
            const btns = [];
            let note = '';
            if (look === 'join') {
                btns.push(h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: () => decline(inv) }, t('duo.notNow')),
                    h('button', { type: 'button', class: 'sb-btn', onclick: () => join(inv, person) }, t('duo.join')));
            } else if (look === 'waiting') {
                note = t('duo.waiting');
                btns.push(h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: () => cancel(inv) }, t('duo.cancel')));
            } else if (look === 'live') {
                note = t('duo.live');
                // Following it here: « Quitter »; the app opened again meanwhile: « Rejoindre » follows it again.
                btns.push(mineNow ? h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: () => cancel(inv) }, t('duo.leave'))
                    : h('button', { type: 'button', class: 'sb-btn', onclick: () => join(inv, person, { answer: false }) }, t('duo.join')));
            } else note = t('duo.ended');
            box.classList.toggle('is-ended', look === 'ended');
            box.replaceChildren(
                h('span', { class: 'sb-invite__ico' }, lineSvg(LINE_B.listen, 20)),
                h('span', { class: 'sb-invite__txt' },
                    h('small', null, t('duo.listen')),
                    h('b', null, m.mine ? t('duo.inviteMine', { name }) : t('duo.inviteFrom', { name })),
                    h('span', { class: 'sb-invite__note', hidden: !note }, note)),
                h('span', { class: 'sb-invite__btns' }, ...btns));
        };
        box.replaceChildren(h('span', { class: 'sb-invite__txt' }, h('small', null, t('duo.listen')), h('b', null, m.mine ? t('duo.inviteMine', { name }) : t('duo.inviteFrom', { name }))));
        bubbles.add(box);
        box._paint();
        return box;
    }

    // ----- lot 6: film nights (the invitation, the reminder, the pill; Kaona Video plays the film) ---------------

    const TOLD_KEY = 'kaona:filmNightTold';
    let filmPill = null;
    const hiddenFilms = new Set(); // the pills he closed (« Masquer »), until the app opens again
    const readTold = () => { try { return pruneTold(JSON.parse(localStorage.getItem(TOLD_KEY) || '{}'), Date.now()); } catch { return {}; } };
    const writeTold = (o) => { try { localStorage.setItem(TOLD_KEY, JSON.stringify(o)); } catch { /* private mode */ } };

    /** « samedi 29 novembre à 21:00 », in his language. */
    function whenText(at) {
        const d = new Date(at);
        let date = '';
        let time = '';
        try {
            date = new Intl.DateTimeFormat(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
            time = new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit' }).format(d);
        } catch { date = d.toLocaleDateString(); time = d.toLocaleTimeString().slice(0, 5); }
        return t('film.when', { date, time });
    }
    function leftText(at, now) {
        const { d, h: hrs, m: mins } = untilParts(at, now);
        if (d) return t('film.leftD', { d, h: hrs });
        if (hrs) return t('film.leftH', { h: hrs, m: mins });
        return t('film.leftM', { m: Math.max(1, mins) });
    }

    /** Kaona Video on the film night (the player's Vidéo mode); the music pauses. Kaona Music alone: said so. */
    function watchFilm(tmdbId, sid) {
        const route = filmRoute(tmdbId, sid);
        if (!route) return false;
        let ok = false;
        try {
            const kp = window.parent !== window ? window.parent.kaonaPlayer : null;
            ok = !!(kp && typeof kp.openIn === 'function' && kp.openIn('video', route));
        } catch { ok = false; }
        if (!ok) { say(t('film.needPlayer')); return false; }
        try { const p = getPlayer(); if (p && p.state().playing) p.pause(); } catch { /* nothing plays */ }
        return true;
    }

    async function answerFilm(inv, yes, name) {
        try {
            await kaona.duoAnswer(inv.session, yes);
            if (yes) say(t('film.accepted', { name }));
        } catch (e) { say(e && (e.status === 409 || e.status === 404) ? t('film.over') : t('film.failed', { msg: errMsg(e) })); }
        tickFilms();
    }
    async function cancelFilm(inv) {
        try { await kaona.duoEnd(inv.session); } catch { /* ended already */ }
        tickFilms();
    }

    function filmBubble(inv, m, person, { close = () => {} } = {}) {
        const name = nameOf(person);
        const box = h('div', { class: 'sb-invite sb-film' });
        const who = m.mine ? t('film.inviteMine', { name }) : t('film.inviteFrom', { name });
        const draw = (s, look, note, btns) => {
            const film = (s && s.film) || {};
            const src = posterUrl(film.posterPath);
            const pic = h('span', { class: 'sb-film__poster' }, lineSvg(LINE_B.film, 22));
            if (src) {
                const img = h('img', { src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
                img.addEventListener('error', () => img.remove(), { once: true });
                pic.append(img);
            }
            const startAt = (s && s.startAt) || inv.startAt;
            box.classList.toggle('is-ended', look === 'ended' || look === 'declined');
            box.replaceChildren(pic,
                h('span', { class: 'sb-invite__txt' },
                    h('small', null, t('film.kicker')),
                    h('b', null, film.title || inv.title),
                    h('span', { class: 'sb-film__when', hidden: !startAt }, startAt ? whenText(startAt) : ''),
                    h('span', { class: 'sb-invite__note' }, who),
                    h('span', { class: 'sb-invite__note sb-film__state', hidden: !note }, note)),
                h('span', { class: 'sb-invite__btns' }, ...btns));
        };
        box._paint = async () => {
            const list = await sessions();
            const now = Date.now();
            const s = list.find((x) => x.id === inv.session) || null;
            const look = filmLook(inv, { mine: !!m.mine, sessions: list, now });
            const other = s ? otherOf(s) : null;
            const btns = [];
            let note = '';
            if (look === 'answer') {
                btns.push(h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: () => answerFilm(inv, false, name) }, t('film.no')),
                    h('button', { type: 'button', class: 'sb-btn', onclick: () => answerFilm(inv, true, name) }, t('film.yes')));
            } else if (look === 'waiting') {
                note = t('duo.waiting');
                btns.push(h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: () => cancelFilm(inv) }, t('duo.cancel')));
            } else if (look === 'scheduled') {
                note = t('film.planned', { left: leftText(s.startAt, now) });
                btns.push(h('button', { type: 'button', class: 'sb-btn sb-btn--ghost', onclick: () => cancelFilm(inv) }, t('duo.cancel')));
            } else if (look === 'join') {
                note = s.state === 'live' ? t('duo.live') : (other && other.ready ? t('film.readyOther', { name: nameOf(other) || name }) : '');
                btns.push(h('button', { type: 'button', class: 'sb-btn', onclick: () => { if (watchFilm((s.film && s.film.tmdbId) || inv.tmdbId, inv.session)) close(); } }, t('duo.join')));
            } else if (look === 'declined') note = m.mine ? t('film.declinedBy', { name }) : t('film.declinedMe');
            else note = t('duo.ended');
            // His Jellyfin has not the film (said by Kaona Video): told before anything else.
            if ((look === 'scheduled' || look === 'join') && other && other.hasFilm === false) note = t('film.noFilm', { name: nameOf(other) || name });
            draw(s, look, note, btns);
        };
        draw(null, '', '', []);
        bubbles.add(box);
        box._paint();
        return box;
    }

    function tellFilm(s, now) {
        const name = nameOf(otherOf(s));
        const heading = t('film.with', { name });
        const body = now < s.startAt ? t('film.startsIn', { title: s.film.title, left: leftText(s.startAt, now) }) : t('film.startsNow', { title: s.film.title });
        say(heading + ' · ' + body);
        // The system's own through the app (platform.notify, desktop), else the web's when allowed.
        (async () => {
            let shown = false;
            if (typeof notify === 'function') shown = (await Promise.resolve(notify({ title: heading, body })).catch(() => false)) === true;
            try { if (!shown && typeof Notification === 'function' && Notification.permission === 'granted') new Notification(heading, { body, silent: true }); } catch { /* not here */ }
        })();
    }

    function paintFilmPill(s) {
        if (!s) { if (filmPill) filmPill.hidden = true; return; }
        if (!filmPill) {
            filmPill = h('div', { class: 'sb-pill sb-filmpill', role: 'status' });
            document.body.append(filmPill);
            window.addEventListener('resize', place);
        }
        const name = nameOf(otherOf(s));
        filmPill.replaceChildren(
            h('span', { class: 'sb-filmpill__ico' }, lineSvg(LINE_B.film, 16)),
            h('span', { class: 'sb-pill__txt is-live' }, t('film.with', { name }) + ' · ' + s.film.title),
            h('button', { type: 'button', class: 'sb-btn sb-pill__leave', onclick: () => watchFilm(s.film.tmdbId, s.id) }, t('duo.join')),
            h('button', { type: 'button', class: 'sb-filmpill__x', 'aria-label': t('film.hide'), title: t('film.hide'), onclick: () => { hiddenFilms.add(s.id); filmPill.hidden = true; place(); } }, lineSvg(LINE_B.close, 14)));
        filmPill.hidden = false;
    }

    // Every minute and when the app comes back: the reminders (once each), the pill, the bubbles' countdowns.
    let filmBusy = false;
    async function tickFilms() {
        if (filmBusy) return;
        if (!real()) { paintFilmPill(null); place(); return; }
        filmBusy = true;
        try {
            sessionsAt = 0;
            const list = await sessions();
            const now = Date.now();
            const told = readTold();
            const { remind, pill: next } = filmReminders(list, now, { told: Object.keys(told), hidden: [...hiddenFilms] });
            for (const s of remind) { told[s.id] = s.startAt; tellFilm(s, now); }
            writeTold(told);
            paintFilmPill(next);
            place();
            repaintBubbles();
        } finally { filmBusy = false; }
    }
    setInterval(tickFilms, 60000);
    setTimeout(tickFilms, 5000);
    window.addEventListener('focus', () => { tickFilms(); });

    api = { threadButtons, inviteBubble, engine, close: () => engine.leave() };
    return api;
}
