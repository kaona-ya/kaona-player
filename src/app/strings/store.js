// The Microsoft Store package (MSIX, src-tauri/src/packaging.rs): its updates come from the Store,
// so Réglages shows this line instead of the built-in updater (views.js, storeUpdatesSection).
// 15 official languages of the Kaona suite, same layout as strings/kit.js.

const L = (fr, en, es, de, it, pt, nl, pl, tr, ru, ar, sv, ja, ko, zh) => ({ fr, en, es, de, it, pt, nl, pl, tr, ru, ar, sv, ja, ko, zh });

const TEXTS = {
    'store.updates': L(
        'Mis à jour par le Microsoft Store',
        'Updated by the Microsoft Store',
        'Actualizado por Microsoft Store',
        'Aktualisiert über den Microsoft Store',
        'Aggiornato da Microsoft Store',
        'Atualizado pela Microsoft Store',
        'Bijgewerkt via de Microsoft Store',
        'Aktualizowane przez Microsoft Store',
        'Microsoft Store tarafından güncellenir',
        'Обновляется через Microsoft Store',
        'يتم التحديث عبر Microsoft Store',
        'Uppdateras via Microsoft Store',
        'Microsoft Store で更新されます',
        'Microsoft Store에서 업데이트됨',
        '由 Microsoft Store 更新',
    ),
};

export const STORE_LANGS_LIST = ['es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh'];

export default Object.fromEntries(Object.entries(TEXTS).map(([k, v]) => [k, [v.fr, v.en]]));

export const STORE_LANGS = Object.fromEntries(STORE_LANGS_LIST.map((lang) => [lang, Object.fromEntries(Object.entries(TEXTS).map(([k, v]) => {
    if (!v[lang]) throw new Error(`strings/store.js: no ${lang} for ${k}`);
    return [k, v[lang]];
}))]));
