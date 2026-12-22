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
 * 手機直式排版：名稱＋數值一行，狀態與方向解析全文換行顯示、不橫向捲動、不截斷；
 * 點列展開歷史勝率那段完整解析。右邊的眼睛才是開關，兩個動作分開放。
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
        <span className="text-[10px] text-[var(--muted-foreground)]">點列展開歷史解析・眼睛＝開關</span>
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

      {/* 判讀列：手機寬度直式排，解析文案全文換行。舊版 620px 橫向表格把狀態／方向／歷史
          擠到畫面外，截圖上只剩被眼睛欄切掉的半句，看起來像解析文案消失。 */}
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
              className="cursor-pointer select-none px-[8px] py-[7px] text-[12px] leading-5 transition-colors hover:bg-[var(--accent)]/50"
              {...pointerHandlers(() => pressRow(row.key, true))}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pressRow(row.key, true); } }}
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-3.5 w-0.5 shrink-0 rounded-full" style={{ background: color }} />
                <span className="shrink-0 font-semibold text-[var(--foreground)]">{row.name}</span>
                <span className={`min-w-0 flex-1 break-words font-mono tabular-nums ${toneClass}`}>{row.value}</span>
                <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">{open ? '收起' : '歷史解析'}</span>
                <button
                  type="button"
                  aria-label="關掉這條指標"
                  title="關掉：圖上不再畫這條"
                  onPointerDown={event => event.stopPropagation()}
                  onPointerUp={event => event.stopPropagation()}
                  onClick={event => { event.stopPropagation(); pressSwitch(row.key); }}
                  className="-my-1 shrink-0 rounded p-1.5 text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                >
                  {renderIcon('eye', { className: 'size-4', 'aria-hidden': true })}
                </button>
              </div>
              <p className="mt-0.5 break-words pl-[10px] text-[var(--foreground)]">{row.state}</p>
              {row.direction && row.direction !== '—' && (
                <p className="break-words pl-[10px] text-[var(--muted-foreground)]">{row.direction}</p>
              )}
              {open && <p className="mt-1 break-words pl-[10px] text-[var(--muted-foreground)]">{row.stat}</p>}
            </div>
          );
        })}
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
