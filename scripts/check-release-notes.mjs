// The notes an update shows (release-notes.mjs).
import assert from 'node:assert/strict';
import { releaseNotes } from './release-notes.mjs';

export async function releaseNotesTests(test) {
    await test('notes de mise à jour : ni « Merge remote-tracking branch », ni fusion de main ; une fusion garde ce qu’elle apporte', async () => {
        const notes = releaseNotes([
            'chore: version 0.2.36',
            "Merge remote-tracking branch 'origin/main' into decouvrir-v2",
            'Fusion de decouvrir-v2 : la page Découvrir v2',
            'Fusion de main (compteur de données mobiles) avec night-integration',
            'Fusion de la branche qc-relay : Quick Connect du Jellyfin du compte',
            'fix(sources): un 500 de Quick Connect vaut « peut-être déjà approuvé »',
            'docs(coordination): demandes de Lucas',
            'Fusion de decouvrir-v2 : la page Découvrir v2',
        ]);
        assert.equal(notes, 'La page Découvrir v2 ; Quick Connect du Jellyfin du compte ; Un 500 de Quick Connect vaut « peut-être déjà approuvé »');
        assert.equal(releaseNotes(["Merge branch 'x'", 'chore: version 1']), '', 'nothing to say: the caller says « Kaona x.y.z »');
        assert.equal(releaseNotes(Array.from({ length: 20 }, (_, i) => 'feat: n' + i)).split(' ; ').length, 12);
    });
}
