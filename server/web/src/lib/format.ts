// Numbers and times the Russian way, as the old pages write them: a decimal comma, a real minus sign, thin spaces
// between thousands, times in the receiver's own zone (RECV_TZ), whatever zone the browser is in.

let zone = 'UTC';
export function setZone(tz: string) {
  zone = tz || 'UTC';
  cache.clear();
}

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(key: string, o: Intl.DateTimeFormatOptions) {
  let f = cache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('ru-RU', { timeZone: zone, ...o });
    } catch {
      f = new Intl.DateTimeFormat('ru-RU', o);
    }
    cache.set(key, f);
  }
  return f;
}

export const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);

export function num(v: number | null | undefined, dec = 0): string {
  if (!isNum(v)) return '—';
  const s = v.toFixed(dec);
  const neg = s.startsWith('-') && !/^-0(\.0+)?$/.test(s);
  const [int, frac] = s.replace('-', '').split('.');
  const grouped = int.length > 4 ? int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') : int;
  return (neg ? '−' : '') + grouped + (frac ? ',' + frac : '');
}

export function bytes(n: number | null | undefined): string {
  if (!isNum(n) || n < 0) return '—';
  if (n < 1024 * 1024) return num(n / 1024, n < 10240 ? 1 : 0) + ' КБ';
  if (n < 1024 ** 3) return num(n / 1048576, n < 10 * 1048576 ? 1 : 0) + ' МБ';
  return num(n / 1024 ** 3, 1) + ' ГБ';
}

export function dur(ms: number | null | undefined): string {
  if (!isNum(ms) || ms < 0) return '—';
  const s = Math.round(ms / 1000);
  if (s < 60) return s + ' с';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' мин';
  return Math.floor(m / 60) + ' ч ' + String(m % 60).padStart(2, '0') + ' мин';
}

export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100,
    b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

const parts = (ms: number) => {
  const p: Record<string, string> = {};
  fmt('parts', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(ms)
    .forEach((x) => (p[x.type] = x.value));
  return p;
};

/** 14:05 (with seconds: 14:05:09) */
export function hm(ms: number | null | undefined, sec = false): string {
  if (!isNum(ms)) return '—';
  const p = parts(ms);
  return p.hour + ':' + p.minute + (sec ? ':' + p.second : '');
}

/** 16.12.2026 14:05 */
export function dateTime(ms: number | null | undefined): string {
  if (!isNum(ms)) return '—';
  const p = parts(ms);
  return p.day + '.' + p.month + '.' + p.year + ' ' + p.hour + ':' + p.minute;
}

/** the calendar day in the zone, as a sortable key */
export function dayKey(ms: number): string {
  const p = parts(ms);
  return p.year + '-' + p.month + '-' + p.day;
}

/** «Сегодня», «Вчера», «среда, 16 декабря» (with the year when it is not this one) */
export function dayTitle(ms: number, now = Date.now()): string {
  const k = dayKey(ms);
  if (k === dayKey(now)) return 'Сегодня';
  if (k === dayKey(now - 86400000)) return 'Вчера';
  const sameYear = parts(ms).year === parts(now).year;
  return fmt(sameYear ? 'day' : 'dayY', sameYear ? { weekday: 'long', day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' }).format(ms);
}

/** «16 декабря, 14:05» */
export function longDate(ms: number | null | undefined): string {
  if (!isNum(ms)) return '—';
  return fmt('long', { day: 'numeric', month: 'long' }).format(ms) + ', ' + hm(ms);
}

/** «5 мин назад», «2 ч назад», else the date */
export function ago(ms: number | null | undefined, now = Date.now()): string {
  if (!isNum(ms)) return '—';
  const d = Math.max(0, now - ms);
  if (d < 60000) return 'только что';
  if (d < 3600000) return Math.floor(d / 60000) + ' мин назад';
  if (d < 86400000) return Math.floor(d / 3600000) + ' ч назад';
  return dayTitle(ms, now).replace(/^./, (c) => c.toLowerCase());
}

export function ranges(list: [number, number][]): string {
  return list.slice(0, 5).map((r) => (r[0] === r[1] ? String(r[0]) : r[0] + '–' + r[1])).join(', ') + (list.length > 5 ? ', …' : '');
}

export const WHEEL: Record<string, string> = { fl: 'ПЛ', fr: 'ПП', rl: 'ЗЛ', rr: 'ЗП' };
