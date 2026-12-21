import { useState, type ReactNode } from 'react';
import { Button } from '@cubelv/sdk';
import type { AiVerdict, StatusTone } from '../lib/ai';
import { fmtTickPrice, isUsMarket } from '../lib/tickFormat';

interface Props {
  verdict: AiVerdict | null;
  loading: boolean;
  error: string;
  onRun: () => void;
  disabledReason?: string;
  market?: string;
}

const stanceClass = (stance: string): string =>
  stance.includes('多') ? 'text-[var(--chart-cherryRed)]' : stance.includes('空') ? 'text-[var(--chart-mintGreen)]' : 'text-[var(--muted-foreground)]';

/** 趨勢線四檔的小圓點：美股綠漲紅跌，台股紅漲綠跌 */
const gearDot = (dir: 'up' | 'down' | 'range', us: boolean): string =>
  dir === 'up' ? (us ? 'bg-[var(--chart-mintGreen)]' : 'bg-[var(--chart-cherryRed)]')
    : dir === 'down' ? (us ? 'bg-[var(--chart-cherryRed)]' : 'bg-[var(--chart-mintGreen)]')
      : 'bg-[var(--muted-foreground)]/50';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs font-semibold tracking-wide text-[var(--muted-foreground)]">{title}</div>
      <div className="space-y-1 text-sm leading-6 text-[var(--foreground)]">{children}</div>
    </div>
  );
}

const listOrNone = (items: string[], empty: string) =>
  items.length ? items.map((item, index) => <div key={`${index}-${item}`} className="flex gap-1.5"><span className="text-[var(--muted-foreground)]">•</span><span>{item}</span></div>) : <div className="text-[var(--muted-foreground)]">{empty}</div>;

export function AiVerdictCard({ verdict, loading, error, onRun, disabledReason, market }: Props) {
  const probs = verdict?.probabilities;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const us = isUsMarket(market);
  const toneText = (tone: StatusTone): string =>
    tone === 'up' ? (us ? 'text-[var(--chart-mintGreen)]' : 'text-[var(--chart-cherryRed)]')
      : tone === 'down' ? (us ? 'text-[var(--chart-cherryRed)]' : 'text-[var(--chart-mintGreen)]')
        : tone === 'none' ? 'text-[var(--muted-foreground)]'
          : 'text-[var(--foreground)]';
  const toggleRow = (key: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };
  const statusRows = verdict?.statusRows ?? [];
  const gridCols = 'grid grid-cols-[68px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-1';

  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--card)]">
      <header className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-[5px] py-[5px]">
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">三週期綜合判定</h3>
          <p className="text-xs text-[var(--muted-foreground)]">日、週、月一起看，不受上面切換的週期影響</p>
        </div>
        <Button size="sm" variant="outline" onClick={onRun} disabled={loading || !!disabledReason} title={disabledReason}>
          {loading ? '分析中…' : verdict ? '重新分析' : 'AI 分析'}
        </Button>
      </header>

      {!verdict && !loading && (
        <div className="px-[5px] py-[5px] text-sm text-[var(--muted-foreground)]">
          {error ? <span className="text-[var(--destructive)]">{error}</span> : '按「AI 分析」，把日、週、月三個週期的全部指標狀態、共振、背離與機率整理成一張判定卡。'}
        </div>
      )}
      {loading && (
        <div className="px-[5px] py-[5px] text-sm text-[var(--muted-foreground)]">正在讀取三個週期並請 AI 綜合判讀，需要一點時間…</div>
      )}

      {verdict && (
        <div className="space-y-4 px-[5px] py-[5px]">
          {verdict.summary && <p className="text-sm leading-6 text-[var(--foreground)]">{verdict.summary}</p>}

          <Section title="【三週期方向】">
            <div className="grid gap-2 sm:grid-cols-3">
              {verdict.periods.map(period => (
                <div key={period.period} className="rounded-md border border-[var(--border)] p-[5px]">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium">{period.period}</span>
                    <span className={`text-sm font-semibold ${stanceClass(period.stance)}`}>AI：{period.stance}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">規則分數 {period.score > 0 ? `+${period.score}` : period.score}</div>
                  {period.comment && <div className="mt-1 text-xs leading-5 text-[var(--muted-foreground)]">{period.comment}</div>}
                </div>
              ))}
            </div>
          </Section>

          {statusRows.length > 0 && (
            <Section title="【三週期指標狀態】">
              <div className="overflow-hidden rounded-md border border-[var(--border)]">
                <div className={`${gridCols} items-center border-b border-[var(--border)] bg-[var(--accent)]/50 py-1 text-[10px] font-medium text-[var(--muted-foreground)]`}>
                  <div className="px-1">指標</div>
                  {statusRows[0].cells.map(cell => (
                    <div key={cell.period} className="px-1">{cell.period}</div>
                  ))}
                </div>
                {statusRows.map(row => {
                  const open = expanded.has(row.key);
                  const note = verdict.indicatorNotes?.[row.key] ?? '';
                  return (
                    <div key={row.key} className="border-b border-[var(--border)]/50 last:border-b-0">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => toggleRow(row.key)}
                        className="w-full text-left transition-colors hover:bg-[var(--accent)]/30"
                      >
                        <div className={`${gridCols} items-start py-1`}>
                          <div className="flex items-start gap-0.5 px-1 text-[11px] font-semibold leading-4 text-[var(--foreground)]">
                            <span className="w-2 shrink-0 text-[var(--muted-foreground)]">{open ? '▾' : '▸'}</span>
                            <span className="min-w-0 break-words">{row.name}</span>
                          </div>
                          {row.cells.map(cell => (
                            <div key={cell.period} className="min-w-0 px-1">
                              <div className={`break-words text-[11px] font-medium leading-4 ${toneText(cell.tone)}`}>{cell.label}</div>
                              {cell.value && <div className="break-words font-mono text-[10px] leading-4 tabular-nums text-[var(--muted-foreground)]">{cell.value}</div>}
                            </div>
                          ))}
                        </div>
                      </button>
                      {open && (
                        <div className="space-y-1.5 rounded-md bg-[var(--accent)]/40 px-1.5 py-1.5 text-[11px] leading-5">
                          {row.cells.map(cell => (
                            <div key={cell.period}>
                              <div className="flex gap-1.5">
                                <span className="w-7 shrink-0 font-semibold text-[var(--muted-foreground)]">{cell.period}</span>
                                <span className="min-w-0 flex-1 text-[var(--foreground)]">{cell.detail}</span>
                              </div>
                              {cell.gears && (
                                <div className="ml-[34px] mt-1 space-y-0.5">
                                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] leading-4 text-[var(--muted-foreground)]">
                                    {cell.gears.map(gear => (
                                      <span key={gear.name} className="inline-flex items-start gap-1">
                                        <span className={`mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full ${gearDot(gear.dir, us)}`} />
                                        <span>{gear.name} {gear.text}</span>
                                      </span>
                                    ))}
                                  </div>
                                  {cell.gearSummary && <div className="text-[10px] leading-4 text-[var(--muted-foreground)]">四檔共識：{cell.gearSummary}</div>}
                                </div>
                              )}
                            </div>
                          ))}
                          {note && (
                            <div className="rounded bg-[var(--background)] px-1.5 py-1 text-[11px] leading-5 text-[var(--foreground)]">
                              <span className="font-semibold">AI：</span>{note}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="text-[10px] leading-4 text-[var(--muted-foreground)]">點任一列展開日、週、月的完整說明與 AI 比較。</div>
            </Section>
          )}

          <Section title="【指標共振】">{listOrNone(verdict.resonance, '三個週期內沒有明顯同向的指標組合。')}</Section>
          <Section title="【指標背離】">{listOrNone(verdict.divergence, '目前沒有偵測到價格與指標的頂／底背離。')}</Section>
          <Section title="【週期共振／衝突】"><div>{verdict.periodRelation}</div></Section>

          {probs && (
            <Section title="【機率】">
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--muted)]">
                <div className="h-full bg-[var(--chart-cherryRed)]" style={{ width: `${probs.up}%` }} />
                <div className="h-full bg-[var(--muted-foreground)]/40" style={{ width: `${probs.side}%` }} />
                <div className="h-full bg-[var(--chart-mintGreen)]" style={{ width: `${probs.down}%` }} />
              </div>
              <div className="mt-1 flex justify-between text-xs tabular-nums">
                <span className="text-[var(--chart-cherryRed)]">上漲 {probs.up}%</span>
                <span className="text-[var(--muted-foreground)]">盤整 {probs.side}%</span>
                <span className="text-[var(--chart-mintGreen)]">下跌 {probs.down}%</span>
              </div>
            </Section>
          )}

          {verdict.conclusion && (
            <div className="rounded-md bg-[var(--accent)] p-[5px] text-sm font-medium leading-6 text-[var(--foreground)]">結論：{verdict.conclusion}</div>
          )}

          {error && <p className="text-xs text-[var(--destructive)]">{error}</p>}
          <p className="text-xs leading-5 text-[var(--muted-foreground)]">
            機率以規則評分為基準，趨勢線方向一致時 AI 最多微調 ±10%、四檔讀到不同方向時只給 ±3%；內容是技術面統計，不構成投資建議。
            {verdict.mode === 'rule' ? '（這次顯示的是規則引擎結果）' : ''}
          </p>
        </div>
      )}
    </section>
  );
}
