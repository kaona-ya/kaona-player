// Notifications « le nouvel épisode est arrivé » et « ce que tu as demandé est prêt » : ce qui se décide
// sans réseau, sans écran et sans horloge (tout est donné en paramètre). Testé dans scripts/check-notif.mjs.
//
// Qui fait quoi :
// - le natif (iPhone : KaonaNotifications, dans l'appli Kaolu Player) fait les requêtes, garde l'état
//   sur l'appareil et pose les notifications ; il ne décide rien ;
// - ce fichier dit quoi demander (`plan`) et quoi annoncer (`decide`).
//
// Pour que le natif exécute exactement ce code (JavaScriptCore sur iPhone, sans la page : en arrière-plan
// elle ne tourne pas), `notifCore` ne se sert de RIEN en dehors de son propre corps : son texte
// (`notifCoreSource`) est remis au natif par la page et suffit à lui seul. Ne rien importer ici, ne
// rien lire du module depuis l'intérieur de `notifCore` (le test l'exécute dans un contexte vide).
//
// Les règles :
// - « une série que je suis » : en favori dans Jellyfin, ou un épisode vu depuis moins d'un an (ce que
//   Jellyfin range dans « À suivre », /Shows/NextUp) ;
// - un épisode est nouveau s'il a été ajouté au serveur après le premier relevé, n'a jamais été annoncé
//   et n'est pas déjà vu ; les épisodes hors saison (saison 0) ne comptent pas ; plusieurs épisodes
//   d'une série d'un coup : une seule notification ;
// - une demande est prête quand Seerr la dit terminée ou disponible (comme « Mes demandes ») ;
// - jamais deux fois la même chose (l'état garde ce qui a été vu), jamais pour un film ou un épisode
//   déjà vu, et le premier relevé ne fait que retenir l'état (rien n'est annoncé) ;
// - « pas entre 23 h et 8 h » : ce qui arrive la nuit est remis à 8 h, et retiré d'ici là si on l'a
//   regardé entre-temps.
//
// Les identifiants (`ep:<série>:<saison>:<épisode>`, `req:<demande>`) sont ceux que kaona-api donnera à
// ses vraies notifications push : la même nouvelle ne s'affichera pas deux fois.

//
// Les phrases sont écrites ici en français ; `settings.texts` (et le 3e argument d'`activity`) porte celles de la
// langue montrée, par leur phrase française (NOTIF_TEXTS, que la page traduit : notif.js, notifTexts). Sans elles :
// le français. Le journal (`log`) n'en dépend pas.

export function notifCore() {
    const VERSION = 2; // 2 : le suivi des demandes (activités en direct) ; un état de la version 1 est repris tel quel
    const DAY = 86400000;
    const FOLLOW_DAYS = 365; // un épisode vu depuis moins d'un an : la série est suivie
    const QUIET_FROM = 23; // « pas entre 23 h et 8 h »
    const QUIET_TO = 8;
    const MAX_NOTIFS = 6; // au plus par relevé ; le reste est retenu sans être annoncé
    const KEEP_DAYS = 400; // ce qui a été vu est oublié après (l'état ne grossit pas sans fin)
    const OLD_DAYS = 365; // ajouté il y a plus longtemps : jamais « nouveau » (moins que KEEP_DAYS)
    const SLACK_DAYS = 2; // un fichier créé peu avant le premier relevé mais rangé après compte encore
    const EPISODES = 200; // les derniers épisodes ajoutés, relus à chaque relevé
    const TMDB_IMG = 'https://image.tmdb.org/t/p/w342';

    const enc = encodeURIComponent;
    const arr = (v) => (Array.isArray(v) ? v : []);
    const good = (r) => !!r && Number(r.status) === 200 && r.body !== null && typeof r.body === 'object';
    const itemsOf = (r) => (good(r) ? arr(Array.isArray(r.body) ? r.body : r.body.Items) : []);
    const pad = (n) => (n < 10 ? '0' : '') + n;
    const code = (e) => `S${pad(e.season)}E${pad(e.episode)}`;
    const int = (v) => (Number.isInteger(Number(v)) && v !== null && v !== '' ? Number(v) : null);
    const str = (v) => (v === null || v === undefined ? '' : String(v));
    // La phrase dans la langue remise par la page, ses {valeurs} mises en une fois (un titre peut contenir des accolades).
    const sayIn = (texts) => (fr, vars) => str((texts && texts[fr]) || fr).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? str(vars[k]) : m));

    // Une demande prête : comme « Mes demandes » (app.js, requestStage).
    const ready = (r) => !!r && (r.approval === 'terminée' || Number(r.status) === 5);

    // ---- Le suivi d'une demande (Lucas, 23 nov. : « voir où est-ce que ça en est ») : l'activité en direct de
    // l'iPhone (écran verrouillé, Dynamic Island), d'après GET /v1/video/demandes/en-cours de kaona-api
    // (progress.js). La même règle sert à la page, appli à l'écran (request-activity.js), et au natif en
    // arrière-plan. Sans push d'Apple, l'activité ne change qu'aux relevés : entre deux, la barre et le
    // compte à rebours avancent seuls (playbackStart/playbackEnd, tirés du pourcentage et du temps restant),
    // une estimation jusqu'au relevé suivant ; passé `staleAt` sans nouvelles, l'activité le dit.
    const FOLLOW_STAGES = ['attente', 'telechargement', 'rangement', 'probleme'];
    const ETA_MAX_SEC = 7 * 86400;
    const STALE_MS = 30 * 60000;
    const num = (v) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v));
    const dec1 = (v) => v.toFixed(1).replace(/\.0$/, '').replace('.', ',');
    // Comme request-progress.js (fmtGo, fmtSpeed), que ce texte ne peut pas importer.
    function goText(gb, say) {
        const v = num(gb);
        if (v === null || v < 0) return '';
        if (v < 1) return `${Math.max(1, Math.round(v * 1000))} ${say('Mo')}`;
        return v >= 100 ? `${Math.round(v)} ${say('Go')}` : `${dec1(v)} ${say('Go')}`;
    }
    function speedText(mbs, say) {
        const v = num(mbs);
        if (v === null || v <= 0) return '';
        if (v >= 1000) return `${dec1(v / 1000)} ${say('Go')}/s`;
        return v < 10 ? `${dec1(v)} ${say('Mo')}/s` : `${Math.round(v)} ${say('Mo')}/s`;
    }
    const followKey = (p) => `req:${p && p.type === 'tv' ? 'tv' : 'movie'}:${int(p && p.tmdbId)}`;

    // Ce que l'activité d'une demande montre : { id, kind: 'request', action: 'update' | 'end', title, subtitle,
    // detail, progress (0 à 1, -1 sans barre), playbackStart, playbackEnd (ms, 0 sans estimation), done, staleAt },
    // ou null (une étape qui ne se suit pas). « Disponible » termine l'activité.
    function activity(p, now, texts) {
        if (!p || !int(p.tmdbId)) return null;
        const say = sayIn(texts);
        const percent = (n) => say('{n} %', { n });
        const stage = str(p.stage).toLowerCase();
        const tv = p.type === 'tv';
        const title = str(p.title).trim() || say(tv ? 'Ta série' : 'Ton film');
        const frac = num(p.progress) === null ? null : Math.max(0, Math.min(1, num(p.progress)));
        const pct = frac === null ? null : Math.floor(frac * 100);
        const e = p.episodes;
        const total = e ? num(e.total) : null;
        const eps = total ? say((num(e.done) || 0) > 1 ? '{a} épisodes sur {b}' : '{a} épisode sur {b}', { a: num(e.done) || 0, b: total }) : '';
        const withEps = (text) => [text, eps].filter(Boolean).join(' · ');
        const base = { id: followKey(p), kind: 'request', title, subtitle: '', detail: '', progress: -1, playbackStart: 0, playbackEnd: 0, done: false, staleAt: now + STALE_MS };
        if (stage === 'disponible') return { ...base, action: 'end', subtitle: say('Disponible sur Kaolu'), progress: 1, done: true, staleAt: 0 };
        if (!FOLLOW_STAGES.includes(stage)) return null;
        if (stage === 'rangement') return { ...base, action: 'update', subtitle: withEps(say('Arrivée sur Kaolu…')), detail: percent(100), progress: 1 };
        if (stage === 'attente') return { ...base, action: 'update', subtitle: withEps(say('En attente…')), detail: pct ? percent(pct) : '', progress: pct ? frac : -1 };
        if (stage === 'probleme') {
            const why = str(p.problem).trim();
            return { ...base, action: 'update', subtitle: why ? say('Problème : {e}', { e: why }) : say('Problème : le téléchargement est bloqué'), detail: pct !== null ? percent(pct) : '', progress: frac === null ? -1 : frac };
        }
        // En téléchargement : le temps restant s'affiche en compte à rebours (playbackEnd), pas dans le texte.
        let left = num(p.leftGb);
        if (left === null && num(p.sizeGb) !== null && frac !== null) left = num(p.sizeGb) * (1 - frac);
        const leftText = goText(left, say);
        const parts = [leftText ? say(leftText.startsWith('1 ') ? '{taille} restant' : '{taille} restants', { taille: leftText }) : '', speedText(p.speedMBs, say)].filter(Boolean);
        const eta = num(p.etaSec);
        let start = 0;
        let end = 0;
        if (frac !== null && frac < 0.999 && eta !== null && eta > 0 && eta < ETA_MAX_SEC) {
            end = Math.round(now + eta * 1000);
            start = Math.round(now - (frac * eta * 1000) / (1 - frac));
        }
        return {
            ...base,
            action: 'update',
            subtitle: withEps(parts.join(' · ') || say('Téléchargement…')),
            detail: pct !== null ? percent(pct) : '',
            progress: frac === null ? -1 : frac,
            playbackStart: start,
            playbackEnd: end,
            // L'estimation tient jusqu'à son heure d'arrivée ; sans estimation, une demi-heure sans nouvelles.
            staleAt: end ? Math.max(end, now + STALE_MS) : now + STALE_MS,
        };
    }

    function availableNotice(p, say) {
        const tv = p.type === 'tv';
        const title = str(p.title).trim();
        return {
            id: followKey(p),
            kind: 'request',
            thread: 'demandes',
            title: title ? say('{titre} est prêt', { titre: title }) : say(tv ? 'Ta série est prête' : 'Ton film est prêt'),
            body: say(tv ? 'La série que tu as demandée est arrivée sur Kaolu.' : 'Le film que tu as demandé est arrivé sur Kaolu.'),
            route: `#/${tv ? 'serie' : 'film'}/${int(p.tmdbId)}`,
            item: '',
            keys: [],
            image: p.posterPath && /^\/[\w.-]+$/.test(p.posterPath) ? { url: TMDB_IMG + p.posterPath } : null,
        };
    }

    // Les épisodes tels que le relevé s'en sert (les spéciaux et ceux sans numéro n'y sont pas).
    function episodesOf(response) {
        const out = [];
        for (const it of itemsOf(response)) {
            if (!it || it.Type !== 'Episode' || !it.Id || !it.SeriesId) continue;
            if (it.LocationType === 'Virtual') continue;
            const season = int(it.ParentIndexNumber);
            const episode = int(it.IndexNumber);
            if (season === null || episode === null || season < 1) continue;
            out.push({
                id: str(it.Id),
                seriesId: str(it.SeriesId),
                series: str(it.SeriesName),
                name: str(it.Name),
                season,
                episode,
                key: `${it.SeriesId}:${season}:${episode}`,
                added: Date.parse(it.DateCreated || '') || 0,
                played: !!(it.UserData && it.UserData.Played),
            });
        }
        return out;
    }

    // Un épisode sans vrai titre (« Episode 5 », « Épisode 5 ») : son numéro suffit.
    const realName = (e) => !!e.name && !/^(e|é)pisode\s*\d+$/i.test(e.name.trim());

    function plan({ config = {}, settings = {}, state = null, now = 0, responses = null } = {}) {
        const jf = config.jellyfin && config.jellyfin.userId ? config.jellyfin : null;
        const uid = jf ? enc(jf.userId) : '';
        const out = [];
        if (!responses) {
            if (settings.episodes && jf) {
                const cutoff = new Date(now - FOLLOW_DAYS * DAY).toISOString();
                out.push({ key: 'nextup', service: 'jellyfin', path: `/Shows/NextUp?UserId=${uid}&Limit=200&NextUpDateCutoff=${enc(cutoff)}&EnableTotalRecordCount=false&EnableImages=false&EnableUserData=false` });
                out.push({ key: 'favorites', service: 'jellyfin', path: `/Users/${uid}/Items?IncludeItemTypes=Series&Filters=IsFavorite&Recursive=true&Limit=500&EnableTotalRecordCount=false&EnableImages=false&EnableUserData=false` });
                out.push({ key: 'episodes', service: 'jellyfin', path: `/Users/${uid}/Items?IncludeItemTypes=Episode&Recursive=true&SortBy=DateCreated&SortOrder=Descending&Limit=${EPISODES}&IsMissing=false&Fields=DateCreated&EnableTotalRecordCount=false&EnableImages=false` });
            }
            if (settings.requests && config.kaona) out.push({ key: 'requests', service: 'kaona', path: '/v1/video/demandes' });
            // `jellyfinToken` : kaona-api redemande au lecteur réseau qui est le profil (en-tête X-Jellyfin-Token).
            if (settings.follow && config.kaona) out.push({ key: 'progress', service: 'kaona', path: '/v1/video/demandes/en-cours', jellyfinToken: true });
            return out;
        }
        // Second tour : ce qui vient d'être demandé et se trouve prêt, et ce qui attend 8 h, est-il déjà vu ?
        if (!jf) return out;
        const ids = new Set();
        const told = (state && state.req && state.req.ready) || null;
        if (settings.requests && told && good(responses.requests)) {
            for (const r of arr(responses.requests.body.results)) {
                if (ready(r) && r.jellyfinId && !told[r.id]) ids.add(str(r.jellyfinId));
            }
        }
        const pending = (state && state.pending) || {};
        for (const id of Object.keys(pending)) {
            if (pending[id] && pending[id].item && pending[id].at > now) ids.add(str(pending[id].item));
        }
        if (ids.size) out.push({ key: 'played', service: 'jellyfin', path: `/Users/${uid}/Items?Ids=${[...ids].slice(0, 40).map(enc).join(',')}&EnableTotalRecordCount=false&EnableImages=false` });
        return out;
    }

    // L'heure de remise : tout de suite, ou 8 h si « pas entre 23 h et 8 h » et qu'il fait nuit.
    // `tzOffsetMin` : les minutes à ajouter à l'heure universelle pour avoir celle de l'appareil.
    function deliverAt(now, quiet, tzOffsetMin = 0) {
        if (!quiet) return now;
        const local = new Date(now + tzOffsetMin * 60000);
        const hour = local.getUTCHours();
        if (hour < QUIET_FROM && hour >= QUIET_TO) return now;
        const eight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + (hour >= QUIET_FROM ? 1 : 0), QUIET_TO, 0, 0) - tzOffsetMin * 60000;
        return eight;
    }

    function episodeNotice(list, serverId, say) {
        const eps = [...list].sort((a, b) => a.season - b.season || a.episode - b.episode);
        const first = eps[0];
        const last = eps[eps.length - 1];
        const series = first.series || say('Série');
        const one = eps.length === 1;
        return {
            id: `ep:${first.key}`,
            kind: 'episode',
            thread: 'episodes',
            title: one ? say('Nouvel épisode : {serie}', { serie: series }) : say('{serie} : {n} nouveaux épisodes', { serie: series, n: eps.length }),
            body: one ? (realName(first) ? `${code(first)} · ${first.name}` : code(first)) : say(eps.length === 2 ? '{a} et {b}' : '{a} à {b}', { a: code(first), b: code(last) }),
            // Un épisode : sa fiche ; plusieurs : celle de la série.
            route: `#/item/${serverId}/${one ? first.id : first.seriesId}`,
            item: one ? first.id : '',
            keys: eps.map((e) => e.key),
            image: { service: 'jellyfin', path: `/Items/${enc(first.seriesId)}/Images/Primary?maxWidth=480&quality=85` },
        };
    }

    function requestNotice(r, serverId, say) {
        const tv = r.mediaType === 'tv';
        const title = str(r.title).trim();
        return {
            id: `req:${r.id}`,
            kind: 'request',
            thread: 'demandes',
            title: title ? say('{titre} est prêt', { titre: title }) : say(tv ? 'Ta série est prête' : 'Ton film est prêt'),
            body: say(tv ? 'La série que tu as demandée est arrivée.' : 'Le film que tu as demandé est arrivé.'),
            route: r.jellyfinId && serverId ? `#/item/${serverId}/${r.jellyfinId}` : r.tmdbId ? `#/${tv ? 'serie' : 'film'}/${r.tmdbId}` : '#/demandes',
            item: r.jellyfinId ? str(r.jellyfinId) : '',
            keys: [],
            image: r.posterPath && /^\/[\w.-]+$/.test(r.posterPath) ? { url: TMDB_IMG + r.posterPath } : null,
        };
    }

    function prune(map, now) {
        const out = {};
        for (const k of Object.keys(map || {})) if (now - Number(map[k]) < KEEP_DAYS * DAY) out[k] = map[k];
        return out;
    }

    // Ce qu'un relevé change : le nouvel état, ce qu'il faut annoncer (`notify`, chacun avec son heure
    // `at`), ce qui attendait 8 h et n'a plus lieu d'être (`cancel`), et un mot pour le journal.
    function decide({ config = {}, settings = {}, state = null, now = 0, tzOffsetMin = 0, responses = {} } = {}) {
        const jf = config.jellyfin && config.jellyfin.userId ? config.jellyfin : null;
        const serverId = jf ? str(jf.serverId) : '';
        const texts = settings.texts && typeof settings.texts === 'object' ? settings.texts : null;
        const say = sayIn(texts);
        // Un autre profil : tout repart d'un premier relevé.
        const who = `${jf ? jf.userId : ''}|${config.kaona && config.kaona.account ? config.kaona.account : ''}`;
        const prev = state && (state.v === VERSION || state.v === 1) && state.who === who ? state : { v: VERSION, who, ep: null, req: null, prog: null, pending: {} };
        const next = { v: VERSION, who, ep: prev.ep, req: prev.req, prog: prev.prog || null, pending: { ...(prev.pending || {}) } };
        const activities = [];
        const notify = [];
        const cancel = [];
        const said = [];
        const playedIds = new Set(itemsOf(responses.played).filter((it) => it && it.UserData && it.UserData.Played).map((it) => str(it.Id)));

        // ---- Les épisodes
        if (!settings.episodes || !jf) {
            next.ep = null;
        } else if (!good(responses.episodes) || !good(responses.nextup) || !good(responses.favorites)) {
            said.push('épisodes : serveur illisible, rien de changé');
        } else {
            const eps = episodesOf(responses.episodes);
            if (!prev.ep) {
                next.ep = { since: now, seen: Object.fromEntries(eps.map((e) => [e.key, now])) };
                said.push(`épisodes : premier relevé, ${eps.length} retenus`);
            } else {
                const followed = new Set([...itemsOf(responses.nextup).map((it) => str(it && it.SeriesId)), ...itemsOf(responses.favorites).map((it) => str(it && it.Id))]);
                followed.delete('');
                const seen = prune(prev.ep.seen, now);
                // Avant cette date, rien n'est nouveau : le premier relevé, ou un an (ce que `seen` a pu oublier).
                const since = Math.max(Number(prev.ep.since) || 0, now - OLD_DAYS * DAY);
                const fresh = new Map();
                for (const e of eps) {
                    if (seen[e.key]) continue;
                    seen[e.key] = now;
                    // Un vieux fichier remonté dans la liste, un épisode déjà vu, une série qu'on ne suit pas : retenu, pas annoncé.
                    if (e.added < since - SLACK_DAYS * DAY || e.played || !followed.has(e.seriesId)) continue;
                    if (!fresh.has(e.seriesId)) fresh.set(e.seriesId, []);
                    fresh.get(e.seriesId).push(e);
                }
                next.ep = { since, seen };
                for (const list of fresh.values()) notify.push(episodeNotice(list, serverId, say));
                said.push(`épisodes : ${eps.length} lus, ${followed.size} séries suivies, ${[...fresh.values()].reduce((n, l) => n + l.length, 0)} nouveaux`);
            }
            // Ce qui attendait 8 h et a été regardé entre-temps.
            const byKey = new Map(eps.map((e) => [e.key, e]));
            for (const id of Object.keys(next.pending)) {
                const p = next.pending[id];
                if (!p || p.kind !== 'episode' || p.at <= now) continue;
                const keys = arr(p.keys);
                if (keys.length && keys.every((k) => byKey.has(k) && byKey.get(k).played)) cancel.push(id);
            }
        }

        // ---- Le suivi des demandes : les activités en direct, et « prêt » dès que le lecteur réseau l'a (avant Seerr, et pour
        // une version choisie directement, que Seerr ne voit pas). Seulement ce que cet appareil a vu avancer.
        const seerrList = good(responses.requests) ? arr(responses.requests.body.results) : [];
        const seerrTold = (p) => seerrList.some((r) => r && Number(r.tmdbId) === int(p.tmdbId) && (r.mediaType === 'tv') === (p.type === 'tv') && !!(prev.req && prev.req.ready && prev.req.ready[r.id]));
        const progressOk = !!responses.progress && Number(responses.progress.status) === 200 && responses.progress.body !== null && typeof responses.progress.body === 'object';
        if (!settings.follow || !config.kaona) {
            next.prog = null;
        } else if (!progressOk) {
            said.push(`suivi : illisible (${responses.progress ? Number(responses.progress.status) || 0 : 'rien'}), rien de changé`);
        } else {
            const body = responses.progress.body;
            const list = arr(Array.isArray(body) ? body : body.results);
            const was = (prev.prog && prev.prog.active) || {};
            const told = prune((prev.prog && prev.prog.told) || {}, now);
            const active = {};
            const stages = {};
            let news = 0;
            for (const p of list) {
                const a = activity(p, now, texts);
                if (!a) continue;
                if (a.action === 'update') {
                    const stage = str(p.stage).toLowerCase();
                    stages[stage] = (stages[stage] || 0) + 1;
                    active[a.id] = was[a.id] || now;
                    activities.push(a);
                    continue;
                }
                if (!was[a.id]) continue; // déjà là avant que cet appareil ne la voie avancer
                activities.push(a);
                if (!prev.prog || told[a.id] || !settings.requests) continue;
                told[a.id] = now;
                if (seerrTold(p)) continue;
                notify.push(availableNotice(p, say));
                news += 1;
            }
            // Sortie de la liste sans passer par « disponible » (retirée, refusée) : son activité s'arrête.
            for (const id of Object.keys(was)) {
                if (!active[id] && !activities.some((a) => a.id === id)) activities.push({ id, kind: 'request', action: 'end', title: '', subtitle: '', detail: '', progress: -1, playbackStart: 0, playbackEnd: 0, done: false, staleAt: 0 });
            }
            next.prog = { active, told };
            said.push(`suivi : ${list.length} lues, ${Object.keys(active).length} en cours${Object.keys(stages).length ? ` (${Object.keys(stages).map((k) => `${k} ${stages[k]}`).join(', ')})` : ''}, ${news} prêtes à annoncer`);
        }

        // ---- Les demandes
        if (!settings.requests || !config.kaona) {
            next.req = null;
        } else if (!good(responses.requests)) {
            said.push('demandes : illisibles, rien de changé');
        } else {
            const list = arr(responses.requests.body.results).filter((r) => r && r.id !== null && r.id !== undefined);
            const done = list.filter(ready);
            if (!prev.req) {
                next.req = { ready: Object.fromEntries(done.map((r) => [r.id, now])) };
                said.push(`demandes : premier relevé, ${done.length} prêtes retenues`);
            } else {
                // Une demande déjà dite prête le reste tant qu'elle est dans la liste (et un bon moment après).
                const inList = new Set(list.map((r) => str(r.id)));
                const told = {};
                for (const k of Object.keys(prev.req.ready || {})) {
                    if (inList.has(k) || now - Number(prev.req.ready[k]) < KEEP_DAYS * DAY) told[k] = prev.req.ready[k];
                }
                let news = 0;
                for (const r of done) {
                    if (told[r.id]) continue;
                    // Déjà annoncée par le suivi (le lecteur réseau l'a eue avant que Seerr ne la dise prête).
                    if (next.prog && next.prog.told && next.prog.told[followKey({ type: r.mediaType === 'tv' ? 'tv' : 'movie', tmdbId: r.tmdbId })]) {
                        told[r.id] = now;
                        continue;
                    }
                    // Prête et peut-être déjà vue : sans réponse de Jellyfin là-dessus, on attend le prochain relevé.
                    if (r.jellyfinId && jf && !good(responses.played)) continue;
                    told[r.id] = now;
                    if (r.jellyfinId && playedIds.has(str(r.jellyfinId))) continue;
                    notify.push(requestNotice(r, serverId, say));
                    news += 1;
                }
                next.req = { ready: told };
                said.push(`demandes : ${list.length} lues, ${news} prêtes à annoncer`);
            }
            for (const id of Object.keys(next.pending)) {
                const p = next.pending[id];
                if (p && p.kind === 'request' && p.at > now && p.item && playedIds.has(str(p.item))) cancel.push(id);
            }
        }

        // ---- L'heure de chacune, et ce qui attend
        for (const id of Object.keys(next.pending)) {
            if (!next.pending[id] || next.pending[id].at <= now || cancel.includes(id)) delete next.pending[id];
        }
        const at = deliverAt(now, !!settings.quiet, tzOffsetMin);
        const kept = notify.slice(0, MAX_NOTIFS);
        if (notify.length > kept.length) said.push(`${notify.length - kept.length} de plus retenues sans être annoncées`);
        for (const n of kept) {
            n.at = at;
            if (at > now) next.pending[n.id] = { at, kind: n.kind, item: n.item, keys: n.keys };
        }
        if (kept.length && at > now) said.push('remises à 8 h');
        return { state: next, notify: kept, cancel, activities, log: said.join(' ; ') };
    }

    return { version: VERSION, plan, decide, deliverAt, activity };
}

/** Les phrases que `notifCore` dit, à traduire par la page (un test compare cette liste à son texte). */
export const NOTIF_TEXTS = [
    '{n} %', 'Mo', 'Go', 'Ton film', 'Ta série', 'Série', '{a} épisode sur {b}', '{a} épisodes sur {b}', '{taille} restant', '{taille} restants',
    'En attente…', 'Téléchargement…', 'Arrivée sur Kaolu…', 'Disponible sur Kaolu', 'Problème : {e}', 'Problème : le téléchargement est bloqué',
    '{titre} est prêt', 'Ton film est prêt', 'Ta série est prête',
    'Le film que tu as demandé est arrivé.', 'La série que tu as demandée est arrivée.',
    'Le film que tu as demandé est arrivé sur Kaolu.', 'La série que tu as demandée est arrivée sur Kaolu.',
    'Nouvel épisode : {serie}', '{serie} : {n} nouveaux épisodes', '{a} et {b}', '{a} à {b}',
];

/** Le texte remis au natif : une expression qui vaut { version, plan, decide, deliverAt }. */
export const notifCoreSource = () => `(${notifCore.toString()})()`;
