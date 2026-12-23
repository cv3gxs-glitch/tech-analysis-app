import { renderIcon, type ThemeColors } from '@cubelv/sdk';
import type { DayTradeCheck } from '../lib/daytradeCandidate';
import { isUS } from '../lib/markets';
import { fmtTickPrice } from '../lib/tickFormat';

export const dayTradeDirColor = (side: 'long' | 'short', market: string, colors: ThemeColors): string => {
  const up = isUS(market) ? colors.chart.mintGreen : colors.chart.cherryRed;
  const down = isUS(market) ? colors.chart.cherryRed : colors.chart.mintGreen;
  return side === 'long' ? up : down;
};

interface BodyProps {
  check: DayTradeCheck;
  market: string;
  colors: ThemeColors;
  /** 候選頁展開時不需要再寫「還缺哪一項」那一行 */
  compact?: boolean;
}

/** 條件清單＋建議價位（不含標題列），條件卡與候選列展開共用。 */
export function DayTradeCheckBody({ check, market, colors, compact = false }: BodyProps) {
  if (!check.ok) {
    return <div className="text-xs text-[var(--muted-foreground)]">{check.reason || '資料不足'}</div>;
  }
  const dirColor = dayTradeDirColor(check.side, market, colors);
  const levels = check.levels;
  const showLevels = check.status === 'enter' && levels !== null;
  const rangeText = levels
    ? levels.entryLow === levels.entryHigh
      ? fmtTickPrice(market, levels.entryLow)
      : `${fmtTickPrice(market, levels.entryLow)}–${fmtTickPrice(market, levels.entryHigh)}`
    : '';
  return (
    <>
      <ul className="space-y-1">
        {check.items.map(item => {
          const passColor = item.pass === true ? dirColor : 'var(--muted-foreground)';
          return (
            <li key={item.key} className="flex items-baseline gap-1.5 text-xs leading-4">
              <span className="inline-flex w-3 shrink-0 items-center justify-center" style={{ color: passColor }} aria-hidden>
                {renderIcon(item.pass === true ? 'check' : item.pass === false ? 'x' : 'minus', { className: 'size-3' })}
              </span>
              <span className="min-w-0 flex-1 truncate text-[var(--foreground)]">{item.label}</span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted-foreground)]">{item.detail}</span>
            </li>
          );
        })}
      </ul>
      {showLevels && levels && (
        <div className="mt-2 grid grid-cols-3 gap-1">
          <div className="rounded bg-[var(--card)] px-1.5 py-1">
            <div className="text-[10px] leading-4 text-[var(--muted-foreground)]">進場區間</div>
            <div className="truncate font-mono text-xs tabular-nums text-[var(--foreground)]">{rangeText}</div>
          </div>
          <div className="rounded bg-[var(--card)] px-1.5 py-1">
            <div className="text-[10px] leading-4 text-[var(--muted-foreground)]">停損</div>
            <div className="font-mono text-xs tabular-nums text-[var(--foreground)]">{fmtTickPrice(market, levels.stop)}</div>
          </div>
          <div className="rounded bg-[var(--card)] px-1.5 py-1">
            <div className="text-[10px] leading-4 text-[var(--muted-foreground)]">目標</div>
            <div className="font-mono text-xs tabular-nums" style={{ color: dirColor }}>{fmtTickPrice(market, levels.target)}</div>
          </div>
        </div>
      )}
      {check.status === 'guard' && (
        <p className="mt-1.5 text-[11px] leading-4 text-[var(--muted-foreground)]">開盤 35 分鐘內先不發訊號，條件照算，{check.guardUntil} 過後才亮可進場。</p>
      )}
      {!compact && check.status === 'wait' && (
        <p className="mt-1.5 text-[11px] leading-4 text-[var(--foreground)]">
          {check.missing.length ? `還缺：${check.missing.join('、')}。先別進。` : '先別進。'}
        </p>
      )}
    </>
  );
}

interface CardProps {
  check: DayTradeCheck;
  market: string;
  colors: ThemeColors;
}

/** 選中股票圖表下方的「當沖條件」卡：標題列右邊是狀態徽章，全過才出現三格價位。 */
export function DayTradeCheckCard({ check, market, colors }: CardProps) {
  const dirColor = dayTradeDirColor(check.side, market, colors);
  if (!check.ok) {
    return (
      <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] p-2">
        <div className="text-xs leading-5 text-[var(--muted-foreground)]">當沖條件：{check.reason || '資料不足'}</div>
      </div>
    );
  }
  const enter = check.status === 'enter';
  const badgeColor = enter ? dirColor : 'var(--muted-foreground)';
  const badgeBg = enter ? `${dirColor}22` : 'var(--accent)';
  return (
    <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-semibold text-[var(--foreground)]">當沖條件</span>
        <span
          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
          style={{ color: dirColor, backgroundColor: `${dirColor}22` }}
        >
          {check.sideLabel}
        </span>
        <span className="text-[10px] tabular-nums text-[var(--muted-foreground)]">{check.passed}/{check.total}</span>
        <span
          className="ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium"
          style={{ color: badgeColor, backgroundColor: badgeBg }}
        >
          {check.statusLabel}
        </span>
      </div>
      <div className="mt-1.5">
        <DayTradeCheckBody check={check} market={market} colors={colors} />
      </div>
    </div>
  );
}
