/** 交易所當地時間的小工具：台股用台北、美股用紐約。 */

export const US_MARKETS = ['NASDAQ', 'NYSE', 'AMEX'];

export const isUSMarket = (market: string): boolean => US_MARKETS.includes(market);

export const zoneOf = (market: string): string => (isUSMarket(market) ? 'America/New_York' : 'Asia/Taipei');

export interface ZoneParts {
  ymd: string;
  date: string;
  hhmm: string;
  at: string;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, fmt);
  }
  return fmt;
}

/** 某個 epoch 秒在指定時區的年月日與時間 */
export function partsInZone(tsSeconds: number, timeZone: string): ZoneParts {
  const parts = formatterFor(timeZone).formatToParts(new Date(tsSeconds * 1000));
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') === '24' ? '00' : get('hour');
  const minute = get('minute');
  return {
    ymd: `${year}${month}${day}`,
    date: `${year}-${month}-${day}`,
    hhmm: `${hour}:${minute}`,
    at: `${year}-${month}-${day}T${hour}:${minute}`,
    hour: Number(hour),
    minute: Number(minute),
  };
}

/** 交易所現在的日期、當天第幾分鐘與星期（0 是週日） */
export function marketClock(market: string): { ymd: string; minutes: number; weekday: number } {
  const zone = zoneOf(market);
  const now = partsInZone(Math.floor(Date.now() / 1000), zone);
  const weekday = new Date(`${now.date}T12:00:00Z`).getUTCDay();
  return { ymd: now.ymd, minutes: now.hour * 60 + now.minute, weekday };
}

/** 現在是不是連續競價時段：台股台北 09:00–13:30、美股美東 09:30–16:00 */
export function isMarketOpen(market: string, clock = marketClock(market)): boolean {
  if (clock.weekday < 1 || clock.weekday > 5) return false;
  return isUSMarket(market)
    ? clock.minutes >= 570 && clock.minutes < 960
    : clock.minutes >= 540 && clock.minutes < 810;
}

/** epoch 毫秒 → 指定時區的 YYYY-MM-DD */
export function ymdOfMillis(ms: number, timeZone: string): string {
  return partsInZone(Math.floor(ms / 1000), timeZone).ymd;
}

/** 日期字串 YYYY-MM-DD 往前推 n 天 */
export function shiftDateString(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function todayDateString(timeZone: string): string {
  return partsInZone(Math.floor(Date.now() / 1000), timeZone).date;
}

export function compactDate(dateStr: string): string {
  return dateStr.replace(/-/g, '');
}
