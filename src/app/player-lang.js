// The player (packages/music-player) takes its language once, when it is
// created (options.locale, from i18n.js at start). When Réglages › Langue
// changes, this re-labels what it already built (bar, full-screen view) and
// what it writes afterwards (play/pause, shuffle, « nothing playing »), from
// its own tables (LOCALES), until the next start creates it in the new one.

import { LOCALES } from 'uppwind-music-player';
import { getLang, onLangChange, LANGS } from './i18n.js';

const ATTRS = ['aria-label', 'title'];
// Keys the player writes as visible text (a track title is never touched:
// only these exact strings are).
const TEXT_KEYS = new Set(['nothingPlaying', 'pickSomething', 'live', 'music', 'nowPlaying', 'onAir', 'mode', 'motion', 'grain', 'vignette']);

const EXTRA_LOCALES = {
    it: {
        nothingPlaying: 'Nessuna riproduzione', pickSomething: 'Scegli qualcosa da ascoltare', nowPlaying: 'In riproduzione', nowPlayingRegion: 'In riproduzione',
        music: 'Musica', onAir: 'In onda', live: 'Dal vivo', liveRadio: 'Radio in diretta', player: 'Lettore',
        visualSettings: 'Impostazioni visive', backgroundSettings: 'Impostazioni sfondo', visualMode: 'Modalità visiva', closeFullscreen: 'Chiudi il lettore a schermo intero',
        mode: 'Modalità', motion: 'Movimento', grain: 'Grana', vignette: 'Vignettatura',
        mode_blur: 'Sfocatura', mode_aura: 'Aura', mode_orb: 'Sfera', mode_orbit: 'Orbita', mode_drift: 'Deriva', mode_warp: 'Distorsione', mode_twirl: 'Vortice', mode_pulse: 'Impulso',
        seek: 'Posizione', shuffle: 'Casuale', enableShuffle: 'Attiva riproduzione casuale', disableShuffle: 'Disattiva riproduzione casuale',
        previous: 'Precedente', next: 'Successivo', play: 'Riproduci', pause: 'Pausa',
        repeat: 'Ripeti', enableRepeat: 'Attiva ripetizione', enableRepeatOne: 'Ripeti questo brano', disableRepeat: 'Disattiva ripetizione',
        mute: 'Disattiva audio', unmute: 'Riattiva audio', volume: 'Volume', queue: 'Coda', fullScreen: 'Schermo intero',
        goToCurrent: 'Vai al brano in corso', saveLiked: 'Aggiungi ai preferiti', removeLiked: 'Rimuovi dai preferiti',
        addToPlaylist: 'Aggiungi a una playlist', addToPlaylistShort: 'Aggiungi a una playlist'
    },
    pt: {
        nothingPlaying: 'Nada a tocar', pickSomething: 'Escolhe algo para ouvir', nowPlaying: 'A tocar', nowPlayingRegion: 'Em reprodução',
        music: 'Música', onAir: 'No ar', live: 'Ao vivo', liveRadio: 'Rádio ao vivo', player: 'Leitor',
        visualSettings: 'Definições visuais', backgroundSettings: 'Definições do fundo', visualMode: 'Modo visual', closeFullscreen: 'Fechar leitor em ecrã inteiro',
        mode: 'Modo', motion: 'Movimento', grain: 'Grão', vignette: 'Vinheta',
        mode_blur: 'Desfoque', mode_aura: 'Aura', mode_orb: 'Orbe', mode_orbit: 'Órbita', mode_drift: 'Deriva', mode_warp: 'Distorção', mode_twirl: 'Turbilhão', mode_pulse: 'Pulso',
        seek: 'Posição', shuffle: 'Aleatório', enableShuffle: 'Ativar reprodução aleatória', disableShuffle: 'Desativar reprodução aleatória',
        previous: 'Anterior', next: 'Seguinte', play: 'Reproduzir', pause: 'Pausa',
        repeat: 'Repetir', enableRepeat: 'Ativar repetição', enableRepeatOne: 'Repetir esta faixa', disableRepeat: 'Desativar repetição',
        mute: 'Silenciar', unmute: 'Ativar som', volume: 'Volume', queue: 'Fila', fullScreen: 'Ecrã inteiro',
        goToCurrent: 'Ir para a faixa atual', saveLiked: 'Guardar nos favoritos', removeLiked: 'Remover dos favoritos',
        addToPlaylist: 'Adicionar a uma playlist', addToPlaylistShort: 'Adicionar a uma playlist'
    },
    nl: {
        nothingPlaying: 'Niets speelt af', pickSomething: 'Kies iets om te luisteren', nowPlaying: 'Nu aan het spelen', nowPlayingRegion: 'Nu aan het spelen',
        music: 'Muziek', onAir: 'In de uitzending', live: 'Live', liveRadio: 'Live radio', player: 'Speler',
        visualSettings: 'Visuele instellingen', backgroundSettings: 'Achtergrondinstellingen', visualMode: 'Visuele modus', closeFullscreen: 'Volledig scherm sluiten',
        mode: 'Modus', motion: 'Beweging', grain: 'Korrel', vignette: 'Vignet',
        mode_blur: 'Vervagen', mode_aura: 'Aura', mode_orb: 'Bol', mode_orbit: 'Baan', mode_drift: 'Drift', mode_warp: 'Vervorming', mode_twirl: 'Werveling', mode_pulse: 'Puls',
        seek: 'Positie', shuffle: 'Willekeurig', enableShuffle: 'Shuffle inschakelen', disableShuffle: 'Shuffle uitschakelen',
        previous: 'Vorige', next: 'Volgende', play: 'Afspelen', pause: 'Pauzeren',
        repeat: 'Herhalen', enableRepeat: 'Herhalen inschakelen', enableRepeatOne: 'Dit nummer herhalen', disableRepeat: 'Herhalen uitschakelen',
        mute: 'Dempen', unmute: 'Geluid aan', volume: 'Volume', queue: 'Wachtrij', fullScreen: 'Volledig scherm',
        goToCurrent: 'Ga naar huidig nummer', saveLiked: 'Opslaan in favorieten', removeLiked: 'Verwijderen uit favorieten',
        addToPlaylist: 'Toevoegen aan afspeellijst', addToPlaylistShort: 'Toevoegen aan afspeellijst'
    },
    pl: {
        nothingPlaying: 'Nic nie gra', pickSomething: 'Wybierz coś do posłuchania', nowPlaying: 'Teraz odtwarzane', nowPlayingRegion: 'Teraz odtwarzane',
        music: 'Muzyka', onAir: 'Na antenie', live: 'Na żywo', liveRadio: 'Radio na żywo', player: 'Odtwarzacz',
        visualSettings: 'Ustawienia wizualne', backgroundSettings: 'Ustawienia tła', visualMode: 'Tryb wizualny', closeFullscreen: 'Zamknij pełny ekran',
        mode: 'Tryb', motion: 'Ruch', grain: 'Ziarno', vignette: 'Winieta',
        mode_blur: 'Rozmycie', mode_aura: 'Aura', mode_orb: 'Kula', mode_orbit: 'Orbita', mode_drift: 'Dryf', mode_warp: 'Zniekształcenie', mode_twirl: 'Wir', mode_pulse: 'Impuls',
        seek: 'Pozycja', shuffle: 'Losowo', enableShuffle: 'Włącz odtwarzanie losowe', disableShuffle: 'Wyłącz odtwarzanie losowe',
        previous: 'Poprzedni', next: 'Następny', play: 'Odtwórz', pause: 'Pauza',
        repeat: 'Powtarzaj', enableRepeat: 'Włącz powtarzanie', enableRepeatOne: 'Powtarzaj ten utwór', disableRepeat: 'Wyłącz powtarzanie',
        mute: 'Wycisz', unmute: 'Włącz dźwięk', volume: 'Głośność', queue: 'Kolejka', fullScreen: 'Pełny ekran',
        goToCurrent: 'Przejdź do odtwarzanego utworu', saveLiked: 'Dodaj do ulubionych', removeLiked: 'Usuń z ulubionych',
        addToPlaylist: 'Dodaj do playlisty', addToPlaylistShort: 'Dodaj do playlisty'
    },
    tr: {
        nothingPlaying: 'Hiçbir şey çalmıyor', pickSomething: 'Dinlemek için bir şey seç', nowPlaying: 'Şimdi çalıyor', nowPlayingRegion: 'Şimdi çalıyor',
        music: 'Müzik', onAir: 'Yayında', live: 'Canlı', liveRadio: 'Canlı Radyo', player: 'Oynatıcı',
        visualSettings: 'Görsel ayarlar', backgroundSettings: 'Arka plan ayarları', visualMode: 'Görsel mod', closeFullscreen: 'Tam ekran oynatıcıyı kapat',
        mode: 'Mod', motion: 'Hareket', grain: 'Gren', vignette: 'Vinyet',
        mode_blur: 'Bulanık', mode_aura: 'Aura', mode_orb: 'Küre', mode_orbit: 'Yörünge', mode_drift: 'Sürüklenme', mode_warp: 'Bükülme', mode_twirl: 'Girdap', mode_pulse: 'Nabız',
        seek: 'Konum', shuffle: 'Karışık', enableShuffle: 'Karışık çalmayı aç', disableShuffle: 'Karışık çalmayı kapat',
        previous: 'Önceki', next: 'Sonraki', play: 'Oynat', pause: 'Duraklat',
        repeat: 'Tekrarla', enableRepeat: 'Tekrarlamayı aç', enableRepeatOne: 'Bu parçayı tekrarla', disableRepeat: 'Tekrarlamayı kapat',
        mute: 'Sesi kapat', unmute: 'Sesi aç', volume: 'Ses düzeyi', queue: 'Sıra', fullScreen: 'Tam ekran',
        goToCurrent: 'Çalan parçaya git', saveLiked: 'Favorilere ekle', removeLiked: 'Favorilerden çıkar',
        addToPlaylist: 'Çalma listesine ekle', addToPlaylistShort: 'Çalma listesine ekle'
    },
    ru: {
        nothingPlaying: 'Ничего не играет', pickSomething: 'Выбери, что послушать', nowPlaying: 'Сейчас играет', nowPlayingRegion: 'Сейчас играет',
        music: 'Музыка', onAir: 'В эфире', live: 'Live', liveRadio: 'Радио в эфире', player: 'Плеер',
        visualSettings: 'Настройки оформления', backgroundSettings: 'Настройки фона', visualMode: 'Визуальный режим', closeFullscreen: 'Закрыть полноэкранный плеер',
        mode: 'Режим', motion: 'Движение', grain: 'Зерно', vignette: 'Виньетка',
        mode_blur: 'Размытие', mode_aura: 'Аура', mode_orb: 'Сфера', mode_orbit: 'Орбита', mode_drift: 'Дрейф', mode_warp: 'Искажение', mode_twirl: 'Вихрь', mode_pulse: 'Пульс',
        seek: 'Позиция', shuffle: 'Перемешать', enableShuffle: 'Включить перемешивание', disableShuffle: 'Выключить перемешивание',
        previous: 'Назад', next: 'Далее', play: 'Играть', pause: 'Пауза',
        repeat: 'Повтор', enableRepeat: 'Включить повтор', enableRepeatOne: 'Повторять этот трек', disableRepeat: 'Выключить повтор',
        mute: 'Выключить звук', unmute: 'Включить звук', volume: 'Громкость', queue: 'Очередь', fullScreen: 'Во весь экран',
        goToCurrent: 'К текущему треку', saveLiked: 'Добавить в избранное', removeLiked: 'Убрать из избранного',
        addToPlaylist: 'Добавить в плейлист', addToPlaylistShort: 'В плейлист'
    },
    ar: {
        nothingPlaying: 'لا شيء قيد التشغيل', pickSomething: 'اختر شيئًا لتستمع إليه', nowPlaying: 'قيد التشغيل', nowPlayingRegion: 'قيد التشغيل',
        music: 'الموسيقى', onAir: 'على الهواء', live: 'مباشر', liveRadio: 'راديو مباشر', player: 'المشغّل',
        visualSettings: 'إعدادات المظهر', backgroundSettings: 'إعدادات الخلفية', visualMode: 'الوضع المرئي', closeFullscreen: 'إغلاق المشغّل بملء الشاشة',
        mode: 'الوضع', motion: 'الحركة', grain: 'الحبيبات', vignette: 'التظليل',
        mode_blur: 'ضبابية', mode_aura: 'هالة', mode_orb: 'كرة', mode_orbit: 'مدار', mode_drift: 'انجراف', mode_warp: 'التواء', mode_twirl: 'دوامة', mode_pulse: 'نبض',
        seek: 'الموضع', shuffle: 'ترتيب عشوائي', enableShuffle: 'تشغيل الترتيب العشوائي', disableShuffle: 'إيقاف الترتيب العشوائي',
        previous: 'السابق', next: 'التالي', play: 'تشغيل', pause: 'إيقاف مؤقت',
        repeat: 'تكرار', enableRepeat: 'تشغيل التكرار', enableRepeatOne: 'تكرار هذا المقطع', disableRepeat: 'إيقاف التكرار',
        mute: 'كتم الصوت', unmute: 'إلغاء الكتم', volume: 'مستوى الصوت', queue: 'قائمة الانتظار', fullScreen: 'ملء الشاشة',
        goToCurrent: 'الانتقال إلى ما يُشغَّل', saveLiked: 'إضافة إلى المفضلة', removeLiked: 'إزالة من المفضلة',
        addToPlaylist: 'إضافة إلى قائمة تشغيل', addToPlaylistShort: 'إلى قائمة تشغيل'
    },
    sv: {
        nothingPlaying: 'Inget spelas', pickSomething: 'Välj något att lyssna på', nowPlaying: 'Spelas nu', nowPlayingRegion: 'Spelas nu',
        music: 'Musik', onAir: 'I sändning', live: 'Live', liveRadio: 'Liveradio', player: 'Spelare',
        visualSettings: 'Visuella inställningar', backgroundSettings: 'Bakgrundsinställningar', visualMode: 'Visuellt läge', closeFullscreen: 'Stäng helskärmsspelaren',
        mode: 'Läge', motion: 'Rörelse', grain: 'Brus', vignette: 'Vinjett',
        mode_blur: 'Oskärpa', mode_aura: 'Aura', mode_orb: 'Klot', mode_orbit: 'Omlopp', mode_drift: 'Drift', mode_warp: 'Förvrängning', mode_twirl: 'Virvel', mode_pulse: 'Puls',
        seek: 'Position', shuffle: 'Blanda', enableShuffle: 'Slå på blanda', disableShuffle: 'Slå av blanda',
        previous: 'Föregående', next: 'Nästa', play: 'Spela', pause: 'Pausa',
        repeat: 'Upprepa', enableRepeat: 'Slå på upprepa', enableRepeatOne: 'Upprepa det här spåret', disableRepeat: 'Slå av upprepa',
        mute: 'Ljud av', unmute: 'Ljud på', volume: 'Volym', queue: 'Kö', fullScreen: 'Helskärm',
        goToCurrent: 'Gå till det som spelas', saveLiked: 'Lägg till i favoriter', removeLiked: 'Ta bort från favoriter',
        addToPlaylist: 'Lägg till i en spellista', addToPlaylistShort: 'Till spellista'
    },
    ja: {
        nothingPlaying: '再生中の曲はありません', pickSomething: '再生する曲を選んでください', nowPlaying: '再生中', nowPlayingRegion: '再生中',
        music: '音楽', onAir: '放送中', live: 'ライブ', liveRadio: 'ライブラジオ', player: 'プレーヤー',
        visualSettings: 'ビジュアル設定', backgroundSettings: '背景設定', visualMode: 'ビジュアルモード', closeFullscreen: '全画面プレーヤーを閉じる',
        mode: 'モード', motion: '動き', grain: '粒子', vignette: 'ビネット',
        mode_blur: 'ぼかし', mode_aura: 'オーラ', mode_orb: 'オーブ', mode_orbit: '軌道', mode_drift: 'ドリフト', mode_warp: 'ワープ', mode_twirl: '渦巻き', mode_pulse: 'パルス',
        seek: 'シーク', shuffle: 'シャッフル', enableShuffle: 'シャッフルをオン', disableShuffle: 'シャッフルをオフ',
        previous: '前へ', next: '次へ', play: '再生', pause: '一時停止',
        repeat: 'リピート', enableRepeat: 'リピートをオン', enableRepeatOne: '1曲リピート', disableRepeat: 'リピートをオフ',
        mute: 'ミュート', unmute: 'ミュート解除', volume: '音量', queue: '再生待ち', fullScreen: '全画面表示',
        goToCurrent: '再生中の曲へ移動', saveLiked: 'お気に入りに追加', removeLiked: 'お気に入りから削除',
        addToPlaylist: 'プレイリストに追加', addToPlaylistShort: 'プレイリストに追加'
    },
    ko: {
        nothingPlaying: '재생 중인 항목 없음', pickSomething: '들을 음악을 골라 보세요', nowPlaying: '지금 재생 중', nowPlayingRegion: '지금 재생 중',
        music: '음악', onAir: '방송 중', live: '라이브', liveRadio: '라이브 라디오', player: '플레이어',
        visualSettings: '화면 설정', backgroundSettings: '배경 설정', visualMode: '시각 모드', closeFullscreen: '전체 화면 플레이어 닫기',
        mode: '모드', motion: '움직임', grain: '그레인', vignette: '비네트',
        mode_blur: '흐림', mode_aura: '오라', mode_orb: '구체', mode_orbit: '궤도', mode_drift: '표류', mode_warp: '왜곡', mode_twirl: '소용돌이', mode_pulse: '펄스',
        seek: '재생 위치', shuffle: '셔플', enableShuffle: '셔플 켜기', disableShuffle: '셔플 끄기',
        previous: '이전', next: '다음', play: '재생', pause: '일시정지',
        repeat: '반복', enableRepeat: '반복 켜기', enableRepeatOne: '한 곡 반복', disableRepeat: '반복 끄기',
        mute: '음소거', unmute: '음소거 해제', volume: '볼륨', queue: '재생 대기열', fullScreen: '전체 화면',
        goToCurrent: '재생 중인 곡으로 이동', saveLiked: '좋아요에 추가', removeLiked: '좋아요에서 삭제',
        addToPlaylist: '플레이리스트에 추가', addToPlaylistShort: '플레이리스트에 추가'
    },
    zh: {
        nothingPlaying: '暂无播放内容', pickSomething: '选择要播放的音乐', nowPlaying: '正在播放', nowPlayingRegion: '正在播放',
        music: '音乐', onAir: '直播中', live: '直播', liveRadio: '直播电台', player: '播放器',
        visualSettings: '视觉设置', backgroundSettings: '背景设置', visualMode: '视觉模式', closeFullscreen: '关闭全屏播放器',
        mode: '模式', motion: '动态', grain: '颗粒', vignette: '暗角',
        mode_blur: '模糊', mode_aura: '光晕', mode_orb: '球体', mode_orbit: '轨道', mode_drift: '漂移', mode_warp: '扭曲', mode_twirl: '漩涡', mode_pulse: '律动',
        seek: '进度', shuffle: '随机播放', enableShuffle: '开启随机播放', disableShuffle: '关闭随机播放',
        previous: '上一首', next: '下一首', play: '播放', pause: '暂停',
        repeat: '循环', enableRepeat: '开启列表循环', enableRepeatOne: '开启单曲循环', disableRepeat: '关闭循环',
        mute: '静音', unmute: '取消静音', volume: '音量', queue: '播放队列', fullScreen: '全屏',
        goToCurrent: '前往当前播放曲目', saveLiked: '添加到喜欢', removeLiked: '从喜欢中移除',
        addToPlaylist: '添加到播放列表', addToPlaylistShort: '添加到播放列表'
    }
};
const ALL_LOCALES = { ...LOCALES, ...EXTRA_LOCALES };
export const playerStrings = (lang) => EXTRA_LOCALES[lang] || null;

function mapsTo(lang) {
    const en = ALL_LOCALES.en || {};
    const to = ALL_LOCALES[lang] || en;
    const attrs = new Map();
    const texts = new Map();
    for (const k of Object.keys(en)) {
        const want = to[k] ?? en[k];
        for (const other of LANGS) {
            const was = (ALL_LOCALES[other] || en)[k] ?? en[k];
            if (was === want) continue;
            attrs.set(was, want);
            if (TEXT_KEYS.has(k) || k.startsWith('mode_')) texts.set(was, want);
        }
    }
    return { attrs, texts };
}

export function followPlayerLang(barRoot) {
    if (!barRoot || typeof MutationObserver === 'undefined') return;
    const born = getLang();
    const nativeBorn = born in LOCALES ? born : 'en';
    let maps = null;

    function fixText(node) {
        const v = maps.texts.get(node.nodeValue);
        if (v) node.nodeValue = v;
    }
    function fixAttrs(el) {
        for (const at of ATTRS) {
            const v = el.getAttribute(at);
            const n = v && maps.attrs.get(v);
            if (n) el.setAttribute(at, n);
        }
    }
    function fix(node) {
        if (!maps || !node) return;
        if (node.nodeType === 3) { fixText(node); return; }
        if (node.nodeType !== 1) return;
        for (const el of [node, ...node.querySelectorAll('*')]) {
            fixAttrs(el);
            for (const c of el.childNodes) if (c.nodeType === 3) fixText(c);
        }
    }
    const fullscreen = () => document.querySelector('.mp-npfs:not(.k-npfs-remote)');

    const watch = new MutationObserver((records) => {
        for (const r of records) {
            if (r.type === 'attributes') { if (maps) fixAttrs(r.target); }
            else if (r.type === 'characterData') fix(r.target);
            else for (const n of r.addedNodes) {
                fix(n);
                // The full-screen view is built on first use, under <body>.
                if (n.nodeType === 1 && n.classList.contains('mp-npfs')) observe(n);
            }
        }
        // What this callback changed is not news.
        watch.takeRecords();
    });
    const observe = (el) => watch.observe(el, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });

    function apply(lang) {
        maps = mapsTo(lang);
        fix(barRoot);
        fix(fullscreen());
        watch.disconnect();
        // Back to the language it was born with: it writes that one itself.
        if (lang === nativeBorn) { maps = null; return; }
        observe(barRoot);
        if (fullscreen()) observe(fullscreen());
        watch.observe(document.body, { childList: true });
    }

    if (born !== nativeBorn) apply(born);
    onLangChange(apply);
}
