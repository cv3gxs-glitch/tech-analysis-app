import { useState } from 'react';
import type { DecisionGate, GateDir, GateRow } from '../lib/gate';

/** 閘門燈號：通過用方向色（做多紅、做空綠），等待用警示色，不判斷用灰色 */
const dotClass = (gate: GateRow, dir: GateDir): string => {
  if (gate.state === 'pass') return dir === 'short' ? 'bg-[var(--chart-mintGreen)]' : 'bg-[var(--chart-cherryRed)]';
  if (gate.state === 'wait') return 'bg-[var(--warning)]';
  return 'bg-[var(--muted-foreground)]/40';
};

const verdictClass = (gate: GateRow, dir: GateDir): string => {
  if (gate.state === 'pass') return dir === 'short' ? 'text-[var(--chart-mintGreen)]' : 'text-[var(--chart-cherryRed)]';
  if (gate.state === 'wait') return 'text-[var(--warning)]';
  return 'text-[var(--muted-foreground)]';
};

const badgeClass = (decision: DecisionGate): string => {
  if (decision.badge === '條件到齊') {
    return decision.dir === 'short'
      ? 'border-[var(--chart-mintGreen)] text-[var(--chart-mintGreen)]'
      : 'border-[var(--chart-cherryRed)] text-[var(--chart-cherryRed)]';
  }
  if (decision.badge === '等位置' || decision.badge === '等時機') return 'border-[var(--warning)] text-[var(--warning)]';
  return 'border-[var(--border)] text-[var(--muted-foreground)]';
};

/**
 * 今日決策預設只留標題、狀態標籤與一句結論；三個閘門與停損收在卡片裡，
 * 要追細節再點開。底部原本那段規則與資料說明不再顯示。
 */
export function DecisionCard({ decision }: { decision: DecisionGate }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="rounded-lg border border-[var(--border)] bg-[var(--card)]">
      {/* 整條標題列就是開關：不再多一列按鈕，收起時仍然看得到標籤與結論 */}
      <header
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setOpen(value => !value);
          }
        }}
        className="flex cursor-pointer select-none items-center justify-between gap-3 border-b border-[var(--border)] px-[5px] py-[5px]"
      >
        <div>
          <h3 className="text-sm font-semibold text-[var(--foreground)]">今日決策</h3>
          <p className="text-xs text-[var(--muted-foreground)]">日線定方向、位置管追不追、60 分等時機</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeClass(decision)}`}>{decision.badge}</span>
          <span aria-hidden className="text-[10px] text-[var(--muted-foreground)]">{open ? '▴' : '▾'}</span>
        </div>
      </header>

      <div className="space-y-3 px-[5px] py-[5px]">
        <p className="text-sm font-medium leading-6 text-[var(--foreground)]">{decision.headline}</p>

        {/* 觀察層級提醒（量價背離）：永遠看得到，但不改變上面的結論 */}
        {decision.observations.map(text => (
          <p key={text} className="rounded-md border border-[var(--warning)]/50 px-[5px] py-[5px] text-xs leading-5 text-[var(--warning)]">{text}</p>
        ))}

        {open && (
          <>
            <div className="max-h-[38vh] space-y-2.5 overflow-y-auto">
              {decision.gates.map(gate => (
                <div key={gate.key} className="flex items-start gap-2">
                  <span className={`mt-[6px] h-2 w-2 shrink-0 rounded-full ${dotClass(gate, decision.dir)}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="text-xs text-[var(--muted-foreground)]">{gate.name}</span>
                      <span className={`text-sm font-semibold ${verdictClass(gate, decision.dir)}`}>{gate.verdict}</span>
                    </div>
                    <div className="text-sm leading-5 text-[var(--foreground)]">{gate.detail}</div>
                    {gate.stat && <div className="text-xs leading-5 text-[var(--muted-foreground)]">{gate.stat}</div>}
                  </div>
                </div>
              ))}
            </div>

            {decision.stopText && (
              <div className="rounded-md bg-[var(--accent)] px-[5px] py-[5px] text-sm font-medium text-[var(--foreground)]">{decision.stopText}</div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
