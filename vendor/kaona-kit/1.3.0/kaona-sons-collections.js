/* Kaona Sons, les collections 1.0.0 (facultatif) : les sons propres a chaque appli Kaona, et les choix de l'utilisateur.
   A copier avec kaona-sons.js (1.2.0 ou plus) dans vendor/kaona-kit/1.3.0/, et a charger APRES lui. Tant que l'appli
   n'appelle pas KaonaSons.collections(), rien ne change.

   Une appli a trois collections. Chacune joue toutes ses actions ; les melodies ne servent que dans une appli. Le survol
   et le clic se choisissent dans une liste commune a la suite. Tout est fabrique (Web Audio), aucun fichier audio.

   Usage :
     KaonaSons.collections('capture')                 active les sons de l'appli (flow, capture, files, frame, player, wheel)
     KaonaSons.collections('player', { volume: 100, clics: ['click-tab', 'click-menu'] })
        volume : la position du curseur qui rend le volume general du Kit (80 par defaut ; 100 : le curseur ne fait que baisser)
        clics  : les clics que l'appli distingue en plus du bouton ('click-tab', 'click-menu', 'click-delete')
        cibles : { 'click-tab': 'selecteur CSS', ... } pour reconnaitre ces clics autrement que par leur role ARIA
     Ensuite KaonaSons.jouer('notify'), ecouter(), les toasts... jouent la collection sans rien changer.
     Les sons propres a l'appli se jouent aussi par jouer() : 'start', 'stop' (Flow) ; 'shutter', 'rec' (Capture) ;
     'page', 'sign' (Files) ; 'snap', 'export' (Frame) ; 'add', 'like' (Player) ; 'step', 'wheel-open' (Wheel).

     const p = KaonaSons.perso                        les reglages (null tant qu'aucune appli n'est active)
     p.actions()   [{ id, groupe, genre, choix, options, importe, coupe }]
     p.choisir(id, option)   p.collection(id)   p.volume(0..100)   p.couper(id, vrai)   p.importer(id, fichier)
     p.retirer(id)   p.origine()   p.essayer(id)

   Ce qui est retenu : localStorage 'kaona:sons:perso' (les choix), 'kaona:sons:off' (la liste du Kit ; un son coupe a
   part y est note 'son:<id>'), et la base IndexedDB 'kaona-sons' (les sons importes, sur l'appareil seulement).
   Les autres fenetres de l'appli suivent : les choix sont relus a chaque son. */
(function () {
    'use strict';
    const G = globalThis;
    const S = G.KaonaSons;
    if (!S || typeof S._source !== 'function' || S.collections) return;
    const hz = (m) => 440 * 2 ** ((m - 69) / 12);

    /* ── Les briques, liees a un contexte et a une sortie ─────────────────────── */
    function briques(ctx, dest, buf, decalage) {
      const cote = (pan) => {
        if (!pan || !ctx.createStereoPanner) return dest;
        const p = ctx.createStereoPanner();
        p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(dest);
        return p;
      };
      const env = (g, t, pic, a, d) => {
        const p = Math.max(0.0002, pic);
        g.gain.value = 0;   // sans cela, le gain vaut 1 jusqu'a t : un echantillon peut passer a plein volume
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(p, t + a);
        g.gain.exponentialRampToValueAtTime(p * 0.001, t + a + d);
        g.gain.linearRampToValueAtTime(0, t + a + d + 0.025);
      };
      const osc = (t, fin, type, f) => {
        const o = ctx.createOscillator();
        o.type = type; o.frequency.setValueAtTime(f, t); o.start(t); o.stop(fin);
        return o;
      };
      const b = {
        ton(t, o) {
          const a = o.a || 0.003, x = osc(t, t + a + o.dur + 0.06, o.type || 'sine', o.f), g = ctx.createGain();
          if (o.f2) x.frequency.exponentialRampToValueAtTime(o.f2, t + (o.glisse || 0.04));
          env(g, t, o.pic || 0.1, a, o.dur); x.connect(g); g.connect(cote(o.pan));
        },
        bruit(t, o) {
          const a = o.a || 0.001, s = ctx.createBufferSource(), fl = ctx.createBiquadFilter(), g = ctx.createGain();
          s.buffer = buf;
          fl.type = o.type || 'bandpass'; fl.Q.value = o.q || 1; fl.frequency.setValueAtTime(o.f || 3000, t);
          if (o.f2) fl.frequency.exponentialRampToValueAtTime(o.f2, t + a + o.dur);
          env(g, t, o.pic || 0.1, a, o.dur); s.connect(fl); fl.connect(g); g.connect(cote(o.pan));
          s.start(t, decalage == null ? Math.random() * 0.6 : decalage); s.stop(t + a + o.dur + 0.06);
        },
        // une note modulee par une autre : claviers electriques, cristaux
        fm(t, o) {
          const a = o.a || 0.003, fin = t + a + o.dur + 0.06, p = osc(t, fin, 'sine', o.f), m = osc(t, fin, 'sine', o.f * o.r);
          const i = ctx.createGain(), g = ctx.createGain();
          i.gain.setValueAtTime(o.f * o.r * o.i, t); i.gain.exponentialRampToValueAtTime(o.f * o.r * o.i * 0.01, t + a + o.dur * (o.di || 0.5));
          m.connect(i); i.connect(p.frequency);
          env(g, t, o.pic || 0.1, a, o.dur); p.connect(g); g.connect(cote(o.pan));
        },
        // une voyelle : une source riche a travers trois resonances, qui glissent d'une bouche a l'autre
        voix(t, o) {
          const a = o.a || 0.02, s = osc(t, t + a + o.dur + 0.06, 'sawtooth', o.f), g = ctx.createGain();
          env(g, t, o.pic || 0.1, a, o.dur);
          o.de.forEach((f, k) => {
            const fl = ctx.createBiquadFilter(), v = ctx.createGain();
            fl.type = 'bandpass'; fl.Q.value = 7 + k * 2; fl.frequency.setValueAtTime(f, t);
            fl.frequency.exponentialRampToValueAtTime(o.vers[k], t + a + o.dur * 0.35);
            v.gain.value = [1, 0.5, 0.16][k]; s.connect(fl); fl.connect(v); v.connect(g);
          });
          g.connect(cote(o.pan));
        },
        // une note qui tremble de moins en moins : le ressort
        ressort(t, o) {
          const a = 0.003, fin = t + a + o.dur + 0.06, x = osc(t, fin, 'triangle', o.f), l = osc(t, fin, 'sine', o.v || 24);
          const i = ctx.createGain(), g = ctx.createGain();
          i.gain.setValueAtTime(o.f * 0.09, t); i.gain.exponentialRampToValueAtTime(o.f * 0.001, t + a + o.dur * 0.8);
          l.connect(i); i.connect(x.frequency);
          env(g, t, o.pic || 0.1, a, o.dur); x.connect(g); g.connect(cote(o.pan));
        },
      };
      return b;
    }

    /* ── Les matieres : comment chaque collection joue une note (b, depart, frequence, duree, force, cote) ── */
    const partiels = (l) => (b, t, f, d, p, c) => l.forEach(([k, v, dd]) => { if (f * k < 15000) b.ton(t, { f: f * k, dur: d * dd, pic: 0.1 * p * v, pan: c }); });
    const V = {
      // Flow : la voix
      voyelle: (b, t, f, d, p, c) => b.voix(t, { f: f / 2, de: [330, 760, 2300], vers: [640, 1150, 2600], dur: d, a: 0.025, pic: 0.3 * p, pan: c }),
      murmure: (b, t, f, d, p, c) => { b.ton(t, { f, dur: d, a: 0.035, pic: 0.07 * p, pan: c }); b.bruit(t, { f: f * 2, q: 9, dur: d * 0.7, a: 0.03, pic: 0.1 * p, pan: c }); },
      syllabe: (b, t, f, d, p, c) => { b.bruit(t, { f: 4200, q: 1.6, dur: 0.012, pic: 0.06 * p, pan: c }); b.voix(t + 0.012, { f: f / 2, de: [700, 1200, 2500], vers: [380, 2000, 2800], dur: d * 0.6, a: 0.006, pic: 0.3 * p, pan: c }); },
      // Capture : l'appareil photo
      obturateur: (b, t, f, d, p, c) => { b.bruit(t, { type: 'highpass', f: 3800, q: 0.7, dur: 0.012, pic: 0.03 * p, pan: c }); b.ton(t, { f: f * 1.02, dur: d * 1.2, pic: 0.06 * p, pan: c }); b.ton(t, { f: f * 2.09, dur: d * 0.9, pic: 0.05 * p, pan: c }); b.ton(t, { f: f * 3.43, dur: d * 0.45, pic: 0.022 * p, pan: c }); },
      miroir: (b, t, f, d, p, c) => { b.ton(t, { f: f / 3, f2: f / 4.5, glisse: 0.05, dur: 0.07, pic: 0.13 * p, pan: c }); b.bruit(t + 0.004, { f: 1900, q: 1.4, dur: 0.018, pic: 0.08 * p, pan: c }); b.ton(t + 0.01, { type: 'triangle', f, dur: d * 0.45, pic: 0.05 * p, pan: c }); },
      flash: (b, t, f, d, p, c) => { b.ton(t, { f: f * 0.72, f2: f, glisse: 0.09, dur: d * 0.8, a: 0.012, pic: 0.07 * p, pan: c }); b.ton(t, { f: f * 1.445, f2: f * 2.005, glisse: 0.09, dur: d * 0.5, a: 0.012, pic: 0.02 * p, pan: c }); },
      // Files : le papier et le bureau
      papier: (b, t, f, d, p, c) => { b.bruit(t, { f: 2200, f2: 5200, q: 0.9, dur: 0.07, a: 0.018, pic: 0.07 * p, pan: c }); b.ton(t + 0.03, { f: f / 2, dur: d * 0.7, a: 0.012, pic: 0.06 * p, pan: c }); },
      bois: partiels([[0.5, 1, 0.42], [1.21, 0.42, 0.2], [2.13, 0.2, 0.09], [4.6, 0.12, 0.04]]),
      tampon: (b, t, f, d, p, c) => { b.ton(t, { f: 170, f2: 82, glisse: 0.045, dur: 0.08, pic: 0.12 * p, pan: c }); b.bruit(t, { type: 'lowpass', f: 900, dur: 0.03, pic: 0.1 * p, pan: c }); b.ton(t + 0.045, { f: f * 1.5, dur: d * 0.8, pic: 0.035 * p, pan: c }); b.ton(t + 0.045, { f: f * 4.13, dur: d * 0.35, pic: 0.012 * p, pan: c }); },
      // Frame : le verre et la lumiere
      verre: partiels([[1, 0.8, 1], [2.32, 0.3, 0.62], [4.25, 0.13, 0.4], [6.63, 0.05, 0.22]]),
      pellicule: (b, t, f, d, p, c) => { for (let k = 0; k < 4; k++) b.bruit(t + k * 0.0417, { f: 1500, q: 2.2, dur: 0.013, pic: 0.05 * p * (1 - k * 0.2), pan: c }); b.ton(t, { type: 'triangle', f: f / 2, dur: d, a: 0.02, pic: 0.07 * p, pan: c }); },
      prisme: (b, t, f, d, p, c) => [1, 1.5, 2.25].forEach((k, i) => b.fm(t + i * 0.022, { f: f * k, r: 3.51, i: 0.5, dur: d * (0.9 - i * 0.2), pic: 0.055 * p / (1 + i * 0.6), pan: (c || 0) + (i - 1) * 0.45 })),
      // Player : les instruments
      clavier: (b, t, f, d, p, c) => { b.fm(t, { f: f / 2, r: 1, i: 0.9, dur: d * 1.1, pic: 0.1 * p, pan: c }); b.fm(t, { f: f / 2, r: 14, i: 0.05, dur: 0.12, pic: 0.05 * p, pan: c }); },
      nylon: (b, t, f, d, p, c) => { b.bruit(t, { f: 2600, q: 1.2, dur: 0.009, pic: 0.04 * p, pan: c }); [1, 0.55, 0.38, 0.2, 0.12, 0.07].forEach((v, k) => b.ton(t, { f: f / 2 * (k + 1) * (1 + k * k * 0.0004), dur: d / (1 + k * 0.7), a: 0.002, pic: 0.085 * p * v, pan: c })); },
      contrebasse: (b, t, f, d, p, c) => { b.ton(t, { type: 'triangle', f: f / 4, dur: d * 0.8, a: 0.006, pic: 0.17 * p, pan: c }); b.ton(t, { f: f / 2, dur: d * 0.4, a: 0.004, pic: 0.05 * p, pan: c }); b.bruit(t, { type: 'highpass', f: 5200, dur: 0.09, a: 0.012, pic: 0.018 * p, pan: -(c || 0) }); },
      // Wheel : ce qui tourne
      crans: (b, t, f, d, p, c) => { [0, 0.021, 0.047, 0.08].forEach((x, k) => b.bruit(t + x, { f: 2500 + k * 260, q: 5, dur: 0.009, pic: 0.08 * p * (1 - k * 0.18), pan: (c || 0) + (k - 1.5) * 0.18 })); b.ton(t + 0.08, { type: 'triangle', f: f * 0.75, dur: d * 0.6, a: 0.004, pic: 0.1 * p, pan: c }); },
      toupie: (b, t, f, d, p) => { const n = Math.max(3, Math.round(d / 0.05)); for (let k = 0; k < n; k++) b.ton(t + k * 0.048, { f, dur: 0.06, a: 0.012, pic: 0.08 * p * (1 - k / n) ** 1.3, pan: Math.sin(k * 1.25) * 0.75 }); },
      ressort: (b, t, f, d, p, c) => b.ressort(t, { f: f / 2, dur: d * 0.85, v: 22, pic: 0.1 * p, pan: c }),
    };

    // une partition : [depart en secondes, note MIDI, duree, force, cote]
    const joue = (v, l) => (b, t) => l.forEach(([dt, m, d, p, c]) => v(b, t + dt, hz(m), d, p == null ? 1 : p, c || 0));

    /* Une collection : sa note de base, son intervalle, et ses trois phrases a elle (notification, message, fini).
       defaut : la collection de depart, et les actions prises ailleurs. */
    const APPLIS = [
      { id: 'flow', defaut: { jeu: 'murmure' },
        propres: [['start', (v, r, u) => joue(v, [[0, r - 5, 0.16, 0.8], [0.09, r + u, 0.3, 1]])], ['stop', (v, r, u) => joue(v, [[0, r + u, 0.14, 0.8], [0.09, r - 5, 0.28, 0.9]])]],
        jeux: [
          { id: 'murmure', r: 77, u: 5, notify: [[0, 77, 0.55, 1], [0.16, 82, 0.8, 0.8]], message: [[0, 82, 0.3, 0.9, -0.2], [0.13, 77, 0.3, 0.8], [0.26, 84, 0.8, 0.9, 0.2]], done: [[0, 77, 0.2], [0.1, 84, 0.45]] },
          { id: 'voyelle', r: 65, u: 7, notify: [[0, 65, 0.75, 1]], message: [[0, 65, 0.3, 0.9, -0.15], [0.2, 75, 0.7, 1, 0.15]], done: [[0, 65, 0.18], [0.12, 69, 0.4]] },
          { id: 'syllabe', r: 70, u: 4, notify: [[0, 70, 0.3], [0.1, 70, 0.3, 0.7], [0.24, 74, 0.6]], message: [[0, 74, 0.25], [0.12, 70, 0.25], [0.24, 77, 0.6]], done: [[0, 70, 0.2], [0.08, 77, 0.4]] },
        ] },
      { id: 'capture', defaut: { jeu: 'obturateur' },
        propres: [['shutter', (v, r) => (b, t) => { b.bruit(t, { type: 'highpass', f: 4000, dur: 0.014, pic: 0.1 }); v(b, t + 0.05, hz(r), 0.12, 0.7, 0); b.bruit(t + 0.062, { type: 'highpass', f: 2600, dur: 0.022, pic: 0.08 }); }], ['rec', (v, r) => joue(v, [[0, r, 0.14, 0.7], [0.16, r, 0.14, 0.7], [0.32, r + 12, 0.35, 1]])]],
        jeux: [
          { id: 'obturateur', r: 72, u: 7, notify: [[0, 72, 0.5, 1, -0.1], [0.075, 79, 1.1, 1, 0.1]], message: [[0, 79, 0.4], [0.07, 79, 0.4, 0.7], [0.21, 84, 1.1]], done: [[0, 72, 0.25], [0.055, 84, 0.7]] },
          { id: 'miroir', r: 67, u: 5, notify: [[0, 67, 0.4], [0.13, 69, 0.8]], message: [[0, 74, 0.3], [0.1, 67, 0.3], [0.2, 72, 0.8]], done: [[0, 67, 0.2], [0.09, 71, 0.5]] },
          { id: 'flash', r: 84, u: 3, notify: [[0, 84, 0.9]], message: [[0, 84, 0.3, 0.8, -0.2], [0.15, 83, 0.8, 1, 0.2]], done: [[0, 81, 0.15], [0.08, 88, 0.45]] },
        ] },
      { id: 'files', defaut: { jeu: 'tampon', sauf: { sign: 'papier' } },
        propres: [['page', (v, r) => (b, t) => { b.bruit(t, { f: 1500, f2: 4600, q: 0.8, dur: 0.13, a: 0.05, pic: 0.08, pan: 0.3 }); v(b, t + 0.12, hz(r), 0.1, 0.5, -0.2); }], ['sign', (v, r, u) => (b, t) => { b.bruit(t, { f: 3000, f2: 5200, q: 2.5, dur: 0.1, a: 0.03, pic: 0.05, pan: -0.3 }); b.bruit(t + 0.13, { f: 4800, f2: 2600, q: 2.5, dur: 0.12, a: 0.03, pic: 0.05, pan: 0.2 }); v(b, t + 0.3, hz(r + u), 0.45, 1, 0); }]],
        jeux: [
          { id: 'papier', r: 79, u: 4, notify: [[0, 79, 0.5, 1, -0.2], [0.17, 83, 0.8, 0.9, 0.2]], message: [[0, 86, 0.3], [0.14, 83, 0.3], [0.28, 79, 0.7]], done: [[0, 79, 0.2], [0.11, 86, 0.45]] },
          { id: 'bois', r: 74, u: 5, notify: [[0, 74, 0.9], [0.12, 81, 0.9, 0.85], [0.24, 79, 1.3, 0.95]], message: [[0, 81, 0.8], [0.09, 79, 0.8, 0.7], [0.27, 86, 1.3]], done: [[0, 74, 0.7], [0.08, 79, 1]] },
          { id: 'tampon', r: 76, u: 7, notify: [[0, 76, 1.1]], message: [[0, 76, 0.4], [0.16, 84, 1.1]], done: [[0, 83, 0.6]] },
        ] },
      { id: 'frame', defaut: { jeu: 'verre' },
        propres: [['snap', (v, r) => joue(v, [[0, r + 7, 0.07, 0.6]])], ['export', (v, r, u) => joue(v, [[0, r - 5, 0.3, 0.8, -0.3], [0.09, r, 0.35, 0.9], [0.18, r + u, 0.9, 1, 0.3]])]],
        jeux: [
          { id: 'verre', r: 88, u: 3, notify: [[0, 88, 0.9, 1, -0.15], [0.21, 97, 1.2, 0.7, 0.15]], message: [[0, 91, 0.6], [0.1, 88, 0.6], [0.2, 91, 0.6], [0.3, 95, 1.1]], done: [[0, 88, 0.3], [0.09, 91, 0.7]] },
          { id: 'pellicule', r: 76, u: 4, notify: [[0, 76, 0.45], [0.25, 71, 0.9]], message: [[0, 71, 0.3], [0.17, 76, 0.3], [0.34, 80, 0.8]], done: [[0, 76, 0.25], [0.17, 80, 0.5]] },
          { id: 'prisme', r: 81, u: 7, notify: [[0, 81, 1.1]], message: [[0, 81, 0.5, 0.9], [0.18, 76, 1, 0.9]], done: [[0, 78, 0.25], [0.1, 81, 0.6]] },
        ] },
      { id: 'player', defaut: { jeu: 'clavier' },
        propres: [['add', (v, r, u) => joue(v, [[0, r, 0.12, 0.7], [0.07, r + u, 0.3, 0.9]])], ['like', (v, r) => joue(v, [[0, r + 4, 0.14, 0.9], [0.13, r + 4, 0.14, 0.6], [0.26, r + 11, 0.6, 1]])]],
        jeux: [
          { id: 'clavier', r: 81, u: 3, notify: [[0, 81, 1.1, 0.7, -0.2], [0.02, 88, 1.1, 0.6], [0.04, 91, 1.2, 0.6, 0.2]], message: [[0, 88, 0.4], [0.13, 91, 0.4], [0.26, 86, 1.1]], done: [[0, 81, 0.5, 0.8], [0.02, 85, 0.6, 0.8], [0.12, 93, 0.8, 0.7]] },
          { id: 'nylon', r: 76, u: 5, notify: [[0, 69, 0.8, 0.9, -0.2], [0.055, 76, 0.8, 0.8], [0.11, 83, 1.2, 0.8, 0.2]], message: [[0, 81, 0.5], [0.15, 79, 0.5], [0.3, 76, 1.1]], done: [[0, 76, 0.4], [0.07, 85, 0.8]] },
          { id: 'contrebasse', r: 81, u: 7, notify: [[0, 81, 0.5], [0.19, 84, 0.9]], message: [[0, 88, 0.35], [0.14, 86, 0.35], [0.28, 81, 0.9]], done: [[0, 81, 0.25], [0.11, 93, 0.6]] },
        ] },
      { id: 'wheel', defaut: { jeu: 'toupie' },
        propres: [['step', (v, r) => (b, t) => { b.bruit(t, { f: 2800, q: 4, dur: 0.008, pic: 0.05 }); v(b, t + 0.004, hz(r), 0.07, 0.6, 0); }], ['wheel-open', (v, r, u) => joue(v, [[0, r - 12, 0.1, 0.6, -0.4], [0.05, r - 5, 0.12, 0.7], [0.1, r, 0.25, 0.9, 0.4]])]],
        jeux: [
          { id: 'crans', r: 74, u: 5, notify: [[0, 74, 0.6], [0.2, 86, 1]], message: [[0, 78, 0.4], [0.16, 81, 0.4], [0.32, 74, 1]], done: [[0, 78, 0.8]] },
          { id: 'toupie', r: 86, u: 7, notify: [[0, 86, 0.7]], message: [[0, 86, 0.3], [0.2, 83, 0.7]], done: [[0, 81, 0.15], [0.1, 86, 0.4]] },
          { id: 'ressort', r: 74, u: 3, notify: [[0, 79, 0.8]], message: [[0, 74, 0.35], [0.18, 81, 0.35, 0.8], [0.36, 86, 0.8]], done: [[0, 74, 0.2], [0.09, 82, 0.5]] },
        ] },
    ];

    /* Les petits gestes d'une collection : sa matiere, sa note, son intervalle. */
    function gestes(v, j) {
      const { r, u } = j;
      return {
        notify: joue(v, j.notify), message: joue(v, j.message), done: joue(v, j.done),
        error: joue(v, [[0, r - 12, 0.16, 1], [0.12, r - 13, 0.3, 1]]),
        cancel: joue(v, [[0, r, 0.12, 0.75], [0.08, r - u, 0.26, 0.75]]),
        copy: (b, t) => { b.bruit(t, { type: 'highpass', f: 5200, dur: 0.006, pic: 0.04 }); v(b, t + 0.018, hz(r + 12), 0.1, 0.7, 0); },
        'toggle-on': joue(v, [[0, r, 0.06, 0.6], [0.055, r + u, 0.16, 0.8]]),
        'toggle-off': joue(v, [[0, r + u, 0.06, 0.6], [0.055, r, 0.14, 0.7]]),
        open: (b, t) => { b.bruit(t, { f: 800, f2: 3400, q: 1.1, dur: 0.14, a: 0.04, pic: 0.035 }); v(b, t + 0.06, hz(r + u), 0.2, 0.45, 0); },
        close: (b, t) => { b.bruit(t, { f: 3200, f2: 700, q: 1.1, dur: 0.12, a: 0.02, pic: 0.035 }); v(b, t + 0.03, hz(r - 5), 0.18, 0.45, 0); },
        drop: joue(v, [[0, r + 7, 0.05, 0.6], [0.035, r - 5, 0.2, 0.8]]),
      };
    }

    /* ── Le survol et le clic : les memes choix dans toutes les applis. [id, niveau, recette] ─────────────────── */
    const COMMUNS = {
      hover: [
        ['grain', 1, (b, t) => b.bruit(t, { type: 'highpass', f: 7500, q: 0.7, dur: 0.007, pic: 0.05 })],
        ['plume', 0.899, (b, t) => b.bruit(t, { f: 5200, f2: 7600, q: 1.2, dur: 0.03, a: 0.012, pic: 0.05 })],
        ['poussiere', 2.615, (b, t) => b.bruit(t, { f: 2300, q: 1.6, dur: 0.009, pic: 0.07 })],
        ['perle', 0.88, (b, t) => b.ton(t, { f: 2637, dur: 0.028, a: 0.002, pic: 0.03 })],
        ['ongle', 1.742, (b, t) => { b.bruit(t, { f: 3400, q: 5, dur: 0.008, pic: 0.1 }); b.ton(t, { f: 940, dur: 0.014, pic: 0.02 }); }],
        ['velours', 0.504, (b, t) => b.ton(t, { f: 392, dur: 0.035, a: 0.006, pic: 0.06 })],
      ],
      click: [
        ['double', 1, (b, t) => [0, 0.12].forEach((x) => b.bruit(t + x, { type: 'highpass', f: 7500, q: 0.7, dur: 0.007, pic: 0.05 }))],
        ['touche', 0.982, (b, t) => { b.bruit(t, { f: 2700, q: 1.3, dur: 0.012, pic: 0.12 }); b.ton(t, { f: 210, f2: 150, dur: 0.03, pic: 0.06 }); b.bruit(t + 0.055, { f: 3900, q: 2, dur: 0.007, pic: 0.05 }); }],
        ['galet', 0.736, (b, t) => { b.ton(t, { f: 1180, f2: 1060, dur: 0.03, a: 0.001, pic: 0.08 }); b.ton(t, { f: 2710, dur: 0.012, a: 0.001, pic: 0.04 }); }],
        ['bille', 0.89, (b, t) => [[0, 1], [0.06, 0.5], [0.095, 0.25]].forEach(([x, p]) => b.ton(t + x, { f: 1900, f2: 1700, dur: 0.018, a: 0.001, pic: 0.07 * p }))],
        ['feutre', 0.54, (b, t) => { b.ton(t, { f: 330, dur: 0.05, a: 0.003, pic: 0.1 }); b.bruit(t, { type: 'lowpass', f: 1200, dur: 0.012, pic: 0.08 }); }],
        ['bulle', 0.548, (b, t) => b.ton(t, { f: 520, f2: 1250, glisse: 0.035, dur: 0.045, a: 0.003, pic: 0.1 })],
        ['levier', 1.266, (b, t) => { b.bruit(t, { f: 4600, q: 3, dur: 0.009, pic: 0.12 }); b.ton(t + 0.012, { f: 3120, dur: 0.03, a: 0.001, pic: 0.02 }); b.ton(t + 0.012, { f: 1640, dur: 0.022, a: 0.001, pic: 0.035 }); }],
        ['crayon', 3.315, (b, t) => { b.bruit(t, { f: 1700, f2: 3600, q: 1.8, dur: 0.02, a: 0.004, pic: 0.09 }); }],
      ],
    };
    const COMMUN_DEFAUT = { hover: 'velours', click: 'double' };

    /* Le niveau de chaque son, mesure pour qu'ils aient tous la meme force. Dans l'ordre : ORDRE, puis les deux propres. */
    const ORDRE = ['notify', 'message', 'done', 'error', 'cancel', 'copy', 'toggle-on', 'toggle-off', 'open', 'close', 'drop'];
    const NIVEAUX = {
        murmure: [0.703, 1.084, 0.777, 0.701, 0.671, 0.754, 0.535, 0.543, 0.719, 0.711, 0.746, 0.63, 0.667],
        voyelle: [0.835, 1.314, 1.228, 1.442, 1.089, 0.883, 0.987, 0.849, 1.252, 1.044, 1.237, 1.075, 1.131],
        syllabe: [1.265, 1.392, 1.524, 1.923, 1.648, 1.646, 1.099, 1.187, 1.231, 1.406, 1.892, 1.236, 1.462],
        obturateur: [0.656, 0.576, 0.591, 0.751, 0.736, 0.95, 0.604, 0.658, 0.739, 0.774, 0.865, 0.917, 0.68],
        miroir: [0.871, 1.039, 1.015, 0.948, 0.769, 0.87, 0.571, 0.57, 0.851, 0.874, 0.847, 0.875, 0.881],
        flash: [0.748, 1.34, 0.935, 0.855, 0.829, 0.957, 0.692, 0.713, 0.882, 0.862, 0.955, 0.954, 0.76],
        papier: [1.427, 1.153, 1.17, 1.005, 0.968, 1.269, 0.803, 0.804, 1.049, 0.956, 1.099, 1.186, 1.216],
        bois: [0.552, 0.739, 0.627, 0.925, 0.893, 1.245, 0.778, 0.791, 0.957, 0.903, 1.05, 1.188, 0.997],
        tampon: [1.008, 1.092, 1.198, 0.789, 0.744, 0.864, 0.557, 0.55, 0.807, 0.757, 0.797, 1.048, 1.062],
        verre: [0.738, 0.438, 0.535, 0.697, 0.63, 0.774, 0.522, 0.562, 0.63, 0.707, 0.76, 0.64, 0.641],
        pellicule: [0.925, 1.128, 1.229, 0.981, 0.941, 1.273, 0.797, 0.807, 1.018, 0.944, 1.086, 0.958, 1.141],
        prisme: [0.872, 1.278, 1.118, 1.22, 1.175, 1.366, 0.905, 1.006, 1.063, 1.121, 1.377, 1.186, 0.985],
        clavier: [0.511, 0.5, 0.476, 0.484, 0.47, 0.682, 0.384, 0.42, 0.546, 0.488, 0.545, 0.389, 0.511],
        nylon: [0.506, 0.595, 0.533, 0.658, 0.661, 0.965, 0.592, 0.629, 0.721, 0.728, 0.803, 0.549, 0.601],
        contrebasse: [0.416, 0.467, 0.471, 0.519, 0.484, 0.699, 0.414, 0.426, 0.527, 0.53, 0.564, 0.397, 0.463],
        crans: [0.742, 0.914, 0.968, 0.951, 0.953, 1.34, 0.838, 0.867, 1.018, 0.954, 1.128, 0.869, 0.819],
        toupie: [1.127, 1.406, 1.181, 0.978, 0.843, 0.757, 0.558, 0.559, 0.774, 0.86, 0.839, 0.523, 0.56],
        ressort: [0.747, 0.874, 0.886, 0.86, 0.844, 1.253, 0.757, 0.787, 0.918, 0.87, 1.012, 0.809, 0.729],
    };

    /* ── L'appli active ───────────────────────────────────────────────────────── */
    const GROUPES = { hover: ['hover'], click: ['click'], toggles: ['toggle-on', 'toggle-off'], notify: ['notify', 'message'],
        feedback: ['done', 'copy', 'cancel', 'error'], windows: ['open', 'close', 'drop'] };
    // un son propre qui remplace un son du Kit : ce qui etait coupe avant le reste (repris une seule fois)
    const VENU_DE = { shutter: 'windows', rec: 'toggles', sign: 'feedback', export: 'feedback', step: 'hover', 'wheel-open': 'windows', add: 'windows', like: 'windows' };
    const LIMITE = { hover: 0.3, click: 0.6, notify: 5, message: 5 };   // secondes gardees d'un son importe
    const CIBLES = {
        'click-delete': '[data-kaona-clic="delete"], [data-danger], .is-danger, .danger',
        'click-menu': '[data-kaona-clic="menu"], [role="menu"], [role^="menuitem"]',
        'click-tab': '[data-kaona-clic="tab"], [role="tab"], [role="option"], [role="radio"], nav',
    };
    const CLE = 'kaona:sons:perso';
    let appli = null, repere = 80, clics = [], cibles = CIBLES;
    let recettes = null;            // Map « collection/action » → fonction (b, t)
    let texte = '', etat = null;    // les choix lus, et le texte dont ils viennent
    let memoire = null;             // sans localStorage : les choix de cette fenetre
    const tampons = new Map();      // action → { nom, tampon } : les sons importes, prets a jouer
    let tamponsLus = '';            // l'etat des imports (rev) deja charge
    let dernierEssai = 0;

    const neuf = () => ({ vol: repere, jeu: appli.defaut.jeu, ch: {}, rev: 0 });
    // les choix, relus a chaque son (quelques octets ; le JSON n'est refait que si le texte a change)
    function lire() {
        if (memoire) return memoire;
        let brut = null;
        try { brut = G.localStorage ? G.localStorage.getItem(CLE) : null; } catch (e) { return etat || (etat = neuf()); }
        if (etat && brut === texte) return etat;
        texte = brut;
        etat = neuf();
        try {
            const x = JSON.parse(brut || '{}');
            if (x && typeof x === 'object') {
                if (typeof x.vol === 'number' && x.vol >= 0 && x.vol <= 100) etat.vol = x.vol;
                if (appli.jeux.some((j) => j.id === x.jeu)) etat.jeu = x.jeu;
                if (x.ch && typeof x.ch === 'object') Object.keys(x.ch).forEach((k) => { if (genre(k) && (x.ch[k] === 'perso' || options(k).includes(x.ch[k]))) etat.ch[k] = x.ch[k]; });
                etat.rev = +x.rev || 0;
            }
        } catch (e) { /* choix abimes : ceux de depart */ }
        chargerImports();
        return etat;
    }
    function ecrire(e) {
        const t = JSON.stringify(e);
        try {
            if (!G.localStorage) throw new Error('pas de stockage');
            G.localStorage.setItem(CLE, t);
            memoire = null; texte = t; etat = e;
        } catch (x) { memoire = etat = e; }
        S._prevenir();
    }
    const changer = (f) => { const e = lire(), n = { vol: e.vol, jeu: e.jeu, ch: Object.assign({}, e.ch), rev: e.rev }; f(n); ecrire(n); };

    // le genre d'une action : 'hover', 'click' (les choix communs), 'jeu' (une collection), '' si l'appli ne la connait pas
    function genre(id) {
        if (id === 'hover') return 'hover';
        if (id === 'click' || clics.includes(id)) return 'click';
        return ORDRE.includes(id) || appli.propres.some((p) => p[0] === id) ? 'jeu' : '';
    }
    const options = (id) => { const g = genre(id); return g === 'jeu' ? appli.jeux.map((j) => j.id) : g ? COMMUNS[g].map((c) => c[0]) : []; };
    function origine(id) {
        const g = genre(id), e = etat || neuf();
        if (g !== 'jeu') return COMMUN_DEFAUT[g];
        const d = appli.defaut;
        return (e.jeu === d.jeu && d.sauf && d.sauf[id]) || e.jeu;
    }
    const choix = (id) => { const e = lire(); return e.ch[id] || origine(id); };

    function preparer() {
        recettes = new Map();
        appli.jeux.forEach((j) => {
            const v = V[j.id], g = gestes(v, j);
            appli.propres.forEach((p) => { g[p[0]] = p[1](v, j.r, j.u); });
            ORDRE.concat(appli.propres.map((p) => p[0])).forEach((id, n) => recettes.set(j.id + '/' + id, [NIVEAUX[j.id][n], g[id]]));
        });
        ['hover', 'click'].forEach((k) => COMMUNS[k].forEach((c) => recettes.set(k + ':' + c[0], [c[1], c[2]])));
    }
    // un son pret pour kaona-sons.js : { niveau, duree, survol, jouer(ctx, sortie, bruit, depart, decalage) }
    function fabriquer(id, option, force) {
        const g = genre(id), survol = id === 'hover' || id === 'step';
        if (option === 'perso') {
            const p = tampons.get(id);
            if (p) return { niveau: force, duree: p.tampon.duration, survol, jouer: (ctx, sortie, bruit, t) => { const s = ctx.createBufferSource(); s.buffer = p.tampon; s.connect(sortie); s.start(t); } };
            option = origine(id);   // le son importe manque (efface, ou pas encore lu) : celui d'origine
        }
        const r = recettes.get(g === 'jeu' ? option + '/' + id : g + ':' + option);
        return r ? { niveau: r[0] * force, duree: 2.5, survol, jouer: (ctx, sortie, bruit, t, decalage) => r[1](briques(ctx, sortie, bruit, decalage), t) } : null;
    }
    // le clic d'un onglet, d'un menu ou d'une suppression : reconnu par l'element du geste en cours
    function clicDe(o) {
        if (!clics.length) return 'click';
        const e = G.event, el = (o && o.el) || (e && /^(click|pointer|mouse|key)/.test(e.type) ? e.target : null);
        if (!el || !el.closest) return 'click';
        return ['click-delete', 'click-menu', 'click-tab'].find((k) => { try { return clics.includes(k) && el.closest(cibles[k]); } catch (x) { return false; } }) || 'click';
    }
    // appele par jouer() et jouerBrut() ; filtrer : le son peut etre coupe a part
    function source(id, filtrer, o) {
        if (!appli) return null;
        if (id === 'chime') id = 'message';
        if (id === 'click' && !(o && o.essai)) id = clicDe(o);
        if (!genre(id)) return null;
        if (filtrer && (S.groupeCoupe('son:' + id) || (estPropre(id) && S.groupeCoupe('app')))) return { muet: true };
        const e = lire();
        const c = fabriquer(id, choix(id), e.vol / repere);
        if (c) c.propre = estPropre(id);
        return c;
    }
    const estPropre = (id) => appli.propres.some((p) => p[0] === id);

    /* ── Les sons importes : une base sur l'appareil, une ligne par action ─────── */
    function base(mode, f) {
        return new Promise((ok, non) => {
            let q;
            try { q = G.indexedDB.open('kaona-sons', 1); } catch (e) { non(e); return; }
            q.onupgradeneeded = () => q.result.createObjectStore('sons');
            q.onerror = () => non(q.error);
            q.onsuccess = () => {
                const d = q.result;
                try {
                    const tr = d.transaction('sons', mode), r = f(tr.objectStore('sons'));
                    tr.oncomplete = () => { d.close(); ok(r && r.result); };
                    tr.onabort = tr.onerror = () => { d.close(); non(tr.error); };
                } catch (e) { d.close(); non(e); }
            };
        });
    }
    function poser(id, x) {
        const b = new G.AudioBuffer({ length: x.canaux[0].length, numberOfChannels: x.canaux.length, sampleRate: x.frequence });
        x.canaux.forEach((c, n) => b.copyToChannel(c, n));
        tampons.set(id, { nom: String(x.nom), tampon: b });
    }
    // charge les sons importes s'il y en a (au demarrage, ou apres un changement fait dans une autre fenetre)
    function chargerImports() {
        const e = etat, clef = String(e.rev);
        if (!e.rev || clef === tamponsLus) return;
        tamponsLus = clef;
        base('readonly', (s) => { const lus = []; s.openCursor().onsuccess = (v) => { const c = v.target.result; if (c) { lus.push([c.key, c.value]); c.continue(); } }; return { result: lus }; })
            .then((lus) => {
                if (tamponsLus !== clef) return;
                tampons.clear();
                lus.forEach(([k, x]) => { try { poser(k, x); } catch (y) { /* une ligne abimee : le son d'origine */ } });
                S._prevenir();
            }).catch(() => { /* pas de base : les sons d'origine */ });
    }
    const erreur = (code) => Object.assign(new Error('KaonaSons: ' + code), { code });
    /* Prepare un son importe : saute le silence du debut, coupe a la limite, adoucit les bords, et le met a la force des
       autres. Codes d'erreur : 'gros' (plus de 10 Mo), 'lecture', 'silence', 'stockage'. */
    async function importer(id, fichier) {
        const g = genre(id);
        if (!g || !fichier) throw erreur('lecture');
        if (fichier.size > 10 * 1024 * 1024) throw erreur('gros');
        let b;
        try {
            const OAC = G.OfflineAudioContext || G.webkitOfflineAudioContext;
            b = await new OAC(1, 1, 48000).decodeAudioData(await fichier.arrayBuffer());
        } catch (e) { throw erreur('lecture'); }
        const sr = b.sampleRate, voies = [0, 1].slice(0, Math.min(2, b.numberOfChannels)).map((n) => b.getChannelData(n));
        let d = 0;
        while (d < b.length && voies.every((v) => Math.abs(v[d]) < 0.004)) d++;
        if (d >= b.length) throw erreur('silence');
        const n = Math.min(b.length - d, Math.floor(limite(id) * sr)), monte = Math.min(n / 4, sr * 0.004), descend = Math.min(n / 3, sr * 0.06);
        const canaux = voies.map((v) => {
            const c = v.slice(d, d + n);
            for (let k = 0; k < monte; k++) c[k] *= k / monte;
            for (let k = 0; k < descend; k++) c[n - 1 - k] *= k / descend;
            return c;
        });
        // la force : la plus grande energie sur 0,2 s, comparee a celle des sons du Kit ; jamais de crete au-dessus de 0,5
        const large = Math.floor(sr * 0.2);
        let somme = 0, max = 0, crete = 0;
        for (let k = 0; k < n; k++) {
            canaux.forEach((c) => { somme += c[k] * c[k] / canaux.length; if (k >= large) somme -= c[k - large] * c[k - large] / canaux.length; crete = Math.max(crete, Math.abs(c[k])); });
            max = Math.max(max, somme);
        }
        if (!crete) throw erreur('silence');
        const vise = g === 'hover' || id === 'step' ? 0.008 : g === 'click' ? 0.016 : 0.05, gain = Math.min(vise / Math.sqrt(max / large), 0.5 / crete);
        canaux.forEach((c) => { for (let k = 0; k < n; k++) c[k] *= gain; });
        const x = { nom: String(fichier.name || '').replace(/\.[^.]+$/, '').slice(0, 40) || '♪', frequence: sr, canaux };
        try { await base('readwrite', (s) => s.put(x, id)); } catch (e) { throw erreur('stockage'); }
        poser(id, x);
        noter((e) => { e.ch[id] = 'perso'; });
    }
    // un import change : « rev » dit aux autres fenetres de relire la base
    function noter(f) { changer((e) => { f(e); e.rev = Math.max(Date.now(), e.rev + 1); tamponsLus = String(e.rev); }); }
    const limite = (id) => LIMITE[id] || LIMITE[genre(id)] || (id === 'step' ? 0.3 : 2);

    /* ── Les reglages ─────────────────────────────────────────────────────────── */
    const PERSO = {
        appli: () => appli.id,
        collections: () => appli.jeux.map((j) => j.id),
        // la collection choisie ; '' quand l'utilisateur a melange
        collection(id) {
            if (id !== undefined && appli.jeux.some((j) => j.id === id)) changer((e) => { e.jeu = id; Object.keys(e.ch).forEach((k) => { if (genre(k) === 'jeu') delete e.ch[k]; }); });
            const e = lire();
            return Object.keys(e.ch).some((k) => genre(k) === 'jeu') ? '' : e.jeu;
        },
        volume(v) {
            if (typeof v === 'number' && isFinite(v)) changer((e) => { e.vol = Math.round(Math.max(0, Math.min(100, v))); });
            return lire().vol;
        },
        actions() {
            const l = [];
            const dans = (groupe, ids) => ids.forEach((id) => l.push({ id, groupe, genre: genre(id), choix: choix(id), options: options(id), importe: tampons.has(id) ? tampons.get(id).nom : '', limite: limite(id), coupe: S.groupeCoupe('son:' + id) }));
            Object.keys(GROUPES).forEach((g) => dans(g, g === 'click' ? GROUPES.click.concat(clics) : GROUPES[g]));
            dans('app', appli.propres.map((p) => p[0]));
            return l;
        },
        choisir(id, option) {
            if (!genre(id) || (option === 'perso' ? !tampons.has(id) : !options(id).includes(option))) return false;
            changer((e) => { delete e.ch[id]; if (option !== origine(id)) e.ch[id] = option; });
            return true;
        },
        couper: (id, b) => S.couperGroupe('son:' + id, b),
        importer,
        async retirer(id) {
            try { await base('readwrite', (s) => s.delete(id)); } catch (e) { /* deja parti */ }
            tampons.delete(id);
            noter((e) => { if (e.ch[id] === 'perso') delete e.ch[id]; });
        },
        // les sons d'origine : les choix et les sons coupes a part (les types coupes restent, les sons importes aussi)
        origine() {
            PERSO.actions().forEach((a) => { if (a.coupe) S.couperGroupe('son:' + a.id, false); });
            changer((e) => { const n = neuf(); n.rev = e.rev; Object.assign(e, n); });
        },
        // le son d'une action, pour l'ecouter : meme si elle est coupee a part (jamais si tout est coupe)
        essayer(id) {
            const t = Date.now();
            if (!genre(id) || t - dernierEssai < 45) return false;
            dernierEssai = t;
            return S.jouerBrut(id, { essai: id });
        },
    };

    function collections(id, o) {
        if (id === undefined) return appli ? appli.id : '';
        const a = APPLIS.find((x) => x.id === id);
        if (!a) return '';
        o = o || {};
        appli = a;
        repere = typeof o.volume === 'number' && o.volume > 0 && o.volume <= 100 ? o.volume : 80;
        clics = (Array.isArray(o.clics) ? o.clics : []).filter((k) => CIBLES[k]);
        cibles = Object.assign({}, CIBLES, o.cibles);
        preparer();
        etat = null; texte = ''; memoire = null;
        let premiere = false;
        try { premiere = !!G.localStorage && G.localStorage.getItem(CLE) === null; } catch (e) { /* rien */ }
        lire();
        // la premiere fois : un type deja coupe garde muets les sons propres qui en viennent
        if (premiere) {
            a.propres.forEach((p) => { if (VENU_DE[p[0]] && S.groupeCoupe(VENU_DE[p[0]])) S.couperGroupe('son:' + p[0], true); });
            try { G.localStorage.setItem(CLE, '{}'); } catch (e) { /* rien */ }
        }
        S._source(source);
        S.perso = PERSO;
        return a.id;
    }
    // une autre fenetre a change les choix : les reglages ouverts suivent, et les imports sont relus
    try { G.addEventListener('storage', (e) => { if (appli && (e.key === CLE || e.key === null)) { lire(); S._prevenir(); } }); } catch (e) { /* rien */ }

    S.collections = collections;
    // pour les essais : toutes les cles, et le rendu d'un son sans le jouer
    S._collections = {
        applis: () => APPLIS.map((a) => ({ id: a.id, jeux: a.jeux.map((j) => ({ id: j.id, notify: j.notify, message: j.message, done: j.done })), propres: a.propres.map((p) => p[0]) })),
        communs: () => ({ hover: COMMUNS.hover.map((c) => c[0]), click: COMMUNS.click.map((c) => c[0]) }),
        actions: ORDRE.slice(),
        rendre: (id, option, o) => S._rendre('', Object.assign({}, o, { son: fabriquer(id, option, 1) })),
    };
})();
