import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, PluginTopbar, Tabs, TabsContent, TabsList, TabsTrigger, View, addWatchlistStock, marketData, toast, useGuestModeStore, useItemsByType, useWatchlist, useWatchlistGroups } from '@cubelv/sdk';
import { StockListPane } from './StockListPane';
import { AnalysisPane } from './AnalysisPane';
import { SettingsDialog } from '../components/SettingsDialog';
import { AboutDialog } from '../components/AboutDialog';
import { IntradayFourPane } from './IntradayFourPane';
import { GoldenPane } from './GoldenPane';
import { updateTechAnalysisConfig, useTechAnalysisConfig } from '../stores/techAnalysisConfigStore';
import { PICKABLE_MARKETS, marketLabel } from '../lib/markets';

interface Stock {
  market: string;
  symbol: string;
  name: string;
}

export class TechAnalysisFolderView extends View {
  getViewType() { return 'techanalysis-home'; }
  getDisplayText() { return '技術分析'; }
  renderComponent() { return <TechAnalysisHome />; }
}

/** 一打開就是整頁的技術分析；要換股從圖上的股號或判讀表旁的「＋」點開。 */
export function TechAnalysisHome() {
  const config = useTechAnalysisConfig() as any;
  const isGuest = useGuestModeStore(state => state.isGuestMode);
  const { groups, loading: groupsLoading, error: groupsError, local } = useWatchlistGroups();
  const [groupId, setGroupId] = useState('');
  const [selected, setSelected] = useState<Stock | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [tab, setTab] = useState<'tech' | 'intraday' | 'golden'>('tech');
  const [intradayAddOpen, setIntradayAddOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Stock[]>([]);
  const [searchError, setSearchError] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  const notes = useItemsByType<any>('NOTE');

  useEffect(() => {
    if (groups.length && !groups.some(group => group.id === groupId)) setGroupId(groups[0].id);
  }, [groups, groupId]);

  // 第一次打開時，把使用者自己在 AI 智能公司填過的四腦金鑰複製過來一次
  useEffect(() => {
    if (!config || config.keysMigrated === '1') return;
    
    // 確保只執行一次，並加入更嚴謹的判斷
    const fields = ['agnesKey', 'groqKey', 'cohereKey', 'nvidiaKey'];
    const hasExistingKeys = fields.some(field => String(config[field] || '').trim());
    
    if (hasExistingKeys) {
      void updateTechAnalysisConfig({ keysMigrated: '1' } as any);
      return;
    }

    const note = (notes as any[])?.find(item => item?.name === '_designplus_keys_internal');
    if (!note?.content) {
       void updateTechAnalysisConfig({ keysMigrated: '1' } as any);
       return;
    }

    try {
      const parsed = JSON.parse(note.content);
      const patch: any = { keysMigrated: '1' };
      let found = false;
      for (const field of fields) {
        if (typeof parsed?.[field] === 'string' && parsed[field].trim()) {
           patch[field] = parsed[field].trim();
           found = true;
        }
      }
      if (found) {
         void updateTechAnalysisConfig(patch);
      } else {
         void updateTechAnalysisConfig({ keysMigrated: '1' } as any);
      }
    } catch (e) {
      console.error('Failed to migrate keys:', e);
      void updateTechAnalysisConfig({ keysMigrated: '1' } as any);
    }
  }, [config, notes]);

  const watchlistState = useWatchlist(groupId || undefined);
  // 自選股裡可能有期貨、加密貨幣這種這頁不支援的商品，先濾掉
  const watchlist = useMemo(
    () => (watchlistState.watchlist as unknown as Stock[]).filter(stock => PICKABLE_MARKETS.includes(stock.market)),
    [watchlistState.watchlist],
  );

  useEffect(() => {
    setSelected(null);
  }, [groupId]);

  useEffect(() => {
    if (!selected && watchlist.length) setSelected(watchlist[0]);
  }, [selected, watchlist]);

  // 輸入股號或名稱即時查詢（台股上市櫃興櫃、美股）
  useEffect(() => {
    const query = search.trim();
    if (!pickerOpen || !query) {
      setResults([]);
      setSearchError('');
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      marketData.symbols(query, { limit: 20 })
        .then(entries => {
          if (cancelled) return;
          setResults(entries
            .filter(entry => PICKABLE_MARKETS.includes(entry.market))
            .map(entry => ({ market: entry.market, symbol: entry.symbol, name: entry.name })));
          setSearchError('');
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setResults([]);
          setSearchError(error instanceof Error ? error.message : String(error));
        })
        .finally(() => { if (!cancelled) setSearching(false); });
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [search, pickerOpen]);

  const pick = (stock: Stock) => {
    setSelected(stock);
    setPickerOpen(false);
    setSearch('');
    setResults([]);
  };

  const openPicker = (focusSearch: boolean) => {
    setPickerOpen(true);
    setSearch('');
    setResults([]);
    setSearchError('');
    if (focusSearch) setTimeout(() => searchRef.current?.focus(), 60);
  };

  const query = search.trim();

  const listPane = (
    <StockListPane
      groups={groups}
      groupId={groupId}
      onGroupChange={setGroupId}
      watchlist={watchlist}
      loading={groupsLoading && !groups.length}
      error={groupsError || watchlistState.error}
      selectedKey={selected ? `${selected.market}:${selected.symbol}` : ''}
      onSelect={pick}
      local={local}
      compact
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Tabs value={tab} onValueChange={value => setTab(value as 'tech' | 'intraday' | 'golden')} className="flex min-h-0 min-w-0 flex-1 flex-col gap-0">
        <PluginTopbar
          title=""
          titlePrefix={(
            <TabsList variant="default" aria-label="頁面">
              <TabsTrigger value="tech" className="text-[var(--foreground)]">技術分析</TabsTrigger>
              <TabsTrigger value="intraday" className="text-[var(--foreground)]">盯盤清單</TabsTrigger>
              <TabsTrigger value="golden" className="text-[var(--foreground)]">黃金選股</TabsTrigger>
            </TabsList>
          )}
          hideMarkupButton
          shareActionPriority="menu"
          rightButtons={[
            { icon: 'settings' as const, onClick: () => setSettingsOpen(true), title: '設定' },
            {
              icon: 'plus' as const,
              onClick: () => { if (tab === 'intraday') setIntradayAddOpen(true); else openPicker(true); },
              title: tab === 'tech' ? '輸入股號或股票名稱' : '加入盯盤股',
            },
            { icon: 'info' as const, onClick: () => setAboutOpen(true), title: '關於', priority: 'menu' as const },
          ]}
        />
        <TabsContent value="tech" className="min-h-0 min-w-0 flex-1 overflow-hidden">
          {selected ? (
            <AnalysisPane
              stock={selected}
              config={config}
              onPickStock={() => openPicker(false)}
            />
          ) : (
            <div className="px-6 py-10 text-sm leading-6 text-[var(--muted-foreground)]">
              {watchlist.length
                ? '讀取自選股中…'
                : '自選清單是空的。按右上角「＋」輸入股號或名稱，找到後按「＋自選」就會加進來。'}
              {listPane}
            </div>
          )}
        </TabsContent>
        <TabsContent value="intraday" className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <IntradayFourPane config={config} addOpen={intradayAddOpen} onAddOpenChange={setIntradayAddOpen} />
        </TabsContent>
        <TabsContent value="golden" className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <GoldenPane onPickStock={stock => { setSelected(stock); setTab('tech'); }} />
        </TabsContent>
      </Tabs>

      <Dialog
        open={pickerOpen}
        onOpenChange={open => {
          setPickerOpen(open);
          if (!open) { setSearch(''); setResults([]); setSearchError(''); }
        }}
      >
        <DialogContent className="max-w-md p-0">
          <DialogHeader className="px-3 pb-1.5 pt-3">
            <DialogTitle>換股</DialogTitle>
          </DialogHeader>
          <div className="px-3 pb-2">
            <input
              ref={searchRef}
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="輸入股號或名稱，例如 2330、台積電、AAPL"
              className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 text-sm text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]"
            />
          </div>

          {query ? (
            <div className="max-h-[55vh] min-h-[8rem] overflow-y-auto pb-2">
              {searching && <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">查詢中…</div>}
              {!searching && searchError && <div className="px-3 py-2 text-xs text-[var(--destructive)]">{searchError}</div>}
              {!searching && !searchError && !results.length && (
                <div className="px-3 py-4 text-center text-xs text-[var(--muted-foreground)]">找不到符合的代號或名稱</div>
              )}
              {!searching && results.map(stock => (
                <div key={`${stock.market}:${stock.symbol}`} className="flex w-full items-center gap-1 px-2 hover:bg-[var(--accent)]">
                  <button
                    type="button"
                    onClick={() => pick(stock)}
                    className="flex min-w-0 flex-1 items-center gap-2 px-1 py-2 text-left"
                  >
                    <span className="w-[4.5rem] shrink-0 font-mono text-sm font-semibold text-[var(--foreground)]">{stock.symbol}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-[var(--foreground)]">{stock.name}</span>
                    <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">{marketLabel(stock.market)}</span>
                  </button>
                  <button
                    type="button"
                    title="加入自選清單"
                    onClick={() => {
                      const added = addWatchlistStock(stock);
                      toast(added ? `${stock.symbol} ${stock.name} 已加入自選清單` : '這檔已經在自選清單裡');
                    }}
                    className="shrink-0 rounded-md border border-[var(--border)] px-1.5 py-0.5 text-[10px] text-[var(--muted-foreground)] hover:border-[var(--primary)] hover:text-[var(--primary)]"
                  >
                    ＋自選
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="h-[50vh] max-h-[460px] min-h-0">{listPane}</div>
          )}
        </DialogContent>
      </Dialog>

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        config={config}
        isGuest={isGuest}
        onSaved={() => undefined}
      />

      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
    </div>
  );
}
