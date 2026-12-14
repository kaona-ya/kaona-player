// After a song opened with Kaona Player (gio open): the mode it brought, and what the Music frame asks
// (drop.js: a song outside the library's folders is read once its folder is added, which Kaona asks first).
// Nothing answers the question: no song is read.
const doc = document.getElementById('frame-music').contentDocument;
const ask = doc && doc.querySelector('.ask__text');
console.log('[essai] fichier : mode ' + window.kaonaPlayer.mode + ', dialogue : ' + (ask ? ask.textContent : 'aucun'));
