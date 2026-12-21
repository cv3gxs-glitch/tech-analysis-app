/** 記憶體＋本機快取：同一個資料在時效內不重複打資料來源（FinMind 免費額度有限）。 */

interface Entry {
  at: number;
  value: unknown;
}

const mem = new Map<string, Entry>();

export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
  options?: { persist?: boolean },
): Promise<T> {
  const now = Date.now();
  const existing = mem.get(key);
  if (existing && now - existing.at < ttlMs) return existing.value as T;

  if (options?.persist && typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw) as Entry;
        if (saved && typeof saved.at === 'number' && now - saved.at < ttlMs) {
          mem.set(key, saved);
          return saved.value as T;
        }
      }
    } catch {
      // 本機快取壞了或滿了就當作沒有，直接重抓
    }
  }

  const value = await loader();
  const entry: Entry = { at: now, value };
  mem.set(key, entry);
  if (options?.persist && typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(entry));
    } catch {
      // 超過配額就不存本機，記憶體裡仍有
    }
  }
  return value;
}

export function clearMemoryCache(prefix?: string): void {
  if (!prefix) {
    mem.clear();
    return;
  }
  for (const key of [...mem.keys()]) {
    if (key.startsWith(prefix)) mem.delete(key);
  }
}
