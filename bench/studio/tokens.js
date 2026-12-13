// The {{tokens}} a text widget can show, with Russian names, for the studio's token menu.
// Transcribed from bench/studio/API.md §11 (hud.js _token, :1842-1980, and its header, :225-248).
//   sample: a wide realistic value, metric units (feeds the width lint)
//   chars:  every character the token can produce (feeds the font's glyph filter)
//   free:   any text at all (only the literal part of the text is glyph-checked)

export const GROUPS = [['drive', 'Скорость и поездка'], ['engine', 'Двигатель и коробка'], ['temps', 'Температуры'], ['shift', 'Переключения'],
  ['g', 'Перегрузки (G-метр)'], ['time', 'Время'], ['media', 'Музыка'], ['run', 'Разгон 0–100'], ['alerts', 'Предупреждения BMW'],
  ['tyres', 'Шины'], ['slots', 'Слоты темы'], ['scale', 'Подписи шкал'], ['other', 'Прочее']];

const D = '0123456789';

export const TOKENS = [
  // drive
  { tok: 'speed', ru: 'Скорость', g: 'drive', sample: '188', chars: D + '-' },
  { tok: 'u:speed', ru: 'Единица скорости (KM/H)', g: 'drive', sample: 'KM/H', chars: 'KMHP/' },
  { tok: 'u:speedLc', ru: 'Единица скорости строчными (km/h)', g: 'drive', sample: 'km/h', chars: 'kmhp/' },
  { tok: 'speed2', ru: 'Скорость в другой единице', g: 'drive', sample: '117', chars: D + '-' },
  { tok: 'u:speed2', ru: 'Другая единица скорости (MPH)', g: 'drive', sample: 'KM/H', chars: 'KMHP/' },
  { tok: 'u:speed2Lc', ru: 'Другая единица строчными (mph)', g: 'drive', sample: 'km/h', chars: 'kmhp/' },
  { tok: 'avgSpeed', ru: 'Средняя скорость за поездку', g: 'drive', sample: '54', chars: D + '-' },
  { tok: 'tripKm', ru: 'Пробег за поездку', g: 'drive', sample: '12.4', chars: D + '.' },
  { tok: 'tripTime', ru: 'Время в пути (ч:мм)', g: 'drive', sample: '1:05', chars: D + ':' },
  { tok: 'range', ru: 'Запас хода', g: 'drive', sample: '450', chars: D + '-' },
  { tok: 'u:dist', ru: 'Единица расстояния (KM)', g: 'drive', sample: 'KM', chars: 'KMI' },
  { tok: 'u:distLc', ru: 'Единица расстояния строчными (km)', g: 'drive', sample: 'km', chars: 'kmi' },
  { tok: 'fuelPct', ru: 'Топливо, %', g: 'drive', sample: '62', chars: D + '-' },
  { tok: 'hvSoc', ru: 'Заряд батареи гибрида, %', g: 'drive', sample: '80', chars: D + '-' },
  // engine
  { tok: 'rpm', ru: 'Обороты', g: 'engine', sample: '6800', chars: D + '-' },
  { tok: 'rpm10', ru: 'Обороты (4 знака)', g: 'engine', sample: '6800', chars: D + '-' },
  { tok: 'gear', ru: 'Передача (D3, S3, M3; P R N)', g: 'engine', sample: 'D3', chars: D + 'PRNDSM' },
  { tok: 'gearnum', ru: 'Номер передачи (3; P R N)', g: 'engine', sample: '3', chars: D + 'PRN-' },
  { tok: 'stage', ru: 'Селектор (P R N D S M)', g: 'engine', sample: 'D', chars: 'PRNDSM-' },
  { tok: 'gearInD', ru: 'Передача в D (иначе пусто)', g: 'engine', sample: '3', chars: D },
  { tok: 'mode', ru: 'Режим езды (COMFORT, SPORT…)', g: 'engine', sample: 'SPORT INDIVIDUAL', chars: 'ACDEFILMNOPRSTUV ' },
  { tok: 'torque', ru: 'Крутящий момент', g: 'engine', sample: '500', chars: D + '-' },
  { tok: 'u:torque', ru: 'Единица момента (Nm)', g: 'engine', sample: 'lb-ft', chars: 'Nmlbft-' },
  { tok: 'torquePct', ru: 'Момент, % от пика', g: 'engine', sample: '100', chars: D + '-' },
  { tok: 'power', ru: 'Мощность', g: 'engine', sample: '285', chars: D + '-' },
  { tok: 'powerPct', ru: 'Мощность, % от пика', g: 'engine', sample: '100', chars: D + '-' },
  { tok: 'boost', ru: 'Наддув', g: 'engine', sample: '1.10', chars: D + '.-' },
  { tok: 'u:boost', ru: 'Единица наддува (BAR)', g: 'engine', sample: 'BAR', chars: 'BARPSI' },
  { tok: 'u:boostLc', ru: 'Единица наддува строчными (bar)', g: 'engine', sample: 'bar', chars: 'barpsi' },
  { tok: 'boostPeak', ru: 'Пик наддува', g: 'engine', sample: '1.40', chars: D + '.-' },
  { tok: 'boostHi', ru: 'Отметка шкалы наддува 1.4', g: 'engine', sample: '1.4', chars: D + '.' },
  { tok: 'boostMid', ru: 'Отметка шкалы наддува 0.7', g: 'engine', sample: '0.7', chars: D + '.' },
  { tok: 'intake', ru: 'Воздух на впуске', g: 'engine', sample: '35', chars: D + '-' },
  { tok: 'u:pressure', ru: 'Единица давления (bar)', g: 'engine', sample: 'bar', chars: 'barpsi' },
  // temps
  { tok: 'oil', ru: 'Масло', g: 'temps', sample: '105', chars: D + '-' },
  { tok: 'coolant', ru: 'Охлаждающая жидкость', g: 'temps', sample: '90', chars: D + '-' },
  { tok: 'ambient', ru: 'Снаружи, со знаком (+22)', g: 'temps', sample: '+22', chars: D + '+-' },
  { tok: 'ambientN', ru: 'Снаружи, число', g: 'temps', sample: '22', chars: D + '-' },
  { tok: 'u:temp', ru: 'Единица температуры (°C)', g: 'temps', sample: '°C', chars: '°CF' },
  { tok: 'warm', ru: 'Прогрев (WARMING UP / ENGINE WARM)', g: 'temps', sample: 'WARMING UP', chars: 'AEGIMNPRUW ' },
  { tok: 'coldNote', ru: 'Подсказка при холодном масле', g: 'temps', sample: 'OIL COLD · GO EASY', chars: D + 'ACDEGILMOSTY· ' },
  // shift
  { tok: 'shiftAt', ru: 'Точка переключения, об/мин', g: 'shift', sample: '6700', chars: D },
  { tok: 'shiftPrompt', ru: 'SHIFT в точке переключения', g: 'shift', sample: 'SHIFT', chars: 'SHIFT' },
  { tok: 'lastShift', ru: 'Обороты прошлого переключения', g: 'shift', sample: '6650', chars: D + '-' },
  { tok: 'lastGears', ru: 'Прошлое переключение (4 > 5)', g: 'shift', sample: '4 > 5', chars: D + ' >?' },
  { tok: 'verdict', ru: 'Оценка переключения (SPOT ON, EARLY…)', g: 'shift', sample: 'COLD REV', chars: 'ACDEILMNOPRSTVY ' },
  // g
  { tok: 'gLat', ru: 'Боковое ускорение, g', g: 'g', sample: '0.42', chars: D + '.-' },
  { tok: 'gLong', ru: 'Продольное ускорение, g', g: 'g', sample: '0.30', chars: D + '.-' },
  { tok: 'gSide', ru: 'Боковое со стороной (0.42 L)', g: 'g', sample: '0.42 L', chars: D + '. LR-' },
  { tok: 'gFwd', ru: 'Продольное с направлением (0.31 BRK)', g: 'g', sample: '0.31 BRK', chars: D + '. ACBRK-' },
  { tok: 'gBest', ru: 'Максимум g за поездку', g: 'g', sample: '1.05', chars: D + '.-' },
  { tok: 'gMax', ru: 'Шкала G-метра', g: 'g', sample: '1.2', chars: D + '.' },
  // time
  { tok: 'time', ru: 'Часы', g: 'time', sample: '23:59', chars: D + ':' },
  { tok: 'ampm', ru: 'AM / PM (12-часовой формат)', g: 'time', sample: 'PM', chars: 'AMP' },
  { tok: 'ampmLc', ru: 'am / pm строчными', g: 'time', sample: 'pm', chars: 'amp' },
  // media
  { tok: 'mediaTitle', ru: 'Название трека', g: 'media', sample: 'Летний вечер', free: true },
  { tok: 'mediaArtist', ru: 'Исполнитель', g: 'media', sample: 'Тестовая группа', free: true },
  { tok: 'mediaElapsed', ru: 'Прошло (1:23)', g: 'media', sample: '1:23', chars: D + ':' },
  { tok: 'mediaLeft', ru: 'Осталось (-2:47)', g: 'media', sample: '-2:47', chars: D + ':-' },
  // run
  { tok: 'run', ru: 'Секундомер разгона', g: 'run', sample: '12.34', chars: D + '.' },
  { tok: 'runBest', ru: 'Лучшее время разгона', g: 'run', sample: '4.56', chars: D + '.-' },
  { tok: 'runState', ru: 'Состояние (READY, GO, DONE)', g: 'run', sample: 'READY', chars: 'ADEGNORY' },
  { tok: 'runLabel', ru: 'Подпись (0-100 KM/H)', g: 'run', sample: '0-100 KM/H', chars: D + '-MPHK/ ' },
  // alerts (bmw_alerts.js writes Russian)
  { tok: 'alertHead', ru: 'Предупреждение: заголовок', g: 'alerts', sample: 'ОПАСНОСТЬ СТОЛКНОВЕНИЯ', free: true },
  { tok: 'alertTitle', ru: 'Предупреждение: текст', g: 'alerts', sample: 'Машина впереди', free: true },
  { tok: 'alertSub', ru: 'Предупреждение: строка под ним', g: 'alerts', sample: 'Тормозите', free: true },
  // other
  { tok: 'badge', ru: 'Шильдик модели', g: 'other', sample: 'BMW X3 M40i', free: true },
  { tok: 'holiday', ru: 'Праздничная надпись темы', g: 'other', sample: 'MERRY CHRISTMAS', free: true },
  { tok: 'greeting', ru: 'Приветствие на HUD (на стоянке)', g: 'other', sample: 'MERRY CHRISTMAS', free: true },
];

export const TYRES = [['FL', 'передняя левая'], ['FR', 'передняя правая'], ['RL', 'задняя левая'], ['RR', 'задняя правая']];

// the speed scale's labels (hud.js SPEED_SCALE: 9 marks), and a few gauge temperatures for the menu
const SPEED_MARKS = 9;
const TEMP_MARKS = [40, 60, 90, 100, 120, 130, 150];
const SETUP = [['engine', 'двигатель'], ['chassis', 'подвеска'], ['steering', 'руль'], ['gearbox', 'коробка']];

// a slot's place as the layout names it ("right, top"), in Russian
const WHERE = { right: 'справа', left: 'слева', top: 'сверху', middle: 'посередине', bottom: 'снизу', center: 'по центру', centre: 'по центру', upper: 'вверху', lower: 'внизу' };
function whereRu(s) { return String(s).replace(/[a-z]+/gi, (w) => WHERE[w.toLowerCase()] || w); }

/** Every token the menu offers for a layout with these slots ([{id, where}]), grouped families included. */
export function allTokens(slots) {
  const out = TOKENS.slice();
  TYRES.forEach(([c, ru]) => {
    out.push({ tok: 'tyreP:' + c, ru: 'Давление шины: ' + ru, g: 'tyres', sample: '2.4', chars: D + '.-' });
    out.push({ tok: 'tyreT:' + c, ru: 'Температура шины: ' + ru, g: 'tyres', sample: '30', chars: D + '-' });
  });
  (slots || []).forEach((s) => {
    const id = String(s.id), where = s.where ? ' (' + whereRu(s.where) + ')' : '';
    out.push({ tok: 'slot:' + id, ru: 'Слот ' + id + ': значение' + where, g: 'slots', sample: '888', chars: D + '.-:°' });
    out.push({ tok: 'slotHead:' + id, ru: 'Слот ' + id + ': заголовок', g: 'slots', sample: 'OIL TEMP', free: true });
    out.push({ tok: 'slotHeadS:' + id, ru: 'Слот ' + id + ': короткий заголовок', g: 'slots', sample: 'OIL', free: true });
    out.push({ tok: 'slotHeadU:' + id, ru: 'Слот ' + id + ': заголовок с единицей', g: 'slots', sample: 'BOOST BAR', free: true });
    out.push({ tok: 'slotUnit:' + id, ru: 'Слот ' + id + ': единица', g: 'slots', sample: 'BAR', free: true });
    out.push({ tok: 'slotSuffix:' + id, ru: 'Слот ' + id + ': знак после числа', g: 'slots', sample: '°', free: true });
  });
  for (let i = 0; i < SPEED_MARKS; i++) out.push({ tok: 'spd:' + i, ru: 'Метка шкалы скорости №' + i, g: 'scale', sample: '320', chars: D });
  TEMP_MARKS.forEach((c) => out.push({ tok: 'temp:' + c, ru: 'Температура ' + c + ' °C для шкалы', g: 'scale', sample: '130', chars: D + '-' }));
  SETUP.forEach(([k, ru]) => out.push({ tok: 'setup:' + k, ru: 'Настройка режима: ' + ru, g: 'scale', free: true, sample: 'SPORT' }));
  return out;
}

const TOKEN_RE = /\{\{([a-zA-Z0-9:]+)\}\}/g;   // hud.js:2025

/**
 * The token entry for a name, or null when the engine does not know it. Families are matched by pattern, so a
 * temperature mark or a slot outside the menu's short list still counts; a slot the layout lacks does not.
 */
export function lookupToken(name, slots) {
  const plain = TOKENS.find((t) => t.tok === name);
  if (plain) return plain;
  let m;
  if ((m = /^tyre([PT]):(FL|FR|RL|RR)$/.exec(name))) {
    const ru = TYRES.find((x) => x[0] === m[2])[1];
    return m[1] === 'P' ? { tok: name, ru: 'Давление шины: ' + ru, sample: '2.4', chars: D + '.-' }
      : { tok: name, ru: 'Температура шины: ' + ru, sample: '30', chars: D + '-' };
  }
  if ((m = /^(slot|slotHead|slotHeadS|slotHeadU|slotUnit|slotSuffix):(.+)$/.exec(name))) {
    const ids = (slots || []).map((s) => String(s.id));
    if (ids.indexOf(m[2]) < 0) return null;
    return allTokens(slots).find((t) => t.tok === name) || null;
  }
  if ((m = /^spd:(\d+)$/.exec(name))) return Number(m[1]) < SPEED_MARKS ? { tok: name, ru: 'Метка шкалы скорости №' + m[1], sample: '320', chars: D } : null;
  if ((m = /^temp:(-?\d+)$/.exec(name))) return { tok: name, ru: 'Температура ' + m[1] + ' °C для шкалы', sample: '130', chars: D + '-' };
  if ((m = /^setup:(engine|chassis|steering|gearbox)$/.exec(name))) return { tok: name, ru: 'Настройка режима: ' + SETUP.find((x) => x[0] === m[1])[1], free: true, sample: 'SPORT' };
  return null;
}

/**
 * Splits a widget's text into parts: { lit: 'text' } and { tok: 'name', entry | null }.
 */
export function parseText(text, slots) {
  const parts = [];
  const s = String(text == null ? '' : text);
  let last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(s))) {
    if (m.index > last) parts.push({ lit: s.slice(last, m.index) });
    parts.push({ tok: m[1], entry: lookupToken(m[1], slots) });
    last = m.index + m[0].length;
  }
  if (last < s.length) parts.push({ lit: s.slice(last) });
  return parts;
}
