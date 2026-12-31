// Kaolu Player's shell: the parts with no page under them, so that
// scripts/check-player.mjs can try them without a browser. shell.js imports
// this file; frame-boot.js (a classic script, no import) holds its own copy of
// videoCommand, and the check says the two agree.
// Here too, for the same reason: what the two databases share (planSharedSync,
// runSharedSync) and who holds the lock screen (createYieldMachine).

import { PLAIN_KEY, LEFT_KEY } from './server-secrets.js';

export const MODES = ['music', 'video'];
export const MODE_KEY = 'kaona:player:mode';
export const SELFTEST_KEY = 'kaona:player:selftest';
// The last language Kaona Music said it shows (shell.js setLanguage): only to
// draw the shell in it before Music is up. Not a setting: Music's is the one.
export const LANG_CACHE_KEY = 'kaona:player:lang';
export const SETTINGS_RUBRICS = ['general', 'music', 'video'];

// The shell's words exist in Kaona Music's languages (src/app/i18n.js LANGS;
// check-player.mjs compares the two lists) and in no other: the shell shows
// the language Music shows, and a language Music has not would leave the two
// apart (and, for a right-to-left one, mirror screens that are not translated).
export const SHELL_LOCALES = ['fr', 'en', 'es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh'];

const ACCENT_HEX_BY_ID = {
    kaona: '',
    purple: '#9b8cff',
    blue: '#0a84ff',
    pink: '#ff2d55',
    red: '#ff3b30',
    orange: '#ff9500',
    yellow: '#ffcc00',
    green: '#34c759',
    graphite: '#98989d',
};

const SHELL_STRINGS = {
    en: {
        music: 'Music',
        video: 'Video',
        modeGroup: 'Kaolu Player mode',
        general: 'General',
        // The title of the page (Music's own, common.settings; Video's French-only page takes it, frame-boot.js).
        settings: 'Settings',
        settingsGroup: 'Settings sections',
        sharedSourcesNote: 'Kaolu Account and Jellyfin servers are shared automatically between Music and Video.',
        jellyfinMusicNote: 'A server that comes from Video or another device keeps its music off until you turn on « Music from this server » in Sources.',
        openGeneralSources: 'Manage Kaolu Account & Jellyfin in General',
        reportBug: 'Report a Bug',
        soundtrack: 'Soundtrack',
        bugTitle: 'Report a Bug',
        bugSub: 'Sent privately to the Kaonaia Alert channel.',
        bugCategory: 'Category',
        bugCatBug: 'Bug',
        bugCatCrash: 'Crash / Freeze',
        bugCatUi: 'Interface / Display',
        bugCatPerf: 'Performance / Audio-Video',
        bugCatOther: 'Other',
        bugMessage: 'Description',
        bugPlaceholder: 'What happened and what were you doing? (8–2000 characters)',
        bugContact: 'Contact (optional)',
        bugContactPlaceholder: 'Email or Discord handle',
        bugSend: 'Send report',
        bugSending: 'Sending…',
        bugCancel: 'Cancel',
        bugSent: 'Thank you — bug report sent.',
        bugTooShort: 'Please write at least 8 characters.',
        bugFailed: 'Could not send report. Check your connection.',
        bugData: 'Sent with your message',
        bugScreens: 'Include the current screen of each mode',
    },
    fr: {
        music: 'Musique',
        video: 'Vidéo',
        modeGroup: 'Mode de Kaolu Player',
        general: 'Général',
        settings: 'Réglages',
        settingsGroup: 'Rubriques des réglages',
        sharedSourcesNote: 'Le Compte Kaolu et les serveurs Jellyfin sont les mêmes dans Musique et Vidéo.',
        jellyfinMusicNote: 'La musique d’un serveur venu de Vidéo ou d’un autre appareil reste désactivée tant que tu n’actives pas « Musique de ce serveur » dans Sources.',
        openGeneralSources: 'Gérer le Compte Kaolu et Jellyfin dans Général',
        reportBug: 'Signaler un bug',
        soundtrack: 'Bande originale',
        bugTitle: 'Signaler un bug',
        bugSub: 'Envoyé en privé dans le salon Alert de Kaonaia.',
        bugCategory: 'Catégorie',
        bugCatBug: 'Bug',
        bugCatCrash: 'Plantage / Blocage',
        bugCatUi: 'Interface / Affichage',
        bugCatPerf: 'Performance / Audio-Vidéo',
        bugCatOther: 'Autre',
        bugMessage: 'Description',
        bugPlaceholder: 'Que s’est-il passé et que faisais-tu ? (8 à 2000 caractères)',
        bugContact: 'Contact (optionnel)',
        bugContactPlaceholder: 'E-mail ou pseudo Discord',
        bugSend: 'Envoyer',
        bugSending: 'Envoi…',
        bugCancel: 'Annuler',
        bugSent: 'Merci — le signalement a été envoyé.',
        bugTooShort: 'Décris le problème en au moins 8 caractères.',
        bugFailed: 'Envoi impossible. Vérifie ta connexion.',
        bugData: 'Envoyé avec ton message',
        bugScreens: 'Joindre l’écran en cours de chaque mode',
    },
    es: {
        music: 'Música',
        video: 'Vídeo',
        modeGroup: 'Modo de Kaolu Player',
        general: 'General',
        settings: 'Ajustes',
        settingsGroup: 'Secciones de ajustes',
        sharedSourcesNote: 'Kaolu Account y los servidores Jellyfin se comparten automáticamente entre Música y Vídeo.',
        jellyfinMusicNote: 'La música de un servidor que llega de Vídeo o de otro dispositivo queda desactivada hasta que actives « Música de este servidor » en Fuentes.',
        openGeneralSources: 'Gestionar Kaolu Account y Jellyfin en General',
        reportBug: 'Informar de un error',
        soundtrack: 'Banda sonora',
        bugTitle: 'Informar de un error',
        bugSub: 'Enviado de forma privada al canal Alert de Kaonaia.',
        bugCategory: 'Categoría',
        bugCatBug: 'Error',
        bugCatCrash: 'Cierre / Bloqueo',
        bugCatUi: 'Interfaz / Pantalla',
        bugCatPerf: 'Rendimiento / Audio-Vídeo',
        bugCatOther: 'Otro',
        bugMessage: 'Descripción',
        bugPlaceholder: '¿Qué ocurrió? (8–2000 caracteres)',
        bugContact: 'Contacto (opcional)',
        bugContactPlaceholder: 'Correo o usuario de Discord',
        bugSend: 'Enviar',
        bugSending: 'Enviando…',
        bugCancel: 'Cancelar',
        bugSent: 'Gracias — informe enviado.',
        bugTooShort: 'Escribe al menos 8 caracteres.',
        bugFailed: 'No se pudo enviar el informe.',
        bugData: 'Se envía con tu mensaje',
        bugScreens: 'Incluir la pantalla actual de cada modo',
    },
    de: {
        music: 'Musik',
        video: 'Video',
        modeGroup: 'Kaolu Player-Modus',
        general: 'Allgemein',
        settings: 'Einstellungen',
        settingsGroup: 'Einstellungsbereiche',
        sharedSourcesNote: 'Kaolu Account und Jellyfin-Server werden automatisch zwischen Musik und Video geteilt.',
        jellyfinMusicNote: 'Die Musik eines Servers, der aus Video oder von einem anderen Gerät kommt, bleibt aus, bis du in Quellen « Musik dieses Servers » einschaltest.',
        openGeneralSources: 'Kaolu Account & Jellyfin unter Allgemein verwalten',
        reportBug: 'Fehler melden',
        soundtrack: 'Soundtrack',
        bugTitle: 'Fehler melden',
        bugSub: 'Wird privat an den Alert-Kanal von Kaonaia gesendet.',
        bugCategory: 'Kategorie',
        bugCatBug: 'Fehler',
        bugCatCrash: 'Absturz / Einfrieren',
        bugCatUi: 'Oberfläche / Anzeige',
        bugCatPerf: 'Leistung / Audio-Video',
        bugCatOther: 'Sonstiges',
        bugMessage: 'Beschreibung',
        bugPlaceholder: 'Was ist passiert? (8–2000 Zeichen)',
        bugContact: 'Kontakt (optional)',
        bugContactPlaceholder: 'E-Mail oder Discord-Name',
        bugSend: 'Senden',
        bugSending: 'Wird gesendet…',
        bugCancel: 'Abbrechen',
        bugSent: 'Danke — Bericht gesendet.',
        bugTooShort: 'Bitte mindestens 8 Zeichen eingeben.',
        bugFailed: 'Senden fehlgeschlagen.',
        bugData: 'Wird mit deiner Nachricht gesendet',
        bugScreens: 'Aktuellen Bildschirm jedes Modus mitsenden',
    },
    it: {
        music: 'Musica',
        video: 'Video',
        modeGroup: 'Modalità Kaolu Player',
        general: 'Generali',
        settings: 'Impostazioni',
        settingsGroup: 'Sezioni impostazioni',
        sharedSourcesNote: 'Kaolu Account e i server Jellyfin sono condivisi automaticamente tra Musica e Video.',
        jellyfinMusicNote: 'La musica di un server che arriva da Video o da un altro dispositivo resta disattivata finché non attivi « Musica di questo server » in Sorgenti.',
        openGeneralSources: 'Gestisci Kaolu Account e Jellyfin in Generali',
        reportBug: 'Segnala un bug',
        soundtrack: 'Colonna sonora',
        bugTitle: 'Segnala un bug',
        bugSub: 'Inviato privatamente al canale Alert di Kaonaia.',
        bugCategory: 'Categoria',
        bugCatBug: 'Bug',
        bugCatCrash: 'Arresto / Blocco',
        bugCatUi: 'Interfaccia / Schermo',
        bugCatPerf: 'Prestazioni / Audio-Video',
        bugCatOther: 'Altro',
        bugMessage: 'Descrizione',
        bugPlaceholder: 'Cosa è successo? (8–2000 caratteri)',
        bugContact: 'Contatto (opzionale)',
        bugContactPlaceholder: 'Email o contatto Discord',
        bugSend: 'Invia',
        bugSending: 'Invio…',
        bugCancel: 'Annulla',
        bugSent: 'Grazie — segnalazione inviata.',
        bugTooShort: 'Inserisci almeno 8 caratteri.',
        bugFailed: 'Invio non riuscito.',
        bugData: 'Inviato con il tuo messaggio',
        bugScreens: 'Includi la schermata attuale di ogni modalità',
    },
    pt: {
        music: 'Música',
        video: 'Vídeo',
        modeGroup: 'Modo do Kaolu Player',
        general: 'Geral',
        settings: 'Configurações',
        settingsGroup: 'Secções das definições',
        sharedSourcesNote: 'O Kaolu Account e os servidores Jellyfin são partilhados automaticamente entre Música e Vídeo.',
        jellyfinMusicNote: 'A música de um servidor que vem do Vídeo ou de outro dispositivo fica desativada até ativares « Música deste servidor » em Fontes.',
        openGeneralSources: 'Gerir Kaolu Account e Jellyfin em Geral',
        reportBug: ' Comunicar erro'.trim(),
        soundtrack: 'Banda sonora',
        bugTitle: 'Comunicar um erro',
        bugSub: 'Enviado em privado para o canal Alert da Kaonaia.',
        bugCategory: 'Categoria',
        bugCatBug: 'Erro',
        bugCatCrash: 'Falha / Bloqueio',
        bugCatUi: 'Interface / Ecrã',
        bugCatPerf: 'Desempenho / Áudio-Vídeo',
        bugCatOther: 'Outro',
        bugMessage: 'Descrição',
        bugPlaceholder: 'O que aconteceu? (8–2000 caracteres)',
        bugContact: 'Contacto (opcional)',
        bugContactPlaceholder: 'E-mail ou Discord',
        bugSend: 'Enviar',
        bugSending: 'A enviar…',
        bugCancel: 'Cancelar',
        bugSent: 'Obrigado — relatório enviado.',
        bugTooShort: 'Escreva pelo menos 8 caracteres.',
        bugFailed: 'Não foi possível enviar.',
        bugData: 'Enviado com a tua mensagem',
        bugScreens: 'Incluir o ecrã atual de cada modo',
    },
    nl: {
        music: 'Muziek',
        video: 'Video',
        modeGroup: 'Kaolu Player-modus',
        general: 'Algemeen',
        settings: 'Instellingen',
        settingsGroup: 'Instellingensecties',
        sharedSourcesNote: 'Kaolu Account en Jellyfin-servers worden automatisch gedeeld tussen Muziek en Video.',
        jellyfinMusicNote: 'De muziek van een server uit Video of van een ander apparaat blijft uit tot je « Muziek van deze server » aanzet in Bronnen.',
        openGeneralSources: 'Kaolu Account en Jellyfin beheren in Algemeen',
        reportBug: 'Bug melden',
        soundtrack: 'Soundtrack',
        bugTitle: 'Bug melden',
        bugSub: 'Privé verzonden naar het Alert-kanaal van Kaonaia.',
        bugCategory: 'Categorie',
        bugCatBug: 'Bug',
        bugCatCrash: 'Crash / Vastloper',
        bugCatUi: 'Interface / Weergave',
        bugCatPerf: 'Prestaties / Audio-Video',
        bugCatOther: 'Overig',
        bugMessage: 'Beschrijving',
        bugPlaceholder: 'Wat ging er mis? (8–2000 tekens)',
        bugContact: 'Contact (optioneel)',
        bugContactPlaceholder: 'E-mail of Discord',
        bugSend: 'Verzenden',
        bugSending: 'Verzenden…',
        bugCancel: 'Annuleren',
        bugSent: 'Bedankt — melding verzonden.',
        bugTooShort: 'Voer minstens 8 tekens in.',
        bugFailed: 'Verzenden mislukt.',
        bugData: 'Wordt met je bericht meegestuurd',
        bugScreens: 'Huidig scherm van elke modus meesturen',
    },
    pl: {
        music: 'Muzyka',
        video: 'Wideo',
        modeGroup: 'Tryb Kaolu Player',
        general: 'Ogólne',
        settings: 'Ustawienia',
        settingsGroup: 'Sekcje ustawień',
        sharedSourcesNote: 'Kaolu Account i serwery Jellyfin są automatycznie współdzielone między Muzyką a Wideo.',
        jellyfinMusicNote: 'Muzyka serwera dodanego z Wideo lub z innego urządzenia pozostaje wyłączona, dopóki nie włączysz « Muzyka z tego serwera » w Źródłach.',
        openGeneralSources: 'Zarządzaj Kaolu Account i Jellyfin w Ogólnych',
        reportBug: 'Zgłoś błąd',
        soundtrack: 'Ścieżka dźwiękowa',
        bugTitle: 'Zgłoś błąd',
        bugSub: 'Wysyłane prywatnie na kanał Alert Kaonaia.',
        bugCategory: 'Kategoria',
        bugCatBug: 'Błąd',
        bugCatCrash: 'Awaria / Zawieszenie',
        bugCatUi: 'Interfejs / Ekran',
        bugCatPerf: 'Wydajność / Audio-Wideo',
        bugCatOther: 'Inne',
        bugMessage: 'Opis',
        bugPlaceholder: 'Co się stało? (8–2000 znaków)',
        bugContact: 'Kontakt (opcjonalnie)',
        bugContactPlaceholder: 'E-mail lub Discord',
        bugSend: 'Wyślij',
        bugSending: 'Wysyłanie…',
        bugCancel: 'Anuluj',
        bugSent: 'Dziękujemy — zgłoszenie wysłane.',
        bugTooShort: 'Wpisz co najmniej 8 znaków.',
        bugFailed: 'Nie udało się wysłać zgłoszenia.',
        bugData: 'Wysyłane z twoją wiadomością',
        bugScreens: 'Dołącz bieżący ekran każdego trybu',
    },
    tr: {
        music: 'Müzik',
        video: 'Video',
        modeGroup: 'Kaolu Player modu',
        general: 'Genel',
        settings: 'Ayarlar',
        settingsGroup: 'Ayar bölümleri',
        sharedSourcesNote: 'Kaolu Account ve Jellyfin sunucuları Müzik ve Video arasında otomatik paylaşılır.',
        jellyfinMusicNote: 'Video’dan veya başka bir cihazdan gelen sunucunun müziği, Kaynaklar’da « Bu sunucunun müziği »ni açana kadar kapalı kalır.',
        openGeneralSources: 'Kaolu Account ve Jellyfin’i Genel’de yönet',
        reportBug: 'Hata bildir',
        soundtrack: 'Film müziği',
        bugTitle: 'Hata bildir',
        bugSub: 'Kaonaia Alert kanalına özel olarak gönderilir.',
        bugCategory: 'Kategori',
        bugCatBug: 'Hata',
        bugCatCrash: 'Çökme / Donma',
        bugCatUi: 'Arayüz / Görünüm',
        bugCatPerf: 'Performans / Ses-Video',
        bugCatOther: 'Diğer',
        bugMessage: 'Açıklama',
        bugPlaceholder: 'Ne oldu? (8–2000 karakter)',
        bugContact: 'İletişim (isteğe bağlı)',
        bugContactPlaceholder: 'E-posta veya Discord',
        bugSend: 'Gönder',
        bugSending: 'Gönderiliyor…',
        bugCancel: 'İptal',
        bugSent: 'Teşekkürler — bildirim gönderildi.',
        bugTooShort: 'Lütfen en az 8 karakter yazın.',
        bugFailed: 'Gönderilemedi.',
        bugData: 'Mesajınla birlikte gönderilir',
        bugScreens: 'Her modun geçerli ekranını ekle',
    },
    ru: {
        music: 'Музыка',
        video: 'Видео',
        modeGroup: 'Режим Kaolu Player',
        general: 'Общие',
        settings: 'Настройки',
        settingsGroup: 'Разделы настроек',
        sharedSourcesNote: 'Kaolu Account и серверы Jellyfin автоматически общие для Музыки и Видео.',
        openGeneralSources: 'Управлять Kaolu Account и Jellyfin в разделе «Общие»',
        jellyfinMusicNote: 'Музыка сервера, пришедшего из Видео или с другого устройства, остаётся выключенной, пока ты не включишь «Музыка с этого сервера» в разделе «Источники».',
        reportBug: 'Сообщить об ошибке',
        soundtrack: 'Саундтрек',
        bugTitle: 'Сообщить об ошибке',
        bugSub: 'Отправляется в закрытый канал Alert в Kaonaia.',
        bugCategory: 'Категория',
        bugCatBug: 'Ошибка',
        bugCatCrash: 'Сбой / Зависание',
        bugCatUi: 'Интерфейс / Отображение',
        bugCatPerf: 'Производительность / Аудио и видео',
        bugCatOther: 'Другое',
        bugMessage: 'Описание',
        bugPlaceholder: 'Что произошло и что ты делал(а)? (от 8 до 2000 символов)',
        bugContact: 'Контакт (необязательно)',
        bugContactPlaceholder: 'E-mail или ник в Discord',
        bugSend: 'Отправить',
        bugSending: 'Отправка…',
        bugCancel: 'Отмена',
        bugSent: 'Спасибо, сообщение отправлено.',
        bugTooShort: 'Опиши проблему хотя бы в 8 символах.',
        bugFailed: 'Не удалось отправить. Проверь подключение.',
        bugData: 'Отправляется вместе с сообщением',
        bugScreens: 'Приложить текущий экран каждого режима',
    },
    ar: {
        music: 'الموسيقى',
        video: 'الفيديو',
        modeGroup: 'وضع Kaolu Player',
        general: 'عام',
        settings: 'الإعدادات',
        settingsGroup: 'أقسام الإعدادات',
        sharedSourcesNote: 'تتم مشاركة Kaolu Account وخوادم Jellyfin تلقائيًا بين الموسيقى والفيديو.',
        openGeneralSources: 'إدارة Kaolu Account وJellyfin في «عام»',
        jellyfinMusicNote: 'تبقى موسيقى الخادم القادم من الفيديو أو من جهاز آخر معطّلة حتى تفعّل «الموسيقى من هذا الخادم» في المصادر.',
        reportBug: 'الإبلاغ عن خطأ',
        soundtrack: 'الموسيقى التصويرية',
        bugTitle: 'الإبلاغ عن خطأ',
        bugSub: 'يُرسل بشكل خاص إلى قناة Alert في Kaonaia.',
        bugCategory: 'الفئة',
        bugCatBug: 'خطأ',
        bugCatCrash: 'تعطّل / تجمّد',
        bugCatUi: 'الواجهة / العرض',
        bugCatPerf: 'الأداء / الصوت والفيديو',
        bugCatOther: 'أخرى',
        bugMessage: 'الوصف',
        bugPlaceholder: 'ماذا حدث وماذا كنت تفعل؟ (من 8 إلى 2000 حرف)',
        bugContact: 'جهة الاتصال (اختياري)',
        bugContactPlaceholder: 'البريد الإلكتروني أو اسم Discord',
        bugSend: 'إرسال',
        bugSending: 'جارٍ الإرسال…',
        bugCancel: 'إلغاء',
        bugSent: 'شكرًا، تم إرسال البلاغ.',
        bugTooShort: 'صِف المشكلة في 8 أحرف على الأقل.',
        bugFailed: 'تعذّر الإرسال. تحقّق من الاتصال.',
        bugData: 'يُرسل مع رسالتك',
        bugScreens: 'إرفاق الشاشة الحالية لكل وضع',
    },
    sv: {
        music: 'Musik',
        video: 'Video',
        modeGroup: 'Läge i Kaolu Player',
        general: 'Allmänt',
        settings: 'Inställningar',
        settingsGroup: 'Avsnitt i inställningarna',
        sharedSourcesNote: 'Kaolu Account och Jellyfin-servrar delas automatiskt mellan Musik och Video.',
        openGeneralSources: 'Hantera Kaolu Account och Jellyfin under Allmänt',
        jellyfinMusicNote: 'Musiken från en server som kommer från Video eller en annan enhet är avstängd tills du slår på « Musik från den här servern » under Källor.',
        reportBug: 'Rapportera ett fel',
        soundtrack: 'Soundtrack',
        bugTitle: 'Rapportera ett fel',
        bugSub: 'Skickas privat till kanalen Alert på Kaonaia.',
        bugCategory: 'Kategori',
        bugCatBug: 'Fel',
        bugCatCrash: 'Krasch / Frysning',
        bugCatUi: 'Gränssnitt / Visning',
        bugCatPerf: 'Prestanda / Ljud och video',
        bugCatOther: 'Annat',
        bugMessage: 'Beskrivning',
        bugPlaceholder: 'Vad hände och vad gjorde du? (8–2000 tecken)',
        bugContact: 'Kontakt (valfritt)',
        bugContactPlaceholder: 'E-post eller Discord-namn',
        bugSend: 'Skicka',
        bugSending: 'Skickar…',
        bugCancel: 'Avbryt',
        bugSent: 'Tack, rapporten har skickats.',
        bugTooShort: 'Beskriv problemet med minst 8 tecken.',
        bugFailed: 'Det gick inte att skicka. Kontrollera anslutningen.',
        bugData: 'Skickas med ditt meddelande',
        bugScreens: 'Bifoga den aktuella skärmen för varje läge',
    },
    ja: {
        music: '音楽',
        video: 'ビデオ',
        modeGroup: 'Kaolu Player モード',
        general: '一般',
        settings: '設定',
        settingsGroup: '設定の項目',
        sharedSourcesNote: 'Kaolu Account と Jellyfin サーバーは音楽とビデオの間で自動的に共有されます。',
        jellyfinMusicNote: 'ビデオや別のデバイスから追加されたサーバーの音楽は、ソースで「このサーバーの音楽」をオンにするまでオフのままです。',
        openGeneralSources: '「一般」で Kaolu Account と Jellyfin を管理',
        reportBug: 'バグを報告',
        soundtrack: 'サウンドトラック',
        bugTitle: 'バグを報告',
        bugSub: 'Kaonaia のプライベート Alert チャンネルに送信されます。',
        bugCategory: '種類',
        bugCatBug: '不具合',
        bugCatCrash: 'クラッシュ / フリーズ',
        bugCatUi: '表示 / UI',
        bugCatPerf: '動作 / 音声・映像',
        bugCatOther: 'その他',
        bugMessage: '内容',
        bugPlaceholder: '発生した現象を入力してください（8〜2000文字）',
        bugContact: '連絡先（任意）',
        bugContactPlaceholder: 'メールまたは Discord',
        bugSend: '送信',
        bugSending: '送信中…',
        bugCancel: 'キャンセル',
        bugSent: '送信しました。ありがとうございます。',
        bugTooShort: '8文字以上で入力してください。',
        bugFailed: '送信できませんでした。',
        bugData: 'メッセージと一緒に送信される内容',
        bugScreens: '各モードの現在の画面を含める',
    },
    ko: {
        music: '음악',
        video: '동영상',
        modeGroup: 'Kaolu Player 모드',
        general: '일반',
        settings: '설정',
        settingsGroup: '설정 항목',
        sharedSourcesNote: 'Kaolu Account와 Jellyfin 서버는 음악과 동영상에서 자동으로 공유돼요.',
        openGeneralSources: '일반에서 Kaolu Account와 Jellyfin 관리',
        jellyfinMusicNote: '비디오나 다른 기기에서 온 서버의 음악은 소스에서 « 이 서버의 음악 »을 켜기 전까지 꺼져 있어요.',
        reportBug: '버그 신고',
        soundtrack: '사운드트랙',
        bugTitle: '버그 신고',
        bugSub: 'Kaonaia의 비공개 Alert 채널로 전송돼요.',
        bugCategory: '분류',
        bugCatBug: '버그',
        bugCatCrash: '충돌 / 멈춤',
        bugCatUi: '인터페이스 / 화면',
        bugCatPerf: '성능 / 오디오·비디오',
        bugCatOther: '기타',
        bugMessage: '설명',
        bugPlaceholder: '무슨 일이 있었고 무엇을 하고 있었나요? (8~2000자)',
        bugContact: '연락처 (선택)',
        bugContactPlaceholder: '이메일 또는 Discord 아이디',
        bugSend: '보내기',
        bugSending: '보내는 중…',
        bugCancel: '취소',
        bugSent: '감사합니다. 신고를 보냈어요.',
        bugTooShort: '문제를 8자 이상 적어 주세요.',
        bugFailed: '보낼 수 없어요. 연결을 확인해 주세요.',
        bugData: '메시지와 함께 전송되는 내용',
        bugScreens: '각 모드의 현재 화면 첨부',
    },
    zh: {
        music: '音乐',
        video: '视频',
        modeGroup: 'Kaolu Player 模式',
        general: '通用',
        settings: '设置',
        settingsGroup: '设置分类',
        sharedSourcesNote: 'Kaolu Account 与 Jellyfin 服务器会在音乐和视频之间自动共享。',
        jellyfinMusicNote: '来自视频或其他设备的服务器，其音乐默认关闭，在“来源”中打开“此服务器的音乐”即可。',
        openGeneralSources: '在“通用”中管理 Kaolu Account 与 Jellyfin',
        reportBug: '报告问题',
        soundtrack: '原声带',
        bugTitle: '报告问题',
        bugSub: '将私密发送至 Kaonaia 的 Alert 频道。',
        bugCategory: '类型',
        bugCatBug: '功能异常',
        bugCatCrash: '闪退 / 卡死',
        bugCatUi: '界面 / 显示',
        bugCatPerf: '性能 / 音视频',
        bugCatOther: '其他',
        bugMessage: '问题描述',
        bugPlaceholder: '请描述发生了什么问题（8–2000 字）',
        bugContact: '联系方式（可选）',
        bugContactPlaceholder: '邮箱或 Discord',
        bugSend: '发送',
        bugSending: '发送中…',
        bugCancel: '取消',
        bugSent: '感谢反馈，报告已发送。',
        bugTooShort: '请至少输入 8 个字符。',
        bugFailed: '发送失败，请检查网络连接。',
        bugData: '随消息一同发送的内容',
        bugScreens: '包含各模式的当前页面',
    },
};

// What the native code of both apps calls on the TOP page (evaluateJavaScript):
// the shell forwards each name to the frame it belongs to.
export const MUSIC_NAMES = [
    'kaona', '__kaonaAudio', '__kaonaDownloaded', '__kaonaNet', '__kaonaVideoThere', '__kaonaAppLang',
    '__kaonaData', '__kaonaLocale', '__kaonaLevel', '__kaonaOutputChanged', '__kaonaNetStats', 'kaonaBack',
    '__kaonaFx', '__kaonaFxWantsFile', '__kaonaShuffleBy', '__kaonaOutputInfo',
    // The iPhone's music folders (KaonaFolders, KaonaAudio.swift; src/hosts/host-tauri.js).
    '__kaonaFolders', '__kaonaStretch', '__kaonaStride',
    // Next on the locked screen, the engine's list run out (KaonaAudio.swift systemNext, native-queue.js).
    '__kaonaNativeNext',
    // The iPhone's Spotify App Remote: answers and pushed states (SpotifyBridge.swift, src/hosts/spotify-remote.js).
    '__kaonaSpotify',
];
export const VIDEO_NAMES = [
    'kaonaVideo', '__kaonaRemoteMessage', '__kaonaPlaybackError', '__kaonaTvPicture', '__kaonaVideoFallback',
    // The iPhone's video folders (KaonaFolders with kind « video », KaonaAudio.swift; Kaona Video's host-tauri.js).
    '__kaonaVideoFolders',
];
// In both apps: to the mode on screen.
export const BOTH_NAMES = ['__kaonaCast'];

// The frame a native name goes to: 'music', 'video', or null (not routed).
export function routeTarget(name, mode) {
    if (MUSIC_NAMES.includes(name)) return 'music';
    if (VIDEO_NAMES.includes(name)) return 'video';
    if (BOTH_NAMES.includes(name)) return normalMode(mode);
    return null;
}

export function normalMode(value) {
    return value === 'video' ? 'video' : 'music';
}

// Kaona Video's own commands are an inline Tauri plugin named « video » in
// Kaolu Player's Rust side. Same three lines in frame-boot.js.
export function videoCommand(cmd) {
    return typeof cmd === 'string' && !cmd.startsWith('plugin:') ? 'plugin:video|' + cmd : cmd;
}

// On Windows and Android, Tauri gives every frame a bridge of its own: it cannot be
// replaced, and no event reaches it (they are delivered to the top page). For
// the platforms named here, build-player.mjs renames Tauri's page globals in
// each app's scripts and marks the frame-boot.js tag (data-tauri-alias);
// frame-boot.js then gives the frame the shell's bridge under those names.
// Only the globals: « __TAURI_TO_IPC_KEY__ » is a member name Tauri reads in
// what it is sent, and stays. Same three lines in frame-boot.js.
// (docs/KAONA-PLAYER-WINDOWS.md)
export const TAURI_ALIAS_PLATFORMS = ['windows', 'android'];

// On Linux and on the Mac, WebKitGTK and WKWebView give Tauri's page scripts to
// the top page only (wry: UserContentInjectedFrames::TopFrame, WKUserScript
// forMainFrameOnly), as on the iPhone: a frame has neither
// Tauri's bridge (frame-boot.js takes the shell's) nor its title-bar script
// (drag.js). For the platforms named here, build-player.mjs marks the
// frame-boot.js tag (data-kp-titlebar) and frame-boot.js (section 6) does what
// drag.js does, with Kaona Video's window buttons, which its page draws on
// Windows only. (docs/KAONA-PLAYER-LINUX.md, docs/KAONA-PLAYER-MAC.md)
export const TITLEBAR_PLATFORMS = ['linux', 'macos'];

// The frame-boot.js tag build-player.mjs writes before each app's module.
export function bootTag({ alias = false, titlebar = false } = {}) {
    return '<script src="/frame-boot.js"' + (alias ? ' data-tauri-alias' : '') + (titlebar ? ' data-kp-titlebar' : '') + '></script>';
}
export function tauriAlias(text) {
    return String(text).replace(/__TAURI_((?:[A-Z]+_)*)INTERNALS__/g, '__KP_TAURI_$1INTERNALS__');
}

// A phone or a tablet without a mouse, never a television: Réglages shows its title and its tabs in the page
// (frame-boot.js, section 4), not in the shell's bar.
export function phoneSettings(ua, touch, mouse) {
    if (mouse || /GoogleTV|Android TV|AFT|BRAVIA|sdk_google_atv|Leanback/i.test(ua)) return false;
    return /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/.test(ua) && touch > 1);
}

// The suite's language setting (Kaona Music's i18n.js LOCALE_KEY): a code of its LANGS or 'auto'. Read,
// never written here.
export const SUITE_LOCALE_KEY = 'kaona:locale';
// The shell's language before Kaona Music says it (setLanguage): the one chosen in Réglages › Langue
// (`setting`, kaona:locale) first, then the last one Music said (`cached`), then the system's. Lucas, 25 Nov.:
// his system in English, French chosen, and « Settings » showed beside « Réglages » until Music was up.
export function startLocale({ setting = '', cached = '', system = '' } = {}) {
    const chosen = String(setting || '').trim().toLowerCase();
    if (SHELL_LOCALES.includes(chosen)) return chosen;
    return shellLocale(cached || system);
}

// One of the shell's languages from a tag ('fr', 'pt-BR', 'zh_Hans'); English when it has none.
export function shellLocale(tag) {
    const base = String(tag || '').trim().toLowerCase().split(/[-_]/)[0];
    return SHELL_LOCALES.includes(base) ? base : 'en';
}

export function shellStrings(locale) {
    return SHELL_STRINGS[shellLocale(locale)] || SHELL_STRINGS.en;
}

// Kaona Music's Home, as its router reads the hash (src/app/app.js parseHash):
// '', '#/', '#/home', and not one of Home's kinds ('#/home?k=album').
export function isMusicHome(hash) {
    const raw = String(hash || '').replace(/^#/, '') || '/home';
    const cut = raw.indexOf('?');
    const path = cut < 0 ? raw : raw.slice(0, cut);
    const parts = path.split('/').filter(Boolean);
    if (parts.length > 1 || (parts[0] || 'home') !== 'home') return false;
    let kind = '';
    try { kind = new URLSearchParams(cut < 0 ? '' : raw.slice(cut + 1)).get('k') || ''; } catch { kind = ''; }
    return !kind;
}

// Kaona Video's Home (its parseHash): '', '#', '#/'.
export function isVideoHome(hash) {
    return String(hash || '').replace(/^#\/?/, '').split('/').filter(Boolean).length === 0;
}

export function isHome(mode, hash) {
    return normalMode(mode) === 'video' ? isVideoHome(hash) : isMusicHome(hash);
}

export function isMusicSettings(hash) {
    const raw = String(hash || '').replace(/^#/, '');
    const cut = raw.indexOf('?');
    const path = cut < 0 ? raw : raw.slice(0, cut);
    const parts = path.split('/').filter(Boolean);
    return parts.length === 1 && parts[0] === 'settings';
}

export function isVideoSettings(hash) {
    const raw = String(hash || '').replace(/^#/, '');
    const cut = raw.indexOf('?');
    const path = cut < 0 ? raw : raw.slice(0, cut);
    const parts = path.split('/').filter(Boolean);
    return parts[0] === 'settings' || parts[0] === 'reglages';
}

// Réglages always opens on « Général », which is Kaona Music's page: opened from Kaona Video, it is left for Kaona
// Video. The screen of Video each tab of Music's phone bar stands for, while that page is shown.
export const VIDEO_TAB_ROUTES = { home: '#/', search: '#/search', library: '#/movies', discover: '#/decouvrir' };
// Music's frame has just gone from Réglages to `hash`: back to Video? Yes for Home and for the screen Music was on
// before (`before`: a back); a page chosen there (an album, the profile) stays in Music.
export function leavesForVideo({ origin, hash, before = null } = {}) {
    if (origin !== 'video' || before === null) return false;
    const h = String(hash || '');
    return h === before || isMusicHome(h);
}

// A screen of Kaona Video a notification asks for (iOS: KaonaNotifications gives it when one is
// touched): a route of its own hash router and nothing else ('' otherwise). It is put in the frame's
// address, so no scheme, no host, no space; Kaona Video shows its Home for a route it does not know.
export function videoRoute(route) {
    const hash = typeof route === 'string' ? route : '';
    return /^#\/[\w\-./?=&%]{0,300}$/.test(hash) && !hash.includes('//') ? hash : '';
}

export function isSettingsRoute(mode, hash) {
    return normalMode(mode) === 'video' ? isVideoSettings(hash) : isMusicSettings(hash);
}

export function musicSettingsRubric(hash) {
    if (!isMusicSettings(hash)) return null;
    const raw = String(hash || '').replace(/^#/, '');
    const cut = raw.indexOf('?');
    if (cut < 0) return 'music';
    try {
        const tab = new URLSearchParams(raw.slice(cut + 1)).get('tab');
        return tab === 'general' || tab === 'video' ? tab : 'music';
    } catch {
        return 'music';
    }
}

// Réglages is one page across the two frames (Lucas, 25 Nov.: from « Général » to « Vidéo » the page
// flipped, its last screen showing a moment before the settings, its title in another language). The
// frame of a rubric (`general` and `music`: Kaona Music, `video`: Kaona Video) is shown once it draws
// that rubric, not before: on its settings route, and on a computer with the row of rubrics frame-boot.js
// puts under the title (`head`: that row's rubric, or null), a phone's too, elsewhere with a page title drawn.
export function settingsFrame(rubric) {
    return rubric === 'video' ? 'video' : 'music';
}
export function settingsDrawn({ rubric, hash, head = null, title = false, desk = false } = {}) {
    const m = settingsFrame(rubric);
    if (!isSettingsRoute(m, hash)) return false;
    if (m === 'music' && musicSettingsRubric(hash) !== rubric) return false;
    return desk ? head === rubric : !!title;
}

// A frame loaded again because the shared databases changed (shell.js flushReloads): now, or later. Kaona
// Video: never under a film, nor while it shows Réglages (a reload there blanks the page a moment, then
// draws it again: Lucas, 25 Nov., « la page se rafraîchit »); hidden, at once, so that it is drawn again
// before it is shown. Kaona Music: never on screen nor while it plays.
export function reloadNow(m, { mode, settingsOpen = false, film = false, sounding = false } = {}) {
    if (m === 'video') return !film && !(mode === 'video' && settingsOpen);
    return mode !== 'music' && !sounding;
}

// « Bande originale » offered when a film ends (Lucas's brainstorms, 13–14 Nov.: « au générique de fin »):
// a film seen to its end, not an episode (its soundtrack is the series', asked from its page) nor a clip.
// `film`: { title, subtitle, duration (s), position (s) } as last seen while it played. The film's title, or null.
export function soundtrackOffer(film) {
    const title = String((film && film.title) || '').trim();
    const duration = Number(film && film.duration) || 0;
    const position = Number(film && film.position) || 0;
    if (!title || duration < 3600 || position / duration < 0.9) return null;
    const about = `${title} ${String((film && film.subtitle) || '')}`;
    if (/\bS\d{1,2}\s*[·:.-]?\s*E\d{1,3}\b|\bsaison\s+\d|\bseason\s+\d|[ée]pisode\s+\d/i.test(about)) return null;
    return title;
}

// The pill « Musique | Vidéo »: only on the Home of the mode on screen, and
// never over a film (Kaona Video's body.is-playing). Nor over what covers Home
// in the frame on screen (Lucas, 13 nov.: « juste par dessus file on voit la
// pilule musique et vidéo »): `covered` is what that frame last said of
// itself (Kaona Music: its « now playing » screen, a sheet, a dialog, the
// drawer; src/app/overlay-signal.js).
export function pillVisible({ mode, hash = '', videoPlaying = false, covered = false, desktop = false } = {}) {
    if (normalMode(mode) === 'video' && videoPlaying) return false;
    if (covered) return false;
    // A computer: the pill sits in the title bar, over nothing of the apps, on every screen.
    if (desktop) return true;
    return isHome(mode, hash);
}

export function pillLabels(language) {
    return /^fr\b/i.test(String(language || ''))
        ? { music: 'Musique', video: 'Vidéo', group: 'Mode de Kaolu Player' }
        : { music: 'Music', video: 'Video', group: 'Kaolu Player mode' };
}

// A computer: where the pill sits on a bar at the top of the mode on screen (Kaona Video, Music's layouts a
// and b; shell.js, dockPill), from the boxes of what stands in that bar (its buttons and links, the app's
// name), or null: then it stays in the middle of the title bar (shell.css). On the bar's line, just left of
// its round buttons (search, Réglages, profile), and only where it covers nothing: in a narrow window the tabs
// reach those buttons, and the pill went over « Recherche » and « Playlists » (900 px, the window's least).
// PILL_GAP: from the round buttons; PILL_ROOM: the least it keeps from what stands before it.
export const PILL_GAP = 12;
export const PILL_ROOM = 8;
export function pillDock({ bar, items = [], pillWidth = 0, viewWidth = Infinity, keep = false, rtl = false } = {}) {
    if (!bar || !(bar.height > 0) || bar.height > 130 || !(bar.width > viewWidth * 0.6)) return null;
    const line = items.filter((r) => r && r.width > 0 && r.height > 0 && r.top <= bar.bottom && r.bottom >= bar.top + 20);
    // The round buttons at the right end of the bar: from the rightmost one leftwards, as long as they
    // follow each other (a tab further left, « Plus » say, is not one of them).
    // Right to left (Arabic): the round buttons are at the left end, the pill goes just right of them.
    if (rtl) return pillDockRtl(bar, line, pillWidth, keep);
    const seen = line.filter((r) => r.left >= bar.width * 0.5).sort((x, y) => y.left - x.left);
    const group = [];
    for (const r of seen) {
        if (group.length && r.right < group[group.length - 1].left - 24) break;
        group.push(r);
    }
    if (!group.length) return null;
    const left = Math.min(...group.map((r) => r.left));
    const mid = group.reduce((m, r) => m + r.top + r.height / 2, 0) / group.length;
    // What stands before them on the line (a tab, the name): the pill goes only where it leaves that room.
    const before = Math.max(bar.left || 0, ...line.filter((r) => r.right <= left).map((r) => r.right));
    const right = left - PILL_GAP;
    // `keep`: a window being resized (shell.js) keeps the pill on the bar whatever stands before it; the frame's tabs
    // fold one frame later (desk-layout.js, Video's refitDeskNav), and the pill flew to the title bar meanwhile
    // (Lucas, 4 Dec.: « elle devient toute petite et plaquée en haut de la fenêtre » for an instant).
    if (!keep && right - pillWidth < before + PILL_ROOM) return null;
    return { left: Math.max(8, Math.round(right - pillWidth)), mid };
}

function pillDockRtl(bar, line, pillWidth, keep) {
    const seen = line.filter((r) => r.right <= bar.width * 0.5).sort((x, y) => x.right - y.right);
    const group = [];
    for (const r of seen) {
        if (group.length && r.left > group[group.length - 1].right + 24) break;
        group.push(r);
    }
    if (!group.length) return null;
    const edge = Math.max(...group.map((r) => r.right));
    const mid = group.reduce((m, r) => m + r.top + r.height / 2, 0) / group.length;
    // What stands after them on the line (a tab, the name): the pill goes only where it leaves that room.
    const after = Math.min(bar.right ?? bar.width, ...line.filter((r) => r.left >= edge).map((r) => r.left));
    const left = edge + PILL_GAP;
    if (!keep && left + pillWidth > after - PILL_ROOM) return null;
    return { left: Math.max(8, Math.round(left)), mid };
}

// Shared Jellyfin server normalization & bidirectional mapping (Music ⇄ Video).
export function normalizeServerUrl(url) {
    const trimmed = String(url || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    try {
        const u = new URL(trimmed);
        const path = u.pathname.replace(/\/+$/, '');
        return `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}${path}`;
    } catch {
        return trimmed;
    }
}

export function jellyfinServerKey(srv) {
    if (!srv || srv.kind !== 'jellyfin') return '';
    const url = normalizeServerUrl(srv.url);
    if (!url) return '';
    const who = String(srv.user_id || srv.salt || srv.username || '').trim().toLowerCase();
    return `${url}|${who}`;
}

export function musicServerToVideo(srv, spareUrl = '') {
    if (!srv || srv.kind !== 'jellyfin') return null;
    const url = normalizeServerUrl(srv.url);
    if (!url || !srv.token) return null;
    return {
        id: String(srv.id),
        name: String(srv.name || 'Jellyfin'),
        kind: 'jellyfin',
        url,
        fallback_url: spareUrl ? normalizeServerUrl(spareUrl) : '',
        username: String(srv.username || ''),
        token: String(srv.token || ''),
        user_id: String(srv.salt || ''),
        added_at: Number(srv.added_at || srv.addedAt || Date.now()),
    };
}

export function videoServerToMusic(srv) {
    if (!srv || (srv.kind && srv.kind !== 'jellyfin')) return null;
    const url = normalizeServerUrl(srv.url);
    if (!url || !srv.token) return null;
    return {
        row: {
            id: String(srv.id),
            kind: 'jellyfin',
            name: String(srv.name || 'Jellyfin'),
            url,
            username: String(srv.username || ''),
            token: String(srv.token || ''),
            salt: String(srv.user_id || ''),
            added_at: Number(srv.added_at || Date.now()),
        },
        spareUrl: srv.fallback_url ? normalizeServerUrl(srv.fallback_url) : '',
    };
}

// Theme mapping (Music ⇄ Video).
export function musicThemeToVideo({ mode = 'dark', accent = 'kaona', livingCover = false, livingOpacity = 0.55, cardTint = true } = {}) {
    const cleanAcc = String(accent || '').trim();
    const hex = cleanAcc === '' || cleanAcc === 'kaona'
        ? ''
        : /^#[0-9a-fA-F]{6}$/.test(cleanAcc)
            ? cleanAcc.toLowerCase()
            : (ACCENT_HEX_BY_ID[cleanAcc] || '');
    const rawOp = Number(livingOpacity);
    const normOp = !Number.isFinite(rawOp)
        ? 0.62
        : rawOp > 1
            ? Math.max(0.15, Math.min(1, rawOp / 100))
            : Math.max(0.15, Math.min(1, rawOp));
    return {
        id: mode === 'dark' || !mode ? 'default' : String(mode),
        accent: hex,
        livingCover: Boolean(livingCover),
        livingIntensity: Math.round(normOp * 100) / 100,
        cardTint: cardTint !== false,
    };
}

// ---------------------------------------------------------------- what the two databases share
//
// Kaona Music keeps its settings and servers in sqlite:kaona.db, Kaona Video
// in sqlite:kaona-video.db. The shell carries a few things from one to the
// other (shell.js syncSharedState). The decisions are here, without a
// database, so that check-player.mjs runs them: planSharedSync says what to
// write from what was read, runSharedSync reads, plans and writes through two
// stores.
//
// KAONA ID (the setting `kaona:session` of each database)
//   1. Music decides. A sign-in made in Music reaches Video; a sign-out made
//      in Music stays one: nothing signs Music in again but the user.
//   2. A Video session with a `jellyfin` field is Video's own: it made it from
//      its Jellyfin token (the profile of the network drive: admin, VIP, « Mon profil »).
//      It is never replaced, never removed, never copied into Music
//      (but with its person, when the device changes hands: clearVideoPerson).
//   3. A Video session without that field is a copy of Music's (or an e-mail
//      sign-in made in Video). It follows Music: replaced when Music's
//      differs, removed when Music signed out of it. One made in Video while
//      Music has none (and is not the one Music signed out of) goes to Music,
//      unless the device is another account's.
//   4. Video signed out, Music signed in: Video first gets the chance to open
//      its own profile at its start (it only tries while signed out). Music's
//      session is handed to it when it has no Jellyfin server to try with, or
//      when it is up and still signed out after VIDEO_SETTLE_MS. A copy handed
//      to a Video that has a Jellyfin server is taken back at a later start of
//      the app (once per PROFILE_RETRY_MS at most), so that Video tries again:
//      a server that did not answer once must not cost the profile for good.
//
// JELLYFIN SERVERS (table `servers`, kind 'jellyfin', of each database)
//   1. A Music row and a Video row are the same server when they were paired
//      before (the memo), else when they have the same id, else the same
//      address AND the same user. Never by the address alone.
//   2. Music says the ADDRESS (sources are managed in « Général », by the
//      Music frame): the Video row is updated in place, its spare address too
//      when Music has one. A Music row is never updated nor deleted from here.
//   3. Video says its USER: a profile chosen in Video (« Changer de profil »)
//      is left alone. The Video row gets Music's token only for the same user,
//      and only when Music's token changed since the last time (a new sign-in
//      in Music) or when the Video row has none.
//   4. A Music server Video does not have is added to Video. A Video server
//      Music does not have is offered to Music; a server removed in Music is
//      removed from Video (only a pair seen on both sides before), and its
//      address is remembered so that it is not offered back.
//   5. A server offered to Music comes with its music off (Music's setting
//      MUSIC_OFF_KEY, « Musique de ce serveur » in Sources): a Jellyfin set up
//      for Video does not fill Music by itself. Music's rows already there keep
//      theirs; the setting is written before the row, so a row never shows
//      its music for a moment.
//
// APPEARANCE: Music's explicit choices only (a setting Music never wrote is
// not pushed as its default), and only when Video's differs.
//
// The memo (localStorage, SYNC_MEMO_KEY) is what tells « removed » from « not
// there yet » and « signed out » from « never signed in ». Without it (a
// first start, storage cleared) everything is taken as new: the two sides
// are joined, nothing is deleted.

export const SYNC_MEMO_KEY = 'kaona:player:sync';
export const VIDEO_SETTLE_MS = 20000;
export const PROFILE_RETRY_MS = 6 * 60 * 60 * 1000;
const SESSION_KEY = 'kaona:session';
const SPARE_KEY = 'servers:spare';
export const MUSIC_OFF_KEY = 'servers:musicOff';

// A token's mark: enough to say « the same token as last time » without
// keeping the token anywhere but in its database.
export function tokenMark(token) {
    const s = String(token || '');
    if (!s) return '';
    let a = 0x811c9dc5;
    let b = 0x9747b28c;
    for (let i = 0; i < s.length; i += 1) {
        const c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193) >>> 0;
        b = Math.imul(b ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

const hasSession = (s) => !!(s && typeof s === 'object' && s.token);
// Kaona Video's own session: the one it made from its Jellyfin token (rule 2).
export const isOwnVideoSession = (s) => hasSession(s) && !!s.jellyfin && typeof s.jellyfin === 'object';

// Whether Kaona Music's device may take this account without a question (account-switch.js whose(), isOwner(),
// leftByAnAccount()): its owner (account:owner, account:ownerEmail); nobody noted, the account whose sources or listens
// it last read; none of these, only a device that holds nothing an account left (a linked service, known:account).
export const deviceIsOf = (user, snap) => {
    const mail = (x) => String(x || '').trim().toLowerCase();
    const is = (id, email) => !!user && ((!!user.id && String(user.id) === String(id))
        || (!!mail(user.email) && [mail(email), mail(id)].includes(mail(user.email))));
    if (snap.mOwner) return is(snap.mOwner, snap.mOwnerEmail);
    const email = mail(snap.mSources && snap.mSources.seen && snap.mSources.seen.email);
    if (email) return is('', email);
    if (snap.mHistory && snap.mHistory.who) return is(snap.mHistory.who, '');
    return !snap.mKnown && !(snap.mServers || []).some((s) => s && (s.kind === 'spotify' || s.kind === 'soundcloud'));
};

// Whether the device waits for its owner (account-switch.js accountLock): one noted by Music, no session of theirs.
// `music`: its store. A session that cannot be read is none; an owner that cannot be read says nothing.
export async function ownerAway(music) {
    let owner;
    try { owner = await music.getSetting('account:owner'); } catch { return false; }
    if (!owner) return false;
    try { return !hasSession(await music.getSetting(SESSION_KEY)); } catch { return true; }
}

// Kaona Video behind the account of Music: its frame neither starts nor shows while the device waits for its owner.
// `away()`: asked only until Music has said, at each start of its page, whose the device is (settle, lock).
export function createAccountHold({ away }) {
    let settled = false;
    let opened = false; // Music's word, since its page started or last locked
    let locked = false;
    let wanted = false; // Video asked for meanwhile: shown once the device opens
    return {
        get settled() { return settled; },
        get locked() { return locked; },
        /** Whether Video must wait; what was asked is kept. */
        refuses() { if (locked) wanted = true; return locked; },
        /** The same, Music not heard yet: from its database. */
        async check() {
            if (!opened && !locked && await away() && !opened) locked = true;
            return this.refuses();
        },
        /** Music clears: nothing is copied until it has settled again. */
        clearing() { settled = false; },
        lock({ shown = false } = {}) { settled = false; opened = false; locked = true; if (shown) wanted = true; },
        /** The device is open: whether Video was waiting to be shown. `copies` false: nothing passes between the two. */
        settle({ copies = true } = {}) { const was = locked && wanted; settled = copies; opened = true; locked = false; wanted = false; return was; },
    };
}

const cleanId = (v) => String(v || '').trim().toLowerCase().replace(/-/g, '');
const cleanName = (v) => String(v || '').trim().toLowerCase();
// The same Jellyfin user on a Music row and a Video row: by its id when both
// rows have one (Music keeps it in `salt`), by its name otherwise.
export function sameJellyfinUser(musicRow, videoRow) {
    const a = cleanId(musicRow && musicRow.salt);
    const b = cleanId(videoRow && videoRow.user_id);
    if (a && b) return a === b;
    const n = cleanName(musicRow && musicRow.username);
    return !!n && n === cleanName(videoRow && videoRow.username);
}
const sameAddress = (a, b) => { const u = normalizeServerUrl(a && a.url); return !!u && u === normalizeServerUrl(b && b.url); };

export function normalSyncMemo(memo) {
    const m = memo && typeof memo === 'object' && !Array.isArray(memo) ? memo : {};
    const servers = {};
    if (m.servers && typeof m.servers === 'object') {
        for (const [id, p] of Object.entries(m.servers)) {
            if (p && typeof p === 'object' && p.v != null) servers[id] = { v: String(p.v), t: String(p.t || ''), u: String(p.u || '') };
        }
    }
    return {
        fp: String(m.fp || ''),                 // the mark of the session Music last had
        retryAt: Number(m.retryAt) || 0,        // when Video was last left its chance to open its own profile
        servers,                                // Music id → { v: Video id, t: mark of Music's token, u: address }
        gone: Array.isArray(m.gone) ? m.gone.filter((x) => typeof x === 'string' && x).slice(-40) : [],  // addresses removed in Music
    };
}

// What to write, from what both databases hold. No database, no clock: `snap`
// is { mSess, vSess, mServers, vServers (every row of each table), mSpares, mMusicOff,
// theme (Music's theme:* as stored, undefined when never written), vTheme },
// `ctx` is { boot (the app is starting), videoLoaded (Video's frame exists),
// videoSettled (Video's app has been up for VIDEO_SETTLE_MS), now }.
export function planSharedSync(snap = {}, memoIn = null, ctx = {}) {
    const memo = normalSyncMemo(memoIn);
    const now = Number(ctx.now) || 0;
    const ops = [];
    const out = { ops, memo, musicChanged: false, videoChanged: false, waitingForVideo: false };
    const video = (op) => { ops.push({ db: 'video', ...op }); if (!op.quiet) out.videoChanged = true; };
    const music = (op) => { ops.push({ db: 'music', ...op }); out.musicChanged = true; };

    // ---- Jellyfin servers
    const mAll = (Array.isArray(snap.mServers) ? snap.mServers : []).filter((s) => s && s.id != null);
    const vAll = (Array.isArray(snap.vServers) ? snap.vServers : []).filter((s) => s && s.id != null);
    const mRows = mAll.filter((s) => s.kind === 'jellyfin');
    const vRows = vAll.filter((s) => !s.kind || s.kind === 'jellyfin');
    const spares = snap.mSpares && typeof snap.mSpares === 'object' && !Array.isArray(snap.mSpares) ? snap.mSpares : {};
    const mAllIds = new Set(mAll.map((s) => String(s.id)));
    const vAllIds = new Set(vAll.map((s) => String(s.id)));
    const mIds = new Set(mRows.map((s) => String(s.id)));
    const vById = new Map(vRows.map((s) => [String(s.id), s]));
    const pairOf = new Map();   // Music id → its Video row
    const taken = new Set();    // Video ids paired, or removed below
    const free = (vs) => !!vs && !taken.has(String(vs.id));
    const pair = (ms, vs) => { pairOf.set(String(ms.id), vs); taken.add(String(vs.id)); };
    // Rule 1: paired before, else the same id, else the same address and user.
    for (const ms of mRows) { const was = memo.servers[String(ms.id)]; const vs = was ? vById.get(was.v) : null; if (free(vs)) pair(ms, vs); }
    for (const ms of mRows) { if (!pairOf.has(String(ms.id))) { const vs = vById.get(String(ms.id)); if (free(vs)) pair(ms, vs); } }
    for (const ms of mRows) { if (!pairOf.has(String(ms.id))) { const vs = vRows.find((x) => free(x) && sameAddress(ms, x) && sameJellyfinUser(ms, x)); if (vs) pair(ms, vs); } }

    // Rule 4: a pair seen before whose Music row is gone was removed in « Général ».
    const gone = new Set(memo.gone);
    for (const [id, was] of Object.entries(memo.servers)) {
        if (mIds.has(id)) continue;
        const vs = vById.get(was.v);
        if (free(vs)) {
            video({ op: 'deleteServer', id: String(vs.id) });
            taken.add(String(vs.id));
            const u = normalizeServerUrl(vs.url);
            if (u) gone.add(u);
        }
        if (was.u) gone.add(was.u);
    }

    const servers = {};
    let videoHasJellyfin = false;
    for (const ms of mRows) {
        const id = String(ms.id);
        const url = normalizeServerUrl(ms.url);
        if (url) gone.delete(url);
        const vs = pairOf.get(id);
        if (!vs) {
            // New to Video. (Its pair is noted the next time, once both rows are read.)
            const row = musicServerToVideo(ms, spares[id] || '');
            if (row && !vAllIds.has(row.id)) { video({ op: 'insertServer', row }); videoHasJellyfin = true; }
            continue;
        }
        const was = memo.servers[id];
        const mark = tokenMark(ms.token);
        const fields = {};
        // Rule 2: the address is Music's, in place. Signed out in Music, it waits for the sign-in there: Video's own
        // session goes to that address.
        if (url && ms.token && normalizeServerUrl(vs.url) !== url) fields.url = url;
        const spare = normalizeServerUrl(spares[id] || '');
        if (spare && normalizeServerUrl(vs.fallback_url) !== spare) fields.fallback_url = spare;
        // Rule 3: the user is Video's; Music's new token only for the same user.
        if (ms.token && vs.token !== ms.token && sameJellyfinUser(ms, vs) && (!vs.token || (was && was.t && was.t !== mark))) fields.token = String(ms.token);
        if (Object.keys(fields).length) video({ op: 'updateServer', id: String(vs.id), fields });
        servers[id] = { v: String(vs.id), t: mark, u: url };
        if (vs.token || fields.token) videoHasJellyfin = true;
    }

    let spareMap = null;
    const offered = [];
    for (const vs of vRows) {
        if (!free(vs)) continue;
        if (vs.token) videoHasJellyfin = true;
        const u = normalizeServerUrl(vs.url);
        if (!u || gone.has(u)) continue;    // removed in Music: not offered back
        const mapped = videoServerToMusic(vs);
        if (!mapped || mAllIds.has(mapped.row.id)) continue;
        offered.push(mapped.row);
        if (mapped.spareUrl && !spares[mapped.row.id]) spareMap = { ...(spareMap || spares), [mapped.row.id]: mapped.spareUrl };
    }
    // Rule 5: their music off, written first.
    if (offered.length) {
        const off = Array.isArray(snap.mMusicOff) ? snap.mMusicOff.filter((x) => typeof x === 'string' && x) : [];
        music({ op: 'setSetting', key: MUSIC_OFF_KEY, value: [...new Set([...off, ...offered.map((r) => r.id)])] });
        for (const row of offered) music({ op: 'insertServer', row });
    }
    if (spareMap) music({ op: 'setSetting', key: SPARE_KEY, value: spareMap });

    // ---- Kaolu Account
    const m = hasSession(snap.mSess) ? snap.mSess : null;
    const v = hasSession(snap.vSess) ? snap.vSess : null;
    const hand = () => { const copy = { ...m }; delete copy.jellyfin; video({ op: 'setSetting', key: SESSION_KEY, value: copy }); };
    if (m) {
        const mark = tokenMark(m.token);
        if (memo.fp !== mark) { memo.fp = mark; memo.retryAt = 0; }
        if (!v) {
            // Rule 4: Video's own profile first, Music's session when it cannot have one.
            if (!videoHasJellyfin) hand();
            else if (ctx.videoSettled) { hand(); memo.retryAt = now; }
            else out.waitingForVideo = true;
        } else if (isOwnVideoSession(v)) {
            // Rule 2: as it is.
        } else if (v.token !== m.token) {
            hand();     // rule 3
        } else if (videoHasJellyfin && ctx.boot && !ctx.videoLoaded && now - memo.retryAt >= PROFILE_RETRY_MS) {
            // Rule 4: the copy is taken back before Video starts, so that it tries its own profile again.
            video({ op: 'delSetting', key: SESSION_KEY });
            memo.retryAt = now;
            out.waitingForVideo = true;
        }
    } else if (v && !isOwnVideoSession(v)) {
        // Rule 3. (Rule 2: a session of Video's own is neither removed nor copied.)
        if (memo.fp && tokenMark(v.token) === memo.fp) video({ op: 'delSetting', key: SESSION_KEY });
        // Another account than the device's (Kaona Music notes whose it is, account-switch.js): it stays Video's, and
        // Music's own sign-in asks before anything here changes hands.
        else if (deviceIsOf(v.user, snap)) { music({ op: 'setSetting', key: SESSION_KEY, value: v }); memo.fp = tokenMark(v.token); memo.retryAt = 0; }
    }

    // ---- Appearance. Not a reason to reload Video: it reads its theme at its next start.
    const th = snap.theme && typeof snap.theme === 'object' ? snap.theme : {};
    const vt = snap.vTheme && typeof snap.vTheme === 'object' ? snap.vTheme : {};
    const want = musicThemeToVideo({ mode: th.mode ?? 'dark', accent: th.accent ?? 'kaona', livingCover: th.livingCover ?? false, livingOpacity: th.livingOpacity ?? 0.55, cardTint: th.cardTint ?? true });
    const look = (said, key, value, has) => { if (said !== undefined && said !== null && has !== value) video({ op: 'setSetting', key, value, quiet: true }); };
    look(th.mode, 'theme:id', want.id, vt.id ?? 'default');
    look(th.accent, 'theme:accent', want.accent, vt.accent ?? '');
    look(th.livingCover, 'theme:livingCover', want.livingCover, vt.livingCover === true);
    look(th.livingOpacity, 'theme:livingIntensity', want.livingIntensity, typeof vt.livingIntensity === 'number' ? vt.livingIntensity : undefined);
    look(th.cardTint, 'theme:cardTint', want.cardTint, vt.cardTint === true);

    out.memo = { fp: memo.fp, retryAt: memo.retryAt, servers, gone: [...gone].slice(-40) };
    out.videoHasJellyfin = videoHasJellyfin;
    return out;
}

// Reads both databases, plans, writes. `music` and `video` are stores:
// { getSetting(key) → value or undefined, setSetting, delSetting, listServers()
// → every row, insertServer(row), updateServer(id, fields), deleteServer(id) }.
// Everything is read before anything is written: a read that fails on either
// side ends the run with nothing changed. What was written says which frame
// has something new to read (musicChanged, videoChanged).
export async function runSharedSync({ music, video, readMemo = () => null, writeMemo = () => {}, ctx = {} } = {}) {
    const done = { ok: false, wrote: 0, musicChanged: false, videoChanged: false, waitingForVideo: false };
    let snap = null;
    try {
        const [mSess, vSess, mServers, vServers, mSpares, mMusicOff, mode, accent, livingCover, livingOpacity, cardTint, id, vAccent, vLivingCover, livingIntensity, vCardTint, mOwner, mOwnerEmail, mSources, mHistory, mKnown] = await Promise.all([
            music.getSetting(SESSION_KEY), video.getSetting(SESSION_KEY),
            music.listServers(), video.listServers(),
            music.getSetting(SPARE_KEY), music.getSetting(MUSIC_OFF_KEY),
            music.getSetting('theme:mode'), music.getSetting('theme:accent'), music.getSetting('theme:livingCover'), music.getSetting('theme:livingOpacity'), music.getSetting('theme:cardTint'),
            video.getSetting('theme:id'), video.getSetting('theme:accent'), video.getSetting('theme:livingCover'), video.getSetting('theme:livingIntensity'), video.getSetting('theme:cardTint'),
            music.getSetting('account:owner'), music.getSetting('account:ownerEmail'),
            music.getSetting('sources:state'), music.getSetting('account:history'), music.getSetting('known:account'),
        ]);
        if (!Array.isArray(mServers) || !Array.isArray(vServers)) throw new Error('servers: not a list');
        snap = {
            mSess, vSess, mServers, vServers, mSpares, mMusicOff, mOwner, mOwnerEmail, mSources, mHistory, mKnown,
            theme: { mode, accent, livingCover, livingOpacity, cardTint },
            vTheme: { id, accent: vAccent, livingCover: vLivingCover, livingIntensity, cardTint: vCardTint },
        };
    } catch (e) {
        return { ...done, stage: 'read', error: String((e && e.message) || e) };
    }
    const plan = planSharedSync(snap, readMemo(), ctx);
    const stores = { music, video };
    try {
        for (const op of plan.ops) {
            const store = stores[op.db];
            if (op.op === 'setSetting') await store.setSetting(op.key, op.value);
            else if (op.op === 'delSetting') await store.delSetting(op.key);
            else if (op.op === 'insertServer') await store.insertServer(op.row);
            else if (op.op === 'updateServer') await store.updateServer(op.id, op.fields);
            else if (op.op === 'deleteServer') await store.deleteServer(op.id);
            else throw new Error('unknown op ' + op.op);
            done.wrote += 1;
            if (!op.quiet) { if (op.db === 'music') done.musicChanged = true; else done.videoChanged = true; }
        }
    } catch (e) {
        // The memo stays as it was: the next run plans again from what the databases hold.
        return { ...done, stage: 'write', error: String((e && e.message) || e) };
    }
    writeMemo(plan.memo);
    return { ...done, ok: true, waitingForVideo: plan.waitingForVideo };
}

// ---------------------------------------------------------------- another account on this device
//
// Kaona Music decides (src/app/account-switch.js): when its account leaves the device, what that person left in
// Kaona Video leaves with it, the session Video made by itself (rule 2 above) included. Kept: the folders and their
// videos, without their places, and the settings below, the device's own (its screen, its sound, its look).
/** Video's settings: the files a clearing could not delete (paths), tried again by clearLeftVideoFiles. */
export const VIDEO_LEFT_FILES_KEY = 'offline:leftFiles';
export const VIDEO_KEPT_SETTINGS = new Set(['kaona:deviceId', VIDEO_LEFT_FILES_KEY, PLAIN_KEY, LEFT_KEY,
    'theme:id', 'theme:accent', 'theme:cardTint', 'theme:livingCover', 'theme:livingFlow', 'theme:livingIntensity',
    'audio:device', 'audio:shareDelay',
    'video:ampFormats', 'video:audioExclusive', 'video:autoOsHdrWindowed', 'video:autoPip', 'video:autoUpdate', 'video:cinemaCadence',
    'video:clock12h', 'video:hdrDimSubtitles', 'video:hdrPassthrough', 'video:lastSpeedTest', 'video:matchFrameRate',
    'video:navStyle', 'video:nightMode', 'video:osdBadges', 'video:osdBadgesMode', 'video:osdInfo', 'video:osdSkin',
    'video:soundPassthrough', 'video:soundbarArc', 'video:streamQuality', 'video:targetPeak', 'video:theme', 'video:toneMapping',
    'video:tvMotion', 'video:tvMotionTouched', 'video:updateCheckedAt']);
// This side's localStorage about a person (the rest is the window's).
export const VIDEO_PERSON_LOCAL = ['kaona:video-admin', 'kaona:videoFriendsPanel', 'kaona:prepare60:seen', 'video:noDownload'];

async function leftVideoFiles(select) {
    const [row] = await select(`SELECT value FROM settings WHERE key = '${VIDEO_LEFT_FILES_KEY}'`);
    try { const v = JSON.parse(row.value); return Array.isArray(v) ? v : []; } catch { return []; }
}
const keepVideoFiles = (exec, paths) => (paths.length
    ? exec(`INSERT INTO settings (key, value) VALUES ('${VIDEO_LEFT_FILES_KEY}', $1) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [JSON.stringify(paths)])
    : exec('DELETE FROM settings WHERE key = $1', [VIDEO_LEFT_FILES_KEY]));

/** At a start: the files a clearing could not delete, once more. A film downloaded again since is somebody's. */
export async function clearLeftVideoFiles({ select, exec, files }) {
    const paths = await leftVideoFiles(select);
    if (!paths.length) return;
    const used = new Set((await select('SELECT path FROM offline_videos')).map((r) => r.path));
    for (const p of (await files.pending()) || []) {
        if (!p.result) return; // on its way, its path not known yet: at the next start
        if (p.result.path) used.add(p.result.path);
    }
    const left = [];
    for (const path of paths) if (!used.has(path)) { try { await files.remove(path); } catch { left.push(path); } }
    if (left.length !== paths.length) await keepVideoFiles(exec, left);
}

/**
 * « Préparer en 60 i/s » (prepare60.rs): its jobs stopped, then off the list. `prepared`: { list(), control(id, action) }.
 * The one under way stops a moment after « cancel », and « remove » is refused until then: asked again for `waitMs`.
 * The films already prepared stay in their folder. It never rejects: an app without these commands has no queue.
 */
export async function clearPreparedQueue(prepared, { waitMs = 15000, everyMs = 250 } = {}) {
    if (!prepared) return;
    try {
        const jobs = (await prepared.list()) || [];
        for (const j of jobs) if (!['fini', 'erreur', 'annule'].includes(j.status)) await Promise.resolve(prepared.control(j.id, 'cancel')).catch(() => {});
        let left = jobs.map((j) => j.id);
        for (let t = 0; left.length; t += everyMs) {
            const still = [];
            for (const id of left) { try { await prepared.control(id, 'remove'); } catch { still.push(id); } }
            left = still;
            if (!left.length || t >= waitMs) break;
            await new Promise((resolve) => setTimeout(resolve, everyMs));
        }
        if (left.length) console.warn('[compte] file 60 i/s :', left.length);
    } catch (e) { console.warn('[compte] file 60 i/s :', (e && e.message) || e); }
}

/** `select` / `exec`: Video's database; `clearSession()`: its session, keychain included; `files`: { pending(), ack(id), cancel(id), remove(path) }; `prepared`: clearPreparedQueue's. */
export async function clearVideoPerson({ select, exec, clearSession, files, prepared = null, storage = null }) {
    await clearSession();
    await clearPreparedQueue(prepared);
    // The films kept offline, those the device is still bringing among them. A file that resists stops nothing.
    const quiet = (p) => Promise.resolve(p).catch((e) => console.warn('[compte] film hors ligne :', (e && e.message) || e));
    const kept = await leftVideoFiles(select);
    const left = new Set(kept);
    const remove = (path) => quiet(Promise.resolve(files.remove(path)).catch((e) => { left.add(path); throw e; }));
    for (const p of (await quiet(files.pending())) || []) {
        await quiet(files.cancel(p.itemId));
        await quiet(files.ack(p.itemId));
        if (p.result && p.result.path) await remove(p.result.path);
    }
    for (const row of await select('SELECT path FROM offline_videos')) if (row.path) await remove(row.path);
    if (left.size > kept.length) await keepVideoFiles(exec, [...left]); // before their rows go
    for (const table of ['offline_videos', 'watch_history', 'servers']) await exec('DELETE FROM ' + table);
    await exec('UPDATE local_videos SET position_sec = 0, watched = 0, play_count = 0, last_played_at = NULL');
    for (const { key } of await select('SELECT key FROM settings')) if (!VIDEO_KEPT_SETTINGS.has(key)) await exec('DELETE FROM settings WHERE key = $1', [key]);
    if (storage) for (const k of VIDEO_PERSON_LOCAL) { try { storage.removeItem(k); } catch { /* private mode */ } }
}

// ---------------------------------------------------------------- the Kaolu Account token in the keychain
//
// Kaona Music's `kaona:session` (its settings table): who is signed in, until
// when, and the token. Since 26 Nov. 2026 the token goes to the system's keychain
// (src-tauri/src/secret_store.rs) where there is one (Windows, the Mac, the
// iPhone), and the row keeps the rest with `tokenIn: 'keychain'`. Every reader
// of Music's row goes through here: Kaona Music (host-tauri.js openDb) and the
// shell (shell.js musicStore), so that neither ever sees « signed out » for a
// token kept in the keychain.
//
//   read   a row with tokenIn 'keychain': the token from the keychain; none
//          there: no session (null). The keychain failing to answer: an error,
//          never « signed out » (the shell's run stops, Music starts signed
//          out for this run only, nothing is written).
//          a row with its token in clear (before this version, or a keychain
//          that refused): copied into the keychain, read back, and only then
//          taken out of the row. A refusal leaves the row as it is, said once.
//   write  a session with a token: into the keychain, the row without it; the
//          keychain refusing: the row with its token, as before (said once).
//          null or a session without token (a mock one): the row as it is,
//          and the keychain's entry is removed.
//
// `secret` is { available, get(), set(token), del() } for one entry (the host's
// invoke of secret_get/secret_set/secret_delete), `row` { get(), set(value) }.

export const SESSION_SECRET = 'kaona-session-token';
export const KEYCHAIN_MARK = 'keychain';

const withoutToken = (s) => { const copy = { ...s }; delete copy.token; copy.tokenIn = KEYCHAIN_MARK; return copy; };

export function secureSessionStore({ row, secret, warn = () => {} } = {}) {
    let warned = false;
    const say = (what, e) => { if (!warned) { warned = true; warn(`[kaona] trousseau : ${what} (${String((e && e.message) || e)}) — le jeton reste dans la base`); } };
    const usable = () => !!(secret && secret.available);
    return {
        async get() {
            const value = await row.get();
            if (!value || typeof value !== 'object') return value;
            if (value.tokenIn === KEYCHAIN_MARK) {
                if (!usable()) throw new Error('jeton dans le trousseau, trousseau indisponible');
                const token = await secret.get();
                if (!token) return null;
                const session = { ...value, token };
                delete session.tokenIn;
                return session;
            }
            if (value.token && usable()) {
                try {
                    await secret.set(value.token);
                    if ((await secret.get()) !== value.token) throw new Error('relu différent');
                    await row.set(withoutToken(value));
                } catch (e) { say('migration impossible', e); }
            }
            return value;
        },
        async set(value) {
            if (value && typeof value === 'object' && value.token && usable()) {
                try {
                    await secret.set(value.token);
                    return await row.set(withoutToken(value));
                } catch (e) { say('écriture impossible', e); }
                return row.set(value);
            }
            if (usable() && !(value && value.tokenIn === KEYCHAIN_MARK)) { try { await secret.del(); } catch { /* nothing there */ } }
            return row.set(value);
        },
    };
}

// ---------------------------------------------------------------- one sound, one lock screen
//
// Who holds the system's controls and « En cours »: Kaona Music's native engine
// (KaonaAudio.swift), or WebKit for a video. `setYield(true)` asks the engine
// to let go (cmd « yield »), `setFilm(on)` tells the native side that a film is
// on screen (KaonaBridge.m: landscape allowed, the bar hidden).
//   - a film opens or plays → yield on, until the film is closed (a paused film
//     keeps the lock screen: its play button is the film's);
//   - a video with its sound outside the film player (a trailer from a file)
//     → yield on, until it pauses, ends or leaves the page;
//   - music starts → yield off, at once;
//   - Video's frame loaded again → yield off; the shell starting → yield off and
//     no film, said to the native side whatever was thought before (it may have
//     kept « yield » from a page that is gone).
export function createYieldMachine({ setYield = () => {}, setFilm = () => {}, pauseMusic = () => {} } = {}) {
    let yielded = false;
    let film = false;
    const loud = new Set();
    const apply = (next, force = false) => {
        if (!force && next === yielded) return;
        yielded = next;
        setYield(next);
    };
    const rest = () => { if (!film && !loud.size) apply(false); };
    return {
        get yielded() { return yielded; },
        get film() { return film; },
        get loud() { return loud.size; },
        boot() { loud.clear(); film = false; setFilm(false); apply(false, true); },
        // A <video> of Kaona Video starts. False when it does not count (a muted preview).
        videoPlay(el, { muted = false } = {}) {
            if (muted && !film) return false;
            if (!film) loud.add(el);
            pauseMusic();
            apply(true);
            return true;
        },
        videoStop(el) { loud.delete(el); rest(); },
        // Those that no longer play (gone from the page without a word).
        prune(playing) { for (const el of [...loud]) { if (!playing(el)) loud.delete(el); } rest(); },
        filmChange(on) {
            const next = !!on;
            if (next === film) return;
            film = next;
            setFilm(next);
            if (next) { pauseMusic(); apply(true); } else { loud.clear(); apply(false); }
        },
        frameReload() {
            loud.clear();
            if (film) { film = false; setFilm(false); }
            apply(false);
        },
        musicStart() { loud.clear(); apply(false); },
    };
}

// ---------------------------------------------------------------- Music asked for under a film
//
// The pill cannot ask (hidden over a film); a link can: a room to join,
// something shared (KaonaEntry.swift, ShareBridge.swift) while a film is open
// in Video. Music is not shown over the film: its player would stay open
// behind, the phone held in landscape with its bars hidden (the native side's
// « film », KaonaBridge.m) and no way back but the pill. The film is closed
// first, as its own button closes it (`close`: Kaona Video's closePlayback,
// which keeps its place for « Reprendre »), and Music waits until it has left
// the page (`showing`: the closing goes on after the command has answered).
// True once it is gone; false when it is still there after `ms` (no such
// command, an error in it).
export function closeFilm({ close = () => {}, showing = () => false, ms = 3000, every = 50 } = {}) {
    try { Promise.resolve(close()).catch(() => {}); } catch { /* `showing` says what became of the film */ }
    return new Promise((resolve) => {
        const t0 = Date.now();
        const tick = () => {
            let on = false;
            try { on = !!showing(); } catch { on = false; }
            if (!on) return resolve(true);
            if (Date.now() - t0 >= ms) return resolve(false);
            setTimeout(tick, every);
        };
        tick();
    });
}

// ---------------------------------------------------------------- « Signaler un bug »: what goes with the words
//
// Shown in the form as it is sent (shell.js). No token, no server address, no
// journal: the screen of each mode (its route, without what follows « ? »: a
// search's words, a sign-in link's code), the build, the device as the browser
// names it.
export function screenOf(hash) {
    const raw = String(hash || '').replace(/^#/, '');
    const cut = raw.indexOf('?');
    const path = cut < 0 ? raw : raw.slice(0, cut);
    return '#' + (path || '/');
}

// « iPhone, iOS 18.5 » from a user agent; else what it has between its first brackets.
export function deviceOf(userAgent) {
    const ua = String(userAgent || '');
    const ios = /\((iPhone|iPad|iPod)[^)]*?OS (\d+(?:_\d+)*)/.exec(ua);
    if (ios) return `${ios[1]}, iOS ${ios[2].replace(/_/g, '.')}`;
    const inside = /\(([^)]*)\)/.exec(ua);
    return (inside ? inside[1] : ua).trim().slice(0, 80);
}

export function buildOf(build) {
    if (!build || typeof build !== 'object') return null;
    const app = (a) => (a && typeof a === 'object' ? [a.version, a.commit ? String(a.commit).slice(0, 7) : '', a.dirty ? 'dirty' : ''].filter(Boolean).join(' ') : '');
    return { date: String(build.date || ''), platform: String(build.platform || ''), music: app(build.music), video: app(build.video) };
}

export function bugReportDetails({ mode, musicHash = '', videoHash = '', build = null, userAgent = '', includeScreens = true } = {}) {
    const out = { build: buildOf(build), device: deviceOf(userAgent) };
    if (includeScreens) out.screens = { shown: normalMode(mode), music: screenOf(musicHash), video: screenOf(videoHash) };
    return out;
}

// ?selftest=1 on the shell's address, or the stored switch.
export function wantsSelfTest(search, stored) {
    let asked = false;
    try { asked = new URLSearchParams(String(search || '')).get('selftest') === '1'; } catch { asked = false; }
    return asked || stored === 'on';
}

// A test build (node scripts/build-player.mjs --selftest): "selftest": true in
// /player-build.json, and the self-test runs by itself.
export function buildWantsSelfTest(build) {
    return !!build && typeof build === 'object' && build.selftest === true;
}

// An app is up once its main.js has set its object on its window (window.kaona,
// window.kaonaVideo). Before that, window.kaona is already something: both pages
// have a <div id="kaona">, which a browser hands out under that name.
export function isAppObject(value) {
    return !!value && typeof value === 'object' && !value.nodeType;
}

// A promise that gives up: selfTest never hangs on a bridge that does not answer.
export function withTimeout(promise, ms, what = 'timeout') {
    let timer = null;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} (${ms} ms)`)), ms); });
    return Promise.race([Promise.resolve(promise), late]).finally(() => clearTimeout(timer));
}

// Anything a frame hands back, made safe for JSON.stringify.
export function plain(value) {
    if (value === undefined) return null;
    try { return JSON.parse(JSON.stringify(value)); } catch { return String(value); }
}

// ---------------------------------------------------------------- one sleep timer for both modes
//
// Kaona Music and Kaona Video each had a sleep timer. In Kaolu Player there is
// one, and the shell holds it: it outlives both frames' pages, and its time is
// the wall clock's, read again each time the page wakes (a page behind a locked
// screen sleeps, and its timers with it). Each app keeps its own screens and
// its own way to end (Music fades out, Video closes its player):
//   - `join(mode, { onChange, stop, playing })`: an app comes in (again after a
//     reload of its frame). `onChange(state, why)` at once, then at each change
//     (`why`: 'join', 'set', 'cancel', 'fired', 'done');
//   - `set({ minutes }, mode)`: in that many minutes, `stop({ kind, late })` of
//     every app; `late` when the page woke long after the time (what played
//     then is over, or the native engine stopped it itself: KaonaAudio.swift);
//   - `set({ end: true }, mode)`: at the end of what plays, the song or the
//     film, whichever ends first. Each app watches its own and says `ended(mode)`
//     once it has stopped there; the other is told ('done');
//   - `target()`: what « the end » would be of now, as the apps say (`playing()`:
//     false, or 'track', 'film', 'episode'), a film before the music.
// A timer in minutes is kept for the next start of the page (`read`, `write`);
// one whose time has passed meanwhile is dropped without stopping anything.
export const SLEEP_KEY = 'kaona:player:sleep';
export const SLEEP_CHOICES = [15, 30, 45, 60];
export const SLEEP_LATE_MS = 20000;
const SLEEP_TICK_MS = 15000;
const SLEEP_MAX_MIN = 24 * 60;

export function createSleepClock({
    now = () => Date.now(),
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
    read = () => null,
    write = () => {},
} = {}) {
    let kind = null;        // null | 'minutes' | 'end'
    let endAt = 0;
    let minutes = 0;
    let by = null;          // the mode it was set from
    let timer = null;
    const members = new Map();

    const state = () => ({ active: !!kind, kind, endAt, minutes, by, remainingMs: kind === 'minutes' ? Math.max(0, endAt - now()) : null });
    const each = (fn) => { for (const [m, h] of [...members]) { try { fn(h, m); } catch { /* a frame that is gone */ } } };
    const tell = (why) => { const st = state(); each((h) => { if (typeof h.onChange === 'function') h.onChange(st, why); }); };
    const save = () => { try { write(kind === 'minutes' ? { endAt, minutes, by } : null); } catch { /* private mode */ } };
    const disarm = () => { if (timer !== null) { clearTimer(timer); timer = null; } };
    const clear = () => { disarm(); kind = null; endAt = 0; minutes = 0; by = null; save(); };
    // Never one long wait: a short one, and the wall clock looked at each time.
    const arm = () => {
        disarm();
        if (kind !== 'minutes') return;
        timer = setTimer(() => { timer = null; check(); }, Math.max(0, Math.min(SLEEP_TICK_MS, endAt - now())));
    };

    function fire() {
        const info = { kind: 'minutes', late: now() - endAt > SLEEP_LATE_MS };
        clear();
        each((h) => { if (typeof h.stop === 'function') h.stop(info); });
        tell('fired');
    }

    // The time has come (or passed while the page slept): looked at by the timer and when the page wakes.
    function check() {
        if (kind !== 'minutes') return false;
        if (now() >= endAt) { fire(); return true; }
        arm();
        return false;
    }

    return {
        state,
        set(what = {}, from = null) {
            const mode = MODES.includes(from) ? from : null;
            if (what && what.end) {
                disarm();
                kind = 'end'; endAt = 0; minutes = 0; by = mode;
                save();
                tell('set');
                return state();
            }
            const n = Math.round(Number(what && what.minutes));
            if (!(n >= 1)) return state();
            minutes = Math.min(SLEEP_MAX_MIN, n);
            kind = 'minutes'; endAt = now() + minutes * 60000; by = mode;
            save();
            arm();
            tell('set');
            return state();
        },
        cancel() {
            if (!kind) return state();
            clear();
            tell('cancel');
            return state();
        },
        // An app stopped at the end of what it played (kind 'end'): the timer is over for both.
        ended(mode) {
            if (kind !== 'end' || !MODES.includes(mode)) return false;
            clear();
            tell('done');
            return true;
        },
        join(mode, handlers = {}) {
            if (!MODES.includes(mode) || !handlers || typeof handlers !== 'object') return () => {};
            members.set(mode, handlers);
            try { if (typeof handlers.onChange === 'function') handlers.onChange(state(), 'join'); } catch { /* its own */ }
            return () => { if (members.get(mode) === handlers) members.delete(mode); };
        },
        target() {
            for (const mode of ['video', 'music']) {
                const h = members.get(mode);
                let what = false;
                try { what = h && typeof h.playing === 'function' ? h.playing() : false; } catch { what = false; }
                if (what) return { mode, what: typeof what === 'string' ? what : (mode === 'video' ? 'film' : 'track') };
            }
            return null;
        },
        check,
        // The page starts: a timer in minutes left by the page before it goes on, unless its time has passed.
        restore() {
            let kept = null;
            try { kept = read(); } catch { kept = null; }
            const at = kept && typeof kept === 'object' ? Number(kept.endAt) : 0;
            if (!(at > now()) || !(at - now() <= SLEEP_MAX_MIN * 60000)) { if (kept) { try { write(null); } catch { /* private mode */ } } return state(); }
            kind = 'minutes'; endAt = at; by = MODES.includes(kept.by) ? kept.by : null;
            minutes = Math.max(1, Math.round(Number(kept.minutes)) || Math.ceil((at - now()) / 60000));
            arm();
            return state();
        },
    };
}

// ---------------------------------------------------------------- cross recommendations: what one mode asks the other
//
// « Is there a film about this artist? », « which album is this film's
// soundtrack? »: each app answers for what it knows (its handlers, `provide`),
// and asks the other through here (`ask`). Nothing leaves the device: an answer
// goes from one frame to the other, and is kept here for a time so that
//   - the question is not asked of a server again at each screen;
//   - it is still answered while the other app is not loaded (Kaona Video's
//     frame is made at its first opening only): the last answer, even old.
// An answer is plain data (copied through JSON: nothing of a frame's page is
// held). `undefined` from a handler, an error or no answer in time: not kept,
// the last answer stands. `persist: false`: kept for this run of the page only
// (an answer that carries an address with a key in it, a cover's).
export const CROSS_KEY = 'kaona:player:cross';
export const CROSS_TTL_MS = 12 * 60 * 60 * 1000;
export const CROSS_ASK_MS = 25000;
const CROSS_MAX = 160;

export function crossKey(mode, name, arg) {
    const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
    let text = '';
    try { text = JSON.stringify(sorted(arg === undefined ? null : arg)); } catch { text = String(arg); }
    return `${mode}.${name}:${text}`;
}

export function createCrossDesk({ now = () => Date.now(), read = () => null, write = () => {}, ttlMs = CROSS_TTL_MS, askMs = CROSS_ASK_MS, max = CROSS_MAX } = {}) {
    const providers = new Map();    // mode → { name: fn }
    const pending = new Map();      // key → the question under way
    const session = new Map();      // answers of this run only (persist: false)
    let kept = null;                // key → { at, value }, read once

    const store = () => {
        if (kept) return kept;
        let raw = null;
        try { raw = read(); } catch { raw = null; }
        kept = new Map();
        if (raw && typeof raw === 'object') {
            for (const [k, e] of Object.entries(raw)) if (e && typeof e === 'object' && Number.isFinite(e.at)) kept.set(k, { at: e.at, value: e.value === undefined ? null : e.value });
        }
        return kept;
    };
    const save = () => {
        const all = [...store()].sort((a, b) => b[1].at - a[1].at).slice(0, max);
        kept = new Map(all);
        try { write(Object.fromEntries(all)); } catch { /* full, or private mode: this run keeps them */ }
    };
    const handler = (mode, name) => {
        const set = providers.get(mode);
        return set && typeof set[name] === 'function' ? set[name] : null;
    };

    return {
        provide(mode, handlers = {}) {
            if (!MODES.includes(mode) || !handlers || typeof handlers !== 'object') return () => {};
            providers.set(mode, handlers);
            return () => { if (providers.get(mode) === handlers) providers.delete(mode); };
        },
        has: (mode, name) => !!handler(mode, name),
        // The answer, or null when there is none to give (nothing known, nobody to ask).
        // `cachedOnly`: what is already known, however old, and nobody is asked (mobile data).
        async ask(mode, name, arg = null, { maxAgeMs = ttlMs, persist = true, cachedOnly = false } = {}) {
            const key = crossKey(mode, name, arg);
            const box = persist ? store() : session;
            const last = box.get(key) || null;
            if (last && now() - last.at < maxAgeMs && now() >= last.at) return last.value;
            const fn = cachedOnly ? null : handler(mode, name);
            if (!fn) return last ? last.value : null;
            if (pending.has(key)) return pending.get(key);
            const run = (async () => {
                try {
                    const got = await withTimeout(Promise.resolve().then(() => fn(arg)), askMs, 'cross ' + name);
                    if (got === undefined) return last ? last.value : null;
                    const value = plain(got);
                    box.set(key, { at: now(), value });
                    if (persist) save();
                    return value;
                } catch {
                    return last ? last.value : null;
                } finally {
                    pending.delete(key);
                }
            })();
            pending.set(key, run);
            return run;
        },
        // What is kept, forgotten (the account or the servers changed): the next question is asked anew.
        forget() {
            session.clear();
            kept = new Map();
            try { write(null); } catch { /* private mode */ }
        },
    };
}

// ---------------------------------------------------------------- the shared thread's watch
//
// The shell and both frames run on one JavaScript thread: a long piece of work in one of them freezes
// the two others, and a touch on the iPhone's tab bar waits for it (Lucas, 15 Nov.: « je n'arrive pas
// à cliquer sur une des pilules en bas… ça rebascule sur l'accueil »). The shell ticks every `tickMs`;
// a tick that comes more than `minMs` late is told once, when the thread is free again
// (`report(lateMs)`). A page hidden meanwhile (the app in the background, the screen locked) was
// asleep, not frozen: `sleep()` at each change of visibility, and the gap around it is not told.
export const STALL_TICK_MS = 250;
export const STALL_MIN_MS = 1500;

export function createStallWatch({ now = () => Date.now(), tickMs = STALL_TICK_MS, minMs = STALL_MIN_MS, hidden = () => false, report = () => {} } = {}) {
    let last = now();
    let slept = false;
    return {
        /** One tick of the interval; says how late it came when that was told (else 0). */
        tick() {
            const at = now();
            const late = at - last - tickMs;
            last = at;
            if (slept || hidden()) { slept = hidden(); return 0; }
            if (!(late >= minMs)) return 0;
            try { report(late); } catch { /* the journal is not ours to break */ }
            return late;
        },
        /** The page was hidden or shown again: the next gap is a sleep. */
        sleep() { slept = true; last = now(); },
    };
}

/**
 * A media key, or the tray's and the taskbar's buttons, for what is on screen in Video. True: it had it.
 *   step(side)      Kaona Video changes episode; false when it is not a series, whose « next » and « previous » are 10 s.
 *   mpv(cmd, args)  the native player's commands, null when the page plays the film itself, in video().
 * « back » and « forward » are 10 s in a series too.
 */
export function mediaToFilm(action, { step = () => false, mpv = null, video = () => null } = {}) {
    const jump = { next: 10, prev: -10, forward: 10, back: -10 }[action] || 0;
    if (!jump && !['toggle', 'play', 'pause', 'stop'].includes(action)) return false;
    if ((action === 'next' || action === 'prev') && step(action)) return true;
    if (mpv) {
        if (jump) mpv('mpv_command', { args: ['seek', String(jump), 'relative'] });
        else if (action === 'toggle') mpv('mpv_command', { args: ['cycle', 'pause'] });
        else mpv('mpv_set_property', { name: 'pause', value: action === 'play' ? 'no' : 'yes' });
        return true;
    }
    const v = video();
    if (!v) return false;
    if (jump) v.currentTime = Math.max(0, v.currentTime + jump);
    else if (action === 'play' || (action === 'toggle' && v.paused)) Promise.resolve(v.play()).catch(() => { /* the page may not start it */ });
    else v.pause();
    return true;
}

/** The journal's line for a frozen page: « coquille : page bloquée 2,4 s (mode video, écran #/movies) ». */
export function stallLine(lateMs, mode, hash) {
    const s = (Math.round(Number(lateMs) / 100) / 10).toFixed(1).replace('.', ',');
    return `coquille : page bloquée ${s} s (mode ${mode || '?'}, écran ${hash || '#/'})`;
}

/**
 * What the native side says while a frame's app is still starting: the last word of each type is kept, and given
 * once the app is up. A frame hears in the order it was said: what is kept goes before a newer word, never after
 * it (a kept tab bar height of 0, given late, put the player bar behind the tab bar).
 */
export function createHeldNative({ up, dispatch, modes = MODES }) {
    const held = Object.fromEntries(modes.map((m) => [m, new Map()]));
    const flush = (m) => {
        const words = [...held[m].values()];
        held[m].clear();
        for (const detail of words) dispatch(m, detail);
    };
    const send = (m, detail) => {
        if (!up(m)) { held[m].set(detail && detail.type != null ? String(detail.type) : '', detail); return; }
        flush(m);
        dispatch(m, detail);
    };
    return { send, flush };
}
