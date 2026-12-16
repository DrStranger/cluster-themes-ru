'use strict';
/**
 * page_text.js - the words of Cat Clusters' own page (page.js and its views) in the page's language.
 *
 * The page draws every text with literal:true, past the kit's t(): t() also swaps phrases inside a text, and a theme
 * called "Redline" would turn into the Russian word for the redline. So the page has its own small dictionary:
 *
 *   L(key, a0, a1, ...)    the text for the page's language. key: the English text, exactly as English shows it;
 *                          {0}, {1}, ... in it (and in the Russian one) are a0, a1, ... (put in as they are: pass a
 *                          word through L() first if it should be translated too)
 *   N(n, one, other)       a count: "{0} cell" / "{0} cells" in English, the three Russian forms in RU_PLURAL
 *   lang()                 'ru' or 'en' (kit i18n.getLanguage(): the head unit's language, or "uiLanguage")
 *   num(v, digits)         a decimal number: 1.2 in English, 1,2 in Russian
 *   int(n)                 a whole number with thousands: 7,000 / 7 000
 *   where(s, short)        a layout slot's place ("right, top"), word by word; short: for a narrow cell
 *   themeName(target, v, fallback)  the theme's name as the page shows it: Latin names stay (GT3, Track, ...),
 *                          'off' and 'same' are words; target 'cluster' (or 'panel') or 'hud'
 *   themeTag(target, v)    the theme's one-line description
 *   sensorName(s), catName(cat)     a sensor (shared/sensors.js, its id or entry) and a sensor group
 *   sensorShort(s)         the sensor's short name, for a narrow cell (Dyno's 13 cells in two columns)
 *   wazeText(code, theme)  the map-in-the-theme status, by waze.js info().code ('noWindow': the theme has no map)
 *   zoneName(v), zoneOrder(values)  the clock's time zone (shared/tz.js) and the zone list, Russia's first in Russian
 *   probeWhy(reason)       cluster-render's reason for a HUD probe step that did not run, in a few words
 *   alertStep(id)          a step of the BMW warnings demo (alerts_demo.js ids: carEarly, car, person, ...)
 *   missing()              the keys L() was asked for in Russian and RU does not have (tools/page_check.js)
 *
 * Russian is short and plain, as on BMW's own screens: the page draws it at 20 px and more, in the widths of
 * docs ui_spec 3. What stays Latin on purpose: theme names, the drive modes as on the console (COMFORT, SPORT,
 * ECO PRO), HUD, BMW, CarPlay, Waze, iDrive, Cluster renderer, model names, units like g and psi.
 * Characters: kit/tools/add_glyphs.py reads this whole file and adds every non-ASCII one to the label and bold
 * atlases, so the comments here stay ASCII. The arrows and the round dot of buttons are drawn as shapes, not text.
 * Plain Node 8 (the car's 8.16.2).
 */
let i18n = null;
try { i18n = require('./kit/i18n'); } catch (e) { i18n = null; }

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** 'ru' when the page speaks Russian, else 'en' (any other language: English, the page has no other words). */
function lang() {
    const l = i18n && typeof i18n.getLanguage === 'function' ? i18n.getLanguage() : 'en';
    return l === 'ru' ? 'ru' : 'en';
}

/* ------------------------------------------------------------------------------------------------------------ */
/* The dictionary: English key -> Russian. Grouped by where the page shows it (ui_spec 3.0 - 3.9).               */
/* ------------------------------------------------------------------------------------------------------------ */
const RU = {
    /* ---- common words ---- */
    'Back': 'Назад',
    'On': 'Вкл.',
    'Off': 'Выкл.',
    'off': 'выкл.',
    'No': 'Нет',
    'Cancel': 'Отмена',
    'Done': 'Готово',
    'Start': 'Запустить',
    'Stop': 'Стоп',
    'Reset': 'Сбросить',
    'auto': 'авто',
    'none': 'нет',
    'now': 'сейчас',
    'Always': 'Всегда',
    'Cluster': 'Приборы',
    'HUD': 'HUD',
    'More': 'Ещё',
    'no data': 'нет данных',

    /* ---- header (3.0) ---- */
    'DEMO DATA': 'ДЕМО-ДАННЫЕ',
    'DEMO': 'ДЕМО',
    // the picture path (no mgu-render): the only way to change anything is the HMI button under the picture
    'To change: the All settings button under the screen': 'Изменить: кнопка «Все настройки» под экраном',

    /* ---- main screen (3.1) ---- */
    'CLUSTER': 'ПРИБОРЫ',
    'Map in the theme': 'Карта в теме',
    'Stock BMW cluster': 'Штатные приборы BMW',
    'Stock BMW HUD': 'Штатный HUD BMW',
    'Turn on to show a theme': 'Включите, чтобы показать тему',
    'Turn on to show a layout': 'Включите, чтобы показать раскладку',
    '· for {0} mode': '· для режима {0}',
    'in {0} mode, as set in Themes by mode': 'в режиме {0} — так выбрано в «Темах по режимам»',
    'The HUD has the screen: press an arrow or the picture to take it back': 'Экран занят HUD — нажмите стрелку или картинку, чтобы вернуть',
    'The cluster has the screen: press an arrow or the picture to take it back': 'Экран занят приборами — нажмите стрелку или картинку, чтобы вернуть',
    'HUD did not start': 'HUD не запустился',
    'Cluster did not start': 'Приборы не запустились',
    'Details: More › Checks': 'Подробности: «Ещё» › «Проверки»',

    /* ---- the status line (3.2) ---- */
    // 1. faults
    'Cluster renderer not found: install it from the Store and restart iDrive': 'Не найден Cluster renderer — поставьте его в Store и перезапустите iDrive',
    'HUD did not start: details in More › Checks': 'HUD не запустился — подробности: «Ещё» › «Проверки»',
    'Cluster did not start: details in More › Checks': 'Приборы не запустились — подробности: «Ещё» › «Проверки»',
    'Error on the cluster: details in More › Checks': 'Ошибка на приборах — подробности: «Ещё» › «Проверки»',
    'Error on the HUD: details in More › Checks': 'Ошибка на HUD — подробности: «Ещё» › «Проверки»',
    // 2. tasks
    'One check needed: the CarPlay map, 3 minutes parked': 'Нужна одна проверка: карта CarPlay, 3 минуты на стоянке',
    'A HUD experiment is waiting: parked only, lever in P': 'Опыт с HUD ждёт вас: только на стоянке, рычаг в P',
    'Check where the HUD is on the windscreen: it was put back in the centre': 'Проверьте, где HUD на стекле: его вернули в центр',
    'Is this a BMW M135i (F40)? Set the tank, badge, engine and cut-off': 'Это BMW M135i (F40)? Подставить бак, шильдик, мотор и отсечку',
    // 3. demo
    'Demo running · {0} s left: press to stop': 'Идёт демо · осталось {0} с — нажмите, чтобы остановить',
    'BMW warnings demo · {0} s left: press to stop': 'Показ уведомлений · осталось {0} с — нажмите, чтобы остановить',
    // 4. waiting
    'Connecting to the cluster…': 'Подключаюсь к приборам…',
    'The car is off: the themes come back by themselves': 'Машина выключена — темы вернутся сами',
    'The HUD is taken by {0}: it comes back by itself': 'HUD занят приложением {0} — вернётся сам',
    'The cluster is taken by {0}: it comes back by itself': 'Приборы заняты приложением {0} — вернутся сами',
    'The HUD is waiting for the car': 'HUD ждёт машину',
    'The cluster is waiting for the car': 'Приборы ждут машину',
    // 5. the map
    'Everything works except the map: {0}': 'Всё работает, кроме карты: {0}',
    // 6. all well
    'Everything works': 'Всё работает',
    '· cluster: {0} · HUD: {1}': '· приборы: {0} · HUD: {1}',
    '· cluster: {0}': '· приборы: {0}',
    '· HUD: {0}': '· HUD: {0}',
    'Showing BMW\'s own cluster and HUD': 'Показываются штатные приборы и HUD BMW',
    '· {0} more': '· ещё {0}',

    /* ---- gallery (3.3) ---- */
    'CLUSTER THEME': 'ТЕМА ПРИБОРОВ',
    'CLUSTER THEME: FOR {0} MODE': 'ТЕМА ПРИБОРОВ — ДЛЯ РЕЖИМА {0}',
    'HUD LAYOUT': 'РАСКЛАДКА HUD',
    'HUD LAYOUT: FOR {0} MODE': 'РАСКЛАДКА HUD — ДЛЯ РЕЖИМА {0}',
    'fitted': 'подогнано',
    'Stock BMW': 'Штатные BMW',
    'Same as the drive mode': 'Как в обычном режиме',

    /* ---- More (3.4) ---- */
    'Themes by mode': 'Темы по режимам',
    'Readouts in themes': 'Датчики в темах',
    'Cluster look': 'Вид приборов',
    'HUD look': 'Вид HUD',
    'HUD position': 'HUD: положение',
    'Warnings and lights': 'Предупреждения и лампы',
    'G-meter': 'G-метр',
    'Car and units': 'Машина и единицы',
    'Demo': 'Демо',
    'Checks': 'Проверки',
    'All settings as a list': 'Все настройки списком',
    // the tiles' values
    'cluster: {0} · HUD: {1}': 'приборы — {0}, HUD — {1}',
    'by mode': 'по режимам',
    'one for all': 'одна на все',
    '{0}: {1}': '{0}: {1}',
    'no cells in this theme': 'в этой теме ячеек нет',
    'badge {0}': 'шильдик {0}',
    'no badge': 'без шильдика',
    'map in the theme': 'карта в теме',
    'colours: {0}': 'цвета: {0}',
    'classic': 'классические',
    'M colours': 'цвета M',
    'night': 'ночные',
    'clock': 'часы',
    'oil': 'масло',
    'coolant': 'ОЖ',
    'boost': 'наддув',
    'centred': 'по центру',
    'moved': 'сдвинут',
    'oil {0}': 'масло {0}',
    'coolant {0}': 'ОЖ {0}',
    'boost {0}': 'наддув {0}',
    'cut-off {0}': 'отсечка {0}',
    'range {0} g': 'шкала {0} g',
    'trail {0} s': 'след {0} с',
    'no trail': 'без следа',
    'tank {0} L': 'бак {0} л',
    'CarPlay mirror': 'зеркало CarPlay',
    'place on the HUD': 'место на HUD',
    'waiting: {0}': 'ждёт: {0}',
    'every setting in one list': 'все настройки одним списком',

    /* ---- sub-pages, shared (3.5) ---- */
    'BMW lettering before the model': 'Буквы BMW перед моделью',

    /* P1 Themes by mode */
    'A theme of its own for each drive mode.': 'Своя тема для каждого режима езды.',
    'Change the theme with the drive mode': 'Менять тему с режимом езды',
    'The arrows on the main screen change the theme of the current mode. SPORT+ counts as SPORT.': 'Стрелки на главном экране меняют тему текущего режима. SPORT+ считается SPORT.',

    /* P2 Readouts in themes */
    'What the theme\'s cells show: pick a cell, then a sensor.': 'Что показывать в ячейках темы: выберите ячейку, затем датчик.',
    'CELL {0}: PICK A SENSOR': 'ЯЧЕЙКА {0} — ВЫБЕРИТЕ ДАТЧИК',
    'Put back as it was': 'Вернуть как было',
    'Press a cell to pick its sensor from the list.': 'Нажмите ячейку, чтобы выбрать для неё датчик из списка.',
    'More sensors': 'Ещё датчики',
    'Back to the start': 'В начало списка',
    'This theme has no cells for sensors. They are in: {0}.': 'В этой теме нет ячеек для датчиков. Они есть в темах: {0}.',
    'Tyre pressure': 'Давление шин',
    'Tyre temperature': 'Температура шин',
    'front left': 'передняя левая',
    'front right': 'передняя правая',
    'rear left': 'задняя левая',
    'rear right': 'задняя правая',

    /* P3 Cluster look */
    'What shows on the cluster around the theme.': 'Что видно на приборах вокруг темы.',
    'Badge': 'Шильдик',
    'SERIES': 'СЕРИЯ',
    'MODEL': 'МОДЕЛЬ',
    'ON THE CLUSTER': 'НА ПРИБОРАХ',
    'No badge': 'Без шильдика',
    'Written in the theme\'s font.': 'Пишется шрифтом темы.',
    'top left': 'слева вверху',
    'top centre': 'вверху по центру',
    'top right': 'справа вверху',
    'bottom left': 'слева внизу',
    'bottom centre': 'внизу по центру',
    'bottom right': 'справа внизу',
    'The map window is in themes: {0}.': 'Окно для карты есть в темах: {0}.',
    'The map comes from the Maps on cluster app.': 'Карту даёт приложение «Карты на приборах».',
    'Darker at night': 'Ночью темнее',
    'Show boost': 'Показывать наддув',
    'BMW warnings inside the theme': 'Предупреждения BMW внутри темы',
    'The car\'s messages are drawn in the theme\'s style.': 'Сообщения машины рисуются в стиле темы.',
    'Keep BMW\'s bottom strip clear': 'Не закрывать нижнюю полосу BMW',
    'Room for the driver camera': 'Место для камеры водителя',
    'Holiday look': 'Праздничное оформление',
    'Auto, by the date': 'Авто — по дате',
    'Christmas': 'Рождество',
    'Thanksgiving': 'День благодарения',
    'New Year': 'Новый год',
    'Fourth of July': '4 июля',

    /* P4 HUD look */
    'Colours and what the HUD shows.': 'Цвета и что показывать на HUD.',
    'Colours': 'Цвета',
    'Auto: classic by day, night colours at night': 'Авто: днём классические, ночью ночные',
    'Auto: M colours by day, night colours at night': 'Авто: днём цвета M, ночью ночные',
    'Always classic': 'Всегда классические',
    'Always M colours': 'Всегда цвета M',
    'Always night colours': 'Всегда ночные',
    'The HUD is a projector: bright solid colours read best.': 'HUD — это проектор: лучше всего читаются яркие сплошные цвета.',
    'SHOW ON THE HUD': 'ПОКАЗЫВАТЬ НА HUD',
    'Clock': 'Часы',
    'Oil temperature': 'Температура масла',
    'Coolant temperature': 'Температура охлаждающей жидкости',
    'Boost': 'Наддув',
    'Turn directions': 'Подсказки поворотов',
    'While a route runs': 'Пока идёт маршрут',
    'Only before a turn': 'Только перед поворотом',
    'BMW\'s guidance first, else Maps on cluster\'s own turn (Google Maps). Waze sends no turns.': 'Сначала от навигации BMW, иначе от «Карт на приборах» (Google Карты). Waze поворотов не передаёт.',

    /* P5 HUD position */
    'MOVE': 'СДВИНУТЬ',
    'Centre': 'Центр',            // the crosshair's middle button: 84 px wide
    'Centred': 'По центру',
    'Size': 'Размер',
    'Moved: {0}': 'Сдвиг: {0}',
    '{0} right': '{0} вправо',
    '{0} left': '{0} влево',
    '{0} up': '{0} вверх',
    '{0} down': '{0} вниз',
    'Dashed: the part of the HUD you can see (roughly).': 'Пунктир — часть HUD, которую видно (примерно).',
    'Grey: BMW\'s icons, always on top.': 'Серое — значки BMW, они всегда поверх.',
    'Each press moves the HUD at once.': 'Каждое нажатие сразу двигает HUD.',

    /* P6 Warnings and lights */
    'When the theme gives a signal.': 'Когда тема подаёт сигнал.',
    'FLASH RED ABOVE': 'МИГАТЬ КРАСНЫМ, ЕСЛИ ВЫШЕ',
    'Oil': 'Масло',
    'Coolant': 'Охлаждающая жидкость',
    'Temperatures only when they matter': 'Температуры — только когда важно',
    'Normal temperatures hide; cold and hot ones always show.': 'Обычные температуры прячутся, холодные и горячие видны всегда.',
    'SHIFT LIGHTS': 'ЛАМПЫ ПЕРЕКЛЮЧЕНИЯ',
    'How they light': 'Как загораются',
    // the same words as the kit's catalog says for the settings list (ru.tsv: Count in..., Fixed rpm band..., Shift point...)
    'early, by how fast the revs climb': 'заранее, по росту оборотов',
    'as a bar by rpm': 'полосой по оборотам',
    'Cut-off': 'Отсечка',
    'Light up earlier by': 'Лампы раньше отсечки на',
    'at the cut-off': 'на отсечке',
    'Protect a cold engine': 'Беречь холодный мотор',
    'Only a hint: on a cold engine the lights come on earlier.': 'Только подсказка: на холодном моторе лампы загораются раньше.',
    'Test the lights · 4 s': 'Проверить лампы · 4 с',
    'Testing…': 'Идёт проверка…',
    'Stop first': 'Сначала остановитесь',
    'Check the cut-off against the stock rev counter.': 'Отсечку сверьте со штатным тахометром.',

    /* P7 G-meter */
    'Scale': 'Шкала',
    'Trail': 'След',
    'Swap left and right': 'Поменять лево и право',
    'Braking on top': 'Торможение сверху',
    'BEST OF THIS DRIVE, g': 'РЕКОРДЫ ЭТОЙ ПОЕЗДКИ, g',
    'Left': 'Влево',
    'Right': 'Вправо',
    'Accel': 'Разгон',
    'Braking': 'Торможение',
    'Peak': 'Пик',
    'NOW': 'СЕЙЧАС',
    'ACCEL': 'РАЗГОН',
    'BRAKING': 'ТОРМОЖЕНИЕ',
    'L': 'Л',
    'R': 'П',

    /* P8 Car and units */
    'CAR': 'МАШИНА',
    'Car: BMW M135i (F40), set it up': 'Машина: BMW M135i (F40) — подставить',
    'Tank': 'Бак',
    '{0} Nm · {1} kW': '{0} Н·м · {1} кВт',
    'For torque and power in %, while the car does not send its own.': 'Для момента и мощности в %, пока машина не шлёт свои.',
    'Start with the car': 'Запускать вместе с машиной',
    'Page language': 'Язык страницы',
    'As in iDrive': 'Как в iDrive',
    'UNITS AND TIME': 'ЕДИНИЦЫ И ВРЕМЯ',
    'Speed': 'Скорость',
    'km/h and km': 'км/ч и км',
    'mph and miles': 'mph и мили',
    'Temperature': 'Температура',
    'Pressure': 'Давление',
    'Power': 'Мощность',
    'Match speed': 'Как скорость',
    'as speed ({0})': 'как скорость ({0})',
    '24-hour': '24-часовой',
    '12-hour': '12-часовой',
    'Time zone': 'Часовой пояс',

    /* P9 Demo */
    'Play the demo': 'Показать демо',
    'Stop the demo': 'Остановить демо',
    'Running on the cluster and HUD · {0} s left': 'Идёт на приборах и HUD · осталось {0} с',
    'Running on the cluster · {0} s left': 'Идёт на приборах · осталось {0} с',
    'Running on the HUD · {0} s left': 'Идёт на HUD · осталось {0} с',
    'Stop the car to play the demo': 'Остановитесь, чтобы показать демо',
    'Turn on a theme on the cluster or HUD first': 'Сначала включите тему на приборах или HUD',
    'The cluster is not drawing yet': 'Приборы ещё не рисуют',
    'The HUD is not drawing yet': 'HUD ещё не рисует',
    'About a minute: revs, shifts and warnings. Only when stopped.': 'Около минуты: обороты, переключения и предупреждения. Только стоя.',
    'Demo data': 'Демо-данные',
    'Auto, until the car sends data': 'Авто — пока машина не прислала данные',
    'a drive and BMW warnings, while parked': 'поездка и уведомления BMW, стоя',
    'DRIVE': 'ПОЕЗДКА',
    'BMW WARNINGS': 'УВЕДОМЛЕНИЯ BMW',
    'Show BMW warnings': 'Показать уведомления BMW',
    'Stop the show': 'Остановить показ',
    '{0} of {1}: {2}': '{0} из {1}: {2}',
    'About a minute: a collision, a pedestrian, an animal, the wheel and BMW messages, as the theme draws them. On the cluster only, parked with the lever in P.':
        'Около минуты: столкновение, пешеход, животное, руль и сообщения BMW — так, как их рисует тема. Только на приборах, на стоянке, рычаг в P.',
    'BMW warnings show on the cluster only': 'Уведомления BMW показываются только на приборах',
    'Turn on a theme on the cluster first': 'Сначала включите тему на приборах',
    'Turn on "BMW warnings inside the theme": More › Cluster look': 'Включите «Предупреждения BMW внутри темы»: Ещё › Вид приборов',
    'The {0} theme draws no BMW warnings: pick another theme': 'Тема {0} не рисует уведомления BMW — выберите другую',
    'A real BMW message is on the cluster now': 'Сейчас на приборах настоящее сообщение BMW',
    'Stopped: a real BMW message came': 'Показ остановлен: пришло настоящее сообщение BMW',
    'Stopped: the car moved': 'Показ остановлен: машина поехала',
    'Stopped: the cluster theme went off': 'Показ остановлен: тема на приборах выключилась',
    'The cluster is taken: Maps on cluster, another app or BMW': 'Приборы заняты: «Карты на приборах», другое приложение или BMW',
    'The cluster can\'t show the DEMO tag now': 'Приборы сейчас не могут показать метку DEMO',
    'Stopped: the lever left P': 'Показ остановлен: рычаг вышел из P',
    'Stopped: another app or BMW took the cluster': 'Показ остановлен: приборы заняло другое приложение или BMW',
    'Stopped: the cluster stopped drawing': 'Показ остановлен: приборы перестали рисовать',
    'Stopped: this theme draws no BMW warnings': 'Показ остановлен: эта тема не рисует уведомления BMW',
    'Stopped: the DEMO tag went off the cluster': 'Показ остановлен: метка DEMO пропала с приборов',
    'Stopped: the theme changed, start it again': 'Показ остановлен: тема сменилась — запустите снова',
    'Stopped: BMW warnings inside the theme went off': 'Показ остановлен: «Предупреждения BMW внутри темы» выключены',

    /* P10 Checks */
    'One-off experiments and data for the developer. You do not need to come here in everyday life.': 'Разовые опыты и данные для разработчика. В обычной жизни сюда заходить не нужно.',
    // A: the CarPlay map mirror
    'CARPLAY MAP MIRROR · ONCE': 'ЗЕРКАЛО КАРТЫ CARPLAY · ОДИН РАЗ',
    '1. Open the map in CarPlay on the centre screen.': '1. Откройте карту в CarPlay на центральном экране.',
    '2. Press Start and touch nothing for 3 minutes.': '2. Нажмите «Запустить» и 3 минуты ничего не трогайте.',
    '3. Take a photo of this screen.': '3. Сфотографируйте этот экран.',
    'Running… {0}': 'Идёт… {0}',
    'Asking the helper…': 'Спрашиваю помощника…',
    'Check running: do not close the CarPlay map': 'Проверка идёт — не закрывайте карту CarPlay',
    'Helper error: {0}': 'Ошибка помощника: {0}',
    'Run again': 'Запустить ещё раз',
    'Test done': 'Проверка пройдена',
    // the arrow of the label atlases is an empty box: the angle quote as in the other paths; the old key still answers
    'Helper not installed: Store › Cat Clusters CarPlay mirror, then restart': 'Помощник не установлен: Store › Cat Clusters CarPlay mirror, перезапуск',
    'Do not remind me': 'Не напоминать',
    // B: the HUD slot probe
    'PLACE ON THE HUD ABOVE THE SPEED · EXPERIMENT': 'МЕСТО НА HUD НАД СКОРОСТЬЮ · ОПЫТ',
    'Parked only, lever in P, no BMW route, Maps on cluster closed.': 'Только на стоянке, рычаг в P, без маршрута BMW, «Карты на приборах» закрыты.',
    'At each step a mark shows on the HUD for 15 s: can you see it above BMW\'s speed? Take a photo of the HUD.': 'На каждом шаге на HUD на 15 с появляется метка: видна ли она над скоростью BMW? Сфотографируйте HUD.',
    'If the cluster or HUD blinks, press Stop: everything comes back by itself.': 'Мигнули приборы или HUD — нажмите «Стоп», всё вернётся само.',
    'Step {0} of {1}': 'Шаг {0} из {1}',
    'slot {0} · scene {1}': 'слот {0} · сцена {1}',
    'Ready to start': 'Готово к началу',
    'Mark on the HUD · {0} s left': 'Метка на HUD · ещё {0} с',
    'Moving the HUD…': 'Переношу HUD…',
    'Waiting for the HUD, trying again…': 'Жду HUD и пробую снова…',
    'Waiting: BMW shows its own picture there (a route or a list). Close it: the step starts by itself': 'Жду: там картинка BMW (маршрут или список). Уберите её — шаг начнётся сам',
    'Waiting: close BMW\'s message on the HUD, the step starts by itself': 'Жду: закройте сообщение BMW на HUD — шаг начнётся сам',
    'Waiting for the link to Cluster renderer…': 'Жду связь с Cluster renderer…',
    'Waiting for the HUD to show…': 'Жду, пока появится HUD…',
    'Waiting for the cluster to start…': 'Жду, пока запустятся приборы…',
    'Waiting for the cluster to answer…': 'Жду ответа приборов…',
    'Waiting for the scene to be free…': 'Жду, пока освободится сцена…',
    'Step done: press Next': 'Шаг пройден — нажмите «Следующий»',
    'Step done. Steps left: {0}': 'Шаг пройден. Остались шаги: {0}',
    'steps left: {0}': 'остались шаги: {0}',
    'Step refused: {0}': 'Шаг отклонён: {0}',
    'Step not shown: {0}': 'Шаг не показан: {0}',
    'The cluster theme holds this scene: turn it off on the main screen, then press Repeat step': 'Эту сцену держит тема приборов: выключите её на главном и нажмите «Повторить шаг»',
    'Maps on cluster holds this scene: close it, then press Repeat step': 'Эту сцену держат «Карты на приборах»: закройте их и нажмите «Повторить шаг»',
    'This scene is in use now: press Repeat step later': 'Эта сцена сейчас занята: нажмите «Повторить шаг» позже',
    'Stopped': 'Остановлено',
    'Stopped: press Repeat step': 'Остановлено — нажмите «Повторить шаг»',
    'Repeat step': 'Повторить шаг',
    'Skip step': 'Пропустить шаг',
    'Go to step {0}': 'К шагу {0}',
    'Start again': 'Начать заново',
    'All steps done, thank you!': 'Все шаги пройдены — спасибо!',
    'The cluster or HUD restarted: the experiment stopped': 'Приборы или HUD перезапустились — опыт остановлен',
    'Previous': 'Предыдущий',
    'Next': 'Следующий',
    'Put the lever in P and stop': 'Поставьте рычаг в P и остановитесь',
    'Cluster renderer needs an update': 'Нужно обновить Cluster renderer',
    'Connecting to Cluster renderer…': 'Подключаюсь к Cluster renderer…',
    'Experiments are off in Cluster renderer: until it restarts': 'Опыты выключены в Cluster renderer — до его перезапуска',
    'HUD did not start: see Developer details': 'HUD не запустился — см. «Подробности для разработчика»',
    'HUD experiment': 'Опыт с HUD',
    'The cluster and HUD may restart for a few seconds. Only parked, lever in P.': 'Приборы и HUD могут перезапуститься на несколько секунд. Только на стоянке, рычаг в P.',
    'Go on': 'Продолжить',
    // calibration and details
    'Calibration': 'Калибровка',
    'Test pictures for the photos on the car. Remove them when done.': 'Тестовые картинки для фото в машине. Когда закончите, уберите их.',
    'Grid on the cluster': 'Сетка на приборах',
    'Map window on the cluster': 'Окно карты на приборах',
    'Grid on the HUD': 'Сетка на HUD',
    'HUD window': 'Окно HUD',
    'Remove calibration': 'Убрать калибровку',
    'Developer details': 'Подробности для разработчика',

    /* ---- the trip recorder (0.29.0: More > Recorder, page_recorder.js) ---- */
    'Recorder': 'Самописец',
    // the tile's line
    'did not start': 'не запустился',
    'cannot write': 'не может писать',
    'server · problem · {0} MB': 'сервер · проблема · {0} МБ',
    'recording · {0} MB': 'пишет · {0} МБ',
    'no server · {0} MB': 'нет сервера · {0} МБ',
    'sent · {0}': 'отправлено · {0}',
    'waiting for the car · {0} MB': 'ждёт машину · {0} МБ',
    'today at {0}': 'сегодня в {0}',
    'yesterday at {0}': 'вчера в {0}',
    '{0} at {1}': '{0} в {1}',
    // the view: recording (left)
    'Records the sensors and GPS of every drive and sends them to your server when iDrive has internet.': 'Пишет датчики и GPS каждой поездки и отправляет на ваш сервер, когда у iDrive есть интернет.',
    'RECORDING': 'ЗАПИСЬ',
    'Record trips': 'Записывать поездки',
    'The recorder did not start': 'Самописец не запустился',
    'Not recording': 'Не пишет',
    'Waiting for the car': 'Ждёт машину',
    'Recording · {0}': 'Пишет · {0}',
    'Cannot record: no space': 'Не могу записать: нет места',
    'Cannot record: flash error': 'Не могу записать: ошибка флеша',
    'On the flash: {0} of {1} MB · {2}': 'На флеше: {0} из {1} МБ · {2}',
    'The flash is full: erasing the oldest unsent trips': 'Флеш заполнен — стираю старые неотправленные поездки',
    'Records only while Cat Clusters is open: turn on "Start with the car"': 'Пишет, только пока Cat Clusters открыт: включите «Запускать вместе с машиной»',
    'No GPS from the car: recording without it': 'GPS от машины не приходит — пишу без него',
    // the view: sending (right)
    'SENDING': 'ОТПРАВКА',
    'Server': 'Сервер',
    'not set': 'не задан',
    'Parked only': 'Только на стоянке',
    'Type it once in Latin letters: only the site name, no passwords.': 'Наберите один раз латиницей — только имя сайта, без паролей.',
    // the title of the head unit's keyboard (22 characters show)
    'Server address': 'Адрес сервера',
    'Another address': 'Другой адрес',
    'Disconnect from the server': 'Отключить от сервера',
    'Disconnect from the server {0}?': 'Отключить от сервера {0}?',
    'The trips stay on the flash. To send again, set the server and confirm the code.': 'Поездки останутся на флеше. Чтобы снова отправлять, задайте сервер и подтвердите код.',
    'Disconnect': 'Отключить',
    'The iDrive keyboard did not open': 'Клавиатура iDrive не открылась',
    'Type the address in Latin letters': 'Наберите адрес латиницей',
    'This does not look like a site address': 'Это не похоже на адрес сайта',
    'The address needs https': 'Нужен адрес с https',
    // the upload's state (the uploader's up.state)
    'Sending is not available': 'Отправка недоступна',
    'No server set: the trips wait on the flash': 'Сервер не задан — поездки ждут на флеше',
    'No internet: sending when it comes': 'Нет интернета — отправлю, когда появится',
    'Hotspot not found: Store › Wi-Fi › Search': 'Хотспот не найден: Store › Wi-Fi › Поиск',
    'Internet is there, but not for Cat Clusters: update it in the Store': 'Интернет есть, но не для Cat Clusters — обновите его в Store',
    'Waiting for the exact time': 'Жду точное время',
    'Cannot find {0}': 'Не нахожу {0}',
    'The server\'s certificate did not fit': 'Сертификат сервера не подошёл',
    'The server did not accept the car': 'Сервер не принял машину',
    'No space on the server': 'На сервере нет места',
    'Waiting for approval on the server': 'Ждёт подтверждения на сервере',
    'Too many pairing requests on the server': 'На сервере слишком много запросов',
    'Sending… {0} of {1}': 'Отправляю… {0} из {1}',
    'Server error {0}: trying again later': 'Ошибка сервера {0} — повторю позже',
    'The server does not answer: trying again later': 'Сервер не отвечает — повторю позже',
    'All sent · {0}': 'Всё отправлено · {0}',
    'Nothing to send': 'Нечего отправлять',
    // pairing: the code the owner accepts on the server's page
    'CODE FOR THE SERVER': 'КОД ДЛЯ СЕРВЕРА',
    'Open {0} on your phone and press "Accept" next to this code': 'Откройте {0} на телефоне и нажмите «Принять» рядом с этим кодом',
    'Open {0} on your phone and press "Open pairing": the code shows here': 'Откройте {0} на телефоне и нажмите «Открыть сопряжение» — код появится здесь',
    'The code shows when iDrive has internet': 'Код появится, когда у iDrive будет интернет',
    'The server takes no new cars': 'Сервер не принимает новые машины',
    'Check the address: only the site name, e.g. rec.example.com': 'Проверьте адрес: только имя сайта, например rec.example.com',
    'Reject the extra ones on the server\'s "Cars and pairing" page': 'Отклоните лишние на странице «Машины и сопряжение»',
    // the buttons and the question
    'Send now': 'Отправить сейчас',
    'Connect again': 'Подключить заново',
    'Erase all': 'Стереть всё',
    'Erase all trips on the flash?': 'Стереть все поездки на флеше?',
    '{0} MB, {1}. What is already on the server stays there.': '{0} МБ, {1}. Что уже на сервере, там и останется.',
    'Erase': 'Стереть',

    /* ---- questions (3.6) ---- */
    'HUD is on': 'HUD включён',
    'On this version of Cluster renderer the cluster and HUD do not show together. Turn the HUD off to show {0}?': 'На этой версии Cluster renderer приборы и HUD не показываются вместе. Выключить HUD, чтобы показать {0}?',
    'Turn the HUD off': 'Выключить HUD',
    'Cluster theme is on': 'Тема приборов включена',
    'On this version of Cluster renderer the cluster and HUD do not show together. Turn the cluster theme off to show {0}?': 'На этой версии Cluster renderer приборы и HUD не показываются вместе. Выключить тему приборов, чтобы показать {0}?',
    'Turn the theme off': 'Выключить тему',
    'Put the sensors of {0} back as they were?': 'Вернуть датчики темы {0} как было?',
    'Put back': 'Вернуть',
    'Is this a BMW M135i (F40)?': 'Это BMW M135i (F40)?',
    'I will set a 50 L tank, the M135i badge, {0} Nm and {1} kW for the engine and a {2} rpm cut-off. Check the cut-off against the stock rev counter.': 'Поставлю бак 50 л, шильдик M135i, мотор {0} Н·м и {1} кВт и отсечку {2} об/мин. Сверьте отсечку со штатным тахометром.',
    'I will set a 50 L tank, the M135i badge and {0} Nm and {1} kW for the engine. The cut-off stays at {2} rpm: check it against the stock rev counter.': 'Поставлю бак 50 л, шильдик M135i и мотор {0} Н·м и {1} кВт. Отсечка остаётся {2} об/мин — сверьте её со штатным тахометром.',
    'Yes, set it': 'Да, подставить',

    /* ---- app.json's own option labels, where a picker on the page shows them (as the kit's ru catalog says, or
       the page's shorter words where ui_spec 3.5 has them) ---- */
    'Off (BMW\'s own cluster)': 'Выкл. (штатные приборы BMW)',
    'Off (BMW\'s own HUD)': 'Выкл. (штатный HUD BMW)',
    'Calibration grid': 'Калибровочная сетка',
    'Map calibration': 'Калибровка окна карты',
    'Window calibration': 'Калибровка окна HUD',
    'Auto (dimmer after sunset)': 'Авто (темнее после заката)',
    'Auto (Night after sunset)': 'Авто (после заката — ночные)',
    'Classic': 'Классические',
    'Night': 'Ночные',
    'Near turns': 'Только перед поворотом',
    'mph, °F, psi': 'mph, °F, psi',
    'km/h, °C, bar': 'км/ч, °C, бар',
    'Count in, by how fast the revs climb': 'Заранее, по росту оборотов',
    'Fixed rpm band, as before': 'Полосой по оборотам',
    'Holiday editions': 'Праздничное оформление',
    'Auto (until the car sends data)': 'Авто — пока машина не прислала данные',

    /* ---- units ---- */
    '{0} rpm': '{0} об/мин',
    'km/h': 'км/ч',
    'km': 'км',
    'mph': 'mph',
    'bar': 'бар',
    'kW': 'кВт',
    'hp': 'л. с.',
    'Nm': 'Н·м',
    'mi': 'миль',
    '{0} L': '{0} л',
    '{0} s': '{0} с',
    '{0} V': '{0} В',

    /* ---- sensor groups and sensors (3.9; shared/sensors.js) ---- */
    'Engine': 'Двигатель',
    'Temps': 'Температуры',
    'Chassis': 'Шасси',
    'Fuel': 'Топливо',
    'Tyres': 'Шины',
    'Drive': 'Езда',
    'Engine speed': 'Обороты двигателя',
    'Engine torque': 'Крутящий момент',
    'Torque, % of max': 'Момент, % от макс.',
    'Power, % of max': 'Мощность, % от макс.',
    'Intake air temperature': 'Температура воздуха на впуске',
    'Outside temperature': 'Температура снаружи',
    'Cornering g': 'Боковая перегрузка, g',
    'Braking / accel g': 'Разгон / торможение, g',
    'Fuel level': 'Топливо в баке',
    'Range': 'Запас хода',
    'Hybrid battery (plug-in hybrids)': 'Батарея гибрида (только PHEV)',
    'Tyre pressure, front left': 'Давление шины: передняя левая',
    'Tyre pressure, front right': 'Давление шины: передняя правая',
    'Tyre pressure, rear left': 'Давление шины: задняя левая',
    'Tyre pressure, rear right': 'Давление шины: задняя правая',
    'Tyre temperature, front left': 'Температура шины: передняя левая',
    'Tyre temperature, front right': 'Температура шины: передняя правая',
    'Tyre temperature, rear left': 'Температура шины: задняя левая',
    'Tyre temperature, rear right': 'Температура шины: задняя правая',
    'Shift point': 'Точка переключения',
    'Last shift': 'Последнее переключение',
    // 0.27.0: the car's own values read over diagnostics (F40 M135i: the Aisin gearbox, the xDrive clutch at the rear
    // axle, the engine unit, the brakes). The names fit a cell row (24 bold, 392 px; 20 at the least).
    'Gearbox oil temperature': 'Температура масла коробки',
    'Rear axle drive temperature (xDrive clutch)': 'Температура заднего редуктора',
    'Charge air temperature (after the intercooler)': 'Воздух после интеркулера',
    'Exhaust temperature after the catalyst (modelled)': 'Температура выхлопа (расчётная)',
    'Coolant at the radiator outlet': 'Охлаждающая жидкость после радиатора',
    'Engine oil pressure': 'Давление масла',
    'Engine oil level above minimum': 'Уровень масла над минимумом',
    'Battery voltage (12 V)': 'Напряжение бортсети (12 В)',
    'Boost target': 'Заданный наддув',
    'Ignition timing': 'Угол опережения зажигания',
    'Knock retard': 'Откат зажигания по детонации',
    'Allowed engine speed (from the engine)': 'Допустимые обороты (от мотора)',
    'Fuel rail pressure': 'Давление в топливной рампе',
    'Lambda (air-fuel ratio)': 'Лямбда (состав смеси)',
    'Brake pressure': 'Давление в тормозах',
    'Torque to the rear axle': 'Момент на заднюю ось',
    'xDrive clutch load': 'Нагрузка муфты xDrive',
    'xDrive split, rear share': 'Доля момента на заднюю ось',
};

// counts: 'one|other' (the English forms, with {0}) -> the Russian one|few|many
const RU_PLURAL = {
    '{0} cell|{0} cells': '{0} ячейка|{0} ячейки|{0} ячеек',
    '{0} trip|{0} trips': '{0} поездка|{0} поездки|{0} поездок',
};

/* ------------------------------------------------------------------------------------------------------------ */

const missed = new Set();
function fill(s, args) {
    if (!args.length || s.indexOf('{') < 0) return s;
    return s.replace(/\{(\d+)\}/g, (m, i) => (+i < args.length && args[+i] != null ? String(args[+i]) : m));
}

/** The text for the page's language; key is the English text (see the top). */
function L(key) {
    const args = Array.prototype.slice.call(arguments, 1);
    let s = key == null ? '' : String(key);
    if (lang() === 'ru') {
        if (has(RU, s)) s = RU[s];
        else if (s && /[A-Za-z]/.test(s) && !latinName(s) && missed.size < 500) missed.add(s);
    }
    return fill(s, args);
}

/** A count n with its word: N(3, '{0} cell', '{0} cells') -> '3 cells', and in Russian the form for 3. */
function N(n, one, other) {
    const key = one + '|' + other;
    if (lang() === 'ru' && has(RU_PLURAL, key)) {
        const forms = RU_PLURAL[key].split('|');
        const rule = i18n && i18n.PLURAL_RULES && i18n.PLURAL_RULES.ru;
        const a = Math.abs(Math.round(Number(n) || 0)), mod100 = a % 100, mod10 = a % 10;
        const i = rule ? rule(a) : (mod100 >= 11 && mod100 <= 14 ? 2 : mod10 === 1 ? 0 : mod10 >= 2 && mod10 <= 4 ? 1 : 2);
        return fill(forms[Math.min(i, forms.length - 1)], [n]);
    }
    if (lang() === 'ru' && missed.size < 500) missed.add(key);
    return fill(Number(n) === 1 ? one : other, [n]);
}

/** A decimal number: '1.2' / '1,2'. digits: places after the point (default 1). */
function num(v, digits) {
    const n = Number(v);
    if (!isFinite(n)) return String(v);
    const s = n.toFixed(digits == null ? 1 : digits);
    return lang() === 'ru' ? s.replace('.', ',') : s;
}

/** A whole number with its thousands: '7,000' / '7 000' (4 digits and more). */
function int(v) {
    const n = Math.round(Number(v));
    if (!isFinite(n)) return String(v);
    const sign = n < 0 ? '-' : '', d = String(Math.abs(n));
    if (d.length < 4) return sign + d;
    return sign + d.replace(/\B(?=(\d{3})+(?!\d))/g, lang() === 'ru' ? ' ' : ',');
}

/* ---- where a readout cell is (the layouts' slots[].where, 3.9: all 33 of them) ---- */
const WHERE = {
    right: 'справа', left: 'слева', top: 'вверху', bottom: 'внизу', middle: 'посередине', centre: 'в центре',
    next: 'рядом', second: 'вторая', third: 'третья',
    'top row': 'верхний ряд', 'second row': 'второй ряд', 'third row': 'третий ряд', 'bottom row': 'нижний ряд',
    'right box': 'правый блок', 'left box': 'левый блок',
    // Track's six cells (0.27.0): "right box, top left" ...
    'top left': 'вверху слева', 'top right': 'вверху справа', 'middle left': 'в середине слева',
    'middle right': 'в середине справа', 'bottom left': 'внизу слева', 'bottom right': 'внизу справа',
};
/**
 * "right, top (tall)": each part in Russian (RU words above); English as it is. An unknown word stays English.
 * short: for a narrow cell (Dyno's two columns, about 160 px at 20): shorter Russian rows, and no "(tall)".
 */
function where(s, short) {
    const str = s == null ? '' : String(s);
    if (lang() !== 'ru') return short ? str.replace(/\s*\(tall\)/g, '') : str;
    return str.split(',').map((part) => {
        let p = part.trim(), tall = '';
        const t = /^(.*?)\s*\(tall\)$/.exec(p);
        if (t) { p = t[1]; tall = short ? '' : ' (высокая)'; }
        const row = /^row (\d+)$/.exec(p);
        if (row) return 'ряд ' + row[1] + tall;
        if (short && has(WHERE_SHORT, p)) return WHERE_SHORT[p] + tall;
        if (!has(WHERE, p) && missed.size < 500) missed.add('where: ' + p);
        return (has(WHERE, p) ? WHERE[p] : p) + tall;
    }).join(', ');
}
const WHERE_SHORT = { 'top row': 'верх', 'second row': 'ряд 2', 'third row': 'ряд 3', 'bottom row': 'низ', middle: 'центр', centre: 'центр' };

/* ---- themes: names stay Latin; 'off' and 'same' are words; a description each (3.9) ---- */
const tgt = (target) => (target === 'hud' || target === 'HUD' ? 'hud' : 'cluster');
const NAMES = {
    cluster: {
        gt3: 'GT3', m: 'M', mview: 'M view', vector: 'Vector', sport: 'Sport', minimal: 'Minimal', track: 'Track',
        drag: 'Drag', rally: 'Rally', retro80s: 'Retro 80s', cruise: 'Cruise', dyno: 'Dyno', ribbon: 'Ribbon',
    },
    hud: {
        daily: 'Daily', sport: 'Sport', redline: 'Redline', minimal: 'Minimal', shiftonly: 'Shift only', boost: 'Boost',
        warmup: 'Warm-up', track: 'Track', cruise: 'Cruise', retro: 'Retro', mview: 'M view', vector: 'Vector',
    },
};
// English descriptions (the keys); Russian in RU below
const TAGS = {
    cluster: {
        off: 'as from the factory', gt3: 'race dash', m: 'M8 style', mview: 'M3 / M5 look', vector: 'music panel',
        sport: 'Live Cockpit look', minimal: 'just the speed', track: 'tyres and temperatures', drag: '0-60 timer',
        rally: 'rev arc and G-meter', retro80s: '80s digits', cruise: 'calm, trip', dyno: 'readouts as tiles',
        ribbon: 'calm, holidays',
    },
    hud: {
        off: 'as from the factory', daily: 'gear, clock, oil', sport: 'rev bar, temperatures, boost',
        redline: 'shift lights and shift score', minimal: 'round BMW speed', shiftonly: 'shift lights and gear',
        boost: 'boost and its peak', warmup: 'oil, coolant, intake', track: 'shift lights and G-meter',
        cruise: 'range and trip', retro: 'amber digits', mview: 'rev band and speed', vector: 'shift lights and music',
    },
};
Object.assign(RU, {
    'as from the factory': 'как с завода',
    'race dash': 'гоночная панель',
    'M8 style': 'в стиле M8',
    'M3 / M5 look': 'как в M3 / M5',
    'music panel': 'панель с музыкой',
    'Live Cockpit look': 'как Live Cockpit',
    'just the speed': 'только скорость',
    'tyres and temperatures': 'шины и температуры',
    '0-60 timer': 'таймер разгона',
    'rev arc and G-meter': 'дуга оборотов и G-метр',
    '80s digits': 'цифры 80-х',
    'calm, trip': 'спокойная, поездка',
    'readouts as tiles': 'датчики плитками',
    'calm, holidays': 'спокойная, праздники',
    'gear, clock, oil': 'передача, часы, масло',
    'rev bar, temperatures, boost': 'обороты полосой, температуры, наддув',
    'shift lights and shift score': 'лампы и оценка переключения',
    'round BMW speed': 'круглая скорость BMW',
    'shift lights and gear': 'лампы и передача',
    'boost and its peak': 'наддув и пик',
    'oil, coolant, intake': 'масло, охл. жидкость, впуск',
    'shift lights and G-meter': 'лампы и G-метр',
    'range and trip': 'запас хода и поездка',
    'amber digits': 'янтарные цифры',
    'rev band and speed': 'обороты полосой и скорость',
    'shift lights and music': 'лампы и музыка',
});
/** The theme's (layout's) name: 'off' -> the stock words, 'same' -> as in the normal mode, else its Latin name. */
function themeName(target, v, fallback) {
    const t = tgt(target);
    if (v === 'off') return L(t === 'hud' ? 'Stock BMW HUD' : 'Stock BMW cluster');
    if (v === 'same') return L('Same as the drive mode');
    return NAMES[t][v] || (fallback != null ? String(fallback) : String(v));
}
/** The theme's one-line description ('' for one it does not know: a layout of the data folder's own). */
function themeTag(target, v) {
    const tag = TAGS[tgt(target)][v];
    return tag ? L(tag) : '';
}

/* ---- sensors (shared/sensors.js names) and their groups ---- */
/** s: a sensor entry ({ id, name }) or its id or its English name. */
function sensorName(s) {
    if (s && typeof s === 'object') return L(s.name);
    let name = s;
    try {
        const one = require('./sensors').get(s);
        if (one) name = one.name;
    } catch (e) { /* no sensors.js beside: the name as given */ }
    return L(name);
}
// short names for a narrow cell (Dyno's two columns: about 160 px at 20 bold): [English, Russian]
const SENSOR_SHORT = {
    rpm: ['Revs', 'Обороты'], boost: ['Boost', 'Наддув'], torque: ['Torque', 'Момент'], power: ['Power', 'Мощность'],
    torquePct: ['Torque, %', 'Момент, %'], powerPct: ['Power, %', 'Мощность, %'], oil: ['Oil', 'Масло'],
    coolant: ['Coolant', 'Охл. жидкость'], intake: ['Intake air', 'Воздух на впуске'], ambient: ['Outside', 'Снаружи'],
    speed: ['Speed', 'Скорость'], gLat: ['Cornering g', 'Боковая, g'], gLong: ['Brake / accel g', 'Разгон/торм., g'],
    fuel: ['Fuel', 'Топливо'], range: ['Range', 'Запас хода'], hvSoc: ['Hybrid battery', 'Батарея'],
    tyrePFL: ['Pressure FL', 'Давление ПЛ'], tyrePFR: ['Pressure FR', 'Давление ПП'],
    tyrePRL: ['Pressure RL', 'Давление ЗЛ'], tyrePRR: ['Pressure RR', 'Давление ЗП'],
    tyreTFL: ['Tyre temp FL', 'Темп. шины ПЛ'], tyreTFR: ['Tyre temp FR', 'Темп. шины ПП'],
    tyreTRL: ['Tyre temp RL', 'Темп. шины ЗЛ'], tyreTRR: ['Tyre temp RR', 'Темп. шины ЗП'],
    shiftAt: ['Shift point', 'Точка перекл.'], lastShift: ['Last shift', 'Посл. перекл.'], time: ['Clock', 'Часы'],
    gearboxOil: ['Gearbox oil', 'Масло АКПП'], rearAxleTemp: ['Rear axle', 'Зад. редуктор'],
    chargeAirTemp: ['Charge air', 'Надд. воздух'], exhaustTemp: ['Exhaust', 'Выхлоп'], radiatorOutTemp: ['Radiator out', 'ОЖ после рад.'],
    oilPressure: ['Oil pressure', 'Давл. масла'], oilLevel: ['Oil level', 'Уровень масла'], batteryVoltage: ['Voltage', 'Напряжение'],
    boostTarget: ['Boost target', 'Наддув, цель'], ignitionTiming: ['Timing', 'УОЗ'], knockRetard: ['Knock retard', 'Откат УОЗ'],
    revLimit: ['Rev limit', 'Предел оборотов'], fuelRail: ['Rail pressure', 'Давл. в рампе'], lambda: ['Lambda', 'Лямбда'],
    brakePressure: ['Brake pressure', 'Тормоз, давл.'], rearTorque: ['Rear torque', 'Момент сзади'],
    xdriveClutchLoad: ['xDrive clutch', 'Муфта xDrive'], awdSplit: ['Rear share', 'Задняя ось, %'],
};
/** The sensor's short name for a narrow cell (sensorName() for one it does not know). */
function sensorShort(s) {
    const id = s && typeof s === 'object' ? s.id : s;
    const two = has(SENSOR_SHORT, id) ? SENSOR_SHORT[id] : null;
    if (!two) return sensorName(s);
    return lang() === 'ru' ? two[1] : two[0];
}
function catName(cat) { return L(cat); }

/* ---- the map in the theme (waze.js info().code, 3.9) ---- */
const WAZE = {
    off: 'off: the map shows in BMW\'s own map view',
    notRunning: 'Maps on cluster is not running',
    unsupported: 'this car is not supported',
    wazeOff: 'turned off in Maps on cluster',
    waitCluster: 'waiting for the cluster',
    update: 'update Maps on cluster and Cluster renderer',
    updateWaze: 'update Maps on cluster',
    busy: 'Maps on cluster\'s page is open, trying again',
    noLink: 'no link to Maps on cluster',
    moving: 'moving the map into the theme…',
    showing: 'showing',
    other: 'another app is showing the map',
    waitTheme: 'waiting for the theme',
    waitDraw: 'waiting for the theme',
    waiting: 'waiting for the map from the phone',
    waitMap: 'waiting for the map from the phone',
    streamLost: 'phone\'s map lost — reconnect the phone',
    frozen: 'picture frozen, waiting for the phone',
    error: 'error in Maps on cluster',
    noWindow: 'the {0} theme has no window for the map',
};
Object.assign(RU, {
    'off: the map shows in BMW\'s own map view': 'выключена: карта в штатном окне BMW',
    'Maps on cluster is not running': 'не запущены «Карты на приборах»',
    'this car is not supported': 'машина не поддерживается',
    'turned off in Maps on cluster': 'выключена в «Картах на приборах»',
    'waiting for the cluster': 'ждёт приборы',
    'update Maps on cluster and Cluster renderer': 'обновите «Карты на приборах» и Cluster renderer',
    'update Maps on cluster': 'обновите «Карты на приборах»',
    'Maps on cluster\'s page is open, trying again': 'открыта страница «Карт на приборах», пробую снова',
    'no link to Maps on cluster': 'нет связи с «Картами на приборах»',
    'moving the map into the theme…': 'переношу карту в тему…',
    'showing': 'показывается',
    'another app is showing the map': 'карту показывает другое приложение',
    'waiting for the theme': 'ждёт тему',
    'waiting for the map from the phone': 'ждёт карту с телефона',
    'phone\'s map lost — reconnect the phone': 'карта телефона потеряна — переподключите телефон',
    'picture frozen, waiting for the phone': 'картинка зависла, ждёт телефон',
    'error in Maps on cluster': 'ошибка в «Картах на приборах»',
    'the {0} theme has no window for the map': 'в теме {0} нет окна для карты',
});
/** The status under "Map in the theme"; theme: the theme's name for 'noWindow'. Unknown codes: waiting. */
function wazeText(code, theme) {
    return L(WAZE[code] || WAZE.waiting, theme);
}

/* ---- the BMW warnings demo's steps (alerts_demo.js ids), as More > Demo names them (never "Check Control") ---- */
const ALERT_STEPS = {
    carEarly: 'Car ahead: early warning',
    car: 'Car ahead: collision warning',
    person: 'Pedestrian ahead',
    animal: 'Animal on the right',
    cross: 'Cross traffic from the left',
    wheel: 'Take the wheel',
    evade: 'Evasive steering aid',
    takeover: 'Take over',
    ccAmber: 'An amber BMW message',
    ccRed: 'A red BMW message',
};
Object.assign(RU, {
    'Car ahead: early warning': 'Машина впереди: внимание',
    'Car ahead: collision warning': 'Машина впереди: опасность столкновения',
    'Pedestrian ahead': 'Пешеход впереди',
    'Animal on the right': 'Животное справа',
    'Cross traffic from the left': 'Поперечное движение слева',
    'Take the wheel': 'Возьмите руль',
    'Evasive steering aid': 'Помощь при уклонении',
    'Take over': 'Возьмите управление',
    'An amber BMW message': 'Жёлтое сообщение BMW',
    'A red BMW message': 'Красное сообщение BMW',
});
/** A step of the BMW warnings demo by its id (alerts_demo.js); unknown: ''. */
function alertStep(id) { return Object.prototype.hasOwnProperty.call(ALERT_STEPS, id) ? L(ALERT_STEPS[id]) : ''; }

/* ---- the clock's time zone (shared/tz.js names) ---- */
Object.assign(RU, {
    'Not set (UTC)': 'Не задан (UTC)',
    'US Eastern': 'США, восточное время',
    'US Central': 'США, центральное время',
    'US Mountain': 'США, горное время',
    'Arizona': 'Аризона',
    'US Pacific': 'США, тихоокеанское время',
    'Alaska': 'Аляска',
    'Hawaii': 'Гавайи',
    'Canada Atlantic': 'Канада, атлантическое время',
    'Mexico': 'Мексика',
    'UK, Ireland, Portugal': 'Великобритания, Ирландия, Португалия',
    'Central Europe': 'Центральная Европа',
    'Eastern Europe': 'Восточная Европа',
    'Moscow (UTC+3)': 'Москва (UTC+3)',
    'Kaliningrad (UTC+2)': 'Калининград (UTC+2)',
    'Samara (UTC+4)': 'Самара (UTC+4)',
    'Yekaterinburg (UTC+5)': 'Екатеринбург (UTC+5)',
    'Omsk (UTC+6)': 'Омск (UTC+6)',
    'Novosibirsk, Krasnoyarsk (UTC+7)': 'Новосибирск, Красноярск (UTC+7)',
    'Irkutsk (UTC+8)': 'Иркутск (UTC+8)',
    'Yakutsk (UTC+9)': 'Якутск (UTC+9)',
    'Vladivostok (UTC+10)': 'Владивосток (UTC+10)',
    'Magadan, Sakhalin (UTC+11)': 'Магадан, Сахалин (UTC+11)',
    'Kamchatka (UTC+12)': 'Камчатка (UTC+12)',
});
/** The zone as the page shows it ("UTC+5:30" stays). */
function zoneName(v) {
    let name;
    try { name = require('./tz').name(v); } catch (e) { name = String(v); }
    return /^UTC([+-]\d{1,2}(:\d\d)?)?$/.test(name) ? name : L(name);
}
/** The zone list for a picker: in Russian, the unit's own first, then Russia's zones (10014-10024), then the rest. */
function zoneOrder(values) {
    const list = (values || []).slice();
    if (lang() !== 'ru') return list;
    const ru = (v) => typeof v === 'number' && v >= 10014 && v <= 10024;
    const first = list.filter((v) => v === -9999), mid = list.filter(ru);
    return first.concat(mid, list.filter((v) => v !== -9999 && !ru(v)));
}

/* ---- why a HUD probe step did not run (cluster-render PROTOCOL.md "Probing the HUD's slots") ---- */
const PROBE_WHY = [
    [/its \d+ ms are over/, 'its time is over'],
    [/ended by the client/, 'stopped'],
    [/which is in use/, 'the cluster uses this scene now'],
    [/less than \d+ ms|still finding its slot|a probe of .* runs/, 'too soon, waiting'],
    [/disconnected|not connected|client is gone/, 'no link to Cluster renderer'],
    [/^no answer/, 'Cluster renderer did not answer'],
    [/heartbeat replies stop/, 'the cluster stopped answering'],
    [/pop-up/, 'a BMW message is on the HUD'],
    [/parked behind|not probed while it does/, 'BMW\'s own picture is there'],
    // "slot 0x373 shows 0x1000400 (stock)" as a step ends (0.28.0): right after our own release the slot table still
    // lists a picture there (on the F40 our own scene, taken for BMW's); a fixed cluster-render's "still shows 0x…
    // (hud's own, leaving) after 3000 ms": our own scene still there when the step's time ran out
    [/shows 0x[0-9a-f]+ \((stock|foreign|hud's own, leaving)\)/i, 'the place is still held by a picture'],
    [/denied/, 'skipped: it went wrong before'],
    [/target hud is not shown|no visible layer/, 'the HUD is not showing'],
    [/refused/, 'the car refused this place'],
    [/not shown|not enabled within|not rendered|disabled/, 'the car did not show it'],
    [/display service is not up/, 'the cluster is not up yet'],
    [/display service went away|display_gone/, 'the cluster restarted'],
    [/outside the HUD's slots|not in the latest slot table|not in scene_ids_allowed|are hud's own/, 'the car has no such place'],
    [/hud_probe is 0|iDrive 7's|no hud target|no HUD slots|off until cluster-render restarts|probe memory|takes slots over|in no HUD's slots/, 'experiments are off in Cluster renderer'],
];
Object.assign(RU, {
    'its time is over': 'время вышло',
    'stopped': 'остановлено',
    'too soon, waiting': 'рано, жду',
    'the cluster uses this scene now': 'эту сцену сейчас занимают приборы',
    'no link to Cluster renderer': 'нет связи с Cluster renderer',
    'Cluster renderer did not answer': 'Cluster renderer не ответил',
    'the cluster stopped answering': 'приборы перестали отвечать',
    'a BMW message is on the HUD': 'на HUD сообщение BMW',
    'BMW\'s own picture is there': 'там картинка BMW',
    'the place is still held by a picture': 'место ещё занято картинкой',
    'skipped: it went wrong before': 'пропущено: раньше был сбой',
    'the HUD is not showing': 'HUD сейчас не показывается',
    'the car refused this place': 'машина не приняла это место',
    'the car did not show it': 'машина её не показала',
    'the cluster is not up yet': 'приборы ещё не запустились',
    'the cluster restarted': 'приборы перезапустились',
    'the car has no such place': 'у машины нет такого места',
    'experiments are off in Cluster renderer': 'опыты выключены в Cluster renderer',
    'other reason': 'другая причина',
});
/** A few words for cluster-render's reason (an error event's text, a step's "reason"); unknown: 'other reason'. */
function probeWhy(reason) {
    const r = String(reason == null ? '' : reason);
    for (let i = 0; i < PROBE_WHY.length; i++) if (PROBE_WHY[i][0].test(r)) return L(PROBE_WHY[i][1]);
    return L('other reason');
}

/** A theme's own name (they stay Latin: "Track", "Retro 80s"): L() of one is no missing word. */
let latinNames = null;
function latinName(s) {
    if (!latinNames) {
        latinNames = new Set();
        Object.keys(NAMES).forEach((t) => Object.keys(NAMES[t]).forEach((k) => latinNames.add(NAMES[t][k])));
    }
    return latinNames.has(s);
}

/** The keys L(), N() and where() were asked for in Russian and could not find (most 500). */
function missing() { return Array.from(missed); }

module.exports = {
    L, N, lang, num, int, where, themeName, themeTag, sensorName, sensorShort, catName, wazeText, zoneName, zoneOrder,
    probeWhy, alertStep, missing, RU, RU_PLURAL, TAGS, NAMES, WAZE, WHERE, WHERE_SHORT, SENSOR_SHORT, ALERT_STEPS,
};
