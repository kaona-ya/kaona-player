// The relay of Kaona's desktop and iPhone apps to YouTube's official player,
// served at https://lucasmoreau.fr/kaona-player/yt-relay.html.
//
// YouTube refuses to play a video embedded in a page that has no http(s)
// address (error 153), and the apps run from tauri://localhost (iPhone, Mac)
// or http://tauri.localhost (Windows). So the app frames this page, which has
// a real address, and this page frames youtube-nocookie.com: YouTube sees
// lucasmoreau.fr as the embedding page.
//
// Nothing else changes: the app speaks the IFrame Player API's postMessage
// protocol (src/app/youtube-dock.js) and this page passes each message along,
// from the app to the player and from the player to the app, and nothing
// from anyone else. No script of YouTube runs here.

(() => {
    const YT = 'https://www.youtube-nocookie.com';
    const FROM_PLAYER = [YT, 'https://www.youtube.com'];
    // The apps, and their dev builds (Vite on localhost:1420).
    const APPS = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost', 'http://localhost:1420'];

    const q = new URLSearchParams(location.search);
    const video = q.get('v') || '';
    if (!/^[\w-]{11}$/.test(video) || window.parent === window) return;

    const params = new URLSearchParams({
        enablejsapi: '1', playsinline: '1', rel: '0', iv_load_policy: '3',
        autoplay: q.get('autoplay') === '1' ? '1' : '0',
        origin: location.origin, widget_referrer: location.origin,
    });
    const start = parseInt(q.get('start') || '', 10);
    if (start > 1) params.set('start', String(start));

    const frame = document.createElement('iframe');
    frame.title = 'Lecteur YouTube';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.src = `${YT}/embed/${video}?${params}`;
    document.body.append(frame);

    let app = null; // the app's origin, known from its first message
    window.addEventListener('message', (e) => {
        if (e.source === window.parent && APPS.includes(e.origin)) {
            app = e.origin;
            if (typeof e.data === 'string' && e.data.length < 4096 && frame.contentWindow) frame.contentWindow.postMessage(e.data, YT);
        } else if (e.source === frame.contentWindow && FROM_PLAYER.includes(e.origin)) {
            if (app) window.parent.postMessage(e.data, app);
        }
    });
})();
