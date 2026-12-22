import { useEffect, useState } from 'react';
import { marketData } from '@cubelv/sdk';
import { fetchTodayBarData } from '../data/marketData';
import { toBar, type Bar, type Period } from './indicators';

/** 美股三個交易所；平台的 K 線只有美股日 K 與分 K，週 K、月 K 要自己用日 K 併 */
export const US_MARKETS = ['NASDAQ', 'NYSE', 'AMEX'] as const;

/** 換股搜尋放行的市場：台股上市、上櫃、興櫃，加上美股三個交易所 */
export const PICKABLE_MARKETS: string[] = ['TWSE', 'TPEX', 'ESB', ...US_MARKETS];

export const isUS = (market: string): boolean => (US_MARKETS as readonly string[]).includes(market);

/** 融資、融券只有台股有 */
export const supportsMargin = (market: string): boolean => market === 'TWSE' || market === 'TPEX';

/** 成交量單位：台股是張、美股是股 */
export const volumeUnit = (market: string): string => (isUS(market) ? '股' : '張');

const LABELS: Record<string, string> = { TWSE: '上市', TPEX: '上櫃', ESB: '興櫃', NASDAQ: '那斯達克', NYSE: '紐約', AMEX: '美交所' };

export const marketLabel = (market: string): string => LABELS[market] ?? market;

const zoneOf = (market: string): string => (isUS(market) ? 'America/New_York' : 'Asia/Taipei');

/** 交易所當地現在的時間：日期、當天第幾分鐘、星期（0 是週日） */
export function marketClock(market: string): { ymd: string; minutes: number; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: zoneOf(market), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date())
      .map(part => [part.type, part.value]),
  );
  const weekday = new Date(`${parts.year}-${parts.month}-${parts.day}T12:00:00Z`).getUTCDay();
  return { ymd: `${parts.year}${parts.month}${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday };
}

/** 現在是不是這個市場的連續競價時段：台股台北 09:00–13:30、美股美東 09:30–16:00 */
export function marketOpen(market: string, clock = marketClock(market)): boolean {
  if (clock.weekday < 1 || clock.weekday > 5) return false;
  return isUS(market)
    ? clock.minutes >= 570 && clock.minutes < 960
    : clock.minutes >= 540 && clock.minutes < 810;
}

/** 最後一根是今天、而且還在盤中，就標成未收盤（K 棒畫空心、判讀區標「盤中未收盤」） */
export function markLive(bars: Bar[], market: string): Bar[] {
  if (!bars.length) return bars;
  const clock = marketClock(market);
  if (!marketOpen(market, clock)) return bars;
  const last = bars[bars.length - 1];
  if (last.date !== clock.ymd) return bars;
  return bars.map((bar, index) => (index === bars.length - 1 ? { ...bar, live: true } : bar));
}

const weekStart = (ymd: string): string => {
  if (ymd.length !== 8) return ymd;
  const date = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
  const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400000);
  return monday.toISOString().slice(0, 10);
};

/** 用日 K 併成週 K（週一起算）或月 K：開盤取第一根、最高最低取區間極值、收盤取最後一根、量相加 */
export function resampleBars(bars: Bar[], period: 'week' | 'month'): Bar[] {
  const out: Bar[] = [];
  let key = '';
  for (const bar of bars) {
    const bucket = period === 'week' ? weekStart(bar.date) : bar.date.slice(0, 6);
    const last = out[out.length - 1];
    if (!last || bucket !== key) {
      out.push({ ...bar });
      key = bucket;
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    last.volume += bar.volume;
    last.date = bar.date;
    if (bar.live) last.live = true;
  }
  return out;
}

const TW_LIMITS: Record<Period, number> = { day: 320, week: 240, month: 160 };
// 美股週、月線是日 K 現場併的，多抓幾根日 K 才湊得出跟台股一樣長的週線與月線
const US_LIMITS: Record<Period, number> = { day: 320, week: 1600, month: 1500 };

export function historyOptionsFor(market: string, period: Period): { interval: '1d' | '1w' | '1mo'; limit: number; adjusted: boolean } {
  if (isUS(market)) return { interval: '1d', limit: US_LIMITS[period], adjusted: true };
  return { interval: period === 'day' ? '1d' : period === 'week' ? '1w' : '1mo', limit: TW_LIMITS[period], adjusted: true };
}

const bucketOf = (ymd: string, period: Period): string =>
  period === 'week' ? weekStart(ymd) : period === 'month' ? ymd.slice(0, 6) : ymd;

/**
 * 今天那根 K：日 K 要等資料商把當天補進來才有，在那之前先用今天的分 K 併出當天這一根，
 * 盤中、剛收盤看到的就不會停在昨天。台股用 1 分 K、美股用 5 分 K；沒有分 K（興櫃等）就回 null。
 */
export async function fetchTodayBar(market: string, symbol: string, ymd: string): Promise<Bar | null> {
  try {
    return await fetchTodayBarData(market, symbol, ymd);
  } catch {
    return null;
  }
}

/**
 * 把今天那根接進 K 線：日 K 直接多一根；週 K、月 K 還在同一週／同一月就併進最後那一根
 * （高低取極值、收盤換成今天的、量相加），換週／換月才另起一根。
 */
export function mergeTodayBar(bars: Bar[], today: Bar | null, market: string, period: Period): Bar[] {
  if (!today || !bars.length) return markLive(bars, market);
  const live = marketOpen(market);
  const last = bars[bars.length - 1];
  // 週 K、月 K 的日期是期間第一天，最後一個交易日另外記在 lastDate
  const covered = period === 'day' ? last.date : last.lastDate ?? last.date;
  if (today.date <= covered) return markLive(bars, market);
  if (bucketOf(today.date, period) !== bucketOf(last.date, period)) return [...bars, { ...today, live }];
  return [
    ...bars.slice(0, -1),
    {
      ...last,
      high: Math.max(last.high, today.high),
      low: Math.min(last.low, today.low),
      close: today.close,
      volume: last.volume + today.volume,
      lastDate: today.date,
      live,
    },
  ];
}

/**
 * 現在「應該」已經有的最後一根 K：日線收盤後 30 分鐘（台股 15:00、美股 16:30）、
 * 週線每週五收盤後、月線每個月最後一個工作日收盤後。
 * 只算星期、不含國定假日——假日平台資料會少一天，畫面照實寫「資料到哪一天」。
 */
export function expectedLastDate(market: string, period: Period): string {
  const clock = marketClock(market);
  const closeMinutes = isUS(market) ? 16 * 60 + 30 : 15 * 60;
  const fmt = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const biz = (d: Date) => { const w = d.getUTCDay(); return w >= 1 && w <= 5; };
  const shift = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
  const today = new Date(`${clock.ymd.slice(0, 4)}-${clock.ymd.slice(4, 6)}-${clock.ymd.slice(6, 8)}T12:00:00Z`);
  if (period === 'day') {
    let d = today;
    if (!biz(d) || clock.minutes < closeMinutes) {
      d = shift(d, -1);
      while (!biz(d)) d = shift(d, -1);
    }
    return fmt(d);
  }
  if (period === 'week') {
    let d = today;
    while (d.getUTCDay() !== 5) d = shift(d, -1);
    if (fmt(d) === clock.ymd && clock.minutes < closeMinutes) d = shift(d, -7);
    return fmt(d);
  }
  let end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0, 12));
  while (!biz(end)) end = shift(end, -1);
  const endYmd = fmt(end);
  if (clock.ymd < endYmd) {
    let prev = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0, 12));
    while (!biz(prev)) prev = shift(prev, -1);
    return fmt(prev);
  }
  if (clock.ymd === endYmd && clock.minutes < closeMinutes) {
    let prev = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0, 12));
    while (!biz(prev)) prev = shift(prev, -1);
    return fmt(prev);
  }
  return endYmd;
}

/** 資券比行情晚一天：期望看到的是前一個交易日。 */
export function expectedMarginDate(market: string): string {
  const base = expectedLastDate(market, 'day');
  const d = new Date(`${base.slice(0, 4)}-${base.slice(4, 6)}-${base.slice(6, 8)}T12:00:00Z`);
  let prev = new Date(d.getTime() - 86400000);
  while (prev.getUTCDay() === 0 || prev.getUTCDay() === 6) prev = new Date(prev.getTime() - 86400000);
  return `${prev.getUTCFullYear()}${String(prev.getUTCMonth() + 1).padStart(2, '0')}${String(prev.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 畫面用的今天那根：歷史 K 線還停在昨天時才去抓分 K，盤中每分鐘更新一次，
 * 收盤後抓到的那次就定案、不再重抓。
 */
export function useTodayBar(market: string, symbol: string, lastDate: string): Bar | null {
  const [today, setToday] = useState<Bar | null>(null);
  const clock = marketClock(market);
  const stale = !!lastDate && clock.ymd > lastDate && clock.weekday >= 1 && clock.weekday <= 5;
  useEffect(() => {
    setToday(null);
    if (!stale) return;
    let cancelled = false;
    let done = false;
    const load = () => {
      if (done) return;
      void fetchTodayBar(market, symbol, clock.ymd)
        .then(bar => {
          if (cancelled) return;
          setToday(bar);
          if (!marketOpen(market)) done = true;
        })
        .catch(() => {
          if (!cancelled) setToday(null);
        });
    };
    load();
    const timer = window.setInterval(load, 60000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [market, symbol, lastDate, clock.ymd, stale]);
  return today;
}

/**
 * 60 分 K：今日決策卡的時機閘用。台股一天 5 根、美股一天 7 根，
 * 盤中每 5 分鐘重抓一次，收盤後抓到的那次就定案、不再重抓。
 */
export function useHourlyBars(market: string, symbol: string): { bars: Bar[] | null; loading: boolean } {
  const [bars, setBars] = useState<Bar[] | null>(null);
  const [loading, setLoading] = useState(true);
  const clock = marketClock(market);
  useEffect(() => {
    setBars(null);
    setLoading(true);
    let cancelled = false;
    let done = false;
    const load = () => {
      if (done) return;
      void marketData.history(market as any, symbol, { interval: '60m', limit: 400 })
        .then(response => {
          if (cancelled) return;
          setBars((response?.bars ?? []).map(toBar));
          setLoading(false);
          if (!marketOpen(market)) done = true;
        })
        .catch(() => {
          if (!cancelled) {
            setBars([]);
            setLoading(false);
          }
        });
    };
    load();
    const timer = window.setInterval(load, 5 * 60000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [market, symbol, clock.ymd]);
  return { bars, loading };
}

/** 抓某個週期的 K 棒：美股週、月線先把日 K 併好，最後接上今天那根、標盤中未收盤 */
export async function loadBars(market: string, symbol: string, period: Period, today?: Bar | null): Promise<Bar[]> {
  const response = await marketData.history(market as any, symbol, historyOptionsFor(market, period));
  const raw = (response?.bars ?? []).map(toBar);
  const frame = isUS(market) && period !== 'day' ? resampleBars(raw, period as 'week' | 'month') : raw;
  return mergeTodayBar(frame, today ?? null, market, period);
}

/** 非 hook 版 60 分 K（清單批次判讀用） */
export async function loadHourlyBars(market: string, symbol: string): Promise<Bar[]> {
  const response = await marketData.history(market as any, symbol, { interval: '60m', limit: 400 });
  return (response?.bars ?? []).map(toBar);
}
