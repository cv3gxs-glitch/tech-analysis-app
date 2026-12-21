import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { renderIcon, type ThemeColors } from '@cubelv/sdk';
import type { IndicatorKey, IndicatorRow } from '../lib/interpret';
import { indicatorColor } from '../lib/palette';

interface Props {
  rows: IndicatorRow[];
  active: ReadonlySet<IndicatorKey>;
  colors: ThemeColors;
  onToggle: (key: IndicatorKey) => void;
  /** 台股紅漲綠跌（預設）、美股綠漲紅跌 */
  upIsRed?: boolean;
}

/**
 * 技術指標判讀。分成兩區：畫在圖上的排上面、沒畫的收在下面，一眼就知道這張圖在講什麼。
 * 點文字＝展開或收起完整判讀（收起時只留到第一句，歷史勝率那段要點開才看）；
 * 右邊的眼睛才是開關。兩個動作分開放，點下去東西才不會跳來跳去。
 */
export function IndicatorTable({ rows, active, colors, onToggle, upIsRed = true }: Props) {
  const down = useRef<{ x: number; y: number } | null>(null);
  const [expanded, setExpanded] = useState<Set<IndicatorKey>>(() => new Set());
  // 膠囊列右邊還有東西時才淡出，不然排得剛剛好會讓人以為只有這幾個
  const chipRef = useRef<HTMLDivElement | null>(null);
  const [moreRight, setMoreRight] = useState(false);
  const checkMore = () => {
    const el = chipRef.current;
    if (!el) return;
    setMoreRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  };
  useEffect(checkMore);

  // 順序沿用 rows 自己的固定順序（均線 → 主指標 → 趨勢 → 費波 → 支撐壓力 → 通道 → 布林 → 量 → 資券），
  // 不照開啟時間排；不然每次開關列表都在重排，下次要找回同一項又得重掃一遍。
  const onRows = rows.filter(row => active.has(row.key));
  const offRows = rows.filter(row => !active.has(row.key));
  const allOpen = onRows.length > 0 && onRows.every(row => expanded.has(row.key));

  const withExpand = (key: IndicatorKey, open: boolean) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (open) next.add(key); else next.delete(key);
      return next;
    });
  };

  /** 按眼睛：關掉的收進下面那區，打開的直接展開，馬上看到它的判讀。 */
  const pressSwitch = (key: IndicatorKey) => {
    if (!active.has(key)) withExpand(key, true);
    onToggle(key);
  };

  const pressRow = (key: IndicatorKey, isOn: boolean) => {
    if (isOn) withExpand(key, !expanded.has(key));
    else pressSwitch(key);
  };

  const pointerHandlers = (run: () => void) => ({
    onPointerDown: (event: ReactPointerEvent) => { down.current = { x: event.clientX, y: event.clientY }; },
    onPointerUp: (event: ReactPointerEvent) => {
      const start = down.current;
      down.current = null;
      if (start && Math.abs(event.clientX - start.x) < 8 && Math.abs(event.clientY - start.y) < 8) run();
    },
  });

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-[var(--border)] px-[5px] py-[5px]">
        <span className="text-xs font-semibold text-[var(--foreground)]">指標判讀</span>
        <span className="text-[10px] font-medium text-[var(--muted-foreground)]">已開啟 {onRows.length}</span>
        <span className="ml-auto hidden text-[11px] text-[var(--muted-foreground)] sm:inline">點文字＝展開判讀・眼睛＝開關</span>
        {onRows.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded(allOpen ? new Set() : new Set(onRows.map(row => row.key)))}
            className="ml-auto rounded px-1 text-[10px] text-[var(--muted-foreground)] hover:text-[var(--foreground)] sm:ml-0"
          >
            {allOpen ? '全部收起' : '全部展開'}
          </button>
        )}
      </div>

      {/* 判讀表：欄位固定寬、整表橫向捲動；第一欄（指標名）sticky 固定在左邊（≤80px），
          深色底＋右側陰影，捲到右邊也知道這一列在講哪個指標。眼睛欄 sticky 在右邊，不用捲過去才按得到。 */}
      <div className="overflow-x-auto [overscroll-behavior-x:contain] [scrollbar-width:thin]">
        <div className="min-w-[620px]">
          <div className="grid grid-cols-[76px_150px_190px_minmax(220px,1fr)_36px] items-center border-b border-[var(--border)]/60 text-[10px] font-medium text-[var(--muted-foreground)]">
            <span className="sticky left-0 z-10 bg-[var(--card)] px-[5px] py-[3px] shadow-[6px_0_10px_-4px_rgba(0,0,0,0.85)]">指標</span>
            <span className="px-[5px] py-[3px]">數值</span>
            <span className="px-[5px] py-[3px]">狀態</span>
            <span className="px-[5px] py-[3px]">方向與歷史（點列展開）</span>
            <span className="sticky right-0 z-10 bg-[var(--card)] px-[5px] py-[3px] text-center shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.85)]">開關</span>
          </div>
          <div className="divide-y divide-[var(--border)]/60">
            {onRows.map(row => {
              const open = expanded.has(row.key);
              const color = indicatorColor(row.key, colors);
              const toneClass = row.tone === 'up'
                ? (upIsRed ? 'text-[var(--chart-cherryRed)]' : 'text-[var(--chart-mintGreen)]')
                : row.tone === 'down'
                  ? (upIsRed ? 'text-[var(--chart-mintGreen)]' : 'text-[var(--chart-cherryRed)]')
                  : 'text-[var(--foreground)]';
              return (
                <div
                  key={row.key}
                  role="button"
                  tabIndex={0}
                  aria-expanded={open}
                  className="grid cursor-pointer select-none grid-cols-[76px_150px_190px_minmax(220px,1fr)_36px] items-start text-[11.5px] leading-5 transition-colors hover:bg-[var(--accent)]/50"
                  {...pointerHandlers(() => pressRow(row.key, true))}
                  onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pressRow(row.key, true); } }}
                >
                  <span className="sticky left-0 z-10 flex w-[76px] items-start gap-1 bg-[var(--card)] px-[5px] py-[5px] shadow-[6px_0_10px_-4px_rgba(0,0,0,0.85)]">
                    <span className="mt-[5px] h-3 w-0.5 shrink-0 rounded-full" style={{ background: color }} />
                    <span className="min-w-0 truncate font-semibold text-[var(--foreground)]" title={row.name}>{row.name}</span>
                  </span>
                  <span className={`px-[5px] py-[5px] font-mono tabular-nums ${toneClass}`}>{row.value}</span>
                  <span className="px-[5px] py-[5px] text-[var(--foreground)]">{row.state}</span>
                  <span className="px-[5px] py-[5px] text-[var(--muted-foreground)]">
                    {open ? `${row.direction}。${row.stat}` : '…'}
                  </span>
                  <span className="sticky right-0 z-10 flex justify-center bg-[var(--card)] px-[5px] py-[5px] shadow-[-6px_0_10px_-4px_rgba(0,0,0,0.85)]">
                    <button
                      type="button"
                      aria-label="關掉這條指標"
                      title="關掉：圖上不再畫這條"
                      onPointerDown={event => event.stopPropagation()}
                      onPointerUp={event => event.stopPropagation()}
                      onClick={event => { event.stopPropagation(); pressSwitch(row.key); }}
                      className="shrink-0 rounded p-0.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    >
                      {renderIcon('eye', { className: 'size-3.5', 'aria-hidden': true })}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 未開啟的收成一排膠囊：標題固定左邊不跟著滑，滑到後面還知道這排是什麼。
          右邊不預留留白，最後一顆自然被切掉，看得出還能往右滑。
          不設 touch-action，垂直手勢照樣交給整頁捲動，只吃橫的。 */}
      {offRows.length > 0 && (
        <div className="flex items-center gap-1.5 border-t border-[var(--border)]/60 bg-[var(--accent)]/40 py-[4px] pl-[5px]">
          <span className="shrink-0 text-[10px] font-medium text-[var(--muted-foreground)]">未開啟 {offRows.length}</span>
          <div
            ref={chipRef}
            onScroll={checkMore}
            style={moreRight ? { maskImage: 'linear-gradient(to right, var(--foreground) calc(100% - 22px), transparent)', WebkitMaskImage: 'linear-gradient(to right, var(--foreground) calc(100% - 22px), transparent)' } : undefined}
            className="flex min-w-0 flex-1 gap-1 overflow-x-auto [overscroll-behavior-x:contain] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {offRows.map(row => (
              <button
                key={row.key}
                type="button"
                onClick={() => pressSwitch(row.key)}
                className="flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full border border-[var(--border)] px-1.5 py-[2px] text-[11px] leading-4 text-[var(--muted-foreground)] transition-colors hover:border-[var(--foreground)]/40 hover:bg-[var(--accent)] hover:text-[var(--foreground)]"
              >
                <span className="shrink-0 opacity-70">{renderIcon('plus', { className: 'size-2.5', 'aria-hidden': true })}</span>
                {row.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
