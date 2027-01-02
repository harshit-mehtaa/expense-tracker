import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Search, Trash2, Zap } from 'lucide-react';
import { RecurringRuleDialog } from '@/components/transactions/RecurringRuleDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatTile } from '@/components/shared/StatTile';
import { Card, CardHead } from '@/components/ui/card';
import { Pill } from '@/components/shared/Pill';
import { TableWrap, Th, Td } from '@/components/shared/MRow';
import { MemberAvatar } from '@/components/shared/MemberAvatar';
import { Amount } from '@/components/home/homeParts';
import { TxAmount } from '@/components/transactions/TxAmount';
import { useToast } from '@/contexts/ToastContext';
import {
  fetchRecurringRules,
  updateRecurringRule,
  deleteRecurringRule,
  triggerGenerate,
  type RecurringRule,
  type RecurringFrequency,
} from '@/api/recurring';
import api from '@/lib/api';
import { formatDate, toDateInputValue } from '@/lib/dateFormat';
import { relativeDays } from '@/lib/homeMetrics';
import { buildMemberColorMap, firstName } from '@/lib/memberAvatar';
import { useMemberSelector } from '@/hooks/useMemberSelector';
import { cn } from '@/lib/utils';
import { invalidateTransactionMutationCaches } from '@/lib/queryInvalidation';
import { paymentModeLabel } from '@/lib/paymentModes';
import { assetLinkId, assetLinkLabel, assetLinkOf, holdingName } from '@/lib/assetLinks';
import { useAuth } from '@/contexts/AuthContext';

const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  DAILY: 'Daily',
  WEEKLY: 'Weekly',
  MONTHLY: 'Monthly',
  QUARTERLY: 'Quarterly',
  YEARLY: 'Yearly',
};

type Direction = 'all' | 'in' | 'out';
type StatusFilter = 'all' | 'active' | 'paused';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The calendar date a rule next runs on. The form already treats the ISO date part as
 *  the date (startEdit below); parsing the whole string as a Date would shift it by the
 *  zone offset. */
function runDate(rule: RecurringRule): { iso: string; y: number; m: number; d: number } {
  const iso = rule.nextRunDate.slice(0, 10);
  const [y, m, d] = iso.split('-').map(Number);
  return { iso, y, m: m - 1, d };
}

function ordinal(n: number): string {
  const rem100 = n % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** "Monthly · 5th", "Yearly · 18 Dec", "Weekly · Fri": the schedule, anchored on the next run. */
function scheduleLabel(rule: RecurringRule): string {
  const { y, m, d } = runDate(rule);
  const base = FREQUENCY_LABELS[rule.frequency];
  switch (rule.frequency) {
    case 'DAILY':
      return base;
    case 'WEEKLY':
      return `${base} · ${WEEKDAYS[new Date(y, m, d).getDay()]}`;
    case 'YEARLY':
      return `${base} · ${d} ${MONTHS[m]}`;
    default:
      return `${base} · ${ordinal(d)}`;
  }
}

/** Runs per month for the schedules that land every month. Quarterly and yearly rules
 *  don't, so the "each month" totals leave them out and the note says how many. */
const PER_MONTH: Partial<Record<RecurringFrequency, number>> = { DAILY: 365 / 12, WEEKLY: 52 / 12, MONTHLY: 1 };

function monthlyTotal(rules: RecurringRule[]) {
  let total = 0;
  let counted = 0;
  const others: Partial<Record<RecurringFrequency, number>> = {};
  for (const r of rules) {
    const factor = PER_MONTH[r.frequency];
    if (factor === undefined) {
      others[r.frequency] = (others[r.frequency] ?? 0) + 1;
    } else {
      total += Number(r.amount) * factor;
      counted += 1;
    }
  }
  return { total: Math.round(total), counted, others };
}

/** "1 rule", or "8 monthly rules + 1 yearly" when some rules sit outside the total. */
function monthlyNote({ counted, others }: ReturnType<typeof monthlyTotal>): string {
  const extra = (Object.entries(others) as [RecurringFrequency, number][])
    .map(([f, n]) => `${n} ${FREQUENCY_LABELS[f].toLowerCase()}`);
  if (counted === 0 && extra.length === 0) return 'No rules';
  const head = `${counted} ${extra.length ? 'monthly ' : ''}rule${counted === 1 ? '' : 's'}`;
  return [head, ...extra].join(' + ');
}

function accountLabel(rule: RecurringRule): string {
  if (!rule.bankAccount) return '—';
  const { bankName, accountNumberLast4 } = rule.bankAccount;
  return accountNumberLast4 ? `${bankName} ··${accountNumberLast4}` : bankName;
}

function subline(rule: RecurringRule): string {
  const linked = assetLinkLabel({ ...rule, holdingName: holdingName(rule) });
  const parts = [linked ?? rule.category?.name ?? (rule.type === 'TRANSFER' ? 'Transfer' : 'No category')];
  if (rule.paymentMode) parts.push(rule.paymentMode === 'AUTO_DEBIT' ? 'auto-debit' : paymentModeLabel(rule.paymentMode));
  return parts.join(' · ');
}

/** An on/off switch with its state as a word beside it. */
function StatusSwitch({ rule, disabled, onToggle }: { rule: RecurringRule; disabled: boolean; onToggle: () => void }) {
  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={rule.isActive}
        aria-label={`${rule.description} runs on schedule`}
        disabled={disabled}
        onClick={onToggle}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60',
          rule.isActive ? 'bg-primary' : 'bg-border-strong',
        )}
      >
        <span
          aria-hidden="true"
          className={cn('inline-block h-5 w-5 rounded-full bg-white shadow transition-transform', rule.isActive ? 'translate-x-[22px]' : 'translate-x-0.5')}
        />
      </button>
      <span className={cn('text-sm', rule.isActive ? 'text-muted-foreground' : 'text-caution-ink')}>
        {rule.isActive ? 'Active' : 'Paused'}
      </span>
    </div>
  );
}

/** "Direction  In and out ▾": the field's name inside the control, as in the reskin. */
const LABELLED_SELECT = 'flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card pl-3.5 pr-2 text-sm focus-within:ring-2 focus-within:ring-ring';
const SELECT = 'h-full cursor-pointer bg-transparent pr-1 font-semibold focus:outline-none';
// Unlike Gold.tsx/RealEstate.tsx, this prop is REQUIRED, not optional: there is no
// standalone route (App.tsx redirects /recurring -> /transactions?tab=recurring) and no
// standalone test file, so nothing needs `<RecurringRulesPage />` to compile with zero
// props — and letting it compile that way would silently produce a page an admin could
// never re-scope. No isViewingFamilyWide-style create-gate either: with no member chosen
// the list shows the whole family (each row with its owner, `showWho`), and a new rule
// still has a well-defined owner, since resolveWriteUserId assigns it to the admin.
/**
 * The Recurring tab. Its "New recurring rule" button sits in the Transactions page
 * header, so whether the create form is open is held there: `creating` /
 * `onCreatingChange` (a state setter, so stable).
 */
export default function RecurringRulesPage({ viewUserId, creating, onCreatingChange }: {
  viewUserId: string | undefined;
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const { members } = useMemberSelector();
  const memberColors = useMemo(() => buildMemberColorMap(members), [members]);
  const showWho = isAdmin && !viewUserId;
  const [editingRule, setEditingRule] = useState<RecurringRule | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [search, setSearch] = useState('');
  const [direction, setDirection] = useState<Direction>('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const showForm = creating || editingRule !== null;

  const { data: rules = [], isLoading } = useQuery({
    queryKey: ['recurring-rules', viewUserId],
    queryFn: () => fetchRecurringRules(viewUserId),
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['recurring-rules', viewUserId] });

  const closeForm = () => {
    onCreatingChange(false);
    setEditingRule(null);
    setDeleteConfirm(false);
  };

  // Reset form/confirm state when the viewed member changes.
  useEffect(() => {
    onCreatingChange(false);
    setEditingRule(null);
    setDeleteConfirm(false);
  }, [viewUserId, onCreatingChange]);

  // "New recurring rule" pressed while a rule is open for editing: start a blank form.
  useEffect(() => {
    if (!creating) return;
    setEditingRule(null);
    setDeleteConfirm(false);
  }, [creating]);

  // The list's switch: a separate mutation, so flipping one row neither closes a form
  // that is open nor disables the save button.
  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => updateRecurringRule(id, { isActive }),
    onSuccess: (_, { isActive }) => {
      toast({ title: isActive ? 'Rule resumed' : 'Rule paused', variant: 'success' });
      invalidate();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteRecurringRule(id),
    onSuccess: () => {
      toast({ title: 'Rule deleted', variant: 'success' });
      invalidate();
      closeForm();
    },
  });

  const generateMutation = useMutation({
    mutationFn: () => triggerGenerate(viewUserId),
    onSuccess: (result) => {
      toast({
        title: `Generated ${result.generated} transaction${result.generated !== 1 ? 's' : ''}`,
        variant: result.generated > 0 ? 'success' : 'default',
      });
      invalidateTransactionMutationCaches(qc);
    },
  });

  const applyMutation = useMutation({
    mutationFn: (rule: RecurringRule) => {
      const linkKind = assetLinkOf(rule);
      const linkId = assetLinkId(rule);
      return api.post('/transactions', {
        description: rule.description,
        amount: Number(rule.amount),
        type: rule.type,
        date: toDateInputValue(new Date()),
        categoryId: linkKind ? undefined : (rule.categoryId ?? undefined),
        bankAccountId: rule.bankAccountId ?? undefined,
        paymentMode: rule.paymentMode ?? undefined,
        tags: rule.tags ?? [],
        ...(linkKind && linkId ? { assetLink: { kind: linkKind, id: linkId } } : {}),
      }, {
        params: isAdmin ? { targetUserId: rule.userId } : {},
      });
    },
    onSuccess: (_, rule) => {
      toast({ title: `Applied: ${rule.description}`, variant: 'success' });
      invalidateTransactionMutationCaches(qc);
    },
    onError: (err: any) => {
      toast({ title: err?.response?.data?.message ?? 'Failed to apply rule', variant: 'error' });
    },
  });

  const startEdit = (rule: RecurringRule) => {
    onCreatingChange(false);
    setDeleteConfirm(false);
    setEditingRule(rule);
  };

  // ── Summary tiles ──────────────────────────────────────────────────────────
  const today = toDateInputValue(new Date());
  const active = rules.filter((r) => r.isActive);
  const incoming = monthlyTotal(active.filter((r) => r.type === 'INCOME'));
  const outgoing = monthlyTotal(active.filter((r) => r.type !== 'INCOME'));
  const paused = rules.filter((r) => !r.isActive);
  /** Whole days from today to a rule's next run (both calendar dates, so no zone drift). */
  const daysAway = (iso: string) => {
    const [ty, tm, td] = today.split('-').map(Number);
    const [y, m, d] = iso.split('-').map(Number);
    return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000);
  };

  // ── Filtered list ──────────────────────────────────────────────────────────
  const filtersActive = search.trim() !== '' || direction !== 'all' || status !== 'all';
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rules.filter((r) => {
      if (direction === 'in' && r.type !== 'INCOME') return false;
      if (direction === 'out' && r.type === 'INCOME') return false;
      if (status === 'active' && !r.isActive) return false;
      if (status === 'paused' && r.isActive) return false;
      if (!term) return true;
      return [r.description, r.category?.name, r.bankAccount?.bankName, holdingName(r)].some((v) => v?.toLowerCase().includes(term));
    });
  }, [rules, search, direction, status]);

  const clearFilters = () => {
    setSearch('');
    setDirection('all');
    setStatus('all');
  };

  return (
    <div className="space-y-5">
      <div data-card="" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            aria-label="Search rules"
            placeholder="Search rules"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-11 rounded-xl pl-10"
          />
        </div>
        <label className={LABELLED_SELECT}>
          <span className="text-muted-foreground">Direction</span>
          <select value={direction} onChange={(e) => setDirection(e.target.value as Direction)} className={SELECT}>
            <option value="all">In and out</option>
            <option value="in">Coming in</option>
            <option value="out">Going out</option>
          </select>
        </label>
        <label className={LABELLED_SELECT}>
          <span className="text-muted-foreground">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} className={SELECT}>
            <option value="all">Active and paused</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
          </select>
        </label>
        <button
          type="button"
          onClick={clearFilters}
          disabled={!filtersActive}
          className="px-2 text-sm font-semibold text-primary-text hover:underline disabled:cursor-default disabled:text-muted-foreground disabled:no-underline"
        >
          Clear
        </button>
      </div>

      <div className="sig-bento-strip grid grid-cols-2 gap-x-4 gap-y-4 lg:grid-cols-3 lg:gap-0">
        <StatTile label="Regular money in, monthly" value={<Amount v={incoming.total} tone="in" />} note={monthlyNote(incoming)} />
        <StatTile label="Regular money out, monthly" value={<Amount v={outgoing.total} tone="out" />} note={monthlyNote(outgoing)} />
        <StatTile
          label="Left after regular items"
          className="col-span-2 lg:col-span-1"
          value={<Amount v={incoming.total - outgoing.total} />}
          note={paused.length === 0 ? 'Every rule is running' : `${paused.length} paused, not counted`}
        />
      </div>

      {showForm && (
        <RecurringRuleDialog
          key={editingRule?.id ?? 'new'}
          rule={editingRule}
          viewUserId={viewUserId}
          onClose={closeForm}
          actions={editingRule && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyMutation.mutate(editingRule)}
                disabled={!editingRule.isActive || applyMutation.isPending}
                title={editingRule.isActive ? "Create this rule's transaction for today" : 'Rule is paused'}
              >
                <Zap className="mr-1 h-4 w-4" aria-hidden="true" />
                Run now
              </Button>
              {deleteConfirm ? (
                <>
                  <Button type="button" variant="destructive" size="sm" onClick={() => deleteMutation.mutate(editingRule.id)} disabled={deleteMutation.isPending}>
                    Confirm delete
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteConfirm(false)}>Keep it</Button>
                </>
              ) : (
                <Button type="button" variant="ghost" size="sm" className="text-danger-ink" onClick={() => setDeleteConfirm(true)}>
                  <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />
                  Delete
                </Button>
              )}
            </div>
          )}
        />
      )}

      <Card role="region" aria-labelledby="recurring-rules-title" className="p-5 sm:p-6">
        <CardHead
          id="recurring-rules-title"
          title="Recurring"
          sub="Generated transactions can be edited individually"
          action={(
            <button
              type="button"
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending}
              className="inline-flex shrink-0 items-center gap-1 text-[13px] font-semibold text-primary-text hover:underline disabled:opacity-60"
            >
              <RefreshCw className={cn('h-3.5 w-3.5', generateMutation.isPending && 'animate-spin')} aria-hidden="true" />
              Run due rules now
            </button>
          )}
        />

        {isLoading ? (
          <p className="mt-4 text-sm text-muted-foreground">Loading...</p>
        ) : rules.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-border p-8 text-center">
            <p className="text-sm text-muted-foreground">No recurring rules set up yet.</p>
            <p className="mt-1 text-xs text-muted-foreground">Add a rule to auto-generate transactions on a schedule.</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed border-border p-8 text-center">
            <p className="text-sm text-muted-foreground">No rules match these filters.</p>
            <button type="button" onClick={clearFilters} className="mt-2 text-sm font-semibold text-primary-text hover:underline">Clear filters</button>
          </div>
        ) : (
          <div className="mt-4">
            <TableWrap min={showWho ? 900 : 820}>
              <thead>
                <tr>
                  <Th>Name</Th>
                  {showWho && <Th>Who</Th>}
                  <Th>Repeats</Th>
                  <Th>Next</Th>
                  <Th>Account</Th>
                  <Th right>Amount</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {visible.map((rule) => {
                  const next = runDate(rule);
                  const away = daysAway(next.iso);
                  const owner = members.find((m) => m.id === rule.userId);
                  const autopay = rule.paymentMode === 'AUTO_DEBIT';
                  return (
                    <tr key={rule.id} className={cn(editingRule?.id === rule.id && 'bg-primary/[0.06]')}>
                      <Td>
                        <div className="min-w-0 max-w-[260px]">
                          {/* A subscription owns this rule, so edit/delete would 409: it
                              is managed on the Subscriptions tab instead. */}
                          {rule.subscriptionId ? (
                            <p className="truncate font-medium">{rule.description}</p>
                          ) : (
                            <button
                              type="button"
                              onClick={() => startEdit(rule)}
                              className="max-w-full truncate text-left font-medium hover:underline"
                              title="Edit, run now or delete"
                            >
                              {rule.description}
                            </button>
                          )}
                          <p className="truncate text-[12.5px] text-muted-foreground">{subline(rule)}</p>
                        </div>
                      </Td>
                      {showWho && (
                        <Td>
                          {owner ? (
                            <span className="flex items-center gap-2 whitespace-nowrap">
                              <MemberAvatar name={firstName(owner.name)} color={owner.colorTag ?? memberColors.get(owner.id)} className="h-[22px] w-[22px] text-[10px]" />
                              {firstName(owner.name)}
                            </span>
                          ) : '—'}
                        </Td>
                      )}
                      <Td className="whitespace-nowrap text-muted-foreground">{scheduleLabel(rule)}</Td>
                      <Td className="whitespace-nowrap">
                        {!rule.isActive ? '—' : (
                          <>
                            <span className="tabular-nums">{formatDate(new Date(next.y, next.m, next.d))}</span>{' '}
                            <span className={cn('text-[12px]', away <= 3 ? 'font-semibold text-caution-ink' : 'text-muted-foreground')}>{relativeDays(away)}</span>
                          </>
                        )}
                      </Td>
                      <Td>
                        <span className="whitespace-nowrap">{accountLabel(rule)}</span>
                        {autopay ? <Pill tone="green" className="ml-2">Autopay</Pill> : <Pill tone="slate" className="ml-2">Manual</Pill>}
                      </Td>
                      <Td right className="whitespace-nowrap font-semibold">
                        <TxAmount amount={Number(rule.amount)} type={rule.type} />
                      </Td>
                      <Td>
                        {rule.subscriptionId ? (
                          /* A Link (not a tab setter) keeps this page free of its parent:
                             same pathname, so the Transactions page stays mounted with its
                             member selection — and Back returns to Recurring. */
                          <Link
                            to="/transactions?tab=subscriptions"
                            className="whitespace-nowrap text-xs text-primary-text underline"
                            title="Managed as a subscription"
                          >
                            Manage subscription
                          </Link>
                        ) : (
                          <StatusSwitch
                            rule={rule}
                            disabled={toggleMutation.isPending}
                            onToggle={() => toggleMutation.mutate({ id: rule.id, isActive: !rule.isActive })}
                          />
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>
          </div>
        )}
      </Card>
    </div>
  );
}
