import { getJson } from './http';
import type { GoldenSnapshot } from '../lib/golden';

/**
 * 黃金選股快照：證交所／櫃買每日盤後＋FinMind 財報回補（與技術分析共用 FinMind 資料源，
 * 快照由本 repo pipeline/ 管線產生，發布到 ai-company-releases）。檔案約 1.4MB，分段背景更新：
 * 快取先顯示 → 下載 → 解析 → 存快取，每段回報進度，不擋畫面。
 */
const SNAPSHOT_URLS = [
  'https://raw.githubusercontent.com/cv3gxs-glitch/ai-company-releases/main/golden-snapshot.json',
  'https://raw.githubusercontent.com/cv3gxs-glitch/tech-analysis-app/main/docs/data/snapshot.json',
];
const CACHE_KEY = 'golden_snapshot_v2';

export type GoldenUpdateStage = 'cache' | 'download' | 'parse' | 'save' | 'done' | 'error';
export interface GoldenUpdateProgress { stage: GoldenUpdateStage; message: string; }

export function loadGoldenCache(): GoldenSnapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.stocks) && parsed.stocks.length ? parsed : null;
  } catch { return null; }
}

const yieldUi = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export async function updateGoldenSnapshot(
  onProgress: (p: GoldenUpdateProgress) => void,
): Promise<GoldenSnapshot> {
  onProgress({ stage: 'download', message: '下載全市場快照中…' });
  // 兩個來源都抓、取資料日最新的一份：任一來源 404（例如發布處還沒產生）不算失敗，
  // 也不把 HTTP 404 丟給使用者看；兩邊都失敗才報錯。
  const bust = `?t=${Date.now()}`;
  const results = await Promise.allSettled(SNAPSHOT_URLS.map(url => getJson<GoldenSnapshot>(url + bust, {}, 30000)));
  const ok = results.flatMap(r => r.status === 'fulfilled' && r.value?.stocks?.length ? [r.value] : []);
  if (!ok.length) {
    const message = '選股資料暫時抓不到，稍後會自動再試';
    onProgress({ stage: 'error', message });
    throw new Error(message);
  }
  ok.sort((a, b) => `${b.date} ${b.generatedAt}`.localeCompare(`${a.date} ${a.generatedAt}`));
  const data = ok[0];
  onProgress({ stage: 'parse', message: `解析 ${data.stocks.length} 檔…` });
  await yieldUi();
  onProgress({ stage: 'save', message: '存入本機快取…' });
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* 空間不足只留記憶體 */ }
  onProgress({ stage: 'done', message: `資料日 ${data.date}，財報 ${data.fin.ready}/${data.fin.total} 檔` });
  return data;
}
