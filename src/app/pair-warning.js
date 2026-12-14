// What the approving device shows before it approves a device code (kaona-api
// POST /v1/auth/device-code/lookup). Against phishing by device code: someone
// starts a pairing on their own machine, names it « Kaona Player — Salon » and
// gets the victim to type its code. kaona-api tells two things about the code:
//   - `sameNetwork`: false when the code was requested from another address
//     than the one approving it, null otherwise. Never true (a relay puts two
//     strangers behind one address): only `false` warns.
//   - `requestedAt`: when the code was requested, in milliseconds.
// A kaona-api without these fields (before kaonaya-studio/kaona-api#2) gives
// { otherNetwork: false, ageMs: null }: nothing changes on the screen.
// The same function lives in video/src/app/pair-warning.js (Kaona Video).

export function pairCodeNotice(info, now = Date.now()) {
    const otherNetwork = !!info && info.sameNetwork === false;
    const at = info && typeof info.requestedAt === 'number' ? info.requestedAt : NaN;
    const ageMs = Number.isFinite(at) && at > 0 ? Math.max(0, now - at) : null;
    return { otherNetwork, ageMs };
}

/** Whole minutes since the request, for « il y a {n} min » ; 0 under a minute. */
export const ageMinutes = (ageMs) => Math.floor(ageMs / 60000);
