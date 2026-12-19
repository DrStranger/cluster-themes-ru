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
 *   hudWhy(code, others), restartCode(code, n), mapWhy(why, n), mirrorWhy(code)   the Map section (0.32,
 *                          page_map.js): the HUD map's hud_why, a CarPlay restart's refusal, why a button waits, why
 *                          the copy of CarPlay's screen does not run
 *   alertStep(id)          a step of the BMW warnings demo (alerts_demo.js ids: carEarly, car, person, ...)
 *   (0.33.0)               the speed cameras' page words (page_cams.js; the country names: cams_countries.js)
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
    'Map at night': 'Карта ночью',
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

    /* ---- the status line (3.2) ---- */
    // 1. faults
    'Cluster renderer not found: install it from the Store and restart iDrive': 'Не найден Cluster renderer — поставьте его в Store и перезапустите iDrive',
    // 2. tasks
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
    'ball always': 'шар всегда',
    'no ball': 'без шара',
    'trail {0} s': 'след {0} с',
    'no trail': 'без следа',
    'tank {0} L': 'бак {0} л',

    /* ---- sub-pages, shared (3.5) ---- */
    'BMW lettering before the model': 'Буквы BMW перед моделью',

    /* P1 Themes by mode */
    'A theme of its own for each drive mode.': 'Своя тема для каждого режима езды.',
    'Change the theme with the drive mode': 'Менять тему с режимом езды',
    'The arrows on the main screen change the theme of the current mode. SPORT+ counts as SPORT; SPORT INDIVIDUAL shows SPORT\'s theme until it has its own.': 'Стрелки на главном экране меняют тему текущего режима. SPORT+ считается SPORT; SPORT INDIVIDUAL показывает тему SPORT, пока у него нет своей.',
    'The SPORT INDIVIDUAL cell appears once the car reports that mode.': 'Ячейка SPORT INDIVIDUAL появится, когда машина сообщит этот режим.',
    'Same as SPORT': 'Как в SPORT',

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
    'SHOWN ON THE CLUSTER': 'НА ПРИБОРАХ',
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
    'G-ball': 'Шар перегрузок',
    'SPORT and SPORT+': 'SPORT и SPORT+',
    'any SPORT': 'любой SPORT',
    'always': 'всегда',
    'never': 'никогда',
    'The car has not said its drive mode yet. If there is no ball in SPORT, pick "always".': 'Машина пока не сообщила режим езды. Если в SPORT шара нет, выберите «всегда».',
    'The car sends a drive mode we do not know. If there is no ball in SPORT, pick "always".': 'Машина присылает незнакомый режим езды. Если в SPORT шара нет, выберите «всегда».',
    '{0} now: the ball is in Track instead of music and the trip.': 'Сейчас {0}: шар в Track вместо музыки и поездки.',
    '{0} now: no ball, Track shows music or the trip. For the ball here too, pick "any SPORT".': 'Сейчас {0}: шара нет, в Track музыка или поездка. Чтобы шар был и здесь, выберите «любой SPORT».',
    '{0} now. The ball shows in Track in SPORT and SPORT+; if not, pick "always".': 'Сейчас {0}. Шар появится в Track в SPORT и SPORT+; если нет — выберите «всегда».',
    'ball in SPORT and SPORT+': 'шар в SPORT и SPORT+',
    'ball in any SPORT': 'шар в любом SPORT',
    '{0} now. The ball shows in Track in SPORT; if not, pick "always".': 'Сейчас {0}. Шар появится в Track в SPORT; если нет — выберите «всегда».',
    'The ball is in Track always, instead of music and the trip.': 'Шар в Track всегда, вместо музыки и поездки.',
    'Track as before: music or the trip.': 'Track как раньше: музыка или поездка.',
    'In {0} your theme is {1}: the ball is only in Track.': 'В {0} у вас тема {1}: шар есть только в Track.',
    'The ball is only in the Track theme. Now: {0}.': 'Шар есть только в теме Track. Сейчас: {0}.',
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
    'Units': 'Единицы',
    'km/h, °C, bar, kW': 'км/ч, °C, бар, кВт',
    'mph, °F, psi, hp': 'mph, °F, psi, л. с.',
    'Power': 'Мощность',
    '24-hour': '24-часовой',
    '12-hour': '12-часовой',
    // the time is the car's (0.30.0, shared/car_clock.js): a line only while it is not known, or the zone set by hand differs
    'Clock: waiting for the car': 'Часы: ждём машину',
    'Car clock {0} · take it': 'Часы машины {0} · взять их',
    'today': 'сегодня',
    'yesterday': 'вчера',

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

    /* the developer's words (0.36: «Разработчик», page_dev.js; the plain ones kept for any view) */
    'Stopped': 'Остановлено',
    'Previous': 'Предыдущий',
    'Next': 'Следующий',
    'Put the lever in P and stop': 'Поставьте рычаг в P и остановитесь',
    'Go on': 'Продолжить',
    // calibration and details
    'Calibration': 'Калибровка',
    'Grid on the cluster': 'Сетка на приборах',
    'Map window on the cluster': 'Окно карты на приборах',
    'Grid on the HUD': 'Сетка на HUD',
    'HUD window': 'Окно HUD',
    'Remove calibration': 'Убрать калибровку',
    // the developer details' two tabs (0.31.0); Signals: the signal probe's rows (sig_probe.js), the interfaces' names
    // stay Latin ({0}: FES, DSC, CDS2, Vehicle2, ACC)
    'General': 'Общее',
    'Signals': 'Сигналы',
    'Try again': 'Проверить снова',
    'Tried again at the next start': 'Проверю при следующем запуске',
    // «Что нового» 0.35 (page_news.js; the check itself is gone in 0.36)
    'a Bluetooth check for a live RaceBox': 'проверка Bluetooth для RaceBox вживую',
    'A Bluetooth check: could a RaceBox be shown live on the cluster one day': 'Проверка Bluetooth: можно ли будет показывать RaceBox на приборах вживую',
    'Answered: iDrive cannot; the check is gone in 0.36': 'Ответ получен: iDrive не сможет; в 0.36 проверки больше нет',
    'The signal probe did not start (see the log)': 'Проба сигналов не запустилась (см. журнал)',
    'Hung: engine values, navigation and warnings wait for a restart': 'Зависло: блоки мотора, навигация и предупреждения ждут перезапуска',
    'not in the car': 'нет в машине',
    'waiting': 'ждёт',
    'skipped: hung last time': 'пропущено: зависло в прошлый раз',
    'hung': 'зависло',
    'skipped': 'пропущено',
    'Drive mode ({0})': 'Режим ({0})',
    '{0} drive dynamics': '{0}: динамика',
    '{0} drive strategy': '{0}: стратегия',
    '{0} display': '{0}: дисплей',
    '{0} button': 'Кнопка {0}',
    'Gear program': 'Программа КПП',
    'Gearbox status': 'Состояние КПП',
    'Gear on BMW\'s HUD': 'Передача на HUD BMW',
    'Indicators (lamps)': 'Поворотники (лампы)',
    'Indicators 2': 'Поворотники 2',
    'Indicator stalk': 'Подрулевой переключатель',
    'Indicators ({0})': 'Поворотники ({0})',
    'Parking brake ({0})': 'Стояночный тормоз ({0})',
    'Cruise / {0}': 'Круиз / {0}',
    'Full load': 'Полный газ',
    'Speed rate': 'Скорость: частота',
    'Longitudinal g': 'Продольное g',
    'Lateral g': 'Боковое g',
    'Yaw rate': 'Рыскание',
    'Torque rate': 'Момент: частота',
    'Lanes': 'Полосы',
    'New interfaces': 'Новые интерфейсы',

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
        auto: 'cold oil, lights at full throttle, runs, tyres',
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
    'cold oil, lights at full throttle, runs, tyres': 'холодное масло, лампы при полном газе, разгон, шины',
});
/** The theme's (layout's) name: 'off' -> the stock words, 'same' -> as in the normal mode, else its Latin name. */
function themeName(target, v, fallback) {
    const t = tgt(target);
    if (v === 'off') return L(t === 'hud' ? 'Stock BMW HUD' : 'Stock BMW cluster');
    if (v === 'same') return L('Same as the drive mode');
    if (t === 'hud' && v === 'auto') return L('Auto');          // 0.34.0: the HUD's Auto layout, a word (as off), «Авто»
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
    notInstalled: 'Maps on cluster is not installed',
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
    streamLost: 'the phone\'s map is lost: reconnect the phone',
    frozen: 'picture frozen, waiting for the phone',
    error: 'error in Maps on cluster',
    noWindow: 'the {0} theme has no window for the map',
};
Object.assign(RU, {
    'off: the map shows in BMW\'s own map view': 'выключена: карта в штатном окне BMW',
    'Maps on cluster is not running': 'не запущены «Карты на приборах»',
    'Maps on cluster is not installed': 'не установлены «Карты на приборах»',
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
    'the phone\'s map is lost: reconnect the phone': 'пропала карта телефона: переподключите телефон',
    'picture frozen, waiting for the phone': 'картинка зависла, ждёт телефон',
    'error in Maps on cluster': 'ошибка в «Картах на приборах»',
    'the {0} theme has no window for the map': 'в теме {0} нет окна для карты',
});
/** The status under "Map in the theme"; theme: the theme's name for 'noWindow'. Unknown codes: waiting. */
function wazeText(code, theme) {
    return L(WAZE[code] || WAZE.waiting, theme);
}

/* ---- the Map section (0.32, page_map.js and woc_ctl.js): Maps on cluster's map, our own words throughout ---- */
// the HUD map's hud_why (the render's status) said in a few words; 'shared' takes the other apps' names ({0})
const HUD_WHY = {
    '': 'shown',
    shared: 'shown, with {0}',
    off: 'not shown on the HUD',
    disabled: 'disabled in Cluster renderer',
    no_renderer: 'Cluster renderer is not answering',
    refused: 'Cluster renderer refused the layer',
    no_phone_stream: 'the phone sends no map',
    stream_lost: 'the phone\'s map is lost',
    no_picture: 'waiting for a picture',
    blank: 'the picture is blank',
    frozen: 'the picture froze',
    host_hidden: 'the map window is hidden',
    slot_stock: 'BMW has it now',
    slot_foreign: 'another app has it',
    under_alert: 'under a BMW warning',
    waiting: 'waiting its turn',
    stalled: 'the stream stalled',
    // 0.34: Maps on cluster 0.19 with its HUD map only for routes (hud_map_when route): none on the HUD, no fault
    no_route: 'no route, the map comes with one',
    route_wait: 'checking for a route (a minute at most)',
    route_soon: 'a route runs, the map is coming',
};
// a CarPlay restart's refusal or failure (patchd's code), the owner's words; its own reason goes under them
const RESTART_CODE = {
    confirm: 'confirmation needed',
    lever: 'put the lever in P',
    moving: 'the car is moving',
    call: 'a call is on',
    busy: 'Maps on cluster is busy, try later',
    unsupported: 'this iDrive is not supported',
    pending: 'restart iDrive first',
    limit: 'allowed again in {0} s',
    'boot-limit': 'no more until iDrive restarts',
    blocked: 'CarPlay cannot restart on its own here: iDrive has to restart',
    'not-patched': 'the map is not on: press Turn the map on',
    'not-armed': 'after a restart the map would be gone: restart iDrive',
    lock: 'an install or a recovery is under way, try in a minute',
    record: 'it did not work, try later',
    error: 'CarPlay did not restart: switch the car off and on',
    stock: 'CarPlay came back without the map: restart iDrive',
};
// why a button of the section can't be pressed now (woc_ctl.js can().why)
const MAP_WHY = {
    noLink: 'no link to Maps on cluster',
    old: 'needs a newer Maps on cluster',
    impossible: 'not until iDrive restarts',
    unknown: 'still checking whether it can here',
    busy: 'Maps on cluster is busy',
    pending: 'waits for an iDrive restart',
    notPatched: 'the map is not on: press Turn the map on',
    // «стоим» (woc_ctl.js parked()): each reason its own words
    noSpeed: 'no speed from the car',
    hold: 'standing, {0} s more',
    notP: 'the lever is not in P',
    moving: 'the car is moving',
    demo: 'a demo is on',
    wait: 'allowed again in {0} s',
    waitMin: 'allowed again in {0} min',
    limit: 'no more until iDrive restarts',
    conflict: 'Maps on cluster cannot put the map on this car',
};
// the copy of CarPlay's screen: why it does not run (the render's mirror_why)
const MIRROR_WHY = {
    other: 'CarPlay is not on the screen',
    unknown: 'what is on the screen is not known',
    not_hosted: 'the map is not in the theme',
    cluster_off: 'the cluster map is off',
    no_grabber: 'nothing to take the picture with',
    no_access: 'the screen cannot be captured',
    no_wayland: 'the screen cannot be captured',
    exited: 'the picture taking stopped',
    no_frames: 'no pictures come',
    decoder: 'the picture cannot be read',
    blank: 'the picture is blank',
    crash: 'the picture taking crashed',
    too_many: 'the picture taking crashed too often',
    resources: 'out of resources',
};
Object.assign(RU, {
    'Map': 'Карта',
    'Map › More': 'Карта › Ещё',
    'Where Maps on cluster shows the phone\'s map.': 'Где «Карты на приборах» показывают карту телефона.',
    'CarPlay and the map\'s patch.': 'CarPlay и патч карты.',
    // the card on the main screen (C.6.1)
    'not installed: Maps on cluster is in the Store': 'не установлена: «Карты на приборах» в Store',
    'not running': 'не запущена',
    'not supported on this car': 'эта машина не поддерживается',
    'restart iDrive to complete the change': 'перезапустите iDrive, чтобы закончить',
    'the map needs turning on': 'нужно включить карту',
    'the map needs an update': 'нужно обновить карту',
    'the map is built into the cluster already': 'карта уже встроена в приборку',
    'turned off': 'выключена',
    'the phone\'s map is lost: press Restore the HUD map or reconnect the phone': 'пропала карта телефона: «Вернуть карту на HUD» или переподключите телефон',
    'the phone\'s map is lost: press Restore the map or reconnect the phone': 'пропала карта телефона: «Вернуть карту» или переподключите телефон',
    'the picture froze: reconnect the phone': 'картинка застыла: переподключите телефон',
    'in the {0} theme': 'в теме {0}',
    'a copy of CarPlay in the {0} theme': 'копия CarPlay в теме {0}',
    'on BMW\'s cluster': 'на приборке BMW',
    'on the HUD': 'на HUD',
    '{0} and on the HUD': '{0} и на HUD',
    '{0} · on the HUD: {1}': '{0} · на HUD: {1}',
    'no map from the phone: start the navigation in CarPlay': 'нет карты от телефона: включите навигацию в CarPlay',
    // the view (C.6.2)
    'Restore the HUD map': 'Вернуть карту на HUD',
    'Restore the map': 'Вернуть карту',
    'Update Maps on cluster or reconnect the phone': 'Обновите «Карты на приборах» или переподключите телефон',
    'Show on': 'Показывать на',
    // 0.34 «Карта на HUD» (Maps on cluster 0.19), the HUD's Auto layout, the HUD engine stepping aside for the map
    'Map on the HUD': 'Карта на HUD',
    'Only with a route': 'Только с маршрутом',
    'Without a route: BMW\'s own HUD': 'Без маршрута — штатный HUD BMW',
    'Without a route: BMW\'s HUD, no cameras': 'Без маршрута — штатный HUD, без камер',
    'Without a route: no cameras on the HUD': 'Без маршрута камер на HUD нет',
    'Without a route: as in Themes by mode': 'Без маршрута — как в «Темах по режимам»',
    'Without a route: the Auto layout': 'Без маршрута — раскладка «Авто»',
    'Without a route: the {0} layout': 'Без маршрута — раскладка {0}',
    'Use Auto': 'Поставить «Авто»',
    'on the HUD: {0}': 'на HUD: {0}',
    'No route now: the map comes back with one': 'Маршрута нет: карта вернётся с маршрутом',
    'The map has the HUD now: a route runs': 'Сейчас на HUD карта: идёт маршрут',
    'the map': 'карта',
    'Auto': 'Авто',
    'no route, the map comes with one': 'нет маршрута, карта будет с маршрутом',
    'checking for a route (a minute at most)': 'проверяем, есть ли маршрут (до минуты)',
    'a route runs, the map is coming': 'маршрут есть, карта сейчас будет',
    'the cluster': 'Приборке',
    'the cluster and HUD': 'Приборке и HUD',
    'nowhere': 'Нигде',
    'In the theme\'s window': 'В окне темы',
    'The phone\'s map': 'Карта телефона',
    'A copy of CarPlay': 'Копия CarPlay',
    'Hide BMW\'s turn arrow': 'Прятать стрелку BMW',
    'Turn the map on': 'Включить карту',
    'Update the map': 'Обновить карту',
    'Restart iDrive': 'Перезапустить iDrive',
    'Maps on cluster is open there: close it to change things here': 'Открыты «Карты на приборах»: закройте их, чтобы менять здесь',
    'Drivers\' own settings are on in Maps on cluster: change things there': 'Свои настройки водителей включены в «Картах на приборах»: меняйте там',
    'connecting…': 'подключаюсь…',
    'Copy': 'Копия',
    'HUD: {0}': 'HUD: {0}',
    'Size {0}': 'Размер {0}',
    'standard (57 %)': 'стандартный (57 %)',
    'Position': 'Положение',
    'Manoeuvre arrow on the HUD': 'Стрелка манёвра на HUD',
    'Over BMW\'s windows': 'Поверх окон BMW',
    'Copy: running, {0} fps': 'Копия: идёт, {0} к/с',
    'Copy: waiting for CarPlay on the screen': 'Копия: ждёт CarPlay на экране',
    'Copy: not working: {0}': 'Копия: не работает: {0}',
    'Crop': 'Обрезка',
    'Only the map (auto)': 'Только карта (авто)',
    'With Google\'s cards': 'С карточками Google',
    'The whole screen': 'Весь экран',
    'Larger': 'Крупнее',
    'Smaller': 'Мельче',
    'Zoom {0}, shift {1}, {2}': 'Масштаб {0}, сдвиг {1}, {2}',
    'Frames a second': 'Кадров в секунду',
    // Map > More (C.6.3)
    'CarPlay: {0}': 'CarPlay: {0}',
    'the map is on': 'карта включена',
    'the map is off': 'карта не включена',
    'the map is out of date': 'карта устарела',
    'state not known': 'состояние неизвестно',
    'an error': 'ошибка',
    'an operation is running': 'идёт операция',
    'no link': 'нет связи',
    'CarPlay Wi-Fi: {0} GHz': 'Wi-Fi CarPlay: {0} ГГц',
    'At 2.4 GHz the phone\'s picture may stutter: 5 GHz is better if the phone and the car can.': 'На 2,4 ГГц картинка с телефона может дёргаться: лучше 5 ГГц, если телефон и машина могут.',
    'CarPlay restart: possible, {0} left': 'Перезапуск CarPlay: можно, осталось {0}',
    'CarPlay restart: not until iDrive restarts': 'Перезапуск CarPlay: до перезапуска iDrive нельзя',
    'CarPlay restart: {0}': 'Перезапуск CarPlay: {0}',
    'Restart CarPlay': 'Перезапустить CarPlay',
    'Turn the map off': 'Выключить карту',
    'Read the state again': 'Обновить состояние',
    'Android Auto, drivers\' own settings and the logs are in Maps on cluster.': 'Android Auto, свои настройки водителей и журналы — в «Картах на приборах».',
    // the questions (C.6.4)
    'Restart CarPlay?': 'Перезапустить CarPlay?',
    'The CarPlay screen goes dark for 15-20 seconds; the phone connects again by itself.': 'Экран CarPlay погаснет на 15-20 секунд, телефон подключится сам.',
    'A call through CarPlay may leave the car\'s speakers or drop.': 'Если идёт звонок через CarPlay, звук уйдёт из машины или звонок прервётся.',
    'Parked only, lever in P.': 'Только на стоянке, рычаг в P.',
    'Restart': 'Перезапустить',
    'Restart iDrive?': 'Перезапустить iDrive?',
    'The screen goes dark for about a minute.': 'Экран погаснет примерно на минуту.',
    'Parked only.': 'Только на стоянке.',
    'Turn the map on the cluster off?': 'Выключить карту на приборах?',
    'CarPlay stops giving the map until you press Turn the map on.': 'CarPlay перестанет отдавать карту, пока вы не нажмёте «Включить карту».',
    'Turn off': 'Выключить',
    'Turn the map on again?': 'Включить карту снова?',
    'Turn the map on?': 'Включить карту?',
    'Update the map?': 'Обновить карту?',
    'CarPlay restarts at once where it can: its screen goes dark for 15-20 seconds, the phone connects again by itself.': 'CarPlay сразу перезапустится, где это можно: экран погаснет на 15-20 секунд, телефон подключится сам.',
    'iDrive restarted with this patch and took it off by itself.': 'iDrive перезапускался с этим патчем, и он был снят сам.',
    'Turn on': 'Включить',
    // answers (C.8)
    'Asking…': 'Спрашиваю…',
    'Restarting CarPlay…': 'Перезапускаю CarPlay…',
    'CarPlay restarted, waiting for the map…': 'CarPlay перезапущен, ждём карту…',
    'The map is back': 'Карта вернулась',
    'The map did not come back: switch the car off and on': 'Карта не вернулась: выключите и включите машину',
    'no answer from Maps on cluster': 'нет ответа от «Карт на приборах»',
    'Maps on cluster did not save it': '«Карты на приборах» не сохранили это',
    'Maps on cluster said no': '«Карты на приборах» отказали',
    'Restarting iDrive…': 'Перезапускаю iDrive…',
    'Turning the map on…': 'Включаю карту…',
    'Turning the map off…': 'Выключаю карту…',
    'An operation is running…': 'Идёт операция…',
    // HUD_WHY, RESTART_CODE, MAP_WHY, MIRROR_WHY
    'shown': 'показана',
    'shown, with {0}': 'показана вместе с {0}',
    'not shown on the HUD': 'на HUD не показывается',
    'disabled in Cluster renderer': 'отключён в Cluster renderer',
    'Cluster renderer refused the layer': 'Cluster renderer не дал слой',
    'the phone sends no map': 'телефон не шлёт карту',
    'the phone\'s map is lost': 'пропала карта телефона',
    'waiting for a picture': 'ждём первую картинку',
    'the picture is blank': 'картинка пустая',
    'the picture froze': 'картинка застыла',
    'the map window is hidden': 'окно карты скрыто',
    'BMW has it now': 'сейчас у BMW',
    'another app has it': 'у другого приложения',
    'under a BMW warning': 'под предупреждением BMW',
    'waiting its turn': 'ждёт очереди',
    'the stream stalled': 'поток встал',
    'confirmation needed': 'нужно подтверждение',
    'put the lever in P': 'поставьте рычаг в P',
    'the car is moving': 'машина едет',
    'a call is on': 'идёт звонок',
    'Maps on cluster is busy, try later': '«Карты на приборах» заняты, попробуйте позже',
    'this iDrive is not supported': 'этот iDrive не поддерживается',
    'restart iDrive first': 'сначала перезапустите iDrive',
    'allowed again in {0} s': 'можно снова через {0} с',
    'no more until iDrive restarts': 'больше нельзя до перезапуска iDrive',
    'CarPlay cannot restart on its own here: iDrive has to restart': 'здесь CarPlay отдельно не перезапустить: нужен перезапуск iDrive',
    'the map is not on: press Turn the map on': 'карта не включена: нажмите «Включить карту»',
    'after a restart the map would be gone: restart iDrive': 'после перезапуска карты не будет: перезапустите iDrive',
    'an install or a recovery is under way, try in a minute': 'идёт установка или восстановление, попробуйте через минуту',
    'it did not work, try later': 'не получилось, попробуйте позже',
    'CarPlay did not restart: switch the car off and on': 'CarPlay не перезапустился: выключите и включите машину',
    'CarPlay came back without the map: restart iDrive': 'CarPlay поднялся без карты: перезапустите iDrive',
    'needs a newer Maps on cluster': 'нужна новая версия «Карт на приборах»',
    'still checking whether it can here': 'ещё проверяю, можно ли здесь',
    'Maps on cluster is busy': '«Карты на приборах» заняты',
    'waits for an iDrive restart': 'ждёт перезапуска iDrive',
    'not until iDrive restarts': 'до перезапуска iDrive нельзя',
    'no speed from the car': 'нет скорости машины',
    'standing, {0} s more': 'стоим, ещё {0} с',
    'the lever is not in P': 'рычаг не в P',
    'a demo is on': 'идёт демо',
    'allowed again in {0} min': 'можно снова через {0} мин',
    'Maps on cluster cannot put the map on this car': '«Карты на приборах» не ставят карту на этой машине',
    'CarPlay is not on the screen': 'на экране не CarPlay',
    'what is on the screen is not known': 'неясно, что на экране',
    'the map is not in the theme': 'карта не в теме',
    'the cluster map is off': 'карта на приборке выключена',
    'nothing to take the picture with': 'нечем снимать экран',
    'the screen cannot be captured': 'экран закрыт для съёмки',
    'the picture taking stopped': 'съёмка экрана остановилась',
    'no pictures come': 'кадры не приходят',
    'the picture cannot be read': 'кадры не читаются',
    'the picture taking crashed': 'съёмка экрана упала',
    'the picture taking crashed too often': 'съёмка экрана падала слишком часто',
    'out of resources': 'мало ресурсов',
});
// What's new (page_news.js, 0.34): the main screen's line, More's button, the view; the notes of each version
Object.assign(RU, {
    'What\'s new': 'Что нового',
    'Updated to {0} · What\'s new': 'Обновлено до {0} · Что нового',
    'Installed: {0}. This page is always in {1}.': 'Установлена {0}. Эта страница всегда в {1}.',
    'WHAT TO DO': 'ЧТО ДЕЛАТЬ',
    'Nothing to do: just drive.': 'Ничего делать не нужно — просто ездите.',
    // 0.36 (the notes for the driver only)
    'no G-ball in SPORT INDIVIDUAL, cameras after pairing': 'без шара в SPORT INDIVIDUAL, камеры после привязки',
    'Track: the G-ball only in SPORT and SPORT+; in SPORT INDIVIDUAL the music or the trip': 'Track: шар перегрузок только в SPORT и SPORT+, в SPORT INDIVIDUAL — музыка или поездка',
    'A theme of its own for SPORT INDIVIDUAL: {0} (the cell shows once the car has reported that mode)': 'Своя тема для SPORT INDIVIDUAL: {0} (ячейка появится, когда машина сообщит этот режим)',
    'Speed cameras only from your own server, once it has accepted the car': 'Камеры скорости — только с вашего сервера, когда он принял машину',
    'In {0} it should say paired; no server, no cameras': 'В {0} должно быть «привязан»; без сервера камер нет',
    'With a route, a camera on the road you are leaving at the next turn is not shown': 'С маршрутом камера на дороге, с которой вы сворачиваете, не показывается',
    'Google or Apple Maps over CarPlay, or BMW\'s navigation, with Maps on cluster': 'Навигация Google или Apple через CarPlay или BMW, с «Картами на приборах»',
    'Everything for the map in one place: update Maps on cluster, save its logs, the turn card': 'Всё для карты в одном месте: обновить «Карты на приборах», сохранить журналы, карточка поворота',
    '{0}; the update and the logs: {1}': '{0}; обновление и журналы — {1}',
    'Instead of Checks: About, with the versions, faults, the log and all settings': 'Вместо «Проверок» — «О приложении»: версии, сбои, журнал и все настройки',
    'Check that {0} says paired: without it there are no cameras': 'Проверьте, что в {0} написано «привязан»: без этого камер нет',
    'Had picked always or never for the G-ball? Pick it again: {0}': 'Выбирали для шара «всегда» или «никогда» — выберите снова: {0}',
    // 0.34
    'G-ball in SPORT, the {0} HUD layout': 'шар перегрузок в SPORT, раскладка HUD «{0}»',
    'A G-ball in Track: in SPORT it takes the place of the music or the trip': 'Шар перегрузок в Track: в SPORT встаёт сам вместо музыки или поездки',
    'No ball in SPORT? Pick always: {0}': 'Нет шара в SPORT — выберите «всегда»: {0}',
    'On the ball: a trail, this drive\'s peaks and the last corner\'s g': 'На шаре след, пики этой поездки и перегрузка последнего поворота',
    'The cluster, Track theme, bottom left': 'Приборы, тема Track, внизу слева',
    'A new HUD layout, {0}: oil while cold, lights and gear at full throttle, the run result, tyre pressure': 'Новая раскладка HUD «{0}»: масло на холодном, лампы и передача при полном газе, итог разгона, давление шин',
    'On the main screen: the HUD card, its arrows or its picture': 'На главном экране: карточка HUD, стрелки или картинка',
    'The HUD map can show only while a route runs (by default {0}, as before)': 'Карту на HUD можно показывать только с маршрутом (по умолчанию {0}, как раньше)',
    '{0} · needs Maps on cluster {1}': '{0} · нужны «Карты на приборах» {1}',
    'This page: what\'s new after every update': 'Эта страница: что нового после каждого обновления',
    // 0.31
    '0-100 and 80-120 by themselves': 'разгоны 0-100 и 80-120 сами',
    '0-100 and 80-120 are timed by themselves on every drive, no buttons': 'Разгоны 0-100 и 80-120 меряются сами в каждой поездке, без кнопок',
    'On the cluster: a card for 6 seconds after the run': 'На приборах: карточка на 6 секунд после разгона',
    'The card has the time and the best for the mode: SPORT, COMFORT, ECO PRO': 'В карточке время и рекорд для режима: SPORT, COMFORT, ECO PRO',
    'Shown while this is on: {0}': 'Видна, если включено: {0}',
    'A signal probe: what the car really sends (for the developer)': 'Проба сигналов: что на самом деле шлёт машина (для разработчика)',
    'The settings are not lost when a write is cut short': 'Настройки не сбрасываются, если запись файла оборвалась',
    'By itself: a spare copy is kept': 'Само: хранится запасная копия',
    'Nothing to do: the runs are timed by themselves.': 'Ничего делать не нужно: разгоны меряются сами.',
});
/** The HUD map's hud_why in words (others: the other apps on the HUD, for 'shared'); an unknown code as it is. */
function hudWhy(code, others) {
    const c = code == null ? '' : String(code);
    return Object.prototype.hasOwnProperty.call(HUD_WHY, c) ? L(HUD_WHY[c], others || '') : c;
}
/** A CarPlay restart's code in words ('limit': n seconds); an unknown code: null (the page shows patchd's reason). */
function restartCode(code, n) {
    return Object.prototype.hasOwnProperty.call(RESTART_CODE, code) ? L(RESTART_CODE[code], n == null ? '' : n) : null;
}
/** Why a button of the Map section can't be pressed (woc_ctl.js can().why; n: seconds or minutes), or ''. */
function mapWhy(why, n) {
    return why && Object.prototype.hasOwnProperty.call(MAP_WHY, why) ? L(MAP_WHY[why], n == null ? '' : n) : '';
}
/** Why the copy of CarPlay's screen does not run; an unknown code as it is. */
function mirrorWhy(code) {
    const c = code == null ? '' : String(code);
    return Object.prototype.hasOwnProperty.call(MIRROR_WHY, c) ? L(MIRROR_WHY[c]) : c;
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

/* ---- the speed cameras (0.33.0, page_cams.js: the card, «Камеры», «Камеры: страны»; the words of the cluster's box,
   the map head and the HUD live in cams_show.js, drawn in the themes' fonts) ---- */
Object.assign(RU, {
    // the card on the main screen (the first that applies)
    'Cameras': 'Камеры',
    'failed to start': 'не запустились',
    'switched off': 'выключены',
    'no camera base': 'нет базы камер',
    'loading the base…': 'загружаю базу…',
    'no position from the car': 'нет позиции от машины',
    'on · nowhere to show on the HUD': 'вкл. · на HUD негде показать',
    'waiting for the car\'s position': 'ждём позицию от машины',
    'on · only Serbia and neighbours': 'вкл. · только Сербия и соседи',
    'on · base not updated since {0}': 'вкл. · база не обновлялась с {0}',
    'on · base of {0}': 'вкл. · база от {0}',
    // the view «Камеры»: the left column
    'Speed cameras': 'Камеры',
    'Warnings from the database of camera places. Sections: average speed; mobile: spots where they are often set up.': 'Предупреждения по базе мест камер. Участки — средняя скорость, мобильные — места, где их часто ставят.',
    'The cameras did not start': 'Камеры не запустились',
    'Switched off': 'Выключены',
    'Turn on to be warned of cameras ahead.': 'Включите, чтобы предупреждать о камерах впереди.',
    'No camera base': 'Нет базы камер',
    'The server has not sent a base yet.': 'Сервер ещё не прислал базу.',
    'Pair the server: More › Recorder › Server.': 'Подключите сервер: «Ещё › Самописец › Сервер».',
    'Loading the base…': 'Загружаю базу…',
    'It takes a few seconds.': 'Это несколько секунд.',
    'No position from the car': 'Нет позиции от машины',
    'No warnings without coordinates.': 'Без координат предупреждений не будет.',
    'On, but nowhere on the HUD': 'Вкл., но на HUD негде показать',
    'Waiting for the car\'s position': 'Ждём позицию от машины',
    'It comes on the move.': 'Появится в пути.',
    'Warning on': 'Предупреждаю',
    'on the cluster only': 'только на приборке',
    'on the HUD only': 'только на HUD',
    'on the cluster and the HUD': 'на приборке и на HUD',
    'Warn of speed cameras': 'Предупреждать о камерах',
    'Warn from': 'Предупреждать за',
    'by speed': 'по скорости',
    'By speed: 15 s, at least 300 m': 'По скорости: 15 с, не ближе 300 м',
    '{0} m': '{0} м',
    'Red when over by': 'Красный при превышении на',
    'Red when faster than the limit by': 'Красный, если быстрее лимита на',
    '{0} km/h': '{0} км/ч',
    'WHICH': 'КАКИЕ',
    'Fixed and zones': 'Обычные и зоны',
    'Red light': 'Светофоры',
    'Sections': 'Участки',
    'Mobile': 'Мобильные',
    'Show on the cluster': 'Показать на приборке',
    'Stop the show': 'Остановить показ',
    'Step {0} of {1}: {2}': 'Шаг {0} из {1}: {2}',
    'under the limit': 'ниже лимита',
    'over the limit': 'быстрее лимита',
    'well over': 'намного быстрее',
    'average speed': 'средняя скорость',
    'red light': 'светофор',
    'cameras are off': 'камеры выключены',
    'not on the cluster: Show on is HUD': 'на приборке не показываю: «Показывать на» — HUD',
    'Stopped: the cameras went off': 'Показ остановлен: камеры выключены',
    'Stopped: the cameras are not shown on the cluster': 'Показ остановлен: камеры не показываются на приборке',
    // the right column: the position
    'Position from the car: yes': 'Позиция от машины: есть',
    'Position from the car: none': 'Позиция от машины: нет',
    'Position from the car: waiting': 'Позиция от машины: ждём',
    'Position from the car: lost': 'Позиция от машины: пропала',
    'Position from the car: not asked': 'Позиция от машины: не спрашиваю',
    'from navigation, once a second': 'из навигации, раз в секунду',
    'from GPS, once a second': 'из GPS, раз в секунду',
    'connecting to the car…': 'подключаюсь к машине…',
    'the car has sent no coordinates yet; they come on the move': 'машина ещё не прислала координаты; появятся в пути',
    'standing: coordinates came on the move': 'стоим — координаты приходили в пути',
    'no coordinates for {0}: a tunnel or interference': 'нет координат {0}: туннель или помехи',
    '{0} min': '{0} мин',
    'the car sends no coordinates: no warnings without them': 'машина не присылает координаты — предупреждений не будет',
    'the car gives apps no coordinates: no warnings': 'машина не даёт координаты приложениям — предупреждений не будет',
    'the watch hung: restart iDrive (hold the volume button for about 30 s)': 'подписка зависла — перезапустите iDrive: кнопку громкости держать около 30 с',
    'through the trip recorder\'s watch': 'через подписку самописца',
    'it hung last time; try it parked': 'подписка зависла в прошлый раз; проверять — стоя',
    // the base and its update
    'Base: from your server, {0}': 'База: с вашего сервера от {0}',
    'Base: built in, OpenStreetMap of {0}': 'База: встроенная, OpenStreetMap на {0}',
    'Base: loading…': 'База: загружаю…',
    'No base': 'Базы нет',
    ', old': ', старая',
    '{0} · {1}': '{0} {1}',
    'Serbia and neighbours; the rest of Europe comes from your server.': 'Сербия и соседи; остальная Европа — с вашего сервера.',
    ' · no server: More › Recorder › Server': ' · сервер не задан: «Ещё › Самописец › Сервер»',
    ' · the server has not accepted the car yet: More › Recorder': ' · сервер ещё не принял машину: «Ещё › Самописец»',
    ' · downloading a new base…': ' · загружаю новую базу…',
    ' · no base on the server yet, checking in an hour': ' · на сервере базы ещё нет, проверю через час',
    ' · cameras are off on the server': ' · на сервере камеры выключены',
    ' · the server has no cameras: update it': ' · сервер без камер: обновите его',
    ' · the server has no set for the car': ' · на сервере нет нужного набора',
    ' · the server\'s base is over 2 MB: not taken': ' · база с сервера больше 2 МБ — не беру',
    ' · the base came broken, trying again in an hour': ' · база пришла с ошибкой, повторю через час',
    ' · cannot read the server\'s base: update Cat Clusters': ' · база с сервера не читается: обновите Cat Clusters',
    ' · cannot save the base: no space': ' · не могу сохранить базу: нет места',
    ' · not enough memory for the new base: the old one works': ' · новой базе не хватит памяти — работаю на прежней',
    ' · the last load of the base broke off: waiting for a new one': ' · прошлая загрузка базы оборвалась — жду новую с сервера',
    ' · no internet: updating when it comes': ' · нет интернета — обновлю, когда появится',
    ' · hotspot not found: Store › Wi-Fi › Search': ' · хотспот не найден: Store › Wi-Fi › Поиск',
    ' · internet is there, but not for Cat Clusters: update it in the Store': ' · интернет есть, но не для Cat Clusters — обновите его в Store',
    ' · waiting for the exact time': ' · жду точное время',
    ' · cannot find the server': ' · не нахожу сервер',
    ' · the server\'s certificate did not fit': ' · сертификат сервера не подошёл',
    ' · the server did not accept the car': ' · сервер не принял машину',
    ' · the server does not answer: updating later': ' · сервер не отвечает — обновлю позже',
    ' · updating when there is a link': ' · обновлю, когда будет связь',
    ' · checked today': ' · проверена сегодня',
    ' · checked today at {0}': ' · проверена сегодня в {0}',
    ' · checked yesterday': ' · проверена вчера',
    ' · checked on {0}': ' · проверена {0}',
    'Countries': 'Страны',
    'on {0} ({1} with cameras) · off {2}': 'вкл. {0} (с камерами {1}) · выкл. {2}',
    'Update the base now': 'Обновить базу сейчас',
    'checked a moment ago: in a minute': 'только что проверял — через минуту',
    'downloading…': 'загружаю…',
    // where on the HUD (R4)
    'On the HUD: not shown': 'На HUD: не показываю',
    'On the HUD: drawn by Maps on cluster': 'На HUD: рисуют «Карты на приборах»',
    'On the HUD: Maps on cluster gets no data': 'На HUD: «Карты на приборах» не видят данных',
    'On the HUD: in the {0} layout': 'На HUD: в раскладке {0}',
    'On the HUD: update Maps on cluster to 0.18': 'На HUD: обновите «Карты на приборах» до 0.18',
    'On the HUD: turn on Turn directions in More › HUD look': 'На HUD: включите «Подсказки поворотов» в «Ещё › Вид HUD»',
    'On the HUD: the folder belongs to another app': 'На HUD: папка занята другим приложением',
    'On the HUD: cannot write the file for Maps on cluster': 'На HUD: не могу записать файл для «Карт на приборах»',
    'On the HUD: nowhere: the HUD is off and has no map': 'На HUD: негде — HUD выключен, карты на нём нет',
    // 0.34 smart HUD: our HUD stepped aside for Maps on cluster's map (cams_show.js route none: smart, noRoom, mapLost)
    'On the HUD: Maps on cluster\'s map now': 'На HUD: сейчас карта «Карт на приборах»',
    'On the HUD: no room under Maps on cluster\'s map': 'На HUD: нет места под картой «Карт на приборах»',
    'On the HUD: the map is lost, no camera on the HUD': 'На HUD: карта пропала — камеры на HUD нет',
    'on · the map has the HUD now': 'вкл. · на HUD сейчас карта',
    'On: the map has the HUD now': 'Вкл.: на HUD сейчас карта',
    'Data: OpenStreetMap contributors, ODbL licence; the countries\' open data': 'Данные: участники OpenStreetMap, лицензия ODbL; открытые данные стран',
    // the view «Камеры: страны»
    'Cameras: countries': 'Камеры: страны',
    'Where I warn, where not, and why. Your server sets the modes.': 'Где предупреждаю, где нет и почему. Режимы задаёт ваш сервер.',
    'WARNING ({0})': 'ПРЕДУПРЕЖДАЮ ({0})',
    '* turned on at your server': '* включено на вашем сервере',
    '(?) the law is unclear, no ban found': '(?) закон неясен, запрета не нашли',
    '· N: fewer than 100 cameras in the base, almost empty: follow the signs.': '· N — камер в базе меньше 100: почти пусто, смотрите на знаки.',
    'On at your server, though it is banned there: {0}.': 'Включено на вашем сервере, хотя там запрещено: {0}.',
    '{0} (exact places)': '{0} (точные места)',
    '{0} (mobile)': '{0} (мобильные)',
    'ZONES ONLY': 'ТОЛЬКО ЗОНЫ',
    '{0}: the exact place may not be shown, a stretch of road instead.': '{0}: точное место показывать нельзя, вместо него — участок дороги.',
    'NO MOBILE': 'БЕЗ МОБИЛЬНЫХ',
    '{0}: mobile cameras may not be warned of.': '{0}: о мобильных камерах предупреждать нельзя.',
    'Italy: no mobile spots: your server has South Tyrol\'s posts of the day on (Sources).': 'Италия: мобильные места не показываю — на вашем сервере включены посты дня Южного Тироля («Источники»).',
    'Italy: off: your server has it on Zones only with South Tyrol\'s posts of the day (Sources): they would come as zones.': 'Италия: выключено — на вашем сервере у неё «Только зона» и посты дня Южного Тироля («Источники»): посты стали бы зонами.',
    'NO DATA': 'НЕТ ДАННЫХ',
    'Other countries come with your server\'s base.': 'Остальные страны — с базой с вашего сервера.',
    'OFF ({0})': 'ВЫКЛЮЧЕНО ({0})',
    'Germany: the driver may not use it — 75 euros and a point, even if a passenger turned it on.': 'Германия: водителю нельзя — 75 евро и балл, даже если включил пассажир.',
    'Switzerland: banned outright, even on a phone. Liechtenstein: taken as the same.': 'Швейцария: запрещено полностью, даже в телефоне. Лихтенштейн — считаем так же.',
    'Switzerland: banned outright, even on a phone.': 'Швейцария: запрещено полностью, даже в телефоне.',
    'Liechtenstein: as in Switzerland, taken as banned.': 'Лихтенштейн: как в Швейцарии, считаем запрещённым.',
    'Turkey: banned by law.': 'Турция: запрещено законом.',
    '{0}: the law is unclear, off by default.': '{0}: закон неясен — выключено по умолчанию.',
    '{0}: not looked into, off.': '{0}: не изучено — выключено.',
    '{0}: turned off at your server.': '{0}: выключено на вашем сервере.',
    'HOW TO TURN ON': 'КАК ВКЛЮЧИТЬ',
    'At your server: the Cameras page, Countries: Mode — Warn (Slovakia and Cyprus also Collect), then Save.': 'На вашем сервере: страница «Камеры» › «Страны»: «Режим» — «Предупреждать» (Словакии и Кипру ещё «Собирать») › «Сохранить».',
    'Slovakia and Cyprus not in the list: update the server (its README, Update).': 'Нет Словакии и Кипра в списке — обновите сервер (его README, «Обновление»).',
    'The car takes the new base at its daily check or with Update the base now.': 'Машина возьмёт новую базу при проверке раз в сутки или по кнопке «Обновить базу сейчас».',
    'Near a border a warning of the next country\'s camera may start up to 1 km before it; near France, an enforcement zone may start still in Germany or Switzerland, 3–4 km out. Going there: turn Warn of cameras off before the border.': 'У границы подсказка о камере соседней страны может начаться до 1 км до неё; у границы с Францией зона контроля — ещё в Германии или Швейцарии, за 3–4 км. Едете там — выключите «Предупреждать о камерах» до границы.',
    'SOURCES': 'ИСТОЧНИКИ',
    'Places from the base only: no radar, no mobile police, no sound. Not legal advice: follow the road signs.': 'Только места из базы: ни радара, ни мобильных постов полиции, ни звука. Это не юридическая консультация — смотрите на знаки.',
    'No base: the list of countries comes with it.': 'Базы нет — список стран появится вместе с ней.',
});
Object.assign(RU_PLURAL, {
    '{0} camera|{0} cameras': '{0} камера|{0} камеры|{0} камер',
    '{0} country|{0} countries': 'в {0} стране|в {0} странах|в {0} странах',
    'from navigation, {0} time a second|from navigation, {0} times a second': 'из навигации, {0} раз в секунду|из навигации, {0} раза в секунду|из навигации, {0} раз в секунду',
    'from GPS, {0} time a second|from GPS, {0} times a second': 'из GPS, {0} раз в секунду|из GPS, {0} раза в секунду|из GPS, {0} раз в секунду',
});

/* ---- B3 (0.36): the cameras only after pairing (page_cams.js), «Сервер» (page_server.js), the cameras' show in «Демо» ---- */
Object.assign(RU, {
    'on after pairing with the server': 'включатся после привязки к серверу',
    'waiting for the server to accept the car': 'ждут подтверждения на сервере',
    'the server did not accept the car': 'сервер не принял машину',
    'on · built-in base: Serbia and neighbours': 'вкл. · встроенная база: Сербия и соседи',
    'on · server base not updated since {0}': 'вкл. · база с сервера не обновлялась с {0}',
    'on · base from the server of {0}': 'вкл. · база с сервера от {0}',
    'Waiting for pairing': 'Ждут привязки к серверу',
    'The cameras turn on after pairing with the server: More › Server': 'Камеры включатся после привязки к серверу: «Ещё › Сервер»',
    'Waiting for the server': 'Ждут подтверждения сервера',
    'Accept the car\'s code on the server: More › Server': 'Подтвердите код машины на сервере: «Ещё › Сервер»',
    'Cameras off, their base deleted: More › Server': 'Камеры выключены, база стёрта: «Ещё › Сервер»',
    'The base comes from your server at the next check.': 'База придёт с вашего сервера при следующей проверке.',
    ' · no server: More › Server': ' · сервер не задан: «Ещё › Сервер»',
    ' · the server has not accepted the car yet: More › Server': ' · сервер ещё не принял машину: «Ещё › Сервер»',
    'Why there are no cameras': 'Почему камер нет',
    'The camera base comes only from your own server, for this car\'s key. Without a server there are no cameras.': 'Базу камер даёт только ваш сервер — по ключу этой машины. Без своего сервера камер нет.',
    'The server has not accepted the car yet': 'Сервер ещё не принял машину',
    'Accept the code on your server\'s Cars page: the base comes after that.': 'Подтвердите код на странице «Машины» вашего сервера — база придёт следом.',
    'The server did not accept the car\'s key': 'Сервер не принял ключ машины',
    'The server\'s base is deleted from the car. Connect again and accept the new code on the server.': 'База с сервера стёрта из машины. Подключите заново и подтвердите новый код на сервере.',
    'CAMERAS': 'КАМЕРЫ',
    'Five steps, about half a minute. On the cluster only, parked.': 'Пять шагов, около 30 секунд. Только на приборах, стоя.',
    'a drive, BMW warnings and cameras, while parked': 'поездка, уведомления BMW и камеры, стоя',
    // «Сервер»
    'not available': 'недоступен',
    'did not accept the car': 'не принял машину',
    'waiting for approval · code {0}': 'ждёт подтверждения · код {0}',
    'waiting for approval': 'ждёт подтверждения',
    'paired': 'привязан',
    'No server set': 'Сервер не задан',
    'Paired': 'Привязан',
    'Cannot find the server': 'Не нахожу сервер',
    'Your own server: the camera base, the app\'s log and the trips (with Recorder on).': 'Ваш сервер: база камер, журнал приложения и поездки (если «Самописец» включён).',
    'ADDRESS': 'АДРЕС',
    'shown when parked': 'видно на стоянке',
    'Open your server\'s page on your phone and press "Accept" next to this code': 'Откройте страницу вашего сервера на телефоне и нажмите «Принять» рядом с этим кодом',
    'Open your server\'s page on your phone and press "Open pairing": the code shows here': 'Откройте страницу вашего сервера на телефоне и нажмите «Открыть сопряжение» — код появится здесь',
    'WHAT IT GIVES': 'ЧТО ДАЁТ',
    'The camera base (only to a paired car), the app\'s log after a trip, and the trips while Recorder is on.': 'База камер (только привязанной машине), журнал приложения после поездки и поездки, пока «Самописец» включён.',
    'Connect to the server again?': 'Подключить к серверу заново?',
    'The car gets a new key: accept its code on the server again. Until then no cameras.': 'Машина получит новый ключ — подтвердите его код на сервере ещё раз. До тех пор камер не будет.',
    'The trips stay on the flash. Cameras and sending come back once you set the server and accept the code.': 'Поездки останутся на флеше. Камеры и отправка вернутся, когда снова зададите сервер и подтвердите код.',
});

/* ---- B4 (0.36) Map: the turn card on BMW's view, Maps on cluster's update through the Store, its logs,
 * Map > Details (page_map.js); Cluster look points to the map's card (page_views.js) ---- */
Object.assign(RU, {
    'Turn card': 'Карточка поворота',
    'after the update': 'после обновления',
    'Turn card on BMW\'s view': 'Карточка поворота на приборке BMW',
    'The card stays empty: the cluster\'s navigation view is off': 'Карточка будет пустой: на приборах не выбран вид с навигацией',
    'Top of the map': 'Вверху карты',
    'Bottom of the map': 'Внизу карты',
    // the update (store_link.js can() and the Store's refusals, in our words)
    'no link to the Store': 'нет связи со Store',
    'asking the Store…': 'спрашиваю Store…',
    'Maps on cluster is in none of the Store\'s sources': '«Карт на приборах» нет в источниках Store',
    'Maps on cluster is not installed: install it in the Store': '«Карты на приборах» не установлены: поставьте их в Store',
    'the Store does not let it update: see Details': 'Store не даёт обновить: см. «Подробнее»',
    'iDrive is restarting': 'iDrive перезапускается',
    'Asking the Store…': 'Спрашиваю Store…',
    'the Store is installing something else': 'Store сейчас ставит другое',
    'the Store did not allow it': 'Store не разрешил',
    'the Store is too old for this: update it': 'Store слишком старый для этого: обновите его',
    'installed from another source: update it in the Store': 'установлены из другого источника: обновляйте в Store',
    'not for this car': 'не для этой машины',
    'something else must be installed first: see the Store': 'сначала нужно поставить другое: см. Store',
    'the Store did not answer: see the Store': 'Store не ответил: посмотрите в Store',
    'not updated: see Details': 'не обновилось: см. «Подробнее»',
    'the Store said no: see Details': 'Store отказал: см. «Подробнее»',
    'Maps on cluster: {0}': '«Карты на приборах»: {0}',
    'Maps on cluster {0}, the Store has {1}': '«Карты на приборах» {0}, в Store есть {1}',
    'Maps on cluster {0}: the latest': '«Карты на приборах» {0}: последняя версия',
    'Update Maps on cluster to {0}': 'Обновить «Карты на приборах» до {0}',
    'Waiting in the Store\'s queue…': 'Ждёт очереди в Store…',
    'Downloading… {0} %': 'Загружаю… {0} %',
    'Installing…': 'Устанавливаю…',
    'Updated to {0}: in effect after an iDrive restart': 'Обновлено до {0}: заработает после перезапуска iDrive',
    'Updated to {0}': 'Обновлено до {0}',
    'Update Maps on cluster?': 'Обновить «Карты на приборах»?',
    'The Store installs {0}. The map on the cluster and the HUD drops for a moment while it restarts.': 'Store поставит {0}. Карта на приборах и HUD на миг пропадёт, пока они перезапускаются.',
    'If the phone\'s map does not come back, press Restore the HUD map.': 'Если карта телефона не вернётся, нажмите «Вернуть карту на HUD».',
    'If the phone\'s map does not come back, press Restore the map.': 'Если карта телефона не вернётся, нажмите «Вернуть карту».',
    'Update': 'Обновить',
    // the logs (woc_ctl.js saveLogs(), logs())
    'Save the map\'s logs': 'Сохранить журналы карты',
    'This Maps on cluster cannot save its logs: update it': 'Эти «Карты на приборах» не умеют сохранять журналы: обновите их',
    'Saving the logs…': 'Сохраняю журналы…',
    'Not saved: too little room': 'Не сохранено: мало места',
    'Not saved: the archive is too large': 'Не сохранено: архив слишком большой',
    'Not saved: an error': 'Не сохранено: ошибка',
    'Saved. Open on a phone joined to the car\'s hotspot:': 'Сохранено. На телефоне в точке доступа машины откройте:',
    'Saved. No address: turn the car\'s Wi-Fi hotspot on and join it with the phone': 'Сохранено. Адреса нет: включите точку доступа Wi-Fi машины и подключите к ней телефон',
    'CarPlay, the map\'s patch, its logs and its update.': 'CarPlay, патч карты, её журналы и обновление.',
    'Android Auto and drivers\' own settings are in Maps on cluster.': 'Android Auto и свои настройки водителей — в «Картах на приборах».',
    // Map > Details: the labels over the reasons as they came
    'Details': 'Подробнее',
    'Map › Details': 'Карта › Подробнее',
    'What Maps on cluster and the Store said, in their own words (English).': 'Что ответили «Карты на приборах» и Store — их словами, по-английски.',
    'MAP AND CARPLAY': 'КАРТА И CARPLAY',
    'THE STORE': 'STORE',
    'The cluster\'s map': 'Карта приборов',
    'The HUD\'s map': 'Карта HUD',
    'The copy of CarPlay': 'Копия CarPlay',
    'CarPlay\'s patch': 'Патч CarPlay',
    'The iDrive restart': 'Перезапуск iDrive',
    'The CarPlay restart': 'Перезапуск CarPlay',
    'The last answer': 'Последний ответ',
    'Why the Store holds the update': 'Почему Store не даёт обновить',
    'The Store\'s error': 'Ошибка Store',
    'Maps on cluster says': '«Карты на приборах» сообщают',
    'The update': 'Обновление',
    'The logs': 'Журналы',
    'nothing to say': 'ничего не сообщают',
    'The map itself: the Map card on the main screen.': 'Сама карта — в карточке «Карта» на главном экране.',
});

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

/* ---- B1 (0.36): «О приложении» (page_about.js), the developer mode and «Разработчик» (page_dev.js), More's tiles
 * «Сервер» and «О приложении», the faults pointing to «О приложении», the car's data stuck (page_status.js) ---- */
Object.assign(RU, {
    // More's tiles 11 and 12 (page.js moreTiles)
    'About': 'О приложении',
    'versions, the log, all settings': 'версии, журнал, все настройки',
    'the link to your own server': 'связь с вашим сервером',
    // the faults (the main screen, a display's card)
    'Details: More › About': 'Подробности: «Ещё» › «О приложении»',
    'HUD did not start: details in More › About': 'HUD не запустился — подробности: «Ещё» › «О приложении»',
    'Cluster did not start: details in More › About': 'Приборы не запустились — подробности: «Ещё» › «О приложении»',
    'Error on the HUD: details in More › About': 'Ошибка на HUD — подробности: «Ещё» › «О приложении»',
    'Error on the cluster: details in More › About': 'Ошибка на приборах — подробности: «Ещё» › «О приложении»',
    'Part of the car\'s data is stuck: it comes back after an iDrive restart': 'Часть данных машины зависла — вернётся после перезапуска iDrive',
    // «О приложении»
    'What runs, where the log goes, every setting as a list.': 'Что работает, куда уходит журнал, все настройки списком.',
    'developer mode': 'режим разработчика',
    'WHAT RUNS': 'ЧТО РАБОТАЕТ',
    'LOG': 'ЖУРНАЛ',
    'DATA': 'ДАННЫЕ',
    'Cluster: did not start': 'Приборы: не запустились',
    'HUD: did not start': 'HUD: не запустился',
    'Cluster: error, {0}': 'Приборы: ошибка — {0}',
    'HUD: error, {0}': 'HUD: ошибка — {0}',
    'Cluster: Cluster renderer shut the app out': 'Приборы: Cluster renderer отключил приложение',
    'HUD: Cluster renderer shut the app out': 'HUD: Cluster renderer отключил приложение',
    'Cluster: off, BMW\'s own shows': 'Приборы: выключены, показываются штатные BMW',
    'HUD: off, BMW\'s own shows': 'HUD: выключен, показывается штатный BMW',
    'Cluster: works · {0}': 'Приборы: работают · {0}',
    'HUD: works · {0}': 'HUD: работает · {0}',
    'HUD: the map (a route runs)': 'HUD: карта (идёт маршрут)',
    'Cluster: waits, the car is off': 'Приборы: ждут, машина выключена',
    'HUD: waits, the car is off': 'HUD: ждёт, машина выключена',
    'Cluster: taken by {0}': 'Приборы: заняты приложением {0}',
    'HUD: taken by {0}': 'HUD: занят приложением {0}',
    'Cluster: connecting…': 'Приборы: подключаюсь…',
    'HUD: connecting…': 'HUD: подключаюсь…',
    'Cluster: BMW\'s own': 'Приборы: штатные BMW',
    'HUD: BMW\'s own': 'HUD: штатный BMW',
    'this calibration has no version for this HUD': 'у этой калибровки нет версии для этого HUD',
    'the theme\'s file is damaged': 'файл темы повреждён',
    'there is no such theme': 'такой темы нет',
    'the theme is made for another size': 'тема сделана под другой размер',
    'a font did not load': 'шрифт не загрузился',
    'the theme did not load': 'тема не загрузилась',
    'Cluster renderer: no display started': 'Cluster renderer: ни один экран не запустился',
    'Cluster renderer: shut the app out until it restarts': 'Cluster renderer: отключил приложение до своего перезапуска',
    'Cluster renderer: connected': 'Cluster renderer: на связи',
    'Cluster renderer: connecting…': 'Cluster renderer: подключаюсь…',
    'Cluster renderer: not found, install it from the Store': 'Cluster renderer: не найден — поставьте его в Store',
    'The recorder did not start: the log stays in the car': 'Самописец не запустился — журнал остаётся в машине',
    'The app\'s log goes to your server after a trip (at most every 6 h)': 'Журнал приложения уходит на ваш сервер после поездки (не чаще раза в 6 ч)',
    'The log goes to your server once it has accepted the car': 'Журнал уйдёт на ваш сервер, когда он примет машину',
    'No server set: the log stays in the car': 'Сервер не задан — журнал остаётся в машине',
    'Cameras: OpenStreetMap contributors, ODbL licence. The licences of the code and the fonts: in the app\'s package.': 'Камеры: участники OpenStreetMap, лицензия ODbL. Лицензии кода и шрифтов — в пакете приложения.',
    'Turn the developer mode off': 'Выключить режим разработчика',
    // the developer mode (page_dev.js): its door's question, «Разработчик»
    'Developer mode': 'Режим разработчика',
    'A Developer view comes into About: what the car sends, test pictures and lines for a photo. Turn it on?': 'В «О приложении» появится раздел «Разработчик»: что шлёт машина, тестовые картинки и строки для фото. Включить?',
    'Turn the developer mode off? The Developer view and its lines go.': 'Выключить режим разработчика? Раздел «Разработчик» и его строки пропадут.',
    'Developer': 'Разработчик',
    'For the developer: what the car sends, test pictures, lines for a photo or the log.': 'Для разработчика: что шлёт машина, тестовые картинки, строки для фото или журнала.',
    'Write to the log': 'Записать в журнал',
    'Lines written to the log: {0}': 'Записано в журнал строк: {0}',
    'Only parked: put the lever in P and stop': 'Только на стоянке: поставьте рычаг в P и остановитесь',
    'Test pictures for the photos on the car. They show no speed, so only parked.': 'Тестовые картинки для фото в машине. Скорости на них нет, поэтому только на стоянке.',
    // kept from the HUD probe's words (gone): the Map section's HUD_WHY no_renderer says it too
    'Cluster renderer is not answering': 'Cluster renderer не на связи',
});

module.exports = {
    L, N, lang, num, int, where, themeName, themeTag, sensorName, sensorShort, catName, wazeText,
    alertStep, missing, RU, RU_PLURAL, TAGS, NAMES, WAZE, WHERE, WHERE_SHORT, SENSOR_SHORT, ALERT_STEPS,
    hudWhy, restartCode, mapWhy, mirrorWhy, HUD_WHY, RESTART_CODE, MAP_WHY, MIRROR_WHY,
};
