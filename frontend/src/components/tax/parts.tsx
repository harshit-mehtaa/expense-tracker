import { createContext, useContext, useId, type ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageTabs, tabPanelProps, type PageTab } from '@/components/shared/PageTabs';
import { TypePill } from '@/components/investments/parts';
import { useAuth } from '@/contexts/AuthContext';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { cn } from '@/lib/utils';
import { useModal } from '@/hooks/useModal';

/**
 * Pieces every Tax Centre tab shares: the frame (header + tabs + panel), the modal the
 * profile and schedule editors open in, the regime and status pills, a progress bar and
 * the header's member select.
 */

export type TaxTab = 'overview' | 'deductions' | 'calendar' | 'insights' | 'itr2' | 'history' | 'hra';

export const TAX_TABS: readonly PageTab<TaxTab>[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'deductions', label: 'Deductions' },
  { id: 'calendar', label: 'Tax calendar' },
  { id: 'itr2', label: 'ITR-2 summary' },
  { id: 'hra', label: 'HRA calculator' },
  // The app's own tabs, after the mock's five.
  { id: 'insights', label: 'Insights' },
  { id: 'history', label: 'FY history' },
];

interface TaxTabsValue {
  tab: TaxTab;
  /** `schedule` opens the ITR-2 tab at one schedule (cg / os / hp / fa). */
  setTab: (tab: TaxTab, schedule?: string) => void;
  panelId: string;
  /** The schedule a link asked for (?tab=cg, ?schedule=cg), if any. */
  schedule?: string;
}

export const TaxTabsContext = createContext<TaxTabsValue | null>(null);

export function useTaxTabs(): TaxTabsValue {
  const ctx = useContext(TaxTabsContext);
  if (!ctx) throw new Error('useTaxTabs must be used inside the Tax Centre');
  return ctx;
}

/**
 * One tab's page: its own header (each tab's mock titles and actions differ), the tab
 * row, then the tab's body as the tabpanel.
 */
export function TaxFrame({ subtitle, title, titleLabel, controls, action, note, children }: {
  subtitle: ReactNode;
  title: ReactNode;
  titleLabel?: string;
  /** The tab's pickers and secondary buttons, before the header's shared tools. */
  controls?: ReactNode;
  /** The tab's primary action, last on the right. */
  action?: ReactNode;
  /** Under the title row: the Overview's lead line, the own-data note. */
  note?: ReactNode;
  children: ReactNode;
}) {
  const { tab, setTab, panelId } = useTaxTabs();
  return (
    <div className="space-y-6">
      <PageHeader subtitle={subtitle} title={title} titleLabel={titleLabel} controls={controls} action={action}>
        {note}
      </PageHeader>
      <div className="print:hidden">
        <PageTabs tabs={TAX_TABS} value={tab} onChange={(t) => setTab(t)} label="Tax Centre sections" panelId={panelId} />
      </div>
      <div {...tabPanelProps(panelId, tab)} className="space-y-5">
        {children}
      </div>
    </div>
  );
}

/** The overlay the profile form and schedule editors open in. Escape and the backdrop close it;
 * Tab stays inside and focus returns on close (useModal). */
export function TaxDialog({ title, subtitle, onClose, children, className }: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const panel = useModal(onClose);

  return (
    <div
      className="fixed inset-0 z-50 flex animate-fade items-center justify-center bg-overlay/35 p-4 backdrop-blur-[5px]"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cn('max-h-[90vh] w-full max-w-3xl animate-pop space-y-5 overflow-y-auto rounded-[18px] border border-border bg-card p-6 shadow-dialog', className)}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold">{title}</h2>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Old regime in the caution tint, new in the accent — as the mock's pills read. */
export function RegimePill({ regime, suffix = ' regime', className }: { regime: 'OLD' | 'NEW'; suffix?: string; className?: string }) {
  return (
    <TypePill className={cn(regime === 'NEW' ? 'bg-primary/[0.08] text-primary-text' : 'bg-caution/[0.15] text-caution-ink', className)}>
      {regime === 'NEW' ? 'New' : 'Old'}{suffix}
    </TypePill>
  );
}

export type PillTone = 'success' | 'primary' | 'caution' | 'danger' | 'muted' | 'warning';

const PILL_TONES: Record<PillTone, string> = {
  success: 'bg-success/[0.12] text-success-ink',
  primary: 'bg-primary/[0.08] text-primary-text',
  caution: 'bg-caution/[0.15] text-caution-ink',
  warning: 'bg-warning/[0.14] text-warning-ink',
  danger: 'bg-danger/[0.11] text-danger-ink',
  muted: 'bg-track text-muted-foreground',
};

/** A status pill; `dot` adds the mock's leading dot ("● Done"). */
export function StatusPill({ tone, dot = true, children }: { tone: PillTone; dot?: boolean; children: ReactNode }) {
  return dot
    ? <TypePill className={PILL_TONES[tone]}>{children}</TypePill>
    : <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', PILL_TONES[tone])}>{children}</span>;
}

/** A thin track with a fill, or several coloured segments. Decorative: the figures sit beside it. */
export function Meter({ value, max, className, fill = 'bg-primary', segments }: {
  value: number;
  max: number;
  className?: string;
  fill?: string;
  segments?: { value: number; className: string }[];
}) {
  const pct = (v: number) => (max > 0 ? Math.min(Math.max(v / max, 0), 1) * 100 : 0);
  return (
    <div aria-hidden="true" className={cn('h-2 w-full overflow-hidden rounded-full bg-track', className)}>
      {segments && segments.length > 0 ? (
        <div className="chart-bar-x flex h-full w-full">
          {segments.map((s, i) => <div key={i} className={cn('h-full transition-[width] duration-500 ease-out motion-reduce:transition-none', s.className)} style={{ width: `${pct(s.value)}%` }} />)}
        </div>
      ) : (
        <div className={cn('chart-bar-x h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none', fill)} style={{ width: `${pct(value)}%` }} />
      )}
    </div>
  );
}

/**
 * The header's "whose tax" select, bound to the app-wide Showing switch, for an admin.
 * `allowEveryone` is for tabs that can show the whole family; per-person tabs list only
 * people, and show the admin's own when the switch says Everyone.
 */
export function MemberScopeSelect({ allowEveryone }: { allowEveryone: boolean }) {
  const { user } = useAuth();
  const { isAdmin, viewUserId, setViewUserId, members } = useMemberSelector();
  if (!isAdmin || members.length < 2) return null;
  const value = viewUserId ?? (allowEveryone ? '' : user?.id ?? '');
  return (
    <div className="relative flex items-center">
      <select
        value={value}
        onChange={(e) => setViewUserId(e.target.value || undefined)}
        aria-label="Whose tax to show"
        className="h-11 cursor-pointer appearance-none rounded-xl border border-border bg-card pl-3.5 pr-9 text-sm font-semibold text-foreground transition-colors hover:border-border-strong focus:outline-none focus:ring-2 focus:ring-ring"
      >
        {allowEveryone && <option value="">Everyone</option>}
        {members.map((m) => <option key={m.id} value={m.id}>{m.name.split(/\s+/)[0]}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground transition-transform duration-150" aria-hidden="true" />
    </div>
  );
}

/** A table cell header with the mock's small muted label. */
export const thClass = 'px-3 pb-3 pt-1 text-xs font-semibold text-muted-foreground';
export const tdClass = 'px-3 py-3.5';
