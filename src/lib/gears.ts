import { fmtTickPrice } from './tickFormat';
import { calcTrend, effectiveGear, GEAR_ORDER, TREND_GEARS, type Bar, type Period, type TrendGear, type TrendResult } from './indicators';

/** 四檔趨勢線各自讀到的結論：給 AI 分析與判定卡用，跟畫面上的檔案位同一個來源。 */
export type GearDir = 'up' | 'down' | 'range';

export interface GearReadout {
  gear: TrendGear;
  name: string;
  dir: GearDir;
  /** 上升／下降／區間整理 */
  state: string;
  /** 貼近支撐線、站上壓力線… */
  position: string;
  /** 今天的壓力線價位（區間整理時是箱頂） */
  upper: number | null;
  /** 今天的支撐線價位（區間整理時是箱底） */
  lower: number | null;
  /** 收盤要站上這個價才算真的站上壓力線（線價＋破線緩衝） */
  upperBreak: number | null;
  /** 收盤要跌破這個價才算真的跌破支撐線（線價−破線緩衝） */
  lowerBreak: number | null;
  /** 這一檔的破線緩衝 */
  pierce: number | null;
  /** 這一檔現在認不認破 */
  broken: string;
  /** 使用者目前正在看的那一檔 */
  active: boolean;
}

export interface GearSummary {
  tone: 'up' | 'down' | 'neutral' | 'split';
  text: string;
}

const num = (value: number | null, market?: string): string => fmtTickPrice(market, value);

const round = (value: number | null): number | null => (value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100);

function positionText(tr: TrendResult, close: number): string {
  // 方向明確但畫不出線時，只是最近幾根的高低範圍，不能講成壓力線、支撐線
  if (tr.mode === 'recent') {
    const upper = tr.outlook.upperNow;
    const lower = tr.outlook.lowerNow;
    if (upper !== null && close > upper) return '剛衝出近期高低範圍';
    if (lower !== null && close < lower) return '跌破近期高低範圍';
    return '在近期高低範圍內';
  }
  if (tr.lowerBroken) return '跌破主線';
  if (tr.upperBroken) return '站上主線';
  if (tr.position === 'breakout') return tr.structure === 'down' ? '站上壓力線' : '站上通道上緣';
  if (tr.position === 'breakdown') return tr.structure === 'up' ? '跌破支撐線' : '跌破通道下緣';
  if (tr.position === 'nearUpper') return tr.structure === 'down' ? '貼近壓力線' : '貼近通道上緣';
  if (tr.position === 'nearLower') return tr.structure === 'up' ? '貼近支撐線' : '貼近通道下緣';
  if (tr.position === 'inside') return '在兩線之間';
  return '沒有可用的線';
}

function brokenText(tr: TrendResult, close: number, market?: string): string {
  if (tr.mode === 'recent') return '畫不出線，沒有破線可認';
  const buffer = tr.outlook.upperBreak !== null && tr.outlook.upperNow !== null ? tr.outlook.upperBreak - tr.outlook.upperNow : 0;
  const mainBroken = tr.structure === 'up' ? tr.lowerBroken : tr.structure === 'down' ? tr.upperBroken : tr.lowerBroken ?? tr.upperBroken;
  if (mainBroken) return `已認破（${mainBroken.slice(4, 6)}/${mainBroken.slice(6, 8)}）`;
  if (tr.pendingBreak) {
    const sideWord = tr.pendingBreak === 'lower' ? '跌破' : '站上';
    return `已${sideWord}線外、還沒認破`;
  }
  return `還沒破（緩衝 ${num(buffer, market)} 元）`;
}

/** 同一段 K 線、同一條線，用四檔各讀一次：線的位置一樣，只有認錯速度不同。 */
export function buildGearReadouts(bars: Bar[], window: number, key: string, activeGear: TrendGear, atr: number, close?: number, period: Period = 'day', market?: string): GearReadout[] {
  const last = bars[bars.length - 1]?.close ?? 0;
  const price = close ?? last;
  return GEAR_ORDER.map(gear => {
    const tr = calcTrend(bars, window, key, gear, period);
    const tune = TREND_GEARS[effectiveGear(gear, tr.structure)];
    const pierce = price ? Math.max((price * tune.piercePct) / 100, atr * tune.pierceAtr) : null;
    return {
      gear,
      name: TREND_GEARS[gear].name,
      dir: tr.structure,
      state: tr.mode === 'recent'
        ? `${tr.structure === 'up' ? '上升' : '下降'}但畫不出線`
        : tr.structure === 'up' ? '上升' : tr.structure === 'down' ? '下降' : '區間整理',
      position: positionText(tr, price),
      upper: round(tr.outlook.upperNow),
      lower: round(tr.outlook.lowerNow),
      upperBreak: round(tr.outlook.upperBreak),
      lowerBreak: round(tr.outlook.lowerBreak),
      pierce: round(pierce),
      broken: brokenText(tr, price, market),
      active: gear === activeGear,
    };
  });
}

/** 四檔的關係用規則算，不交給 AI 自由心證：線是同一個，差在認不認破。 */
export function summarizeGears(readouts: GearReadout[], market?: string): GearSummary {
  const usable = readouts.filter(readout => readout.upper !== null && readout.lower !== null);
  if (!usable.length) return { tone: 'neutral', text: '四檔都畫不出可用的趨勢線，這次的結論沒有趨勢線背書' };

  const first = usable[0];
  const tone: GearSummary['tone'] = first.dir === 'up' ? 'up' : first.dir === 'down' ? 'down' : 'neutral';
  const sameLine = usable.every(readout => readout.upper === first.upper && readout.lower === first.lower);
  const brokenGroup = usable.filter(readout => readout.broken.startsWith('已認破')).map(readout => readout.name);
  const pendingGroup = usable.filter(readout => readout.broken.includes('還沒認破')).map(readout => readout.name);

  if (first.state.includes('畫不出')) {
    return { tone: 'neutral', text: '四檔都是同一個方向但接不出線，線只當方向參考，沒有壓力支撐價' };
  }
  if (sameLine) {
    const brokenPart = brokenGroup.length
      ? `；${brokenGroup.join('、')}已經認破${pendingGroup.length ? `，${pendingGroup.join('、')}還沒` : ''}`
      : '';
    return { tone, text: `四檔畫到同一條線（${first.dir === 'up' ? '支撐' : '壓力'} ${num(first.dir === 'up' ? first.lower : first.upper, market)}、${first.dir === 'up' ? '通道上緣' : '通道下緣'} ${num(first.dir === 'up' ? first.upper : first.lower, market)}），只差破線要幾根才認，不是四個獨立證據${brokenPart}` };
  }
  const mix = dirsMix(usable);
  if (mix === 'split') return { tone: 'split', text: `四檔讀到不同方向：${usable.map(readout => `${readout.name}${readout.state}`).join('、')}` };
  return { tone: mix, text: `四檔方向一致（${first.state}），線略有不同` };
}

const dirsMix = (readouts: GearReadout[]): 'split' | GearSummary['tone'] => {
  const dirs = new Set(readouts.map(readout => readout.dir));
  if (dirs.size > 1) return 'split';
  const dir = readouts[0].dir;
  return dir === 'up' ? 'up' : dir === 'down' ? 'down' : 'neutral';
};
