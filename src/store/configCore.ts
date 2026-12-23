/** App 的使用偏好：存在這台裝置的本機儲存，欄位與原插件的設定相同，另加 FinMind 金鑰（選填）。 */

export interface TechAnalysisConfig {
  aiSource: 'agnes' | 'groq' | 'cohere' | 'nvidia';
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
  barsDefault60: string;
  finmindToken: string;
  /** 當沖通知（前台掃描候選池 50 檔） */
  dayTradeNotify: boolean;
}

export const DEFAULT_CONFIG: TechAnalysisConfig = {
  aiSource: 'agnes',
  agnesKey: '',
  groqKey: '',
  cohereKey: '',
  nvidiaKey: '',
  visibleBars: 60,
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
  barsDefault60: '1',
  finmindToken: '',
  dayTradeNotify: true,
};

const STORAGE_KEY = 'ta_config_v1';

function load(): TechAnalysisConfig {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_CONFIG };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_CONFIG, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    // 舊預設 120 一次性遷移到新預設 60；之後使用者手動改回 120 會保留（barsDefault60 已標記）
    if (parsed && typeof parsed === 'object' && parsed.barsDefault60 !== '1' && Number(parsed.visibleBars) === 120) {
      merged.visibleBars = 60;
    }
    merged.barsDefault60 = '1';
    // 舊版 platform AI 已移除：選到它的改回 Agnes（沒填金鑰時判讀會引導去設定）
    if (!['agnes', 'groq', 'cohere', 'nvidia'].includes(String(merged.aiSource))) merged.aiSource = 'agnes';
    if (typeof merged.dayTradeNotify !== 'boolean') merged.dayTradeNotify = true;
    return merged;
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
