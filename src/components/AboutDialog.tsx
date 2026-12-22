import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@cubelv/sdk';
import { checkForUpdate, type UpdateInfo } from '../lib/updateCheck';

import pkg from '../../package.json';

export const PLUGIN_VERSION: string = pkg.version;
export const PLUGIN_AUTHOR = '平凡人';

/** 只有這一版的更新；上一版的內容發布時併進下面的特色重點。 */
const LATEST_UPDATE: string[] = [
  '1.0.03：趨勢濾網——強勢多頭排列（收盤>MA5>MA20>MA60）下 KD 超買的空方訊號降為中性（不反手看多），歷史統計同條件；量價背離觀察（創 20 日高量縮、連兩日創高量遞減）附回測、只提醒不下結論；今日決策卡移到最上面，指標判讀改橫向捲動表（首欄固定）；圖例標籤長按拖曳排序並記住，常看的線移到左邊／上面。',
  '1.0.02：作者名統一為平凡人；更新檢查改讀公開更新清單（gist），私有 repo 也能正確檢查新版。',
  '1.0.1：美股週線／月線改為真合併、台股價格標示未還原權息、加入 App 內更新檢查，簽章金鑰移出 repo 改由 GitHub Secrets 注入。',
  '獨立的技術分析 App 首版：把 CubeLV「技術分析」插件的 K 線、指標判讀、趨勢線、斐波那契回檔、布林通道、統計通道、支撐壓力、今日決策、三週期狀態表與 AI 綜合判定整套搬過來。',
  '資料來源改成公開資料：日 K 與融資融券用 FinMind，盤中報價與全市場排行用證交所與櫃買中心的即時報價介面，分鐘 K 與美股走 Yahoo；台股上市、上櫃、興櫃與美股都支援。',
  '盤中四線的即時報價每 5 秒更新一次（收盤時 30 秒），用交易所報價直接補正在走的那一根分鐘 K。',
  '自選清單與設定都存在這台裝置；換股時查到的股票可以按「＋自選」加入清單。',
  'AI 三週期綜合判定改用自己的免費四腦金鑰（Agnes、Groq、Cohere、NVIDIA），到右上角設定填入即可。',
];

const FEATURES: { title: string; text: string }[] = [
  {
    title: '今日決策：三個閘門一次看完',
    text: '日線分數 ±15 定方向、BIAS ±8% 與 KD 80／20 管位置（不追高不追空）、60 分鐘 KD 交叉等進場時機；三個都過才亮「條件到齊」，沒過就白話講還差什麼。每個閘門都附這檔自己的歷史統計，方向明確時另給 ATR 停損參考。60 分 K 台股、美股都有，美股一天 7 根、台股 5 根。',
  },
  {
    title: '先判型態，再照型態畫線',
    text: '高點、低點同步墊高就是上升，同步降低就是下降，沒有同步就是盤整；這段用畫面上看得到的 K 棒判斷，滑到哪裡就照那一段重算。上升連回檔低點畫主線，下降連反彈高點，盤整畫箱體；型態明確但接不出線就照實說「畫不出來」，不硬畫。',
  },
  {
    title: '主線＋平行通道，看得出節奏',
    text: '主線是主角（上升是支撐、下降是壓力），第二條線跟它平行，寬度取主線起點之後轉折的平均距離。主線至少被碰 3 次才算確認，只碰兩次先畫虛線；碰到的點與確認破線那一根會標在圖上。',
  },
  {
    title: '四檔只決定「多快認錯」',
    text: '圖右下角一顆按鈕循環切換：自動（預設）、波段、標準、短線。線畫在哪四檔完全一樣，差的是破線要連續幾根沒收回才認錯：波段 3 根、標準 2 根、短線當根。',
  },
  {
    title: '自選清單與快速換股',
    text: '清單存在這台裝置，每一列有代號、名稱、現價與漲跌幅；右上「＋」輸入股號或名稱就能搜尋（台股上市櫃興櫃、美股都找得到），找到後點一下換股、按「＋自選」加入清單，清單列右上角「×」可移除。',
  },
  {
    title: '開起來就是最新',
    text: '日、週、月三種週期，盤中與剛收盤時會自動把當天那根接上。依當下時間判斷資料到齊了沒，到齊用快取、跨過收盤時點才自動補，不用按更新。',
  },
  {
    title: '常用指標，每個都有這檔自己的歷史統計',
    text: 'MA5／MA20／MA60、KD、RSI、MACD、乖離率、成交量與資券，不只給現在的數值，還會回看這檔股票「過去處在同樣狀態」時後來怎麼走。連續好幾根算同一段，不會拿同一段行情重複算。圖的 Y 軸刻度精簡顯示；點在 K 棒上才會鎖定那一根，圖下方顯示那一根的完整開高低收，右側標籤也是完整價位（點在 K 棒外不會帶出數字）。',
  },
  {
    title: '布林通道與支撐壓力',
    text: '布林通道是 20 根收盤均線加減 2 個標準差，附現在在通道的 %B 位置與帶寬是放大還是收斂；支撐壓力把畫面上前後各 2 根的高點、低點聚成價位區，標出觸碰次數，破線用跟趨勢線同一把尺。支撐壓力是前波高低，不是保證會停在這裡的價格。',
  },
  {
    title: '開關會記住',
    text: '趨勢線、斐波那契、統計通道、布林通道、支撐壓力、均線、主指標、副指標，關掉哪一條下次打開還是關的；檔位與對數座標也一起記住。',
  },
  {
    title: '斐波那契與趨勢線共用同一組轉折',
    text: '兩個工具指的高低點一定對得上，不會一個說這裡是低點、另一個不承認。斐波那契標出 23.6%～78.6% 五個價位與 0.618 的破線價；統計通道是這段收盤價的回歸平均值，只當統計看，不是支撐壓力。',
  },
  {
    title: '盤中四線盯盤',
    text: '同一插件裡的「盤中四線」分頁，可選 1／5／15 分鐘 K，預設顯示最近 60 根。四條線是均價線（當日累計成交金額÷成交量，每天開盤重算）、快線（5 根均線）、慢線（20 根均線）、量價線（最近 20 根量加權均價）。快線在慢線上方且股價站上均價線＝偏多排列，反過來是偏空排列，其餘是多空糾結。圖表在上，下方「現在怎麼看」用白話講方向、持股防守價、進場條件與轉弱訊號，再往下是今日訊號與線的算法說明。點在 K 棒上才會鎖定那一根並顯示完整數值（點在 K 棒外不帶數字），右側刻度維持精簡；最上方一列左邊是最新訊號標籤（點一下看今日訊號記錄）、右邊是更新時間；線名可點按開關並記住；點上方的代號或名稱切換清單股票，右上角「＋」加入盯盤股；報價走交易所即時報價與 Yahoo，每 5 秒更新。',
  },

  {
    title: '盤中當沖條件、候選掃描與部位追蹤',
    text: '盤中四線裡每檔都有當沖條件檢核（站上均價線、四線排列、量價線在均價線上方、外盤比、量能夠、創新高，空方鏡像），條件全過才亮可進場並給進場區間、停損、目標價；開盤 35 分鐘內不發訊號。可填當沖部位盯損益、停損停利與移動停利。切到「全市場候選」每分鐘掃描上市櫃漲幅、跌幅、成交值排行找正在發動的候選，顯示條件過幾項、缺哪一項，按＋加入盯盤清單。純提醒，不下單。',
  },
  {
    title: '融資融券',
    text: '台股上市櫃專屬，融資、融券與券資比；資料比行情晚一天，會直接標「截至」哪一天，不會假裝是最新的。',
  },
  {
    title: 'AI 三週期綜合判定',
    text: '把日、週、月的全部指標整理成一張三週期狀態表（同一格式、三欄並排，點列展開完整說明），下方再給 AI 的指標共振、背離、週期關係與機率；填自己的免費四腦金鑰（Agnes、Groq、Cohere、NVIDIA），到右上角設定填入即可。',
  },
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
              <p className="text-xs leading-5 text-[var(--muted-foreground)]">台股與美股 K 線、指標判讀、趨勢線、布林通道、支撐壓力、盤中四線與當沖條件。資料來源：FinMind、證交所、櫃買中心、Yahoo Finance。台股價格未還原權息。僅供研究參考，不構成投資建議。</p>
              <button type="button" onClick={() => setAuthorOpen(false)} className="rounded-md border border-[var(--border)] px-2 py-1 text-sm">關閉作者版</button>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-[var(--muted-foreground)]">開發</span>
            <span className="text-sm">{PLUGIN_AUTHOR}</span>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-semibold">這次更新</div>
            <ul className="space-y-1">
              {LATEST_UPDATE.map(text => (
                <li key={text} className="text-xs leading-5 text-[var(--muted-foreground)]">{text}</li>
              ))}
            </ul>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-semibold">這個插件能做的事</div>
            <ul className="space-y-2">
              {FEATURES.map(feature => (
                <li key={feature.title} className="rounded-md border border-[var(--border)] px-3 py-2">
                  <div className="text-sm font-medium">{feature.title}</div>
                  <p className="mt-0.5 text-xs leading-5 text-[var(--muted-foreground)]">{feature.text}</p>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs leading-5 text-[var(--muted-foreground)]">
            資料來源：日 K 與融資融券為 FinMind（台股價格為未還原權息原始價，除權息日可能出現跳空，指標請留意），台股即時報價與全市場排行為證交所與櫃買中心公開介面，分鐘 K 與美股行情為 Yahoo Finance。判讀與勝率都在你的裝置上即時計算，資料僅供研究參考，不構成投資建議；行情可能有延遲或錯誤，交易前請以券商與交易所公告為準。
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
