/**
 * 今日決策閘門：把「日線定方向、位置決定能不能追、60 分鐘等進場時機」三段串成一個結論。
 * 每個閘門只用水面上看得到的指標（日線分數、BIAS、KD、60 分 KD／MACD／MA20、ATR），
 * 不用自創的黑箱分數；每段都附這檔自己的歷史統計，樣本不夠就照實標示。
 */
import { fmtTickPrice } from './tickFormat';
import { calcKD, calcMACD, forwardStats, isStrongUptrend, sma, volumeDivergenceAt, type Bar, type PeriodAnalysis } from './indicators';

export type GateDir = 'long' | 'short' | 'none';
export type GateState = 'pass' | 'wait' | 'block';

export interface GateRow {
  key: 'direction' | 'position' | 'timing';
  name: string;
  state: GateState;
  /** 這一閘的結論：偏多、追高警戒、60 分剛轉強… */
  verdict: string;
  /** 為什麼：帶數字 */
  detail: string;
  /** 這檔自己的歷史統計（跟著上面那句走） */
  stat: string;
}

export interface DecisionGate {
  dir: GateDir;
  /** 給人看的一句話：現在能不能做、差什麼 */
  headline: string;
  /** 右上角的狀態標籤 */
  badge: string;
  gates: GateRow[];
  /** 方向明確時的停損參考；沒有方向時是空字串 */
  stopText: string;
  /** 觀察層級提醒（量價背離等）：不改變閘門結論，附同條件歷史統計 */
  observations: string[];
}

const fmtPrice = (value: number | null, market?: string): string => fmtTickPrice(market, value);
const fmt1 = (value: number | null): string => (value === null || !Number.isFinite(value) ? '—' : value.toFixed(1));
const signed1 = (value: number | null): string => (value === null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(1)}`);

/** 統計句：跟畫面上那句 state 同一格，樣本少就講樣本少（跟判讀表同一套講法） */
function statSentence(bars: Bar[], cond: (i: number) => boolean, label: string, horizon: number, unit: string): string {
  const stat = forwardStats(bars, cond, horizon);
  if (!stat.count) return `過去 ${bars.length} ${unit}裡沒有出現過「${label}」`;
  if (stat.count < 5) return `過去 ${bars.length} ${unit}裡，「${label}」只有 ${stat.count} 段，樣本偏少`;
  return `過去 ${bars.length} ${unit}裡，「${label}」有 ${stat.count} 段，${horizon} ${unit}後平均 ${signed1(stat.avg)}%、上漲 ${(stat.rate ?? 0).toFixed(0)}%`;
}

/** 60 分 K 的狀態：KD、MACD、MA20、最近一次交叉；資料不夠時回 null */
function hourlySnapshot(hourly: Bar[]) {
  if (hourly.length < 30) return null;
  const closes = hourly.map(bar => bar.close);
  const kd = calcKD(hourly);
  const macd = calcMACD(closes);
  const ma20 = sma(closes, 20);
  const i = hourly.length - 1;
  const close = hourly[i]?.close ?? 0;
  const k = kd.k[i];
  const d = kd.d[i];
  if (k === null || d === null) return null;
  const hist = macd.hist[i] ?? null;
  const ma = ma20[i] ?? null;
  let crossBarsAgo: number | null = null;
  let crossDir: 'golden' | 'death' | null = null;
  for (let j = i; j >= Math.max(1, i - 40); j--) {
    const kk = kd.k[j];
    const dd = kd.d[j];
    const pk = kd.k[j - 1];
    const pd = kd.d[j - 1];
    if (kk === null || dd === null || pk === null || pd === null) continue;
    if (pk <= pd && kk > dd) { crossBarsAgo = i - j; crossDir = 'golden'; break; }
    if (pk >= pd && kk < dd) { crossBarsAgo = i - j; crossDir = 'death'; break; }
  }
  return {
    k, d, hist, ma20: ma, close, kd,
    crossDir,
    crossBarsAgo,
    goldenRecent: crossDir === 'golden' && crossBarsAgo !== null && crossBarsAgo <= 2,
    deathRecent: crossDir === 'death' && crossBarsAgo !== null && crossBarsAgo <= 2,
  };
}

/** KD 逐根交叉條件，給 60 分的歷史統計用 */
export function crossCond(k: (number | null)[], d: (number | null)[], dir: 'golden' | 'death'): (i: number) => boolean {
  return (i: number) => {
    if (i < 1) return false;
    const kk = k[i];
    const dd = d[i];
    const pk = k[i - 1];
    const pd = d[i - 1];
    if (kk === null || dd === null || pk === null || pd === null) return false;
    return dir === 'golden' ? pk <= pd && kk > dd : pk >= pd && kk < dd;
  };
}

export function buildDecision(a: PeriodAnalysis, hourly: Bar[] | null, opts: { keepCents?: boolean; hourlyLoading?: boolean; market?: string } = {}): DecisionGate {
  const hourlyLoading = opts.hourlyLoading === true;
  const bars = a.bars;
  const bars60 = hourly ?? [];
  const i = a.lastIndex;
  const close = bars[i]?.close ?? 0;
  const score = a.score;
  const structure = a.trend.structure;
  const atr = a.trend.outlook.atr;
  const bias = a.bias[i];
  const kd = a.kd.k[i];

  // 方向閘：分數 ±15 與趨勢結構要同一邊；分數偏多但趨勢下降＝訊號衝突，不做
  let dir: GateDir = 'none';
  let conflict = false;
  if (score >= 15 && structure !== 'down') dir = 'long';
  else if (score <= -15 && structure !== 'up') dir = 'short';
  else if (score >= 15 && structure === 'down') conflict = true;
  else if (score <= -15 && structure === 'up') conflict = true;

  const dirVerdict = dir === 'long' ? '偏多' : dir === 'short' ? '偏空' : conflict ? '訊號衝突' : '中性';
  const dirDetail = dir === 'long'
    ? `日線分數 ${score > 0 ? '+' : ''}${score}（偏多）、趨勢${structure === 'up' ? '上升' : '盤整'}`
    : dir === 'short'
      ? `日線分數 ${score}（偏空）、趨勢${structure === 'down' ? '下降' : '盤整'}`
      : conflict
        ? `日線分數 ${score > 0 ? '+' : ''}${score} 偏${score > 0 ? '多' : '空'}，但趨勢${structure === 'up' ? '上升' : '下降'}，兩邊不一致`
        : `日線分數 ${score > 0 ? '+' : ''}${score} 落在 ±15 中性區`;
  const dirStat = dir === 'short'
    ? statSentence(bars, idx => {
        const m = a.ma20[idx];
        return m !== null && bars[idx].close < m;
      }, '收盤在 MA20 下方', 5, '根日K')
    : statSentence(bars, idx => {
        const m = a.ma20[idx];
        return m !== null && bars[idx].close >= m;
      }, '收盤站上 MA20', 5, '根日K');

  const gates: GateRow[] = [{
    key: 'direction',
    name: '方向（日線）',
    state: dir === 'none' ? 'block' : 'pass',
    verdict: dirVerdict,
    detail: dirDetail,
    stat: dir === 'none' ? '' : dirStat,
  }];

  // 位置閘：偏多不追高、偏空不追空；方向沒定時這格不下判斷
  if (dir === 'none') {
    gates.push({
      key: 'position',
      name: '位置（日線）',
      state: 'block',
      verdict: '先不看',
      detail: '方向沒定，位置先不判斷',
      stat: '',
    });
  } else {
    const tooFar = bias !== null && (dir === 'long' ? bias > 8 : bias < -8);
    const tooExtreme = kd !== null && (dir === 'long' ? kd >= 80 : kd <= 20);
    // 趨勢濾網：強勢多頭排列（收盤>MA5>MA20>MA60）下 KD 超買只降為中性觀察——
    // 講法從「高檔不追」降為中性提醒，但閘門照樣等位置，不因此變成可以追（不反手看多）
    const strongUp = dir === 'long' && isStrongUptrend(close, a.ma5[i], a.ma20[i], a.ma60[i]);
    const kdDowngraded = strongUp && kd !== null && kd >= 80;
    let verdict: string;
    let detail: string;
    let cond: (idx: number) => boolean;
    let label: string;
    if (tooFar) {
      verdict = dir === 'long' ? '追高警戒' : '追空警戒';
      detail = `BIAS ${signed1(bias)}%${dir === 'long' ? '，超過 +8%' : '，低於 −8%'}，離 MA20 太遠，這個位置進去容易被拉回`;
      cond = idx => {
        const b = a.bias[idx];
        return b !== null && (dir === 'long' ? b > 8 : b < -8);
      };
      label = dir === 'long' ? 'BIAS 超過 +8%' : 'BIAS 低於 −8%';
    } else if (tooExtreme) {
      verdict = kdDowngraded ? '高檔中性觀察' : dir === 'long' ? '高檔不追' : '低檔不追空';
      detail = kdDowngraded
        ? `KD K ${fmt1(kd)} 在 80 以上，但均線是強勢多頭排列（收盤>MA5>MA20>MA60），超買降權只當中性觀察；位置閘照樣等回一到兩根，不因降權就追`
        : `KD K ${fmt1(kd)}${dir === 'long' ? ' 在 80 以上' : ' 在 20 以下'}，${dir === 'long' ? '短線過熱' : '短線跌深'}，等回一到兩根再看`;
      // 歷史統計跟降權用同一個條件，不拿一般超買的紀錄來講降權後的狀況
      cond = idx => {
        const kk = a.kd.k[idx];
        if (kk === null) return false;
        if (kdDowngraded) return kk >= 80 && isStrongUptrend(bars[idx]?.close, a.ma5[idx], a.ma20[idx], a.ma60[idx]);
        return dir === 'long' ? kk >= 80 : kk <= 20;
      };
      label = kdDowngraded ? 'K 在 80 以上且強勢多頭排列（收盤>MA5>MA20>MA60）' : dir === 'long' ? 'K 在 80 以上' : 'K 在 20 以下';
    } else {
      verdict = '位置可以';
      detail = `BIAS ${signed1(bias)}%、KD K ${fmt1(kd)}，離均線不遠、也不在極端區`;
      cond = idx => {
        const b = a.bias[idx];
        const kk = a.kd.k[idx];
        return b !== null && kk !== null && Math.abs(b) <= 8 && kk <= 80 && kk >= 20;
      };
      label = '乖離正常、K 在 20～80';
    }
    gates.push({
      key: 'position',
      name: '位置（日線）',
      state: tooFar || tooExtreme ? 'wait' : 'pass',
      verdict,
      detail,
      stat: statSentence(bars, cond, label, 5, '根日K'),
    });
  }

  // 時機閘：60 分 K。台股、美股平台都有 60 分 K；資料不足時照實說
  const snap = hourlySnapshot(bars60);
  if (dir === 'none') {
    gates.push({
      key: 'timing',
      name: '時機（60 分）',
      state: 'block',
      verdict: '先不看',
      detail: '方向沒定，時機先不等',
      stat: '',
    });
  } else if (!snap) {
    gates.push({
      key: 'timing',
      name: '時機（60 分）',
      state: 'wait',
      verdict: hourlyLoading ? '讀取中' : '資料不足',
      detail: hourlyLoading
        ? '正在讀 60 分 K…'
        : bars60.length ? `60 分 K 只有 ${bars60.length} 根，至少要 30 根才算得出來` : '60 分 K 讀不到',
      stat: '',
    });
  } else {
    const wantGolden = dir === 'long';
    const crossWord = wantGolden ? '黃金交叉' : '死亡交叉';
    const crossOk = wantGolden ? snap.goldenRecent : snap.deathRecent;
    const arranged = wantGolden ? snap.k > snap.d : snap.k < snap.d;
    const maOk = snap.ma20 !== null && (wantGolden ? snap.close > snap.ma20 : snap.close < snap.ma20);
    const histText = snap.hist === null ? '' : wantGolden
      ? (snap.hist > 0 ? `MACD 紅柱 ${snap.hist.toFixed(2)}` : `MACD 綠柱 ${snap.hist.toFixed(2)}`)
      : (snap.hist < 0 ? `MACD 綠柱 ${snap.hist.toFixed(2)}` : `MACD 紅柱 ${snap.hist.toFixed(2)}`);
    const posWord = `60 分 KD K ${fmt1(snap.k)}／D ${fmt1(snap.d)}${arranged ? `（K 在 D ${wantGolden ? '上' : '下'}方）` : `（K 在 D ${wantGolden ? '下' : '上'}方）`}${maOk ? '、站上 60 分 MA20' : '、在 60 分 MA20 另一側'}${histText ? '，' + histText : ''}`;

    let verdict: string;
    let detail: string;
    let state: GateState;
    if (crossOk) {
      verdict = `60 分剛${crossWord}`;
      detail = posWord;
      state = 'pass';
    } else if (arranged && maOk) {
      verdict = '等回檔再交叉';
      detail = `${posWord}${snap.crossDir === (wantGolden ? 'golden' : 'death') && snap.crossBarsAgo !== null ? `；上一次交叉在 ${snap.crossBarsAgo} 根前` : ''}，等回檔後重新${crossWord}`;
      state = 'wait';
    } else {
      verdict = '還沒轉強';
      detail = posWord;
      state = 'wait';
    }
    gates.push({
      key: 'timing',
      name: '時機（60 分）',
      state,
      verdict,
      detail,
      stat: statSentence(bars60, crossCond(snap.kd.k, snap.kd.d, wantGolden ? 'golden' : 'death'), `60 分 KD ${crossWord}`, 5, '根 60 分 K'),
    });
  }

  // 主句：先講方向，再講卡在哪一閘
  let headline: string;
  let badge: string;
  if (dir === 'none') {
    badge = conflict ? '先不做' : '不做';
    headline = conflict
      ? `訊號自己打架：分數 ${score > 0 ? '+' : ''}${score} 偏${score > 0 ? '多' : '空'}、趨勢卻${structure === 'up' ? '上升' : '下降'}，先不做，等兩邊對齊。`
      : `方向沒定：${dirDetail}。多空都沒有優勢，今天先不做。`;
  } else {
    const dirWord = dir === 'long' ? '偏多' : '偏空';
    const posGate = gates[1];
    const timGate = gates[2];
    if (posGate.state === 'wait') {
      badge = '等位置';
      headline = `日線${dirWord}（${score > 0 ? '+' : ''}${score}），但現在不${dir === 'long' ? '追' : '追空'}：${posGate.detail}。`;
    } else if (timGate.state === 'wait') {
      badge = '等時機';
      headline = snap
        ? `日線${dirWord}、位置可以，等 60 分${dir === 'long' ? '黃金交叉' : '死亡交叉'}（現在 K ${fmt1(snap.k)}／D ${fmt1(snap.d)}）。`
        : hourlyLoading
          ? `日線${dirWord}、位置可以，正在讀 60 分 K 判斷進場時機。`
          : `日線${dirWord}、位置可以，但 60 分 K 資料不足，時機先不判斷。`;
    } else if (posGate.state === 'pass' && timGate.state === 'pass') {
      badge = '條件到齊';
      headline = `${dir === 'long' ? '做多' : '做空'}條件到齊：日線${dirWord}（${score > 0 ? '+' : ''}${score}）、位置不${dir === 'long' ? '追高' : '追空'}、60 分剛${dir === 'long' ? '黃金' : '死亡'}交叉。`;
    } else {
      badge = '先等';
      headline = `日線${dirWord}，閘門還沒全部通過，先等。`;
    }
  }

  // 停損：方向明確才有；用日線 ATR(20) 的 1.5 倍
  let stopText = '';
  if (dir !== 'none' && close > 0 && Number.isFinite(atr) && atr > 0) {
    const stop = dir === 'long' ? close - atr * 1.5 : close + atr * 1.5;
    stopText = `停損參考 ${fmtPrice(stop, opts.market)}（收盤 ${dir === 'long' ? '−' : '+'} 1.5 倍 ATR ${fmtPrice(atr, opts.market)}）`;
  }

  // 量價背離：觀察層級，不改方向／位置／時機任何一閘的結論，只提醒＋附同條件回測
  const observations: string[] = [];
  const divergence = volumeDivergenceAt(bars, i);
  if (divergence) {
    const what = divergence.kind === 'twoHighs'
      ? '連兩日高點墊高，量卻連兩日遞減'
      : '創近 20 日新高，量卻低於前 5 日均量';
    const ratioText = divergence.volRatio5 !== null ? `（量為前 5 日均量的 ${divergence.volRatio5.toFixed(2)} 倍）` : '';
    const stat = statSentence(bars, idx => volumeDivergenceAt(bars, idx) !== null, '量價背離（創高量縮或連兩日創高量遞減）', 5, '根日K');
    observations.push(`量價背離觀察：${what}${ratioText}，追價意願要再確認；這只是觀察、不是賣出結論，量能重新放大就解除。${stat}`);
  }

  return { dir, headline, badge, gates, stopText, observations };
}

/** 全 App 統一操作建議標籤：只有五種，顏色固定（台股紅漲綠跌） */
export type DecisionTagLabel = '買進' | '偏多' | '觀望' | '偏空' | '賣出';
export function decisionTagOf(d: DecisionGate): DecisionTagLabel {
  if (d.dir === 'long') return d.badge === '條件到齊' ? '買進' : '偏多';
  if (d.dir === 'short') return d.badge === '條件到齊' ? '賣出' : '偏空';
  return '觀望';
}
export const DECISION_TAG_CLASS: Record<DecisionTagLabel, string> = {
  '買進': 'border-red-500 bg-red-500 text-white',
  '偏多': 'border-orange-400 bg-orange-400/15 text-orange-400',
  '觀望': 'border-[var(--border)] bg-[var(--muted)] text-[var(--muted-foreground)]',
  '偏空': 'border-emerald-400 bg-emerald-400/15 text-emerald-400',
  '賣出': 'border-emerald-700 bg-emerald-700 text-white',
};
