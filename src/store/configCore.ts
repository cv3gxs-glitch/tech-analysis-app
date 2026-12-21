/** App 的使用偏好：存在這台裝置的本機儲存，欄位與原插件的設定相同，另加 FinMind 金鑰（選填）。 */

export interface TechAnalysisConfig {
  aiSource: 'platform' | 'agnes' | 'groq' | 'cohere' | 'nvidia';
  agnesKey: string;
  groqKey: string;
  cohereKey: string;
  nvidiaKey: string;
  visibleBars: number;
  trendGear: number;
  showTrend: boolean;
  showFib: boolean;
  maKeys: string;
  mainKeys: string;
  subKeys: string;
  showChannel: boolean;
  showBoll: boolean;
  showSupport: boolean;
  intradayWatch: string;
  intradayInterval: string;
  intradayLines: string;
  intradayLegendScroll: number;
  intradayPositions: string;
  intradayDayTrade: string;
  logScale: boolean;
  syncMark: string;
  marginUnit: 'lots' | 'amount';
  keysMigrated: string;
  finmindToken: string;
}

export const DEFAULT_CONFIG: TechAnalysisConfig = {
  aiSource: 'agnes',
  agnesKey: '',
  groqKey: '',
  cohereKey: '',
  nvidiaKey: '',
  visibleBars: 120,
  trendGear: 0,
  showTrend: true,
  showFib: true,
  maKeys: 'ma5,ma20',
  mainKeys: '',
  subKeys: 'volume',
  showChannel: false,
  showBoll: false,
  showSupport: false,
  intradayWatch: '',
  intradayInterval: '5m',
  intradayLines: '',
  intradayLegendScroll: 0,
  intradayPositions: '',
  intradayDayTrade: '',
  logScale: false,
  syncMark: '',
  marginUnit: 'lots',
  keysMigrated: '1',
  finmindToken: '',
};

const STORAGE_KEY = 'ta_config_v1';

function load(): TechAnalysisConfig {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

let current: TechAnalysisConfig = load();
const listeners = new Set<() => void>();

export function getConfig(): TechAnalysisConfig {
  return current;
}

export function subscribeConfig(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function updateConfig(patch: Partial<TechAnalysisConfig>): TechAnalysisConfig {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // 存不進去時至少這個 session 還有
  }
  for (const listener of [...listeners]) listener();
  return current;
}

export function getFinMindToken(): string {
  return String(current.finmindToken || '').trim();
}
