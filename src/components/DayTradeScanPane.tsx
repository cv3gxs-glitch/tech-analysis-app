import { useCallback, useEffect, useRef, useState } from 'react';
import type { ThemeColors } from '@cubelv/sdk';
import { buildDailyPool, scanPool, type PoolRowResult } from '../data/daytradePool';
import { dayTradeShortText, type DayTradeSide } from '../lib/daytradeCandidate';
import { fmtTickPrice } from '../lib/tickFormat';
import { DayTradeCheckBody, dayTradeDirColor } from './DayTradeCheckCard';

export interface ScanStock {
  market: string;
  symbol: string;
  name: string;
}

interface Props {
  colors: ThemeColors;
  existingKeys: Set<string>;
  onAdd: (stock: ScanStock) => void;
}

const STATUS_ORDER: Record<string, number> = { enter: 3, guard: 2, wait: 1, idle: 0 };

const clockText = (ms: number): string => new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}).format(new Date(ms));

/** 每日當沖標的池前 50：先分多空，每檔只檢核自己那邊；通知掃的也是這一池。 */
export function DayTradeScanPane({ colors, existingKeys, onAdd }: Props) {
  const [rows, setRows] = useState<PoolRowResult[]>([]);
  const [substitute, setSubstitute] = useState(false);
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
      const pool = await buildDailyPool();
      if (genRef.current !== gen) return;
      setSubstitute(pool.substitute);
      if (!pool.entries.length) {
        setRows([]);
        setUpdatedAt(Date.now());
        setError('排行來源暫時抓不到資料，稍後會自動重掃');
        return;
      }
      const results = await scanPool(pool);
      if (genRef.current !== gen) return;
      results.sort((a, b) =>
        (STATUS_ORDER[b.check.status] ?? 0) - (STATUS_ORDER[a.check.status] ?? 0)
        || b.check.passed - a.check.passed
        || Math.abs(b.changePercent ?? 0) - Math.abs(a.changePercent ?? 0));
      setRows(results);
      setUpdatedAt(Date.now());
    } catch (err) {
      if (genRef.current === gen) setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (genRef.current === gen) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void run();
    const timer = window.setInterval(() => { void run(); }, 60000);
    return () => {
      window.clearInterval(timer);
      genRef.current++;
    };
  }, [run]);

  const longRows = rows.filter(row => row.side === 'long');
  const shortRows = rows.filter(row => row.side === 'short');
  const list = sideTab === 'long' ? longRows : shortRows;
  const enterCount = (items: PoolRowResult[]) => items.filter(row => row.check.status === 'enter').length;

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
                {side === 'long' ? '多方標的' : '空方標的'} {count}
              </button>
            );
          })}
        </div>
        <span className="text-[10px] text-[var(--muted-foreground)]">
          前 50 檔{substitute ? '（替代池）' : ''} · 可進場 {enterCount(list)} 檔 · 每分鐘更新
        </span>
        <span className="ml-auto inline-flex items-center gap-1.5 text-[10px] text-[var(--muted-foreground)]">
          {updatedAt > 0 && <span className="font-mono tabular-nums">{clockText(updatedAt)}</span>}
          <button type="button" onClick={() => { void run(); }} disabled={loading} className="text-[var(--primary)] disabled:opacity-50">
            {loading ? '掃描中…' : '重新掃描'}
          </button>
        </span>
      </div>

      {substitute && rows.length > 0 && (
        <div className="px-1 pb-1 text-[10px] leading-4 text-[var(--muted-foreground)]">
          今日活性篩選資料不足，先用成交金額前段 50 檔替代，明日自動重算。
        </div>
      )}
      {error && <div className="px-1 py-2 text-xs text-[var(--destructive)]">掃描失敗：{error}</div>}
      {!error && loading && !rows.length && (
        <div className="px-1 py-6 text-center text-xs text-[var(--muted-foreground)]">建立今日標的池中，先抓排行與日 K…</div>
      )}
      {!error && !loading && !rows.length && (
        <div className="rounded-md border border-dashed border-[var(--border)] px-3 py-3 text-xs leading-5 text-[var(--muted-foreground)]">
          目前沒有掃到標的，稍後會自動重掃。
        </div>
      )}

      <div className="space-y-[5px]">
        {list.map(row => {
          const key = `${row.entry.market}:${row.entry.symbol}`;
          const { check } = row;
          const expanded = expandedKey === key;
          const enter = check.status === 'enter';
          const rowDirColor = dayTradeDirColor(check.side, row.entry.market, colors);
          const exists = existingKeys.has(key);
          const changeColor = (row.changePercent ?? 0) >= 0 ? colors.chart.cherryRed : colors.chart.mintGreen;
          return (
            <div key={key} className="rounded-lg border border-[var(--border)] bg-[var(--card)]">
              <div className="flex items-stretch">
                <button
                  type="button"
                  onClick={() => setExpandedKey(expanded ? '' : key)}
                  className="min-w-0 flex-1 rounded-lg px-2 py-1.5 text-left"
                >
                  <div className="flex items-baseline gap-1.5">
                    <span className="shrink-0 font-mono text-xs font-semibold text-[var(--foreground)]">{row.entry.symbol}</span>
                    <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--muted-foreground)]">{row.entry.name}</span>
                    <span className="shrink-0 font-mono text-xs tabular-nums" style={{ color: changeColor }}>
                      {row.price !== null ? fmtTickPrice(row.entry.market, row.price) : '—'}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums" style={{ color: changeColor }}>
                      {row.changePercent !== null ? `${row.changePercent > 0 ? '+' : ''}${row.changePercent.toFixed(2)}%` : '—'}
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
                        ? check.levels ? `進場 ${fmtTickPrice(row.entry.market, check.levels.entryLow)}–${fmtTickPrice(row.entry.market, check.levels.entryHigh)} · 停損 ${fmtTickPrice(row.entry.market, check.levels.stop)} · 目標 ${fmtTickPrice(row.entry.market, check.levels.target)}` : ''
                        : check.missing.length ? check.missing[0] : dayTradeShortText(check)}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onAdd({ market: row.entry.market, symbol: row.entry.symbol, name: row.entry.name })}
                  disabled={exists}
                  title={exists ? '已在盯盤清單' : '加入盯盤清單'}
                  className="shrink-0 rounded-r-lg px-2.5 text-xs font-medium text-[var(--primary)] hover:bg-[var(--accent)] disabled:text-[var(--muted-foreground)]"
                >
                  {exists ? '已在' : '＋'}
                </button>
              </div>
              {expanded && (
                <div className="border-t border-[var(--border)] px-2 py-2">
                  <DayTradeCheckBody check={check} market={row.entry.market} colors={colors} />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!loading && rows.length > 0 && list.length === 0 && (
        <div className="px-1 py-4 text-center text-xs text-[var(--muted-foreground)]">{sideTab === 'long' ? '多方' : '空方'}目前沒有標的，切到另一邊看看。</div>
      )}
      <div className="px-1 pt-1.5 text-[10px] leading-4 text-[var(--muted-foreground)]">
        標的池＝上市成交金額前 240＋上櫃前 120，排除 ETF／權證，前一交易日活性篩選取前 50；先分多空再檢核，當沖通知只掃這 50 檔。純提醒，不下單，不構成投資建議。
      </div>
    </div>
  );
}
