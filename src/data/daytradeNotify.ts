import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { buildDailyPool, scanPool, taipeiNow, type DailyPool } from './daytradePool';
import { getConfig, subscribeConfig } from '../store/configCore';

/**
 * 當沖通知前台版：App 開著時平日 09:00–13:30 台北每分鐘掃候選池 50 檔，
 * enter 本地通知每檔每天一次，13:30 總結一次（App 當時關著就下次啟動同日補發）。
 * 池外股票永遠不推。背景保活是下一階段。
 */

interface NotifyState {
  date: string;
  signaled: string[];
  enters: { key: string; symbol: string; name: string; side: 'long' | 'short'; price: number }[];
  summarySent: boolean;
  scanned: boolean;
}

const STATE_KEY = 'daytrade_notify_v1';
let timer: number | null = null;
let pool: DailyPool | null = null;
let scanning = false;
let permissionAsked = false;

function loadState(date: string): NotifyState {
  try {
    const parsed = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
    if (parsed?.date === date) {
      return {
        date,
        signaled: Array.isArray(parsed.signaled) ? parsed.signaled : [],
        enters: Array.isArray(parsed.enters) ? parsed.enters : [],
        summarySent: !!parsed.summarySent,
        scanned: !!parsed.scanned,
      };
    }
  } catch { /* 壞了就重來 */ }
  return { date, signaled: [], enters: [], summarySent: false, scanned: false };
}

function saveState(state: NotifyState): void {
  try { localStorage.setItem(STATE_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}

const idOf = (text: string): number => {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return (hash % 2000000000) + 1;
};

async function ensurePermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const current = await LocalNotifications.checkPermissions();
    if (current.display === 'granted') return true;
    if (permissionAsked) return false;
    permissionAsked = true;
    const requested = await LocalNotifications.requestPermissions();
    return requested.display === 'granted';
  } catch {
    return false;
  }
}

async function notify(title: string, body: string, key: string): Promise<void> {
  if (!(await ensurePermission())) return;
  try {
    await LocalNotifications.schedule({
      notifications: [{ id: idOf(key), title, body, schedule: { at: new Date(Date.now() + 500) } }],
    });
  } catch { /* 通知失敗不擋掃描 */ }
}

async function sendSummary(state: NotifyState): Promise<void> {
  const longCount = state.enters.filter(item => item.side === 'long').length;
  const shortCount = state.enters.length - longCount;
  const list = state.enters.map(item => `${item.symbol} ${item.name}（${item.side === 'long' ? '多' : '空'}）`).join('、');
  await notify(
    '當沖通知總結',
    state.enters.length
      ? `今日 enter ${state.enters.length} 檔（多方 ${longCount}／空方 ${shortCount}）：${list}。純提醒，不構成投資建議。`
      : '今日候選池沒有符合進場條件的股票。',
    `summary-${state.date}`,
  );
  state.summarySent = true;
  saveState(state);
}

async function tick(): Promise<void> {
  if (scanning) return;
  if (getConfig().dayTradeNotify === false) return;
  const now = taipeiNow();
  if (now.weekday < 1 || now.weekday > 5) return;
  const state = loadState(now.ymd);

  // 13:30 後：今天掃過且還沒總結就補發（App 當時關著的情況）
  if (now.minutes >= 810) {
    if (state.scanned && !state.summarySent) await sendSummary(state);
    return;
  }
  if (now.minutes < 540) return;

  scanning = true;
  try {
    if (!pool || pool.date !== now.ymd) pool = await buildDailyPool();
    if (!pool.entries.length) return;
    const rows = await scanPool(pool);
    state.scanned = true;
    for (const row of rows) {
      const key = `${row.entry.market}:${row.entry.symbol}`;
      if (row.check.status !== 'enter' || state.signaled.includes(key)) continue;
      state.signaled.push(key);
      state.enters.push({
        key,
        symbol: row.entry.symbol,
        name: row.entry.name,
        side: row.side,
        price: row.price ?? 0,
      });
      const levels = row.check.levels;
      const plan = levels
        ? `進場 ${levels.entryLow}–${levels.entryHigh}，停損 ${levels.stop}，目標 ${levels.target}。`
        : '';
      await notify(
        `當沖${row.side === 'long' ? '多方' : '空方'}進場：${row.entry.symbol} ${row.entry.name}`,
        `現價 ${row.price ?? '—'}（${row.changePercent !== null ? `${row.changePercent > 0 ? '+' : ''}${row.changePercent.toFixed(1)}%` : '—'}）。${plan}當沖風險高，嚴守停損；純提醒，不下單，不構成投資建議。`,
        `enter-${now.ymd}-${key}`,
      );
    }
    saveState(state);
  } catch {
    // 這一輪抓不到就等下一分鐘
  } finally {
    scanning = false;
  }
}

/** App 啟動時呼叫一次；設定開關切換即時生效。 */
export function startDayTradeNotify(): void {
  if (timer !== null) return;
  void tick();
  timer = window.setInterval(() => { void tick(); }, 60000);
  subscribeConfig(() => {
    if (getConfig().dayTradeNotify !== false) void tick();
  });
}
