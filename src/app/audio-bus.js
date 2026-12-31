// Kaona's own volume bus. uppwind-music-player lets its host own the volume
// (host.hasMasterVolumeGain): the engine then keeps the audio element at 1 and
// hands the user's level to the host. Kaona uses that to put, between the
// slider and the speaker, two factors the player does not know:
//
//   · loudness normalization: each track's gain (ReplayGain tags, Jellyfin's
//     NormalizationGain, OpenSubsonic's replayGain) brought to a common level,
//     about Spotify's (-14 LUFS); a track can be turned down, never up past
//     the slider;
//   · a fade in at the start of a track and out at its end, of a few seconds,
//     when the setting asks for one. Never on a song Spotify plays: it is
//     heard at its level from its first second, as with the crossfade.
//
// The iPhone's engine (KaonaAudio.swift) takes the bus's level like any
// element (`volume`), each song's factor ahead (native-queue.js, `gainOf`),
// and fades a song's start and end itself (`engineFade`): the page sleeps
// screen locked, and its own steps would fight the engine's crossfade. There
// the bus's own fade stays at 0 and the seconds go to the engine.
//
// Bit-perfect (`fixedVolume`, Windows' engine): any gain would change the
// samples, so the level stays at 100 % (set on the card), the element is
// never written to and the level kept for the other mode is left as it was.

const REFERENCE_OFFSET_DB = 4;   // ReplayGain 2 aims at -18 LUFS; +4 dB ≈ -14 LUFS
const UNKNOWN_GAIN_DB = -6;      // a track that says nothing: a typical modern master
const STORE_KEY = 'kaona:volume';

/// The most a quiet song is raised (Lucas, 17 nov.: « remonter les morceaux doux »), where the engine
/// can raise it past 100 % with a limiter after (the iPhone's, KaonaAudio.swift EqTap): 9 dB.
export const MAX_BOOST_DB = 9;

/// How much a quiet song is raised past the slider, 1 (nothing) to +9 dB: only for a song whose gain is
/// known (a song that says nothing is assumed loud already, as gainFactor does).
export function boostFactor(gainDb, { enabled = true } = {}) {
    if (!enabled || !Number.isFinite(gainDb)) return 1;
    const db = Math.min(MAX_BOOST_DB, gainDb + REFERENCE_OFFSET_DB);
    return db > 0.05 ? Math.pow(10, db / 20) : 1;
}

/// An album's gain from its songs' (dB): the level of the songs played one after the other, so the
/// quiet song of a record stays quieter than its loud one (mode Album). Null with none known.
export function albumGainDb(gains) {
    const known = (gains || []).filter((g) => Number.isFinite(g));
    if (!known.length) return null;
    // A gain is minus a loudness: the loudness of the whole is the mean of the songs' powers.
    const power = known.reduce((sum, g) => sum + Math.pow(10, -g / 10), 0) / known.length;
    return -10 * Math.log10(power);
}

/// The factor a track's gain gives, between 0.05 and 1.
export function gainFactor(gainDb, { enabled = true } = {}) {
    if (!enabled) return 1;
    const g = Number.isFinite(gainDb) ? gainDb : UNKNOWN_GAIN_DB;
    return Math.max(0.05, Math.min(1, Math.pow(10, (g + REFERENCE_OFFSET_DB) / 20)));
}

/// The fade factor at time `t` of a track of `duration` seconds, for a fade
/// of `fade` seconds (0 = none).
export function fadeFactor(t, duration, fade) {
    if (!(fade > 0) || !Number.isFinite(t)) return 1;
    let f = 1;
    if (t < fade) f = Math.min(f, Math.max(0, t / fade));
    if (Number.isFinite(duration) && duration > fade * 2) {
        const left = duration - t;
        if (left < fade) f = Math.min(f, Math.max(0, left / fade));
    }
    return f;
}

/// "-7.12 dB", "-7.12", -7.12 → -7.12; anything else → null.
export function parseGainDb(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const m = /(-?\+?\d+(?:[.,]\d+)?)/.exec(String(v || ''));
    if (!m) return null;
    const n = Number(m[1].replace(',', '.').replace('+', ''));
    return Number.isFinite(n) && Math.abs(n) < 60 ? n : null;
}

/// `engineFade(seconds)`: the engine fades a song's start and end itself (the
/// iPhone's); the bus hands it the setting and does none of it.
export function createAudioBus({ trackGain = () => null, storage, fixedVolume = false, engineFade = null, exempt = () => false } = {}) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    let audio = null;
    let player = null;
    let volume = fixedVolume ? 1 : readVolume();
    let normalize = true;
    let albumMode = true;    // one gain for an album played as an album (main.js songGain)
    let fade = 0;            // the bus's own fade (0 when the engine does it)
    let engineSeconds = 0;   // what the engine was told
    const configured = new Set();
    let factor = 1;          // the current track's normalization factor
    let trackId = '';
    let bySpotify = false;   // the current track is played by Spotify itself
    let fadeInNextSec = 0;           // the next track fades in (crossfade.js)
    let fadeInEqualPower = false;
    let fadeIn = null;               // { id, sec, equalPower } the track fading in now
    let applying = false;
    let timer = null;
    const listeners = new Set();

    function readVolume() {
        try {
            const own = store && store.getItem(STORE_KEY);
            if (own !== null && own !== undefined && own !== '') {
                const v = Number(own);
                if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
            }
            // The level the player itself kept before the bus existed.
            const p = JSON.parse((store && store.getItem('kaona:player:v1')) || 'null');
            if (p && typeof p === 'object') {
                const v = typeof p.vol === 'number' ? p.vol : (typeof p.volume === 'number' ? p.volume : null);
                if (v !== null && v >= 0 && v <= 1) return p.muted || p.coupe ? 0 : v;
            }
        } catch { /* private mode */ }
        return 0.8;
    }
    function saveVolume() { try { if (store) store.setItem(STORE_KEY, String(volume)); } catch { /* quota */ } }

    function target() {
        if (!audio) return volume;
        if (bySpotify) return Math.max(0, Math.min(1, volume * factor));
        const t = audio.currentTime;
        let crossIn = 1;
        if (fadeIn && fadeIn.id === trackId && Number.isFinite(t) && t < fadeIn.sec) {
            const k = Math.max(0, Math.min(1, t / fadeIn.sec));
            crossIn = fadeIn.equalPower ? Math.sin(k * Math.PI * 0.5) : k;
        }
        return Math.max(0, Math.min(1, volume * factor * crossIn * fadeFactor(t, audio.duration, fade)));
    }
    function apply() {
        if (!audio) return;
        if (fixedVolume && audio.__native) return;
        const v = target();
        if (Math.abs(audio.volume - v) < 0.002) return;
        applying = true;
        try { audio.volume = v; } catch { /* iOS: read-only */ }
        applying = false;
    }
    function refreshTrack() {
        const st = player && typeof player.state === 'function' ? player.state() : null;
        const id = st ? st.track : '';
        bySpotify = !!(st && st.trackData && st.trackData.spotify);
        if (id !== trackId) {
            trackId = id;
            // The song a crossfade moved to: it rises from silence.
            if (fadeInNextSec && id) {
                fadeIn = { id, sec: fadeInNextSec, equalPower: fadeInEqualPower };
                fadeInNextSec = 0;
                fadeInEqualPower = false;
            } else if (!fadeIn || fadeIn.id !== id) {
                fadeIn = null;
            }
        }
        factor = gainFactor(id ? trackGain(id) : null, { enabled: normalize && !(id && exempt(id)) });
        apply();
    }
    // A fade needs more than timeupdate's four beats a second: a short timer
    // runs while a fade is set and the track plays.
    function syncTimer() {
        const want = (fade > 0 || !!fadeIn) && audio && !audio.paused;
        if (want && !timer) timer = setInterval(apply, 60);
        if (!want && timer) { clearInterval(timer); timer = null; }
    }

    return {
        // The host hooks (src/hosts/host-common.js spreads them).
        hooks: {
            hasMasterVolumeGain: () => true,
            getVolume: () => volume,
            setVolume: (v) => {
                volume = fixedVolume ? 1 : Math.max(0, Math.min(1, +v || 0));
                if (!fixedVolume) saveVolume();
                apply();
                for (const f of listeners) { try { f(volume, volume === 0); } catch { /* listener */ } }
            },
            onVolumeChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
        },
        attach(p) {
            player = p;
            audio = p && p._audio && typeof p._audio.addEventListener === 'function' ? p._audio : null;
            // The engine is there for sure now: the fade's seconds again.
            if (engineFade) engineFade(engineSeconds);
            if (!audio) return;
            // The engine sets the element to 1 before each play: put our level back.
            audio.addEventListener('volumechange', () => { if (!applying) apply(); });
            for (const ev of ['loadstart', 'loadedmetadata', 'play', 'seeked']) audio.addEventListener(ev, refreshTrack);
            audio.addEventListener('timeupdate', apply);
            for (const ev of ['play', 'pause', 'ended', 'emptied']) audio.addEventListener(ev, syncTimer);
            refreshTrack();
        },
        configure({ normalize: n, albumMode: am, fade: f } = {}) {
            if (typeof n === 'boolean') normalize = n;
            if (typeof am === 'boolean') albumMode = am;
            if (Number.isFinite(f)) {
                const sec = Math.max(0, Math.min(12, f));
                if (engineFade) { engineSeconds = sec; engineFade(sec); } else fade = sec;
            }
            refreshTrack();
            syncTimer();
            for (const fn of configured) { try { fn(); } catch { /* listener */ } }
        },
        /// Told after each configure(): the songs handed ahead to a native
        /// engine carry their loudness factor, to send again (main.js).
        onConfigure(fn) { configured.add(fn); return () => configured.delete(fn); },
        /// The next track rises over `sec` seconds (a crossfade hands over to it).
        fadeInNext(sec, { equalPower = false } = {}) {
            fadeInNextSec = Math.max(0, Number(sec) || 0);
            fadeInEqualPower = !!equalPower;
        },
        state: () => ({ volume, normalize, albumMode, fade, engineFade: engineSeconds, factor, trackId, applied: audio ? audio.volume : null }),
    };
}
