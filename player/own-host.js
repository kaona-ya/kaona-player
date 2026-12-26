// Redirections, for both halves of the app: what names a session goes to the host it was made for, and to no other.
//
// An address that sends elsewhere is followed here, one step at a time. On the same host (http to https, another port,
// a base path) everything goes along, the method and the body too: only a 303 asks for the answer elsewhere, with a
// GET. To another host, or from https to http, a question (GET, HEAD) goes on without the headers of NAMES; anything
// else, with or without a body, stops there: an error that says the address it leads to (`movedTo`, its origin). The
// same error when that other host wants a session (401): it says nothing of the one kept here.
// `say(origin)`: that error in the app's language.

/** The headers that name a session, or a person. */
const NAMES = [
    'authorization', 'cookie', 'proxy-authorization',
    'x-api-key', 'x-emby-authorization', 'x-emby-token', 'x-jellyfin-token', 'x-mediabrowser-token', 'x-plex-token',
];
const MOVED = [301, 302, 303, 307, 308];
const MOST_STEPS = 10;

const httpUrl = (input) => {
    if (typeof input !== 'string' && !(input instanceof URL)) return null;
    try { const u = new URL(input); return /^https?:$/.test(u.protocol) ? u : null; } catch { return null; }
};
const namesSomeone = (headers) => { const h = new Headers(headers || {}); return NAMES.some((n) => h.has(n)); };
const nameless = (headers) => { const h = new Headers(headers || {}); for (const n of NAMES) h.delete(n); return h; };
const inClear = (from, to) => from.protocol === 'https:' && to.protocol === 'http:';
const writes = (init) => !!init && (!/^(GET|HEAD)$/i.test(init.method || 'GET') || (init.body !== undefined && init.body !== null));
const inEnglish = (to) => `This address leads to ${to}`;
const moved = (to, say) => Object.assign(new Error((say || inEnglish)(to.origin)), { movedTo: to.origin });
const giveBack = (res) => { if (res.body && !res.bodyUsed) res.body.cancel().catch(() => { /* already over */ }); };

/** Where an answer sends to, or null: any other answer, no address, an address that is not http(s). */
function movedTo(res, from) {
    if (!MOVED.includes(res.status)) return null;
    const to = res.headers.get('location');
    if (!to) return null;
    try { return httpUrl(new URL(to, from)); } catch { return null; }
}

/** The address an answer came from (`url`, a response's), when it is not the host `asked`; '' otherwise. */
export function answeredBy(asked, url) {
    const from = httpUrl(asked);
    const to = httpUrl(url || '');
    return from && to && (to.hostname !== from.hostname || inClear(from, to)) ? to.origin : '';
}

/**
 * fetch() through Rust (tauri-plugin-http), told not to follow by itself (`maxRedirections: 0`): each step is a request
 * of its own, without a `Referer`. Past MOST_STEPS, the last answer as it is (a 30x).
 */
export function ownHostFetch(doFetch, { say } = {}) {
    return async (input, init) => {
        const first = httpUrl(input);
        if (!first) return doFetch(input, init);
        let at = first;
        let step = { ...init };
        let left = false; // it went to another host: what it says from there on is not this one's
        let bare = false;
        for (let n = 0; ; n++) {
            // The plugin takes its own options out of the object it is given: a new one each time.
            const res = await doFetch(n ? at.href : input, { ...step, ...(bare ? { headers: nameless(step.headers) } : {}), maxRedirections: 0 });
            const to = n < MOST_STEPS ? movedTo(res, at) : null;
            if (!to && !(bare && res.status === 401 && namesSomeone(step.headers))) return res;
            giveBack(res);
            if (!to) throw moved(at, say);
            if (to.hostname !== first.hostname) left = true;
            bare = left || inClear(first, to);
            if (bare && writes(step)) throw moved(to, say);
            if (res.status === 303 && !/^(GET|HEAD)$/i.test(step.method || 'GET')) {
                const headers = new Headers(step.headers || {});
                headers.delete('content-type');
                step = { ...step, method: 'GET', body: undefined, headers };
            }
            at = to;
        }
    };
}

/**
 * The page's own fetch(), where a page is not told the address of a redirection. A request that names a session or
 * writes something is therefore not followed by the browser: where it leads is asked without its names nor its body,
 * then it goes there itself when that is the same host. Elsewhere, that answer is the answer to a question.
 */
export function ownHostPageFetch(doFetch = (...a) => fetch(...a), { say } = {}) {
    return async (input, init) => {
        let at = httpUrl(input);
        const names = !!init && namesSomeone(init.headers);
        if (!at || !(names || writes(init))) return doFetch(input, init);
        for (let n = 0; ; n++) {
            const res = await doFetch(n ? at.href : input, { ...init, redirect: 'manual' });
            if (res.type !== 'opaqueredirect' && !movedTo(res, at)) return res;
            giveBack(res);
            const headers = nameless(init.headers);
            headers.delete('content-type');
            const seen = await doFetch(at.href, { ...init, method: 'GET', body: undefined, headers, redirect: 'follow' });
            const to = httpUrl(seen.url);
            const away = !!to && (to.hostname !== at.hostname || inClear(at, to));
            const onward = !!to && !away && to.href !== at.href && n < MOST_STEPS;
            if (!onward && !writes(init) && !(away && names && seen.status === 401)) return seen;
            giveBack(seen);
            if (away) throw moved(to, say);
            if (!onward) throw new TypeError('redirected'); // a write only: where to, a page cannot know
            at = to;
        }
    };
}
