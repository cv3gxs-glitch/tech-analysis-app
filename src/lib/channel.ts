import { fmtTickPrice } from './tickFormat';
import { type PeriodAnalysis } from './indicators';

/** 現價在通道的哪一段。判讀表、判定卡與 AI 共用同一套詞。 */
export function channelPlaceWord(position: number | null): string {
  if (position === null) return '位置不明';
  // 跌出通道外要照實講：說成「貼著下軌」會讓人以為還撐在線上
  if (position < 0) return '已跌破下軌';
  if (position > 1) return '已站上上軌';
  return position >= 0.85 ? '貼著上軌'
    : position >= 0.6 ? '在上半段'
      : position >= 0.4 ? '在中段'
        : position >= 0.15 ? '在下半段'
          : '貼著下軌';
}

/**
 * 通道寬度佔中線的幾 %：數字越小，這段走得越整齊、中線越有參考價值。
 * 門檻是按台股常見的日線波動抓的（一個標準差大約 5～10%）。
 */
export function channelWidthWord(widthPct: number): string {
  return widthPct < 6 ? '很窄，走勢很一致'
    : widthPct < 12 ? '偏窄，趨勢還算清楚'
      : widthPct < 22 ? '正常'
        : '很寬，來回洗盤';
}

export interface ChannelBrief {
  direction: 'up' | 'down' | 'flat';
  directionWord: string;
  upperNow: number;
  midNow: number;
  lowerNow: number;
  /** 0＝下軌、0.5＝中線、1＝上軌 */
  position: number | null;
  placeWord: string;
  widthPct: number;
  widthWord: string;
  /** 每根的漲跌（回歸斜率換算成價位） */
  perBar: number;
  /** 收盤要跌破／站上這個價才算真的離開通道 */
  breakLow: number | null;
  breakHigh: number | null;
  /** 給判定卡與 AI 的一行摘要 */
  line: string;
}

const priceText = (value: number, market?: string): string => fmtTickPrice(market, value);

/**
 * 把回歸通道整理成一句摘要。
 * 這裡的「離開通道」只是描述性的邊界，不是轉強轉弱價——
 * 真正的轉強轉弱一律照趨勢線那把尺講，避免兩個工具互相打臉。
 */
export function buildChannelBrief(a: PeriodAnalysis, market?: string): ChannelBrief | null {
  const channel = a.channel;
  if (!channel) return null;

  const direction: ChannelBrief['direction'] = channel.slope > 0 ? 'up' : channel.slope < 0 ? 'down' : 'flat';
  const directionWord = direction === 'up' ? '上升通道' : direction === 'down' ? '下降通道' : '水平通道';
  const placeWord = channelPlaceWord(channel.position);
  const widthWord = channelWidthWord(channel.widthPct);

  return {
    direction,
    directionWord,
    upperNow: channel.upperNow,
    midNow: channel.midNow,
    lowerNow: channel.lowerNow,
    position: channel.position,
    placeWord,
    widthPct: channel.widthPct,
    widthWord,
    perBar: channel.slope,
    breakLow: channel.lowerNow,
    breakHigh: channel.upperNow,
    line: `${directionWord}｜中線 ${priceText(channel.midNow, market)}、上軌 ${priceText(channel.upperNow, market)}、下軌 ${priceText(channel.lowerNow, market)}｜現價在${placeWord}｜通道${widthWord}`,
  };
}
