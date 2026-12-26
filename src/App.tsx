import { useEffect } from 'react';
import { TechAnalysisHome } from './views/TechAnalysisView';
import { startDayTradeNotify } from './data/daytradeNotify';

export default function App() {
  useEffect(() => { startDayTradeNotify(); }, []);
  return (
    <div className="h-full min-h-0 bg-[var(--background)] text-[var(--foreground)]" style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <div className="flex h-full min-h-0 flex-col">
        <TechAnalysisHome />
      </div>
    </div>
  );
}
