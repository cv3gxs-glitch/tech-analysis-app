/** 技術指標計算：全部用收盤價序列，回傳與 K 棒等長的陣列（資料不足處為 null）。 */

export type Period = 'day' | 'week' | 'month';

export interface Bar {
  date: string;
  lastDate?: string;
  /** 分鐘 K 的結束時刻（RFC3339）；日／週／月 K 沒有 */
  at?: string;
  /** 分鐘 K 的時間戳（秒）；圖表時間軸用 */
  ts?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /** 盤中還沒收盤的那根 */
  live?: boolean;
}

/** 布林通道：20 根收盤均線加減 2 個標準差 */
export interface BollResult {
  mid: (number | null)[];
  upper: (number | null)[];
  lower: (number | null)[];
  /** 最新一根的中軌、上軌、下軌 */
  midNow: number | null;
  upperNow: number | null;
  lowerNow: number | null;
  /** %B：0＝下軌、1＝上軌；可以超出 0～1 */
  percentB: number | null;
  /** 帶寬佔中線的 % */
  widthPct: number | null;
  /** 帶寬比前一根放大或收斂 */
  widthTrend: 'expand' | 'shrink' | 'flat' | null;
}

/** 支撐壓力：前高前低自動標記（由畫面這段可見範圍算出） */
export interface SRLevel {
  price: number;
  /** 觸碰次數（聚在一起的轉折點數量） */
  touches: number;
  /** 最近一次碰到的那一根索引與日期 */
  index: number;
  date: string;
}

export interface SupportResistanceResult {
  /** 現價下方的支撐（由近到遠） */
  supports: SRLevel[];
  /** 現價上方的壓力（由近到遠） */
  resistances: SRLevel[];
  /** 計算用的可見範圍 */
  from: number;
  to: number;
}

export interface MarginPoint {
  balance: number | null;
  short: number | null;
  /** 融資張數相對 5 根的變化 % */
  change: number | null;
  /** 融券張數相對 5 根的變化 % */
  shortChange: number | null;
  /** 這一根用到的資料日（最新一筆），沒有資料為 null */
  date: string | null;
}

export interface TrendLine {
  a: { index: number; price: number };
  b: { index: number; price: number };
  slope: number;
  /** 收盤穿破線的那一根（索引）；線只畫到這裡，null = 還沒破 */
  brokenAt?: number | null;
  /** 這條線被碰過幾次（兩端錨點也算）：次數越多，這條線越站得住 */
  touches?: number;
}

/** 往前看的數字：判讀文字拿這些值講「再幾天會到哪、哪個價位才算轉強轉弱」。 */
export interface TrendOutlook {
  /** 今天的 ATR(20)：一天正常的震動幅度，盤中穿過線不算破 */
  atr: number;
  /** 兩條線「今天」的價位（不是起點價） */
  upperNow: number | null;
  lowerNow: number | null;
  /** 收盤站上這個價才算真的站上壓力線（線價＋破線緩衝）；箱體時是箱頂＋緩衝 */
  upperBreak: number | null;
  /** 收盤跌破這個價才算真的跌破支撐線（線價−破線緩衝）；箱體時是箱底−緩衝 */
  lowerBreak: number | null;
  /** 照現在的斜率，5 個交易日後兩條線會到哪 */
  upperIn5: number | null;
  lowerIn5: number | null;
  /** 兩線之間的距離：今天、5 個交易日後 */
  gapNow: number | null;
  gapIn5: number | null;
  /** 兩線照現在的速度靠在一起還要幾個交易日（不會交叉就是 null） */
  daysToCross: number | null;
  /** 現價不動的話，還要幾個交易日才會碰到壓力／支撐（不會碰到就是 null） */
  daysToUpper: number | null;
  daysToLower: number | null;
  /** 箱體寬度（只有區間整理才有） */
  boxWidth: number | null;
}

export interface TrendResult {
  /** 畫出來的是什麼：有兩條斜線就是 up/down，跳回水平箱體就是 range */
  state: 'up' | 'down' | 'range';
  /** 走勢型態：上升、下降、盤整 */
  structure: 'up' | 'down' | 'range';
  /** 這次畫的是哪一種：line 主線＋平行線、box 箱體、recent 近期高低 */
  mode: 'line' | 'box' | 'recent';
  /** 主線是哪一條：上升是 lower（支撐）、下降是 upper（壓力）、箱體沒有主線 */
  primary: 'upper' | 'lower' | null;
  /** 主線被影線碰到的點（圖上淡標，看得出這條線為什麼站得住） */
  touchPts: { index: number; price: number }[];
  /** 確認破線那一根（線只畫到這裡）；null＝還沒破 */
  breakBar: number | null;
  /** 剛穿破、還沒達到確認根數的那一邊 */
  pendingBreak: 'upper' | 'lower' | null;
  /** 箱體上下緣都碰到 2 次才算成立 */
  boxConfirmed: boolean;
  /** 走勢本身的判斷（近幾根的方向），跟有沒有畫出線無關 */
  direction: 'up' | 'down' | 'range';
  /**
   * true＝方向明顯但這一段畫不出站得住的斜線，退回「最近幾根的高低」當粗略範圍。
   * 那不是箱體，不能拿「突破箱頂」來讀，說明要另外寫。
   */
  fallback: boolean;
  upper: TrendLine | null;
  lower: TrendLine | null;
  /** 目前價格相對趨勢線的位置 */
  position: 'breakout' | 'breakdown' | 'nearUpper' | 'nearLower' | 'inside' | 'none';
  /** 距離壓力／支撐的百分比（正數＝在上方） */
  distUpper: number | null;
  distLower: number | null;
  /** 壓力線被站上、支撐線被跌破的日期（YYYYMMDD），線從那一根之後就不畫；null = 還有效 */
  upperBroken: string | null;
  lowerBroken: string | null;
  /** 上線／下線被碰過幾次（含兩端錨點）；箱體或畫不出線時是 null */
  upperTouches: number | null;
  lowerTouches: number | null;
  /** 這次是用哪一檔算的 */
  gear: TrendGear;
  outlook: TrendOutlook;
}

export interface Divergence {
  indicator: 'kd' | 'rsi' | 'macd' | 'bias';
  type: 'top' | 'bottom';
}

export interface PeriodAnalysis {
  period: Period;
  bars: Bar[];
  kd: { k: (number | null)[]; d: (number | null)[] };
  rsi: (number | null)[];
  macd: { dif: (number | null)[]; dea: (number | null)[]; hist: (number | null)[] };
  bias: (number | null)[];
  ma5: (number | null)[];
  ma20: (number | null)[];
  ma60: (number | null)[];
  /** 20 根成交量均量（張） */
  volMa20: (number | null)[];
  margin: MarginPoint[];
  trend: TrendResult;
  /** 斐波那契回檔：最近一段明確波段的比例價位；沒有夠大的波段就是 null */
  fib: FibResult | null;
  /** 回歸通道：這一段的平均趨勢線＋上下各一個標準差（依畫面可見範圍） */
  channel: ChannelResult | null;
  /** 布林通道（固定 20 根） */
  boll: BollResult;
  /** 支撐壓力（依畫面可見範圍） */
  supportResistance: SupportResistanceResult | null;
  /** 趨勢線、通道、支撐壓力用的畫面可見範圍（索引） */
  viewRange: { from: number; to: number };
  divergences: Divergence[];
  score: number;
  lastIndex: number;
}

const num = (value: unknown): number => {
  if (value && typeof value === 'object' && 'unscaled' in (value as any)) {
    const decimal = value as { unscaled: number; scale: number | null };
    const base = Number(decimal.unscaled);
    return decimal.scale === null || decimal.scale === undefined ? base : base / 10 ** Number(decimal.scale);
  }
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : NaN;
};

export const toBar = (raw: any): Bar => ({
  date: String(raw?.date ?? ''),
  lastDate: raw?.lastDate ? String(raw.lastDate) : undefined,
  at: raw?.at ? String(raw.at) : undefined,
  ts: raw?.ts !== undefined ? Number(raw.ts) : raw?.at ? Math.floor(Date.parse(String(raw.at)) / 1000) : undefined,
  open: num(raw?.open),
  high: num(raw?.high),
  low: num(raw?.low),
  close: num(raw?.close),
  volume: num(raw?.volume) || 0,
  live: !!raw?.live,
});

export function sma(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function ema(values: number[], n: number): number[] {
  const out: number[] = [];
  const k = 2 / (n + 1);
  let prev = values[0] ?? 0;
  for (let i = 0; i < values.length; i++) {
    prev = i === 0 ? values[0] : values[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

/** KD（9,3,3）：RSV 取 9 根高低，K、D 都用 2/3 前值平滑。 */
export function calcKD(bars: Bar[], n = 9): { k: (number | null)[]; d: (number | null)[] } {
  const k: (number | null)[] = new Array(bars.length).fill(null);
  const d: (number | null)[] = new Array(bars.length).fill(null);
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < bars.length; i++) {
    if (i < n - 1) continue;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - n + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].high);
      ll = Math.min(ll, bars[j].low);
    }
    const rsv = hh === ll ? 50 : ((bars[i].close - ll) / (hh - ll)) * 100;
    prevK = (2 / 3) * prevK + (1 / 3) * rsv;
    prevD = (2 / 3) * prevD + (1 / 3) * prevK;
    k[i] = prevK;
    d[i] = prevD;
  }
  return { k, d };
}

/** RSI（Wilder 平滑，預設 14）。 */
export function calcRSI(closes: number[], n = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  gain /= n;
  loss /= n;
  out[n] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = n + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(diff, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-diff, 0)) / n;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

/** MACD（12,26,9）：DIF＝EMA12−EMA26，DEA＝DIF 的 EMA9，柱＝DIF−DEA。 */
export function calcMACD(closes: number[], fast = 12, slow = 26, signal = 9) {
  const dif: (number | null)[] = new Array(closes.length).fill(null);
  const dea: (number | null)[] = new Array(closes.length).fill(null);
  const hist: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length < 2) return { dif, dea, hist };
  const fastLine = ema(closes, fast);
  const slowLine = ema(closes, slow);
  const difRaw = closes.map((_, i) => fastLine[i] - slowLine[i]);
  const deaRaw = ema(difRaw, signal);
  for (let i = 0; i < closes.length; i++) {
    dif[i] = i >= slow - 1 ? difRaw[i] : null;
    dea[i] = i >= slow - 1 ? deaRaw[i] : null;
    hist[i] = i >= slow - 1 ? difRaw[i] - deaRaw[i] : null;
  }
  return { dif, dea, hist };
}

/** 乖離率（對 MA20，%）。 */
export function calcBias(closes: number[], n = 20): (number | null)[] {
  const ma = sma(closes, n);
  return closes.map((close, i) => (ma[i] === null ? null : ((close - (ma[i] as number)) / (ma[i] as number)) * 100));
}

export const lineValueAt = (line: TrendLine, index: number): number => line.a.price + line.slope * (index - line.a.index);

/** 波段點的判定半徑：前後各 2 根都比它低（高）才算一個波段高（低）點。 */
const PIVOT_K = 2;

/** 這一段的走勢型態：先判型態，再照型態畫線。 */
export type Structure = 'up' | 'down' | 'range';

/**
 * 趨勢檔位：只決定「多快認錯」，完全不管線畫在哪。
 * 0 自動（上升下降照波段、盤整照短線）、1 波段、2 標準、3 短線。
 */
export type TrendGear = 0 | 1 | 2 | 3;

export interface TrendTuning {
  name: string;
  note: string;
  /** 收盤穿破線後，要連續幾根沒收回才算破線（0＝當根就認） */
  confirmBars: number;
  /** 破線緩衝：至少這麼多 %，波動大的股票放寬到 pierceAtr 倍 ATR */
  piercePct: number;
  pierceAtr: number;
}

export const TREND_GEARS: Record<TrendGear, TrendTuning> = {
  0: { name: '自動', note: '上升、下降照波段的速度認錯，盤整照短線', confirmBars: 3, piercePct: 1.5, pierceAtr: 0.8 },
  1: { name: '波段', note: '收盤破線後連續 3 根沒收回才認錯，適合看幾週到幾個月', confirmBars: 3, piercePct: 1.5, pierceAtr: 0.8 },
  2: { name: '標準', note: '收盤破線後連續 2 根沒收回才認錯，多數情況用這檔', confirmBars: 2, piercePct: 1, pierceAtr: 0.5 },
  3: { name: '短線', note: '破線當根就認錯，適合幾天內進出', confirmBars: 0, piercePct: 0.7, pierceAtr: 0.3 },
};

export const GEAR_ORDER: TrendGear[] = [0, 1, 2, 3];

export const gearOf = (value: unknown): TrendGear => {
  const n = Number(value);
  return n === 1 || n === 2 || n === 3 ? n : 0;
};

/** 檔位按鈕：按一次換下一檔，自動 → 波段 → 標準 → 短線 → 自動。 */
export const nextGear = (gear: TrendGear): TrendGear => ((gear + 1) % 4) as TrendGear;

/** 自動檔要看型態才知道用哪個速度：上升、下降用波段，盤整用短線。 */
export const effectiveGear = (gear: TrendGear, structure: Structure): TrendGear =>
  gear === 0 ? (structure === 'range' ? 3 : 1) : gear;

/** 均真實區間（ATR）：轉折門檻、斜率上限與破線緩衝都用它當尺。 */
function atrAt(bars: Bar[], index: number, n = 20): number {
  if (index < n) return 0;
  let sum = 0;
  for (let i = index - n + 1; i <= index; i++) {
    const prev = bars[i - 1]?.close ?? bars[i].open;
    sum += Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - prev), Math.abs(bars[i].low - prev));
  }
  return sum / n;
}

export interface TrendPivot {
  index: number;
  price: number;
  type: 'high' | 'low';
  /** 最後那個轉折還沒被反向走勢確認，是暫定的 */
  forming?: boolean;
}

/** 原始的波段高、低點：前後各 PIVOT_K 根都比它低（高）。 */
function rawPivots(bars: Bar[], from: number, to: number): TrendPivot[] {
  const out: TrendPivot[] = [];
  for (let i = Math.max(1, from) + PIVOT_K; i <= to - PIVOT_K; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = i - PIVOT_K; j <= i + PIVOT_K; j++) {
      if (j === i) continue;
      if (bars[j].high > bars[i].high) isHigh = false;
      if (bars[j].low < bars[i].low) isLow = false;
    }
    if (isHigh) out.push({ index: i, price: bars[i].high, type: 'high' });
    if (isLow) out.push({ index: i, price: bars[i].low, type: 'low' });
  }
  return out;
}

/**
 * 主要轉折點：趨勢線、斐波那契共用同一組，圖上所有線都對得上。
 * 反向要退得夠遠才承認是新的一段：這個轉折「當時」的 3% 或 1.2 倍 ATR（取大的），
 * 週線放大 1.6 倍、月線 3 倍。絕不拿今天的波動回頭否定半年前的小回檔。
 */
export function majorSwings(bars: Bar[], period: Period = 'day', window = 240): TrendPivot[] {
  const last = bars.length - 1;
  if (last < 10) return [];
  const from = Math.max(0, last + 1 - Math.max(40, Math.round(window)));
  const pts = rawPivots(bars, from, last);
  const scale = period === 'week' ? 1.6 : period === 'month' ? 3 : 1;
  const out: TrendPivot[] = [];
  let extreme: TrendPivot | null = null;
  for (const p of pts) {
    if (!extreme) { extreme = p; continue; }
    if (p.type === extreme.type) {
      const better = p.type === 'high' ? p.price > extreme.price : p.price < extreme.price;
      if (better) extreme = p;
      continue;
    }
    const atr = atrAt(bars, p.index) || atrAt(bars, last);
    const close = bars[p.index]?.close || 0;
    const thr = Math.max(0.03 * scale, close ? (1.2 * atr * scale) / close : 0);
    const ret = extreme.type === 'high' ? (extreme.price - p.price) / extreme.price : (p.price - extreme.price) / extreme.price;
    if (ret >= thr) {
      out.push(extreme);
      extreme = p;
    }
  }
  if (extreme) out.push({ ...extreme, forming: true });
  return out;
}

/**
 * 型態：最近兩個高點、低點同向，或最近三個點的回歸同向，任一個成立就算趨勢。
 * 只比兩個點會被「反彈的低點微微墊高」騙過去，只看三點又會被前一波高點拉平，所以兩個都看。
 * 最近 60 根漲跌不到 2.5% 一律算盤整。
 */
function structureOf(sw: TrendPivot[], bars: Bar[], endIndex: number, atr: number): Structure {
  const highs = sw.filter(p => p.type === 'high' && !p.forming);
  const lows = sw.filter(p => p.type === 'low' && !p.forming);
  if (highs.length < 2 || lows.length < 2) return 'range';
  const close = bars[endIndex].close;
  if (!close) return 'range';
  if (endIndex >= 60) {
    const back = bars[endIndex - 60].close;
    if (back && Math.abs((close - back) / back) < 0.025) return 'range';
  }
  const thr = Math.max(0.02, (atr / close) * 0.5);
  const h1 = highs[highs.length - 2].price;
  const h2 = highs[highs.length - 1].price;
  const l1 = lows[lows.length - 2].price;
  const l2 = lows[lows.length - 1].price;
  const hh = h2 > h1 * (1 + thr);
  const hl = l2 > l1 * (1 + thr);
  const lh = h2 < h1 * (1 - thr);
  const ll = l2 < l1 * (1 - thr);
  const slopePct = (pts: TrendPivot[]): number => {
    const n = pts.length;
    if (n < 2) return 0;
    const xs = pts.map(p => p.index);
    const ys = pts.map(p => p.price);
    const mx = xs.reduce((a, b) => a + b, 0) / n;
    const my = ys.reduce((a, b) => a + b, 0) / n;
    const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    if (!den || !my) return 0;
    return (xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / den) / my * 100;
  };
  const hs = slopePct(highs.slice(-3));
  const ls = slopePct(lows.slice(-3));
  const up = (hh && hl) || (hs > 0.1 && ls > 0.1);
  const down = (lh && ll) || (hs < -0.1 && ls < -0.1);
  if (up && !down) return 'up';
  if (down && !up) return 'down';
  return 'range';
}

interface LineFit {
  a: TrendPivot;
  b: TrendPivot;
  slope: number;
  touches: number;
  touchPts: { index: number; price: number }[];
  dist: number;
  status: 'confirmed' | 'tentative';
}

const lineValue = (a: TrendPivot, slope: number, index: number): number => a.price + slope * (index - a.index);

/** 影線碰到線的次數；同一波間隔 3 根以上只算一次。 */
function countTouches(bars: Bar[], a: TrendPivot, slope: number, kind: 'high' | 'low', atr: number, endIndex: number): { touches: number; touchPts: { index: number; price: number }[] } {
  const tol = atr * 0.3;
  const touchPts: { index: number; price: number }[] = [];
  let lastTouch = -99;
  for (let k = a.index; k <= endIndex; k++) {
    const v = lineValue(a, slope, k);
    const p = kind === 'high' ? bars[k].high : bars[k].low;
    if (Math.abs(p - v) <= tol && k - lastTouch >= 3) {
      touchPts.push({ index: k, price: p });
      lastTouch = k;
    }
  }
  return { touches: touchPts.length, touchPts };
}

/** 檢查一條既定的線：沒被收盤穿破、最近有被測試、離現價不遠。 */
function checkFit(bars: Bar[], a: TrendPivot, b: TrendPivot, kind: 'high' | 'low', atr: number): LineFit | null {
  const last = bars.length - 1;
  const evalLast = bars[last]?.live ? last - 1 : last;
  const close = bars[evalLast]?.close ?? 0;
  if (b.index <= a.index || !close) return null;
  if (evalLast - b.index > 60) return null;
  const slope = (b.price - a.price) / (b.index - a.index);
  if (kind === 'low' && slope <= 0) return null;
  if (kind === 'high' && slope >= 0) return null;
  if (atr > 0 && Math.abs(slope) > atr * 0.8) return null;
  for (let k = a.index + 1; k <= evalLast; k++) {
    const v = lineValue(a, slope, k);
    const buf = Math.max(v * 0.005, atr * 0.3);
    if (kind === 'low' && bars[k].close < v - buf) return null;
    if (kind === 'high' && bars[k].close > v + buf) return null;
  }
  const { touches, touchPts } = countTouches(bars, a, slope, kind, atr, evalLast);
  if (touches < 2 || !touchPts.length) return null;
  if (evalLast - touchPts[touchPts.length - 1].index > 30) return null;
  const dist = Math.abs(lineValue(a, slope, evalLast) - close) / close;
  if (dist > 0.12) return null;
  return { a, b, slope, touches, touchPts, dist, status: touches >= 3 ? 'confirmed' : 'tentative' };
}

/** 候選線全部比一次：已確認（三點以上）優先，其次觸碰多、離現價近。 */
function bestLine(bars: Bar[], sw: TrendPivot[], kind: 'high' | 'low', atr: number): LineFit | null {
  const pts = sw.filter(p => p.type === (kind === 'low' ? 'low' : 'high') && !p.forming);
  if (pts.length < 2) return null;
  const cands: LineFit[] = [];
  for (let x = 0; x < pts.length; x++) {
    for (let y = x + 1; y < pts.length; y++) {
      if (pts[y].index - pts[x].index < 5) continue;
      const fit = checkFit(bars, pts[x], pts[y], kind, atr);
      if (fit) cands.push(fit);
    }
  }
  if (!cands.length) return null;
  cands.sort((p, q) => {
    if (p.status !== q.status) return p.status === 'confirmed' ? -1 : 1;
    return q.touches - p.touches || p.dist - q.dist;
  });
  return cands[0];
}

interface BoxFit {
  upper: number;
  lower: number;
  start: number;
  touchesUp: number;
  touchesLow: number;
  /** 上下緣各被碰到 2 次才算成立 */
  confirmed: boolean;
}

/** 箱體：最近 3 個高點取最高、3 個低點取最低，上下緣各被碰 2 次才算成立。 */
function boxOf(sw: TrendPivot[], atr: number): BoxFit | null {
  const highs = sw.filter(p => p.type === 'high' && !p.forming).slice(-3);
  const lows = sw.filter(p => p.type === 'low' && !p.forming).slice(-3);
  if (highs.length < 2 || lows.length < 2) return null;
  const upper = Math.max(...highs.map(p => p.price));
  const lower = Math.min(...lows.map(p => p.price));
  const tol = atr * 0.8;
  const touchesUp = highs.filter(p => Math.abs(p.price - upper) <= tol).length;
  const touchesLow = lows.filter(p => Math.abs(p.price - lower) <= tol).length;
  const start = Math.min(highs[0].index, lows[0].index);
  return { upper, lower, start, touchesUp, touchesLow, confirmed: touchesUp >= 2 && touchesLow >= 2 };
}

/** 破線：收盤穿過線再多一段緩衝，而且連續幾根沒收回才算；盤中那根不算。 */
function breakState(bars: Bar[], a: TrendPivot, slope: number, side: 'above' | 'below', bufferOf: (v: number) => number, need: number, evalLast: number): { brokenAt: number | null; pending: boolean } {
  let run = 0;
  let first = -1;
  for (let k = a.index + 1; k <= evalLast; k++) {
    const v = lineValue(a, slope, k);
    const beyond = side === 'below' ? bars[k].close < v - bufferOf(v) : bars[k].close > v + bufferOf(v);
    if (beyond) {
      if (!run) first = k;
      run++;
      if (run >= Math.max(1, need)) return { brokenAt: first, pending: false };
    } else {
      run = 0;
    }
  }
  return { brokenAt: null, pending: run > 0 };
}

const flatLine = (index: number, price: number, last: number, slope = 0): TrendLine => ({
  a: { index, price },
  b: { index: last, price: price + slope * (last - index) },
  slope,
});

/**
 * 趨勢線：先判斷型態，再照型態畫線。
 *
 * 1. 型態用高點、低點結構判斷（上升、下降、盤整）。
 * 2. 上升連回檔低點畫主線（支撐），下降連反彈高點畫主線（壓力），第二條線跟主線平行；
 *    盤整畫箱體；型態明確但接不出線，就退回最近 20 根高低，不硬畫。
 * 3. 主線至少被碰 3 次才算「已確認」，只碰兩次先畫虛線。
 * 4. 檔位只決定破線要連續幾根沒收回、緩衝多大；線畫在哪完全不受檔位影響。
 */
export function calcTrend(bars: Bar[], window = 120, key = '', gear: TrendGear = 0, period: Period = 'day', range?: { from: number; to: number }): TrendResult {
  const emptyOutlook: TrendOutlook = { atr: 0, upperNow: null, lowerNow: null, upperBreak: null, lowerBreak: null, upperIn5: null, lowerIn5: null, gapNow: null, gapIn5: null, daysToCross: null, daysToUpper: null, daysToLower: null, boxWidth: null };
  const empty: TrendResult = { state: 'range', structure: 'range', direction: 'range', fallback: false, mode: 'recent', upper: null, lower: null, primary: null, touchPts: [], breakBar: null, pendingBreak: null, boxConfirmed: false, position: 'none', distUpper: null, distLower: null, upperBroken: null, lowerBroken: null, upperTouches: null, lowerTouches: null, gear, outlook: emptyOutlook };
  if (bars.length < 25) return empty;

  // 跟著畫面上的可見範圍重算：切出那一段（至少 30 根，不足往左補），算完把索引加回去
  if (range) {
    const to = Math.max(0, Math.min(bars.length - 1, Math.round(range.to)));
    let from = Math.max(0, Math.min(to, Math.round(range.from)));
    if (to - from + 1 < 30) from = Math.max(0, to - 29);
    if (to - from + 1 < 25) return empty;
    const slice = bars.slice(from, to + 1);
    const res = calcTrend(slice, window, '', gear, period);
    const shiftLine = (line: TrendLine | null): TrendLine | null => (line
      ? { ...line, a: { ...line.a, index: line.a.index + from }, b: { ...line.b, index: line.b.index + from }, brokenAt: line.brokenAt !== undefined && line.brokenAt !== null ? line.brokenAt + from : line.brokenAt }
      : null);
    return {
      ...res,
      upper: shiftLine(res.upper),
      lower: shiftLine(res.lower),
      touchPts: res.touchPts.map(point => ({ ...point, index: point.index + from })),
      breakBar: res.breakBar !== null ? res.breakBar + from : null,
      gear,
    };
  }

  const last = bars.length - 1;
  const evalLast = bars[last]?.live ? last - 1 : last;
  const close = bars[evalLast]?.close ?? 0;
  if (!close || evalLast < 20) return empty;

  const atr = atrAt(bars, evalLast);
  const sw = majorSwings(bars, period, Math.max(180, Math.round(window) * 2));
  const structure = structureOf(sw, bars, last, atr);
  const gearNow = effectiveGear(gear, structure);
  const tune = TREND_GEARS[gearNow];
  const bufferOf = (value: number) => Math.max((value * tune.piercePct) / 100, atr * tune.pierceAtr);
  const need = tune.confirmBars;

  let upper: TrendLine | null = null;
  let lower: TrendLine | null = null;
  let primary: 'upper' | 'lower' | null = null;
  let mode: TrendResult['mode'] = 'recent';
  let touchPts: { index: number; price: number }[] = [];
  let boxConfirmed = false;
  let upperBrokenAt: number | null = null;
  let lowerBrokenAt: number | null = null;
  let pendingBreak: 'upper' | 'lower' | null = null;

  if (structure === 'up' || structure === 'down') {
    const kind: 'low' | 'high' = structure === 'up' ? 'low' : 'high';
    const fit = bestLine(bars, sw, kind, atr);
    if (fit) {
      mode = 'line';
      primary = structure === 'up' ? 'lower' : 'upper';
      touchPts = fit.touchPts;
      // 寬度：主線起點之後，對側轉折離主線的平均距離；夾在 2～4 倍 ATR
      const opposite = sw.filter(p => p.type === (kind === 'low' ? 'high' : 'low') && !p.forming && p.index >= fit.a.index);
      const gaps = opposite
        .map(p => (kind === 'low' ? p.price - lineValue(fit.a, fit.slope, p.index) : lineValue(fit.a, fit.slope, p.index) - p.price))
        .filter(d => d > 0 && d <= atr * 4);
      const raw = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : atr * 2;
      const width = Math.max(raw, atr * 2);
      const dir = kind === 'low' ? 1 : -1;
      const main: TrendLine = {
        a: { index: fit.a.index, price: fit.a.price },
        b: { index: fit.b.index, price: fit.b.price },
        slope: fit.slope,
        touches: fit.touches,
      };
      const parallel: TrendLine = {
        a: { index: fit.a.index, price: fit.a.price + dir * width },
        b: { index: fit.b.index, price: fit.b.price + dir * width },
        slope: fit.slope,
        touches: undefined,
      };
      const mainBreak = breakState(bars, fit.a, fit.slope, kind === 'low' ? 'below' : 'above', bufferOf, need, evalLast);
      const farBreak = breakState(bars, fit.a, fit.slope, kind === 'low' ? 'above' : 'below', bufferOf, need, evalLast);
      main.brokenAt = mainBreak.brokenAt;
      if (structure === 'up') {
        lower = main;
        upper = parallel;
        lowerBrokenAt = mainBreak.brokenAt;
        if (farBreak.pending) pendingBreak = 'upper';
      } else {
        upper = main;
        lower = parallel;
        upperBrokenAt = mainBreak.brokenAt;
        if (farBreak.pending) pendingBreak = 'lower';
      }
    }
  }

  if (!upper || !lower) {
    mode = structure === 'range' ? 'box' : 'recent';
    primary = null;
    touchPts = [];
    const box = structure === 'range' ? boxOf(sw, atr) : null;
    if (box) {
      boxConfirmed = box.confirmed;
      upper = flatLine(Math.max(0, box.start), box.upper, last);
      lower = flatLine(Math.max(0, box.start), box.lower, last);
      upperBrokenAt = breakState(bars, { index: upper.a.index, price: box.upper, type: 'high' }, 0, 'above', bufferOf, need, evalLast).brokenAt;
      lowerBrokenAt = breakState(bars, { index: lower.a.index, price: box.lower, type: 'low' }, 0, 'below', bufferOf, need, evalLast).brokenAt;
      upper.brokenAt = upperBrokenAt;
      lower.brokenAt = lowerBrokenAt;
    } else {
      const from = Math.max(0, last - 19);
      let high = -Infinity;
      let low = Infinity;
      for (let i = from; i <= evalLast; i++) {
        high = Math.max(high, bars[i].high);
        low = Math.min(low, bars[i].low);
      }
      if (!Number.isFinite(high) || !Number.isFinite(low)) return empty;
      upper = flatLine(from, high, last);
      lower = flatLine(from, low, last);
      // 在 fallback 模式下，檢查是否已突破近 20 根的高低點
      if (close > high) {
        upperBrokenAt = last;
        upper.brokenAt = last;
      } else if (close < low) {
        lowerBrokenAt = last;
        lower.brokenAt = last;
      }
    }
  }

  const upperVal = upper.a.price + upper.slope * (last - upper.a.index);
  const lowerVal = lower.a.price + lower.slope * (last - lower.a.index);
  const distUpper = ((close - upperVal) / upperVal) * 100;
  const distLower = ((close - lowerVal) / lowerVal) * 100;
  const bufferUpper = bufferOf(upperVal);
  const bufferLower = bufferOf(lowerVal);
  let position: TrendResult['position'] = 'inside';
  if (structure === 'up') {
    if (close < lowerVal - bufferLower) position = 'breakdown';
    else if (close > upperVal + bufferUpper) position = 'breakout';
    else if (Math.abs(distLower) <= 1.5) position = 'nearLower';
    else if (Math.abs(distUpper) <= 1.5) position = 'nearUpper';
  } else {
    if (close > upperVal + bufferUpper) position = 'breakout';
    else if (close < lowerVal - bufferLower) position = 'breakdown';
    else if (Math.abs(distUpper) <= 1.5) position = 'nearUpper';
    else if (Math.abs(distLower) <= 1.5) position = 'nearLower';
  }

  const brokenDate = (index: number | null): string | null => (index !== null && bars[index] ? bars[index].date : null);
  const gapNow = upperVal - lowerVal;
  const gapIn5 = upperVal + upper.slope * 5 - (lowerVal + lower.slope * 5);
  const daysUntil = (value: number | null, slope: number): number | null => {
    if (value === null || !slope) return null;
    const days = value / slope;
    return Number.isFinite(days) && days > 0 && days <= 60 ? days : null;
  };
  const outlook: TrendOutlook = {
    atr,
    upperNow: upperVal,
    lowerNow: lowerVal,
    upperBreak: upperVal + bufferUpper,
    lowerBreak: lowerVal - bufferLower,
    upperIn5: upperVal + upper.slope * 5,
    lowerIn5: lowerVal + lower.slope * 5,
    gapNow,
    gapIn5,
    // 兩條線是平行複製品，不會交叉
    daysToCross: null,
    daysToUpper: daysUntil(close - upperVal, upper.slope),
    daysToLower: daysUntil(close - lowerVal, lower.slope),
    boxWidth: structure === 'range' ? gapNow : null,
  };

  return {
    state: structure,
    structure,
    direction: structure,
    fallback: mode === 'recent',
    mode,
    upper,
    lower,
    primary,
    touchPts,
    breakBar: primary === 'lower' ? lowerBrokenAt : primary === 'upper' ? upperBrokenAt : lowerBrokenAt ?? upperBrokenAt,
    pendingBreak,
    boxConfirmed,
    position,
    distUpper,
    distLower,
    upperBroken: brokenDate(upperBrokenAt),
    lowerBroken: brokenDate(lowerBrokenAt),
    upperTouches: upper.touches ?? null,
    lowerTouches: lower.touches ?? null,
    gear,
    outlook,
  };
}

/**
 * 歷史統計：條件成立後 horizon 根的平均漲跌與上漲比率。
 *
 * 只算「剛進入這個狀態」的那一根，不是每一根都算。量縮連著十天算一段、不是十次，
 * 否則同一段行情會被重複計數，數字看起來比實際可靠很多。前一段的後 horizon 根
 * 還沒走完就又進同一段時也跳過，避免兩個窗口疊在同一段行情上。
 */
export function forwardStats(bars: Bar[], cond: (i: number) => boolean, horizon: number): { count: number; wins: number; rate: number | null; avg: number | null } {
  let count = 0;
  let wins = 0;
  let sum = 0;
  const end = bars.length - horizon;
  let last = -Infinity;
  for (let i = 0; i < end; i++) {
    if (!cond(i)) continue;
    if (i > 0 && cond(i - 1)) continue;
    if (i - last < horizon) continue;
    last = i;
    count++;
    const from = bars[i].close;
    const to = bars[i + horizon].close;
    if (from > 0) sum += ((to - from) / from) * 100;
    if (to > from) wins++;
  }
  return { count, wins, rate: count ? (wins / count) * 100 : null, avg: count ? sum / count : null };
}

const alignMargin = (bars: Bar[], rows: Record<string, any>[], period: Period): MarginPoint[] => {
  const point = (balance: number | null, short: number | null, index: number, date: string | null): MarginPoint => {
    const prev = index >= 5 ? marginPoints[index - 5] : null;
    const change = prev?.balance && balance !== null && prev.balance !== 0 ? ((balance - prev.balance) / prev.balance) * 100 : null;
    const shortChange = prev?.short && short !== null && prev.short !== 0 ? ((short - prev.short) / prev.short) * 100 : null;
    return { balance, short, change, shortChange, date };
  };
  const marginPoints: MarginPoint[] = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const from = bar.date;
    const to = bar.lastDate || bar.date;
    const balances: number[] = [];
    const shorts: number[] = [];
    let usedDate: string | null = null;
    for (const row of rows) {
      const d = String(row.tradeDate ?? '');
      if (!d) continue;
      if (period === 'day' ? d === bar.date : d >= from && d <= to) {
        const b = Number(row.marginBalance);
        const s = Number(row.shortBalance);
        if (Number.isFinite(b)) balances.push(b);
        if (Number.isFinite(s)) shorts.push(s);
        usedDate = d;
      }
    }
    const avg = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
    marginPoints.push(point(avg(balances), avg(shorts), i, usedDate));
  }
  return marginPoints;
};

/**
 * 強勢多頭排列：收盤 > MA5 > MA20 > MA60，四個都有值才算。
 * 這是「趨勢濾網」：同一個 KD 超買訊號，在這種排列下意義跟盤整／空頭不一樣。
 */
export function isStrongUptrend(
  close: number | null | undefined,
  ma5: number | null | undefined,
  ma20: number | null | undefined,
  ma60: number | null | undefined,
): boolean {
  return close != null && ma5 != null && ma20 != null && ma60 != null
    && Number.isFinite(close) && Number.isFinite(ma5) && Number.isFinite(ma20) && Number.isFinite(ma60)
    && close > ma5 && ma5 > ma20 && ma20 > ma60;
}

/**
 * KD 對週期分數的貢獻（趨勢濾網加權）。
 * 強勢多頭排列下 KD 進超買區（K ≥ 80）：空方 KD 訊號（K 在 D 下、死亡交叉、超買扣分）
 * 一律降為中性（貢獻歸零、不扣分），但絕不反手變成多方加分——降權只到中性為止。
 * 原本就是多方排列（K 在 D 上）的正分保留，超買扣分照扣，不因趨勢強就放大。
 * 不在強勢多頭排列、或 K 未進超買區時，完全照原權重。
 */
export function kdScoreContribution(
  k: number | null,
  d: number | null,
  prevK: number | null | undefined,
  prevD: number | null | undefined,
  strongUptrend: boolean,
): number {
  if (k === null || d === null) return 0;
  let score = k > d ? 8 : -8;
  if (k >= 80) score -= 5;
  if (k <= 20) score += 5;
  if (prevK !== null && prevK !== undefined && prevD !== null && prevD !== undefined) {
    const prevDiff = prevK - prevD;
    const nowDiff = k - d;
    if (prevDiff <= 0 && nowDiff > 0) score += 6;
    if (prevDiff >= 0 && nowDiff < 0) score -= 6;
  }
  if (strongUptrend && k >= 80) return Math.max(0, score);
  return score;
}

/** 量價背離的種類：創高量縮、連兩日創高量遞減。 */
export interface VolumeDivergence {
  kind: 'thinHigh' | 'twoHighs';
  /** 當根量 ÷ 前 5 根均量；算不出來時 null */
  volRatio5: number | null;
}

/**
 * 量價背離（觀察用，不是結論）：只在兩個明確情境觸發，其餘一律不報——
 * 1. thinHigh：當根高點是近 20 根最高、收盤上漲，但量低於前 5 根均量；
 * 2. twoHighs：連兩根高點墊高（今日 > 昨日 > 前日），量卻連兩根遞減。
 * 盤中未收盤（live）的量還沒走完，不觸發，避免拿半天量跟整天比。
 */
export function volumeDivergenceAt(bars: Bar[], idx: number): VolumeDivergence | null {
  const bar = bars[idx];
  if (!bar || bar.live || !(bar.volume > 0) || idx < 2) return null;
  const prevVolumes = bars.slice(Math.max(0, idx - 5), idx).map(item => item.volume).filter(v => v > 0);
  const avg5 = prevVolumes.length === 5 ? prevVolumes.reduce((sum, v) => sum + v, 0) / 5 : null;
  const volRatio5 = avg5 && avg5 > 0 ? bar.volume / avg5 : null;

  const [prev, prev2] = [bars[idx - 1], bars[idx - 2]];
  if (prev && prev2 && bar.high > prev.high && prev.high > prev2.high
    && bar.volume < prev.volume && prev.volume < prev2.volume) {
    return { kind: 'twoHighs', volRatio5 };
  }
  if (idx >= 19 && avg5 !== null && bar.volume < avg5 && bar.close > prev.close) {
    let isHigh = true;
    for (let j = idx - 19; j < idx; j++) {
      if (bars[j].high > bar.high) { isHigh = false; break; }
    }
    if (isHigh) return { kind: 'thinHigh', volRatio5 };
  }
  return null;
}

/** 往前找最近一筆真的有的資券資料（資券公布比 K 線慢一兩個交易日）。 */
export function latestMargin(a: PeriodAnalysis, index: number): { point: MarginPoint; index: number } | null {
  for (let j = Math.min(index, a.margin.length - 1); j >= 0; j--) {
    const item = a.margin[j];
    if (item && item.balance !== null) return { point: item, index: j };
  }
  return null;
}

/** 週期分數：-100～100，正數偏多。 */
function scoreOf(
  a: Omit<PeriodAnalysis, 'score' | 'divergences'>,
): number {
  const i = a.lastIndex;
  const close = a.bars[i]?.close ?? 0;
  let score = 0;
  const k = a.kd.k[i];
  const d = a.kd.d[i];
  // 趨勢濾網：強勢多頭排列（收盤>MA5>MA20>MA60）下 KD 超買的空方訊號降為中性，不反手加分
  const strongUptrend = isStrongUptrend(close, a.ma5[i], a.ma20[i], a.ma60[i]);
  score += kdScoreContribution(k, d, i >= 1 ? a.kd.k[i - 1] : null, i >= 1 ? a.kd.d[i - 1] : null, strongUptrend);
  const rsi = a.rsi[i];
  if (rsi !== null) {
    score += rsi > 50 ? 8 : -8;
    if (rsi > 70) score -= 4;
    if (rsi < 30) score += 4;
  }
  const hist = a.macd.hist[i];
  const dif = a.macd.dif[i];
  const dea = a.macd.dea[i];
  if (hist !== null) {
    score += hist > 0 ? 10 : -10;
    if (dif !== null && dea !== null) score += dif > dea ? 3 : -3;
    const prevHist = a.macd.hist[i - 1];
    if (prevHist !== null && prevHist !== undefined) {
      if (prevHist <= 0 && hist > 0) score += 6;
      if (prevHist >= 0 && hist < 0) score -= 6;
    }
  }
  const bias = a.bias[i];
  if (bias !== null) {
    score += bias > 0 ? 4 : -4;
    if (bias > 8) score -= 6;
    if (bias < -8) score += 6;
  }
  const ma20 = a.ma20[i];
  if (ma20 !== null) score += close > ma20 ? 9 : -9;
  if (a.trend.state === 'up') score += 12;
  if (a.trend.state === 'down') score -= 12;
  if (a.trend.position === 'breakout') score += 8;
  if (a.trend.position === 'breakdown') score -= 8;
  if (a.trend.position === 'nearUpper') score -= 3;
  if (a.trend.position === 'nearLower') score += 3;

  const vol = a.bars[i]?.volume ?? 0;
  const volMa = a.volMa20[i];
  const prevClose = a.bars[i - 5]?.close ?? close;
  const priceUp = close >= prevClose;
  if (volMa && volMa > 0 && i >= 20) {
    const ratio = vol / volMa;
    if (ratio > 1.2) score += priceUp ? 6 : -8;
    else if (ratio < 0.8) score += priceUp ? 2 : 2;
  }
  const margin = a.margin[i];
  if (margin?.balance !== null && margin?.balance !== undefined) {
    const change = margin.change ?? 0;
    const priceUp20 = close >= (a.bars[i - 20]?.close ?? close);
    if (change > 3) score += priceUp20 ? -4 : 2;
    if (change < -3) score += priceUp20 ? 4 : -2;
  }
  if (margin?.balance && margin?.short !== null && margin?.short !== undefined) {
    const ratio = (margin.short / margin.balance) * 100;
    if (ratio > 5) score -= 4;
    if (margin.shortChange !== null && margin.shortChange < -20) score += 4;
    if (margin.shortChange !== null && margin.shortChange > 20) score -= 4;
  }
  return Math.max(-100, Math.min(100, Math.round(score)));
}

/** 價格與指標的高低點背離：近 60 根內找兩個波段高／低。 */
function findDivergences(bars: Bar[], series: { key: Divergence['indicator']; values: (number | null)[] }[]): Divergence[] {
  const out: Divergence[] = [];
  const n = bars.length;
  if (n < 40) return out;
  const window = Math.min(60, n - 1);
  const start = n - window;
  const swingsHigh: number[] = [];
  const swingsLow: number[] = [];
  for (let i = start + 2; i < n - 2; i++) {
    if (bars[i].high >= bars[i - 1].high && bars[i].high >= bars[i + 1].high && bars[i].high >= bars[i - 2].high && bars[i].high >= bars[i + 2].high) swingsHigh.push(i);
    if (bars[i].low <= bars[i - 1].low && bars[i].low <= bars[i + 1].low && bars[i].low <= bars[i - 2].low && bars[i].low <= bars[i + 2].low) swingsLow.push(i);
  }
  const lastHigh = swingsHigh[swingsHigh.length - 1];
  const prevHigh = swingsHigh[swingsHigh.length - 2];
  const lastLow = swingsLow[swingsLow.length - 1];
  const prevLow = swingsLow[swingsLow.length - 2];
  for (const s of series) {
    const v = s.values;
    if (prevHigh !== undefined && lastHigh !== undefined && v[prevHigh] != null && v[lastHigh] != null) {
      if (bars[lastHigh].high > bars[prevHigh].high && (v[lastHigh] as number) < (v[prevHigh] as number)) out.push({ indicator: s.key, type: 'top' });
    }
    if (prevLow !== undefined && lastLow !== undefined && v[prevLow] != null && v[lastLow] != null) {
      if (bars[lastLow].low < bars[prevLow].low && (v[lastLow] as number) > (v[prevLow] as number)) out.push({ indicator: s.key, type: 'bottom' });
    }
  }
  return out;
}

/** 斐波那契回檔用的五個比例（由小到大）。 */
export const FIB_RATIOS = [0.236, 0.382, 0.5, 0.618, 0.786] as const;

/** 一段波段至少要走這麼多 % 才拿來當費波的錨；週線、月線的波段本來就比較大。 */
export const FIB_MIN_LEG_PCT: Record<Period, number> = { day: 8, week: 12, month: 20 };

export interface FibLevel {
  ratio: number;
  price: number;
}

export interface FibResult {
  /** up＝低點漲到高點（現在在回檔）；down＝高點跌到低點（現在在反彈） */
  direction: 'up' | 'down';
  /** 這一段的起點（漲段是低點、跌段是高點） */
  from: { index: number; price: number; date: string };
  /** 這一段的終點（漲段是高點、跌段是低點） */
  to: { index: number; price: number; date: string };
  /** 終點已被波段點確認；false＝價格還在往同一個方向走，先用目前最新的極值 */
  confirmed: boolean;
  /** 五個比例價位，由高到低排 */
  levels: FibLevel[];
  /** 現價回檔（反彈）到整段的幾 %：0＝還在終點、100＝回到起點、超過 100＝已經穿過起點 */
  retracePct: number;
  /** 整段走了幾 %（依 direction 的方向算） */
  legPct: number;
}

/**
 * 斐波那契回檔：用最近一段明確的波段高低點當錨，算 23.6／38.2／50／61.8／78.6% 五個價位。
 *
 * 錨點規則（要能對使用者講清楚）：
 * 1. 轉折點跟趨勢線用同一套判定（前後各 PIVOT_K 根都比它低／高）。
 * 2. 最後一個已確認的轉折當終點；它對面那個轉折當起點。
 * 3. 終點之後又創新高（新低）時，終點往後移到最新的極值，並標記「還沒確認」。
 * 4. 整段要夠大才畫（日 8%、週 12%、月 20%，或 3 倍 ATR，取大的）；太小的段沒有意義。
 */
export function calcFib(bars: Bar[], period: Period = 'day', window = 120): FibResult | null {
  const last = bars.length - 1;
  if (last < 12) return null;

  // 轉折跟趨勢線共用同一組，兩個工具指的高低點一定對得上
  const all = majorSwings(bars, period, Math.max(60, Math.round(window)));
  if (!all.length) return null;
  const pivots = all.filter(p => !p.forming);
  const formingPivot = all.find(p => p.forming) ?? null;
  if (!pivots.length) return null;

  const atr = atrAt(bars, last);
  const close = bars[last].close;

  // 終點由新到舊試：還沒被確認的最新極值優先，再往回找已確認的轉折
  const endCandidates: { pivot: TrendPivot; confirmed: boolean }[] = [];
  if (formingPivot) endCandidates.push({ pivot: formingPivot, confirmed: false });
  for (let k = pivots.length - 1; k >= 0; k--) endCandidates.push({ pivot: pivots[k], confirmed: true });

  const needBase = FIB_MIN_LEG_PCT[period];
  for (const cand of endCandidates) {
    const endPivot = cand.pivot;
    // 起點是對面的轉折（漲段＝低點、跌段＝高點），由新往舊找第一段站得住又夠大的
    for (let j = pivots.length - 1; j >= 0; j--) {
      const startPivot = pivots[j];
      if (startPivot.type === endPivot.type) continue;
      if (startPivot.index >= endPivot.index - 2) continue;

      const up = endPivot.type === 'high';
      // 起點必須是這一段裡最極端的點：中間不能被更低（漲段）或更高（跌段）的價格破過
      let broken = false;
      for (let i = startPivot.index + 1; i < endPivot.index; i++) {
        if (up ? bars[i].low < startPivot.price : bars[i].high > startPivot.price) { broken = true; break; }
      }
      if (broken) continue;

      const direction: 'up' | 'down' = up ? 'up' : 'down';
      const startPrice = startPivot.price;
      const endPrice = endPivot.price;
      const span = Math.abs(endPrice - startPrice);
      if (!span) continue;
      const legPct = up ? ((endPrice - startPrice) / startPrice) * 100 : ((startPrice - endPrice) / startPrice) * 100;
      const needPct = Math.max(needBase, (atr * 3 / startPrice) * 100);
      if (legPct < needPct) continue;

      const levels = FIB_RATIOS.map(ratio => ({
        ratio,
        price: up ? endPrice - span * ratio : endPrice + span * ratio,
      }));
      const retracePct = up ? ((endPrice - close) / span) * 100 : ((close - endPrice) / span) * 100;
      return {
        direction,
        from: { index: startPivot.index, price: startPrice, date: bars[startPivot.index].date },
        to: { index: endPivot.index, price: endPrice, date: bars[endPivot.index].date },
        confirmed: cand.confirmed,
        levels,
        retracePct,
        legPct,
      };
    }
  }
  return null;
}

// ── 回歸通道：一條平均趨勢線，上下各夾一個標準差 ──

export interface ChannelResult {
  /** 計算用的區間（畫面上看得到的那一段） */
  from: number;
  to: number;
  /** 回歸線：value = intercept + slope × (index − from) */
  intercept: number;
  slope: number;
  /** 收盤價對回歸線的標準差 */
  sigma: number;
  /** 今天的上軌、中線、下軌 */
  upperNow: number;
  midNow: number;
  lowerNow: number;
  /** 現價在通道的位置：0＝下軌、0.5＝中線、1＝上軌 */
  position: number | null;
  /** 上下軌距離 */
  width: number;
  /** 通道寬度佔中線的 %：越小代表這段的走勢越一致 */
  widthPct: number;
}

/**
 * 用畫面上看得到的這一段收盤價做線性回歸，上下各夾一個標準差。
 * 通道窄＝走勢整齊、趨勢可信；通道寬＝來回洗盤，中線沒有參考價值。
 * 有給 from／to 就用那一段（畫面可見範圍）；不足 20 根時往左補到 20 根，最右邊維持在 to。
 */
export function calcChannel(bars: Bar[], windowOrRange: number | { from: number; to: number } = 120): ChannelResult | null {
  const last = bars.length - 1;
  if (last < 19) return null;
  let from: number;
  let to: number;
  if (typeof windowOrRange === 'number') {
    from = Math.max(0, last + 1 - Math.max(20, Math.round(windowOrRange)));
    to = last;
  } else {
    to = Math.max(0, Math.min(last, Math.round(windowOrRange.to)));
    from = Math.max(0, Math.min(to, Math.round(windowOrRange.from)));
    if (to - from + 1 < 20) from = Math.max(0, to - 19);
  }
  const n = to - from + 1;
  if (n < 20) return null;

  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = from; i <= to; i++) {
    const x = i - from;
    const y = bars[i].close;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  if (!denom) return null;
  const slope = (n * sxy - sx * sy) / denom;
  // x = 0 就是區間第一根，回歸值直接從那裡起算
  const intercept = (sy - slope * sx) / n;

  let ss = 0;
  for (let i = from; i <= to; i++) {
    const fitted = intercept + slope * (i - from);
    const diff = bars[i].close - fitted;
    ss += diff * diff;
  }
  const sigma = Math.sqrt(ss / n);

  const midNow = intercept + slope * (to - from);
  const upperNow = midNow + sigma;
  const lowerNow = midNow - sigma;
  const width = upperNow - lowerNow;
  const close = bars[to].close;

  return {
    from,
    to,
    intercept,
    slope,
    sigma,
    upperNow,
    midNow,
    lowerNow,
    position: width > 0 ? (close - lowerNow) / width : null,
    width,
    widthPct: midNow ? (width / Math.abs(midNow)) * 100 : 0,
  };
}

/** 布林通道：20 根收盤均線加減 2 個標準差（母體標準差）。 */
export function calcBoll(bars: Bar[], n = 20, k = 2): BollResult {
  const closes = bars.map(b => b.close);
  const mid = sma(closes, n);
  const upper: (number | null)[] = new Array(bars.length).fill(null);
  const lower: (number | null)[] = new Array(bars.length).fill(null);
  const widths: (number | null)[] = new Array(bars.length).fill(null);
  for (let i = n - 1; i < bars.length; i++) {
    const m = mid[i];
    if (m === null) continue;
    let ss = 0;
    for (let j = i - n + 1; j <= i; j++) {
      const d = closes[j] - m;
      ss += d * d;
    }
    const sigma = Math.sqrt(ss / n);
    upper[i] = m + k * sigma;
    lower[i] = m - k * sigma;
    widths[i] = m ? ((upper[i] as number) - (lower[i] as number)) / Math.abs(m) * 100 : null;
  }
  const i = bars.length - 1;
  const u = upper[i] ?? null;
  const l = lower[i] ?? null;
  const m = mid[i] ?? null;
  const close = bars[i]?.close ?? 0;
  const percentB = u !== null && l !== null && u > l ? (close - l) / (u - l) : null;
  const widthPct = widths[i] ?? null;
  const prevW = widths[i - 1] ?? null;
  const widthTrend: BollResult['widthTrend'] = widthPct === null || prevW === null
    ? null
    : widthPct > prevW * 1.02 ? 'expand' : widthPct < prevW * 0.98 ? 'shrink' : 'flat';
  return { mid, upper, lower, midNow: m, upperNow: u, lowerNow: l, percentB, widthPct, widthTrend };
}

/**
 * 支撐壓力：把畫面這段的前高、前低聚成價位區。
 * 價格差在 max(現價 1%, 0.5 倍 ATR) 內算同一個價位；現價上方的是壓力、下方的是支撐，
 * 各自由近到遠取最多 3 個，並記觸碰到幾次與最近一次的日期。
 */
export function calcSupportResistance(bars: Bar[], range: { from: number; to: number }, period: Period = 'day'): SupportResistanceResult | null {
  const last = bars.length - 1;
  if (last < 12) return null;
  let to = Math.max(0, Math.min(last, Math.round(range.to)));
  let from = Math.max(0, Math.min(to, Math.round(range.from)));
  if (to - from + 1 < 30) from = Math.max(0, to - 29);
  const slice = bars.slice(from, to + 1);
  if (slice.length < 12) return null;
  const pivots = rawPivots(slice, 0, slice.length - 1);
  if (!pivots.length) return { supports: [], resistances: [], from, to };
  const close = slice[slice.length - 1].close || 1;
  const atr = atrAt(slice, slice.length - 1) || close * 0.01;
  const tol = Math.max(close * 0.01, atr * 0.5);
  const sorted = pivots.slice().sort((a, b) => a.price - b.price);
  type Cluster = { sum: number; n: number; touches: number; index: number; date: string; price: number };
  const clusters: Cluster[] = [];
  for (const p of sorted) {
    const cur = clusters[clusters.length - 1];
    if (cur && Math.abs(p.price - cur.price) <= tol) {
      cur.sum += p.price;
      cur.n += 1;
      cur.touches += 1;
      if (p.index > cur.index) { cur.index = p.index; cur.date = slice[p.index].date; }
      cur.price = cur.sum / cur.n;
    } else {
      clusters.push({ sum: p.price, n: 1, touches: 1, index: p.index, date: slice[p.index].date, price: p.price });
    }
  }
  const toLevel = (c: Cluster): SRLevel => ({ price: c.sum / c.n, touches: c.touches, index: from + c.index, date: c.date });
  const all = clusters.map(toLevel);
  const resistances = all.filter(level => level.price > close * 1.001).sort((a, b) => a.price - b.price).slice(0, 3);
  const supports = all.filter(level => level.price < close * 0.999).sort((a, b) => b.price - a.price).slice(0, 3);
  return { supports, resistances, from, to };
}

export function analyzePeriod(bars: Bar[], marginRows: Record<string, any>[], period: Period, trendWindow = 120, trendKey = '', trendGear: TrendGear = 2, view?: { from: number; to: number }): PeriodAnalysis {
  const closes = bars.map(b => b.close);
  const kd = calcKD(bars);
  const rsi = calcRSI(closes);
  const macd = calcMACD(closes);
  const bias = calcBias(closes);
  const ma5 = sma(closes, 5);
  const ma20 = sma(closes, 20);
  const ma60 = sma(closes, 60);
  const volMa20 = sma(bars.map(b => b.volume), 20);
  const margin = alignMargin(bars, marginRows, period);
  const last = bars.length - 1;
  const clampIndex = (value: number) => Math.max(0, Math.min(Math.max(0, last), Math.round(value)));
  let viewFrom = view ? clampIndex(view.from) : Math.max(0, last + 1 - Math.max(20, Math.round(trendWindow)));
  let viewTo = view ? clampIndex(view.to) : last;
  if (viewTo < viewFrom) viewFrom = viewTo;
  const viewRange = { from: viewFrom, to: viewTo };
  const trend = calcTrend(bars, trendWindow, trendKey ? `${trendKey}:${trendWindow}` : '', trendGear, period, viewRange);
  const fib = calcFib(bars, period, trendWindow);
  const channel = calcChannel(bars, viewRange);
  const boll = calcBoll(bars);
  const supportResistance = calcSupportResistance(bars, viewRange, period);
  const base = {
    period,
    bars,
    kd,
    rsi,
    macd,
    bias,
    ma5,
    ma20,
    ma60,
    volMa20,
    margin,
    trend,
    fib,
    channel,
    boll,
    supportResistance,
    viewRange,
    lastIndex: bars.length - 1,
  };
  const divergences = findDivergences(bars, [
    { key: 'kd', values: kd.k },
    { key: 'rsi', values: rsi },
    { key: 'macd', values: macd.dif },
    { key: 'bias', values: bias },
  ]);
  return { ...base, divergences, score: scoreOf(base) };
}
