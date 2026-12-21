import { marketData } from '@cubelv/sdk';
import { fmtTickPrice } from './tickFormat';
import { sma, toBar, type Bar } from './indicators';
import { isUS, marketClock, marketOpen } from './markets';

export type IntradayPeriod = '1m' | '5m' | '15m';

export const INTRADAY_LABEL: Record<IntradayPeriod, string> = { '1m': '1 分', '5m': '5 分', '15m': '15 分' };

export const intradayPeriodOf = (value: unknown): IntradayPeriod => (value === '1m' || value === '15m' ? value : '5m');

export interface FourLines {
  /** 均價線：當日累計成交金額 ÷ 累計成交量（每天開盤重算） */
  vwap: (number | null)[];
  /** 快線：收盤價 5 根均線 */
  fast: (number | null)[];
  /** 慢線：收盤價 20 根均線 */
  slow: (number | null)[];
  /** 量價線：最近 20 根以成交量加權的平均價（滾動） */
  volumePrice: (number | null)[];
}

export type SignalKind = 'bull' | 'bear' | 'strongBull' | 'strongBear';

export interface FourSignal {
  index: number;
  date: string;
  time: string;
  kind: SignalKind;
  label: string;
  reasons: string[];
}

export interface FourLineSnapshot {
  ok: boolean;
  reason: string;
  arrangement: 'bull' | 'bear' | 'mixed';
  arrangementWord: string;
  positionWord: string;
  lines: { vwap: number | null; fast: number | null; slow: number | null; volumePrice: number | null };
  last: { price: number; changePct: number | null; date: string; time: string } | null;
  signals: FourSignal[];
  latestSignal: FourSignal | null;
  todaySignals: FourSignal[];
  updatedAt: number;
}

const timeOfBar = (bar: Bar): string => {
  if (bar.at && bar.at.length >= 16) return bar.at.slice(11, 16);
  if (bar.ts) {
    const d = new Date(bar.ts * 1000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return '';
};

/** 抓分鐘 K：台股上市櫃與美股有分 K；興櫃等沒有就回空陣列。 */
export async function fetchIntradayBars(market: string, symbol: string, interval: IntradayPeriod): Promise<Bar[]> {
  if (!['TWSE', 'TPEX', 'NASDAQ', 'NYSE', 'AMEX'].includes(market)) return [];
  try {
    const response = await marketData.history(market as any, symbol, { interval, limit: 2000 });
    const bars = (response?.bars ?? []).map(toBar).filter(bar => bar.close > 0 && Number.isFinite(bar.ts));
    if (!bars.length) return [];
    const clock = marketClock(market);
    const open = marketOpen(market, clock);
    const last = bars[bars.length - 1];
    if (open && last.date === clock.ymd) return bars.map((bar, i) => (i === bars.length - 1 ? { ...bar, live: true } : bar));
    return bars;
  } catch {
    return [];
  }
}

export function computeFourLines(bars: Bar[]): FourLines {
  const closes = bars.map(b => b.close);
  const fast = sma(closes, 5);
  const slow = sma(closes, 20);
  const vwap: (number | null)[] = new Array(bars.length).fill(null);
  const volumePrice: (number | null)[] = new Array(bars.length).fill(null);
  let day = '';
  let cumPV = 0;
  let cumVol = 0;
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const typical = (bar.high + bar.low + bar.close) / 3;
    if (bar.date !== day) {
      day = bar.date;
      cumPV = 0;
      cumVol = 0;
    }
    cumPV += typical * bar.volume;
    cumVol += bar.volume;
    vwap[i] = cumVol > 0 ? cumPV / cumVol : typical;
    let pv = 0;
    let v = 0;
    for (let j = Math.max(0, i - 19); j <= i; j++) {
      const t = (bars[j].high + bars[j].low + bars[j].close) / 3;
      pv += t * bars[j].volume;
      v += bars[j].volume;
    }
    volumePrice[i] = v > 0 ? pv / v : typical;
  }
  return { vwap, fast, slow, volumePrice };
}

const val = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v);

export function buildFourLineSnapshot(bars: Bar[], lines?: FourLines): FourLineSnapshot {
  const now = Date.now();
  if (!bars.length) {
    return {
      ok: false,
      reason: '讀不到分鐘 K 資料（興櫃或目前沒有分 K）',
      arrangement: 'mixed',
      arrangementWord: '沒有資料',
      positionWord: '',
      lines: { vwap: null, fast: null, slow: null, volumePrice: null },
      last: null,
      signals: [],
      latestSignal: null,
      todaySignals: [],
      updatedAt: now,
    };
  }
  const four = lines ?? computeFourLines(bars);
  const signals: FourSignal[] = [];
  for (let i = 1; i < bars.length; i++) {
    const close = bars[i].close;
    const prevClose = bars[i - 1].close;
    const f = four.fast[i];
    const s = four.slow[i];
    const pf = four.fast[i - 1];
    const ps = four.slow[i - 1];
    const v = four.vwap[i];
    const pv = four.vwap[i - 1];
    const vp = four.volumePrice[i];
    const pvp = four.volumePrice[i - 1];
    if (![f, s, pf, ps, v, pv, vp, pvp].every(val)) continue;
    const bullReasons: string[] = [];
    const bearReasons: string[] = [];
    if (pf <= ps && (f as number) > (s as number)) bullReasons.push('快線向上穿越慢線（黃金交叉）');
    if (pf >= ps && (f as number) < (s as number)) bearReasons.push('快線向下跌破慢線（死亡交叉）');
    if (pf <= (pv as number) && (f as number) > (v as number)) bullReasons.push('快線站上均價線');
    if (pf >= (pv as number) && (f as number) < (v as number)) bearReasons.push('快線跌破均價線');
    if (prevClose <= (pv as number) && close > (v as number)) bullReasons.push('股價站上均價線');
    if (prevClose >= (pv as number) && close < (v as number)) bearReasons.push('股價跌破均價線');
    if (pvp <= (pv as number) && (vp as number) > (v as number)) bullReasons.push('量價線站上均價線');
    if (pvp >= (pv as number) && (vp as number) < (v as number)) bearReasons.push('量價線跌破均價線');
    if (!bullReasons.length && !bearReasons.length) continue;
    const bull = bullReasons.length > 0;
    // 當根成交量 vs 前 20 根平均量
    let volSum = 0;
    let volN = 0;
    for (let j = Math.max(0, i - 20); j < i; j++) { volSum += bars[j].volume; volN++; }
    const avgVol = volN ? volSum / volN : 0;
    const volRatio = avgVol > 0 ? bars[i].volume / avgVol : 0;
    const arranged = bull ? close > (v as number) && (f as number) > (s as number) : close < (v as number) && (f as number) < (s as number);
    const strong = arranged && volRatio >= 1.5;
    const reasons = bull ? bullReasons : bearReasons;
    if (strong) reasons.push(`${bull ? '多頭' : '空頭'}排列成立`, `當根量 ${volRatio.toFixed(1)} 倍前 20 根均量`);
    const kind: SignalKind = strong ? (bull ? 'strongBull' : 'strongBear') : bull ? 'bull' : 'bear';
    const label = strong
      ? bull ? '強勢多頭訊號' : '強勢空頭訊號'
      : reasons[0];
    signals.push({ index: i, date: bars[i].date, time: timeOfBar(bars[i]), kind, label, reasons });
  }

  const i = bars.length - 1;
  const close = bars[i].close;
  const v = four.vwap[i];
  const f = four.fast[i];
  const s = four.slow[i];
  const vp = four.volumePrice[i];
  let arrangement: FourLineSnapshot['arrangement'] = 'mixed';
  if (val(v) && val(f) && val(s)) {
    if (close > v && f > s) arrangement = 'bull';
    else if (close < v && f < s) arrangement = 'bear';
  }
  const arrangementWord = arrangement === 'bull' ? '偏多排列' : arrangement === 'bear' ? '偏空排列' : '多空糾結';
  const bits: string[] = [];
  if (val(v)) bits.push(close >= v ? '股價在均價線上方' : '股價在均價線下方');
  if (val(f) && val(s)) bits.push(f >= s ? '快線在慢線上方' : '快線在慢線下方');
  if (val(vp) && val(v)) bits.push(vp >= v ? '量價線在均價線上方' : '量價線在均價線下方');
  const positionWord = bits.join('，');
  const lastBar = bars[i];
  const prevClose = bars[i - 1]?.close ?? null;
  const today = lastBar.date;
  const todaySignals = signals.filter(sig => sig.date === today).slice(-30).reverse();
  const latestSignal = signals.length ? signals[signals.length - 1] : null;

  return {
    ok: true,
    reason: '',
    arrangement,
    arrangementWord,
    positionWord,
    lines: { vwap: v ?? null, fast: f ?? null, slow: s ?? null, volumePrice: vp ?? null },
    last: {
      price: close,
      changePct: prevClose && prevClose > 0 ? ((close - prevClose) / prevClose) * 100 : null,
      date: today,
      time: timeOfBar(lastBar),
    },
    signals: signals.slice(-80),
    latestSignal,
    todaySignals,
    updatedAt: now,
  };
}


/** 即時報價需要的最小欄位（SDK 的 MarketQuoteView 或備援報價都符合）。 */
export interface LiveQuoteLite {
  price: number | null;
  totalVolume?: number | null;
  tradeDate?: string | null;
  receivedAt?: string | null;
}


/** 交易日當地時區（台股台北、美股紐約）的時差字串，例如 +08:00、-05:00。 */
const marketOffsetOf = (market: string, sampleAt?: string): string => {
  if (!isUS(market)) return '+08:00';
  const match = sampleAt ? /([+-]\d{2}:\d{2})$/.exec(sampleAt) : null;
  return match ? match[1] : '-05:00';
};

interface BucketInfo {
  ymd: string;
  hhmm: string;
  at: string;
  ts: number;
  minutes: number;
}

/** 依交易所當地時間，算出現在這一根分鐘 K 的結束時刻（平台分 K 的 at 是該根結束時間）。 */
function currentBucket(market: string, interval: IntradayPeriod, sampleAt?: string): BucketInfo | null {
  const clock = marketClock(market);
  if (!marketOpen(market, clock)) return null;
  const m = interval === '1m' ? 1 : interval === '5m' ? 5 : 15;
  const start = isUS(market) ? 570 : 540;
  const end = isUS(market) ? 960 : 810;
  if (clock.minutes < start || clock.minutes >= end) return null;
  const endMin = Math.min(end, start + (Math.floor((clock.minutes - start) / m) + 1) * m);
  const hh = String(Math.floor(endMin / 60)).padStart(2, '0');
  const mm = String(endMin % 60).padStart(2, '0');
  const ymd = clock.ymd;
  const hhmm = `${hh}:${mm}`;
  const offset = marketOffsetOf(market, sampleAt);
  const localEpoch = Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)), Number(hh), Number(mm), 0) / 1000;
  const offMatch = /^([+-])(\d{2}):(\d{2})$/.exec(offset);
  const offSec = offMatch ? (offMatch[1] === '-' ? -1 : 1) * (Number(offMatch[2]) * 60 + Number(offMatch[3])) * 60 : 0;
  return { ymd, hhmm, at: `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}T${hhmm}:00${offset}`, ts: localEpoch - offSec, minutes: endMin };
}

/**
 * 用即時報價補「正在走的那一根」分鐘 K：收盤、最高、最低與當根成交量都跟著成交即時更新；
 * 換到新的分鐘就接上新的一根。盤後或報價還停在別的交易日時不動，交給平台的正式分 K。
 */
export function applyQuoteToBars(bars: Bar[], market: string, interval: IntradayPeriod, quote: LiveQuoteLite | null | undefined): Bar[] {
  if (!bars.length || !quote) return bars;
  const price = quote.price;
  if (price === null || price === undefined || !Number.isFinite(Number(price)) || Number(price) <= 0) return bars;
  const last = bars[bars.length - 1];
  const bucket = currentBucket(market, interval, last.at);
  if (!bucket) return bars;
  if (quote.tradeDate && quote.tradeDate !== bucket.ymd) return bars;
  const lastHhmm = last.at && last.at.length >= 16 ? last.at.slice(11, 16) : '';
  const p = Number(price);
  const totalVol = quote.totalVolume !== undefined && quote.totalVolume !== null && Number.isFinite(Number(quote.totalVolume)) ? Number(quote.totalVolume) : null;

  if (last.date === bucket.ymd && lastHhmm === bucket.hhmm) {
    let priorVol = 0;
    for (let i = 0; i < bars.length - 1; i++) if (bars[i].date === bucket.ymd) priorVol += bars[i].volume;
    const nextVol = totalVol !== null ? Math.max(last.volume, totalVol - priorVol) : last.volume;
    const copy = bars.slice();
    copy[copy.length - 1] = {
      ...last,
      high: Math.max(last.high, p),
      low: Math.min(last.low, p),
      close: p,
      volume: nextVol,
      live: true,
    };
    return copy;
  }
  if (last.date === bucket.ymd && lastHhmm > bucket.hhmm) return bars;

  let priorVol = 0;
  for (const bar of bars) if (bar.date === bucket.ymd) priorVol += bar.volume;
  const newVol = totalVol !== null ? Math.max(0, totalVol - priorVol) : 0;
  const next: Bar = {
    date: bucket.ymd,
    at: bucket.at,
    ts: bucket.ts,
    open: p,
    high: p,
    low: p,
    close: p,
    volume: newVol,
    live: true,
  };
  return [...bars, next];
}

export interface FourLineAdvice {
  verdict: 'bull' | 'bear' | 'mixed';
  verdictLabel: string;
  headline: string;
  actions: string[];
  caution: string;
  shortAction: string;
  latestSignalLine: string;
}

const REASON_PLAIN: Record<string, string> = {
  '快線向上穿越慢線（黃金交叉）': '短線平均價（快線）向上穿越長線平均價（慢線），短線轉強',
  '快線向下跌破慢線（死亡交叉）': '短線平均價（快線）向下跌破長線平均價（慢線），短線轉弱',
  '快線站上均價線': '短線平均價（快線）站上今天的平均成本（均價線），短線轉強',
  '快線跌破均價線': '短線平均價（快線）跌破今天的平均成本（均價線），短線轉弱',
  '股價站上均價線': '股價重新站上今天的平均成本（均價線），買方想把價格拉回來',
  '股價跌破均價線': '股價跌破今天的平均成本（均價線），賣壓比較重',
  '量價線站上均價線': '把成交量算進去的平均成本（量價線）站上今天的平均成本（均價線），大單成本開始轉強',
  '量價線跌破均價線': '把成交量算進去的平均成本（量價線）跌破今天的平均成本（均價線），大單成本開始轉弱',
};

/** 把一個訊號翻成一般人看得懂的一句話。 */
export function plainSignalText(signal: FourSignal): string {
  const strong = signal.kind === 'strongBull' || signal.kind === 'strongBear';
  const base = signal.reasons.filter(reason => !reason.includes('排列成立') && !reason.startsWith('當根量'));
  const vol = signal.reasons.find(reason => reason.startsWith('當根量'));
  const baseText = base.map(reason => REASON_PLAIN[reason] ?? reason).join('；');
  if (strong) {
    const bull = signal.kind === 'strongBull';
    const multiple = vol?.match(/[\d.]+/)?.[0];
    return `${bull ? '強勢多頭' : '強勢空頭'}訊號：${baseText}${baseText ? '；' : ''}${bull ? '多方' : '空方'}排列成立${multiple ? `，成交量也是前 20 根平均量的 ${multiple} 倍` : '，成交量明顯放大'}。`;
  }
  return `${baseText || signal.label}。`;
}

/** 清單、標籤用的短句。 */
export function shortSignalText(signal: FourSignal): string {
  if (signal.kind === 'strongBull') return '強勢轉多';
  if (signal.kind === 'strongBear') return '強勢轉空';
  const first = signal.reasons[0] ?? signal.label;
  const shortMap: Record<string, string> = {
    '快線向上穿越慢線（黃金交叉）': '快線穿越慢線轉強',
    '快線向下跌破慢線（死亡交叉）': '快線跌破慢線轉弱',
    '快線站上均價線': '快線站上均價線轉強',
    '快線跌破均價線': '快線跌破均價線轉弱',
    '股價站上均價線': '站上均價線轉強',
    '股價跌破均價線': '跌破均價線轉弱',
    '量價線站上均價線': '量價線站上均價線轉強',
    '量價線跌破均價線': '量價線跌破均價線轉弱',
  };
  return shortMap[first] ?? first;
}

/** 依目前的四線排列給白話結論與可以怎麼做（附實際價位）。 */
export function buildFourLineAdvice(snapshot: FourLineSnapshot | null | undefined, market?: string): FourLineAdvice | null {
  if (!snapshot || !snapshot.ok || !snapshot.last) return null;
  const close = snapshot.last.price;
  const v = snapshot.lines.vwap;
  const f = snapshot.lines.fast;
  const s = snapshot.lines.slow;
  const latestSignalLine = snapshot.latestSignal
    ? `最新訊號 ${snapshot.latestSignal.time}：${plainSignalText(snapshot.latestSignal)}`
    : '今天還沒有交叉訊號。';

  if (v === null || f === null || s === null) {
    return {
      verdict: 'mixed',
      verdictLabel: '資料不足',
      headline: '均線資料還不夠，先等幾根 K 棒走完再看。',
      actions: [],
      caution: '',
      shortAction: '資料不足，先觀察',
      latestSignalLine,
    };
  }

  const p = fmtTickPrice(market, close);
  const vp = fmtTickPrice(market, v);
  const fp = fmtTickPrice(market, f);
  const sp = fmtTickPrice(market, s);
  // 取整後可能跟另一條線同價：講「附近／幾乎同價」，不要寫成 2,130 站上 2,130
  const priceVsVwap = p === vp
    ? `股價 ${p} 在今天的平均成交價（均價線 ${vp}）附近`
    : close >= v
      ? `股價 ${p} 站在今天的平均成交價（均價線 ${vp}）上方`
      : `股價 ${p} 在今天的平均成交價（均價線 ${vp}）下方`;
  const fastVsSlow = (aboveFlag: boolean) => fp === sp
    ? `快線 ${fp} 與慢線 ${sp} 幾乎同價`
    : aboveFlag
      ? `快線 ${fp} 也在慢線 ${sp} 上方`
      : `快線 ${fp} 也在慢線 ${sp} 下方`;
  const diffPct = v > 0 ? ((close - v) / v) * 100 : 0;
  let caution = '';
  if (diffPct > 2) caution = `現在股價比今天的平均成交價高 ${diffPct.toFixed(1)}%，追高風險比較大，等回到均價線 ${vp} 附近再看。`;
  else if (diffPct < -2) caution = `現在股價比今天的平均成交價低 ${Math.abs(diffPct).toFixed(1)}%，別急著攤平，等重新站回均價線 ${vp} 再看。`;

  if (snapshot.arrangement === 'bull') {
    return {
      verdict: 'bull',
      verdictLabel: '偏多',
      headline: `${priceVsVwap}，${fastVsSlow(f >= s)}，短線走勢偏多。`,
      actions: [
        `手上有持股：可以續抱，用均價線 ${vp} 當防守價，跌破 ${vp} 就先減碼。`,
        `想進場：等股價回到均價線 ${vp} 附近沒有跌破再考慮，不要直接追高。`,
        `轉弱訊號：快線 ${fp} 跌到慢線 ${sp} 下方，或股價跌破 ${vp}，就不要續抱。`,
      ],
      caution,
      shortAction: '偏多，回均價線附近可留意',
      latestSignalLine,
    };
  }
  if (snapshot.arrangement === 'bear') {
    return {
      verdict: 'bear',
      verdictLabel: '偏空',
      headline: `${priceVsVwap}，${fastVsSlow(f >= s)}，短線走勢偏空。`,
      actions: [
        `手上有持股：反彈到均價線 ${vp} 附近如果站不回去，先減碼。`,
        `想進場：先不要承接，等股價重新站回均價線 ${vp}，而且快線 ${fp} 回到慢線 ${sp} 上方，再開始觀察。`,
      ],
      caution,
      shortAction: '偏空，反彈別追',
      latestSignalLine,
    };
  }

  const above = close >= v;
  const fastAbove = f >= s;
  let headline = '股價與均價線、快線與慢線的方向還不一致，現在多空糾結，先觀望。';
  if (above && !fastAbove) headline = `${priceVsVwap}，但${fp === sp ? `快線 ${fp} 與慢線 ${sp} 幾乎同價` : `快線 ${fp} 已跌到慢線 ${sp} 下方`}，漲勢鈍化，先觀望。`;
  else if (!above && fastAbove) headline = `${fp === sp ? `快線 ${fp} 與慢線 ${sp} 幾乎同價` : `快線 ${fp} 還在慢線 ${sp} 上方`}，但${p === vp ? `股價 ${p} 在均價線 ${vp} 附近` : `股價 ${p} 已跌破今天的平均成交價（均價線 ${vp}）`}，多頭轉弱，先觀望。`;
  return {
    verdict: 'mixed',
    verdictLabel: '觀望',
    headline,
    actions: [
      '先觀望，不急著做決定。',
      `轉強條件：股價站上均價線 ${vp}，同時快線 ${fp} 站上慢線 ${sp}。`,
      `轉弱警戒：股價跌破均價線 ${vp}，或快線 ${fp} 跌破慢線 ${sp}，先減碼。`,
    ],
    caution,
    shortAction: '觀望，等站回均價線',
    latestSignalLine,
  };
}

export const fourLinePlainNote = '均價線＝今天所有成交的平均成本；快線＝最近 5 根的平均價；慢線＝最近 20 根的平均價；量價線＝把成交量算進去的近期平均成本。';

export const fourLineZone = (market: string): string => (isUS(market) ? 'America/New_York' : 'Asia/Taipei');
