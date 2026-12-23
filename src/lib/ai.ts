import { PERIOD_WORD, type IndicatorRow } from './interpret';
import { fmtTickPrice, sanitizePriceText } from './tickFormat';
import type { GearReadout, GearSummary } from './gears';
import type { Period } from './indicators';
import type { FibBrief } from './fib';
import type { ChannelBrief } from './channel';

import { runWithAiFallback, type AiKeys, type AiSource } from './aiRotation';

export type { AiKeys, AiSource } from './aiRotation';

export interface PeriodBrief {
  period: Period;
  score: number;
  stance: string;
  rows: IndicatorRow[];
  divergences: string[];
  trendState: string;
  trendPosition: string;
  /** 1／2／3 檔各畫出來的趨勢線 */
  gears: GearReadout[];
  /** 三檔的關係（規則算好，AI 只是照著講） */
  gearSummary: GearSummary;
  /** 這一個週期的斐波那契回檔；沒有夠大的波段就是 null */
  fib: FibBrief | null;
  /** 回歸通道：中線、上下軌與現價位置 */
  channel: ChannelBrief | null;
  last: { date: string; close: number; changePct: number | null };
}

export type StatusTone = 'up' | 'down' | 'neutral' | 'none';

export interface StatusGear {
  name: string;
  dir: 'up' | 'down' | 'range';
  text: string;
}

export interface StatusCell {
  period: string;
  /** 狀態詞，例如「中段」「下降・貼上軌」「負乖離過大」 */
  label: string;
  /** 關鍵數字，例如「40%」「2,015／2,160」 */
  value: string;
  tone: StatusTone;
  /** 展開後的完整規則說明 */
  detail: string;
  gears?: StatusGear[];
  gearSummary?: string;
}

export interface StatusRow {
  key: string;
  name: string;
  cells: StatusCell[];
}

export interface AiVerdict {
  mode: 'ai' | 'rule';
  summary: string;
  periods: { period: string; stance: string; score: number; comment: string }[];
  /** 日、週、月所有指標統一的狀態表 */
  statusRows: StatusRow[];
  /** AI 對各指標在三週期的短評，key 對應 statusRows 的 key */
  indicatorNotes: Record<string, string>;
  /** 舊欄位保留相容：各週期三檔趨勢線的閱讀結果 */
  gears: { period: string; tone: GearSummary['tone']; text: string; readouts: GearReadout[] }[];
  gearNote: string;
  fibs: { period: string; tone: 'up' | 'down' | 'neutral' | 'none'; text: string }[];
  fibNote: string;
  resonance: string[];
  divergence: string[];
  periodRelation: string;
  probabilities: { up: number; down: number; side: number };
  conclusion: string;
  error?: string;
  /** 這次實際成功的 AI 來源（自動切換後可能與選定的不同） */
  usedSource?: AiSource;
  /** 成功前失敗、被自動跳過的來源 */
  switchedFrom?: AiSource[];
}

const AGNES_URL = 'https://apihub.agnes-ai.com/v1/chat/completions';
const AGNES_MODEL = 'agnes-3.0-flash';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'openai/gpt-oss-120b';
const COHERE_URL = 'https://api.cohere.com/v2/chat';
const COHERE_MODEL = 'command-a-plus-05-2026';
const NVIDIA_URL = 'https://integrate.api.nvidia.com/v1/chat/completions';
const NVIDIA_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';

const TIMEOUT = 45_000;

const PERIOD_LABEL: Record<Period, string> = { day: '日線', week: '週線', month: '月線' };

const STATUS_ROW_KEYS: { key: string; name: string }[] = [
  { key: 'ma5', name: 'MA5' },
  { key: 'ma20', name: 'MA20' },
  { key: 'ma60', name: 'MA60' },
  { key: 'kd', name: 'KD' },
  { key: 'rsi', name: 'RSI' },
  { key: 'macd', name: 'MACD' },
  { key: 'bias', name: '乖離率' },
  { key: 'trend', name: '趨勢線' },
  { key: 'fib', name: '斐波那契回檔' },
  { key: 'support', name: '支撐壓力' },
  { key: 'boll', name: '布林通道' },
  { key: 'channel', name: '統計通道' },
  { key: 'volume', name: '成交量' },
  { key: 'margin', name: '融資' },
  { key: 'short', name: '融券' },
];

const NOTE_KEY_ALIASES: Record<string, string> = {
  ma: 'ma5', 均線: 'ma5', ma5: 'ma5', ma20: 'ma20', ma60: 'ma60',
  kd: 'kd', rsi: 'rsi', macd: 'macd', bias: 'bias', 乖離率: 'bias',
  trend: 'trend', 趨勢線: 'trend', 趨勢: 'trend',
  fib: 'fib', 斐波那契: 'fib', 斐波那契回檔: 'fib', 費波那契: 'fib', 費波那契回檔: 'fib', 費波: 'fib',
  support: 'support', 支撐壓力: 'support', 壓力支撐: 'support',
  boll: 'boll', 布林通道: 'boll', 布林: 'boll',
  channel: 'channel', 統計通道: 'channel', 回歸通道: 'channel',
  volume: 'volume', 成交量: 'volume', 量能: 'volume',
  margin: 'margin', 融資: 'margin', short: 'short', 融券: 'short',
};

function payloadText(stock: { market: string; symbol: string; name: string }, briefs: PeriodBrief[], rule: { up: number; down: number; side: number }, relation: string): string {
  const lines: string[] = [];
  lines.push(`股票：${stock.name || ''}（${stock.market}:${stock.symbol}）`);
  lines.push(`規則引擎基準機率：上漲 ${rule.up}%、下跌 ${rule.down}%、盤整 ${rule.side}%`);
  lines.push(`規則判定週期關係：${relation}`);
  for (const b of briefs) {
    lines.push('');
    lines.push(`【${PERIOD_LABEL[b.period]}】分數 ${b.score}（${b.stance}），最新 ${b.last.date} 收 ${fmtTickPrice(stock.market, b.last.close)}${b.last.changePct === null ? '' : `（${b.last.changePct > 0 ? '+' : ''}${b.last.changePct.toFixed(2)}%）`}`);
    lines.push('指標狀態（所有指標依固定順序，每項：數值｜狀態｜方向｜這檔自己的歷史統計）：');
    for (const row of b.rows) {
      lines.push(`- ${row.name}｜${row.value}｜${row.state}｜${row.direction}｜${row.stat}`);
    }
    lines.push('趨勢線四檔（自動、波段、標準、短線；四檔線的位置完全一樣，只差破線要幾根才認；* 是使用者正在看的那一檔）：');
    for (const gear of b.gears) {
      const foot = gear.upper === null || gear.lower === null
        ? '畫不出可用的線'
        : `壓力 ${fmtTickPrice(stock.market, gear.upper)}、支撐 ${fmtTickPrice(stock.market, gear.lower)}、收盤站上 ${fmtTickPrice(stock.market, gear.upperBreak)} 才算轉強、跌破 ${fmtTickPrice(stock.market, gear.lowerBreak)} 才算轉弱（門檻已含破線緩衝）｜${gear.broken}`;
      lines.push(`- ${gear.name}${gear.active ? '*' : ''}：${gear.state}｜${gear.position}｜${foot}`);
    }
    lines.push(`四檔共識（規則算好的，照著講，不要自己改判）：${b.gearSummary.text}`);
    lines.push(`背離：${b.divergences.length ? b.divergences.join('；') : '無'}`);
  }
  return lines.join('\n');
}

const SYSTEM_PROMPT = `你是資深股票技術分析師，熟悉台股與美股的均線、KD、RSI、MACD、乖離率、布林通道、統計通道、支撐壓力、趨勢線、成交量與籌碼；台股另外會看融資融券。
使用者會給你同一檔股票日、週、月三個週期已經算好的全部指標數值、狀態、方向、歷史勝率與背離。你不重算數字，只做綜合判讀。
你必須同時檢查：
1. 同一個週期內，各指標是否同方向（指標共振）或互相矛盾（指標背離）。所有指標都要看過，不要只看少數幾項。
2. 日、週、月三個週期之間是否同方向（週期共振）或衝突（週期背離）。每一項指標都要做三週期對照。
3. 趨勢線四檔的關係。型態先判斷（上升、下降、盤整），四檔（自動、波段、標準、短線）畫的是同一條線，只差破線要連續幾根沒收回才認錯：波段 3 根、標準 2 根、短線當根、自動看型態（上升下降照波段、盤整照短線）。每檔都給你狀態、位置、壓力支撐價、破線門檻與認不認破，另外附上規則算好的「四檔共識」。
   - 四檔線的位置一樣是正常的，不要當成四個獨立證據重複加分，講一次就好。
   - 四檔差別在「認不認破」：某幾檔已經認破、其他檔還沒時，要指出是哪幾檔認了、哪幾檔還在等，並說明使用者正在看的那一檔（標 * 的）現在代表什麼意思。
   - 先講型態，再講線與價位，不要反過來從線猜方向；上升股回測主線叫「回測支撐」，不是轉弱。
   - 某檔標「畫不出線」代表那段走勢轉折太急、接不出站得住的線，只能當方向參考，不要替它編壓力支撐價。
   - 破線的尺是畫線前就定好的（線價的百分比與近 20 根平均振幅，取大的），畫完不再改。要講破線就講工具給的價位，不要自己換算百分比，也不要說門檻會隨波動放寬。
4. 支撐壓力、布林通道、統計通道與乖離率：工具已經用同一套規則算好最近支撐壓力與破線價、布林 %B／帶寬、統計通道方向／位置／斜率／寬度、BIAS 乖離率，日、週、月都各有一份；照工具給的數字講，不要自己重算。
   - 支撐壓力是前波高低，不要說成保證會停在這裡的價格。
   - 布林通道是中線加減 2 個標準差，也不是支撐壓力線。
   - 統計通道是收盤價的回歸平均，只是統計上的平均趨勢，不是支撐壓力線；要講轉強轉弱還是看趨勢線。
   - 乖離率是股價離均線多遠的百分比：正乖離代表在均線上方、負乖離代表在下方，超過 ±8% 是乖離過大，容易拉回或反彈。
5. 斐波那契回檔：日、週、月各自挑了最近一段明確波段（附起迄日期、價位、回檔幅度與 23.6／38.2／50／61.8／78.6% 五個價位）。
   - 把三個週期放在一起比：日線回檔到哪個比例、週線在哪、月線在哪，三者是一致（例如三個都還在 0.5 之上，或多數已跌破 0.618）還是互相衝突（日線已跌破 0.618、月線卻只回檔一點點）。這個比較寫進 indicatorNotes.fib。
   - 只照工具給的錨點與價位講，不要自己挑別的波段、也不要自己重算比例價位。
   - 只有比例價位跟均線、趨勢線或前波高低疊在一起（工具會標「共振」）才算共振；單獨一個比例位不要說成支撐或壓力，也不要說「回到某比例就會反彈」。
   - 工具寫「回檔」是漲段拉回、「反彈」是跌段彈升，用詞跟著它，不要顛倒。
   - 某個週期寫「沒有夠大的明確波段」就不要替它編比例價位，也不要把缺資料說成沒回檔。
6. 其餘指標（MA5／MA20／MA60、KD、RSI、MACD、成交量、融資、融券）也要一起納入綜合判斷；三週期之間有明顯差異時，寫進 indicatorNotes。
只輸出一個 JSON 物件，不要加任何說明文字或 markdown 圍籬。格式：
{
  "summary": "兩到三句話的整體結論",
  "periods": [
    { "period": "日線", "stance": "偏多/偏空/中性", "comment": "這個週期的指標共振或背離重點（40字內）" },
    { "period": "週線", "stance": "...", "comment": "..." },
    { "period": "月線", "stance": "...", "comment": "..." }
  ],
  "indicatorNotes": {
    "trend": "四檔趨勢線的關係與你以哪一檔為主（40字內，例如：四檔同向偏空、短線已認破、波段還在等，以正在看的自動檔為主）",
    "fib": "日、週、月三個週期的費波回檔關係（40字內，例如：日線反彈 4.8% 未過 0.618、週線已跌破 0.618，月線只回檔 16%）",
    "support": "支撐壓力在三週期的位置比較（40字內）",
    "boll": "布林通道在三週期的位置與帶寬比較（40字內）",
    "channel": "統計通道在三週期的方向與位置比較（40字內）",
    "bias": "乖離率在三週期的正負與是否過大的比較（40字內）",
    "kd": "需要時才寫，其他指標 key 可用 ma5、ma20、ma60、rsi、macd、volume、margin、short"
  },
  "resonance": ["同方向互相印證的指標，例如：日線 KD 與 MACD 同步翻多"],
  "divergence": ["背離的週期／指標與方向，例如：週線 KD 高檔但價格創高，屬頂背離"],
  "periodRelation": "三週期是共振還是衝突，一句話講清楚",
  "probabilities": { "up": 55, "down": 25, "side": 20 },
  "conclusion": "一句話操作結論（不含買賣建議的免責語），要點名依據哪一檔趨勢線"
}
indicatorNotes 的 trend、fib、support、boll、channel、bias 這六項只要工具資料有就每項都要寫一句，其餘指標有明顯跨週期差異再寫，沒有就省略；不要出現沒給你的指標 key。
機率必須是整數、三者相加 100。趨勢線方向一致時每個數字與規則基準相差不得超過 10；四檔讀到不同方向時不得超過 3，並把機率拉回中性。
價位一律照工具給的數字原樣寫（工具給的已經是該股合法的跳動價），不要自己加小數、重算或改寫位數，也不要自己用比例推估沒給的價位。
語言一律用繁體中文、台灣用語。`;

function baseDetail(row: IndicatorRow | undefined): string {
  if (!row) return '這個週期沒有這項資料。';
  const segs: string[] = [];
  if (row.value && row.value !== '—') segs.push(row.value);
  if (row.state && row.state !== '—') segs.push(row.state);
  if (row.direction && row.direction !== '—') segs.push(row.direction);
  if (row.stat && row.stat !== '—') segs.push(row.stat);
  return segs.length ? `${segs.join('。')}` : '資料不足。';
}

function trendPosShort(state: string): string {
  if (state.includes('畫不出')) return '無線';
  if (state.includes('貼著壓力線')) return '貼壓力';
  if (state.includes('貼著支撐線')) return '貼支撐';
  if (state.includes('貼著通道上緣')) return '貼上緣';
  if (state.includes('貼著通道下緣')) return '貼下緣';
  if (state.includes('站上壓力線')) return '站上壓力';
  if (state.includes('站上通道上緣')) return '站上上緣';
  if (state.includes('跌破支撐線')) return '跌破支撐';
  if (state.includes('跌破通道下緣')) return '跌破下緣';
  if (state.includes('在兩線之間')) return '兩線之間';
  if (state.includes('剛衝出近期高低範圍')) return '衝出區間';
  if (state.includes('跌破近期高低範圍')) return '跌破區間';
  if (state.includes('在近期高低範圍內')) return '近期區間';
  return '';
}

function fibShort(direction: 'up' | 'down', r: number): string {
  const up = direction === 'up';
  return up
    ? r <= 23.6 ? '強勢整理' : r <= 38.2 ? '強勢回檔' : r <= 50 ? '中度回檔' : r <= 61.8 ? '偏深回檔' : r <= 78.6 ? '跌破0.618' : r <= 100 ? '極深回檔' : '漲勢不成立'
    : r <= 23.6 ? '弱勢反彈' : r <= 38.2 ? '弱勢反彈' : r <= 50 ? '中度反彈' : r <= 61.8 ? '接近分界' : r <= 78.6 ? '站上0.618' : r <= 100 ? '極深反彈' : '跌勢不成立';
}

function buildStatusRows(briefs: PeriodBrief[], market: string): StatusRow[] {
  const rows: StatusRow[] = [];
  for (const def of STATUS_ROW_KEYS) {
    const cells: StatusCell[] = [];
    let exists = false;
    for (const b of briefs) {
      const period = PERIOD_LABEL[b.period];
      const row = b.rows.find(r => r.key === def.key);
      if (row) exists = true;
      if (!row) {
        cells.push({ period, label: '—', value: '', tone: 'neutral', detail: '這個週期沒有這項資料。' });
        continue;
      }
      const tone: StatusTone = row.tone;
      let label = row.state;
      let value = row.value === '—' ? '' : row.value;
      let detail = baseDetail(row);
      let gears: StatusGear[] | undefined;
      let gearSummary: string | undefined;

      if (/^ma\d+$/.test(def.key)) {
        const upM = row.state.match(/上方\s*([\d.]+%)/);
        const downM = row.state.match(/下方\s*([\d.]+%)/);
        label = upM ? `上方 ${upM[1]}` : downM ? `下方 ${downM[1]}` : row.state.includes('貼著') ? '貼著均線' : row.state;
        value = row.value === '—' ? '' : row.value;
      } else if (def.key === 'kd') {
        label = row.state.includes('高檔') ? '高檔超買' : row.state.includes('低檔') ? '低檔超賣' : row.state;
        value = row.value === '—' ? '' : row.value.split('/')[0].trim();
      } else if (def.key === 'rsi') {
        label = row.state.includes('超買') ? '超買' : row.state.includes('超賣') ? '超賣' : row.state.includes('多方') ? '多方' : row.state.includes('空方') ? '空方' : row.state;
        value = row.value.replace(/^RSI\(\d+\)\s*/, '');
      } else if (def.key === 'macd') {
        label = row.state.split('，')[0].replace(/（.*?）/g, '');
        const hist = row.state.match(/柱\s*([+-]?[\d.]+)/);
        value = hist ? hist[1] : row.value === '—' ? '' : row.value;
      } else if (def.key === 'bias') {
        label = row.state.replace(/（.*?）/g, '').trim();
        const pctM = row.value.match(/([+-]?[\d.]+%)$/);
        value = pctM ? pctM[1] : row.value === '—' ? '' : row.value;
      } else if (def.key === 'trend') {
        const structure = row.state.startsWith('上升') ? '上升' : row.state.startsWith('下降') ? '下降' : row.state.startsWith('箱體') ? '盤整' : '';
        const pos = trendPosShort(row.state);
        label = structure && pos ? `${structure}・${pos}` : structure || pos || row.state;
        gears = b.gears.map(g => ({
          name: `${g.name}${g.active ? '*' : ''}`,
          dir: g.dir,
          text: `${g.state}・${g.position}${g.upperBreak !== null && g.lowerBreak !== null ? `（站上 ${fmtTickPrice(market, g.upperBreak)}／跌破 ${fmtTickPrice(market, g.lowerBreak)} 才算破）` : ''}・${g.broken}`,
        }));
        gearSummary = b.gearSummary.text;
      } else if (def.key === 'fib') {
        if (!b.fib) {
          label = '沒有明確波段';
          value = '—';
          cells.push({ period, label, value, tone: 'none', detail: row ? baseDetail(row) : '這一段沒有夠大的明確波段，沒有錨點。' });
          continue;
        }
        label = fibShort(b.fib.direction, b.fib.retracePct);
        value = `${b.fib.retracePct.toFixed(1)}%`;
      } else if (def.key === 'support') {
        label = row.state.includes('貼近支撐') ? '貼近支撐'
          : row.state.includes('貼近壓力') ? '貼近壓力'
            : row.state.includes('在支撐') || row.state.includes('之間') ? '在區間'
              : row.state.includes('下方支撐') ? '下方有撐'
                : row.state.includes('上方壓力') ? '上方有壓'
                  : row.state.includes('沒有可標記') ? '無明顯價位'
                    : row.state;
        value = row.value.replace(/支撐\s*/, '').replace(/壓力\s*/, '').replace('｜', '／');
      } else if (def.key === 'boll') {
        label = row.state.startsWith('貼著上軌') ? '貼上軌'
          : row.state.startsWith('貼著下軌') ? '貼下軌'
            : row.state === '在上半段' ? '上半段'
              : row.state === '在下半段' ? '下半段'
                : row.state === '在中段' ? '中段'
                  : row.state.startsWith('跌破下軌') ? '跌破下軌'
                    : row.state.startsWith('站上上軌') ? '站上上軌'
                      : row.state;
        const pctB = row.direction.match(/%B\s*([\d.]+%)/);
        value = pctB ? pctB[1] : '';
      } else if (def.key === 'channel') {
        const c = b.channel;
        if (!c) {
          label = row.state;
          value = '';
        } else {
          const dirShort = c.directionWord.replace('通道', '');
          const placeShort = c.placeWord
            .replace('貼著上軌', '貼上軌').replace('貼著下軌', '貼下軌')
            .replace('在上半段', '上半段').replace('在中段', '中段').replace('在下半段', '下半段')
            .replace('已跌破下軌', '跌破下軌').replace('已站上上軌', '站上上軌');
          label = `${dirShort}・${placeShort}`;
          value = `寬 ${c.widthPct.toFixed(1)}%`;
        }
      } else if (def.key === 'volume') {
        label = row.state.split('，')[0].replace('（2 倍以上）', '');
        const ratio = row.state.match(/量比\s*([\d.]+)/);
        value = ratio ? `量比 ${ratio[1]}` : row.value;
      } else if (def.key === 'margin') {
        const cleanState = row.state.replace(/（.*?）/g, '').replace(/^融資/, '');
        label = cleanState.includes('尚未公布') ? '資料不足' : cleanState;
      } else if (def.key === 'short') {
        const cleanState = row.state.replace(/（.*?）/g, '').replace(/^券資比/, '');
        label = cleanState.includes('尚未公布') ? '資料不足' : cleanState;
        const ratio = row.state.match(/（([\d.]+%)）/);
        value = ratio ? ratio[1] : row.value;
      }

      cells.push({ period, label, value, tone, detail, gears, gearSummary });
    }
    if (exists) rows.push({ key: def.key, name: def.name, cells });
  }
  return rows;
}

function extractJson(text: string): any | null {
  const trimmed = String(text ?? '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const body = fenced ? fenced[1] : trimmed;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

function clampNumber(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function mergeProbabilities(raw: any, rule: { up: number; down: number; side: number }, tolerance = 10): { up: number; down: number; side: number } {
  const p = raw?.probabilities ?? {};
  const up = Math.max(rule.up - tolerance, Math.min(rule.up + tolerance, clampNumber(p.up, rule.up)));
  const down = Math.max(rule.down - tolerance, Math.min(rule.down + tolerance, clampNumber(p.down, rule.down)));
  const side = Math.max(rule.side - tolerance, Math.min(rule.side + tolerance, clampNumber(p.side, rule.side)));
  const total = up + down + side || 1;
  const upR = Math.round((up / total) * 100);
  const downR = Math.round((down / total) * 100);
  return { up: upR, down: downR, side: 100 - upR - downR };
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callBrain(source: AiSource, key: string, system: string, prompt: string): Promise<string> {
  const cleanKey = String(key ?? '').trim();
  if (!cleanKey) throw new Error('這個 AI 還沒填金鑰，請到設定填入');
  let url = '';
  let model = '';
  let headers: Record<string, string> = { Authorization: `Bearer ${cleanKey}`, 'Content-Type': 'application/json' };
  if (source === 'agnes') { url = AGNES_URL; model = AGNES_MODEL; }
  else if (source === 'groq') { url = GROQ_URL; model = GROQ_MODEL; }
  else if (source === 'cohere') { url = COHERE_URL; model = COHERE_MODEL; headers = { Authorization: `Bearer ${cleanKey}`, 'Content-Type': 'application/json' }; }
  else if (source === 'nvidia') { url = NVIDIA_URL; model = NVIDIA_MODEL; }
  else throw new Error('未知的 AI 來源');
  const body: any = {
    model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    temperature: 0.3,
    max_tokens: 4000,
  };
  const resp = await fetchWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new Error(`${source} 回應 HTTP ${resp.status}${detail ? `：${detail.slice(0, 160)}` : ''}`);
  }
  const data: any = await resp.json();
  if (source === 'cohere') {
    const parts = data?.message?.content;
    if (Array.isArray(parts)) return parts.map((part: any) => String(part?.text ?? '')).join('');
    return String(data?.message?.content ?? '');
  }
  const message = data?.choices?.[0]?.message;
  return String(message?.content ?? message?.reasoning_content ?? '');
}

export async function requestVerdict(args: {
  source: AiSource;
  keys: AiKeys;
  stock: { market: string; symbol: string; name: string };
  briefs: PeriodBrief[];
  ruleProbs: { up: number; down: number; side: number };
  relation: string;
}): Promise<AiVerdict> {
  const prompt = payloadText(args.stock, args.briefs, args.ruleProbs, args.relation);
  // 自動切換：先試選定的，失敗自動試下一家有填金鑰的，整輪失敗才丟錯
  const rotated = await runWithAiFallback(args.source, args.keys, (source, key) =>
    callBrain(source, key, SYSTEM_PROMPT, prompt));
  const content = rotated.value;

  const raw = extractJson(content);
  const statusRows = buildStatusRows(args.briefs, args.stock.market);
  const basePeriods = args.briefs.map(b => ({
    period: PERIOD_LABEL[b.period],
    stance: b.stance,
    score: b.score,
    comment: '',
  }));
  const gears = args.briefs.map(b => ({ period: PERIOD_LABEL[b.period], tone: b.gearSummary.tone, text: b.gearSummary.text, readouts: b.gears }));
  const fibs = args.briefs.map(b => ({
    period: PERIOD_LABEL[b.period],
    tone: b.fib ? b.fib.tone : ('none' as const),
    text: b.fib ? b.fib.line : '這一段沒有夠大的明確波段，沒有錨點',
  }));
  if (!raw) {
    return {
      mode: 'rule',
      summary: 'AI 回覆格式無法解析，以下為規則引擎的判定。',
      periods: basePeriods,
      statusRows,
      indicatorNotes: {},
      gears,
      gearNote: '',
      fibs,
      fibNote: '',
      resonance: [],
      divergence: args.briefs.flatMap(b => b.divergences.map(d => `${PERIOD_LABEL[b.period]}：${d}`)),
      periodRelation: args.relation,
      probabilities: args.ruleProbs,
      conclusion: content.slice(0, 400) || '沒有取得 AI 回覆。',
      usedSource: rotated.source,
      switchedFrom: rotated.failedBefore,
    };
  }
  const clean = (value: unknown): string => sanitizePriceText(String(value ?? ''), args.stock.market);
  const aiPeriods = Array.isArray(raw.periods) ? raw.periods : [];
  const periods = basePeriods.map((base, index) => {
    const found = aiPeriods.find((p: any) => String(p?.period ?? '').includes(base.period.replace('線', ''))) ?? aiPeriods[index];
    return {
      period: base.period,
      stance: String(found?.stance ?? base.stance),
      score: base.score,
      comment: clean(found?.comment ?? ''),
    };
  });
  // 三檔分歧時，AI 只能微調；一致時才給到 ±10
  const tolerance = args.briefs.some(brief => brief.gearSummary.tone === 'split') ? 3 : 10;
  const indicatorNotes: Record<string, string> = {};
  const allowedKeys = new Set(STATUS_ROW_KEYS.map(item => item.key));
  if (raw.indicatorNotes && typeof raw.indicatorNotes === 'object') {
    for (const [rawKey, rawValue] of Object.entries(raw.indicatorNotes)) {
      const targetKey = NOTE_KEY_ALIASES[String(rawKey).trim().toLowerCase()] ?? NOTE_KEY_ALIASES[String(rawKey).trim()] ?? String(rawKey).trim().toLowerCase();
      if (!allowedKeys.has(targetKey)) continue;
      const text = clean(rawValue).trim();
      if (text) indicatorNotes[targetKey] = text;
    }
  }
  if (!indicatorNotes.trend && raw.trendGears) indicatorNotes.trend = clean(raw.trendGears);
  if (!indicatorNotes.fib && raw.fibCrossPeriod) indicatorNotes.fib = clean(raw.fibCrossPeriod);
  return {
    mode: 'ai',
    summary: clean(raw.summary ?? ''),
    periods,
    statusRows,
    indicatorNotes,
    gears,
    gearNote: indicatorNotes.trend ?? '',
    fibs,
    fibNote: indicatorNotes.fib ?? '',
    resonance: Array.isArray(raw.resonance) ? raw.resonance.map((s: any) => clean(s)).filter(Boolean) : [],
    divergence: Array.isArray(raw.divergence) ? raw.divergence.map((s: any) => clean(s)).filter(Boolean) : [],
    periodRelation: clean(raw.periodRelation ?? args.relation),
    probabilities: mergeProbabilities(raw, args.ruleProbs, tolerance),
    conclusion: clean(raw.conclusion ?? ''),
    usedSource: rotated.source,
    switchedFrom: rotated.failedBefore,
  };
}
