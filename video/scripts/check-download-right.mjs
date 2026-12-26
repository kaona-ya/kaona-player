// Le droit de téléchargement du serveur (Jellyfin : politique de l'utilisateur). Serveur inventé.
// Importé par check.mjs.

import assert from 'node:assert/strict';
import { createDownloadRight } from '../src/app/download-right.js';
import { createJellyfinClient } from '../src/sources/jellyfin.js';

export async function downloadRightTests() {
    let may = false;
    let down = false;
    const fetchImpl = async (u) => {
        if (down) throw new TypeError('fetch failed');
        assert.ok(new URL(String(u)).pathname.endsWith('/Users/Me'));
        return new Response(JSON.stringify({ Id: 'u1', Policy: { EnableContentDownloading: may } }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const client = createJellyfinClient({ id: 'srv1', name: 'Essai', url: 'https://jf.example.com', token: 'tok', userId: 'u1', deviceId: 'd1', fetchImpl });
    const kept = new Map();
    const settings = { get: async (k, d) => (kept.has(k) ? kept.get(k) : d), set: async (k, v) => void kept.set(k, v) };
    const make = () => createDownloadRight({ settings: () => settings, clientOf: (id) => (id === 'srv1' ? client : null) });

    const right = make();
    await right.load();
    assert.equal(right.may('srv1'), true, 'pas encore demandé : permis');
    assert.equal(await right.ask('srv1'), false);
    assert.equal(right.may('srv1'), false);
    // Retenu au lancement suivant, serveur injoignable.
    down = true;
    const again = make();
    await again.load();
    assert.equal(again.may('srv1'), false);
    assert.equal(await again.ask('srv1'), false);
    // Rendu par le serveur.
    down = false;
    may = true;
    assert.equal(await again.ask('srv1'), true);
    assert.equal(again.may('srv1'), true);
    // Un serveur sans cette notion (démonstration) : permis.
    assert.equal(await again.ask('autre'), true);
}
