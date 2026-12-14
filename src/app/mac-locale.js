// The Mac: Kaona's language in System Settings › Langue et région ›
// Applications (macOS 13+, macos.rs: AppleLanguages in Kaona's own
// defaults), kept in step with Réglages › Langue both ways. macOS quits Kaona
// to change it there, so it is read at start: a value other than the one
// Kaona last wrote is the user's, and becomes Réglages › Langue. A choice in
// Réglages is written there; « Automatique » clears it (the Mac's language).

const LAST_KEY = 'kaona:mac:lang';

// « en-GB », « zh-Hans-CN »… to a code of `langs`, else ''.
function codeOf(tag, langs) {
    const m = /^([a-z]{2})\b/i.exec(tag || '');
    const code = m ? m[1].toLowerCase() : '';
    return langs.includes(code) ? code : '';
}

export function createMacLocale({ read, write, storage, langs, getSetting, saveSetting }) {
    const last = () => { try { return storage ? storage.getItem(LAST_KEY) : null; } catch { return null; } };
    const keep = (v) => { try { if (storage) storage.setItem(LAST_KEY, v); } catch { /* private mode */ } };

    // A Réglages value written to the Mac: a code, or '' for « Automatique ».
    async function push(setting) {
        const v = langs.includes(setting) ? setting : '';
        const was = last();
        if (was != null && codeOf(was, langs) === v) return;
        try { await write(v || null); keep(v); } catch { /* not a Mac */ }
    }

    async function start() {
        let sys;
        try { sys = (await read()) || ''; } catch { return; }
        const was = last();
        // Changed in System Settings since Kaona last wrote it: Réglages follows.
        // The first time (nothing written yet), Réglages wins.
        if (was != null && sys !== was) {
            const code = codeOf(sys, langs);
            if (sys && !code) return;
            keep(sys);
            await saveSetting(code || 'auto');
            return;
        }
        await push(getSetting());
    }

    return { start, push };
}
