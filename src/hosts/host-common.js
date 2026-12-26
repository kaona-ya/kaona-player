// The `host` adapter uppwind-music-player expects. It is the only place where
// the player and the app meet: the player asks for tracks and reports what it
// does; the library answers and the listen rule listens.

export function createHost({ library, listenRule, app, bus = null }) {
    const togetherTrack = (id) => (String(id || '').startsWith('together:') && app && app.together && typeof app.together.track === 'function' ? app.together.track(id) : null);
    // A file opened from the Files app on the iPhone (opened-files.js): a song of passage too.
    const openedTrack = (id) => (String(id || '').startsWith('file:') && app && app.openedFiles && typeof app.openedFiles.track === 'function' ? app.openedFiles.track(id) : null);
    // A live radio (live-view.js): a song of passage too, never the library's, its listens or scrobbles.
    const radioTrack = (id) => (String(id || '').startsWith('radio:') && app && app.liveRadios && typeof app.liveRadios.track === 'function' ? app.liveRadios.track(id) : null);
    const roomTrack = (id) => togetherTrack(id) || openedTrack(id) || radioTrack(id);

    // The player asks for a song it does not know at every drawing, several times a second. One request at a time
    // for a song; after a failure none for 30 s, then twice as long each time (5 minutes at most); none at all to a
    // server that is down, refuses for now, wants its password again or has an address that leads elsewhere. A queue
    // kept from the last time holds hundreds of them: four at a time to a server, one while it has not answered yet.
    const asking = new Map(); // id -> the request on its way
    const busy = new Map(); // server -> how many songs asked of it
    const missed = new Map(); // id -> { until, wait }
    if (typeof library.onChange === 'function') library.onChange((what) => { if (what === 'server-up') missed.clear(); });
    const closed = (id) => {
        const [kind, server] = String(id || '').split(':');
        return kind === 'sub' && ['isServerDown', 'isAccessDenied', 'isAccessExpired', 'movedNote'].some((k) => typeof library[k] === 'function' && library[k](server));
    };
    function askTrack(id) {
        if (asking.has(id)) return asking.get(id);
        const last = missed.get(id);
        if ((last && Date.now() < last.until) || closed(id)) return Promise.resolve(null);
        const [kind, server] = String(id || '').split(':');
        const from = kind === 'sub' ? server : '';
        if (from) {
            const n = busy.get(from) || 0;
            if (n >= 4 || (n && typeof library.serverAnswers === 'function' && !library.serverAnswers(from))) return Promise.resolve(null);
            busy.set(from, n + 1);
        }
        const miss = () => {
            const wait = last ? Math.min(last.wait * 2, 5 * 60000) : 30000;
            missed.set(id, { until: Date.now() + wait, wait });
            return null;
        };
        const p = Promise.resolve(library.playerTrack(id)).then((t) => { if (!t) return miss(); missed.delete(id); return t; }, miss).finally(() => { asking.delete(id); if (from) busy.set(from, busy.get(from) - 1); });
        asking.set(id, p);
        return p;
    }
    return {
        // Kaona's volume bus (src/app/audio-bus.js): normalization and fades.
        ...(bus ? bus.hooks : {}),
        // A song of « Écouter ensemble » by a link (together.js) is the room's.
        // A song (or a playlist) of a Spotify removed from the account: its queue is not written on the device.
        isTransient: (id, key) => typeof library.spotifyGone === 'function' && library.spotifyGone(id, key),
        // Without a network, a song that does not load is passed over: the next one may be on the device (fallback.js).
        playsOffline: () => true,
        getTrackSync: (id) => roomTrack(id) || library.playerTrackSync(id),
        resolveTrack: async (id) => roomTrack(id) || askTrack(id),
        getDefaultTracks: () => library.defaultContext(),

        // A song the iPhone's Spotify app plays for Kaona (spotify-app.js plays()) is not the player's to count:
        // spotify-app.js does, where it counts.
        onTrackPlayed: (id, ctxKey) => { if (!roomTrack(id) && !(app && typeof app.spotifyPlays === 'function' && app.spotifyPlays(id))) listenRule.started(id, ctxKey); },
        onDurationLoaded: (id, seconds) => library.rememberDuration(id, seconds),

        // A live radio's heart and « + »: the song it plays now (radio-keep.js), never the radio itself.
        isLiked: (id) => (radioTrack(id) && app.radioKeep ? app.radioKeep.isLiked(id) : library.isLiked(id)),
        // The heart on a file of passage: « Ajouter à ma musique », then the like on the song it became.
        // (The player wants its answer at once: the file of passage itself stays unliked.)
        toggleLike: (id) => {
            if (radioTrack(id) && app.radioKeep) return app.radioKeep.like(id);
            if (!openedTrack(id)) return library.toggleLike(id);
            Promise.resolve(app.openedFiles.add(id)).then((localId) => { if (localId && !library.isLiked(localId)) library.toggleLike(localId); }).catch(() => {});
            return false;
        },

        // The player's own fallback prefixes location.origin to any cover that
        // is not http(s) or data:, which breaks Tauri's asset: URLs. So the
        // metadata is built here, with the cover as is.
        getMediaMetadata: (t) => ({
            title: t.title || '',
            artist: t.artist || '',
            album: t.album || '',
            artwork: t.cover ? [{ src: t.cover, sizes: '600x600' }] : [],
        }),

        // The bar's "+" button: the track that plays goes to a playlist.
        onAddToPlaylist: (id) => {
            if (radioTrack(id) && app && app.radioKeep) { app.radioKeep.addHeard(id); return; }
            if (app && typeof app.choosePlaylist === 'function' && id) app.choosePlaylist([id]);
        },
        // Another clock than the player's <audio>: the iPhone's Spotify app playing the song on screen
        // (spotify-app.js transport()), or null. The player's state, play, pause and bar then go through it.
        // Or a server's song held after a cut (fallback.js transport()): its place, and the pauses asked for meanwhile.
        transport: () => (app && typeof app.spotifyTransport === 'function' ? app.spotifyTransport() : null)
            || (app && typeof app.heldTransport === 'function' ? app.heldTransport() : null),
        // A song Kaona's player moves to after Spotify waits for its source until Spotify stops (spotify-app.js
        // loadSource()): it never sounds over Spotify. false for any other song: the player sets it as always.
        loadSource: (audio, t, src) => {
            if (app && typeof app.onTrackLoad === 'function') app.onTrackLoad(t.id);
            return app && typeof app.spotifyLoadSource === 'function' ? app.spotifyLoadSource(audio, t, src) : false;
        },
        // The bar's full-screen button: true when the app shows something
        // else (another device's song), and the player keeps its own closed.
        openFullscreen: () => !!(app && typeof app.openFullscreen === 'function' && app.openFullscreen()),
        onQueueToggle: (btn, open) => {
            if (app && typeof app.onQueueToggle === 'function') app.onQueueToggle(open);
        },

        // The player hands its <audio> when it starts playing: the YouTube
        // dock follows it (the silent clock of a YouTube fallback).
        silenceOthers: (audio) => {
            if (app && typeof app.onEngineAudio === 'function') app.onEngineAudio(audio);
        },
        // The « lu depuis … » pill of the fallback, next to the title.
        onBarPaint: (st, n) => {
            if (app && typeof app.onBarPaint === 'function') app.onBarPaint(st, n);
        },

        onEvent: (type, data) => {
            listenRule.onEvent(type, data);
            if (app && typeof app.onPlayerEvent === 'function') app.onPlayerEvent(type, data);
        },
    };
}
