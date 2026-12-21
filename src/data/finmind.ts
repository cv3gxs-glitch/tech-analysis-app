import { getJson } from './http';
import { getFinMindToken } from '../store/configCore';
import type { Bar } from '../lib/indicators';

/** FinMind 免費層的台股資料：日成交價、融資融券、股票清單。分 K 與逐筆要贊助會員，這個 App 不用。 */
const BASE = 'https://api.finmindtrade.com/api/v4/data';

interface FinMindResponse<T> {
  status: number;
  msg: string;
  data: T[];
}

export async function finmindFetch<T = Record<string, any>>(
  dataset: string,
  params: Record<string, string | number | undefined>,
): Promise<T[]> {
  const qs = new URLSearchParams({ dataset });
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  }
  const token = getFinMindToken();
  if (token) qs.set('token', token);
  const response = await getJson<FinMindResponse<T>>(`${BASE}?${qs.toString()}`, {}, 25000);
  if (response.status !== 200) {
    const msg = String(response.msg || `FinMind 回應 ${response.status}`);
    if (/level is free/i.test(msg)) throw new Error('這項 FinMind 資料需要贊助會員，目前的免費金鑰不能抓');
    throw new Error(`FinMind：${msg}`);
  }
  return Array.isArray(response.data) ? response.data : [];
}

/** 台股日成交價（FinMind TaiwanStockPrice），volume 換算成張（股數 ÷ 1000） */
export async function finmindDailyBars(symbol: string, startDate: string): Promise<Bar[]> {
  const rows = await finmindFetch('TaiwanStockPrice', { data_id: symbol, start_date: startDate });
  const bars: Bar[] = [];
  for (const row of rows) {
    const date = String(row.date ?? '').replace(/-/g, '');
    const close = Number(row.close);
    const open = Number(row.open);
    const high = Number(row.max);
    const low = Number(row.min);
    if (!date || date.length !== 8 || !(close > 0) || !(open > 0) || !(high > 0) || !(low > 0)) continue;
    const volume = Math.round(Number(row.Trading_Volume || 0) / 1000);
    bars.push({ date, open, high, low, close, volume });
  }
  bars.sort((a, b) => a.date.localeCompare(b.date));
  return bars;
}

export interface FinMindMarginRow {
  tradeDate: string;
  marginBalance: number;
  shortBalance: number;
}

/** 個股融資融券（FinMind TaiwanStockMarginPurchaseShortSale），餘額單位是張 */
export async function finmindMarginRows(symbol: string, startDate: string, endDate?: string): Promise<FinMindMarginRow[]> {
  const rows = await finmindFetch('TaiwanStockMarginPurchaseShortSale', {
    data_id: symbol,
    start_date: startDate,
    end_date: endDate,
  });
  const out: FinMindMarginRow[] = [];
  for (const row of rows) {
    const tradeDate = String(row.date ?? '').replace(/-/g, '');
    if (!tradeDate || tradeDate.length !== 8) continue;
    const marginBalance = Number(row.MarginPurchaseTodayBalance);
    const shortBalance = Number(row.ShortSaleTodayBalance);
    if (!Number.isFinite(marginBalance) || !Number.isFinite(shortBalance)) continue;
    out.push({ tradeDate, marginBalance, shortBalance });
  }
  out.sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  return out;
}

export interface StockEntry {
  market: string;
  symbol: string;
  name: string;
}

const MARKET_BY_TYPE: Record<string, string> = { twse: 'TWSE', tpex: 'TPEX', emerging: 'ESB' };

/** 台股上市櫃與興櫃股票清單（用來搜尋代號與名稱、全市場排行） */
export async function finmindStockList(): Promise<StockEntry[]> {
  const rows = await finmindFetch('TaiwanStockInfo', {});
  const map = new Map<string, StockEntry>();
  for (const row of rows) {
    const market = MARKET_BY_TYPE[String(row.type ?? '').toLowerCase()];
    const symbol = String(row.stock_id ?? '').trim();
    const name = String(row.stock_name ?? '').trim();
    if (!market || !symbol || !name) continue;
    // 只要普通股、ETF 與受益證券：4 位代號（可帶 L／R）或 00 開頭的 ETF／ETN
    if (!/^(\d{4}[A-Z]?|00\d{2,4}[A-Z]?)$/.test(symbol)) continue;
    map.set(`${market}:${symbol}`, { market, symbol, name });
  }
  return [...map.values()];
}
