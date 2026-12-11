import { useState } from 'react';
import { RecentImports } from '@/components/imports/RecentImports';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Globe, RefreshCw, Download, DatabaseBackup } from 'lucide-react';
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
    <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-4">
      <h2 className="font-semibold flex items-center gap-2"><Globe className="h-4 w-4" /> Exchange Rates (₹ per 1 unit)</h2>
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
const TABS = ['members', 'categories', 'data'] as const;
type SettingsTab = (typeof TABS)[number];
const TAB_LABEL: Record<SettingsTab, string> = {
  members: 'Members',
  categories: 'Categories',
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
        eyebrow="Shared by the whole family"
        title="Family settings"
        // The CSV export on Data & backup is per financial year.
        actions={activeTab === 'data' ? <FYSelect /> : undefined}
      />

      <PageTabs
        label="Family settings sections"
        tabs={visibleTabs.map((id) => ({ id, label: TAB_LABEL[id] }))}
        value={activeTab}
        onChange={setActiveTab}
        panelId={panelId}
      />

      <div {...tabPanelProps(panelId, activeTab)}>{TAB_CONTENT[activeTab]()}</div>
    </div>
  );
}

// A map, not a ternary: a new tab id can't silently fall through to another tab.
const TAB_CONTENT: Record<SettingsTab, () => JSX.Element> = {
  members: () => <FamilyMembersPage />,
  categories: () => <CategoriesPage />,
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
 * command, not a button (see backupService.ts for why).
 */
function DataBackupSettings() {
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

  return (
    <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-5">
      <h2 className="font-semibold">Data &amp; backup</h2>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Export transactions</p>
          <p className="text-xs text-muted-foreground">
            Every FY {selectedFY} transaction{isAdmin ? ' for the whole family' : ''}, as a CSV for a spreadsheet.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={busy !== null}
          onClick={() => run('csv', () => downloadTransactionsCsv(selectedFY))}
        >
          <Download className="h-4 w-4 mr-2" aria-hidden="true" />
          {busy === 'csv' ? 'Exporting…' : 'Export CSV'}
        </Button>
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
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => run('backup', downloadDatabaseBackup)}
            >
              <DatabaseBackup className="h-4 w-4 mr-2" aria-hidden="true" />
              {busy === 'backup' ? 'Preparing…' : 'Download backup'}
            </Button>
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
