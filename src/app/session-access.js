// What this device's session opens on the account. kaona-api closes some actions to a session opened by a device code
// or by a media server, and names the refusal by a code (kaona-client SCOPE_TEXT). The way through is always the same:
// a code by e-mail, for the same account, on this device. Never another account: its session is not even installed.

import { isScopeRefusal } from '../kaona-client/index.js';

/**
 * Signs this device in again by e-mail, on the account it already has. `askCode(email, check)` shows the steps:
 * `check(code)` verifies what was typed ('same', 'other', or throws for the dialog to say it) and `askCode` resolves
 * with that answer, '' when closed. → 'same' | 'other' | ''.
 */
export async function signInAgain({ kaona, askCode, device = '', onSignedIn = () => {} }) {
    const before = kaona.me();
    if (!before || !before.email) return '';
    const result = await askCode(before.email, async (code) => {
        const held = await kaona.verify({ email: before.email, code, device, hold: true });
        // The page's account may have changed while the code was typed.
        const now = kaona.me();
        if (!before.id || !held.user || held.user.id !== before.id || !now || now.id !== before.id) {
            await held.drop();
            return 'other';
        }
        await held.keep();
        return 'same';
    });
    if (result === 'same') onSignedIn();
    return result || '';
}

/**
 * « Supprimer mon compte ». Refused for the kind of session: signed in again by e-mail (`signIn`), then asked again
 * (`confirm`), and only then deleted. Another account, or the e-mail left aside: nothing is deleted.
 * → 'deleted' | 'cancelled' | 'other'; any other failure is thrown.
 */
export async function deleteAccountFlow({ kaona, confirm, signIn }) {
    const before = kaona.me();
    if (!before || !(await confirm(before))) return 'cancelled';
    const same = () => { const now = kaona.me(); return !!before.id && !!now && now.id === before.id; };
    try {
        await kaona.deleteAccount();
        return 'deleted';
    } catch (e) {
        // An account without an address has no e-mail to sign in with: the server's own words.
        if (!isScopeRefusal(e) || !before.email) throw e;
    }
    const again = await signIn();
    if (again === 'other') return 'other';
    if (again !== 'same') return 'cancelled';
    if (!same()) return 'other';
    if (!(await confirm(kaona.me()))) return 'cancelled';
    if (!same()) return 'other';
    await kaona.deleteAccount();
    return 'deleted';
}
