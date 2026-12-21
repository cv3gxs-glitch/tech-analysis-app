/**
 * 股價跳動單位（升降單位）：
 * 台股依價格級距 0.01／0.05／0.1／0.5／1／5 元，美股 0.01 美元。
 * 分析文案與四線數值一律四捨五入到合法跳動價再顯示，
 * 不出現 2,142.73 這種不存在的價位。
 */
export function isUsMarket(market?: string | null): boolean {
  const m = (market || '').toUpperCase();
  return m === 'NASDAQ' || m === 'NYSE' || m === 'AMEX' || m === 'US';
}

export function tickSize(market: string | null | undefined, price: number): number {
  if (isUsMarket(market)) return 0.01;
  const p = Math.abs(price);
  if (p < 10) return 0.01;
  if (p < 50) return 0.05;
  if (p < 100) return 0.1;
  if (p < 500) return 0.5;
  if (p < 1000) return 1;
  return 5;
}

/** 四捨五入到該價位級距的合法跳動價（避免浮點誤差） */
export function roundToTick(market: string | null | undefined, value: number): number {
  if (!Number.isFinite(value)) return value;
  const tick = tickSize(market, value);
  const decimals = tick >= 1 ? 0 : tick >= 0.1 ? tick === 0.5 ? 1 : 1 : 2;
  const units = value / tick;
  const nearest = Math.round(units + (value >= 0 ? 1e-9 : -1e-9));
  const out = nearest * tick;
  return Number(out.toFixed(decimals));
}

function tickDecimals(tick: number): number {
  if (tick >= 1) return 0;
  if (tick >= 0.1) return 1;
  return 2;
}

/** 格式化分析用價位：先取到合法跳動價，再加千分位顯示（不補多餘的 0） */
export function fmtTickPrice(market: string | null | undefined, value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const tick = tickSize(market, value);
  const rounded = roundToTick(market, value);
  const maxDigits = tickDecimals(tick);
  return rounded.toLocaleString('zh-TW', { minimumFractionDigits: 0, maximumFractionDigits: maxDigits });
}

/**
 * AI 回覆清理：價位字眼後面的小數價（例如「支撐 12.34」）若不符合該股跳動單位，
 * 轉成合法跳動價。比例（0.618）、百分比、評分等一律不動。
 */
export function sanitizePriceText(text: string, market?: string | null): string {
  if (!text) return text;
  const cue = '(支撐|壓力|均價線|均價|現價|股價|收盤|收在|站上|跌破|跌到|回到|漲到|跌至|漲至|高點|低點|上軌|下軌|中線|通道|價位|目標|停損|防守|進場|轉強|轉弱|成本)';
  const re = new RegExp(`(${cue}[^\\d\\n]{0,4})(\\d{1,3}(?:,\\d{3})+|\\d+)(\\.\\d+)?(?![\\d%])`, 'g');
  return text.replace(re, (whole, prefix: string, intPart: string, frac: string | undefined) => {
    if (!frac) return whole;
    const value = Number(`${intPart.replace(/,/g, '')}${frac}`);
    if (!Number.isFinite(value) || value < 10) return whole;
    const rounded = roundToTick(market, value);
    if (Math.abs(rounded - value) < 1e-9) return whole;
    return `${prefix}${fmtTickPrice(market, value)}`;
  });
}
