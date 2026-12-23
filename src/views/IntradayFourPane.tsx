import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle, marketData, toast, useQuotes, useThemeColors, useWatchlist, useWatchlistGroups } from '@cubelv/sdk';
import { ALL_FOUR_LINES, DEFAULT_LINE_VISIBILITY, FourLineChart, type FourLineKey, type FourLineVisibility } from '../components/FourLineChart';
import type { Bar } from '../lib/indicators';
import { applyQuoteToBars, buildFourLineAdvice, buildFourLineSnapshot, computeFourLines, fetchIntradayBars, fourLinePlainNote, INTRADAY_LABEL, intradayPeriodOf, plainSignalText, shortSignalText, type FourLineSnapshot, type FourLines, type IntradayPeriod, type LiveQuoteLite } from '../lib/intraday';
import { isUS, marketLabel, marketOpen, PICKABLE_MARKETS } from '../lib/markets';
import { updateTechAnalysisConfig } from '../stores/techAnalysisConfigStore';
import { fmtTickPrice } from '../lib/tickFormat';
import { DayTradeCheckCard } from '../components/DayTradeCheckCard';
import { PositionBox } from '../components/PositionBox';
import { DayTradeScanPane } from '../components/DayTradeScanPane';
import { dayTradePlainNote, dayTradeShortText, evaluateCandidate, evaluatePosition, parseDayTradeThresholds, parsePositions, serializePositions, type DayTradeCheck, type DayTradePosition, type DayTradeThresholds } from '../lib/daytradeCandidate';
import { loadDayTradeMarks, taipeiNow } from '../data/daytradePool';

interface Stock { market: string; symbol: string; name: string }

interface RowData {
  loading: boolean;
  bars: Bar[];
  lines: FourLines | null;
  snapshot: FourLineSnapshot | null;
  updatedAt: number;
}

interface QuoteView extends LiveQuoteLite {
  changePercent: number | null;
  sequence: number;
  open: number | null;
  high: number | null;
  low: number | null;
  averagePrice: number | null;
  yesterdayVolume: number | null;
  outerVolume: number | null;
  innerVolume: number | null;
  sidesDate: string | null;
  bid1: number | null;
  ask1: number | null;
  amount: number | null;
}

interface DayTradeAlert {
  id: string;
  time: string;
  market: string;
  side: 'long' | 'short' | 'position';
  text: string;
}

const decimalNumber = (value: any): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value.unscaled === 'number') {
    if (value.scale === null || value.scale === undefined) return value.unscaled;
    return value.unscaled / Math.pow(10, Number(value.scale));
  }
  return null;
};

const toQuoteView = (raw: any): QuoteView | null => {
  if (!raw) return null;
  const price = typeof raw.price === 'number' ? raw.price : decimalNumber(raw.lastPrice);
  const changePercent = typeof raw.changePercent === 'number' ? raw.changePercent : typeof raw.changeRate === 'number' ? raw.changeRate : null;
  const totalVolume = typeof raw.totalVolume === 'number' && Number.isFinite(raw.totalVolume) ? raw.totalVolume : null;
  const open = decimalNumber(raw.openPrice);
  const high = decimalNumber(raw.highPrice);
  const low = decimalNumber(raw.lowPrice);
  const averagePrice = decimalNumber(raw.averagePrice);
  return {
    price: price !== null && Number.isFinite(price) ? price : null,
    changePercent,
    totalVolume,
    tradeDate: raw.tradeDate ? String(raw.tradeDate) : null,
    receivedAt: raw.receivedAt ? String(raw.receivedAt) : null,
    sequence: typeof raw.sequence === 'number' ? raw.sequence : 0,
    open,
    high,
    low,
    averagePrice,
    yesterdayVolume: typeof raw.yesterdayVolume === 'number' && Number.isFinite(raw.yesterdayVolume) ? raw.yesterdayVolume : null,
    outerVolume: typeof raw.sides?.outerVolume === 'number' ? raw.sides.outerVolume : null,
    innerVolume: typeof raw.sides?.innerVolume === 'number' ? raw.sides.innerVolume : null,
    sidesDate: raw.sides?.date ? String(raw.sides.date) : null,
    bid1: decimalNumber(raw.bid1),
    ask1: decimalNumber(raw.ask1),
    amount: typeof raw.amount === 'number' && Number.isFinite(raw.amount) ? raw.amount : null,
  };
};

const keyOfStock = (stock: Stock): string => `${stock.market}:${stock.symbol}`;
const quoteKeyOfStock = (stock: Stock): string => `${stock.market}:${stock.symbol}`.toUpperCase();

interface Props {
  config: any;
  addOpen: boolean;
  onAddOpenChange: (open: boolean) => void;
}

const INTERVALS: IntradayPeriod[] = ['1m', '5m', '15m'];

function parseCustom(value: unknown): Stock[] {
  try {
    const parsed = JSON.parse(String(value || '[]'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item: any) => item && typeof item.market === 'string' && typeof item.symbol === 'string')
      .map((item: any) => ({ market: String(item.market), symbol: String(item.symbol), name: String(item.name || item.symbol) }));
  } catch {
    return [];
  }
}

function parseLineVisibility(raw: unknown): FourLineVisibility {
  const text = String(raw ?? '').trim();
  if (!text) return { ...DEFAULT_LINE_VISIBILITY };
  if (text === 'none') return { vwap: false, fast: false, slow: false, volumePrice: false, open: false, dayHL: false };
  const set = new Set(text.split(',').map(key => key.trim()));
  return {
    vwap: set.has('vwap'),
    fast: set.has('fast'),
    slow: set.has('slow'),
    volumePrice: set.has('volumePrice'),
    open: set.has('open'),
    dayHL: set.has('dayHL'),
  };
}

const fmtPrice = (value: number | null | undefined, market: string): string => fmtTickPrice(market, value);

const clockText = (ms: number, withSeconds = false): string => {
  if (!ms) return '';
  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    hour: '2-digit',
    minute: '2-digit',
    ...(withSeconds ? { second: '2-digit' as const } : {}),
    hour12: false,
  }).format(new Date(ms));
};


/** 盯盤清單的當沖檢核：與候選池同一套引擎；均價用四線 VWAP、昨日量用分 K 前一交易日。 */
function candidateCheck(
  stock: Stock,
  data: RowData | undefined,
  quote: QuoteView | undefined,
  thresholds: DayTradeThresholds,
  marks: Map<string, string>,
): DayTradeCheck | null {
  if (!data?.bars.length || !data.lines) return null;
  if (stock.market !== 'TWSE' && stock.market !== 'TPEX') {
    const idle = evaluateCandidate({ price: null }, { elapsedMinutes: 270, thresholds });
    return { ...idle, reason: '當沖候選只支援台股' };
  }
  const bars = data.bars;
  const today = bars[bars.length - 1].date;
  const prevDates = [...new Set(bars.map(bar => bar.date).filter(date => date < today))];
  const yesterdayVolume = prevDates.length
    ? bars.filter(bar => bar.date === prevDates[prevDates.length - 1]).reduce((sum, bar) => sum + bar.volume, 0) || null
    : null;
  const now = taipeiNow();
  const elapsed = now.ymd === today ? Math.min(270, Math.max(1, now.minutes - 540)) : 270;
  const vwap = data.lines.vwap[bars.length - 1];
  return evaluateCandidate({
    price: quote?.price ?? bars[bars.length - 1].close,
    open: quote?.open ?? bars.find(bar => bar.date === today)?.open ?? null,
    high: quote?.high ?? Math.max(...bars.filter(bar => bar.date === today).map(bar => bar.high)),
    low: quote?.low ?? Math.min(...bars.filter(bar => bar.date === today).map(bar => bar.low)),
    averagePrice: quote?.averagePrice ?? vwap ?? null,
    totalVolume: quote?.totalVolume ?? bars.filter(bar => bar.date === today).reduce((sum, bar) => sum + bar.volume, 0),
    yesterdayVolume: quote?.yesterdayVolume ?? yesterdayVolume,
    outerVolume: quote?.outerVolume ?? null,
    innerVolume: quote?.innerVolume ?? null,
    sidesDate: quote?.sidesDate ?? null,
    tradeDate: quote?.tradeDate ?? today,
    changeRate: quote?.changePercent ?? null,
    amount: quote?.amount ?? null,
    amountEstimated: true,
    dayTradeMark: marks.get(`${stock.market}:${stock.symbol}`) ?? null,
    bid1: quote?.bid1 ?? null,
    ask1: quote?.ask1 ?? null,
  }, { elapsedMinutes: elapsed, marketLongOk: null, thresholds });
}

export function IntradayFourPane({ config, addOpen, onAddOpenChange }: Props) {
  const colors = useThemeColors();
  const { groups, loading: groupsLoading, error: groupsError } = useWatchlistGroups();
  const [groupId, setGroupId] = useState('');
  const [interval, setIntervalState] = useState<IntradayPeriod>(() => intradayPeriodOf(config?.intradayInterval));
  const [customStocks, setCustomStocks] = useState<Stock[]>(() => parseCustom(config?.intradayWatch));
  const [visibleLines, setVisibleLines] = useState<FourLineVisibility>(() => parseLineVisibility(config?.intradayLines));
  const [viewMode, setViewMode] = useState<'watch' | 'scan'>('watch');
  const [positions, setPositions] = useState<DayTradePosition[]>(() => parsePositions(config?.intradayPositions));
  const thresholds = useMemo(() => parseDayTradeThresholds(config?.intradayDayTrade), [config?.intradayDayTrade]);
  const [dayTradeMarks, setDayTradeMarks] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    let cancelled = false;
    loadDayTradeMarks().then(marks => { if (!cancelled) setDayTradeMarks(marks); }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const [alerts, setAlerts] = useState<DayTradeAlert[]>([]);
  const prevStatusRef = useRef<Record<string, string>>({});
  const prevWarnRef = useRef<Record<string, string>>({});
  const [selectedKey, setSelectedKey] = useState('');
  const [switchOpen, setSwitchOpen] = useState(false);
  const [signalsOpen, setSignalsOpen] = useState(false);
  const [dataMap, setDataMap] = useState<Record<string, RowData>>({});
  const [fallbackQuotes, setFallbackQuotes] = useState<Record<string, any>>({});
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Stock[]>([]);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    if (groups.length && !groups.some(group => group.id === groupId)) setGroupId(groups[0].id);
  }, [groups, groupId]);

  useEffect(() => {
    setIntervalState(intradayPeriodOf(config?.intradayInterval));
    setCustomStocks(parseCustom(config?.intradayWatch));
    setVisibleLines(parseLineVisibility(config?.intradayLines));
  }, [config?.intradayInterval, config?.intradayWatch, config?.intradayLines]);

  useEffect(() => {
    setPositions(parsePositions(config?.intradayPositions));
  }, [config?.intradayPositions]);

  const watchState = useWatchlist(groupId || undefined);
  const platformStocks = useMemo(
    () => (watchState.watchlist as unknown as Stock[]).filter(stock => PICKABLE_MARKETS.includes(stock.market)),
    [watchState.watchlist],
  );

  const customKeys = useMemo(() => new Set(customStocks.map(s => `${s.market}:${s.symbol}`)), [customStocks]);
  const platformKeys = useMemo(() => new Set(platformStocks.map(s => `${s.market}:${s.symbol}`)), [platformStocks]);
  const allStocks = useMemo(() => {
    const map = new Map<string, Stock>();
    for (const s of platformStocks) map.set(`${s.market}:${s.symbol}`, s);
    for (const s of customStocks) if (!map.has(`${s.market}:${s.symbol}`)) map.set(`${s.market}:${s.symbol}`, s);
    return [...map.values()];
  }, [platformStocks, customStocks]);
  const stocksKey = allStocks.map(s => `${s.market}:${s.symbol}`).join(',');

  useEffect(() => {
    if (selectedKey && allStocks.some(s => `${s.market}:${s.symbol}` === selectedKey)) return;
    setSelectedKey(allStocks[0] ? `${allStocks[0].market}:${allStocks[0].symbol}` : '');
  }, [allStocks, selectedKey]);

  // 即時報價：台股走交易所 MIS、美股走 Yahoo，每 5 秒更新（收盤時 30 秒）
  const quoteTargets = useMemo(() => allStocks.map(stock => ({ market: stock.market, symbol: stock.symbol })), [allStocks]);
  const quotesState = useQuotes(quoteTargets);

  const quoteViews = useMemo(() => {
    const out: Record<string, QuoteView> = {};
    for (const [rawKey, raw] of Object.entries(quotesState.byKey || {})) {
      const view = toQuoteView(raw);
      if (view) out[rawKey.toUpperCase()] = view;
    }
    for (const [rawKey, raw] of Object.entries(fallbackQuotes || {})) {
      const key = rawKey.toUpperCase();
      if (out[key]) continue;
      const view = toQuoteView(raw);
      if (view) out[key] = view;
    }
    return out;
  }, [quotesState.byKey, fallbackQuotes]);
  const quoteRef = useRef<Record<string, QuoteView>>({});
  quoteRef.current = quoteViews;
  const intervalRef = useRef(interval);
  intervalRef.current = interval;
  const loadGenRef = useRef(0);
  const lastQuoteSigRef = useRef<Record<string, string>>({});

  // 串流斷線時退回每 3 秒抓一次多檔報價
  useEffect(() => {
    const errors = quotesState.errors || {};
    const anyError = allStocks.some(stock => errors[quoteKeyOfStock(stock)]);
    if (!anyError || !allStocks.length) return;
    let cancelled = false;
    const poll = async () => {
      const byMarket = new Map<string, string[]>();
      for (const stock of allStocks) {
        if (!errors[quoteKeyOfStock(stock)]) continue;
        const list = byMarket.get(stock.market) ?? [];
        list.push(stock.symbol);
        byMarket.set(stock.market, list);
      }
      const next: Record<string, any> = {};
      for (const [market, symbols] of byMarket) {
        try {
          const list = await marketData.quotes(market as any, symbols);
          for (const raw of list) next[`${market}:${(raw as any).symbol}`] = raw;
        } catch { /* 下一輪再試 */ }
      }
      if (!cancelled && Object.keys(next).length) setFallbackQuotes(prev => ({ ...prev, ...next }));
    };
    void poll();
    const timer = window.setInterval(poll, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [quotesState.errors, allStocks]);

  const fetchStock = useCallback(async (stock: Stock, requestInterval: IntradayPeriod, gen?: number) => {
    const key = keyOfStock(stock);
    const bars = await fetchIntradayBars(stock.market, stock.symbol, requestInterval);
    if (intervalRef.current !== requestInterval) return;
    if (gen !== undefined && loadGenRef.current !== gen) return;
    const quote = quoteRef.current[quoteKeyOfStock(stock)];
    const liveBars = quote ? applyQuoteToBars(bars, stock.market, requestInterval, quote) : bars;
    const lines = computeFourLines(liveBars);
    const snapshot = buildFourLineSnapshot(liveBars, lines);
    setDataMap(prev => ({ ...prev, [key]: { loading: false, bars: liveBars, lines, snapshot, updatedAt: Date.now() } }));
  }, []);

  // 一開始先把清單每一檔的分 K 抓齊（同時最多 3 檔）
  useEffect(() => {
    const list = allStocks;
    const gen = ++loadGenRef.current;
    let cancelled = false;
    const initial: Record<string, RowData> = {};
    for (const stock of list) initial[keyOfStock(stock)] = { loading: true, bars: [], lines: null, snapshot: null, updatedAt: 0 };
    setDataMap(initial);
    lastQuoteSigRef.current = {};
    let cursor = 0;
    const worker = async () => {
      while (!cancelled) {
        const index = cursor++;
        if (index >= list.length) return;
        await fetchStock(list[index], interval, gen);
      }
    };
    void Promise.all([worker(), worker(), worker()]);
    return () => {
      cancelled = true;
      if (loadGenRef.current === gen) loadGenRef.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stocksKey, interval, fetchStock]);

  // 即時報價進來：立刻補上正在走的那一根 K，四線與訊號跟著重算（不必等下一分鐘）
  useEffect(() => {
    const updates: { stock: Stock; quote: QuoteView }[] = [];
    for (const stock of allStocks) {
      const quote = quoteViews[quoteKeyOfStock(stock)];
      if (!quote || quote.price === null) continue;
      const sig = `${quote.sequence}|${quote.receivedAt ?? ''}|${quote.price}|${quote.totalVolume ?? ''}`;
      if (lastQuoteSigRef.current[keyOfStock(stock)] === sig) continue;
      lastQuoteSigRef.current[keyOfStock(stock)] = sig;
      updates.push({ stock, quote });
    }
    if (!updates.length) return;
    setDataMap(prev => {
      let changed = false;
      const next = { ...prev };
      for (const { stock, quote } of updates) {
        const key = keyOfStock(stock);
        const current = next[key];
        if (!current || !current.bars.length) continue;
        const bars = applyQuoteToBars(current.bars, stock.market, intervalRef.current, quote);
        if (bars === current.bars) continue;
        const lines = computeFourLines(bars);
        const snapshot = buildFourLineSnapshot(bars, lines);
        next[key] = { ...current, bars, lines, snapshot, loading: false, updatedAt: Date.now() };
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [quoteViews, allStocks]);

  // 分 K 校正：目前選中的股票每 5 秒跟資料來源對一次（只在開盤時段）
  useEffect(() => {
    const stock = allStocks.find(item => keyOfStock(item) === selectedKey);
    if (!stock) return;
    const sync = () => {
      if (!marketOpen(stock.market)) return;
      void fetchStock(stock, interval, loadGenRef.current);
    };
    const timer = window.setInterval(sync, 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, interval, stocksKey, fetchStock]);

  // 其他清單股票每 30 秒校正一次（只在開盤時段）
  useEffect(() => {
    const timer = window.setInterval(() => {
      const list = allStocks.filter(stock => keyOfStock(stock) !== selectedKey && marketOpen(stock.market));
      if (!list.length) return;
      let cursor = 0;
      const worker = async () => {
        while (cursor < list.length) {
          const stock = list[cursor++];
          await fetchStock(stock, interval, loadGenRef.current);
        }
      };
      void Promise.all([worker(), worker()]);
    }, 30000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, interval, stocksKey, fetchStock]);

  useEffect(() => {
    const query = search.trim();
    if (!addOpen || !query) {
      setResults([]);
      setSearchError('');
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      marketData.symbols(query, { limit: 20 })
        .then(entries => {
          if (cancelled) return;
          setResults(entries
            .filter(entry => PICKABLE_MARKETS.includes(entry.market))
            .map(entry => ({ market: entry.market, symbol: entry.symbol, name: entry.name })));
          setSearchError('');
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setResults([]);
          setSearchError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [search, addOpen]);

  const closeAdd = () => {
    onAddOpenChange(false);
    setSearch('');
    setResults([]);
    setSearchError('');
  };

  const setIntervalAndSave = (next: IntradayPeriod) => {
    setIntervalState(next);
    void updateTechAnalysisConfig({ intradayInterval: next } as any);
  };

  const saveCustom = (next: Stock[]) => {
    setCustomStocks(next);
    void updateTechAnalysisConfig({ intradayWatch: JSON.stringify(next) } as any);
  };

  const addCustom = (stock: Stock) => {
    const key = `${stock.market}:${stock.symbol}`;
    if (customKeys.has(key) || platformKeys.has(key)) {
      toast('這檔已經在清單裡');
      return;
    }
    saveCustom([...customStocks, stock]);
    setSelectedKey(key);
    closeAdd();
    toast(`${stock.symbol} ${stock.name} 已加入盯盤清單`);
  };

  const removeCustom = (stock: Stock) => {
    const key = `${stock.market}:${stock.symbol}`;
    saveCustom(customStocks.filter(item => `${item.market}:${item.symbol}` !== key));
    toast(`${stock.symbol} 已從盯盤清單移除`);
  };

  const toggleLine = (key: FourLineKey) => {
    const next = { ...visibleLines, [key]: !visibleLines[key] };
    setVisibleLines(next);
    const visible = ALL_FOUR_LINES.filter(item => next[item]);
    void updateTechAnalysisConfig({ intradayLines: visible.length ? visible.join(',') : 'none' } as any);
  };

  const savePosition = (position: DayTradePosition) => {
    const next = [...positions.filter(item => !(item.market === position.market && item.symbol === position.symbol)), position];
    setPositions(next);
    void updateTechAnalysisConfig({ intradayPositions: serializePositions(next) } as any);
    toast(`${position.symbol} 當沖部位已儲存`);
  };

  const clearPosition = (market: string, symbol: string) => {
    const next = positions.filter(item => !(item.market === market && item.symbol === symbol));
    setPositions(next);
    void updateTechAnalysisConfig({ intradayPositions: serializePositions(next) } as any);
    toast(`${symbol} 當沖部位已清除`);
  };

  const selected = allStocks.find(s => `${s.market}:${s.symbol}` === selectedKey) ?? null;
  const selectedData = selectedKey ? dataMap[selectedKey] : undefined;
  const selectedQuote = selected ? quoteViews[quoteKeyOfStock(selected)] : undefined;
  const selectedAdvice = buildFourLineAdvice(selectedData?.snapshot ?? null, selected?.market);
  const selectedPrice = selectedQuote?.price ?? selectedData?.snapshot?.last?.price ?? null;
  const selectedPct = selectedQuote?.changePercent ?? selectedData?.snapshot?.last?.changePct ?? null;
  const selectedQuoteError = selected ? (quotesState.errors || {})[quoteKeyOfStock(selected)] : '';
  const selectedCheck = useMemo(() => {
    if (!selected || !selectedData?.bars.length || !selectedData.lines) return null;
    return candidateCheck(selected, selectedData, selectedQuote, thresholds, dayTradeMarks);
  }, [selected, selectedData, selectedQuote, thresholds, dayTradeMarks]);
  const selectedPosition = selected ? positions.find(item => item.market === selected.market && item.symbol === selected.symbol) ?? null : null;
  const positionResult = selectedPosition && selectedPrice !== null ? evaluatePosition(selectedPosition, selectedPrice, selectedData?.bars, selectedPosition.market) : null;

  const bullColorOf = (market: string) => (isUS(market) ? colors.chart.mintGreen : colors.chart.cherryRed);
  const bearColorOf = (market: string) => (isUS(market) ? colors.chart.cherryRed : colors.chart.mintGreen);

  const todaySignalRecords = useMemo(() => {
    const list: { stock: Stock; signal: NonNullable<FourLineSnapshot['latestSignal']> }[] = [];
    for (const stock of allStocks) {
      const data = dataMap[`${stock.market}:${stock.symbol}`];
      const signals = data?.snapshot?.todaySignals ?? [];
      for (const sig of signals) list.push({ stock, signal: sig });
    }
    return list.sort((a, b) => `${b.signal.date}${b.signal.time}`.localeCompare(`${a.signal.date}${a.signal.time}`));
  }, [allStocks, dataMap]);
  const latestSignal = todaySignalRecords[0] ?? null;

  // 條件全過、部位觸價時頁內提示一次，並記進「今日訊號與提醒記錄」
  useEffect(() => {
    const created: DayTradeAlert[] = [];
    const now = Date.now();
    for (const stock of allStocks) {
      const key = keyOfStock(stock);
      const data = dataMap[key];
      if (!data?.bars.length || !data.lines || !data.snapshot?.ok) continue;
      const quote = quoteViews[quoteKeyOfStock(stock)];
      const check = candidateCheck(stock, data, quote, thresholds, dayTradeMarks);
      if (!check?.ok) continue;
      const prev = prevStatusRef.current[key];
      prevStatusRef.current[key] = check.status;
      if (prev !== undefined && prev !== 'enter' && check.status === 'enter') {
        const text = `${stock.symbol} ${stock.name}：${check.sideLabel}條件全過，可進場`;
        created.push({ id: `${key}-${now}-dt`, time: clockText(now, true), market: stock.market, side: check.side, text });
        toast(text);
      }
    }
    for (const position of positions) {
      const key = `${position.market}:${position.symbol}`;
      const data = dataMap[key];
      const quote = quoteViews[`${position.market}:${position.symbol}`.toUpperCase()];
      const price = quote?.price ?? data?.snapshot?.last?.price ?? null;
      const result = evaluatePosition(position, price, data?.bars, position.market);
      if (!result) continue;
      const warnKey = [result.hitStop ? 'stop' : '', result.hitTarget ? 'target' : '', result.hitTrailing ? 'trail' : ''].filter(Boolean).join(',');
      const prev = prevWarnRef.current[key];
      prevWarnRef.current[key] = warnKey;
      if (prev !== undefined && warnKey && warnKey !== prev) {
        const text = `${position.symbol} 當沖部位：${result.warnings[0] ?? '到價提醒'}`;
        created.push({ id: `${key}-${now}-pos`, time: clockText(now, true), market: position.market, side: 'position', text });
        toast(text);
      }
    }
    if (created.length) setAlerts(prev => [...created, ...prev].slice(0, 30));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataMap, quoteViews, allStocks, positions, thresholds, dayTradeMarks]);

  const renderRow = (stock: Stock, removable: boolean) => {
    const key = `${stock.market}:${stock.symbol}`;
    const data = dataMap[key];
    const snap = data?.snapshot;
    const active = key === selectedKey;
    const upColor = isUS(stock.market) ? colors.chart.mintGreen : colors.chart.cherryRed;
    const downColor = isUS(stock.market) ? colors.chart.cherryRed : colors.chart.mintGreen;
    const quote = quoteViews[quoteKeyOfStock(stock)];
    const displayPrice = quote?.price ?? snap?.last?.price ?? null;
    const pct = quote?.changePercent ?? snap?.last?.changePct ?? null;
    const changeColor = pct === null ? colors.foreground : pct >= 0 ? upColor : downColor;
    const rowAdvice = buildFourLineAdvice(snap, stock.market);
    const rowCheck = candidateCheck(stock, data, quote, thresholds, dayTradeMarks);
    const rowPosition = positions.find(item => item.market === stock.market && item.symbol === stock.symbol) ?? null;
    const rowPosResult = rowPosition ? evaluatePosition(rowPosition, displayPrice, data?.bars, stock.market) : null;
    const checkEnter = !!rowCheck?.ok && rowCheck.status === 'enter';
    const checkColor = rowCheck?.ok ? (rowCheck.side === 'long' ? upColor : downColor) : colors.mutedForeground;
    const badgeClass = snap?.arrangement === 'bull'
      ? 'bg-[var(--chart-cherryRed)]/15 text-[var(--foreground)]'
      : snap?.arrangement === 'bear'
        ? 'bg-[var(--chart-mintGreen)]/15 text-[var(--foreground)]'
        : 'bg-[var(--accent)] text-[var(--muted-foreground)]';
    const sig = snap?.latestSignal ?? null;
    const signalColor = sig ? (sig.kind === 'strongBull' || sig.kind === 'bull' ? upColor : downColor) : colors.mutedForeground;
    return (
      <div key={key} className={`flex items-stretch rounded-lg border ${active ? 'border-[var(--primary)]' : 'border-[var(--border)]'} bg-[var(--card)]`}>
        <button type="button" onClick={() => setSelectedKey(key)} className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left">
          <div className="flex items-baseline gap-1.5">
            <span className="shrink-0 font-mono text-xs font-semibold text-[var(--foreground)]">{stock.symbol}</span>
            <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--muted-foreground)]">{stock.name}</span>
            {platformKeys.has(key) && <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">自選</span>}
            {data?.snapshot?.ok && (
              <span className={`shrink-0 rounded px-1 text-[10px] font-medium ${badgeClass}`}>{data.snapshot.arrangementWord}</span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px]">
            {data?.loading && !snap && displayPrice === null ? <span className="text-[var(--muted-foreground)]">讀取中…</span> : (snap?.ok && displayPrice !== null) || displayPrice !== null ? (
              <>
                <span className="font-mono tabular-nums" style={{ color: changeColor }}>{fmtPrice(displayPrice, stock.market)}</span>
                {pct !== null && (
                  <span className="font-mono text-[10px] tabular-nums" style={{ color: changeColor }}>{pct > 0 ? '+' : ''}{pct.toFixed(2)}%</span>
                )}
                {checkEnter && rowCheck ? (
                  <span className="shrink-0 rounded px-1 text-[10px] font-medium" style={{ color: checkColor, backgroundColor: `${checkColor}22` }}>
                    {rowCheck.sideLabel}可進場
                  </span>
                ) : (
                  <span className="min-w-0 truncate text-[10px] text-[var(--muted-foreground)]">
                    {rowCheck?.ok ? dayTradeShortText(rowCheck) : rowAdvice?.shortAction ?? snap?.positionWord ?? ''}
                  </span>
                )}
                {rowPosResult && (
                  <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums" style={{ color: rowPosResult.pnl >= 0 ? upColor : downColor }}>
                    {rowPosResult.pnlPct > 0 ? '+' : ''}{rowPosResult.pnlPct.toFixed(1)}%
                  </span>
                )}
              </>
            ) : (
              <span className="text-[10px] text-[var(--muted-foreground)]">{snap?.reason || '讀取中…'}</span>
            )}
          </div>
          {sig && (
            <div className="mt-0.5 truncate text-[10px]" style={{ color: signalColor }}>
              {sig.date.slice(4, 6)}/{sig.date.slice(6, 8)} {sig.time} · {shortSignalText(sig)}
            </div>
          )}
        </button>
        {removable && (
          <button
            type="button"
            onClick={() => removeCustom(stock)}
            title="從盯盤清單移除"
            className="shrink-0 rounded-r-lg px-2 text-[10px] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--destructive)]"
          >
            移除
          </button>
        )}
      </div>
    );
  };

  const query = search.trim();

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-1.5 border-b border-[var(--border)] p-[5px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-md bg-[var(--accent)] p-0.5">
            {(['watch', 'scan'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`rounded px-2 py-1 text-xs ${viewMode === mode ? 'bg-[var(--card)] font-medium text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'}`}
              >
                {mode === 'watch' ? '盯盤清單' : '全市場候選'}
              </button>
            ))}
          </div>
          {viewMode === 'watch' && INTERVALS.map(item => (
            <Button
              key={item}
              type="button"
              size="xs"
              variant={interval === item ? 'brand' : 'outline'}
              onClick={() => setIntervalAndSave(item)}
            >
              {INTRADAY_LABEL[item]}
            </Button>
          ))}
          {viewMode === 'watch' && groups.length > 1 && (
            <select
              className="h-7 max-w-[140px] rounded-md border border-[var(--border)] bg-[var(--background)] px-1.5 text-xs text-[var(--foreground)]"
              value={groupId}
              onChange={event => setGroupId(event.target.value)}
            >
              {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          )}
          {viewMode === 'watch' && (
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-[var(--muted-foreground)]">
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: colors.chart.mintGreen }} />
              即時更新
            </span>
          )}
        </div>

        {viewMode === 'watch' && (
          <>
            <div className="flex items-center gap-2">
              {latestSignal ? (
                <button
                  type="button"
                  onClick={() => setSignalsOpen(true)}
                  title="點一下看今日訊號記錄"
                  className="min-w-0 truncate rounded-full border border-[var(--border)] bg-[var(--card)] px-2 py-0.5 text-left text-[10px]"
                  style={{ color: latestSignal.signal.kind === 'strongBull' || latestSignal.signal.kind === 'bull' ? bullColorOf(latestSignal.stock.market) : bearColorOf(latestSignal.stock.market) }}
                >
                  {latestSignal.stock.symbol} {latestSignal.signal.time} {shortSignalText(latestSignal.signal)}
                </button>
              ) : (
                <span className="min-w-0 truncate text-[10px] text-[var(--muted-foreground)]">今天還沒有交叉訊號</span>
              )}
              {selectedData?.updatedAt ? (
                <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-[var(--muted-foreground)]">更新 {clockText(selectedData.updatedAt, true)}</span>
              ) : null}
            </div>
            {groupsError && <div className="text-xs text-[var(--destructive)]">{groupsError}</div>}
            {selectedQuoteError && <div className="text-[10px] text-[var(--muted-foreground)]">報價串流連線中，先改用每 3 秒更新。</div>}
          </>
        )}
      </div>

      {viewMode === 'scan' ? (
        <DayTradeScanPane
          colors={colors}
          existingKeys={new Set(allStocks.map(stock => keyOfStock(stock)))}
          onAdd={addCustom}
        />
      ) : (
      <div className="min-h-0 flex-1 space-y-[5px] overflow-y-auto p-[5px] pb-24">
        {selected && (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] p-[5px]">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 px-1 pb-1">
              <button
                type="button"
                onClick={() => setSwitchOpen(true)}
                title="點一下切換股票"
                className="inline-flex min-w-0 items-center gap-1 rounded px-0.5 text-left hover:bg-[var(--accent)]"
              >
                <span className="shrink-0 font-mono text-sm font-semibold text-[var(--foreground)]">{selected.symbol}</span>
                <span className="min-w-0 max-w-[8rem] truncate text-xs text-[var(--foreground)]">{selected.name}</span>
                <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">▾</span>
              </button>
              <span className="text-[10px] text-[var(--muted-foreground)]">{marketLabel(selected.market)} · {INTRADAY_LABEL[interval]} K</span>
              {selectedPrice !== null && (
                <>
                  <span className="font-mono text-sm tabular-nums text-[var(--foreground)]">{fmtPrice(selectedPrice, selected.market)}</span>
                  {selectedPct !== null && (
                    <span
                      className="font-mono text-[11px] tabular-nums"
                      style={{ color: selectedPct >= 0 ? bullColorOf(selected.market) : bearColorOf(selected.market) }}
                    >
                      {selectedPct > 0 ? '+' : ''}{selectedPct.toFixed(2)}%
                    </span>
                  )}
                  {selectedData?.snapshot?.ok && (
                    <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--foreground)]">{selectedData.snapshot.arrangementWord}</span>
                  )}
                </>
              )}
            </div>

            {selectedData?.loading && !selectedData.snapshot && (
              <div className="px-1 py-6 text-center text-sm text-[var(--muted-foreground)]">讀取 {selected.symbol} 分鐘 K 中…</div>
            )}
            {selectedData?.snapshot && !selectedData.snapshot.ok && (
              <div className="px-1 py-4 text-sm text-[var(--muted-foreground)]">{selectedData.snapshot.reason}</div>
            )}
            {selectedData?.snapshot?.ok && selectedData.lines && selectedData.bars.length > 0 && (
              <>
                <FourLineChart
                  bars={selectedData.bars}
                  lines={selectedData.lines}
                  signals={selectedData.snapshot.signals}
                  colors={colors}
                  upIsRed={!isUS(selected.market)}
                  market={selected.market}
                  height={300}
                  visibleLines={visibleLines}
                  onToggleLine={toggleLine}
                  resetKey={`${selected.market}:${selected.symbol}:${interval}`}
                  legendScrollLeft={Number(config?.intradayLegendScroll) || 0}
                  onLegendScrollLeftChange={left => { void updateTechAnalysisConfig({ intradayLegendScroll: Math.round(left) } as any); }}
                />
                {selectedAdvice && (
                  <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] p-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-[var(--foreground)]">現在怎麼看</span>
                      <span
                        className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          color: selectedAdvice.verdict === 'mixed' ? colors.mutedForeground : selectedAdvice.verdict === 'bull' ? bullColorOf(selected.market) : bearColorOf(selected.market),
                          backgroundColor: selectedAdvice.verdict === 'bull' ? `${bullColorOf(selected.market)}22` : selectedAdvice.verdict === 'bear' ? `${bearColorOf(selected.market)}22` : 'var(--accent)',
                        }}
                      >
                        {selectedAdvice.verdictLabel}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-5 text-[var(--foreground)]">{selectedAdvice.headline}</p>
                    {selectedAdvice.actions.length > 0 && (
                      <ul className="mt-1 space-y-0.5">
                        {selectedAdvice.actions.map(action => (
                          <li key={action} className="text-xs leading-5 text-[var(--foreground)]">・{action}</li>
                        ))}
                      </ul>
                    )}
                    {selectedAdvice.caution && (
                      <p className="mt-1 rounded bg-[var(--accent)] px-1.5 py-1 text-xs leading-5 text-[var(--foreground)]">{selectedAdvice.caution}</p>
                    )}
                    <p className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">{selectedAdvice.latestSignalLine}</p>
                    <p className="mt-1 text-[10px] leading-4 text-[var(--muted-foreground)]">依最新一根分 K 計算，僅供研究參考，不構成投資建議。</p>
                  </div>
                )}
                {selectedCheck && <DayTradeCheckCard check={selectedCheck} market={selected.market} colors={colors} />}
                <PositionBox
                  market={selected.market}
                  symbol={selected.symbol}
                  position={selectedPosition}
                  result={positionResult}
                  check={selectedCheck}
                  price={selectedPrice}
                  colors={colors}
                  onSave={savePosition}
                  onClear={() => clearPosition(selected.market, selected.symbol)}
                />
                <div className="mb-1 grid grid-cols-2 gap-1 px-1 text-[11px] @lg:grid-cols-4">
                  <div className={`rounded bg-[var(--background)] px-2 py-1 ${visibleLines.vwap ? '' : 'opacity-45'}`}>
                    <div className="text-[10px] text-[var(--muted-foreground)]">均價線</div>
                    <div className="font-mono tabular-nums" style={{ color: colors.chart.tangerineOrange }}>{fmtPrice(selectedData.snapshot.lines.vwap, selected.market)}</div>
                  </div>
                  <div className={`rounded bg-[var(--background)] px-2 py-1 ${visibleLines.fast ? '' : 'opacity-45'}`}>
                    <div className="text-[10px] text-[var(--muted-foreground)]">快線（5 根均線）</div>
                    <div className="font-mono tabular-nums" style={{ color: colors.chart.orchidMagenta }}>{fmtPrice(selectedData.snapshot.lines.fast, selected.market)}</div>
                  </div>
                  <div className={`rounded bg-[var(--background)] px-2 py-1 ${visibleLines.slow ? '' : 'opacity-45'}`}>
                    <div className="text-[10px] text-[var(--muted-foreground)]">慢線（20 根均線）</div>
                    <div className="font-mono tabular-nums" style={{ color: colors.chart.oceanBlue }}>{fmtPrice(selectedData.snapshot.lines.slow, selected.market)}</div>
                  </div>
                  <div className={`rounded bg-[var(--background)] px-2 py-1 ${visibleLines.volumePrice ? '' : 'opacity-45'}`}>
                    <div className="text-[10px] text-[var(--muted-foreground)]">量價線（20 根量加權）</div>
                    <div className="font-mono tabular-nums" style={{ color: colors.chart.turquoiseTeal }}>{fmtPrice(selectedData.snapshot.lines.volumePrice, selected.market)}</div>
                  </div>
                </div>
                <div className="mb-1 px-1 text-[10px] leading-4 text-[var(--muted-foreground)]">{fourLinePlainNote}</div>
                {selectedData.snapshot.todaySignals.length > 0 && (
                  <details className="mt-1 px-1">
                    <summary className="cursor-pointer text-[11px] font-medium text-[var(--foreground)]">今日訊號（{selectedData.snapshot.todaySignals.length}）</summary>
                    <div className="mt-0.5 space-y-0.5">
                      {selectedData.snapshot.todaySignals.slice(0, 8).map(signal => (
                        <div key={`${signal.index}-${signal.time}`} className="text-[11px] leading-5">
                          <span className="font-mono text-[10px] text-[var(--muted-foreground)]">{signal.time}</span>{' '}
                          <span style={{ color: signal.kind === 'strongBull' || signal.kind === 'bull' ? bullColorOf(selected.market) : bearColorOf(selected.market) }}>{plainSignalText(signal)}</span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}

            <details className="mt-1 rounded-md border border-[var(--border)] px-2 py-1 text-[11px] leading-5 text-[var(--muted-foreground)]">
              <summary className="cursor-pointer text-[var(--foreground)]">四條線怎麼算、訊號怎麼來</summary>
              <p className="mt-1">{fourLinePlainNote}<br />
                均價線＝當日累計（每根 (高+低+收)/3 × 成交量）÷ 當日累計成交量，每天開盤重算。<br />
                快線＝收盤價 5 根均線；慢線＝收盤價 20 根均線。<br />
                量價線＝最近 20 根以成交量加權的平均價（滾動）。<br />
                圖上方的線名可以點一下開關，狀態會記住。<br />
                排列：快線在慢線上方且股價站上均價線＝偏多排列；反過來＝偏空排列；其餘＝多空糾結。<br />
                訊號：快線穿越慢線或均價線、股價站上／跌破均價線、量價線穿越均價線。<br />
                強勢訊號：排列成立＋當根有穿越＋當根成交量達前 20 根平均量 1.5 倍以上，才標強勢多頭／空頭，並寫出符合哪幾條。<br />
                {dayTradePlainNote}</p>
            </details>
          </div>
        )}

        <div className="space-y-1">
          {groupsLoading && <div className="px-1 text-[11px] text-[var(--muted-foreground)]">讀取自選股中…</div>}
          {!groupsLoading && !allStocks.length && (
            <div className="rounded-md border border-dashed border-[var(--border)] px-3 py-3 text-xs leading-5 text-[var(--muted-foreground)]">
              自選清單目前是空的，可以按右上角「＋」輸入股號或名稱加入盯盤股，或到「技術分析」分頁的換股清單按＋自選。
            </div>
          )}
          {allStocks.map(stock => renderRow(stock, customKeys.has(`${stock.market}:${stock.symbol}`) && !platformKeys.has(`${stock.market}:${stock.symbol}`)))}
        </div>
      </div>
      )}

      <Dialog open={signalsOpen} onOpenChange={setSignalsOpen}>
        <DialogContent className="max-w-md p-0">
          <DialogHeader className="px-3 pb-1.5 pt-3">
            <DialogTitle>今日訊號與提醒記錄</DialogTitle>
          </DialogHeader>
          <div className="max-h-[55vh] min-h-[6rem] overflow-y-auto pb-2">
            {alerts.map(alert => (
              <div key={alert.id} className="flex items-start gap-2 px-3 py-2">
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">{alert.time}</span>
                <span
                  className="min-w-0 flex-1 text-[11px] leading-4 font-medium"
                  style={{ color: alert.side === 'position' ? 'var(--destructive)' : alert.side === 'long' ? bullColorOf(alert.market) : bearColorOf(alert.market) }}
                >
                  {alert.text}
                </span>
              </div>
            ))}
            {!alerts.length && !todaySignalRecords.length && (
              <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">今天還沒有訊號或到價提醒</div>
            )}
            {todaySignalRecords.map(({ stock, signal }) => {
              const key = `${stock.market}:${stock.symbol}`;
              const active = key === selectedKey;
              const color = signal.kind === 'strongBull' || signal.kind === 'bull' ? bullColorOf(stock.market) : bearColorOf(stock.market);
              return (
                <button
                  key={`${key}-${signal.index}-${signal.time}-${signal.kind}`}
                  type="button"
                  onClick={() => { setSelectedKey(key); setSignalsOpen(false); }}
                  className={`flex w-full items-start gap-2 px-3 py-2 text-left hover:bg-[var(--accent)] ${active ? 'bg-[var(--accent)]' : ''}`}
                >
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">{signal.time}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-[var(--foreground)]">{stock.symbol} {stock.name}</span>
                    <span className="block text-[11px] leading-4" style={{ color }}>{plainSignalText(signal)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={switchOpen} onOpenChange={setSwitchOpen}>
        <DialogContent className="max-w-md p-0">
          <DialogHeader className="px-3 pb-1.5 pt-3">
            <DialogTitle>切換股票</DialogTitle>
          </DialogHeader>
          <div className="max-h-[55vh] min-h-[6rem] overflow-y-auto pb-2">
            {!allStocks.length && (
              <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">清單目前是空的</div>
            )}
            {allStocks.map(stock => {
              const key = `${stock.market}:${stock.symbol}`;
              const snap = dataMap[key]?.snapshot;
              const active = key === selectedKey;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => { setSelectedKey(key); setSwitchOpen(false); }}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[var(--accent)] ${active ? 'bg-[var(--accent)]' : ''}`}
                >
                  <span className="w-[4.5rem] shrink-0 font-mono text-sm font-semibold text-[var(--foreground)]">{stock.symbol}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-[var(--foreground)]">{stock.name}</span>
                  {snap?.ok && snap.last && (
                    <span className="shrink-0 font-mono text-xs tabular-nums text-[var(--foreground)]">{fmtPrice(snap.last.price, stock.market)}</span>
                  )}
                  <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">{platformKeys.has(key) ? '自選' : '自訂'}</span>
                  {active && <span className="shrink-0 text-[10px] font-medium text-[var(--primary)]">目前</span>}
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={addOpen} onOpenChange={open => { if (!open) closeAdd(); else onAddOpenChange(true); }}>
        <DialogContent className="max-w-md p-0">
          <DialogHeader className="px-3 pb-1.5 pt-3">
            <DialogTitle>加入盯盤股</DialogTitle>
          </DialogHeader>
          <div className="px-3 pb-2">
            <input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="輸入股號或名稱，例如 2330、台積電、AAPL"
              className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            />
          </div>
          {query ? (
            <div className="max-h-[55vh] min-h-[8rem] overflow-y-auto pb-2">
              {searching && <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">查詢中…</div>}
              {!searching && searchError && <div className="px-3 py-2 text-xs text-[var(--destructive)]">{searchError}</div>}
              {!searching && !searchError && !results.length && (
                <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">找不到符合的代號或名稱</div>
              )}
              {!searching && results.map(stock => {
                const exists = customKeys.has(`${stock.market}:${stock.symbol}`) || platformKeys.has(`${stock.market}:${stock.symbol}`);
                return (
                  <button
                    key={`${stock.market}:${stock.symbol}`}
                    type="button"
                    onClick={() => addCustom(stock)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-[var(--accent)]"
                  >
                    <span className="w-[4.5rem] shrink-0 font-mono text-sm font-semibold text-[var(--foreground)]">{stock.symbol}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-[var(--foreground)]">{stock.name}</span>
                    <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">{exists ? '已在清單' : marketLabel(stock.market)}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="px-3 pb-4 pt-1 text-xs leading-5 text-[var(--muted-foreground)]">
              輸入股號或名稱查詢，點一下就把這檔加到盯盤清單；清單會和自選清單列在一起。
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
