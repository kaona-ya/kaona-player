// Les radios en direct (Lucas, 21 nov. : « NTS, FIP, Radio Nova et autres radios indépendantes […] un onglet Radio
// dans le sous-menu Plus »). Leurs flux officiels, publics, ceux que chaque radio donne à tout lecteur (Icecast) :
// rien n'est extrait d'un service ni enregistré. Une radio jouée est un titre « de passage » pour le lecteur
// (`radio:<id>`, src/hosts/host-common.js), hors bibliothèque, écoutes et scrobbles, comme « Écouter ensemble ».
// Il peut en ajouter une à lui (un flux https), gardée sur cet appareil (réglage `radios:custom`).
//
// Flux vérifiés le 21 nov. 2026 (réponse audio, sans lecture). Pur : lu par les tests de Node.

// Their logos (Lucas, 21 nov. : « les vrais logos des radios à la place des lettres »), each taken from the radio's
// own site (its apple-touch-icon or the logo of its pages) and kept in the app: nothing is asked of a radio's site
// to draw the page. NTS's two channels share one, FIP's webradios too. A station he added keeps its initials.
export const LOGOS = {
    nts: new URL('./radio-logos/nts.png', import.meta.url).href,
    fip: new URL('./radio-logos/fip.svg', import.meta.url).href,
    nova: new URL('./radio-logos/nova.png', import.meta.url).href,
    meuh: new URL('./radio-logos/meuh.png', import.meta.url).href,
    kiosk: new URL('./radio-logos/kiosk.png', import.meta.url).href,
    refuge: new URL('./radio-logos/refuge.png', import.meta.url).href,
    rinse: new URL('./radio-logos/rinse.png', import.meta.url).href,
    dublab: new URL('./radio-logos/dublab.png', import.meta.url).href,
    kexp: new URL('./radio-logos/kexp.png', import.meta.url).href,
    // 22 Nov. 2026 (Lucas: « les logos »): from each radio's site (apple-touch-icon, manifest, logo of its pages),
    // SomaFM's and laut.fm's own station images; drawn at 256 px on the radio's colour. FluxFM keeps its initials.
    ahfm: new URL('./radio-logos/ahfm.webp', import.meta.url).href,
    bassdrive: new URL('./radio-logos/bassdrive.webp', import.meta.url).href,
    bristolsound: new URL('./radio-logos/bristolsound.webp', import.meta.url).href,
    bytefm: new URL('./radio-logos/bytefm.webp', import.meta.url).href,
    campuslille: new URL('./radio-logos/campuslille.webp', import.meta.url).href,
    campusparis: new URL('./radio-logos/campusparis.webp', import.meta.url).href,
    cashmere: new URL('./radio-logos/cashmere.webp', import.meta.url).href,
    couleur3: new URL('./radio-logos/couleur3.webp', import.meta.url).href,
    dlfnova: new URL('./radio-logos/dlfnova.webp', import.meta.url).href,
    dnbradio: new URL('./radio-logos/dnbradio.webp', import.meta.url).href,
    dopesoundz: new URL('./radio-logos/dopesoundz.webp', import.meta.url).href,
    draingang: new URL('./radio-logos/draingang.webp', import.meta.url).href,
    egofm: new URL('./radio-logos/egofm.webp', import.meta.url).href,
    flora: new URL('./radio-logos/flora.webp', import.meta.url).href,
    flyfm: new URL('./radio-logos/flyfm.webp', import.meta.url).href,
    fm4: new URL('./radio-logos/fm4.webp', import.meta.url).href,
    foundation: new URL('./radio-logos/foundation.webp', import.meta.url).href,
    fritz: new URL('./radio-logos/fritz.webp', import.meta.url).href,
    grenouille: new URL('./radio-logos/grenouille.webp', import.meta.url).href,
    helsinki: new URL('./radio-logos/helsinki.webp', import.meta.url).href,
    igfm: new URL('./radio-logos/igfm.webp', import.meta.url).href,
    isekoi: new URL('./radio-logos/isekoi.webp', import.meta.url).href,
    jazz24: new URL('./radio-logos/jazz24.webp', import.meta.url).href,
    kalx: new URL('./radio-logos/kalx.webp', import.meta.url).href,
    kcrw: new URL('./radio-logos/kcrw.webp', import.meta.url).href,
    kool: new URL('./radio-logos/kool.webp', import.meta.url).href,
    kxlu: new URL('./radio-logos/kxlu.webp', import.meta.url).href,
    lautdream: new URL('./radio-logos/lautdream.webp', import.meta.url).href,
    lauthyperpop: new URL('./radio-logos/lauthyperpop.webp', import.meta.url).href,
    lautshoe: new URL('./radio-logos/lautshoe.webp', import.meta.url).href,
    lyl: new URL('./radio-logos/lyl.webp', import.meta.url).href,
    mellotron: new URL('./radio-logos/mellotron.webp', import.meta.url).href,
    mouv: new URL('./radio-logos/mouv.webp', import.meta.url).href,
    netil: new URL('./radio-logos/netil.webp', import.meta.url).href,
    nightride: new URL('./radio-logos/nightride.webp', import.meta.url).href,
    noods: new URL('./radio-logos/noods.webp', import.meta.url).href,
    nr1dnb: new URL('./radio-logos/nr1dnb.webp', import.meta.url).href,
    ola: new URL('./radio-logos/ola.webp', import.meta.url).href,
    oroko: new URL('./radio-logos/oroko.webp', import.meta.url).href,
    palanga: new URL('./radio-logos/palanga.webp', import.meta.url).href,
    panik: new URL('./radio-logos/panik.webp', import.meta.url).href,
    pinata: new URL('./radio-logos/pinata.webp', import.meta.url).href,
    plaza: new URL('./radio-logos/plaza.webp', import.meta.url).href,
    psyndora: new URL('./radio-logos/psyndora.webp', import.meta.url).href,
    pulsar: new URL('./radio-logos/pulsar.webp', import.meta.url).href,
    quantica: new URL('./radio-logos/quantica.webp', import.meta.url).href,
    radio80k: new URL('./radio-logos/radio80k.webp', import.meta.url).href,
    radiodio: new URL('./radio-logos/radiodio.webp', import.meta.url).href,
    radioneo: new URL('./radio-logos/radioneo.webp', import.meta.url).href,
    relativa: new URL('./radio-logos/relativa.webp', import.meta.url).href,
    rinsefr: new URL('./radio-logos/rinsefr.webp', import.meta.url).href,
    rp: new URL('./radio-logos/rp.webp', import.meta.url).href,
    soho: new URL('./radio-logos/soho.webp', import.meta.url).href,
    soma7soul: new URL('./radio-logos/soma7soul.webp', import.meta.url).href,
    somabeat: new URL('./radio-logos/somabeat.webp', import.meta.url).href,
    somacliq: new URL('./radio-logos/somacliq.webp', import.meta.url).href,
    somadeep: new URL('./radio-logos/somadeep.webp', import.meta.url).href,
    somadubstep: new URL('./radio-logos/somadubstep.webp', import.meta.url).href,
    somafluid: new URL('./radio-logos/somafluid.webp', import.meta.url).href,
    somagroove: new URL('./radio-logos/somagroove.webp', import.meta.url).href,
    somaindie: new URL('./radio-logos/somaindie.webp', import.meta.url).href,
    somalush: new URL('./radio-logos/somalush.webp', import.meta.url).href,
    soman5md: new URL('./radio-logos/soman5md.webp', import.meta.url).href,
    somapoptron: new URL('./radio-logos/somapoptron.webp', import.meta.url).href,
    somasonic: new URL('./radio-logos/somasonic.webp', import.meta.url).href,
    somasynph: new URL('./radio-logos/somasynph.webp', import.meta.url).href,
    somatrip: new URL('./radio-logos/somatrip.webp', import.meta.url).href,
    somavapor: new URL('./radio-logos/somavapor.webp', import.meta.url).href,
    soweto: new URL('./radio-logos/soweto.webp', import.meta.url).href,
    subcity: new URL('./radio-logos/subcity.webp', import.meta.url).href,
    subfm: new URL('./radio-logos/subfm.webp', import.meta.url).href,
    swissjazz: new URL('./radio-logos/swissjazz.webp', import.meta.url).href,
    swu: new URL('./radio-logos/swu.webp', import.meta.url).href,
    tilos: new URL('./radio-logos/tilos.webp', import.meta.url).href,
    tsugi: new URL('./radio-logos/tsugi.webp', import.meta.url).href,
    vostok: new URL('./radio-logos/vostok.webp', import.meta.url).href,
    wfmu: new URL('./radio-logos/wfmu.webp', import.meta.url).href,
    whpk: new URL('./radio-logos/whpk.webp', import.meta.url).href,
    wiphop: new URL('./radio-logos/wiphop.webp', import.meta.url).href,
    wnyu: new URL('./radio-logos/wnyu.webp', import.meta.url).href,
    worldwide: new URL('./radio-logos/worldwide.webp', import.meta.url).href,
    wwoz: new URL('./radio-logos/wwoz.webp', import.meta.url).href,
};

export const STATIONS = [
    { id: 'nts1', logo: 'nts', name: 'NTS 1', where: 'Londres', tag: 'Underground, éclectique', url: 'https://stream-relay-geo.ntslive.net/stream', colors: ['#111111', '#4a4a4a'] },
    { id: 'nts2', logo: 'nts', name: 'NTS 2', where: 'Londres', tag: 'Underground, éclectique', url: 'https://stream-relay-geo.ntslive.net/stream2', colors: ['#2b2b2b', '#6b6b6b'] },
    { id: 'fip', logo: 'fip', name: 'FIP', where: 'Paris', tag: 'Éclectique', url: 'https://icecast.radiofrance.fr/fip-hifi.aac', colors: ['#e2007a', '#7a1fa2'] },
    { id: 'fiprock', logo: 'fip', name: 'FIP Rock', where: 'Paris', tag: 'Rock', url: 'https://icecast.radiofrance.fr/fiprock-hifi.aac', colors: ['#e2007a', '#b3261e'] },
    { id: 'fipjazz', logo: 'fip', name: 'FIP Jazz', where: 'Paris', tag: 'Jazz', url: 'https://icecast.radiofrance.fr/fipjazz-hifi.aac', colors: ['#e2007a', '#1e5bb3'] },
    { id: 'fipgroove', logo: 'fip', name: 'FIP Groove', where: 'Paris', tag: 'Soul, funk, hip-hop', url: 'https://icecast.radiofrance.fr/fipgroove-hifi.aac', colors: ['#e2007a', '#d97706'] },
    { id: 'fipworld', logo: 'fip', name: 'FIP Monde', where: 'Paris', tag: 'Musiques du monde', url: 'https://icecast.radiofrance.fr/fipworld-hifi.aac', colors: ['#e2007a', '#0f8a5f'] },
    { id: 'fipelectro', logo: 'fip', name: 'FIP Électro', where: 'Paris', tag: 'Électronique', url: 'https://icecast.radiofrance.fr/fipelectro-hifi.aac', colors: ['#e2007a', '#4338ca'] },
    { id: 'fipnouveautes', logo: 'fip', name: 'FIP Nouveautés', where: 'Paris', tag: 'Nouveautés', url: 'https://icecast.radiofrance.fr/fipnouveautes-hifi.aac', colors: ['#e2007a', '#0891b2'] },
    { id: 'fipreggae', logo: 'fip', name: 'FIP Reggae', where: 'Paris', tag: 'Reggae', url: 'https://icecast.radiofrance.fr/fipreggae-hifi.aac', colors: ['#e2007a', '#15803d'] },
    { id: 'fippop', logo: 'fip', name: 'FIP Pop', where: 'Paris', tag: 'Pop', url: 'https://icecast.radiofrance.fr/fippop-hifi.aac', colors: ['#e2007a', '#db2777'] },
    { id: 'nova', logo: 'nova', name: 'Radio Nova', where: 'Paris', tag: 'Groove, électro, hip-hop', url: 'https://novazz.ice.infomaniak.ch/novazz-128.mp3', colors: ['#f5d90a', '#1c1917'] },
    { id: 'meuh', logo: 'meuh', name: 'Radio Meuh', where: 'La Clusaz', tag: 'Électro, groove, chill', url: 'https://radiomeuh.ice.infomaniak.ch/radiomeuh-128.mp3', colors: ['#f97316', '#7c2d12'] },
    { id: 'kiosk', logo: 'kiosk', name: 'Kiosk Radio', where: 'Bruxelles', tag: 'Électronique, éclectique', url: 'https://kioskradiobxl.out.airtime.pro/kioskradiobxl_b', colors: ['#16a34a', '#14532d'] },
    { id: 'refuge', logo: 'refuge', name: 'Refuge Worldwide', where: 'Berlin', tag: 'Électronique, club', url: 'https://streaming.radio.co/s3699c5e49/listen', colors: ['#0ea5e9', '#1e3a8a'] },
    { id: 'rinse', logo: 'rinse', name: 'Rinse FM', where: 'Londres', tag: 'Garage, grime, house', url: 'https://admin.stream.rinse.fm/proxy/rinse_uk/stream', colors: ['#facc15', '#111827'] },
    { id: 'dublab', logo: 'dublab', name: 'dublab', where: 'Los Angeles', tag: 'Électronique, expérimental', url: 'https://dublab.out.airtime.pro/dublab_a', colors: ['#a855f7', '#1e1b4b'] },
    { id: 'kexp', logo: 'kexp', name: 'KEXP', where: 'Seattle', tag: 'Indie, rock', url: 'https://kexp-mp3-128.streamguys1.com/kexp128.mp3', colors: ['#ef4444', '#111827'] },
    // Added on 22 Nov. 2026 (Lucas: « je te laisse inclure toutes ces radios »), from a-lire/radios-a-ajouter.md:
    // each stream checked (200 or 206, an audio type). `tag`: its style, shown beside its name.
    // House, garage, bass
    { id: 'swu', logo: 'swu', name: 'SWU.FM', where: 'Londres', tag: 'UK garage, bass', url: 'https://admin.stream.rinse.fm/proxy/swu/stream', colors: ['#22c55e', '#052e16'] },
    { id: 'subfm', logo: 'subfm', name: 'Sub FM', where: 'Londres', tag: 'Bass, garage, dubstep', url: 'https://fmsub.radioca.st/stream', colors: ['#64748b', '#0f172a'] },
    { id: 'kool', logo: 'kool', name: 'Kool London', where: 'Londres', tag: 'Jungle, UK garage', url: 'https://admin.stream.rinse.fm/proxy/kool/stream', colors: ['#eab308', '#422006'] },
    { id: 'foundation', logo: 'foundation', name: 'Foundation FM', where: 'Londres', tag: 'House, garage, club', url: 'https://streamer.radio.co/s0628bdd53/listen', colors: ['#f472b6', '#500724'] },
    { id: 'noods', logo: 'noods', name: 'Noods Radio', where: 'Bristol', tag: 'Bass, house, bizarre', url: 'https://noods-radio.radiocult.fm/stream', colors: ['#f59e0b', '#451a03'] },
    { id: 'worldwide', logo: 'worldwide', name: 'Worldwide FM', where: 'Londres', tag: 'House, broken beat, jazz', url: 'https://worldwide-fm.radiocult.fm/stream', colors: ['#facc15', '#1c1917'] },
    { id: 'netil', logo: 'netil', name: 'Netil Radio', where: 'Londres', tag: 'House, garage', url: 'https://netilradio.out.airtime.pro/netilradio_a', colors: ['#38bdf8', '#082f49'] },
    { id: 'soho', logo: 'soho', name: 'Soho Radio', where: 'Londres', tag: 'House, disco, indie', url: 'https://sohoradiomusic.doughunt.co.uk:8010/320mp3', colors: ['#ef4444', '#450a0a'] },
    { id: 'raheem', name: 'Radio Raheem', where: 'Milan', tag: 'House, disco', url: 'https://radioraheem.out.airtime.pro/radioraheem_a', colors: ['#a3e635', '#1a2e05'] },
    { id: 'somabeat', logo: 'somabeat', name: 'SomaFM Beat Blender', where: 'San Francisco', tag: 'Deep house, downtempo', url: 'https://ice2.somafm.com/beatblender-128-mp3', colors: ['#8b5cf6', '#1e1b4b'] },
    { id: 'somagroove', logo: 'somagroove', name: 'SomaFM Groove Salad', where: 'San Francisco', tag: 'Downtempo, chill', url: 'https://ice2.somafm.com/groovesalad-128-mp3', colors: ['#84cc16', '#1a2e05'] },
    { id: 'somafluid', logo: 'somafluid', name: 'SomaFM Fluid', where: 'San Francisco', tag: 'Beats instrumentaux', url: 'https://ice2.somafm.com/fluid-128-mp3', colors: ['#06b6d4', '#083344'] },
    { id: 'fluxchill', name: 'FluxFM Chillhop', where: 'Berlin', tag: 'Lofi, chillhop', url: 'https://streams.fluxfm.de/Chillhop/mp3-320/audio/', colors: ['#f97316', '#431407'] },
    // Électronique, expérimental
    { id: 'igfm1', logo: 'igfm', name: 'Intergalactic FM 1', where: 'La Haye', tag: 'Electro, italo', url: 'https://radio.intergalactic.fm/1', colors: ['#e11d48', '#1c1917'] },
    { id: 'igfm2', logo: 'igfm', name: 'Intergalactic FM 2', where: 'La Haye', tag: 'Disco, soul', url: 'https://radio.intergalactic.fm/2', colors: ['#f43f5e', '#4c0519'] },
    { id: 'igfm3', logo: 'igfm', name: 'Intergalactic FM 3', where: 'La Haye', tag: 'Ambient, expérimental', url: 'https://radio.intergalactic.fm/3', colors: ['#be123c', '#0c0a09'] },
    { id: 'operator', name: 'Operator Radio', where: 'Rotterdam', tag: 'Techno, électro', url: 'https://origin.streamnerd.nl/operator/operator/icecast.audio', colors: ['#71717a', '#09090b'] },
    { id: 'palanga', logo: 'palanga', name: 'Palanga Street Radio', where: 'Vilnius', tag: 'Électronique, ambient', url: 'https://stream.palanga.live:8443/palanga128.mp3', colors: ['#0ea5e9', '#0c4a6e'] },
    { id: 'quantica', logo: 'quantica', name: 'Radio Quântica', where: 'Lisbonne', tag: 'Club, électronique', url: 'https://libretime.radioquantica.com/main.mp3', colors: ['#d946ef', '#4a044e'] },
    { id: 'ida', name: 'IDA Radio', where: 'Tallinn', tag: 'Électronique, expérimental', url: 'https://broadcast.idaidaida.net:8000/stream', colors: ['#14b8a6', '#042f2e'] },
    { id: 'subcity', logo: 'subcity', name: 'Subcity Radio', where: 'Glasgow', tag: 'Techno, bass', url: 'https://stream.subcity.org/listen', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'movement', name: 'Movement Radio', where: 'Athènes', tag: 'Électronique, dub, house', url: 'https://movementathens.out.airtime.pro/movementathens_a', colors: ['#10b981', '#022c22'] },
    { id: 'alhara', name: 'Radio alHara', where: 'Bethléem', tag: 'Arabe, électronique', url: 'https://stream.radioalhara.net/ra', colors: ['#dc2626', '#14532d'] },
    { id: 'oroko', logo: 'oroko', name: 'Oroko Radio', where: 'Accra', tag: 'Électronique, Afrique', url: 'https://oroko-radio.radiocult.fm/stream', colors: ['#f59e0b', '#7c2d12'] },
    { id: 'relativa', logo: 'relativa', name: 'Radio Relativa', where: 'Madrid', tag: 'Électronique, expérimental', url: 'https://streamer.radio.co/sd6131729c/listen', colors: ['#fb7185', '#4c0519'] },
    { id: 'tilos', logo: 'tilos', name: 'Tilos Rádió', where: 'Budapest', tag: 'Électronique, éclectique', url: 'https://stream.tilos.hu/tilos', colors: ['#22d3ee', '#164e63'] },
    { id: 'bassdrive', logo: 'bassdrive', name: 'Bassdrive', where: 'En ligne', tag: 'Drum and bass', url: 'https://ice.bassdrive.net/stream', colors: ['#f97316', '#1c1917'] },
    { id: 'somacliq', logo: 'somacliq', name: 'SomaFM cliqhop idm', where: 'San Francisco', tag: 'IDM, electronica', url: 'https://ice2.somafm.com/cliqhop-128-mp3', colors: ['#a855f7', '#2e1065'] },
    { id: 'somasynph', logo: 'somasynph', name: 'SomaFM Synphaera', where: 'San Francisco', tag: 'Ambient électronique', url: 'https://ice2.somafm.com/synphaera-128-mp3', colors: ['#3b82f6', '#172554'] },
    { id: 'somadeep', logo: 'somadeep', name: 'SomaFM Deep Space One', where: 'San Francisco', tag: 'Ambient spatial', url: 'https://ice2.somafm.com/deepspaceone-128-mp3', colors: ['#1e40af', '#020617'] },
    { id: 'soman5md', logo: 'soman5md', name: 'SomaFM n5MD', where: 'San Francisco', tag: 'Electronica, post-rock', url: 'https://ice2.somafm.com/n5md-128-mp3', colors: ['#64748b', '#020617'] },
    { id: 'somavapor', logo: 'somavapor', name: 'SomaFM Vaporwaves', where: 'San Francisco', tag: 'Vaporwave', url: 'https://ice2.somafm.com/vaporwaves-128-mp3', colors: ['#ec4899', '#3b0764'] },
    { id: 'plaza', logo: 'plaza', name: 'Nightwave Plaza', where: 'En ligne', tag: 'Vaporwave, future funk', url: 'https://radio.plaza.one/mp3', colors: ['#f0abfc', '#4c1d95'] },
    // Indie, shoegaze, alternatif
    { id: 'somalush', logo: 'somalush', name: 'SomaFM Lush', where: 'San Francisco', tag: 'Dream pop', url: 'https://ice2.somafm.com/lush-128-mp3', colors: ['#f9a8d4', '#831843'] },
    { id: 'dkfm', name: 'DKFM Shoegaze Radio', where: 'Toronto', tag: 'Shoegaze', url: 'https://kathy.torontocast.com:2005/stream', colors: ['#94a3b8', '#1e293b'] },
    { id: 'lautshoe', logo: 'lautshoe', name: 'laut.fm Shoegaze', where: 'Allemagne', tag: 'Shoegaze, noise pop', url: 'https://shoegaze.stream.laut.fm/shoegaze', colors: ['#c4b5fd', '#2e1065'] },
    { id: 'lautdream', logo: 'lautdream', name: 'Dreampop Radio', where: 'Allemagne', tag: 'Dream pop', url: 'https://dreampopradio.stream.laut.fm/dreampopradio', colors: ['#fbcfe8', '#4a044e'] },
    { id: 'somaindie', logo: 'somaindie', name: 'SomaFM Indie Pop Rocks!', where: 'San Francisco', tag: 'Indie pop, indie rock', url: 'https://ice2.somafm.com/indiepop-128-mp3', colors: ['#fb923c', '#431407'] },
    { id: 'somapoptron', logo: 'somapoptron', name: 'SomaFM PopTron', where: 'San Francisco', tag: 'Électro-pop, indie dance', url: 'https://ice2.somafm.com/poptron-128-mp3', colors: ['#e879f9', '#3b0764'] },
    { id: 'kcrwe24', logo: 'kcrw', name: 'KCRW Eclectic24', where: 'Los Angeles', tag: 'Indie, électronique', url: 'https://streams.kcrw.com/e24_mp3', colors: ['#f97316', '#111827'] },
    { id: 'wfmu', logo: 'wfmu', name: 'WFMU', where: 'Jersey City', tag: 'Freeform, bizarre', url: 'https://stream0.wfmu.org/freeform-128k', colors: ['#0f766e', '#042f2e'] },
    { id: 'wfmudrum', logo: 'wfmu', name: 'WFMU Give the Drummer Radio', where: 'Jersey City', tag: 'Rythmique, éclectique', url: 'https://stream0.wfmu.org/drummer', colors: ['#115e59', '#020617'] },
    { id: 'kxlu', logo: 'kxlu', name: 'KXLU', where: 'Los Angeles', tag: 'Indie, noise', url: 'https://kxlu.streamguys1.com/kxlu-hi', colors: ['#2563eb', '#172554'] },
    { id: 'rpmain', logo: 'rp', name: 'Radio Paradise', where: 'Californie', tag: 'Éclectique, rock, indie', url: 'https://stream.radioparadise.com/mp3-192', colors: ['#16a34a', '#052e16'] },
    { id: 'rpmellow', logo: 'rp', name: 'Radio Paradise Mellow', where: 'Californie', tag: 'Doux, acoustique', url: 'https://stream.radioparadise.com/mellow-192', colors: ['#4ade80', '#14532d'] },
    { id: 'fm4', logo: 'fm4', name: 'FM4', where: 'Vienne', tag: 'Indie, alternatif', url: 'https://orf-live.ors-shoutcast.at/fm4-q2a', colors: ['#facc15', '#713f12'] },
    // Scène française et francophone
    { id: 'lyl', logo: 'lyl', name: 'LYL Radio', where: 'Lyon', tag: 'Électronique, indie', url: 'https://icecast.lyl.live/live', colors: ['#f5f5f4', '#292524'] },
    { id: 'rinsefr', logo: 'rinsefr', name: 'Rinse France', where: 'Paris', tag: 'Club, garage, rap', url: 'https://radio10.pro-fhi.net/flux-trmqtiat/stream', colors: ['#facc15', '#0c0a09'] },
    { id: 'campusparis', logo: 'campusparis', name: 'Radio Campus Paris', where: 'Paris', tag: 'Indie, électronique', url: 'https://www.radiocampusparis.org/stream/', colors: ['#ef4444', '#1c1917'] },
    { id: 'grenouille', logo: 'grenouille', name: 'Radio Grenouille', where: 'Marseille', tag: 'Électronique, expérimental', url: 'https://live.radiogrenouille.com:8443/live', colors: ['#22c55e', '#14532d'] },
    { id: 'mellotron', logo: 'mellotron', name: 'Le Mellotron', where: 'Paris', tag: 'Jazz, soul, électronique', url: 'https://play.lemellotron.com/main', colors: ['#d97706', '#1c1917'] },
    { id: 'tsugi', logo: 'tsugi', name: 'Tsugi Radio', where: 'Paris', tag: 'Électronique française', url: 'https://listen.radioking.com/radio/1906/stream/6029', colors: ['#111827', '#6b7280'] },
    { id: 'ola', logo: 'ola', name: 'Ola Radio', where: 'Marseille', tag: 'Club, house, monde', url: 'https://ola-radio.radiocult.fm/stream', colors: ['#fb923c', '#7c2d12'] },
    { id: 'pinata', logo: 'pinata', name: 'Piñata Radio', where: 'France', tag: 'Électronique, éclectique', url: 'https://listen.radioking.com/radio/96031/stream/134656', colors: ['#f472b6', '#831843'] },
    { id: 'djam', name: 'Djam Radio', where: 'Paris', tag: 'Groove, électronique', url: 'https://stream9.xdevel.com/audio1s976748-1515/stream/icecast.audio', colors: ['#0ea5e9', '#0c0a09'] },
    { id: 'couleur3', logo: 'couleur3', name: 'Couleur3', where: 'Lausanne', tag: 'Indie, électronique', url: 'https://stream.srg-ssr.ch/srgssr/couleur3/mp3/128', colors: ['#a855f7', '#111827'] },
    { id: 'vostok', logo: 'vostok', name: 'Radio Vostok', where: 'Genève', tag: 'Indie, éclectique', url: 'https://radiovostok.ice.infomaniak.ch/radiovostok.aac', colors: ['#dc2626', '#1c1917'] },
    { id: 'panik', logo: 'panik', name: 'Radio Panik', where: 'Bruxelles', tag: 'Éclectique, alternatif', url: 'https://streaming.domainepublic.net/radiopanik.ogg', colors: ['#fde047', '#1c1917'] },
    // Scène allemande
    { id: 'cashmere', logo: 'cashmere', name: 'Cashmere Radio', where: 'Berlin', tag: 'Expérimental, ambient', url: 'https://cashmereradio.out.airtime.pro/cashmereradio_b', colors: ['#e7e5e4', '#44403c'] },
    { id: 'radio80k', logo: 'radio80k', name: 'Radio 80000', where: 'Munich', tag: 'House, électronique', url: 'https://radio80k.out.airtime.pro/radio80k_a', colors: ['#2563eb', '#0c0a09'] },
    { id: 'dublabde', logo: 'dublab', name: 'dublab DE', where: 'Berlin', tag: 'Électronique, éclectique', url: 'https://dublabde.out.airtime.pro/dublabde_a', colors: ['#c084fc', '#1e1b4b'] },
    { id: 'reboot', name: 'reboot.fm', where: 'Berlin', tag: 'Électronique, art sonore', url: 'https://stream.reboot.fm/listen/reboot.fm/radio.mp3', colors: ['#4ade80', '#0c0a09'] },
    { id: 'bytefm', logo: 'bytefm', name: 'ByteFM', where: 'Hambourg', tag: 'Indie, électronique', url: 'https://bytefm.stream14.radiohost.de/bytefm-mainhq_mp3-320', colors: ['#facc15', '#18181b'] },
    { id: 'fluxfm', name: 'FluxFM', where: 'Berlin', tag: 'Indie, alternatif', url: 'https://streams.fluxfm.de/live/mp3-320/audio/', colors: ['#f97316', '#1c1917'] },
    { id: 'fluxelektro', name: 'FluxFM ElectroFlux', where: 'Berlin', tag: 'Électronique', url: 'https://streams.fluxfm.de/elektro/mp3-320/audio/', colors: ['#fb923c', '#0c0a09'] },
    { id: 'fluxclub', name: 'FluxFM Clubsandwich', where: 'Berlin', tag: 'House, club', url: 'https://streams.fluxfm.de/clubsandwich/mp3-320/audio/', colors: ['#fdba74', '#431407'] },
    { id: 'fluxberlin', name: 'FluxFM Sound of Berlin', where: 'Berlin', tag: 'Techno berlinoise', url: 'https://streams.fluxfm.de/soundofberlin/mp3-320/audio/', colors: ['#ea580c', '#0c0a09'] },
    { id: 'egofm', logo: 'egofm', name: 'egoFM', where: 'Munich', tag: 'Indie, alternatif', url: 'https://streams.egofm.de/egoFM-hq', colors: ['#e11d48', '#0c0a09'] },
    { id: 'dlfnova', logo: 'dlfnova', name: 'Deutschlandfunk Nova', where: 'Cologne', tag: 'Indie, électronique', url: 'https://st03.sslstream.dlf.de/dlf/03/128/mp3/stream.mp3', colors: ['#0284c7', '#082f49'] },
    { id: 'fritz', logo: 'fritz', name: 'Fritz', where: 'Berlin', tag: 'Indie, électro', url: 'https://dispatcher.rndfnk.com/rbb/fritz/live/mp3/mid', colors: ['#dc2626', '#0c0a09'] },
    { id: 'flora', logo: 'flora', name: 'Radio Flora', where: 'Hanovre', tag: 'Indie, éclectique', url: 'https://radioflora.de:8443/stream/live192.mp3', colors: ['#65a30d', '#1a2e05'] },
    // Autres
    { id: 'helsinki', logo: 'helsinki', name: 'Radio Helsinki', where: 'Graz', tag: 'Éclectique, alternatif', url: 'https://live.helsinki.at:8088/live160.mp3', colors: ['#0891b2', '#083344'] },
    // 22 Nov. 2026 (Lucas: « piocher dans mes playlists Kaona Player […] d'autres radios »): the styles of his
    // playlists no station had yet (a-lire/radios-a-ajouter-2.md). Each stream checked then.
    { id: 'mouv', logo: 'mouv', name: 'Mouv’', where: 'Paris', tag: 'Rap, hip-hop', group: 'Rap & hip-hop', url: 'https://icecast.radiofrance.fr/mouv-hifi.aac', colors: ['#ec4899', '#500724'] },
    { id: 'fiphiphop', logo: 'fip', name: 'FIP Hip-Hop', where: 'Paris', tag: 'Hip-hop, rap', group: 'Rap & hip-hop', url: 'https://icecast.radiofrance.fr/fiphiphop-hifi.aac', colors: ['#64748b', '#0f172a'] },
    { id: 'novahiphop', logo: 'nova', name: 'Nova Hip-Hop', where: 'Paris', tag: 'Hip-hop, rap US et FR', group: 'Rap & hip-hop', url: 'https://nova-odn.ice.infomaniak.ch/nova-odn-128.mp3', colors: ['#a855f7', '#2e1065'] },
    { id: 'ntsraphouse', logo: 'nts', name: 'NTS Rap House', where: 'Londres', tag: 'Rap, trap', group: 'Rap & hip-hop', url: 'https://stream-mixtape-geo.ntslive.net/mixtape22', colors: ['#14b8a6', '#042f2e'] },
    { id: 'whpk', logo: 'whpk', name: 'WHPK', where: 'Chicago', tag: 'Hip-hop, radio étudiante', group: 'Rap & hip-hop', url: 'https://whpk-stream.uchicago.edu/stream', colors: ['#ec4899', '#500724'] },
    { id: 'phonknation', name: 'Phonk Nation Radio', where: 'En ligne', tag: 'Phonk, drift phonk', group: 'Rap & hip-hop', url: 'https://radio.mxnticek.eu/listen/phonk/128.mp3', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'wiphop', logo: 'wiphop', name: 'WipHop Beatz', where: 'En ligne (laut.fm)', tag: 'Boom bap, hip-hop soulful', group: 'Rap & hip-hop', url: 'https://wiphopbeatz.stream.laut.fm/wiphopbeatz', colors: ['#ec4899', '#500724'] },
    { id: 'novasoul', logo: 'nova', name: 'Nova Soul', where: 'Paris', tag: 'Soul, R&B', group: 'R&B & soul', url: 'https://nova-soul.ice.infomaniak.ch/nova-soul-128.mp3', colors: ['#ec4899', '#500724'] },
    { id: 'ntsfeelings', logo: 'nts', name: 'NTS Feelings', where: 'Londres', tag: 'Soul, gospel, boogie', group: 'R&B & soul', url: 'https://stream-mixtape-geo.ntslive.net/mixtape27', colors: ['#a855f7', '#2e1065'] },
    { id: 'soma7soul', logo: 'soma7soul', name: 'SomaFM Seven Inch Soul', where: 'San Francisco', tag: 'Soul vintage en 45 tours', group: 'R&B & soul', url: 'https://ice2.somafm.com/7soul-128-mp3', colors: ['#64748b', '#0f172a'] },
    { id: 'jazz24', logo: 'jazz24', name: 'Jazz24', where: 'Seattle', tag: 'Jazz', group: 'Funk, jazz & groove', url: 'https://knkx-live-a.edge.audiocdn.com/6285_128k', colors: ['#f43f5e', '#4c0519'] },
    { id: 'wwoz', logo: 'wwoz', name: 'WWOZ', where: 'La Nouvelle-Orléans', tag: 'Jazz, funk, soul de La Nouvelle-Orléans', group: 'Funk, jazz & groove', url: 'https://wwoz-sc.streamguys1.com/wwoz-hi.mp3', colors: ['#22c55e', '#052e16'] },
    { id: 'swissjazz', logo: 'swissjazz', name: 'Radio Swiss Jazz', where: 'Bâle', tag: 'Jazz, swing, soul', group: 'Funk, jazz & groove', url: 'https://stream.srg-ssr.ch/srgssr/rsj/mp3/128', colors: ['#ec4899', '#500724'] },
    { id: 'somasonic', logo: 'somasonic', name: 'SomaFM Sonic Universe', where: 'San Francisco', tag: 'Jazz moderne, fusion', group: 'Funk, jazz & groove', url: 'https://ice2.somafm.com/sonicuniverse-128-mp3', colors: ['#64748b', '#0f172a'] },
    { id: 'ntsexpansions', logo: 'nts', name: 'NTS Expansions', where: 'Londres', tag: 'Jazz, spiritual, fusion', group: 'Funk, jazz & groove', url: 'https://stream-mixtape-geo.ntslive.net/mixtape3', colors: ['#22c55e', '#052e16'] },
    { id: 'ntspoolside', logo: 'nts', name: 'NTS Poolside', where: 'Londres', tag: 'Balearic, boogie, sophisti-pop', group: 'Funk, jazz & groove', url: 'https://stream-mixtape-geo.ntslive.net/mixtape4', colors: ['#64748b', '#0f172a'] },
    { id: 'flyfm', logo: 'flyfm', name: 'FLY FM', where: 'En ligne (laut.fm)', tag: 'City pop', group: 'Funk, jazz & groove', url: 'https://flyfm.stream.laut.fm/flyfm', colors: ['#0ea5e9', '#082f49'] },
    { id: 'nts4floor', logo: 'nts', name: 'NTS 4 To The Floor', where: 'Londres', tag: 'House, techno', group: 'House & garage', url: 'https://stream-mixtape-geo.ntslive.net/mixtape5', colors: ['#22c55e', '#052e16'] },
    { id: 'technofm', name: 'Techno.FM', where: 'Royaume-Uni', tag: 'Techno, émissions de DJ', group: 'Techno & minimal', url: 'https://stream.techno.fm/radio1.mp3', colors: ['#eab308', '#422006'] },
    { id: 'dnbradio', logo: 'dnbradio', name: 'DnB Radio', where: 'En ligne', tag: 'Drum and bass', group: 'Drum and bass & bass', url: 'https://azura.drmnbss.org/listen/dnbradio/radio.mp3', colors: ['#ec4899', '#500724'] },
    { id: 'nr1dnb', logo: 'nr1dnb', name: 'NR1 DNB Radio', where: 'Royaume-Uni', tag: 'Drum and bass', group: 'Drum and bass & bass', url: 'https://radio.listen-nr1dnb.com/listen/nr1_dnb_radio/radio.mp3', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'somadubstep', logo: 'somadubstep', name: 'SomaFM Dub Step Beyond', where: 'San Francisco', tag: 'Dubstep, dub, deep bass', group: 'Drum and bass & bass', url: 'https://ice2.somafm.com/dubstep-128-mp3', colors: ['#f43f5e', '#4c0519'] },
    { id: 'ahfm', logo: 'ahfm', name: 'AH.FM', where: 'En ligne', tag: 'Trance, progressive', group: 'Trance & rave', url: 'https://eu.ah.fm/live', colors: ['#f97316', '#431407'] },
    { id: 'somatrip', logo: 'somatrip', name: 'SomaFM The Trip', where: 'San Francisco', tag: 'House progressive, trance', group: 'Trance & rave', url: 'https://ice2.somafm.com/thetrip-128-mp3', colors: ['#0ea5e9', '#082f49'] },
    { id: 'psyndora', logo: 'psyndora', name: 'Psyndora Psytrance', where: 'Grèce', tag: 'Psytrance', group: 'Trance & rave', url: 'https://cast.magicstreams.gr/sc/psyndora/stream', colors: ['#64748b', '#0f172a'] },
    { id: 'dopesoundz', logo: 'dopesoundz', name: 'Radio Dope Soundz', where: 'En ligne (laut.fm)', tag: 'Breakcore, électro', group: 'Breakcore & hyperpop', url: 'https://radiodopesoundzfm.stream.laut.fm/radiodopesoundzfm', colors: ['#22c55e', '#052e16'] },
    { id: 'lauthyperpop', logo: 'lauthyperpop', name: 'laut.fm Hyperpop', where: 'En ligne (laut.fm)', tag: 'Hyperpop', group: 'Breakcore & hyperpop', url: 'https://hyperpop.stream.laut.fm/hyperpop', colors: ['#14b8a6', '#042f2e'] },
    { id: 'draingang', logo: 'draingang', name: 'Draingang', where: 'En ligne (laut.fm)', tag: 'Drain, cloud rap', group: 'Breakcore & hyperpop', url: 'https://draingang.stream.laut.fm/draingang', colors: ['#0ea5e9', '#082f49'] },
    { id: 'nightride', logo: 'nightride', name: 'Nightride FM', where: 'En ligne', tag: 'Synthwave', group: 'Synthwave & rétro', url: 'https://stream.nightride.fm/nightride.mp3', colors: ['#ec4899', '#500724'] },
    { id: 'chillsynth', logo: 'nightride', name: 'Nightride Chillsynth', where: 'En ligne', tag: 'Synthwave douce', group: 'Synthwave & rétro', url: 'https://stream.nightride.fm/chillsynth.mp3', colors: ['#22c55e', '#052e16'] },
    { id: 'darksynth', logo: 'nightride', name: 'Nightride Darksynth', where: 'En ligne', tag: 'Darksynth', group: 'Synthwave & rétro', url: 'https://stream.nightride.fm/darksynth.mp3', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'ntslowkey', logo: 'nts', name: 'NTS Low Key', where: 'Londres', tag: 'Lofi hip-hop, R&B doux', group: 'Downtempo, lofi & trip-hop', url: 'https://stream-mixtape-geo.ntslive.net/mixtape2', colors: ['#14b8a6', '#042f2e'] },
    { id: 'bristolsound', logo: 'bristolsound', name: 'The Bristol Sound', where: 'En ligne (laut.fm)', tag: 'Trip-hop', group: 'Downtempo, lofi & trip-hop', url: 'https://thebristolsoundwebradio.stream.laut.fm/thebristolsoundwebradio', colors: ['#a855f7', '#2e1065'] },
    { id: 'triphopbeats', name: 'TripHop Beats', where: 'Canada', tag: 'Trip-hop, downtempo', group: 'Downtempo, lofi & trip-hop', url: 'https://streaming.coolmusicradio.com/listen/cool_music/radio.mp3', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'isekoichill', logo: 'isekoi', name: 'ISEKOI Radio Chill Zone', where: 'France', tag: 'Downtempo, liquid, chill', group: 'Downtempo, lofi & trip-hop', url: 'https://public.isekoi-radio.com/listen/chill/radio.mp3', colors: ['#0ea5e9', '#082f49'] },
    { id: 'novamonde', logo: 'nova', name: 'Nova Sono Mondiale', where: 'Paris', tag: 'Musiques du monde, afro', group: 'Monde & afro', url: 'https://nova-world.nova-infra.fr/nova-world-128.mp3', colors: ['#eab308', '#422006'] },
    { id: 'ntssweat', logo: 'nts', name: 'NTS Sweat', where: 'Londres', tag: 'Afro, baile, club du monde', group: 'Monde & afro', url: 'https://stream-mixtape-geo.ntslive.net/mixtape24', colors: ['#f97316', '#431407'] },
    { id: 'soweto', logo: 'soweto', name: 'Soweto Underground', where: 'Afrique du Sud', tag: 'Amapiano', group: 'Monde & afro', url: 'https://radio.d3kani.com/listen/soweto_underground/radio.mp3', colors: ['#f43f5e', '#4c0519'] },
    { id: 'interspace', name: 'InterSpace Sound System', where: 'Nigeria', tag: 'Musique nigériane, afro', group: 'Monde & afro', url: 'https://radio.interspacemusic.com/stream.mp3', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'fipsacrefrancais', logo: 'fip', name: 'FIP Sacré Français', where: 'Paris', tag: 'Chanson et pop françaises', group: 'Scène française', url: 'https://icecast.radiofrance.fr/fipsacrefrancais-hifi.aac', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'radioneo', logo: 'radioneo', name: 'Radio Néo', where: 'Paris', tag: 'Nouvelle scène française', group: 'Scène française', url: 'https://ice.creacast.com/radio-neo-paris', colors: ['#f97316', '#431407'] },
    { id: 'campuslille', logo: 'campuslille', name: 'Radio Campus Lille', where: 'Lille', tag: 'Indie, électro, rap', group: 'Scène française', url: 'https://radiocampuslille.ice.infomaniak.ch/radiocampuslille-128.mp3', colors: ['#a855f7', '#2e1065'] },
    { id: 'pulsar', logo: 'pulsar', name: 'Radio Pulsar', where: 'Poitiers', tag: 'Associatif, éclectique', group: 'Scène française', url: 'https://radiopulsar.ice.infomaniak.ch/radiopulsar-192.mp3', colors: ['#6366f1', '#1e1b4b'] },
    { id: 'radiodio', logo: 'radiodio', name: 'Radio Dio', where: 'Saint-Étienne', tag: 'Associatif, alternatif', group: 'Scène française', url: 'https://live.aurafm.org/RadioDio', colors: ['#eab308', '#422006'] },
    { id: 'novadanse', logo: 'nova', name: 'Nova Danse', where: 'Paris', tag: 'Électro, dance', group: 'Électronique', url: 'https://nova-dance.ice.infomaniak.ch/nova-dance-128.mp3', colors: ['#64748b', '#0f172a'] },
    { id: 'wnyu', logo: 'wnyu', name: 'WNYU', where: 'New York', tag: 'Radio étudiante, éclectique', group: 'Éclectique', url: 'https://www.wnyu-ice-cast-relay.com/wnyu.mp3', colors: ['#22c55e', '#052e16'] },
    { id: 'kalx', logo: 'kalx', name: 'KALX', where: 'Berkeley', tag: 'Radio étudiante, éclectique', group: 'Éclectique', url: 'https://stream.kalx.berkeley.edu:8443/kalx-128.mp3', colors: ['#f97316', '#431407'] },
];

// The radios by kind of music, a folder each inside « Radios » (Lucas, 22 Nov.: « les classer à l'intérieur du
// dossier radio dans des sous-dossiers de genre »), in this order; a station he added goes to « Mes radios ».
export const GROUPS = ['Éclectique', 'House & garage', 'Techno & minimal', 'Drum and bass & bass', 'Électronique', 'Ambient & expérimental',
    'Downtempo, lofi & trip-hop', 'Indie, rock & shoegaze', 'Funk, jazz & groove', 'Rap & hip-hop', 'R&B & soul', 'Trance & rave',
    'Breakcore & hyperpop', 'Synthwave & rétro', 'Monde & afro', 'Scène française'];
export const OWN_GROUP = 'Mes radios';
const G = (name, ids) => ids.split(' ').map((id) => [id, name]);
const GROUP_OF = new Map([
    ...G('Éclectique', 'nts1 nts2 fip fipnouveautes nova meuh kcrwe24 wfmu wfmudrum rpmain tilos vostok panik flora helsinki'),
    ...G('House & garage', 'rinse swu foundation netil soho raheem rinsefr ola radio80k fluxclub'),
    ...G('Techno & minimal', 'operator subcity fluxberlin'),
    ...G('Drum and bass & bass', 'subfm kool bassdrive'),
    ...G('Électronique', 'fipelectro kiosk refuge dublab noods igfm1 palanga quantica movement somacliq lyl tsugi pinata dublabde fluxelektro'),
    ...G('Ambient & expérimental', 'igfm3 ida relativa somasynph somadeep soman5md grenouille cashmere reboot'),
    ...G('Downtempo, lofi & trip-hop', 'somabeat somagroove somafluid fluxchill rpmellow'),
    ...G('Indie, rock & shoegaze', 'fiprock fippop kexp somalush dkfm lautshoe lautdream somaindie somapoptron kxlu fm4 campusparis couleur3 bytefm fluxfm egofm dlfnova fritz'),
    ...G('Funk, jazz & groove', 'fipjazz fipgroove worldwide igfm2 mellotron djam'),
    ...G('Synthwave & rétro', 'somavapor plaza'),
    ...G('Monde & afro', 'fipworld fipreggae alhara oroko'),
]);
/** A station's folder: its own (`group`), the list's, « Mes radios » for one he added. */
export const groupOf = (st) => (st && st.group) || (st && st.custom ? OWN_GROUP : GROUP_OF.get(st && st.id) || GROUPS[0]);
/** The stations by folder, in GROUPS' order then « Mes radios », each keeping the stations' order. */
export function groupStations(list) {
    const by = new Map();
    for (const st of list) { const g = groupOf(st); if (!by.has(g)) by.set(g, []); by.get(g).push(st); }
    const names = [...GROUPS, OWN_GROUP, ...[...by.keys()].filter((g) => !GROUPS.includes(g) && g !== OWN_GROUP)];
    return names.filter((g) => by.has(g)).map((name) => ({ name, stations: by.get(name) }));
}
/** The whole order after a folder's stations were dragged: theirs in the new order, in the places they had. */
export function mergeOrder(all, moved) {
    const set = new Set(moved);
    const queue = moved.slice();
    return all.map((id) => (set.has(id) ? queue.shift() : id));
}

export const PREFIX = 'radio:';

// FIP and its webradios by Radio France's HLS stream, where the device can play it (liveWay). A computer plays it
// through hls.js (stream-element.js): the player gets `kaona-stream:radio:<id>`, live-view.js resolves it.
const RF_HLS = new Set(['fip', 'fiprock', 'fipjazz', 'fipgroove', 'fipworld', 'fipelectro', 'fipnouveautes', 'fipreggae', 'fippop', 'fiphiphop', 'fipsacrefrancais', 'mouv']);
/** The HLS address of a Radio France station of the list, or ''. */
export const hlsUrl = (st) => (st && !st.custom && RF_HLS.has(st.id) ? `https://stream.radiofrance.fr/${st.id}/${st.id}_hifi.m3u8?id=radiofrance` : '');
export const HLS_PREFIX = 'kaona-stream:' + PREFIX;

// The stations played through the app's local relay where it exists (live_relay.rs, `a?u=`): it asks for the
// stream with its titles, filters the titles out and leaves out the sound of a segment they mark.
const AD_MARKED = new Set(['nova', 'kexp', 'meuh', 'egofm', 'lautshoe', 'lautdream', 'tsugi', 'fluxfm', 'fluxchill', 'fluxelektro', 'fluxclub', 'fluxberlin', 'novahiphop', 'novasoul', 'novamonde', 'novadanse']);
// SomaFM refuses a stream asked from another page (403 with the app's Referer, checked on 22 Nov.): through the
// relay too, which sends none. Elsewhere (phones, Mac, Linux) its channels do not play yet.
const relayed = (st) => AD_MARKED.has(st.id) || /^https:\/\/ice\d\.somafm\.com\//.test(st.url || '');
/**
 * How this device plays the radios: FIP by HLS (`hls`) on Windows, where hls.js plays it in the page, and on the
 * iPhone, whose engine (AVPlayer) plays HLS itself; there the local relay too (`relay`, platform.liveBase,
 * live_relay.rs). Elsewhere (Android's
 * engine, Linux's GStreamer, the Mac) each station's own stream, as before: not tried there.
 */
export function liveWay(platform) {
    const hls = !!(platform && ((platform.os === 'windows' && !platform.mobile) || platform.os === 'ios'));
    return { hls, relay: hls && platform.liveBase ? String(platform.liveBase) : '' };
}

/** The address a station plays from: through the local relay (`relay`: platform.liveBase), or its own. */
export const adFreeUrl = (st, relay = '') => (relay && st && !st.custom && relayed(st) ? relay + '/a?u=' + encodeURIComponent(st.url) : st.url);
export const CUSTOM_KEY = 'radios:custom';
export const CUSTOM_MAX = 50;

/** A station's address as Kaona plays it: https only (the web view refuses http next to https), no credentials. */
export function streamUrl(v) {
    let u;
    try { u = new URL(String(v || '').trim()); } catch { return ''; }
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.href.length <= 1000 ? u.href : '';
}

const line = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
/** A picture he chose for a station (playlist-art.js squareJpeg): a data: image of reasonable size, or ''. */
export function stationArt(v) {
    const s = String(v || '');
    return /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= 600000 ? s : '';
}

/** A station he added: { id?, name, url, where?, tag?, art? } made safe, or null. Its id comes from its stream,
 *  unless it has one already (an edited station keeps its id when its address changes). */
export function customStation(raw) {
    const url = streamUrl(raw && raw.url);
    const name = line(raw && raw.name, 80);
    if (!url || !name) return null;
    let h = 0;
    for (const ch of url) h = (Math.imul(h, 31) + ch.codePointAt(0)) | 0;
    const id = /^c[0-9a-z]{1,13}$/.test(String((raw && raw.id) || '')) ? raw.id : 'c' + (h >>> 0).toString(36);
    return { id, name, url, where: line(raw && raw.where, 60), tag: line(raw && raw.tag, 60), art: stationArt(raw && raw.art), custom: true, colors: ['#334155', '#0f172a'] };
}

/** A station of the list with what he changed of it (Lucas, 21 Nov.: « modifier son artwork ou ses détails »):
 *  its name, place, kind and picture; its stream stays the radio's. */
export function withEdit(st, edit) {
    if (!st || !edit || st.custom) return st;
    const out = { ...st, edited: true };
    if (line(edit.name, 80)) out.name = line(edit.name, 80);
    if (edit.where != null) out.where = line(edit.where, 60);
    if (edit.tag != null) out.tag = line(edit.tag, 60);
    if (stationArt(edit.art)) out.art = stationArt(edit.art);
    return out;
}

/** The stations in the order he gave them (`order`: ids), the others after in their own order. */
export function orderStations(list, order) {
    const at = new Map((Array.isArray(order) ? order : []).map((id, i) => [id, i]));
    return list.map((s, i) => ({ s, i, k: at.has(s.id) ? at.get(s.id) : Infinity })).sort((a, b) => (a.k - b.k) || (a.i - b.i)).map((x) => x.s);
}

/** Initials for a station's tile (« FIP » → « FIP », « FIP Jazz » → « FJ », « Radio Nova » → « RN »). */
export function initials(name) {
    const words = String(name || '').split(/\s+/).filter(Boolean);
    // A short single name whole (« FIP », « KEXP »), else the first letters of two words.
    if (words.length === 1) return (words[0].length <= 4 ? words[0] : words[0].slice(0, 2)).toUpperCase();
    return (words.length > 1 ? words[0][0] + words[1][0] : '?').toUpperCase();
}

/** The station's picture: its logo kept in the app, else an SVG of its colours and initials (a station he added). */
export function stationCover(st) {
    const art = st && stationArt(st.art);
    if (art) return art;
    const logo = st && st.logo && !st.custom ? LOGOS[st.logo] : '';
    if (logo) return logo;
    const [a, b] = st.colors || ['#334155', '#0f172a'];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="300" height="300" fill="url(#g)"/><text x="150" y="172" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="88" font-weight="700" fill="#fff" text-anchor="middle">${initials(st.name).replace(/[<&>]/g, '')}</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/** The player's track for a station (a song of passage): no duration, its stream as the source. */
export function stationTrack(st, { liveWord = 'En direct', now = null, songArt = true, hls = false, relay = '' } = {}) {
    // `hls`: this device plays FIP by its HLS stream; `relay`: the local relay's address (live-view.js).
    const streamUrl = hls && hlsUrl(st) ? HLS_PREFIX + st.id : adFreeUrl(st, relay);
    // What it plays now (live-now.js): the song and its artist, the station as the album; its cover if the radio
    // gives one and he wants the song's (`songArt`, Lucas 21 Nov.: « choisir si on affiche l'artwork de la radio
    // ou l'artwork du morceau »). A show without a song (NTS): its name, then the station.
    if (now && now.title) {
        return {
            id: PREFIX + st.id,
            title: now.title,
            artist: now.artist || [st.name, liveWord].join(' · '),
            album: st.name,
            cover: (songArt && now.cover) || stationCover(st),
            duration: 0,
            streamUrl,
            live: true,
        };
    }
    return {
        id: PREFIX + st.id,
        title: st.name,
        artist: [liveWord, st.where].filter(Boolean).join(' · '),
        album: st.tag || '',
        cover: stationCover(st),
        duration: 0,
        streamUrl,
        live: true,
    };
}
