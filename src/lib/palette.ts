import type { ThemeColors } from '@cubelv/sdk';
import type { IndicatorKey } from './interpret';

/** 每個指標在圖上與表格左側色條的固定顏色。 */
export function indicatorColor(key: IndicatorKey, colors: ThemeColors): string {
  const chart = colors.chart;
  switch (key) {
    case 'ma5': return chart.oceanBlue;
    case 'ma20': return chart.tangerineOrange;
    case 'ma60': return chart.lavenderPurple;
    case 'kd': return chart.tangerineOrange;
    case 'rsi': return chart.lavenderPurple;
    case 'macd': return chart.oceanBlue;
    case 'bias': return chart.turquoiseTeal;
    case 'trend': return chart.orchidMagenta;
    case 'fib': return chart.sunsetOrange;
    case 'channel': return chart.turquoiseTeal;
    case 'boll': return chart.oceanBlue;
    case 'support': return chart.tangerineOrange;
    case 'volume': return chart.oceanBlue;
    case 'margin': return chart.tropicalCyan;
    case 'short': return chart.orchidMagenta;
    default: return chart.slateGrey;
  }
}
