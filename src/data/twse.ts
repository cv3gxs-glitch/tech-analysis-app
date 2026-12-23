import { getJson } from './http';
import type { RawQuote } from './yahoo';

/** 證交所與櫃買中心的即時報價介面（MIS）：上市 tse_、上櫃 otc_，一次可查多檔。 */
const MIS = 'https://mis.twse.com.tw/stock/api/getStockInfo.jsp';
const BATCH_SIZE = 80;
// MIS 會擋沒有瀏覽器標頭的請求（回空內容），帶上 UA 與 Referer 才拿得到
const MIS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36',
  Referer: 'https://mis.twse.com.tw/stock/index.jsp',
};

const firstPrice = (value: unknown): number | null => {
  const first = String(value ?? '').split('_')[0];
  return toNumber(first);
};

const prefixOf = (market: string): string | null => (market === 'TWSE' ? 'tse' : market === 'TPEX' ? 'otc' : null);

const toNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text || text === '-') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

/** 把一筆 MIS 回傳轉成統一報價格式（價格、漲跌幅、成交量張數、開高低與時間） */
function parseMisItem(item: any, market: string): RawQuote | null {
  const symbol = String(item?.c ?? '').trim();
  if (!symbol) return null;
  const price = toNumber(item.z) ?? toNumber(item.pz);
  const prev = toNumber(item.y);
  const volume = toNumber(item.v);
  const tradeDate = String(item.d ?? '').trim();
  const receivedAt = new Date().toISOString();
  return {
    market,
    symbol,
    name: String(item.n || item.nf || symbol).trim(),
    price,
    changePercent: price !== null && prev !== null && prev > 0 ? ((price - prev) / prev) * 100 : null,
    totalVolume: volume,
    tradeDate: /^\d{8}$/.test(tradeDate) ? tradeDate : null,
    receivedAt,
    sequence: 0,
    openPrice: toNumber(item.o),
    highPrice: toNumber(item.h),
    lowPrice: toNumber(item.l),
    averagePrice: null,
    yesterdayVolume: null,
    sides: null,
    bid1: firstPrice(item.b),
    ask1: firstPrice(item.a),
    // MIS 沒有成交金額欄位，用現價×總量估計並標示
    amount: price !== null && volume !== null ? price * volume * 1000 : null,
    amountEstimated: true,
    dayTradeMark: null,
  };
}

async function fetchMisBatch(market: string, symbols: string[]): Promise<RawQuote[]> {
  const prefix = prefixOf(market);
  if (!prefix || !symbols.length) return [];
  const exCh = symbols.map(symbol => `${prefix}_${symbol}.tw`).join('|');
  const url = `${MIS}?ex_ch=${encodeURIComponent(exCh)}&json=1&delay=0`;
  let data = await getJson<any>(url, MIS_HEADERS, 15000).catch(() => null);
  if (!Array.isArray(data?.msgArray) || !data.msgArray.length) {
    await new Promise(r => setTimeout(r, 600));
    data = await getJson<any>(url, MIS_HEADERS, 15000).catch(() => data);
  }
  const list = Array.isArray(data?.msgArray) ? data.msgArray : [];
  const out: RawQuote[] = [];
  for (const item of list) {
    const quote = parseMisItem(item, market);
    if (quote) out.push(quote);
  }
  return out;
}

export async function runWithConcurrency<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> {
  const results: T[] = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const index = cursor++;
      results[index] = await tasks[index]();
    }
  });
  await Promise.all(workers);
  return results;
}

/** 多檔台股即時報價（上市與上櫃分批抓，回傳以「市場:代號」大寫為鍵） */
export async function fetchTwseQuotes(stocks: Array<{ market: string; symbol: string }>): Promise<Record<string, RawQuote>> {
  const grouped = new Map<string, string[]>();
  for (const stock of stocks) {
    if (!prefixOf(stock.market)) continue;
    const list = grouped.get(stock.market) ?? [];
    if (!list.includes(stock.symbol)) list.push(stock.symbol);
    grouped.set(stock.market, list);
  }
  const tasks: Array<() => Promise<RawQuote[]>> = [];
  for (const [market, symbols] of grouped) {
    for (let i = 0; i < symbols.length; i += BATCH_SIZE) {
      const chunk = symbols.slice(i, i + BATCH_SIZE);
      tasks.push(() => fetchMisBatch(market, chunk));
    }
  }
  const lists = await runWithConcurrency(tasks, 2);
  const out: Record<string, RawQuote> = {};
  for (const list of lists) {
    for (const quote of list) out[`${quote.market}:${quote.symbol}`.toUpperCase()] = { ...quote, receivedAt: new Date().toISOString() };
  }
  return out;
}

/** 單一檔今天的即時快照（上市或上櫃），抓不到回 null */
export async function fetchTwseQuote(market: string, symbol: string): Promise<RawQuote | null> {
  const list = await fetchMisBatch(market, [symbol]);
  return list[0] ?? null;
}

/** 一次抓一個市場所有股票的即時報價（全市場排行用） */
export async function fetchTwseMarketSnapshot(market: string, symbols: string[]): Promise<RawQuote[]> {
  const unique = [...new Set(symbols)];
  const tasks: Array<() => Promise<RawQuote[]>> = [];
  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const chunk = unique.slice(i, i + BATCH_SIZE);
    tasks.push(() => fetchMisBatch(market, chunk));
  }
  const lists = await runWithConcurrency(tasks, 2);
  return lists.flat();
}
