import { useEffect, useState } from 'react';
import { Button, Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, Input, toast } from '@cubelv/sdk';
import { updateTechAnalysisConfig } from '../stores/techAnalysisConfigStore';
import type { AiSource } from '../lib/ai';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: any;
  isGuest: boolean;
  onSaved: () => void;
}

const SOURCES: { id: AiSource; name: string; note: string }[] = [
  { id: 'agnes', name: 'Agnes', note: '免費，填自己的 Agnes 金鑰' },
  { id: 'groq', name: 'Groq', note: '免費，填自己的 Groq 金鑰' },
  { id: 'cohere', name: 'Cohere', note: '免費，填自己的 Cohere 金鑰' },
  { id: 'nvidia', name: 'NVIDIA', note: '免費，填自己的 NVIDIA 金鑰' },
];

const KEY_FIELDS: { id: AiSource; field: string; label: string }[] = [
  { id: 'agnes', field: 'agnesKey', label: 'Agnes 金鑰' },
  { id: 'groq', field: 'groqKey', label: 'Groq 金鑰' },
  { id: 'cohere', field: 'cohereKey', label: 'Cohere 金鑰' },
  { id: 'nvidia', field: 'nvidiaKey', label: 'NVIDIA 金鑰' },
];

export function SettingsDialog({ open, onOpenChange, config, isGuest, onSaved }: Props) {
  const [form, setForm] = useState<any>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      aiSource: ['agnes', 'groq', 'cohere', 'nvidia'].includes(config?.aiSource) ? config.aiSource : 'agnes',
      agnesKey: config?.agnesKey || '',
      groqKey: config?.groqKey || '',
      cohereKey: config?.cohereKey || '',
      nvidiaKey: config?.nvidiaKey || '',
      visibleBars: Number(config?.visibleBars) || 60,
      marginUnit: config?.marginUnit === 'amount' ? 'amount' : 'lots',
      finmindToken: config?.finmindToken || '',
      dayTradeNotify: config?.dayTradeNotify !== false,
    });
  }, [open, config]);

  const set = (key: string, value: unknown) => setForm((prev: any) => ({ ...prev, [key]: value }));

  const save = async () => {
    setSaving(true);
    try {
      const bars = Math.max(40, Math.min(300, Math.round(Number(form.visibleBars) || 60)));
      await updateTechAnalysisConfig({
        aiSource: form.aiSource,
        agnesKey: String(form.agnesKey || '').trim(),
        groqKey: String(form.groqKey || '').trim(),
        cohereKey: String(form.cohereKey || '').trim(),
        nvidiaKey: String(form.nvidiaKey || '').trim(),
        visibleBars: bars,
        marginUnit: form.marginUnit === 'amount' ? 'amount' : 'lots',
        finmindToken: String(form.finmindToken || '').trim(),
        dayTradeNotify: form.dayTradeNotify !== false,
      } as any);
      toast('設定已儲存');
      onSaved();
      onOpenChange(false);
    } catch (error) {
      toast.error(`儲存失敗：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>技術分析設定</DialogTitle>
        </DialogHeader>
        <div className="max-h-[62vh] space-y-5 overflow-y-auto py-1 pr-1">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-medium">當沖通知</div>
              <Button type="button" size="sm" variant={form.dayTradeNotify !== false ? 'brand' : 'outline'}
                onClick={() => set('dayTradeNotify', form.dayTradeNotify === false)}>
                {form.dayTradeNotify !== false ? '開' : '關'}
              </Button>
            </div>
            <p className="text-xs leading-5 text-[var(--muted-foreground)]">條件與畫面上的前 50 檔候選池同一套（先分多空再檢核），ETF 與權證不列入。App 開著時平日 09:00–13:30 每分鐘掃描，符合進場條件推播一次，13:30 給總結；第一次開啟請允許通知權限，沒允許就只在畫面顯示。</p>
          </div>
          <div className="space-y-2">
            <div className="text-sm font-semibold">AI 來源</div>
            <div className="space-y-1.5">
              {SOURCES.map(source => {
                const disabled = false;
                const active = form.aiSource === source.id;
                return (
                  <button
                    key={source.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => set('aiSource', source.id)}
                    className={`flex w-full items-start gap-3 rounded-md border px-3 py-2 text-left transition-colors ${active ? 'border-[var(--primary)] bg-[var(--accent)]' : 'border-[var(--border)]'} ${disabled ? 'cursor-not-allowed opacity-45' : 'hover:bg-[var(--accent)]/60'}`}
                  >
                    <span className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full border ${active ? 'border-[var(--primary)] bg-[var(--primary)]' : 'border-[var(--muted-foreground)]'}`} />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">{source.name}</span>
                      <span className="block text-xs leading-5 text-[var(--muted-foreground)]">{source.note}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-semibold">自己的四顆腦金鑰</div>
            <p className="text-xs leading-5 text-[var(--muted-foreground)]">先用選到的那顆，失敗會自動切換下一家有填金鑰的，整輪都失敗才跳錯誤；成功的那家會變成選定。金鑰只存在這台裝置。</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {KEY_FIELDS.map(item => (
                <label key={item.id} className="space-y-1">
                  <span className="text-xs text-[var(--muted-foreground)]">{item.label}</span>
                  <Input
                    type="password"
                    value={form[item.field] || ''}
                    placeholder="貼上金鑰"
                    autoComplete="off"
                    onChange={event => set(item.field, event.target.value)}
                  />
                </label>
              ))}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-sm font-medium">圖上顯示幾根 K</span>
            <Input type="number" min={40} max={300} value={form.visibleBars ?? 60} onChange={event => set('visibleBars', event.target.value)} />
            <span className="block text-xs text-[var(--muted-foreground)]">40～300，預設 60，只決定圖表一開始顯示幾根 K。統計通道、趨勢線、支撐壓力會依畫面上目前看得到的範圍即時重算，不受這裡限制；圖上的開關會記住，關掉哪一條下次打開還是關的。</span>
          </label>

          <label className="block space-y-1">
            <span className="text-sm font-medium">FinMind 金鑰（選填）</span>
            <Input
              type="password"
              value={form.finmindToken || ''}
              placeholder="免費層可以不填"
              autoComplete="off"
              onChange={event => set('finmindToken', event.target.value)}
            />
            <span className="block text-xs text-[var(--muted-foreground)]">日 K 與融資融券走 FinMind 免費層，不用填；填入贊助會員金鑰可以提高查詢額度。</span>
          </label>


          <div className="space-y-2">
            <div className="text-sm font-medium">融資融券顯示單位</div>
            <div className="flex gap-2">
              <Button type="button" size="sm" variant={form.marginUnit === 'lots' ? 'brand' : 'outline'} onClick={() => set('marginUnit', 'lots')}>張數</Button>
              <Button type="button" size="sm" variant={form.marginUnit === 'amount' ? 'brand' : 'outline'} onClick={() => set('marginUnit', 'amount')}>金額（億元）</Button>
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">圖上柱體一律用張數畫，切到金額只影響滑鼠移上去與文字的顯示。</p>
          </div>

        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={save} disabled={saving}>{saving ? '儲存中…' : '儲存'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
