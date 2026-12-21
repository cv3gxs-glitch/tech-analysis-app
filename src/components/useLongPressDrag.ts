import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';

/**
 * 圖例標籤長按拖曳排序：按住約 0.35 秒才進入拖曳（震一下提示），
 * 之前滑動超過 10px 就取消，照常捲頁／平移圖表，不會誤觸。
 * 拖曳中每次移動回報座標，由呼叫端算要插到哪個位置。
 */
export function useLongPressDrag(onDrag: (key: string, clientX: number, clientY: number) => void) {
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  const start = useRef<{ x: number; y: number; pointerId: number; el: HTMLElement } | null>(null);
  const activeKey = useRef<string | null>(null);

  const clearTimer = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };

  const end = () => {
    clearTimer();
    start.current = null;
    activeKey.current = null;
    setDraggingKey(null);
  };

  const handlers = (key: string) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      const el = event.currentTarget;
      start.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, el };
      clearTimer();
      timer.current = window.setTimeout(() => {
        activeKey.current = key;
        setDraggingKey(key);
        try { el.setPointerCapture(start.current?.pointerId ?? event.pointerId); } catch { /* 抓不到就靠移動事件本身 */ }
        try { navigator.vibrate?.(12); } catch { /* 不支援震動就算了 */ }
      }, 350);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (activeKey.current === key) {
        event.preventDefault();
        onDrag(key, event.clientX, event.clientY);
        return;
      }
      const s = start.current;
      if (s && Math.hypot(event.clientX - s.x, event.clientY - s.y) > 10) clearTimer();
    },
    onPointerUp: end,
    onPointerCancel: end,
    onContextMenu: (event: ReactPointerEvent<HTMLElement>) => event.preventDefault(),
  });

  return { draggingKey, handlers };
}
