/**
 * 當沖標的引擎（CubeLV plugin 1.8.07 規格）：先分多空、每檔只檢核自己那邊。
 * 純函式、無匯入，畫面與通知共用同一套；缺資料就是 gap（寧缺勿推），不把缺值當通過。
 */

export type DayTradeSide = 'long' | 'short';
export type DayTradeStatus = 'enter' | 'wait' | 'guard' | 'idle';

export interface DayTradeThresholds {
  orderFlowRatio: number;
  volumeMultiple: number;
  estimatedVolumeRatio: number;
  openGuardMinutes: number;
  trailingPct: number;
  targetRMultiple: number;
  maxChasePct: number;
  longChangeMin: number;
  longChangeMax: number;
  shortDropMin: number;
  shortDropMax: number;
  shortChaseDrop: number;
  longOrderFlowRatio: number;
  shortOrderFlowRatio: number;
  minLotsPerMin: number;
  minAmountPerMin: number;
  minEstimatedTurnover: number;
  maxSpreadTicks: number;
}

export const DEFAULT_DAYTRADE_THRESHOLDS: DayTradeThresholds = {
  orderFlowRatio: 0.55,
  volumeMultiple: 1.5,
  estimatedVolumeRatio: 1,
  openGuardMinutes: 35,
  trailingPct: 0.8,
  targetRMultiple: 2,
  maxChasePct: 2,
  longChangeMin: 2.5,
  longChangeMax: 6.5,
  shortDropMin: 2.5,
  shortDropMax: 8,
  shortChaseDrop: 6,
  longOrderFlowRatio: 0.55,
  shortOrderFlowRatio: 0.6,
  minLotsPerMin: 30,
  minAmountPerMin: 4_000_000,
  minEstimatedTurnover: 500_000_000,
  maxSpreadTicks: 1.5,
};

const finitePositive = (value: unknown, fallback: number): number => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

export function parseDayTradeThresholds(raw: unknown): DayTradeThresholds {
  const text = String(raw ?? '').trim();
  const d = DEFAULT_DAYTRADE_THRESHOLDS;
  if (!text) return { ...d };
  try {
    const p = JSON.parse(text);
    if (!p || typeof p !== 'object') return { ...d };
    const out = { ...d };
    (Object.keys(d) as (keyof DayTradeThresholds)[]).forEach(key => {
      if (key === 'openGuardMinutes') {
        const n = Number(p[key]);
        out[key] = Number.isFinite(n) ? Math.min(120, Math.max(0, n)) : d[key];
      } else {
        out[key] = finitePositive(p[key], d[key]);
      }
    });
    out.orderFlowRatio = Math.min(0.95, out.orderFlowRatio);
    out.longOrderFlowRatio = Math.min(0.95, out.longOrderFlowRatio);
    out.shortOrderFlowRatio = Math.min(0.95, out.shortOrderFlowRatio);
    return out;
  } catch {
    return { ...d };
  }
}

/** 台股 session 分鐘數（09:00–13:30）。 */
export const TW_SESSION_MINUTES = 270;

/** 台股跳動單位。 */
export function twTickSize(price: number): number {
  if (!(price > 0)) return 0.01;
  if (price < 10) return 0.01;
  if (price < 50) return 0.05;
  if (price < 100) return 0.1;
  if (price < 500) return 0.5;
  if (price < 1000) return 1;
  return 5;
}

const roundTick = (price: number): number => {
  const tick = twTickSize(price);
  return Math.round(price / tick) * tick;
};

export interface CandidateQuote {
  price: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  /** VWAP／當日均價（估計值由呼叫端標示） */
  averagePrice?: number | null;
  /** 總成交量（張） */
  totalVolume?: number | null;
  yesterdayVolume?: number | null;
  outerVolume?: number | null;
  innerVolume?: number | null;
  sidesDate?: string | null;
  tradeDate?: string | null;
  /** 漲跌幅 % */
  changeRate?: number | null;
  /** 成交金額（元）；缺值時用 price×量估計 */
  amount?: number | null;
  amountEstimated?: boolean;
  /** 當沖註記：非空可當沖；'B' 只能先買後賣（做多） */
  dayTradeMark?: string | null;
  bid1?: number | null;
  ask1?: number | null;
}

export interface ConditionItem {
  key: string;
  label: string;
  pass: boolean;
  detail: string;
  /** 沒過時給通知／清單看的短句 */
  gap: string;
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
}

const SIDE_LABEL: Record<DayTradeSide, string> = { long: '多方', short: '空方' };
const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const pct1 = (v: number): string => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
const wan = (v: number): string => `${Math.round(v / 10000).toLocaleString('zh-TW')}萬`;

/** 先分多空：漲跌幅正負優先，平盤／缺值看現價 vs 均價，都缺預設多方。 */
export function assignCandidateSide(quote: CandidateQuote): DayTradeSide {
  const change = quote.changeRate;
  if (typeof change === 'number' && Number.isFinite(change) && change !== 0) return change > 0 ? 'long' : 'short';
  const price = num(quote.price);
  const avg = num(quote.averagePrice);
  if (price !== null && avg !== null) return price >= avg ? 'long' : 'short';
  return 'long';
}

function buildLevels(side: DayTradeSide, price: number, vwap: number, open: number | null, t: DayTradeThresholds): DayTradeLevels {
  const tick = twTickSize(price);
  const chase = t.maxChasePct / 100;
  if (side === 'long') {
    const entryLow = roundTick(Math.min(vwap, price));
    const entryHigh = roundTick(Math.max(entryLow, Math.min(price, vwap * (1 + chase))));
    const bases = [vwap, open].filter((v): v is number => v !== null && v < price - tick * 0.01);
    const base = bases.length ? Math.max(...bases) : price - Math.max(tick, price * 0.01);
    const stop = roundTick(base - tick);
    const mid = (entryLow + entryHigh) / 2;
    const risk = Math.max(tick, mid - stop);
    return { entryLow, entryHigh, stop, target: roundTick(mid + risk * t.targetRMultiple) };
  }
  const entryHigh = roundTick(Math.max(vwap, price));
  const entryLow = roundTick(Math.min(entryHigh, Math.max(price, vwap * (1 - chase))));
  const bases = [vwap, open].filter((v): v is number => v !== null && v > price + tick * 0.01);
  const base = bases.length ? Math.min(...bases) : price + Math.max(tick, price * 0.01);
  const stop = roundTick(base + tick);
  const mid = (entryLow + entryHigh) / 2;
  const risk = Math.max(tick, stop - mid);
  return { entryLow, entryHigh, stop, target: roundTick(Math.max(tick, mid - risk * t.targetRMultiple)) };
}

export interface EvaluateOptions {
  /** 開盤後經過分鐘（台股 09:00 起算，1..270） */
  elapsedMinutes: number;
  /** 大盤＋櫃買是否同時站上分時均價；null＝缺指數資料，不擋多方 */
  marketLongOk?: boolean | null;
  thresholds?: Partial<DayTradeThresholds> | null;
  /** 強制分邊（候選池先分邊後固定用同一邊）；不給就即時分邊 */
  side?: DayTradeSide;
}

/** 一檔候選的完整檢核：只查自己那邊，全部通過且過開盤 guard 才 enter。 */
export function evaluateCandidate(quote: CandidateQuote, options: EvaluateOptions): DayTradeCheck {
  const t: DayTradeThresholds = { ...DEFAULT_DAYTRADE_THRESHOLDS, ...(options.thresholds ?? {}) };
  const side = options.side ?? assignCandidateSide(quote);
  const isLong = side === 'long';
  const price = num(quote.price);
  const open = num(quote.open);
  const high = num(quote.high);
  const low = num(quote.low);
  const vwap = num(quote.averagePrice);
  const elapsed = Math.min(TW_SESSION_MINUTES, Math.max(1, Math.round(options.elapsedMinutes) || 1));
  const guardUntilMin = 540 + t.openGuardMinutes;
  const guardUntil = `${String(Math.floor(guardUntilMin / 60)).padStart(2, '0')}:${String(guardUntilMin % 60).padStart(2, '0')}`;
  const inGuard = elapsed < t.openGuardMinutes;
  const base: DayTradeCheck = {
    ok: price !== null,
    reason: price === null ? '還沒有成交價' : '',
    side,
    sideLabel: SIDE_LABEL[side],
    status: 'idle',
    statusLabel: '資料不足',
    passed: 0,
    total: 0,
    allPass: false,
    items: [],
    missing: [],
    levels: null,
    inGuard,
    guardUntil,
    todayOpen: open,
    todayHigh: high,
    todayLow: low,
  };
  if (price === null) return base;

  const items: ConditionItem[] = [];
  const add = (key: string, label: string, pass: boolean, detail: string, gap: string) =>
    items.push({ key, label, pass, detail, gap });

  // 漲跌幅區間
  const change = typeof quote.changeRate === 'number' && Number.isFinite(quote.changeRate) ? quote.changeRate : null;
  if (isLong) {
    const pass = change !== null && change >= t.longChangeMin && change <= t.longChangeMax;
    add('change', `漲幅 ${t.longChangeMin}–${t.longChangeMax}%`, pass,
      change === null ? '—' : pct1(change),
      change === null ? '漲幅資料不足' : change < t.longChangeMin ? `漲幅 ${change.toFixed(1)}% 未達 ${t.longChangeMin}%` : `漲幅 ${change.toFixed(1)}% 超過 ${t.longChangeMax}% 不追`);
  } else {
    const drop = change === null ? null : -change;
    const pass = drop !== null && drop >= t.shortDropMin && drop <= t.shortDropMax && drop <= t.shortChaseDrop;
    add('change', `跌幅 ${t.shortDropMin}–${t.shortDropMax}%`, pass,
      change === null ? '—' : pct1(change),
      drop === null ? '跌幅資料不足' : drop > t.shortChaseDrop ? `跌 ${drop.toFixed(1)}%，超過 ${t.shortChaseDrop}% 不追空` : drop < t.shortDropMin ? `跌幅 ${drop.toFixed(1)}% 未達 ${t.shortDropMin}%` : `跌幅 ${drop.toFixed(1)}% 超過 ${t.shortDropMax}%`);
  }

  // 均價線 + 不追價
  if (vwap !== null) {
    const diffPct = ((price - vwap) / vwap) * 100;
    add('vwap', isLong ? '站上均價線' : '跌破均價線', isLong ? price > vwap : price < vwap,
      pct1(diffPct), isLong ? '還沒站上均價線' : '還沒跌破均價線');
    const chasePass = isLong ? diffPct <= t.maxChasePct : diffPct >= -t.maxChasePct;
    add('chase', `離均價 ≤${t.maxChasePct}%`, chasePass, pct1(diffPct),
      `離均價 ${Math.abs(diffPct).toFixed(1)}% 太遠，不追`);
  } else {
    add('vwap', isLong ? '站上均價線' : '跌破均價線', false, '—', '均價資料不足');
    add('chase', `離均價 ≤${t.maxChasePct}%`, false, '—', '均價資料不足');
  }

  // 開盤價
  add('open', isLong ? '站上開盤價' : '跌破開盤價',
    open !== null && (isLong ? price > open : price < open),
    open === null ? '—' : pct1(((price - open) / open) * 100),
    open === null ? '開盤價資料不足' : isLong ? '還沒站上開盤價' : '還沒跌破開盤價');

  // 空方加：貼當日低
  if (!isLong) {
    const tick = twTickSize(price);
    add('dayLow', '貼當日低', low !== null && price <= low + tick * 0.5,
      low === null ? '—' : `${low}`, low === null ? '當日低資料不足' : '還沒貼到當日低');
  }

  // 內外盤（寧缺勿推：缺值／過期就是 gap）
  const outer = num(quote.outerVolume);
  const inner = num(quote.innerVolume);
  const sidesFresh = !quote.sidesDate || !quote.tradeDate || quote.sidesDate === quote.tradeDate;
  const flowNeed = isLong ? t.longOrderFlowRatio : t.shortOrderFlowRatio;
  if (outer !== null && inner !== null && outer + inner > 0 && sidesFresh) {
    const ratio = isLong ? outer / (outer + inner) : inner / (outer + inner);
    add('orderFlow', isLong ? '外盤比' : '內盤比', ratio >= flowNeed - 1e-9,
      `${Math.round(ratio * 100)}%`, `${isLong ? '外盤' : '內盤'}比 ${Math.round(ratio * 100)}% 未達 ${Math.round(flowNeed * 100)}%`);
  } else {
    add('orderFlow', isLong ? '外盤比' : '內盤比', false, '無資料', '內外盤資料不足，不推');
  }

  // 量能：預估全天量 vs 昨日量
  const totalVolume = num(quote.totalVolume);
  const yesterdayVolume = num(quote.yesterdayVolume);
  const estVolume = totalVolume !== null ? totalVolume * (TW_SESSION_MINUTES / elapsed) : null;
  if (estVolume !== null && yesterdayVolume !== null) {
    const ratio = estVolume / yesterdayVolume;
    const need = Math.max(t.volumeMultiple, t.estimatedVolumeRatio);
    add('estVolume', `預估量 ≥昨量 ${need} 倍`, ratio >= need - 1e-9,
      `${ratio.toFixed(1)} 倍`, `預估量只有昨量 ${ratio.toFixed(1)} 倍`);
  } else {
    add('estVolume', `預估量 ≥昨量 ${t.volumeMultiple} 倍`, false, '—',
      yesterdayVolume === null ? '昨日量資料不足' : '成交量資料不足');
  }

  // 每分鐘量／金額
  const lotsPerMin = totalVolume !== null ? totalVolume / elapsed : null;
  add('lotsPerMin', `≥${t.minLotsPerMin} 張/分`,
    lotsPerMin !== null && lotsPerMin >= t.minLotsPerMin,
    lotsPerMin === null ? '—' : `${Math.round(lotsPerMin)} 張/分`,
    lotsPerMin === null ? '成交量資料不足' : `每分鐘 ${Math.round(lotsPerMin)} 張太少`);
  const amount = num(quote.amount) ?? (totalVolume !== null ? price * totalVolume * 1000 : null);
  const amountPerMin = amount !== null ? amount / elapsed : null;
  add('amountPerMin', `≥${wan(t.minAmountPerMin)}/分`,
    amountPerMin !== null && amountPerMin >= t.minAmountPerMin,
    amountPerMin === null ? '—' : `${wan(amountPerMin)}/分`,
    amountPerMin === null ? '成交金額資料不足' : `每分鐘金額 ${wan(amountPerMin)} 太少`);
  const estTurnover = amount !== null ? amount * (TW_SESSION_MINUTES / elapsed) : null;
  add('estTurnover', `預估成交 ≥${wan(t.minEstimatedTurnover)}`,
    estTurnover !== null && estTurnover >= t.minEstimatedTurnover,
    estTurnover === null ? '—' : wan(estTurnover),
    estTurnover === null ? '成交金額資料不足' : `預估成交金額 ${wan(estTurnover)} 不足`);

  // 買賣價差
  const bid1 = num(quote.bid1);
  const ask1 = num(quote.ask1);
  if (bid1 !== null && ask1 !== null && ask1 >= bid1) {
    const spreadTicks = (ask1 - bid1) / twTickSize(price);
    add('spread', `價差 ≤${t.maxSpreadTicks} tick`, spreadTicks <= t.maxSpreadTicks + 1e-9,
      `${spreadTicks.toFixed(1)} tick`, `買賣價差 ${spreadTicks.toFixed(1)} tick 太大`);
  } else {
    add('spread', `價差 ≤${t.maxSpreadTicks} tick`, false, '—', '買賣價資料不足');
  }

  // 當沖資格
  const mark = String(quote.dayTradeMark ?? '').trim();
  if (!mark) {
    add('dayTradeMark', '可當沖', false, '—', '不在當沖標的清單');
  } else if (!isLong && mark.toUpperCase() === 'B') {
    add('dayTradeMark', '可當沖', false, '只能做多', '只能先買後賣，不能做空當沖');
  } else {
    add('dayTradeMark', '可當沖', true, mark, '');
  }

  // 大盤門檻（只擋多方；缺指數資料不擋）
  if (isLong && options.marketLongOk === false) {
    add('market', '大盤站上分時均價', false, '未站上', '大盤與櫃買還沒同時站上分時均價');
  } else if (isLong && options.marketLongOk === true) {
    add('market', '大盤站上分時均價', true, '已站上', '');
  }

  const passed = items.filter(item => item.pass).length;
  const allPass = passed === items.length;
  const status: DayTradeStatus = inGuard ? 'guard' : allPass ? 'enter' : 'wait';
  return {
    ...base,
    status,
    statusLabel: inGuard ? `開盤冷靜期・${guardUntil} 後才發訊號` : allPass ? '可進場' : `還缺 ${items.length - passed} 項`,
    passed,
    total: items.length,
    allPass,
    items,
    missing: items.filter(item => !item.pass).map(item => item.gap).filter(Boolean),
    levels: vwap !== null ? buildLevels(side, price, vwap, open, t) : null,
  };
}

/** 清單列短字。 */
export function dayTradeShortText(check: DayTradeCheck | null | undefined): string {
  if (!check) return '';
  if (!check.ok) return '資料不足';
  if (check.status === 'guard') return `冷靜期 ${check.guardUntil}`;
  if (check.status === 'enter') return `${check.sideLabel}可進場`;
  return `條件 ${check.passed}/${check.total}`;
}

export const dayTradePlainNote = '當沖標的：每日先用前一交易日活性（成交金額、振幅、量比、5 日與 20 日漲幅）選出前 50 檔，先依漲跌分多空，每檔只檢核自己那邊的漲跌幅區間、均價線、開盤價、內外盤、量能、價差與當沖資格；開盤 35 分鐘內不發訊號，全部通過才給進場區間、停損與目標。內外盤沒有可靠資料時不推。純提醒，不下單。';

// ───────────────────────── 每日標的池 ─────────────────────────

export interface DailyBarLite {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** 張 */
  volume: number;
  flag?: string;
}

export interface PoolScore {
  score: number;
  prevTurnover: number;
  amplitudePct: number;
  volumeRatio: number;
  gain5Pct: number;
  gain20Pct: number;
  yesterdayVolume: number;
}

/**
 * 前一交易日活性篩選＋分數。bars 只含今天以前、由舊到新；flag='range' 的 bar 跳過。
 * 全過才回分數，任一不過回 null。
 */
export function scorePoolCandidate(barsInput: DailyBarLite[]): PoolScore | null {
  const bars = barsInput.filter(bar => bar.flag !== 'range' && bar.close > 0 && bar.volume >= 0);
  if (bars.length < 21) return null;
  const prev = bars[bars.length - 1];
  const prevPrev = bars[bars.length - 2];
  if (!(prevPrev.close > 0)) return null;
  const prevTurnover = prev.close * prev.volume * 1000;
  if (prevTurnover < 800_000_000) return null;
  const amplitudePct = ((prev.high - prev.low) / prevPrev.close) * 100;
  if (amplitudePct < 6.5) return null;
  const last20 = bars.slice(-20);
  const avg20 = last20.reduce((sum, bar) => sum + bar.volume, 0) / last20.length;
  if (!(avg20 > 0)) return null;
  const volumeRatio = prev.volume / avg20;
  if (volumeRatio < 1.0) return null;
  const gain5Pct = (prev.close / bars[bars.length - 6].close - 1) * 100;
  const gain20Pct = (prev.close / bars[bars.length - 21].close - 1) * 100;
  if (!(gain5Pct > 0) || !(gain20Pct > 0)) return null;
  const score = amplitudePct * Math.max(0.1, volumeRatio) * (1 + gain5Pct / 10) * (1 + gain20Pct / 20);
  return { score, prevTurnover, amplitudePct, volumeRatio, gain5Pct, gain20Pct, yesterdayVolume: prev.volume };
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

interface BarLite { date: string; high: number; low: number }

/** 一筆當沖部位的即時損益、停損停利與移動停利。 */
export function evaluatePosition(
  position: DayTradePosition,
  priceInput: number | null | undefined,
  bars: BarLite[] | null | undefined,
  market: string,
): PositionResult | null {
  const price = Number(priceInput);
  if (!Number.isFinite(price) || price <= 0) return null;
  const isLong = position.side === 'long';
  const isUsMarket = market === 'NASDAQ' || market === 'NYSE' || market === 'AMEX';
  const qty = position.lots * (isUsMarket ? 1 : 1000);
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
    ? (isUsMarket ? Math.round((isLong ? extreme * (1 - trailPct / 100) : extreme * (1 + trailPct / 100)) * 100) / 100
      : roundTick(isLong ? extreme * (1 - trailPct / 100) : extreme * (1 + trailPct / 100)))
    : null;
  const hitStop = position.stop !== null && (isLong ? price <= position.stop : price >= position.stop);
  const hitTarget = position.target !== null && (isLong ? price >= position.target : price <= position.target);
  const hitTrailing = trailingStop !== null && (isLong ? price <= trailingStop : price >= trailingStop);
  const warnings: string[] = [];
  if (hitStop && position.stop !== null) warnings.push(`已觸及停損價 ${position.stop}`);
  if (hitTarget && position.target !== null) warnings.push(`已觸及目標價 ${position.target}`);
  if (hitTrailing && trailingStop !== null && !hitStop && !hitTarget) {
    warnings.push(`從${isLong ? '高點' : '低點'}回落超過 ${trailPct}%，移動停利價 ${trailingStop}`);
  }
  return {
    price,
    pnl,
    pnlPct,
    marketValue: price * qty,
    stop: position.stop,
    target: position.target,
    distStopPct: position.stop !== null ? (Math.abs(price - position.stop) / price) * 100 : null,
    distTargetPct: position.target !== null ? (Math.abs(position.target - price) / price) * 100 : null,
    hitStop,
    hitTarget,
    trailingStop,
    hitTrailing,
    warnings,
  };
}
