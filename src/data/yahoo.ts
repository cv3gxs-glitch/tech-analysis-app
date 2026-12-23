import { getJson } from './http';
import { isUSMarket, partsInZone, zoneOf } from './time';
import type { Bar } from '../lib/indicators';
import type { StockEntry } from './finmind';

/** Yahoo Finance：美股日 K、台股與美股的分鐘 K（含 60 分 K）、美股即時報價與美股代號搜尋。 */
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
  Accept: 'application/json',
};

export function yahooSymbol(market: string, symbol: string): string | null {
  if (symbol.startsWith('^')) return symbol;
  if (market === 'TWSE') return `${symbol}.TW`;
  if (market === 'TPEX') return `${symbol}.TWO`;
  if (isUSMarket(market)) return symbol;
  return null;
}

interface ChartResult {
  meta: Record<string, any>;
  timestamp?: number[];
  indicators?: {
    quote?: Array<Record<string, Array<number | null>>>;
    adjclose?: Array<{ adjclose?: Array<number | null> }>;
  };
}

let yahooCooldownUntil = 0;
let yahooQueue: Promise<unknown> = Promise.resolve();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Yahoo 一次只放一個請求出去，連續 429 會冷卻一段時間再試 */
function yahooGet<T>(path: string, timeoutMs = 20000): Promise<T> {
  const run = async (): Promise<T> => {
    const now = Date.now();
    if (yahooCooldownUntil > now) {
      throw new Error('Yahoo 暫時限制查詢次數，稍後會自動重試');
    }
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const host = attempt % 2 === 0 ? 'https://query1.finance.yahoo.com' : 'https://query2.finance.yahoo.com';
      try {
        return await getJson<T>(`${host}${path}`, HEADERS, timeoutMs);
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : String(error);
        if (!/HTTP (429|5\d\d)|abort|timeout|timed out|NetworkError|Failed to fetch/i.test(message)) throw error;
        if (/HTTP 429/.test(message)) yahooCooldownUntil = Date.now() + 20000;
        await sleep(700 * (attempt + 1));
        if (yahooCooldownUntil > Date.now()) break;
      }
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(/HTTP 429/.test(message) ? 'Yahoo 暫時限制查詢次數，稍後會自動重試' : message);
  };
  const next = yahooQueue.then(run, run);
  yahooQueue = next.catch(() => undefined);
  return next;
}

async function yahooChart(symbol: string, query: string): Promise<ChartResult> {
  const data = await yahooGet<any>(`/v8/finance/chart/${encodeURIComponent(symbol)}?${query}`);
  const result = data?.chart?.result?.[0];
  if (!result) {
    const description = data?.chart?.error?.description;
    throw new Error(description ? `Yahoo 行情：${description}` : 'Yahoo 沒有回傳這檔的資料');
  }
  return result as ChartResult;
}

/** 美股日 K；台股不用這裡（日和週月 K 走 FinMind），但留著給需要的市場用。 */
export async function yahooDailyBars(market: string, symbol: string, range: string): Promise<Bar[]> {
  const target = yahooSymbol(market, symbol);
  if (!target) return [];
  const result = await yahooChart(target, `range=${range}&interval=1d&events=div%2Csplit`);
  const timestamps = result.timestamp ?? [];
  const quote = (result.indicators?.quote?.[0] ?? {}) as Record<string, Array<number | null>>;
  const adjusted = result.indicators?.adjclose?.[0]?.adjclose;
  const zone = zoneOf(market);
  const us = isUSMarket(market);
  const out = new Map<string, Bar>();
  for (let i = 0; i < timestamps.length; i++) {
    const close = Number(quote.close?.[i]);
    const open = Number(quote.open?.[i]);
    const high = Number(quote.high?.[i]);
    const low = Number(quote.low?.[i]);
    if (!(close > 0) || !(open > 0) || !(high > 0) || !(low > 0)) continue;
    let factor = 1;
    const adjValue = adjusted ? Number(adjusted[i]) : NaN;
    if (Number.isFinite(adjValue) && adjValue > 0) factor = adjValue / close;
    const rawVolume = Number(quote.volume?.[i] ?? 0);
    const volume = us ? Math.round(rawVolume) : Math.round(rawVolume / 1000);
    const parts = partsInZone(timestamps[i], zone);
    out.set(parts.ymd, {
      date: parts.ymd,
      open: open * factor,
      high: high * factor,
      low: low * factor,
      close: close * factor,
      volume,
    });
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** 分鐘 K：1m 抓最近 5 天、5m／15m 抓最近 1 個月、60m 抓最近 3 個月。台股成交量換算成張。 */
export async function yahooIntradayBars(
  market: string,
  symbol: string,
  interval: '1m' | '5m' | '15m' | '60m',
): Promise<Bar[]> {
  const target = yahooSymbol(market, symbol);
  if (!target) return [];
  const range = interval === '1m' ? '5d' : interval === '60m' ? '3mo' : '1mo';
  const result = await yahooChart(target, `range=${range}&interval=${interval}&includePrePost=false`);
  const timestamps = result.timestamp ?? [];
  const quote = (result.indicators?.quote?.[0] ?? {}) as Record<string, Array<number | null>>;
  const zone = zoneOf(market);
  const us = isUSMarket(market);
  const bars: Bar[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const close = Number(quote.close?.[i]);
    const open = Number(quote.open?.[i]);
    const high = Number(quote.high?.[i]);
    const low = Number(quote.low?.[i]);
    if (!(close > 0) || !(open > 0) || !(high > 0) || !(low > 0)) continue;
    const parts = partsInZone(timestamps[i], zone);
    const rawVolume = Number(quote.volume?.[i] ?? 0);
    const volume = us ? Math.round(rawVolume) : Math.round(rawVolume / 1000);
    bars.push({
      date: parts.ymd,
      at: parts.at,
      ts: timestamps[i],
      open,
      high,
      low,
      close,
      volume,
    });
  }
  return bars;
}

export interface RawQuote {
  market: string;
  symbol: string;
  name: string;
  price: number | null;
  changePercent: number | null;
  totalVolume: number | null;
  tradeDate: string | null;
  receivedAt: string;
  sequence: number;
  openPrice: number | null;
  highPrice: number | null;
  lowPrice: number | null;
  averagePrice: number | null;
  yesterdayVolume: number | null;
  sides?: { outerVolume?: number | null; innerVolume?: number | null; date?: string | null } | null;
  bid1?: number | null;
  ask1?: number | null;
  /** 成交金額（元）；amountEstimated=true 表示 price×量估計 */
  amount?: number | null;
  amountEstimated?: boolean;
  dayTradeMark?: string | null;
}

function quoteFromChart(market: string, symbol: string, result: ChartResult, fallbackName?: string): RawQuote {
  const meta = result.meta ?? {};
  const priceValue = Number(meta.regularMarketPrice);
  const prevValue = Number(meta.previousClose ?? meta.chartPreviousClose);
  const timestamps = result.timestamp ?? [];
  const quote = (result.indicators?.quote?.[0] ?? {}) as Record<string, Array<number | null>>;
  const zone = zoneOf(market);
  let openPrice: number | null = null;
  const time = Number(meta.regularMarketTime ?? Math.floor(Date.now() / 1000));
  const tradeParts = partsInZone(time, zone);
  for (let i = 0; i < timestamps.length; i++) {
    const parts = partsInZone(timestamps[i], zone);
    if (parts.ymd !== tradeParts.ymd) continue;
    const open = Number(quote.open?.[i]);
    if (open > 0) {
      openPrice = open;
      break;
    }
  }
  const rawVolume = Number(meta.regularMarketVolume);
  return {
    market,
    symbol,
    name: String(meta.shortName || meta.longName || fallbackName || symbol),
    price: Number.isFinite(priceValue) && priceValue > 0 ? priceValue : null,
    changePercent: Number.isFinite(priceValue) && Number.isFinite(prevValue) && prevValue > 0 ? ((priceValue - prevValue) / prevValue) * 100 : null,
    totalVolume: Number.isFinite(rawVolume) && rawVolume >= 0 ? rawVolume : null,
    tradeDate: tradeParts.ymd,
    receivedAt: new Date().toISOString(),
    sequence: 0,
    openPrice,
    highPrice: Number.isFinite(Number(meta.regularMarketDayHigh)) ? Number(meta.regularMarketDayHigh) : null,
    lowPrice: Number.isFinite(Number(meta.regularMarketDayLow)) ? Number(meta.regularMarketDayLow) : null,
    averagePrice: null,
    yesterdayVolume: null,
  };
}

/** 美股即時報價（Yahoo 1 日走勢的 meta） */
export async function yahooQuote(market: string, symbol: string): Promise<RawQuote> {
  const target = yahooSymbol(market, symbol);
  if (!target) throw new Error('這個市場沒有即時報價');
  const result = await yahooChart(target, 'range=1d&interval=5m&includePrePost=false');
  return quoteFromChart(market, symbol, result);
}

/** 一次查多檔美股報價（Yahoo spark 合併查詢，省請求次數）；合併失敗就改一檔一檔查 */
export async function yahooQuotes(market: string, symbols: string[]): Promise<Record<string, RawQuote>> {
  const out: Record<string, RawQuote> = {};
  const targets = symbols.map(symbol => ({ symbol, target: yahooSymbol(market, symbol) })).filter(item => !!item.target);
  if (!targets.length) return out;
  if (targets.length > 1) {
    try {
      const list = targets.map(item => encodeURIComponent(item.target as string)).join(',');
      const data = await yahooGet<any>(`/v7/finance/spark?symbols=${list}&range=1d&interval=5m&includePrePost=false`);
      const results = Array.isArray(data?.spark?.result) ? data.spark.result : [];
      for (const item of results) {
        const sym = String(item?.symbol ?? '');
        const matched = targets.find(entry => entry.target === sym || entry.symbol === sym);
        const chart = item?.response?.[0];
        if (matched && chart) out[matched.symbol] = quoteFromChart(market, matched.symbol, chart as ChartResult);
      }
      if (Object.keys(out).length === targets.length) return out;
    } catch {
      // 合併查詢不順就退到逐檔
    }
  }
  const missing = targets.filter(item => !out[item.symbol]);
  for (const item of missing) {
    try {
      out[item.symbol] = await yahooQuote(market, item.symbol);
    } catch (error) {
      if (/限制查詢次數/.test(error instanceof Error ? error.message : String(error))) throw error;
    }
  }
  return out;
}

const US_EXCHANGE: Record<string, string> = {
  NMS: 'NASDAQ',
  NGM: 'NASDAQ',
  NCM: 'NASDAQ',
  NYQ: 'NYSE',
  ASE: 'AMEX',
  PCX: 'AMEX',
};

/** 美股代號與名稱搜尋（Yahoo 搜尋），只留那斯達克、紐約與美交所的股票與 ETF */
export async function yahooSearchUS(query: string): Promise<StockEntry[]> {
  const data = await yahooGet<any>(`/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=20&newsCount=0`, 15000);
  const quotes = Array.isArray(data?.quotes) ? data.quotes : [];
  const out: StockEntry[] = [];
  for (const item of quotes) {
    const type = String(item?.quoteType ?? '').toUpperCase();
    if (type !== 'EQUITY' && type !== 'ETF') continue;
    const market = US_EXCHANGE[String(item?.exchange ?? '').toUpperCase()];
    const symbol = String(item?.symbol ?? '').toUpperCase();
    if (!market || !/^[A-Z]{1,5}$/.test(symbol)) continue;
    out.push({ market, symbol, name: String(item?.shortname || item?.longname || symbol) });
  }
  return out;
}
