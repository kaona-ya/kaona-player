// Spotify's brand and strict covers (spotify-brand.js): sizes, links, button words, what a strict account is spared.
import assert from 'node:assert/strict';
import * as b from '../src/app/spotify-brand.js';

const id = 'a'.repeat(22);
export async function spotifyBrandTests(test) {
const ok = test;

ok('the icon is never under 21 px high, the full logo never under 70 px wide', () => {
    assert.match(b.spotifyIconSvg(10), /height="21"/);
    assert.match(b.spotifyIconSvg(40), /height="40"/);
    assert.match(b.spotifyFullLogoSvg(20), /width="70"/);
    assert.match(b.spotifyFullLogoSvg(120), /width="120"/);
    assert.ok(!/<style|<script|href/.test(b.spotifyIconSvg() + b.spotifyFullLogoSvg()));
});
ok('links lead to open.spotify.com only, with a 22-character id', () => {
    assert.equal(b.spotifyUrl('album', id), `https://open.spotify.com/album/${id}`);
    assert.equal(b.spotifyUrl('album', 'short'), '');
    assert.equal(b.spotifyUrl('user', id), '');
    assert.equal(b.spotifyItemUrl({ subId: id }, 'playlist'), `https://open.spotify.com/playlist/${id}`);
    assert.equal(b.spotifyItemUrl({ permalinkUrl: 'https://evil.example/track/' + id, subId: id }), `https://open.spotify.com/track/${id}`);
    assert.deepEqual(b.parseSpotifyRef(`spotify:artist:${id}`), { kind: 'artist', id });
});
ok('the button words are Spotify’s own', () => {
    assert.equal(b.spotifyLinkText(), 'OPEN SPOTIFY');
    assert.equal(b.spotifyLinkText({ how: 'play' }), 'PLAY ON SPOTIFY');
    assert.equal(b.spotifyLinkText({ how: 'listen' }), 'LISTEN ON SPOTIFY');
    assert.equal(b.spotifyLinkText({ installed: false }), 'GET SPOTIFY FREE');
});
ok('covers: 4 px, 8 px on a large screen; Spotify’s CDN recognised', () => {
    assert.equal(b.coverRadius(390), 4);
    assert.equal(b.coverRadius(1440), 8);
    assert.ok(b.isSpotifyCover('https://i.scdn.co/image/abc'));
    assert.ok(!b.isSpotifyCover('https://example.com/i.scdn.co/x'));
});
ok('admin unchanged, strict account spared', () => {
    const cover = 'https://i.scdn.co/image/abc';
    b.setStrictProbe(() => false);
    assert.equal(b.strictCover(cover), false);
    assert.equal(b.capSpotifyRow(Array(30).fill(1)).length, 30);
    b.setStrictProbe(() => true);
    assert.equal(b.strictCover(cover), true);
    assert.equal(b.strictCover('https://example.com/a.jpg'), false);
    assert.equal(b.capSpotifyRow(Array(30).fill(1)).length, 20);
    b.setStrictProbe(null);
});}
