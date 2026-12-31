// Texts of the library, the sources and the account client that reach the
// screen (errors, toasts). Each key: [French, English] (see ../i18n.js).

export default {
    // library.js › Jellyfin Quick Connect
    'library.quickConnect.jellyfinOnly': ['Quick Connect : un serveur Jellyfin seulement', 'Quick Connect: Jellyfin servers only'],
    'library.quickConnect.disabled': ['Quick Connect est désactivé sur ce serveur : Tableau de bord Jellyfin › Général › Quick Connect', 'Quick Connect is turned off on this server: Jellyfin Dashboard › General › Quick Connect'],
    'library.quickConnect.expired': ['code Quick Connect expiré : recommence', 'Quick Connect code expired: start again'],
    'library.quickConnect.otherUser': ['approuvé pour un autre utilisateur Jellyfin que {user} : rien n’est ajouté', 'approved for a Jellyfin user other than {user}: nothing added'],
    'library.quickConnect.authorizeJellyfinOnly': ['un serveur Jellyfin seulement', 'Jellyfin servers only'],

    // library.js › adding a server
    'library.addServer.mixedContent': ["depuis le site, un serveur en http:// n'est pas joignable ; donne-lui une adresse https (Tailscale Serve, tunnel Cloudflare) ou utilise l'application de bureau", "from the website, a server on http:// can't be reached; give it an https address (Tailscale Serve, Cloudflare tunnel) or use the desktop app"],
    'library.addServer.unreachable': ['serveur injoignable : adresse ou certificat', "can't reach the server: check the address or certificate"],
    'library.addServer.httpOnlyLocal': ["ce serveur ne répond pas en https à cette adresse du réseau local (il n'y parle que http). Depuis le site, donne son adresse https publique ou Tailscale Serve, du type https://nas.ton-tailnet.ts.net, ou utilise l'application de bureau", "this server doesn't answer over https at this local network address (it only speaks http there). From the website, give its public https address or a Tailscale Serve one, like https://nas.your-tailnet.ts.net, or use the desktop app"],
    'library.addServer.unreachableBrowser': ["serveur injoignable depuis le navigateur : adresse fausse, certificat refusé, ou serveur qui n'autorise pas cette origine (CORS). Avec Tailscale Serve, vérifie que Tailscale est actif sur cet appareil", "can't reach the server from the browser: wrong address, refused certificate, or a server that doesn't allow this origin (CORS). With Tailscale Serve, check that Tailscale is on on this device"],

    // library.js › account services (SoundCloud, Spotify)
    'library.service.unknown': ['service inconnu : {kind}', 'unknown service: {kind}'],
    'library.service.timeout': ['{name} n\'a pas répondu à temps : relance « Connecter {name} »', '{name} didn\'t answer in time: try “Connect {name}” again'],
    'library.service.notConfigured': ['{name} n\'est pas configuré sur le serveur Kaolu', '{name} isn\'t set up on the Kaolu server'],
    'library.service.notLinked': ['{name} n\'est pas relié à ton compte : « Connecter {name} » d\'abord', '{name} isn\'t linked to your account: use “Connect {name}” first'],

    // library.js › a server's own playlists
    'library.serverPlaylist.cantRename': ['ce serveur ne permet pas de renommer ses playlists depuis Kaolu', "this server doesn't let Kaolu rename its playlists"],
    'library.serverPlaylist.cantDelete': ['ce serveur ne permet pas de supprimer ses playlists depuis Kaolu', "this server doesn't let Kaolu delete its playlists"],
    'library.serverPlaylist.theServer': ['Le serveur', 'The server'],
    'library.serverPlaylist.refusedRename': ['{server} refuse : ton compte n’a pas le droit de renommer cette playlist', "{server} refused: your account isn't allowed to rename this playlist"],
    'library.serverPlaylist.refusedDelete': ['{server} refuse : ton compte n’a pas le droit de supprimer cette playlist', "{server} refused: your account isn't allowed to delete this playlist"],
    'library.playlist.needName': ['Donne un nom à la playlist', 'Give the playlist a name'],
    'library.playlist.notFound': ['playlist introuvable', 'playlist not found'],
    'library.playlist.spotifyOnly': ['Les titres Spotify restent chez Spotify : ils ne vont pas dans une playlist Kaona', 'Spotify songs stay in Spotify: they can’t go into a Kaona playlist'],
    'library.server.offline': ['serveur hors ligne', 'server offline'],

    // library.js › lyrics, playlists, copies, downloads
    'library.lyrics.fromFile': ['le fichier', 'the file'],
    'library.playlist.unavailableTrack': ['Titre indisponible', 'Song unavailable'],
    'library.spare.notJellyfin': ['Une adresse de secours ne se met que sur un serveur Jellyfin', 'A spare address is only for a Jellyfin server'],
    'library.offlineNoRefresh': ['Hors ligne : les serveurs ne répondent pas', 'Offline: the servers cannot be reached'],
    'library.serverSilent': ['Le serveur ne répond pas', 'The server is not answering'],
    'library.addressMoved': ['Cette adresse renvoie vers {to}. Si c’est le bon serveur, c’est cette adresse qu’il faut saisir', 'This address leads to {to}. If that is the right server, enter that address instead'],
    'library.copy.locked': ['Spotify ne donne pas les titres de cette playlist (elle appartient à un autre compte)', "Spotify doesn't share the songs of this playlist (it belongs to another account)"],
    'library.copy.empty': ['playlist vide', 'empty playlist'],
    'library.download.needsApp': ['le téléchargement demande l’application', 'downloading needs the app'],

    // library.js › tracks that won't play
    'library.unplayable.soundcloudBlocked': ['Indisponible sur SoundCloud (droits, région ou SoundCloud Go+)', 'Unavailable on SoundCloud (rights, region or SoundCloud Go+)'],
    'library.unplayable.spotify': ['Spotify ne se lit pas dans Kaona, et ce titre n’est dans aucune autre de tes sources', "Spotify doesn't play in Kaona, and this song isn't in any of your other sources"],
    'library.unplayable.spotifyOnly': ['Spotify n’a pas pu lire ce titre ici. Ouvre-le dans Spotify', "Spotify couldn't play this song here. Open it in Spotify"],
    'library.unplayable.spotifyHere': ['Spotify n’a pas pu lire ce titre ici', "Spotify couldn't play this song here"],
    'library.unplayable.elsewhere': ['Sa source n’est pas sur cet appareil, et ce titre n’est dans aucune autre de tes sources', "Its source isn't on this device, and this song isn't in any of your other sources"],
    'library.stream.noSource': ['source introuvable pour ce titre', 'no source found for this song'],

    // library.js › alternatives (the same song in another source)
    'library.source.localFiles': ['fichiers locaux', 'local files'],
    'library.source.other': ['une autre source', 'another source'],
    'library.alternatives.timeout': ['délai dépassé', 'timed out'],
    'library.alternatives.unknown': ['alternative inconnue', 'unknown alternative'],

    // sources/jellyfin.js
    'jellyfin.quickConnect.disabledHelp': ['Quick Connect est désactivé sur ce serveur (Tableau de bord Jellyfin › Général › Quick Connect)', 'Quick Connect is turned off on this server (Jellyfin Dashboard › General › Quick Connect)'],
    'jellyfin.quickConnect.http': ['Jellyfin Quick Connect : HTTP {status}', 'Jellyfin Quick Connect: HTTP {status}'],
    'jellyfin.unexpectedReply': ['réponse Jellyfin inattendue', 'unexpected reply from Jellyfin'],
    'library.emby.notFound': ['Aucun serveur Emby à cette adresse.', 'No Emby server at this address.'],
    'plex.tvHttp': ['plex.tv a répondu : HTTP {status}', 'plex.tv answered: HTTP {status}'],
    'plex.unexpectedReply': ['Réponse inattendue de plex.tv', 'Unexpected reply from plex.tv'],
    'plex.pinExpired': ['Le code Plex a expiré : recommence.', 'The Plex code expired: start again.'],
    'plex.refused': ['Plex a refusé ce jeton : reconnecte-toi avec Plex.', 'Plex refused this token: sign in with Plex again.'],
    'plex.noMusic': ['Ce serveur Plex n’a aucune bibliothèque de musique.', 'This Plex server has no music library.'],
    'plex.addressMoved': ["L’adresse donnée par Plex renvoie vers {to} : vérifie-la dans les réglages réseau de ton serveur Plex.", "The address Plex gives leads to {to}: check it in your Plex server’s network settings."],
    'plex.addAgain': ["Puis ajoute ce serveur de nouveau avec « Se connecter avec Plex » : ses titres et ses téléchargements restent.", "Then add this server again with “Sign in with Plex”: its songs and downloads stay."],
    'jellyfin.quickConnect.expired': ['code Quick Connect expiré : recommence', 'Quick Connect code expired: start again'],
    'jellyfin.login.refused': ["nom d'utilisateur ou mot de passe refusé par Jellyfin", 'Jellyfin refused the username or password'],
    'jellyfin.quickConnect.incomplete': ['code Quick Connect incomplet', 'incomplete Quick Connect code'],
    'jellyfin.quickConnect.unknownCode': ['code inconnu ou expiré', 'unknown or expired code'],
    'jellyfin.quickConnect.disabled': ['Quick Connect est désactivé sur ce serveur', 'Quick Connect is turned off on this server'],
    'jellyfin.noSession': ['Jellyfin : pas de session', 'Jellyfin: no session'],

    // sources/soundcloud.js › quotas
    'soundcloud.quota.blocked': ['quota SoundCloud atteint : plus de requête avant {time}', 'SoundCloud quota reached: no more requests until {time}'],
    'soundcloud.quota.device': [
        ({ n, streams }) => `limite de cet appareil atteinte pour aujourd’hui (${n} ${streams ? 'lectures' : 'recherches'} SoundCloud)`,
        ({ n, streams }) => `this device's SoundCloud quota for today is used up (${n} ${streams ? 'plays' : 'searches'})`,
    ],
    // sources/soundcloud.js › API calls
    'soundcloud.noToken': ['SoundCloud : pas de jeton (relie SoundCloud dans Sources)', 'SoundCloud: no token (link SoundCloud in Sources)'],
    'soundcloud.unreachable': ['SoundCloud injoignable : {msg}', "can't reach SoundCloud: {msg}"],
    'soundcloud.tokenRefused': ['SoundCloud refuse le jeton : relie SoundCloud à nouveau dans Sources', 'SoundCloud refused the token: link SoundCloud again in Sources'],
    'soundcloud.quota.app': ['quota SoundCloud atteint : SoundCloud est mis en pause sur cet appareil pour un moment', 'SoundCloud quota reached: SoundCloud is paused on this device for a while'],
    'soundcloud.notFound': ['introuvable sur SoundCloud', 'not found on SoundCloud'],
    'soundcloud.http': ['SoundCloud {path} : HTTP {status}', 'SoundCloud {path}: HTTP {status}'],
    'soundcloud.blocked': ['titre bloqué par SoundCloud (droits ou région)', 'song blocked by SoundCloud (rights or region)'],
    'soundcloud.noStream': ['SoundCloud ne propose aucun flux pour ce titre', 'SoundCloud offers no stream for this song'],

    // sources/spotify.js
    'spotify.paused': ['Spotify en pause jusqu’à {time} (quota de l’app atteint)', 'Spotify paused until {time} (app quota reached)'],
    'spotify.noToken': ['Spotify : pas de jeton (relie Spotify dans Sources)', 'Spotify: no token (link Spotify in Sources)'],
    'spotify.unreachable': ['Spotify injoignable : {msg}', "can't reach Spotify: {msg}"],
    'spotify.tokenRefused': ['Spotify refuse le jeton : relie Spotify à nouveau dans Sources', 'Spotify refused the token: link Spotify again in Sources'],
    'spotify.forbidden': ['Spotify refuse l’accès (compte absent de l’app en mode développement, ou playlist d’un autre compte)', "Spotify refused access (account not added to the app in development mode, or another account's playlist)"],
    'spotify.playRefused': ['Spotify a refusé de lancer ce titre', 'Spotify refused to start this song'],
    'spotify.noDevice': ['aucun appareil Spotify actif : ouvre l’app Spotify sur cet appareil (ou un autre), puis relance', 'no active Spotify device: open the Spotify app on this device (or another one), then try again'],
    'spotify.notFound': ['introuvable sur Spotify', 'not found on Spotify'],
    'spotify.http': ['Spotify {path} : HTTP {status}', 'Spotify {path}: HTTP {status}'],
    'spotify.unplayable': ['Spotify ne se lit pas dans Kaona : le même titre est cherché dans tes autres sources', "Spotify doesn't play in Kaona: looking for the same song in your other sources"],

    // sources/uppwind.js
    'uppwind.catalog.http': ['catalogue Uppwind : HTTP {status}', 'Uppwind catalog: HTTP {status}'],
    'uppwind.catalog.unexpected': ['catalogue Uppwind : réponse inattendue', 'Uppwind catalog: unexpected reply'],
    'uppwind.albumNotFound': ['album introuvable : {id}', 'album not found: {id}'],
    'uppwind.trackNotFound': ['titre introuvable : {id}', 'song not found: {id}'],

    // sources/youtube.js
    'youtube.quota': ['quota YouTube du jour épuisé (10 000 unités), réessaie demain', "today's YouTube quota is used up (10,000 units), try again tomorrow"],
    'youtube.keyRefused': ['clé API YouTube refusée', 'YouTube API key refused'],
    'youtube.notEnabled': ["l'API YouTube Data v3 n'est pas activée pour cette clé", "YouTube Data API v3 isn't enabled for this key"],
    'youtube.keyRestricted': ['la clé API refuse cette application (restriction de la clé)', "the API key doesn't allow this app (key restriction)"],
    'youtube.error': ['YouTube : {msg}', 'YouTube: {msg}'],
    'youtube.noKey': ['aucune clé API YouTube dans les Réglages', 'no YouTube API key in Settings'],

    // kaona-client/index.js › the Kaona server
    'kaonaClient.serverDown': ['le serveur Kaolu ne répond pas : {msg}', "the Kaolu server isn't responding: {msg}"],
    'kaonaClient.http': ['Kaolu : HTTP {status}', 'Kaolu: HTTP {status}'],
    'kaonaClient.needSession': ['Connecte-toi avec Kaolu ID : SoundCloud passe par ton compte', 'Sign in with Kaolu ID: SoundCloud goes through your account'],
    'kaonaClient.invalidEmail': ['Adresse e-mail invalide', 'Invalid email address'],
    'kaonaClient.accountKept': ['connexion annulée, rien n’a changé sur cet appareil', 'sign-in cancelled, nothing changed on this device'],
    'kaonaClient.signInFirst': ['Connecte-toi d’abord sur cet appareil', 'Sign in on this device first'],
    // kaona-client/index.js › the demo account (no server)
    'kaonaClient.signInRequired': ['connexion requise', 'sign-in required'],
    'kaonaClient.pairing.expired': ['code expiré : recommence depuis le nouvel appareil', 'code expired: start again from the new device'],
    'kaonaClient.pairing.unknown': ['code inconnu ou expiré', 'unknown or expired code'],
    'kaonaClient.needServer': ['{service} demande un serveur Kaolu (VITE_KAONA_API)', '{service} needs a Kaolu server (VITE_KAONA_API)'],
    'kaonaClient.youtubeNeedsServer': ['YouTube par le compte demande un serveur Kaolu', 'YouTube through the account needs a Kaolu server'],
    'kaonaClient.deviceOffline': ["cet appareil n'est plus en ligne", 'this device is no longer online'],
    'kaonaClient.badQuickConnect': ['demande Quick Connect invalide', 'invalid Quick Connect request'],
    'kaonaClient.secretSetting': ["{key} n'a rien à faire sur le compte", "{key} doesn't belong on the account"],
    'kaonaClient.newerVersion': ['une version plus récente existe', 'a newer version exists'],
    'kaonaClient.changedElsewhere': ['modifiée ailleurs depuis', 'changed elsewhere since'],
    'kaonaClient.playlistNotFound': ['playlist introuvable', 'playlist not found'],
    'kaonaClient.incompleteSource': ['source incomplète', 'incomplete source'],

    // hosts/host-tauri.js, hosts/host-web.js › local folders
    'hostTauri.folders.androidDenied': ['Kaolu n’a pas accès à la musique du téléphone : Réglages Android › Applications › Kaolu Player › Autorisations › Musique et audio.', 'Kaolu doesn’t have access to phone music: Android Settings › Apps › Kaolu Player › Permissions › Music and audio.'],
    'hostTauri.folders.mobile': ["Les dossiers de l'appareil arrivent plus tard sur mobile ; ajoute un serveur de musique.", 'Device folders are coming later on mobile; add a music server instead.'],
    'hostTauri.folders.pickerTitle': ['Dossiers de musique', 'Music folders'],
    'hostTauri.openExternal.refused': ['adresse refusée : {url}', 'address refused: {url}'],
    'hostWeb.folders.needDesktop': ["Les dossiers locaux demandent l'application de bureau.", 'Local folders need the desktop app.'],

    // hosts/native-audio.js, hosts/stream-element.js › streams
    'nativeAudio.noSource': ['aucune source', 'no source'],
    'streamElement.hlsUnsupported': ['ce navigateur ne lit pas le HLS', "this browser can't play HLS"],
    'streamElement.hlsUnreadable': [
        ({ details }) => 'flux HLS illisible' + (details ? ` (${details})` : ''),
        ({ details }) => 'unreadable HLS stream' + (details ? ` (${details})` : ''),
    ],
    'streamElement.noStream': ['aucun flux pour ce titre', 'no stream for this song'],
    // How this device calls itself (host-tauri.js thisDevice), in a sentence.
    'hostTauri.thisNamed': ['ce {device}', 'this {device}'],
    'hostTauri.thisPhone': ['ce téléphone', 'this phone'],
    'hostTauri.thisComputer': ['cet ordinateur', 'this computer'],
    // Sources that follow the account: a new address, a removal, on every device
    'library.address.notServer': ["Seule l’adresse d’un serveur Jellyfin, Emby ou Subsonic se change", "Only a Jellyfin, Emby or Subsonic server’s address can change"],
    'library.address.unreachable': ["Aucun serveur Jellyfin ne répond à cette adresse", "No Jellyfin server answers at this address"],
    'library.address.notSame': ["Cette adresse mène à un autre serveur Jellyfin", "This address leads to another Jellyfin server"],
    'library.address.otherEmby': ["Cette adresse mène à un autre serveur Emby", "This address leads to another Emby server"],
    'library.address.changedSince': ["Cette adresse a changé entre-temps : relis-la avant d’accepter", "This address has changed in the meantime: read it again before accepting"],
    // Local music on the iPhone: folders chosen in the Files app, a file opened from it
    // (host-tauri.js, library.js, views.js viewSources, opened-files.js).
    'localMusic.note': ['Ajoute un dossier de l’app Fichiers (Sur mon iPhone, iCloud Drive…), ou dépose des fichiers audio dans Fichiers › Sur mon iPhone › Kaolu Player.', 'Add a folder from the Files app (On My iPhone, iCloud Drive…), or drop audio files into Files › On My iPhone › Kaolu Player.'],
    'localMusic.addFolder': ['+ Dossier de musique', '+ Music folder'],
    'localMusic.docs': ['Dossier Kaolu Player', 'Kaolu Player folder'],
    'localMusic.docsPlace': ['Fichiers › Sur mon iPhone › Kaolu Player', 'Files › On My iPhone › Kaolu Player'],
    'localMusic.missing': ['Introuvable : iOS ne donne plus accès à ce dossier. Ses titres sont gardés.', 'Not found: iOS no longer gives access to this folder. Its songs are kept.'],
    'localMusic.relink': ['Choisir à nouveau', 'Choose again'],
    'localMusic.notDownloaded': ['iCloud : {n} fichier(s) pas encore sur l’iPhone. Télécharge-les dans Fichiers pour les écouter.', 'iCloud: {n} file(s) not on the iPhone yet. Download them in Files to play them.'],
    'localMusic.unread': ['{n} fichier(s) dans un format que cet iPhone ne lit pas ({formats}).', '{n} file(s) in a format this iPhone can’t play ({formats}).'],
    'localMusic.nested': ['Ce dossier est déjà dans ta musique, ou en contient un qui y est.', 'This folder is already in your music, or contains one that is.'],
    'localMusic.pickFailed': ['iOS n’a pas donné accès à ce dossier.', 'iOS didn’t give access to this folder.'],
    'localMusic.openFile': ['Ouvrir un fichier audio…', 'Open an audio file…'],
    'localMusic.playing': ['Lecture de « {title} »', 'Playing “{title}”'],
    'localMusic.add': ['Ajouter à ma musique', 'Add to my music'],
    'localMusic.added': ['Ajouté à ta musique', 'Added to your music'],
    'localMusic.openFailed': ['Ce fichier ne s’ouvre pas : {msg}', 'This file won’t open: {msg}'],
    'localMusic.ctx': ['Fichier ouvert', 'Opened file'],
    'localMusic.format': ['Format {format} : cet appareil ne le lit pas', '{format} format: this device can’t play it'],
    'library.spotifyRemoveScope': ['Retiré dans Kaona. Pour le retirer aussi de Spotify, relie Spotify une fois (Réglages › Services) : Kaona doit pouvoir modifier tes playlists.', 'Removed in Kaona. To remove it from Spotify too, link Spotify again once (Settings › Services): Kaona needs to edit your playlists.'],
    'library.spotifyRemoveFailed': ['Retiré dans Kaona, mais Spotify a refusé : {msg}', 'Removed in Kaona, but Spotify refused: {msg}'],
};
