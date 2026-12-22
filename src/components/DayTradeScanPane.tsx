import { useCallback, useEffect, useRef, useState } from 'react';
import { marketData, type ThemeColors } from '@cubelv/sdk';
import { toBar, type Bar } from '../lib/indicators';
import { computeFourLines } from '../lib/intraday';
import { buildDayTradeCheck, coarseDayTradeCount, dayTradeShortText, type DayTradeCheck, type DayTradeQuote, type DayTradeSide, type DayTradeThresholds } from '../lib/daytrade';
import { fmtTickPrice } from '../lib/tickFormat';
import { DayTradeCheckBody, dayTradeDirColor } from './DayTradeCheckCard';

export interface ScanStock {
  market: string;
  symbol: string;
  name: string;
}

interface ScanRow {
  stock: ScanStock;
  price: number;
  changePercent: number;
  check: DayTradeCheck;
}

interface Props {
  colors: ThemeColors;
  thresholds: DayTradeThresholds;
  existingKeys: Set<string>;
  onAdd: (stock: ScanStock) => void;
}

const SCAN_LIMIT = 20;
const STATUS_ORDER: Record<string, number> = { enter: 3, guard: 2, wait: 1, idle: 0 };

const decimalNumber = (value: any): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'object' && typeof value.unscaled === 'number') {
    if (value.scale === null || value.scale === undefined) return value.unscaled;
    return value.unscaled / Math.pow(10, Number(value.scale));
  }
  return null;
};

/** 把平台報價（大小寫鍵值可能不同）轉成當沖檢核需要的欄位。 */
function toLite(raw: any): DayTradeQuote {
  const price = typeof raw?.price === 'number' ? raw.price : decimalNumber(raw?.lastPrice);
  return {
    price: price !== null && Number.isFinite(price) ? price : null,
    open: decimalNumber(raw?.openPrice),
    high: decimalNumber(raw?.highPrice),
    low: decimalNumber(raw?.lowPrice),
    averagePrice: decimalNumber(raw?.averagePrice),
    totalVolume: typeof raw?.totalVolume === 'number' && Number.isFinite(raw.totalVolume) ? raw.totalVolume : null,
    yesterdayVolume: typeof raw?.yesterdayVolume === 'number' && Number.isFinite(raw.yesterdayVolume) ? raw.yesterdayVolume : null,
    outerVolume: typeof raw?.sides?.outerVolume === 'number' ? raw.sides.outerVolume : null,
    innerVolume: typeof raw?.sides?.innerVolume === 'number' ? raw.sides.innerVolume : null,
    sidesDate: raw?.sides?.date ? String(raw.sides.date) : null,
    tradeDate: raw?.tradeDate ? String(raw.tradeDate) : null,
  };
}

const clockText = (ms: number): string => new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}).format(new Date(ms));

/** 全市場盤中候選：平台排行取候選池 → 多檔報價粗篩 → 前 20 檔抓 1 分鐘 K 做完整五項檢核。 */
export function DayTradeScanPane({ colors, thresholds, existingKeys, onAdd }: Props) {
  const [rows, setRows] = useState<ScanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState(0);
  const [sideTab, setSideTab] = useState<DayTradeSide>('long');
  const [expandedKey, setExpandedKey] = useState('');
  const genRef = useRef(0);

  const run = useCallback(async () => {
    const gen = ++genRef.current;
    setLoading(true);
    setError('');
    try {
      const calls: Promise<any>[] = [];
      for (const market of ['TWSE', 'TPEX']) {
        calls.push(marketData.rankings(market as any, { sort: 'changePercent', order: 'desc', limit: 30 }));
        calls.push(marketData.rankings(market as any, { sort: 'changePercent', order: 'asc', limit: 30 }));
        calls.push(marketData.rankings(market as any, { sort: 'turnover', order: 'desc', limit: 30 }));
      }
      const settled = await Promise.allSettled(calls);
      const pool = new Map<string, ScanStock & { changePercent: number; price: number }>();
      for (const result of settled) {
        if (result.status !== 'fulfilled') continue;
        for (const row of (result.value?.rows ?? []) as any[]) {
          if (row.market !== 'TWSE' && row.market !== 'TPEX') continue;
          const key = `${row.market}:${row.symbol}`;
          if (pool.has(key)) continue;
          pool.set(key, {
            market: row.market,
            symbol: String(row.symbol),
            name: String(row.name || row.symbol),
            changePercent: Number(row.changePercent) || 0,
            price: Number(row.lastPrice) || 0,
          });
        }
      }
      if (!pool.size) {
        if (genRef.current === gen) { setRows([]); setUpdatedAt(Date.now()); setError('排行來源暫時抓不到資料（證交所即時介面無回應），稍後會自動重掃'); }
        return;
      }

      // 多檔報價（一次最多 50 檔）拿內外盤、開高低、均價與昨量
      const quoteMap = new Map<string, DayTradeQuote>();
      for (const market of ['TWSE', 'TPEX']) {
        const symbols = [...pool.values()].filter(item => item.market === market).map(item => item.symbol);
        for (let i = 0; i < symbols.length; i += 50) {
          try {
            const list = await marketData.quotes(market as any, symbols.slice(i, i + 50));
            for (const raw of (list ?? []) as any[]) quoteMap.set(`${market}:${raw.symbol}`, toLite(raw));
          } catch { /* 這批拿不到就略過 */ }
        }
      }
      if (genRef.current !== gen) return;

      // 粗篩：均價線、內外盤、量能、新高低四項，過得多的排前面，取前 20 檔抓 1 分鐘 K
      const scored = [...pool.values()].map(item => {
        const quote = quoteMap.get(`${item.market}:${item.symbol}`);
        const coarse = coarseDayTradeCount(quote, item.market, thresholds);
        const price = quote?.price ?? item.price;
        return { item, coarse, price };
      });
      scored.sort((a, b) => b.coarse.passed - a.coarse.passed || Math.abs(b.item.changePercent) - Math.abs(a.item.changePercent));
      const top = scored.slice(0, SCAN_LIMIT);

      const evaluated: ScanRow[] = [];
      let cursor = 0;
      const worker = async () => {
        while (cursor < top.length) {
          const current = top[cursor++];
          if (genRef.current !== gen) return;
          const item = current.item;
          try {
            const response = await marketData.history(item.market as any, item.symbol, { interval: '1m', limit: 500 });
            const bars = (((response as any)?.bars ?? []) as any[]).map(toBar).filter((bar: Bar) => bar.close > 0 && Number.isFinite(bar.ts));
            if (!bars.length) continue;
            const lines = computeFourLines(bars);
            const quote = quoteMap.get(`${item.market}:${item.symbol}`);
            const check = buildDayTradeCheck(bars, lines, quote, item.market, thresholds);
            if (!check.ok) continue;
            const price = quote?.price ?? bars[bars.length - 1].close;
            evaluated.push({ stock: { market: item.market, symbol: item.symbol, name: item.name }, price, changePercent: item.changePercent, check });
          } catch { /* 個別股票抓不到就略過 */ }
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (genRef.current !== gen) return;
      evaluated.sort((a, b) => (STATUS_ORDER[b.check.status] ?? 0) - (STATUS_ORDER[a.check.status] ?? 0) || b.check.passed - a.check.passed || Math.abs(b.changePercent) - Math.abs(a.changePercent));
      setRows(evaluated);
      setUpdatedAt(Date.now());
    } catch (err) {
      if (genRef.current === gen) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (genRef.current === gen) setLoading(false);
    }
  }, [thresholds]);

  useEffect(() => {
    void run();
    const timer = window.setInterval(() => { void run(); }, 60000);
    return () => {
      window.clearInterval(timer);
      genRef.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thresholds.orderFlowRatio, thresholds.volumeMultiple, thresholds.estimatedVolumeRatio, thresholds.openGuardMinutes, thresholds.maxChasePct, thresholds.targetRMultiple]);

  const longRows = rows.filter(row => row.check.side === 'long');
  const shortRows = rows.filter(row => row.check.side === 'short');
  const list = sideTab === 'long' ? longRows : shortRows;
  const dirColor = dayTradeDirColor(sideTab, 'TWSE', colors);
  const enterCount = (items: ScanRow[]) => items.filter(row => row.check.status === 'enter').length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-[5px] pb-24">
      <div className="mb-[5px] flex flex-wrap items-center gap-1.5">
        <div className="inline-flex rounded-md bg-[var(--accent)] p-0.5">
          {(['long', 'short'] as DayTradeSide[]).map(side => {
            const active = sideTab === side;
            const count = side === 'long' ? longRows.length : shortRows.length;
            return (
              <button
                key={side}
                type="button"
                onClick={() => setSideTab(side)}
                className={`rounded px-2 py-0.5 text-xs ${active ? 'bg-[var(--card)] font-medium text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'}`}
              >
                {side === 'long' ? '多方候選' : '空方候選'} {count}
              </button>
            );
          })}
        </div>
        <span className="text-[10px] text-[var(--muted-foreground)]">可進場 {enterCount(list)} 檔 · 每分鐘更新</span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-[10px] text-[var(--muted-foreground)]">
          {updatedAt > 0 && <span className="font-mono tabular-nums">{clockText(updatedAt)}</span>}
          <button type="button" onClick={() => { void run(); }} disabled={loading} className="text-[var(--primary)] disabled:opacity-50">
            {loading ? '掃描中…' : '重新掃描'}
          </button>
        </span>
      </div>

      {error && <div className="px-1 py-2 text-xs text-[var(--destructive)]">掃描失敗：{error}</div>}
      {!error && loading && !rows.length && (
        <div className="px-1 py-6 text-center text-xs text-[var(--muted-foreground)]">掃描全市場中，先抓排行與報價…</div>
      )}
      {!error && !loading && !rows.length && (
        <div className="rounded-md border border-dashed border-[var(--border)] px-3 py-3 text-xs leading-5 text-[var(--muted-foreground)]">
          目前沒有掃到候選。盤中每分鐘會用漲幅、跌幅、成交值排行重新找；休市時顯示最近一個交易日的結果。
        </div>
      )}

      <div className="space-y-[5px]">
        {list.map(row => {
          const key = `${row.stock.market}:${row.stock.symbol}`;
          const { check } = row;
          const expanded = expandedKey === key;
          const enter = check.status === 'enter';
          const rowDirColor = dayTradeDirColor(check.side, row.stock.market, colors);
          const exists = existingKeys.has(key);
          const upColor = row.stock.market === 'TWSE' || row.stock.market === 'TPEX' ? colors.chart.cherryRed : colors.chart.mintGreen;
          const downColor = row.stock.market === 'TWSE' || row.stock.market === 'TPEX' ? colors.chart.mintGreen : colors.chart.cherryRed;
          const changeColor = row.changePercent >= 0 ? upColor : downColor;
          return (
            <div key={key} className="rounded-lg border border-[var(--border)] bg-[var(--card)]">
              <div className="flex items-stretch">
                <button
                  type="button"
                  onClick={() => setExpandedKey(expanded ? '' : key)}
                  className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left"
                >
                  <div className="flex items-baseline gap-1.5">
                    <span className="shrink-0 font-mono text-xs font-semibold text-[var(--foreground)]">{row.stock.symbol}</span>
                    <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--muted-foreground)]">{row.stock.name}</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums" style={{ color: changeColor }}>{fmtTickPrice(row.stock.market, row.price)}</span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums" style={{ color: changeColor }}>
                      {row.changePercent > 0 ? '+' : ''}{row.changePercent.toFixed(2)}%
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline gap-1.5 text-[11px]">
                    {enter ? (
                      <span className="shrink-0 rounded px-1 text-[10px] font-medium" style={{ color: rowDirColor, backgroundColor: `${rowDirColor}22` }}>可進場</span>
                    ) : (
                      <span className="shrink-0 tabular-nums text-[var(--foreground)]">條件 {check.passed}/{check.total}</span>
                    )}
                    <span className="min-w-0 truncate text-[var(--muted-foreground)]">
                      {enter
                        ? check.levels ? `進場 ${fmtTickPrice(row.stock.market, check.levels.entryLow)}–${fmtTickPrice(row.stock.market, check.levels.entryHigh)} · 停損 ${fmtTickPrice(row.stock.market, check.levels.stop)} · 目標 ${fmtTickPrice(row.stock.market, check.levels.target)}` : ''
                        : check.missing.length ? `缺${check.missing.join('、')}` : dayTradeShortText(check)}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onAdd({ market: row.stock.market, symbol: row.stock.symbol, name: row.stock.name })}
                  disabled={exists}
                  title={exists ? '已在盯盤清單' : '加入盯盤清單'}
                  className="shrink-0 rounded-r-lg px-2.5 text-xs font-medium text-[var(--primary)] hover:bg-[var(--accent)] disabled:text-[var(--muted-foreground)]"
                >
                  {exists ? '已在' : '＋'}
                </button>
              </div>
              {expanded && (
                <div className="border-t border-[var(--border)] px-2 py-2">
                  <DayTradeCheckBody check={check} market={row.stock.market} colors={colors} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!loading && rows.length > 0 && list.length === 0 && (
        <div className="px-1 py-4 text-center text-xs text-[var(--muted-foreground)]">{sideTab === 'long' ? '多方' : '空方'}目前沒有候選，切到另一邊看看。</div>
      )}
      <div className="px-1 pt-1.5 text-[10px] leading-4 text-[var(--muted-foreground)]">
        候選池＝上市與上櫃漲幅前 30、跌幅前 30、成交值前 30 去重後，取前 {SCAN_LIMIT} 檔做完整檢核。圖上不畫圖，點一列展開條件。純提醒，不下單，不構成投資建議。
      </div>
    </div>
  );
}
