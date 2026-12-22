/**
 * 當沖條件檢核：把當沖操盤、即時報價的價量與內外盤整理成「條件過了幾項、還缺哪一項」，
 * 全過才給建議進場區間、停損、目標；另外放開盤冷靜期、當沖部位損益與移動停利。
 * 這裡是純函式，畫面只負責把資料餵進來。
 */
import type { Bar } from './indicators';
import type { FourLines } from './intraday';
import { fourLineZone } from './intraday';
import { isUS, marketClock, marketOpen } from './markets';
import { fmtTickPrice, roundToTick, tickSize } from './tickFormat';

export type DayTradeSide = 'long' | 'short';
export type DayTradeStatus = 'enter' | 'wait' | 'guard' | 'idle';
export type ConditionKey = 'vwap' | 'trend' | 'volumePrice' | 'orderFlow' | 'volume' | 'breakout';

export interface DayTradeThresholds {
  /** 外盤比／內盤比門檻（0.55＝55%） */
  orderFlowRatio: number;
  /** 量能夠：當根量 ≥ 前 20 根均量的幾倍 */
  volumeMultiple: number;
  /** 預估今日量 ≥ 昨日量的幾倍 */
  estimatedVolumeRatio: number;
  /** 開盤後幾分鐘內不發訊號 */
  openGuardMinutes: number;
  /** 移動停利：從進場後最高／最低價回落幾 % */
  trailingPct: number;
  /** 目標價＝進場價到停損距離的幾倍 */
  targetRMultiple: number;
  /** 離均價線超過幾 % 不追 */
  maxChasePct: number;
}

export const DEFAULT_DAYTRADE_THRESHOLDS: DayTradeThresholds = {
  orderFlowRatio: 0.55,
  volumeMultiple: 1.5,
  estimatedVolumeRatio: 1,
  openGuardMinutes: 35,
  trailingPct: 0.8,
  targetRMultiple: 2,
  maxChasePct: 2,
};

const finitePositive = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function parseDayTradeThresholds(raw: unknown): DayTradeThresholds {
  const text = String(raw ?? '').trim();
  if (!text) return { ...DEFAULT_DAYTRADE_THRESHOLDS };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_DAYTRADE_THRESHOLDS };
    const d = DEFAULT_DAYTRADE_THRESHOLDS;
    return {
      orderFlowRatio: Math.min(0.95, finitePositive(parsed.orderFlowRatio, d.orderFlowRatio)),
      volumeMultiple: finitePositive(parsed.volumeMultiple, d.volumeMultiple),
      estimatedVolumeRatio: finitePositive(parsed.estimatedVolumeRatio, d.estimatedVolumeRatio),
      openGuardMinutes: Math.min(120, Math.max(0, Number.isFinite(Number(parsed.openGuardMinutes)) ? Number(parsed.openGuardMinutes) : d.openGuardMinutes)),
      trailingPct: finitePositive(parsed.trailingPct, d.trailingPct),
      targetRMultiple: finitePositive(parsed.targetRMultiple, d.targetRMultiple),
      maxChasePct: finitePositive(parsed.maxChasePct, d.maxChasePct),
    };
  } catch {
    return { ...DEFAULT_DAYTRADE_THRESHOLDS };
  }
}

/** 即時報價需要的最小欄位（當沖操盤的 QuoteView 直接符合）。 */
export interface DayTradeQuote {
  price: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  averagePrice?: number | null;
  totalVolume?: number | null;
  yesterdayVolume?: number | null;
  outerVolume?: number | null;
  innerVolume?: number | null;
  sidesDate?: string | null;
  tradeDate?: string | null;
}

export interface ConditionItem {
  key: ConditionKey;
  label: string;
  /** true 過、false 沒過、null 這項不適用（例如美股沒有內外盤） */
  pass: boolean | null;
  detail: string;
}

export interface DayTradeLevels {
  entryLow: number;
  entryHigh: number;
  stop: number;
  target: number;
}

export interface DayTradeCheck {
  ok: boolean;
  reason: string;
  side: DayTradeSide;
  sideLabel: string;
  status: DayTradeStatus;
  statusLabel: string;
  passed: number;
  total: number;
  allPass: boolean;
  items: ConditionItem[];
  missing: string[];
  levels: DayTradeLevels | null;
  inGuard: boolean;
  guardUntil: string;
  todayOpen: number | null;
  todayHigh: number | null;
  todayLow: number | null;
  breakHigh: boolean;
  breakLow: boolean;
}

const SIDE_LABEL: Record<DayTradeSide, string> = { long: '多方', short: '空方' };

const MINUTES_OF_SESSION = 390; // 台股 09:00–13:30、美股 09:30–16:00 都是 390 分鐘
const openMinutesOf = (market: string): number => (isUS(market) ? 570 : 540);

const hhmm = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const barEndMinutes = (bar: Bar, zone: string): number | null => {
  if (bar.at && bar.at.length >= 16) {
    const h = Number(bar.at.slice(11, 13));
    const m = Number(bar.at.slice(14, 16));
    if (Number.isFinite(h) && Number.isFinite(m)) return h * 60 + m;
  }
  if (bar.ts) {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(bar.ts * 1000));
    const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
    const minutes = get('hour') * 60 + get('minute');
    return Number.isFinite(minutes) ? minutes : null;
  }
  return null;
};

const emptyCheck = (reason: string): DayTradeCheck => ({
  ok: false,
  reason,
  side: 'long',
  sideLabel: '多方',
  status: 'idle',
  statusLabel: '資料不足',
  passed: 0,
  total: 0,
  allPass: false,
  items: [],
  missing: [],
  levels: null,
  inGuard: false,
  guardUntil: '',
  todayOpen: null,
  todayHigh: null,
  todayLow: null,
  breakHigh: false,
  breakLow: false,
});

interface TodayStats {
  today: string;
  todayOpen: number | null;
  todayHigh: number | null;
  todayLow: number | null;
  todayVolume: number;
  yesterdayVolume: number | null;
  elapsed: number;
  clock: { ymd: string; minutes: number; weekday: number };
  live: boolean;
  inGuard: boolean;
  guardUntil: string;
}

function todayStats(barList: Bar[], quote: DayTradeQuote | null | undefined, market: string, thresholds: DayTradeThresholds): TodayStats | null {
  if (!barList.length) return null;
  const last = barList[barList.length - 1];
  const today = last.date;
  if (!today) return null;
  const todayBars = barList.filter(bar => bar.date === today);
  if (!todayBars.length) return null;
  const quoteToday = !!quote && quote.tradeDate === today;
  let todayOpen = todayBars[0].open || todayBars[0].close;
  if (quoteToday && Number.isFinite(Number(quote?.open)) && Number(quote?.open) > 0) todayOpen = Number(quote?.open);
  let todayHigh = Math.max(...todayBars.map(bar => bar.high));
  let todayLow = Math.min(...todayBars.map(bar => bar.low));
  if (quoteToday && Number.isFinite(Number(quote?.high)) && Number(quote?.high) > 0) todayHigh = Math.max(todayHigh, Number(quote?.high));
  if (quoteToday && Number.isFinite(Number(quote?.low)) && Number(quote?.low) > 0) todayLow = Math.min(todayLow, Number(quote?.low));
  const todayVolume = todayBars.reduce((sum, bar) => sum + bar.volume, 0);

  // 昨日量：優先拿報價的昨量，沒有再拿分 K 裡前一個交易日的總量
  let yesterdayVolume: number | null = null;
  if (Number.isFinite(Number(quote?.yesterdayVolume)) && Number(quote?.yesterdayVolume) > 0) yesterdayVolume = Number(quote?.yesterdayVolume);
  if (yesterdayVolume === null) {
    const prevDates = [...new Set(barList.map(bar => bar.date).filter(date => date < today))];
    if (prevDates.length) {
      const prev = prevDates[prevDates.length - 1];
      const sum = barList.filter(bar => bar.date === prev).reduce((acc, bar) => acc + bar.volume, 0);
      if (sum > 0) yesterdayVolume = sum;
    }
  }

  const clock = marketClock(market);
  const live = marketOpen(market, clock) && clock.ymd === today;
  const openMin = openMinutesOf(market);
  const guardMin = thresholds.openGuardMinutes;
  const guardUntil = hhmm(openMin + guardMin);
  const inGuard = live && clock.minutes >= openMin && clock.minutes < openMin + guardMin;

  let elapsed = MINUTES_OF_SESSION;
  if (live) {
    elapsed = Math.min(MINUTES_OF_SESSION, Math.max(1, clock.minutes - openMin));
  } else {
    const end = barEndMinutes(last, fourLineZone(market));
    if (end !== null && end > openMin) elapsed = Math.min(MINUTES_OF_SESSION, Math.max(1, end - openMin));
  }
  const sessionEnd = openMin + MINUTES_OF_SESSION;
  if (clock.ymd === today && clock.minutes >= sessionEnd) elapsed = MINUTES_OF_SESSION;

  return { today, todayOpen, todayHigh, todayLow, todayVolume, yesterdayVolume, elapsed, clock, live, inGuard, guardUntil };
}

interface SideItems {
  items: ConditionItem[];
  passed: number;
  total: number;
  missing: string[];
}

function buildSideItems(side: DayTradeSide, bars: Bar[], lines: FourLines, quote: DayTradeQuote | null | undefined, stats: TodayStats, market: string, thresholds: DayTradeThresholds, close: number): SideItems {
  const i = bars.length - 1;
  const vwap = lines.vwap[i];
  const fast = lines.fast[i];
  const slow = lines.slow[i];
  const volumePrice = lines.volumePrice[i];
  const isLong = side === 'long';
  const items: ConditionItem[] = [];

  // 1. 均價線
  if (vwap !== null && vwap !== undefined && Number.isFinite(vwap)) {
    const pass = isLong ? close > vwap : close < vwap;
    const diffPct = ((close - vwap) / vwap) * 100;
    items.push({
      key: 'vwap',
      label: isLong ? '站上均價線' : '跌破均價線',
      pass,
      detail: `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%`,
    });
  } else {
    items.push({ key: 'vwap', label: isLong ? '站上均價線' : '跌破均價線', pass: false, detail: '—' });
  }

  // 2. 四線排列（快線 vs 慢線）
  if (fast !== null && fast !== undefined && slow !== null && slow !== undefined && Number.isFinite(fast) && Number.isFinite(slow)) {
    const pass = isLong ? fast > slow : fast < slow;
    items.push({ key: 'trend', label: isLong ? '快線在慢線上方' : '快線在慢線下方', pass, detail: fast > slow ? '快 > 慢' : fast < slow ? '快 < 慢' : '同價' });
  } else {
    items.push({ key: 'trend', label: isLong ? '快線在慢線上方' : '快線在慢線下方', pass: false, detail: '—' });
  }

  // 3. 量價線 vs 均價線（四線的最後一條，移植時漏掉，補回）
  if (volumePrice !== null && volumePrice !== undefined && Number.isFinite(volumePrice) && vwap !== null && vwap !== undefined && Number.isFinite(vwap)) {
    const pass = isLong ? volumePrice > vwap : volumePrice < vwap;
    items.push({ key: 'volumePrice', label: isLong ? '量價線在均價線上方' : '量價線在均價線下方', pass, detail: volumePrice > vwap ? '量價 > 均價' : volumePrice < vwap ? '量價 < 均價' : '同價' });
  } else {
    items.push({ key: 'volumePrice', label: isLong ? '量價線在均價線上方' : '量價線在均價線下方', pass: false, detail: '—' });
  }

  // 4. 外盤比／內盤比（只有台股上市櫃有內外盤，美股不適用）
  const outer = Number(quote?.outerVolume);
  const inner = Number(quote?.innerVolume);
  const sidesDate = quote?.sidesDate ?? '';
  const sidesFresh = !sidesDate || sidesDate === stats.today;
  if (Number.isFinite(outer) && Number.isFinite(inner) && outer + inner > 0 && sidesFresh) {
    const outerRatio = outer / (outer + inner);
    const ratio = isLong ? outerRatio : 1 - outerRatio;
    items.push({
      key: 'orderFlow',
      label: isLong ? '外盤比' : '內盤比',
      pass: ratio >= thresholds.orderFlowRatio - 1e-9,
      detail: `${isLong ? '外盤' : '內盤'} ${Math.round(ratio * 100)}%`,
    });
  } else {
    items.push({ key: 'orderFlow', label: isLong ? '外盤比' : '內盤比', pass: null, detail: '不適用' });
  }

  // 5. 量能夠：當根量倍數，或預估今日量達到昨日量
  const lastBar = bars[i];
  const prevBars = bars.slice(Math.max(0, i - 20), i);
  const avgPrev = prevBars.length >= 5 ? prevBars.reduce((sum, bar) => sum + bar.volume, 0) / prevBars.length : 0;
  const volRatio = avgPrev > 0 ? lastBar.volume / avgPrev : null;
  const estRatio = stats.yesterdayVolume && stats.yesterdayVolume > 0
    ? (stats.todayVolume * (MINUTES_OF_SESSION / stats.elapsed)) / stats.yesterdayVolume
    : null;
  const byBar = volRatio !== null && volRatio >= thresholds.volumeMultiple;
  const byEst = estRatio !== null && estRatio >= thresholds.estimatedVolumeRatio;
  const volumePass = byBar || byEst;
  let volumeDetail = '—';
  if (byBar && volRatio !== null) volumeDetail = `${volRatio.toFixed(1)} 倍均量`;
  else if (byEst && estRatio !== null) volumeDetail = `預估 ${estRatio.toFixed(1)} 倍昨量`;
  else if (volRatio !== null) volumeDetail = `${volRatio.toFixed(1)} 倍均量`;
  else if (estRatio !== null) volumeDetail = `預估 ${estRatio.toFixed(1)} 倍昨量`;
  items.push({ key: 'volume', label: '量能夠', pass: volumePass, detail: volumeDetail });

  // 6. 創當日新高／新低
  const tick = tickSize(market, close);
  const eps = tick * 0.001;
  const breakHigh = stats.todayHigh !== null && close >= stats.todayHigh - eps;
  const breakLow = stats.todayLow !== null && close <= stats.todayLow + eps;
  items.push({
    key: 'breakout',
    label: isLong ? '創當日新高' : '創當日新低',
    pass: isLong ? breakHigh : breakLow,
    detail: isLong
      ? `日高 ${fmtTickPrice(market, stats.todayHigh)}`
      : `日低 ${fmtTickPrice(market, stats.todayLow)}`,
  });

  const counted = items.filter(item => item.pass !== null);
  const passed = counted.filter(item => item.pass === true).length;
  const missing = counted.filter(item => item.pass === false).map(item => {
    if (item.key === 'vwap') return isLong ? '均價線' : '均價線';
    if (item.key === 'trend') return '四線排列';
    if (item.key === 'volumePrice') return '量價線';
    if (item.key === 'orderFlow') return isLong ? '外盤比' : '內盤比';
    if (item.key === 'volume') return '量能';
    return isLong ? '新高' : '新低';
  });
  return { items, passed, total: counted.length, missing };
}

function buildLevels(side: DayTradeSide, close: number, vwap: number, todayOpen: number | null, market: string, thresholds: DayTradeThresholds): DayTradeLevels | null {
  if (!Number.isFinite(close) || close <= 0 || !Number.isFinite(vwap) || vwap <= 0) return null;
  const tick = tickSize(market, close);
  const chase = thresholds.maxChasePct / 100;
  if (side === 'long') {
    const rawLow = vwap;
    const rawHigh = Math.max(rawLow, Math.min(close, vwap * (1 + chase)));
    const entryLow = roundToTick(market, Math.min(rawLow, rawHigh));
    const entryHigh = roundToTick(market, Math.max(rawLow, rawHigh));
    const candidates = [vwap, todayOpen].filter((value): value is number => value !== null && Number.isFinite(value) && value < close - tick * 0.01);
    const base = candidates.length ? Math.max(...candidates) : close - Math.max(tick, close * 0.01);
    const stop = roundToTick(market, base - tick);
    const mid = (entryLow + entryHigh) / 2;
    const risk = Math.max(tick, mid - stop);
    const target = roundToTick(market, mid + risk * thresholds.targetRMultiple);
    return { entryLow, entryHigh, stop, target };
  }
  const rawHigh = vwap;
  const rawLow = Math.min(rawHigh, Math.max(close, vwap * (1 - chase)));
  const entryLow = roundToTick(market, Math.min(rawLow, rawHigh));
  const entryHigh = roundToTick(market, Math.max(rawLow, rawHigh));
  const candidates = [vwap, todayOpen].filter((value): value is number => value !== null && Number.isFinite(value) && value > close + tick * 0.01);
  const base = candidates.length ? Math.min(...candidates) : close + Math.max(tick, close * 0.01);
  const stop = roundToTick(market, base + tick);
  const mid = (entryLow + entryHigh) / 2;
  const risk = Math.max(tick, stop - mid);
  const target = roundToTick(market, Math.max(tick, mid - risk * thresholds.targetRMultiple));
  return { entryLow, entryHigh, stop, target };
}

/**
 * 一檔股票的當沖條件檢核。
 * 方向跟「現在怎麼看」一致：偏多排列只查多方條件、偏空排列只查空方條件，多空糾結時兩套都算、取過得比較多的一套。
 */
export function buildDayTradeCheck(
  bars: Bar[],
  lines: FourLines | null | undefined,
  quote: DayTradeQuote | null | undefined,
  market: string,
  thresholdsInput?: Partial<DayTradeThresholds> | null,
): DayTradeCheck {
  if (!bars.length || !lines) return emptyCheck('讀不到分鐘 K 資料');
  const thresholds: DayTradeThresholds = { ...DEFAULT_DAYTRADE_THRESHOLDS, ...(thresholdsInput ?? {}) };
  const stats = todayStats(bars, quote, market, thresholds);
  if (!stats) return emptyCheck('讀不到當日分鐘 K');
  const i = bars.length - 1;
  const lastBar = bars[i];
  const close = Number.isFinite(Number(quote?.price)) && Number(quote?.price) > 0 && (!quote?.tradeDate || quote.tradeDate === stats.today)
    ? Number(quote?.price)
    : lastBar.close;
  if (!Number.isFinite(close) || close <= 0) return emptyCheck('還沒有成交價');

  const vwap = lines.vwap[i];
  const fast = lines.fast[i];
  const slow = lines.slow[i];
  const hasLines = vwap !== null && vwap !== undefined && fast !== null && fast !== undefined && slow !== null && slow !== undefined;
  let side: DayTradeSide = 'long';
  if (hasLines) {
    const bull = close > (vwap as number) && (fast as number) > (slow as number);
    const bear = close < (vwap as number) && (fast as number) < (slow as number);
    if (bull && !bear) side = 'long';
    else if (bear && !bull) side = 'short';
    else {
      const longTry = buildSideItems('long', bars, lines, quote, stats, market, thresholds, close);
      const shortTry = buildSideItems('short', bars, lines, quote, stats, market, thresholds, close);
      if (shortTry.passed > longTry.passed) side = 'short';
      else if (shortTry.passed === longTry.passed) side = close < (vwap as number) ? 'short' : 'long';
    }
  }
  const built = buildSideItems(side, bars, lines, quote, stats, market, thresholds, close);
  const allPass = built.total > 0 && built.passed === built.total;
  const inGuard = stats.inGuard;
  const status: DayTradeStatus = inGuard ? 'guard' : allPass ? 'enter' : 'wait';
  const statusLabel = inGuard
    ? `開盤冷靜期・${stats.guardUntil} 後才發訊號`
    : allPass
      ? '可進場'
      : built.passed > 0
        ? `還缺 ${built.total - built.passed} 項`
        : '先別進';

  const levels = buildLevels(side, close, vwap !== null && vwap !== undefined ? vwap : NaN, stats.todayOpen, market, thresholds);
  const tick = tickSize(market, close);
  const eps = tick * 0.001;
  const breakHigh = stats.todayHigh !== null && close >= stats.todayHigh - eps;
  const breakLow = stats.todayLow !== null && close <= stats.todayLow + eps;

  return {
    ok: true,
    reason: '',
    side,
    sideLabel: SIDE_LABEL[side],
    status,
    statusLabel,
    passed: built.passed,
    total: built.total,
    allPass,
    items: built.items,
    missing: built.missing,
    levels,
    inGuard,
    guardUntil: stats.guardUntil,
    todayOpen: stats.todayOpen,
    todayHigh: stats.todayHigh,
    todayLow: stats.todayLow,
    breakHigh,
    breakLow,
  };
}

/** 清單列那一行短字：全過寫可進場，冷靜期寫冷靜期，沒過寫缺哪一項。 */
export function dayTradeShortText(check: DayTradeCheck | null | undefined): string {
  if (!check) return '';
  if (!check.ok) return '資料不足';
  if (check.status === 'guard') return `冷靜期 ${check.guardUntil}`;
  if (check.status === 'enter') return `${check.sideLabel}可進場`;
  if (check.missing.length) return `條件 ${check.passed}/${check.total} · 缺${check.missing[0]}`;
  return `條件 ${check.passed}/${check.total}`;
}

/** 用多檔報價粗篩全市場候選：不需分 K 的四項（均價、內外盤、量能、新高低）。 */
export function coarseDayTradeCount(quote: DayTradeQuote | null | undefined, market: string, thresholdsInput?: Partial<DayTradeThresholds> | null): { side: DayTradeSide; passed: number; total: number } {
  const thresholds: DayTradeThresholds = { ...DEFAULT_DAYTRADE_THRESHOLDS, ...(thresholdsInput ?? {}) };
  const price = Number(quote?.price);
  if (!quote || !Number.isFinite(price) || price <= 0) return { side: 'long', passed: 0, total: 0 };
  const avg = Number(quote.averagePrice);
  const hasVwap = Number.isFinite(avg) && avg > 0;
  const side: DayTradeSide = hasVwap && price < avg ? 'short' : 'long';
  const isLong = side === 'long';
  let passed = 0;
  let total = 0;
  if (hasVwap) {
    total++;
    if (isLong ? price > avg : price < avg) passed++;
  }
  const outer = Number(quote.outerVolume);
  const inner = Number(quote.innerVolume);
  if (Number.isFinite(outer) && Number.isFinite(inner) && outer + inner > 0) {
    total++;
    const ratio = outer / (outer + inner);
    const sideRatio = isLong ? ratio : 1 - ratio;
    if (sideRatio >= thresholds.orderFlowRatio - 1e-9) passed++;
  }
  // 量能：盤中依現在時間估算全天量比昨日量
  const clock = marketClock(market);
  const openMin = openMinutesOf(market);
  if (clock.weekday >= 1 && clock.weekday <= 5 && clock.minutes >= openMin && clock.minutes < openMin + MINUTES_OF_SESSION) {
    const elapsed = Math.max(1, clock.minutes - openMin);
    const tv = Number(quote.totalVolume);
    const yv = Number(quote.yesterdayVolume);
    if (Number.isFinite(tv) && tv > 0 && Number.isFinite(yv) && yv > 0) {
      total++;
      if (tv * (MINUTES_OF_SESSION / elapsed) >= yv * thresholds.estimatedVolumeRatio) passed++;
    }
  }
  const hi = Number(quote.high);
  const lo = Number(quote.low);
  if (Number.isFinite(hi) && hi > 0 && Number.isFinite(lo) && lo > 0) {
    total++;
    const tick = tickSize(market, price);
    const eps = tick * 0.001;
    if (isLong ? price >= hi - eps : price <= lo + eps) passed++;
  }
  return { side, passed, total };
}

// ───────────────────────── 當沖部位 ─────────────────────────

export interface DayTradePosition {
  market: string;
  symbol: string;
  side: DayTradeSide;
  entry: number;
  lots: number;
  stop: number | null;
  target: number | null;
  trailingPct: number;
  day: string;
  openedAt: number;
}

export function parsePositions(raw: unknown): DayTradePosition[] {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item: any) => item && typeof item.market === 'string' && typeof item.symbol === 'string' && (item.side === 'long' || item.side === 'short') && Number(item.entry) > 0 && Number(item.lots) > 0)
      .map((item: any) => ({
        market: String(item.market),
        symbol: String(item.symbol),
        side: item.side as DayTradeSide,
        entry: Number(item.entry),
        lots: Number(item.lots),
        stop: Number.isFinite(Number(item.stop)) && Number(item.stop) > 0 ? Number(item.stop) : null,
        target: Number.isFinite(Number(item.target)) && Number(item.target) > 0 ? Number(item.target) : null,
        trailingPct: Number.isFinite(Number(item.trailingPct)) && Number(item.trailingPct) > 0 ? Number(item.trailingPct) : DEFAULT_DAYTRADE_THRESHOLDS.trailingPct,
        day: String(item.day ?? ''),
        openedAt: Number(item.openedAt) || 0,
      }));
  } catch {
    return [];
  }
}

export function serializePositions(list: DayTradePosition[]): string {
  return JSON.stringify(list);
}

export interface PositionResult {
  price: number;
  pnl: number;
  pnlPct: number;
  marketValue: number;
  stop: number | null;
  target: number | null;
  distStopPct: number | null;
  distTargetPct: number | null;
  hitStop: boolean;
  hitTarget: boolean;
  trailingStop: number | null;
  hitTrailing: boolean;
  warnings: string[];
}

/** 一筆當沖部位的即時損益、停損停利與移動停利（移動停利看進場後到目前的最高／最低價）。 */
export function evaluatePosition(position: DayTradePosition, priceInput: number | null | undefined, bars: Bar[] | null | undefined, market: string): PositionResult | null {
  const price = Number(priceInput);
  if (!Number.isFinite(price) || price <= 0) return null;
  const isLong = position.side === 'long';
  const qty = position.lots * (isUS(market) ? 1 : 1000);
  const pnl = (price - position.entry) * qty * (isLong ? 1 : -1);
  const pnlPct = ((price - position.entry) / position.entry) * 100 * (isLong ? 1 : -1);
  let extreme = position.entry;
  if (bars && bars.length) {
    const dayBars = position.day ? bars.filter(bar => bar.date === position.day) : bars;
    for (const bar of dayBars) {
      extreme = isLong ? Math.max(extreme, bar.high) : Math.min(extreme, bar.low);
    }
  }
  const trailPct = position.trailingPct > 0 ? position.trailingPct : DEFAULT_DAYTRADE_THRESHOLDS.trailingPct;
  const inProfit = isLong ? extreme > position.entry : extreme < position.entry;
  const trailingStop = inProfit
    ? roundToTick(market, isLong ? extreme * (1 - trailPct / 100) : extreme * (1 + trailPct / 100))
    : null;
  const hitStop = position.stop !== null && (isLong ? price <= position.stop : price >= position.stop);
  const hitTarget = position.target !== null && (isLong ? price >= position.target : price <= position.target);
  const hitTrailing = trailingStop !== null && (isLong ? price <= trailingStop : price >= trailingStop);
  const distStopPct = position.stop !== null ? (Math.abs(price - position.stop) / price) * 100 : null;
  const distTargetPct = position.target !== null ? (Math.abs(position.target - price) / price) * 100 : null;
  const warnings: string[] = [];
  if (hitStop && position.stop !== null) warnings.push(`已觸及停損價 ${fmtTickPrice(market, position.stop)}`);
  if (hitTarget && position.target !== null) warnings.push(`已觸及目標價 ${fmtTickPrice(market, position.target)}`);
  if (hitTrailing && trailingStop !== null && !hitStop && !hitTarget) {
    warnings.push(`從${isLong ? '高點' : '低點'}回落超過 ${trailPct}%，移動停利價 ${fmtTickPrice(market, trailingStop)}`);
  }
  return {
    price,
    pnl,
    pnlPct,
    marketValue: price * qty,
    stop: position.stop,
    target: position.target,
    distStopPct,
    distTargetPct,
    hitStop,
    hitTarget,
    trailingStop,
    hitTrailing,
    warnings,
  };
}

export const dayTradePlainNote = '當沖條件：方向跟「現在怎麼看」一致，偏多查多方、偏空查空方，多空糾結兩套都算取過得比較多的一套。六項是站上（跌破）均價線、快線在慢線上方（下方）、量價線在均價線上方（下方）、外盤（內盤）比、量能夠、創當日新高（新低）。開盤 35 分鐘內不發訊號；全過才給進場區間、停損與目標價（停損取均價線與開盤價較近者退一格，目標是風險的 2 倍）。純提醒，不下單。';
