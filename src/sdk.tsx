/**
 * 離線版介面與資料層的「兼容層」：原插件從 @cubelv/sdk 拿到的元件、主題色、自選清單、行情 hook，
 * 在這個 App 裡換成自己的一套實作，畫面程式碼不用改名字就能沿用。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
} from 'react';
import { marketData as dataApi, fetchTodayBarData } from './data/marketData';
import { fetchTwseQuotes } from './data/twse';
import { yahooQuotes, type RawQuote } from './data/yahoo';
import { finmindMarginRows } from './data/finmind';
import { isMarketOpen } from './data/time';
import { cached, clearMemoryCache } from './data/cache';

/* ───────────────────────── 主題色 ───────────────────────── */

export interface ThemeColors {
  background: string;
  foreground: string;
  card: string;
  cardForeground: string;
  border: string;
  muted: string;
  mutedForeground: string;
  primary: string;
  primaryForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  chart: {
    oceanBlue: string;
    tangerineOrange: string;
    lavenderPurple: string;
    turquoiseTeal: string;
    orchidMagenta: string;
    sunsetOrange: string;
    tropicalCyan: string;
    slateGrey: string;
    cherryRed: string;
    mintGreen: string;
  };
}

const THEME: ThemeColors = {
  background: '#0b0b0c',
  foreground: '#f4f4f5',
  card: '#141416',
  cardForeground: '#f4f4f5',
  border: '#2b2b30',
  muted: '#1c1c1f',
  mutedForeground: '#9a9aa3',
  primary: '#60a5fa',
  primaryForeground: '#0b1220',
  accent: '#1e2430',
  accentForeground: '#f4f4f5',
  destructive: '#f87171',
  chart: {
    oceanBlue: '#60a5fa',
    tangerineOrange: '#fb923c',
    lavenderPurple: '#a78bfa',
    turquoiseTeal: '#2dd4bf',
    orchidMagenta: '#e879f9',
    sunsetOrange: '#fb7185',
    tropicalCyan: '#22d3ee',
    slateGrey: '#94a3b8',
    cherryRed: '#f87171',
    mintGreen: '#34d399',
  },
};

export function useThemeColors(): ThemeColors {
  return THEME;
}

/* ───────────────────────── 型別（原 SDK 提供的） ───────────────────────── */

export interface MarketDataDecimal {
  unscaled: number;
  scale: number | null;
}

export interface MarketQuote {
  symbol?: string;
  name?: string;
  price?: number | null;
  changePercent?: number | null;
  [key: string]: any;
}

/* ───────────────────────── Toast ───────────────────────── */

function showToast(message: string, kind: 'info' | 'error' = 'info'): void {
  if (typeof document === 'undefined') return;
  let host = document.getElementById('ta-toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'ta-toast-host';
    host.style.cssText = 'position:fixed;left:0;right:0;bottom:calc(24px + env(safe-area-inset-bottom));z-index:9999;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;padding:0 16px;';
    document.body.appendChild(host);
  }
  const el = document.createElement('div');
  el.style.cssText = `max-width:90%;padding:8px 14px;border-radius:10px;font-size:13px;line-height:1.45;color:#fafafa;box-shadow:0 4px 16px rgba(0,0,0,.45);transition:opacity .25s;background:${kind === 'error' ? '#7f1d1d' : '#27272a'};border:1px solid ${kind === 'error' ? '#ef4444' : '#3f3f46'};`;
  el.textContent = message;
  host.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = '0';
    window.setTimeout(() => el.remove(), 300);
  }, 2600);
}

export const toast = Object.assign((message: string) => showToast(message), {
  error: (message: string) => showToast(message, 'error'),
  success: (message: string) => showToast(message),
});

/* ───────────────────────── 圖示 ───────────────────────── */

export function renderIcon(name: string, props: Record<string, any> = {}): ReactNode {
  const { className = 'size-3.5', ...rest } = props;
  const common = {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    ...rest,
  };
  switch (name) {
    case 'eye':
      return (
        <svg {...common}>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="m5 12 5 5L20 7" />
        </svg>
      );
    case 'x':
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      );
    case 'minus':
      return (
        <svg {...common}>
          <path d="M5 12h14" />
        </svg>
      );
    case 'alert-circle':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v5M12 16.5v.01" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
        </svg>
      );
  }
}

function topbarIcon(name: string): ReactNode {
  const common = {
    xmlns: 'http://www.w3.org/2000/svg',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    width: 18,
    height: 18,
  };
  if (name === 'settings') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.04 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 9 19.35a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.65 15a1.7 1.7 0 0 0-1.56-1.04H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.65h.09A1.7 1.7 0 0 0 10.13 3.09V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.04 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.56 1.04H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1.87Z" />
      </svg>
    );
  }
  if (name === 'plus') {
    return (
      <svg {...common}>
        <path d="M12 5v14M5 12h14" />
      </svg>
    );
  }
  if (name === 'info') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5M12 7.5v.01" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

/* ───────────────────────── 介面元件 ───────────────────────── */

export function Button({
  variant = 'default',
  size = 'default',
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string; size?: string }) {
  const sizes: Record<string, string> = {
    xs: 'h-6 px-2 text-[11px]',
    sm: 'h-7 px-2.5 text-xs',
    default: 'h-8 px-3 text-sm',
  };
  const variants: Record<string, string> = {
    brand: 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90',
    outline: 'border border-[var(--border)] bg-transparent text-[var(--foreground)] hover:bg-[var(--accent)]',
    default: 'bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90',
    ghost: 'text-[var(--foreground)] hover:bg-[var(--accent)]',
  };
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1 rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 ${sizes[size] ?? sizes.default} ${variants[variant] ?? variants.default} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Input({ className = '', ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={`h-8 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2.5 text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)] focus:border-[var(--primary)] ${className}`}
      {...rest}
    />
  );
}

const DialogContext = createContext<{ close: () => void }>({ close: () => {} });

export function Dialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  if (!open) return null;
  return (
    <DialogContext.Provider value={{ close: () => onOpenChange?.(false) }}>
      <div
        className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 sm:items-center"
        onMouseDown={event => {
          if (event.target === event.currentTarget) onOpenChange?.(false);
        }}
      >
        {children}
      </div>
    </DialogContext.Provider>
  );
}

export function DialogContent({
  className = '',
  children,
  ...rest
}: { className?: string; children?: ReactNode } & Record<string, any>) {
  const hasWidth = /\b(max-w-|sm:max-w-)/.test(className);
  const hasPadding = /\bp-/.test(className);
  const base = `${hasWidth ? '' : 'max-w-lg'} ${hasPadding ? '' : 'p-4'} w-full overflow-y-auto rounded-t-2xl border border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] shadow-2xl sm:mx-4 sm:rounded-xl`;
  return (
    <div {...rest} className={`relative z-[61] max-h-[88vh] ${base} ${className}`}>
      {children}
    </div>
  );
}

export function DialogHeader({ className = '', children }: { className?: string; children?: ReactNode }) {
  return <div className={`mb-2 flex items-center justify-between gap-2 ${className}`}>{children}</div>;
}

export function DialogTitle({ className = '', children }: { className?: string; children?: ReactNode }) {
  return <h2 className={`text-sm font-semibold text-[var(--foreground)] ${className}`}>{children}</h2>;
}

export function DialogFooter({ className = '', children }: { className?: string; children?: ReactNode }) {
  return <div className={`mt-4 flex justify-end gap-2 ${className}`}>{children}</div>;
}

const TabsContext = createContext<{ value: string; setValue: (value: string) => void }>({ value: '', setValue: () => {} });

export function Tabs({
  value,
  onValueChange,
  className = '',
  children,
}: {
  value: string;
  onValueChange?: (value: string) => void;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <TabsContext.Provider value={{ value, setValue: next => onValueChange?.(next) }}>
      <div className={className}>{children}</div>
    </TabsContext.Provider>
  );
}

export function TabsList({ className = '', children, ...rest }: { className?: string; children?: ReactNode } & Record<string, any>) {
  return (
    <div role="tablist" className={`inline-flex items-center gap-1 rounded-lg bg-[var(--muted)] p-[3px] ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function TabsTrigger({ value, className = '', children }: { value: string; className?: string; children?: ReactNode }) {
  const ctx = useContext(TabsContext);
  const active = ctx.value === value;
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={() => ctx.setValue(value)}
      className={`rounded-md px-2.5 py-1 text-sm transition-colors ${active ? 'bg-[var(--background)] font-medium text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'} ${className}`}
    >
      {children}
    </button>
  );
}

export function TabsContent({ value, className = '', children }: { value: string; className?: string; children?: ReactNode }) {
  const ctx = useContext(TabsContext);
  if (ctx.value !== value) return null;
  return (
    <div role="tabpanel" className={className}>
      {children}
    </div>
  );
}

export function PluginTopbar({
  title = '',
  titlePrefix,
  rightButtons = [],
}: {
  title?: string;
  titlePrefix?: ReactNode;
  rightButtons?: Array<{ icon: string; onClick?: () => void; title?: string; priority?: string }>;
  hideMarkupButton?: boolean;
  shareActionPriority?: string;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--background)] px-2 py-1">
      <div className="flex min-w-0 items-center gap-2">
        {title ? <span className="truncate text-sm font-semibold text-[var(--foreground)]">{title}</span> : null}
        {titlePrefix}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {rightButtons.map((button, index) => (
          <button
            key={`${button.icon}-${index}`}
            type="button"
            title={button.title}
            aria-label={button.title}
            onClick={button.onClick}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--foreground)] hover:bg-[var(--accent)]"
          >
            {topbarIcon(button.icon)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 原插件用 View 類別當頁面容器；App 版直接渲染元件，保留這個空殼讓舊程式碼型別對得上 */
export class View {
  getViewType(): string {
    return '';
  }
  getDisplayText(): string {
    return '';
  }
  renderComponent(): ReactNode {
    return null;
  }
}

/* ───────────────────────── 自選清單（存在這台裝置） ───────────────────────── */

export interface WatchStock {
  market: string;
  symbol: string;
  name: string;
}

const WATCH_KEY = 'ta_watchlist_v1';

const DEFAULT_WATCHLIST: WatchStock[] = [
  { market: 'TWSE', symbol: '2330', name: '台積電' },
  { market: 'TWSE', symbol: '2317', name: '鴻海' },
  { market: 'TWSE', symbol: '2454', name: '聯發科' },
  { market: 'TWSE', symbol: '0050', name: '元大台灣50' },
  { market: 'TPEX', symbol: '8069', name: '元太' },
  { market: 'NASDAQ', symbol: 'AAPL', name: '蘋果' },
  { market: 'NASDAQ', symbol: 'NVDA', name: '輝達' },
  { market: 'NASDAQ', symbol: 'TSLA', name: '特斯拉' },
];

function loadWatchlist(): WatchStock[] {
  if (typeof localStorage === 'undefined') return [...DEFAULT_WATCHLIST];
  try {
    const raw = localStorage.getItem(WATCH_KEY);
    if (!raw) return [...DEFAULT_WATCHLIST];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_WATCHLIST];
    return parsed
      .filter(item => item && typeof item.market === 'string' && typeof item.symbol === 'string')
      .map(item => ({ market: String(item.market), symbol: String(item.symbol), name: String(item.name || item.symbol) }));
  } catch {
    return [...DEFAULT_WATCHLIST];
  }
}

let watchlistSnapshot: WatchStock[] = loadWatchlist();
const watchlistListeners = new Set<() => void>();

function saveWatchlist(next: WatchStock[]): void {
  watchlistSnapshot = next;
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(next));
  } catch {
    // 存不進去時至少這個 session 還有
  }
  for (const listener of [...watchlistListeners]) listener();
}

export function addWatchlistStock(stock: WatchStock): boolean {
  const exists = watchlistSnapshot.some(item => item.market === stock.market && item.symbol === stock.symbol);
  if (exists) return false;
  saveWatchlist([...watchlistSnapshot, stock]);
  return true;
}

export function removeWatchlistStock(market: string, symbol: string): void {
  saveWatchlist(watchlistSnapshot.filter(item => !(item.market === market && item.symbol === symbol)));
}

export function useWatchlistGroups(): {
  groups: { id: string; name: string }[];
  loading: boolean;
  error: string;
  local: boolean;
} {
  const groups = useMemo(() => [{ id: 'default', name: '我的自選' }], []);
  return { groups, loading: false, error: '', local: false };
}

export function useWatchlist(_groupId?: string): { watchlist: WatchStock[]; loading: boolean; error: string } {
  const watchlist = useSyncExternalStore(
    listener => {
      watchlistListeners.add(listener);
      return () => watchlistListeners.delete(listener);
    },
    () => watchlistSnapshot,
    () => watchlistSnapshot,
  );
  return { watchlist, loading: false, error: '' };
}

/* ───────────────────────── 其他原平台的 hook ───────────────────────── */

export function useGuestModeStore<T>(selector: (state: { isGuestMode: boolean }) => T): T {
  return selector({ isGuestMode: false });
}

export function useItemsByType<T = any>(_itemType: string): T[] {
  return [];
}

/* ───────────────────────── 行情 hook：K 線、資券、即時報價 ───────────────────────── */

export function useHistory(
  target: { market: string; symbol: string },
  options: { interval: string; limit?: number; adjusted?: boolean },
): { data: { bars: any[] } | null; loading: boolean; error: string; reload: () => void } {
  const [data, setData] = useState<{ bars: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const key = `${target.market}:${target.symbol}:${options.interval}:${options.limit ?? ''}`;
  const lastKeyRef = useRef('');
  const targetRef = useRef(target);
  targetRef.current = target;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  useEffect(() => {
    let cancelled = false;
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key;
      setData(null);
    }
    setLoading(true);
    setError('');
    dataApi
      .history(targetRef.current.market, targetRef.current.symbol, optionsRef.current as any)
      .then(response => {
        if (cancelled) return;
        setData(response);
        setLoading(false);
      })
      .catch(err => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick(value => value + 1), []);
  return { data, loading, error, reload };
}

export function useDataset(
  name: string,
  args: { market: string; symbols: string; from: string; to: string; limit?: number } | null,
): { data: { rows: any[] } | null; loading: boolean; error: string; reload: () => void } {
  const [state, setState] = useState<{ data: { rows: any[] } | null; loading: boolean; error: string }>({
    data: null,
    loading: false,
    error: '',
  });
  const [tick, setTick] = useState(0);
  const argsKey = args ? `${name}:${args.market}:${args.symbols}:${args.from}:${args.to}` : '';

  useEffect(() => {
    if (!args || name !== 'margin' || (args.market !== 'TWSE' && args.market !== 'TPEX')) {
      setState({ data: null, loading: false, error: '' });
      return;
    }
    const symbol = String(args.symbols);
    const toIso = (value: string) => (/^\d{8}$/.test(value) ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}` : value);
    const startIso = toIso(args.from);
    const endIso = toIso(args.to);
    let cancelled = false;
    setState(prev => ({ ...prev, loading: true, error: '' }));
    const cacheKey = `ta_fm_margin_v1:${symbol}:${startIso}:${endIso}`;
    cached(cacheKey, 30 * 60_000, () => finmindMarginRows(symbol, startIso, endIso), { persist: true })
      .then(rows => {
        if (cancelled) return;
        setState({ data: { rows }, loading: false, error: '' });
      })
      .catch(err => {
        if (cancelled) return;
        setState({ data: null, loading: false, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [argsKey, name, tick]);

  const reload = useCallback(() => {
    if (args) clearMemoryCache(`ta_fm_margin_v1:${String(args.symbols)}`);
    setTick(value => value + 1);
  }, [args]);
  return { ...state, reload };
}

/* 即時報價：台股上市櫃走交易所 MIS（每 5 秒；收盤時每 30 秒），美股走 Yahoo */

interface QuoteTarget {
  market: string;
  symbol: string;
}

type QuoteSnapshot = { byKey: Record<string, RawQuote>; errors: Record<string, string> };

let quoteInstance = 0;
const quoteSubscribers = new Map<number, QuoteTarget[]>();
let quoteSnapshot: QuoteSnapshot = { byKey: {}, errors: {} };
const quoteListeners = new Set<() => void>();
let quoteTimer: ReturnType<typeof setTimeout> | null = null;
let quotePolling = false;

const quoteKeyOf = (target: QuoteTarget): string => `${target.market}:${target.symbol}`.toUpperCase();

function scheduleQuotePoll(delay: number): void {
  if (quoteTimer) clearTimeout(quoteTimer);
  quoteTimer = setTimeout(() => {
    void pollQuotes();
  }, delay);
}

async function pollQuotes(): Promise<void> {
  quoteTimer = null;
  if (quotePolling) return;
  const targetsByKey = new Map<string, QuoteTarget>();
  for (const list of quoteSubscribers.values()) {
    for (const target of list) targetsByKey.set(quoteKeyOf(target), target);
  }
  const targets = [...targetsByKey.values()];
  if (!targets.length) return;
  quotePolling = true;
  try {
    const nextByKey = { ...quoteSnapshot.byKey };
    const nextErrors = { ...quoteSnapshot.errors };
    const tw = targets.filter(target => target.market === 'TWSE' || target.market === 'TPEX');
    const us = targets.filter(target => target.market === 'NASDAQ' || target.market === 'NYSE' || target.market === 'AMEX');
    const jobs: Promise<void>[] = [];
    if (tw.length) {
      jobs.push(
        (async () => {
          try {
            const result = await fetchTwseQuotes(tw);
            for (const [key, quote] of Object.entries(result)) {
              nextByKey[key] = quote;
              delete nextErrors[key];
            }
            const returned = new Set(Object.keys(result));
            for (const target of tw) {
              const key = quoteKeyOf(target);
              if (!returned.has(key)) {
                nextErrors[key] = '交易所沒有回傳這檔的報價';
              }
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            for (const target of tw) nextErrors[quoteKeyOf(target)] = message;
          }
        })(),
      );
    }
    if (us.length) {
      jobs.push(
        (async () => {
          const byMarket = new Map<string, QuoteTarget[]>();
          for (const target of us) {
            const list = byMarket.get(target.market) ?? [];
            list.push(target);
            byMarket.set(target.market, list);
          }
          for (const [market, list] of byMarket) {
            try {
              const result = await yahooQuotes(market, list.map(target => target.symbol));
              for (const target of list) {
                const key = quoteKeyOf(target);
                const quote = result[target.symbol.toUpperCase()] ?? result[target.symbol];
                if (quote) {
                  nextByKey[key] = quote;
                  delete nextErrors[key];
                } else if (!nextByKey[key]) {
                  nextErrors[key] = 'Yahoo 沒有回傳這檔的報價';
                }
              }
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              for (const target of list) nextErrors[quoteKeyOf(target)] = message;
            }
          }
        })(),
      );
    }
    await Promise.all(jobs);
    quoteSnapshot = { byKey: nextByKey, errors: nextErrors };
    for (const listener of [...quoteListeners]) listener();
  } finally {
    quotePolling = false;
    const anyOpen = targets.some(target => isMarketOpen(target.market));
    const usThrottled = Object.values(quoteSnapshot.errors).some(message => /限制查詢次數|HTTP 429/.test(message));
    if (quoteSubscribers.size) scheduleQuotePoll(usThrottled ? 30000 : anyOpen ? 5000 : 30000);
  }
}

export function useQuotes(targets: QuoteTarget[]): QuoteSnapshot {
  const targetsKey = targets.map(quoteKeyOf).join(',');
  const instanceRef = useRef(0);
  if (!instanceRef.current) instanceRef.current = ++quoteInstance;

  useEffect(() => {
    const id = instanceRef.current;
    if (!targets.length) return;
    quoteSubscribers.set(id, targets);
    void pollQuotes();
    return () => {
      if (quoteSubscribers.get(id) === targets) quoteSubscribers.delete(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetsKey]);

  return useSyncExternalStore(
    listener => {
      quoteListeners.add(listener);
      return () => quoteListeners.delete(listener);
    },
    () => quoteSnapshot,
    () => quoteSnapshot,
  );
}

/* ───────────────────────── AI：App 版不用平台 AI ───────────────────────── */

export async function callPrompt(_args: Record<string, any>): Promise<{ content: string }> {
  throw new Error('App 版沒有平台 AI，請到設定改用自己的 Agnes、Groq、Cohere 或 NVIDIA 金鑰');
}

export function checkAndHandleCreditsError(_error: unknown): boolean {
  return false;
}

export { dataApi as marketData };
export { fetchTodayBarData };
export type { CSSProperties };
