// The sign-in link (#/login?token=…, the e-mail's) asks before it changes the account (a
// link sent by someone else for HIS e-mail would sign this device in to his account, and its sources, playlists
// and listens would leave for it). Two questions, both « careful » (the focus on no):
//   1. already signed in: replace that account by the link's?   no → the link is not even used;
//   2. the link verified but HELD (kaona.verify hold: the session is not installed, so no sync, pin, listen nor
//      setting can leave while asked): « this is <account>: is it yours? »   yes → installed, then this device's
//      sources and pending listens go; no, or no answer in ASK_MS → that session logged out, the device's own
//      account (if any) untouched.
// `ask(key, vars)` → Promise<boolean> (app.js: askConfirm with the strings app.login.*).

export const ASK_MS = 45000;

/** Who an account is, for the question: its e-mail, else its handle. */
export const accountLabel = (u) => String((u && (u.email || (u.handle ? '@' + u.handle : ''))) || '').trim() || '?';

export async function loginLinkFlow({ token, kaona, ask, device = '', afterSignIn = () => {} }) {
    if (!token) return { skipped: true };
    const before = kaona.isSignedIn() ? kaona.me() : null;
    if (before && !(await ask('replace', { who: accountLabel(before) }))) return { kept: true };
    const held = await kaona.verify({ token, device, hold: true });
    if (!(await ask('isYou', { who: accountLabel(held.user) }))) {
        await held.drop();
        return { refused: true };
    }
    const user = await held.keep();
    afterSignIn();
    return { signedIn: true, user };
}
