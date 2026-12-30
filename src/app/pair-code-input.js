// A pairing code field (Kaolu Account, « Connect a device »): only the 8 letters and digits are
// typed, the dash comes by itself after the fourth (Lucas, 30 Nov. 2026; kaona-studio INBOX,
// « Codes d'appairage à 8 caractères »). The same file lives in src/app/ (Kaolu Player) and
// video/src/app/ (Kaona Video): scripts/check-pairing.mjs checks the two copies are identical.
// The alphabet is not filtered here (kaona-api has no I, O, 0 or 1): the server answers.

export const PAIR_CODE_LEN = 8;

/// « abcd efgh » → « ABCD-EFGH »; « ABCD » → « ABCD- » (the dash is there before the fifth).
/// `erasing`: a key that erases (no dash put back after the fourth, or it could not be erased).
export function formatPairCode(value, erasing = false) {
    const raw = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PAIR_CODE_LEN);
    if (raw.length < 4) return raw;
    if (raw.length === 4) return erasing ? raw : raw + '-';
    return raw.slice(0, 4) + '-' + raw.slice(4);
}

/// How many letters and digits come before position `at` of `value`.
export function pairCodeUseful(value, at) {
    return String(value || '').slice(0, at).replace(/[^A-Za-z0-9]/g, '').length;
}

/// Where the caret goes in `formatted` after `n` letters and digits (the dash counts from the fourth).
export function pairCodeCaret(n, formatted) {
    const k = Math.min(n, PAIR_CODE_LEN);
    return Math.min(formatted.length, k >= 4 ? k + 1 : k);
}

/// The value and caret after Backspace at `at` (no selection), or null to let the browser do it.
/// Right after the dash, the dash goes with the letter before it (« ABCD-| » → « ABC| »).
export function pairCodeBackspace(value, at) {
    const v = String(value || '');
    if (at == null || at < 2 || v.charAt(at - 1) !== '-') return null;
    const kept = v.slice(0, at - 2) + v.slice(at);
    const n = pairCodeUseful(v, at - 2);
    const out = formatPairCode(kept, true);
    return { value: out, caret: pairCodeCaret(n, out) };
}

/// The attributes of a code field (the phone's keyboard in capitals, the code offered from an SMS or a mail).
export const PAIR_CODE_ATTRS = Object.freeze({
    type: 'text', placeholder: 'ABCD-EFGH', maxlength: '9', inputmode: 'text',
    autocapitalize: 'characters', autocomplete: 'one-time-code', spellcheck: 'false',
});

/// Formats `input` as it is typed or pasted, keeps the caret where it was, and returns it.
export function bindPairCodeInput(input) {
    for (const [k, v] of Object.entries(PAIR_CODE_ATTRS)) if (k !== 'placeholder' || !input.getAttribute('placeholder')) input.setAttribute(k, v);
    const reformat = (erasing, keep = null) => {
        const v = input.value;
        const at = input.selectionStart == null ? v.length : input.selectionStart;
        const n = keep != null ? keep : pairCodeUseful(v, at);
        const out = formatPairCode(v, erasing);
        if (out !== v) input.value = out;
        if (document.activeElement === input) {
            const pos = pairCodeCaret(n, out);
            try { input.setSelectionRange(pos, pos); } catch { /* a field that has no caret */ }
        }
    };
    input.addEventListener('beforeinput', (e) => {
        if (e.inputType !== 'deleteContentBackward') return;
        const a = input.selectionStart;
        if (a == null || a !== input.selectionEnd) return;
        const r = pairCodeBackspace(input.value, a);
        if (!r) return;
        e.preventDefault();
        input.value = r.value;
        try { input.setSelectionRange(r.caret, r.caret); } catch { /* idem */ }
        // Nothing else hears a change made by hand: tell the page the value moved.
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // A paste keeps its letters and digits only, before maxlength cuts « ABCD - 1234 » short.
    input.addEventListener('paste', (e) => {
        const text = e.clipboardData && e.clipboardData.getData('text');
        if (text == null) return;
        e.preventDefault();
        const v = input.value;
        const a = input.selectionStart == null ? v.length : input.selectionStart;
        const b = input.selectionEnd == null ? a : input.selectionEnd;
        const add = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
        const before = v.slice(0, a);
        const out = formatPairCode(before + add + v.slice(b));
        input.value = out;
        const pos = pairCodeCaret(pairCodeUseful(before, a) + add.length, out);
        try { input.setSelectionRange(pos, pos); } catch { /* idem */ }
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.addEventListener('input', (e) => {
        if (e.isComposing) return;
        reformat(/^delete/.test(e.inputType || ''));
    });
    return input;
}
