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

export function createFallback({ library, toast, getPlayer, chooseFor = null }) {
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
    const offlineNow = () => !!library.offlineNow || (typeof navigator !== 'undefined' && navigator.onLine === false);
    function mayskip() {
        const now = Date.now();
        skips = skips.filter((t) => now - t < 60000);
        if ((offlineNow() && skips.length >= 2) || skips.length >= MAX_SKIPS) { skips = []; return false; }
        skips.push(now);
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
    function restart(id) {
        const p = getPlayer();
        if (!p) return;
        p.playNext([id]);
        p.next();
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
        const wanted = data.reason === 'no-source' || wantPlay;
        // The player skips a failed track 350 ms later if it was playing;
        // pausing here keeps it on the track while the search runs.
        // An error of the song before (a quick switch) must not pause the one now playing.
        const now = typeof p.state === 'function' ? p.state() : null;
        if (now && now.track && now.track !== id) return;
        if (data.reason !== 'no-source') p.pause();
        // What failed is the alternative when one stood for the track. Not when a quota's pause is why
        // (Spotify asked nothing): that song plays again once the pause is over.
        const via = data.track && data.track.via;
        const paused = data.reason === 'spotify' && isQuota(data, null);
        if (!paused) {
            if (via) library.markFailed(via.id);
            else if (data.reason !== 'no-source') library.markFailed(id);
        }
        if (busy.has(id)) return;
        if (tooMany(id)) { toast(tr('fallback.nowhere', { title: titleOf(id) })); skipOn(id, wanted, p); return; }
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
            let alt = null;
            let err = null;
            try { alt = await library.resolveFallback(id); } catch (e) { err = e; }
            if (p.state().track !== id) return; // the user moved on meanwhile
            // Played from elsewhere: the pause said once all the same (its end time), the source in the bar.
            if (alt) { if (paused && !quiet) toast(data.message, 4500); restart(id); return; }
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
            skipOn(id, wanted, p);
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
        if (mayskip()) p.next();
        else { p.pause(); toast(tr('fallback.stoppedSeveral'), 6000); }
    }

    function onEvent(type, data) {
        if (type === 'play') wantPlay = true;
        else if (type === 'pause') wantPlay = false;
        else if (type === 'error') onError(data).catch((e) => console.warn('[fallback]', e));
    }

    // Said once per track and alternative, when it starts to play.
    function onState(st) {
        // A song that plays: the string of skipped ones is over.
        if (st && st.playing && (Number(st.time) || 0) >= 2 && skips.length) skips = [];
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

    return { onEvent, onState, onBarPaint, restart, onError };
}
