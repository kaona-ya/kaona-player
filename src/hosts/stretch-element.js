// The player's <audio> element, while « Stretched » plays: the sound is made
// by the stretch engine (decoded whole, stretched, fed to Web Audio), not by
// the element, yet the player (packages/music-player, never modified here)
// must keep seeing an element that plays, pauses, seeks and ends.
//
// So the facade shadows the element on the instance, for as long as it is
// engaged: currentTime, duration, paused and readyState answer from the
// stretch transport (in stretched seconds), play() and pause() drive it. The
// element's own events would tell the player another story (the real element
// is paused, at another time): a capture listener hides them while engaged,
// and the engine speaks through fire() instead.
//
// A track change is how it ends: the player sets src and calls load(), or
// removeAttribute('src') then load() for an unknown track. Either one gives
// the element back first, synchronously, so the player loads the next track
// on the real element. Whatever stream-element.js put on the instance (src,
// getAttribute, removeAttribute, load, play, pause) is kept as it was found
// and put back exactly.

const SHADOWED = ['currentTime', 'duration', 'paused', 'readyState', 'play', 'pause', 'load', 'removeAttribute'];
const HIDDEN = ['play', 'pause', 'playing', 'waiting', 'canplay', 'durationchange', 'ended', 'timeupdate', 'seeking', 'seeked', 'loadedmetadata', 'emptied', 'error'];

// The events fire() dispatched: the only ones let through while engaged.
const synthetic = new WeakSet();
// One guard per element, whatever the number of facades: which one is engaged.
const guards = new WeakMap();

function guardFor(audio) {
    let g = guards.get(audio);
    if (g) return g;
    g = { active: null };
    const hide = (e) => {
        if (g.active && !synthetic.has(e)) e.stopImmediatePropagation();
    };
    // At the target, capture listeners run before the player's (bubble) ones.
    for (const type of HIDDEN) audio.addEventListener(type, hide, true);
    guards.set(audio, g);
    return g;
}

export function createStretchFacade(audio, t, { onRelease = () => {} } = {}) {
    const guard = guardFor(audio);
    let saved = null; // own descriptors found at engage (undefined: none)
    const self = {
        get engaged() { return guard.active === self; },
        engage,
        disengage,
        fire(type) {
            const e = new Event(type);
            synthetic.add(e);
            return audio.dispatchEvent(e);
        },
    };

    function release(reason) {
        if (!disengage()) return;
        try { onRelease(reason); } catch { /* the track change goes on */ }
    }

    function engage() {
        if (guard.active === self) return true;
        if (guard.active) guard.active.disengage();
        for (const k of SHADOWED) {
            const d = Object.getOwnPropertyDescriptor(audio, k);
            if (d && !d.configurable) throw new Error(`élément audio : ${k} ne peut pas être remplacé`);
        }
        saved = {};
        for (const k of SHADOWED) saved[k] = Object.getOwnPropertyDescriptor(audio, k);
        // What load() and removeAttribute() meant before: called after the release.
        const load = audio.load;
        const removeAttribute = audio.removeAttribute;
        const accessor = (get, set) => ({ configurable: true, enumerable: false, get, set });
        const method = (value) => ({ configurable: true, enumerable: false, writable: true, value });
        Object.defineProperties(audio, {
            currentTime: accessor(() => t.time(), (v) => {
                const s = Number(v);
                if (Number.isFinite(s)) t.seek(s);
            }),
            duration: accessor(() => t.duration()),
            paused: accessor(() => !!t.paused()),
            readyState: accessor(() => (t.loading() ? 2 : 4)),
            play: method(() => {
                try { t.play(); } catch (err) { return Promise.reject(err); }
                return Promise.resolve();
            }),
            pause: method(() => { t.pause(); }),
            load: method(function () {
                release('load');
                return load.apply(audio, arguments);
            }),
            removeAttribute: method(function (name) {
                if (String(name).toLowerCase() === 'src') release('removeAttribute');
                return removeAttribute.apply(audio, arguments);
            }),
        });
        audio.__kaonaStretched = true;
        guard.active = self;
        return true;
    }

    /// Gives the element back as it was found. False when it was not engaged.
    function disengage() {
        if (guard.active !== self) return false;
        guard.active = null;
        for (const k of SHADOWED) {
            const d = saved[k];
            if (d) Object.defineProperty(audio, k, d);
            else delete audio[k];
        }
        saved = null;
        delete audio.__kaonaStretched;
        return true;
    }

    return self;
}
