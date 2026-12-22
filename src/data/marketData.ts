import { cached } from './cache';
import { getJson } from './http';
import { finmindDailyBars, finmindStockList, type StockEntry } from './finmind';
import { yahooDailyBars, yahooIntradayBars, yahooQuote, yahooSearchUS, type RawQuote } from './yahoo';
import { fetchTwseMarketSnapshot, fetchTwseQuote, fetchTwseQuotes } from './twse';
import { isMarketOpen, isUSMarket, shiftDateString, todayDateString, zoneOf } from './time';
import type { Bar } from '../lib/indicators';

/** 給元件用的行情入口：和原插件呼叫的名稱一樣，底層換成 FinMind、證交所／櫃買與 Yahoo。 */

const dataTtl = (market: string): number => (isMarketOpen(market) ? 5 * 60_000 : 4 * 3600_000);

const weekStart = (ymd: string): string => {
  if (ymd.length !== 8) return ymd;
  const date = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
  const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * 86400000);
  return monday.toISOString().slice(0, 10).replace(/-/g, '');
};

/** 台股日 K 合併成週 K／月 K：date 是期間第一個交易日、lastDate 是期間最後一個交易日 */
export function resampleBars(bars: Bar[], period: 'week' | 'month'): Bar[] {
  const out: Bar[] = [];
  let currentKey = '';
  for (const bar of bars) {
    const bucket = period === 'week' ? weekStart(bar.date) : bar.date.slice(0, 6);
    const last = out[out.length - 1];
    if (!last || bucket !== currentKey) {
      out.push({ date: bar.date, lastDate: bar.date, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume });
      currentKey = bucket;
      continue;
    }
    last.high = Math.max(last.high, bar.high);
    last.low = Math.min(last.low, bar.low);
    last.close = bar.close;
    last.volume += bar.volume;
    last.lastDate = bar.date;
  }
  return out;
}

async function twDaily(symbol: string, daysBack: number, cacheKind: 'd' | 'w' | 'm'): Promise<Bar[]> {
  const end = todayDateString('Asia/Taipei');
  const start = shiftDateString(end, -daysBack);
  const persist = cacheKind !== 'm';
  return cached(`ta_fm_${cacheKind}_v1:${symbol}`, dataTtl('TWSE'), () => finmindDailyBars(symbol, start), { persist });
}

async function usDaily(market: string, symbol: string, limit: number): Promise<Bar[]> {
  const range = limit > 400 ? '10y' : '2y';
  const bars = await cached(
    `ta_yh_d_v1:${market}:${symbol}:${range}`,
    dataTtl(market),
    () => yahooDailyBars(market, symbol, range),
    { persist: true },
  );
  return bars.slice(-limit);
}

export interface HistoryOptions {
  interval: '1d' | '1w' | '1mo' | '1m' | '5m' | '15m' | '60m' | string;
  from?: string;
  to?: string;
  limit?: number;
  adjusted?: boolean;
}

/** 抓 K 棒：interval 1d／1w／1mo 是日週月線，其餘是分鐘線 */
async function history(market: string, symbol: string, options: HistoryOptions): Promise<{ bars: Bar[] }> {
  const limit = Math.max(1, Number(options.limit) || 320);
  const interval = options.interval;
  const tw = market === 'TWSE' || market === 'TPEX';
  const esb = market === 'ESB';

  if (interval === '1d') {
    if (tw) return { bars: (await twDaily(symbol, 900, 'd')).slice(-limit) };
    if (esb) return { bars: (await twDaily(symbol, 900, 'd')).slice(-limit) };
    return { bars: await usDaily(market, symbol, limit) };
  }
  if (interval === '1w') {
    if (tw || esb) return { bars: resampleBars(await twDaily(symbol, 2600, 'w'), 'week').slice(-limit) };
    return { bars: resampleBars(await usDaily(market, symbol, limit * 8), 'week').slice(-limit) };
  }
  if (interval === '1mo') {
    if (tw || esb) return { bars: resampleBars(await twDaily(symbol, 6000, 'm'), 'month').slice(-limit) };
    return { bars: resampleBars(await usDaily(market, symbol, limit * 32), 'month').slice(-limit) };
  }
  if (interval === '1m' || interval === '5m' || interval === '15m' || interval === '60m') {
    if (esb) return { bars: [] };
    const bars = await cached(
      `ta_yh_i_v1:${market}:${symbol}:${interval}`,
      isMarketOpen(market) ? 20_000 : 10 * 60_000,
      () => yahooIntradayBars(market, symbol, interval as '1m' | '5m' | '15m' | '60m'),
    );
    return { bars: bars.slice(-limit) };
  }
  return { bars: [] };
}

async function quotes(market: string, symbols: string[]): Promise<RawQuote[]> {
  const unique = [...new Set(symbols.filter(Boolean))];
  if (!unique.length) return [];
  if (market === 'TWSE' || market === 'TPEX') {
    const map = await fetchTwseQuotes(unique.map(symbol => ({ market, symbol })));
    return Object.values(map);
  }
  if (isUSMarket(market)) {
    const list = await Promise.all(unique.map(symbol => yahooQuote(market, symbol).catch(() => null)));
    return list.filter((item): item is RawQuote => !!item);
  }
  return [];
}

/** 台股清單快取一天 */
function twStockList(): Promise<StockEntry[]> {
  return cached('ta_fm_stocklist_v1', 24 * 3600_000, finmindStockList, { persist: true });
}

async function symbols(query: string, options?: { limit?: number }): Promise<StockEntry[]> {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return [];
  const limit = Math.max(1, options?.limit ?? 20);
  const out: StockEntry[] = [];
  const seen = new Set<string>();
  const push = (entry: StockEntry) => {
    const key = `${entry.market}:${entry.symbol}`;
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    out.push(entry);
  };

  const twList = await twStockList().catch(() => [] as StockEntry[]);
  const twMatches = twList
    .filter(item => item.symbol.toLowerCase().startsWith(q) || item.name.toLowerCase().includes(q))
    .sort((a, b) => {
      const aExact = a.symbol.toLowerCase() === q ? 0 : a.symbol.toLowerCase().startsWith(q) ? 1 : 2;
      const bExact = b.symbol.toLowerCase() === q ? 0 : b.symbol.toLowerCase().startsWith(q) ? 1 : 2;
      return aExact - bExact || a.symbol.localeCompare(b.symbol);
    });
  for (const item of twMatches) push(item);

  if (/^[a-z0-9.\-]{1,10}$/.test(q) && /[a-z]/.test(q) && out.length < limit) {
    const us = await cached(`ta_yh_search_v1:${q}`, 10 * 60_000, () => yahooSearchUS(q)).catch(() => [] as StockEntry[]);
    for (const item of us) push(item);
  }
  return out;
}

interface RankingOptions {
  sort: 'changePercent' | 'turnover' | string;
  order: 'asc' | 'desc' | string;
  limit?: number;
}


/** MIS 即時介面無回應時的備援排行：交易所 OpenAPI 最近交易日全市場收盤資料 */
async function openApiSnapshot(market: string): Promise<any[]> {
  const num = (v: unknown) => { const n = Number(String(v ?? '').replace(/[+,]/g, '')); return Number.isFinite(n) ? n : null; };
  try {
    if (market === 'TWSE') {
      const rows = await getJson<any[]>('https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL', {}, 20000);
      return rows.map(r => {
        const close = num(r.ClosingPrice); const change = num(r.Change);
        const prev = close !== null && change !== null ? close - change : null;
        return { market, symbol: String(r.Code), name: String(r.Name || r.Code), price: close,
          changePercent: prev && prev > 0 && change !== null ? (change / prev) * 100 : null,
          totalVolume: (num(r.TradeVolume) ?? 0) / 1000 };
      });
    }
    const rows = await getJson<any[]>('https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes', {}, 20000);
    return rows.map(r => {
      const close = num(r.Close); const change = num(r.Change);
      const prev = close !== null && change !== null ? close - change : null;
      return { market, symbol: String(r.SecuritiesCompanyCode), name: String(r.CompanyName || r.SecuritiesCompanyCode), price: close,
        changePercent: prev && prev > 0 && change !== null ? (change / prev) * 100 : null,
        totalVolume: (num(r.TradingShares) ?? 0) / 1000 };
    });
  } catch { return []; }
}

async function rankings(market: string, options: RankingOptions): Promise<{ rows: any[] }> {
  if (market !== 'TWSE' && market !== 'TPEX') return { rows: [] };
  const limit = Math.max(1, options.limit ?? 50);
  const list = await twStockList();
  const symbolsOfMarket = list.filter(item => item.market === market).map(item => item.symbol);
  let snapshot: any[] = await cached(`ta_tw_rank_v1:${market}`, 45_000, () => fetchTwseMarketSnapshot(market, symbolsOfMarket));
  if (!snapshot.some(q => q.price !== null && q.price > 0 && (q.totalVolume ?? 0) > 0)) {
    snapshot = await cached(`ta_tw_rank_fallback_v1:${market}`, 5 * 60_000, () => openApiSnapshot(market));
  }
  const rows = snapshot
    .filter(quote => quote.price !== null && quote.price > 0 && (quote.totalVolume ?? 0) > 0)
    .map(quote => ({
      market: quote.market,
      symbol: quote.symbol,
      name: quote.name,
      lastPrice: quote.price,
      changePercent: quote.changePercent,
      turnover: (quote.price ?? 0) * (quote.totalVolume ?? 0) * 1000,
    }));
  const sortKey = options.sort === 'turnover' ? 'turnover' : 'changePercent';
  const filtered = sortKey === 'changePercent' ? rows.filter(row => row.changePercent !== null) : rows;
  filtered.sort((a, b) => Number((a as any)[sortKey] ?? 0) - Number((b as any)[sortKey] ?? 0));
  if (options.order === 'desc') filtered.reverse();
  return { rows: filtered.slice(0, limit) };
}

/** 今天那根日 K：台股直接用交易所即時快照的開高低收與成交量；美股用今天的 5 分 K 聚合 */
export async function fetchTodayBarData(market: string, symbol: string, ymd: string): Promise<Bar | null> {
  if (market === 'TWSE' || market === 'TPEX') {
    const quote = await fetchTwseQuote(market, symbol);
    if (!quote || quote.tradeDate !== ymd) return null;
    const price = quote.price;
    const open = quote.openPrice;
    const high = quote.highPrice;
    const low = quote.lowPrice;
    if (!(price && price > 0) || !(open && open > 0) || !(high && high > 0) || !(low && low > 0)) return null;
    return { date: ymd, open, high, low, close: price, volume: quote.totalVolume ?? 0 };
  }
  if (isUSMarket(market)) {
    const bars = await yahooIntradayBars(market, symbol, '5m');
    const today = bars.filter(bar => bar.date === ymd && bar.close > 0);
    if (!today.length) return null;
    return {
      date: ymd,
      open: today[0].open,
      high: Math.max(...today.map(bar => bar.high)),
      low: Math.min(...today.map(bar => bar.low)),
      close: today[today.length - 1].close,
      volume: today.reduce((sum, bar) => sum + bar.volume, 0),
    };
  }
  return null;
}

export const marketData = { history, quotes, symbols, rankings };

export { yahooQuote };
export { zoneOf };
