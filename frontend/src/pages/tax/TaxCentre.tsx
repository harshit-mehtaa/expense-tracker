import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { usePanelId } from '@/components/shared/PageTabs';
import { TAX_TABS, TaxTabsContext, type TaxTab } from '@/components/tax/parts';
import OverviewTab from './OverviewTab';
import DeductionsTab from './DeductionsTab';
import TaxCalendarTab from './TaxCalendarTab';
import InsightsTab from './InsightsTab';
import ITR2Summary from './ITR2Summary';
import FYHistoryTab from './FYHistoryTab';
import HRATab from './HRATab';

/**
 * Ids the page used before the reskin folded 13 tabs into 7. Links and bookmarks into
 * /tax?tab=… still land where that content now lives; a schedule id also opens the
 * ITR-2 summary at that schedule.
 */
const ALIASES: Record<string, { tab: TaxTab; schedule?: string }> = {
  summary: { tab: 'overview' },
  advance: { tab: 'overview' },
  '80c': { tab: 'deductions' },
  '80dtracker': { tab: 'deductions' },
  taxcalendar: { tab: 'calendar' },
  fyhistory: { tab: 'history' },
  cg: { tab: 'itr2', schedule: 'cg' },
  os: { tab: 'itr2', schedule: 'os' },
  hp: { tab: 'itr2', schedule: 'hp' },
  fa: { tab: 'itr2', schedule: 'fa' },
};

const isTab = (v: string): v is TaxTab => TAX_TABS.some((t) => t.id === v);

/** Resolve ?tab= (and ?schedule=) to a tab, falling back to the Overview for anything unknown. */
export function resolveTaxTab(tab: string | null, schedule: string | null): { tab: TaxTab; schedule?: string } {
  if (tab && isTab(tab)) return { tab, schedule: tab === 'itr2' ? schedule ?? undefined : undefined };
  if (tab && ALIASES[tab]) return ALIASES[tab];
  return { tab: 'overview' };
}

export default function TaxCentrePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const panelId = usePanelId();
  const { tab, schedule } = resolveTaxTab(searchParams.get('tab'), searchParams.get('schedule'));

  // Kept in the URL so Back, reload and links from other pages land on the right tab.
  const setTab = useCallback((next: TaxTab, nextSchedule?: string) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      if (next === 'overview') params.delete('tab');
      else params.set('tab', next);
      if (nextSchedule) params.set('schedule', nextSchedule);
      else params.delete('schedule');
      return params;
    });
  }, [setSearchParams]);

  const value = useMemo(() => ({ tab, setTab, panelId, schedule }), [tab, setTab, panelId, schedule]);

  return (
    <TaxTabsContext.Provider value={value}>
      {tab === 'overview' && <OverviewTab />}
      {tab === 'deductions' && <DeductionsTab />}
      {tab === 'calendar' && <TaxCalendarTab />}
      {tab === 'insights' && <InsightsTab />}
      {tab === 'itr2' && <ITR2Summary />}
      {tab === 'history' && <FYHistoryTab />}
      {tab === 'hra' && <HRATab />}
    </TaxTabsContext.Provider>
  );
}
