import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ColorType, CrosshairMode, LineStyle, createChart, type Time } from 'lightweight-charts';
import type { ThemeColors } from '@cubelv/sdk';
import type { Bar } from '../lib/indicators';
import type { FourLines, FourSignal } from '../lib/intraday';
import { fourLineZone } from '../lib/intraday';
import { compactPrice, fullPrice } from './StockChart';
import { fmtTickPrice } from '../lib/tickFormat';

export type FourLineKey = 'vwap' | 'fast' | 'slow' | 'volumePrice' | 'open' | 'dayHL';
export type FourLineVisibility = Record<FourLineKey, boolean>;

/** 四條線本體（畫成線的）；開盤價與當日高低畫成水平參考線。 */
export const FOUR_LINE_KEYS: FourLineKey[] = ['vwap', 'fast', 'slow', 'volumePrice'];
export const ALL_FOUR_LINES: FourLineKey[] = ['vwap', 'fast', 'slow', 'volumePrice', 'open', 'dayHL'];
export const DEFAULT_LINE_VISIBILITY: FourLineVisibility = { vwap: true, fast: true, slow: true, volumePrice: true, open: true, dayHL: true };

const LINE_LABEL: Record<FourLineKey, string> = {
  vwap: '均價線',
  fast: '快線',
  slow: '慢線',
  volumePrice: '量價線',
  open: '開盤價',
  dayHL: '當日高低',
};

interface Props {
  bars: Bar[];
  lines: FourLines;
  signals: FourSignal[];
  colors: ThemeColors;
  upIsRed?: boolean;
  market: string;
  height?: number;
  visibleLines?: FourLineVisibility;
  onToggleLine?: (key: FourLineKey) => void;
  /** 換股、換週期時會變：重設可見範圍回最近 60 根，並清掉選取 */
  resetKey?: string;
  /** 線開關那一列記住的水平捲動位置（像素） */
  legendScrollLeft?: number;
  onLegendScrollLeftChange?: (left: number) => void;
}

const LINE_COLORS = (colors: ThemeColors): Record<FourLineKey, string> => ({
  vwap: colors.chart.tangerineOrange,
  fast: colors.chart.orchidMagenta,
  slow: colors.chart.oceanBlue,
  volumePrice: colors.chart.turquoiseTeal,
  open: colors.mutedForeground,
  dayHL: colors.chart.sunsetOrange,
});

/** 當日開盤價與最高、最低（取最後一個交易日的分 K）。 */
const todayLevels = (barList: Bar[]): { open: number; high: number; low: number } | null => {
  if (!barList.length) return null;
  const today = barList[barList.length - 1].date;
  const dayBars = barList.filter(bar => bar.date === today);
  if (!dayBars.length) return null;
  return {
    open: dayBars[0].open || dayBars[0].close,
    high: Math.max(...dayBars.map(bar => bar.high)),
    low: Math.min(...dayBars.map(bar => bar.low)),
  };
};

const fmtTime = (zone: string, seconds: number, withDate: boolean): string => {
  const d = new Date(seconds * 1000);
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: zone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return withDate ? `${get('month')}/${get('day')} ${get('hour')}:${get('minute')}` : `${get('hour')}:${get('minute')}`;
};

/** 刻度：跨日的地方標月/日，同一天內標時:分，避免連續兩天都只看到 09:05。 */
const fmtTick = (zone: string, tsSeconds: number, tickMarkType: number): string => {
  const d = new Date(tsSeconds * 1000);
  const parts = new Intl.DateTimeFormat('zh-TW', {
    timeZone: zone,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  if (tickMarkType <= 2) return `${get('month')}/${get('day')}`;
  return `${get('hour')}:${get('minute')}`;
};

const barTime = (bar: Bar): Time => (bar.ts ?? 0) as Time;

const fullOrDash = (value: number | null | undefined, market: string): string => fmtTickPrice(market, value);

/** 盤中四線圖：K 棒＋均價線、快線、慢線、量價線，訊號標在發生的那一根上。 */
export function FourLineChart({
  bars,
  lines,
  signals,
  colors,
  upIsRed = true,
  market,
  height = 320,
  visibleLines = DEFAULT_LINE_VISIBILITY,
  onToggleLine,
  resetKey = '',
  legendScrollLeft = 0,
  onLegendScrollLeftChange,
}: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const holderRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<any>(null);
  const candleRef = useRef<any>(null);
  const lineRefs = useRef<Partial<Record<FourLineKey, any>>>({});
  const priceLinesRef = useRef<any[]>([]);
  const refLineSigRef = useRef('');
  const barsRef = useRef(bars);
  barsRef.current = bars;
  const linesRef = useRef(lines);
  linesRef.current = lines;
  const signalsRef = useRef(signals);
  signalsRef.current = signals;
  const setDataRef = useRef<((nextBars: Bar[], nextLines: FourLines, nextSignals: FourSignal[]) => void) | null>(null);
  const resetKeyRef = useRef('');
  const lastTotalRef = useRef(0);
  const rangeRef = useRef<{ from: number; to: number } | null>(null);
  const lockedIndexRef = useRef<number | null>(null);
  const lastSnapRef = useRef(-1);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<{ index: number; y: number; locked: boolean } | null>(null);
  const legendRef = useRef<HTMLDivElement | null>(null);
  const legendDragRef = useRef<{ startX: number; startLeft: number; moved: boolean; pointerId: number } | null>(null);
  const legendMovedRef = useRef(false);
  const legendSaveTimerRef = useRef<number | null>(null);
  const legendCallbackRef = useRef(onLegendScrollLeftChange);
  legendCallbackRef.current = onLegendScrollLeftChange;

  // 打開時回到上次記住的位置
  useEffect(() => {
    const el = legendRef.current;
    if (!el) return;
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    const target = Math.max(0, Math.min(Number(legendScrollLeft) || 0, max));
    if (Math.abs(el.scrollLeft - target) > 1) el.scrollLeft = target;
  }, [legendScrollLeft]);

  useEffect(() => () => {
    if (legendSaveTimerRef.current !== null) window.clearTimeout(legendSaveTimerRef.current);
  }, []);

  const saveLegendScroll = (el: HTMLDivElement) => {
    if (legendSaveTimerRef.current !== null) window.clearTimeout(legendSaveTimerRef.current);
    legendSaveTimerRef.current = window.setTimeout(() => {
      legendSaveTimerRef.current = null;
      legendCallbackRef.current?.(el.scrollLeft);
    }, 350);
  };

  const handleLegendScroll = () => {
    const el = legendRef.current;
    if (el) saveLegendScroll(el);
  };

  // 滑鼠或觸控筆：按住拖曳就左右捲動（手指滑動交給原生捲動）
  const handleLegendPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'touch') return;
    const el = legendRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    legendDragRef.current = { startX: event.clientX, startLeft: el.scrollLeft, moved: false, pointerId: event.pointerId };
    legendMovedRef.current = false;
    try { el.setPointerCapture(event.pointerId); } catch { /* ignore */ }
  };
  const handleLegendPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = legendDragRef.current;
    const el = legendRef.current;
    if (!drag || !el || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved && Math.abs(dx) > 4) drag.moved = true;
    if (drag.moved) {
      legendMovedRef.current = true;
      el.scrollLeft = drag.startLeft - dx;
      event.preventDefault();
    }
  };
  const endLegendDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = legendDragRef.current;
    const el = legendRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    legendDragRef.current = null;
    try { el?.releasePointerCapture(event.pointerId); } catch { /* ignore */ }
    if (drag.moved && el) saveLegendScroll(el);
    window.setTimeout(() => { legendMovedRef.current = false; }, 60);
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = holderRef.current;
    if (!el || !width) return;
    const upColor = upIsRed ? colors.chart.cherryRed : colors.chart.mintGreen;
    const downColor = upIsRed ? colors.chart.mintGreen : colors.chart.cherryRed;
    const zone = fourLineZone(market);
    const chart = createChart(el, {
      width,
      height,
      layout: {
        background: { type: ColorType.Solid, color: colors.background },
        textColor: colors.mutedForeground,
        fontSize: 10,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: colors.border, style: LineStyle.Dotted },
        horzLines: { color: colors.border, style: LineStyle.Dotted },
      },
      crosshair: { mode: CrosshairMode.Normal, horzLine: { labelVisible: false } },
      rightPriceScale: { borderColor: colors.border, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: colors.border, rightOffset: 3, timeVisible: true, secondsVisible: false },
      localization: {
        priceFormatter: compactPrice,
        timeFormatter: (time: Time) => fmtTime(zone, Number(time), true),
      },
    });
    chart.applyOptions({
      timeScale: {
        tickMarkFormatter: (time: Time, tickMarkType: number) => fmtTick(zone, Number(time), tickMarkType),
      },
    });
    chartRef.current = chart;

    const candle = chart.addCandlestickSeries({
      upColor,
      downColor,
      borderUpColor: upColor,
      borderDownColor: downColor,
      wickUpColor: upColor,
      wickDownColor: downColor,
      priceLineVisible: false,
    });
    candleRef.current = candle;

    const colorsOfLine = LINE_COLORS(colors);
    const addLine = (values: (number | null)[], color: string) => {
      const series = chart.addLineSeries({ color, lineWidth: 2, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      series.setData(barsRef.current
        .map((bar, i) => ({ time: barTime(bar), value: values[i] }))
        .filter((point): point is { time: Time; value: number } => point.value !== null && point.value !== undefined && Number.isFinite(point.value)));
      return series;
    };
    lineRefs.current = {};
    if (visibleLines.volumePrice) lineRefs.current.volumePrice = addLine(linesRef.current.volumePrice, colorsOfLine.volumePrice);
    if (visibleLines.slow) lineRefs.current.slow = addLine(linesRef.current.slow, colorsOfLine.slow);
    if (visibleLines.fast) lineRefs.current.fast = addLine(linesRef.current.fast, colorsOfLine.fast);
    if (visibleLines.vwap) lineRefs.current.vwap = addLine(linesRef.current.vwap, colorsOfLine.vwap);
    priceLinesRef.current = [];
    refLineSigRef.current = '';

    const applyRefLines = (currentCandle: any, nextBars: Bar[]) => {
      const levels = todayLevels(nextBars);
      const sig = levels ? `${visibleLines.open ? 1 : 0}|${visibleLines.dayHL ? 1 : 0}|${levels.open}|${levels.high}|${levels.low}` : '';
      if (sig === refLineSigRef.current) return;
      refLineSigRef.current = sig;
      for (const line of priceLinesRef.current) {
        try { currentCandle.removePriceLine(line); } catch { /* 舊圖已清掉 */ }
      }
      priceLinesRef.current = [];
      if (!levels || (!visibleLines.open && !visibleLines.dayHL)) return;
      const addPriceLine = (price: number, color: string, title: string, style: LineStyle) => {
        try {
          priceLinesRef.current.push(currentCandle.createPriceLine({ price, color, lineWidth: 1, lineStyle: style, axisLabelVisible: false, title }));
        } catch { /* 舊版不支援 */ }
      };
      if (visibleLines.open && levels.open > 0) addPriceLine(levels.open, colors.mutedForeground, '開盤', LineStyle.Dashed);
      if (visibleLines.dayHL) {
        addPriceLine(levels.high, upColor, '日高', LineStyle.Dotted);
        addPriceLine(levels.low, downColor, '日低', LineStyle.Dotted);
      }
    };

    const applyData = (nextBars: Bar[], nextLines: FourLines, nextSignals: FourSignal[]) => {
      const currentCandle = candleRef.current;
      if (!currentCandle) return;
      currentCandle.setData(nextBars.map(bar => ({
        time: barTime(bar),
        open: bar.open || bar.close,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      })));
      (Object.keys(lineRefs.current) as FourLineKey[]).forEach(key => {
        const series = lineRefs.current[key];
        if (!series) return;
        series.setData(nextBars
          .map((bar, i) => ({ time: barTime(bar), value: nextLines[key][i] }))
          .filter((point): point is { time: Time; value: number } => point.value !== null && point.value !== undefined && Number.isFinite(point.value)));
      });
      const markers = nextSignals
        .filter(signal => signal.index >= 0 && signal.index < nextBars.length)
        .slice()
        .sort((a, b) => a.index - b.index)
        .map(signal => {
          const bull = signal.kind === 'bull' || signal.kind === 'strongBull';
          const strong = signal.kind === 'strongBull' || signal.kind === 'strongBear';
          return {
            time: barTime(nextBars[signal.index]),
            position: bull ? 'belowBar' : 'aboveBar',
            color: bull ? upColor : downColor,
            shape: strong ? (bull ? 'arrowUp' : 'arrowDown') : 'circle',
            size: strong ? 1.2 : 0.6,
          };
        });
      try { (currentCandle as any).setMarkers(markers); } catch { /* 舊版沒有 markers */ }
      applyRefLines(currentCandle, nextBars);
    };
    setDataRef.current = applyData;
    applyData(barsRef.current, linesRef.current, signalsRef.current);

    // 預設顯示最近 60 根分 K；往左滑才看更早。換股／換週期才重設，即時更新與線的開關不會跳走。
    const total = barsRef.current.length;
    const sameReset = resetKeyRef.current === resetKey && resetKeyRef.current !== '';
    if (!sameReset) {
      resetKeyRef.current = resetKey;
      lockedIndexRef.current = null;
      lastSnapRef.current = -1;
      rangeRef.current = null;
      setSelected(null);
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, total - 60 - 0.5), to: total + 1 });
    } else if (rangeRef.current) {
      chart.timeScale().setVisibleLogicalRange({ from: rangeRef.current.from, to: rangeRef.current.to });
    } else {
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, total - 60 - 0.5), to: total + 1 });
    }
    lastTotalRef.current = total;
    const handleRange = (range: any) => {
      if (range && Number.isFinite(range.from) && Number.isFinite(range.to)) rangeRef.current = { from: range.from, to: range.to };
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleRange);

    // 只有點到 K 棒本身（水平落在這一根的格子、垂直落在它的最高價到最低價之間）才算點到，
    // 點到空白、刻度或 K 棒上下方一律不帶出數字。
    const hitTest = (point: any): number | null => {
      const currentBars = barsRef.current;
      if (!currentBars.length || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      if (point.x < 0 || point.x > width || point.y < 0 || point.y > height) return null;
      const logical = Number(chart.timeScale().coordinateToLogical(point.x));
      if (!Number.isFinite(logical)) return null;
      if (logical < -0.5 || logical > currentBars.length - 1 + 0.5) return null;
      const index = Math.max(0, Math.min(currentBars.length - 1, Math.round(logical)));
      const bar = currentBars[index];
      const highY = candle.priceToCoordinate(bar.high);
      const lowY = candle.priceToCoordinate(bar.low);
      if (highY === null || lowY === null || !Number.isFinite(Number(highY)) || !Number.isFinite(Number(lowY))) return null;
      const top = Math.min(Number(highY), Number(lowY)) - 2;
      const bottom = Math.max(Number(highY), Number(lowY)) + 2;
      if (point.y < top || point.y > bottom) return null;
      return index;
    };

    const handleCrosshair = (param: any) => {
      const point = param?.point;
      const currentBars = barsRef.current;
      if (!currentBars.length) return;
      const index = hitTest(point);
      if (index === null) {
        if (lockedIndexRef.current === null) {
          setSelected(null);
          lastSnapRef.current = -1;
        }
        return;
      }
      const bar = currentBars[index];
      const y = candle.priceToCoordinate(bar.close);
      if (y === null || !Number.isFinite(Number(y))) return;
      setSelected(prev => (prev && prev.index === index && Math.abs(prev.y - Number(y)) < 0.01
        ? prev
        : { index, y: Number(y), locked: lockedIndexRef.current === index }));
      if (lastSnapRef.current !== index) {
        lastSnapRef.current = index;
        try { chart.setCrosshairPosition(bar.close, barTime(bar), candle); } catch { /* ignore */ }
      }
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    const handleClick = (param: any) => {
      const point = param?.point;
      const currentBars = barsRef.current;
      if (!currentBars.length) return;
      const index = hitTest(point);
      if (index === null) {
        lockedIndexRef.current = null;
        lastSnapRef.current = -1;
        setSelected(null);
        try { chart.clearCrosshairPosition(); } catch { /* ignore */ }
        return;
      }
      const bar = currentBars[index];
      const y = candle.priceToCoordinate(bar.close);
      if (y === null || !Number.isFinite(Number(y))) return;
      lockedIndexRef.current = index;
      lastSnapRef.current = index;
      setSelected({ index, y: Number(y), locked: true });
      try { chart.setCrosshairPosition(bar.close, barTime(bar), candle); } catch { /* ignore */ }
    };
    chart.subscribeClick(handleClick);

    return () => {
      setDataRef.current = null;
      try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleRange); } catch { /* ignore */ }
      try { chart.unsubscribeCrosshairMove(handleCrosshair); } catch { /* ignore */ }
      try { chart.unsubscribeClick(handleClick); } catch { /* ignore */ }
      try { chart.clearCrosshairPosition(); } catch { /* ignore */ }
      chartRef.current = null;
      candleRef.current = null;
      lineRefs.current = {};
      priceLinesRef.current = [];
      refLineSigRef.current = '';
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colors, upIsRed, market, width, height, visibleLines]);

  // 即時資料進來時只更新線與 K 棒，不重建整張圖，使用者的縮放與選取都留著
  useEffect(() => {
    const chart = chartRef.current;
    const applyData = setDataRef.current;
    if (!chart || !applyData) return;
    const prevTotal = lastTotalRef.current;
    const rangeBefore = chart.timeScale().getVisibleLogicalRange?.() ?? null;
    applyData(bars, lines, signals);
    lastTotalRef.current = bars.length;
    const candle = candleRef.current;
    if (candle) {
      const locked = lockedIndexRef.current;
      if (locked !== null && locked < bars.length) {
        try { chart.setCrosshairPosition(bars[locked].close, barTime(bars[locked]), candle); } catch { /* ignore */ }
      }
      setSelected(prev => {
        if (!prev) return prev;
        if (prev.index >= bars.length) return null;
        const y = candle.priceToCoordinate(bars[prev.index].close);
        if (y === null || !Number.isFinite(Number(y))) return prev;
        return prev.y === Number(y) ? prev : { ...prev, y: Number(y) };
      });
      if (rangeBefore && bars.length > prevTotal) {
        const delta = bars.length - prevTotal;
        if (rangeBefore.to >= prevTotal - 1) {
          try { chart.timeScale().setVisibleLogicalRange({ from: rangeBefore.from + delta, to: rangeBefore.to + delta }); } catch { /* ignore */ }
        }
      }
    }
  }, [bars, lines, signals]);

  // 換股／換週期：重設回最近 60 根
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    if (resetKeyRef.current === resetKey) return;
    resetKeyRef.current = resetKey;
    lockedIndexRef.current = null;
    lastSnapRef.current = -1;
    setSelected(null);
    const total = barsRef.current.length;
    try { chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, total - 60 - 0.5), to: total + 1 }); } catch { /* ignore */ }
  }, [resetKey]);

  const colorsOfLine = LINE_COLORS(colors);
  const zone = fourLineZone(market);
  const selectedBar = selected ? bars[selected.index] : null;
  const selectedTime = selected && selectedBar
    ? (selectedBar.ts ? fmtTime(zone, selectedBar.ts, true) : (selectedBar.date ? `${selectedBar.date.slice(4, 6)}/${selectedBar.date.slice(6, 8)}` : ''))
    : '';

  return (
    <div className="w-full">
      <div
        ref={legendRef}
        onScroll={handleLegendScroll}
        onPointerDown={handleLegendPointerDown}
        onPointerMove={handleLegendPointerMove}
        onPointerUp={endLegendDrag}
        onPointerCancel={endLegendDrag}
        onClickCapture={event => {
          if (legendMovedRef.current) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        style={{ scrollbarWidth: 'none' }}
        className="mb-1 flex flex-nowrap items-center gap-x-2 overflow-x-auto overflow-y-hidden whitespace-nowrap px-1 py-0.5 text-[11px] leading-none select-none cursor-grab active:cursor-grabbing"
      >
        {ALL_FOUR_LINES.map(key => {
          const on = visibleLines[key];
          const dotColor = on ? colorsOfLine[key] : colors.mutedForeground;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onToggleLine?.(key)}
              aria-pressed={on}
              title={on ? `點一下隱藏${LINE_LABEL[key]}` : `點一下顯示${LINE_LABEL[key]}`}
              className={`inline-flex shrink-0 items-center gap-1 rounded px-1 py-0.5 transition-opacity ${on ? 'opacity-100' : 'opacity-55'}`}
              style={{ color: dotColor, textDecoration: on ? 'none' : 'line-through' }}
            >
              <span className="inline-block h-0.5 w-3 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
              {LINE_LABEL[key]}
            </button>
          );
        })}
      </div>

      {selectedBar && (
        <div className="mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11px] leading-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[var(--foreground)]">
            <span className="font-mono text-[var(--muted-foreground)]">{selectedTime}</span>
            <span>開 <span className="font-mono tabular-nums">{fullPrice(selectedBar.open)}</span></span>
            <span>高 <span className="font-mono tabular-nums">{fullPrice(selectedBar.high)}</span></span>
            <span>低 <span className="font-mono tabular-nums">{fullPrice(selectedBar.low)}</span></span>
            <span>收 <span className="font-mono tabular-nums">{fullPrice(selectedBar.close)}</span></span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[var(--muted-foreground)]">
            <span style={{ color: colorsOfLine.vwap }}>均價 <span className="font-mono tabular-nums">{fullOrDash(lines.vwap[selected.index], market)}</span></span>
            <span style={{ color: colorsOfLine.fast }}>快線 <span className="font-mono tabular-nums">{fullOrDash(lines.fast[selected.index], market)}</span></span>
            <span style={{ color: colorsOfLine.slow }}>慢線 <span className="font-mono tabular-nums">{fullOrDash(lines.slow[selected.index], market)}</span></span>
            <span style={{ color: colorsOfLine.volumePrice }}>量價 <span className="font-mono tabular-nums">{fullOrDash(lines.volumePrice[selected.index], market)}</span></span>
          </div>
        </div>
      )}

      <div ref={wrapRef} className="relative w-full">
        <div ref={holderRef} style={{ height }} />
        {selected && selectedBar && (
          <div
            className="pointer-events-none absolute right-0 z-20 -translate-y-1/2 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums shadow-sm"
            style={{ top: selected.y, backgroundColor: colors.foreground, color: colors.background }}
          >
            {fullPrice(selectedBar.close)}
          </div>
        )}
      </div>
    </div>
  );
}
