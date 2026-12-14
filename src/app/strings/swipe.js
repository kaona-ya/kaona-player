// « Swipes du jour » (swipe-view.js, 24 Nov.; plural since 25 Nov.): each key with its 11 languages side by side, in this one file (as
// strings/social.js). i18n.js takes the [French, English] pair into AREAS and the nine other languages (SWIPE_LANGS).

const L = (fr, en, es, de, it, pt, nl, pl, tr, ja, zh) => ({ fr, en, es, de, it, pt, nl, pl, tr, ja, zh });

const TEXTS = {
    // The one card of Home (Lucas, 26 Nov.: « une seule artwork que je peux swiper gauche, droite ou vers le haut »).
    'swipe.cardLabel': L('{title} : ← passer, → garder, ↑ voir la release, Espace pour l’extrait', '{title}: ← skip, → keep, ↑ see the release, Space for the preview', '{title}: ← pasar, → guardar, ↑ ver el lanzamiento, Espacio para el avance', '{title}: ← überspringen, → behalten, ↑ Release ansehen, Leertaste für die Hörprobe', '{title}: ← salta, → tieni, ↑ vedi l’uscita, Spazio per l’anteprima', '{title}: ← passar, → guardar, ↑ ver o lançamento, Espaço para o excerto', '{title}: ← overslaan, → bewaren, ↑ release bekijken, spatie voor het fragment', '{title}: ← pomiń, → zachowaj, ↑ zobacz wydawnictwo, spacja – fragment', '{title}: ← atla, → tut, ↑ çıkışı gör, önizleme için Boşluk', '{title}：← スキップ、→ キープ、↑ リリースを見る、スペースで試聴', '{title}：← 跳过，→ 保留，↑ 查看专辑，空格键试听'),
    'swipe.see': L('Voir la release', 'See the release', 'Ver el lanzamiento', 'Release ansehen', 'Vedi l’uscita', 'Ver o lançamento', 'Release bekijken', 'Zobacz wydawnictwo', 'Çıkışı gör', 'リリースを見る', '查看专辑'),
    'swipe.tagSee': L('Release', 'Release', 'Lanzamiento', 'Release', 'Uscita', 'Lançamento', 'Release', 'Wydawnictwo', 'Çıkış', 'リリース', '专辑'),
    'swipe.noRelease': L('Pas de page de release pour ce titre', 'No release page for this song', 'No hay página de lanzamiento para esta canción', 'Keine Release-Seite für diesen Song', 'Nessuna pagina di uscita per questo brano', 'Sem página de lançamento para esta música', 'Geen releasepagina voor dit nummer', 'Brak strony wydawnictwa dla tego utworu', 'Bu şarkı için çıkış sayfası yok', 'この曲のリリースページはありません', '这首歌没有专辑页面'),
    'swipe.seek': L('Position dans l’extrait', 'Position in the preview', 'Posición en el avance', 'Position in der Hörprobe', 'Posizione nell’anteprima', 'Posição no excerto', 'Positie in het fragment', 'Pozycja we fragmencie', 'Önizlemedeki konum', '試聴の再生位置', '片段播放位置'),
    // The next batch on its way (26 Nov.: « swiper un peu à l'infini »), instead of « Tu as tout vu ».
    'swipe.loadingMore': L('D’autres titres arrivent…', 'More songs on the way…', 'Llegan más canciones…', 'Weitere Songs kommen…', 'Arrivano altri brani…', 'Mais músicas a caminho…', 'Er komen meer nummers aan…', 'Kolejne utwory w drodze…', 'Yeni şarkılar geliyor…', '次の曲を準備中…', '更多歌曲马上就到…'),
    'swipe.title': L('Swipes du jour', 'Today’s swipes', 'Swipes del día', 'Swipes des Tages', 'Gli swipe del giorno', 'Swipes do dia', 'Swipes van de dag', 'Swipe’y dnia', 'Günün swipe’ları', '今日のスワイプ', '今日滑选'),
    'swipe.deckLabel': L('Pile de titres à découvrir : flèches gauche et droite pour passer ou garder, flèche haut pour voir la release', 'Stack of songs to discover: left and right arrows to skip or keep, up arrow to see the release', 'Pila de canciones por descubrir: flechas izquierda y derecha para pasar o guardar, flecha arriba para ver el lanzamiento', 'Stapel neuer Songs: Pfeil links und rechts zum Überspringen oder Behalten, Pfeil hoch für die Release-Seite', 'Pila di brani da scoprire: frecce sinistra e destra per saltare o tenere, freccia su per vedere l’uscita', 'Pilha de músicas por descobrir: setas esquerda e direita para passar ou guardar, seta para cima para ver o lançamento', 'Stapel nummers om te ontdekken: pijl links en rechts om over te slaan of te bewaren, pijl omhoog om de release te bekijken', 'Stos utworów do odkrycia: strzałki w lewo i w prawo, by pominąć lub zachować, strzałka w górę – strona wydawnictwa', 'Keşfedilecek şarkılar: atlamak ya da tutmak için sol ve sağ ok, çıkış sayfası için yukarı ok', '発見する曲の束：左右の矢印でスキップまたはキープ、上矢印でリリースページ', '待发现的歌曲：左右方向键跳过或保留，上方向键查看专辑页面'),
    'swipe.hintSkip': L('← passer', '← skip', '← pasar', '← überspringen', '← salta', '← passar', '← overslaan', '← pomiń', '← atla', '← スキップ', '← 跳过'),
    'swipe.hintPeek': L('↑ aperçu', '↑ preview', '↑ avance', '↑ Vorschau', '↑ anteprima', '↑ pré-visualizar', '↑ preview', '↑ podgląd', '↑ önizleme', '↑ プレビュー', '↑ 试听'),
    'swipe.hintKeep': L('garder →', 'keep →', 'guardar →', 'behalten →', 'tieni →', 'guardar →', 'bewaren →', 'zachowaj →', 'tut →', 'キープ →', '保留 →'),
    'swipe.skip': L('Passer', 'Skip', 'Pasar', 'Überspringen', 'Salta', 'Passar', 'Overslaan', 'Pomiń', 'Atla', 'スキップ', '跳过'),
    'swipe.peek': L('Aperçu', 'Preview', 'Avance', 'Vorschau', 'Anteprima', 'Pré-visualizar', 'Preview', 'Podgląd', 'Önizleme', 'プレビュー', '试听'),
    'swipe.keep': L('Garder', 'Keep', 'Guardar', 'Behalten', 'Tieni', 'Guardar', 'Bewaren', 'Zachowaj', 'Tut', 'キープ', '保留'),
    'swipe.undo': L('Annuler', 'Undo', 'Deshacer', 'Rückgängig', 'Annulla', 'Anular', 'Ongedaan maken', 'Cofnij', 'Geri al', '元に戻す', '撤销'),
    'swipe.tagPeek': L('Extrait', 'Preview', 'Avance', 'Hörprobe', 'Anteprima', 'Excerto', 'Fragment', 'Fragment', 'Önizleme', '試聴', '片段'),
    'swipe.allSeen': L('Tu as tout vu', 'You’ve seen them all', 'Ya lo has visto todo', 'Du hast alles gesehen', 'Hai visto tutto', 'Já viste tudo', 'Je hebt alles gezien', 'Wszystko obejrzane', 'Hepsini gördün', 'すべて見ました', '全部看完了'),
    'swipe.allSeenSub': L('Gardés aujourd’hui : {n}. Reviens demain pour un nouveau paquet.', 'Kept today: {n}. Come back tomorrow for a new deck.', 'Guardadas hoy: {n}. Vuelve mañana para un nuevo lote.', 'Heute behalten: {n}. Morgen gibt es einen neuen Stapel.', 'Tenuti oggi: {n}. Torna domani per un nuovo mazzo.', 'Guardadas hoje: {n}. Volta amanhã para um novo lote.', 'Vandaag bewaard: {n}. Kom morgen terug voor een nieuwe stapel.', 'Zachowane dziś: {n}. Wróć jutro po nowy stos.', 'Bugün tutulan: {n}. Yeni deste için yarın gel.', '今日キープした曲：{n}。明日また新しい束が届きます。', '今天保留：{n} 首。明天再来看新的一组。'),
    'swipe.comeBack': L('Reviens demain pour un nouveau paquet.', 'Come back tomorrow for a new deck.', 'Vuelve mañana para un nuevo lote.', 'Morgen gibt es einen neuen Stapel.', 'Torna domani per un nuovo mazzo.', 'Volta amanhã para um novo lote.', 'Kom morgen terug voor een nieuwe stapel.', 'Wróć jutro po nowy stos.', 'Yeni deste için yarın gel.', '明日また新しい束が届きます。', '明天再来看新的一组。'),
    'swipe.skipped': L('Passé', 'Skipped', 'Pasada', 'Übersprungen', 'Saltato', 'Passada', 'Overgeslagen', 'Pominięto', 'Atlandı', 'スキップしました', '已跳过'),
    'swipe.undone': L('Annulé', 'Undone', 'Deshecho', 'Rückgängig gemacht', 'Annullato', 'Anulado', 'Ongedaan gemaakt', 'Cofnięto', 'Geri alındı', '元に戻しました', '已撤销'),
    'swipe.noPreview': L('Pas d’extrait pour ce titre', 'No preview for this song', 'No hay avance de esta canción', 'Keine Hörprobe für diesen Song', 'Nessuna anteprima per questo brano', 'Sem excerto para esta música', 'Geen fragment voor dit nummer', 'Brak fragmentu tego utworu', 'Bu şarkının önizlemesi yok', 'この曲の試聴はありません', '这首歌没有试听片段'),
    'swipe.play': L('Écouter l’extrait', 'Play the preview', 'Escuchar el avance', 'Hörprobe abspielen', 'Ascolta l’anteprima', 'Ouvir o excerto', 'Fragment afspelen', 'Odtwórz fragment', 'Önizlemeyi çal', '試聴を再生', '播放片段'),
    'swipe.pause': L('Pause', 'Pause', 'Pausa', 'Pause', 'Pausa', 'Pausa', 'Pauze', 'Pauza', 'Duraklat', '一時停止', '暂停'),
    'swipe.like': L('J’aime', 'Like', 'Me gusta', 'Gefällt mir', 'Mi piace', 'Gosto', 'Leuk', 'Lubię to', 'Beğen', 'いいね', '喜欢'),
    'swipe.failed': L('Le swipe ne répond pas : {msg}', 'Swipe isn’t answering: {msg}', 'El swipe no responde: {msg}', 'Swipe antwortet nicht: {msg}', 'Lo swipe non risponde: {msg}', 'O swipe não responde: {msg}', 'Swipe reageert niet: {msg}', 'Swipe nie odpowiada: {msg}', 'Swipe yanıt vermiyor: {msg}', 'スワイプが応答しません：{msg}', '滑选没有响应：{msg}'),
    'swipe.listen': L('Écouter en swipant', 'Listen while swiping', 'Escuchar al deslizar', 'Beim Swipen hören', 'Ascolta mentre scorri', 'Ouvir ao deslizar', 'Luisteren tijdens het swipen', 'Słuchaj podczas swipe’owania', 'Kaydırırken dinle', 'スワイプしながら聴く', '边滑边听'),
    // The whole song's bar (30 Nov.): a point on it plays the whole song from there, found on his sources.
    'swipe.full': L('Morceau entier : clique pour l’écouter à partir de là', 'Whole song: click to play it from there', 'Canción completa: haz clic para escucharla desde ahí', 'Ganzer Song: klicken, um ihn ab dort zu hören', 'Brano intero: clicca per ascoltarlo da lì', 'Música inteira: clica para a ouvir a partir daí', 'Heel nummer: klik om het vanaf daar te horen', 'Cały utwór: kliknij, by słuchać od tego miejsca', 'Şarkının tamamı: oradan dinlemek için tıkla', '曲全体：クリックするとそこから再生', '完整歌曲：点击从该处播放'),
    'swipe.fullNone': L('Morceau entier introuvable dans tes sources', 'Whole song not found on your sources', 'Canción completa no encontrada en tus fuentes', 'Ganzer Song in deinen Quellen nicht gefunden', 'Brano intero non trovato nelle tue fonti', 'Música inteira não encontrada nas tuas fontes', 'Heel nummer niet gevonden in je bronnen', 'Nie znaleziono całego utworu w twoich źródłach', 'Şarkının tamamı kaynaklarında bulunamadı', 'ソースに曲全体が見つかりません', '你的来源中找不到完整歌曲'),
    'swipe.previewAt': L('Extrait {time}', 'Preview {time}', 'Avance {time}', 'Hörprobe {time}', 'Anteprima {time}', 'Excerto {time}', 'Fragment {time}', 'Fragment {time}', 'Önizleme {time}', '試聴 {time}', '片段 {time}'),
    'swipe.clickToListen': L('Clique pour écouter', 'Click to listen', 'Haz clic para escuchar', 'Zum Hören klicken', 'Clicca per ascoltare', 'Clica para ouvir', 'Klik om te luisteren', 'Kliknij, by posłuchać', 'Dinlemek için tıkla', 'クリックして試聴', '点击试听'),
    'swipe.coverHint': L('Survole la pochette pour écouter l’extrait, clique pour écouter chaque titre en swipant', 'Hover the cover to hear the preview, click to hear each song as you swipe', 'Pasa el cursor por la portada para oír el avance, haz clic para oír cada canción al deslizar', 'Mit der Maus aufs Cover für die Hörprobe, klicken, um jeden Song beim Swipen zu hören', 'Passa sulla copertina per ascoltare l’anteprima, clicca per ascoltare ogni brano mentre scorri', 'Passa o cursor pela capa para ouvir o excerto, clica para ouvir cada música ao deslizar', 'Beweeg over de hoes voor het fragment, klik om elk nummer te horen terwijl je swipet', 'Najedź na okładkę, by usłyszeć fragment, kliknij, by słuchać każdego utworu podczas swipe’owania', 'Önizlemeyi duymak için kapağın üzerine gel, kaydırırken her şarkıyı dinlemek için tıkla', 'ジャケットにカーソルを合わせると試聴、クリックするとスワイプしながら各曲を試聴', '悬停封面试听片段，点击即可边滑边听每首歌'),
};

/** The four languages of 24 Nov. (ru, ar, sv, ko), merged with the nine above by key. */
const MORE = {
    'swipe.cardLabel': ['{title}: ← пропустить, → оставить, ↑ открыть релиз, пробел — отрывок', '{title}: ← تخطٍّ، → احتفظ، ↑ عرض الإصدار، المسافة للمقطع', '{title}: ← hoppa över, → behåll, ↑ visa utgåvan, mellanslag för smakprovet', '{title}: ← 건너뛰기, → 보관, ↑ 발매 정보 보기, 스페이스로 미리 듣기'],
    'swipe.see': ['Открыть релиз', 'عرض الإصدار', 'Visa utgåvan', '발매 정보 보기'],
    'swipe.tagSee': ['Релиз', 'الإصدار', 'Utgåva', '발매'],
    'swipe.noRelease': ['Для этой песни нет страницы релиза', 'لا توجد صفحة إصدار لهذه الأغنية', 'Ingen utgivningssida för den här låten', '이 곡의 발매 페이지가 없어요'],
    'swipe.seek': ['Позиция в отрывке', 'الموضع في المقطع', 'Position i smakprovet', '미리 듣기 위치'],
    'swipe.loadingMore': ['Ещё песни уже в пути…', 'المزيد من الأغاني في الطريق…', 'Fler låtar på väg…', '더 많은 곡이 오고 있어요…'],
    'swipe.title': ['Свайпы дня', 'سحبات اليوم', 'Dagens swipes', '오늘의 스와이프'],
    'swipe.deckLabel': ['Стопка песен для открытия: стрелки влево и вправо — пропустить или оставить, стрелка вверх — страница релиза', 'مجموعة أغانٍ للاكتشاف: السهمان الأيسر والأيمن للتخطي أو الاحتفاظ، والسهم العلوي لصفحة الإصدار', 'Hög med låtar att upptäcka: vänster- och högerpil för att hoppa över eller behålla, uppåtpil för utgivningssidan', '발견할 곡 묶음: 왼쪽·오른쪽 화살표로 건너뛰기 또는 보관, 위쪽 화살표로 발매 페이지'],
    'swipe.hintSkip': ['← пропустить', '← تخطٍّ', '← hoppa över', '← 건너뛰기'],
    'swipe.hintPeek': ['↑ прослушать', '↑ معاينة', '↑ förhandslyssna', '↑ 미리 듣기'],
    'swipe.hintKeep': ['оставить →', 'احتفظ →', 'behåll →', '보관 →'],
    'swipe.skip': ['Пропустить', 'تخطٍّ', 'Hoppa över', '건너뛰기'],
    'swipe.peek': ['Прослушать', 'معاينة', 'Förhandslyssna', '미리 듣기'],
    'swipe.keep': ['Оставить', 'احتفظ', 'Behåll', '보관'],
    'swipe.undo': ['Отменить', 'تراجع', 'Ångra', '실행 취소'],
    'swipe.tagPeek': ['Отрывок', 'مقطع', 'Smakprov', '미리 듣기'],
    'swipe.allSeen': ['Ты всё посмотрел', 'رأيت كل شيء', 'Du har sett allt', '모두 봤어요'],
    'swipe.allSeenSub': ['Оставлено сегодня: {n}. Возвращайся завтра за новой стопкой.', 'المحفوظة اليوم: {n}. عد غدًا لمجموعة جديدة.', 'Behållna i dag: {n}. Kom tillbaka i morgon för en ny hög.', '오늘 보관한 곡: {n}. 내일 새 묶음을 확인하세요.'],
    'swipe.comeBack': ['Возвращайся завтра за новой стопкой.', 'عد غدًا لمجموعة جديدة.', 'Kom tillbaka i morgon för en ny hög.', '내일 새 묶음을 확인하세요.'],
    'swipe.skipped': ['Пропущено', 'تم التخطي', 'Överhoppad', '건너뛰었어요'],
    'swipe.undone': ['Отменено', 'تم التراجع', 'Ångrat', '취소했어요'],
    'swipe.noPreview': ['Для этой песни нет отрывка', 'لا يوجد مقطع لهذه الأغنية', 'Inget smakprov för den här låten', '이 곡은 미리 듣기가 없어요'],
    'swipe.play': ['Слушать отрывок', 'تشغيل المقطع', 'Spela smakprovet', '미리 듣기 재생'],
    'swipe.pause': ['Пауза', 'إيقاف مؤقت', 'Paus', '일시정지'],
    'swipe.like': ['Нравится', 'أعجبني', 'Gilla', '좋아요'],
    'swipe.failed': ['Свайп не отвечает: {msg}', 'السحب لا يستجيب: {msg}', 'Swipe svarar inte: {msg}', '스와이프가 응답하지 않아요: {msg}'],
    'swipe.listen': ['Слушать при свайпе', 'استمع أثناء السحب', 'Lyssna medan du swipar', '스와이프하며 듣기'],
    'swipe.full': ['Вся песня: нажми, чтобы слушать с этого места', 'الأغنية كاملة: انقر للاستماع من هنا', 'Hela låten: klicka för att lyssna därifrån', '전체 곡: 클릭하면 그 지점부터 재생'],
    'swipe.fullNone': ['Вся песня не найдена в твоих источниках', 'لم يُعثر على الأغنية كاملة في مصادرك', 'Hela låten hittades inte i dina källor', '내 소스에서 전체 곡을 찾을 수 없어요'],
    'swipe.previewAt': ['Отрывок {time}', 'المقطع {time}', 'Smakprov {time}', '미리 듣기 {time}'],
    'swipe.clickToListen': ['Нажми, чтобы послушать', 'انقر للاستماع', 'Klicka för att lyssna', '클릭해서 듣기'],
    'swipe.coverHint': ['Наведи на обложку, чтобы услышать отрывок, нажми, чтобы слушать каждую песню при свайпе', 'مرّر المؤشر على الغلاف لسماع المقطع، وانقر لسماع كل أغنية أثناء السحب', 'Håll muspekaren över omslaget för smakprovet, klicka för att höra varje låt medan du swipar', '커버에 마우스를 올리면 미리 듣기, 클릭하면 스와이프하며 곡마다 듣기'],
};
for (const [k, [ru, ar, sv, ko]] of Object.entries(MORE)) Object.assign(TEXTS[k], { ru, ar, sv, ko });

/** French and English, as the other areas ([fr, en]). */
export default Object.fromEntries(Object.entries(TEXTS).map(([k, v]) => [k, [v.fr, v.en]]));

/** The thirteen other languages: { es: { key: text }, … }. */
export const SWIPE_LANGS = Object.fromEntries(['es', 'de', 'it', 'pt', 'nl', 'pl', 'tr', 'ru', 'ar', 'sv', 'ja', 'ko', 'zh'].map((lang) => [lang, Object.fromEntries(Object.entries(TEXTS).map(([k, v]) => {
    if (!v[lang]) throw new Error(`strings/swipe.js: no ${lang} for ${k}`);
    return [k, v[lang]];
}))]));
