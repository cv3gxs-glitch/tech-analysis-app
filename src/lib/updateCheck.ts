import { getJson } from '../data/http';

export interface UpdateInfo {
  latestVersion: string;
  downloadUrl: string | null;
  releaseUrl: string | null;
  hasUpdate: boolean;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(n => Number(n) || 0);
  const pb = b.replace(/^v/, '').split('.').map(n => Number(n) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 查 GitHub Releases 最新版；tag 格式 v<version>，資產為 APK。 */
export async function checkForUpdate(currentVersion: string): Promise<UpdateInfo> {
  const data = await getJson<any>('https://api.github.com/repos/cv3gxs-glitch/tech-analysis-app/releases/latest', {
    Accept: 'application/vnd.github+json',
  });
  const latestVersion = String(data?.tag_name ?? '').replace(/^v/, '');
  const assets: any[] = Array.isArray(data?.assets) ? data.assets : [];
  const apk = assets.find(asset => String(asset?.name ?? '').endsWith('.apk'));
  return {
    latestVersion,
    downloadUrl: apk?.browser_download_url ?? null,
    releaseUrl: data?.html_url ?? null,
    hasUpdate: !!latestVersion && compareVersions(latestVersion, currentVersion) > 0,
  };
}
