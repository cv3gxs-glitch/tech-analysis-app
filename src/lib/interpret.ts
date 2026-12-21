import { forwardStats, isStrongUptrend, latestMargin, lineValueAt, effectiveGear, volumeDivergenceAt, TREND_GEARS, FIB_MIN_LEG_PCT, type PeriodAnalysis, type Period, type SRLevel } from './indicators';
import { fibTone, fibZoneWord } from './fib';
import { buildChannelBrief, channelWidthWord } from './channel';
import { fmtTickPrice } from './tickFormat';

export type MainKey = 'kd' | 'rsi' | 'macd' | 'bias';
export type MaKey = 'ma5' | 'ma20' | 'ma60';
export type SubKey = 'volume' | 'margin' | 'short';
export type IndicatorKey = MainKey | MaKey | 'trend' | 'fib' | 'channel' | 'boll' | 'support' | SubKey;

export interface IndicatorRow {
  key: IndicatorKey;
  name: string;
  /** 目前數值（一行） */
  value: string;
  /** 所處位置：超買、超賣、中性… */
  state: string;
  /** 方向：交叉、斜率、變化 */
  direction: string;
  /** 這檔股票自己的歷史勝率 */
  stat: string;
  tone: 'up' | 'down' | 'neutral';
}

export const PERIOD_WORD: Record<Period, { now: string; label: string; bar: string; horizon: number }> = {
  day: { now: '今日', label: '日線', bar: '根日K', horizon: 5 },
  week: { now: '本週', label: '週線', bar: '根週K', horizon: 4 },
  month: { now: '本月', label: '月線', bar: '根月K', horizon: 3 },
};

const f = (value: number | null | undefined, digits = 1): string => (value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(digits));
const f0 = (value: number | null | undefined): string => (value === null || value === undefined || !Number.isFinite(value) ? '—' : Math.round(value).toLocaleString('zh-TW'));
const signed = (value: number | null | undefined, digits = 1): string => (value === null || value === undefined || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(digits)}`);

const toneOf = (bullish: boolean | null): IndicatorRow['tone'] => (bullish === null ? 'neutral' : bullish ? 'up' : 'down');


// 破線緩衝是「線外還要再多幾元」的金額，不是價位；單獨講的時候一律帶「元」
const moneyValue = (value: number): string =>
  Math.abs(value) >= 100 ? Math.round(value).toLocaleString('zh-TW')
    : Math.abs(value) >= 10 ? value.toFixed(0)
      : Math.abs(value) >= 1 ? value.toFixed(1) : value.toFixed(2);
const money = (value: number): string => `${moneyValue(value)} 元`;

/** 上下兩條線的破線緩衝：通常一樣，差得多就把範圍寫出來 */
const bufferGapText = (o: PeriodAnalysis['trend']['outlook']): string => {
  if (o.upperNow === null || o.lowerNow === null || o.upperBreak === null || o.lowerBreak === null) return '—';
  const lower = o.lowerNow - o.lowerBreak;
  const upper = o.upperBreak - o.upperNow;
  return Math.abs(upper - lower) < 0.5 ? money(lower) : `${moneyValue(lower)}～${money(upper)}`;
};

/**
 * 這檔自己在「同樣的狀態」下後來怎麼走。label 一定跟上面那句 state 同一格，
 * 不是另外挑一個條件：現在量縮就統計量縮，不會拿爆量的紀錄來講。
 */
function statLine(a: PeriodAnalysis, cond: (i: number) => boolean, label: string, horizon: number, minCount = 5): string {
  const stat = forwardStats(a.bars, cond, horizon);
  const bar = PERIOD_WORD[a.period].bar;
  if (!stat.count) return `過去 ${a.bars.length} ${bar}裡沒有出現過${label}`;
  if (stat.count < minCount) return `過去 ${a.bars.length} ${bar}裡，${label}只有 ${stat.count} 段，樣本偏少`;
  return `過去 ${a.bars.length} ${bar}裡，${label}有 ${stat.count} 段，${horizon} ${bar}後平均 ${signed(stat.avg ?? 0, 1)}%、上漲 ${(stat.rate ?? 0).toFixed(0)}%`;
}

const shortDate = (date: string | null | undefined): string => (date && date.length === 8 ? `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))}` : '');

const crossWithin = (a: PeriodAnalysis, fast: (number | null)[], slow: (number | null)[], span = 2): 'golden' | 'death' | null => {
  const i = a.lastIndex;
  for (let j = Math.max(1, i - span + 1); j <= i; j++) {
    if (fast[j] === null || slow[j] === null || fast[j - 1] === null || slow[j - 1] === null) continue;
    const prev = (fast[j - 1] as number) - (slow[j - 1] as number);
    const now = (fast[j] as number) - (slow[j] as number);
    if (prev <= 0 && now > 0) return 'golden';
    if (prev >= 0 && now < 0) return 'death';
  }
  return null;
};

export function buildRows(a: PeriodAnalysis, opts: { marginUnit: 'lots' | 'amount'; market?: string }): IndicatorRow[] {
  if (!a.bars.length || a.lastIndex < 0) return [];
  const i = a.lastIndex;
  const horizon = PERIOD_WORD[a.period].horizon;
  const rows: IndicatorRow[] = [];
  // 台股成交量算張、美股算股；融資融券只有台股有，美股不列這兩行
  const taiwan = !opts.market || ['TWSE', 'TPEX', 'ESB'].includes(opts.market);
  const volUnit = taiwan ? '張' : '股';
  const price = (value: number | null | undefined) => fmtTickPrice(opts.market, value);

  // 均線：MA5 / MA20 / MA60，各自一行，顏色跟主圖上的線一致
  {
    const specs: { key: MaKey; n: number }[] = [
      { key: 'ma5', n: 5 },
      { key: 'ma20', n: 20 },
      { key: 'ma60', n: 60 },
    ];
    for (const spec of specs) {
      const values = spec.key === 'ma5' ? a.ma5 : spec.key === 'ma20' ? a.ma20 : a.ma60;
      const ma = values[i];
      const prev = values[i - 3] ?? values[i - 1];
      const close = a.bars[i]?.close ?? 0;
      const gap = ma !== null && ma !== 0 ? ((close - ma) / ma) * 100 : null;
      const word = `${spec.n} ${PERIOD_WORD[a.period].label}`;
      const state = gap === null ? '資料不足'
        : Math.abs(gap) < 0.3 ? `貼著 ${word}`
          : gap > 0 ? `股價在 ${word}上方 ${gap.toFixed(1)}%`
            : `股價在 ${word}下方 ${Math.abs(gap).toFixed(1)}%`;
      const drift = ma !== null && prev !== null && prev !== undefined && prev !== 0 ? ((ma - prev) / prev) * 100 : null;
      const direction = drift === null ? '—' : Math.abs(drift) < 0.15 ? '均線走平' : drift > 0 ? '均線上彎' : '均線下彎';
      // 統計跟著上面那句走：貼著就統計貼著、在上方就統計在上方，不固定統計「站上均線」
      const gapAt = (idx: number): number | null => {
        const m = values[idx];
        return m !== null && m !== undefined && m !== 0 ? ((a.bars[idx].close - m) / m) * 100 : null;
      };
      const bucket = gap === null ? null : Math.abs(gap) < 0.3 ? 'touch' : gap > 0 ? 'above' : 'below';
      const cond = bucket === 'touch' ? (idx: number) => { const g = gapAt(idx); return g !== null && Math.abs(g) < 0.3; }
        : bucket === 'above' ? (idx: number) => { const g = gapAt(idx); return g !== null && g >= 0.3; }
          : bucket === 'below' ? (idx: number) => { const g = gapAt(idx); return g !== null && g <= -0.3; }
            : () => false;
      const label = bucket === 'touch' ? `貼著 ${word}` : bucket === 'above' ? `股價在 ${word}上方` : `股價在 ${word}下方`;
      rows.push({
        key: spec.key,
        name: `MA${spec.n}`,
        value: price(ma),
        state,
        direction,
        stat: statLine(a, cond, label, horizon),
        tone: toneOf(gap !== null ? gap > 0 : null),
      });
    }
  }

  // KD
  {
    const k = a.kd.k[i];
    const d = a.kd.d[i];
    const cross = crossWithin(a, a.kd.k, a.kd.d);
    const state = k === null ? '資料不足' : k >= 80 ? '高檔（超買區）' : k <= 20 ? '低檔（超賣區）' : k >= 50 ? '中軸上方' : '中軸下方';
    // 趨勢濾網：強勢多頭排列（收盤>MA5>MA20>MA60）下 KD 超買，空方訊號只降為中性、不反手講多
    const strongUp = isStrongUptrend(a.bars[i]?.close, a.ma5[i], a.ma20[i], a.ma60[i]);
    const kdDowngraded = strongUp && k !== null && k >= 80;
    const direction = (cross === 'golden' ? 'K 剛向上穿越 D（黃金交叉）' : cross === 'death' ? 'K 剛向下跌破 D（死亡交叉）' : k !== null && d !== null ? (k > d ? 'K 在 D 之上（多頭排列）' : 'K 在 D 之下（空頭排列）') : '—')
      + (kdDowngraded ? '；強勢多頭排列下超買降權，只當中性觀察、不單獨看空' : '');
    // 統計跟 state 同一格：中段再分 K 在 D 之上／之下，不會一律拿「K 在 D 之上」來講；
    // 降權時歷史統計也用同一個條件（超買＋強勢多頭排列），不拿一般超買的紀錄來講
    const midUp = k !== null && d !== null && k > d;
    const inMid = (kk: number | null, dd: number | null) => kk !== null && dd !== null && kk > 20 && kk < 80;
    const strongUpAt = (idx: number) => isStrongUptrend(a.bars[idx]?.close, a.ma5[idx], a.ma20[idx], a.ma60[idx]);
    const cond = k === null ? () => false
      : kdDowngraded ? (idx: number) => (a.kd.k[idx] ?? -1) >= 80 && strongUpAt(idx)
      : k >= 80 ? (idx: number) => (a.kd.k[idx] ?? -1) >= 80
        : k <= 20 ? (idx: number) => (a.kd.k[idx] ?? 101) <= 20
          : midUp ? (idx: number) => { const kk = a.kd.k[idx]; const dd = a.kd.d[idx]; return inMid(kk, dd) && (kk as number) > (dd as number); }
            : (idx: number) => { const kk = a.kd.k[idx]; const dd = a.kd.d[idx]; return inMid(kk, dd) && (kk as number) <= (dd as number); };
    const label = k === null ? 'KD 狀態' : kdDowngraded ? 'K 在 80 以上且強勢多頭排列（收盤>MA5>MA20>MA60）' : k >= 80 ? 'K 在 80 以上' : k <= 20 ? 'K 在 20 以下' : midUp ? 'K 在中段且在 D 之上' : 'K 在中段且在 D 之下';
    // 色調跟著降權走：原本空方（K 在 D 下）降為中性；原本多方維持多方，不因降權被放大
    const kdTone: IndicatorRow['tone'] = kdDowngraded && k !== null && d !== null && k <= d
      ? 'neutral'
      : toneOf(k !== null && d !== null ? k > d : null);
    rows.push({ key: 'kd', name: 'KD', value: `K ${f(k)} / D ${f(d)}`, state, direction, stat: statLine(a, cond, label, horizon), tone: kdTone });
  }

  // RSI
  {
    const r = a.rsi[i];
    const prev = a.rsi[i - 5] ?? a.rsi[i - 1];
    const state = r === null ? '資料不足' : r >= 70 ? '超買區（漲多）' : r <= 30 ? '超賣區（跌深）' : r >= 50 ? '多方區（50 上方）' : '空方區（50 下方）';
    const direction = r !== null && prev !== null && prev !== undefined
      ? r > prev + 1 ? `近 5 ${PERIOD_WORD[a.period].bar}走升` : r < prev - 1 ? `近 5 ${PERIOD_WORD[a.period].bar}走弱` : '橫向整理'
      : '—';
    // 統計跟 state 同一格：50 上方與 50 下方分開算，不是一律拿「RSI>50」來講
    const cond = r === null ? () => false
      : r >= 70 ? (idx: number) => (a.rsi[idx] ?? -1) >= 70
        : r <= 30 ? (idx: number) => (a.rsi[idx] ?? 101) <= 30
          : r >= 50 ? (idx: number) => { const v = a.rsi[idx]; return v !== null && v !== undefined && v >= 50 && v < 70; }
            : (idx: number) => { const v = a.rsi[idx]; return v !== null && v !== undefined && v > 30 && v < 50; };
    const label = r === null ? 'RSI 狀態' : r >= 70 ? 'RSI 在 70 以上' : r <= 30 ? 'RSI 在 30 以下' : r >= 50 ? 'RSI 在 50～70' : 'RSI 在 30～50';
    rows.push({ key: 'rsi', name: 'RSI', value: `RSI(14) ${f(r)}`, state, direction, stat: statLine(a, cond, label, horizon), tone: toneOf(r !== null ? r >= 50 : null) });
  }

  // MACD
  {
    const dif = a.macd.dif[i];
    const dea = a.macd.dea[i];
    const hist = a.macd.hist[i];
    const prevHist = a.macd.hist[i - 1];
    const cross = crossWithin(a, a.macd.dif, a.macd.dea);
    const state = hist === null ? '資料不足' : hist > 0 ? '紅柱（多方動能）' : hist < 0 ? '綠柱（空方動能）' : '零軸附近';
    const direction = cross === 'golden' ? 'DIF 剛穿越 DEA（黃金交叉）' : cross === 'death' ? 'DIF 剛跌破 DEA（死亡交叉）' : hist !== null && prevHist !== null && prevHist !== undefined ? (Math.abs(hist) > Math.abs(prevHist) ? '柱體放大' : '柱體收斂') : '—';
    // 統計跟 state 同一格：現在是綠柱就統計綠柱，不拿紅柱的紀錄來講
    const cond = hist === null ? () => false
      : hist > 0 ? (idx: number) => (a.macd.hist[idx] ?? 0) > 0
        : (idx: number) => (a.macd.hist[idx] ?? 0) < 0;
    const statLabel = hist === null ? 'MACD 柱體' : hist > 0 ? 'MACD 紅柱' : 'MACD 綠柱';
    rows.push({ key: 'macd', name: 'MACD', value: `DIF ${f(dif)} / DEA ${f(dea)}`, state: `${state}，柱 ${signed(hist, 2)}`, direction, stat: statLine(a, cond, statLabel, horizon), tone: toneOf(hist !== null ? hist > 0 : null) });
  }

  // BIAS
  {
    const b = a.bias[i];
    const prev = a.bias[i - 5] ?? a.bias[i - 1];
    const state = b === null ? '資料不足' : b > 8 ? '正乖離過大（離均線太遠）' : b < -8 ? '負乖離過大（跌深）' : b > 0 ? '正乖離（均線上方）' : '負乖離（均線下方）';
    const direction = b !== null && prev !== null && prev !== undefined ? (Math.abs(b) > Math.abs(prev) ? '乖離擴大' : '乖離收斂') : '—';
    // 統計跟 state 同一格：正負乖離、有沒有過大，各自算各自的
    const cond = b === null ? () => false
      : b > 8 ? (idx: number) => (a.bias[idx] ?? 0) > 8
        : b < -8 ? (idx: number) => (a.bias[idx] ?? 0) < -8
          : b > 0 ? (idx: number) => { const v = a.bias[idx]; return v !== null && v !== undefined && v > 0 && v <= 8; }
            : (idx: number) => { const v = a.bias[idx]; return v !== null && v !== undefined && v < 0 && v >= -8; };
    const statLabel = b === null ? '乖離率' : b > 8 ? '正乖離超過 8%' : b < -8 ? '負乖離超過 8%' : b > 0 ? '正乖離（未超過 8%）' : '負乖離（未超過 8%）';
    rows.push({ key: 'bias', name: '乖離率', value: `BIAS(20) ${signed(b, 2)}%`, state, direction, stat: statLine(a, cond, statLabel, horizon), tone: toneOf(b !== null ? b > 0 : null) });
  }

  // 趨勢線：第一句講型態與位置、第二句講價位、方法收在展開後
  {
    const tr = a.trend;
    const o = tr.outlook;
    const gearNow = effectiveGear(tr.gear, tr.structure);
    const tune = TREND_GEARS[gearNow];
    const barWord = PERIOD_WORD[a.period].bar;
    const closeWord = a.period === 'day' ? '收盤' : a.period === 'week' ? '週收盤' : '月收盤';
    const viewTo = a.viewRange?.to ?? i;
    const viewFrom = a.viewRange?.from ?? Math.max(0, viewTo - 119);
    const viewClose = a.bars[viewTo]?.close ?? 0;
    const rangeText = `依目前畫面顯示的 ${viewTo - viewFrom + 1} ${barWord}（${shortDate(a.bars[viewFrom]?.date)}～${shortDate(a.bars[viewTo]?.date)}）計算。`;
    const close = viewClose;
    const touchTag = (n: number | null) => (n && n >= 2 ? `（碰 ${n} 次）` : '');
    const upperNow = o.upperNow;
    const lowerNow = o.lowerNow;
    // 量能確認：突破或跌破時，量有沒有跟上
    const volMa = a.volMa20[viewTo];
    const vol = a.bars[viewTo]?.volume ?? 0;
    const volNote = volMa && volMa > 0 && !a.bars[viewTo]?.live
      ? vol >= volMa * 1.2 ? `，而且帶量（${(vol / volMa).toFixed(1)} 倍均量）`
        : vol < volMa * 0.8 ? '，但量沒跟上（低於 20 日均量）'
          : ''
      : '';

    const whereWord = tr.mode === 'recent'
      ? (upperNow !== null && close > upperNow ? '剛衝出近期高低範圍' : lowerNow !== null && close < lowerNow ? '跌破近期高低範圍' : '在近期高低範圍內')
      : tr.position === 'breakout' ? `站上${tr.structure === 'down' ? '壓力線' : '通道上緣'}${volNote}`
        : tr.position === 'breakdown' ? `跌破${tr.structure === 'up' ? '支撐線' : '通道下緣'}${volNote}`
          : tr.position === 'nearUpper' ? `貼著${tr.structure === 'down' ? '壓力線' : '通道上緣'}`
            : tr.position === 'nearLower' ? `貼著${tr.structure === 'up' ? '支撐線' : '通道下緣'}`
              : tr.position === 'inside' ? '在兩線之間' : '位置不明';

    let stateText: string;
    if (tr.mode === 'recent') {
      stateText = `${tr.structure === 'up' ? '上升' : '下降'}方向明確，但畫不出站得住的線（轉折太急或中途被穿破太多次）`;
    } else if (tr.structure === 'range') {
      stateText = `箱體整理${tr.boxConfirmed ? '' : '（上下緣碰觸不足，還沒確認）'}，現價${whereWord}`;
    } else if (tr.structure === 'up') {
      stateText = `上升趨勢，現價${whereWord}${tr.lowerBroken ? '（主線已跌破）' : tr.pendingBreak === 'lower' ? '（剛跌破主線，還沒認破）' : ''}`;
    } else {
      stateText = `下降趨勢，現價${whereWord}${tr.upperBroken ? '（主線已站上）' : tr.pendingBreak === 'upper' ? '（剛站上主線，還沒認破）' : ''}`;
    }

    // 第二行：價位。突破、跌破都用同一把尺（線價再加緩衝）
    const upperText = upperNow === null ? '' : `${tr.structure === 'up' ? '通道上緣' : tr.structure === 'down' ? '壓力線' : '箱體上緣'} ${price(upperNow)}${tr.primary === 'upper' ? touchTag(tr.upperTouches) : ''}`;
    const lowerText = lowerNow === null ? '' : `${tr.structure === 'up' ? '支撐線' : tr.structure === 'down' ? '通道下緣' : '箱體下緣'} ${price(lowerNow)}${tr.primary === 'lower' ? touchTag(tr.lowerTouches) : ''}`;
    const breakText = o.upperBreak === null || o.lowerBreak === null ? ''
      : `${closeWord}站上 ${price(o.upperBreak)} 才算轉強、跌破 ${price(o.lowerBreak)} 才算轉弱`;
    const dist = [upperText, lowerText, breakText].filter(Boolean).join('｜');

    // 第三行：方法（點開才看得到，平常不佔版面）
    const method = tr.mode === 'recent'
      ? `型態用高點、低點結構判斷；這一段接不出站得住的線，所以只給最近 20 ${barWord}的高低，不硬畫，衝過上緣不代表突破。`
      : `型態用高點、低點結構判斷；${tune.name}檔：${closeWord}破線後${tune.confirmBars ? `連續 ${tune.confirmBars} ${barWord}沒收回才認錯` : '當根就認錯'}，緩衝取 ${tune.piercePct}% 或 ${tune.pierceAtr} 倍 ATR 誰大用誰${tr.gear === 0 ? '（自動檔：上升、下降照波段，盤整照短線）' : ''}。線怎麼畫跟檔位無關，切檔不會換一條線。`;
    const touchNote = tr.mode === 'line' && tr.touchPts.length
      ? `${tr.primary === 'lower' ? '支撐' : '壓力'}主線被碰過 ${tr.touchPts.length} 次${tr.touchPts.length >= 3 ? '，算已確認' : '，只有兩點、先畫未確認虛線'}。`
      : '';
    // 共振：主線今天的價位剛好貼著均線
    const mainVal = tr.primary === 'lower' ? lowerNow : tr.primary === 'upper' ? upperNow : null;
    const refs = [{ name: 'MA20', value: a.ma20[i] }, { name: 'MA60', value: a.ma60[i] }];
    const hit = mainVal === null ? null : refs.find(ref => ref.value && Math.abs(mainVal - ref.value) / ref.value <= 0.01);
    const resoNote = hit && hit.value ? `主線今天剛好貼著 ${hit.name}（${price(hit.value)}），這個價位同時有兩個理由。` : '';
    const stat = `${rangeText}${touchNote}${resoNote}${method}`;

    // 粗體那欄只放價位：型態結論已經寫在後面，兩欄不要講同一句話
    const valueText = tr.mode === 'line'
      ? tr.structure === 'up' ? `支撐 ${price(lowerNow)}` : `壓力 ${price(upperNow)}`
      : `${price(lowerNow)}～${price(upperNow)}`;

    rows.push({
      key: 'trend',
      name: '趨勢線',
      value: valueText,
      state: stateText,
      direction: dist,
      stat,
      tone: toneOf(tr.structure === 'up' ? true : tr.structure === 'down' ? false : null),
    });
  }

  // 斐波那契回檔：講的是「這一段從哪漲到哪、現在回到幾 %、0.618 還在不在」
  {
    const fib = a.fib;
    const tr = a.trend;
    const o = tr.outlook;
    const tune = TREND_GEARS[effectiveGear(tr.gear ?? 0, tr.structure)];
    const barWord = PERIOD_WORD[a.period].bar;
    const closeWord = a.period === 'day' ? '收盤' : a.period === 'week' ? '週收盤' : '月收盤';
    const close = a.bars[i]?.close ?? 0;
    const md = (date: string) => `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))}`;
    const pct = (ratio: number) => `${Math.round(ratio * 1000) / 10}%`;

    if (!fib) {
      const need = FIB_MIN_LEG_PCT[a.period];
      rows.push({
        key: 'fib',
        name: '斐波那契回檔',
        value: '—',
        state: '這一段沒有可用的波段',
        direction: '—',
        stat: `最近 ${a.bars.length} ${barWord}找不到夠大的明確波段（一段至少要漲跌 ${need}%，或 3 倍平均振幅，取大的，才拿來當錨）。沒有明確的波段就沒有錨點，費波不畫；硬挑兩個點畫出來的價位沒有意義。`,
        tone: 'neutral',
      });
    } else {
      const up = fib.direction === 'up';
      // 位置而不是動作：講「從高點回跌多少／從低點回來多少」，才不會被讀成今天在漲
      const movePhrase = up ? '從高點回跌' : '從低點回來';
      const legWord = up ? '漲' : '跌';
      const fromName = up ? '低點' : '高點';
      const toName = up ? '高點' : '低點';
      const r = fib.retracePct;
      const lv = (ratio: number) => fib.levels.find(x => x.ratio === ratio)?.price ?? close;
      const p236 = lv(0.236);
      const p382 = lv(0.382);
      const p5 = lv(0.5);
      const p618 = lv(0.618);
      const p786 = lv(0.786);

      const zone = fibZoneWord(fib.direction, r);

      // 這一根收在哪、當天漲跌多少先講清楚：漲跌是「今天怎麼走」，回檔比例是「離低點多遠」，兩件事不要混在一起
      const lastBar = a.bars[i];
      const prevBar = a.bars[i - 1];
      const chg = lastBar && prevBar && prevBar.close ? ((lastBar.close - prevBar.close) / prevBar.close) * 100 : null;
      const chgText = chg === null ? '' : `（${a.period === 'day' ? '' : '比上一根'}${chg >= 0 ? '漲' : '跌'} ${Math.abs(chg).toFixed(1)}%）`;
      const barDate = a.period === 'day' ? lastBar.date : lastBar.lastDate ?? lastBar.date;
      const barCloseText = `${md(barDate)} 收 ${price(lastBar.close)}${chgText}`;

      const gap618 = p618 ? ((close - p618) / p618) * 100 : 0;
      const dist = up
        ? close >= p618 ? `還在 0.618（${price(p618)}）之上 ${gap618.toFixed(1)}%`
          : `已跌破 0.618（${price(p618)}）${Math.abs(gap618).toFixed(1)}%`
        : close <= p618 ? `距 0.618（${price(p618)}）還有 ${Math.abs(gap618).toFixed(1)}%`
          : `已站上 0.618（${price(p618)}）${gap618.toFixed(1)}%`;

      // 0.618 的破線用跟趨勢線同一把尺：比例價位再加一段緩衝，不碰到就算破
      const buffer = Math.max(p618 * tune.piercePct / 100, o.atr * tune.pierceAtr);
      const guard = !p618 ? ''
        : up
          ? `${closeWord}要跌破 ${price(p618 - buffer)} 才算真的跌破 0.618（價位 ${price(p618)}，還要再穿破約 ${money(buffer)}才算數）；站回 0.382（${price(p382)}）之上代表這次回檔很淺。`
          : `${closeWord}要站上 ${price(p618 + buffer)} 才算真的站上 0.618（價位 ${price(p618)}，還要再多 ${money(buffer)}才算數）；站不上去就還是跌勢裡的反彈。`;

      // 共振：比例價位剛好貼著均線、趨勢線或箱體邊，才算同一個位置有多個理由
      const refs: { name: string; value: number | null }[] = [
        { name: 'MA20', value: a.ma20[i] },
        { name: 'MA60', value: a.ma60[i] },
        { name: tr.fallback ? '近期高點' : '壓力線', value: tr.upper ? lineValueAt(tr.upper, i) : o.upperNow },
        { name: tr.fallback ? '近期低點' : '支撐線', value: tr.lower ? lineValueAt(tr.lower, i) : o.lowerNow },
      ];
      const notes: string[] = [];
      const usedRefs = new Set<number>();
      for (const ratio of [0.618, 0.5, 0.382, 0.236, 0.786]) {
        if (notes.length >= 2) break;
        const value = lv(ratio);
        for (let ri = 0; ri < refs.length; ri++) {
          const ref = refs[ri];
          if (ref.value === null || !Number.isFinite(ref.value) || !ref.value) continue;
          if (usedRefs.has(ri)) continue;
          if (Math.abs(value - ref.value) / ref.value <= 0.01) {
            notes.push(`${pct(ratio)} 的 ${price(value)} 疊在 ${ref.name}（${price(ref.value)}）附近`);
            usedRefs.add(ri);
            break;
          }
        }
      }
      const confText = notes.length ? `${notes.join('，')}，這種重疊才算共振。` : '';

      rows.push({
        key: 'fib',
        name: '斐波那契回檔',
        value: r > 100 ? '已穿過起點' : `${movePhrase} ${r.toFixed(1)}%`,
        state: zone,
        direction: dist,
        stat: `${barCloseText}；這一段是 ${md(fib.from.date)} ${fromName} ${price(fib.from.price)} 到 ${md(fib.to.date)} ${toName} ${price(fib.to.price)}（${legWord} ${fib.legPct.toFixed(1)}%），現在${movePhrase} ${r.toFixed(1)}%（以這整段幅度當 100%）${fib.confirmed ? '' : up ? '（終點是今天為止的最高點，還沒被轉折確認，之後再創新高就會跟著移）' : '（終點是今天為止的最低點，還沒被轉折確認，之後再破低就會跟著移）'}。五個價位：23.6% ${price(p236)}、38.2% ${price(p382)}、50% ${price(p5)}、61.8% ${price(p618)}、78.6% ${price(p786)}。${guard}${confText}費波價位只是觀察點，要跟均線、前波高低或趨勢線疊在一起才算共振；單獨一個比例位不是支撐也不是壓力，也不代表價格回到某個比例就會反彈。`,
        tone: fibTone(fib.direction, r),
      });
    }

    // 支撐壓力：前高前低聚成價位區（依畫面可見範圍）
    {
      const sr = a.supportResistance;
      const viewToIdx = a.viewRange?.to ?? i;
      const viewFromIdx = a.viewRange?.from ?? Math.max(0, viewToIdx - 119);
      const viewClose = a.bars[viewToIdx]?.close ?? 0;
      const srRange = `依目前畫面顯示的 ${viewToIdx - viewFromIdx + 1} ${barWord}（${shortDate(a.bars[viewFromIdx]?.date)}～${shortDate(a.bars[viewToIdx]?.date)}）計算。`;
      if (!sr || (!sr.supports.length && !sr.resistances.length)) {
        rows.push({
          key: 'support',
          name: '支撐壓力',
          value: '—',
          state: '畫面這段沒有可標記的前高前低',
          direction: '—',
          stat: `${srRange}這段找不到明顯的轉折高點或低點；換一個區間或把畫面拉遠一點再看。`,
          tone: 'neutral',
        });
      } else {
        const nearSupport = sr.supports[0] ?? null;
        const nearResist = sr.resistances[0] ?? null;
        const gS = nearSupport ? ((viewClose - nearSupport.price) / nearSupport.price) * 100 : null;
        const gR = nearResist ? ((viewClose - nearResist.price) / nearResist.price) * 100 : null;
        const state = nearSupport && gS !== null && Math.abs(gS) <= 1 ? `貼近支撐 ${price(nearSupport.price)}（${Math.abs(gS).toFixed(1)}%）`
          : nearResist && gR !== null && Math.abs(gR) <= 1 ? `貼近壓力 ${price(nearResist.price)}（${Math.abs(gR).toFixed(1)}%）`
            : nearSupport && nearResist ? `在支撐 ${price(nearSupport.price)} 與壓力 ${price(nearResist.price)} 之間`
              : nearSupport ? `下方支撐 ${price(nearSupport.price)}`
                : `上方壓力 ${price(nearResist!.price)}`;
        const tuneSR = TREND_GEARS[effectiveGear(tr.gear, tr.structure)];
        const bufOf = (p: number) => Math.max((p * tuneSR.piercePct) / 100, o.atr * tuneSR.pierceAtr);
        const parts: string[] = [];
        if (nearResist) parts.push(`壓力 ${price(nearResist.price)}${nearResist.touches > 1 ? `（碰 ${nearResist.touches} 次）` : ''}，收盤站上 ${price(nearResist.price + bufOf(nearResist.price))} 才算突破`);
        if (nearSupport) parts.push(`支撐 ${price(nearSupport.price)}${nearSupport.touches > 1 ? `（碰 ${nearSupport.touches} 次）` : ''}，收盤跌破 ${price(nearSupport.price - bufOf(nearSupport.price))} 才算跌破`);
        const list = (levels: SRLevel[]) => levels.map(l => `${price(l.price)}（${shortDate(l.date)}，碰 ${l.touches} 次）`).join('、') || '無';
        rows.push({
          key: 'support',
          name: '支撐壓力',
          value: `${nearSupport ? `支撐 ${price(nearSupport.price)}` : '支撐 —'}｜${nearResist ? `壓力 ${price(nearResist.price)}` : '壓力 —'}`,
          state,
          direction: parts.join('｜'),
          stat: `${srRange}用前後各 2 根都比它低（高）的轉折點，價格差距在現價 1% 或 0.5 倍 ATR 內（取大的）聚成同一區。下方支撐（由近到遠）：${list(sr.supports)}；上方壓力（由近到遠）：${list(sr.resistances)}。破線用跟趨勢線同一把尺（價位 × ${tuneSR.piercePct}% 與 ${tuneSR.pierceAtr} 倍 ATR 取大者）。支撐壓力是前波高低的位置，不是保證會停在這裡的價格。`,
          tone: nearSupport && nearResist ? 'neutral' : nearSupport ? 'up' : 'down',
        });
      }
    }

    // 布林通道：20 根收盤均線加減 2 個標準差
    {
      const b = a.boll;
      const mid = b.midNow;
      const up = b.upperNow;
      const low = b.lowerNow;
      const closeNow = a.bars[i]?.close ?? 0;
      if (mid === null || up === null || low === null) {
        rows.push({
          key: 'boll',
          name: '布林通道',
          value: '—',
          state: '資料不足',
          direction: '—',
          stat: `布林通道需要 20 根收盤價，目前 ${a.bars.length} 根還不夠。`,
          tone: 'neutral',
        });
      } else {
        const pctB = b.percentB;
        const state = pctB === null ? '位置不明'
          : pctB < 0 ? `跌破下軌 ${Math.abs(((closeNow - low) / low) * 100).toFixed(1)}%`
            : pctB > 1 ? `站上上軌 ${Math.abs(((closeNow - up) / up) * 100).toFixed(1)}%`
              : pctB >= 0.85 ? '貼著上軌'
                : pctB >= 0.6 ? '在上半段'
                  : pctB >= 0.4 ? '在中段'
                    : pctB >= 0.15 ? '在下半段'
                      : '貼著下軌';
        const widthWord = b.widthPct === null ? '—' : channelWidthWord(b.widthPct);
        const widthTrendWord = b.widthTrend === 'expand' ? '帶寬放大' : b.widthTrend === 'shrink' ? '帶寬收斂' : '帶寬持平';
        const bucketNow = pctB === null ? 'mid' : pctB < 0 ? 'below' : pctB > 1 ? 'above' : pctB >= 0.85 ? 'upper' : pctB >= 0.6 ? 'upMid' : pctB >= 0.4 ? 'mid' : pctB >= 0.15 ? 'lowMid' : 'lower';
        const cond = (idx: number) => {
          const upI = b.upper[idx];
          const lowI = b.lower[idx];
          if (upI === null || upI === undefined || lowI === null || lowI === undefined || upI <= lowI) return false;
          const p = (a.bars[idx].close - lowI) / (upI - lowI);
          return bucketNow === 'below' ? p < 0
            : bucketNow === 'above' ? p > 1
              : bucketNow === 'upper' ? p >= 0.85 && p <= 1
                : bucketNow === 'upMid' ? p >= 0.6 && p < 0.85
                  : bucketNow === 'mid' ? p >= 0.4 && p < 0.6
                    : bucketNow === 'lowMid' ? p >= 0.15 && p < 0.4
                      : p >= 0 && p < 0.15;
        };
        const statLabel = pctB === null ? '布林通道'
          : pctB < 0 ? '跌破布林下軌'
            : pctB > 1 ? '站上布林上軌'
              : pctB >= 0.85 ? '貼著布林上軌'
                : pctB >= 0.6 ? '布林 %B 在上段'
                  : pctB >= 0.4 ? '布林 %B 在中段'
                    : pctB >= 0.15 ? '布林 %B 在下段'
                      : '貼著布林下軌';
        rows.push({
          key: 'boll',
          name: '布林通道',
          value: `上軌 ${price(up)}｜中 ${price(mid)}｜下軌 ${price(low)}`,
          state,
          direction: `%B ${pctB === null ? '—' : `${(pctB * 100).toFixed(0)}%`}｜帶寬 ${b.widthPct === null ? '—' : `${b.widthPct.toFixed(1)}%`}，${widthTrendWord}`,
          stat: `${statLine(a, cond, statLabel, horizon)}。布林通道是 20 根收盤均線加減 2 個標準差：中線 ${price(mid)}、上軌 ${price(up)}、下軌 ${price(low)}；帶寬佔中線 ${b.widthPct === null ? '—' : `${b.widthPct.toFixed(1)}%`}，${widthWord}。%B 把通道位置換算成 0～100%（0＝下軌、100＝上軌），跌破下軌或站上上軌照實講。`,
          tone: pctB !== null && pctB > 0.5 ? 'up' : pctB !== null && pctB < 0.5 ? 'down' : 'neutral',
        });
      }
    }

    // 統計通道：一條平均趨勢線，上下各夾一個標準差（統計平均，不是支撐壓力）
    {
      const c = buildChannelBrief(a);
      const ch = a.channel;
      const chTo = a.viewRange?.to ?? i;
      const chFrom = a.viewRange?.from ?? Math.max(0, chTo - 119);
      const chClose = a.bars[chTo]?.close ?? 0;
      if (!c || !ch) {
        rows.push({
          key: 'channel',
          name: '統計通道',
          value: '—',
          state: '資料不足',
          direction: '—',
          stat: `K 線少於 20 根，做不出回歸通道。`,
          tone: 'neutral',
        });
      } else {
        const gapUpper = ((chClose - ch.upperNow) / ch.upperNow) * 100;
        const gapLower = ((chClose - ch.lowerNow) / ch.lowerNow) * 100;
        const near = chClose < ch.lowerNow
          ? `跌破下軌 ${Math.abs(gapLower).toFixed(1)}%`
          : chClose > ch.upperNow
            ? `站上上軌 ${gapUpper.toFixed(1)}%`
            : Math.abs(gapUpper) <= Math.abs(gapLower)
              ? `距上軌 ${Math.abs(gapUpper).toFixed(1)}%`
              : `距下軌 ${Math.abs(gapLower).toFixed(1)}%`;
        const dirWord = ch.slope > 0 ? '上移' : ch.slope < 0 ? '下移' : '不動';
        const stepText = Math.abs(ch.slope) < 1 ? Math.abs(ch.slope).toFixed(2) : Math.round(Math.abs(ch.slope)).toLocaleString('zh-TW');
        rows.push({
          key: 'channel',
          name: '統計通道',
          value: `${c.directionWord}｜${c.placeWord}`,
          state: near,
          direction: `上軌 ${price(ch.upperNow)}｜下軌 ${price(ch.lowerNow)}`,
          stat: `依目前畫面顯示的 ${ch.to - ch.from + 1} ${barWord}（${shortDate(a.bars[ch.from]?.date)}～${shortDate(a.bars[ch.to]?.date)}）的收盤價回歸成一條線，平均每根${dirWord} ${stepText} 元，中線在 ${price(ch.midNow)}；上下各夾一個標準差（${price(ch.sigma)} 元）。現在 ${price(chClose)} ${c.placeWord}，通道寬度佔中線 ${ch.widthPct.toFixed(1)}%，${c.widthWord}。通道只是一段時間的平均值，不是支撐壓力線；要講轉強轉弱，看上面趨勢線那一列。`,
          tone: c.direction === 'up' ? 'up' : c.direction === 'down' ? 'down' : 'neutral',
        });
      }
    }
  }

  // 成交量
  {
    const bar = a.bars[i];
    const ma = a.volMa20[i];
    const ratio = ma && ma > 0 ? bar.volume / ma : null;
    const state = ratio === null ? '資料不足' : ratio >= 2 ? '爆量（2 倍以上）' : ratio >= 1.2 ? '量增' : ratio <= 0.8 ? '量縮' : '量能持平';
    const prev = a.bars[i - 2]?.volume ?? 0;
    const direction = prev && bar.volume > prev * 1.1 ? '近 2 根量能放大' : prev && bar.volume < prev * 0.9 ? '近 2 根量能萎縮' : '量能大致持平';
    const volRatio = (idx: number): number | null => {
      const m = a.volMa20[idx];
      return m && m > 0 ? a.bars[idx].volume / m : null;
    };
    // 統計跟 state 同一格：現在量縮就統計量縮，不拿爆量的紀錄來講
    const bucket = ratio === null ? null : ratio >= 2 ? 'burst' : ratio >= 1.2 ? 'up' : ratio <= 0.8 ? 'thin' : 'flat';
    const cond = bucket === 'burst' ? (idx: number) => (volRatio(idx) ?? 0) >= 2
      : bucket === 'up' ? (idx: number) => { const v = volRatio(idx); return v !== null && v >= 1.2 && v < 2; }
        : bucket === 'thin' ? (idx: number) => { const v = volRatio(idx); return v !== null && v <= 0.8; }
          : bucket === 'flat' ? (idx: number) => { const v = volRatio(idx); return v !== null && v > 0.8 && v < 1.2; }
            : () => false;
    const statLabel = bucket === 'burst' ? '爆量（均量 2 倍以上）' : bucket === 'up' ? '量增（均量 1.2～2 倍）' : bucket === 'thin' ? '量縮（均量 0.8 倍以下）' : bucket === 'flat' ? '量能持平' : '成交量';
    // 量價背離只當觀察層級：標出來＋附同條件回測，不下「要跌了」的結論，色調也降為中性
    const divergence = volumeDivergenceAt(a.bars, i);
    const divergenceText = !divergence ? ''
      : divergence.kind === 'twoHighs'
        ? `量價背離觀察：連兩${PERIOD_WORD[a.period].bar}高點墊高，量卻連兩${PERIOD_WORD[a.period].bar}遞減${divergence.volRatio5 !== null ? `（量為前 5 ${PERIOD_WORD[a.period].bar}均量的 ${divergence.volRatio5.toFixed(2)} 倍）` : ''}，追價意願要再確認`
        : `量價背離觀察：創近 20 ${PERIOD_WORD[a.period].bar}新高，量卻低於前 5 ${PERIOD_WORD[a.period].bar}均量${divergence.volRatio5 !== null ? `（${divergence.volRatio5.toFixed(2)} 倍）` : ''}，追價意願要再確認`;
    const divergenceStat = divergence
      ? `。${statLine(a, idx => volumeDivergenceAt(a.bars, idx) !== null, '量價背離（創高量縮或連兩根創高量遞減）', horizon)}；這只是觀察提醒，不是賣出結論，量能重新放大就解除`
      : '';
    rows.push({
      key: 'volume',
      name: '成交量',
      value: `${f0(bar.volume)} ${volUnit}`,
      state: `${state}${ratio !== null ? `，量比 ${ratio.toFixed(2)}` : ''}${divergence ? '・量價背離觀察' : ''}`,
      direction: divergence ? `${divergenceText}；${direction}` : direction,
      stat: `${statLine(a, cond, statLabel, horizon)}${divergenceStat}`,
      tone: divergence ? 'neutral' : toneOf(ratio !== null ? bar.volume >= (a.bars[i - 1]?.volume ?? 0) : null),
    });
  }

  if (taiwan) {
    // 融資（資券公布較慢，最新一根沒有資料時往回到最近一筆，並標上資料日期）
    {
      const latest = latestMargin(a, i);
      const m = latest?.point ?? null;
      const stale = !!m && m.date !== null && m.date !== a.bars[i]?.date;
      const close = a.bars[i]?.close ?? 0;
      const balance = m?.balance ?? null;
      const amount = balance !== null ? (balance * close * 1000) / 100000000 : null;
      const asOf = stale ? `（截至 ${shortDate(m?.date)}）` : '';
      const state = !m ? '資券資料尚未公布' : m.change === null ? `資料待更新${asOf}` : m.change > 2 ? `融資增加（散戶進場）${asOf}` : m.change < -2 ? `融資減少（退場）${asOf}` : `融資持平${asOf}`;
      const direction = m?.change === null || m?.change === undefined ? '—' : `近 5 ${PERIOD_WORD[a.period].bar}融資 ${signed(m.change)}%${asOf}`;
      // 統計跟 state 同一格：融資在減少就統計減少的紀錄
      const marginChange = (idx: number): number | null => {
        const c = a.margin[idx]?.change;
        return c === null || c === undefined ? null : c;
      };
      const mBucket = m?.change === null || m?.change === undefined ? null : m.change > 2 ? 'up' : m.change < -2 ? 'down' : 'flat';
      const cond = mBucket === 'up' ? (idx: number) => (marginChange(idx) ?? 0) > 2
        : mBucket === 'down' ? (idx: number) => { const c = marginChange(idx); return c !== null && c < -2; }
          : mBucket === 'flat' ? (idx: number) => { const c = marginChange(idx); return c !== null && c >= -2 && c <= 2; }
            : () => false;
      const statLabel = mBucket === 'up' ? '融資增加超過 2%' : mBucket === 'down' ? '融資減少超過 2%' : mBucket === 'flat' ? '融資持平' : '融資變化';
      rows.push({
        key: 'margin',
        name: '融資',
        value: balance === null ? '—' : opts.marginUnit === 'amount' ? `${(amount as number).toFixed(1)} 億元` : `${f0(balance)} 張`,
        state,
        direction,
        stat: statLine(a, cond, statLabel, horizon),
        tone: toneOf(m?.change === null || m?.change === undefined ? null : m.change < 0),
      });
    }

    // 融券
    {
      const latest = latestMargin(a, i);
      const m = latest?.point ?? null;
      const stale = !!m && m.date !== null && m.date !== a.bars[i]?.date;
      const short = m?.short ?? null;
      const close = a.bars[i]?.close ?? 0;
      const amount = short !== null ? (short * close * 1000) / 100000000 : null;
      const ratio = m?.balance && m?.short !== null && m?.short !== undefined ? (m.short / m.balance) * 100 : null;
      const asOf = stale ? `（截至 ${shortDate(m?.date)}）` : '';
      const state = ratio === null ? '資券資料尚未公布' : ratio > 5 ? `券資比偏高（${ratio.toFixed(1)}%）${asOf}` : ratio > 3 ? `券資比中等（${ratio.toFixed(1)}%）${asOf}` : `券資比正常${asOf}`;
      const direction = m?.shortChange === null || m?.shortChange === undefined ? '—' : `近 5 ${PERIOD_WORD[a.period].bar}融券 ${signed(m.shortChange)}%${asOf}`;
      // 統計跟 state 同一格：券資比偏高就統計偏高，不再固定用 >3%
      const shortRatio = (idx: number): number | null => {
        const mm = a.margin[idx];
        return mm?.balance && mm?.short !== null && mm?.short !== undefined ? (mm.short / mm.balance) * 100 : null;
      };
      const sBucket = ratio === null ? null : ratio > 5 ? 'high' : ratio > 3 ? 'mid' : 'low';
      const cond = sBucket === 'high' ? (idx: number) => (shortRatio(idx) ?? 0) > 5
        : sBucket === 'mid' ? (idx: number) => { const v = shortRatio(idx); return v !== null && v > 3 && v <= 5; }
          : sBucket === 'low' ? (idx: number) => { const v = shortRatio(idx); return v !== null && v <= 3; }
            : () => false;
      const statLabel = sBucket === 'high' ? '券資比超過 5%' : sBucket === 'mid' ? '券資比在 3～5%' : sBucket === 'low' ? '券資比在 3% 以下' : '券資比';
      rows.push({
        key: 'short',
        name: '融券',
        value: short === null ? '—' : opts.marginUnit === 'amount' ? `${(amount as number).toFixed(2)} 億元` : `${f0(short)} 張`,
        state,
        direction,
        stat: statLine(a, cond, statLabel, horizon),
        tone: toneOf(ratio === null ? null : ratio < 3),
      });
    }
  }
  return rows;
}

export function stanceOf(score: number): '偏多' | '偏空' | '中性' {
  if (score >= 15) return '偏多';
  if (score <= -15) return '偏空';
  return '中性';
}

export function ruleProbabilities(score: number): { up: number; down: number; side: number } {
  const strength = Math.min(1, Math.abs(score) / 100);
  const side = Math.round(30 - 20 * strength);
  const rest = 100 - side;
  const up = score >= 0 ? rest * (0.5 + 0.5 * strength) : rest * (0.5 - 0.5 * strength);
  const upRounded = Math.round(up);
  return { up: upRounded, down: 100 - side - upRounded, side };
}

export function periodRelation(stances: string[]): string {
  const bull = stances.filter(s => s === '偏多').length;
  const bear = stances.filter(s => s === '偏空').length;
  const neutral = stances.filter(s => s === '中性').length;
  if (bull === 3) return '日、週、月三週期同為偏多，屬多週期共振';
  if (bear === 3) return '日、週、月三週期同為偏空，屬多週期共振';
  if (neutral === 3) return '日、週、月三週期都偏中性，方向不明';
  if (bull && bear) return `日、週、月方向衝突（偏多 ${bull} 個、偏空 ${bear} 個），屬週期背離`;
  return '部分週期偏中性，方向仍未一致';
}
