import { useState } from 'react';
import { RecentImports } from '@/components/imports/RecentImports';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useSearchParams } from 'react-router-dom';
import { User, Globe, RefreshCw, LogOut, SlidersHorizontal, Tag, Users, Sun, Moon, Monitor, Download, DatabaseBackup } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/AuthContext';
import { useLogout } from '@/hooks/useLogout';
import { useTheme, type ThemePreference } from '@/contexts/ThemeContext';
import { useFY } from '@/contexts/FYContext';
import { downloadTransactionsCsv } from '@/api/transactions';
import { downloadDatabaseBackup } from '@/api/admin';
import api from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import { cn } from '@/lib/utils';
import CategoriesPage from '@/pages/admin/Categories';
import FamilyMembersPage from '@/pages/admin/FamilyMembers';

const profileSchema = z.object({
  name: z.string().min(1, 'Required'),
  email: z.string().email(),
});

const pwdSchema = z.object({
  oldPassword: z.string().min(1, 'Required'),
  newPassword: z.string().min(8, 'Minimum 8 characters'),
});

type ProfileForm = z.infer<typeof profileSchema>;
type PwdForm = z.infer<typeof pwdSchema>;

function ExchangeRateSettings() {
  const qc = useQueryClient();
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
            <div className="flex gap-2">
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
            </div>
            <p className="text-xs text-muted-foreground">Updated {formatDate(r.updatedAt)}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// URL-backed tabs (?tab=…), same pattern as Assets.tsx. Categories and Family Members moved
// here from their own sidebar items; /categories and /family redirect to them (App.tsx).
const TABS = ['general', 'categories', 'family'] as const;
type SettingsTab = (typeof TABS)[number];
const DEFAULT_TAB: SettingsTab = 'general';
const TAB_META: Record<SettingsTab, { label: string; icon: LucideIcon }> = {
  general: { label: 'General', icon: SlidersHorizontal },
  categories: { label: 'Categories', icon: Tag },
  family: { label: 'Family Members', icon: Users },
};
// The only gate on these tabs (the /family route no longer has its own): for anyone else
// the tab isn't listed and its URL shows General, so the page never mounts. The API
// behind it is admin-only regardless.
const ADMIN_ONLY_TABS: ReadonlySet<SettingsTab> = new Set(['family']);

// Array membership, not an object-key lookup, so `?tab=constructor` isn't accepted.
function isTab(v: string): v is SettingsTab {
  return (TABS as readonly string[]).includes(v);
}

export default function SettingsPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const visibleTabs = TABS.filter((tab) => !ADMIN_ONLY_TABS.has(tab) || user?.role === 'ADMIN');
  const rawTab = searchParams.get('tab');
  // Not rewritten in the URL when hidden: if auth resolves after the first render, an
  // admin's ?tab=family then shows the right tab without a redirect dance.
  const activeTab: SettingsTab = rawTab && isTab(rawTab) && visibleTabs.includes(rawTab) ? rawTab : DEFAULT_TAB;
  function setActiveTab(tab: SettingsTab) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === DEFAULT_TAB) next.delete('tab');
      else next.set('tab', tab);
      return next;
    }, { replace: true });
  }

  return (
    <div className="space-y-6">
      <h1 className="page-title">Settings</h1>

      <div role="tablist" aria-label="Settings sections" className="flex border-b border-border">
        {visibleTabs.map((tab) => {
          const Icon = TAB_META[tab].icon;
          return (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={activeTab === tab}
              onClick={() => setActiveTab(tab)}
              className={cn(
                'flex items-center gap-1.5 px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
                activeTab === tab
                  ? 'border-primary text-primary-text'
                  : 'border-transparent text-muted-foreground hover:text-foreground hover:border-muted-foreground/30',
              )}
            >
              <Icon className="h-4 w-4" />
              {TAB_META[tab].label}
            </button>
          );
        })}
      </div>

      {TAB_CONTENT[activeTab]()}
    </div>
  );
}

// A map, not a ternary: a new tab id can't silently fall through to General.
const TAB_CONTENT: Record<SettingsTab, () => JSX.Element> = {
  general: () => <GeneralSettings />,
  categories: () => <CategoriesPage />,
  family: () => <FamilyMembersPage />,
};

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: LucideIcon }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

function AppearanceSettings() {
  const { preference, setPreference } = useTheme();
  return (
    <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-4">
      <h2 id="appearance-heading" className="font-semibold">Appearance</h2>
      <div role="radiogroup" aria-labelledby="appearance-heading" className="grid grid-cols-3 gap-1 rounded-2xl bg-muted p-1">
        {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={preference === value}
            onClick={() => setPreference(value)}
            className={cn(
              'flex h-10 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors',
              preference === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">System follows your device's light or dark setting.</p>
    </div>
  );
}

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

function GeneralSettings() {
  const { user } = useAuth();
  const logout = useLogout();
  const [pwdSuccess, setPwdSuccess] = useState(false);

  const profileForm = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    values: { name: user?.name ?? '', email: user?.email ?? '' },
  });

  const pwdForm = useForm<PwdForm>({ resolver: zodResolver(pwdSchema) });

  const updateProfileMutation = useMutation({
    mutationFn: (data: ProfileForm) => api.put(`/admin/users/${user?.id}`, data),
  });

  const changePwdMutation = useMutation({
    mutationFn: (data: PwdForm) => api.post('/auth/change-password', data),
    onSuccess: () => { setPwdSuccess(true); pwdForm.reset(); },
  });

  return (
    <div className="space-y-6 max-w-2xl">
      {/* Profile */}
      <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-4">
        <h2 className="font-semibold flex items-center gap-2"><User className="h-4 w-4" /> Profile</h2>
        <form onSubmit={profileForm.handleSubmit((data) => updateProfileMutation.mutate(data))} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label required>Name</Label>
              <Input {...profileForm.register('name')} />
            </div>
            <div className="space-y-1">
              <Label required>Email</Label>
              <Input {...profileForm.register('email')} type="email" />
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              Role: <span className="font-medium text-foreground">{user?.role}</span>
            </span>
            <Button type="submit" size="sm" disabled={updateProfileMutation.isPending}>Save Profile</Button>
          </div>
        </form>
      </div>

      {/* Change Password */}
      <div data-card="" className="rounded-3xl border border-border bg-card p-6 space-y-4">
        <h2 className="font-semibold">Change Password</h2>
        {pwdSuccess && <p className="text-sm text-success-ink">Password changed successfully.</p>}
        <form onSubmit={pwdForm.handleSubmit((data) => changePwdMutation.mutate(data))} className="space-y-4">
          <div className="space-y-1">
            <Label required>Current Password</Label>
            <Input {...pwdForm.register('oldPassword')} type="password" />
          </div>
          <div className="space-y-1">
            <Label required>New Password</Label>
            <Input {...pwdForm.register('newPassword')} type="password" />
            {pwdForm.formState.errors.newPassword && (
              <p className="text-xs text-destructive">{pwdForm.formState.errors.newPassword.message}</p>
            )}
          </div>
          <Button type="submit" size="sm" disabled={changePwdMutation.isPending}>Change Password</Button>
        </form>
      </div>

      <AppearanceSettings />

      <DataBackupSettings />

      {/* Exchange Rates */}
      <ExchangeRateSettings />

      {/* Logout */}
      <div data-card="" className="rounded-3xl border border-border bg-card p-6">
        <h2 className="font-semibold mb-3">Session</h2>
        <Button variant="destructive" onClick={() => { void logout(); }} className="flex items-center gap-2">
          <LogOut className="h-4 w-4" /> Log Out
        </Button>
      </div>
    </div>
  );
}
