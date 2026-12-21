/**
 * 圖例排序：使用者長按拖曳把常看的線移到前面（左邊／上面），順序存在 localStorage。
 * 純函數與存取分開，排序邏輯可以直接寫測試。
 */

/** 照存下來的順序排；存檔裡沒有的新項目接在後面（照原本順序），已不存在的 key 丟掉。 */
export function applySavedOrder<T extends { key: string }>(items: T[], saved: string[]): T[] {
  const byKey = new Map(items.map(item => [item.key, item]));
  const ordered: T[] = [];
  for (const key of saved) {
    const item = byKey.get(key);
    if (item) {
      ordered.push(item);
      byKey.delete(key);
    }
  }
  for (const item of items) {
    if (byKey.has(item.key)) ordered.push(item);
  }
  return ordered;
}

/** 把 fromKey 移到 toIndex（最終位置）；索引超出範圍就夾在頭尾，key 不存在就原樣回傳。 */
export function reorderKeys(keys: string[], fromKey: string, toIndex: number): string[] {
  const from = keys.indexOf(fromKey);
  if (from < 0) return [...keys];
  const next = [...keys];
  next.splice(from, 1);
  const to = Math.max(0, Math.min(next.length, Math.round(toIndex)));
  next.splice(to, 0, fromKey);
  return next;
}

export function loadLegendOrder(storageKey: string): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(storageKey);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLegendOrder(storageKey: string, keys: string[]): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(storageKey, JSON.stringify(keys));
  } catch {
    // 存不進去（隱私模式等）就只在這次畫面生效，不擋操作
  }
}
