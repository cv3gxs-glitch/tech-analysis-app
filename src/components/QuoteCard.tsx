import { useEffect, useState } from 'react';
import { fetchTwseQuote } from '../data/twse';
import { yahooQuote } from '../data/yahoo';
import { isUSMarket } from '../data/time';
import { fmtTickPrice } from '../lib/tickFormat';

interface Props {
  itemId?: string;
  item: { market: string; symbol: string; name: string };
}

interface QuoteView {
  price: number | null;
  changePercent: number | null;
  name: string;
}

/** 自選清單每一列的報價卡：代號、名稱、現價與漲跌幅（台股走交易所 MIS、美股走 Yahoo） */
export function QuoteCard({ item }: Props) {
  const [quote, setQuote] = useState<QuoteView | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        let next: QuoteView | null = null;
        if (item.market === 'TWSE' || item.market === 'TPEX') {
          const raw = await fetchTwseQuote(item.market, item.symbol);
          if (raw) next = { price: raw.price, changePercent: raw.changePercent, name: raw.name || item.name };
        } else if (isUSMarket(item.market)) {
          const raw = await yahooQuote(item.market, item.symbol);
          next = { price: raw.price, changePercent: raw.changePercent, name: raw.name || item.name };
        }
        if (!cancelled && next) setQuote(next);
      } catch {
        // 抓不到報價時列表照樣顯示代號與名稱
      }
    };
    void load();
    const timer = window.setInterval(load, 10000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [item.market, item.symbol, item.name]);

  const upIsRed = !isUSMarket(item.market);
  const change = quote?.changePercent ?? null;
  const tone = change === null ? 'text-[var(--muted-foreground)]' : change > 0
    ? (upIsRed ? 'text-[var(--chart-cherryRed)]' : 'text-[var(--chart-mintGreen)]')
    : change < 0
      ? (upIsRed ? 'text-[var(--chart-mintGreen)]' : 'text-[var(--chart-cherryRed)]')
      : 'text-[var(--muted-foreground)]';

  return (
    <div className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <span className="font-mono text-sm font-semibold text-[var(--foreground)]">{item.symbol}</span>
          <span className="ml-1.5 truncate text-xs text-[var(--muted-foreground)]">{quote?.name || item.name}</span>
        </div>
        <span className="shrink-0 text-xs font-medium tabular-nums text-[var(--foreground)]">{fmtTickPrice(item.market, quote?.price ?? null)}</span>
      </div>
      <div className="mt-0.5 flex items-center justify-between text-[11px]">
        <span className="text-[var(--muted-foreground)]">{item.market === 'TWSE' ? '上市' : item.market === 'TPEX' ? '上櫃' : item.market === 'ESB' ? '興櫃' : item.market}</span>
        <span className={`tabular-nums ${tone}`}>
          {change === null ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(2)}%`}
        </span>
      </div>
    </div>
  );
}
