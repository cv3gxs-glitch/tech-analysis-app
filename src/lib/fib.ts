import { fmtTickPrice } from './tickFormat';
import { lineValueAt, type FibResult, type PeriodAnalysis, type TrendTuning } from './indicators';

/** 回檔／反彈落在哪一段。判讀表跟 AI 分析的判定卡共用同一套說法，不要各寫一份。 */
export function fibZoneWord(direction: 'up' | 'down', r: number): string {
  return direction === 'up'
    ? r <= 23.6 ? '回檔很淺，還在強勢整理'
      : r <= 38.2 ? '在 0.236～0.382 之間，屬強勢回檔'
        : r <= 50 ? '在 0.382～0.5 的回檔帶裡'
          : r <= 61.8 ? '在 0.5～0.618 的回檔帶裡，偏深'
            : r <= 78.6 ? '已跌破 0.618，回檔偏深'
              : r <= 100 ? '回檔極深，快到起點'
                : '已穿過起點，這一段漲勢不成立'
    : r <= 23.6 ? '反彈很淺，跌勢還很強'
      : r <= 38.2 ? '反彈在 0.236～0.382 之間，屬弱勢反彈'
        : r <= 50 ? '反彈到 0.382～0.5 之間'
          : r <= 61.8 ? '反彈到 0.5～0.618 之間，接近多空分界'
            : r <= 78.6 ? '反彈已站上 0.618，跌勢轉弱'
              : r <= 100 ? '反彈極深，快到起點'
                : '已漲回起點之上，這一段跌勢不成立';
}

/** 這一段對多空的意義：漲段淺回檔偏多、漲段跌破 0.618 偏空；跌段反過來。 */
export function fibTone(direction: 'up' | 'down', r: number): 'up' | 'down' | 'neutral' {
  return direction === 'up'
    ? r <= 38.2 ? 'up' : r >= 61.8 ? 'down' : 'neutral'
    : r >= 61.8 ? 'up' : r <= 38.2 ? 'down' : 'neutral';
}

export interface FibBrief {
  direction: 'up' | 'down';
  /** 漲段叫回檔、跌段叫反彈 */
  moveWord: '回檔' | '反彈';
  fromDate: string;
  fromPrice: number;
  toDate: string;
  toPrice: number;
  /** 這段波段本身的漲跌幅（%），不看正負 */
  legPct: number;
  /** 回檔／反彈幅度（%），以這一段波段幅度為 100 */
  retracePct: number;
  zone: string;
  tone: 'up' | 'down' | 'neutral';
  /** 0.618 的價位 */
  p618: number | null;
  /** 現價在 0.618 的哪一側、差幾 %（正＝在 0.618 上方） */
  gap618Pct: number;
  /** 收盤要穿破到這個價才算真的穿越 0.618 */
  breakPrice: number | null;
  /** 漲段是「跌破」0.618、跌段是「站上」0.618 */
  breakSide: 'below' | 'above';
  /** 波段終點是不是已經被轉折確認；還沒就是今天為止的新高／新低 */
  confirmed: boolean;
  levels: { ratio: number; price: number }[];
  /** 比例價位剛好疊在均線、趨勢線或近期高低附近（最多兩條） */
  confluence: string[];
  /** 給判定卡與 AI 的一行摘要 */
  line: string;
}

const dateText = (date: string): string => (date && date.length === 8 ? `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))}` : date);
const priceText = (value: number, market?: string): string => fmtTickPrice(market, value);
const ratioText = (ratio: number): string => `${Math.round(ratio * 1000) / 10}%`;

/**
 * 把算好的波段整理成一句給 AI 與判定卡看的摘要。
 * 價位、破線門檻與共振點都跟判讀表同一個來源（同一把破線尺、同樣 1% 內才算疊到）。
 */
export function buildFibBrief(a: PeriodAnalysis, tune: TrendTuning, market?: string): FibBrief | null {
  const fib: FibResult | null = a.fib;
  if (!fib) return null;
  const i = a.lastIndex;
  const close = a.bars[i]?.close ?? 0;
  const up = fib.direction === 'up';
  const r = fib.retracePct;
  const p618 = fib.levels.find(level => level.ratio === 0.618)?.price ?? null;
  const gap618Pct = p618 ? ((close - p618) / p618) * 100 : 0;

  const buffer = p618 ? Math.max((p618 * tune.piercePct) / 100, a.trend.outlook.atr * tune.pierceAtr) : 0;
  const breakPrice = p618 ? (up ? p618 - buffer : p618 + buffer) : null;

  const tr = a.trend;
  const o = tr.outlook;
  const refs: { name: string; value: number | null }[] = [
    { name: 'MA20', value: a.ma20[i] },
    { name: 'MA60', value: a.ma60[i] },
    { name: tr.fallback ? '近期高點' : '壓力線', value: tr.upper ? lineValueAt(tr.upper, i) : o.upperNow },
    { name: tr.fallback ? '近期低點' : '支撐線', value: tr.lower ? lineValueAt(tr.lower, i) : o.lowerNow },
  ];
  const confluence: string[] = [];
  const used = new Set<number>();
  for (const ratio of [0.618, 0.5, 0.382, 0.236, 0.786]) {
    if (confluence.length >= 2) break;
    const value = fib.levels.find(level => level.ratio === ratio)?.price;
    if (!value) continue;
    for (let ri = 0; ri < refs.length; ri++) {
      const ref = refs[ri];
      if (used.has(ri) || ref.value === null || !Number.isFinite(ref.value) || !ref.value) continue;
      if (Math.abs(value - ref.value) / ref.value <= 0.01) {
        confluence.push(`${ratioText(ratio)} 的 ${priceText(value, market)} 疊在 ${ref.name} 附近`);
        used.add(ri);
        break;
      }
    }
  }

  // 講的是「現在離這段終點回來多少」，不是今天漲還是跌，所以寫成位置而不是動作
  const movePhrase = up ? `從高點回跌 ${r.toFixed(1)}%` : `從低點回來 ${r.toFixed(1)}%`;
  const gapText = !p618 ? ''
    : up
      ? close >= p618 ? `還在 0.618（${priceText(p618, market)}）之上 ${gap618Pct.toFixed(1)}%`
        : `已跌破 0.618（${priceText(p618, market)}）${Math.abs(gap618Pct).toFixed(1)}%`
      : close <= p618 ? `距 0.618（${priceText(p618, market)}）還有 ${Math.abs(gap618Pct).toFixed(1)}%`
        : `已站上 0.618（${priceText(p618, market)}）${gap618Pct.toFixed(1)}%`;

  return {
    direction: fib.direction,
    moveWord: up ? '回檔' : '反彈',
    fromDate: dateText(fib.from.date),
    fromPrice: fib.from.price,
    toDate: dateText(fib.to.date),
    toPrice: fib.to.price,
    legPct: fib.legPct,
    retracePct: r,
    zone: fibZoneWord(fib.direction, r),
    tone: fibTone(fib.direction, r),
    p618,
    gap618Pct,
    breakPrice,
    breakSide: up ? 'below' : 'above',
    confirmed: fib.confirmed,
    levels: fib.levels.map(level => ({ ratio: level.ratio, price: level.price })),
    confluence,
    line: `${movePhrase}｜${fibZoneWord(fib.direction, r)}${gapText ? `｜${gapText}` : ''}`,
  };
}
