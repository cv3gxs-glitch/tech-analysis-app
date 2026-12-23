/**
 * AI 來源自動切換：只有填了金鑰的供應商進輪替，先試目前選的，
 * 失敗自動試下一個，整輪都失敗才把各家原因一起丟出。純函式、無匯入。
 */

export type AiSource = 'agnes' | 'groq' | 'cohere' | 'nvidia';

export const AI_SOURCES: AiSource[] = ['agnes', 'groq', 'cohere', 'nvidia'];

export const AI_SOURCE_LABEL: Record<AiSource, string> = {
  agnes: 'Agnes',
  groq: 'Groq',
  cohere: 'Cohere',
  nvidia: 'NVIDIA',
};

export interface AiKeys {
  agnesKey: string;
  groqKey: string;
  cohereKey: string;
  nvidiaKey: string;
}

export const keyOfSource = (keys: AiKeys, source: AiSource): string =>
  String(
    source === 'agnes' ? keys.agnesKey
      : source === 'groq' ? keys.groqKey
        : source === 'cohere' ? keys.cohereKey
          : keys.nvidiaKey,
  ).trim();

/** 有填金鑰的供應商（固定順序）。 */
export function filledSources(keys: AiKeys): AiSource[] {
  return AI_SOURCES.filter(source => keyOfSource(keys, source).length > 0);
}

/** 輪替順序：目前選的排第一（有填金鑰才算），其餘有填的依固定順序接著。 */
export function rotationOrder(selected: string, keys: AiKeys): AiSource[] {
  const filled = filledSources(keys);
  const first = filled.find(source => source === selected);
  if (!first) return filled;
  return [first, ...filled.filter(source => source !== first)];
}

export interface RotationSuccess<T> {
  source: AiSource;
  value: T;
  /** 這次成功前失敗過的供應商（給畫面提示已自動切換） */
  failedBefore: AiSource[];
}

/**
 * 依輪替順序逐家嘗試；任一家成功就回傳，中途失敗不丟錯。
 * 整輪失敗才丟一個彙總錯誤，簡短列各家原因。沒填金鑰直接丟「尚未填入金鑰」。
 */
export async function runWithAiFallback<T>(
  selected: string,
  keys: AiKeys,
  attempt: (source: AiSource, key: string) => Promise<T>,
): Promise<RotationSuccess<T>> {
  const order = rotationOrder(selected, keys);
  if (!order.length) {
    throw new Error('尚未填入金鑰：請到右上角設定，填入 Agnes、Groq、Cohere 或 NVIDIA 任一家的金鑰');
  }
  const failures: string[] = [];
  const failedBefore: AiSource[] = [];
  for (const source of order) {
    try {
      const value = await attempt(source, keyOfSource(keys, source));
      return { source, value, failedBefore };
    } catch (error) {
      failedBefore.push(source);
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${AI_SOURCE_LABEL[source]}：${message.slice(0, 120)}`);
    }
  }
  throw new Error(`AI 全部失敗（已自動切換 ${order.length} 家）：${failures.join('；')}`);
}
