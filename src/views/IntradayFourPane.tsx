import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marketData, useQuotes, useThemeColors, useWatchlistGroups, useWatchlist, removeWatchlistStock } from '@cubelv/sdk';
import { type Bar } from '../lib/indicators';
import { type IntradayPeriod } from '../lib/intraday';
import { PICKABLE_MARKETS } from '../lib/markets';

interface Stock { market: string; symbol: string; name: string }

interface Props {
  config: any;
  addOpen: boolean;
  onAddOpenChange: (open: boolean) => void;
}

export function IntradayFourPane({ config, addOpen, onAddOpenChange }: Props) {
  const { groups } = useWatchlistGroups();
  const [groupId, setGroupId] = useState('');
  
  useEffect(() => {
    if (groups.length && !groupId) setGroupId(groups[0].id);
  }, [groups, groupId]);

  const watchState = useWatchlist(groupId || undefined);
  const allStocks = useMemo(() => 
    (watchState.watchlist as unknown as Stock[]).filter(stock => PICKABLE_MARKETS.includes(stock.market)),
    [watchState.watchlist]
  );

  const renderRow = (stock: Stock, removable: boolean) => (
    <div key={`${stock.market}:${stock.symbol}`} className="relative mb-2 p-2 border border-[var(--border)] rounded group">
      <div className="text-sm font-medium">{stock.name}</div>
      <div className="text-xs text-[var(--muted-foreground)]">{stock.symbol}</div>
      {removable && (
        <button 
          className="absolute right-2 top-2 text-[var(--muted-foreground)] hover:text-[var(--destructive)]"
          onClick={(e) => {
            e.stopPropagation();
            removeWatchlistStock(stock.market, stock.symbol);
          }}
        >
          ✕
        </button>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-1 overflow-y-auto p-2">
        {allStocks.map(stock => renderRow(stock, true))}
      </div>
    </div>
  );
}