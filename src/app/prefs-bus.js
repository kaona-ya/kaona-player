// Between the modules that keep a choice on the device (localStorage, or a
// setting of this device) and account-prefs.js, which makes it follow the
// Kaolu Account: a module says « I wrote this » (localChanged), account-prefs.js
// says « this came from the account » (accountApplied) and the module shows
// it. No module knows the account, and account-prefs.js knows no screen.
//
// Names are the device's own keys ('kaona:eq-user-presets', 'radios:saved'…).

const local = new Set();
const applied = new Map(); // name -> Set(fn)

/// A module wrote one of its device keys.
export function localChanged(name) {
    for (const f of [...local]) { try { f(name); } catch (e) { console.warn('[compte]', e && e.message ? e.message : e); } }
}
export function onLocalChanged(fn) {
    local.add(fn);
    return () => local.delete(fn);
}

/// The account's value was written into a device key: whoever shows it reads it again.
export function accountApplied(name) {
    for (const f of [...(applied.get(name) || [])]) { try { f(name); } catch (e) { console.warn('[compte]', e && e.message ? e.message : e); } }
}
export function onAccountApplied(name, fn) {
    if (!applied.has(name)) applied.set(name, new Set());
    applied.get(name).add(fn);
    return () => applied.get(name).delete(fn);
}
