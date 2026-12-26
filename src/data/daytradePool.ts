import { getJson } from './http';
import { finmindDailyBars } from './finmind';
import { marketData } from './marketData';
import { fetchTwseQuotes, runWithConcurrency } from './twse';
import { yahooIntradayBars } from './yahoo';
import { shiftDateString, todayDateString } from './time';
import {
  assignCandidateSide,
  evaluateCandidate,
  parseDayTradeThresholds,
  scorePoolCandidate,
  type CandidateQuote,
  type DayTradeCheck,
  type DayTradeSide,
} from '../lib/daytradeCandidate';
import { getConfig } from '../store/configCore';

/**
 * 每日當沖候選池（前 50）與即時檢核資料組裝。
 * 池：上市成交金額前 240＋上櫃前 120，排除 0 開頭，前一交易日活性篩選後依分數取前 50。
 * 排行／日 K 抓不到或無合格者時，用當日成交金額前段前 50 替代（substitute=true），不空池。
 */

export interface PoolEntry {
  market: 'TWSE' | 'TPEX';
  symbol: string;
  name: string;
  score: number | null;
  yesterdayVolume: number | null;
}

export interface DailyPool {
  date: string;
  substitute: boolean;
  entries: PoolEntry[];
}

const POOL_CACHE_KEY = 'daytrade_pool_v1';

function loadCachedPool(date: string): DailyPool | null {
  try {
    const raw = localStorage.getItem(POOL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.date === date && Array.isArray(parsed.entries) && parsed.entries.length) return parsed as DailyPool;
  } catch { /* 快取壞了就重算 */ }
  return null;
}

function savePool(pool: DailyPool): void {
  try { localStorage.setItem(POOL_CACHE_KEY, JSON.stringify(pool)); } catch { /* 存不進去就每次重算 */ }
}

interface RankRow { market: string; symbol: string; name: string; turnover: number }

async function turnoverRanking(market: 'TWSE' | 'TPEX', limit: number): Promise<RankRow[]> {
  try {
    const result: any = await marketData.rankings(market, { sort: 'turnover', order: 'desc', limit });
    return ((result?.rows ?? []) as any[])
      .map(row => ({
        market,
        symbol: String(row.symbol ?? ''),
        name: String(row.name || row.symbol || ''),
        turnover: Number(row.turnover) || 0,
      }))
      .filter(row => row.symbol && !/^0/.test(row.symbol));
  } catch {
    return [];
  }
}

export async function buildDailyPool(force = false): Promise<DailyPool> {
  const today = todayDateString('Asia/Taipei');
  if (!force) {
    const cached = loadCachedPool(today);
    if (cached) return cached;
  }
  const [twse, tpex] = await Promise.all([turnoverRanking('TWSE', 240), turnoverRanking('TPEX', 120)]);
  const seen = new Set<string>();
  const universe: RankRow[] = [];
  for (const row of [...twse, ...tpex]) {
    const key = `${row.market}:${row.symbol}`;
    if (seen.has(key)) continue;
    seen.add(key);
    universe.push(row);
  }

  const fallback = (): DailyPool => {
    const entries = [...universe]
      .sort((a, b) => b.turnover - a.turnover)
      .slice(0, 50)
      .map(row => ({ market: row.market as PoolEntry['market'], symbol: row.symbol, name: row.name, score: null, yesterdayVolume: null }));
    const pool: DailyPool = { date: today, substitute: true, entries };
    if (entries.length) savePool(pool);
    return pool;
  };
  if (!universe.length) return fallback();

  const start = shiftDateString(today, -55);
  const scored = await runWithConcurrency(
    universe.map(row => async (): Promise<PoolEntry | null> => {
      try {
        const bars = await finmindDailyBars(row.symbol, start);
        const beforeToday = bars.filter(bar => bar.date < today);
        const result = scorePoolCandidate(beforeToday);
        if (!result) return null;
        return {
          market: row.market as PoolEntry['market'],
          symbol: row.symbol,
          name: row.name,
          score: result.score,
          yesterdayVolume: result.yesterdayVolume,
        };
      } catch {
        return null;
      }
    }),
    6,
  );
  const qualified = scored.filter((entry): entry is PoolEntry => entry !== null)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 50);
  if (!qualified.length) return fallback();
  const pool: DailyPool = { date: today, substitute: false, entries: qualified };
  savePool(pool);
  return pool;
}

// ───────────────────────── 當沖資格清單 ─────────────────────────

let marksCache: { date: string; marks: Map<string, string> } | null = null;

/** 當沖標的註記：上市走證交所 OpenAPI、上櫃走櫃買 OpenAPI；清單內給 'A'，暫停先賣後買給 'B'（只能做多）。 */
export async function loadDayTradeMarks(): Promise<Map<string, string>> {
  const today = todayDateString('Asia/Taipei');
  if (marksCache?.date === today) return marksCache.marks;
  const marks = new Map<string, string>();
  const [twse, tpex] = await Promise.allSettled([
    getJson<any[]>('https://openapi.twse.com.tw/v1/exchangeReport/TWTB4U', {}, 20000),
    getJson<any[]>('https://www.tpex.org.tw/openapi/v1/tpex_securities', {}, 20000),
  ]);
  if (twse.status === 'fulfilled' && Array.isArray(twse.value)) {
    for (const row of twse.value) {
      const code = String(row?.Code ?? '').trim();
      if (!code) continue;
      const suspension = String(row?.Suspension ?? '').trim();
      marks.set(`TWSE:${code}`, suspension && suspension !== '—' ? 'B' : 'A');
    }
  }
  if (tpex.status === 'fulfilled' && Array.isArray(tpex.value)) {
    for (const row of tpex.value) {
      const code = String(row?.SecuritiesCompanyCode ?? row?.Code ?? row?.['證券代號'] ?? '').trim();
      if (!code) continue;
      const suspension = String(row?.Suspension ?? row?.['暫停現股賣出後現款買進當沖註記'] ?? row?.Mark ?? '').trim();
      marks.set(`TPEX:${code}`, suspension && suspension !== '—' ? 'B' : 'A');
    }
  }
  if (marks.size) marksCache = { date: today, marks };
  return marks;
}

// ───────────────────────── 即時檢核 ─────────────────────────

export interface PoolRowResult {
  entry: PoolEntry;
  side: DayTradeSide;
  price: number | null;
  changePercent: number | null;
  check: DayTradeCheck;
}

interface SidesEstimate {
  outer: number;
  inner: number;
  lastVolume: number;
  lastPrice: number;
}

/**
 * 內外盤沒有免費即時來源：用每分鐘掃描的成交量增量做 tick-rule 分類累計
 * （成交價貼賣價算外盤、貼買價算內盤）。累計分類量不到總量 30% 就視為資料不足（寧缺勿推）。
 */
const sidesEstimates = new Map<string, SidesEstimate>();
let sidesDate = '';

function updateSides(key: string, quote: CandidateQuote, today: string): { outer: number; inner: number } | null {
  if (sidesDate !== today) {
    sidesEstimates.clear();
    sidesDate = today;
  }
  const price = quote.price ?? 0;
  const volume = quote.totalVolume ?? 0;
  if (!(price > 0) || !(volume > 0)) return null;
  const prev = sidesEstimates.get(key);
  if (!prev) {
    sidesEstimates.set(key, { outer: 0, inner: 0, lastVolume: volume, lastPrice: price });
    return null;
  }
  const delta = volume - prev.lastVolume;
  if (delta > 0) {
    const bid = quote.bid1 ?? null;
    const ask = quote.ask1 ?? null;
    if (ask !== null && price >= ask) prev.outer += delta;
    else if (bid !== null && price <= bid) prev.inner += delta;
    else if (price > prev.lastPrice) prev.outer += delta;
    else if (price < prev.lastPrice) prev.inner += delta;
    prev.lastVolume = volume;
    prev.lastPrice = price;
  }
  const classified = prev.outer + prev.inner;
  if (classified <= 0 || classified < volume * 0.3) return null;
  return { outer: prev.outer, inner: prev.inner };
}

/** VWAP 估計：Yahoo 今日 1 分 K 的典型價×量加權。 */
async function estimateVwap(market: string, symbol: string, today: string): Promise<number | null> {
  try {
    const bars = await yahooIntradayBars(market, symbol, '1m');
    const todayBars = bars.filter(bar => bar.date === today && bar.volume > 0);
    if (!todayBars.length) return null;
    let amount = 0;
    let volume = 0;
    for (const bar of todayBars) {
      amount += ((bar.high + bar.low + bar.close) / 3) * bar.volume;
      volume += bar.volume;
    }
    return volume > 0 ? amount / volume : null;
  } catch {
    return null;
  }
}

/** 大盤門檻：加權＋櫃買都站上各自當日分時均價才允許多方；任一缺資料回 null（不擋）。 */
export async function marketLongOk(today: string): Promise<boolean | null> {
  const indexOk = async (symbol: string): Promise<boolean | null> => {
    try {
      // Yahoo 指數代號直接查 chart，market 傳 TWSE 讓時區正確
      const bars = await yahooIntradayBars('TWSE', symbol, '1m');
      const todayBars = bars.filter(bar => bar.date === today && bar.close > 0);
      if (todayBars.length < 2) return null;
      const avg = todayBars.reduce((sum, bar) => sum + bar.close, 0) / todayBars.length;
      return todayBars[todayBars.length - 1].close >= avg;
    } catch {
      return null;
    }
  };
  const [twse, tpex] = await Promise.all([indexOk('^TWII'), indexOk('^TWOII')]);
  if (twse === null || tpex === null) return null;
  return twse && tpex;
}

export function taipeiNow(): { ymd: string; minutes: number; weekday: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    ymd: `${get('year')}${get('month')}${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    weekday: weekdayMap[get('weekday')] ?? 0,
  };
}

/** 掃一輪候選池：刷新報價＋VWAP＋資格，逐檔檢核（只查自己那邊）。 */
export async function scanPool(pool: DailyPool): Promise<PoolRowResult[]> {
  const now = taipeiNow();
  const elapsed = Math.min(270, Math.max(1, now.minutes - 540));
  const thresholds = parseDayTradeThresholds(getConfig().intradayDayTrade);
  const [quotes, marks, longOk] = await Promise.all([
    fetchTwseQuotes(pool.entries.map(entry => ({ market: entry.market, symbol: entry.symbol }))),
    loadDayTradeMarks().catch(() => new Map<string, string>()),
    marketLongOk(now.ymd).catch(() => null),
  ]);
  const rows = await runWithConcurrency(
    pool.entries.map(entry => async (): Promise<PoolRowResult> => {
      const key = `${entry.market}:${entry.symbol}`;
      const raw = quotes[key.toUpperCase()];
      const vwap = raw?.averagePrice ?? (await estimateVwap(entry.market, entry.symbol, now.ymd));
      const quote: CandidateQuote = {
        price: raw?.price ?? null,
        open: raw?.openPrice ?? null,
        high: raw?.highPrice ?? null,
        low: raw?.lowPrice ?? null,
        averagePrice: vwap,
        totalVolume: raw?.totalVolume ?? null,
        yesterdayVolume: entry.yesterdayVolume,
        outerVolume: raw?.sides?.outerVolume ?? null,
        innerVolume: raw?.sides?.innerVolume ?? null,
        sidesDate: raw?.sides?.date ?? null,
        tradeDate: raw?.tradeDate ?? now.ymd,
        changeRate: raw?.changePercent ?? null,
        amount: raw?.amount ?? null,
        amountEstimated: raw?.amountEstimated,
        dayTradeMark: marks.get(key) ?? null,
        bid1: raw?.bid1 ?? null,
        ask1: raw?.ask1 ?? null,
      };
      if (quote.outerVolume === null || quote.innerVolume === null) {
        const estimate = updateSides(key, quote, now.ymd);
        if (estimate) {
          quote.outerVolume = estimate.outer;
          quote.innerVolume = estimate.inner;
          quote.sidesDate = now.ymd;
        }
      }
      const side = assignCandidateSide(quote);
      const check = evaluateCandidate(quote, { elapsedMinutes: elapsed, marketLongOk: longOk, thresholds, side });
      return { entry, side, price: quote.price, changePercent: quote.changeRate ?? null, check };
    }),
    5,
  );
  return rows;
}
