// Russian words the studio shows: widget types, theme colour roles, locks, hide reasons.

export const ROLE_NAMES = {
  fg: 'Основной', dim: 'Приглушённый', track: 'Неактивная часть', arc: 'Дуга', hot: 'Красный (переключение)', bg: 'Фон', panel: 'Панель',
  line: 'Рамка', head: 'Шапка', ink: 'Текст на шапке', accent: 'Акцент', well: 'Подложка', wellLine: 'Рамка подложки', faint: 'Бледный',
  sblue: 'Синий (шкала)', spink: 'Розовый (шкала)', sred: 'Красный (подпись)', redTrack: 'Тёмно-красный', chrome: 'Хром', grey: 'Серый',
  grey2: 'Тёмно-серый', warm: 'Тёплый', go: 'Зелёный (старт)', green: 'Зелёный', ghost: 'Призрачный', bar1: 'Полоса 1', bar2: 'Полоса 2',
  warn: 'Предупреждение', gear: 'Передача',
};
export const roleName = (k) => ROLE_NAMES[k] || k;

export const TYPE_NAMES = {
  text: 'Надпись', atext: 'Надпись (рисует видеокарта)', badge: 'Шильдик', icon: 'Значок', scale: 'Шкала с цифрами',
  meter: 'Полоска-индикатор', arc: 'Дуга-индикатор', gmeter: 'G-метр', lights: 'Шифт-лампы', shiftbar: 'Полоса оборотов',
  revbar: 'Полоса оборотов', stripe: 'Полоска', box: 'Рамка', nav: 'Подсказка навигации', fill: 'Фон', boxes: 'Рамки темы',
  tiles: 'Плитки темы', sdash: 'Рисунок темы', mdash: 'Рисунок темы', mview: 'Рисунок темы', vdash: 'Рисунок темы',
  mtach: 'Рисунок темы', ribbon: 'Рисунок темы', deco: 'Рисунок темы', revarc: 'Рисунок темы', grid: 'Сетка калибровки',
  gridlabels: 'Подписи сетки', swatch: 'Образец цвета', swatchimg: 'Образец цвета', segbar: 'Служебная полоса', dial: 'Служебная шкала',
};
export const typeName = (t) => TYPE_NAMES[t] || t;

export const ICON_NAMES = {
  gauge: 'Прибор', shock: 'Амортизатор', wheel: 'Руль', cog: 'Шестерёнка', stack: 'Стопка', therm: 'Термометр', fuel: 'Топливо',
  tyre: 'Шина', oilcan: 'Маслёнка',
};

// what may be edited in v1 (API.md §14)
export const EDITABLE = {
  text: ['text', 'font', 'color', 'align'],
  badge: ['text', 'font'],
  atext: ['text', 'font', 'color', 'align'],
  icon: ['icon', 'color'],
  scale: ['font', 'color'],
  meter: [], arc: [], gmeter: [], lights: [], shiftbar: [], revbar: [], stripe: [], box: [], nav: [],
};

const SKELETON = ['sdash', 'mdash', 'mview', 'vdash', 'mtach', 'ribbon', 'deco', 'revarc'];
const SERVICE = ['grid', 'gridlabels', 'swatch', 'swatchimg', 'segbar', 'dial'];

/** Why a widget can't be moved in v1, or null when it can. */
export function lockNote(w) {
  if (SKELETON.indexOf(w.type) >= 0) return 'Это рисунок темы: он нарисован шейдером по точкам, в этой версии его не двигают';
  if (w.type === 'boxes' || w.type === 'tiles') return 'Рамки темы нарисованы одним слоем: двигать их можно будет позже';
  if (w.type === 'fill') return 'Фон темы: не двигается';
  if (SERVICE.indexOf(w.type) >= 0) return 'Служебный элемент калибровки';
  if (w.stripRow) return 'Нижняя строка темы над строкой BMW: не двигается, чтобы BMW не закрыла её чёрной плашкой';
  if (w.hole !== undefined || w.holeWhen !== undefined) return 'Окно карты: не двигается';
  if (!EDITABLE[w.type]) return 'Этот элемент в этой версии не меняется';
  return null;
}

/** A guess, in plain words, at why the engine hides a widget right now (its showWhen / toggle / themes). */
export function hideReason(w) {
  const sw = Array.isArray(w.showWhen) ? w.showWhen : (w.showWhen ? [w.showWhen] : []);
  const say = {
    media: 'видно, когда играет музыка', '!media': 'видно, когда музыки нет', mapUp: 'видно, когда открыта карта Waze',
    '!mapUp': 'прячется, когда открыта карта Waze', alertUp: 'видно при предупреждении BMW', alertRed: 'видно при красном предупреждении',
    alertAmber: 'видно при жёлтом предупреждении', '!alertUp': 'прячется при предупреждении BMW',
  };
  const out = sw.map((s) => say[s]).filter(Boolean);
  if (w.toggle) out.push('зависит от настройки приложения');
  if (w.themes) out.push('только в цветах ' + [].concat(w.themes).join(', '));
  if (w.navHide) out.push('прячется под подсказкой навигации');
  return out.length ? out.join('; ') : 'сейчас не показывается';
}

/** Russian plural: 1 замечание, 2 замечания, 5 замечаний. */
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 15) return many;
  if (b === 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

export const DEMO_REASONS = { moving: 'машина едет', off: 'тема выключена', notready: 'нет связи с cluster-render', stopped: 'показ остановлен',
  nocluster: 'нет приборки', notP: 'рычаг не в P', held: 'приборку заняли «Карты на приборах», другое приложение или BMW',
  alertsOff: 'выключены «Предупреждения BMW внутри темы»', noWidgets: 'в теме нет уведомлений BMW', notag: 'метка DEMO не видна на приборке',
  real: 'идёт настоящее уведомление' };
export const TARGET_NAMES = { panel: 'Приборка', hud: 'HUD' };
