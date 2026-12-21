import { useEffect, useRef, useState } from 'react';
import { fmtTickPrice } from '../lib/tickFormat';
import { ColorType, CrosshairMode, LineStyle, PriceScaleMode, createChart, type Time } from 'lightweight-charts';
import type { ThemeColors } from '@cubelv/sdk';
import type { Bar, BollResult, ChannelResult, FibResult, SupportResistanceResult, TrendGear, TrendLine } from '../lib/indicators';
import { TREND_GEARS } from '../lib/indicators';
import { createStackedBarsView } from './StackedBars';
import { applySavedOrder, loadLegendOrder, reorderKeys, saveLegendOrder } from '../lib/legendOrder';
import { useLongPressDrag } from './useLongPressDrag';

export interface MaSpec {
  key: string;
  values: (number | null)[];
  color: string;
}

export interface SubSeriesSpec {
  values: (number | null)[];
  color: string;
  /** 逐根顏色（成交量照當根漲跌上色） */
  colors?: (string | null)[];
  kind?: 'line' | 'histogram';
  /** 自己一套刻度，不跟同一列的其他線共用 */
  ownScale?: boolean;
  /** 照自己在這段的高低重新排 0～100 */
  normalize?: boolean;
  /** 在同一列裡再切上下區塊：0 = 列頂、1 = 列底 */
  subBand?: { top: number; bottom: number };
}

/** 標題列的一段文字：每段可以有自己的顏色（KD 的 K、D 各用自己那條線的顏色） */
export interface LabelPart {
  text: string;
  color?: string;
}

/** 副圖的一列：主指標一列、成交量一列，各自一個隱藏刻度。 */
export interface SubLayerSpec {
  key: string;
  label?: string;
  parts?: LabelPart[];
  /** 圖上這行文字的顏色，跟這列的線／柱同色 */
  labelColor?: string;
  series?: SubSeriesSpec[];
  guides?: number[];
  unified?: boolean;
  weight?: number;
  stacked?: boolean;
}

interface Props {
  bars: Bar[];
  upperLine: TrendLine | null;
  lowerLine: TrendLine | null;
  /** 疊在 K 線上的均線（MA5／MA20／MA60） */
  mas?: MaSpec[];
  /** 主圖下面的技術副圖，每一列一個區塊 */
  layers: SubLayerSpec[];
  visibleBars: number;
  colors: ThemeColors;
  /** 主圖區塊的高度上限；給 0 就照 16:9 算 */
  maxHeight?: number;
  /** 斐波那契回檔；null = 不畫（沒有可用的波段或使用者把它關掉了） */
  fib?: FibResult | null;
  /** 回歸通道：中線＋上下各一個標準差；null = 不畫 */
  channel?: ChannelResult | null;
  /** 布林通道：上、中、下三條線 */
  boll?: BollResult | null;
  /** 支撐壓力：前高前低自動標記 */
  supportResistance?: SupportResistanceResult | null;
  /** 價格軸用對數座標（長期圖看「漲幾 %」而不是「漲幾元」） */
  logScale?: boolean;
  /** 趨勢線檔位（0 自動、1 波段、2 標準、3 短線）；null = 圖上沒有趨勢線，也就不顯示切檔按鈕 */
  trendGear?: TrendGear | null;
  /** 點右下角檔位按鈕：按一次換下一檔 */
  onCycleGear?: () => void;
  /** 圖右下角最上面的週期按鍵（日線／週線／月線）；不給就不顯示 */
  periodLabel?: string;
  /** 點週期按鍵：日線 → 週線 → 月線 */
  onCyclePeriod?: () => void;
  /** 點右下角「對數」切換座標模式 */
  onToggleLog?: () => void;
  /** 主線是哪一條：主線加粗、平行的那條淡化 */
  primaryLine?: 'upper' | 'lower' | null;
  /** 線上的記號：錨點、碰到的點、破線那一根 */
  marks?: ChartMark[];
  /** 漲跌色慣例：台股紅漲綠跌（預設）、美股綠漲紅跌 */
  upIsRed?: boolean;
  /** 目前畫面看得到的那段 K 棒索引範圍：趨勢線、通道、支撐壓力都照這段畫與算 */
  viewRange?: { from: number; to: number };
  /** 使用者縮放／左右平移後回報目前看得到的範圍 */
  onVisibleRangeChange?: (range: { from: number; to: number }) => void;
  /** 換股、換週期時值會變：重設可見範圍回預設 */
  viewKey?: string;
  /** 市場別（決定價位跳動單位） */
  market?: string;
}

const timeOf = (date: string): Time => `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}` as Time;

const colorKeyOf = (colors: ThemeColors): string =>
  [colors.background, colors.foreground, colors.border, colors.mutedForeground, colors.card, ...Object.values(colors.chart)].join('|');

/** 右側價格刻度只留三個有效位數：9.85、10.5、205、1.2k、20k，刻度不會寬到吃掉圖。 */
export function compactPrice(value: number): string {
  if (!Number.isFinite(value)) return '';
  const abs = Math.abs(value);
  if (abs >= 1000) {
    const text = (value / 1000).toPrecision(4);
    return `${text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text}k`;
  }
  if (abs >= 100) return `${Math.round(value)}`;
  return value.toPrecision(3);
}

/** 點選 K 棒時顯示的完整價位：不轉 k、不四捨五入成整數，有小數照實顯示兩位。 */
export function fullPrice(value: number): string {
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * 100) / 100;
  const digits = Number.isInteger(rounded) ? 0 : 2;
  return rounded.toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
}

export const percentile = (values: (number | null)[]): (number | null)[] => {
  const valid = values.filter((value): value is number => value !== null && Number.isFinite(value)).slice().sort((a, b) => a - b);
  if (!valid.length) return values;
  const min = valid[0];
  const max = valid[valid.length - 1];
  return values.map(value => (value === null || !Number.isFinite(value) ? null : max === min ? 50 : ((value - min) / (max - min)) * 100));
};

/** 線上的記號：錨點是線連哪兩根、碰到的點是它為什麼站得住、破線那一根是失效的位置。 */
export interface ChartMark {
  index: number;
  kind: 'anchor' | 'touch' | 'break';
  above?: boolean;
  color?: string;
}

/** 時間軸高度（lightweight-charts 的固定值），標籤定位要扣掉 */
const AXIS_H = 26;

const priceText = (value: number, market?: string): string => fmtTickPrice(market, value);

/**
 * 主圖與技術副圖畫在「同一張圖」裡：共用一條時間軸，K 棒與副圖的柱子一根對一根，
 * 不會因為兩張圖的右側刻度寬度不同而左右錯開。
 * 趨勢線、通道、支撐壓力、布林與記號另外用一層 effect 更新，縮放／平移時只換線、不重建整張圖。
 */
export function StockChart({ bars, upperLine, lowerLine, mas = [], layers, visibleBars, colors, maxHeight = 0, fib = null, channel = null, boll = null, supportResistance = null, logScale = false, trendGear = null, onCycleGear, periodLabel, onCyclePeriod, onToggleLog, primaryLine = null, marks = [], upIsRed = true, viewRange, onVisibleRangeChange, viewKey = '', market = '' }: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const holderRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<any>(null);
  const candleRef = useRef<any>(null);
  const overlaySeriesRef = useRef<any[]>([]);
  const overlayPriceLinesRef = useRef<any[]>([]);
  const rangeRef = useRef<{ from: number; to: number } | null>(null);
  const prevLenRef = useRef(0);
  const onRangeRef = useRef(onVisibleRangeChange);
  onRangeRef.current = onVisibleRangeChange;
  const bandRef = useRef({ low: 0, high: 0 });
  const [box, setBox] = useState({ width: 0, height: 0, mainH: 0 });
  const [chartNonce, setChartNonce] = useState(0);
  const [hoverBar, setHoverBar] = useState<{ index: number; y: number } | null>(null);
  // 副圖圖例排序：長按標籤拖曳把常看的列移到上面，順序存 localStorage，下次打開照舊
  const [layerOrder, setLayerOrder] = useState<string[]>(() => loadLegendOrder('tech-analysis:chart-layer-order'));
  const orderedLayers = applySavedOrder(layers, layerOrder);
  const layerDrag = useLongPressDrag((key, _clientX, clientY) => {
    const labels = wrapRef.current?.querySelectorAll<HTMLElement>('[data-legend-key]');
    if (!labels?.length) return;
    let target = 0;
    labels.forEach(el => {
      if (el.dataset.legendKey === key) return;
      const rect = el.getBoundingClientRect();
      if (clientY > rect.top + rect.height / 2) target++;
    });
    const keys = orderedLayers.map(layer => layer.key);
    const next = reorderKeys(keys, key, target);
    if (next.join('|') !== keys.join('|')) {
      setLayerOrder(next);
      saveLegendOrder('tech-analysis:chart-layer-order', next);
    }
  });

  const paletteKey = colorKeyOf(colors);
  const maKey = mas.map(ma => `${ma.key}:${ma.values.length}:${ma.values[ma.values.length - 1] ?? ''}`).join('|');
  const dataKey = orderedLayers.map(layer => `${layer.key}:${layer.unified ? 1 : 0}:${(layer.series ?? []).map(series => {
    let count = 0;
    let last: number | null = null;
    for (const value of series.values) {
      if (value !== null && Number.isFinite(value)) { count++; last = value; }
    }
    return `${series.kind ?? 'line'}/${series.values.length}/${count}/${last}`;
  }).join('|')}`).join(',');
  const barsKey = `${bars.length}:${bars[bars.length - 1]?.date ?? ''}:${bars[bars.length - 1]?.close ?? ''}`;
  const logKey = logScale ? 'log' : 'lin';
  const layerCount = orderedLayers.length;

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (!width) return;
      let mainH = Math.round((width * 9) / 16);
      if (maxHeight && mainH > maxHeight) mainH = maxHeight;
      const band = Math.max(60, Math.min(125, Math.round(mainH * 0.39)));
      const subH = layerCount ? band * Math.min(layerCount, 3) + 4 * (Math.min(layerCount, 3) - 1) : 0;
      setBox(previous => (previous.width === width && previous.mainH === mainH && previous.height === mainH + subH
        ? previous
        : { width, height: mainH + subH, mainH }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [maxHeight, layerCount]);

  // 換股、換週期：重設可見範圍回預設
  useEffect(() => {
    rangeRef.current = null;
    prevLenRef.current = 0;
  }, [viewKey]);

  // 主圖：只在資料、版型、外觀變動時重建
  useEffect(() => {
    const el = holderRef.current;
    if (!el || !bars.length || !box.width || !box.height) return;
    const upColor = upIsRed ? colors.chart.cherryRed : colors.chart.mintGreen;
    const downColor = upIsRed ? colors.chart.mintGreen : colors.chart.cherryRed;
    const totalH = box.height;
    const mainShare = box.mainH / totalH;

    const formatPrice = (price: number) => {
      const { low, high } = bandRef.current;
      const pad = high > low ? (high - low) * 0.06 : 0;
      return (!low || price < low - pad || price > high + pad ? (low ? '' : compactPrice(price)) : compactPrice(price));
    };

    const chart = createChart(el, {
      width: box.width,
      height: totalH,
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
      rightPriceScale: { borderColor: colors.border, scaleMargins: { top: 0.03, bottom: 1 - mainShare + 0.005 } },
      timeScale: { borderColor: colors.border, rightOffset: 3, fixLeftEdge: false },
      localization: { priceFormatter: formatPrice },
      autoSize: false,
    });
    if (logScale) chart.priceScale('right').applyOptions({ mode: PriceScaleMode.Logarithmic });
    chartRef.current = chart;
    overlaySeriesRef.current = [];
    overlayPriceLinesRef.current = [];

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
    candle.setData(bars.map(bar => {
      const data: any = {
        time: timeOf(bar.date),
        open: bar.open || bar.close,
        high: bar.high,
        low: bar.low,
        close: bar.close,
      };
      if (bar.live) {
        const edge = bar.close >= (bar.open || bar.close) ? upColor : downColor;
        data.color = 'transparent';
        data.borderColor = edge;
        data.wickColor = edge;
      }
      return data;
    }));

    for (const ma of mas) {
      const series = chart.addLineSeries({
        color: ma.color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      series.setData(bars
        .map((bar, index) => ({ time: timeOf(bar.date), value: ma.values[index] }))
        .filter((point): point is { time: Time; value: number } => point.value !== null && Number.isFinite(point.value)) as any);
    }

    // 副圖：每列一個隱藏刻度，各自佔主圖下面的一段高度
    const totalWeight = orderedLayers.reduce((sum, layer) => sum + Math.max(1, layer.weight ?? 1), 0) || 1;
    const subStart = mainShare;
    const subSpan = 1 - mainShare;
    let cursor = 0;
    orderedLayers.forEach((layer, index) => {
      const weight = Math.max(1, layer.weight ?? 1);
      const pad = subSpan > 0 ? Math.min(0.012, 3 / totalH) : 0;
      const bandTop = subStart + (cursor / totalWeight) * subSpan + pad;
      const bandBottom = subStart + ((cursor + weight) / totalWeight) * subSpan - pad;
      const span = Math.max(0, bandBottom - bandTop);
      cursor += weight;

      if (layer.stacked && layer.series?.length) {
        const parts = layer.series;
        const stacked = chart.addCustomSeries(createStackedBarsView(), {
          priceScaleId: `sub-${index}`,
          priceLineVisible: false,
          lastValueVisible: false,
        });
        stacked.priceScale().applyOptions({ scaleMargins: { top: bandTop, bottom: 1 - bandBottom }, visible: false });
        stacked.setData(bars.map((bar, i) => ({
          time: timeOf(bar.date),
          values: parts.map(part => part.values[i]),
          colors: parts.map(part => part.colors?.[i] ?? part.color),
        })) as any);
        return;
      }

      layer.series?.forEach((spec, order) => {
        const scaleId = spec.ownScale ? `sub-${index}-${order}` : `sub-${index}`;
        const slice = spec.subBand ?? { top: 0, bottom: 0 };
        const margins = {
          top: bandTop + span * slice.top,
          bottom: 1 - (bandBottom - span * slice.bottom),
        };
        const values = spec.normalize || layer.unified ? percentile(spec.values) : spec.values;

        if (spec.kind === 'histogram') {
          const series = chart.addHistogramSeries({
            color: spec.color,
            priceScaleId: scaleId,
            priceLineVisible: false,
            lastValueVisible: false,
          });
          series.priceScale().applyOptions({ scaleMargins: margins, visible: false });
          series.setData(values.map((value, i) => ({
            time: timeOf(bars[i].date),
            value,
            color: spec.colors?.[i] ?? spec.color,
          })).filter((point): point is { time: Time; value: number; color: string } => point.value !== null) as any);
          return;
        }

        const series = chart.addLineSeries({
          color: spec.color,
          lineWidth: 2,
          priceScaleId: scaleId,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        series.priceScale().applyOptions({ scaleMargins: margins, visible: false });
        series.setData(values.map((value, i) => ({ time: timeOf(bars[i].date), value })).filter((point): point is { time: Time; value: number } => point.value !== null) as any);
        for (const guide of layer.guides ?? []) {
          series.createPriceLine({
            price: guide,
            color: colors.border,
            lineWidth: 1,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: false,
            title: '',
          });
        }
      });
    });

    // 可見範圍：第一次照預設顯示根數，之後重建時保留使用者目前的縮放位置
    const total = bars.length;
    const prevLen = prevLenRef.current;
    let initialRange = rangeRef.current;
    if (initialRange && prevLen && initialRange.to >= prevLen - 1) {
      const width = Math.max(19, initialRange.to - initialRange.from);
      initialRange = { from: Math.max(0, total - 1 - width), to: total - 1 };
    }
    if (initialRange) {
      rangeRef.current = { from: Math.max(0, Math.min(total - 1, initialRange.from)), to: Math.max(0, Math.min(total - 1, initialRange.to)) };
    }
    prevLenRef.current = total;
    let suppress = true;
    chart.timeScale().setVisibleLogicalRange(initialRange
      ? { from: rangeRef.current!.from, to: rangeRef.current!.to + 1 }
      : { from: Math.max(0, total - visibleBars), to: total + 2 });
    const suppressTimer = window.setTimeout(() => { suppress = false; }, 80);

    let debounce = 0;
    const handler = (range: { from: number; to: number } | null) => {
      if (!range || suppress) return;
      window.clearTimeout(debounce);
      debounce = window.setTimeout(() => {
        if (!Number.isFinite(range.from) || !Number.isFinite(range.to)) return;
        const len = bars.length;
        const from = Math.max(0, Math.min(len - 1, Math.floor(range.from)));
        const to = Math.max(from, Math.min(len - 1, Math.ceil(range.to)));
        const prev = rangeRef.current;
        if (prev && prev.from === from && prev.to === to) return;
        rangeRef.current = { from, to };
        onRangeRef.current?.({ from, to });
      }, 100);
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler);

    // 十字線抓住每一根 K 棒：只有點在 K 棒本身（水平對到該根、垂直落在最高到最低價之間）才選取，
    // 點到空白或 K 棒上下方不帶出數字；資訊列顯示完整的開高低收。
    let lockedIndex: number | null = null;
    let lastSnap = -1;
    const barIndexAt = (point: any): number | null => {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      if (point.x < 0 || point.x > box.width || point.y < 0 || point.y > box.mainH + 2) return null;
      const logical = Number(chart.timeScale().coordinateToLogical(point.x));
      if (!Number.isFinite(logical)) return null;
      if (logical < -0.5 || logical > bars.length - 1 + 0.5) return null;
      const idx = Math.max(0, Math.min(bars.length - 1, Math.round(logical)));
      const bar = bars[idx];
      const highY = candle.priceToCoordinate(bar.high);
      const lowY = candle.priceToCoordinate(bar.low);
      if (highY === null || lowY === null || !Number.isFinite(Number(highY)) || !Number.isFinite(Number(lowY))) return null;
      const top = Math.min(Number(highY), Number(lowY)) - 2;
      const bottom = Math.max(Number(highY), Number(lowY)) + 2;
      if (point.y < top || point.y > bottom) return null;
      return idx;
    };
    const handleCrosshair = (param: any) => {
      const point = param?.point;
      const index = barIndexAt(point);
      if (index === null) {
        if (lockedIndex === null) {
          setHoverBar(null);
          lastSnap = -1;
        }
        return;
      }
      const bar = bars[index];
      const y = candle.priceToCoordinate(bar.close);
      if (y === null || !Number.isFinite(Number(y))) return;
      setHoverBar(prev => (prev && prev.index === index && Math.abs(prev.y - Number(y)) < 0.01 ? prev : { index, y: Number(y) }));
      if (lastSnap !== index) {
        lastSnap = index;
        try { chart.setCrosshairPosition(bar.close, timeOf(bar.date), candle); } catch { /* ignore */ }
      }
    };
    chart.subscribeCrosshairMove(handleCrosshair);

    const handleClick = (param: any) => {
      const point = param?.point;
      const index = barIndexAt(point);
      if (index === null) {
        if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
          lockedIndex = null;
          lastSnap = -1;
          setHoverBar(null);
          try { chart.clearCrosshairPosition(); } catch { /* ignore */ }
        }
        return;
      }
      const bar = bars[index];
      const y = candle.priceToCoordinate(bar.close);
      if (y === null || !Number.isFinite(Number(y))) return;
      lockedIndex = index;
      lastSnap = index;
      setHoverBar({ index, y: Number(y) });
      try { chart.setCrosshairPosition(bar.close, timeOf(bar.date), candle); } catch { /* ignore */ }
    };
    chart.subscribeClick(handleClick);

    setChartNonce(nonce => nonce + 1);

    return () => {
      window.clearTimeout(suppressTimer);
      window.clearTimeout(debounce);
      try { chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler); } catch { /* ignore */ }
      try { chart.unsubscribeCrosshairMove(handleCrosshair); } catch { /* ignore */ }
      try { chart.unsubscribeClick(handleClick); } catch { /* ignore */ }
      try { chart.clearCrosshairPosition(); } catch { /* ignore */ }
      setHoverBar(null);
      chartRef.current = null;
      candleRef.current = null;
      overlaySeriesRef.current = [];
      overlayPriceLinesRef.current = [];
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paletteKey, maKey, dataKey, barsKey, logKey, box.width, box.height, box.mainH, upIsRed, viewKey, visibleBars, layerCount]);

  // 疊加層：趨勢線、通道、布林、支撐壓力、斐波那契與記號；滑動時只換這一層，不重建圖表
  useEffect(() => {
    const chart = chartRef.current;
    const candle = candleRef.current;
    if (!chart || !candle || !bars.length) return;
    for (const series of overlaySeriesRef.current) {
      try { chart.removeSeries(series); } catch { /* ignore */ }
    }
    overlaySeriesRef.current = [];
    for (const line of overlayPriceLinesRef.current) {
      try { candle.removePriceLine(line); } catch { /* ignore */ }
    }
    overlayPriceLinesRef.current = [];

    const rangeFrom = Math.max(0, Math.min(bars.length - 1, viewRange?.from ?? Math.max(0, bars.length - visibleBars)));
    const rangeTo = Math.max(rangeFrom, Math.min(bars.length - 1, viewRange?.to ?? bars.length - 1));
    let priceLow = Infinity;
    let priceHigh = -Infinity;
    for (let i = rangeFrom; i <= rangeTo; i++) {
      const bar = bars[i];
      if (Number.isFinite(bar?.low)) priceLow = Math.min(priceLow, bar.low);
      if (Number.isFinite(bar?.high)) priceHigh = Math.max(priceHigh, bar.high);
    }
    if (!Number.isFinite(priceLow) || !Number.isFinite(priceHigh)) return;
    bandRef.current = { low: priceLow, high: priceHigh };
    const pricePad = priceHigh > priceLow ? (priceHigh - priceLow) * 0.06 : 0;
    const inside = (value: number) => value >= priceLow - pricePad && value <= priceHigh + pricePad;

    const addSeries = (options: any) => {
      const series = chart.addLineSeries(options);
      overlaySeriesRef.current.push(series);
      return series;
    };

    const addTrendLine = (line: TrendLine | null, color: string, opt: { primary: boolean; solid?: boolean }) => {
      if (!line) return;
      const valueAt = (index: number) => line.a.price + line.slope * (index - line.a.index);
      let start = Math.max(rangeFrom, line.a.index);
      let end = Math.min(line.brokenAt ?? rangeTo, rangeTo, bars.length - 1);
      while (start <= end && !inside(valueAt(start))) start++;
      while (end >= start && !inside(valueAt(end))) end--;
      if (end - start < 1) return;
      const confirmed = (line.touches ?? 0) >= 3 || !!opt.solid;
      const lineSeries = addSeries({
        color,
        lineWidth: opt.primary ? 3 : 1,
        lineStyle: confirmed ? LineStyle.Solid : LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
      lineSeries.setData([
        { time: timeOf(bars[start].date), value: valueAt(start) },
        { time: timeOf(bars[end].date), value: valueAt(end) },
      ]);
    };

    const lineColor = colors.chart.orchidMagenta;
    if (primaryLine) {
      addTrendLine(upperLine, lineColor, { primary: primaryLine === 'upper' });
      addTrendLine(lowerLine, lineColor, { primary: primaryLine === 'lower' });
    } else {
      addTrendLine(upperLine, lineColor, { primary: true, solid: true });
      addTrendLine(lowerLine, lineColor, { primary: true, solid: true });
    }

    // 記號：錨點、碰到的點、破線那一根
    try {
      const data = marks
        .filter(mark => mark.index >= 0 && mark.index < bars.length)
        .slice()
        .sort((p, q) => p.index - q.index)
        .map(mark => ({
          time: timeOf(bars[mark.index].date),
          position: mark.above ? 'aboveBar' : 'belowBar',
          color: mark.color ?? colors.mutedForeground,
          shape: mark.kind === 'break' ? (mark.above ? 'arrowDown' : 'arrowUp') : 'circle',
          size: mark.kind === 'touch' ? 0.6 : 1,
        }));
      (candle as any).setMarkers(data);
    } catch {
      // 舊版 lightweight-charts 沒有 markers，線照畫
    }

    // 回歸通道：只畫在目前算的那一段
    if (channel && channel.to > channel.from) {
      const addChannelLine = (offset: number, style: LineStyle) => {
        const series = addSeries({
          color: colors.chart.turquoiseTeal,
          lineWidth: 1,
          lineStyle: style,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        series.setData([
          { time: timeOf(bars[channel.from].date), value: channel.intercept + offset },
          { time: timeOf(bars[channel.to].date), value: channel.intercept + channel.slope * (channel.to - channel.from) + offset },
        ]);
      };
      addChannelLine(channel.sigma, LineStyle.Dashed);
      addChannelLine(0, LineStyle.Solid);
      addChannelLine(-channel.sigma, LineStyle.Dashed);
    }

    // 布林通道：中線實線、上下軌虛線
    if (boll) {
      const points = (values: (number | null)[]) => bars
        .map((bar, index) => ({ time: timeOf(bar.date), value: values[index] }))
        .filter((point): point is { time: Time; value: number } => point.value !== null && point.value !== undefined && Number.isFinite(point.value));
      const midSeries = addSeries({ color: colors.chart.oceanBlue, lineWidth: 1, lineStyle: LineStyle.Solid, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      midSeries.setData(points(boll.mid) as any);
      const upSeries = addSeries({ color: colors.chart.oceanBlue, lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      upSeries.setData(points(boll.upper) as any);
      const lowSeries = addSeries({ color: colors.chart.oceanBlue, lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      lowSeries.setData(points(boll.lower) as any);
    }

    // 支撐壓力：水平價位線（落在目前價格帶裡的才畫）
    if (supportResistance) {
      const addLevel = (price: number, touches: number, title: string, color: string) => {
        if (!inside(price)) return;
        const line = candle.createPriceLine({
          price,
          color,
          lineWidth: touches >= 2 ? 2 : 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title,
        });
        overlayPriceLinesRef.current.push(line);
      };
      for (const level of supportResistance.supports) addLevel(level.price, level.touches, `支撐 ${priceText(level.price, market)}${level.touches > 1 ? ` (${level.touches}次)` : ''}`, colors.chart.tangerineOrange);
      for (const level of supportResistance.resistances) addLevel(level.price, level.touches, `壓力 ${priceText(level.price, market)}${level.touches > 1 ? ` (${level.touches}次)` : ''}`, colors.chart.cherryRed);
    }

    // 斐波那契回檔：水平線畫在右側價位刻度上
    if (fib) {
      for (const level of fib.levels) {
        if (!inside(level.price)) continue;
        const golden = level.ratio === 0.618;
        const line = candle.createPriceLine({
          price: level.price,
          color: colors.chart.sunsetOrange,
          lineWidth: golden ? 2 : 1,
          lineStyle: level.ratio === 0.236 || level.ratio === 0.786 ? LineStyle.Dotted : LineStyle.Solid,
          axisLabelVisible: level.ratio === 0.382 || level.ratio === 0.5 || golden,
          title: `${Math.round(level.ratio * 1000) / 10}%`,
        });
        overlayPriceLinesRef.current.push(line);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chartNonce, barsKey, paletteKey, upperLine, lowerLine, primaryLine, marks, fib, channel, boll, supportResistance, viewRange, visibleBars]);

  // 標題列疊在每一列的最上面，每列的文字可以分段上色
  const totalWeight = orderedLayers.reduce((sum, layer) => sum + Math.max(1, layer.weight ?? 1), 0) || 1;
  const mainShare = box.height ? box.mainH / box.height : 1;
  let labelCursor = 0;
  const bandTops = orderedLayers.map(layer => {
    const top = mainShare + (labelCursor / totalWeight) * (1 - mainShare);
    labelCursor += Math.max(1, layer.weight ?? 1);
    return top;
  });

  const hoveredBar = hoverBar && bars[hoverBar.index] ? bars[hoverBar.index] : null;
  const hoveredPrev = hoverBar && hoverBar.index > 0 ? bars[hoverBar.index - 1] : null;
  const hoveredChange = hoveredBar && hoveredPrev ? hoveredBar.close - hoveredPrev.close : null;
  const hoveredPct = hoveredChange !== null && hoveredPrev && hoveredPrev.close > 0 ? (hoveredChange / hoveredPrev.close) * 100 : null;
  const upColor = upIsRed ? colors.chart.cherryRed : colors.chart.mintGreen;
  const downColor = upIsRed ? colors.chart.mintGreen : colors.chart.cherryRed;
  const hoveredDate = hoveredBar && hoveredBar.date.length === 8
    ? `${hoveredBar.date.slice(0, 4)}/${hoveredBar.date.slice(4, 6)}/${hoveredBar.date.slice(6, 8)}`
    : hoveredBar?.date ?? '';

  return (
    <div className="w-full">
      <div ref={wrapRef} className="relative w-full">
      <div ref={holderRef} style={{ height: box.height || undefined }} />
      {hoverBar && hoveredBar && (
        <div
          className="pointer-events-none absolute right-0 z-20 -translate-y-1/2 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none tabular-nums shadow-sm"
          style={{ top: hoverBar.y, backgroundColor: colors.foreground, color: colors.background }}
        >
          {fullPrice(hoveredBar.close)}
        </div>
      )}
      {!!box.height && (periodLabel !== undefined || trendGear !== null || onToggleLog) && (
        <div className="absolute z-10 flex flex-col items-end gap-[3px]" style={{ right: 2, bottom: 3 }}>
          {periodLabel !== undefined && onCyclePeriod && (
            <button
              type="button"
              onClick={onCyclePeriod}
              aria-label={`週期 ${periodLabel}，按一次換下一個`}
              title="日線 → 週線 → 月線，按一次換下一個"
              className="rounded-full border border-[var(--border)] bg-[var(--background)] px-[6px] py-[3px] text-[10px] leading-none text-[var(--foreground)] transition-opacity active:opacity-60"
            >
              {periodLabel}
            </button>
          )}
          {trendGear !== null && onCycleGear && (
            <button
              type="button"
              onClick={onCycleGear}
              aria-label="趨勢線檔位，按一次換下一檔"
              title={`趨勢線檔位：${TREND_GEARS[trendGear].name}——${TREND_GEARS[trendGear].note}。按一次換下一檔（自動→波段→標準→短線）；檔位只管多快認錯，不會換一條線`}
              className="rounded-full border border-[var(--foreground)] bg-[var(--foreground)] px-[6px] py-[3px] text-[10px] font-medium leading-none text-[var(--background)] transition-opacity active:opacity-60"
            >
              {TREND_GEARS[trendGear].name}
            </button>
          )}
          {onToggleLog && (
            <button
              type="button"
              onClick={onToggleLog}
              aria-label="對數座標"
              title="對數座標：長期圖看的是「漲幾 %」而不是「漲幾元」，長期成長股才畫得出貼得住的線"
              aria-pressed={logScale}
              className={`rounded-full border px-[6px] py-[3px] text-[10px] leading-none transition-opacity active:opacity-60 ${logScale ? 'border-[var(--foreground)] bg-[var(--foreground)] font-medium text-[var(--background)]' : 'border-[var(--border)] bg-[var(--background)] text-[var(--muted-foreground)]'}`}
            >
              對數
            </button>
          )}
        </div>
      )}
      {!!box.height && orderedLayers.map((layer, index) => (
        <span
          key={layer.key}
          data-legend-key={layer.key}
          title="長按拖曳排序：把常看的移到上面"
          {...layerDrag.handlers(layer.key)}
          className={`absolute left-1 z-10 inline-block max-w-[calc(100%-8px)] touch-none select-none overflow-hidden text-ellipsis whitespace-nowrap rounded bg-[var(--background)] px-1 py-[1px] text-[10px] leading-none ${layerDrag.draggingKey === layer.key ? 'cursor-grabbing opacity-70 ring-1 ring-[var(--foreground)]' : 'cursor-grab'}`}
          style={{ top: Math.round(bandTops[index] * (box.height - AXIS_H)) + 2, color: layer.labelColor ?? 'var(--muted-foreground)' }}
        >
          {layer.parts
            ? layer.parts.map((part, partIndex) => (
              <span key={partIndex} style={{ color: part.color ?? 'var(--muted-foreground)' }}>{part.text}</span>
            ))
            : layer.label}
        </span>
      ))}
      </div>
      {hoveredBar && (
        <div className="mt-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1 text-[11px] leading-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[var(--foreground)]">
            <span className="font-mono text-[var(--muted-foreground)]">{hoveredDate}</span>
            <span>開 <span className="font-mono tabular-nums">{fullPrice(hoveredBar.open)}</span></span>
            <span>高 <span className="font-mono tabular-nums">{fullPrice(hoveredBar.high)}</span></span>
            <span>低 <span className="font-mono tabular-nums">{fullPrice(hoveredBar.low)}</span></span>
            <span>收 <span className="font-mono tabular-nums">{fullPrice(hoveredBar.close)}</span></span>
            {hoveredChange !== null && hoveredPct !== null && (
              <span className="font-mono tabular-nums" style={{ color: hoveredChange >= 0 ? upColor : downColor }}>
                {hoveredChange >= 0 ? '+' : ''}{fullPrice(hoveredChange)}（{hoveredPct >= 0 ? '+' : ''}{hoveredPct.toFixed(2)}%）
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}