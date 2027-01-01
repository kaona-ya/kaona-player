// YouTube's official embedded player, for the fallback (see src/sources/youtube.js).
//
// The video plays in YouTube's own iframe (youtube-nocookie.com), always
// visible and at least 200 × 200 px: in a corner while the user browses, large
// over the « en cours » screen. It is never hidden while it plays, never
// turned into sound alone; closing it pauses it. Its title, channel and a
// « Voir sur YouTube » link sit under it.
//
// The bar of Kaona drives it. The player of uppwind-music-player plays a
// silent clock as long as the video (silent-clock.js); this dock keeps the
// video and the clock together: play, pause, seek and volume of the bar go to
// the video, a pause or a seek made in the video comes back to the clock, the
// clock waits while the video buffers, and the end of the video ends the
// clock, so the player moves to the next track by itself.
//
// The commands are those of the IFrame Player API (playVideo, pauseVideo,
// seekTo, setVolume, mute, unMute, loadVideoById, cueVideoById), sent as the
// API's own postMessage protocol to the iframe opened with enablejsapi=1.
// YouTube's www-widgetapi.js script is not loaded on purpose: in the desktop
// app, any script of the page can reach Tauri's IPC (files, HTTP from Rust),
// and a third-party script has no business there.
//
// In the apps, the iframe is the relay page of the web version
// (YOUTUBE_RELAY_URL), which frames the player: YouTube refuses a page
// without an http(s) address (error 153). Same messages, through the relay.

import { h } from './dom.js';
import { YOUTUBE_EMBED_ORIGIN, youtubeRelayOrigin, youtubeRelayUrl } from '../sources/youtube.js';
import { t, onLangChange } from './i18n.js';

const S = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
const ERRORS = () => ({
    2: t('youtubeDock.error.2'),
    5: t('youtubeDock.error.5'),
    100: t('youtubeDock.error.100'),
    101: t('youtubeDock.error.embedRefused'),
    150: t('youtubeDock.error.embedRefused'),
    153: t('youtubeDock.error.153'),
});

export function createYouTubeDock({ platform = {}, toast = () => {}, onFail = () => {} } = {}) {
    let player = null;
    let audio = null;            // the player's <audio>, playing the silent clock
    let dock = null;
    let frame = null;
    let els = {};
    let cur = null;              // { trackId, videoId, title, channel, url }
    let ready = false;
    let ytState = S.UNSTARTED;
    let ytTime = 0;
    let ytDuration = 0;
    let listenTimer = 0;
    let tickTimer = 0;
    let hold = false;            // the clock paused by us while the video buffers
    let ending = false;          // the video ended: the clock runs out on its own
    let dismissed = false;       // closed by the user (and paused)
    let loadedAt = 0;
    let ignoreSeek = null;       // { at, to }: our own seeks of the clock
    let sentSeek = null;         // { at, to }: the last one sent
    let userSeek = null;         // { at, to }: a seek of the user, sent to the video, not reached yet
    let iosNoted = false;

    const ios = () => /iPhone|iPad|iPod/i.test((typeof navigator !== 'undefined' && navigator.userAgent) || '') || platform.os === 'ios';
    const origin = () => (typeof location !== 'undefined' && /^https?:/.test(location.origin) ? location.origin : '');
    const relay = platform.kind === 'tauri';
    const frameOrigin = relay ? youtubeRelayOrigin() : YOUTUBE_EMBED_ORIGIN;

    function build() {
        if (dock) return;
        frame = h('iframe', {
            class: 'ytdock__iframe',
            allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
            allowfullscreen: true,
            // YouTube wants to know the embedding page (error 153 otherwise).
            referrerpolicy: 'strict-origin-when-cross-origin',
        });
        frame.addEventListener('load', startListening);
        els.title = h('div', { class: 'ytdock__t' });
        els.channel = h('span', { class: 'ytdock__c' });
        els.link = h('a', { class: 'ytdock__link', href: '#', target: '_blank', rel: 'noopener noreferrer' });
        els.hint = h('div', { class: 'ytdock__hint', hidden: true });
        els.note = ios() ? h('div', { class: 'ytdock__note' }) : null;
        els.close = h('button', { class: 'ytdock__close', type: 'button', onclick: dismiss }, '×');
        dock = h('div', { class: 'ytdock', role: 'region', hidden: true },
            h('div', { class: 'ytdock__frame' }, frame),
            h('div', { class: 'ytdock__info' },
                h('span', { class: 'ytdock__badge' }, 'YouTube'),
                els.title,
                h('div', { class: 'ytdock__meta' }, els.channel, ' · ', els.link),
                els.hint,
                els.note),
            els.close);
        label();
        onLangChange(label);
        document.body.append(dock);
        window.addEventListener('message', onMessage);
    }

    // The dock outlives the pages: its texts follow the language.
    function label() {
        frame.title = t('youtubeDock.player');
        dock.setAttribute('aria-label', t('youtubeDock.player'));
        els.link.textContent = t('youtubeDock.watchOn');
        els.hint.textContent = t('youtubeDock.tapToPlay');
        if (els.note) els.note.textContent = t('youtubeDock.iosNote');
        els.close.setAttribute('aria-label', t('youtubeDock.closeLabel'));
        els.close.title = t('youtubeDock.closeTitle');
    }

    // ----- The IFrame API's messages ---------------------------------------

    function send(msg) {
        if (frame && frame.contentWindow) {
            try { frame.contentWindow.postMessage(JSON.stringify({ ...msg, id: 1, channel: 'widget' }), frameOrigin); } catch { /* frame gone */ }
        }
    }
    const command = (func, args = []) => send({ event: 'command', func, args });

    function startListening() {
        clearInterval(listenTimer);
        if (!cur) return;
        // Like the official script: "listening" until the player answers.
        send({ event: 'listening' });
        const timer = setInterval(() => send({ event: 'listening' }), 250);
        listenTimer = timer;
        setTimeout(() => clearInterval(timer), 15000);
    }

    function onMessage(e) {
        if (!frame || e.source !== frame.contentWindow) return;
        if (relay ? !youtubeRelayOrigin() || e.origin !== youtubeRelayOrigin() : e.origin !== YOUTUBE_EMBED_ORIGIN && e.origin !== 'https://www.youtube.com') return;
        let d = e.data;
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
        if (!d || typeof d !== 'object' || !d.event) return;
        clearInterval(listenTimer);
        if (d.event === 'onReady') {
            ready = true;
            command('addEventListener', ['onStateChange']);
            command('addEventListener', ['onError']);
            applyVolume();
            follow();
        } else if (d.event === 'initialDelivery' || d.event === 'infoDelivery') {
            const info = d.info || {};
            // Right after a seek of the user, YouTube still tells the old time for a moment: kept out, or
            // the clock went back there (Lucas, 17 Nov.: « impossible de skip plus loin dans le morceau »).
            const sought = userSeek && Date.now() - userSeek.at < 6000;
            if (typeof info.currentTime === 'number' && (!sought || Math.abs(info.currentTime - userSeek.to) < 2)) {
                ytTime = info.currentTime;
                if (sought) userSeek = null;
            }
            if (typeof info.duration === 'number') ytDuration = info.duration;
            if (typeof info.playerState === 'number') onYtState(info.playerState);
        } else if (d.event === 'onStateChange') {
            onYtState(Number(d.info));
        } else if (d.event === 'onError') {
            onYtError(Number(d.info));
        }
    }

    // ----- Video → clock ----------------------------------------------------

    function onYtState(state) {
        if (state === ytState) return;
        const before = ytState;
        ytState = state;
        if (!cur || !audio || !player) return;
        if (state === S.PLAYING) {
            ending = false; // played again (repeat one, a seek back)
            if (els.hint) els.hint.hidden = true;
            if (hold) { hold = false; clockPlay(); } else if (audio.paused) player.play(); // played from the video itself
        } else if (state === S.PAUSED) {
            if (!audio.paused && !hold) player.pause(); // paused in the video (or by the system)
        } else if (state === S.ENDED) {
            hold = false;
            ending = true;
            // The end of the video ends the clock; the player then goes on.
            if (Number.isFinite(audio.duration) && audio.duration > 0) {
                clockSeek(Math.max(0, audio.duration - 0.05));
                if (audio.paused) clockPlay();
            }
        } else if (state === S.BUFFERING && before === S.PLAYING) {
            if (!audio.paused) { hold = true; clockPause(); }
        }
    }

    function onYtError(code) {
        const what = ERRORS()[code] || t('youtubeDock.error.other', { code });
        const id = cur && cur.trackId;
        // The fallback says it, with what it does next.
        if (id) onFail({ trackId: id, code, message: what });
        else toast(t('youtubeDock.error.toast', { what }), 4000);
    }

    // The clock moved by us: not a seek of the user.
    function clockSeek(t) {
        ignoreSeek = { at: Date.now(), to: t };
        try { audio.currentTime = t; } catch { /* not seekable yet */ }
    }
    function clockPause() { try { audio.pause(); } catch { /* ignore */ } }
    function clockPlay() { const p = audio.play(); if (p && p.catch) p.catch(() => {}); }

    // ----- Clock → video ----------------------------------------------------

    function setAudio(a) {
        if (!a || a === audio) return;
        audio = a;
        audio.addEventListener('seeking', () => {
            if (!cur || !ready) return;
            const ig = ignoreSeek;
            if (ig && Date.now() - ig.at < 1500 && Math.abs(audio.currentTime - ig.to) < 0.5) { ignoreSeek = null; return; }
            // One click on the bar moves it twice, to the same place: sent once, or its first instant is heard again.
            if (sentSeek && Date.now() - sentSeek.at < 300 && Math.abs(audio.currentTime - sentSeek.to) < 0.3) return;
            sentSeek = { at: Date.now(), to: audio.currentTime };
            command('seekTo', [audio.currentTime, true]);
            ytTime = audio.currentTime;
            userSeek = { at: Date.now(), to: audio.currentTime };
        });
        audio.addEventListener('volumechange', applyVolume);
    }

    function applyVolume() {
        if (!audio || !ready) return;
        const v = audio.muted ? 0 : audio.volume;
        command('setVolume', [Math.round(v * 100)]);
        command(v === 0 ? 'mute' : 'unMute');
    }

    function embedUrl(videoId, start, autoplay) {
        if (relay) {
            // No relay set up in this build: nothing to frame.
            if (!youtubeRelayUrl()) return 'about:blank';
            const r = new URLSearchParams({ v: videoId, autoplay: autoplay ? '1' : '0' });
            if (start > 1) r.set('start', String(Math.floor(start)));
            return `${youtubeRelayUrl()}?${r}`;
        }
        const q = new URLSearchParams({ enablejsapi: '1', playsinline: '1', rel: '0', iv_load_policy: '3', autoplay: autoplay ? '1' : '0' });
        if (start > 1) q.set('start', String(Math.floor(start)));
        if (origin()) { q.set('origin', origin()); q.set('widget_referrer', origin()); }
        return `${YOUTUBE_EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}?${q}`;
    }

    function load(yt, st) {
        build();
        const same = cur && cur.videoId === yt.videoId && cur.trackId === st.track;
        cur = { trackId: st.track, ...yt };
        els.title.textContent = yt.title || '';
        els.channel.textContent = yt.channel || '';
        els.link.href = yt.url || `https://www.youtube.com/watch?v=${encodeURIComponent(yt.videoId)}`;
        if (same) return;
        hold = false;
        ending = false;
        loadedAt = Date.now();
        ytTime = st.time || 0;
        if (ready) {
            command(st.playing ? 'loadVideoById' : 'cueVideoById', [yt.videoId, st.time || 0]);
            ytState = S.UNSTARTED;
        } else {
            ytState = S.UNSTARTED;
            frame.src = embedUrl(yt.videoId, st.time || 0, st.playing);
        }
        if (ios() && !iosNoted) { iosNoted = true; toast(t('youtubeDock.iosNote'), 5000); }
    }

    function unload() {
        if (!cur) return;
        cur = null;
        hold = false;
        clearInterval(tickTimer);
        tickTimer = 0;
        if (ready) command('stopVideo');
        if (dock) dock.hidden = true;
    }

    function dismiss() {
        dismissed = true;
        if (player) player.pause();
        command('pauseVideo');
        if (dock) dock.hidden = true;
    }

    // ----- Following the player ---------------------------------------------

    function follow() {
        if (!player) return;
        const st = player.state();
        const yt = st.trackData && st.trackData.youtube;
        if (!yt || !st.track) { unload(); return; }
        if (!cur || cur.videoId !== yt.videoId || cur.trackId !== st.track) load(yt, st);
        if (!tickTimer) tickTimer = setInterval(tick, 250);
        if (st.playing) dismissed = false;
        dock.hidden = dismissed;
        if (!ready) return;
        // `hold`: the player wants to play and the clock waits for the video.
        if (st.playing || hold) {
            if (ytState !== S.PLAYING && ytState !== S.BUFFERING) command('playVideo');
        } else if (!hold && (ytState === S.PLAYING || ytState === S.BUFFERING)) {
            command('pauseVideo');
        }
    }

    // In a corner while browsing; on the « en cours » screen, in place of the
    // cover (its controls stay free), never under 200 × 200 px.
    let placed = '';
    function place() {
        const art = document.querySelector('.mp-npfs.is-on .npfs__art');
        const r = art ? art.getBoundingClientRect() : null;
        const frameBox = dock.querySelector('.ytdock__frame');
        if (r && r.width >= 200 && r.height >= 200) {
            const w = Math.round(Math.max(r.width, 280));
            const fh = Math.round(Math.max(200, r.height - 64));
            const key = `${Math.round(r.left)},${Math.round(r.top)},${w},${fh}`;
            if (key !== placed) {
                placed = key;
                dock.classList.add('is-stage');
                Object.assign(dock.style, { left: `${Math.round(r.left)}px`, top: `${Math.round(r.top)}px`, width: `${w}px`, right: 'auto', bottom: 'auto', transform: 'none' });
                frameBox.style.height = `${fh}px`;
                frameBox.style.maxHeight = 'none';
            }
        } else if (placed) {
            placed = '';
            dock.classList.remove('is-stage');
            for (const k of ['left', 'top', 'width', 'right', 'bottom', 'transform']) dock.style[k] = '';
            frameBox.style.height = '';
            frameBox.style.maxHeight = '';
        }
    }

    function tick() {
        if (!cur || !player) return;
        place();
        if (!audio || ending) return;
        const playing = ytState === S.PLAYING;
        // The clock waits for the video: start-up, buffering, an ad.
        if (!audio.paused && !playing && !hold) { hold = true; clockPause(); }
        if (hold && playing) { hold = false; clockPlay(); }
        // The video is the reference: the clock follows it within a second.
        const expected = ytDuration > 0 && Number.isFinite(audio.duration) ? Math.abs(ytDuration - audio.duration) < 3 : true;
        // Not while a seek is under way (audio.seeking: the user's, its « seeking » event not handled yet, or
        // the clock went back before the video was told: Lucas, 18 Nov.).
        if (playing && expected && !audio.paused && !audio.seeking && !(userSeek && Date.now() - userSeek.at < 6000) && Math.abs(audio.currentTime - ytTime) > 1.2) clockSeek(ytTime);
        // Autoplay refused (iOS asks for a touch on the video itself).
        if (els.hint) els.hint.hidden = !(hold && ready && ytState !== S.BUFFERING && Date.now() - loadedAt > 4000);
        // While YouTube plays, it sends its time; between two messages, guess.
        if (playing) ytTime += 0.25;
    }

    function attach(p) {
        player = p;
        p.on(() => follow());
        // The video must stay in sight: a window hidden in the tray, minimized
        // or behind the lock screen pauses it (YouTube plays nothing unseen).
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden || !cur || !player || !player.state().playing) return;
            player.pause();
            command('pauseVideo');
            toast(t('youtubeDock.hiddenPause'), 4000);
        });
    }

    // Kaona plays, the clock waits for the video (Connect shows « lecture »).
    return { attach, setAudio, follow, get current() { return cur; }, get starting() { return !!(cur && hold); } };
}
