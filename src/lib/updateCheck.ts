import { getJson } from '../data/http';

export interface UpdateInfo {
  latestVersion: string;
  downloadUrl: string | null;
  releaseUrl: string | null;
  hasUpdate: boolean;
}

/**
 * 公開更新清單（gist）：repo 為私有時 Releases API 未登入讀不到，
 * 改由編譯流水線發布後把 { versionName, apkUrl, releaseUrl } 寫進這個公開 gist。
 */
export const UPDATE_MANIFEST_URL =
  'https://gist.githubusercontent.com/cv3gxs-glitch/84f29c8e3da960aee503ecee97790806/raw/tech-analysis-app.json';

/** 版號格式 a.b.cd（如 1.0.02）：逐段以數字比較，cd 段的 02 即 2。 */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(n => Number(n) || 0);
  const pb = b.replace(/^v/, '').split('.').map(n => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

interface UpdateManifest {
  versionName?: string;
  apkUrl?: string;
  releaseUrl?: string;
}

/** 讀公開 gist 更新清單檢查新版；加時間戳避免 raw 快取拿到舊清單。 */
export async function checkForUpdate(currentVersion: string): Promise<UpdateInfo> {
  const data = await getJson<UpdateManifest>(`${UPDATE_MANIFEST_URL}?t=${Date.now()}`);
  const latestVersion = String(data?.versionName ?? '').replace(/^v/, '');
  return {
    latestVersion,
    downloadUrl: data?.apkUrl ?? null,
    releaseUrl: data?.releaseUrl ?? null,
    hasUpdate: !!latestVersion && compareVersions(latestVersion, currentVersion) > 0,
  };
}
