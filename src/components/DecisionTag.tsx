import { DECISION_TAG_CLASS, decisionTagOf, type DecisionGate } from '../lib/gate';
export function DecisionTag({ decision }: { decision: DecisionGate | null | undefined }) {
  if (!decision) return <span className="shrink-0 rounded-full border border-[var(--border)] px-1.5 py-px text-[10px] text-[var(--muted-foreground)]">判讀中</span>;
  const label = decisionTagOf(decision);
  return <span className={`shrink-0 rounded-full border px-1.5 py-px text-[10px] font-semibold ${DECISION_TAG_CLASS[label]}`}>{label}</span>;
}
