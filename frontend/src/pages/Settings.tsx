import { useState } from 'react';
import { RecentImports } from '@/components/imports/RecentImports';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Globe, RefreshCw, Download, DatabaseBackup, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { useFY } from '@/contexts/FYContext';
import { downloadTransactionsCsv } from '@/api/transactions';
import { downloadDatabaseBackup } from '@/api/admin';
import api from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import CategoriesPage from '@/pages/admin/Categories';
import FamilyMembersPage from '@/pages/admin/FamilyMembers';
import { PageHeader } from '@/components/shared/PageHeader';
import { FYSelect } from '@/components/shared/FYSelect';
import { PageTabs, tabPanelProps, usePanelId } from '@/components/shared/PageTabs';
import { PermissionsCard } from '@/components/settings/PermissionsCard';
import { FamilyCard } from '@/components/settings/FamilyCard';
import { ActivityTab } from '@/components/settings/ActivityTab';
import { NomineesTab } from '@/components/settings/NomineesTab';

function ExchangeRateSettings() {
  const qc = useQueryClient();
  const { user } = useAuth();
  // Rates are family-wide and the PUT is admin-only, so members see them read-only.
  const isAdmin = user?.role === 'ADMIN';
  const { data: rates = [] } = useQuery({
    queryKey: ['exchange-rates'],
    queryFn: () => api.get<{ data: any[] }>('/investments/exchange-rates').then((r) => r.data.data),
  });

  const [editRates, setEditRates] = useState<Record<string, string>>({});

  const updateMutation = useMutation({
    mutationFn: ({ currency, rate }: { currency: string; rate: number }) =>
      api.put(`/investments/exchange-rates/${currency}`, { rate }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['exchange-rates'] }),
  });

  return (
    <div data-card="" className="rounded-3xl border border-border bg-card p-5 sm:p-7 space-y-4">
      <h2 className="eyebrow flex items-center gap-2"><Globe className="h-4 w-4" aria-hidden="true" /> Exchange rates (₹ per 1 unit)</h2>
      <p className="text-sm text-muted-foreground">Used for foreign equity INR valuation. Update periodically for accurate portfolio values.</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
        {rates.map((r: any) => (
          <div key={r.fromCurrency} className="space-y-1">
            <Label>{r.fromCurrency}/INR</Label>
            {isAdmin ? <div className="flex gap-2">
              <Input
                type="number"
                step="0.01"
                value={editRates[r.fromCurrency] ?? String(r.rate)}
                onChange={(e) => setEditRates((p) => ({ ...p, [r.fromCurrency]: e.target.value }))}
                className="text-sm"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={() => updateMutation.mutate({ currency: r.fromCurrency, rate: Number(editRates[r.fromCurrency] ?? r.rate) })}
                disabled={updateMutation.isPending}
              >
                <RefreshCw className="h-3 w-3" />
              </Button>
            </div> : <p className="text-sm font-semibold tabular-nums">{String(r.rate)}</p>}
            <p className="text-xs text-muted-foreground">Updated {formatDate(r.updatedAt)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// URL-backed tabs (?tab=…), same pattern as Assets.tsx. This is the reskin's "Family
// settings": things the whole family shares. Personal settings (profile, password,
// theme, log out) are on My settings (/me). /categories and /family redirect here.
const TABS = ['members', 'categories', 'nominees', 'activity', 'data'] as const;
type SettingsTab = (typeof TABS)[number];
const TAB_LABEL: Record<SettingsTab, string> = {
  members: 'Members',
  categories: 'Categories',
  nominees: 'Nominees',
  activity: 'Activity',
  data: 'Data & backup',
};
// The only gate on this tab (the /family route no longer has its own): for anyone else
// the tab isn't listed and its URL shows the first tab they have, so the roster never
// mounts. The API behind it is admin-only regardless.
const ADMIN_ONLY_TABS: ReadonlySet<SettingsTab> = new Set(['members']);
// Old ids, so bookmarks from before the split still land somewhere sensible.
const TAB_ALIASES: Record<string, SettingsTab> = { family: 'members' };
// Old tabs whose contents moved to My settings (profile, password, theme, session).
const MOVED_TO_MY_SETTINGS: ReadonlySet<string> = new Set(['general', 'appearance', 'security']);

// Array membership, not an object-key lookup, so `?tab=constructor` isn't accepted.
function isTab(v: string): v is SettingsTab {
  return (TABS as readonly string[]).includes(v);
}

export default function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const [searchParams, setSearchParams] = useSearchParams();
  const panelId = usePanelId();
  // Above the early return below: hooks must run in the same order on every render.
  const [inviting, setInviting] = useState(false);
  const visibleTabs = TABS.filter((tab) => !ADMIN_ONLY_TABS.has(tab) || isAdmin);
  const defaultTab = visibleTabs[0];
  const rawTab = searchParams.get('tab');
  if (rawTab && MOVED_TO_MY_SETTINGS.has(rawTab)) return <Navigate to="/me" replace />;
  const requested = rawTab ? (Object.prototype.hasOwnProperty.call(TAB_ALIASES, rawTab) ? TAB_ALIASES[rawTab] : rawTab) : null;
  // Not rewritten in the URL when hidden: if auth resolves after the first render, an
  // admin's ?tab=members then shows the right tab without a redirect dance.
  const activeTab: SettingsTab = requested && isTab(requested) && visibleTabs.includes(requested) ? requested : defaultTab;
  function setActiveTab(tab: SettingsTab) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === defaultTab) next.delete('tab');
      else next.set('tab', tab);
      return next;
    }, { replace: true });
  }

  return (
    <div className="space-y-6">
      <PageHeader
        // Not "only admins can change these": any member may edit categories (the
        // category routes have no admin guard). Members and backups are admin-only.
        eyebrow={isAdmin ? 'Shared by the whole family · members and backups are admin-only' : 'Shared by the whole family'}
        title="Family settings"
        actions={activeTab === 'data'
          // The CSV export on Data & backup is per financial year.
          ? <FYSelect />
          : activeTab === 'members' && isAdmin
            ? (
              <Button className="h-11 rounded-xl px-5" onClick={() => setInviting(true)}>
                <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> Add member
              </Button>
            )
            : undefined}
      />

      <PageTabs
        label="Family settings sections"
        tabs={visibleTabs.map((id) => ({ id, label: TAB_LABEL[id] }))}
        value={activeTab}
        onChange={setActiveTab}
        panelId={panelId}
      />

      <div {...tabPanelProps(panelId, activeTab)}>
        {activeTab === 'members'
          ? <MembersTab inviting={inviting} setInviting={setInviting} />
          : TAB_CONTENT[activeTab]()}
      </div>
    </div>
  );
}

/**
 * Members, as the reskin lays it out: the roster and the permissions table on the left,
 * the family's fixed conventions and the backup on the right.
 */
function MembersTab({ inviting, setInviting }: { inviting: boolean; setInviting: (open: boolean) => void }) {
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
        <FamilyMembersPage addOpen={inviting} onAddOpenChange={setInviting} />
        <PermissionsCard />
      </div>
      <div className="min-w-0 space-y-5">
        <FamilyCard />
        <DataBackupSettings compact />
      </div>
    </div>
  );
}

// A map, not a ternary: a new tab id can't silently fall through to another tab.
// Members is drawn by MembersTab above, since it shares the header's invite state.
const TAB_CONTENT: Record<Exclude<SettingsTab, 'members'>, () => JSX.Element> = {
  categories: () => <CategoriesPage />,
  nominees: () => <NomineesTab />,
  activity: () => <ActivityTab />,
  data: () => (
    <div className="grid gap-5 xl:grid-cols-2">
      <DataBackupSettings />
      <ExchangeRateSettings />
    </div>
  ),
};

/**
 * Exports and backups. Deliberately says nothing about when a backup last ran: nothing
 * schedules one, so any "backed up today" line would be invented. Restore is a server
 * command, not a button (see backupService.ts for why). `compact` is the Members tab's
 * card: the two downloads and a warning, with the details left to the Data tab.
 */
function DataBackupSettings({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const { selectedFY } = useFY();
  const isAdmin = user?.role === 'ADMIN';
  const [busy, setBusy] = useState<'csv' | 'backup' | null>(null);

  // Failures reach the user through the api:error toast; this only resets the button.
  async function run(kind: 'csv' | 'backup', fn: () => Promise<void>) {
    setBusy(kind);
    try {
      await fn();
    } catch {
      // Already surfaced by the api interceptor's toast.
    } finally {
      setBusy(null);
    }
  }

  const backupButton = (
    <Button variant="outline" disabled={busy !== null} onClick={() => run('backup', downloadDatabaseBackup)}>
      <DatabaseBackup className="h-4 w-4 mr-2" aria-hidden="true" />
      {busy === 'backup' ? 'Preparing…' : 'Download backup'}
    </Button>
  );
  const csvButton = (
    <Button variant="outline" disabled={busy !== null} onClick={() => run('csv', () => downloadTransactionsCsv(selectedFY))}>
      <Download className="h-4 w-4 mr-2" aria-hidden="true" />
      {busy === 'csv' ? 'Exporting…' : 'Export CSV'}
    </Button>
  );

  if (compact) {
    return (
      <div data-card="" className="rounded-3xl border border-border bg-card p-5 sm:p-7 space-y-4">
        <h2 className="eyebrow">Data &amp; backup</h2>
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success/[0.12] text-success-ink">
            <DatabaseBackup className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold">Back up on demand</p>
            <p className="text-xs text-muted-foreground">Nothing backs up on a schedule; download a copy when you need one.</p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {isAdmin && backupButton}
          {csvButton}
        </div>
        <p className="text-sm text-muted-foreground">
          {isAdmin ? 'Backups hold every member’s records and sign-in details. Keep them off shared drives. ' : ''}
          The CSV is FY {selectedFY}&apos;s transactions.
        </p>
      </div>
    );
  }

  return (
    <div data-card="" className="rounded-3xl border border-border bg-card p-5 sm:p-7 space-y-5">
      <h2 className="eyebrow">Data &amp; backup</h2>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Export transactions</p>
          <p className="text-xs text-muted-foreground">
            Every FY {selectedFY} transaction{isAdmin ? ' for the whole family' : ''}, as a CSV for a spreadsheet.
          </p>
        </div>
        {csvButton}
      </div>

      {isAdmin && (
        <div className="space-y-3 border-t border-border pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">Full backup</p>
              <p className="text-xs text-muted-foreground">
                A complete copy of the database: every member's records and sign-in details. Keep it somewhere private.
              </p>
            </div>
            {backupButton}
          </div>
          <p className="text-xs text-muted-foreground">
            Uploaded documents are not included. To restore, run{' '}
            <code className="rounded bg-muted px-1 py-0.5 font-mono">make restore-db FILE=&lt;backup&gt;</code>{' '}
            on the server; it replaces all current data. Restoring isn't offered in the app, so a stolen sign-in can't overwrite the family's records.
          </p>
        </div>
      )}

      <div className="border-t border-border pt-5">
        <RecentImports showMember={isAdmin} />
      </div>
    </div>
  );
}
