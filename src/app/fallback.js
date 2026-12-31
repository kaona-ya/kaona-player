// The player's side of the fallback. When the player reports that a track
// would not play (no stream: a SoundCloud preview or a blocked track; or the
// stream failed: server down, file gone, YouTube refusing the video), this
// asks the library for something else to stand for it and plays that in its
// place, at once. The library remembers the choice; this says it in a toast,
// and the bar shows « lu depuis … » (onBarPaint in host-common.js).
//
// The player module is not changed for this: it only gets its track again,
// through its own queue (playNext + next), and the library now answers for
// that id with the alternative's stream.

import { t as tr, onLangChange } from './i18n.js';
import { spotifyLinkText } from './spotify-brand.js';
import { playsOffline, nextOnDevice } from './offline-next.js';

export function createFallback({ library, toast, getPlayer, chooseFor = null, openUrl = null, radioOf = null, cutWaits = [1500, 6000], skipMs = 400 }) {
    let wantPlay = false;          // the last play/pause intent the player reported
    const busy = new Set();        // ids being resolved
    const attempts = new Map();    // id -> [timestamps], against loops
    let announced = '';            // `${id}|${via.id}` already said in a toast
    let skips = [];                // when songs were skipped for not playing, since the last one that played
    // Songs failing one after another. A quota reached (Spotify's or SoundCloud's pause) no longer stops
    // the playback (Lucas, 26 Nov.: « Suivant doit toujours enchaîner »): those sources are not asked
    // while paused, the next song plays from another one, or is skipped too. Only a long string of
    // songs that play nowhere stops it (MAX_SKIPS in a minute), and the network gone (offline) at once,
    // as before: each song would ask its source again.
    const MAX_SKIPS = 15;
    let skipTimer = 0;
    const offlineNow = () => !!library.offlineNow || (typeof navigator !== 'undefined' && navigator.onLine === false);
    function mayskip() {
        const now = Date.now();
        skips = skips.filter((t) => now - t < 60000);
        if ((offlineNow() && skips.length >= 2) || skips.length >= MAX_SKIPS) { skips = []; return false; }
        skips.push(now);
        return true;
    }
    // Offline, a song that is not on the device: on to the next one that is (offline-next.js), or stopped there
    // when there is none. Said once, until a song has played with the network back.
    let offlineSaid = false;
    const cannotPlay = (id) => !!id && !!library.offlineNow && !String(id).startsWith('radio:') && !playsOffline(library, id);
    let loaded = '';               // the last song the player set, and the one before it
    let from = '';
    function passOffline(id) {
        const p = getPlayer();
        const st = p && p.state();
        // `transport`: another app plays it (Spotify, from what it keeps itself), the player only follows.
        if (!st || st.track !== id || st.transport || !cannotPlay(id)) return false;
        letGo();
        // Come back to (« Précédent »): further back, or it would return at once to the song just left.
        if (from && from !== id && ((p.queue() || {}).next || [])[0] === from) {
            p.prev();
            if (p.state().track !== id) return true;
        }
        if (!nextOnDevice(library, p)) { p.pause(); offlineSaid = false; }
        if (!offlineSaid) toast(tr('discover2.offline'), 5000);
        offlineSaid = true;
        return true;
    }

    // A quota's pause said once (its message holds when it ends), not at every song.
    let quotaSaid = '';
    const isQuota = (data, err) => !!(err && err.quota) || /quota|limite de cet appareil/i.test(String((data && data.message) || ''));

    const titleOf = (id) => {
        const t = library.getTrackSync(id);
        return t ? tr('fallback.quoted', { title: t.title }) : tr('fallback.thisSong');
    };

    // The track again, now resolved to its alternative. Through the queue, so
    // the context and the position in it stay as they were.
    let restarting = false;
    function restart(id) {
        const p = getPlayer();
        if (!p) return;
        letGo();
        restarting = true;
        try { p.playNext([id]); p.next(); } finally { restarting = false; }
    }

    // ----- A server's song cut while it played ---------------------------------
    // (the network, a server that restarts): the same song again, where it was, after a moment. While it is
    // held, the player takes its clock from here (transport(), host-common.js): « playing, loading » at the
    // place kept, and every pause and play asked for is heard, whoever asks (the button, a headset, the sleep
    // timer, another device).
    let held = null;               // { id, at, duration, paused, timer, go, done }
    const cuts = new Map();        // id -> { n, at }: the cuts since the song last went forward
    const FORWARD_S = 10;          // it did when it played that much further than the last cut
    function letGo() {
        if (!held) return;
        clearTimeout(held.timer);
        const { done } = held;
        held = null;
        done();
    }
    function hold(id, st, paused) {
        letGo();
        held = { id, at: Number(st && st.time) || 0, duration: Number(st && st.duration) || 0, paused, timer: 0, go: null, done: () => {} };
        return held;
    }
    // Only while the player is still on that song.
    function heldNow() {
        const p = held && getPlayer();
        const now = p && typeof p.queue === 'function' ? p.queue().now : undefined;
        if (now !== undefined && now !== held.id) letGo();
        return held;
    }
    function goOn(h) {
        if (held !== h) return;
        if (getPlayer().state().track !== h.id) { letGo(); return; } // something else was asked for meanwhile
        const counted = cuts.get(h.id);
        if (counted) counted.at = h.at;
        restart(h.id);
        const p = getPlayer();
        if (h.at > 0 && p && typeof p.seek === 'function' && p.state().track === h.id) p.seek(h.at);
    }
    // The player's clock while a song is held; null the rest of the time.
    function transport() {
        const h = heldNow();
        if (!h) return null;
        return {
            time: () => h.at,
            trackTime: () => h.at,
            duration: () => h.duration,
            paused: () => h.paused,
            loading: () => !h.paused,
            // At once, the wait is not finished first.
            play() { h.paused = false; if (h.go) h.go(); },
            pause() { h.paused = true; clearTimeout(h.timer); h.done(); },
            seek(s) { h.at = Math.max(0, Number(s) || 0); },
        };
    }
    // The player sets a source: nothing is held any more, and a song started by anyone else but this module
    // starts its count again.
    function onLoad(id) {
        letGo();
        if (!restarting) cuts.delete(id);
        // Once the player is done setting it, and only if it is to play (a list put back paused stays as it is).
        from = loaded;
        loaded = id;
        if (cannotPlay(id)) queueMicrotask(() => { const p = getPlayer(); if (p && p.state().playing) passOffline(id); });
    }

    // What the page's <audio> says of the song: could it go back to this place (a stream converted on the way has
    // no known length, it would start again from zero), null when it does not know; how long it really played.
    function canGoBack(p, at) {
        const a = p._audio;
        if (!a || !(a.readyState >= 1)) return null;
        if (a.duration === Infinity) return false;
        const s = a.seekable;
        if (!s || typeof s.end !== 'function') return null;
        try { return s.length > 0 && s.end(s.length - 1) >= at - 1; } catch { return null; }
    }
    function heard(p) {
        const r = p._audio && p._audio.played;
        if (!r || typeof r.end !== 'function') return Infinity;
        let sum = 0;
        try { for (let i = 0; i < r.length; i++) sum += r.end(i) - r.start(i); } catch { return Infinity; }
        return sum;
    }

    // Twice (cutWaits) without the song going forward, then another source is looked for (null).
    function resumeCut(id, st, p) {
        const at = Number(st.time) || 0;
        const last = cuts.get(id);
        const n = last && !(at - last.at >= FORWARD_S && heard(p) >= FORWARD_S) ? last.n : 0;
        if (cutWaits[n] === undefined || canGoBack(p, at) === false) return null;
        cuts.set(id, { n: n + 1, at });
        const h = hold(id, st, false);
        h.go = () => goOn(h);
        return new Promise((done) => {
            h.done = done;
            h.timer = setTimeout(() => goOn(h), cutWaits[n]);
        });
    }

    function tooMany(id) {
        const now = Date.now();
        const list = (attempts.get(id) || []).filter((t) => now - t < 30000);
        list.push(now);
        attempts.set(id, list);
        return list.length > 4;
    }

    async function onError(data) {
        const id = data && data.trackId;
        const p = getPlayer();
        if (!id || !p) return;
        // `wanted`: the Spotify app's module paused the player itself to hand it the song.
        const wanted = data.reason === 'no-source' || wantPlay || !!data.wanted;
        // The player skips a failed track 350 ms later if it was playing;
        // pausing here keeps it on the track while the search runs.
        // An error of the song before (a quick switch) must not pause the one now playing.
        const now = typeof p.state === 'function' ? p.state() : null;
        if (now && now.track && now.track !== id) return;
        if (wanted && passOffline(id)) return;
        const cut = library.getTrackSync(id);
        const served = data.reason === 'unavailable' && !!now && !!cut && !!cut.serverId && !cut.service && !(data.track && data.track.via);
        if (data.reason !== 'no-source') p.pause();
        // A live radio has no other source and nothing to skip to: said, with the way to its own site.
        if (String(id).startsWith('radio:')) {
            const radio = (radioOf && radioOf(id)) || { name: tr('live.title'), site: '' };
            if (radio.retired) { toast([radio.name, tr('live.gone')].join(' · '), 8000); return; }
            const action = radio.site && openUrl ? { label: tr('live.openSite'), onclick: () => openUrl(radio.site) } : undefined;
            toast(tr('live.unplayable', { name: radio.name }), 8000, action);
            return;
        }
        // Paused while it was still waiting for its server: it stays so, « Lire » asks for it again there.
        if (served && !wanted) { const h = hold(id, now, true); h.go = () => goOn(h); return; }
        const resuming = served && (Number(now.time) || 0) >= 2 && !offlineNow() && !busy.has(id) ? resumeCut(id, now, p) : null;
        if (resuming) { await resuming; return; }
        // Looked for elsewhere: held too, so that a pause asked for meanwhile is heard.
        const h = served && !busy.has(id) ? hold(id, now, false) : null;
        try { await lookElsewhere({ data, id, p, h, wanted }); } finally {
            // Nowhere, and nothing after it: the song stays there, paused; « Lire » asks for it again.
            if (h && held === h && !h.go) { h.go = () => goOn(h); p.pause(); }
        }
    }

    async function lookElsewhere({ data, id, p, h, wanted }) {
        const asked = () => wanted && !(h && h.paused);
        // What failed is the alternative when one stood for the track. Not when a quota's pause is why
        // (Spotify asked nothing): that song plays again once the pause is over.
        const via = data.track && data.track.via;
        const paused = data.reason === 'spotify' && isQuota(data, null);
        if (!paused) {
            if (via) library.markFailed(via.id);
            else if (data.reason !== 'no-source') library.markFailed(id);
        }
        // A Spotify song only Spotify may play (strict account): the button that leads back to it, not another source.
        const sp = typeof library.spotifyOnlyLink === 'function' ? library.spotifyOnlyLink(id) : '';
        if (sp && !paused) {
            // Without Premium the songs after it would be refused too: it stops there and says why.
            const premium = !!library.spotifyNeedsPremium;
            toast(tr(premium ? 'spotifyEngine.premium' : 'library.unplayable.spotifyHere'), 6500, { label: spotifyLinkText({ how: 'open' }), onclick: () => { if (typeof openUrl === 'function') openUrl(sp); } });
            if (premium) p.pause(); else skipOn(id, asked(), p);
            return;
        }
        if (busy.has(id)) return;
        if (tooMany(id)) { toast(tr('fallback.nowhere', { title: titleOf(id) })); skipOn(id, asked(), p); return; }
        // The pause said once: the songs after it play on, or are skipped, without a word.
        let why = data.message ? `${data.message}. ` : '';
        let quiet = false;
        if (paused) { if (quotaSaid === data.message) { why = ''; quiet = true; } else quotaSaid = data.message; }
        // The copy that stood for the track failed, and the track itself
        // plays: back to it.
        const own = library.getTrackSync(id);
        if (via && own && library.isPlayable(own) && !library.activeAlternative(own)) {
            toast(tr('fallback.backToSource', { why, title: titleOf(id) }), 4500);
            if (wanted || data.reason === 'youtube') restart(id);
            return;
        }
        busy.add(id);
        try {
            // Spotify is starting: its song waits for it a moment rather than leave for another source.
            if (!via && data.reason === 'no-source' && typeof library.spotifySoon === 'function' && await library.spotifySoon(id)) {
                if (p.state().track === id) { if (h && h.paused) h.go = () => restart(id); else restart(id); }
                return;
            }
            let alt = null;
            let err = null;
            try { alt = await library.resolveFallback(id); } catch (e) { err = e; }
            if (p.state().track !== id) return; // the user moved on meanwhile
            // Played from elsewhere: the pause said once all the same (its end time), the source in the bar.
            if (alt) {
                if (paused && !quiet) toast(data.message, 4500);
                if (h && h.paused) h.go = () => restart(id); // paused meanwhile: it waits there for « Lire »
                else restart(id);
                return;
            }
            // Nothing else: a preview plays as a preview (it has a stream now
            // that the search ran), anything else is skipped.
            const again = library.playerTrackSync(id);
            if (data.reason === 'no-source' && again && (again.streamUrl || again.previewUrl)) {
                toast(tr('fallback.preview', { title: titleOf(id) }), 4000);
                restart(id);
                return;
            }
            const quota = paused || isQuota(null, err);
            if (quota && err && err.message && quotaSaid === err.message) quiet = true;
            else if (quota && err && err.message) quotaSaid = err.message;
            if (!quiet) {
                toast(err
                    ? tr('fallback.noOtherYoutube', { why, title: titleOf(id), msg: err.message || err })
                    : tr('fallback.noOther', { why, title: titleOf(id) }), 4500);
            }
            skipOn(id, asked(), p);
        } finally {
            busy.delete(id);
        }
    }
    // Like the player's own skip: on to the next track, if there is one (next() would wrap a one-track
    // list onto the same track). Stopped only by a long string of songs that play nowhere (mayskip).
    function skipOn(id, wanted, p) {
        const q = p.queue();
        const upcoming = (q.queue && q.queue[0]) || (q.next && q.next[0]);
        if (!wanted || !upcoming || upcoming === id) return;
        if (mayskip()) {
            // One or two at once; a string of them, at a pace the eye can follow, and « Pause » stops it.
            if (skips.length <= 2) { p.next(); return; }
            clearTimeout(skipTimer);
            skipTimer = setTimeout(() => {
                const now = typeof p.state === 'function' ? p.state() : null;
                if (now && now.track && now.track !== id) return;
                p.next();
            }, skipMs);
        } else { p.pause(); toast(tr('fallback.stoppedSeveral'), 6000); }
    }

    function onEvent(type, data) {
        if (type === 'play') { wantPlay = true; if (data) passOffline(data.trackId); }
        else if (type === 'pause') { wantPlay = false; clearTimeout(skipTimer); }
        else if (type === 'error') onError(data).catch((e) => console.warn('[fallback]', e));
    }

    // Said once per track and alternative, when it starts to play.
    function onState(st) {
        // A song that plays: the string of skipped ones is over.
        // (A song without a source keeps the time of the one before it: it does not count.)
        if (st && st.playing && !st.loading && !st.unavailable && (Number(st.time) || 0) >= 2) { skips = []; if (!library.offlineNow) offlineSaid = false; }
        const via = st && st.trackData && st.trackData.via;
        if (!via || !st.playing) return;
        const key = `${st.track}|${via.id}`;
        if (key === announced) return;
        announced = key;
        // Listening along with a friend: no « lu depuis » pill (Lucas, 20 Nov.).
        if (st.ctx && String(st.ctx.key || '').startsWith('friends:')) return;
        toast(tr('fallback.playingFrom', { title: titleOf(st.track), source: via.label }), 3500);
        if (typeof window !== 'undefined' && window.kaona && typeof window.kaona.log === 'function') window.kaona.log(`repli : ${titleOf(st.track)} lu depuis ${via.label} (${via.kind || ''})`);
    }

    // The bar's source, under the title: the name of where it plays from
    // (« Jellyfin »), plain, no pill. Built once, updated at every paint of
    // the bar; a click opens « Remplacer par… ».
    let pill = null;
    let lastPaint = null;
    onLangChange(() => { if (pill && lastPaint) onBarPaint(lastPaint); });
    function onBarPaint(st) {
        lastPaint = st;
        const holder = document.querySelector('.mp-bar .mu-np__txt');
        if (!holder) return;
        if (!pill || !holder.contains(pill)) {
            pill = document.createElement('button');
            pill.type = 'button';
            pill.className = 'k-via';
            pill.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const cur = getPlayer() && getPlayer().state().track;
                if (cur && chooseFor) chooseFor(cur);
            });
            holder.append(pill);
        }
        const via = st && st.trackData && st.trackData.via;
        pill.hidden = !via;
        if (via) {
            const text = via.label;
            if (pill.textContent !== text) pill.textContent = text;
            pill.title = tr('fallback.pillTitle', { source: via.label, title: `${via.title}${via.artist ? ' · ' + via.artist : ''}` });
            pill.classList.toggle('k-via--yt', via.kind === 'youtube');
        }
    }

    return { onEvent, onState, onBarPaint, restart, onError, transport, onLoad };
}
