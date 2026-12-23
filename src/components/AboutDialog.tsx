import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@cubelv/sdk';
import { checkForUpdate, type UpdateInfo } from '../lib/updateCheck';

import pkg from '../../package.json';
import changelog from '../changelog.json';

export const PLUGIN_VERSION: string = pkg.version;
export const PLUGIN_AUTHOR = '平凡人';


const FEATURES: string[] = [
  'AI 綜合判讀：整合多模型引擎，提供多週期（含 60 根 K 線）決策分析',
  '趨勢與檔位機制：自動識別上升／下降／盤整，支援動態認錯檔位設定',
  '進階技術指標：MA、KD、RSI、MACD、布林通道與斐波那契回檔',
  '當沖操盤：支援 1／5／15 分 K 四線同步監控',
  '當沖候選池：每日活性前 50 檔先分多空檢核，盤中通知同步',
  'AI 自動切換：失敗自動換下一家有填金鑰的，整輪失敗才跳錯誤',
  '黃金選股：全市場條件篩選，組合可全部／任一、拆開、關閉',
  '跨平台體驗：台股上市櫃、興櫃與美股支援，自選股本機同步',
  '智慧設定遷移：自動對接 AI 智能公司金鑰配置',
];

export function AboutDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [authorOpen, setAuthorOpen] = useState(false);
  const [tapCount, setTapCount] = useState(0);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const [updateMsg, setUpdateMsg] = useState('');
  const lastTap = useRef(0);

  useEffect(() => {
    if (!open) { setAuthorOpen(false); setTapCount(0); }
  }, [open]);

  const onVersionTap = () => {
    const now = Date.now();
    const next = now - lastTap.current > 1500 ? 1 : tapCount + 1;
    lastTap.current = now;
    setTapCount(next);
    if (next >= 10) { setAuthorOpen(true); setTapCount(0); }
  };

  const onCheckUpdate = async () => {
    setUpdateMsg('檢查中…');
    try {
      const info = await checkForUpdate(PLUGIN_VERSION);
      setUpdate(info);
      setUpdateMsg(info.hasUpdate ? `有新版 v${info.latestVersion}` : '已是最新版');
    } catch {
      setUpdateMsg('檢查失敗，請確認網路後再試');
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>關於技術分析</DialogTitle>
        </DialogHeader>
        <div className="max-h-[62vh] space-y-4 overflow-y-auto py-1 pr-1">
          <button type="button" onClick={onVersionTap} className="flex w-full items-baseline justify-between py-1 text-left" aria-label="版本">
            <span className="text-sm text-[var(--muted-foreground)]">版本</span>
            <span className="text-sm tabular-nums">v{PLUGIN_VERSION}{tapCount >= 7 ? `（再按 ${10 - tapCount} 次）` : ''}</span>
          </button>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-[var(--muted-foreground)]">更新</span>
            <span className="flex items-center gap-2">
              {updateMsg ? <span className="text-xs text-[var(--muted-foreground)]">{updateMsg}</span> : null}
              {update?.hasUpdate && (update.downloadUrl || update.releaseUrl) ? (
                <a className="text-sm underline" href={update.downloadUrl ?? update.releaseUrl ?? '#'} target="_blank" rel="noreferrer">下載新版</a>
              ) : null}
              <button type="button" onClick={onCheckUpdate} className="rounded-md border border-[var(--border)] px-2 py-1 text-sm">檢查更新</button>
            </span>
          </div>
          {authorOpen ? (
            <div className="space-y-2 rounded-md border border-[var(--border)] px-3 py-3">
              <div className="text-base font-semibold">作者版</div>
              <div className="text-sm">作者：{PLUGIN_AUTHOR}</div>
              <div className="text-sm">技術分析 App v{PLUGIN_VERSION}</div>
              <p className="text-xs leading-5 text-[var(--muted-foreground)]">台股＋美股技術分析。僅供研究，不構成投資建議。</p>
              <button type="button" onClick={() => setAuthorOpen(false)} className="rounded-md border border-[var(--border)] px-2 py-1 text-sm">關閉作者版</button>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-[var(--muted-foreground)]">開發</span>
            <span className="text-sm">{PLUGIN_AUTHOR}</span>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-semibold">這次更新</div>
            <ul className="space-y-2">
              {(changelog as { version: string; date: string; notes: string[] }[]).slice(0, 1).map(entry => (
                <li key={entry.version} className="text-xs leading-5 text-[var(--muted-foreground)]">
                  <span className="font-medium text-[var(--foreground)]">v{entry.version}</span>
                  {entry.date ? <span>（{entry.date}）</span> : null}
                  {entry.notes.map(note => <div key={note}>・{note}</div>)}
                </li>
              ))}
            </ul>
                      </div>

          <div className="space-y-2">
            <div className="text-sm font-semibold">功能說明</div>
            <ul className="space-y-2">
              {FEATURES.map(f => (
                <li key={f} className="text-xs leading-5 text-[var(--muted-foreground)]">・{f}</li>
              ))}
            </ul>
          </div>

          <p className="text-xs leading-5 text-[var(--muted-foreground)]">資料：FinMind、證交所、櫃買中心、Yahoo。台股未還原權息。僅供研究，不構成投資建議。</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
