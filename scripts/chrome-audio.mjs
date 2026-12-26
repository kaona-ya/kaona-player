// An <audio> that behaves as Chrome's does with a server's song, for the tests: a cut is asked for again by the
// element itself for half a minute before it is said (`error`), a refusal too; an errored element told to play
// says it plays and does nothing. `serve(src)` says how the server answers this time:
//   { length, from, stop }: seconds of the song (Infinity: no known length, no way to go to a place in it), and
//   where the sound stops coming (a cut); null: the server does not answer at all.

export const INSISTS_MS = 31000;

export function chromeAudio({ serve }) {
    return class {
        constructor() {
            Object.assign(this, { preload: 'auto', paused: true, volume: 1, muted: false, readyState: 0, duration: NaN, error: null, src: '', asked: [], _at: 0, _heard: 0, _on: new Map(), _run: 0, _answer: null });
        }
        addEventListener(type, fn) { this._on.set(type, [...(this._on.get(type) || []), fn]); }
        removeEventListener(type, fn) { this._on.set(type, (this._on.get(type) || []).filter((x) => x !== fn)); }
        _say(type) { setTimeout(() => { for (const fn of this._on.get(type) || []) fn(); }, 0); }
        getAttribute(name) { return name === 'src' ? this.src : ''; }
        removeAttribute() { this.src = ''; }
        get currentTime() { return this._at; }
        // Out of reach (no known length): it stays at the start.
        set currentTime(s) { if (Number.isFinite(this.duration)) this._at = s; }
        get seekable() { const end = this.readyState && Number.isFinite(this.duration) ? this.duration : 0; return { length: end ? 1 : 0, start: () => 0, end: () => end }; }
        get played() { const s = this._heard; return { length: s ? 1 : 0, start: () => 0, end: () => s }; }
        load() {
            const run = ++this._run;
            Object.assign(this, { readyState: 0, duration: NaN, error: null, paused: true, _at: 0, _heard: 0 });
            if (!this.src) return;
            this.asked.push(this.src);
            const answer = this._answer = serve(this.src);
            if (!answer) { this._fail(run, 4); return; }
            setTimeout(() => {
                if (run !== this._run) return;
                this.duration = answer.length;
                this.readyState = 4;
                this._say('loadedmetadata');
                if (!this.paused) this._say('playing');
                this._go(run);
            }, 100);
        }
        _fail(run, code) {
            this.readyState = Math.min(this.readyState, 2);
            setTimeout(() => { if (run === this._run) { this.error = { code }; this._say('error'); } }, INSISTS_MS);
        }
        // The sound comes, a quarter of a second at a time.
        _go(run) {
            setTimeout(() => {
                if (run !== this._run || this.error) return;
                if (this._at >= (this._answer.stop ?? Infinity)) { this._fail(run, 2); return; }
                if (!this.paused && this.readyState >= 3) { this._at += 0.25; this._heard += 0.25; }
                this._go(run);
            }, 250);
        }
        play() {
            if (this.paused) { this.paused = false; this._say('play'); if (this.readyState >= 3) this._say('playing'); }
            return Promise.resolve();
        }
        pause() { if (!this.paused) { this.paused = true; this._say('pause'); } }
    };
}
