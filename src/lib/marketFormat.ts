import { useEffect, useState } from 'react';
import type { MarketDataDecimal, MarketQuote } from '@cubelv/sdk';

export function decimalToNumber(value?: MarketDataDecimal): number | null {
    if (!value) return null;
    return value.scale === null ? value.unscaled : value.unscaled / 10 ** value.scale;
}

/**
 * 顯示用小數位：去掉尾端的 0 後至少留 2 位，且不超過資料本身的精度。
 * 給 market 時：TAIFEX 最少 0 位（台指期 49,346 不顯示 .00）；FX 照資料精度（匯率 4 位）。
 */
export function displayDigits(value?: MarketDataDecimal, market?: string): number {
    if (!value || value.scale === null) return 0;
    if (market === 'FX') return value.scale;
    let significant = value.scale;
    let unscaled = Math.abs(value.unscaled);
    while (significant > 0 && unscaled % 10 === 0) {
        unscaled /= 10;
        significant -= 1;
    }
    return Math.min(value.scale, Math.max(market === 'TAIFEX' ? 0 : 2, significant));
}

// 台灣市場紅漲綠跌；美股、港股、加密貨幣（CRYPTO）、匯率（FX）綠漲紅跌。市場收 string，報價與持股的市場都能直接傳。
// 一組市場（持股總覽、配置比重這類跨市場的合計）：全部是綠漲的市場才綠漲，有台灣市場或一個市場都沒有時紅漲。
const RED_UP_MARKETS = new Set<string>(['TWSE', 'TPEX', 'ESB', 'TAIFEX']);

type DirectionToken = 'cherryRed' | 'mintGreen';

/** 決定漲跌色的市場：單一市場，或合計裡的全部市場。 */
export type DirectionMarket = string | readonly string[];

export function directionTokens(market: DirectionMarket): { up: DirectionToken; down: DirectionToken } {
    const redUp = typeof market === 'string'
        ? RED_UP_MARKETS.has(market)
        : market.length === 0 || market.some(entry => RED_UP_MARKETS.has(entry));
    return redUp
        ? { up: 'cherryRed', down: 'mintGreen' }
        : { up: 'mintGreen', down: 'cherryRed' };
}

// ───── 集合競價試撮 ─────

/**
 * 「試撮」小標籤：中性色外框（前景色），不跟漲紅跌綠、注意股的橘混在一起。比副標的字高，上下負外距不撐高那一行；
 * 中文字在小框裡看起來偏上，上內距多 1px（同報價卡的注意、處置標籤）。
 */
export const TRIAL_TAG = '-my-[3px] inline-flex items-center rounded-[3px] border border-current px-1 pb-px pt-[3px] text-[11px] font-normal leading-none tracking-[.06em] text-foreground';

/** 畫面要顯示的試撮價：只給報價卡、五檔卡畫，不進市值、損益與到價判斷。 */
export interface TrialAuction {
    /** 試撮價 */
    price: number;
    /** 試撮價本身的小數位（沒有成交價時用它決定顯示幾位） */
    priceDecimal: MarketDataDecimal;
    /** 試撮時間 HH:MM:SS（台北） */
    time: string;
    /** 這次試撮屬於哪一個交易日 YYYYMMDD */
    tradeDate: string;
    /** 那天的平盤價；沒有時漲跌、漲跌幅為 null */
    reference: number | null;
    change: number | null;
    changePercent: number | null;
    direction: 'up' | 'down' | 'flat';
    limit: 'limitUp' | 'limitDown' | null;
    /** 這段試撮時段結束的時刻（毫秒），過了就不再顯示 */
    expiresAt: number;
}

type TrialQuote = Pick<MarketQuote, 'market' | 'trialPrice' | 'trialTime' | 'tradeDate' | 'exchangeTime' | 'referencePrice'
    | 'limitUpPrice' | 'limitDownPrice' | 'nextTradeDate' | 'nextReferencePrice' | 'nextLimitUpPrice' | 'nextLimitDownPrice'>;

const TAIPEI_OFFSET_MS = 8 * 3_600_000;
/** 台股集合競價的試撮時段（台北 hhmmss）：盤前 08:30 起到開盤，收盤前 13:25 起到收盤；多留一分鐘給開盤、收盤那一筆撮合。 */
const TRIAL_WINDOWS: readonly { from: string; until: string }[] = [
    { from: '083000', until: '090100' },
    { from: '132500', until: '133100' },
];

function taipeiClock(now: number): { date: string; hhmmss: string; midnight: number } {
    const local = new Date(now + TAIPEI_OFFSET_MS);
    const pad = (value: number) => String(value).padStart(2, '0');
    const date = `${local.getUTCFullYear()}${pad(local.getUTCMonth() + 1)}${pad(local.getUTCDate())}`;
    const hhmmss = `${pad(local.getUTCHours())}${pad(local.getUTCMinutes())}${pad(local.getUTCSeconds())}`;
    const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - TAIPEI_OFFSET_MS;
    return { date, hhmmss, midnight };
}

function hhmmssToMs(hhmmss: string): number {
    return (Number(hhmmss.slice(0, 2)) * 3600 + Number(hhmmss.slice(2, 4)) * 60 + Number(hhmmss.slice(4, 6))) * 1000;
}

/** 兩個價格相減，照兩邊的小數位對齊成整數再算，避免 25.35 - 25.3 這類浮點誤差。 */
function decimalDiff(a: MarketDataDecimal, b: MarketDataDecimal): number {
    const scale = Math.max(a.scale ?? 0, b.scale ?? 0);
    const align = (value: MarketDataDecimal) => value.unscaled * 10 ** (scale - (value.scale ?? 0));
    return (align(a) - align(b)) / 10 ** scale;
}

/**
 * 報價現在該不該顯示試撮價：上市、上櫃，在今天（台北）的盤前或收盤前試撮時段裡，有那個時段的試撮價。
 * 盤前（行情還沒換日，nextTradeDate 比 tradeDate 新）漲跌對那天的平盤 nextReferencePrice、漲跌停用 next 欄位；
 * 收盤前、暫停後用當天的欄位，試撮時間要比最後一筆成交新。第一筆成交後行情服務就清掉試撮，這裡回 null。
 */
export function trialAuction(quote: TrialQuote | null | undefined, now: number = Date.now()): TrialAuction | null {
    if (!quote || (quote.market !== 'TWSE' && quote.market !== 'TPEX')) return null;
    const priceDecimal = quote.trialPrice;
    const price = decimalToNumber(priceDecimal);
    const trialClock = /^\d{6}/.exec(quote.trialTime ?? '')?.[0];
    if (!priceDecimal || price === null || !trialClock) return null;
    const opening = Boolean(quote.nextTradeDate && quote.nextTradeDate > (quote.tradeDate ?? ''));
    const tradeDate = opening ? quote.nextTradeDate! : quote.tradeDate;
    const clock = taipeiClock(now);
    if (!tradeDate || tradeDate !== clock.date) return null;
    if (!opening) {
        const lastTrade = /^\d{6}/.exec(quote.exchangeTime ?? '')?.[0];
        if (lastTrade && trialClock < lastTrade) return null;
    }
    const window = TRIAL_WINDOWS.find(entry => trialClock >= entry.from && trialClock < entry.until);
    if (!window || clock.hhmmss < window.from || clock.hhmmss >= window.until) return null;
    const referenceDecimal = opening ? quote.nextReferencePrice ?? quote.referencePrice : quote.referencePrice;
    const limitUp = decimalToNumber(opening ? quote.nextLimitUpPrice : quote.limitUpPrice);
    const limitDown = decimalToNumber(opening ? quote.nextLimitDownPrice : quote.limitDownPrice);
    const reference = decimalToNumber(referenceDecimal);
    const change = referenceDecimal && reference !== null ? decimalDiff(priceDecimal, referenceDecimal) : null;
    const changePercent = change !== null && reference ? change / reference * 100 : null;
    return {
        price,
        priceDecimal,
        time: `${trialClock.slice(0, 2)}:${trialClock.slice(2, 4)}:${trialClock.slice(4, 6)}`,
        tradeDate,
        reference,
        change,
        changePercent,
        direction: change === null || change === 0 ? 'flat' : change > 0 ? 'up' : 'down',
        limit: limitUp !== null && price >= limitUp ? 'limitUp' : limitDown !== null && price <= limitDown ? 'limitDown' : null,
        expiresAt: clock.midnight + hhmmssToMs(window.until),
    };
}

/** 卡片用的試撮價：時段結束那一刻自己重畫一次，沒有新報價進來也會換回成交價。 */
export function useTrialAuction(quote: TrialQuote | null | undefined): TrialAuction | null {
    const [, setTick] = useState(0);
    const trial = trialAuction(quote);
    const expiresAt = trial?.expiresAt ?? 0;
    useEffect(() => {
        if (!expiresAt) return;
        const timer = setTimeout(() => setTick(tick => tick + 1), Math.max(0, expiresAt - Date.now()) + 50);
        return () => clearTimeout(timer);
    }, [expiresAt]);
    return trial;
}
