import { useSyncExternalStore } from 'react';
import { getConfig, subscribeConfig, updateConfig, type TechAnalysisConfig } from '../store/configCore';

export function useTechAnalysisConfig(): TechAnalysisConfig {
  return useSyncExternalStore(subscribeConfig, getConfig, getConfig);
}

export function getTechAnalysisConfig(): TechAnalysisConfig {
  return getConfig();
}

export async function updateTechAnalysisConfig(patch: Partial<TechAnalysisConfig>): Promise<void> {
  updateConfig(patch);
}
