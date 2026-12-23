import { useState } from 'react';
import { Button, type ThemeColors } from '@cubelv/sdk';
import type { DayTradeCheck, DayTradePosition, DayTradeSide, PositionResult } from '../lib/daytradeCandidate';
import { DEFAULT_DAYTRADE_THRESHOLDS } from '../lib/daytradeCandidate';
import { isUS, marketClock } from '../lib/markets';
import { fmtTickPrice, roundToTick } from '../lib/tickFormat';
import { dayTradeDirColor } from './DayTradeCheckCard';

interface Props {
  market: string;
  symbol: string;
  position: DayTradePosition | null;
  result: PositionResult | null;
  check: DayTradeCheck | null;
  price: number | null;
  colors: ThemeColors;
  onSave: (position: DayTradePosition) => void;
  onClear: () => void;
}

const inputClass = 'h-8 w-full rounded-md border border-[var(--border)] bg-[var(--background)] px-2 text-xs text-[var(--foreground)] placeholder:text-[var(--muted-foreground)]';

const fmtMoney = (value: number): string => {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}${Math.round(Math.abs(value)).toLocaleString('zh-TW')}`;
};

/** 「我的當沖部位」摺疊列：有部位時收合狀態也看得到損益與距停損／停利，點開才輸入。 */
export function PositionBox({ market, symbol, position, result, check, price, colors, onSave, onClear }: Props) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<DayTradeSide>('long');
  const [entry, setEntry] = useState('');
  const [lots, setLots] = useState('');
  const [stop, setStop] = useState('');
  const [target, setTarget] = useState('');
  const [trailing, setTrailing] = useState(String(DEFAULT_DAYTRADE_THRESHOLDS.trailingPct));
  const [error, setError] = useState('');
  const lotUnit = isUS(market) ? '股' : '張';

  const startEdit = () => {
    setError('');
    if (position) {
      setSide(position.side);
      setEntry(String(position.entry));
      setLots(String(position.lots));
      setStop(position.stop !== null ? String(position.stop) : '');
      setTarget(position.target !== null ? String(position.target) : '');
      setTrailing(String(position.trailingPct));
    } else {
      const levels = check?.ok ? check.levels : null;
      const startPrice = levels ? levels.entryHigh : price;
      setSide(check?.ok ? check.side : 'long');
      setEntry(startPrice && startPrice > 0 ? fmtTickPrice(market, startPrice).replace(/,/g, '') : '');
      setLots('1');
      setStop(levels ? fmtTickPrice(market, levels.stop).replace(/,/g, '') : '');
      setTarget(levels ? fmtTickPrice(market, levels.target).replace(/,/g, '') : '');
      setTrailing(String(DEFAULT_DAYTRADE_THRESHOLDS.trailingPct));
    }
    setOpen(true);
  };

  const save = () => {
    const entryNum = Number(entry);
    const lotsNum = Number(lots);
    if (!Number.isFinite(entryNum) || entryNum <= 0) {
      setError('請填進場價');
      return;
    }
    if (!Number.isFinite(lotsNum) || lotsNum <= 0) {
      setError(`請填${lotUnit}數`);
      return;
    }
    const stopNum = Number(stop);
    const targetNum = Number(target);
    const trailNum = Number(trailing);
    onSave({
      market,
      symbol,
      side,
      entry: roundToTick(market, entryNum),
      lots: lotsNum,
      stop: Number.isFinite(stopNum) && stopNum > 0 ? roundToTick(market, stopNum) : null,
      target: Number.isFinite(targetNum) && targetNum > 0 ? roundToTick(market, targetNum) : null,
      trailingPct: Number.isFinite(trailNum) && trailNum > 0 ? trailNum : DEFAULT_DAYTRADE_THRESHOLDS.trailingPct,
      day: marketClock(market).ymd,
      openedAt: Date.now(),
    });
    setOpen(false);
    setError('');
  };

  if (!open) {
    if (!position || !result) {
      return (
        <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] px-2 py-1.5">
          <button type="button" onClick={startEdit} className="flex w-full items-center gap-2 text-left text-xs">
            <span className="font-semibold text-[var(--foreground)]">我的當沖部位</span>
            <span className="min-w-0 flex-1 truncate text-[var(--muted-foreground)]">未設定</span>
            <span className="shrink-0 text-[var(--muted-foreground)]">填進場價 ›</span>
          </button>
        </div>
      );
    }
    const pnlColor = result.pnl >= 0 ? dayTradeDirColor('long', market, colors) : dayTradeDirColor('short', market, colors);
    const distBits: string[] = [];
    if (result.stop !== null && result.distStopPct !== null) distBits.push(`停損 ${fmtTickPrice(market, result.stop)}（距 ${result.distStopPct.toFixed(1)}%）`);
    if (result.target !== null && result.distTargetPct !== null) distBits.push(`目標 ${fmtTickPrice(market, result.target)}（距 ${result.distTargetPct.toFixed(1)}%）`);
    if (result.trailingStop !== null) distBits.push(`移動停利 ${fmtTickPrice(market, result.trailingStop)}`);
    return (
      <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] p-2">
        <button type="button" onClick={startEdit} className="flex w-full items-baseline gap-1.5 text-left text-xs">
          <span className="shrink-0 font-semibold text-[var(--foreground)]">我的部位</span>
          <span className="shrink-0 text-[var(--muted-foreground)]">
            {position.side === 'long' ? '做多' : '做空'} {position.lots} {lotUnit} @ {fmtTickPrice(market, position.entry)}
          </span>
          <span className="ml-auto shrink-0 font-mono tabular-nums" style={{ color: pnlColor }}>
            {result.pnlPct > 0 ? '+' : ''}{result.pnlPct.toFixed(2)}% · {fmtMoney(result.pnl)} 元
          </span>
        </button>
        {distBits.length > 0 && (
          <div className="mt-0.5 text-[11px] leading-4 text-[var(--muted-foreground)]">{distBits.join(' · ')}</div>
        )}
        {result.warnings.map(warning => (
          <div key={warning} className="mt-0.5 text-[11px] leading-4 font-medium text-[var(--destructive)]">{warning}</div>
        ))}
      </div>
    );
  }

  return (
    <div className="mx-1 mb-1 rounded-md border border-[var(--border)] bg-[var(--background)] p-2">
      <div className="flex items-center gap-1.5">
        <span className="text-xs font-semibold text-[var(--foreground)]">我的當沖部位</span>
        <span className="text-[10px] text-[var(--muted-foreground)]">{symbol}</span>
        <button type="button" onClick={() => { setOpen(false); setError(''); }} className="ml-auto text-[11px] text-[var(--muted-foreground)]">收起</button>
      </div>
      <div className="mt-1.5 space-y-1.5">
        <div className="flex items-center gap-1.5">
          <Button type="button" size="xs" variant={side === 'long' ? 'brand' : 'outline'} onClick={() => setSide('long')}>做多</Button>
          <Button type="button" size="xs" variant={side === 'short' ? 'brand' : 'outline'} onClick={() => setSide('short')}>做空</Button>
          <span className="ml-auto text-[10px] text-[var(--muted-foreground)]">單位：{lotUnit}</span>
        </div>
        <div className="grid grid-cols-3 gap-1">
          <label className="space-y-0.5">
            <span className="block text-[10px] text-[var(--muted-foreground)]">進場價</span>
            <input inputMode="decimal" value={entry} onChange={event => setEntry(event.target.value)} className={inputClass} placeholder="例 100" />
          </label>
          <label className="space-y-0.5">
            <span className="block text-[10px] text-[var(--muted-foreground)]">{lotUnit}數</span>
            <input inputMode="decimal" value={lots} onChange={event => setLots(event.target.value)} className={inputClass} placeholder="1" />
          </label>
          <label className="space-y-0.5">
            <span className="block text-[10px] text-[var(--muted-foreground)]">回落 % 停利</span>
            <input inputMode="decimal" value={trailing} onChange={event => setTrailing(event.target.value)} className={inputClass} placeholder="0.8" />
          </label>
          <label className="space-y-0.5">
            <span className="block text-[10px] text-[var(--muted-foreground)]">停損價</span>
            <input inputMode="decimal" value={stop} onChange={event => setStop(event.target.value)} className={inputClass} placeholder="選填" />
          </label>
          <label className="space-y-0.5">
            <span className="block text-[10px] text-[var(--muted-foreground)]">目標價</span>
            <input inputMode="decimal" value={target} onChange={event => setTarget(event.target.value)} className={inputClass} placeholder="選填" />
          </label>
        </div>
        {error && <div className="text-[11px] text-[var(--destructive)]">{error}</div>}
        <div className="flex items-center gap-1.5">
          {position && (
            <Button type="button" size="xs" variant="destructive-outline" onClick={() => { onClear(); setOpen(false); }}>清除部位</Button>
          )}
          <Button type="button" size="xs" variant="brand" className="ml-auto" onClick={save}>儲存</Button>
        </div>
      </div>
    </div>
  );
}
