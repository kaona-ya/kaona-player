// The genre mixes of « Pour toi » (genre-mixes.js): which tags make a family, which mixes Home shows
// and in which order. Run by scripts/check.mjs.

import assert from 'node:assert/strict';
import { tagFamilies, albumFamilies, genreChoices, foldTag, familyOf, FAVORITES } from '../src/app/genre-mixes.js';

export async function genreMixTests(test) {
    await test('genre mixes: tags make families, words and not pieces of words', () => {
        assert.equal(foldTag('  Chanson Française '), 'chanson francaise');
        assert.deepEqual(tagFamilies('Shoegazing'), ['shoegaze']);
        assert.deepEqual(tagFamilies('Alternative Rock'), ['alternative']);
        assert.ok(tagFamilies('Dream Pop').includes('dreampop') && tagFamilies('Dream Pop').includes('pop'), 'an album can be in two');
        assert.deepEqual(tagFamilies('Cloud Rap'), ['hiphop']);
        assert.deepEqual(tagFamilies('Trap'), ['hiphop'], 'trap is hip-hop by its own term');
        assert.deepEqual(tagFamilies('Rapcore'), [], '« rap » inside a word is not rap');
        assert.ok(tagFamilies('Post-Punk').includes('postpunk'));
        assert.ok(tagFamilies('UK Garage').includes('garage'));
        assert.ok(tagFamilies('Drum & Bass').includes('breakcore'));
        assert.deepEqual(tagFamilies(''), []);
        assert.deepEqual(albumFamilies({ genres: ['Shoegaze', 'Dream Pop'] }).sort(), ['dreampop', 'pop', 'shoegaze']);
        assert.deepEqual(albumFamilies({ genre: 'Ambient' }), ['ambient'], 'a song’s genre when the album has none');
        assert.equal(familyOf('breakcore').label, 'Breakcore');
        assert.equal(familyOf('nothing'), null);
    });

    await test('genre mixes: Lucas’s genres first when his library has them, then the most present, at most eight', () => {
        const albums = [
            ...Array.from({ length: 9 }, () => ({ genres: ['Jazz'] })),
            ...Array.from({ length: 4 }, () => ({ genres: ['Shoegaze'] })),
            ...Array.from({ length: 3 }, () => ({ genres: ['Hip-Hop'] })),
            ...Array.from({ length: 2 }, () => ({ genres: ['Ambient'] })),
            ...Array.from({ length: 5 }, () => ({ genres: ['Post-Rock'] })),
        ];
        const slugs = genreChoices(albums).map((g) => g.slug);
        assert.deepEqual(slugs, ['shoegaze', 'hiphop', 'jazz', 'postrock'], 'his own in his order, ambient under three albums left out, then by count');
        assert.equal(genreChoices(albums)[0].albums, 4);
        const many = FAVORITES.flatMap((s) => Array.from({ length: 3 }, () => ({ genres: [familyOf(s).terms[0]] })))
            .concat(Array.from({ length: 6 }, () => ({ genres: ['Metal'] })), Array.from({ length: 6 }, () => ({ genres: ['Folk'] })));
        assert.equal(genreChoices(many).length, 8);
        assert.deepEqual(genreChoices(many).slice(0, 7).map((g) => g.slug), FAVORITES);
        assert.deepEqual(genreChoices([]), []);
    });
}
