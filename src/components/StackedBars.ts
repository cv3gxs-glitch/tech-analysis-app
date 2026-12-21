import type { CustomData, CustomSeriesOptions, CustomSeriesWhitespaceData, ICustomSeriesPaneRenderer, ICustomSeriesPaneView, PaneRendererCustomData, Time } from 'lightweight-charts';

/** 同一根柱子上疊幾段（成交量在最底、融資、融券往上疊） */
export interface StackedBarItem extends CustomData<Time> {
  /** 各段高度，加起來不超過 100 */
  values: (number | null)[];
  /** 每段的顏色 */
  colors: string[];
}

const DEFAULT_OPTIONS = { color: 'transparent', priceLineVisible: false, lastValueVisible: false } as unknown as CustomSeriesOptions;

class StackedBarsRenderer implements ICustomSeriesPaneRenderer {
  private data: PaneRendererCustomData<Time, StackedBarItem> | null = null;

  update(data: PaneRendererCustomData<Time, StackedBarItem> | null) {
    this.data = data;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  draw(target: any, priceConverter: (price: number) => number | null): void {
    const data = this.data;
    if (!data || !data.bars.length) return;
    target.useBitmapCoordinateSpace((scope: {
      context: CanvasRenderingContext2D;
      horizontalPixelRatio: number;
      verticalPixelRatio: number;
    }) => {
      const ctx = scope.context;
      const hr = scope.horizontalPixelRatio;
      const vr = scope.verticalPixelRatio;
      const width = Math.max(1, data.barSpacing * hr * 0.7);
      for (const bar of data.bars) {
        const item = bar.originalData;
        const left = bar.x * hr - width / 2;
        let bottom = 0;
        for (let index = 0; index < item.values.length; index++) {
          const value = item.values[index];
          if (value === null || !Number.isFinite(value) || value <= 0) continue;
          const topRaw = priceConverter(bottom + value);
          const bottomRaw = priceConverter(bottom);
          if (topRaw === null || bottomRaw === null) continue;
          const yTop = topRaw * vr;
          const yBottom = bottomRaw * vr;
          ctx.fillStyle = item.colors[index] ?? 'transparent';
          ctx.fillRect(left, Math.min(yTop, yBottom), width, Math.max(1, Math.abs(yTop - yBottom)));
          bottom += value;
        }
      }
    });
  }
}

/** 自訂序列：一個時間點一根柱子，裡面分成幾段疊起來。 */
export function createStackedBarsView(): ICustomSeriesPaneView<Time, StackedBarItem, CustomSeriesOptions> {
  const renderer = new StackedBarsRenderer();
  return {
    renderer: () => renderer,
    update: data => renderer.update(data),
    priceValueBuilder: () => [0, 100],
    isWhitespace: (data): data is CustomSeriesWhitespaceData<Time> => !(data as StackedBarItem).values,
    defaultOptions: () => DEFAULT_OPTIONS,
  };
}
