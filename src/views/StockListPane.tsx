import { QuoteCard } from '../components/QuoteCard';
import { removeWatchlistStock } from '@cubelv/sdk';

interface Props {
  groups: { id: string; name: string }[];
  groupId: string;
  onGroupChange: (id: string) => void;
  watchlist: { market: string; symbol: string; name: string }[];
  loading: boolean;
  error: string;
  selectedKey: string;
  onSelect: (stock: { market: string; symbol: string; name: string }) => void;
  local?: boolean;
  /** 塞在換股對話框裡時不重複顯示「自選清單」標題 */
  compact?: boolean;
}

export function StockListPane({ groups, groupId, onGroupChange, watchlist, loading, error, selectedKey, onSelect, local, compact }: Props) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      {(!compact || groups.length > 1) && (
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
          {!compact && <span className="text-sm font-semibold">自選清單</span>}
          {groups.length > 1 && (
            <select
              className="ml-auto h-8 max-w-[150px] rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-xs text-[var(--foreground)]"
              value={groupId}
              onChange={event => onGroupChange(event.target.value)}
            >
              {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
            </select>
          )}
        </div>
      )}

      {local && <div className="border-b border-[var(--border)] px-3 py-2 text-xs leading-5 text-[var(--muted-foreground)]">目前是訪客模式，這份自選只存在這個瀏覽器。</div>}
      {error && <div className="px-3 py-2 text-xs text-[var(--destructive)]">{error}</div>}
      {loading && <div className="px-3 py-6 text-center text-xs text-[var(--muted-foreground)]">讀取自選清單…</div>}

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
        {!loading && !watchlist.length && (
          <div className="rounded-md border border-dashed border-[var(--border)] px-3 py-6 text-sm leading-6 text-[var(--muted-foreground)]">
            自選清單是空的。按右上角「＋」輸入股號或名稱，找到後按「＋自選」就會加進來。
          </div>
        )}
        {watchlist.map(stock => {
          const key = `${stock.market}:${stock.symbol}`;
          const selected = key === selectedKey;
          return (
            <div
              key={key}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(stock)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(stock); } }}
              className={`relative cursor-pointer rounded-lg transition-shadow ${selected ? 'ring-2 ring-[var(--primary)]' : 'ring-1 ring-transparent hover:ring-[var(--border)]'}`}
            >
              <QuoteCard itemId={key} item={{ market: stock.market, symbol: stock.symbol, name: stock.name }} />
              <button
                type="button"
                title="從自選清單移除"
                onClick={event => {
                  event.stopPropagation();
                  removeWatchlistStock(stock.market, stock.symbol);
                }}
                className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded text-[11px] text-[var(--muted-foreground)] hover:bg-[var(--accent)] hover:text-[var(--destructive)]"
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
