import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  toast,
  useDataset,
  useGuestModeStore,
  useHistory,
  useThemeColors,
} from '@cubelv/sdk';
import { StockChart, type ChartMark, type SubLayerSpec, type SubSeriesSpec } from '../components/StockChart';
import { IndicatorTable } from '../components/IndicatorTable';
import { AiVerdictCard } from '../components/AiVerdictCard';
import { DecisionCard } from '../components/DecisionCard';
import { buildDecision } from '../lib/gate';
import { analyzePeriod, gearOf, latestMargin, nextGear, toBar, TREND_GEARS, type Period, type TrendGear } from '../lib/indicators';
import { updateTechAnalysisConfig } from '../stores/techAnalysisConfigStore';
import { buildRows, periodRelation, ruleProbabilities, stanceOf, type IndicatorKey, type MaKey, type MainKey, type SubKey } from '../lib/interpret';
import { buildGearReadouts, summarizeGears } from '../lib/gears';
import { buildFibBrief } from '../lib/fib';
import { buildChannelBrief } from '../lib/channel';
import { indicatorColor } from '../lib/palette';
import { directionTokens } from '../lib/marketFormat';
import { expectedLastDate, fetchTodayBar, historyOptionsFor, isUS, loadBars, marketClock, mergeTodayBar, resampleBars, supportsMargin, useHourlyBars, useTodayBar, volumeUnit } from '../lib/markets';
import { requestVerdict, type AiVerdict, type PeriodBrief } from '../lib/ai';
import { fmtTickPrice } from '../lib/tickFormat';
import { applySavedOrder, loadLegendOrder, reorderKeys, saveLegendOrder } from '../lib/legendOrder';
import { useLongPressDrag } from '../components/useLongPressDrag';

const MAIN_KEYS: MainKey[] = ['kd', 'rsi', 'macd', 'bias'];
const MA_KEYS: MaKey[] = ['ma5', 'ma20', 'ma60'];
const SUB_KEYS: SubKey[] = ['volume', 'margin', 'short'];
const NAME: Record<IndicatorKey, string> = { ma5: 'MA5', ma20: 'MA20', ma60: 'MA60', kd: 'KD', rsi: 'RSI', macd: 'MACD', bias: '乖離率', trend: '趨勢線', fib: '斐波那契回檔', channel: '統計通道', boll: '布林通道', support: '支撐壓力', volume: '成交量', margin: '融資', short: '融券' };
const PERIOD_LABEL: Record<Period, string> = { day: '日線', week: '週線', month: '月線' };

const isSub = (key: IndicatorKey): key is SubKey => (SUB_KEYS as string[]).includes(key);

/** 從設定讀開關清單：空字串代表「全部關掉」，'none' 是儲存時的空值標記。 */
function parseKeys<T extends string>(value: unknown, allowed: readonly T[], fallback: T[]): T[] {
  if (value === undefined || value === null) return fallback;
  const text = String(value);
  if (text === 'none') return [];
  const list = text.split(',').map(item => item.trim()).filter((item): item is T => (allowed as readonly string[]).includes(item));
  return list;
}

const joinKeys = (keys: string[]): string => (keys.length ? keys.join(',') : 'none');

function compactDate(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

const fmtInt = (value: number | null | undefined): string => (value === null || value === undefined || !Number.isFinite(value) ? '—' : Math.round(value).toLocaleString('zh-TW'));
const fmt1 = (value: number | null | undefined): string => (value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(1));
const fmt2 = (value: number | null | undefined): string => (value === null || value === undefined || !Number.isFinite(value) ? '—' : value.toFixed(2));
const mdOf = (ymd: string): string => (ymd && ymd.length === 8 ? `${Number(ymd.slice(4, 6))}/${Number(ymd.slice(6, 8))}` : '');

interface Props {
  stock: { market: string; symbol: string; name: string };
  config: any;
  /** 點圖上的股號開換股清單 */
  onPickStock: () => void;
}

function useIsWide(): boolean {
  const [wide, setWide] = useState<boolean>(() => (typeof window === 'undefined' ? true : window.innerWidth >= 900));
  useEffect(() => {
    const query = window.matchMedia('(min-width: 900px)');
    const update = () => setWide(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

export function AnalysisPane({ stock, config, onPickStock }: Props) {
  const colors = useThemeColors();
  const wide = useIsWide();
  const isGuest = useGuestModeStore(state => state.isGuestMode);
  const [period, setPeriod] = useState<Period>('day');
  const [mainKeys, setMainKeys] = useState<MainKey[]>(() => parseKeys(config?.mainKeys, MAIN_KEYS, []));
  const [maKeys, setMaKeys] = useState<MaKey[]>(() => parseKeys(config?.maKeys, MA_KEYS, ['ma5', 'ma20']));
  const [subKeys, setSubKeys] = useState<SubKey[]>(() => parseKeys(config?.subKeys, SUB_KEYS, ['volume']));
  const [showTrend, setShowTrend] = useState(config?.showTrend !== false);
  const [showFib, setShowFib] = useState(config?.showFib !== false);
  const [showChannel, setShowChannel] = useState(config?.showChannel === true);
  const [showBoll, setShowBoll] = useState(config?.showBoll === true);
  const [showSupport, setShowSupport] = useState(config?.showSupport === true);
  const [logScale, setLogScale] = useState(config?.logScale === true);
  const [marginUnit, setMarginUnit] = useState<'lots' | 'amount'>(config?.marginUnit === 'amount' ? 'amount' : 'lots');
  const [verdict, setVerdict] = useState<AiVerdict | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [clockTick, setClockTick] = useState(0);
  const [viewRange, setViewRange] = useState<{ from: number; to: number } | null>(null);
  const prevLenRef = useRef(0);
  // 均線圖例排序：長按標籤左右拖，把常看的線移到左邊，順序存 localStorage
  const [maOrder, setMaOrder] = useState<string[]>(() => loadLegendOrder('tech-analysis:ma-legend-order'));
  const maLegendRef = useRef<HTMLDivElement | null>(null);
  const maDrag = useLongPressDrag((key, clientX) => {
    const labels = maLegendRef.current?.querySelectorAll<HTMLElement>('[data-legend-key]');
    if (!labels?.length) return;
    let target = 0;
    labels.forEach(el => {
      if (el.dataset.legendKey === key) return;
      const rect = el.getBoundingClientRect();
      if (clientX > rect.left + rect.width / 2) target++;
    });
    const keys = applySavedOrder(MA_KEYS.map(k => ({ key: k })), maOrder).map(item => item.key);
    const next = reorderKeys(keys, key, target);
    if (next.join('|') !== keys.join('|')) {
      setMaOrder(next);
      saveLegendOrder('tech-analysis:ma-legend-order', next);
    }
  });
  const reloadedRef = useRef('');

  const visibleBars = Math.max(40, Math.min(300, Number(config?.visibleBars) || 60));
  const periodLabel = PERIOD_LABEL[period];
  const cyclePeriod = () => setPeriod(current => (current === 'day' ? 'week' : current === 'week' ? 'month' : 'day'));

  // 所有線的開關都記在設定裡：關掉哪一條，下次打開還是關的
  useEffect(() => {
    setMarginUnit(config?.marginUnit === 'amount' ? 'amount' : 'lots');
  }, [config?.marginUnit]);

  useEffect(() => {
    setMainKeys(parseKeys(config?.mainKeys, MAIN_KEYS, []));
    setMaKeys(parseKeys(config?.maKeys, MA_KEYS, ['ma5', 'ma20']));
    setSubKeys(parseKeys(config?.subKeys, SUB_KEYS, ['volume']));
    setShowTrend(config?.showTrend !== false);
    setShowFib(config?.showFib !== false);
    setShowChannel(config?.showChannel === true);
    setShowBoll(config?.showBoll === true);
    setShowSupport(config?.showSupport === true);
    setLogScale(config?.logScale === true);
  }, [config?.mainKeys, config?.maKeys, config?.subKeys, config?.showTrend, config?.showFib, config?.showChannel, config?.showBoll, config?.showSupport, config?.logScale]);

  useEffect(() => {
    setVerdict(null);
    setAiError('');
    setViewRange(null);
    prevLenRef.current = 0;
  }, [stock.market, stock.symbol, period]);

  const historyOptions = useMemo(() => historyOptionsFor(stock.market, period), [stock.market, period]);

  const target = useMemo(() => ({ market: stock.market as any, symbol: stock.symbol }), [stock.market, stock.symbol]);
  const history = useHistory(target, historyOptions);

  const marginArgs = useMemo(() => {
    if (!supportsMargin(stock.market)) return null;
    const to = new Date();
    const from = new Date(to.getTime() - 360 * 24 * 3600 * 1000);
    return { market: stock.market, symbols: stock.symbol, from: compactDate(from), to: compactDate(to), limit: 5000 };
  }, [stock.market, stock.symbol]);
  const marginState = useDataset('margin', marginArgs);

  const marginRows = useMemo(() => (marginState.data?.rows ?? []) as Record<string, any>[], [marginState.data]);

  // 歷史 K 線還停在昨天時，另外把今天那根抓回來接上，畫面與判讀才不會少一天
  const historyLastDate = useMemo(() => {
    const raw = history.data?.bars ?? [];
    const last = raw[raw.length - 1];
    return last ? String(last.lastDate ?? last.date ?? '') : '';
  }, [history.data]);
  const todayBar = useTodayBar(stock.market, stock.symbol, historyLastDate);

  const bars = useMemo(() => {
    const raw = (history.data?.bars ?? []).map(toBar);
    const frame = isUS(stock.market) && period !== 'day' ? resampleBars(raw, period as 'week' | 'month') : raw;
    return mergeTodayBar(frame, todayBar, stock.market, period);
  }, [history.data, stock.market, period, todayBar]);

  // 新 K 線進來時：如果原本停在最右邊（最新），可見範圍跟著往右移一根；往舊區間捲動時維持不動
  useEffect(() => {
    const len = bars.length;
    const prev = prevLenRef.current;
    prevLenRef.current = len;
    if (!len) return;
    setViewRange(range => {
      if (!range) return range;
      if (prev > 0 && len !== prev) {
        if (range.to >= prev - 1) {
          const width = range.to - range.from;
          return { from: Math.max(0, len - 1 - width), to: len - 1 };
        }
        return { from: Math.min(range.from, len - 1), to: Math.min(range.to, len - 1) };
      }
      return range;
    });
  }, [bars.length]);


  // trendKey 讓趨勢線記住上一次畫的那條線：資料沒什麼變就不換線，畫面才不會每次重算都跳一條
  const trendKey = `${stock.market}:${stock.symbol}:${period}`;
  const trendGear = gearOf(config?.trendGear);

  const cycleGear = useCallback(() => {
    const next: TrendGear = nextGear(trendGear);
    void updateTechAnalysisConfig({ trendGear: next } as any);
    toast(`趨勢線檔位：${TREND_GEARS[next].name}——${TREND_GEARS[next].note}。檔位只管多快認錯，不會換一條線`);
  }, [trendGear]);

  const toggleLog = useCallback(() => {
    const next = !logScale;
    setLogScale(next);
    void updateTechAnalysisConfig({ logScale: next } as any);
    toast(next ? '價格軸改用對數座標：看的是漲幾 %，不是漲幾元' : '價格軸改回一般座標');
  }, [logScale]);

  const effectiveRange = useMemo(() => {
    const len = bars.length;
    if (!len) return { from: 0, to: 0 };
    const maxIndex = len - 1;
    if (viewRange) {
      const from = Math.max(0, Math.min(maxIndex, viewRange.from));
      const to = Math.max(from, Math.min(maxIndex, viewRange.to));
      return { from, to };
    }
    return { from: Math.max(0, len - Math.max(20, Math.round(visibleBars))), to: maxIndex };
  }, [bars.length, viewRange, visibleBars]);

  const analysis = useMemo(
    () => analyzePeriod(bars, marginRows, period, visibleBars, trendKey, trendGear, effectiveRange),
    [bars, marginRows, period, visibleBars, trendKey, trendGear, effectiveRange],
  );
  const rows = useMemo(() => (bars.length ? buildRows(analysis, { marginUnit, market: stock.market }) : []), [analysis, bars.length, marginUnit, stock.market]);

  // 今日決策：固定用日線定方向（切到週、月線時不顯示），60 分 K 再判斷進場時機
  const hourlyState = useHourlyBars(stock.market, stock.symbol);
  const decision = useMemo(
    () => (period === 'day' && bars.length
      ? buildDecision(analysis, hourlyState.bars, { keepCents: isUS(stock.market), hourlyLoading: hourlyState.loading, market: stock.market })
      : null),
    [period, analysis, bars.length, hourlyState.bars, hourlyState.loading, stock.market],
  );

  // 融資、融券只有台股有，美股就算之前開著也不畫、不列
  const activeSubKeys = useMemo(() => subKeys.filter(key => (key === 'margin' || key === 'short' ? supportsMargin(stock.market) : true)), [subKeys, stock.market]);

  // 智慧更新：每分鐘檢查一次資料時點有沒有換（收盤、跨週、跨月）
  useEffect(() => {
    const timer = window.setInterval(() => setClockTick(value => value + 1), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const expected = useMemo(() => expectedLastDate(stock.market, period), [stock.market, period, clockTick]);
  const syncKey = `${stock.market}:${stock.symbol}:${period}:${expected}`;

  // 跨過資料到齊的時點（例如 14:59 看到 15:01）就自己補抓一次，不用使用者按更新
  useEffect(() => {
    if (!bars.length) return;
    if (config?.syncMark === syncKey) return;
    if (reloadedRef.current === syncKey) return;
    reloadedRef.current = syncKey;
    history.reload();
    marginState.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey, config?.syncMark, bars.length]);

  // 資料到手後把「已經同步到哪個時點」記進設定，下次重開不用再抓同一段
  useEffect(() => {
    if (!history.data || reloadedRef.current !== syncKey) return;
    if (config?.syncMark === syncKey) return;
    void updateTechAnalysisConfig({ syncMark: syncKey } as any);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.data, syncKey, config?.syncMark]);

  const active = useMemo(() => {
    const set = new Set<IndicatorKey>(mainKeys);
    if (showTrend) set.add('trend');
    // 沒有畫得出的波段時，這一列不算「開著」：圖上本來就沒有線
    if (showFib && analysis.fib) set.add('fib');
    if (showChannel && analysis.channel) set.add('channel');
    if (showBoll && analysis.boll.midNow !== null) set.add('boll');
    if (showSupport && analysis.supportResistance) set.add('support');
    for (const key of maKeys) set.add(key);
    for (const key of activeSubKeys) set.add(key);
    return set;
  }, [mainKeys, maKeys, showTrend, showFib, showChannel, showBoll, showSupport, analysis.fib, analysis.channel, analysis.boll, analysis.supportResistance, activeSubKeys]);

  const toggle = (key: IndicatorKey) => {
    if (key === 'trend') {
      const next = !showTrend;
      setShowTrend(next);
      void updateTechAnalysisConfig({ showTrend: next } as any);
      return;
    }
    if (key === 'fib') {
      if (!analysis.fib) {
        toast('這一段沒有夠大的明確波段，沒有錨點就畫不出費波');
        return;
      }
      const next = !showFib;
      setShowFib(next);
      void updateTechAnalysisConfig({ showFib: next } as any);
      return;
    }
    if (key === 'boll') {
      if (analysis.boll.midNow === null) {
        toast('K 線少於 20 根，做不出布林通道');
        return;
      }
      const next = !showBoll;
      setShowBoll(next);
      void updateTechAnalysisConfig({ showBoll: next } as any);
      return;
    }
    if (key === 'support') {
      if (!analysis.supportResistance || (!analysis.supportResistance.supports.length && !analysis.supportResistance.resistances.length)) {
        toast('畫面這段沒有可標記的前高前低，換個區間或把畫面拉遠一點');
        return;
      }
      const next = !showSupport;
      setShowSupport(next);
      void updateTechAnalysisConfig({ showSupport: next } as any);
      return;
    }
    if (key === 'channel') {
      if (!analysis.channel) {
        toast('K 線少於 20 根，做不出統計通道');
        return;
      }
      const next = !showChannel;
      setShowChannel(next);
      void updateTechAnalysisConfig({ showChannel: next } as any);
      return;
    }
    if (key === 'ma5' || key === 'ma20' || key === 'ma60') {
      const next = maKeys.includes(key) ? maKeys.filter(item => item !== key) : [...maKeys, key];
      setMaKeys(next);
      void updateTechAnalysisConfig({ maKeys: joinKeys(next) } as any);
      return;
    }
    if (isSub(key)) {
      if (subKeys.includes(key)) {
        if (subKeys.length <= 1) {
          toast('副指標至少要留一個');
          return;
        }
        const next = subKeys.filter(item => item !== key);
        setSubKeys(next);
        void updateTechAnalysisConfig({ subKeys: joinKeys(next) } as any);
      } else {
        const next = [...subKeys, key];
        setSubKeys(next);
        void updateTechAnalysisConfig({ subKeys: joinKeys(next) } as any);
      }
      return;
    }
    if (mainKeys.includes(key)) {
      const next = mainKeys.filter(item => item !== key);
      setMainKeys(next);
      void updateTechAnalysisConfig({ mainKeys: joinKeys(next) } as any);
      return;
    }
    if (mainKeys.length >= 2) {
      const dropped = mainKeys[0];
      const next = [mainKeys[1], key];
      setMainKeys(next);
      void updateTechAnalysisConfig({ mainKeys: joinKeys(next) } as any);
      toast(`主指標最多同時 2 個，已自動關閉「${NAME[dropped]}」`);
      return;
    }
    const next = [...mainKeys, key];
    setMainKeys(next);
    void updateTechAnalysisConfig({ mainKeys: joinKeys(next) } as any);
  };

  const lastIndex = analysis.lastIndex;

  const subLayers = useMemo<SubLayerSpec[]>(() => {
    const layers: SubLayerSpec[] = [];
    // 台股紅漲綠跌、美股綠漲紅跌，多看幾個市場的人也認得出哪根是漲的
    const dir = directionTokens(stock.market);
    const upColor = colors.chart[dir.up];
    const downColor = colors.chart[dir.down];
    for (const key of mainKeys) {
      const color = indicatorColor(key, colors);
      if (key === 'kd') {
        const k = analysis.kd.k[lastIndex];
        const d = analysis.kd.d[lastIndex];
        const dColor = colors.chart.lavenderPurple;
        layers.push({
          key: 'kd',
          labelColor: color,
          parts: [
            { text: 'KD  ', color },
            { text: `K ${fmt1(k)}`, color },
            { text: ' · ' },
            { text: `D ${fmt1(d)}`, color: dColor },
          ],
          series: [
            { values: analysis.kd.k, color },
            { values: analysis.kd.d, color: dColor },
          ],
          guides: [20, 80],
        });
      } else if (key === 'rsi') {
        layers.push({
          key: 'rsi',
          label: `RSI  ${fmt1(analysis.rsi[lastIndex])}`,
          labelColor: color,
          series: [{ values: analysis.rsi, color }],
          guides: [30, 70],
        });
      } else if (key === 'macd') {
        const dif = analysis.macd.dif[lastIndex];
        const dea = analysis.macd.dea[lastIndex];
        const deaColor = colors.chart.tangerineOrange;
        layers.push({
          key: 'macd',
          labelColor: color,
          parts: [
            { text: 'MACD  ', color },
            { text: `DIF ${fmt2(dif)}`, color },
            { text: ' · ' },
            { text: `DEA ${fmt2(dea)}`, color: deaColor },
          ],
          series: [
            { values: analysis.macd.dif, color },
            { values: analysis.macd.dea, color: colors.chart.tangerineOrange },
            {
              values: analysis.macd.hist,
              color,
              kind: 'histogram',
              // 紅柱＝多方動能、綠柱＝空方動能，跟 K 棒同一個紅綠
              colors: analysis.macd.hist.map(value => (value === null ? null : value >= 0 ? upColor : downColor)),
            },
          ],
        });
      } else if (key === 'bias') {
        const bias = analysis.bias[lastIndex];
        layers.push({
          key: 'bias',
          label: `乖離  ${bias === null || bias === undefined ? '—' : `${bias.toFixed(2)}%`}`,
          labelColor: color,
          series: [{ values: analysis.bias, color }],
          guides: [0],
        });
      }
    }

    // 成交量、融資、融券畫在「同一根柱子上」：成交量在最底（照漲跌紅綠），
    // 融資、融券往上疊成不同顏色的段，三種顏色不會混在一起。
    if (activeSubKeys.includes('volume') || activeSubKeys.includes('margin') || activeSubKeys.includes('short')) {
      const parts: SubSeriesSpec[] = [];
      const labelParts: { text: string; color?: string }[] = [];
      const pushText = (text: string, color?: string) => {
        if (labelParts.length) labelParts.push({ text: ' · ' });
        labelParts.push({ text, color });
      };

      // 一根柱的總高度是 100，有選到的指標照比例分（只剩一個時就佔滿整根）
      const selected = SUB_KEYS.filter(key => activeSubKeys.includes(key));
      const shareOf: Record<SubKey, number> = { volume: 0.7, margin: 0.2, short: 0.1 };
      const shareTotal = selected.reduce((sum, key) => sum + shareOf[key], 0);
      const share = (key: SubKey) => (shareOf[key] / shareTotal) * 100;

      // 抓回來的是 320 根、畫面上只顯示其中一段：量與資券照「畫面上這段」的高低去排，
      // 不然很久以前那根天量會把現在每一根都壓成短短一截
      const windowStart = Math.max(0, analysis.bars.length - visibleBars);

      if (activeSubKeys.includes('volume')) {
        const volumes = analysis.bars.map(bar => bar.volume);
        const peak = volumes.slice(windowStart).reduce<number>((max, value) => (Number.isFinite(value) && value > max ? value : max), 1);
        parts.push({
          values: volumes.map(value => (Number.isFinite(value) ? Math.max(2, (value / peak) * 100) * (share('volume') / 100) : null)),
          color: indicatorColor('volume', colors),
          colors: analysis.bars.map(bar => (bar.close >= (bar.open || bar.close) ? upColor : downColor)),
        });
        pushText(`成交量 ${fmtInt(analysis.bars[lastIndex]?.volume)} ${volumeUnit(stock.market)}`, indicatorColor('volume', colors));
      }

      const latest = latestMargin(analysis, lastIndex);
      const unit = (value: number | null) => (value === null ? '—' : marginUnit === 'amount'
        ? `${((value * (analysis.bars[lastIndex]?.close ?? 0) * 1000) / 100000000).toFixed(2)} 億`
        : `${fmtInt(value)} 張`);
      // 融資、融券餘額量級差很多，各自照這段的高低排 0～100，最低的那天也留一小截才看得出趨勢
      const windowed = (values: (number | null)[]) => {
        const shown = values.slice(windowStart).filter((value): value is number => value !== null && Number.isFinite(value));
        const min = shown.length ? Math.min(...shown) : 0;
        const max = shown.length ? Math.max(...shown) : 0;
        return values.map(value => (value === null || !Number.isFinite(value) ? null : max === min ? 50 : ((value - min) / (max - min)) * 100));
      };
      const spread = (values: (number | null)[], key: SubKey) => windowed(values)
        .map(value => (value === null ? null : (0.06 + (value / 100) * 0.94) * share(key)));
      if (activeSubKeys.includes('margin')) {
        parts.push({
          values: spread(analysis.margin.map(item => item.balance), 'margin'),
          color: indicatorColor('margin', colors),
        });
        pushText(`融資 ${unit(latest?.point.balance ?? null)}`, indicatorColor('margin', colors));
      }
      if (activeSubKeys.includes('short')) {
        parts.push({
          values: spread(analysis.margin.map(item => item.short), 'short'),
          color: indicatorColor('short', colors),
        });
        pushText(`融券 ${unit(latest?.point.short ?? null)}`, indicatorColor('short', colors));
      }

      layers.push({
        key: 'volume',
        parts: labelParts,
        labelColor: indicatorColor('volume', colors),
        stacked: true,
        weight: parts.length > 1 ? 2 : 1,
        series: parts,
      });
    }

    return layers;
  }, [mainKeys, activeSubKeys, analysis, colors, marginUnit, lastIndex, visibleBars, stock.market]);

  // 主圖上的均線：只畫使用者開著的那幾條
  const orderedMaKeys = applySavedOrder(MA_KEYS.map(key => ({ key })), maOrder).map(item => item.key as MaKey);
  const maLines = useMemo(() => orderedMaKeys.filter(key => maKeys.includes(key)).map(key => ({
    key,
    color: indicatorColor(key, colors),
    values: key === 'ma5' ? analysis.ma5 : key === 'ma20' ? analysis.ma20 : analysis.ma60,
  })), [maKeys, analysis, colors, maOrder]);

  const maLegend = orderedMaKeys.filter(key => maKeys.includes(key)).map(key => {
    const values = key === 'ma5' ? analysis.ma5 : key === 'ma20' ? analysis.ma20 : analysis.ma60;
    const value = values[lastIndex];
    return { key, color: indicatorColor(key, colors), value };
  });

  // 圖上的記號：只標被碰到的點與確認破線那一根；線的兩端就是錨點，不再放大圓點
  const marks = useMemo<ChartMark[]>(() => {
    const tr = analysis.trend;
    if (!showTrend || !tr.upper || !tr.lower) return [];
    const out: ChartMark[] = [];
    const main = tr.primary === 'upper' ? tr.upper : tr.primary === 'lower' ? tr.lower : null;
    if (main) {
      const above = tr.structure === 'down';
      for (const point of tr.touchPts) {
        if (point.index === main.a.index || point.index === main.b.index) continue;
        out.push({ index: point.index, kind: 'touch', above, color: colors.mutedForeground });
      }
    }
    if (tr.breakBar !== null) out.push({ index: tr.breakBar, kind: 'break', above: tr.structure === 'up', color: colors.chart.cherryRed });
    return out;
  }, [analysis.trend, showTrend, colors]);

  const runAi = async () => {
    if (aiLoading) return;
    setAiLoading(true);
    setAiError('');
    try {
      const periods: Period[] = ['day', 'week', 'month'];
      const briefs: PeriodBrief[] = [];
      // 三個週期共用同一根「今天」，不重複抓分 K
      const today = todayBar ?? await fetchTodayBar(stock.market, stock.symbol, marketClock(stock.market).ymd).catch(() => null);
      for (const p of periods) {
        const pBars = p === period ? bars : await loadBars(stock.market, stock.symbol, p, today);
        const pFrom = Math.max(0, pBars.length - Math.max(20, Math.round(visibleBars)));
        const pAnalysis = analyzePeriod(pBars, marginRows, p, visibleBars, `${stock.market}:${stock.symbol}:${p}`, trendGear, { from: pFrom, to: Math.max(0, pBars.length - 1) });
        const pRows = buildRows(pAnalysis, { marginUnit, market: stock.market });
        const last = pAnalysis.bars[pAnalysis.lastIndex];
        const prev = pAnalysis.bars[pAnalysis.lastIndex - 1];
        // 趨勢線四檔：同一條線、不同認錯速度，AI 才看得到哪一檔已經認破
        const gears = buildGearReadouts(pBars, visibleBars, `${stock.market}:${stock.symbol}:${p}`, trendGear, pAnalysis.trend.outlook.atr, last?.close, p, stock.market);
        // 費波：錨點、價位、破線尺與共振點都跟判讀表同一個來源
        const fibBrief = buildFibBrief(pAnalysis, TREND_GEARS[trendGear], stock.market);
        briefs.push({
          period: p,
          score: pAnalysis.score,
          stance: stanceOf(pAnalysis.score),
          rows: pRows,
          divergences: pAnalysis.divergences.map(divergence => `${NAME[divergence.indicator]}${divergence.type === 'top' ? '頂背離（價格創高、指標沒跟上）' : '底背離（價格破低、指標沒跟上）'}`),
          trendState: pAnalysis.trend.fallback
            ? `${pAnalysis.trend.structure === 'up' ? '上升' : '下降'}（這一段畫不出趨勢線）`
            : pAnalysis.trend.structure === 'up' ? '上升' : pAnalysis.trend.structure === 'down' ? '下降' : '盤整',
          trendPosition: pAnalysis.trend.position,
          gears,
          gearSummary: summarizeGears(gears, stock.market),
          fib: fibBrief,
          channel: buildChannelBrief(pAnalysis, stock.market),
          last: { date: last?.date ?? '', close: last?.close ?? 0, changePct: last && prev ? ((last.close - prev.close) / prev.close) * 100 : null },
        });
      }
      const aggregate = Math.round(briefs[0].score * 0.4 + briefs[1].score * 0.35 + briefs[2].score * 0.25);
      const relation = periodRelation(briefs.map(brief => brief.stance));
      const ruleProbs = ruleProbabilities(aggregate);
      const source = ['agnes', 'groq', 'cohere', 'nvidia'].includes(config?.aiSource) ? config.aiSource : 'agnes';
      const result = await requestVerdict({
        source,
        keys: { agnesKey: config?.agnesKey || '', groqKey: config?.groqKey || '', cohereKey: config?.cohereKey || '', nvidiaKey: config?.nvidiaKey || '' },
        stock,
        briefs,
        ruleProbs,
        relation,
      });
      setVerdict(result);
      if (result.usedSource && result.usedSource !== source) {
        void updateTechAnalysisConfig({ aiSource: result.usedSource } as any);
        toast(`原 AI 失敗，已自動切換到 ${result.usedSource} 完成判讀`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setAiError(message);
      toast.error(message);
    } finally {
      setAiLoading(false);
    }
  };

  const loading = history.loading && !history.data;
  const error = history.error || marginState.error;
  // 統計通道跟趨勢通道不要同時畫：統計通道開著時，趨勢線只留主線
  const trendUpper = showTrend ? (showChannel && analysis.trend.primary === 'lower' ? null : analysis.trend.upper) : null;
  const trendLower = showTrend ? (showChannel && analysis.trend.primary === 'upper' ? null : analysis.trend.lower) : null;

  const lastBar = bars[bars.length - 1];
  const isLive = !!lastBar?.live;
  // 週 K、月 K 的日期是那一週／那個月的第一天，資料真正到哪一天記在 lastDate
  const lastBarYmd = lastBar ? lastBar.lastDate ?? lastBar.date : '';
  const lastBarDateText = mdOf(lastBarYmd);
  const marginLatestDate = latestMargin(analysis, lastIndex)?.point.date ?? '';
  const waitingFor = !isLive && lastBarYmd && lastBarYmd < expected ? mdOf(expected) : '';
  const aiDisabled = ['agnesKey', 'groqKey', 'cohereKey', 'nvidiaKey'].some(k => String(config?.[k] || '').trim()) ? '' : '尚未填入金鑰：請到右上角設定填入任一家 AI 金鑰；規則判讀照常顯示。';

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 上半部固定：週期列、主圖與副圖（16:9）；不隨下面的判讀表捲動 */}
      <div className="shrink-0 bg-[var(--background)] p-[5px]">
        {/* 今日決策放最上面：先看結論再看圖；三閘門細節收在卡片裡點開 */}
        {!loading && decision && <div className="mb-[5px]"><DecisionCard decision={decision} /></div>}
        {error && <div className="mx-1 rounded-md border border-[var(--destructive)]/40 px-3 py-2 text-sm text-[var(--destructive)]">{error}</div>}
        {loading && <div className="mx-1 rounded-md border border-[var(--border)] px-3 py-6 text-center text-sm text-[var(--muted-foreground)]">讀取 K 線中…</div>}

        {!loading && bars.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)] p-[5px]">
            <div className="relative">
              <StockChart
                bars={bars}
                upperLine={trendUpper}
                lowerLine={trendLower}
                fib={showFib ? analysis.fib : null}
                channel={showChannel ? analysis.channel : null}
                boll={showBoll ? analysis.boll : null}
                supportResistance={showSupport ? analysis.supportResistance : null}
                viewRange={effectiveRange}
                viewKey={`${stock.market}:${stock.symbol}:${period}`}
                onVisibleRangeChange={setViewRange}
                logScale={logScale}
                mas={maLines}
                layers={subLayers}
                visibleBars={visibleBars}
                colors={colors}
                maxHeight={wide ? 380 : 0}
                trendGear={showTrend ? trendGear : null}
                onCycleGear={showTrend ? cycleGear : undefined}
                periodLabel={periodLabel}
                onCyclePeriod={cyclePeriod}
                onToggleLog={toggleLog}
                primaryLine={showTrend ? analysis.trend.primary : null}
                marks={marks}
                upIsRed={!isUS(stock.market)}
                market={stock.market}
              />
              {/* 股號直接畫在圖左上，點一下開換股 */}
              <button
                type="button"
                onClick={onPickStock}
                title="換股"
                className="absolute left-1.5 top-1.5 z-20 flex max-w-[85%] items-baseline rounded-md bg-[var(--background)] px-1.5 py-0.5 text-left"
              >
                <span className="truncate text-xs font-semibold text-[var(--foreground)]">{stock.symbol}</span>
              </button>
              {/* 均線數值直接寫在圖上，顏色跟那條線一樣 */}
              {!!maLegend.length && (
                <div ref={maLegendRef} className="absolute left-1.5 top-[26px] z-20 flex flex-wrap items-baseline gap-x-2 rounded px-1 py-0.5 text-[10px] leading-none">
                  {maLegend.map(item => (
                    <span
                      key={item.key}
                      data-legend-key={item.key}
                      title="長按拖曳排序：把常看的移到左邊"
                      {...maDrag.handlers(item.key)}
                      className={`touch-none select-none rounded bg-[var(--background)] px-0.5 font-mono tabular-nums ${maDrag.draggingKey === item.key ? 'cursor-grabbing opacity-70 ring-1 ring-[var(--foreground)]' : 'cursor-grab'}`}
                      style={{ color: item.color }}
                    >
                      {item.key.toUpperCase()} {fmtTickPrice(stock.market, item.value)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 下半部才捲動：指標判讀、資料時間、AI 綜合判定 */}
      <div className="min-h-0 flex-1 space-y-[5px] overflow-y-auto p-[5px]">

        {!loading && bars.length > 0 && (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--card)]">
            <IndicatorTable rows={rows} active={active} colors={colors} onToggle={toggle} upIsRed={!isUS(stock.market)} />
          </div>
        )}

        {/* 只留一行資料時間：開啟插件就是最新，不再放更新按鈕 */}
        {!loading && bars.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-2 px-[5px] text-[11px] text-[var(--muted-foreground)]">
            <span>資料到 {lastBarDateText}{isLive ? '・盤中未收盤' : ' 收盤'}</span>
            {supportsMargin(stock.market) && marginLatestDate && <span>· 資券到 {mdOf(marginLatestDate)}</span>}
            {waitingFor && <span>· 等資料商補上 {waitingFor}，到齊後自動更新</span>}
          </div>
        )}
        {aiDisabled && <p className="px-[5px] text-xs text-[var(--muted-foreground)]">{aiDisabled}</p>}

        <AiVerdictCard verdict={verdict} loading={aiLoading} error={aiError} onRun={runAi} disabledReason={aiDisabled} market={stock.market} />
      </div>
    </div>
  );
}
